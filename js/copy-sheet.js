// Copies by hand (plans/audit-qa.md Q-01, plans/design-review.md "Card
// Detail"): the sheet that edits one copy's language, finish, condition,
// where it is stored, and notes, or removes it; the Places sheet that
// renames and removes storage places; the sheet that stores many copies in
// one place (My Cards); the sheet that adds copies of a card; and the count
// stepper ("-  N  +") on each row of Your copies and in a binder's pocket
// sheet. Card detail (js/catalog-views.js) and the binder view
// (js/binders-view.js) place them; none is shown in family view, which is
// read only.
//
// A removal is written at once, with Undo on a toast that brings the very
// same copies back (js/collection.js restoreCard), so their photos, binder
// pockets, and Liga prices come back with them.
//
// No picker wheel for the count: buttons plus typing work better with
// Android keyboards and screen readers (Eric, 2026-10-02).

import {listBinders, placements} from './binders.js';
import {addCopies, afterText, undoAdding} from './placeholder-fill.js';
import {additionsLink} from './binder-hand.js';
import {
	cardInfoList,
	cardInfoOf,
	cleanPlace,
	deleteCards,
	listCards,
	listPlaces,
	moveCopies,
	placeFold,
	removePlace,
	renamePlace,
	restoreCard,
	setCardNotes,
	setStorage,
	STORAGE_MAX,
	undoMoveCopies,
	undoStorage,
	updateCard,
	updateCards,
} from './collection.js';
import {infoMove} from './card-info.js';
import {carriedFinish, favoriteOn, moveFields, printKeyOf, printLanguage, printNumber} from './copy-print.js';
import {finishesOf, printPanel} from './copy-print-view.js';
import {customRoute} from './custom-card.js';
import {BASE, errorText, go, h} from './dom.js';
import {flagSrc} from './flags.js';
import {plural} from './format.js';
import {catalogFor, copyLanguageCodes, LANGUAGE_CODES, languageChip, languageLabel} from './languages.js';
import {FINISHES, finishLabel, NO_FINISH} from './monprice.js';
import {notListed, RAW, rawFields, withGeneric} from './generic-finish.js';

export {plainKind} from './generic-finish.js';
import {formatBrl, isStandardSize} from './prices.js';
import {PRICE_FORM_TEXT, parsePrice, priceForInput, setPendingMove} from './moves.js';
import {pricePatches, salePrice as copySalePrice} from './shop.js';
import {DEFAULT_CONDITION, startLanguage} from './copy-defaults.js';
import {CONDITIONS} from './scan/session.js';
import {afterSheetsClosed, closeOnBackdrop, openDialogSheet} from './sheet.js';
import {setAddAndSell, shopOwnerKnown, wantsAddAndSell} from './shop-owner.js';
import {toast} from './shell.js';
import {kitNamesText} from './kits.js';
import {HELD_TEXT, heldByOrder, kitNamesFor, withdrawListings} from './store-publish.js';

// The most copies one Add sheet makes: enough for a box of the same card,
// few enough that a slip of the thumb cannot add thousands (Q-08).
export const MAX_ADD = 20;

// The most a stepper's count can be typed up to.
export const MAX_COUNT = 999;

export const NOTES_MAX = 500;

// How long Undo stays on a toast.
export const UNDO_MS = 8000;

// A language's English name, from js/languages.js.
export const languageName = languageLabel;

// The languages a copy of a card in this catalog can be printed in
// (js/languages.js copyLanguageCodes). International records hold every
// Western print; a Japanese record also holds Korean copies of sets Korea
// prints under the Japanese codes (DESIGN.md section 5); a hand-made card
// can be in any language. current is kept when it is something else, so
// opening the sheet never changes a copy by itself.
export function copyLanguages(catalog, current = null) {
	const known = copyLanguageCodes(catalog);
	const codes = known.length ? known : [catalog];

	if (current && !codes.includes(current)) {
		codes.push(current);
	}

	return codes.map((code) => ({code, label: languageName(code)}));
}

// ---------------------------------------------------------- alike copies

// Copies are alike when they are the same card in the same catalog, in the
// same language, finish, and condition, stored in the same place. A row of
// Your copies holds alike copies, and the stepper counts them, so copies in
// two boxes are two rows, each with its own count and its own Stored in.
export const alikeKey = (entry) => JSON.stringify([
	entry.catalog || 'international',
	entry.card_id,
	entry.language || null,
	entry.variant_id || null,
	// An unmatched monprice finish tells copies apart only without a variant.
	entry.variant_id ? null : entry.finish_raw || null,
	entry.condition || null,
	entry.storage ? placeFold(entry.storage) : null,
]);

// What a copy added by + carries over from one alike: the card, language,
// finish, condition, where it is stored, and the source's names; never
// notes, photos, prices, or a binder pocket.
export function alikeFields(entry) {
	const fields = {
		card_id: entry.card_id,
		catalog: entry.catalog || 'international',
		language: entry.language,
		language_source: 'manual',
		variant_id: entry.variant_id || null,
	};

	// A hand-made card's own facts ride on every copy (js/custom-card.js).
	for (const key of ['condition', 'storage', 'fallback', 'name_local', 'set_name_local', 'number_local', 'set_code', 'dex_number', 'print_of']) {
		if (entry[key]) {
			fields[key] = entry[key];
		}
	}

	if (!entry.variant_id && entry.finish_raw) {
		fields.finish_raw = entry.finish_raw;
	}

	return fields;
}

// How many photos a copy shows: photos belong to the card in the copy's
// language (js/card-info.js), so they are read from that record, with any
// an older phone left on the copy that have not moved to it yet. record:
// the card's record, the person's own (collection.js cardInfoOf) when left
// out.
export function photoCount(entry, record = cardInfoOf(entry)) {
	const ids = new Set();
	const lists = [record && !record.deleted_at ? record.photos : null, entry && entry.photos];

	for (const photo of lists.flatMap((list) => (Array.isArray(list) ? list : []))) {
		if (photo && photo.id && !photo.deleted_at) {
			ids.add(photo.id);
		}
	}

	return ids.size;
}

// A copy that still holds a live photo itself: one an older phone took,
// waiting to upload before it moves to the card (js/card-info.js).
const holdsPhoto = (entry) => Boolean(entry) && Array.isArray(entry.photos) && entry.photos.some((photo) => photo && !photo.deleted_at);

// Where every placed copy is: Map entry id -> {binder_id, binder_name, page,
// position}.
// binders: a family member's list; your own when left out.
export async function copyPlaces(binders = null) {
	const placed = placements(binders || await listBinders());

	return new Map([...placed].map(([id, {binder, slot}]) => [id, {binder_id: binder.id, binder_name: binder.name, page: slot.page, position: slot.position}]));
}

export const placeText = (where) => `${where.binder_name}, page ${where.page}, pocket ${where.position}`;

const newestFirst = (a, b) => String(b.created_at || '').localeCompare(String(a.created_at || ''));

// Which copies go when a count drops by n. First the copies in no binder
// pocket and holding no photo, newest first; the rest only when those run
// out. When the rest must be chosen among (more of them than are still to
// go), ask is {count, from} and the person picks; otherwise every one goes
// and ask is null. keep is a copy that never goes (the one in the pocket a
// binder's sheet is for).
//
// The card's photos are on its record (js/card-info.js), which every copy's
// removal keeps, so they never decide which copy goes; askWhich only names
// them (photoCount). A copy still holding a photo of its own (an older
// phone's, waiting to upload) goes last, since that phone never uploads a
// deleted copy's photo.
export function removalPlan(entries, n, {keep = null, places = new Map()} = {}) {
	const pool = entries.filter((entry) => entry.id !== keep);
	const free = pool.filter((entry) => !places.has(entry.id) && !holdsPhoto(entry)).sort(newestFirst);

	if (n <= free.length) {
		return {ask: null, chosen: free.slice(0, n)};
	}

	const rest = pool.filter((entry) => !free.includes(entry)).sort(newestFirst);
	const more = Math.min(n - free.length, rest.length);

	if (more >= rest.length) {
		return {ask: null, chosen: [...free, ...rest]};
	}

	return {ask: {count: more, from: rest}, chosen: free};
}

// The lines of Which copy, for a row of alike copies (plans/edit-one-copy.md):
// [{value, label, note, entries, fixed}]. Each copy in a binder pocket by its
// pocket, in the row's order (the order its title names them); then the
// copies in none, newest first, told apart by the day they were added, those
// of one day as one line, since nothing else tells them apart; then all of
// them. The first is the one the sheet opens with: the pocket the row names
// (QA, 2026-11-20), else the newest. fixed: the line is one copy.
export const ALL = 'all';

