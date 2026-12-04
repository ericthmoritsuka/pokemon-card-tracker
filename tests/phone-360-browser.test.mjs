// Browser check for a 360 px phone (the 2026-12-04 polish pass): the card
// page of a copy in a binder with a long name does not scroll sideways
// (css/copies.css .copy-place), and the Shop's four tabs stay inside their
// switch with the Orders count pill (css/shop.css), each tab at least
// 40 px tall. Headless Chromium against tests/pages-server.mjs; the Shop is
// signed in as the owner on tests/fake-supabase.mjs.
//
// Run: PLAYWRIGHT=/path/to/node_modules/playwright node --test tests/phone-360-browser.test.mjs

import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {after, before, test} from 'node:test';

import {fakePokeApi} from './fake-pokeapi.mjs';
import {FakeSupabase} from './fake-supabase.mjs';
import {BASE, BINDERS, COPIES, documentWith, fakeServices, indexRecords, seed} from './my-cards-fixtures.mjs';
import {startPagesServer} from './pages-server.mjs';
import {SPARE_COPIES} from './trade-harness.mjs';

const require = createRequire(import.meta.url);
const {chromium} = require(process.env.PLAYWRIGHT || 'playwright');

const PHONE = {deviceScaleFactor: 3, hasTouch: true, isMobile: true, serviceWorkers: 'block', viewport: {height: 780, width: 360}};
const TIMEOUT = {timeout: 20000};
const LONG = 'Kanto starters and friends, the big blue binder';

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

const sideways = (page) => page.evaluate(() => document.documentElement.scrollWidth);

test('a card page whose copy sits in a long-named binder does not scroll sideways at 360 px', async () => {
	const context = await browser.newContext(PHONE);

	await fakeServices(context);
	await fakePokeApi(context);

	const page = await context.newPage();

	await seed(page, server.origin, {binders: [{...BINDERS[0], name: LONG}], copies: COPIES});
	await page.goto(`${server.origin}${BASE}cards/en/tsa1-001`);
	await page.locator('.copy-place', {hasText: LONG}).first().waitFor(TIMEOUT);
	assert.ok(await sideways(page) <= 360, `no sideways scroll (${await sideways(page)})`);
	await context.close();
});

test('the Shop\'s tabs fit a 360 px phone, each at least 40 px tall', async () => {
	const fake = new FakeSupabase();
	const user = fake.addUser('owner@example.test');
	const context = await browser.newContext(PHONE);

	await fakeServices(context);
	await fakePokeApi(context);
	await fake.attach(context, 'owner');
	fake.documents.set(user.id, {doc: {...documentWith(SPARE_COPIES), person: undefined, user_id: undefined}, updated_at: fake.now(), user_id: user.id});

	const page = await context.newPage();
	const order = {code: 'HTR-0007', created_at: new Date().toISOString(), id: '00000000-0000-4000-8000-000000000007', items: [], name: 'Ana', note: null, paid_at: null, phone: '81 99999-0000', receipt_at: null, receipt_path: null, reserved_until: new Date(Date.now() + 864e5).toISOString(), status: 'pending', total: 5};

	await page.route('**/rest/v1/rpc/store_sync', (route) => route.fulfill({body: '{}', contentType: 'application/json'}));
	await page.route(/rpc\/store_orders_open$/, (route) => route.fulfill({body: JSON.stringify(Array(12).fill(0).map((_, i) => ({...order, code: `HTR-00${10 + i}`}))), contentType: 'application/json'}));
	await seed(page, server.origin, {binders: [], copies: [], index: indexRecords()});
	await page.goto(`${server.origin}${BASE}signin`);
	await page.fill('#signin-email', user.email);
	await page.click('button:has-text("Send link")');
	await page.waitForSelector('#check-email');
	await page.goto(`${server.origin}${BASE}?code=${fake.issueCode(user.email)}`);
	await page.waitForSelector('#account.avatar');
	await page.goto(`${server.origin}${BASE}shop`);
	await page.locator('#shop-tab-orders .tab-count').waitFor(TIMEOUT);

	const tabs = await page.locator('.shop-tabs .lists-switch-item').evaluateAll((all) => all.map((tab) => {
		const box = tab.getBoundingClientRect();
		const inner = [...tab.querySelectorAll('*')].map((child) => child.getBoundingClientRect());

		return {detail: `${tab.scrollWidth}/${tab.clientWidth} ${box.left}-${box.right} ${inner.map((c) => `${Math.round(c.left)}-${Math.round(c.right)}`).join(",")}`, height: box.height, id: tab.id, spills: tab.scrollWidth > tab.clientWidth + 1 || inner.some((child) => child.right > box.right + 0.5 || child.left < box.left - 0.5)};
	}));

	for (const tab of tabs) {
		assert.ok(tab.height >= 40, `${tab.id} is ${tab.height} px tall`);
		assert.equal(tab.spills, false, `${tab.id} keeps its label and count inside: ${tab.detail}`);
	}

	assert.ok(await sideways(page) <= 360, 'no sideways scroll on the Shop');
	await context.close();
});
