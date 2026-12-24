// Browser test for the trades and sales log (js/moves-view.js; DESIGN.md
// section 11, "Trades and Sales"): a sale of one copy logged from its card
// page, seen in History and on the card page, then undone; a trade with one
// card out and one in; Log a past sale, which links a copy removed by hand
// two days ago; Edit of a logged move's price, seen in History and on
// the card page, with Undo working after it; and a purchase (Eric,
// 2026-11-19): From with the places of earlier purchases, Price each card
// on the cards the scanner hands over and on cards added by hand, the
// total as their sum, the card page's line and History's sheet, and Edit
// of the card prices. Headless Chromium against tests/pages-server.mjs,
// signed out, at 390 x 844, the purchase at 360 x 740.
//
// Every outside service is faked: TCGdex and the exchange rates by
// tests/my-cards-fixtures.mjs, PokeAPI by tests/fake-pokeapi.mjs. Supabase
// must never be contacted, and ligapokemon.com.br is never requested.
// Invented cards only.
//
// Run: PLAYWRIGHT=/path/to/node_modules/playwright node --test tests/moves-browser.test.mjs
// Screenshots: $SHOTS (default /tmp)/moves-*.png

import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {after, before, test} from 'node:test';

import {fakePokeApi} from './fake-pokeapi.mjs';
import {BASE, BINDERS, COPIES, fakeServices, seed} from './my-cards-fixtures.mjs';
import {startPagesServer} from './pages-server.mjs';
import {untilInPage} from './poll.mjs';

const require = createRequire(import.meta.url);
const {chromium} = require(process.env.PLAYWRIGHT || 'playwright');

const PHONE = {height: 844, width: 390};
const SHOTS = process.env.SHOTS || '/tmp';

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

// A phone with the fixture copies (Bulbasaur c-01 in the binder's pocket 1)
// and, when asked, a Pikachu copy removed by hand two days ago.
async function phone({removed = false, viewport = PHONE} = {}) {
	const context = await browser.newContext({serviceWorkers: 'block', viewport});
	const log = await fakeServices(context);

	await fakePokeApi(context);

	const page = await context.newPage();
	const errors = [];

	page.on('pageerror', (err) => errors.push(String(err)));

	const gone = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString();
	const copies = removed
		? [...COPIES, {card_id: 'tsb2-025', catalog: 'international', created_at: '2026-09-15T12:00:00.000Z', deleted_at: gone, id: 'c-11', language: 'pt', language_source: 'manual', updated_at: gone, variant_id: null}]
		: COPIES;

	await seed(page, server.origin, {binders: BINDERS, copies});

	const done = async () => {
		assert.deepEqual(errors, []);
		assert.deepEqual(log.other.filter((item) => /supabase|ligapokemon/.test(item)), [], 'Supabase and Liga Pokémon are never requested');
		await context.close();
	};

	return {done, gone, page};
}

const state = (page) => page.evaluate(async () => {
	const {loadDocument} = await import('/pokemon-card-tracker/js/collection.js');
	const doc = await loadDocument();
	const pocket = doc.binders[0].slots.find((slot) => slot.page === 1 && slot.position === 1 && !slot.cleared);

	return {
		cards: Object.fromEntries(doc.cards.map((entry) => [entry.id, {came_via: entry.came_via || null, card_id: entry.card_id, deleted_at: entry.deleted_at || null, finish_raw: entry.finish_raw || null, left_via: entry.left_via || null, variant_id: entry.variant_id || null}])),
		moves: (doc.moves || []).map((move) => ({deleted: Boolean(move.deleted_at), id: move.id, in: move.in, kind: move.kind, out: move.out, past: move.past, price: move.price, who: move.who})),
		pocket: pocket ? (pocket.entry_id || `want:${pocket.want && pocket.want.card_id}`) : null,
	};
});

const pickKind = (page, kind) => page.locator(`label:has(#move-kind-${kind})`).click();

