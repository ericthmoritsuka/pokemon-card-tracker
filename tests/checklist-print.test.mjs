// Unit tests for the printable checklist (js/checklist-print.js,
// js/checklist-rows.js, and the type map in js/checklists.js; plan:
// plans/checklist-print-plan.md): the rows each source gives, one row for a
// card or Pokémon two sources share, each sort and its headings, the card
// expansion with Not in these sets, a Pokémon's type, the wishlist filling in
// Pokémon rows, Copy as text, and the columns Auto picks. Plain Node,
// invented data, nothing requested.
//
// Run: node --test tests/checklist-print.test.mjs

import assert from 'node:assert/strict';
import {describe, test} from 'node:test';

import {
	MISSING_BOX,
	NOT_IN_SETS,
	OWNED_BOX,
	UNKNOWN_TYPE,
	applyWishes,
	autoColumns,
	buildGroups,
	cardRow,
	checklistRoute,
	columnsFor,
	countRows,
	countsText,
	dexIndex,
	lineParts,
	lineText,
	listText,
	listTitle,
	mergeRows,
	parseRef,
	pokemonRow,
	pokemonType,
	rarityTag,
	refFromParams,
	showRows,
	pokemonTypes,
	defaultSetIds,
} from '../js/checklist-print.js';
import {binderPockets, binderRows, collectionRows, goalCardRows, listRows, pokemonGoalRows, setRows, wishRows} from '../js/checklist-rows.js';
import {typesMapFrom} from '../js/checklists.js';

const NAMES = [];

NAMES[155] = 'Cyndaquil';
NAMES[156] = 'Quilava';
NAMES[157] = 'Typhlosion';
NAMES[158] = 'Totodile';
NAMES[909] = 'Fuecoco';

const card = (id, name, number, set, extra = {}) => cardRow({
	cardId: id,
	name,
	number,
	releaseDate: set.date,
	setCode: set.code,
	setId: set.id,
	setName: set.name,
	...extra,
});

const SV = {code: 'SVI', date: '2023-03-31', id: 'sv01', name: 'Scarlet & Violet'};
const TH = {code: '30C', date: '2026-09-16', id: '30th', name: '30th Celebration'};
const OLD = {code: 'BS', date: '1999-01-09', id: 'base1', name: 'Base Set'};

describe('Sources and routes', () => {
	test('a ref names a source, and the route carries one', () => {
		assert.deepEqual(parseRef('set:pt:sv01'), {id: 'sv01', kind: 'set', lang: 'pt'});
		assert.deepEqual(parseRef('binder:abc'), {id: 'abc', kind: 'binder', lang: null});
		assert.deepEqual(parseRef('wishlist'), {id: null, kind: 'wishlist', lang: null});
		assert.equal(parseRef('nonsense'), null);
		assert.equal(checklistRoute(), 'checklist');
		assert.equal(checklistRoute('wishlist'), 'checklist/wishlist');
		assert.equal(checklistRoute('set:en:sv03.5'), 'checklist/set/en/sv03.5');
		assert.equal(checklistRoute('list:a b'), 'checklist/list/a%20b');
		assert.equal(refFromParams({kind: 'set', lang: 'en', id: 'sv01'}), 'set:en:sv01');
		assert.equal(refFromParams({kind: 'goal', id: 'g1'}), 'goal:g1');
		assert.equal(refFromParams({kind: 'wishlist'}), 'wishlist');
	});
});

