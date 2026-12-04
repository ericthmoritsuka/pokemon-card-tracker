// One search, filter, and sort bar for card lists (DESIGN.md section 11,
// "Filters and Sorting"). My Cards uses it first; the binder card picker,
// the scan tray, and the wishlist can take it as they are. Nothing here
// knows about a screen: the screen hands over its items and redraws when
// the bar says the choice changed.
//
// An item is one tile, with these fields (any may be missing; an item with
// no data for a filter simply does not match it):
//
//   key          unique within the list
//   name         the name shown, for sorting
//   search       searchKey()ed terms joined by "\n" (searchTextOf builds it)
//   dexIds       National Dex numbers ([] for Trainers and Energy); the dex
//                filter and "#25" or "#1-151" in the search read them
//   types        TCGdex energy types, in English: ["Fire"]
//   category     "Pokemon", "Trainer", or "Energy", as TCGdex writes them
//   setKey       "<catalog>|<set id>", since Asian catalogs reuse set IDs
//   setName      for the set filter's options
//   releaseDate  the set's, "YYYY-MM-DD"
//   number       the collector number
//   official     the set's printed total ("165" in "025/165"), when known
//   language     the copies' language code
//   rarity       TCGdex's English rarity
//   artist       the card's illustrator, as TCGdex writes it
//   unplaced     true when a copy is in no binder yet
//   stored       Map folded place name -> {name, count}: where the copies
//                are stored (js/collection.js placeFold)
//   unstored     how many copies are stored nowhere
//   conditions   Map condition (or NO_CONDITION) -> how many copies have it
//                (conditionsOf builds it)
//   favorite     true when a copy is a favorite
//   priced       false when a copy has no price
//   catalogPicture  false when the catalog has no picture of the card
//   photo        false when no front photo of the card is kept
//   price        the tile's value in reais, or null
//   newest, oldest  ISO times the copies were added
//
// The choice (search text aside) is remembered per screen in localStorage,
// so My Cards opens as it was left. On a phone the filters open in a bottom
// sheet, and the Filters button counts the active ones.

import {h} from './dom.js';
import {REGIONS} from './checklists.js';
import {cleanPlace, placeFold} from './collection.js';
import {htmlLang, isAsian, languageLabel} from './languages.js';
import {searchKey} from './names.js';
import {closest, makeMatcher} from './search-match.js';
import {closeOnBackdrop} from './sheet.js';
import {CONDITIONS} from './stats.js';
import {ENERGIES} from './themes.js';

// ------------------------------------------------------------- choices

export const REGION_OPTIONS = REGIONS.map((region) => ({...region, label: `${region.name} (Gen ${region.generation})`}));

export const CATEGORIES = [
	{label: 'Pokémon', value: 'Pokemon'},
	{label: 'Trainer', value: 'Trainer'},
	{label: 'Energy', value: 'Energy'},
];

export const PRICE_STATES = [
	{label: 'Priced', value: 'priced'},
	{label: 'No price', value: 'unpriced'},
];

// Whether a card has no picture at all: no photo, no catalog picture, and
// no international twin's picture standing in.
const pictureless = (item) => item.photo === false && item.catalogPicture === false && item.twinPicture !== true;

// The Pictures filter's choices (Eric, 2026-11-18).
export const PICTURE_STATES = [
	{label: 'No photo', value: 'nophoto'},
	{label: 'No catalog picture', value: 'nocatalog'},
	{label: 'Needs a photo', value: 'needsphoto'},
];

// Short labels, so the sort fits beside the buttons at 360 px untruncated.
export const SORTS = [
	{label: 'Newest', long: 'Newest added first', value: 'newest'},
	{label: 'Oldest', long: 'Oldest added first', value: 'oldest'},
	{label: 'Name', long: 'Name, A to Z', value: 'name'},
	{label: 'Pokédex', long: 'Pokédex number', value: 'dex'},
	{label: 'Set', long: 'Set and number, newest set first', value: 'set'},
	{label: 'Price', long: 'Price, highest first', value: 'price'},
	// The binder card pickers' set order (Eric, 2026-11-06): a binder fills
	// from the oldest set, so My Cards does not offer it.
	{label: 'Set', long: 'Set and number, oldest set first', value: 'setOld'},
];

// What a bar offers when the screen names no sorts: all but setOld, whose
// label My Cards' newest-first Set already uses.
const DEFAULT_SORTS = SORTS.map((option) => option.value).filter((value) => value !== 'setOld');

// Every filter the bar knows, in the order the sheet shows them: the ones
// reached for most first, set and language (design review 2, 2026-11-20:
// the sheet opened on region and Pokédex number). dex is a Pokédex number
// range, kept as "<from>-<to>" ("25-25" for one number).
export const FILTERS = ['set', 'language', 'rarity', 'type', 'category', 'region', 'dex', 'artist', 'price', 'picture', 'storage', 'condition', 'unplaced', 'favorite'];

// The filters that are a checkbox, not a choice.
export const BOOLEAN_FILTERS = ['unplaced', 'favorite'];

// The filters that hold several values at once, a card fitting any of them
// (Eric, 2026-11-26: "more than one set at the same time"); each filter
// still narrows the others. The rest hold one: a Pokédex range, a price or
// picture state, or a checkbox.
// The sheet's note while card details download (detailsPending).
export const DETAILS_NOTE = 'Regions, Pokédex numbers, types, categories, rarities, and artists fill in as card details download. Cards without them do not match those filters yet.';

export const MULTI_FILTERS = ['set', 'language', 'rarity', 'type', 'category', 'region', 'artist', 'storage', 'condition'];

export const emptyFilters = () => ({artist: [], category: [], condition: [], dex: '', favorite: false, language: [], picture: '', price: '', rarity: [], region: [], set: [], storage: [], type: [], unplaced: false});

// A filter's values as a list: a multi filter's own, or one value as a list
// of one ("" is none), so a collection rule can still pass a single value.
const filterValues = (value) => (Array.isArray(value) ? value : value ? [value] : []);

// Whether a filter's value narrows the list: an empty list does not.
export const filterOn = (value) => (Array.isArray(value) ? value.length > 0 : Boolean(value));

