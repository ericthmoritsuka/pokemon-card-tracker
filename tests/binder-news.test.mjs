// Unit tests for new copies in automatic binders (js/binder-add.js; Eric,
// 2026-12-05): the summary after a save (binderAdditions, additionsText),
// the "New in" dialog's list (binderNews), the card page's places
// (autoPlaces), the "N new" marks (binderNewCounts), and seen_at merging max-wins (js/merge.js). Plain Node;
// invented data only.
//
// Run: node --test tests/binder-news.test.mjs

import assert from 'node:assert/strict';
import {describe, test} from 'node:test';

// js/dom.js reaches window when it loads.
globalThis.window = globalThis.window || globalThis;
globalThis.addEventListener = globalThis.addEventListener || (() => {});

const {additionsText, autoPlaces, binderAdditions, binderNewCounts, binderNews} = await import('../js/binder-add.js');
const {mergeEntry, stampEntry} = await import('../js/merge.js');

const at = (minute) => `2026-12-05T10:${String(minute).padStart(2, '0')}:00.000Z`;
const copy = (id, cardId, fields = {}) => ({card_id: cardId, catalog: 'international', created_at: at(0), deleted_at: null, id, language: 'en', updated_at: at(0), ...fields});
// Kanto from a checklist, 3 x 3: Bulbasaur to Pikachu, pocket 25 on page 3.
const kantoKeys = Array.from({length: 30}, (_, i) => `dex:${i + 1}`);
const kanto = {cols: 3, created_at: at(0), id: 'kanto', name: 'Kanto', page_count: 4, rows: 3, rule: {order: 'dex', source: {id: 'list-k', kind: 'checklist'}}, snapshot: {keys: kantoKeys, shown: {'dex:4': 'old-char'}}, updated_at: at(0)};
// A set goal: card pockets.
const favorites = {cols: 3, created_at: at(0), id: 'fav', name: 'Favorites', page_count: 1, rows: 3, rule: {order: 'set', source: {id: 'goal-f', kind: 'goal'}}, snapshot: {keys: ['international|sv01-025', 'international|sv01-004'], shown: {}}, updated_at: at(0)};
const hand = {cols: 3, id: 'hand', name: 'Hand', page_count: 1, rows: 3, slots: []};
const goals = [{id: 'list-k', kind: 'region', target: 'kanto'}, {id: 'goal-f', kind: 'set', target: 'sv01'}];
const dex = {'sv01-025': [25], 'sv01-004': [4], 'base-004': [4], 'xy-150': [150]};
const cardOf = (entry) => ({dexIds: dex[entry.card_id] || []});

