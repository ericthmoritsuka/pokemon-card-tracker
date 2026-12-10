// The saved side of full backup and restore (DESIGN.md section 9, "Full
// backup"; Eric, 2026-12-10): reading the document and the photos into a
// ZIP (js/zip.js), opening a backup the person picked, and the three saves
// (Merge, Replace everything, and Replace's Undo), each through saveCopy,
// so a failed write leaves the document on screen as it was and the save
// syncs like any edit. The plans are js/backup.js's pure functions.

import {DOCUMENT, MANIFEST, backupName, backupPhotos, checkDocument, checkManifest, manifestOf, mergeReport, photoFileName, photoFiles, planMerge, planReplace, planUndoReplace} from './backup.js';
import {loadDocument, newId, readMeta, saveCopy, writeMeta} from './collection.js';
import {detailKey, bucketHas, localPhoto, photoFile, queueRestoredPhoto, flushQueue} from './photos/store.js';
import {detailPath} from './photos/model.js';
import {saveSettings} from './settings.js';
import {appVersions, RELEASES} from './whats-new.js';
import {readZip, zipWriter} from './zip.js';

const abortError = () => Object.assign(new Error('Cancelled.'), {name: 'AbortError'});

// A pause after every few files, so the screen keeps answering taps (the
// progress line, Cancel) while a long backup reads.
const breathe = () => new Promise((resolve) => setTimeout(resolve, 0));

async function appVersion() {
	const versions = await appVersions().catch(() => ({}));

	return (versions && versions.current) || (RELEASES[0] && RELEASES[0].version) || null;
}

// ------------------------------------------------------------- Back up

// Builds the backup: resolves {blob, name, manifest}. onProgress(done,
// total) after each photo; signal (an AbortSignal) cancels between photos.
// A photo that cannot be read (offline and not on this phone, say) is
// listed in manifest.photos_missing with why, and the backup still
// completes.
export async function makeBackup({displayName = null, now = new Date(), onProgress = () => {}, signal = null} = {}) {
	const doc = await loadDocument();
	// The document as stored, frozen now: an edit made while the photos
	// are read belongs to the next backup.
	const text = JSON.stringify(doc);
	const photos = backupPhotos(doc);
	const writer = zipWriter({date: now});
	const missing = [];
	const reasons = new Map();

	onProgress(0, photos.length);

	for (let i = 0; i < photos.length; i++) {
		if (signal && signal.aborted) {
			throw abortError();
		}

		const photo = photos[i];

		try {
			const blob = await photoFile(photo.id, photo.path);

			await writer.add(photoFileName(photo.id, blob.type), blob);
		}
		catch (err) {
			missing.push(photo.id);

			const why = (err && err.message) || 'could not be read';

			reasons.set(why, (reasons.get(why) || 0) + 1);
		}

		if (photo.detail) {
			try {
				const blob = await photoFile(detailKey(photo.id), detailPath(photo.path, photo.detail.type));

				await writer.add(photoFileName(photo.id, blob.type, true), blob);
			}
			catch {
				// The detail copy is a convenience: the normal copy is the photo.
			}
		}

		onProgress(i + 1, photos.length);

		if (i % 4 === 3) {
			await breathe();
		}
	}

	if (signal && signal.aborted) {
		throw abortError();
	}

	const manifest = manifestOf({at: now.toISOString(), displayName, doc, missing, version: await appVersion()});

	// The manifest names the photos that could not be read, so it and the
	// document go last; the reader finds every file by the directory at the
	// end of the archive, so their place in it does not matter.
	await writer.add(MANIFEST, JSON.stringify(manifest, null, 2));
	await writer.add(DOCUMENT, text);

	return {blob: writer.blob(), manifest, name: backupName(now), reasons: [...reasons].map(([why, count]) => ({count, why}))};
}

// After the file was handed to the browser: the time goes into the
// settings, so every phone of the account knows it (the reminder).
export const recordBackup = (at = new Date()) => saveSettings({last_backup_at: at.toISOString()});

// ------------------------------------------------------------- Restore

