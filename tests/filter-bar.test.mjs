// Unit tests for the pure parts of the filter and sort bar (js/filter-bar.js):
// the query parser, each filter, each sort, and the options offered. The
// bar itself is tested in the browser (tests/my-cards-browser.test.mjs).
//
// Run: node --test tests/filter-bar.test.mjs

import assert from 'node:assert/strict';
import {before, describe, test} from 'node:test';

let fb;

before(async () => {
	// js/dom.js listens for errors on window when it loads.
	globalThis.window = globalThis.window || {addEventListener() {}};
	fb = await import('../js/filter-bar.js');
});

const item = (fields) => ({
	category: 'Pokemon', dexIds: [], key: fields.name, language: 'en', newest: '', oldest: '', price: null, priced: true,
	rarity: 'Common', releaseDate: '', search: '', setKey: 'international|tsa1', types: [], unplaced: false, ...fields,
});

const ITEMS = () => [
	item({dexIds: [25], name: 'Pikachu', newest: '2026-09-05', number: '025', oldest: '2026-09-05', price: 40, releaseDate: '2025-01-01', search: fb.searchTextOf(['Pikachu', '025', 'tsb2-025']), setKey: 'international|tsb2', types: ['Lightning']}),
	item({dexIds: [6], name: 'Charizard', newest: '2026-09-09', number: '006', oldest: '2026-09-01', price: 900, rarity: 'Rare', releaseDate: '2026-03-01', search: fb.searchTextOf(['Charizard', 'リザードン', '006']), types: ['Fire']}),
	item({dexIds: [], name: 'Test Ball', category: 'Trainer', newest: '2026-09-07', number: '150', oldest: '2026-09-07', priced: false, releaseDate: '2026-03-01', search: fb.searchTextOf(['Test Ball', 'Bola de Teste', '150']), unplaced: true}),
	item({dexIds: [906, 1], language: 'ja', name: 'Tag Team', newest: '2026-09-08', number: '010', oldest: '2026-09-08', price: 5, releaseDate: '2025-06-01', search: fb.searchTextOf(['Tag Team', '010']), setKey: 'ja|TSJ1', types: ['Grass']}),
];

const names = (list) => list.map((one) => one.name);

describe('the query', () => {
	test('splits Pokédex numbers and ranges from words', () => {
		assert.deepEqual(fb.parseQuery('#25 pika #1-151 25/165 #TG10 GG44/GG70'), {dex: [{from: 25, to: 25}, {from: 1, to: 151}], printed: [{number: '25', total: '165'}, {number: 'gg44', total: '70'}], words: ['pika', 'tg10']});
		assert.deepEqual(fb.parseQuery('#151-1').dex, [{from: 1, to: 151}], 'a reversed range is turned round');
		assert.deepEqual(fb.parseQuery('#0').dex, [{from: 0, to: -1}], 'no Pokémon matches #0');
		assert.deepEqual(fb.parseQuery('  ').words, []);
	});

	test('finds names in any language, numbers, and Dex numbers', () => {
		const list = ITEMS();

		assert.deepEqual(names(fb.applyFilters(list, {query: 'bola'})), ['Test Ball']);
		assert.deepEqual(names(fb.applyFilters(list, {query: 'リザ'})), ['Charizard']);
		assert.deepEqual(names(fb.applyFilters(list, {query: '025'})), ['Pikachu'], 'a collector number');
		assert.deepEqual(names(fb.applyFilters(list, {query: '#25'})), ['Pikachu'], 'a Pokédex number');
		assert.deepEqual(names(fb.applyFilters(list, {query: '#025'})), ['Pikachu']);
		assert.deepEqual(names(fb.applyFilters(list, {query: '#1-151'})), ['Pikachu', 'Charizard', 'Tag Team'], 'any of a TAG TEAM\'s numbers');
		assert.deepEqual(names(fb.applyFilters(list, {query: '#1-1025'})).includes('Test Ball'), false, 'a Trainer never matches a Dex number');
		assert.deepEqual(names(fb.applyFilters(list, {query: 'pika #6'})), [], 'every part must match');
	});

	// A QA pass (v94): "025/165" dropped "/165" and found #025 of six sets.
	test('a number as printed, "025/165", is that number in a set of that total', () => {
		const list = [
			item({name: 'Pikachu 151', number: '025', official: 165, search: fb.searchTextOf(['Pikachu', '025'])}),
			item({name: 'Pikachu Beta', number: '025', official: 120, search: fb.searchTextOf(['Pikachu', '025'])}),
			item({name: 'Raichu 151', number: '125', official: 165, search: fb.searchTextOf(['Raichu', '125'])}),
			item({name: 'Pikachu, total not known', number: '25', search: fb.searchTextOf(['Pikachu', '25'])}),
			item({name: 'Mewtwo GG', number: 'GG44', official: 70, search: fb.searchTextOf(['Mewtwo', 'GG44'])}),
		];

		assert.deepEqual(names(fb.applyFilters(list, {query: '025/165'})), ['Pikachu 151', 'Pikachu, total not known'], 'not another set\'s #025, nor 125/165');
		assert.deepEqual(names(fb.applyFilters(list, {query: '25/120'})), ['Pikachu Beta', 'Pikachu, total not known']);
		assert.deepEqual(names(fb.applyFilters(list, {query: 'pika 025/165'})), ['Pikachu 151', 'Pikachu, total not known'], 'with a name');
		assert.deepEqual(names(fb.applyFilters(list, {query: 'raichu 025/165'})), [], 'every part must match, typos forgiven or not');
		assert.deepEqual(names(fb.applyFilters(list, {query: 'GG44/GG70'})), ['Mewtwo GG'], 'a lettered subset');
		assert.deepEqual(names(fb.applyFilters(list, {query: '025/999'})), ['Pikachu, total not known']);
	});
});

