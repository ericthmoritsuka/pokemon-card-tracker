// The finish picker's data: a card's own printings from TCGdex
// variants_detailed, which one is the plain print, and the short chip a tray
// tile shows (DESIGN.md section 3, "The finish is picked by hand ... never
// remembers the last pick").
//
// Pure: no DOM, no network, so Node can test it (tests/scan.test.mjs). The
// picker starts on the scanner's default finish when the card lists it
// (defaultVariantId, Eric, 2026-10-15: a setting, never the last pick),
// else on plainVariantId(variants). Nothing here knows which finish the
// previous card had.

import {GENERIC, missingGeneric, RAW, withGeneric} from '../generic-finish.js';
import {hasRealId, isStandardSize, sizeName} from '../prices.js';
import {variantLabel} from '../wishlist.js';

const TYPE_RANK = {normal: 0, holo: 1, reverse: 2};

// A variant the picker can offer: it needs a real variantId, because the
// copy stores that ID (DESIGN.md section 3, "A copy's variant is a TCGdex
// variant ID, not a word"). TCGdex's "generated" placeholder names no
// printing (js/prices.js hasRealId), so it is never offered or stored.
const usable = hasRealId;

const stamps = (variant) => (Array.isArray(variant.stamp) ? variant.stamp : []);

// How plain a printing is: lower is plainer. Standard size, no foil pattern,
// no stamp, then normal before holo before reverse holo, then no subtype or
// "unlimited" before any other subtype (Base Set Charizard's plain print is
// the Unlimited holo, not the Shadowless or 1st Edition one).
function plainness(variant) {
	const type = String(variant.type || '').toLowerCase();
	const subtype = String(variant.subtype || '').toLowerCase();

	return [
		isStandardSize(variant) ? 0 : 1,
		variant.foil ? 1 : 0,
		stamps(variant).length ? 1 : 0,
		TYPE_RANK[type] ?? 3,
		!subtype || subtype === 'unlimited' ? 0 : 1,
	];
}

function comparePlainness(a, b) {
	const pa = plainness(a);
	const pb = plainness(b);

	for (let i = 0; i < pa.length; i++) {
		if (pa[i] !== pb[i]) {
			return pa[i] - pb[i];
		}
	}

	return 0;
}

// The plain print's variantId, or null when the card lists no printing with
// an ID. Ties keep TCGdex's order.
export function plainVariantId(variants) {
	const list = (variants || []).filter(usable);

	if (!list.length) {
		return null;
	}

	let best = list[0];

	for (const variant of list.slice(1)) {
		if (comparePlainness(variant, best) < 0) {
			best = variant;
		}
	}

	return best.variantId;
}

// A key that names the same finish on different cards, for Set for all:
// "reverse holo" on Pinsir and on Spinarak.
export function finishKey(variant) {
	if (!variant) {
		return null;
	}

	return [
		String(variant.type || '').toLowerCase(),
		variant.foil || '',
		stamps(variant).slice().sort().join('+'),
		String(variant.subtype || '').toLowerCase(),
		(sizeName(variant) || 'standard').toLowerCase(),
	].join('|');
}

// The tile's bottom-left chip for a printing that is not the plain print:
// REV, PB (Poké Ball), MB (Master Ball), 1ST, HOLO. Null for the plain print.
export function finishChip(variant, plainId) {
	if (!variant || variant.variantId === plainId) {
		return null;
	}

	if (stamps(variant).includes('1st-edition')) {
		return '1ST';
	}

	if (variant.foil === 'pokeball') {
		return 'PB';
	}

	if (variant.foil === 'masterball') {
		return 'MB';
	}

	if (variant.foil) {
		return 'FOIL';
	}

	if (stamps(variant).length) {
		return 'STAMP';
	}

	const type = String(variant.type || '').toLowerCase();

	if (type === 'reverse') {
		return 'REV';
	}

	if (!isStandardSize(variant)) {
		return 'JUMBO';
	}

	if (type === 'holo') {
		return 'HOLO';
	}

	return variant.subtype ? String(variant.subtype).slice(0, 5).toUpperCase() : null;
}

