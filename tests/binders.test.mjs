// Tests for binders (js/binders.js and js/binders-view.js).
//
// The first part is plain Node: the one-pocket rule, moves, page math, and
// what survives a merge. The second drives headless Chromium at 360 x 740
// against tests/pages-server.mjs, with every outside service faked: TCGdex,
// and Supabase through tests/fake-supabase.mjs (signed out, any Supabase
// request fails the test).
//
// The browser tests run against the real app.js, index.html, and sw.js,
// served untouched. INTEGRATION below holds the binder lines those files
// carry, and a test asserts that each one is there.
//
// Run: PLAYWRIGHT=/path/to/node_modules/playwright node --test tests/binders.test.mjs

import assert from 'node:assert/strict';
import {readFile, readdir} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {after, before, describe, test} from 'node:test';

import {
	binderStats,
	cellOf,
	clampPage,
	cleanFields,
	coverTextColor,
	fillFromTray,
	fillPlaceholders,
	copyClaims,
	heldCopies,
	layoutOf,
	locate,
	openPockets,
	pageOfPocket,
	pageSlots,
	placeFromTray,
	placeholderList,
	placeholdersFor,
	placements,
	planResize,
	pocketToTray,
	positionOf,
	resizedBinder,
	restorePlaceholders,
	setPocket,
	slotKind,
	slotsOf,
	stageCards,
	stagedOf,
	swapPockets,
	totalPockets,
	trayCandidates,
	trayOf,
	unplaced,
	unstageCards,
	validGrid,
} from '../js/binders.js';
import {mergeDocuments, nextStamp} from '../js/merge.js';
import {fakeRates} from './fake-rates.mjs';
import {untilInPage} from './poll.mjs';

const at = (minute) => `2026-10-01T10:${String(minute).padStart(2, '0')}:00.000Z`;

const binderOf = (id, fields = {}) => ({
	art: [],
	cols: 3,
	cover_color: '#1b1b1f',
	created_at: at(0),
	deleted_at: null,
	id,
	name: `Binder ${id}`,
	notes: '',
	page_count: 4,
	rows: 3,
	slots: [],
	updated_at: at(0),
	...fields,
});

const card = (id, fields = {}) => ({card_id: `tst1-${id}`, catalog: 'international', created_at: at(0), deleted_at: null, id, language: 'pt', updated_at: at(0), ...fields});

// Applies changed binders the way mergeIntoLocal does.
const apply = (binders, changed) => mergeDocuments({binders}, {binders: changed}).binders;

const where = (binders, entryId) => {
	const found = locate(binders, entryId);

	return found && `${found.binder_id}:${found.page}:${found.position}`;
};

const count = (binders, entryId) => binders.flatMap((binder) => binder.slots).filter((slot) => slot.entry_id === entryId).length;

// ------------------------------------------------------------ unit tests

describe('grid and page math', () => {
	test('grids run from 1 x 1 to 5 x 4 either way up, never 5 x 5', () => {
		assert.ok(validGrid(1, 1));
		assert.ok(validGrid(3, 3));
		assert.ok(validGrid(5, 4));
		assert.ok(validGrid(4, 5));
		assert.ok(!validGrid(5, 5));
		assert.ok(!validGrid(0, 3));
		assert.ok(!validGrid(6, 1));
		assert.ok(!validGrid(2.5, 2));
	});

	test('positions run across each row, then down', () => {
		const binder = binderOf('a', {cols: 4, rows: 3});

		assert.deepEqual(cellOf(binder, 1), {col: 1, row: 1});
		assert.deepEqual(cellOf(binder, 4), {col: 4, row: 1});
		assert.deepEqual(cellOf(binder, 5), {col: 1, row: 2});
		assert.deepEqual(cellOf(binder, 12), {col: 4, row: 3});
		assert.equal(positionOf(binder, 2, 3), 7);
		assert.equal(totalPockets(binder), 48);
	});

	test('a pocket number across the binder maps to its page and position', () => {
		const binder = binderOf('a');

		assert.deepEqual(pageOfPocket(binder, 1), {page: 1, position: 1});
		assert.deepEqual(pageOfPocket(binder, 9), {page: 1, position: 9});
		assert.deepEqual(pageOfPocket(binder, 10), {page: 2, position: 1});
		assert.deepEqual(pageOfPocket(binder, 36), {page: 4, position: 9});
	});

	test('page numbers are clamped to the binder', () => {
		const binder = binderOf('a');

		assert.equal(clampPage(binder, 0), 1);
		assert.equal(clampPage(binder, '3'), 3);
		assert.equal(clampPage(binder, 99), 4);
		assert.equal(clampPage(binder, 'x'), 1);
	});

	test('fields are checked and tidied', () => {
		assert.deepEqual(cleanFields({cols: '4', cover_color: '#ABCDEF', name: '  Mega  ', notes: ' hi ', page_count: '20', rows: '5'}),
			{cols: 4, cover_color: '#abcdef', name: 'Mega', notes: 'hi', page_count: 20, rows: 5});
		assert.equal(cleanFields({cols: 3, cover_color: 'red', name: 'x', page_count: 1, rows: 3}).cover_color, '#1d2e60');
		assert.throws(() => cleanFields({cols: 3, name: ' ', page_count: 1, rows: 3}), /needs a name/);
		assert.throws(() => cleanFields({cols: 5, name: 'x', page_count: 1, rows: 5}), /5 x 4/);
		assert.throws(() => cleanFields({cols: 3, name: 'x', page_count: 0, rows: 3}), /Pages run/);
		assert.throws(() => cleanFields({cols: 3, name: 'x', page_count: 201, rows: 3}), /Pages run/);
	});

	test('cover text is white on dark covers and dark on light ones', () => {
		assert.equal(coverTextColor('#1b1b1f'), '#ffffff');
		assert.equal(coverTextColor('#1d2e60'), '#ffffff');
		assert.equal(coverTextColor('#ffcb05'), '#1b1b1f');
		assert.equal(coverTextColor('#f4f4f6'), '#1b1b1f');
	});

	test('a new stamp is always newer than the last one', () => {
		const now = Date.parse(at(5));

		assert.equal(nextStamp(at(1), now), at(5));
		assert.equal(nextStamp(at(5), now), '2026-10-01T10:05:00.001Z');
		assert.equal(nextStamp(at(9), now), '2026-10-01T10:09:00.001Z');
		assert.equal(nextStamp(null, now), at(5));
	});
});

describe('the one-pocket rule', () => {
	test('placing a copy fills the pocket and bumps the binder', () => {
		let binders = [binderOf('a')];
		const changed = setPocket(binders, {at: at(1), binderId: 'a', content: {entry_id: 'c1'}, page: 1, position: 1});

		assert.equal(changed.length, 1);
		assert.equal(changed[0].updated_at, at(1));
		assert.equal(binders[0].slots.length, 0, 'the input is not changed');
		binders = apply(binders, changed);
		assert.equal(where(binders, 'c1'), 'a:1:1');
	});

	test('placing a copy that is in another binder moves it, and both binders change', () => {
		let binders = [binderOf('a'), binderOf('b')];

		binders = apply(binders, setPocket(binders, {at: at(1), binderId: 'a', content: {entry_id: 'c1'}, page: 2, position: 5}));

		const changed = setPocket(binders, {at: at(2), binderId: 'b', content: {entry_id: 'c1'}, page: 1, position: 3});

		assert.deepEqual(changed.map((binder) => binder.id).sort(), ['a', 'b']);
		binders = apply(binders, changed);
		assert.equal(where(binders, 'c1'), 'b:1:3');
		assert.equal(count(binders, 'c1'), 1, 'the copy sits in one pocket');
		assert.deepEqual(slotsOf(binders.find((binder) => binder.id === 'a')), [], 'the old pocket is empty');
		assert.deepEqual(binders.find((binder) => binder.id === 'a').slots, [{cleared: true, page: 2, placed_at: at(2), position: 5}], 'and says it was emptied');
	});

	test('a move inside one binder leaves the old pocket empty', () => {
		let binders = [binderOf('a')];

		binders = apply(binders, setPocket(binders, {at: at(1), binderId: 'a', content: {entry_id: 'c1'}, page: 1, position: 1}));
		binders = apply(binders, setPocket(binders, {at: at(2), binderId: 'a', content: {entry_id: 'c1'}, page: 3, position: 9}));
		assert.equal(where(binders, 'c1'), 'a:3:9');
		assert.equal(count(binders, 'c1'), 1);
	});

	test('dragging between pockets moves into an empty one, swaps with a filled one, and moving back undoes it', () => {
		let binders = [binderOf('a')];
		const want = {card_id: 'tst1-004', catalog: 'international', image: null, name: 'Invented Mon', variant_id: null};

		binders = apply(binders, setPocket(binders, {at: at(1), binderId: 'a', content: {entry_id: 'c1'}, page: 1, position: 1}));
		binders = apply(binders, setPocket(binders, {at: at(2), binderId: 'a', content: {want}, page: 2, position: 3}));

		binders = apply(binders, swapPockets(binders, {at: at(3), binderId: 'a', from: {page: 1, position: 1}, to: {page: 1, position: 5}}));
		assert.equal(where(binders, 'c1'), 'a:1:5');
		assert.equal(slotsOf(binders[0]).length, 2, 'the old pocket is empty');

		binders = apply(binders, swapPockets(binders, {at: at(4), binderId: 'a', from: {page: 1, position: 5}, to: {page: 2, position: 3}}));
		assert.equal(where(binders, 'c1'), 'a:2:3');
		assert.equal(slotsOf(binders[0]).find((slot) => slot.want).position, 5, 'the placeholder took the card\'s pocket');

		binders = apply(binders, swapPockets(binders, {at: at(5), binderId: 'a', from: {page: 2, position: 3}, to: {page: 1, position: 5}}));
		assert.equal(where(binders, 'c1'), 'a:1:5');
		assert.equal(slotsOf(binders[0]).find((slot) => slot.want).page, 2);

		assert.throws(() => swapPockets(binders, {binderId: 'a', from: {page: 1, position: 2}, to: {page: 1, position: 3}}), /is empty/);
		binders.push(binderOf('g', {rule: {order: 'dex', source: {id: 'list-1', kind: 'checklist'}}, slots: [{entry_id: 'c9', page: 1, position: 1}]}));
		assert.throws(() => swapPockets(binders, {binderId: 'g', from: {page: 1, position: 1}, to: {page: 1, position: 2}}), /made from a list/);
	});

	test('a pocket holds one thing: a new card replaces what was there', () => {
		let binders = [binderOf('a')];

		binders = apply(binders, setPocket(binders, {at: at(1), binderId: 'a', content: {entry_id: 'c1'}, page: 1, position: 1}));
		binders = apply(binders, setPocket(binders, {at: at(2), binderId: 'a', content: {entry_id: 'c2'}, page: 1, position: 1}));
		assert.equal(where(binders, 'c2'), 'a:1:1');
		assert.equal(where(binders, 'c1'), null, 'the replaced copy is unplaced');
		assert.equal(binders[0].slots.length, 1);
	});

	test('placeholders, empty on purpose, and taking out', () => {
		let binders = [binderOf('a')];
		const want = {card_id: 'tst1-025', catalog: 'international', image: null, name: 'Pikachu', variant_id: null};

		binders = apply(binders, setPocket(binders, {at: at(1), binderId: 'a', content: {want}, page: 1, position: 2}));
		binders = apply(binders, setPocket(binders, {at: at(2), binderId: 'a', content: {empty: true}, page: 1, position: 3}));
		binders = apply(binders, setPocket(binders, {at: at(3), binderId: 'a', content: {entry_id: 'c1'}, page: 1, position: 4}));

		const slots = pageSlots(binders[0], 1, placements(binders));

		assert.equal(slots.get(2).want.name, 'Pikachu');
		assert.equal(slots.get(3).empty, true);
		assert.equal(slots.get(4).entry_id, 'c1');
		assert.deepEqual(placeholdersFor(binders, 'international', 'tst1-025'), [{binder_id: 'a', binder_name: 'Binder a', page: 1, position: 2}]);
		assert.deepEqual(placeholdersFor(binders, 'ja', 'tst1-025'), [], 'a placeholder is for one catalog');

		binders = apply(binders, setPocket(binders, {at: at(4), binderId: 'a', content: null, page: 1, position: 4}));
		assert.equal(where(binders, 'c1'), null, 'taking a card out leaves the pocket empty');
		assert.equal(pageSlots(binders[0], 1, placements(binders)).has(4), false);
	});

	test('placeholders for the scanner: listed in binder order, filled by saved copies, and put back', () => {
		const want = (id) => ({card_id: `tst1-${id}`, catalog: 'international', image: null, name: `Card ${id}`, variant_id: null});
		// Binder b was made first, so it comes first, whatever the order kept.
		let binders = [binderOf('a', {created_at: at(2)}), binderOf('b', {created_at: at(1)})];

		binders = apply(binders, setPocket(binders, {at: at(3), binderId: 'a', content: {want: want('025')}, page: 1, position: 1}));
		binders = apply(binders, setPocket(binders, {at: at(4), binderId: 'b', content: {want: want('025')}, page: 2, position: 5}));
		binders = apply(binders, setPocket(binders, {at: at(5), binderId: 'b', content: {want: {...want('004'), catalog: undefined}}, page: 1, position: 3}));

		assert.deepEqual(placeholderList(binders).map((spot) => [spot.binder_id, spot.page, spot.position, spot.card_id, spot.catalog]), [
			['b', 1, 3, 'tst1-004', null],
			['b', 2, 5, 'tst1-025', 'international'],
			['a', 1, 1, 'tst1-025', 'international'],
		]);

		const rows = [
			{binderId: 'b', cardId: 'tst1-025', entryId: 'c1', page: 2, position: 5},
			{binderId: 'a', cardId: 'tst1-025', entryId: 'c2', page: 1, position: 1},
			// Filled on another phone since: passed over.
			{binderId: 'b', cardId: 'tst1-999', entryId: 'c3', page: 1, position: 3},
		];
		const filled = fillPlaceholders(binders, rows, {at: at(6)});

		assert.deepEqual(filled.done.map((row) => [row.entryId, row.want.card_id]), [['c1', 'tst1-025'], ['c2', 'tst1-025']]);
		assert.deepEqual(filled.passed.map((row) => row.entryId), ['c3']);
		assert.equal(filled.changed.length, 2);
		binders = apply(binders, filled.changed);
		assert.equal(where(binders, 'c1'), 'b:2:5');
		assert.equal(where(binders, 'c2'), 'a:1:1');
		assert.deepEqual(placeholderList(binders).map((spot) => spot.card_id), ['tst1-004'], 'the placeholders filled are gone');

		// The same placeholder twice: the second finds a card there and is passed over.
		const twice = fillPlaceholders(binders, [{binderId: 'b', cardId: 'tst1-004', entryId: 'c4', page: 1, position: 3}, {binderId: 'b', cardId: 'tst1-004', entryId: 'c5', page: 1, position: 3}], {at: at(7)});

		assert.deepEqual(twice.done.map((row) => row.entryId), ['c4']);
		assert.deepEqual(twice.passed.map((row) => row.entryId), ['c5']);

		// Undo: the placeholders come back, except where the copy was moved since.
		binders = apply(binders, setPocket(binders, {at: at(8), binderId: 'a', content: {entry_id: 'c2'}, page: 3, position: 9}));

		const back = restorePlaceholders(binders, filled.done, {at: at(9)});

		assert.deepEqual(back.done.map((row) => row.entryId), ['c1']);
		assert.deepEqual(back.passed.map((row) => row.entryId), ['c2']);
		binders = apply(binders, back.changed);
		assert.equal(where(binders, 'c1'), null);
		assert.equal(pageSlots(binders[1], 2, placements(binders)).get(5).want.card_id, 'tst1-025');
		assert.equal(where(binders, 'c2'), 'a:3:9');

		// Two placeholders in one binder, filled in one go: both stay after the merge.
		let one = [binderOf('d')];

		one = apply(one, setPocket(one, {at: at(10), binderId: 'd', content: {want: want('007')}, page: 1, position: 1}));
		one = apply(one, setPocket(one, {at: at(11), binderId: 'd', content: {want: want('007')}, page: 1, position: 2}));

		const both = fillPlaceholders(one, [{binderId: 'd', cardId: 'tst1-007', entryId: 'd1', page: 1, position: 1}, {binderId: 'd', cardId: 'tst1-007', entryId: 'd2', page: 1, position: 2}], {at: at(12)});

		assert.equal(both.changed.length, 1);
		one = apply(one, both.changed);
		assert.equal(where(one, 'd1'), 'd:1:1');
		assert.equal(where(one, 'd2'), 'd:1:2');
	});

	test('pockets outside the grid are refused', () => {
		const binders = [binderOf('a')];

		assert.throws(() => setPocket(binders, {binderId: 'a', content: {empty: true}, page: 5, position: 1}), /not in this binder/);
		assert.throws(() => setPocket(binders, {binderId: 'a', content: {empty: true}, page: 1, position: 10}), /not in this binder/);
		assert.throws(() => setPocket(binders, {binderId: 'zz', content: {empty: true}, page: 1, position: 1}), /not on this phone/);
	});

	test('unplaced and stats count live copies only', () => {
		let binders = [binderOf('a'), binderOf('b', {deleted_at: at(1), updated_at: at(1)})];
		const cards = [card('c1'), card('c2'), card('c3'), card('c4', {deleted_at: at(1)})];

		// A copy in a deleted binder is unplaced.
		binders[1].slots = [{entry_id: 'c3', page: 1, placed_at: at(0), position: 1}];
		binders = apply(binders, setPocket(binders, {at: at(2), binderId: 'a', content: {entry_id: 'c1'}, page: 1, position: 1}));
		binders = apply(binders, setPocket(binders, {at: at(3), binderId: 'a', content: {entry_id: 'c4'}, page: 1, position: 2}));
		binders = apply(binders, setPocket(binders, {at: at(4), binderId: 'a', content: {want: {card_id: 'x'}}, page: 1, position: 3}));

		assert.deepEqual(unplaced(cards, binders).map((entry) => entry.id), ['c2', 'c3']);

		const live = new Set(cards.filter((entry) => !entry.deleted_at).map((entry) => entry.id));

		assert.deepEqual(binderStats(binders[0], placements(binders), live), {filled: 1, total: 36, wanted: 1}, 'a deleted copy does not count as filled');
	});

});

// A slot as [page, position, what]: an entry id, "want:<card>", "empty", or
// "art".
const shapeOf = (slots) => slots.map((slot) => [slot.page, slot.position, slot.entry_id || (slot.want ? `want:${slot.want.card_id}` : slot.empty ? 'empty' : 'art')]);

const want = (cardId) => ({card_id: cardId, catalog: 'international', image: null, name: cardId, variant_id: null});