describe('the summary after a save', () => {
	test('groups the new copies by binder: main when the pocket shows nothing, another version when it shows a copy', () => {
		const doc = {binders: [kanto, favorites, hand], cards: [copy('old-char', 'base-004'), copy('pika', 'sv01-025'), copy('char', 'sv01-004'), copy('mew2', 'xy-150')], goals};
		const groups = binderAdditions(doc.binders, doc, ['pika', 'char', 'mew2'], {cardOf});

		assert.deepEqual(groups.map((group) => [group.name, group.items.map((item) => [item.entryId, item.key, item.main, item.page, item.position])]), [
			['Kanto', [['pika', 'dex:25', true, 3, 7], ['char', 'dex:4', false, 1, 4]]],
			['Favorites', [['pika', 'international|sv01-025', true, 1, 1], ['char', 'international|sv01-004', true, 1, 2]]],
		], 'Mewtwo has no pocket in either; the hand-made binder places nothing by itself');
		assert.equal(additionsText(groups), '2 went into binders: Kanto (2), Favorites (2).');
	});

	test('one copy in one binder names its pocket; two new copies for one empty pocket make one main card', () => {
		const doc = {binders: [kanto], cards: [copy('a', 'sv01-025'), copy('b', 'sv01-025')], goals};

		assert.equal(additionsText(binderAdditions(doc.binders, doc, ['a'], {cardOf})), 'In Kanto, page 3, pocket 7.');

		const both = binderAdditions(doc.binders, doc, ['a', 'b'], {cardOf});

		assert.deepEqual(both[0].items.map((item) => item.main), [true, false]);
		assert.equal(additionsText(binderAdditions({...doc, binders: [{...kanto, snapshot: {...kanto.snapshot, shown: {'dex:25': 'a'}}}]}.binders, doc, ['b'], {cardOf})), 'In Kanto, page 3, pocket 7 (another version).');
		assert.equal(additionsText([]), '');
	});

	test('a hand pick counts as the copy shown; a deleted copy shown does not', () => {
		const doc = {binder_picks: [{binder_id: 'kanto', entry_id: 'kept', id: 'kanto|dex:25', key: 'dex:25'}], binders: [kanto], cards: [copy('kept', 'sv01-025'), copy('new', 'sv01-025')], goals};

		assert.equal(binderAdditions(doc.binders, doc, ['new'], {cardOf})[0].items[0].main, false);

		const gone = {binders: [{...kanto, snapshot: {...kanto.snapshot, shown: {'dex:25': 'sold'}}}], cards: [copy('sold', 'sv01-025', {deleted_at: at(1)}), copy('new', 'sv01-025')], goals};

		assert.equal(binderAdditions(gone.binders, gone, ['new'], {cardOf})[0].items[0].main, true);
	});

	test('the list\'s languages, a language filter, and hand-picked collections keep a copy out', () => {
		const ptOnly = {binders: [kanto], cards: [copy('en', 'sv01-025')], goals: [{...goals[0], languages: ['pt']}]};

		assert.deepEqual(binderAdditions(ptOnly.binders, ptOnly, ['en'], {cardOf}), []);

		const filter = {cols: 3, id: 'ja', name: 'Japanese', rows: 3, rule: {order: 'set', source: {filter: {language: ['ja']}, kind: 'filter'}}, snapshot: {keys: ['international|sv01-025'], shown: {}}};
		const filtered = {binders: [filter], cards: [copy('en', 'sv01-025'), copy('ja', 'sv01-025', {language: 'ja'})]};

		assert.deepEqual(binderAdditions(filtered.binders, filtered, ['en', 'ja'], {cardOf})[0].items.map((item) => item.entryId), ['ja']);

		const picked = {cols: 3, id: 'pc', name: 'Picked', rows: 3, rule: {order: 'set', source: {id: 'col', kind: 'collection'}}, snapshot: {keys: ['international|sv01-025'], shown: {}}};
		const members = {binders: [picked], cards: [copy('in', 'sv01-025'), copy('out', 'sv01-025')], collections: [{entry_ids: {in: at(0)}, id: 'col'}]};

		assert.deepEqual(binderAdditions(members.binders, members, ['in', 'out'], {cardOf})[0].items.map((item) => item.entryId), ['in']);
	});

	test('a form goes to its own pocket, and to none while the binder has no pocket for it yet', () => {
		const forms = {...kanto, rule: {...kanto.rule, forms: true}, snapshot: {keys: ['dex:37', 'dex:37:alola'], shown: {}}};
		const doc = {binders: [forms], cards: [copy('vulpix', 'sm-037')], goals};

		assert.equal(binderAdditions(doc.binders, doc, ['vulpix'], {cardOf: () => ({dexIds: [37], form: 'alola'})})[0].items[0].key, 'dex:37:alola');

		const noPocket = {...doc, binders: [{...forms, snapshot: {keys: ['dex:37'], shown: {}}}]};

		assert.deepEqual(binderAdditions(noPocket.binders, noPocket, ['vulpix'], {cardOf: () => ({dexIds: [37], form: 'galar'})}), []);
	});

	test('thousands of copies and many binders stay quick: keys are looked up, not scanned per copy', () => {
		const keys = Array.from({length: 1025}, (_, i) => `dex:${i + 1}`);
		const binders = Array.from({length: 40}, (_, b) => ({...kanto, id: `b${b}`, name: `B${b}`, snapshot: {keys, shown: {}}}));
		const cards = Array.from({length: 5000}, (_, i) => copy(`c${i}`, `x-${i}`));
		const doc = {binders, cards, goals: [{...goals[0], id: 'list-k'}]};
		const started = performance.now();
		const groups = binderAdditions(binders, doc, cards.map((entry) => entry.id), {cardOf: (entry) => ({dexIds: [(Number(entry.card_id.slice(2)) % 1025) + 1]})});

		assert.equal(groups.length, 40);
		assert.ok(performance.now() - started < 3000, `took ${Math.round(performance.now() - started)} ms`);
	});
});

