// Full backup and restore (DESIGN.md section 9, "Full backup"; Eric,
// 2026-12-10). A backup is one ZIP file (js/zip.js) holding manifest.json,
// document.json (the person's document exactly as stored, tombstones
// included: the lossless backup section 9 always promised), and a file per
// live photo, photos/<photo_id>.<ext>, with photos/<photo_id>-detail.<ext>
// beside a photo that has a detail copy.
//
// Restoring offers two ways:
//   Merge (the default) is the sync's own merge (js/merge.js
//     mergeDocuments) of the backup into the document, saved as an edit, so
//     it syncs like one: it brings back what is missing, and never undoes
//     an edit or a removal made after the backup (a delete sticks).
//   Replace everything makes every list what the backup held: each live
//     entry the backup lacks (or holds removed) becomes a tombstone marked
//     removed_by {at, run, by: 'restore'}, and each entry the backup holds
//     live is written back with stamps newer than everything, a removed one
//     through restoreEntry, so the merge on every other phone keeps the
//     backup's state. Card records (card_info: photos, notes, the pin) are
//     merged, never replaced: taking a photo out of a record queues its
//     bucket file for deletion after 14 days, and a restore must delete
//     nothing for good (Eric, 2026-12-10). Settings stay as they are.
//     planUndoReplace puts back exactly what Replace wrote, entry by entry,
//     while the entry still holds what Replace wrote.
//
// Everything here is pure (no DOM, no storage), so Node tests it
// (tests/backup.test.mjs); js/backup-run.js does the reading and saving.

import {CARD_INFO, mergeCardInfo} from './card-info.js';
import {mergeDocuments, mergeEntries, nextStamp, restoreEntry, stableJson, stampEntry} from './merge.js';
import {LEGACY_PHOTO_INDEX, PHOTO_INDEX, photoExtension} from './photos/model.js';
import {stampMs} from './stamp.js';

export const BACKUP_APP = 'card-tracker';
export const BACKUP_FORMAT = 1;
export const MANIFEST = 'manifest.json';
export const DOCUMENT = 'document.json';

// The reminder on Profile: a backup older than this, or none once the
// person has a copy (Eric, 2026-12-10).
export const REMINDER_DAYS = 30;

const DAY_MS = 24 * 60 * 60 * 1000;

const isLive = (entry) => Boolean(entry) && !entry.deleted_at;
const listOf = (doc, key) => (doc && Array.isArray(doc[key]) ? doc[key] : []);

// Fields of the stored document that describe this phone's copy or are
// worked out on every save, never content a restore should carry over.
const DERIVED = new Set(['person', 'user_id', 'sync_delta', PHOTO_INDEX, LEGACY_PHOTO_INDEX]);

// card-tracker-backup-2026-12-10.zip, in the phone's own date.
export function backupName(date = new Date()) {
	const pad = (n) => String(n).padStart(2, '0');

	return `card-tracker-backup-${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}.zip`;
}

// ------------------------------------------------------------- photos

// The live photos of live card records: {id, path, detail} where detail is
// the photo's detail copy ({type}) or null. One photo held by two records
// (never expected) is listed once.
export function backupPhotos(doc) {
	const seen = new Set();
	const out = [];

	for (const record of listOf(doc, CARD_INFO)) {
		if (!isLive(record)) {
			continue;
		}

		for (const photo of Array.isArray(record.photos) ? record.photos : []) {
			if (!photo || !photo.id || photo.deleted_at || seen.has(photo.id)) {
				continue;
			}

			seen.add(photo.id);
			out.push({detail: photo.detail || null, id: photo.id, path: photo.path || null});
		}
	}

	return out;
}

// photos/<id>.webp, or photos/<id>-detail.jpg: the name a photo's file
// takes in the backup, from the type of the file read.
export const photoFileName = (id, type, detail = false) => `photos/${id}${detail ? '-detail' : ''}.${photoExtension(type)}`;

const PHOTO_FILE = /^photos\/([A-Za-z0-9_-]+?)(-detail)?\.(webp|jpg)$/;

