// The panel under Language in the Edit copy sheet (js/copy-sheet.js,
// plans/edit-one-copy.md): when the language picked belongs to another card
// record, it finds that card and shows where the copy goes, offers the
// cards to pick from when it is not certain, and search or a card made by
// hand when there is none. While the copy is in an unpaid HOTARU order its
// language stays: the buyer asked for that card (Eric, 2026-12-24).
//
// Nothing is written here. The sheet reads print() when it saves.

import {searchAsTyped} from './as-typed.js';
import {asPrint, findPrints, keptIn, MOST_PRINTS, printKeyOf, printLanguage, printNumber} from './copy-print.js';
import {errorText, go, h} from './dom.js';
import {isAsian, languageLabel} from './languages.js';
import {isLatin} from './name-search.js';
import {setShopTab} from './shop-owner.js';
import {listingStatus} from './store-publish.js';

// The longest the lookup is waited for.
export const LOOK_MS = 20000;

const online = () => !globalThis.navigator || globalThis.navigator.onLine !== false;

const within = (promise, ms) => Promise.race([promise, new Promise((_resolve, reject) => {
	setTimeout(() => reject(new Error('TCGdex took too long.')), ms);
})]);

// {choices, offline}: the new card's printings, for the finish select.
export async function finishesOf(print, language) {
	if (print.catalog === 'custom') {
		return {choices: (await import('./copy-sheet.js')).rawFinishes(), offline: false};
	}

	try {
		const [{cardRecord}, {finishChoices}] = await Promise.all([import('./wishlist.js'), import('./catalog-views.js')]);
		const found = await cardRecord(print.id, printLanguage(print, language), print.catalog);

		return {choices: finishChoices((found && found.card.variants_detailed) || [], print.id), offline: false};
	}
	catch {
		return {choices: [], offline: true};
	}
}

