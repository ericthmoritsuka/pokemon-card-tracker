// The scanner's zoom chips and holder mode's remembered zoom (Eric,
// 2026-11-30: on a Galaxy A57 in the holder, 2x still looked halfway there),
// in headless Chromium, against tests/scan-harness.mjs (Supabase is never
// reached). The camera is tests/scan-scene.mjs's canvas, with a zoom
// capability faked onto its track: getCapabilities offers zoom 1 up to the
// test's max, applyConstraints({advanced: [{zoom}]}) is recorded and read
// back by getSettings, as Android Chrome does.
//
// Run: PLAYWRIGHT=/path/to/node_modules/playwright node --test tests/scan-zoom-browser.test.mjs

import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {after, before, describe, test} from 'node:test';

import {fakeRates} from './fake-rates.mjs';
import {routeTcgdex, startScanHarness} from './scan-harness.mjs';
import {sceneCamera} from './scan-scene.mjs';

const require = createRequire(import.meta.url);
const {chromium} = require(process.env.PLAYWRIGHT || 'playwright');

const BASE = '/pokemon-card-tracker/';
const FRAME = {height: 3840, width: 2160};
const ZOOM_KEY = 'card-tracker:scan-holder-zoom';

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

// In the page after the scene camera: the track getUserMedia hands out
// reports a zoom range from 1 to `max` and keeps the zoom it was asked for
// (window.zoomAsked lists every ask). A reload is a new camera, at 1x.
function fakeZoom(max) {
	const inner = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);

	window.zoomAsked = [];
	window.zoomNow = 1;
	navigator.mediaDevices.getUserMedia = async (constraints) => {
		const stream = await inner(constraints);
		const track = stream.getVideoTracks()[0];
		const settings = track.getSettings.bind(track);
		const capabilities = track.getCapabilities ? track.getCapabilities.bind(track) : () => ({});
		const apply = track.applyConstraints.bind(track);

		track.getCapabilities = () => ({...capabilities(), zoom: {max, min: 1, step: 0.1}});
		track.getSettings = () => ({...settings(), zoom: window.zoomNow});
		track.applyConstraints = async (wanted) => {
			const zoom = wanted && wanted.advanced && wanted.advanced.find((one) => typeof one.zoom === 'number');

			if (zoom) {
				window.zoomAsked.push(zoom.zoom);
				window.zoomNow = zoom.zoom;

				return;
			}

			return apply(wanted);
		};

		return stream;
	};
}

// holder: the mode the scanner opens in (the switch's choice, set once, so a
// reload keeps what the page made it). zoom: what the phone remembered from
// an earlier visit, when given.
async function open({holder = false, max = 8, viewport = {height: 740, width: 360}, zoom = null} = {}) {
	const context = await browser.newContext({deviceScaleFactor: 2, viewport});

	await fakeRates(context);
	await context.grantPermissions(['camera'], {origin: harness.origin});
	await context.route(/fonts\.(googleapis|gstatic)\.com/, (route) => route.abort());
	await routeTcgdex(context);
	await context.addInitScript(() => {
		if (sessionStorage.getItem('test-scene') === null) {
			sessionStorage.setItem('test-scene', JSON.stringify({background: 'box', cards: []}));
		}
	});
	await context.addInitScript(sceneCamera, FRAME);
	await context.addInitScript(fakeZoom, max);
	await context.addInitScript(({holder: on, zoom: remembered}) => {
		if (localStorage.getItem('card-tracker:scan-holder') === null) {
			localStorage.setItem('card-tracker:scan-holder', on ? 'on' : 'off');

			if (remembered !== null) {
				localStorage.setItem('card-tracker:scan-holder-zoom', String(remembered));
			}
		}
	}, {holder, zoom});

	const page = await context.newPage();
	const errors = [];

	page.on('pageerror', (err) => errors.push(String(err)));
	await page.goto(`${harness.origin}${BASE}scan`);
	await page.waitForSelector('#scan-guide:not([hidden])', {timeout: 30000});
	await page.waitForFunction(() => document.getElementById('scan-video').videoWidth > 0);
	await page.waitForSelector('#scan-shutter:not([disabled])');

	return {context, errors, page};
}

const chips = (page) => page.locator('#scan-zoom .scan-chip').evaluateAll((nodes) => nodes.map((node) => node.textContent));
const pressed = (page) => page.locator('#scan-zoom .scan-chip[aria-pressed="true"]').evaluateAll((nodes) => nodes.map((node) => node.textContent));
const asked = (page) => page.evaluate(() => window.zoomAsked);
const kept = (page) => page.evaluate((key) => localStorage.getItem(key), ZOOM_KEY);

async function until(check, what, timeout = 15000) {
	const end = Date.now() + timeout;

	while (!(await check())) {
		assert.ok(Date.now() < end, what);
		await new Promise((resolve) => setTimeout(resolve, 100));
	}
}

