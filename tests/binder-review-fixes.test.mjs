// Unit tests for five binder findings of the v149 review: a hand pick whose
// copy does not fit its pocket, a filter's list read without card details,
// name order by a fixed name, swaps that respect copies in other binders,
// and a time limit on the details a filter waits for. Plain Node over an
// in-memory IndexedDB; invented data only; nothing reaches a server.
//
// Run: node --test tests/binder-review-fixes.test.mjs

import assert from 'node:assert/strict';
import {describe, test} from 'node:test';

import {fakeIndexedDb} from './fake-indexeddb.mjs';

globalThis.window = globalThis.window || globalThis;
globalThis.addEventListener = globalThis.addEventListener || (() => {});
globalThis.indexedDB = fakeIndexedDb();
globalThis.BroadcastChannel = undefined;
globalThis.localStorage = globalThis.localStorage || (() => {
	const box = new Map();

	return {getItem: (key) => (box.has(key) ? box.get(key) : null), removeItem: (key) => box.delete(key), setItem: (key, value) => box.set(key, String(value))};
})();
globalThis.fetch = async (url) => {
	throw new Error(`No requests in this test (${url}).`);
};

const {listTarget, planListAdds, handMembersOf, targetText} = await import('../js/binder-add.js');
const {planRefresh, picksThatFit, sortRuleItems, layoutWaits} = await import('../js/binder-rules.js');
const {copyClaims, placements, swapPockets, closePocket} = await import('../js/binders.js');
const {cardItem, loadRuleItems} = await import('../js/binder-sources.js');

const at = (minute) => `2026-12-05T10:${String(minute).padStart(2, '0')}:00.000Z`;
const copy = (id, cardId, fields = {}) => ({card_id: cardId, catalog: 'international', created_at: at(0), deleted_at: null, id, language: 'en', updated_at: at(0), ...fields});
const pick = (binderId, key, entryId) => ({binder_id: binderId, created_at: at(1), deleted_at: null, entry_id: entryId, id: `${binderId}|${key}`, key, updated_at: at(1)});

describe('a hand pick whose copy does not fit its pocket (finding 1)', () => {
	// Kanto from a checklist, one pocket per form: a plain Vulpix v1 and an
	// Alolan Vulpix a1.
	const rule = {forms: true, order: 'dex', source: {id: 'kanto', kind: 'checklist'}};
	const kanto = (snapshot) => ({cols: 3, created_at: at(0), id: 'kanto', name: 'Kanto', page_count: 1, rows: 3, rule, snapshot});
	const v1 = copy('v1', 'base1-68');
	const a1 = copy('a1', 'sm1-11');
	const items = [
		{copies: [v1], dex: 37, dexIds: [37], form: null, formRank: 0, key: 'dex:37', kind: 'pokemon', name: 'Vulpix'},
		{copies: [a1], dex: 37, dexIds: [37], form: 'alola', formRank: 1, key: 'dex:37:alola', kind: 'pokemon', name: 'Alolan Vulpix'},
	];

	test('(i) Add to binder targets the form\'s own key even before that pocket exists', () => {
		const binder = kanto({keys: ['dex:37'], shown: {'dex:37': 'v1'}});

		assert.deepEqual(listTarget(binder, {catalog: 'international', cardId: 'sm1-11', dexIds: [37], form: 'alola'}), {key: 'dex:37:alola', kind: 'pick', page: 1});
		assert.deepEqual(listTarget({...binder, rule: {...rule, forms: false}}, {catalog: 'international', cardId: 'sm1-11', dexIds: [37], form: 'alola'}), {key: 'dex:37', kind: 'pick', page: 1}, 'without forms, the Pokémon\'s pocket');
	});

	test('(a)(b) a pick on dex:37 of the Alolan copy moves to dex:37:alola, which shows it, and claims nothing in dex:37', () => {
		const binder = kanto({keys: ['dex:37'], rule_key: 'old', shown: {'dex:37': 'v1'}});
		// The claims as copyClaims gives them before the refresh: the stale pick.
		const claims = [{age: at(0), binderId: 'kanto', entryId: 'a1', index: 0, key: 'dex:37', rank: 1}];
		const plan = planRefresh(binder, items, {at: at(5), claims, picks: new Map([['dex:37', 'a1']]), rankOf: () => ({})});

		assert.equal(plan.snapshot.shown['dex:37:alola'], 'a1', 'the Alolan pocket holds its copy, not a placeholder');
		assert.equal(plan.snapshot.shown['dex:37'], 'v1');
		assert.deepEqual(plan.movedPicks, [{entryId: 'a1', from: 'dex:37', to: 'dex:37:alola'}]);
		assert.deepEqual(picksThatFit(items, new Map([['dex:37', 'a1']]), {partial: true}).moved, [], 'a part read moves nothing');
	});

	test('(iii) copyClaims drops a pick whose copy a form pocket told apart', () => {
		const other = {cols: 3, created_at: at(3), id: 'fav', name: 'Fire', page_count: 1, rows: 3, rule: {order: 'dex', source: {id: 'fire', kind: 'checklist'}}, snapshot: {keys: ['dex:37'], rule_key: 'x', shown: {}}};
		const binder = kanto({keys: ['dex:37', 'dex:37:alola'], rule_key: 'x', shown: {'dex:37': 'v1', 'dex:37:alola': 'a1'}});
		const claims = copyClaims({binder_picks: [pick('kanto', 'dex:37', 'a1')], binders: [binder, other], cards: [v1, a1]});

		assert.ok(!claims.some((claim) => claim.rank === 1), `no pick claim: ${JSON.stringify(claims)}`);
		assert.deepEqual(claims.filter((claim) => claim.binderId === 'kanto').map((claim) => [claim.key, claim.entryId]).sort(), [['dex:37', 'v1'], ['dex:37:alola', 'a1']]);
	});

	test('(c) a copy not in a hand-picked collection is not saved as a pick, and says so', () => {
		const collection = {created_at: at(0), entry_ids: {m1: at(0)}, id: 'col', kind: 'hand', name: 'Mine'};
		const binder = {cols: 3, id: 'cb', name: 'Mine', rows: 3, rule: {order: 'set', source: {id: 'col', kind: 'collection'}}, snapshot: {keys: ['international|sv01-001'], shown: {'international|sv01-001': 'm1'}}};
		const doc = {binders: [binder], cards: [copy('m1', 'sv01-001'), copy('x1', 'sv01-001')], collections: [collection], goals: []};
		const members = handMembersOf(binder, doc);

		assert.deepEqual([...members], ['m1']);

		const outsider = planListAdds(binder, [copy('x1', 'sv01-001')], {members});

		assert.deepEqual(outsider.picks, []);
		assert.deepEqual(outsider.outside, ['x1']);
		assert.match(targetText(outsider.targets[0]), /not in the collection/);
		assert.deepEqual(planListAdds(binder, [copy('x1', 'sv01-001', {created_at: at(9)}), copy('m1', 'sv01-001')], {members}).picks, [{entryId: 'm1', key: 'international|sv01-001'}], 'a member copy goes first');
	});
});

