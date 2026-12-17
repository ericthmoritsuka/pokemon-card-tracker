// Add to binder on a binder made from a list (Eric, 2026-11-24: "add a card
// to ANY binder I have"). The card page's sheet (js/binder-hand.js) and My
// Cards' bulk Add to binder (js/bulk-select.js) both work through here, so
// the two follow one rule:
//   pick  the binder has a pocket for the card (its card's pocket, or on a
//         checklist a pocket of one of its Pokémon, for a copy in a language
//         the list counts): that copy becomes the pocket's hand pick
//   add   otherwise the card joins after the list (extra_cards, always that
//         print), filling the extra pages first, with that copy picked
// A hand-made binder keeps its own way: the copy waits in its tray or in the
// hand until it is placed.

import {baseKey, cardKey, claimIndex, dexKey, isGenerated, sourcesOf} from './binder-rules.js';
import {copyForm, sourceEntries} from './binder-sources.js';
import {copyClaims, saveListAdds} from './binders.js';
import {cardIndex} from './catalog.js';
import {pocketForm} from './forms.js';
import {isLive, loadDocument} from './collection.js';
import {memberIds} from './collections.js';
import {cleanListLanguages, namesListLanguages} from './languages.js';

const catalogOf = (entry) => entry.catalog || 'international';

// Whether a binder's lists include a checklist: its Pokémon pockets take
// any print of the Pokémon. A binder of several lists counts as a list
// binder here when any of them is one (Eric, 2026-11-24).
export const hasChecklist = (binder) => Boolean(binder) && sourcesOf(binder.rule).some((source) => source.kind === 'checklist');

// Where a copy of a card goes in a list's binder, without saving it:
// {kind: 'pick' | 'add', key, page}. card: {catalog, cardId, dexIds,
// language, form} (form: js/forms.js cardForm, or none); languages: the checklists', or null when one counts any. The
// first pocket for the card, or for one of its Pokémon, takes it; a
// card added goes after the last list.
export function listTarget(binder, card, {languages = null} = {}) {
	const snapshot = (binder && binder.snapshot) || {};
	const keys = Array.isArray(snapshot.keys) ? snapshot.keys : [];
	const per = binder.rows * binder.cols;
	const key = cardKey(card.catalog, card.cardId);
	let at = keys.indexOf(key);
	const counted = !languages || !card.language || languages.includes(card.language);

	if (at < 0 && hasChecklist(binder) && counted) {
		// A form's own pocket first (one pocket per form, js/forms.js), so
		// a female Meowstic goes beside the male one, not into it.
		const form = pocketForm(card.form);

		if (form) {
			at = keys.findIndex((one) => (card.dexIds || []).some((n) => baseKey(one) === dexKey(n, form)));
		}

		if (at < 0) {
			at = keys.findIndex((one) => (card.dexIds || []).some((n) => baseKey(one) === dexKey(n)));

			// One pocket per form and no pocket for this form yet: the pick
			// goes on the form's own key, which the next refresh creates
			// beside the Pokémon's first pocket (js/binder-sources.js
			// withFormPockets), never on the first pocket, which the copy
			// does not fit there.
			if (at >= 0 && form && binder.rule && binder.rule.forms) {
				const one = keys[at];
				const n = (card.dexIds || []).find((dex) => baseKey(one) === dexKey(dex));

				return {key: `${dexKey(n, form)}${one.slice(baseKey(one).length)}`, kind: 'pick', page: Math.floor(at / per) + 1};
			}
		}
	}

	return at >= 0
		? {key: keys[at], kind: 'pick', page: Math.floor(at / per) + 1}
		: {key, kind: 'add', page: Math.floor(keys.length / per) + 1};
}

// The languages a binder's checklists count, or null when one counts any
// (or the binder has none): every language one of them names.
export function listLanguagesOf(binder, doc) {
	if (!hasChecklist(binder)) {
		return null;
	}

	const lists = sourceEntries(binder.rule, doc).filter((one) => one.source.kind === 'checklist').map((one) => one.entry);

	if (lists.some((list) => !list || !namesListLanguages(list))) {
		return null;
	}

	return [...new Set(lists.flatMap((list) => cleanListLanguages(list.languages)))];
}

