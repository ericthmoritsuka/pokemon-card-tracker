// The one-time Near Mint backfill by border colour (js/condition-backfill.js,
// Eric, 2026-12-04): Scarlet & Violet on, read from each catalog's series.

import assert from 'node:assert/strict';
import {describe, test} from 'node:test';

import {backfillToast, eraSets, isSvEraSeries, planConditionBackfill, runConditionBackfill, setOfCard, SETTINGS_KEY} from '../js/condition-backfill.js';

// Shaped like js/catalog.js setList's data, trimmed.
const INTERNATIONAL = [
	{id: 'swsh', releaseDate: '2020-02-07', sets: [{id: 'swsh1'}, {id: 'swsh12.5'}, {id: 'swshp'}]},
	{id: 'sv', releaseDate: '2023-03-31', sets: [{id: 'sv01'}, {id: 'sv03.5'}, {id: 'svp'}]},
	{id: 'me', releaseDate: '2025-09-25', sets: [{id: 'me01'}, {id: 'mep'}]},
	{id: 'misc', releaseDate: '1996-01-01', sets: [{id: 'miscp'}]},
];
const JAPANESE = [
	{id: 'S', releaseDate: '2019-12-06', sets: [{id: 'S12a'}, {id: 'S-P'}]},
	{id: 'SV', releaseDate: '2024-08-30', sets: [{id: 'SV1S'}, {id: 'SV-P'}]},
	{id: 'M', releaseDate: '2025-08-01', sets: [{id: 'M1S'}]},
];
const SERIES = {international: INTERNATIONAL, ja: JAPANESE};
const setsOf = (catalog) => (SERIES[catalog] ? eraSets(SERIES[catalog]) : null);

const copy = (id, card_id, fields = {}) => ({card_id, catalog: 'international', created_at: '2026-10-01T00:00:00.000Z', deleted_at: null, id, language: 'pt', updated_at: '2026-10-01T00:00:00.000Z', ...fields});

describe('the era rule', () => {
	test('Scarlet & Violet and Mega Evolution, international and Japanese, and any newer series', () => {
		assert.ok(isSvEraSeries({id: 'sv'}));
		assert.ok(isSvEraSeries({id: 'me'}));
		assert.ok(isSvEraSeries({id: 'SV', releaseDate: null}), 'Korean SV has no date');
		assert.ok(isSvEraSeries({id: 'M'}));
		assert.ok(isSvEraSeries({id: 'xx', releaseDate: '2027-03-01'}), 'a series after Mega Evolution');
		assert.ok(!isSvEraSeries({id: 'swsh', releaseDate: '2020-02-07'}));
		assert.ok(!isSvEraSeries({id: 'S', releaseDate: '2019-12-06'}));
		assert.ok(!isSvEraSeries({id: 'misc', releaseDate: '1996-01-01'}));
		assert.ok(!isSvEraSeries({id: 'tcgp', releaseDate: '2024-10-30'}), 'TCG Pocket is digital');
	});

	test('a card is placed in the longest set ID it starts with', () => {
		const {all} = eraSets(JAPANESE);

		assert.equal(setOfCard('SV-P-001', all), 'SV-P');
		assert.equal(setOfCard('S12a-010', all), 'S12a');
		assert.equal(setOfCard('nope-1', all), null);
	});
});

describe('planConditionBackfill', () => {
	test('a Scarlet & Violet copy is set; a Sword & Shield one and one with a condition are not', () => {
		const cards = [
			copy('sv', 'sv01-001'),
			copy('svp', 'svp-050'),
			copy('sub', 'sv03.5-039'),
			copy('me', 'me01-010', {condition: null}),
			copy('swsh', 'swsh1-001'),
			copy('swshp', 'swshp-SWSH001'),
			copy('set', 'sv01-002', {condition: 'Lightly Played'}),
			copy('gone', 'sv01-003', {deleted_at: '2026-11-01T00:00:00.000Z'}),
			copy('hand', 'custom-1', {catalog: 'custom'}),
		];
		const {missing, patches} = planConditionBackfill(cards, setsOf);

		assert.deepEqual(missing, []);
		assert.deepEqual(patches, ['sv', 'svp', 'sub', 'me'].map((id) => ({id, patch: {condition: 'Near Mint'}})));
	});

	test('Japanese: SV and MEGA sets are set, Sword & Shield ones are not; a Korean copy on a Japanese record too', () => {
		const cards = [
			copy('j1', 'SV1S-001', {catalog: 'ja', language: 'ja'}),
			copy('j2', 'SV-P-010', {catalog: 'ja', language: 'ja'}),
			copy('j3', 'M1S-005', {catalog: 'ja', language: 'ko'}),
			copy('j4', 'S12a-100', {catalog: 'ja', language: 'ja'}),
			copy('j5', 'S-P-001', {catalog: 'ja', language: 'ja'}),
		];

		assert.deepEqual(planConditionBackfill(cards, setsOf).patches.map(({id}) => id), ['j1', 'j2', 'j3']);
	});

	test('a catalog whose sets could not be read holds the run', () => {
		const {missing, patches} = planConditionBackfill([copy('z', 'SV1S-001', {catalog: 'zh-tw'}), copy('sv', 'sv01-001')], setsOf);

		assert.deepEqual(missing, ['zh-tw']);
		assert.equal(patches.length, 1);
	});
});

