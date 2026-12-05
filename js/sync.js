// Keeps the phone's document merged with the signed-in person's documents
// row in Supabase (DESIGN.md sections 3 and 8). Local first: every edit is
// saved on the phone at once, and this module pushes it when there is signal.
//
// One sync:
//   1. Read the row's updated_at, which the server sets on every write
//      (supabase/setup.sql). If it is still the value this phone last saw,
//      the server holds nothing new, so the full row is not downloaded.
//      When exactly one write happened since, the row's sync_delta holds
//      what it changed (js/merge.js syncDelta), so only that is read.
//      Otherwise read the whole row. Either way, merge it in, entry by
//      entry (js/merge.js).
//   2. When the merged document holds anything the server lacks, write it
//      with a compare-and-set guard: update only where updated_at still
//      equals the value read in step 1. If another device wrote in between,
//      the update matches no row, so this phone reads again, merges again,
//      and retries. Nothing either device added is lost, because each retry
//      merges the other device's entries in before writing.
//      The write sends only the changed entries when the project has the
//      optional patch_document function (supabase/patch-document.sql), and
//      the whole document otherwise.
//   3. Merge the result into the phone's document. An edit made while the
//      sync was on the network is newer, so it wins and is pushed next.
//
// After an edit the push waits a few seconds, so a burst of edits goes up as
// one write. Offline, edits wait on the phone; the sync runs again when the
// connection returns, when the app is opened or brought back to the front,
// and after a failure.
//
// While the app is open and in front, another device's save shows up here
// without a reload, two ways (the "live" section below):
//   - After each write, a device announces the row's new updated_at on a
//     Supabase Realtime broadcast channel, and the account's other devices
//     with the app open hear it within seconds. Broadcast needs no SQL.
//     Apps before this one listened for the row itself instead
//     (supabase/realtime.sql), which sent the whole document to every
//     device, the writer included, on every save.
//   - A light poll reads only updated_at once a minute, and a sync runs when
//     the window gets focus or the tab becomes visible. A hidden tab neither
//     polls nor keeps the Realtime connection open.
// Either one only starts a sync, so a change still waiting to be pushed is
// merged with the server's, never replaced: the newer updated_at wins entry
// by entry (js/merge.js), and the merged document is what gets pushed.
// Family members' documents are read when shown, not live.

import {currentUser, getClient, onSession, onUser, sessionExpired} from './auth.js';
import {loadDocument, mergeIntoLocal, onChange, readMeta, updateCards, useAccount, writeMeta} from './collection.js';
import {cardInfoView} from './card-info.js';
import {applyDeltaStamps, countChanged, deltaDocument, MERGE_VERSION, mergeDocuments, planDefaultListLanguages, stamps, syncDelta, usableDelta} from './merge.js';
import {planStrandedOuts} from './moves.js';
import {memberIndex} from './photos/model.js';

const PUSH_DELAY_MS = 3000;
const RETRY_DELAY_MS = 30000;
const MAX_ATTEMPTS = 5;
const GROUP_NAME = 'Family';

// The poll reads one timestamp a minute while the app is in front. It never
// runs more often than every 30 seconds, however it is woken.
const POLL_MS = 60000;
const MIN_POLL_MS = 30000;

// Focus and visibilitychange usually arrive together, so a second wake this
// soon after a server check does nothing.
const WAKE_GAP_MS = 5000;

const status = {error: null, pending: 0, phase: 'off', signedIn: false};
const statusListeners = new Set();

let base = null;
let known = null;
let pushTimer = null;
let retryTimer = null;
let running = null;
let again = false;
let started = null;
let claimedFor = null;
let claimError = null;
let lastCheck = 0;

// ------------------------------------------------------ the phone's clock
//
// Warn only, never correct (plans/sync-merge-plan.md, "Optional offset
// estimate", commit 12): stamps always move forward whatever the clock says
// (js/merge.js nextStamp), and only two edits to the same field at the same
// time are still decided by it. After each write, the offset is the server's
// updated_at minus the middle of the request on this phone's clock, when the
// round trip took under 2 s. The last estimate is kept in memory only;
// Phone check shows it, and a phone more than 2 minutes off gets one toast
// per app load.

const CLOCK_TRIP_MS = 2000;
const CLOCK_WARN_MS = 2 * 60 * 1000;

let clock = null;
let clockWarned = false;
const clockListeners = new Set();

// PostgREST prints microseconds, "2026-10-01T12:00:00.123456+00:00"; Date
// takes milliseconds.
const stampMs = (stamp) => (typeof stamp === 'string' ? Date.parse(stamp.replace(/(\.\d{3})\d+/, '$1')) : NaN);