describe('Rows follow their source', () => {
	test('a set gives its cards, owned in the set language or in any language', () => {
		const set = {cards: [{id: 'sv01-001', localId: '001', name: 'Sprigatito'}, {id: 'sv01-002', localId: '002', name: 'Floragato'}], id: 'sv01', name: 'Scarlet & Violet', releaseDate: '2023-03-31'};
		const owned = new Map([['sv01-001', new Set(['pt'])]]);
		const counted = (any, lang) => (id) => owned.has(id) && (any || owned.get(id).has(lang));

		assert.deepEqual(setRows({counted: counted(false, 'pt'), rarities: {'sv01-002': 'Special illustration rare'}, set}).map((row) => [row.number, row.name, row.owned, row.rarity]), [['001', 'Sprigatito', true, ''], ['002', 'Floragato', false, 'Special illustration rare']]);
		assert.equal(setRows({counted: counted(false, 'en'), set})[0].owned, false, 'a Portuguese copy does not count on the English set');
		assert.equal(setRows({counted: counted(true, 'en'), set})[0].owned, true, 'Any language counts it');
	});

	test('a Pokémon list gives a row per Pokémon, owned by a card in the list\'s languages', () => {
		const goal = {id: 'l', kind: 'custom_pokemon', dex_list: [155, 156, 157], languages: ['pt']};
		const byDex = new Map([[155, [{card_id: 'a-1', catalog: 'international', language: 'pt'}]], [156, [{card_id: 'a-2', catalog: 'international', language: 'en'}]]]);
		const rows = listRows(goal, {byDex, names: NAMES});

		assert.deepEqual(rows.map((row) => [row.dex, row.name, row.owned]), [[155, 'Cyndaquil', true], [156, 'Quilava', false], [157, 'Typhlosion', false]]);
		assert.ok(rows[0].ownedCards.has('international|a-1'));
		assert.equal(listRows({...goal, languages: undefined}, {byDex, names: NAMES})[1].owned, true, 'a list that names no language counts any');
	});

	test('a Pokémon goal gives its Pokémon, owned with a copy in its languages or with none recorded', () => {
		const byDex = new Map([[909, [{card_id: 'a-1', catalog: 'international', language: null}]]]);

		assert.equal(pokemonGoalRows({id: 'g', kind: 'pokemon', languages: ['pt'], target: '909'}, 909, {byDex, names: NAMES})[0].owned, true);
		assert.equal(pokemonGoalRows({id: 'g', kind: 'pokemon', languages: ['pt'], target: '909'}, 909, {byDex: new Map([[909, [{card_id: 'a-2', language: 'ja'}]]]), names: NAMES})[0].owned, false);
	});

	test('a set goal gives its cards as the goal counts them, a master set owned only with every finish', () => {
		const states = [
			{card: {cardId: 'sv01-001', catalog: 'international', localId: '001', name: 'A', setId: 'sv01', setName: 'SV'}, copies: [{}], missing: 0, owned: 1, total: 1, unknown: false},
			{card: {cardId: 'sv01-002', catalog: 'international', localId: '002', name: 'B', setId: 'sv01', setName: 'SV'}, copies: [{}], missing: 1, owned: 1, total: 2, unknown: false},
			{card: {cardId: 'sv01-003', catalog: 'international', localId: '003', name: 'C', setId: 'sv01', setName: 'SV'}, copies: [{}], missing: 1, owned: 1, total: 1, unknown: true},
		];

		assert.deepEqual(goalCardRows(states).map((row) => row.owned), [true, false, true]);
	});

	test('the wishlist gives Got it as owned and wanted as missing; a collection gives each card once, owned', () => {
		const items = [{card_id: 'x-1', got_at: '2026-01-01'}, {card_id: 'x-2'}, {card_id: 'x-3', deleted_at: '2026-01-01'}];

		assert.deepEqual(wishRows(items).map((row) => [row.cardId, row.owned]), [['x-1', true], ['x-2', false]]);
		assert.deepEqual(collectionRows([{card_id: 'x-1'}, {card_id: 'x-1'}, {card_id: 'x-2', catalog: 'ja'}]).map((row) => [row.key, row.owned]), [['international|x-1', true], ['ja|x-2', true]]);
	});

	test('a hand-made binder gives a card row for a pocket naming a card and a Pokémon row for a pocket naming only a Pokémon', () => {
		const binder = {
			cols: 3,
			id: 'b',
			page_count: 1,
			rows: 3,
			slots: [
				{page: 1, placed_at: '1', position: 1, want: {card_id: 'sv01-001', catalog: 'international', name: 'Sprigatito'}},
				{page: 1, placed_at: '1', position: 2, want: {card_id: null, catalog: null, dex: 909, name: 'Fuecoco'}},
				{entry_id: 'own', page: 1, placed_at: '1', position: 3},
				{entry_id: 'sold', page: 1, placed_at: '1', position: 4},
				{empty: true, page: 1, placed_at: '1', position: 5},
			],
		};
		const doc = {cards: [{card_id: 'sv01-010', catalog: 'international', id: 'own'}, {card_id: 'sv01-020', catalog: 'international', deleted_at: '2026-01-01', id: 'sold'}]};
		const pockets = binderPockets(binder, doc);

		assert.deepEqual(pockets, [
			{cardId: 'sv01-001', catalog: 'international', filled: false, kind: 'card', name: 'Sprigatito'},
			{dex: 909, filled: false, kind: 'pokemon', name: 'Fuecoco'},
			{cardId: 'sv01-010', catalog: 'international', filled: true, kind: 'card'},
			{cardId: 'sv01-020', catalog: 'international', filled: false, kind: 'card'},
		], 'the empty pocket prints nothing; Gone is a card still to find');

		const rows = binderRows(pockets, {names: NAMES});

		assert.deepEqual(rows.map((row) => [row.kind, row.key, row.owned]), [['card', 'international|sv01-001', false], ['pokemon', 'dex:909', false], ['card', 'international|sv01-010', true], ['card', 'international|sv01-020', false]]);
		assert.equal(rows[1].name, 'Fuecoco');
	});

	test('a binder from a list gives a Pokémon row for a Pokémon pocket and a card row for a card pocket, a pocket filled by its shown copy or its pick', () => {
		const binder = {
			cols: 2,
			id: 'g',
			page_count: 2,
			rows: 2,
			rule: {order: 'dex', source: {id: 'L', kind: 'checklist'}},
			snapshot: {keys: ['dex:155', 'dex:156', 'international|sv01-001', '', 'dex:678:female'], shown: {'dex:155': 'c1', 'dex:156': 'gone', 'international|sv01-001': null}},
		};
		const doc = {binder_picks: [{binder_id: 'g', entry_id: 'c2', key: 'international|sv01-001'}], cards: [{id: 'c1'}, {id: 'c2'}]};
		const pockets = binderPockets(binder, doc);

		assert.deepEqual(pockets.map((pocket) => [pocket.kind, pocket.dex || pocket.cardId, pocket.filled]), [['pokemon', 155, true], ['pokemon', 156, false], ['card', 'sv01-001', true], ['pokemon', 678, false]]);
		assert.equal(pockets[3].form, 'female');
		assert.equal(binderRows(pockets, {names: []})[3].name, 'Pokémon #678 ♀');
	});
});

