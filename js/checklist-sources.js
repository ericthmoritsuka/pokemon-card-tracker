// Reading the printable checklist's sources (DESIGN.md section 11,
// "Printable Checklist"; plans/checklist-print-plan.md sections 3 and 4):
// the person's document and the catalog, as rows. js/checklist-rows.js works
// each source's rows out, js/checklist-print.js sorts them, and
// js/checklist-print-view.js draws the screen. No DOM here.
//
// A source is named by a ref, a text that is kept on the phone and travels
// in the route: "set:<lang>:<set id>", "binder:<id>", "list:<id>" (a Pokémon
// checklist), "goal:<id>" (a set, artist, or Pokémon goal), "wishlist", and
// "collection:<id>".
//
// Nothing is asked of the network that the sources' own screens do not ask
// (and keep): the Pokédex numbers of owned cards, the species names, a
// goal's cards, a set's cards, a card's record. The energy types are the
// one new download, and only for Sort Type (js/checklists.js
// internationalTypesMap).

import {cardIndex, catalogFor, catalogLanguage, importApi, indexKey, setCards, setDetail, setList, shopSetCode} from './catalog.js';
import {cardItem} from './binder-sources.js';
import {binderPockets, binderRows, collectionRows, goalCardRows, listRows, pokemonGoalRows, setRows, wishRows} from './checklist-rows.js';
import {applyWishes, cardRow, dexIndex, mergeRows, parseRef, pokemonType, pokemonTypes} from './checklist-print.js';
import {internationalDexMap, internationalTypesMap, isChecklist, resolveOwned, speciesNames} from './checklists.js';
import {collectionEntries, liveCollections, sortCollections} from './collections.js';
import {isLive, loadDocument} from './collection.js';
import {computeGoal, goalDex, isGoal, isPokemonGoal, sortGoals} from './goals.js';
import {isGenerated, liveBinders, sortBinders} from './binders.js';
import {cardNames} from './names.js';
import {internationalSets, setIdOf} from './pokemon-cards.js';
import {readChoice} from './settings.js';
import {pool} from './tcgdex.js';

// -------------------------------------------------------------- choices

// What the Add a source sheet offers besides the sets: the person's binders,
// lists (checklists and goals), the wishlist, and collections, each
// {ref, name, detail}. doc: the document.
export function sourceOptions(doc) {
	const goals = (doc.goals || []).filter((goal) => goal && isLive(goal));
	const lists = [
		...goals.filter(isChecklist).map((goal) => ({detail: 'Pokémon list', name: goal.name, ref: `list:${goal.id}`})),
		...sortGoals(goals.filter(isGoal)).map((goal) => ({detail: goal.kind === 'pokemon' ? 'Pokémon goal' : goal.kind === 'artist' ? 'Artist goal' : 'Set goal', name: goal.name, ref: `goal:${goal.id}`})),
	];

	return {
		binders: sortBinders(liveBinders(doc.binders || [])).map((binder) => ({detail: isGenerated(binder) ? 'From a list' : 'Hand-made', name: binder.name, ref: `binder:${binder.id}`})),
		collections: sortCollections(doc.collections || []).map((item) => ({detail: item.kind === 'rule' ? 'From a rule' : 'Hand-picked', name: item.name, ref: `collection:${item.id}`})),
		lists,
		wishlist: [{detail: `${(doc.wishlist || []).filter((item) => isLive(item) && !item.got_at).length} wanted`, name: 'Wishlist', ref: 'wishlist'}],
	};
}

// The series and sets the sets tab and In sets list, newest first:
// [{id, name, sets: [{id, name, code}]}], from the English set list.
export async function seriesChoices() {
	const {data} = await setList('en');

	return [...(data || [])].map((serie) => ({
		id: serie.id,
		name: serie.name,
		started: serie.releaseDate || null,
		rank: Math.min(...(serie.sets || []).map((set) => (typeof set.releaseRank === 'number' ? set.releaseRank : Infinity))),
		sets: [...(serie.sets || [])].sort((a, b) => (a.releaseRank ?? Infinity) - (b.releaseRank ?? Infinity)).map((set) => ({code: set.code || null, id: set.id, name: set.name, rank: set.releaseRank ?? Infinity})),
	})).sort((a, b) => a.rank - b.rank);
}

// The In sets default lives in js/checklist-print.js, which Node tests.
export {DEFAULT_SERIES_COUNT, defaultSetIds} from './checklist-print.js';

// ------------------------------------------------------------- reading

const ownedAnyLanguage = () => readChoice('cardTracker.setsOwnedIn', ['language', 'any'], 'language') === 'any';

