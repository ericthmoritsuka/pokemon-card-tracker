// Save as a list, the part with no page (DESIGN.md section 11, "Print a
// Checklist"; plans/checklist-print-plan.md section 5, decided by Eric,
// 2026-12-09): what the Checklist screen's rows would make in the tracker.
// js/checklist-print-view.js shows the sheet and makes the writes; Node tests
// this file (tests/checklist-save.test.mjs).
//
// The rows are the ones shown (Show and the sources decide them; Sort and the
// card expansion do not, because the underlying rows are saved, not the
// expanded cards). They make up to three things:
//   list        the Pokémon rows, as one new custom Pokémon list
//   wishlist    the missing card rows, as wishlist items, skipping the cards
//               already on the wishlist (wanted or Got it)
//   collection  the owned card rows, as one new hand-picked collection of
//               their copies
//
// Pure: no DOM, no storage, no request.

import {showRows} from './checklist-print.js';
import {CATALOGS} from './languages.js';

// The longest name the Collections screen takes (js/collections.js
// NAME_MAX). The Lists screen sets no limit of its own, so a list takes the
// same one, and the two names a save makes read alike.
export const NAME_MAX = 60;

const WISHLIST_CATALOGS = new Set(CATALOGS);

const live = (item) => Boolean(item) && !item.deleted_at;

const catalogOf = (item) => item.catalog || 'international';

const cardKeyOf = (catalog, cardId) => `${catalog || 'international'}|${cardId}`;

// A name as the sheet's input holds it: one line, trimmed, within NAME_MAX.
export const cleanName = (name) => String(name || '').replace(/\s+/g, ' ').trim().slice(0, NAME_MAX);

// The default names: the list takes the sources joined ("Johto + Unova"),
// the collection the same with ": owned", as the sheet's title reads.
export function defaultNames(names) {
	const base = cleanName((names || []).join(' + ')) || 'Checklist';

	return {collection: cleanName(`${base}: owned`), list: base};
}

// What the shown rows would save.
//   rows       every row of the picked sources (after mergeRows and applyWishes)
//   show       the choice of Show
//   names      the sources' names, in the order picked
//   entries    the person's card entries (live or not; the dead are skipped)
//   wishlist   the person's wishlist entries (live or not)
//
// Returns {list, wishlist, collection, nothing}. Each part is null when the
// rows give it nothing to save:
//   list        {dex: [numbers, deduped, Pokédex order], count, name}
//   wishlist    {add: [{cardId, catalog}], already, skipped}: add is the
//               missing card rows that can be wished for and are not on the
//               wishlist yet, already the ones that are (wanted or Got it)
//               and so are not added, skipped the hand-made cards, which the
//               wishlist cannot hold
//   collection  {cards, copies, entryIds: [ids], name}: cards is how many
//               owned card rows have a copy, copies the copies they hold
//   nothing     the reason, in words, when no part has anything to save
export function planSave({entries = [], names = [], rows, show, wishlist = []}) {
	const shown = showRows(rows || [], show);
	const title = defaultNames(names);

	// Pokémon rows: one number each, a form (a binder pocket's Galarian
	// Meowth) counting as its Pokémon, in Pokédex order.
	const dex = [...new Set(shown.filter((row) => row.kind === 'pokemon').map((row) => row.dex))].sort((a, b) => a - b);

	// Missing card rows: not on the wishlist yet, unless a live item names
	// the card already. A Got it item counts as there, so a card is never
	// made wanted again from here. A wished card attached to a Pokémon row
	// is not a card row of its own (applyWishes), so it never gets here.
	const onWishlist = new Set((wishlist || []).filter(live).map((item) => cardKeyOf(catalogOf(item), item.card_id)));
	const missing = shown.filter((row) => row.kind === 'card' && !row.owned);
	const wishable = missing.filter((row) => WISHLIST_CATALOGS.has(row.catalog));
	const add = wishable.filter((row) => !onWishlist.has(row.key)).map((row) => ({cardId: row.cardId, catalog: row.catalog}));

	// Owned card rows: every live copy of the card in the row's catalog,
	// whatever its language or finish, because a row says the card is owned
	// and not which copy. A row with no copy on this phone (a Got it item
	// whose copy was sold) gives nothing.
	const copiesOf = new Map();

	for (const entry of entries || []) {
		if (live(entry)) {
			const key = cardKeyOf(catalogOf(entry), entry.card_id);

			if (!copiesOf.has(key)) {
				copiesOf.set(key, []);
			}

			copiesOf.get(key).push(entry.id);
		}
	}

	const ownedRows = shown.filter((row) => row.kind === 'card' && row.owned && copiesOf.has(row.key));
	const entryIds = [...new Set(ownedRows.flatMap((row) => copiesOf.get(row.key)))];

	const plan = {
		collection: ownedRows.length ? {cards: ownedRows.length, copies: entryIds.length, entryIds, name: title.collection} : null,
		list: dex.length ? {count: dex.length, dex, name: title.list} : null,
		nothing: '',
		wishlist: add.length ? {add, already: wishable.length - add.length, skipped: missing.length - wishable.length} : null,
	};

	// A part with nothing to save is not shown, so say why none is, in the
	// words the button's reason takes.
	if (!plan.list && !plan.collection && !plan.wishlist) {
		plan.nothing = !shown.length
			? 'There is nothing in the list to save.'
			: wishable.length
				? 'Every missing card is on the wishlist already.'
				: missing.length
					? 'The wishlist cannot hold hand-made cards.'
					: 'No copy of the owned cards is on this phone to save.';
	}

	return plan;
}

