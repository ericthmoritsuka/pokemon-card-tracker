// Browser tests for My Cards' search, filter and sort bar (js/filter-bar.js),
// background card details and prices (js/catalog.js, js/cards-view.js), the
// "No price" line (js/tile.js), and the Value sheet (js/value-sheet.js).
// Headless Chromium at 360 x 740 against tests/pages-server.mjs, signed out.
//
// Every outside service is faked (tests/my-cards-fixtures.mjs): TCGdex
// answers invented cards and counts each request, frankfurter.dev a fixed
// rate, PokeAPI tests/fake-pokeapi.mjs. Supabase and ligapokemon.com.br are
// never requested.
//
// Run: PLAYWRIGHT=/path/to/node_modules/playwright node --test tests/my-cards-browser.test.mjs
// Screenshots: $SHOTS (default /tmp)/my-cards-*.png

import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {after, before, describe, test} from 'node:test';

import {fakePokeApi} from './fake-pokeapi.mjs';
import {holdRecords, releaseRecords} from './hold-records.mjs';
import {BASE, CARDS, COPIES, documentWith, fakeServices, fullRecord, indexRecords, linkNewStyles, seed} from './my-cards-fixtures.mjs';
import {startPagesServer} from './pages-server.mjs';
import {untilInPage} from './poll.mjs';

const require = createRequire(import.meta.url);
const {chromium} = require(process.env.PLAYWRIGHT || 'playwright');

const VIEWPORT = {height: 740, width: 360};
const SHOTS = process.env.SHOTS || '/tmp';
const DAY_MS = 24 * 60 * 60 * 1000;
const TIMEOUT = {timeout: 20000};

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

const plain = (text) => String(text).replace(/ /g, ' ').replace(/\s+/g, ' ').trim();

async function phone({cards = CARDS, delayMs = 0, viewport = VIEWPORT} = {}) {
	const context = await browser.newContext({serviceWorkers: 'block', viewport});
	const log = await fakeServices(context, {cards, delayMs});

	await fakePokeApi(context);
	await linkNewStyles(context);

	const page = await context.newPage();
	const errors = [];

	page.on('pageerror', (err) => errors.push(err.message));

	return {context, errors, log, page};
}

const names = (page) => page.locator('.card-grid .tile .tile-name').allTextContents();

const summary = (page) => page.locator('#cards-summary').textContent();

async function search(page, text) {
	await page.fill('#cards-search', text);
	await page.waitForFunction((value) => {
		const grid = document.querySelector('.card-grid');

		return grid && grid.dataset.query === value;
	}, text, TIMEOUT);
}

// Waits for the background pass to bring every card's details into the
// index (the Fire filter then finds the three Fire cards). Polled from
// here: waitForFunction takes the promise an async check returns as true at
// once, so it would not wait.
async function detailsIn(page) {
	const start = Date.now();
	const done = () => page.evaluate(async () => {
		const {cardIndex} = await import('/pokemon-card-tracker/js/catalog.js');
		const index = await cardIndex();

		return index.size > 0 && [...index.values()].every((record) => typeof record.category === 'string');
	});

	while (!await done()) {
		assert.ok(Date.now() - start < TIMEOUT.timeout, 'every card\'s details reach the index');
		await page.waitForTimeout(100);
	}
}

async function pricesIn(page, log, count = 7) {
	const start = Date.now();

	while (log.cards.filter((path) => path.startsWith('en/')).length < count && Date.now() - start < 20000) {
		await page.waitForTimeout(100);
	}

	// The tiles are patched a moment after the last price.
	await page.locator('.tile:has-text("Test Ball") .price-none').waitFor(TIMEOUT);
}

async function openFilters(page) {
	await page.click('#cards-filters');
	await page.locator('#cards-sheet[open]').waitFor();
}

async function closeFilters(page) {
	await page.click('#cards-sheet .fb-show');
	await page.locator('#cards-sheet').waitFor({state: 'hidden'});
}

async function noSideways(page, where) {
	const width = await page.evaluate(() => document.documentElement.scrollWidth);

	assert.ok(width <= page.viewportSize().width, `no sideways scroll on ${where} (${width})`);
}

// Every select on screen is wide enough for its longest option, in its own
// font, so no choice is ever cut off.
async function selectsFit(page, where) {
	const cut = await page.evaluate(() => {
		const canvas = document.createElement('canvas').getContext('2d');
		const out = [];

		for (const select of document.querySelectorAll('select')) {
			if (!select.offsetParent) {
				continue;
			}

			// A sheet select shows its choice in a wrapping text over it: that
			// text must be the chosen option's, uncut, and inside the select.
			const shown = select.closest('.fb-select') && select.parentElement.querySelector('.fb-select-text');

			if (shown) {
				const box = select.getBoundingClientRect();
				const text = shown.getBoundingClientRect();

				if (shown.textContent !== select.selectedOptions[0].textContent) {
					out.push(`${select.id}: shows "${shown.textContent}" for "${select.selectedOptions[0].textContent}"`);
				}

				if (shown.scrollWidth > shown.clientWidth || text.top < box.top || text.bottom > box.bottom + 0.5 || text.right > box.right) {
					out.push(`${select.id}: "${shown.textContent}" spills out of its select`);
				}

				continue;
			}

			const style = getComputedStyle(select);
			const room = select.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);

			canvas.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;

			for (const option of select.options) {
				const width = canvas.measureText(option.textContent).width;

				if (width > room) {
					out.push(`${select.id}: "${option.textContent}" needs ${Math.ceil(width)} of ${Math.floor(room)}`);
				}
			}
		}

		return out;
	});

	assert.deepEqual(cut, [], `no select is cut off on ${where}`);
}

// Every tile's meta line takes two lines at most, however long a Japanese
// or Korean set name is, and the whole text stays in the page for screen
// readers and in the title for a long press.
async function metaFits(page, where) {
	const tall = await page.evaluate(() => [...document.querySelectorAll('.tile .tile-meta')]
		.filter((meta) => {
			const style = getComputedStyle(meta);
			const line = parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.25;

			return meta.getBoundingClientRect().height > line * 2 + 1 || meta.title !== meta.textContent;
		})
		.map((meta) => `${meta.textContent} (${Math.round(meta.getBoundingClientRect().height)} px, title "${meta.title}")`));

	assert.deepEqual(tall, [], `no meta line runs past two lines on ${where}`);
}

describe('search', () => {
	test('finds names in every language the phone has, readings, set names, numbers, Pokédex numbers, and IDs, offline too', async () => {
		const {context, errors, log, page} = await phone();

		await seed(page, server.origin);
		await page.locator('.tile').first().waitFor();
		assert.match(await summary(page), /^10 copies · 10 cards$/);
		await detailsIn(page);

		// The search sits first, over the owned cards.
		const order = await page.evaluate(() => [...document.querySelector('.fb').children].map((element) => element.className));
		const line = await page.evaluate(() => [...document.querySelector('.fb-top').children].map((element) => element.id));

		assert.match(order[0], /fb-top/);
		assert.deepEqual(line, ['cards-search'], 'the search alone on its line (design review F13)');

		const strip = await page.evaluate(() => [...document.getElementById('cards-tools').children].map((element) => element.id || element.className));

		assert.deepEqual(strip.slice(0, 3), ['cards-filters', 'cards-value', 'cards-stats-link'], 'Filters, Value, and Stats lead the one strip');
		assert.ok(strip.includes('select-wrap fb-sort-wrap'), 'Sort in the strip');
		assert.equal(await page.locator('#cards-tools #cards-select').count(), 1, 'Select in the strip');
		assert.equal(await page.locator('#cards-summary-line #cards-value, #cards-summary-line #cards-stats-link').count(), 0, 'Value and Stats are buttons in the tool row, not on the count line (density review 2026-11-30)');
		assert.ok((await page.locator('#cards-value').boundingBox()).height >= 44, 'Value is a whole touch target');
		assert.ok((await page.locator('#cards-stats-link').boundingBox()).height >= 44, 'Stats is a whole touch target');
		assert.ok((await page.locator('#cards-value').boundingBox()).x + (await page.locator('#cards-value').boundingBox()).width <= 390, 'Value shows without scrolling the strip at 390 px');
		assert.ok((await page.locator('#cards-stats-link').boundingBox()).x + (await page.locator('#cards-stats-link').boundingBox()).width <= 390, 'Stats shows without scrolling the strip at 390 px');

		await context.setOffline(true);

		await search(page, 'pikachu');
		assert.deepEqual((await names(page)).sort(), ['Pikachu', 'Pikachu'], 'the English name of a Japanese print too');
		assert.match(await summary(page), /^2 of [\d,]+ copies · 2 cards$/);

		await search(page, 'ピカチュウ');
		assert.deepEqual(await page.locator('.tile .tile-original').allTextContents(), ['ピカチュウ (Pikachu)']);

		await search(page, 'bola');
		assert.deepEqual(await names(page), ['Test Ball'], 'a Portuguese name while viewing English');

		await search(page, '이상해씨');
		assert.equal(await page.locator('.tile').count(), 1);

		await search(page, 'Isanghae');
		assert.equal(await page.locator('.tile').count(), 1, 'the Korean reading');

		await search(page, '004');
		assert.deepEqual(await names(page), ['Charmander', 'Charmander'], 'a collector number');

		await search(page, '090');
		assert.deepEqual(await names(page), ['Sprigatito'], 'a plain number is the collector number, not the Pokédex');

		await search(page, '#90');
		assert.equal(await page.locator('.tile').count(), 0, 'no Pokémon #90 here');

		await search(page, '#906');
		assert.deepEqual(await names(page), ['Sprigatito'], 'with "#" it is the Pokédex number');

		await search(page, '#25');
		assert.deepEqual((await names(page)).sort(), ['Pikachu', 'Pikachu'], 'every print of #25, the Japanese one too');

		await search(page, '#025');
		assert.equal(await page.locator('.tile').count(), 2);

		await search(page, '#1-6');
		assert.deepEqual((await names(page)).sort(), ['Bulbasaur', 'Bulbasaur', 'Charizard ex', 'Charmander', 'Charmander'], 'a range');

		await search(page, '#1-1025');
		assert.equal(await page.locator('.tile').count(), 8, 'Trainers and Energy have no Pokédex number');

		await search(page, 'char #1-5');
		assert.deepEqual(await names(page), ['Charmander', 'Charmander'], 'words and a range together');

		await search(page, '4/160');
		assert.deepEqual(await names(page), ['Charmander', 'Charmander'], 'the number as printed');

		// A QA pass (v94): "/120" was dropped, so the Japanese #025 (of 100)
		// came too.
		await search(page, '025/120');
		assert.deepEqual(await names(page), ['Pikachu'], 'the number over its set\'s total, as printed');
		assert.equal(await page.locator('.tile').count(), 1);

		await search(page, '025/100');
		assert.equal(await page.locator('.tile').count(), 1, 'the Japanese #025 alone');

		await search(page, 'tsa1-150');
		assert.deepEqual(await names(page), ['Test Ball']);

		await search(page, 'test beta');
		assert.deepEqual((await names(page)).sort(), ['Pikachu', 'Sprigatito'], 'set names, several words');

		await search(page, 'charizard alpha');
		assert.deepEqual(await names(page), ['Charizard ex']);

		await search(page, 'nothing like this');
		assert.match(await page.locator('#cards-none').textContent(), /No cards match "nothing like this"/);
		assert.equal(await page.locator('#cards-none a', {hasText: 'Search the catalog'}).count(), 1);

		await search(page, '');
		assert.equal(await page.locator('.tile').count(), 10);
		await context.setOffline(false);
		// js/twins.js reads the Japanese set for its own check; nothing else.
		assert.deepEqual(log.other.filter((path) => path !== 'ja/sets/TSJ1'), []);
		assert.deepEqual(errors, []);
		await context.close();
	});

	test('a search over 1,600 copies is instant and resets the paging to the matching tiles', async () => {
		const {context, errors, page} = await phone();
		const cards = Array.from({length: 1600}, (_, i) => ({
			catalog: 'international',
			category: 'Pokemon',
			dexId: [(i % 1025) + 1],
			id: `tsz${Math.floor(i / 160) + 1}-${String((i % 160) + 1).padStart(3, '0')}`,
			market: null,
			names: {en: `Invented ${i + 1}`},
			rarity: 'Common',
			set: {id: `tsz${Math.floor(i / 160) + 1}`, name: `Zeta ${Math.floor(i / 160) + 1}`, official: 160, releaseDate: '2024-01-01'},
			types: ['Water'],
		}));
		const copies = cards.map((card, i) => ({
			card_id: card.id, catalog: 'international', created_at: new Date(Date.parse('2026-09-01T00:00:00Z') + (i * 1000)).toISOString(),
			deleted_at: null, id: `z-${i}`, language: 'en', language_source: 'manual', updated_at: '2026-09-01T00:00:00Z', variant_id: null,
		}));

		await seed(page, server.origin, {binders: [], copies, index: indexRecords(cards)});
		await page.locator('.tile').first().waitFor();
		assert.equal(await page.locator('.tile').count(), 120);
		await page.click('.card-grid + button');
		await page.waitForFunction(() => document.querySelectorAll('.tile').length === 240);

		const took = await page.evaluate(() => new Promise((resolve) => {
			const input = document.getElementById('cards-search');
			const start = performance.now();

			new MutationObserver((list, observer) => {
				if (/^[\d,]+ of /.test(document.getElementById('cards-summary').textContent)) {
					observer.disconnect();
					resolve(performance.now() - start);
				}
			}).observe(document.getElementById('cards-summary'), {characterData: true, childList: true, subtree: true});
			input.value = 'tsz3-';
			input.dispatchEvent(new Event('input'));
		}));

		console.log(`    search over 1,600 copies: ${Math.round(took)} ms, the 120 ms typing pause included`);
		assert.ok(took < 1500, `the search answers at once (${Math.round(took)} ms)`);
		// The 160 cards of the third set, the first 120 of them drawn.
		assert.match(await summary(page), /^160 of [\d,]+ copies · 160 cards$/);
		assert.equal(await page.locator('.tile').count(), 120, 'back to the first page of the matches');
		assert.equal(await page.locator('.card-grid + button').textContent(), 'Show more (40 left)');

		await search(page, 'invented 1234');
		assert.deepEqual(await names(page), ['Invented 1234']);
		assert.ok(await page.locator('.card-grid + button').isHidden(), 'no Show more for one tile');

		await search(page, '');
		assert.equal(await page.locator('.tile').count(), 120, 'clearing it starts at the first page again');
		assert.deepEqual(errors, []);
		await context.close();
	});
});

