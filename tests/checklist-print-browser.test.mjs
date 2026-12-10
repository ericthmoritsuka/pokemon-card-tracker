// Browser tests for the printable checklist screen (js/checklist-print-view.js,
// js/checklist-sources.js, css/checklist-print.css; plans/checklist-print-plan.md)
// at 390 x 844: picking two Pokémon lists, Missing then Both then Owned, Sort
// Type and Sort Set with their headings and the card expansion (In sets
// defaulting to the newest two series, read from the series list), Columns
// Auto choosing four for Pokémon rows, a binder giving both card rows and
// Pokémon rows, the wishlist naming a wished card after a missing Pokémon,
// the entry points on the Lists tab, a set page, a binder, a list, and the
// wishlist, the print stylesheet showing only the sheet, and Copy as text.
// Headless Chromium against tests/pages-server.mjs, signed out.
//
// Every outside service is faked: TCGdex (the bulk dex map, the energy
// types, the set index, sets, cards, and series), PokeAPI (names), the image
// hosts. Supabase and ligapokemon.com.br are never contacted. The
// collection, lists, binders, and wishlist are invented.
//
// Run: PLAYWRIGHT=/path/to/node_modules/playwright node --test --test-concurrency=1 tests/checklist-print-browser.test.mjs
// Screenshots: $CHECKLIST_SHOTS or /tmp, checklist-*.png

import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {after, before, describe, test} from 'node:test';

import {fakePokeApi} from './fake-pokeapi.mjs';
import {fakeRates} from './fake-rates.mjs';
import {startPagesServer} from './pages-server.mjs';
import {untilInPage} from './poll.mjs';

const require = createRequire(import.meta.url);
const {chromium} = require(process.env.PLAYWRIGHT || 'playwright');

const BASE = '/pokemon-card-tracker/';
const PHONE = {height: 844, width: 390};
const SHOTS = process.env.CHECKLIST_SHOTS || '/tmp';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const TEST_TIMEOUT = 120000;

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

const url = (path = '') => `${server.origin}${BASE}${path}`;

// ----------------------------------------------------------- test data

const SETS = {
	base1: {date: '1999-01-09', name: 'Base Set', serie: 'base'},
	me01: {date: '2025-09-26', name: 'Mega Evolution', serie: 'me'},
	neo1: {date: '2000-12-16', name: 'Neo Genesis', serie: 'neo'},
	sv01: {date: '2023-03-31', name: 'Scarlet & Violet', serie: 'sv'},
	swsh1: {date: '2020-02-07', name: 'Sword & Shield', serie: 'swsh'},
};
const SERIES = [
	{id: 'me', name: 'Mega Evolution'},
	{id: 'sv', name: 'Scarlet & Violet'},
	{id: 'swsh', name: 'Sword & Shield'},
	{id: 'neo', name: 'Neo'},
	{id: 'base', name: 'Base'},
];
const CARDS = [
	{category: 'Pokemon', dex: [909], id: 'me01-001', name: 'Fuecoco', rarity: 'Common', types: ['Fire']},
	{category: 'Pokemon', dex: [910], id: 'me01-002', name: 'Crocalor', rarity: 'Uncommon', types: ['Fire']},
	{category: 'Pokemon', dex: [912], id: 'me01-003', name: 'Quaxly', rarity: 'Common', types: ['Water']},
	{category: 'Pokemon', dex: [909], id: 'sv01-007', name: 'Fuecoco', rarity: 'Common', types: ['Fire']},
	{category: 'Pokemon', dex: [909], id: 'sv01-008', name: 'Fuecoco ex', rarity: 'Double rare', types: ['Fire']},
	{category: 'Pokemon', dex: [912], id: 'sv01-020', name: 'Quaxly', rarity: 'Common', types: ['Water']},
	{category: 'Trainer', dex: null, id: 'sv01-190', name: 'Boss\'s Orders', rarity: 'Uncommon', types: null},
	{category: 'Energy', dex: null, id: 'sv01-200', name: 'Water Energy', rarity: 'Common', types: null},
	{category: 'Pokemon', dex: [155], id: 'swsh1-010', name: 'Cyndaquil', rarity: 'Common', types: ['Fire']},
	{category: 'Pokemon', dex: [155], id: 'neo1-072', name: 'Cyndaquil', rarity: 'Common', types: ['Fire']},
	{category: 'Pokemon', dex: [158], id: 'neo1-081', name: 'Totodile', rarity: 'Rare', types: ['Water']},
	{category: 'Pokemon', dex: [6], id: 'base1-004', name: 'Charizard', rarity: 'Rare', types: ['Fire']},
];
const ENGLISH = {155: 'Cyndaquil', 156: 'Quilava', 158: 'Totodile', 909: 'Fuecoco', 910: 'Crocalor', 912: 'Quaxly'};

const setOf = (id) => id.slice(0, id.lastIndexOf('-'));

const cardBody = (card) => ({
	category: card.category,
	dexId: card.dex,
	id: card.id,
	illustrator: 'Test Artist',
	image: null,
	localId: card.id.slice(card.id.lastIndexOf('-') + 1),
	name: card.name,
	rarity: card.rarity,
	set: {id: setOf(card.id), name: SETS[setOf(card.id)].name},
	types: card.types,
	variants: {normal: true},
});

const setBody = (id) => ({
	cardCount: {official: 200, total: 210},
	cards: CARDS.filter((card) => setOf(card.id) === id).map((card) => ({id: card.id, image: null, localId: cardBody(card).localId, name: card.name})),
	id,
	name: SETS[id].name,
	releaseDate: SETS[id].date,
	serie: {id: SETS[id].serie, name: SERIES.find((serie) => serie.id === SETS[id].serie).name},
});