// The server's clock minus this phone's, in ms, from one request sent at
// sentAt and answered at receivedAt (this phone's Date.now()) whose answer
// carries the server's stamp; null when the round trip was too slow to say.
export function clockOffsetEstimate({receivedAt, sentAt, stamp}) {
	const server = stampMs(stamp);

	if (!Number.isFinite(server) || !Number.isFinite(sentAt) || !(receivedAt >= sentAt) || receivedAt - sentAt >= CLOCK_TRIP_MS) {
		return null;
	}

	return Math.round(server - (sentAt + receivedAt) / 2);
}

// The last estimate, {offsetMs, roundTripMs, at}, or null before the first
// write. offsetMs is the server's clock minus this phone's: below zero, the
// phone is ahead.
export const clockOffset = () => (clock ? {...clock} : null);

export const clockIsOff = (estimate = clock) => Boolean(estimate) && Math.abs(estimate.offsetMs) > CLOCK_WARN_MS;

export function onClockOffset(listener) {
	clockListeners.add(listener);

	return () => clockListeners.delete(listener);
}

// "5 minutes", "3 hours", "2 days": how far off, rounded.
export function clockGap(offsetMs) {
	const minutes = Math.round(Math.abs(offsetMs) / 60000);

	if (minutes < 120) {
		return `${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`;
	}

	const hours = Math.round(minutes / 60);

	return hours < 48 ? `${hours} hours` : `${Math.round(hours / 24)} days`;
}

export const clockWarning = (estimate) => `Your phone's clock is ${clockGap(estimate.offsetMs)} off. Set it to automatic so edits sync in the right order.`;

function noteClock(sentAt, receivedAt, stamp) {
	const offsetMs = clockOffsetEstimate({receivedAt, sentAt, stamp});

	if (offsetMs === null) {
		return;
	}

	clock = {at: new Date(receivedAt).toISOString(), offsetMs, roundTripMs: receivedAt - sentAt};

	for (const listener of clockListeners) {
		listener(clockOffset());
	}

	if (clockIsOff() && !clockWarned) {
		clockWarned = true;

		const text = clockWarning(clock);

		// js/shell.js imports this module, so the toast is loaded when needed.
		import('./shell.js').then(({toast}) => toast(text, {timeout: 12000})).catch(() => {});
	}
}

function emit() {
	statusListeners.forEach((listener) => listener({...status}));
}

// listener({phase, pending, error, signedIn}) runs now and on every change.
// phase: off (signed out), synced, saving, offline, error, signin (the
// server ended the session: the changes wait on the phone until the person
// signs in again, js/auth.js).
export function onSyncStatus(listener) {
	statusListeners.add(listener);
	listener({...status});

	return () => statusListeners.delete(listener);
}

export const syncStatus = () => ({...status});

export function statusText({error = null, pending, phase}) {
	if (phase === 'error' && error && error.code === 'update-app') {
		return UPDATE_APP;
	}

	const waiting = `${pending.toLocaleString('en-US')} ${pending === 1 ? 'change' : 'changes'} waiting`;

	if (phase === 'offline') {
		return pending ? `Offline, ${waiting}` : 'Offline';
	}

	if (phase === 'saving') {
		return 'Saving';
	}

	if (phase === 'signin') {
		return pending ? `Sign in again, ${waiting}` : 'Sign in again';
	}

	if (phase === 'error') {
		return pending ? `Not saved, ${waiting}` : 'Not synced';
	}

	return phase === 'synced' ? 'Synced' : '';
}

function setPhase(phase, error = null) {
	// While the session is over, every failure is that one.
	const ended = sessionExpired() && status.signedIn && phase !== 'off';

	status.phase = ended ? 'signin' : phase;
	status.error = ended ? null : error;
	emit();
}

async function refreshPending() {
	status.pending = countChanged(await loadDocument(), base);
}

const metaKey = (userId) => `sync:${userId}`;

async function remember(userId, serverDoc, updatedAt) {
	base = stamps(serverDoc);
	known = updatedAt;
	await writeMeta(metaKey(userId), {base: [...base], updated_at: updatedAt});
}

