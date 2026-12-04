// Browser tests for My Cards' Condition filter (js/filter-bar.js, Eric,
// 2026-12-04): Not set finds the copies with no condition and counts them,
// Select all shown and Condition set them in one go, after which Not set is
// empty; it narrows with the other filters, and a card with one copy set and
// one unset keeps its set copy, and Stored in narrows the copies Condition
// changes as it narrows the copy count. Headless Chromium at 360 x 740 against
// tests/pages-server.mjs, signed out, every outside service faked as in
// tests/bulk-select-browser.test.mjs.
//
// Run: PLAYWRIGHT=/path/to/node_modules/playwright node --test tests/condition-filter-browser.test.mjs
// Screenshots: $SHOTS (default /tmp)/condition-filter-*.png

import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {after, before, describe, test} from 'node:test';

import {fakePokeApi} from './fake-pokeapi.mjs';
import {fakeRates} from './fake-rates.mjs';
import {COPIES, fakeServices, linkNewStyles, seed} from './my-cards-fixtures.mjs';
import {startPagesServer} from './pages-server.mjs';
import {untilInPage} from './poll.mjs';

const require = createRequire(import.meta.url);
const {chromium} = require(process.env.PLAYWRIGHT || 'playwright');

const VIEWPORT = {height: 740, width: 360};
const SHOTS = process.env.SHOTS || '/tmp';
const TIMEOUT = {timeout: 20000};

// Four copies set, six not: c-02 (English Charmander) and c-05 (Portuguese
// Test Ball) Near Mint, c-04 Damaged, c-07 Lightly Played.
const SET = {'c-02': 'Near Mint', 'c-04': 'Damaged', 'c-05': 'Near Mint', 'c-07': 'Lightly Played'};
const copiesWith = (extra = []) => [...COPIES.map((copy) => (SET[copy.id] ? {...copy, condition: SET[copy.id]} : copy)), ...extra];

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

async function phone() {
	const context = await browser.newContext({serviceWorkers: 'block', viewport: VIEWPORT});

	await fakeRates(context);
	await fakeServices(context);
	await fakePokeApi(context);
	await linkNewStyles(context);

	const page = await context.newPage();
	const errors = [];

	page.on('pageerror', (err) => errors.push(err.message));

	return {
		done: async () => {
			assert.deepEqual(errors, []);
			await context.close();
		},
		page,
	};
}

const tiles = (page) => page.locator('.card-grid .tile').count();

const cards = (page) => page.evaluate(async () => (await import('/pokemon-card-tracker/js/collection.js')).loadDocument().then((doc) => doc.cards));

async function openFilters(page) {
	await page.click('#cards-filters');
	await page.locator('#cards-sheet[open]').waitFor();
}

async function closeFilters(page) {
	await page.click('#cards-sheet .fb-show');
	await page.locator('#cards-sheet').waitFor({state: 'hidden'});
}

const optionTexts = (page) => page.$$eval('#cards-f-condition option', (list) => list.map((option) => option.textContent));

