// Pokémon checklists (DESIGN.md section 11, "Pokémon checklists"): a goal
// over a list of National Dex numbers, ticked automatically from the owned
// cards.
//
// A checklist is an entry in the person's goals list (DESIGN.md section 4):
//   {id, kind, target, level, name, dex_list, hand_ticks, languages?,
//    created_at, updated_at, deleted_at}
// kind is region (target is a region id), every_pokemon, or custom_pokemon
// (dex_list holds the numbers); the set and artist kinds are js/goals.js's
// and share the saving below. hand_ticks maps a dex number to the time it
// was ticked, and hand_unticks (when present) a dex number to the time a
// hand tick was taken away. Hand ticks are retired (Eric, 2026-10-06: a tick
// with no card to show for it is a "trust me", and a stray tap made one):
// nothing makes them now and nothing counts them, but old ones stay in the
// document so older phones still merge it. Only the definition is stored;
// what is owned is computed. An optional order places a checklist among the
// checklists, and a set or artist goal among the goals (js/reorder.js).
//
// No DOM here, so Node can load the pure parts (regions, tallying).

import {cardIndex, dexPending, importApi, indexKey, savedCardRecords} from './catalog.js';
import {isLive, loadDocument, mergeIntoLocal, newId, nowIso} from './collection.js';
import {database, timedCache} from './idb.js';
import {
	LIST_LANGUAGE_CODES,
	NEW_LIST_LANGUAGES,
	POKEAPI_NAME_TABLES,
	catalogLanguage,
	cleanListLanguages,
	countsOnList,
	isAsian,
	listLanguagesToSave,
	namesListLanguages,
	sortLanguages,
} from './languages.js';
import {nextStamp, restoreEntry, stampEntry} from './merge.js';
import {dexFromName, dexFromNames} from './names.js';
import {byCreated, orderForNew, sortByOrder, withOrders} from './reorder.js';
import {fetchJson, graphql, pool} from './tcgdex.js';

export const MAX_DEX = 1025;

// National Dex ranges.
export const REGIONS = [
	{first: 1, generation: 1, id: 'kanto', last: 151, name: 'Kanto'},
	{first: 152, generation: 2, id: 'johto', last: 251, name: 'Johto'},
	{first: 252, generation: 3, id: 'hoenn', last: 386, name: 'Hoenn'},
	{first: 387, generation: 4, id: 'sinnoh', last: 493, name: 'Sinnoh'},
	{first: 494, generation: 5, id: 'unova', last: 649, name: 'Unova'},
	{first: 650, generation: 6, id: 'kalos', last: 721, name: 'Kalos'},
	{first: 722, generation: 7, id: 'alola', last: 809, name: 'Alola'},
	{first: 810, generation: 8, id: 'galar', last: 898, name: 'Galar'},
	{first: 899, generation: 8, id: 'hisui', last: 905, name: 'Hisui'},
	{first: 906, generation: 9, id: 'paldea', last: 1025, name: 'Paldea'},
];

