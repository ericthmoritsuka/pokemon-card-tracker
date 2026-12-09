// What each source gives the printable checklist (DESIGN.md section 11,
// "Printable Checklist"; plans/checklist-print-plan.md section 3), as plain
// data in and rows out: js/checklist-sources.js reads the phone and the
// catalog, this file works the rows out, and js/checklist-print.js sorts
// and lays them out. Node tests it (tests/checklist-print.test.mjs).
//
// Owned and missing follow each source's own rules, so the printed list never
// disagrees with the app:
//   set         a copy in the set's language, or in any language when Sets
//               says Any language (DESIGN.md section 3)
//   binder      the pocket is filled (js/placeholder-print.js)
//   Pokémon list  a card of it in the list's languages (listByDex)
//   goal        as the goal counts: a set or artist goal's card with a copy
//               (every finish on a master set), a Pokémon goal's Pokémon with
//               a copy in its languages or with none recorded
//   wishlist    Got it
//   collection  always owned: a collection holds copies
//
// factsOf(catalog, cardId) answers the card's facts the sources cannot give
// themselves ({name, number, setId, setName, setCode, releaseDate, rarity,
// type, dexIds}); a field it leaves out stays empty.

import {parseKey, picksOf} from './binder-rules.js';
import {handPocketStatus, listPocketStatus, printablePockets} from './placeholder-print.js';
import {isGenerated, isPokemonWant, slotsOf, placements} from './binders.js';
import {checklistDex, listByDex, nameOf} from './checklists.js';
import {isLive} from './collection.js';
import {formName} from './forms.js';
import {listLanguages, namesLanguages} from './checklists.js';
import {cardRow, pokemonRow} from './checklist-print.js';

const noFacts = () => ({});

const withFacts = (base, facts) => cardRow({...base, ...Object.fromEntries(Object.entries(facts || {}).filter(([, value]) => value !== undefined && value !== null && value !== ''))});

// ----------------------------------------------------------------- a set

// A set's cards as the set page lists them. set: the set record ({id, name,
// releaseDate, cards: [{id, localId, name}]}); counted(cardId): whether the
// card counts as owned there; rarities: {cardId: rarity}; setCode, typeOf,
// and nameOf (a card's shown name) as given.
export function setRows({catalog = 'international', counted, nameOf: shownName = (card) => card.name, rarities = {}, set, setCode = '', typeOf = () => ''}) {
	return ((set && set.cards) || []).map((card) => cardRow({
		cardId: card.id,
		catalog,
		name: shownName(card),
		number: card.localId,
		owned: counted(card.id),
		rarity: rarities[card.id] || '',
		releaseDate: set.releaseDate || '',
		setCode,
		setId: set.id,
		setName: set.name,
		type: typeOf(card.id),
	}));
}

// ------------------------------------------------------------ a binder

// Every pocket of a binder with something to print, as
// {kind: 'card', catalog, cardId, filled, name?} (a pocket that names a
// specific card: a copy placed in it, or a placeholder for a card) or
// {kind: 'pokemon', dex, form?, filled, name?} (a pocket that names only a
// Pokémon: a Pokémon placeholder, or a pocket of a binder from a list). The
// two kinds are told apart as the placeholder print tells them apart
// (js/binders-view.js printCard): isPokemonWant for a hand-made binder, the
// pocket's key for a binder from a list. The status, and which pockets there
// are, come from js/placeholder-print.js printablePockets and its two
// status rules; "filled" is its 'filled'. doc: the document ({binders,
// binder_picks, cards}).
export function binderPockets(binder, doc) {
	const byId = new Map((doc.cards || []).map((entry) => [entry.id, entry]));
	const live = (id) => {
		const entry = id ? byId.get(id) : null;

		return entry && isLive(entry) ? entry : null;
	};

	if (isGenerated(binder)) {
		const keys = binder.snapshot && Array.isArray(binder.snapshot.keys) ? binder.snapshot.keys : [];
		const shown = (binder.snapshot && binder.snapshot.shown) || {};
		const picks = picksOf(doc.binder_picks, binder.id);
		const per = binder.rows * binder.cols;
		// The pocket's copy: the hand pick, else the default the last
		// refresh chose, while that copy is still owned.
		const held = (key) => Boolean(live(picks.get(key)) || live(shown[key]));
		const statusAt = (page, position) => {
			const key = keys[((page - 1) * per) + (position - 1)];

			return listPocketStatus(key, key ? held(key) : null);
		};

		return printablePockets(binder, statusAt).map((pocket) => {
			const parsed = parseKey(keys[((pocket.page - 1) * per) + (pocket.position - 1)]);

			if (!parsed) {
				return null;
			}

			const filled = pocket.status === 'filled';

			return parsed.kind === 'pokemon'
				? {dex: parsed.dex, filled, form: parsed.form || null, kind: 'pokemon'}
				: {cardId: parsed.cardId, catalog: parsed.catalog, filled, kind: 'card'};
		}).filter(Boolean);
	}

	const placed = placements([binder]);
	const slots = new Map(slotsOf(binder, placed).map((slot) => [`${slot.page}|${slot.position}`, slot]));
	const slotAt = (page, position) => slots.get(`${page}|${position}`);
	const statusAt = (page, position) => handPocketStatus(slotAt(page, position), (id) => Boolean(live(id)));

	return printablePockets(binder, statusAt).map((pocket) => {
		const slot = slotAt(pocket.page, pocket.position);
		const filled = pocket.status === 'filled';

		if (slot.entry_id) {
			// A copy placed here, or Gone: its copy was deleted or traded, so
			// the pocket is empty, and the deleted entry still says which
			// card it was.
			const entry = byId.get(slot.entry_id);

			return entry ? {cardId: entry.card_id, catalog: entry.catalog || 'international', filled, kind: 'card'} : null;
		}

		return isPokemonWant(slot.want)
			? {dex: slot.want.dex, filled, kind: 'pokemon', name: slot.want.name}
			: {cardId: slot.want.card_id, catalog: slot.want.catalog || 'international', filled, kind: 'card', name: slot.want.name};
	}).filter(Boolean);
}