const dayOf = (entry) => {
	const at = new Date(entry.created_at || NaN);

	return Number.isNaN(at.getTime()) ? null : at;
};

export function addedText(entry, now = new Date()) {
	const at = dayOf(entry);

	if (!at) {
		return null;
	}

	const year = at.getFullYear() === now.getFullYear() ? {} : {year: 'numeric'};

	return `Added ${at.toLocaleDateString('en-GB', {day: 'numeric', month: 'short', ...year})}`;
}

export function whichCopies(entries, places = new Map(), now = new Date()) {
	const placed = entries.filter((entry) => places.has(entry.id));
	const days = new Map();

	for (const entry of entries.filter((item) => !places.has(item.id)).sort(newestFirst)) {
		const at = dayOf(entry);
		const key = at ? at.toDateString() : '';

		days.set(key, [...(days.get(key) || []), entry]);
	}

	const loose = [...days.values()];

	return [
		...placed.map((entry) => ({entries: [entry], fixed: true, label: placeText(places.get(entry.id)), note: addedText(entry, now), value: entry.id})),
		...loose.map((list, i) => ({
			entries: list,
			fixed: list.length === 1,
			label: list.length === 1 ? 'Not in a binder' : `One of ${list.length} not in a binder`,
			note: [addedText(list[0], now), i === 0 && loose.length > 1 ? 'the newest' : null].filter(Boolean).join(', ') || null,
			value: list[0].id,
		})),
		{entries, fixed: false, label: `All ${entries.length} copies`, note: null, value: ALL},
	];
}

// The binder pockets some copies leave, as one sentence: "It leaves
// Binder A, page 3." places holds only the placed ones. Null for none.
export function leavesText(places) {
	const named = [...new Set(places.filter(Boolean).map((where) => `${where.binder_name}, page ${where.page}`))];

	if (!named.length) {
		return null;
	}

	const list = named.length === 1 ? named[0] : `${named.slice(0, -1).join('; ')} and ${named[named.length - 1]}`;

	return `${places.length === 1 ? 'It leaves' : 'They leave'} ${list}.`;
}

// Removes copies now, with Undo on a toast that restores them.
export async function removeWithUndo(entries, places = new Map()) {
	const ids = entries.map((entry) => entry.id);

	await deleteCards(ids);

	const what = ids.length === 1 ? `${languageName(entries[0].language)} copy removed.` : `${ids.length} copies removed.`;
	const leaves = leavesText(entries.map((entry) => places.get(entry.id)).filter(Boolean));

	toast(leaves ? `${what} ${leaves}` : what, {
		action: () => restoreCard(ids).catch((err) => toast(`Could not bring the copies back. ${errorText(err)}`)),
		actionLabel: 'Undo',
		timeout: UNDO_MS,
	});
}

// Adds n copies alike to entry, in one save, through
// js/placeholder-fill.js addCopies: the placeholders waiting for them are
// filled and the wishes they fit move to Got it. Resolves {added, placed,
// got, error}.
export async function addAlike(entry, n) {
	const fields = alikeFields(entry);

	return addCopies(Array.from({length: n}, () => ({...fields})));
}

// The toast after copies were added: `text`, then what went into binders
// and the wishlist, with Undo that takes all of it back. Which automatic
// binders they fall into ends it as a link to the list (Eric, 2026-12-05).
export function toastAdded(text, result) {
	const more = afterText(result, {binders: false});
	const link = additionsLink((result && result.binders) || [], {id: 'toast-binder-additions'});

	toast([more ? `${text} ${more}` : text, link ? ' ' : null, link], {
		action: async () => {
			await undoAdding(result);
			await deleteCards(result.added.map((entry) => entry.id)).catch(() => {});
		},
		actionLabel: 'Undo',
		timeout: UNDO_MS,
	});
}

// The alike copies of entry on this phone now, and where the placed ones are.
async function alikeNow(entry) {
	const key = alikeKey(entry);
	const [cards, places] = await Promise.all([listCards(), copyPlaces().catch(() => new Map())]);

	return {entries: cards.filter((card) => alikeKey(card) === key), places};
}

// ------------------------------------------------------------ the sheets

function dialog(id, title) {
	let sheet = document.getElementById(id);

	if (!sheet) {
		sheet = h('dialog', {'aria-labelledby': `${id}-title`, class: `sheet ${id}`, id});
		closeOnBackdrop(sheet, () => sheet.close(), {dirty: true});
		document.body.append(sheet);
	}

	sheet.setAttribute('aria-label', title);

	return sheet;
}

// Shows a sheet: Back and Escape close it, and focus returns where it was
// (js/sheet.js).
function show(sheet, onClose = null) {
	if (!sheet.open) {
		openDialogSheet(sheet, {onClose});
	}

	return sheet;
}

const sheetElement = () => dialog('copy-sheet', 'Copy');

// Closes the copy sheets if they are open, for card detail's cleanup.
export function closeCopySheet() {
	for (const id of ['places-sheet', 'copy-pick-sheet', 'copy-sheet', 'store-sheet']) {
		const sheet = document.getElementById(id);

		if (sheet && sheet.open) {
			sheet.close();
		}
	}
}

// Asks which copies go when every copy left is in a pocket or has photos.
// Resolves with the chosen entries, or null when the sheet is closed.
export function askWhich({count, from, places = new Map(), title = null}) {
	const sheet = dialog('copy-pick-sheet', 'Which copy');
	let chosen = null;

	return new Promise((resolve) => {
		const close = () => sheet.close();
		const remove = h('button', {class: 'danger', disabled: true, id: 'copy-pick-remove', type: 'button'}, count === 1 ? 'Remove this copy' : `Remove these ${count}`);
		const boxes = from.map((entry) => h('input', {'data-entry': entry.id, name: 'copy-pick', type: count === 1 ? 'radio' : 'checkbox', value: entry.id}));
		const options = from.map((entry, i) => {
			const where = places.get(entry.id);
			const count = photoCount(entry);
			const photos = count ? `${count} ${count === 1 ? 'photo' : 'photos'}` : null;

			return h('label', {class: 'copy-pick-option'}, boxes[i], h('span', null, [where ? placeText(where) : 'Not in a binder', photos].filter(Boolean).join(' · ')));
		});

		for (const box of boxes) {
			box.addEventListener('change', () => {
				remove.disabled = boxes.filter((item) => item.checked).length !== count;
			});
		}

		remove.addEventListener('click', () => {
			const ids = new Set(boxes.filter((item) => item.checked).map((item) => item.value));

			chosen = from.filter((entry) => ids.has(entry.id));
			close();
		});

		sheet.replaceChildren(
			h('div', {class: 'sheet-head'},
				h('h2', {id: 'copy-pick-sheet-title'}, title || (count === 1 ? 'Which copy goes?' : `Which ${count} copies go?`)),
				h('button', {class: 'small', id: 'copy-pick-close', onclick: close, type: 'button'}, 'Cancel')
			),
			h('p', {class: 'muted copy-sub'}, 'Every copy left like this is in a binder pocket or has photos.'),
			h('div', {class: 'copy-pick-list'}, options),
			h('div', {class: 'copy-danger'}, remove)
		);
		show(sheet, () => resolve(chosen));
	});
}

const field = (label, id, control) => h('div', {class: 'copy-field'},
	h('label', {for: id}, label),
	control.tagName === 'SELECT' ? h('span', {class: 'select-wrap'}, control) : control
);

function select(id, options, value) {
	const control = h('select', {id, name: id},
		options.map((option) => h('option', {value: option.value}, option.label))
	);

	control.value = value;

	return control;
}

const NOT_SET = '';

// A choice in view, one tap each: Condition and Language in the edit sheet,
// the two changed most (Eric, 2026-12-24). options: [{value, text, label}],
// label the full word where text is short. The heading says the one picked in
// full. value() is null when none is.
function tapChoice({className, id, onPick, options, title, unset, value}) {
	const said = h('span', {class: 'copy-choice-said', id: `${id}-said`});
	const inputs = options.map((option) => h('input', {'aria-label': option.label, checked: option.value === value, name: id, type: 'radio', value: option.value}));
	const picked = () => inputs.findIndex((input) => input.checked);
	const say = () => {
		said.textContent = picked() < 0 ? unset : options[picked()].label;
	};
	const element = h('div', {class: 'copy-field'},
		h('p', {class: 'copy-choice-title', id: `${id}-title`}, `${title}: `, said),
		h('div', {'aria-labelledby': `${id}-title`, class: className, id, role: 'radiogroup'}, options.map((option, i) => h('label', null, inputs[i], h('span', null, option.text))))
	);

	element.addEventListener('change', () => {
		say();
		onPick();
	});
	say();

	return {element, value: () => (picked() < 0 ? null : options[picked()].value)};
}

