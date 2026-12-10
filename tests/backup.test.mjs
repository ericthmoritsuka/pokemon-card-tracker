// Unit tests for full backup and restore's plans (js/backup.js; DESIGN.md
// section 9, "Full backup"; Eric, 2026-12-10): the manifest's counts and
// photo list, the reminder, the Merge report and Merge itself, Replace
// everything (what it removes, brings back, changes, and adds, and that a
// second phone's merge keeps the backup's state), and Undo of Replace.
// Plain Node, invented data only.
//
// Run: node --test tests/backup.test.mjs

import assert from 'node:assert/strict';
import {describe, test} from 'node:test';

import {backupCounts, backupDue, backupName, backupPhotos, checkManifest, manifestOf, mergeReport, photoFileName, photoFiles, planMerge, planReplace, planUndoReplace, replaceSummary} from '../js/backup.js';
import {mergeDocuments} from '../js/merge.js';

const T0 = Date.parse('2026-11-01T10:00:00.000Z');
const iso = (ms) => new Date(ms).toISOString();

const copy = (id, at, fields = {}) => ({card_id: `tst1-00${id.slice(-1)}`, catalog: 'international', created_at: iso(at), deleted_at: null, id, language: 'pt', updated_at: iso(at), variant_id: 'normal', ...fields});

// The backup: copies a, b, c live, d removed; a binder; a list; a wish; a
// card record with two photos (one with a detail copy) and a removed one.
function backupDoc() {
	return {
		binders: [{created_at: iso(T0), id: 'binder1', name: 'Red binder', slots: [], updated_at: iso(T0)}],
		card_info: [{card_id: 'tst1-001', catalog: 'international', id: 'international~tst1-001~pt', language: 'pt', photos: [
			{created_at: iso(T0), deleted_at: null, id: 'p1', path: 'u1/p1/p1.webp', side: 'front'},
			{created_at: iso(T0), deleted_at: null, detail: {height: 2000, type: 'image/webp', width: 1400}, id: 'p2', path: 'u1/p2/p2.webp', side: 'back'},
			{created_at: iso(T0), deleted_at: iso(T0), id: 'p3', path: 'u1/p3/p3.webp', side: 'front'},
		], updated_at: iso(T0)}],
		cards: [copy('a', T0), copy('b', T0), copy('c', T0), copy('d', T0, {deleted_at: iso(T0)})],
		collections: [{created_at: iso(T0), id: 'col1', name: 'Favorites', updated_at: iso(T0)}],
		goals: [],
		person: 'me',
		photo_index_v2: [{id: 'x'}],
		settings: {theme: 'fire', updated_at: iso(T0)},
		updated_at: iso(T0),
		user_id: 'u1',
		wishlist: [{created_at: iso(T0), id: 'w1', updated_at: iso(T0)}],
	};
}

// The phone now: a was removed after the backup, b edited, c as it was,
// e added; the binder renamed; a new photo p4 on the record.
function currentDoc() {
	const doc = structuredClone(backupDoc());
	const T1 = T0 + 86400000;

	doc.cards = [
		copy('a', T0, {deleted_at: iso(T1), updated_at: iso(T1)}),
		copy('b', T0, {condition: 'Played', updated_at: iso(T1)}),
		copy('c', T0),
		copy('d', T0, {deleted_at: iso(T0)}),
		copy('e', T1),
	];
	doc.binders[0] = {...doc.binders[0], name: 'Blue binder', updated_at: iso(T1)};
	doc.card_info[0].photos.push({created_at: iso(T1), deleted_at: null, id: 'p4', path: 'u1/p4/p4.webp', side: 'front'});
	doc.settings = {last_backup_at: iso(T0), theme: 'water', updated_at: iso(T1)};

	return doc;
}

const live = (doc, key = 'cards') => doc[key].filter((entry) => !entry.deleted_at).map((entry) => entry.id).sort();
const byId = (doc, id, key = 'cards') => doc[key].find((entry) => entry.id === id);

