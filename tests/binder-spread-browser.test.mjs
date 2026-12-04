// Browser tests for binder spreads and the page turn (js/binder-spread.js),
// cover images (js/binder-cover.js), and presets (js/binder-presets.js), in
// headless Chromium against tests/binder-spread-harness.mjs: a 9-pocket zip
// binder with cards, a placeholder, and a pocket left empty on purpose.
//
// Phones are 360 x 740 portrait and 740 x 360 landscape, with touch. Swipes
// are real touch sequences sent through the DevTools protocol. Supabase is
// tests/photos-fake-storage.mjs (the fake project plus the card-photos
// bucket with supabase/photos.sql's rules), never the real one; card images
// are a few real TCGdex scans fetched once by Node, or drawn stand-ins.
//
// Screenshots go to /tmp/spread-*.png (SHOTS to change the folder).
//
// Run: PLAYWRIGHT=/path/to/node_modules/playwright node --test tests/binder-spread-browser.test.mjs

import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {after, before, describe, test} from 'node:test';

import {HARNESS_PATH, routeHarness, startHarness} from './binder-spread-harness.mjs';
import {fakeRates} from './fake-rates.mjs';
import {FakeStorageSupabase} from './photos-fake-storage.mjs';

const require = createRequire(import.meta.url);
const {chromium} = require(process.env.PLAYWRIGHT || 'playwright');

const PORTRAIT = {height: 740, width: 360};
const LANDSCAPE = {height: 360, width: 740};
const SHOTS = process.env.SHOTS || '/tmp';

let harness;
let browser;
const images = new Map();

before(async () => {
	harness = await startHarness();
	browser = await chromium.launch();

	for (let n = 1; n <= 16; n++) {
		try {
			const response = await fetch(`https://assets.tcgdex.net/en/base/base1/${n}/low.webp`);

			if (response.ok) {
				images.set(String(n), Buffer.from(await response.arrayBuffer()));
			}
		}
		catch {
			// A drawn stand-in instead.
		}
	}

	if (!images.size) {
		console.log('# TCGdex was not reachable: pockets show drawn stand-in cards.');
	}
});

after(async () => {
	await browser.close();
	await harness.close();
});

