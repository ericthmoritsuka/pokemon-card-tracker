// The scanner's brightness (Eric, 2026-12-03: the torch is all or nothing,
// and a card under it may be washed out or too dark), in headless Chromium
// against tests/scan-harness.mjs (Supabase is never reached). The camera is
// tests/scan-scene.mjs's canvas, dressed as an Android phone with two rear
// lenses (as in tests/scan-focus-browser.test.mjs) whose tracks report, or
// do not report, exposure compensation from -2 to 2 in steps of 0.5, and
// record each brightness and focus they are asked for.
//
// Run: PLAYWRIGHT=/path/to/node_modules/playwright node --test tests/scan-brightness-browser.test.mjs
// SHOTS=<dir> also writes the controls row at 360 px to <dir>/scan-brightness-360.png.

import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import path from 'node:path';
import {after, before, describe, test} from 'node:test';

import {fakeRates} from './fake-rates.mjs';
import {routeTcgdex, startScanHarness} from './scan-harness.mjs';
import {sceneCamera} from './scan-scene.mjs';

const require = createRequire(import.meta.url);
const {chromium} = require(process.env.PLAYWRIGHT || 'playwright');

const BASE = '/pokemon-card-tracker/';
const BRIGHTNESS_KEY = 'card-tracker:scan-brightness';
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

// In the page after the scene camera. window.opened lists the lens of each
// stream handed out, window.exposureAsked every brightness asked of a
// track, window.focusAsked every focus set. exposure: whether the lenses
// offer exposure compensation.
function fakeLenses({exposure, torch}) {
	const inner = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);

	window.opened = [];
	window.exposureAsked = [];
	window.focusAsked = [];
	navigator.mediaDevices.enumerateDevices = async () => [
		{deviceId: 'uw', groupId: 'g', kind: 'videoinput', label: 'camera2 2, facing back'},
		{deviceId: 'main', groupId: 'g', kind: 'videoinput', label: 'camera2 0, facing back'},
	];
	navigator.mediaDevices.getSupportedConstraints = () => ({deviceId: true, exposureCompensation: true, facingMode: true, focusMode: true, pointsOfInterest: true});
	navigator.mediaDevices.getUserMedia = async (constraints) => {
		const wanted = constraints && constraints.video && constraints.video.deviceId;
		const lens = wanted ? wanted.exact : 'uw';
		const stream = await inner(constraints);
		const track = stream.getVideoTracks()[0];
		const settings = track.getSettings.bind(track);
		const capabilities = track.getCapabilities ? track.getCapabilities.bind(track) : () => ({});
		const apply = track.applyConstraints.bind(track);
		let compensation = 0;

		window.opened.push(lens);
		Object.defineProperty(track, 'label', {value: lens === 'main' ? 'camera2 0, facing back' : 'camera2 2, facing back'});
		track.getSettings = () => ({...settings(), deviceId: lens, ...(exposure ? {exposureCompensation: compensation, exposureMode: 'continuous'} : {})});
		track.getCapabilities = () => ({
			...capabilities(),
			exposureMode: ['continuous'],
			focusDistance: {max: 10, min: 0.1, step: 0.01},
			focusMode: ['manual', 'single-shot', 'continuous'],
			...(exposure ? {exposureCompensation: {max: 2, min: -2, step: 0.5}} : {}),
			...(torch ? {torch: true} : {}),
		});
		track.applyConstraints = async (asked) => {
			const sets = asked && asked.advanced ? asked.advanced : [];
			const focus = sets.filter((one) => 'focusMode' in one || 'focusDistance' in one || 'pointsOfInterest' in one);
			const bright = sets.filter((one) => 'exposureCompensation' in one && !('focusMode' in one));

			if (focus.length || bright.length) {
				window.focusAsked.push(...focus.map((one) => ({...one, lens})));
				window.exposureAsked.push(...bright.map((one) => ({...one, lens})));

				for (const one of sets) {
					if ('exposureCompensation' in one) {
						compensation = one.exposureCompensation;
					}
				}

				// A real camera takes a frame or two to change.
				await new Promise((resolve) => setTimeout(resolve, 60));

				return;
			}

			return apply(asked);
		};

		return stream;
	};
}

