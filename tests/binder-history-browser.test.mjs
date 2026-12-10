// Browser tests for a binder's History (Eric, 2026-12-09; js/binder-history.js,
// js/binder-history-view.js, js/binders-view.js openHistory and showMark):
// the History button is in the binder's action row and the first screen is
// the same without it, an automatic binder's History lists its copies by day
// with their page and pocket and Main card or Another version, a hand-made
// binder's lists its slots by the day they were placed with Date not known
// last, and a row opens the binder on its page with the pocket marked once.
// Headless Chromium at 390 x 844 and 360 x 740, in Recife's time, TCGdex and
// PokeAPI faked, Supabase refused. Invented data.
//
// Run: PLAYWRIGHT=/path/to/node_modules/playwright node --test --test-concurrency=1 tests/binder-history-browser.test.mjs

import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {after, before, describe, test} from 'node:test';

import {fakeRates} from './fake-rates.mjs';
import {untilInPage} from './poll.mjs';

let chromium = null;

try {
	({chromium} = createRequire(import.meta.url)(process.env.PLAYWRIGHT || 'playwright'));
}
catch {
	// No Playwright: the tests are skipped below.
}

const BASE = '/pokemon-card-tracker/';
const AT = '2026-09-01T00:00:00.000Z';
// Later than every copy below, so opening the binder shows no "New in" sheet.
const SEEN = '2026-12-20T00:00:00.000Z';
const VIEWPORTS = [{height: 844, width: 390}, {height: 740, width: 360}];
// Set HISTORY_SHOTS to a folder to keep screenshots of the 390 px run.
const SHOTS = process.env.HISTORY_SHOTS || null;

const card = (id, cardId, fields = {}) => ({card_id: cardId, catalog: 'international', created_at: AT, deleted_at: null, id, language: 'en', language_source: 'import', updated_at: AT, ...fields});

const record = (id, number, name, dex) => ({
	catalog: 'international',
	category: 'Pokemon',
	collector_number: number,
	dex_ids: [dex],
	id,
	illustrator: null,
	localizations: {en: {image: null, lang: 'en', name, set_name: 'Test set one'}},
	rarity: 'Common',
	release_date: '2024-01-01',
	set_id: 'tst1',
	types: ['Grass'],
});

const RECORDS = [
	record('tst1-001', '001', 'Test Sprout', 1),
	record('tst1-004', '004', 'Test Ember', 4),
	record('tst1-025', '025', 'Test Spark', 25),
];

const DEX = [{dexId: [1], id: 'tst1-001'}, {dexId: [4], id: 'tst1-004'}, {dexId: [25], id: 'tst1-025'}];

// TCGdex's card record, for the card page.
const TCGDEX = Object.fromEntries(RECORDS.map((one) => [`en/cards/${one.id}`, {category: 'Pokemon', dexId: one.dex_ids, id: one.id, localId: one.collector_number, name: one.localizations.en.name, set: {cardCount: {official: 90, total: 99}, id: 'tst1', name: 'Test set one'}, variants_detailed: []}]));

// A Japanese print of Pikachu, for the English-first names.
TCGDEX['ja/cards/jtst-025'] = {category: 'Pokemon', dexId: [25], id: 'jtst-025', localId: '025', name: 'ピカチュウ', set: {cardCount: {official: 90, total: 99}, id: 'jtst', name: 'テストセット'}, variants_detailed: []};

const LIST = {created_at: AT, deleted_at: null, dex_list: [1, 4, 25], hand_ticks: {}, id: 'list-a', kind: 'custom_pokemon', name: 'Test starters', target: null, updated_at: AT};



// A checklist's binder, 1 x 2 pockets a page so Pikachu is on page 2. Two
// days: Bulbasaur and Charmander on the 8th, a newer Charmander (Testmon 4
// in the fake PokeAPI, so another version of Charmander's pocket) and
// Pikachu on the 9th. c4 is picked by hand for Charmander.
const binderOf = (fields = {}) => ({art: [], cols: 2, cover_color: '#1d2e60', created_at: AT, deleted_at: null, id: 'b1', name: 'Test binder', page_count: 2, rows: 1, rule: {order: 'dex', source: {id: 'list-a', kind: 'checklist'}}, seen_at: SEEN, slots: [], snapshot: {at: AT, keys: ['dex:1', 'dex:4', 'dex:25'], shown: {'dex:1': 'c1', 'dex:4': 'c4'}}, updated_at: AT, ...fields});
const PICK = {binder_id: 'b1', created_at: AT, deleted_at: null, entry_id: 'c4', id: 'b1|dex:4', key: 'dex:4', updated_at: AT};

