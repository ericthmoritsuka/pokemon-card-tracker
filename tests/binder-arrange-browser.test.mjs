// Browser test for Arrange mode on the binder screen (Eric, 2026-12-09: "I
// should be able to add a pocket wherever I wanted in the binder... after
// Pyroar, the binder goes to Flabébé, but I wanted an extra pocket for a
// female Pyroar"): the Arrange button, a + between every two pockets and at
// the end of each page (44 px targets, the grid the same size), a tap on a
// pocket opening nothing, + inserting an empty pocket with Undo, − removing
// an empty one, and Done, Escape, and Back leaving the mode. A binder from a
// list (Kalos, with Pyroar #668 owned and Flabébé #669 a placeholder) and a
// hand-made one, at 390 x 844 and 360 x 740.
// Headless Chromium against tests/pages-server.mjs, signed out. TCGdex is
// faked, PokeAPI by tests/fake-pokeapi.mjs; Supabase is never contacted.
//
// Run: PLAYWRIGHT=/path/to/node_modules/playwright node --test --test-concurrency=1 tests/binder-arrange-browser.test.mjs
// Screenshots: $SHOTS, else /tmp/binder-arrange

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
const SHOTS = process.env.SHOTS || '/tmp/binder-arrange';
const AT = '2026-11-01T00:00:00.000Z';
const VIEWPORTS = [{height: 844, width: 390}, {height: 740, width: 360}];

// The top of the page's grid on the binder's first screen, as v156 drew it
// (commit 13483df, before Arrange), measured for the binders below: a binder
// from a list has its "From a list" line above the pages. The Arrange button
// sits in the row that was there already, so no pocket moves down.
const GRID_TOP = {hand: {360: 227, 390: 278}, list: {360: 251, 390: 302}};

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

const DEXES = [666, 667, 668, 669, 670, 671];
const RECORDS = DEXES.map((dex) => record(`tstk-${dex}`, `Test ${dex}`, dex));
const DEX = RECORDS.map((item) => ({dexId: item.dex_ids, id: item.id}));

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
	await page.waitForSelector('#binder-spread[data-view="page"]');
	await page.locator('#bs-zoom #bs-slider').evaluate((node, to) => {
		node.value = String(to);
		node.dispatchEvent(new Event('change', {bubbles: true}));
	}, pg);
	await page.waitForFunction((wanted) => document.getElementById('binder-spread')?.dataset.zoom === wanted, String(pg));
}

const add = (position, where = 'after') => `#bs-zoom-sheet .bs-arrange-add[data-position="${position}"][data-where="${where}"]`;
const drop = (position) => `#bs-zoom-sheet .bs-arrange-remove[data-position="${position}"]`;

// Every + and − on the page open, as {position, where, kind, box}.
const controls = (page) => page.locator('#bs-zoom-sheet .bs-arrange-btn').evaluateAll((nodes) => nodes.map((node) => {
	const box = node.getBoundingClientRect();

	return {box: {bottom: box.bottom, height: box.height, left: box.left, right: box.right, top: box.top, width: box.width}, kind: node.classList.contains('bs-arrange-remove') ? 'remove' : 'add', position: Number(node.dataset.position), where: node.dataset.where || null};
}));

const gridBox = (page) => page.locator('#bs-zoom-sheet .bs-grid').evaluate((node) => {
	const box = node.getBoundingClientRect();

	return {height: Math.round(box.height), width: Math.round(box.width)};
});

const gridTop = (page) => page.locator('#bs-zoom-sheet .bs-grid').evaluate((node) => Math.round(node.getBoundingClientRect().top));