describe('Several sources in one list', () => {
	test('a Pokémon two lists share is one row, owned when either has it, and a card two sources share is one row', () => {
		const a = [pokemonRow({dex: 155, name: 'Cyndaquil', owned: false}), card('sv01-001', 'A', '001', SV, {owned: false})];
		const b = [pokemonRow({dex: 155, name: 'Cyndaquil', ownedCards: ['international|x-1'], owned: true}), pokemonRow({dex: 158, name: 'Totodile'}), card('sv01-001', 'A', '001', SV, {owned: true, rarity: 'Rare'})];
		const rows = mergeRows([a, b]);

		assert.deepEqual(rows.map((row) => [row.key, row.owned]), [['dex:155', true], ['international|sv01-001', true], ['dex:158', false]]);
		assert.ok(rows[0].ownedCards.has('international|x-1'));
		assert.equal(rows[1].rarity, 'Rare', 'a later source fills in what the first lacked');
		assert.deepEqual(countRows(rows), {missing: 1, owned: 2, total: 3});
	});

	test('Show keeps the missing, the owned, or both', () => {
		const rows = [pokemonRow({dex: 1, owned: true}), pokemonRow({dex: 2}), pokemonRow({dex: 3})];

		assert.deepEqual(showRows(rows, 'missing').map((row) => row.dex), [2, 3]);
		assert.deepEqual(showRows(rows, 'owned').map((row) => row.dex), [1]);
		assert.equal(showRows(rows, 'both').length, 3);
	});
});