describe('filters and sorts', () => {
	test('each filter and sort, after the background pass fills the card details', async () => {
		const {context, errors, log, page} = await phone();

		await seed(page, server.origin);
		await page.locator('.tile').first().waitFor();
		await detailsIn(page);

		const pick = async (kind, value) => {
			await openFilters(page);

			if (kind === 'type' || kind === 'category') {
				await page.click(`#cards-sheet [data-filter="${kind}"] [data-value="${value}"]`);
			}
			else if (kind === 'unplaced') {
				await page.check('#cards-f-unplaced');
			}
			else {
				await page.selectOption(`#cards-f-${kind}`, value);
			}

			await closeFilters(page);
		};
		const clear = async () => {
			await openFilters(page);
			await page.click('#cards-clear');
			await closeFilters(page);
		};
		const sortBy = (value) => page.selectOption('#cards-sort', value);

		await sortBy('name');
		assert.deepEqual(await names(page), ['Basic Fire Energy', 'Bulbasaur', 'Bulbasaur', 'Charizard ex', 'Charmander', 'Charmander', 'Pikachu', 'Pikachu', 'Sprigatito', 'Test Ball']);

		await pick('region', 'kanto');
		assert.equal(await page.locator('.tile').count(), 7, 'Kanto: Dex 1 to 151, Asian prints included');
		assert.match(await page.locator('#cards-filters').getAttribute('aria-label'), /1 active/);
		assert.equal(plain(await page.locator('.fb-chip').textContent()), 'Kanto (Gen 1)×');
		await clear();
		await pick('region', 'paldea');
		assert.deepEqual(await names(page), ['Sprigatito']);
		await clear();

		// The Pokédex range: 1 to 151, then one number, then reversed.
		const dex = async (from, to) => {
			await openFilters(page);
			await page.fill('#cards-f-dex-from', from);
			await page.fill('#cards-f-dex-to', to);
			await page.locator('#cards-f-dex-to').press('Enter');
			await page.locator('#cards-f-dex-from').blur();
			await closeFilters(page);
		};

		await dex('1', '151');
		assert.equal(await page.locator('.tile').count(), 7);
		assert.equal(plain(await page.locator('.fb-chip').textContent()), 'Pokédex #1 to #151×');
		await clear();
		await dex('25', '');
		assert.deepEqual(await names(page), ['Pikachu', 'Pikachu'], 'one number alone');
		assert.equal(plain(await page.locator('.fb-chip').textContent()), 'Pokédex #25×');
		await clear();
		await dex('906', '800');
		assert.deepEqual(await names(page), ['Sprigatito'], 'a reversed range is turned round');
		await clear();
		await dex('1', '1025');
		assert.equal(await page.locator('.tile').count(), 8, 'no Trainer or Energy in a Pokédex range');
		await clear();

		await pick('type', 'Fire');
		assert.deepEqual(await names(page), ['Charizard ex', 'Charmander', 'Charmander']);
		await clear();
		await pick('type', 'Lightning');
		assert.deepEqual(await names(page), ['Pikachu', 'Pikachu']);

		// Two at once: Lightning and Japanese.
		await pick('language', 'ja');
		assert.equal(await page.locator('.tile').count(), 1);
		assert.match(await page.locator('#cards-filters').getAttribute('aria-label'), /2 active/);
		// The count in words on the button (design review 2, 2026-11-20).
		assert.equal(plain(await page.locator('#cards-filters').textContent()), 'Filters · 2');

		// The sheet opens on the filters reached for most: set, language,
		// rarity, then type and category before region and Pokédex number.
		await openFilters(page);
		assert.deepEqual(await page.locator('#cards-sheet [data-filter]').evaluateAll((nodes) => nodes.map((node) => node.dataset.filter)), ['set', 'language', 'rarity', 'type', 'category', 'region', 'dex', 'artist', 'price', 'picture', 'storage', 'condition', 'unplaced', 'favorite']);
		await closeFilters(page);
		// Clear all is a text button at the end of the count's line, not a
		// chip (design review 2, 2026-11-20).
		assert.equal(await page.locator('.fb-chips .fb-clear').count(), 0, 'no Clear all chip');
		assert.equal(await page.locator('#cards-clear-all').evaluate((button) => button.parentElement.id), 'cards-summary-line');
		await page.click('#cards-clear-all');
		assert.equal(await page.locator('.tile').count(), 10);
		assert.ok(await page.locator('#cards-clear-all').isHidden(), 'nothing narrows the list, so no Clear all');

		// Clear all shows for one filter, and for the search alone, and
		// clears the search text too.
		await pick('type', 'Fire');
		assert.ok(await page.locator('#cards-clear-all').isVisible(), 'one filter is enough');
		await page.click('#cards-clear-all');
		await search(page, 'charm');
		assert.ok(await page.locator('#cards-clear-all').isVisible(), 'the search alone shows Clear all');
		await page.click('#cards-clear-all');
		assert.equal(await page.locator('#cards-search').inputValue(), '');
		await page.waitForFunction(() => document.querySelectorAll('.card-grid .tile').length === 10);

		await pick('category', 'Trainer');
		assert.deepEqual(await names(page), ['Test Ball']);
		await clear();
		await pick('category', 'Energy');
		assert.deepEqual(await names(page), ['Basic Fire Energy']);
		await clear();

		await pick('set', 'international|tsb2');
		assert.deepEqual(await names(page), ['Pikachu', 'Sprigatito']);

		// A second set at once (Eric, 2026-11-26): either set's cards, a chip
		// each, and the select offers the sets not chosen yet.
		await pick('set', 'ja|TSJ1');
		assert.deepEqual(await names(page), ['Pikachu', 'Pikachu', 'Sprigatito']);
		assert.equal(await page.locator('.fb-chip[data-filter="set"]').count(), 2);
		assert.equal(plain(await page.locator('#cards-filters').textContent()), 'Filters · 2');
		await openFilters(page);
		const setOptions = await page.$$eval('#cards-f-set option', (list) => list.map((option) => option.value));
		assert.equal(setOptions[0], '');
		assert.ok(!setOptions.includes('international|tsb2') && !setOptions.includes('ja|TSJ1'), 'the chosen sets are not offered again');
		assert.equal(await page.locator('#cards-f-set option').first().textContent(), 'Add another set');
		assert.equal(await page.locator('#cards-sheet [data-filter="set"] .fb-picked-chip').count(), 2);
		// Removing one in the sheet keeps the other, and the focus.
		await page.click('#cards-sheet [data-filter="set"] .fb-picked-chip[data-value="ja|TSJ1"]');
		assert.equal(await page.locator('#cards-sheet [data-filter="set"] .fb-picked-chip').count(), 1);
		assert.ok(await page.evaluate(() => document.getElementById('cards-sheet').contains(document.activeElement)), 'the focus stays in the sheet');
		await closeFilters(page);
		assert.deepEqual(await names(page), ['Pikachu', 'Sprigatito']);
		await pick('set', 'ja|TSJ1');
		await page.click('.fb-chip[data-value="international|tsb2"]');
		assert.deepEqual(await names(page), ['Pikachu'], 'a top chip removes its set alone');
		await clear();

		// Two energy types at once: each button turns its own on or off.
		await pick('type', 'Fire');
		await pick('type', 'Lightning');
		assert.deepEqual(await names(page), ['Charizard ex', 'Charmander', 'Charmander', 'Pikachu', 'Pikachu']);
		await pick('type', 'Fire');
		assert.deepEqual(await names(page), ['Pikachu', 'Pikachu'], 'a second tap turns Fire off');
		await clear();

		await pick('rarity', 'Double rare');
		assert.deepEqual(await names(page), ['Charizard ex']);
		await clear();

		// The artist, from the illustrator the details carry.
		await openFilters(page);
		assert.deepEqual(await page.$$eval('#cards-f-artist option', (list) => list.map((option) => option.textContent)), ['Any artist', 'Kenji Exemplo (1)', 'Rina Testa (3)']);
		await closeFilters(page);
		await pick('artist', 'Rina Testa');
		assert.deepEqual(await names(page), ['Charizard ex', 'Charmander', 'Charmander']);
		assert.equal(plain(await page.locator('.fb-chip').textContent()), 'Rina Testa×');
		await clear();

		await pick('unplaced', true);
		assert.equal(await page.locator('.tile').count(), 9, 'all but the Bulbasaur in the binder');
		assert.equal(await page.locator('.tile:has-text("Bulbasaur") .badge-lang').count(), 1, 'the Korean Bulbasaur stays');
		await clear();

		// The sorts.
		await sortBy('dex');
		assert.deepEqual((await names(page)).slice(0, 4), ['Bulbasaur', 'Bulbasaur', 'Charmander', 'Charmander']);
		assert.deepEqual((await names(page)).slice(-3), ['Sprigatito', 'Basic Fire Energy', 'Test Ball'], 'Trainers and Energy after the Pokémon');

		await sortBy('set');
		assert.deepEqual((await page.locator('.tile .tile-meta').allTextContents()).slice(0, 2), ['#001 · Test Alpha', '#004 · Test Alpha']);
		assert.match((await page.locator('.tile .tile-meta').allTextContents()).at(-1), /Test Beta/, 'the oldest set last');

		await sortBy('newest');
		assert.deepEqual((await names(page)).slice(0, 2), ['Bulbasaur', 'Pikachu'], 'the Korean copy came last');
		await sortBy('oldest');
		assert.deepEqual((await names(page)).slice(0, 2), ['Bulbasaur', 'Charmander']);

		await pricesIn(page, log);
		await sortBy('price');
		assert.deepEqual((await names(page)).slice(0, 7), ['Charizard ex', 'Pikachu', 'Sprigatito', 'Charmander', 'Charmander', 'Bulbasaur', 'Basic Fire Energy'], 'R$ 150, Liga R$ 80, R$ 10, R$ 6, R$ 2,50, R$ 0,50');
		assert.deepEqual((await names(page)).slice(-3).sort(), ['Bulbasaur', 'Pikachu', 'Test Ball'], 'unknown prices last');

		await pick('price', 'unpriced');
		assert.deepEqual((await names(page)).sort(), ['Bulbasaur', 'Pikachu', 'Test Ball']);
		await page.screenshot({path: `${SHOTS}/my-cards-unpriced.png`});
		assert.deepEqual(log.other.filter((path) => path !== 'ja/sets/TSJ1'), []);
		assert.deepEqual(errors, []);
		await context.close();
	});

	test('the last choice is remembered for the screen, and the old sort carries over once', async () => {
		const {context, errors, page} = await phone();

		await seed(page, server.origin, {local: {'cardTracker.cardsLanguage': 'pt', 'cardTracker.cardsSort': 'name'}});
		await page.locator('.tile').first().waitFor();
		assert.equal(await page.locator('#cards-sort').inputValue(), 'name', 'the old sort');
		assert.deepEqual(await names(page), ['Charmander', 'Test Ball'], 'the old language filter');
		await page.click('.fb-chip');
		await detailsIn(page);
		await page.selectOption('#cards-sort', 'dex');
		await openFilters(page);
		await page.click('#cards-sheet [data-filter="type"] [data-value="Fire"]');
		await closeFilters(page);
		await page.fill('#cards-search', 'charm');
		await page.waitForFunction(() => document.querySelectorAll('.tile').length === 2);

		await page.reload();
		await page.locator('.tile').first().waitFor();
		assert.equal(await page.locator('#cards-sort').inputValue(), 'dex');
		assert.deepEqual(await names(page), ['Charmander', 'Charmander', 'Charizard ex'], 'Fire, Dex order; the search is not kept');
		assert.equal(await page.locator('#cards-search').inputValue(), '');

		const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('cardTracker.cardsChoice')));

		assert.deepEqual({sort: saved.sort, type: saved.filters.type}, {sort: 'dex', type: ['Fire']}, 'a filter that takes several values is saved as a list');

		// A broken saved choice falls back to the defaults.
		await page.evaluate(() => localStorage.setItem('cardTracker.cardsChoice', '{not json'));
		await page.reload();
		await page.locator('.tile').first().waitFor();
		assert.equal(await page.locator('#cards-sort').inputValue(), 'name', 'the old key, then the default');
		assert.deepEqual(errors, []);
		await context.close();
	});

	test('swiping on a card page follows the filtered and sorted list', async () => {
		const {context, errors, page} = await phone();

		await seed(page, server.origin);
		await page.locator('.tile').first().waitFor();
		await detailsIn(page);
		await page.selectOption('#cards-sort', 'name');
		await openFilters(page);
		await page.click('#cards-sheet [data-filter="type"] [data-value="Fire"]');
		await closeFilters(page);

		const routes = await page.locator('.card-grid .tile').evaluateAll((tiles) => tiles.map((tile) => tile.dataset.link));

		assert.equal(routes.length, 3);
		await page.locator('.card-grid .tile').first().click();
		await page.waitForURL(new RegExp(`${routes[0]}$`));
		await page.locator('#card-position').waitFor();
		assert.equal(await page.locator('#card-position').textContent(), '1 of 3');
		await page.click('#card-next');
		await page.waitForURL(new RegExp(`${routes[1]}$`));
		assert.equal(await page.locator('#card-position').textContent(), '2 of 3');

		// Back on My Cards the filter and the sort are as they were.
		await page.goBack();
		await page.locator('.tile').first().waitFor();
		assert.equal(await page.locator('.tile').count(), 3);
		assert.deepEqual(errors, []);
		await context.close();
	});

	// A twin found after the first draw takes its card out of Needs a photo
	// at once, and the open sheet counts it again (2026-11-19).
	test('Needs a photo drops a card when its international twin\'s picture arrives', async () => {
		const {context, errors, page} = await phone();

		await seed(page, server.origin, {local: {'cardTracker.cardsChoice': JSON.stringify({filters: {picture: 'needsphoto'}, sort: 'newest'})}});
		await page.locator('.tile').first().waitFor(TIMEOUT);
		assert.equal(await page.locator('.tile').count(), 10, 'no card has a picture yet');
		await openFilters(page);
		assert.equal(await page.locator('#cards-f-picture option[value="needsphoto"]').textContent(), 'Needs a photo (10)');

		await page.evaluate(async () => {
			const twins = await import('/pokemon-card-tracker/js/twins.js');

			await twins.setDecision({card_id: 'TSJ1-025', catalog: 'ja'}, {choice: 'confirmed', twin: {category: 'Pokemon', id: 'tsb2-025', image: 'https://assets.tcgdex.net/en/tsb2/tsb2/025', localId: '025', name: 'Pikachu', setId: 'tsb2', setName: 'Test Beta'}});
		});
		await page.waitForFunction(() => document.querySelectorAll('.card-grid .tile').length === 9, null, TIMEOUT);
		assert.equal(await page.locator('.card-grid [data-link*="TSJ1-025"]').count(), 0, 'the Japanese Pikachu shows its twin\'s picture');
		assert.equal(await page.locator('#cards-f-picture option[value="needsphoto"]').textContent(), 'Needs a photo (9)');
		await closeFilters(page);
		assert.deepEqual(errors, []);
		await context.close();
	});
});

