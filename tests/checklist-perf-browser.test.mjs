// A measurement, not a check: how fast and how smooth the printable checklist
// screen (js/checklist-print-view.js, js/checklist-sources.js,
// js/checklist-print.js) is on a phone-sized screen with the CPU slowed 4x,
// against data about the size of the owner's own: a catalog of 20 sets of 150
// cards (3,000 cards, every Pokémon on several of them), 1,500 owned copies,
// the Johto and Unova region lists, a 50-card wishlist, and a binder.
//
// It is skipped unless CHECKLIST_PERF=1, so the normal suite does not pay for
// it. It never fails on slowness: the only assertions are that the rows
// appear. It prints one table and writes the same table to
// $CHECKLIST_PERF_OUT (default /tmp/checklist-perf.txt).
//
// Every interaction is measured in the page, from the tap's own time stamp:
//   feedback  the first frame painted after the tap (the radio ticks, or the
//             busy text shows). A screen that blocks on the tap paints nothing
//             until it is done, so this is the "it does not respond" number.
//   busy      when "Reading..." was first put in the status line, if it was.
//   done      the last change to the screen, painted, with nothing more
//             changing for 400 ms and no "Reading..." left.
//   longest   the longest main-thread task (PerformanceObserver "longtask",
//             over 50 ms) that overlapped the interaction; total is the sum of
//             every such task and count how many there were.
// The first row of each run is the page load itself, timed from the start of
// navigation, so it includes starting the app.
//
// Each chain runs twice in one browser context: cold (the card list, the
// energy types, and the sets are downloaded, from fakes that answer at once,
// so the network is free and only the work on the phone shows), and warm (a
// fresh page load with all of that kept on the phone, as on every later visit).
//
// Run: CHECKLIST_PERF=1 PLAYWRIGHT=/path/to/node_modules/playwright node --test --test-concurrency=1 tests/checklist-perf-browser.test.mjs

import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {after, before, describe, test} from 'node:test';

import {REAL, fakePokeApi} from './fake-pokeapi.mjs';
import {fakeRates} from './fake-rates.mjs';
import {startPagesServer} from './pages-server.mjs';

const require = createRequire(import.meta.url);

const BASE = '/pokemon-card-tracker/';
const PHONE = {height: 844, width: 390};
const CPU_RATE = 4;
const OUT = process.env.CHECKLIST_PERF_OUT || '/tmp/checklist-perf.txt';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const TEST_TIMEOUT = 900000;
const FINISH_TIMEOUT = 120000;
const PREFS_KEY = 'cardTracker.checklistPrint';

// ----------------------------------------------------------- the catalog