const standIn = (n) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="245" height="342"><rect width="245" height="342" rx="12" fill="hsl(${n * 37} 55% 55%)"/><rect x="16" y="40" width="213" height="140" fill="#ffffff55"/><text x="20" y="30" font-size="20" font-family="sans-serif">Card ${n}</text></svg>`);

async function device(fake, {reducedMotion = 'no-preference', user = null, viewport = PORTRAIT} = {}) {
	const context = await browser.newContext({deviceScaleFactor: 2, hasTouch: true, isMobile: true, reducedMotion, viewport});
	await fakeRates(context);
	const errors = [];

	await fake.attach(context, 'phone');

	// Any other Supabase host would be the real service: never reached.
	await context.route(/supabase\.(co|in)/, (route) => (route.request().url().startsWith('https://ehdkbxrjxsypegbtrxbw.supabase.co') ? route.fallback() : route.abort()));
	await routeHarness(context, harness.origin);
	await context.route('https://assets.tcgdex.net/**', (route) => {
		const n = /base1\/(\d+)\//.exec(route.request().url());
		const bytes = n && images.get(n[1]);

		return bytes
			? route.fulfill({body: bytes, contentType: 'image/webp', headers: {'access-control-allow-origin': '*'}})
			: route.fulfill({body: standIn(n ? Number(n[1]) : 0), contentType: 'image/svg+xml'});
	});

	if (user) {
		await context.addInitScript((value) => {
			if (!localStorage.getItem('card-tracker-auth')) {
				localStorage.setItem('card-tracker-auth', value);
			}
		}, JSON.stringify(fake.session(user)));
	}

	const page = await context.newPage();

	page.on('pageerror', (err) => errors.push(String(err)));
	page.on('console', (message) => {
		if (message.type() === 'error' && !/Failed to load resource/.test(message.text())) {
			errors.push(message.text());
		}
	});

	return {context, errors, page};
}

async function open(page, query = '') {
	await page.goto(`${harness.origin}${HARNESS_PATH}${query}`);
	await page.waitForFunction(() => document.body.dataset.ready);

	const [ready, error] = await page.evaluate(() => [document.body.dataset.ready, document.body.dataset.error]);

	assert.equal(ready, 'true', error);
	await settle(page);
}

// Images decoded and no turn running.
async function settle(page) {
	await page.waitForFunction(() => !document.querySelector('#binder-spread[data-turning]'));
	await page.evaluate(() => Promise.all([...document.querySelectorAll('#binder-spread img')].map((img) => (img.complete ? null : new Promise((done) => {
		img.addEventListener('load', done, {once: true});
		img.addEventListener('error', done, {once: true});
		setTimeout(done, 1500);
	})))));
}

const shot = (page, name) => page.screenshot({path: `${SHOTS}/spread-${name}.png`});

const state = (page) => page.evaluate(() => {
	const root = document.getElementById('binder-spread');
	const params = new URLSearchParams(window.location.search);

	return {
		label: document.getElementById(root.dataset.zoom ? 'bs-zoom-label' : 'bs-label').textContent,
		left: (root.querySelector('.bs-side-left > .bs-page') || {}).dataset?.page || null,
		mode: root.dataset.mode,
		page: params.get('page'),
		right: (root.querySelector('.bs-side-right > .bs-page') || {}).dataset?.page || null,
		spread: root.dataset.spread,
		urlSpread: params.get('spread'),
		view: root.dataset.view,
		zoom: root.dataset.zoom,
	};
});

// A real touch swipe across the stage, through the DevTools protocol, so the
// browser makes the pointer events itself.
async function swipe(page, dx, {y = null} = {}) {
	const box = await page.locator('#bs-stage').boundingBox();
	const startX = dx < 0 ? box.x + box.width * 0.8 : box.x + box.width * 0.2;
	const startY = y ?? box.y + box.height * 0.5;
	const cdp = await page.context().newCDPSession(page);

	await cdp.send('Input.dispatchTouchEvent', {touchPoints: [{x: startX, y: startY}], type: 'touchStart'});

	for (let i = 1; i <= 8; i++) {
		await cdp.send('Input.dispatchTouchEvent', {touchPoints: [{x: startX + (dx * i) / 8, y: startY + i}], type: 'touchMove'});
	}

	await cdp.send('Input.dispatchTouchEvent', {touchPoints: [], type: 'touchEnd'});
	await cdp.detach();
}

async function noRings(page) {
	const found = await page.evaluate(() => window.H.ringLike());

	assert.deepEqual(found, [], `ring-like elements: ${found.join(', ')}`);
}

// Upright, a binder opens on one page at full width (design review,
// 2026-11-19; the next describe). Both pages shows the spread as an
// overview, and a URL naming a spread (?spread=, as Both pages leaves it)
// opens on it: these tests start there.
describe('spreads on a phone held upright', () => {
	const fake = new FakeStorageSupabase();
	let phone;

	before(async () => {
		phone = await device(fake);
		await open(phone.page, '?spread=1');
	});

	after(() => phone.context.close());

	test('Both pages shows the inside cover and page 1, as an overview', async () => {
		const {page} = phone;
		const s = await state(page);

		assert.equal(s.spread, '1');
		assert.equal(s.left, null);
		assert.equal(s.right, '1');
		assert.equal(s.mode, 'overview');
		assert.equal(s.label, 'Page 1 of 40');
		assert.equal(await page.locator('.bs-side-left .bs-inside').count(), 1);
		assert.equal(await page.locator('#binder-spread[data-swipe-own]').count(), 1);
		// The overview's pockets do not take taps: the page opens instead.
		assert.equal(await page.locator('.bs-side-right .bs-grid[inert]').count(), 1);
		assert.equal(await page.locator('.bs-side-right .bs-open').count(), 1);
		assert.equal(await page.locator('.bs-side-right .bs-pocket').count(), 9);
		assert.equal(await page.locator('.bs-side-right .bs-pocket .pocket-card').count(), 8);
		assert.ok(await page.locator('#bs-hint').isVisible(), 'the sideways hint shows');
		await noRings(page);
		await shot(page, 'portrait-cover');
	});

	test('swipes and edge arrows turn the page, forward and back, with the URL', async () => {
		const {page} = phone;

		// The leaf is read in the page, frame by frame from the moment it is
		// added until it is turned in 3D: read from the test after a fixed
		// wait, a busy machine let the turn land and the leaf go first.
		await page.evaluate(() => {
			const book = document.getElementById('bs-book');
			const pageOf = (leaf, face) => leaf.querySelector(`.bs-face-${face} .bs-page`)?.dataset.page || null;

			window.midLeaf = null;
			new MutationObserver((records, observer) => {
				const leaf = book.querySelector('.bs-leaf');

				if (!leaf) {
					return;
				}

				observer.disconnect();

				const frame = () => {
					const transform = getComputedStyle(leaf).transform;

					window.midLeaf = {back: pageOf(leaf, 'back'), done: !leaf.isConnected || /^matrix3d/.test(transform), front: pageOf(leaf, 'front'), transform};

					if (!window.midLeaf.done) {
						requestAnimationFrame(frame);
					}
				};

				frame();
			}).observe(book, {childList: true, subtree: true});
		});
		await swipe(page, -160);
		await page.waitForFunction(() => window.midLeaf && window.midLeaf.done);
		await shot(page, 'turn-mid');

		const midLeaf = await page.evaluate(() => window.midLeaf);

		assert.ok(midLeaf, 'a leaf turns');
		assert.equal(midLeaf.front, '1', 'the leaf\'s front is the page being turned');
		assert.equal(midLeaf.back, '2', 'its back is the next left page');
		assert.match(midLeaf.transform, /^matrix3d/, 'the leaf turns in 3D');

		await settle(page);
		let s = await state(page);

		assert.deepEqual([s.spread, s.left, s.right, s.urlSpread, s.label], ['2', '2', '3', '2', 'Pages 2 and 3 of 40']);
		assert.equal(await page.locator('.bs-leaf').count(), 0, 'the leaf is gone once it lands');
		await shot(page, 'portrait-spread-2');

		await page.click('#bs-next');
		await settle(page);
		s = await state(page);
		assert.deepEqual([s.spread, s.left, s.right, s.urlSpread], ['3', '4', '5', '3']);

		await page.click('#bs-prev');
		await settle(page);
		s = await state(page);
		assert.deepEqual([s.spread, s.left, s.right], ['2', '2', '3']);

		await swipe(page, 160);
		await settle(page);
		s = await state(page);
		// Upright, the first spread names itself: the bare route opens page 1.
		assert.deepEqual([s.spread, s.urlSpread], ['1', '1']);
		assert.equal(await page.locator('#bs-prev').isDisabled(), true);

		// A vertical drag is a scroll, not a turn.
		const cdp = await page.context().newCDPSession(page);
		const box = await page.locator('#bs-stage').boundingBox();

		await cdp.send('Input.dispatchTouchEvent', {touchPoints: [{x: box.x + 100, y: box.y + 150}], type: 'touchStart'});
		await cdp.send('Input.dispatchTouchEvent', {touchPoints: [{x: box.x + 120, y: box.y + 20}], type: 'touchMove'});
		await cdp.send('Input.dispatchTouchEvent', {touchPoints: [], type: 'touchEnd'});
		await cdp.detach();
		await settle(page);
		assert.equal((await state(page)).spread, '1');
	});

	test('a reload keeps the spread', async () => {
		const {page} = phone;

		await page.click('#bs-next');
		await settle(page);
		await page.click('#bs-next');
		await settle(page);
		await page.reload();
		await page.waitForFunction(() => document.body.dataset.ready);
		await settle(page);

		const s = await state(page);

		assert.deepEqual([s.spread, s.left, s.right], ['3', '4', '5']);
		// Pages 4 and 5 are empty but for nothing: all nine open pockets each.
		assert.equal(await page.locator('.bs-side-left .pocket-open').count(), 9);
		await page.selectOption('#bs-jump', '1');
		await settle(page);
	});

	test('the page slider previews a spread while dragged and opens it on release; one page open, it steps pages', async () => {
		const {page} = phone;
		const slider = page.locator('#bs-spread #bs-slider');
		const valueText = () => slider.getAttribute('aria-valuetext');
		// As a drag does it: input while moving, change when let go.
		const drag = (value, release) => slider.evaluate((node, [to, end]) => {
			node.value = String(to);
			node.dispatchEvent(new Event('input', {bubbles: true}));

			if (end) {
				node.dispatchEvent(new Event('change', {bubbles: true}));
			}
		}, [value, release]);

		assert.deepEqual(await slider.evaluate((node) => [node.type, node.min, node.max, node.value]), ['range', '1', '21', '1']);
		assert.equal(await valueText(), 'Page 1 of 40');
		assert.equal(await page.locator('#bs-jump').count(), 1, 'the page menu stays');

		await drag(4, false);
		assert.equal(await page.locator('#bs-bubble').isVisible(), true);
		assert.equal(await page.locator('#bs-bubble .bs-bubble-label').textContent(), 'Pages 6 and 7');
		assert.deepEqual(await page.locator('#bs-bubble .bs-mini').evaluateAll((nodes) => nodes.map((node) => [node.dataset.page, node.children.length])), [['6', 9], ['7', 9]]);
		assert.equal((await state(page)).spread, '1', 'dragging only previews');
		await shot(page, 'slider-bubble');

		await drag(4, true);
		await settle(page);

		let s = await state(page);

		assert.deepEqual([s.spread, s.left, s.right, s.urlSpread], ['4', '6', '7', '4']);
		assert.equal(await page.locator('#bs-bubble').isVisible(), false);
		assert.equal(await valueText(), 'Pages 6 and 7 of 40');

		// The arrow keys step one spread.
		await slider.focus();
		await page.keyboard.press('ArrowRight');
		await settle(page);
		assert.equal((await state(page)).spread, '5');
		assert.equal(await valueText(), 'Pages 8 and 9 of 40');

		// One page open, the slider steps pages.
		await page.click('.bs-side-left .bs-open');
		await settle(page);

		const single = page.locator('#bs-zoom #bs-slider');

		assert.deepEqual(await single.evaluate((node) => [node.max, node.value, node.getAttribute('aria-valuetext')]), ['40', '8', 'Page 8 of 40']);
		await single.evaluate((node) => {
			node.value = '12';
			node.dispatchEvent(new Event('input', {bubbles: true}));
		});
		assert.equal(await page.locator('#bs-bubble .bs-bubble-label').textContent(), 'Page 12');
		assert.equal(await page.locator('#bs-bubble .bs-mini').count(), 1);
		await single.evaluate((node) => node.dispatchEvent(new Event('change', {bubbles: true})));
		await settle(page);
		s = await state(page);
		assert.deepEqual([s.zoom, s.page, s.label], ['12', '12', 'Page 12 of 40']);

		await page.click('#bs-zoom-back');
		await settle(page);
		await page.selectOption('#bs-jump', '1');
		await settle(page);
	});

	test('quick turns queue up and land one after another', async () => {
		const {page} = phone;

		await page.evaluate(() => {
			const spread = window.H.spread();

			spread.turn(1);
			spread.turn(1);
		});
		await page.waitForFunction(() => document.getElementById('binder-spread').dataset.spread === '3' && !document.querySelector('.bs-leaf'));
		assert.equal((await state(page)).spread, '3');
		await page.selectOption('#bs-jump', '1');
	});

	// What a page turn animates, read in the page while each turn runs: the
	// properties every running animation and transition changes, and the
	// layout shifts while the leaf moves. Transform and opacity alone keep
	// the turn on the compositor, so it holds its frame rate on a slow
	// phone; frame times depend on how busy the machine is, so they are
	// only reported.
	const turnEffects = (page) => page.evaluate(async () => {
		const spread = window.H.spread();
		const properties = new Set();
		const shifts = [];
		let moving = false;
		const observer = new PerformanceObserver((list) => {
			if (moving) {
				shifts.push(...list.getEntries().map((entry) => entry.value));
			}
		});
		const skip = new Set(['composite', 'computedOffset', 'easing', 'offset']);
		let seen = 0;
		let running = true;
		const read = () => {
			const leaf = document.querySelector('.bs-leaf');

			moving = Boolean(leaf && leaf.getAnimations().length);

			if (moving) {
				for (const animation of document.getAnimations()) {
					seen++;

					if (animation.transitionProperty) {
						properties.add(animation.transitionProperty);
					}

					for (const frame of animation.effect?.getKeyframes() || []) {
						Object.keys(frame).filter((key) => !skip.has(key)).forEach((key) => properties.add(key));
					}
				}
			}

			if (running) {
				requestAnimationFrame(read);
			}
		};

		observer.observe({type: 'layout-shift'});
		requestAnimationFrame(read);

		const gaps = [];

		for (const dir of [1, -1]) {
			gaps.push(...await window.H.frames(() => spread.turn(dir)));
		}

		running = false;
		observer.takeRecords().forEach((entry) => shifts.push(entry.value));
		observer.disconnect();

		const moved = gaps.filter((row) => row.moving).map((row) => row.gap);

		return {
			mean: moved.reduce((sum, gap) => sum + gap, 0) / moved.length,
			properties: [...properties].sort(),
			seen,
			shift: shifts.reduce((sum, value) => sum + value, 0),
		};
	});

	test('a page turn animates only transform and opacity, with no layout shift (frame times reported)', async () => {
		const {page} = phone;
		const cdp = await page.context().newCDPSession(page);
		const check = async (label) => {
			const {mean, properties, seen, shift} = await turnEffects(page);

			console.log(`# turn, ${label}: mean frame ${mean.toFixed(1)} ms while the leaf moves; animates ${properties.join(', ')}; layout shift ${shift.toFixed(4)}`);
			assert.ok(seen > 0, `no animation seen during the turn, ${label}`);
			assert.deepEqual(properties.filter((name) => name !== 'transform' && name !== 'opacity'), [], `the turn animates more than transform and opacity, ${label}`);
			assert.equal(shift, 0, `layout shifted while the leaf moved, ${label}`);
			await settle(page);
		};

		await check('unthrottled');
		await cdp.send('Emulation.setCPUThrottlingRate', {rate: 4});

		try {
			await check('CPU throttled 4x (a mid-range phone)');
		}
		finally {
			await cdp.send('Emulation.setCPUThrottlingRate', {rate: 1});
			await cdp.detach();
		}

		// The check catches a turn that moves the leaf by its box: with a
		// width animation added to the leaf, it fails.
		const mutation = await page.addStyleTag({content: '@keyframes bs-test-width { from { width: 10px; } } .bs-leaf { animation: bs-test-width 400ms; }'});
		const mutated = await turnEffects(page);

		await mutation.evaluate((style) => style.remove());
		await settle(page);
		console.log(`# turn with a width animation added: animates ${mutated.properties.join(', ')}; layout shift ${mutated.shift.toFixed(4)}`);
		assert.ok(mutated.properties.includes('width'), 'a width animation on the leaf is caught');
		assert.ok(mutated.shift > 0, 'a width animation on the leaf shifts layout');
	});

	test('tapping a page zooms it; a pocket tap places a card through the handler; Back returns', async () => {
		const {page} = phone;

		await page.click('#bs-next');
		await settle(page);
		await page.click('.bs-side-left .bs-open');
		await settle(page);

		let s = await state(page);

		assert.deepEqual([s.view, s.zoom, s.page, s.urlSpread, s.label], ['page', '2', '2', '2', 'Page 2 of 40']);
		assert.equal(await page.locator('#bs-zoom-sheet .bs-grid[inert]').count(), 0, 'the zoomed page takes taps');
		assert.equal(await page.locator('#bs-zoom-sheet .bs-page[data-side="left"]').count(), 1);

		const width = await page.locator('#bs-zoom-sheet .bs-pocket').first().evaluate((node) => node.getBoundingClientRect().width);

		assert.ok(width >= 80, `a zoomed pocket is ${width} px wide`);

		const before = await page.evaluate(() => window.H.taps.length);

		await page.locator('#bs-zoom-sheet .bs-pocket[data-position="4"] button').tap();
		await page.waitForFunction(() => document.querySelector('#bs-zoom-sheet .bs-pocket[data-position="4"] .pocket-card'));
		await settle(page);

		const taps = await page.evaluate(() => window.H.taps);

		assert.equal(taps.length, before + 1);
		assert.deepEqual(taps.at(-1), {page: 2, position: 4});
		await noRings(page);
		await shot(page, 'zoom-placed');

		// The next page from the zoomed view, then Back to the spread.
		await page.click('#bs-zoom-next');
		await settle(page);
		s = await state(page);
		assert.deepEqual([s.zoom, s.urlSpread], ['3', '2']);
		await page.goBack();
		await settle(page);
		s = await state(page);
		assert.deepEqual([s.view, s.zoom, s.page, s.spread], ['spread', '', null, '2']);
		assert.equal(await page.locator('.bs-side-left .bs-pocket[data-position="4"] .pocket-card').count(), 1, 'the placed card shows in the spread');

		// The in-page Back button does the same.
		await page.click('.bs-side-right .bs-open');
		await page.click('#bs-zoom-back');
		await settle(page);
		assert.equal((await state(page)).view, 'spread');

		// Stepping past the spread's pages and going Back lands on the spread
		// holding the page last shown, not the one the zoom started from.
		await page.click('.bs-side-right .bs-open');
		await settle(page);
		await page.click('#bs-zoom-next');
		await settle(page);
		s = await state(page);
		assert.deepEqual([s.zoom, s.urlSpread], ['4', '3']);
		await page.goBack();
		await settle(page);
		s = await state(page);
		assert.deepEqual([s.view, s.spread, s.urlSpread, s.left, s.right], ['spread', '3', '3', '4', '5']);
		await page.selectOption('#bs-jump', '1');
		await settle(page);
	});

	test('the sideways hint shows a few times, then never; Got it ends it', async () => {
		const context = await browser.newContext({hasTouch: true, isMobile: true, viewport: PORTRAIT});
		await fakeRates(context);

		await fake.attach(context, 'hint');
		await routeHarness(context, harness.origin);
		await context.route('https://assets.tcgdex.net/**', (route) => route.fulfill({status: 404}));

		const page = await context.newPage();
		const seen = [];

		for (let i = 0; i < 4; i++) {
			await open(page, '?spread=1');
			seen.push(await page.locator('#bs-hint').isVisible());
		}

		assert.deepEqual(seen, [true, true, true, false]);

		await page.evaluate(() => localStorage.removeItem('card-tracker-sideways-hint'));
		await open(page, '?spread=1');
		await shot(page, 'hint');
		await page.click('#bs-hint-close');
		assert.equal(await page.locator('#bs-hint').isVisible(), false);
		await open(page, '?spread=1');
		assert.equal(await page.locator('#bs-hint').isVisible(), false, 'gone after Got it');
		assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('card-tracker-sideways-hint'))), {done: true, shown: 1});

		// Storage that throws: the hint still works, it just may come back.
		await page.addInitScript(() => {
			Object.defineProperty(window, 'localStorage', {get() {
				throw new Error('blocked');
			}});
		});
		await open(page, '?spread=1');
		assert.equal(await page.locator('#bs-hint').isVisible(), true);
		await context.close();
	});

	test('reduced motion crossfades instead of flipping', async () => {
		const quiet = await device(fake, {reducedMotion: 'reduce'});
		const {page} = quiet;

		await open(page, '?spread=1');
		await page.evaluate(() => {
			window.leafSeen = false;
			new MutationObserver(() => {
				if (document.querySelector('.bs-leaf')) {
					window.leafSeen = true;
				}
			}).observe(document.getElementById('bs-book'), {childList: true, subtree: true});
		});
		await page.click('#bs-next');
		await page.waitForFunction(() => document.getElementById('binder-spread').dataset.turning === 'fade');
		await page.waitForTimeout(90);
		await shot(page, 'reduced-motion-mid');
		await settle(page);

		const s = await state(page);

		assert.deepEqual([s.spread, s.left, s.right], ['2', '2', '3']);
		assert.equal(await page.evaluate(() => window.leafSeen), false, 'no 3D leaf under reduced motion');
		assert.equal(await page.locator('.bs-xfade').count(), 0);
		assert.deepEqual(quiet.errors, []);
		await quiet.context.close();
	});

	test('no page errors', () => {
		assert.deepEqual(phone.errors, []);
	});
});

