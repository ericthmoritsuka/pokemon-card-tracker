// Browser tests for fixing one copy (plans/edit-one-copy.md; Eric,
// 2026-12-24: a copy saved in the wrong language): the language moves it to
// the card that language is printed on, with its pocket, photos, and notes,
// and Undo puts all of it back; a card that is not certain is asked about;
// none found leads to search or a card made by hand; no connection and a
// sheet closed early change nothing by guesswork; and a binder pocket opens
// the sheet on exactly its copy. The order lock is in
// tests/shop-publish-browser.test.mjs, which signs in.
//
// Headless Chromium against tests/pages-server.mjs, signed out, with TCGdex
// faked. Run: PLAYWRIGHT=/path/to/node_modules/playwright node --test tests/edit-one-copy-browser.test.mjs
// Screenshots: $SHOTS (default /tmp) edit-copy-*.png

import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {after, before, describe, test} from 'node:test';

import {fakePokeApi} from './fake-pokeapi.mjs';
import {startPagesServer} from './pages-server.mjs';

const require = createRequire(import.meta.url);
const {chromium} = require(process.env.PLAYWRIGHT || 'playwright');

const BASE = '/pokemon-card-tracker/';
const SHOTS = process.env.SHOTS || '/tmp';
const TIMEOUT = {timeout: 15000};

const ME = {cardCount: {official: 94, total: 130}, id: 'me02', name: 'Phantasmal Flames'};
const M2 = {cardCount: {official: 80, total: 116}, id: 'M2', name: 'インフェルノX'};
const attacks = [{cost: ['Water'], damage: 30, name: 'x'}];
const pokemon = (id, name, set, more = {}) => ({attacks, category: 'Pokemon', dexId: [369], hp: 110, id, illustrator: 'Shin Nagasawa', localId: id.split('-')[1], name, rarity: 'Common', set, variants_detailed: [], ...more});
const RELICANTH = pokemon('me02-041', 'Relicanth', ME);
const JA = pokemon('M2-041', 'ジーランス', M2);
// The same card again in another picture, as M6's Stadiums come.
const JA_TWO = pokemon('M2-042', 'ジーランス', M2);
const brief = ({id, localId, name}) => ({id, localId, name});

const records = (japanese) => ({
	'en/cards/me02-041': RELICANTH,
	'en/sets/me02': {...ME, cards: [brief(RELICANTH)], releaseDate: '2025-11-14'},
	'ja/cards': japanese.map(brief),
	'ja/sets/M2': {...M2, cards: japanese.map(brief), releaseDate: '2025-09-26'},
	'pt/cards/me02-041': RELICANTH,
	...Object.fromEntries(japanese.map((card) => [`ja/cards/${card.id}`, card])),
});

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

