// Where a binder made from a list gets its pockets (js/binder-rules.js): the
// checklist, collection, goal, or filter its rule names, read from the
// person's document, as items with the copies that fit each one.
//
//   checklist   one pocket per Pokédex entry; a copy fits when its card's
//               Pokédex numbers include the entry's, in one of the list's
//               languages (any language for a list that names none), as the
//               checklist screen ticks it (js/checklists.js resolveOwned and
//               listByDex; Eric, 2026-11-05)
//   collection  one pocket per card the collection holds; its copies there
//   goal        one pocket per card of the set, artist, or Pokémon goal,
//               owned or not; the copies the goal counts (js/goals.js
//               computeGoal), so a card not owned yet is a placeholder that
//               a refresh fills once a copy is
//   filter      one pocket per owned card that fits the filter (the rule
//               collections' matching, js/collections.js); the copies that
//               fit, so a language filter keeps only that language's copies
//
// An item: {key, kind: 'pokemon' | 'card', dex, dexIds, name, image,
// catalog, cardId, setId, setName, number, releaseDate, copies}.
//
// Only this module asks the network, and only what the source's own screen
// asks (and keeps): the Pokédex numbers of owned cards, Pokémon names, a
// goal's card list, and card details for a rule.

import {cardIndex, cardKnownMissing, catalogLanguage, catalogFor, changedDetailRecords, detailRecords, indexKey, priceRecords, saveToCardIndex, setDetails, setIdOfCard, setsNeedingDetails, viewingLanguage} from './catalog.js';
import {checklistDex, dexLabel, isChecklist, listByDex, nameOf, pokemonNames, resolveOwned, sortChecklists, speciesNames, spriteUrl, validDex} from './checklists.js';
import {collectionEntries, itemFor, ruleMatches, sortCollections} from './collections.js';
import {isLive, placeFold, storedPlaces} from './collection.js';
import {customRecord} from './custom-card.js';
import {computeGoal, describeGoal, isGoal, sortGoals} from './goals.js';
import {cleanListLanguages, namesListLanguages} from './languages.js';
import {dexFromName} from './names.js';
import {copyValue, savedRates} from './prices.js';
import {pool} from './tcgdex.js';
import {cardForm, formName, pocketForm, pocketForms, FORM_ORDER} from './forms.js';
import {FILTER_FIELDS, baseKey, cardKey, cleanBinderRule, dexKey, joinListItems, parseKey, sortRuleItems, sourcesOf} from './binder-rules.js';

const KIND_WORDS = {checklist: 'Checklist', collection: 'Collection', filter: 'Filter', goal: 'Goal'};

export const kindLabel = (kind) => KIND_WORDS[kind] || kind;

// ------------------------------------------------------------- choices

// The lists a binder can be made from, in the person's order:
// {checklist: [{id, name}], collection: [...], goal: [...]}. A goal may
// carry the order its binder starts on: a Pokémon goal's prints go oldest
// set first ('set'), as a binder of one Pokémon is filled (Eric,
// 2026-11-09). In that order the binder then keeps its pockets where they
// are and adds a print new to the list at the end (loadRuleItems keepOrder,
// js/binder-rules.js planRefresh), whatever its date: a new promo dated
// years back, or a Japanese set TCGdex adds late, would otherwise sort into
// the middle and move every pocket after it.
export const POKEMON_GOAL_ORDER = 'set';

export function sourceChoices(doc) {
	const goals = (doc.goals || []).filter((goal) => goal && isLive(goal));

	return {
		checklist: sortChecklists(goals.filter(isChecklist)).map((goal) => ({id: goal.id, name: goal.name})),
		collection: sortCollections(doc.collections).map((item) => ({id: item.id, name: item.name})),
		goal: sortGoals(goals.filter(isGoal)).map((goal) => ({id: goal.id, name: `${goal.name} (${describeGoal(goal)})`, ...(goal.kind === 'pokemon' ? {order: POKEMON_GOAL_ORDER} : {})})),
	};
}

