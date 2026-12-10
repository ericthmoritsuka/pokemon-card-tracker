// Profile's Backup section (DESIGN.md section 9, "Full backup"; Eric,
// 2026-12-10): Back up now saves one ZIP with the collection and every
// photo; Restore from a backup reads one, shows what it would change
// before anything is saved, and offers Merge (the default) or Replace
// everything, with Undo for Replace as long as Start over's Undo lasts.
// The section says when the last backup was, and reminds after 30 days.
// Returns {element, stop}.

import {backupDue, replaceSummary} from './backup.js';
import {applyMerge, applyReplace, makeBackup, openBackup, previewReplace, recordBackup, restorePhotos, restoreReport, savedRestoreUndo, undoReplace} from './backup-run.js';
import {currentUser} from './auth.js';
import {isLive, loadDocument, onChange} from './collection.js';
import {errorText, h} from './dom.js';
import {formatCount} from './format.js';
import {downloadBlob} from './scan/image.js';
import {accountSettings, onSettings} from './settings.js';
import {toast} from './shell.js';
import {displayName} from './sync.js';

const n = (count, one, many) => `${formatCount(count)} ${count === 1 ? one : many}`;

const dayText = (iso) => new Date(iso).toLocaleDateString('en-US', {day: 'numeric', month: 'short', year: 'numeric'});

const mb = (bytes) => `${(bytes / (1024 * 1024)).toFixed(1)} MB`;

// The last backup line, and whether the reminder shows: shared with the
// shell's dot on the avatar (js/shell.js), so both say the same.
export async function backupState(now = Date.now()) {
	const settings = await accountSettings();

	if (!settings) {
		return null;
	}

	const doc = await loadDocument();
	const copies = (doc.cards || []).filter((entry) => entry && isLive(entry)).length;

	return backupDue(settings, copies, now);
}