// What goes to the server: the document without the phone's own fields,
// marked with the merge rules this app uses (merge_version), and with
// base_stamp, the server's updated_at this write was merged against (null
// for the first upload). The optional server gate (supabase/min-client.sql)
// refuses any update whose base_stamp is not the row's current updated_at,
// which every app older than merge_version 2 fails, since it only carries
// an old base_stamp along or none.
function outgoing(doc, stamp = null) {
	const copy = structuredClone(doc);

	delete copy.person;
	delete copy.user_id;
	copy.merge_version = Math.max(Number(copy.merge_version) || 0, MERGE_VERSION);
	copy.base_stamp = stamp;

	return copy;
}

// The document without sync_delta, which describes one write to the server
// and is never kept on the phone or merged.
function withoutDelta(doc) {
	if (!doc || !Object.hasOwn(doc, 'sync_delta')) {
		return doc;
	}

	const copy = {...doc};

	delete copy.sync_delta;

	return copy;
}

// The row's sync_delta, when it takes the version this phone last saw
// (`known`) to the one at `stamp`: the row is still at `stamp`, its
// base_stamp is `known`, and the delta says it was written against `known`
// too (js/merge.js, "sync deltas"). Null otherwise, and then the whole row
// is read.
async function readDelta(table, userId, stamp) {
	const read = await table().select('updated_at, base_stamp:doc->>base_stamp, sync_delta:doc->sync_delta').eq('user_id', userId).maybeSingle();

	if (read.error) {
		throw read.error;
	}

	const row = read.data;

	return row && row.updated_at === stamp && row.base_stamp === known && usableDelta(row.sync_delta, known) ? row.sync_delta : null;
}

// True once this load found that the project has no patch_document
// (supabase/patch-document.sql, optional): from then on every save sends
// the whole document. PGRST202 is PostgREST's "no such function".
let noPatch = false;

const missingFunction = (error) => error && (error.code === 'PGRST202' || error.code === '42883');

// Writes doc over the row only where its updated_at is still `stamp` (the
// compare-and-set guard) and returns the new updated_at, or null when
// another device wrote first. With a delta, what this write changed, and
// patch_document on the server, only the delta goes up; otherwise the whole
// document, carrying the delta for the other devices.
async function write(client, userId, doc, delta, stamp) {
	if (delta && !noPatch) {
		const patched = await client.rpc('patch_document', {patch: delta});

		if (!patched.error) {
			return patched.data || null;
		}

		if (!missingFunction(patched.error)) {
			throw patched.error;
		}

		noPatch = true;
	}

	doc.sync_delta = delta;

	const update = await client.from('documents').update({doc}).eq('user_id', userId).eq('updated_at', stamp).select('updated_at');

	if (update.error) {
		throw update.error;
	}

	return update.data.length ? update.data[0].updated_at : null;
}

// A document saved by an app with newer merge rules than this one. This app
// stops pushing rather than merge by rules it does not know; its changes
// wait on the phone until the app is updated.
export const UPDATE_APP = 'Update the app to keep syncing';

function checkRules(doc) {
	if (doc && Number(doc.merge_version) > MERGE_VERSION) {
		const err = new Error(UPDATE_APP);

		err.code = 'update-app';
		throw err;
	}
}

// True when every entry the server held at the last sync is still on the
// phone, so the phone's document can stand in for the server's.
function holdsBase(doc) {
	if (!base) {
		return false;
	}

	const have = stamps(doc);

	for (const key of base.keys()) {
		if (!have.has(key)) {
			return false;
		}
	}

	return true;
}

// Whether the phone's document may be merged with this account's row: it is
// theirs, or no account has claimed it yet. The same rule as flushQueue in
// js/photos/store.js, except that an unclaimed document is let through, as
// useAccount adopts it.
const belongsTo = (doc, user) => !doc.user_id || doc.user_id === user.id;