// Fakes every outside service. counts: what the screen asked for.
async function fakeServices(context, counts, net = {}) {
	await context.route(/fonts\.(googleapis|gstatic)\.com/, (route) => route.abort());
	await context.route('https://api.tcgdex.net/**', (route) => {
		const request = route.request();
		const target = new URL(request.url());
		const path = target.pathname.replace(/^\/v2\//, '');
		const reply = (data) => route.fulfill({body: JSON.stringify(data), contentType: 'application/json', status: 200});

		if (path === 'graphql') {
			const {query} = JSON.parse(request.postData() || '{}');

			if (query === '{ cards { id dexId } }') {
				counts.dexMap++;

				return reply({data: {cards: CARDS.map((card) => ({dexId: card.dex, id: card.id}))}});
			}

			if (query === '{ cards { id types category } }') {
				counts.types++;

				if (net.noTypes) {
					return route.fulfill({body: '{"errors":[{"message":"no"}]}', contentType: 'application/json', status: 400});
				}

				return reply({data: {cards: CARDS.map((card) => ({category: card.category, id: card.id, types: card.types}))}});
			}

			if (/^\{ sets /.test(query)) {
				return reply({data: {sets: Object.entries(SETS).map(([id, set]) => ({cardCount: {official: 200, total: 210}, id, name: set.name, releaseDate: set.date, serie: {id: set.serie}}))}});
			}

			const bySet = /filters: \{id: "([^"]+)-"\}/.exec(query);

			if (bySet) {
				counts.setCards.push(bySet[1]);

				return reply({data: {cards: CARDS.filter((card) => setOf(card.id) === bySet[1]).map((card) => ({...cardBody(card), dexId: card.dex}))}});
			}

			return route.fulfill({body: '{"errors":[{"message":"not faked"}]}', contentType: 'application/json', status: 400});
		}

		if (path === 'en/series') {
			return reply(SERIES);
		}

		if (path === 'en/sets') {
			return reply(Object.keys(SETS).sort((a, b) => (SETS[a].date < SETS[b].date ? 1 : -1)).map((id) => ({id})));
		}

		const serie = /^en\/series\/([^/]+)$/.exec(path);

		if (serie) {
			const found = SERIES.find((one) => one.id === serie[1]);

			return reply({...found, releaseDate: Object.values(SETS).find((set) => set.serie === found.id).date, sets: Object.entries(SETS).filter(([, set]) => set.serie === found.id).map(([id, set]) => ({cardCount: {official: 200, total: 210}, id, name: set.name}))});
		}

		const set = /^en\/sets\/([^/]+)$/.exec(path);

		if (set && SETS[set[1]]) {
			counts.setRecords.push(set[1]);

			if (net.noSet) {
				return route.fulfill({body: '{}', contentType: 'application/json', status: 500});
			}

			return reply(setBody(set[1]));
		}

		const card = /^en\/cards\/([^/]+)$/.exec(path);

		if (card && CARDS.some((one) => one.id === card[1])) {
			counts.cards.push(card[1]);

			return reply(cardBody(CARDS.find((one) => one.id === card[1])));
		}

		return route.fulfill({body: '{}', contentType: 'application/json', status: 404});
	});
	await context.route('https://assets.tcgdex.net/**', (route) => route.fulfill({body: PNG, contentType: 'image/png', status: 200}));
	await context.route('https://raw.githubusercontent.com/**', (route) => route.fulfill({body: PNG, contentType: 'image/png', status: 200}));
	await context.route(/ligapokemon\.com\.br/, (route) => route.abort('blockedbyclient'));
	await context.route('https://*.supabase.co/**', (route) => {
		throw new Error(`Unexpected Supabase request: ${route.request().url()}`);
	});
	await fakeRates(context);
	await fakePokeApi(context, {english: ENGLISH});
}

async function open({net = {}} = {}) {
	const context = await browser.newContext({serviceWorkers: 'block', viewport: PHONE});
	const counts = {cards: [], dexMap: 0, setCards: [], setRecords: [], types: 0};

	await context.grantPermissions(['clipboard-read', 'clipboard-write'], {origin: server.origin});
	await fakeServices(context, counts, net);

	const page = await context.newPage();
	const errors = [];

	page.on('pageerror', (err) => errors.push(err));
	await page.addInitScript(() => {
		window.printed = 0;
		window.print = () => {
			window.printed++;
		};
	});
	await page.goto(url('cards'));
	await page.waitForSelector('#cards-empty');

	const done = async () => {
		assert.deepEqual(errors.map(String), []);
		assert.deepEqual(await page.locator('#errors .error').allTextContents(), []);
		await context.close();
	};

	return {counts, done, page};
}

// Two Pokémon lists, three owned copies, a hand-made binder, and a wishlist.
// Johto picks: Cyndaquil, Quilava, Totodile (Totodile owned). Paldea picks:
// Fuecoco, Crocalor, Quaxly (Crocalor owned). The binder: a card to find
// (Quaxly, SV 020), Fuecoco's Pokémon placeholder, and an owned Totodile.
// The wishlist wants Fuecoco ex.
const seed = (page, {wish = true} = {}) => page.evaluate(async (withWish) => {
	const collection = await import('/pokemon-card-tracker/js/collection.js');
	const checklists = await import('/pokemon-card-tracker/js/checklists.js');
	const binders = await import('/pokemon-card-tracker/js/binders.js');
	const wishlist = await import('/pokemon-card-tracker/js/wishlist.js');
	const own = (cardId) => collection.addCard({card_id: cardId, catalog: 'international', language: 'en', language_source: 'manual'});
	const totodile = await own('neo1-081');

	await own('me01-002');

	const johto = await checklists.createChecklist({dex_list: [155, 156, 158], kind: 'custom_pokemon', name: 'Johto picks'});
	const paldea = await checklists.createChecklist({dex_list: [909, 910, 912], kind: 'custom_pokemon', name: 'Paldea picks'});
	const album = await binders.createBinder({cols: 3, cover_color: '#1d2e60', name: 'Album', page_count: 1, rows: 3});

	await binders.placePlaceholder(album.id, 1, 1, {card_id: 'sv01-020', catalog: 'international', name: 'Quaxly'});
	await binders.changeBinders((doc) => binders.layOutWants(doc.binders, {binderId: album.id, pockets: [{page: 1, position: 2, want: {card_id: null, catalog: null, dex: 909, image: null, name: 'Fuecoco', variant_id: null}}]}));
	await binders.placeCard(album.id, 1, 3, totodile.id);

	if (withWish) {
		await wishlist.addToWishlist('sv01-008', {catalog: 'international'});
	}

	return {album: album.id, johto: johto.id, paldea: paldea.id};
}, wish);

// The screen's lines: a heading as "# Heading", a row as its text with
// "[ ]" for missing or "[x]" for owned.
const lines = async (page) => (await idle(page), page.evaluate(() => [...document.querySelectorAll('#cl-sheet .cl-cols > *')].map((node) => (node.matches('.cl-heading')
	? `# ${node.textContent}`
	: `${node.dataset.state === 'owned' ? '[x]' : '[ ]'} ${node.dataset.text}`))));

// A phone-sized picture of the screen scrolled to the preview, so the sticky
// Print bar sits where it does for a person, over the bottom of the list.
const shot = async (page, name) => {
	await page.evaluate(() => document.querySelector('#cl-summary').scrollIntoView({block: 'start'}));
	await page.screenshot({path: `${SHOTS}/${name}.png`});
	await page.evaluate(() => window.scrollTo(0, 0));
	await page.screenshot({path: `${SHOTS}/${name}-top.png`});
};

// Picks sources in the Add a source sheet by their names, then Done.
async function pick(page, tab, names) {
	await page.click('#cl-add');
	await page.click(`#cl-picker [data-tab="${tab}"]`);

	for (const name of names) {
		await page.locator('#cl-options .cl-option', {hasText: name}).first().locator('input').check();
	}

	await page.click('#cl-picker-done');
	await untilInPage(page, 'the picker closed', () => !document.querySelector('#cl-picker'));
}

const loaded = (page) => untilInPage(page, 'the list drawn', () => document.querySelector('#cl-status')?.textContent === '' && document.querySelectorAll('#cl-sheet .cl-row').length > 0 && document.querySelector('#cl-sheet .cl-empty') === null && document.querySelector('#cl-sheet').getAttribute('aria-busy') === 'false');

// The screen is up to date: the rows and the Save plan (aria-busy false).
const idle = (page) => untilInPage(page, 'the list arranged', () => document.querySelector('#cl-sheet')?.getAttribute('aria-busy') === 'false');

const settle = (page) => untilInPage(page, 'the list read', () => document.querySelector('#cl-status') && !/Reading|Downloading/.test(document.querySelector('#cl-status').textContent) && !document.querySelector('#cl-sheet .cl-empty')?.textContent.includes('Reading'));

describe('The Checklist screen', () => {
	test('starts empty, and two Pokémon lists give each missing Pokémon once, four columns, with the counts', {timeout: TEST_TIMEOUT}, async () => {
		const {done, page} = await open();

		await seed(page, {wish: false});
		await page.goto(url('checklist'));
		await page.waitForSelector('#cl-sheet');
		assert.equal(await page.locator('#cl-sheet .cl-empty').textContent(), 'Add a source to start a list.');
		assert.equal(await page.locator('#cl-print').isDisabled(), true, 'nothing to print yet');

		await pick(page, 'lists', ['Johto picks', 'Paldea picks']);
		await loaded(page);
		assert.deepEqual(await page.locator('#cl-chips .cl-chip-name').allTextContents(), ['Johto picks', 'Paldea picks']);
		assert.deepEqual(await lines(page), ['[ ] #155 Cyndaquil', '[ ] #156 Quilava', '[ ] #909 Fuecoco', '[ ] #912 Quaxly']);
		assert.equal(await page.locator('#cl-summary').textContent(), 'Johto picks + Paldea picks: missing. 4 missing of 6.');
		assert.equal(await page.locator('#cl-sheet').getAttribute('data-columns'), '4', 'Auto picks four columns for short Pokémon rows');
		assert.equal(await page.locator('#cl-print').isDisabled(), false);
		await shot(page, 'checklist-two-lists');

		// Both, then Owned.
		await page.locator('#cl-show label', {hasText: 'Both'}).click();
		assert.deepEqual(await lines(page), ['[ ] #155 Cyndaquil', '[ ] #156 Quilava', '[x] #158 Totodile', '[ ] #909 Fuecoco', '[x] #910 Crocalor', '[ ] #912 Quaxly']);
		assert.equal(await page.locator('#cl-summary').textContent(), 'Johto picks + Paldea picks. 2 owned, 4 missing of 6.');
		await page.locator('#cl-show label', {hasText: 'Owned'}).click();
		assert.deepEqual(await lines(page), ['[x] #158 Totodile', '[x] #910 Crocalor']);

		// Columns: a choice stands.
		await page.locator('#cl-columns label', {hasText: /^2$/}).click();
		assert.equal(await page.locator('#cl-sheet').getAttribute('data-columns'), '2');
		await done();
	});

	test('the choices are kept on the phone, and Sort Type files each Pokémon under its newest card\'s energy', {timeout: TEST_TIMEOUT}, async () => {
		const {counts, done, page} = await open();

		await seed(page, {wish: false});
		await page.goto(url('checklist'));
		await pick(page, 'lists', ['Johto picks', 'Paldea picks']);
		await loaded(page);
		assert.equal(counts.types, 0, 'the energy types are not downloaded until Sort Type');

		await page.locator('#cl-show label', {hasText: 'Both'}).click();
		await page.locator('#cl-sort label', {hasText: 'Type'}).click();
		await untilInPage(page, 'the Type headings', () => [...document.querySelectorAll('#cl-sheet .cl-heading')].length > 0);
		assert.deepEqual(await lines(page), [
			'# Fire', '[ ] #155 Cyndaquil', '[ ] #909 Fuecoco', '[x] #910 Crocalor',
			'# Water', '[x] #158 Totodile', '[ ] #912 Quaxly',
			'# Type not known', '[ ] #156 Quilava',
		]);
		assert.equal(counts.types, 1);
		assert.equal(counts.dexMap, 1, 'the dex map query is the one it always was, asked once');
		await shot(page, 'checklist-sort-type');

		// Reloading keeps the sources and every choice, and asks for nothing again.
		await page.reload();
		await untilInPage(page, 'the list drawn again', () => document.querySelectorAll('#cl-sheet .cl-heading').length === 3);
		assert.deepEqual(await page.locator('#cl-chips .cl-chip-name').allTextContents(), ['Johto picks', 'Paldea picks']);
		assert.equal(await page.locator('#cl-show input:checked').getAttribute('value'), 'both');
		assert.equal(await page.locator('#cl-sort input:checked').getAttribute('value'), 'type');
		assert.equal(counts.types, 1, 'the types are on the phone after the first download');

		// A remove x takes a source off the list.
		await page.click('[aria-label="Remove Johto picks"]');
		await untilInPage(page, 'one source left', () => document.querySelectorAll('#cl-chips .cl-chip').length === 1);
		await untilInPage(page, 'Johto gone', () => !document.querySelector('#cl-sheet')?.textContent.includes('Cyndaquil'));
		await done();
	});

	test('with the energy types unreadable, every card goes under Type not known and the screen says so', {timeout: TEST_TIMEOUT}, async () => {
		const {done, page} = await open({net: {noTypes: true}});

		await seed(page, {wish: false});
		await page.goto(url('checklist/list/' + (await page.evaluate(async () => (await (await import('/pokemon-card-tracker/js/checklists.js')).listChecklists())[0].id))));
		await loaded(page);
		await page.locator('#cl-show label', {hasText: 'Both'}).click();
		await page.locator('#cl-sort label', {hasText: 'Type'}).click();
		await untilInPage(page, 'the heading', () => document.querySelectorAll('#cl-sheet .cl-heading').length === 1);
		assert.deepEqual((await lines(page))[0], '# Type not known');
		assert.match(await page.locator('#cl-status').textContent(), /energy types could not be downloaded/);
		await done();
	});

	test('Sort Set expands each missing Pokémon to its cards in the newest two series, found from the series list, and Not in these sets keeps the rest', {timeout: TEST_TIMEOUT}, async () => {
		const {counts, done, page} = await open();

		await seed(page, {wish: false});
		await page.goto(url('checklist'));
		await pick(page, 'lists', ['Johto picks', 'Paldea picks']);
		await loaded(page);
		await page.locator('#cl-sort label', {hasText: 'Set'}).click();
		await untilInPage(page, 'the set headings', () => document.querySelectorAll('#cl-sheet .cl-heading').length >= 3);
		assert.deepEqual(await lines(page), [
			'# Mega Evolution', '[ ] 001 Fuecoco · C', '[ ] 003 Quaxly · C',
			'# Scarlet & Violet', '[ ] 007 Fuecoco · C', '[ ] 008 Fuecoco ex · RR', '[ ] 020 Quaxly · C',
			'# Not in these sets', '[ ] #155 Cyndaquil', '[ ] #156 Quilava',
		]);
		assert.equal(await page.locator('#cl-sets').textContent(), 'Mega Evolution, Scarlet & Violet', 'the newest two series');
		// neo1 is read by the card index, for the owned Totodile, not by the expansion.
		assert.deepEqual([...new Set(counts.setCards)].filter((id) => id !== 'neo1').sort(), ['me01', 'sv01'], 'only the picked series\' sets are read for the expansion');
		await shot(page, 'checklist-sort-set');

		// Ticking the Sword & Shield series expands Cyndaquil into it; kept on the phone.
		await page.click('#cl-sets');
		await page.locator('#cl-set-options [data-series="swsh"]').check();
		await page.click('#cl-sets-done');
		await untilInPage(page, 'Sword & Shield heading', () => [...document.querySelectorAll('#cl-sheet .cl-heading')].some((node) => node.textContent === 'Sword & Shield'));
		assert.deepEqual((await lines(page)).slice(-4), ['# Sword & Shield', '[ ] 010 Cyndaquil · C', '# Not in these sets', '[ ] #156 Quilava']);
		await page.reload();
		await untilInPage(page, 'Sword & Shield after a reload', () => [...document.querySelectorAll('#cl-sheet .cl-heading')].some((node) => node.textContent === 'Sword & Shield'));
		assert.equal(await page.locator('#cl-sets').textContent(), 'Mega Evolution, Scarlet & Violet, Sword & Shield');
		await done();
	});

	test('a binder gives card rows for pockets that name a card and Pokémon rows for pockets that name only a Pokémon', {timeout: TEST_TIMEOUT}, async () => {
		const {done, page} = await open();
		const ids = await seed(page, {wish: false});

		await page.goto(url(`binders/${ids.album}`));
		await page.click('#binder-checklist');
		await page.waitForSelector('#cl-sheet');
		await loaded(page);
		assert.deepEqual(await page.locator('#cl-chips .cl-chip-name').allTextContents(), ['Album']);
		assert.deepEqual(await lines(page), ['# Pokémon', '[ ] #909 Fuecoco', '# Cards', '[ ] 020 Quaxly · SVI · C']);
		await page.locator('#cl-show label', {hasText: 'Both'}).click();
		assert.deepEqual((await lines(page)).filter((line) => line.startsWith('[x]')), ['[x] 081 Totodile · N1 · R'], 'the filled pocket is owned');
		await done();
	});

	test('the wishlist names its wished card after a missing Pokémon, whether or not it is a source, and the card is not listed twice', {timeout: TEST_TIMEOUT}, async () => {
		const {done, page} = await open();
		const ids = await seed(page);

		await page.goto(url(`binders/${ids.album}`));
		await page.click('#binder-checklist');
		await loaded(page);
		assert.deepEqual(await lines(page), ['# Pokémon', '[ ] #909 Fuecoco → Scarlet & Violet 008 Fuecoco ex', '# Cards', '[ ] 020 Quaxly · SVI · C']);
		assert.equal(await page.locator('#cl-chips .cl-chip').count(), 1, 'the wishlist is not a picked source');
		await shot(page, 'checklist-binder-wish');

		// Under Sort Set the wished card's set files it, with no expansion to every print.
		await page.locator('#cl-sort label', {hasText: 'Set'}).click();
		await untilInPage(page, 'the set headings', () => [...document.querySelectorAll('#cl-sheet .cl-heading')].some((node) => node.textContent === 'Scarlet & Violet'));
		assert.deepEqual(await lines(page), ['# Scarlet & Violet', '[ ] #909 Fuecoco → 008 Fuecoco ex', '[ ] 020 Quaxly · C']);
		await page.locator('#cl-sort label', {hasText: 'Number'}).click();

		// With the wishlist a source too, its card is the Pokémon row's, not a row of its own.
		await pick(page, 'wishlist', ['Wishlist']);
		await untilInPage(page, 'two sources', () => document.querySelectorAll('#cl-chips .cl-chip').length === 2);
		await settle(page);
		assert.deepEqual(await lines(page), ['# Pokémon', '[ ] #909 Fuecoco → Scarlet & Violet 008 Fuecoco ex', '# Cards', '[ ] 020 Quaxly · SVI · C']);
		await page.locator('[aria-label="Remove Album"]').click();
		await untilInPage(page, 'the wishlist alone', () => document.querySelectorAll('#cl-chips .cl-chip').length === 1);
		await untilInPage(page, 'its card as a row', () => document.querySelector('#cl-sheet .cl-row')?.dataset.text.startsWith('008 Fuecoco ex'));
		assert.deepEqual(await lines(page), ['[ ] 008 Fuecoco ex · SVI · RR']);
		await done();
	});

	test('Print shows only the sheet on paper, in the columns chosen, and Copy as text puts the list on the clipboard', {timeout: TEST_TIMEOUT}, async () => {
		const {done, page} = await open();

		await seed(page, {wish: false});
		await page.goto(url('checklist'));
		await pick(page, 'lists', ['Johto picks', 'Paldea picks']);
		await loaded(page);
		await page.locator('#cl-show label', {hasText: 'Both'}).click();
		await shot(page, 'checklist-preview');

		// The list reads on the phone: the app's text size, a box big enough to
		// see, one column, the whole list in the page's flow, nothing clipped,
		// and a line above it saying what the paper will be.
		const screenLayout = () => page.evaluate(() => {
			const sheetBox = document.querySelector('#cl-sheet').getBoundingClientRect();
			const rows = [...document.querySelectorAll('#cl-sheet .cl-row')];

			return {
				boxWidth: parseFloat(getComputedStyle(document.querySelector('.cl-box')).width),
				clipped: rows.filter((row) => row.scrollWidth > row.clientWidth + 1 || row.getBoundingClientRect().right > sheetBox.right + 1).length,
				columns: getComputedStyle(document.querySelector('.cl-cols')).columnCount,
				fontSize: parseFloat(getComputedStyle(document.querySelector('.cl-row')).fontSize),
				overflowX: document.documentElement.scrollWidth > window.innerWidth,
				previewFits: document.querySelector('#cl-preview').scrollHeight <= Math.ceil(document.querySelector('#cl-preview').getBoundingClientRect().height),
				rows: rows.length,
				sheetWidth: Math.round(sheetBox.width),
			};
		});
		const phone = await screenLayout();

		assert.equal(phone.rows, 6);
		assert.ok(phone.fontSize >= 15, `row text ${phone.fontSize}px is readable`);
		assert.ok(phone.boxWidth >= 16, 'the box glyph is big enough to see');
		assert.equal(phone.columns, 'auto', 'one column under 480 px, with no column layout at all');
		assert.equal(phone.clipped, 0, 'no row is cut off');
		assert.equal(phone.overflowX, false, 'no sideways scroll');
		assert.equal(phone.previewFits, true, 'no fixed-height box');
		assert.ok(phone.sheetWidth <= 390, 'the list is the screen\'s width, not an A4 sheet shrunk to it');
		assert.equal(await page.locator('#cl-printnote').textContent(), 'Prints on A4 in 4 columns (1 fits on this screen)');
		await page.locator('#cl-columns label', {hasText: /^2$/}).click();
		assert.equal(await page.locator('#cl-printnote').textContent(), 'Prints on A4 in 2 columns (1 fits on this screen)', 'the note follows the Columns choice');
		assert.equal((await screenLayout()).columns, 'auto', 'a phone still shows one column');
		await page.locator('#cl-columns label', {hasText: 'Auto'}).click();
		await page.setViewportSize({height: 844, width: 600});
		await untilInPage(page, 'two columns at 600 px', () => getComputedStyle(document.querySelector('.cl-cols')).columnCount === '2');
		assert.equal((await screenLayout()).columns, '2', 'two columns fit from 480 px');
		assert.equal(await page.locator('#cl-printnote').textContent(), 'Prints on A4 in 4 columns (2 fit on this screen)', 'the note follows the width');
		await page.setViewportSize({height: 844, width: 1000});
		await untilInPage(page, 'four columns at 1000 px', () => getComputedStyle(document.querySelector('.cl-cols')).columnCount === '4');
		assert.equal((await screenLayout()).columns, '4', 'a wide screen shows the columns chosen');
		assert.equal(await page.locator('#cl-printnote').textContent(), 'Prints on A4 in 4 columns');

		// Eric, 2026-12-10: 3 picked, then 4 and 2, stayed at 3 on screen.
		for (const choice of ['3', '4', '2']) {
			await page.locator('#cl-columns label', {hasText: new RegExp(`^${choice}$`)}).click();
			assert.equal((await screenLayout()).columns, choice, `the screen shows ${choice} columns`);
			assert.equal(await page.locator('#cl-sheet').getAttribute('data-columns'), choice);
		}

		await page.locator('#cl-columns label', {hasText: 'Auto'}).click();
		await page.setViewportSize(PHONE);
		await untilInPage(page, 'one column on the phone', () => getComputedStyle(document.querySelector('.cl-cols')).columnCount === 'auto');

		// Every row can be reached by scrolling the page, with the Print bar still in view.
		await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
		assert.ok(await page.evaluate(() => {
			const last = [...document.querySelectorAll('#cl-sheet .cl-row')].pop().getBoundingClientRect();
			const bar = document.querySelector('.cl-actions').getBoundingClientRect();

			return last.bottom <= bar.top + 1 && bar.bottom <= window.innerHeight + 1;
		}), 'the last row is above the Print bar');
		await page.screenshot({path: `${SHOTS}/checklist-preview-end.png`});

		await page.click('#cl-print');
		await untilInPage(page, 'window.print called', () => window.printed === 1);

		await page.emulateMedia({media: 'print'});

		const paper = await page.evaluate(() => ({
			bar: getComputedStyle(document.querySelector('.cl-actions')).display,
			columns: getComputedStyle(document.querySelector('.cl-cols')).columnCount,
			header: getComputedStyle(document.querySelector('.shell-top')).display,
			sheet: getComputedStyle(document.querySelector('#cl-sheet')).display,
			tabs: getComputedStyle(document.querySelector('.tabs')).display,
			title: getComputedStyle(document.querySelector('#cl-title')).display,
			padding: getComputedStyle(document.querySelector('#cl-sheet')).paddingLeft,
			rowSize: getComputedStyle(document.querySelector('.cl-row')).fontSize,
			rowWrap: getComputedStyle(document.querySelector('.cl-row')).whiteSpace,
			zoom: getComputedStyle(document.querySelector('.cl-preview')).zoom,
		}));

		// Paper is what it was: 10 pt in the chosen columns, 6 mm of padding, one line a row.
		assert.deepEqual(paper, {bar: 'none', columns: '4', header: 'none', padding: '22.6772px', rowSize: '13.3333px', rowWrap: 'nowrap', sheet: 'block', tabs: 'none', title: 'none', zoom: '1'});
		await page.emulateMedia({media: 'screen'});

		await page.click('#cl-copy');
		await untilInPage(page, 'the toast', () => document.querySelector('#toasts')?.textContent.includes('Checklist copied.'));
		assert.equal(await page.evaluate(() => navigator.clipboard.readText()), [
			'JOHTO PICKS + PALDEA PICKS (2 owned, 4 missing of 6)',
			'☐ #155 Cyndaquil',
			'☐ #156 Quilava',
			'☑ #158 Totodile',
			'☐ #909 Fuecoco',
			'☑ #910 Crocalor',
			'☐ #912 Quaxly',
		].join('\n'));
		await done();
	});

	test('the entry points open the screen with the source picked: a set page, a list, and the wishlist; the Lists tab opens it with none', {timeout: TEST_TIMEOUT}, async () => {
		const {done, page} = await open();
		const ids = await seed(page);

		await page.goto(url('sets/en/sv01'));
		await page.waitForSelector('#set-print');
		await page.click('#set-print');
		await loaded(page);
		assert.deepEqual(await page.locator('#cl-chips .cl-chip-name').allTextContents(), ['Scarlet & Violet']);
		assert.equal(new URL(page.url()).pathname, `${BASE}checklist/set/en/sv01`);
		assert.deepEqual((await lines(page)).slice(0, 2), ['[ ] 007 Fuecoco · SVI · C', '[ ] 008 Fuecoco ex · SVI · RR'], 'the set\'s cards, none owned');

		await page.goto(url(`lists/${ids.johto}`));
		await page.click('#print-list');
		await loaded(page);
		assert.deepEqual(await page.locator('#cl-chips .cl-chip-name').allTextContents(), ['Johto picks']);

		await page.goto(url('wishlist'));
		await page.click('#wishlist-print');
		await loaded(page);
		assert.deepEqual(await page.locator('#cl-chips .cl-chip-name').allTextContents(), ['Wishlist']);

		// The Lists tab: no source picked by it, so the ones kept are there.
		await page.goto(url('lists'));
		await page.click('#lists-print');
		await page.waitForSelector('#cl-sheet');
		assert.equal(new URL(page.url()).pathname, `${BASE}checklist`);
		assert.deepEqual(await page.locator('#cl-chips .cl-chip-name').allTextContents(), ['Wishlist']);
		await done();
	});

	test('a source that is gone is dropped and said so; a set can be searched in the Add a source sheet', {timeout: TEST_TIMEOUT}, async () => {
		const {done, page} = await open();

		await seed(page);
		await page.goto(url('checklist/binder/nobody'));
		await page.waitForSelector('#cl-sheet');
		await untilInPage(page, 'the gone source dropped', () => document.querySelectorAll('#cl-chips .cl-chip').length === 0);
		assert.match(await page.locator('#cl-status').textContent(), /no longer exists/);
		assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('cardTracker.checklistPrint')).sources), [], 'a deleted source is dropped from the saved choices');

		await page.click('#cl-add');
		await page.fill('#cl-search', 'neo');
		assert.deepEqual(await page.locator('#cl-options .cl-option-name').allTextContents(), ['Neo Genesis']);
		await page.locator('#cl-options .cl-option input').check();
		await page.click('#cl-picker-done');
		await loaded(page);
		assert.deepEqual(await lines(page), ['[ ] 072 Cyndaquil · N1 · C'], 'Totodile is owned, so it is not missing');
		await done();
	});
	test('a source that exists but could not be read is kept and marked, and read again next time; one that is gone is dropped', {timeout: TEST_TIMEOUT}, async () => {
		const net = {noSet: true};
		const {done, page} = await open({net});
		const ids = await seed(page, {wish: false});
		const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('cardTracker.checklistPrint')).sources);

		// A set that cannot be read (offline), picked beside a list that can.
		await page.goto(url(`checklist/list/${ids.johto}`));
		await loaded(page);
		await page.goto(url('checklist/set/en/sv01'));
		await untilInPage(page, 'the set chip', () => document.querySelectorAll('#cl-chips .cl-chip').length === 1);
		await untilInPage(page, 'the note', () => /could not be read now/.test(document.querySelector('#cl-status').textContent));
		assert.equal(await page.locator('#cl-chips .cl-chip[data-unread] .cl-chip-unread').textContent(), 'not read');
		assert.match(await page.locator('#cl-status').textContent(), /Some sources could not be read now; they are kept and read again next time\./);
		assert.equal(await page.locator('#cl-sheet .cl-row').count(), 0, 'its rows are left out');
		assert.match(await page.locator('#cl-sheet .cl-empty').textContent(), /None of the picked sources could be read now/);
		assert.deepEqual(await saved(), ['set:en:sv01'], 'the pick is kept');

		// Add the list beside it: the list's rows and counts come alone.
		await pick(page, 'lists', ['Johto picks']);
		await untilInPage(page, 'the list rows', () => document.querySelectorAll('#cl-sheet .cl-row').length === 2);
		assert.deepEqual(await saved(), ['set:en:sv01', `list:${ids.johto}`]);
		assert.equal(await page.locator('#cl-summary').textContent(), 'Johto picks: missing. 2 missing of 3.', 'the unread set is not in the counts or the name');
		assert.equal(await page.locator('#cl-chips .cl-chip[data-unread]').count(), 1);

		// Next time, with the network back, the set is read and the mark goes.
		net.noSet = false;
		await page.goto(url('checklist'));
		await untilInPage(page, 'the set read', () => document.querySelectorAll('#cl-sheet .cl-row').length > 3 && !document.querySelector('#cl-chips [data-unread]'));
		assert.deepEqual(await page.locator('#cl-chips .cl-chip-name').allTextContents(), ['Scarlet & Violet', 'Johto picks']);
		assert.doesNotMatch(await page.locator('#cl-status').textContent(), /could not be read now/);

		// A source that no longer exists is dropped, and the note says so.
		await page.evaluate(async (id) => {
			const lists = await import('/pokemon-card-tracker/js/checklists.js');
			const doc = await (await import('/pokemon-card-tracker/js/collection.js')).loadDocument();

			window.removed = (doc.goals || []).some((goal) => goal.id === id) && await lists.deleteChecklist(id);
		}, ids.johto);
		await page.reload();
		await untilInPage(page, 'the removed list dropped', () => document.querySelectorAll('#cl-chips .cl-chip').length === 1);
		assert.match(await page.locator('#cl-status').textContent(), /no longer exists/);
		assert.deepEqual(await saved(), ['set:en:sv01']);
		await done();
	});
});

