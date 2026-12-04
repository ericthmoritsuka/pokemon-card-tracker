// New copies start in Near Mint and Portuguese (js/copy-defaults.js, Eric,
// 2026-12-04): the shared rule, the monprice import's new copies, and the
// scanner's starting condition and session-only language picks
// (js/scan/session.js).

import assert from 'node:assert/strict';
import {describe, test} from 'node:test';

import {DEFAULT_CONDITION, DEFAULT_LANGUAGE, startLanguage, withCopyDefaults} from '../js/copy-defaults.js';
import {planImport} from '../js/collection.js';
import * as S from '../js/scan/session.js';

const AT = '2026-12-04T10:00:00.000Z';

describe('the defaults', () => {
	test('Near Mint and Portuguese (pt)', () => {
		assert.equal(DEFAULT_CONDITION, 'Near Mint');
		assert.equal(DEFAULT_LANGUAGE, 'pt');
		assert.ok(S.CONDITIONS.includes(DEFAULT_CONDITION));
	});

	test('a catalog that offers Portuguese starts in it; one that does not keeps its fallback', () => {
		assert.equal(startLanguage('international', 'en'), 'pt');
		assert.equal(startLanguage('custom', 'en'), 'pt');
		assert.equal(startLanguage('ja', 'ja'), 'ja');
		assert.equal(startLanguage('ko', 'ko'), 'ko');
		assert.equal(startLanguage('zh-tw', null), null);
	});

	test('only missing values are filled', () => {
		assert.deepEqual(withCopyDefaults({card_id: 'sv01-001', catalog: 'international'}), {card_id: 'sv01-001', catalog: 'international', condition: 'Near Mint', language: 'pt'});
		assert.deepEqual(withCopyDefaults({catalog: 'international', condition: 'Damaged', language: 'en'}), {catalog: 'international', condition: 'Damaged', language: 'en'});
		assert.deepEqual(withCopyDefaults({catalog: 'ja', condition: null, language: null}), {catalog: 'ja', condition: 'Near Mint', language: null}, 'a Japanese record gets no Portuguese');
	});
});

describe('monprice import', () => {
	const row = (n, fields = {}) => ({card_id: `sv01-00${n}`, catalog: 'international', import_key: `monprice|sv01_int_${n}|en|NORMAL|0`, language: 'en', language_source: 'import', variant_id: 'normal', ...fields});

	test('a new copy starts in Near Mint and keeps the row\'s language', () => {
		const {cards} = planImport([], [row(1)], {now: Date.parse(AT)});

		assert.equal(cards[0].condition, 'Near Mint');
		assert.equal(cards[0].language, 'en');
	});

	test('a copy already there keeps its own condition, and a rerun changes nothing', () => {
		const first = planImport([], [row(1)], {now: Date.parse(AT)});
		const set = [{...first.cards[0], condition: null}];
		const again = planImport(set, [row(1)], {now: Date.parse(AT) + 1000});

		assert.deepEqual(again.counts, {added: 0, skippedDeleted: 0, unchanged: 1, updated: 0});
		assert.equal(again.cards[0].condition, null);
	});
});

describe('the scanner', () => {
	test('a capture starts in Near Mint, as a default', () => {
		const session = S.newSession(AT, 's');
		const item = S.addCapture(session, {at: AT, id: 'a'});

		assert.equal(item.condition, 'Near Mint');
		assert.equal(item.conditionBy, 'default');
	});

	test('Set for all that keeps hand picks still reaches a default Near Mint', () => {
		const session = S.newSession(AT, 's');

		S.addCapture(session, {at: AT, id: 'a'});
		S.addCapture(session, {at: AT, id: 'b'});
		S.setCondition(session, 'b', 'Damaged', 'hand', AT);

		const preview = S.setForAllPreview(session, 'condition', 'Lightly Played');

		assert.deepEqual([preview.changes, preview.hand], [2, 1]);
		S.setForAll(session, 'condition', 'Lightly Played', {keepHand: true}, AT);
		assert.deepEqual(session.items.map((item) => [item.condition, item.conditionBy]), [['Lightly Played', 'all'], ['Damaged', 'hand']]);
	});

	test('Not set is still a choice', () => {
		const session = S.newSession(AT, 's');

		S.addCapture(session, {at: AT, id: 'a'});
		S.setCondition(session, 'a', null, 'hand', AT);
		assert.deepEqual([session.items[0].condition, session.items[0].conditionBy], [null, null]);
	});

	test('a session starts in Portuguese, or Korean for a card with no Latin text', () => {
		const session = S.newSession(AT, 's');

		assert.equal(S.pickedLanguage(session), 'pt');
		assert.equal(S.pickedAsian(session), 'ko');
		assert.equal(S.lastPick(session), null);
	});

	test('a pick carries to the later cards of the same session', () => {
		const session = S.newSession(AT, 's');

		S.rememberPick(session, 'en');
		assert.equal(S.pickedLanguage(session), 'en');
		S.rememberPick(session, 'ja');
		assert.equal(S.pickedLanguage(session), 'en', 'an Asian pick never starts a Western card');
		assert.equal(S.pickedAsian(session), 'ja');
		assert.equal(S.lastPick(session), 'ja');
		assert.deepEqual(JSON.parse(JSON.stringify(session)).picks, {asian: 'ja', last: 'ja', western: 'en'}, 'kept with the tray, so a reload keeps it');
	});

	test('a new session starts over, and so does a tray emptied by a save', () => {
		const session = S.newSession(AT, 's');

		S.rememberPick(session, 'en');
		assert.equal(S.pickedLanguage(S.newSession(AT, 't')), 'pt', 'Discard starts a new session');

		S.addCapture(session, {at: AT, id: 'a'});
		S.addCapture(session, {at: AT, id: 'b'});
		S.afterSave(session, [{entryId: 'e1', itemId: 'a'}], AT);
		assert.equal(S.pickedLanguage(session), 'en', 'a card still in the tray: the same session');
		S.afterSave(session, [{entryId: 'e2', itemId: 'b'}], AT);
		assert.equal(S.pickedLanguage(session), 'pt', 'the tray emptied: the next card starts a new session');
		assert.equal(S.pickedAsian(session), 'ko');
	});
});