// Arrange is in the row of Both pages, on the first screen, 44 px tall, and
// right-aligned where the row has room (390 px, where the caption has its own
// row below); that row's height is the same as before it.
async function checkButton(page, viewport, kind) {
	const found = await page.evaluate(() => {
		const button = document.getElementById('arrange-binder');
		const bar = document.querySelector('.bs-zoom-bar');
		const back = document.getElementById('bs-zoom-back');
		const box = (node) => {
			const rect = node.getBoundingClientRect();

			return {bottom: rect.bottom, left: rect.left, right: rect.right, top: rect.top};
		};

		return {back: box(back), bar: box(bar), button: box(button), inBar: bar.contains(button), looks: [...button.children].some((child) => getComputedStyle(child).display !== 'none' && child.getBoundingClientRect().width > 0), pressed: button.getAttribute('aria-pressed'), shown: !button.hidden, text: button.getAttribute('aria-label')};
	});

	assert.equal(found.inBar, true, 'in the row of Both pages');
	assert.equal(found.shown, true);
	assert.equal(found.looks, true, 'its words or its icon show');
	assert.equal(found.text, 'Arrange');
	assert.equal(found.pressed, 'false');
	assert.ok(found.button.bottom <= viewport.height - 64, `on the first screen above the tab bar: ${found.button.bottom}`);
	assert.ok(found.button.bottom - found.button.top >= 44 && found.button.right - found.button.left >= 44, 'a 44 px target');
	assert.ok(Math.abs(found.button.top - found.back.top) < 2, 'in the line of Both pages');
	assert.ok(Math.abs(found.button.right - found.bar.right) < 2, `at the right of the row: ${found.button.right} of ${found.bar.right}`);
	assert.equal(await gridTop(page), GRID_TOP[kind][viewport.width], `the grid is where v156 had it at ${viewport.width} px`);
}

const arrangeOn = (page) => page.evaluate(() => !document.getElementById('binder-arrange').hidden && document.getElementById('binder-spread').dataset.arranging === 'true');

// The 44 px targets are on screen across, and none is smaller.
function checkTargets(list, viewport) {
	for (const item of list) {
		assert.ok(item.box.width >= 44 && item.box.height >= 44, `${item.kind} ${item.position} ${item.where} is ${item.box.width} x ${item.box.height}`);
		assert.ok(item.box.left >= 0 && item.box.right <= viewport.width, `${item.kind} ${item.position} ${item.where} is on screen across: ${item.box.left} to ${item.box.right}`);
	}
}

// ------------------------------------------------- a binder from a list

const KALOS = {created_at: AT, deleted_at: null, dex_list: DEXES, hand_ticks: {}, id: 'kalos', kind: 'custom_pokemon', name: 'Test Kalos', target: null, updated_at: AT};
const RULE = {order: 'dex', source: {id: 'kalos', kind: 'checklist'}};
const KEYS = DEXES.map((dex) => `dex:${dex}`);
const LISTED = {art: [], cols: 3, cover_color: '#1d2e60', created_at: AT, deleted_at: null, id: 'gen', name: 'Test Kalos', notes: '', page_count: 1, rows: 3, rule: RULE, slots: [], snapshot: {at: AT, keys: KEYS, rule_key: ruleKey(RULE), shown: {'dex:668': 'c668'}}, updated_at: AT};
const LIST_DOC = documentWith({binders: [LISTED], cards: [card('c668', 'tstk-668')], goals: [KALOS]});