describe('the filters', () => {
	const only = (filters) => names(fb.applyFilters(ITEMS(), {filters: {...fb.emptyFilters(), ...filters}}));

	test('each filter', () => {
		assert.deepEqual(only({region: 'kanto'}), ['Pikachu', 'Charizard', 'Tag Team']);
		assert.deepEqual(only({region: 'paldea'}), ['Tag Team']);
		assert.deepEqual(only({dex: '1-10'}), ['Charizard', 'Tag Team']);
		assert.deepEqual(only({dex: '25-25'}), ['Pikachu']);
		assert.deepEqual(only({dex: 'nonsense'}), []);
		assert.deepEqual(only({type: 'Fire'}), ['Charizard']);
		assert.deepEqual(only({category: 'Trainer'}), ['Test Ball']);
		assert.deepEqual(only({set: 'ja|TSJ1'}), ['Tag Team']);
		assert.deepEqual(only({language: 'ja'}), ['Tag Team']);
		assert.deepEqual(only({rarity: 'Rare'}), ['Charizard']);
		assert.deepEqual(only({price: 'unpriced'}), ['Test Ball']);
		assert.deepEqual(only({unplaced: true}), ['Test Ball']);
		assert.deepEqual(only({region: 'kanto', type: 'Grass'}), ['Tag Team'], 'filters combine');
	});

	// Eric, 2026-11-26: "more than one set at the same time".
	test('several values of one filter: a card fits any of them, and every filter still applies', () => {
		assert.deepEqual(only({set: ['international|tsb2', 'ja|TSJ1']}), ['Pikachu', 'Tag Team'], 'two sets');
		assert.deepEqual(only({set: ['international|tsb2', 'ja|TSJ1'], language: ['ja']}), ['Tag Team'], 'and a language');
		assert.deepEqual(only({type: ['Fire', 'Lightning']}), ['Pikachu', 'Charizard'], 'two types');
		assert.deepEqual(only({category: ['Trainer', 'Pokemon'], rarity: ['Rare']}), ['Charizard']);
		assert.deepEqual(only({set: []}), names(ITEMS()), 'an empty list is no filter');
		assert.deepEqual(fb.activeFilters({...fb.emptyFilters(), set: [], language: ['ja']}), ['language']);
		assert.equal(fb.filterOn([]), false);
		assert.equal(fb.filterOn(['ja']), true);
		assert.deepEqual(fb.MULTI_FILTERS, ['set', 'language', 'rarity', 'type', 'category', 'region', 'artist', 'storage', 'condition']);
	});

	test('a choice saved with one value per filter loads as a list of one', () => {
		const filters = fb.cleanFilters({dex: '1-151', favorite: true, language: 'ja', price: 'priced', set: 'international|tsb2', type: ['Fire', 'Fire', 7, '']});

		assert.deepEqual(filters.set, ['international|tsb2']);
		assert.deepEqual(filters.language, ['ja']);
		assert.deepEqual(filters.type, ['Fire'], 'repeats and values of the wrong kind dropped');
		assert.deepEqual(filters.region, []);
		assert.equal(filters.dex, '1-151', 'a single-value filter stays a string');
		assert.equal(filters.price, 'priced');
		assert.equal(filters.favorite, true);
	});

	test('the Pokédex range from two typed numbers', () => {
		assert.equal(fb.dexRangeValue('1', '151'), '1-151');
		assert.equal(fb.dexRangeValue('25', ''), '25-25');
		assert.equal(fb.dexRangeValue('', '9'), '9-9');
		assert.equal(fb.dexRangeValue('906', '800'), '800-906');
		assert.equal(fb.dexRangeValue('0', '2000'), '');
		assert.equal(fb.dexLabel({from: 1, to: 151}), 'Pokédex #1 to #151');
		assert.equal(fb.dexLabel({from: 25, to: 25}), 'Pokédex #25');
	});

	test('regions carry their generation', () => {
		assert.equal(fb.regionOf(899).label, 'Hisui (Gen 8)');
		assert.deepEqual(fb.regionsOf([906, 1, 4]), ['paldea', 'kanto']);
		assert.equal(fb.regionOf(2000), null);
	});

	test('a Pokemon\'s region and generation in Roman numerals, a regional form\'s own', async () => {
		const {regionTag} = await import('../js/checklists.js');

		assert.equal(regionTag([1], ['Bulbasaur']), 'Kanto I');
		assert.equal(regionTag([905]), 'Hisui VIII');
		assert.equal(regionTag([1000]), 'Paldea IX');
		assert.equal(regionTag([37], ['Alolan Vulpix']), 'Alola VII');
		assert.equal(regionTag([58], ['Hisuian Growlithe ex']), 'Hisui VIII');
		assert.equal(regionTag([25, 152], ['Pikachu & Chikorita GX']), 'Kanto I, Johto II');
		assert.equal(regionTag([], ['Test Potion']), '');
		assert.equal(regionTag(null), '');
	});

	test('the options offered, with counts, only for what the list holds', () => {
		const options = fb.filterOptions(ITEMS());

		assert.deepEqual(options.region.map((option) => [option.value, option.count]), [['kanto', 3], ['paldea', 1]]);
		assert.deepEqual(options.type.map((option) => option.value), ['Grass', 'Fire', 'Lightning'], 'in the energy order');
		assert.deepEqual(options.category.map((option) => option.label), ['Pokémon', 'Trainer']);
		assert.deepEqual(options.set.map((option) => option.value), ['international|tsa1', 'ja|TSJ1', 'international|tsb2'], 'newest set first');
		assert.equal(options.unplaced, 1);
		assert.deepEqual(fb.activeFilters({...fb.emptyFilters(), dex: '1-5', unplaced: true}), ['dex', 'unplaced']);
	});
});