describe('background details and prices', () => {
	test('one request per owned set for the details, one per international card for the prices, none the second time', async () => {
		const {context, errors, log, page} = await phone();

		await seed(page, server.origin);
		await page.locator('.tile').first().waitFor();
		await detailsIn(page);
		assert.deepEqual([...log.graphql].sort(), ['TSJ1', 'TSK1', 'tsa1', 'tsb2'], 'one GraphQL request per set, the Asian catalogs too');

		const index = await page.evaluate(async () => Object.fromEntries(await (await import('/pokemon-card-tracker/js/catalog.js')).cardIndex()));

		assert.deepEqual(
			{category: index['international|tsa1-006'].category, dex_ids: index['international|tsa1-006'].dex_ids, rarity: index['international|tsa1-006'].rarity, types: index['international|tsa1-006'].types},
			{category: 'Pokemon', dex_ids: [6], rarity: 'Double rare', types: ['Fire']}
		);
		assert.deepEqual(index['ja|TSJ1-025'].dex_ids, [25]);
		assert.deepEqual(index['international|tsa1-150'].dex_ids, [], 'a Trainer has no Dex number');
		assert.equal(index['international|tsa1-150'].localizations.pt.name, 'Bola de Teste', 'the names stay');

		await pricesIn(page, log);

		const asked = log.cards.filter((path) => /^\w+\/ts[ab]/.test(path));

		assert.deepEqual([...asked].sort(), CARDS.filter((card) => card.catalog === 'international').map((card) => `en/${card.id}`).sort(), 'each international card once, in English; no Asian print');

		// Saved the way card detail saves them, so its US price shows.
		assert.equal(plain(await page.locator('.tile:has-text("Charizard ex") .tile-price').textContent()), '~R$ 150');
		assert.equal(plain(await page.locator('.tile:has-text("Test Ball") .tile-price').textContent()), 'No market price', 'no market price on TCGdex');

		const saved = await page.evaluate(async () => {
			const {cardDetail} = await import('/pokemon-card-tracker/js/catalog.js');

			return (await cardDetail('en', 'tsa1-006')).data.pricing.tcgplayer.normal.marketPrice;
		});

		assert.equal(saved, 30);

		const before = {cards: log.cards.length, graphql: log.graphql.length};

		await page.reload();
		await page.locator('.tile:has-text("Charizard ex") .tile-price').waitFor();
		await page.waitForTimeout(2500);
		assert.equal(log.graphql.length, before.graphql, 'no details asked again');
		assert.equal(log.cards.filter((path) => /^\w+\/ts[ab]/.test(path)).length, asked.length, 'no price asked again within the week');
		assert.deepEqual(log.other.filter((path) => !/sets\/TSJ1$/.test(path)), []);
		assert.deepEqual(errors, []);
		await context.close();
	});

	test('a record older than a week is read again, a newer one is not', async () => {
		const {context, errors, log, page} = await phone();
		const now = Date.now();
		const records = {};

		for (const card of CARDS.filter((one) => one.catalog === 'international')) {
			records[`card:en:${card.id}`] = {at: now - (card.id === 'tsa1-006' ? 8 : 6) * DAY_MS, data: fullRecord(card)};
		}

		await seed(page, server.origin, {records});
		await page.locator('.tile:has-text("Charizard ex") .tile-price').waitFor();
		await detailsIn(page);

		const start = Date.now();

		while (!log.cards.includes('en/tsa1-006') && Date.now() - start < 15000) {
			await page.waitForTimeout(100);
		}

		await page.waitForTimeout(1500);
		assert.deepEqual(log.cards.filter((path) => path.startsWith('en/')), ['en/tsa1-006'], 'only the stale record');

		const at = await page.evaluate(async () => new Promise((resolve) => {
			const open = indexedDB.open('card-tracker-catalog', 1);

			open.onsuccess = () => {
				const request = open.result.transaction('responses').objectStore('responses').get('card:en:tsa1-006');

				request.onsuccess = () => resolve(request.result.at);
			};
		}));

		assert.ok(Date.now() - at < 60000, 'saved again with a new date');
		assert.deepEqual(errors, []);
		await context.close();
	});

	test('tiles show "No price" for Asian prints at once and nothing while a price downloads', async () => {
		const {context, errors, page} = await phone({delayMs: 1500});

		await seed(page, server.origin);
		await page.locator('.tile').first().waitFor();

		const ja = page.locator('.tile', {has: page.locator('.tile-original', {hasText: 'ピカチュウ'})});
		const ko = page.locator('.tile', {has: page.locator('.tile-original', {hasText: '이상해씨'})});

		assert.equal(plain(await ja.locator('.tile-price').textContent()), 'No market price');
		assert.equal(plain(await ko.locator('.tile-price').textContent()), 'No market price');
		assert.equal(await page.locator('.tile:has-text("Charizard ex") .tile-price').count(), 0, 'waiting: nothing yet');
		assert.equal(plain(await page.locator('.tile:has-text("Pikachu"):not(:has(.tile-original)) .tile-price').textContent()), 'R$ 80,00Liga', 'a Liga price at once, tagged');

		// The Value sheet counts what still waits.
		await page.click('#cards-value');
		await page.locator('.value-sheet[open]').waitFor();
		assert.equal(plain(await page.locator('.vs-coverage').textContent()), 'Priced: 1 of 10 copies');
		assert.match(plain(await page.locator('.vs-waiting').textContent()), /^7 copies still wait for a price; prices download while My Cards is open\.$/);
		await page.screenshot({path: `${SHOTS}/my-cards-value-waiting.png`});
		await page.keyboard.press('Escape');
		await page.locator('.value-sheet').waitFor({state: 'detached'});

		await page.locator('.tile:has-text("Charizard ex") .tile-price').waitFor({timeout: 30000});
		assert.deepEqual(errors, []);
		await context.close();
	});
});

