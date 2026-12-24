// The card a copy belongs on once its language changes (Eric, 2026-12-24:
// "i should be able to easily switch the language of a registered copy...
// sometimes it saves as the wrong one"; plans/edit-one-copy.md). Portuguese
// and English copies share one record, and so do Japanese and Korean ones
// (DESIGN.md section 5), but a Portuguese copy that is really Korean is on
// another card's record: it has to move there, or it counts for the wrong
// set, shows the wrong number, and has the wrong prices.
//
// Finding the card, what a move changes on the copy, and which finish it
// keeps. No DOM here, so Node tests it (tests/copy-print.test.mjs). The
// panel is js/copy-print-view.js, the save js/collection.js moveCopies.

import {importApi} from './catalog.js';
import {listCards} from './collection.js';
import {GENERIC, plainKind, RAW, rawWordOf} from './generic-finish.js';
import {catalogFor, catalogLanguage, copyLanguageCodes} from './languages.js';
import {asianPrint, westernPrints} from './scan/asian-print.js';
import {ensureTwin, loadTwins, twinState} from './twins.js';

// Whether a copy in this language can stay on a record of this catalog.
export const keptIn = (catalog, language) => copyLanguageCodes(catalog).includes(language);

// The most cards offered to pick from.
export const MOST_PRINTS = 6;

export const printKeyOf = (print) => `${print.catalog}|${print.id}`;

// {catalog, id, image, localId, name, official, setName}, from what the
// lookups and the search answer.
export const asPrint = (found, catalog) => ({
	catalog,
	id: found.id,
	image: found.image || null,
	localId: found.localId || null,
	name: found.shown || found.name || found.id,
	official: found.official || null,
	setName: found.setName || found.setId || null,
});

export const printNumber = (print) => [print.localId, print.official].filter(Boolean).join('/');

const DEFAULT_API = {
	asianPrint,
	cardDetail: importApi.cardDetail,
	ensureTwin,
	listCards,
	loadTwins,
	twinState,
	westernPrints,
};

const NONE = {prints: [], sure: false};

// The Japanese cards the person owns whose international print is this card,
// as this phone knows them (their own answers in card detail included).
async function ownedPrints(cardId, api) {
	await api.loadTwins();

	const ids = [...new Set((await api.listCards()).filter((entry) => entry.catalog === 'ja').map((entry) => entry.card_id))]
		.filter((id) => (api.twinState({card_id: id, catalog: 'ja'}).twin || {}).id === cardId);
	const records = (await Promise.all(ids.map((id) => api.cardDetail('ja', id).catch(() => null)))).filter(Boolean);

	return records.map((record) => asPrint({
		...record,
		official: record.set && record.set.cardCount && record.set.cardCount.official,
		setName: record.set && (record.set.name || record.set.id),
	}, 'ja'));
}

async function toAsian(cardId, language, api) {
	if (language === 'ja' || language === 'ko') {
		const owned = await ownedPrints(cardId, api).catch(() => []);

		if (owned.length) {
			return {prints: owned.slice(0, MOST_PRINTS), sure: owned.length === 1};
		}
	}

	const {candidates, card, sure} = await api.asianPrint({id: cardId, lang: 'en'}, language, {pictured: true});

	// One found but not certain is shown first, the others under it.
	return {prints: candidates.map((found) => asPrint(found, found.lang)).slice(0, MOST_PRINTS), sure: Boolean(card) && sure};
}

async function toWestern(cardId, catalog, api) {
	if (catalog === 'ja') {
		const record = await api.cardDetail('ja', cardId);
		const {candidates, twin} = record ? await api.ensureTwin(record) : {candidates: [], twin: null};

		if (twin) {
			return {prints: [asPrint(twin, 'international')], sure: true};
		}

		if (candidates.length) {
			return {prints: candidates.slice(0, MOST_PRINTS).map((found) => asPrint(found, 'international')), sure: false};
		}
	}

	// js/twins.js goes by the Pokédex number, which TCGdex gives none of
	// Delta Reign's cards: what the prints share finds those, always to check.
	const {candidates} = await api.westernPrints(catalog, cardId);

	return {prints: candidates.map((found) => asPrint(found, 'international')).slice(0, MOST_PRINTS), sure: false};
}