// "From" in a binder's Add cards to the tray (js/binders-view.js): the
// places cards are stored in, then the lists, as option groups
// [{label, options: [{label, value}]}], empty groups left out. A value is
// 'place:<name>' or '<kind>:<id>'.
export function trayFromChoices(doc) {
	const lists = sourceChoices(doc);
	const groups = [
		{label: 'Stored in', options: storedPlaces(doc).map((place) => ({label: place.name, value: `place:${place.name}`}))},
		{label: 'Checklists', options: lists.checklist.map((item) => ({label: item.name, value: `checklist:${item.id}`}))},
		{label: 'Collections', options: lists.collection.map((item) => ({label: item.name, value: `collection:${item.id}`}))},
		{label: 'Goals', options: lists.goal.map((item) => ({label: item.name, value: `goal:${item.id}`}))},
	];

	return groups.filter((group) => group.options.length);
}

// The ids of the copies a "From" value holds: those stored in the place,
// or the copies a list counts, read as a binder made from that list reads
// them (loadRuleItems). An empty set when the list is gone.
export async function trayFromIds(value, doc, {index = null, isAlive = () => true} = {}) {
	const cut = String(value).indexOf(':');
	const kind = String(value).slice(0, cut);
	const id = String(value).slice(cut + 1);

	if (kind === 'place') {
		const fold = placeFold(id);

		return new Set((doc.cards || []).filter((entry) => entry && isLive(entry) && entry.storage && placeFold(entry.storage) === fold).map((entry) => entry.id));
	}

	const loaded = await loadRuleItems({source: {id, kind}}, doc, {index, isAlive});

	return new Set(loaded.items.flatMap((item) => (item.copies || []).map((entry) => entry.id)));
}

// The source entry a rule names, or null when it is gone.
export function sourceEntry(rule, doc) {
	const clean = cleanBinderRule(rule);

	if (!clean || clean.source.kind === 'filter') {
		return null;
	}

	const {id, kind} = clean.source;
	const list = kind === 'collection' ? doc.collections : doc.goals;
	const found = (list || []).find((item) => item && item.id === id && isLive(item)) || null;

	if (!found) {
		return null;
	}

	if (kind === 'checklist') {
		return isChecklist(found) ? found : null;
	}

	return kind === 'goal' ? (isGoal(found) ? found : null) : found;
}

// Every list a rule draws from, in the order added: [{source, entry}],
// entry null for a filter or a list that is gone.
export const sourceEntries = (rule, doc) => sourcesOf(rule).map((source) => ({entry: sourceEntry({source}, doc), source}));

// The rule in a few words, such as "Kanto (checklist)" or "Filter: Kanto,
// Fire", and for several lists each one joined with " + ", in the order
// added. labels: {field: {value: text}} for the filter's stored values.
export function sourceText(rule, doc, labels = {}) {
	return sourcesOf(rule).map((source) => {
		if (source.kind === 'filter') {
			const words = FILTER_FIELDS.flatMap((field) => (source.filter[field] || []).map((value) => (labels[field] && labels[field][value]) || value));

			return `Filter: ${words.join(', ')}`;
		}

		const found = sourceEntry({source}, doc);

		return found ? `${found.name} (${source.kind})` : `A deleted ${source.kind}`;
	}).join(' + ');
}

// What the filter bar reads of each live copy, for the filter's options
// (js/filter-bar.js filterOptions): one item per copy, with its tile (a card
// in one language, js/bulk-edit.js tileKey) for counting cards.
export function filterItems(cards, index) {
	return (cards || []).filter((entry) => entry && isLive(entry)).map((entry) => {
		const key = indexKey(entry.catalog || 'international', entry.card_id);
		const record = index.get(key) || customRecord(entry);
		const local = display(record, entry);

		return {...itemFor(entry, record), key: entry.id, releaseDate: (record && record.release_date) || '', setName: (local && local.set_name) || null, tile: `${entry.catalog || 'international'}|${entry.card_id}|${entry.language}`};
	});
}

// ------------------------------------------------------------- items

