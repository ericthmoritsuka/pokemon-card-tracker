// Unit tests for a binder made from several lists (Eric, 2026-11-24, r4):
// rule.sources is stored only with two or more lists and always starts with
// rule.source, bad entries are refused, the lists lay out one after another
// with a shared Pokémon or card in each, copies fill the earlier pocket
// first, Add to binder treats the binder as a list binder when any list is
// a checklist, and the rule merges as one field. Plain Node; invented data.
//
// Run: node --test tests/binder-multi-source.test.mjs

import assert from 'node:assert/strict';
import {describe, test} from 'node:test';

// js/dom.js reaches window when it loads.
globalThis.window = globalThis.window || globalThis;
globalThis.addEventListener = globalThis.addEventListener || (() => {});

const {
	MAX_SOURCES,
	baseKey,
	checkBinderRule,
	cleanBinderRule,
	isGenerated,
	joinListItems,
	ordersForKinds,
	parseKey,
	planRefresh,
	pocketKey,
	ruleKey,
	sortRuleItems,
	sourcesOf,
} = await import('../js/binder-rules.js');
const {copyClaims} = await import('../js/binders.js');
const {hasChecklist, listLanguagesOf, listTarget} = await import('../js/binder-add.js');
const {sourceText} = await import('../js/binder-sources.js');
const {mergeEntries, stampEntry} = await import('../js/merge.js');

const at = (minute) => `2026-11-24T10:${String(minute).padStart(2, '0')}:00.000Z`;
const copy = (id, cardId, fields = {}) => ({card_id: cardId, catalog: 'international', created_at: at(0), deleted_at: null, id, language: 'pt', updated_at: at(0), ...fields});

const kanto = {id: 'list-kanto', kind: 'checklist'};
const johto = {id: 'list-johto', kind: 'checklist'};
const thirty = {id: 'goal-30', kind: 'goal'};
const fire = {filter: {type: ['Fire']}, kind: 'filter'};

const pokemon = (dex, copies = []) => ({copies, dex, dexIds: [dex], key: `dex:${dex}`, kind: 'pokemon', name: `Mon ${dex}`});

