// Browser test: screens holding a Pokémon still waiting on its Pokédex
// number (a TCGdex record with no dexId) stay still once drawn. A screen
// that reads the card details again whenever a pass reports something
// "new" redrew without end (Eric's blinking collection, 2026-12-04;
// js/catalog.js changedDetailRecords). Each test opens one screen, lets it
// settle, then counts tiles, pockets, and pictures put into the page over
// five idle seconds, and the TCGdex requests made meanwhile.
//
// Run: PLAYWRIGHT=/path/to/node_modules/playwright node --test tests/reload-loops-browser.test.mjs

import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {after, before, describe, test} from 'node:test';

import {fakePokeApi} from './fake-pokeapi.mjs';
import {BASE, CARDS, COPIES, fakeServices, indexRecords, seed} from './my-cards-fixtures.mjs';
import {startPagesServer} from './pages-server.mjs';

const require = createRequire(import.meta.url);
const {chromium} = require(process.env.PLAYWRIGHT || 'playwright');

const TIMEOUT = {timeout: 20000};
const at = (day) => `2026-09-${String(day).padStart(2, '0')}T12:00:00.000Z`;

// Mew new: a Pokémon TCGdex lists with no dexId yet, so it stays pending.
const MEW = {catalog: 'international', category: 'Pokemon', dexId: [], id: 'tsa1-201', market: 3, names: {en: 'Mew new'}, rarity: 'Rare', set: CARDS[0].set, types: ['Psychic']};
const ALL_CARDS = [...CARDS, MEW];
const copy = (id, cardId, fields = {}) => ({card_id: cardId, catalog: 'international', created_at: at(Number(id.slice(2))), deleted_at: null, id, language: 'en', language_source: 'manual', updated_at: at(Number(id.slice(2))), variant_id: null, ...fields});
const ALL_COPIES = [...COPIES.map((entry) => (entry.id === 'c-04' ? {...entry, is_favorite: true} : entry)), copy('c-14', 'tsa1-201', {is_favorite: true})];

const COLLECTIONS = [
	{created_at: at(1), deleted_at: null, entry_ids: {}, id: 'sc-rule', kind: 'rule', name: 'star cards', rule: {favorite: true}, updated_at: at(1)},
	{created_at: at(1), deleted_at: null, entry_ids: {'c-04': at(1), 'c-14': at(1)}, id: 'sc-hand', kind: 'hand', name: 'picked', rule: null, updated_at: at(1)},
];
const GOALS = [{created_at: at(1), deleted_at: null, dex_list: [4, 6, 151], hand_ticks: {}, id: 'list-1', kind: 'custom_pokemon', name: 'Test list', target: null, updated_at: at(1)}];

const binder = (id, rule) => ({art: [], cols: 3, cover_color: '#1b1b1f', created_at: at(1), deleted_at: null, id, name: id, notes: '', page_count: 1, rows: 3, rule, slots: [], snapshot: null, updated_at: at(1)});
const BINDERS = [
	binder('b-filter', {order: 'dex', source: {filter: {type: ['Psychic']}, kind: 'filter'}}),
	binder('b-rulecol', {order: 'dex', source: {id: 'sc-rule', kind: 'collection'}}),
	binder('b-handcol', {order: 'dex', source: {id: 'sc-hand', kind: 'collection'}}),
	binder('b-check', {order: 'dex', source: {id: 'list-1', kind: 'checklist'}}),
];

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

async function phone() {
	const context = await browser.newContext({serviceWorkers: 'block', viewport: {height: 844, width: 390}});

	await fakeServices(context, {cards: ALL_CARDS});
	await fakePokeApi(context);

	const page = await context.newPage();
	const errors = [];
	const asked = [];

	page.on('pageerror', (err) => errors.push(err.message));
	page.on('request', (request) => {
		if (request.url().includes('api.tcgdex.net')) {
			asked.push(request.url());
		}
	});
	await seed(page, server.origin, {binders: BINDERS, copies: ALL_COPIES, index: indexRecords(ALL_CARDS)});
	await page.evaluate(async ({collections, goals}) => {
		const {mergeIntoLocal} = await import(`${location.origin}/pokemon-card-tracker/js/collection.js`);

		await mergeIntoLocal({collections, goals});
	}, {collections: COLLECTIONS, goals: GOALS});

	return {asked, context, errors, page};
}

// Opens path, waits for ready, settles, then counts insertions for 5 s.
async function idleCount(path, ready) {
	const {asked, context, errors, page} = await phone();

	await page.goto(url(path));
	await page.waitForSelector(ready, TIMEOUT);
	await page.waitForTimeout(3000);
	await page.evaluate(() => {
		window.__added = 0;
		new MutationObserver((list) => {
			for (const record of list) {
				for (const node of record.addedNodes) {
					if (node.nodeType === 1 && (node.matches('.tile, .pocket, img') || node.querySelector('.tile, .pocket, img'))) {
						window.__added++;
					}
				}
			}
		}).observe(document.body, {childList: true, subtree: true});
	});

	const before = asked.length;

	await page.waitForTimeout(5000);

	const added = await page.evaluate(() => window.__added);

	console.log(`    ${path}: added while idle ${added}, TCGdex requests while idle ${asked.length - before}`);
	await context.close();

	return {added, errors};
}

describe('Screens holding a Pokémon with no Pokédex number yet stay still once drawn', () => {
	for (const [path, ready] of [
		['binders/b-filter', '#binder-spread .bs-page'],
		['binders/b-rulecol', '#binder-spread .bs-page'],
		['binders/b-handcol', '#binder-spread .bs-page'],
		['binders/b-check', '#binder-spread .bs-page'],
		['binders', 'main'],
		['collections/sc-rule', '.card-grid .tile'],
		['collections/sc-hand', '.card-grid .tile'],
		['cards', '.tile'],
		['pokemon', 'main'],
		['pokemon/151', 'main'],
		['sets', 'main'],
		['sets/tsa1', 'main'],
		['goals/list-1', 'main'],
		['lists', 'main'],
		['wishlist', 'main'],
	]) {
		test(path, async () => {
			const {added, errors} = await idleCount(path, ready);

			assert.equal(added, 0, 'the screen redrew while nothing changed');
			assert.deepEqual(errors, []);
		});
	}
});
