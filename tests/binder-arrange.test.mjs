// Tests for Arrange mode's rules (js/binder-arrange.js, Eric, 2026-12-09):
// where a + and a − are offered, and what they are called. Plain Node.
//
// Run: node --test tests/binder-arrange.test.mjs

import assert from 'node:assert/strict';
import {describe, test} from 'node:test';

import {addLabel, boundaryOf, canCloseHand, canInsertHand, canInsertList, removeLabel} from '../js/binder-arrange.js';

describe('where an inserted pocket goes', () => {
	test('before a pocket takes its place, after it the next one\'s', () => {
		assert.equal(boundaryOf(3, 'before'), 3);
		assert.equal(boundaryOf(3, 'after'), 4);
	});
});

describe('a hand-made binder', () => {
	// Pockets 0 to 4 in use.
	test('a + is offered while a pocket in use is at or after where it goes', () => {
		assert.equal(canInsertHand(4, 0, 'before'), true);
		assert.equal(canInsertHand(4, 3, 'after'), true);
		assert.equal(canInsertHand(4, 4, 'before'), true);
	});

	test('no + after the last pocket in use, where an empty pocket would move nothing', () => {
		assert.equal(canInsertHand(4, 4, 'after'), false);
		assert.equal(canInsertHand(4, 7, 'after'), false);
		assert.equal(canInsertHand(-1, 0, 'before'), false, 'an empty binder has nothing to move');
	});

	test('a − is offered with a pocket in use after it', () => {
		assert.equal(canCloseHand(4, 3), true);
		assert.equal(canCloseHand(4, 4), false);
		assert.equal(canCloseHand(4, 6), false);
	});
});

describe('a binder from a list', () => {
	// Pyroar #668 is index 2, Flabébé #669 index 3, then the list ends.
	const keys = ['dex:666', 'dex:667', 'dex:668', 'dex:669'];

	test('a + is offered while a pocket of the list is at or after where it goes', () => {
		assert.equal(canInsertList(keys, 2, 'after'), true, 'after Pyroar');
		assert.equal(canInsertList(keys, 0, 'before'), true);
		assert.equal(canInsertList(keys, 3, 'before'), true);
	});

	test('no + after the list\'s last pocket, nor in the empty ones after the list', () => {
		assert.equal(canInsertList(keys, 3, 'after'), false);
		assert.equal(canInsertList(keys, 6, 'after'), false);
		assert.equal(canInsertList([], 0, 'before'), false);
	});

	test('empty pockets inside the list do not count as pockets of it', () => {
		assert.equal(canInsertList(['dex:1', '', 'dex:2'], 0, 'after'), true);
		assert.equal(canInsertList(['dex:1', 'dex:2', ''], 1, 'after'), false, 'only an inserted pocket follows');
	});
});

describe('the labels', () => {
	test('a + names the pocket it adds, and the end of a page for the last pocket', () => {
		assert.equal(addLabel({page: 1, per: 9, position: 3, where: 'after'}), 'Add an empty pocket after page 1, pocket 3');
		assert.equal(addLabel({page: 2, per: 9, position: 9, where: 'after'}), 'Add an empty pocket at the end of page 2');
		assert.equal(addLabel({page: 1, per: 9, position: 1, where: 'before'}), 'Add an empty pocket before page 1, pocket 1');
	});

	test('a − names its pocket', () => {
		assert.equal(removeLabel({page: 1, position: 4}), 'Remove the empty pocket, page 1, pocket 4');
	});
});
