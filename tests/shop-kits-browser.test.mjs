// Browser tests for the Shop's Kits (js/shop-kits.js and its hooks in
// js/shop-view.js, plans/hotaru-bundles-plan.md): ticking cards and making a
// kit at a percent off or a typed price, with the live preview; the Kits
// section with its state, Turn off, and Delete; the refill after Publish,
// when a kit's copy is no longer for sale; an order's cards grouped under
// their kit; and the screen before supabase/store-bundles.sql has been run.
// Headless Chromium against tests/pages-server.mjs, signed in as the
// family's owner.
//
// Supabase is tests/fake-supabase.mjs; store_sync, the order calls, and the
// kit calls are answered here, following supabase/store-bundles.sql, whose
// rules are checked against Postgres by tests/store-bundles-sql-check.sh.
// The copies are tests/trade-harness.mjs's invented ones, priced here.
//
// Run: PLAYWRIGHT=/path/to/node_modules/playwright node --test tests/shop-kits-browser.test.mjs
// Screenshots: /tmp/shop-kits-*.png, or under SHOTS when set.

import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createRequire} from 'node:module';
import {after, before, describe, test} from 'node:test';

import {fakePokeApi} from './fake-pokeapi.mjs';
import {FakeSupabase} from './fake-supabase.mjs';
import {BASE, documentWith, fakeServices, indexRecords, seed} from './my-cards-fixtures.mjs';
import {startPagesServer} from './pages-server.mjs';
import {SPARE_COPIES} from './trade-harness.mjs';

const require = createRequire(import.meta.url);
const {chromium} = require(process.env.PLAYWRIGHT || 'playwright');

const SHOTS = process.env.SHOTS || '/tmp';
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

// Charmander EN (c-02 marked For sale, c-04 a spare), Charizard ex, and
// Pikachu, each at R$ 5,00.
const PRICED = new Set(['c-02', 'c-04', 'c-07', 'c-08', 'c-09', 'c-10']);
const COPIES = SPARE_COPIES.map((entry) => (PRICED.has(entry.id) ? {...entry, sale_price: 5, ...(entry.id === 'c-02' ? {for_sale: true} : {})} : entry));

// What the server knows of each listing, as store_listings holds it.
const LISTINGS = {
	'c-02': {card_id: 'tsa1-004', condition: 'Near Mint', language: 'en', name: 'Charmander', number: '004'},
	'c-04': {card_id: 'tsa1-004', condition: 'Near Mint', language: 'en', name: 'Charmander', number: '004'},
	'c-07': {card_id: 'tsa1-006', condition: null, language: 'en', name: 'Charizard ex', number: '006'},
	'c-08': {card_id: 'tsa1-006', condition: null, language: 'en', name: 'Charizard ex', number: '006'},
	'c-09': {card_id: 'tsb2-025', condition: null, language: 'en', name: 'Pikachu', number: '025'},
	'c-10': {card_id: 'tsb2-025', condition: null, language: 'en', name: 'Pikachu', number: '025'},
};

// Sealed units (Eric, 2026-11-30: kits may hold sealed products): an
// invented Booster Box at R$ 50,00 with units u-1 to u-3, and an ETB at
// R$ 30,00 with u-9.
const PRODUCTS = [
	{id: 'p-box', name: 'Booster Box Teste', photos: ['sealed/p-box/a.jpg'], price_brl: 50, units: ['u-1', 'u-2', 'u-3']},
	{id: 'p-etb', name: 'ETB Teste', photos: ['sealed/p-etb/a.jpg'], price_brl: 30, units: ['u-9']},
];

for (const product of PRODUCTS) {
	for (const id of product.units) {
		LISTINGS[id] = {card_id: product.id, condition: null, image_path: product.photos[0], kind: 'sealed', language: null, name: product.name, number: null, price_brl: product.price_brl};
	}
}

const cents = (brl) => Math.round(brl * 100);

