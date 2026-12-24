// Wishlists (DESIGN.md section 3, "Wishlists are explicit, and separate from
// goals"): a short, deliberate list of cards someone wants, each optionally
// naming a language and a finish, with a priority and a note.
//
// An item is an entry in the person's wishlist list (DESIGN.md section 4):
//   {id, card_id, catalog, variant_id, language, priority, note,
//    created_at, updated_at, deleted_at}
// and, once a copy that fits it is added, got_at (when) and got_entry_id
// (the copy): the item is "Got it" rather than wanted (Eric, 2026-10-31).
// Both merge per field like the rest; clearing them puts it back to wanted.
// catalog is carried as card entries carry it, because the Japanese and
// Korean catalogs reuse the same card IDs (both have S4a). variant_id is a
// TCGdex variantId from the card's variants_detailed, or null for any finish;
// language is null for any language.
//
// Also here: whether a person owns what an item asks for, how many spares
// they hold of it (the Trade rule, DESIGN.md section 3), which family members
// want a scanned card (section 6, "Wishlist alert on scan"), the family's
// wishlists kept on the phone for offline use, and the catalog search the add
// screen uses.
//
// No DOM here, so Node can load the pure parts (tests/wishlist.test.mjs).

import {cardIndex, compareNumbers, importApi, setList} from './catalog.js';
import {speciesNames} from './checklists.js';
import {isLive, loadDocument, mergeIntoLocal, newId, nowIso} from './collection.js';
import {database, timedCache} from './idb.js';
import {CATALOGS as ALL_CATALOGS, CATALOG_LANGUAGES, catalogFor, catalogLanguage, catalogsOf, isCatalogLanguage, languageRow} from './languages.js';
import {nextStamp, stampEntry} from './merge.js';
import {eitherName, findSpecies, isLatin, restFits} from './name-search.js';
import {cardNames, englishFirst} from './names.js';
import {extractPrices, finishFits, printedVariant, sizeName} from './prices.js';
import {fetchJson, pool} from './tcgdex.js';

export const PRIORITIES = ['high', 'normal', 'low'];

export const PRIORITY_LABELS = {high: 'High', low: 'Low', normal: 'Normal'};

export const NOTE_MAX = 500;

const CATALOGS = new Set(ALL_CATALOGS);

const priorityRank = (priority) => {
	const rank = PRIORITIES.indexOf(priority);

	return rank < 0 ? 1 : rank;
};

const entryCatalog = (entry) => (entry && entry.catalog) || 'international';

// The languages a card in this catalog can be wished for in: English,
// Portuguese, and French share the international records; a Korean or
// Chinese card has only its own, and a Japanese card is wished for in
// Japanese or Korean, since Korean copies of the sets Korea prints under the
// Japanese codes are saved on the Japanese records (js/languages.js
// catalogsOf; DESIGN.md section 3).
export const languagesFor = (catalog) => CATALOG_LANGUAGES.filter((lang) => catalogsOf(lang.code).includes(catalog));

// Whether a card in this catalog can be wished for in this language.
const wishableIn = (language, catalog) => isCatalogLanguage(language) && catalogsOf(language).includes(catalog);

// The language a catalog's record of an item is read in: the item's own
// when its catalog is that language's, else the catalog's (a Korean wish on
// a Japanese print reads the Japanese record, never a Korean card that
// shares the ID).
const recordLanguage = (item) => (item.language && catalogFor(item.language) === entryCatalog(item) ? item.language : catalogLanguage(entryCatalog(item)));

// ------------------------------------------------------- finish labels
//
// The same wording the card detail view uses for a variants_detailed entry
// (js/catalog-views.js, variantText, which that module does not export).

const VARIANT_TYPES = {holo: 'Holo', normal: 'Normal', reverse: 'Reverse holo'};
const FOILS = {masterball: 'Master Ball pattern', pokeball: 'Poké Ball pattern'};
const STAMPS = {'1st-edition': '1st Edition stamp'};

const sentence = (text) => {
	const words = String(text).replace(/_+/g, ' ').replace(/-(?=\D)|(?<=\D)-/g, ' ');

	return words.charAt(0).toUpperCase() + words.slice(1);
};

export function variantLabel(printing, cardId) {
	if (!printing) {
		return 'Any finish';
	}

	const variant = printedVariant(printing, cardId);
	const parts = [VARIANT_TYPES[String(variant.type).toLowerCase()] || sentence(variant.type || 'Unknown')];

	if (variant.subtype) {
		parts.push(sentence(variant.subtype));
	}

	if (variant.foil) {
		parts.push(FOILS[variant.foil] || `${sentence(variant.foil)} foil`);
	}

	for (const stamp of variant.stamp || []) {
		parts.push(STAMPS[stamp] || `${sentence(stamp)} stamp`);
	}

	const size = sizeName(variant);

	if (size) {
		parts.push(size);
	}

	return parts.join(', ');
}

// ------------------------------------------------------ pure builders

function cleanNote(note) {
	return String(note ?? '').trim().slice(0, NOTE_MAX);
}

function cleanFields(fields, catalog) {
	const out = {};

	if (fields.language !== undefined) {
		const language = fields.language || null;

		if (language && !wishableIn(language, catalog)) {
			throw new Error(`A card from the ${catalog} catalog cannot be wished for in ${language}.`);
		}

		out.language = language;
	}

	if (fields.variantId !== undefined || fields.variant_id !== undefined) {
		const variant = fields.variantId !== undefined ? fields.variantId : fields.variant_id;

		out.variant_id = variant ? String(variant) : null;
	}

	if (fields.priority !== undefined) {
		if (!PRIORITIES.includes(fields.priority)) {
			throw new Error(`Priority is high, normal, or low, not ${fields.priority}.`);
		}

		out.priority = fields.priority;
	}

	if (fields.note !== undefined) {
		out.note = cleanNote(fields.note);
	}

	return out;
}

