// Unit tests for a binder's History (js/binder-history.js; Eric, 2026-12-09):
// an automatic binder's copies by created_at with their pocket and main or
// another version, a hand-made binder's slots by placed_at, grouping by
// day, and the copies with no date. Plain Node; invented data only.
//
// Run: node --test tests/binder-history.test.mjs

import assert from 'node:assert/strict';
import {describe, test} from 'node:test';

// js/dom.js reaches window when it loads.
globalThis.window = globalThis.window || globalThis;
globalThis.addEventListener = globalThis.addEventListener || (() => {});

const {binderHistory, dayHeading, dayOf, groupByDay, historyRoute, historyRows} = await import('../js/binder-history.js');

const ZONE = 'America/Recife';
const at = (day, hour, minute = 0) => `2026-12-${String(day).padStart(2, '0')}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00.000Z`;
const copy = (id, cardId, fields = {}) => ({card_id: cardId, catalog: 'international', created_at: at(1, 12), deleted_at: null, id, language: 'en', updated_at: at(1, 12), ...fields});
// A checklist's binder, 3 x 3: Bulbasaur to Pikachu in pockets 1 to 25.
const keys = Array.from({length: 30}, (_, i) => `dex:${i + 1}`);
const kanto = (shown = {}) => ({cols: 3, created_at: at(1, 0), id: 'kanto', name: 'Kanto', page_count: 4, rows: 3, rule: {order: 'dex', source: {id: 'list-k', kind: 'checklist'}}, snapshot: {keys, shown}, updated_at: at(1, 0)});
const goals = [{id: 'list-k', kind: 'region', target: 'kanto'}];
const dex = {'a-001': [1], 'a-004': [4], 'b-004': [4], 'c-004': [4], 'a-025': [25], 'a-150': [150]};
const cardOf = (entry) => ({dexIds: dex[entry.card_id] || []});
const mini = (rows) => rows.map((row) => [row.entryId, row.page, row.position, row.main]);

describe('an automatic binder', () => {
	test('every live copy, with its page and pocket, from the stored layout', () => {
		const doc = {binders: [kanto({'dex:1': 'bulb', 'dex:25': 'pika'})], cards: [copy('bulb', 'a-001', {created_at: at(2, 15)}), copy('pika', 'a-025', {created_at: at(9, 13)}), copy('mew', 'a-150')], goals};
		const {laidOut, rows} = historyRows(doc.binders[0], doc, {cardOf});

		assert.equal(laidOut, true);
		assert.deepEqual(mini(rows).sort(), [['bulb', 1, 1, true], ['pika', 3, 7, true]].sort(), 'Mewtwo has no pocket in this binder, so it is not a row');
		assert.deepEqual(rows.map((row) => [row.entryId, row.pocket, row.at]).sort(), [['bulb', 1, at(2, 15)], ['pika', 25, at(9, 13)]].sort());
	});

	test('a pocket shows one copy; the others that fit are other versions, whichever order they came in', () => {
		const doc = {
			binder_picks: [{binder_id: 'kanto', entry_id: 'old', id: 'kanto|dex:4', key: 'dex:4'}],
			binders: [kanto({'dex:4': 'old'})],
			cards: [copy('old', 'a-004', {created_at: at(1, 9)}), copy('newer', 'b-004', {created_at: at(5, 9)}), copy('newest', 'c-004', {created_at: at(8, 9)})],
			goals,
		};
		const {rows} = historyRows(doc.binders[0], doc, {cardOf});
		const byId = Object.fromEntries(rows.map((row) => [row.entryId, row]));

		assert.equal(byId.old.main, true);
		assert.equal(byId.newer.main, false);
		assert.equal(byId.newest.main, false);
		assert.deepEqual([byId.old, byId.newer, byId.newest].map((row) => [row.page, row.position]), [[1, 4], [1, 4], [1, 4]], 'all three are in the one pocket');
	});

	test('a pocket that shows nothing makes the first copy that fits its main card, and a deleted copy is not a row', () => {
		const doc = {binders: [kanto()], cards: [copy('a', 'a-025'), copy('b', 'a-025'), copy('gone', 'a-025', {deleted_at: at(3, 0)})], goals};
		const {rows} = historyRows(doc.binders[0], doc, {cardOf});

		assert.deepEqual(mini(rows), [['a', 3, 7, true], ['b', 3, 7, false]]);

		const sold = {binders: [kanto({'dex:25': 'gone'})], cards: [copy('gone', 'a-025', {deleted_at: at(3, 0)}), copy('b', 'a-025')], goals};

		assert.deepEqual(mini(historyRows(sold.binders[0], sold, {cardOf}).rows), [['b', 3, 7, true]], 'the copy a pocket showed was sold: the one left is its main card now');
	});

	test('groups by day, newest day first, newest copy first within a day, a tie by pocket', () => {
		const doc = {
			binders: [kanto({'dex:1': 'bulb', 'dex:4': 'char', 'dex:25': 'pika'})],
			cards: [
				copy('bulb', 'a-001', {created_at: at(2, 15)}),
				copy('char', 'a-004', {created_at: at(9, 13)}),
				copy('pika', 'a-025', {created_at: at(9, 17)}),
				copy('char2', 'b-004', {created_at: at(9, 13)}),
			],
			goals,
		};
		const history = binderHistory(doc.binders[0], doc, {cardOf, zone: ZONE});

		assert.equal(history.count, 4);
		assert.deepEqual(history.days.map((day) => [day.day, day.heading, day.rows.map((row) => row.entryId)]), [
			['2026-12-09', 'Wednesday, 9 December 2026', ['pika', 'char', 'char2']],
			['2026-12-02', 'Wednesday, 2 December 2026', ['bulb']],
		]);
	});

	test('a binder with no layout yet is not laid out, and has no rows', () => {
		const bare = {...kanto(), snapshot: undefined};
		const history = binderHistory(bare, {binders: [bare], cards: [copy('a', 'a-025')], goals}, {cardOf});

		assert.deepEqual(history, {count: 0, days: [], laidOut: false});
	});

	test('a copy with no created_at goes under Date not known, last, and is not dropped', () => {
		const doc = {binders: [kanto({'dex:1': 'bulb', 'dex:25': 'pika'})], cards: [copy('bulb', 'a-001', {created_at: undefined}), copy('pika', 'a-025', {created_at: at(9, 13)})], goals};
		const {days} = binderHistory(doc.binders[0], doc, {cardOf, zone: ZONE});

		assert.deepEqual(days.map((day) => [day.day, day.heading, day.rows.map((row) => row.entryId)]), [['2026-12-09', 'Wednesday, 9 December 2026', ['pika']], [null, null, ['bulb']]]);
	});
});