// The Stored in filter's values: "place:<name>" for a place, matched
// whatever its case, and NOT_STORED for copies stored nowhere.
export const NOT_STORED = 'none';

export const placeValue = (name) => `place:${cleanPlace(name)}`;

const placeOfValue = (value) => (String(value).startsWith('place:') ? String(value).slice(6) : null);

// The copies of a tile the Stored in filter means: all of them with no
// filter, else those stored in one of its places, or stored nowhere when it
// holds Not set. value is one value or a list of them.
export function storedEntries(entries, value) {
	const values = filterValues(value);

	if (!values.length) {
		return entries;
	}

	const nowhere = values.includes(NOT_STORED);
	const folds = new Set(values.filter((one) => one !== NOT_STORED).map((one) => placeFold(placeOfValue(one))));

	return entries.filter((entry) => (cleanPlace(entry.storage) ? folds.has(placeFold(entry.storage)) : nowhere));
}

// The Condition filter (Eric, 2026-12-04): the five conditions of the copy
// sheet, and NO_CONDITION for copies with none, so the older copies v143
// left unset can be found, selected, and set in one go. Like Stored in, it
// counts copies, not tiles.
export const NO_CONDITION = 'none';

const conditionValue = (entry) => (CONDITIONS.includes(entry.condition) ? entry.condition : NO_CONDITION);

// An item's conditions, from its copies.
export function conditionsOf(entries) {
	const conditions = new Map();

	for (const entry of entries) {
		const value = conditionValue(entry);

		conditions.set(value, (conditions.get(value) || 0) + 1);
	}

	return {conditions};
}

// The copies of a tile the Condition filter means: all of them with no
// filter, else those in one of its conditions. value is one or a list.
export function conditionEntries(entries, value) {
	const values = filterValues(value);

	return values.length ? entries.filter((entry) => values.includes(conditionValue(entry))) : entries;
}

// An item's stored and unstored, from its copies.
export function storageOf(entries) {
	const stored = new Map();
	let unstored = 0;

	for (const entry of entries) {
		const name = cleanPlace(entry.storage);

		if (!name) {
			unstored++;
			continue;
		}

		const fold = placeFold(name);
		const old = stored.get(fold);

		stored.set(fold, {count: (old ? old.count : 0) + 1, name: old ? old.name : name});
	}

	return {stored, unstored};
}

export const MAX_DEX = REGIONS[REGIONS.length - 1].last;