test('a sale of one copy from its card page shows in History and on the card page, and Undo puts it back', async () => {
	const {done, page} = await phone();

	// My Cards and Profile both reach the log.
	await page.waitForSelector('#cards-moves');
	await page.screenshot({path: `${SHOTS}/moves-my-cards.png`});
	assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'Trades beside Spares fits at 390 px');
	await page.click('#cards-moves');
	await page.waitForSelector('#moves-empty');
	assert.equal(await page.textContent('#moves-empty-scan'), 'Scan a trade or sale', 'the empty state offers the scanner too');
	assert.equal(await page.textContent('#moves-scan'), 'Scan a trade or sale');
	await page.goto(url('profile'));
	await page.waitForSelector('#profile-moves');

	await page.goto(url('cards/en/tsa1-001'));
	await page.waitForSelector('#card-move');
	assert.equal(await page.textContent('#card-move'), 'Trade or sale', 'the card page names it as the scanner and the log do');
	assert.ok(await page.locator('#card-moves').isHidden(), 'no move yet');
	await page.click('#card-move');
	await page.waitForSelector('#move-form');
	await page.waitForSelector('#move-out-list [data-entry="c-01"]');
	assert.ok(await page.locator('#move-in-section').isHidden(), 'a sale has no cards in');
	await page.fill('#move-who', 'Ana');
	await page.fill('#move-price', '30,50');
	await page.screenshot({fullPage: true, path: `${SHOTS}/moves-sale-form.png`});
	await page.click('#move-save');

	await page.waitForSelector('.moves-row');
	assert.equal(new URL(page.url()).pathname, `${BASE}trades`);
	assert.match(await page.locator('.toast-text').first().textContent(), /^Saved: 1 card out\./);
	assert.equal(await page.locator('.moves-title').first().textContent(), 'Sold for R$ 30,50 to Ana');
	assert.match(await page.locator('.moves-cards').first().textContent(), /^Out: Bulbasaur$/);
	// Money in words, not In and Out (design review 2, 2026-11-20).
	assert.match(await page.locator('.moves-money').first().textContent(), /^Received R\$\s30,50$/);
	await page.screenshot({fullPage: true, path: `${SHOTS}/moves-history.png`});

	// Scan and Log side by side at equal width under the title.
	const heads = await page.$$eval('#moves-scan, #moves-new', (links) => links.map((link) => {
		const rect = link.getBoundingClientRect();

		return {top: Math.round(rect.top), width: Math.round(rect.width)};
	}));

	assert.equal(heads[0].top, heads[1].top, 'on one row');
	assert.ok(Math.abs(heads[0].width - heads[1].width) <= 1, `at equal width: ${JSON.stringify(heads)}`);

	let now = await state(page);
	const [move] = now.moves;

	assert.equal(now.cards['c-01'].left_via, move.id);
	assert.ok(now.cards['c-01'].deleted_at, 'the copy left the collection');
	assert.equal(now.pocket, 'want:tsa1-001', 'its pocket is the card\'s placeholder');
	assert.deepEqual({...move, id: null}, {deleted: false, id: null, in: [], kind: 'sold', out: ['c-01'], past: [], price: 30.5, who: 'Ana'});

	await page.goto(url('cards/en/tsa1-001'));
	await page.waitForSelector('#card-moves .card-move-out');
	assert.match(await page.locator('#card-moves').textContent(), /^Left: sold for R\$ 30,50 to Ana, \d+ \w{3}( \d{4})? \(English\)$/);
	await page.screenshot({fullPage: true, path: `${SHOTS}/moves-card-page.png`});

	// Undo from History.
	await page.click('#card-moves .card-move-line');
	await page.waitForSelector('.moves-row');
	await page.click('.moves-row');
	await page.waitForSelector('#move-undo');
	assert.match(await page.locator('#move-sheet-money').textContent(), /^Received R\$\s30,50$/, 'the sheet says which way the money went');
	assert.deepEqual(await page.evaluate(() => [...document.querySelector('#move-sheet').childNodes].filter((node) => node.nodeType === Node.TEXT_NODE && node.textContent.trim()).map((node) => node.textContent)), [], 'a sale with no copy out twice prints no stray "null" under the note');
	await page.click('#move-undo');
	await page.click('#move-undo-go');
	await page.waitForSelector('#moves-empty');
	assert.match(await page.locator('.toast-text').last().textContent(), /^Undone\. 1 copy is back, and 0 cards in were removed\.$/);

	now = await state(page);
	assert.equal(now.cards['c-01'].deleted_at, null);
	assert.equal(now.cards['c-01'].left_via, null);
	assert.equal(now.pocket, 'c-01', 'the copy is back in its pocket');
	assert.equal(now.moves[0].deleted, true);
	await done();
});

test('a favorite going out is logged only after an explicit yes (Eric, 2026-11-24)', async () => {
	const {done, page} = await phone();

	await page.waitForSelector('#cards-moves');
	await page.evaluate(async () => {
		const {updateCards} = await import('/pokemon-card-tracker/js/collection.js');

		await updateCards([{id: 'c-01', patch: {is_favorite: true}}]);
	});
	await page.goto(url('cards/en/tsa1-001'));
	await page.waitForSelector('#card-move');
	await page.click('#card-move');
	await page.waitForSelector('#move-out-list [data-entry="c-01"]');
	await page.fill('#move-who', 'Ana');
	await page.fill('#move-price', '30,50');

	// Picking the copy is not the yes: Save asks, naming the card.
	await page.click('#move-save');
	await page.waitForSelector('#move-favorite-sheet[open]');
	assert.equal(await page.textContent('#move-favorite-sheet-title'), '★ Bulbasaur is a favorite');
	assert.equal(await page.textContent('#move-favorite-go'), 'Sell it anyway');
	await page.screenshot({path: `${SHOTS}/moves-favorite-ask.png`});

	// Keep it logs nothing, and the form stays as typed.
	await page.click('#move-favorite-keep');
	await page.waitForSelector('#move-favorite-sheet', {state: 'hidden'});
	assert.equal(await page.textContent('#move-error'), 'Not saved: the favorites stay in your cards.');
	assert.equal(await page.inputValue('#move-who'), 'Ana');

	let now = await state(page);

	assert.deepEqual(now.moves, []);
	assert.equal(now.cards['c-01'].deleted_at, null);

	// Escape is no yes either.
	await page.click('#move-save');
	await page.waitForSelector('#move-favorite-sheet[open]');
	await page.keyboard.press('Escape');
	await page.waitForSelector('#move-favorite-sheet', {state: 'hidden'});
	assert.deepEqual((await state(page)).moves, []);

	// The yes logs it.
	await page.click('#move-save');
	await page.waitForSelector('#move-favorite-sheet[open]');
	await page.click('#move-favorite-go');
	await page.waitForSelector('.moves-row');
	now = await state(page);
	assert.deepEqual(now.moves.map((move) => move.out), [['c-01']]);
	assert.ok(now.cards['c-01'].deleted_at, 'the copy left the collection');
	await done();
});

