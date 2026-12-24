// Browser tests for copies by hand on card detail (js/copy-sheet.js placed
// by js/catalog-views.js): the edit sheet (language, finish, condition,
// notes), Remove copy with Undo and the binder it leaves, Add a copy, Add to
// wishlist, the order of card detail at 360 x 740 and 390 x 844, a card
// that opens while TCGdex answers 500, finish names on Portuguese records,
// no Ver na Liga for a Korean copy on a Japanese record, and family view
// keeping all of it read only. Headless Chromium against
// tests/pages-server.mjs, signed out.
//
// Every outside service is faked: TCGdex answers with the records saved in
// tests/prices-fixtures and a few invented ones, frankfurter.dev with a
// fixed rate, PokeAPI with tests/fake-pokeapi.mjs. Supabase must never be
// contacted, and ligapokemon.com.br is never requested.
//
// Until index.html links css/copies.css, the page is served with the link
// added, so the test sees the layout the app will have.
//
// Run: PLAYWRIGHT=/path/to/node_modules/playwright node --test tests/copies-browser.test.mjs
// Screenshots: /tmp/copies-*.png

import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {after, before, describe, test} from 'node:test';

import {fakePokeApi} from './fake-pokeapi.mjs';
import {startPagesServer} from './pages-server.mjs';

const require = createRequire(import.meta.url);
const {chromium} = require(process.env.PLAYWRIGHT || 'playwright');

const BASE = '/pokemon-card-tracker/';
const PHONE = {height: 740, width: 360};
const RATE = [{base: 'USD', date: '2026-10-01', quote: 'BRL', rate: 5.1877}];
const EURO_RATE = [{base: 'EUR', date: '2026-10-01', quote: 'BRL', rate: 5.8814}];
const STYLESHEET = `<link rel="stylesheet" href="${BASE}css/copies.css">`;

const fixture = async (name) => JSON.parse(await readFile(new URL(`./prices-fixtures/${name}.json`, import.meta.url), 'utf8'));

// Invented records. A Portuguese record whose variants TCGdex labels in
// Portuguese, as it does for sv03.5-001 (checked 2026-10-02).
const SET = {cardCount: {official: 147, total: 170}, id: 'tst1', name: 'Test set tst1'};
const LABELED = {
	id: 'tst1-007',
	localId: '007',
	name: 'Carta de teste',
	set: {...SET, name: 'Conjunto de teste'},
	variants_detailed: [
		{size: 'Padrão', type: 'Normal', variantId: 'v-normal'},
		{size: 'Padrão', type: 'Reverse', variantId: 'v-reverse'},
		{size: 'Padrão', stamp: ['Logo da coleção'], type: 'Normal', variantId: 'v-logo'},
		{foil: 'Poké Bola', size: 'Padrão', type: 'Reverse', variantId: 'v-ball'},
		{foil: 'Cosmos', size: 'Jumbo', type: 'Holo', variantId: 'v-jumbo'},
	],
};
const JAPANESE = {category: 'Pokemon', dexId: [6], id: 'tst1-020', localId: '020', name: 'リザードンGX', set: {...SET, name: 'テストセット'}, variants_detailed: []};

let server;
let browser;
let pt;
let en;

before(async () => {
	server = await startPagesServer();
	browser = await chromium.launch();
	[pt, en] = await Promise.all([fixture('pt-sv08.5-001'), fixture('en-sv08.5-001')]);
});

after(async () => {
	await browser.close();
	await server.close();
});

const url = (path = '') => `${server.origin}${BASE}${path}`;