// The photo files a backup holds: Map photo id -> {main, detail}, each a
// file name or null.
export function photoFiles(names) {
	const out = new Map();

	for (const name of names || []) {
		const match = PHOTO_FILE.exec(name);

		if (!match) {
			continue;
		}

		const item = out.get(match[1]) || {detail: null, main: null};

		item[match[2] ? 'detail' : 'main'] = name;
		out.set(match[1], item);
	}

	return out;
}

// ------------------------------------------------------------- manifest

export function backupCounts(doc) {
	const live = (key) => listOf(doc, key).filter(isLive).length;

	return {
		binders: live('binders'),
		copies: live('cards'),
		lists: live('collections') + live('goals'),
		photos: backupPhotos(doc).length,
		wishlist: live('wishlist'),
	};
}

export function manifestOf({at = new Date().toISOString(), displayName = null, doc, missing = [], version = null}) {
	return {
		app: BACKUP_APP,
		app_version: version,
		counts: backupCounts(doc),
		created_at: at,
		display_name: displayName || null,
		format: BACKUP_FORMAT,
		photos_missing: [...missing],
		user_id: (doc && doc.user_id) || null,
	};
}

// The manifest as read, or an Error saying why it cannot be restored.
export function checkManifest(manifest) {
	if (!manifest || typeof manifest !== 'object' || manifest.app !== BACKUP_APP) {
		return new Error('This file is not a backup from this app.');
	}

	if (!Number.isInteger(manifest.format) || manifest.format > BACKUP_FORMAT) {
		return new Error('This backup was made by a newer version of the app. Update the app, then restore it.');
	}

	return null;
}

export function checkDocument(doc) {
	return doc && typeof doc === 'object' && !Array.isArray(doc) && Array.isArray(doc.cards) ? null : new Error('This backup holds no collection.');
}

// ------------------------------------------------------------- reminder

// {due, days, last}: days since the last backup (null when never), and
// whether Profile shows the reminder: a backup more than REMINDER_DAYS ago,
// or none at all once the person has a copy.
export function backupDue(settings, copies, now = Date.now()) {
	const last = settings && settings.last_backup_at ? settings.last_backup_at : null;
	const at = stampMs(last, NaN);

	if (!Number.isFinite(at)) {
		return {days: null, due: copies > 0, last: null};
	}

	const days = Math.max(0, Math.floor((now - at) / DAY_MS));

	return {days, due: days > REMINDER_DAYS, last};
}

// ------------------------------------------------------------- the lists

// The lists a restore works on: every array of entries in either document,
// except the fields worked out on each save.
export function restoreLists(current, backup) {
	const keys = new Set();

	for (const doc of [current, backup]) {
		for (const [key, value] of Object.entries(doc || {})) {
			if (Array.isArray(value) && !DERIVED.has(key)) {
				keys.add(key);
			}
		}
	}

	return [...keys].sort();
}

// The lists the report names, in its order. Collections and goals (the
// checklists among them) are counted together as Lists, as Profile counts
// them.
export const REPORT_ROWS = [
	{keys: ['cards'], label: 'Copies'},
	{keys: ['binders'], label: 'Binders'},
	{keys: ['collections', 'goals'], label: 'Lists'},
	{keys: ['wishlist'], label: 'Wishlist'},
	{keys: ['moves'], label: 'Trades and sales'},
];

// The backup's document without the fields that describe the phone it
// came from.
export function cleanBackup(backup) {
	const out = {};

	for (const [key, value] of Object.entries(backup || {})) {
		if (!DERIVED.has(key)) {
			out[key] = value;
		}
	}

	return out;
}

// ------------------------------------------------------------- Merge