// The cards a copy of cardId is once it is in `language`: {prints, sure},
// best first. sure: the first is it, with nothing to choose. Throws when
// TCGdex is out of reach.
export async function findPrints({cardId, catalog, language}, {api = DEFAULT_API} = {}) {
	if (keptIn(catalog, language) || catalog === 'custom') {
		return NONE;
	}

	if (catalog === 'international') {
		return toAsian(cardId, language, api);
	}

	const western = await toWestern(cardId, catalog, api);

	if (catalogFor(language) === 'international' || !western.prints.length) {
		return western;
	}

	// Between two Asian catalogs, by way of the international print.
	return {...await toAsian(western.prints[0].id, language, api), sure: false};
}

// ------------------------------------------------------------ the finish

// The kind of plain print a finish select's value is: 'normal', 'holo',
// 'reverse', or null. choices: finishChoices, for a variant ID.
function kindOf(value, choices) {
	const word = String(value).startsWith(RAW) ? String(value).slice(RAW.length) : value;
	const raw = GENERIC.find(([name]) => name === word);

	if (raw) {
		return raw[1];
	}

	const choice = (choices || []).find((item) => item.value === value);

	return choice ? plainKind(choice.variant) : null;
}

// The value the finish select takes on the new card: {lost, value}. A plain
// normal, holo, or reverse holo is always offered, so it stays; a stamp or a
// pattern stays when the new card lists one of the same name. lost: the copy
// had a finish and the new card has none like it, so none is set.
export function carriedFinish(value, from, to, catalog) {
	if (!value) {
		return {lost: false, value: ''};
	}

	const kind = kindOf(value, from);

	if (kind) {
		const listed = (to || []).find((choice) => plainKind(choice.variant) === kind);

		return {lost: false, value: listed ? listed.value : `${catalog === 'custom' ? '' : RAW}${rawWordOf(kind)}`};
	}

	const label = ((from || []).find((choice) => choice.value === value) || {}).label;
	const same = label && (to || []).find((choice) => choice.label === label);

	return {lost: !same, value: same ? same.value : ''};
}

// -------------------------------------------------------------- the move

// What moving a copy to another card changes on it, beside the fields the
// sheet edits: only what differs. The same entry, so its pocket, tray,
// collections, and place stay. Its prices were the other card's. fields: a
// hand-made card's own facts (js/custom-card.js customEntries). favorite:
// whether the copies already on that card are starred, or null when there is
// none, and the copy keeps its own star.
export function moveFields(entry, {favorite = null, fields = null, print}) {
	const next = {
		card_id: print.id,
		catalog: print.catalog,
		dex_number: null,
		for_sale: null,
		name_local: null,
		number_local: null,
		price_manual: null,
		print_of: null,
		sale_price: null,
		set_code: null,
		set_name_local: null,
	};

	for (const key of Object.keys(next)) {
		if (fields && fields[key] !== undefined) {
			next[key] = fields[key];
		}
	}

	if (favorite !== null) {
		next.is_favorite = favorite;
	}

	return Object.fromEntries(Object.entries(next).filter(([key, value]) => (key === 'is_favorite' ? Boolean(entry[key]) !== value : (entry[key] ?? null) !== value)));
}

// The star of the copies already on a card, for moveFields.
export function favoriteOn(cards, print) {
	const there = (cards || []).filter((entry) => !entry.deleted_at && (entry.catalog || 'international') === print.catalog && entry.card_id === print.id);

	return there.length ? there.some((entry) => entry.is_favorite === true) : null;
}

// The card page of a print.
export const printLanguage = (print, language) => (print.catalog === 'custom' ? language : catalogLanguage(print.catalog));
