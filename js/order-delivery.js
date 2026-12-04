// Local delivery by bairro on the Shop's Orders tab (plans/hotaru-delivery-
// plan.md): what an address order shows its owner. A hand-off order (in
// person at work, every order before delivery existed) has no delivery and
// shows nothing new.
//
// The address comes from store_order_deliveries (supabase/store-
// hardening.sql version 7), which only the shop's owner can call; it is
// joined onto each order as order.delivery by js/store-orders.js. The order's
// total already includes the fee: place_order works it out on the server.
// No DOM here, so js/shop.js and the unit tests can import it; the card's
// block is js/shop-delivery.js.

import {formatBrl} from './prices.js';

// The delivery of an order that goes to an address, else null.
export function addressDelivery(order) {
	const delivery = order && order.delivery;

	return delivery && delivery.method === 'address' ? delivery : null;
}

// The fee in reais (0 for a hand-off).
export function deliveryFee(order) {
	const delivery = addressDelivery(order);
	const cents = delivery ? Number(delivery.fee_cents) : 0;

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