// Design review, 2026-11-19: upright, the spread was squeezed to half the
// screen's width each page; one page at full width shows its cards at
// twice the size, and its pockets take taps at once.
describe('one page at full width on a phone held upright', () => {
	const fake = new FakeStorageSupabase();
	let phone;

	before(async () => {
		phone = await device(fake);
		await open(phone.page);
	});

	after(() => phone.context.close());

	async function swipePage(page, dx) {
		const box = await page.locator('#bs-zoom-sheet').boundingBox();
		const startX = dx < 0 ? box.x + box.width * 0.8 : box.x + box.width * 0.2;
		const startY = box.y + box.height * 0.5;
		const cdp = await page.context().newCDPSession(page);

		await cdp.send('Input.dispatchTouchEvent', {touchPoints: [{x: startX, y: startY}], type: 'touchStart'});

		for (let i = 1; i <= 8; i++) {
			await cdp.send('Input.dispatchTouchEvent', {touchPoints: [{x: startX + (dx * i) / 8, y: startY + i}], type: 'touchMove'});
		}

		await cdp.send('Input.dispatchTouchEvent', {touchPoints: [], type: 'touchEnd'});
		await cdp.detach();
	}

	test('opens on page 1 alone at the column\'s width, its pockets live', async () => {
		const {page} = phone;
		const s = await state(page);

		assert.deepEqual([s.mode, s.view, s.zoom, s.page, s.label], ['overview', 'page', '1', '1', 'Page 1 of 40']);
		assert.equal(await page.locator('#bs-spread').isVisible(), false, 'no squeezed spread');
		assert.equal(await page.locator('#bs-zoom-sheet .bs-grid[inert]').count(), 0, 'its pockets take taps');
		assert.equal(await page.locator('#bs-zoom-sheet .bs-pocket').count(), 9);

		const sizes = await page.evaluate(() => ({
			column: document.getElementById('binder-spread').getBoundingClientRect().width,
			pocket: document.querySelector('#bs-zoom-sheet .bs-pocket').getBoundingClientRect().width,
			sheet: document.getElementById('bs-zoom-sheet').getBoundingClientRect().width,
		}));

		assert.ok(sizes.sheet >= sizes.column - 40, `the page takes the column's width (${JSON.stringify(sizes)})`);
		assert.ok(sizes.pocket >= 80, `a pocket is ${sizes.pocket} px wide, twice the spread's`);
		assert.equal(await page.locator('#bs-hint').isVisible(), false, 'no sideways hint over the page');
		await shot(page, 'portrait-page');
	});

	test('swipes, the arrows, and the keys turn one page at a time, with no history entry', async () => {
		const {page} = phone;

		await swipePage(page, -160);
		await settle(page);

		let s = await state(page);

		assert.deepEqual([s.zoom, s.page, s.urlSpread, s.label], ['2', '2', '2', 'Page 2 of 40']);
		// A swipe's lift keeps taps off for 400 ms, so it is not a tap.
		await page.waitForTimeout(450);
		await page.click('#bs-zoom-next');
		await settle(page);
		assert.equal((await state(page)).zoom, '3');
		await page.keyboard.press('ArrowLeft');
		await settle(page);
		assert.equal((await state(page)).zoom, '2');
		await swipePage(page, 160);
		await settle(page);
		assert.equal((await state(page)).zoom, '1');
		assert.ok(await page.locator('#bs-zoom-prev').isDisabled(), 'no page before page 1');
		assert.equal(await page.evaluate(() => Boolean(history.state && history.state.bsZoom)), false, 'turning adds no history entry');
	});

	test('Both pages shows the spread; a reload keeps it; the bare route opens one page again', async () => {
		const {page} = phone;

		// Past the last swipe's 400 ms without taps.
		await page.waitForTimeout(450);

		await page.click('#bs-zoom-next');
		await settle(page);
		await page.click('#bs-zoom-back');
		await settle(page);

		let s = await state(page);

		assert.deepEqual([s.view, s.spread, s.urlSpread, s.left, s.right], ['spread', '2', '2', '2', '3']);
		await page.reload();
		await page.waitForFunction(() => document.body.dataset.ready);
		await settle(page);
		assert.equal((await state(page)).view, 'spread', 'the spread named in the URL');
		await open(page);
		s = await state(page);
		assert.deepEqual([s.view, s.zoom], ['page', '1']);
		assert.deepEqual(phone.errors, []);
	});
});