const CONDITION_SHORT = {'Damaged': 'DMG', 'Heavily Played': 'HP', 'Lightly Played': 'LP', 'Moderately Played': 'MP', 'Near Mint': 'NM'};

const languageText = (code) => [flagSrc(code) ? h('img', {alt: '', class: 'copy-flag', src: flagSrc(code)}) : null, languageChip(code)];

// More lines than this in Which copy wait behind Show all.
const MOST_LINES = 5;

const conditionOptions = () => [{label: 'Not set', value: NOT_SET}, ...CONDITIONS.map((condition) => ({label: condition, value: condition}))];

// The finish select's options.
//   finishes  [{value: variantId, label, variant}] from the card's
//             variants_detailed (js/catalog-views.js finishChoices), or
//             monprice's words for a hand-made card (rawFinishes)
//   current   the select's value for the copy (finishValue): a variant ID
//             the list does not know (the catalog is not answering, or
//             TCGdex renamed it) or a word not offered is kept as it is
//   catalog   'custom' for a hand-made card, whose list already holds
//             every word
//   offline   true when the card page drew what the phone saved because
//             TCGdex failed (its unreachable notice). It counts only when
//             the list is empty: a saved list of printings still says what
//             TCGdex lists, and an empty list is not proof of a failure,
//             since a Japanese card with no variants online looks the same.
//             A current variant ID the list lacks says offline whenever
//             the card page does, as its row does (finishName)
export function finishOptions(finishes, current = null, catalog = null, offline = false) {
	const options = [{label: NO_FINISH, value: NOT_SET}, ...finishes.map(({label, value}) => ({label, value}))];
	const unknown = Boolean(offline) && !finishes.length;

	if (catalog !== 'custom') {
		for (const {label, value} of withGeneric(finishes, unknown).slice(finishes.length)) {
			options.push({label, value});
		}
	}

	if (current && !options.some((option) => option.value === current)) {
		options.push({label: current.startsWith(RAW) ? notListed(current.slice(RAW.length), unknown) : offline ? 'Current finish (catalog offline)' : 'Current finish (not in the catalog list)', value: current});
	}

	return options;
}

// A hand-made card has no catalog printings: its finish is one of
// monprice's words, kept in finish_raw like an unmatched import's.
export const rawFinishes = () => Object.entries(FINISHES).map(([value, label]) => ({label, value}));

// The finish select's value for a copy: its variant ID, else its monprice
// word (an unmatched import, or a finish picked that the catalog does not
// list). A hand-made card's select holds the bare words.
export function finishValue(entry, catalog) {
	if (catalog === 'custom') {
		return entry.finish_raw || NOT_SET;
	}

	return entry.variant_id || (entry.finish_raw ? RAW + entry.finish_raw : NOT_SET);
}

// The fields a finish picked in the select sets. A catalog printing is its
// variant ID with no word, and a finish the catalog does not list is the
// word with no variant ID, as an unmatched monprice import stores it, so
// prices, tiles, the scanner tray, and the CSV treat both alike.
export function finishFields(value, catalog) {
	if (catalog === 'custom') {
		return {finish_raw: value || null};
	}

	return rawFields(value);
}

function head(title, close) {
	return h('div', {class: 'sheet-head'},
		h('h2', {id: 'copy-sheet-title'}, title),
		h('button', {class: 'small', id: 'copy-sheet-close', onclick: close, type: 'button'}, 'Close')
	);
}

