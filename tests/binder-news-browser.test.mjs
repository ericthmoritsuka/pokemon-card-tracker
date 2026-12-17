// Browser tests for new copies in automatic binders (Eric, 2026-12-05;
// js/binder-add.js, js/binder-hand.js openNewsSheet, js/binders-view.js
// showNews): opening a checklist's binder after adding cards shows "New in
// <binder> since you last looked" with Main and Other versions, closing it
// marks the binder seen so it does not show again, the mark reaches a second
// phone through the merged document, it shows with TCGdex failing or
// unreachable, the first run marks every automatic
// binder seen, the card page names the automatic binder's pocket, and the
// scanner's saved line says which binders the saved copies went into, and
// a binder's cover and the Binders tab mark new copies until seen.
// Headless Chromium at 390 px, TCGdex and PokeAPI faked, Supabase refused.
// Invented data.
//
// Run: PLAYWRIGHT=/path/to/node_modules/playwright node --test tests/binder-news-browser.test.mjs

import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {after, before, describe, test} from 'node:test';

import {fakeRates} from './fake-rates.mjs';
import {untilInPage} from './poll.mjs';

let chromium = null;

try {
	({chromium} = createRequire(import.meta.url)(process.env.PLAYWRIGHT || 'playwright'));
}
catch {
	// No Playwright: the tests are skipped below.
}

const BASE = '/pokemon-card-tracker/';
const AT = '2026-09-01T00:00:00.000Z';
const SEEN = '2026-09-02T00:00:00.000Z';
const VIEWPORT = {height: 844, width: 390};

const card = (id, cardId, fields = {}) => ({card_id: cardId, catalog: 'international', created_at: AT, deleted_at: null, id, language: 'en', language_source: 'import', updated_at: AT, ...fields});

const record = (id, number, name, dex) => ({
	catalog: 'international',
	category: 'Pokemon',
	collector_number: number,
	dex_ids: [dex],
	id,
	illustrator: null,
	localizations: {en: {image: null, lang: 'en', name, set_name: 'Test set one'}},
	rarity: 'Common',
	release_date: '2024-01-01',
	set_id: 'tst1',
	types: ['Grass'],
});

const RECORDS = [
	record('tst1-001', '001', 'Test Sprout', 1),
	record('tst1-004', '004', 'Test Ember', 4),
	record('tst1-025', '025', 'Test Spark', 25),
];

const DEX = [{dexId: [1], id: 'tst1-001'}, {dexId: [4], id: 'tst1-004'}, {dexId: [25], id: 'tst1-025'}];

// TCGdex's card record, for the card page.
const TCGDEX = Object.fromEntries(RECORDS.map((one) => [`en/cards/${one.id}`, {category: 'Pokemon', dexId: one.dex_ids, id: one.id, localId: one.collector_number, name: one.localizations.en.name, set: {cardCount: {official: 90, total: 99}, id: 'tst1', name: 'Test set one'}, variants_detailed: []}]));

// A Japanese print of Pikachu, for the English-first names.
TCGDEX['ja/cards/jtst-025'] = {category: 'Pokemon', dexId: [25], id: 'jtst-025', localId: '025', name: 'ピカチュウ', set: {cardCount: {official: 90, total: 99}, id: 'jtst', name: 'テストセット'}, variants_detailed: []};

const LIST = {created_at: AT, deleted_at: null, dex_list: [1, 4, 25], hand_ticks: {}, id: 'list-a', kind: 'custom_pokemon', name: 'Test starters', target: null, updated_at: AT};

// A checklist's binder, 2 x 2: Bulbasaur and Charmander shown, Pikachu's
// pocket waiting; c4 is picked by hand for Charmander, so a newer Charmander (Testmon 4 in the fake PokeAPI)
// is one of that pocket's other versions.
const binderOf = (fields = {}) => ({art: [], cols: 2, cover_color: '#1d2e60', created_at: AT, deleted_at: null, id: 'b1', name: 'Test binder', page_count: 1, rows: 2, rule: {order: 'dex', source: {id: 'list-a', kind: 'checklist'}}, seen_at: SEEN, slots: [], snapshot: {at: AT, keys: ['dex:1', 'dex:4', 'dex:25'], shown: {'dex:1': 'c1', 'dex:4': 'c4'}}, updated_at: AT, ...fields});
const PICK = {binder_id: 'b1', created_at: AT, deleted_at: null, entry_id: 'c4', id: 'b1|dex:4', key: 'dex:4', updated_at: AT};

