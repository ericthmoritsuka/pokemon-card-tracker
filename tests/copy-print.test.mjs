// Changing a copy's language to one of another card's (js/copy-print.js): the
// card it moves to, the finish it keeps, and what changes on the copy; the
// photos and notes that go along (js/card-info.js infoMove); and a HOTARU
// picture left over from the card it was on (js/shop.js anothersPicture).
//
// Run: node --test tests/copy-print.test.mjs

import assert from 'node:assert/strict';
import {describe, test} from 'node:test';

import {infoMove} from '../js/card-info.js';
import {carriedFinish, favoriteOn, findPrints, keptIn, moveFields, printKeyOf, printNumber} from '../js/copy-print.js';
import {westernPrints} from '../js/scan/asian-print.js';
import {anothersPicture} from '../js/shop.js';

const print = (id, lang, more = {}) => ({id, image: null, lang, localId: id.split('-')[1], name: id, official: 80, setName: 'Set', ...more});

function fakeApi({asian = {candidates: [], card: null, sure: false}, cards = [], records = {}, twin = null, twins = [], twinsOf = {}, western = []} = {}) {
	const asked = [];

	return {
		asianPrint: async (card, language) => {
			asked.push(['asian', card.id, language]);

			return asian;
		},
		asked,
		cardDetail: async (lang, id) => records[id] || null,
		ensureTwin: async () => ({candidates: twins, twin}),
		listCards: async () => cards,
		loadTwins: async () => {},
		twinState: ({card_id: id}) => ({twin: twinsOf[id] ? {id: twinsOf[id]} : null}),
		westernPrints: async (catalog, id) => {
			asked.push(['western', catalog, id]);

			return {candidates: western};
		},
	};
}

describe('findPrints', () => {
	test('a language the record already holds needs no other card', async () => {
		assert.equal(keptIn('international', 'en'), true);
		assert.equal(keptIn('ja', 'ko'), true);
		assert.equal(keptIn('international', 'ko'), false);
		assert.deepEqual(await findPrints({cardId: 'me02-041', catalog: 'international', language: 'en'}, {api: fakeApi()}), {prints: [], sure: false});
	});

	test('one certain Japanese print is sure, and Korean uses it', async () => {
		const ja = print('M2-041', 'ja');
		const found = await findPrints({cardId: 'me02-041', catalog: 'international', language: 'ko'}, {api: fakeApi({asian: {candidates: [ja], card: ja, sure: true}})});

		assert.equal(found.sure, true);
		assert.deepEqual([found.prints[0].catalog, found.prints[0].id, printNumber(found.prints[0])], ['ja', 'M2-041', '041/80']);
	});

	test('several, or one not certain, are offered and never sure', async () => {
		const several = await findPrints({cardId: 'me02-041', catalog: 'international', language: 'ja'}, {api: fakeApi({asian: {candidates: [print('M2-041', 'ja'), print('M2-095', 'ja')], card: null, sure: true}})});

		assert.deepEqual([several.sure, several.prints.length], [false, 2]);

		const unsure = await findPrints({cardId: 'me02-041', catalog: 'international', language: 'ja'}, {api: fakeApi({asian: {candidates: [print('M2-041', 'ja')], card: print('M2-041', 'ja'), sure: false}})});

		assert.deepEqual([unsure.sure, unsure.prints.length], [false, 1]);
	});

	test('a Japanese card already owned and matched to this one comes before any lookup', async () => {
		const api = fakeApi({
			cards: [{card_id: 'M2-041', catalog: 'ja'}, {card_id: 'M9-001', catalog: 'ja'}],
			records: {'M2-041': {id: 'M2-041', localId: '041', name: 'ジーランス', set: {cardCount: {official: 80}, id: 'M2', name: 'インフェルノX'}}},
			twinsOf: {'M2-041': 'me02-041', 'M9-001': 'other-1'},
		});
		const found = await findPrints({cardId: 'me02-041', catalog: 'international', language: 'ko'}, {api});

		assert.deepEqual([found.sure, found.prints.map((one) => [one.id, one.name, one.setName, one.official])], [true, [['M2-041', 'ジーランス', 'インフェルノX', 80]]]);
		assert.deepEqual(api.asked, []);
	});

	test('back from Japanese: the known print is sure, one found by illustrator is not', async () => {
		const records = {'M2-041': {id: 'M2-041'}};
		const known = await findPrints({cardId: 'M2-041', catalog: 'ja', language: 'pt'}, {api: fakeApi({records, twin: {id: 'me02-041', name: 'Relicanth'}})});

		assert.deepEqual([known.sure, printKeyOf(known.prints[0])], [true, 'international|me02-041']);

		const guessed = await findPrints({cardId: 'M2-041', catalog: 'ja', language: 'en'}, {api: fakeApi({records, western: [print('me02-041', 'en')]})});

		assert.deepEqual([guessed.sure, guessed.prints.map((one) => one.id)], [false, ['me02-041']]);
	});

	test('between two Asian catalogs it goes by the international print, never sure', async () => {
		const zh = print('CS1-041', 'zh-tw');
		const api = fakeApi({asian: {candidates: [zh], card: zh, sure: true}, records: {'M2-041': {id: 'M2-041'}}, twin: {id: 'me02-041', name: 'Relicanth'}});
		const found = await findPrints({cardId: 'M2-041', catalog: 'ja', language: 'zh-tw'}, {api});

		assert.deepEqual([found.sure, found.prints[0].catalog, api.asked], [false, 'zh-tw', [['asian', 'me02-041', 'zh-tw']]]);
	});

	test('nothing found is no print, and TCGdex out of reach throws', async () => {
		assert.deepEqual(await findPrints({cardId: 'a-1', catalog: 'international', language: 'ko'}, {api: fakeApi()}), {prints: [], sure: false});
		await assert.rejects(findPrints({cardId: 'a-1', catalog: 'international', language: 'ko'}, {api: {...fakeApi(), asianPrint: async () => {
			throw new Error('down');
		}}}), /down/);
	});
});