describe('the Value sheet', () => {
	test('leads with coverage, labels the totals, and filters to the unpriced copies', async () => {
		const {context, errors, log, page} = await phone();

		await seed(page, server.origin);
		await page.locator('.tile').first().waitFor();
		await pricesIn(page, log);

		// No Stats toggle and no panel any more: a small Value button.
		assert.equal(await page.locator('#cards-stats-toggle, #cards-stats').count(), 0);
		assert.equal(await page.locator('.price-stats').count(), 0, 'no headline total');
		await page.click('#cards-value');
		await page.locator('.value-sheet[open]').waitFor();
		assert.equal(plain(await page.locator('.vs-coverage').textContent()), 'Priced: 7 of 10 copies');
		assert.equal(plain(await page.locator('.vs-asian').textContent()), '2 copies are Japanese, Korean, or Chinese prints with no market price.');
		assert.equal(plain(await page.locator('.vs-none').textContent()), '1 copy has no market price on TCGdex.');
		assert.equal(await page.locator('.vs-waiting').count(), 0);
		// The total first, the coverage under it, and how it is worked out
		// behind "How this is estimated", closed (design review 2,
		// 2026-11-20: the sheet opened on its coverage, the total under the
		// fold).
		const order = await page.evaluate(() => {
			const top = (selector) => document.querySelector(`.value-sheet ${selector}`).getBoundingClientRect().top;

			return {coverage: top('.vs-coverage'), explain: top('.price-explain'), total: top('.price-stats-total')};
		});

		assert.ok(order.total < order.coverage && order.coverage < order.explain, `the total, then the coverage, then the explanation (${JSON.stringify(order)})`);
		assert.equal(plain(await page.locator('.value-sheet .price-explain > summary').textContent()), 'How this is estimated');
		assert.equal(await page.locator('.value-sheet .price-explain').evaluate((details) => details.open), false);
		assert.ok(await page.locator('.value-sheet .price-stats-notes').isHidden(), 'the notes wait behind it');
		await page.click('.value-sheet .price-explain > summary');
		assert.ok(await page.locator('.value-sheet .price-stats-notes').isVisible(), 'and open on a tap');
		assert.equal(await page.locator('.value-sheet .price-stats').getAttribute('aria-label'), 'Value of your collection');
		// 0.5 + 1.2 + 1.2 + 30 + 0.1 + 2 at R$ 5, and Pikachu's R$ 80 Liga.
		assert.equal(plain(await page.locator('.value-sheet .price-stats-total').textContent()), '~R$ 255,00');
		await noSideways(page, 'the Value sheet');
		await page.screenshot({path: `${SHOTS}/my-cards-value.png`});

		await page.click('.vs-unpriced');
		await page.locator('.value-sheet').waitFor({state: 'detached'});
		assert.equal(plain(await page.locator('.fb-chip').textContent()), 'No price×');
		assert.deepEqual((await names(page)).sort(), ['Bulbasaur', 'Pikachu', 'Test Ball']);
		assert.match(await summary(page), /^3 of [\d,]+ copies · 3 cards$/);
		assert.equal(await page.evaluate(() => document.activeElement && document.activeElement.id), 'cards-value', 'focus goes back to the button');
		assert.deepEqual(errors, []);
		await context.close();
	});
});

describe('layout', () => {
	for (const viewport of [{height: 740, width: 360}, {height: 844, width: 390}]) {
		for (const colorScheme of ['light', 'dark']) {
			test(`nothing is cut off at ${viewport.width} px, ${colorScheme}`, async () => {
				const {context, errors, log, page} = await phone({viewport});

				await page.emulateMedia({colorScheme});
				await seed(page, server.origin);
				await page.locator('.tile').first().waitFor();
				await detailsIn(page);
				await noSideways(page, 'My Cards');

				for (const sort of ['newest', 'oldest', 'name', 'dex', 'set', 'price']) {
					await page.selectOption('#cards-sort', sort);
				}

				await selectsFit(page, 'the bar');
				await metaFits(page, 'My Cards');

				// The bar as three lines and a count at phone width (design
				// review 2, 2026-11-20: the controls took 39% of a 360 x 740
				// screen): the search with Filters and Select, then Sort and
				// View, then Value, Stats, Spares, Trades, and Add by hand on
				// one line that scrolls sideways, with the count under it.
				const layout = await page.evaluate(() => {
					const box = (element) => element.getBoundingClientRect();
					const top = (id) => Math.round(box(document.getElementById(id)).top);
					const search = document.getElementById('cards-search');
					const style = getComputedStyle(search);
					const canvas = document.createElement('canvas').getContext('2d');
					const tools = document.getElementById('cards-tools');

					canvas.font = style.font;

					return {
						countIn: document.getElementById('cards-summary').parentElement.id,
						filters: top('cards-filters'),
						first: Math.round(box(document.querySelector('.card-grid > .tile')).top),
						line: Math.round(box(document.getElementById('cards-summary')).height),
						reach: ['cards-value', 'cards-stats-link'].map((id) => Math.round(box(document.getElementById(id)).right)),
						placeholderFits: canvas.measureText(search.placeholder).width <= search.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight),
						search: top('cards-search'),
						select: top('cards-select'),
						sort: top('cards-sort'),
						sortTall: Math.round(box(document.getElementById('cards-sort')).height),
						summary: top('cards-summary'),
						title: box(document.querySelector('.view-head h2')).width,
						tools: [...tools.children].map((element) => [element.id, Math.round(box(element).top), Math.round(box(element).height)]),
						toolsBottom: Math.round(box(tools).bottom),
						toolsScroll: tools.scrollWidth > tools.clientWidth ? getComputedStyle(tools).overflowX : 'fits',
						view: top('cards-view'),
						viewTall: Math.round(box(document.getElementById('cards-view')).height),
					};
				});
				const toolsTop = layout.tools[0][1];

				// Design review F13: one strip, Filters first. Density review
				// 2026-11-30: Value and Stats are buttons right after Filters,
				// in sight without scrolling; Select sits before Add by hand.
				assert.deepEqual(layout.tools.map(([id]) => id), ['cards-filters', 'cards-value', 'cards-stats-link', '', '', 'cards-trade', 'cards-moves', 'cards-select', 'cards-add-hand'], 'the tools, in order');
				assert.ok(layout.reach.every((right) => right <= viewport.width), `Value and Stats are in sight (${layout.reach} of ${viewport.width})`);
				assert.ok(layout.tools.every(([, top]) => top === toolsTop), `the tools on one line (${JSON.stringify(layout.tools)})`);
				assert.ok(layout.tools.every(([, , tall]) => tall >= 44), 'each tool a whole touch target, 44 px tall or more');
				assert.ok(['auto', 'fits'].includes(layout.toolsScroll), `the tools scroll sideways rather than wrap (${layout.toolsScroll})`);
				assert.ok(layout.filters > layout.search, 'Filters under the search, in the strip');
				assert.ok(layout.placeholderFits, 'the search\'s placeholder whole');
				assert.ok(layout.sort > layout.search, 'Sort in the strip under the search');
				assert.ok(layout.sortTall >= 40 && layout.viewTall === layout.sortTall, `Sort and View alike (${layout.sortTall}, ${layout.viewTall})`);
				assert.ok(toolsTop > layout.search, 'the strip is the second line');
				assert.equal(layout.countIn, 'cards-summary-line', 'the count has a line of its own');
				assert.ok(layout.summary >= layout.toolsBottom, 'the count under the tools');
				assert.ok(layout.line <= 24, `the count is one line (${layout.line} px)`);
				assert.ok(layout.title <= 1, 'the title is for a screen reader on a phone; the Cards tab names the screen');
				// Was 300 px at 360 x 740 (design review 2).
				assert.ok(layout.first <= viewport.height * 0.35, `the first card starts ${layout.first} px down`);

				await openFilters(page);
				await page.selectOption('#cards-f-set', 'ja|TSJ1');
				await page.click('#cards-sheet [data-filter="type"] [data-value="Fire"]');

				// A chosen Japanese set name longer than the sheet reads in
				// full, in Japanese, in its chip under the select, which
				// stays the labeled control and offers another set.
				const set = await page.evaluate(() => {
					const select = document.getElementById('cards-f-set');
					const chip = document.querySelector('#cards-sheet [data-filter="set"] .fb-picked-chip');
					const name = chip.querySelector('span');

					return {
						clipped: name.scrollWidth > name.clientWidth + 1,
						first: select.selectedOptions[0].textContent,
						label: select.labels[0].textContent,
						lang: name.lang,
						overflows: chip.getBoundingClientRect().right > document.documentElement.clientWidth,
						tall: select.getBoundingClientRect().height,
						text: name.textContent,
					};
				});

				assert.equal(set.text, 'テスト強化拡張パック テストカード151 (1)');
				assert.deepEqual([set.label, set.lang, set.first], ['Set', 'ja', 'Add another set']);
				assert.ok(!set.clipped && !set.overflows, 'the set name wraps rather than being cut');
				assert.ok(set.tall >= 48, `the select is ${set.tall} px tall`);
				await page.screenshot({path: `${SHOTS}/my-cards-filters-${viewport.width}-${colorScheme}.png`});
				await selectsFit(page, 'the filters sheet');
				await noSideways(page, 'the filters sheet');

				// Every chip and small button is a 44 px target (accessibility
				// audit, 2026-11-20: they were 40 px).
				const small = await page.evaluate(() => [...document.querySelectorAll('#cards-sheet button.small, #cards-sheet .chip')]
					.filter((element) => element.getClientRects().length)
					.map((element) => [element.id || element.textContent.trim(), Math.round(element.getBoundingClientRect().width), Math.round(element.getBoundingClientRect().height)]));

				assert.ok(small.length > 5, `the sheet's chips and buttons are measured (${small.length})`);
				assert.deepEqual(small.filter(([, wide, tall]) => wide < 44 || tall < 44), [], 'each 44 px or more each way');

				// Not in a binder: the whole row is its label, box included,
				// so a tap at the row's far end ticks it.
				const row = await page.evaluate(() => {
					const box = document.getElementById('cards-f-unplaced');
					const label = box.labels[0].getBoundingClientRect();
					const field = box.closest('.fb-check').getBoundingClientRect();

					return {holds: box.labels[0].contains(box), tall: Math.round(label.height), wide: Math.round(field.width - label.width)};
				});

				assert.deepEqual(row, {holds: true, tall: 48, wide: 0}, 'the label is the 48 px row');

				const rowEnd = async () => {
					const label = page.locator('#cards-sheet [data-filter="unplaced"] label');

					await label.scrollIntoViewIfNeeded();

					const end = await label.boundingBox();

					await page.mouse.click(end.x + end.width - 4, end.y + (end.height / 2));
				};

				await rowEnd();
				await page.waitForFunction(() => document.getElementById('cards-f-unplaced').checked, null, {timeout: 5000});
				await rowEnd();
				await page.waitForFunction(() => !document.getElementById('cards-f-unplaced').checked, null, {timeout: 5000});
				await closeFilters(page);
				await pricesIn(page, log).catch(() => {});
				await page.screenshot({path: `${SHOTS}/my-cards-${viewport.width}-${colorScheme}.png`});
				assert.deepEqual(errors, []);
				await context.close();
			});
		}
	}
});