describe('resizing a binder (Eric, 2026-10-02)', () => {
	test('a growing grid keeps every card at its row and column, with new pockets empty on the right and at the bottom', () => {
		const binder = binderOf('a', {
			page_count: 2,
			slots: [
				{entry_id: 'c1', page: 1, placed_at: at(0), position: 1},
				{entry_id: 'c2', page: 1, placed_at: at(0), position: 6},
				{page: 1, placed_at: at(0), position: 9, want: want('tst1-009')},
				{empty: true, page: 2, placed_at: at(0), position: 5},
			],
		});
		const plan = planResize(binder, {cols: 4, page_count: 2, rows: 4});

		assert.equal(plan.how, 'grow');
		assert.equal(plan.page_count, 2, 'pages unchanged');
		assert.equal(plan.added, 0);
		// Row 2, column 3 is position 6 of 3 x 3 and position 7 of 4 x 4.
		assert.deepEqual(shapeOf(plan.slots), [[1, 1, 'c1'], [1, 7, 'c2'], [1, 11, 'want:tst1-009'], [2, 6, 'empty']]);
		assert.deepEqual(plan.toTray, []);
		assert.equal(plan.moved, 0, 'nothing changes row or column');
		assert.equal(plan.layout, 1, 'a binder with no layout counts as 0, and a change of shape adds one');
	});

	test('a shrinking grid where every card still fits keeps them in place and cuts the empty edge', () => {
		const binder = binderOf('a', {
			layout: 4,
			slots: [
				{entry_id: 'c1', page: 1, placed_at: at(0), position: 1},
				{entry_id: 'c2', page: 1, placed_at: at(0), position: 5},
				{empty: true, page: 3, placed_at: at(0), position: 4},
			],
		});
		const plan = planResize(binder, {cols: 2, page_count: 4, rows: 2});

		assert.equal(plan.how, 'keep');
		assert.deepEqual(shapeOf(plan.slots), [[1, 1, 'c1'], [1, 4, 'c2'], [3, 3, 'empty']]);
		assert.equal(plan.page_count, 4);
		assert.equal(plan.layout, 5);
	});

	test('a shrink that would push a card out reflows in reading order: plain empty pockets close up, placeholders and empty-on-purpose move with the cards', () => {
		const binder = binderOf('a', {
			page_count: 2,
			slots: [
				{entry_id: 'c1', page: 1, placed_at: at(0), position: 1},
				{page: 1, placed_at: at(0), position: 3, want: want('tst1-003')},
				{empty: true, page: 1, placed_at: at(0), position: 5},
				{entry_id: 'c2', page: 1, placed_at: at(0), position: 9},
				{entry_id: 'c3', page: 2, placed_at: at(0), position: 2},
			],
		});
		const plan = planResize(binder, {cols: 2, page_count: 2, rows: 2});

		assert.equal(plan.how, 'reflow');
		assert.deepEqual(shapeOf(plan.slots), [[1, 1, 'c1'], [1, 2, 'want:tst1-003'], [1, 3, 'empty'], [1, 4, 'c2'], [2, 1, 'c3']]);
		assert.equal(plan.page_count, 2, 'they fit in the pages there are');
		assert.deepEqual(plan.toTray, []);
	});

	test('a reflow adds pages so nothing falls out, and says how many', () => {
		const slots = [];

		for (let i = 1; i <= 9; i++) {
			slots.push({entry_id: `c${i}`, page: 1, placed_at: at(0), position: i});
		}

		slots.push({page: 2, placed_at: at(0), position: 1, want: want('tst1-010')});

		const binder = binderOf('a', {page_count: 2, slots});
		const plan = planResize(binder, {cols: 2, page_count: 2, rows: 2});

		assert.equal(plan.how, 'reflow');
		assert.equal(plan.page_count, 3, '10 pockets in use need 3 pages of 4');
		assert.equal(plan.added, 1);
		assert.deepEqual(plan.toTray, []);
		assert.deepEqual(shapeOf(plan.slots).at(-1), [3, 2, 'want:tst1-010']);
	});

	test('fewer pages still push cards out, and they land in the tray in reading order', () => {
		const binder = binderOf('a', {
			slots: [
				{entry_id: 'c1', page: 1, placed_at: at(0), position: 1},
				{entry_id: 'c2', page: 3, placed_at: at(0), position: 2},
				{page: 4, placed_at: at(0), position: 1, want: want('tst1-004')},
				{entry_id: 'c3', page: 4, placed_at: at(0), position: 9},
			],
			staged: ['c9'],
		});
		const plan = planResize(binder, {cols: 3, page_count: 2, rows: 3});

		assert.equal(plan.how, 'same');
		assert.deepEqual(plan.toTray, ['c2', 'c3']);
		assert.deepEqual(plan.dropped, {art: 0, empties: 0, wants: 1});
		assert.equal(plan.layout, 0, 'the grid kept its shape');

		// A reflow with fewer pages asked for does not add them back.
		const reflow = planResize(binder, {cols: 2, page_count: 1, rows: 2});

		assert.equal(reflow.how, 'reflow');
		assert.equal(reflow.page_count, 1);
		assert.deepEqual(shapeOf(reflow.slots), [[1, 1, 'c1'], [1, 2, 'c2'], [1, 3, 'want:tst1-004'], [1, 4, 'c3']]);

		const {binder: next} = resizedBinder(binder, {cols: 3, page_count: 2, rows: 3}, {at: at(5)});

		assert.deepEqual(next.staged, ['c9', 'c2', 'c3'], 'after the cards already in the tray');
		assert.deepEqual(shapeOf(next.slots), [[1, 1, 'c1']]);
		assert.equal(next.page_count, 2);
		assert.ok(next.updated_at > binder.updated_at);
		assert.equal(binder.slots.length, 4, 'the binder passed in is not changed');
	});

	test('Michi art is cleared on any change of shape, and kept when only the pages change', () => {
		const binder = binderOf('a', {
			art: [{first_position: 1, id: 'art1', page: 2}],
			slots: [
				{entry_id: 'c1', page: 1, placed_at: at(0), position: 1},
				{art: {art_id: 'art1', tile: 0}, page: 2, position: 1},
			],
		});
		const grown = resizedBinder(binder, {cols: 4, page_count: 4, rows: 3}, {at: at(5)});

		assert.deepEqual(shapeOf(grown.binder.slots), [[1, 1, 'c1']]);
		assert.deepEqual(grown.binder.art, []);
		assert.equal(grown.plan.dropped.art, 1);
		assert.equal(grown.binder.layout, 1);

		const longer = resizedBinder(binder, {cols: 3, page_count: 6, rows: 3}, {at: at(5)});

		assert.deepEqual(shapeOf(longer.binder.slots), [[1, 1, 'c1'], [2, 1, 'art']]);
		assert.equal(longer.binder.art.length, 1);
		assert.equal(layoutOf(longer.binder), 0);
	});

	test('the layout number goes up on every change of shape', () => {
		let binder = binderOf('a', {slots: [{entry_id: 'c1', page: 1, placed_at: at(0), position: 1}]});

		assert.equal(layoutOf(binder), 0);
		binder = resizedBinder(binder, {cols: 4, page_count: 4, rows: 3}).binder;
		binder = resizedBinder(binder, {cols: 4, page_count: 8, rows: 3}).binder;
		binder = resizedBinder(binder, {cols: 2, page_count: 8, rows: 2}).binder;
		assert.equal(layoutOf(binder), 2);
		assert.equal(layoutOf({layout: -1}), 0);
		assert.equal(layoutOf({layout: 'x'}), 0);
	});

	test('"Empty into the tray" moves every card to the tray in reading order and empties every pocket', () => {
		const binder = binderOf('a', {
			slots: [
				{entry_id: 'c2', page: 2, placed_at: at(0), position: 1},
				{entry_id: 'c1', page: 1, placed_at: at(0), position: 4},
				{page: 1, placed_at: at(0), position: 5, want: want('tst1-005')},
				{empty: true, page: 1, placed_at: at(0), position: 6},
			],
		});
		const {binder: next, plan} = resizedBinder(binder, {cols: 2, page_count: 4, rows: 2}, {at: at(5), mode: 'tray'});

		assert.equal(plan.how, 'tray');
		assert.deepEqual(next.slots, []);
		assert.deepEqual(next.staged, ['c1', 'c2']);
		assert.deepEqual(plan.dropped, {art: 0, empties: 1, wants: 1});
		assert.equal(next.layout, 1);
		assert.equal(next.page_count, 4);
	});

	test('a copy really in another binder is not carried along', () => {
		const binders = [
			binderOf('a', {slots: [{entry_id: 'c1', page: 1, placed_at: at(1), position: 9}]}),
			binderOf('b', {slots: [{entry_id: 'c1', page: 1, placed_at: at(2), position: 1}]}),
		];
		const plan = planResize(binders[0], {cols: 2, page_count: 4, rows: 2}, {placed: placements(binders)});

		assert.deepEqual(plan.slots, []);
		assert.deepEqual(plan.toTray, []);
	});
});

describe('copies in use in a binder (Eric, 2026-11-24)', () => {
	// A Hoenn binder made from a list: the Salamence pocket shows s1 on top
	// (the stored default), with s2 and s3 under it; the Bagon pocket's top
	// is a hand pick.
	const listBinder = (fields = {}) => binderOf('hoenn', {
		rule: {order: 'dex', source: {id: 'hoenn', kind: 'checklist'}},
		snapshot: {at: at(0), keys: ['dex:371', 'dex:373', '', 'dex:999'], rule_key: 'x', shown: {'dex:371': 'b1', 'dex:373': 's1', 'dex:999': 'gone'}},
		...fields,
	});
	const cards = [card('s1'), card('s2'), card('s3'), card('b1'), card('b2'), card('h1'), card('gone', {deleted_at: at(5)})];
	const pick = (key, entryId, fields = {}) => ({binder_id: 'hoenn', created_at: at(1), deleted_at: null, entry_id: entryId, id: `hoenn|${key}`, key, updated_at: at(1), ...fields});

	test('copyClaims: hand-made pockets, hand picks, and each list pocket\'s default, owned copies only', () => {
		const hand = binderOf('favs', {created_at: at(0), name: 'Favorites', slots: [{entry_id: 'h1', page: 1, placed_at: at(1), position: 2}]});
		const claims = copyClaims({binder_picks: [pick('dex:371', 'b2'), pick('dex:373', null, {skipped: ['s1']})], binders: [hand, listBinder({created_at: at(2), name: 'Hoenn'})], cards});
		const rows = claims.map((claim) => [claim.binderName, claim.key, claim.entryId, claim.rank, claim.index]);

		assert.deepEqual(rows, [['Favorites', null, 'h1', 0, 1], ['Hoenn', 'dex:371', 'b2', 1, 0]], 's1 is skipped there, and gone is not owned');
		assert.deepEqual(copyClaims({binder_picks: [], binders: [listBinder()], cards}).map((claim) => [claim.key, claim.entryId, claim.rank]), [['dex:371', 'b1', 3], ['dex:373', 's1', 3]]);
	});

	test('a stored default skipped there ("Not this copy here") is not held, and a hand pick of it is', () => {
		assert.deepEqual([...heldCopies({binder_picks: [pick('dex:373', null, {skipped: ['s1']})], binders: [listBinder()], cards})].sort(), ['b1'], 'until the next refresh stores another default');
		assert.deepEqual([...heldCopies({binder_picks: [pick('dex:373', 's1', {skipped: ['s2']})], binders: [listBinder()], cards})].sort(), ['b1', 's1']);
	});

	test('a list binder holds the copy on top of each pocket, not the copies under it', () => {
		assert.deepEqual([...heldCopies({binder_picks: [], binders: [listBinder()], cards})].sort(), ['b1', 's1']);
	});

	test('a hand pick is the top while its copy is owned, else the stored default', () => {
		assert.deepEqual([...heldCopies({binder_picks: [pick('dex:371', 'b2')], binders: [listBinder()], cards})].sort(), ['b2', 's1']);
		assert.deepEqual([...heldCopies({binder_picks: [pick('dex:371', 'b2')], binders: [listBinder()], cards: cards.filter((entry) => entry.id !== 'b2')})].sort(), ['b1', 's1'], 'the picked copy was sold');
		assert.deepEqual([...heldCopies({binder_picks: [pick('dex:371', 'b2', {deleted_at: at(2)})], binders: [listBinder()], cards})].sort(), ['b1', 's1'], 'a removed pick is the default again');
		assert.deepEqual([...heldCopies({binder_picks: [{...pick('dex:371', 'b2'), binder_id: 'other'}], binders: [listBinder()], cards})].sort(), ['b1', 's1'], 'another binder\'s pick');
	});

	test('hand-made binders hold their pockets, not their trays; deleted binders hold nothing', () => {
		const hand = binderOf('kanto', {slots: [{entry_id: 'h1', page: 1, placed_at: at(0), position: 1}], tray: ['s2']});

		assert.deepEqual([...heldCopies({binders: [hand, listBinder()], cards})].sort(), ['b1', 'h1', 's1']);
		assert.deepEqual([...heldCopies({binders: [listBinder({deleted_at: at(3)})], cards})], []);
		assert.deepEqual([...heldCopies({})], []);
		assert.deepEqual([...heldCopies(null)], []);
	});
});

describe('one pocket per form in the claims (v145 review)', () => {
	// Female Meowstic swsh12-082: f1 and f2 are copies of that print.
	const meowstic = (id, fields = {}) => card(id, {card_id: 'swsh12-082', ...fields});
	const formsBinder = (id, created, shown, fields = {}) => binderOf(id, {created_at: at(created), name: id, rule: {forms: true, order: 'dex', source: {id: 'cats', kind: 'checklist'}}, snapshot: {at: at(created), keys: ['dex:678', 'dex:678:female'], rule_key: 'x', shown}, ...fields});
	const plainBinder = (id, created, shown) => binderOf(id, {created_at: at(created), name: id, rule: {order: 'dex', source: {id: 'cats', kind: 'checklist'}}, snapshot: {at: at(created), keys: ['dex:678'], rule_key: 'x', shown}});
	const where = (doc) => copyClaims(doc).map((claim) => [claim.binderName, claim.key, claim.entryId]).sort();

	test('a form pocket claims a copy of a print another form pocket stored', () => {
		const doc = {binder_picks: [], binders: [formsBinder('older', 1, {'dex:678:female': 'f1'}), formsBinder('newer', 2, {})], cards: [meowstic('f1'), meowstic('f2')]};

		assert.deepEqual(where(doc), [['newer', 'dex:678:female', 'f2'], ['older', 'dex:678:female', 'f1']]);
	});

	test('the first pocket of a binder with forms on claims no copy of a form', () => {
		const doc = {binder_picks: [], binders: [formsBinder('forms', 1, {'dex:678:female': 'f1'}), plainBinder('plain', 3, {'dex:678': 'f2'})], cards: [meowstic('f1'), meowstic('f2')]};

		assert.deepEqual(where(doc), [['forms', 'dex:678:female', 'f1'], ['plain', 'dex:678', 'f2']], 'the plain binder keeps the female copy it showed');
	});

	test('a binder with forms off still takes a female copy in its one pocket', () => {
		const doc = {binder_picks: [], binders: [formsBinder('forms', 1, {'dex:678:female': 'f1'}), plainBinder('plain', 3, {})], cards: [meowstic('f1'), meowstic('f2')]};

		assert.deepEqual(where(doc), [['forms', 'dex:678:female', 'f1'], ['plain', 'dex:678', 'f2']]);
	});
});

describe('one copy, one pocket: list binders share out the copies (Eric, 2026-11-26)', () => {
	// Two Illumise from the 30th set: 30 anos has a pocket for the card, Hoenn
	// (older) one for the Pokémon, and each binder's last refresh stored i1.
	const illumise = (id, fields = {}) => card(id, {card_id: '30th-004', ...fields});
	const KEY = 'international|30th-004';
	const trinta = (shown = 'i1', fields = {}) => binderOf('trinta', {created_at: at(5), name: '30 anos', rule: {order: 'dex', source: {id: '30th', kind: 'checklist'}}, snapshot: {at: at(5), keys: [KEY], rule_key: 'x', shown: {[KEY]: shown}}, ...fields});
	const hoenn = (shown = 'i1', fields = {}) => binderOf('hoenn', {created_at: at(1), name: 'Hoenn', rule: {order: 'dex', source: {id: 'hoenn', kind: 'checklist'}}, snapshot: {at: at(1), keys: ['dex:313', 'dex:314'], rule_key: 'x', shown: {'dex:314': shown}}, ...fields});
	const where = (doc) => copyClaims(doc).map((claim) => [claim.binderName, claim.entryId]).sort();

	test('two copies stored in two list binders are both held, and none is free (Illumise 30th, Cherrim)', () => {
		const doc = {binder_picks: [], binders: [hoenn(), trinta()], cards: [illumise('i1'), illumise('i2', {created_at: at(2)})]};

		assert.deepEqual([...heldCopies(doc)].sort(), ['i1', 'i2']);
		assert.deepEqual(where(doc), [['30 anos', 'i1'], ['Hoenn', 'i2']], 'a card\'s pocket outranks a Pokémon\'s, older binder or not');
	});

	test('one copy in two list binders: the first in claim order holds it, and the other pocket holds nothing', () => {
		const doc = {binder_picks: [], binders: [hoenn(), trinta()], cards: [illumise('i1')]};

		assert.deepEqual([...heldCopies(doc)], ['i1']);
		assert.deepEqual(where(doc), [['30 anos', 'i1']], 'Hoenn shows its placeholder');
	});

	test('two Pokémon pockets: the older binder keeps the copy, the newer one takes the next', () => {
		const other = binderOf('kalos', {created_at: at(3), name: 'Kalos', rule: {order: 'dex', source: {id: 'x', kind: 'checklist'}}, snapshot: {at: at(3), keys: ['dex:314'], rule_key: 'x', shown: {'dex:314': 'i1'}}});
		const doc = {binder_picks: [], binders: [other, hoenn()], cards: [illumise('i1'), illumise('i2')]};

		assert.deepEqual(where(doc), [['Hoenn', 'i1'], ['Kalos', 'i2']]);
	});

	test('a hand-made pocket beats a list binder, and a hand pick beats a default', () => {
		const hand = binderOf('favs', {created_at: at(9), name: 'Favorites', slots: [{entry_id: 'i1', page: 1, placed_at: at(9), position: 1}]});

		assert.deepEqual(where({binder_picks: [], binders: [hand, trinta()], cards: [illumise('i1'), illumise('i2')]}), [['30 anos', 'i2'], ['Favorites', 'i1']]);
		assert.deepEqual(where({binder_picks: [], binders: [hand, trinta()], cards: [illumise('i1')]}), [['Favorites', 'i1']], 'no copy left: 30 anos shows its placeholder');

		const pick = {binder_id: 'hoenn', created_at: at(1), deleted_at: null, entry_id: 'i1', id: 'hoenn|dex:314', key: 'dex:314', updated_at: at(1)};

		assert.deepEqual(where({binder_picks: [pick], binders: [hoenn(), trinta()], cards: [illumise('i1'), illumise('i2')]}), [['30 anos', 'i2'], ['Hoenn', 'i1']], 'the pick in Hoenn keeps i1');
	});

	test('the next copy is never one skipped there, and the same finish comes first, then the newest', () => {
		const skip = {binder_id: 'hoenn', created_at: at(1), deleted_at: null, entry_id: null, id: 'hoenn|dex:314', key: 'dex:314', skipped: ['i2'], updated_at: at(1)};

		assert.deepEqual(where({binder_picks: [skip], binders: [hoenn(), trinta()], cards: [illumise('i1'), illumise('i2')]}), [['30 anos', 'i1']]);

		const cards = [illumise('i1', {variant_id: 'rev'}), illumise('i2', {created_at: at(8), variant_id: 'nor'}), illumise('i3', {created_at: at(3), variant_id: 'rev'}), illumise('i4', {created_at: at(4), variant_id: 'rev'})];

		assert.deepEqual(where({binder_picks: [], binders: [hoenn(), trinta()], cards}), [['30 anos', 'i1'], ['Hoenn', 'i4']]);
		assert.deepEqual(where({binder_picks: [], binders: [hoenn(), trinta()], cards: [illumise('i1'), illumise('e1', {language: 'en'})]}), [['30 anos', 'i1']], 'only the same print in the same language');
	});

	test('Keep the placeholder takes no copy: Paldea\'s Fuecoco pocket leaves both copies to the others', () => {
		// Keep the placeholder skips every copy that fits the pocket
		// (js/binders-view.js listRemovePanel), so the pocket claims none, and
		// 30 anos holds its copy; the other stays free. A copy added later
		// fills the pocket at once, as its next refresh will show it (Eric,
		// 2026-11-27: claims follow the copies owned now).
		const keep = {binder_id: 'hoenn', created_at: at(1), deleted_at: null, entry_id: null, id: 'hoenn|dex:314', key: 'dex:314', skipped: ['i1', 'i2'], updated_at: at(1)};
		const doc = {binder_picks: [keep], binders: [hoenn(), trinta()], cards: [illumise('i1'), illumise('i2')]};

		assert.deepEqual(where(doc), [['30 anos', 'i1']]);
		assert.deepEqual([...heldCopies(doc)], ['i1']);
		assert.deepEqual(where({...doc, cards: [...doc.cards, illumise('i3', {created_at: at(7)})]}), [['30 anos', 'i1'], ['Hoenn', 'i3']], 'a copy got later fills it at once');
	});

	test('the same document gives the same claims whatever the binder order', () => {
		const cards = [illumise('i1'), illumise('i2'), illumise('i3')];
		const one = where({binder_picks: [], binders: [hoenn(), trinta()], cards});

		assert.deepEqual(where({binder_picks: [], binders: [trinta(), hoenn()], cards: [...cards].reverse()}), one);
	});
});