describe('spreads on a phone held sideways', () => {
	const fake = new FakeStorageSupabase();
	let phone;

	before(async () => {
		phone = await device(fake, {viewport: LANDSCAPE});
		await open(phone.page, '?spread=2');
	});

	after(() => phone.context.close());

	test('the full spread is large enough to edit directly', async () => {
		const {page} = phone;
		const s = await state(page);

		assert.deepEqual([s.mode, s.view, s.left, s.right], ['direct', 'spread', '2', '3']);
		assert.equal(await page.locator('#bs-hint').isVisible(), false, 'no sideways hint when sideways');
		assert.equal(await page.locator('.bs-open').count(), 0);
		assert.equal(await page.locator('.bs-grid[inert]').count(), 0);

		const box = await page.locator('.bs-side-right .bs-pocket').first().boundingBox();
		const stage = await page.locator('#bs-stage').boundingBox();

		assert.ok(box.width >= 44 && box.height >= 60, `pocket ${box.width} x ${box.height}`);
		assert.ok(stage.height <= LANDSCAPE.height, `the spread fits the screen's height (${stage.height})`);

		// Pockets' slits are on the outer edges.
		const slits = await page.evaluate(() => ['left', 'right'].map((side) => {
			const pocket = document.querySelector(`.bs-side-${side} .bs-pocket`).getBoundingClientRect();
			const slit = document.querySelector(`.bs-side-${side} .bs-slit`).getBoundingClientRect();

			return side === 'left' ? slit.left - pocket.left : pocket.right - slit.right;
		}));

		assert.ok(slits.every((gap) => gap >= 0 && gap < 3), `slits at the outer edges: ${slits}`);
		await noRings(page);
		await shot(page, 'landscape');

		await page.locator('.bs-side-right .bs-pocket[data-position="2"] button').tap();
		await page.waitForFunction(() => document.querySelector('.bs-side-right .bs-pocket[data-position="2"] .pocket-card'));
		assert.deepEqual(await page.evaluate(() => window.H.taps.at(-1)), {page: 3, position: 2});
	});

	test('the arrow keys and the edge arrows turn pages', async () => {
		const {page} = phone;

		await page.keyboard.press('ArrowRight');
		await settle(page);
		assert.equal((await state(page)).spread, '3');
		await page.keyboard.press('ArrowLeft');
		await settle(page);
		await page.click('#bs-prev');
		await settle(page);
		assert.equal((await state(page)).spread, '1');
		await shot(page, 'landscape-cover');
	});

	test('turning upright switches to one page at once, and sideways back to the spread', async () => {
		const {page} = phone;

		await page.click('#bs-next');
		await settle(page);
		await page.setViewportSize(PORTRAIT);
		await page.waitForFunction(() => document.getElementById('binder-spread').dataset.mode === 'overview');

		let s = await state(page);

		assert.deepEqual([s.view, s.zoom, s.page, s.label], ['page', '2', '2', 'Page 2 of 40'], 'the spread\'s left page');
		await page.click('#bs-zoom-back');
		await settle(page);
		assert.equal((await state(page)).view, 'spread', 'Both pages shows the overview');
		assert.equal(await page.locator('.bs-open').count(), 2);
		await page.click('.bs-open[data-open="3"]');
		assert.equal((await state(page)).view, 'page');
		await page.setViewportSize(LANDSCAPE);
		await page.waitForFunction(() => document.getElementById('binder-spread').dataset.mode === 'direct');
		s = await state(page);
		assert.deepEqual([s.view, s.left, s.right], ['spread', '2', '3'], 'sideways shows the spread again');
		assert.deepEqual(phone.errors, []);
	});
});

