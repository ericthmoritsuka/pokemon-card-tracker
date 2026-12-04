// One-time backfill of Near Mint by border colour (Eric, 2026-12-04): most
// of his cards are Near Mint, and the silver-bordered ones, Scarlet & Violet
// on, are the ones he has bought new. A copy with no condition whose card is
// from that era gets 'Near Mint'; every older (yellow-bordered) card is left
// as it is, and so is any copy that already has a condition. The language
// is never touched.
//
// The era is read from the series the catalog's own set list puts each set
// in (js/catalog.js setList, TCGdex's /series), never guessed from a set ID:
//   - a series named in SV_SERIES: international 'sv' (Scarlet & Violet,
//     promos and sub-sets included) and 'me' (Mega Evolution); the Asian
//     catalogs' 'SV' and 'M';
//   - or any other series released on or after SV_START (Scarlet & Violet's
//     first release, Japan's SV1S and SV1V on 2023-01-20), so a series newer
//     than Mega Evolution counts with no change here. TCG Pocket ('tcgp')
//     never does: it is digital, and setList already leaves it out.
// A hand-made card (catalog 'custom') has no series and is left alone.
//
// It runs once per account, not per phone: completion is kept in the
// document's settings (settings.condition_backfill: {at, count}), which
// sync to every phone (js/settings.js), and js/sync.js runs it only after a
// sync has brought the account's settings down, so a second phone sees the
// first one's record before it looks. Once recorded it never runs again, so
// a copy set back to Not set on purpose afterwards stays that way. Until
// every catalog it needs has its set list (offline, say), it changes
// nothing and records nothing, and tries again after the next sync.
//
// The changed copy ids are kept on this phone (BACKFILL_LOG_KEY) so the
// change can be undone by hand if need be. The patches go through
// updateCards, stamped per field (js/merge.js), so they sync like any edit.
//
// planConditionBackfill and eraSets are pure, so node can test them
// (tests/condition-backfill.test.mjs).

import {DEFAULT_CONDITION} from './copy-defaults.js';

export const SETTINGS_KEY = 'condition_backfill';
export const BACKFILL_LOG_KEY = 'card-tracker:condition-backfill';

export const SV_SERIES = new Set(['sv', 'me', 'SV', 'M']);
export const SV_START = '2023-01-20';

const NEVER = new Set(['tcgp']);

const live = (entry) => Boolean(entry) && !entry.deleted_at;

export const isSvEraSeries = (serie) => Boolean(serie) && !NEVER.has(serie.id)
	&& (SV_SERIES.has(serie.id) || (typeof serie.releaseDate === 'string' && serie.releaseDate.slice(0, 10) >= SV_START));

// {all, era}: every set ID the catalog's series list holds, and those of
// the Scarlet & Violet era on.
export function eraSets(series) {
	const all = new Set();
	const era = new Set();

	for (const serie of series || []) {
		for (const set of (serie && serie.sets) || []) {
			all.add(set.id);

			if (isSvEraSeries(serie)) {
				era.add(set.id);
			}
		}
	}

	return {all, era};
}

// The set a card ID belongs to: the longest known set ID it starts with
// ("SV-P-001" is in SV-P, "sv03.5-039" in sv03.5), or null.
export function setOfCard(cardId, all) {
	const id = String(cardId || '');
	let best = null;

	for (const setId of all) {
		if (id.startsWith(`${setId}-`) && (!best || setId.length > best.length)) {
			best = setId;
		}
	}

	return best;
}

// The live copies the backfill looks at: no condition, on a catalog card.
export const unsetCopies = (cards) => (cards || []).filter((entry) => live(entry) && !entry.condition && (entry.catalog || 'international') !== 'custom');

// {patches: [{id, patch: {condition}}], missing: [catalog]}. setsOf(catalog)
// is eraSets' answer for that catalog, or null when its set list could not
// be read; a catalog in missing makes the whole run wait.
export function planConditionBackfill(cards, setsOf) {
	const patches = [];
	const missing = new Set();

	for (const entry of unsetCopies(cards)) {
		const catalog = entry.catalog || 'international';
		const sets = setsOf(catalog);

		if (!sets) {
			missing.add(catalog);
			continue;
		}

		const setId = setOfCard(entry.card_id, sets.all);

		if (setId && sets.era.has(setId)) {
			patches.push({id: entry.id, patch: {condition: DEFAULT_CONDITION}});
		}
	}

	return {missing: [...missing], patches};
}

export const backfillToast = (n) => `${n} ${n === 1 ? 'card' : 'cards'} from Scarlet & Violet on set to Near Mint.`;

// Runs the backfill once for the account. settings is the account's
// settings (null signed out: nothing runs); readSeries(catalog) resolves to
// its setList series (it may throw offline); update is updateCards;
// saveSettings records completion; keep(ids) logs the changed ids on this
// phone; notify(text) shows the toast. Resolves to the number changed, or
// null when it did not run or must wait.
// stillOwner() says whether the person the run started for is still the
// one signed in on this phone's document: checked after every wait and
// before each write, so a run that began for one account never writes into
// it after sign-out, nor into the next person's.
export async function runConditionBackfill({keep = () => {}, load, notify = () => {}, now = () => new Date().toISOString(), readSeries, saveSettings, settings, stillOwner = () => true, update}) {
	if (!settings || settings[SETTINGS_KEY]) {
		return null;
	}

	const doc = await load();
	const copies = unsetCopies(doc && doc.cards);
	const found = new Map();

	// An account with no live copy at all (a new one, or the phone of
	// someone just signed in) records nothing, so the run leaves no change
	// waiting to be pushed; it looks again after the next sync. An account
	// with any copy, hand-made ones included, records even a run that
	// changed nothing, so a copy set to Not set later is never backfilled.
	if (!(doc && doc.cards || []).some(live) || !stillOwner()) {
		return null;
	}

	for (const catalog of new Set(copies.map((entry) => entry.catalog || 'international'))) {
		try {
			const sets = eraSets(await readSeries(catalog));

			// An empty list is no answer: wait rather than record a run that
			// saw no sets.
			if (!sets.all.size) {
				return null;
			}

			found.set(catalog, sets);
		}
		catch {
			return null;
		}
	}

	const {missing, patches} = planConditionBackfill(copies, (catalog) => found.get(catalog) || null);

	if (missing.length || !stillOwner()) {
		return null;
	}

	if (patches.length) {
		await update(patches);
		keep(patches.map(({id}) => id));
	}

	if (!stillOwner()) {
		return null;
	}

	const saved = await saveSettings({[SETTINGS_KEY]: {at: now(), count: patches.length}});

	if (saved === false) {
		return null;
	}

	if (patches.length) {
		notify(backfillToast(patches.length));
	}

	return patches.length;
}