// The words the sheet shows under a list's binder before the tap. name: the
// pocket's card or Pokémon as the sheet calls it.
export function targetText(target) {
	if (target.kind === 'outside') {
		return 'This copy is not in the collection, so it does not show here.';
	}

	return target.kind === 'pick'
		? `Shows your copy in its pocket, page ${target.page}.`
		: `Adds it after the list, page ${target.page}.`;
}

// The copies a binder made only from hand-picked collections can show: its
// collections' members (js/collections.js memberIds), or null when any of
// its lists is not one (a checklist, goal, filter, or rule collection),
// which takes any copy that fits a pocket. A pick of a copy outside them
// would never show, yet hold that copy away from other binders' pockets.
export function handMembersOf(binder, doc) {
	const lists = binder ? sourceEntries(binder.rule, doc) : [];

	if (!lists.length || lists.some((one) => one.source.kind !== 'collection' || !one.entry || one.entry.kind === 'rule')) {
		return null;
	}

	return new Set(lists.flatMap((one) => memberIds(one.entry)));
}

// The target for a copy that cannot show in its pocket because it is not in
// the binder's hand-picked collections (handMembersOf): kind 'outside', and
// nothing is saved.
export const outsideTarget = (target, entryId, members) => (members && target.kind === 'pick' && !members.has(entryId) ? {...target, kind: 'outside'} : target);

// Which copy goes: one not in use in another binder's pocket first, then the
// newest. The binder's own claims do not count: a copy it already holds for
// that card (js/binders.js copyClaims) is free to show there.
export function copyToShow(copies, claims, binderId = null) {
	const free = copies.filter((entry) => !(claims.get(entry.id) || []).some((claim) => claim.binderId !== binderId));
	const newest = (list) => [...list].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))[0] || null;

	return newest(free) || newest(copies);
}

// The plan for copies going into a list's binder: one copy per card, and
// one card per pocket (the first to ask). members: handMembersOf(). Returns
// {picks, adds, targets, skipped, outside}, outside the copies not saved
// because they are not in the binder's hand-picked collections: picks and adds as js/binders.js saveListAdds takes them, the
// target of each card in order, and how many copies stay where they are.
export function planListAdds(binder, copies, {claims = new Map(), index = new Map(), languages = null, members = null} = {}) {
	const byCard = new Map();

	for (const entry of copies.filter((one) => one && isLive(one))) {
		const key = cardKey(catalogOf(entry), entry.card_id);

		byCard.set(key, [...(byCard.get(key) || []), entry]);
	}

	const picks = [];
	const adds = [];
	const targets = [];
	const outside = [];
	const taken = new Set();
	let skipped = 0;

	for (const [key, list] of byCard) {
		// A member first, in a binder of hand-picked collections.
		const usable = members ? list.filter((one) => members.has(one.id)) : list;
		const entry = copyToShow(usable.length ? usable : list, claims, binder.id);
		const record = index.get(key);
		const target = outsideTarget(listTarget(binder, {catalog: catalogOf(entry), cardId: entry.card_id, dexIds: (record && record.dex_ids) || [], form: copyForm(entry, index, (record && record.dex_ids) || null), language: entry.language}, {languages}), entry.id, members);

		skipped += list.length - 1;

		if (target.kind === 'outside') {
			outside.push(entry.id);
			targets.push({...target, entryId: entry.id});
			continue;
		}

		if (taken.has(target.key)) {
			skipped++;
			continue;
		}

		taken.add(target.key);
		targets.push({...target, entryId: entry.id});
		(target.kind === 'pick' ? picks : adds).push({entryId: entry.id, key: target.key});
	}

	return {adds, outside, picks, skipped, targets};
}

