// Browser test for one pocket per form (Eric, 2026-11-24): a checklist
// binder holding Meowstic (#678), the rule sheet's One pocket per form
// switch turned on, and two pockets side by side, the male copy in the
// first and the female in the second. Headless Chromium at 360 px against
// tests/pages-server.mjs, TCGdex and PokeAPI faked, Supabase refused. The
// card ids are TCGdex's real Meowstic ones (js/forms.js); the copies are
// invented.
//
// Run: PLAYWRIGHT=/path/to/node_modules/playwright node --test tests/pocket-forms-browser.test.mjs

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
const SHOTS = process.env.SHOTS || '/tmp/pocket-forms';
const VIEWPORT = {height: 780, width: 360};

const card = (id, cardId, fields = {}) => ({card_id: cardId, catalog: 'international', created_at: AT, deleted_at: null, id, language: 'en', language_source: 'import', updated_at: AT, ...fields});

const CARDS = [
	card('male', 'swsh5-61'),
	card('female', 'swsh12-082'),
	card('sprout', 'tst1-001'),
];

const record = (id, number, name, dex, set = 'tst1') => ({
	catalog: 'international',
	category: 'Pokemon',
	collector_number: number,
	dex_ids: [dex],
	id,
	illustrator: null,
	localizations: {en: {image: null, lang: 'en', name, set_name: 'Test set'}},
	rarity: 'Common',
	release_date: '2024-01-01',
	set_id: set,
	types: ['Psychic'],
});

const RECORDS = [
	record('swsh5-61', '061', 'Meowstic', 678, 'swsh5'),
	record('swsh12-082', '082', 'Meowstic', 678, 'swsh12'),
	record('tst1-001', '001', 'Test Sprout', 1),
];

const DEX = [
	{dexId: [678], id: 'swsh5-61'},
	{dexId: [678], id: 'swsh12-082'},
	{dexId: [1], id: 'tst1-001'},
];

const LIST = {created_at: AT, deleted_at: null, dex_list: [1, 678], hand_ticks: {}, id: 'list-a', kind: 'custom_pokemon', name: 'Test cats', target: null, updated_at: AT};

const DOC = {binders: [], cards: CARDS, collections: [], goals: [LIST], openings: [], person: 'local', updated_at: AT, user_id: null, version: 1, wishlist: []};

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