// The kit calls as supabase/store-bundles.sql answers them, over an
// in-memory table; statuses are the listings' ({<id>: 'sold'}).
async function attachStore(page, {kits = [], orders = [], products = PRODUCTS, setUp = true, statuses = {}} = {}) {
	const calls = [];
	const row = (kit) => {
		const items = kit.items.map((id) => ({finish: null, image_path: null, kind: 'single', price_brl: 5, ...LISTINGS[id], listing_id: id, set_name: 'Test Alpha', status: statuses[id] || 'available'}));
		const sum = items.reduce((total, item) => total + cents(item.price_brl), 0) / 100;
		const price = kit.price_mode === 'fixed' ? kit.price_brl : Math.floor(cents(sum) * (1000 - kit.discount_pct * 10) / 1000) / 100;

		return {...kit, available: kit.active && items.every((item) => item.status === 'available'), created_at: '2026-11-25T00:00:00Z', items, price, sum};
	};
	const reply = (route, body, status = 200) => route.fulfill({body: JSON.stringify(body), contentType: 'application/json', status});

	// Every priced copy is live (or as statuses says), so the automatic path
	// sends them back and the refill reads them as on HOTARU (v128 review,
	// Low 1: a kit takes only a copy store_sync names as available).
	await page.route('**/rest/v1/rpc/store_sync', (route) => reply(route, Object.fromEntries((route.request().postDataJSON().listings || []).map((one) => [one.id, {image_path: null, status: statuses[one.id] || 'available'}]))));
	await page.route('**/rest/v1/rpc/listing_status', (route) => reply(route, Object.fromEntries((route.request().postDataJSON().ids || []).map((id) => [id, statuses[id] || 'available']))));
	await page.route('**/rest/v1/rpc/store_catalog', (route) => reply(route, []));
	await page.route('**/rest/v1/rpc/store_orders_open', (route) => reply(route, orders));
	// store_sealed lists only the units for sale.
	await page.route('**/rest/v1/rpc/store_sealed', (route) => reply(route, products.map((product) => ({...product, units: product.units.filter((id) => !statuses[id] || statuses[id] === 'available')})).filter((product) => product.units.length)));
	await page.route(/\/rest\/v1\/rpc\/(store_bundles_admin|save_bundle|delete_bundle)$/, (route) => {
		const name = route.request().url().split('/rpc/')[1];
		const args = route.request().postDataJSON() || {};

		calls.push([name, args]);

		if (!setUp) {
			return reply(route, {code: 'PGRST202', details: null, hint: null, message: `Could not find the function public.${name} without parameters in the schema cache`}, 404);
		}

		if (name === 'store_bundles_admin') {
			return reply(route, kits.map(row));
		}

		if (name === 'save_bundle') {
			const kit = {...args.kit, id: args.kit.id || randomUUID()};
			const at = kits.findIndex((one) => one.id === kit.id);

			if (at < 0) {
				kits.unshift(kit);
			}
			else {
				kits[at] = kit;
			}

			return reply(route, row(kit));
		}

		const at = kits.findIndex((one) => one.id === args.kit_id);

		if (at >= 0) {
			kits.splice(at, 1);
		}

		return reply(route, at >= 0);
	});

	return {calls, kits};
}

// A phone signed in as the family's owner, whose copies are on the server.
async function ownerPhone(options) {
	const fake = new FakeSupabase();
	const user = fake.addUser('owner@example.test');
	const context = await browser.newContext({serviceWorkers: 'block', viewport: {height: 844, width: 390}});

	await fakeServices(context);
	await fakePokeApi(context);
	await fake.attach(context, 'owner');
	fake.documents.set(user.id, {
		doc: {...documentWith(COPIES), person: undefined, user_id: undefined},
		updated_at: fake.now(),
		user_id: user.id,
	});

	const page = await context.newPage();
	const errors = [];

	page.on('pageerror', (err) => errors.push(err.message));

	const store = await attachStore(page, options);

	await seed(page, server.origin, {binders: [], copies: [], index: indexRecords()});
	await page.goto(`${server.origin}${BASE}signin`);
	await page.fill('#signin-email', user.email);
	await page.click('button:has-text("Send link")');
	await page.waitForSelector('#check-email');
	await page.goto(`${server.origin}${BASE}?code=${fake.issueCode(user.email)}`);
	await page.waitForSelector('#account.avatar');
	await page.waitForFunction(() => {
		const line = document.getElementById('sync-status');

		return line && !line.hidden && line.textContent === 'Synced';
	}, null, TIMEOUT);

	return {context, errors, page, store};
}

