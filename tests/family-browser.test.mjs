// Browser tests for the family view and the account (plans/audit.md block
// F): the "Whose cards" sheet with each person's favorite Pokémon and the
// Back button, a family member's Sets rings and card page, and a session
// the server stops accepting. Headless Chromium at 390 x 844 against
// tests/pages-server.mjs. Supabase, TCGdex, and the sprites are faked; no
// request leaves the machine.
//
// Screenshots: /tmp/family-*.png.
//
// Run: PLAYWRIGHT=/path/to/node_modules/playwright node --test tests/family-browser.test.mjs

import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {after, before, describe, test} from 'node:test';

import {fakePokeApi} from './fake-pokeapi.mjs';
import {fakeRates} from './fake-rates.mjs';
import {FakeSupabase} from './fake-supabase.mjs';
import {FakeStorageSupabase} from './photos-fake-storage.mjs';
import {startPagesServer} from './pages-server.mjs';
import {untilInPage} from './poll.mjs';

const require = createRequire(import.meta.url);
const {chromium} = require(process.env.PLAYWRIGHT || 'playwright');

const BASE = '/pokemon-card-tracker/';
const VIEWPORT = {height: 844, width: 390};
const AT = '2026-09-01T00:00:00.000Z';

// A 1 x 1 PNG for sprites.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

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

const entry = (id, fields) => ({catalog: 'international', created_at: AT, deleted_at: null, id, language: 'en', language_source: 'manual', updated_at: AT, ...fields});

function documentWith(cards, extra = {}) {
	return {binders: [], cards, collections: [], goals: [], openings: [], person: 'local', updated_at: AT, user_id: null, version: 1, wishlist: [], ...extra};
}

const cardName = (id) => `Test card ${id}`;

// Three sets of 60 cards. Sprites answer from `sprites` (dex -> true), or
// 404 for any other number, so a test can make one fail.
async function fakeNetwork(context, {sprites = null} = {}) {
	await context.route('https://api.tcgdex.net/**', (route) => {
		const {pathname} = new URL(route.request().url());
		const list = /\/v2\/(\w+)\/sets$/.exec(pathname);
		const set = /\/v2\/(\w+)\/sets\/(tst\d+)$/.exec(pathname);
		const card = /\/v2\/(\w+)\/cards\/((tst\d+)-(\d+))$/.exec(pathname);
		const setBrief = (setId) => ({cardCount: {official: 60, total: 60}, id: setId, logo: null, name: `Test set ${setId}`, releaseDate: '2026-01-01', serie: {id: 'tst', name: 'Test series'}});
		const series = /\/v2\/(\w+)\/series(\/tst)?$/.exec(pathname);

		if (series) {
			const serie = {id: 'tst', name: 'Test series', releaseDate: '2026-01-01'};

			return route.fulfill({
				body: JSON.stringify(series[2] ? {...serie, sets: ['tst1', 'tst2', 'tst3'].map(setBrief)} : [serie]),
				contentType: 'application/json',
				status: 200,
			});
		}

		if (list) {
			return route.fulfill({body: JSON.stringify(['tst1', 'tst2', 'tst3'].map(setBrief)), contentType: 'application/json', status: 200});
		}

		if (set) {
			return route.fulfill({
				body: JSON.stringify({
					...setBrief(set[2]),
					cards: Array.from({length: 60}, (_, i) => {
						const localId = String(i + 1).padStart(3, '0');

						return {id: `${set[2]}-${localId}`, image: null, localId, name: cardName(`${set[2]}-${localId}`)};
					}),
				}),
				contentType: 'application/json',
				status: 200,
			});
		}

		if (card) {
			return route.fulfill({
				body: JSON.stringify({
					id: card[2],
					illustrator: 'Test Artist',
					image: null,
					localId: card[4],
					name: cardName(card[2]),
					rarity: 'Common',
					set: {cardCount: {official: 60, total: 60}, id: card[3], name: `Test set ${card[3]}`},
					variants_detailed: [],
				}),
				contentType: 'application/json',
				status: 200,
			});
		}

		return route.fulfill({body: '[]', contentType: 'application/json', status: 200});
	});
	await context.route('https://assets.tcgdex.net/**', (route) => route.fulfill({status: 404}));
	await context.route('https://raw.githubusercontent.com/**', (route) => {
		const dex = /\/pokemon\/(\d+)\.png$/.exec(route.request().url());

		if (sprites && !(dex && sprites[dex[1]])) {
			return route.fulfill({status: 404});
		}

		return route.fulfill({body: PNG, contentType: 'image/png', status: 200});
	});
	await context.route(/fonts\.(googleapis|gstatic)\.com/, (route) => {
		throw new Error(`Unexpected Google Fonts request: ${route.request().url()}`);
	});
	await context.route(/ligapokemon\.com\.br/, (route) => {
		throw new Error(`Unexpected Liga request: ${route.request().url()}`);
	});
}

async function device(fake, name, options = {}) {
	const context = await browser.newContext({hasTouch: true, serviceWorkers: 'block', viewport: VIEWPORT});
	await fakeRates(context);

	await fakePokeApi(context);
	await fakeNetwork(context, options);
	await fake.attach(context, name);

	const page = await context.newPage();
	const errors = [];

	page.on('pageerror', (err) => errors.push(err));

	return {context, errors, page};
}

