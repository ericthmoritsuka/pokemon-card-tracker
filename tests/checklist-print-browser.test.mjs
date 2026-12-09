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
const lines = (page) => page.evaluate(() => [...document.querySelectorAll('#cl-sheet .cl-cols > *')].map((node) => (node.matches('.cl-heading')
	? `# ${node.textContent}`
	: `${node.dataset.state === 'owned' ? '[x]' : '[ ]'} ${node.dataset.text}`)));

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

const loaded = (page) => untilInPage(page, 'the list drawn', () => document.querySelector('#cl-status')?.textContent === '' && document.querySelectorAll('#cl-sheet .cl-row').length > 0 && document.querySelector('#cl-sheet .cl-empty') === null);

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

		// The preview fits a 390 px phone with no sideways scroll.
		assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'no horizontal scroll');
		assert.ok(await page.evaluate(() => document.querySelector('#cl-sheet').getBoundingClientRect().width <= window.innerWidth), 'the sheet is shrunk to the screen');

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
			zoom: getComputedStyle(document.querySelector('.cl-preview')).zoom,
		}));

		assert.deepEqual(paper, {bar: 'none', columns: '4', header: 'none', sheet: 'block', tabs: 'none', title: 'none', zoom: '1'});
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
		assert.match(await page.locator('#cl-status').textContent(), /left out/);

		await page.click('#cl-add');
		await page.fill('#cl-search', 'neo');
		assert.deepEqual(await page.locator('#cl-options .cl-option-name').allTextContents(), ['Neo Genesis']);
		await page.locator('#cl-options .cl-option input').check();
		await page.click('#cl-picker-done');
		await loaded(page);
		assert.deepEqual(await lines(page), ['[ ] 072 Cyndaquil · N1 · C'], 'Totodile is owned, so it is not missing');
		await done();
	});
});