// The shown name of a card: its English name first, as on tiles (js/names.js
// cardNames; the Asian catalogs' names carry the English one above them).
function shownName(catalog, name, tables, {category = null, dexIds = null} = {}) {
	const lang = catalogLanguage(catalog);

	if (catalog === 'international' || !name) {
		return name || '';
	}

	const names = cardNames({category, dexId: dexIds, lang, name}, tables);

	return names.english || names.original;
}

// A card's facts from a catalog record ({name, localId, set, rarity, types,
// category, dexId}), the full TCGdex card.
const factsFromDetail = (detail) => ({
	dexIds: Array.isArray(detail.dexId) ? detail.dexId.filter(Number.isInteger) : [],
	name: detail.name,
	number: detail.localId,
	rarity: detail.rarity && detail.rarity !== 'None' ? detail.rarity : '',
	setId: detail.set && detail.set.id,
	setName: detail.set && detail.set.name,
	type: Array.isArray(detail.types) && detail.types.length ? detail.types[0] : (detail.category === 'Trainer' || detail.category === 'Energy' ? detail.category : ''),
});

// A card's facts from the card index record (what a card the person owns
// has on the phone).
function factsFromIndex(key, index) {
	const record = index.get(key);
	const item = cardItem(key, index, {});
	const type = record && Array.isArray(record.types) && record.types.length ? record.types[0] : (record && (record.category === 'Trainer' || record.category === 'Energy') ? record.category : '');

	return {
		dexIds: item.dexIds,
		known: Boolean(record),
		name: item.name,
		number: item.number,
		rarity: record && record.rarity && record.rarity !== 'None' ? record.rarity : '',
		releaseDate: item.releaseDate,
		setId: item.setId,
		setName: item.setName,
		type,
	};
}

// What the sources of a ref list read from the phone, before any row is
// worked out. needTypes: Sort Type asks for the energy types.
async function readContext({needTypes, onProgress, refs}) {
	const [doc, index] = await Promise.all([loadDocument(), cardIndex()]);
	const tables = await speciesNames().catch(() => null);
	const names = (tables && tables.en) || [];
	const entries = (doc.cards || []).filter(isLive);

	return {anyLanguage: ownedAnyLanguage(), doc, entries, index, names, needTypes, onProgress, refs, tables};
}

// ------------------------------------------------------------ the load