// A new wishlist entry. options: {catalog, language, variantId, priority,
// note}. catalog defaults to the language's catalog, then international.
export function newWish(cardId, options = {}, at = nowIso(), id = newId()) {
	if (!cardId) {
		throw new Error('A wishlist item needs a card.');
	}

	const catalog = options.catalog || (options.language ? catalogFor(options.language) : 'international');

	if (!CATALOGS.has(catalog)) {
		throw new Error(`Unknown catalog ${catalog}.`);
	}

	return {
		card_id: String(cardId),
		catalog,
		created_at: at,
		deleted_at: null,
		id,
		language: null,
		note: '',
		priority: 'normal',
		updated_at: at,
		variant_id: null,
		...cleanFields(options, catalog),
	};
}

// A changed copy of an entry; the entry passed in is left alone, because the
// merge compares versions. patch: {language, variantId, priority, note}.
// Stamped field by field (js/merge.js stampEntry), so a priority changed on
// one phone and a note on another both stay.
export function editedWish(entry, patch, now = Date.now()) {
	const next = {...entry, ...cleanFields(patch, entryCatalog(entry))};

	next.updated_at = nextStamp(entry.updated_at, now);

	return stampEntry(entry, next);
}

export function deletedWish(entry, now = Date.now()) {
	const at = nextStamp(entry.updated_at, now);

	return stampEntry(entry, {...entry, deleted_at: at, updated_at: at});
}

// Still wanted: live, and not got yet.
export const isWanted = (item) => Boolean(item) && isLive(item) && !item.got_at;

// Got: live, with a copy that fitted it added since it was wished for.
export const isGot = (item) => Boolean(item) && isLive(item) && Boolean(item.got_at);

// Wanted items, high priority first, then newest added. Got items are left
// out, so the family, the scanner's "wants this card", and the Want marks
// see only what is still wanted.
export function sortWishes(items) {
	return items.filter(isWanted).sort((a, b) => priorityRank(a.priority) - priorityRank(b.priority)
		|| String(b.created_at).localeCompare(String(a.created_at)));
}

// Got items, the latest got first.
export function sortGot(items) {
	return items.filter(isGot).sort((a, b) => String(b.got_at).localeCompare(String(a.got_at)) || String(a.id).localeCompare(String(b.id)));
}

// The item marked got by a copy, stamped field by field.
export function gotWish(entry, entryId, now = Date.now()) {
	const at = nextStamp(entry.updated_at, now);

	return stampEntry(entry, {...entry, got_at: at, got_entry_id: entryId, updated_at: at});
}

// The item back to wanted: got_at and got_entry_id cleared.
export function wantedAgain(entry, now = Date.now()) {
	const at = nextStamp(entry.updated_at, now);

	return stampEntry(entry, {...entry, got_at: null, got_entry_id: null, updated_at: at});
}

// The wanted items that copies just added fill: each takes the first copy
// that fits it (copyFits). skip(item) leaves an item wanted (Start over
// passes the items a copy fitted before it ran, since its copies are the
// same cards added again, not new ones). Returns {changed, marks}: the
// items to save, and [{id, entry_id, got_at}] for Undo.
export function planGot(wishlist, entries, {now = Date.now(), skip = null} = {}) {
	const changed = [];
	const marks = [];

	for (const item of wishlist || []) {
		if (!isWanted(item) || (skip && skip(item))) {
			continue;
		}

		const copy = (entries || []).find((entry) => entry && copyFits(item, entry));

		if (copy) {
			const next = gotWish(item, copy.id, now);

			changed.push(next);
			marks.push({entry_id: copy.id, got_at: next.got_at, id: item.id});
		}
	}

	return {changed, marks};
}

// Undo for planGot: each item marked goes back to wanted, only while it is
// still got by the same copy at the same time (not got again, put back, or
// removed since, here or on another phone).
export function planUngot(wishlist, marks, {now = Date.now()} = {}) {
	const byId = new Map((wishlist || []).filter(Boolean).map((item) => [item.id, item]));
	const changed = [];

	for (const mark of marks || []) {
		const item = byId.get(mark.id);

		if (isGot(item) && item.got_entry_id === mark.entry_id && item.got_at === mark.got_at) {
			changed.push(wantedAgain(item, now));
		}
	}

	return changed;
}

// ------------------------------------------------------- matching

// True when a card entry is a copy of what the item asks for: the same card
// in the same catalog, and the item's language and finish when it names
// them.
export function copyFits(item, entry) {
	return isLive(entry)
		&& entry.card_id === item.card_id
		&& entryCatalog(entry) === entryCatalog(item)
		&& (!item.language || entry.language === item.language)
		&& (!item.variant_id || entry.variant_id === item.variant_id);
}

// The live card entries that satisfy an item: "You have this now".
export const ownedCopies = (item, cards) => (cards || []).filter((entry) => copyFits(item, entry));

