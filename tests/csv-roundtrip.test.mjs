// The app's own CSV round trip (js/cards-view.js collectionCsv, js/monprice.js
// parseOwnCsv, js/collection.js planOwnImport): favorite, the HOTARU sale
// price and for-sale mark, and a hand-made card's Pokémon come back after an
// export and an import (a review, 2026-12-05: Start over's "Export CSV first"
// lost them).

import assert from 'node:assert/strict';
import {test} from 'node:test';

globalThis.window = globalThis.window || globalThis;
globalThis.addEventListener = globalThis.addEventListener || (() => {});

const {collectionCsv} = await import('../js/cards-view.js');
const {parseOwnCsv} = await import('../js/monprice.js');
const {planOwnImport} = await import('../js/collection.js');

const AT = '2026-11-01T10:00:00.000Z';
const id = (n) => `aaaaaaaa-bbbb-4ccc-8ddd-${String(n).padStart(12, '0')}`;
const copy = (n, fields) => ({card_id: `tst1-00${n}`, catalog: 'international', condition: 'Near Mint', created_at: AT, deleted_at: null, id: id(n), language: 'en', language_source: 'manual', updated_at: AT, variant_id: 'normal', ...fields});

test('export then import restores is_favorite, sale_price, for_sale, and dex_number', () => {
	const entries = [
		copy(1, {dex_number: 25, for_sale: true, is_favorite: true, sale_price: 12.5}),
		copy(2, {for_sale: false}),
		copy(3, {}),
	];
	const text = collectionCsv(entries, new Map(), () => '');
	const parsed = parseOwnCsv(text);

	assert.deepEqual(parsed.errors, []);

	// Into an empty collection (after Start over, or on a new phone).
	const fresh = planOwnImport([], parsed.rows, {now: Date.parse(AT) + 1000}).cards;
	const byId = new Map(fresh.map((entry) => [entry.id, entry]));

	assert.equal(byId.get(id(1)).is_favorite, true);
	assert.equal(byId.get(id(1)).sale_price, 12.5);
	assert.equal(byId.get(id(1)).for_sale, true);
	assert.equal(byId.get(id(1)).dex_number, 25);
	assert.equal(byId.get(id(2)).for_sale, false, 'taken off sale stays off');
	assert.ok(!('is_favorite' in byId.get(id(3))) && !('for_sale' in byId.get(id(3))) && !('sale_price' in byId.get(id(3))));

	// Over the same copies, with the fields lost: they come back.
	const lost = entries.map(({dex_number: _d, for_sale: _f, is_favorite: _i, sale_price: _s, ...rest}) => rest);
	const back = planOwnImport(lost, parsed.rows, {now: Date.parse(AT) + 2000});

	assert.equal(back.cards[0].is_favorite, true);
	assert.equal(back.cards[0].sale_price, 12.5);
	assert.equal(back.cards[0].dex_number, 25);
	assert.equal(back.cards[1].for_sale, false);
	assert.deepEqual(back.statuses, ['updated', 'updated', 'unchanged']);

	// And over themselves, nothing changes.
	assert.deepEqual(planOwnImport(entries, parsed.rows, {now: Date.parse(AT) + 3000}).statuses, ['unchanged', 'unchanged', 'unchanged']);
});

test('an older CSV without the new columns leaves those fields alone', () => {
	const entries = [copy(1, {dex_number: 25, for_sale: true, is_favorite: true, sale_price: 12.5})];
	const lines = collectionCsv(entries, new Map(), () => '').replace(/^﻿/, '').split(/\r?\n/).filter(Boolean);
	// The v149 columns and print_of (2026-12-17), the last five.
	const cut = (line) => line.split(';').slice(0, -5).join(';');
	const older = parseOwnCsv(lines.map(cut).join('\n'));

	assert.deepEqual(older.errors, []);
	assert.equal(older.rows[0].is_favorite, undefined);
	assert.equal(older.rows[0].dex_number, undefined);
	assert.deepEqual(planOwnImport(entries, older.rows, {now: Date.parse(AT) + 1000}).statuses, ['unchanged']);
});