// The edit sheet for one row of Your copies.
//
//   card        {name, number} for the line under the title
//   entries     the row's copies, all alike (one or more)
//   catalog     the record's catalog
//   finishes    [{value, label}] for the finish select
//   places      Map entry id -> binder place, for the placed copies
//   offline     the card page is showing what the phone saved because
//               TCGdex failed (finishOptions)
// forSale, given to the shop owner only (js/catalog-views.js), maps each
// copy's id to {listed, price} as the Shop works it out (js/shop.js
// listingByCopy): with it, the sheet shows For sale on HOTARU. priceCopies,
// with it, maps each copy's id to every live copy of its finish (js/shop.js
// shopKey), whose one Shop price the sheet shows and saves as the Shop does.
export function openEditSheet({card, catalog, entries, finishes, forSale = null, offline = false, places = new Map(), priceCopies = null}) {
	const sheet = sheetElement();
	const first = entries[0];
	const many = entries.length > 1;
	const close = () => sheet.close();
	const error = h('p', {'aria-live': 'polite', class: 'form-error', id: 'copy-error'});

	const known = LANGUAGE_CODES.includes(first.language);
	const language = tapChoice({
		className: 'copy-languages',
		id: 'copy-language',
		onPick: () => panel.pick(language.value()),
		options: [...LANGUAGE_CODES, ...(known || !first.language ? [] : [first.language])].map((code) => ({label: languageName(code), text: languageText(code), value: code})),
		title: 'Language',
		unset: languageName(first.language),
		value: first.language,
	});
	// The finish the copies have now, so a sheet only opened and closed
	// never rewrites it (a copy may carry a stale word beside its variant).
	const startFinish = finishValue(first, catalog);
	const finish = select('copy-finish', finishOptions(finishes, startFinish, catalog, offline), startFinish);
	// A condition the list does not know, or none, shows as it is and is
	// kept until one is tapped.
	const condition = tapChoice({
		className: 'segmented copy-conditions',
		id: 'copy-condition',
		onPick: () => {},
		options: CONDITIONS.map((name) => ({label: name, text: CONDITION_SHORT[name] || name, value: name})),
		title: 'Condition',
		unset: first.condition || 'Not set',
		value: first.condition,
	});
	// Notes belong to the card in the copy's language, shared by every copy
	// of it (js/card-info.js). Notes joined from several copies may run
	// past NOTES_MAX; they are never cut unless edited. The box shows the
	// notes of noteSource; a language picked before the notes are edited
	// shows that language's, and edited notes save to the language they
	// came from, so another language's notes are never overwritten.
	const notesOf = (language) => ({card_id: first.card_id, catalog: first.catalog, language});
	let noteSource = notesOf(first.language);
	let cardNotes = (cardInfoOf(noteSource) || {}).notes || '';
	let notesMax = Math.max(NOTES_MAX, cardNotes.length);
	const notes = h('textarea', {class: 'copy-notes', id: 'copy-notes', maxlength: notesMax, name: 'copy-notes', rows: 2}, cardNotes);

	let allCards = entries;

	listCards().then((cards) => {
		allCards = cards;
		changed();
	}).catch(() => {});

	// Where the copies being changed are after this sheet: the card and
	// language picked, or where they are now while that cannot be.
	function destination() {
		const wanted = language.value();
		const print = panel.print();

		if (wanted === first.language || panel.held() || (panel.moves(wanted) && !print)) {
			return notesOf(first.language);
		}

		return print ? {card_id: print.id, catalog: print.catalog, language: wanted} : notesOf(wanted);
	}

	const infoGoes = () => infoMove(allCards, cardInfoList(), targets().map((entry) => entry.id), destination());

	// The box shows the notes the copy will have: its own when they go with
	// it (infoMove), else the other card's or language's.
	function drawNotes() {
		if (notes.value !== cardNotes) {
			return;
		}

		noteSource = infoGoes() === 'goes' ? notesOf(first.language) : destination();
		cardNotes = (cardInfoOf(noteSource) || {}).notes || '';
		notesMax = Math.max(NOTES_MAX, cardNotes.length);
		notes.maxLength = notesMax;
		notes.value = cardNotes;
	}

	// The finish list is the new card's once one is picked, on the finish
	// like the copy's own (js/copy-print.js carriedFinish).
	let finishFor = null;
	let finishLost = false;
	let ownFinish = startFinish;

	function drawFinish() {
		const print = panel.held() ? null : panel.print();
		const read = print && panel.finishes();
		const key = read ? printKeyOf(print) : null;

		if (key === finishFor) {
			return;
		}

		if (!finishFor) {
			ownFinish = finish.value;
		}

		finishFor = key;

		const carried = read ? carriedFinish(ownFinish, finishes, read.choices, print.catalog) : {lost: false, value: ownFinish};
		const options = read ? finishOptions(read.choices, carried.value, print.catalog, read.offline) : finishOptions(finishes, startFinish, catalog, offline);

		finishLost = carried.lost;
		finish.replaceChildren(...options.map((option) => h('option', {value: option.value}, option.label)));
		finish.value = carried.value;
	}

	// What the panel says under the card found.
	function moveNotes() {
		const wanted = languageName(language.value());
		const on = saleStates ? targets().map((entry) => forSale.get(entry.id)).filter((sale) => sale && sale.listed && sale.price !== null) : [];
		const goes = infoGoes();

		return [
			on.length ? `On HOTARU at ${formatBrl(on[0].price)}. It comes off when you close this: the price was for the ${languageName(first.language)} card.` : null,
			finishLost ? 'That card does not list this finish, so none is set.' : null,
			goes === 'goes' ? 'Its photos and notes go with it.' : null,
			goes === 'stays' ? `Its photos and notes stay with your other ${languageName(first.language)} copies.` : null,
			goes === 'kept' ? `The ${wanted} card has its own photos or notes, so these stay on the ${languageName(first.language)} one.` : null,
		].filter(Boolean);
	}

	const panel = printPanel({
		card,
		entry: {card_id: first.card_id, catalog, ids: entries.map((entry) => entry.id), language: first.language},
		listed: (ids) => Boolean(forSale) && ids.some((id) => (forSale.get(id) || {}).listed),
		notes: moveNotes,
		onChange: () => changed(),
		owner: shopOwnerKnown() === true,
		targets: () => targets().map((entry) => entry.id),
	});

	function changed() {
		drawFinish();
		drawNotes();

		if (saleField) {
			saleField.hidden = Boolean(panel.print()) && !panel.held();
		}
	}

	// Alike copies are stored in one place (alikeKey).
	const storage = placePicker({id: 'copy-storage', value: first.storage});

	// For sale on HOTARU (plans/hotaru-for-sale-plan.md; Eric, 2026-11-24:
	// the mark is the listing). Ticked when the copies are offered now, by
	// the spare rule or a mark. Changing it marks them (true) or keeps them
	// (false); left alone, nothing is written and the spare rule goes on.
	const saleStates = forSale ? entries.map((entry) => forSale.get(entry.id) || {listed: false, price: null}) : null;
	const saleStart = Boolean(saleStates && saleStates.every((state) => state.listed));
	// The finish's Shop price (js/shop.js groupPrice: any copy's, as all
	// hold it), shown and edited here; one finish keeps one price.
	const finishCopies = saleStates && priceCopies ? priceCopies.get(first.id) || entries : null;
	const startPrice = saleStates
		? (saleStates.find((state) => state.price !== null) || {price: (finishCopies || []).map(copySalePrice).find((value) => value !== null) ?? null}).price
		: null;
	const priceInput = finishCopies
		? h('input', {'aria-describedby': 'copy-for-sale-hint', autocomplete: 'off', class: 'copy-sale-price', id: 'copy-sale-price', inputmode: 'decimal', placeholder: 'No price', type: 'text', value: priceForInput(startPrice)})
		: null;
	const typedPrice = () => (priceInput ? parsePrice(priceInput.value) : {error: null, value: startPrice});
	const priceNow = () => {
		const typed = typedPrice();

		return typed.error ? startPrice : typed.value;
	};
	const pricePatchList = () => (finishCopies && priceNow() !== startPrice ? pricePatches([{copies: finishCopies}], priceNow()) : []);
	const saleBox = saleStates ? h('input', {'aria-describedby': 'copy-for-sale-hint', checked: saleStart, class: 'copy-for-sale-box', id: 'copy-for-sale', type: 'checkbox'}) : null;
	const saleHint = saleStates ? h('p', {class: 'muted copy-for-sale-hint', id: 'copy-for-sale-hint'}) : null;
	const saleChange = () => (saleBox && saleBox.checked !== saleStart ? {for_sale: saleBox.checked} : {});
	// The kits on HOTARU that hold these copies (v114), read once as the
	// sheet opens, so the hint says what For sale does to them.
	let kitNames = [];

	function drawSaleHint() {
		if (!saleBox) {
			return;
		}

		const place = entries.map((entry) => places.get(entry.id)).find(Boolean);
		const lines = saleBox.checked
			? [
				typedPrice().error ? PRICE_FORM_TEXT : priceNow() === null ? 'Not on HOTARU until this finish has a price in the Shop.' : `On HOTARU at ${formatBrl(priceNow())}.`,
				place ? `It leaves ${placeText(place)} when it sells.` : null,
				first.is_favorite === true ? 'A favorite: For sale lists it anyway.' : null,
				kitNames.length ? `In ${kitNamesText(kitNames)}: it sells alone or in the kit.` : null,
			]
			: [saleStart ? `Kept: it comes off HOTARU when you close this${kitNames.length ? `, and ${kitNamesText(kitNames)} with it` : ''}.` : 'Not for sale.'];

		saleHint.textContent = lines.filter(Boolean).join(' ');
	}

	if (saleBox) {
		saleBox.addEventListener('change', drawSaleHint);

		if (priceInput) {
			priceInput.addEventListener('input', drawSaleHint);
		}

		drawSaleHint();

		if (saleStart) {
			kitNamesFor(entries.map((entry) => entry.id)).then((names) => {
				kitNames = names;

				if (names.length) {
					drawSaleHint();
				}
			});
		}
	}

	const saleField = saleBox
		? h('div', {class: 'copy-field copy-for-sale'},
			h('label', {class: 'copy-for-sale-label', for: 'copy-for-sale'}, saleBox, ' For sale on HOTARU'),
			priceInput ? h('label', {class: 'copy-sale-price-label', for: 'copy-sale-price'}, 'Shop price for this finish, R$') : null,
			priceInput,
			saleHint)
		: null;

	// A row of alike copies changes one of them, or all of them: which one
	// comes first, since a copy changed then has its own row (whichCopies).
	const choices = many ? whichCopies(entries, places) : [{entries, fixed: true, value: first.id}];
	let which = choices[0];
	const lines = many ? choices.map((choice, i) => h('label', {class: 'copy-line-option', hidden: i >= MOST_LINES && choice.value !== ALL && choices.length > MOST_LINES + 1},
		h('input', {checked: i === 0, name: 'copy-which', onchange: () => {
			which = choice;
			drawRemove();
			panel.refresh();
			changed();
		}, type: 'radio', value: choice.value}),
		h('span', null, h('b', null, choice.label), choice.note ? h('small', null, choice.note) : null)
	)) : [];
	const waiting = lines.filter((line) => line.hidden);
	const showAll = waiting.length ? h('button', {class: 'link-button', id: 'copy-which-more', onclick: () => {
		for (const line of waiting) {
			line.hidden = false;
		}

		showAll.remove();
		waiting[0].querySelector('input').focus();
	}, type: 'button'}, `Show all ${entries.length}`) : null;
	const whichField = many
		? h('div', {class: 'copy-field'},
			h('p', {class: 'copy-choice-title', id: 'copy-which-title'}, 'Which copy'),
			h('div', {'aria-labelledby': 'copy-which-title', class: 'copy-lines', id: 'copy-which', role: 'radiogroup'}, lines),
			showAll)
		: null;
	const targets = () => {
		if (which.fixed || which.value === ALL) {
			return which.entries;
		}

		const plan = removalPlan(which.entries, 1, {places});

		return plan.chosen.length ? plan.chosen : [[...which.entries].sort(newestFirst)[0]];
	};

	const remove = h('button', {class: 'danger', id: 'copy-remove', type: 'button'});
	const leaves = h('p', {class: 'muted copy-leaves', id: 'copy-leaves'});

	function drawRemove() {
		const chosen = targets();
		const text = leavesText(chosen.map((entry) => places.get(entry.id)).filter(Boolean));

		remove.textContent = chosen.length === 1 ? 'Remove copy' : `Remove ${chosen.length} copies`;
		leaves.textContent = text ? `${text.replace(/\.$/, '')} when removed.` : '';
		leaves.hidden = !text;
	}

	drawRemove();

	remove.addEventListener('click', async () => {
		let chosen = targets();

		// Removing is not an edit: the sheet closes without saving.
		settled = true;

		// One of several added on one day, every one with photos of its own:
		// ask which.
		if (!which.fixed && which.value !== ALL) {
			const plan = removalPlan(which.entries, 1, {places});

			if (plan.ask) {
				close();

				const picked = await askWhich({...plan.ask, places});

				if (!picked) {
					return;
				}

				chosen = picked;
			}
		}

		close();

		try {
			await removeWithUndo(chosen, places);
		}
		catch (err) {
			toast(`Not removed. ${errorText(err)}`);
		}
	});

	// Trade or sale (js/moves-view.js): the copies this sheet would change,
	// taken to Log a trade or sale, where the rest is chosen. It was "Sell
	// or trade", the same action under a second name (design polish,
	// 2026-11-06: one term per concept).
	const move = h('button', {id: 'copy-move', type: 'button'}, 'Trade or sale');

	// The route change closes the sheet (js/sheet.js), its history entry
	// becoming the new screen's.
	move.addEventListener('click', () => {
		setPendingMove({out: targets().map((entry) => entry.id)});
		go('trades/new');
	});

	const form = h('form', {class: 'copy-form', id: 'copy-form'},
		whichField,
		condition.element,
		h('div', {class: 'copy-language-field'}, language.element, panel.element),
		field('Finish', 'copy-finish', finish),
		field('Stored in', 'copy-storage', storage.element),
		saleField,
		field('Notes', 'copy-notes', notes),
		error,
		h('button', {class: 'primary', id: 'copy-save', type: 'submit'}, 'Save')
	);

	// Closing saves (Eric, 2026-11-17: copies changed to reverse holo after
	// a scan were lost when he closed this sheet without Save, and the
	// scanner's own sheet keeps a finish as soon as it is tapped). Close,
	// Back, Escape, a tap outside, and leaving the card all save what
	// changed, as Save does; only Remove closes without saving. The toast
	// offers Undo, which puts the fields back as they were.
	let settled = false;
	let open = true;

	// What the fields would change on these copies, read as they are now;
	// null when nothing would. to: the language they get. move: {favorite,
	// finish, print} when that is on another card.
	function pending(chosen, to, move = null) {
		const home = move ? move.print.catalog : catalog;
		const patches = chosen.map((entry) => ({id: entry.id, patch: {
			...changes(entry, home, {
				condition: condition.value() || entry.condition || null,
				language: to,
				storage: storage.value(),
				...(move ? finishFields(move.finish, home) : finish.value === startFinish ? {} : finishFields(finish.value, catalog)),
			}),
			...(move ? moveFields(entry, {favorite: move.favorite, fields: move.print.fields, print: move.print}) : saleChange()),
		}})).filter((item) => Object.keys(item.patch).length);

		// The price goes on every copy of the finish, exactly as the Shop's
		// price field saves it (js/shop.js pricePatches). It is not the
		// price of the card a copy moves to.
		for (const {id, patch} of move ? [] : pricePatchList()) {
			const same = patches.find((item) => item.id === id);

			if (same) {
				Object.assign(same.patch, patch);
			}
			else {
				patches.push({id, patch});
			}
		}

		const typed = notes.value.trim().slice(0, notesMax);
		const notesBefore = (cardInfoOf(noteSource) || {}).notes || '';
		const noteChanged = notes.value !== cardNotes && typed !== notesBefore;

		if (!patches.length && !noteChanged) {
			return null;
		}

		// Undo's patches, taken before the write: saving changes the
		// entries in place.
		const back = patches.map(({id, patch}) => {
			const entry = chosen.find((item) => item.id === id) || (finishCopies || []).find((item) => item.id === id);

			return {id, patch: Object.fromEntries(Object.keys(patch).map((key) => [key, key === 'fallback' || key === 'is_favorite' ? Boolean(entry[key]) : entry[key] ?? null]))};
		});

		return {back, chosen, listed: move ? chosen.filter((entry) => forSale && (forSale.get(entry.id) || {}).listed).map((entry) => entry.id) : [], move, noteChanged, notesBefore, noteSource, patches, relocates: Boolean(move) || to !== first.language, to, typed};
	}

	async function write(change) {
		const {chosen, noteChanged, noteSource: source, patches, relocates, typed} = change;

		if (noteChanged) {
			await setCardNotes(source, typed);
			// Written once: a card found after the sheet closed is a second
			// change.
			cardNotes = typed;
			notes.value = typed;
		}

		if (relocates && patches.length) {
			// The copies first: they say which card's photos and notes go.
			const ids = new Set(chosen.map((entry) => entry.id));

			change.info = await moveCopies([...patches].sort((a, b) => ids.has(b.id) - ids.has(a.id)), [...ids]);
		}
		else if (patches.length === 1) {
			await updateCard(patches[0].id, patches[0].patch);
		}
		else if (patches.length) {
			await updateCards(patches);
		}
	}

	// Each changed field back to what the copy had when the sheet opened.
	async function unwrite({back, info, listed, noteChanged, notesBefore, noteSource: source}) {
		if (info) {
			await undoMoveCopies(info, back);
		}
		else if (back.length) {
			await updateCards(back);
		}

		if (noteChanged) {
			await setCardNotes(source, notesBefore);
		}

		if (listed.length) {
			toast('Put back. Publish changes in the Shop to list it again.');
		}
	}

	const stillText = (why = null) => (why === 'order'
		? `Still ${languageName(first.language)}: it is in an unpaid HOTARU order.`
		: why === 'unsure'
			? `Still ${languageName(first.language)}: HOTARU could not be checked for an unpaid order.`
			: `Still ${languageName(first.language)}: no ${languageName(language.value())} card was picked.`);

	const moveOf = async (print) => {
		const read = panel.finishes() || await finishesOf(print, language.value());

		return {
			favorite: favoriteOn(await listCards(), print),
			finish: finishFor === printKeyOf(print) ? finish.value : carriedFinish(finish.value, finishes, read.choices, print.catalog).value,
			print,
		};
	};

	// Saves what the sheet says: {change, later, still}. still: why the
	// language did not change. later: the lookup still going, whose card, if
	// it is sure, moves the copies once found.
	async function commit() {
		const chosen = targets();
		const wanted = language.value() || first.language;
		let to = first.language;
		let move = null;
		let later = null;
		let still = null;

		if (wanted !== first.language) {
			const why = await panel.blocked(chosen.map((entry) => entry.id));

			if (why) {
				still = stillText(why);
			}
			else if (!panel.moves(wanted)) {
				to = wanted;
			}
			else if (panel.print()) {
				to = wanted;
				move = await moveOf(panel.print());
			}
			else {
				later = panel.looking();
				still = later ? null : stillText();
			}
		}

		const change = pending(chosen, to, move);

		if (change) {
			await write(change);
		}

		return {change, later: later && {chosen, found: later, wanted}, still};
	}

	// A card found for sure after the sheet closed, unless the copies changed
	// meanwhile.
	async function afterLook({chosen, found, wanted}) {
		const print = await found;
		const ids = new Set(chosen.map((entry) => entry.id));
		const now = (await listCards()).filter((entry) => ids.has(entry.id));

		if (now.length !== ids.size || now.some((entry) => entry.card_id !== first.card_id || entry.language !== first.language)) {
			return;
		}

		if (!print) {
			toast(stillText());

			return;
		}

		const change = pending(now, wanted, await moveOf(print));

		await write(change);
		await saved(change);
	}

	// Taken off sale: off HOTARU at once, as the star does, so no order can
	// come for a copy that is kept (supabase/store-withdraw.sql). Put on
	// sale: the Shop publishes it the next time it opens.
	async function afterSale(change) {
		if (change.move) {
			if (!change.listed.length) {
				return '';
			}

			try {
				await withdrawListings(change.listed);

				return ' It came off HOTARU.';
			}
			catch {
				return ' It leaves HOTARU the next time you open the Shop online.';
			}
		}

		const kept = change.patches.filter(({patch}) => patch.for_sale === false).map(({id}) => id);

		if (!kept.length) {
			return change.patches.some(({patch}) => patch.for_sale === true) ? ' It goes on HOTARU when you tap Publish changes in the Shop.' : '';
		}

		try {
			const gone = await withdrawListings(kept);

			const held = await heldByOrder(kept, gone) ? ` ${HELD_TEXT}` : '';

			return `${gone.length ? ` Taken off HOTARU (${plural(gone.length, 'copy', 'copies')}).` : ''}${held}`;
		}
		catch {
			return ' It leaves HOTARU the next time you open the Shop online.';
		}
	}

	// "Copy moved to ジーランス 041/080, Korean. Still in Hoenn, page 4,
	// pocket 2." with a link to the card.
	function movedText({chosen, move: {print}, to}) {
		const where = chosen.length === 1 ? places.get(chosen[0].id) : null;
		const route = print.catalog === 'custom' ? customRoute(print.id, to) : `cards/${encodeURIComponent(printLanguage(print, to))}/${encodeURIComponent(print.id)}`;

		return [
			`${chosen.length === 1 ? 'Copy' : `${chosen.length} copies`} moved to ${[print.name, printNumber(print)].filter(Boolean).join(' ')}, ${languageName(to)}.${where ? ` Still in ${placeText(where)}.` : ''} `,
			h('a', {'data-link': route, href: BASE + route}, 'Open card'),
		];
	}

	async function saved(change, still = null) {
		const n = change.patches.length;
		const sale = await afterSale(change);
		const more = still ? ` ${still}` : '';

		toast(change.move
			? [...movedText(change), sale]
			: n ? `${n === 1 ? 'Copy saved.' : `${n} copies saved.`}${sale}${more}` : `Notes saved.${more}`, {
			action: () => unwrite(change).catch((err) => toast(`Could not undo. ${errorText(err)}`)),
			actionLabel: 'Undo',
			timeout: UNDO_MS,
		});
	}

	// What the save says once it is done.
	function report({change, later, still}) {
		if (change) {
			saved(change, still);
		}
		else if (still) {
			toast(still);
		}

		if (later) {
			afterLook(later).catch((err) => toast(`The language was not changed. ${errorText(err)}`));
		}
	}

	// The sheet closed, however it closed.
	function closed() {
		open = false;

		if (settled) {
			return;
		}

		settled = true;
		commit().then(report, (err) => toast(`Not saved. ${errorText(err)}`));
	}

	form.addEventListener('submit', async (event) => {
		event.preventDefault();

		if (settled) {
			return;
		}

		error.textContent = '';
		settled = true;

		let done;

		try {
			done = await commit();
		}
		catch (err) {
			settled = false;

			if (open) {
				error.textContent = `Not saved. ${errorText(err)}`;
			}
			else {
				toast(`Not saved. ${errorText(err)}`);
			}

			return;
		}

		close();
		report(done);
	});

	const placed = entries.map((entry) => places.get(entry.id)).filter(Boolean);

	sheet.replaceChildren(
		head(many ? `Edit copies (${entries.length} alike)` : 'Edit copy', close),
		h('p', {class: 'muted copy-sub'}, [card.name, card.number, placed.length === 1 && !many ? placeText(placed[0]) : null].filter(Boolean).join(' · ')),
		form,
		h('div', {class: 'copy-danger'}, h('div', {class: 'copy-danger-row'}, move, remove), leaves)
	);

	sheet.scrollTop = 0;

	return show(sheet, closed);
}