test('a trade with one card out and one card in', async () => {
	const {done, page} = await phone();

	// Trade or sale on a copy's sheet starts a move with that copy; the
	// sheet closes with the route change.
	await page.goto(url('cards/en/tsa1-004'));
	await page.waitForSelector('.copy-row');
	await page.locator('.copy-row').first().click();
	await page.waitForSelector('#copy-move');
	assert.equal(await page.textContent('#copy-move'), 'Trade or sale');
	await page.click('#copy-move');
	await page.waitForSelector('#move-out-list .pick-cell');
	assert.equal(await page.locator('#move-out-list .pick-cell').count(), 1);
	assert.equal(await page.locator('#copy-sheet[open]').count(), 0, 'the copy sheet is closed');
	await page.locator('#move-out-list .move-unpick').click();
	assert.equal(await page.locator('#move-out-list .pick-cell').count(), 0);

	await page.goto(url('trades/new'));
	await page.waitForSelector('#move-form');
	await pickKind(page, 'traded');
	assert.ok(await page.locator('#move-money').isVisible(), 'a trade says which way the cash went');
	// The cards come first, then the details, then Save (design review 2,
	// 2026-11-20): an empty form does not look complete.
	const order = ['.move-kinds', '#move-out-section', '#move-in-section', '#move-date', '#move-who', '#move-price', '#move-money', '#move-note', '#move-error', '#move-save'];

	assert.deepEqual(await page.evaluate((selectors) => {
		const nodes = selectors.map((selector) => document.querySelector(`#move-form ${selector}`));

		return nodes.slice(1).map((node, i) => Boolean(nodes[i].compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING));
	}, order), order.slice(1).map(() => true), 'kinds, out, in, date, who, price, cash, note, error, Save');
	await page.fill('#move-who', 'Bruno');

	await page.click('#move-add-out');
	await page.waitForSelector('#move-out-results [data-entry="c-02"]');
	await page.click('#move-out-results [data-entry="c-02"]');
	assert.equal(await page.locator('#move-out-results [data-entry="c-02"]').getAttribute('aria-pressed'), 'true');
	assert.equal(await page.locator('#move-out-done').textContent(), 'Done (1)');
	await page.click('#move-out-done');
	await page.waitForSelector('#move-out-list [data-entry="c-02"]');

	await page.click('#move-add-in');
	// Typing is enough, with no tap on Search (Eric, 2026-12-24).
	await page.fill('#move-in-search', 'tsb2-090');
	await page.waitForSelector('#move-in-results [data-card="tsb2-090"]');
	await page.click('#move-in-results [data-card="tsb2-090"]');
	await page.waitForSelector('#move-in-add');
	await page.selectOption('#move-in-condition', 'Near Mint');
	// The same finishes as the copy sheet's Add: this record lists no
	// printings, so all three plain ones are offered as not listed.
	assert.deepEqual(await page.locator('#move-in-finish option').allTextContents(), ['No finish set', 'Normal (not in the catalog)', 'Holo (not in the catalog)', 'Reverse holo (not in the catalog)']);
	await page.selectOption('#move-in-finish', {label: 'Holo (not in the catalog)'});
	await page.click('#move-in-add');
	await page.waitForSelector('#move-in-list [data-card="tsb2-090"]');
	await page.screenshot({fullPage: true, path: `${SHOTS}/moves-trade-form.png`});
	await page.click('#move-save');

	await page.waitForSelector('.moves-row');
	assert.match(await page.locator('.toast-text').first().textContent(), /^Saved: 1 card out, 1 card in\./);
	assert.equal(await page.locator('.moves-title').first().textContent(), 'Traded with Bruno');
	assert.equal(await page.locator('.moves-cards').first().textContent(), 'Out: Charmander. In: Sprigatito');

	const now = await state(page);
	const [move] = now.moves;
	const added = move.in[0];

	assert.equal(move.kind, 'traded');
	assert.deepEqual(move.out, ['c-02']);
	assert.equal(now.cards['c-02'].left_via, move.id);
	assert.equal(now.cards[added].came_via, move.id);
	assert.equal(now.cards[added].card_id, 'tsb2-090');
	assert.equal(now.cards[added].deleted_at, null);
	assert.equal(now.cards[added].finish_raw, 'HOLOFOIL', 'a finish not listed is kept as its word');
	assert.equal(now.cards[added].variant_id, null);

	// The incoming copy's page says how it came.
	await page.goto(url('cards/en/tsb2-090'));
	await page.waitForSelector('#card-moves .card-move-in');
	assert.match(await page.locator('#card-moves .card-move-in').textContent(), /^Came in: traded with Bruno, /);
	await done();
});

// A month's money in counts cash received in a trade as well as sales, so
// its line says Received and Paid, as a move's sheet does (v86 review: it
// read Sold for a trade's cash).
test('a month\'s money line says Received for a trade\'s cash in, and Paid for money out', async () => {
	const {done, page} = await phone();

	await page.waitForSelector('#cards-moves');
	await page.evaluate(async () => {
		const {applyMove} = await import('/pokemon-card-tracker/js/moves.js');
		const spare = {card_id: 'tsb2-090', catalog: 'international', language: 'en', language_source: 'manual', variant_id: null};
		const date = new Date().toISOString().slice(0, 10);

		await applyMove({date, in: [spare], kind: 'traded', money: 'in', out: [], price: '10', who: 'Bruno'});
		await applyMove({date, in: [spare], kind: 'bought', out: [], price: '4', who: 'Liga'});
	});
	await page.goto(url('trades'));
	await page.waitForSelector('.moves-row');
	assert.match(await page.locator('.moves-money').first().textContent(), /^Received R\$\s10,00 · Paid R\$\s4,00$/);
	await done();
});

