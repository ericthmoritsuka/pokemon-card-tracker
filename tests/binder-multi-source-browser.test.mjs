// Browser test for a binder made from several lists (Eric, 2026-11-24, r4):
// two checklists through the rule sheet's Add another list, the pockets in
// order across the boundary between the lists, a Pokémon on both lists with
// a pocket in each, the copies filling the earlier pocket first, and the
// binder as stored, after a reload, and opened again offline. Headless
// Chromium at 390 px against tests/pages-server.mjs, TCGdex and PokeAPI
// faked, Supabase refused. Invented data.
//
// Screenshots go to SHOTS (the rule sheet and a binder page at 390 px).
//
// Run: PLAYWRIGHT=/path/to/node_modules/playwright node --test tests/binder-multi-source-browser.test.mjs

import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {after, before, describe, test} from 'node:test';

import {fakeRates} from './fake-rates.mjs';

let chromium = null;

try {
	({chromium} = createRequire(import.meta.url)(process.env.PLAYWRIGHT || 'playwright'));
}
catch {
	// No Playwright: the test is skipped below.
}

const BASE = '/pokemon-card-tracker/';
const AT = '2026-09-01T00:00:00.000Z';
const SHOTS = process.env.SHOTS || '/tmp/binder-multi-source';
const VIEWPORT = {height: 844, width: 390};

const card = (id, cardId, fields = {}) => ({card_id: cardId, catalog: 'international', created_at: AT, deleted_at: null, id, language: 'pt', language_source: 'import', updated_at: AT, ...fields});

// Two Charmanders: c4new is the newer, so the default picks it first.
const CARDS = [
	card('c1', 'tst1-001'),
	card('c4', 'tst1-004'),
	card('c4new', 'tst1-004', {created_at: '2026-09-05T00:00:00.000Z'}),
	card('c7', 'tst1-007'),
	card('c25', 'tst1-025'),
];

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
	record('tst1-007', '007', 'Test Splash', 7),
	record('tst1-025', '025', 'Test Spark', 25),
];

const DEX = [
	{dexId: [1], id: 'tst1-001'},
	{dexId: [4], id: 'tst1-004'},
	{dexId: [7], id: 'tst1-007'},
	{dexId: [25], id: 'tst1-025'},
];

const list = (id, name, dexList) => ({created_at: AT, deleted_at: null, dex_list: dexList, hand_ticks: {}, id, kind: 'custom_pokemon', name, target: null, updated_at: AT});

// List A, the starters; list B shares Charmander with it.
const LIST_A = list('list-a', 'Test starters', [1, 4, 7]);
const LIST_B = list('list-b', 'Test sparks', [4, 25]);

const DOC = {binders: [], cards: CARDS, collections: [], goals: [LIST_A, LIST_B], openings: [], person: 'local', updated_at: AT, user_id: null, version: 1, wishlist: []};

let browser;
let pages;
let origin;

const url = (path = '') => `${origin}${BASE}${path}`;