// The localization to show: the viewing language when the card's catalog
// has it, then the copy's own language, then the catalog's base language.
function display(record, entry = null) {
	const localizations = (record && record.localizations) || {};
	const viewing = viewingLanguage();
	const catalog = (record && record.catalog) || (entry && entry.catalog) || 'international';

	for (const lang of [catalogFor(viewing) === catalog ? viewing : null, entry && entry.language, catalogLanguage(catalog)]) {
		if (lang && localizations[lang]) {
			return localizations[lang];
		}
	}

	return Object.values(localizations)[0] || null;
}

// One item per card, from copies: the record's names, set, and numbers.
export function cardItems(copies, index) {
	const byCard = new Map();

	for (const entry of copies) {
		const key = cardKey(entry.catalog, entry.card_id);

		if (!byCard.has(key)) {
			byCard.set(key, []);
		}

		byCard.get(key).push(entry);
	}

	return [...byCard.entries()].map(([key, list]) => cardItem(key, index, {copies: list}));
}

// An item for one card key, from the card index, else the facts given (a
// goal's card), else the copy itself (a hand-made card). Pokédex numbers the
// facts carry (a Pokémon goal's print, js/goals.js pokemonGoalCards) come
// first: the card index has them only for owned cards, so a print would
// otherwise sort last in Pokédex order until bought, then jump ahead.
export function cardItem(key, index, {copies = [], facts = null} = {}) {
	const parsed = parseKey(key) || {cardId: key, catalog: 'international'};
	// A pocket's count (js/binder-rules.js pocketKey) is not the card's.
	const record = index.get(baseKey(key)) || (copies[0] ? customRecord(copies[0]) : null);
	const local = display(record, copies[0] || null);
	const dexIds = facts && Array.isArray(facts.dexIds) && facts.dexIds.length
		? facts.dexIds
		: (record && Array.isArray(record.dex_ids) ? record.dex_ids : []);

	return {
		cardId: parsed.cardId,
		catalog: parsed.catalog,
		copies,
		dex: null,
		dexIds,
		image: (local && local.image) || (facts && facts.image) || null,
		key,
		kind: 'card',
		name: (local && local.name) || (facts && facts.name) || (copies[0] && copies[0].name_local) || parsed.cardId,
		number: (record && record.collector_number) || (facts && facts.localId) || (copies[0] && copies[0].number_local) || null,
		releaseDate: (record && record.release_date) || (facts && facts.releaseDate) || null,
		setId: (record && record.set_id) || (facts && facts.setId) || setIdOfCard(parsed.cardId),
		setName: (local && local.set_name) || (facts && facts.setName) || (copies[0] && copies[0].set_name_local) || null,
		sortName: fixedName(record, parsed, {copies, facts}),
	};
}

// The name a card's pocket sorts by in name order: the catalog's base
// language (catalogLanguage), as a checklist's facts name it, never the
// viewing language, so two phones in different languages sort and save the
// same order.
function fixedName(record, parsed, {copies = [], facts = null} = {}) {
	const localizations = (record && record.localizations) || {};
	const base = localizations[catalogLanguage((record && record.catalog) || parsed.catalog || 'international')];

	return (base && base.name) || (facts && facts.name) || Object.keys(localizations).sort().map((lang) => localizations[lang] && localizations[lang].name).find(Boolean) || (copies[0] && copies[0].name_local) || parsed.cardId;
}

// An item for one Pokémon.
export const pokemonItem = (n, names, copies = []) => ({
	copies,
	dex: n,
	dexIds: [n],
	image: spriteUrl(n),
	key: dexKey(n),
	kind: 'pokemon',
	name: nameOf(names, n),
	number: dexLabel(n),
	releaseDate: null,
	setId: null,
	setName: null,
});

// A checklist's items, one per Pokémon, with the copies that count on the
// list (js/checklists.js listByDex): only those in its languages when it
// names some, as its ticks. byDex: resolveOwned's, every copy.
export function checklistItems(goal, byDex, names = []) {
	const counted = listByDex(goal, byDex) || new Map();

	return checklistDex(goal).map((n) => pokemonItem(n, names, counted.get(n) || []));
}

// A copy's form (js/forms.js cardForm), from its card's names in every
// language the card index holds and the name the copy was saved with.
// dex: the Pokédex number or numbers the copy counts under, when known.
export function copyForm(entry, index = new Map(), dex = null) {
	const form = toldForm(entry, index, dex);

	return form === undefined ? null : form;
}