describe('Stored in', () => {
	const copies = (...places) => places.map((storage, i) => ({id: `c${i}`, storage}));
	const stored = () => [
		item({name: 'Pikachu', ...fb.storageOf(copies('Box A', 'box a', null))}),
		item({name: 'Charizard', ...fb.storageOf(copies('Drawer'))}),
		item({name: 'Test Ball', ...fb.storageOf(copies(null))}),
	];

	test('a place, in any case, or Not set', () => {
		const only = (value) => names(fb.applyFilters(stored(), {filters: {...fb.emptyFilters(), storage: value}}));

		assert.deepEqual(only(fb.placeValue('BOX A')), ['Pikachu']);
		assert.deepEqual(only(fb.NOT_STORED), ['Pikachu', 'Test Ball'], 'a tile with any copy stored nowhere');
		assert.deepEqual(only(fb.placeValue('Shoebox')), []);
		assert.deepEqual(only(''), ['Pikachu', 'Charizard', 'Test Ball']);
		assert.deepEqual(only([fb.placeValue('Drawer'), fb.NOT_STORED]), ['Pikachu', 'Charizard', 'Test Ball'], 'a place or Not set');
		assert.deepEqual(only([fb.placeValue('Drawer'), fb.placeValue('Shoebox')]), ['Charizard']);
		assert.deepEqual(only([]), ['Pikachu', 'Charizard', 'Test Ball']);
	});

	test('options count copies, offer saved places with none stored there, and end with Not set', () => {
		const options = fb.filterOptions(stored(), {places: ['Shoebox', 'drawer']});

		assert.deepEqual(options.storage.map((option) => [option.label, option.count, option.value]), [
			['Box A', 2, 'place:Box A'],
			['drawer', 1, 'place:drawer'],
			['Shoebox', 0, 'place:Shoebox'],
			['Not set', 2, 'none'],
		]);
	});

	test('the copies a place filter means', () => {
		const list = copies('Box A', 'BOX A', null, 'Drawer');

		assert.deepEqual(fb.storedEntries(list, fb.placeValue('box a')).map((entry) => entry.id), ['c0', 'c1']);
		assert.deepEqual(fb.storedEntries(list, fb.NOT_STORED).map((entry) => entry.id), ['c2']);
		assert.equal(fb.storedEntries(list, ''), list);
		assert.equal(fb.storedEntries(list, []), list);
		assert.deepEqual(fb.storedEntries(list, [fb.placeValue('drawer'), fb.NOT_STORED]).map((entry) => entry.id), ['c2', 'c3'], 'the copies in any of its places');
	});
});

