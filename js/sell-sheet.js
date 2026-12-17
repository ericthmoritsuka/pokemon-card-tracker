// Sell on HOTARU from a card's page (Eric, 2026-12-17: "there should also be
// a way to add a card to the store right from the card page"), for the
// shop's owner. The sheet names each Shop row the card's copies make
// (language and finish), says whether it is for sale and at what price,
// and takes the price. Put on HOTARU marks one copy For sale when none of
// the row is (the Shop's Sell a card I own rule, js/shop.js sellCopy), saves
// the price on the row's copies, and opens the Shop, which publishes that
// row as Publish changes would (js/shop-owner.js takeSellPublish), so every
// check a publish makes (sync, open orders, js/listing-invariant.js) still
// runs. The numbers are js/shop.js sellChoices and sellPatches.

import {heldCopies} from './binders.js';
import {printedCode} from './catalog.js';
import {loadDocument, updateCards} from './collection.js';
import {errorText, go, h} from './dom.js';
import {plural} from './format.js';
import {languageLabel} from './languages.js';
import {parseSalePrice, priceForInput} from './moves.js';
import {formatBrl} from './prices.js';
import {sellChoices, sellPatches, shopGroups} from './shop.js';
import {setSellPublish, setShopTab} from './shop-owner.js';
import {closeOnBackdrop, openDialogSheet} from './sheet.js';
import {toast} from './shell.js';

// entries: the card's live copies. name: the card's name. finishName(entry):
// the finish's words, or null.
export async function openSellSheet({entries, finishName = () => null, name}) {
	let doc;

	try {
		doc = await loadDocument();
	}
	catch (err) {
		toast(`Your cards could not be read. ${errorText(err)}`);

		return;
	}

	const held = heldCopies(doc);
	const choices = sellChoices(entries, shopGroups(doc.cards || [], {codeOf: printedCode, held}));

	if (!choices.length) {
		toast('No copy of this card to sell.');

		return;
	}

	// The row offered, else the first.
	let chosen = choices.find((choice) => choice.listed.length) || choices[0];

	const sheet = h('dialog', {'aria-labelledby': 'sell-title', class: 'sheet sell-sheet', id: 'sell-sheet'});
	const price = h('input', {'aria-describedby': 'sell-hint', autocomplete: 'off', class: 'sell-price', id: 'sell-price', inputmode: 'decimal', placeholder: '0,00', type: 'text'});
	const hint = h('p', {class: 'muted sell-hint', id: 'sell-hint'});
	const error = h('p', {'aria-live': 'polite', class: 'form-error', id: 'sell-error'});
	const submit = h('button', {class: 'primary', id: 'sell-save', type: 'button'}, 'Put on HOTARU');
	const label = (choice) => [languageLabel(choice.language), finishName(choice.copies[0]) || 'No finish set', plural(choice.copies.length, 'copy', 'copies')].join(' · ');
	const state = (choice) => (choice.listed.length
		? choice.price !== null ? `For sale at ${formatBrl(choice.price)}` : 'For sale, no price yet'
		: 'Not for sale');

	function drawHint() {
		const copy = chosen.listed.length ? null : sellPatches(chosen, 1, held).copy;
		const lines = chosen.listed.length
			? [`${plural(chosen.listed.length, 'copy is', 'copies are')} for sale. A new price goes on HOTARU at once.`]
			: [
				'One copy is marked For sale, even your last one.',
				copy && held.has(copy.id) ? 'It is in a binder: it leaves its pocket when it sells.' : null,
				copy && copy.is_favorite === true ? 'It is a favorite: For sale lists it anyway.' : null,
			];

		hint.textContent = lines.filter(Boolean).join(' ');
	}

	function choose(choice) {
		chosen = choice;
		price.value = priceForInput(choice.price);
		error.textContent = '';
		drawHint();
	}

	const picker = choices.length > 1
		? h('fieldset', {class: 'sell-choices', id: 'sell-choices'},
			h('legend', null, 'Which copies'),
			...choices.map((choice) => h('label', {class: 'sell-choice', 'data-key': choice.key},
				h('input', {checked: choice === chosen, name: 'sell-choice', onchange: () => choose(choice), type: 'radio', value: choice.key}),
				h('span', null, label(choice), h('span', {class: 'muted sell-state'}, ` · ${state(choice)}`)))))
		: h('p', {class: 'sell-one', id: 'sell-one'}, label(chosen), h('span', {class: 'muted sell-state'}, ` · ${state(chosen)}`));

	submit.addEventListener('click', async () => {
		const typed = parseSalePrice(price.value);

		if (typed.error || typed.value === null) {
			error.textContent = typed.error || 'Type the price it sells for.';
			price.focus();

			return;
		}

		const {patches} = sellPatches(chosen, typed.value, held);

		submit.disabled = true;

		try {
			if (patches.length) {
				await updateCards(patches);
			}
		}
		catch (err) {
			submit.disabled = false;
			error.textContent = `Not saved. ${errorText(err)}`;

			return;
		}

		// The Shop publishes the row as it opens.
		setSellPublish(chosen.key);
		setShopTab('prices');
		sheet.close();
		go('shop');
	});
	price.addEventListener('input', () => {
		error.textContent = '';
	});
	price.addEventListener('keydown', (event) => {
		if (event.key === 'Enter') {
			event.preventDefault();
			submit.click();
		}
	});
	sheet.append(
		h('div', {class: 'sheet-head'},
			h('h2', {id: 'sell-title'}, `Sell ${name}`),
			h('button', {class: 'small', id: 'sell-close', onclick: () => sheet.close(), type: 'button'}, 'Close')),
		picker,
		h('label', {class: 'sell-price-label', for: 'sell-price'}, 'Price on HOTARU, R$'),
		price,
		hint,
		error,
		h('p', {class: 'muted sell-note'}, 'The Shop then opens and publishes it, as Publish changes does.'),
		h('div', {class: 'sell-actions'}, submit)
	);
	choose(chosen);
	closeOnBackdrop(sheet, () => sheet.close());
	document.body.append(sheet);
	openDialogSheet(sheet, {onClose: () => sheet.remove()});
	price.focus();
}