describe('held sideways', () => {
	test('the header scrolls away and the bar takes two lines', async () => {
		const {context, errors, page} = await phone({viewport: {height: 360, width: 740}});

		await seed(page, server.origin);
		await page.locator('.tile').first().waitFor();
		await noSideways(page, 'My Cards sideways');

		const at = () => page.evaluate(() => {
			const top = (selector) => Math.round(document.querySelector(selector).getBoundingClientRect().top);
			const middle = (selector) => {
				const box = document.querySelector(selector).getBoundingClientRect();

				return Math.round(box.top + box.height / 2);
			};

			return {
				count: middle('#cards-summary'),
				first: top('.card-grid > .tile'),
				header: getComputedStyle(document.querySelector('.shell-top')).position,
				headerBottom: Math.round(document.querySelector('.shell-top').getBoundingClientRect().bottom),
				search: middle('#cards-search'),
				sort: middle('#cards-sort'),
				tabs: top('nav.tabs'),
				tools: middle('#cards-tools'),
			};
		});
		const start = await at();

		// The search line and Sort and View share a line, and so do the
		// tools and the count; the header is not sticky, as on a binder.
		assert.equal(start.header, 'static');
		// Sort lives in the tools strip (design review F13).
		assert.equal(start.sort, start.tools, `Sort in the strip (${JSON.stringify(start)})`);
		assert.ok(start.tools - start.search <= 64, `the strip right under the search (${JSON.stringify(start)})`);
		assert.ok(start.tabs - start.first >= 100, `cards in sight under the bar (${JSON.stringify(start)})`);

		await page.evaluate(() => window.scrollTo(0, 400));
		await page.waitForTimeout(200);

		const scrolled = await at();

		assert.ok(scrolled.headerBottom <= 0, `the header scrolls away with the page (${JSON.stringify(scrolled)})`);
		assert.deepEqual(errors, []);
		await context.close();
	});
});

describe('a desktop', () => {
	// v129 on a desktop: the count shared the strip's line, left the strip
	// 397 px of its 787, and covered View, with Spares, Trades, and Add by
	// hand cut off behind it and nothing to show they scroll.
	for (const [width, height] of [[1248, 900], [1366, 768], [1920, 1080], [768, 1024]]) {
		test(`at ${width} x ${height} the strip shows every tool and the count is under it`, async () => {
			const {context, errors, page} = await phone({viewport: {height, width}});

			await seed(page, server.origin);
			await page.locator('.tile').first().waitFor();
			await noSideways(page, `My Cards at ${width}`);

			const layout = await page.evaluate(() => {
				const box = (element) => {
					const {bottom, left, right, top} = element.getBoundingClientRect();

					return {bottom, left, right, top};
				};
				const tools = document.getElementById('cards-tools');
				const strip = box(tools);

				return {
					count: box(document.getElementById('cards-summary-line')),
					scrolls: tools.scrollWidth > tools.clientWidth,
					strip,
					tools: [...tools.children].map((element) => ({id: element.id || element.className, ...box(element)})),
				};
			});

			for (const tool of layout.tools) {
				assert.ok(tool.left >= layout.strip.left - 1 && tool.right <= layout.strip.right + 1, `${tool.id} inside the strip, not cut off (${JSON.stringify(layout)})`);
				assert.ok(tool.bottom - tool.top >= 44 || tool.id.includes('select-wrap'), `${tool.id} a whole touch target`);
			}

			assert.ok(['cards-value', 'cards-stats-link'].every((id) => layout.tools.some((tool) => tool.id === id)), 'Value and Stats are visible buttons in the tool row');

			// A desktop shows My Cards in a wider column (density review
			// 2026-11-30); a tablet under 1024 px keeps 640 px.
			const column = await page.evaluate(() => document.querySelector('main').getBoundingClientRect().width);

			assert.equal(Math.round(column), width >= 1024 ? 1120 : 640, `the column is ${width >= 1024 ? 'about 1120' : '640'} px at ${width}`);
			assert.ok(!layout.scrolls, 'nothing in the strip is scrolled out of sight');
			assert.ok(layout.count.top >= layout.strip.bottom, `the count under the strip, not beside it (${JSON.stringify(layout)})`);

			const overlap = layout.tools.filter((tool) => tool.right > layout.count.left && tool.left < layout.count.right && tool.bottom > layout.count.top && tool.top < layout.count.bottom);

			assert.deepEqual(overlap, [], 'the count covers no tool');
			assert.deepEqual(errors, []);
			await context.close();
		});
	}
});

describe('a family member\'s cards', () => {
	test('read only, with the same bar', async () => {
		const {context, errors, page} = await phone();

		// The family view needs a signed-in session and the server; its
		// screen is the same one, so this checks the module still loads it.
		await page.goto(`${server.origin}${BASE}check`);

		const loaded = await page.evaluate(async () => {
			const module = await import('/pokemon-card-tracker/js/cards-view.js');

			return typeof module.familyCardsView === 'function' && typeof module.myCardsView === 'function';
		});

		assert.ok(loaded);
		assert.ok(documentWith(COPIES).cards.length);
		assert.deepEqual(errors, []);
		await context.close();
	});
});