const dexNumber = (value) => {
	const n = Number.parseInt(String(value ?? '').replace(/^#/, ''), 10);

	return Number.isInteger(n) && n >= 1 && n <= MAX_DEX ? n : null;
};

// A Pokédex range from two typed numbers: either alone means that one
// number ("25" to nothing is 25 to 25), and a reversed pair is turned round.
// "" when neither is a Dex number.
export function dexRangeValue(from, to) {
	const a = dexNumber(from);
	const b = dexNumber(to);

	if (a === null && b === null) {
		return '';
	}

	const low = Math.min(a ?? b, b ?? a);
	const high = Math.max(a ?? b, b ?? a);

	return `${low}-${high}`;
}

// {from, to} from a dex filter value, or null.
export function dexRange(value) {
	const match = /^(\d+)-(\d+)$/.exec(String(value || ''));

	if (!match) {
		return null;
	}

	const from = dexNumber(match[1]);
	const to = dexNumber(match[2]);

	return from !== null && to !== null && from <= to ? {from, to} : null;
}

export const dexLabel = ({from, to}) => (from === to ? `Pokédex #${from}` : `Pokédex #${from} to #${to}`);

// A card with several Dex numbers (a TAG TEAM) fits when any of them does;
// one with none (a Trainer, an Energy, or details not read yet) never does.
export const inDexRange = (item, {from, to}) => (item.dexIds || []).some((n) => n >= from && n <= to);

export const regionOf = (n) => REGION_OPTIONS.find((region) => n >= region.first && n <= region.last) || null;

export const regionsOf = (dexIds) => [...new Set((dexIds || []).map((n) => regionOf(n)).filter(Boolean).map((region) => region.id))];

// ------------------------------------------------------------ searching

// Every text a tile can be found by, folded once when the list is built so
// a keystroke over 1,600 tiles is a few string searches each.
// Each text's words are kept as lines of their own too, so a typo can be
// forgiven word by word (js/search-match.js); a word is a substring of its
// text, so exact matches are the same as before.
export const searchTextOf = (texts) => [...new Set(texts.filter(Boolean).flatMap((text) => [text, ...String(text).split(/\s+/)]).map(searchKey))].filter(Boolean).join('\n');

// A query in parts: {words, dex, printed}. "#25", "#025", and "#1-151" are
// Pokédex numbers and ranges (dex, as {from, to}); "025/165" is a number as
// the card prints it, over its set's total (printed, as {number, total}),
// so it finds the 151 card and not #025 of every set (a QA pass, v94:
// "025/165" ignored "/165" and found six sets' #025); "GG44/GG70" carries a
// subset's letters on both sides. Every other word is folded the same way
// as the terms, and "25" and "025" look for the collector number. "#TG10"
// is a number too, with the "#" dropped.
export function parseQuery(text) {
	const words = [];
	const dex = [];
	const printed = [];

	for (const raw of String(text || '').split(/\s+/)) {
		const range = /^#(\d{1,4})(?:-#?(\d{1,4}))?$/.exec(raw);

		if (range) {
			const value = dexRange(dexRangeValue(range[1], range[2] ?? range[1]));

			// "#0" or "#2000" can be no Pokémon, so nothing matches it.
			dex.push(value || {from: 0, to: -1});
			continue;
		}

		const over = /^([a-z]*\d+)\/[a-z]*(\d+)$/.exec(searchKey(raw.replace(/^#/, '')));

		if (over) {
			printed.push({number: over[1], total: over[2]});
			continue;
		}

		const word = searchKey(raw.replace(/^#/, '').replace(/\/.*$/, ''));

		if (word) {
			words.push(word);
		}
	}

	return {dex, printed, words};
}

// A collector number to compare: "025" is "25", and "TG05" is "tg5".
const numberKey = (value) => {
	const match = /^(\D*)0*(\d+)$/.exec(String(value ?? '').trim().toLowerCase());

	return match ? `${match[1]}${match[2]}` : String(value ?? '').trim().toLowerCase();
};

// Whether an item is the number as printed: its collector number, and its
// set's total when the record knows it (a card whose total is not known is
// found by its number alone, as the Sets tab's card search does). An item
// with no number field is found by the number in its search text, as before.
export const matchesPrinted = (item, {number, total}) => (item.number ? numberKey(item.number) === numberKey(number) : (item.search || '').includes(number))
	&& (!Number(item.official) || Number(item.official) === Number(total));

export const queryWords = (text) => parseQuery(text).words;

export const matchesWords = (item, words) => words.every((word) => (item.search || '').includes(word));

// An item's letters-only search lines, split once per search text.
const tokenCache = new WeakMap();

function tokensOfItem(item) {
	const search = item.search || '';
	const held = tokenCache.get(item);

	if (held && held.search === search) {
		return held.tokens;
	}

	const tokens = search.split('\n').filter((line) => /^[a-z]+$/.test(line));

	tokenCache.set(item, {search, tokens});

	return tokens;
}

export const matchesQuery = (item, {dex, printed = [], words}) => matchesWords(item, words)
	&& dex.every((range) => inDexRange(item, range))
	&& printed.every((one) => matchesPrinted(item, one));

// The edits that make an item match with typos forgiven (js/search-match.js).
const queryEdits = (item, {dex, printed = []}, matcher) => (dex.every((range) => inDexRange(item, range)) && printed.every((one) => matchesPrinted(item, one))
	? matcher.edits(item.search || '', tokensOfItem(item))
	: Infinity);

// --------------------------------------------------------- filter, sort

const matchers = {
	artist: (item, value) => item.artist === value,
	category: (item, value) => item.category === value,
	condition: (item, value) => Boolean(item.conditions) && (item.conditions.get(value) || 0) > 0,
	favorite: (item, value) => !value || item.favorite === true,
	dex: (item, value) => {
		const range = dexRange(value);

		return Boolean(range) && inDexRange(item, range);
	},
	language: (item, value) => item.language === value,
	price: (item, value) => (value === 'unpriced' ? item.priced === false : item.priced === true),
	// Pictures (Eric, 2026-11-18): no photo of yours; no catalog picture; or
	// no picture at all, the cards to photograph so the scanner learns them
	// (js/scan/photo-prints.js). A card shown with its international twin's
	// picture has one: a Korean Nitro Fire Energy shows the English print's
	// (Eric, 2026-11-18: "showing in the needs a photo but they have photos").
	picture: (item, value) => (value === 'nophoto' ? item.photo === false
		: value === 'nocatalog' ? item.catalogPicture === false
			: value === 'needsphoto' ? pictureless(item)
				: true),
	rarity: (item, value) => item.rarity === value,
	region: (item, value) => regionsOf(item.dexIds).includes(value),
	set: (item, value) => item.setKey === value,
	storage: (item, value) => (value === NOT_STORED
		? item.unstored > 0
		: Boolean(item.stored) && item.stored.has(placeFold(placeOfValue(value)))),
	type: (item, value) => (item.types || []).includes(value),
	unplaced: (item, value) => !value || item.unplaced === true,
};

export function applyFilters(items, {filters = emptyFilters(), query = ''} = {}) {
	const parsed = parseQuery(query);
	const searching = parsed.words.length || parsed.dex.length || parsed.printed.length;
	const active = FILTERS.filter((kind) => filterOn(filters[kind]));
	// A multi filter fits when any of its values does.
	const fits = (item, kind) => (MULTI_FILTERS.includes(kind)
		? filterValues(filters[kind]).some((value) => matchers[kind](item, value))
		: matchers[kind](item, filters[kind]));

	const filtered = items.filter((item) => active.every((kind) => fits(item, kind)));
	const found = searching ? filtered.filter((item) => matchesQuery(item, parsed)) : filtered;

	// Typos forgiven only when nothing matches as typed (js/search-match.js),
	// so a search that works never gains surprise extras.
	if (found.length || !parsed.words.length) {
		return found;
	}

	const matcher = makeMatcher(parsed.words);

	return matcher.forgiving ? closest(filtered, (item) => queryEdits(item, parsed, matcher)) : found;
}

const collator = new Intl.Collator('en', {numeric: true, sensitivity: 'base'});
const text = (value) => String(value ?? '');
const firstDex = (item) => (item.dexIds && item.dexIds.length ? Math.min(...item.dexIds) : Infinity);

const byName = (a, b) => collator.compare(text(a.name), text(b.name)) || text(a.language).localeCompare(text(b.language));

const byNumber = (a, b) => collator.compare(text(a.number), text(b.number));

const bySet = (a, b) => text(b.releaseDate).localeCompare(text(a.releaseDate))
	|| text(a.setKey).localeCompare(text(b.setKey))
	|| byNumber(a, b);

// Oldest set first, a set with no release date last, then the set ID and
// the collector number, read as numbers ("2" before "10", "TG05" before
// "TG10"), as binder rules order sets (js/binder-rules.js).
function byOldSet(a, b) {
	return Number(!a.releaseDate) - Number(!b.releaseDate)
		|| text(a.releaseDate).localeCompare(text(b.releaseDate))
		|| collator.compare(text(a.setKey), text(b.setKey))
		|| byNumber(a, b);
}

const SORTERS = {
	// The same number (Pikachu in many sets) by the oldest set; no number
	// (a Trainer or an Energy) last, by name.
	dex: (a, b) => {
		const first = firstDex(a);
		const other = firstDex(b);

		if (first !== other) {
			return first < other ? -1 : 1;
		}

		return (first === Infinity ? 0 : byOldSet(a, b)) || byName(a, b);
	},
	name: byName,
	newest: (a, b) => text(b.newest).localeCompare(text(a.newest)),
	oldest: (a, b) => text(a.oldest).localeCompare(text(b.oldest)),
	// Unknown prices last, never counted as zero.
	price: (a, b) => (b.price ?? -1) - (a.price ?? -1) || byName(a, b),
	set: bySet,
	setOld: (a, b) => byOldSet(a, b) || byName(a, b),
};

export const sortItems = (items, sort) => [...items].sort(SORTERS[sort] || SORTERS.newest);

// The options each filter offers for these items, with how many tiles each
// holds: {region: [{value, label, count}], ...}. Only what the list holds is
// offered, but for Stored in: it counts copies, not tiles, and offers every
// saved place (places, names), with none stored there too, then Not set.
export function filterOptions(items, {places = []} = {}) {
	const count = (map, value, label, extra = {}) => {
		if (value === null || value === undefined || value === '') {
			return;
		}

		const old = map.get(value);

		map.set(value, {count: (old ? old.count : 0) + 1, label, value, ...extra});
	};
	const maps = {artist: new Map(), category: new Map(), language: new Map(), rarity: new Map(), region: new Map(), set: new Map(), type: new Map()};
	const stored = new Map(places.map((name) => [placeFold(name), {count: 0, name: cleanPlace(name)}]));
	let unstored = 0;
	const conditions = new Map();
	let unplaced = 0;
	let favorite = 0;
	let unpriced = 0;
	let priced = 0;
	let noPhoto = 0;
	let noCatalog = 0;
	let needsPhoto = 0;

	for (const item of items) {
		for (const id of regionsOf(item.dexIds)) {
			count(maps.region, id, id);
		}

		for (const type of item.types || []) {
			count(maps.type, type, type);
		}

		count(maps.category, item.category, item.category);
		count(maps.set, item.setKey, item.setName || item.setKey, {releaseDate: item.releaseDate || ''});
		count(maps.language, item.language, languageLabel(item.language));
		count(maps.rarity, item.rarity, item.rarity);
		count(maps.artist, item.artist, item.artist);
		for (const [fold, place] of item.stored || []) {
			const old = stored.get(fold);

			stored.set(fold, {count: (old ? old.count : 0) + place.count, name: old ? old.name : place.name});
		}

		unstored += item.unstored || 0;

		for (const [value, n] of item.conditions || []) {
			conditions.set(value, (conditions.get(value) || 0) + n);
		}

		unplaced += item.unplaced === true ? 1 : 0;
		favorite += item.favorite === true ? 1 : 0;
		unpriced += item.priced === false ? 1 : 0;
		priced += item.priced === true ? 1 : 0;

		const photo = item.photo;

		noPhoto += photo === false ? 1 : 0;
		noCatalog += item.catalogPicture === false ? 1 : 0;
		needsPhoto += pictureless(item) ? 1 : 0;
	}

	const inOrder = (map, order) => order.filter((option) => map.has(option.value)).map((option) => ({...map.get(option.value), label: option.label}));

	return {
		artist: [...maps.artist.values()].sort((a, b) => collator.compare(a.label, b.label)),
		category: inOrder(maps.category, CATEGORIES),
		language: [...maps.language.values()].sort((a, b) => b.count - a.count),
		// Every choice stays listed, at 0 too: "Needs a photo" at 0 says the
		// scanner can learn every card.
		picture: PICTURE_STATES.map((option) => ({...option, count: {needsphoto: needsPhoto, nocatalog: noCatalog, nophoto: noPhoto}[option.value]})),
		price: [{count: priced, label: 'Priced', value: 'priced'}, {count: unpriced, label: 'No price', value: 'unpriced'}].filter((option) => option.count),
		rarity: [...maps.rarity.values()].sort((a, b) => collator.compare(a.label, b.label)),
		region: inOrder(maps.region, REGION_OPTIONS.map((region) => ({label: region.label, value: region.id}))),
		set: [...maps.set.values()].sort((a, b) => b.releaseDate.localeCompare(a.releaseDate) || collator.compare(a.label, b.label)),
		storage: [
			...[...stored.values()].filter((place) => place.name)
				.sort((a, b) => b.count - a.count || collator.compare(a.name, b.name))
				.map((place) => ({count: place.count, label: place.name, value: placeValue(place.name)})),
			...(unstored ? [{count: unstored, label: 'Not set', value: NOT_STORED}] : []),
		],
		// Best first, then Not set: the copies still to review.
		condition: [...CONDITIONS, NO_CONDITION].filter((value) => conditions.get(value))
			.map((value) => ({count: conditions.get(value), label: value === NO_CONDITION ? 'Not set' : value, value})),
		type: inOrder(maps.type, ENERGIES.map((energy) => ({label: energy.name, value: energy.name}))),
		favorite,
		unplaced,
	};
}

export const activeFilters = (filters) => FILTERS.filter((kind) => filters && filterOn(filters[kind]));

// The active filters one value each, {kind, value}, in FILTERS order: two
// sets are two, each with its own chip.
const activeValues = (filters) => activeFilters(filters).flatMap((kind) => (MULTI_FILTERS.includes(kind)
	? filters[kind].map((value) => ({kind, value}))
	: [{kind, value: filters[kind]}]));

// ---------------------------------------------------------- remembering

function readChoice(storageKey, legacy) {
	let saved = null;

	try {
		saved = storageKey ? JSON.parse(localStorage.getItem(storageKey) || 'null') : null;
	}
	catch {
		saved = null;
	}

	if (!saved || typeof saved !== 'object') {
		saved = legacy ? legacy() : null;
	}

	const sort = saved && SORTS.some((option) => option.value === saved.sort) ? saved.sort : null;

	return {filters: cleanFilters(saved && saved.filters), sort};
}

// Every filter, off unless raw turns it on with a value of the right kind.
// A multi filter saved before it held several values, one string, becomes
// a list of one, so nobody loses the set they had chosen.
export function cleanFilters(raw) {
	const filters = emptyFilters();

	for (const kind of FILTERS) {
		const value = raw && typeof raw === 'object' ? raw[kind] : undefined;

		if (BOOLEAN_FILTERS.includes(kind)) {
			filters[kind] = value === true;
		}
		else if (MULTI_FILTERS.includes(kind)) {
			filters[kind] = [...new Set(filterValues(value).filter((one) => typeof one === 'string' && one))];
		}
		else if (typeof value === 'string') {
			filters[kind] = value;
		}
	}

	return filters;
}

function writeChoice(storageKey, state) {
	if (!storageKey) {
		return;
	}

	try {
		localStorage.setItem(storageKey, JSON.stringify({filters: state.filters, sort: state.sort}));
	}
	catch {
		// The choice lasts for this visit only.
	}
}

// My Cards' saved choice (js/cards-view.js).
export const MY_CARDS_CHOICE = 'cardTracker.cardsChoice';

// ------------------------------------------------------------------ bar

const SEARCH_DELAY_MS = 120;

let barCount = 0;

// The bar. Options:
//   id          prefix for the controls' ids ("cards" gives #cards-search)
//   storageKey  where the choice is remembered (none: for this bar only)
//   search      false when the screen keeps its own search field (a binder
//               picker); the bar then shows no search, and an empty sorts
//               list shows no sort
//   narrowed    () => true when the screen's own search or source narrows
//               the list, so Clear all shows
//   onClearAll  () => {} run by Clear all, to clear the screen's own too
//   countShown  (state) => how many cards the screen shows, for the sheet's
//               Show button (default: the bar's items the choice leaves)
//   filters     which of FILTERS to offer (default all)
//   sorts       which SORTS values to offer, in that order (default all
//               but setOld)
//   sort        the default sort
//   sortPrefix  put before each sort's label ("Sort: "), where the select
//               could read as a filter
//   legacy      () => {filters, sort} read when nothing is saved yet
//   query       the search text to start with (Back from a card page)
//   preset      filters for this visit only, every other filter off: the
//               binders' "N owned cards not in any binder" opens
//               cards/unplaced with Not in a binder on. The saved choice's
//               filters are neither shown nor written, before or after a
//               change, so the person's own come back on the next visit
//               (v86 review: the link wrote over them); a sort picked here
//               is saved, beside the saved filters
//   extra       nodes placed after the Filters button (My Cards' Value)
//   beside      nodes for the search's own line, after Filters, which then
//               leaves the sort's line for the sort and extra (My Cards'
//               Select, its sort and View on the line under it)
//   below       nodes after the sort's line and before the chips (My
//               Cards' tools and count)
//   clearChip   false when the screen offers Clear all itself (My Cards, in
//               its count line); the chips then show the filters alone
//   placeholder the search field's hint
//   onChange(state, reason)  reason is 'query', 'filter', or 'sort'
// Returns {element, state, setItems(items), setPlaces(names),
// setFilter(kind, value), clearFilters(), clearAll(), openSheet(), refresh(),
// destroy()}.
export function filterBar({
	beside = null,
	below = [],
	clearChip = true,
	countShown = null,
	// (items) => whether to say that card details are still downloading;
	// by default, while no item has them yet.
	detailsPending = null,
	extra = [],
	// Pictures needs items that say whether they have a photo and a catalog
	// picture (js/cards-view.js does), so a screen asks for it by name, and
	// Condition needs items carrying conditionsOf (2026-12-04).
	filters: offered = FILTERS.filter((kind) => kind !== 'picture' && kind !== 'condition'),
	id = `fb${++barCount}`,
	legacy = null,
	narrowed: outsideNarrowed = () => false,
	onChange = () => {},
	onClearAll = () => {},
	placeholder = 'Search my cards',
	preset = null,
	query = '',
	search: ownSearch = true,
	sort: defaultSort = 'newest',
	sortPrefix = '',
	sorts: sortValues = DEFAULT_SORTS,
	storageKey,
}) {
	const saved = readChoice(storageKey, legacy);
	const state = {
		filters: preset ? cleanFilters(preset) : saved.filters,
		query: String(query || ''),
		sort: saved.sort && sortValues.includes(saved.sort) ? saved.sort : defaultSort,
	};
	let items = [];
	// The saved storage places, offered even when no copy is stored there.
	let places = [];
	let searchTimer = null;

	for (const kind of FILTERS) {
		if (!offered.includes(kind)) {
			state.filters[kind] = emptyFilters()[kind];
		}
	}

	const changed = (reason) => {
		if (preset) {
			// The saved filters as they are now (another tab may have
			// changed them), with this visit's sort.
			if (reason === 'sort') {
				writeChoice(storageKey, {filters: readChoice(storageKey, legacy).filters, sort: state.sort});
			}
		}
		else if (reason !== 'query') {
			writeChoice(storageKey, state);
		}

		drawChips();
		onChange(state, reason);
	};

	const search = h('input', {
		'aria-label': placeholder,
		autocomplete: 'off',
		class: 'search fb-search',
		enterkeyhint: 'search',
		id: `${id}-search`,
		placeholder,
		type: 'search',
		value: state.query,
	});

	search.addEventListener('input', () => {
		clearTimeout(searchTimer);
		searchTimer = setTimeout(() => {
			state.query = search.value;
			changed('query');
		}, SEARCH_DELAY_MS);
	});
	search.addEventListener('keydown', (event) => {
		if (event.key === 'Enter') {
			search.blur();
		}
	});

	const sortSelect = h('select', {'aria-label': 'Sort cards', class: 'fb-sort', id: `${id}-sort`, onchange: () => {
		state.sort = sortSelect.value;
		changed('sort');
	}}, sortValues.map((value) => SORTS.find((option) => option.value === value)).filter(Boolean).map((option) => h('option', {title: option.long, value: option.value}, `${sortPrefix}${option.label}`)));

	sortSelect.value = state.sort;

	// "Filters · 2" while two are on (design review 2, 2026-11-20): words on
	// the button, not a colored disc; the button's name says "2 active".
	const countBadge = h('span', {'aria-hidden': 'true', class: 'fb-count', hidden: true});
	const filterButton = h('button', {'aria-haspopup': 'dialog', class: 'small fb-open', id: `${id}-filters`, onclick: () => openSheet(), type: 'button'}, 'Filters', countBadge);
	const chips = h('div', {'aria-label': 'Active filters', class: 'fb-chips', hidden: true, role: 'group'});
	const top = beside && ownSearch ? h('div', {class: 'fb-top'}, search, filterButton, ...beside) : null;
	const element = h('div', {class: top ? 'fb fb-lines' : 'fb'},
		top || (ownSearch ? search : null),
		h('div', {class: 'fb-row'},
			sortValues.length ? h('span', {class: 'select-wrap fb-sort-wrap'}, sortSelect) : null,
			top ? null : filterButton,
			...extra
		),
		...below,
		chips
	);

	// --------------------------------------------------- the active chips

	const labelOf = (kind, value) => {
		if (kind === 'favorite') {
			return 'Favorites';
		}

		if (kind === 'unplaced') {
			return 'Not in a binder';
		}

		if (kind === 'region') {
			const region = REGION_OPTIONS.find((option) => option.id === value);

			return region ? region.label : value;
		}

		if (kind === 'dex') {
			const range = dexRange(value);

			return range ? dexLabel(range) : value;
		}

		if (kind === 'category') {
			return (CATEGORIES.find((option) => option.value === value) || {label: value}).label;
		}

		if (kind === 'price') {
			return (PRICE_STATES.find((option) => option.value === value) || {label: value}).label;
		}

		if (kind === 'picture') {
			return (PICTURE_STATES.find((option) => option.value === value) || {label: value}).label;
		}

		if (kind === 'language') {
			return languageLabel(value);
		}

		if (kind === 'storage') {
			return value === NOT_STORED ? 'Stored in: not set' : `Stored in ${placeOfValue(value) || value}`;
		}

		if (kind === 'condition') {
			return value === NO_CONDITION ? 'Condition: not set' : value;
		}

		if (kind === 'set') {
			const item = items.find((one) => one.setKey === value);

			return (item && item.setName) || value.slice(value.indexOf('|') + 1);
		}

		return value;
	};

	// One chip per value, so two sets are two chips and either goes alone;
	// the Filters button counts the chips.
	function drawChips() {
		const active = activeValues(state.filters);

		countBadge.hidden = !active.length;
		countBadge.textContent = ` · ${active.length}`;
		filterButton.setAttribute('aria-label', active.length ? `Filters, ${active.length} active` : 'Filters');
		// Clear all shows whenever anything narrows the list, the search too.
		const narrowed = active.length > 0 || state.query.trim() !== '' || Boolean(outsideNarrowed());

		chips.hidden = clearChip ? !narrowed : !active.length;
		chips.replaceChildren(...[
			...active.map(({kind, value}) => h('button', {
				'aria-label': `Remove filter ${labelOf(kind, value)}`,
				class: 'chip fb-chip',
				'data-filter': kind,
				'data-value': MULTI_FILTERS.includes(kind) ? value : null,
				onclick: () => dropValue(kind, value),
				type: 'button',
			}, h('span', {lang: langOf(kind, value)}, labelOf(kind, value)), h('span', {'aria-hidden': 'true', class: 'fb-chip-x'}, '×'))),
			narrowed && clearChip ? h('button', {class: 'chip fb-clear', onclick: clearAll, type: 'button'}, 'Clear all') : null,
		].filter(Boolean));
	}

	// ----------------------------------------------------------- the sheet

	let sheet = null;
	let sheetBody = null;
	let showButton = null;

	// A multi filter takes a list, or one value as a list of one.
	function setFilter(kind, value) {
		state.filters[kind] = BOOLEAN_FILTERS.includes(kind) ? value === true
			: MULTI_FILTERS.includes(kind) ? cleanFilters({[kind]: value})[kind]
				: String(value || '');
		changed('filter');
		drawSheet();
	}

	// A multi filter's value in or out, the others kept.
	function toggleValue(kind, value) {
		const now = state.filters[kind];

		setFilter(kind, now.includes(value) ? now.filter((one) => one !== value) : [...now, value]);
	}

	// A chip's value off: the one value of a multi filter, or the filter.
	function dropValue(kind, value) {
		if (MULTI_FILTERS.includes(kind)) {
			setFilter(kind, state.filters[kind].filter((one) => one !== value));
		}
		else {
			setFilter(kind, BOOLEAN_FILTERS.includes(kind) ? false : '');
		}
	}

	function clearFilters() {
		state.filters = emptyFilters();
		changed('filter');
		drawSheet();
	}

	// The Clear all chip: every filter and the search text. Saved like a
	// filter change (not on a preset visit, whose filters are its own), then
	// told as a search change so the list forgets the query.
	function clearAll() {
		clearTimeout(searchTimer);
		search.value = '';
		state.query = '';
		state.filters = emptyFilters();

		if (!preset) {
			writeChoice(storageKey, state);
		}

		onClearAll();
		changed('query');
		drawSheet();
	}

	// A set from an Asian catalog is named in its own script, so its option
	// and the chosen text carry that lang for the font (the set key starts
	// with the catalog).
	const langOf = (kind, value) => {
		const catalog = kind === 'set' && value ? value.slice(0, value.indexOf('|')) : '';

		return isAsian(catalog) ? htmlLang(catalog) : null;
	};

	// The sheet's selects show their choice in a text that wraps, laid over
	// the select itself: a native select cuts its text to one line, which hid
	// most of a long Japanese or Korean set name at 360 px (Q-05 in
	// plans/audit-qa.md). The select stays the control under the finger and
	// for screen readers; the text is only what the closed select shows.
	const select = (kind, label, anyText, options) => {
		const shown = h('span', {'aria-hidden': 'true', class: 'fb-select-text'});
		const showChoice = () => {
			const option = control.selectedOptions[0];

			shown.textContent = option ? option.textContent : '';
			shown.toggleAttribute('lang', Boolean(option && option.lang));

			if (option && option.lang) {
				shown.lang = option.lang;
			}
		};
		const control = h('select', {id: `${id}-f-${kind}`, oninput: showChoice, onchange: () => setFilter(kind, control.value)},
			h('option', {value: ''}, anyText),
			options.map((option) => h('option', {lang: langOf(kind, option.value), value: option.value}, `${option.label} (${option.count.toLocaleString('en-US')})`))
		);

		// A remembered choice the list no longer holds still shows, so it can
		// be cleared from here as well as from its chip.
		if (state.filters[kind] && !options.some((option) => option.value === state.filters[kind])) {
			control.append(h('option', {lang: langOf(kind, state.filters[kind]), value: state.filters[kind]}, `${labelOf(kind, state.filters[kind])} (0)`));
		}

		control.value = state.filters[kind];
		showChoice();

		return h('div', {class: 'fb-field', 'data-filter': kind},
			h('label', {for: control.id}, label),
			h('span', {class: 'select-wrap fb-select'}, control, shown)
		);
	};

	// A multi filter's select adds a value: it lists the values not chosen
	// yet, under "Any set" until one is, then "Add another set", and the ones
	// chosen sit under it as chips, each removed with a tap. The select itself
	// always shows its first line, so it reads the same with any number on.
	const multiSelect = (kind, label, anyText, addText, options) => {
		const chosen = state.filters[kind];
		const first = chosen.length ? addText : anyText;
		const control = h('select', {id: `${id}-f-${kind}`, onchange: () => {
			if (control.value) {
				toggleValue(kind, control.value);
			}
		}},
		h('option', {value: ''}, first),
		options.filter((option) => !chosen.includes(option.value)).map((option) => h('option', {lang: langOf(kind, option.value), value: option.value}, `${option.label} (${option.count.toLocaleString('en-US')})`))
		);

		control.value = '';

		// A remembered value the list no longer holds still shows, at 0, so
		// it can be removed here as well as from its chip.
		const countOf = (value) => (options.find((option) => option.value === value) || {count: 0}).count;
		const picked = chosen.length
			? h('div', {'aria-label': `${label} chosen`, class: 'fb-picked', role: 'group'},
				chosen.map((value) => h('button', {
					'aria-label': `Remove ${labelOf(kind, value)}`,
					class: 'chip fb-picked-chip',
					'data-value': value,
					onclick: () => toggleValue(kind, value),
					type: 'button',
				},
				h('span', {lang: langOf(kind, value)}, `${labelOf(kind, value)} (${countOf(value).toLocaleString('en-US')})`),
				h('span', {'aria-hidden': 'true', class: 'fb-chip-x'}, '×'))))
			: null;

		return h('div', {class: 'fb-field', 'data-filter': kind},
			h('label', {for: control.id}, label),
			h('span', {class: 'select-wrap fb-select'}, control, h('span', {'aria-hidden': 'true', class: 'fb-select-text'}, first)),
			picked
		);
	};

	// The short lists as buttons: the energy types with their theme colors,
	// and the categories. Each button turns its value on or off, so two
	// types can be on at once; Any turns them all off.
	const choices = (kind, label, options, swatch = null) => h('fieldset', {class: `fb-field fb-choices fb-${kind}`, 'data-filter': kind},
		h('legend', null, label),
		h('div', {class: 'fb-choice-row'},
			[{count: null, label: 'Any', value: ''}, ...options].map((option) => h('button', {
				'aria-pressed': String(option.value === '' ? !state.filters[kind].length : state.filters[kind].includes(option.value)),
				class: 'chip fb-choice',
				'data-value': option.value,
				onclick: () => (option.value === '' ? setFilter(kind, []) : toggleValue(kind, option.value)),
				type: 'button',
			},
			swatch && option.value ? h('span', {'aria-hidden': 'true', class: 'fb-swatch', style: `--swatch: ${swatch(option.value)}`}) : null,
			h('span', null, option.label),
			option.count === null ? null : h('span', {class: 'fb-choice-count'}, option.count.toLocaleString('en-US'))))
		)
	);

	// The Pokédex range: two numbers, applied when one is left (change), so
	// typing "151" does not redraw the sheet at "1" and "15".
	function dexField() {
		const range = dexRange(state.filters.dex);
		const number = (which, value) => h('input', {
			'aria-describedby': `${id}-f-dex-hint`,
			class: 'search fb-dex-input',
			id: `${id}-f-dex-${which}`,
			inputmode: 'numeric',
			max: MAX_DEX,
			min: 1,
			onchange: () => setFilter('dex', dexRangeValue(document.getElementById(`${id}-f-dex-from`).value, document.getElementById(`${id}-f-dex-to`).value)),
			// As typed too, so the Show count matches what Show applies (QA
			// collection 6: "Show 0 cards" for 100 to 1 until the field lost
			// the focus, then 8).
			oninput: () => setFilter('dex', dexRangeValue(document.getElementById(`${id}-f-dex-from`).value, document.getElementById(`${id}-f-dex-to`).value)),
			placeholder: which === 'from' ? '1' : String(MAX_DEX),
			type: 'number',
			value: value === null ? null : String(value),
		});

		return h('fieldset', {class: 'fb-field fb-dex', 'data-filter': 'dex'},
			h('legend', null, 'Pokédex number'),
			h('div', {class: 'fb-dex-row'},
				h('label', {for: `${id}-f-dex-from`}, 'From'),
				number('from', range ? range.from : null),
				h('label', {for: `${id}-f-dex-to`}, 'to'),
				number('to', range && range.to !== range.from ? range.to : null)
			),
			h('p', {class: 'muted fb-hint', id: `${id}-f-dex-hint`}, 'Leave "to" empty for one Pokémon. The search finds them too: #25, or #1-151.')
		);
	}

	const energyColor = (name) => (ENERGIES.find((energy) => energy.name === name) || {light: 'transparent'}).light;

	// The sheet keeps one slot per filter and redraws the slots in place,
	// all but the Pokédex range: its two fields stay as typed while the
	// keyboard moves between them, and take the state only from outside
	// (a chip removed, Clear all).
	let slots = null;
	let dexNode = null;

	function syncDex() {
		const range = dexRange(state.filters.dex);
		const from = document.getElementById(`${id}-f-dex-from`);
		const to = document.getElementById(`${id}-f-dex-to`);

		if (!from || !to || [from, to].includes(document.activeElement)) {
			return;
		}

		if (dexRangeValue(from.value, to.value) !== (range ? `${range.from}-${range.to}` : '')) {
			from.value = range ? String(range.from) : '';
			to.value = range && range.to !== range.from ? String(range.to) : '';
		}
	}

	function fieldFor(kind, options) {
		if (kind === 'region') {
			return multiSelect('region', 'Region or generation', 'Any region', 'Add another region', options.region);
		}

		if (kind === 'type') {
			return choices('type', 'Energy type', options.type, energyColor);
		}

		if (kind === 'category') {
			return choices('category', 'Category', options.category);
		}

		if (kind === 'set') {
			return multiSelect('set', 'Set', 'Any set', 'Add another set', options.set);
		}

		if (kind === 'language') {
			return multiSelect('language', 'Language', 'Any language', 'Add another language', options.language);
		}

		if (kind === 'rarity') {
			return multiSelect('rarity', 'Rarity', 'Any rarity', 'Add another rarity', options.rarity);
		}

		if (kind === 'artist') {
			return multiSelect('artist', 'Artist', 'Any artist', 'Add another artist', options.artist);
		}

		if (kind === 'price') {
			return select('price', 'Price', 'Priced or not', options.price);
		}

		if (kind === 'picture') {
			return select('picture', 'Pictures', 'Any', options.picture);
		}

		if (kind === 'storage') {
			return multiSelect('storage', 'Stored in (copies)', 'Anywhere', 'Add another place', options.storage);
		}

		if (kind === 'condition') {
			return multiSelect('condition', 'Condition (copies)', 'Any condition', 'Add another condition', options.condition);
		}

		// The label holds the box, so the whole 48 px row is the target, not
		// a 22 px box and a line of text (accessibility audit, 2026-11-20).
		if (kind === 'favorite') {
			const star = h('input', {checked: state.filters.favorite, id: `${id}-f-favorite`, onchange: () => setFilter('favorite', star.checked), type: 'checkbox'});

			return h('div', {class: 'fb-field fb-check', 'data-filter': 'favorite'},
				h('label', null, star, h('span', null, `Favorites only (${options.favorite.toLocaleString('en-US')})`))
			);
		}

		const box = h('input', {checked: state.filters.unplaced, id: `${id}-f-unplaced`, onchange: () => setFilter('unplaced', box.checked), type: 'checkbox'});

		return h('div', {class: 'fb-field fb-check', 'data-filter': 'unplaced'},
			h('label', null, box, h('span', null, `Not in a binder (${options.unplaced.toLocaleString('en-US')})`))
		);
	}

	const DETAIL_FILTERS = ['region', 'dex', 'type', 'category', 'rarity', 'artist'];

	function drawSheet() {
		if (!sheet || !sheet.open) {
			return;
		}

		if (!slots) {
			slots = new Map([['note', h('div', {class: 'fb-slot'})], ...offered.map((kind) => [kind, h('div', {class: 'fb-slot'})])]);
			sheetBody.replaceChildren(...slots.values());
		}

		const options = filterOptions(items, {places});
		const waiting = detailsPending ? detailsPending(items) : items.length && !items.some((item) => item.category);
		const active = document.activeElement;
		// The focused control by id, or a button by its filter and value (a
		// value may hold a colon: "place:Box A").
		const focused = active && sheetBody.contains(active)
			? (active.id ? {id: active.id} : active.dataset.value !== undefined ? {kind: active.closest('[data-filter]').dataset.filter, value: active.dataset.value} : null)
			: null;

		slots.get('note').replaceChildren(...(waiting && offered.some((kind) => DETAIL_FILTERS.includes(kind))
			? [h('p', {class: 'muted fb-note'}, DETAILS_NOTE)]
			: []));

		for (const kind of offered) {
			if (kind !== 'dex') {
				slots.get(kind).replaceChildren(fieldFor(kind, options));
			}
			else if (!dexNode) {
				dexNode = dexField();
				slots.get('dex').append(dexNode);
			}
			else {
				syncDex();
			}
		}

		const shown = countShown ? countShown(state) : applyFilters(items, {filters: state.filters, query: state.query}).length;

		showButton.textContent = `Show ${shown.toLocaleString('en-US')} ${shown === 1 ? 'card' : 'cards'}`;

		// Redrawing must not drop the keyboard's place.
		// A chosen value's chip removed is gone, so its filter's select or
		// first button takes the focus.
		if (focused && !sheetBody.contains(document.activeElement)) {
			const field = focused.kind ? sheetBody.querySelector(`[data-filter="${focused.kind}"]`) : null;
			const target = focused.kind
				? (field && (field.querySelector(`[data-value="${CSS.escape(focused.value)}"]`) || field.querySelector('select, button')))
				: document.getElementById(focused.id);

			if (target) {
				target.focus();
			}
		}
	}

	function openSheet() {
		if (!sheet) {
			sheetBody = h('div', {class: 'fb-sheet-body'});
			showButton = h('button', {class: 'primary fb-show', onclick: () => sheet.close(), type: 'button'}, 'Show');
			sheet = h('dialog', {'aria-labelledby': `${id}-sheet-title`, class: 'sheet fb-sheet', id: `${id}-sheet`},
				h('div', {class: 'sheet-head'},
					h('h2', {id: `${id}-sheet-title`}, 'Filters'),
					h('button', {class: 'small', id: `${id}-sheet-close`, onclick: () => sheet.close(), type: 'button'}, 'Done')
				),
				sheetBody,
				h('div', {class: 'fb-sheet-foot'},
					h('button', {class: 'fb-reset', id: `${id}-clear`, onclick: clearAll, type: 'button'}, 'Clear all'),
					showButton
				)
			);
			closeOnBackdrop(sheet, () => sheet.close());
			sheet.addEventListener('close', () => {
				if (filterButton.isConnected) {
					filterButton.focus();
				}
			});
			document.body.append(sheet);
		}

		if (!sheet.open) {
			sheet.showModal();
		}

		drawSheet();
	}

	function setItems(next) {
		items = next;
		drawChips();
		drawSheet();
	}

	function setPlaces(names) {
		places = names || [];
		drawSheet();
	}

	function destroy() {
		clearTimeout(searchTimer);

		if (sheet) {
			if (sheet.open) {
				sheet.close();
			}

			sheet.remove();
		}
	}

	// The screen's own search or source changed: the chips and the sheet's count.
	function refresh() {
		drawChips();
		drawSheet();
	}

	drawChips();

	return {clearAll, clearFilters, destroy, element, openSheet, refresh, setFilter, setItems, setPlaces, state};
}