test('westernPrints: the English card with the same illustrator, HP, and attacks, released near it', async () => {
	const attacks = [{cost: ['Grass'], damage: '20'}];
	const card = (id, set, more = {}) => ({attacks, category: 'Pokemon', hp: 130, id, illustrator: 'Satoshi Ito', localId: id.split('-')[1], name: id, rarity: 'Common', set, ...more});
	const EN = {cardCount: {official: 103}, id: 'me06', name: 'Delta Reign'};
	const OLD = {cardCount: {official: 100}, id: 'xy1', name: 'XY'};
	const all = {
		'M6-001': card('M6-001', {id: 'M6'}, {dexId: [214]}),
		'me06-001': card('me06-001', EN),
		'me06-002': card('me06-002', EN, {attacks: [{cost: ['Fire'], damage: '90'}]}),
		// Another Pokémon that fits in everything else.
		'me06-003': card('me06-003', EN, {dexId: [25]}),
		'xy1-001': card('xy1-001', OLD),
	};
	const dates = {M6: '2026-07-31', me06: '2026-11-06', xy1: '2014-02-05'};
	const api = {
		cardDetail: async (lang, id) => all[id] || null,
		list: async (path) => {
			assert.match(path, /^en\/cards\?/);

			return ['me06-001', 'me06-002', 'me06-003', 'xy1-001'].map((id) => ({id}));
		},
		setDetail: async (lang, id) => ({id, releaseDate: dates[id]}),
	};
	const {candidates} = await westernPrints('ja', 'M6-001', {api});

	assert.deepEqual(candidates.map((one) => [one.id, one.setName, one.official]), [['me06-001', 'Delta Reign', 103]]);
	assert.deepEqual(await westernPrints('ja', 'missing', {api}), {candidates: []});
});

describe('carriedFinish', () => {
	const from = [{label: 'Reverse holo', value: 'v-rev', variant: {type: 'reverse'}}, {label: 'Holo, Cosmos', value: 'v-cosmos', variant: {foil: 'cosmos', type: 'holo'}}];

	test('no finish stays none, and is not lost', () => {
		assert.deepEqual(carriedFinish('', from, [], 'ja'), {lost: false, value: ''});
	});

	test('a plain finish always stays: the new card\'s own, or the plain word', () => {
		assert.deepEqual(carriedFinish('v-rev', from, [{label: 'Reverse holo', value: 'ja-rev', variant: {type: 'reverse'}}], 'ja'), {lost: false, value: 'ja-rev'});

		const word = carriedFinish('v-rev', from, [], 'ja');

		assert.equal(word.lost, false);
		assert.ok(word.value);
		assert.equal(carriedFinish(word.value, from, from, 'international').value, 'v-rev', 'and back again');
	});

	test('a pattern stays when the new card lists the same one, else it is lost', () => {
		assert.deepEqual(carriedFinish('v-cosmos', from, [{label: 'Holo, Cosmos', value: 'ja-cosmos', variant: {foil: 'cosmos', type: 'holo'}}], 'ja'), {lost: false, value: 'ja-cosmos'});
		assert.deepEqual(carriedFinish('v-cosmos', from, [], 'ja'), {lost: true, value: ''});
	});
});