// The rows of a binder's pockets. names: the species names ({n: name});
// factsOf as above.
export function binderRows(pockets, {factsOf = noFacts, names = {}} = {}) {
	return pockets.map((pocket) => {
		if (pocket.kind === 'pokemon') {
			const base = nameOf(names, pocket.dex);

			return pokemonRow({dex: pocket.dex, form: pocket.form, name: pocket.form ? formName(base, pocket.form) : base, owned: pocket.filled});
		}

		return withFacts({cardId: pocket.cardId, catalog: pocket.catalog, name: pocket.name, owned: pocket.filled}, factsOf(pocket.catalog, pocket.cardId));
	});
}

// -------------------------------------------------------------- a list

const ownedKeys = (entries) => new Set((entries || []).map((entry) => `${entry.catalog || 'international'}|${entry.card_id}`));

// A Pokémon list's rows, one per Pokémon (a region, every Pokémon, or a
// custom list). byDex: resolveOwned's, every copy; the list's own languages
// decide which copies count (listByDex).
export function listRows(goal, {byDex = null, names = {}, typeOf = () => ''} = {}) {
	const counted = listByDex(goal, byDex) || new Map();

	return checklistDex(goal).map((n) => pokemonRow({
		dex: n,
		name: nameOf(names, n),
		owned: counted.has(n),
		ownedCards: ownedKeys(counted.get(n)),
		type: typeOf(n),
	}));
}

// A Pokémon goal's row: its Pokémon, owned with a copy in one of the goal's
// languages, or with none recorded (as the Pokémon screen counts it,
// js/goals.js goalCopies), or any copy on a goal that names none.
export function pokemonGoalRows(goal, n, {byDex = null, names = {}, typeOf = () => ''} = {}) {
	const languages = namesLanguages(goal) ? new Set([...listLanguages(goal), null]) : null;
	const copies = ((byDex && byDex.get(n)) || []).filter((entry) => !languages || languages.has(entry.language || null));

	return [pokemonRow({dex: n, name: nameOf(names, n), owned: copies.length > 0, ownedCards: ownedKeys(copies), type: typeOf(n)})];
}

// A set or artist goal's cards at its level. states: js/goals.js
// goalStates; a card counts when none of its finishes is missing, or, when
// the finishes are not known, when a copy is owned.
export function goalCardRows(states, {factsOf = noFacts} = {}) {
	return states.map((state) => {
		const {card} = state;

		return withFacts({
			cardId: card.cardId,
			catalog: card.catalog,
			name: card.name,
			number: card.localId,
			owned: state.unknown ? state.copies.length > 0 : state.missing === 0,
			rarity: card.rarity,
			releaseDate: card.releaseDate,
			setId: card.setId,
			setName: card.setName,
		}, factsOf(card.catalog, card.cardId));
	});
}

// ------------------------------------------------- wishlist, collection

// The wishlist's items as card rows: Got it is owned, wanted is missing.
export function wishRows(items, {factsOf = noFacts} = {}) {
	return items.filter((item) => item && isLive(item)).map((item) => withFacts({
		cardId: item.card_id,
		catalog: item.catalog || 'international',
		owned: Boolean(item.got_at),
	}, factsOf(item.catalog || 'international', item.card_id)));
}

// A collection's copies as card rows, each card once, always owned.
export function collectionRows(entries, {factsOf = noFacts} = {}) {
	const seen = new Set();
	const rows = [];

	for (const entry of entries) {
		const catalog = entry.catalog || 'international';
		const key = `${catalog}|${entry.card_id}`;

		if (!seen.has(key)) {
			seen.add(key);
			rows.push(withFacts({cardId: entry.card_id, catalog, owned: true}, factsOf(catalog, entry.card_id)));
		}
	}

	return rows;
}