describe('The wishlist fills in Pokémon rows', () => {
	const wish = (id, set, dex, number = '147') => card(id, 'Fuecoco ex', number, set, {dexIds: dex});

	test('a missing Pokémon takes the wished cards that are that Pokémon, newest set first, and an owned one takes none', () => {
		const rows = [pokemonRow({dex: 909, name: 'Fuecoco'}), pokemonRow({dex: 158, name: 'Totodile', owned: true}), pokemonRow({dex: 155, name: 'Cyndaquil'})];
		const wishes = [wish('sv01-040', SV, [909], '040'), wish('30th-147', TH, [909]), wish('sv01-099', SV, [158], '099')];
		const {attached, rows: out} = applyWishes(rows, wishes);

		assert.deepEqual(out[0].wished.map((one) => one.cardId), ['30th-147', 'sv01-040']);
		assert.deepEqual(out[1].wished, [], 'Totodile is owned, so the wish stays a wish');
		assert.deepEqual(out[2].wished, []);
		assert.equal(attached, 2);
		assert.equal(out.length, 3);
	});

	test('when the wishlist is also a source, the card that went onto a Pokémon row is not a row of its own', () => {
		const rows = [pokemonRow({dex: 909, name: 'Fuecoco'}), wish('30th-147', TH, [909]), wish('sv01-099', SV, [25], '099')];
		const wishes = rows.filter((row) => row.kind === 'card');

		assert.deepEqual(applyWishes(rows, wishes, {dropAttached: true}).rows.map((row) => row.key), ['dex:909', 'international|sv01-099']);
		assert.equal(applyWishes(rows, wishes).rows.length, 3, 'with the wishlist not a source nothing is dropped, there is nothing to drop');
	});

	test('the line names the wished card after the Pokémon', () => {
		const row = applyWishes([pokemonRow({dex: 909, name: 'Fuecoco'})], [wish('30th-147', TH, [909])]).rows[0];

		assert.equal(lineText(lineParts({row})), '#909 Fuecoco → 30th Celebration 147 Fuecoco ex');
		assert.equal(lineText(lineParts({row, wish: row.wished[0]}, {grouped: true})), '#909 Fuecoco → 147 Fuecoco ex', 'under its set heading the set is not said twice');
	});
});

describe('Sorting and headings', () => {
	const pokemon = [pokemonRow({dex: 158, name: 'Totodile', type: 'Water'}), pokemonRow({dex: 155, name: 'Cyndaquil', type: 'Fire'}), pokemonRow({dex: 909, name: 'Fuecoco', type: 'Fire'}), pokemonRow({dex: 157, name: 'Typhlosion'})];

	test('Number: Pokédex order for Pokémon rows, set then number for card rows, with headings only when both kinds are there', () => {
		assert.deepEqual(buildGroups({rows: pokemon, show: 'both', sort: 'number'}).map((group) => [group.heading, group.entries.map((item) => item.row.dex)]), [[null, [155, 157, 158, 909]]]);

		const cards = [card('30th-147', 'Fuecoco ex', '147', TH), card('sv01-010', 'B', '010', SV), card('sv01-002', 'A', '002', SV), card('base1-004', 'Charizard', '004', OLD)];

		assert.deepEqual(buildGroups({rows: cards, show: 'both', sort: 'number'})[0].entries.map((item) => item.row.cardId), ['base1-004', 'sv01-002', 'sv01-010', '30th-147'], 'the oldest set first');
		assert.deepEqual(buildGroups({rows: [...cards, pokemon[0]], show: 'both', sort: 'number'}).map((group) => group.heading), ['Pokémon', 'Cards']);
	});

	test('Name: one list by name, a Pokémon and a card by the same words', () => {
		const rows = [...pokemon, card('sv01-001', 'Abra', '001', SV)];

		assert.deepEqual(buildGroups({rows, show: 'both', sort: 'name'})[0].entries.map((item) => item.row.name), ['Abra', 'Cyndaquil', 'Fuecoco', 'Totodile', 'Typhlosion']);
	});

	test('Type: under energy headings in the stores\' order, then Trainer, Energy, then Type not known, by number within', () => {
		const rows = [
			...pokemon,
			card('sv01-190', 'Boss', '190', SV, {type: 'Trainer'}),
			card('sv01-200', 'Basic Fire', '200', SV, {type: 'Energy'}),
			card('sv01-020', 'Grassy', '020', SV, {type: 'Grass'}),
			card('sv01-021', 'Ghost', '021', SV, {type: 'Fairy'}),
			card('sv01-022', 'Windy', '022', SV, {type: 'Colorless'}),
		];
		const groups = buildGroups({rows, show: 'both', sort: 'type'});

		assert.deepEqual(groups.map((group) => group.heading), ['Grass', 'Fire', 'Water', 'Fairy', 'Colorless', 'Trainer', 'Energy', UNKNOWN_TYPE]);
		assert.deepEqual(groups[1].entries.map((item) => item.row.dex), [155, 909], 'Fire, by Pokédex number');
		assert.deepEqual(groups.at(-1).entries.map((item) => item.row.dex), [157], 'Typhlosion has no type known, and is not dropped');
	});

	test('Set: card rows under their set, newest set first, by number within', () => {
		const rows = [card('sv01-010', 'B', '010', SV), card('30th-147', 'Fuecoco ex', '147', TH), card('sv01-002', 'A', '002', SV), card('base1-004', 'Charizard', '004', OLD)];
		const groups = buildGroups({rows, show: 'both', sort: 'set'});

		assert.deepEqual(groups.map((group) => group.heading), ['30th Celebration', 'Scarlet & Violet', 'Base Set']);
		assert.deepEqual(groups[1].entries.map((item) => item.row.number), ['002', '010']);
	});
});

