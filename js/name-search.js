// A Pokémon found from part of its English name, or a misspelled one, for
// the searches that ask TCGdex (Eric, 2026-12-24: "thund" should find
// Thundurus, in every search box). TCGdex matches part of a name itself, but
// only in the catalog's own language, and forgives nothing: "thunderus"
// finds no card, and neither does "Thundurus" in the Japanese or Korean
// catalog. So the names are worked out here, from the species tables
// (js/checklists.js speciesNames), and TCGdex is asked for those.
//
// No DOM and no storage, so Node tests it (tests/name-search.test.mjs).

import {closest, fold, makeMatcher, tokensOf, unmarked} from './search-match.js';

// The most Pokémon one search asks for ("a" is in most names).
export const MOST_SPECIES = 24;

// The word TCGdex takes between names it may match either of.
export const EITHER = '|';

const KINDS = new Set(['ex', 'gx', 'v', 'vmax', 'vstar']);

export const isLatin = (text) => /^[\p{Script=Latin}\p{N}\p{P}\p{S}\p{M}\s]+$/u.test(String(text || ''));

// A name as it is compared: "Farfetch’d" is "farfetchd", "Mr. Mime" "mrmime".
const keyOf = (text) => unmarked(fold(text));

const folded = new WeakMap();

// [{key, n, tokens}] for a table of names by dex number, folded once.
function entriesOf(names) {
	if (!folded.has(names)) {
		folded.set(names, Object.entries(names).filter(([, name]) => name).map(([n, name]) => ({key: keyOf(name), n: Number(n), tokens: [...new Set([keyOf(name), ...tokensOf([name])])]})));
	}

	return folded.get(names);
}

function nearly(key, entries) {
	const matcher = makeMatcher([key]);

	return matcher.forgiving ? closest(entries, (entry) => matcher.edits(entry.key, entry.tokens)) : [];
}

// Words that stand beside a Pokémon's name on its cards; an owner's name
// ("Blaine's", "Rocket’s") does too.
const BESIDE = new Set(['alolan', 'dark', 'galarian', 'hisuian', 'light', 'm', 'mega', 'paldean', 'primal', 'radiant', 'shining', 'shiny']);

const isBeside = (word) => BESIDE.has(word) || /['’]s$/.test(word);

// The Pokémon a text names, whole or in part: {dex, how, rest}, or null.
//   dex   their numbers, names that start with it first
//   how   'start' when a name starts with it, 'part' when one only holds it
//         ("bill" is in Squawkabilly), 'near' for the closest spelling
//   rest  the words that are not the Pokémon's name ("ex", "mega")
// names: the English table, by dex number. typos: also the closest spelling,
// when nothing matches as typed.
//
// One word of several is a Pokémon only when it is a whole name, or when
// the others are words that stand beside one: of 1,436 Trainer names, 655
// were taken for a Pokémon without this ("Magma Pointer" was Magmar).
export function findSpecies(text, names, {most = MOST_SPECIES, typos = true} = {}) {
	if (!names || !isLatin(text)) {
		return null;
	}

	const all = String(text).toLowerCase().split(/\s+/).filter(Boolean);
	const kinds = all.filter((word) => KINDS.has(word));
	const words = all.filter((word) => !KINDS.has(word));
	const whole = keyOf(words.join(''));
	const entries = entriesOf(names);

	if (whole.length < 2) {
		return null;
	}

	const answer = (found, how, rest) => (found.length ? {dex: found.slice(0, most).map((entry) => entry.n), how, rest} : null);
	const starts = (key) => entries.filter((entry) => entry.key.startsWith(key));
	const begun = starts(whole);

	if (begun.length) {
		return answer([...begun, ...entries.filter((entry) => !entry.key.startsWith(whole) && entry.key.includes(whole))], 'start', kinds);
	}

	const single = words.length > 1 ? words.map((word, i) => {
		const others = words.filter((_, at) => at !== i);

		return {beside: others.every(isBeside), key: keyOf(word), rest: [...others, ...kinds]};
	}).filter(({key}) => key.length >= 3).sort((a, b) => b.key.length - a.key.length) : [];

	for (const {beside, key, rest} of single) {
		const found = answer(beside ? starts(key) : entries.filter((entry) => entry.key === key), 'start', rest);

		if (found) {
			return found;
		}
	}

	const held = whole.length >= 3 ? answer(entries.filter((entry) => entry.key.includes(whole)), 'part', kinds) : null;

	if (held || !typos) {
		return held;
	}

	const close = answer(nearly(whole, entries), 'near', kinds);

	if (close) {
		return close;
	}

	for (const {beside, key, rest} of single) {
		const found = beside && key.length >= 6 ? answer(nearly(key, entries), 'near', rest) : null;

		if (found) {
			return found;
		}
	}

	return null;
}

// Whether a card's name has the words that are not its Pokémon's name. A
// kind ends the name ("Thundurus-EX", "ボルトロスex"); an Asian name holds
// no other English word, so only its kind is checked.
export const restFits = (name, rest) => rest.every((word) => (KINDS.has(word)
	? new RegExp(`(^|[^a-z])${word}$`, 'i').test(String(name || '').trim())
	: !isLatin(name) || fold(name).includes(fold(word))));

// The names of those Pokémon in a table, as one TCGdex name filter, or null.
// The table writes ’ and a card's name may have ', so both are asked for.
export function eitherName(dex, names) {
	const list = [...new Set(dex.map((n) => names && names[n]).filter(Boolean).flatMap((name) => [name, name.replace(/[’']/g, '\'')]))];

	return list.length ? list.join(EITHER) : null;
}
