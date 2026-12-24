// A Pokémon found from part of its name, or a misspelled one (Eric,
// 2026-12-24: "thund" for Thundurus), and the text filter every list uses.
//
// Run: node --test tests/name-search.test.mjs

import assert from 'node:assert/strict';
import {test} from 'node:test';

import {eitherName, findSpecies, isLatin, restFits} from '../js/name-search.js';
import {findByText} from '../js/search-match.js';

const EN = {25: 'Pikachu', 83: 'Farfetch’d', 122: 'Mr. Mime', 150: 'Mewtwo', 151: 'Mew', 153: 'Bayleef', 154: 'Meganium', 642: 'Thundurus', 668: 'Pyroar', 768: 'Golisopod', 787: 'Tapu Bulu'};
const JA = {150: 'ミュウツー', 151: 'ミュウ', 642: 'ボルトロス', 768: 'グソクムシャ'};

const dex = (text, options) => (findSpecies(text, EN, options) || {dex: null}).dex;

test('part of a name finds it, names that start with it first', () => {
	assert.deepEqual(dex('thund'), [642]);
	assert.deepEqual(dex('durus'), [642]);
	assert.deepEqual(dex('mew'), [150, 151]);
	assert.deepEqual(dex('mr mime'), [122]);
	assert.deepEqual(dex('tapu b'), [787]);
	assert.deepEqual(dex('farfetchd'), [83]);
	assert.deepEqual(dex('farfetch\'d'), [83]);
});

test('a misspelled name finds the closest one, and only when nothing matches', () => {
	for (const typed of ['thunderus', 'tundurus', 'thundrus', 'Thunduros']) {
		assert.deepEqual(dex(typed), [642], typed);
	}

	assert.equal(dex('thunderus', {typos: false}), null);
	assert.equal(dex('zzzzzz'), null);
	assert.equal(dex('t'), null);
	assert.equal(dex('ボルトロス'), null, 'a Japanese name is searched as typed');
	assert.equal(findSpecies('thund', null), null);
});

test('the words beside the name are kept to check', () => {
	assert.deepEqual(findSpecies('blaine\'s golisopd', EN), {dex: [768], how: 'near', rest: ['blaine\'s']});
	assert.equal(findSpecies('durus', EN).how, 'part');
	assert.equal(findSpecies('boss\'s urus', EN), null, 'one word of several must start the name');
	assert.equal(findSpecies('mega pointer', EN), null, 'or be a whole name, beside a word no Pokémon has');
	assert.deepEqual(findSpecies('thunderus ex', EN), {dex: [642], how: 'near', rest: ['ex']});
	assert.deepEqual(findSpecies('mega golisopod ex', EN), {dex: [768], how: 'start', rest: ['mega', 'ex']});
	assert.equal(restFits('Thundurus-EX', ['ex']), true);
	assert.equal(restFits('Thundurus', ['ex']), false);
	assert.equal(restFits('ボルトロスex', ['ex']), true);
	assert.equal(restFits('メガグソクムシャex', ['mega', 'ex']), true, 'an English word cannot be checked there');
	assert.equal(restFits('Golisopod ex', ['mega', 'ex']), false);
	assert.equal(isLatin('Farfetch’d'), true);
});

test('the names asked for in another language', () => {
	assert.equal(eitherName([768, 642], JA), 'グソクムシャ|ボルトロス');
	assert.equal(eitherName([83], EN), 'Farfetch’d|Farfetch\'d');
	assert.equal(eitherName([25], JA), null);
	assert.equal(eitherName([25], undefined), null);
});

test('a list filter: words in part and in any order, then the closest spelling', () => {
	const cards = ['Thundurus EX\nRoaring Skies\n26', 'Tornadus\nPlasma Freeze\n98', 'Farfetch\'d\n151\n083', 'Mr. Mime\nJungle\n6'];
	const find = (typed) => findByText(cards, typed, (card) => card).map((card) => card.split('\n')[0]);

	assert.deepEqual(find('thund'), ['Thundurus EX']);
	assert.deepEqual(find('skies thun'), ['Thundurus EX']);
	assert.deepEqual(find('thunderus'), ['Thundurus EX']);
	assert.deepEqual(find('farfetch\'d'), ['Farfetch\'d']);
	assert.deepEqual(find('farfetchd'), ['Farfetch\'d']);
	assert.deepEqual(find('mr. mime'), ['Mr. Mime']);
	assert.deepEqual(find('26'), ['Thundurus EX']);
	assert.deepEqual(find('27'), []);
	assert.equal(find('  ').length, 4);
});
