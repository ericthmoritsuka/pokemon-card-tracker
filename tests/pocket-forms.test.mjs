// Tests for one pocket per form in a checklist binder (js/forms.js, the
// rule's forms field in js/binder-rules.js, withFormPockets in
// js/binder-sources.js). Card names are TCGdex's real ones (checked
// 2026-12-04); the copies are invented.
//
// Run: node --test tests/pocket-forms.test.mjs

import assert from 'node:assert/strict';
import {describe, test} from 'node:test';

import {fakeIndexedDb} from './fake-indexeddb.mjs';

globalThis.window = globalThis.window || globalThis;
globalThis.addEventListener = globalThis.addEventListener || (() => {});
globalThis.indexedDB = fakeIndexedDb();
globalThis.BroadcastChannel = undefined;
globalThis.fetch = async () => {
	throw new Error('no network in this test');
};

const {cardForm, formName, pocketForms} = await import('../js/forms.js');
const {cleanBinderRule, dexKey, parseKey, planRefresh, ruleKey, sortRuleItems, withoutForms} = await import('../js/binder-rules.js');
const {copyForm, pokemonItem, storedFormDex, withFormPockets} = await import('../js/binder-sources.js');
const {cardKnownMissing, importApi} = await import('../js/catalog.js');

const AT = '2026-12-01T00:00:00.000Z';
const copy = (id, cardId, fields = {}) => ({card_id: cardId, catalog: 'international', created_at: AT, deleted_at: null, id, language: 'en', updated_at: AT, ...fields});
const indexOf = (records) => new Map(records.map(([cardId, names]) => [`international|${cardId}`, {localizations: Object.fromEntries(Object.entries(names).map(([lang, name]) => [lang, {name}]))}]));
const NAMES = [];

NAMES[37] = 'Vulpix';
NAMES[25] = 'Pikachu';
NAMES[668] = 'Pyroar';
NAMES[678] = 'Meowstic';

describe('a card\'s form', () => {
	test('Meowstic: TCGdex names both alike, so its artwork decides', () => {
		assert.equal(cardForm(['Meowstic'], {cardId: 'swsh12-082'}), 'female');
		assert.equal(cardForm(['Meowstic'], {cardId: 'swsh5-61'}), 'male');
		// Both drawn on one card: no form.
		assert.equal(cardForm(['Meowstic'], {cardId: 'g1-RC15'}), null);
	});

	test('Pyroar, by artwork too', () => {
		assert.equal(cardForm(['Pyroar'], {cardId: 'sm8-51'}), 'female');
		assert.equal(cardForm(['Pyroar'], {cardId: 'xy4-12'}), 'male');
		assert.equal(cardForm(['Mega Pyroar ex'], {cardId: 'me04-015'}), null);
	});

	test('the table is for the international catalog only', () => {
		assert.equal(cardForm(['ニャオニクス'], {cardId: 'swsh12-082', catalog: 'japan'}), null);
	});

	test('a ♀ or ♂ in the name', () => {
		assert.equal(cardForm(['Nidoran ♀']), 'female');
		assert.equal(cardForm(['Nidoran♂']), 'male');
	});

	test('regional forms, in the languages stored', () => {
		assert.equal(cardForm(['Alolan Vulpix']), 'alola');
		assert.equal(cardForm(['Vulpix de Alola V-ASTRO']), 'alola');
		assert.equal(cardForm(['Goupix d\'Alola']), 'alola');
		assert.equal(cardForm(['Alola-Vulpix']), 'alola');
		assert.equal(cardForm(['アローラ ロコン']), 'alola');
		assert.equal(cardForm(['Galarian Ponyta']), 'galar');
		assert.equal(cardForm(['Hisuian Growlithe']), 'hisui');
		assert.equal(cardForm(['Wooper de Paldea']), 'paldea');
	});

	test('a plain Pokémon, and names with no marker, have no form', () => {
		assert.equal(cardForm(['Pikachu']), null);
		assert.equal(cardForm(['Vulpix', 'Vulpix']), null);
		assert.equal(cardForm([]), null);
		assert.equal(cardForm(['Blaine\'s Vulpix']), null);
	});

	test('a copy\'s form reads every name the card index holds', () => {
		const index = indexOf([['sm12-29', {en: 'Alolan Vulpix', pt: 'Vulpix de Alola'}]]);

		assert.equal(copyForm(copy('a', 'sm12-29'), index), 'alola');
		assert.equal(copyForm(copy('b', 'xx-1', {name_local: 'Vulpix de Alola'}), new Map()), 'alola');
		assert.equal(copyForm(copy('c', 'base1-68'), new Map()), null);
	});

	test('which forms get a pocket of their own', () => {
		assert.deepEqual(pocketForms(37, [null, 'alola']), ['alola']);
		assert.deepEqual(pocketForms(37, ['alola', 'alola']), [], 'one form only: one pocket');
		assert.deepEqual(pocketForms(25, [null]), []);
		// Meowstic always has both, owned or not.
		assert.deepEqual(pocketForms(678, []), ['female']);
		assert.deepEqual(pocketForms(52, [null, 'galar', 'alola']), ['alola', 'galar']);
	});

	test('pocket names', () => {
		assert.equal(formName('Meowstic', null, {gendered: true}), 'Meowstic ♂');
		assert.equal(formName('Meowstic', 'female'), 'Meowstic ♀');
		assert.equal(formName('Vulpix', 'alola'), 'Alolan Vulpix');
		assert.equal(formName('Vulpix', null), 'Vulpix');
	});
});