describe('new in a binder since it was last looked at', () => {
	const items = new Map([
		['dex:4', {copies: [copy('old-char', 'base-004'), copy('char', 'sv01-004', {created_at: at(5)})]}],
		['dex:25', {copies: [copy('pika', 'sv01-025', {created_at: at(5)})]}],
		['dex:26', {copies: [copy('raichu', 'sv01-026', {created_at: at(1)})]}],
	]);
	const shown = {'dex:25': 'pika', 'dex:26': 'raichu', 'dex:4': 'old-char'};
	const news = (seenAt) => binderNews(kanto, {copiesOf: (key) => (items.get(key) || {}).copies || [], keys: kantoKeys, seenAt, shownOf: (key) => shown[key] || null});

	test('copies created after seen_at: the ones shown are Main, the others Other versions, with their pockets', () => {
		const out = news(at(2));

		assert.deepEqual(out.main.map((row) => [row.entry.id, row.key, row.page, row.position]), [['pika', 'dex:25', 3, 7]]);
		assert.deepEqual(out.other.map((row) => [row.entry.id, row.key, row.page]), [['char', 'dex:4', 1]]);
	});

	test('nothing before a first look, and nothing once seen after them', () => {
		assert.deepEqual(news(null), {main: [], other: []});
		assert.deepEqual(news(at(6)), {main: [], other: []});
	});

	test('a copy that fits two pockets counts once, as Main where it is shown', () => {
		const twice = new Map([['dex:1', {copies: [copy('tag', 'sm-001', {created_at: at(5)})]}], ['dex:2', {copies: [copy('tag', 'sm-001', {created_at: at(5)})]}]]);
		const out = binderNews(kanto, {copiesOf: (key) => (twice.get(key) || {}).copies || [], keys: kantoKeys, seenAt: at(2), shownOf: (key) => (key === 'dex:2' ? 'tag' : null)});

		assert.deepEqual([out.main.map((row) => row.key), out.other.length], [['dex:2'], 0]);
	});
});

describe('the card page\'s automatic places', () => {
	test('the copy a pocket shows, and a copy that is another version there', () => {
		const doc = {binders: [{...kanto, snapshot: {...kanto.snapshot, shown: {'dex:25': 'a'}}}, hand], cards: [copy('a', 'sv01-025'), copy('b', 'sv01-025')], goals};
		const places = autoPlaces(doc.binders, doc, doc.cards, {cardOf});

		assert.deepEqual(places.get('a'), [{auto: true, binder_id: 'kanto', binder_name: 'Kanto', other: false, page: 3, position: 7}]);
		assert.deepEqual(places.get('b'), [{auto: true, binder_id: 'kanto', binder_name: 'Kanto', other: true, page: 3, position: 7}]);
	});

	test('a copy no pocket shows yet, in a pocket showing nothing, is not named', () => {
		const doc = {binders: [kanto], cards: [copy('a', 'sv01-025')], goals};

		assert.equal(autoPlaces(doc.binders, doc, doc.cards, {cardOf}).size, 0);
	});
});

describe('seen_at merges max-wins', () => {
	const base = {...kanto, field_stamps: {at: at(0), since: at(0)}, seen_at: at(1)};

	test('the later seen_at stands whichever version is newer', () => {
		const phone = stampEntry(base, {...base, seen_at: at(9), updated_at: at(3)});
		const laptop = stampEntry(base, {...base, name: 'Kanto 151', seen_at: at(4), updated_at: at(5)});
		const merged = mergeEntry(phone, laptop);

		assert.equal(merged.seen_at, at(9));
		assert.equal(merged.name, 'Kanto 151');
		assert.equal(mergeEntry(laptop, phone).seen_at, at(9), 'the same either way round');
	});

	test('a version an older app wrote without the field keeps the other\'s', () => {
		const older = {...kanto, name: 'Renamed', updated_at: at(8)};
		const merged = mergeEntry(older, base);

		assert.equal(merged.seen_at, at(1));
		assert.equal(merged.name, 'Renamed');
	});
});

describe('the "N new" marks', () => {
	test('count the copies created after seen_at that fall into a pocket, Main or Other versions, once each', () => {
		const seen = {seen_at: at(5)};
		const doc = {
			binders: [{...kanto, ...seen}, {...favorites, ...seen}, {...favorites, id: 'never', seen_at: undefined}, hand],
			cards: [copy('old-char', 'base-004'), copy('old-pika', 'sv01-025', {created_at: at(4)}), copy('pika', 'sv01-025', {created_at: at(6)}), copy('char', 'sv01-004', {created_at: at(7)}), copy('mew2', 'xy-150', {created_at: at(8)}), copy('gone', 'sv01-025', {created_at: at(9), deleted_at: at(9)})],
			goals,
		};

		assert.deepEqual([...binderNewCounts(doc.binders, doc, {cardOf})], [['kanto', 2], ['fav', 2]], 'Mewtwo has no pocket, a deleted copy and one older than seen_at do not count, a binder never seen counts none');
	});

	test('a binder seen after the copies counts none', () => {
		const doc = {binders: [{...kanto, seen_at: at(30)}], cards: [copy('pika', 'sv01-025', {created_at: at(6)})], goals};

		assert.equal(binderNewCounts(doc.binders, doc, {cardOf}).size, 0);
	});
});