// Only what changed, so an untouched field is never stamped as edited and
// a copy keeps fields it never had.
export function changes(entry, catalog, next) {
	const patch = {};

	if (next.language !== entry.language) {
		patch.language = next.language;
		patch.language_source = 'manual';
	}

	// A copy whose language belongs to another catalog (a Korean copy on a
	// Japanese record) is a fallback match (DESIGN.md section 5). A
	// hand-made card belongs to no catalog, so it never is.
	const fallback = catalog !== 'custom' && catalogFor(next.language) !== catalog;

	if (fallback !== Boolean(entry.fallback)) {
		patch.fallback = fallback;
	}

	if (next.variant_id !== undefined && (next.variant_id || null) !== (entry.variant_id || null)) {
		patch.variant_id = next.variant_id || null;
	}

	if (next.finish_raw !== undefined && (next.finish_raw || null) !== (entry.finish_raw || null)) {
		patch.finish_raw = next.finish_raw || null;
	}

	if ((next.condition || null) !== (entry.condition || null)) {
		patch.condition = next.condition || null;
	}

	if (next.notes !== undefined && (next.notes || '') !== (entry.notes || '')) {
		patch.notes = next.notes || null;
	}

	if (next.storage !== undefined && (cleanPlace(next.storage) || null) !== (entry.storage || null)) {
		patch.storage = cleanPlace(next.storage) || null;
	}

	return patch;
}

