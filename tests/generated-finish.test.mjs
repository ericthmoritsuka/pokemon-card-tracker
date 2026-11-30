// TCGdex's "generated" placeholder (Eric, 2026-11-30): an invented card
// shaped like Reinado Delta's (me06), whose only variant is
// {type: normal, variantId: "generated"}. Every finish picker built on
// js/generic-finish.js withGeneric offers Normal, Holo, and Reverse holo as
// raw finishes and saves them as finish_raw with variant_id null; the
// placeholder is never offered; and copies saved with it before are
// repaired once (js/generated-repair.js), through a stamped edit that wins
// the sync merge. The scanner's picker is tested in tests/scan.test.mjs.
// Invented data only.
//
// Run: node --test tests/generated-finish.test.mjs

import assert from 'node:assert/strict';
import {describe, test} from 'node:test';

globalThis.window = globalThis;
globalThis.addEventListener = () => {};
globalThis.document = {addEventListener() {}, createElement: () => ({}), documentElement: {dataset: {}}};
globalThis.localStorage = {getItem: () => null, setItem() {}};

try {
	globalThis.navigator = {onLine: false};
}
catch {
	// Node 21 and later have a navigator of their own.
}

const {finishFields, finishOptions: sheetOptions} = await import('../js/copy-sheet.js');
const {finishChoices} = await import('../js/catalog-views.js');
const {finishPlan} = await import('../js/bulk-edit.js');
const {finishOptions: unsetOptions} = await import('../js/unset-finish.js');
const {rawFields, withGeneric} = await import('../js/generic-finish.js');
const {planGeneratedRepair, repairGeneratedFinishes} = await import('../js/generated-repair.js');
const {mergeDocuments, nextStamp, stampEntry} = await import('../js/merge.js');

const CARD = 'zz9-120';
const GENERATED_ONLY = [{size: 'Padrão', type: 'normal', variantId: 'generated'}];
const REAL = [{size: 'standard', type: 'normal', variantId: 'v-normal'}, {size: 'standard', type: 'reverse', variantId: 'v-reverse'}];
const RAW_LABELS = ['Normal (not in the catalog)', 'Holo (not in the catalog)', 'Reverse holo (not in the catalog)'];

// What the bulk pickers build from a record (js/bulk-select.js finishesOf,
// js/unset-finish-view.js local and read).
const pickerChoices = (variants) => withGeneric(finishChoices(variants, CARD));

describe('finish pickers on a card listing only the placeholder', () => {
	test('the card page\'s sheets offer the three raw finishes and never the placeholder', () => {
		const options = sheetOptions(finishChoices(GENERATED_ONLY, CARD));

		assert.deepEqual(options.slice(1).map((option) => option.label), RAW_LABELS);
		assert.ok(!options.some((option) => option.value === 'generated'));
		assert.deepEqual(finishFields('raw:HOLOFOIL', 'international'), {finish_raw: 'HOLOFOIL', variant_id: null});
	});

	test('My Cards\' bulk Finish offers them and saves finish_raw with variant_id null', () => {
		const choices = pickerChoices(GENERATED_ONLY);
		const tiles = [{catalog: 'international', cardId: CARD, entries: [{card_id: CARD, id: 'c1', variant_id: null}], key: 't1'}];

		assert.deepEqual(choices.map((choice) => choice.label), RAW_LABELS);

		const plan = finishPlan(tiles, 'Reverse holo (not in the catalog)', () => choices);

		assert.deepEqual(plan.patches, [{id: 'c1', patch: {finish_raw: 'REVERSE_HOLOFOIL'}}]);
		assert.deepEqual(rawFields('raw:REVERSE_HOLOFOIL'), {finish_raw: 'REVERSE_HOLOFOIL', variant_id: null});
	});

	test('Copies with no finish offers them, and they do not count as a card\'s only printing', () => {
		const tiles = [{key: 'a'}, {key: 'b'}];
		const choices = {a: pickerChoices(GENERATED_ONLY), b: pickerChoices([REAL[0]])};
		const options = unsetOptions(tiles, (tile) => choices[tile.key]);

		assert.ok(RAW_LABELS.every((label) => options.some((option) => option.label === label)));
		assert.equal(options[0].label, 'Normal', 'the one card with a single printing leads');
		assert.equal(options[0].only, 1);
	});

	test('a card with real printings offers its IDs first and raw only for kinds it lacks', () => {
		const choices = pickerChoices(REAL);

		assert.deepEqual(choices.map((choice) => choice.value), ['v-normal', 'v-reverse', 'raw:HOLOFOIL']);
	});
});

describe('the repair of copies saved with the placeholder', () => {
	const copy = (id, fields = {}) => ({card_id: CARD, catalog: 'international', created_at: '2026-11-01T00:00:00.000Z', deleted_at: null, id, language: 'pt', updated_at: '2026-11-01T00:00:00.000Z', variant_id: 'generated', ...fields});

	test('plans variant_id null and the raw word of the generated type, leaving the rest alone', () => {
		const cards = [
			copy('g1'),
			copy('g2', {card_id: 'zz9-121'}),
			copy('real', {variant_id: 'v-normal'}),
			copy('gone', {deleted_at: '2026-11-02T00:00:00.000Z'}),
			copy('nohit', {card_id: 'zz9-404'}),
		];
		const records = {[CARD]: GENERATED_ONLY, 'zz9-121': [{type: 'reverse', variantId: 'generated'}]};

		assert.deepEqual(planGeneratedRepair(cards, (entry) => records[entry.card_id] || null), [
			{id: 'g1', patch: {finish_raw: 'NORMAL', variant_id: null}},
			{id: 'g2', patch: {finish_raw: 'REVERSE_HOLOFOIL', variant_id: null}},
		]);
	});

	test('runs once through a stamped update, wins the merge, and a second run changes nothing', async () => {
		const doc = {cards: [copy('g1'), copy('real', {variant_id: 'v-normal'})]};
		const remote = structuredClone(doc);
		let reads = 0;
		// The fake updateCards: collection.js editEntry's stamping.
		const update = async (patches) => {
			for (const {id, patch} of patches) {
				const index = doc.cards.findIndex((entry) => entry.id === id);
				const before = doc.cards[index];

				doc.cards[index] = stampEntry(before, {...before, ...patch, updated_at: nextStamp(before.updated_at)});
			}
		};
		const options = {load: async () => doc, read: async () => {
			reads++;

			return GENERATED_ONLY;
		}, update};

		assert.equal(await repairGeneratedFinishes(options), 1);
		assert.equal(doc.cards[0].variant_id, null);
		assert.equal(doc.cards[0].finish_raw, 'NORMAL');
		assert.equal(doc.cards[1].variant_id, 'v-normal', 'a real ID is untouched');

		const merged = mergeDocuments(doc, remote);
		const repaired = merged.cards.find((entry) => entry.id === 'g1');

		assert.equal(repaired.variant_id, null, 'the repair wins over the server\'s older copy');
		assert.equal(repaired.finish_raw, 'NORMAL');

		assert.equal(await repairGeneratedFinishes(options), 0);
		assert.equal(reads, 1, 'nothing left to read');
	});

	test('a record that cannot be read leaves the copy for the next start', async () => {
		const doc = {cards: [copy('g1')]};
		let updated = false;

		assert.equal(await repairGeneratedFinishes({load: async () => doc, read: async () => {
			throw new Error('offline');
		}, update: async () => {
			updated = true;
		}}), 0);
		assert.equal(doc.cards[0].variant_id, 'generated');
		assert.equal(updated, false);
	});
});
