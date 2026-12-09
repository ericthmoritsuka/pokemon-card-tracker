// Browser test for a pocket inserted after Pyroar in a binder from a list
// (Eric, 2026-12-09: "I should be able to add a pocket wherever I wanted in
// the binder... after Pyroar, the binder goes to Flabébé, but I wanted an
// extra pocket for a female Pyroar"). Pyroar is #668 and Flabébé #669. The
// binder is made from one Kalos list, or from two lists with Pyroar last of
// the first, or in the middle of it and on the second too; Pyroar's pocket
// holds a card Eric owns, or a placeholder. Through the UI: tap Pyroar,
// Edit pocket, Insert a pocket after; an empty pocket stands between Pyroar
// and Flabébé, a reload keeps it, and Undo takes it away.
// Headless Chromium against tests/pages-server.mjs, signed out. TCGdex is
// faked, PokeAPI by tests/fake-pokeapi.mjs; Supabase is never contacted.
//
// Run: PLAYWRIGHT=/path/to/node_modules/playwright node --test --test-concurrency=1 tests/binder-insert-list-browser.test.mjs
// Screenshots: $SHOTS, else /tmp/binder-insert-list

import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {after, before, describe, test} from 'node:test';

import {ruleKey} from '../js/binder-rules.js';
import {fakePokeApi} from './fake-pokeapi.mjs';
import {fakeRates} from './fake-rates.mjs';
import {startPagesServer} from './pages-server.mjs';
import {untilInPage} from './poll.mjs';

const require = createRequire(import.meta.url);
const {chromium} = require(process.env.PLAYWRIGHT || 'playwright');

const BASE = '/pokemon-card-tracker/';
const SHOTS = process.env.SHOTS || '/tmp/binder-insert-list';
const PHONE = {height: 740, width: 360};
const AT = '2026-11-01T00:00:00.000Z';

const card = (id, cardId) => ({card_id: cardId, catalog: 'international', created_at: AT, deleted_at: null, id, language: 'en', language_source: 'manual', updated_at: AT});

const record = (id, name, dex) => ({
	catalog: 'international',
	category: 'Pokemon',
	collector_number: id.split('-')[1],
	dex_ids: [dex],
	id,
	illustrator: null,
	localizations: {en: {image: null, lang: 'en', name, set_name: 'Test Kalos'}},
	rarity: 'Common',
	release_date: '2024-01-01',
	set_id: 'tstk',
	types: ['Fire'],
});

// Litleo 667, Pyroar 668, Flabébé 669, Floette 670, Florges 671, Skiddo 672.
const DEXES = [666, 667, 668, 669, 670, 671, 672];
const RECORDS = DEXES.map((dex) => record(`tstk-${dex}`, `Test ${dex}`, dex));
const DEX = RECORDS.map((item) => ({dexId: item.dex_ids, id: item.id}));

const list = (id, name, dexList) => ({created_at: AT, deleted_at: null, dex_list: dexList, hand_ticks: {}, id, kind: 'custom_pokemon', name, target: null, updated_at: AT});

let server;
let browser;

before(async () => {
	await mkdir(SHOTS, {recursive: true});
	server = await startPagesServer();
	browser = await chromium.launch();
});

after(async () => {
	await browser?.close();
	await server?.close();
});

const url = (path = '') => `${server.origin}${BASE}${path}`;