// Reads every source and returns {rows, titles, labels, gone, notes, context}:
//   rows    each card or Pokémon once, with the wishlist's wished cards on
//           the Pokémon rows that are missing
//   titles  the sources' names, for the list's name; labels, by ref
//   gone    refs that name nothing now (a deleted binder), left out
//   unread  refs that exist but could not be read now (a set while offline):
//           kept by the screen, left out of the rows and counts
//   notes   what could not be settled, in words for the screen
//   context what the expansion needs (loadExpansion)
export async function loadSources({needTypes = false, onProgress = () => {}, refs}) {
	const context = await readContext({needTypes, onProgress, refs});
	const {doc, entries, index, names, tables} = context;
	const notes = [];
	const gone = [];
	const unread = [];
	const titles = [];
	const labels = {};
	const raw = [];
	const wishlistPicked = refs.some((ref) => ref === 'wishlist');

	for (const ref of refs) {
		const parsed = parseRef(ref);
		const found = parsed ? await readSource(parsed, context) : null;

		if (!found) {
			gone.push(ref);

			continue;
		}

		if (found.unread) {
			unread.push(ref);
			labels[ref] = found.title;

			continue;
		}

		titles.push(found.title);
		labels[ref] = found.title;
		raw.push({...found, ref});
	}

	if (gone.length) {
		notes.push('A source that no longer exists (a deleted binder, list, goal, or collection) was removed from your choices.');
	}

	if (unread.length) {
		notes.push('Some sources could not be read now; they are kept and read again next time.');
	}

	// Which Pokémon are owned, once, for the lists and Pokémon goals.
	const needsOwned = raw.some((source) => source.kind === 'list' || source.kind === 'pokemonGoal');
	let byDex = null;

	if (needsOwned && entries.length) {
		const result = await resolveOwned(entries, {onProgress});

		byDex = result.byDex;

		if (result.unresolved) {
			notes.push(`${result.unresolved.toLocaleString('en-US')} of your cards could not be matched to a Pokémon yet, so a Pokémon may print as missing though you own it.`);
		}
	}
	else if (needsOwned) {
		byDex = new Map();
	}

	const hasPokemon = raw.some((source) => source.pokemon);
	const wanted = (doc.wishlist || []).filter((item) => item && isLive(item) && !item.got_at);
	const wantsWishes = hasPokemon && wanted.length > 0;
	// The bulk dex map: the Pokémon's prints (the expansion, a Pokémon's
	// type, a wished card's Pokémon). It is on the phone already when a list
	// has been opened.
	context.dexMap = hasPokemon || wantsWishes ? (await internationalDexMap({onProgress})).map : null;
	context.typesMap = needTypes ? (await internationalTypesMap({onProgress})).map : null;

	if (needTypes && !context.typesMap) {
		notes.push('The energy types could not be downloaded, so the cards sort under Type not known.');
	}

	if (hasPokemon && !context.dexMap) {
		notes.push('The card list for the Pokémon could not be read, so wished cards, types, and cards by set may be missing here.');
	}

	// Every card the sources name needs its facts.
	const refsNeeded = [];

	for (const source of raw) {
		for (const item of source.cards || []) {
			refsNeeded.push(item);
		}
	}

	if (wantsWishes) {
		for (const item of wanted) {
			refsNeeded.push({catalog: item.catalog || 'international', cardId: item.card_id});
		}
	}

	const setIndex = refsNeeded.length || unread.length || hasPokemon || raw.some((source) => source.kind === 'set' || source.kind === 'goal') ? (await internationalSets({}).catch(() => ({data: null}))).data || {} : {};
	const facts = await prefetchFacts(refsNeeded, context, setIndex);
	const factsOf = (catalog, cardId) => facts.get(indexKey(catalog, cardId)) || {};
	const typeOfPokemon = (dex) => (context.dexMap && context.typesMap
		? pokemonType(context.dexIndexed.get(dex) || [], context.typesMap, (id) => (setIndex[setIdOf(id, setsMap(setIndex))] || {}).releaseDate || '')
		: '');

	context.setIndex = setIndex;

	// An unread set is named by the set index when the phone has it.
	for (const ref of unread) {
		const named = (setIndex[(parseRef(ref) || {}).id] || {}).name;

		if (named) {
			labels[ref] = named;
		}
	}

	context.dexIndexed = context.dexMap ? dexIndex(context.dexMap) : new Map();

	const lists = [];

	for (const source of raw) {
		lists.push(await rowsOf(source, {byDex, context, factsOf, names, tables, typeOfPokemon}));
	}

	let rows = mergeRows(lists);

	if (wantsWishes && rows.some((row) => row.kind === 'pokemon' && !row.owned)) {
		const wishes = wishRows(wanted, {factsOf}).map((row) => cardRow({...row, dexIds: row.dexIds.length ? row.dexIds : (context.dexMap && context.dexMap[row.cardId]) || []}));

		rows = applyWishes(rows, wishes, {dropAttached: wishlistPicked}).rows;
	}

	// A Pokémon from a binder pocket has no type yet.
	if (context.typesMap) {
		rows = rows.map((row) => (row.kind === 'pokemon' && !row.type ? {...row, type: typeOfPokemon(row.dex)} : row));
	}

	return {context, gone, labels, notes, rows, titles, unread};
}

const setsMap = (setIndex) => new Map(Object.entries(setIndex || {}));

// One source as raw data: its title, and what rowsOf needs.
async function readSource({id, kind, lang}, context) {
	const {doc} = context;

	if (kind === 'set') {
		const [set, details] = await Promise.all([
			setDetail(lang, id).then((hit) => hit.data, () => null),
			setCards(catalogFor(lang), id).then((hit) => hit.data, () => null),
		]);

		// A set is not in the document, so a failed read cannot tell a set
		// that is gone from one that could not be reached (offline): the
		// pick is kept and marked, and read again next time.
		if (!set) {
			return {kind, title: id, unread: true};
		}

		return {catalog: catalogFor(lang), details, kind, lang, set, title: set.name};
	}

	if (kind === 'binder') {
		const binder = liveBinders(doc.binders || []).find((item) => item.id === id);

		if (!binder) {
			return null;
		}

		const pockets = binderPockets(binder, doc);

		return {
			cards: pockets.filter((pocket) => pocket.kind === 'card').map((pocket) => ({cardId: pocket.cardId, catalog: pocket.catalog, name: pocket.name})),
			kind,
			pocket: true,
			pockets,
			pokemon: pockets.some((pocket) => pocket.kind === 'pokemon'),
			title: binder.name,
		};
	}

	if (kind === 'list') {
		const goal = (doc.goals || []).find((item) => item && isLive(item) && item.id === id && isChecklist(item));

		return goal ? {goal, kind, pokemon: true, title: goal.name} : null;
	}

	if (kind === 'goal') {
		const goal = (doc.goals || []).find((item) => item && isLive(item) && item.id === id && isGoal(item));

		if (!goal) {
			return null;
		}

		if (isPokemonGoal(goal)) {
			return {goal, kind: 'pokemonGoal', pokemon: true, title: goal.name};
		}

		const computed = await computeGoal(goal, context.entries);

		return {
			cards: computed.cards.map((card) => ({cardId: card.cardId, catalog: card.catalog})),
			computed,
			goal,
			kind,
			title: goal.name,
		};
	}

	if (kind === 'wishlist') {
		const items = (doc.wishlist || []).filter((item) => item && isLive(item));

		return {cards: items.map((item) => ({cardId: item.card_id, catalog: item.catalog || 'international'})), items, kind, title: 'Wishlist'};
	}

	if (kind === 'collection') {
		const collection = liveCollections(doc.collections || []).find((item) => item.id === id);

		if (!collection) {
			return null;
		}

		const held = collectionEntries(collection, doc.cards || [], context.index);

		return {cards: held.map((entry) => ({cardId: entry.card_id, catalog: entry.catalog || 'international'})), entries: held, kind, title: collection.name};
	}

	return null;
}