// QA, 2026-11-20: both of Eric's phones offline, a sale of a copy to Ana on
// one and a trade of the same copy to Lucas on the other, then a sync. Both
// moves stay, each row and sheet says the copy also left in the other, the
// month says its money counts a copy logged out twice, and Undo of the sale
// ends it with the copy still out, named by the trade.
test('a copy logged out on two phones offline is marked on both moves until one is undone', async () => {
	const {done, page} = await phone();

	await page.waitForSelector('#cards-moves');
	await page.evaluate(async () => {
		const {loadDocument, mergeIntoLocal, saveCopy} = await import('/pokemon-card-tracker/js/collection.js');
		const {planMove} = await import('/pokemon-card-tracker/js/moves.js');
		const base = structuredClone(await loadDocument());
		const date = new Date().toISOString().slice(0, 10);
		const now = Date.now();
		const spare = {card_id: 'tsb2-090', catalog: 'international', language: 'en', language_source: 'manual', variant_id: null};
		const laptop = planMove(base, {date, in: [spare], kind: 'traded', out: ['c-02'], who: 'Lucas'}, {id: 'm-trade', now: now + 5000}).doc;

		await saveCopy(planMove(base, {currency: 'BRL', date, kind: 'sold', out: ['c-02'], price: '10', who: 'Ana'}, {id: 'm-sale', now}).doc);
		await mergeIntoLocal(laptop);
	});
	await page.goto(url('trades'));
	await page.waitForSelector('.moves-row');

	const sale = page.locator('.moves-row[data-move="m-sale"]');
	const trade = page.locator('.moves-row[data-move="m-trade"]');

	assert.match(await sale.locator('.moves-twice').textContent(), /^Charmander also left in "Traded with Lucas" on \d+ \w{3}( \d{4})?\. Undo the one that did not happen\.$/);
	assert.match(await trade.locator('.moves-twice').textContent(), /^Charmander also left in "Sold for R\$\s10,00 to Ana" on \d+ \w{3}( \d{4})?\. Undo the one that did not happen\.$/);
	assert.match(await page.locator('.moves-money').first().textContent(), /^Received R\$\s10,00$/, 'the money counts the sale as logged');
	assert.equal(await page.locator('.moves-twice-money').textContent(), 'Includes a copy logged out twice.');
	assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'the warnings fit at 390 px');
	await page.screenshot({fullPage: true, path: `${SHOTS}/moves-twice.png`});

	await sale.click();
	await page.waitForSelector('#move-sheet-twice');
	assert.match(await page.locator('#move-sheet-twice').textContent(), /^Charmander also left in "Traded with Lucas"/);
	await page.click('#move-undo');
	await page.click('#move-undo-go');
	await page.waitForFunction(() => document.querySelectorAll('.moves-row').length === 1);
	assert.match(await page.locator('.toast-text').last().textContent(), /^Undone\. 0 copies are back, and 0 cards in were removed\. 1 copy stays out, as another trade or sale took it out too\.$/);
	assert.equal(await page.locator('#moves-body .moves-twice, #moves-body .moves-twice-money').count(), 0, 'the warning is gone with the sale');
	assert.equal(await page.locator('.moves-title').textContent(), 'Traded with Lucas');

	const now = await state(page);

	assert.ok(now.cards['c-02'].deleted_at, 'the copy stays out: the trade still took it');
	assert.equal(now.cards['c-02'].left_via, 'm-trade');
	assert.deepEqual(now.moves.map((move) => [move.id, move.deleted]).sort(), [['m-sale', true], ['m-trade', false]]);
	await done();
});

test('Log a past sale links a copy removed by hand, and it stays removed', async () => {
	const {done, gone, page} = await phone({removed: true});

	await page.goto(url('trades/new'));
	await page.waitForSelector('#move-form');
	await page.click('#move-add-out');
	await page.waitForSelector('#move-out-results .move-copy');
	await page.locator('label:has(#move-tab-past)').click();
	await page.waitForSelector('#move-out-results [data-entry="c-11"]');
	assert.equal(await page.locator('#move-out-results .move-copy').count(), 1, 'only the copy removed by hand in the last 30 days');
	assert.match(await page.locator('#move-out-results [data-entry="c-11"] .tile-meta').textContent(), /^Portuguese · Removed \d+ \w{3}/);
	await page.screenshot({fullPage: true, path: `${SHOTS}/moves-past.png`});
	await page.click('#move-out-results [data-entry="c-11"]');
	await page.click('#move-out-done');
	await page.waitForSelector('#move-out-list [data-entry="c-11"]');
	await page.fill('#move-price', '12');
	await page.click('#move-save');

	await page.waitForSelector('.moves-row');
	assert.equal(await page.locator('.moves-title').first().textContent(), 'Sold for R$ 12,00');

	const now = await state(page);
	const [move] = now.moves;

	assert.deepEqual([move.out, move.past], [['c-11'], ['c-11']]);
	assert.equal(now.cards['c-11'].left_via, move.id);
	assert.equal(now.cards['c-11'].deleted_at, gone, 'its removal is unchanged');

	// Its card page says where it went.
	await page.goto(url('cards/en/tsb2-025'));
	await page.waitForSelector('#card-moves .card-move-out');
	assert.match(await page.locator('#card-moves').textContent(), /^Left: sold for R\$ 12,00, /);
	await done();
});

test('the price reads back as it will be saved, "1.500" as R$ 1.500,00, and a form it cannot read is refused', async () => {
	const {done, page} = await phone();
	const read = () => page.locator('#move-price-read').textContent();

	await page.goto(url('cards/en/tsa1-001'));
	await page.waitForSelector('#card-move');
	await page.click('#card-move');
	await page.waitForSelector('#move-out-list [data-entry="c-01"]');

	// The currency beside the price has a name of its own.
	assert.equal(await page.getByRole('combobox', {exact: true, name: 'Currency'}).getAttribute('id'), 'move-currency');

	await page.fill('#move-price', '1,2,3');
	assert.equal(await read(), 'Type the price as 30,50 or 1.500,00, or leave it empty.');
	await page.click('#move-save');
	assert.equal(await page.locator('#move-error').textContent(), 'Type the price as 30,50 or 1.500,00, or leave it empty.');
	assert.equal(new URL(page.url()).pathname, `${BASE}trades/new`, 'not saved');

	await page.fill('#move-price', '30,50');
	assert.match(await read(), /^Saved as R\$\s30,50$/);
	await page.fill('#move-price', '1.500');
	assert.match(await read(), /^Saved as R\$\s1\.500,00$/);
	await page.screenshot({fullPage: true, path: `${SHOTS}/moves-price-read.png`});
	await page.click('#move-save');
	await page.waitForSelector('.moves-row');
	assert.equal((await state(page)).moves[0].price, 1500);
	assert.match(await page.locator('.moves-title').first().textContent(), /^Sold for R\$\s1\.500,00$/);
	await done();
});