describe('claims follow each list binder\'s current pockets, not only its last refresh (Eric, 2026-11-27)', () => {
	// Illumise 30th, two copies, one in each binder. Hoenn (older) shows i1 in
	// its Pokémon pocket; 30 anos is the 30th set list, last refreshed before
	// the second copy was counted.
	const illumise = (id, fields = {}) => card(id, {card_id: '30th-004', ...fields});
	const KEY = 'international|30th-004';
	const goals = [{created_at: at(0), deleted_at: null, id: 'g30', kind: 'set', catalog: 'international', level: 'set', target: '30th', updated_at: at(0)}];
	const hoenn = (snapshot = {}) => binderOf('hoenn', {created_at: at(1), name: 'Hoenn', rule: {order: 'dex', source: {id: 'hoenn', kind: 'checklist'}}, snapshot: {at: at(1), keys: ['dex:313', 'dex:314'], rule_key: 'x', shown: {'dex:314': 'i1'}, ...snapshot}});
	const trinta = (snapshot = {}, fields = {}) => binderOf('trinta', {created_at: at(5), name: '30 anos', rule: {order: 'number', source: {id: 'g30', kind: 'goal'}}, snapshot: {at: at(5), keys: [], rule_key: 'x', shown: {}, ...snapshot}, ...fields});
	const cards = [illumise('i1'), illumise('i2', {created_at: at(2)})];
	const where = (doc) => copyClaims(doc).map((claim) => [claim.binderName, claim.entryId]).sort();

	test('a set list whose stored layout lacks the card\'s pocket still claims a copy for it', () => {
		const doc = {binder_picks: [], binders: [hoenn(), trinta({keys: ['international|30th-001']})], cards, goals};

		assert.deepEqual([...heldCopies(doc)].sort(), ['i1', 'i2'], 'no Illumise is free');
		assert.deepEqual(where(doc), [['30 anos', 'i2'], ['Hoenn', 'i1']], 'the new pocket takes the copy no pocket stored, so Hoenn keeps its own');
	});

	test('a pocket that showed its placeholder at its last refresh claims a copy that is free now', () => {
		const doc = {binder_picks: [], binders: [hoenn(), trinta({keys: [KEY]})], cards, goals};

		assert.deepEqual([...heldCopies(doc)].sort(), ['i1', 'i2']);
	});

	test('a stored default that is no longer owned gives way to another copy of the card', () => {
		const doc = {binder_picks: [], binders: [hoenn({shown: {'dex:314': 'old'}}), trinta({keys: [KEY], shown: {[KEY]: 'i1'}})], cards: [...cards, illumise('old', {deleted_at: at(6)})], goals};

		assert.deepEqual([...heldCopies(doc)].sort(), ['i1', 'i2'], 'Hoenn\'s pocket knew the card through its sold copy');
	});

	test('a skipped default leaves the pocket\'s other copies to claim, never the skipped one', () => {
		const skip = {binder_id: 'trinta', created_at: at(6), deleted_at: null, entry_id: null, id: `trinta|${KEY}`, key: KEY, skipped: ['i1', 'i2'], updated_at: at(6)};
		const doc = {binder_picks: [skip], binders: [hoenn({shown: {}}), trinta({keys: [KEY], shown: {[KEY]: 'i1'}})], cards, goals};

		assert.deepEqual(where(doc), [], 'both skipped in 30 anos, and Hoenn\'s pocket does not know the card');

		const one = {...skip, skipped: ['i1']};

		assert.deepEqual(where({...doc, binder_picks: [one]}), [['30 anos', 'i2']]);
	});

	test('a filter binder claims a copy new to its set, and a card left out of a list claims nothing', () => {
		const filtered = binderOf('f', {created_at: at(5), name: 'Filter', rule: {order: 'number', source: {filter: {set: ['international|30th']}, kind: 'filter'}}, snapshot: {at: at(5), keys: [], rule_key: 'x', shown: {}}});

		assert.deepEqual([...heldCopies({binder_picks: [], binders: [hoenn(), filtered], cards, goals})].sort(), ['i1', 'i2']);

		const out = trinta({keys: []}, {list_edits: [{at: at(6), key: KEY, kind: 'out'}]});

		assert.deepEqual([...heldCopies({binder_picks: [], binders: [hoenn(), out], cards, goals})].sort(), ['i1']);
	});

	test('a set list in another language claims nothing from this one', () => {
		const japanese = [{...goals[0], catalog: 'ja'}];

		assert.deepEqual([...heldCopies({binder_picks: [], binders: [hoenn(), trinta()], cards, goals: japanese})].sort(), ['i1']);
	});
});

describe('the tray', () => {
	const trayBinders = () => [
		binderOf('a', {
			page_count: 2,
			slots: [
				{entry_id: 'c1', page: 1, placed_at: at(0), position: 1},
				{page: 1, placed_at: at(0), position: 2, want: want('tst1-002')},
				{empty: true, page: 1, placed_at: at(0), position: 3},
			],
			staged: ['c2', 'c3', 'c4'],
		}),
		binderOf('b', {slots: [{entry_id: 'c5', page: 1, placed_at: at(0), position: 1}], staged: ['c6']}),
	];

	test('the tray is saved once per copy, and shows only live copies in no pocket', () => {
		assert.deepEqual(stagedOf({staged: ['c1', 'c1', '', 7, 'c2']}), ['c1', 'c2']);
		assert.deepEqual(stagedOf({}), []);

		const binders = trayBinders();

		binders[1].slots.push({entry_id: 'c3', page: 1, placed_at: at(1), position: 2});
		assert.deepEqual(trayOf(binders[0], {liveIds: new Set(['c2', 'c3']), placed: placements(binders)}), ['c2'], 'c3 is in a pocket and c4 was deleted');
	});

	test('pick and place: a tray card goes in a pocket and leaves the tray; the next one is first', () => {
		let binders = trayBinders();
		const changed = placeFromTray(binders, {at: at(5), binderId: 'a', entryId: 'c2', page: 1, position: 4});

		binders = apply(binders, changed);
		assert.equal(where(binders, 'c2'), 'a:1:4');
		assert.deepEqual(stagedOf(binders[0]), ['c3', 'c4']);
	});

	test('placing on a card swaps it into the tray, where the placed one was', () => {
		let binders = trayBinders();

		binders = apply(binders, placeFromTray(binders, {at: at(5), binderId: 'a', entryId: 'c3', page: 1, position: 1}));
		assert.equal(where(binders, 'c3'), 'a:1:1');
		assert.equal(where(binders, 'c1'), null);
		assert.deepEqual(stagedOf(binders[0]), ['c2', 'c1', 'c4']);
		assert.equal(count(binders, 'c1'), 0);

		// A placeholder is simply replaced.
		binders = apply(binders, placeFromTray(binders, {at: at(6), binderId: 'a', entryId: 'c2', page: 1, position: 2}));
		assert.deepEqual(shapeOf(slotsOf(binders[0])).slice(0, 3), [[1, 1, 'c3'], [1, 2, 'c2'], [1, 3, 'empty']]);
		assert.deepEqual(stagedOf(binders[0]), ['c1', 'c4']);
	});

	test('a copy is in one tray or one pocket: staging takes it out of the others', () => {
		let binders = trayBinders();

		binders = apply(binders, stageCards(binders, {at: at(5), binderId: 'a', entryIds: ['c5', 'c6']}));
		assert.deepEqual(stagedOf(binders[0]), ['c2', 'c3', 'c4', 'c5', 'c6']);
		assert.deepEqual(stagedOf(binders[1]), []);
		assert.equal(where(binders, 'c5'), null);

		// Placing a tray copy anywhere, through the picker, takes it out of the tray.
		binders = apply(binders, setPocket(binders, {at: at(6), binderId: 'b', content: {entry_id: 'c3'}, page: 2, position: 2}));
		assert.deepEqual(stagedOf(binders[0]), ['c2', 'c4', 'c5', 'c6']);
		assert.equal(where(binders, 'c3'), 'b:2:2');
	});

	test('"Add cards to the tray" offers copies in no pocket and no tray, adds many at once, and Undo takes back only those', () => {
		let binders = trayBinders();
		const cards = ['c1', 'c2', 'c5', 'c6', 'c7', 'c8', 'c9'].map((id) => card(id));

		cards.push(card('c10', {deleted_at: at(1)}));
		assert.deepEqual(trayCandidates(cards, binders).map((entry) => entry.id), ['c7', 'c8', 'c9'], 'not c1 or c5 (in pockets), c2 or c6 (in trays), or c10 (deleted)');

		binders = apply(binders, stageCards(binders, {at: at(5), binderId: 'a', entryIds: ['c7', 'c8', 'c9']}));
		assert.deepEqual(stagedOf(binders[0]), ['c2', 'c3', 'c4', 'c7', 'c8', 'c9']);
		assert.deepEqual(trayCandidates(cards, binders), []);

		// One of them is placed before Undo: it stays in its pocket.
		binders = apply(binders, placeFromTray(binders, {at: at(6), binderId: 'a', entryId: 'c8', page: 1, position: 4}));
		binders = apply(binders, unstageCards(binders, {at: at(7), binderId: 'a', entryIds: ['c7', 'c8', 'c9']}));
		assert.deepEqual(stagedOf(binders[0]), ['c2', 'c3', 'c4']);
		assert.equal(where(binders, 'c8'), 'a:1:4');
		assert.deepEqual(unstageCards(binders, {at: at(8), binderId: 'a', entryIds: ['c7']}), [], 'nothing to take back saves nothing');

		// A binder made from a list has no tray.
		binders.push(binderOf('g', {rule: {order: 'dex', source: {id: 'list-1', kind: 'checklist'}}}));
		assert.throws(() => stageCards(binders, {binderId: 'g', entryIds: ['c7']}), /made from a list/);
	});

	test('a card taken out of a pocket can go to the tray', () => {
		let binders = trayBinders();

		binders = apply(binders, pocketToTray(binders, {at: at(5), binderId: 'a', page: 1, position: 1}));
		assert.equal(where(binders, 'c1'), null);
		assert.deepEqual(stagedOf(binders[0]), ['c2', 'c3', 'c4', 'c1']);
		assert.throws(() => pocketToTray(binders, {binderId: 'a', page: 1, position: 2}), /no card in that pocket/);
	});

	test('To the tray with the copy that was shown moves nothing when the pocket holds another by now', () => {
		const binders = trayBinders();

		// The person saw c9 in pocket 1 (a sync put c1 there since).
		assert.throws(() => pocketToTray(binders, {binderId: 'a', entryId: 'c9', page: 1, position: 1}), /holds another card now, so nothing moved/);
		assert.equal(where(binders, 'c1'), 'a:1:1');
		assert.equal(pocketToTray(binders, {at: at(5), binderId: 'a', entryId: 'c1', page: 1, position: 1}).length, 1);
	});

	test('"Fill the rest in order" uses the open pockets in reading order and passes over placeholders and empty-on-purpose', () => {
		let binders = trayBinders();

		assert.deepEqual(openPockets(binders[0]).slice(0, 2), [{page: 1, position: 4}, {page: 1, position: 5}]);

		const result = fillFromTray(binders, {at: at(5), binderId: 'a', liveIds: new Set(['c1', 'c2', 'c3', 'c4'])});

		assert.deepEqual([result.placed, result.left], [3, 0]);
		binders = apply(binders, result.changed);
		assert.deepEqual(shapeOf(slotsOf(binders[0])), [[1, 1, 'c1'], [1, 2, 'want:tst1-002'], [1, 3, 'empty'], [1, 4, 'c2'], [1, 5, 'c3'], [1, 6, 'c4']]);
		assert.deepEqual(stagedOf(binders[0]), []);
	});

	test('a deleted copy leaves the tray, and what does not fit stays', () => {
		const binders = trayBinders();

		binders[0] = {...binders[0], cols: 2, page_count: 1, rows: 2};

		const result = fillFromTray(binders, {at: at(5), binderId: 'a', liveIds: new Set(['c1', 'c3', 'c4'])});

		assert.deepEqual([result.placed, result.left], [1, 1], 'one open pocket, two live cards in the tray');
		assert.deepEqual(stagedOf(result.changed[0]), ['c4'], 'c2 was deleted, c3 went in, c4 waits');
	});

	test('cards pushed out by a shrink land in the tray instead of leaving the binder', () => {
		const binders = trayBinders();
		const {binder: next} = resizedBinder(binders[0], {cols: 1, page_count: 1, rows: 1}, {at: at(5), placed: placements(binders)});

		assert.deepEqual(shapeOf(next.slots), [[1, 1, 'c1']]);
		assert.deepEqual(next.staged, ['c2', 'c3', 'c4']);

		// Fewer pages asked for and a smaller grid: the tail goes to the tray.
		const more = {...binders[0], slots: [...binders[0].slots, {entry_id: 'c7', page: 2, placed_at: at(0), position: 1}]};
		const shrunk = resizedBinder(more, {cols: 1, page_count: 1, rows: 2}, {at: at(5)});

		assert.deepEqual(shapeOf(shrunk.binder.slots), [[1, 1, 'c1'], [1, 2, 'want:tst1-002']]);
		assert.deepEqual(shrunk.binder.staged, ['c2', 'c3', 'c4', 'c7']);
		assert.deepEqual(shrunk.plan.dropped, {art: 0, empties: 1, wants: 0});
	});
});

describe('surviving a merge', () => {
	test('a binder made on one phone survives a merge with the other', () => {
		const phone = mergeDocuments({binders: [binderOf('a')]}, {binders: [binderOf('b')]});

		assert.deepEqual(phone.binders.map((binder) => binder.id).sort(), ['a', 'b']);
	});

	test('a deleted binder stays deleted when an older copy comes back', () => {
		const deleted = binderOf('a', {deleted_at: at(5), updated_at: at(5)});
		const older = binderOf('a', {name: 'edited offline', updated_at: at(3)});

		for (const merged of [mergeDocuments({binders: [deleted]}, {binders: [older]}), mergeDocuments({binders: [older]}, {binders: [deleted]})]) {
			assert.equal(merged.binders.length, 1);
			assert.equal(merged.binders[0].deleted_at, at(5));
		}
	});

	test('edits to different pockets of one binder on two phones both survive', () => {
		let base = [binderOf('a')];

		base = apply(base, setPocket(base, {at: at(1), binderId: 'a', content: {entry_id: 'c1'}, page: 1, position: 1}));

		const phoneA = apply(base, setPocket(base, {at: at(2), binderId: 'a', content: {entry_id: 'c2'}, page: 1, position: 2}));
		const phoneB = apply(base, setPocket(base, {at: at(3), binderId: 'a', content: {entry_id: 'c3'}, page: 1, position: 3}));

		for (const merged of [mergeDocuments({binders: phoneA}, {binders: phoneB}).binders, mergeDocuments({binders: phoneB}, {binders: phoneA}).binders]) {
			assert.equal(where(merged, 'c1'), 'a:1:1');
			assert.equal(where(merged, 'c2'), 'a:1:2');
			assert.equal(where(merged, 'c3'), 'a:1:3');
		}

		// A pocket emptied on one phone stays empty when the other phone
		// renames the binder.
		const cleared = apply(base, setPocket(base, {at: at(4), binderId: 'a', content: null, page: 1, position: 1}));
		const renamed = apply(base, [resizedBinder(base[0], {...base[0], name: 'Renamed'}, {at: at(5)}).binder]);
		const merged = mergeDocuments({binders: cleared}, {binders: renamed}).binders;

		assert.equal(where(merged, 'c1'), null);
		assert.equal(merged[0].name, 'Renamed');
	});

	test('a cleared marker is ignored by slotsOf and slotKind', () => {
		const marker = {cleared: true, page: 1, placed_at: at(2), position: 1};
		const binder = binderOf('a', {slots: [marker, {entry_id: 'c2', page: 1, placed_at: at(1), position: 2}]});

		assert.equal(slotKind(marker), null);
		assert.deepEqual(slotsOf(binder).map((slot) => slot.entry_id), ['c2']);
		assert.equal(binderStats(binder, placements([binder])).filled, 1);
		assert.deepEqual(openPockets(binder, placements([binder]))[0], {page: 1, position: 1});
	});

	test('a move on one phone and an edit of the old binder on the other still leave the copy in one pocket', () => {
		let base = [binderOf('a'), binderOf('b')];

		base = apply(base, setPocket(base, {at: at(1), binderId: 'a', content: {entry_id: 'c1'}, page: 1, position: 1}));

		// Phone A moves c1 from binder a to binder b at minute 2, which leaves a
		// cleared marker where it was. Phone B, offline, places c2 in binder a
		// at minute 3. Binder a merges pocket by pocket, so the marker clears
		// c1 there and c2 stays.
		const phoneA = apply(base, setPocket(base, {at: at(2), binderId: 'b', content: {entry_id: 'c1'}, page: 1, position: 5}));
		const phoneB = apply(base, setPocket(base, {at: at(3), binderId: 'a', content: {entry_id: 'c2'}, page: 1, position: 2}));

		for (const merged of [mergeDocuments({binders: phoneA}, {binders: phoneB}).binders, mergeDocuments({binders: phoneB}, {binders: phoneA}).binders]) {
			assert.equal(count(merged, 'c1'), 1, 'the move cleared the old pocket');
			assert.equal(where(merged, 'c1'), 'b:1:5', 'the pocket placed last is the real one');
			assert.equal(where(merged, 'c2'), 'a:1:2');

			const a = merged.find((binder) => binder.id === 'a');

			assert.equal(pageSlots(a, 1, placements(merged)).has(1), false, 'the stale pocket reads as empty');
			assert.deepEqual(unplaced([card('c1'), card('c2'), card('c3')], merged).map((entry) => entry.id), ['c3']);

			// The next save of binder a drops the stale slot.
			const cleaned = apply(merged, setPocket(merged, {at: at(4), binderId: 'a', content: {empty: true}, page: 1, position: 9}));

			assert.equal(count(cleaned, 'c1'), 1);
			assert.equal(where(cleaned, 'c1'), 'b:1:5');
		}
	});

	test('two copies in one pocket after a merge show the one placed last', () => {
		const binder = binderOf('a', {slots: [
			{entry_id: 'c1', page: 1, placed_at: at(1), position: 1},
			{entry_id: 'c2', page: 1, placed_at: at(2), position: 1},
		]});

		assert.deepEqual(slotsOf(binder).map((slot) => slot.entry_id), ['c2']);
	});
});

// ---------------------------------------------------- the integration

// The binder lines in app.js, index.html, and sw.js. Each must be in the
// real file, so a change to those files that drops one fails here first.
export const INTEGRATION = {
	'app.js': [
		/^import \{binderAccountViews, binderRoutes\} from '\.\/js\/binders-view\.js';$/m,
		/const ROUTES = \[\n(?:(?!\n\];)[\s\S])*?\n\t\.\.\.binderRoutes,\n/,
		/const ACCOUNT_ROUTES = new Set\(\[[^\]]*?, \.\.\.binderAccountViews[,\]]/,
	],
	'index.html': [
		/<link rel="stylesheet" href="\/pokemon-card-tracker\/style\.css">\n\t<link rel="stylesheet" href="\/pokemon-card-tracker\/css\/binders\.css">\n/,
		/<nav class="tabs"[^>]*>\n(?:(?!<\/nav>)[\s\S])*?\t<a href="\/pokemon-card-tracker\/binders" data-link="binders" data-tab="binders">\n(?:(?!<\/a>)[\s\S])*?<span class="tab-label">Binders<\/span>\n\t*<\/a>\n[\s\S]*?<\/nav>/,
	],
	'sw.js': [
		/^\t'js\/binders-view\.js',$/m,
		/^\t'js\/binders\.js',$/m,
		/^\t'css\/binders\.css',$/m,
	],
};

describe('the integration', () => {
	test('app.js, index.html, and sw.js carry the binder lines', async () => {
		for (const [file, patterns] of Object.entries(INTEGRATION)) {
			const text = await readFile(new URL(`../${file}`, import.meta.url), 'utf8');

			for (const pattern of patterns) {
				assert.match(text, pattern, `${file} carries ${pattern}`);
			}
		}
	});

	test('sw.js lists every module in js/ and its folders, and every stylesheet in css/', async () => {
		const sw = await readFile(new URL('../sw.js', import.meta.url), 'utf8');
		const files = [
			...(await readdir(new URL('../js/', import.meta.url), {recursive: true})).filter((name) => name.endsWith('.js')).map((name) => `js/${name}`),
			...(await readdir(new URL('../css/', import.meta.url))).filter((name) => name.endsWith('.css')).map((name) => `css/${name}`),
		];
		const unlisted = files.filter((path) => !sw.includes(`\t'${path}',\n`));

		assert.deepEqual(unlisted, []);
	});
});

// ------------------------------------------------------ browser tests

let chromium = null;

try {
	({chromium} = createRequire(import.meta.url)(process.env.PLAYWRIGHT || 'playwright'));
}
catch {
	// No Playwright: the browser tests are skipped below.
}

const BASE = '/pokemon-card-tracker/';
const VIEWPORT = {height: 740, width: 360};

const AT = '2026-09-01T00:00:00.000Z';

const entry = (id, fields) => ({created_at: AT, deleted_at: null, id, language: 'pt', language_source: 'import', updated_at: AT, ...fields});

// Made-up cards: three live copies and one deleted.
const CARDS = [
	entry('c1', {card_id: 'tst1-001', catalog: 'international'}),
	entry('c2', {card_id: 'tst1-004', catalog: 'international', language: 'en'}),
	entry('c3', {card_id: 'tst1-007', catalog: 'international'}),
	entry('c4', {card_id: 'tst1-150', catalog: 'international', deleted_at: AT}),
];

const record = (id, number, name) => ({
	catalog: 'international',
	collector_number: number,
	id,
	localizations: {en: {image: null, lang: 'en', name, set_name: 'Test set one'}},
	set_id: 'tst1',
});

// The card index for the first two; the third is read from TCGdex.
const RECORDS = [record('tst1-001', '001', 'Test Bulbasaur'), record('tst1-004', '004', 'Test Charmander')];