// What Merge would do, per report row: added (live in the backup, not
// here at all), here (live in both), and deleted (live in the backup,
// removed here since; Merge keeps them removed). photos: the backup's live
// photos this document does not hold at all.
export function mergeReport(current, backup) {
	const rows = REPORT_ROWS.map(({keys, label}) => {
		const row = {added: 0, deleted: 0, here: 0, keys, label};

		for (const key of keys) {
			const mine = new Map(listOf(current, key).filter((entry) => entry && entry.id).map((entry) => [entry.id, entry]));

			for (const entry of listOf(backup, key)) {
				if (!isLive(entry) || !entry.id) {
					continue;
				}

				const there = mine.get(entry.id);

				row[!there ? 'added' : isLive(there) ? 'here' : 'deleted']++;
			}
		}

		return row;
	});

	const held = new Set();

	for (const record of listOf(current, CARD_INFO)) {
		for (const photo of (record && Array.isArray(record.photos)) ? record.photos : []) {
			if (photo && photo.id) {
				held.add(photo.id);
			}
		}
	}

	return {photos: backupPhotos(backup).filter((photo) => !held.has(photo.id)).length, rows};
}

// Merge: the backup merged into the document as the sync merges another
// phone's version. user_id, the person, and the derived fields stay this
// phone's. Neither input is changed.
export function planMerge(current, backup) {
	return mergeDocuments(structuredClone(current), structuredClone(cleanBackup(backup)));
}

// ------------------------------------------------------------- Replace

// Content without the merge's bookkeeping, to tell an edit from a restamp.
function content(entry) {
	const {field_stamps: _stamps, restored_at: _restored, updated_at: _updated, ...rest} = entry;

	return stableJson(rest);
}

const later = (a, b) => (stampMs(a) >= stampMs(b) ? a : b);

// The marks a restore takes off an entry it brings back.
function cleaned(entry) {
	const {merged_into: _merged, removed_by: _removed, ...rest} = entry;

	return rest;
}

function remove(entry, run, now, by = 'restore') {
	const at = nextStamp(later(entry.updated_at, entry.deleted_at), now);

	return stampEntry(entry, {...entry, deleted_at: at, removed_by: {at, by, run}, updated_at: at});
}

// The backup's version of an entry written over `mine`, newer than it:
// a removed one is brought back on purpose first (restoreEntry, so the
// merge lets it win over the tombstone on every phone), then every field
// that differs is stamped now (stampEntry), so the key-by-key merge takes
// the backup's fields over any phone's.
function writeOver(mine, theirs, now) {
	const base = isLive(mine) ? mine : restoreEntry(mine, now);
	const at = isLive(mine) ? nextStamp(mine.updated_at, now) : base.updated_at;
	const restored = isLive(mine) ? {} : {restored_at: base.restored_at};

	return stampEntry(base, {...cleaned(theirs), deleted_at: null, ...restored, updated_at: at});
}

// Replace everything: {doc, counts, undo}. counts per report row: removed
// (live here, not live in the backup), back (removed here, live in the
// backup), changed (live in both, edited since), added (live in the backup,
// not here at all). undo.changes lists every entry written, {list, id,
// before, at}: the entry as it was (null when it was not here) and the
// stamp written, which planUndoReplace checks it still holds. Neither input
// is changed.
export function planReplace(current, backup, {now = Date.now(), run = 'restore'} = {}) {
	const next = structuredClone(current);
	const theirs = cleanBackup(backup);
	const changes = [];
	const perList = new Map();

	for (const key of restoreLists(current, theirs)) {
		if (key === CARD_INFO) {
			continue;
		}

		const count = {added: 0, back: 0, changed: 0, removed: 0};
		const wanted = new Map(listOf(theirs, key).filter((entry) => entry && entry.id).map((entry) => [entry.id, entry]));
		const seen = new Set();

		next[key] = listOf(current, key).map((mine) => {
			if (!mine || !mine.id) {
				return mine;
			}

			seen.add(mine.id);

			const want = wanted.get(mine.id);
			let written = null;

			if (isLive(mine) && !isLive(want)) {
				written = remove(mine, run, now);
				count.removed++;
			}
			else if (isLive(want) && !isLive(mine)) {
				written = writeOver(mine, want, now);
				count.back++;
			}
			else if (isLive(want) && content(mine) !== content(want)) {
				written = writeOver(mine, want, now);
				count.changed++;
			}

			if (!written) {
				return mine;
			}

			changes.push({at: written.updated_at, before: mine, id: mine.id, list: key});

			return written;
		});

		// Entries the backup holds that this document never saw: added as
		// they were, tombstones too, so the lists hold what the backup held.
		for (const [id, entry] of wanted) {
			if (seen.has(id)) {
				continue;
			}

			next[key].push(structuredClone(entry));

			if (isLive(entry)) {
				count.added++;
				changes.push({at: entry.updated_at, before: null, id, list: key});
			}
		}

		perList.set(key, count);
	}

	// Card records merge, so photos and notes added since stay (the header).
	next[CARD_INFO] = mergeEntries(listOf(current, CARD_INFO), listOf(theirs, CARD_INFO), mergeCardInfo);

	const rows = REPORT_ROWS.map(({keys, label}) => {
		const row = {added: 0, back: 0, changed: 0, keys, label, removed: 0};

		for (const key of keys) {
			for (const [field, value] of Object.entries(perList.get(key) || {})) {
				row[field] += value;
			}
		}

		return row;
	});

	const total = [...perList.values()].reduce((sum, count) => sum + count.added + count.back + count.changed + count.removed, 0);

	return {counts: {rows, total}, doc: next, undo: {at: new Date(now).toISOString(), changes, run}};
}