describe('The card expansion', () => {
	const prints = {
		155: [card('sv01-040', 'Cyndaquil', '040', SV), card('base1-053', 'Cyndaquil', '053', OLD)],
		909: [card('30th-147', 'Fuecoco ex', '147', TH), card('30th-015', 'Fuecoco ex', '015', TH), card('sv01-040', 'Cyndaquil', '040', SV)],
	};
	const expand = {printsOf: (dex) => prints[dex] || []};
	const rows = [pokemonRow({dex: 909, name: 'Fuecoco'}), pokemonRow({dex: 155, name: 'Cyndaquil'}), pokemonRow({dex: 156, name: 'Quilava'})];

	test('each missing Pokémon becomes its cards under set headings, and a Pokémon with no card in the sets goes last under Not in these sets', () => {
		const groups = buildGroups({expand, rows, show: 'missing', sort: 'set'});

		assert.deepEqual(groups.map((group) => group.heading), ['30th Celebration', 'Scarlet & Violet', 'Base Set', NOT_IN_SETS]);
		assert.deepEqual(groups[0].entries.map((item) => item.row.number), ['015', '147']);
		assert.deepEqual(groups[1].entries.map((item) => item.row.cardId), ['sv01-040'], 'a card two Pokémon rows bring is one line');
		assert.deepEqual(groups.at(-1).entries.map((item) => item.row.dex), [156]);
		assert.equal(groups.at(-1).entries[0].row.kind, 'pokemon');
		assert.equal(listText({counts: countRows(rows), groups, names: ['Johto'], show: 'missing', sort: 'set'}).includes(`${NOT_IN_SETS.toUpperCase()}\n${MISSING_BOX} #156 Quilava`), true);
	});

	test('with Both, an owned Pokémon\'s cards show owned or not one by one; with Owned, only its owned cards', () => {
		const owned = [pokemonRow({dex: 909, name: 'Fuecoco', owned: true, ownedCards: ['international|30th-147']})];
		const both = buildGroups({expand, rows: owned, show: 'both', sort: 'set'});

		assert.deepEqual(both[0].entries.map((item) => [item.row.number, item.row.owned]), [['015', false], ['147', true]]);

		const only = buildGroups({expand, rows: owned, show: 'owned', sort: 'set'});

		assert.deepEqual(only.map((group) => [group.heading, group.entries.map((item) => item.row.number)]), [['30th Celebration', ['147']]]);
	});

	test('a Pokémon owned in some card counts as owned and disappears from Missing', () => {
		const owned = [pokemonRow({dex: 909, name: 'Fuecoco', owned: true, ownedCards: ['international|sv01-040']})];

		assert.deepEqual(buildGroups({expand, rows: owned, show: 'missing', sort: 'set'}), []);
	});

	test('a Pokémon row with a wished card files under the wished card\'s set and does not expand', () => {
		const wished = applyWishes(rows, [card('sv01-040', 'Cyndaquil', '040', SV, {dexIds: [155]})]).rows;
		const groups = buildGroups({expand, rows: wished, show: 'missing', sort: 'set'});
		const sv = groups.find((group) => group.heading === 'Scarlet & Violet');

		assert.ok(sv.entries.some((item) => item.row.dex === 155 && item.wish && item.wish.cardId === 'sv01-040'));
		assert.equal(groups.find((group) => group.heading === 'Base Set'), undefined, 'Cyndaquil is not expanded to its Base Set print');
		assert.ok(groups.find((group) => group.heading === '30th Celebration'), 'Fuecoco, with no wish, expands');
	});

	test('with no expansion (no Pokémon source) a card list sorts by set as it is', () => {
		const cards = [card('sv01-002', 'A', '002', SV)];

		assert.equal(buildGroups({expand: null, rows: cards, show: 'both', sort: 'set'})[0].heading, 'Scarlet & Violet');
	});
});