describe('a filter read without card details (findings 2 and 5)', () => {
	const rule = {order: 'set', source: {filter: {type: ['Fire']}, kind: 'filter'}};
	const doc = {binders: [], cards: [copy('c1', 'zz9-1')], collections: [], goals: []};

	test('a failed read marks the list incomplete, so the stored pages stay; a failed set is not asked again at once', async () => {
		let asked = 0;

		Object.defineProperty(globalThis.navigator, 'onLine', {configurable: true, value: true});
		globalThis.fetch = async () => {
			asked++;

			return {json: async () => ({}), ok: false, status: 500};
		};

		try {
			const loaded = await loadRuleItems(rule, doc, {index: new Map()});

			assert.equal(loaded.incomplete, true);
			assert.deepEqual(loaded.gaps.map((gap) => gap.kind), ['details']);
			assert.equal(layoutWaits({rule, snapshot: {keys: ['international|zz9-1'], rule_key: 'x'}}, loaded), true, 'nothing is saved');

			const before = asked;
			const again = await loadRuleItems(rule, doc, {index: new Map()});

			assert.equal(asked, before, 'the failed set waits out its retry');
			assert.equal(again.incomplete, true);
		}
		finally {
			globalThis.fetch = async (url) => {
				throw new Error(`No requests in this test (${url}).`);
			};
		}
	});

	test('a read that hangs gives up after the wait limit', async () => {
		globalThis.fetch = () => new Promise(() => {});

		try {
			const started = Date.now();
			const doc2 = {...doc, cards: [copy('c2', 'zz8-1')]};
			const loaded = await loadRuleItems(rule, doc2, {dexWaitMs: 50, index: new Map()});

			assert.ok(Date.now() - started < 5000, 'did not wait on the read');
			assert.equal(loaded.incomplete, true);
		}
		finally {
			globalThis.fetch = async (url) => {
				throw new Error(`No requests in this test (${url}).`);
			};
		}
	});
});

describe.skip('name order by a fixed name (finding 3, held for Eric: would re-sort Portuguese-viewed binders by English names)', () => {
	test('the same order whatever the viewing language', () => {
		const record = (id, en, pt) => ({catalog: 'international', localizations: {en: {name: en}, pt: {name: pt}}});
		const index = new Map([
			['international|a-1', record('a-1', 'Zubat', 'Abra')],
			['international|a-2', record('a-2', 'Mew', 'Mew')],
		]);
		const order = () => sortRuleItems([cardItem('international|a-1', index, {copies: [copy('x', 'a-1')]}), cardItem('international|a-2', index, {copies: [copy('y', 'a-2')]})], 'name').map((item) => item.key);

		localStorage.setItem('cardTracker.viewingLanguage', 'pt');
		const pt = order();

		localStorage.setItem('cardTracker.viewingLanguage', 'en');
		const en = order();

		assert.deepEqual(pt, en);
		assert.deepEqual(en, ['international|a-2', 'international|a-1'], 'by the English (base) name');
	});
});

describe('moves in a hand-made binder respect copies in other binders (finding 4)', () => {
	const binderOf = (id, fields = {}) => ({cols: 3, created_at: at(0), deleted_at: null, id, layout: 1, name: id, page_count: 2, rows: 3, slots: [], staged: [], updated_at: at(0), ...fields});

	test('a leftover slot whose copy is in another binder counts as empty', () => {
		const binders = [
			binderOf('a', {slots: [{entry_id: 'c1', page: 1, placed_at: at(1), position: 1}, {entry_id: 'c2', page: 1, placed_at: at(1), position: 2}]}),
			binderOf('b', {slots: [{entry_id: 'c2', page: 1, placed_at: at(2), position: 1}]}),
		];
		const changed = swapPockets(binders, {at: at(3), binderId: 'a', from: {page: 1, position: 1}, to: {page: 1, position: 2}});
		const a = changed.find((binder) => binder.id === 'a');

		assert.ok(!changed.some((binder) => binder.id === 'b'), 'b keeps its copy');
		assert.deepEqual(a.slots.filter((slot) => slot.entry_id).map((slot) => [slot.entry_id, slot.position]), [['c1', 2]]);
		assert.ok(placements(binders).get('c2').binder.id === 'b');
		assert.doesNotThrow(() => closePocket(binders, {at: at(4), binderId: 'a', page: 1, position: 2}), 'the leftover pocket is empty, so it closes');
	});
});