describe('the cover image', () => {
	const fake = new FakeStorageSupabase();
	const owner = fake.addUser('owner@example.test');
	let phone;

	before(async () => {
		phone = await device(fake, {user: owner, viewport: LANDSCAPE});
		await open(phone.page);
	});

	after(() => phone.context.close());

	test('a picture is fitted to the cover, saved, uploaded, and shown on the list and the spread', async () => {
		const {page} = phone;
		const photo = await page.evaluate(() => window.H.makeCoverPhoto());

		await page.click('#h-cover');
		await page.waitForSelector('#bc-sheet #bc-pick');
		await page.setInputFiles('#bc-file', {buffer: Buffer.from(photo, 'base64'), mimeType: 'image/jpeg', name: 'binder.jpg'});
		await page.waitForSelector('#bc-stage');
		await page.waitForFunction(() => Number(document.getElementById('bc-preview').dataset.version) >= 1);

		// The corner editor shared with the card photo editor (js/corners.js):
		// a drag moves a corner by the finger's movement and re-warps the
		// preview, Shift+arrow moves it 10 px, and Reset corners puts every
		// corner back.
		const spots = () => page.$$eval('.bc-handle', (handles) => handles.map((handle) => new DOMMatrix(getComputedStyle(handle).transform)).map((m) => [Math.round(m.e), Math.round(m.f)]));
		const version = () => page.$eval('#bc-preview', (el) => Number(el.dataset.version));
		const start = await spots();
		const before = await version();
		const box = await page.locator('.bc-handle[data-corner="2"]').boundingBox();

		await page.mouse.move(box.x + (box.width / 2), box.y + (box.height / 2));
		await page.mouse.down();
		await page.mouse.move(box.x + (box.width / 2) - 20, box.y + (box.height / 2) - 12, {steps: 4});
		assert.equal(await page.locator('.bc-handle.bc-dragging').count(), 1, 'the dragged corner is marked');
		await page.mouse.up();
		await page.waitForFunction((last) => Number(document.getElementById('bc-preview').dataset.version) > last, before);

		const dragged = await spots();

		assert.deepEqual(dragged[2], [start[2][0] - 20, start[2][1] - 12], 'moved by the drag');
		assert.deepEqual(dragged.slice(0, 2), start.slice(0, 2), 'the other corners stay');
		assert.equal(await page.locator('.bc-handle.bc-dragging').count(), 0);
		await page.click('#bc-reset');
		assert.deepEqual(await spots(), start, 'Reset corners');

		// Nudge one corner with the keyboard, as the card photo editor allows.
		await page.focus('.bc-handle[data-corner="0"]');
		await page.keyboard.press('Shift+ArrowRight');
		assert.deepEqual((await spots())[0], [start[0][0] + 10, start[0][1]], 'Shift+arrow moves 10 px');
		await shot(page, 'cover-fit');
		await page.click('#bc-save');
		await page.waitForSelector('#bc-sheet', {state: 'detached'});
		await page.waitForFunction(() => document.getElementById('binder-spread').dataset.coverImage === 'true');
		await page.waitForFunction(() => document.getElementById('h-list-cover').dataset.coverImage === 'true');

		const image = await page.evaluate(() => window.H.binder().cover_image);

		assert.match(image.id, /^[0-9a-f-]{36}$/);
		assert.equal(image.type, 'image/webp');

		const blob = await page.evaluate(async () => {
			const b = await window.H.localCover(window.H.binder().cover_image.id);
			const bitmap = await createImageBitmap(b);

			return {bytes: b.size, height: bitmap.height, width: bitmap.width};
		});

		assert.equal(blob.width, 600);
		assert.ok(blob.height > 700 && blob.height < 900, `cover ${blob.width} x ${blob.height}`);
		assert.ok(blob.bytes < 512 * 1024);

		// Up in the bucket, at a path the card-photos rules accept.
		await page.waitForFunction(() => window.H.binder().cover_image.path);

		const path = await page.evaluate(() => window.H.binder().cover_image.path);
		const binderId = await page.evaluate(() => window.H.binder().id);

		assert.equal(path, `${owner.id}/binder-${binderId}/${image.id}.webp`);
		assert.ok(fake.objects.has(path), 'the fake bucket holds the cover');
		await noRings(page);
		await shot(page, 'cover');
	});

	test('a reload shows the cover from the phone, with no download', async () => {
		const {page} = phone;
		const downloads = fake.storageLog('download').length;

		await page.reload();
		await page.waitForFunction(() => document.body.dataset.ready);
		await page.waitForFunction(() => document.getElementById('binder-spread').dataset.coverImage === 'true');
		assert.equal(fake.storageLog('download').length, downloads);
	});

	test('another phone of the same person downloads it once from the bucket', async () => {
		const other = await device(fake, {user: owner, viewport: PORTRAIT});
		const path = await phone.page.evaluate(() => window.H.binder().cover_image.path);

		// The second phone gets the binder through the seeded document: copy
		// the first phone's binder entry into it.
		const entry = await phone.page.evaluate(() => window.H.binder());

		await open(other.page);
		await other.page.evaluate(async (binder) => {
			const {mergeIntoLocal} = await import('/pokemon-card-tracker/js/collection.js');
			const own = window.H.binder();

			await mergeIntoLocal({binders: [{...own, cover_image: binder.cover_image, updated_at: new Date().toISOString()}]});
			await window.H.reload();
		}, entry);
		await other.page.waitForFunction(() => document.getElementById('h-list-cover').dataset.coverImage === 'true');
		assert.ok(fake.storageLog('download').some((row) => row.path.endsWith(path)), 'downloaded from the bucket');
		await shot(other.page, 'cover-list-portrait');
		await other.context.close();
	});

	test('the bucket refuses a deeper path, which is why covers use binder-<id>', async () => {
		const {page} = phone;
		const status = await page.evaluate(async (userId) => {
			const {getClient} = await import('/pokemon-card-tracker/js/auth.js');
			const client = await getClient();
			const {error} = await client.storage.from('card-photos').upload(`${userId}/binders/x/cover.webp`, new Blob([new Uint8Array(10)], {type: 'image/webp'}), {contentType: 'image/webp', upsert: true});

			return error ? Number(error.statusCode || error.status || 0) : 200;
		}, owner.id);

		assert.notEqual(status, 200);
	});

	test('Rotate turns the picture and its corners a quarter turn, and the cover saves as shown', async () => {
		const {page} = phone;
		const photo = await page.evaluate(() => window.H.makeCoverPhoto());
		const stage = () => page.$eval('#bc-stage', (el) => ({height: el.clientHeight, width: el.clientWidth}));
		const marks = () => page.$$eval('.bc-handle', (handles) => handles.map((el) => ({x: Number(el.dataset.x), y: Number(el.dataset.y)})));

		await page.click('#h-cover');
		await page.waitForSelector('#bc-sheet #bc-pick');
		await page.setInputFiles('#bc-file', {buffer: Buffer.from(photo, 'base64'), mimeType: 'image/jpeg', name: 'binder.jpg'});
		await page.waitForSelector('#bc-stage');

		const upright = await stage();
		const first = await marks();

		assert.ok(upright.height > upright.width, 'the picture starts upright');
		await page.click('#bc-rotate');
		await page.waitForFunction(() => document.getElementById('bc-stage').clientWidth > document.getElementById('bc-stage').clientHeight);
		assert.equal(await page.evaluate(() => document.activeElement.id), 'bc-rotate');

		// Each handle stays on its spot of the picture, turned with it, and
		// the handles move round by one, so the cover is cut as it now shows.
		const source = await page.evaluate(async (b64) => {
			const {decodeImageFile} = await import('/pokemon-card-tracker/js/photos/encode.js');
			const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
			const s = await decodeImageFile(new Blob([bytes], {type: 'image/jpeg'}));

			return {height: s.height, width: s.width};
		}, photo);
		const turned = await marks();

		turned.forEach((p, i) => {
			const from = first[(i + 3) % 4];

			assert.ok(Math.abs(p.x - (source.height - from.y)) < 0.2 && Math.abs(p.y - from.x) < 0.2, `corner ${i} turned with the picture`);
		});

		// Three more turns bring it back.
		for (let n = 0; n < 3; n++) {
			await page.click('#bc-rotate');
		}

		assert.deepEqual(await stage(), upright);
		(await marks()).forEach((p, i) => {
			assert.ok(Math.abs(p.x - first[i].x) < 0.2 && Math.abs(p.y - first[i].y) < 0.2, `corner ${i} back in place`);
		});
		await page.click('#bc-rotate');
		await page.click('#bc-save');
		await page.waitForSelector('#bc-sheet', {state: 'detached'});

		// The saved cover matches the upright picture cut with its corners
		// moved round by one, as the card photo editor's Rotate does.
		const gap = await page.evaluate(async ({b64, corners}) => {
			const {decodeImageFile, straighten} = await import('/pokemon-card-tracker/js/photos/encode.js');
			const {rotateCorners} = await import('/pokemon-card-tracker/js/photos/geometry.js');
			const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
			const s = await decodeImageFile(new Blob([bytes], {type: 'image/jpeg'}));
			const saved = await createImageBitmap(await window.H.localCover(window.H.binder().cover_image.id));
			const expected = straighten(s, rotateCorners(corners, 1), saved.width, saved.height);
			const read = (image) => {
				const canvas = new OffscreenCanvas(30, 40);
				const ctx = canvas.getContext('2d');

				ctx.drawImage(image, 0, 0, 30, 40);

				return ctx.getImageData(0, 0, 30, 40).data;
			};
			const a = read(saved);
			const b = read(expected);
			let sum = 0;

			for (let i = 0; i < a.length; i++) {
				sum += Math.abs(a[i] - b[i]);
			}

			return {mean: sum / a.length, width: saved.width};
		}, {b64: photo, corners: first});

		assert.equal(gap.width, 600);
		assert.ok(gap.mean < 12, `saved as shown (mean gap ${gap.mean.toFixed(1)})`);
		assert.deepEqual(phone.errors, []);
	});

	test('taking the image away shows the color and queues the old file\'s delete', async () => {
		const {page} = phone;
		const {id, path} = await page.evaluate(() => window.H.binder().cover_image);

		await page.click('#h-cover');
		await page.click('#bc-remove');
		await page.waitForFunction(() => !document.getElementById('binder-spread').dataset.coverImage && !window.H.binder().cover_image);
		await page.waitForFunction(() => !document.getElementById('h-list-cover').dataset.coverImage);

		// The phone's copy goes at once; the bucket's waits for the 14-day
		// grace period (js/photos/model.js bucketDeleteState), for phones that
		// may still show it.
		const state = await page.evaluate(async (imageId) => {
			const {localCover} = await import('/pokemon-card-tracker/js/binder-cover.js');
			const queue = await new Promise((resolve, reject) => {
				const open = indexedDB.open('card-tracker-binder-covers', 1);

				open.onsuccess = () => {
					const request = open.result.transaction('queue', 'readonly').objectStore('queue').getAll();

					request.onsuccess = () => {
						open.result.close();
						resolve(request.result);
					};
					request.onerror = () => reject(request.error);
				};
				open.onerror = () => reject(open.error);
			});

			return {local: Boolean(await localCover(imageId)), queue};
		}, id);
		const row = state.queue.find((item) => item.op === 'delete' && item.path === path);

		assert.equal(state.local, false, 'the phone\'s copy is gone');
		assert.ok(row, 'the bucket delete is queued');
		assert.equal((row.not_before - row.at) / (24 * 60 * 60 * 1000), 14);
		assert.ok(fake.objects.has(path), 'the bucket keeps it during the grace period');
		assert.deepEqual(phone.errors, []);
	});
});