describe('the rule of several lists', () => {
	test('sources is kept only with two or more lists, and source is always its first', () => {
		const two = cleanBinderRule({order: 'dex', source: kanto, sources: [kanto, johto]});

		assert.deepEqual(two, {order: 'dex', source: kanto, sources: [kanto, johto]});
		assert.deepEqual(two.source, two.sources[0]);
		assert.deepEqual(cleanBinderRule({order: 'dex', source: kanto, sources: [kanto]}), {order: 'dex', source: kanto}, 'one list: no sources');
		assert.deepEqual(cleanBinderRule({order: 'dex', source: kanto, sources: []}), {order: 'dex', source: kanto});
		assert.deepEqual(cleanBinderRule({order: 'dex', source: kanto, sources: 'list-johto'}), {order: 'dex', source: kanto}, 'not a list');
		// A sources that does not start with source was not written with it:
		// source alone stands, so an older app's one-list rule always reads.
		assert.deepEqual(cleanBinderRule({order: 'dex', source: johto, sources: [kanto, johto]}), {order: 'dex', source: johto});
		assert.deepEqual(sourcesOf({order: 'dex', source: kanto, sources: [kanto, johto, thirty]}), [kanto, johto, thirty]);
		assert.deepEqual(sourcesOf({order: 'dex', source: kanto}), [kanto]);
		assert.deepEqual(sourcesOf(null), []);
	});

	test('bad entries are refused: dropped from a stored rule, and the form says which', () => {
		const stored = cleanBinderRule({order: 'dex', source: kanto, sources: [kanto, {kind: 'checklist'}, {id: 'x', kind: 'shoebox'}, null, johto, {filter: {}, kind: 'filter'}, {...johto}]});

		assert.deepEqual(stored.sources, [kanto, johto], 'no id, an unknown kind, null, an empty filter, and a list twice are dropped');
		// With only one good list left, the rule is a one-list rule.
		assert.deepEqual(cleanBinderRule({order: 'dex', source: kanto, sources: [kanto, {kind: 'goal'}]}), {order: 'dex', source: kanto});
		assert.throws(() => checkBinderRule({order: 'dex', source: kanto, sources: [kanto, {id: '', kind: 'checklist'}]}), /Choose a list for each row/);
		assert.throws(() => checkBinderRule({order: 'dex', source: kanto, sources: [kanto, kanto]}), /twice/);

		const many = Array.from({length: MAX_SOURCES + 2}, (_, i) => ({id: `list-${i}`, kind: 'checklist'}));

		assert.equal(MAX_SOURCES, 10);
		assert.throws(() => checkBinderRule({order: 'dex', source: many[0], sources: many}), /up to 10 lists/);
		assert.equal(cleanBinderRule({order: 'dex', source: many[0], sources: many}).sources.length, MAX_SOURCES, 'a stored rule keeps the first ten');
		assert.deepEqual(checkBinderRule({order: 'dex', source: kanto, sources: [kanto, thirty]}), {order: 'dex', source: kanto, sources: [kanto, thirty]});
	});

	test('the order suits every list: a checklist among them allows Pokédex number and name only', () => {
		assert.deepEqual(ordersForKinds(['goal', 'checklist']).map((order) => order.value), ['dex', 'name']);
		assert.deepEqual(ordersForKinds(['goal', 'collection']).map((order) => order.value), ['dex', 'set', 'name', 'release']);
		assert.equal(cleanBinderRule({order: 'set', source: thirty, sources: [thirty, kanto]}).order, 'dex');
		assert.equal(cleanBinderRule({order: 'set', source: thirty, sources: [thirty, {id: 'col-1', kind: 'collection'}]}).order, 'set');
	});

	test('the rule key names every list in order; a one-list rule keeps its key', () => {
		assert.equal(ruleKey({order: 'dex', source: kanto}), 'checklist:list-kanto|dex');
		assert.equal(ruleKey({order: 'dex', source: kanto, sources: [kanto, johto]}), 'checklist:list-kanto + checklist:list-johto|dex');
		assert.notEqual(ruleKey({order: 'dex', source: kanto, sources: [kanto, johto]}), ruleKey({order: 'dex', source: johto, sources: [johto, kanto]}));
		assert.equal(ruleKey({order: 'dex', source: fire, sources: [fire, kanto]}), 'filter:type=Fire + checklist:list-kanto|dex', 'a filter first, then a list');
		assert.equal(isGenerated({rule: {order: 'dex', source: kanto, sources: [kanto, johto]}}), true);
	});

	test('the binder\'s line names every list joined with " + "', () => {
		const doc = {collections: [], goals: [
			{created_at: at(0), deleted_at: null, dex_list: [1], id: 'list-kanto', kind: 'custom_pokemon', name: 'Kanto', updated_at: at(0)},
			{created_at: at(0), deleted_at: null, dex_list: [152], id: 'list-johto', kind: 'custom_pokemon', name: 'Johto', updated_at: at(0)},
		]};

		assert.equal(sourceText({order: 'dex', source: kanto, sources: [kanto, johto]}, doc), 'Kanto (checklist) + Johto (checklist)');
		assert.equal(sourceText({order: 'dex', source: kanto, sources: [kanto, thirty]}, doc), 'Kanto (checklist) + A deleted goal');
		assert.equal(sourceText({order: 'dex', source: kanto}, doc), 'Kanto (checklist)');
	});
});