const autoDoc = () => ({binder_picks: [PICK], binders: [binderOf()], cards: [
	card('c1', 'tst1-001', {created_at: '2026-12-08T15:00:00.000Z'}),
	card('c4', 'tst1-004', {created_at: '2026-12-08T16:00:00.000Z'}),
	card('c4b', 'tst1-004', {created_at: '2026-12-09T14:00:00.000Z'}),
	card('c25', 'tst1-025', {created_at: '2026-12-09T15:00:00.000Z'}),
], collections: [], goals: [LIST], openings: [], person: 'local', updated_at: AT, user_id: null, version: 1, wishlist: []});

// A hand-made binder, 2 x 2: placed on three different days, with a
// placeholder and a slot that has no placed_at.
const handDoc = () => ({binder_picks: [], binders: [{art: [], cols: 2, cover_color: '#1d2e60', created_at: AT, deleted_at: null, id: 'b1', name: 'Hand binder', page_count: 1, rows: 2, slots: [
	{entry_id: 'c1', page: 1, placed_at: '2026-12-07T15:00:00.000Z', position: 1},
	{entry_id: 'c4', page: 1, placed_at: '2026-12-09T14:00:00.000Z', position: 3},
	{page: 1, placed_at: '2026-12-09T15:00:00.000Z', position: 2, want: {card_id: 'tst1-025', catalog: 'international', image: null, name: 'Test Spark', variant_id: null}},
	{entry_id: 'c25', page: 1, position: 4},
], updated_at: AT}], cards: [card('c1', 'tst1-001'), card('c4', 'tst1-004'), card('c25', 'tst1-025')], collections: [], goals: [], openings: [], person: 'local', updated_at: AT, user_id: null, version: 1, wishlist: []});

let browser;
let pages;
let origin;

const url = (path = '') => `${origin}${BASE}${path}`;