// Saves copies into a list's binder: plans with the person's document and
// card index, then one write. Resolves {adds, picks, previous, skipped,
// targets}; previous and adds undo it (js/binders.js undoListAdds).
export async function addCopiesToListBinder(binderId, copies) {
	const [doc, index] = await Promise.all([loadDocument(), cardIndex().catch(() => new Map())]);
	const binder = (doc.binders || []).find((one) => one && one.id === binderId && isLive(one));

	if (!isGenerated(binder)) {
		throw new Error('This binder is not on this phone. It may have been deleted.');
	}

	const plan = planListAdds(binder, copies, {claims: claimIndex(copyClaims(doc)), index, languages: listLanguagesOf(binder, doc), members: handMembersOf(binder, doc)});
	const saved = plan.adds.length || plan.picks.length ? await saveListAdds(binderId, {adds: plan.adds, picks: plan.picks}) : {previous: []};

	return {...plan, previous: saved.previous};
}

// ------------------------------------------- new copies in automatic binders
//
// Where new copies land in automatic binders (binders made from a list),
// worked out on the phone from each binder's stored layout, with no network
// (Eric, 2026-12-05). An automatic binder places no copy (DESIGN.md,
// Binders, "A view, not a place"), so the card page, the add toast, and the
// scanner never said a copy was in one; these say it:
//   binderAdditions  the copies just added, grouped by binder, each the
//                    pocket's main card or another version (the summary
//                    after a save: scanner, Add a copy, import, trades)
//   binderNews       the copies new in one binder since it was last looked
//                    at (the dialog on opening it), from the screen's read
//                    of the list
//   autoPlaces       where copies of one card are, for the card page
// Seen is binder.seen_at, an ISO time, merged max-wins (js/merge.js): a copy
// is new in a binder when it was created after seen_at. A copy that enters
// through a change of rule rather than a new copy is not new; tracking
// that would need a set of ids per binder, which grows with the binder and
// merges far less simply than one time.

const liveCopy = (entry) => Boolean(entry) && !entry.deleted_at;
const ms = (value) => {
	const n = Date.parse(value);

	return Number.isFinite(n) ? n : NaN;
};

// Pocket number i (from 0) as page and position.
export function pocketPlace(binder, i) {
	const per = Math.max(1, Number(binder.rows) * Number(binder.cols));

	return {page: Math.floor(i / per) + 1, pocket: i + 1, position: (i % per) + 1};
}

// Each binder's keys looked up once, not scanned per copy: a phone with
// thousands of copies and many binders would otherwise walk every key of
// every binder for every copy. Kept per snapshot object, which a refresh
// replaces.
const indexMemo = new WeakMap();

function keyIndex(snapshot) {
	if (indexMemo.has(snapshot)) {
		return indexMemo.get(snapshot);
	}

	const exact = new Map();
	const base = new Map();
	const keys = Array.isArray(snapshot.keys) ? snapshot.keys : [];

	keys.forEach((key, i) => {
		if (typeof key !== 'string' || !key) {
			return;
		}

		if (!exact.has(key)) {
			exact.set(key, i);
		}

		const own = baseKey(key);

		if (!base.has(own)) {
			base.set(own, i);
		}
	});

	const out = {base, exact};

	indexMemo.set(snapshot, out);

	return out;
}

