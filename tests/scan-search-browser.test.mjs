// The scanner's search by name (Eric, 2026-12-24: it "only works if I hit
// search and the name is correct"). Its results came up behind the phone's
// keyboard, and an English name found nothing for a Korean or Japanese card.
//
// Headless Chromium, with no camera, against tests/scan-harness.mjs; TCGdex
// and PokeAPI answers are fetched once and kept.
//
// Run: PLAYWRIGHT=/path/to/node_modules/playwright node --test tests/scan-search-browser.test.mjs

import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {after, before, test} from 'node:test';

import {fakeRates} from './fake-rates.mjs';
import {routeTcgdex, startScanHarness} from './scan-harness.mjs';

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

async function openSearch() {
	const context = await browser.newContext({deviceScaleFactor: 2, hasTouch: true, isMobile: true, viewport: {height: 832, width: 384}});

	await fakeRates(context);
	await context.route(/fonts\.(googleapis|gstatic)\.com/, (route) => route.abort());
	await routeTcgdex(context);

	const page = await context.newPage();
	const errors = [];

	page.on('pageerror', (err) => errors.push(String(err)));
	await page.goto(`${harness.origin}/pokemon-card-tracker/scan`);
	await page.click('#scan-search-instead', {timeout: 30000});
	await page.waitForSelector('#scan-search');

	return {context, errors, page};
}

const rows = (page) => page.$$eval('#scan-search-results .scan-result', (nodes) => nodes.map((node) => ({id: node.dataset.card, text: node.querySelector('.scan-result-text').firstChild.textContent, top: node.getBoundingClientRect().top})));

async function type(page, text, fits) {
	await page.fill('#scan-search', '');
	await page.locator('#scan-search').pressSequentially(text, {delay: 40});

	const end = Date.now() + 30000;
	let found = [];

	while (Date.now() < end) {
		found = await rows(page);

		if (found.length && found.every(fits)) {
			return found;
		}

		await page.waitForTimeout(100);
	}

	assert.fail(`"${text}" found ${JSON.stringify(found.slice(0, 5))}: ${await page.locator('#scan-search-status').textContent()}`);
}

test('part of a name finds the card while typing, in sight above the keyboard', async () => {
	const {context, errors, page} = await openSearch();

	try {
		const found = await type(page, 'thundu', (row) => /Thundurus/.test(row.text));

		assert.ok(found.length > 12, `${found.length} shown`);

		// A phone's keyboard takes the lower 40% of the screen.
		const box = await page.locator('#scan-search-results .scan-result').first().boundingBox();

		assert.ok(box.y < 832 * 0.45, `the first card starts at ${box.y}`);
		assert.ok(await page.locator('#scan-search').isVisible());

		// Misspelled, it still finds it.
		await type(page, 'thunderus', (row) => /Thundurus/.test(row.text));
		assert.deepEqual(errors, []);
	}
	finally {
		await context.close();
	}
});

test('an English name finds a Korean card, on its Japanese record too, and picks it', async () => {
	const {context, errors, page} = await openSearch();

	try {
		if (!await page.locator('#scan-lang-ko').count()) {
			await page.click('#scan-lang-more');
		}

		await page.click('#scan-lang-ko');

		// Eric's own: Torkoal, on a card marked Korean. Its Japanese records
		// first (Korean copies are kept on them), then the English cards.
		const torkoal = await type(page, 'torkoal', (row) => /Torkoal/.test(row.text));

		assert.match(torkoal[0].text, /^Torkoal.* \(/);
		assert.ok(torkoal.some((row) => row.id === 'M6-014') && torkoal.some((row) => /^Torkoal$/.test(row.text)), JSON.stringify(torkoal));

		// Not a Pokémon, so the Korean and Japanese lists cannot be asked by
		// its English name: the English cards come up.
		await type(page, 'boss\'s ord', (row) => /^Boss.s Orders/.test(row.text));
		assert.match(await page.locator('#scan-search-status').textContent(), /found in English\.$/);

		const found = await type(page, 'golisop', (row) => /Golisopod/.test(row.text));

		assert.ok(found.some((row) => row.id === 'M6-009'), JSON.stringify(found));
		await page.click('#scan-search-results [data-card="M6-009"]');

		const kept = () => page.evaluate(async () => {
			const session = await (await import('/pokemon-card-tracker/js/scan/draft.js')).loadSession();
			const [item] = session.items;

			return item.card && [item.card.id, item.card.catalog, item.language].join(' ');
		});
		const end = Date.now() + 15000;

		while (await kept() !== 'M6-009 ja ko') {
			assert.ok(Date.now() < end, `kept as ${await kept()}`);
			await page.waitForTimeout(100);
		}

		assert.ok(await page.locator('#scan-search-panel').isHidden());
		assert.deepEqual(errors, []);
	}
	finally {
		await context.close();
	}
});
