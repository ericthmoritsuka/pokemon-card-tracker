// Local delivery by bairro on the Shop's Orders tab (plans/hotaru-delivery-
// plan.md): what an address order shows its owner. A hand-off order (in
// person at work, every order before delivery existed) has no delivery and
// shows nothing new.
//
// The address comes from store_order_deliveries (supabase/store-
// hardening.sql version 8), which only the shop's owner can call; it is
// joined onto each order as order.delivery by js/store-orders.js. The order's
// total already includes the fee: place_order works it out on the server.
// No DOM here, so js/shop.js and the unit tests can import it; the card's
// block is js/shop-delivery.js.

import {formatBrl, shortDate} from './prices.js';

// The server deletes a delivered order's address this many days after
// delivery (private.forget_delivered_addresses, store-hardening.sql v8).
export const ADDRESS_KEEP_DAYS = 30;

// The delivery of an order that goes to an address, else null.
export function addressDelivery(order) {
	const delivery = order && order.delivery;

	return delivery && delivery.method === 'address' ? delivery : null;
}

// The fee in reais (0 for a hand-off). order.delivery comes from a separate
// call that the Shop skips when it fails, so without it the fee is read
// from the order list's own delivery_fee_cents (store_orders_open and
// store_orders_delivered, store-hardening.sql v8); else a fee would be
// logged as part of the sale.
export function deliveryFee(order) {
	const delivery = addressDelivery(order);
	const cents = delivery ? Number(delivery.fee_cents) : order && !order.delivery ? Number(order.delivery_fee_cents) : 0;

	return Number.isFinite(cents) && cents > 0 ? cents / 100 : 0;
}

// "Delivery · Boa Vista (Zona 1) · R$ 8,00"; a free delivery says Free.
export function deliveryLine(delivery) {
	const fee = Number(delivery.fee_cents) > 0 ? formatBrl(Number(delivery.fee_cents) / 100) : 'Free';

	return ['Delivery', delivery.zone ? `${delivery.bairro} (${delivery.zone})` : delivery.bairro, fee].filter(Boolean).join(' · ');
}

// The address as the buyer typed it, a line each: street and number with
// the complement, then the reference point. Empty once deleted.
export function addressLines(delivery) {
	if (!delivery.street) {
		return [];
	}

	return [
		[`${delivery.street}, ${delivery.number || 's/n'}`, delivery.complement].filter(Boolean).join(' · '),
		delivery.reference ? `Reference: ${delivery.reference}` : null,
	].filter(Boolean);
}

// Google Maps directions to the address. No origin: Maps starts from the
// phone's own location, so no origin is ever stored or sent.
export function routeUrl(delivery) {
	if (!delivery.street) {
		return null;
	}

	const destination = `${delivery.street}, ${delivery.number || 's/n'}, ${delivery.bairro}, Recife - PE`;

	return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(destination)}`;
}

// The muted line where a deleted address was: the server's own deletion 30
// days after delivery, or the owner's Delete address.
export function addressDeletedText(delivery) {
	return delivery.address_deleted_auto ? `Address deleted automatically ${ADDRESS_KEEP_DAYS} days after delivery` : 'Address deleted';
}

// "Address kept until 3 Jan" under a delivered order's address: the day the
// server deletes it. Null while undelivered, once deleted, or unreadable.
export function addressKeptUntil(order, delivery, {now = new Date()} = {}) {
	const delivered = Date.parse((order && order.delivered_at) || '');

	if (!delivery.street || delivery.address_deleted_at || !Number.isFinite(delivered)) {
		return null;
	}

	const until = new Date(delivered + ADDRESS_KEEP_DAYS * 24 * 60 * 60 * 1000);
	const pad = (n) => String(n).padStart(2, '0');
	const day = shortDate(`${until.getFullYear()}-${pad(until.getMonth() + 1)}-${pad(until.getDate())}`, {now});

	return day ? `Address kept until ${day}` : null;
}