// The sheet that adds copies of a card.
//
//   card        {id, name, number}
//   catalog     the record's catalog
//   lang        the language the card is viewed in, picked first when the
//               catalog offers no Portuguese (js/copy-defaults.js)
//   finishes    [{value, label}]
//   plain       the plain print's variantId, picked first (the scanner's
//               rule: never the last finish chosen)
//   extra       fields every new copy carries: a hand-made card's own
//               facts (js/custom-card.js)
//   offline     as openEditSheet's
// chinese, when given, is called after the sheet closes from its Chinese
// copy? link: the card's catalog takes no Chinese copies, so the caller opens
// a hand-made card instead (js/catalog-views.js chineseByHand).
export function openAddSheet({card, catalog, chinese = null, extra = null, finishes, lang, offline = false, plain = null}) {
	const sheet = sheetElement();
	const close = () => sheet.close();
	const languages = copyLanguages(catalog);
	const error = h('p', {'aria-live': 'polite', class: 'form-error', id: 'copy-error'});
	// What the sheet opens once it has closed: the Chinese copy? link's.
	let next = null;

	// Near Mint and Portuguese first (js/copy-defaults.js, Eric, 2026-12-04);
	// a catalog with no Portuguese print starts in the language the card is
	// viewed in, as before.
	const viewed = languages.some((item) => item.code === lang) ? lang : languages[0].code;
	const language = select('copy-language', languages.map(({code, label}) => ({label, value: code})), startLanguage(catalog, viewed));
	const finish = select('copy-finish', finishOptions(finishes, null, catalog, offline), plain && finishes.some((option) => option.value === plain) ? plain : NOT_SET);
	const condition = select('copy-condition', conditionOptions(), DEFAULT_CONDITION);
	const storage = placePicker({id: 'copy-storage'});
	const count = h('input', {class: 'search copy-count', id: 'copy-count', inputmode: 'numeric', max: MAX_ADD, min: 1, name: 'copy-count', step: 1, type: 'number', value: 1});
	const submit = h('button', {class: 'primary', id: 'copy-add-save', type: 'submit'}, 'Add 1 copy');

	const howMany = () => {
		const n = Number.parseInt(count.value, 10);

		return Number.isInteger(n) && n >= 1 && n <= MAX_ADD ? n : null;
	};

	count.addEventListener('input', () => {
		const n = howMany();

		submit.textContent = n ? `Add ${n} ${n === 1 ? 'copy' : 'copies'}` : 'Add copies';
	});

	// For sale on HOTARU, for the shop owner (plans/hotaru-for-sale-plan.md,
	// Add and sell): the copies added are marked For sale, and a price typed
	// here is their finish's sale price. Ticked when the Shop's Add and sell
	// sent the owner here (js/shop-owner.js).
	const owner = shopOwnerKnown() === true;
	const saleBox = owner ? h('input', {checked: wantsAddAndSell(), class: 'copy-for-sale-box', id: 'copy-add-for-sale', type: 'checkbox'}) : null;
	const salePriceInput = owner ? h('input', {autocomplete: 'off', class: 'search copy-sale-price', id: 'copy-add-sale-price', inputmode: 'decimal', placeholder: 'Not priced', type: 'text'}) : null;
	const salePriceField = owner ? field('Sale price (R$)', 'copy-add-sale-price', salePriceInput) : null;
	const drawSale = () => {
		if (salePriceField) {
			salePriceField.hidden = !saleBox.checked;
		}
	};

	if (saleBox) {
		saleBox.addEventListener('change', drawSale);
		drawSale();
	}

	const saleField = saleBox
		? h('div', {class: 'copy-field copy-for-sale'}, h('label', {class: 'copy-for-sale-label', for: 'copy-add-for-sale'}, saleBox, ' For sale on HOTARU'))
		: null;

	// novalidate: the sheet says what is wrong in its own words.
	const form = h('form', {class: 'copy-form', id: 'copy-form', novalidate: true},
		field('Language', 'copy-language', language),
		chinese ? h('p', {class: 'copy-chinese'}, h('button', {class: 'link-button', id: 'copy-add-chinese', onclick: () => {
			next = chinese;
			close();
		}, type: 'button'}, 'Chinese copy? Add it by hand')) : null,
		field('Finish', 'copy-finish', finish),
		field('Condition', 'copy-condition', condition),
		field('Stored in', 'copy-storage', storage.element),
		field(`How many (1 to ${MAX_ADD})`, 'copy-count', count),
		saleField,
		salePriceField,
		error,
		submit
	);

	form.addEventListener('submit', async (event) => {
		event.preventDefault();
		error.textContent = '';

		const n = howMany();

		if (!n) {
			error.textContent = `Choose from 1 to ${MAX_ADD} copies.`;
			count.focus();

			return;
		}

		const chosen = finishFields(finish.value, catalog);
		const fields = {...extra, card_id: card.id, catalog, language: language.value, language_source: 'manual', variant_id: chosen.variant_id || null};

		if (chosen.finish_raw) {
			fields.finish_raw = chosen.finish_raw;
		}

		if (catalog !== 'custom' && catalogFor(language.value) !== catalog) {
			fields.fallback = true;
		}

		if (condition.value) {
			fields.condition = condition.value;
		}

		if (storage.value()) {
			fields.storage = storage.value();
		}

		const selling = Boolean(saleBox && saleBox.checked);

		if (selling) {
			fields.for_sale = true;

			const typed = salePriceInput.value.trim() ? parsePrice(salePriceInput.value) : {error: null, value: null};

			if (typed.error) {
				error.textContent = typed.error;
				salePriceInput.focus();

				return;
			}

			if (typed.value !== null) {
				fields.sale_price = typed.value;
			}
		}

		submit.disabled = true;

		let result;

		try {
			result = await addCopies(Array.from({length: n}, () => ({...fields})));
		}
		catch (err) {
			submit.disabled = false;
			error.textContent = `Not added. ${errorText(err)}`;

			return;
		}

		close();

		if (selling) {
			setAddAndSell(false);
		}

		toastAdded(`Added ${n} ${languageName(language.value)} ${n === 1 ? 'copy' : 'copies'}.${selling ? ' For sale: it goes on HOTARU when you tap Publish changes in the Shop.' : ''}`, result);
	});

	sheet.replaceChildren(
		head('Add a copy', close),
		h('p', {class: 'muted copy-sub'}, [card.name, card.number].filter(Boolean).join(' · ')),
		form
	);

	// The Chinese copy? link's sheet opens once this one's history entry is
	// gone, or that Back would close it too.
	return show(sheet, () => {
		const then = next;

		next = null;

		if (then) {
			queueMicrotask(() => afterSheetsClosed().then(then));
		}
	});
}