// What a binder needs to place copies, read once per binder: its keys, the
// languages its lists count, and the copies a binder of hand-picked
// collections can show. doc: the person's document.
export function binderLens(binder, doc = {}) {
	if (!isGenerated(binder) || !binder.snapshot || !Array.isArray(binder.snapshot.keys)) {
		return null;
	}

	const sources = sourcesOf(binder.rule);
	const lists = sources.map((source) => {
		const pool = source.kind === 'collection' ? doc.collections : source.kind === 'filter' ? null : doc.goals;

		return {entry: (pool || []).find((item) => item && item.id === source.id && liveCopy(item)) || null, source};
	});
	const checklists = lists.filter((one) => one.source.kind === 'checklist');
	// A list naming no language counts any, as js/binder-add.js
	// listLanguagesOf reads it.
	const languages = !checklists.length || checklists.some((one) => !one.entry || !namesListLanguages(one.entry))
		? null
		: new Set(checklists.flatMap((one) => cleanListLanguages(one.entry.languages)));
	const filter = sources.find((source) => source.kind === 'filter');
	const filterLanguages = filter && filter.filter && Array.isArray(filter.filter.language) ? new Set(filter.filter.language) : null;
	// Only hand-picked collections: their members alone show
	// (handMembersOf above).
	const handOnly = lists.length && lists.every((one) => one.source.kind === 'collection' && one.entry && one.entry.kind !== 'rule');
	const members = handOnly ? new Set(lists.flatMap((one) => memberIds(one.entry))) : null;
	const picks = new Map();

	for (const pick of Array.isArray(doc.binder_picks) ? doc.binder_picks : []) {
		if (pick && pick.binder_id === binder.id && !pick.deleted_at && pick.entry_id) {
			picks.set(pick.key, pick.entry_id);
		}
	}

	return {binder, checklist: checklists.length > 0, filterLanguages, index: keyIndex(binder.snapshot), languages, members, picks};
}

// The pocket a copy goes to in a binder, as listTarget above
// finds it (its card's pocket, else a form's own pocket, else its
// Pokémon's), or -1 when the binder has none for it: a copy that would
// need a new pocket shows only at the binder's next refresh, which the
// stored layout cannot foresee. card: {dexIds, form}.
export function pocketFor(lens, entry, card = {}) {
	if (!lens || !liveCopy(entry)) {
		return -1;
	}

	if (lens.members && !lens.members.has(entry.id)) {
		return -1;
	}

	if (lens.filterLanguages && !lens.filterLanguages.has(entry.language)) {
		return -1;
	}

	const own = lens.index.exact.get(cardKey(catalogOf(entry), entry.card_id));

	if (own !== undefined) {
		return own;
	}

	if (!lens.checklist || (lens.languages && entry.language && !lens.languages.has(entry.language))) {
		return -1;
	}

	const dexIds = card.dexIds || [];
	const form = pocketForm(card.form);

	for (const n of form ? dexIds : []) {
		const at = lens.index.base.get(dexKey(n, form));

		if (at !== undefined) {
			return at;
		}
	}

	// With one pocket per form, a copy of a form that has no pocket yet goes
	// to a pocket the next refresh makes, not into the first one.
	if (form && lens.binder.rule && lens.binder.rule.forms) {
		return -1;
	}

	for (const n of dexIds) {
		const at = lens.index.base.get(dexKey(n));

		if (at !== undefined) {
			return at;
		}
	}

	return -1;
}

// The copy a pocket shows now, as stored: a hand pick of a live copy, else
// the stored default while it is live; null when none.
export function shownIn(lens, key, liveById) {
	const picked = lens.picks.get(key);

	if (picked && liveById.has(picked)) {
		return picked;
	}

	const stored = (lens.binder.snapshot.shown || {})[key];

	return stored && liveById.has(stored) ? stored : null;
}

// The summary after copies are added: which automatic binders the new
// copies fall into. newEntryIds: the copies just saved. cardOf(entry):
// {dexIds, form} for the copy (from the card index), or {}. Each copy is
// the main card when its pocket showed nothing (or already shows it),
// else another version; of several new copies for one empty pocket the
// first is the main card. Returns [{binderId, name, items: [{entryId, key,
// index, page, position, pocket, main}]}], in the person's binder order.
export function binderAdditions(binders, doc, newEntryIds, {cardOf = () => ({})} = {}) {
	const wanted = new Set(newEntryIds || []);

	if (!wanted.size) {
		return [];
	}

	const liveById = new Map();
	const added = [];

	for (const entry of (doc && doc.cards) || []) {
		if (liveCopy(entry)) {
			liveById.set(entry.id, entry);

			if (wanted.has(entry.id)) {
				added.push(entry);
			}
		}
	}

	if (!added.length) {
		return [];
	}

	const cards = new Map(added.map((entry) => [entry.id, cardOf(entry) || {}]));
	const out = [];

	for (const binder of binders || []) {
		const lens = liveCopy(binder) ? binderLens(binder, doc) : null;

		if (!lens) {
			continue;
		}

		const filled = new Set();
		const items = [];

		for (const entry of added) {
			const index = pocketFor(lens, entry, cards.get(entry.id));

			if (index < 0) {
				continue;
			}

			const key = binder.snapshot.keys[index];
			const shown = shownIn(lens, key, liveById);
			const main = shown === entry.id || ((!shown || wanted.has(shown)) && !filled.has(key));

			if (main) {
				filled.add(key);
			}

			items.push({entryId: entry.id, index, key, main, ...pocketPlace(binder, index)});
		}

		if (items.length) {
			out.push({binderId: binder.id, items, name: binder.name || 'Binder'});
		}
	}

	return out;
}

