// A Korean card whose Japanese record has no image (Eric, 2026-12-23: Korean
// M6 cards said "Looking it up…" for good once Korean was picked). The
// picture finds its English print, Delta Reign's; picking Korean must find
// the Japanese M6 record a Korean copy is kept on, and Save must add it.
//
// Headless Chromium against tests/scan-harness.mjs, with the canvas camera
// of tests/scan-scene.mjs showing the English scans (the artwork is the
// same). TCGdex answers are fetched once and kept.
//
// Run: PLAYWRIGHT=/path/to/node_modules/playwright node --test tests/scan-korean-browser.test.mjs

import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {after, before, test} from 'node:test';

import {fakeRates} from './fake-rates.mjs';
import {cardImage, routeTcgdex, startScanHarness} from './scan-harness.mjs';
import {sceneCamera} from './scan-scene.mjs';

const require = createRequire(import.meta.url);
const {chromium} = require(process.env.PLAYWRIGHT || 'playwright');

const BASE = '/pokemon-card-tracker/';

let harness;
let browser;

before(async () => {
	harness = await startScanHarness();
	browser = await chromium.launch();
});

after(async () => {
	await browser.close();
	await harness.close();
});

async function open(cardId) {
	// Fetched before the page asks for it, twice at once on a cold cache.
	const image = await cardImage(cardId);
	const context = await browser.newContext({deviceScaleFactor: 2.8125, viewport: {height: 900, width: 384}});

	await fakeRates(context);
	await context.grantPermissions(['camera'], {origin: harness.origin});
	await context.route(/fonts\.(googleapis|gstatic)\.com/, (route) => route.abort());

	await routeTcgdex(context);
	await context.route('**/__test-card.webp', (route) => route.fulfill({contentType: 'image/webp', path: image}));
	await context.addInitScript((scene) => sessionStorage.setItem('test-scene', JSON.stringify(scene)), {background: 'table', cards: [{card: 'a', size: 0.97}]});
	await context.addInitScript(sceneCamera, {height: 3840, width: 2160});
	await context.addInitScript(() => localStorage.setItem('card-tracker:scan-holder', 'off'));

	const page = await context.newPage();
	const errors = [];

	page.on('pageerror', (err) => errors.push(String(err)));
	await page.goto(`${harness.origin}${BASE}scan`);
	await page.waitForSelector('#scan-shutter:not([disabled])', {timeout: 30000});

	return {context, errors, page};
}

const tray = (page) => page.evaluate(async () => {
	const S = await import('/pokemon-card-tracker/js/scan/session.js');
	const session = await (await import('/pokemon-card-tracker/js/scan/draft.js')).loadSession();

	return session ? session.items.map((item) => ({blocker: S.blocker(item), candidates: item.candidates.map((c) => c.id), card: item.card && item.card.id, catalog: item.card && item.card.catalog, hand: Boolean(item.hand), id: item.id, language: item.language, status: item.status, why: item.why})) : [];
});

async function until(check, what, timeout = 30000) {
	const end = Date.now() + timeout;
	let last;

	while (!(last = await check())) {
		assert.ok(Date.now() < end, typeof what === 'function' ? await what() : what);
		await new Promise((resolve) => setTimeout(resolve, 150));
	}

	return last;
}

const first = (page, fits, what, timeout) => until(async () => {
	const [item] = await tray(page);

	return item && fits(item) ? item : null;
}, async () => `${what}: ${JSON.stringify(await tray(page))}`, timeout);

// The card is scanned (by itself, or by the shutter) and its picture found.
async function scan(page, cardId) {
	await page.waitForTimeout(2500);

	if (!(await tray(page)).length) {
		await page.click('#scan-shutter');
	}

	return first(page, (item) => item.card === cardId && item.status === 'ready', `${cardId} found by its picture`, 60000);
}

async function pickKorean(page, id) {
	await page.evaluate((itemId) => document.querySelector(`[data-item="${itemId}"]`).click(), id);
	await page.waitForSelector('#scan-language');

	if (!await page.locator('#scan-lang-ko').count()) {
		await page.click('#scan-lang-more');
	}

	await page.click('#scan-lang-ko');
}

test('a Korean Pokémon is found on its Japanese record and saved', async () => {
	const {context, errors, page} = await open('me06-011');

	try {
		const {id} = await scan(page, 'me06-011');

		await pickKorean(page, id);

		const item = await first(page, (one) => one.blocker === null, 'ready to save');

		assert.equal(item.card, 'M6-009');
		assert.equal(item.catalog, 'ja');
		assert.equal(item.language, 'ko');

		await page.evaluate(async () => {
			window.saved = async () => (await (await import('/pokemon-card-tracker/js/collection.js')).listCards()).map((card) => ({card_id: card.card_id, catalog: card.catalog, language: card.language}));
		});
		await page.click('#scan-sheet-close');
		await page.click('#scan-done-open');
		await page.click('#scan-save-session');
		await until(async () => (await page.evaluate(() => window.saved())).length === 1, 'the copy is saved');
		assert.deepEqual(await page.evaluate(() => window.saved()), [{card_id: 'M6-009', catalog: 'ja', language: 'ko'}]);
		assert.deepEqual(errors, []);
	}
	finally {
		await context.close();
	}
});

test('a Stadium that comes in two pictures offers both, and one tap settles it', async () => {
	const {context, page} = await open('me06-094');

	try {
		const {id} = await scan(page, 'me06-094');

		await pickKorean(page, id);

		const item = await first(page, (one) => one.blocker !== 'rematch' && !one.card, 'both offered');

		assert.deepEqual([...item.candidates].sort(), ['M6-075', 'M6-076']);
		await page.locator('#scan-confirm button', {hasText: '076'}).first().click();
		await first(page, (one) => one.card === 'M6-076' && one.blocker === null, 'the tapped print is ready');
	}
	finally {
		await context.close();
	}
});

test('a card with no Japanese print stops looking, and its first language brings it back', async () => {
	const {context, page} = await open('me06-012');

	try {
		const {id} = await scan(page, 'me06-012');

		await pickKorean(page, id);

		const item = await first(page, (one) => one.blocker === 'unmatched', 'says none was found');

		assert.match(item.why, /No print of Sprigatito/);
		assert.equal(item.hand, true);
		await page.waitForSelector('#scan-hand');
		await page.click('#scan-lang-pt');
		await first(page, (one) => one.card === 'me06-012' && one.blocker === null, 'back on the Western card');
	}
	finally {
		await context.close();
	}
});