// tcgdex.status, when set, answers every TCGdex request with it.
// records adds TCGdex records, by path, to the ones every test has.
async function phone({records: extra = {}, viewport = PHONE} = {}) {
	const context = await browser.newContext({serviceWorkers: 'block', viewport});
	const seen = {liga: [], supabase: []};
	const tcgdex = {status: null};
	const records = {
		'en/cards/sv08.5-001': en,
		'ja/cards/tst1-020': JAPANESE,
		'pt/cards/sv08.5-001': pt,
		'pt/cards/tst1-007': LABELED,
		...extra,
	};

	await context.route(/fonts\.(googleapis|gstatic)\.com/, (route) => route.abort());
	await context.route(/ligapokemon\.com\.br/, (route) => {
		seen.liga.push(route.request().url());

		return route.abort('blockedbyclient');
	});
	await context.route('https://*.supabase.co/**', (route) => {
		seen.supabase.push(route.request().url());

		return route.abort('blockedbyclient');
	});
	await context.route('https://api.frankfurter.dev/**', (route) => route.fulfill({
		body: JSON.stringify(/base=EUR/.test(route.request().url()) ? EURO_RATE : RATE),
		contentType: 'application/json',
		headers: {'Access-Control-Allow-Origin': '*'},
		status: 200,
	}));
	await context.route('https://api.tcgdex.net/**', (route) => {
		if (tcgdex.status) {
			return route.fulfill({body: '{"error":"down"}', contentType: 'application/json', headers: {'Access-Control-Allow-Origin': '*'}, status: tcgdex.status});
		}

		const record = records[new URL(route.request().url()).pathname.replace(/^\/v2\//, '')];

		return route.fulfill(record
			? {body: JSON.stringify(record), contentType: 'application/json', status: 200}
			: {body: '{}', contentType: 'application/json', status: 404});
	});
	await context.route('https://assets.tcgdex.net/**', (route) => route.fulfill({status: 404}));
	// The app page, with css/copies.css linked if index.html does not yet.
	await context.route((target) => target.pathname === BASE, async (route) => {
		const response = await route.fetch();
		const body = await response.text();

		return route.fulfill({
			body: body.includes('css/copies.css') ? body : body.replace('</head>', `\t${STYLESHEET}\n</head>`),
			contentType: 'text/html; charset=utf-8',
			status: response.status(),
		});
	});
	await fakePokeApi(context, {english: {39: 'Jigglypuff', 428: 'Lopunny'}});

	const page = await context.newPage();
	const errors = [];

	page.on('pageerror', (err) => errors.push(err));

	const done = async () => {
		assert.deepEqual(errors.map(String), []);
		assert.deepEqual(await page.locator('#errors .error').allTextContents(), []);
		assert.deepEqual(seen.liga, [], 'Liga Pokémon is never requested');
		assert.deepEqual(seen.supabase, [], 'Supabase is never contacted');
		await context.close();
	};

	await page.goto(url('cards'));
	await page.waitForSelector('#cards-empty');

	return {context, done, page, tcgdex};
}

// The card page's facts: words broken across two lines in a value, whether
// Number and Rarity share a line, and each value's number of lines.
const factsLayout = (page) => page.evaluate(() => {
	const facts = [...document.querySelectorAll('.card-detail .facts .fact')];
	const fact = (label) => facts.find((item) => item.querySelector('dt').textContent === label);
	const split = [];
	const lines = {};

	for (const item of facts) {
		const dd = item.querySelector('dd');
		const walker = document.createTreeWalker(dd, NodeFilter.SHOW_TEXT);

		for (let node = walker.nextNode(); node; node = walker.nextNode()) {
			for (const match of node.textContent.matchAll(/\S+/g)) {
				const range = document.createRange();

				range.setStart(node, match.index);
				range.setEnd(node, match.index + match[0].length);

				if (new Set([...range.getClientRects()].filter((rect) => rect.width > 0).map((rect) => Math.round(rect.top))).size > 1) {
					split.push(match[0]);
				}
			}
		}

		const range = document.createRange();

		range.selectNodeContents(dd);
		lines[item.querySelector('dt').textContent] = new Set([...range.getClientRects()].filter((rect) => rect.width > 0).map((rect) => Math.round(rect.top))).size;
	}

	return {lines, sideBySide: Math.abs(fact('Number').getBoundingClientRect().top - fact('Rarity').getBoundingClientRect().top) < 1, split};
});

// Every element's text made factor times larger: computed font sizes and px
// line heights, all read before any is set, so none compounds.
const scaleText = (page, factor) => page.evaluate((by) => {
	const read = [document.documentElement, ...document.querySelectorAll('body, body *')].map((el) => {
		const style = getComputedStyle(el);

		return [el, parseFloat(style.fontSize), style.lineHeight.endsWith('px') ? parseFloat(style.lineHeight) : null];
	});

	for (const [el, size, line] of read) {
		el.style.setProperty('font-size', `${size * by}px`, 'important');

		if (line !== null) {
			el.style.setProperty('line-height', `${line * by}px`, 'important');
		}
	}
}, factor);

const addCard = (page, fields) => page.evaluate(async (card) => (await import('/pokemon-card-tracker/js/collection.js')).addCard(card), fields);

const entries = (page) => page.evaluate(async () => (await import('/pokemon-card-tracker/js/collection.js')).loadDocument().then((doc) => doc.cards));

const variantOf = (record, type, foil = undefined) => record.variants_detailed.find((variant) => variant.type === type && variant.foil === foil).variantId;

// The edit sheet's Condition and Language are one tap each.
const pick = (page, name, value) => page.check(`input[name="${name}"][value="${value}"]`);
const picked = (page, name) => page.locator(`input[name="${name}"]:checked`).getAttribute('value');
const offered = (page, name) => page.locator(`input[name="${name}"]`).evaluateAll((inputs) => inputs.map((input) => input.getAttribute('aria-label')));

const rowTexts = (page) => page.locator('.copies .copy-text').allTextContents();

// Each row's language (its flag's tooltip) and its stepper's count.
// The language each row's title names, in words.
const rowLanguages = (page) => page.locator('.copies li[data-language] .copy-title').evaluateAll((titles) => titles.map((title) => title.textContent.split(' · ')[0]));

const rowCounts = (page) => page.locator('.copies .step-count').evaluateAll((inputs) => inputs.map((input) => input.value));

// True when the element is wholly on screen and above the tab bar.
const onFirstScreen = (page, selector) => page.evaluate((target) => {
	const el = document.querySelector(target);
	const tabs = document.querySelector('.tabs');

	if (!el) {
		return false;
	}

	const rect = el.getBoundingClientRect();
	const floor = tabs ? tabs.getBoundingClientRect().top : window.innerHeight;

	return rect.height > 0 && rect.top >= 0 && rect.bottom <= floor;
}, selector);

// [language, notes] of every card record (js/card-info.js) with notes.
const cardNotes = (page) => page.evaluate(async () => {
	const {loadDocument} = await import('/pokemon-card-tracker/js/collection.js');

	return ((await loadDocument()).card_info || []).filter((record) => record.notes).map((record) => [record.language, record.notes]);
});

describe('copies on card detail', () => {
	test('a copy\'s language, finish, condition, and notes are edited in its sheet', async () => {
		const {done, page} = await phone();

		await addCard(page, {card_id: pt.id, catalog: 'international', language: 'pt', language_source: 'scan', variant_id: variantOf(pt, 'Normal')});
		await page.goto(url(`cards/pt/${pt.id}`));
		await page.waitForSelector('.copies .copy-row');
		assert.deepEqual(await rowTexts(page), ['Normal']);
		assert.deepEqual(await rowLanguages(page), ['Portuguese']);
		assert.equal(await page.locator('.copies .copy-title').textContent(), 'Portuguese', 'titled with its language');
		assert.equal(await page.locator('.copies .copy-chip').count(), 0, 'no Set finish once a finish is set');
		assert.equal(await page.locator('.copies-head h3').textContent(), 'Your copies (1)');

		// The buttons under the copies: two equal columns (design review 2,
		// 2026-11-20).
		await page.waitForSelector('.copies-collect-row #card-share');

		const grid = await page.locator('.copies-collect-row > *').evaluateAll((nodes) => nodes.map((node) => {
			const rect = node.getBoundingClientRect();

			return {id: node.id, left: Math.round(rect.left), top: Math.round(rect.top), width: Math.round(rect.width)};
		}));

		assert.deepEqual(grid.map((cell) => cell.id), ['copies-collect', 'copies-binder', 'card-move', 'card-share']);
		assert.ok(grid[0].top === grid[1].top && grid[2].top === grid[3].top && grid[2].top > grid[0].top, `two rows: ${JSON.stringify(grid)}`);
		assert.ok(grid.every((cell) => Math.abs(cell.width - grid[0].width) <= 1) && grid[0].left === grid[2].left, `equal columns: ${JSON.stringify(grid)}`);

		await page.click('.copies .copy-row');
		await page.waitForSelector('#copy-sheet[open]');
		assert.equal(await page.locator('#copy-sheet-title').textContent(), 'Edit copy');
		assert.equal(await picked(page, 'copy-language'), 'pt');
		// Every language: one of another card's moves the copy there.
		assert.deepEqual(await offered(page, 'copy-language'), ['Portuguese', 'English', 'Japanese', 'Korean', 'Chinese (Simplified)', 'Chinese (Traditional)', 'French', 'German', 'Italian', 'Spanish']);
		assert.equal(await page.locator('#copy-condition-title').textContent(), 'Condition: Not set');
		// Finish names as on English pages: no "Padrão", no Portuguese foils.
		// The card lists no plain holo, so Holo is offered as not listed
		// (Eric, 2026-11-18).
		assert.deepEqual(await page.locator('#copy-finish option').allTextContents(), ['No finish set', 'Normal', 'Reverse holo', 'Reverse holo, Poké Ball pattern', 'Reverse holo, Master Ball pattern', 'Holo (not in the catalog)']);
		assert.equal(await page.locator('#copy-remove').textContent(), 'Remove copy');
		assert.ok(await page.locator('#copy-leaves').isHidden(), 'no binder to leave');
		await page.screenshot({path: '/tmp/copies-edit-sheet.png'});

		await pick(page, 'copy-language', 'en');
		await page.selectOption('#copy-finish', variantOf(pt, 'Reverse', 'Poké Bola'));
		await pick(page, 'copy-condition', 'Lightly Played');
		await page.fill('#copy-notes', 'From the league night');
		await page.click('#copy-save');
		await page.waitForSelector('#copy-sheet', {state: 'hidden'});
		await page.waitForSelector('.copies li[data-language="en"]');
		assert.deepEqual(await rowTexts(page), ['Reverse holo, Poké Ball pattern · Lightly Played']);
		assert.equal(await page.locator('.copies .copy-note').textContent(), 'From the league night');

		const [entry] = await entries(page);

		assert.equal(entry.language, 'en');
		assert.equal(entry.language_source, 'manual');
		assert.equal(entry.variant_id, variantOf(pt, 'Reverse', 'Poké Bola'));
		assert.equal(entry.condition, 'Lightly Played');
		// Notes belong to the card in the copy's language (js/card-info.js).
		assert.equal(entry.notes, undefined);
		assert.deepEqual(await cardNotes(page), [['en', 'From the league night']]);
		assert.equal(entry.fallback, undefined, 'an English copy on an international record is no fallback');

		// Opening and saving with nothing changed writes nothing.
		const stamp = entry.updated_at;

		await page.click('.copies .copy-row');
		await page.click('#copy-save');
		await page.waitForSelector('#copy-sheet', {state: 'hidden'});
		assert.equal((await entries(page))[0].updated_at, stamp);
		await done();
	});

	test('closing the edit sheet saves what changed, with Undo; Remove saves nothing', async () => {
		const {done, page} = await phone();
		const normal = variantOf(pt, 'Normal');
		const reverse = variantOf(pt, 'Reverse');

		await addCard(page, {card_id: pt.id, catalog: 'international', language: 'pt', language_source: 'scan', variant_id: normal});
		await page.goto(url(`cards/pt/${pt.id}`));
		await page.waitForSelector('.copies .copy-row');

		// Close with nothing changed writes nothing and says nothing.
		const stamp = (await entries(page))[0].updated_at;

		await page.click('.copies .copy-row');
		await page.waitForSelector('#copy-sheet[open]');
		await page.click('#copy-sheet-close');
		await page.waitForSelector('#copy-sheet', {state: 'hidden'});
		assert.equal((await entries(page))[0].updated_at, stamp);
		assert.equal(await page.locator('.toast', {hasText: 'saved'}).count(), 0);

		// The finish changed, then Close rather than Save: it is kept.
		await page.click('.copies .copy-row');
		await page.waitForSelector('#copy-sheet[open]');
		await page.selectOption('#copy-finish', reverse);
		await page.click('#copy-sheet-close');
		await page.waitForSelector('#copy-sheet', {state: 'hidden'});
		await page.waitForSelector('.copies .copy-text:has-text("Reverse holo")');
		assert.equal((await entries(page))[0].variant_id, reverse);

		// Undo on the toast puts it back.
		const toast = page.locator('.toast', {hasText: 'Copy saved.'});

		await toast.locator('button', {hasText: 'Undo'}).click();
		await page.waitForSelector('.copies .copy-text:text-is("Normal")');
		assert.equal((await entries(page))[0].variant_id, normal);

		// Escape saves too.
		await page.click('.copies .copy-row');
		await page.waitForSelector('#copy-sheet[open]');
		await pick(page, 'copy-condition', 'Near Mint');
		await page.keyboard.press('Escape');
		await page.waitForSelector('#copy-sheet', {state: 'hidden'});
		await page.waitForSelector('.copies .copy-text:has-text("Near Mint")');
		assert.equal((await entries(page))[0].condition, 'Near Mint');

		// A field changed and then Remove: the copy goes as it was, and Undo
		// brings it back unedited.
		await page.click('.copies .copy-row');
		await page.waitForSelector('#copy-sheet[open]');
		await page.selectOption('#copy-finish', reverse);
		await page.click('#copy-remove');
		await page.waitForSelector('#copy-sheet', {state: 'hidden'});
		await page.locator('.toast', {hasText: 'copy removed'}).locator('button', {hasText: 'Undo'}).click();
		await page.waitForSelector('.copies .copy-row');
		assert.equal((await entries(page))[0].variant_id, normal);
		await done();
	});

	test('the notes box follows the language picked, and never writes one language\'s notes over another\'s', async () => {
		const {done, page} = await phone();

		await addCard(page, {card_id: pt.id, catalog: 'international', language: 'pt', language_source: 'scan', variant_id: variantOf(pt, 'Normal')});
		await page.evaluate(async (cardId) => {
			const {setCardNotes} = await import('/pokemon-card-tracker/js/collection.js');

			await setCardNotes({card_id: cardId, catalog: 'international', language: 'pt'}, 'Portuguese note');
			await setCardNotes({card_id: cardId, catalog: 'international', language: 'en'}, 'English note');
		}, pt.id);
		await page.goto(url(`cards/pt/${pt.id}`));
		await page.waitForSelector('.copies .copy-row');

		// Moving the copy to English with the notes untouched: the box shows
		// the English notes, and saving leaves both as they were.
		await page.click('.copies .copy-row');
		await page.waitForSelector('#copy-sheet[open]');
		assert.equal(await page.locator('#copy-notes').inputValue(), 'Portuguese note');
		await pick(page, 'copy-language', 'en');
		assert.equal(await page.locator('#copy-notes').inputValue(), 'English note');
		await page.click('#copy-save');
		await page.waitForSelector('#copy-sheet', {state: 'hidden'});
		assert.equal((await entries(page))[0].language, 'en');
		assert.deepEqual((await cardNotes(page)).sort(), [['en', 'English note'], ['pt', 'Portuguese note']]);

		// Notes edited first, then another language picked: the edit goes to
		// the language the notes came from.
		await page.click('.copies .copy-row');
		await page.waitForSelector('#copy-sheet[open]');
		await page.fill('#copy-notes', 'English note, edited');
		await pick(page, 'copy-language', 'pt');
		assert.equal(await page.locator('#copy-notes').inputValue(), 'English note, edited');
		await page.click('#copy-save');
		await page.waitForSelector('#copy-sheet', {state: 'hidden'});
		assert.deepEqual((await cardNotes(page)).sort(), [['en', 'English note, edited'], ['pt', 'Portuguese note']]);
		await done();
	});

	test('Remove copy says which binder it leaves, and Undo restores the same copy', async () => {
		const {done, page} = await phone();
		const kept = await addCard(page, {card_id: pt.id, catalog: 'international', language: 'pt', language_source: 'scan', variant_id: variantOf(pt, 'Normal')});
		const gone = await addCard(page, {card_id: pt.id, catalog: 'international', language: 'pt', language_source: 'scan', variant_id: variantOf(pt, 'Reverse')});

		await page.evaluate(async (entryId) => {
			const binders = await import('/pokemon-card-tracker/js/binders.js');
			const binder = await binders.createBinder({cols: 3, name: 'Vitrine', page_count: 4, rows: 3});

			await binders.placeCard(binder.id, 3, 5, entryId);
		}, gone.id);
		await page.goto(url(`cards/pt/${pt.id}`));
		await page.waitForSelector('.copies .copy-place');
		// Short in the row's title, in words for a screen reader after the
		// words it shows.
		assert.equal(await page.locator('.copies .copy-place').textContent(), 'Vitrine p3 #5');
		assert.match(await page.locator('.copies li:has(.copy-place) .copy-title').textContent(), /^Portuguese · Vitrine p3 #5$/);
		assert.match(await page.getAttribute('.copies li:has(.copy-place) .copy-row', 'aria-label'), /^Portuguese · Vitrine p3 #5, .*\bVitrine, page 3, pocket 5\. Edit$/);

		await page.click('.copies li:has(.copy-place) .copy-row');
		await page.waitForSelector('#copy-sheet[open]');
		assert.equal(await page.locator('#copy-leaves').textContent(), 'It leaves Vitrine, page 3 when removed.');
		await page.click('#copy-remove');
		await page.waitForSelector('#copy-sheet', {state: 'hidden'});

		// Written at once: the copy is a tombstone while Undo is on offer.
		await page.waitForFunction(() => document.querySelectorAll('.copies .copy-row').length === 1);
		assert.equal(await page.locator('.copies-head h3').textContent(), 'Your copies (1)');

		const toast = page.locator('.toast', {hasText: 'copy removed'});

		assert.equal(await toast.locator('.toast-text').textContent(), 'Portuguese copy removed. It leaves Vitrine, page 3.');

		let after = await entries(page);

		assert.ok(after.find((entry) => entry.id === gone.id).deleted_at, 'the removed copy is deleted');
		assert.equal(after.find((entry) => entry.id === kept.id).deleted_at, null);
		await page.screenshot({path: '/tmp/copies-removed-toast.png'});

		// Undo brings the same entry back, in its pocket, past the tombstone.
		await toast.locator('button', {hasText: 'Undo'}).click();
		await page.waitForFunction(() => document.querySelectorAll('.copies .copy-row').length === 2);
		assert.equal(await page.locator('.copies .copy-place').textContent(), 'Vitrine p3 #5', 'back in its pocket');
		after = await entries(page);

		const restored = after.find((entry) => entry.id === gone.id);

		assert.equal(restored.deleted_at, null);
		assert.ok(restored.restored_at, 'restored on purpose, so the merge keeps it');
		assert.equal(after.length, 2, 'no new entry');

		// The last copies: the card is no longer in your cards, and Add stays.
		await page.click('.copies li:has(.copy-place) .copy-row');
		await page.click('#copy-remove');
		await page.waitForFunction(() => document.querySelectorAll('.copies .copy-row').length === 1);
		assert.deepEqual(await rowTexts(page), ['Normal']);
		await page.click('.copies .copy-row');
		await page.click('#copy-remove');
		await page.waitForSelector('.copies-head h3:has-text("Not in your cards")');
		assert.ok((await entries(page)).every((entry) => entry.deleted_at));
		assert.equal(await page.locator('#copy-add').count(), 1);
		await done();
	});

	test('a row of alike copies edits or removes one of them, or all', async () => {
		const {done, page} = await phone();

		for (let i = 0; i < 3; i++) {
			await addCard(page, {card_id: pt.id, catalog: 'international', language: 'pt', language_source: 'scan', variant_id: variantOf(pt, 'Normal')});
		}

		await page.goto(url(`cards/pt/${pt.id}`));
		await page.waitForSelector('.copies .copy-row');
		assert.deepEqual(await rowTexts(page), ['Normal']);
		assert.deepEqual(await rowCounts(page), ['3']);
		await page.click('.copies .copy-row');
		assert.equal(await page.locator('#copy-sheet-title').textContent(), 'Edit copies (3 alike)');
		await pick(page, 'copy-condition', 'Near Mint');
		await page.click('#copy-save');
		await page.waitForSelector('.copies .copy-text:has-text("Near Mint")');
		assert.deepEqual(await rowTexts(page), ['Normal', 'Normal · Near Mint']);
		assert.deepEqual(await rowCounts(page), ['2', '1']);

		await page.click('.copies li:first-child .copy-row');
		await pick(page, 'copy-which', 'all');
		assert.equal(await page.locator('#copy-remove').textContent(), 'Remove 2 copies');
		await page.click('#copy-remove');
		await page.waitForFunction(() => document.querySelectorAll('.copies .copy-row').length === 1);
		assert.equal(await page.locator('.toast-text', {hasText: 'removed'}).textContent(), '2 copies removed.');
		assert.equal((await entries(page)).filter((entry) => !entry.deleted_at).length, 1);
		await done();
	});

	test('This copy in a row naming a pocket is the copy in that pocket, and Which copy says so (QA, 2026-11-20)', async () => {
		const {done, page} = await phone();
		const fields = {card_id: pt.id, catalog: 'international', language: 'pt', language_source: 'scan', variant_id: variantOf(pt, 'Normal')};
		const placed = await addCard(page, fields);
		// Added last, so the newest: the copy a minus takes, and the one
		// This copy changed before.
		const loose = await addCard(page, fields);

		await page.evaluate(async (entryId) => {
			const binders = await import('/pokemon-card-tracker/js/binders.js');
			const binder = await binders.createBinder({cols: 3, name: 'Kanto 151', page_count: 10, rows: 3});

			await binders.placeCard(binder.id, 9, 3, entryId);
		}, placed.id);
		await page.goto(url(`cards/pt/${pt.id}`));
		await page.waitForSelector('.copies .copy-place');
		assert.match(await page.locator('.copies .copy-title').textContent(), /^Portuguese · Kanto 151 p9 #3$/);
		assert.deepEqual(await rowCounts(page), ['2'], 'one row for both');

		await page.click('.copies .copy-row');
		await page.waitForSelector('#copy-sheet[open]');
		assert.equal(await page.locator('#copy-sheet-title').textContent(), 'Edit copies (2 alike)');
		assert.equal(await page.locator('#copy-which').getAttribute('aria-labelledby'), 'copy-which-title');
		assert.equal(await picked(page, 'copy-which'), placed.id, 'the copy in the pocket the row names');
		assert.deepEqual(await page.locator('#copy-which b').allTextContents(), ['Kanto 151, page 9, pocket 3', 'Not in a binder', 'All 2 copies']);
		assert.match(await page.locator('#copy-which small').first().textContent(), /^Added \d+ [A-Z][a-z]+$/);
		assert.equal(await page.locator('#copy-leaves').textContent(), 'It leaves Kanto 151, page 9 when removed.', 'Remove means the same copy');
		assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'fits at 360 px');
		await page.screenshot({path: '/tmp/copies-which-copy.png'});

		await page.selectOption('#copy-finish', variantOf(pt, 'Reverse'));
		await page.click('#copy-save');
		await page.waitForSelector('#copy-sheet', {state: 'hidden'});
		await page.waitForFunction(() => document.querySelectorAll('.copies .copy-row').length === 2);

		let after = await entries(page);

		assert.equal(after.find((entry) => entry.id === placed.id).variant_id, variantOf(pt, 'Reverse'), 'the copy in the pocket took the finish');
		assert.equal(after.find((entry) => entry.id === loose.id).variant_id, variantOf(pt, 'Normal'), 'the copy in no pocket is unchanged');

		// A row of one copy has nothing to choose. A Reverse copy in no
		// pocket joins the pocket's row, and Which copy picks it instead.
		await page.click('.copies li:not(:has(.copy-place)) .copy-row');
		await page.waitForSelector('#copy-sheet[open]');
		assert.equal(await page.locator('#copy-which').count(), 0, 'one copy: nothing to choose');
		await page.keyboard.press('Escape');
		await page.waitForSelector('#copy-sheet', {state: 'hidden'});
		await addCard(page, {...fields, variant_id: variantOf(pt, 'Reverse')});
		await page.goto(url(`cards/pt/${pt.id}`));
		await page.waitForSelector('.copies li:has(.copy-place) .copy-row');
		await page.click('.copies li:has(.copy-place) .copy-row');
		await page.waitForSelector('#copy-sheet[open]');
		await page.locator('#copy-which label', {hasText: 'Not in a binder'}).click();
		assert.equal(await page.locator('#copy-leaves').isHidden(), true, 'a copy in no pocket leaves none');
		await pick(page, 'copy-condition', 'Near Mint');
		await page.click('#copy-save');
		await page.waitForSelector('#copy-sheet', {state: 'hidden'});
		after = await entries(page);
		assert.equal(after.find((entry) => entry.id === placed.id).condition || null, null, 'the copy in the pocket is unchanged');
		assert.equal(after.filter((entry) => entry.condition === 'Near Mint').length, 1, 'one copy in no pocket changed');
		await done();
	});

	test('Add a copy on an unowned card: language, finish, condition, and how many', async () => {
		const {done, page} = await phone();

		await page.goto(url(`cards/pt/${pt.id}`));
		await page.waitForSelector('.copies-head h3:has-text("Not in your cards")');
		await page.click('#copy-add');
		await page.waitForSelector('#copy-sheet[open]');
		assert.equal(await page.locator('#copy-sheet-title').textContent(), 'Add a copy');
		assert.equal(await page.locator('#copy-language').inputValue(), 'pt', 'the language the card is viewed in');
		assert.equal(await page.locator('#copy-finish').inputValue(), variantOf(pt, 'Normal'), 'the plain print first');
		assert.equal(await page.locator('#copy-condition').inputValue(), 'Near Mint', 'Near Mint first (Eric, 2026-12-04)');
		await page.screenshot({path: '/tmp/copies-add-sheet.png'});

		await page.fill('#copy-count', '25');
		await page.click('#copy-add-save');
		assert.equal(await page.locator('#copy-error').textContent(), 'Choose from 1 to 20 copies.');
		assert.equal((await entries(page)).length, 0);

		await page.selectOption('#copy-finish', variantOf(pt, 'Reverse'));
		await page.selectOption('#copy-condition', 'Near Mint');
		await page.fill('#copy-count', '3');
		assert.equal(await page.locator('#copy-add-save').textContent(), 'Add 3 copies');
		await page.click('#copy-add-save');
		await page.waitForSelector('.copies-head h3:has-text("Your copies (3)")');
		assert.deepEqual(await rowTexts(page), ['Reverse holo · Near Mint']);
		assert.deepEqual(await rowCounts(page), ['3']);
		assert.equal(await page.locator('.toast-text', {hasText: 'Added'}).textContent(), 'Added 3 Portuguese copies.');

		const saved = await entries(page);

		assert.equal(saved.length, 3);

		for (const entry of saved) {
			assert.equal(entry.card_id, pt.id);
			assert.equal(entry.catalog, 'international');
			assert.equal(entry.language, 'pt');
			assert.equal(entry.language_source, 'manual');
			assert.equal(entry.variant_id, variantOf(pt, 'Reverse'));
			assert.equal(entry.condition, 'Near Mint');
		}

		// Owned, Add stays in the heading for one more.
		await page.click('#copy-add');
		await page.selectOption('#copy-language', 'en');
		await page.click('#copy-add-save');
		await page.waitForSelector('.copies-head h3:has-text("Your copies (4)")');

		// Undo on the toast takes back what was just added.
		await page.locator('.toast', {hasText: 'Added 1 English copy.'}).locator('button', {hasText: 'Undo'}).click();
		await page.waitForSelector('.copies-head h3:has-text("Your copies (3)")');
		await done();
	});

	test('Add a copy starts in Near Mint and Portuguese whatever language the card is viewed in; a Japanese record keeps Japanese (Eric, 2026-12-04)', async () => {
		const {done, page} = await phone();

		await page.goto(url(`cards/en/${en.id}`));
		await page.waitForSelector('#copy-add');
		await page.click('#copy-add');
		await page.waitForSelector('#copy-sheet[open]');
		assert.equal(await page.locator('#copy-language').inputValue(), 'pt');
		assert.equal(await page.locator('#copy-condition').inputValue(), 'Near Mint');
		await page.click('#copy-add-save');
		await page.waitForSelector('.copies-head h3:has-text("Your copies (1)")');

		const [entry] = await entries(page);

		assert.deepEqual([entry.language, entry.condition], ['pt', 'Near Mint']);

		await page.goto(url('cards/ja/tst1-020'));
		await page.waitForSelector('#copy-add');
		await page.click('#copy-add');
		await page.waitForSelector('#copy-sheet[open]');
		assert.equal(await page.locator('#copy-language').inputValue(), 'ja', 'no Portuguese print on a Japanese record');
		assert.equal(await page.locator('#copy-condition').inputValue(), 'Near Mint');
		await done();
	});

	test('Add to wishlist, and the state once the card is wished', async () => {
		const {done, page} = await phone();

		await page.goto(url(`cards/pt/${pt.id}`));
		await page.waitForSelector('#card-wish');
		assert.equal(await page.locator('#card-wish').textContent(), 'Add to wishlist');
		await page.click('#card-wish');
		await page.waitForSelector('#card-wished');
		assert.equal(await page.locator('#card-wished').textContent(), '✓ On your wishlist');
		assert.equal(await page.locator('#card-wished').getAttribute('aria-label'), 'On your wishlist in Portuguese. Open the wishlist');
		assert.equal(await page.locator('.toast-text', {hasText: 'wishlist'}).textContent(), 'Added to your wishlist (Portuguese).');
		assert.equal(await page.locator('#card-wished').getAttribute('href'), `${BASE}wishlist`);

		const wishlist = await page.evaluate(async () => (await import('/pokemon-card-tracker/js/wishlist.js')).listWishlist());

		assert.equal(wishlist.length, 1);
		assert.equal(wishlist[0].card_id, pt.id);
		assert.equal(wishlist[0].catalog, 'international');
		assert.equal(wishlist[0].language, 'pt');

		// Wished in any language, the card says so after a reload too.
		await page.goto(url(`cards/en/${pt.id}`));
		await page.waitForSelector('#card-wished');
		await done();
	});
});

describe('card detail layout', () => {
	for (const viewport of [PHONE, {height: 844, width: 390}]) {
		test(`art, facts, Your copies with Add, and Ver na Liga on the first screen at ${viewport.width} x ${viewport.height}`, async (t) => {
			const {done, page} = await phone({viewport});

			await addCard(page, {card_id: pt.id, catalog: 'international', language: 'pt', language_source: 'scan', variant_id: variantOf(pt, 'Normal')});
			await addCard(page, {card_id: pt.id, catalog: 'international', condition: 'Near Mint', language: 'pt', language_source: 'scan', variant_id: variantOf(pt, 'Reverse')});
			await page.goto(url(`cards/pt/${pt.id}`));
			await page.waitForSelector('#card-liga-link');
			await page.waitForSelector('#card-price .price');

			// In this order: hero, copies, Ver na Liga, Add to collection, then
			// the price panel.
			const order = await page.evaluate(() => [...document.querySelector('.card-detail').children]
				.filter((el) => !el.hidden)
				.map((el) => el.id || el.className));

			assert.deepEqual(order.slice(0, 5), ['card-hero', 'copies', 'card-liga', 'copies-collect-row', 'card-price']);

			const rows = await page.locator('.copies li').evaluateAll((items) => items.map((item) => Math.round(item.getBoundingClientRect().height)));
			const liga = await page.locator('#card-liga-link').evaluate((link) => [Math.round(link.getBoundingClientRect().bottom), Math.round(document.querySelector('.tabs').getBoundingClientRect().top)]);

			t.diagnostic(`rows ${rows}, Ver na Liga ends at ${liga[0]} px, the tab bar starts at ${liga[1]} px`);

			for (const selector of ['.hero-art', '.hero-facts h2', '.copies-head h3', '#copy-add', '.copies li:last-child', '#card-liga-link', '#card-wish', '#card-glance-open', '#card-glance-line']) {
				assert.ok(await onFirstScreen(page, selector), `${selector} on the first screen`);
			}

			// The price at a glance, last in the facts (design review,
			// 2026-11-19: the Price section started below the first screen):
			// the section's first market price, and the amount as listed with
			// its date under it.
			const glance = await page.evaluate(() => ({
				line: document.getElementById('card-glance-line').textContent,
				name: document.getElementById('card-glance-open').textContent,
				section: document.querySelector('#card-price .price-markets .price-row:not(.price-row-none) .price-value > :first-child').textContent,
			}));

			assert.ok(glance.name.startsWith(glance.section), `the section's price (${JSON.stringify(glance)})`);
			assert.match(glance.line, /^(US\$|€)\s?[\d.,]+( · \d{1,2} [A-Z][a-z]{2})?$/);
			assert.match(glance.name, /(TCGplayer market|Cardmarket trend), see the prices$/, 'the market in its name');
			await page.click('#card-glance-open');
			await page.waitForFunction(() => document.activeElement && document.activeElement.closest('#card-price'));
			await page.waitForFunction(() => {
				const title = document.querySelector('#card-price .price h3').getBoundingClientRect();

				return title.top >= 0 && title.bottom <= window.innerHeight;
			});
			await page.evaluate(() => window.scrollTo(0, 0));

			// One visible Ver na Liga; the price panel's own is hidden.
			assert.equal(await page.locator('.card-detail a:visible:has-text("Ver na Liga")').count(), 1);
			assert.equal(await page.locator('#card-liga-link').getAttribute('href'), 'https://www.ligapokemon.com.br/?view=cards/search&card=Exeggcute%20(001%2F131)');
			// Said in Portuguese on an English page (WCAG 3.1.2).
			assert.equal(await page.locator('#card-liga-link [lang="pt-BR"]').textContent(), 'Ver na Liga');
			assert.ok(await page.locator('#card-price .price-liga-link').isHidden());
			// The market prices come after.
			assert.ok(!(await onFirstScreen(page, '#card-price .price-markets')), 'the US and EU markets are further down');
			assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'no sideways scroll');
			await page.screenshot({path: `/tmp/copies-first-screen-${viewport.width}.png`});
			await done();
		});
	}

	// A review, 2026-11-20: the glance showed another finish's price, borrowed
	// for a finish with none, as the copies' own, with no "for".
	test('a price borrowed from another finish says whose at a glance, as its row does', async () => {
		const priced = {
			...en,
			id: 'tst1-008',
			localId: '008',
			name: 'Test borrowed',
			pricing: {},
			set: SET,
			variants_detailed: [
				{pricing: {tcgplayer: {normal: {marketPrice: 2.5, productId: 1}, unit: 'USD', updated: '2026-11-18T00:00:00Z'}}, type: 'normal', variantId: 'v-normal'},
				{type: 'holo', variantId: 'v-holo'},
			],
		};
		const {done, page} = await phone({records: {'en/cards/tst1-008': priced}});

		await addCard(page, {card_id: priced.id, catalog: 'international', language: 'en', language_source: 'scan', variant_id: 'v-holo'});
		await page.goto(url(`cards/en/${priced.id}`));
		await page.waitForSelector('#card-price .price');
		await page.waitForSelector('#card-glance-line');

		const glance = await page.evaluate(() => ({
			line: document.getElementById('card-glance-line').textContent,
			name: document.getElementById('card-glance-open').textContent,
			row: document.querySelector('#card-price .price-us .price-for').textContent,
		}));

		assert.match(glance.row, /^for Normal; /, JSON.stringify(glance));
		assert.match(glance.line, /^US\$\s?2[.,]50( · \d{1,2} [A-Z][a-z]{2})? · for Normal$/, JSON.stringify(glance));
		assert.match(glance.name, /TCGplayer market, the price for Normal, see the prices$/);
		await done();
	});

	// Eric, 2026-11-27: every 30th Celebration card is holo with the
	// anniversary stamp, though TCGdex types the commons "Normal". The row,
	// the Variants list, and the finish select name it so; the stored
	// variant ID is the TCGdex one.
	test('a 30th Celebration copy is named Holo with its stamp on its row, in Variants, and in the finish select', async () => {
		const vulpix = {
			...en,
			id: '30th-009',
			localId: '009',
			name: 'Vulpix',
			pricing: {},
			set: {...SET, id: '30th', name: '30th Celebration'},
			variants_detailed: [{stamp: ['30th-anniversary'], type: 'normal', variantId: '15i9grynjbpddvzw7dk089qr7vfcowuo'}],
		};
		const {done, page} = await phone({records: {'en/cards/30th-009': vulpix}});

		await addCard(page, {card_id: vulpix.id, catalog: 'international', language: 'en', language_source: 'scan', variant_id: '15i9grynjbpddvzw7dk089qr7vfcowuo'});
		await page.goto(url(`cards/en/${vulpix.id}`));
		await page.waitForSelector('.copies .copy-row');
		assert.deepEqual(await rowTexts(page), ['Holo, 30th anniversary stamp']);
		assert.deepEqual(await page.locator('.variants-section li').allTextContents(), ['Holo, 30th anniversary stamp']);
		await page.click('.copies .copy-row');
		await page.waitForSelector('#copy-sheet[open]');
		assert.equal((await page.locator('#copy-finish option').allTextContents())[1], 'Holo, 30th anniversary stamp');
		assert.equal(await page.locator('#copy-finish').inputValue(), '15i9grynjbpddvzw7dk089qr7vfcowuo', 'the stored variant is the TCGdex one');
		await done();
	});

	// A TAG TEAM card has a link to every card of each of its Pokémon, each
	// its own 48 px band, and a name that takes four lines in the facts
	// column. Since the price joined the facts (design review, 2026-11-19)
	// the links sit under the art, one band under the other, and Ver na
	// Liga ends about 37 px under the tab bar's top at 360 x 740 (measured
	// 2026-11-19): the price is on the first screen, and Liga's place is
	// reported, not asserted, as at 324 px below.
	test('a TAG TEAM card\'s Pokémon links are whole targets under the art, with the price on the first screen at 360 x 740', async (t) => {
		const tagTeam = {...pt, dexId: [39, 428], name: 'Lopunny & Jigglypuff-GX'};
		const {done, page} = await phone({records: {'pt/cards/sv08.5-001': tagTeam}});

		await addCard(page, {card_id: pt.id, catalog: 'international', language: 'pt', language_source: 'scan', variant_id: variantOf(pt, 'Normal')});
		await addCard(page, {card_id: pt.id, catalog: 'international', condition: 'Near Mint', language: 'pt', language_source: 'scan', variant_id: variantOf(pt, 'Reverse')});
		await page.goto(url(`cards/pt/${pt.id}`));
		await page.waitForSelector('#card-liga-link');
		await page.waitForSelector('#card-price .price');
		await page.waitForFunction(() => document.getElementById('card-pokemon-428')?.textContent === 'Every Lopunny card');

		for (const selector of ['.hero-facts h2', '#card-glance-open', '#card-glance-line', '#card-pokemon-39', '#card-pokemon-428', '.copies-head h3', '#copy-add']) {
			assert.ok(await onFirstScreen(page, selector), `${selector} on the first screen`);
		}

		const liga = await page.locator('#card-liga-link').evaluate((link) => ({bottom: Math.round(link.getBoundingClientRect().bottom), floor: Math.round(document.querySelector('.tabs').getBoundingClientRect().top)}));

		t.diagnostic(`Ver na Liga ends at ${liga.bottom} px, the tab bar starts at ${liga.floor} px`);

		for (const id of ['card-pokemon-39', 'card-pokemon-428', 'card-set-link']) {
			assert.ok((await page.locator(`#${id}`).boundingBox()).height >= 48, `#${id} is a 48 px target`);
		}

		// The links' line, under the art, leaves Add photo whole: a tap at
		// its foot is still Add photo.
		assert.equal(await page.locator('.hero-art .ph-add').evaluate((button) => {
			const box = button.getBoundingClientRect();

			return box.height > 0 && document.elementFromPoint(box.left + box.width / 2, box.bottom - 1)?.closest('button') === button;
		}), true, 'a tap at the bottom of Add photo');

		assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'no sideways scroll');
		await page.screenshot({path: '/tmp/copies-first-screen-tag-team-360.png'});
		await done();
	});

	// Number and Rarity share a line only where both fit whole, and no word
	// in the facts breaks in two: at 800 px a grid of 4.75 em tracks put a
	// long rarity in one track, word by word beside two empty ones, and at
	// 324 px a paired column could split "Illustration" (2026-11-09).
	const LONG_RARITY = 'Special Illustration Rare';
	const SHOTS = '/tmp/copies-facts';

	test('Number and Rarity share a line only when both fit, and no word breaks', async () => {
		for (const [viewport, rarity, together] of [
			[{height: 900, width: 800}, LONG_RARITY, true],
			[{height: 720, width: 324}, LONG_RARITY, false],
			[{height: 720, width: 324}, 'Comum', true],
			[{height: 740, width: 360}, 'Comum', true],
		]) {
			const {done, page} = await phone({records: {'pt/cards/sv08.5-001': {...pt, rarity}}, viewport});
			const where = `${viewport.width} px, ${rarity}`;

			await page.goto(url(`cards/pt/${pt.id}`));
			await page.waitForSelector('#card-liga-link');

			const layout = await factsLayout(page);

			assert.deepEqual(layout.split, [], `no word broken at ${where}`);
			assert.equal(layout.sideBySide, together, `Number and Rarity ${together ? 'side by side' : 'stacked'} at ${where}`);
			assert.equal(layout.lines.Number, 1, `the number on one line at ${where}`);
			// Beside the number, the rarity is whole on its line; under it, a
			// long one may wrap between its words.
			if (together) {
				assert.equal(layout.lines.Rarity, 1, `the rarity on one line at ${where}`);
			}
			assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `no sideways scroll at ${where}`);

			if (rarity === LONG_RARITY) {
				await page.screenshot({path: `${SHOTS}-card-${viewport.width}-long-rarity.png`});
			}

			await done();
		}
	});

	// Text at 1.3 times its size, as a phone's larger text setting makes it:
	// every element's computed font size and px line height, read first,
	// then set 1.3 times larger. Ver na Liga cannot make the first screen of
	// a 324 x 720 phone (measured 2026-11-09: with two copies it ends 48 px
	// below the tab bar at normal text, as with the facts grid before, and
	// about 300 px below at 1.3 times, where the hero alone ends at 590 of
	// 655 px), so its place is reported, not asserted.
	test('at 324 x 720, normal and 1.3 times larger text, no word breaks', async (t) => {
		const viewport = {height: 720, width: 324};

		for (const [scale, name] of [[1, 'normal'], [1.3, 'text-1.3']]) {
			const {done, page} = await phone({records: {'pt/cards/sv08.5-001': {...pt, rarity: LONG_RARITY}}, viewport});

			await addCard(page, {card_id: pt.id, catalog: 'international', language: 'pt', language_source: 'scan', variant_id: variantOf(pt, 'Normal')});
			await addCard(page, {card_id: pt.id, catalog: 'international', condition: 'Near Mint', language: 'pt', language_source: 'scan', variant_id: variantOf(pt, 'Reverse')});
			await page.goto(url(`cards/pt/${pt.id}`));
			await page.waitForSelector('#card-liga-link');
			await page.waitForSelector('#card-price .price');
			await page.waitForSelector('.copies li:nth-child(2)');

			if (scale !== 1) {
				await scaleText(page, scale);
			}

			const liga = await page.locator('#card-liga-link').evaluate((link) => {
				const tabs = document.querySelector('.tabs');

				return {bottom: Math.round(link.getBoundingClientRect().bottom), floor: Math.round(tabs ? tabs.getBoundingClientRect().top : window.innerHeight)};
			});
			const layout = await factsLayout(page);

			await page.screenshot({path: `${SHOTS}-card-324-${name}.png`});
			t.diagnostic(`text x${scale}: Ver na Liga ends at ${liga.bottom} px, the tab bar starts at ${liga.floor} px`);
			assert.deepEqual(layout.split, [], `no word broken, text x${scale}`);
			assert.equal(layout.lines.Number, 1, `the number on one line, text x${scale}`);
			assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `no sideways scroll, text x${scale}`);
			await done();
		}
	});

	test('Portuguese variants are named as on English pages', async () => {
		const {done, page} = await phone();

		await page.goto(url('cards/pt/tst1-007'));
		await page.waitForSelector('.variants-section li');
		assert.deepEqual(await page.locator('.variants-section li').allTextContents(), [
			'Normal',
			'Reverse holo',
			'Normal, Set logo stamp',
			'Reverse holo, Poké Ball pattern',
			'Holo, Cosmos foil, Jumbo',
		]);
		await done();
	});

	test('a Korean copy on a Japanese record gets no Ver na Liga, a Japanese copy does', async () => {
		const {done, page} = await phone();

		// As the scanner saves it: no Korean name from monprice.
		const korean = await addCard(page, {card_id: 'tst1-020', catalog: 'ja', fallback: true, language: 'ko', language_source: 'scan'});

		await page.goto(url('cards/ja/tst1-020'));
		await page.waitForSelector('#card-liga-none');
		await page.waitForTimeout(300);
		assert.equal(await page.locator('.hero-facts h2 .name-region').textContent(), '(Kanto I)', 'Dex 6 is a Kanto, generation I Pokemon');
		assert.equal(await page.locator('#card-liga-none').textContent(), 'No Liga link for Korean prints.');
		assert.equal(await page.locator('.card-detail a:visible:has-text("Ver na Liga")').count(), 0);
		await page.waitForSelector('#card-price section.price');
		assert.equal(await page.locator('#card-price a.price-liga-link').count(), 0, 'not even the price panel\'s hidden one');

		// A Japanese copy of the same record has its Liga page.
		await page.evaluate(async (id) => (await import('/pokemon-card-tracker/js/collection.js')).updateCard(id, {fallback: false, language: 'ja'}), korean.id);
		await page.waitForSelector('#card-liga-link');
		assert.equal(await page.locator('.hero-facts h2 .name-region').count(), 1);
		assert.equal(new URL(await page.locator('#card-liga-link').getAttribute('href')).searchParams.get('card'), 'Charizard-GX (020/147)');

		// The edit sheet offers Japanese and Korean on a Japanese record.
		await page.click('.copies .copy-row');
		assert.deepEqual((await offered(page, 'copy-language')).length, 10);
		await pick(page, 'copy-language', 'ko');
		await page.click('#copy-save');
		await page.waitForSelector('#card-liga-none');

		const [entry] = await entries(page);

		assert.equal(entry.language, 'ko');
		assert.equal(entry.fallback, true, 'a Korean copy on a Japanese record is a fallback match');
		await done();
	});
});