// The rows of one source (after its facts are read).
async function rowsOf(source, {byDex, context, factsOf, names, tables, typeOfPokemon}) {
	const typeOf = (dex) => typeOfPokemon(dex);

	if (source.kind === 'set') {
		const {catalog, details, lang, set} = source;
		const owned = (await ownedInSet(context, catalog, set.id)) || new Map();
		const counted = (cardId) => {
			const languages = owned.get(cardId);

			return Boolean(languages) && (context.anyLanguage || languages.has(lang));
		};
		const rarities = Object.fromEntries(Object.entries(details || {}).map(([id, card]) => [id, card.rarity || '']));

		return setRows({
			catalog,
			counted,
			nameOf: (card) => shownName(catalog, card.name, tables),
			rarities,
			set,
			setCode: shopSetCode(catalog, set.id) || '',
			typeOf: (cardId) => (context.typesMap && context.typesMap[cardId]) || (context.index.get(indexKey(catalog, cardId)) || {}).types?.[0] || '',
		});
	}

	if (source.kind === 'binder') {
		return binderRows(source.pockets, {factsOf, names}).map((row) => (row.kind === 'pokemon' ? {...row, type: typeOf(row.dex)} : row));
	}

	if (source.kind === 'list') {
		return listRows(source.goal, {byDex, names, typeOf});
	}

	if (source.kind === 'pokemonGoal') {
		return pokemonGoalRows(source.goal, goalDex(source.goal), {byDex, names, typeOf});
	}

	if (source.kind === 'goal') {
		return goalCardRows(source.computed.states, {factsOf});
	}

	if (source.kind === 'wishlist') {
		return wishRows(source.items, {factsOf});
	}

	return collectionRows(source.entries, {factsOf});
}

// A set's owned cards: Map cardId -> Set of languages, as the Sets tab
// counts them (js/collection.js ownedBySet), read from the document.
async function ownedInSet(context, catalog, setId) {
	const out = new Map();

	for (const entry of context.entries) {
		if ((entry.catalog || 'international') !== catalog) {
			continue;
		}

		const record = context.index.get(indexKey(catalog, entry.card_id));
		const cut = String(entry.card_id || '').lastIndexOf('-');
		const of = (record && record.set_id) || (cut > 0 ? entry.card_id.slice(0, cut) : null);

		if (of !== setId) {
			continue;
		}

		if (!out.has(entry.card_id)) {
			out.set(entry.card_id, new Set());
		}

		out.get(entry.card_id).add(entry.language);
	}

	return out;
}

// How many cards a load reads one at a time from the catalog, at most (each
// is kept on the phone, so the next load asks for none of them).
const DETAIL_READS = 300;

