// Copies saved with TCGdex's "generated" placeholder as their variant_id
// (Eric, 2026-11-30). Reinado Delta (me06) lists one variant per card,
// {type: normal, variantId: "generated"}, until TCGdex fills the set's
// printings, and the scanner saved that ID before it learned the
// placeholder names no printing (js/prices.js hasRealId). Left as it is, the
// copy would read "Current finish (not in the catalog list)" once TCGdex
// lists real IDs.
//
// The repair gives such a copy variant_id null and finish_raw the monprice
// word for the generated variant's type in the card's catalog record
// (normal NORMAL, holo HOLOFOIL, reverse REVERSE_HOLOFOIL), the fields the
// card page's finish select stores for a raw finish (js/copy-sheet.js
// finishFields). A copy whose record cannot be read, or whose record lists
// no generated variant of a known type, stays as it is and is tried again
// at the next start. The patch goes through updateCards, so the edit is
// stamped per field (js/merge.js) and syncs like any other. Idempotent: a
// repaired copy no longer has the placeholder.
//
// planGeneratedRepair is pure, so node can test it
// (tests/generated-repair.test.mjs).

import {rawWordOf} from './generic-finish.js';

export const GENERATED = 'generated';

const live = (entry) => Boolean(entry) && !entry.deleted_at;

// The live copies that still carry the placeholder.
export const generatedCopies = (cards) => (cards || []).filter((entry) => live(entry) && entry.variant_id === GENERATED);

// The key a copy's record is read under: its card in its catalog and
// language.
export const recordKey = (entry) => `${entry.catalog || 'international'}|${entry.language || ''}|${entry.card_id}`;

// The updateCards patches: [{id, patch: {variant_id: null, finish_raw}}].
// variantsOf(entry) is the card's variants_detailed, or null when the
// record is missing.
export function planGeneratedRepair(cards, variantsOf) {
	const patches = [];

	for (const entry of generatedCopies(cards)) {
		const variants = variantsOf(entry);
		const generated = Array.isArray(variants) ? variants.find((variant) => variant && variant.variantId === GENERATED && rawWordOf(variant.type)) : null;

		if (generated) {
			patches.push({id: entry.id, patch: {finish_raw: rawWordOf(generated.type), variant_id: null}});
		}
	}

	return patches;
}

// Reads each card's record once (read(entry) resolves to variants_detailed
// or null, and may throw offline), then applies the patches. Returns how
// many copies it repaired. Logs nothing.
export async function repairGeneratedFinishes({load, read, update}) {
	const doc = await load();
	const copies = generatedCopies(doc && doc.cards);

	if (!copies.length) {
		return 0;
	}

	const found = new Map();

	for (const entry of copies) {
		const key = recordKey(entry);

		if (found.has(key)) {
			continue;
		}

		try {
			found.set(key, await read(entry));
		}
		catch {
			found.set(key, null);
		}
	}

	const patches = planGeneratedRepair(copies, (entry) => found.get(recordKey(entry)) || null);

	if (patches.length) {
		await update(patches);
	}

	return patches.length;
}