// A small seeded generator, so every run measures the same data.
function seeded(seed) {
	let state = seed >>> 0;

	return () => {
		state = (state + 0x6D2B79F5) >>> 0;

		let t = state;

		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);

		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

const rand = seeded(20261210);
const pickOne = (list) => list[Math.floor(rand() * list.length)];

function shuffled(list) {
	const copy = [...list];

	for (let i = copy.length - 1; i > 0; i--) {
		const j = Math.floor(rand() * (i + 1));

		[copy[i], copy[j]] = [copy[j], copy[i]];
	}

	return copy;
}

const MAX_DEX = 1025;
const CARDS_PER_SET = 150;
const TRAINERS_PER_SET = 12;
const ENERGIES_PER_SET = 6;
const POKEMON_PER_SET = CARDS_PER_SET - TRAINERS_PER_SET - ENERGIES_PER_SET;
const TYPES = ['Grass', 'Fire', 'Water', 'Lightning', 'Psychic', 'Fighting', 'Darkness', 'Metal', 'Dragon', 'Colorless', 'Fairy'];
const RARITIES = ['Common', 'Common', 'Uncommon', 'Uncommon', 'Rare', 'Double rare', 'Illustration rare', 'Ultra Rare'];

// Oldest first; each series is newest first in SERIES below.
const SET_IDS = ['bw1', 'bw2', 'xy1', 'xy2', 'xy3', 'sm1', 'sm2', 'sm3', 'swsh1', 'swsh2', 'swsh3', 'swsh4', 'swsh5', 'sv01', 'sv02', 'sv03', 'sv04', 'sv05', 'me01', 'me02'];
const SERIES = [
	{id: 'me', name: 'Mega Evolution'},
	{id: 'sv', name: 'Scarlet & Violet'},
	{id: 'swsh', name: 'Sword & Shield'},
	{id: 'sm', name: 'Sun & Moon'},
	{id: 'xy', name: 'XY'},
	{id: 'bw', name: 'Black & White'},
];

const dateOf = (index) => {
	const month = (3 + (index * 9)) % 12;
	const year = 2011 + Math.floor((3 + (index * 9)) / 12);

	return `${year}-${String(month + 1).padStart(2, '0')}-15`;
};

const SETS = Object.fromEntries(SET_IDS.map((id, index) => [id, {date: dateOf(index), name: `${SERIES.find((serie) => id.startsWith(serie.id)).name} ${id.replace(/^[a-z]+/, '')}`, serie: SERIES.find((serie) => id.startsWith(serie.id)).id}]));

const setOf = (id) => id.slice(0, id.lastIndexOf('-'));

// Every Pokémon is dealt out in shuffled rounds, so each has two or three
// cards, usually in different sets.
function generateCards() {
	const needed = SET_IDS.length * POKEMON_PER_SET;
	const deal = [];

	while (deal.length < needed) {
		deal.push(...shuffled(Array.from({length: MAX_DEX}, (_, i) => i + 1)));
	}

	const cards = [];
	let at = 0;

	SET_IDS.forEach((setId, setIndex) => {
		for (let n = 1; n <= CARDS_PER_SET; n++) {
			const id = `${setId}-${String(n).padStart(3, '0')}`;

			if (n <= POKEMON_PER_SET) {
				const dex = deal[at++];
				const name = (REAL[dex] && REAL[dex].en) || `Testmon ${dex}`;

				cards.push({category: 'Pokemon', dex: [dex], id, name: n % 9 === 0 ? `${name} ex` : name, rarity: RARITIES[n % RARITIES.length], types: [TYPES[((dex * 7) + (setIndex * 3) + n) % TYPES.length]]});
			}
			else if (n <= POKEMON_PER_SET + TRAINERS_PER_SET) {
				cards.push({category: 'Trainer', dex: null, id, name: `Trainer ${n}`, rarity: RARITIES[n % 4], types: null});
			}
			else {
				cards.push({category: 'Energy', dex: null, id, name: `Basic Energy ${n}`, rarity: 'Common', types: null});
			}
		}
	});

	return cards;
}

const CARDS = generateCards();
const CARD_BY_ID = new Map(CARDS.map((card) => [card.id, card]));
const CARDS_BY_SET = new Map(SET_IDS.map((id) => [id, CARDS.filter((card) => setOf(card.id) === id)]));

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
	cardCount: {official: CARDS_PER_SET, total: CARDS_PER_SET},
	cards: CARDS_BY_SET.get(id).map((card) => ({id: card.id, image: null, localId: cardBody(card).localId, name: card.name})),
	id,
	name: SETS[id].name,
	releaseDate: SETS[id].date,
	serie: {id: SETS[id].serie, name: SERIES.find((serie) => serie.id === SETS[id].serie).name},
});

// The answers that are the same every time, written out once.
const DEX_MAP_BODY = JSON.stringify({data: {cards: CARDS.map((card) => ({dexId: card.dex, id: card.id}))}});
const TYPES_BODY = JSON.stringify({data: {cards: CARDS.map((card) => ({category: card.category, id: card.id, types: card.types}))}});
const SETS_BODY = JSON.stringify({data: {sets: Object.entries(SETS).map(([id, set]) => ({cardCount: {official: CARDS_PER_SET, total: CARDS_PER_SET}, id, name: set.name, releaseDate: set.date, serie: {id: set.serie}}))}});
const SET_CARDS_BODIES = new Map();

const setCardsBody = (id) => {
	if (!SET_CARDS_BODIES.has(id)) {
		SET_CARDS_BODIES.set(id, JSON.stringify({data: {cards: CARDS_BY_SET.get(id).map((card) => ({...cardBody(card), dexId: card.dex}))}}));
	}

	return SET_CARDS_BODIES.get(id);
};

// ------------------------------------------------------- the owner's data

