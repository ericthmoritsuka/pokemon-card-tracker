// The Japanese print of a card found as its English one
// (js/scan/asian-print.js), and the tray leaving "Looking it up…" whatever
// the answer (js/scan/session.js applyPrint). Records as TCGdex had them on
// 2026-12-23, cut to the fields read.
//
// Run: node --test tests/scan-asian-print.test.mjs

import assert from 'node:assert/strict';
import {describe, test} from 'node:test';

import {asianPrint, printFit, printsPath} from '../js/scan/asian-print.js';
import * as S from '../js/scan/session.js';

const AT = '2026-12-23T20:00:00.000Z';
const ME06 = {cardCount: {official: 103, total: 141}, id: 'me06', name: 'Delta Reign'};
const M6 = {cardCount: {official: 76, total: 113}, id: 'M6', name: 'ストームエメラルダ'};
const M2 = {cardCount: {official: 80, total: 116}, id: 'M2', name: 'インフェルノX'};
const attack = (cost, damage) => ({cost, damage});
const pokemon = (id, set, name, hp, illustrator, rarity, attacks) => ({attacks, category: 'Pokemon', hp, id, illustrator, localId: id.split('-').pop(), name, rarity, set});
const trainer = (id, set, name, illustrator, rarity, trainerType) => ({category: 'Trainer', id, illustrator, localId: id.split('-').pop(), name, rarity, set, trainerType});

const RECORDS = [
	pokemon('me06-001', ME06, 'Heracross', 130, 'Satoshi Ito', 'Common', [attack(['Grass'], '20'), attack(['Grass', 'Grass', 'Colorless'], '130')]),
	pokemon('M6-001', M6, 'ヘラクロス', 130, 'Satoshi Ito', 'Common', [attack(['Grass'], 20), attack(['Grass', 'Grass', 'Colorless'], 130)]),
	// The same illustrator and HP, another Pokémon.
	pokemon('M2-050', M2, 'ケンタロス', 130, 'Satoshi Ito', 'Common', [attack(['Colorless', 'Colorless'], 60)]),
	// TCGdex lists no attack on the English one.
	pokemon('me06-080', ME06, 'Azurill', 30, 'TOMATO MARKET', 'Common', undefined),
	pokemon('M6-054', M6, 'ルリリ', 30, 'TOMATO MARKET', 'Common', [attack([], null)]),
	trainer('me06-094', ME06, 'Legendary Pyroduct', 'akagi', 'Uncommon', 'Stadium'),
	trainer('M6-075', M6, '伝説の溶岩洞', 'akagi', 'Uncommon', 'Stadium'),
	trainer('M6-076', M6, '伝説の溶岩洞', 'akagi', 'Uncommon', 'Stadium'),
	trainer('me06-103', ME06, 'Zinnia\'s Trust', 'GIDORA', 'Uncommon', 'Supporter'),
	trainer('M6-069', M6, 'ヒガナの信頼', 'GIDORA', 'Uncommon', 'Supporter'),
	trainer('M2-076', M2, 'ギーマの一手', 'GIDORA', 'Uncommon', 'Supporter'),
	pokemon('me06-012', ME06, 'Sprigatito', 70, 'Makura Tami', 'Common', [attack(['Grass'], '20')]),
];
const DATES = {M2: '2025-09-26', M6: '2026-07-31', me06: '2026-11-06'};
const byId = (id) => RECORDS.find((record) => record.id === id) || null;

function fakeApi() {
	const asked = [];

	return {
		asked,
		cardDetail: async (lang, id) => byId(id),
		list: async (path) => {
			asked.push(path);

			const [catalog, query] = path.split('/cards?');
			const filters = query.split('&').map((part) => part.split('=eq:')).map(([field, value]) => [field, decodeURIComponent(value)]);

			assert.equal(catalog, 'ja');

			return RECORDS.filter((record) => record.set !== ME06 && filters.every(([field, value]) => String(record[field]) === value)).map(({id, localId, name}) => ({id, localId, name}));
		},
		setDetail: async (lang, id) => ({id, releaseDate: DATES[id]}),
	};
}

