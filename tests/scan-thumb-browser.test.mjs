// A card still being read shows its capture in the tray (Eric, 2026-12-03:
// "while the scanner reads a card it shows a blank placeholder instead of
// the card. Could it show the card with a loading symbol?"), in headless
// Chromium against tests/scan-harness.mjs (Supabase is never reached;
// TCGdex answers are replayed from the harness cache). The picture worker
// sends a small picture of the capture before it reads the card
// (see-worker.js thumb, identify.js onThumb); the tile shows it under the
// loading ring until the straightened card replaces it.
//
// Run: PLAYWRIGHT=/path/to/node_modules/playwright node --test tests/scan-thumb-browser.test.mjs

import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {after, before, describe, test} from 'node:test';

import {fakeRates} from './fake-rates.mjs';
import {cardImage, routeTcgdex, startScanHarness} from './scan-harness.mjs';
import {sceneCamera} from './scan-scene.mjs';

const require = createRequire(import.meta.url);
const {chromium} = require(process.env.PLAYWRIGHT || 'playwright');

const BASE = '/pokemon-card-tracker/';
const CARD = 'me01-001';
const FRAME = {height: 3840, width: 2160};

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

async function open() {
	const context = await browser.newContext({deviceScaleFactor: 2.8125, viewport: {height: 900, width: 384}});

	await fakeRates(context);
	await context.grantPermissions(['camera'], {origin: harness.origin});
	await context.route(/fonts\.(googleapis|gstatic)\.com/, (route) => route.abort());
	await context.route('https://*.supabase.co/**', (route) => route.abort());
	await routeTcgdex(context);

	for (const name of ['', '-b', '-c']) {
		await context.route(`**/__test-card${name}.webp`, async (route) => route.fulfill({contentType: 'image/webp', path: await cardImage(CARD)}));
	}

	// The table alone at first, so nothing is taken until the shutter.
	await context.addInitScript(() => sessionStorage.setItem('test-scene', JSON.stringify({background: 'table', cards: []})));
	await context.addInitScript(sceneCamera, FRAME);
	await context.addInitScript(() => {
		localStorage.setItem('card-tracker:scan-holder', 'off');
	});

	const page = await context.newPage();
	const errors = [];

	page.on('pageerror', (err) => errors.push(String(err)));
	await page.goto(`${harness.origin}${BASE}scan`);
	await page.waitForSelector('#scan-guide:not([hidden])', {timeout: 30000});
	await page.waitForFunction(() => document.getElementById('scan-video').videoWidth > 0);
	await page.waitForSelector('#scan-shutter:not([disabled])');

	return {context, errors, page};
}

describe('a card being read', () => {
	test('shows its capture under the loading ring, then the straightened card', async () => {
		const {context, errors, page} = await open();

		await page.evaluate(async () => (await import('/pokemon-card-tracker/js/scan/identify.js')).warmPicture());
		await page.evaluate(() => {
			window.scene = {background: 'table', cards: [{angle: 0.6, card: 'a', size: 0.95}]};
		});
		await page.waitForTimeout(400);

		// Every picture a tile showed while it was still being read, and with
		// it the loading ring.
		await page.evaluate(() => {
			window.seenReading = [];

			const look = () => {
				for (const tile of document.querySelectorAll('#scan-tray .scan-tile')) {
					const photo = tile.querySelector('.scan-tile-photo');

					if (['reading', 'matching'].includes(tile.dataset.status) && photo) {
						window.seenReading.push({busy: Boolean(tile.querySelector('.scan-tile-busy')), src: photo.getAttribute('src')});
					}
				}
			};

			new MutationObserver(look).observe(document.getElementById('scan-tray'), {attributes: true, childList: true, subtree: true});
		});

		await page.click('#scan-shutter');
		await page.waitForFunction(() => {
			const tiles = [...document.querySelectorAll('#scan-tray .scan-tile')];

			return tiles.length && tiles.every((tile) => !['reading', 'matching'].includes(tile.dataset.status));
		}, null, {polling: 100, timeout: 120000});

		const seen = await page.evaluate(() => window.seenReading);

		assert.ok(seen.length > 0, 'a tile being read showed a picture');
		assert.ok(seen.every((one) => one.busy), 'with the loading ring');
		assert.match(seen[0].src, /^blob:/);

		// The read done, the tile shows another picture: the straightened card.
		const final = await page.getAttribute('#scan-tray li:first-child .scan-tile-photo', 'src');

		assert.ok(final && final !== seen[0].src, 'the straightened card replaced the capture');
		assert.deepEqual(errors, []);
		await context.close();
	});
});