describe('presets', () => {
	test('the quick picks fill the fields', async () => {
		const fake = new FakeStorageSupabase();
		const {context, errors, page} = await device(fake);

		await open(page);
		await page.click('.binder-preset[data-preset="12-pocket"]');
		assert.deepEqual(await page.evaluate(() => window.H.picked), {cols: 4, page_count: 40, preset: '12-pocket', rows: 3});
		assert.equal(await page.getAttribute('.binder-preset[data-preset="12-pocket"]', 'aria-pressed'), 'true');
		await page.click('.binder-preset[data-preset="custom"]');
		assert.deepEqual(await page.evaluate(() => window.H.picked), {preset: 'custom'});
		await page.locator('#presets').screenshot({path: `${SHOTS}/spread-presets.png`});
		assert.deepEqual(errors, []);
		await context.close();
	});
});

describe('long notes on the inside cover', () => {
	// 500 characters, the notes field's limit, in whole words.
	const NOTES = 'Kanto and Johto in Dex order, starters first, then the window display cards and the trade pile. '.repeat(6).slice(0, 500).trim();

	for (const [name, viewport] of [['upright', PORTRAIT], ['sideways', LANDSCAPE]]) {
		test(`keep the page's shape ${name}, fade with More, and do not distort the turn`, async () => {
			const fake = new FakeStorageSupabase();
			const {context, errors, page} = await device(fake, {viewport});

			await open(page, '?spread=1');

			const sizes = () => page.evaluate(() => {
				const box = (selector) => {
					const rect = document.querySelector(selector).getBoundingClientRect();

					return {height: Math.round(rect.height), width: Math.round(rect.width)};
				};

				return {book: box('#bs-book'), inside: box('.bs-inside'), page: box('.bs-side-right .bs-page')};
			});
			const short = await sizes();

			await page.evaluate(async (notes) => {
				const {updateBinder} = await import('/pokemon-card-tracker/js/binders.js');
				const binder = window.H.binder();

				await updateBinder(binder.id, {cols: binder.cols, cover_color: binder.cover_color, name: binder.name, notes, page_count: binder.page_count, rows: binder.rows});
				await window.H.reload();
			}, NOTES);
			await page.waitForFunction((notes) => document.querySelector('.bs-inside-notes')?.textContent === notes, NOTES);
			await page.waitForFunction(() => document.querySelector('.bs-inside-label')?.dataset.clipped === 'true');

			const long = await sizes();

			assert.deepEqual(long, short, 'the book, the inside cover, and page 1 keep their size');
			assert.equal(long.inside.height, long.page.height, 'the inside cover is a page tall');
			assert.ok(await page.locator('.bs-inside-more').isVisible(), 'More shows');
			assert.deepEqual(await page.locator('.bs-inside-notes').evaluate((el) => [getComputedStyle(el).overflowWrap, getComputedStyle(el).wordBreak]), ['break-word', 'normal'], 'words wrap whole');
			await shot(page, `notes-long-${name}`);

			// More scrolls the notes inside the label; the page keeps its shape.
			await page.locator('.bs-inside-more').tap();
			assert.equal(await page.locator('.bs-inside-more').textContent(), 'Less');
			assert.equal(await page.locator('.bs-inside-more').getAttribute('aria-expanded'), 'true');

			const scrolled = await page.locator('.bs-inside-notes').evaluate((el) => {
				el.scrollTop = el.scrollHeight;

				return {overflow: getComputedStyle(el).overflowY, top: el.scrollTop};
			});

			assert.equal(scrolled.overflow, 'auto');
			assert.ok(scrolled.top > 0, 'the notes scroll inside the label');
			assert.deepEqual(await sizes(), short);
			await shot(page, `notes-more-${name}`);
			await page.locator('.bs-inside-more').tap();
			assert.equal(await page.locator('.bs-inside-more').textContent(), 'More');

			// The turn away from the inside cover and back: the book never
			// changes height while the leaf moves.
			const heights = await page.evaluate(async () => {
				const book = document.getElementById('bs-book');
				const seen = new Set();
				let running = true;
				const tick = () => {
					seen.add(Math.round(book.getBoundingClientRect().height));

					if (running) {
						requestAnimationFrame(tick);
					}
				};

				requestAnimationFrame(tick);
				await window.H.spread().turn(1);
				await window.H.spread().turn(-1);
				running = false;

				return [...seen];
			});

			assert.deepEqual(heights, [short.book.height], `book heights during the turns: ${heights}`);
			assert.equal(await page.locator('.bs-inside-label').getAttribute('data-clipped'), 'true', 'the fade is back after the turn');
			assert.deepEqual(errors, []);
			await context.close();
		});
	}
});