describe('A Pokémon\'s type', () => {
	test('is its newest card\'s that has one, and none when no card has', () => {
		const types = {a: 'Grass', b: 'Fire', c: ''};
		const dates = {a: '2020-01-01', b: '2024-01-01', c: '2026-01-01', d: '2027-01-01'};
		const release = (id) => dates[id];

		assert.equal(pokemonType(['a', 'b', 'c', 'd'], types, release), 'Fire', 'the newest card with a type known');
		assert.equal(pokemonType(['c', 'd'], types, release), '');
		assert.equal(pokemonType([], types, release), '');
	});

	test('the dex index lists a TAG TEAM card under each of its numbers', () => {
		const index = dexIndex({'tt-1': [6, 25], 'tt-2': [25], 'tr-1': []});

		assert.deepEqual(index.get(25), ['tt-1', 'tt-2']);
		assert.deepEqual(index.get(6), ['tt-1']);
	});

	test('the type map keeps a card\'s first energy, else Trainer or Energy, else nothing', () => {
		const map = typesMapFrom({data: {cards: [
			{category: 'Pokemon', id: 'a', types: ['Fire']},
			{category: 'Pokemon', id: 'b', types: ['Water', 'Fire']},
			{category: 'Trainer', id: 'c', types: null},
			{category: 'Energy', id: 'd', types: []},
			{category: 'Pokemon', id: 'e', types: null},
		]}});

		assert.deepEqual(map, {a: 'Fire', b: 'Water', c: 'Trainer', d: 'Energy', e: ''});
		assert.throws(() => typesMapFrom({data: {}}), /no card list/);
	});
});

describe('Copy as text', () => {
	test('the title in capitals with the counts, headings in capitals, an empty box for missing and a filled one for owned', () => {
		const rows = [pokemonRow({dex: 155, name: 'Cyndaquil', type: 'Fire'}), pokemonRow({dex: 156, name: 'Quilava', type: 'Fire'}), pokemonRow({dex: 158, name: 'Totodile', owned: true, type: 'Water'})];
		const counts = countRows(rows);
		const groups = buildGroups({rows, show: 'missing', sort: 'type'});

		assert.equal(listText({counts, groups, names: ['Johto', 'Unova'], show: 'missing', sort: 'type'}), [
			'JOHTO + UNOVA: MISSING (2 of 3)',
			'FIRE',
			`${MISSING_BOX} #155 Cyndaquil`,
			`${MISSING_BOX} #156 Quilava`,
		].join('\n'));
		assert.equal(listText({counts, groups: buildGroups({rows, show: 'both', sort: 'type'}), names: ['Johto'], show: 'both', sort: 'type'}), [
			'JOHTO (1 owned, 2 missing of 3)',
			'FIRE',
			`${MISSING_BOX} #155 Cyndaquil`,
			`${MISSING_BOX} #156 Quilava`,
			'',
			'WATER',
			`${OWNED_BOX} #158 Totodile`,
		].join('\n'));
	});

	test('a card row carries its number, name, and a tag: set code and rarity, or the rarity alone under its set heading', () => {
		const row = card('30th-147', 'Fuecoco ex', '147', TH, {rarity: 'Special illustration rare'});

		assert.equal(lineText(lineParts({row})), '147 Fuecoco ex · 30C · SIR');
		assert.equal(lineText(lineParts({row}, {grouped: true})), '147 Fuecoco ex · SIR');
		assert.equal(rarityTag('Illustration rare'), 'IR');
		assert.equal(rarityTag('Radiant Rare'), 'Radiant Rare', 'a rarity with no short name prints as TCGdex says it');
		assert.equal(rarityTag(null), '');
	});

	test('the title, and the counts for each Show', () => {
		const counts = {missing: 212, owned: 139, total: 351};

		assert.equal(listTitle(['Johto', 'Unova'], 'missing'), 'Johto + Unova: missing');
		assert.equal(listTitle(['Johto'], 'both'), 'Johto');
		assert.equal(countsText(counts, 'missing'), '212 missing of 351');
		assert.equal(countsText(counts, 'owned'), '139 owned of 351');
		assert.equal(countsText(counts, 'both'), '139 owned, 212 missing of 351');
	});
});