async function open({exposure = true, kept = null, lens = null, torch = false, viewport = {height: 740, width: 360}} = {}) {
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
	await context.addInitScript(fakeLenses, {exposure, torch});
	await context.addInitScript(({chosen, key, value}) => {
		if (localStorage.getItem('card-tracker:scan-holder') === null) {
			localStorage.setItem('card-tracker:scan-holder', 'off');

			if (chosen) {
				localStorage.setItem('card-tracker:scan-lens', chosen);
			}

			if (value) {
				localStorage.setItem(key, JSON.stringify(value));
			}
		}
	}, {chosen: lens, key: BRIGHTNESS_KEY, value: kept});

	const page = await context.newPage();
	const errors = [];

	page.on('pageerror', (err) => errors.push(String(err)));
	await page.goto(`${harness.origin}${BASE}scan`);
	await page.waitForSelector('#scan-guide:not([hidden])', {timeout: 30000});
	await page.waitForFunction(() => document.getElementById('scan-video').videoWidth > 0);
	await page.waitForSelector('#scan-shutter:not([disabled])');

	return {context, errors, page};
}

const asked = (page, name) => page.evaluate((key) => window[key], name);
const kept = (page) => page.evaluate((key) => JSON.parse(localStorage.getItem(key) || '{}'), BRIGHTNESS_KEY);

async function until(check, what, timeout = 15000) {
	const end = Date.now() + timeout;

	while (!(await check())) {
		assert.ok(Date.now() < end, what);
		await new Promise((resolve) => setTimeout(resolve, 100));
	}
}

async function cameraLines(page) {
	await page.click('#scan-settings-open');
	await page.waitForSelector('#scan-camera-details');

	return page.locator('#scan-camera-details .scan-camera-line').evaluateAll((nodes) => nodes.map((node) => node.textContent));
}