// What the picker lists, plain print first, then TCGdex's order with
// standard sizes before jumbo ones, then the generic Normal, Holo, and
// Reverse holo the catalog lists no plain print of, as raw finishes
// "(not in the catalog)" exactly as the card page's finish select offers
// them (js/copy-sheet.js finishOptions, js/generic-finish.js):
// [{value, variantId, raw, label, key, chip, plain}]. value is what the
// picker passes back: the variantId, or "raw:" and monprice's word.
export function finishOptions(variants, cardId) {
	const list = (variants || []).filter(usable);
	const plainId = plainVariantId(list);
	const ordered = [
		...list.filter((variant) => variant.variantId === plainId),
		...list.filter((variant) => variant.variantId !== plainId && isStandardSize(variant)),
		...list.filter((variant) => variant.variantId !== plainId && !isStandardSize(variant)),
	];

	if (!Array.isArray(variants)) {
		return [];
	}

	return [
		...ordered.map((variant) => ({
			chip: finishChip(variant, plainId),
			key: finishKey(variant),
			label: variantLabel(variant, cardId),
			plain: variant.variantId === plainId,
			raw: null,
			value: variant.variantId,
			variantId: variant.variantId,
		})),
		...withGeneric(list.map((variant) => ({variant}))).filter((choice) => choice.raw).map(({label, raw, value}) => {
			const generic = {type: GENERIC.find(([word]) => word === raw)[1]};

			return {chip: finishChip(generic, null), key: finishKey(generic), label, plain: false, raw, value, variantId: null};
		}),
	];
}

// The picker value of a tray card's finish: its variantId, else "raw:" and
// its raw word, else null.
export const pickOf = (item) => (item && (item.variantId || (item.finishRaw ? RAW + item.finishRaw : null))) || null;

// The option for a picker value, or null.
export const findOption = (variants, cardId, value) => (value ? finishOptions(variants, cardId).find((option) => option.value === value) || null : null);

// The scanner's default finish setting (Eric, 2026-10-15, as MonPrice's
// "scan priority"): the finish each scanned card starts on when it lists
// it, or ask, which leaves a card with more than one finish for a tap.
// normal is the setting until one is picked, which is what the scanner did
// before (a card listing a normal print starts on it).
export const DEFAULT_FINISHES = [
	{label: 'Normal', value: 'normal'},
	{label: 'Holo', value: 'holo'},
	{label: 'Reverse holo', value: 'reverse'},
	{label: 'Ask', value: 'ask'},
];

export const DEFAULT_FINISH = 'normal';

export const isDefaultFinish = (value) => DEFAULT_FINISHES.some((finish) => finish.value === value);

// The picker value of the card's printing that is the default finish, or
// null when the card does not list it (or the setting is ask). Only the
// plain form of that finish counts: standard size, no foil pattern, no
// stamp (a card whose only reverse holo has a Poké Ball pattern does not
// list a plain reverse holo). Several (Base Set's Unlimited and Shadowless
// holos): the plainest, as plainVariantId chooses. A card listing no real
// printing at all (TCGdex's "generated" placeholder, me06 on 2026-11-30)
// starts on the raw finish of that kind instead, so the setting still
// picks; a card with real printings but none of that kind keeps falling
// back to its plain print.
export function defaultVariantId(variants, finish) {
	if (!finish || finish === 'ask') {
		return null;
	}

	const real = (variants || []).filter(usable);
	const list = real.filter((variant) => String(variant.type || '').toLowerCase() === finish
		&& isStandardSize(variant)
		&& !variant.foil
		&& !stamps(variant).length);

	if (list.length) {
		return plainVariantId(list);
	}

	if (!real.length && Array.isArray(variants)) {
		const generic = missingGeneric(real).find(([, kind]) => kind === finish);

		return generic ? RAW + generic[0] : null;
	}

	return null;
}

export const findVariant = (variants, variantId) => (variants || []).find((variant) => usable(variant) && variant.variantId === variantId) || null;