async function device(viewport = VIEWPORTS[0]) {
	const context = await browser.newContext({serviceWorkers: 'block', timezoneId: 'America/Recife', viewport});
	const {fakePokeApi} = await import('./fake-pokeapi.mjs');

	await fakeRates(context);
	await context.route(/fonts\.(googleapis|gstatic)\.com/, (route) => route.abort());
	await fakePokeApi(context);
	await context.route('https://api.tcgdex.net/**', (route) => {
		const request = route.request();
		const path = new URL(request.url()).pathname.replace('/v2/', '');

		if (path === 'graphql' && /cards\s*\{\s*id\s+dexId/.test(JSON.parse(request.postData() || '{}').query || '')) {
			return route.fulfill({body: JSON.stringify({data: {cards: DEX}}), contentType: 'application/json', status: 200});
		}

		return route.fulfill(TCGDEX[path]
			? {body: JSON.stringify(TCGDEX[path]), contentType: 'application/json', status: 200}
			: {body: '{}', contentType: 'application/json', status: 404});
	});
	await context.route('https://assets.tcgdex.net/**', (route) => route.fulfill({status: 404}));
	await context.route(/githubusercontent/, (route) => route.abort());
	await context.route('https://*.supabase.co/**', (route) => {
		throw new Error(`Unexpected Supabase request: ${route.request().url()}`);
	});

	const page = await context.newPage();
	const errors = [];

	page.on('pageerror', (err) => errors.push(String(err)));

	return {context, errors, page};
}

// The document and card index on the phone. seeded: whether this phone's
// first run already marked its binders seen (else the next start does).
async function seedLocal(page, doc, {seeded = true} = {}) {
	await page.goto(url('cards'));
	// The empty phone's own first run, done before the document goes in.
	await untilInPage(page, 'the first run marking binders seen', async () => Boolean(await (await import('/pokemon-card-tracker/js/collection.js')).readMeta('binder-seen-seeded')));
	await page.evaluate(async ({cards, rule, seeded: kept, stored}) => {
		const {ruleKey} = await import('/pokemon-card-tracker/js/binder-rules.js');
		const collection = await import('/pokemon-card-tracker/js/collection.js');

		for (const binder of stored.binders.filter((one) => one.snapshot)) {
			binder.snapshot.rule_key = ruleKey(rule);
		}

		await new Promise((resolve, reject) => {
			const open = indexedDB.open('card-tracker-collection', 1);

			open.onsuccess = () => {
				const tx = open.result.transaction('documents', 'readwrite');

				tx.objectStore('documents').put(stored, 'local');
				tx.oncomplete = () => {
					open.result.close();
					resolve();
				};
				tx.onerror = () => reject(tx.error);
			};
			open.onerror = () => reject(open.error);
		});

		if (!kept) {
			await collection.writeMeta('binder-seen-seeded', null);
		}

		await (await import('/pokemon-card-tracker/js/catalog.js')).saveToCardIndex(cards);
	}, {cards: RECORDS, rule: doc.binders[0].rule || null, seeded, stored: doc});
	await page.reload();
}

// Opens the binder, and for an automatic one waits until its pockets are
// drawn from a read of the list.
async function openBinder(page, {listed = true} = {}) {
	await page.goto(url('binders/b1'));
	await page.waitForSelector('#binder-history', {timeout: 20000});

	if (listed) {
		await page.waitForFunction(() => [...document.querySelectorAll('#binder-spread .pocket')].some((node) => /Test Ember/.test(node.getAttribute('aria-label') || '')), null, {timeout: 20000});
	}
}

const texts = (page, selector) => page.locator(selector).allTextContents();

describe('a binder\'s History', {skip: chromium ? false : 'Playwright is not installed; set PLAYWRIGHT'}, () => {
	before(async () => {
		const {startPagesServer} = await import('./pages-server.mjs');

		pages = await startPagesServer();
		origin = pages.origin;
		browser = await chromium.launch();
	});

	after(async () => {
		await browser?.close();
		await pages?.close();
	});

	for (const viewport of VIEWPORTS) {
		test(`an automatic binder lists its copies by day, newest first, and a row marks its pocket, at ${viewport.width} x ${viewport.height}`, async () => {
			const {context, errors, page} = await device(viewport);
			const shot = (name) => (SHOTS && viewport.width === 390 ? page.screenshot({path: `${SHOTS}/history-${name}.png`}) : null);

			await seedLocal(page, autoDoc());
			await openBinder(page);

			// The first screen is the same: History is in the action row,
			// under the pages, and nothing new stands above them.
			const layout = await page.evaluate(() => {
				const body = document.querySelector('#binder-body');
				const holder = document.querySelector('#binder-spread-holder');
				const button = document.querySelector('#binder-history').getBoundingClientRect();
				const above = [...body.children].slice(0, [...body.children].indexOf(holder)).map((node) => node.id || node.className);

				return {above, button: {left: button.left, right: button.right, top: button.top}, holderBottom: holder.getBoundingClientRect().bottom, inActions: Boolean(document.querySelector('.actions #binder-history')), width: window.innerWidth};
			});

			assert.equal(layout.inActions, true, 'in the binder\'s action row');
			assert.ok(layout.button.top >= layout.holderBottom, 'under the pages');
			assert.ok(layout.button.left >= 0 && layout.button.right <= layout.width, 'inside the screen');
			assert.ok(!layout.above.includes('binder-history'), 'nothing of History above the pages');
			assert.equal(await page.locator('#binder-history-sheet').count(), 0, 'closed until asked for');
			await page.locator('#binder-history').scrollIntoViewIfNeeded();
			await shot('entry');

			await page.click('#binder-history');
			await page.waitForSelector('#binder-history-sheet[open]');
			assert.equal(await page.locator('#binder-history-sheet-title').textContent(), 'History of Test binder');
			assert.equal(await page.locator('#binder-history-sheet-intro').textContent(), '4 cards in this binder, newest first. A card that has left it is not listed.');
			assert.deepEqual(await texts(page, '#binder-history-sheet h3'), ['Wednesday, 9 December 2026', 'Tuesday, 8 December 2026']);
			assert.deepEqual(await texts(page, '#binder-history-sheet .binder-history-name'), ['Test Spark', 'Test Ember', 'Test Ember', 'Test Sprout']);
			assert.deepEqual(await texts(page, '#binder-history-sheet .binder-history-where'), ['Page 2, pocket 1Main card', 'Page 1, pocket 2Another version', 'Page 1, pocket 2Main card', 'Page 1, pocket 1Main card']);
			assert.deepEqual(await texts(page, '#binder-history-sheet .binder-history-meta'), ['Test set one · #025', 'Test set one · #004', 'Test set one · #004', 'Test set one · #001']);
			assert.equal(await page.locator('#binder-history-sheet .binder-history-art .art').count(), 4, 'each row has its picture, or a card back');
			await page.waitForTimeout(500);
			await shot('automatic');

			// A tap goes to the pocket: its page, the pocket marked, the
			// sheet gone, the address clean.
			await page.click('#binder-history-sheet a[data-entry="c25"]');
			await page.waitForSelector('#binder-history-sheet', {state: 'detached'});
			await page.waitForSelector('.pocket-found', {timeout: 20000});
			assert.deepEqual(await page.evaluate(() => [...new Set([...document.querySelectorAll('.pocket-found')].map((node) => `${node.dataset.page}.${node.dataset.position}`))]), ['2.1']);
			assert.equal(await page.evaluate(() => new URLSearchParams(window.location.search).has('mark')), false, 'the address drops it');
			assert.match(await page.evaluate(() => window.location.pathname), /\/binders\/b1$/);
			assert.ok(await page.evaluate(() => {
				const box = [...document.querySelectorAll('.pocket-found')].find((node) => node.getClientRects().length > 0).getBoundingClientRect();

				return box.top >= 0 && box.bottom <= window.innerHeight && box.left >= 0 && box.right <= window.innerWidth;
			}), 'the marked pocket is on the screen');
			await shot('marked');

			// Once: the mark goes, and a reload shows none.
			await untilInPage(page, 'the mark going', () => document.querySelectorAll('.pocket-found').length === 0, {timeout: 12000});
			await page.reload();
			await page.waitForSelector('#binder-history', {timeout: 20000});
			await page.waitForTimeout(500);
			assert.equal(await page.locator('.pocket-found').count(), 0);
			assert.deepEqual(errors, []);
			await context.close();
		});
	}

	test('a row of another version marks the pocket it is in, on page 1', async () => {
		const {context, errors, page} = await device();

		await seedLocal(page, autoDoc());
		await openBinder(page);
		await page.click('#binder-history');
		await page.waitForSelector('#binder-history-sheet[open]');
		await page.click('#binder-history-sheet a[data-entry="c4b"]');
		await page.waitForSelector('.pocket-found', {timeout: 20000});
		assert.deepEqual(await page.evaluate(() => [...new Set([...document.querySelectorAll('.pocket-found')].map((node) => `${node.dataset.page}.${node.dataset.position}`))]), ['1.2']);
		assert.deepEqual(errors, []);
		await context.close();
	});

	test('a hand-made binder lists its placed cards by day, Date not known last, and no placeholders', async () => {
		const {context, errors, page} = await device();
		const shot = (name) => (SHOTS ? page.screenshot({path: `${SHOTS}/history-${name}.png`}) : null);

		await seedLocal(page, handDoc());
		await openBinder(page, {listed: false});
		await page.click('#binder-history');
		await page.waitForSelector('#binder-history-sheet[open]');
		assert.equal(await page.locator('#binder-history-sheet-intro').textContent(), '3 cards in this binder, newest first. A card that has left it is not listed.');
		assert.deepEqual(await texts(page, '#binder-history-sheet h3'), ['Wednesday, 9 December 2026', 'Monday, 7 December 2026', 'Date not known']);
		assert.deepEqual(await texts(page, '#binder-history-sheet .binder-history-name'), ['Test Ember', 'Test Sprout', 'Test Spark']);
		assert.deepEqual(await texts(page, '#binder-history-sheet .binder-history-where'), ['Page 1, pocket 3', 'Page 1, pocket 1', 'Page 1, pocket 4'], 'a placed copy has no Main card tag');
		await page.waitForTimeout(500);
		await shot('hand');

		await page.click('#binder-history-sheet a[data-entry="c4"]');
		await page.waitForSelector('.pocket-found', {timeout: 20000});
		assert.deepEqual(await page.evaluate(() => [...new Set([...document.querySelectorAll('.pocket-found')].map((node) => `${node.dataset.page}.${node.dataset.position}`))]), ['1.3']);
		assert.deepEqual(errors, []);
		await context.close();
	});

	test('an empty binder says so, and the sheet closes with Close', async () => {
		const {context, errors, page} = await device();

		await seedLocal(page, {...handDoc(), binders: [{...handDoc().binders[0], slots: []}]});
		await openBinder(page, {listed: false});
		await page.click('#binder-history');
		await page.waitForSelector('#binder-history-sheet[open]');
		assert.equal(await page.locator('#binder-history-sheet-intro').textContent(), 'Nothing in this binder yet.');
		assert.equal(await page.locator('#binder-history-sheet h3').count(), 0);
		await page.click('#binder-history-sheet-close');
		await page.waitForSelector('#binder-history-sheet', {state: 'detached'});
		assert.deepEqual(errors, []);
		await context.close();
	});
});