describe('the zoom chips', () => {
	test('a camera that zooms to 8x shows 1x to 4x and no extra chip', async () => {
		const {context, errors, page} = await open({max: 8});

		assert.deepEqual(await chips(page), ['1x', '1.5x', '2x', '2.5x', '3x', '4x']);
		assert.deepEqual(await pressed(page), ['1x']);
		assert.deepEqual(errors, []);
		await context.close();
	});

	test('a camera that zooms to 3.7x ends the row with 3.7x', async () => {
		const {context, errors, page} = await open({max: 3.7});

		assert.deepEqual(await chips(page), ['1x', '1.5x', '2x', '2.5x', '3x', '3.7x']);
		await page.click('#scan-zoom .scan-chip:last-child');
		await until(async () => (await pressed(page)).join() === '3.7x', 'the 3.7x chip pressed');
		assert.deepEqual(await asked(page), [3.7]);
		assert.deepEqual(errors, []);
		await context.close();
	});

	test('a camera that zooms to 1.8x shows 1x and 1.5x only', async () => {
		const {context, errors, page} = await open({max: 1.8});

		assert.deepEqual(await chips(page), ['1x', '1.5x']);
		assert.deepEqual(errors, []);
		await context.close();
	});

	test('a camera that zooms to exactly 4x, or to 3x, adds nothing', async () => {
		for (const [max, wanted] of [[4, ['1x', '1.5x', '2x', '2.5x', '3x', '4x']], [3, ['1x', '1.5x', '2x', '2.5x', '3x']]]) {
			const {context, page} = await open({max});

			assert.deepEqual(await chips(page), wanted, `max ${max}`);
			await context.close();
		}
	});

	test('the row is one line of at least 44 px chips inside 360 px and inside 390 px', async () => {
		for (const viewport of [{height: 740, width: 360}, {height: 844, width: 390}]) {
			const {context, page} = await open({max: 8, viewport});

			await page.click('#scan-zoom .scan-chip:nth-child(6)');
			await until(async () => (await pressed(page)).join() === '4x', 'the 4x chip pressed');

			const boxes = await page.locator('#scan-zoom .scan-chip').evaluateAll((nodes) => nodes.map((node) => {
				const box = node.getBoundingClientRect();

				return {height: box.height, left: box.left, right: box.right, top: box.top, width: box.width};
			}));

			assert.equal(boxes.length, 6);
			assert.equal(new Set(boxes.map((box) => Math.round(box.top))).size, 1, `one row at ${viewport.width}`);
			assert.ok(boxes.every((box) => box.height >= 44 && box.width >= 44), `44 px targets at ${viewport.width}`);
			assert.ok(boxes[0].left >= 0 && boxes[5].right <= viewport.width, `inside the screen at ${viewport.width}`);
			await context.close();
		}
	});
});

describe('holder mode remembers the zoom', () => {
	test('a zoom chosen in holder mode is kept and applied, clamped, on the next start', async () => {
		const {context, errors, page} = await open({holder: true, max: 3.7});

		assert.deepEqual(await asked(page), [], 'nothing remembered yet, so the camera keeps its default');
		await page.click('#scan-zoom .scan-chip:nth-child(5)');
		await until(async () => (await pressed(page)).join() === '3x', 'the 3x chip pressed');
		assert.equal(await kept(page), '3');
		await page.reload();
		await page.waitForSelector('#scan-shutter:not([disabled])');
		await until(async () => (await pressed(page)).join() === '3x', 'the next start at 3x');
		assert.deepEqual(await asked(page), [3]);

		// A smaller camera than the one that remembered it: held inside its range.
		await page.evaluate((key) => localStorage.setItem(key, '8'), ZOOM_KEY);
		await page.reload();
		await page.waitForSelector('#scan-shutter:not([disabled])');
		await until(async () => (await pressed(page)).join() === '3.7x', 'clamped to the camera top');
		assert.deepEqual(await asked(page), [3.7]);
		assert.equal(await kept(page), '8', 'what the phone remembered is not rewritten by the clamp');
		assert.deepEqual(errors, []);
		await context.close();
	});

	test('a hand-held start stays at the camera default and does not remember a zoom chosen there', async () => {
		const {context, errors, page} = await open({holder: false, max: 8, zoom: 3});

		assert.deepEqual(await asked(page), []);
		assert.deepEqual(await pressed(page), ['1x']);
		await page.click('#scan-zoom .scan-chip:nth-child(3)');
		await until(async () => (await pressed(page)).join() === '2x', 'the 2x chip pressed');
		assert.equal(await kept(page), '3', 'holder zoom untouched by a hand-held choice');
		assert.deepEqual(errors, []);
		await context.close();
	});

	test('switching to Holder applies the remembered zoom, and back to Hand-held returns to the default', async () => {
		const {context, errors, page} = await open({holder: false, max: 8, zoom: 2.5});

		await page.click('#scan-holder');
		await page.click('#scan-holder');
		assert.equal(await page.locator('#scan-holder').getAttribute('data-holder'), 'on');
		await until(async () => (await pressed(page)).join() === '2.5x', 'holder mode at 2.5x');
		assert.deepEqual(await asked(page), [2.5]);
		await page.click('#scan-holder');
		await page.click('#scan-holder');
		assert.equal(await page.locator('#scan-holder').getAttribute('data-holder'), 'off');
		await until(async () => (await pressed(page)).join() === '1x', 'hand-held at the default again');
		assert.deepEqual(await asked(page), [2.5, 1]);
		assert.equal(await kept(page), '2.5');
		assert.deepEqual(errors, []);
		await context.close();
	});

	test('a camera without zoom, or a phone that cannot keep a setting, still scans', async () => {
		const {context, errors, page} = await open({holder: true, max: 1, zoom: 3});

		assert.equal(await page.locator('#scan-zoom').evaluate((node) => node.hidden), true);
		assert.deepEqual(await asked(page), []);
		await context.close();

		const blocked = await open({holder: true, max: 8});

		await blocked.page.evaluate(() => {
			Storage.prototype.setItem = () => {
				throw new DOMException('Blocked', 'SecurityError');
			};
		});
		await blocked.page.click('#scan-zoom .scan-chip:nth-child(4)');
		await until(async () => (await pressed(blocked.page)).join() === '2.5x', 'the chip still works');
		assert.deepEqual(errors, []);
		assert.deepEqual(blocked.errors, []);
		await blocked.context.close();
	});
});