const REGIONS = {johto: [152, 251], unova: [494, 649]};
const inRegions = (dex) => Object.values(REGIONS).some(([first, last]) => dex >= first && dex <= last);
const pokemonCards = CARDS.filter((card) => card.category === 'Pokemon');

// 1,200 different cards, more than half from six sets the owner favors, and
// 300 more copies of cards already held.
function ownedCopies() {
	const favored = shuffled(SET_IDS).slice(0, 6).flatMap((id) => CARDS_BY_SET.get(id));
	const held = new Set();

	while (held.size < 1200) {
		held.add((rand() < 0.55 ? pickOne(favored) : pickOne(CARDS)).id);
	}

	const distinct = [...held];

	return {copies: [...distinct, ...Array.from({length: 300}, () => pickOne(distinct))], distinct};
}

const OWNED = ownedCopies();
const OWNED_SET = new Set(OWNED.distinct);
const ownedDex = new Set(OWNED.distinct.flatMap((id) => CARD_BY_ID.get(id).dex || []));
const regionDex = Object.values(REGIONS).flatMap(([first, last]) => Array.from({length: last - first + 1}, (_, i) => first + i));

// 25 wished cards for Pokémon in the two regions and 25 elsewhere, none owned.
const WISHES = [
	...shuffled(pokemonCards.filter((card) => !OWNED_SET.has(card.id) && inRegions(card.dex[0]))).slice(0, 25),
	...shuffled(pokemonCards.filter((card) => !OWNED_SET.has(card.id) && !inRegions(card.dex[0]))).slice(0, 25),
].map((card) => card.id);

const MISSING_POKEMON = regionDex.filter((dex) => !ownedDex.has(dex));
const NEWEST_TWO_SERIES = new Set(['me', 'sv']);
const EXPANSION_CARDS = pokemonCards.filter((card) => MISSING_POKEMON.includes(card.dex[0]) && NEWEST_TWO_SERIES.has(SETS[setOf(card.id)].serie)).length;

const FIXTURE = `Fixture: ${CARDS.length.toLocaleString('en-US')} cards in ${SET_IDS.length} sets, ${OWNED.copies.length.toLocaleString('en-US')} owned copies (${OWNED.distinct.length.toLocaleString('en-US')} different cards), `
	+ `Johto + Unova ${regionDex.length} Pokémon of which ${MISSING_POKEMON.length} missing, ${WISHES.length} wished cards, `
	+ `${EXPANSION_CARDS} cards in the newest two series for the missing Pokémon (what Sort Set expands to).`;

// ------------------------------------------------------------- harness

let server;
let browser;

const url = (path = '') => `${server.origin}${BASE}${path}`;

