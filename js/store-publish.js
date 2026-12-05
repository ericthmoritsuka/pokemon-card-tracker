// Publishing the Shop's priced spares to the HOTARU catalog (plans/
// hotaru-catalog-plan.md, step 2): the calls to Supabase that
// js/shop-view.js makes. store_sync (supabase/store.sql) takes the whole set
// of spare copies that should be for sale and withdraws the rest; a card's
// picture is copied once into the public store bucket, read from TCGdex
// through the project's relay (supabase/functions/tcgdex-image), because a
// browser cannot read TCGdex's pictures itself (js/photos/save.js).

import {SUPABASE_URL, getClient} from './auth.js';
import {cardImage} from './catalog.js';
import {kitNamesHolding} from './kits.js';
import {PROBLEM_TEXT} from './listing-invariant.js';
import {relayRead} from './photos/save.js';
import {LOW_RETRY_MS, ensureLowPictures, lowFillGate, lowPicturePath, smallSize} from './shop.js';
import {photoUrl} from './photos/store.js';

export const STORE_BUCKET = 'store';

// Why publishing did not happen, said on the Shop screen. A PostgREST code
// or a Postgres one, from supabase-js's error.
export function publishErrorText(error) {
	const code = error && error.code;
	const message = String((error && error.message) || '');

	if (code === '42501' || /shop owner/i.test(message)) {
		return 'Only the shop owner can publish to HOTARU.';
	}

	if (code === 'PGRST202' || code === '42883' || /store_sync/.test(message)) {
		return 'Publishing is not set up for this version yet: run supabase/store-hardening.sql in the Supabase SQL Editor.';
	}

	return `Not published. ${message || 'The server did not answer.'}`;
}

// How long a publish call may take before the Shop says so (QA shop 13: a
// call that never answered left "Publishing to HOTARU…" for good).
export const ANSWER_MS = 20000;