async function syncOnce() {
	const user = currentUser();

	if (!user) {
		return;
	}

	// Nothing reaches the server until the person signs in again.
	if (sessionExpired()) {
		await refreshPending();
		setPhase('signin');

		return;
	}

	if (!navigator.onLine) {
		await refreshPending();
		setPhase('offline');

		return;
	}

	await refreshPending();

	if (status.pending) {
		setPhase('saving');
	}

	const client = await getClient();
	const table = () => client.from('documents');

	if (claimedFor !== user.id) {
		try {
			await claim(client, user);
		}
		catch (err) {
			claimError = err;
		}
	}

	for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
		const local = structuredClone(await loadDocument());

		// The phone's document still belongs to another account: begin() has
		// not swapped it yet, or useAccount() failed. Merging would pour that
		// account's collection into this one's row and this one's into theirs.
		// A failed begin() is retried below. A document no
		// account has claimed (user_id null, never signed in) is merged as
		// before: useAccount adopts it for this account anyway.
		if (!belongsTo(local, user)) {
			// begin() failed earlier (started was reset): this trigger runs
			// it again. While a begin() is still under way, it syncs itself.
			if (started !== user.id) {
				handleUser(user);
			}

			return;
		}

		lastCheck = Date.now();

		const head = await table().select('updated_at, base_stamp:doc->>base_stamp').eq('user_id', user.id).maybeSingle();

		if (head.error) {
			throw head.error;
		}

		// remote: what the server holds, whole or the part a delta carries.
		// server: the stamps of the server's whole document at `stamp`.
		// Without a fresh read, the server still holds what the last sync
		// left there, whose stamps are `base`.
		let remote = null;
		let server = base;
		let stamp = head.data ? head.data.updated_at : null;

		if (stamp && !(stamp === known && holdsBase(local))) {
			const delta = head.data.base_stamp === known && holdsBase(local) ? await readDelta(table, user.id, stamp) : null;

			if (delta) {
				remote = deltaDocument(delta);
				server = applyDeltaStamps(base, delta);
			}
			else {
				const full = await table().select('doc, updated_at').eq('user_id', user.id).maybeSingle();

				if (full.error) {
					throw full.error;
				}

				if (full.data) {
					remote = withoutDelta(full.data.doc);
					server = stamps(remote);
					stamp = full.data.updated_at;
				}
				else {
					stamp = null;
				}
			}
		}

		// A newer app saved this document: stop before merging or pushing.
		checkRules(remote);
		checkRules(local);

		// Always a merge, even with nothing new from the server: the merge
		// also repairs the document (js/merge.js folds duplicate copies, and
		// js/moves.js planStrandedOuts brings back a copy two phones each
		// undid a move of, and planDefaultListLanguages takes the old
		// Portuguese default off a checklist), and a repaired document
		// differs from what the server holds, so it is pushed.
		const merged = planDefaultListLanguages(planStrandedOuts(withoutDelta(mergeDocuments(local, remote || {}))).doc).doc;
		const changed = countChanged(merged, server) > 0;

		if (!stamp) {
			// No row yet: the first sync uploads the whole document.
			const sentAt = Date.now();
			const insert = await table().insert({doc: outgoing(merged, null), user_id: user.id}).select('updated_at').single();
			const receivedAt = Date.now();

			if (insert.error) {
				// 23505: another device made the row first. Read it and merge.
				if (insert.error.code === '23505') {
					known = null;
					continue;
				}

				throw insert.error;
			}

			stamp = insert.data.updated_at;
			noteClock(sentAt, receivedAt, stamp);
		}
		else if (changed) {
			const doc = outgoing(merged, stamp);
			const sentAt = Date.now();
			const written = await write(client, user.id, doc, syncDelta(doc, server, stamp), stamp);
			const receivedAt = Date.now();

			if (!written) {
				// Another device wrote since the read: the row's updated_at has
				// moved past `known`, so the next round reads again (its delta
				// when that one write is all that happened) and merges.
				continue;
			}

			stamp = written;
			noteClock(sentAt, receivedAt, stamp);
			announce(user.id, stamp);
		}

		if (!currentUser() || currentUser().id !== user.id) {
			return;
		}

		await remember(user.id, merged, stamp);

		if (!(await mergeIntoLocal(merged, {owner: user.id}).then(() => true, (err) => {
			if (err && err.name === 'OwnerMismatch') {
				return false;
			}

			throw err;
		}))) {
			return;
		}

		await refreshPending();

		if (remote && (merged.cards || []).some((entry) => entry && !entry.deleted_at && entry.variant_id === 'generated')) {
			repairGenerated();
		}

		// After the account's settings came down, so a phone sees another
		// phone's record of the one-time backfill before it looks.
		backfillConditions();

		if (status.pending) {
			setPhase('saving');
			schedulePush();
		}
		else {
			setPhase('synced');
		}

		return;
	}

	throw new Error('Another device kept saving at the same moment. Your changes are kept on this phone and are saved on the next try.');
}

// True when the server held this version of the entry at the last sync
// ("cards", id, updated_at), so every phone can get it from there. The
// photo and cover queues use it to delete a bucket file only once the
// version that removed it is on the server (js/photos/model.js
// bucketDeleteState). False while signed out or before the first sync.
export function serverHolds(list, id, at) {
	return Boolean(base) && base.get(`${list}|${id}`) === String(at);
}

