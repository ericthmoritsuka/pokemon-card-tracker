// The Japanese print of a card the picture found as its English one
// (Eric, 2026-12-23: a Korean M6 card scanned, Korean picked, and the tray
// said "Looking it up…" for good). TCGdex has no images of Japanese M6, so
// the picture index holds only its English prints (Delta Reign, me06, since
// 2026-11-18), and a Korean copy is kept on the Japanese record (DESIGN.md
// section 5). Looking the picture up again can only find the English card.
//
// The Japanese record is found from what both prints share: the
// illustrator, the category, and the HP (one TCGdex request), then, on each
// record, the attacks, the rarity, and whether it is numbered past its set's
// total. js/twins.js cannot do it: it goes by the Pokédex number, which
// TCGdex gives none of me06's cards.
//
// Measured on 2026-12-23 over every card of me06 and me04 against M6 and M4:
// see DESIGN.md section 5, "From an English print to its Japanese one". No
// DOM here, so Node tests it (tests/scan-asian-print.test.mjs).

import {importApi} from '../catalog.js';
import {fetchJson} from '../tcgdex.js';
import {attacksAgree, effectDigits, effectSymbols, illustratorScore, WINDOW} from '../twins.js';
import {sameNumber} from '../vision/match.js';

// The records read for one card, at most: an illustrator's cards of one HP
// with no image are a handful.
const RECORDS = 40;

// The days a Japanese set usually comes out before its English one (M4 to
// me04 and M6 to me06: 70 and 98). Between cards that fit equally, the set
// nearest to it is the English set's own.
const USUAL_GAP = 84;

const DAY_MS = 24 * 60 * 60 * 1000;

export const NO_NUMBER_WHY = 'Found by its illustrator, not its number. Check the print.';
export const SEVERAL_WHY = 'More than one Japanese print fits this card. Tap the one whose number matches.';

// The catalog a copy in `language` is kept in: Korean on the Japanese one.
const catalogOf = (language) => (language === 'ko' ? 'ja' : language);

const isPokemon = (card) => card.category === 'Pokemon';

// Numbered past its set's total (an illustration rare, say), or null when
// the record does not say.
function secret(card) {
	const official = card.set && card.set.cardCount && card.set.cardCount.official;
	const number = parseInt(card.localId, 10);

	return official && Number.isFinite(number) ? number > official : null;
}

const sameSet = (a, b) => a.size === b.size && [...a].every((value) => b.has(value));

const listed = (attacks) => Array.isArray(attacks) && attacks.length > 0;

// How well a Japanese record fits an English one: {firm, score}, or null
// when it is another card. firm: a Pokémon whose attacks agree, not merely
// unlisted on one side.
export function printFit(english, asian) {
	if (!english || !asian || english.category !== asian.category || illustratorScore(asian.illustrator, english.illustrator) < 2) {
		return null;
	}

	let firm = false;
	let score = 0;

	if (isPokemon(english)) {
		if ((english.hp ?? null) !== (asian.hp ?? null)) {
			return null;
		}

		if (listed(english.attacks) && listed(asian.attacks)) {
			if (!attacksAgree(asian, english)) {
				return null;
			}

			firm = true;
		}
	}
	else {
		if ((english.trainerType ?? null) !== (asian.trainerType ?? null)) {
			return null;
		}

		if (english.effect && asian.effect) {
			score += sameSet(effectDigits(asian.effect), effectDigits(english.effect)) ? 1 : 0;
			score += sameSet(effectSymbols(asian.effect, 'ja'), effectSymbols(english.effect, 'en')) ? 1 : 0;
		}
	}

	score += secret(english) === secret(asian) ? 2 : 0;
	score += english.rarity === asian.rarity ? 2 : 0;

	return {firm, score};
}

// The days from the Japanese set to the English one, or null when a date is
// not known.
function gapDays(asianDate, englishDate) {
	const gap = (Date.parse(englishDate) - Date.parse(asianDate)) / DAY_MS;

	return Number.isFinite(gap) ? gap : null;
}