// The facts of every card the sources name, from the card index first, and
// from the catalog for a card the phone has no record of (a wished card, a
// placeholder's card). A read that fails leaves the card with what the
// source itself knows.
async function prefetchFacts(refs, context, setIndex) {
	const out = new Map();
	const unread = [];
	const owned = new Set(context.entries.map((entry) => indexKey(entry.catalog || 'international', entry.card_id)));

	for (const {cardId, catalog} of refs) {
		const key = indexKey(catalog, cardId);

		if (out.has(key)) {
			continue;
		}

		const facts = factsFromIndex(key, context.index);

		out.set(key, facts);

		// A card with no record on the phone is read, and so is a card still
		// to find whose rarity the phone does not have (the rarity is on the
		// printed line); a card owned already keeps what the phone has.
		if (!facts.known || !facts.name || !facts.number || (!facts.rarity && !owned.has(key))) {
			unread.push({cardId, catalog, key});
		}
	}

	await pool(unread.slice(0, DETAIL_READS), 4, async ({cardId, catalog, key}) => {
		try {
			const detail = await importApi.cardDetail(catalogLanguage(catalog), cardId);

			if (detail) {
				out.set(key, {...out.get(key), ...factsFromDetail(detail), known: true});
			}
		}
		catch {
			// Not on the phone and not readable: the row keeps its id.
		}
	});

	for (const [key, facts] of out) {
		const catalog = key.slice(0, key.indexOf('|'));
		const cardId = key.slice(key.indexOf('|') + 1);
		const setId = facts.setId || setIdOf(cardId, setsMap(setIndex));
		const set = catalog === 'international' ? setIndex[setId] : null;

		facts.setId = setId;
		facts.setName = facts.setName || (set && set.name) || setId;
		facts.releaseDate = facts.releaseDate || (set && set.releaseDate) || '';
		facts.setCode = shopSetCode(catalog, setId) || '';
		facts.name = shownName(catalog, facts.name, context.tables, {dexIds: facts.dexIds});

		if (!facts.type && context.typesMap && context.typesMap[cardId]) {
			facts.type = context.typesMap[cardId];
		}

		if (!(facts.dexIds && facts.dexIds.length) && context.dexMap && context.dexMap[cardId]) {
			facts.dexIds = context.dexMap[cardId];
		}
	}

	return out;
}

// --------------------------------------------------------- the expansion

// Sort Set on Pokémon rows (plan section 4): each Pokémon's Western prints
// in the picked sets, from the bulk dex map, dressed with the set's own
// card list (name, number, rarity), one request per set that holds one,
// kept on the phone. Returns {printsOf(dex) -> card rows, notes}.
export async function loadExpansion({context, pickedSets, rows}) {
	const dexMap = context.dexMap;
	const notes = [];

	if (!dexMap) {
		return {notes: ['The card list for the Pokémon is not on this phone, so the cards could not be expanded.'], printsOf: () => []};
	}

	const picked = new Set(pickedSets);
	const knownSets = setsMap(context.setIndex || {});
	const perDex = new Map();
	const needed = new Set();

	for (const row of rows) {
		if (row.kind !== 'pokemon' || perDex.has(row.dex)) {
			continue;
		}

		const ids = (context.dexIndexed.get(row.dex) || []).filter((id) => picked.has(setIdOf(id, knownSets)));

		perDex.set(row.dex, ids);
		ids.forEach((id) => needed.add(setIdOf(id, knownSets)));
	}

	const sets = new Map();

	await pool([...needed], 4, async (setId) => {
		const hit = await setCards('international', setId).then((read) => read.data, () => null);

		if (hit) {
			sets.set(setId, hit);
		}
		else {
			notes.push(`The cards of ${(context.setIndex[setId] || {}).name || setId} could not be read.`);
		}
	});

	const byDex = new Map();

	for (const [dex, ids] of perDex) {
		byDex.set(dex, ids.map((id) => {
			const setId = setIdOf(id, knownSets);
			const set = context.setIndex[setId] || {};
			const card = (sets.get(setId) || {})[id] || {};

			return cardRow({
				cardId: id,
				catalog: 'international',
				dexIds: dexMap[id] || [],
				name: card.name || id,
				number: card.localId || id.slice(setId.length + 1),
				rarity: card.rarity || '',
				releaseDate: set.releaseDate || '',
				setCode: shopSetCode('international', setId) || '',
				setId,
				setName: set.name || setId,
				type: (context.typesMap && context.typesMap[id]) || '',
			});
		}));
	}

	return {notes, printsOf: (dex) => byDex.get(dex) || []};
}

// Sort Type's typesOf for buildGroups: a Pokémon row's energy types among
// its cards in the picked sets (js/checklist-print.js pokemonTypes, Eric,
// 2026-12-10), worked out once per Pokémon. Null without the type map.
export function pokemonTypesIn(context, pickedSets) {
	if (!context || !context.dexIndexed || !context.typesMap) {
		return null;
	}

	const picked = new Set(pickedSets);
	const known = setsMap(context.setIndex || {});
	const memo = new Map();

	return (row) => {
		if (!memo.has(row.dex)) {
			const ids = (context.dexIndexed.get(row.dex) || []).filter((id) => picked.has(setIdOf(id, known)));

			memo.set(row.dex, pokemonTypes(ids, context.typesMap));
		}

		return memo.get(row.dex);
	};
}