//   card      {name} of the copy's card now
//   entry     a copy of the row: its card, catalog, and language
//   listed    (ids) => whether any is on HOTARU, as this phone knows
//   notes     () => lines under the card found (sale, photos and notes)
//   onChange  after anything the sheet reads here changed
//   owner     the shop owner's sheet, which asks HOTARU for unpaid orders
//   targets   () => the IDs of the copies being changed
export function printPanel({card, entry, listed, notes, onChange, owner, targets}) {
	const status = h('p', {class: 'copy-print-status', id: 'copy-print-status', role: 'status'});
	const body = h('div', {class: 'copy-print-body'});
	const element = h('div', {class: 'copy-print', hidden: true, id: 'copy-print'}, status, body);
	const catalog = entry.catalog || 'international';
	const now = languageLabel(entry.language);
	// One lookup per language while the sheet is open:
	// {chosen, finishes, looking, prints, status, sure}.
	const states = new Map();
	let language = entry.language;
	let orders = null;
	let reserved;

	const state = () => states.get(language) || null;
	const moves = (code = language) => code !== entry.language && catalog !== 'custom' && !keptIn(catalog, code);

	// The copies an unpaid order holds, asked once, when a language is first
	// picked: a Set, or null when HOTARU did not answer.
	function askOrders() {
		if (!owner) {
			reserved = new Set();

			return Promise.resolve(reserved);
		}

		orders = orders || listingStatus(entry.ids)
			.then((all) => new Set(Object.keys(all).filter((id) => all[id] === 'reserved')))
			.catch(() => null)
			.then((ids) => {
				reserved = ids;
				draw();
				onChange();

				return ids;
			});

		return orders;
	}

	// Why the language cannot change now: 'order', 'unsure', or null.
	function why(ids = targets()) {
		if (reserved === null) {
			return listed(ids) ? 'unsure' : null;
		}

		return reserved && ids.some((id) => reserved.has(id)) ? 'order' : null;
	}

	async function look(code) {
		const mine = {chosen: null, finishes: null, looking: null, prints: [], status: 'looking', sure: false};

		states.set(code, mine);

		if (!online()) {
			mine.status = 'offline';
			draw();

			return;
		}

		mine.looking = within(findPrints({cardId: entry.card_id, catalog, language: code}), LOOK_MS).then(({prints, sure}) => {
			mine.prints = prints;
			mine.sure = sure;
			mine.status = !prints.length ? 'none' : sure ? 'found' : 'pick';

			if (sure && !mine.touched) {
				choose(mine, prints[0], code);
			}

			return sure ? prints[0] : null;
		}, () => {
			mine.status = online() ? 'failed' : 'offline';

			return null;
		}).then((print) => {
			mine.looking = null;
			draw();
			onChange();
			reveal();

			return print;
		});
		draw();
	}

	// In view while the person is still on Language: a card with many copies
	// has it at the foot of the screen.
	function reveal() {
		if (element.isConnected && document.activeElement && document.activeElement.name === 'copy-language') {
			element.scrollIntoView({block: 'nearest'});
		}
	}

	function choose(mine, print, code = language) {
		mine.chosen = print;
		mine.finishes = null;

		if (print) {
			mine.ready = finishesOf(print, code).then((finishes) => {
				if (mine.chosen === print) {
					mine.finishes = finishes;
					onChange();
				}

				return finishes;
			});
		}
	}

	// ------------------------------------------------------------ drawing

	const line = (text) => h('p', {class: 'muted'}, text);
	const small = (id, text, onclick) => h('button', {class: 'link-button copy-print-link', id, onclick, type: 'button'}, text);
	const setText = (print) => [print.setName, printNumber(print)].filter(Boolean).join(' · ');
	// The name the person knows after a Japanese one that lacks it (a search
	// result already reads "Wigglytuff (プクリン)").
	const nameOf = (print) => (card.name && isLatin(card.name) && !isLatin(print.name) && !/[a-z]{3}/i.test(print.name) ? `${print.name} (${card.name})` : print.name);
	const art = (print) => (print.image ? h('img', {alt: '', class: 'copy-print-art', decoding: 'async', src: `${print.image}/low.webp`}) : null);

	function options(mine, prints) {
		return h('div', {'aria-label': `The ${languageLabel(language)} card`, class: 'copy-lines copy-print-options', role: 'radiogroup'}, prints.map((print) => h('label', {class: 'copy-line-option'},
			h('input', {checked: Boolean(mine.chosen) && printKeyOf(mine.chosen) === printKeyOf(print), name: 'copy-print', onchange: () => {
				choose(mine, print);
				drawNotes();
				onChange();
			}, type: 'radio', value: printKeyOf(print)}),
			art(print),
			h('span', null, h('b', null, nameOf(print)), h('small', null, setText(print)))
		)));
	}

	const notesBox = h('div', {class: 'copy-print-notes', id: 'copy-print-notes'});

	function drawNotes() {
		notesBox.replaceChildren(...(state() && state().chosen && !why() ? notes() : []).map(line));
	}

	const elsewhere = (mine) => h('div', {class: 'button-row copy-print-actions'},
		h('button', {id: 'copy-print-search', onclick: () => openSearch(mine), type: 'button'}, 'Search'),
		h('button', {id: 'copy-print-hand', onclick: () => byHand(mine), type: 'button'}, 'Add it by hand'));

	const notThis = (mine, text) => small('copy-print-not', text, () => {
		mine.touched = true;
		mine.status = 'none';
		mine.turned = true;
		choose(mine, null);
		draw();
		onChange();
		const search = document.getElementById('copy-print-search');

		if (search) {
			search.focus();
		}
	});

	const stays = () => `This copy stays ${now} until you pick its card.`;

	function draw() {
		const mine = state();
		const label = languageLabel(language);
		const held = language === entry.language ? null : why();
		const show = (text, ...nodes) => {
			element.hidden = false;
			status.textContent = text;
			body.replaceChildren(...nodes.filter(Boolean));
		};

		element.classList.toggle('is-held', Boolean(held));

		if (held === 'order') {
			show('In an unpaid HOTARU order',
				line(`Someone asked for the ${now} card. Change the language after that order ends.`),
				small('copy-print-order', 'See the order', () => {
					setShopTab('orders');
					go('shop');
				}));
		}
		else if (held === 'unsure') {
			show('Could not check HOTARU', line(`This copy is on sale and may be in an unpaid order, so it stays ${now}. Try again when you are online.`));
		}
		else if (!moves() || !mine) {
			element.hidden = true;
			status.textContent = '';
			body.replaceChildren();
		}
		else if (mine.status === 'looking') {
			show(`Looking for the ${label} print…`, line('You can close now. If one card fits for sure, it is saved when it is found.'));
		}
		else if (mine.status === 'found') {
			const print = mine.chosen;

			show(`Moves to ${nameOf(print)}`,
				h('div', {class: 'copy-print-found'}, art(print), h('div', null,
					h('p', null, setText(print)),
					language === 'ko' && print.catalog === 'ja' ? line('Korean copies are kept on the Japanese card.') : null)),
				notesBox,
				notThis(mine, 'Not this card'));
		}
		else if (mine.status === 'pick') {
			show(mine.prints.length === 1 ? 'Is this your card?' : 'Which one is yours?',
				line('Check the number at the bottom of the card.'),
				options(mine, mine.prints),
				notesBox,
				notThis(mine, mine.prints.length === 1 ? 'Not this card' : 'None of these'));
		}
		else if (mine.status === 'search') {
			show(`Find the ${label} card`, mine.search, notesBox, small('copy-print-hand', 'Add it by hand', () => byHand(mine)));
		}
		else if (mine.status === 'offline') {
			show('No connection', line(`The ${label} print is another card, and it cannot be looked up now. This copy stays ${now}. Everything else still saves.`));
		}
		else if (mine.status === 'failed') {
			show('Could not look it up', line(stays()), small('copy-print-again', 'Try again', () => look(language)), elsewhere(mine));
		}
		else {
			show(mine.turned ? 'Find its card' : `No ${label} print found`, line(stays()), elsewhere(mine));
		}

		drawNotes();
	}

	// ------------------------------------------- search, and a card by hand

	function openSearch(mine) {
		const code = language;
		const input = h('input', {'aria-label': 'Card name or number', autocomplete: 'off', class: 'search', enterkeyhint: 'search', id: 'copy-print-query', placeholder: 'Name or number', type: 'search', value: card.name && isLatin(card.name) ? card.name : ''});
		const said = h('p', {'aria-live': 'polite', class: 'muted', id: 'copy-print-said'});
		const results = h('div', {class: 'copy-print-results'});
		let run = 0;

		async function search() {
			const asked = ++run;

			said.textContent = 'Searching…';

			try {
				const {searchCards} = await import('./wishlist.js');
				const found = (await searchCards(input.value, code, {fallback: isAsian(code)})).results
					.filter((one) => keptIn(one.catalog, code))
					.map((one) => asPrint(one, one.catalog));

				if (asked !== run) {
					return;
				}

				said.textContent = found.length ? 'Check the number at the bottom of the card.' : 'No card found. Try part of the name, or add it by hand.';
				results.replaceChildren(...(found.length ? [options(mine, found.slice(0, MOST_PRINTS * 5))] : []));
			}
			catch (err) {
				if (asked === run) {
					said.textContent = err && err.name === 'SearchHint' ? err.message : `Could not search. ${errorText(err)}`;
				}
			}
		}

		const stop = searchAsTyped(input, search, () => {
			run++;
			said.textContent = '';
			results.replaceChildren();
		});

		// Enter searches; it never saves the sheet around it.
		input.addEventListener('keydown', (event) => {
			if (event.key === 'Enter') {
				event.preventDefault();
				stop();
				search();
			}
		});

		mine.search = h('div', {class: 'copy-print-search'}, input, said, results);
		mine.status = 'search';
		choose(mine, null);
		draw();
		onChange();
		input.focus();

		if (input.value) {
			search();
		}
	}

	async function byHand(mine) {
		const {openCustomCardSheet} = await import('./custom-card-view.js');

		openCustomCardSheet({
			prefill: {language, name: card.name || '', printOf: `${catalog}|${entry.card_id}`},
			replace: (fields) => {
				mine.touched = true;
				mine.status = 'found';
				choose(mine, {catalog: 'custom', fields, id: fields.card_id, image: null, localId: fields.number_local, name: fields.name_local, official: null, setName: fields.set_name_local || 'Made by hand'});
				draw();
				onChange();
			},
		});
	}

	return {
		// Resolves why the language of these copies cannot change, or null.
		async blocked(ids) {
			await askOrders();

			return why(ids);
		},
		element,
		// {choices, offline} of the card picked, once read.
		finishes: () => (state() && state().finishes) || null,
		held: () => (language === entry.language ? null : why()),
		// The lookup still going, as a promise of the one sure card or null.
		looking: () => (state() && state().looking) || null,
		moves,
		pick(code) {
			language = code;

			if (code !== entry.language) {
				askOrders();
			}

			if (moves() && (!state() || state().status === 'offline')) {
				look(code);
			}

			draw();
			onChange();
			reveal();
		},
		print: () => (moves() && state() && state().chosen) || null,
		ready: () => (state() && state().ready) || Promise.resolve(null),
		// The copies being changed changed.
		refresh: draw,
	};
}