// A copy in a binder's pocket is never a spare (Eric, 2026-11-24: three
// Salamences, one in the 30 anos binder, one in Hoenn, one loose, are one
// spare, not two). held: the copies in use in a pocket, anything with
// has(entry id), from js/binders.js heldCopies: a hand-made binder's copies
// and the copy on top of each pocket of a binder made from a list, not the
// copies under it. Left out, no copy is held. A held copy is also the copy
// kept, so a card with a copy in a binder keeps no other: one in Hoenn and
// one loose leaves the loose one a spare.
const NONE_HELD = new Set();

// A favorite card is never a spare (Eric, 2026-11-24: "a card I don't trade
// or sell for anything"): when any live copy carries the star, every copy
// of that card, in every language and every finish, is kept, however many
// there are and wherever they sit, and a copy added later is kept too. The
// star is the card page's (js/catalog-views.js favoriteControl), which marks
// the card as a favorite when any copy is, in any language, so the rule
// reads it the same way. An Asian print is its own card record, so it has
// its own star. Before held: a favorite in a binder and a loose duplicate
// leave no spare.
export const favoriteKey = (entry) => `${entryCatalog(entry)}|${entry.card_id}`;

export function favoriteCards(cards) {
	return new Set((cards || [])
		.filter((entry) => entry && isLive(entry) && entry.is_favorite === true)
		.map(favoriteKey));
}

// The one way past the star (Eric, 2026-11-24): a copy explicitly marked
// For sale is offered even on a favorite card, as the spare rule's forSale
// option. To sell a favorite he takes the star off, or marks one copy (one
// language, one finish) For sale. This reads the copy's mark, and the copies of a
// favorite card that carry it are spares, whatever held says. The mark is
// the copy's for_sale (js/shop.js, plans/hotaru-for-sale-plan.md).
export const markedForSale = (entry) => Boolean(entry) && entry.for_sale === true;

// Cards with exactly one printing, as the catalog lists them (Eric,
// 2026-11-26: Vulpix, Ho-Oh, and Reshiram from the 30th set, one copy with
// the variant, one with no finish set, each counted as the only copy of its
// finish). Map catalog|card_id -> that printing (js/prices.js extractPrices).
// Filled from the card index by loadOnePrintings; a card whose record is not
// read yet, or whose printing has no variant ID, is not in it, and its
// copies keep their stored finishes apart, the safe side.
const onePrinting = new Map();

// Notes the records' printings: a card listed with one printing goes in, a
// card listed with more comes out.
export function noteOnePrintings(records) {
	for (const record of records || []) {
		if (!record || typeof record !== 'object' || !record.id) {
			continue;
		}

		const finishes = extractPrices(record);
		const key = `${record.catalog || 'international'}|${record.id}`;

		if (finishes.length === 1 && finishes[0].variantId) {
			onePrinting.set(key, finishes[0]);
		}
		else if (finishes.length > 1) {
			onePrinting.delete(key);
		}
	}
}

// Reads the card index (js/catalog.js cardIndex, kept once per page) into
// noteOnePrintings. The Shop and Check spares wait for it before working
// out spares, so what they offer never depends on how fast the index read;
// the app starts it once so the other screens have it too. A failed read
// leaves the stored finishes as they are. Resolves to whether the index was
// read, so the Shop's automatic publish can change nothing when it was not
// (v128 review M2: without it, finish keys split and live spares look like
// last copies).
export async function loadOnePrintings() {
	try {
		noteOnePrintings((await cardIndex()).values());

		return true;
	}
	catch {
		// The safe side: nothing is counted as the only printing.
		return false;
	}
}

// One shared read for every screen that works out held and free (QA
// collection 1: Trade opened cold read the spares before the index and
// dropped a copy Check spares counted). Resolves to loadOnePrintings'
// answer; a failed read is tried again by the next caller.
let printingsRead = null;

export function printingsReady() {
	if (!printingsRead) {
		printingsRead = loadOnePrintings().then((read) => {
			if (!read) {
				printingsRead = null;
			}

			return read;
		});
	}

	return printingsRead;
}

// For tests.
export const forgetOnePrintings = () => {
	onePrinting.clear();
	printingsRead = null;
};

// A copy's finish, for telling finishes apart: its variant ID; else, on a
// card the catalog lists with one printing, that printing, when no word
// says otherwise (js/prices.js finishFits: no word, or a monprice word that
// fits it); else the monprice word an unmatched import or a hand-made card
// keeps; else '' for a copy whose finish was never set (js/shop.js
// finishKey, the Shop's per-finish rows, reads it the same way).
export function copyFinishKey(entry) {
	if (entry && entry.variant_id) {
		return `v:${entry.variant_id}`;
	}

	const only = entry && onePrinting.get(`${entryCatalog(entry)}|${entry.card_id}`);

	if (only && finishFits(entry, only)) {
		return `v:${only.variantId}`;
	}

	return entry && entry.finish_raw ? `raw:${entry.finish_raw}` : '';
}

// How many spares of an item the cards hold. A spare is every copy beyond
// the first of the same card in the same language AND the same finish
// (Eric, 2026-11-26: "a carta pode ter repetidas no mesmo finish"; three
// normals and one reverse holo are two spare normals, and the reverse holo
// stays: it is not a duplicate. This replaces the 2026-10-01 rule, which
// counted a second copy in any finish as a spare and put his only reverse
// holos on HOTARU), never a copy of a favorite card, and never a copy in a
// binder (held, above). When the item names a finish, only copies in that
// finish count. The count is spareCopiesFor's, below.
export const sparesFor = (item, cards, {forSale = markedForSale, held = NONE_HELD} = {}) => spareCopiesFor(item, cards, {forSale, held}).length;