describe('saves patch the screen', () => {
	test('an added, edited, or removed copy redraws the grid once, and a save that changes no copy draws nothing', async () => {
		const {context, errors, page} = await phone();

		await seed(page, server.origin);
		await page.locator('.tile').first().waitFor();
		await detailsIn(page);
		await page.waitForTimeout(2000);

		const before = summary(page);

		assert.match(await before, /^10 copies · 10 cards$/);

		// Counts the grid's redraws from here on.
		await page.evaluate(() => {
			const grid = document.querySelector('.card-grid');

			window.gridDraws = 0;
			new MutationObserver((changes) => {
				if (changes.some((change) => change.target === grid && change.addedNodes.length > 1)) {
					window.gridDraws++;
				}
			}).observe(grid, {childList: true});
		});

		const quiet = async (expected, what) => {
			await page.waitForTimeout(1500);
			assert.equal(await page.evaluate(() => window.gridDraws), expected, what);
		};
		const run = (work) => page.evaluate(work);

		// A wish touches no copy: nothing redraws.
		await run(async () => {
			const {addToWishlist} = await import('/pokemon-card-tracker/js/wishlist.js');

			await addToWishlist('tsa1-001', {catalog: 'international'});
		});
		await quiet(0, 'a wish draws nothing');

		// A new copy of a card already shown.
		await run(async () => {
			const {addCard} = await import('/pokemon-card-tracker/js/collection.js');

			await addCard({card_id: 'tsa1-006', catalog: 'international', language: 'en', language_source: 'manual'});
		});
		await page.waitForFunction(() => /^11 copies · 10 cards$/.test(document.getElementById('cards-summary').textContent), null, TIMEOUT);
		await quiet(1, 'an added copy redraws once');
		// ×2, and the one spare free beside it (js/tile.js qtyBadge).
		assert.equal(await page.locator('.tile:has-text("Charizard ex") .badge-qty').getAttribute('aria-label'), '2 copies, 1 free');
		assert.equal(await page.locator('.tile:has-text("Charizard ex") .badge-qty .qty-all').textContent(), '×2');

		// An edit: the Liga price of the Pikachu changes its tile's price.
		await run(async () => {
			const {listCards, updateCard} = await import('/pokemon-card-tracker/js/collection.js');
			const pikachu = (await listCards()).find((entry) => entry.id === 'c-07');

			await updateCard(pikachu.id, {price_manual: {...pikachu.price_manual, avg: 120, low_nm: 110}});
		});
		// Its tile keeps its place, so only that tile is drawn again.
		await quiet(1, 'an edited copy redraws only its own tile');
		assert.match(plain(await page.locator('.tile:has-text("Test Beta"):has-text("Pikachu") .tile-price').textContent()), /R\$ 120/);

		// A removed copy.
		await run(async () => {
			const {deleteCard} = await import('/pokemon-card-tracker/js/collection.js');

			await deleteCard('c-10');
		});
		await page.waitForFunction(() => /^10 copies · 9 cards$/.test(document.getElementById('cards-summary').textContent), null, TIMEOUT);
		await quiet(2, 'a removed copy redraws once');
		assert.equal(await page.locator('.tile:has-text("이상해씨")').count(), 0);
		assert.deepEqual(errors, []);
		await context.close();
	});

	test('with 1,600 copies on a phone four times slower, a save patches the grid without reading the phone again', async () => {
		const {context, errors, page} = await phone();
		const cards = Array.from({length: 1600}, (_, i) => ({
			catalog: 'international',
			category: 'Pokemon',
			dexId: [(i % 1025) + 1],
			id: `tsz${Math.floor(i / 160) + 1}-${String((i % 160) + 1).padStart(3, '0')}`,
			market: null,
			names: {en: `Invented ${i + 1}`},
			rarity: 'Common',
			set: {id: `tsz${Math.floor(i / 160) + 1}`, name: `Zeta ${Math.floor(i / 160) + 1}`, official: 160, releaseDate: '2024-01-01'},
			types: ['Water'],
		}));
		const copies = cards.map((card, i) => ({
			card_id: card.id, catalog: 'international', created_at: new Date(Date.parse('2026-09-01T00:00:00Z') + (i * 1000)).toISOString(),
			deleted_at: null, id: `z-${i}`, language: 'en', language_source: 'manual', updated_at: '2026-09-01T00:00:00Z', variant_id: null,
		}));
		const cdp = await context.newCDPSession(page);

		await seed(page, server.origin, {binders: [], copies, index: indexRecords(cards)});
		await page.locator('.tile').first().waitFor();
		await page.waitForTimeout(3000);
		await cdp.send('Emulation.setCPUThrottlingRate', {rate: 4});

		// Counts reads of the card index from IndexedDB from here on.
		await page.evaluate(() => {
			const get = IDBObjectStore.prototype.get;

			window.indexReads = 0;
			IDBObjectStore.prototype.get = function (key) {
				if (key === 'index:cards') {
					window.indexReads++;
				}

				return get.call(this, key);
			};
		});

		// From the save to the tile showing it, measured in the page.
		const timed = (kind) => page.evaluate(async (what) => {
			const {addCard, updateCard} = await import('/pokemon-card-tracker/js/collection.js');
			const start = performance.now();

			if (what === 'edit') {
				await updateCard('z-5', {notes: 'Sleeved'});
			}
			else {
				await addCard({card_id: 'tsz1-001', catalog: 'international', language: 'en', language_source: 'manual'});
			}

			await new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve)));

			return performance.now() - start;
		}, kind);

		const edit = await timed('edit');
		const add = await timed('add');

		await page.waitForFunction(() => /^1,601 copies/.test(document.getElementById('cards-summary').textContent), null, TIMEOUT);
		await page.waitForTimeout(1000);
		await cdp.send('Emulation.setCPUThrottlingRate', {rate: 1});

		const reads = await page.evaluate(() => window.indexReads);

		console.log(`    1,600 copies at 4x slowdown: an edit shows in ${Math.round(edit)} ms, an added copy in ${Math.round(add)} ms; card index reads ${reads}`);
		assert.equal(reads, 0, 'the kept card index serves every save');
		// About 200 ms for an edit and 400 ms for an added copy here, against
		// about 700 ms for both before tiles were patched; the bound leaves
		// room for a busy machine.
		assert.ok(edit < 1500 && add < 1500, 'each save shows without a reload');
		assert.deepEqual(errors, []);
		await context.close();
	});

	test('the card index is read from the phone once per page', async () => {
		const {context, errors, page} = await phone();

		await seed(page, server.origin);
		await page.locator('.tile').first().waitFor();
		await detailsIn(page);

		const result = await page.evaluate(async () => {
			const {cardIndex, saveToCardIndex} = await import('/pokemon-card-tracker/js/catalog.js');
			const first = await cardIndex();

			// A caller's copy cannot change the kept one.
			first.clear();

			const second = await cardIndex();

			await saveToCardIndex([{catalog: 'international', id: 'tsa1-999', localizations: {en: {image: null, lang: 'en', name: 'Test Added', set_name: 'Test Alpha'}}, set_id: 'tsa1'}]);

			const third = await cardIndex();

			return {added: third.get('international|tsa1-999').localizations.en.name, second: second.size, third: third.size};
		});

		assert.equal(result.second, 9);
		assert.equal(result.third, 10);
		assert.equal(result.added, 'Test Added');
		assert.deepEqual(errors, []);
		await context.close();
	});
});

