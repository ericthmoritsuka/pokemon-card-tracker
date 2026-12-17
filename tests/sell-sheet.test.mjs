// Unit tests for selling from a card's page (js/shop.js sellChoices,
// sellCopy, sellPatches; Eric, 2026-12-17): the Shop rows a card's copies
// make, the copy marked when none is offered, and the patches. Plain Node,
// invented copies.
//
// Run: node --test tests/sell-sheet.test.mjs

import assert from 'node:assert/strict';
import {describe, test} from 'node:test';

import {sellChoices, sellCopy, sellPatches, shopGroups} from '../js/shop.js';

const at = (day) => `2026-12-${String(day).padStart(2, '0')}T10:00:00.000Z`;
const copy = (id, fields = {}) => ({card_id: 'tsa1-004', catalog: 'international', created_at: at(1), id, language: 'en', updated_at: at(1), ...fields});

describe('selling from a card page', () => {
	test('one row per language and finish, with what the Shop offers and its price', () => {
		const cards = [
			copy('a'),
			copy('b', {created_at: at(2), sale_price: 3}),
			copy('c', {language: 'pt'}),
			copy('d', {finish_raw: 'Holofoil'}),
		];
		const choices = sellChoices(cards, shopGroups(cards, {held: new Set()}));

		assert.deepEqual(choices.map((choice) => [choice.language, choice.copies.map((entry) => entry.id), choice.listed.map((entry) => entry.id), choice.price]), [
			['en', ['a', 'b'], ['b'], 3],
			['pt', ['c'], [], null],
			['en', ['d'], [], null],
		]);
	});

	test('the copy marked: loose before a binder\'s, not a favorite before one, newest first', () => {
		const choice = {copies: [copy('old'), copy('new', {created_at: at(9)}), copy('fav', {created_at: at(10), is_favorite: true}), copy('held', {created_at: at(11)})], listed: []};

		assert.equal(sellCopy(choice, new Set(['held'])).id, 'new');
		assert.equal(sellCopy({...choice, copies: [choice.copies[3]]}, new Set(['held'])).id, 'held', 'his last copy, in a binder, goes if he says so');
	});

	test('patches: a mark when nothing is offered, and the price on every copy of the row; none for what already holds', () => {
		const lone = {copies: [copy('a')], listed: []};

		assert.deepEqual(sellPatches(lone, 4.5), {copy: lone.copies[0], patches: [{id: 'a', patch: {for_sale: true}}, {id: 'a', patch: {sale_price: 4.5}}]});

		const offered = {copies: [copy('a', {sale_price: 3}), copy('b', {sale_price: 3})], listed: [copy('b', {sale_price: 3})]};

		assert.deepEqual(sellPatches(offered, 5), {copy: null, patches: [{id: 'a', patch: {sale_price: 5}}, {id: 'b', patch: {sale_price: 5}}]});
		assert.deepEqual(sellPatches(offered, 3).patches, []);
	});
});