export function answerWithin(promise, ms = ANSWER_MS) {
	let timer = null;
	const late = new Promise((resolve, reject) => {
		timer = setTimeout(() => reject(new Error('HOTARU did not answer in time. Try again in a moment.')), ms);
	});

	return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

// Calls store_sync with the rows (js/shop.js listingRows). relist: whether
// a withdrawn listing among them may go back on sale, which only Publish
// changes asks for (v128 review H2; supabase/store-hardening.sql, version
// 3). The automatic path sends false, so it can never revive a listing.
// Resolves to {<id>: {status, image_path}}; throws supabase-js's error.
export async function syncListings(rows, {relist = false} = {}) {
	const client = await getClient();
	const {data, error} = await answerWithin(client.rpc('store_sync', {listings: rows, relist: relist === true}));

	if (error) {
		throw error;
	}

	return data || {};
}

// What HOTARU holds for each copy id: {<id>: 'available' | 'reserved' |
// 'gone'} (listing_status, supabase/store-orders.sql, 100 ids a call). The
// Shop reads it to tell a copy already live, whose price change and
// withdrawal sync by themselves, from a new one, which only Publish changes
// lists. Throws supabase-js's error, so a caller that cannot tell changes
// nothing.
export async function listingStatus(ids, {chunk = 100} = {}) {
	const list = [...new Set(ids || [])];
	const out = {};

	if (!list.length) {
		return out;
	}

	const client = await getClient();

	for (let start = 0; start < list.length; start += chunk) {
		const asked = list.slice(start, start + chunk);
		const {data, error} = await answerWithin(client.rpc('listing_status', {ids: asked}));

		if (error) {
			throw error;
		}

		// An answer that leaves an id out is not an answer (QA shop 8): read
		// as "not live", it would withdraw that listing.
		if (!data || typeof data !== 'object' || asked.some((id) => typeof data[id] !== 'string')) {
			throw new Error('HOTARU did not say what it holds for every card.');
		}

		Object.assign(out, data);
	}

	return out;
}

// The copies store_sync refused to publish (supabase/store-hardening.sql,
// the listing invariant's server half): its answer's "_skipped" list, as
// [{id, reason}], reason 'missing', 'held', or 'last'. Empty when the key is
// absent (nothing skipped, or an older store_sync). The words are
// js/listing-invariant.js PROBLEM_TEXT's.
export const SERVER_SKIP_TEXT = PROBLEM_TEXT;

export function serverSkipped(states) {
	const list = states && Array.isArray(states._skipped) ? states._skipped : [];

	return list.filter((one) => one && typeof one.id === 'string' && SERVER_SKIP_TEXT[one.reason]);
}

// Copies one card picture into the bucket at path (js/shop.js
// storePicturePath). base is the TCGdex picture address without a size.
// Resolves true once it is there, false when the picture could not be read
// (TCGdex has none, the relay is not deployed, or the phone is offline).
// Its small copy (js/shop.js lowPicturePath) follows on its own: a failed
// or slow one never changes the answer or holds the publish.
export async function uploadPicture(base, path, {read = relayRead} = {}) {
	const blob = await read(cardImage(base, 'high'));

	if (!blob) {
		return false;
	}

	const client = await getClient();
	const {error} = await client.storage.from(STORE_BUCKET).upload(path, blob, {
		cacheControl: '31536000',
		contentType: blob.type || 'image/webp',
		upsert: true,
	});

	if (!error) {
		lowFill.uploaded();
		copyLow(base, path, read === relayRead ? {} : {read}).then((sent) => noteLow(sent, path), () => {});
	}

	return !error;
}

// Whether the tcgdex-image relay refused a low picture with a 400 (a relay
// deployed before low pictures) in this session: then no TCGdex small copy
// is asked for again until the app reloads.
let relayRefusesLow = false;

function lowRead(url) {
	return relayRead(url, (...args) => fetch(...args).then((response) => {
		if (response.status === 400) {
			relayRefusesLow = true;
		}

		return response;
	}));
}

// Copies TCGdex's low picture (245 x 337) to the small-copy path beside the
// full one at path. Resolves true once it is there, false when it could not
// be read (TCGdex has none, or the relay predates low pictures) or the
// bucket refused it.
export async function uploadLowPicture(base, path, {read = lowRead} = {}) {
	const low = lowPicturePath(path);
	const blob = low && !(read === lowRead && relayRefusesLow) ? await read(cardImage(base, 'low')) : null;

	if (!blob || !/webp/.test(blob.type || 'image/webp')) {
		return false;
	}

	const client = await getClient();
	const {error} = await client.storage.from(STORE_BUCKET).upload(low, blob, {
		cacheControl: '31536000',
		contentType: 'image/webp',
		upsert: true,
	});

	return !error;
}

// Makes the small copy of a photo (a Blob) on this phone: about 360 px on
// the longest side (js/shop.js smallSize), WebP at 0.8, or JPEG at 0.8 where
// the browser cannot encode WebP. Resolves to the Blob, or null when the
// photo cannot be decoded or drawn.
export async function makeSmallCopy(blob) {
	let bitmap = null;

	try {
		bitmap = await createImageBitmap(blob);

		const size = smallSize(bitmap.width, bitmap.height);

		if (!size) {
			return null;
		}

		const canvas = document.createElement('canvas');

		canvas.width = size.width;
		canvas.height = size.height;
		canvas.getContext('2d').drawImage(bitmap, 0, 0, size.width, size.height);

		const encode = (type) => new Promise((resolve) => canvas.toBlob(resolve, type, 0.8));
		const webp = await encode('image/webp');

		// A browser that cannot encode WebP hands back a PNG instead.
		return webp && webp.type === 'image/webp' ? webp : await encode('image/jpeg');
	}
	catch {
		return null;
	}
	finally {
		if (bitmap && bitmap.close) {
			bitmap.close();
		}
	}
}

// Sends the small copy of the photo blob, stored at path, to its low path
// (js/shop.js lowPicturePath). Resolves true once it is there, false when
// the photo has no low path, could not be made smaller, or the bucket
// refused it (supabase/store-hardening.sql v8 not run yet).
export async function uploadSmallCopy(blob, path, {shrink = makeSmallCopy} = {}) {
	const low = lowPicturePath(path);
	const small = low && blob ? await shrink(blob) : null;

	if (!small || !small.size) {
		return false;
	}

	const client = await getClient();
	// The bytes with their type (as js/photos/store.js sends them), so the
	// bucket keeps image/webp or image/jpeg rather than a form.
	const {error} = await client.storage.from(STORE_BUCKET).upload(low, await small.arrayBuffer(), {
		cacheControl: '31536000',
		contentType: small.type || 'image/webp',
		upsert: true,
	});

	return !error;
}

const publicUrl = (path) => `${SUPABASE_URL}/storage/v1/object/public/${STORE_BUCKET}/${path.split('/').map(encodeURIComponent).join('/')}`;

// The small copy of an own or sealed photo already in the bucket, read
// back from its public address.
async function uploadPhotoLow(path, options) {
	const response = await fetch(publicUrl(path), {cache: 'no-store'});

	return response.ok ? uploadSmallCopy(await response.blob(), path, options) : false;
}

// One copy of a small picture at a time per path: the copy an upload
// starts and the backfill after the publish share it. base is the TCGdex
// address for a tcgdex/... path; an own or sealed photo is made smaller
// here, from blob when the caller holds it, else from the bucket.
const lowPending = new Map();

function copyLow(base, path, options = {}) {
	const low = lowPicturePath(path);

	if (!lowPending.has(low)) {
		const made = base ? uploadLowPicture(base, path, options) : options.blob ? uploadSmallCopy(options.blob, path, options) : uploadPhotoLow(path, options);

		lowPending.set(low, Promise.resolve(made).catch(() => false).finally(() => lowPending.delete(low)));
	}

	return lowPending.get(low);
}

// Remembers a small copy once it is sent, and a failed one so the fill
// leaves it for a day.
function noteLow(sent, path) {
	const low = lowPicturePath(path);

	if (sent) {
		lowDone().add(low);
		lowTried().delete(low);
		saveLowDone();
	}
	else {
		lowTried().set(low, Date.now());
	}

	saveLowTried();
}

// The small copies that failed, with when (ms), kept on this phone so a
// relay or bucket that refuses them is asked again only after
// LOW_RETRY_MS, not on every Shop open.
const LOW_TRIED_KEY = 'shop.lowTried';
let lowFailed = null;

function lowTried() {
	if (!lowFailed) {
		let saved = {};

		try {
			saved = JSON.parse(localStorage.getItem(LOW_TRIED_KEY) || '{}');
		}
		catch {
			saved = {};
		}

		lowFailed = new Map(saved && typeof saved === 'object' && !Array.isArray(saved) ? Object.entries(saved).filter(([, at]) => typeof at === 'number') : []);
	}

	return lowFailed;
}

function saveLowTried() {
	const since = Date.now() - LOW_RETRY_MS;

	try {
		localStorage.setItem(LOW_TRIED_KEY, JSON.stringify(Object.fromEntries([...lowTried()].filter(([, at]) => at > since).slice(-5000))));
	}
	catch {
		// A full or blocked storage only means trying again sooner.
	}
}

// The small copies known to be in the bucket, kept on this phone so a
// publish checks each one once.
const LOW_KEY = 'shop.lowPictures';
let lowKnown = null;

function lowDone() {
	if (!lowKnown) {
		let saved = [];

		try {
			saved = JSON.parse(localStorage.getItem(LOW_KEY) || '[]');
		}
		catch {
			saved = [];
		}

		lowKnown = new Set(Array.isArray(saved) ? saved : []);
	}

	return lowKnown;
}

function saveLowDone() {
	try {
		localStorage.setItem(LOW_KEY, JSON.stringify([...lowDone()].slice(-5000)));
	}
	catch {
		// A full or blocked storage only means checking again next time.
	}
}

// Whether the bucket already holds a small copy, read from its public
// address. Only a 200 counts; anything else (404, offline) means try a copy.
async function lowExists(low) {
	const response = await fetch(publicUrl(low), {cache: 'no-store', method: 'HEAD'});

	return response.ok;
}

// Gives the pictures already on HOTARU (paths, the listings' image_path)
// their small copies after a publish, so existing listings get them too.
// Never throws, and the Shop does not wait for it.
// One publish fills every missing copy, four at a time; a publish that
// comes while a fill is running leaves it to finish. It runs once per app
// session, and again only after a picture was uploaded in it
// (lowFillDue), so opening the Shop again does not check every picture.
let filling = null;
const lowFill = lowFillGate();

export function lowFillDue() {
	return lowFill.due();
}

export function backfillLowPictures(paths, {exists = lowExists, upload = copyLow} = {}) {
	if (!filling) {
		if (!lowFill.due()) {
			return Promise.resolve([]);
		}

		lowFill.start();
		filling = ensureLowPictures(paths, {done: lowDone(), exists, skipTcgdex: () => relayRefusesLow, tried: lowTried(), upload})
			.catch(() => [])
			.finally(() => {
				saveLowDone();
				saveLowTried();
				filling = null;
			});
	}

	return filling;
}

// Takes a favorite card off HOTARU the moment it is starred (Eric,
// 2026-11-24): store_withdraw (supabase/store-withdraw.sql) withdraws the
// available listings among ids, the copies' IDs, and leaves a reserved or
// sold one alone. Resolves to the IDs withdrawn; throws supabase-js's error.
export async function withdrawListings(ids) {
	if (!ids || !ids.length) {
		return [];
	}

	const client = await getClient();
	const {data, error} = await client.rpc('store_withdraw', {ids: [...ids].slice(0, 2000)});

	if (error) {
		throw error;
	}

	return data || [];
}

// What a toast adds when a copy taken off sale is held by an unpaid order,
// which store_withdraw leaves alone (review, v148); js/listing-guard.js
// withdraws it if that order ends.
export const HELD_TEXT = "It's in an unpaid order; it comes off HOTARU if that order ends.";

// Whether any of ids that withdrawListings did not take down is held by an
// order (listing_status 'reserved'). False when that cannot be read.
export async function heldByOrder(ids, withdrawn = [], {status = listingStatus} = {}) {
	const left = (ids || []).filter((id) => !withdrawn.includes(id));

	if (!left.length) {
		return false;
	}

	try {
		const states = await status(left);

		return left.some((id) => states[id] === 'reserved');
	}
	catch {
		return false;
	}
}

// The names of the kits that are on and hold any of the copies ids
// (plans/hotaru-bundles-plan.md sections 6 and 7), for the owner's card
// page: store_bundles_admin (supabase/store-bundles.sql). An empty list when
// there are none, and when the kits cannot be read (offline, not the owner,
// or the script not run), since this only explains what happened.
export async function kitNamesFor(ids) {
	if (!ids || !ids.length) {
		return [];
	}

	try {
		const client = await getClient();
		const {data, error} = await client.rpc('store_bundles_admin');

		return error ? [] : kitNamesHolding(Array.isArray(data) ? data : [], ids);
	}
	catch {
		return [];
	}
}

// What the card page says when the withdrawal did not happen. Before
// store-withdraw.sql is run (PostgREST's PGRST202, or Postgres' 42883),
// and offline, the Shop's next publish still withdraws the card, since it
// is no longer a spare (js/wishlist.js favoriteCards).
export function withdrawNoticeText(error) {
	const code = error && error.code;
	const message = String((error && error.message) || '');

	if (code === 'PGRST202' || code === '42883' || /store_withdraw/.test(message)) {
		return 'Starred. It leaves HOTARU the next time you open the Shop online.';
	}

	if (code === '42501' || /shop owner/i.test(message)) {
		return 'Starred. Only the shop owner can take it off HOTARU.';
	}

	return `Starred, but it could not be taken off HOTARU yet. It leaves the next time you open the Shop online. ${message}`.trim();
}

// Copies one of the owner's own card photos into the bucket at path
// (js/shop.js ownPicturePath), for a card the catalog has no picture for.
// The photo is read as card tiles read it: from this phone, else from the
// card-photos bucket (js/photos/store.js photoUrl). Resolves true once it is
// there, false when the photo could not be read or the bucket refused it
// (supabase/store-own-pictures.sql not run yet). Its small copy
// (js/shop.js lowPicturePath) is made from the same bytes.
export async function uploadOwnPicture(photo, path, {shrink = makeSmallCopy, url = photoUrl} = {}) {
	const objectUrl = await url(photo);

	if (!objectUrl) {
		return false;
	}

	// A read that fails, or brings nothing, is no photo: nothing is sent, and
	// the listing stays without a picture, as for a photo not found.
	const response = await fetch(objectUrl).catch(() => null);

	if (!response || !response.ok) {
		return false;
	}

	const blob = await response.blob();

	if (!blob.size) {
		return false;
	}

	const client = await getClient();
	const {error} = await client.storage.from(STORE_BUCKET).upload(path, blob, {
		cacheControl: '31536000',
		contentType: blob.type || (path.endsWith('.jpg') ? 'image/jpeg' : 'image/webp'),
		upsert: true,
	});

	// Its small copy follows on its own: a failed or slow one never changes
	// the answer or holds the publish.
	if (!error) {
		lowFill.uploaded();
		copyLow(null, path, {blob, shrink}).then((sent) => noteLow(sent, path), () => {});
	}

	return !error;
}