describe('card images', () => {
	const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
	const IMAGE = 'https://assets.tcgdex.net/{lang}/tst/tsa1/004/low.webp';

	// Draws one card art with the app's tile.js and waits for it to settle:
	// the image shown, or the card back, and the note on an English stand-in.
	const art = (page, src) => page.evaluate(async (url) => {
		const {cardArt} = await import('/pokemon-card-tracker/js/tile.js');
		const frame = cardArt({name: 'Test Charmander', number: '004', setName: 'Test Alpha'}, url, {eager: true});

		document.body.append(frame);

		for (let i = 0; i < 100 && frame.classList.contains('loading'); i++) {
			await new Promise((resolve) => setTimeout(resolve, 100));
		}

		const img = frame.querySelector('img');

		// The English stand-in is marked by a small flag, named for a screen
		// reader (js/tile.js noteStandIn).
		const note = frame.querySelector('.badge-standin');

		return {back: Boolean(frame.querySelector('.card-back')), fallback: frame.dataset.fallback || null, note: note ? note.getAttribute('aria-label') : null, shown: img && img.naturalWidth > 0 ? img.currentSrc : null};
	}, src);

	const english = (src) => src.replace(/\/(?:pt|fr)\//, '/en/');

	// The service worker's caches, as language/number per entry, in trim order.
	const kept = (page) => page.evaluate(async () => {
		const out = {};

		for (const name of ['card-tracker-images', 'card-tracker-images-opaque']) {
			out[name] = (await (await caches.open(name)).keys()).map((request) => {
				const parts = new URL(request.url).pathname.split('/');

				return `${parts[1]}/${parts[4]}`;
			});
		}

		return out;
	});

	// A worker that controls the page, with the pages server's app.
	async function workerPage(context) {
		const page = await context.newPage();
		const errors = [];

		page.on('pageerror', (err) => errors.push(err.message));
		await page.goto(`${server.origin}${BASE}check`);
		await page.evaluate(() => navigator.serviceWorker.ready);
		await page.reload();
		await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller), null, TIMEOUT);

		return {errors, page};
	}

	test('the English image stands in for a Portuguese one that is not on the phone, offline', async () => {
		const context = await browser.newContext({serviceWorkers: 'allow', viewport: VIEWPORT});
		const net = {offline: false};

		await fakeServices(context, {cards: CARDS});
		await fakePokeApi(context);
		// English images send their CORS header once, Portuguese ones twice
		// (which a browser rejects in cors mode, as TCGdex does today).
		await context.route('https://assets.tcgdex.net/**', (route) => {
			const request = route.request();

			// A route still answers while the context is offline, so it
			// fails the request itself, as the network would.
			if (net.offline) {
				return route.abort('internetdisconnected');
			}

			if (request.url().includes('/en/')) {
				return route.fulfill({body: PNG, contentType: 'image/webp', headers: {'access-control-allow-origin': '*'}, status: 200});
			}

			return route.fulfill({status: 404});
		});

		const page = await context.newPage();
		const errors = [];

		page.on('pageerror', (err) => errors.push(err.message));
		await page.goto(`${server.origin}${BASE}check`);
		await page.evaluate(() => navigator.serviceWorker.ready);
		await page.reload();
		await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller), null, TIMEOUT);

		// Online, the English image is seen once and kept by the worker.
		assert.deepEqual(await art(page, IMAGE.replace('{lang}', 'en')), {back: false, fallback: null, note: null, shown: IMAGE.replace('{lang}', 'en')});

		// Offline, the Portuguese image was never kept: the English art shows,
		// marked as such.
		await context.setOffline(true);
		net.offline = true;
		assert.deepEqual(await art(page, IMAGE.replace('{lang}', 'pt')), {back: false, fallback: 'en', note: 'English image', shown: IMAGE.replace('{lang}', 'en')});

		// A French card the phone has neither image of shows the card back.
		assert.deepEqual(await art(page, IMAGE.replace('{lang}', 'fr').replace('004', '006')), {back: true, fallback: 'en', note: null, shown: null});

		// A Japanese image has no English stand-in.
		assert.deepEqual(await art(page, 'https://assets.tcgdex.net/ja/tst/TSJ1/025/low.webp'), {back: true, fallback: null, note: null, shown: null});
		net.offline = false;
		await context.setOffline(false);
		assert.deepEqual(errors, []);
		await context.close();
	});

	test('one doubled image sends no other image to no-cors, the rest keep their true size, the doubled one gets an English stand-in, and the least recently used is trimmed first', async () => {
		const context = await browser.newContext({serviceWorkers: 'allow', viewport: VIEWPORT});
		const net = {offline: false};
		const modes = [];

		await fakeServices(context, {cards: CARDS});
		await fakePokeApi(context);
		// As TCGdex did on 2026-10-15: in one set folder, 004 sends its header
		// twice (seen as "*, *", which a browser rejects in cors mode) and 005
		// once.
		await context.route('https://assets.tcgdex.net/**', (route) => {
			const request = route.request();

			if (net.offline) {
				return route.abort('internetdisconnected');
			}

			const parts = new URL(request.url()).pathname.split('/');
			const doubled = parts[1] === 'pt' && parts[4] === '004';

			modes.push(`${parts[1]}/${parts[4]} ${request.headers().origin ? 'cors' : 'no-cors'}`);

			return route.fulfill({body: PNG, contentType: 'image/webp', headers: {'access-control-allow-origin': doubled ? '*, *' : '*'}, status: 200});
		});

		const {errors, page} = await workerPage(context);
		const doubled = IMAGE.replace('{lang}', 'pt');
		const single = doubled.replace('/004/', '/005/');

		assert.equal((await art(page, doubled)).shown, doubled);
		assert.equal((await art(page, single)).shown, single);
		await untilInPage(page, 'two images in card-tracker-images', async () => (await (await caches.open('card-tracker-images')).keys()).length === 2, TIMEOUT);
		assert.deepEqual(modes.filter((mode) => mode.startsWith('pt/')), ['pt/004 cors', 'pt/004 no-cors', 'pt/005 cors'], 'the doubled image does not send the rest of its folder to no-cors');
		assert.deepEqual(modes.filter((mode) => mode.startsWith('en/')), ['en/004 cors'], 'the doubled image\'s English stand-in is fetched once, in cors mode');

		const first = await kept(page);

		assert.deepEqual(first['card-tracker-images'].sort(), ['en/004', 'pt/005'], 'the single-header image and the stand-in keep their true size');
		assert.deepEqual(first['card-tracker-images-opaque'], ['pt/004'], 'only the doubled image is kept opaque');

		// A third image, then a second look at 005: 005 moves behind 006,
		// so a trim would take the English 004, then 006, first.
		const third = doubled.replace('/004/', '/006/');

		assert.equal((await art(page, third)).shown, third);
		await untilInPage(page, 'three images in card-tracker-images', async () => (await (await caches.open('card-tracker-images')).keys()).length === 3, TIMEOUT);
		await page.evaluate((url) => fetch(url, {mode: 'no-cors'}), single);
		await untilInPage(page, 'card-tracker-images in the order en/004, pt/006, pt/005', async () => (await (await caches.open('card-tracker-images')).keys()).map((request) => request.url.split('/').slice(3, 7).join('/')).join() === 'en/tst/tsa1/004,pt/tst/tsa1/006,pt/tst/tsa1/005', TIMEOUT);

		// Offline, the Portuguese images show from the phone, no English stand-in.
		await context.setOffline(true);
		net.offline = true;
		assert.deepEqual(await art(page, doubled), {back: false, fallback: null, note: null, shown: doubled});
		assert.deepEqual(await art(page, single), {back: false, fallback: null, note: null, shown: single});
		net.offline = false;
		await context.setOffline(false);
		assert.deepEqual(errors, []);
		await context.close();
	});

	test('when TCGdex doubles every Portuguese and French header, the images seen online still show offline, a trimmed one falls back to English, and a fixed header moves them to the cors cache', async () => {
		const context = await browser.newContext({serviceWorkers: 'allow', viewport: VIEWPORT});
		const net = {doubled: true, offline: false};
		const modes = [];

		await fakeServices(context, {cards: CARDS});
		await fakePokeApi(context);
		// As TCGdex does on 2026-11-05 for the images it keeps in object
		// storage: every pt and fr image sends its header twice, en once.
		await context.route('https://assets.tcgdex.net/**', (route) => {
			const request = route.request();

			if (net.offline) {
				return route.abort('internetdisconnected');
			}

			const parts = new URL(request.url()).pathname.split('/');

			modes.push(`${parts[1]}/${parts[4]} ${request.headers().origin ? 'cors' : 'no-cors'}`);

			return route.fulfill({body: PNG, contentType: 'image/webp', headers: {'access-control-allow-origin': net.doubled && parts[1] !== 'en' ? '*, *' : '*'}, status: 200});
		});

		const {errors, page} = await workerPage(context);
		const pt = (number) => IMAGE.replace('{lang}', 'pt').replace('/004/', `/${number}/`);
		const SEEN = ['001', '002', '003', '004', '005'];
		const folders = () => page.evaluate(async () => {
			const hit = await caches.match(new URL('/pokemon-card-tracker/image-folders.json', location.origin).href, {cacheName: 'card-tracker-image-folders'});

			return hit ? hit.json() : null;
		});

		// Online: every image shows. Each is tried in cors mode, then fetched
		// in no-cors mode, and remembered on its own: TCGdex doubles the
		// header image by image, so failures in a row say nothing about the
		// next image.
		for (const number of SEEN) {
			assert.deepEqual(await art(page, pt(number)), {back: false, fallback: null, note: null, shown: pt(number)}, number);
		}

		assert.deepEqual(modes.filter((mode) => mode.startsWith('pt/')), SEEN.flatMap((number) => [`pt/${number} cors`, `pt/${number} no-cors`]));
		await untilInPage(page, 'the five Portuguese images saved as failing in cors mode', async () => {
			const hit = await caches.match(new URL('/pokemon-card-tracker/image-folders.json', location.origin).href, {cacheName: 'card-tracker-image-folders'});

			return Boolean(hit) && Object.keys((await hit.json()).images).filter((url) => url.includes('/pt/')).length === 5;
		}, TIMEOUT);
		await untilInPage(page, 'five English stand-ins in card-tracker-images', async () => (await (await caches.open('card-tracker-images')).keys()).filter((request) => request.url.includes('/en/')).length === 5, TIMEOUT);

		// A new worker fetches them straight in no-cors mode, without the
		// failing cors request.
		const cdp = await context.newCDPSession(page);
		const restartWorker = async () => {
			await cdp.send('ServiceWorker.enable');
			await cdp.send('ServiceWorker.stopAllWorkers');
		};

		await page.evaluate(async (url) => (await caches.open('card-tracker-images-opaque')).delete(url), pt('005'));
		await restartWorker();
		modes.length = 0;
		await page.evaluate((url) => fetch(url, {mode: 'no-cors'}), pt('005'));
		assert.deepEqual(modes, ['pt/005 no-cors']);
		await untilInPage(page, 'pt/005 kept opaque again', async (url) => Boolean(await (await caches.open('card-tracker-images-opaque')).match(url)), {...TIMEOUT, arg: pt('005')});

		const online = await kept(page);

		assert.deepEqual(online['card-tracker-images-opaque'].sort(), SEEN.map((number) => `pt/${number}`));
		assert.deepEqual(online['card-tracker-images'].sort(), SEEN.map((number) => `en/${number}`));

		// Offline: every Portuguese image seen shows from the phone.
		await context.setOffline(true);
		net.offline = true;

		for (const number of SEEN) {
			assert.deepEqual(await art(page, pt(number)), {back: false, fallback: null, note: null, shown: pt(number)}, `${number} offline`);
		}

		// One trimmed from the opaque cache: its English image stands in,
		// marked, on the art and on a tile. The reload (offline, from the
		// worker) drops the page's own copy of the image it already drew.
		await page.evaluate(async (url) => (await caches.open('card-tracker-images-opaque')).delete(url), pt('003'));
		await page.reload();
		await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller), null, TIMEOUT);
		assert.deepEqual(await art(page, pt('003')), {back: false, fallback: 'en', note: 'English image', shown: english(pt('003'))});

		const tile = await page.evaluate(async (url) => {
			const {cardTile} = await import('/pokemon-card-tracker/js/tile.js');
			const node = cardTile({art: {eager: true, info: {name: 'Test Charmander', number: '003', setName: 'Test Alpha'}, src: url}, meta: '#003 · Test Alpha', names: 'Test Charmander'});

			document.body.append(node);

			for (let i = 0; i < 100 && !node.querySelector('.badge-standin') && !node.querySelector('.card-back'); i++) {
				await new Promise((resolve) => setTimeout(resolve, 100));
			}

			const flag = node.querySelector('.badge-standin');

			return {flag: flag ? flag.getAttribute('aria-label') : null, lines: [...node.querySelectorAll('.tile-meta')].map((line) => line.textContent), overlay: Boolean(node.querySelector('.art-note'))};
		}, pt('003'));

		assert.deepEqual(tile, {flag: 'English image', lines: ['#003 · Test Alpha'], overlay: false}, 'a tile marks it with a small flag on the art, with no caption line');

		// A French image never seen: the English one kept for the Portuguese
		// card of the same number stands in.
		const french = IMAGE.replace('{lang}', 'fr').replace('/004/', '/001/');

		assert.deepEqual(await art(page, french), {back: false, fallback: 'en', note: 'English image', shown: english(french)});

		// A Portuguese image never seen and no English one: the card back.
		assert.deepEqual(await art(page, pt('009')), {back: true, fallback: 'en', note: null, shown: null});
		await page.locator('body > .tile').last().screenshot({path: `${SHOTS}/my-cards-english-stand-in-tile.png`});
		// The art on its own at a tile's width, clear of the tab bar.
		await page.locator('body > .art:has(.badge-standin)').last().evaluate((node) => {
			node.style.cssText = 'left: 16px; position: fixed; top: 80px; width: 110px; z-index: 10;';
		});
		await page.locator('body > .art:has(.badge-standin)').last().screenshot({path: `${SHOTS}/my-cards-english-stand-in-art.png`});

		// Online again, and TCGdex has fixed the header: new images go cors
		// at once.
		net.offline = false;
		await context.setOffline(false);
		net.doubled = false;
		modes.length = 0;
		await page.evaluate(async (urls) => {
			for (const url of urls) {
				await fetch(url, {mode: 'no-cors'});
			}
		}, ['010', '011', '012'].map(pt));
		assert.deepEqual(modes, ['pt/010 cors', 'pt/011 cors', 'pt/012 cors']);

		// An opaque image is tried again in cors mode once its folder's
		// hourly try is due (here an hour has passed, as the saved memory
		// says), skipping the HTTP cache; it works, so the folder's other
		// opaque images are each tried once when next shown, and all move to
		// the cache that counts their true size.
		await page.evaluate(async () => {
			const cache = await caches.open('card-tracker-image-folders');
			const key = new URL('/pokemon-card-tracker/image-folders.json', location.origin).href;
			const saved = await (await cache.match(key)).json();

			saved.folders['assets.tcgdex.net/pt'].probedAt -= 60 * 60 * 1000;
			await cache.put(key, new Response(JSON.stringify(saved), {headers: {'Content-Type': 'application/json'}}));
		});
		await restartWorker();
		modes.length = 0;

		for (const number of ['001', '002']) {
			assert.equal((await art(page, pt(number))).shown, pt(number));
			await untilInPage(page, `pt/${number} moved out of the opaque cache`, async (url) => {
				const opaque = await (await caches.open('card-tracker-images-opaque')).match(url);
				const real = await (await caches.open('card-tracker-images')).match(url);

				return !opaque && Boolean(real) && real.type === 'cors';
			}, {...TIMEOUT, arg: pt(number)});
		}

		assert.deepEqual(modes, ['pt/001 cors', 'pt/002 cors'], 'one cors request each, nothing else');
		assert.equal((await folders()).folders['assets.tcgdex.net/fr'], undefined, 'a request that failed offline taught the French folder nothing');
		assert.ok(!Object.keys((await folders()).images).some((url) => url.includes('/fr/')));
		assert.deepEqual(errors, []);
		await context.close();
	});

	test('online, the English image stands in for a Portuguese one that fails', async () => {
		const {context, errors, page} = await phone();

		await context.route('https://assets.tcgdex.net/**', (route) => (route.request().url().includes('/en/')
			? route.fulfill({body: PNG, contentType: 'image/webp', status: 200})
			: route.fulfill({status: 404})));
		await page.goto(`${server.origin}${BASE}check`);
		assert.deepEqual(await art(page, IMAGE.replace('{lang}', 'pt')), {back: false, fallback: 'en', note: 'English image', shown: IMAGE.replace('{lang}', 'en')});
		assert.deepEqual(errors, []);
		await context.close();
	});
});