describe('the rule\'s forms field', () => {
	const checklist = {id: 'list-1', kind: 'checklist'};

	test('kept only when on and with a checklist', () => {
		assert.deepEqual(cleanBinderRule({forms: true, order: 'dex', source: checklist}), {forms: true, order: 'dex', source: checklist});
		assert.deepEqual(cleanBinderRule({forms: false, order: 'dex', source: checklist}), {order: 'dex', source: checklist});
		assert.deepEqual(cleanBinderRule({forms: true, order: 'set', source: {id: 'c', kind: 'collection'}}), {order: 'set', source: {id: 'c', kind: 'collection'}});
	});

	test('the rule key says so, and an old rule\'s key is unchanged', () => {
		assert.equal(ruleKey({order: 'dex', source: checklist}), 'checklist:list-1|dex');
		assert.equal(ruleKey({forms: true, order: 'dex', source: checklist}), 'checklist:list-1|dex|forms');
		assert.equal(ruleKey(withoutForms({forms: true, order: 'dex', source: checklist})), 'checklist:list-1|dex');
	});

	test('a form\'s key', () => {
		assert.equal(dexKey(678, 'female'), 'dex:678:female');
		assert.deepEqual(parseKey('dex:678:female'), {dex: 678, form: 'female', kind: 'pokemon'});
		assert.deepEqual(parseKey('dex:678'), {dex: 678, kind: 'pokemon'});
		assert.deepEqual(parseKey('dex:678:female~2'), {dex: 678, form: 'female', kind: 'pokemon'});
	});
});