describe('Arrange mode in a binder from a list (Eric, 2026-12-09)', () => {
	for (const viewport of VIEWPORTS) {
		test(`at ${viewport.width} x ${viewport.height}: + after Pyroar, Undo, − on the empty pocket, Done, Escape, and Back`, async () => {
			const {done, page} = await open(viewport);
			const tag = `${viewport.width}`;

			await seed(page, LIST_DOC);
			await page.goto(url('binders/gen'));
			await page.waitForSelector('#binder-spread .bs-page');
			await page.waitForTimeout(500);
			await openPage(page, 1);

			// Not arranging: no bar, no + or −, and the first screen as it was.
			assert.equal(await page.locator('#binder-arrange').isHidden(), true);
			assert.equal(await page.locator('.bs-arrange').count(), 0);

			await checkButton(page, viewport, 'list');
			await page.screenshot({path: `${SHOTS}/arrange-button-${tag}.png`});

			const before = await gridBox(page);

			// Arrange sits with the binder's buttons.
			await page.click('#arrange-binder');
			await untilInPage(page, 'Arrange on', () => !document.getElementById('binder-arrange').hidden && document.getElementById('binder-spread').dataset.arranging === 'true');
			await page.waitForSelector('#bs-zoom-sheet .bs-arrange-add');
			assert.deepEqual(await gridBox(page), before, 'the grid keeps its size');

			// A + before pocket 1, and after pockets 1 to 5 (none after the
			// list's last pocket, 6).
			let list = await controls(page);

			assert.deepEqual(list.map((item) => `${item.kind}:${item.position}:${item.where}`), ['add:1:before', 'add:1:after', 'add:2:after', 'add:3:after', 'add:4:after', 'add:5:after']);
			checkTargets(list, viewport);
			assert.equal(await page.locator(add(3)).getAttribute('aria-label'), 'Add an empty pocket after page 1, pocket 3');
			await page.screenshot({path: `${SHOTS}/arrange-list-${tag}.png`});

			// A tap on Pyroar opens nothing.
			await page.locator(zoomed(3)).click({force: true});
			await page.waitForTimeout(500);
			assert.equal(await page.evaluate(() => document.getElementById('pocket-viewer')?.dataset.state === 'open'), false);
			assert.equal(await page.locator('#pocket-sheet[open]').count(), 0);

			// + after Pyroar: an empty pocket stands between Pyroar and Flabébé.
			await page.click(add(3));
			await undoOn(page, 'An empty pocket is now page 1, pocket 4; the pockets after it moved on one.').waitFor();
			await untilInPage(page, 'the empty pocket in 4', () => document.querySelector('#bs-zoom-sheet .pocket[data-position="4"]')?.dataset.kind === 'open');

			let doc = await localDoc(page);

			assert.deepEqual(doc.binders[0].snapshot.keys, ['dex:666', 'dex:667', 'dex:668', '', 'dex:669', 'dex:670', 'dex:671']);
			assert.equal(await page.locator(zoomed(3)).getAttribute('data-key'), 'dex:668');
			assert.equal(await page.locator(zoomed(5)).getAttribute('data-key'), 'dex:669');
			assert.equal(await arrangeOn(page), true, 'still arranging');

			// The empty pocket has a −; the filled ones none.
			list = await controls(page);
			assert.deepEqual(list.filter((item) => item.kind === 'remove').map((item) => item.position), [4]);
			checkTargets(list, viewport);
			await page.waitForTimeout(300);
			await page.screenshot({path: `${SHOTS}/arrange-list-inserted-${tag}.png`});

			// Undo takes it away.
			await undoOn(page, 'An empty pocket is now page 1, pocket 4').click();
			await untilInPage(page, 'Flabébé back in 4', () => document.querySelector('#bs-zoom-sheet .pocket[data-position="4"]')?.dataset.key === 'dex:669');
			doc = await localDoc(page);
			assert.deepEqual(doc.binders[0].snapshot.keys, KEYS);

			// Insert again, then − closes it, and Undo of that brings it back.
			await page.click(add(3));
			await untilInPage(page, 'the empty pocket in 4', () => document.querySelector('#bs-zoom-sheet .pocket[data-position="4"]')?.dataset.kind === 'open');
			await page.click(drop(4));
			await undoOn(page, 'The empty pocket is gone; the pockets after it moved back one.').waitFor();
			await untilInPage(page, 'Flabébé back in 4', () => document.querySelector('#bs-zoom-sheet .pocket[data-position="4"]')?.dataset.key === 'dex:669');
			doc = await localDoc(page);
			assert.deepEqual(doc.binders[0].snapshot.keys, KEYS);
			await undoOn(page, 'The empty pocket is gone').click();
			await untilInPage(page, 'the empty pocket back in 4', () => document.querySelector('#bs-zoom-sheet .pocket[data-position="4"]')?.dataset.kind === 'open');
			await page.click(drop(4));
			await untilInPage(page, 'Flabébé in 4 again', () => document.querySelector('#bs-zoom-sheet .pocket[data-position="4"]')?.dataset.key === 'dex:669');

			// Done leaves it: the + and − go, and Pyroar opens again.
			await page.click('#arrange-done');
			await untilInPage(page, 'Arrange off', () => document.getElementById('binder-arrange').hidden && !document.querySelector('.bs-arrange'));
			assert.equal(await gridBox(page).then((box) => JSON.stringify(box)), JSON.stringify(before));
			await page.click(zoomed(3));
			await untilInPage(page, 'the viewer open', () => document.getElementById('pocket-viewer')?.dataset.state === 'open');
			await page.keyboard.press('Escape');
			await untilInPage(page, 'the viewer closed', () => document.getElementById('pocket-viewer')?.dataset.state !== 'open');

			// Escape leaves it.
			await page.click('#arrange-binder');
			await untilInPage(page, 'Arrange on', () => !document.getElementById('binder-arrange').hidden);
			await page.keyboard.press('Escape');
			await untilInPage(page, 'Arrange off by Escape', () => document.getElementById('binder-arrange').hidden && !document.querySelector('.bs-arrange'));

			// Back leaves it, and stays on the binder.
			await page.click('#arrange-binder');
			await untilInPage(page, 'Arrange on', () => !document.getElementById('binder-arrange').hidden);
			await page.goBack();
			await untilInPage(page, 'Arrange off by Back', () => document.getElementById('binder-arrange').hidden && !document.querySelector('.bs-arrange'));
			assert.match(page.url(), /binders\/gen/);
			assert.equal(await page.locator('#binder-spread').count(), 1);
			await done();
		});
	}
});