// copyForm, or undefined for a copy not told yet: its card is not in this
// phone's card index, which each phone fills on its own, and neither the
// name it was saved with nor GENDER_OF_CARD gives a form. Another phone
// whose index has the card may well find one ("Alolan Vulpix").
function toldForm(entry, index, dex) {
	const catalog = entry.catalog || 'international';
	const record = index && index.get(indexKey(catalog, entry.card_id));
	const names = [entry.name_local, ...Object.values((record && record.localizations) || {}).map((local) => local && local.name)];
	const form = cardForm(names, {cardId: entry.card_id, catalog, dex});

	return form === null && !record && entry.card_id && catalog !== 'custom' ? undefined : form;
}

// The copies of a list's Pokémon whose form is not told yet (toldForm).
export function untoldFormCopies(items, index = new Map()) {
	return items.filter((item) => item.kind === 'pokemon')
		.flatMap((item) => item.copies.filter((entry) => toldForm(entry, index, item.dex) === undefined));
}

// The Pokédex numbers that have a form pocket (dex:N:<form>) among a
// binder's stored keys: the only Pokémon for which a copy not told yet
// must wait (withFormPockets formDex).
export function storedFormDex(keys) {
	return new Set((Array.isArray(keys) ? keys : []).map((key) => (typeof key === 'string' ? parseKey(key) : null))
		.filter((parsed) => parsed && parsed.kind === 'pokemon' && parsed.form && FORM_ORDER.includes(parsed.form))
		.map((parsed) => parsed.dex));
}

// Checklist items with one pocket per form (rule forms, Eric, 2026-11-24):
// a Pokémon whose copies come in two or more forms (pocketForms) gets its
// first pocket, holding the male copies and those of no form, then one per
// other form beside it, each holding only that form's copies. Its name
// says the form ("Meowstic ♀", "Alolan Vulpix"), and sortName keeps the
// Pokémon's, so a binder in name order keeps them together too.
//
// A copy not told yet (toldForm) splits nothing and goes in no pocket, as
// it may belong in a form pocket this phone cannot see; its Pokémon's
// items carry untold, the list is partial (loadListItems), and a refresh
// keeps the form pockets the stored layout has and the copies they showed
// (js/binder-rules.js planRefresh) rather than drop one another phone made.
// That wait matters only where the binder stores a form pocket for the
// Pokémon (formDex, storedFormDex), and never for a copy whose card TCGdex
// has answered as missing (missing, copy ids): those copies count as of no
// form and go in the first pocket, as before v145, so a card the index
// never gets cannot hold a binder partial for good. formDex null: every
// copy not told waits.
export function withFormPockets(items, index = new Map(), {formDex = null, missing = null} = {}) {
	return items.flatMap((item) => {
		if (item.kind !== 'pokemon') {
			return [item];
		}

		const raw = item.copies.map((entry) => {
			const form = toldForm(entry, index, item.dex);

			return form === undefined && ((formDex && !formDex.has(item.dex)) || (missing && missing.has(entry.id))) ? null : form;
		});
		const formOf = new Map(item.copies.map((entry, i) => [entry, raw[i] === undefined ? undefined : pocketForm(raw[i])]));
		const forms = pocketForms(item.dex, raw);
		const untold = raw.some((form) => form === undefined);
		const mark = untold ? {untold: true} : {};
		const told = item.copies.filter((entry) => formOf.get(entry) !== undefined);

		if (!forms.length) {
			return [untold ? {...item, ...mark, copies: told} : item];
		}

		const gendered = forms.includes('female');
		const first = {...item, ...mark, copies: told.filter((entry) => !forms.includes(formOf.get(entry))), form: null, formRank: 0, name: formName(item.name, null, {gendered}), sortName: item.name};

		return [first, ...forms.map((form) => ({
			...item,
			...mark,
			copies: item.copies.filter((entry) => formOf.get(entry) === form),
			form,
			formRank: FORM_ORDER.indexOf(form) + 1,
			key: dexKey(item.dex, form),
			name: formName(item.name, form),
			sortName: item.name,
		}))];
	});
}