describe('pockets with the switch on and off', () => {
	const copies = {
		alolan: copy('v2', 'sm12-29'),
		female: copy('m2', 'swsh12-082'),
		male: copy('m1', 'swsh5-61'),
		pika: copy('p1', 'base1-58'),
		plainVulpix: copy('v1', 'base1-68'),
		unsure: copy('m3', 'g1-RC15'),
	};
	const index = indexOf([
		['sm12-29', {en: 'Alolan Vulpix'}],
		['swsh12-082', {en: 'Meowstic'}],
		['swsh5-61', {en: 'Meowstic'}],
		['g1-RC15', {en: 'Meowstic'}],
		['base1-58', {en: 'Pikachu'}],
		['base1-68', {en: 'Vulpix'}],
	]);
	const items = [
		pokemonItem(25, NAMES, [copies.pika]),
		pokemonItem(37, NAMES, [copies.plainVulpix, copies.alolan]),
		pokemonItem(678, NAMES, [copies.male, copies.female, copies.unsure]),
	];
	const summary = (list) => list.map((item) => [item.key, item.name, item.copies.map((entry) => entry.id)]);

	test('off: one pocket per Pokédex number, as before', () => {
		assert.deepEqual(summary(sortRuleItems(items, 'dex')), [
			['dex:25', 'Pikachu', ['p1']],
			['dex:37', 'Vulpix', ['v1', 'v2']],
			['dex:678', 'Meowstic', ['m1', 'm2', 'm3']],
		]);
	});

	test('on: a pocket per form, side by side, each with its own copies', () => {
		assert.deepEqual(summary(sortRuleItems(withFormPockets(items, index), 'dex')), [
			['dex:25', 'Pikachu', ['p1']],
			['dex:37', 'Vulpix', ['v1']],
			['dex:37:alola', 'Alolan Vulpix', ['v2']],
			// The male and the card that shows both in the first pocket.
			['dex:678', 'Meowstic ♂', ['m1', 'm3']],
			['dex:678:female', 'Meowstic ♀', ['m2']],
		]);
	});

	test('on, in name order: the forms stay together', () => {
		const keys = sortRuleItems(withFormPockets(items, index), 'name').map((item) => item.key);

		assert.deepEqual(keys, ['dex:678', 'dex:678:female', 'dex:25', 'dex:37', 'dex:37:alola']);
	});

	test('Meowstic with no copy: still both pockets, as placeholders', () => {
		assert.deepEqual(summary(withFormPockets([pokemonItem(678, NAMES, [])], index)), [
			['dex:678', 'Meowstic ♂', []],
			['dex:678:female', 'Meowstic ♀', []],
		]);
	});

	test('an older app\'s layout is left alone on opening (formsOnly)', () => {
		const rule = {forms: true, order: 'dex', source: {id: 'list-1', kind: 'checklist'}};
		const plain = sortRuleItems(items, 'dex');
		const split = sortRuleItems(withFormPockets(items, index), 'dex');
		const rankOf = () => ({});
		// What the older app saved: one pocket per number, its rule key.
		const old = planRefresh({cols: 3, created_at: AT, id: 'b1', page_count: 1, rows: 3, rule: withoutForms(rule), snapshot: null}, plain, {at: AT, rankOf});
		const binder = {cols: 3, created_at: AT, id: 'b1', page_count: old.page_count, rows: 3, rule, snapshot: old.snapshot};
		const plan = planRefresh(binder, split, {at: AT, plainItems: plain, rankOf});

		assert.equal(plan.changed, true);
		assert.equal(plan.formsOnly, true);
		assert.deepEqual(plan.snapshot.keys, ['dex:25', 'dex:37', 'dex:37:alola', 'dex:678', 'dex:678:female']);

		// Saved with forms, it is up to date.
		const saved = planRefresh({...binder, snapshot: plan.snapshot}, split, {at: AT, plainItems: plain, rankOf});

		assert.equal(saved.changed, false);
	});
});