// ---------------------------------------------------- a hand-made binder

const hand = (slots) => ({art: [], cols: 3, cover_color: '#1d2e60', created_at: AT, deleted_at: null, id: 'hand', name: 'Test hand', notes: '', page_count: 2, rows: 3, slots, updated_at: AT});
const want = (page, position, cardId) => ({page, placed_at: AT, position, want: {card_id: cardId, catalog: 'international', image: null, name: `Test ${cardId}`, variant_id: null}});
// Page 1: cards in 1 to 3, pocket 4 empty, placeholders in 5 to 9; page 2: a
// placeholder in pocket 1.
const HAND_SLOTS = [
	{entry_id: 'c666', page: 1, placed_at: AT, position: 1},
	{entry_id: 'c667', page: 1, placed_at: AT, position: 2},
	{entry_id: 'c668', page: 1, placed_at: AT, position: 3},
	want(1, 5, 'tstk-669'),
	want(1, 6, 'tstk-670'),
	want(1, 7, 'tstk-671'),
	want(1, 8, 'tstk-666'),
	want(1, 9, 'tstk-667'),
	want(2, 1, 'tstk-668'),
];
const HAND_DOC = documentWith({binders: [hand(HAND_SLOTS)], cards: [card('c666', 'tstk-666'), card('c667', 'tstk-667'), card('c668', 'tstk-668')]});

const handPockets = (doc) => doc.binders[0].slots
	.filter((slot) => !slot.cleared)
	.map((slot) => `${slot.page}.${slot.position}:${slot.entry_id || slot.want.card_id.slice(5)}`)
	.sort();

const START = ['1.1:c666', '1.2:c667', '1.3:c668', '1.5:669', '1.6:670', '1.7:671', '1.8:666', '1.9:667', '2.1:668'].sort();

// Both pages, as v156 drew it on a hand-made binder's page (commit 13483df,
// measured before Arrange): its box, whether it shows its words or its icon,
// and the grid's top, at the widths the owner's phones and the media rules
// in css/binder-spread.css turn on. Arrange joins the row without changing
// the control.
const BOTH_PAGES = {
	360: {back: [16, 158, 60, 202], icon: true, top: 227},
	390: {back: [16, 158, 145, 202], icon: false, top: 278},
	412: {back: [16, 158, 145, 202], icon: false, top: 230},
	440: {back: [16, 158, 145, 202], icon: false, top: 231},
	463: {back: [16, 158, 145, 202], icon: false, top: 233},
	480: {back: [16, 158, 145, 202], icon: false, top: 234},
	509: {back: [16, 158, 145, 202], icon: false, top: 235},
};

