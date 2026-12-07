// The Ver na Liga link: Liga Pokémon's own search for one card.
//
// The app only builds a link. It never fetches from Liga or reads its pages
// (DESIGN.md section 10, "Liga Pokémon: a link, not a scraper"). No DOM here,
// so Node can test it directly (tests/liga.test.mjs).

const SEARCH = 'https://www.ligapokemon.com.br/?view=cards/search&card=';

// Liga hyphenates the uppercase mechanic suffixes that TCGdex writes after a
// space, and a query with the space finds nothing (DESIGN.md section 10,
// "Liga's name rules"). Uppercase, whole word, at the end of the name only:
// lowercase "ex", Mega and Radiant names, and every other name stay as they
// are.
const SUFFIX = / (EX|GX|V|VMAX|VSTAR|V-UNION)$/;

// Liga lists Nidoran♀ and Nidoran♂ both as "Nidoran", told apart by number.
// The symbol goes, and so does any space left before it.
const GENDER = /\s*[♀♂]/g;

export const ligaName = (name) => String(name).replace(GENDER, '').replace(SUFFIX, '-$1');

// A promo set. An English set's TCGdex ID ends in "p" (swshp, svp, smp) or
// its name says Promo. A Japanese set ID ends in "-P" (SV-P, M-P, SM-P); the
// lowercase "p" there marks a regular expansion (SM1p to SM5p). Liga finds a
// promo by its number alone, with no total (svp aside, see ligaQuery). `catalog` is the catalog's
// language ("ja" for the Japanese one), and anything else reads as English.
export const isPromoSet = (setId, setName, catalog) => {
	if (catalog === 'ja') {
		return (typeof setId === 'string' && /-P$/.test(setId)) || (typeof setName === 'string' && /promo|プロモ/i.test(setName));
	}

	// Trainer kits (tk-ex-p, tk-xy-p) end in "p" for Plusle and Pikachu, not
	// promo, and keep their total.
	return (typeof setId === 'string' && /p$/.test(setId) && !setId.startsWith('tk-')) || (typeof setName === 'string' && /promo/i.test(setName));
};

// The total is written the way the card prints it. A lettered subset number
// (GG44, TG03) puts the same letters on the total, "GG44/GG70", because
// "GG44/70" finds nothing. A zero-padded number pads the total to the same
// width, "013/094" and "039/091", while vintage "4/102" stays as it is.
const NUMBER = /^([A-Za-z]*)(\d+)/;

function printedTotal(localId, official) {
	const match = NUMBER.exec(localId);

	return match ? match[1] + String(official).padStart(match[2].length, '0') : String(official);
}

// Generations' Radiant Collection (TCGdex set g1, RC1 to RC32) prints the
// main set's total with no letters: "Swirlix (RC19/83)", never "RC19/RC32".
const isRadiantCollection = (setId, localId) => setId === 'g1' && /^RC\d/.test(localId);

// McDonald's Collection 2023 (TCGdex set 2023sv) pads both sides to three
// digits, "Cetitan (005/015)", though TCGdex gives localId 5 and an official
// count of 15.
const isMcDonalds2023 = (setId, setName) => setId === '2023sv' || (typeof setName === 'string' && /McDonald/i.test(setName) && /2023/.test(setName));