// japanese: the prints TCGdex has. hold: a promise the Japanese list waits
// for, set by a test through tcgdex.hold.
async function phone({japanese = [JA], viewport = {height: 780, width: 360}} = {}) {
	const context = await browser.newContext({serviceWorkers: 'block', viewport});
	const tcgdex = {hold: null};
	const known = records(japanese);

	await context.route(/fonts\.(googleapis|gstatic)\.com|ligapokemon\.com\.br|supabase\.co/, (route) => route.abort());
	await context.route('https://api.frankfurter.dev/**', (route) => route.fulfill({body: '[]', contentType: 'application/json', status: 200}));
	await context.route('https://assets.tcgdex.net/**', (route) => route.fulfill({status: 404}));
	await context.route('https://api.tcgdex.net/**', async (route) => {
		const path = new URL(route.request().url()).pathname.replace(/^\/v2\//, '');

		if (path === 'ja/cards' && tcgdex.hold) {
			await tcgdex.hold;
		}

		const record = known[path];

		return route.fulfill({body: JSON.stringify(record || {}), contentType: 'application/json', headers: {'Access-Control-Allow-Origin': '*'}, status: record ? 200 : 404}).catch(() => {});
	});
	await fakePokeApi(context, {english: {369: 'Relicanth'}});

	const page = await context.newPage();
	const errors = [];

	page.on('pageerror', (err) => errors.push(String(err)));
	await page.goto(url('cards'));
	await page.waitForSelector('#cards-empty');

	const done = async () => {
		assert.deepEqual(errors, []);
		await context.close();
	};

	return {context, done, page, tcgdex};
}

const addCopy = (page, fields = {}) => page.evaluate(async (card) => (await import('/pokemon-card-tracker/js/collection.js')).addCard(card), {card_id: 'me02-041', catalog: 'international', condition: 'Near Mint', language: 'pt', language_source: 'scan', ...fields});

const inHoenn = (page, entryId) => page.evaluate(async (id) => {
	const binders = await import('/pokemon-card-tracker/js/binders.js');
	const binder = await binders.createBinder({cols: 3, name: 'Hoenn', page_count: 4, rows: 3});

	await binders.placeCard(binder.id, 1, 2, id);

	return binder.id;
}, entryId);

// The copies as saved, and the live notes by record.
const saved = (page) => page.evaluate(async () => {
	const doc = await (await import('/pokemon-card-tracker/js/collection.js')).loadDocument();

	return {
		cards: doc.cards.filter((card) => !card.deleted_at).map((card) => [card.id, card.catalog, card.card_id, card.language, card.condition]),
		notes: (doc.card_info || []).filter((record) => !record.deleted_at && record.notes).map((record) => [record.id, record.notes]),
		pockets: (doc.binders || []).flatMap((binder) => binder.slots.filter((slot) => slot.entry_id).map((slot) => slot.entry_id)),
	};
});

const pick = (page, name, value) => page.check(`input[name="${name}"][value="${value}"]`);
const status = (page, text) => page.locator('#copy-print-status', {hasText: text}).waitFor(TIMEOUT);

async function openCopy(page) {
	await page.goto(url('cards/pt/me02-041'));
	await page.click('.copies .copy-row');
	await page.waitForSelector('#copy-sheet[open]');
}

async function closeSheet(page) {
	await page.click('#copy-sheet-close');
	await page.waitForSelector('#copy-sheet', {state: 'hidden'});
}

// What runs off the sheet's sides.
const overflow = (page) => page.evaluate(() => {
	const sheet = document.getElementById('copy-sheet');

	return [...sheet.querySelectorAll('*')].filter((el) => el.getClientRects().length && getComputedStyle(el).position !== 'absolute' && el.getBoundingClientRect().right > sheet.getBoundingClientRect().right + 0.5).map((el) => el.id || el.className);
});

describe('fixing one copy', () => {
	test('Portuguese to Korean moves it to the Japanese card, in its pocket, with its notes, and Undo puts it back', async () => {
		const {done, page} = await phone();
		const copy = await addCopy(page);

		await inHoenn(page, copy.id);
		await page.evaluate(async () => (await import('/pokemon-card-tracker/js/collection.js')).setCardNotes({card_id: 'me02-041', catalog: 'international', language: 'pt'}, 'Bought in Recife'));
		await page.goto(url('cards/pt/me02-041'));
		await page.waitForSelector('.copies .copy-row');
		assert.equal(await page.locator('.copies .copy-edit').textContent(), 'Edit');
		await page.screenshot({path: `${SHOTS}/edit-copy-row.png`});
		await page.click('.copies .copy-row');
		await page.waitForSelector('#copy-sheet[open]');
		assert.equal(await page.locator('#copy-condition-title').textContent(), 'Condition: Near Mint');
		assert.equal(await page.locator('#copy-language-title').textContent(), 'Language: Portuguese');
		await page.screenshot({path: `${SHOTS}/edit-copy-open.png`});
		await pick(page, 'copy-condition', 'Lightly Played');
		await pick(page, 'copy-language', 'ko');
		await status(page, 'Moves to ジーランス (Relicanth)');

		const panel = await page.locator('#copy-print').innerText();

		assert.match(panel, /インフェルノX · 041\/80/);
		assert.match(panel, /Korean copies are kept on the Japanese card\./);
		assert.match(panel, /Its photos and notes go with it\./);
		assert.equal(await page.locator('#copy-notes').inputValue(), 'Bought in Recife');
		assert.deepEqual(await overflow(page), []);
		await page.locator('#copy-print').scrollIntoViewIfNeeded();
		await page.screenshot({path: `${SHOTS}/edit-copy-found.png`});

		const before = await saved(page);

		assert.deepEqual(before.cards, [[copy.id, 'international', 'me02-041', 'pt', 'Near Mint']], 'nothing is written while the sheet is open');
		await closeSheet(page);

		const toast = page.locator('.toast', {hasText: 'Copy moved to'});

		await toast.waitFor(TIMEOUT);
		assert.match(await toast.innerText(), /Copy moved to ジーランス 041\/80, Korean\. Still in Hoenn, page 1, pocket 2\. Open card/);
		await page.screenshot({path: `${SHOTS}/edit-copy-toast.png`});
		assert.deepEqual(await saved(page), {
			cards: [[copy.id, 'ja', 'M2-041', 'ko', 'Lightly Played']],
			notes: [['ja~M2-041~ko', 'Bought in Recife']],
			pockets: [copy.id],
		});

		await toast.getByRole('button', {name: 'Undo'}).click();

		for (let i = 0; i < 100 && (await saved(page)).cards[0][2] !== 'me02-041'; i++) {
			await page.waitForTimeout(100);
		}

		assert.deepEqual(await saved(page), before);
		await done();
	});

	test('two that fit are asked about, and closing without picking keeps the language but saves the rest', async () => {
		const {done, page} = await phone({japanese: [JA, JA_TWO]});
		const copy = await addCopy(page);

		await openCopy(page);
		await pick(page, 'copy-language', 'ko');
		await status(page, 'Which one is yours?');
		assert.equal(await page.locator('input[name="copy-print"]').count(), 2);
		assert.equal(await page.locator('input[name="copy-print"]:checked').count(), 0);
		assert.deepEqual(await overflow(page), []);
		await page.locator('#copy-print').scrollIntoViewIfNeeded();
		await page.screenshot({path: `${SHOTS}/edit-copy-pick.png`});
		await pick(page, 'copy-condition', 'Damaged');
		await closeSheet(page);
		await page.locator('.toast', {hasText: 'Still Portuguese: no Korean card was picked.'}).waitFor(TIMEOUT);
		assert.deepEqual((await saved(page)).cards, [[copy.id, 'international', 'me02-041', 'pt', 'Damaged']]);

		await openCopy(page);
		await pick(page, 'copy-language', 'ko');
		await status(page, 'Which one is yours?');
		await pick(page, 'copy-print', 'ja|M2-042');
		await closeSheet(page);
		await page.locator('.toast', {hasText: 'Copy moved to ジーランス 042/80, Korean.'}).waitFor(TIMEOUT);
		assert.deepEqual((await saved(page)).cards, [[copy.id, 'ja', 'M2-042', 'ko', 'Damaged']]);
		await done();
	});

	test('none found: a card made by hand takes the copy', async () => {
		const {done, page} = await phone({japanese: []});
		const copy = await addCopy(page);

		await openCopy(page);
		await pick(page, 'copy-language', 'ko');
		await status(page, 'No Korean print found');
		assert.match(await page.locator('#copy-print').innerText(), /This copy stays Portuguese until you pick its card\./);
		await page.screenshot({path: `${SHOTS}/edit-copy-none.png`});
		await page.click('#copy-print-hand');
		await page.waitForSelector('#hand-save');
		assert.equal(await page.locator('#hand-save').textContent(), 'Use this card');
		assert.equal(await page.locator('#hand-language, #hand-condition, #hand-count').count(), 0, 'its own sheet keeps those');
		await page.screenshot({path: `${SHOTS}/edit-copy-hand.png`});
		await page.click('#hand-save');
		await status(page, 'Moves to Relicanth');
		await closeSheet(page);
		await page.locator('.toast', {hasText: 'Copy moved to Relicanth'}).waitFor(TIMEOUT);

		const [[id, catalog, , language]] = (await saved(page)).cards;

		assert.deepEqual([id, catalog, language], [copy.id, 'custom', 'ko']);
		await done();
	});

	test('no connection: the language waits, the condition saves', async () => {
		const {context, done, page} = await phone();
		const copy = await addCopy(page);

		await openCopy(page);
		await context.setOffline(true);
		await pick(page, 'copy-condition', 'Heavily Played');
		await pick(page, 'copy-language', 'ko');
		await status(page, 'No connection');
		await closeSheet(page);
		await page.locator('.toast', {hasText: 'Still Portuguese'}).waitFor(TIMEOUT);
		assert.deepEqual((await saved(page)).cards, [[copy.id, 'international', 'me02-041', 'pt', 'Heavily Played']]);
		await context.setOffline(false);
		await done();
	});

	test('closed while looking: one certain card moves the copy once it is found', async () => {
		const {done, page, tcgdex} = await phone();
		const copy = await addCopy(page);
		let release;

		tcgdex.hold = new Promise((resolve) => {
			release = resolve;
		});
		await openCopy(page);
		await pick(page, 'copy-language', 'ko');
		await status(page, 'Looking for the Korean print…');
		await closeSheet(page);
		assert.deepEqual((await saved(page)).cards, [[copy.id, 'international', 'me02-041', 'pt', 'Near Mint']]);
		release();
		await page.locator('.toast', {hasText: 'Copy moved to ジーランス'}).waitFor(TIMEOUT);
		assert.deepEqual((await saved(page)).cards, [[copy.id, 'ja', 'M2-041', 'ko', 'Near Mint']]);
		await done();
	});

	test('photos go with the copy; a new photo on the old card brings none of them back', async () => {
		const {done, page} = await phone();
		const copy = await addCopy(page);
		const result = await page.evaluate(async (id) => {
			const {addCard, cardInfoOf, loadDocument, moveCopies, undoMoveCopies, updateCardInfo} = await import('/pokemon-card-tracker/js/collection.js');
			const {mergeCardInfo} = await import('/pokemon-card-tracker/js/card-info.js');
			const old = {card_id: 'me02-041', catalog: 'international', language: 'pt'};
			const next = {card_id: 'M2-041', catalog: 'ja', language: 'ko'};
			const photo = (name) => ({created_at: '2026-12-01T10:00:00.000Z', deleted_at: null, id: name, path: `u/c/${name}.webp`, side: 'front'});
			const live = (item) => ((cardInfoOf(item) || {}).photos || []).filter((one) => !one.deleted_at).map((one) => one.id);
			const seen = [];

			await updateCardInfo([old], () => ({main_image: 'p1', photos: [photo('p1')]}));
			seen.push([live(old), live(next)]);

			const before = structuredClone((await loadDocument()).card_info);
			const moved = await moveCopies([{id, patch: next}]);

			seen.push([live(old), live(next), cardInfoOf(next).main_image]);
			await undoMoveCopies(moved, [{id, patch: old}]);
			seen.push([live(old), live(next), cardInfoOf(old).main_image]);
			await moveCopies([{id, patch: next}]);
			await addCard({...old, language_source: 'manual'});
			await updateCardInfo([old], (record) => ({photos: [...(record.photos || []), photo('p2')]}));
			seen.push([live(old), live(next)]);

			// Another phone still on the first version.
			const now = (await loadDocument()).card_info;
			const kept = (key) => {
				const mine = now.find((record) => record.id === key);
				const theirs = before.find((record) => record.id === key);

				return (theirs ? mergeCardInfo(mine, theirs) : mine).photos.filter((one) => !one.deleted_at).map((one) => one.id);
			};

			seen.push([kept('international~me02-041~pt'), kept('ja~M2-041~ko')]);

			return seen;
		}, copy.id);

		assert.deepEqual(result, [
			[['p1'], []],
			[[], ['p1'], 'p1'],
			[['p1'], [], 'p1'],
			[['p2'], ['p1']],
			[['p2'], ['p1']],
		]);
		await done();
	});

	test('Portuguese to English stays on the card, with no lookup', async () => {
		const {done, page} = await phone();
		const copy = await addCopy(page);

		await openCopy(page);
		await pick(page, 'copy-language', 'en');
		assert.ok(await page.locator('#copy-print').isHidden());
		await closeSheet(page);
		await page.locator('.toast', {hasText: 'Copy saved.'}).waitFor(TIMEOUT);
		assert.deepEqual((await saved(page)).cards, [[copy.id, 'international', 'me02-041', 'en', 'Near Mint']]);
		await done();
	});

	test('a binder pocket\'s Edit this copy opens the sheet on that copy alone', async () => {
		const {done, page} = await phone();
		const placed = await addCopy(page);
		const loose = await addCopy(page);
		const binder = await inHoenn(page, placed.id);

		await page.goto(url(`binders/${binder}`));
		await page.waitForSelector('#binder-spread');
		await page.waitForFunction(() => document.getElementById('binder-spread')?.dataset.zoom === '1');
		await page.click('#bs-zoom-sheet .pocket[data-position="2"]');
		await page.click('#pv-details');
		await page.waitForSelector('#pocket-edit-copy');
		await page.screenshot({path: `${SHOTS}/edit-copy-pocket.png`});
		await page.click('#pocket-edit-copy');
		await page.waitForSelector('#copy-sheet[open]');
		assert.equal(await page.locator('#copy-which').count(), 0, 'one copy, nothing to choose');
		await pick(page, 'copy-condition', 'Moderately Played');
		await closeSheet(page);
		await page.locator('.toast', {hasText: 'Copy saved.'}).waitFor(TIMEOUT);
		assert.deepEqual((await saved(page)).cards.map(([id, , , , condition]) => [id, condition]).sort(), [[loose.id, 'Near Mint'], [placed.id, 'Moderately Played']].sort());
		await done();
	});
});