test('Undo Start over is refused, naming the move, while a later sale counts a copy it added, and works once that sale is undone', async () => {
	const {done, page} = await phone();

	// Start over with a file holding Bulbasaur, then sell the copy it added.
	await page.evaluate(async () => {
		const {applyStartOver} = await import('/pokemon-card-tracker/js/start-over.js');
		const {importEntries} = await import('/pokemon-card-tracker/js/monprice.js');
		const {applyMove} = await import('/pokemon-card-tracker/js/moves.js');
		const entries = importEntries([{cardId: 'tsa1-001', catalog: 'international', row: {count: 1, finish: 'NORMAL', language: 'en', monpriceId: 'tsa1_int_1', name: 'Bulbasaur', setName: 'Test set A'}, status: 'matched', variantId: 'normal'}]);
		const {undo} = await applyStartOver(entries);

		await applyMove({date: '2026-11-01', kind: 'sold', out: [undo.added[0]], price: '50', who: 'Ana'});
	});

	await page.goto(url('import'));
	await page.waitForSelector('#start-over-kept-undo');
	await page.click('#start-over-kept-undo');
	await page.waitForSelector('#start-over-undo-blocked');
	assert.match(await page.locator('#start-over-undo-blocked').textContent(), /^"Sold for R\$\s50,00 to Ana" on 1 Nov( 2026)? in Trades and sales counts a copy that Undo Start over would change\. Undo it first, then Undo Start over\. Nothing was changed\. Open Trades and sales$/);
	assert.equal(await page.locator('#start-over-kept-undo').isEnabled(), true, 'Undo stays for after');
	await page.screenshot({fullPage: true, path: `${SHOTS}/moves-start-over-blocked.png`});

	let now = await state(page);

	assert.equal(Object.values(now.cards).filter((entry) => !entry.deleted_at).length, 0, 'nothing came back');

	// Undo the sale in History, then Undo Start over.
	await page.click('#start-over-undo-blocked a');
	await page.waitForSelector('.moves-row');
	await page.click('.moves-row');
	await page.click('#move-undo');
	await page.click('#move-undo-go');
	await page.waitForSelector('#moves-empty');
	await page.goto(url('import'));
	await page.waitForSelector('#start-over-kept-undo');
	await page.click('#start-over-kept-undo');
	await page.waitForSelector('#start-over-undone');

	now = await state(page);
	assert.deepEqual(Object.entries(now.cards).filter(([, entry]) => !entry.deleted_at).map(([id]) => id).sort(), ['c-01', 'c-02', 'c-03', 'c-04', 'c-05', 'c-06', 'c-07', 'c-08', 'c-09', 'c-10']);
	assert.equal(now.pocket, 'c-01', 'Bulbasaur is back in its pocket');
	await done();
});

test('Edit changes a logged sale\'s price and who: History and the card page follow, and Undo still puts the copy back', async () => {
	const {done, page} = await phone();

	await page.waitForSelector('#cards-moves');
	await page.evaluate(async () => {
		const {applyMove} = await import('/pokemon-card-tracker/js/moves.js');

		await applyMove({currency: 'BRL', date: '2026-11-03', kind: 'sold', out: ['c-01'], price: '30,50', who: 'Ana'});
	});

	await page.goto(url('trades'));
	await page.waitForSelector('.moves-row');
	assert.match(await page.locator('.moves-title').first().textContent(), /^Sold for R\$\s30,50 to Ana$/);
	await page.click('.moves-row');
	await page.waitForSelector('#move-edit');
	await page.click('#move-edit');
	await page.waitForSelector('#move-edit-form');
	assert.equal(await page.inputValue('#move-edit-price'), '30,50', 'the saved price, the Brazilian way');
	assert.equal(await page.getByRole('combobox', {exact: true, name: 'Currency'}).getAttribute('id'), 'move-edit-currency');
	assert.equal(await page.inputValue('#move-edit-who'), 'Ana');
	assert.equal(await page.locator('#move-edit-money').count(), 0, 'a sale\'s money always comes in');

	await page.fill('#move-edit-price', '1,2,3');
	await page.click('#move-edit-save');
	assert.equal(await page.locator('#move-edit-error').textContent(), 'Type the price as 30,50 or 1.500,00, or leave it empty.');

	await page.fill('#move-edit-price', '1.500');
	assert.match(await page.locator('#move-edit-price-read').textContent(), /^Saved as R\$\s1\.500,00$/);
	await page.fill('#move-edit-who', 'Ana Lima');
	await page.screenshot({fullPage: true, path: `${SHOTS}/moves-edit.png`});
	await page.click('#move-edit-save');

	await page.waitForFunction(() => document.querySelector('.moves-title')?.textContent.includes('Ana Lima'));
	assert.match(await page.locator('.moves-title').first().textContent(), /^Sold for R\$\s1\.500,00 to Ana Lima$/);
	assert.match(await page.locator('.moves-money').first().textContent(), /^Received R\$\s1\.500,00$/);
	assert.equal(await page.locator('#move-sheet[open]').count(), 0, 'the sheet closed');

	const saved = await untilInPage(page, 'the edited move', async () => {
		const {loadDocument} = await import('/pokemon-card-tracker/js/collection.js');
		const move = ((await loadDocument()).moves || [])[0];

		return move && move.price === 1500 ? move : null;
	});

	assert.deepEqual([saved.who, saved.out, saved.in, saved.kind], ['Ana Lima', ['c-01'], [], 'sold']);

	await page.goto(url('cards/en/tsa1-001'));
	await page.waitForSelector('#card-moves .card-move-out');
	assert.match(await page.locator('#card-moves').textContent(), /^Left: sold for R\$\s1\.500,00 to Ana Lima, 3 Nov( 2026)? \(English\)$/);

	// Undo after the edit puts the copy back in its pocket.
	await page.goto(url('trades'));
	await page.waitForSelector('.moves-row');
	await page.click('.moves-row');
	await page.click('#move-undo');
	await page.click('#move-undo-go');
	await page.waitForSelector('#moves-empty');

	const now = await state(page);

	assert.equal(now.cards['c-01'].deleted_at, null);
	assert.equal(now.pocket, 'c-01');
	assert.equal(now.moves[0].deleted, true);
	await done();
});