describe('Both pages with Arrange beside it (Eric, 2026-12-09)', () => {
	for (const [width, want] of Object.entries(BOTH_PAGES)) {
		test(`at ${width} px Both pages is as v156 drew it, Arrange is in its row, and the grid has not moved`, async () => {
			const viewport = {height: Number(width) <= 380 ? 740 : 844, width: Number(width)};
			const {done, page} = await open(viewport);

			await seed(page, HAND_DOC);
			await page.goto(url('binders/hand'));
			await page.waitForSelector('#binder-spread .bs-page');
			await page.waitForTimeout(500);
			await openPage(page, 1);
			await page.waitForTimeout(300);

			const found = await page.evaluate(() => {
				const back = document.getElementById('bs-zoom-back');
				const box = back.getBoundingClientRect();
				const button = document.getElementById('arrange-binder').getBoundingClientRect();
				const caption = document.querySelector('.bs-zoom-steps .bs-caption');
				const text = document.querySelector('.bs-zoom-back-text');
				const icon = document.querySelector('.bs-zoom-back-icon');

				return {
					back: [box.left, box.top, box.right, box.bottom].map(Math.round),
					button: {left: button.left, right: button.right, top: button.top},
					clipped: caption.scrollWidth > caption.clientWidth,
					icon: getComputedStyle(icon).display !== 'none',
					label: back.getAttribute('aria-label'),
					over: document.documentElement.scrollWidth,
					text: getComputedStyle(text).display !== 'none' ? text.textContent : null,
					top: Math.round(document.querySelector('#bs-zoom-sheet .bs-grid').getBoundingClientRect().top),
				};
			});

			assert.deepEqual(found.back, want.back, 'Both pages has the box it had');
			assert.equal(found.icon, want.icon);
			assert.equal(found.text, want.icon ? null : '‹ Both pages');
			assert.equal(found.label, 'Both pages');
			assert.equal(found.top, want.top, 'the grid is where it was');
			assert.ok(Math.abs(found.button.top - want.back[1]) < 2, `Arrange is in the line of Both pages: ${found.button.top}`);
			assert.ok(found.button.left >= want.back[2], 'Arrange is after Both pages');
			assert.ok(found.button.right <= viewport.width - 16 + 1, 'Arrange is on screen');
			assert.equal(found.clipped, false, 'the page caption is not cut off');
			assert.ok(found.over <= viewport.width, 'no sideways scroll');

			if (viewport.width === 412) {
				await page.screenshot({path: `${SHOTS}/arrange-button-412.png`});
			}

			await done();
		});
	}
});