async function device() {
	const context = await browser.newContext({serviceWorkers: 'allow', viewport: VIEWPORT});
	const net = {offline: false};
	const {fakePokeApi} = await import('./fake-pokeapi.mjs');

	await fakeRates(context);
	await context.route(/fonts\.(googleapis|gstatic)\.com/, (route) => route.abort());
	await fakePokeApi(context, {offline: () => net.offline});
	await context.route('https://api.tcgdex.net/**', (route) => {
		if (net.offline) {
			return route.abort('internetdisconnected');
		}

		const request = route.request();
		const path = new URL(request.url()).pathname.replace('/v2/', '');

		if (path === 'graphql' && /cards\s*\{\s*id\s+dexId/.test(JSON.parse(request.postData() || '{}').query || '')) {
			return route.fulfill({body: JSON.stringify({data: {cards: DEX}}), contentType: 'application/json', status: 200});
		}

		return route.fulfill({body: '{}', contentType: 'application/json', status: 404});
	});
	await context.route('https://assets.tcgdex.net/**', (route) => route.fulfill({status: 404}));
	await context.route(/githubusercontent/, (route) => route.abort());
	await context.route('https://*.supabase.co/**', (route) => {
		throw new Error(`Unexpected Supabase request: ${route.request().url()}`);
	});

	const page = await context.newPage();
	const errors = [];

	page.on('pageerror', (err) => errors.push(err));

	return {context, errors, net, page};
}

async function seedLocal(page) {
	await page.goto(url('cards'));
	await page.evaluate(async ({stored, cards}) => {
		await new Promise((resolve, reject) => {
			const open = indexedDB.open('card-tracker-collection', 1);

			open.onupgradeneeded = () => open.result.createObjectStore('documents');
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
		await (await import('/pokemon-card-tracker/js/catalog.js')).saveToCardIndex(cards);
	}, {cards: RECORDS, stored: DOC});
	await page.reload();
}

const localDoc = (page) => page.evaluate(async () => (await import('/pokemon-card-tracker/js/collection.js')).loadDocument());

// The pockets of one page as shown: upright, the page open alone.
const pocketsOf = (pg) => `#bs-spread:not([hidden]) .bs-page[data-page="${pg}"] .pocket, #bs-zoom:not([hidden]) .bs-page[data-page="${pg}"] .pocket`;
const pagePockets = (page, pg) => page.locator(pocketsOf(pg)).evaluateAll((nodes) => nodes.map((node) => node.getAttribute('aria-label') || ''));

async function openPage(page, pg) {
	await page.waitForSelector('#binder-spread[data-view="page"]');
	await page.locator('#bs-zoom #bs-slider').evaluate((node, to) => {
		node.value = String(to);
		node.dispatchEvent(new Event('change', {bubbles: true}));
	}, pg);
	await page.waitForFunction((wanted) => document.getElementById('binder-spread')?.dataset.zoom === wanted, String(pg), {timeout: 15000});
}

// Page 1 then page 2's pocket names, as Eric reads the binder.
async function pocketNames(page) {
	await openPage(page, 1);
	await page.waitForFunction((selector) => {
		const pockets = [...document.querySelectorAll(selector)];

		return pockets.length === 4 && pockets.every((node) => /pocket \d+: (Bulbasaur|Testmon 4|Squirtle):/.test(node.getAttribute('aria-label') || ''));
	}, pocketsOf(1), {timeout: 15000}).catch(async (err) => {
		throw new Error(`${err.message} Page 1: ${JSON.stringify(await pagePockets(page, 1))}`);
	});

	const first = await pagePockets(page, 1);

	await openPage(page, 2);
	await page.waitForFunction((selector) => /pocket 1: Pikachu:/.test(document.querySelector(selector)?.getAttribute('aria-label') || ''), pocketsOf(2), {timeout: 15000}).catch(async (err) => {
		throw new Error(`${err.message} Page 2: ${JSON.stringify(await pagePockets(page, 2))}`);
	});

	const second = await pagePockets(page, 2);

	// "Page 1, pocket 2: Testmon 4: Test Ember, ..." -> "Testmon 4".
	return [...first, ...second].map((label) => label.split(': ')[1]);
}

describe('a binder from several lists in the browser', {skip: chromium ? false : 'Playwright is not installed; set PLAYWRIGHT'}, () => {
	before(async () => {
		const {startPagesServer} = await import('./pages-server.mjs');

		await mkdir(SHOTS, {recursive: true});
		pages = await startPagesServer();
		origin = pages.origin;
		browser = await chromium.launch();
	});

	after(async () => {
		await browser?.close();
		await pages?.close();
	});

	test('two checklists, each kept together: the order across the boundary, a Pokémon in both, a reload, and offline', async () => {
		const {context, errors, net, page} = await device();

		await seedLocal(page);
		await page.evaluate(() => navigator.serviceWorker.ready);
		await page.click('.tabs a[data-tab="binders"]');
		await page.click('#new-binder');
		await page.check('#new-binder-list');
		await page.waitForSelector('#rule-section');
		await page.check('#rule-kind input[value="checklist"]');
		await page.selectOption('#rule-list', 'list-a');

		// No added list yet: the rows' box is hidden, the button shows.
		assert.equal(await page.locator('#rule-more').isHidden(), true);
		await page.click('#rule-add-list');
		await page.waitForSelector('#rule-more .rule-more-row');
		// The new row starts on a list not chosen yet.
		assert.equal(await page.locator('#rule-more .rule-more-list').inputValue(), 'checklist:list-b');
		assert.equal(await page.locator('#rule-more .rule-more-list').getAttribute('aria-label'), 'List 2');
		assert.equal(await page.locator('#rule-more .rule-more-remove').getAttribute('aria-label'), 'Remove list 2, Test sparks');
		// A checklist among the lists: Pokédex number and name only.
		assert.deepEqual(await page.locator('#rule-order option').evaluateAll((nodes) => nodes.map((node) => node.value)), ['dex', 'name']);

		// Remove, then add again: the box hides and comes back.
		await page.click('#rule-more .rule-more-remove');
		assert.equal(await page.locator('#rule-more .rule-more-row').count(), 0);
		assert.equal(await page.locator('#rule-more').isHidden(), true);
		await page.click('#rule-add-list');
		await page.selectOption('#rule-more .rule-more-list', 'checklist:list-b');

		await page.click('.binder-preset[data-preset="4-pocket"]');
		// 3 + 2 pockets: Charmander once in each list.
		await page.waitForFunction(() => /^5 pockets \(5 with a card you own\): 2 pages of 2 × 2\.$/.test(document.getElementById('rule-count')?.textContent || ''), null, {timeout: 15000});

		// Usable at 390 px: nothing wider than the screen, the row's select
		// and Remove side by side.
		const widths = await page.evaluate(() => ({
			page: document.documentElement.scrollWidth,
			remove: document.querySelector('#rule-more .rule-more-remove').getBoundingClientRect(),
			select: document.querySelector('#rule-more .rule-more-list').getBoundingClientRect(),
		}));

		assert.ok(widths.page <= 390, `no sideways scroll: ${widths.page}`);
		assert.ok(widths.remove.left >= widths.select.right - 1 && Math.abs(widths.remove.top - widths.select.top) < 24, 'Remove sits beside the select');
		assert.ok(widths.remove.right <= 390, 'Remove is on screen');
		// From "Cards from" down, under the app's header.
		await page.evaluate(() => window.scrollBy(0, document.getElementById('rule-kind').getBoundingClientRect().top - 110));
		await page.screenshot({path: `${SHOTS}/rule-sheet-390.png`});

		await page.click('#binder-save');
		await page.waitForSelector('#binder-spread .bs-page');

		// Named after both lists, and the line names both.
		assert.equal(await page.locator('#binder-title').textContent(), 'Test starters + Test sparks');
		assert.equal(await page.locator('#binder-meta').textContent(), 'Test starters (checklist) + Test sparks (checklist), Pokédex order');

		let doc = await localDoc(page);
		const made = doc.binders[0];
		const listA = {id: 'list-a', kind: 'checklist'};
		const listB = {id: 'list-b', kind: 'checklist'};

		assert.deepEqual(made.rule, {order: 'dex', source: listA, sources: [listA, listB]});
		// List A, then list B from the next pocket (no page break).
		assert.deepEqual(made.snapshot.keys, ['dex:1', 'dex:4', 'dex:7', 'dex:4~2', 'dex:25']);
		// The earlier Charmander pocket takes the better copy (the newer).
		assert.deepEqual(made.snapshot.shown, {'dex:1': 'c1', 'dex:25': 'c25', 'dex:4': 'c4new', 'dex:4~2': 'c4', 'dex:7': 'c7'});
		assert.equal(made.page_count, 2);

		// Across the boundary: Squirtle (A's last) then #004 again (B's first;
		// the fake PokeAPI names it Testmon 4) on page 1, Pikachu on page 2.
		assert.deepEqual(await pocketNames(page), ['Bulbasaur', 'Testmon 4', 'Squirtle', 'Testmon 4', 'Pikachu', 'Empty', 'Empty', 'Empty']);
		await openPage(page, 1);
		await page.screenshot({path: `${SHOTS}/binder-page-390.png`});

		// The rule sheet opens on both lists for Edit binder.
		await page.click('#edit-binder');
		await page.waitForSelector('#rule-more .rule-more-row');
		assert.equal(await page.locator('#rule-list').inputValue(), 'list-a');
		assert.deepEqual(await page.locator('#rule-more .rule-more-list').evaluateAll((nodes) => nodes.map((node) => node.value)), ['checklist:list-b']);
		await page.click('#binder-cancel');
		await page.waitForSelector('#rule-section', {state: 'detached'});

		// A reload: the same pages, and nothing saved again on opening.
		await page.reload();
		await page.waitForSelector('#binder-spread .bs-page');
		assert.deepEqual(await pocketNames(page), ['Bulbasaur', 'Testmon 4', 'Squirtle', 'Testmon 4', 'Pikachu', 'Empty', 'Empty', 'Empty']);
		doc = await localDoc(page);
		assert.equal(doc.binders[0].updated_at, made.updated_at, 'opening saved nothing');

		// Offline: the app and the binder open from the phone.
		net.offline = true;
		await context.setOffline(true);
		await page.goto(url('binders'));
		await page.waitForSelector(`.binder-cover[data-binder="${made.id}"]`);
		await page.click(`.binder-cover[data-binder="${made.id}"]`);
		await page.waitForSelector('#binder-spread .bs-page');
		assert.equal(await page.locator('#binder-meta').textContent(), 'Test starters (checklist) + Test sparks (checklist), Pokédex order');
		assert.deepEqual(await pocketNames(page), ['Bulbasaur', 'Testmon 4', 'Squirtle', 'Testmon 4', 'Pikachu', 'Empty', 'Empty', 'Empty']);
		doc = await localDoc(page);
		assert.deepEqual(doc.binders[0].snapshot.keys, made.snapshot.keys);
		assert.equal(doc.binders[0].updated_at, made.updated_at, 'offline, opening saved nothing');
		await context.setOffline(false);
		net.offline = false;

		assert.deepEqual(errors, []);
		await context.close();
	});
});
