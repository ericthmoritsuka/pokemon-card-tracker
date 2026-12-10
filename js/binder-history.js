// A binder's History (DESIGN.md section 11, "A binder's History (Eric,
// 2026-12-09)"): every card in it, newest first, grouped by the day it was
// added, with its page and pocket. Worked out from the document alone, with
// nothing new stored, and no network:
//   an automatic binder (js/binder-rules.js isGenerated) places no copy, so
//       a copy's day is its own created_at, and its pocket is where the
//       binder's stored layout puts it (js/binder-add.js binderLens,
//       pocketFor, shownIn, the machinery the "New in" list and the card
//       page use), over every live copy rather than the new ones
//   a hand-made binder keeps a slot per card, so the day is the slot's
//       placed_at and the pocket is the slot's own (js/binders.js header)
// A card that has since left the binder is not shown: nothing was kept for
// it (Eric chose History from today's data over a log, 2026-12-09). A copy
// with no day on it goes under "Date not known" at the end, never dropped.
// Pure functions, so Node tests them (tests/binder-history.test.mjs).

import {binderLens, pocketFor, pocketPlace, shownIn} from './binder-add.js';
import {inGrid, isGenerated, pocketsPerPage, slotKind} from './binders.js';

const liveCopy = (entry) => Boolean(entry) && !entry.deleted_at;
const stamp = (value) => {
	const n = Date.parse(value);

	return Number.isFinite(n) ? n : NaN;
};

// The calendar day of a time, "2026-12-09", on the phone's own clock, or in
// zone (an IANA name, for a test) when given. Null for a time that cannot be
// read.
const dayFormats = new Map();

export function dayOf(value, {zone = undefined} = {}) {
	const at = stamp(value);

	if (!Number.isFinite(at)) {
		return null;
	}

	if (!dayFormats.has(zone)) {
		dayFormats.set(zone, new Intl.DateTimeFormat('en-CA', {day: '2-digit', month: '2-digit', timeZone: zone, year: 'numeric'}));
	}

	return dayFormats.get(zone).format(new Date(at));
}

const headFormats = new Map();

// "Tuesday, 9 December 2026" for "2026-12-09". Null for a day that is not
// one. Built from the parts, since en-GB leaves the comma out.
export function dayHeading(day) {
	const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(day || ''));

	if (!match) {
		return null;
	}

	if (!headFormats.size) {
		headFormats.set('parts', new Intl.DateTimeFormat('en-GB', {day: 'numeric', month: 'long', timeZone: 'UTC', weekday: 'long', year: 'numeric'}));
	}

	// Noon UTC, so no zone moves the date.
	const parts = Object.fromEntries(headFormats.get('parts').formatToParts(new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12))).map((part) => [part.type, part.value]));

	return `${parts.weekday}, ${parts.day} ${parts.month} ${parts.year}`;
}

// The rows of a binder's History, unsorted: [{entryId, key, main, page,
// pocket, position, at}], at the ISO time or null. main: the copy is the
// pocket's main card (an automatic binder's pocket shows it, or shows
// nothing and it is the first to fit), false for another version of a card
// in a pocket that shows a different copy. A hand-made binder's rows are
// all main. laidOut false: an automatic binder with no layout yet (it is
// laid out on opening), so no row can name a pocket.
// doc: the person's document. cardOf(entry): {dexIds, form} for the copy
// from the card index, or {} (a checklist's Pokémon pockets need it).
export function historyRows(binder, doc, {cardOf = () => ({})} = {}) {
	const live = new Map(((doc && doc.cards) || []).filter(liveCopy).map((entry) => [entry.id, entry]));

	if (!binder) {
		return {laidOut: false, rows: []};
	}

	if (!isGenerated(binder)) {
		const per = pocketsPerPage(binder);
		const rows = [];

		for (const slot of binder.slots || []) {
			if (!slot || slotKind(slot) !== 'card' || !inGrid(binder, slot) || !live.has(slot.entry_id)) {
				continue;
			}

			rows.push({at: Number.isFinite(stamp(slot.placed_at)) ? slot.placed_at : null, entryId: slot.entry_id, key: null, main: true, page: slot.page, pocket: ((slot.page - 1) * per) + slot.position, position: slot.position});
		}

		return {laidOut: true, rows};
	}

	const lens = binderLens(binder, doc);

	if (!lens) {
		return {laidOut: false, rows: []};
	}

	const keys = binder.snapshot.keys;
	const shownAt = new Map();

	// Each pocket's shown copy, inverted, so a copy shown in a pocket other
	// than the first that fits it is found where it shows (as autoPlaces).
	keys.forEach((key, i) => {
		const shown = key ? shownIn(lens, key, live) : null;

		if (shown && !shownAt.has(shown)) {
			shownAt.set(shown, i);
		}
	});

	const filled = new Set(keys.filter((key) => key && shownIn(lens, key, live)));
	const rows = [];

	for (const entry of live.values()) {
		let index = shownAt.get(entry.id);
		let main = index !== undefined;

		if (!main) {
			index = pocketFor(lens, entry, cardOf(entry) || {});

			if (index < 0) {
				continue;
			}

			// A pocket that shows nothing yet takes the first copy that
			// fits it as its main card (binderAdditions); any later one is
			// another version.
			const key = keys[index];

			main = !filled.has(key);

			if (main) {
				filled.add(key);
			}
		}

		rows.push({at: Number.isFinite(stamp(entry.created_at)) ? entry.created_at : null, entryId: entry.id, key: keys[index], main, ...pocketPlace(binder, index)});
	}

	return {laidOut: true, rows};
}

// Rows grouped by the day they were added, newest day first, newest first
// within a day (a tie by pocket), and the rows with no day last, by pocket:
// [{day: '2026-12-09' | null, heading, rows}]. heading is null for "Date not
// known", which the view words.
export function groupByDay(rows, {zone = undefined} = {}) {
	const days = new Map();
	const unknown = [];

	for (const row of rows) {
		const day = dayOf(row.at, {zone});

		if (!day) {
			unknown.push(row);
		}
		else {
			days.set(day, [...(days.get(day) || []), row]);
		}
	}

	const order = (a, b) => (stamp(b.at) - stamp(a.at)) || (a.pocket - b.pocket);
	const groups = [...days.keys()].sort().reverse().map((day) => ({day, heading: dayHeading(day), rows: days.get(day).sort(order)}));

	if (unknown.length) {
		groups.push({day: null, heading: null, rows: unknown.sort((a, b) => a.pocket - b.pocket)});
	}

	return groups;
}

// The whole of it: {days, count, laidOut}.
export function binderHistory(binder, doc, {cardOf = () => ({}), zone = undefined} = {}) {
	const {laidOut, rows} = historyRows(binder, doc, {cardOf});

	return {count: rows.length, days: groupByDay(rows, {zone}), laidOut};
}

// The route to a row's pocket: the binder opened on its page, with the pocket
// marked once (js/binders-view.js MARK_PARAM). base: "binders" or
// "family/<userId>/binders".
export const historyRoute = (base, binderId, row) => `${base}/${encodeURIComponent(binderId)}/${row.page}?mark=${row.position}`;