describe('the layout of several lists', () => {
	test('list A then list B, each in the rule\'s order, B starting in the pocket after A\'s last; a Pokémon in both has a pocket in each', () => {
		const listA = sortRuleItems([pokemon(7), pokemon(1), pokemon(4)], 'dex');
		const listB = sortRuleItems([pokemon(152), pokemon(4), pokemon(155)], 'dex');
		const items = joinListItems([listA, listB]);

		assert.deepEqual(items.map((item) => item.key), ['dex:1', 'dex:4', 'dex:7', 'dex:4~2', 'dex:152', 'dex:155']);
		assert.deepEqual(items.map((item) => item.list), [0, 0, 0, 1, 1, 1]);
		assert.equal(pocketKey('dex:4', 1), 'dex:4');
		assert.equal(baseKey('dex:4~2'), 'dex:4');
		assert.deepEqual(parseKey('dex:4~2'), {dex: 4, kind: 'pokemon'});
		assert.deepEqual(parseKey('international|sv01-004~3'), {cardId: 'sv01-004', catalog: 'international', kind: 'card'});
		assert.equal(baseKey('international|sv01-004'), 'international|sv01-004');

		// Three lists sharing one Pokémon: one pocket in each.
		assert.deepEqual(joinListItems([[pokemon(4)], [pokemon(4)], [pokemon(4)]]).map((item) => item.key), ['dex:4', 'dex:4~2', 'dex:4~3']);
	});

	test('copies of a shared Pokémon fill the earlier pocket first: two copies fill both, one copy leaves the later pocket its placeholder', () => {
		const best = copy('best', 'sv01-004', {price_manual: {avg: 50, currency: 'BRL', date: '2026-11-20'}});
		const plain = copy('plain', 'base1-004');
		const rankOf = (entry) => ({value: entry.id === 'best' ? 50 : null});
		const binder = {cols: 2, created_at: at(0), id: 'multi', page_count: 1, rows: 2, rule: {order: 'dex', source: kanto, sources: [kanto, johto]}, snapshot: {}};
		const both = planRefresh(binder, joinListItems([[pokemon(1), pokemon(4, [best, plain])], [pokemon(4, [best, plain]), pokemon(152)]]), {at: at(5), rankOf});

		assert.deepEqual(both.snapshot.keys, ['dex:1', 'dex:4', 'dex:4~2', 'dex:152']);
		assert.deepEqual(both.snapshot.shown, {'dex:4': 'best', 'dex:4~2': 'plain'}, 'the earlier pocket takes the best copy');
		assert.equal(both.snapshot.rule_key, 'checklist:list-kanto + checklist:list-johto|dex');
		assert.equal(both.page_count, 1);

		const one = planRefresh(binder, joinListItems([[pokemon(1), pokemon(4, [best])], [pokemon(4, [best]), pokemon(152)]]), {at: at(5), rankOf});

		assert.deepEqual(one.snapshot.shown, {'dex:4': 'best'}, 'the later pocket shows its placeholder');
	});

	test('the claims agree: the earlier pocket keeps the stored copy, the later takes another copy of that print, else none', () => {
		const cards = [copy('c4a', 'sv01-004', {created_at: at(1)}), copy('c4b', 'sv01-004', {created_at: at(2)})];
		const binder = (shown) => ({cols: 2, created_at: at(0), deleted_at: null, id: 'multi', name: 'Kanto + Johto', page_count: 1, rows: 2, rule: {order: 'dex', source: kanto, sources: [kanto, johto]}, slots: [], snapshot: {keys: ['dex:4', 'dex:152', 'dex:4~2'], rule_key: 'checklist:list-kanto + checklist:list-johto|dex', shown}, updated_at: at(0)});
		// Both pockets stored c4a (two refreshes apart): one copy, one pocket.
		const claims = copyClaims({binder_picks: [], binders: [binder({'dex:4': 'c4a', 'dex:4~2': 'c4a'})], cards});

		assert.deepEqual(claims.map((claim) => [claim.key, claim.entryId]), [['dex:4', 'c4a'], ['dex:4~2', 'c4b']]);

		const alone = copyClaims({binder_picks: [], binders: [binder({'dex:4': 'c4a', 'dex:4~2': 'c4a'})], cards: [cards[0]]});

		assert.deepEqual(alone.map((claim) => [claim.key, claim.entryId]), [['dex:4', 'c4a']]);
	});
});