const SINGLE_CARDS = {
	'en/cards/tst1-001': {id: 'tst1-001', image: null, localId: '001', name: 'Test Bulbasaur', set: {id: 'tst1', name: 'Test set one'}},
	'en/cards/tst1-004': {id: 'tst1-004', image: null, localId: '004', name: 'Test Charmander', set: {id: 'tst1', name: 'Test set one'}},
	'en/cards/tst1-007': {id: 'tst1-007', image: null, localId: '007', name: 'Test Squirtle', set: {id: 'tst1', name: 'Test set one'}},
	'en/cards/tst2-025': {id: 'tst2-025', image: null, localId: '025', name: 'Test Pikachu', set: {id: 'tst2', name: 'Test set two'}},
};

const SEARCH = [
	{id: 'tst2-025', localId: '025', name: 'Test Pikachu'},
	{id: 'tst3-026', localId: '026', name: 'Test Pikachu ex'},
	// A TCG Pocket card: not printed, so the search leaves it out.
	{id: 'A1-094', image: 'https://assets.tcgdex.net/en/tcgp/A1/094', localId: '094', name: 'Test Pikachu Pocket'},
];

// The set list the shared search reads set names from.
const SERIES = {
	'en/series': [{id: 'tst', name: 'Test series'}],
	'en/series/tst': {id: 'tst', name: 'Test series', sets: [{cardCount: {official: 30}, id: 'tst2', name: 'Test set two'}, {cardCount: {official: 30}, id: 'tst3', name: 'Test set three'}]},
	'en/sets': [],
};

function documentWith(cards, binders = []) {
	return {binders, cards, collections: [], goals: [], openings: [], person: 'local', updated_at: AT, user_id: null, version: 1, wishlist: []};
}

async function fakeServices(context, counts, net) {
	await context.route(/fonts\.(googleapis|gstatic)\.com/, (route) => route.abort());

	await context.route('https://api.tcgdex.net/**', async (route) => {
		if (net.offline) {
			return route.abort('internetdisconnected');
		}

		const url = new URL(route.request().url());
		const path = url.pathname.replace('/v2/', '');

		if (path === 'en/cards' && url.searchParams.has('name')) {
			counts.search++;

			const query = url.searchParams.get('name').toLowerCase();

			return route.fulfill({body: JSON.stringify(SEARCH.filter((item) => item.name.toLowerCase().includes(query))), contentType: 'application/json', status: 200});
		}

		if (SERIES[path]) {
			return route.fulfill({body: JSON.stringify(SERIES[path]), contentType: 'application/json', status: 200});
		}

		if (SINGLE_CARDS[path]) {
			counts.single++;

			// A slow answer, as on a busy phone (net.slow: {path: ms}).
			if (net.slow && net.slow[path]) {
				await new Promise((resolve) => setTimeout(resolve, net.slow[path]));
			}

			return route.fulfill({body: JSON.stringify(SINGLE_CARDS[path]), contentType: 'application/json', status: 200});
		}

		return route.fulfill({body: '{}', contentType: 'application/json', status: 404});
	});

	await context.route('https://assets.tcgdex.net/**', (route) => route.fulfill({status: 404}));
	await context.route(/pokeapi|githubusercontent/, (route) => route.abort());
}

async function device(fake, name, {pointer = 'coarse', serviceWorkers = 'block'} = {}) {
	const context = await browser.newContext({serviceWorkers, viewport: VIEWPORT});
	await fakeRates(context);
	const counts = {search: 0, single: 0};
	const net = {offline: false};

	await fakeServices(context, counts, net);
	// A phone's finger by default, or a mouse: what (pointer: fine) answers.
	await context.addInitScript((fine) => {
		const real = window.matchMedia.bind(window);

		window.matchMedia = (query) => (/\(pointer:\s*(fine|coarse)\)/.test(query)
			? {addEventListener() {}, addListener() {}, matches: query.includes('fine') === fine, media: query, onchange: null, removeEventListener() {}, removeListener() {}}
			: real(query));
	}, pointer === 'fine');
	// css/reorder.css, until index.html links it (the integration report).
	await context.addInitScript(() => document.addEventListener('DOMContentLoaded', () => {
		if (!document.querySelector('link[href$="css/reorder.css"]')) {
			document.head.append(Object.assign(document.createElement('link'), {href: '/pokemon-card-tracker/css/reorder.css', rel: 'stylesheet'}));
		}
	}));

	if (fake) {
		await fake.attach(context, name);
	}
	else {
		await context.route('https://*.supabase.co/**', (route) => {
			throw new Error(`Unexpected Supabase request: ${route.request().url()}`);
		});
	}

	const page = await context.newPage();
	const errors = [];

	page.on('pageerror', (err) => errors.push(err));

	return {context, counts, errors, net, page};
}

let pages;
let origin;
let browser;

const url = (path = '') => `${origin}${BASE}${path}`;

async function seedLocal(page, doc, records = []) {
	await page.goto(url('cards'));
	await page.evaluate(async ({stored, cards}) => {
		await new Promise((resolve, reject) => {
			const open = indexedDB.open('card-tracker-collection', 1);

			open.onupgradeneeded = () => open.result.createObjectStore('documents');
			open.onsuccess = () => {
				const tx = open.result.transaction('documents', 'readwrite');

				tx.objectStore('documents').put(stored, 'local');
				tx.oncomplete = () => {
					open.result.close();
					resolve();
				};
				tx.onerror = () => reject(tx.error);
			};
			open.onerror = () => reject(open.error);
		});
		await (await import('/pokemon-card-tracker/js/catalog.js')).saveToCardIndex(cards);
	}, {cards: records, stored: doc});
	await page.reload();
}

const localDoc = (page) => page.evaluate(async () => (await import('/pokemon-card-tracker/js/collection.js')).loadDocument());

const shownErrors = (page) => page.locator('#errors .error').allTextContents();

// A pocket: on the page zoomed open (a phone held upright places cards
// there), or with pg, on that page as shown, in the spread or open alone
// (upright, a binder opens on one page; design review, 2026-11-19).
const pocketAt = (n, pg = null) => (pg
	? `#bs-spread:not([hidden]) .bs-page[data-page="${pg}"] .pocket[data-position="${n}"], #bs-zoom:not([hidden]) .bs-page[data-page="${pg}"] .pocket[data-position="${n}"]`
	: `#bs-zoom-sheet .pocket[data-position="${n}"]`);

const pocket = (page, n, pg = null) => page.locator(pocketAt(n, pg));

async function kindOf(page, n, pg = null) {
	return pocket(page, n, pg).getAttribute('data-kind');
}

async function waitForKind(page, n, kind, pg = null) {
	await page.waitForFunction(({selector, wanted}) => {
		const el = document.querySelector(selector);

		return el && el.dataset.kind === wanted;
	}, {selector: pocketAt(n, pg), wanted: kind}, {timeout: 10000});
}

// The spread at rest on spread k, no page turning.
async function waitForSpread(page, k) {
	await page.waitForFunction((wanted) => {
		const root = document.getElementById('binder-spread');

		return root && root.dataset.view === 'spread' && root.dataset.spread === wanted && !root.dataset.turning;
	}, String(k), {timeout: 10000});
}

async function waitForZoom(page, pg) {
	await page.waitForFunction((wanted) => {
		const root = document.getElementById('binder-spread');

		return root && root.dataset.zoom === wanted && root.querySelector(`#bs-zoom-sheet .bs-page[data-page="${wanted}"]`);
	}, String(pg), {timeout: 10000});
}

// Opens page pg at full size: a tap on it in the spread, or upright, where
// the binder opens on one page, the page slider stepping to it.
async function openPage(page, pg) {
	const open = page.locator(`.bs-open[data-open="${pg}"]`);

	if (await open.isVisible()) {
		await open.click();
	}
	else {
		await page.waitForSelector('#binder-spread[data-view="page"]');
		await page.locator('#bs-zoom #bs-slider').evaluate((node, to) => {
			node.value = String(to);
			node.dispatchEvent(new Event('change', {bubbles: true}));
		}, pg);
	}

	await waitForZoom(page, pg);
}

async function signIn(page, fake, email) {
	await page.goto(url('signin'));
	await page.fill('#signin-email', email);
	await page.click('button:has-text("Send link")');
	await page.waitForSelector('#check-email');

	const code = fake.issueCode(email);

	await page.goto(`${url()}?code=${code}`);
	await page.waitForSelector('#account.avatar');
}

async function waitForStatus(page, text) {
	await page.waitForFunction((expected) => {
		const line = document.getElementById('sync-status');

		return line && !line.hidden && line.textContent === expected;
	}, text, {timeout: 15000});
}

async function until(check, timeout = 15000) {
	const end = Date.now() + timeout;

	while (!check()) {
		if (Date.now() > end) {
			throw new Error('Timed out waiting.');
		}

		await new Promise((resolve) => setTimeout(resolve, 100));
	}
}