// ------------------------------------------------------ where it is stored

// A row's Stored in line on card detail, read only too: "Stored in Bulk box
// A". Null when the row's copies are stored nowhere. A copy in a binder
// pocket shows its pocket as well; the place says where the binder or the
// copy lives, and neither is made up from the other.
export function storedLine(entries) {
	const name = cleanPlace(entries && entries[0] && entries[0].storage);

	return name ? h('span', {class: 'copy-stored'}, `Stored in ${name}`) : null;
}

// How many place chips show before More.
const QUICK_PLACES = 8;

// The Stored in field: a text field (at most STORAGE_MAX characters) with
// the saved places as chips under it, most used first, and Not set first
// of all, so a tap is enough and typing is for a new place. Manage places
// opens the Places sheet over the sheet it sits in.
//
//   id      the text field's id; a label's for points at it
//   value   the place to start with
// Returns {element, refresh(), value()}, value() being the place as typed,
// cleaned ("" for Not set).
export function placePicker({id = 'copy-storage', value = ''} = {}) {
	let places = [];
	let expanded = false;

	const input = h('input', {
		autocapitalize: 'sentences',
		autocomplete: 'off',
		class: 'search place-input',
		enterkeyhint: 'done',
		id,
		list: `${id}-list`,
		maxlength: STORAGE_MAX,
		name: id,
		placeholder: 'Not set: tap a place or type one',
		type: 'text',
		value: cleanPlace(value),
	});
	const datalist = h('datalist', {id: `${id}-list`});
	const chips = h('div', {'aria-label': 'Saved places', class: 'place-chips', id: `${id}-chips`, role: 'group'});

	const chip = (label, place, on) => h('button', {
		'aria-pressed': String(on),
		class: 'chip place-chip',
		'data-place': place,
		onclick: () => {
			input.value = place;
			draw();
			chips.querySelector(`[data-place="${CSS.escape(place)}"]`)?.focus();
		},
		type: 'button',
	}, label);

	function draw() {
		const current = placeFold(input.value);
		const shown = expanded ? places : places.slice(0, QUICK_PLACES);

		datalist.replaceChildren(...places.map((place) => h('option', {value: place.name})));
		chips.replaceChildren(...[
			chip('Not set', '', !current),
			...shown.map((place) => chip(place.name, place.name, placeFold(place.name) === current)),
			places.length > shown.length
				? h('button', {class: 'chip place-more', onclick: () => {
					expanded = true;
					draw();
				}, type: 'button'}, `More (${places.length - shown.length})`)
				: null,
		].filter(Boolean));
	}

	async function refresh() {
		try {
			places = await listPlaces();
		}
		catch {
			// No places this time; typing still works.
		}

		draw();
	}

	input.addEventListener('input', draw);

	// What the Places sheet changed follows into the field, so saving the
	// sheet under it does not bring a renamed or removed place back.
	const manage = h('button', {class: 'link-button place-manage', id: `${id}-manage`, onclick: () => openPlacesSheet({onClose: ({removed, renamed}) => {
		const fold = placeFold(input.value);

		if (renamed.has(fold)) {
			input.value = renamed.get(fold);
		}
		else if (removed.has(fold)) {
			input.value = '';
		}

		refresh();
	}}), type: 'button'}, 'Manage places');

	draw();
	refresh();

	return {
		element: h('div', {class: 'place-picker'}, input, datalist, chips, manage),
		refresh,
		value: () => cleanPlace(input.value),
	};
}

// Undo for a change to places: on a toast, and in the Places sheet's own
// status line while it is open (a toast under an open sheet cannot be
// tapped). Either one undoes it, once.
function offerUndo(message, undo, {after = null, status = null} = {}) {
	let used = false;
	const run = async () => {
		if (used) {
			return;
		}

		used = true;

		try {
			await undoStorage(undo);

			if (status && status.isConnected) {
				status.replaceChildren(h('span', null, 'Undone.'));
			}

			if (after) {
				after();
			}
		}
		catch (err) {
			toast(`Could not undo. ${errorText(err)}`);
		}
	};

	if (status) {
		status.replaceChildren(
			h('span', null, message),
			h('button', {class: 'small', id: 'places-undo', onclick: run, type: 'button'}, 'Undo')
		);
	}

	toast(message, {action: run, actionLabel: 'Undo', timeout: UNDO_MS});
}

const copiesText = (n) => (n ? plural(n, 'copy', 'copies') : 'No copies');

// The Places sheet: every saved place with how many copies are stored
// there, to rename (every copy follows) or remove (its copies show Not set;
// asked first when copies are stored there). Both with Undo. onClose gets
// {renamed: Map old folded name -> new name, removed: Set of folded names}.
export function openPlacesSheet({onClose = null} = {}) {
	const sheet = dialog('places-sheet', 'Places');
	const renamed = new Map();
	const removed = new Set();
	const close = () => sheet.close();
	const status = h('div', {'aria-live': 'polite', class: 'places-status', id: 'places-status'});
	const list = h('ul', {class: 'places-list', id: 'places-list'});
	// The place being renamed, or asked about before removing, by folded name.
	let editing = null;
	let asking = null;

	async function rename(place, text) {
		const fold = placeFold(place.name);

		try {
			const done = await renamePlace(place.name, text);

			editing = null;
			renamed.set(fold, done.name);
			removed.delete(fold);
			offerUndo(`Renamed to ${done.name}${done.changed ? `, ${plural(done.changed, 'copy', 'copies')} updated` : ''}.`, done.undo, {
				after: () => {
					renamed.delete(fold);
					draw();
				},
				status,
			});
		}
		catch (err) {
			status.replaceChildren(h('span', {class: 'form-error'}, `Not renamed. ${errorText(err)}`));
		}

		draw(fold);
	}

	async function remove(place) {
		const fold = placeFold(place.name);

		try {
			const done = await removePlace(place.name);

			asking = null;
			removed.add(fold);
			offerUndo(`${place.name} removed${done.changed ? `, ${plural(done.changed, 'copy', 'copies')} now Not set` : ''}.`, done.undo, {
				after: () => {
					removed.delete(fold);
					draw();
				},
				status,
			});
		}
		catch (err) {
			status.replaceChildren(h('span', {class: 'form-error'}, `Not removed. ${errorText(err)}`));
		}

		draw();
	}

	function row(place, i) {
		const fold = placeFold(place.name);
		const label = h('span', {class: 'place-name'}, place.name);
		const count = h('span', {class: 'muted place-count'}, copiesText(place.count));

		if (editing === fold) {
			const field = h('input', {'aria-label': `New name for ${place.name}`, autocomplete: 'off', class: 'search place-input', id: `places-name-${i}`, maxlength: STORAGE_MAX, type: 'text', value: place.name});
			const form = h('form', {class: 'place-rename'},
				field,
				h('div', {class: 'place-actions'},
					h('button', {class: 'small', onclick: () => {
						editing = null;
						draw(fold);
					}, type: 'button'}, 'Cancel'),
					h('button', {class: 'small primary', type: 'submit'}, 'Save')
				)
			);

			form.addEventListener('submit', (event) => {
				event.preventDefault();

				if (!cleanPlace(field.value)) {
					status.replaceChildren(h('span', {class: 'form-error'}, 'A place needs a name.'));
					field.focus();

					return;
				}

				rename(place, field.value);
			});

			return h('li', {class: 'place-row', 'data-place': place.name}, form);
		}

		if (asking === fold) {
			return h('li', {class: 'place-row place-asking', 'data-place': place.name},
				h('span', {class: 'place-text'}, label),
				h('p', {class: 'place-ask'}, `${plural(place.count, 'copy is', 'copies are')} stored here; ${place.count === 1 ? 'it' : 'they'} will show Not set.`),
				h('div', {class: 'place-actions'},
					h('button', {class: 'small', onclick: () => {
						asking = null;
						draw(fold);
					}, type: 'button'}, 'Cancel'),
					h('button', {class: 'small danger place-remove-yes', onclick: () => remove(place), type: 'button'}, 'Remove')
				)
			);
		}

		return h('li', {class: 'place-row', 'data-place': place.name},
			h('span', {class: 'place-text'}, label, count),
			h('div', {class: 'place-actions'},
				h('button', {'aria-label': `Rename ${place.name}`, class: 'small place-rename-open', onclick: () => {
					editing = fold;
					asking = null;
					draw(fold);
				}, type: 'button'}, 'Rename'),
				h('button', {'aria-label': `Remove ${place.name}`, class: 'small place-remove', onclick: () => {
					if (place.count) {
						asking = fold;
						editing = null;
						draw(fold);
					}
					else {
						remove(place);
					}
				}, type: 'button'}, 'Remove')
			)
		);
	}

	// Redraws the list; focus goes to the row it was about (its first
	// control), or stays in the sheet.
	async function draw(focusFold = null) {
		let places = [];

		try {
			places = await listPlaces();
		}
		catch (err) {
			status.replaceChildren(h('span', {class: 'form-error'}, `The places could not be read. ${errorText(err)}`));
		}

		list.replaceChildren(...(places.length
			? places.map(row)
			: [h('li', {class: 'muted places-none'}, 'No places yet. Type one in a copy\'s Stored in field.')]));

		if (focusFold !== null && sheet.open) {
			const target = [...list.querySelectorAll('.place-row')].find((item) => placeFold(item.dataset.place) === focusFold);
			const control = target && target.querySelector('input, button');

			(control || sheet.querySelector('#places-close')).focus();
		}
	}

	sheet.replaceChildren(
		h('div', {class: 'sheet-head'},
			h('h2', {id: 'places-sheet-title'}, 'Places'),
			h('button', {class: 'small', id: 'places-close', onclick: close, type: 'button'}, 'Done')
		),
		h('p', {class: 'muted copy-sub'}, 'Where your copies are stored. Renaming a place renames it on every copy stored there.'),
		list,
		status
	);
	draw();

	return show(sheet, () => {
		if (onClose) {
			onClose({removed, renamed});
		}
	});
}