export function backupCard() {
	let alive = true;
	let working = false;
	let controller = null;

	const last = h('p', {class: 'muted', id: 'backup-last'}, '');
	const reminder = h('p', {class: 'backup-reminder', hidden: true, id: 'backup-reminder'});
	const status = h('p', {'aria-live': 'polite', class: 'muted', id: 'backup-status'});
	const cancel = h('button', {class: 'small', hidden: true, id: 'backup-cancel', onclick: () => controller && controller.abort(), type: 'button'}, 'Cancel');
	const backUp = h('button', {id: 'backup-now', onclick: () => runBackup(), type: 'button'}, 'Back up now');
	const picker = h('input', {accept: '.zip,application/zip', hidden: true, id: 'backup-file', type: 'file'});
	const restore = h('button', {id: 'backup-restore', onclick: () => picker.click(), type: 'button'}, 'Restore from a backup');
	const report = h('div', {class: 'backup-report', hidden: true, id: 'backup-report'});
	const undoBox = h('div', {class: 'backup-undo', hidden: true, id: 'backup-undo'});

	const busy = (on) => {
		working = on;
		backUp.disabled = on;
		restore.disabled = on;
		cancel.hidden = !on;
	};

	async function drawLast() {
		const state = await backupState().catch(() => null);

		if (!alive || !state) {
			return;
		}

		last.textContent = state.last ? `Last backup ${dayText(state.last)}` : 'Never backed up';
		reminder.hidden = !state.due;

		if (state.due) {
			reminder.replaceChildren(
				state.days === null ? 'Never backed up' : `Last backup ${n(state.days, 'day', 'days')} ago`,
				' · ',
				h('button', {class: 'link-button', id: 'backup-reminder-now', onclick: () => runBackup(), type: 'button'}, 'Back up now')
			);
		}
	}

	async function drawUndo() {
		const kept = await savedRestoreUndo().catch(() => null);

		if (!alive) {
			return;
		}

		undoBox.hidden = !kept;

		if (kept) {
			undoBox.replaceChildren(
				h('p', {class: 'muted'}, `You replaced everything with the backup of ${kept.date || dayText(kept.at)}.`),
				h('button', {id: 'backup-undo-replace', onclick: () => runUndo(kept), type: 'button'}, 'Undo restore')
			);
		}
	}

	async function runBackup() {
		if (working) {
			return;
		}

		busy(true);
		controller = new AbortController();
		status.textContent = 'Reading your collection...';

		const started = performance.now();

		try {
			const name = await displayName().catch(() => null);
			const {blob, manifest, name: file, reasons} = await makeBackup({
				displayName: name,
				onProgress: (done, total) => {
					if (total) {
						status.textContent = `Reading photos ${formatCount(done)} of ${formatCount(total)}`;
					}
				},
				signal: controller.signal,
			});

			downloadBlob(blob, file);
			await recordBackup(new Date(manifest.created_at));

			const missing = manifest.photos_missing.length;
			const why = reasons.map(({count, why: text}) => `${formatCount(count)} ${text}`).join('; ');

			status.textContent = `Saved ${file} (${mb(blob.size)}, ${n(manifest.counts.copies, 'copy', 'copies')}, ${n(manifest.counts.photos - missing, 'photo', 'photos')}).${missing ? ` ${n(missing, 'photo is', 'photos are')} missing: ${why}. Back up again with a connection to include ${missing === 1 ? 'it' : 'them'}.` : ''}`;
			status.dataset.ms = String(Math.round(performance.now() - started));
			status.dataset.bytes = String(blob.size);
		}
		catch (err) {
			status.textContent = err && err.name === 'AbortError' ? 'Backup cancelled. Nothing was saved.' : `The backup did not work. ${errorText(err)}`;
		}
		finally {
			controller = null;
			busy(false);
			drawLast();
		}
	}

	picker.addEventListener('change', async () => {
		const file = picker.files && picker.files[0];

		picker.value = '';

		if (!file || working) {
			return;
		}

		report.hidden = true;
		status.textContent = 'Reading the backup...';

		try {
			showReport(await openBackup(file));
			status.textContent = '';
		}
		catch (err) {
			status.textContent = `This backup cannot be restored. ${(err && err.message) || errorText(err)}`;
		}
	});

	async function showReport(opened) {
		const {manifest, doc, zip} = opened;
		const date = dayText(manifest.created_at);
		const {photos, rows} = await restoreReport(doc);
		const user = currentUser();
		const foreign = Boolean(manifest.user_id && user && manifest.user_id !== user.id);
		const owner = manifest.display_name || 'another account';

		const table = h('table', {class: 'backup-table', id: 'backup-report-table'},
			h('thead', null, h('tr', null, h('th', null, ''), h('th', null, 'New here'), h('th', null, 'Already here'), h('th', null, 'Deleted here since'))),
			h('tbody', null, ...rows.map((row) => h('tr', {'data-list': row.label},
				h('th', null, row.label),
				h('td', null, formatCount(row.added)),
				h('td', null, formatCount(row.here)),
				h('td', null, formatCount(row.deleted))
			)))
		);

		const merge = h('button', {class: 'primary', id: 'backup-merge', onclick: () => run('merge'), type: 'button'}, 'Merge');
		const replace = h('button', {class: 'danger', id: 'backup-replace', onclick: () => run('replace'), type: 'button'}, 'Replace everything');
		const close = h('button', {id: 'backup-report-close', onclick: () => {
			report.hidden = true;
			report.replaceChildren();
		}, type: 'button'}, 'Cancel');

		report.replaceChildren(
			h('h4', null, `Backup of ${date}`),
			h('p', {class: 'muted', id: 'backup-report-account'}, foreign ? `This is ${owner}'s backup, not yours.` : `Account: ${manifest.display_name || 'yours'}`),
			table,
			h('p', {class: 'muted', id: 'backup-report-photos'}, `${n(photos, 'photo is', 'photos are')} new here.`),
			h('p', {id: 'backup-merge-text'}, `Merge brings back what is missing. Anything you changed or removed after ${date} stays as it is now.`),
			h('p', {class: 'muted'}, `Replace everything makes your collection exactly what it was on ${date}.`),
			h('div', {class: 'stack-links'}, merge, replace, close)
		);
		report.hidden = false;

		async function run(kind) {
			if (working) {
				return;
			}

			if (foreign && !window.confirm(`This backup belongs to ${owner}. Restore it into your account anyway?`)) {
				return;
			}

			if (kind === 'replace') {
				const counts = await previewReplace(doc);

				if (!window.confirm(replaceSummary(counts, date))) {
					return;
				}
			}

			busy(true);
			controller = new AbortController();
			status.textContent = 'Restoring...';

			try {
				let done;

				if (kind === 'merge') {
					await applyMerge(doc);
					done = `Merged the backup of ${date}.`;
				}
				else {
					const counts = await applyReplace(doc, {date});
					const copies = counts.rows.find((row) => row.label === 'Copies');

					done = `Replaced everything with the backup of ${date}: ${n(copies.removed, 'copy', 'copies')} removed, ${n(copies.back + copies.added, 'copy', 'copies')} back.`;
				}

				report.hidden = true;
				report.replaceChildren();

				const pics = await restorePhotos(zip, {
					onProgress: (at, total) => {
						if (total) {
							status.textContent = `Restoring photos ${formatCount(at)} of ${formatCount(total)}`;
						}
					},
					signal: controller.signal,
				}).catch((err) => (err && err.name === 'AbortError' ? null : Promise.reject(err)));

				const photoText = !pics ? ' Photos stopped: restore again to bring the rest back.' : pics.added ? ` ${n(pics.added, 'photo', 'photos')} saved and waiting to upload.` : '';

				status.textContent = `${done}${photoText}`;
				toast(`${done}${photoText}`, kind === 'replace' ? {action: async () => {
					const kept = await savedRestoreUndo().catch(() => null);

					if (kept) {
						runUndo(kept);
					}
				}, actionLabel: 'Undo', key: 'backup-restore', timeout: 10000} : {key: 'backup-restore'});
			}
			catch (err) {
				status.textContent = `The restore did not work. Nothing was changed. ${errorText(err)}`;
			}
			finally {
				controller = null;
				busy(false);
				drawUndo();
			}
		}
	}

	async function runUndo(kept) {
		if (working) {
			return;
		}

		busy(true);

		try {
			const counts = await undoReplace(kept);
			const text = `Restore undone. ${n(counts.undone, 'entry is', 'entries are')} as before${counts.kept ? `; ${n(counts.kept, 'entry', 'entries')} changed since ${counts.kept === 1 ? 'was' : 'were'} kept` : ''}.`;

			status.textContent = text;
			toast(text, {key: 'backup-restore'});
		}
		catch (err) {
			status.textContent = `Undo did not work. Nothing was changed. ${errorText(err)}`;
		}
		finally {
			busy(false);
			drawUndo();
		}
	}

	const stopSettings = onSettings(() => drawLast());
	const stopChange = onChange(() => drawLast());

	drawLast();
	drawUndo();

	return {
		element: h('section', {'aria-labelledby': 'backup-heading', class: 'card', id: 'backup-card'},
			h('h3', {id: 'backup-heading'}, 'Backup'),
			last,
			reminder,
			h('p', {class: 'muted'}, 'One file with your whole collection and every photo. Keep it somewhere other than this phone.'),
			h('div', {class: 'stack-links'}, backUp, restore, cancel),
			picker,
			status,
			report,
			undoBox
		),
		stop() {
			alive = false;
			stopSettings();
			stopChange();

			if (controller) {
				controller.abort();
			}
		},
	};
}