describe('touch targets', () => {
	test('the page arrows and Got it are at least 44 x 44 px', async () => {
		const fake = new FakeStorageSupabase();
		const {context, errors, page} = await device(fake);

		await open(page, '?spread=2');

		for (const selector of ['#bs-prev', '#bs-next', '#bs-hint-close']) {
			const box = await page.locator(selector).boundingBox();

			assert.ok(box.width >= 44 && box.height >= 44, `${selector} is ${box.width} x ${box.height}`);
		}

		await page.locator('.bs-open[data-open="2"]').tap();
		await page.waitForFunction(() => document.getElementById('binder-spread').dataset.zoom === '2');

		for (const selector of ['#bs-zoom-back', '#bs-zoom-prev', '#bs-zoom-next']) {
			const box = await page.locator(selector).boundingBox();

			assert.ok(box.width >= 44 && box.height >= 44, `${selector} is ${box.width} x ${box.height}`);
		}

		assert.deepEqual(errors, []);
		await context.close();
	});
});

describe('a computer or tablet screen', () => {
	const measure = (page) => page.evaluate(() => {
		const book = document.getElementById('bs-book').getBoundingClientRect();
		const main = document.querySelector('main');
		const size = document.getElementById('bs-size');

		return {
			book: {height: book.height, left: book.left, right: book.right, width: book.width},
			column: main.clientWidth - 32,
			scrollWidth: document.documentElement.scrollWidth,
			sizeShown: Boolean(size && size.offsetWidth),
			width: document.documentElement.clientWidth,
		};
	});

	for (const viewport of [{height: 900, width: 1440}, {height: 768, width: 1024}, {height: 1024, width: 768}]) {
		test(`the spread uses most of a ${viewport.width} x ${viewport.height} screen, and never runs off its side`, async () => {
			const fake = new FakeStorageSupabase();
			const {context, errors, page} = await device(fake, {viewport});

			await open(page, '?spread=2');

			const m = await measure(page);

			assert.ok(m.book.width > m.column, `wider than the app's column: ${m.book.width} > ${m.column}`);
			assert.ok(m.book.width >= 0.6 * viewport.width || m.book.height >= 0.6 * viewport.height, `most of the screen: ${m.book.width} x ${m.book.height}`);
			assert.ok(m.book.left >= 0 && m.book.right <= m.width, `inside the screen: ${m.book.left} to ${m.book.right}`);
			assert.equal(m.scrollWidth, m.width, 'no sideways scrolling');
			assert.ok(m.sizeShown, 'the size buttons show');
			await page.screenshot({path: `${SHOTS}/spread-wide-${viewport.width}x${viewport.height}.png`});
			assert.deepEqual(errors, []);
			await context.close();
		});
	}

	test('+ and - size the spread, Fit puts it back, and the size is kept after a reload', async () => {
		const fake = new FakeStorageSupabase();
		const {context, errors, page} = await device(fake, {viewport: {height: 900, width: 1440}});

		await open(page, '?spread=2');

		const width = async () => (await measure(page)).book.width;
		const fit = await width();

		assert.equal(await page.locator('#bs-size-fit').isDisabled(), true, 'Fit is pressed at first');

		await page.locator('#bs-size-down').click();
		const smaller = await width();

		assert.ok(smaller < fit - 20, `smaller: ${smaller} < ${fit}`);
		assert.equal(await page.locator('#bs-size-fit').isDisabled(), false);

		await page.locator('#bs-size-fit').click();
		assert.equal(Math.round(await width()), Math.round(fit), 'Fit');

		await page.locator('#bs-size-up').click();
		const bigger = await width();

		assert.ok(bigger > fit + 20, `bigger: ${bigger} > ${fit}`);
		assert.equal(await page.evaluate(() => localStorage.getItem('card-tracker-binder-size')), '1.15');

		await open(page, '?spread=2');
		assert.equal(Math.round(await width()), Math.round(bigger), 'kept after a reload');

		// + stops at the screen's width.
		for (let i = 0; i < 8 && !(await page.locator('#bs-size-up').isDisabled()); i++) {
			await page.locator('#bs-size-up').click();
		}

		const most = await measure(page);

		assert.equal(await page.locator('#bs-size-up').isDisabled(), true);
		assert.ok(most.book.right <= most.width && most.book.left >= 0, `still inside the screen: ${most.book.left} to ${most.book.right}`);
		assert.equal(most.scrollWidth, most.width);

		await page.locator('#bs-size-fit').click();
		assert.equal(await page.evaluate(() => localStorage.getItem('card-tracker-binder-size')), null, 'Fit forgets the size');
		assert.deepEqual(errors, []);
		await context.close();
	});

	test('a phone is unchanged: the spread fills the column, with no size buttons, even with a size saved', async () => {
		for (const viewport of [PORTRAIT, LANDSCAPE]) {
			const fake = new FakeStorageSupabase();
			const {context, errors, page} = await device(fake, {viewport});

			await context.addInitScript(() => localStorage.setItem('card-tracker-binder-size', '2'));
			await open(page, '?spread=2');

			const m = await measure(page);

			assert.equal(m.sizeShown, false, `no size buttons at ${viewport.width} x ${viewport.height}`);
			assert.ok(m.book.width <= m.column + 0.5, `within the column at ${viewport.width} x ${viewport.height}: ${m.book.width} <= ${m.column}`);

			if (viewport === PORTRAIT) {
				assert.ok(Math.abs(m.book.width - m.column) < 1, `the column's width: ${m.book.width}`);
			}

			assert.deepEqual(errors, []);
			await context.close();
		}
	});
});