async function seedLocal(page, doc) {
	await page.goto(url('cards'));
	await page.evaluate(async (stored) => {
		await new Promise((resolve, reject) => {
			const open = indexedDB.open('card-tracker-collection', 1);

			open.onupgradeneeded = () => open.result.createObjectStore('documents');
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
	}, doc);
	await page.reload();
}

async function signIn(page, fake, email) {
	await page.goto(url('signin'));
	await page.fill('#signin-email', email);
	await page.click('button:has-text("Send link")');
	await page.waitForSelector('#check-email');

	const code = fake.issueCode(email);

	await page.goto(`${url()}?code=${code}`);
	await page.waitForSelector('#account.avatar');
}

async function waitForSynced(page) {
	await page.waitForFunction(() => {
		const line = document.getElementById('sync-status');

		return line && !line.hidden && line.textContent === 'Synced';
	}, null, {timeout: 15000});
}

const shownErrors = (page) => page.locator('#errors .error').allTextContents();

const path = (page) => new URL(page.url()).pathname;

// The owner signs in first, which makes the family group; Member A joins
// it with a document of their own already on the server.
function family(fake, {memberCards = [], memberFavorite = null} = {}) {
	const owner = fake.addUser('owner@example.test');
	const member = fake.addUser('member-a@example.test');

	fake.documents.set(member.id, {
		doc: documentWith(memberCards, {
			person: undefined,
			settings: memberFavorite ? {favorite_pokemon: memberFavorite, updated_at: AT} : undefined,
			user_id: undefined,
		}),
		updated_at: fake.now(),
		user_id: member.id,
	});
	fake.profiles.set(member.id, {display_name: 'Member A', user_id: member.id});

	return {
		join() {
			fake.members.push({group_id: fake.groups[0].id, role: 'member', user_id: member.id});
		},
		member,
		owner,
	};
}

// ----------------------------------------------------------------- tests

describe('the "Whose cards" sheet', () => {
	test('Back closes the sheet and stays on the screen; picking Member A opens their cards, and one Back returns', async () => {
		const fake = new FakeSupabase();
		const people = family(fake, {memberCards: [entry('m-1', {card_id: 'tst2-001'})]});
		const {context, errors, page} = await device(fake, 'owner');

		await seedLocal(page, documentWith([entry('o-1', {card_id: 'tst1-001'})]));
		await signIn(page, fake, people.owner.email);
		await waitForSynced(page);
		people.join();
		await page.goto(url('cards'));
		await page.waitForSelector('#owner-switch:not([hidden])');

		// A marker on the screen shows whether Back drew it again.
		const mark = () => page.evaluate(() => {
			document.getElementById('view').dataset.mark = 'kept';
		});
		const marked = () => page.evaluate(() => document.getElementById('view').dataset.mark || null);
		const length = () => page.evaluate(() => history.length);

		await mark();

		const before = await length();

		await page.click('#owner-switch');
		await page.waitForSelector('#owner-sheet[open]');
		await page.goBack({waitUntil: 'commit'}).catch(() => {});
		await page.waitForSelector('#owner-sheet', {state: 'hidden'});
		await page.waitForTimeout(300);
		assert.equal(path(page), `${BASE}cards`, 'Back stayed on My Cards');
		assert.equal(await marked(), 'kept', 'the screen under the sheet was not drawn again');
		assert.equal(await page.evaluate(async () => (await import('/pokemon-card-tracker/js/sheet.js')).openSheetCount()), 0);

		// Close by its own button: the next Back leaves the screen as usual,
		// so nothing of the sheet stays in the history.
		await page.click('#owner-switch');
		await page.waitForSelector('#owner-sheet[open]');
		await page.click('#owner-sheet-close');
		await page.waitForSelector('#owner-sheet', {state: 'hidden'});
		await page.waitForTimeout(300);
		assert.equal(await length(), before + 1, 'the sheet\'s entry stays only as the forward step');

		// Pick Member A: their cards open, view only.
		await page.click('#owner-switch');
		await page.waitForSelector('#owner-sheet[open]');
		await page.click(`#owner-sheet .owner-option[data-member="${people.member.id}"]`);
		await page.waitForSelector('#family-strip');
		await page.waitForSelector('#owner-sheet', {state: 'hidden'});
		await page.waitForTimeout(400);
		assert.equal(path(page), `${BASE}family/${people.member.id}`);
		assert.match(await page.locator('#family-strip').textContent(), /^Member A's cards, view only/);
		assert.equal(await page.evaluate(async () => (await import('/pokemon-card-tracker/js/sheet.js')).openSheetCount()), 0);

		// One Back returns to My Cards, with the lens off.
		await page.goBack({waitUntil: 'commit'}).catch(() => {});
		await page.waitForFunction(() => window.location.pathname.endsWith('/cards'));
		await page.waitForTimeout(300);
		assert.equal(await page.locator('#family-strip').count(), 0);
		assert.equal(await page.locator('#owner-switch').textContent(), 'Mine');
		assert.equal(await page.locator('#owner-sheet[open]').count(), 0);

		// Mine from the member's view goes back to your own cards in one tap,
		// and Back from there returns to the member's view.
		await page.goForward({waitUntil: 'commit'}).catch(() => {});
		await page.waitForSelector('#family-strip');
		await page.click('#owner-switch');
		await page.waitForSelector('#owner-sheet[open]');
		await page.click('#owner-sheet .owner-option[data-member=""]');
		await page.waitForFunction(() => window.location.pathname.endsWith('/cards'));
		await page.waitForSelector('#owner-sheet', {state: 'hidden'});
		await page.waitForTimeout(300);
		assert.equal(await page.locator('#family-strip').count(), 0);
		await page.goBack({waitUntil: 'commit'}).catch(() => {});
		await page.waitForSelector('#family-strip');
		assert.equal(path(page), `${BASE}family/${people.member.id}`);

		assert.deepEqual(await shownErrors(page), []);
		assert.deepEqual(errors, []);
		await context.close();
	});

	test('each person shows their favorite Pokémon, read from one field of the member\'s document, with the letter as the fallback', async () => {
		const fake = new FakeSupabase();
		const people = family(fake, {memberCards: [entry('m-1', {card_id: 'tst2-001'})], memberFavorite: 133});
		const {context, errors, page} = await device(fake, 'owner');

		await signIn(page, fake, people.owner.email);
		await waitForSynced(page);
		await page.evaluate(async () => (await import('/pokemon-card-tracker/js/settings.js')).setFavoritePokemon(25));
		people.join();

		const logStart = fake.log.length;

		await page.goto(url('cards'));
		await page.waitForSelector('#owner-switch:not([hidden])');
		// The header chip carries your sprite beside "Mine".
		await page.waitForSelector('#owner-switch img.owner-switch-sprite[data-dex="25"]');
		assert.equal(await page.locator('#owner-switch').textContent(), 'Mine');

		await page.click('#owner-switch');
		await page.waitForSelector('#owner-sheet[open]');
		await page.waitForSelector(`#owner-sheet .owner-option[data-member="${people.member.id}"] img.owner-sprite`);

		const marks = await page.locator('#owner-sheet .owner-option').evaluateAll((buttons) => buttons.map((button) => {
			const img = button.querySelector('img');

			return img ? img.getAttribute('src').split('/').pop() : button.querySelector('.owner-initial').textContent;
		}));

		assert.deepEqual(marks, ['25.png', '133.png']);
		await page.screenshot({path: '/tmp/family-owner-sheet.png'});

		// Only the favorite was read for the switcher: one request selecting
		// that field and the row's owner, nothing else of the document.
		const reads = fake.log.slice(logStart).filter((item) => item.path === '/rest/v1/documents' && item.method === 'GET');
		const favoriteReads = reads.filter((item) => decodeURIComponent(item.search).includes('favorite_pokemon'));

		assert.equal(favoriteReads.length, 1, 'one read of the favorites');

		const query = new URLSearchParams(favoriteReads[0].search);

		assert.equal(query.get('select'), 'user_id,favorite:doc->settings->favorite_pokemon');
		assert.equal(query.get('user_id'), `in.(${people.member.id})`);

		// Picking them puts their sprite on the chip.
		await page.click(`#owner-sheet .owner-option[data-member="${people.member.id}"]`);
		await page.waitForSelector('#owner-switch img.owner-switch-sprite[data-dex="133"]');
		assert.equal(await page.locator('#owner-switch').textContent(), 'Member A\'s');
		await page.screenshot({clip: {height: 120, width: VIEWPORT.width, x: 0, y: 0}, path: '/tmp/family-chip.png'});

		// Kept on the phone: a reload draws them before any read, and opening
		// the sheet again this visit asks nothing.
		const again = fake.log.length;

		await page.click('#owner-switch');
		await page.waitForSelector('#owner-sheet[open]');
		await page.waitForTimeout(300);
		assert.equal(fake.log.slice(again).filter((item) => decodeURIComponent(item.search).includes('favorite_pokemon')).length, 0, 'read once a visit');
		assert.equal(await page.evaluate((id) => JSON.parse(localStorage.getItem('card-tracker-member-favorites'))[id], people.member.id), 133);

		assert.deepEqual(errors, []);
		await context.close();
	});

	test('no favorite, or a sprite that does not load, shows the first letter', async () => {
		const fake = new FakeSupabase();
		const people = family(fake, {memberFavorite: 150});
		// Only Pikachu's sprite loads: Member A's 150 fails, as offline.
		const {context, errors, page} = await device(fake, 'owner', {sprites: {25: true}});

		await signIn(page, fake, people.owner.email);
		await waitForSynced(page);
		people.join();
		await page.goto(url('cards'));
		await page.waitForSelector('#owner-switch:not([hidden])');
		await page.click('#owner-switch');
		await page.waitForSelector('#owner-sheet[open]');
		await page.waitForFunction((id) => {
			const option = document.querySelector(`#owner-sheet .owner-option[data-member="${id}"] .owner-initial`);

			return option && option.textContent === 'M' && !option.querySelector('img');
		}, people.member.id);
		assert.equal(await page.locator('#owner-sheet .owner-option[data-member=""] .owner-initial').textContent(), 'O', 'you have no favorite: your initial');
		assert.deepEqual(errors, []);
		await context.close();
	});
});

describe('a family member\'s Sets and cards', () => {
	const PRICE = {avg: 80, currency: 'BRL', date: '2026-09-20', low_nm: 70, source: 'Liga Pokémon'};

	// The rings and the "N / M" text of one set tile.
	const ring = (page, setId) => page.locator(`.set-tile[href$="/sets/en/${setId}"] .owned-count`).textContent();

	test('Sets rings, a set page, and a card page show Member A\'s cards, with no edit controls; Done shows yours again', async () => {
		const fake = new FakeSupabase();
		const people = family(fake, {memberCards: [
			entry('m-1', {card_id: 'tst2-001', condition: 'LP', price_manual: PRICE}),
			entry('m-2', {card_id: 'tst2-002'}),
			entry('m-3', {card_id: 'tst2-003'}),
			entry('m-4', {card_id: 'tst2-004', deleted_at: AT}),
		]});
		const {context, errors, page} = await device(fake, 'owner');

		await seedLocal(page, documentWith([
			entry('o-1', {card_id: 'tst1-001'}),
			entry('o-2', {card_id: 'tst1-002'}),
			entry('o-3', {card_id: 'tst2-001', condition: 'NM'}),
		]));
		await signIn(page, fake, people.owner.email);
		await waitForSynced(page);
		people.join();

		// Into Member A's view, then Sets.
		await page.goto(url(`family/${people.member.id}`));
		await page.waitForSelector('#family-strip');
		await page.click('.tabs a[data-tab="sets"]');
		await page.waitForSelector('.set-tile[href$="/sets/en/tst2"]');
		await page.waitForFunction(() => /^3 \/ 60$/.test((document.querySelector('.set-tile[href$="/sets/en/tst2"] .owned-count') || {}).textContent || ''));
		assert.equal(await ring(page, 'tst1'), '0 / 60', 'none of your tst1 cards');
		assert.equal(await ring(page, 'tst2'), '3 / 60', 'Member A\'s three live cards');
		assert.match(await page.locator('#family-strip').textContent(), /^Member A's collection, view only/);
		await page.screenshot({path: '/tmp/family-sets.png'});

		// Their set page.
		await page.click('.set-tile[href$="/sets/en/tst2"]');
		await page.waitForFunction(() => / · 3 \/ 60 owned$/.test((document.querySelector('#view .muted') || {}).textContent || ''));
		assert.equal(await page.locator('.card-grid .tile.owned').count(), 3);

		// Their card: their copy, with their saved Liga price, and nothing to
		// change.
		await page.click('.card-grid a[href$="/cards/en/tst2-001"]');
		await page.waitForSelector('#copies-title');
		await page.waitForFunction(() => document.getElementById('copies-title').textContent === 'Member A\'s copies (1)');
		await page.waitForSelector('#card-price .price-liga');
		// The condition is on the line under the title (language and place).
		assert.deepEqual(await page.locator('.copy-rows .copy-text').allTextContents(), ['LP'], 'Member A\'s copy, not your NM one');
		// The title and the condition are two words on screen, with the gap
		// an editable row has (QA 2, 2026-11-20: "EnglishLP").
		const words = await page.locator('.copy-rows li').first().evaluate((row) => {
			const title = row.querySelector('.copy-title').getBoundingClientRect();
			const text = row.querySelector('.copy-text').getBoundingClientRect();

			return {gap: text.left - title.right, sameLine: Math.abs(text.top - title.top) < title.height};
		});

		assert.ok(words.sameLine, 'the condition fits beside the language');
		assert.ok(words.gap >= 4, `a gap between the language and the condition (${words.gap} px)`);
		assert.equal(await page.locator('#copy-add').count(), 0, 'no Add a copy');
		assert.equal(await page.locator('#copies-binder').count(), 0, 'no Add to binder');
		assert.equal(await page.locator('button.copy-row').count(), 0, 'no copy edit sheets');
		assert.equal(await page.locator('.ph-add').count(), 0, 'no Add photo');
		assert.equal(await page.locator('.ph-use-main:visible').count(), 0, 'no Main image');
		// Add to wishlist stays: it writes only to yours (its own test below).
		assert.equal(await page.locator('#card-wish').count(), 1, 'Add to wishlist, for your own wishlist');
		assert.equal(await page.locator('#copies-spares').count(), 0, 'one copy: no spare');
		assert.equal(await page.locator('#card-price form').count(), 0, 'no Liga price form');
		assert.equal(await page.locator('#card-price .price-edit').count(), 0, 'no Update Liga price');
		assert.match(await page.locator('#card-price .price-liga').textContent(), /R\$\s?70/, 'Member A\'s saved Liga price shows');
		await page.screenshot({fullPage: true, path: '/tmp/family-card.png'});

		// A card only you own: not in Member A's cards, and no Add.
		// In the app, as a link would: a reload would end the lens.
		await page.evaluate(async () => (await import('/pokemon-card-tracker/js/dom.js')).go('cards/en/tst1-001'));
		await page.waitForFunction(() => (document.getElementById('copies-title') || {}).textContent === 'Not in Member A\'s cards');
		assert.ok(await page.locator('#family-strip').count(), 'the lens followed the card');
		assert.equal(await page.locator('#copy-add').count(), 0);
		assert.equal(await page.locator('#card-price form').count(), 0, 'no Liga price form');
		assert.equal(await page.locator('#card-price .price-liga').count(), 0, 'no Liga line without a kept Liga price');

		// Done: the same card with your copy, Add a copy, and its prices.
		await page.click('#family-done');
		await page.waitForFunction(() => (document.getElementById('copies-title') || {}).textContent === 'Your copies (1)');
		assert.equal(await page.locator('#family-strip').count(), 0);
		assert.equal(await page.locator('#copy-add').count(), 1);
		assert.equal(await page.locator('#copies-binder').count(), 1, 'Add to binder on your own copy');
		assert.equal(await page.locator('.ph-add').count(), 1);
		await page.waitForSelector('#card-price .price-markets');

		// And Sets shows your rings again.
		await page.click('.tabs a[data-tab="sets"]');
		await page.waitForFunction(() => /^2 \/ 60$/.test((document.querySelector('.set-tile[href$="/sets/en/tst1"] .owned-count') || {}).textContent || ''));
		assert.equal(await ring(page, 'tst2'), '1 / 60');

		// Member A's document was read once for the three screens.
		const reads = fake.log.filter((item) => item.path === '/rest/v1/documents' && item.method === 'GET' && new URLSearchParams(item.search).get('user_id') === `eq.${people.member.id}`);

		assert.ok(reads.length <= 3, `few reads of Member A's document (${reads.length})`);
		assert.deepEqual(await shownErrors(page), []);
		assert.deepEqual(errors, []);
		await context.close();
	});

	test('Member A\'s card offers Add to wishlist in the language of their copies, saved to your wishlist only, and says how many they spare', async () => {
		const fake = new FakeSupabase();
		const people = family(fake, {memberCards: [
			entry('m-1', {card_id: 'tst2-005', language: 'pt'}),
			entry('m-2', {card_id: 'tst2-005', language: 'pt'}),
			entry('m-3', {card_id: 'tst2-005', language: 'en'}),
		]});
		const {context, errors, page} = await device(fake, 'owner');

		await signIn(page, fake, people.owner.email);
		await waitForSynced(page);
		people.join();

		// Their Cards page links their wishlist beside their spares.
		await page.goto(url(`family/${people.member.id}`));
		await page.waitForSelector('#family-strip');
		await page.waitForSelector('#cards-wishlist');
		assert.equal(await page.locator('#cards-wishlist').getAttribute('href'), `${BASE}wishlist/${people.member.id}`);
		assert.equal(await page.locator('#cards-trade').count(), 1, 'Spares stays');
		await page.screenshot({clip: {height: 220, width: VIEWPORT.width, x: 0, y: 0}, path: '/tmp/family-cards-head.png'});

		// Their set: a small Value button, the sheet over their copies.
		await page.click('.tabs a[data-tab="sets"]');
		await page.waitForSelector('.set-tile[href$="/sets/en/tst2"]');
		await page.click('.set-tile[href$="/sets/en/tst2"]');
		await page.waitForSelector('#set-value');
		assert.equal(await page.locator('.price-stats').count(), 0, 'no inline statistics');
		await page.click('#set-value');
		await page.waitForSelector('.value-sheet[open] .price-stats');
		assert.equal(await page.locator('.value-sheet .price-stats').getAttribute('aria-label'), 'Value of Member A\'s cards from Test set tst2');
		assert.equal(await page.locator('.value-sheet .vs-coverage').textContent(), 'Priced: 0 of 3 copies');
		await page.keyboard.press('Escape');
		await page.waitForSelector('.value-sheet', {state: 'detached'});

		// Their card: two Portuguese copies and one English, so one spare,
		// and Add to wishlist asks for Portuguese.
		await page.evaluate(async () => (await import('/pokemon-card-tracker/js/dom.js')).go('cards/en/tst2-005'));
		await page.waitForFunction(() => (document.getElementById('copies-title') || {}).textContent === 'Member A\'s copies (3)');
		await page.waitForSelector('#card-wish');
		assert.equal(await page.locator('#copies-spares').textContent(), 'Member A has 1 spare');
		await page.screenshot({fullPage: true, path: '/tmp/family-card-want.png'});
		await page.click('#card-wish');
		await page.waitForSelector('#card-wished');
		assert.ok(await page.locator('#family-strip').count(), 'still in Member A\'s view');

		const mine = await page.evaluate(async () => (await import('/pokemon-card-tracker/js/wishlist.js')).listWishlist());

		assert.deepEqual(mine.map((item) => [item.card_id, item.catalog, item.language]), [['tst2-005', 'international', 'pt']]);

		// Nothing reached Member A's document: no write for their row, and
		// their wishlist on the server is still empty.
		await page.waitForTimeout(500);
		assert.deepEqual(fake.documents.get(people.member.id).doc.wishlist, []);
		assert.equal(fake.log.filter((item) => item.path === '/rest/v1/documents' && item.method !== 'GET' && `${item.search || ''} ${JSON.stringify(item.body)}`.includes(people.member.id)).length, 0, 'no write names Member A');

		// A second visit shows it as already wanted.
		await page.evaluate(async () => (await import('/pokemon-card-tracker/js/dom.js')).go('cards/en/tst2-001'));
		await page.evaluate(async () => (await import('/pokemon-card-tracker/js/dom.js')).go('cards/en/tst2-005'));
		await page.waitForSelector('#card-wished');
		assert.equal(await page.locator('#card-wish').count(), 0);

		assert.deepEqual(await shownErrors(page), []);
		assert.deepEqual(errors, []);
		await context.close();
	});

	// Trade ideas (Eric, 2026-11-23): your spare Member A wants, Member A's
	// spare you want, both on one screen, Log a trade with both sides and
	// their name, and the count under Member A on Profile > Family.
	test('Trade ideas lists your spares Member A wants and theirs you want, Log a trade fills the form, and Profile counts them', async () => {
		const fake = new FakeSupabase();
		const wishOf = (id, cardId, fields = {}) => ({card_id: cardId, catalog: 'international', created_at: AT, deleted_at: null, id, language: null, note: '', priority: 'normal', updated_at: AT, variant_id: null, ...fields});
		const people = family(fake, {memberCards: [
			entry('m-1', {card_id: 'tst2-005', condition: 'Near Mint', language: 'pt'}),
			entry('m-2', {card_id: 'tst2-005', condition: 'Played', language: 'pt'}),
			entry('m-3', {card_id: 'tst2-007', language: 'en'}),
		]});

		fake.documents.get(people.member.id).doc.wishlist = [
			wishOf('their-1', 'tst1-003', {priority: 'high'}),
			wishOf('their-2', 'tst1-004'),
		];

		const {context, errors, page} = await device(fake, 'owner');

		await signIn(page, fake, people.owner.email);
		await waitForSynced(page);
		people.join();

		// Two copies of tst1-003 (one spare) and one of tst1-004 (no spare);
		// your wishlist wants tst2-005 in Portuguese and tst2-007.
		await page.evaluate(async () => {
			const {addCards} = await import('/pokemon-card-tracker/js/collection.js');
			const {addToWishlist} = await import('/pokemon-card-tracker/js/wishlist.js');

			await addCards([
				{card_id: 'tst1-003', catalog: 'international', condition: 'Near Mint', language: 'en', language_source: 'manual'},
				{card_id: 'tst1-003', catalog: 'international', condition: 'Excellent', language: 'en', language_source: 'manual'},
				{card_id: 'tst1-004', catalog: 'international', language: 'en', language_source: 'manual'},
			]);
			await addToWishlist('tst2-005', {language: 'pt'});
			await addToWishlist('tst2-007');
		});

		// Their Cards page links Trade ideas beside their Wishlist.
		await page.goto(url(`family/${people.member.id}`));
		await page.waitForSelector('#cards-ideas');
		assert.equal(await page.locator('#cards-ideas').getAttribute('href'), `${BASE}family/${people.member.id}/ideas`);
		await page.screenshot({clip: {height: 220, width: VIEWPORT.width, x: 0, y: 0}, path: '/tmp/family-cards-head-ideas.png'});
		await page.click('#cards-ideas');
		await page.waitForFunction(() => (document.getElementById('ideas-title') || {}).textContent === 'Trade ideas with Member A');
		await page.waitForFunction(() => document.querySelectorAll('#ideas-give .wl-item:not(.wl-loading), #ideas-get .wl-item:not(.wl-loading)').length === 2);
		assert.ok(await page.locator('#family-strip').count(), 'in Member A\'s view');
		assert.equal(await page.locator('#ideas-give-title').textContent(), 'Your spares Member A wants (1)');
		assert.deepEqual(await page.locator('#ideas-give .wl-item').evaluateAll((rows) => rows.map((row) => row.dataset.id)), ['their-1'], 'tst1-004 has no spare');
		assert.equal(await page.locator('#ideas-give .wl-spare').textContent(), 'You have 1 spare · English · Excellent', 'their wish takes any language, so the line names the spare\'s');
		assert.equal(await page.locator('#ideas-get-title').textContent(), 'Member A\'s spares you want (1)');
		assert.equal(await page.locator('#ideas-get .wl-spare').textContent(), 'Member A has 1 spare · Played', 'tst2-007 has no spare; the Near Mint copy is kept');
		await page.screenshot({fullPage: true, path: '/tmp/family-trade-ideas.png'});

		// Log a trade: a trade with Member A, your spare going out, their
		// spare coming in.
		assert.equal(await page.locator('#ideas-log').textContent(), 'Log a trade with Member A');
		await page.click('#ideas-log');
		await page.waitForSelector('#move-form');
		assert.equal(path(page), `${BASE}trades/new`);
		assert.equal(await page.locator('#move-who').inputValue(), 'Member A');
		assert.equal(await page.locator('#move-kind-traded').isChecked(), true);
		await page.waitForSelector('#move-out-list [data-entry]');
		assert.equal(await page.locator('#move-out-list [data-entry]').count(), 1);
		assert.deepEqual(await page.locator('#move-in-list [data-card]').evaluateAll((rows) => rows.map((row) => row.dataset.card)), ['tst2-005']);
		await page.screenshot({fullPage: true, path: '/tmp/family-trade-ideas-form.png'});

		// Profile > Family counts your spares on Member A's wishlist, from the
		// wishlist saved on this phone.
		await page.evaluate(async () => (await import('/pokemon-card-tracker/js/dom.js')).go('profile'));
		await page.waitForFunction(() => {
			const line = document.querySelector('.member-ideas-count');

			return line && !line.hidden && line.textContent === '1 of your spares on their wishlist';
		}, null, {timeout: 10000});
		assert.equal(await page.locator('.member-ideas').getAttribute('href'), `${BASE}family/${people.member.id}/ideas`);

		assert.deepEqual(await shownErrors(page), []);
		assert.deepEqual(errors, []);
		await context.close();
	});

	test('Member A\'s Korean copies on a Japanese record make Add to wishlist ask for Korean', async () => {
		const fake = new FakeSupabase();
		const korean = {catalog: 'ja', card_id: 'tst2-007', fallback: true, language: 'ko'};
		const people = family(fake, {memberCards: [
			entry('m-1', korean),
			entry('m-2', korean),
			entry('m-3', {catalog: 'ja', card_id: 'tst2-007', language: 'ja'}),
		]});
		const {context, errors, page} = await device(fake, 'owner');

		await signIn(page, fake, people.owner.email);
		await waitForSynced(page);
		people.join();
		await page.goto(url(`family/${people.member.id}`));
		await page.waitForSelector('#family-strip');
		await page.evaluate(async () => (await import('/pokemon-card-tracker/js/dom.js')).go('cards/ja/tst2-007'));
		await page.waitForFunction(() => (document.getElementById('copies-title') || {}).textContent === 'Member A\'s copies (3)');
		await page.click('#card-wish');
		await page.waitForSelector('#card-wished');
		assert.equal(await page.locator('.toast-text', {hasText: 'wishlist'}).textContent(), 'Added to your wishlist (Korean).');

		const mine = await page.evaluate(async () => (await import('/pokemon-card-tracker/js/wishlist.js')).listWishlist());

		assert.deepEqual(mine.map((item) => [item.card_id, item.catalog, item.language]), [['tst2-007', 'ja', 'ko']]);
		assert.deepEqual(await shownErrors(page), []);
		assert.deepEqual(errors, []);
		await context.close();
	});

	test('offline, Sets says Member A\'s cards could not be read rather than showing rings', async () => {
		const fake = new FakeSupabase();
		const people = family(fake, {memberCards: [entry('m-1', {card_id: 'tst2-001'})]});
		const {context, errors, page} = await device(fake, 'owner');

		await signIn(page, fake, people.owner.email);
		await waitForSynced(page);
		people.join();
		await page.goto(url(`family/${people.member.id}`));
		await page.waitForSelector('#family-strip');
		await page.click('.tabs a[data-tab="sets"]');
		await page.waitForSelector('.set-tile[href$="/sets/en/tst2"]');
		await context.setOffline(true);
		await page.click('.set-tile[href$="/sets/en/tst2"]');
		await page.waitForSelector('#set-member-note');
		assert.match(await page.locator('#set-member-note').textContent(), /^Member A's cards could not be read\. A family member's cards show when you are online\./);
		await context.setOffline(false);
		assert.deepEqual(errors, []);
		await context.close();
	});
});

describe('your own Sets rings and a set listed in part', () => {
	// A set's list saved before TCGdex listed all its cards (2026-11-20: a
	// phone showed 57 of 161 for the 30th set where another showed 147, with
	// the same 2,208 copies): tst1 is listed with only tst1-001, and
	// tst1-002's own record cannot be read, so the index lacks tst1-002.
	const partial = async (context, {fullAfterFirst}) => {
		let reads = 0;

		await context.route(/\/v2\/en\/sets\/tst1$/, (route) => {
			reads += 1;

			const listed = fullAfterFirst && reads > 1 ? 60 : 1;

			return route.fulfill({
				body: JSON.stringify({
					cardCount: {official: 60, total: 60},
					cards: Array.from({length: listed}, (_, i) => {
						const localId = String(i + 1).padStart(3, '0');

						return {id: `tst1-${localId}`, image: null, localId, name: cardName(`tst1-${localId}`)};
					}),
					id: 'tst1',
					name: 'Test set tst1',
					releaseDate: '2026-01-01',
					serie: {id: 'tst', name: 'Test series'},
				}),
				contentType: 'application/json',
				status: 200,
			});
		});
		await context.route(/\/v2\/en\/cards\/tst1-002$/, (route) => route.fulfill({status: 500}));

		return () => reads;
	};

	const mine = documentWith([
		entry('o-1', {card_id: 'tst1-001'}),
		entry('o-2', {card_id: 'tst1-002'}),
	]);

	test('a copy the index has no record of still counts in its set\'s ring', async () => {
		const fake = new FakeSupabase();
		const {context, errors, page} = await device(fake, 'owner');

		await partial(context, {fullAfterFirst: false});
		await seedLocal(page, mine);
		await page.goto(url('cards'));
		await page.waitForSelector('.tile');
		await page.click('.tabs a[data-tab="sets"]');
		await page.waitForSelector('.set-tile[href$="/sets/en/tst1"]');
		await page.waitForFunction(() => /^2 \/ 60$/.test((document.querySelector('.set-tile[href$="/sets/en/tst1"] .owned-count') || {}).textContent || ''));
		assert.deepEqual(errors, []);
		await context.close();
	});

	test('My Cards reads a saved set list again when it lacks a card owned from it, and the index gets the card', async () => {
		const fake = new FakeSupabase();
		const {context, errors, page} = await device(fake, 'owner');
		const reads = await partial(context, {fullAfterFirst: true});

		await seedLocal(page, mine);
		await page.goto(url('cards'));
		await page.waitForSelector('.tile');
		await untilInPage(page, 'tst1-002 in the card index', async () => (await (await import('/pokemon-card-tracker/js/catalog.js')).cardIndex()).has('international|tst1-002'), {interval: 250, timeout: 20000});
		assert.ok(reads() >= 2, `the set list was read again (${reads()} reads)`);
		assert.deepEqual(errors, []);
		await context.close();
	});
});

describe('a session the server stops accepting', () => {
	const localIds = (page) => page.evaluate(async () => (await (await import('/pokemon-card-tracker/js/collection.js')).listCards()).map((item) => item.card_id).sort());

	test('offers Sign in again with the change kept on the phone, and a new sign-in merges it', async () => {
		const fake = new FakeSupabase();
		const owner = fake.addUser('owner@example.test');
		const {context, errors, page} = await device(fake, 'owner');

		// With a condition, so the one-time Near Mint backfill
		// (js/condition-backfill.js) has nothing to write: the fake series is
		// dated 2026, which it counts as Scarlet & Violet on, and its write
		// would be a second change waiting.
		await seedLocal(page, documentWith([entry('o-1', {card_id: 'tst1-001', condition: 'Near Mint'})]));
		await signIn(page, fake, owner.email);
		await waitForSynced(page);

		// The server ends every session of the account (as
		// supabase/reset-password.sql does), then a card is added.
		fake.revoke(owner.id);
		await page.evaluate(async () => (await import('/pokemon-card-tracker/js/collection.js')).addCard({card_id: 'tst1-002', catalog: 'international', language: 'en', language_source: 'manual'}));
		await page.waitForFunction(() => document.getElementById('sync-status').textContent === 'Sign in again, 1 change waiting', null, {timeout: 20000});
		assert.equal(await page.locator('#sync-status').getAttribute('data-phase'), 'signin');
		assert.equal(await page.locator('#sync-status').getAttribute('title'), '', 'no raw server words');
		assert.ok(fake.log.some((item) => item.search === '?grant_type=refresh_token'), 'the session was refreshed once before giving up');
		assert.deepEqual(await localIds(page), ['tst1-001', 'tst1-002'], 'the change stays on the phone');
		assert.equal(await page.locator('#account.avatar').count(), 1, 'not signed out');
		await page.screenshot({clip: {height: 120, width: VIEWPORT.width, x: 0, y: 0}, path: '/tmp/family-revoked-header.png'});

		// Profile: Sign in again first, no raw "permission denied".
		await page.click('#account');
		await page.waitForSelector('#profile-session:not([hidden]) #signin-again');
		assert.match(await page.locator('#profile-sync').textContent(), /^Sync: Sign in again, 1 change waiting\.$/);
		assert.match(await page.locator('#family').textContent(), /shows once you sign in again/);
		assert.equal(await page.locator('#profile-session #signin-email').inputValue(), owner.email, 'the address is filled in');
		assert.doesNotMatch(await page.locator('#view').textContent(), /permission denied/i);
		await page.screenshot({fullPage: true, path: '/tmp/family-revoked-profile.png'});

		// Nothing more is sent while the session is over.
		const sent = fake.log.length;

		await page.click('.profile-account button');
		await page.waitForTimeout(500);
		assert.equal(fake.log.slice(sent).filter((item) => item.path.startsWith('/rest/')).length, 0, 'Sync now waits for the sign-in');

		// A reload still asks to sign in again, as the same person.
		await page.reload();
		await page.waitForFunction(() => document.getElementById('sync-status').textContent === 'Sign in again, 1 change waiting', null, {timeout: 20000});
		assert.deepEqual(await localIds(page), ['tst1-001', 'tst1-002']);

		// The header line opens Sign in; the link signs in again and the
		// waiting card reaches the server.
		await page.click('#sync-status');
		await page.waitForSelector('#signin-again');
		assert.equal(new URL(page.url()).pathname, `${BASE}signin`);
		await page.click('button:has-text("Send link")');
		await page.waitForSelector('#check-email');
		await page.goto(`${url()}?code=${fake.issueCode(owner.email)}`);
		await waitForSynced(page);

		const server = fake.documents.get(owner.id).doc.cards.filter((item) => !item.deleted_at).map((item) => item.card_id).sort();

		assert.deepEqual(server, ['tst1-001', 'tst1-002']);
		assert.equal(await page.evaluate(() => localStorage.getItem('cardTracker.sessionEnded')), null);
		assert.deepEqual(await shownErrors(page), []);
		assert.deepEqual(errors, []);
		await context.close();
	});

	test('signing in again by name and password in the same page merges the waiting change; Sign out still signs out', async () => {
		const fake = new FakeSupabase();
		const member = fake.addUser('member-a@family.invalid', {password: 'first-password'});
		const {context, errors, page} = await device(fake, 'member');

		await page.goto(url('signin'));
		await page.click('#signin-use-password');
		await page.fill('#signin-name', 'member-a');
		await page.fill('#signin-password', 'first-password');
		await page.click('#signin-password-form button[type="submit"]');
		await page.waitForSelector('#account.avatar');
		await waitForSynced(page);

		fake.revoke(member.id);
		await page.evaluate(async () => (await import('/pokemon-card-tracker/js/collection.js')).addCard({card_id: 'tst3-010', catalog: 'international', language: 'en', language_source: 'manual'}));
		await page.waitForFunction(() => document.getElementById('sync-status').textContent === 'Sign in again, 1 change waiting', null, {timeout: 20000});

		await page.click('#account');
		await page.waitForSelector('#profile-session #signin-password-form');
		assert.equal(await page.locator('#profile-session #signin-name').inputValue(), 'member-a', 'the account name is filled in');
		await page.fill('#profile-session #signin-password', 'first-password');
		await page.click('#profile-session #signin-password-form button[type="submit"]');
		await waitForSynced(page);
		await page.waitForSelector('#profile-session', {state: 'hidden'});
		assert.deepEqual(fake.documents.get(member.id).doc.cards.map((item) => item.card_id), ['tst3-010']);

		// Sign out on purpose is still a sign out.
		page.once('dialog', (dialog) => dialog.accept());
		await page.click('#sign-out');
		await page.waitForSelector('#account:not(.avatar)');
		await page.waitForTimeout(300);
		assert.equal(await page.locator('#account').textContent(), 'Sign in');
		assert.equal(await page.evaluate(() => localStorage.getItem('cardTracker.sessionEnded')), null);
		assert.deepEqual(errors, []);
		await context.close();
	});
});

describe('photos the server refused', () => {
	// Saves a small WebP photo on the copy, as Add photo does.
	const addPhoto = (page, entryId) => page.evaluate(async (id) => {
		const canvas = new OffscreenCanvas(60, 84);
		const draw = canvas.getContext('2d');

		draw.fillStyle = '#3a7';
		draw.fillRect(0, 0, 60, 84);

		const blob = await canvas.convertToBlob({type: 'image/webp'});
		const {listCards} = await import('/pokemon-card-tracker/js/collection.js');
		const {savePhoto} = await import('/pokemon-card-tracker/js/photos/index.js');
		const entry = (await listCards()).find((item) => item.id === id);

		return (await savePhoto({blob, entry, type: 'image/webp'})).id;
	}, entryId);

	test('Profile lists them with the reason, Retry, and Remove', async () => {
		const fake = new FakeStorageSupabase();
		const owner = fake.addUser('owner@example.test');
		const {context, errors, page} = await device(fake, 'owner');

		await seedLocal(page, documentWith([entry('o-1', {card_id: 'tst1-001'}), entry('o-2', {card_id: 'tst1-002'})]));
		await signIn(page, fake, owner.email);
		await waitForSynced(page);

		fake.refuse = {error: 'Payload too large', message: 'The object exceeded the maximum allowed size', status: 413};

		const first = await addPhoto(page, 'o-1');
		const second = await addPhoto(page, 'o-2');

		await page.click('#account');
		await page.waitForSelector('#photo-uploads:not([hidden])');
		await page.waitForFunction(() => document.querySelectorAll('#photo-uploads-list li').length === 2, null, {timeout: 10000});
		assert.deepEqual(await page.locator('#photo-uploads-list .muted').allTextContents(), ['Not uploaded: too large for the server', 'Not uploaded: too large for the server']);
		assert.match(await page.locator(`#photo-uploads-list li[data-photo="${first}"] .member-name`).textContent(), /tst1-001/);
		await page.screenshot({clip: {height: 420, width: VIEWPORT.width, x: 0, y: 160}, path: '/tmp/family-photo-uploads.png'});

		// Remove takes one off its card.
		page.once('dialog', (dialog) => dialog.accept());
		await page.click(`#photo-uploads-list li[data-photo="${second}"] button:has-text("Remove")`);
		await page.waitForFunction((id) => !document.querySelector(`#photo-uploads-list li[data-photo="${id}"]`), second, {timeout: 10000});

		// The photos are on the card's record (js/card-info.js).
		const photos = await page.evaluate(async () => ((await (await import('/pokemon-card-tracker/js/collection.js')).loadDocument()).card_info.find((item) => item.card_id === 'tst1-002') || {}).photos);

		assert.ok(photos.every((photo) => photo.deleted_at), 'the refused photo is gone from its card');
		await waitForSynced(page);
		assert.equal(fake.storageLog('upload').length, 2, 'a refused photo is not sent again by every sync, only by Retry');

		// Retry once the server takes it: it goes up and the list goes.
		fake.refuse = null;
		await page.click(`#photo-uploads-list li[data-photo="${first}"] button:has-text("Retry")`);
		await page.waitForSelector('#photo-uploads', {state: 'hidden', timeout: 10000});

		for (let i = 0; i < 50 && ![...fake.objects.keys()].some((key) => key.includes(first)); i++) {
			await page.waitForTimeout(200);
		}

		assert.ok([...fake.objects.keys()].some((key) => key.includes(first)), 'the retried photo reached the server');
		assert.ok(![...fake.objects.keys()].some((key) => key.includes(second)), 'the removed one never went up');
		assert.deepEqual(await shownErrors(page), []);
		assert.deepEqual(errors, []);
		await context.close();
	});
});

// Stats for a family member's cards (js/stats-view.js, 2026-11-19): from
// Stats beside Value on their cards, view only, counting their copies and
// not yours, and without Over time, which is kept for your own only.
describe('a family member\'s Stats', () => {
	test('their cards open their Stats, view only, with their numbers', async () => {
		const fake = new FakeSupabase();
		const people = family(fake, {memberCards: [
			entry('m-1', {card_id: 'tst2-001', condition: 'Near Mint'}),
			entry('m-2', {card_id: 'tst2-002', language: 'pt'}),
			entry('m-3', {card_id: 'tst3-001'}),
			// The first card again in Portuguese: a second card, as My Cards
			// counts a card once per language (QA 2, 2026-11-20).
			entry('m-4', {card_id: 'tst2-001', language: 'pt'}),
		]});
		const {context, errors, page} = await device(fake, 'owner');

		await seedLocal(page, documentWith([entry('o-1', {card_id: 'tst1-001'})]));
		await signIn(page, fake, people.owner.email);
		await waitForSynced(page);
		people.join();
		await page.goto(url(`family/${people.member.id}`));
		await page.waitForSelector('.tile');
		await page.waitForFunction(() => /copies/.test((document.querySelector('#cards-summary') || {}).textContent || ''));
		assert.equal(await page.locator('#cards-summary').textContent(), '4 copies · 4 cards', 'My Cards: one card per language');
		// Their cards, as their Spares says "Search their spares" (QA 2,
		// 2026-11-20).
		assert.equal(await page.locator('#cards-search').getAttribute('placeholder'), 'Search their cards');
		assert.equal(await page.locator('#cards-search').getAttribute('aria-label'), 'Search their cards');
		await page.click('#cards-stats-link');
		await page.waitForSelector('#stats-totals');
		assert.equal(path(page), `${BASE}family/${people.member.id}/stats`);
		assert.match(await page.locator('#family-strip').textContent(), /^Member A's cards, view only/);
		await page.waitForFunction(() => document.querySelector('.view-head h2').textContent === 'Member A\'s stats');

		const totals = await page.locator('#stats-totals dd').allTextContents();

		assert.deepEqual(totals.slice(0, 3), ['4', '4', '2'], 'their copies, cards as My Cards counts them, and sets');
		assert.match(totals[3], /^~?R\$\s[\d.,]+$|^Not known yet$/, 'and their value');
		assert.equal(await page.locator('.vh-collection').count(), 0, 'no Over time for their cards');
		assert.equal(await page.locator('#stats-back').textContent(), '‹ Member A\'s cards');
		assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'no sideways scroll');

		await page.click('#stats-back');
		await page.waitForFunction((id) => window.location.pathname.endsWith(`/family/${id}`), people.member.id);
		assert.deepEqual(await shownErrors(page), []);
		assert.deepEqual(errors, []);
		await context.close();
	});
});

// The Sets rings and a set's page count only the copies in the viewing
// language, unless Owned: Any language is on (Eric, 2026-11-20; DESIGN.md
// section 3), for your own cards and a family member's alike.
describe('Sets count owned cards in the viewing language', () => {
	const tile = (lang, setId) => `.set-tile[href$="/sets/${lang}/${setId}"] .owned-count`;

	// Waits until a set tile's ring reads `text`, and says what it read when
	// it never does.
	const ringReads = (page, lang, setId, text) => page.waitForFunction(([selector, want]) => ((document.querySelector(selector) || {}).textContent || '') === want, [tile(lang, setId), text], {timeout: 15000})
		.catch(async () => assert.fail(`${lang}/${setId} ring: expected ${text}, saw ${await page.locator(tile(lang, setId)).textContent().catch(() => 'no tile')}`));

	// The set page's "N / M owned" line, once it has its count.
	const ownedLine = async (page) => {
		await page.waitForFunction(() => / owned( in any language)?$/.test((document.querySelector('#view .muted') || {}).textContent || ''), null, {timeout: 15000});

		return /· (\d+ \/ \d+ owned(?: in any language)?)$/.exec(await page.locator('#view .muted').first().textContent())[1];
	};

	const segments = (page) => page.locator('.segmented span').allTextContents();
	const pick = (page, label) => page.locator('#sets-owned-in label', {hasText: label}).click();
	const picked = (page) => page.locator('#sets-owned-in input:checked').getAttribute('value');

	test('your rings and set pages count English or Portuguese copies apart, Any language counts both, and the choice survives a reload', async () => {
		const fake = new FakeSupabase();
		const {context, errors, page} = await device(fake, 'owner');

		await seedLocal(page, documentWith([
			entry('e-1', {card_id: 'tst1-001'}),
			entry('e-2', {card_id: 'tst1-002'}),
			entry('e-3', {card_id: 'tst1-003'}),
			entry('p-1', {card_id: 'tst1-003', language: 'pt'}),
			entry('p-2', {card_id: 'tst1-004', language: 'pt'}),
			// A Japanese copy, and a Korean copy on a Japanese record.
			entry('j-1', {card_id: 'tst2-007', catalog: 'ja', language: 'ja'}),
			entry('k-1', {card_id: 'tst2-008', catalog: 'ja', fallback: true, language: 'ko'}),
		]));
		await page.goto(url('sets'));
		await page.waitForSelector(tile('en', 'tst1'));

		// English: the three English copies, not the Portuguese-only card.
		await ringReads(page, 'en', 'tst1', '3 / 60');
		assert.equal(await picked(page), 'language', 'the viewing language by default');
		assert.deepEqual(await page.locator('#sets-owned-in span').allTextContents(), ['In English', 'Any language']);
		assert.equal(await page.getByRole('radiogroup', {name: 'Owned:'}).count(), 1, 'the choice has a name');
		assert.equal(await page.locator(tile('en', 'tst1')).getAttribute('aria-label'), '3 of 60 cards owned in English');

		for (const box of await page.locator('#sets-owned-in span').evaluateAll((spans) => spans.map((span) => span.getBoundingClientRect().toJSON()))) {
			assert.ok(box.height >= 44 && box.width >= 44, `a 44 px target (${box.width} x ${box.height})`);
		}

		await page.click(tile('en', 'tst1'));
		assert.equal(await ownedLine(page), '3 / 60 owned');
		assert.equal(await page.locator('.card-grid .tile').count(), 60, 'every card still shows');
		assert.equal(await page.locator('.card-grid .tile.owned').count(), 3);
		assert.match(await page.locator('.card-grid a[href$="/cards/en/tst1-004"]').evaluate((link) => link.closest('.tile').className), /unowned/, 'the Portuguese-only card is missing in English');
		assert.deepEqual(await segments(page), ['All 60', 'Owned 3', 'Missing 57']);

		// Portuguese: only the two Portuguese copies.
		await page.goto(url('sets'));
		await page.selectOption('#viewing', 'pt');
		await ringReads(page, 'pt', 'tst1', '2 / 60');
		assert.deepEqual(await page.locator('#sets-owned-in span').allTextContents(), ['In Portuguese', 'Any language']);
		await page.click(tile('pt', 'tst1'));
		assert.equal(await ownedLine(page), '2 / 60 owned');
		assert.equal(await page.locator('.card-grid .tile.owned').count(), 2);
		assert.deepEqual(await segments(page), ['All 60', 'Owned 2', 'Missing 58']);

		// Japanese: the Korean copy on a Japanese record does not count.
		await page.goto(url('sets'));
		await page.selectOption('#viewing', 'ja');
		await ringReads(page, 'ja', 'tst2', '1 / 60');

		// Any language: the Korean copy counts, and so do both Western ones.
		await pick(page, 'Any language');
		await ringReads(page, 'ja', 'tst2', '2 / 60');
		assert.equal(await page.locator(tile('ja', 'tst2')).getAttribute('aria-label'), '2 of 60 cards owned in any language');
		await page.selectOption('#viewing', 'en');
		await ringReads(page, 'en', 'tst1', '4 / 60');
		await page.screenshot({path: '/tmp/family-sets-any-language.png'});

		// The choice stays on the phone.
		await page.reload();
		await ringReads(page, 'en', 'tst1', '4 / 60');
		assert.equal(await picked(page), 'any');
		assert.equal(await page.evaluate(() => localStorage.getItem('cardTracker.setsOwnedIn')), 'any');
		await page.click(tile('en', 'tst1'));
		assert.equal(await ownedLine(page), '4 / 60 owned in any language');
		assert.equal(await page.locator('.card-grid .tile.owned').count(), 4);
		assert.deepEqual(await segments(page), ['All 60', 'Owned 4', 'Missing 56']);

		// And back to the viewing language.
		await page.goto(url('sets'));
		await pick(page, 'In English');
		await ringReads(page, 'en', 'tst1', '3 / 60');
		assert.equal(await page.evaluate(() => localStorage.getItem('cardTracker.setsOwnedIn')), 'language');
		assert.deepEqual(await shownErrors(page), []);
		assert.deepEqual(errors, []);
		await context.close();
	});

	test('a family member\'s Sets follow the same rule', async () => {
		const fake = new FakeSupabase();
		const people = family(fake, {memberCards: [
			entry('m-1', {card_id: 'tst2-001'}),
			entry('m-2', {card_id: 'tst2-002'}),
			entry('m-3', {card_id: 'tst2-002', language: 'pt'}),
			entry('m-4', {card_id: 'tst2-003', language: 'pt'}),
			entry('m-5', {card_id: 'tst2-004', language: 'pt'}),
		]});
		const {context, errors, page} = await device(fake, 'owner');

		await signIn(page, fake, people.owner.email);
		await waitForSynced(page);
		people.join();
		await page.goto(url(`family/${people.member.id}`));
		await page.waitForSelector('#family-strip');
		await page.click('.tabs a[data-tab="sets"]');
		await page.waitForSelector(tile('en', 'tst2'));
		await ringReads(page, 'en', 'tst2', '2 / 60');
		await page.click(tile('en', 'tst2'));
		assert.equal(await ownedLine(page), '2 / 60 owned');
		assert.equal(await page.locator('.card-grid .tile.owned').count(), 2);

		// Portuguese, then Any language, still in Member A's view.
		await page.click('.back');
		await page.waitForSelector(tile('en', 'tst2'));
		await page.selectOption('#viewing', 'pt');
		await ringReads(page, 'pt', 'tst2', '3 / 60');
		await pick(page, 'Any language');
		await ringReads(page, 'pt', 'tst2', '4 / 60');
		assert.ok(await page.locator('#family-strip').count(), 'still Member A\'s cards');
		await page.click(tile('pt', 'tst2'));
		assert.equal(await ownedLine(page), '4 / 60 owned in any language');
		assert.equal(await page.locator('.card-grid .tile.owned').count(), 4);
		assert.deepEqual(await shownErrors(page), []);
		assert.deepEqual(errors, []);
		await context.close();
	});
});