// Undo for planReplace: each entry Replace wrote goes back to what it was,
// while it still holds the stamp Replace wrote, so an edit made since, here
// or synced from another phone, stays (counts.kept). An entry Replace added
// is removed; one it removed comes back (restoreEntry); one it brought back
// or changed gets its old content again, stamped newer than Replace's
// write. Returns {doc, counts: {undone, kept}}; `doc` itself is not changed.
export function planUndoReplace(doc, undo, {id = 'undo', now = Date.now()} = {}) {
	const next = structuredClone(doc);
	const counts = {kept: 0, undone: 0};
	const byList = new Map();

	for (const change of (undo && undo.changes) || []) {
		if (!byList.has(change.list)) {
			byList.set(change.list, new Map());
		}

		byList.get(change.list).set(change.id, change);
	}

	for (const [key, changes] of byList) {
		next[key] = listOf(next, key).map((entry) => {
			const change = entry && entry.id ? changes.get(entry.id) : null;

			if (!change) {
				return entry;
			}

			if (entry.updated_at !== change.at) {
				counts.kept++;

				return entry;
			}

			counts.undone++;

			const before = change.before;

			if (!before || !isLive(before)) {
				return isLive(entry) ? remove(entry, id, now, 'restore-undo') : entry;
			}

			return writeOver(entry, before, now);
		});
	}

	return {counts, doc: next};
}

// The loud confirm's sentence for Replace, from planReplace's counts.
export function replaceSummary(counts, date) {
	const copies = counts.rows.find((row) => row.label === 'Copies') || {added: 0, back: 0, changed: 0, removed: 0};
	const n = (count, one, many) => `${count.toLocaleString('en-US')} ${count === 1 ? one : many}`;
	const parts = [
		copies.removed ? `${n(copies.removed, 'copy', 'copies')} added after it ${copies.removed === 1 ? 'is' : 'are'} removed` : null,
		copies.back ? `${n(copies.back, 'removed copy comes', 'removed copies come')} back` : null,
		copies.changed ? `${n(copies.changed, 'copy you changed goes', 'copies you changed go')} back to how ${copies.changed === 1 ? 'it was' : 'they were'}` : null,
		copies.added ? `${n(copies.added, 'copy', 'copies')} only the backup has ${copies.added === 1 ? 'is' : 'are'} added` : null,
	].filter(Boolean);
	const others = counts.rows.filter((row) => row.label !== 'Copies' && row.added + row.back + row.changed + row.removed)
		.map((row) => `${row.label}: ${row.removed} removed, ${row.back + row.added} back, ${row.changed} changed`);

	return `Your collection becomes exactly what it was on ${date}. ${parts.length ? `${parts.join(', ')}.` : 'No copy changes.'}${others.length ? ` ${others.join('. ')}.` : ''} Photos and card notes are kept. You can undo this for 7 days.`;
}