// Runs one sync at a time; a request during a sync runs another after it.
export function syncNow() {
	clearTimeout(pushTimer);
	pushTimer = null;

	if (running) {
		again = true;

		return running;
	}

	running = (async () => {
		try {
			do {
				again = false;
				clearTimeout(retryTimer);

				try {
					await syncOnce();
				}
				catch (err) {
					await refreshPending();
					setPhase(navigator.onLine ? 'error' : 'offline', err);
					retryTimer = setTimeout(() => syncNow(), RETRY_DELAY_MS);
				}
			} while (again && currentUser());
		}
		finally {
			running = null;
			schedulePoll();
		}
	})();

	return running;
}

function schedulePush() {
	clearTimeout(pushTimer);
	pushTimer = setTimeout(() => syncNow(), PUSH_DELAY_MS);
}

// The steps that run once per sign-in on this phone: tie the document to the
// account, make sure the family group and the profile row exist, then sync.
async function begin(user) {
	status.signedIn = true;
	setPhase(navigator.onLine ? 'saving' : 'offline');

	await useAccount(user.id);

	const saved = await readMeta(metaKey(user.id));

	base = saved ? new Map(saved.base) : null;
	known = saved ? saved.updated_at : null;
	await refreshPending();
	emit();

	await syncNow();
}

// Once per sign-in: the first person ever becomes the family owner, and
// everyone gets a profile row. Both are no-ops after the first time. A
// failure is retried on the next sync; the sync itself goes on.
async function claim(client, user) {
	const owner = await client.rpc('claim_owner', {group_name: GROUP_NAME});

	if (owner.error) {
		throw owner.error;
	}

	const profile = await client.from('profiles').upsert({display_name: null, user_id: user.id}, {ignoreDuplicates: true, onConflict: 'user_id'});

	if (profile.error) {
		throw profile.error;
	}

	claimedFor = user.id;
	claimError = null;
	overviewPromise = null;
}

// Why the family group or profile could not be set up, for Profile.
export const setupError = () => claimError;

function handleUser(user) {
	clearTimeout(pushTimer);
	clearTimeout(retryTimer);

	if (!user) {
		started = null;
		claimedFor = null;
		base = null;
		known = null;
		status.signedIn = false;
		status.pending = 0;
		setPhase('off');
		refreshLive();

		return;
	}

	if (started !== user.id) {
		started = user.id;
		begin(user).catch((err) => {
			// useAccount (or a later step) failed: forget the start, so the next
			// onUser, sync trigger, or Sync now runs begin() again instead of
			// syncing a document that may still be another account's. One retry
			// per trigger, never a loop.
			if (started === user.id) {
				started = null;
			}

			setPhase('error', err);
		});
	}

	refreshLive();
}

// Entries waiting on this phone for the server, for the sign-out warning.
export async function pendingChanges() {
	await refreshPending();

	return status.pending;
}

// The session ended, or came back (js/auth.js onSession). Ended: the
// waiting changes stay on the phone and the status asks for a new sign-in.
// Back for the same person (onUser stays quiet for that): sync at once, so
// what waited merges with the server. For a new person, begin() runs from
// onUser instead; the sync waits until the phone's document is theirs.
let renewedAt = 0;

function watchSession() {
	onSession(async ({expired, renewed}) => {
		const user = currentUser();

		if (!user || started !== user.id) {
			return;
		}

		if (expired) {
			clearTimeout(pushTimer);
			clearTimeout(retryTimer);
			await refreshPending();
			setPhase('signin');

			return;
		}

		// A stale token refreshed after a refusal: try again now, but not in
		// a loop if the server keeps refusing a fresh one.
		if (renewed && (status.phase !== 'error' || Date.now() - renewedAt < 60000)) {
			return;
		}

		renewedAt = renewed ? Date.now() : renewedAt;

		const doc = await loadDocument().catch(() => null);

		if (doc && doc.user_id === user.id && currentUser() === user) {
			syncNow();
		}
	});
}

// The repairs the merge makes on sync, made once on the phone's own copy at
// start too, so a phone that is never signed in gets them: today the old
// Portuguese default on a checklist (js/merge.js planDefaultListLanguages).
// Signed in, the change is pushed as any local edit is.
async function repairLocal() {
	const {count, doc} = planDefaultListLanguages(await loadDocument());

	if (count) {
		await mergeIntoLocal({goals: doc.goals});
	}
}

// Copies saved with TCGdex's "generated" placeholder as their variant_id
// get the raw finish it stood for (js/generated-repair.js), through
// updateCards, so a signed-in phone pushes the edit as any other. Run at
// start and after a sync brings copies down; one run at a time.
let generatedRun = null;