// Which copy a person keeps: a favorite first, then the one added first.
const keeperOrder = (a, b) => Number(b.is_favorite === true) - Number(a.is_favorite === true)
	|| String(a.created_at).localeCompare(String(b.created_at))
	|| String(a.id).localeCompare(String(b.id));

// One finish of one card in one language: the copies of which one is kept.
const finishGroupKey = (entry) => `${entryCatalog(entry)}|${entry.card_id}|${entry.language}|${copyFinishKey(entry)}`;

// The spares of one finish group: the copies in a binder (held) are kept,
// and when none is, the keeper is (a favorite, then the one added first);
// every other copy is a spare. A copy in an open HOTARU order (away, v128
// review H1) is never the keeper while another loose copy can be, since it
// is already on its way to a buyer.
function groupSpares(group, held, away = NONE_HELD) {
	const loose = [...group].sort((a, b) => Number(away.has(a.id)) - Number(away.has(b.id)) || keeperOrder(a, b)).filter((entry) => !held.has(entry.id));

	return loose.length < group.length ? loose : loose.slice(1);
}

// The live copies that are spares (the Trade view, js/trade-view.js, the
// Shop, js/shop.js, and the copies a trade takes first: the trades log's
// cards out picker and the scanner's Trade or sale mode). A favorite card
// has none but the copies marked For sale (favoriteCards and markedForSale,
// above). In each other card, language, and finish, one copy is kept
// (groupSpares) and every other copy is a spare, the same count sparesFor
// gives.
// away: the copies in open HOTARU orders (groupSpares), never the keeper.
export function spareEntries(cards, {away = NONE_HELD, forSale = markedForSale, held = NONE_HELD} = {}) {
	const favorites = favoriteCards(cards);
	const groups = new Map();
	const marked = [];

	for (const entry of (cards || []).filter((one) => one && isLive(one))) {
		if (favorites.has(favoriteKey(entry))) {
			if (forSale(entry)) {
				marked.push(entry);
			}

			continue;
		}

		const key = finishGroupKey(entry);

		groups.set(key, [...(groups.get(key) || []), entry]);
	}

	const spares = [];

	for (const group of groups.values()) {
		spares.push(...groupSpares(group, held, away));
	}

	return [...spares, ...marked];
}

// The spare copies that fit an item: as many as sparesFor counts, and the
// ones a trade would give. A favorite card offers only its copies marked
// For sale that fit (favoriteCards and markedForSale, above), whatever
// language the item names. Otherwise each language and finish the item
// accepts keeps one copy (groupSpares) and offers the rest, best kept last,
// so the first offered is the one to give.
export function spareCopiesFor(item, cards, {forSale = markedForSale, held = NONE_HELD} = {}) {
	if (favoriteCards(cards).has(favoriteKey(item))) {
		return (cards || []).filter((entry) => forSale(entry) && copyFits(item, entry));
	}

	const groups = new Map();

	for (const entry of cards || []) {
		if (!isLive(entry) || !copyFits(item, entry)) {
			continue;
		}

		const key = finishGroupKey(entry);

		groups.set(key, [...(groups.get(key) || []), entry]);
	}

	return [...groups.values()].flatMap((group) => groupSpares(group, held).reverse());
}

// Trade ideas with a family member (Eric, 2026-11-23; deferred since
// 2026-10-01, DESIGN.md section 12): the items a wishlist still wants that
// the cards' spares fit, wanted first by priority, each with the spare
// copies that fit it: [{item, copies}]. Called both ways round: your spares
// against their wishlist, and their spares against yours. held: the copies
// in the cards' owner's binders, as for spareCopiesFor.
export function tradeIdeas(wishlist, cards, {forSale = markedForSale, held = NONE_HELD} = {}) {
	return sortWishes((wishlist || []).filter(isWanted))
		.map((item) => ({copies: spareCopiesFor(item, cards, {forSale, held}), item}))
		.filter((idea) => idea.copies.length);
}

// Which family members want a card: the scanner's "<member> wants this card"
// (DESIGN.md section 6).
//
// cardId is the scanned card's TCGdex ID. scan: {language, variantId,
// catalog}, each optional; catalog defaults to the language's catalog. An
// item that names a language or a finish matches only a scan with the same
// one. When the scan does not say (no language read yet, no finish picked),
// the item still matches, and the field is listed in `unconfirmed`, so the
// caller can say "wants this card in PT" rather than claim a match.
//
// familyDocuments: [{user_id, name, wishlist}] as familyWishlists() returns
// them, or [{user_id, name, doc}] with whole documents. Returns
// [{userId, name, item, unconfirmed}], high priority first, one row per
// matching item.
export function wishedBy(cardId, scan = {}, familyDocuments = []) {
	const language = (scan && scan.language) || null;
	const variantId = (scan && (scan.variantId || scan.variant_id)) || null;
	const catalog = (scan && scan.catalog) || (language ? catalogFor(language) : null);
	const out = [];

	for (const member of familyDocuments || []) {
		if (!member) {
			continue;
		}

		const items = member.wishlist || (member.doc && member.doc.wishlist) || [];

		for (const item of items) {
			if (!isWanted(item) || item.card_id !== cardId) {
				continue;
			}

			if (catalog && entryCatalog(item) !== catalog) {
				continue;
			}

			const unconfirmed = [];

			if (item.language) {
				if (language && language !== item.language) {
					continue;
				}

				if (!language) {
					unconfirmed.push('language');
				}
			}

			if (item.variant_id) {
				if (variantId && variantId !== item.variant_id) {
					continue;
				}

				if (!variantId) {
					unconfirmed.push('variant');
				}
			}

			out.push({
				item,
				name: member.name || member.display_name || 'Family member',
				unconfirmed,
				userId: member.user_id || member.userId || null,
			});
		}
	}

	return out.sort((a, b) => priorityRank(a.item.priority) - priorityRank(b.item.priority) || a.name.localeCompare(b.name));
}