test('Edit saves only what was changed in the form: who changed on another phone while the form was open stays', async () => {
	const {done, page} = await phone();

	await page.waitForSelector('#cards-moves');
	await page.evaluate(async () => {
		const {applyMove} = await import('/pokemon-card-tracker/js/moves.js');

		await applyMove({currency: 'USD', date: '2026-11-03', kind: 'sold', out: ['c-01'], price: '1500', who: 'Ana'});
	});

	await page.goto(url('trades'));
	await page.waitForSelector('.moves-row');
	await page.click('.moves-row');
	await page.waitForSelector('#move-edit');
	await page.click('#move-edit');
	await page.waitForSelector('#move-edit-form');
	assert.equal(await page.inputValue('#move-edit-price'), '1.500,00');

	// Another phone's change to who reaches this phone while the form is open.
	await page.evaluate(async () => {
		const {editMove, liveMoves} = await import('/pokemon-card-tracker/js/moves.js');
		const {loadDocument} = await import('/pokemon-card-tracker/js/collection.js');

		await editMove(liveMoves(await loadDocument())[0].id, {who: 'Bia'});
	});
	await page.waitForFunction(() => document.querySelector('.moves-title')?.textContent.includes('Bia'));
	assert.equal(await page.inputValue('#move-edit-who'), 'Ana', 'the open form still shows what it opened with');

	await page.fill('#move-edit-note', 'Paid in cash');
	await page.click('#move-edit-save');

	const saved = await untilInPage(page, 'the note saved', async () => {
		const {loadDocument} = await import('/pokemon-card-tracker/js/collection.js');
		const move = ((await loadDocument()).moves || [])[0];

		return move && move.note === 'Paid in cash' ? move : null;
	});

	assert.deepEqual([saved.who, saved.price, saved.currency, saved.money], ['Bia', 1500, 'USD', 'in'], 'who stays as the other phone left it, and the price as it was');
	await done();
});

// A purchase (Eric, 2026-11-19), at the narrowest phone the app is made for.
const NARROW = {height: 740, width: 360};
const card = (cardId, language = 'en') => ({card_id: cardId, catalog: 'international', language, language_source: 'scan', variant_id: null});

// Nothing wider than the screen, and every control at least 44 px tall.
async function fitsNarrow(page, selector) {
	assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'no sideways scroll at 360 px');

	for (const box of await page.locator(selector).evaluateAll((els) => els.filter((el) => el.offsetParent).map((el) => ({height: el.getBoundingClientRect().height, id: el.id || el.className})))) {
		assert.ok(box.height >= 44, `${box.id} is ${box.height} px tall`);
	}
}