const ROMAN = ['', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'];

// A regional form's name prefix to the region it belongs to.
const FORMS = {alolan: 'alola', galarian: 'galar', hisuian: 'hisui', paldean: 'paldea'};

// The region and generation after a Pokemon's name ("Kanto I"), from its
// National Dex numbers; a regional form ("Alolan Vulpix") shows its form's
// region. Trainers and Energy, with no Dex numbers, get "". Hisui is
// Legends: Arceus, a generation 8 game.
export function regionTag(dexIds, names = []) {
	const ids = (Array.isArray(dexIds) ? dexIds : [dexIds]).map(Number).filter((n) => Number.isInteger(n) && n > 0);
	if (!ids.length) {
		return '';
	}
	const words = names.filter(Boolean).map((name) => String(name).toLowerCase());
	const form = Object.keys(FORMS).find((prefix) => words.some((name) => name.startsWith(`${prefix} `) || name.includes(` ${prefix} `)));
	const regions = form ? [regionById(FORMS[form])] : ids.map((n) => REGIONS.find((region) => n >= region.first && n <= region.last));
	return [...new Set(regions.filter(Boolean).map((region) => `${region.name} ${ROMAN[region.generation]}`))].join(', ');
}

export const CHECKLIST_KINDS = ['region', 'every_pokemon', 'custom_pokemon'];

const range = (first, last) => Array.from({length: last - first + 1}, (_, i) => first + i);

export const validDex = (n) => Number.isInteger(n) && n >= 1 && n <= MAX_DEX;

export const regionById = (id) => REGIONS.find((region) => region.id === id) || null;

export const isChecklist = (goal) => Boolean(goal) && CHECKLIST_KINDS.includes(goal.kind);

// The numbers a checklist covers, in Dex order.
export function checklistDex(goal) {
	if (!goal) {
		return [];
	}

	if (goal.kind === 'every_pokemon') {
		return range(1, MAX_DEX);
	}

	if (goal.kind === 'region') {
		const region = regionById(goal.target);

		return region ? range(region.first, region.last) : [];
	}

	if (goal.kind === 'custom_pokemon') {
		return [...new Set((goal.dex_list || []).map(Number).filter(validDex))].sort((a, b) => a - b);
	}

	return [];
}

export const dexLabel = (n) => `#${String(n).padStart(3, '0')}`;

// Owned and missing counts for one checklist. Old hand ticks never count
// (see the top of this file).
export function progress(goal, byDex) {
	const dex = checklistDex(goal);
	const owned = dex.filter((n) => byDex.has(n)).length;

	return {missing: dex.length - owned, owned, total: dex.length};
}

// ------------------------------------------------------------- saving
//
// js/collection.js has no generic save for lists other than cards, so a
// changed goal entry is merged in through mergeIntoLocal, the same entry by
// entry merge a sync uses: the entry carries a newer updated_at, so it wins.
// That save is marked as coming from the sync, which does not schedule a
// push, so this module asks the sync to run a moment later. The sync counts
// the entry as changed against what the server last held and pushes it;
// signed out or offline, it waits on the phone like any other edit.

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

async function saveGoal(entry) {
	await mergeIntoLocal({goals: [entry]});
	schedulePush();

	return entry;
}

async function saveGoals(entries) {
	if (entries.length) {
		await mergeIntoLocal({goals: entries});
		schedulePush();
	}

	return entries;
}

// The checklists in the order the person set (js/reorder.js), the ones
// with no order last, oldest first.
export const sortChecklists = (goals) => sortByOrder(goals, byCreated);

export async function listChecklists() {
	const doc = await loadDocument();

	return sortChecklists(doc.goals.filter((goal) => isLive(goal) && isChecklist(goal)));
}

export async function getChecklist(id) {
	return (await listChecklists()).find((goal) => goal.id === id) || null;
}

// Changes run one at a time, each reading the entry the last one saved, so
// two quick taps cannot overwrite each other's tick.
let queue = Promise.resolve();

function serial(work) {
	const run = queue.then(work, work);

	queue = run.catch(() => {});

	return run;
}

// Any live goal by id, a checklist or a set or artist goal (js/goals.js):
// renaming, deleting, and the languages setting work the same on both.
export async function getGoalEntry(id) {
	const doc = await loadDocument();

	return doc.goals.find((goal) => goal.id === id && isLive(goal)) || null;
}

const changeChecklist = (id, change) => serial(async () => {
	const goal = await getGoalEntry(id);

	if (!goal) {
		throw new Error('This list is not on this phone. It may have been deleted.');
	}

	// A copy: the merge compares versions, so the stored entry must not be
	// changed in place.
	const next = structuredClone(goal);

	change(next);
	next.updated_at = nextStamp(goal.updated_at);

	// A delete carries the same stamp, so it is never older than the version
	// it removed.
	if (next.deleted_at && !goal.deleted_at) {
		next.deleted_at = next.updated_at;
	}

	// Stamped field by field, so another phone's edit to other fields (or
	// other ticks) of the same list survives the merge.
	return saveGoal(stampEntry(goal, next));
});

// For js/goals.js: a change to any goal, saved as a checklist's is, and a
// new goal entry saved in turn with the other changes.
export const changeGoal = changeChecklist;

// A new goal entry goes to the end of its section (the checklists, or the
// set and artist goals: isPart tells them apart): one more than the highest
// order there, or none while the section has none (js/reorder.js).
export const saveNewGoal = (entry, isPart = () => true) => serial(async () => {
	const doc = await loadDocument();
	const order = orderForNew((doc.goals || []).filter((goal) => goal && isLive(goal) && isPart(goal)));

	return saveGoal(order === null ? entry : {...entry, order});
});

// Writes new orders, [{id, order}], for checklists and goals alike (one
// list in the document), and resolves to the saved entries.
export const reorderGoals = (changes) => serial(async () => saveGoals(withOrders((await loadDocument()).goals, changes)));

// Brings a deleted checklist or goal back on purpose (js/merge.js
// restoreEntry), for Undo after a delete: every field as it was, its order
// too, so it returns to its place.
export const restoreGoal = (id) => serial(async () => {
	const goal = ((await loadDocument()).goals || []).find((one) => one && one.id === id);

	if (!goal || !goal.deleted_at) {
		return goal || null;
	}

	return saveGoal(restoreEntry(goal));
});

// kind region: {target}; custom_pokemon: {dex_list}; every_pokemon: nothing.
export async function createChecklist({dex_list = null, kind, name, target = null}) {
	if (!CHECKLIST_KINDS.includes(kind)) {
		throw new Error(`Unknown checklist kind ${kind}.`);
	}

	if (kind === 'region' && !regionById(target)) {
		throw new Error(`Unknown region ${target}.`);
	}

	const list = kind === 'custom_pokemon' ? [...new Set((dex_list || []).map(Number).filter(validDex))].sort((a, b) => a - b) : null;

	if (kind === 'custom_pokemon' && !list.length) {
		throw new Error('Pick at least one Pokémon.');
	}

	const at = nowIso();

	return saveNewGoal({
		created_at: at,
		deleted_at: null,
		dex_list: list,
		hand_ticks: {},
		id: newId(),
		kind,
		// A new list names no languages, so it counts every copy until its
		// languages are picked (js/languages.js NEW_LIST_LANGUAGES).
		...(NEW_LIST_LANGUAGES ? {languages: [...NEW_LIST_LANGUAGES]} : {}),
		level: null,
		name: String(name || '').trim() || defaultName(kind, target),
		target: kind === 'region' ? target : null,
		updated_at: at,
	}, isChecklist);
}

export function defaultName(kind, target) {
	if (kind === 'every_pokemon') {
		return 'Every Pokémon';
	}

	if (kind === 'region') {
		return (regionById(target) || {name: 'Region'}).name;
	}

	return 'My list';
}

export const renameChecklist = (id, name) => changeChecklist(id, (goal) => {
	const trimmed = String(name || '').trim();

	if (!trimmed) {
		throw new Error('A list needs a name.');
	}

	goal.name = trimmed;
});

export const setDexList = (id, dexList) => changeChecklist(id, (goal) => {
	const list = [...new Set((dexList || []).map(Number).filter(validDex))].sort((a, b) => a - b);

	if (!list.length) {
		throw new Error('Pick at least one Pokémon.');
	}

	goal.dex_list = list;
});

// Soft delete: the entry stays as a tombstone, so a phone holding an older
// copy cannot bring the list back. Undo is restoreGoal.
export const deleteChecklist = (id) => changeChecklist(id, (goal) => {
	goal.deleted_at = nowIso();
});

// ------------------------------------------------------ list languages
//
// Each list's languages (DESIGN.md section 11, "Every card of a Pokémon"):
// the prints a Pokémon's cards screen shows (js/pokemon-cards.js), and the
// languages a copy must be in to count as owned, on that screen, in the
// list's ticks, counts, ring, and Value, and in a binder made from the list
// (js/binder-sources.js; Eric, 2026-11-05). Stored on the goal as languages, a list of language codes.
// A list with none names no languages and counts a copy in any language:
// the lists made before languages decided ticks keep counting as they did
// (plans/roadmap.md, "Open Decisions for Eric"), and so does a new list
// until its languages are picked. The rules are js/languages.js's.

export const ALL_LIST_LANGUAGES = LIST_LANGUAGE_CODES;

// Whether the list names its own languages.
export const namesLanguages = namesListLanguages;

// The list's languages; every list language for a list that names none.
export function listLanguages(goal) {
	const saved = cleanListLanguages(goal && goal.languages);

	return saved.length ? saved : [...ALL_LIST_LANGUAGES];
}

// languages null (Any language) removes the field, so the list counts a
// copy in any language again, German, Spanish, Italian, and copies with no
// language recorded included, which no set of the codes above can say.
// Every list language chosen means the same, and is saved the same way,
// except on a Pokémon goal, which keeps the languages ticked as they are
// (js/languages.js listLanguagesToSave exact).
export const setListLanguages = (id, languages) => changeChecklist(id, (goal) => {
	if (languages !== null && !cleanListLanguages(languages).length) {
		throw new Error('Pick at least one language.');
	}

	const list = listLanguagesToSave(languages, {exact: goal.kind === 'pokemon'});

	if (list === null) {
		delete goal.languages;

		return;
	}

	goal.languages = list;
});

// The live copies in one of these languages.
export const entriesInLanguages = (entries, languages) => {
	const allowed = new Set(languages);

	return (entries || []).filter((entry) => isLive(entry) && allowed.has(entry.language));
};

// A list's ticks from resolveOwned's byDex (every copy): the same map for a
// list that names no languages, else one holding only the copies in its
// languages, with the numbers left with none taken out. Worked out once per
// byDex and set of languages, since the lists screen asks for every list.
const byDexMemo = new WeakMap();

export function listByDex(goal, byDex) {
	if (!byDex || !namesListLanguages(goal)) {
		return byDex;
	}

	const key = cleanListLanguages(goal.languages).join(',');
	let byLanguages = byDexMemo.get(byDex);

	if (!byLanguages) {
		byLanguages = new Map();
		byDexMemo.set(byDex, byLanguages);
	}

	if (!byLanguages.has(key)) {
		const out = new Map();

		for (const [n, entries] of byDex) {
			const kept = entries.filter((entry) => countsOnList(goal, entry));

			if (kept.length) {
				out.set(n, kept);
			}
		}

		byLanguages.set(key, out);
	}

	return byLanguages.get(key);
}

// Why a number is not ticked though a copy of it is owned (Eric,
// 2026-11-05): the languages of the copies of n that byDex holds (every
// copy, resolveOwned's) when none of them counts on the list, in the
// table's order, so its row can show their flags. Empty when n is ticked,
// not owned at all, or the list names no languages (then every copy
// counts). A copy with no language recorded gives null.
export function ownedElsewhere(goal, byDex, n) {
	if (!byDex || !namesListLanguages(goal) || !byDex.has(n) || listByDex(goal, byDex).has(n)) {
		return [];
	}

	const codes = new Set(byDex.get(n).filter(isLive).map((entry) => entry.language || null));

	return [...sortLanguages([...codes].filter(Boolean)), ...(codes.has(null) ? [null] : [])];
}

// ------------------------------------------------------------ the cache

const DB_NAME = 'card-tracker-checklists';
const STORE = 'cache';

const cacheDb = database(DB_NAME, [STORE]);
const {get: cacheGet, put: cachePut} = timedCache(cacheDb, STORE);

// ----------------------------------------------------------- fetching

// TCGdex and PokeAPI are read through js/tcgdex.js's fetch, with four
// attempts: these are one-off downloads a later visit would otherwise wait
// for (DESIGN.md section 5).
const ATTEMPTS = 4;

const online = () => typeof navigator === 'undefined' || navigator.onLine !== false;

const postGraphql = (url, query) => fetchJson(url, {
	attempts: ATTEMPTS,
	init: {
		body: JSON.stringify({query}),
		headers: {'content-type': 'application/json'},
		method: 'POST',
	},
});

// ------------------------------------------------ which Pokémon is owned
//
// Entries store card_id and catalog, not dex numbers, so each owned card is
// resolved to the National Dex numbers on its TCGdex record (dexId, a list:
// TAG TEAM cards hold several).
//
// The international catalog: one request. TCGdex's GraphQL endpoint returns
// the id and dexId of every card in one response ({cards {id dexId}}, about
// 24,000 cards and 750 KB on 2026-10-01), where the REST API needs one
// request per card or per Pokémon. It is kept in IndexedDB and fetched again
// only when an owned card is missing from it (a new set) and the copy is
// more than 12 hours old, or once it is 30 days old.
//
// GraphQL answers in English only, so Japanese, Korean, and Chinese cards are
// read one card at a time (cache first, shared with the card detail view),
// four at a time. So is any international card the bulk list lacks. Cards
// whose records are already on the phone are read from there, every one of
// them, and only the reads that need the network count against
// SINGLE_CARD_LIMIT a visit, so a large Asian collection fills in over a few
// visits.

const INTERNATIONAL_KEY = 'dexmap:international';
const REFETCH_FOR_NEW_AFTER_MS = 12 * 60 * 60 * 1000;
const REFETCH_AFTER_MS = 30 * 24 * 60 * 60 * 1000;
const SINGLE_CARD_LIMIT = 300;
const CONCURRENCY = 4;

// GraphQL cards -> {cardId: [dex, ...]}; a card with no dexId (a Trainer or
// an Energy) maps to an empty list, so it reads as known.
export function dexMapFrom(json) {
	const cards = (json && json.data && json.data.cards) || null;

	if (!Array.isArray(cards)) {
		throw new Error('TCGdex sent no card list.');
	}

	const map = {};

	for (const card of cards) {
		if (card && card.id) {
			map[card.id] = Array.isArray(card.dexId) ? card.dexId.filter(validDex) : [];
		}
	}

	return map;
}

export const fetchInternationalDexMap = async () => dexMapFrom({data: await graphql('{ cards { id dexId } }', {attempts: ATTEMPTS})});

// Energy types for every Western card, for the printed checklist's Type sort
// (js/checklist-print.js; plans/checklist-print-plan.md section 4): its own
// bulk request and its own stored copy, so the dex map above, and everything
// that pins its query, stays as it was, and only a person who sorts by type
// downloads the extra. {cardId: group}: a card's first energy type ("Fire"),
// else its category when that is Trainer or Energy, else '' (known, with
// no group). A card the map lacks is unknown, never dropped.
export const TYPES_QUERY = '{ cards { id types category } }';

const TYPES_KEY = 'dextypes:international';

export function typesMapFrom(json) {
	const cards = (json && json.data && json.data.cards) || null;

	if (!Array.isArray(cards)) {
		throw new Error('TCGdex sent no card list.');
	}

	const map = {};

	for (const card of cards) {
		if (card && card.id) {
			const type = Array.isArray(card.types) ? card.types.find((item) => typeof item === 'string' && item) : null;

			map[card.id] = type || (card.category === 'Trainer' || card.category === 'Energy' ? card.category : '');
		}
	}

	return map;
}

export const fetchInternationalTypes = async () => typesMapFrom({data: await graphql(TYPES_QUERY, {attempts: ATTEMPTS})});

let typesMemo = null;
let typesDownload = null;
let typesFailure = 0;

// The type map: the copy on the phone while it is under 30 days old, and
// under 12 hours old when ids (card IDs the caller needs) holds one it
// lacks; else a download. The copy on the phone is returned when the
// download fails. {error, map}
export async function internationalTypesMap({ids = [], onProgress = () => {}} = {}) {
	const hit = typesMemo || await cacheGet(TYPES_KEY);

	typesMemo = hit || null;

	const age = hit ? Date.now() - hit.at : Infinity;
	const lacking = hit ? ids.some((id) => !(id in hit.data)) : true;
	const due = !hit || age > REFETCH_AFTER_MS || (lacking && age > REFETCH_FOR_NEW_AFTER_MS);

	if (!due || !online() || Date.now() - typesFailure < RETRY_LIST_AFTER_MS) {
		return {error: null, map: hit ? hit.data : null};
	}

	onProgress({stage: 'types'});

	if (!typesDownload) {
		typesDownload = (async () => {
			try {
				const map = await fetchInternationalTypes();

				typesMemo = {at: Date.now(), data: map};
				await cachePut(TYPES_KEY, map);

				return {error: null, map};
			}
			catch (err) {
				typesFailure = Date.now();

				return {error: err, map: null};
			}
		})().finally(() => {
			typesDownload = null;
		});
	}

	const result = await typesDownload;

	return result.map ? result : {error: result.error, map: hit ? hit.data : null};
}

// The map stays in memory for the visit after its first read: it is large,
// and every list view needs it.
let mapMemo = null;
let lastFailure = 0;
let download = null;

const RETRY_LIST_AFTER_MS = 5 * 60 * 1000;

async function internationalMap(ids, onProgress, force, pending = new Set()) {
	const hit = mapMemo || await cacheGet(INTERNATIONAL_KEY);

	mapMemo = hit || null;

	const age = hit ? Date.now() - hit.at : Infinity;
	// A Pokémon the map gives no number while the phone knows it is a
	// Pokémon (dexPending) counts as one the map lacks: TCGdex filled it in
	// after the map was saved.
	const unknown = hit ? ids.filter((id) => !(id in hit.data) || (pending.has(id) && !(hit.data[id] || []).length)).length : ids.length;
	const due = !hit || age > REFETCH_AFTER_MS || (unknown > 0 && age > REFETCH_FOR_NEW_AFTER_MS);

	// After a failed download, wait a few minutes before the next try, so
	// moving between views does not download it again and again.
	if (!due || !online() || !ids.length || (!force && Date.now() - lastFailure < RETRY_LIST_AFTER_MS)) {
		return {error: null, map: hit ? hit.data : null};
	}

	onProgress({stage: 'list'});

	// Two screens asking at once share one download.
	if (!download) {
		download = (async () => {
			try {
				const map = await fetchInternationalDexMap();

				mapMemo = {at: Date.now(), data: map};
				await cachePut(INTERNATIONAL_KEY, map);

				return {error: null, map};
			}
			catch (err) {
				lastFailure = Date.now();

				return {error: err, map: null};
			}
		})().finally(() => {
			download = null;
		});
	}

	const result = await download;

	return result.map ? result : {error: result.error, map: hit ? hit.data : null};
}

// The bulk map itself, for the screen that lists every card of a Pokémon
// (js/pokemon-cards.js): the copy on the phone while it is under 30 days
// old, else a download, shared with any download already running. The
// copy on the phone is returned when the download fails. {error, map}
export async function internationalDexMap({force = false, onProgress = () => {}} = {}) {
	const hit = mapMemo || await cacheGet(INTERNATIONAL_KEY);

	mapMemo = hit || null;

	if (hit && Date.now() - hit.at <= REFETCH_AFTER_MS) {
		return {error: null, map: hit.data};
	}

	// No card ID is empty, so '' reads as a card the map lacks, which makes
	// internationalMap download it.
	return internationalMap([''], onProgress, force);
}

const cardKey = (entry) => indexKey(entry.catalog, entry.card_id);

// One request per card even when two screens resolve at once.
const cardRequests = new Map();

function cardDetailShared(lang, cardId) {
	const key = `${lang}|${cardId}`;

	if (!cardRequests.has(key)) {
		cardRequests.set(key, importApi.cardDetail(lang, cardId).finally(() => cardRequests.delete(key)));
	}

	return cardRequests.get(key);
}

// Owned entries by dex number: Map dex -> [entry, ...]. dexOf(entry) returns
// the card's dex numbers, or null when it is not known.
export function tallyOwned(entries, dexOf) {
	const byDex = new Map();

	for (const entry of entries) {
		if (!isLive(entry)) {
			continue;
		}

		for (const n of new Set(dexOf(entry) || [])) {
			if (!byDex.has(n)) {
				byDex.set(n, []);
			}

			byDex.get(n).push(entry);
		}
	}

	return byDex;
}

// Resolves the cards in `entries` to dex numbers. Returns
// {byDex, unresolved, error}: unresolved counts distinct cards whose numbers
// are not known yet (offline before the first visit, or past the per-visit
// limit). force skips the wait after a failed download (Try again).
// onProgress({stage: 'list'}) runs before the bulk download and
// onProgress({stage: 'cards', done, total}) as single cards come in.
// A card's Pokédex numbers from its TCGdex record: its dexId, or for a
// Japanese, Korean, or Chinese print whose record has none (SV7a-019
// ラティアスex, Eric's Latias, 2026-11-24), the numbers its printed name
// gives (js/names.js dexFromName), read from the species names saved on the
// phone. A twin cannot lend them: twins are matched on dexId (js/twins.js).
async function recordDex(detail, catalog) {
	const own = Array.isArray(detail.dexId) ? detail.dexId.filter(validDex) : [];

	if (own.length || !catalog || catalog === 'international' || detail.category !== 'Pokemon') {
		return own;
	}

	const tables = await speciesNames().catch(() => null);

	return dexFromName({category: detail.category, lang: catalogLanguage(catalog), name: detail.name}, tables).filter(validDex);
}

// A hand-made card's Pokédex numbers (js/custom-card.js): the Pokémon picked
// on its form, else what its name reads as in any language, "古空棘鱼" or
// "Relicanth" (Eric's hand-made Gem Pack Relicanth, 2026-11-24); else none.
async function customDex(entry) {
	if (validDex(entry.dex_number)) {
		return [entry.dex_number];
	}

	const tables = await speciesNames().catch(() => null);

	return dexFromNames(entry.name_local, [entry.language].filter(Boolean), tables).filter(validDex);
}

export async function resolveOwned(entries, {force = false, isAlive = () => true, onProgress = () => {}} = {}) {
	const live = entries.filter((entry) => isLive(entry) && entry.card_id);
	const cards = new Map();
	const known = new Map();

	for (const entry of live) {
		if (entry.catalog === 'custom') {
			// Every copy carries the card's fields; the first one read stands.
			if (!known.has(cardKey(entry))) {
				known.set(cardKey(entry), await customDex(entry));
			}

			continue;
		}

		cards.set(cardKey(entry), {cardId: entry.card_id, catalog: entry.catalog, language: entry.language});
	}

	const international = [...cards.values()].filter((card) => card.catalog === 'international').map((card) => card.cardId);
	const index = await cardIndex().catch(() => new Map());
	const pending = new Set(international.filter((id) => dexPending(index.get(indexKey('international', id)))));
	const {error, map} = await internationalMap(international, onProgress, force, pending);

	if (map) {
		for (const id of international) {
			// A pending Pokémon the map still gives no number is read on its
			// own below.
			if (id in map && !(pending.has(id) && !(map[id] || []).length)) {
				known.set(indexKey('international', id), map[id]);
			}
		}
	}

	const singles = [...cards.entries()].filter(([key]) => !known.has(key));

	// Every record already saved on the phone first, in one read and with no
	// request, so the limit below never keeps the same cards out visit after
	// visit.
	if (singles.length) {
		const saved = await savedCardRecords(singles.map(([, card]) => ({card_id: card.cardId, catalog: card.catalog, language: card.language})));

		for (const [key, card] of singles) {
			const detail = saved.get(indexKey(card.catalog || 'international', card.cardId));

			if (detail) {
				known.set(key, await recordDex(detail, card.catalog));
			}
		}
	}

	const wanted = singles.filter(([key]) => !known.has(key)).slice(0, SINGLE_CARD_LIMIT);
	let done = 0;

	if (wanted.length) {
		onProgress({done, stage: 'cards', total: wanted.length});
	}

	await pool(wanted, CONCURRENCY, async ([key, card]) => {
		if (!isAlive()) {
			return;
		}

		// A Western card the English list lacks may exist only in its own
		// language (a Brazilian promo), so that is tried second.
		const languages = card.catalog === 'international'
			? [...new Set(['en', card.language].filter((lang) => lang && !isAsian(lang)))]
			: [catalogLanguage(card.catalog)];

		for (const lang of languages) {
			try {
				// Cache first. Offline, a card not saved yet fails at once:
				// the catalog retries only while the phone is online.
				const detail = await cardDetailShared(lang, card.cardId);

				if (detail) {
					known.set(key, await recordDex(detail, card.catalog));
					break;
				}
			}
			catch {
				// Unresolved for this visit.
			}
		}

		done++;
		onProgress({done, stage: 'cards', total: wanted.length});
	});

	const byDex = tallyOwned(live, (entry) => known.get(cardKey(entry)) || null);
	const unresolved = [...cards.keys()].filter((key) => !known.has(key)).length;

	return {byDex, error, unresolved};
}

// ------------------------------------------------------- Pokémon names
//
// Species names in every language the app shows, in one request: PokeAPI's
// GraphQL endpoint gives the official names of all 1,025 species in
// English, Japanese, Japanese romaji (ja-roma), Korean, and Simplified and
// Traditional Chinese (about 460 KB, 7,175 rows, checked 2026-10-01). The
// English ones are display names ("Mr. Mime", "Nidoran♀"); the others give
// Asian prints their English name and reading (js/names.js). When the
// request fails, the REST species list gives the English names as slugs in
// one request too ("mr-mime"), which read well enough capitalized. Kept in
// IndexedDB; names do not change, so it is read once a device, and works
// offline after that.

const POKEAPI_GRAPHQL = 'https://graphql.pokeapi.co/v1beta2';
const POKEAPI_SPECIES = `https://pokeapi.co/api/v2/pokemon-species?limit=${MAX_DEX}`;
const NAMES_KEY = 'names:v2';

// The English-only list an earlier version kept, read while offline.
const OLD_NAMES_KEY = 'names:en';

// PokeAPI's language IDs (its language table, 2026-10-01): each language's
// own names (js/languages.js), and the Japanese reading in Latin letters.
const NAME_LANGUAGES = {...POKEAPI_NAME_TABLES, 2: 'ja-roma'};

const emptyNames = () => Array(MAX_DEX + 1).fill(null);

const emptyTables = () => Object.fromEntries(Object.values(NAME_LANGUAGES).map((language) => [language, emptyNames()]));

const complete = (names) => Boolean(names) && names.filter(Boolean).length >= MAX_DEX;

const titleCase = (slug) => slug.split('-').map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join(' ');

export const speciesNamesQuery = () =>
	`{ pokemonspeciesname(where: {language_id: {_in: [${Object.keys(NAME_LANGUAGES).join(', ')}]}, pokemon_species_id: {_lte: ${MAX_DEX}}}) { language_id name pokemon_species_id } }`;

// GraphQL rows -> tables. A row with no language the app reads is skipped.
export function speciesTablesFrom(json, tables = emptyTables()) {
	for (const row of (json && json.data && json.data.pokemonspeciesname) || []) {
		const language = NAME_LANGUAGES[row && row.language_id];

		if (language && validDex(row.pokemon_species_id) && row.name) {
			tables[language][row.pokemon_species_id] = row.name;
		}
	}

	return tables;
}

// {tables, final}: final when GraphQL answered with every English name, so
// the set is kept for good. A species PokeAPI has no name for in some
// language stays null there; it does not make the phone ask again.
async function fetchNames() {
	const tables = emptyTables();
	let answered = false;

	try {
		speciesTablesFrom(await postGraphql(POKEAPI_GRAPHQL, speciesNamesQuery()), tables);
		answered = true;
	}
	catch {
		// Fall back to the slugs below.
	}

	const final = answered && complete(tables.en);

	if (!complete(tables.en)) {
		try {
			const json = await fetchJson(POKEAPI_SPECIES, {attempts: ATTEMPTS});

			for (const row of (json && json.results) || []) {
				const n = Number((/\/(\d+)\/?$/.exec(row.url) || [])[1]);

				if (validDex(n) && !tables.en[n]) {
					tables.en[n] = titleCase(row.name);
				}
			}
		}
		catch {
			// Numbers only until the next visit with a connection.
		}
	}

	return {final, tables};
}

const known = (tables) => Object.values(tables).reduce((sum, names) => sum + names.filter(Boolean).length, 0);

let namesPromise = null;
let namesFinal = false;

// {en, ja, 'ja-roma', ko, 'zh-hans', 'zh-hant'}, each an array indexed by
// dex number; a name not known yet is null.
export function speciesNames() {
	if (!namesPromise) {
		namesPromise = (async () => {
			const hit = await cacheGet(NAMES_KEY);

			if (hit && hit.data.final) {
				namesFinal = true;

				return hit.data.tables;
			}

			if (!online()) {
				if (hit) {
					return hit.data.tables;
				}

				const old = await cacheGet(OLD_NAMES_KEY);

				return {...emptyTables(), en: old ? old.data : emptyNames()};
			}

			const {final, tables} = await fetchNames();

			// A copy no better than the saved one is not kept.
			if (hit && !final && known(hit.data.tables) >= known(tables)) {
				return hit.data.tables;
			}

			if (known(tables)) {
				await cachePut(NAMES_KEY, {final, tables});
			}

			namesFinal = final;

			return tables;
		})().catch(() => emptyTables());

		// A partial set is tried again on the next view.
		namesPromise.then(() => {
			if (!namesFinal) {
				namesPromise = null;
			}
		});
	}

	return namesPromise;
}

// The English names alone: an array indexed by dex number.
export const pokemonNames = async () => (await speciesNames()).en || emptyNames();

export const nameOf = (names, n) => (names && names[n]) || `Pokémon ${dexLabel(n)}`;

// Sprites from the PokeAPI sprite repository.
export const spriteUrl = (n) => `https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/${n}.png`;

// The catalog records for the owned cards of one Pokémon, for the list a
// tap opens: [{entries, record, catalog, cardId}], one per card.
export async function ownedCards(entries) {
	const index = await cardIndex();
	const byCard = new Map();

	for (const entry of entries) {
		const key = cardKey(entry);

		if (!byCard.has(key)) {
			byCard.set(key, {cardId: entry.card_id, catalog: entry.catalog, entries: [], record: index.get(key) || null});
		}

		byCard.get(key).entries.push(entry);
	}

	return [...byCard.values()];
}