// The copies that fit each pocket of an automatic binder, from the
// document alone: Map pocket index -> [entry id], for the summary's choice
// to undo a new main card (Eric, 2026-12-17). cardOf(entry): {dexIds, form},
// as binderAdditions takes it.
export function pocketCopies(binder, doc, {cardOf = () => ({})} = {}) {
	const lens = liveCopy(binder) ? binderLens(binder, doc) : null;
	const out = new Map();

	if (!lens) {
		return out;
	}

	for (const entry of ((doc && doc.cards) || []).filter(liveCopy)) {
		const index = pocketFor(lens, entry, cardOf(entry) || {});

		if (index >= 0) {
			out.set(index, [...(out.get(index) || []), entry.id]);
		}
	}

	return out;
}

// What undoing a new main card leaves in its pocket, once that copy is
// skipped there ("Not this copy here", js/binders.js setPocketSkip), which
// shows the best copy left, as before it came: 'old' when a copy older than
// the summary's fits (the one shown before), 'new' when only other new ones
// do, 'empty' when none. fits: pocketCopies; fresh: the summary's entry ids;
// doc for the pocket's skips.
export function undoLeaves(doc, binderId, {entryId, index, key}, fits, fresh) {
	const pick = ((doc && doc.binder_picks) || []).find((item) => item && item.binder_id === binderId && item.key === key && !item.deleted_at);
	const skipped = new Set(pick && Array.isArray(pick.skipped) ? pick.skipped : []);
	const others = (fits.get(index) || []).filter((id) => id !== entryId && !skipped.has(id));

	return others.some((id) => !fresh.has(id)) ? 'old' : others.length ? 'new' : 'empty';
}

// The "N new" marks (Eric, 2026-12-07): per automatic binder, how many
// live copies created after its seen_at fall into one of its pockets, Main
// or Other versions, the same copies its "New in" dialog lists
// (js/binders-view.js showNews). From the document alone, no network. A
// binder never marked seen counts none (it is marked seen on opening), and
// a copy that needs a pocket the stored layout does not have yet counts
// none, as the dialog leaves it out. Returns Map binder id -> count, only
// the binders with some.
export function binderNewCounts(binders, doc, {cardOf = () => ({})} = {}) {
	const out = new Map();
	const live = ((doc && doc.cards) || []).filter(liveCopy);

	for (const binder of binders || []) {
		const since = liveCopy(binder) && binder.seen_at ? ms(binder.seen_at) : NaN;

		if (!Number.isFinite(since) || !binder.snapshot) {
			continue;
		}

		const ids = live.filter((entry) => ms(entry.created_at) > since).map((entry) => entry.id);
		const [group] = ids.length ? binderAdditions([binder], doc, ids, {cardOf}) : [];
		const count = group ? additionCount([group]) : 0;

		if (count) {
			out.set(binder.id, count);
		}
	}

	return out;
}

// How many different copies the summary names.
export const additionCount = (groups) => new Set((groups || []).flatMap((group) => group.items.map((item) => item.entryId))).size;