// Fakes every outside service, as tests/checklist-print-browser.test.mjs does,
// from the catalog above.
async function fakeServices(context) {
	await context.route(/fonts\.(googleapis|gstatic)\.com/, (route) => route.abort());
	await context.route('https://api.tcgdex.net/**', (route) => {
		const request = route.request();
		const target = new URL(request.url());
		const path = target.pathname.replace(/^\/v2\//, '');
		const json = (body) => route.fulfill({body, contentType: 'application/json', status: 200});
		const reply = (data) => json(JSON.stringify(data));

		if (path === 'graphql') {
			const {query} = JSON.parse(request.postData() || '{}');

			if (query === '{ cards { id dexId } }') {
				return json(DEX_MAP_BODY);
			}

			if (query === '{ cards { id types category } }') {
				return json(TYPES_BODY);
			}

			if (/^\{ sets /.test(query)) {
				return json(SETS_BODY);
			}

			const bySet = /filters: \{id: "([^"]+)-"\}/.exec(query);

			if (bySet && CARDS_BY_SET.has(bySet[1])) {
				return json(setCardsBody(bySet[1]));
			}

			return route.fulfill({body: '{"errors":[{"message":"not faked"}]}', contentType: 'application/json', status: 400});
		}

		if (path === 'en/series') {
			return reply(SERIES);
		}

		if (path === 'en/sets') {
			return reply([...SET_IDS].sort((a, b) => (SETS[a].date < SETS[b].date ? 1 : -1)).map((id) => ({id})));
		}

		const serie = /^en\/series\/([^/]+)$/.exec(path);

		if (serie) {
			const found = SERIES.find((one) => one.id === serie[1]);
			const own = Object.entries(SETS).filter(([, set]) => set.serie === found.id);

			return reply({...found, releaseDate: own.map(([, set]) => set.date).sort()[0], sets: own.map(([id, set]) => ({cardCount: {official: CARDS_PER_SET, total: CARDS_PER_SET}, id, name: set.name}))});
		}

		const set = /^en\/sets\/([^/]+)$/.exec(path);

		if (set && SETS[set[1]]) {
			return reply(setBody(set[1]));
		}

		const card = /^en\/cards\/([^/]+)$/.exec(path);

		if (card && CARD_BY_ID.has(card[1])) {
			return reply(cardBody(CARD_BY_ID.get(card[1])));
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
	await fakePokeApi(context, {});
}

// Runs in every page from the first byte: the long-task observer, and a
// watcher that records when the screen changes and when each change is
// painted (a frame, then a task after it). window.__perf.arm() starts an
// interaction; window.__perf.state() says whether it is finished.
function instrument() {
	const BUSY = /Reading|Downloading/;
	const QUIET_MS = 400;
	const perf = {
		busyAt: null,
		feedbackAt: null,
		firstStatus: null,
		last: 0,
		longtasks: [],
		mutations: 0,
		paintedAt: 0,
		paintedFor: 0,
		seq: 0,
		statusPainted: null,
		t0: null,
	};
	const afterPaint = (callback) => requestAnimationFrame(() => setTimeout(callback));

	window.__perf = perf;

	try {
		new PerformanceObserver((list) => {
			for (const entry of list.getEntries()) {
				perf.longtasks.push({duration: entry.duration, start: entry.startTime});
			}
		}).observe({buffered: true, type: 'longtask'});
	}
	catch {
		// No long task entries here: the long-task columns read 0.
	}

	new MutationObserver(() => {
		const now = performance.now();
		const status = document.querySelector('#cl-status');
		const seq = ++perf.seq;

		perf.last = now;
		perf.mutations++;

		if (perf.firstStatus === null && status && status.textContent) {
			perf.firstStatus = now;
			afterPaint(() => {
				perf.statusPainted = performance.now();
			});
		}

		if (perf.t0 !== null && perf.busyAt === null && status && BUSY.test(status.textContent)) {
			perf.busyAt = now;
		}

		afterPaint(() => {
			perf.paintedAt = performance.now();
			perf.paintedFor = seq;
		});
	}).observe(document, {attributeFilter: ['data-columns'], attributes: true, characterData: true, childList: true, subtree: true});

	// The first click of an interaction (a label also sends one to its input).
	document.addEventListener('click', (event) => {
		if (perf.armed && perf.t0 === null) {
			perf.t0 = event.timeStamp;
			afterPaint(() => {
				perf.feedbackAt = performance.now();
			});
		}
	}, true);

	perf.arm = () => {
		perf.armed = true;
		perf.busyAt = null;
		perf.feedbackAt = null;
		perf.last = performance.now();
		perf.mutations = 0;
		perf.t0 = null;
	};

	perf.state = (nav) => {
		const now = performance.now();
		const status = document.querySelector('#cl-status');
		const sheet = document.querySelector('#cl-sheet');
		const start = nav ? 0 : perf.t0;
		const quiet = start !== null && perf.mutations > 0 && perf.paintedFor === perf.seq && now - perf.last > QUIET_MS;
		// A sheet that says it is still being arranged (aria-busy) is not done.
		const busy = !status || BUSY.test(status.textContent) || (sheet && sheet.getAttribute('aria-busy') === 'true');

		if (!quiet || busy || !sheet) {
			return {ready: false};
		}

		const entries = perf.longtasks.filter((task) => task.start + task.duration > start && task.start < perf.paintedAt);

		return {
			busy: nav ? (perf.firstStatus === null ? null : perf.firstStatus - start) : (perf.busyAt === null ? null : perf.busyAt - start),
			count: entries.length,
			done: perf.paintedAt - start,
			feedback: nav ? (perf.statusPainted === null ? null : perf.statusPainted - start) : (perf.feedbackAt === null ? null : perf.feedbackAt - start),
			longest: entries.reduce((most, task) => Math.max(most, task.duration), 0),
			ready: true,
			rows: sheet.querySelectorAll('.cl-row').length,
			total: entries.reduce((sum, task) => sum + task.duration, 0),
		};
	};
}

async function open() {
	const context = await browser.newContext({serviceWorkers: 'block', viewport: PHONE});

	await fakeServices(context);

	const page = await context.newPage();
	const errors = [];

	page.on('pageerror', (err) => errors.push(String(err)));
	await page.addInitScript(instrument);
	await page.addInitScript(() => {
		window.print = () => {};
	});
	await page.goto(url('cards'));
	await page.waitForSelector('#cards-empty');

	return {context, errors, page};
}

// The owner's document, written through the modules the screens use, in the
// fewest saves.
const seed = (page) => page.evaluate(async ({copies, wishes}) => {
	const base = '/pokemon-card-tracker/js/';
	const binders = await import(`${base}binders.js`);
	const checklists = await import(`${base}checklists.js`);
	const collection = await import(`${base}collection.js`);
	const wishlist = await import(`${base}wishlist.js`);

	await collection.addCards(copies.map((card_id) => ({card_id, catalog: 'international', language: 'en', language_source: 'manual'})));

	const johto = await checklists.createChecklist({kind: 'region', target: 'johto'});
	const unova = await checklists.createChecklist({kind: 'region', target: 'unova'});

	await wishlist.addCardsToWishlist(wishes.map((cardId) => ({cardId, catalog: 'international'})));

	// A binder for the Johto list: one pocket for each of its 100 Pokémon.
	const album = await binders.createBinder({cols: 4, cover_color: '#1d2e60', name: 'Johto binder', page_count: 7, rows: 4});
	const pockets = Array.from({length: 100}, (_, i) => ({page: Math.floor(i / 16) + 1, position: (i % 16) + 1, want: {card_id: null, catalog: null, dex: 152 + i, image: null, name: `Pokémon ${152 + i}`, variant_id: null}}));

	await binders.changeBinders((doc) => binders.layOutWants(doc.binders, {binderId: album.id, pockets}));

	return {album: album.id, johto: johto.id, unova: unova.id};
}, {copies: OWNED.copies, wishes: WISHES});

const setPrefs = (page, prefs) => page.evaluate(([key, value]) => localStorage.setItem(key, JSON.stringify(value)), [PREFS_KEY, {columns: 'auto', inSets: null, show: 'missing', sort: 'number', ...prefs}]);

// Loads the checklist fresh and reads the timings of the load itself.
async function timedLoad(page, label) {
	await page.goto(url('checklist'), {waitUntil: 'commit'});

	return {label, ...await finish(page, {nav: true})};
}

// Taps a control and reads the timings of what follows.
async function tap(page, label, locator) {
	await page.evaluate(() => window.__perf.arm());
	await locator.click();

	return {label, ...await finish(page, {nav: false})};
}

async function finish(page, {nav}) {
	const end = Date.now() + FINISH_TIMEOUT;

	for (;;) {
		try {
			const state = await page.evaluate((isNav) => window.__perf.state(isNav), nav);

			if (state.ready) {
				return state;
			}
		}
		catch (err) {
			// A load in progress loses the context: the next poll reads the new page.
			if (!/Execution context was destroyed|Cannot find context|because of a navigation/i.test(err.message)) {
				throw err;
			}
		}

		if (Date.now() >= end) {
			return {done: null, feedback: null, longest: null, rows: 0, timedOut: true, total: null};
		}

		await page.waitForTimeout(150);
	}
}

const choose = (page, group, text) => page.locator(`#cl-${group} label`, {hasText: text});

// What the owner does after opening the list: the steps run in order on the
// page as it is.
const STEPS = {
	both: (page) => tap(page, 'Show Both', choose(page, 'show', 'Both')),
	columns: (page, count) => tap(page, `Columns ${count}`, choose(page, 'columns', new RegExp(`^${count}$`))),
	set: (page) => tap(page, 'Sort Set', choose(page, 'sort', 'Set')),
	type: (page) => tap(page, 'Sort Type', choose(page, 'sort', 'Type')),
};

const results = [];

// One chain, cold and then warm, in one browser context.
async function measure(name, prefsOf, steps) {
	const {context, errors, page} = await open();
	const ids = await seed(page);
	const prefs = prefsOf(ids);
	const cdp = await context.newCDPSession(page);

	await cdp.send('Emulation.setCPUThrottlingRate', {rate: CPU_RATE});

	for (const run of ['cold', 'warm']) {
		await setPrefs(page, prefs);

		const rows = [await timedLoad(page, 'Open the list')];

		for (const step of steps) {
			rows.push(await step(page));
		}

		for (const row of rows) {
			results.push({chain: name, run, ...row});
		}

		assert.ok(rows[0].rows > 0, `${name} (${run}): the list shows its rows`);

		for (const row of rows) {
			assert.ok(row.rows > 0, `${name} (${run}): rows after ${row.label}`);
		}
	}

	if (errors.length) {
		results.push({chain: name, errors: errors.slice(0, 3), label: 'page errors', run: 'both', rows: 0});
	}

	await cdp.send('Emulation.setCPUThrottlingRate', {rate: 1});
	await context.close();
}

const ms = (value) => (value === null || value === undefined ? '-' : String(Math.round(value)));

function table() {
	const header = ['Chain', 'Run', 'Step', 'Feedback ms', 'Busy text ms', 'Done ms', 'Longest task ms', 'Total long-task ms', 'Tasks', 'Rows'];
	const body = results.filter((row) => !row.errors).map((row) => [row.chain, row.run, row.label + (row.timedOut ? ' (timed out)' : ''), ms(row.feedback), ms(row.busy), ms(row.done), ms(row.longest), ms(row.total), ms(row.count), String(row.rows)]);
	const widths = header.map((cell, i) => Math.max(cell.length, ...body.map((row) => row[i].length)));
	const line = (row) => row.map((cell, i) => (i < 3 ? cell.padEnd(widths[i]) : cell.padStart(widths[i]))).join('  ');
	const errors = results.filter((row) => row.errors).map((row) => `${row.chain}: page errors ${JSON.stringify(row.errors)}`);

	return [
		`CPU throttled ${CPU_RATE}x, ${PHONE.width} x ${PHONE.height}. Feedback: tap to the first frame painted. Busy text: tap to "Reading..." in the status line. Done: tap to the last change, painted. For "Open the list" the clock starts at navigation.`,
		FIXTURE,
		'',
		line(header),
		line(widths.map((width) => '-'.repeat(width))),
		...body.map(line),
		...errors,
	].join('\n');
}

describe('The Checklist screen performance', {skip: process.env.CHECKLIST_PERF === '1' ? false : 'a measurement: set CHECKLIST_PERF=1 to run it'}, () => {
	before(async () => {
		const {chromium} = require(process.env.PLAYWRIGHT || 'playwright');

		server = await startPagesServer();
		browser = await chromium.launch();
	});

	after(async () => {
		const text = table();

		console.log(`\n${text}\n`);
		await writeFile(OUT, `${text}\n`);
		await browser.close();
		await server.close();
	});

	test('two region lists: open, Sort Type, Sort Set, Show Both, then 3, 4, and 2 columns', {timeout: TEST_TIMEOUT}, async () => {
		await measure('Johto + Unova', (ids) => ({sources: [`list:${ids.johto}`, `list:${ids.unova}`]}), [
			STEPS.type,
			STEPS.set,
			STEPS.both,
			(page) => STEPS.columns(page, 3),
			(page) => STEPS.columns(page, 4),
			(page) => STEPS.columns(page, 2),
		]);
	});

	test('every set (3,000 cards): open, Show Both, Sort Set, Sort Type', {timeout: TEST_TIMEOUT}, async () => {
		await measure('All 20 sets', () => ({sources: SET_IDS.map((id) => `set:en:${id}`)}), [STEPS.both, STEPS.set, STEPS.type]);
	});

	test('the Johto binder (Pokémon pockets): open, Show Both, Sort Set', {timeout: TEST_TIMEOUT}, async () => {
		await measure('Johto binder', (ids) => ({sources: [`binder:${ids.album}`]}), [STEPS.both, STEPS.set]);
	});
});
