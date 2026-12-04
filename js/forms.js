// One pocket per form in a checklist binder (Eric, 2026-11-24: Meowstic
// #678 and Pyroar #668, the female and the male side by side). DESIGN.md,
// "Binders from a list", "One pocket per form".
//
// A card's form comes from data the app already has, never from PokeAPI:
//   - a regional form from the card's name in any language stored: "Alolan
//     Vulpix", "Vulpix de Alola", "Goupix d'Alola", "Alola-Vulpix",
//     "アローラロコン", and the same for Galar, Hisui, and Paldea
//   - a gender from a ♂ or ♀ in the name, where TCGdex writes one
//   - else, for the Pokémon whose cards TCGdex names alike for both
//     genders (Meowstic, Pyroar: checked 2026-12-04, no marker on any of
//     their cards in English or Portuguese), the gender the card's artwork
//     shows, from GENDER_OF_CARD below, read by eye from each card's picture
// A card none of these settle (both genders drawn, a Mega, a card not in
// the table yet) has no form, and goes to the Pokémon's first pocket.
//
// Pockets: the first keeps the Pokémon's key ("dex:678") and takes the
// male cards and the cards with no form, so the picks, skips, and list
// edits of a binder made before the switch stay on it. Each other form
// gets "dex:678:female", "dex:37:alola", and so on, next to it, in
// FORM_ORDER. A number splits only when its cards come in two or more
// forms (pocketForms).
//
// Pure functions only, so Node can test them (tests/pocket-forms.test.mjs).

// The forms after the first pocket, in the order their pockets go.
export const FORM_ORDER = ['female', 'alola', 'galar', 'hisui', 'paldea'];

export const isForm = (form) => FORM_ORDER.includes(form);

// The words that name a regional form, in the languages the app stores.
// Latin script: the region's name at the start of a word, so "Alolan",
// "de Alola", "d'Alola", and "Alola-" all count.
const REGION_WORDS = [
	['alola', /(^|[^\p{L}])alola/iu, ['アローラ', '알로라', '阿罗拉', '阿羅拉']],
	['galar', /(^|[^\p{L}])galar/iu, ['ガラル', '가라르', '伽勒尔', '伽勒爾']],
	['hisui', /(^|[^\p{L}])hisui/iu, ['ヒスイ', '히스이', '洗翠']],
	['paldea', /(^|[^\p{L}])paldea/iu, ['パルデア', '팔데아', '帕底亚', '帕底亞']],
];

// International card id to the gender its artwork shows, for the Pokémon
// whose card names carry no ♂ or ♀. Read from TCGdex's pictures on
// 2026-12-04. Male Meowstic is navy with white, the female white with
// navy; a male Pyroar has a mane round its face, a female one long tuft.
// Left out: g1-RC15 (both Meowstic drawn), the Mega Pyroar ex and Pyroar
// BREAK cards.
const GENDER_OF_CARD = {
	// Meowstic #678
	'g1-37': 'male',
	'me03-034': 'female',
	'me04-037': 'male',
	'sm10-80': 'female',
	'sm3-60': 'male',
	'sm6-45': 'male',
	'sv08-085': 'male',
	'swsh12-082': 'female',
	'swsh5-61': 'male',
	'xy2-43': 'female',
	'xy9-59': 'female',
	'xyp-XY48': 'male',
	// Pyroar #668
	'B1-046': 'male',
	'B2-021': 'female',
	'me01-024': 'male',
	'sm12-37': 'male',
	'sm6-19': 'male',
	'sm8-51': 'female',
	'sv02-032': 'male',
	'sv02-200': 'male',
	'sv08.5-016': 'male',
	'swsh11-029': 'female',
	'swsh7-23': 'male',
	'xy11-23': 'male',
	'xy2-20': 'male',
	'xy4-12': 'male',
	'xyp-XY26': 'male',
};

// The numbers whose two genders the table covers: their pockets split
// whether or not a card of each is owned, so the pair stays side by side.
const GENDER_DEX = new Set([668, 678]);

// The numbers whose species name holds the sign: Nidoran♀ #29 and
// Nidoran♂ #32. Their ♀ or ♂ names the Pokémon, not a form, so the sign
// is not read for them (v145 review).
const SIGN_IN_NAME = new Set([29, 32]);

// A card's form from its names (any languages) and, for the table, its
// card id: 'male', 'female', 'alola', 'galar', 'hisui', 'paldea', or null.
// A regional word wins over a gender sign. dex: the card's Pokédex number
// or numbers, when known; a gender sign is not read for SIGN_IN_NAME.
export function cardForm(names = [], {cardId = null, catalog = null, dex = null} = {}) {
	const list = (Array.isArray(names) ? names : [names]).filter(Boolean).map(String);

	for (const [form, latin, scripts] of REGION_WORDS) {
		if (list.some((name) => latin.test(name) || scripts.some((word) => name.includes(word)))) {
			return form;
		}
	}

	const signs = !(Array.isArray(dex) ? dex : [dex]).some((n) => SIGN_IN_NAME.has(Number(n)));

	if (signs && list.some((name) => name.includes('♀'))) {
		return 'female';
	}

	if (signs && list.some((name) => name.includes('♂'))) {
		return 'male';
	}

	if (cardId && (!catalog || catalog === 'international') && GENDER_OF_CARD[cardId]) {
		return GENDER_OF_CARD[cardId];
	}

	return null;
}

// The pocket a form goes in: null for the first (male, or no form).
export const pocketForm = (form) => (isForm(form) ? form : null);

// The forms that get a pocket of their own for Pokédex number n, given the
// forms of its cards: [] when its cards come in one form only, else the
// forms after the first, in FORM_ORDER. A number in the gender table
// always has its female pocket. A form of undefined is a copy not told
// yet (its card not in this phone's index): it counts as no form at all,
// not as the first pocket's, so it never splits a number on its own.
export function pocketForms(n, forms) {
	const seen = new Set((forms || []).filter((form) => form !== undefined).map((form) => form || 'base'));

	if (GENDER_DEX.has(n)) {
		seen.add('male');
		seen.add('female');
	}

	if (seen.size < 2) {
		return [];
	}

	return FORM_ORDER.filter((form) => seen.has(form));
}

// Words for a form pocket's name, after the Pokémon's: "Meowstic ♀",
// "Alolan Vulpix". first: the first pocket of a split by gender.
const REGION_ADJECTIVES = {alola: 'Alolan', galar: 'Galarian', hisui: 'Hisuian', paldea: 'Paldean'};

export function formName(name, form, {gendered = false} = {}) {
	if (form === 'female') {
		return `${name} ♀`;
	}

	if (REGION_ADJECTIVES[form]) {
		return `${REGION_ADJECTIVES[form]} ${name}`;
	}

	return gendered ? `${name} ♂` : name;
}