// ------------------------------------------------------- Save as a list

// What the tracker holds, read back through the modules the screens use: the
// wanted and Got it wishlist cards, the collections with their live copies,
// and the custom lists.
const held = (page) => page.evaluate(async () => {
	const base = '/pokemon-card-tracker/js/';
	const lists = await import(`${base}checklists.js`);
	const collections = await import(`${base}collections.js`);
	const wishlist = await import(`${base}wishlist.js`);
	const doc = await (await import(`${base}collection.js`)).loadDocument();

	return {
		collections: (await collections.listCollections()).map((item) => ({copies: collections.collectionEntries(item, doc.cards || []).map((entry) => entry.card_id).sort(), kind: item.kind, name: item.name})),
		got: (await wishlist.listGotWishes()).map((item) => item.card_id).sort(),
		lists: (await lists.listChecklists()).filter((goal) => goal.kind === 'custom_pokemon').map((goal) => ({dex: goal.dex_list, name: goal.name})),
		wanted: (await wishlist.listWishlist()).map((item) => item.card_id).sort(),
	};
});

// The seed, and for Save as a list: Crocalor (ME 002) owned twice, a Got it
// wishlist item for Boss's Orders (SV 190) that no copy backs (so the set
// shows it missing), beside the wanted Fuecoco ex (SV 008).
async function seedSave(page) {
	const ids = await seed(page);

	await page.evaluate(async () => {
		const base = '/pokemon-card-tracker/js/';
		const collection = await import(`${base}collection.js`);
		const wishlist = await import(`${base}wishlist.js`);
		const item = await wishlist.addToWishlist('sv01-190', {catalog: 'international'});

		await collection.addCard({card_id: 'me01-002', catalog: 'international', language: 'en', language_source: 'manual'});
		await collection.mergeIntoLocal({wishlist: [wishlist.gotWish(item, 'no-copy-backs-this')]});
	});

	return ids;
}