// The same items as a v56 phone reads them, from copies in any language,
// for a list that names languages; null for a list that does not, which
// both read alike. planRefresh compares the two (languageOnly).
export function checklistAnyItems(goal, byDex, names = []) {
	if (!namesListLanguages(goal)) {
		return null;
	}

	return checklistDex(goal).map((n) => pokemonItem(n, names, (byDex && byDex.get(n)) || []));
}

// A list's languages as one text, "en,pt", in the table's order, or null
// for a list that names none. A binder records the one it was last saved
// with (list_languages, js/binders.js saveRefresh).
export function listLanguagesKey(goal) {
	return namesListLanguages(goal) ? cleanListLanguages(goal.languages).join(',') : null;
}

// How long a binder waits for the Pokédex numbers of the cards it sorts by
// them, before it says they could not be read (QA-3, 2026-11-27), and how
// long a set that failed or was not answered in time is then left alone, so
// one failing set does not make every opening wait again.
export const DEX_WAIT_MS = 15000;

export const DEX_RETRY_MS = 5 * 60 * 1000;

// The sets that failed, by 'catalog|setId', and when (this visit only).
const failedSets = new Map();

// Reads the Pokédex numbers the copies' cards lack, one set at a time as
// the card index's details come (js/catalog.js setDetails), and saves them
// to the card index. Resolves {index, unread}: the index with them, and
// how many sets could not be read: no answer from TCGdex (offline, a server
// error, or later than waitMs), or one failed within retryMs. A set TCGdex
// answered for is read even when it has no such set (a 404) or leaves a
// card out or gives it no number (dexId null): the card has no number to
// wait for, and sorts after the numbered ones (js/binder-rules.js firstDex).
// A read still running at waitMs goes on and saves when it ends, so the
// next look finds it. onReading is called once when there is something to
// ask for.
export async function readDexNumbers(copies, index, {isAlive = () => true, onReading = () => {}, retryMs = DEX_RETRY_MS, waitMs = DEX_WAIT_MS} = {}) {
	const sets = setsNeedingDetails(copies, index);

	if (!sets.length) {
		return {index, unread: 0};
	}

	const keyOf = (set) => `${set.catalog}|${set.setId}`;
	const recent = (set) => failedSets.has(keyOf(set)) && Date.now() - failedSets.get(keyOf(set)) < retryMs;
	const asking = sets.filter((set) => !recent(set));

	if (!asking.length) {
		return {index, unread: sets.length};
	}

	onReading();

	const records = [];
	const started = new Set();
	const finished = new Set();
	let read = 0;
	let timer = null;
	const saving = pool(asking, 2, async (set) => {
		started.add(keyOf(set));

		const details = await setDetails(set).catch(() => null);

		finished.add(keyOf(set));

		if (details) {
			read++;
			failedSets.delete(keyOf(set));
			records.push(...detailRecords(set, details));
		}
		else {
			failedSets.set(keyOf(set), Date.now());
		}
	}).then(() => {
		// Only records the index does not already hold as they are, as in
		// js/collections.js fillDetails: a card still waiting on its number
		// would otherwise be written again, unchanged, at every look.
		const changed = changedDetailRecords(records, index);

		return changed.length && isAlive() ? saveToCardIndex(changed) : null;
	});
	const late = new Promise((resolve) => {
		timer = setTimeout(() => resolve(null), waitMs);
	});

	saving.catch(() => {});

	const saved = await Promise.race([saving, late]).catch(() => null);

	clearTimeout(timer);

	// A set asked and not answered in time waits out the retry too.
	for (const set of asking) {
		if (started.has(keyOf(set)) && !finished.has(keyOf(set))) {
			failedSets.set(keyOf(set), Date.now());
		}
	}

	return {index: saved || index, unread: sets.length - read};
}