// The 30th Classic Collection (TCGdex 30th-c, Liga edition 30C-C): TCGdex
// numbers its 30 cards 001 to 030, but Liga files each under the number of
// the print it reprints, three digits, over the set's 30. Crobat G is TCGdex
// 011 and Liga's "Crobat G (047/30)", after Platinum's 47/127 (Eric,
// 2026-12-07). TCGdex does not carry the original number. Each one was
// matched on TCGdex by name, illustrator, HP, and attacks, and the numbers
// rise with TCGdex's order, which settles the reprints that match two prints.
// Where reprints share an original number, the first keeps it and the next
// take b and c in TCGdex's order: Metagross 011, Genesect-EX 011b, Palkia
// LV.X 106, M Gardevoir EX 106b, Shining Celebi 106c (Eric, on Liga,
// 2026-12-07).
export const CLASSIC_30TH = Object.freeze({
	'001': '004', // Charizard, Base Set 4/102
	'002': '005', // Delcatty, Ruby & Sapphire 5/109
	'003': '011', // Metagross δ, Delta Species 11/113
	'004': '011b', // Genesect-EX, Plasma Blast 11/101
	'005': '018', // Misty, Gym Heroes 18/132
	'006': '019', // Dark Tyranitar, Team Rocket Returns 19/109
	'007': '025', // Sneasel, Neo Genesis 25/111
	'008': '033', // Pikachu & Zekrom GX, Team Up 33/181
	'009': '041', // Greninja BREAK, BREAKpoint 41/122
	'010': '043', // Uxie, Legends Awakened 43/146
	'011': '047', // Crobat G, Platinum 47/127
	'012': '050', // Raikou, Vivid Voltage 50/185
	'013': '057', // Buzzwole GX, Crimson Invasion 57/111
	'014': '058', // Pikachu, Base Set 58/102
	'015': '069', // Erika's Jigglypuff, Gym Challenge 69/132
	'016': '085', // Rayquaza-EX, Dragons Exalted 85/124
	'017': '089', // Solgaleo GX, Sun & Moon 89/149
	'018': '094', // Gengar, HS Triumphant 94/102
	'019': '099', // Darkrai & Cresselia LEGEND (top), HS Triumphant 99/102
	'020': '100', // Darkrai & Cresselia LEGEND (bottom), HS Triumphant 100/102
	'021': '101', // N, Noble Victories 101/101
	'022': '106', // Palkia LV.X, Great Encounters 106/106
	'023': '106b', // M Gardevoir EX, Primal Clash 106/160
	'024': '106c', // Shining Celebi, Neo Destiny 106/105
	'025': '108', // Scizor ex, Unseen Forces 108/115
	'026': '114', // Mew VMAX, Fusion Strike 114/264
	'027': '123', // Arceus VSTAR, Brilliant Stars 123/172
	'028': '138', // Zacian V, Sword & Shield 138/202
	'029': '149', // Lugia, Aquapolis 149/147
	'030': '203', // Magikarp, Paldea Evolved 203/193
});

// Liga names a 30th Classic card differently from TCGdex: Palkia is
// "Palkia LV.X (106/30)" there.
export const CLASSIC_30TH_NAMES = Object.freeze({
	'022': 'Palkia LV.X',
});

const pad3 = (text) => (/^\d+$/.test(text) ? text.padStart(3, '0') : text);

// "Charizard-GX (20/147)": the English name, then TCGdex's localId over the
// set's cardCount.official, written the way the card prints it. Promos take
// the number alone, "Charizard-V (SWSH050)" and "Celebi (XY111)", except
// Scarlet & Violet promos (svp) and Mega Evolution promos (mep), which Liga
// writes over an infinity sign: "Dondozo (012/∞)", "Sneasel (020/∞)" (Eric,
// 2026-11-18: "Sneasel (020)" found nothing). Null when any part is missing,
// so no wrong query is ever built.
const INFINITY_PROMOS = ['svp', 'mep'];

export function ligaQuery({catalog, localId, name, official, setId, setName} = {}) {
	if (typeof name !== 'string' || !name.trim()) {
		return null;
	}

	if (typeof localId !== 'string' || !localId.trim()) {
		return null;
	}

	const liga = ligaName(name);

	if (catalog !== 'ja' && INFINITY_PROMOS.includes(setId)) {
		return `${liga} (${pad3(localId)}/∞)`;
	}

	if (isPromoSet(setId, setName, catalog)) {
		return `${liga} (${localId})`;
	}

	if (!Number.isInteger(official) || official <= 0) {
		return null;
	}

	if (isRadiantCollection(setId, localId)) {
		return `${liga} (${localId}/${official})`;
	}

	// The total stays unpadded, "047/30". A card the table lacks gets no
	// query, since TCGdex's own number finds nothing on Liga.
	if (catalog !== 'ja' && setId === '30th-c') {
		const original = Object.hasOwn(CLASSIC_30TH, localId) ? CLASSIC_30TH[localId] : null;

		const shown = Object.hasOwn(CLASSIC_30TH_NAMES, localId) ? CLASSIC_30TH_NAMES[localId] : liga;

		return original ? `${shown} (${original}/${official})` : null;
	}

	if (catalog !== 'ja' && isMcDonalds2023(setId, setName)) {
		return `${liga} (${pad3(localId)}/${pad3(String(official))})`;
	}

	return `${liga} (${localId}/${printedTotal(localId, official)})`;
}

// A 30th Classic card opens its own Liga page, edition and number given,
// because Liga's search missed "M Gardevoir-EX (106b/30)" while the card
// page under that same text opened (Eric, 2026-12-07).
const CARD = 'https://www.ligapokemon.com.br/?view=cards/card&card=';

export function ligaUrl(card) {
	const text = ligaQuery(card);

	if (!text) {
		return null;
	}

	if (card.catalog !== 'ja' && card.setId === '30th-c') {
		return `${CARD}${encodeURIComponent(text)}&ed=30C-C&num=${encodeURIComponent(CLASSIC_30TH[card.localId])}`;
	}

	return SEARCH + encodeURIComponent(text);
}
