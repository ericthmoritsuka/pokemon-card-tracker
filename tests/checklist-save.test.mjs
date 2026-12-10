// Unit tests for Save as a list (js/checklist-save.js; plan:
// plans/checklist-print-plan.md section 5, Eric, 2026-12-09): what the rows
// shown would make, the sentence each part shows, the default names, and the
// toast's sentence. Plain Node, invented data, nothing requested.
//
// Run: node --test tests/checklist-save.test.mjs

import assert from 'node:assert/strict';
import {describe, test} from 'node:test';

import {cardRow, pokemonRow} from '../js/checklist-print.js';
import {NAME_MAX, cleanName, collectionLine, defaultNames, listLine, madeParts, madeSentence, madeText, planSave, wishlistLine} from '../js/checklist-save.js';

const card = (cardId, fields = {}) => cardRow({cardId, name: cardId, owned: false, ...fields});

const copy = (id, cardId, fields = {}) => ({card_id: cardId, catalog: 'international', deleted_at: null, id, ...fields});

const wish = (cardId, fields = {}) => ({card_id: cardId, catalog: 'international', deleted_at: null, id: `w-${cardId}`, ...fields});

describe('planSave', () => {
	test('Pokémon rows make one list, each Pokémon once, in Pokédex order, named after the sources', () => {
		const rows = [
			pokemonRow({dex: 909, name: 'Fuecoco'}),
			pokemonRow({dex: 155, name: 'Cyndaquil'}),
			pokemonRow({dex: 909, form: 'galarian', name: 'Galarian Fuecoco'}),
			pokemonRow({dex: 6, name: 'Charizard', owned: true}),
		];
		const plan = planSave({names: ['Johto', 'Unova'], rows, show: 'both'});

		assert.deepEqual(plan.list, {count: 3, dex: [6, 155, 909], name: 'Johto + Unova'});
		assert.equal(plan.wishlist, null);
		assert.equal(plan.collection, null);
		assert.equal(plan.nothing, '');
	});

	test('Show decides the rows: Missing leaves the owned Pokémon out, Owned only them', () => {
		const rows = [pokemonRow({dex: 1, owned: true}), pokemonRow({dex: 2})];

		assert.deepEqual(planSave({names: ['A'], rows, show: 'missing'}).list.dex, [2]);
		assert.deepEqual(planSave({names: ['A'], rows, show: 'owned'}).list.dex, [1]);
		assert.deepEqual(planSave({names: ['A'], rows, show: 'both'}).list.dex, [1, 2]);
	});

	test('missing card rows go to the wishlist, skipping a card there already, wanted or Got it', () => {
		const rows = [card('sv01-007'), card('sv01-008'), card('sv01-190'), card('sv01-200')];
		const wishlist = [wish('sv01-008'), wish('sv01-190', {got_at: '2026-12-01T00:00:00.000Z'}), wish('sv01-999', {deleted_at: '2026-12-02T00:00:00.000Z'})];
		const plan = planSave({rows, show: 'missing', wishlist});

		assert.deepEqual(plan.wishlist.add, [{cardId: 'sv01-007', catalog: 'international'}, {cardId: 'sv01-200', catalog: 'international'}]);
		assert.equal(plan.wishlist.already, 2, 'a wanted item and a Got it item both count as there');
		assert.equal(wishlistLine(plan.wishlist), '2 cards to your wishlist (2 already there)');
	});

	test('a removed wishlist item is not there: its card is added', () => {
		const plan = planSave({rows: [card('sv01-999')], show: 'missing', wishlist: [wish('sv01-999', {deleted_at: '2026-12-02T00:00:00.000Z'})]});

		assert.deepEqual(plan.wishlist.add, [{cardId: 'sv01-999', catalog: 'international'}]);
		assert.equal(wishlistLine(plan.wishlist), '1 card to your wishlist');
	});

	test('a card with the same id in another catalog is a different card', () => {
		const rows = [card('S4a-001', {catalog: 'ja'})];
		const plan = planSave({rows, show: 'missing', wishlist: [wish('S4a-001', {catalog: 'ko'})]});

		assert.deepEqual(plan.wishlist.add, [{cardId: 'S4a-001', catalog: 'ja'}]);
	});

	test('hand-made cards cannot be wished for and are counted out', () => {
		const rows = [card('custom-1', {catalog: 'custom'}), card('sv01-007')];
		const plan = planSave({rows, show: 'missing'});

		assert.deepEqual(plan.wishlist.add, [{cardId: 'sv01-007', catalog: 'international'}]);
		assert.equal(plan.wishlist.skipped, 1);
		assert.equal(wishlistLine(plan.wishlist), '1 card to your wishlist (1 hand-made card left out)');
		assert.equal(planSave({rows: [card('custom-1', {catalog: 'custom'})], show: 'missing'}).nothing, 'The wishlist cannot hold hand-made cards.');
	});

	test('a wished card attached to a Pokémon row is not a card row, so it is never added again', () => {
		const fuecoco = {...pokemonRow({dex: 909, name: 'Fuecoco'}), wished: [card('sv01-008', {dexIds: [909]})]};
		const plan = planSave({rows: [fuecoco], show: 'missing', wishlist: [wish('sv01-008')]});

		assert.equal(plan.wishlist, null);
		assert.deepEqual(plan.list.dex, [909]);
	});

	test('owned card rows make one collection of every live copy of each card in its catalog', () => {
		const rows = [card('me01-002', {owned: true}), card('neo1-081', {owned: true}), card('base1-004', {owned: true}), card('sv01-007')];
		const entries = [
			copy('a', 'me01-002'),
			copy('b', 'me01-002', {language: 'fr'}),
			copy('c', 'neo1-081'),
			copy('d', 'neo1-081', {deleted_at: '2026-12-01T00:00:00.000Z'}),
			copy('e', 'sv01-007'),
			copy('f', 'base1-004', {catalog: 'ja'}),
		];
		const plan = planSave({entries, names: ['Neo'], rows, show: 'both'});

		assert.deepEqual(plan.collection, {cards: 2, copies: 3, entryIds: ['a', 'b', 'c'], name: 'Neo: owned'});
		assert.equal(collectionLine(plan.collection), 'A collection of 2 cards (3 copies)');
		assert.equal(collectionLine({cards: 2, copies: 2}), 'A collection of 2 cards');
		assert.equal(collectionLine({cards: 1, copies: 1}), 'A collection of 1 card');
	});

	test('an owned card row with no copy on the phone gives no collection, and says so', () => {
		const plan = planSave({entries: [], rows: [card('sv01-190', {owned: true})], show: 'owned'});

		assert.equal(plan.collection, null);
		assert.equal(plan.nothing, 'No copy of the owned cards is on this phone to save.');
	});

	test('Show Missing gives no collection, and Show Owned no wishlist items', () => {
		const rows = [card('a-1', {owned: true}), card('a-2')];
		const entries = [copy('x', 'a-1')];

		assert.equal(planSave({entries, rows, show: 'missing'}).collection, null);
		assert.equal(planSave({entries, rows, show: 'owned'}).wishlist, null);
		assert.equal(planSave({entries, rows, show: 'owned'}).collection.cards, 1);
	});

	test('all three parts can come from one list, each with its count', () => {
		const rows = [pokemonRow({dex: 155}), card('sv01-007'), card('me01-002', {owned: true})];
		const plan = planSave({entries: [copy('a', 'me01-002')], names: ['Mixed'], rows, show: 'both'});

		assert.equal(listLine(plan.list), 'A Pokémon list of 1');
		assert.equal(wishlistLine(plan.wishlist), '1 card to your wishlist');
		assert.equal(collectionLine(plan.collection), 'A collection of 1 card');
		assert.equal(plan.nothing, '');
	});

	test('with nothing to save, the reason is a short sentence', () => {
		assert.equal(planSave({rows: [], show: 'missing'}).nothing, 'There is nothing in the list to save.');
		assert.equal(planSave({rows: [card('sv01-007')], show: 'missing', wishlist: [wish('sv01-007')]}).nothing, 'Every missing card is on the wishlist already.');
		assert.equal(planSave({rows: [card('sv01-007', {owned: true})], show: 'missing'}).nothing, 'There is nothing in the list to save.', 'Show hides the owned row');
	});

	test('the rows are saved as they are, whatever Sort or an expansion would show', () => {
		const rows = [pokemonRow({dex: 2}), pokemonRow({dex: 1})];

		assert.deepEqual(planSave({names: ['A'], rows, show: 'missing'}).list.dex, [1, 2]);
		assert.equal(rows[0].dex, 2, 'the rows passed in are left alone');
	});
});