const plural = (n, one, many) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;

// The sentence each part shows beside its checkbox.
export const listLine = (list) => `A Pokémon list of ${list.count.toLocaleString('en-US')}`;

export function wishlistLine(wishlist) {
	const base = `${plural(wishlist.add.length, 'card', 'cards')} to your wishlist`;
	const notes = [];

	if (wishlist.already) {
		notes.push(`${wishlist.already.toLocaleString('en-US')} already there`);
	}

	if (wishlist.skipped) {
		notes.push(`${plural(wishlist.skipped, 'hand-made card', 'hand-made cards')} left out`);
	}

	return notes.length ? `${base} (${notes.join(', ')})` : base;
}

export function collectionLine(collection) {
	const base = `A collection of ${plural(collection.cards, 'card', 'cards')}`;

	return collection.copies === collection.cards ? base : `${base} (${plural(collection.copies, 'copy', 'copies')})`;
}

// What a save made, in the toast's words, as the parts of one sentence:
// "Made the list Johto, 34 wishlist items, and the collection Johto: owned."
// made: {list: {id, name}, wishlist: [items], collection: {id, name}}, each
// absent when it was not made. Each part is {text, route}: the route is where
// the toast links it (the new list, the wishlist, the new collection).
export function madeParts(made) {
	const parts = [];

	if (made.list) {
		parts.push({route: `lists/${encodeURIComponent(made.list.id)}`, text: `the list ${made.list.name}`});
	}

	if (made.wishlist && made.wishlist.length) {
		parts.push({route: 'wishlist', text: plural(made.wishlist.length, 'wishlist item', 'wishlist items')});
	}

	if (made.collection) {
		parts.push({route: `collections/${encodeURIComponent(made.collection.id)}`, text: `the collection ${made.collection.name}`});
	}

	return parts;
}

// The sentence's pieces in order: 'Made ', a part, ', ', a part, ', and ',
// a part, '.', for the toast to link the parts. Nothing made reads as such.
export function madeSentence(made) {
	const parts = madeParts(made);

	if (!parts.length) {
		return ['Nothing was made.'];
	}

	const out = ['Made '];

	parts.forEach((part, i) => {
		if (i > 0) {
			out.push(i === parts.length - 1 ? (parts.length > 2 ? ', and ' : ' and ') : ', ');
		}

		out.push(part);
	});
	out.push('.');

	return out;
}

export const madeText = (made) => madeSentence(made).map((piece) => (typeof piece === 'string' ? piece : piece.text)).join('');