// v145 review M2: the card index is filled on each phone on its own, so a
// phone that has not read a copy's card yet cannot tell its form.
describe('a copy whose card this phone has not read yet', () => {
	const rule = {forms: true, order: 'dex', source: {id: 'list-1', kind: 'checklist'}};
	const rankOf = () => ({});
	const vulpix = () => [pokemonItem(37, NAMES, [copy('v-alola', 'sm12-29'), copy('v-base', 'base1-68')])];
	const phoneA = indexOf([['base1-68', {en: 'Vulpix'}], ['sm12-29', {en: 'Alolan Vulpix'}]]);
	const phoneB = indexOf([['base1-68', {en: 'Vulpix'}]]);

	test('phone B keeps the Alolan pocket phone A saved, and saves nothing', () => {
		const fromA = sortRuleItems(withFormPockets(vulpix(), phoneA), 'dex');
		const a = planRefresh({cols: 3, created_at: AT, id: 'b1', page_count: 1, rows: 3, rule, snapshot: null}, fromA, {at: AT, rankOf});
		const binder = {cols: 3, created_at: AT, id: 'b1', page_count: a.page_count, rows: 3, rule, snapshot: a.snapshot};

		assert.deepEqual(a.snapshot.keys, ['dex:37', 'dex:37:alola']);
		assert.deepEqual(a.snapshot.shown, {'dex:37': 'v-base', 'dex:37:alola': 'v-alola'});

		const fromB = sortRuleItems(withFormPockets(vulpix(), phoneB), 'dex');

		assert.equal(fromB.every((item) => item.untold), true);

		const b = planRefresh(binder, fromB, {at: AT, partial: true, rankOf});

		assert.deepEqual(b.snapshot.keys, ['dex:37', 'dex:37:alola']);
		assert.deepEqual(b.snapshot.shown, a.snapshot.shown);
		assert.equal(b.changed, false);

		// The record arrives: phone B lays it out as phone A did.
		const later = planRefresh(binder, sortRuleItems(withFormPockets(vulpix(), phoneA), 'dex'), {at: AT, rankOf});

		assert.equal(later.changed, false);
	});

	test('no stored form pocket: a copy not told fills the first pocket, and the list is whole', () => {
		// A Brazilian promo only TCGdex pt has: the en card index never gets it.
		const items = [pokemonItem(25, NAMES, [copy('promo', 'bwp-BR01', {language: 'pt', name_local: 'Pikachu'})])];
		const out = withFormPockets(items, new Map(), {formDex: storedFormDex(['dex:25', 'dex:37'])});

		assert.deepEqual(out.map((item) => [item.key, item.copies.map((entry) => entry.id)]), [['dex:25', ['promo']]]);
		assert.equal(out.some((item) => item.untold), false);

		const plan = planRefresh({cols: 3, created_at: AT, id: 'b1', page_count: 1, rows: 3, rule, snapshot: null}, sortRuleItems(out, 'dex'), {at: AT, rankOf});

		assert.deepEqual(plan.snapshot.shown, {'dex:25': 'promo'});
	});

	test('a stored form pocket and a card TCGdex answered 404: of no form, and the layout settles', async () => {
		const fetchBefore = globalThis.fetch;

		globalThis.fetch = async () => new Response('{}', {status: 404});

		try {
			assert.equal(await importApi.cardDetail('en', 'zz-404'), null);
		}
		finally {
			globalThis.fetch = fetchBefore;
		}

		assert.equal(await cardKnownMissing('en', 'zz-404'), true);
		assert.equal(await cardKnownMissing('en', 'sm12-29'), false);

		const fromA = sortRuleItems(withFormPockets(vulpix(), phoneA), 'dex');
		const a = planRefresh({cols: 3, created_at: AT, id: 'b1', page_count: 1, rows: 3, rule, snapshot: null}, fromA, {at: AT, rankOf});
		const binder = {cols: 3, created_at: AT, id: 'b1', page_count: a.page_count, rows: 3, rule, snapshot: a.snapshot};
		const items = [pokemonItem(37, NAMES, [copy('v-alola', 'sm12-29'), copy('v-base', 'base1-68'), copy('v-gone', 'zz-404')])];
		const missing = new Set((await cardKnownMissing('en', 'zz-404')) ? ['v-gone'] : []);
		const out = withFormPockets(items, phoneA, {formDex: storedFormDex(a.snapshot.keys), missing});

		assert.equal(out.some((item) => item.untold), false);
		assert.deepEqual(out.map((item) => [item.key, item.copies.map((entry) => entry.id)]), [['dex:37', ['v-base', 'v-gone']], ['dex:37:alola', ['v-alola']]]);

		const b = planRefresh(binder, sortRuleItems(out, 'dex'), {at: AT, rankOf});

		assert.deepEqual(b.snapshot.keys, ['dex:37', 'dex:37:alola']);

		const again = planRefresh({...binder, page_count: b.page_count, snapshot: b.snapshot}, sortRuleItems(withFormPockets(items, phoneA, {formDex: storedFormDex(b.snapshot.keys), missing}), 'dex'), {at: AT, rankOf});

		assert.equal(again.changed, false);
	});

	test('phone B, given the stored layout, still waits on the Alolan pocket', () => {
		const formDex = storedFormDex(['dex:37', 'dex:37:alola']);
		const fromB = withFormPockets(vulpix(), phoneB, {formDex, missing: new Set()});

		assert.equal(fromB.every((item) => item.untold), true);
	});

	test('a copy not told goes in no pocket and splits nothing', () => {
		// Not told is not the first pocket's: one told form does not split.
		assert.deepEqual(pocketForms(37, ['alola', undefined]), []);
		assert.deepEqual(pocketForms(37, ['alola', null]), ['alola']);
		const one = withFormPockets(vulpix(), phoneB);

		assert.deepEqual(one.map((item) => [item.key, item.name, item.copies.map((entry) => entry.id)]), [['dex:37', 'Vulpix', ['v-base']]]);
		assert.equal(copyForm(copy('x', 'sm12-29'), phoneB), null);
	});

	test('Nidoran♀ and Nidoran♂: the sign is the species\' name, not a form', () => {
		NAMES[29] = 'Nidoran♀';
		NAMES[32] = 'Nidoran♂';

		const index = indexOf([['base1-57', {en: 'Nidoran♀'}], ['base1-55', {en: 'Nidoran♂'}]]);
		const out = withFormPockets([
			pokemonItem(29, NAMES, [copy('a', 'base1-57'), copy('b', 'sv03.5-029')]),
			pokemonItem(32, NAMES, [copy('c', 'base1-55')]),
		], index);

		assert.deepEqual(out.map((item) => [item.key, item.name]), [['dex:29', 'Nidoran♀'], ['dex:32', 'Nidoran♂']]);
		assert.equal(cardForm(['Nidoran♀'], {dex: 29}), null);
		assert.equal(cardForm(['Nidoran♂'], {dex: [32]}), null);
	});
});