describe('the Condition filter on My Cards', () => {
	test('Not set counts the copies with no condition; Select all and Condition set them, and Not set is then empty', async () => {
		const {done, page} = await phone();

		await seed(page, server.origin, {copies: copiesWith()});
		await page.locator('.card-grid .tile').first().waitFor(TIMEOUT);
		await openFilters(page);
		assert.deepEqual(await optionTexts(page), ['Any condition', 'Near Mint (2)', 'Lightly Played (1)', 'Damaged (1)', 'Not set (6)'], 'best first, Not set last, counting copies');
		await page.selectOption('#cards-f-condition', 'none');
		await page.screenshot({path: `${SHOTS}/condition-filter-sheet.png`});
		await closeFilters(page);
		await page.waitForFunction(() => document.querySelectorAll('.card-grid .tile').length === 6);
		assert.equal((await page.locator('.fb-chip').textContent()).replace(/\s+/g, ''), 'Condition:notset×');
		assert.match(await page.locator('#cards-summary, .cards-summary').first().textContent(), /^6 of 10 copies/);

		const saved = JSON.parse(await page.evaluate(() => localStorage.getItem('cardTracker.cardsChoice')));

		assert.deepEqual(saved.filters.condition, ['none'], 'remembered like the other filters');

		await page.click('#cards-select');
		await page.click('#bulk-all');
		assert.equal(await page.locator('#bulk-count').textContent(), '6 selected');
		await page.click('#bulk-actions');
		await page.locator('#bulk-sheet[open]').waitFor();
		await page.click('#bulk-condition');
		await page.selectOption('#bulk-condition-select', 'Lightly Played');
		await page.click('#bulk-save');

		const toast = page.locator('.toast', {hasText: 'Condition set'});

		await toast.waitFor(TIMEOUT);
		assert.equal(await toast.locator('.toast-text').textContent(), 'Condition set to Lightly Played on 6 copies.');
		await page.waitForFunction(() => document.querySelectorAll('.card-grid .tile').length === 0, null, TIMEOUT);
		await page.screenshot({path: `${SHOTS}/condition-filter-done.png`});

		const after = await cards(page);

		assert.ok(after.every((entry) => entry.condition), 'every copy has a condition now');
		assert.deepEqual(after.filter((entry) => SET[entry.id]).map((entry) => [entry.id, entry.condition]), Object.entries(SET), 'the set copies kept theirs');
		await done();
	});

	test('combines with Language, and a card with a set copy beside an unset one keeps the set copy', async () => {
		const {done, page} = await phone();
		// A second English Charmander with no condition, beside c-02's Near Mint.
		const extra = [{...COPIES[1], created_at: '2026-09-11T12:00:00.000Z', id: 'c-11', updated_at: '2026-09-11T12:00:00.000Z'}];

		await seed(page, server.origin, {copies: copiesWith(extra), local: {'cardTracker.cardsChoice': JSON.stringify({filters: {condition: ['none'], language: ['pt']}, sort: 'newest'})}});
		// Portuguese and Not set: the Portuguese Charmander (c-03) alone, the
		// Portuguese Test Ball being Near Mint.
		await page.waitForFunction(() => document.querySelectorAll('.card-grid .tile').length === 1, null, TIMEOUT);
		assert.equal(await page.locator('.fb-chip').count(), 2);

		// English and Not set: the Charmander tile, of which only c-11 changes.
		await page.locator('.fb-chip', {hasText: 'Portuguese'}).click();
		await page.waitForFunction(() => document.querySelectorAll('.card-grid .tile').length === 7);
		await openFilters(page);
		await page.selectOption('#cards-f-language', 'en');
		await closeFilters(page);
		// Bulbasaur, the English Charmander, and two more English cards.
		await page.waitForFunction(() => document.querySelectorAll('.card-grid .tile').length === 4);
		assert.equal(await tiles(page), 4);
		await page.click('#cards-select');
		await page.locator('.card-grid [data-bulk-key="international|tsa1-004|en"]').click();
		await page.click('#bulk-actions');
		await page.locator('#bulk-sheet[open]').waitFor();
		await page.click('#bulk-condition');
		assert.equal(await page.locator('#bulk-condition-sub').textContent(), 'Only the 1 copy the Condition filter shows change.');
		await page.selectOption('#bulk-condition-select', 'Heavily Played');
		await page.click('#bulk-save');
		await untilInPage(page, 'the unset Charmander saved', async () => {
			const doc = await (await import('/pokemon-card-tracker/js/collection.js')).loadDocument();

			return doc.cards.find((entry) => entry.id === 'c-11').condition === 'Heavily Played';
		});

		const after = new Map((await cards(page)).map((entry) => [entry.id, entry.condition]));

		assert.equal(after.get('c-02'), 'Near Mint', 'the set copy of the same card is left');
		assert.equal(after.get('c-03') ?? null, null, 'the Portuguese one was not selected');
		await done();
	});

	test('with Stored in, Condition changes only the copies both filters show', async () => {
		const {done, page} = await phone();
		// English Charmander: c-02 Near Mint in Box A, c-11 unset in Box A,
		// c-12 unset in Box B. Box A and Not set match the card per card, but
		// only c-11 is a copy both filters show.
		const charmander = (id, at, storage) => ({...COPIES[1], created_at: at, id, storage, updated_at: at});
		const copies = copiesWith([charmander('c-11', '2026-09-11T12:00:00.000Z', 'Box A'), charmander('c-12', '2026-09-12T12:00:00.000Z', 'Box B')])
			.map((copy) => (copy.id === 'c-02' ? {...copy, storage: 'Box A'} : copy));

		await seed(page, server.origin, {copies, local: {'cardTracker.cardsChoice': JSON.stringify({filters: {condition: ['none'], storage: ['place:Box A']}, sort: 'newest'})}});
		await page.waitForFunction(() => document.querySelectorAll('.card-grid .tile').length === 1, null, TIMEOUT);
		assert.match(await page.locator('#cards-summary, .cards-summary').first().textContent(), /^1 of 12 copies/, 'the count line counts c-11 alone');
		await page.click('#cards-select');
		await page.click('#bulk-all');
		await page.click('#bulk-actions');
		await page.locator('#bulk-sheet[open]').waitFor();
		await page.click('#bulk-condition');
		assert.equal(await page.locator('#bulk-condition-sub').textContent(), 'Only the 1 copy the Stored in and Condition filters show change.');
		await page.selectOption('#bulk-condition-select', 'Damaged');
		await page.click('#bulk-save');

		const toast = page.locator('.toast', {hasText: 'Condition set'});

		await toast.waitFor(TIMEOUT);
		assert.equal(await toast.locator('.toast-text').textContent(), 'Condition set to Damaged on 1 copy.');

		const after = new Map((await cards(page)).map((entry) => [entry.id, entry.condition]));

		assert.equal(after.get('c-11'), 'Damaged');
		assert.equal(after.get('c-12') ?? null, null, 'the Box B copy the Stored in filter hides is left');
		assert.equal(after.get('c-02'), 'Near Mint');
		await done();
	});
});
