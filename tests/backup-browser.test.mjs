// Browser test for Profile's Backup section (js/backup-view.js; DESIGN.md
// section 9, "Full backup"; Eric, 2026-12-10): the reminder dot and line
// for an account never backed up, Back up now saving one ZIP with the
// document and every photo (a detail copy included), the reminder gone
// after it, then a restore into a changed document with Merge (a later
// removal stays, a photo lost from the phone and the bucket comes back
// and uploads), Replace everything after its loud confirm, and Undo.
//
// Headless Chromium against tests/pages-server.mjs, signed in on
// tests/photos-fake-storage.mjs (never the real Supabase), at 390 x 844.
// TCGdex, PokeAPI, and the exchange rates are faked; fonts and Liga are
// blocked. Invented data only.
//
// Run: PLAYWRIGHT=/path/to/node_modules/playwright node --test tests/backup-browser.test.mjs
// Screenshots: $SHOTS (default /tmp)/backup-*.png

import assert from 'node:assert/strict';
import {mkdtempSync, readFileSync, rmSync, statSync} from 'node:fs';
import {createRequire} from 'node:module';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {after, before, test} from 'node:test';

import {readZip} from '../js/zip.js';
import {fakePokeApi} from './fake-pokeapi.mjs';
import {fakeRates} from './fake-rates.mjs';
import {startPagesServer} from './pages-server.mjs';
import {FakeStorageSupabase} from './photos-fake-storage.mjs';
import {untilInPage} from './poll.mjs';

const require = createRequire(import.meta.url);
const {chromium} = require(process.env.PLAYWRIGHT || 'playwright');

const BASE = '/pokemon-card-tracker/';
const PHONE = {height: 844, width: 390};
const SHOTS = process.env.SHOTS || '/tmp';
const PHOTOS = 12;

let server;
let browser;
let dir;

before(async () => {
	server = await startPagesServer();
	browser = await chromium.launch();
	dir = mkdtempSync(join(tmpdir(), 'backup-browser-'));
});

after(async () => {
	await browser.close();
	await server.close();
	rmSync(dir, {force: true, recursive: true});
});

const url = (path = '') => `${server.origin}${BASE}${path}`;

const liveIds = (page) => page.evaluate(async () => {
	const {loadDocument} = await import('/pokemon-card-tracker/js/collection.js');

	return (await loadDocument()).cards.filter((entry) => !entry.deleted_at).map((entry) => entry.id).sort();
});

