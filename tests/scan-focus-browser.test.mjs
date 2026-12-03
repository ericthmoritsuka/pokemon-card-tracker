// The scanner's lens choice and tap to focus (Eric, 2026-12-03: on his
// Galaxy A57 the picture would not come sharp, and a tap did not focus), in
// headless Chromium against tests/scan-harness.mjs (Supabase is never
// reached). The camera is tests/scan-scene.mjs's canvas, dressed as an
// Android phone with two rear lenses: enumerateDevices lists "camera2 2,
// facing back" (an ultra-wide, the one a bare "rear camera" ask opens) ahead
// of "camera2 0, facing back" (the main lens); each stream's track reports
// the lens it was opened on, focus modes continuous, manual, and
// single-shot, and records every focus it is asked for.
//
// Run: PLAYWRIGHT=/path/to/node_modules/playwright node --test tests/scan-focus-browser.test.mjs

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
const LENS_KEY = 'card-tracker:scan-lens';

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
// stream handed out, window.focusAsked every focus set asked of a track.
// focus: whether the lenses offer focus modes at all.
function fakeLenses(focus) {
	const inner = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);

	window.opened = [];
	window.focusAsked = [];
	navigator.mediaDevices.enumerateDevices = async () => [
		{deviceId: 'uw', groupId: 'g', kind: 'videoinput', label: 'camera2 2, facing back'},
		{deviceId: 'front', groupId: 'g', kind: 'videoinput', label: 'camera2 1, facing front'},
		{deviceId: 'main', groupId: 'g', kind: 'videoinput', label: 'camera2 0, facing back'},
	];
	navigator.mediaDevices.getSupportedConstraints = () => ({deviceId: true, facingMode: true, focusMode: true, pointsOfInterest: true});
	navigator.mediaDevices.getUserMedia = async (constraints) => {
		const wanted = constraints && constraints.video && constraints.video.deviceId;
		const lens = wanted ? wanted.exact : 'uw';
		const stream = await inner(constraints);
		const track = stream.getVideoTracks()[0];
		const settings = track.getSettings.bind(track);
		const capabilities = track.getCapabilities ? track.getCapabilities.bind(track) : () => ({});
		const apply = track.applyConstraints.bind(track);

		window.opened.push(lens);
		Object.defineProperty(track, 'label', {value: lens === 'main' ? 'camera2 0, facing back' : 'camera2 2, facing back'});
		track.getSettings = () => ({...settings(), deviceId: lens});
		track.getCapabilities = () => ({...capabilities(), ...(focus ? {focusDistance: {max: 10, min: 0.1, step: 0.01}, focusMode: ['manual', 'single-shot', 'continuous']} : {})});
		track.applyConstraints = async (asked) => {
			const sets = asked && asked.advanced ? asked.advanced.filter((one) => 'focusMode' in one || 'focusDistance' in one || 'pointsOfInterest' in one) : [];

			if (sets.length) {
				window.focusAsked.push(...sets.map((one) => ({...one, lens})));

				return;
			}

			return apply(asked);
		};

		return stream;
	};
}

async function open({focus = true, holder = false, lens = null} = {}) {
	const context = await browser.newContext({deviceScaleFactor: 2, viewport: {height: 740, width: 360}});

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
	await context.addInitScript(fakeLenses, focus);
	await context.addInitScript(({holder: on, lens: chosen, key}) => {
		if (localStorage.getItem('card-tracker:scan-holder') === null) {
			localStorage.setItem('card-tracker:scan-holder', on ? 'on' : 'off');

			if (chosen) {
				localStorage.setItem(key, chosen);
			}
		}
	}, {holder, key: LENS_KEY, lens});

	const page = await context.newPage();
	const errors = [];

	page.on('pageerror', (err) => errors.push(String(err)));
	await page.goto(`${harness.origin}${BASE}scan`);
	await page.waitForSelector('#scan-guide:not([hidden])', {timeout: 30000});
	await page.waitForFunction(() => document.getElementById('scan-video').videoWidth > 0);
	await page.waitForSelector('#scan-shutter:not([disabled])');
	// The start's own ask for continuous focus is not a tap's.
	assert.ok((await focusAsked(page)).every((one) => one.focusMode === 'continuous' && !one.pointsOfInterest));
	await page.evaluate(() => {
		window.focusAsked = [];
	});

	return {context, errors, page};
}

const opened = (page) => page.evaluate(() => window.opened);
const focusAsked = (page) => page.evaluate(() => window.focusAsked);

async function until(check, what, timeout = 15000) {
	const end = Date.now() + timeout;

	while (!(await check())) {
		assert.ok(Date.now() < end, what);
		await new Promise((resolve) => setTimeout(resolve, 100));
	}
}

// A tap at a share of the video's box.
async function tapVideo(page, x, y) {
	const box = await page.locator('#scan-video').boundingBox();

	await page.mouse.click(box.x + box.width * x, box.y + box.height * y);
}