// Within the twins' window (js/twins.js WINDOW). An unknown date rules
// nothing out.
const inWindow = (gap) => gap === null || (gap >= -WINDOW.before && gap <= WINDOW.after);

export function printsPath(catalog, english) {
	const filters = [`illustrator=eq:${encodeURIComponent(english.illustrator)}`, `category=eq:${encodeURIComponent(english.category)}`];

	if (isPokemon(english) && english.hp) {
		filters.push(`hp=eq:${english.hp}`);
	}

	// A studio draws dozens of Trainers: the kind and the rarity, the same in
	// both languages, leave a few.
	if (!isPokemon(english)) {
		for (const field of ['trainerType', 'rarity']) {
			if (english[field]) {
				filters.push(`${field}=eq:${encodeURIComponent(english[field])}`);
			}
		}
	}

	return `${catalog}/cards?${filters.join('&')}`;
}

const DEFAULT_API = {
	cardDetail: importApi.cardDetail,
	list: (path) => fetchJson(path),
	setDetail: importApi.setDetail,
};

// The briefs of a catalog's cards that share a card's illustrator, category,
// and HP, for a copy changed by hand (js/copy-print.js): with images or not,
// since no picture search came before it. An illustrator's cards of one HP
// can be more than are read, so the same Pokémon's come first; a record with
// no Pokédex number (Delta Reign's) follows them.
async function printsOf(catalog, card, api) {
	const path = printsPath(catalog, card);
	const [dex] = card.dexId || [];
	const [all, same] = await Promise.all([api.list(path), dex ? api.list(`${path}&dexId=eq:${dex}`).catch(() => []) : []]);
	const first = new Set((same || []).map((brief) => brief.id));

	return [...(same || []), ...(all || []).filter((brief) => !first.has(brief.id))];
}

// Two records that both say which Pokémon they are, and differ.
const otherPokemon = (a, b) => Boolean(a.dexId && a.dexId.length && b.dexId && b.dexId.length) && !a.dexId.some((dex) => b.dexId.includes(dex));

// The other way round, for a copy saved in the wrong language
// (js/copy-print.js): the English prints of an Asian record, {candidates},
// best first, shaped as asianPrint's. Never sure: only the way from English
// was measured. Throws when TCGdex is out of reach.
export async function westernPrints(catalog, cardId, {api = DEFAULT_API} = {}) {
	const asian = await api.cardDetail(catalog, cardId);

	if (!asian || !asian.illustrator) {
		return {candidates: []};
	}

	const briefs = await printsOf('en', asian, api);
	const records = await Promise.all(briefs.slice(0, RECORDS).map((brief) => api.cardDetail('en', brief.id)));
	const fits = records.filter((record) => record && !otherPokemon(record, asian)).map((record) => ({fit: printFit(record, asian), record})).filter(({fit}) => fit);
	const dates = new Map();

	await Promise.all([...new Set(fits.map(({record}) => record.set.id))].map(async (id) => dates.set(id, ((await api.setDetail('en', id).catch(() => null)) || {}).releaseDate || '')));

	const home = ((await api.setDetail(catalog, asian.set.id).catch(() => null)) || {}).releaseDate || '';
	const candidates = fits
		.map((row) => ({...row, gap: gapDays(home, dates.get(row.record.set.id))}))
		.filter(({gap}) => inWindow(gap))
		.map((row) => ({...row, far: row.gap === null ? Infinity : Math.abs(row.gap - USUAL_GAP)}))
		.sort((a, b) => b.fit.score - a.fit.score || (a.far === b.far ? 0 : a.far - b.far) || a.record.id.localeCompare(b.record.id))
		.slice(0, 6)
		.map(({record}) => ({
			id: record.id,
			image: record.image || null,
			lang: 'en',
			localId: record.localId,
			name: record.name,
			official: (record.set.cardCount && record.set.cardCount.official) || null,
			setId: record.set.id,
			setName: record.set.name || record.set.id,
		}));

	return {candidates};
}