describe('Add to binder on a binder of several lists', () => {
	// A set goal first, then a checklist: a list binder for Add to binder,
	// with extra cards still after the last list.
	const binder = {cols: 2, id: 'multi', name: '30 + Johto', rows: 2, rule: {order: 'dex', source: thirty, sources: [thirty, johto]}, snapshot: {keys: ['international|cel25-001', 'dex:152', 'dex:155', 'dex:155~2', 'dex:158'], shown: {}}};

	test('any checklist among the lists makes it a list binder; a card goes to the first pocket of its Pokémon, else after the last list', () => {
		assert.equal(hasChecklist(binder), true);
		assert.equal(hasChecklist({rule: {order: 'dex', source: thirty}}), false);
		assert.deepEqual(listTarget(binder, {catalog: 'international', cardId: 'neo1-155', dexIds: [155]}), {key: 'dex:155', kind: 'pick', page: 1});
		assert.deepEqual(listTarget(binder, {catalog: 'international', cardId: 'sv01-025', dexIds: [25]}), {key: 'international|sv01-025', kind: 'add', page: 2}, 'after the five pockets: pocket 6, page 2');
		// A pocket keyed for its second list still matches its Pokémon.
		const later = {...binder, snapshot: {keys: ['international|cel25-001', 'dex:155~2'], shown: {}}};

		assert.deepEqual(listTarget(later, {catalog: 'international', cardId: 'neo1-155', dexIds: [155]}), {key: 'dex:155~2', kind: 'pick', page: 1});
	});

	test('the languages counted are every language a checklist names, or any when one names none', () => {
		const list = (id, languages) => ({created_at: at(0), deleted_at: null, dex_list: [155], id, kind: 'custom_pokemon', name: id, updated_at: at(0), ...(languages ? {languages} : {})});
		const rule = {order: 'dex', source: kanto, sources: [kanto, johto]};

		assert.deepEqual(listLanguagesOf({rule}, {goals: [list('list-kanto', ['pt']), list('list-johto', ['en'])]}).sort(), ['en', 'pt']);
		assert.equal(listLanguagesOf({rule}, {goals: [list('list-kanto', ['pt']), list('list-johto', null)]}), null);
		assert.equal(listLanguagesOf({rule: {order: 'dex', source: thirty}}, {goals: []}), null);
	});
});

describe('sync', () => {
	test('the rule merges as one field: two phones\' lists never mix', () => {
		const base = {cols: 3, created_at: at(0), deleted_at: null, id: 'g1', name: 'Binder', page_count: 1, rows: 3, rule: {order: 'dex', source: kanto}, slots: [], snapshot: {at: at(0), keys: [], rule_key: 'checklist:list-kanto|dex', shown: {}}, updated_at: at(0)};
		const phone = stampEntry(base, {...base, rule: {order: 'dex', source: kanto, sources: [kanto, johto]}, updated_at: at(5)});
		const laptop = stampEntry(base, {...base, rule: {order: 'name', source: thirty, sources: [thirty, kanto]}, updated_at: at(6)});
		const [merged] = mergeEntries([phone], [laptop]);
		const [other] = mergeEntries([laptop], [phone]);

		assert.deepEqual(merged.rule, laptop.rule, 'the later rule stands whole');
		assert.deepEqual(other.rule, laptop.rule, 'whichever side merges');

		// A rename on one phone and a second list on the other both stay.
		const renamed = stampEntry(base, {...base, name: 'Renamed', updated_at: at(7)});
		const [both] = mergeEntries([phone], [renamed]);

		assert.equal(both.name, 'Renamed');
		assert.deepEqual(both.rule, phone.rule);
	});

	test('an app that knows only rule.source reads a valid one-list rule from a binder of several lists', () => {
		const rule = cleanBinderRule({order: 'dex', source: kanto, sources: [kanto, johto]});
		// What an older cleanBinderRule keeps: source and order.
		const older = {order: rule.order, source: rule.source};

		assert.deepEqual(cleanBinderRule(older), {order: 'dex', source: kanto});
		assert.equal(ruleKey(older), 'checklist:list-kanto|dex');
	});
});