const tile = (id) => ({catalog: 'international', id, image: null, lang: 'en', localId: id.split('-').pop(), name: byId(id).name, official: 103, setId: 'me06', setName: 'Delta Reign'});

describe('the Japanese print of an English card', () => {
	test('a Pokémon is found by its illustrator, HP, and attacks, and is sure', async () => {
		const api = fakeApi();
		const found = await asianPrint(tile('me06-001'), 'ko', {api});

		assert.deepEqual(api.asked, ['ja/cards?illustrator=eq:Satoshi%20Ito&category=eq:Pokemon&hp=eq:130']);
		assert.deepEqual([found.card.id, found.card.lang, found.sure, found.candidates.length], ['M6-001', 'ja', true, 1]);
	});

	test('with no attack listed on one side it is offered, to check', async () => {
		const found = await asianPrint(tile('me06-080'), 'ko', {api: fakeApi()});

		assert.deepEqual([found.card.id, found.sure], ['M6-054', false]);
		assert.ok(found.why);
	});

	test('two prints of one set are both offered, and a number read chooses', async () => {
		const both = await asianPrint(tile('me06-094'), 'ko', {api: fakeApi()});

		assert.deepEqual([both.card, both.candidates.map((c) => c.id)], [null, ['M6-075', 'M6-076']]);

		const one = await asianPrint(tile('me06-094'), 'ko', {api: fakeApi(), number: {number: '76'}});

		assert.deepEqual([one.card.id, one.numbered, one.sure], ['M6-076', true, true]);
	});

	test('a Trainer that fits in two sets shows the English set\'s own, to check', async () => {
		const found = await asianPrint(tile('me06-103'), 'ja', {api: fakeApi()});

		assert.deepEqual([found.card.id, found.sure, found.candidates.length], ['M6-069', false, 2]);
	});

	test('none, for a card with no Japanese print or one not Western', async () => {
		assert.equal((await asianPrint(tile('me06-012'), 'ko', {api: fakeApi()})).card, null);
		assert.equal((await asianPrint({...tile('me06-001'), lang: 'ja'}, 'zh-tw', {api: fakeApi()})).card, null);
	});

	test('another illustrator, HP, or attack is another card', () => {
		const english = byId('me06-001');
		const asian = byId('M6-001');

		assert.equal(printFit(english, asian).firm, true);
		assert.equal(printFit(english, {...asian, illustrator: 'akagi'}), null);
		assert.equal(printFit(english, {...asian, hp: 120}), null);
		assert.equal(printFit(english, byId('M2-050')), null);
		assert.match(printsPath('ja', byId('me06-103')), /trainerType=eq:Supporter&rarity=eq:Uncommon$/);
	});
});

function tray(id = 'me06-001', {sure = true} = {}) {
	const session = S.newSession(AT, 's1');
	const item = S.addCapture(session, {at: AT, id: 'i1'});
	const candidate = {...tile(id), category: 'Pokemon'};

	S.applyPicture(session, 'i1', {candidates: [candidate], card: candidate, groupLangs: ['en'], sure}, AT);
	S.applyVariants(session, 'i1', id, [], AT);

	return {item, session};
}

const JA = {catalog: 'ja', id: 'M6-001', lang: 'ja', localId: '001', name: 'ヘラクロス', setId: 'M6'};

describe('the tray always leaves "Looking it up…"', () => {
	test('on the print found', () => {
		const {item, session} = tray();

		assert.equal(S.setLanguage(session, 'i1', 'ko', 'hand', AT), true);
		assert.equal(S.blocker(item), 'rematch');
		S.applyPrint(session, 'i1', {candidates: [JA], card: JA, sure: true}, AT);
		S.applyVariants(session, 'i1', 'M6-001', [], AT);
		assert.deepEqual([S.blocker(item), item.card.catalog, item.language, item.printOf], [null, 'ja', 'ko', 'me06']);
	});

	test('a picture that was not sure leaves the print to check, unless its number was read', () => {
		for (const [numbered, blocker] of [[false, 'unsure'], [true, null]]) {
			const {item, session} = tray('me06-001', {sure: false});

			S.setLanguage(session, 'i1', 'ko', 'hand', AT);
			S.applyPrint(session, 'i1', {candidates: [JA], card: JA, numbered, sure: true}, AT);
			S.applyVariants(session, 'i1', 'M6-001', [], AT);
			assert.equal(S.blocker(item), blocker);
		}
	});

	test('on none, or a look-up that failed, with the search and Add by hand', () => {
		for (const [found, why] of [[null, /^No print of Heracross/], [{failed: true}, /could not be looked up/]]) {
			const {item, session} = tray();

			S.setLanguage(session, 'i1', 'ko', 'hand', AT);
			S.applyPrint(session, 'i1', found, AT);
			assert.equal(S.blocker(item), 'unmatched');
			assert.match(item.why, why);
			assert.equal(item.hand.language, 'ko');
			assert.equal(S.setLanguage(session, 'i1', 'pt', 'hand', AT), true, 'another language looks the card up again');
			assert.equal(S.setLanguage(session, 'i1', 'en', 'hand', AT), false, 'once');
		}
	});
});

