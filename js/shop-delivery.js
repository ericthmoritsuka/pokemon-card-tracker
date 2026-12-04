// The delivery block of an address order on the Shop's Orders tab (plans/
// hotaru-delivery-plan.md): the bairro, zone, and fee, the address lines,
// Open route, and on a delivered order, Delete address. The words and the
// link come from js/order-delivery.js.

import {h} from './dom.js';
import {addressDelivery, addressLines, deliveryLine, routeUrl} from './order-delivery.js';

// The block of an order card, or null for a hand-off. onForget
// (delivered orders only) offers Delete address, asked once more inline;
// it resolves when the server has nulled the lines, and throws to say why
// not.
export function deliveryNode(order, {onForget = null} = {}) {
	const delivery = addressDelivery(order);

	if (!delivery) {
		return null;
	}

	const lines = addressLines(delivery);
	const route = routeUrl(delivery);
	const box = h('div', {class: 'shop-order-delivery'});
	const status = h('p', {'aria-live': 'polite', class: 'muted shop-order-delivery-status'});
	let asking = false;
	let busy = false;

	const draw = () => {
		const actions = [];

		if (onForget && lines.length) {
			if (asking) {
				actions.push(
					h('span', {class: 'shop-order-ask'}, 'Delete this address for good?'),
					h('button', {class: 'small', disabled: busy, onclick: forget, type: 'button'}, 'Delete'),
					h('button', {class: 'small', disabled: busy, onclick: () => {
						asking = false;
						draw();
					}, type: 'button'}, 'Back')
				);
			}
			else {
				actions.push(h('button', {class: 'small shop-order-forget', onclick: () => {
					asking = true;
					draw();
				}, type: 'button'}, 'Delete address'));
			}
		}

		box.replaceChildren(
			h('p', {class: 'shop-order-delivery-line'}, deliveryLine(delivery)),
			...lines.map((line) => h('p', {class: 'shop-order-address'}, line)),
			!lines.length && delivery.address_deleted_at ? h('p', {class: 'muted shop-order-address'}, 'Address deleted') : null,
			route ? h('p', null, h('a', {class: 'shop-order-route', href: route, rel: 'noopener', target: '_blank'}, 'Open route')) : null,
			actions.length ? h('div', {class: 'shop-order-actions'}, ...actions) : null,
			status
		);
	};

	async function forget() {
		busy = true;
		draw();

		try {
			await onForget(order);
			delivery.street = null;
			delivery.number = null;
			delivery.complement = null;
			delivery.reference = null;
			delivery.address_deleted_at = new Date().toISOString();
			lines.length = 0;
			asking = false;
			busy = false;
			box.replaceWith(deliveryNode(order, {onForget}));
		}
		catch (err) {
			busy = false;
			draw();
			status.textContent = `The address was not deleted. ${(err && err.message) || 'The server did not answer.'}`;
		}
	}

	draw();

	return box;
}