test('back up, then restore with Merge, Replace everything, and Undo', async () => {
	const fake = new FakeStorageSupabase();
	const user = fake.addUser('owner@example.test');

	fake.profiles.set(user.id, {display_name: 'Owner', user_id: user.id});

	const context = await browser.newContext({acceptDownloads: true, serviceWorkers: 'block', viewport: PHONE});

	await fakeRates(context);
	await fakePokeApi(context);
	await fake.attach(context, 'phone');
	await context.route(/fonts\.(googleapis|gstatic)\.com/, (route) => route.abort());
	await context.route(/ligapokemon\.com\.br/, (route) => route.abort('blockedbyclient'));
	await context.route('https://assets.tcgdex.net/**', (route) => route.fulfill({status: 404}));
	await context.route('https://api.tcgdex.net/**', (route) => route.fulfill({body: '{}', contentType: 'application/json', headers: {'Access-Control-Allow-Origin': '*'}, status: 404}));
	await context.addInitScript((value) => {
		if (!localStorage.getItem('card-tracker-auth')) {
			localStorage.setItem('card-tracker-auth', value);
		}
	}, JSON.stringify(fake.session(user)));

	const page = await context.newPage();
	const errors = [];
	const dialogs = [];

	page.on('pageerror', (err) => errors.push(String(err)));
	page.on('dialog', (dialog) => {
		dialogs.push(dialog.message());
		dialog.accept();
	});

	try {
		await page.goto(url('cards'));
		await page.waitForSelector('#account.avatar');

		// Three copies, a binder, and PHOTOS photos on the first card, the
		// first with a detail copy, all uploaded.
		const seeded = await page.evaluate(async (count) => {
			const collection = await import('/pokemon-card-tracker/js/collection.js');
			const binders = await import('/pokemon-card-tracker/js/binders.js');
			const store = await import('/pokemon-card-tracker/js/photos/store.js');
			const {newPhoto} = await import('/pokemon-card-tracker/js/photos/model.js');
			const copy = (n) => ({card_id: `tst1-00${n}`, catalog: 'international', language: 'pt', language_source: 'manual', variant_id: 'normal'});
			const copies = await collection.addCards([copy(1), copy(2), copy(3)]);

			await binders.createBinder({cols: 3, name: 'Test binder', page_count: 1, rows: 3});

			const canvas = document.createElement('canvas');

			canvas.width = 600;
			canvas.height = 840;

			const ctx = canvas.getContext('2d');
			const photos = [];

			for (let i = 0; i < count; i++) {
				// Noise, so each photo has a realistic size after WebP.
				const image = ctx.createImageData(600, 840);

				for (let p = 0; p < image.data.length; p += 4) {
					image.data[p] = (p * (i + 3)) % 251;
					image.data[p + 1] = Math.floor(Math.random() * 256);
					image.data[p + 2] = (p >> 6) % 256;
					image.data[p + 3] = 255;
				}

				ctx.putImageData(image, 0, 0);

				const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/webp', 0.6));
				const detail = i === 0 ? {height: 840, type: 'image/webp', width: 600} : null;
				const photo = newPhoto({created_at: new Date().toISOString(), detail, id: collection.newId(), side: 'front'});

				await store.addPhotoToCard(copies[0], photo, blob, detail ? blob : null);
				photos.push(photo.id);
			}

			return {copies: copies.map((entry) => entry.id), photos};
		}, PHOTOS);

		await untilInPage(page, 'every photo uploaded', async () => (await (await import('/pokemon-card-tracker/js/photos/store.js')).queuedItems()).length === 0, {timeout: 60000});
		assert.equal(fake.objects.size, PHOTOS + 1, 'every photo and the detail copy are in the bucket');

		// The reminder: never backed up, with copies.
		await page.waitForSelector('#account #backup-dot', {timeout: 15000});
		await page.click('#account');
		await page.waitForSelector('#backup-card');
		await page.waitForFunction(() => document.getElementById('backup-last').textContent === 'Never backed up');
		assert.equal(await page.isVisible('#backup-reminder'), true);
		assert.match(await page.locator('#backup-reminder').textContent(), /^Never backed up · Back up now$/);
		await page.screenshot({fullPage: true, path: `${SHOTS}/backup-reminder.png`});

		// Back up now.
		const started = Date.now();
		const [download] = await Promise.all([page.waitForEvent('download'), page.click('#backup-now')]);
		const file = join(dir, download.suggestedFilename());

		await download.saveAs(file);
		await page.waitForFunction(() => /^Saved /.test(document.getElementById('backup-status').textContent));

		const took = Date.now() - started;
		const bytes = statSync(file).size;

		assert.match(download.suggestedFilename(), /^card-tracker-backup-\d{4}-\d\d-\d\d\.zip$/);
		assert.match(await page.locator('#backup-status').textContent(), new RegExp(`3 copies, ${PHOTOS} photos\\)\\.$`));
		console.log(`backup: ${bytes} bytes, ${took} ms for ${PHOTOS} photos (page measured ${await page.locator('#backup-status').getAttribute('data-ms')} ms)`);

		const zip = await readZip(new Blob([readFileSync(file)]));
		const manifest = await zip.json('manifest.json');
		const stored = await zip.json('document.json');

		assert.equal(manifest.app, 'card-tracker');
		assert.equal(manifest.user_id, user.id);
		assert.equal(manifest.display_name, 'Owner');
		assert.deepEqual(manifest.counts, {binders: 1, copies: 3, lists: 0, photos: PHOTOS, wishlist: 0});
		assert.deepEqual(manifest.photos_missing, []);
		assert.equal(stored.cards.length, 3);
		assert.ok(zip.has(`photos/${seeded.photos[0]}.webp`));
		assert.ok(zip.has(`photos/${seeded.photos[0]}-detail.webp`));
		assert.equal(zip.names.filter((name) => name.startsWith('photos/')).length, PHOTOS + 1);

		// The reminder goes, and the time is in the synced settings.
		await page.waitForFunction(() => document.getElementById('backup-reminder').hidden && /^Last backup /.test(document.getElementById('backup-last').textContent));
		await page.waitForFunction(() => !document.getElementById('backup-dot'));
		assert.ok(await page.evaluate(async () => (await (await import('/pokemon-card-tracker/js/collection.js')).loadDocument()).settings.last_backup_at));

		// The document changes: copy 2 removed, a new copy added, and photo 2
		// lost from both the phone and the bucket.
		const lost = seeded.photos[1];
		const added = await page.evaluate(async ({id, lost: photoId}) => {
			const collection = await import('/pokemon-card-tracker/js/collection.js');
			const store = await import('/pokemon-card-tracker/js/photos/store.js');

			await collection.deleteCard(id);
			await store.forgetLocalPhoto(photoId);

			const [extra] = await collection.addCards([{card_id: 'tst1-004', catalog: 'international', language: 'pt', language_source: 'manual', variant_id: 'normal'}]);

			return extra.id;
		}, {id: seeded.copies[1], lost});

		for (const path of [...fake.objects.keys()]) {
			if (path.includes(lost)) {
				fake.objects.delete(path);
			}
		}

		const beforeRestore = await liveIds(page);

		// Restore with Merge: the report first.
		await page.setInputFiles('#backup-file', file);
		await page.waitForSelector('#backup-report:not([hidden])');

		const row = (label) => page.locator(`#backup-report-table tr[data-list="${label}"] td`).allTextContents();

		assert.deepEqual(await row('Copies'), ['0', '2', '1']);
		assert.match(await page.locator('#backup-merge-text').textContent(), /^Merge brings back what is missing\. Anything you changed or removed after .+ stays as it is now\.$/);
		await page.screenshot({fullPage: true, path: `${SHOTS}/backup-report.png`});
		await page.click('#backup-merge');
		await page.waitForFunction(() => /^Merged the backup/.test(document.getElementById('backup-status').textContent));
		assert.match(await page.locator('#backup-status').textContent(), /1 photo saved and waiting to upload\.$/);
		assert.deepEqual(await liveIds(page), beforeRestore, 'Merge keeps the later removal and the added copy');
		await untilInPage(page, 'the lost photo uploaded again', async () => (await (await import('/pokemon-card-tracker/js/photos/store.js')).queuedItems()).length === 0, {timeout: 30000});
		assert.ok([...fake.objects.keys()].some((path) => path.includes(lost)), 'the lost photo is back in the bucket');

		// Replace everything.
		await page.setInputFiles('#backup-file', file);
		await page.waitForSelector('#backup-report:not([hidden])');
		await page.click('#backup-replace');
		await page.waitForFunction(() => /^Replaced everything/.test(document.getElementById('backup-status').textContent));
		assert.match(dialogs.at(-1), /^Your collection becomes exactly what it was on .+\. 1 copy added after it is removed, 1 removed copy comes back\./);
		assert.deepEqual(await liveIds(page), [...seeded.copies].sort());
		await page.waitForSelector('#backup-undo:not([hidden])');
		await page.screenshot({fullPage: true, path: `${SHOTS}/backup-replaced.png`});

		// Undo, offered again after a reload.
		await page.reload();
		await page.waitForSelector('#backup-undo-replace');
		await page.click('#backup-undo-replace');
		await page.waitForFunction(() => /^Restore undone\./.test(document.getElementById('backup-status').textContent));
		assert.deepEqual(await liveIds(page), beforeRestore);
		assert.ok(beforeRestore.includes(added));
		await page.waitForFunction(() => document.getElementById('backup-undo').hidden);

		// A file that is no backup is refused with a message.
		await page.setInputFiles('#backup-file', {buffer: Buffer.from('not a zip at all, just text'), mimeType: 'application/zip', name: 'other.zip'});
		await page.waitForFunction(() => /^This backup cannot be restored/.test(document.getElementById('backup-status').textContent));
		assert.equal(await page.locator('#backup-status').textContent(), 'This backup cannot be restored. This file is not a backup from this app.');

		assert.deepEqual(errors, []);
	}
	finally {
		await context.close();
	}
});