describe('runConditionBackfill', () => {
	function harness(cards, {settings = {}, readSeries = async (catalog) => SERIES[catalog] || []} = {}) {
		const state = {cards: structuredClone(cards), kept: [], notes: [], settings: {...settings}, updates: 0};

		return {
			options: () => ({
				keep: (ids) => state.kept.push(...ids),
				load: async () => ({cards: state.cards}),
				notify: (text) => state.notes.push(text),
				now: () => '2026-12-04T12:00:00.000Z',
				readSeries,
				saveSettings: async (patch) => {
					Object.assign(state.settings, patch);

					return true;
				},
				settings: state.settings,
				update: async (patches) => {
					state.updates++;

					for (const {id, patch} of patches) {
						Object.assign(state.cards.find((entry) => entry.id === id), patch);
					}
				},
			}),
			state,
		};
	}

	const CARDS = [copy('sv', 'sv01-001'), copy('swsh', 'swsh1-001'), copy('set', 'sv01-002', {condition: 'Damaged'}), copy('j', 'SV1S-001', {catalog: 'ja', language: 'ja'}), copy('jold', 'S12a-001', {catalog: 'ja', language: 'ja'})];

	test('sets the era\'s copies, keeps their ids, records completion, and says how many', async () => {
		const {options, state} = harness(CARDS);

		assert.equal(await runConditionBackfill(options()), 2);
		assert.deepEqual(state.cards.map((entry) => entry.condition ?? null), ['Near Mint', null, 'Damaged', 'Near Mint', null]);
		assert.deepEqual(state.cards.map((entry) => entry.language), ['pt', 'pt', 'pt', 'ja', 'ja'], 'the language is never changed');
		assert.deepEqual(state.kept, ['sv', 'j']);
		assert.deepEqual(state.settings[SETTINGS_KEY], {at: '2026-12-04T12:00:00.000Z', count: 2});
		assert.deepEqual(state.notes, ['2 cards from Scarlet & Violet on set to Near Mint.']);
	});

	test('a second run changes nothing, even a copy set back to Not set since', async () => {
		const {options, state} = harness(CARDS);

		await runConditionBackfill(options());
		state.cards[0].condition = null;
		assert.equal(await runConditionBackfill(options()), null);
		assert.equal(state.cards[0].condition, null);
		assert.equal(state.updates, 1);
		assert.equal(state.notes.length, 1);
	});

	test('nothing to set: completion recorded, no toast', async () => {
		const {options, state} = harness([copy('swsh', 'swsh1-001')]);

		assert.equal(await runConditionBackfill(options()), 0);
		assert.equal(state.settings[SETTINGS_KEY].count, 0);
		assert.deepEqual(state.notes, []);
		assert.equal(state.updates, 0);
	});

	test('signed out, or a set list out of reach, or empty: nothing runs and nothing is recorded', async () => {
		const out = harness(CARDS);

		assert.equal(await runConditionBackfill({...out.options(), settings: null}), null);

		for (const readSeries of [async () => {
			throw new Error('offline');
		}, async () => []]) {
			const {options, state} = harness(CARDS, {readSeries});

			assert.equal(await runConditionBackfill(options()), null);
			assert.equal(state.settings[SETTINGS_KEY], undefined);
			assert.equal(state.updates, 0);
		}
	});

	test('no live copy at all: nothing is recorded, so no change waits to be pushed', async () => {
		const {options, state} = harness([copy('gone', 'sv01-002', {deleted_at: '2026-11-01T00:00:00.000Z'})]);

		assert.equal(await runConditionBackfill(options()), null);
		assert.equal(state.settings[SETTINGS_KEY], undefined);
		assert.equal(state.updates, 0);
	});

	test('every copy with a condition: count 0 is recorded, and a copy set to Not set later stays so', async () => {
		const {options, state} = harness([copy('set', 'sv01-002', {condition: 'Near Mint'})]);

		assert.equal(await runConditionBackfill(options()), 0);
		assert.equal(state.settings[SETTINGS_KEY].count, 0);
		assert.deepEqual(state.notes, []);
		state.cards[0].condition = null;
		assert.equal(await runConditionBackfill(options()), null);
		assert.equal(state.cards[0].condition, null);
		assert.equal(state.updates, 0);
	});

	test('a run whose person signs out while the set list loads writes nothing', async () => {
		let release;
		const held = new Promise((resolve) => {
			release = resolve;
		});
		let owner = 'a';
		const {options, state} = harness(CARDS, {readSeries: async (catalog) => {
			await held;

			return SERIES[catalog] || [];
		}});
		const run = runConditionBackfill({...options(), stillOwner: () => owner === 'a'});

		owner = 'b';
		release();
		assert.equal(await run, null);
		assert.equal(state.updates, 0);
		assert.equal(state.settings[SETTINGS_KEY], undefined);
		assert.deepEqual(state.notes, []);
	});

	test('a person who changes between the copies and the record leaves no record', async () => {
		let owner = 'a';
		const {options, state} = harness(CARDS);
		const base = options();
		const run = await runConditionBackfill({...base, stillOwner: () => owner === 'a', update: async (patches) => {
			await base.update(patches);
			owner = 'b';
		}});

		assert.equal(run, null);
		assert.equal(state.settings[SETTINGS_KEY], undefined);
		assert.deepEqual(state.notes, []);
	});

	test('the toast reads one card in the singular', () => {
		assert.equal(backfillToast(1), '1 card from Scarlet & Violet on set to Near Mint.');
	});
});