describe('the lens', () => {
	test('opens the main rear lens, not the one a bare ask gives', async () => {
		const {context, errors, page} = await open();

		assert.deepEqual(await opened(page), ['main']);
		assert.deepEqual(errors, []);
		await context.close();
	});

	test('Scanner settings lists the lenses, and a pick reopens the camera on it and is kept', async () => {
		const {context, errors, page} = await open();

		await page.click('#scan-settings-open');
		await page.waitForSelector('#scan-lens-values');
		assert.deepEqual(await page.locator('#scan-lens-values .scan-lens-name').evaluateAll((nodes) => nodes.map((node) => node.textContent)), ['Main', 'Lens 2']);
		// The main lens has been open, so its numbers are known; Lens 2's not yet.
		assert.match(await page.textContent('#scan-lens-1 .scan-lens-detail'), /from 10 cm$/);
		assert.equal(await page.locator('#scan-lens-2 .scan-lens-detail').count(), 0);
		assert.equal(await page.getAttribute('#scan-lens-1', 'aria-pressed'), 'true');

		await page.click('#scan-lens-2');
		await until(async () => (await opened(page)).at(-1) === 'uw', 'the camera reopens on lens 2');
		await until(async () => (await page.getAttribute('#scan-lens-2', 'aria-pressed')) === 'true', 'Lens 2 shows as chosen');
		assert.equal(await page.evaluate((key) => localStorage.getItem(key), LENS_KEY), 'uw');

		await page.reload();
		await page.waitForSelector('#scan-shutter:not([disabled])');
		assert.deepEqual(await opened(page), ['uw']);

		await page.click('#scan-settings-open');
		await page.click('#scan-lens-1');
		await until(async () => (await opened(page)).at(-1) === 'main', 'Main lens reopens the main lens');
		assert.equal(await page.evaluate((key) => localStorage.getItem(key), LENS_KEY), null);
		assert.deepEqual(errors, []);
		await context.close();
	});

	test('Scanner settings shows This camera: the lens and its closest focus', async () => {
		const {context, errors, page} = await open();

		await page.click('#scan-settings-open');
		await page.waitForSelector('#scan-camera-details');

		const lines = await page.locator('#scan-camera-details .scan-camera-line').evaluateAll((nodes) => nodes.map((node) => node.textContent));

		assert.equal(lines[0], 'Lens: camera2 0, facing back');
		assert.match(lines[1], /^Picture: \d+ x \d+/);
		assert.ok(lines.includes('Closest focus: 10 cm'), lines.join(' | '));
		assert.deepEqual(errors, []);
		await context.close();
	});

	test('the lens chip over the camera names the lens and opens the lens sheet', async () => {
		const {context, errors, page} = await open();

		assert.equal(await page.textContent('#scan-lens-open'), 'Main');
		await page.click('#scan-lens-open');
		await page.waitForSelector('#scan-lens-sheet');
		await page.click('#scan-lens-sheet #scan-lens-2');
		await until(async () => (await opened(page)).at(-1) === 'uw', 'the camera reopens on lens 2');
		await until(async () => (await page.textContent('#scan-lens-open')) === 'Lens 2', 'the chip names Lens 2');
		assert.deepEqual(errors, []);
		await context.close();
	});

	test('Check all lenses opens each lens for its numbers, then the camera comes back', async () => {
		const {context, errors, page} = await open();

		await page.click('#scan-settings-open');
		await page.click('#scan-lens-check');
		await until(async () => (await opened(page)).length >= 4, 'each lens, then the camera again');
		assert.deepEqual(await opened(page), ['main', 'main', 'uw', 'main']);
		await page.waitForSelector('#scan-shutter:not([disabled])');
		await until(async () => (await page.locator('#scan-camera-details .scan-camera-other').count()) === 1, 'Lens 2 listed');
		assert.match(await page.textContent('#scan-camera-details .scan-camera-other'), /^Lens 2: camera2 2, facing back · .*from 10 cm/);
		assert.equal(await page.locator('#scan-lens-2 .scan-lens-detail').count(), 1);
		assert.deepEqual(errors, []);
		await context.close();
	});

	test('a chosen lens the phone no longer lists falls back to the main one', async () => {
		const {context, errors, page} = await open({lens: 'gone'});

		assert.deepEqual(await opened(page), ['main']);
		assert.deepEqual(errors, []);
		await context.close();
	});
});

describe('tap to focus', () => {
	test('a tap lets the focus go, then focuses where it landed, with a ring', async () => {
		const {context, errors, page} = await open();

		await tapVideo(page, 0.25, 0.75);
		await until(async () => (await focusAsked(page)).length >= 2, 'two focus asks');

		const [release, focusOn] = await focusAsked(page);

		assert.equal(release.focusMode, 'manual');
		assert.equal(focusOn.focusMode, 'continuous');
		assert.equal(focusOn.lens, 'main');

		// The video is drawn with object-fit: cover, so its box is the frame's
		// box less what is cut: the tap is near (0.25, 0.75) of the frame, and
		// a portrait frame's point turns a quarter turn onto the sensor.
		const [point] = focusOn.pointsOfInterest;

		assert.ok(Math.abs(point.x - 0.75) < 0.08, `sensor x ${point.x}`);
		assert.ok(Math.abs(point.y - 0.75) < 0.08, `sensor y ${point.y}`);
		assert.equal(await page.isVisible('#scan-focus-ring'), true);
		assert.deepEqual(errors, []);
		await context.close();
	});

	test('a tap on a control over the picture does not focus', async () => {
		const {context, errors, page} = await open();

		await page.click('#scan-holder');
		await new Promise((resolve) => setTimeout(resolve, 500));
		assert.deepEqual(await focusAsked(page), []);
		assert.deepEqual(errors, []);
		await context.close();
	});

	test('a camera that offers no focus says so on a tap', async () => {
		const {context, errors, page} = await open({focus: false});

		await tapVideo(page, 0.5, 0.5);
		await until(async () => (await page.textContent('#scan-note')).includes('sets its own focus'), 'the note');
		assert.deepEqual(await focusAsked(page), []);
		assert.deepEqual(errors, []);
		await context.close();
	});

	test('holder mode asks for no focus of its own', async () => {
		const {context, errors, page} = await open({holder: true});

		await new Promise((resolve) => setTimeout(resolve, 2500));
		assert.deepEqual(await focusAsked(page), []);
		assert.deepEqual(errors, []);
		await context.close();
	});
});