// Opens a backup file: resolves {zip, manifest, doc}, or rejects with a
// message the person can read.
export async function openBackup(file) {
	const zip = await readZip(file);

	if (!zip.has(MANIFEST) || !zip.has(DOCUMENT)) {
		throw new Error('This file is not a backup from this app.');
	}

	const manifest = await zip.json(MANIFEST);
	const bad = checkManifest(manifest);

	if (bad) {
		throw bad;
	}

	const doc = await zip.json(DOCUMENT);
	const empty = checkDocument(doc);

	if (empty) {
		throw empty;
	}

	return {doc, manifest, zip};
}

export async function restoreReport(backup) {
	return mergeReport(await loadDocument(), backup);
}

export async function previewReplace(backup) {
	return planReplace(await loadDocument(), backup).counts;
}

export async function applyMerge(backup) {
	await saveCopy(planMerge(await loadDocument(), backup));
}

// Replace's undo is kept beside the document, as Start over's is
// (js/start-over.js), and offered on Profile for as long: UNDO_DAYS days,
// to the same account, until used or replaced by another Replace.
const UNDO_META = 'restore-undo';

export const UNDO_DAYS = 7;

export async function applyReplace(backup, {date = null} = {}) {
	const current = await loadDocument();
	const {counts, doc, undo} = planReplace(current, backup, {run: newId()});

	await saveCopy(doc);
	await writeMeta(UNDO_META, {at: new Date().toISOString(), counts, date, undo, user_id: current.user_id || null}).catch(() => {});

	return counts;
}

export async function savedRestoreUndo({now = Date.now()} = {}) {
	const [kept, doc] = await Promise.all([readMeta(UNDO_META).catch(() => null), loadDocument()]);

	if (!kept || !kept.undo || now - Date.parse(kept.at) > UNDO_DAYS * 24 * 60 * 60 * 1000 || (kept.user_id || null) !== (doc.user_id || null)) {
		return null;
	}

	return kept;
}

export async function undoReplace(kept) {
	const {counts, doc} = planUndoReplace(await loadDocument(), kept.undo, {id: newId()});

	await saveCopy(doc);
	await writeMeta(UNDO_META, null).catch(() => {});

	return counts;
}

// The backup's photo files whose photo is live in the document after the
// restore and whose file is neither on this phone nor in the bucket: each
// is saved on the phone and queued to upload. Resolves {added, present,
// skipped}: skipped counts files whose photo is removed or unknown here.
export async function restorePhotos(zip, {onProgress = () => {}, signal = null} = {}) {
	const doc = await loadDocument();
	const live = new Map();

	for (const record of doc.card_info || []) {
		if (!record || record.deleted_at) {
			continue;
		}

		for (const photo of record.photos || []) {
			if (photo && photo.id && !photo.deleted_at) {
				live.set(photo.id, {photo, record});
			}
		}
	}

	const files = [...photoFiles(zip.names)];
	const counts = {added: 0, present: 0, skipped: 0};

	onProgress(0, files.length);

	for (let i = 0; i < files.length; i++) {
		if (signal && signal.aborted) {
			throw abortError();
		}

		const [id, {detail, main}] = files[i];
		const held = live.get(id);

		if (!held || !main) {
			counts.skipped++;
		}
		else if (await localPhoto(id).catch(() => null)) {
			counts.present++;
		}
		else if (await bucketHas(id, held.photo.path)) {
			counts.present++;
		}
		else {
			const type = main.endsWith('.jpg') ? 'image/jpeg' : 'image/webp';
			const blob = await zip.blob(main, type);
			const detailBlob = detail && held.photo.detail ? await zip.blob(detail, held.photo.detail.type) : null;

			await queueRestoredPhoto(held.record, held.photo, new Blob([blob], {type}), detailBlob ? new Blob([detailBlob], {type: held.photo.detail.type}) : null);
			counts.added++;
		}

		onProgress(i + 1, files.length);

		if (i % 4 === 3) {
			await breathe();
		}
	}

	if (counts.added) {
		flushQueue();
	}

	return counts;
}
