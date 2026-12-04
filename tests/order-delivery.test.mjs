// Unit tests for local delivery by bairro on the Shop's Orders tab
// (js/order-delivery.js, plans/hotaru-delivery-plan.md): the delivery line,
// the address lines, the Google Maps route link and its encoding, and the
// sale a paid address order logs, which leaves the fee out (js/shop.js
// saleFields).
//
// Run: node --test tests/order-delivery.test.mjs

import assert from 'node:assert/strict';
import {describe, test} from 'node:test';

import {addressDelivery, addressLines, deliveryFee, deliveryLine, routeUrl} from '../js/order-delivery.js';
import {saleFields} from '../js/shop.js';

// Intl writes R$ with a no-break space.
const plain = (text) => String(text).replace(/\u00a0/g, ' ');

const delivery = (fields = {}) => ({address_deleted_at: null, bairro: 'São José', complement: null, fee_cents: 800, method: 'address', number: '12', reference: null, street: 'Rua Direita', zone: 'Zona 1', ...fields});

describe('order delivery', () => {
	test('the line names the bairro, zone, and fee, and a free delivery says so', () => {
		assert.equal(plain(deliveryLine(delivery())), 'Delivery · São José (Zona 1) · R$ 8,00');
		assert.equal(deliveryLine(delivery({fee_cents: 0})), 'Delivery · São José (Zona 1) · Free');
	});

	test('the address reads street and number with the complement, then the reference', () => {
		assert.deepEqual(addressLines(delivery({complement: 'casa B', reference: 'em frente à padaria'})), ['Rua Direita, 12 · casa B', 'Reference: em frente à padaria']);
		assert.deepEqual(addressLines(delivery()), ['Rua Direita, 12']);
		assert.deepEqual(addressLines(delivery({number: null, street: null})), [], 'a deleted address has no lines');
	});

	test('the route goes to the address in Recife, encoded, with no origin', () => {
		const url = routeUrl(delivery({number: '12/14', street: 'Rua São João & Cia #2'}));

		assert.equal(url, 'https://www.google.com/maps/dir/?api=1&destination=Rua%20S%C3%A3o%20Jo%C3%A3o%20%26%20Cia%20%232%2C%2012%2F14%2C%20S%C3%A3o%20Jos%C3%A9%2C%20Recife%20-%20PE');
		assert.equal(new URL(url).searchParams.get('destination'), 'Rua São João & Cia #2, 12/14, São José, Recife - PE');
		assert.equal(new URL(url).searchParams.has('origin'), false);
		assert.equal(routeUrl(delivery({street: null})), null, 'no route once the address is deleted');
	});

	test('a hand-off order has no delivery and no fee', () => {
		assert.equal(addressDelivery({code: 'HTR-0001'}), null);
		assert.equal(addressDelivery({delivery: {method: 'handoff'}}), null);
		assert.equal(deliveryFee({code: 'HTR-0001'}), 0);
		assert.equal(deliveryFee({delivery: delivery()}), 8);
	});

	test('the sale of a paid address order is the cards\' price, without the fee', () => {
		const items = [{kind: 'single', listing_id: 'c-1', price_brl: 2.5}, {kind: 'single', listing_id: 'c-2', price_brl: 2.5}];

		assert.equal(saleFields({code: 'HTR-0007', delivery: delivery(), items, name: 'Ana', total: 13}).price, 5);
		assert.equal(saleFields({code: 'HTR-0007', items, name: 'Ana', total: 5}).price, 5, 'a hand-off sale is the total, as before');
	});
});
