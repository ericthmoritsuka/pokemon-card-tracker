// Browser test for the sync owner guard (js/sync.js syncOnce, handleUser):
// when useAccount fails to set the previous account's document aside on a
// new sign-in, no sync trigger merges that document into the new account's
// row, and a later trigger retries useAccount and syncs the new account.
//
// Run: PLAYWRIGHT=/path/to/node_modules/playwright node --test tests/sync-account-guard.test.mjs

import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {after, before, describe, test} from 'node:test';

import {fakeRates} from './fake-rates.mjs';
import {FakeSupabase} from './fake-supabase.mjs';
import {startPagesServer} from './pages-server.mjs';

const require = createRequire(import.meta.url);
const {chromium} = require(process.env.PLAYWRIGHT || 'playwright');

const BASE = '/pokemon-card-tracker/';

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

function card(id, setNumber, at = '2026-09-01T00:00:00.000Z') {
	return {card_id: `tst1-${setNumber}`, catalog: 'international', created_at: at, deleted_at: null, id, language: 'en', language_source: 'manual', updated_at: at};
}

// Makes the next `localStorage.failSetAside` puts under a "user:" key throw,
// as an iOS transaction abort or a quota error would while useAccount sets
// the previous account's document aside.
function failSetAside() {
	const put = IDBObjectStore.prototype.put;

	IDBObjectStore.prototype.put = function (value, key) {
		const left = Number(localStorage.getItem('failSetAside') || 0);

		if (typeof key === 'string' && key.startsWith('user:') && left > 0) {
			localStorage.setItem('failSetAside', String(left - 1));
			throw new DOMException('test: set-aside failed', 'QuotaExceededError');
		}

		return put.call(this, value, key);
	};
}

async function signIn(page, fake, email) {
	await page.goto(url('signin'));
	await page.fill('#signin-email', email);
	await page.click('button:has-text("Send link")');
	await page.waitForSelector('#check-email');
	await page.goto(`${url()}?code=${fake.issueCode(email)}`);
	await page.waitForSelector('#account.avatar');
}

const waitForStatus = (page, text) => page.waitForFunction((expected) => {
	const line = document.getElementById('sync-status');

	return line && !line.hidden && line.textContent.startsWith(expected);
}, text, {timeout: 15000});

const localDoc = (page) => page.evaluate(async () => structuredClone(await (await import('/pokemon-card-tracker/js/collection.js')).loadDocument()));

const ids = (doc) => (doc && doc.cards ? doc.cards.map((entry) => entry.id).sort() : []);

const trigger = (page) => page.evaluate(() => {
	window.dispatchEvent(new Event('online'));
	window.dispatchEvent(new Event('focus'));
});

describe('a failed account switch', () => {
	test('never merges one account into another, and a later trigger retries the switch', async () => {
		const fake = new FakeSupabase();
		const a = fake.addUser('a@example.com');
		const b = fake.addUser('b@example.com');

		fake.documents.set(b.id, {doc: {binders: [], cards: [card('b1', '002')], collections: [], goals: [], openings: [], updated_at: '2026-09-01T00:00:00.000Z', version: 1, wishlist: []}, updated_at: fake.now(), user_id: b.id});

		const context = await browser.newContext({serviceWorkers: 'block', viewport: {height: 740, width: 360}});

		await fakeRates(context);
		await context.route(/fonts\.(googleapis|gstatic)\.com/, (route) => route.abort());
		await context.route('https://api.tcgdex.net/**', (route) => route.fulfill({body: '{}', contentType: 'application/json', status: 404}));
		await context.route('https://assets.tcgdex.net/**', (route) => route.fulfill({status: 404}));
		await fake.attach(context, 'phone');
		await context.addInitScript(failSetAside);

		const page = await context.newPage();

		await signIn(page, fake, 'a@example.com');
		await waitForStatus(page, 'Synced');
		await page.evaluate(async () => (await import('/pokemon-card-tracker/js/collection.js')).addCard({card_id: 'tst1-001', catalog: 'international', language: 'en', language_source: 'manual'}));
		await page.waitForFunction(() => document.getElementById('sync-status').textContent === 'Synced', null, {timeout: 15000});
		await page.waitForTimeout(500);

		const aCards = ids(fake.documents.get(a.id).doc);

		assert.equal(aCards.length, 1, 'A has one card on the server');
		await page.evaluate(async () => (await import('/pokemon-card-tracker/js/auth.js')).signOut());
		await page.waitForSelector('#account:not(.avatar)');

		// The sign-in's begin() and the first trigger's retry both fail.
		await page.evaluate(() => localStorage.setItem('failSetAside', '2'));
		await signIn(page, fake, 'b@example.com');
		await page.waitForFunction(() => localStorage.getItem('failSetAside') === '1', null, {timeout: 15000});
		await page.waitForTimeout(500);

		await trigger(page);
		// The retry's own failure; without the guard nothing retries, and the
		// assertions below say what went wrong instead.
		await page.waitForFunction(() => localStorage.getItem('failSetAside') === '0', null, {timeout: 10000}).catch(() => {});
		await page.waitForTimeout(1500);

		assert.deepEqual(ids(fake.documents.get(b.id).doc), ['b1'], "B's row did not receive A's entries");
		assert.equal((await localDoc(page)).user_id, a.id, "the phone still holds A's document");
		assert.deepEqual(ids(await localDoc(page)), aCards, "A's local document did not receive B's entries");

		// The next trigger retries useAccount, which now succeeds, and syncs B.
		await trigger(page);
		await page.waitForFunction(() => document.getElementById('sync-status').textContent === 'Synced', null, {timeout: 15000});
		await page.waitForTimeout(500);

		const now = await localDoc(page);

		assert.equal(now.user_id, b.id, "the phone switched to B's document");
		assert.deepEqual(ids(now), ['b1'], "B's document holds B's card only");
		assert.deepEqual(ids(fake.documents.get(b.id).doc), ['b1'], "B's row still holds B's card only");
		assert.deepEqual(ids(fake.documents.get(a.id).doc), aCards, "A's row is untouched");
		await context.close();
	});
});