function repairGenerated() {
	if (generatedRun) {
		return generatedRun;
	}

	generatedRun = (async () => {
		const [{repairGeneratedFinishes}, {cardRecord}] = await Promise.all([import('./generated-repair.js'), import('./wishlist.js')]);

		await repairGeneratedFinishes({
			load: loadDocument,
			read: async (entry) => {
				const found = await cardRecord(entry.card_id, entry.language || null, entry.catalog || undefined);

				return found && found.card ? found.card.variants_detailed || null : null;
			},
			update: updateCards,
		});
	})().catch(() => {
		// Tried again at the next start or sync.
	}).finally(() => {
		generatedRun = null;
	});

	return generatedRun;
}

// Near Mint for the copies with no condition from Scarlet & Violet on
// (js/condition-backfill.js, Eric, 2026-12-04), once per account. Run only
// after a sync, never at start, because completion lives in the synced
// settings and a phone that has not synced yet cannot know another one ran
// it. One run at a time.
let backfillRun = null;

function backfillConditions() {
	if (backfillRun) {
		return backfillRun;
	}

	backfillRun = (async () => {
		// The person this run is for: it gives up, writing nothing, once
		// they sign out or someone else signs in (sign-out never waits for
		// it).
		const owner = currentUser();

		if (!owner) {
			return;
		}

		const stillOwner = () => {
			const user = currentUser();

			return Boolean(user) && user.id === owner.id && started === owner.id;
		};
		const [{runConditionBackfill, BACKFILL_LOG_KEY}, {accountSettings, saveSettings}, {setList}, {catalogLanguage}, {toast}] = await Promise.all([
			import('./condition-backfill.js'),
			import('./settings.js'),
			import('./catalog.js'),
			import('./languages.js'),
			import('./shell.js'),
		]);

		await runConditionBackfill({
			keep: (ids) => {
				try {
					const before = JSON.parse(localStorage.getItem(BACKFILL_LOG_KEY) || 'null');

					localStorage.setItem(BACKFILL_LOG_KEY, JSON.stringify({at: new Date().toISOString(), ids: [...((before && before.ids) || []), ...ids]}));
				}
				catch {
					// Storage off: the ids are not kept; the copies still changed.
				}
			},
			load: loadDocument,
			notify: (text) => toast(text, {key: 'condition-backfill', timeout: 8000}),
			readSeries: async (catalog) => (await setList(catalogLanguage(catalog))).data,
			saveSettings,
			settings: await accountSettings(),
			stillOwner,
			update: updateCards,
		});
	})().catch(() => {
		// Tried again after the next sync.
	}).finally(() => {
		backfillRun = null;
	});

	return backfillRun;
}

// The first run of the "New in <binder>" dialog (js/binder-add.js) marks
// every automatic binder seen up to now, once per phone, so a person who
// updates is not shown every copy they already own. Later binders get
// seen_at when they are made, or on their first opening.
const SEEN_SEEDED = 'binder-seen-seeded';

async function seedBindersSeen() {
	if (await readMeta(SEEN_SEEDED)) {
		return;
	}

	const {markBindersSeen} = await import('./binders.js');

	await markBindersSeen(null);
	await writeMeta(SEEN_SEEDED, new Date().toISOString());
}

export function startSync() {
	onUser(handleUser);
	watchSession();
	repairLocal().catch(() => {
		// Tried again at the next start, and on every sync.
	});
	repairGenerated();
	seedBindersSeen().catch(() => {
		// Tried again at the next start; a binder opened before then is
		// marked seen on opening instead (js/binders-view.js).
	});

	onChange((doc, {source}) => {
		if (source !== 'local' || !currentUser()) {
			return;
		}

		status.pending = countChanged(doc, base);

		if (navigator.onLine) {
			setPhase('saving');
			schedulePush();
		}
		else {
			setPhase('offline');
		}
	});

	window.addEventListener('online', () => {
		if (currentUser()) {
			syncNow();
		}

		refreshLive();
	});
	window.addEventListener('offline', () => {
		if (currentUser()) {
			setPhase('offline');
		}

		refreshLive();
	});
	document.addEventListener('visibilitychange', () => {
		refreshLive();
		wake();
	});
	window.addEventListener('focus', () => wake());

	if (currentUser()) {
		handleUser(currentUser());
	}
}

// ------------------------------------------------------------ live

let pollTimer = null;
let channel = null;
let channelUser = null;
let channelToken = null;
let channelReady = false;

const inFront = () => document.visibilityState === 'visible';