// ------------------------------------------------------------- saving
//
// js/collection.js has no save for lists other than cards, so an entry is
// merged in through mergeIntoLocal, as js/checklists.js does for goals: the
// entry carries a newer updated_at, so it wins. That save is marked as coming
// from the sync, which does not schedule a push, so the sync is asked to run
// a moment later. Signed out or offline, the entry waits on the phone.

const PUSH_DELAY_MS = 2000;

let pushTimer = null;

function schedulePush() {
	clearTimeout(pushTimer);
	pushTimer = setTimeout(() => {
		import('./sync.js')
			.then((sync) => sync.syncNow())
			.catch(() => {
				// The next sync (opening the app, coming back online) pushes it.
			});
	}, PUSH_DELAY_MS);
}

async function saveWish(entry) {
	await mergeIntoLocal({wishlist: [entry]});
	schedulePush();

	return entry;
}

async function saveWishes(entries) {
	if (entries.length) {
		await mergeIntoLocal({wishlist: entries});
		schedulePush();
	}

	return entries;
}

// Changes run one at a time, each reading what the last one saved.
let queue = Promise.resolve();

function serial(work) {
	const run = queue.then(work, work);

	queue = run.catch(() => {});

	return run;
}

export async function listWishlist() {
	const doc = await loadDocument();

	return sortWishes(doc.wishlist || []);
}

// The "Got it" items, the latest got first.
export async function listGotWishes() {
	const doc = await loadDocument();

	return sortGot(doc.wishlist || []);
}

// A live item, wanted or got.
export async function getWish(id) {
	const doc = await loadDocument();

	return (doc.wishlist || []).find((item) => item && item.id === id && isLive(item)) || null;
}

const sameWish = (item, cardId, catalog, language, variantId) => item.card_id === cardId
	&& entryCatalog(item) === catalog
	&& (item.language || null) === (language || null)
	&& (item.variant_id || null) === (variantId || null);

// Adds a card to the wishlist: the one-tap "Add to wishlist" for card
// detail. options: {catalog, language, variantId, priority, note}, all
// optional. When the wishlist already holds this card with the same language
// and finish, that item is returned and nothing is added, so a second tap
// does not make a second item; an item in "Got it" goes back to wanted
// instead (a second one would fold into it on the next merge). Returns the
// entry.
export const addToWishlist = (cardId, options = {}) => serial(async () => {
	const entry = newWish(cardId, options);
	const doc = await loadDocument();
	const existing = (doc.wishlist || []).filter((item) => item && isLive(item)).find((item) => sameWish(item, entry.card_id, entry.catalog, entry.language, entry.variant_id));

	if (existing) {
		return isGot(existing) ? saveWish(wantedAgain(existing)) : existing;
	}

	return saveWish(entry);
});

// Adds many cards at once, for Save as a list on the Checklist screen (Eric,
// 2026-12-09; plans/checklist-print-plan.md section 5): one read and one save
// for all of them, where addToWishlist for each would write the document once
// per card. cards: [{cardId, catalog}]. A card the wishlist holds already,
// wanted or Got it, is left alone (a Got it item is not made wanted again),
// and a card named twice is added once. Resolves to the items it added, which
// are exactly what removeWish takes away again for Undo.
export const addCardsToWishlist = (cards) => serial(async () => {
	const doc = await loadDocument();
	const held = new Set((doc.wishlist || []).filter((item) => item && isLive(item)).map((item) => `${entryCatalog(item)}|${item.card_id}`));
	const added = [];

	for (const {cardId, catalog = 'international'} of cards || []) {
		const key = `${catalog}|${cardId}`;

		if (!held.has(key)) {
			held.add(key);
			added.push(newWish(cardId, {catalog}));
		}
	}

	return saveWishes(added);
});

const changeWish = (id, change) => serial(async () => {
	const item = await getWish(id);

	if (!item) {
		throw new Error('This item is not on the wishlist on this phone. It may have been removed.');
	}

	return saveWish(change(item));
});

// patch: {language, variantId, priority, note}; fields left out stay.
export const updateWish = (id, patch) => changeWish(id, (item) => editedWish(item, patch));

// Soft delete: the entry stays as a tombstone, so a phone holding an older
// copy cannot bring the item back. Also "Clear" in Got it.
export const removeWish = (id) => changeWish(id, (item) => deletedWish(item));

// removeWish for many items in one save: Undo of Save as a list takes away
// the items it added (addCardsToWishlist). An id that is not a live item now
// is skipped. Resolves to the tombstones saved.
export const removeWishes = (ids) => serial(async () => {
	const gone = new Set(ids || []);
	const doc = await loadDocument();

	return saveWishes((doc.wishlist || []).filter((item) => item && isLive(item) && gone.has(item.id)).map((item) => deletedWish(item)));
});

// "Put back" in Got it: wanted again.
export const wantAgain = (id) => changeWish(id, (item) => wantedAgain(item));