// The card details a rule collection or a filter matches on (region needs
// Pokédex numbers; type, rarity), read as readDexNumbers reads them: at most
// waitMs, and a set that failed is not asked again for retryMs (Refresh,
// force, asks again). Resolves {index, gap}: gap {kind: 'details', count}
// when some sets' details are still not on the phone, so the list is
// incomplete and the binder keeps its stored pages (layoutWaits) rather
// than saving a layout without those cards' pockets.
export async function readDetails(cards, index, {force = false, isAlive = () => true, onReading = () => {}, retryMs = null, waitMs = DEX_WAIT_MS} = {}) {
	const read = await readDexNumbers((cards || []).filter(isLive), index, {isAlive, onReading, retryMs: retryMs === null ? (force ? 0 : DEX_RETRY_MS) : retryMs, waitMs}).catch(() => ({index, unread: 1}));

	return {gap: read.unread ? {count: read.unread, kind: 'details'} : null, index: read.index || index};
}

// An Asian print whose record has no Pokédex number takes the numbers its
// printed name gives (js/names.js dexFromName), as a checklist reads it
// (js/checklists.js recordDex), from the species names saved on the phone.
// Resolves {items, unread}: unread when the names could not be had, which a
// later look settles. Other prints are left as they are.
async function namedDexItems(items, index) {
	const wants = (item) => item.kind === 'card' && !item.dexIds.length && item.catalog !== 'international' && item.catalog !== 'custom'
		&& (index.get(indexKey(item.catalog, item.cardId)) || {}).category === 'Pokemon';

	if (!items.some(wants)) {
		return {items, unread: false};
	}

	const tables = await speciesNames().catch(() => null);

	if (!tables) {
		return {items, unread: true};
	}

	return {
		items: items.map((item) => {
			if (!wants(item)) {
				return item;
			}

			const lang = catalogLanguage(item.catalog);
			const local = ((index.get(indexKey(item.catalog, item.cardId)) || {}).localizations || {})[lang];
			const dexIds = local ? dexFromName({category: 'Pokemon', lang, name: local.name}, tables).filter(validDex) : [];

			return dexIds.length ? {...item, dexIds} : item;
		}),
		unread: false,
	};
}

// The source's items, in the rule's order: {items, error, partial, gone},
// and for a checklist, anyItems and languages (checklistAnyItems,
// listLanguagesKey). gone: the list was deleted. partial: some copies could not be told
// (Pokédex numbers still unknown, or a goal's card list not on the phone),
// so a refresh keeps what it cannot check. incomplete, with gaps
// (js/goals.js gapText): a goal read only part of its cards, or could not
// date them, so the items are not the whole list and a layout from them
// would drop or move pockets; the binder keeps its pages as they were
// (DESIGN.md, "Binders from a list"). keepOrder: a Pokémon goal in set
// order, whose refresh keeps the stored pockets in place and adds new ones
// at the end (POKEMON_GOAL_ORDER). force asks again what a failed download
// put off (Refresh).
//
// readDex: the cards of a goal or a hand-picked collection in Pokédex order
// get their numbers from the card index, which has them only once their
// sets' details are read, so a layout made before then would sort them by
// collector number and move them when the details came (QA-3, 2026-11-27).
// With readDex the details are read first (readDexNumbers, onReading says
// when, dexWaitMs how long to wait), and when some cannot be, because the
// read failed or took too long, the list is incomplete with a gap of kind
// 'dex': the binder waits for them as it waits for a goal's missing sets
// (layoutWaits), and keeps its pockets. A read that succeeds never holds
// it: a card TCGdex gives no number (a Trainer or Energy, a Korean print
// with a null dexId, a set it does not have) takes the number its name
// gives where the app already reads one (namedDexItems), else sorts after
// the numbered cards. A set that failed is not asked again for DEX_RETRY_MS
// on an opening (dexRetryMs), so one failing set does not make every opening
// wait; Refresh (force) and a form a person is filling ask again. A card with numbers in its own facts (a Pokémon
// goal's prints) needs none.
//
// fillNames(cards, index): reads the records of cards missing from the
// card index and resolves to the index with them, or null (the screen's
// fillRecords). A checklist with one pocket per form uses it for copies
// whose form it cannot tell without their card's names (untoldFormCopies).
//
// A rule of several lists (sources) reads each list in turn, and its items
// are each list's together, in the order the lists were added
// (js/binder-rules.js joinListItems). One list deleted leaves the binder as
// it was (gone), as a one-list binder's. A part read, or an incomplete list,
// counts for the whole. keepOrder is for a binder of one Pokémon goal only,
// and anyItems for one checklist only: an older phone, which those two are
// about, lays out the first list alone.
export async function loadRuleItems(rule, doc, options = {}) {
	const clean = cleanBinderRule(rule);

	if (!clean) {
		return {error: null, gone: true, items: [], partial: false};
	}

	if (!clean.sources) {
		return loadListItems(clean, doc, options);
	}

	let {index = null} = options;
	const lists = [];

	for (const source of clean.sources) {
		const one = await loadListItems({forms: clean.forms, order: clean.order, source}, doc, {...options, index});

		if (one.gone) {
			return {error: null, gone: true, items: [], partial: false};
		}

		index = one.index || index;
		lists.push(one);
	}

	return {
		anyItems: null,
		error: lists.map((one) => one.error).find(Boolean) || null,
		gaps: lists.flatMap((one) => one.gaps || []),
		gone: false,
		incomplete: lists.some((one) => one.incomplete),
		index,
		items: joinListItems(lists.map((one) => one.items)),
		keepOrder: false,
		plainItems: clean.forms ? joinListItems(lists.map((one) => one.plainItems || one.items)) : null,
		languages: null,
		partial: lists.some((one) => one.partial),
	};
}