const docOf = (binder) => ({binder_picks: [PICK], binders: [binder], cards: [card('c1', 'tst1-001'), card('c4', 'tst1-004')], collections: [], goals: [LIST], openings: [], person: 'local', updated_at: AT, user_id: null, version: 1, wishlist: []});

let browser;
let pages;
let origin;

const url = (path = '') => `${origin}${BASE}${path}`;

async function device() {
	const context = await browser.newContext({serviceWorkers: 'block', viewport: VIEWPORT});
	const {fakePokeApi} = await import('./fake-pokeapi.mjs');

	await fakeRates(context);
	await context.route(/fonts\.(googleapis|gstatic)\.com/, (route) => route.abort());
	await fakePokeApi(context);
	await context.route('https://api.tcgdex.net/**', (route) => {
		const request = route.request();
		const path = new URL(request.url()).pathname.replace('/v2/', '');

		if (path === 'graphql' && /cards\s*\{\s*id\s+dexId/.test(JSON.parse(request.postData() || '{}').query || '')) {
			return route.fulfill({body: JSON.stringify({data: {cards: DEX}}), contentType: 'application/json', status: 200});
		}

		return route.fulfill(TCGDEX[path]
			? {body: JSON.stringify(TCGDEX[path]), contentType: 'application/json', status: 200}
			: {body: '{}', contentType: 'application/json', status: 404});
	});
	await context.route('https://assets.tcgdex.net/**', (route) => route.fulfill({status: 404}));
	await context.route(/githubusercontent/, (route) => route.abort());
	await context.route('https://*.supabase.co/**', (route) => {
		throw new Error(`Unexpected Supabase request: ${route.request().url()}`);
	});

	const page = await context.newPage();
	const errors = [];

	page.on('pageerror', (err) => errors.push(String(err)));

	return {context, errors, page};
}

// The document and card index on the phone. seeded: whether this phone's
// first run already marked its binders seen (else the next start does).
async function seedLocal(page, doc, {seeded = true} = {}) {
	await page.goto(url('cards'));
	// The empty phone's own first run, done before the document goes in.
	await untilInPage(page, 'the first run marking binders seen', async () => Boolean(await (await import('/pokemon-card-tracker/js/collection.js')).readMeta('binder-seen-seeded')));
	await page.evaluate(async ({cards, rule, seeded: kept, stored}) => {
		const {ruleKey} = await import('/pokemon-card-tracker/js/binder-rules.js');
		const collection = await import('/pokemon-card-tracker/js/collection.js');

		for (const binder of stored.binders) {
			binder.snapshot.rule_key = ruleKey(rule);
		}

		await new Promise((resolve, reject) => {
			const open = indexedDB.open('card-tracker-collection', 1);

			open.onsuccess = () => {
				const tx = open.result.transaction('documents', 'readwrite');

				tx.objectStore('documents').put(stored, 'local');
				tx.oncomplete = () => {
					open.result.close();
					resolve();
				};
				tx.onerror = () => reject(tx.error);
			};
			open.onerror = () => reject(open.error);
		});

		if (!kept) {
			await collection.writeMeta('binder-seen-seeded', null);
		}

		await (await import('/pokemon-card-tracker/js/catalog.js')).saveToCardIndex(cards);
	}, {cards: RECORDS, rule: doc.binders[0].rule, seeded, stored: doc});
	await page.reload();
}

const storedBinder = (page) => page.evaluate(async () => ((await (await import('/pokemon-card-tracker/js/collection.js')).loadDocument()).binders || []).find((one) => one.id === 'b1'));

// Opens the binder and waits until its refresh has drawn Pikachu's pocket.
async function openBinder(page) {
	await page.goto(url('binders/b1'));
	await page.waitForFunction(() => [...document.querySelectorAll('#binder-spread .pocket')].some((node) => /Pikachu/.test(node.getAttribute('aria-label') || '')), null, {timeout: 20000});
}

describe('new copies in automatic binders', {skip: chromium ? false : 'Playwright is not installed; set PLAYWRIGHT'}, () => {
	before(async () => {
		const {startPagesServer} = await import('./pages-server.mjs');

		pages = await startPagesServer();
		origin = pages.origin;
		browser = await chromium.launch();
	});

	after(async () => {
		await browser?.close();
		await pages?.close();
	});

	test('opening the binder after adding cards shows Main and Other versions once, and the mark reaches a second phone', async () => {
		const phone = await device();
		const {page} = phone;

		await seedLocal(page, docOf(binderOf()));
		await page.evaluate(async () => {
			const collection = await import('/pokemon-card-tracker/js/collection.js');

			await collection.addCards([{card_id: 'tst1-025', catalog: 'international', language: 'en'}, {card_id: 'tst1-004', catalog: 'international', language: 'en'}]);
		});
		await openBinder(page);
		await page.waitForSelector('#binder-news-sheet[open]', {timeout: 20000});
		assert.equal(await page.locator('#binder-news-sheet-title').textContent(), 'New in Test binder since you last looked');
		assert.deepEqual(await page.locator('#binder-news-sheet .binder-news-part').allTextContents(), ['Main', 'Other versions']);
		assert.deepEqual(await page.locator('#binder-news-sheet [data-kind="main"] li .binder-news-text').allTextContents(), ['Test Spark · #025 Pikachu, page 1']);
		assert.deepEqual(await page.locator('#binder-news-sheet [data-kind="other"] li .binder-news-text').allTextContents(), ['Test Ember · #004 Testmon 4, page 1']);

		const before = (await storedBinder(page)).seen_at;

		await page.click('#binder-news-sheet-close');
		await page.waitForSelector('#binder-news-sheet', {state: 'detached'});
		await untilInPage(page, 'the binder marked seen after closing', async (was) => {
			const doc = await (await import('/pokemon-card-tracker/js/collection.js')).loadDocument();

			return doc.binders.find((one) => one.id === 'b1').seen_at > was;
		}, {arg: before, timeout: 10000});

		// Not again on the next opening.
		await page.goto(url('cards'));
		await openBinder(page);
		await page.waitForTimeout(1500);
		assert.equal(await page.locator('#binder-news-sheet').count(), 0, 'seen, so no dialog');

		// The card page names the pocket: the copy shown, and the newer
		// Charmander as that pocket's other version.
		await page.goto(url('cards/en/tst1-025'));
		await page.waitForSelector('.copies .copy-place', {timeout: 20000});
		assert.deepEqual(await page.locator('.copies .copy-place').allTextContents(), ['Test binder p1 #3']);
		await page.goto(url('cards/en/tst1-004'));
		await page.waitForSelector('.copies .copy-place', {timeout: 20000});
		assert.deepEqual(await page.locator('.copies .copy-place').allTextContents(), ['Test binder p1 #2', 'Test binder p1 #2 (other version)']);

		// A second phone that had not seen them reads the merged binder: the
		// later seen_at stands, and it shows no dialog for the same copies.
		const mine = await storedBinder(page);
		const cards = await page.evaluate(async () => (await (await import('/pokemon-card-tracker/js/collection.js')).loadDocument()).cards);
		const other = await device();

		await seedLocal(other.page, docOf(binderOf()));
		await other.page.evaluate(async ({binder, copies}) => {
			await (await import('/pokemon-card-tracker/js/collection.js')).mergeIntoLocal({binders: [binder], cards: copies});
		}, {binder: mine, copies: cards});
		assert.equal((await storedBinder(other.page)).seen_at, mine.seen_at);
		await openBinder(other.page);
		await other.page.waitForTimeout(1500);
		assert.equal(await other.page.locator('#binder-news-sheet').count(), 0, 'seen on the first phone');

		assert.deepEqual([...phone.errors, ...other.errors], []);
		await other.context.close();
		await phone.context.close();
	});

	test('a Japanese print reads English first, the Japanese in parentheses, in the pocket and the New in dialog', async () => {
		const phone = await device();
		const {page} = phone;
		const japanese = {...record('jtst-025', '025', 'ピカチュウ', 25), catalog: 'ja', set_id: 'jtst', localizations: {ja: {image: null, lang: 'ja', name: 'ピカチュウ', set_name: 'テストセット'}}};

		await seedLocal(page, docOf(binderOf()));
		await page.evaluate(async (one) => {
			await (await import('/pokemon-card-tracker/js/catalog.js')).saveToCardIndex([one]);
			await (await import('/pokemon-card-tracker/js/collection.js')).addCards([{card_id: 'jtst-025', catalog: 'ja', language: 'ja'}]);
		}, japanese);
		await page.goto(url('binders/b1'));
		await page.waitForSelector('#binder-news-sheet[open]', {timeout: 20000});
		assert.deepEqual(await page.locator('#binder-news-sheet [data-kind="main"] li .binder-news-text').allTextContents(), ['Pikachu (ピカチュウ) · #025 Pikachu, page 1']);
		await page.click('#binder-news-sheet-close');
		await page.waitForFunction(() => [...document.querySelectorAll('#binder-spread .pocket')].some((node) => (node.getAttribute('aria-label') || '').includes('pocket 3: Pikachu: Pikachu (ピカチュウ), Japanese')), null, {timeout: 20000});

		assert.deepEqual(phone.errors, []);
		await phone.context.close();
	});

	// The dialog comes from the document and the stored layout, not the
	// list's read: TCGdex failing or out of reach after seeding still shows
	// it (a regional checklist binder often reads only part of its list).
	const offlineCases = [
		['answers 503', (route) => route.fulfill({body: '{}', contentType: 'application/json', status: 503}), 'tst1-004', 'other', 'Test Ember · #004 Testmon 4, page 1'],
		['is unreachable', (route) => route.abort(), 'tst1-004', 'other', 'Test Ember · #004 Testmon 4, page 1'],
		['answers 503, for a copy into an empty pocket', (route) => route.fulfill({body: '{}', contentType: 'application/json', status: 503}), 'tst1-025', 'main', 'Test Spark · #025 Pikachu, page 1'],
	];

	for (const [what, fail, cardId, kind, line] of offlineCases) {
		test(`the dialog shows when TCGdex ${what}`, async () => {
			const {context, errors, page} = await device();

			await seedLocal(page, docOf(binderOf()));
			await page.evaluate(async (id) => {
				await (await import('/pokemon-card-tracker/js/collection.js')).addCards([{card_id: id, catalog: 'international', language: 'en'}]);
			}, cardId);
			// Registered last, so it wins over the fake TCGdex.
			await context.route('https://api.tcgdex.net/**', fail);
			await page.goto(url('binders/b1'));
			await page.waitForSelector('#binder-news-sheet[open]', {timeout: 20000});
			assert.deepEqual(await page.locator(`#binder-news-sheet [data-kind="${kind}"] li .binder-news-text`).allTextContents(), [line]);
			assert.equal(await page.locator(`#binder-news-sheet [data-kind="${kind === 'main' ? 'other' : 'main'}"] li`).count(), 0);

			const before = (await storedBinder(page)).seen_at;

			await page.click('#binder-news-sheet-close');
			await untilInPage(page, 'the binder marked seen after closing', async (was) => {
				const doc = await (await import('/pokemon-card-tracker/js/collection.js')).loadDocument();

				return doc.binders.find((one) => one.id === 'b1').seen_at > was;
			}, {arg: before, timeout: 10000});
			await page.waitForTimeout(1500);
			assert.equal(await page.locator('#binder-news-sheet').count(), 0, 'once a screen');
			assert.deepEqual(errors, []);
			await context.close();
		});
	}

	// Eric, 2026-12-17: "there should be a way to revert it from there
	// instead of going through the binder to find the card".
	test('a new main card is undone from the dialog: the old copy shows again, an empty pocket empties, and Undo brings it back', async () => {
		const {context, errors, page} = await device();

		await seedLocal(page, docOf(binderOf()));
		await page.evaluate(async () => {
			await (await import('/pokemon-card-tracker/js/collection.js')).addCards([{card_id: 'tst1-001', catalog: 'international', language: 'en'}, {card_id: 'tst1-025', catalog: 'international', language: 'en'}]);
		});

		const fresh = await page.evaluate(async () => Object.fromEntries((await (await import('/pokemon-card-tracker/js/collection.js')).loadDocument()).cards.filter((entry) => entry.created_at > '2026-09-02').map((entry) => [entry.card_id, entry.id])));

		await openBinder(page);
		await page.waitForSelector('#binder-news-sheet[open]', {timeout: 20000});
		assert.deepEqual(await page.locator('#binder-news-sheet [data-kind="main"] li .binder-news-text').allTextContents(), ['Test Sprout · #001 Bulbasaur, page 1', 'Test Spark · #025 Pikachu, page 1']);
		assert.deepEqual(await page.locator('#binder-news-sheet [data-kind="main"] .binder-news-revert').allTextContents(), ['Show the old one', 'Leave it empty']);
		await page.screenshot({fullPage: true, path: `${process.env.SHOTS || '/tmp'}/binder-news-undo.png`});

		const skipped = (key) => page.evaluate(async (pocket) => (((await (await import('/pokemon-card-tracker/js/collection.js')).loadDocument()).binder_picks || []).find((pick) => pick.id === `b1|${pocket}`) || {}).skipped || [], key);

		// The old Sprout shows again.
		await page.locator('#binder-news-sheet [data-kind="main"] li').nth(0).locator('.binder-news-revert').click();
		await page.waitForSelector('#binder-news-sheet .binder-news-back');
		assert.deepEqual(await skipped('dex:1'), [fresh['tst1-001']]);

		// The empty pocket: undone, then Undo brings the new Spark back.
		const spark = page.locator('#binder-news-sheet [data-kind="main"] li').nth(1);

		await spark.locator('.binder-news-revert').click();
		await spark.locator('.binder-news-back').click();
		await spark.locator('.binder-news-revert').waitFor();
		assert.deepEqual(await skipped('dex:25'), []);

		await page.click('#binder-news-sheet-close');
		await page.goto(url('cards'));
		await openBinder(page);
		await untilInPage(page, 'the old Sprout shown in its pocket again', async () => {
			const doc = await (await import('/pokemon-card-tracker/js/collection.js')).loadDocument();

			return doc.binders.find((one) => one.id === 'b1').snapshot.shown['dex:1'] === 'c1';
		}, {timeout: 20000});
		assert.deepEqual(errors, []);
		await context.close();
	});

	test('adding a copy marks the binder "1 new" and dots the Binders tab without a reload; closing its dialog clears both', async () => {
		const {context, errors, page} = await device();

		await seedLocal(page, docOf(binderOf()));
		await page.goto(url('binders'));
		await page.waitForSelector('.binder-cover[data-binder="b1"]', {timeout: 20000});
		await page.waitForTimeout(1500);
		assert.equal(await page.locator('.binder-new').count(), 0, 'nothing new yet');
		assert.equal(await page.locator('#binders-dot').count(), 0);
		await page.evaluate(async () => {
			await (await import('/pokemon-card-tracker/js/collection.js')).addCards([{card_id: 'tst1-004', catalog: 'international', language: 'en'}]);
		});
		await page.waitForSelector('.binder-cover[data-binder="b1"] .binder-new', {timeout: 10000});
		assert.equal(await page.locator('.binder-cover[data-binder="b1"] .binder-new').textContent(), '1 new');
		await page.waitForSelector('.tabs a[data-tab="binders"] #binders-dot', {timeout: 10000});
		assert.equal(await page.locator('.tabs a[data-tab="binders"]').getAttribute('aria-label'), 'Binders, new cards in a binder');

		await page.click('.binder-cover[data-binder="b1"]');
		await page.waitForSelector('#binder-news-sheet[open]', {timeout: 20000});
		await page.click('#binder-news-sheet-close');
		await page.waitForSelector('#binders-dot', {state: 'detached', timeout: 10000});
		await page.goto(url('binders'));
		await page.waitForSelector('.binder-cover[data-binder="b1"]', {timeout: 20000});
		await page.waitForTimeout(2000);
		assert.equal(await page.locator('.binder-new').count(), 0, 'seen, so no badge');
		assert.equal(await page.locator('#binders-dot').count(), 0, 'seen, so no dot');
		assert.deepEqual(errors, []);
		await context.close();
	});

	test('the first run marks every automatic binder seen, so nothing old shows as new', async () => {
		const {context, errors, page} = await device();
		const binder = binderOf();

		delete binder.seen_at;
		await seedLocal(page, docOf(binder), {seeded: false});
		await untilInPage(page, 'the first run marking the binder seen', async () => Boolean(((await (await import('/pokemon-card-tracker/js/collection.js')).loadDocument()).binders || []).find((one) => one.id === 'b1').seen_at));
		await openBinder(page);
		await page.waitForTimeout(1500);
		assert.equal(await page.locator('#binder-news-sheet').count(), 0);
		assert.deepEqual(errors, []);
		await context.close();
	});

	test('a binder made here starts seen', async () => {
		const {context, errors, page} = await device();

		await seedLocal(page, docOf(binderOf()));

		const made = await page.evaluate(async () => {
			const binders = await import('/pokemon-card-tracker/js/binders.js');
			const {ruleKey} = await import('/pokemon-card-tracker/js/binder-rules.js');
			const rule = {order: 'dex', source: {id: 'list-a', kind: 'checklist'}};

			return binders.createGeneratedBinder({cols: 2, name: 'Made here', page_count: 1, rows: 2}, rule, {keys: ['dex:1'], rule_key: ruleKey(rule), shown: {}});
		});

		assert.equal(made.seen_at, made.created_at);
		assert.deepEqual(errors, []);
		await context.close();
	});
});

describe('the scanner\'s saved line', {skip: chromium ? false : 'Playwright is not installed; set PLAYWRIGHT'}, () => {
	let harness;
	let scanBrowser;

	before(async () => {
		const {startScanHarness} = await import('./scan-harness.mjs');

		harness = await startScanHarness();
		scanBrowser = await chromium.launch();
	});

	after(async () => {
		await scanBrowser?.close();
		await harness?.close();
	});

	test('says which automatic binders the saved copies went into, and a tap lists them', async () => {
		const {routeTcgdex} = await import('./scan-harness.mjs');
		const {sceneCamera} = await import('./scan-scene.mjs');
		const context = await scanBrowser.newContext({viewport: {height: 780, width: 384}});

		await fakeRates(context);
		await context.grantPermissions(['camera'], {origin: harness.origin});
		await context.route(/fonts\.(googleapis|gstatic)\.com/, (route) => route.abort());
		await routeTcgdex(context);
		await context.addInitScript(sceneCamera, {height: 3840, width: 2160});
		await context.addInitScript(() => localStorage.setItem('card-tracker:scan-holder', 'off'));

		const page = await context.newPage();
		const errors = [];

		page.on('pageerror', (err) => errors.push(String(err)));
		await page.goto(`${harness.origin}${BASE}cards`);
		await page.evaluate(async () => {
			const collection = await import('/pokemon-card-tracker/js/collection.js');
			const draft = await import('/pokemon-card-tracker/js/scan/draft.js');
			const S = await import('/pokemon-card-tracker/js/scan/session.js');
			const {ruleKey} = await import('/pokemon-card-tracker/js/binder-rules.js');
			const at = '2026-09-01T00:00:00.000Z';
			const rule = {order: 'set', source: {id: 'goal-me', kind: 'goal'}};

			// A set goal's binder, one pocket per card: two of the three
			// cards in the tray have one.
			await collection.mergeIntoLocal({
				binders: [{art: [], cols: 3, created_at: at, deleted_at: null, id: 'fav', name: 'Favorites', page_count: 1, rows: 3, rule, seen_at: at, slots: [], snapshot: {at, keys: ['international|me01-001', 'international|me01-002'], rule_key: ruleKey(rule), shown: {}}, updated_at: at}],
				goals: [{created_at: at, deleted_at: null, id: 'goal-me', kind: 'set', name: 'Mega Evolution', target: 'me01', updated_at: at}],
			});

			const session = S.newSession();

			for (let i = 0; i < 3; i++) {
				const item = S.addCapture(session, {id: `tray-${i}`});

				Object.assign(item, {
					card: {catalog: 'international', id: `me01-00${1 + i}`, lang: 'en', localId: String(1 + i), name: `Card ${i + 1}`, official: '132', setId: 'me01', setName: 'Mega Evolution'},
					confirmed: true,
					language: 'en',
					languageBy: 'hand',
					status: 'ready',
					sure: true,
					variantId: null,
					variants: [],
				});
			}

			await draft.saveSession(session);
		});
		await page.goto(`${harness.origin}${BASE}scan`);
		await page.waitForSelector('#scan-shutter:not([disabled])', {timeout: 30000});
		await page.waitForFunction(() => document.getElementById('scan-done-open').textContent === 'Done 3');
		await page.click('#scan-done-open');
		await page.click('#scan-save-session');
		await page.waitForSelector('#scan-binder-additions', {timeout: 30000});
		assert.equal(await page.locator('#scan-binder-additions').textContent(), '2 went into a binder: Favorites (2).');
		await page.click('#scan-binder-additions');
		await page.waitForSelector('#binder-additions-sheet[open]');
		assert.deepEqual(await page.locator('#binder-additions-sheet h3').allTextContents(), ['Favorites']);
		assert.deepEqual(await page.locator('#binder-additions-sheet [data-kind="main"] li .binder-news-text').allTextContents(), ['Card 1 · page 1, pocket 1', 'Card 2 · page 1, pocket 2']);
		assert.deepEqual(errors, []);
		await context.close();
	});
});