describe('Condition (Eric, 2026-12-04)', () => {
	const copies = (...conditions) => conditions.map((condition, i) => ({condition, id: `c${i}`}));
	const items = () => [
		item({name: 'Pikachu', ...fb.conditionsOf(copies('Near Mint', null))}),
		item({name: 'Charizard', ...fb.conditionsOf(copies('Damaged'))}),
		item({name: 'Test Ball', ...fb.conditionsOf(copies(undefined, 'Mint-ish'))}),
	];
	const only = (value) => names(fb.applyFilters(items(), {filters: {...fb.emptyFilters(), condition: value}}));

	test('a condition, or Not set for none or one the copy sheet does not offer', () => {
		assert.deepEqual(only([fb.NO_CONDITION]), ['Pikachu', 'Test Ball']);
		assert.deepEqual(only(['Near Mint']), ['Pikachu']);
		assert.deepEqual(only(['Damaged', 'Near Mint']), ['Pikachu', 'Charizard']);
		assert.deepEqual(only([]), ['Pikachu', 'Charizard', 'Test Ball']);
	});

	test('options count copies, best first, Not set last', () => {
		assert.deepEqual(fb.filterOptions(items()).condition.map((option) => [option.label, option.count]), [['Near Mint', 1], ['Damaged', 1], ['Not set', 3]]);
	});

	test('the copies a condition filter means', () => {
		const list = copies('Near Mint', null, 'Damaged');

		assert.deepEqual(fb.conditionEntries(list, [fb.NO_CONDITION]).map((entry) => entry.id), ['c1']);
		assert.equal(fb.conditionEntries(list, []), list);
	});
});