const saveSheet = (page) => untilInPage(page, 'the Save as a list sheet', () => document.querySelector('#cl-save-sheet')?.open === true);

const partLines = (page) => page.locator('#cl-save-sheet .cl-save-part .cl-option-name').allTextContents();

const toastText = (page) => page.locator('#toasts .toast-text').last().textContent();

describe('Save as a list on the Checklist screen', () => {
	test('Pokémon rows make a custom list in Pokédex order, named after the sources, and Undo takes it away', {timeout: TEST_TIMEOUT}, async () => {
		const {done, page} = await open();

		await seedSave(page);
		await page.goto(url('checklist'));
		assert.equal(await page.locator('#cl-save').isDisabled(), true, 'nothing to save before a source is picked');
		await pick(page, 'lists', ['Johto picks', 'Paldea picks']);
		await loaded(page);
		assert.equal(await page.locator('#cl-save').isDisabled(), false);
		assert.equal(await page.locator('#cl-save').textContent(), 'Save as a list');

		// Sort Set expands the Pokémon on the sheet and changes nothing here:
		// the underlying rows are saved.
		await page.locator('#cl-sort label', {hasText: 'Set'}).click();
		await untilInPage(page, 'the set headings', () => document.querySelectorAll('#cl-sheet .cl-heading').length >= 3);
		await page.click('#cl-save');
		await saveSheet(page);
		assert.deepEqual(await partLines(page), ['A Pokémon list of 4'], 'only the part with something to save is shown');
		assert.equal(await page.locator('#cl-save-list').isChecked(), true);
		assert.equal(await page.inputValue('#cl-save-list-name'), 'Johto picks + Paldea picks');
		assert.equal(await page.getAttribute('#cl-save-list-name', 'maxlength'), '60');
		await untilInPage(page, 'the sheet has risen', () => document.querySelector('#cl-save-sheet').getBoundingClientRect().bottom <= window.innerHeight + 1 && document.getAnimations().length === 0);
		await page.screenshot({path: `${SHOTS}/save-sheet-list.png`});

		await page.click('#cl-save-go');
		await untilInPage(page, 'the toast', () => /Made the list/.test(document.querySelector('#toasts')?.textContent || ''));
		assert.equal(await toastText(page), 'Made the list Johto picks + Paldea picks.');
		assert.deepEqual((await held(page)).lists.filter((goal) => goal.name === 'Johto picks + Paldea picks'), [{dex: [155, 156, 909, 912], name: 'Johto picks + Paldea picks'}], 'Pokédex order, each once');
		assert.equal(await page.locator('#toasts .toast a').getAttribute('data-link').then((link) => link.startsWith('lists/')), true);

		await page.locator('#toasts .toast button', {hasText: 'Undo'}).click();
		await untilInPage(page, 'the undo toast', () => /Undone/.test(document.querySelector('#toasts')?.textContent || ''));
		assert.deepEqual((await held(page)).lists.map((goal) => goal.name), ['Johto picks', 'Paldea picks'], 'the list is gone again');
		await done();
	});

	test('missing cards go to the wishlist except those already there (wanted or Got it), owned cards to a collection of their copies, and Undo removes exactly those', {timeout: TEST_TIMEOUT}, async () => {
		const {done, page} = await open();

		await seedSave(page);
		assert.deepEqual((await held(page)).wanted, ['sv01-008']);
		assert.deepEqual((await held(page)).got, ['sv01-190']);

		await page.goto(url('checklist'));
		await pick(page, 'sets', ['Mega Evolution', 'Scarlet & Violet']);
		await loaded(page);
		await page.locator('#cl-show label', {hasText: 'Both'}).click();
		await page.click('#cl-save');
		await saveSheet(page);
		assert.deepEqual(await partLines(page), ['5 cards to your wishlist (2 already there)', 'A collection of 1 card (2 copies)']);
		assert.equal(await page.inputValue('#cl-save-collection-name'), 'Mega Evolution + Scarlet & Violet: owned');
		await untilInPage(page, 'the sheet has risen', () => document.querySelector('#cl-save-sheet').getBoundingClientRect().bottom <= window.innerHeight + 1 && document.getAnimations().length === 0);
		await page.screenshot({path: `${SHOTS}/save-sheet.png`});

		await page.click('#cl-save-go');
		await untilInPage(page, 'the toast', () => /Made/.test(document.querySelector('#toasts')?.textContent || ''));
		assert.equal(await toastText(page), 'Made 5 wishlist items and the collection Mega Evolution + Scarlet & Violet: owned.');
		assert.deepEqual(await page.locator('#toasts .toast a').evaluateAll((links) => links.map((link) => link.dataset.link.replace(/\/.*/, ''))), ['wishlist', 'collections']);

		const after = await held(page);

		assert.deepEqual(after.wanted, ['me01-001', 'me01-003', 'sv01-007', 'sv01-008', 'sv01-020', 'sv01-200'], 'the five new cards beside the wanted one');
		assert.deepEqual(after.got, ['sv01-190'], 'the Got it item stays Got it, and is not made a second item');
		assert.deepEqual(after.collections, [{copies: ['me01-002', 'me01-002'], kind: 'hand', name: 'Mega Evolution + Scarlet & Violet: owned'}], 'both copies of the owned card');
		await page.evaluate(() => window.scrollTo(0, 0));
		await page.screenshot({path: `${SHOTS}/save-toast.png`});

		await page.locator('#toasts .toast button', {hasText: 'Undo'}).click();
		await untilInPage(page, 'the undo toast', () => /Undone/.test(document.querySelector('#toasts')?.textContent || ''));

		const undone = await held(page);

		assert.deepEqual(undone.wanted, ['sv01-008'], 'only the five it added are gone');
		assert.deepEqual(undone.got, ['sv01-190']);
		assert.deepEqual(undone.collections, []);

		// A second save offers the wishlist items again (nothing is there now).
		await page.click('#cl-save');
		await saveSheet(page);
		assert.deepEqual(await partLines(page), ['5 cards to your wishlist (2 already there)', 'A collection of 1 card (2 copies)']);
		await done();
	});

	test('a part can be unticked, a name edited, and with nothing left to save the sheet cannot save', {timeout: TEST_TIMEOUT}, async () => {
		const {done, page} = await open();

		await seedSave(page);
		await page.goto(url('checklist'));
		await pick(page, 'lists', ['Johto picks']);
		await pick(page, 'sets', ['Mega Evolution']);
		await loaded(page);
		await page.locator('#cl-show label', {hasText: 'Both'}).click();
		await page.click('#cl-save');
		await saveSheet(page);
		assert.deepEqual(await partLines(page), ['A Pokémon list of 3', '2 cards to your wishlist', 'A collection of 1 card (2 copies)']);
		await page.uncheck('#cl-save-wishlist');
		await page.fill('#cl-save-list-name', '  Johto   and   more ');
		await page.uncheck('#cl-save-collection');
		assert.equal(await page.locator('#cl-save-collection-name').isDisabled(), true, 'an unticked part\'s name is off');
		await page.uncheck('#cl-save-list');
		assert.equal(await page.locator('#cl-save-go').isDisabled(), true, 'nothing ticked, nothing to save');
		await page.check('#cl-save-list');
		await page.click('#cl-save-go');
		await untilInPage(page, 'the toast', () => /Made/.test(document.querySelector('#toasts')?.textContent || ''));
		assert.equal(await toastText(page), 'Made the list Johto and more.');

		const after = await held(page);

		assert.deepEqual(after.lists.filter((goal) => goal.name === 'Johto and more'), [{dex: [155, 156, 158], name: 'Johto and more'}]);
		assert.equal(after.lists.length, 3, 'the two seeded lists and the new one');
		assert.deepEqual(after.wanted, ['sv01-008'], 'the wishlist part was unticked');
		assert.deepEqual(after.collections, []);
		await done();
	});

	test('with every missing card on the wishlist already the button is off and says why', {timeout: TEST_TIMEOUT}, async () => {
		const {done, page} = await open();

		await seedSave(page);
		await page.goto(url('checklist/wishlist'));
		await loaded(page);
		assert.deepEqual(await lines(page), ['[ ] 008 Fuecoco ex · SVI · RR']);
		assert.equal(await page.locator('#cl-save').isDisabled(), true);
		assert.equal(await page.locator('#cl-savenote').textContent(), 'Every missing card is on the wishlist already.');
		assert.equal(await page.locator('#cl-save').getAttribute('aria-describedby'), 'cl-savenote');
		await page.locator('#cl-show label', {hasText: 'Owned'}).click();
		await untilInPage(page, 'the Got it row', () => document.querySelectorAll('#cl-sheet .cl-row').length === 1);
		await idle(page);
		assert.equal(await page.locator('#cl-save').isDisabled(), true, 'the owned row has no copy on this phone to save');
		assert.equal(await page.locator('#cl-savenote').textContent(), 'No copy of the owned cards is on this phone to save.');
		await done();
	});

	for (const size of [{height: 844, width: 390}, {height: 740, width: 360}]) {
		test(`Print, Copy as text, and Save as a list share one row at ${size.width} x ${size.height}, nothing clipped`, {timeout: TEST_TIMEOUT}, async () => {
			const {done, page} = await open();

			await seed(page, {wish: false});
			await page.setViewportSize(size);
			await page.goto(url('checklist'));
			await pick(page, 'lists', ['Johto picks', 'Paldea picks']);
			await loaded(page);

			const bar = await page.evaluate(() => {
				const buttons = [...document.querySelectorAll('.cl-actions button')];

				return {
					clipped: buttons.filter((button) => button.scrollWidth > button.clientWidth).map((button) => button.textContent),
					height: buttons.map((button) => Math.round(button.getBoundingClientRect().height)),
					labels: buttons.map((button) => button.textContent),
					overflowX: document.documentElement.scrollWidth > window.innerWidth,
					right: Math.max(...buttons.map((button) => button.getBoundingClientRect().right)),
					tops: [...new Set(buttons.map((button) => Math.round(button.getBoundingClientRect().top)))],
					widths: buttons.map((button) => Math.round(button.getBoundingClientRect().width)),
				};
			});

			assert.equal(bar.labels.length, 3);
			assert.equal(bar.tops.length, 1, `one row: ${JSON.stringify(bar)}`);
			assert.deepEqual(bar.clipped, [], `no label is cut off: ${JSON.stringify(bar)}`);
			assert.ok(bar.right <= size.width, 'inside the screen');
			assert.equal(bar.overflowX, false);
			assert.ok(bar.height.every((height) => height >= 44), 'a thumb can hit each');
			await page.evaluate(() => document.querySelector('#cl-summary').scrollIntoView({block: 'start'}));
			await page.screenshot({path: `${SHOTS}/save-bar-${size.width}.png`});
			await done();
		});
	}
});