describe('Columns', () => {
	test('Auto picks four columns for short Pokémon rows and two for long card names with set codes', () => {
		const pokemonList = [pokemonRow({dex: 909, name: 'Fuecoco'}), pokemonRow({dex: 987, name: 'Flutter Mane'})];
		const longList = [card('sv01-100', 'Professor Sada\'s Vitality', '100', SV, {rarity: 'Special illustration rare'})];

		assert.equal(autoColumns(buildGroups({rows: pokemonList, show: 'both', sort: 'number'})), 4);
		assert.equal(autoColumns(buildGroups({rows: longList, show: 'both', sort: 'number'})), 2);
		assert.equal(autoColumns(buildGroups({rows: [card('sv01-100', 'Charizard ex', '100', SV)], show: 'both', sort: 'set'}), {grouped: true}), 4, 'under a set heading the code is not on the line');
		assert.equal(columnsFor('3', []), 3);
		assert.equal(columnsFor('auto', buildGroups({rows: pokemonList, show: 'both', sort: 'number'})), 4);
	});
});

describe('the In sets default', () => {
	const serie = (id, started, rank) => ({id, rank, sets: [{id: `${id}1`}, {id: `${id}2`}], started});

	test('takes the two series that started last, not the ones with the newest set', () => {
		// McDonald's Collection started in 2011 and gets a yearly set, which
		// may be the newest set of all (checked on TCGdex 2026-12-09).
		const series = [serie('mc', '2011-06-17', 0), serie('me', '2025-09-25', 1), serie('sv', '2023-03-31', 5), serie('swsh', '2019-11-15', 40)];

		assert.deepEqual(defaultSetIds(series), ['me1', 'me2', 'sv1', 'sv2']);
	});

	test('puts a series with no start date after the dated ones, and copes with no list', () => {
		assert.deepEqual(defaultSetIds([serie('x', null, 0), serie('sv', '2023-03-31', 5), serie('swsh', '2019-11-15', 40)]), ['sv1', 'sv2', 'swsh1', 'swsh2']);
		assert.deepEqual(defaultSetIds([serie('x', null, 3), serie('y', null, 1)]), ['y1', 'y2', 'x1', 'x2']);
		assert.deepEqual(defaultSetIds([]), []);
		assert.deepEqual(defaultSetIds(null), []);
	});
});

describe('Sort Type with Pokémon of several types', () => {
	const types = {'a-1': 'Fire', 'b-1': 'Darkness', 'c-1': 'Fire', 'd-1': 'Trainer', 'e-1': ''};

	test('a Pokémon has every energy type its cards come in, in energy order, and no Trainer or unknown', () => {
		assert.deepEqual(pokemonTypes(['b-1', 'a-1', 'c-1', 'd-1', 'e-1', 'zz'], types), ['Fire', 'Darkness']);
		assert.deepEqual(pokemonTypes(['d-1', 'e-1'], types), []);
		assert.deepEqual(pokemonTypes([], null), []);
	});

	test('a Pokémon is listed under each of its types, naming the others, and counted once', () => {
		const charizard = pokemonRow({dex: 6, name: 'Charizard', owned: false, type: 'Fire'});
		const fuecoco = pokemonRow({dex: 909, name: 'Fuecoco', owned: false, type: 'Fire'});
		const lonely = pokemonRow({dex: 132, name: 'Ditto', owned: false, type: 'Colorless'});
		const several = {6: ['Fire', 'Darkness'], 909: ['Fire'], 132: []};
		const groups = buildGroups({rows: [charizard, fuecoco, lonely], show: 'missing', sort: 'type', typesOf: (row) => several[row.dex]});
		const shown = groups.map((group) => [group.heading, group.entries.map((item) => lineText(lineParts(item)))]);

		assert.deepEqual(shown, [
			['Fire', ['#006 Charizard · also Darkness', '#909 Fuecoco']],
			['Darkness', ['#006 Charizard · also Fire']],
			['Colorless', ['#132 Ditto']],
		]);
		assert.deepEqual(countRows([charizard, fuecoco, lonely]), {missing: 3, owned: 0, total: 3});
	});
});