describe('brightness', () => {
	test('a camera with no exposure compensation shows no control, and This camera says why', async () => {
		const {context, errors, page} = await open({exposure: false});

		assert.equal(await page.isVisible('#scan-brightness'), false);
		assert.ok((await cameraLines(page)).includes('Brightness: no control (this camera reports no exposure compensation)'));
		assert.deepEqual(await asked(page, 'exposureAsked'), []);
		assert.deepEqual(errors, []);
		await context.close();
	});

	test('the sun beside the torch opens a slider on the camera\'s range; a step sets it and the lens keeps it', async () => {
		const {context, errors, page} = await open();

		assert.equal(await page.isVisible('#scan-brightness'), true);
		assert.equal(await page.isVisible('#scan-brightness-panel'), false);
		// Each session starts at 0, so the camera is asked nothing yet.
		assert.deepEqual(await asked(page, 'exposureAsked'), []);

		await page.click('#scan-brightness');
		assert.equal(await page.getAttribute('#scan-brightness', 'aria-expanded'), 'true');
		assert.deepEqual(await page.$eval('#scan-brightness-slider', (input) => [input.min, input.max, input.step, input.value]), ['-2', '2', '0.5', '0']);
		assert.equal(await page.textContent('#scan-brightness-value'), '0 EV');

		await page.click('#scan-brightness-up');
		await until(async () => (await page.textContent('#scan-brightness-value')) === '+0.5 EV', 'the value reads +0.5');
		assert.deepEqual(await asked(page, 'exposureAsked'), [{exposureCompensation: 0.5, lens: 'main'}]);
		assert.deepEqual(await kept(page), {main: 0.5});
		assert.match(await page.getAttribute('#scan-brightness', 'class'), /is-changed/);

		// The slider is in the camera's steps: 1.3 is taken as 1.5.
		await page.$eval('#scan-brightness-slider', (input) => {
			input.value = '1.3';
			input.dispatchEvent(new Event('input', {bubbles: true}));
		});
		await until(async () => (await page.textContent('#scan-brightness-value')) === '+1.5 EV', 'the value reads +1.5');
		assert.equal((await asked(page, 'exposureAsked')).at(-1).exposureCompensation, 1.5);

		// Back to 0 forgets the lens's brightness.
		for (let i = 0; i < 3; i++) {
			await page.click('#scan-brightness-down');
		}

		await until(async () => (await page.textContent('#scan-brightness-value')) === '0 EV', 'the value reads 0');
		assert.deepEqual(await kept(page), {});
		const lines = await cameraLines(page);

		assert.ok(lines.includes('Brightness: 0 EV (-2 to +2)'), lines.join(' | '));
		assert.deepEqual(errors, []);
		await context.close();
	});

	test('a slider dragged asks the camera one value at a time, ending on the last', async () => {
		const {context, errors, page} = await open();

		await page.click('#scan-brightness');
		await page.$eval('#scan-brightness-slider', (input) => {
			for (const value of ['-0.5', '-1', '-1.5', '-2']) {
				input.value = value;
				input.dispatchEvent(new Event('input', {bubbles: true}));
			}
		});
		await until(async () => (await page.textContent('#scan-brightness-value')) === '-2 EV', 'the value reads -2');

		const values = (await asked(page, 'exposureAsked')).map((one) => one.exposureCompensation);

		assert.ok(values.length < 4, `asked ${values.join(', ')}`);
		assert.equal(values.at(-1), -2);
		assert.deepEqual(errors, []);
		await context.close();
	});

	test('a lens opens at the brightness kept for it', async () => {
		const {context, errors, page} = await open({kept: {main: 1, uw: -1}});

		await until(async () => (await asked(page, 'exposureAsked')).length === 1, 'the kept brightness is asked');
		assert.deepEqual(await asked(page, 'exposureAsked'), [{exposureCompensation: 1, lens: 'main'}]);
		await page.click('#scan-brightness');
		await until(async () => (await page.textContent('#scan-brightness-value')) === '+1 EV', 'the value reads +1');
		assert.deepEqual(errors, []);
		await context.close();
	});

	test('a tap to focus keeps the brightness', async () => {
		const {context, errors, page} = await open({kept: {main: 1}});

		await until(async () => (await asked(page, 'exposureAsked')).length === 1, 'the kept brightness is asked');
		await page.evaluate(() => {
			window.focusAsked = [];
		});

		const box = await page.locator('#scan-video').boundingBox();

		await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.4);
		await until(async () => (await asked(page, 'focusAsked')).length >= 2, 'two focus asks');

		const focusOn = (await asked(page, 'focusAsked')).at(-1);

		assert.equal(focusOn.focusMode, 'continuous');
		assert.equal(focusOn.exposureCompensation, 1);
		assert.deepEqual(errors, []);
		await context.close();
	});

	for (const width of [324, 360, 384, 412]) test(`at ${width} px the controls row fits beside Holder, with the strip above it`, async () => {
		// The widest row: a torch, and Lens 2's chip.
		const {context, errors, page} = await open({lens: 'uw', torch: true, viewport: {height: 740, width}});

		await page.click('#scan-brightness');

		const boxes = await page.evaluate(() => {
			const box = (id) => {
				const node = document.getElementById(id);

				if (!node || node.hidden) {
					return null;
				}

				const rect = node.getBoundingClientRect();

				return {bottom: rect.bottom, left: rect.left, right: rect.right, top: rect.top};
			};

			return {
				brightness: box('scan-brightness'),
				holder: box('scan-holder'),
				lens: box('scan-lens-open'),
				panel: box('scan-brightness-panel'),
				settings: box('scan-settings-open'),
				stage: box('scan-stage'),
				torch: box('scan-torch'),
			};
		});

		if (process.env.SHOTS) {
			await page.screenshot({clip: {height: 220, width, x: 0, y: boxes.stage.bottom - 220}, path: path.join(process.env.SHOTS, `scan-brightness-${width}.png`)});
		}

		const row = [boxes.settings, boxes.torch, boxes.brightness, boxes.lens].filter(Boolean);

		assert.ok(boxes.torch && boxes.brightness && boxes.lens, 'the torch, the sun, and the lens chip show');

		for (const one of row) {
			assert.ok(one.left >= boxes.stage.left && one.bottom <= boxes.stage.bottom, 'inside the camera');
			assert.ok(!boxes.holder || one.right <= boxes.holder.left || one.bottom <= boxes.holder.top, 'clear of Holder');
			assert.ok(one.top >= boxes.panel.bottom, 'below the strip');
		}

		assert.ok(boxes.panel.left >= boxes.stage.left && boxes.panel.right <= boxes.stage.right, 'the strip inside the camera');
		assert.deepEqual(errors, []);
		await context.close();
	});
});