describe('a hand-made binder', () => {
	const hand = (slots) => ({cols: 3, id: 'hand', name: 'Hand', page_count: 3, rows: 3, slots});

	test('its cards by placed_at with their own pocket; placeholders, empty, cleared, and art slots are not rows', () => {
		const slots = [
			{entry_id: 'a', page: 1, placed_at: at(3, 10), position: 2},
			{entry_id: 'b', page: 2, placed_at: at(9, 10), position: 5},
			{page: 1, placed_at: at(9, 11), position: 1, want: {card_id: 'x', catalog: 'international'}},
			{empty: true, page: 1, placed_at: at(9, 11), position: 3},
			{cleared: true, page: 1, placed_at: at(9, 11), position: 4},
			{art: 'tile', page: 1, position: 5},
			{entry_id: 'gone', page: 1, placed_at: at(9, 12), position: 6},
		];
		const doc = {binders: [hand(slots)], cards: [copy('a', 'a-001'), copy('b', 'a-004'), copy('gone', 'a-025', {deleted_at: at(9, 13)})]};
		const {days} = binderHistory(doc.binders[0], doc, {zone: ZONE});

		assert.deepEqual(days.map((day) => [day.day, day.rows.map((row) => [row.entryId, row.page, row.position, row.pocket, row.main])]), [
			['2026-12-09', [['b', 2, 5, 14, true]]],
			['2026-12-03', [['a', 1, 2, 2, true]]],
		]);
	});

	test('a slot without placed_at goes under Date not known, and a card in two slots shows in both', () => {
		const doc = {binders: [hand([{entry_id: 'a', page: 1, position: 1}, {entry_id: 'b', page: 1, placed_at: 'nonsense', position: 2}, {entry_id: 'c', page: 3, placed_at: at(4, 3), position: 9}])], cards: [copy('a', 'a-001'), copy('b', 'a-004'), copy('c', 'a-025')]};
		const {days} = binderHistory(doc.binders[0], doc, {zone: ZONE});

		assert.deepEqual(days.map((day) => [day.day, day.rows.map((row) => row.entryId)]), [['2026-12-04', ['c']], [null, ['a', 'b']]]);
	});

	test('a slot outside the grid is not a row', () => {
		const doc = {binders: [hand([{entry_id: 'a', page: 4, placed_at: at(3, 10), position: 1}, {entry_id: 'b', page: 1, placed_at: at(3, 10), position: 10}])], cards: [copy('a', 'a-001'), copy('b', 'a-004')]};

		assert.equal(binderHistory(doc.binders[0], doc, {zone: ZONE}).count, 0);
	});
});

describe('days', () => {
	test('the day is the phone\'s calendar day, so a copy added at night in Recife is that evening\'s', () => {
		// 01:30 UTC on the 10th is 22:30 on the 9th in Recife (UTC-3).
		assert.equal(dayOf(at(10, 1, 30), {zone: ZONE}), '2026-12-09');
		assert.equal(dayOf(at(10, 1, 30), {zone: 'UTC'}), '2026-12-10');
		assert.equal(dayOf('', {zone: ZONE}), null);
		assert.equal(dayOf(undefined), null);
		assert.equal(dayOf('soon'), null);
	});

	test('the heading is the weekday, the day, the month, and the year, with a comma', () => {
		assert.equal(dayHeading('2026-12-09'), 'Wednesday, 9 December 2026');
		assert.equal(dayHeading('2026-01-01'), 'Thursday, 1 January 2026');
		assert.equal(dayHeading('2026-12-31'), 'Thursday, 31 December 2026');
		assert.equal(dayHeading('not a day'), null);
		assert.equal(dayHeading(null), null);
	});

	test('groupByDay keeps every row, and an empty list has no groups', () => {
		const rows = [{at: at(3, 1), pocket: 2}, {at: null, pocket: 1}, {at: at(3, 23), pocket: 5}, {at: at(4, 1), pocket: 3}];
		const groups = groupByDay(rows, {zone: 'UTC'});

		assert.deepEqual(groups.map((group) => [group.day, group.rows.length]), [['2026-12-04', 1], ['2026-12-03', 2], [null, 1]]);
		assert.deepEqual(groupByDay([]), []);
	});

	test('the route to a row opens the binder on its page and marks the pocket', () => {
		assert.equal(historyRoute('binders', 'k 1', {page: 3, position: 7}), 'binders/k%201/3?mark=7');
		assert.equal(historyRoute('family/u1/binders', 'k', {page: 1, position: 2}), 'family/u1/binders/k/1?mark=2');
	});
});