describe('a Korean pick carries to the next cards with no Latin label', () => {
	const none = {code: null, confidence: 0, text: ''};
	const label = (last, answer, {before = 'me06', category = 'Pokemon', page = false} = {}) => {
		const {item, session} = tray();

		// The card before it in the tray, found in Korean from this English set.
		Object.assign(S.addCapture(session, {at: AT, id: 'i0'}), {language: 'ko', printOf: before});

		if (last) {
			S.rememberPick(session, last);
		}

		item.page = page || undefined;
		S.defaultLanguage(session, 'i1', 'pt', AT, {asian: S.pickedAsian(session)});
		S.applyLabel(session, 'i1', answer, AT, {asian: S.pickedAsian(session), category, western: 'pt'});

		return item.language;
	};

	test('Korean picked last, no Latin text: Korean', () => assert.equal(label('ko', none), 'ko'));
	test('nothing picked, or Portuguese last: Portuguese', () => {
		assert.equal(label(null, none), 'pt');
		assert.equal(label('pt', none), 'pt');
	});
	test('Korean picked on a card of another set: Portuguese', () => assert.equal(label('ko', none, {before: 'me04'}), 'pt'));
	test('a Portuguese label read: Portuguese', () => assert.equal(label('ko', {code: 'pt', confidence: 1, text: 'Fraqueza'}), 'pt'));
	test('a Trainer, or a binder pocket, says nothing: Portuguese', () => {
		assert.equal(label('ko', none, {category: 'Trainer'}), 'pt');
		assert.equal(label('ko', none, {page: true}), 'pt');
	});
});

// A copy whose language is changed by hand (js/copy-print.js) was not looked
// up by its picture first, so a print with an image counts as much as one
// without: skipping it would call the other card certain.
test('pictured: every print counts, with an image or not, the same Pokémon first and never another', async () => {
	const base = {attacks: [attack(['Water'], 30)], category: 'Pokemon', hp: 110, illustrator: 'Shin Nagasawa', rarity: 'Common'};
	const all = {
		'M2-041': {...base, dexId: [369], id: 'M2-041', localId: '041', name: 'ジーランス', set: M2},
		'M2-050': {...base, dexId: [128], id: 'M2-050', localId: '050', name: 'ケンタロス', set: M2},
		'me02-041': {...base, dexId: [369], id: 'me02-041', localId: '041', name: 'Relicanth', set: {cardCount: {official: 94}, id: 'me02', name: 'Phantasmal Flames'}},
	};
	const paths = [];
	const api = {
		cardDetail: async (lang, id) => all[id] || null,
		list: async (path) => {
			paths.push(path);

			return path.includes('dexId') ? [{id: 'M2-041', image: 'x'}] : [{id: 'M2-050'}, {id: 'M2-041', image: 'x'}];
		},
		setDetail: async (lang, id) => ({id, releaseDate: id === 'M2' ? '2025-09-26' : '2025-11-14'}),
	};
	const found = await asianPrint({id: 'me02-041', lang: 'en'}, 'ko', {api, pictured: true});

	assert.deepEqual([found.sure, found.candidates.map((c) => c.id)], [true, ['M2-041']]);
	assert.ok(paths.some((path) => path.endsWith('&dexId=eq:369')));
});