async function openShop(page) {
	await page.goto(`${server.origin}${BASE}shop`);
	await page.locator('.shop-row').first().waitFor(TIMEOUT);
	await page.click('#shop-filter input[value="all"] + span');
	await page.locator('#shop-kits').waitFor({state: 'attached', ...TIMEOUT});
}

// Prices, Kits, and Orders are tabs (Eric, 2026-11-26).
const showTab = (page, name) => page.click(`#shop-tab-${name}`);

const text = async (locator) => plain(await locator.textContent());

const tick = (page, cardId) => page.check(`#shop-international-${cardId}-en-pick`);

// The ticked cards' bar slides in; it is measured once it has settled.
const settled = (page) => page.waitForFunction(() => {
	const bar = document.getElementById('shop-selbar');

	return bar && !bar.hidden && bar.getAnimations().length === 0;
}, null, TIMEOUT);

describe('Shop kits', () => {
	test('ticked cards become a kit at a percent off, and the section shows it on HOTARU', async () => {
		const {context, errors, page, store} = await ownerPhone();

		await openShop(page);
		await showTab(page, 'kits');
		await page.locator('#shop-kits').waitFor(TIMEOUT);
		assert.equal(await text(page.locator('#shop-kits-title')), 'Kits');
		assert.equal(await text(page.locator('#shop-tab-kits')), 'Kits');
		assert.match(await text(page.locator('#shop-kits-note')), /^On the Prices tab, tick 2 or more priced cards/);
		await showTab(page, 'prices');
		assert.equal(await page.locator('#shop-kit-make').isVisible(), false, 'no kit button before two ticks');

		await tick(page, 'tsa1-004');
		assert.equal(await page.locator('#shop-kit-make').isVisible(), false, 'one tick is not a kit');
		await tick(page, 'tsa1-006');
		await tick(page, 'tsb2-025');
		assert.equal(await text(page.locator('#shop-kit-make')), 'Kit 3 selected');

		// Kit sits beside Fill and matches it: one line, a 44 px tap height
		// (Eric, 2026-11-25: squeezed among the text links, it wrapped).
		const [fill, kitBox] = await Promise.all([page.locator('#shop-bulk-set').boundingBox(), page.locator('#shop-kit-make').boundingBox()]);

		assert.equal(kitBox.height, fill.height);
		assert.ok(kitBox.height >= 44 && kitBox.height < 60, `Kit is ${kitBox.height} px tall`);
		assert.equal(await page.locator('#shop-bulk > #shop-kit-make').count(), 1, 'in the price row, not the text links');
		await page.click('#shop-kit-make');
		await page.locator('#shop-kit-sheet').waitFor(TIMEOUT);

		assert.equal(await page.locator('#shop-kit-cards li').count(), 3);
		assert.equal(await page.getAttribute('#shop-kit-name', 'placeholder'), 'Charmander + Charizard ex + Pikachu');
		assert.equal(await text(page.locator('#shop-kit-preview')), '3 cards, R$ 15,00 apart.');
		await page.fill('#shop-kit-amount', '5');
		assert.equal(await text(page.locator('#shop-kit-preview')), '3 cards, R$ 15,00 apart. Kit: R$ 14,25, 5% off.');
		await page.fill('#shop-kit-amount', '95');
		await page.click('#shop-kit-save');
		assert.match(await text(page.locator('#shop-kit-error')), /^Type a discount from 1% to 90%/);
		await page.fill('#shop-kit-amount', '5');
		await page.fill('#shop-kit-name', 'Trio');
		await page.screenshot({path: `${SHOTS}/shop-kits-sheet.png`});
		await page.click('#shop-kit-save');
		await page.locator('#shop-kit-sheet').waitFor({state: 'detached', ...TIMEOUT});

		const saved = store.calls.find(([name]) => name === 'save_bundle')[1].kit;

		assert.equal(saved.name, 'Trio');
		assert.equal(saved.price_mode, 'percent');
		assert.equal(saved.discount_pct, 5);
		assert.equal(saved.price_brl, null);
		assert.equal(saved.items.length, 3);
		assert.equal(new Set(saved.items.map((id) => LISTINGS[id].card_id)).size, 3, 'one copy of each card');

		const kit = page.locator('.shop-kit').first();

		await page.waitForFunction(() => document.getElementById('shop-tab-kits').textContent === 'Kits (1)', null, TIMEOUT);
		await showTab(page, 'kits');
		await kit.waitFor(TIMEOUT);
		assert.equal(await text(page.locator('#shop-kits-title')), 'Kits (1)');
		assert.equal(await text(kit.locator('.shop-kit-price')), 'R$ 14,25 · 5% off · R$ 15,00 apart');
		assert.equal(await text(kit.locator('.shop-kit-state')), 'On HOTARU.');
		assert.equal(await page.locator('.shop-picked').count(), 0, 'the ticks clear once saved');
		await page.screenshot({fullPage: true, path: `${SHOTS}/shop-kits-section.png`});
		assert.deepEqual(errors, []);
		await context.close();
	});

	test('a bar at the bottom carries the ticked cards\' actions while anything is ticked', async () => {
		const {context, errors, page} = await ownerPhone();

		await openShop(page);
		assert.equal(await page.locator('#shop-selbar').isHidden(), true, 'nothing ticked, no bar');

		await tick(page, 'tsb2-025');
		await page.locator('#shop-selbar').waitFor(TIMEOUT);
		assert.equal(await text(page.locator('#shop-selbar-count')), '1 selected');
		assert.equal(await page.getAttribute('#shop-selbar-count', 'aria-live'), 'polite');
		assert.equal(await page.isDisabled('#shop-selbar-kit'), true, 'a kit needs two');
		assert.equal(await page.getAttribute('#shop-selbar-kit', 'aria-label'), 'Kit: tick 2 or more cards');

		// Reachable where the thumb is: inside the viewport, 44 px tall.
		await settled(page);

		const bar = await page.locator('#shop-selbar').boundingBox();
		const fill = await page.locator('#shop-selbar-fill').boundingBox();

		assert.ok(bar.y + bar.height <= 844, 'the bar is on screen');
		assert.ok(fill.height >= 44);

		// The bar belongs to Prices: another tab hides it, and the ticks stay.
		await showTab(page, 'orders');
		assert.equal(await page.locator('#shop-selbar').isVisible(), false, 'no bar on Orders');
		await showTab(page, 'prices');
		await page.locator('#shop-selbar').waitFor(TIMEOUT);
		assert.equal(await text(page.locator('#shop-selbar-count')), '1 selected');

		await tick(page, 'tsa1-006');
		assert.equal(await text(page.locator('#shop-selbar-count')), '2 selected');
		assert.equal(await page.isDisabled('#shop-selbar-kit'), false);
		await page.click('#shop-selbar-kit');
		await page.locator('#shop-kit-sheet').waitFor(TIMEOUT);
		assert.equal(await page.locator('#shop-kit-cards li').count(), 2);
		await page.click('#shop-kit-close');
		await page.locator('#shop-kit-sheet').waitFor({state: 'detached', ...TIMEOUT});

		// Fill from the bar types the price as a draft and clears the ticks;
		// the bar leaves and the Save bar shows.
		await page.fill('#shop-selbar-price', '7');
		await page.click('#shop-selbar-fill');
		await page.locator('#shop-selbar').waitFor({state: 'hidden', ...TIMEOUT});
		await page.locator('#shop-savebar').waitFor(TIMEOUT);
		assert.equal(await page.inputValue('#shop-international-tsb2-025-en .shop-price-input'), '7,00');

		// Ticked again with the Save bar showing: the bar rides above it.
		await tick(page, 'tsa1-004');
		await settled(page);

		const [above, save] = await Promise.all([page.locator('#shop-selbar').boundingBox(), page.locator('#shop-savebar').boundingBox()]);

		assert.ok(above.y + above.height <= save.y + 1, 'the ticked cards\' bar sits above the Save bar');
		await page.click('#shop-selbar-clear');
		await page.locator('#shop-selbar').waitFor({state: 'hidden', ...TIMEOUT});
		assert.deepEqual(errors, []);
		await context.close();
	});

	test('a typed price shows the percent it works out to, and warns when it is no discount', async () => {
		const {context, errors, page, store} = await ownerPhone({kits: [{active: true, description: null, discount_pct: 5, id: 'k1', items: ['c-04', 'c-08'], name: 'Duo', price_brl: null, price_mode: 'percent'}]});

		await openShop(page);
		await showTab(page, 'kits');
		await page.locator('#kit-k1').waitFor(TIMEOUT);
		await page.locator('#kit-k1 button:has-text("Edit")').click();
		await page.locator('#shop-kit-sheet').waitFor(TIMEOUT);
		assert.equal(await page.inputValue('#shop-kit-amount'), '5');
		await page.click('#shop-kit-mode input[value="fixed"] + span');
		await page.fill('#shop-kit-amount', '9');
		assert.equal(await text(page.locator('#shop-kit-preview')), '2 cards, R$ 10,00 apart. Kit: R$ 9,00, 10% off.');
		await page.fill('#shop-kit-amount', '10');
		assert.equal(await text(page.locator('#shop-kit-preview')), '2 cards, R$ 10,00 apart. Kit: R$ 10,00. No discount: the cards cost R$ 10,00 apart.');
		await page.fill('#shop-kit-amount', '9');
		await page.click('#shop-kit-save');
		await page.locator('#shop-kit-sheet').waitFor({state: 'detached', ...TIMEOUT});

		const saved = store.calls.filter(([name]) => name === 'save_bundle').pop()[1].kit;

		assert.deepEqual([saved.id, saved.price_mode, saved.price_brl, saved.discount_pct, saved.items], ['k1', 'fixed', 9, null, ['c-04', 'c-08']]);
		await page.waitForFunction(() => document.querySelector('#kit-k1 .shop-kit-price').textContent.replace(/\s/g, ' ').startsWith('R$ 9,00'), null, TIMEOUT);
		assert.equal(await text(page.locator('#kit-k1 .shop-kit-price')), 'R$ 9,00 · 10% off · R$ 10,00 apart');

		// Turn off, then Delete with its question.
		await page.locator('#kit-k1 button:has-text("Turn off")').click();
		await page.waitForFunction(() => document.querySelector('#kit-k1 .shop-kit-state').textContent === 'Off: not on HOTARU.', null, TIMEOUT);
		await page.locator('#kit-k1 button:has-text("Delete")').click();
		assert.equal(await text(page.locator('#kit-k1 .shop-kit-ask')), 'Delete Duo? Its cards stay for sale one by one.');
		await page.locator('#kit-k1 button:has-text("Delete kit")').click();
		await page.locator('#kit-k1').waitFor({state: 'detached', ...TIMEOUT});
		assert.equal(store.calls.filter(([name]) => name === 'delete_bundle').length, 1);
		assert.deepEqual(errors, []);
		await context.close();
	});

	test('after Publish, a kit whose copy is gone takes another listed copy of the same card', async () => {
		const kits = [{active: true, description: null, discount_pct: 5, id: 'k2', items: ['c-04', 'c-08'], name: 'Duo', price_brl: null, price_mode: 'percent'}];
		const {context, errors, page, store} = await ownerPhone({kits, statuses: {'c-04': 'reserved'}});

		await openShop(page);
		await showTab(page, 'kits');
		await page.locator('#kit-k2').waitFor(TIMEOUT);

		// The refill runs after the Shop's first Publish.
		for (let waited = 0; !store.calls.some(([name]) => name === 'save_bundle') && waited < 20000; waited += 200) {
			await page.waitForTimeout(200);
		}

		const saves = store.calls.filter(([name]) => name === 'save_bundle');

		assert.equal(saves.length, 1, 'one refill');
		assert.deepEqual(saves[0][1].kit.items, ['c-02', 'c-08'], 'Charmander c-04 is held by an order, so c-02 takes its place');
		assert.deepEqual(errors, []);
		await context.close();
	});

	test('ticked cards and a sealed product make a mixed kit, its lines showing the product\'s name and photo', async () => {
		const {context, errors, page, store} = await ownerPhone();

		await openShop(page);
		await tick(page, 'tsa1-004');
		await tick(page, 'tsa1-006');
		await page.click('#shop-kit-make');
		await page.locator('#shop-kit-sealed-box').waitFor(TIMEOUT);
		assert.deepEqual((await page.locator('#shop-kit-sealed li').allTextContents()).map(plain), ['Booster Box Teste · R$ 50,00 · 3 units for saleAdd', 'ETB Teste · R$ 30,00 · 1 unit for saleAdd']);
		await page.click('#shop-kit-sealed li[data-id="p-box"] button');
		assert.equal(await page.locator('#shop-kit-cards li').count(), 3);
		assert.equal(await text(page.locator('#shop-kit-preview')), '3 items, R$ 60,00 apart.');
		assert.equal(await text(page.locator('#shop-kit-sealed li[data-id="p-box"] .shop-kit-sealed-name')), 'Booster Box Teste · R$ 50,00 · 2 units for sale');
		assert.match(await page.getAttribute('#shop-kit-cards li.shop-kit-sealed img', 'src'), /\/storage\/v1\/object\/public\/store\/sealed\/p-box\/a\.jpg$/);
		await page.fill('#shop-kit-amount', '10');
		await page.fill('#shop-kit-name', 'Mix');
		await page.screenshot({path: `${SHOTS}/shop-kits-mixed-sheet.png`});
		await page.click('#shop-kit-save');
		await page.locator('#shop-kit-sheet').waitFor({state: 'detached', ...TIMEOUT});

		const saved = store.calls.find(([name]) => name === 'save_bundle')[1].kit;

		assert.equal(saved.items.length, 3);
		assert.equal(saved.items[2], 'u-1', 'one unit of the product, the oldest');
		await showTab(page, 'kits');

		const kit = page.locator('.shop-kit').first();

		await kit.waitFor(TIMEOUT);
		assert.equal(await text(kit.locator('.shop-kit-cards li.shop-kit-sealed')), 'Booster Box Teste · Sealed · R$ 50,00');
		assert.equal(await kit.locator('.shop-kit-cards li.shop-kit-sealed img').count(), 1);
		assert.equal(await text(kit.locator('.shop-kit-price')), 'R$ 54,00 · 10% off · R$ 60,00 apart');
		assert.deepEqual(errors, []);
		await context.close();
	});

	test('New kit on the Kits tab makes a kit of sealed products alone', async () => {
		const {context, errors, page, store} = await ownerPhone({kits: [{active: true, description: null, discount_pct: 5, id: 'k5', items: ['c-04', 'u-2'], name: 'Old', price_brl: null, price_mode: 'percent'}]});

		await openShop(page);
		await showTab(page, 'kits');
		await page.locator('#shop-kit-new').click();
		await page.locator('#shop-kit-sealed-box').waitFor(TIMEOUT);
		assert.equal(await page.locator('#shop-kit-cards li').count(), 0);
		await page.click('#shop-kit-sealed li[data-id="p-box"] button');
		await page.fill('#shop-kit-amount', '5');
		await page.click('#shop-kit-save');
		assert.equal(await text(page.locator('#shop-kit-error')), 'A kit holds 2 to 20 items.');
		await page.click('#shop-kit-sealed li[data-id="p-etb"] button');
		assert.equal(await page.isDisabled('#shop-kit-sealed li[data-id="p-etb"] button'), true, 'the ETB has no unit left to give');
		assert.equal(await text(page.locator('#shop-kit-preview')), '2 items, R$ 80,00 apart. Kit: R$ 76,00, 5% off.');
		assert.equal(await page.getAttribute('#shop-kit-name', 'placeholder'), 'Booster Box Teste + ETB Teste');
		await page.screenshot({path: `${SHOTS}/shop-kits-sealed-sheet.png`});
		await page.click('#shop-kit-save');
		await page.locator('#shop-kit-sheet').waitFor({state: 'detached', ...TIMEOUT});

		const saved = store.calls.filter(([name]) => name === 'save_bundle').pop()[1].kit;

		assert.deepEqual(saved.items, ['u-1', 'u-9'], 'u-2 is in another kit, so the box gives u-1');
		assert.equal(saved.name, 'Booster Box Teste + ETB Teste');
		assert.deepEqual(errors, []);
		await context.close();
	});

	test('an outside tap closes an untouched kit sheet but not one with typed text; a long description shows its count', async () => {
		const {context, errors, page, store} = await ownerPhone();

		await openShop(page);
		await showTab(page, 'kits');
		await page.locator('#shop-kit-new').click();
		await page.locator('#shop-kit-sheet').waitFor(TIMEOUT);
		await page.mouse.click(8, 8);
		await page.locator('#shop-kit-sheet').waitFor({state: 'detached', ...TIMEOUT});

		// Eric, 2026-11-30: a pasted sealed description was cut at 500.
		await page.locator('#shop-kit-new').click();
		await page.locator('#shop-kit-sheet').waitFor(TIMEOUT);
		assert.equal(await page.getAttribute('#shop-kit-description', 'maxlength'), '2000');
		await page.fill('#shop-kit-description', 'Booster box. '.repeat(100));
		assert.equal(await page.isVisible('#shop-kit-description-count'), false, 'no count up to 1500');
		await page.fill('#shop-kit-description', 'x'.repeat(1800));
		assert.equal(await text(page.locator('#shop-kit-description-count')), '1800 of 2000 characters');
		await page.fill('#shop-kit-description', 'y'.repeat(2400));
		assert.equal((await page.inputValue('#shop-kit-description')).length, 2000);
		assert.equal(await text(page.locator('#shop-kit-description-count')), '2000 of 2000 characters');

		// Typed text: an outside tap keeps the sheet; Escape still closes it.
		await page.mouse.click(8, 8);
		await page.waitForTimeout(300);
		assert.equal(await page.isVisible('#shop-kit-sheet'), true, 'typed text keeps the sheet open');
		await page.keyboard.press('Escape');
		await page.locator('#shop-kit-sheet').waitFor({state: 'detached', ...TIMEOUT});

		// An added item counts as an edit too.
		await page.locator('#shop-kit-new').click();
		await page.click('#shop-kit-sealed li[data-id="p-box"] button');
		await page.mouse.click(8, 8);
		await page.waitForTimeout(300);
		assert.equal(await page.isVisible('#shop-kit-sheet'), true, 'an added item keeps the sheet open');
		await page.click('#shop-kit-close');
		await page.locator('#shop-kit-sheet').waitFor({state: 'detached', ...TIMEOUT});
		assert.equal(store.calls.filter(([name]) => name === 'save_bundle').length, 0);
		assert.deepEqual(errors, []);
		await context.close();
	});

	test('after Publish, a kit\'s sealed unit that is sold takes another available unit of the product', async () => {
		const kits = [{active: true, description: null, discount_pct: 5, id: 'k6', items: ['c-08', 'u-1', 'u-2'], name: 'Boxes', price_brl: null, price_mode: 'percent'}];
		const {context, errors, page, store} = await ownerPhone({kits, statuses: {'u-1': 'sold'}});

		await openShop(page);
		await showTab(page, 'kits');
		await page.locator('#kit-k6').waitFor(TIMEOUT);

		// The refill runs after the Shop's first Publish.
		for (let waited = 0; !store.calls.some(([name]) => name === 'save_bundle') && waited < 20000; waited += 200) {
			await page.waitForTimeout(200);
		}

		const saves = store.calls.filter(([name]) => name === 'save_bundle');

		assert.equal(saves.length, 1, 'one refill');
		assert.deepEqual(saves[0][1].kit.items, ['c-08', 'u-3', 'u-2'], 'u-1 sold and u-2 is already in the kit, so u-3 takes its place');
		await page.waitForFunction(() => document.querySelector('#kit-k6 .shop-kit-state').textContent === 'On HOTARU.', null, TIMEOUT);
		assert.deepEqual(errors, []);
		await context.close();
	});

	test('an order lists a kit\'s cards under the kit, and a Shop without the kits SQL says so', async () => {
		const items = [
			{bundle_id: null, bundle_name: null, card_id: 'tsb2-025', condition: null, kind: 'single', language: 'en', listing_id: 'c-10', name: 'Pikachu', number: '025', price_brl: 5, set_name: 'Test Alpha'},
			{bundle_id: 'k3', bundle_name: 'Duo', card_id: 'tsa1-004', condition: 'Near Mint', finish: 'Reverse Holo', kind: 'single', language: 'en', listing_id: 'c-04', name: 'Charmander', number: '004', price_brl: 4.75, set_name: 'Test Alpha'},
			{bundle_id: 'k3', bundle_name: 'Duo', card_id: 'tsa1-006', condition: null, kind: 'single', language: 'en', listing_id: 'c-08', name: 'Charizard ex', number: '006', price_brl: 4.75, set_name: 'Test Alpha'},
		];
		const orders = [{code: 'HTR-0009', created_at: new Date().toISOString(), id: '00000000-0000-4000-8000-000000000009', items, name: 'Ana', note: null, paid_at: null, phone: '81 99999-0000', receipt_at: null, receipt_path: null, reserved_until: new Date(Date.now() + 40 * 3600e3).toISOString(), status: 'pending', total: 14.5}];
		const {context, errors, page} = await ownerPhone({orders, setUp: false});

		await openShop(page);
		await showTab(page, 'orders');
		await page.locator('#order-HTR-0009').waitFor(TIMEOUT);

		// Pikachu, listed without a finish, is named by the card's only
		// priced finish once the Shop has read its record in the background
		// (shop-view.js refreshOrderFinishes, v142): waited for, as read at
		// once it could be either.
		await page.waitForFunction(() => /· Normal ·/.test((document.querySelector('#order-HTR-0009 .shop-order-items > li') || {}).textContent || ''), null, TIMEOUT);

		const lines = await page.locator('#order-HTR-0009 .shop-order-items > li').allTextContents();

		assert.equal(lines.length, 2);
		assert.equal(plain(lines[0]), 'Pikachu · #025 · Normal · Test Alpha · English · R$ 5,00');
		assert.equal(await text(page.locator('#order-HTR-0009 .shop-order-kit-name')), 'Kit Duo · R$ 9,50');
		assert.equal(await page.locator('#order-HTR-0009 .shop-order-kit li').count(), 2);
		// A kit's cards name their finish too, as they are picked one by one.
		assert.equal(plain((await page.locator('#order-HTR-0009 .shop-order-kit li').allTextContents())[0]), 'Charmander · #004 · Reverse Holo · Test Alpha · English · Near Mint');

		// The checklist ticks the single and each of the kit's cards, not
		// the kit's name.
		assert.equal(await page.locator('#order-HTR-0009 .shop-order-kit li input[type="checkbox"]').count(), 2);
		assert.equal(await page.locator('#order-HTR-0009 .shop-order-items input[type="checkbox"]').count(), 3);
		assert.equal(await text(page.locator('#order-HTR-0009 .shop-order-progress')), 'Separated 0 of 3');
		await page.screenshot({fullPage: true, path: `${SHOTS}/shop-kits-order.png`});
		await showTab(page, 'kits');
		assert.equal(await text(page.locator('#shop-kits-problem')), 'Kits are not set up yet: run supabase/store-bundles.sql in the Supabase SQL Editor.');
		assert.deepEqual(errors, []);
		await context.close();
	});
});