// The prints of an English tray card in the catalog a copy in `language` is
// kept in: {candidates, card, numbered, sure, why}, best first, shaped as
// js/scan/match.js candidates. card is null when none fits, or when several
// fit equally. number: the number read off the card ({number}), which
// chooses between them. Throws when TCGdex is out of reach.
export async function asianPrint(card, language, {api = DEFAULT_API, number = null, pictured = false} = {}) {
	const none = {candidates: [], card: null, sure: false, why: null};
	const catalog = catalogOf(language);
	const english = card && card.lang === 'en' ? await api.cardDetail('en', card.id) : null;

	if (!english || !english.illustrator) {
		return none;
	}

	const briefs = pictured ? await printsOf(catalog, english, api) : (await api.list(printsPath(catalog, english))) || [];
	// The picture index holds every print with an image, and it did not find
	// one: the print is one without, when there is any. pictured: nothing was
	// looked up by its picture, so every print counts (js/copy-print.js).
	const bare = pictured ? [] : briefs.filter((brief) => !brief.image);
	const records = await Promise.all((bare.length ? bare : briefs).slice(0, RECORDS).map((brief) => api.cardDetail(catalog, brief.id)));
	const fits = records.filter((record) => record && !(pictured && otherPokemon(english, record))).map((record) => ({fit: printFit(english, record), record})).filter(({fit}) => fit);

	if (!fits.length) {
		return none;
	}

	const sets = new Map();

	await Promise.all([...new Set(fits.map(({record}) => record.set.id))].map(async (id) => sets.set(id, await api.setDetail(catalog, id).catch(() => null))));

	const home = await api.setDetail('en', english.set.id).catch(() => null);
	const dateOf = (record) => (sets.get(record.set.id) || {}).releaseDate || '';
	const ranked = fits
		.map((row) => ({...row, gap: gapDays(dateOf(row.record), (home || {}).releaseDate)}))
		.filter(({gap}) => inWindow(gap))
		.map((row) => ({...row, far: row.gap === null ? Infinity : Math.abs(row.gap - USUAL_GAP), numbered: Boolean(number && sameNumber(row.record.localId, number.number))}))
		.sort((a, b) => b.numbered - a.numbered || b.fit.score - a.fit.score || (a.far === b.far ? 0 : a.far - b.far) || a.record.id.localeCompare(b.record.id));

	if (!ranked.length) {
		return none;
	}

	const [top, next] = ranked;
	const tied = Boolean(next) && next.numbered === top.numbered && next.fit.score === top.fit.score;
	// Two of one set are the person's to tell apart (M6's Stadiums come in two
	// pictures); of two sets, the usual one is shown, to check.
	const level = tied && next.far === top.far;
	const candidates = ranked.slice(0, 6).map(({fit, record}) => ({
		agree: [],
		category: record.category,
		conflicts: [],
		id: record.id,
		image: record.image || null,
		lang: catalog,
		localId: record.localId,
		name: record.name,
		official: (record.set.cardCount && record.set.cardCount.official) || null,
		reasons: ['print'],
		releaseDate: dateOf(record),
		score: fit.score,
		setCode: catalog === 'ja' ? record.set.id : null,
		setId: record.set.id,
		setName: record.set.name || record.set.id,
	}));

	if (level) {
		return {candidates, card: null, sure: false, why: SEVERAL_WHY};
	}

	// Measured for Japanese records only. A number read that names another
	// card leaves it to check.
	const sure = catalog === 'ja' && (top.numbered || (top.fit.firm && !number && !tied));

	return {candidates, card: candidates[0], numbered: top.numbered, sure, why: sure ? null : NO_NUMBER_WHY};
}
