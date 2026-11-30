// importApi.setDetailFresh and cardDetailFresh (js/catalog.js), the reads
// the Shop's picture refresh makes (js/shop-view.js refreshPictures): unlike
// setDetailAgain, which reads a set again once per app start, they ask
// TCGdex every time, so a card saved before TCGdex had its picture gets it
// on a later publish even while the installed app stays open (2026-11-30:
// 64 HOTARU listings stayed bare). A failure throws for the caller to keep
// for later; offline they ask nothing.
import assert from 'node:assert/strict';
import {beforeEach, describe, test} from 'node:test';

const asked = [];
let answer = () => ({cards: [{id: 'tsa1-150', image: 'https://assets.tcgdex.net/pt/tsa/tsa1/150'}], id: 'tsa1'});
let online = true;

Object.defineProperty(globalThis, 'navigator', {configurable: true, get: () => ({onLine: online})});
globalThis.fetch = async (url) => {
	asked.push(String(url));

	const body = answer();

	return body instanceof Response ? body : new Response(JSON.stringify(body), {headers: {'Content-Type': 'application/json'}, status: 200});
};

const {importApi} = await import('../js/catalog.js');

beforeEach(() => {
	asked.length = 0;
	online = true;
	answer = () => ({cards: [{id: 'tsa1-150', image: 'https://assets.tcgdex.net/pt/tsa/tsa1/150'}], id: 'tsa1'});
});

describe('fresh TCGdex reads for the Shop pictures', () => {
	test('a set is read again on every call, where setDetailAgain reads it once', async () => {
		await importApi.setDetailFresh('pt', 'tsa1');
		const set = await importApi.setDetailFresh('pt', 'tsa1');

		assert.equal(set.cards[0].image, 'https://assets.tcgdex.net/pt/tsa/tsa1/150');
		await importApi.setDetailAgain('pt', 'tsa1');
		await importApi.setDetailAgain('pt', 'tsa1');
		assert.deepEqual(asked.map((url) => new URL(url).pathname), Array(3).fill('/v2/pt/sets/tsa1'));
	});

	test('one card is read in its language', async () => {
		answer = () => ({id: 'tsa1-150', image: 'https://assets.tcgdex.net/pt/tsa/tsa1/150'});

		const card = await importApi.cardDetailFresh('pt', 'tsa1-150');

		assert.equal(card.image, 'https://assets.tcgdex.net/pt/tsa/tsa1/150');
		assert.deepEqual(asked.map((url) => new URL(url).pathname), ['/v2/pt/cards/tsa1-150']);
	});

	test('a 404 throws with its status, so the Shop can tell "none" from "failed"', async () => {
		answer = () => new Response('{}', {status: 404});
		await assert.rejects(importApi.cardDetailFresh('pt', 'tsa1-999'), (err) => err.status === 404);
	});

	test('offline nothing is asked', async () => {
		online = false;
		assert.equal(await importApi.setDetailFresh('pt', 'tsa1'), null);
		assert.equal(await importApi.cardDetailFresh('pt', 'tsa1-150'), null);
		assert.deepEqual(asked, []);
	});
});