// Saved planGot: the wanted items that the copies just added fill move to
// Got it. Resolves the marks for ungotWishes. skip as planGot.
export const gotWishes = (entries, {skip = null} = {}) => serial(async () => {
	const doc = await loadDocument();
	const {changed, marks} = planGot(doc.wishlist || [], entries, {skip});

	await saveWishes(changed);

	return marks;
});

// Saved planUngot. Resolves how many went back to wanted.
export const ungotWishes = (marks) => serial(async () => {
	if (!marks || !marks.length) {
		return 0;
	}

	const doc = await loadDocument();

	return (await saveWishes(planUngot(doc.wishlist || [], marks))).length;
});

// ------------------------------------------------------------ the cache
//
// The family's wishlists, kept on the phone so the scanner can say who wants
// a card in a shop with no signal (DESIGN.md section 6). One record per
// signed-in account, so another account on this phone never sees them.

const DB_NAME = 'card-tracker-wishlists';
const STORE = 'cache';
const REFRESH_AFTER_MS = 10 * 60 * 1000;

const cacheDb = database(DB_NAME, [STORE]);
const {get: cacheGet, put: cachePut} = timedCache(cacheDb, STORE);

const online = () => typeof navigator === 'undefined' || navigator.onLine !== false;

async function me() {
	const auth = await import('./auth.js');

	return auth.currentUser();
}

const familyKey = (userId) => `family:${userId}`;

// The family's wishlists as last saved on this phone:
// {at, members: [{user_id, name, wishlist}]}, wishlist holding live items
// only. Empty when signed out or never fetched.
export async function cachedFamilyWishlists() {
	const user = await me();

	if (!user) {
		return {at: null, members: []};
	}

	const hit = await cacheGet(familyKey(user.id));

	return hit ? {at: hit.at, members: hit.data} : {at: null, members: []};
}

// Card details for every family item, cache first, so their names and
// images show offline too. Bounded, four at a time.
const WARM_LIMIT = 200;

async function warmCards(members) {
	const cards = new Map();

	for (const member of members) {
		for (const item of member.wishlist) {
			const lang = recordLanguage(item);

			cards.set(`${lang}|${item.card_id}`, {cardId: item.card_id, catalog: entryCatalog(item), lang});
		}
	}

	await pool([...cards.values()].slice(0, WARM_LIMIT), 4, async ({cardId, catalog, lang}) => {
		try {
			await cardRecord(cardId, lang, catalog);
		}
		catch {
			// Shown with its card ID until a visit with a connection.
		}
	});
}

let refreshing = null;

// {members, fresh}: fresh is false when the saved copy was returned instead.
function refresh({warm = true} = {}) {
	if (!refreshing) {
		refreshing = (async () => {
			const user = await me();

			if (!user || !online()) {
				return {fresh: false, members: (await cachedFamilyWishlists()).members};
			}

			const sync = await import('./sync.js');
			const {memberName} = await import('./account-views.js');
			const overview = await sync.familyOverview({fresh: true});
			const others = ((overview && overview.members) || []).filter((member) => member.user_id !== user.id);
			// Each member's wishlist alone, never their whole document.
			const members = await Promise.all(others.map(async (member) => {
				const items = await sync.memberWishes(member.user_id);

				return {
					name: memberName(member),
					user_id: member.user_id,
					wishlist: sortWishes((items || []).filter((item) => item && item.id)),
				};
			}));

			await cachePut(familyKey(user.id), members);

			if (warm) {
				warmCards(members).catch(() => {});
			}

			return {fresh: true, members};
		})().catch(async () => ({fresh: false, members: (await cachedFamilyWishlists()).members})).finally(() => {
			refreshing = null;
		});
	}

	return refreshing;
}

// Reads every other family member's wishlist from the server and keeps them
// on the phone: [{user_id, name, wishlist}]. Returns the saved
// copy when the phone is offline, signed out, or the server did not answer.
export const refreshFamilyWishlists = async (options) => (await refresh(options)).members;

// One member's wishlist: from the server when online, so the view is
// current, and from the phone otherwise. Returns {member, fromCache, at},
// member null when this phone has never seen them.
export async function memberWishlist(userId) {
	const {fresh, members} = await refresh();
	const saved = fresh ? null : await cachedFamilyWishlists();

	return {
		at: saved ? saved.at : Date.now(),
		fromCache: !fresh,
		member: members.find((item) => item.user_id === userId) || null,
	};
}

// The family's wishlists for matching, from the phone, refreshed behind
// when they are more than ten minutes old and there is signal. Pass the
// result to wishedBy.
export async function familyWishlists() {
	const saved = await cachedFamilyWishlists();

	if (online() && (!saved.at || Date.now() - saved.at > REFRESH_AFTER_MS)) {
		refreshFamilyWishlists().catch(() => {});
	}

	return saved.members;
}

// Keeps the cache fresh while the app runs: now, whenever the connection
// comes back, and when someone signs in, each time only when the saved copy
// is more than ten minutes old, as for the scanner (E-18). Returns the stop
// function.
export function keepFamilyWishlistsCached() {
	let stopUser = () => {};
	const refresh = () => {
		cachedFamilyWishlists()
			.then((saved) => {
				if (!saved.at || Date.now() - saved.at > REFRESH_AFTER_MS) {
					return refreshFamilyWishlists();
				}

				return null;
			})
			.catch(() => {});
	};

	window.addEventListener('online', refresh);
	import('./auth.js').then((auth) => {
		stopUser = auth.onUser((user) => user && refresh());
	}).catch(() => {});
	refresh();

	return () => {
		window.removeEventListener('online', refresh);
		stopUser();
	};
}

