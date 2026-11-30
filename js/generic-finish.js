// The generic finishes every catalog card may be in, shared by the card
// page's finish select (js/copy-sheet.js) and the scanner's picker
// (js/scan/finish.js), so both offer the same raw finishes and store them
// the same way: finish_raw set to monprice's word, variant_id null.
//
// Pure: no DOM, no network.

import {finishLabel} from './monprice.js';
import {isStandardSize} from './prices.js';

// A finish no catalog printing stands for, as a picker tells it from a
// variant ID: "raw:" and monprice's word (js/monprice.js FINISHES).
export const RAW = 'raw:';

// The finishes every card may be in, offered with the catalog's printings
// whenever the list has no plain print of that kind (Eric, 2026-11-18:
// "Sometimes they appear as 1st edition, but they are normal, or reverse
// holo, or holo"). TCGdex may list only a stamped print, or only its
// "generated" placeholder (2026-11-30, me06), so without them a plain copy
// could never be said to be plain.
export const GENERIC = [['NORMAL', 'normal'], ['HOLOFOIL', 'holo'], ['REVERSE_HOLOFOIL', 'reverse']];

// monprice's word for a variants_detailed type, or null.
export const rawWordOf = (type) => (GENERIC.find(([, kind]) => kind === String(type || '').trim().toLowerCase()) || [null])[0];

// The subtypes that still make a plain print: none, or Unlimited (the plain
// print of a set that also has a Shadowless or 1st Edition one), as
// js/monprice.js resolveFinish prefers them.
const PLAIN_SUBTYPES = new Set(['', 'unlimited']);

// The kind of plain print a variants_detailed entry is ('normal', 'holo',
// or 'reverse'), or null for anything with a stamp, a special foil, another
// size, or a subtype such as Shadowless.
export function plainKind(variant) {
	if (!variant || variant.foil || (variant.stamp || []).length || !isStandardSize(variant)) {
		return null;
	}

	if (!PLAIN_SUBTYPES.has(String(variant.subtype || '').trim().toLowerCase())) {
		return null;
	}

	const type = String(variant.type || '').trim().toLowerCase();

	return GENERIC.some(([, kind]) => kind === type) ? type : null;
}

// The generic finishes a list of printings (variants with real IDs) lacks
// a plain print of: [[word, kind]], in GENERIC's order.
export function missingGeneric(variants) {
	const plain = new Set((variants || []).map(plainKind).filter(Boolean));

	return GENERIC.filter(([, kind]) => !plain.has(kind));
}

// What a monprice word is called where it is not one of the catalog's
// printings: short, so a select stays one line at 360 px. While the
// catalog is not answering and the phone has no list of printings, a
// picker cannot tell whether TCGdex lists the word, so it says why there is
// no list instead, as the copy's row does ("Finish (catalog offline)",
// js/catalog-views.js finishName).
export const notListed = (word, offline = false) => `${finishLabel(word)} (${offline ? 'catalog offline' : 'not in the catalog'})`;

// A finish picker's choices with the generic raw finishes appended: the
// catalog's printings ([{label, value: variantId, variant}], from
// js/catalog-views.js finishChoices), then Normal, Holo, and Reverse holo
// "(not in the catalog)" for each kind the list has no plain print of, as
// {label, raw: word, value: "raw:" + word, variant: null}. Every finish
// picker uses it (the card page's sheets, the scanner, My Cards' bulk
// Finish, Copies with no finish), so each offers the same finishes, and
// each saves a raw one through rawFields.
export function withGeneric(choices, offline = false) {
	const list = choices || [];

	return [...list, ...missingGeneric(list.map((choice) => choice.variant)).map(([word]) => ({label: notListed(word, offline), raw: word, value: RAW + word, variant: null}))];
}

// The fields a picker value sets on a copy of a catalog card: a variant ID
// with no word, or a raw finish's word with no variant ID (js/copy-sheet.js
// finishFields).
export const rawFields = (value) => (value && String(value).startsWith(RAW)
	? {finish_raw: String(value).slice(RAW.length), variant_id: null}
	: {finish_raw: null, variant_id: value || null});

// ------------------------------------------------- pickers for many cards

// A card's choices as a picker for several cards merges them (Copies with
// no finish, My Cards' bulk Finish): its plain print of each kind, real or
// raw, named only by its kind ("Holo"), with kind and listed (false for the
// raw finish), so one option per kind stands for each card's real printing
// where the card lists one and the raw finish where it does not. Choosing
// it sets each card's own choice by that name, through rawFields (head
// session, 2026-11-30: two Holo entries when one card lists a real Holo
// and another does not). Anything else keeps its own name, as do a hand-made
// card's monprice words.
export function byKind(choices) {
	const seen = new Set();
	const out = [];

	for (const choice of choices || []) {
		const kind = choice.raw ? (GENERIC.find(([word]) => word === choice.raw) || [])[1] : plainKind(choice.variant);

		if (!kind) {
			out.push(choice);

			continue;
		}

		if (seen.has(kind)) {
			// A second plain print of one kind (say, Holo and Holo,
			// Unlimited): the first one stands for the card.
			continue;
		}

		seen.add(kind);
		out.push({...choice, kind, label: finishLabel(GENERIC.find(([, k]) => k === kind)[0]), listed: !choice.raw});
	}

	return out;
}

// What a merged option named `label` reads as: its kind alone when every
// card it fits lists a real printing of it, "Holo (not in the catalog)"
// when none does, and "Holo · 1 in the catalog, 1 not" when some do.
// choicesOf(tile): the card's byKind choices, or null.
export function kindText(label, tiles, choicesOf) {
	let listed = 0;
	let unlisted = 0;
	let raw = null;

	for (const tile of tiles) {
		const choice = (choicesOf(tile) || []).find((item) => item.label === label);

		if (choice && choice.kind) {
			if (choice.listed) {
				listed++;
			}
			else {
				unlisted++;
				raw = choice.raw;
			}
		}
	}

	if (!unlisted) {
		return label;
	}

	return listed ? `${label} · ${listed} in the catalog, ${unlisted} not` : notListed(raw);
}