// Stores many copies in one place at once: My Cards' "Set storage for
// these N copies", and its bulk select's Stored in. entries are the copies;
// the field starts on their place when they share one. sub is the line
// under the title, saying which copies these are. Undo on a toast puts
// every copy back.
export function openStoreSheet({entries, sub = null}) {
	const sheet = dialog('store-sheet', 'Stored in');
	const close = () => sheet.close();
	const n = entries.length;
	const folds = new Set(entries.map((entry) => placeFold(entry.storage)));
	const picker = placePicker({id: 'store-place', value: folds.size === 1 ? entries[0].storage : ''});
	const error = h('p', {'aria-live': 'polite', class: 'form-error', id: 'store-error'});
	const submit = h('button', {class: 'primary', id: 'store-save', type: 'submit'}, `Save for ${plural(n, 'copy', 'copies')}`);
	const form = h('form', {class: 'copy-form', id: 'store-form'},
		field('Stored in', 'store-place', picker.element),
		error,
		submit
	);

	form.addEventListener('submit', async (event) => {
		event.preventDefault();
		error.textContent = '';
		submit.disabled = true;

		try {
			const done = await setStorage(entries.map((entry) => entry.id), picker.value());

			close();

			if (!done.changed) {
				toast(done.name ? `Every copy is already stored in ${done.name}.` : 'No copy had a place to clear.');

				return;
			}

			offerUndo(done.name
				? `${plural(done.changed, 'copy', 'copies')} stored in ${done.name}.`
				: `Stored in cleared on ${plural(done.changed, 'copy', 'copies')}.`, done.undo);
		}
		catch (err) {
			submit.disabled = false;
			error.textContent = `Not saved. ${errorText(err)}`;
		}
	});

	sheet.replaceChildren(
		h('div', {class: 'sheet-head'},
			h('h2', {id: 'store-sheet-title'}, 'Stored in'),
			h('button', {class: 'small', id: 'store-close', onclick: close, type: 'button'}, 'Close')
		),
		h('p', {class: 'muted copy-sub', id: 'store-sub'}, sub || `${plural(n, 'copy', 'copies')}: the ones My Cards shows now. Not set clears their place.`),
		form
	);

	return show(sheet);
}

// ------------------------------------------------------------ the stepper

// "-  N  +" for a set of alike copies. + adds one copy alike at once; -
// removes one (removalPlan picks which, or asks) with Undo on a toast; the
// number can be typed, 0 to 999, and the difference is added or removed.
//
//   entries     the alike copies now (at least one, the pattern for +)
//   places      Map entry id -> binder place
//   label       what the copies are, for screen readers ("Portuguese,
//               Normal")
//   keep        a copy that never goes, and min 1: the copy in the pocket a
//               binder's sheet is for
//   min         the lowest count (0 on card detail, where 0 removes the row)
//   onChange    (count) => void after a change is written
export function copyStepper({entries, keep = null, label, min = 0, onChange = null, places = new Map()}) {
	const pattern = entries.find((entry) => entry.id === keep) || [...entries].sort(newestFirst)[0];
	let state = {entries, places};
	let busy = false;

	const less = h('button', {'aria-label': `One copy fewer: ${label}`, class: 'step step-less', type: 'button'}, '−');
	const more = h('button', {'aria-label': `One copy more: ${label}`, class: 'step step-more', type: 'button'}, '+');
	const count = h('input', {
		'aria-label': `Number of copies: ${label}`,
		class: 'step-count',
		enterkeyhint: 'done',
		inputmode: 'numeric',
		max: MAX_COUNT,
		min,
		type: 'number',
	});
	const element = h('div', {class: 'copy-stepper', role: 'group', 'aria-label': `Copies: ${label}`}, less, count, more);

	function draw() {
		const n = state.entries.length;

		// Never disabled while busy: a disabled button drops the focus. A tap
		// while a change is being written is ignored instead.
		count.value = String(n);
		less.disabled = n <= min;
		more.disabled = n >= MAX_COUNT;
		element.setAttribute('aria-busy', busy ? 'true' : 'false');
	}

	async function set(target) {
		const n = state.entries.length;
		const wanted = Math.max(min, Math.min(MAX_COUNT, target));

		if (busy || wanted === n || !Number.isInteger(wanted)) {
			draw();

			return;
		}

		busy = true;
		draw();

		try {
			if (wanted > n) {
				const result = await addAlike(pattern, wanted - n);

				if (result.added.length > 1 || afterText(result)) {
					toastAdded(`Added ${plural(result.added.length, 'copy', 'copies')}.`, result);
				}
			}
			else {
				const plan = removalPlan(state.entries, n - wanted, {keep, places: state.places});
				let chosen = plan.chosen;

				if (plan.ask) {
					const picked = await askWhich({...plan.ask, places: state.places});

					if (!picked) {
						busy = false;
						draw();

						return;
					}

					chosen = [...chosen, ...picked];
				}

				await removeWithUndo(chosen, state.places);
			}

			state = await alikeNow(pattern);

			if (onChange) {
				onChange(state.entries.length);
			}
		}
		catch (err) {
			toast(`Could not change the count. ${errorText(err)}`);
		}

		busy = false;

		if (element.isConnected) {
			draw();

			// The focus stays where the finger is, through a redraw too.
			if (document.activeElement === document.body) {
				count.focus({preventScroll: true});
			}
		}
	}

	less.addEventListener('click', () => set(state.entries.length - 1));
	more.addEventListener('click', () => set(state.entries.length + 1));
	count.addEventListener('change', () => {
		const typed = Number.parseInt(count.value, 10);

		if (Number.isInteger(typed)) {
			set(typed);
		}
		else {
			draw();
		}
	});
	count.addEventListener('keydown', (event) => {
		if (event.key === 'Enter') {
			event.preventDefault();
			count.blur();
		}
	});
	count.addEventListener('focus', () => count.select());

	draw();

	return {element, refresh: async () => {
		state = await alikeNow(pattern);
		draw();
	}};
}

// The sheet parts js/custom-card-view.js builds its sheet from, so a
// hand-made card's sheet looks and behaves like the copy sheets.
export {conditionOptions, dialog as sheetDialog, field as sheetField, select as sheetSelect, show as showSheet};