// My Cards draws its first screen from that screen's saved records, and
// reads every other record after the paint (js/cards-view.js load,
// readRest). tests/hold-records.mjs holds those reads, so the tests act in
// the window before they are in.
describe('while the saved records are still being read', () => {
	const DAY = () => {
		const date = new Date();
		const pad = (n) => String(n).padStart(2, '0');

		return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
	};
	// Every international card's full record, saved today, so the
	// background pass reads nothing and keeps the day's value at its end.
	const freshRecords = (cards = CARDS) => Object.fromEntries(cards
		.filter((card) => card.catalog === 'international')
		.map((card) => [`card:en:${card.id}`, {at: Date.now(), data: fullRecord(card)}]));
	const today = (page) => page.evaluate(async (day) => {
		const list = await (await import('/pokemon-card-tracker/js/value-history.js')).readValueHistory('local');

		return list.find((item) => item.date === day) || null;
	}, DAY());
	// Copies with a price: every international card with a US market price,
	// and the Liga-priced Pikachu; not Test Ball or the Asian prints.
	const PRICED = 7;

	async function heldPhone(hold = true) {
		const device = await phone();

		await holdRecords(device.context, hold);

		return device;
	}

	test('Value tapped before the records are in waits for them, and keeps no value from part of them', async () => {
		const {context, errors, page} = await heldPhone();

		await seed(page, server.origin, {records: freshRecords()});
		await page.locator('#cards-value').waitFor(TIMEOUT);
		assert.equal(await page.locator('.card-grid .tile').count(), 0, 'the first screen\'s records are still being read');

		await page.click('#cards-value');
		await page.waitForTimeout(1500);
		assert.equal(await today(page), null, 'no value kept from part of the records');
		assert.equal(await page.locator('.value-sheet[open]').count(), 0, 'the sheet waits for every price');

		await releaseRecords(page);
		await page.locator('.value-sheet[open]').waitFor(TIMEOUT);

		const kept = await untilInPage(page, 'today\'s value', async (day) => {
			const list = await (await import('/pokemon-card-tracker/js/value-history.js')).readValueHistory('local');

			return list.find((item) => item.date === day) || null;
		}, {...TIMEOUT, arg: DAY()});

		assert.equal(kept.priced, PRICED, 'every priced copy counted');
		assert.equal(kept.copies, COPIES.length);
		assert.deepEqual(errors, []);
		await context.close();
	});

	test('a background pass that ends while My Cards reads its records again keeps no value from part of them', async () => {
		const {context, errors, page} = await heldPhone(false);
		const stale = {at: Date.now() - 8 * DAY_MS, data: fullRecord(CARDS.find((card) => card.id === 'tsa1-006'))};
		let arrived;
		let release;
		const asked = new Promise((done) => {
			arrived = done;
		});
		const answer = new Promise((done) => {
			release = done;
		});

		// Charizard ex's price is a week old, so the pass reads it again, and
		// its answer waits until My Cards has started reading again.
		await context.route(/\/v2\/en\/cards\/tsa1-006$/, async (route) => {
			arrived();
			await answer;
			await route.fallback();
		});
		await seed(page, server.origin, {records: {...freshRecords(), 'card:en:tsa1-006': stale}});
		await page.locator('.card-grid .tile').first().waitFor(TIMEOUT);
		await asked;

		// Every copy taken out and put back: My Cards loads again, and its
		// reads of the saved records, past this visit's kept ones, are held.
		await page.evaluate(async (keys) => {
			new BroadcastChannel('card-tracker-catalog-records').postMessage({keys});
			window.__holdRecords = true;

			const collection = await import('/pokemon-card-tracker/js/collection.js');
			const ids = (await collection.listCards()).map((entry) => entry.id);

			await collection.deleteCards(ids);

			for (const id of ids) {
				await collection.restoreCard(id);
			}
		}, CARDS.map((card) => `card:en:${card.id}`));
		release();
		await page.waitForTimeout(2000);
		assert.equal(await today(page), null, 'the pass keeps no value from part of the records');

		await releaseRecords(page);

		const kept = await untilInPage(page, 'today\'s value', async (day) => {
			const list = await (await import('/pokemon-card-tracker/js/value-history.js')).readValueHistory('local');

			return list.find((item) => item.date === day && item.priced === 7) || null;
		}, {...TIMEOUT, arg: DAY()});

		assert.equal(kept.copies, COPIES.length);
		assert.deepEqual(errors, []);
		await context.close();
	});

	test('a price sort chosen before the records are in sorts by every price once they are', async () => {
		const {context, errors, page} = await heldPhone();
		// The details already in the index and no Asian print, so nothing
		// builds the tiles again after the records are in: the prices worked
		// out while they were read are the ones the sort uses.
		const index = Object.fromEntries(Object.entries(indexRecords()).map(([key, record]) => {
			const card = CARDS.find((item) => `${item.catalog}|${item.id}` === key);

			return [key, {...record, category: card.category, dex_ids: card.dexId || [], illustrator: card.illustrator || null, rarity: card.rarity, types: card.types || []}];
		}));

		await seed(page, server.origin, {copies: COPIES.filter((copy) => copy.catalog === 'international'), index, records: freshRecords()});
		await page.locator('#cards-sort').waitFor(TIMEOUT);
		assert.equal(await page.locator('.card-grid .tile').count(), 0, 'the first screen\'s records are still being read');
		await page.selectOption('#cards-sort', 'price');
		await releaseRecords(page);

		const first = await untilInPage(page, 'the dearest cards first', () => {
			const shown = [...document.querySelectorAll('.card-grid .tile .tile-name')].map((name) => name.textContent).slice(0, 3);

			return shown.join(',') === 'Charizard ex,Pikachu,Sprigatito' ? shown : null;
		}, {timeout: 8000}).catch((err) => err.message);

		assert.deepEqual(first, ['Charizard ex', 'Pikachu', 'Sprigatito'], 'R$ 150, Liga R$ 80, R$ 10 first');
		assert.deepEqual(errors, []);
		await context.close();
	});

	test('Value says it is reading prices while it waits, and two taps open one sheet', async () => {
		const {context, errors, page} = await heldPhone();

		await seed(page, server.origin, {records: freshRecords()});
		await page.locator('#cards-value').waitFor(TIMEOUT);
		await page.click('#cards-value');
		await page.click('#cards-value');
		assert.equal(await page.locator('#cards-value').textContent(), 'Reading prices…');
		assert.equal(await page.locator('#cards-value').getAttribute('aria-busy'), 'true');

		await releaseRecords(page);
		await page.locator('.value-sheet[open]').waitFor(TIMEOUT);
		await page.waitForTimeout(1000);
		assert.equal(await page.locator('.value-sheet').count(), 1, 'one sheet');
		assert.equal(await page.locator('#cards-value').textContent(), 'Value');
		assert.equal(await page.locator('#cards-value').getAttribute('aria-busy'), null);
		assert.deepEqual(errors, []);
		await context.close();
	});

	test('a record another tab wrote without telling is read again when the page comes back into view', async () => {
		const {context, errors, page} = await phone();

		await page.goto(`${server.origin}${BASE}check`);

		const names = await page.evaluate(async () => {
			// As an older app's tab writes, with no BroadcastChannel message.
			const write = (name) => new Promise((resolve, reject) => {
				const open = indexedDB.open('card-tracker-catalog', 1);

				open.onupgradeneeded = () => open.result.createObjectStore('responses');
				open.onsuccess = () => {
					const tx = open.result.transaction('responses', 'readwrite');

					tx.objectStore('responses').put({at: Date.now(), data: {id: 'tsa1-001', name}}, 'card:en:tsa1-001');
					tx.oncomplete = () => {
						open.result.close();
						resolve();
					};
					tx.onerror = () => reject(tx.error);
				};
				open.onerror = () => reject(open.error);
			});
			const {savedCardRecords} = await import('/pokemon-card-tracker/js/catalog.js');
			const read = async () => (await savedCardRecords([{card_id: 'tsa1-001', catalog: 'international', language: 'en'}])).get('international|tsa1-001').name;
			const out = [];

			await write('Before');
			out.push(await read());
			await write('After');
			out.push(await read());
			document.dispatchEvent(new Event('visibilitychange'));
			out.push(await read());

			return out;
		});

		assert.deepEqual(names, ['Before', 'Before', 'After'], 'kept for the visit, read again once back in view');
		assert.deepEqual(errors, []);
		await context.close();
	});

	test('a collection that is not the signed-in person\'s keeps no value under their name', async () => {
		const {context, errors, page} = await heldPhone(false);

		await seed(page, server.origin, {records: freshRecords()});

		const first = await untilInPage(page, 'today\'s value', async (day) => {
			const list = await (await import('/pokemon-card-tracker/js/value-history.js')).readValueHistory('local');

			return list.find((item) => item.date === day) || null;
		}, {...TIMEOUT, arg: DAY()});

		assert.equal(first.copies, COPIES.length);

		// The phone's collection now belongs to an account, as when another
		// tab switches accounts while this one is still signed out (or
		// signed in as someone else): a copy added to it is not this
		// person's value.
		await page.evaluate(async () => {
			const collection = await import('/pokemon-card-tracker/js/collection.js');

			await collection.useAccount('another-account');
			await collection.addCard({card_id: 'tsa1-001', catalog: 'international', language: 'en', language_source: 'manual'});
		});
		await page.waitForFunction((n) => (document.getElementById('cards-summary') || {}).textContent.startsWith(`${n} copies`), COPIES.length + 1, TIMEOUT);
		await page.waitForTimeout(3000);
		assert.equal((await today(page)).copies, COPIES.length, 'the value kept is still the signed-out collection\'s');
		assert.deepEqual(errors, []);
		await context.close();
	});
});