test('a purchase from the scanner: From offers earlier places, Price each card prices every scanned card, the total is their sum, and the card page and History say what each cost', async () => {
	const {done, page} = await phone({viewport: NARROW});

	await page.waitForSelector('#cards-moves');
	// Two earlier purchases, Liga the newer, and a sale to Ana, which is not
	// a place a purchase came from.
	await page.evaluate(async () => {
		const {applyMove} = await import('/pokemon-card-tracker/js/moves.js');
		const spare = {card_id: 'tsb2-090', catalog: 'international', language: 'en', language_source: 'manual', variant_id: null};

		await applyMove({date: '2026-11-01', in: [spare], kind: 'bought', price: '10', who: 'Feira de domingo'});
		await applyMove({date: '2026-11-05', in: [spare], kind: 'bought', price: '8', who: 'Liga'});
		await applyMove({date: '2026-11-06', kind: 'sold', out: ['c-05'], price: '3', who: 'Ana'});
	});

	// The scanner hands its tray over as a purchase: Bulbasaur, two
	// Charmanders (Copies 2), and a Charizard ex.
	await page.evaluate(async (cards) => {
		const {setPendingMove} = await import('/pokemon-card-tracker/js/moves.js');
		const {go} = await import('/pokemon-card-tracker/js/dom.js');

		setPendingMove({alternatives: ['gift'], from: 'scan', in: cards, items: {in: ['t1', 't2', 't3'], out: []}, kind: 'bought', out: []});
		go('trades/new');
	}, [
		{fields: card('tsa1-001'), info: {image: null, name: 'Bulbasaur', number: '001', setName: 'Test Alpha'}, n: 1},
		{fields: card('tsa1-004'), info: {image: null, name: 'Charmander', number: '004', setName: 'Test Alpha'}, n: 2},
		{fields: card('tsa1-006'), info: {image: null, name: 'Charizard ex', number: '006', setName: 'Test Alpha'}, n: 1},
	]);
	await page.waitForSelector('#move-form');
	await page.waitForFunction(() => document.getElementById('move-scanned').textContent.length > 0);
	assert.equal(await page.locator('#move-kind-bought').isChecked(), true);
	assert.equal(await page.textContent('.view-head h2'), 'Log a purchase', 'the title names a purchase');
	assert.equal(await page.textContent('label[for="move-who"]'), 'From');
	assert.equal(await page.textContent('#move-who-hint'), 'A store, site, event, or person');
	assert.equal(await page.getAttribute('#move-who', 'list'), 'move-who-sources');
	await page.waitForFunction(() => document.querySelectorAll('#move-who-sources option').length === 2);
	assert.deepEqual(await page.$$eval('#move-who-sources option', (options) => options.map((option) => option.value)), ['Liga', 'Feira de domingo'], 'earlier places, newest first, no sale');
	assert.deepEqual(await page.$$eval('#move-in-list .move-row', (rows) => rows.map((row) => row.dataset.card)), ['tsa1-001', 'tsa1-004', 'tsa1-006'], 'every scanned card is a row');
	assert.ok(await page.locator('#move-each').isVisible() || await page.locator('label[for="move-each"]').isVisible(), 'Price each card is offered');
	assert.equal(await page.locator('.move-card-price').count(), 0, 'one total by default');
	assert.ok(await page.locator('#move-price').isVisible());
	await page.screenshot({path: `${SHOTS}/moves-purchase-scan-360.png`});

	// Price each card: a price under every card, the total read-only.
	await page.locator('label[for="move-each"]').click();
	assert.equal(await page.locator('#move-in-list .move-card-price').count(), 3);
	assert.ok(await page.locator('#move-price').isHidden(), 'the total is not typed');
	assert.equal(await page.textContent('label[for="move-price-total"]'), 'Total');
	assert.equal(await page.textContent('#move-price-total'), '0,00');
	await page.locator('#move-price-total').scrollIntoViewIfNeeded();
	await page.screenshot({path: `${SHOTS}/moves-purchase-switch-360.png`});

	const inputs = page.locator('#move-in-list .move-card-price-input');

	await inputs.nth(0).fill('12');

	// Enter (Go on a phone's keyboard) in a card's price goes to the next
	// field, and never saves the form with Date, From, and Note below it
	// untouched (v86 review).
	const focused = () => page.evaluate(() => document.activeElement.id);

	assert.equal(await inputs.nth(0).getAttribute('enterkeyhint'), 'next');
	await inputs.nth(0).press('Enter');
	assert.equal(await focused(), await inputs.nth(1).getAttribute('id'), 'Enter goes to the next card\'s price');
	await inputs.nth(2).press('Enter');
	assert.equal(await focused(), 'move-date', 'from the last card\'s price to the Date');
	assert.equal(new URL(page.url()).pathname, `${BASE}trades/new`, 'not saved');
	assert.equal(await page.locator('#move-error').textContent(), '');
	await inputs.nth(1).fill('5,50');
	assert.match(await page.locator('#move-in-list .move-card-price .move-price-read').nth(1).textContent(), /^Saved as R\$\s5,50 each, R\$\s11,00 for 2$/);
	await inputs.nth(2).fill('1,2,3');
	assert.equal(await page.locator('#move-in-list .move-card-price .move-price-read').nth(2).textContent(), 'Type the price as 30,50 or 1.500,00, or leave it empty.');
	assert.equal(await page.textContent('#move-price-total'), '23,00', 'a card price it cannot read counts nothing');
	await page.click('#move-save');
	assert.equal(await page.locator('#move-error').textContent(), 'Type the price as 30,50 or 1.500,00, or leave it empty.');
	assert.equal(await page.evaluate(() => document.activeElement === document.querySelectorAll('#move-in-list .move-card-price-input')[2]), true, 'the card price it cannot read has the focus');
	assert.equal(new URL(page.url()).pathname, `${BASE}trades/new`, 'not saved');
	await inputs.nth(2).fill('');
	assert.match(await page.textContent('#move-price-read'), /^Saved as R\$\s23,00, the sum of the card prices$/);
	await page.fill('#move-who', 'Liga');
	await page.locator('#move-in-list').scrollIntoViewIfNeeded();
	await page.screenshot({path: `${SHOTS}/moves-purchase-each-360.png`});
	await page.screenshot({fullPage: true, path: `${SHOTS}/moves-purchase-each-360-full.png`});
	await fitsNarrow(page, '#move-form input:not([type="radio"]):not([type="checkbox"]), #move-form select, #move-save, #move-add-in, .move-row-remove, label[for="move-each"]');

	// Save: the move keeps each copy's price by its id, and the total.
	await page.click('#move-save');
	await page.waitForSelector('.moves-row');
	assert.match(await page.locator('.moves-title').first().textContent(), /^Bought for R\$\s23,00 from Liga$/);

	const saved = await untilInPage(page, 'the purchase', async () => {
		const {loadDocument} = await import('/pokemon-card-tracker/js/collection.js');
		const doc = await loadDocument();
		const move = (doc.moves || []).find((item) => item.who === 'Liga' && item.in.length === 4);

		return move ? {cards: move.in.map((id) => doc.cards.find((entry) => entry.id === id).card_id), in: move.in, in_prices: move.in_prices, price: move.price} : null;
	});

	assert.deepEqual(saved.cards, ['tsa1-001', 'tsa1-004', 'tsa1-004', 'tsa1-006']);
	assert.deepEqual(saved.in_prices, {[saved.in[0]]: 12, [saved.in[1]]: 5.5, [saved.in[2]]: 5.5}, 'Charizard ex has no price of its own');
	assert.equal(saved.price, 23);

	// History's sheet lists the cards with their prices.
	await page.locator('.moves-row').first().click();
	await page.waitForSelector('#move-sheet-in li');
	assert.deepEqual((await page.locator('#move-sheet-in li').allTextContents()).map((line) => line.replace(/\s/g, ' ')), ['Bulbasaur, R$ 12,00', 'Charmander (2 copies), R$ 5,50 each', 'Charizard ex, no price']);
	assert.equal(await page.textContent('#move-undo'), 'Undo this purchase');
	assert.match(await page.textContent('#move-sheet-money'), /^Paid R\$\s/, 'money out reads as paid');
	await page.screenshot({path: `${SHOTS}/moves-purchase-sheet-360.png`});

	// Edit: Price each card is on with the saved prices; a new price for
	// Bulbasaur makes the total 26,00.
	await page.click('#move-edit');
	await page.waitForSelector('#move-edit-form');
	assert.equal(await page.textContent('label[for="move-edit-who"]'), 'From');
	assert.equal(await page.getAttribute('#move-edit-who', 'list'), 'move-edit-who-sources');
	assert.deepEqual(await page.$$eval('#move-edit-who-sources option', (options) => options.map((option) => option.value)), ['Liga', 'Feira de domingo']);
	assert.equal(await page.locator('#move-edit-each').isChecked(), true);
	assert.deepEqual(await page.locator('#move-edit-cards .move-card-price-input').evaluateAll((els) => els.map((el) => el.value)), ['12,00', '5,50', '']);
	await page.locator('#move-edit-cards .move-card-price-input').first().fill('15');
	assert.equal(await page.textContent('#move-edit-price-total'), '26,00');
	await page.screenshot({path: `${SHOTS}/moves-purchase-edit-360.png`});
	await page.locator('#move-edit-cards .move-card-price-input').last().scrollIntoViewIfNeeded();
	await page.screenshot({path: `${SHOTS}/moves-purchase-edit-cards-360.png`});
	await fitsNarrow(page, '#move-edit-form input:not([type="checkbox"]), #move-edit-form select, #move-edit-save, #move-edit-cancel, label[for="move-edit-each"]');
	await page.click('#move-edit-save');
	await page.waitForFunction(() => /26,00/.test(document.querySelector('.moves-title')?.textContent || ''));

	const edited = await untilInPage(page, 'the edited purchase', async () => {
		const {loadDocument} = await import('/pokemon-card-tracker/js/collection.js');
		const move = ((await loadDocument()).moves || []).find((item) => item.who === 'Liga' && item.in.length === 4);

		return move && move.price === 26 ? move : null;
	});

	assert.deepEqual(edited.in_prices, {[saved.in[0]]: 15, [saved.in[1]]: 5.5, [saved.in[2]]: 5.5});
	assert.deepEqual(['price', 'currency', 'money', 'in_prices'].map((key) => edited.field_stamps[key]), Array(4).fill(edited.updated_at), 'one unit, one stamp');

	// The card pages say what each copy cost.
	await page.goto(url('cards/en/tsa1-001'));
	await page.waitForSelector('#card-moves .card-move-in');
	assert.match(await page.locator('#card-moves .card-move-in').textContent(), /^Came in: bought from Liga for R\$\s15,00, \d+ \w{3}( \d{4})? \(English\)$/);
	await page.screenshot({fullPage: true, path: `${SHOTS}/moves-purchase-card-page-360.png`});
	await page.goto(url('cards/en/tsa1-004'));
	await page.waitForSelector('#card-moves .card-move-in');
	assert.match(await page.locator('#card-moves .card-move-in').textContent(), /^Came in: bought from Liga for R\$\s5,50 each, \d+ \w{3}( \d{4})? \(2 copies, English\)$/);
	await page.goto(url('cards/en/tsa1-006'));
	await page.waitForSelector('#card-moves .card-move-in');
	assert.match(await page.locator('#card-moves .card-move-in').textContent(), /^Came in: bought from Liga, \d+ \w{3}( \d{4})? \(English\)$/, 'no price of its own');

	// Edit with Price each card off: one total, and the card prices go.
	await page.goto(url('trades'));
	await page.waitForSelector('.moves-row');
	await page.locator('.moves-row').first().click();
	await page.click('#move-edit');
	await page.waitForSelector('#move-edit-form');
	await page.locator('label[for="move-edit-each"]').click();
	assert.ok(await page.locator('#move-edit-cards').isHidden());
	await page.fill('#move-edit-price', '30');
	await page.click('#move-edit-save');

	const total = await untilInPage(page, 'one total', async () => {
		const {loadDocument} = await import('/pokemon-card-tracker/js/collection.js');
		const move = ((await loadDocument()).moves || []).find((item) => item.who === 'Liga' && item.in.length === 4);

		return move && move.price === 30 ? move : null;
	});

	assert.equal('in_prices' in total, false);
	await page.goto(url('cards/en/tsa1-001'));
	await page.waitForSelector('#card-moves .card-move-in');
	assert.match(await page.locator('#card-moves .card-move-in').textContent(), /^Came in: 1 of 4 cards bought for R\$\s30,00 from Liga, /, 'one total for four cards is not this card\'s price (QA, 2026-11-20)');
	await done();
});