test('moveFields: the card, and only the other card\'s facts cleared; the copy keeps its star unless the new card has copies', () => {
	const entry = {card_id: 'me02-041', catalog: 'international', for_sale: true, id: 'c1', is_favorite: true, name_local: null, price_manual: 12, storage: 'Box 1'};
	const to = {catalog: 'ja', id: 'M2-041'};

	assert.deepEqual(moveFields(entry, {print: to}), {card_id: 'M2-041', catalog: 'ja', for_sale: null, price_manual: null});
	assert.equal(moveFields(entry, {favorite: false, print: to}).is_favorite, false);
	assert.equal('is_favorite' in moveFields(entry, {favorite: true, print: to}), false);
	assert.deepEqual(moveFields(entry, {fields: {name_local: 'Zelda', number_local: '7', print_of: 'international|me02-041'}, print: {catalog: 'custom', id: 'custom-1'}}), {
		card_id: 'custom-1',
		catalog: 'custom',
		for_sale: null,
		name_local: 'Zelda',
		number_local: '7',
		price_manual: null,
		print_of: 'international|me02-041',
	});

	const cards = [{card_id: 'M2-041', catalog: 'ja', is_favorite: true}, {card_id: 'M2-042', catalog: 'ja', deleted_at: 'x', is_favorite: true}];

	assert.equal(favoriteOn(cards, to), true);
	assert.equal(favoriteOn(cards, {catalog: 'ja', id: 'M2-042'}), null);
});

describe('infoMove', () => {
	const copy = (id, more = {}) => ({card_id: 'me02-041', catalog: 'international', id, language: 'pt', ...more});
	const record = (id, more = {}) => ({id, notes: 'Bought in Recife', photos: [], ...more});
	const FROM = 'international~me02-041~pt';
	const to = {card_id: 'M2-041', catalog: 'ja', language: 'ko'};

	test('its only copy takes them along', () => {
		assert.equal(infoMove([copy('a')], [record(FROM)], ['a'], to), 'goes');
		assert.equal(infoMove([copy('a'), copy('b', {language: 'en'}), copy('c', {deleted_at: 'x'})], [record(FROM)], ['a'], to), 'goes');
	});

	test('another copy left there keeps them', () => {
		assert.equal(infoMove([copy('a'), copy('b')], [record(FROM)], ['a'], to), 'stays');
	});

	test('a card with its own is never written over', () => {
		assert.equal(infoMove([copy('a')], [record(FROM), record('ja~M2-041~ko', {notes: 'Mine'})], ['a'], to), 'kept');
		assert.equal(infoMove([copy('a')], [record(FROM), record('ja~M2-041~ko', {deleted_at: 'x'})], ['a'], to), 'goes', 'a retired record holds nothing');
	});

	test('nothing to move, or no move, is null', () => {
		assert.equal(infoMove([copy('a')], [record(FROM, {notes: ' '})], ['a'], to), null);
		assert.equal(infoMove([copy('a')], [], ['a'], to), null);
		assert.equal(infoMove([copy('a')], [record(FROM)], ['a'], copy('a')), null);
	});
});

test('anothersPicture: only a TCGdex picture of a different card, when the group has its own to send', () => {
	const group = {card_id: 'M2-041', pictureBase: 'https://assets.tcgdex.net/ja/M/M2/041'};

	assert.equal(anothersPicture('tcgdex/pt/me/me02/041.webp', group), true);
	assert.equal(anothersPicture('tcgdex/ja/M/M2/041.webp', group), false);
	assert.equal(anothersPicture('tcgdex/ko/M/M2/041.webp', group), false, 'the same card in another language');
	assert.equal(anothersPicture('own/p1.webp', group), false, 'a photo of the person\'s own');
	assert.equal(anothersPicture('tcgdex/pt/me/me02/041.webp', {card_id: 'M2-041'}), false, 'nothing to put in its place');
	assert.equal(anothersPicture(null, group), false);
});