describe('binders in the browser', {skip: chromium ? false : 'Playwright is not installed; set PLAYWRIGHT'}, () => {
	before(async () => {
		const {startPagesServer} = await import('./pages-server.mjs');

		pages = await startPagesServer();
		origin = pages.origin;
		browser = await chromium.launch();
	});

	after(async () => {
		await browser?.close();
		await pages?.close();
	});

	test('make a binder, place cards once each, add a placeholder, page through, reload, and reopen offline', async () => {
		const {context, counts, errors, net, page} = await device(null, 'phone', {serviceWorkers: 'allow'});

		// Squirtle's record answers late, so the binder reads its index
		// before the name is saved and the picker must read it itself once
		// its sheet is open (the picker drew before the sheet opened and
		// never read it; binders test under load, 2026-12-03).
		net.slow = {'en/cards/tst1-007': 8000};

		await seedLocal(page, documentWith(CARDS), RECORDS);

		// The tab and the empty state.
		await page.click('.tabs a[data-tab="binders"]');
		await page.waitForSelector('#new-binder');
		assert.equal(new URL(page.url()).pathname, `${BASE}binders`);
		assert.equal(await page.locator('.tabs a[data-tab="binders"]').getAttribute('aria-current'), 'page');
		assert.match(await page.locator('.empty-state').textContent(), /No binders yet/);
		assert.equal(await page.locator('#unplaced-link').textContent(), '3 owned copies not in any binder');
		await page.screenshot({path: '/tmp/binders-empty.png'});

		// Create "Generations 1 and 2" with a black cover, 3 x 3, 3 pages.
		await page.click('#new-binder');
		await page.fill('#binder-name', 'Generations 1 and 2');
		await page.fill('#binder-notes', 'Kanto and Johto in Dex order');
		await page.click('.cover-swatch[title="Black"]');
		await page.click('.grid-pick[data-grid="3x4"]');
		assert.equal(await page.locator('#binder-grid-note').textContent(), '12 pockets a page.');
		await page.selectOption('#binder-rows', '5');
		await page.selectOption('#binder-cols', '5');
		assert.equal(await page.locator('#binder-grid-note').textContent(), 'Grids run up to 5 × 4 or 4 × 5.');
		await page.selectOption('#binder-cols', '4');
		assert.equal(await page.locator('#binder-grid-note').textContent(), '20 pockets a page.');
		await page.click('.grid-pick[data-grid="3x3"]');
		await page.fill('#binder-pages', '3');
		await page.screenshot({path: '/tmp/binders-form.png', fullPage: true});
		await page.click('#binder-save');
		await page.waitForURL(/\/binders\/[0-9a-f-]+(\?|$)/);
		await page.waitForSelector('#binder-spread .bs-page');

		const binderId = new URL(page.url()).pathname.split('/').pop();

		// Upright it opens on page 1 alone, at the column's width (design
		// review, 2026-11-19); sideways it opens like a real binder, page 1
		// on the right and the inside cover on the left (below).
		assert.equal(await page.locator('#binder-title').textContent(), 'Generations 1 and 2');
		// The grid is in the caption over the page, beside the page count
		// (design review 2, 2026-11-20), not on a line under the name.
		assert.ok(await page.locator('#binder-meta').isHidden(), 'no grid line under the name');
		assert.equal(await page.locator('#bs-zoom-sheet .bs-page[data-page="1"] .pocket').count(), 9);
		assert.equal(await page.locator('#bs-zoom-label').textContent(), 'Page 1 of 3');
		assert.equal(await page.locator('#bs-zoom .bs-caption').textContent(), 'Page 1 of 3 · 3×3');
		// One row over the page at 360 px: Both pages as a named icon, then
		// ‹ caption ›, so the page's last row of pockets clears the tab bar.
		assert.equal(await page.getAttribute('#bs-zoom-back', 'aria-label'), 'Both pages');
		assert.ok(await page.locator('#bs-zoom-back .bs-zoom-back-icon').isVisible(), 'an icon on a narrow phone');
		assert.ok(await page.locator('#bs-zoom-back .bs-zoom-back-text').isHidden(), 'no words beside it');

		const bar = await page.$$eval('#bs-zoom-back, #bs-zoom-prev, #bs-zoom .bs-caption, #bs-zoom-next', (nodes) => nodes.map((node) => {
			const rect = node.getBoundingClientRect();

			return [Math.round(rect.left), Math.round(rect.top + rect.height / 2), Math.round(rect.width)];
		}));

		assert.ok(bar.every(([, middle]) => Math.abs(middle - bar[0][1]) <= 1) && bar.every(([left], i) => !i || left > bar[i - 1][0]), `one row, in order: ${JSON.stringify(bar)}`);
		assert.ok(bar[0][2] >= 44, `Both pages stays a 44 px target: ${JSON.stringify(bar)}`);
		assert.ok(await page.locator('#bs-zoom-prev').isDisabled());

		let doc = await localDoc(page);
		let binder = doc.binders[0];

		assert.equal(doc.binders.length, 1);
		assert.deepEqual({cols: binder.cols, cover: binder.cover_color, name: binder.name, notes: binder.notes, pages: binder.page_count, rows: binder.rows},
			{cols: 3, cover: '#1b1b1f', name: 'Generations 1 and 2', notes: 'Kanto and Johto in Dex order', pages: 3, rows: 3});
		assert.ok(binder.id && binder.updated_at && binder.deleted_at === null);

		// Page 1 is open: place an owned card. The picker opens on "Not in a
		// binder yet".
		await openPage(page, 1);
		await pocket(page, 1).click();
		await page.waitForSelector('#pocket-sheet[open]');
		assert.equal(await page.locator('#sheet-title').textContent(), 'Page 1, pocket 1');
		assert.notEqual(await page.evaluate(() => document.activeElement && document.activeElement.id), 'owned-search', 'the search field waits for a tap, so no keyboard rises');
		assert.ok(await page.locator('#owned-filter input[value="unplaced"]').isChecked());
		assert.equal(await page.locator('#owned-count').textContent(), '3 cards not in a binder yet.');
		// The third card's name is read from TCGdex for the picker.
		await page.waitForSelector('#owned-results .pick:has-text("Test Squirtle")', {timeout: 30000});
		net.slow = null;
		await page.screenshot({path: '/tmp/binders-picker.png'});
		await page.fill('#owned-search', 'bulba');
		assert.equal(await page.locator('#owned-results .pick').count(), 1);
		await page.click('#owned-results .pick[data-entry="c1"]');
		await page.waitForSelector('#pocket-sheet:not([open])', {state: 'attached'});
		await waitForKind(page, 1, 'card');
		assert.match(await pocket(page, 1).getAttribute('aria-label'), /^Page 1, pocket 1: Test Bulbasaur, Portuguese/);
		assert.equal(await pocket(page, 1).locator('.badge-lang').getAttribute('aria-label'), 'Printed in Portuguese');

		// The flag is small and bottom-left in a pocket, over the card's
		// illustrator strip rather than its name (design review 2, 2026-11-20).
		const flag = await pocket(page, 1).evaluate((node) => {
			const art = node.querySelector('.art-wrap').getBoundingClientRect();
			const box = node.querySelector('.badge-lang').getBoundingClientRect();

			return {bottom: Math.round(art.bottom - box.bottom), height: Math.round(box.height), left: Math.round(box.left - art.left), width: Math.round(box.width)};
		});

		assert.deepEqual(flag, {bottom: 2, height: 13, left: 2, width: 18});

		// Try to place it twice: it is not offered as unplaced, and picking it
		// from all cards asks to move it.
		await pocket(page, 2).click();
		await page.waitForSelector('#pocket-sheet[open]');
		assert.equal(await page.locator('#owned-results .pick[data-entry="c1"]').count(), 0, 'a placed copy is not offered as unplaced');
		await page.click('#owned-filter label:has-text("All my cards")');
		assert.match(await page.locator('#owned-results .pick[data-entry="c1"] .pick-where').textContent(), /In Generations 1 and 2, p1/);
		await page.click('#owned-results .pick[data-entry="c1"]');
		await page.waitForSelector('#move-confirm:not([hidden])');
		assert.equal(await page.locator('#move-text').textContent(), 'This copy is in Generations 1 and 2, page 1, pocket 1. Move it here?');
		await page.screenshot({path: '/tmp/binders-move.png'});
		await page.click('#move-no');
		assert.ok(await page.locator('#move-confirm').isHidden());
		await page.click('#sheet-close');
		await page.waitForSelector('#pocket-sheet:not([open])', {state: 'attached'});
		assert.equal(await kindOf(page, 1), 'card');
		assert.equal(await kindOf(page, 2), 'open');

		// Now say yes: it moves, and the old pocket is empty.
		await pocket(page, 2).click();
		await page.click('#owned-filter label:has-text("All my cards")');
		await page.click('#owned-results .pick[data-entry="c1"]');
		await page.click('#move-yes');
		await waitForKind(page, 2, 'card');
		assert.equal(await kindOf(page, 1), 'open');
		doc = await localDoc(page);
		assert.deepEqual(doc.binders[0].slots.filter((slot) => slot.entry_id === 'c1').map((slot) => [slot.page, slot.position]), [[1, 2]]);

		// A placeholder for a card not owned, found in the catalog by name.
		await pocket(page, 3).click();
		await page.click('label:has-text("Placeholder")');
		// Typing is enough, with no tap on Search (Eric, 2026-12-24).
		await page.fill('#want-search', 'pika');
		await page.waitForSelector('#want-results .pick');
		assert.equal(await page.locator('#want-results .pick').count(), 2, 'the TCG Pocket card is left out');
		assert.equal(counts.search, 1);
		assert.equal(await page.locator('#want-results .pick[data-card="tst2-025"] .tile-meta').textContent(), '#025 · Test set two', 'the set\'s name, not its id');
		await page.screenshot({path: '/tmp/binders-placeholder-search.png'});
		await page.click('#want-results .pick[data-card="tst2-025"]');
		await waitForKind(page, 3, 'want');
		assert.equal(await pocket(page, 3).locator('.pocket-tag').textContent(), 'Want');
		assert.match(await pocket(page, 3).getAttribute('aria-label'), /Test Pikachu, placeholder/);

		// Empty on purpose.
		await pocket(page, 4).click();
		await page.click('#pocket-leave-empty');
		await waitForKind(page, 4, 'empty');
		assert.match(await page.locator('#binder-summary').textContent(), /^Page 1 of 3: 1 of 9 pockets filled\. 1 of 27 in the binder, 1 placeholder\.$/);
		await page.screenshot({path: '/tmp/binders-page-1.png'});

		// A filled pocket takes its card out (js/pocket-viewer.js); its
		// Details are the sheet, which offers Change and Take out.
		await pocket(page, 2).click();
		await page.click('#pv-details');
		await page.waitForSelector('#pocket-clear');
		assert.match(await page.locator('#sheet-current-label').textContent(), /Test Bulbasaur/);
		await page.click('#sheet-close');

		// Page through: the open page steps to page 2, and the URL keeps it.
		await page.click('#bs-zoom-next');
		await waitForZoom(page, 2);
		assert.equal(new URL(page.url()).pathname, `${BASE}binders/${binderId}`);
		assert.equal(new URL(page.url()).search, '?spread=2&page=2');
		assert.equal(await page.locator('#bs-zoom-sheet .pocket[data-kind="open"]').count(), 9);
		await pocket(page, 5).click();
		await page.click('#owned-results .pick[data-entry="c2"]');
		await waitForKind(page, 5, 'card');
		await page.click('#bs-zoom-next');
		await waitForZoom(page, 3);
		assert.ok(await page.locator('#bs-zoom-next').isDisabled());

		// Back to both pages: the spread holding page 3 (pages 2 and 3, the
		// last in a 3-page binder), not the one the zoom started from.
		await page.click('#bs-zoom-back');
		await waitForSpread(page, 2);
		assert.equal(new URL(page.url()).search, '?spread=2');
		assert.ok(await page.locator('#bs-next').isDisabled());
		await page.selectOption('#bs-jump', '1');
		await waitForSpread(page, 1);
		await page.click('#bs-next');
		await waitForSpread(page, 2);

		// Reload: the spread and every pocket come back from the phone.
		await page.reload();
		await page.waitForSelector('#binder-spread .bs-page');
		assert.equal(await page.locator('#bs-jump').inputValue(), '2');
		await waitForKind(page, 5, 'card', 2);
		assert.match(await pocket(page, 5, 2).getAttribute('aria-label'), /^Page 2, pocket 5: Test Charmander/);
		assert.match(await page.locator('#binder-summary').textContent(), /^Pages 2 and 3 of 3: 1 of 18 pockets filled\. 2 of 27 in the binder, 1 placeholder\.$/);
		await page.click('#bs-prev');
		await waitForSpread(page, 1);
		assert.equal(await kindOf(page, 1, 1), 'open');
		assert.equal(await kindOf(page, 2, 1), 'card');
		assert.equal(await kindOf(page, 3, 1), 'want');
		assert.equal(await kindOf(page, 4, 1), 'empty');
		assert.equal(new URL(page.url()).pathname, `${BASE}binders/${binderId}`);
		// Upright, the first spread names itself: the bare route opens page 1.
		assert.equal(new URL(page.url()).search, '?spread=1');

		// Where is this card?
		const location = await page.evaluate(async () => (await import('/pokemon-card-tracker/js/binders.js')).binderLocation('c1'));

		assert.deepEqual(location, {binder_id: binderId, binder_name: 'Generations 1 and 2', col: 2, page: 1, position: 2, row: 1});
		assert.equal(await page.evaluate(async () => (await import('/pokemon-card-tracker/js/binders.js')).binderLocation('c3')), null);

		// The binder list: a black cover with white text, and the counts.
		await page.click('.back');
		await page.waitForSelector('.binder-cover');

		const coverEl = page.locator(`.binder-cover[data-binder="${binderId}"]`);
		const colors = await coverEl.evaluate((el) => ({background: getComputedStyle(el).backgroundColor, color: getComputedStyle(el).color}));

		assert.deepEqual(colors, {background: 'rgb(27, 27, 31)', color: 'rgb(255, 255, 255)'});
		assert.equal(await coverEl.locator('.binder-name').textContent(), 'Generations 1 and 2');
		assert.equal(await coverEl.locator('.binder-notes').textContent(), 'Kanto and Johto in Dex order');
		assert.equal(await coverEl.locator('.binder-fill').textContent(), '2 / 27');
		assert.match(await coverEl.textContent(), /3 × 3 · 3 pages/);
		assert.equal(await page.locator('#unplaced-link').textContent(), '1 owned copy not in any binder');
		await page.screenshot({path: '/tmp/binders-list.png'});

		// Owned cards in no binder: My Cards with its Not in a binder filter
		// on, every other filter off and the sort kept, with the whole bar
		// (design review 2, 2026-11-20: it opened a bare grid).
		// The filter is for that visit only, carried by the route: the saved
		// choice stays the person's own, after the visit and after Clear all
		// (v86 review: the link wrote it over Language and Set).
		const savedChoice = () => page.evaluate(() => localStorage.getItem('cardTracker.cardsChoice'));
		const ownChoice = JSON.stringify({filters: {language: 'ja'}, sort: 'name'});
		const chipKinds = () => page.locator('.fb-chips .fb-chip').evaluateAll((chips) => chips.map((chip) => chip.dataset.filter));

		await page.evaluate((choice) => localStorage.setItem('cardTracker.cardsChoice', choice), ownChoice);
		assert.equal(new URL(await page.locator('#unplaced-link').evaluate((link) => link.href)).pathname, `${BASE}cards/unplaced`, 'the link itself carries the filter, for a long press or a new tab');
		await page.click('#unplaced-link');
		await page.waitForSelector('.card-grid .tile');
		assert.equal(await savedChoice(), ownChoice, 'the saved choice untouched by the visit');
		assert.equal(new URL(page.url()).pathname, `${BASE}cards/unplaced`);
		assert.deepEqual(await chipKinds(), ['unplaced']);
		assert.equal(await page.inputValue('#cards-sort'), 'name', 'the sort kept');
		assert.equal(await page.locator('.card-grid .tile').count(), 1);
		assert.match(await page.locator('#cards-summary').textContent(), /^1 of [\d,]+ copies · 1 card$/, 'the count matches the link');
		assert.match(await page.locator('.card-grid .tile').textContent(), /Test Squirtle/);
		await page.screenshot({path: '/tmp/binders-unplaced.png'});
		await page.click('#cards-clear-all');
		await page.waitForFunction(() => !document.querySelector('.fb-chips .fb-chip'));
		assert.equal(await savedChoice(), ownChoice, 'the saved choice untouched by Clear all on the visit');
		await page.goto(url('cards'));
		await page.waitForSelector('#cards-summary');
		assert.deepEqual(await chipKinds(), ['language'], 'My Cards opens with the person\'s own filters again');
		assert.equal(await page.inputValue('#cards-sort'), 'name');

		// Nothing saved yet: the old sort key still seeds the choice after a
		// visit opened in a new tab, and the visit writes nothing.
		await page.evaluate(() => {
			localStorage.removeItem('cardTracker.cardsChoice');
			localStorage.setItem('cardTracker.cardsSort', 'name');
		});
		await page.goto(url('cards/unplaced'));
		await page.waitForSelector('.card-grid .tile');
		assert.deepEqual(await chipKinds(), ['unplaced']);
		assert.equal(await savedChoice(), null, 'the visit saves no choice');
		await page.goto(url('cards'));
		await page.waitForSelector('#cards-summary');
		assert.equal(await page.inputValue('#cards-sort'), 'name', 'the old sort key still seeds My Cards');
		assert.deepEqual(await chipKinds(), []);

		// Editing the size says what happens to the pockets; Cancel keeps it.
		const reflowText = 'Some cards would not fit where they are, so the binder is laid out again in reading order: empty pockets close up, and placeholders and pockets left empty on purpose move with the cards.';

		await page.goto(url(`binders/${binderId}`));
		await page.waitForSelector('#edit-binder');
		await page.click('#edit-binder');
		assert.equal(await page.locator('#binder-resize-warning').textContent(), '');
		await page.click('.grid-pick[data-grid="2x2"]');
		assert.equal(await page.locator('#binder-resize-warning').textContent(), reflowText);
		await page.selectOption('#binder-rows', '1');
		await page.selectOption('#binder-cols', '2');
		assert.equal(await page.locator('#binder-resize-warning').textContent(), reflowText);
		await page.selectOption('#binder-rows', '4');
		await page.selectOption('#binder-cols', '4');
		assert.equal(await page.locator('#binder-resize-warning').textContent(), 'Every card keeps its row and column; the new pockets are empty.');
		await page.selectOption('#binder-rows', '3');
		await page.selectOption('#binder-cols', '3');
		await page.fill('#binder-pages', '2');
		assert.equal(await page.locator('#binder-resize-warning').textContent(), '');
		await page.fill('#binder-pages', '1');
		assert.equal(await page.locator('#binder-resize-warning').textContent(), '1 card does not fit and goes to the tray.');
		await page.click('#binder-cancel');
		assert.equal(await page.locator('#binder-form').count(), 0);

		// A rename and a cover change save.
		await page.click('#edit-binder');
		await page.fill('#binder-name', 'Gens 1 and 2');
		await page.click('.cover-swatch[title="Black"]');
		await page.click('#binder-save');
		await page.waitForFunction(() => document.getElementById('binder-title').textContent === 'Gens 1 and 2');
		binder = (await localDoc(page)).binders[0];
		assert.equal(binder.name, 'Gens 1 and 2');
		assert.equal(binder.slots.filter((slot) => !slot.cleared).length, 4, 'the pockets are untouched');

		// Any color (Eric, 2026-11-23): with a swatch picked, the last circle
		// is a rainbow captioned "Any color", not a second Navy; a color of
		// one's own saves, and the form shows it inside the ring next time.
		await page.click('#edit-binder');
		await page.waitForSelector('#binder-cover-custom');
		assert.equal(await page.locator('#binder-cover-custom').getAttribute('data-picked'), 'false');
		assert.equal(await page.locator('.cover-swatch.custom .swatch-caption').textContent(), 'Any color');
		assert.match(await page.locator('#binder-cover-custom').evaluate((el) => getComputedStyle(el).backgroundImage), /conic-gradient/);
		assert.equal(await page.locator('.cover-swatch.custom input[type="radio"]').isChecked(), false);
		await page.locator('#binder-cover-custom').fill('#7a4b2c');
		assert.equal(await page.locator('#binder-cover-custom').getAttribute('data-picked'), 'true');
		assert.equal(await page.locator('.cover-swatch.custom input[type="radio"]').isChecked(), true);
		await page.screenshot({path: '/tmp/binders-any-color.png', fullPage: true});
		await page.click('#binder-save');
		await untilInPage(page, 'the cover color to save', async () => (await import('/pokemon-card-tracker/js/collection.js')).loadDocument().then((doc) => doc.binders[0].cover_color === '#7a4b2c'));

		// The open binder takes the new color at once, without leaving it
		// (Eric, 2026-11-23: it kept the old color until he opened it again).
		await untilInPage(page, 'the open spread to take the new color', () => getComputedStyle(document.getElementById('binder-spread')).getPropertyValue('--cover').trim() === '#7a4b2c', {timeout: 3000});
		await page.click('#edit-binder');
		await page.waitForSelector('#binder-cover-custom');
		assert.equal(await page.locator('#binder-cover-custom').getAttribute('data-picked'), 'true');
		assert.equal(await page.locator('#binder-cover-custom').inputValue(), '#7a4b2c');
		assert.equal(await page.locator('.cover-swatch.custom input[type="radio"]').isChecked(), true);

		// Back to Black for the offline checks below; the circle keeps the
		// color picked, inside its ring, while Black is the one chosen.
		await page.click('.cover-swatch[title="Black"]');
		assert.equal(await page.locator('#binder-cover-custom').getAttribute('data-picked'), 'true');
		await page.click('#binder-save');
		await untilInPage(page, 'the cover to be Black again', async () => (await import('/pokemon-card-tracker/js/collection.js')).loadDocument().then((doc) => doc.binders[0].cover_color === '#1b1b1f'));

		// Offline: the shell and the binder open from the phone.
		await page.evaluate(() => navigator.serviceWorker.ready);
		await untilInPage(page, 'the shell cache to hold the binder files', async () => {
			for (const key of (await caches.keys()).filter((name) => name.startsWith('card-tracker-shell-'))) {
				const paths = (await (await caches.open(key)).keys()).map((request) => new URL(request.url).pathname);

				if (['js/binders.js', 'js/binders-view.js', 'css/binders.css'].every((file) => paths.includes(`/pokemon-card-tracker/${file}`))) {
					return true;
				}
			}

			return false;
		}, {timeout: 15000});

		const before = {...counts};

		net.offline = true;
		await context.setOffline(true);
		await page.goto(url(`binders/${binderId}`));
		await page.waitForSelector('#binder-spread .bs-page');
		await waitForKind(page, 2, 'card', 1);
		assert.equal(await kindOf(page, 3, 1), 'want');
		assert.match(await pocket(page, 3, 1).getAttribute('aria-label'), /Test Pikachu/);
		assert.equal(await page.locator('.binder-head').evaluate((el) => getComputedStyle(el).borderLeftColor), 'rgb(27, 27, 31)', 'the binder stylesheet is cached');

		// Placing works offline; a catalog search made before works from the
		// phone, and a new one says it needs a connection.
		await openPage(page, 1);
		await pocket(page, 6).click();
		await page.click('#owned-results .pick[data-entry="c3"]');
		await waitForKind(page, 6, 'card');
		await pocket(page, 7).click();
		await page.click('label:has-text("Placeholder")');
		await page.fill('#want-search', 'pika');
		await page.click('#want-go');
		await page.waitForSelector('#want-results .pick[data-card="tst2-025"]');
		assert.equal(await page.locator('#want-results .pick').count(), 2);
		await page.fill('#want-search', 'bulba');
		await page.click('#want-go');
		await page.waitForFunction(() => /needs a connection/.test(document.getElementById('want-status').textContent));
		await page.click('#sheet-close');
		await page.screenshot({path: '/tmp/binders-offline.png'});
		assert.deepEqual(counts, before, 'nothing was fetched offline');
		assert.deepEqual(await shownErrors(page), []);

		net.offline = false;
		await context.setOffline(false);

		// Delete, at once with no question: a tombstone stays, and every copy
		// is unplaced again.
		const kept = (await localDoc(page)).binders[0];

		await page.click('#delete-binder');
		await page.waitForURL(/\/binders$/);
		await page.waitForSelector('.empty-state');
		assert.equal(await page.locator('#unplaced-link').textContent(), '3 owned copies not in any binder');
		doc = await localDoc(page);
		assert.equal(doc.binders.length, 1);
		assert.ok(doc.binders[0].deleted_at, 'deleted softly');
		await page.locator('.toast:has-text("Deleted Gens 1 and 2")').waitFor();
		await page.screenshot({path: '/tmp/binders-deleted-undo.png'});

		// Undo brings it back as it was, every pocket in place.
		await page.click('.toast button:has-text("Undo")');
		await page.waitForSelector('.binder-cover');
		doc = await localDoc(page);
		assert.equal(doc.binders[0].deleted_at, null);
		assert.deepEqual(doc.binders[0].slots, kept.slots);
		assert.equal(doc.binders[0].name, kept.name);

		// And deleted again.
		await page.click('.binder-cover');
		await page.waitForSelector('#delete-binder');
		await page.click('#delete-binder');
		await page.waitForURL(/\/binders$/);
		await page.waitForSelector('.empty-state');
		assert.ok((await localDoc(page)).binders[0].deleted_at, 'deleted again');

		// The other screens still open.
		await page.click('.tabs a[data-tab="cards"]');
		await page.waitForSelector('#cards-summary');
		await page.click('.tabs a[data-tab="lists"]');
		await page.waitForSelector('h2');
		assert.deepEqual(await shownErrors(page), []);
		assert.deepEqual(errors, []);
		await context.close();
	});

	test('Edit order moves a binder on the shelf; the order is saved and a new binder goes last', async () => {
		const {context, errors, page} = await device(null, 'phone');

		await seedLocal(page, documentWith(CARDS), RECORDS);
		await page.evaluate(async () => {
			const {createBinder} = await import('/pokemon-card-tracker/js/binders.js');

			for (const name of ['Kanto', 'Johto', 'Trades']) {
				await createBinder({cols: 3, cover_color: '#1d2e60', name, notes: '', page_count: 10, rows: 3});
			}
		});
		await page.click('.tabs a[data-tab="binders"]');
		await page.waitForFunction(() => document.querySelectorAll('.binder-cover').length === 3);
		assert.deepEqual(await page.locator('.binder-cover .binder-name').allTextContents(), ['Kanto', 'Johto', 'Trades']);

		await page.click('#binders-order');
		await page.waitForSelector('#binders-order-panel .reorder-row');
		assert.equal(await page.locator('#binders-body').isHidden(), true);
		assert.equal(await page.locator('#new-binder').isHidden(), true);
		assert.equal(await page.locator('#binders-order-panel .reorder-detail').first().textContent(), '3 × 3 · 10 pages');
		await page.click('button[aria-label="Move Trades up"]');
		await page.click('button[aria-label="Move Trades up"]');
		await page.waitForFunction(() => document.querySelector('.reorder-status').textContent === 'Trades moved to 1 of 3.');
		await page.waitForSelector('.toast:has-text("Moved Trades.")');
		await page.waitForTimeout(300);
		await page.screenshot({path: '/tmp/binders-order.png'});
		await page.click('#binders-order-panel .reorder-done');
		await page.waitForSelector('#binders-body:not([hidden])');
		await page.waitForFunction(() => [...document.querySelectorAll('.binder-cover .binder-name')].map((node) => node.textContent).join() === 'Trades,Kanto,Johto');

		// Saved: the order holds after a reload, and a new binder goes last.
		await page.reload();
		await page.waitForFunction(() => document.querySelectorAll('.binder-cover').length === 3);
		assert.deepEqual(await page.locator('.binder-cover .binder-name').allTextContents(), ['Trades', 'Kanto', 'Johto']);
		await page.evaluate(async () => {
			const {createBinder} = await import('/pokemon-card-tracker/js/binders.js');

			await createBinder({cols: 3, cover_color: '#1d2e60', name: 'Another', notes: '', page_count: 10, rows: 3});
		});
		await page.waitForFunction(() => document.querySelectorAll('.binder-cover').length === 4);
		assert.deepEqual(await page.locator('.binder-cover .binder-name').allTextContents(), ['Trades', 'Kanto', 'Johto', 'Another']);
		await page.screenshot({path: '/tmp/binders-ordered.png'});
		assert.deepEqual(await shownErrors(page), []);
		assert.deepEqual(errors, []);
		await context.close();
	});

	test('a resize shows the first page in a sheet before saving, reflows with the placeholders, and adds a page', async () => {
		const {context, errors, page} = await device(null, 'phone');
		const wanted = (cardId) => ({card_id: cardId, catalog: 'international', image: null, name: `Test ${cardId}`, variant_id: null});
		const binder = binderOf('b-resize', {
			created_at: AT,
			name: 'Resize binder',
			page_count: 1,
			slots: [
				{entry_id: 'c1', page: 1, placed_at: AT, position: 1},
				{page: 1, placed_at: AT, position: 2, want: wanted('tst2-025')},
				{empty: true, page: 1, placed_at: AT, position: 3},
				{entry_id: 'c2', page: 1, placed_at: AT, position: 5},
				{page: 1, placed_at: AT, position: 7, want: wanted('tst3-026')},
				{entry_id: 'c3', page: 1, placed_at: AT, position: 9},
			],
			updated_at: AT,
		});

		await seedLocal(page, documentWith(CARDS, [binder]), RECORDS);
		await page.goto(url(`binders/${binder.id}`));
		await page.waitForSelector('#edit-binder');
		await page.click('#edit-binder');
		await page.click('.grid-pick[data-grid="2x2"]');
		await page.click('#binder-save');
		await page.waitForSelector('#resize-sheet[open]');

		const kinds = () => page.locator('#resize-preview .pocket').evaluateAll((cells) => cells.map((cell) => cell.dataset.kind));
		const lines = () => page.locator('#resize-lines p').allTextContents();

		assert.deepEqual(await kinds(), ['card', 'want', 'empty', 'card']);
		assert.deepEqual(await lines(), [
			'Some cards would not fit where they are, so the binder is laid out again in reading order: empty pockets close up, and placeholders and pockets left empty on purpose move with the cards.',
			'This binder grows from 1 to 2 pages, so nothing falls out.',
		]);
		await page.screenshot({path: '/tmp/binders-resize-sheet.png'});

		// Cancel leaves the form open and the binder as it was.
		await page.click('#resize-cancel');
		await page.waitForSelector('#resize-sheet', {state: 'detached'});
		assert.equal(await page.locator('#binder-form').count(), 1);
		assert.equal(await page.locator('#binder-save').isDisabled(), false);
		assert.equal((await localDoc(page)).binders[0].rows, 3);

		// The other way: everything into the tray.
		await page.click('#binder-save');
		await page.waitForSelector('#resize-sheet[open]');
		await page.click('label:has(#resize-tray)');
		assert.deepEqual(await kinds(), ['open', 'open', 'open', 'open']);
		assert.deepEqual(await lines(), [
			'Every pocket is emptied, and 3 cards go to the tray to place by hand.',
			'2 placeholders and 1 pocket left empty on purpose are removed.',
		]);

		// Back to the rule, and save.
		await page.click('label:has(#resize-auto)');
		await page.click('#resize-save');
		await page.waitForFunction(() => document.querySelector('#bs-spread .bs-shape').textContent === ' · 2×2' && / of 2$/.test(document.getElementById(document.getElementById('binder-spread').dataset.zoom ? 'bs-zoom-label' : 'bs-label').textContent));

		const saved = (await localDoc(page)).binders[0];
		const shape = (slots) => slots.map((slot) => [slot.page, slot.position, slot.entry_id || (slot.want ? slot.want.card_id : 'empty')]);

		assert.deepEqual([saved.rows, saved.cols, saved.page_count, saved.layout], [2, 2, 2, 1]);
		assert.deepEqual(shape(saved.slots), [[1, 1, 'c1'], [1, 2, 'tst2-025'], [1, 3, 'empty'], [1, 4, 'c2'], [2, 1, 'tst3-026'], [2, 2, 'c3']]);
		assert.equal(await page.locator('#binder-form').count(), 0);
		assert.deepEqual(await shownErrors(page), []);
		assert.deepEqual(errors, []);
		await context.close();
	});

	test('the owned picker finds a Japanese card by its English name, as My Cards does', async () => {
		const {context, errors, page} = await device(null, 'phone');
		const {fakePokeApi} = await import('./fake-pokeapi.mjs');
		const binder = binderOf('b-search', {created_at: AT, name: 'Search binder', page_count: 1, slots: [], updated_at: AT});
		const japanese = entry('j1', {card_id: 'tstj-142', catalog: 'ja', language: 'ja'});
		const jaRecord = {catalog: 'ja', category: 'Pokemon', collector_number: '142', dex_ids: [142], id: 'tstj-142', localizations: {ja: {image: null, lang: 'ja', name: 'プテラ', set_name: 'テストセット'}}, set_id: 'tstj'};

		await fakePokeApi(context);
		await seedLocal(page, documentWith([...CARDS, japanese], [binder]), [...RECORDS, jaRecord]);
		await page.goto(url(`binders/${binder.id}`));
		await openPage(page, 1);
		await pocket(page, 1).click();
		await page.waitForSelector('#owned-results .pick[data-entry="j1"]');
		await page.fill('#owned-search', 'Aérodactyl');
		await page.waitForFunction(() => document.querySelectorAll('#owned-results .pick').length === 1);
		assert.equal(await page.locator('#owned-results .pick[data-entry="j1"]').count(), 1, 'the English name, accent and case folded');
		await page.fill('#owned-search', 'ptera');
		assert.equal(await page.locator('#owned-results .pick[data-entry="j1"]').count(), 1, 'the reading');
		assert.deepEqual(errors, []);
		await context.close();
	});

	test('held sideways, the spread opens whole above the tab bar and clear of the Scan button', async () => {
		for (const viewport of [{height: 390, width: 844}, {height: 412, width: 915}]) {
			const context = await browser.newContext({hasTouch: true, isMobile: true, serviceWorkers: 'block', viewport});
			await fakeRates(context);

			await fakeServices(context, {search: 0, single: 0}, {offline: false});
			await context.route('https://*.supabase.co/**', (route) => route.abort());

			const page = await context.newPage();
			const errors = [];
			const binder = binderOf('b-wide', {
				created_at: AT,
				name: 'Wide binder',
				notes: 'Long notes that fill the inside cover. '.repeat(12).trim(),
				page_count: 10,
				slots: CARDS.slice(0, 3).map((item, i) => ({entry_id: item.id, page: 1, placed_at: AT, position: 7 + i})),
				updated_at: AT,
			});

			page.on('pageerror', (err) => errors.push(err));
			await seedLocal(page, documentWith(CARDS, [binder]), RECORDS);
			await page.goto(url(`binders/${binder.id}`));
			await page.waitForSelector('#binder-spread[data-mode="direct"] .bs-page');
			await page.waitForFunction(() => Math.abs(document.getElementById('binder-spread').getBoundingClientRect().top - 4) < 2, null, {timeout: 5000});

			const box = await page.evaluate(() => {
				const rect = (selector) => document.querySelector(selector).getBoundingClientRect();
				const pockets = [...document.querySelectorAll('#bs-spread .bs-pocket')].map((el) => el.getBoundingClientRect().bottom);

				return {
					book: rect('#bs-book'),
					disc: rect('.scan-disc'),
					label: rect('#bs-label'),
					lowestPocket: Math.max(...pockets),
					pull: rect('.bs-zip-pull'),
					spine: rect('.bs-spine'),
					tabs: rect('.tabs'),
				};
			});
			const size = `${viewport.width} x ${viewport.height}`;

			assert.ok(box.label.top >= 0 && box.pull.top >= 0, `${size}: the page line and the zip show (${box.label.top}, ${box.pull.top})`);
			assert.ok(box.book.bottom <= box.tabs.top, `${size}: the book ends at ${box.book.bottom}, above the tab bar at ${box.tabs.top}`);
			assert.ok(box.book.bottom <= box.disc.top, `${size}: the book ends at ${box.book.bottom}, above the Scan disc at ${box.disc.top}`);
			assert.ok(box.spine.bottom <= box.disc.top && box.lowestPocket <= box.disc.top, `${size}: the spine and the bottom pockets clear the disc`);
			assert.equal(await page.locator('.bs-side-right .bs-page').evaluate((el) => Math.round(el.getBoundingClientRect().height)), await page.locator('.bs-inside').evaluate((el) => Math.round(el.getBoundingClientRect().height)), `${size}: long notes keep the inside cover a page tall`);
			await page.screenshot({path: `/tmp/binders-landscape-${viewport.width}.png`});
			assert.deepEqual(errors, []);
			await context.close();
		}
	});

	// The page slider under the spread (v47) sat on the tab bar held sideways,
	// its handle half under it and its middle under the Scan disc. Each size,
	// with and without the tray column beside the spread, opens a binder and
	// checks, at the scroll position it opens to, that the slider and its
	// handle at the first, middle, and last spread are inside the screen and
	// clear of the tab bar and the disc. The handle box is the thumb's column
	// across the slider's whole touch height (the thumb is drawn 24 px wide,
	// design polish, 2026-11-06), so the touch target over the thumb must be
	// clear, not only the dot drawn on the track; and the row ends 4 px above
	// the tab bar, clear of the active tab's mark.
	test('held sideways, the page slider opens in view, clear of the tab bar and the Scan disc', async () => {
		const shots = process.env.SLIDER_SHOTS || '/tmp';
		const sizes = [{height: 360, width: 740}, {height: 360, width: 780}, {height: 390, width: 844}, {height: 412, width: 915}];

		// Every size is measured before any assertion, so one run names each
		// size that fails.
		const problems = [];
		const check = (ok, message) => {
			if (!ok) {
				problems.push(message);
			}
		};

		for (const staged of [[], ['c2', 'c3']]) {
			for (const viewport of sizes) {
				const context = await browser.newContext({hasTouch: true, isMobile: true, serviceWorkers: 'block', viewport});
				await fakeRates(context);

				await fakeServices(context, {search: 0, single: 0}, {offline: false});
				await context.route('https://*.supabase.co/**', (route) => route.abort());

				const page = await context.newPage();
				const errors = [];
				const binder = binderOf('b-slide', {created_at: AT, name: 'Slider binder', page_count: 9, staged, updated_at: AT});
				const size = `${viewport.width} x ${viewport.height}${staged.length ? ' with the tray' : ''}`;

				page.on('pageerror', (err) => errors.push(err));
				await seedLocal(page, documentWith(CARDS, [binder]), RECORDS);
				await page.goto(url(`binders/${binder.id}`));
				await page.waitForSelector('#binder-spread[data-mode="direct"] .bs-page');

				if (staged.length) {
					await page.waitForSelector('#binder-tray:not([hidden]) .bt-card');
				}

				await page.waitForFunction(() => Math.abs(document.getElementById('binder-spread').getBoundingClientRect().top - 4) < 2, null, {timeout: 5000});

				const box = await page.evaluate(() => {
					const plain = (r) => ({bottom: r.bottom, left: r.left, right: r.right, top: r.top});
					const rect = (selector) => plain(document.querySelector(selector).getBoundingClientRect());
					const slider = document.getElementById('bs-slider');
					const track = slider.getBoundingClientRect();
					const min = Number(slider.min);
					const max = Number(slider.max);
					const thumb = 24;
					const handle = (value) => {
						const left = track.left + (((value - min) / Math.max(1, max - min)) * (track.width - thumb));

						return {bottom: track.bottom, left, right: left + thumb, top: track.top, value};
					};

					return {
						book: rect('#bs-book'),
						disc: rect('.scan-disc'),
						handles: [handle(Number(slider.value)), handle(Math.round((min + max) / 2)), handle(max)],
						scrubHidden: document.getElementById('bs-scrub').hidden,
						slider: plain(track),
						tabs: rect('.tabs'),
						view: {height: window.innerHeight, width: window.innerWidth},
					};
				});
				const overlaps = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
				const inside = (r) => r.left >= 0 && r.top >= 0 && r.right <= box.view.width && r.bottom <= box.view.height;

				await page.screenshot({path: `${shots}/slider-${viewport.width}x${viewport.height}${staged.length ? '-tray' : ''}.png`});
				check(!box.scrubHidden, `${size}: nine pages show the slider`);

				for (const handle of box.handles) {
					check(inside(handle), `${size}: the handle at ${handle.value} is on the screen (${JSON.stringify(handle)})`);
					check(handle.bottom <= box.tabs.top, `${size}: the handle at ${handle.value} ends at ${handle.bottom}, above the tab bar at ${box.tabs.top}`);
					check(!overlaps(handle, box.disc), `${size}: the handle at ${handle.value} is clear of the Scan disc (${JSON.stringify(handle)} against ${JSON.stringify(box.disc)})`);
				}

				check(inside(box.slider) && box.slider.bottom <= box.tabs.top && !overlaps(box.slider, box.disc), `${size}: the whole slider is clear (${JSON.stringify(box.slider)}, tabs ${box.tabs.top}, disc ${JSON.stringify(box.disc)})`);
				check(box.tabs.top - box.slider.bottom >= 3.5, `${size}: the slider ends ${box.tabs.top - box.slider.bottom} px above the tab bar, 4 wanted`);
				check(box.slider.right - box.slider.left >= 160, `${size}: the slider is ${box.slider.right - box.slider.left} px long`);
				check(box.book.bottom <= box.slider.top, `${size}: the slider is under the book`);
				check(box.book.bottom <= box.disc.top, `${size}: the book still clears the disc`);
				check(!errors.length, `${size}: no page errors (${errors.join(', ')})`);
				await context.close();
			}
		}

		assert.deepEqual(problems, []);
	});

	test('a cover picture that arrives later is painted, and pictures no live binder uses leave the phone', async () => {
		const {context, errors, page} = await device(null, 'phone');
		const withCover = (id, imageId, fields = {}) => binderOf(id, {cover_image: {at: AT, id: imageId, path: null, type: 'image/webp'}, created_at: AT, name: `Binder ${id}`, page_count: 2, updated_at: AT, ...fields});
		// b-gone was deleted on another phone, which removed only its own copy
		// of the picture.
		const binders = [withCover('b-late', 'img-late'), withCover('b-later', 'img-later'), withCover('b-kept', 'img-kept'), withCover('b-gone', 'img-gone', {deleted_at: AT})];

		// Puts a picture on the phone the way the cover module keeps one.
		const putPicture = (rows) => page.evaluate(async (list) => {
			await (await import('/pokemon-card-tracker/js/binder-cover.js')).localCover('none');

			const db = await new Promise((resolve, reject) => {
				const open = indexedDB.open('card-tracker-binder-covers', 1);

				open.onsuccess = () => resolve(open.result);
				open.onerror = () => reject(open.error);
			});
			const canvas = document.createElement('canvas');

			canvas.width = 30;
			canvas.height = 40;
			canvas.getContext('2d').fillRect(0, 0, 30, 40);

			const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/webp'));
			const tx = db.transaction(['blobs', 'queue'], 'readwrite');

			for (const row of list) {
				tx.objectStore('blobs').put({at: row.old ? 0 : Date.now(), blob, type: blob.type}, row.id);

				if (row.queued) {
					tx.objectStore('queue').put({at: 0, binder_id: 'b-other', image_id: row.id, key: `upload:${row.id}`, op: 'upload'}, `upload:${row.id}`);
				}
			}

			await new Promise((resolve) => {
				tx.oncomplete = resolve;
			});
			db.close();
		}, rows);

		const onPhone = () => page.evaluate(async () => {
			const {localCover} = await import('/pokemon-card-tracker/js/binder-cover.js');
			const out = {};

			for (const id of ['img-kept', 'img-gone', 'img-fresh', 'img-queued']) {
				out[id] = Boolean(await localCover(id));
			}

			return out;
		});

		await seedLocal(page, documentWith(CARDS, binders), RECORDS);
		// Two old pictures (one no binder uses), one just saved, and one
		// waiting to upload.
		await putPicture([{id: 'img-kept', old: true}, {id: 'img-gone', old: true}, {id: 'img-fresh'}, {id: 'img-queued', old: true, queued: true}]);

		// Opening the binder list sweeps once.
		await page.goto(url('binders'));
		await page.waitForSelector('.binder-cover[data-binder="b-late"]');

		const end = Date.now() + 5000;
		let found = await onPhone();

		while (found['img-gone'] && Date.now() < end) {
			await page.waitForTimeout(100);
			found = await onPhone();
		}

		assert.deepEqual(found, {'img-fresh': true, 'img-gone': false, 'img-kept': true, 'img-queued': true});
		await page.waitForSelector('.binder-cover[data-binder="b-kept"][data-cover-image="true"]');
		assert.equal(await page.locator('.binder-cover[data-binder="b-late"]').getAttribute('data-cover-image'), null);

		// A late picture lands on the phone (an upload elsewhere finishing, a
		// download back online): the next pass over the queue repaints the
		// list, and the spread's board.
		const arrive = async (id) => {
			await putPicture([{id}]);
			await page.evaluate(async () => (await import('/pokemon-card-tracker/js/binder-cover.js')).flushCovers());
		};

		await arrive('img-late');
		await page.waitForSelector('.binder-cover[data-binder="b-late"][data-cover-image="true"]');

		await page.click('.binder-cover[data-binder="b-later"]');
		await page.waitForSelector('#binder-spread .bs-page');
		await page.waitForTimeout(300);
		assert.equal(await page.locator('#binder-spread').getAttribute('data-cover-image'), null);
		await arrive('img-later');
		await page.waitForFunction(() => document.getElementById('binder-spread').dataset.coverImage === 'true');
		assert.deepEqual(await shownErrors(page), []);
		assert.deepEqual(errors, []);
		await context.close();
	});

	test('the tray: pick a card, tap a pocket, the next is picked; swap, send back, and fill the rest in order', async () => {
		const {context, errors, page} = await device(null, 'phone');
		// c4 is a deleted copy: it leaves the tray.
		const binder = binderOf('b-tray', {
			cols: 2,
			created_at: AT,
			name: 'Tray binder',
			page_count: 2,
			rows: 2,
			slots: [{entry_id: 'c1', page: 1, placed_at: AT, position: 1}],
			staged: ['c2', 'c3', 'c4'],
			updated_at: AT,
		});
		const tray = () => page.locator('#bt-strip .bt-card').evaluateAll((cards) => cards.map((card) => `${card.dataset.entry}${card.getAttribute('aria-pressed') === 'true' ? '*' : ''}`));
		const saved = async () => (await localDoc(page)).binders[0];

		await seedLocal(page, documentWith(CARDS, [binder]), RECORDS);
		await page.goto(url(`binders/${binder.id}`));
		await page.waitForSelector('#binder-tray:not([hidden]) .bt-card');
		assert.deepEqual(await tray(), ['c2', 'c3'], 'the deleted copy is not in the tray');
		assert.equal(await page.locator('#bt-status').textContent(), '2 cards to place');

		const thumb = await page.locator('#bt-strip .bt-card').first().boundingBox();

		assert.ok(thumb.width >= 50 && thumb.width <= 62, `a thumbnail is ${thumb.width} px wide`);

		// The tray sits above the tab bar, clear of the Scan disc, at 360 px.
		const fit = await page.evaluate(() => {
			const rect = (selector) => document.querySelector(selector).getBoundingClientRect();
			const fill = rect('#bt-fill');
			const disc = rect('.scan-disc');

			return {fillClear: fill.left >= disc.right || fill.right <= disc.left, trayBottom: rect('#binder-tray').bottom, tabsTop: rect('.tabs').top, width: document.documentElement.scrollWidth};
		});

		assert.ok(fit.trayBottom <= fit.tabsTop + 1, 'the tray ends at the tab bar');
		assert.ok(fit.fillClear, 'Fill the rest in order is beside the Scan disc');
		assert.equal(fit.width, 360, 'nothing scrolls sideways');

		// Pick c2; upright, page 1 is open alone, so a pocket takes it at once
		// (design review, 2026-11-19; on Both pages a page opens first).
		await page.click('#bt-strip .bt-card[data-entry="c2"]');
		assert.deepEqual(await tray(), ['c2*', 'c3']);
		await openPage(page, 1);
		assert.equal(await page.locator('#bt-status').textContent(), 'Tap a pocket for Test Charmander');
		await page.screenshot({path: '/tmp/binders-tray-picked.png'});
		await pocket(page, 2).click();
		await waitForKind(page, 2, 'card');
		await page.waitForFunction(() => document.querySelector('#bt-strip .bt-card[aria-pressed="true"]')?.dataset.entry === 'c3');
		assert.deepEqual(await tray(), ['c3*'], 'the next card is picked');
		assert.equal(await page.locator('#pocket-sheet[open]').count(), 0, 'placing does not open the picker');

		// Onto a card: they swap, and the card that was there is picked next.
		await pocket(page, 1).click();
		await page.waitForFunction(() => document.querySelector('#bt-strip .bt-card[aria-pressed="true"]')?.dataset.entry === 'c1');
		assert.deepEqual(await tray(), ['c1*']);
		assert.deepEqual((await saved()).slots.map((slot) => [slot.position, slot.entry_id]), [[1, 'c3'], [2, 'c2']]);

		// Unpicked, a pocket takes its card out, its Details open the sheet,
		// and a card can go back to the tray.
		await page.click('#bt-strip .bt-card[data-entry="c1"]');
		assert.deepEqual(await tray(), ['c1']);
		await pocket(page, 2).click();
		await page.click('#pv-details');
		await page.waitForSelector('#pocket-sheet[open]');
		await page.click('#pocket-to-tray');
		await waitForKind(page, 2, 'open');
		await page.waitForFunction(() => document.querySelectorAll('#bt-strip .bt-card').length === 2);
		assert.deepEqual(await tray(), ['c1', 'c2']);

		// Fill the rest in order: the open pockets, in reading order.
		await page.click('#bt-fill');
		await page.waitForSelector('#binder-tray[hidden]', {state: 'attached'});
		assert.equal(await page.locator('#bt-note').textContent(), '2 cards placed in order.');
		assert.deepEqual((await saved()).slots.map((slot) => [slot.page, slot.position, slot.entry_id]), [[1, 1, 'c3'], [1, 2, 'c1'], [1, 3, 'c2']]);
		assert.deepEqual((await saved()).staged, []);
		assert.deepEqual(await shownErrors(page), []);
		assert.deepEqual(errors, []);
		await context.close();
	});

	test('Add cards to the tray: pick many copies not in a binder yet, with a search and a set filter, add them all, and Undo', async () => {
		const {context, errors, page} = await device(null, 'phone');
		const binder = binderOf('b-add', {cols: 2, created_at: AT, name: 'Add binder', page_count: 2, rows: 2, slots: [{entry_id: 'c1', page: 1, placed_at: AT, position: 1}], updated_at: AT});
		// c5 waits in another binder's tray, so it is not offered.
		const other = binderOf('b-other', {created_at: AT, name: 'Other binder', staged: ['c5'], updated_at: AT});
		const cards = [
			...CARDS,
			entry('c5', {card_id: 'tst1-004', catalog: 'international'}),
			entry('c6', {card_id: 'tst2-025', catalog: 'international'}),
		];
		const records = [...RECORDS, {...record('tst2-025', '025', 'Test Pikachu'), localizations: {en: {image: null, lang: 'en', name: 'Test Pikachu', set_name: 'Test set two'}}, set_id: 'tst2'}];
		const tiles = () => page.locator('#tray-results .tray-pick').evaluateAll((items) => items.map((item) => `${item.dataset.entry}${item.getAttribute('aria-pressed') === 'true' ? '*' : ''}`));
		const saved = async () => (await localDoc(page)).binders.find((item) => item.id === 'b-add');

		await seedLocal(page, documentWith(cards, [binder, other]), records);
		await page.goto(url(`binders/${binder.id}`));
		await page.click('#binder-add-tray');
		await page.waitForSelector('#pocket-sheet[open] #tray-results .tray-pick');
		// Squirtle's name comes from TCGdex, so the order settles once it is in.
		await page.waitForFunction(() => document.querySelector('#tray-results .tray-pick[data-entry="c3"] .tile-name')?.textContent === 'Test Squirtle');
		assert.deepEqual(await tiles(), ['c2', 'c6', 'c3'], 'by name: not c1 (in a pocket), c4 (deleted), or c5 (in another tray)');
		assert.equal(await page.locator('#tray-count').textContent(), '3 cards not in a binder yet.');
		assert.equal(await page.locator('#tray-add').isDisabled(), true);

		// The set filter, and Select all for what it shows.
		await page.selectOption('#tray-set', 'Test set two');
		assert.deepEqual(await tiles(), ['c6']);
		await page.click('#tray-all');
		assert.deepEqual(await tiles(), ['c6*']);
		assert.equal(await page.locator('#tray-all').textContent(), 'Select none');

		// The search, and a tap on a tile.
		await page.selectOption('#tray-set', '');
		await page.fill('#tray-search', 'squirt');
		assert.deepEqual(await tiles(), ['c3']);
		await page.click('#tray-results .tray-pick[data-entry="c3"]');
		assert.deepEqual(await tiles(), ['c3*']);
		assert.equal(await page.locator('#tray-results .tray-pick[data-entry="c3"] .badge-status').getAttribute('aria-label'), 'Selected');
		await page.fill('#tray-search', '');
		assert.deepEqual(await tiles(), ['c2', 'c6*', 'c3*']);
		assert.equal(await page.locator('#tray-add').textContent(), 'Add 2 cards to the tray');

		const fit = await page.evaluate(() => ({add: document.getElementById('tray-add').getBoundingClientRect().bottom, height: innerHeight, width: document.documentElement.scrollWidth}));

		assert.ok(fit.add <= fit.height, 'the Add button is on screen');
		assert.equal(fit.width, 360, 'nothing scrolls sideways');
		await page.screenshot({path: '/tmp/binders-add-to-tray.png'});

		// Added in the order shown; the tray shows them.
		await page.click('#tray-add');
		await page.waitForSelector('#pocket-sheet', {state: 'hidden'});
		await page.waitForSelector('#binder-tray:not([hidden]) .bt-card');
		assert.deepEqual((await saved()).staged, ['c6', 'c3']);
		assert.equal(await page.locator('.toast .toast-text').textContent(), '2 cards added to the tray of Add binder.');
		await page.screenshot({path: '/tmp/binders-add-to-tray-done.png'});

		// Undo takes them back out, and they are offered again.
		await page.click('.toast button:has-text("Undo")');
		await page.waitForSelector('#binder-tray[hidden]', {state: 'attached'});
		assert.deepEqual((await saved()).staged, []);
		await page.click('#binder-add-tray');
		await page.waitForSelector('#pocket-sheet[open] #tray-results .tray-pick');
		assert.equal(await page.locator('#tray-results .tray-pick').count(), 3);
		await page.click('#sheet-close');
		assert.deepEqual(await shownErrors(page), []);
		assert.deepEqual(errors, []);
		await context.close();
	});

	test('The pickers show one tile per card: alike copies share it with a count, and the tray picker adds some of them', async () => {
		const {context, errors, page} = await device(null, 'phone');
		const binder = binderOf('b-group', {cols: 2, created_at: AT, name: 'Group binder', page_count: 2, rows: 2, slots: [], updated_at: AT});
		// g3 waits in another binder's tray; g4 is in English and g5 a
		// reverse holo, so each has its own tile.
		const other = binderOf('b-other', {created_at: AT, name: 'Other binder', staged: ['g3'], updated_at: AT});
		const pika = (id, day, fields = {}) => entry(id, {card_id: 'tst2-025', catalog: 'international', created_at: `2026-01-0${day}T00:00:00.000Z`, ...fields});
		const cards = [pika('g1', 2), pika('g2', 3), pika('g3', 1), pika('g4', 4, {language: 'en'}), pika('g5', 5, {finish_raw: 'Reverse Holo'})];
		const records = [{...record('tst2-025', '025', 'Test Pikachu'), localizations: {en: {image: null, lang: 'en', name: 'Test Pikachu', set_name: 'Test set two'}}, set_id: 'tst2'}];
		const tiles = (grid) => page.locator(`${grid} .pick`).evaluateAll((items) => items.map((item) => `${item.dataset.entry}${item.querySelector('.badge-qty') ? item.querySelector('.badge-qty').textContent : ''}${item.getAttribute('aria-pressed') === 'true' ? '*' : ''}`));
		const saved = async () => (await localDoc(page)).binders.find((item) => item.id === 'b-group');

		await seedLocal(page, documentWith(cards, [binder, other]), records);
		await page.goto(url(`binders/${binder.id}`));
		await page.click('#binder-add-tray');
		await page.waitForSelector('#pocket-sheet[open] #tray-results .tray-pick');
		assert.notEqual(await page.evaluate(() => document.activeElement && document.activeElement.id), 'tray-search', 'on a phone the search waits for a tap');
		// The same name in Pokédex order without a number: English first.
		assert.deepEqual(await tiles('#tray-results'), ['g4', 'g1×2', 'g5'], 'g3, in another tray, is not counted');
		assert.equal(await page.locator('#tray-count').textContent(), '4 cards not in a binder yet.');
		assert.equal(await page.locator('#tray-all').textContent(), 'Select all 4');

		// A tap selects every copy; - and + choose how many, 1 to 2.
		await page.click('#tray-results .tray-pick[data-entry="g1"]');
		assert.deepEqual(await tiles('#tray-results'), ['g4', 'g1×2*', 'g5']);
		assert.equal(await page.locator('#tray-results .pick-n').textContent(), '2 of 2');
		assert.equal(await page.locator('#tray-results .pick-more').isDisabled(), true);
		assert.equal(await page.locator('#tray-add').textContent(), 'Add 2 cards to the tray');
		await page.click('#tray-results .pick-less');
		assert.equal(await page.locator('#tray-results .pick-n').textContent(), '1 of 2');
		assert.equal(await page.locator('#tray-results .pick-less').isDisabled(), true);
		assert.equal(await page.locator('#tray-add').textContent(), 'Add 1 card to the tray');
		assert.equal(await page.locator('#tray-results .tray-pick[data-entry="g1"]').evaluate((button) => button === document.activeElement), true, 'focus moves to the tile once - is disabled');

		// Select all takes every copy; then one of the two is taken off.
		await page.click('#tray-all');
		assert.equal(await page.locator('#tray-add').textContent(), 'Add 4 cards to the tray');
		assert.equal(await page.locator('#tray-all').textContent(), 'Select none');
		await page.click('#tray-results .pick-less');
		assert.equal(await page.locator('#tray-add').textContent(), 'Add 3 cards to the tray');

		const fit = await page.evaluate(() => document.documentElement.scrollWidth);

		assert.equal(fit, 360, 'nothing scrolls sideways');
		await page.screenshot({path: '/tmp/binders-tray-grouped.png'});
		await page.click('#tray-add');
		await page.waitForSelector('#pocket-sheet', {state: 'hidden'});
		assert.deepEqual((await saved()).staged, ['g4', 'g1', 'g5']);

		// The pocket chooser: the three alike copies in no pocket share a
		// tile, and a tap places the one in no tray.
		await openPage(page, 1);
		await pocket(page, 1).click();
		await page.waitForSelector('#pocket-sheet[open] #owned-results .pick');
		assert.equal(await page.locator('#owned-count').textContent(), '5 cards not in a binder yet.');
		assert.deepEqual(await tiles('#owned-results'), ['g4', 'g3×3', 'g5']);
		await page.click('#owned-results .pick[data-entry="g3"]');
		await page.waitForSelector('#pocket-sheet', {state: 'hidden'});
		assert.equal((await saved()).slots.find((slot) => slot.page === 1 && slot.position === 1).entry_id, 'g2');
		assert.deepEqual(await shownErrors(page), []);
		assert.deepEqual(errors, []);
		await context.close();
	});

	test('The binder pickers\' Filters: by type and by artist, combined with From and the search, and Clear all resets them all', async () => {
		const {context, errors, page} = await device(null, 'phone');
		const binder = binderOf('b-filters', {cols: 2, created_at: AT, name: 'Filters binder', page_count: 2, rows: 2, slots: [], updated_at: AT});
		const cards = [
			CARDS[1],
			CARDS[2],
			entry('c5', {card_id: 'tst1-004', catalog: 'international', storage: 'Box Kanto'}),
			entry('c6', {card_id: 'tst2-025', catalog: 'international', storage: 'Box Kanto'}),
		];
		const details = (fields) => ({category: 'Pokemon', rarity: 'Common', ...fields});
		const records = [
			{...RECORDS[1], ...details({dex_ids: [4], illustrator: 'Rina Testa', types: ['Fire']})},
			{...record('tst1-007', '007', 'Test Squirtle'), ...details({dex_ids: [7], illustrator: 'Kenji Exemplo', types: ['Water']})},
			{...record('tst2-025', '025', 'Test Pikachu'), localizations: {en: {image: null, lang: 'en', name: 'Test Pikachu', set_name: 'Test set two'}}, set_id: 'tst2', ...details({dex_ids: [25], illustrator: 'Kenji Exemplo', types: ['Lightning']})},
		];
		const doc = {...documentWith(cards, [binder]), storage_places: [{created_at: AT, id: 'place_kanto', name: 'Box Kanto', updated_at: AT}]};
		const tiles = async () => (await page.locator('#tray-results .tray-pick').evaluateAll((items) => items.map((item) => item.dataset.entry))).sort();
		const picks = async () => (await page.locator('#owned-results .pick').evaluateAll((items) => items.map((item) => item.dataset.entry))).sort();
		const chips = () => page.locator('#pocket-sheet .fb-chip').allTextContents();
		const clearAll = page.locator('#pocket-sheet .fb-chips .fb-clear');

		await seedLocal(page, doc, records);
		await page.goto(url(`binders/${binder.id}`));
		await page.click('#binder-add-tray');
		await page.waitForSelector('#pocket-sheet[open] #tray-results .tray-pick');
		await page.waitForSelector('.tray-from-row:not([hidden]) #tray-from optgroup', {state: 'attached'});
		assert.deepEqual(await tiles(), ['c2', 'c3', 'c5', 'c6']);
		assert.equal(await clearAll.count(), 0, 'nothing narrows the list yet');

		// By type: the same sheet as My Cards, over the picker's tiles.
		await page.click('#tray-filters');
		await page.waitForSelector('#tray-sheet[open]');
		assert.equal(await page.locator('#tray-f-set').count(), 0, 'the set stays in its own list beside Select all');
		assert.equal(await page.locator('#tray-f-price').count(), 0, 'a picker reads no prices');
		await page.click('#tray-sheet [data-filter="type"] [data-value="Fire"]');
		assert.equal(await page.locator('#tray-sheet .fb-show').textContent(), 'Show 2 cards');
		await page.click('#tray-sheet-close');
		assert.deepEqual(await tiles(), ['c2', 'c5']);
		assert.deepEqual(await chips(), ['Fire×']);
		assert.match(await page.locator('#tray-filters').getAttribute('aria-label'), /1 active/);

		// With From: only Box Kanto's Fire card.
		await page.selectOption('#tray-from', 'place:Box Kanto');
		await page.waitForFunction(() => document.getElementById('tray-count').textContent.startsWith('1 card'));
		assert.deepEqual(await tiles(), ['c5']);

		// By artist instead, still From Box Kanto, with a search on top.
		await page.click('#pocket-sheet .fb-chip');
		await page.click('#tray-filters');
		assert.deepEqual(await page.$$eval('#tray-f-artist option', (list) => list.map((option) => option.textContent)), ['Any artist', 'Kenji Exemplo (1)', 'Rina Testa (1)']);
		await page.selectOption('#tray-f-artist', 'Kenji Exemplo');
		await page.click('#tray-sheet-close');
		assert.deepEqual(await tiles(), ['c6']);
		assert.deepEqual(await chips(), ['Kenji Exemplo×']);
		await page.fill('#tray-search', 'pika');
		assert.deepEqual(await tiles(), ['c6']);
		await page.fill('#tray-search', 'charm');
		assert.deepEqual(await tiles(), []);
		assert.equal(await page.locator('#tray-count').textContent(), 'No cards match.');
		await page.screenshot({path: '/tmp/binders-tray-filters.png'});

		// Clear all: the filter, the search, and From back to All.
		await clearAll.click();
		await page.waitForFunction(() => document.querySelectorAll('#tray-results .tray-pick').length === 4);
		assert.deepEqual(await tiles(), ['c2', 'c3', 'c5', 'c6']);
		assert.equal(await page.locator('#tray-search').inputValue(), '');
		assert.equal(await page.locator('#tray-from').inputValue(), '');
		assert.deepEqual(await chips(), []);
		assert.equal(await clearAll.count(), 0);

		// From alone shows Clear all, and the set list does too.
		await page.selectOption('#tray-from', 'place:Box Kanto');
		await page.waitForFunction(() => document.getElementById('tray-count').textContent.startsWith('2 cards'));
		assert.ok(await clearAll.isVisible());
		await clearAll.click();
		await page.waitForFunction(() => document.querySelectorAll('#tray-results .tray-pick').length === 4);
		await page.selectOption('#tray-set', 'Test set two');
		assert.ok(await clearAll.isVisible());
		await clearAll.click();
		assert.equal(await page.locator('#tray-set').inputValue(), '');
		assert.deepEqual(await tiles(), ['c2', 'c3', 'c5', 'c6']);
		assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 360, 'nothing scrolls sideways');
		await page.click('#sheet-close');
		// The picker drops its bar on the dialog's close event, which the
		// browser fires as a task after close(): wait for it, then check.
		await page.waitForSelector('#tray-sheet', {state: 'detached', timeout: 5000}).catch(() => {});
		assert.equal(await page.locator('#tray-sheet').count(), 0, 'the Filters sheet goes with the picker');

		// The pocket chooser: by type, then Clear all with the search, then by artist.
		await openPage(page, 1);
		await pocket(page, 1).click();
		await page.waitForSelector('#pocket-sheet[open] #owned-results .pick');
		await page.click('#owned-filters');
		await page.waitForSelector('#owned-sheet[open]');
		assert.equal(await page.locator('#owned-f-set').count(), 1, 'the pocket chooser has the set in its sheet');
		await page.click('#owned-sheet [data-filter="type"] [data-value="Water"]');
		await page.click('#owned-sheet-close');
		assert.deepEqual(await picks(), ['c3']);
		assert.equal(await page.locator('#owned-count').textContent(), '1 card not in a binder yet.');
		await page.fill('#owned-search', 'squirt');
		assert.deepEqual(await picks(), ['c3']);
		await clearAll.click();
		assert.equal(await page.locator('#owned-search').inputValue(), '');
		assert.equal(await page.locator('#owned-results .pick').count(), 4);
		await page.click('#owned-filters');
		await page.selectOption('#owned-f-artist', 'Rina Testa');
		await page.click('#owned-sheet-close');
		assert.deepEqual(await picks(), ['c2', 'c5']);
		await page.screenshot({path: '/tmp/binders-pocket-filters.png'});
		assert.deepEqual(await shownErrors(page), []);
		assert.deepEqual(errors, []);
		await context.close();
	});

	test('The binder pickers\' sort: Pokédex number first, then Set (oldest first) or Name, with a region filter, remembered on the phone', async () => {
		const {context, errors, page} = await device(null, 'phone');
		const binder = binderOf('b-sort', {cols: 2, created_at: AT, name: 'Sort binder', page_count: 2, rows: 2, slots: [], updated_at: AT});
		const cards = [
			entry('s1', {card_id: 'tst1-025', catalog: 'international'}),
			entry('s2', {card_id: 'tst2-007', catalog: 'international'}),
			entry('s3', {card_id: 'tst2-001', catalog: 'international'}),
			entry('s4', {card_id: 'tst2-152', catalog: 'international'}),
			entry('s5', {card_id: 'tst1-090', catalog: 'international'}),
		];
		const inSet = (id, number, name, set, date, fields) => ({
			...record(id, number, name),
			category: 'Pokemon',
			illustrator: 'Rina Testa',
			localizations: {en: {image: null, lang: 'en', name, set_name: set === 'tst1' ? 'Test set one' : 'Test set two'}},
			release_date: date,
			set_id: set,
			...fields,
		});
		const records = [
			inSet('tst1-025', '025', 'Test Pikachu', 'tst1', '1999-01-09', {dex_ids: [25]}),
			inSet('tst2-007', '007', 'Test Squirtle', 'tst2', '2025-01-01', {dex_ids: [7]}),
			inSet('tst2-001', '001', 'Test Bulbasaur', 'tst2', '2025-01-01', {dex_ids: [1]}),
			inSet('tst2-152', '152', 'Test Chikorita', 'tst2', '2025-01-01', {dex_ids: [152]}),
			inSet('tst1-090', '090', 'Test Ball', 'tst1', '1999-01-09', {category: 'Trainer', dex_ids: []}),
		];
		const picks = () => page.locator('#owned-results .pick').evaluateAll((items) => items.map((item) => item.dataset.entry));
		const openPocket = async () => {
			if (!await pocket(page, 1).isVisible()) {
				await openPage(page, 1);
			}

			await pocket(page, 1).click();
			await page.waitForSelector('#pocket-sheet[open] #owned-results .pick');
		};

		await seedLocal(page, documentWith(cards, [binder]), records);
		await page.goto(url(`binders/${binder.id}`));
		await openPocket();

		// The first time: Pokédex number, a Trainer last.
		assert.deepEqual(await page.$$eval('#owned-sort option', (list) => list.map((option) => option.textContent)), ['Sort: Pokédex', 'Sort: Set', 'Sort: Name']);
		assert.equal(await page.locator('#owned-sort').inputValue(), 'dex');
		assert.deepEqual(await picks(), ['s3', 's2', 's1', 's4', 's5']);

		// Kanto only, then each order over it.
		await page.click('#owned-filters');
		await page.waitForSelector('#owned-sheet[open]');
		await page.selectOption('#owned-f-region', 'kanto');
		await page.click('#owned-sheet-close');
		assert.deepEqual(await picks(), ['s3', 's2', 's1']);
		await page.selectOption('#owned-sort', 'name');
		assert.deepEqual(await picks(), ['s3', 's1', 's2'], 'Bulbasaur, Pikachu, Squirtle');
		await page.selectOption('#owned-sort', 'dex');
		assert.deepEqual(await picks(), ['s3', 's2', 's1'], '#1, #7, #25');
		await page.selectOption('#owned-sort', 'setOld');
		assert.deepEqual(await picks(), ['s1', 's3', 's2'], 'the 1999 set, then 001 and 007 of the 2025 set');
		assert.deepEqual(await page.locator('#pocket-sheet .fb-chip').allTextContents(), ['Kanto (Gen 1)×'], 'the filter holds through a sort');

		// The sort fits beside Filters at 360 px, untruncated.
		const row = await page.locator('#owned-panel .fb-row').evaluate((element) => {
			const select = element.querySelector('select');

			return {right: Math.max(...[...element.children].map((child) => child.getBoundingClientRect().right)), width: select.clientWidth, text: select.scrollWidth};
		});

		assert.ok(row.right <= 360, `the row fits: ${row.right}`);
		assert.ok(row.text <= row.width, `the sort is not cut: ${row.text} > ${row.width}`);
		await page.screenshot({path: '/tmp/binders-picker-sort.png'});

		// Remembered: the next picker opens on Set, without the filter; so
		// does the tray picker, and so does a reload.
		await page.click('#sheet-close');
		await openPocket();
		assert.equal(await page.locator('#owned-sort').inputValue(), 'setOld');
		assert.deepEqual(await picks(), ['s1', 's5', 's3', 's2', 's4']);
		await page.click('#sheet-close');
		await page.click('#binder-add-tray');
		await page.waitForSelector('#pocket-sheet[open] #tray-results .tray-pick');
		assert.equal(await page.locator('#tray-sort').inputValue(), 'setOld');
		assert.deepEqual(await page.locator('#tray-results .tray-pick').evaluateAll((items) => items.map((item) => item.dataset.entry)), ['s1', 's5', 's3', 's2', 's4']);
		assert.equal(await page.locator('#tray-sort option:checked').textContent(), 'Sort: Set', 'not read as a second set filter');
		assert.ok(await page.locator('#tray-sort').evaluate((select) => select.scrollWidth <= select.clientWidth), 'the tray\'s sort is not cut');
		await page.screenshot({path: '/tmp/binders-tray-sort.png'});
		await page.selectOption('#tray-sort', 'name');
		await page.click('#sheet-close');
		await page.waitForSelector('#pocket-sheet', {state: 'hidden'});
		await page.goto(url(`binders/${binder.id}`));
		await openPocket();
		assert.equal(await page.locator('#owned-sort').inputValue(), 'name');
		assert.deepEqual(await shownErrors(page), []);
		assert.deepEqual(errors, []);
		await context.close();
	});

	test('With a mouse, the pocket chooser and the tray picker open with the focus in their search', async () => {
		const {context, errors, page} = await device(null, 'phone', {pointer: 'fine'});
		const binder = binderOf('b-mouse', {cols: 2, created_at: AT, name: 'Mouse binder', page_count: 2, rows: 2, slots: [], updated_at: AT});
		const focused = () => page.evaluate(() => document.activeElement && document.activeElement.id);

		await seedLocal(page, documentWith(CARDS, [binder]), RECORDS);
		await page.goto(url(`binders/${binder.id}`));
		await page.click('#binder-add-tray');
		await page.waitForSelector('#pocket-sheet[open] #tray-results .tray-pick');
		assert.equal(await focused(), 'tray-search');
		await page.click('#sheet-close');
		await openPage(page, 1);
		await pocket(page, 1).click();
		await page.waitForSelector('#pocket-sheet[open] #owned-results .pick');
		assert.equal(await focused(), 'owned-search');
		assert.deepEqual(errors, []);
		await context.close();
	});

	test('Add cards to the tray, From a box or a list: only that source\'s copies not in a binder yet, with the search and set filter', async () => {
		const {context, errors, page} = await device(null, 'phone');
		// c7 is stored in Box Kanto but sits in a pocket; c1 is in the
		// collection but in a pocket too: neither is offered.
		const binder = binderOf('b-from', {cols: 2, created_at: AT, name: 'From binder', page_count: 2, rows: 2, slots: [{entry_id: 'c1', page: 1, placed_at: AT, position: 1}, {entry_id: 'c7', page: 1, placed_at: AT, position: 2}], updated_at: AT});
		const cards = [
			CARDS[0],
			{...CARDS[1], storage: 'Box Johto'},
			CARDS[2],
			CARDS[3],
			entry('c5', {card_id: 'tst1-004', catalog: 'international', storage: 'Box Kanto'}),
			entry('c6', {card_id: 'tst2-025', catalog: 'international', storage: 'box kanto'}),
			entry('c7', {card_id: 'tst1-007', catalog: 'international', storage: 'Box Kanto'}),
		];
		const records = [...RECORDS, {...record('tst2-025', '025', 'Test Pikachu'), localizations: {en: {image: null, lang: 'en', name: 'Test Pikachu', set_name: 'Test set two'}}, set_id: 'tst2'}];
		const doc = {
			...documentWith(cards, [binder]),
			collections: [{created_at: AT, deleted_at: null, entry_ids: {c1: AT, c3: AT, c6: AT}, id: 'col-fav', kind: 'hand', name: 'Test favorites', rule: null, updated_at: AT}],
			storage_places: [{created_at: AT, id: 'place_kanto', name: 'Box Kanto', updated_at: AT}],
		};
		const tiles = async () => (await page.locator('#tray-results .tray-pick').evaluateAll((items) => items.map((item) => `${item.dataset.entry}${item.getAttribute('aria-pressed') === 'true' ? '*' : ''}`))).sort();
		const saved = async () => (await localDoc(page)).binders.find((item) => item.id === 'b-from');

		await seedLocal(page, doc, records);
		await page.goto(url(`binders/${binder.id}`));
		await page.click('#binder-add-tray');
		await page.waitForSelector('#pocket-sheet[open] #tray-results .tray-pick');
		await page.waitForSelector('.tray-from-row:not([hidden]) #tray-from optgroup', {state: 'attached'});

		const groups = await page.$$eval('#tray-from optgroup', (list) => list.map((group) => [group.label, ...[...group.querySelectorAll('option')].map((option) => option.textContent)]));

		assert.deepEqual(groups, [['Stored in', 'Box Kanto', 'Box Johto'], ['Collections', 'Test favorites']]);
		assert.equal(await page.locator('#tray-from option:checked').textContent(), 'All your cards');
		assert.deepEqual(await tiles(), ['c2', 'c3', 'c5', 'c6']);

		// A box: its copies, spelled any way, in no pocket.
		await page.selectOption('#tray-from', 'place:Box Kanto');
		await page.waitForFunction(() => document.getElementById('tray-count').textContent.startsWith('2 cards'));
		assert.deepEqual(await tiles(), ['c5', 'c6']);
		assert.equal(await page.locator('#tray-count').textContent(), '2 cards from Box Kanto not in a binder yet.');

		// The set filter lists that box's sets, and the search still works.
		assert.deepEqual(await page.$$eval('#tray-set option', (list) => list.map((option) => option.textContent)), ['All sets (2)', 'Test set one (1)', 'Test set two (1)']);
		await page.selectOption('#tray-set', 'Test set two');
		assert.deepEqual(await tiles(), ['c6']);
		await page.selectOption('#tray-set', '');
		await page.fill('#tray-search', 'charm');
		assert.deepEqual(await tiles(), ['c5']);
		await page.fill('#tray-search', '');

		// A list: the copies a binder made from it would hold.
		await page.selectOption('#tray-from', 'collection:col-fav');
		await page.waitForFunction(() => document.getElementById('tray-count').textContent.includes('Test favorites'));
		assert.deepEqual(await tiles(), ['c3', 'c6']);
		await page.click('#tray-all');
		assert.deepEqual(await tiles(), ['c3*', 'c6*']);
		assert.equal(await page.locator('#tray-add').textContent(), 'Add 2 cards to the tray');
		await page.screenshot({path: '/tmp/binders-add-to-tray-from.png'});

		const fit = await page.evaluate(() => document.documentElement.scrollWidth);

		assert.equal(fit, 360, 'nothing scrolls sideways');
		await page.click('#tray-add');
		await page.waitForSelector('#pocket-sheet', {state: 'hidden'});
		assert.deepEqual([...(await saved()).staged].sort(), ['c3', 'c6']);

		// Next time, the box offers only what is left.
		await page.click('#binder-add-tray');
		await page.waitForSelector('.tray-from-row:not([hidden]) #tray-from optgroup', {state: 'attached'});
		await page.selectOption('#tray-from', 'place:Box Kanto');
		await page.waitForFunction(() => document.getElementById('tray-count').textContent.startsWith('1 card'));
		assert.deepEqual(await tiles(), ['c5']);
		await page.click('#sheet-close');
		assert.deepEqual(await shownErrors(page), []);
		assert.deepEqual(errors, []);
		await context.close();
	});

	test('the tray: drag a card onto a pocket where the pages are directly editable, and sideways it is a column beside them', async () => {
		const binder = binderOf('b-drag', {created_at: AT, name: 'Drag binder', page_count: 4, staged: ['c2', 'c3'], updated_at: AT});

		// A laptop with a mouse.
		const desk = await browser.newContext({serviceWorkers: 'block', viewport: {height: 800, width: 1280}});
		await fakeRates(desk);

		await fakeServices(desk, {search: 0, single: 0}, {offline: false});
		await desk.route('https://*.supabase.co/**', (route) => route.abort());

		const page = await desk.newPage();
		const errors = [];

		page.on('pageerror', (err) => errors.push(err));
		await seedLocal(page, documentWith(CARDS, [binder]), RECORDS);
		await page.goto(url(`binders/${binder.id}`));
		await page.waitForSelector('#binder-spread[data-mode="direct"] .bs-page');
		await page.waitForSelector('#binder-tray:not([hidden]) .bt-card');

		const from = await page.locator('#bt-strip .bt-card[data-entry="c3"]').boundingBox();
		const to = await page.locator(pocketAt(5, 1)).boundingBox();

		await page.mouse.move(from.x + (from.width / 2), from.y + (from.height / 2));
		await page.mouse.down();
		await page.mouse.move(from.x + (from.width / 2), from.y - 40, {steps: 4});
		await page.mouse.move(to.x + (to.width / 2), to.y + (to.height / 2), {steps: 8});
		assert.equal(await page.locator('.bs-pocket.bt-over').count(), 1, 'the pocket under the card is marked');
		await page.mouse.up();
		await waitForKind(page, 5, 'card', 1);
		assert.deepEqual((await localDoc(page)).binders[0].staged, ['c2']);
		assert.equal(await page.locator('.bt-ghost').count(), 0);
		assert.deepEqual(errors, []);
		await desk.close();

		// A phone held sideways: the tray is a column beside the spread, and
		// the spread still clears the tab bar and the Scan disc.
		const side = await browser.newContext({hasTouch: true, isMobile: true, serviceWorkers: 'block', viewport: {height: 390, width: 844}});
		await fakeRates(side);

		await fakeServices(side, {search: 0, single: 0}, {offline: false});
		await side.route('https://*.supabase.co/**', (route) => route.abort());

		const phone = await side.newPage();

		await seedLocal(phone, documentWith(CARDS, [binder]), RECORDS);
		await phone.goto(url(`binders/${binder.id}`));
		await phone.waitForSelector('#binder-tray:not([hidden]) .bt-card');
		await phone.waitForFunction(() => Math.abs(document.getElementById('binder-spread').getBoundingClientRect().top - 4) < 2, null, {timeout: 5000});

		const box = await phone.evaluate(() => {
			const rect = (selector) => document.querySelector(selector).getBoundingClientRect();

			return {book: rect('#bs-book'), disc: rect('.scan-disc'), next: rect('#bs-next'), tabs: rect('.tabs'), tray: rect('#binder-tray')};
		});

		assert.ok(box.tray.left >= box.next.right, 'the tray is beside the spread and its arrow');
		assert.ok(box.tray.bottom <= box.tabs.top, 'the tray ends above the tab bar');
		assert.ok(box.book.bottom <= box.disc.top, 'the spread clears the Scan disc');
		await phone.screenshot({path: '/tmp/binders-tray-landscape.png'});
		await side.close();
	});

	test('a binder made signed in syncs, and a family member sees it read only', async () => {
		const {FakeSupabase} = await import('./fake-supabase.mjs');
		const fake = new FakeSupabase();
		const owner = fake.addUser('owner@example.test');
		const kid = fake.addUser('kid@example.test');
		const ownerDevice = await device(fake, 'owner');

		await seedLocal(ownerDevice.page, documentWith(CARDS), RECORDS);
		await signIn(ownerDevice.page, fake, owner.email);
		await waitForStatus(ownerDevice.page, 'Synced');

		// The owner makes a binder and places a card; both reach the server.
		await ownerDevice.page.goto(url('binders'));
		await ownerDevice.page.click('#new-binder');
		await ownerDevice.page.fill('#binder-name', 'Trade binder');
		await ownerDevice.page.click('.grid-pick[data-grid="2x2"]');
		await ownerDevice.page.fill('#binder-pages', '2');
		await ownerDevice.page.click('#binder-save');
		await ownerDevice.page.waitForSelector('#binder-spread .bs-page');
		await openPage(ownerDevice.page, 1);
		await pocket(ownerDevice.page, 1).click();
		await ownerDevice.page.click('#owned-results .pick[data-entry="c2"]');
		await waitForKind(ownerDevice.page, 1, 'card');

		const pushed = () => ((fake.documents.get(owner.id) || {}).doc || {}).binders || [];

		await until(() => pushed().length === 1 && pushed()[0].slots.some((slot) => slot.entry_id === 'c2'));
		assert.equal(pushed()[0].name, 'Trade binder');

		// A colour in a member's document that is not a hex colour never
		// reaches a style: the default cover shows, and nothing is fetched.
		fake.documents.get(owner.id).doc.binders[0].cover_color = '#123456; background-image: url(https://tracker.invalid/a.png); outline: 9px solid lime';

		// The kid sees it read only.
		fake.members.push({group_id: fake.groups[0].id, role: 'member', user_id: kid.id});
		fake.profiles.set(owner.id, {display_name: 'Eric', user_id: owner.id});

		const {context, errors, page} = await device(fake, 'kid');
		const injected = [];

		await context.route('https://tracker.invalid/**', (route) => {
			injected.push(route.request().url());

			return route.abort();
		});
		await signIn(page, fake, kid.email);
		await waitForStatus(page, 'Synced');
		await page.goto(url('binders'));
		await page.waitForSelector('#owner-switch:not([hidden])');
		await page.click('#owner-switch');
		await page.click(`#owner-sheet .owner-option[data-member="${owner.id}"]`);
		await page.waitForSelector('.view-only');
		assert.equal(new URL(page.url()).pathname, `${BASE}family/${owner.id}/binders`);
		assert.match(await page.locator('.view-only').textContent(), /Eric's binders, view only/);
		assert.equal(await page.locator('#new-binder').count(), 0, 'no New binder in the view');
		await page.waitForSelector('.binder-cover');
		assert.equal(await page.locator('.binder-fill').textContent(), '1 / 8');
		assert.doesNotMatch(await page.locator('.binder-cover').getAttribute('style'), /url|outline/);
		assert.equal(await page.locator('.binder-cover').evaluate((el) => el.style.getPropertyValue('--cover').trim()), '#1d2e60');

		await page.click('.binder-cover');
		await page.waitForSelector('#binder-spread .bs-page');
		assert.ok(new URL(page.url()).pathname.startsWith(`${BASE}family/${owner.id}/binders/`));
		await waitForKind(page, 1, 'card', 1);
		assert.equal(await page.locator('#binder-body').evaluate((el) => el.style.getPropertyValue('--cover').trim()), '#1d2e60');
		assert.equal(await page.locator('#binder-spread').evaluate((el) => el.style.getPropertyValue('--cover').trim()), '#1d2e60');
		// Only the owned card takes a tap, to come out of its pocket (upright,
		// on page 1 open alone).
		assert.equal(await page.locator('#bs-zoom-sheet .bs-pocket button.pocket').count(), 1, 'no other pocket can be tapped');
		assert.equal(await page.locator('#bs-zoom-sheet .bs-pocket button.pocket[data-kind="card"]').count(), 1);
		assert.equal(await page.locator('#edit-binder, #binder-cover-image, #delete-binder, #pocket-sheet').count(), 0);
		assert.match(await pocket(page, 1, 1).getAttribute('aria-label'), /^Page 1, pocket 1: Test Charmander/);

		// An empty pocket is a labelled picture, not a control or a bare box.
		const empty = page.locator('#bs-zoom-sheet .bs-pocket .pocket-open').first();

		assert.equal(await empty.evaluate((el) => el.tagName), 'DIV');
		assert.equal(await empty.getAttribute('role'), 'img');
		assert.match(await empty.getAttribute('aria-label'), /^Page 1, pocket \d+: Empty$/);

		// Opened at full size it is still read only: the card comes out
		// with Card page alone.
		await openPage(page, 1);
		assert.equal(await page.locator('#bs-zoom-sheet .bs-pocket button.pocket').count(), 1);
		await page.click('#bs-zoom-sheet .bs-pocket button.pocket[data-kind="card"]');
		await page.waitForFunction(() => document.getElementById('pocket-viewer')?.dataset.state === 'open');
		assert.deepEqual(await page.locator('#pv-actions > *').evaluateAll((nodes) => nodes.map((node) => node.id)), ['pv-card-page']);
		await page.keyboard.press('Escape');
		await page.waitForFunction(() => !document.getElementById('pocket-viewer'));
		await page.click('#bs-zoom-back');
		await waitForSpread(page, 1);

		// Turning the page works for a viewer too: page 2 alone, the last.
		await page.click('#bs-next');
		await waitForSpread(page, 2);
		assert.equal(await page.locator('#bs-jump').inputValue(), '2');
		assert.equal(new URL(page.url()).search, '?spread=2');
		assert.ok(new URL(page.url()).pathname.startsWith(`${BASE}family/${owner.id}/binders/`));
		await page.screenshot({path: '/tmp/binders-family.png'});

		// Viewing changed nothing for either person.
		assert.equal((await localDoc(page)).binders.length, 0);
		assert.equal(pushed().length, 1);
		assert.deepEqual(injected, [], 'nothing fetched from a crafted colour');
		assert.deepEqual(errors, []);
		assert.deepEqual(ownerDevice.errors, []);
		await context.close();
		await ownerDevice.context.close();
	});

	test('deleting a binder deletes its cover image from the bucket after the grace period, and offline it waits for signal', async () => {
		const {FakeStorageSupabase} = await import('./photos-fake-storage.mjs');
		const fake = new FakeStorageSupabase();
		const owner = fake.addUser('owner@example.test');
		const binder = binderOf('b-cover', {created_at: AT, name: 'Covered binder', page_count: 2, updated_at: AT});
		const {context, errors, page} = await device(fake, 'owner');

		await seedLocal(page, documentWith(CARDS, [binder]), RECORDS);
		await signIn(page, fake, owner.email);
		await waitForStatus(page, 'Synced');

		// A cover image, saved the way the Cover image sheet saves one, goes up.
		const image = await page.evaluate(async (binderId) => {
			const canvas = document.createElement('canvas');

			canvas.width = 60;
			canvas.height = 80;
			canvas.getContext('2d').fillStyle = '#3366cc';
			canvas.getContext('2d').fillRect(0, 0, 60, 80);

			const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/webp'));
			const {saveCoverImage} = await import('/pokemon-card-tracker/js/binder-cover.js');

			return (await saveCoverImage(binderId, blob, 'image/webp')).cover_image;
		}, binder.id);

		assert.equal(image.path, `${owner.id}/binder-${binder.id}/${image.id}.webp`);
		await until(() => fake.objects.has(image.path));

		// The spread shows it; then the binder is deleted with no signal.
		await page.goto(url(`binders/${binder.id}`));
		await page.waitForFunction(() => document.getElementById('binder-spread')?.dataset.coverImage === 'true');
		await context.setOffline(true);
		await page.click('#delete-binder');
		await page.waitForURL(/\/binders$/);
		await page.waitForSelector('.empty-state');
		assert.ok((await localDoc(page)).binders.find((item) => item.id === binder.id).deleted_at, 'the binder is deleted at once');

		const localCover = () => page.evaluate(async (id) => Boolean(await (await import('/pokemon-card-tracker/js/binder-cover.js')).localCover(id)), image.id);
		const end = Date.now() + 5000;

		while (await localCover() && Date.now() < end) {
			await page.waitForTimeout(100);
		}

		assert.equal(await localCover(), false, 'the phone\'s copy is gone');
		assert.ok(fake.objects.has(image.path), 'offline, the file waits in the bucket');
		assert.equal(fake.storageLog('remove').length, 0);

		// Back online, the deleted binder syncs, but the file stays in the
		// bucket for the 14-day grace period, for phones that still show it.
		await context.setOffline(false);
		await waitForStatus(page, 'Synced');

		const covers = (op) => page.evaluate((change) => new Promise((resolve, reject) => {
			const open = indexedDB.open('card-tracker-binder-covers', 1);

			open.onsuccess = () => {
				const tx = open.result.transaction('queue', 'readwrite');
				const store = tx.objectStore('queue');
				const rows = store.getAll();

				tx.oncomplete = () => {
					open.result.close();
					resolve(rows.result);
				};
				tx.onerror = () => reject(tx.error);

				if (change) {
					// As if the grace period had passed.
					rows.onsuccess = () => rows.result.forEach((row) => store.put({...row, not_before: Date.now() - 1}, row.key));
				}
			};
			open.onerror = () => reject(open.error);
		}), op);
		const flush = () => page.evaluate(async () => (await import('/pokemon-card-tracker/js/binder-cover.js')).flushCovers());
		const [waiting] = await covers(false);

		assert.equal(waiting.op, 'delete');
		assert.equal(waiting.entry_id, binder.id);
		assert.equal((waiting.not_before - waiting.at) / (24 * 60 * 60 * 1000), 14);
		await flush();
		assert.ok(fake.objects.has(image.path), 'the grace period has not passed');
		assert.equal(fake.storageLog('remove').length, 0);

		// After the grace period, with the server holding the deleted binder,
		// the delete goes.
		await covers(true);
		await flush();
		await until(() => !fake.objects.has(image.path));
		assert.equal(fake.storageLog('remove').length, 1);
		assert.deepEqual(await covers(false), []);
		assert.deepEqual(await shownErrors(page), []);
		assert.deepEqual(errors, []);
		await context.close();
	});

	test('another phone drops a deleted binder\'s cover from its storage at its next sync', async () => {
		const {FakeStorageSupabase} = await import('./photos-fake-storage.mjs');
		const fake = new FakeStorageSupabase();
		const owner = fake.addUser('owner@example.test');
		const binder = binderOf('b-elsewhere', {created_at: AT, name: 'Shared binder', page_count: 2, updated_at: AT});
		const phone = await device(fake, 'phone');
		const tablet = await device(fake, 'tablet');

		await seedLocal(phone.page, documentWith(CARDS, [binder]), RECORDS);
		await signIn(phone.page, fake, owner.email);
		await waitForStatus(phone.page, 'Synced');

		const image = await phone.page.evaluate(async (binderId) => {
			const canvas = document.createElement('canvas');

			canvas.width = 60;
			canvas.height = 80;
			canvas.getContext('2d').fillRect(0, 0, 60, 80);

			const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/webp'));
			const {saveCoverImage} = await import('/pokemon-card-tracker/js/binder-cover.js');

			return (await saveCoverImage(binderId, blob, 'image/webp')).cover_image;
		}, binder.id);

		await until(() => fake.objects.has(image.path));
		await phone.page.evaluate(async () => (await import('/pokemon-card-tracker/js/sync.js')).syncNow());

		// The tablet shows the cover, so it keeps a copy.
		await signIn(tablet.page, fake, owner.email);
		await waitForStatus(tablet.page, 'Synced');
		await tablet.page.goto(url(`binders/${binder.id}`));
		await tablet.page.waitForFunction(() => document.getElementById('binder-spread')?.dataset.coverImage === 'true');

		const tabletCover = () => tablet.page.evaluate(async (id) => Boolean(await (await import('/pokemon-card-tracker/js/binder-cover.js')).localCover(id)), image.id);

		assert.equal(await tabletCover(), true);

		// The phone deletes the binder; the tablet's next sync drops its copy.
		await phone.page.goto(url(`binders/${binder.id}`));
		await phone.page.waitForSelector('#delete-binder');
		await phone.page.click('#delete-binder');
		await phone.page.waitForURL(/\/binders$/);
		await phone.page.evaluate(async () => (await import('/pokemon-card-tracker/js/sync.js')).syncNow());
		assert.ok(fake.documents.get(owner.id).doc.binders.find((item) => item.id === binder.id).deleted_at, 'the server holds the delete');
		await tablet.page.evaluate(async () => (await import('/pokemon-card-tracker/js/sync.js')).syncNow());

		const end = Date.now() + 10000;

		while (await tabletCover() && Date.now() < end) {
			await tablet.page.waitForTimeout(100);
		}

		assert.equal(await tabletCover(), false, 'the tablet\'s copy is gone');
		assert.ok(fake.objects.has(image.path), 'the bucket keeps it for the grace period');
		assert.deepEqual([...phone.errors, ...tablet.errors], []);
		await phone.context.close();
		await tablet.context.close();
	});
});