// The broadcast channel's name and its one event. Each device announces
// only the row's new updated_at, never data: the channel is public to
// anyone who knows the account's id, so a device treats what it hears as a
// hint and reads the row's updated_at from the server before anything else
// (checkRemote). Supabase does not send a device its own broadcasts.
const liveTopic = (userId) => `document-saves:${userId}`;
const SAVED = 'saved';

// A stamp as PostgREST prints one; anything else heard is ignored.
const STAMP_SHAPE = /^\d{4}-\d\d-\d\dT[\d:.]+(Z|[+-]\d\d:\d\d)$/;

// After a write: tell the account's other open devices. Best effort; a
// device that misses it finds the change by the poll or on focus.
function announce(userId, stamp) {
	if (!channel || channelUser !== userId || !channelReady) {
		return;
	}

	channel.send({event: SAVED, payload: {updated_at: stamp}, type: 'broadcast'}).catch(() => {});
}

// What one stamp means: the same as the last one this device saw is nothing
// new, or this device's own write coming back. Anything else starts a sync,
// which reads again and downloads the row only when it really changed. A
// stamp of undefined reads updated_at first. Waits for a running sync, which
// is what moves `known` to this device's own write.
async function checkRemote(stamp) {
	const user = currentUser();

	if (!user || !navigator.onLine) {
		return;
	}

	if (running) {
		await running;
	}

	if (stamp === undefined) {
		const client = await getClient();

		lastCheck = Date.now();

		const head = await client.from('documents').select('updated_at').eq('user_id', user.id).maybeSingle();

		// A failed check waits for the next one; it is not worth an error.
		if (head.error) {
			return;
		}

		stamp = head.data ? head.data.updated_at : null;
	}

	if (!currentUser() || currentUser().id !== user.id || stamp === known) {
		return;
	}

	await syncNow();
}

function schedulePoll() {
	clearTimeout(pollTimer);
	pollTimer = null;

	if (currentUser() && inFront()) {
		pollTimer = setTimeout(poll, Math.max(POLL_MS, MIN_POLL_MS));
	}
}

async function poll() {
	pollTimer = null;

	if (!currentUser() || !inFront()) {
		return;
	}

	if (Date.now() - lastCheck >= MIN_POLL_MS) {
		await checkRemote().catch(() => {});
	}

	if (!pollTimer && !running) {
		schedulePoll();
	}
}

// The app came to the front: sync now, unless a check has just run.
function wake() {
	if (!currentUser() || !inFront() || Date.now() - lastCheck < WAKE_GAP_MS) {
		return;
	}

	syncNow();
}

function disconnectLive() {
	const old = channel;

	channel = null;
	channelUser = null;
	channelToken = null;
	channelReady = false;
	clearTimeout(hintTimer);
	hintTimer = null;

	if (old) {
		// Removing the last channel closes the WebSocket.
		getClient().then((client) => client.removeChannel(old)).catch(() => {});
	}
}

// Hints closer together than this are folded into one check at the end of
// the gap, so a burst (or anyone else on the public channel) costs at most
// one updated_at read a second.
const HINT_GAP_MS = 1000;

let lastHint = 0;
let hintTimer = null;

function hear(payload) {
	const stamp = payload && payload.updated_at;

	if (typeof stamp !== 'string' || !STAMP_SHAPE.test(stamp) || hintTimer) {
		return;
	}

	const wait = lastHint + HINT_GAP_MS - Date.now();

	if (wait > 0) {
		hintTimer = setTimeout(() => {
			hintTimer = null;
			lastHint = Date.now();
			checkRemote().catch(() => {});
		}, wait);

		return;
	}

	lastHint = Date.now();
	checkRemote(stamp).catch(() => {});
}

// One Realtime broadcast channel for the signed-in person's saves, open only
// while the app is in front and online. A channel that fails is dropped
// until the next time the app comes to the front; the poll covers the gap.
function connectLive() {
	const user = currentUser();

	if (channelUser === user.id) {
		return;
	}

	disconnectLive();
	channelUser = user.id;

	const token = {};

	channelToken = token;

	getClient().then((client) => {
		if (channelToken !== token) {
			return;
		}

		channel = client
			.channel(liveTopic(user.id), {config: {broadcast: {ack: false, self: false}}})
			.on('broadcast', {event: SAVED}, (message) => hear(message && message.payload))
			.subscribe((state) => {
				if (channelToken !== token) {
					return;
				}

				channelReady = state === 'SUBSCRIBED';

				if (state === 'CHANNEL_ERROR' || state === 'TIMED_OUT') {
					disconnectLive();
				}
			});
	}).catch(() => {
		if (channelToken === token) {
			channelUser = null;
			channelToken = null;
		}
	});
}