// One list's items, as loadRuleItems: clean is a rule of one source.
async function loadListItems(clean, doc, {dexRetryMs = null, dexWaitMs = DEX_WAIT_MS, fillNames = null, force = false, index = null, isAlive = () => true, onReading = () => {}, readDex = false, storedKeys = null} = {}) {
	const cards = (doc.cards || []).filter((entry) => entry && isLive(entry));
	let known = index || await cardIndex();
	const {kind} = clean.source;
	let items = [];
	let partial = false;
	let error = null;
	let anyItems = null;
	let languages;
	let incomplete = false;
	let gaps = [];
	let keepOrder = false;
	let plainItems = null;
	// Items again from an index, for the kinds that read Pokédex numbers.
	let build = null;

	if (kind === 'checklist') {
		const goal = sourceEntry(clean, doc);

		if (!goal) {
			return {error: null, gone: true, items: [], partial: false};
		}

		const [names, owned] = await Promise.all([pokemonNames().catch(() => []), resolveOwned(cards, {force, isAlive})]);

		error = owned.error || null;
		partial = owned.unresolved > 0 || Boolean(owned.error);
		items = checklistItems(goal, owned.byDex, names);
		anyItems = checklistAnyItems(goal, owned.byDex, names);
		languages = listLanguagesKey(goal);

		// One pocket per form: items as an app before it lays them out
		// stay as plainItems (planRefresh formsOnly). anyItems is about a
		// v56 phone, which never saw the switch, so it stays plain.
		// A copy whose card this phone's index lacks has no form to tell
		// yet: fillNames (the screen's js/binders-view.js fillRecords)
		// reads those cards first, and a copy still not told leaves the
		// list partial, so the stored form pockets stay (untold).
		if (clean.forms) {
			plainItems = items;

			const untold = untoldFormCopies(items, known);

			if (untold.length && fillNames) {
				// At most dexWaitMs, as readDexNumbers: the reads go on and
				// save to the card index for the next look.
				let timer = null;
				const late = new Promise((resolve) => {
					timer = setTimeout(() => resolve(null), dexWaitMs);
				});
				const filling = Promise.resolve().then(() => fillNames(untold.map((entry) => ({cardId: entry.card_id, catalog: entry.catalog || 'international'})), known)).catch(() => null);

				known = (await Promise.race([filling, late])) || known;
				clearTimeout(timer);
			}

			// storedKeys: the binder's stored layout; without it every
			// copy not told waits (withFormPockets formDex).
			const formDex = storedKeys ? storedFormDex(storedKeys) : null;
			const waiting = untoldFormCopies(items, known).filter((entry) => !formDex || items.some((item) => item.dex !== undefined && formDex.has(item.dex) && item.copies.includes(entry)));
			const missing = new Set();

			for (const entry of waiting) {
				const catalog = entry.catalog || 'international';

				if (await cardKnownMissing(catalogLanguage(catalog), entry.card_id).catch(() => false)) {
					missing.add(entry.id);
				}
			}

			items = withFormPockets(items, known, {formDex, missing});
			partial = partial || items.some((item) => item.untold);
		}
	}
	else if (kind === 'collection') {
		const collection = sourceEntry(clean, doc);

		if (!collection) {
			return {error: null, gone: true, items: [], partial: false};
		}

		if (collection.kind === 'rule') {
			const read = await readDetails(cards, known, {force, isAlive, onReading, retryMs: dexRetryMs, waitMs: dexWaitMs});

			known = read.index;

			if (read.gap) {
				incomplete = true;
				gaps = [...gaps, read.gap];
			}
		}

		build = (from) => cardItems(collectionEntries(collection, doc.cards, from), from);
		items = build(known);
	}
	else if (kind === 'goal') {
		const goal = sourceEntry(clean, doc);

		if (!goal) {
			return {error: null, gone: true, items: [], partial: false};
		}

		const result = await computeGoal(goal, cards);

		error = result.error || null;
		incomplete = Boolean(result.incomplete);
		gaps = result.gaps || [];
		// Sets not read leave cards undated, never their copies unknown.
		partial = Boolean(result.missingList) || (incomplete && !gaps.every((gap) => gap.kind === 'sets'));
		keepOrder = goal.kind === 'pokemon' && clean.order === POKEMON_GOAL_ORDER;
		build = (from) => result.states.map((state) => cardItem(cardKey(state.card.catalog, state.card.cardId), from, {copies: state.copies, facts: state.card}));
		items = build(known);
	}
	else {
		const read = await readDetails(cards, known, {force, isAlive, onReading, retryMs: dexRetryMs, waitMs: dexWaitMs});

		known = read.index;

		if (read.gap) {
			incomplete = true;
			gaps = [...gaps, read.gap];
		}

		const rule = clean.source.filter;
		const fits = cards.filter((entry) => ruleMatches(rule, itemFor(entry, known.get(indexKey(entry.catalog || 'international', entry.card_id)) || null)));

		items = cardItems(fits, known);
	}

	if (readDex && build && clean.order === 'dex') {
		// The copies of cards that name no Pokédex number themselves.
		const copies = items.filter((item) => item.kind === 'card' && item.catalog !== 'custom' && !item.dexIds.length).flatMap((item) => item.copies);
		const read = await readDexNumbers(copies, known, {isAlive, onReading, retryMs: dexRetryMs === null ? (force ? 0 : DEX_RETRY_MS) : dexRetryMs, waitMs: dexWaitMs});

		if (read.index !== known) {
			known = read.index;
			items = build(known);
		}

		const named = await namedDexItems(items, known);

		items = named.items;

		if (read.unread || named.unread) {
			incomplete = true;
			gaps = [...gaps, {count: read.unread, kind: 'dex'}];
		}
	}

	return {
		anyItems: anyItems && sortRuleItems(anyItems, clean.order),
		error,
		gaps,
		gone: false,
		incomplete,
		index: known,
		items: sortRuleItems(items, clean.order),
		keepOrder,
		languages,
		partial,
		plainItems: plainItems && sortRuleItems(plainItems, clean.order),
	};
}

// ------------------------------------------------------- the default

// rankOf(entry) for defaultCopy: the copy's value in reais (a Liga price
// typed on it, else TCGplayer converted with the saved rate) and its
// rarity, from the full records saved on the phone and the card index.
export async function rankerFor(entries) {
	const records = await priceRecords(entries || []).catch(() => new Map());
	const rates = savedRates();

	return (entry) => {
		const record = records.get(indexKey(entry.catalog || 'international', entry.card_id)) || records.get(entry.card_id) || null;
		let value = null;

		try {
			const priced = copyValue(entry, record || {}, {rates});

			value = Number.isFinite(priced.brl) ? priced.brl : null;
		}
		catch {
			// No price: the rarity, then the date, decide.
		}

		return {rarity: (record && record.rarity) || null, value};
	};
}