describe('the backup file', () => {
	test('names the file by the day', () => {
		assert.equal(backupName(new Date(2026, 11, 10, 23, 59)), 'card-tracker-backup-2026-12-10.zip');
	});

	test('lists the live photos of live records, with their detail copies', () => {
		assert.deepEqual(backupPhotos(backupDoc()).map((photo) => [photo.id, Boolean(photo.detail)]), [['p1', false], ['p2', true]]);
		assert.equal(photoFileName('p2', 'image/webp', true), 'photos/p2-detail.webp');
		assert.equal(photoFileName('p1', 'image/jpeg'), 'photos/p1.jpg');
		assert.deepEqual([...photoFiles(['manifest.json', 'photos/p1.webp', 'photos/p2.webp', 'photos/p2-detail.webp', 'photos/../x.webp'])], [
			['p1', {detail: null, main: 'photos/p1.webp'}],
			['p2', {detail: 'photos/p2-detail.webp', main: 'photos/p2.webp'}],
		]);
	});

	test('the manifest counts live entries', () => {
		assert.deepEqual(backupCounts(backupDoc()), {binders: 1, copies: 3, lists: 1, photos: 2, wishlist: 1});

		const manifest = manifestOf({at: '2026-12-10T12:00:00.000Z', displayName: 'Eric', doc: backupDoc(), missing: ['p2'], version: 'v162'});

		assert.deepEqual(manifest, {
			app: 'card-tracker',
			app_version: 'v162',
			counts: {binders: 1, copies: 3, lists: 1, photos: 2, wishlist: 1},
			created_at: '2026-12-10T12:00:00.000Z',
			display_name: 'Eric',
			format: 1,
			photos_missing: ['p2'],
			user_id: 'u1',
		});
		assert.equal(checkManifest(manifest), null);
		assert.match(checkManifest({app: 'other'}).message, /not a backup/);
		assert.match(checkManifest({...manifest, format: 2}).message, /newer version/);
	});
});

describe('the reminder', () => {
	const now = Date.parse('2026-12-10T12:00:00.000Z');

	test('never backed up: due once there is a copy', () => {
		assert.deepEqual(backupDue({}, 0, now), {days: null, due: false, last: null});
		assert.deepEqual(backupDue(null, 3, now), {days: null, due: true, last: null});
	});

	test('due after 30 days', () => {
		assert.equal(backupDue({last_backup_at: '2026-11-10T12:00:00.000Z'}, 3, now).due, false);
		assert.deepEqual(backupDue({last_backup_at: '2026-11-06T12:00:00.000Z'}, 3, now), {days: 34, due: true, last: '2026-11-06T12:00:00.000Z'});
	});
});

describe('Merge', () => {
	test('the report counts per list', () => {
		const report = mergeReport(currentDoc(), backupDoc());
		const copies = report.rows.find((row) => row.label === 'Copies');

		assert.deepEqual({added: copies.added, deleted: copies.deleted, here: copies.here}, {added: 0, deleted: 1, here: 2});
		assert.equal(report.photos, 0);

		const empty = mergeReport({cards: []}, backupDoc());

		assert.deepEqual(empty.rows.map((row) => [row.label, row.added]), [['Copies', 3], ['Binders', 1], ['Lists', 1], ['Wishlist', 1], ['Trades and sales', 0]]);
		assert.equal(empty.photos, 2);
	});

	test('brings back what is missing, never a later edit or removal', () => {
		const wiped = {cards: [copy('e', T0 + 86400000)], person: 'me', user_id: 'u1'};
		const merged = planMerge(wiped, backupDoc());

		assert.deepEqual(live(merged), ['a', 'b', 'c', 'e']);
		assert.equal(merged.user_id, 'u1');
		assert.equal(merged.photo_index_v2, undefined, 'derived fields stay this phone\'s');

		const kept = planMerge(currentDoc(), backupDoc());

		assert.deepEqual(live(kept), ['b', 'c', 'e'], 'a stays removed');
		assert.equal(byId(kept, 'b').condition, 'Played', 'the later edit stays');
		assert.equal(kept.binders[0].name, 'Blue binder');
		assert.equal(kept.settings.theme, 'water');
	});
});

