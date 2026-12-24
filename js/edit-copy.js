// The Edit copy sheet (js/copy-sheet.js) on one copy, from a screen that has
// not read the card: a binder pocket's Edit this copy
// (plans/edit-one-copy.md). Reads what the card page reads for it.

import {heldCopies} from './binders.js';
import {finishChoices} from './catalog-views.js';
import {printedCode} from './catalog.js';
import {isLive, loadDocument} from './collection.js';
import {copyPlaces, openEditSheet, rawFinishes} from './copy-sheet.js';
import {listingByCopy, shopGroups, shopKey} from './shop.js';
import {shopOwnerKnown} from './shop-owner.js';
import {cardRecord} from './wishlist.js';

// For the shop owner, which copies are on HOTARU and at what price, worked
// out as the Shop does, for the sheet's For sale switch
// (plans/hotaru-for-sale-plan.md): {forSale, priceCopies}. priceCopies:
// every live copy of each finish (card, language, finish, as the Shop keys a
// row), since one finish keeps one price, saved on all its copies.
export function saleOf(doc) {
	const live = (doc.cards || []).filter(isLive);
	const byKey = new Map();

	for (const entry of live) {
		const key = shopKey(entry);

		byKey.set(key, [...(byKey.get(key) || []), entry]);
	}

	return {
		forSale: listingByCopy(shopGroups(doc.cards || [], {codeOf: printedCode, held: heldCopies(doc)})),
		priceCopies: new Map([...byKey.values()].flatMap((copies) => copies.map((entry) => [entry.id, copies]))),
	};
}

// Opens the sheet on this copy alone. name and number: as the screen shows
// the card. ready: called once everything is read, just before it opens (to
// close the sheet it was opened from).
export async function editOneCopy(entry, {name, number = null, ready = null}) {
	const catalog = entry.catalog || 'international';
	const [places, found, sale] = await Promise.all([
		copyPlaces().catch(() => new Map()),
		catalog === 'custom' ? null : cardRecord(entry.card_id, entry.language, catalog).catch(() => ({failed: true})),
		shopOwnerKnown() === true ? loadDocument().then(saleOf).catch(() => ({})) : {},
	]);
	const card = found && found.card;

	if (ready) {
		await ready();
	}

	return openEditSheet({
		...sale,
		card: {id: entry.card_id, name, number},
		catalog,
		entries: [entry],
		finishes: catalog === 'custom' ? rawFinishes() : finishChoices((card && card.variants_detailed) || [], entry.card_id),
		offline: Boolean(found && found.failed),
		places,
	});
}