// Starts or stops the poll and the Realtime channel to match the moment:
// signed in and in front polls; online as well listens.
function refreshLive() {
	if (!currentUser() || !inFront()) {
		clearTimeout(pollTimer);
		pollTimer = null;
		disconnectLive();

		return;
	}

	if (!pollTimer && !running) {
		schedulePoll();
	}

	if (navigator.onLine) {
		connectLive();
	}
	else {
		disconnectLive();
	}
}

// ------------------------------------------------------------ the family

// The caller's family group and its members (supabase/setup.sql,
// group_overview). Kept for this visit so the header and My Cards do not ask
// on every render.
let overviewPromise = null;

export function familyOverview({fresh = false} = {}) {
	if (!currentUser()) {
		return Promise.resolve(null);
	}

	if (!overviewPromise || fresh) {
		overviewPromise = (async () => {
			const client = await getClient();
			const {data, error} = await client.rpc('group_overview');

			if (error) {
				throw error;
			}

			return data;
		})().catch((err) => {
			overviewPromise = null;

			throw err;
		});
	}

	return overviewPromise;
}

onUser(() => {
	overviewPromise = null;
});

export async function familyCall(name, args) {
	const client = await getClient();
	const {data, error} = await client.rpc(name, args);

	if (error) {
		throw error;
	}

	overviewPromise = null;

	return data;
}

// A family member's document, read only. Row-level security returns it only
// when they share a group with the signed-in person.
export async function memberDocument(userId) {
	const client = await getClient();
	const {data, error} = await client.from('documents').select('doc, updated_at').eq('user_id', userId).maybeSingle();

	if (error) {
		throw error;
	}

	// Photos and notes an older app left on their copies show on the card
	// (js/card-info.js), without changing what was read.
	return data ? cardInfoView(withoutDelta(data.doc)) : null;
}

// Family members' favorite Pokémon, as Map user_id -> the stored value (a
// National Dex number, or whatever the document holds). Only that one field
// comes back, never the rest of their documents: a JSON path select of
// doc->settings->favorite_pokemon, one request for every member.
export async function memberFavorites(userIds) {
	if (!userIds.length) {
		return new Map();
	}

	const client = await getClient();
	const {data, error} = await client.from('documents').select('user_id,favorite:doc->settings->favorite_pokemon').in('user_id', userIds);

	if (error) {
		throw error;
	}

	return new Map((data || []).map((row) => [row.user_id, row.favorite]));
}

// Family members' photo indexes (js/photos/model.js, "Shared family
// photos"), as Map user_id -> their index (model.js memberIndex, from
// photo_index_v2 and an older app's photo_index). Like memberFavorites, a
// JSON path select of those two lists alone, one request for every member,
// so the rest of their documents stays on the server.
export async function memberPhotoIndexes(userIds) {
	if (!userIds.length) {
		return new Map();
	}

	const client = await getClient();
	const {data, error} = await client.from('documents').select('user_id,photo_index_v2:doc->photo_index_v2,photo_index:doc->photo_index').in('user_id', userIds);

	if (error) {
		throw error;
	}

	return new Map((data || []).map((row) => [row.user_id, memberIndex(row.photo_index_v2, row.photo_index)]));
}

// Only a family member's wishlist, for the family wishlist cache
// (js/wishlist.js): PostgREST reads the one JSON path, so the rest of their
// document stays on the server (E-18). Null when they have no document yet.
export async function memberWishes(userId) {
	const client = await getClient();
	const {data, error} = await client.from('documents').select('wishlist:doc->wishlist').eq('user_id', userId).maybeSingle();

	if (error) {
		throw error;
	}

	if (!data) {
		return null;
	}

	return Array.isArray(data.wishlist) ? data.wishlist : [];
}

export async function updateDisplayName(name) {
	const user = currentUser();
	const client = await getClient();
	const {error} = await client.from('profiles').upsert({display_name: name || null, user_id: user.id}, {onConflict: 'user_id'});

	if (error) {
		throw error;
	}

	overviewPromise = null;
}

export async function displayName() {
	const user = currentUser();

	if (!user) {
		return null;
	}

	const client = await getClient();
	const {data, error} = await client.from('profiles').select('display_name').eq('user_id', user.id).maybeSingle();

	if (error) {
		throw error;
	}

	return data ? data.display_name : null;
}