describe('Replace everything', () => {
	const now = T0 + 2 * 86400000;

	test('makes every list what the backup held', () => {
		const current = currentDoc();
		const {counts, doc, undo} = planReplace(current, backupDoc(), {now, run: 'r1'});
		const copies = counts.rows.find((row) => row.label === 'Copies');

		assert.deepEqual({added: copies.added, back: copies.back, changed: copies.changed, removed: copies.removed}, {added: 0, back: 1, changed: 1, removed: 1});
		assert.deepEqual(live(doc), ['a', 'b', 'c']);
		assert.equal(byId(doc, 'b').condition, undefined);
		assert.ok(byId(doc, 'a').restored_at, 'a was brought back on purpose');
		assert.deepEqual(byId(doc, 'e').removed_by, {at: byId(doc, 'e').deleted_at, by: 'restore', run: 'r1'});
		assert.equal(doc.binders[0].name, 'Red binder');
		assert.deepEqual(doc.card_info[0].photos.map((photo) => photo.id), ['p1', 'p2', 'p3', 'p4'], 'photos are kept');
		assert.equal(doc.settings.theme, 'water', 'settings stay');
		assert.equal(undo.changes.length, 4);
		assert.ok(byId(doc, 'c') === byId(current, 'c') || byId(doc, 'c').updated_at === byId(current, 'c').updated_at, 'c is left alone');
		assert.match(replaceSummary(counts, 'Nov 1, 2026'), /^Your collection becomes exactly what it was on Nov 1, 2026\. 1 copy added after it is removed, 1 removed copy comes back, 1 copy you changed goes back to how it was\. Binders: 0 removed, 0 back, 1 changed\./);
	});

	test('another phone that still holds the old state takes the backup\'s', () => {
		const other = currentDoc();
		const {doc} = planReplace(currentDoc(), backupDoc(), {now, run: 'r1'});

		for (const merged of [mergeDocuments(other, doc), mergeDocuments(doc, other)]) {
			assert.deepEqual(live(merged), ['a', 'b', 'c']);
			assert.equal(byId(merged, 'b').condition, undefined);
			assert.equal(merged.binders[0].name, 'Red binder');
		}
	});

	test('adds what only the backup has, tombstones included', () => {
		const {counts, doc} = planReplace({cards: [], person: 'me', user_id: 'u2'}, backupDoc(), {now});

		assert.deepEqual(live(doc), ['a', 'b', 'c']);
		assert.ok(byId(doc, 'd').deleted_at);
		assert.equal(counts.rows[0].added, 3);
		assert.equal(doc.user_id, 'u2');
	});
});

describe('Undo of Replace', () => {
	const now = T0 + 2 * 86400000;

	test('puts back exactly what Replace changed', () => {
		const current = currentDoc();
		const replaced = planReplace(current, backupDoc(), {now, run: 'r1'});
		const {counts, doc} = planUndoReplace(replaced.doc, replaced.undo, {id: 'u', now: now + 1000});

		assert.deepEqual(counts, {kept: 0, undone: 4});
		assert.deepEqual(live(doc), live(current));
		assert.equal(byId(doc, 'b').condition, 'Played');
		assert.equal(byId(doc, 'e').removed_by, undefined);
		assert.equal(doc.binders[0].name, 'Blue binder');

		// And another phone that saw the Replace takes the Undo.
		const merged = mergeDocuments(replaced.doc, doc);

		assert.deepEqual(live(merged), live(current));
		assert.equal(byId(merged, 'b').condition, 'Played');
	});

	test('keeps an entry edited since', () => {
		const replaced = planReplace(currentDoc(), backupDoc(), {now, run: 'r1'});
		const edited = structuredClone(replaced.doc);
		const b = byId(edited, 'b');

		b.condition = 'Near Mint';
		b.updated_at = iso(now + 500);

		const {counts, doc} = planUndoReplace(edited, replaced.undo, {now: now + 1000});

		assert.deepEqual(counts, {kept: 1, undone: 3});
		assert.equal(byId(doc, 'b').condition, 'Near Mint');
	});

	test('removes what Replace added', () => {
		const replaced = planReplace({cards: [copy('e', T0)]}, backupDoc(), {now});
		const {doc} = planUndoReplace(replaced.doc, replaced.undo, {now: now + 1000});

		assert.deepEqual(live(doc), ['e']);
	});
});