// ------------------------------------------------------- the catalog
//
// Card details come through js/catalog.js, cache first, under the same keys
// the card detail view uses, so a card shown once shows again offline.

// The TCGdex card for an item, in the item's language when it names an
// international one, else the catalog's language. Falls back to English for
// a Portuguese or French record TCGdex lacks. Null when not found.
export async function cardRecord(cardId, lang, catalog = catalogFor(lang)) {
	const tries = [...new Set([lang, catalogLanguage(catalog)].filter(Boolean))];
	let failure = null;

	for (const code of tries) {
		try {
			const card = await importApi.cardDetail(code, cardId);

			if (card) {
				return {card, lang: code};
			}
		}
		catch (err) {
			failure = failure || err;
		}
	}

	if (failure) {
		throw failure;
	}

	return null;
}

// The language to show an item's card in: its own when the item names one
// of its catalog's languages, else the viewing language when it reads that
// catalog, else the catalog's. A Korean wish on a Japanese print shows the
// Japanese record.
export const displayLanguage = (item, viewing) => (item.language && catalogFor(item.language) === entryCatalog(item) ? item.language : null)
	|| (catalogFor(viewing) === entryCatalog(item) ? viewing : catalogLanguage(entryCatalog(item)));

// --------------------------------------------------------- the search

const SEARCH_LIMIT = 60;
const SEARCH_FOR_MS = 24 * 60 * 60 * 1000;

// TCG Pocket is a phone game: its cards are not printed, so they are left
// out of the search.
const isPocket = (brief) => /\/tcgp\//.test(String(brief.image || ''));

// "001" and "1" are the same number; "TG10" stays as written.
export const sameNumber = (a, b) => compareNumbers(String(a).replace(/^0+(?=\d)/, ''), String(b).replace(/^0+(?=\d)/, '')) === 0;

const setIdOf = (cardId) => {
	const cut = String(cardId).lastIndexOf('-');

	return cut > 0 ? cardId.slice(0, cut) : null;
};

// What a search box holds: a card ID ("sv08.5-003"), a collector number with
// or without the set total ("3", "#003", "3/131", "TG10"), a name, or a name
// and a number.
export function parseQuery(text) {
	const query = String(text || '').trim().replace(/\s+/g, ' ');

	if (!query) {
		return {name: '', number: null, total: null};
	}

	if (/^[a-z0-9.]+-[a-z]*\d+[a-z]?$/i.test(query)) {
		return {cardId: query, name: '', number: null, total: null};
	}

	const match = /(?:^|\s)#?([a-z]{0,3}\d+[a-z]?)(?:\s*\/\s*(\d+))?$/i.exec(query) || /^#?([a-z]{0,3}\d+[a-z]?)(?:\s*\/\s*(\d+))?(?=\s)/i.exec(query);

	if (!match) {
		return {name: query, number: null, total: null};
	}

	const name = (query.slice(0, match.index) + query.slice(match.index + match[0].length)).trim();

	return {name, number: match[1], total: match[2] ? Number(match[2]) : null};
}

async function fetchSearch(path) {
	const key = `search:${path}`;
	const hit = await cacheGet(key);

	if (hit && (Date.now() - hit.at < SEARCH_FOR_MS || !online())) {
		return hit.data;
	}

	try {
		// One try (js/tcgdex.js): a search box answers at once, and a
		// failure falls back to the kept answer below.
		const data = await fetchJson(path, {attempts: 1});

		await cachePut(key, data);

		return data;
	}
	catch (err) {
		if (hit) {
			return hit.data;
		}

		throw err;
	}
}

// Set names, official counts, and release order, from the set list the Sets
// tab keeps (cache first). Null when it is not available.
// waitMs: give up waiting after this long (the list keeps downloading and
// is saved for next time), so a first search is not held up by it.
async function setsById(lang, waitMs = Infinity) {
	try {
		const loading = setList(lang);
		const timeout = Number.isFinite(waitMs) ? new Promise((resolve) => setTimeout(() => resolve(null), waitMs)) : null;
		const answer = await (timeout ? Promise.race([loading, timeout]) : loading);

		loading.catch(() => {});

		if (!answer) {
			return null;
		}

		const {data} = answer;
		const map = new Map();

		for (const serie of data || []) {
			for (const set of serie.sets || []) {
				map.set(set.id, {
					name: set.name,
					official: (set.cardCount && set.cardCount.official) || null,
					pocket: serie.id === 'tcgp',
					rank: set.releaseRank ?? null,
				});
			}
		}

		return map;
	}
	catch {
		return null;
	}
}

// The species names, or null when they are not here soon enough to wait for.
const namesSoon = (waitMs = 4000) => Promise.race([speciesNames().catch(() => null), new Promise((resolve) => setTimeout(() => resolve(null), waitMs))]);

// The cards of a catalog language by name, TCG Pocket left out.
async function briefsNamed(lang, name, number) {
	const params = new URLSearchParams({name});

	if (number) {
		params.set('localId', number);
	}

	const briefs = await fetchSearch(`${lang}/cards?${params}`);

	return (Array.isArray(briefs) ? briefs : []).filter((brief) => brief && brief.id && !isPocket(brief) && (!number || sameNumber(brief.localId, number)));
}