// The summary in words, short: one copy in one binder names its pocket
// ("In Kanto, page 3, pocket 7." or "... (another version)."), anything
// more counts per binder ("5 went into binders: Kanto (3), Favorites
// (2)."). Empty when no copy fell into an automatic binder.
export function additionsText(groups) {
	if (!groups || !groups.length) {
		return '';
	}

	const count = additionCount(groups);

	if (groups.length === 1 && groups[0].items.length === 1) {
		const [item] = groups[0].items;

		return `In ${groups[0].name}, page ${item.page}, pocket ${item.position}${item.main ? '' : ' (another version)'}.`;
	}

	return `${count} went into ${groups.length === 1 ? 'a binder' : 'binders'}: ${groups.map((group) => `${group.name} (${group.items.length})`).join(', ')}.`;
}

// The copies new in a binder since it was last looked at, from the
// screen's read of its list. keys: the pockets in order (the layout shown);
// copiesOf(key): the live copies that fit that pocket; shownOf(key): the
// entry id the pocket shows, or null; seenAt: binder.seen_at. A copy shown
// in a pocket is a main card; one that only fits (in no pocket shown) is
// another version in its first pocket. A copy counts once per binder.
// Returns {main, other}, each [{entry, key, index, page, position}] in
// pocket order; both empty without seenAt (the binder was never looked at
// here, which marks it seen rather than flooding it).
export function binderNews(binder, {copiesOf, keys, seenAt, shownOf}) {
	const since = ms(seenAt);
	const out = {main: [], other: []};

	if (!binder || !Number.isFinite(since)) {
		return out;
	}

	const fresh = (entry) => liveCopy(entry) && ms(entry.created_at) > since;
	const mainIds = new Set();
	const firstFit = new Map();

	keys.forEach((key, index) => {
		if (!key) {
			return;
		}

		const copies = copiesOf(key) || [];
		const shown = shownOf(key, index);

		for (const entry of copies) {
			if (!fresh(entry)) {
				continue;
			}

			if (entry.id === shown && !mainIds.has(entry.id)) {
				mainIds.add(entry.id);
				out.main.push({entry, index, key, ...pocketPlace(binder, index)});
			}
			else if (!firstFit.has(entry.id)) {
				firstFit.set(entry.id, {entry, index, key, ...pocketPlace(binder, index)});
			}
		}
	});

	out.other = [...firstFit.values()].filter((row) => !mainIds.has(row.entry.id));

	return out;
}

// Where the copies of one card are in automatic binders, for the card
// page: Map entry id -> [{binder_id, binder_name, page, position, other}],
// other true when the copy fits a pocket that shows another copy. Only the
// given copies are looked at, so this is cheap for a card page.
export function autoPlaces(binders, doc, copies, {cardOf = () => ({})} = {}) {
	const out = new Map();
	const live = (copies || []).filter(liveCopy);

	if (!live.length) {
		return out;
	}

	const liveById = new Map(((doc && doc.cards) || []).filter(liveCopy).map((entry) => [entry.id, entry]));

	for (const binder of binders || []) {
		const lens = liveCopy(binder) ? binderLens(binder, doc) : null;

		if (!lens) {
			continue;
		}

		const keys = binder.snapshot.keys;
		const shownAt = new Map();

		// Every pocket's shown copy, inverted, so a copy shown in a pocket
		// other than the first that fits it is still found.
		keys.forEach((key, i) => {
			const shown = key ? shownIn(lens, key, liveById) : null;

			if (shown && !shownAt.has(shown)) {
				shownAt.set(shown, i);
			}
		});

		for (const entry of live) {
			let index = shownAt.get(entry.id);
			let other = false;

			if (index === undefined) {
				index = pocketFor(lens, entry, cardOf(entry) || {});
				other = index >= 0 && Boolean(shownIn(lens, keys[index], liveById));
			}

			if (index === undefined || index < 0 || (!other && shownAt.get(entry.id) === undefined)) {
				continue;
			}

			const {page, position} = pocketPlace(binder, index);

			out.set(entry.id, [...(out.get(entry.id) || []), {auto: true, binder_id: binder.id, binder_name: binder.name || 'Binder', other, page, position}]);
		}
	}

	return out;
}
