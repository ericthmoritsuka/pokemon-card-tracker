// The delivery block of an address order on the Shop's Orders tab (plans/
// hotaru-delivery-plan.md): the bairro, zone, and fee, the address lines,
// Open route, and on a delivered order, Delete address. The words and the
// link come from js/order-delivery.js.

import {h} from './dom.js';
import {addressDeletedText, addressDelivery, addressKeptUntil, addressLines, deliveryLine, routeUrl} from './order-delivery.js';

// The block of an order card, or null for a hand-off. onForget
// (delivered orders only) offers Delete address, asked once more inline;
// it resolves when the server has nulled the lines, and throws to say why
// not. asks, a Map kept by the screen, holds the question by order code,
// so a redraw of the orders (js/shop-view.js refreshOrderFinishes, when a
// card's record arrives late) neither closes an open "Delete this address
// for good?" nor loses a delete under way (2026-12-04).
export function deliveryNode(order, {asks = new Map(), onForget = null} = {}) {
	const delivery = addressDelivery(order);

	if (!delivery) {
		return null;
	}

	const lines = addressLines(delivery);
	const route = routeUrl(delivery);
	const kept = addressKeptUntil(order, delivery);
	const box = h('div', {class: 'shop-order-delivery', 'data-code': order.code});
	const status = h('p', {'aria-live': 'polite', class: 'muted shop-order-delivery-status'});
	const ask = asks.get(order.code) || {asking: false, busy: false, error: ''};

	asks.set(order.code, ask);

	// The block on screen now: this one, or the one a redraw put in its place.
	const live = () => (box.isConnected ? box : document.querySelector(`.shop-order-delivery[data-code="${CSS.escape(String(order.code))}"]`));
	// Draws again the block on screen, from ask and the order.
	const redraw = () => {
		const node = live();

		if (node) {
			node.replaceWith(deliveryNode(order, {asks, onForget}));
		}
	};

	const draw = () => {
		const actions = [];

		if (onForget && lines.length) {
			if (ask.asking) {
				actions.push(
					h('span', {class: 'shop-order-ask'}, 'Delete this address for good?'),
					h('button', {class: 'small', disabled: ask.busy, onclick: forget, type: 'button'}, 'Delete'),
					h('button', {class: 'small', disabled: ask.busy, onclick: () => {
						ask.asking = false;
						ask.error = '';
						draw();
					}, type: 'button'}, 'Back')
				);
			}
			else {
				actions.push(h('button', {class: 'small shop-order-forget', onclick: () => {
					ask.asking = true;
					ask.error = '';
					draw();
				}, type: 'button'}, 'Delete address'));
			}
		}

		box.replaceChildren(...[
			h('p', {class: 'shop-order-delivery-line'}, deliveryLine(delivery)),
			...lines.map((line) => h('p', {class: 'shop-order-address'}, line)),
			kept ? h('p', {class: 'muted shop-order-address-kept'}, kept) : null,
			!lines.length && delivery.address_deleted_at ? h('p', {class: 'muted shop-order-address'}, addressDeletedText(delivery)) : null,
			route ? h('p', null, h('a', {class: 'shop-order-route', href: route, rel: 'noopener', target: '_blank'}, 'Open route')) : null,
			actions.length ? h('div', {class: 'shop-order-actions'}, ...actions) : null,
			status
		// replaceChildren writes a null as the text "null".
		].filter(Boolean));
		status.textContent = ask.error;
	};

	async function forget() {
		ask.busy = true;
		ask.error = '';
		draw();

		try {
			await onForget(order);
			delivery.street = null;
			delivery.number = null;
			delivery.complement = null;
			delivery.reference = null;
			delivery.address_deleted_at = new Date().toISOString();
			asks.delete(order.code);
			redraw();
		}
		catch (err) {
			ask.busy = false;
			ask.error = `The address was not deleted. ${(err && err.message) || 'The server did not answer.'}`;
			redraw();
		}
	}

	draw();

	return box;
}