// The cards a name finds in `lang`'s catalog, as [{briefs, lang}], one per
// catalog asked (js/name-search.js):
//   - as typed, whole or in part, which TCGdex matches itself;
//   - in an Asian catalog, a name in Latin letters is a Pokémon's English
//     name, whole or in part, so its local names are asked for. fallback:
//     also the catalog its newer copies are kept on (Korean ones sit on the
//     Japanese records);
//   - when that finds nothing, the closest spelling of a Pokémon's name.
async function byName({name, number}, lang, fallback) {
	const row = languageRow(lang);
	const asian = Boolean(row && row.asian);

	if (asian && isLatin(name)) {
		const tables = await namesSoon();
		const species = findSpecies(name, tables && tables.en);
		const codes = species ? [lang, ...(fallback && row.fallback ? [row.fallback] : [])] : [];
		const asked = codes.map((code) => ({lang: code, name: eitherName(species.dex, tables[languageRow(code).names.table])})).filter((one) => one.name);

		if (asked.length) {
			const answers = await Promise.allSettled(asked.map((one) => briefsNamed(one.lang, one.name, number)));

			if (answers.every((answer) => answer.status === 'rejected')) {
				throw answers[0].reason;
			}

			return answers.map((answer, i) => ({briefs: (answer.value || []).filter((brief) => restFits(brief.name, species.rest)), lang: asked[i].lang, tables}));
		}
	}

	const briefs = await briefsNamed(lang, name, number);

	if (briefs.length || asian) {
		return [{briefs, lang}];
	}

	const tables = await namesSoon();
	const species = findSpecies(name, tables && tables.en);

	return [{briefs: species ? (await briefsNamed(lang, eitherName(species.dex, tables.en), number)).filter((brief) => restFits(brief.name, species.rest)) : [], lang}];
}

// shown: the name for a list, English first for an Asian print.
function result(brief, lang, sets, tables = null) {
	const setId = setIdOf(brief.id);
	const set = sets && setId ? sets.get(setId) : null;

	return {
		catalog: catalogFor(lang),
		id: brief.id,
		image: brief.image || null,
		lang,
		localId: brief.localId,
		name: brief.name,
		official: set ? set.official : null,
		rank: set ? set.rank : null,
		setId,
		setName: set ? set.name : null,
		shown: tables ? englishFirst(cardNames({lang, name: brief.name}, tables)) : brief.name,
	};
}

export class SearchHint extends Error {
	constructor(message) {
		super(message);
		this.name = 'SearchHint';
	}
}

// Searches the catalog of `lang` by name, number, or both. Returns
// {results, more}: up to SEARCH_LIMIT cards, newest set first when the set
// list is on the phone, and how many more matched. Searches are kept on the
// phone for a day, so one made once works offline. A name may be part of
// one, or misspelled (byName). fallback, for the scanner: see there, and the
// English cards come after an Asian card's own, and for any language that has
// none (Eric, 2026-12-24: "a more universal way"). An English card picked for
// a Korean copy then finds its own print (js/scan/asian-print.js).
export async function searchCards(text, lang, {fallback = false} = {}) {
	const query = parseQuery(text);
	const catalog = catalogFor(lang);

	if (query.cardId) {
		const found = await cardRecord(query.cardId, lang, catalog).catch(() => null);

		if (found) {
			const {card} = found;
			const sets = new Map([[card.set && card.set.id, {name: card.set && card.set.name, official: card.set && card.set.cardCount && card.set.cardCount.official}]]);

			return {more: 0, results: [result(card, lang, sets)]};
		}

		return {more: 0, results: []};
	}

	if (!query.name && !query.number) {
		throw new SearchHint('Type a card name or a number.');
	}

	if (!query.name && !query.total) {
		throw new SearchHint('Add the name or the set total to a number, for example "Pinsir 3" or "3/131".');
	}

	let results;

	if (query.name) {
		const row = languageRow(lang);
		const codes = [lang, ...(fallback && row && row.fallback ? [row.fallback] : [])];
		const [found, ...lists] = await Promise.all([byName(query, lang, fallback), ...codes.map((code) => setsById(code, 2500))]);

		results = found.flatMap((one) => one.briefs.map((brief) => result(brief, one.lang, lists[codes.indexOf(one.lang)], one.tables)));

	}
	else {
		// A number and a set total: the sets with that many official cards,
		// read one by one (cache first), and the card with that number in each.
		const sets = await setsById(lang);

		if (!sets) {
			throw new SearchHint('Searching by number needs the set list. Open Sets once with a connection, or search by name.');
		}

		const candidates = [...sets.entries()].filter(([, set]) => !set.pocket && set.official === query.total).slice(0, 12);

		const briefs = [];

		for (const [setId] of candidates) {
			try {
				const set = await importApi.setDetail(lang, setId);

				for (const card of (set && set.cards) || []) {
					if (sameNumber(card.localId, query.number)) {
						briefs.push(card);
					}
				}
			}
			catch {
				// A set not on the phone offline is skipped.
			}
		}

		results = briefs.map((brief) => result(brief, lang, sets));
	}

	if (query.total) {
		results = results.filter((card) => card.official === null || card.official === query.total);
	}

	results.sort((a, b) => (a.rank ?? Infinity) - (b.rank ?? Infinity) || compareNumbers(a.localId, b.localId));

	// The scanner: the English cards after a Korean, Japanese, or Chinese
	// card's own, and for any language that has none.
	const row = languageRow(lang);

	if (fallback && query.name && lang !== 'en' && (!results.length || (row && row.asian))) {
		const english = await searchCards(text, 'en').catch(() => ({results: []}));

		results = [...results, ...english.results];
	}

	return {more: Math.max(0, results.length - SEARCH_LIMIT), results: results.slice(0, SEARCH_LIMIT)};
}