describe('the sorts', () => {
	const sorted = (sort) => names(fb.sortItems(ITEMS(), sort));

	test('each sort', () => {
		assert.deepEqual(sorted('name'), ['Charizard', 'Pikachu', 'Tag Team', 'Test Ball']);
		assert.deepEqual(sorted('dex'), ['Tag Team', 'Charizard', 'Pikachu', 'Test Ball'], 'by the lowest number; none last');
		assert.deepEqual(sorted('set'), ['Charizard', 'Test Ball', 'Tag Team', 'Pikachu'], 'newest set, then number');
		assert.deepEqual(sorted('newest'), ['Charizard', 'Tag Team', 'Test Ball', 'Pikachu']);
		assert.deepEqual(sorted('oldest'), ['Charizard', 'Pikachu', 'Test Ball', 'Tag Team']);
		assert.deepEqual(sorted('price'), ['Charizard', 'Pikachu', 'Tag Team', 'Test Ball'], 'unknown last');
		assert.deepEqual(sorted('setOld'), ['Pikachu', 'Tag Team', 'Charizard', 'Test Ball'], 'oldest set, then number');
		assert.deepEqual(sorted('nonsense'), sorted('newest'));
	});

	// The binder pickers' orders (Eric, 2026-11-06).
	const ties = () => [
		item({dexIds: [25], name: 'Pikachu new', number: '2', releaseDate: '2025-01-01', setKey: 'international|sv1'}),
		item({dexIds: [25], name: 'Pikachu old', number: '58', releaseDate: '1999-01-09', setKey: 'international|base1'}),
		item({dexIds: [], name: 'Potion', category: 'Trainer', number: '1', releaseDate: '1999-01-09', setKey: 'international|base1'}),
		item({dexIds: [], name: 'Energy', category: 'Energy', number: '3', releaseDate: '1999-01-09', setKey: 'international|base1'}),
		item({dexIds: [4], name: 'Charmander 10', number: '10', releaseDate: '2025-01-01', setKey: 'international|sv1'}),
		item({dexIds: [4], name: 'Charmander TG10', number: 'TG10', releaseDate: '2025-01-01', setKey: 'international|sv1'}),
		item({dexIds: [4], name: 'Charmander TG05', number: 'TG05', releaseDate: '2025-01-01', setKey: 'international|sv1'}),
		item({dexIds: [1], name: 'Bulbasaur undated', number: '1', releaseDate: '', setKey: 'international|zz1'}),
		item({dexIds: [1], name: 'Bulbasaur dated', number: '44', releaseDate: '1999-01-09', setKey: 'international|base1'}),
	];

	test('Pokédex: the lowest number, then the oldest set and the number; no number last, by name', () => {
		assert.deepEqual(names(fb.sortItems(ties(), 'dex')), [
			'Bulbasaur dated', 'Bulbasaur undated',
			'Charmander 10', 'Charmander TG05', 'Charmander TG10',
			'Pikachu old', 'Pikachu new',
			'Energy', 'Potion',
		]);
	});

	test('Set, oldest first: the release date (none last), then the number read as a number', () => {
		assert.deepEqual(names(fb.sortItems(ties(), 'setOld')), [
			'Potion', 'Energy', 'Bulbasaur dated', 'Pikachu old',
			'Pikachu new', 'Charmander 10', 'Charmander TG05', 'Charmander TG10',
			'Bulbasaur undated',
		]);
	});
});

describe('the Pictures filter', () => {
	// Pikachu has both, Charizard a photo only, Test Ball a catalog picture
	// only, Tag Team neither: the one to photograph.
	const pictured = () => {
		const [pikachu, charizard, ball, tag] = ITEMS();

		return [
			{...pikachu, catalogPicture: true, photo: true},
			{...charizard, catalogPicture: false, photo: true},
			{...ball, catalogPicture: true, photo: false},
			{...tag, catalogPicture: false, photo: false},
		];
	};
	const only = (value) => names(fb.applyFilters(pictured(), {filters: {...fb.emptyFilters(), picture: value}}));

	test('Needs a photo leaves out a card its twin\'s picture stands in for', () => {
		const items = pictured().map((item) => (item.name === 'Tag Team' ? {...item, twinPicture: true} : item));
		const shown = names(fb.applyFilters(items, {filters: {...fb.emptyFilters(), picture: 'needsphoto'}}));

		assert.deepEqual(shown, []);
		assert.deepEqual(names(fb.applyFilters(items, {filters: {...fb.emptyFilters(), picture: 'nocatalog'}})), ['Charizard', 'Tag Team'], 'No catalog picture still lists it');
	});

	test('No photo, No catalog picture, and Needs a photo (neither)', () => {
		assert.deepEqual(only('nophoto'), ['Test Ball', 'Tag Team']);
		assert.deepEqual(only('nocatalog'), ['Charizard', 'Tag Team']);
		assert.deepEqual(only('needsphoto'), ['Tag Team']);
		assert.deepEqual(only(''), ['Pikachu', 'Charizard', 'Test Ball', 'Tag Team']);
	});

	test('each choice counts its cards, and stays listed at 0', () => {
		assert.deepEqual(fb.filterOptions(pictured()).picture.map((option) => `${option.label} ${option.count}`), ['No photo 2', 'No catalog picture 2', 'Needs a photo 1']);
		assert.deepEqual(fb.filterOptions(pictured().slice(0, 1)).picture.map((option) => option.count), [0, 0, 0]);
	});

	test('a screen gets Pictures only when it asks for it, since its items must say what they have', () => {
		assert.ok(fb.FILTERS.includes('picture'));
		assert.equal(fb.emptyFilters().picture, '');
	});
});