describe('names', () => {
	test('the list takes the sources joined, the collection the same with owned', () => {
		assert.deepEqual(defaultNames(['Johto', 'Unova']), {collection: 'Johto + Unova: owned', list: 'Johto + Unova'});
		assert.deepEqual(defaultNames([]), {collection: 'Checklist: owned', list: 'Checklist'});
	});

	test('a name is one line within the limit the Collections screen uses', () => {
		assert.equal(NAME_MAX, 60);
		assert.equal(cleanName('  a   b \n c '), 'a b c');
		assert.equal(cleanName('x'.repeat(100)).length, 60);
		assert.equal(defaultNames(['Long '.repeat(30)]).list.length <= 60, true);
		assert.equal(defaultNames(['Long '.repeat(30)]).collection.length <= 60, true);
	});
});

describe('what a save made', () => {
	const list = {id: 'l 1', name: 'Johto'};
	const collection = {id: 'c1', name: 'Johto: owned'};

	test('names each part and links it', () => {
		assert.deepEqual(madeParts({collection, list, wishlist: [{}, {}]}), [
			{route: 'lists/l%201', text: 'the list Johto'},
			{route: 'wishlist', text: '2 wishlist items'},
			{route: 'collections/c1', text: 'the collection Johto: owned'},
		]);
	});

	test('reads as one sentence, with an Oxford comma', () => {
		assert.equal(madeText({collection, list, wishlist: [{}, {}]}), 'Made the list Johto, 2 wishlist items, and the collection Johto: owned.');
		assert.equal(madeText({list, wishlist: [{}]}), 'Made the list Johto and 1 wishlist item.');
		assert.equal(madeText({collection}), 'Made the collection Johto: owned.');
		assert.equal(madeText({}), 'Nothing was made.');
		assert.deepEqual(madeSentence({list}).filter((piece) => typeof piece !== 'string'), [{route: 'lists/l%201', text: 'the list Johto'}]);
	});
});