async function open(viewport) {
	const context = await browser.newContext({serviceWorkers: 'block', viewport});
	const seen = {supabase: []};

	await fakeRates(context);
	await context.route(/fonts\.(googleapis|gstatic)\.com/, (route) => route.abort());
	await context.route(/ligapokemon\.com\.br/, (route) => route.abort('blockedbyclient'));
	await context.route('https://*.supabase.co/**', (route) => {
		seen.supabase.push(route.request().url());

		return route.abort('blockedbyclient');
	});
	await context.route('https://api.tcgdex.net/**', (route) => {
		const request = route.request();

		if (new URL(request.url()).pathname.endsWith('/graphql')) {
			const {query} = JSON.parse(request.postData() || '{}');

			return route.fulfill({body: JSON.stringify({data: {cards: /cards\s*\{\s*id\s+dexId/.test(query) ? DEX : []}}), contentType: 'application/json', status: 200});
		}

		return route.fulfill({body: '{}', contentType: 'application/json', status: 404});
	});
	await context.route('https://assets.tcgdex.net/**', (route) => route.fulfill({status: 404}));
	await context.route(/githubusercontent/, (route) => route.abort());
	await fakePokeApi(context);

	const page = await context.newPage();
	const errors = [];

	page.on('pageerror', (err) => errors.push(err));

	const done = async () => {
		assert.deepEqual(errors.map(String), []);
		assert.deepEqual(seen.supabase, [], 'Supabase is never contacted');
		await context.close();
	};

	return {done, page};
}

async function seed(page, doc) {
	await page.goto(url('cards'));
	await page.waitForSelector('#cards-empty');
	await page.evaluate(async ({records, stored}) => {
		await new Promise((resolve, reject) => {
			const request = indexedDB.open('card-tracker-collection', 1);

			request.onupgradeneeded = () => request.result.createObjectStore('documents');
			request.onsuccess = () => {
				const tx = request.result.transaction('documents', 'readwrite');

				tx.objectStore('documents').put(stored, 'local');
				tx.oncomplete = () => {
					request.result.close();
					resolve();
				};
				tx.onerror = () => reject(tx.error);
			};
			request.onerror = () => reject(request.error);
		});
		await (await import('/pokemon-card-tracker/js/catalog.js')).saveToCardIndex(records);
	}, {records: RECORDS, stored: doc});
	await page.reload();
}

const localDoc = (page) => page.evaluate(async () => (await import('/pokemon-card-tracker/js/collection.js')).loadDocument());

const documentWith = (extra) => ({binders: [], cards: [], collections: [], goals: [], openings: [], person: 'local', updated_at: AT, user_id: null, version: 1, wishlist: [], ...extra});

const undoOn = (page, text) => page.locator('#toasts .toast', {hasText: text}).locator('button', {hasText: 'Undo'});

const zoomed = (n) => `#bs-zoom-sheet .pocket[data-position="${n}"]`;

async function openPage(page, pg) {
	const open = page.locator(`.bs-open[data-open="${pg}"]`);

	if (await open.isVisible()) {
		await open.click();
	}
	else {
		await page.waitForSelector('#binder-spread[data-view="page"]');
		await page.locator('#bs-zoom #bs-slider').evaluate((node, to) => {
			node.value = String(to);
			node.dispatchEvent(new Event('change', {bubbles: true}));
		}, pg);
	}

	await page.waitForFunction((wanted) => document.getElementById('binder-spread')?.dataset.zoom === wanted, String(pg));
}

const waitOpen = (page) => page.waitForFunction(() => document.getElementById('pocket-viewer')?.dataset.state === 'open');

// A binder from the lists, 3 x 3, laid out as the app lays it out, with
// Pyroar's card c668 shown in its pocket when owned.
function binderOf(lists, keys, owned) {
	const [first, ...more] = lists.map((one) => ({id: one.id, kind: 'checklist'}));
	const rule = {order: 'dex', source: first, ...(more.length ? {sources: [first, ...more]} : {})};

	return {
		art: [],
		cols: 3,
		cover_color: '#1d2e60',
		created_at: AT,
		deleted_at: null,
		id: 'gen',
		name: 'Test Kalos',
		notes: '',
		page_count: Math.ceil(keys.length / 9),
		rows: 3,
		rule,
		slots: [],
		snapshot: {at: AT, keys, rule_key: ruleKey(rule), shown: owned ? {'dex:668': 'c668'} : {}},
		updated_at: AT,
	};
}

// A pocket with a card opens the viewer, whose Edit pocket opens the sheet;
// a placeholder opens the sheet itself.
async function tapPyroar(page, at, owned) {
	await page.click(zoomed(at));

	if (owned) {
		await waitOpen(page);
		await page.click('#pv-details');
	}
}

// Tap Pyroar (the pocket at `at`), Edit pocket, Insert a pocket after it,
// and check the empty pocket stands between Pyroar and Flabébé, the reload
// keeps it, and Undo takes it away.
async function insertAfterPyroar({at, keys, lists, owned, shot}) {
	const {done, page} = await open(PHONE);
	const next = keys[at];
	const after = [...keys.slice(0, at), '', ...keys.slice(at)];

	await seed(page, documentWith({binders: [binderOf(lists, keys, owned)], cards: owned ? [card('c668', 'tstk-668')] : [], goals: lists}));
	await page.goto(url('binders/gen'));
	await page.waitForSelector('#binder-spread .bs-page');
	await page.waitForTimeout(500);
	await openPage(page, 1);
	assert.equal(await page.locator(zoomed(at)).getAttribute('data-key'), 'dex:668');
	assert.equal(await page.locator(zoomed(at)).getAttribute('data-kind'), owned ? 'card' : 'want');
	await tapPyroar(page, at, owned);
	await page.waitForSelector('#list-insert-after');
	await page.waitForTimeout(300);
	await page.screenshot({path: `${SHOTS}/${shot}-sheet.png`});
	await page.click('#list-insert-after');
	await undoOn(page, 'An empty pocket was inserted after it.').waitFor();

	const pockets = () => page.locator('#bs-zoom-sheet .pocket').evaluateAll((nodes) => nodes.map((node) => node.dataset.key || ''));

	await untilInPage(page, 'the empty pocket after Pyroar', () => document.querySelector('#bs-zoom-sheet .pocket[data-position="4"]')?.dataset.kind === 'open');

	let doc = await localDoc(page);

	assert.deepEqual(doc.binders[0].snapshot.keys, after);
	assert.deepEqual((await pockets()).slice(at - 1, at + 2), ['dex:668', '', next]);

	// A reload keeps it.
	await page.reload();
	await page.waitForSelector('#binder-spread .bs-page');
	await page.waitForTimeout(800);
	await openPage(page, 1);
	await untilInPage(page, 'the empty pocket after the reload', () => document.querySelector('#bs-zoom-sheet .pocket[data-position="4"]')?.dataset.kind === 'open');
	doc = await localDoc(page);
	assert.deepEqual(doc.binders[0].snapshot.keys, after);
	assert.deepEqual((await pockets()).slice(at - 1, at + 2), ['dex:668', '', next]);

	// So does a refresh from the list, which lays the binder out again.
	await page.click('#binder-refresh');
	await page.waitForTimeout(1500);
	doc = await localDoc(page);
	assert.deepEqual(doc.binders[0].snapshot.keys, after);

	// Undo takes it away (the toast may have gone by the reload: insert
	// again, then Undo).
	await tapPyroar(page, at, owned);
	await page.waitForSelector('#list-insert-after');
	await page.click('#list-insert-after');
	await undoOn(page, 'An empty pocket was inserted after it.').waitFor();
	doc = await localDoc(page);
	assert.equal(doc.binders[0].snapshot.keys.filter((key) => !key).length, 2);
	await undoOn(page, 'An empty pocket was inserted after it.').click();
	await untilInPage(page, 'one empty pocket left', async () => {
		const {loadDocument} = await import('/pokemon-card-tracker/js/collection.js');

		return (await loadDocument()).binders[0].snapshot.keys.filter((key) => !key).length === 1;
	});
	await done();
}

const KALOS = list('kalos', 'Test Kalos', [666, 667, 668, 669, 670, 671]);
const KEYS = KALOS.dex_list.map((n) => `dex:${n}`);

describe('Insert a pocket after Pyroar in a binder from a list (Eric, 2026-12-09)', () => {
	test('one list, Pyroar owned', async () => insertAfterPyroar({at: 3, keys: KEYS, lists: [KALOS], owned: true, shot: 'one-owned'}));

	test('one list, Pyroar a placeholder', async () => insertAfterPyroar({at: 3, keys: KEYS, lists: [KALOS], owned: false, shot: 'one-placeholder'}));

	// Pyroar ends the first list and Flabébé starts the second.
	const FIRST = list('first', 'Test first', [666, 667, 668]);
	const SECOND = list('second', 'Test second', [669, 670, 671]);

	test('two lists, Pyroar last of the first, owned', async () => insertAfterPyroar({at: 3, keys: KEYS, lists: [FIRST, SECOND], owned: true, shot: 'two-last-owned'}));

	test('two lists, Pyroar last of the first, a placeholder', async () => insertAfterPyroar({at: 3, keys: KEYS, lists: [FIRST, SECOND], owned: false, shot: 'two-last-placeholder'}));

	// Pyroar in the middle of the first list, and on the second too.
	const WIDE = list('wide', 'Test wide', [666, 667, 668, 669]);
	const AGAIN = list('again', 'Test again', [668, 670]);
	const MANY = ['dex:666', 'dex:667', 'dex:668', 'dex:669', 'dex:668~2', 'dex:670'];

	test('two lists, Pyroar in the middle of the first and on the second, owned', async () => insertAfterPyroar({at: 3, keys: MANY, lists: [WIDE, AGAIN], owned: true, shot: 'two-middle-owned'}));

	// Pyroar ends page 1: the new pocket opens page 2, and Flabébé follows it.
	const LONG = list('long', 'Test long', [660, 661, 662, 663, 664, 665, 666, 667, 668, 669, 670]);

	test('one list, Pyroar the last pocket of page 1, owned: the empty pocket opens page 2', async () => {
		const {done, page} = await open(PHONE);
		const keys = LONG.dex_list.map((n) => `dex:${n}`);

		await seed(page, documentWith({binders: [binderOf([LONG], keys, true)], cards: [card('c668', 'tstk-668')], goals: [LONG]}));
		await page.goto(url('binders/gen'));
		await page.waitForSelector('#binder-spread .bs-page');
		await page.waitForTimeout(500);
		await openPage(page, 1);
		await tapPyroar(page, 9, true);
		await page.waitForSelector('#list-insert-after');
		await page.click('#list-insert-after');
		await undoOn(page, 'An empty pocket was inserted after it.').waitFor();
		await untilInPage(page, 'the binder one pocket longer', async () => (await (await import('/pokemon-card-tracker/js/collection.js')).loadDocument()).binders[0].snapshot.keys.length === 12);
		await openPage(page, 2);
		await untilInPage(page, 'the empty pocket first on page 2', () => document.querySelector('#bs-zoom-sheet .pocket[data-position="1"]')?.dataset.kind === 'open' && document.querySelector('#bs-zoom-sheet .pocket[data-position="2"]')?.dataset.key === 'dex:669');
		await done();
	});

	// Remove this empty pocket on a pocket inserted, then its Undo: the
	// pocket comes back (the Undo said "That pocket has changed since" and
	// left it closed, as a blank edit taken away reads as no edit).
	test('Remove this empty pocket of an inserted pocket, and Undo, brings it back', async () => {
		const {done, page} = await open(PHONE);

		await seed(page, documentWith({binders: [binderOf([KALOS], KEYS, true)], cards: [card('c668', 'tstk-668')], goals: [KALOS]}));
		await page.goto(url('binders/gen'));
		await page.waitForSelector('#binder-spread .bs-page');
		await page.waitForTimeout(500);
		await openPage(page, 1);
		await tapPyroar(page, 3, true);
		await page.waitForSelector('#list-insert-after');
		await page.click('#list-insert-after');
		await untilInPage(page, 'the empty pocket in 4', () => document.querySelector('#bs-zoom-sheet .pocket[data-position="4"]')?.dataset.kind === 'open');
		await page.click(zoomed(4));
		await page.waitForSelector('#list-close');
		await page.click('#list-close');
		await undoOn(page, 'The empty pocket is gone; the pockets after it moved back one.').waitFor();
		await untilInPage(page, 'the pocket closed', () => document.querySelector('#bs-zoom-sheet .pocket[data-position="4"]')?.dataset.key === 'dex:669');
		await undoOn(page, 'The empty pocket is gone').click();
		await untilInPage(page, 'the empty pocket back in 4', () => document.querySelector('#bs-zoom-sheet .pocket[data-position="4"]')?.dataset.kind === 'open');
		assert.deepEqual((await localDoc(page)).binders[0].snapshot.keys, ['dex:666', 'dex:667', 'dex:668', '', 'dex:669', 'dex:670', 'dex:671']);
		await done();
	});
});
