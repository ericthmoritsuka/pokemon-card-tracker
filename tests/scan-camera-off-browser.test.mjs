// The camera while the person goes through the tray (Eric, 2026-12-24: "it
// keeps taking pictures of the background while i do that"): nothing is
// taken behind an open card, in holder mode either, and a button turns the
// camera off until it is turned on again.
//
// Headless Chromium with the canvas camera of tests/scan-scene.mjs.
//
// Run: PLAYWRIGHT=/path/to/node_modules/playwright node --test tests/scan-camera-off-browser.test.mjs

import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {after, before, test} from 'node:test';

import {fakeRates} from './fake-rates.mjs';
import {cardImage, routeTcgdex, startScanHarness} from './scan-harness.mjs';
import {sceneCamera} from './scan-scene.mjs';

const require = createRequire(import.meta.url);
const {chromium} = require(process.env.PLAYWRIGHT || 'playwright');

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

const box = (...cards) => ({background: 'box', cards: cards.map((card) => ({card, size: 0.8}))});
const show = (page, scene) => page.evaluate((next) => {
	window.scene = next;
}, scene);
const count = (page) => page.locator('#scan-tray [data-item]').count();

async function until(check, what, timeout = 30000) {
	const end = Date.now() + timeout;

	while (!await check()) {
		assert.ok(Date.now() < end, what);
		await new Promise((resolve) => setTimeout(resolve, 150));
	}
}

test('nothing is taken behind an open card, nor with the camera off', {timeout: 110000}, async () => {
	const images = await Promise.all(['me06-011', 'me06-012', 'me06-014'].map((id) => cardImage(id)));
	const context = await browser.newContext({deviceScaleFactor: 2, viewport: {height: 900, width: 384}});

	try {
		await fakeRates(context);
		await context.grantPermissions(['camera'], {origin: harness.origin});
		await context.route(/fonts\.(googleapis|gstatic)\.com/, (route) => route.abort());
		await routeTcgdex(context);

		for (const [i, name] of ['', '-b', '-c'].entries()) {
			await context.route(`**/__test-card${name}.webp`, (route) => route.fulfill({contentType: 'image/webp', path: images[i]}));
		}

		await context.addInitScript(() => {
			sessionStorage.setItem('test-scene', JSON.stringify({background: 'box', cards: []}));
			localStorage.setItem('card-tracker:scan-holder', 'on');
		});
		await context.addInitScript(sceneCamera, {height: 1920, width: 1080});

		const page = await context.newPage();
		const errors = [];

		page.on('pageerror', (err) => errors.push(String(err)));
		await page.goto(`${harness.origin}/pokemon-card-tracker/scan`);
		await page.waitForSelector('#scan-shutter:not([disabled])', {timeout: 30000});
		await page.waitForTimeout(2500);

		await show(page, box('a'));
		await until(async () => await count(page) === 1, 'the first card is taken by itself');

		// Its card open: another one put down is left alone, then and after.
		await page.locator('#scan-tray [data-item]').first().click();
		await page.waitForSelector('#scan-confirm');
		await show(page, box('a', 'b'));
		await page.waitForTimeout(3000);
		assert.equal(await count(page), 1, 'nothing taken behind the sheet');
		await page.click('#scan-sheet-close');
		await page.waitForSelector('#scan-confirm', {state: 'detached'});
		await page.waitForTimeout(3000);
		assert.equal(await count(page), 1, 'nor as it closes');

		// The next card is taken again.
		await show(page, box('a', 'b', 'c'));
		await until(async () => await count(page) === 2, 'the next card is taken');

		// The camera off: its stream ends, coming back to the app leaves it off,
		// and a tray card still opens.
		await page.click('#scan-camera-turn-off');
		await page.waitForSelector('#scan-camera-on');
		assert.ok(await page.evaluate(() => {
			const stream = document.querySelector('.scan-video').srcObject;

			return !stream || stream.getTracks().every((track) => track.readyState === 'ended');
		}), 'the stream is stopped');
		assert.ok(await page.locator('#scan-tip').isHidden(), 'no light tip with the camera off');
		await page.screenshot({path: `${process.env.SHOTS || '/tmp'}/scan-camera-off.png`});
		await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
		await show(page, box('b'));
		await page.waitForTimeout(2000);
		assert.ok(await page.locator('#scan-shutter').isDisabled());
		assert.equal(await count(page), 2);
		await page.locator('#scan-tray [data-item]').first().click();
		await page.waitForSelector('#scan-confirm');
		await page.click('#scan-sheet-close');

		await page.click('#scan-camera-on');
		await page.waitForSelector('#scan-shutter:not([disabled])');
		await page.waitForTimeout(2500);
		await show(page, box('b', 'a'));
		await until(async () => await count(page) === 3, 'cards are taken again');
		await page.screenshot({path: `${process.env.SHOTS || '/tmp'}/scan-camera-on.png`});
		assert.deepEqual(errors, []);
	}
	finally {
		await context.close();
	}
});