describe('one pocket per form in the browser', {skip: chromium ? false : 'Playwright is not installed; set PLAYWRIGHT'}, () => {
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

	test('the switch on: Meowstic gets two pockets side by side, each with its copy', async () => {
		const {context, errors, page} = await device();

		await seedLocal(page);
		await page.evaluate(() => navigator.serviceWorker.ready);
		await page.click('.tabs a[data-tab="binders"]');
		await page.click('#new-binder');
		await page.check('#new-binder-list');
		await page.waitForSelector('#rule-section');

		// Not offered for a collection or a filter.
		await page.check('#rule-kind input[value="filter"]');
		assert.equal(await page.locator('#rule-forms-row').isHidden(), true);
		await page.check('#rule-kind input[value="checklist"]');
		await page.selectOption('#rule-list', 'list-a');
		assert.equal(await page.locator('#rule-forms-row').isVisible(), true);
		assert.equal(await page.locator('#rule-forms').isChecked(), false, 'off by default');
		assert.equal(await page.locator('#rule-forms-hint').textContent(), 'Meowstic ♂ and ♀ get a pocket each, and so do regional forms.');
		await page.click('.binder-preset[data-preset="4-pocket"]');
		await page.waitForFunction(() => /^2 pockets/.test(document.getElementById('rule-count')?.textContent || ''), null, {timeout: 15000});

		await page.locator('label[for="rule-forms"]').click();
		assert.equal(await page.locator('#rule-forms').isChecked(), true);
		await page.waitForFunction(() => /^3 pockets \(3 with a card you own\)/.test(document.getElementById('rule-count')?.textContent || ''), null, {timeout: 15000});

		const width = await page.evaluate(() => document.documentElement.scrollWidth);

		assert.ok(width <= 360, `no sideways scroll at 360 px: ${width}`);
		await page.locator('#rule-forms-row').scrollIntoViewIfNeeded();
		await page.screenshot({path: `${SHOTS}/rule-sheet-360.png`});

		await page.click('#binder-save');
		await page.waitForSelector('#binder-spread .bs-page');

		const doc = await localDoc(page);
		const made = doc.binders[0];

		assert.deepEqual(made.rule, {forms: true, order: 'dex', source: {id: 'list-a', kind: 'checklist'}});
		assert.deepEqual(made.snapshot.keys, ['dex:1', 'dex:678', 'dex:678:female']);
		assert.deepEqual(made.snapshot.shown, {'dex:1': 'sprout', 'dex:678': 'male', 'dex:678:female': 'female'});

		await page.waitForSelector('#binder-spread[data-view="page"]');
		await page.locator('#bs-zoom #bs-slider').evaluate((node) => {
			node.value = '1';
			node.dispatchEvent(new Event('change', {bubbles: true}));
		});
		await page.waitForFunction((selector) => {
			const labels = [...document.querySelectorAll(selector)].map((node) => node.getAttribute('aria-label') || '');

			return labels.length === 4 && /♂/.test(labels[1]) && /♀/.test(labels[2]);
		}, pocketsOf(1), {timeout: 15000}).catch(async (err) => {
			throw new Error(`${err.message} Page 1: ${JSON.stringify(await pagePockets(page, 1))}`);
		});

		const labels = await pagePockets(page, 1);

		assert.match(labels[1], /pocket 2: [^:]+ ♂:/);
		assert.match(labels[2], /pocket 3: [^:]+ ♀:/);
		await page.screenshot({path: `${SHOTS}/binder-page-360.png`});

		// A reload saves nothing again.
		await page.reload();
		await page.waitForSelector('#binder-spread .bs-page');
		assert.equal((await localDoc(page)).binders[0].updated_at, made.updated_at, 'opening saved nothing');

		assert.deepEqual(errors, []);
		await context.close();
	});

	// v145 review L1: the Add to binder sheet routes a female Meowstic to
	// the form pocket's page, as the save does, not the first pocket's.
	test('Add to binder: a female copy routes to its form pocket\'s page', async () => {
		const {context, errors, page} = await device();

		await seedLocal(page);

		const id = await page.evaluate(async () => {
			const collection = await import('/pokemon-card-tracker/js/collection.js');
			const binders = await import('/pokemon-card-tracker/js/binders.js');
			const {ruleKey} = await import('/pokemon-card-tracker/js/binder-rules.js');
			const at = new Date().toISOString();
			const list = {created_at: at, deleted_at: null, dex_list: [1, 2, 3, 678], hand_ticks: {}, id: 'list-b', kind: 'custom_pokemon', name: 'Four cats', target: null, updated_at: at};

			await collection.mergeIntoLocal({goals: [list]});

			const rule = {forms: true, order: 'dex', source: {id: 'list-b', kind: 'checklist'}};
			// dex:678 is page 1's last pocket; its female pocket opens page 2.
			const made = await binders.createGeneratedBinder({cols: 2, cover_color: '#1d2e60', name: 'Forms', rows: 2}, rule, {at, keys: ['dex:1', 'dex:2', 'dex:3', 'dex:678', 'dex:678:female'], rule_key: ruleKey(rule), shown: {}});

			return made.id;
		});

		await page.goto(url('cards/en/swsh12-082'));
		await page.waitForSelector('#copies-binder');
		await page.click('#copies-binder');
		await page.waitForSelector('#add-binder-sheet[open]');

		const row = page.locator('#add-binder-list .atb-binder:has-text("Forms")');

		assert.equal(await row.locator('.atb-fill').textContent(), 'Shows your copy in its pocket, page 2.');
		await row.click();
		await page.waitForFunction((binderId) => location.pathname.includes(binderId) && (/\/2$/.test(location.pathname) || new URLSearchParams(location.search).get('page') === '2'), id, {timeout: 15000}).catch(async (err) => {
			throw new Error(`${err.message} At ${await page.evaluate(() => location.pathname + location.search)}`);
		});

		assert.deepEqual(errors, []);
		await context.close();
	});
});