test('From and Price each card are a purchase\'s only: a card added by hand gets its price under its tile, and other kinds keep their labels', async () => {
	const {done, page} = await phone({viewport: NARROW});

	await page.goto(url('trades/new'));
	await page.waitForSelector('#move-form');
	assert.equal(await page.textContent('label[for="move-who"]'), 'Sold to');
	assert.ok(await page.locator('#move-who-hint').isHidden());
	assert.equal(await page.getAttribute('#move-who', 'list'), null, 'no suggestions on a sale');
	assert.ok(await page.locator('label[for="move-each"]').isHidden());

	await pickKind(page, 'bought');
	assert.equal(await page.textContent('label[for="move-who"]'), 'From');
	assert.ok(await page.locator('#move-who-hint').isVisible());
	assert.equal(await page.getAttribute('#move-who', 'list'), 'move-who-sources');

	await page.click('#move-add-in');
	await page.fill('#move-in-search', 'tsb2-090');
	await page.click('#move-in-go');
	await page.waitForSelector('#move-in-results [data-card="tsb2-090"]');
	await page.click('#move-in-results [data-card="tsb2-090"]');
	await page.waitForSelector('#move-in-add');
	await page.fill('#move-in-count', '3');
	await page.click('#move-in-add');
	await page.waitForSelector('#move-in-list [data-card="tsb2-090"]');

	await page.locator('label[for="move-each"]').click();
	await page.waitForSelector('#move-in-list .pick-cell .move-card-price');
	assert.equal(await page.textContent('#move-in-list .move-card-price label'), 'Price each');
	await page.locator('#move-in-list .move-card-price-input').fill('4');
	assert.equal(await page.textContent('#move-price-total'), '12,00', 'three copies at 4,00 each');
	await page.locator('#move-in-list .move-card-price-input').scrollIntoViewIfNeeded();
	await page.screenshot({path: `${SHOTS}/moves-purchase-hand-360.png`});
	await fitsNarrow(page, '#move-form input:not([type="radio"]):not([type="checkbox"]), #move-form select, #move-save, #move-add-in, label[for="move-each"]');

	// Other kinds: their own labels, no switch, no card prices.
	await pickKind(page, 'traded');
	assert.equal(await page.textContent('label[for="move-who"]'), 'Traded with');
	assert.ok(await page.locator('label[for="move-each"]').isHidden());
	assert.equal(await page.locator('#move-in-list .move-card-price').count(), 0);
	assert.ok(await page.locator('#move-price').isVisible());
	assert.equal(await page.textContent('label[for="move-price"]'), 'Cash added (optional)');

	// Back to Bought: the switch and the typed price are as they were.
	await pickKind(page, 'bought');
	assert.equal(await page.inputValue('#move-in-list .move-card-price-input'), '4');
	await page.click('#move-save');
	await page.waitForSelector('.moves-row');
	assert.match(await page.locator('.moves-title').first().textContent(), /^Bought for R\$\s12,00$/);
	await done();
});
