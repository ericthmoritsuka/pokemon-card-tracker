// Browser tests for closeOnBackdrop (js/sheet.js; Eric, 2026-11-30:
// "anything closes the modal, sometimes even when I press and release
// outside"). A sheet closes only on a genuine tap outside its box: a drag
// from inside to the backdrop, a tap on its padding, or a tap on a sheet
// with edits keeps it open; Escape closes it as before. Mouse and touch.
//
// Headless Chromium at 390 x 844 against a stub page on the real server
// (tests/pages-server.mjs), which imports js/sheet.js. No network.
//
// Run: PLAYWRIGHT=/path/to/node_modules/playwright node --test tests/backdrop-browser.test.mjs

import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {after, before, describe, test} from 'node:test';

import {fakeRates} from './fake-rates.mjs';
import {startPagesServer} from './pages-server.mjs';

const require = createRequire(import.meta.url);
const {chromium} = require(process.env.PLAYWRIGHT || 'playwright');

const BASE = '/pokemon-card-tracker/';
const PAGE = `<!doctype html><meta charset="utf-8"><title>Backdrop</title>
<style>dialog { padding: 40px; width: 240px; margin: auto; } dialog::backdrop { background: rgba(0, 0, 0, 0.3); }</style>
<body><script type="module">
import {closeOnBackdrop, openDialogSheet} from '${BASE}js/sheet.js';
window.openTest = (dirty) => {
	const dialog = document.createElement('dialog');
	dialog.id = 'test-sheet';
	dialog.innerHTML = '<h2 id="test-title">Pick a binder</h2><p id="test-text">Some text to select across the sheet.</p><input id="test-field" type="text"><button id="test-cancel" type="button">Cancel</button>';
	document.body.append(dialog);
	closeOnBackdrop(dialog, () => dialog.close(), {dirty});
	dialog.querySelector('#test-cancel').addEventListener('click', () => dialog.close());
	openDialogSheet(dialog, {onClose: () => dialog.remove()});
};
</script></body>`;

let server;
let browser;

before(async () => {
	server = await startPagesServer();
	browser = await chromium.launch();
});

after(async () => {
	await browser.close();
	await server.close();
});

async function sheetPage({touch = false} = {}) {
	const context = await browser.newContext({hasTouch: touch, viewport: {height: 844, width: 390}});
	await fakeRates(context);

	const page = await context.newPage();
	const errors = [];

	page.on('pageerror', (err) => errors.push(err.message));
	await page.route(`${server.origin}${BASE}backdrop-test.html`, (route) => route.fulfill({body: PAGE, contentType: 'text/html'}));
	await page.goto(`${server.origin}${BASE}backdrop-test.html`);
	await page.waitForFunction(() => typeof window.openTest === 'function');

	return {context, errors, page};
}

const open = (page, dirty = false) => page.evaluate((value) => window.openTest(value), dirty);
const isOpen = async (page) => {
	await page.waitForTimeout(150);

	return (await page.locator('#test-sheet').count()) === 1;
};

describe('closeOnBackdrop', () => {
	test('a genuine outside click closes a read-only sheet', async () => {
		const {context, errors, page} = await sheetPage();

		await open(page);
		await page.mouse.click(10, 10);
		assert.equal(await isOpen(page), false);
		assert.deepEqual(errors, []);
		await context.close();
	});

	test('a drag from inside to the backdrop, or a text selection, keeps it open', async () => {
		const {context, page} = await sheetPage();

		await open(page);

		const text = await page.locator('#test-text').boundingBox();

		await page.mouse.move(text.x + 5, text.y + 5);
		await page.mouse.down();
		await page.mouse.move(200, 20, {steps: 5});
		await page.mouse.move(10, 10, {steps: 5});
		await page.mouse.up();
		assert.equal(await isOpen(page), true, 'press inside, release outside');

		// Press outside, release inside: not a tap outside either.
		await page.mouse.move(10, 10);
		await page.mouse.down();
		await page.mouse.move(text.x + 5, text.y + 5, {steps: 5});
		await page.mouse.up();
		assert.equal(await isOpen(page), true, 'press outside, release inside');
		await context.close();
	});

	test('a tap on the sheet\'s padding keeps it open', async () => {
		const {context, page} = await sheetPage();

		await open(page);

		const box = await page.locator('#test-sheet').boundingBox();

		await page.mouse.click(box.x + 6, box.y + 6);
		await page.mouse.click(box.x + box.width - 6, box.y + box.height - 6);
		assert.equal(await isOpen(page), true);
		await context.close();
	});

	test('touch: a tap outside closes it, a tap on the sheet does not', async () => {
		const {context, page} = await sheetPage({touch: true});

		await open(page);

		const box = await page.locator('#test-sheet').boundingBox();

		await page.touchscreen.tap(box.x + 6, box.y + 6);
		assert.equal(await isOpen(page), true, 'padding');
		await page.touchscreen.tap(10, 10);
		assert.equal(await isOpen(page), false, 'outside');
		await context.close();
	});

	test('dirty tracking: untouched closes, typed text does not, Escape and Cancel still close', async () => {
		const {context, page} = await sheetPage();

		await open(page, true);
		await page.mouse.click(10, 10);
		assert.equal(await isOpen(page), false, 'untouched closes');

		await open(page, true);
		await page.fill('#test-field', 'Kanto box');
		await page.mouse.click(10, 10);
		assert.equal(await isOpen(page), true, 'typed text keeps it open');
		await page.keyboard.press('Escape');
		assert.equal(await isOpen(page), false, 'Escape closes it');

		await open(page, true);
		await page.fill('#test-field', 'Johto box');
		await page.click('#test-cancel');
		assert.equal(await isOpen(page), false, 'Cancel closes it');
		await context.close();
	});

	test('Escape closes a read-only sheet as before', async () => {
		const {context, page} = await sheetPage();

		await open(page);
		await page.keyboard.press('Escape');
		assert.equal(await isOpen(page), false);
		await context.close();
	});
});