describe('Arrange mode in a hand-made binder (Eric, 2026-12-09)', () => {
	for (const viewport of VIEWPORTS) {
		test(`at ${viewport.width} x ${viewport.height}: + between pockets and at the end of a page spilling onto the next, and − on an empty pocket`, async () => {
			const {done, page} = await open(viewport);
			const tag = `${viewport.width}`;

			await seed(page, HAND_DOC);
			await page.goto(url('binders/hand'));
			await page.waitForSelector('#binder-spread .bs-page');
			await openPage(page, 1);
			assert.equal(await page.locator('.bs-arrange').count(), 0);
			await checkButton(page, viewport, 'hand');
			await page.click('#arrange-binder');
			await page.waitForSelector('#bs-zoom-sheet .bs-arrange-add');
			assert.equal(await page.locator('#arrange-binder').getAttribute('aria-pressed'), 'true', 'Arrange shows it is on');

			// Before pocket 1, and after each of the nine; a − on empty pocket 4.
			let list = await controls(page);

			assert.deepEqual(list.filter((item) => item.kind === 'add').map((item) => `${item.position}:${item.where}`), ['1:before', '1:after', '2:after', '3:after', '4:after', '5:after', '6:after', '7:after', '8:after', '9:after']);
			assert.deepEqual(list.filter((item) => item.kind === 'remove').map((item) => item.position), [4]);
			checkTargets(list, viewport);
			assert.equal(await page.locator(add(9)).getAttribute('aria-label'), 'Add an empty pocket at the end of page 1');
			await page.screenshot({path: `${SHOTS}/arrange-hand-${tag}.png`});

			// A tap on a card opens nothing.
			await page.locator(zoomed(1)).click({force: true});
			await page.waitForTimeout(500);
			assert.equal(await page.evaluate(() => document.getElementById('pocket-viewer')?.dataset.state === 'open'), false);
			assert.equal(await page.locator('#pocket-sheet[open]').count(), 0);

			// + after pocket 2: pockets 3 on move on one, the placeholder from
			// pocket 9 to page 2 pocket 1, and page 2's to pocket 2.
			await page.click(add(2));
			await undoOn(page, 'An empty pocket is now page 1, pocket 3; the pockets after it moved on one.').waitFor();

			let doc = await localDoc(page);

			assert.deepEqual(handPockets(doc), ['1.1:c666', '1.2:c667', '1.4:c668', '1.6:669', '1.7:670', '1.8:671', '1.9:666', '2.1:667', '2.2:668'].sort());
			assert.equal(await arrangeOn(page), true);
			await undoOn(page, 'An empty pocket is now page 1, pocket 3').click();
			await untilInPage(page, 'the pockets back', async () => {
				const {loadDocument} = await import('/pokemon-card-tracker/js/collection.js');
				const binder = (await loadDocument()).binders[0];

				return binder.slots.some((slot) => slot.entry_id === 'c668' && slot.position === 3 && !slot.cleared);
			});
			doc = await localDoc(page);
			assert.deepEqual(handPockets(doc), START);

			// The end of page 1: the new pocket opens page 2.
			await page.click(add(9));
			await undoOn(page, 'An empty pocket is now page 2, pocket 1; the pockets after it moved on one.').waitFor();
			doc = await localDoc(page);
			assert.deepEqual(handPockets(doc), ['1.1:c666', '1.2:c667', '1.3:c668', '1.5:669', '1.6:670', '1.7:671', '1.8:666', '1.9:667', '2.2:668'].sort());
			await undoOn(page, 'An empty pocket is now page 2, pocket 1').click();
			await untilInPage(page, 'page 2 back', async () => {
				const {loadDocument} = await import('/pokemon-card-tracker/js/collection.js');
				const binder = (await loadDocument()).binders[0];

				return binder.slots.some((slot) => slot.page === 2 && slot.position === 1 && !slot.cleared);
			});

			// − on the empty pocket 4: the pockets after it move back one.
			await page.click(drop(4));
			await undoOn(page, 'The empty pocket is gone; the pockets after it moved back one.').waitFor();
			doc = await localDoc(page);
			assert.deepEqual(handPockets(doc), ['1.1:c666', '1.2:c667', '1.3:c668', '1.4:669', '1.5:670', '1.6:671', '1.7:666', '1.8:667', '1.9:668'].sort());
			await undoOn(page, 'The empty pocket is gone').click();
			await untilInPage(page, 'the pockets back', async () => {
				const {loadDocument} = await import('/pokemon-card-tracker/js/collection.js');
				const binder = (await loadDocument()).binders[0];

				return binder.slots.some((slot) => slot.page === 2 && slot.position === 1 && !slot.cleared);
			});
			doc = await localDoc(page);
			assert.deepEqual(handPockets(doc), START);

			// Page 2: its one pocket is the last in use, so no + after it and
			// no − on the empty ones that follow.
			await openPage(page, 2);
			await page.waitForSelector('#bs-zoom-sheet .bs-arrange-add, #bs-zoom-sheet .pocket');
			list = await controls(page);
			assert.deepEqual(list, []);

			// Done.
			await page.click('#arrange-done');
			await untilInPage(page, 'Arrange off', () => document.getElementById('binder-arrange').hidden && !document.querySelector('.bs-arrange'));
			await done();
		});
	}
});