describe('when TCGdex fails, and in family view', () => {
	test('an owned card opens with its copies and what the phone knows while TCGdex answers 500', async () => {
		const {done, page, tcgdex} = await phone();

		await addCard(page, {card_id: pt.id, catalog: 'international', language: 'pt', language_source: 'scan', variant_id: variantOf(pt, 'Normal')});
		await page.evaluate(async () => (await import('/pokemon-card-tracker/js/catalog.js')).saveToCardIndex([{
			catalog: 'international',
			collector_number: '001',
			id: 'sv08.5-001',
			localizations: {pt: {image: null, lang: 'pt', name: 'Exeggcute', set_name: 'Evoluções Prismáticas'}},
			set_id: 'sv08.5',
		}]));
		tcgdex.status = 500;
		await page.goto(url(`cards/pt/${pt.id}`));
		await page.waitForSelector('#card-unreachable', {timeout: 20000});
		assert.equal(await page.locator('#card-unreachable p').first().textContent(), 'The card catalog is not answering. This is what the phone has saved.');
		assert.match(await page.locator('#card-unreachable .card-unreachable-why').textContent(), /^TCGdex answered 500/);
		assert.equal(await page.locator('.card-detail h2').textContent(), 'Exeggcute');
		assert.match(await page.locator('.facts').textContent(), /SetEvoluções Prismáticas/);
		await page.waitForSelector('.copies .copy-row');
		assert.deepEqual(await rowTexts(page), ['Finish (catalog offline)']);
		assert.equal(await page.locator('#copy-add').count(), 1);
		await page.screenshot({path: '/tmp/copies-tcgdex-500.png'});
		assert.ok(await onFirstScreen(page, '.copies .copy-row'), 'the copies on the first screen');

		// The sheets say why the finishes are not checked rather than call
		// them not listed (v82 review, finding 6).
		const offline = ['Normal (catalog offline)', 'Holo (catalog offline)', 'Reverse holo (catalog offline)'];

		await page.click('.copies .copy-row');
		await page.waitForSelector('#copy-sheet[open]');
		assert.deepEqual(await page.locator('#copy-finish option').allTextContents(), ['No finish set', ...offline, 'Current finish (catalog offline)']);
		assert.equal(await page.locator('#copy-finish').inputValue(), variantOf(pt, 'Normal'), 'the copy keeps its printing');
		await page.click('#copy-sheet-close');
		await page.waitForSelector('#copy-sheet', {state: 'hidden'});
		await page.click('#copy-add');
		await page.waitForSelector('#copy-sheet[open]');
		assert.deepEqual(await page.locator('#copy-finish option').allTextContents(), ['No finish set', ...offline]);
		await page.click('#copy-sheet-close');
		await page.waitForSelector('#copy-sheet', {state: 'hidden'});
		assert.equal((await entries(page))[0].variant_id, variantOf(pt, 'Normal'), 'closing the sheet changed nothing');

		// Try again, with TCGdex back: the full record, and the note goes.
		tcgdex.status = null;
		await page.click('#card-retry');
		await page.waitForSelector('#card-unreachable', {state: 'detached'});
		await page.waitForSelector('.copies .copy-text:text-is("Normal")');
		await done();
	});

	test('a card the phone knows nothing about still says TCGdex failed', async () => {
		const {done, page, tcgdex} = await phone();

		tcgdex.status = 500;
		await page.goto(url(`cards/pt/${pt.id}`));
		await page.waitForSelector('.notice[role="alert"]', {timeout: 20000});
		assert.match(await page.locator('.notice[role="alert"] p').textContent(), /Could not load this card\. TCGdex answered 500/);
		await done();
	});

	test('family view shows no edit sheet, no Add, and no wishlist button', async () => {
		const {done, page} = await phone();

		await addCard(page, {card_id: pt.id, catalog: 'international', language: 'pt', language_source: 'scan', variant_id: variantOf(pt, 'Normal')});
		// A member's lens, then their card opened inside the app.
		await page.goto(url('family/member-a'));
		await page.waitForSelector('#family-strip');
		await page.evaluate(async (route) => (await import('/pokemon-card-tracker/js/dom.js')).go(route), `cards/pt/${pt.id}`);
		await page.waitForSelector('.card-detail h2');
		await page.waitForSelector('#card-liga-link');
		assert.equal(await page.locator('#family-strip').count(), 1, 'still in family view');
		// Signed out, the member's copies cannot be read; your own copy is
		// never shown in their place (Q-33).
		await page.waitForSelector('#copies-member-note');
		assert.match(await page.locator('#copies-member-note').textContent(), /could not be read\. Sign in to see your family's cards\./);
		assert.equal(await page.locator('.copies li').count(), 0, 'not your copy');
		assert.equal(await page.locator('.copies .copy-row').count(), 0, 'rows open nothing');
		assert.equal(await page.locator('.copies .copy-stepper').count(), 0, 'no stepper');
		assert.equal(await page.locator('#copy-add').count(), 0);
		assert.equal(await page.locator('#card-wish, #card-wished').count(), 0);
		assert.equal(await page.locator('#copy-sheet[open]').count(), 0);

		// An unowned card in family view shows no Add either.
		await page.evaluate(async (route) => (await import('/pokemon-card-tracker/js/dom.js')).go(route), 'cards/pt/tst1-007');
		await page.waitForSelector('.variants-section');
		await page.waitForSelector('#card-liga');
		await page.waitForSelector('#copies-member-note');
		assert.equal(await page.locator('#copy-add').count(), 0);
		await done();
	});
});

describe('the count stepper', () => {
	const photo = {created_at: '2026-10-01T10:00:00.000Z', id: 'ph1', path: null, type: 'front'};

	// Three alike Portuguese Normal copies: one in a pocket (page 1, pocket
	// 1 of Vitrine), one with a photo, one free.
	async function threeAlike(page) {
		const normal = {card_id: pt.id, catalog: 'international', language: 'pt', language_source: 'scan', variant_id: variantOf(pt, 'Normal')};
		const placed = await addCard(page, {...normal, created_at: '2026-09-01T10:00:00.000Z'});
		const pictured = await addCard(page, {...normal, created_at: '2026-09-02T10:00:00.000Z', photos: [photo]});
		const free = await addCard(page, {...normal, created_at: '2026-09-03T10:00:00.000Z'});
		const binder = await page.evaluate(async (entryId) => {
			const binders = await import('/pokemon-card-tracker/js/binders.js');
			const made = await binders.createBinder({cols: 3, name: 'Vitrine', page_count: 2, rows: 3});

			await binders.placeCard(made.id, 1, 1, entryId);

			return made;
		}, placed.id);

		return {binder, free, pictured, placed};
	}

	const count = (page, scope = '.copies') => page.locator(`${scope} .step-count`).inputValue();

	const waitCount = (page, value, scope = '.copies') => page.waitForFunction(([selector, wanted]) => {
		const input = document.querySelector(selector);

		return input && input.value === wanted;
	}, [`${scope} .step-count`, value]);

	test('plus adds an alike copy, minus removes a free one with Undo, then asks which, and a typed count applies the difference', async () => {
		const {done, page} = await phone();
		const {free, pictured, placed} = await threeAlike(page);

		await page.goto(url(`cards/pt/${pt.id}`));
		await page.waitForSelector('.copies .copy-stepper');
		assert.deepEqual(await rowCounts(page), ['3']);
		assert.equal(await page.locator('.copies .step-more').getAttribute('aria-label'), 'One copy more: Portuguese, Normal');

		// Thumb-sized targets.
		for (const selector of ['.copies .step-less', '.copies .step-count', '.copies .step-more']) {
			const box = await page.locator(selector).boundingBox();

			assert.ok(box.height >= 44 && box.width >= 44, `${selector} is at least 44 px (${box.width} x ${box.height})`);
		}

		// Plus: one more, alike, with no photos or pocket; the focus stays on
		// plus through the redraw.
		await page.click('.copies .step-more');
		await waitCount(page, '4');
		assert.ok(await page.evaluate(() => document.activeElement.classList.contains('step-more')), 'the focus stays on plus');

		let live = (await entries(page)).filter((entry) => !entry.deleted_at);
		const added = live.find((entry) => ![free.id, pictured.id, placed.id].includes(entry.id));

		assert.equal(live.length, 4);
		assert.deepEqual({card: added.card_id, catalog: added.catalog, language: added.language, photos: added.photos, source: added.language_source, variant: added.variant_id},
			{card: pt.id, catalog: 'international', language: 'pt', photos: undefined, source: 'manual', variant: variantOf(pt, 'Normal')});
		assert.equal(await page.locator('.toast').count(), 0, 'one more needs no toast');

		// Minus: the newest free copy goes (the one just added), with Undo.
		await page.click('.copies .step-less');
		await waitCount(page, '3');
		assert.ok((await entries(page)).find((entry) => entry.id === added.id).deleted_at);

		const toast = page.locator('.toast', {hasText: 'copy removed'});

		assert.equal(await toast.locator('.toast-text').textContent(), 'Portuguese copy removed.');
		await toast.locator('button', {hasText: 'Undo'}).click();
		await waitCount(page, '4');
		assert.equal((await entries(page)).find((entry) => entry.id === added.id).deleted_at, null);

		// Typed lower: the two free copies go without asking.
		await page.fill('.copies .step-count', '2');
		await page.press('.copies .step-count', 'Enter');
		await waitCount(page, '2');
		live = (await entries(page)).filter((entry) => !entry.deleted_at);
		assert.deepEqual(live.map((entry) => entry.id).sort(), [pictured.id, placed.id].sort());

		// Minus with only the copy in a pocket and the one with a photo still
		// waiting to upload left: it asks which. The photo is the card's, so
		// both copies show it (js/card-info.js).
		await page.click('.copies .step-less');
		await page.waitForSelector('#copy-pick-sheet[open]');
		assert.equal(await page.locator('#copy-pick-sheet-title').textContent(), 'Which copy goes?');
		assert.deepEqual(await page.locator('#copy-pick-sheet .copy-pick-option').allTextContents(), ['Not in a binder · 1 photo', 'Vitrine, page 1, pocket 1 · 1 photo']);
		assert.ok(await page.locator('#copy-pick-remove').isDisabled());
		await page.screenshot({path: '/tmp/copies-which-copy.png'});

		// Cancel changes nothing.
		await page.click('#copy-pick-close');
		await page.waitForSelector('#copy-pick-sheet', {state: 'hidden'});
		assert.deepEqual(await rowCounts(page), ['2']);
		assert.equal((await entries(page)).filter((entry) => !entry.deleted_at).length, 2);

		await page.click('.copies .step-less');
		await page.waitForSelector('#copy-pick-sheet[open]');
		await page.click(`#copy-pick-sheet input[value="${placed.id}"]`);
		await page.click('#copy-pick-remove');
		await waitCount(page, '1');
		assert.equal(await page.locator('.toast-text', {hasText: 'Vitrine'}).textContent(), 'Portuguese copy removed. It leaves Vitrine, page 1.');
		assert.ok((await entries(page)).find((entry) => entry.id === placed.id).deleted_at);

		// Typed to 0: the row goes, and Undo brings it back.
		await page.fill('.copies .step-count', '0');
		await page.press('.copies .step-count', 'Enter');
		await page.waitForSelector('.copies-head h3:has-text("Not in your cards")');
		await page.locator('.toast', {hasText: 'Portuguese copy removed.'}).last().locator('button', {hasText: 'Undo'}).click();
		await page.waitForSelector('.copies .copy-stepper');
		assert.deepEqual(await rowCounts(page), ['1']);

		// Typed higher: the difference is added, with Undo on a toast.
		await page.fill('.copies .step-count', '5');
		await page.press('.copies .step-count', 'Enter');
		await waitCount(page, '5');
		assert.equal(await page.locator('.toast-text', {hasText: 'Added'}).textContent(), 'Added 4 copies.');
		assert.equal(await page.locator('.copies-head h3').textContent(), 'Your copies (5)');

		// Nonsense typed is put back.
		await page.fill('.copies .step-count', '');
		await page.press('.copies .step-count', 'Enter');
		assert.equal(await count(page), '5');
		await page.screenshot({path: '/tmp/copies-stepper.png'});
		await done();
	});

	test('the binder pocket sheet counts copies like the one in the pocket, which stays', async () => {
		const {done, page} = await phone();
		const {binder, placed} = await threeAlike(page);

		// A copy in another finish is not counted.
		await addCard(page, {card_id: pt.id, catalog: 'international', language: 'pt', language_source: 'scan', variant_id: variantOf(pt, 'Reverse')});
		await page.goto(url(`binders/${binder.id}`));
		await page.waitForSelector('#binder-spread');

		// Held upright, the binder opens on page 1 alone (design review,
		// 2026-11-19); its pocket takes a tap.
		await page.waitForFunction(() => document.getElementById('binder-spread')?.dataset.zoom === '1');

		const pocket = page.locator('#bs-zoom-sheet .pocket[data-position="1"]');

		await pocket.waitFor();
		// The card comes out of its pocket (js/pocket-viewer.js); Details
		// are the sheet.
		await pocket.click();
		await page.click('#pv-details');
		await page.waitForSelector('#pocket-sheet[open] #pocket-count');
		assert.equal(await page.locator('#pocket-count-label').textContent(), 'Copies like this');
		assert.equal(await count(page, '#pocket-count'), '3');
		await page.screenshot({path: '/tmp/copies-pocket-sheet.png'});

		// Minus takes the free copy, then the one with a photo (the only
		// choice left, so nothing to ask), never the one in the pocket.
		await page.click('#pocket-count .step-less');
		await waitCount(page, '2', '#pocket-count');
		await page.click('#pocket-count .step-less');
		await waitCount(page, '1', '#pocket-count');
		assert.ok(await page.locator('#pocket-count .step-less').isDisabled(), 'the copy in the pocket stays');
		assert.equal(await page.locator('#copy-pick-sheet[open]').count(), 0);

		let live = (await entries(page)).filter((entry) => !entry.deleted_at && entry.variant_id === variantOf(pt, 'Normal'));

		assert.deepEqual(live.map((entry) => entry.id), [placed.id]);

		// Plus adds copies in no pocket.
		await page.click('#pocket-count .step-more');
		await waitCount(page, '2', '#pocket-count');
		live = (await entries(page)).filter((entry) => !entry.deleted_at && entry.variant_id === variantOf(pt, 'Normal'));
		assert.equal(live.length, 2);

		const binders = await page.evaluate(async () => (await import('/pokemon-card-tracker/js/binders.js')).listBinders());
		const inPockets = binders[0].slots.filter((slot) => slot.entry_id).map((slot) => slot.entry_id);

		assert.deepEqual(inPockets, [placed.id], 'only the placed copy is in a pocket');
		assert.equal(await page.locator('#pocket-sheet[open]').count(), 1, 'the sheet stays open');
		await done();
	});
});
