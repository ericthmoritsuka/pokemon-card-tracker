// Binders: the binder list, one binder's pages, and the owned cards in no
// binder (js/binders.js). Each binder screen is also shown read only for a
// family member:
//   binders                                 the person's binders, as covers
//   binders/unplaced                        owned copies not in any binder
//   binders/<id>[/<page>]                   one binder, open as a spread
//   family/<userId>/binders                 a family member's, view only
//   family/<userId>/binders/<id>[/<page>]   one of theirs, view only
//
// A binder opens like a real one (js/binder-spread.js): facing pages turned
// around the spine, with ?spread=<k> (and &page=<p> for a page zoomed on a
// phone held upright) keeping the place. This file draws the pockets and
// their picker sheet.
//
// app.js wires these in from binderRoutes below; binderAccountViews lists the
// views to redraw on sign-in and sign-out. js/shell.js draws the view-only
// strip and the "Mine" switcher. Michi art is not edited here yet: a pocket
// holding a tile of it shows as art and is left alone.

import {currentUser} from './auth.js';
import {dropBinderCover, onCoversChange, paintCover, pickCoverImage, sweepCovers} from './binder-cover.js';
import {presetFor, presetPicker} from './binder-presets.js';
import {OVERVIEW_QUERY, SIDEWAYS_QUERY, binderSpread, spreadOfPage} from './binder-spread.js';
import {dropHand, handCopy, mainUndos, openNewsSheet, takeHand} from './binder-hand.js';
import {binderAdditions} from './binder-add.js';
import {binderHistory, historyRoute} from './binder-history.js';
import {openHistorySheet} from './binder-history-view.js';
import {canCloseHand, canInsertHand, canInsertList} from './binder-arrange.js';
import {offerCardList} from './card-swipe.js';
import {pocketDrag} from './pocket-drag.js';
import {
	cardImage,
	cardIndex,
	catalogFor,
	catalogLanguage,
	importApi,
	indexKey,
	isLanguage,
	languageLabel,
	pictureOf,
	saveToCardIndex,
	savedCardRecords,
	setIdOfCard,
	viewingLanguage,
} from './catalog.js';
import {isLive, loadDocument, newId, onChange, sourceNames} from './collection.js';
import {customRoute} from './custom-card.js';
import {searchAsTyped} from './as-typed.js';
import {alikeKey, copyStepper} from './copy-sheet.js';
import {editOneCopy} from './edit-copy.js';
import {BASE, backWords, errorText, fromHistory, go, h, rememberInHistory, showError} from './dom.js';
import {formatCount, plural} from './format.js';
import {UNDO_MS, orderSection} from './reorder.js';
import {findByText} from './search-match.js';
import {toast} from './shell.js';
import {afterSheetsClosed, closeOnBackdrop, openDialogSheet, openSheet as openModeSheet} from './sheet.js';
import {whenMemberName} from './family.js';
import {memberDocument} from './sync.js';
import {imageCardKey, mainArt, mainSlide, onImagesChange} from './photos/index.js';
import {openPocketViewer} from './pocket-viewer.js';
import {addPagesText, applyLayout, cardDexFrom, doneText, previewLayout, previewLines, readList, undoLayout, undoText} from './binder-layout.js';
import {convertDoneText, convertPreview, guessChecklist, handDex, handPicks, listBinderName} from './binder-convert.js';
import {FINISHES, cardArt, cardTile, entryFinish, finishBadge, groupFinish, tileArt} from './tile.js';
import {showTotal, valueButton} from './value-sheet.js';
import {SearchHint, addToWishlist, searchCards} from './wishlist.js';
import {addToBinder, newText, undoAddToBinder, watchBinderNew} from './placeholder-fill.js';
import {fillPanel} from './fill-view.js';
import {checklistRoute} from './checklist-print.js';
import {artworkUrl, handPocketStatus, listPocketStatus, printablePockets} from './placeholder-print.js';
import {openPlaceholderPrint} from './placeholder-print-view.js';
import {BLANK, applyListEdits, blankEdit, cardGroups, cardKey, claimIndex, distinctCards, extraKeysOf, extraPagesOf, groupFace, indexAt, layoutWaits, listEditEntries, listEditsOf, listPageCount, moveEdit, parseKey, picksOf, planRefresh, refreshText, ruleKey, shownCopy, skipsOf, sourcesOf, takenFor, withExtraItems, withListEdit} from './binder-rules.js';
import {filterLabels, ruleSection} from './binder-rule-view.js';
import {cardItem, copyForm, loadRuleItems, pokemonItem, rankerFor, sourceChoices, sourceEntries, sourceEntry, sourceText, trayFromChoices, trayFromIds} from './binder-sources.js';
import {formName} from './forms.js';
import {checklistDex, dexLabel, listLanguages, namesLanguages, pokemonNames, spriteUrl} from './checklists.js';
import {gapText} from './goals.js';
import {wishLanguage} from './pokemon-cards.js';
import {loadedSpeciesNames, namesFor, oneLineName} from './catalog-views.js';
import {activeFilters, applyFilters, filterBar, searchTextOf, sortItems} from './filter-bar.js';
import {nowIso} from './collection.js';
import {copyState} from './held-free.js';
import {listedOf} from './shop.js';
import {shopOwnerKnown} from './shop-owner.js';
import {
	COVER_SWATCHES,
	DEFAULT_COVER,
	GRID_PICKS,
	MAX_PAGES,
	binderStats,
	clearPocket,
	contentKey,
	cleanFields,
	coverImageOf,
	coverTextColor,
	createBinder,
	createGeneratedBinder,
	addToTray,
	binderLocation,
	deleteBinder,
	fillTray,
	isGenerated,
	isHex,
	isPokemonWant,
	lastInUse,
	leaveEmpty,
	liveBinders,
	openPockets,
	placeholdersFor,
	locate,
	getBinder,
	movePocket,
	moveWithShift,
	insertPocketAt,
	closePocketAt,
	moveToTray,
	pageSlots,
	placeCard,
	placePlaceholder,
	placeStaged,
	placements,
	planResize,
	pocketsPerPage,
	removeFromBinder,
	reorderBinders,
	restoreBinder,
	removeExtraCards,
	saveListAdds,
	undoListAdds,
	saveListEdits,
	markBindersSeen,
	saveRefresh,
	setPocketPick,
	setPocketSkip,
	copyClaims,
	slotsOf,
	sortBinders,
	takeFromTray,
	trayCandidates,
	trayOf,
	undoShifted,
	unplaced,
	updateBinder,
	updateGeneratedBinder,
	validGrid,
} from './binders.js';

const PICK_PAGE = 60;
const LIST_PAGE = 120;

const link = (route, attrs, ...children) => h('a', {...attrs, 'data-link': route, href: BASE + route}, ...children);

// "N owned copies not in any binder": My Cards with its Not in a binder
// filter on and every other filter off, so the count matches, with the
// whole bar to narrow it further (design review 2, 2026-11-20: it opened a
// bare grid). The route carries the filter, for that visit only
// (js/cards-view.js unplacedCardsView), so the saved choice stays the
// person's own and a long press or a new tab opens the same list.
const looseCardsLink = (text) => link('cards/unplaced', {class: 'unplaced-link', id: 'unplaced-link'}, text);

const routeTo = (...parts) => parts.map((part) => encodeURIComponent(part)).join('/');

const gridText = (binder) => `${binder.rows} × ${binder.cols}`;

// Cover pictures no live binder uses are dropped from the phone once a page
// load, the first time the person's binders are read (js/binder-cover.js).
let coversSwept = false;

function sweepOnce(source) {
	if (!source.readOnly && !coversSwept) {
		coversSwept = true;
		sweepCovers().catch(() => {});
	}
}

// --------------------------------------------------------- whose binders

// The person's own binders, read from the phone.
const MINE = {
	base: 'binders',
	load: async () => {
		const doc = await loadDocument();

		return {binders: doc.binders || [], cards: doc.cards || [], doc, picks: doc.binder_picks || []};
	},
	readOnly: false,
	watch: (reload) => onChange(reload),
};

// A family member's binders, read from the server once per screen. Viewing
// them changes nothing on this phone.
function familySource(userId) {
	let docPromise = null;

	return {
		base: `family/${encodeURIComponent(userId)}/binders`,
		load: async () => {
			if (!currentUser()) {
				throw new Error('Sign in to see your family\'s binders.');
			}

			if (!navigator.onLine) {
				throw new Error('A family member\'s binders show when you are online.');
			}

			docPromise = docPromise || memberDocument(userId).catch((err) => {
				docPromise = null;

				throw err;
			});

			const doc = (await docPromise) || {};

			return {binders: doc.binders || [], cards: doc.cards || [], doc, picks: doc.binder_picks || []};
		},
		readOnly: true,
		userId,
		watch: null,
	};
}

function failure(err, readOnly) {
	return h('div', {class: 'notice', role: 'alert'}, h('p', null, readOnly
		? err.message || errorText(err)
		: `Your binders could not be read from this phone. ${errorText(err)}`));
}

// ------------------------------------------------------ names and images

// A pocket's item name: a card's English first (shownName), a Pokémon's
// species name as it is.
function itemName(item) {
	if (!item || item.kind !== 'card') {
		return item ? item.name : '';
	}

	return shownName(item.name, {catalog: item.catalog, category: null, cardId: item.cardId, dexId: item.dexIds || null, lang: catalogLanguage(item.catalog || 'international')});
}

// A pocket's card name: English first, with the original in parentheses,
// for a Japanese, Korean, or Chinese print (js/catalog-views.js
// oneLineName). A hand-made card's name is its own.
function shownName(original, {catalog, category, cardId, dexId, lang}) {
	if (catalog === 'custom') {
		return original;
	}

	return oneLineName({category, dexId, lang, name: original}, {card_id: cardId, catalog: catalog || 'international'});
}

// The localization to show: the viewing language when the card's catalog
// has it, then the copy's own language, then the catalog's base language.
function display(record, preferred) {
	const localizations = (record && record.localizations) || {};

	for (const lang of preferred) {
		if (lang && localizations[lang]) {
			return localizations[lang];
		}
	}

	return Object.values(localizations)[0] || null;
}

function cardRoute(local, catalog, cardId) {
	const lang = local && isLanguage(local.lang) ? local.lang : catalogLanguage(catalog);

	return routeTo('cards', lang, cardId);
}

// What a tile needs for one copy. Also the trades log's (js/moves-view.js).
export function entryInfo(entry, index, viewing) {
	const record = index.get(indexKey(entry.catalog, entry.card_id)) || null;
	const preferred = [catalogFor(viewing) === entry.catalog ? viewing : null, entry.language, catalogLanguage(entry.catalog)];
	const local = display(record, preferred);
	const picture = pictureOf(record, preferred);
	const source = sourceNames(entry, record);

	const info = {
		// The large image, for the card held up out of its pocket
		// (js/pocket-viewer.js).
		full: cardImage(picture, 'high'),
		image: cardImage(picture, 'low'),
		// The name as printed, which other screens and a search read.
		name: (source && source.name) || (local && local.name) || entry.name_local || entry.card_id,
		// The name a binder shows (shownName).
		shown: null,
		// A hand-made card's number is on the copy (js/custom-card.js).
		number: (record && record.collector_number) || entry.number_local || null,
		route: entry.catalog === 'custom' ? customRoute(entry.card_id, entry.language) : cardRoute(local, entry.catalog, entry.card_id),
		setName: (source && source.setName) || (local && local.set_name) || null,
	};
	info.shown = shownName(info.name, {
		catalog: entry.catalog,
		category: (record && record.category) || null,
		cardId: entry.card_id,
		dexId: (record && record.dex_ids) || null,
		lang: source ? entry.language : (local && local.lang) || catalogLanguage(entry.catalog),
	});
	// Folded on the first search, and kept once the English names are in.
	let search = null;

	Object.defineProperty(info, 'search', {get: () => search || entrySearch(entry, record, local, source, info, (text) => (search = text))});

	return info;
}

// Copies a picker shows as one tile: the same card in the same catalog,
// language, and finish. Condition and where a copy is stored do not part
// them here, as they do in Your copies (js/copy-sheet.js alikeKey).
const pickKey = (entry) => JSON.stringify([
	entry.catalog || 'international',
	entry.card_id,
	entry.language || null,
	entry.variant_id || null,
	entry.variant_id ? null : entry.finish_raw || null,
]);

// Picker items ({entry, info}) as tiles, {key, items}, in the order of each
// tile's first copy.
function groupPicks(items, keyOf = (item) => pickKey(item.entry)) {
	const groups = new Map();

	for (const item of items) {
		const key = keyOf(item);

		if (!groups.has(key)) {
			groups.set(key, {key, items: []});
		}

		groups.get(key).items.push(item);
	}

	return [...groups.values()];
}

// A card as the Filters sheet reads it (js/filter-bar.js), from the card
// index: what My Cards' tiles carry, but the price, the key, and where the
// copies are stored. The binder pickers and Check spares
// (js/spare-check-view.js) build their items on it.
export function cardFilterItem(entry, info, index) {
	const catalog = entry.catalog || 'international';
	const record = index.get(indexKey(catalog, entry.card_id)) || null;
	const setId = (record && record.set_id) || setIdOfCard(entry.card_id);

	return {
		artist: (record && record.illustrator) || null,
		category: (record && record.category) || null,
		dexIds: (record && record.dex_ids) || [],
		language: entry.language || null,
		name: info.name,
		number: (record && record.collector_number) || info.number || null,
		rarity: (record && record.rarity) || null,
		releaseDate: (record && record.release_date) || '',
		setKey: setId ? `${catalog}|${setId}` : null,
		setName: info.setName || entry.set_name_local || null,
		types: (record && record.types) || [],
	};
}

// A picker's tile as the Filters sheet reads it.
function pickFilterItem(group, index) {
	const {entry, info} = group.items[0];

	return {...cardFilterItem(entry, info, index), group, key: group.key};
}

// The tiles the sheet's choice leaves, in its sort. Tiles the sort ties
// keep the order they came in.
function filterPicks(groups, {filters, sort}, index) {
	const items = groups.map((group) => pickFilterItem(group, index));

	return sortItems(activeFilters(filters).length ? applyFilters(items, {filters}) : items, sort).map((item) => item.group);
}

// The binder pickers' sorts (Eric, 2026-11-06: his binders go by region,
// so Pokédex number first), and the last one picked, on this phone only.
const PICK_SORTS = ['dex', 'setOld', 'name'];
const PICK_SORT_KEY = 'cardTracker.binderPickerSort';

function savedPickSort() {
	try {
		const saved = localStorage.getItem(PICK_SORT_KEY);

		return PICK_SORTS.includes(saved) ? saved : PICK_SORTS[0];
	}
	catch {
		return PICK_SORTS[0];
	}
}

function savePickSort(sort) {
	try {
		localStorage.setItem(PICK_SORT_KEY, sort);
	}
	catch {
		// The order lasts while the picker is open.
	}
}

// The filters a picker offers: all My Cards has but the price (a picker
// reads no prices), where the copies are stored (From does that), and the
// checkboxes. The tray picker keeps its own set list beside Select all.
const PICK_FILTERS = ['region', 'dex', 'type', 'category', 'set', 'language', 'rarity', 'artist'];
const TRAY_FILTERS = PICK_FILTERS.filter((kind) => kind !== 'set');

// A mouse or trackpad: a picker's search can take the focus as it opens
// without raising a keyboard over the list, as it would on a phone.
const finePointer = () => typeof matchMedia === 'function' && matchMedia('(pointer: fine)').matches;

const copiesIn = (groups) => groups.reduce((sum, group) => sum + group.items.length, 0);

// Every text a picker finds a copy by, as My Cards does (js/cards-view.js):
// its English name, original name, reading, names in each language, set,
// number, and ID.
function entrySearch(entry, record, local, source, info, keep) {
	const tables = loadedSpeciesNames(null);
	const names = namesFor({
		category: (record && record.category) || null,
		dexId: (record && record.dex_ids) || null,
		lang: source ? entry.language : (local && local.lang) || catalogLanguage(entry.catalog),
		name: info.name,
	}, null);
	const texts = [names.english, names.original, names.reading, info.name, info.setName, info.number, entry.card_id];

	for (const localization of Object.values((record && record.localizations) || {})) {
		texts.push(localization.name, localization.set_name);
	}

	const text = searchTextOf(texts);

	if (tables) {
		keep(text);
	}

	return text;
}

// What a tile needs for a placeholder: the card index when this phone has
// the card, else the name and image saved with the placeholder.
function wantInfo(want, index, viewing) {
	const catalog = want.catalog || 'international';
	const record = index.get(indexKey(catalog, want.card_id)) || null;
	const local = display(record, [catalogFor(viewing) === catalog ? viewing : null, catalogLanguage(catalog)]);

	const original = (local && local.name) || want.name || want.card_id;

	return {
		image: cardImage((local && local.image) || want.image, 'low'),
		name: original,
		shown: shownName(original, {
			catalog,
			category: (record && record.category) || null,
			cardId: want.card_id,
			dexId: (record && record.dex_ids) || null,
			lang: (local && local.lang) || catalogLanguage(catalog),
		}),
		number: record && record.collector_number,
		route: cardRoute(local, catalog, want.card_id),
		setName: (local && local.set_name) || null,
	};
}

// The card a placeholder (or a Gone pocket) stands for, with no copy: its
// photos and pin come from the card's record, kept at zero copies
// (js/card-info.js recordsForCard).
const cardTarget = (item) => ({catalog: item.catalog || 'international', card_id: item.card_id, language: item.language || null});

// Card art with its main image, as My Cards picks it (js/photos/index.js):
// the official image, the international twin, or the person's photo, the
// pin winning, else the card back. draw(src) makes the element holding the
// art (tileArt, or an .art-wrap); a photo that arrives later is drawn as
// cardArt in its place. records: a family member's card records on their
// binder, whose photos it shows; null for the person's own.
export function artOf(target, info, draw, records = null) {
	const options = records ? {family: false, records} : {};

	return mainArt(target, info.image, draw, (src) => cardArt(info, src), options);
}

export function recordFrom(catalog, lang, card) {
	const set = card.set || {};

	return {
		catalog,
		collector_number: card.localId,
		id: card.id,
		localizations: {[lang]: {image: card.image || null, lang, name: card.name, set_name: set.name || null}},
		set_id: set.id,
	};
}

// Runs run once the sheet is open. A picker draws while its sheet is being
// built, before openDialogSheet, so a lookup that stops when the sheet is
// closed would read nothing and a card with no catalog record yet would keep
// its id for a name until the sheet was opened again (binders test under
// load, 2026-12-03). The sheet opens in the same task, so a microtask is late
// enough.
function whenOpen(sheet, run) {
	if (sheet.open) {
		run();
	}
	else {
		queueMicrotask(() => {
			if (sheet.open) {
				run();
			}
		});
	}
}

// Reads the catalog records the visible tiles have none for, four at a
// time, cache first. Returns the new index, or null when nothing was added.
export async function fillRecords(items, index, isAlive) {
	const missing = new Map();

	for (const {catalog, cardId} of items) {
		const key = indexKey(catalog, cardId);

		// A hand-made card (catalog "custom") has no record to read.
		if (cardId && !index.has(key) && catalog !== 'custom') {
			missing.set(key, {catalog, cardId});
		}
	}

	if (!missing.size || !navigator.onLine) {
		return null;
	}

	const queue = [...missing.values()];
	const records = [];

	const worker = async () => {
		while (queue.length && isAlive()) {
			const {catalog, cardId} = queue.shift();
			const lang = catalogLanguage(catalog);

			try {
				const card = await importApi.cardDetail(lang, cardId);

				if (card && card.set) {
					records.push(recordFrom(catalog, lang, card));
				}
			}
			catch {
				// The tile keeps its card-back with the name.
			}
		}
	};

	await Promise.all([worker(), worker(), worker(), worker()]);

	return records.length && isAlive() ? saveToCardIndex(records) : null;
}

// ---------------------------------------------------------- the form

// What a change of size does to a binder's pockets (planResize in
// js/binders.js), in sentences, for the form and the preview sheet.
function resizeLines(binder, plan) {
	const lines = [];
	const out = plan.toTray.length;
	const gone = [
		plan.dropped.wants ? plural(plan.dropped.wants, 'placeholder', 'placeholders') : null,
		plan.dropped.empties ? plural(plan.dropped.empties, 'pocket left empty on purpose', 'pockets left empty on purpose') : null,
	].filter(Boolean);

	if (plan.how === 'grow') {
		lines.push('Every card keeps its row and column; the new pockets are empty.');
	}
	else if (plan.how === 'keep') {
		lines.push('Every card still fits at its row and column, so only the empty edge goes.');
	}
	else if (plan.how === 'reflow') {
		lines.push('Some cards would not fit where they are, so the binder is laid out again in reading order: empty pockets close up, and placeholders and pockets left empty on purpose move with the cards.');
	}
	else if (plan.how === 'tray') {
		lines.push(`Every pocket is emptied, and ${out ? `${plural(out, 'card goes', 'cards go')} to the tray to place by hand` : 'the tray keeps what it has'}.`);
	}

	if (plan.added) {
		lines.push(`This binder grows from ${formatCount(binder.page_count)} to ${plural(plan.page_count, 'page', 'pages')}, so nothing falls out.`);
	}

	if (out && plan.how !== 'tray') {
		lines.push(`${plural(out, 'card does', 'cards do')} not fit and ${out === 1 ? 'goes' : 'go'} to the tray.`);
	}

	if (gone.length) {
		lines.push(`${gone.join(' and ')} ${plan.dropped.wants + plan.dropped.empties === 1 ? 'is' : 'are'} removed.`);
	}

	if (plan.dropped.art) {
		lines.push('Michi art is cleared, since it was cut for the old grid.');
	}

	return lines;
}

// A resize the person should see before it is saved: one that moves,
// removes, or sends something to the tray.
const resizeMatters = (binder, plan) => slotsOf(binder).length > 0
	&& (plan.reshaped || plan.toTray.length > 0 || plan.dropped.wants + plan.dropped.empties + plan.dropped.art > 0);

// Name, notes, cover color, grid, and pages, for a new binder or an edit.
// onSubmit(fields) saves; it may throw a message to show, or return false
// to leave the form open with nothing saved. placed is placements() of
// every binder, for the resize summary.
// rule: a binder made from a list (js/binder-rule-view.js ruleSection) puts
// its section, which chooses the cards, the order, and the pocket size, in
// place of the grid and pages, and onSubmit gets (fields, section).
// initial: the name, notes, and cover color a new binder starts with.
// below: more of the form, under the list section.
function binderForm({below = null, binder = null, initial = {}, onCancel, onSubmit, placed = undefined, rule = null, title = null}) {
	const start = binder || {cols: 3, cover_color: DEFAULT_COVER, name: '', notes: '', page_count: 40, rows: 3, ...initial};
	const swatchColors = COVER_SWATCHES.map((swatch) => swatch.color);
	const name = h('input', {autocomplete: 'off', class: 'search', id: 'binder-name', maxlength: 80, type: 'text', value: start.name});
	const notes = h('textarea', {class: 'search binder-notes-input', id: 'binder-notes', maxlength: 500, rows: 2});
	// Any color (Eric, 2026-11-23: his new binder's color was not a swatch,
	// and he did not find the picker): until a color of his own is chosen,
	// the last circle is a rainbow captioned "Any color", not a copy of the
	// default Navy; after, it shows his color inside a rainbow ring.
	const ownColor = !swatchColors.includes(start.cover_color);
	const custom = h('input', {'aria-label': 'Any color', 'data-picked': String(ownColor), id: 'binder-cover-custom', type: 'color', value: start.cover_color});
	const customRadio = h('input', {'aria-label': 'Any color', name: 'binder-cover', type: 'radio', value: 'custom'});
	const rowsSelect = h('select', {'aria-label': 'Rows', id: 'binder-rows'}, [1, 2, 3, 4, 5].map((n) => h('option', {value: n}, `${n} ${n === 1 ? 'row' : 'rows'}`)));
	const colsSelect = h('select', {'aria-label': 'Columns', id: 'binder-cols'}, [1, 2, 3, 4, 5].map((n) => h('option', {value: n}, `${n} ${n === 1 ? 'column' : 'columns'}`)));
	const pages = h('input', {class: 'search', id: 'binder-pages', inputmode: 'numeric', max: MAX_PAGES, min: 1, type: 'number', value: start.page_count});
	const gridNote = h('p', {'aria-live': 'polite', class: 'muted', id: 'binder-grid-note'});
	const warning = h('p', {'aria-live': 'polite', class: 'form-error', id: 'binder-resize-warning'});
	const message = h('p', {'aria-live': 'polite', class: 'form-error', id: 'binder-form-error'});
	const save = h('button', {class: 'primary', id: 'binder-save', type: 'submit'}, binder ? 'Save changes' : 'Create binder');

	notes.value = start.notes || '';
	rowsSelect.value = String(start.rows);
	colsSelect.value = String(start.cols);

	const swatches = h('div', {class: 'cover-swatches', role: 'radiogroup', 'aria-label': 'Cover color'},
		COVER_SWATCHES.map(({color, name: label}) => h('label', {class: 'cover-swatch', title: label},
			h('input', {'aria-label': label, checked: color === start.cover_color, name: 'binder-cover', type: 'radio', value: color}),
			h('span', {'aria-hidden': 'true', class: 'swatch-dot', style: `background: ${color}`})
		)),
		h('label', {class: 'cover-swatch custom', title: 'Any color'}, customRadio, custom, h('span', {'aria-hidden': 'true', class: 'swatch-caption'}, 'Any color'))
	);

	if (ownColor) {
		customRadio.checked = true;
	}

	custom.addEventListener('input', () => {
		customRadio.checked = true;
		custom.dataset.picked = 'true';
	});

	// A size fills in the grid and pages. Custom keeps what the form has and
	// stays marked until the person changes a field (check() then marks the
	// size that matches, if any).
	const presets = presetPicker({
		onPick: (picked) => {
			if (!picked.rows) {
				rowsSelect.focus();

				return;
			}

			rowsSelect.value = String(picked.rows);
			colsSelect.value = String(picked.cols);
			pages.value = String(picked.page_count);
			check();
		},
		value: presetFor(start),
	});

	const picks = h('div', {class: 'grid-picks'}, GRID_PICKS.map(([rows, cols]) => h('button', {
		class: 'small grid-pick',
		'data-grid': `${rows}x${cols}`,
		onclick: () => {
			rowsSelect.value = String(rows);
			colsSelect.value = String(cols);
			check();
		},
		type: 'button',
	}, `${rows} × ${cols}`)));

	const coverColor = () => {
		const picked = swatches.querySelector('input[name="binder-cover"]:checked');

		return !picked || picked.value === 'custom' ? custom.value : picked.value;
	};

	const fields = () => (rule
		? {
			...rule.fields(),
			cover_color: coverColor(),
			// A binder left unnamed takes its list's name.
			name: name.value.trim() || rule.nameHint(),
			notes: notes.value,
		}
		: {
			cols: Number(colsSelect.value),
			cover_color: coverColor(),
			name: name.value,
			notes: notes.value,
			page_count: Number(pages.value),
			preset: presetFor({cols: colsSelect.value, page_count: pages.value, rows: rowsSelect.value}),
			rows: Number(rowsSelect.value),
		});

	function check() {
		if (rule) {
			return;
		}

		const {cols, page_count: pageCount, rows} = fields();
		const ok = validGrid(rows, cols);

		presets.set({cols, page_count: pageCount, rows});

		for (const pick of picks.children) {
			pick.setAttribute('aria-pressed', String(pick.dataset.grid === `${rows}x${cols}`));
		}

		gridNote.textContent = ok
			? `${rows * cols} pockets a page.`
			: 'Grids run up to 5 × 4 or 4 × 5.';
		gridNote.className = ok ? 'muted' : 'form-error';
		warning.textContent = '';
		warning.className = 'muted';

		if (binder && ok && Number.isInteger(pageCount) && pageCount >= 1 && pageCount <= MAX_PAGES) {
			const plan = planResize(binder, {cols, page_count: pageCount, rows}, {placed});

			if (resizeMatters(binder, plan)) {
				warning.textContent = resizeLines(binder, plan).join(' ');
				warning.className = plan.toTray.length || plan.dropped.wants || plan.dropped.empties ? 'form-error' : 'muted';
			}
		}
	}

	rowsSelect.addEventListener('change', check);
	colsSelect.addEventListener('change', check);
	pages.addEventListener('input', check);

	const form = h('form', {class: 'card binder-form', id: 'binder-form'},
		h('h3', null, title || (binder ? 'Edit binder' : 'New binder')),
		h('label', {for: 'binder-name'}, 'Name'),
		name,
		h('label', {for: 'binder-notes'}, 'Notes'),
		notes,
		h('span', {class: 'field-label'}, 'Cover color'),
		swatches,
		...(rule
			? [rule.element, below]
			: [
				h('span', {class: 'field-label'}, 'Size'),
				presets.element,
				h('span', {class: 'field-label'}, 'Grid'),
				picks,
				h('div', {class: 'toolbar two grid-steppers'}, h('span', {class: 'select-wrap'}, rowsSelect), h('span', {class: 'select-wrap'}, colsSelect)),
				gridNote,
				h('label', {for: 'binder-pages'}, 'Pages'),
				pages,
				warning,
			]),
		message,
		h('div', {class: 'button-row'},
			h('button', {id: 'binder-cancel', onclick: onCancel, type: 'button'}, 'Cancel'),
			save
		)
	);

	form.addEventListener('submit', async (event) => {
		event.preventDefault();
		message.textContent = '';

		let clean;

		try {
			const asked = fields();

			clean = cleanFields(asked);

			// A binder from a list's extra pages, which cleanFields does not
			// know; js/binders.js generatedFields checks them.
			if (rule) {
				clean.extra_pages = asked.extra_pages;
				rule.rule();
			}
		}
		catch (err) {
			message.textContent = err.message;

			return;
		}

		save.disabled = true;

		try {
			if (await onSubmit(clean, rule) === false) {
				save.disabled = false;
			}
		}
		catch (err) {
			message.textContent = `Could not save the binder. ${err.message || errorText(err)}`;
			save.disabled = false;
		}
	});

	check();

	return form;
}

// ------------------------------------------------- binders from a list
//
// js/binder-rules.js keeps the rule and works out the layout;
// js/binder-sources.js reads the cards; js/binder-rule-view.js is the form.

const itemCopies = (items) => items.flatMap((item) => item.copies);

// What a refresh of binderLike ({rows, cols, rule, snapshot, page_count})
// with the loaded items would save, the defaults ranked by value:
// {plan, rankOf}. For a checklist with languages, the plan also says
// whether it differs from the stored layout only by those languages
// (languageOnly), ranked over every copy as a v56 phone ranks them.
async function planLayout(binderLike, loaded, {claims = [], liveIds = null, picks = new Map(), skips = new Map()} = {}) {
	const rankOf = await rankerFor(itemCopies(loaded.anyItems || loaded.items));
	const plan = planRefresh(binderLike, loaded.items, {anyItems: loaded.anyItems, at: nowIso(), claims, keepOrder: Boolean(loaded.keepOrder), languages: loaded.languages, liveIds, partial: loaded.partial, picks, plainItems: loaded.plainItems || null, rankOf, skips});

	return {plan, rankOf};
}

// The cards added by hand to a binder from a list (extra_cards) join the
// list's items after them, each with every copy of that print you own
// (js/binder-rules.js withExtraItems). loaded: js/binder-sources.js
// loadRuleItems.
function withExtras(loaded, binderLike, doc, index) {
	if (!loaded || loaded.gone || !extraKeysOf(binderLike).length) {
		return loaded;
	}

	const live = (doc.cards || []).filter(isLive);
	const itemFor = (key) => cardItem(key, index, {copies: live.filter((entry) => cardKey(entry.catalog, entry.card_id) === key)});

	return {
		...loaded,
		items: withExtraItems(loaded.items, binderLike, itemFor),
		...(Array.isArray(loaded.anyItems) ? {anyItems: withExtraItems(loaded.anyItems, binderLike, itemFor)} : {}),
		...(Array.isArray(loaded.plainItems) ? {plainItems: withExtraItems(loaded.plainItems, binderLike, itemFor)} : {}),
	};
}

// Throws, for a binder form, when the list was read only in part
// (js/binder-sources.js loadRuleItems incomplete): a layout from it would
// leave out the cards not read, or put undated ones last. binderLike: the
// binder as the form would save it, which may keep its pockets in place
// through sets not read (js/binder-rules.js layoutWaits).
function checkWholeList(loaded, binderLike = null) {
	if (layoutWaits(binderLike, loaded)) {
		throw new Error(`${gapText(loaded.gaps, {online: navigator.onLine})} The binder can be laid out once the whole list is read: open the list with a connection, then try again.`);
	}
}

// The form for a new binder made from a list: the binder form with the
// list section. start: {kind, id} to preselect a list.
async function listForm({onCancel, start = {}}) {
	const [doc, index] = await Promise.all([loadDocument(), cardIndex()]);

	return binderForm({
		onCancel,
		onSubmit: async (fields, section) => {
			const loaded = await section.ready();

			if (loaded.gone) {
				throw new Error('That list was deleted. Choose another.');
			}

			checkWholeList(loaded);

			const rule = section.rule();
			// A copy in use in another binder fills another pocket here.
			const {plan} = await planLayout({cols: fields.cols, extra_pages: fields.extra_pages, rows: fields.rows, rule}, loaded, {claims: copyClaims(await loadDocument())});
			const binder = await createGeneratedBinder(fields, rule, plan.snapshot, {languages: plan.languages});

			go(`binders/${encodeURIComponent(binder.id)}`);
		},
		rule: ruleSection({doc, index, start}),
		title: 'New binder from a list',
	});
}

// Filled pockets of a list's binder, from its last layout: {filled, total}.
function listStats(binder, picksList, liveIds) {
	const skips = skipsOf(picksList, binder.id);
	const skipped = (key, id) => Boolean(skips.get(key) && skips.get(key).has(id));
	const snapshot = binder.snapshot || {};
	// An empty key is a pocket left empty on purpose, not a pocket of the
	// list (js/binder-rules.js list_edits gap).
	const keys = Array.isArray(snapshot.keys) ? snapshot.keys.filter(Boolean) : [];
	const shown = snapshot.shown || {};
	const picks = picksOf(picksList, binder.id);
	const filled = keys.filter((key) => (picks.has(key) && liveIds.has(picks.get(key))) || (shown[key] && liveIds.has(shown[key]) && !skipped(key, shown[key]))).length;

	return {filled, total: keys.length};
}

// binders/new/<kind>/<id>: a new binder from a checklist, collection, or
// goal, the "Make a binder" button on those screens.
export function newFromListView(root, {id = null, kind = null} = {}) {
	let alive = true;
	const holder = h('div', {id: 'binder-editor'});

	root.append(
		link('binders', {class: 'back'}, backWords('Binders')),
		h('div', {class: 'view-head'}, h('h2', null, 'New binder')),
		holder
	);

	listForm({onCancel: () => go('binders'), start: {id, kind}})
		.then((form) => {
			if (alive) {
				holder.replaceChildren(form);
			}
		})
		.catch((err) => holder.replaceChildren(failure(err, false)));

	return () => {
		alive = false;
	};
}

// ------------------------------------------------------ the binder list

export const bindersListView = (root) => bindersScreen(root, MINE);

export const familyBindersView = (root, {userId}) => bindersScreen(root, familySource(userId));

function cover(binder, stats, base, newCount = 0) {
	const fromList = isGenerated(binder);
	// A family member's colour comes from their document: only a hex colour
	// reaches the style attribute.
	const color = isHex(binder.cover_color) ? binder.cover_color : DEFAULT_COVER;
	const node = link(`${base}/${encodeURIComponent(binder.id)}`, {
		class: 'binder-cover',
		'data-binder': binder.id,
		style: `--cover: ${color}; --cover-text: ${coverTextColor(color)}`,
	},
	h('span', {class: 'binder-name'}, binder.name),
	binder.notes ? h('span', {class: 'binder-notes'}, binder.notes) : null,
	fromList ? h('span', {class: 'binder-from'}, 'From a list') : null,
	fromList && newCount ? h('span', {class: 'binder-new', 'data-new': String(newCount)}, newText(newCount)) : null,
	h('span', {class: 'binder-foot'},
		h('span', null, `${gridText(binder)} · ${plural(binder.page_count, 'page', 'pages')}`),
		h('span', {'aria-label': `${stats.filled} of ${stats.total} pockets filled`, class: 'binder-fill'}, `${formatCount(stats.filled)} / ${formatCount(stats.total)}`)
	));

	paintCover(node, binder).catch(() => {
		// The cover color shows instead.
	});

	return node;
}

function bindersScreen(root, source) {
	let alive = true;

	const body = h('div', {id: 'binders-body'});
	const editor = h('div', {id: 'binder-editor'});
	const newButton = source.readOnly ? null : h('button', {class: 'primary', id: 'new-binder', type: 'button'}, 'New binder');
	// Edit order (js/reorder.js): the binders as rows to drag or move, in
	// place of the shelf while it is open.
	const order = source.readOnly ? null : orderSection({
		describe: (binder) => ({detail: `${gridText(binder)} · ${plural(binder.page_count, 'page', 'pages')}`, name: binder.name}),
		errorText,
		label: 'Binders',
		onToggle: (open) => {
			body.hidden = open;
			newButton.hidden = open;
			editor.hidden = open;
		},
		save: reorderBinders,
		toast,
	});

	if (order) {
		order.button.id = 'binders-order';
		order.panel.id = 'binders-order-panel';
	}

	const heading = h('div', {class: 'view-head'}, h('h2', null, 'Binders'), order ? order.button : null);
	// Fill placeholders in every hand-made binder (js/fill-view.js).
	const fill = source.readOnly ? null : fillPanel();
	let name = 'Family member';
	// The binders shown, by id, for repainting their covers.
	let shelf = new Map();
	// New copies per automatic binder (js/placeholder-fill.js watchBinderNew), your own only.
	let newCounts = new Map();

	if (source.readOnly) {
		heading.querySelector('h2').textContent = `${name}'s binders`;
		whenMemberName(source.userId, (memberLabel) => {
			name = memberLabel;
			heading.querySelector('h2').textContent = `${memberLabel}'s binders`;
			document.title = `${memberLabel}'s binders | Card Tracker`;
		});
	}

	// New binder: an empty one to fill by hand, or one made from a list
	// (js/binder-rules.js).
	function openForm() {
		const close = () => {
			editor.replaceChildren();
			newButton.hidden = false;
		};
		const holder = h('div', {id: 'new-binder-form'});
		const kinds = h('div', {'aria-label': 'Kind of binder', class: 'segmented new-binder-kind', id: 'new-binder-kind', role: 'radiogroup'},
			h('label', null, h('input', {checked: true, id: 'new-binder-empty', name: 'new-binder-kind', type: 'radio', value: 'empty'}), h('span', null, 'Empty binder')),
			h('label', null, h('input', {id: 'new-binder-list', name: 'new-binder-kind', type: 'radio', value: 'list'}), h('span', null, 'From a list'))
		);
		let asked = 0;

		const show = async (kind) => {
			const ticket = ++asked;
			const form = kind === 'list'
				? await listForm({onCancel: close}).catch((err) => failure(err, false))
				: binderForm({
					onCancel: close,
					onSubmit: async (fields) => {
						const binder = await createBinder(fields);

						go(`binders/${encodeURIComponent(binder.id)}`);
					},
				});

			if (ticket === asked && alive) {
				holder.replaceChildren(form);

				const field = holder.querySelector('#binder-name');

				if (field && kind !== 'list') {
					field.focus();
				}
			}
		};

		kinds.addEventListener('change', () => show(kinds.querySelector('input:checked').value));
		newButton.hidden = true;
		editor.replaceChildren(kinds, holder);
		show('empty');
	}

	if (newButton) {
		newButton.addEventListener('click', openForm);
	}

	async function load() {
		let data;

		try {
			data = await source.load();
		}
		catch (err) {
			body.replaceChildren(failure(err, source.readOnly));

			return;
		}

		if (!alive) {
			return;
		}

		const binders = sortBinders(data.binders);
		const live = data.cards.filter(isLive);

		if (order) {
			order.set(binders);
		}

		shelf = new Map(binders.map((binder) => [binder.id, binder]));
		sweepOnce(source);
		const liveIds = new Set(live.map((entry) => entry.id));
		const placed = placements(data.binders);
		const loose = unplaced(live, data.binders).length;
		const unplacedLink = source.readOnly || !live.length
			? null
			: looseCardsLink(`${plural(loose, 'owned copy', 'owned copies')} not in any binder`);

		if (!binders.length) {
			body.replaceChildren(h('div', {class: 'card empty-state'},
				h('p', {class: 'big'}, source.readOnly ? `${name} hasn't set up binders yet.` : 'No binders yet.'),
				source.readOnly ? null : h('p', {class: 'muted'}, 'Add one for each real binder: its grid, its pages, and its cover color, so it is easy to match. Then place your cards pocket by pocket.'),
				// No cards yet either: scanning is the way to get some.
				source.readOnly || live.length ? null : h('a', {class: 'button', 'data-link': 'scan', href: `${BASE}scan`, id: 'binders-empty-scan'}, 'Scan your first card')
			), unplacedLink || '');

			return;
		}

		let wanted = 0;
		const covers = binders.map((binder) => {
			const stats = isGenerated(binder) ? listStats(binder, data.picks, liveIds) : binderStats(binder, placed, liveIds);

			wanted += isGenerated(binder) ? 0 : stats.wanted;

			return cover(binder, stats, source.base, newCounts.get(binder.id) || 0);
		});

		body.replaceChildren(
			h('div', {class: 'binder-shelf'}, covers),
			unplacedLink || ''
		);

		if (fill) {
			fill.show(wanted);
		}
	}

	const stop = source.watch ? source.watch(() => alive && load()) : () => {};
	// The badges change in place, so a cover is not drawn again for them.
	const stopNew = source.readOnly ? () => {} : watchBinderNew((counts) => {
		newCounts = counts;

		for (const node of body.querySelectorAll('.binder-cover')) {
			const count = counts.get(node.dataset.binder) || 0;
			const badge = node.querySelector('.binder-new');

			if (!count || !isGenerated(shelf.get(node.dataset.binder) || {})) {
				badge?.remove();
			}
			else if (badge) {
				badge.dataset.new = String(count);
				badge.textContent = newText(count);
			}
			else {
				const before = node.querySelector('.binder-foot');

				node.insertBefore(h('span', {class: 'binder-new', 'data-new': String(count)}, newText(count)), before);
			}
		}
	});

	// A cover picture that arrives later (uploaded, or back in reach once
	// online) is painted on the covers still showing their color.
	const stopCovers = onCoversChange(() => {
		if (!alive) {
			return;
		}

		for (const node of body.querySelectorAll('.binder-cover:not([data-cover-image])')) {
			const binder = shelf.get(node.dataset.binder);

			if (binder) {
				paintCover(node, binder).catch(() => {});
			}
		}
	});

	root.append(...[heading, body, order ? order.panel : null, fill ? h('div', {class: 'actions fill-row'}, fill.button) : null, fill ? fill.box : null, newButton, editor].filter(Boolean));
	load();

	return () => {
		alive = false;
		stop();
		stopNew();
		stopCovers();
	};
}

// ------------------------------------------------------- one binder

export const binderView = (root, {id, page}) => binderScreen(root, MINE, id, page);

export const familyBinderView = (root, {id, page, userId}) => binderScreen(root, familySource(userId), id, page);

// ?pocket=N on a binder from a list's page opens pocket N's Remove panel
// once, on the first draw, where Keep the placeholder is (Check spares links
// each pocket a copy is in: js/spare-check-view.js pocketRoute). The address
// drops it at once, so Back and a reload do not open it again.
export const POCKET_PARAM = 'pocket';

// ?mark=N on a binder's page, from a row of its History (js/binder-history.js
// historyRoute): pocket N of that page is marked for a few seconds, and the
// page scrolls to it (Eric, 2026-12-09). Like POCKET_PARAM, it is read once
// and the address drops it.
export const MARK_PARAM = 'mark';
const MARK_MS = 4000;

function binderScreen(root, source, id, pageParam) {
	// The pocket the address asks for (POCKET_PARAM), once.
	let askedPocket = Number.parseInt(new URLSearchParams(window.location.search).get(POCKET_PARAM), 10);
	// The pocket History asked to show (MARK_PARAM): marked from the first
	// draw, and for MARK_MS after it is found.
	let askedMark = Number.parseInt(new URLSearchParams(window.location.search).get(MARK_PARAM), 10);
	let marked = Number.isInteger(askedMark) && askedMark >= 1 ? {page: Number.parseInt(pageParam, 10) || 1, position: askedMark} : null;
	let markTimer = null;
	const markClass = (pg, position) => (marked && marked.page === pg && marked.position === position ? ' pocket-found' : '');
	let alive = true;
	let binder = null;
	let data = null;
	let index = new Map();
	// The route's page (binders/<id>/<page>, the links card detail makes):
	// js/binder-spread.js opens on the spread holding it, then keeps its
	// place in the URL's search part.
	const routePage = Number.parseInt(pageParam, 10) || null;
	let placed = new Map();
	let entriesById = new Map();
	let spread = null;
	let slotCache = new Map();
	// Arrange mode (Eric, 2026-12-09, see "arrange mode" below): whether it
	// is on, its sheet handle, and the last pocket in use, read once a draw.
	let arranging = false;
	let arrangeHandle = null;
	let lastUsed = null;
	// A binder made from a list (js/binder-rules.js): its hand picks, and
	// what the last read of its list found (items by key, the ranking of
	// copies), so pockets show their copies and counts; null items until
	// then, when the pockets show the last layout.
	let listMode = false;
	let picks = new Map();
	// The copies skipped in each pocket ("Not this copy here").
	let skips = new Map();
	// The copies in use, by copy (js/binders.js copyClaims): a pocket shows
	// none that something above it holds.
	let claims = new Map();
	const gen = {busy: null, gone: false, held: null, items: null, loaded: null, names: null, newsDone: false, partial: false, rankOf: undefined, started: false};
	// The printings of the owned cards, from what the phone has saved
	// (js/catalog.js savedCardRecords), so a copy picker names a copy's
	// finish by its printing, as My Cards does (js/tile.js entryFinish). A
	// picker draws without them, then again once they are read.
	let printings = null;
	let printingsRead = null;
	const copyFinish = (entry) => entryFinish(entry, printings && (printings.get(indexKey(entry.catalog || 'international', entry.card_id)) || {}).variants_detailed);

	function readPrintings(redraw, open = () => true) {
		if (printings || !data) {
			return;
		}

		printingsRead = printingsRead || savedCardRecords(data.cards.filter(isLive)).then((found) => {
			printings = found;
		}, () => {
			printings = new Map();
		});
		printingsRead.then(() => alive && open() && redraw());
	}

	const refreshButton = source.readOnly ? null : h('button', {hidden: true, id: 'binder-refresh', onclick: () => refreshList({force: true, manual: true}), type: 'button'}, 'Refresh');
	const listNote = h('p', {'aria-live': 'polite', class: 'binder-list-note', hidden: true, id: 'binder-list-note'});
	// Closes the resize preview, if it is open (leaving the screen).
	let closeResize = () => {};
	// The tray (see "the tray" below): the copy picked to place next, the
	// tray position to pick from after a placement lands, and its parts.
	let picked = null;
	let advanceFrom = null;
	let trayClickBlock = 0;
	let trayNoteTimer = null;
	const trayStrip = h('div', {'aria-label': 'Cards to place', class: 'bt-strip', id: 'bt-strip', role: 'list'});
	const trayStatus = h('p', {'aria-live': 'polite', class: 'bt-status', id: 'bt-status'});
	const trayFill = h('button', {class: 'small bt-fill', id: 'bt-fill', type: 'button'}, 'Fill the rest in order');
	const tray = source.readOnly ? null : h('section', {'aria-label': 'Tray: cards to place in this binder', class: 'bt', hidden: true, id: 'binder-tray'},
		trayStrip,
		h('div', {class: 'bt-foot'}, trayStatus, h('span', {'aria-hidden': 'true', class: 'bt-gap'}), trayFill));
	const trayNote = h('p', {'aria-live': 'polite', class: 'bt-note', hidden: true, id: 'bt-note'});
	// A card in hand, brought from its page (js/binder-hand.js): the bar at
	// the bottom, and a tap on an empty pocket places one copy of it (see
	// "the card in hand" below).
	let hand = source.readOnly ? null : takeHand(id);
	const handArt = h('div', {class: 'bh-art', id: 'bh-art'});
	const handName = h('p', {class: 'bh-name', id: 'bh-name'});
	const handStatus = h('p', {'aria-live': 'polite', class: 'bh-status', id: 'bh-status'});
	const handWaitText = h('span', {id: 'bh-wait-text'});
	const handWaitButton = h('button', {class: 'small', id: 'bh-wait-place', type: 'button'}, 'Place it there');
	const handWait = h('p', {class: 'bh-wait', hidden: true, id: 'bh-wait'}, handWaitText, ' ', handWaitButton);
	const handNext = h('button', {class: 'small', id: 'bh-next', type: 'button'}, 'Next free pocket');
	const handTray = h('button', {class: 'small', id: 'bh-tray', type: 'button'}, 'Keep in tray');
	const handCancel = h('button', {class: 'small', id: 'bh-cancel', type: 'button'}, 'Cancel');
	const handBar = source.readOnly ? null : h('section', {'aria-label': 'Card in hand', class: 'bh', hidden: true, id: 'binder-hand'},
		h('div', {class: 'bh-top'}, handArt, h('div', {class: 'bh-text'}, handName, handStatus)),
		handWait,
		h('div', {class: 'bh-actions'}, handNext, handTray, handCancel));

	const viewing = viewingLanguage();
	const back = link(source.base, {class: 'back'}, backWords('Binders'));
	const title = h('h2', {id: 'binder-title'}, 'Binder');
	const meta = h('p', {class: 'muted', hidden: true, id: 'binder-meta'});
	const notes = h('p', {class: 'binder-notes-text', id: 'binder-notes-text', hidden: true});
	const spreadHolder = h('div', {id: 'binder-spread-holder'});
	const summary = h('p', {'aria-live': 'polite', class: 'muted', id: 'binder-summary'});
	const leftOut = h('p', {class: 'muted binder-left-out', hidden: true, id: 'binder-left-out'});
	// The value of the copies in the binder: a line under its name with the
	// total, a button that reads as text and opens the sheet (js/value-sheet.js;
	// Eric, 2026-11-06), never a box.
	const statsSlot = h('div', {class: 'binder-stats', id: 'binder-stats'});
	let statsEntries = [];
	// The total, read after the pages draw; a later read wins (showTotal).
	// Pockets and Liga prices change through draw; a rate the sheet read, on
	// its close; prices saved by another screen, on coming back to this one.
	const drawValue = () => {
		if (alive && statsEntries.length) {
			showTotal(valueOpen, statsEntries, {index, short: true}).catch(() => {});
		}
	};
	const valueOpen = valueButton({entries: () => statsEntries, id: 'binder-value', label: () => (binder ? binder.name : 'this binder'), onClose: drawValue});

	valueOpen.className = 'value-open value-line';
	const onVisible = () => document.visibilityState === 'visible' && drawValue();
	const unplacedLink = source.readOnly ? null : looseCardsLink('Owned copies not in any binder');
	// Many cards into the tray at once; a binder made from a list has none.
	const addTrayButton = source.readOnly ? null : h('button', {id: 'binder-add-tray', onclick: () => openTrayPicker(), type: 'button'}, 'Add cards to the tray');
	// Fill this binder's placeholders with cards you own (js/fill-view.js).
	const fill = source.readOnly ? null : fillPanel({binderId: id});
	// A checklist's Pokémon as placeholders (openLayout); hand-made only.
	const layoutButton = source.readOnly ? null : h('button', {id: 'binder-layout-list', onclick: () => openLayout(), type: 'button'}, 'Lay out from a list');
	// A new binder from a list that keeps this one's cards as hand picks
	// (openConvert); hand-made only.
	const convertButton = source.readOnly ? null : h('button', {id: 'binder-convert', onclick: () => openConvert(), type: 'button'}, 'Make a list binder from this');
	// Share page (2026-11-19, from a survey of other collection apps: Eric
	// sends cards to his family on WhatsApp): a picture of the open page, or
	// both pages of the spread, as they look, with the binder's name and the
	// page numbers (js/share-image.js, read only when tapped). First of the
	// binder's buttons, and alone on a family member's binder.
	const shareButton = h('button', {class: source.readOnly ? 'wide' : null, id: 'binder-share', onclick: () => sharePage(), type: 'button'}, 'Share page');
	// History (Eric, 2026-12-09): the binder's cards by the day they were
	// added, from the document, in a sheet (openHistory). Any binder, and
	// read only on a family member's.
	const historyButton = h('button', {'aria-haspopup': 'dialog', class: source.readOnly ? 'wide' : null, id: 'binder-history', onclick: () => openHistory(), type: 'button'}, 'History');
	// Paper cards for the pockets still to fill (openPrint); any binder.
	const printButton = source.readOnly ? null : h('button', {id: 'binder-print', onclick: () => openPrint(), type: 'button'}, 'Print placeholders');
	// Print checklist: the Checklist screen with this binder picked
	// (js/checklist-print-view.js), its pockets as a list to take to a store.
	const checklistLink = source.readOnly ? null : h('a', {class: 'button', 'data-link': checklistRoute(`binder:${id}`), href: `${BASE}${checklistRoute(`binder:${id}`)}`, id: 'binder-checklist'}, 'Print checklist');
	const editor = h('div', {id: 'binder-editor'});
	const body = h('div', {id: 'binder-body'});
	const sheet = source.readOnly ? null : h('dialog', {'aria-labelledby': 'sheet-title', class: 'pocket-sheet', id: 'pocket-sheet'});
	// An empty binder offers the scanner, where new cards come from. Its
	// words follow the spread (drawSummary): held upright, a page is tapped
	// open before its pockets take a tap.
	const emptyText = h('p', {id: 'binder-empty-text'});
	const emptyHint = source.readOnly ? null : h('div', {class: 'card empty-state binder-empty', hidden: true, id: 'binder-empty'},
		emptyText,
		h('a', {class: 'button', 'data-link': 'scan', href: `${BASE}scan`, id: 'binder-empty-scan'}, 'Scan cards')
	);

	// A picker's Filters and sort (js/filter-bar.js): one bar at a time, its
	// sheet removed when the picker closes or gives way to another. A sort
	// picked is kept for the next picker (savedPickSort); the filters are not.
	let pickerBars = [];

	function dropPickerBars() {
		for (const bar of pickerBars) {
			bar.destroy();
		}

		pickerBars = [];
	}

	function pickerBar({onChange = () => {}, ...options}) {
		dropPickerBars();

		const bar = filterBar({
			onChange: (state, reason) => {
				if (reason === 'sort') {
					savePickSort(state.sort);
				}

				onChange(state, reason);
			},
			placeholder: 'Search your cards',
			search: false,
			sort: savedPickSort(),
			// Under the tray's set list, a bare "Set" reads as a second set filter.
			sortPrefix: 'Sort: ',
			sorts: PICK_SORTS,
			storageKey: null,
			...options,
		});

		pickerBars.push(bar);

		return bar;
	}

	// A tap on the backdrop closes the sheet, as Escape does.
	if (sheet) {
		closeOnBackdrop(sheet, () => closeSheet());
		sheet.addEventListener('close', dropPickerBars);
	}

	// A family member's card records on their binder, so its pockets show
	// their photos and pin; null for the person's own (artOf).
	const recordsShown = () => (source.readOnly ? (data && data.doc && data.doc.card_info) || [] : null);

	// One pocket's content, as a tile.
	// For sale on HOTARU (plans/hotaru-for-sale-plan.md, section 3): the
	// owner's copies on HOTARU now (priced and listed, as a My Cards tile's
	// chip), each pocket holding one tagged along its top edge, clear of
	// the corners (stand-in flag, count, language flag and finish, status).
	let onSale = new Set();

	function saleWords(entryId) {
		return entryId && onSale.has(entryId) ? ', for sale on HOTARU' : '';
	}

	function withSaleBadge(node, entryId) {
		if (!entryId || !onSale.has(entryId)) {
			return node;
		}

		const svg = new DOMParser().parseFromString('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" width="12" height="12" aria-hidden="true" focusable="false"><path fill="currentColor" d="M1 2.5A1.5 1.5 0 0 1 2.5 1h4.4c.4 0 .8.2 1.1.4l6.6 6.6a1.5 1.5 0 0 1 0 2.1l-4.4 4.4a1.5 1.5 0 0 1-2.1 0L1.4 8A1.5 1.5 0 0 1 1 6.9zM4.5 6a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z"/></svg>', 'image/svg+xml').documentElement;
		const badge = h('span', {'aria-label': 'For sale on HOTARU', class: 'pocket-for-sale', role: 'img', title: 'For sale on HOTARU'});

		badge.append(document.importNode(svg, true));

		return h('div', {class: 'pocket-sale-wrap'}, node, badge);
	}

	function pocketContent(slot) {
		if (!slot) {
			return {kind: 'open', label: 'Empty', node: h('span', {'aria-hidden': 'true', class: 'pocket-plus'}, source.readOnly ? '' : '+')};
		}

		if (slot.entry_id) {
			const entry = entriesById.get(slot.entry_id);

			if (entry && isLive(entry)) {
				const info = entryInfo(entry, index, viewing);
				// One physical copy per pocket: its flag and finish, never a
				// count (js/tile.js).
				const frame = artOf(entry, info, (src) => tileArt({finish: entryFinish(entry), info, languages: [entry.language], src, viewing}), recordsShown());

				return {info, kind: 'card', label: `${info.shown}, ${languageLabel(entry.language)}${saleWords(entry.id)}`, node: withSaleBadge(frame, entry.id)};
			}

			// A copy deleted or traded away since it was placed leaves a
			// placeholder of its card, not a hole.
			const info = entry ? entryInfo(entry, index, viewing) : {image: null, name: 'A card no longer owned', number: null, setName: null};

			return {
				info,
				kind: 'gone',
				label: `${info.shown}, no longer owned`,
				node: entry
					? artOf(cardTarget(entry), info, (src) => h('div', {class: 'art-wrap'}, cardArt(info, src), h('span', {class: 'pocket-tag'}, 'Gone')), recordsShown())
					: h('div', {class: 'art-wrap'}, cardArt(info, info.image), h('span', {class: 'pocket-tag'}, 'Gone')),
			};
		}

		// A Pokémon's placeholder, laid out from a list
		// (js/binder-layout.js): its picture and name, and no card to open.
		if (isPokemonWant(slot.want)) {
			const info = {image: spriteUrl(slot.want.dex), name: slot.want.name || `Pokémon ${dexLabel(slot.want.dex)}`, number: dexLabel(slot.want.dex), route: null, setName: null};

			return {
				info,
				item: 'pokemon',
				kind: 'want',
				label: `${dexLabel(slot.want.dex)} ${info.name}, placeholder for a Pokémon not owned`,
				node: h('div', {class: 'art-wrap'}, cardArt(info, info.image), h('span', {class: 'pocket-tag'}, 'Want')),
			};
		}

		if (slot.want) {
			const info = wantInfo(slot.want, index, viewing);

			return {
				info,
				kind: 'want',
				label: `${info.shown}, placeholder for a card not owned`,
				node: artOf(cardTarget(slot.want), info, (src) => h('div', {class: 'art-wrap'}, cardArt(info, src), h('span', {class: 'pocket-tag'}, 'Want')), recordsShown()),
			};
		}

		if (slot.art) {
			return {kind: 'art', label: 'Michi art', node: h('span', {class: 'pocket-text'}, 'Art')};
		}

		return {kind: 'empty', label: 'Left empty on purpose', node: h('span', {class: 'pocket-text'}, 'Empty')};
	}

	function slotsOn(pg) {
		if (!slotCache.has(pg)) {
			slotCache.set(pg, pageSlots(binder, pg, placed));
		}

		return slotCache.get(pg);
	}

	// One pocket, for js/binder-spread.js: a button that opens the picker
	// sheet, or read only, a link to an owned card.
	function pocketElement(pg, position) {
		if (listMode) {
			return listPocket(pg, position);
		}

		const content = pocketContent(slotsOn(pg).get(position) || null);
		const attrs = {
			'aria-label': `Page ${pg}, pocket ${position}: ${content.label}`,
			class: `pocket pocket-${content.kind}${markClass(pg, position)}`,
			'data-item': content.item || null,
			'data-kind': content.kind,
			'data-page': pg,
			'data-position': position,
		};

		if (!source.readOnly) {
			// With a card in hand, a tap places it there; with a tray card
			// picked, a tap places that. Otherwise a card you own comes out
			// of its pocket (viewPocket), and any other pocket opens the
			// picker sheet.
			return h('button', {...attrs, onclick: (event) => {
				if (hand) {
					handAt(pg, position);
				}
				else if (picked) {
					placeFromTrayAt(picked, pg, position);
				}
				else if (content.kind === 'card') {
					viewPocket(pg, position, event.currentTarget);
				}
				else {
					openSheet(pg, position);
				}
			}, type: 'button'}, content.node);
		}

		// Read only, a card comes out of its pocket too, with Card page.
		if (content.kind === 'card') {
			return h('button', {...attrs, onclick: (event) => viewPocket(pg, position, event.currentTarget), type: 'button'}, content.node);
		}

		// Not a control, so not announced as one; role img gives the label
		// ("Page 1, pocket 2: Empty") a role to be read under.
		return h('div', {...attrs, role: 'img'}, content.node);
	}

	function drawPage() {
		slotCache = new Map();
		lastUsed = null;

		if (!spread) {
			spread = binderSpread({
				arrange: source.readOnly ? null : arrangeMode,
				base: BASE,
				binder,
				onChange: drawSummary,
				page: routePage,
				path: `${source.base}/${encodeURIComponent(id)}`,
				readOnly: source.readOnly,
				renderPocket: pocketElement,
			});
			spreadHolder.replaceChildren(...[spread.element, tray, tray && trayNote, handBar].filter(Boolean));

			// Long press a card or placeholder, then drag it to another
			// pocket. Binders made from a list fill themselves, so not there.
			if (!source.readOnly) {
				const shown = spread;
				// The copy in the pocket when it was lifted (zone.takes).
				let lifted = null;

				pocketDrag(shown.element, {
					canLift: (pocket) => !arranging && !listMode && pocketsLive() && ['card', 'gone', 'want'].includes(pocket.querySelector('.pocket')?.dataset.kind),
					onDrop: (from, to) => movePockets(
						{page: Number(from.dataset.page), position: Number(from.dataset.position)},
						{page: Number(to.dataset.page), position: Number(to.dataset.position)}
					),
					onLift: () => shown.cancelSwipe(),
					// The tray takes a card dragged out of its pocket, as To the
					// tray does; while a card is lifted the tray shows, even
					// empty, to drop it on.
					// The copy lifted is the one that goes, as To the tray passes
					// it: a sync during the drag may have put another card in
					// the pocket (review, 2026-11-19).
					zone: tray ? {
						drop: (pocket) => {
							const page = Number(pocket.dataset.page);
							const position = Number(pocket.dataset.position);

							return moveToTray(binder.id, page, position, lifted)
								.catch((err) => toast(err.message || `Could not move the card to the tray. ${errorText(err)}`));
						},
						element: () => tray,
						hide: () => {
							tray.classList.remove('bt-drop-zone');
							tray.hidden = !trayIds().length || Boolean(hand);
						},
						show: () => {
							tray.classList.add('bt-drop-zone');
							tray.hidden = false;
						},
						takes: (pocket) => {
							const slot = slotsOn(Number(pocket.dataset.page)).get(Number(pocket.dataset.position));

							lifted = slot && slot.entry_id ? slot.entry_id : null;

							return pocket.querySelector('.pocket')?.dataset.kind === 'card';
						},
					} : null,
				});
			}

			// Held sideways, the binder opens on its pages, whole above the
			// tab bar, unless Back is bringing back where the person was.
			if (window.matchMedia && window.matchMedia(SIDEWAYS_QUERY).matches && !(history.state && history.state.scrollY)) {
				requestAnimationFrame(() => alive && spread && spread.element.scrollIntoView({block: 'start'}));
			}
		}
		else {
			spread.update(binder);
		}

		drawSummary();
	}

	function drawSummary() {
		if (listMode) {
			drawListSummary();

			return;
		}

		const pages = spread.pages();
		const per = binder.rows * binder.cols;
		const live = (slot) => slot.entry_id && entriesById.get(slot.entry_id) && isLive(entriesById.get(slot.entry_id));
		const filled = pages.reduce((sum, pg) => sum + [...slotsOn(pg).values()].filter(live).length, 0);
		const stats = binderStats(binder, placed, new Set([...entriesById.values()].filter(isLive).map((entry) => entry.id)));
		const where = pages.length > 1 ? `Pages ${pages[0]} and ${pages[1]}` : `Page ${pages[0]}`;

		// Any pocket in use (a card, a Gone card, a placeholder, art, or one
		// left empty on purpose) means the binder is not new.
		if (emptyHint) {
			// Upright the binder opens on one page, whose pockets take a tap;
			// Both pages shows the spread, where a page opens first.
			const upright = Boolean(window.matchMedia && window.matchMedia(OVERVIEW_QUERY).matches) && !spread.state().zoom;

			emptyHint.hidden = slotsOf(binder, placed).length > 0;
			emptyText.textContent = upright
				? 'Nothing in this binder yet. Tap a page, then a pocket, to place a card you own, or scan new ones.'
				: 'Nothing in this binder yet. Tap a pocket to place a card you own, or scan new ones.';
		}

		// A card page opened from this binder swipes through its cards in
		// page and pocket order.
		offerCardList(slotsOf(binder, placed)
			.map((slot) => (slot.entry_id ? entriesById.get(slot.entry_id) : null))
			.filter((entry) => entry && isLive(entry))
			.map((entry) => entryInfo(entry, index, viewing).route), binder.name);

		drawTrayStatus();
		summary.textContent = `${where} of ${binder.page_count}: ${filled} of ${per * pages.length} pockets filled. ${formatCount(stats.filled)} of ${formatCount(stats.total)} in the binder${stats.wanted ? `, ${plural(stats.wanted, 'placeholder', 'placeholders')}` : ''}.`;

		fillVisible(pages).catch(() => {});
	}

	// Catalog records for the cards on the pages shown that the phone has
	// none for, such as a family member's cards.
	async function fillVisible(pages) {
		const items = [];

		for (const pg of pages) {
			for (const slot of slotsOn(pg).values()) {
				const entry = slot.entry_id && entriesById.get(slot.entry_id);

				if (entry) {
					items.push({cardId: entry.card_id, catalog: entry.catalog});
				}
				else if (slot.want) {
					items.push({cardId: slot.want.card_id, catalog: slot.want.catalog || 'international'});
				}
			}
		}

		const shown = pages.join(',');
		const filled = await fillRecords(items, index, () => alive);

		if (filled && alive) {
			index = filled;

			if (spread && spread.pages().join(',') === shown) {
				drawPage();
			}
		}
	}

	// The binder's live copies; the button shows only when there are some.
	function drawStats() {
		statsEntries = listMode
			? listShown()
			: slotsOf(binder, placed)
				.map((slot) => (slot.entry_id ? entriesById.get(slot.entry_id) : null))
				.filter((entry) => entry && isLive(entry));

		if (!statsEntries.length) {
			statsSlot.replaceChildren();
		}
		else if (!statsSlot.contains(valueOpen)) {
			statsSlot.replaceChildren(valueOpen);
		}

		drawValue();
	}

	function draw() {
		title.textContent = binder.name;
		document.title = `${binder.name} | Card Tracker`;
		// The grid and the page count are in the caption over the pages
		// (js/binder-spread.js); a list binder still says what it is made
		// from and in what order.
		meta.textContent = listMode ? listMeta() : '';
		meta.hidden = !listMode;
		notes.textContent = binder.notes || '';
		notes.hidden = !binder.notes;
		body.style.setProperty('--cover', isHex(binder.cover_color) ? binder.cover_color : DEFAULT_COVER);
		body.style.setProperty('--cover-text', coverTextColor(isHex(binder.cover_color) ? binder.cover_color : DEFAULT_COVER));

		if (!source.readOnly) {
			const loose = unplaced(data.cards.filter(isLive), data.binders).length;

			unplacedLink.textContent = `${plural(loose, 'owned copy', 'owned copies')} not in any binder`;
			unplacedLink.hidden = listMode;
			addTrayButton.hidden = listMode;
			layoutButton.hidden = listMode;
			convertButton.hidden = listMode;
			refreshButton.hidden = !listMode;
			fill.show(listMode ? 0 : binderStats(binder, placed).wanted);
		}

		drawPage();
		drawTray();
		drawHand();
		drawStats();
	}

	async function load() {
		try {
			data = await source.load();
			index = await cardIndex();
			onSale = !source.readOnly && shopOwnerKnown() === true
				? new Set(copyState(data.doc, {cards: data.cards}).groups.filter((group) => group.price !== null).flatMap(listedOf).map((entry) => entry.id))
				: new Set();
		}
		catch (err) {
			body.replaceChildren(failure(err, source.readOnly));

			return;
		}

		if (!alive) {
			return;
		}

		binder = shownList(liveBinders(data.binders).find((item) => item.id === id) || null);

		if (!binder) {
			if (spread) {
				spread.destroy();
				spread = null;
			}

			body.replaceChildren(h('div', {class: 'notice', role: 'alert'}, h('p', null, source.readOnly
				? 'This binder is not there any more.'
				: 'This binder is not on this phone. It may have been deleted.')));

			return;
		}

		placed = placements(data.binders);
		entriesById = new Map(data.cards.map((entry) => [entry.id, entry]));
		listMode = isGenerated(binder);
		picks = listMode ? picksOf(data.picks, binder.id) : new Map();
		skips = listMode ? skipsOf(data.picks, binder.id) : new Map();
		claims = listMode ? claimIndex(copyClaims(data.doc || {binders: data.binders, binder_picks: data.picks, cards: data.cards})) : new Map();
		sweepOnce(source);

		if (!body.contains(spreadHolder)) {
			// replaceChildren prints a null argument as "null", and a family
			// member's binder leaves several parts out.
			body.replaceChildren(...[
				h('div', {class: 'binder-head'}, h('div', {class: 'binder-title-row'}, title, statsSlot), meta, notes),
				listNote,
				arrangeBar,
				spreadHolder,
				summary,
				leftOut,
				emptyHint,
				unplacedLink,
				source.readOnly
					? h('div', {class: 'actions'}, shareButton, historyButton)
					: h('div', {class: 'actions'},
						shareButton,
						historyButton,
						refreshButton,
						fill.button,
						addTrayButton,
						layoutButton,
						convertButton,
						printButton,
						checklistLink,
						h('button', {id: 'edit-binder', onclick: openEditor, type: 'button'}, 'Edit binder'),
						h('button', {id: 'binder-cover-image', onclick: () => pickCoverImage({binder}), type: 'button'}, 'Cover image'),
						h('button', {class: 'danger', id: 'delete-binder', onclick: remove, type: 'button'}, 'Delete binder')
					),
				fill ? fill.box : null,
				editor,
			].filter(Boolean));
		}

		draw();

		if (listMode) {
			startList();
		}

		openAskedPocket();
		showMark();
	}

	// The pocket History asked for (MARK_PARAM), once the pages are drawn:
	// the address drops the parameter, a phone held upright opens the page
	// at full size (a spread seen small takes no taps), the page scrolls to
	// the pocket, and the mark goes after MARK_MS. Pockets drawn meanwhile
	// carry it (markClass).
	function showMark() {
		if (!Number.isInteger(askedMark) || !marked || !binder || !spread) {
			return;
		}

		askedMark = null;

		const params = new URLSearchParams(window.location.search);

		params.delete(MARK_PARAM);

		const search = params.toString();

		history.replaceState(history.state, '', `${window.location.pathname}${search ? `?${search}` : ''}${window.location.hash}`);

		if (marked.page > binder.page_count || marked.position > binder.rows * binder.cols) {
			marked = null;

			return;
		}

		if (window.matchMedia && window.matchMedia(OVERVIEW_QUERY).matches && !spread.state().zoom) {
			spread.zoom(marked.page);
		}

		requestAnimationFrame(() => {
			const node = alive && spread && [...spread.element.querySelectorAll('.pocket-found')].find((one) => one.getClientRects().length > 0);

			if (node) {
				node.scrollIntoView({block: 'center', inline: 'nearest'});
			}
		});
		clearTimeout(markTimer);
		markTimer = setTimeout(() => {
			marked = null;

			if (spread) {
				for (const node of spread.element.querySelectorAll('.pocket-found')) {
					node.classList.remove('pocket-found');
				}
			}
		}, MARK_MS);
	}

	// History (Eric, 2026-12-09, DESIGN.md section 11): this binder's cards
	// by the day they were added, newest first. From the document and the
	// stored layout, so it works offline and on a family member's binder.
	// A tap on a row opens the binder on its page with its pocket marked
	// (showMark).
	function openHistory() {
		if (!binder || !data) {
			return;
		}

		const cardOf = (entry) => {
			const record = index.get(`${entry.catalog || 'international'}|${entry.card_id}`);
			const dexIds = (record && record.dex_ids) || [];

			return {dexIds, form: copyForm(entry, index, dexIds.length ? dexIds : null)};
		};
		const found = binderHistory(binder, data.doc || {binders: data.binders, binder_picks: data.picks, cards: data.cards}, {cardOf});

		openHistorySheet({
			binder,
			history: found,
			route: (row) => historyRoute(source.base, binder.id, row),
			rowOf: (row) => {
				const entry = entriesById.get(row.entryId);
				const info = entryInfo(entry, index, viewing);

				return {art: cardArt(info, info.image), meta: [info.setName, info.number ? `#${info.number}` : null].filter(Boolean).join(' · '), name: info.shown};
			},
			versions: listMode,
		});
	}

	function openAskedPocket() {
		const position = askedPocket;

		if (!Number.isInteger(position)) {
			return;
		}

		askedPocket = null;

		const params = new URLSearchParams(window.location.search);

		params.delete(POCKET_PARAM);

		const search = params.toString();

		history.replaceState(history.state, '', `${window.location.pathname}${search ? `?${search}` : ''}${window.location.hash}`);

		const page = Math.min(Math.max(1, Number.parseInt(pageParam, 10) || 1), binder.page_count);

		if (listMode && !source.readOnly && position >= 1 && position <= binder.rows * binder.cols) {
			openListSheet(page, position, {remove: true});
		}
	}

	// One pocket of the open page as the picture draws it, read from the
	// pocket on screen, whose art has already loaded (a photo filled in
	// late, a family member's photo, an English stand-in): its kind, the
	// card's name for a card back, and its image when one shows. A page
	// both in the spread and zoomed is drawn twice; either copy will do.
	function pocketShown(pg, position) {
		const nodes = [...spread.element.querySelectorAll(`.pocket[data-page="${pg}"][data-position="${position}"]`)];
		const shown = (node) => {
			const img = node.querySelector('img:not(.flag)');

			return img && img.complete && img.naturalWidth > 0 ? img : null;
		};
		const node = nodes.find(shown) || nodes[0] || null;

		if (!node) {
			return {kind: 'open', name: '', src: null};
		}

		const img = shown(node);
		const back = node.querySelector('.card-back-name');

		return {
			kind: node.dataset.kind || 'open',
			name: back ? back.textContent : (img && img.alt) || '',
			src: img ? img.currentSrc || img.src : null,
		};
	}

	async function sharePage() {
		if (!spread || !binder || shareButton.disabled) {
			return;
		}

		const color = isHex(binder.cover_color) ? binder.cover_color : DEFAULT_COVER;
		const pages = spread.pages().map((pg) => ({
			page: pg,
			pockets: Array.from({length: binder.rows * binder.cols}, (_, i) => pocketShown(pg, i + 1)),
		}));

		shareButton.disabled = true;
		shareButton.textContent = 'Making the image';

		try {
			const share = await import('./share-image.js');

			await share.sharePages({cols: binder.cols, color, name: binder.name, rows: binder.rows, textColor: coverTextColor(color)}, pages, {notify: toast});
		}
		catch (err) {
			toast(`The image was not made. ${errorText(err)}`);
		}
		finally {
			shareButton.disabled = false;
			shareButton.textContent = 'Share page';
		}
	}

	function openEditor() {
		if (listMode) {
			openListEditor().catch((err) => showError('Could not open the editor.', err));

			return;
		}

		editor.replaceChildren(binderForm({
			binder,
			onCancel: () => editor.replaceChildren(),
			onSubmit: async (fields) => {
				let mode = 'auto';

				if (resizeMatters(binder, planResize(binder, fields, {placed}))) {
					mode = await askResize(fields);

					if (!mode) {
						return false;
					}
				}

				await updateBinder(binder.id, fields, {mode});
				editor.replaceChildren();

				return true;
			},
			placed,
		}));
		editor.scrollIntoView({block: 'start'});
	}

	// The preview before a resize is saved, in the app's own sheet: the
	// first page after the change, what happens to the pockets, and the two
	// ways to do it (the rule, or everything into the tray). Resolves "auto",
	// "tray", or null for Cancel.
	function askResize(fields) {
		const box = h('dialog', {'aria-labelledby': 'resize-title', class: 'pocket-sheet resize-sheet', id: 'resize-sheet'});
		const lines = h('div', {'aria-live': 'polite', class: 'resize-lines', id: 'resize-lines'});
		const preview = h('div', {class: 'resize-preview', id: 'resize-preview'});
		const choice = h('div', {'aria-label': 'How to resize', class: 'resize-choice', role: 'radiogroup'},
			h('label', null, h('input', {checked: true, id: 'resize-auto', name: 'resize-mode', type: 'radio', value: 'auto'}), h('span', null, 'Arrange automatically')),
			h('label', null, h('input', {id: 'resize-tray', name: 'resize-mode', type: 'radio', value: 'tray'}), h('span', null, 'Empty into the tray and arrange by hand'))
		);
		const cancel = h('button', {id: 'resize-cancel', type: 'button'}, 'Cancel');
		const save = h('button', {class: 'primary', id: 'resize-save', type: 'button'}, 'Save');
		const mode = () => choice.querySelector('input:checked').value;

		function draw() {
			const plan = planResize(binder, fields, {mode: mode(), placed});
			const shape = {cols: fields.cols, rows: fields.rows};
			const first = new Map(plan.slots.filter((slot) => slot.page === 1).map((slot) => [slot.position, slot]));
			const cells = [];

			for (let position = 1; position <= fields.rows * fields.cols; position++) {
				const content = pocketContent(first.get(position) || null);

				cells.push(h('div', {'aria-label': content.label, class: `pocket pocket-${content.kind}`, 'data-kind': content.kind, role: 'img'}, content.kind === 'open' ? '' : content.node));
			}

			lines.replaceChildren(...resizeLines(binder, plan).map((line) => h('p', null, line)));
			preview.replaceChildren(
				h('p', {class: 'field-label'}, `Page 1 after the change, ${shape.rows} × ${shape.cols}`),
				h('div', {class: 'resize-page', style: `--rz-cols: ${shape.cols}`}, cells)
			);
		}

		return new Promise((resolve) => {
			const finish = (value) => {
				if (box.open) {
					box.close();
				}

				box.remove();
				resolve(value);
			};

			choice.addEventListener('change', draw);
			cancel.addEventListener('click', () => finish(null));
			save.addEventListener('click', () => finish(mode()));
			box.addEventListener('cancel', (event) => {
				event.preventDefault();
				finish(null);
			});
			closeOnBackdrop(box, () => finish(null), {dirty: true});
			closeResize = () => finish(null);
			box.append(
				h('div', {class: 'sheet-head'}, h('h3', {id: 'resize-title'}, `Change the size of ${binder.name}?`)),
				h('p', {class: 'muted'}, `New size: ${fields.rows} × ${fields.cols}, ${plural(fields.page_count, 'page', 'pages')}.`),
				choice,
				lines,
				preview,
				h('div', {class: 'button-row'}, cancel, save)
			);
			draw();
			root.append(box);
			box.showModal();
			save.focus();
		});
	}

	// Deleted at once, with Undo on a toast that brings the binder back as it
	// was: its pockets, tray, cover, and place (Eric, 2026-10-06).
	async function remove() {
		const deleting = binder;
		let undone = false;

		try {
			await deleteBinder(deleting.id);
		}
		catch (err) {
			showError('Could not delete the binder.', err);

			return;
		}

		// Its cover image leaves the bucket too: queued, so offline it goes
		// when there is signal, and the bucket file waits out a grace period
		// that a binder brought back cancels. Never waited on, and never an
		// error here. A cover not uploaded yet lives only on this phone, so
		// it waits for Undo to run out first.
		const cover = coverImageOf(deleting);

		if (cover && !cover.path) {
			setTimeout(() => {
				if (!undone) {
					dropBinderCover(deleting);
				}
			}, UNDO_MS + 1000);
		}
		else {
			dropBinderCover(deleting);
		}

		go('binders');
		toast(`Deleted ${deleting.name}.`, {
			action: () => {
				undone = true;
				restoreBinder(deleting.id).catch((err) => toast(`Could not bring it back. ${errorText(err)}`));
			},
			actionLabel: 'Undo',
			timeout: UNDO_MS,
		});
	}

	// ---------------------------------------------- a binder from a list
	//
	// The pockets follow the binder's last layout (snapshot keys), one per
	// Pokémon or card. Each shows the copy picked by hand, else the default
	// the last refresh chose, else the default now; a count when more copies
	// fit; a faded placeholder with Add to wishlist when none is owned.
	// Opening the binder reads its list again and saves what changed
	// (refreshList), which is also the Refresh button.

	const listKeys = () => (binder && binder.snapshot && Array.isArray(binder.snapshot.keys) ? binder.snapshot.keys : []);

	// A layout worked out here but not saved on opening (planRefresh
	// languageOnly or editsOnly: an older phone saved the stored one and
	// would put it back), shown in its place while the stored one is the
	// same.
	function shownList(stored) {
		const held = gen.held;

		if (!stored || !held || !isGenerated(stored) || !stored.snapshot || stored.snapshot.at !== held.at) {
			return stored;
		}

		return {...stored, page_count: held.page_count, snapshot: held.snapshot};
	}

	const liveEntry = (id) => {
		const entry = id ? entriesById.get(id) : null;

		return entry && isLive(entry) ? entry : null;
	};

	// The item for a key when the list has not been read: its name and
	// picture from the Pokémon names or the card index.
	function fallbackItem(key) {
		const parsed = parseKey(key);

		// The pocket's own key, a second list's count included (pocketKey).
		if (parsed && parsed.kind === 'pokemon') {
			const item = pokemonItem(parsed.dex, gen.names || []);

			return {...item, key, ...(parsed.form ? {form: parsed.form, name: formName(item.name, parsed.form)} : {})};
		}

		return cardItem(key, index, {});
	}

	// Pocket i's state: {key, item, shown: {entry, picked} | null, count},
	// or null past the last pocket.
	// keys and shown: a layout other than the one on screen (the refresh just
	// worked out, for the "New in" dialog).
	function listState(i, {keys = listKeys(), shown: shownMap} = {}) {
		const key = keys[i];

		if (!key) {
			return null;
		}

		// Read only past the key check: a binder not laid out yet has no
		// snapshot, and no keys either.
		const map = shownMap === undefined ? (binder.snapshot && binder.snapshot.shown) : shownMap;
		const skipped = skips.get(key);
		const stored = (map || {})[key] || null;
		const pick = picks.get(key) || null;
		const item = gen.items && gen.items.get(key);

		const pocket = {age: binder.created_at, binderId: binder.id, index: i, key};

		if (item) {
			return {copies: item.copies.length, count: distinctCards(item.copies), item, key, shown: shownCopy(item, {pick, rankOf: gen.rankOf, skipped, stored, taken: takenFor(claims, item.copies, pocket)})};
		}

		// Not read yet, or a family member's binder: the pick or the stored
		// default, while that copy is still owned, not skipped there, and not
		// in use where it outranks this pocket.
		const storedEntry = liveEntry(stored);
		const usable = storedEntry && !(skipped && skipped.has(stored)) && !takenFor(claims, [storedEntry], pocket).size;
		const entry = liveEntry(pick) || (usable ? storedEntry : null);

		return {count: 0, item: fallbackItem(key), key, shown: entry ? {entry, picked: Boolean(liveEntry(pick))} : null};
	}

	// The copies shown, in pocket order.
	const listShown = () => listKeys().map((key, i) => listState(i)).filter((state) => state && state.shown).map((state) => state.shown.entry);

	// The list of that kind a pocket's item comes from, while it is not
	// deleted: its own list in a binder of several (item.list,
	// js/binder-rules.js joinListItems), else the first of that kind.
	function itemSource(item, kind) {
		const lists = sourceEntries(binder.rule, data.doc || {});
		const own = item && Number.isInteger(item.list) ? lists[item.list] : null;
		const found = own && own.source.kind === kind ? own : (own ? null : lists.find((one) => one.source.kind === kind));

		return found ? found.entry : null;
	}

	function listMeta() {
		const orderNames = {dex: 'Pokédex order', name: 'name order', release: 'newest set first', set: 'set order'};
		const doc = data.doc || {};
		// Every list, joined with " + " (sourceText).
		const what = sourcesOf(binder.rule).some((one) => one.kind === 'filter') ? sourceText(binder.rule, doc, filterLabels(doc, index)) : sourceText(binder.rule, doc);

		return `${what}, ${orderNames[binder.rule.order] || binder.rule.order}`;
	}

	// One pocket's look, from its state (listState).
	function listPocketContent(state) {
		if (!state) {
			return {kind: 'open', label: 'Empty', node: h('span', {'aria-hidden': 'true', class: 'pocket-plus'}, '')};
		}

		const {count, copies = count, item, shown} = state;

		if (shown) {
			const {entry, picked} = shown;
			const info = entryInfo(entry, index, viewing);
			// count: the different cards that fit, not the copies ("3 cards
			// fit, 6 copies"; one card with spares, "4 copies").
			const fit = [count > 1 ? `${count} cards fit` : null, copies > count ? `${copies} copies` : null].filter(Boolean).join(', ');
			const frame = artOf(entry, info, (src) => tileArt({count, countLabel: fit || null, finish: entryFinish(entry), info, languages: [entry.language], src, viewing}), recordsShown());
			const extra = [fit || null, picked ? 'picked by hand' : null].filter(Boolean).join(', ');

			return {info, item, kind: 'card', label: `${item.name}: ${info.shown}, ${languageLabel(entry.language)}${extra ? `, ${extra}` : ''}${saleWords(entry.id)}`, node: withSaleBadge(frame, entry.id)};
		}

		const info = item.kind === 'pokemon'
			? {image: item.image, name: item.name, number: String(item.dex).padStart(3, '0'), setName: null}
			: wantInfo({card_id: item.cardId, catalog: item.catalog, image: item.image, name: item.name}, index, viewing);
		// Copies fit but none shows: each is kept out of this pocket ("Not
		// this copy here") or held by another binder, so it keeps its
		// placeholder; the label names both (QA collection 8).
		const keptOut = count > 0;
		const want = (src) => h('div', {class: 'art-wrap'}, cardArt(info, src), h('span', {class: 'pocket-tag'}, keptOut ? 'Placeholder' : 'Want'));

		return {
			info,
			item,
			kind: 'want',
			label: `${item.kind === 'pokemon' ? `${item.number} ${item.name}` : info.shown}, ${keptOut ? 'placeholder: your copies are elsewhere, kept out or in another binder' : 'not owned yet'}`,
			// A Pokémon's pocket shows its picture; a card's, its main image.
			node: item.kind === 'pokemon' ? want(item.image) : artOf(cardTarget({card_id: item.cardId, catalog: item.catalog}), info, want, recordsShown()),
		};
	}

	function listPocket(pg, position) {
		const i = indexAt(pg, position, binder.rows, binder.cols);
		const state = listState(i);
		const content = listPocketContent(state);
		const attrs = {
			'aria-label': `Page ${pg}, pocket ${position}: ${content.label}`,
			class: `pocket pocket-${content.kind}${markClass(pg, position)}`,
			'data-item': state ? state.item.kind : null,
			'data-key': state ? state.key : null,
			'data-kind': content.kind,
			'data-page': pg,
			'data-picked': state && state.shown && state.shown.picked ? 'true' : null,
			'data-position': position,
		};

		// An empty pocket: inserted, left empty, or after the list. Your own
		// binder's opens Add a card here, Remove this empty pocket, and the
		// inserts (Eric, 2026-11-24).
		if (!state) {
			return source.readOnly || !binder.snapshot
				? h('div', attrs, content.node)
				: h('button', {...attrs, onclick: () => openListEmptySheet(pg, position), type: 'button'}, content.node);
		}

		// A copy shown comes out of its pocket (viewListPocket); a pocket
		// with none opens the sheet, read only nothing.
		if (state.shown) {
			return h('button', {...attrs, onclick: (event) => viewListPocket(pg, position, event.currentTarget), type: 'button'}, content.node);
		}

		if (!source.readOnly) {
			return h('button', {...attrs, onclick: () => openListSheet(pg, position), type: 'button'}, content.node);
		}

		return h('div', attrs, content.node);
	}

	function drawListSummary() {
		const pages = spread.pages();
		const per = binder.rows * binder.cols;
		const keys = listKeys();
		const where = pages.length > 1 ? `Pages ${pages[0]} and ${pages[1]}` : `Page ${pages[0]}`;
		let filled = 0;
		let owned = 0;

		keys.forEach((key, i) => {
			const state = listState(i);

			if (state && state.shown) {
				owned++;

				if (pages.includes(Math.floor(i / per) + 1)) {
					filled++;
				}
			}
		});

		if (emptyHint) {
			emptyHint.hidden = keys.length > 0;
			emptyText.textContent = 'No cards fit this list yet. Edit binder to choose another list, or scan new cards.';
		}

		offerCardList(listShown().map((entry) => entryInfo(entry, index, viewing).route), binder.name);
		summary.textContent = `${where} of ${binder.page_count}: ${filled} of ${per * pages.length} pockets filled. ${formatCount(owned)} of ${plural(keys.filter(Boolean).length, 'pocket', 'pockets')} with a card you own.`;
		drawLeftOut();
		fillListRecords(pages).catch(() => {});
	}

	// Names and pictures for the cards on the pages shown that the phone has
	// no record for (a family member's, or a goal's cards not owned).
	async function fillListRecords(pages) {
		const per = binder.rows * binder.cols;
		const items = [];

		listKeys().forEach((key, i) => {
			if (!pages.includes(Math.floor(i / per) + 1)) {
				return;
			}

			const state = listState(i);
			const entry = state && state.shown && state.shown.entry;
			const parsed = parseKey(key);

			if (entry) {
				items.push({cardId: entry.card_id, catalog: entry.catalog});
			}
			else if (parsed && parsed.kind === 'card' && !(gen.items && gen.items.get(key) && gen.items.get(key).image)) {
				items.push({cardId: parsed.cardId, catalog: parsed.catalog});
			}
		});

		const shown = pages.join(',');
		const filled = await fillRecords(items, index, () => alive);

		if (filled && alive) {
			index = filled;

			if (spread && spread.pages().join(',') === shown) {
				drawPage();
			}
		}
	}

	function showListNote(text) {
		listNote.textContent = text;
		listNote.hidden = !text;
	}

	const nameOfKey = (key) => ((gen.items && gen.items.get(key)) || fallbackItem(key)).name;

	// Once a screen: the Pokémon names for the placeholders, and for your
	// own binder, a read of its list (refreshList). Again when another phone
	// changed the rule since.
	function startList() {
		if (!gen.started) {
			gen.started = true;

			if (listKeys().some((key) => key.startsWith('dex:'))) {
				pokemonNames().then((names) => {
					gen.names = names;

					if (alive && listMode) {
						drawPage();
					}
				}).catch(() => {});
			}

			if (!source.readOnly) {
				gen.busy = refreshList();
				// From the stored layout, not waiting on the list's read past
				// NEWS_WAIT_MS: a refresh that settles sooner (online, the
				// whole list read) shows it on the layout it saved, so a
				// pocket the list just added has its page right.
				showNews({after: gen.busy}).catch(() => {});
			}

			return;
		}

		if (!source.readOnly && !gen.busy && binder.snapshot && binder.snapshot.rule_key !== ruleKey(binder.rule)) {
			gen.busy = refreshList();
		}
	}

	// Reads the list again: new pockets for cards added to it, pockets gone
	// for cards that left, owned cards filled in, pockets emptied, and
	// defaults moved to the best copy, picks kept (planRefresh). Saves only
	// what changed, and says it. manual: the Refresh button, which also asks
	// again what a failed download put off (force). On opening, a layout
	// that differs from the stored one only by the list's languages, which
	// a v56 phone would put back on its next opening, is shown but neither
	// saved nor told (planRefresh languageOnly); Refresh saves it.
	// quiet: no line about what changed, for a layout saved after Not this
	// copy here, where the pocket emptied on purpose.
	async function refreshList({force = false, manual = false, quiet = false} = {}) {
		if (source.readOnly || !binder || !listMode) {
			return;
		}

		const binderId = binder.id;

		if (manual) {
			refreshButton.disabled = true;
			showListNote('Reading the list again…');
		}

		try {
			const doc = await loadDocument();
			let loaded = await loadRuleItems(binder.rule, doc, {fillNames: (cards, from) => fillRecords(cards, from, () => alive), force, index, isAlive: () => alive, readDex: true, storedKeys: (binder.snapshot && binder.snapshot.keys) || []});

			if (!alive || !binder || binder.id !== binderId) {
				return;
			}

			index = loaded.index || index;
			loaded = withExtras(loaded, liveBinders(doc.binders).find((item) => item.id === binderId) || binder, doc, index);

			if (loaded.gone) {
				gen.gone = true;
				showListNote('The list this binder was made from was deleted. Its pages stay as they were; Edit binder to choose another list.');

				return;
			}

			if (loaded.partial && !loaded.items.length) {
				showListNote(manual ? `The list's cards could not be read${navigator.onLine ? '' : ' offline'}. The pages stay as they were.` : '');

				return;
			}

			// Against the binder as saved, not a layout shown in its place.
			const stored = liveBinders(doc.binders).find((item) => item.id === binderId) || binder;

			// Part of the list read (a goal's catalog or sets not on the
			// phone): a layout from it would remove the pockets of the cards
			// not read and move the rest, so the pages stay as stored, on
			// opening and on Refresh, and nothing is saved until the whole
			// list is read. The pockets read show their copies now. A binder
			// that keeps its pockets in place goes on through sets not read
			// while no card new to it is undated (layoutWaits), saying so.
			if (layoutWaits(stored, loaded)) {
				gen.items = new Map(loaded.items.map((item) => [item.key, item]));
				gen.loaded = null;
				gen.partial = true;
				gen.held = null;
				gen.rankOf = await rankerFor(itemCopies(loaded.items));

				if (!alive || binder.id !== binderId) {
					return;
				}

				showListNote(`${gapText(loaded.gaps, {online: navigator.onLine})} The pages stay as they were until the whole list can be read${navigator.onLine ? '' : ' with a connection'}.`);
				draw();

				return;
			}

			const liveIds = new Set([...entriesById.values()].filter(isLive).map((entry) => entry.id));
			// The picks and skips as the document has them now, so a skip just
			// saved counts before the screen has read it back.
			const {plan, rankOf} = await planLayout(stored, loaded, {claims: copyClaims(doc), liveIds, picks: picksOf(doc.binder_picks, binderId), skips: skipsOf(doc.binder_picks, binderId)});

			if (!alive || binder.id !== binderId) {
				return;
			}

			gen.items = new Map(loaded.items.map((item) => [item.key, item]));
			gen.loaded = loaded;
			gen.rankOf = rankOf;
			gen.partial = loaded.partial;

			const held = (plan.languageOnly || plan.editsOnly || plan.formsOnly) && !manual;
			const text = held ? '' : refreshText(plan, nameOfKey);
			const partly = `${loaded.partial ? ' Some cards could not be checked yet; their pockets stay as they were.' : ''}${loaded.incomplete ? ` ${gapText(loaded.gaps, {online: navigator.onLine})}` : ''}`;

			if (!quiet) {
				showListNote(text ? `${text}${partly}` : manual || loaded.incomplete ? `Up to date.${partly}` : '');
			}

			// A hand pick whose copy now has its own form pocket goes with it
			// (planRefresh movedPicks), so the copy shows there.
			for (const move of plan.movedPicks || []) {
				await setPocketPick(binderId, move.to, move.entryId);
				await setPocketPick(binderId, move.from, null);
			}

			if (plan.changed && !held) {
				gen.held = null;
				await saveRefresh(binderId, plan);
			}
			else {
				const at = stored.snapshot && stored.snapshot.at;

				gen.held = plan.changed ? {at, page_count: plan.page_count, snapshot: {...plan.snapshot, at}} : null;
				binder = shownList(binder);
				draw();
			}

			// A binder that had no layout on opening: what is new now that it
			// has one. Shown on opening otherwise (newsDone), so never twice.
			if (alive && binder && binder.id === binderId) {
				showNews().catch(() => {});
			}
		}
		catch (err) {
			if (manual) {
				showListNote('');
				showError('Could not refresh the binder.', err);
			}
		}
		finally {
			gen.busy = null;

			if (refreshButton) {
				refreshButton.disabled = false;
			}
		}
	}

	// "New in <binder> since you last looked" (Eric, 2026-12-05): the copies
	// added since the binder's seen_at that its pockets show (Main) or hold
	// among their other versions, once a screen. Worked out from the
	// document and the binder's stored layout (binderAdditions, as the
	// scanner's saved line does), with no network read, so it shows on
	// opening whether the list's refresh reads all, part, or none of the
	// list, offline included (v153: a checklist counting several languages
	// often reads only part, and the dialog never came). A copy that needs a
	// pocket the stored layout does not have yet (pocketFor -1) is not
	// listed; the refresh that adds the pocket shows it in place. Closing it
	// marks the binder seen up to when it opened, on every device (seen_at
	// merges max-wins). A binder never marked seen (made on an older app, or
	// before this phone's first run) is marked seen now, with no dialog, so
	// nobody is shown every copy they own. Nothing new: no dialog and no
	// save. A binder not laid out yet waits for the refresh that lays it out.
	const NEWS_WAIT_MS = 3000;

	async function showNews({after = null} = {}) {
		if (gen.newsDone || source.readOnly || !binder || !listMode) {
			return;
		}

		const binderId = binder.id;

		if (after) {
			await Promise.race([after.catch(() => {}), new Promise((resolve) => setTimeout(resolve, NEWS_WAIT_MS))]);
		}
		const openedAt = nowIso();
		const doc = await loadDocument();
		const stored = liveBinders(doc.binders).find((item) => item.id === binderId);

		if (gen.newsDone || !alive || !binder || binder.id !== binderId || !stored || !stored.snapshot || !Array.isArray(stored.snapshot.keys)) {
			return;
		}

		gen.newsDone = true;

		if (!stored.seen_at) {
			markBindersSeen([binderId], openedAt).catch(() => {});

			return;
		}

		const since = Date.parse(stored.seen_at);
		const ids = (doc.cards || []).filter((entry) => isLive(entry) && Date.parse(entry.created_at) > since).map((entry) => entry.id);

		if (!ids.length) {
			return;
		}

		// The card facts the way js/placeholder-fill.js additionsNow reads them.
		const facts = await cardIndex().catch(() => index);
		const cardOf = (entry) => {
			const record = facts.get(`${entry.catalog || 'international'}|${entry.card_id}`);
			const dexIds = (record && record.dex_ids) || [];

			return {dexIds, form: copyForm(entry, facts, dexIds.length ? dexIds : null)};
		};
		const [group] = binderAdditions([stored], doc, ids, {cardOf});

		if (!group) {
			return;
		}

		if (!gen.names && stored.snapshot.keys.some((key) => key && key.startsWith('dex:'))) {
			gen.names = await pokemonNames().catch(() => null);
		}

		if (!alive || !binder || binder.id !== binderId) {
			return;
		}

		const byId = new Map(doc.cards.map((entry) => [entry.id, entry]));
		// Each new main card can be taken back from here (Eric, 2026-12-17).
		const undos = mainUndos([group], doc, cardOf);
		const row = ({entryId, key, main, page}) => {
			const item = (gen.items && gen.items.get(key)) || fallbackItem(key);

			return {
				name: entryInfo(byId.get(entryId), facts, viewing).shown,
				undo: main ? undos.get(`${binderId}|${entryId}`) || null : null,
				where: `${item.kind === 'pokemon' ? `${item.number} ${item.name}` : item.name}, page ${page}`,
			};
		};

		openNewsSheet({
			groups: [{binderId, main: group.items.filter((item) => item.main).map(row), name: binder.name, other: group.items.filter((item) => !item.main).map(row)}],
			heads: false,
			onClose: () => markBindersSeen([binderId], openedAt).catch(() => {}),
			title: `New in ${binder.name} since you last looked`,
		});
	}

	// The sheet for one pocket: every owned copy that fits, as pictures, to
	// pick the one shown (the pick sticks through refreshes), or for a card
	// not owned, Add to wishlist.
	// move or remove: open on Move to... or Remove from this binder.
	function openListSheet(page, position, {move = false, remove = false} = {}) {
		const i = indexAt(page, position, binder.rows, binder.cols);
		const message = h('p', {'aria-live': 'polite', class: 'form-error'});
		const body = h('div', {class: 'list-sheet', id: 'list-sheet'});
		let panel = move ? 'move' : remove ? 'remove' : null;

		function fill() {
			const state = listState(i);

			if (!state) {
				closeSheet();

				return;
			}

			if (panel) {
				sheet.querySelector('#sheet-title').textContent = state.item.kind === 'pokemon' ? `${state.item.number} ${itemName(state.item)}` : itemName(state.item);
				const shown = panel === 'move' ? listMovePanel(i, state) : listRemovePanel(state);

				shown.hidden = false;
				body.replaceChildren(shown);
				body.querySelector(panel === 'move' ? '#move-end' : '#remove-shift').focus();

				return;
			}

			const {item, key, shown} = state;
			// A pocket the list could not read this time (incomplete) shows
			// its stored copy, which is still owned, as its own.
			const copies = gen.items && gen.items.get(key) ? [...gen.items.get(key).copies] : shown ? [shown.entry] : [];
			const parts = [];

			sheet.querySelector('#sheet-title').textContent = item.kind === 'pokemon' ? `${item.number} ${itemName(item)}` : itemName(item);
			readPrintings(fill, () => sheet.open && body.isConnected);

			if (!gen.items) {
				parts.push(h('p', {class: 'muted', id: 'list-sheet-wait'}, 'Reading your cards for this list…'));
				(gen.busy || Promise.resolve()).then(() => {
					if (alive && sheet.open && body.isConnected) {
						fill();
					}
				});
			}

			const skippedHere = skips.get(key) || new Set();
			// Copies a pocket above this one holds (copies in use elsewhere).
			const takenHere = takenFor(claims, copies, {age: binder.created_at, binderId: binder.id, index: i, key});

			if (copies.length) {
				const fallback = shownCopy({copies}, {rankOf: gen.rankOf, skipped: skippedHere, stored: (binder.snapshot.shown || {})[key], taken: takenHere});
				const defaultId = fallback ? fallback.entry.id : null;

				copies.sort((a, b) => (Number(b.id === defaultId) - Number(a.id === defaultId)) || String(b.created_at).localeCompare(String(a.created_at)));

				// One tile per card, not per copy (Eric, 2026-11-25): its
				// copies are its ×N and its finishes, and a tap shows the copy
				// that stands for it.
				const groups = cardGroups(copies);

				parts.push(h('p', {class: 'muted', id: 'list-sheet-count'}, !shown
					? 'No copy shows here: the pocket keeps its placeholder. A copy you get later fills it. Tap a card to show it here anyway.'
					: groups.length > 1
						? `${plural(groups.length, 'card fits', 'cards fit')} this pocket. Tap the one to show here.`
						: copies.length > 1 ? 'Your card for this pocket.' : 'Your copy for this pocket.'));
				parts.push(h('div', {class: 'pick-grid', id: 'list-copies'}, groups.map((group) => {
					const entry = groupFace(group, {rankOf: gen.rankOf, shownId: shown ? shown.entry.id : null, skipped: skippedHere, taken: takenHere});
					const info = entryInfo(entry, index, viewing);
					const current = Boolean(shown) && shown.entry.id === entry.id;
					const where = locate(data.binders, entry.id);

					return h('button', {
						'aria-pressed': String(current),
						class: 'pick list-copy',
						'data-copies': group.length > 1 ? String(group.length) : null,
						'data-entry': entry.id,
						onclick: () => (current && shown.picked ? closeSheet() : act(() => setPocketPick(binder.id, key, entry.id), 'Could not pick the copy.')),
						type: 'button',
					},
					artOf(entry, info, (src) => tileArt({count: group.length, finish: copyFinish(entry), finishes: group.length > 1 ? group.map(copyFinish) : null, info, languages: [entry.language], src})),
					h('span', {class: 'tile-name'}, info.shown),
					h('span', {class: 'tile-meta'}, [languageLabel(entry.language), entry.condition, entry.storage].filter(Boolean).join(' · ')),
					group.some((copy) => copy.id === defaultId) ? h('span', {class: 'tile-meta list-default-tag'}, 'Default') : null,
					group.every((copy) => skippedHere.has(copy.id)) ? h('span', {class: 'tile-meta list-skipped-tag'}, 'Not shown here') : null,
					where ? h('span', {class: 'tile-meta pick-where'}, `In ${where.binder_name}, p${where.page}`) : inUseTag(takenHere.get(entry.id)));
				})));

				const actions = [];

				if (shown && shown.picked) {
					actions.push(h('button', {id: 'list-use-default', onclick: () => act(() => setPocketPick(binder.id, key, null), 'Could not save the pocket.'), type: 'button'}, 'Show the default again'));
				}

				// Not this copy here (Eric, 2026-11-24): the next best copy shows,
				// else the placeholder, and Cyndaquil stays on the list.
				if (shown) {
					actions.push(h('button', {id: 'list-skip', onclick: () => act(() => skipCopies(key, itemName(item), [shown.entry.id]), 'Could not save the pocket.'), type: 'button'}, 'Not this copy here'));
				}

				if (skippedHere.size) {
					actions.push(h('button', {id: 'list-unskip', onclick: () => act(() => unskipCopies(key, [...skippedHere]), 'Could not save the pocket.'), type: 'button'}, skippedHere.size === 1 ? 'Show the skipped copy here again' : `Show the ${skippedHere.size} skipped copies here again`));
				}

				if (shown) {
					actions.push(link(entryInfo(shown.entry, index, viewing).route, {class: 'button', onclick: closeSheet}, 'Open card'));
				}

				if (shown && !source.readOnly) {
					parts.push(editCopyButton(shown.entry, message));
				}

				parts.push(h('div', {class: 'button-row'}, actions));
			}
			else if (gen.items) {
				const content = listPocketContent({count: 0, item, key, shown: null});
				const actions = [];

				parts.push(h('div', {class: 'list-want'},
					h('div', {class: 'pocket pocket-want list-want-art', 'data-item': item.kind}, content.node),
					h('p', {id: 'list-sheet-missing'}, 'You do not own this yet.')));

				if (item.kind === 'card') {
					// In the goal's language for the card's catalog, as the goal's
					// own screen wishes (js/goals-view.js wishButton).
					const list = itemSource(item, 'goal');
					const wish = list && namesLanguages(list) ? wishLanguage(listLanguages(list), item.catalog) : null;

					actions.push(h('button', {class: 'primary', id: 'list-wish', onclick: async (event) => {
						const button = event.currentTarget;

						button.disabled = true;

						try {
							await addToWishlist(item.cardId, {catalog: item.catalog, language: wish});
							button.textContent = 'On your wishlist';
							toast(`${itemName(item)} is on your wishlist${wish ? ` (${languageLabel(wish)})` : ''}.`);
						}
						catch (err) {
							button.disabled = false;
							message.textContent = `Could not add it to the wishlist. ${err.message || errorText(err)}`;
						}
					}, type: 'button'}, 'Add to wishlist'));
					actions.push(link(content.info.route || cardRoute(null, item.catalog, item.cardId), {class: 'button', onclick: closeSheet}, 'Open card'));
				}
				else if (itemSource(item, 'checklist')) {
					actions.push(link(`lists/${encodeURIComponent(itemSource(item, 'checklist').id)}/pokemon/${item.dex}`, {class: 'button primary', id: 'list-wish', onclick: closeSheet}, 'Add to wishlist: choose a card'));
				}

				parts.push(h('div', {class: 'button-row'}, actions));
			}

			if (!source.readOnly) {
				const open = (which) => () => {
					panel = which;
					fill();
				};

				parts.push(h('div', {class: 'button-row list-arrange'},
					h('button', {id: 'list-move', onclick: open('move'), type: 'button'}, 'Move to…'),
					h('button', {id: 'list-insert-before', onclick: () => act(() => insertListPocket(i, 'before'), 'Could not insert the pocket.'), type: 'button'}, 'Insert a pocket before'),
					h('button', {id: 'list-insert-after', onclick: () => act(() => insertListPocket(i, 'after'), 'Could not insert the pocket.'), type: 'button'}, 'Insert a pocket after'),
					h('button', {class: 'danger', id: 'list-remove', onclick: open('remove'), type: 'button'}, 'Remove from this binder')));
			}

			body.replaceChildren(...parts);
		}

		sheet.replaceChildren(
			h('div', {class: 'sheet-head'},
				h('h3', {id: 'sheet-title'}, `Page ${page}, pocket ${position}`),
				h('button', {'aria-label': 'Close', class: 'small', id: 'sheet-close', onclick: closeSheet, type: 'button'}, 'Close')),
			h('p', {class: 'muted list-sheet-where'}, `Page ${page}, pocket ${position}`),
			body,
			message
		);
		fill();

		if (!sheet.open) {
			openDialogSheet(sheet);
		}
	}

	// ------------------------------------ left out and moved, from a list
	//
	// A binder from a list leaves a Pokémon or card out, or moves it, as an
	// exception on the binder (list_edits, js/binder-rules.js), applied after
	// the list's order on every refresh (Eric, 2026-11-06).

	const listEdits = () => listEditsOf(binder);

	// The layout with these changes to the saved edits (withListEdit):
	// worked out from the list when it has been read, else the shown pockets
	// with the one edit applied. Null when neither can tell (an Undo or Put
	// back before the list was read): the next refresh lays it out.
	function listPlanWith(changes, edit = null) {
		const liveIds = new Set([...entriesById.values()].filter(isLive).map((entry) => entry.id));

		if (gen.loaded && gen.items) {
			const entries = changes.reduce(withListEdit, listEditEntries(binder));

			return planRefresh({...binder, list_edits: entries}, gen.loaded.items, {at: nowIso(), claims: [...claims.values()].flat(), keepOrder: Boolean(gen.loaded.keepOrder), languages: gen.loaded.languages, liveIds, partial: gen.loaded.partial, picks, rankOf: gen.rankOf, skips});
		}

		if (!edit || edit.kind === 'none') {
			return null;
		}

		const keys = applyListEdits(listKeys(), [edit]);
		const shown = binder.snapshot.shown || {};

		return {
			page_count: listPageCount(keys.length, binder.rows, binder.cols, extraPagesOf(binder)),
			snapshot: {...binder.snapshot, keys, shown: Object.fromEntries(Object.entries(shown).filter(([key]) => keys.includes(key)))},
		};
	}

	async function saveListEdit(key, edit, text) {
		const binderId = binder.id;
		const previous = listEdits().find((item) => item.key === key) || null;

		await saveListEdits(binderId, [edit], listPlanWith([edit], edit));
		toast(text, {
			action: () => undoListEdit(binderId, key, edit, previous),
			actionLabel: 'Undo',
			timeout: UNDO_MS,
		});
	}

	// Undo: the key's edit before, again at a new time so it wins the merge,
	// or none, while the one made is still the latest.
	async function undoListEdit(binderId, key, made, previous) {
		try {
			const fresh = await getBinder(binderId);
			// Every saved edit, taken-away ones included: the edit Remove this
			// empty pocket leaves on an inserted pocket is kept as 'none'
			// (Eric, 2026-12-09), which listEditsOf leaves out.
			const current = fresh ? listEditEntries(fresh).find((item) => item.key === key) : null;

			if (!current || current.at !== made.at || current.kind !== made.kind) {
				toast('That pocket has changed since, so it stays as it is.');

				return;
			}

			const change = previous ? {...previous, at: nowIso()} : {at: nowIso(), key, kind: 'none'};

			await saveListEdits(binderId, [change], binder && binder.id === binderId ? listPlanWith([change], change) : null);
		}
		catch (err) {
			showError('Could not undo.', err);
		}
	}

	// ------------------------------------ inserted pockets, from a list
	//
	// Insert a pocket before or after one (Eric, 2026-11-24: a third pocket
	// after Meowstic, for the female and the male): a blank list edit
	// (js/binder-rules.js), anchored on the next pocket of the list, so it
	// keeps its place through refreshes. Undo is the list edit's own.

	// The first pocket of the list at or after place i, or '' for the end.
	function anchorFrom(i) {
		return listKeys().slice(i).find((key) => key) || '';
	}

	function insertListPocket(i, where, text = null) {
		const before = where === 'before' ? anchorFrom(i) : anchorFrom(i + 1);
		const edit = blankEdit({at: nowIso(), before, id: newId()});

		return saveListEdit(edit.key, edit, text || (where === 'before' ? 'An empty pocket was inserted before it.' : 'An empty pocket was inserted after it.'));
	}

	// Remove this empty pocket of a list's binder: an inserted one is taken
	// away (its blank edit), one left empty is left out for good; the pockets
	// after it move back one. mark: emptyMark(i). Undo is the edit's own.
	function closeListPocket(mark) {
		return saveListEdit(mark.key, {at: nowIso(), key: mark.key, kind: mark.kind === 'blank' ? 'none' : 'out'}, 'The empty pocket is gone; the pockets after it moved back one.');
	}

	// What an empty pocket of a list's binder is: {kind: 'blank', key} for
	// one inserted, {kind: 'gap', key} for one left empty, or null (after the
	// list, or a layout saved before marks were).
	function emptyMark(i) {
		const mark = ((binder.snapshot && binder.snapshot.marks) || {})[i];

		if (typeof mark !== 'string') {
			return null;
		}

		return mark.startsWith(BLANK) ? {key: mark, kind: 'blank'} : mark.startsWith('gap:') ? {key: mark.slice(4), kind: 'gap'} : null;
	}

	// Add a card here: the copy chosen joins the binder in this very pocket,
	// as a card added by hand with that copy picked, so it shows here even
	// when another pocket fits it too (a hand pick always wins). An inserted
	// pocket it fills goes; one left empty leaves the binder. One write.
	async function placeInList(i, entry) {
		const binderId = binder.id;
		const key = cardKey(entry.catalog, entry.card_id);
		const inside = i < listKeys().length && listKeys()[i] === '';
		const mark = inside ? emptyMark(i) : null;
		const at = nowIso();
		const anchor = anchorFrom(i + 1);
		const edits = [];
		const blank = mark && mark.kind === 'blank' ? listEdits().find((edit) => edit.key === mark.key) || null : null;

		if (mark) {
			edits.push(mark.kind === 'blank' ? {at, key: mark.key, kind: 'none'} : {at, key: mark.key, kind: 'out'});
		}

		if (inside) {
			edits.push(anchor ? {at, before: anchor, key, kind: 'before'} : {at, key, kind: 'end'});
		}

		const result = await saveListAdds(binderId, {adds: [{entryId: entry.id, index: inside ? i : undefined, key}], edits});
		const name = entryInfo(entry, index, viewing).shown;

		toast(`${name} is in this pocket now.`, {
			action: async () => {
				try {
					await undoListAdds(binderId, {adds: [{key}], previous: result.previous});

					if (blank) {
						await saveListEdits(binderId, [{...blank, at: nowIso()}], null);
					}
				}
				catch (err) {
					showError('Could not undo.', err);
				}
			},
			actionLabel: 'Undo',
			timeout: UNDO_MS,
		});
	}

	// The sheet of an empty pocket in a list's binder.
	function openListEmptySheet(page, position) {
		const i = indexAt(page, position, binder.rows, binder.cols);
		const message = h('p', {'aria-live': 'polite', class: 'form-error'});
		const inside = i < listKeys().length;
		const mark = inside ? emptyMark(i) : null;
		const picker = h('div', {hidden: true, id: 'list-add-panel'});
		const buttons = [
			h('button', {class: 'primary', id: 'list-add-here', onclick: (event) => {
				event.currentTarget.closest('.button-row').hidden = true;
				picker.hidden = false;
			}, type: 'button'}, 'Add a card here'),
			inside ? h('button', {id: 'list-insert-before', onclick: () => act(() => insertListPocket(i, 'before'), 'Could not insert the pocket.'), type: 'button'}, 'Insert a pocket before') : null,
			inside ? h('button', {id: 'list-insert-after', onclick: () => act(() => insertListPocket(i, 'after'), 'Could not insert the pocket.'), type: 'button'}, 'Insert a pocket after') : null,
			mark ? h('button', {class: 'danger', id: 'list-close', onclick: () => act(() => closeListPocket(mark), 'Could not remove the pocket.'), type: 'button'}, 'Remove this empty pocket') : null,
		];

		picker.append(...ownedPicker(page, position, message, {onChoose: (entry) => act(() => placeInList(i, entry), 'Could not add the card.')}));
		sheet.replaceChildren(
			h('div', {class: 'sheet-head'},
				h('h3', {id: 'sheet-title'}, `Page ${page}, pocket ${position}`),
				h('button', {'aria-label': 'Close', class: 'small', id: 'sheet-close', onclick: closeSheet, type: 'button'}, 'Close')),
			h('p', {class: 'muted', id: 'list-empty-note'}, mark && mark.kind === 'blank'
				? 'An empty pocket you inserted. A card added here keeps this place.'
				: inside ? 'An empty pocket. A card added here keeps this place.' : 'An empty pocket after the list. A card added here joins after the list.'),
			h('div', {class: 'button-row list-arrange'}, buttons),
			picker,
			message
		);

		if (!sheet.open) {
			openDialogSheet(sheet);
		}
	}

	// "In use in <binder>" on a copy a list binder's pocket above this one
	// shows (a hand-made binder's says where it is, as before).
	function inUseTag(claim) {
		if (!claim || claim.key === null) {
			return null;
		}

		return h('span', {class: 'tile-meta list-in-use-tag'}, claim.binderId === binder.id ? 'In use in another pocket' : `In use in ${claim.binderName}`);
	}

	// Skips copies in a pocket and lays the binder out again from the list
	// read, so the pocket's default and the spares follow at once (js/binders.js
	// heldCopies). Undo shows them there again.
	async function skipCopies(key, name, ids) {
		const binderId = binder.id;

		await setPocketSkip(binderId, key, ids, true);
		await refreshList({quiet: true});
		toast(`${name} stays on the list, without ${ids.length === 1 ? 'that copy' : 'those copies'}.`, {
			action: () => setPocketSkip(binderId, key, ids, false).then(() => refreshList({quiet: true})).catch((err) => showError('Could not undo.', err)),
			actionLabel: 'Undo',
			timeout: UNDO_MS,
		});
	}

	async function unskipCopies(key, ids) {
		await setPocketSkip(binder.id, key, ids, false);
		await refreshList({quiet: true});
	}

	function listRemovePanel(state) {
		const {item, key} = state;
		// Every copy that fits the pocket now, for Keep the placeholder.
		const fits = gen.items && gen.items.get(key) ? gen.items.get(key).copies.map((entry) => entry.id) : state.shown ? [state.shown.entry.id] : [];

		// A card added by hand leaves extra_cards: its pocket goes, and the
		// pockets after it move back one. Undo adds it again, its copy picked.
		if (extraKeysOf(binder).includes(key)) {
			const binderId = binder.id;
			const shownId = state.shown ? state.shown.entry.id : null;

			return removePanel({
				note: `${itemName(item)} was added by hand. Taking it out moves the pockets after it back one.`,
				onEmpty: () => act(() => saveListEdit(key, {at: nowIso(), key, kind: 'gap'}, `${itemName(item)} is left out of this binder; its pocket stays empty.`), 'Could not save the binder.'),
				onPlaceholder: fits.length ? () => act(() => skipCopies(key, itemName(item), fits), 'Could not save the pocket.') : null,
				onShift: () => act(async () => {
					await removeExtraCards(binderId, [key]);
					toast(`${itemName(item)} is out of this binder.`, {
						action: () => saveListAdds(binderId, {adds: [{entryId: shownId, key}]}).catch((err) => showError('Could not undo.', err)),
						actionLabel: 'Undo',
						timeout: UNDO_MS,
					});
				}, 'Could not save the binder.'),
			});
		}

		return removePanel({
			onPlaceholder: fits.length ? () => act(() => skipCopies(key, itemName(item), fits), 'Could not save the pocket.') : null,
			note: `${itemName(item)} is left out of this binder: refreshing keeps it out, and cards that join the list later still take their places.`,
			onEmpty: () => act(() => saveListEdit(key, {at: nowIso(), key, kind: 'gap'}, `${itemName(item)} is left out of this binder; its pocket stays empty.`), 'Could not save the binder.'),
			onShift: () => act(() => saveListEdit(key, {at: nowIso(), key, kind: 'out'}, `${itemName(item)} is left out of this binder; the pockets after it moved back one.`), 'Could not save the binder.'),
		});
	}

	// Move to...: the end of the binder, or a page and pocket; the pockets
	// between shift to make room.
	function listMovePanel(i, state) {
		const {item} = state;
		const per = binder.rows * binder.cols;
		const keys = listKeys();
		const here = {page: Math.floor(i / per) + 1, position: (i % per) + 1};
		const pageSelect = h('select', {'aria-label': 'Page', id: 'move-page'},
			...Array.from({length: binder.page_count}, (_, n) => h('option', {selected: n + 1 === here.page, value: n + 1}, `Page ${n + 1}`)));
		const pocketSelect = h('select', {'aria-label': 'Pocket', id: 'move-pocket'});
		const moveButton = h('button', {class: 'primary', id: 'move-shift', type: 'button'}, 'Move here');
		const holds = h('p', {'aria-live': 'polite', class: 'muted', id: 'move-holds'});
		const target = () => ((Number(pageSelect.value) - 1) * per) + Number(pocketSelect.value) - 1;
		const describe = () => {
			moveButton.disabled = target() === i;
			holds.textContent = moveButton.disabled ? 'This is the pocket it is in now.' : nameAt(target()) === 'Empty' ? 'Empty.' : `Holds ${nameAt(target())}.`;
		};
		const nameAt = (n) => {
			const at = listState(n);

			return at ? itemName(at.item) : 'Empty';
		};

		const fillPockets = () => {
			const shownPage = Number(pageSelect.value);

			pocketSelect.replaceChildren(...Array.from({length: per}, (_, n) => h('option', {value: n + 1}, `Pocket ${n + 1}`)));
			pocketSelect.value = String(shownPage === here.page ? (here.position === per ? 1 : here.position + 1) : 1);
			describe();
		};

		const go = (to) => act(async () => {
			const edit = moveEdit(keys, i, to, nowIso());

			if (!edit) {
				toast(to === 'end' ? `${itemName(item)} is at the end already.` : `${itemName(item)} is in that pocket already.`);

				return;
			}

			const placed = applyListEdits(keys, [edit]).indexOf(item.key);
			const where = {page: Math.floor(placed / per) + 1, position: (placed % per) + 1};

			await saveListEdit(item.key, edit, edit.kind === 'end'
				? `${itemName(item)} goes to the end of this binder, page ${where.page}, pocket ${where.position}.`
				: `${itemName(item)} goes to page ${where.page}, pocket ${where.position}; the pockets between shifted one.`);
		}, 'Could not save the binder.');

		pageSelect.addEventListener('change', fillPockets);
		pocketSelect.addEventListener('change', describe);
		moveButton.addEventListener('click', () => go(target()));
		fillPockets();

		return h('div', {class: 'move-panel', id: 'move-panel'},
			h('h4', null, 'Move to…'),
			h('p', {class: 'muted'}, 'Every refresh keeps it there; cards that join the list later still take their places.'),
			h('button', {class: 'primary move-end', id: 'move-end', onclick: () => go('end'), type: 'button'}, 'End of the binder'),
			h('p', {class: 'muted move-or'}, 'Or a pocket:'),
			h('div', {class: 'button-row'}, pageSelect, pocketSelect),
			holds,
			h('div', {class: 'button-row'}, moveButton)
		);
	}

	// What is left out, and Put back, under the pages.
	function drawLeftOut() {
		const out = source.readOnly ? [] : listEdits().filter((edit) => edit.kind === 'out' || edit.kind === 'gap');

		leftOut.hidden = !out.length;

		if (!out.length) {
			leftOut.replaceChildren();

			return;
		}

		const names = out.map((edit) => nameOfKey(edit.key));

		leftOut.replaceChildren(
			h('span', null, `Left out of this binder: ${names.slice(0, 5).join(', ')}${names.length > 5 ? `, and ${names.length - 5} more` : ''}. `),
			h('button', {class: 'small', id: 'list-put-back', onclick: async () => {
				try {
					const binderId = binder.id;
					const now = nowIso();
					const changes = out.map((edit) => ({at: now, key: edit.key, kind: 'none'}));

					await saveListEdits(binderId, changes, listPlanWith(changes));
					toast(`${plural(out.length, 'card is', 'cards are')} back in their list places.`);
				}
				catch (err) {
					showError('Could not save the binder.', err);
				}
			}, type: 'button'}, 'Put back'));
	}

	// Edit for a binder made from a list: name, notes, and cover, and the
	// list, the order, and the pocket size. A change to the layout shows
	// its first page in a sheet before it is saved.
	async function openListEditor() {
		const doc = await loadDocument();
		const editing = binder;

		editor.replaceChildren(binderForm({
			binder: editing,
			onCancel: () => editor.replaceChildren(),
			onSubmit: async (fields, section) => {
				const rule = section.rule();
				let snapshot = editing.snapshot;
				let languages;

				if (!snapshot || ruleKey(rule) !== ruleKey(editing.rule) || fields.rows !== editing.rows || fields.cols !== editing.cols) {
					const loaded = withExtras(await section.ready(), editing, doc, index);

					if (loaded.gone) {
						throw new Error('That list was deleted. Choose another.');
					}

					const draft = {...editing, cols: fields.cols, extra_pages: fields.extra_pages, rows: fields.rows, rule};

					checkWholeList(loaded, draft);

					const liveIds = new Set([...entriesById.values()].filter(isLive).map((entry) => entry.id));
					const {plan, rankOf} = await planLayout(draft, loaded, {claims: copyClaims(doc), liveIds, picks, skips});

					if (!await askRelayout(draft, loaded.items, plan, rankOf)) {
						return false;
					}

					snapshot = plan.snapshot;
					languages = plan.languages;
				}

				await updateGeneratedBinder(editing.id, fields, rule, snapshot, {languages});
				editor.replaceChildren();

				return true;
			},
			rule: ruleSection({binder: editing, doc, index}),
			title: 'Edit binder',
		}));
		editor.scrollIntoView({block: 'start'});
	}

	// The preview before a new layout is saved: what changes and the first
	// page. Resolves true for Save, false for Cancel.
	function askRelayout(draft, items, plan, rankOf) {
		const box = h('dialog', {'aria-labelledby': 'relayout-title', class: 'pocket-sheet resize-sheet', id: 'relayout-sheet'});
		const cancel = h('button', {id: 'relayout-cancel', type: 'button'}, 'Cancel');
		const save = h('button', {class: 'primary', id: 'relayout-save', type: 'button'}, 'Save');
		const per = draft.rows * draft.cols;
		const byKey = new Map(items.map((item) => [item.key, item]));
		const lines = [`${plural(plan.snapshot.keys.length, 'pocket', 'pockets')} on ${plural(plan.page_count, 'page', 'pages')} of ${draft.rows} × ${draft.cols}, was ${plural(binder.page_count, 'page', 'pages')} of ${binder.rows} × ${binder.cols}.`];
		const changed = refreshText({...plan, updated: []}, (key) => (byKey.get(key) || fallbackItem(key)).name);

		if (changed) {
			lines.push(changed);
		}

		if (picks.size) {
			lines.push('The copies you picked by hand stay with their Pokémon or card.');
		}

		const cells = [];

		for (let position = 1; position <= per; position++) {
			const key = plan.snapshot.keys[position - 1];
			const item = key ? byKey.get(key) : null;
			const state = item ? {copies: item.copies.length, count: distinctCards(item.copies), item, key, shown: shownCopy(item, {pick: picks.get(key), rankOf, skipped: skips.get(key), stored: plan.snapshot.shown[key]})} : null;
			const content = listPocketContent(state);

			cells.push(h('div', {'aria-label': content.label, class: `pocket pocket-${content.kind}`, 'data-item': state ? state.item.kind : null, 'data-kind': content.kind, role: 'img'}, content.kind === 'open' ? '' : content.node));
		}

		return new Promise((resolve) => {
			const finish = (value) => {
				if (box.open) {
					box.close();
				}

				box.remove();
				resolve(value);
			};

			cancel.addEventListener('click', () => finish(false));
			save.addEventListener('click', () => finish(true));
			box.addEventListener('cancel', (event) => {
				event.preventDefault();
				finish(false);
			});
			closeOnBackdrop(box, () => finish(false), {dirty: true});
			closeResize = () => finish(false);
			box.append(
				h('div', {class: 'sheet-head'}, h('h3', {id: 'relayout-title'}, `Lay out ${binder.name} again?`)),
				h('div', {'aria-live': 'polite', class: 'resize-lines', id: 'relayout-lines'}, lines.map((line) => h('p', null, line))),
				h('div', {class: 'resize-preview', id: 'relayout-preview'},
					h('p', {class: 'field-label'}, `Page 1 after the change, ${draft.rows} × ${draft.cols}`),
					h('div', {class: 'resize-page', style: `--rz-cols: ${draft.cols}`}, cells)),
				h('div', {class: 'button-row'}, cancel, save)
			);
			root.append(box);
			box.showModal();
			save.focus();
		});
	}

	// ------------------------------------------------ the card in hand
	//
	// A card brought from its page with Add to binder (js/binder-hand.js).
	// The bar at the bottom shows it; a tap on an empty pocket, or on the
	// placeholder waiting for it, places one copy there; Next free pocket
	// uses the first empty pocket in reading order; Keep in tray puts it in
	// this binder's tray. Each puts the card down, with Undo on a toast, and
	// so do Cancel and Escape. Back off the binder leaves it behind.

	let handMessage = '';
	let handMessageTimer = null;
	let handFocused = false;
	let handFilling = false;

	const handPick = (options) => (data && binder && hand ? handCopy(data.binders, data.cards, hand, binder.id, options) : null);

	// The placeholder in this binder waiting for the card, with its want, or
	// null.
	function handWaiting() {
		const found = binder && hand ? placeholdersFor([binder], hand.catalog, hand.cardId)[0] : null;
		const slot = found ? slotsOn(found.page).get(found.position) : null;

		return slot && slot.want ? {page: found.page, position: found.position, want: slot.want} : null;
	}

	function drawHandStatus() {
		if (!handBar || !hand) {
			return;
		}

		if (handMessage) {
			handStatus.textContent = handMessage;
		}
		else if (!handPick()) {
			handStatus.textContent = 'Every copy of this card is in a pocket now.';
		}
		else {
			handStatus.textContent = pocketsLive() ? 'Tap an empty pocket' : 'Open a page, then tap an empty pocket';
		}
	}

	function drawHand() {
		if (!handBar) {
			return;
		}

		// A binder made from a list places nothing.
		if (hand && listMode) {
			putDown();

			return;
		}

		handBar.hidden = !hand;

		if (!hand || !data) {
			return;
		}

		const copies = data.cards.filter((entry) => isLive(entry) && entry.card_id === hand.cardId && (entry.catalog || 'international') === hand.catalog);
		const pick = handPick();
		const face = (pick && pick.entry) || copies[0];
		const info = face ? entryInfo(face, index, viewing) : null;
		const wait = pick ? handWaiting() : null;

		// Its catalog record, when the phone has none yet: the name and art.
		if (!handFilling && !index.has(indexKey(hand.catalog, hand.cardId))) {
			handFilling = true;
			fillRecords([{cardId: hand.cardId, catalog: hand.catalog}], index, () => alive).then((filled) => {
				if (filled && alive) {
					index = filled;
					drawHand();
				}
			}, () => {});
		}

		if (info) {
			artOf(face, info, (src) => {
				// The finish of the copy in hand, over the art, so the copies
				// of one card tell apart.
				handArt.replaceChildren(...[cardArt(info, src), finishBadge(copyFinish(face))].filter(Boolean));

				return handArt;
			});
			readPrintings(drawHand);
		}
		else {
			handArt.replaceChildren();
		}
		handName.textContent = info ? info.shown : 'This card';
		handWait.hidden = !wait;
		handWaitText.textContent = wait ? `Page ${wait.page}, pocket ${wait.position} is waiting for this card` : '';
		handNext.disabled = !pick;
		handTray.disabled = !handPick({toTray: true});
		drawHandStatus();

		if (spread) {
			spread.element.dataset.placing = 'true';
		}

		if (!handFocused) {
			handFocused = true;
			handBar.setAttribute('tabindex', '-1');
			requestAnimationFrame(() => alive && hand && handBar.focus({preventScroll: true}));
		}
	}

	function handSay(text) {
		clearTimeout(handMessageTimer);
		handMessage = text;
		drawHandStatus();
		handMessageTimer = setTimeout(() => {
			handMessage = '';
			drawHandStatus();
		}, 5000);
	}

	function putDown() {
		if (!hand) {
			return;
		}

		const hadFocus = handBar.contains(document.activeElement);

		dropHand(hand.token);
		hand = null;
		handMessage = '';
		clearTimeout(handMessageTimer);
		handBar.hidden = true;
		drawTray();

		// Focus stays on the screen, not on a bar that is gone.
		if (hadFocus) {
			title.setAttribute('tabindex', '-1');
			title.focus({preventScroll: true});
		}
	}

	// The page placed on, in view when it is not.
	function showPage(pg) {
		if (spread && !spread.state().zoom && !spread.pages().includes(pg)) {
			spread.goTo(spreadOfPage(pg));
		}
	}

	// A tap on a pocket with the card in hand.
	function handAt(pg, position) {
		const slot = slotsOn(pg).get(position) || null;
		const waiting = Boolean(slot && slot.want && slot.want.card_id === hand.cardId && (!slot.want.catalog || slot.want.catalog === hand.catalog));

		if (slot && !waiting) {
			handSay('That pocket is taken. Tap an empty pocket.');

			return;
		}

		placeHand(pg, position, waiting ? slot.want : null);
	}

	async function placeHand(pg, position, want) {
		const pick = handPick();

		if (!pick) {
			handSay('Every copy of this card is in a pocket now.');

			return;
		}

		const binderId = binder.id;
		const entryId = pick.entry.id;

		putDown();

		try {
			await placeCard(binderId, pg, position, entryId);
		}
		catch (err) {
			showError('Could not place the card.', err);

			return;
		}

		showPage(pg);
		toast(`Placed on page ${pg}, pocket ${position}.`, {
			action: () => undoHandPlace({binderId, entryId, page: pg, position, trayId: pick.trayId, want}),
			actionLabel: 'Undo',
			timeout: UNDO_MS,
		});
	}

	// Undo for a placed card: the pocket as it was (empty, or the
	// placeholder), and the copy back in the tray it came from. A copy moved
	// again since stays where it is now.
	async function undoHandPlace({binderId, entryId, page: pg, position, trayId, want}) {
		try {
			const now = await binderLocation(entryId);

			if (!now || now.binder_id !== binderId || now.page !== pg || now.position !== position) {
				toast('That card has moved since, so it stays where it is.');

				return;
			}

			if (want) {
				await placePlaceholder(binderId, pg, position, want);
			}

			if (trayId) {
				await addToTray(trayId, [entryId]);
			}
			else if (!want) {
				await clearPocket(binderId, pg, position);
			}
		}
		catch (err) {
			showError('Could not undo.', err);
		}
	}

	function handNextFree() {
		const open = openPockets(binder, placed)[0];

		if (!open) {
			handSay('No empty pocket is left in this binder. Keep it in the tray, or add pages.');

			return;
		}

		placeHand(open.page, open.position, null);
	}

	async function handKeepTray() {
		const pick = handPick({toTray: true});

		if (!pick) {
			handSay('Every copy not in a pocket is in this tray already.');

			return;
		}

		const binderId = binder.id;
		const entryId = pick.entry.id;

		putDown();

		try {
			await addToTray(binderId, [entryId]);
		}
		catch (err) {
			showError('Could not put the card in the tray.', err);

			return;
		}

		toast(`In the tray of ${binder.name}.`, {
			action: () => (pick.trayId ? addToTray(pick.trayId, [entryId]) : takeFromTray(binderId, [entryId])).catch((err) => showError('Could not undo.', err)),
			actionLabel: 'Undo',
			timeout: UNDO_MS,
		});
	}

	const onHandKey = (event) => {
		if (hand && event.key === 'Escape' && !document.querySelector('dialog[open]')) {
			putDown();
		}
	};

	if (handBar) {
		handNext.addEventListener('click', handNextFree);
		handTray.addEventListener('click', handKeepTray);
		handCancel.addEventListener('click', putDown);
		handWaitButton.addEventListener('click', () => {
			const wait = handWaiting();

			if (wait) {
				placeHand(wait.page, wait.position, wait.want);
			}
		});
		document.addEventListener('keydown', onHandKey);
	}

	// ------------------------------------------------------- the tray
	//
	// Copies meant for this binder but in no pocket yet (js/binders.js
	// staged): small thumbnails docked above the tab bar (beside the spread
	// when the phone is sideways). Tap one to pick it, then tap a pocket to
	// place it, and the next one is picked; or drag it onto a pocket where
	// the pages are directly editable. "Fill the rest in order" puts the
	// rest in the pockets with nothing in them, in reading order.

	function trayIds() {
		const liveIds = new Set([...entriesById.values()].filter(isLive).map((entry) => entry.id));

		return trayOf(binder, {liveIds, placed});
	}

	// Pockets take a placed card while the pages are editable: the spread
	// held sideways or on a large screen, or a page zoomed open.
	const pocketsLive = () => Boolean(spread) && (spread.element.dataset.mode === 'direct' || Boolean(spread.state().zoom));

	function drawTrayStatus() {
		if (!tray) {
			return;
		}

		const ids = trayIds();
		const entry = picked && entriesById.get(picked);

		trayStatus.textContent = entry
			? (pocketsLive() ? `Tap a pocket for ${entryInfo(entry, index, viewing).shown}` : 'Open a page, then tap a pocket')
			: `${plural(ids.length, 'card', 'cards')} to place`;

		if (spread) {
			spread.element.dataset.placing = picked || hand ? 'true' : '';
		}

		drawHandStatus();
	}

	function drawTray() {
		if (!tray) {
			return;
		}

		const ids = trayIds();

		// The card just placed has left the tray: pick the one now in its
		// place (after a swap, the card that was in the pocket), or none.
		if (picked && !ids.includes(picked)) {
			picked = advanceFrom !== null && ids.length ? ids[Math.min(advanceFrom, ids.length - 1)] : null;
		}

		advanceFrom = null;
		// The bar of a card in hand takes the tray's place while it shows.
		tray.hidden = !ids.length || Boolean(hand);
		trayStrip.replaceChildren(...ids.map((entryId) => {
			const entry = entriesById.get(entryId);
			const info = entryInfo(entry, index, viewing);
			const finish = copyFinish(entry);

			return artOf(entry, info, (src) => h('button', {
				'aria-label': [info.shown, languageLabel(entry.language), finish ? FINISHES[finish].label : null].filter(Boolean).join(', '),
				'aria-pressed': String(entryId === picked),
				class: 'bt-card',
				'data-entry': entryId,
				role: 'listitem',
				type: 'button',
			}, cardArt(info, src), finishBadge(finish)));
		}));

		for (const img of trayStrip.querySelectorAll('img')) {
			img.draggable = false;
		}

		readPrintings(drawTray);
		drawTrayStatus();

		const shown = trayStrip.querySelector('.bt-card[aria-pressed="true"]');

		if (shown && typeof shown.scrollIntoView === 'function') {
			shown.scrollIntoView({block: 'nearest', inline: 'nearest'});
		}
	}

	function trayMessage(text) {
		clearTimeout(trayNoteTimer);
		trayNote.textContent = text;
		trayNote.hidden = !text;

		if (text) {
			trayNoteTimer = setTimeout(() => {
				trayNote.textContent = '';
				trayNote.hidden = true;
			}, 6000);
		}
	}

	// Places a tray card in a pocket; the next tray card is picked once the
	// save lands (drawTray).
	async function placeFromTrayAt(entryId, pg, position) {
		const slot = slotsOn(pg).get(position);

		if (slot && slot.art) {
			trayMessage('That pocket holds Michi art. Pick another.');

			return;
		}

		advanceFrom = trayIds().indexOf(entryId);
		picked = entryId;
		trayMessage('');

		try {
			await placeStaged(binder.id, pg, position, entryId);
		}
		catch (err) {
			advanceFrom = null;
			showError('Could not place the card.', err);
		}
	}

	async function fillRest() {
		picked = null;
		trayFill.disabled = true;

		try {
			const {left, placed: count} = await fillTray(binder.id);

			trayMessage(left
				? `${plural(count, 'card', 'cards')} placed. ${plural(left, 'card does', 'cards do')} not fit: add pages or free some pockets.`
				: `${plural(count, 'card', 'cards')} placed in order.`);
		}
		catch (err) {
			showError('Could not fill the binder from the tray.', err);
		}
		finally {
			trayFill.disabled = false;
		}
	}

	if (tray) {
		trayStrip.addEventListener('click', (event) => {
			const card = event.target.closest('.bt-card');

			if (!card || Date.now() < trayClickBlock) {
				return;
			}

			picked = picked === card.dataset.entry ? null : card.dataset.entry;
			trayMessage('');

			for (const item of trayStrip.querySelectorAll('.bt-card')) {
				item.setAttribute('aria-pressed', String(item.dataset.entry === picked));
			}

			drawTrayStatus();
		});
		trayFill.addEventListener('click', fillRest);
		trayDrag();
	}

	// Drag and drop from the tray onto a pocket, with a finger or a mouse:
	// pointer events, so it works where HTML drag and drop does not (touch).
	// A move along the strip scrolls it (touch-action in css/binders.css); a
	// move across it lifts the card.
	function trayDrag() {
		let drag = null;

		const pocketAt = (x, y) => {
			const hit = document.elementFromPoint(x, y);
			const pocket = hit && hit.closest('.bs-pocket');

			return pocket && !pocket.closest('[inert]') ? pocket : null;
		};

		const end = () => {
			if (drag && drag.ghost) {
				drag.ghost.remove();
			}

			if (drag && drag.over) {
				drag.over.classList.remove('bt-over');
			}

			drag = null;
		};

		trayStrip.addEventListener('pointerdown', (event) => {
			const card = event.target.closest('.bt-card');

			drag = card && event.isPrimary && !(event.pointerType === 'mouse' && event.button !== 0)
				? {card, ghost: null, id: card.dataset.entry, over: null, pointerId: event.pointerId, x: event.clientX, y: event.clientY}
				: null;
		});

		trayStrip.addEventListener('pointermove', (event) => {
			if (!drag || event.pointerId !== drag.pointerId) {
				return;
			}

			const dx = event.clientX - drag.x;
			const dy = event.clientY - drag.y;

			if (!drag.ghost) {
				if (Math.hypot(dx, dy) < 10) {
					return;
				}

				const column = getComputedStyle(trayStrip).flexDirection === 'column';
				const across = column ? Math.abs(dx) > Math.abs(dy) : Math.abs(dy) > Math.abs(dx);

				if (!across || !pocketsLive()) {
					drag = null;

					return;
				}

				const box = drag.card.getBoundingClientRect();

				drag.ghost = h('div', {'aria-hidden': 'true', class: 'bt-ghost', style: `width: ${box.width}px; height: ${box.height}px`}, drag.card.firstElementChild.cloneNode(true));
				document.body.append(drag.ghost);
				drag.half = {x: box.width / 2, y: box.height / 2};

				try {
					trayStrip.setPointerCapture(event.pointerId);
				}
				catch {
					// The pointer went away; pointerup or pointercancel ends it.
				}
			}

			event.preventDefault();
			drag.ghost.style.transform = `translate(${event.clientX - drag.half.x}px, ${event.clientY - drag.half.y}px)`;

			const over = pocketAt(event.clientX, event.clientY);

			if (over !== drag.over) {
				if (drag.over) {
					drag.over.classList.remove('bt-over');
				}

				if (over) {
					over.classList.add('bt-over');
				}

				drag.over = over;
			}
		});

		trayStrip.addEventListener('pointerup', (event) => {
			if (!drag || event.pointerId !== drag.pointerId) {
				return;
			}

			const {ghost, id: entryId} = drag;
			const target = ghost ? pocketAt(event.clientX, event.clientY) : null;

			end();

			if (ghost) {
				// The lift is not a tap on the card under the finger.
				trayClickBlock = Date.now() + 400;

				if (target) {
					placeFromTrayAt(entryId, Number(target.dataset.page), Number(target.dataset.position));
				}
			}
		});

		trayStrip.addEventListener('pointercancel', end);
		trayStrip.addEventListener('dragstart', (event) => event.preventDefault());
	}

	// ------------------------------------ adding many cards to the tray
	//
	// "Add cards to the tray": a picker over the copies in no binder yet
	// (js/binders.js trayCandidates), with a search, a set filter,
	// Filters (the sheet My Cards has, PICK_FILTERS), and the sort. Tap
	// tiles to select them, or Select all for what is shown, then add them
	// all; Undo on the toast takes them back out. Alike copies share one
	// tile with a count (pickKey), and a selected tile's "- N +" says how
	// many of them go. A binder made from a list
	// has no tray, so the button is hidden there. "From" narrows the copies
	// to one place they are stored in or one list (js/binder-sources.js
	// trayFromChoices), still only those in no pocket and no tray.

	function openTrayPicker() {
		if (!sheet || listMode) {
			return;
		}

		// Tile key -> how many of its copies go.
		const chosen = new Map();
		const message = h('p', {'aria-live': 'polite', class: 'form-error'});
		const search = h('input', {'aria-label': 'Search your cards', autocomplete: 'off', class: 'search', id: 'tray-search', placeholder: 'Search your cards', type: 'search'});
		const setFilter = h('select', {'aria-label': 'Set', id: 'tray-set'});
		const fromFilter = h('select', {id: 'tray-from'}, h('option', {value: ''}, 'All your cards'));
		const fromRow = h('label', {class: 'tray-from-row', hidden: true}, h('span', {class: 'tray-from-word'}, 'From'), h('span', {class: 'select-wrap'}, fromFilter));
		const count = h('p', {'aria-live': 'polite', class: 'muted', id: 'tray-count'});
		const selectAll = h('button', {class: 'small', id: 'tray-all', type: 'button'}, 'Select all');
		const results = h('div', {class: 'pick-grid', id: 'tray-results'});
		const more = h('button', {hidden: true, id: 'tray-more', type: 'button'}, 'Show more');
		const add = h('button', {class: 'primary', disabled: true, id: 'tray-add', type: 'button'}, 'Add to the tray');
		let shown = PICK_PAGE;

		const all = trayCandidates(data.cards, data.binders).map((entry) => ({entry, info: entryInfo(entry, index, viewing)}));
		// The candidates "From" leaves, and what it is doing.
		let items = all;
		let fromState = 'all';
		let fromRead = 0;
		const byName = (a, b) => a.info.name.localeCompare(b.info.name) || String(a.entry.created_at).localeCompare(String(b.entry.created_at));
		const setOf = (item) => item.info.setName || item.entry.set_name_local || '';

		function drawSets() {
			const counts = new Map();

			for (const item of items) {
				counts.set(setOf(item), (counts.get(setOf(item)) || 0) + 1);
			}

			const current = setFilter.value;
			const names = [...counts.keys()].filter(Boolean).sort((a, b) => a.localeCompare(b));

			setFilter.replaceChildren(
				h('option', {value: ''}, `All sets (${formatCount(items.length)})`),
				...names.map((name) => h('option', {value: name}, `${name} (${formatCount(counts.get(name))})`))
			);
			setFilter.value = names.includes(current) ? current : '';
			bar.setItems(groupPicks(items).map((group) => pickFilterItem(group, index)));
		}

		const found = () => {
			const set = setFilter.value;
			const inSet = items.filter((item) => !set || setOf(item) === set);

			return filterPicks(groupPicks([...findByText(inSet, search.value, (item) => item.info.search)].sort(byName)), bar.state, index);
		};
		const chosenOf = (group) => Math.min(chosen.get(group.key) || 0, group.items.length);
		const total = () => [...chosen.values()].reduce((sum, n) => sum + n, 0);

		function drawFoot() {
			const n = total();

			add.disabled = !n;
			add.textContent = n ? `Add ${plural(n, 'card', 'cards')} to the tray` : 'Add to the tray';
		}

		function tile(group) {
			const {entry, info} = group.items[0];
			const copies = group.items.length;
			const n = chosenOf(group);
			const on = n > 0;
			// Picking physical copies: the language always shows, and a
			// check marks the ones selected, with aria-pressed for screen
			// readers.
			const frame = artOf(group.items.map((item) => item.entry), info, (src) => tileArt({
				count: copies,
				finish: copyFinish(entry),
				info,
				languages: [entry.language],
				src,
				status: on ? 'owned' : null,
				statusLabel: on ? 'Selected' : null,
			}));
			const button = h('button', {'aria-pressed': String(on), class: 'pick tray-pick', 'data-entry': entry.id, type: 'button'},
				frame,
				h('span', {class: 'tile-name'}, info.shown),
				h('span', {class: 'tile-meta'}, [info.number ? `#${info.number}` : null, info.setName].filter(Boolean).join(' · ') || entry.card_id)
			);
			const step = on && copies > 1
				? h('div', {'aria-label': `Copies of ${info.shown} to add`, class: 'pick-step', role: 'group'},
					h('button', {'aria-label': 'One copy fewer', class: 'small pick-less', disabled: n <= 1, type: 'button'}, '−'),
					h('span', {class: 'pick-n'}, `${n} of ${copies}`),
					h('button', {'aria-label': 'One copy more', class: 'small pick-more', disabled: n >= copies, type: 'button'}, '+'))
				: null;

			return h('div', {class: 'pick-cell', 'data-key': group.key}, button, step);
		}

		function draw() {
			const list = fromState === 'reading' ? [] : found();
			const from = fromFilter.value ? fromFilter.selectedOptions[0].textContent : '';

			if (fromState === 'reading') {
				count.textContent = `Reading ${from}…`;
			}
			else if (fromState === 'failed') {
				count.textContent = `Could not read ${from}. Try again, or choose another.`;
			}
			else if (!all.length) {
				count.textContent = 'Every card you own is in a binder or a tray already.';
			}
			else if (!items.length) {
				count.textContent = `No cards from ${from} are waiting: they are in a binder or a tray already, or there are none.`;
			}
			else if (!list.length) {
				count.textContent = 'No cards match.';
			}
			else {
				count.textContent = from
					? `${plural(copiesIn(list), 'card', 'cards')} from ${from} not in a binder yet.`
					: `${plural(copiesIn(list), 'card', 'cards')} not in a binder yet.`;
			}

			selectAll.hidden = !list.length;
			selectAll.textContent = list.length && list.every((group) => chosenOf(group) >= group.items.length)
				? 'Select none'
				: `Select all ${formatCount(copiesIn(list))}`;
			results.replaceChildren(...list.slice(0, shown).map(tile));
			readPrintings(draw, () => sheet.open);
			more.hidden = list.length <= shown;
			more.textContent = `Show more (${formatCount(list.length - shown)} left)`;
			drawFoot();

			// Names and images for the copies shown that the phone has no
			// catalog record for yet.
			const wanted = list.slice(0, shown).map(({items: [item]}) => ({cardId: item.entry.card_id, catalog: item.entry.catalog}));

			whenOpen(sheet, () => fillRecords(wanted, index, () => alive && sheet.open)
				.then((filled) => {
					if (filled && alive && sheet.open) {
						index = filled;

						for (const item of all) {
							item.info = entryInfo(item.entry, index, viewing);
						}

						drawSets();
						draw();
					}
				})
				.catch(() => {}));
		}

		const restart = () => {
			shown = PICK_PAGE;
			message.textContent = '';
			bar.refresh();
			draw();
		};

		// Clear all clears the search, the set, and From as well.
		const bar = pickerBar({
			countShown: () => found().length,
			filters: TRAY_FILTERS,
			id: 'tray',
			narrowed: () => search.value.trim() !== '' || setFilter.value !== '' || fromFilter.value !== '',
			onChange: () => restart(),
			onClearAll: () => {
				search.value = '';
				setFilter.value = '';

				if (fromFilter.value) {
					fromFilter.value = '';
					fromFilter.dispatchEvent(new Event('change'));
				}
			},
		});

		// A tap on a tile selects all its copies, or none; - and + under a
		// selected tile take one copy off or put one back, 1 to all of them.
		results.addEventListener('click', (event) => {
			const control = event.target.closest('.tray-pick, .pick-less, .pick-more');
			const cell = control && control.closest('.pick-cell');
			const group = cell && found().find((item) => item.key === cell.dataset.key);

			if (!group) {
				return;
			}

			const n = chosenOf(group);
			const which = ['tray-pick', 'pick-less', 'pick-more'].find((name) => control.classList.contains(name));

			if (which === 'tray-pick') {
				if (n) {
					chosen.delete(group.key);
				}
				else {
					chosen.set(group.key, group.items.length);
				}
			}
			else {
				chosen.set(group.key, Math.max(1, Math.min(group.items.length, n + (which === 'pick-more' ? 1 : -1))));
			}

			// Drawn again for the counts, keeping focus on what was tapped,
			// or on the tile once that is disabled.
			draw();

			const at = `.pick-cell[data-key="${CSS.escape(group.key)}"]`;
			const again = results.querySelector(`${at} .${which}:not(:disabled)`) || results.querySelector(`${at} .tray-pick`);

			if (again) {
				again.focus();
			}
		});

		selectAll.addEventListener('click', () => {
			const list = found();
			const every = list.every((group) => chosenOf(group) >= group.items.length);

			for (const group of list) {
				if (every) {
					chosen.delete(group.key);
				}
				else {
					chosen.set(group.key, group.items.length);
				}
			}

			draw();
		});

		search.addEventListener('input', restart);
		// The English names load once; a search typed before they are in runs again.
		loadedSpeciesNames(() => alive && sheet.open && search.value.trim() && draw());
		setFilter.addEventListener('change', restart);
		fromFilter.addEventListener('change', async () => {
			const value = fromFilter.value;
			const read = ++fromRead;

			if (!value) {
				items = all;
				fromState = 'all';
				drawSets();
				restart();

				return;
			}

			fromState = 'reading';
			restart();

			try {
				const ids = await trayFromIds(value, await loadDocument(), {index, isAlive: () => alive && sheet.open});

				if (read !== fromRead) {
					return;
				}

				items = all.filter((item) => ids.has(item.entry.id));
				fromState = 'shown';
			}
			catch {
				if (read !== fromRead) {
					return;
				}

				items = [];
				fromState = 'failed';
			}

			drawSets();
			restart();
		});

		// The places and lists, once the document is read.
		loadDocument().then((doc) => {
			const groups = trayFromChoices(doc);

			if (!groups.length || !alive) {
				return;
			}

			fromFilter.append(...groups.map((group) => h('optgroup', {label: group.label}, ...group.options.map((option) => h('option', {value: option.value}, option.label)))));
			fromRow.hidden = false;
		}).catch(() => {});
		more.addEventListener('click', () => {
			shown += PICK_PAGE;
			draw();
		});

		add.addEventListener('click', async () => {
			// In the order shown, so the tray fills in the same order. Of a
			// tile's copies, those "From" shows go first.
			const shownIds = new Set(items.map((item) => item.entry.id));
			const ids = filterPicks(groupPicks([...all].sort(byName)), {filters: null, sort: bar.state.sort}, index)
				.filter((group) => chosen.get(group.key))
				.flatMap((group) => group.items
					.map((item) => item.entry.id)
					.sort((a, b) => shownIds.has(b) - shownIds.has(a))
					.slice(0, chosen.get(group.key)));
			const target = binder;

			add.disabled = true;

			// A card this binder has a placeholder for goes into it, with
			// "Fill binder placeholders automatically" on (js/placeholder-fill.js).
			let result;

			try {
				result = await addToBinder(target.id, ids);
			}
			catch (err) {
				message.textContent = `Could not add the cards to the tray. ${err.message || errorText(err)}`;
				drawFoot();

				return;
			}

			closeSheet();

			const into = result.placed.length ? `${plural(result.placed.length, 'card', 'cards')} went into ${target.name}'s placeholders` : '';
			const trayed = result.staged.length ? `${plural(result.staged.length, 'card', 'cards')} added to the tray of ${target.name}` : '';

			toast(`${[into, trayed].filter(Boolean).join('; ')}.`, {
				action: () => {
					undoAddToBinder(target.id, result).catch((err) => toast(`Could not take them back out. ${errorText(err)}`));
				},
				actionLabel: 'Undo',
				timeout: UNDO_MS,
			});
		});

		sheet.replaceChildren(
			h('div', {class: 'sheet-head'},
				h('h3', {id: 'sheet-title'}, 'Add cards to the tray'),
				h('button', {'aria-label': 'Close', class: 'small', id: 'sheet-close', onclick: closeSheet, type: 'button'}, 'Close')
			),
			h('p', {class: 'muted', id: 'tray-intro'}, 'Pick the cards you own that are not in a binder yet. They wait in the tray until you place them.'),
			fromRow,
			search,
			// As the pocket's chooser: the sort and Filters on one row; the
			// set menu has its own row, so "All sets (12)" is never cut, and
			// Select all sits beside the count it selects (design polish,
			// 2026-11-06).
			h('div', {class: 'select-wrap tray-set-row'}, setFilter),
			bar.element,
			h('div', {class: 'tray-count-row'}, count, selectAll),
			results,
			more,
			h('div', {class: 'tray-pick-foot'}, message, add)
		);

		if (!sheet.open) {
			openDialogSheet(sheet);
		}

		// Drawn once the sheet is open, so the names it lacks are read.
		drawSets();
		draw();

		if (finePointer()) {
			search.focus();
		}
	}

	// ------------------------------------ moving a pocket to another one
	//
	// From a long press and drag, or Move to pocket in the sheet: into an
	// empty pocket, or swapping with what is there. Undo on the toast moves
	// both back, unless either pocket has changed since.

	function slotIn(fresh, where) {
		return slotsOf(fresh).find((slot) => slot.page === where.page && slot.position === where.position) || null;
	}

	async function movePockets(from, to) {
		if (!binder || listMode || (from.page === to.page && from.position === to.position)) {
			return;
		}

		const binderId = binder.id;
		const moving = slotIn(binder, from);
		const there = slotIn(binder, to);

		if (!moving) {
			return;
		}

		try {
			await movePocket(binderId, from, to);
		}
		catch (err) {
			showError('Could not move the card.', err);

			return;
		}

		const what = moving.want ? 'the placeholder' : 'the card';

		toast(there
			? `Swapped page ${from.page}, pocket ${from.position} with page ${to.page}, pocket ${to.position}.`
			: `Moved ${what} to page ${to.page}, pocket ${to.position}.`, {
			action: () => undoMove({binderId, from, moved: contentKey(moving), swapped: contentKey(there), to}),
			actionLabel: 'Undo',
			timeout: UNDO_MS,
		});
	}

	async function undoMove({binderId, from, moved, swapped, to}) {
		try {
			const fresh = await getBinder(binderId);

			if (!fresh || contentKey(slotIn(fresh, to)) !== moved || contentKey(slotIn(fresh, from)) !== swapped) {
				toast('Those pockets have changed since, so they stay as they are.');

				return;
			}

			await movePocket(binderId, to, from);
		}
		catch (err) {
			showError('Could not undo.', err);
		}
	}

	// The sheet's way to move: a page and a pocket, or the next free pocket.
	function movePanel(page, position) {
		const per = pocketsPerPage(binder);
		const pageSelect = h('select', {'aria-label': 'Page', id: 'move-page'},
			...Array.from({length: binder.page_count}, (_, i) => h('option', {selected: i + 1 === page, value: i + 1}, `Page ${i + 1}`)));
		const pocketSelect = h('select', {'aria-label': 'Pocket', id: 'move-pocket'});
		const holds = h('p', {'aria-live': 'polite', class: 'muted', id: 'move-holds'});
		const moveButton = h('button', {class: 'primary', id: 'move-go', type: 'button'}, 'Move here');
		const shiftButton = h('button', {class: 'primary', hidden: true, id: 'move-shift', type: 'button'}, 'Move here, shifting the cards between');
		const target = () => ({page: Number(pageSelect.value), position: Number(pocketSelect.value)});

		const describe = () => {
			const where = target();
			const slot = slotIn(binder, where);

			moveButton.disabled = where.page === page && where.position === position;
			holds.textContent = moveButton.disabled
				? 'This is the pocket it is in now.'
				: slot ? `Holds ${pocketContent(slot).label}. Move here shifts it and the cards between one pocket to make room; Swap trades the two.` : 'Empty.';
			moveButton.textContent = slot ? 'Swap with this pocket' : 'Move here';
			moveButton.classList.toggle('primary', !slot);
			shiftButton.hidden = !slot || moveButton.disabled;
		};

		const fillPockets = () => {
			const shownPage = Number(pageSelect.value);
			const slots = Array.from({length: per}, (_, i) => slotIn(binder, {page: shownPage, position: i + 1}));
			// The first empty pocket on the page, else the first other one.
			const empty = slots.findIndex((slot, i) => !slot && !(shownPage === page && i + 1 === position));
			const other = shownPage === page ? (position === per ? 1 : position + 1) : 1;

			// Short, so the two pickers fit side by side at 360 px; what the
			// pocket holds is the line under them.
			pocketSelect.replaceChildren(...slots.map((slot, i) => h('option', {value: i + 1}, `Pocket ${i + 1}${slot ? '' : ' (empty)'}`)));
			pocketSelect.value = String(empty >= 0 ? empty + 1 : Math.min(other, per));
			describe();
		};

		pageSelect.addEventListener('change', fillPockets);
		pocketSelect.addEventListener('change', describe);
		moveButton.addEventListener('click', () => act(() => movePockets({page, position}, target()), 'Could not move the card.'));
		shiftButton.addEventListener('click', () => act(() => shiftPockets({page, position}, target()), 'Could not move the card.'));

		const free = openPockets(binder, placed)[0];
		const nextFree = free
			? h('button', {id: 'move-next-free', onclick: () => act(() => movePockets({page, position}, free), 'Could not move the card.'), type: 'button'}, `Move to the next free pocket (page ${free.page}, pocket ${free.position})`)
			: h('p', {class: 'muted', id: 'move-no-free'}, 'No empty pocket is left in this binder.');

		fillPockets();

		return h('div', {class: 'move-panel', hidden: true, id: 'move-panel'},
			h('h4', null, 'Move to…'),
			h('button', {class: 'primary move-end', id: 'move-end', onclick: () => act(() => shiftPockets({page, position}, 'end'), 'Could not move the card.'), type: 'button'}, 'End of the binder'),
			h('p', {class: 'muted move-or'}, 'Or a pocket:'),
			h('div', {class: 'button-row'}, pageSelect, pocketSelect),
			holds,
			h('div', {class: 'button-row'}, shiftButton, moveButton, nextFree)
		);
	}

	// Remove from this binder, then Leave the pocket empty or Shift the rest
	// back (Eric, 2026-11-06). note says where the content goes.
	// onPlaceholder, a binder from a list's pocket with copies only: keep the
	// card on the list and its placeholder in the pocket, with no copy of
	// yours there (Eric, 2026-11-24).
	function removePanel({note, onEmpty, onPlaceholder = null, onShift}) {
		return h('div', {class: 'remove-panel', hidden: true, id: 'remove-panel'},
			h('h4', null, 'Remove from this binder'),
			h('p', {class: 'muted', id: 'remove-note'}, note),
			onPlaceholder ? h('p', {class: 'muted', id: 'remove-placeholder-note'}, 'Or keep it on the list and take your copies out of this pocket: the pocket shows its placeholder, and a copy you get later fills it.') : null,
			h('div', {class: 'button-row'},
				onPlaceholder ? h('button', {id: 'remove-placeholder', onclick: onPlaceholder, type: 'button'}, 'Keep the placeholder') : null,
				h('button', {id: 'remove-empty', onclick: onEmpty, type: 'button'}, 'Leave the pocket empty'),
				h('button', {class: 'primary', id: 'remove-shift', onclick: onShift, type: 'button'}, 'Shift the rest back'))
		);
	}

	// The pocket after {page, position}, in reading order, as [page,
	// position]; past the last page when it is the last pocket.
	function pocketAfter(page, position) {
		return position < pocketsPerPage(binder) ? [page, position + 1] : [page + 1, 1];
	}

	// Insert a pocket here (js/binders.js insertPocket), with Undo.
	async function insertHere(page, position) {
		if (page > binder.page_count) {
			toast('That is after the last pocket: nothing to move.');

			return;
		}

		const result = await insertPocketAt(binder.id, {page, position});

		if (!result.changed.length) {
			toast('No pocket after this one is in use, so nothing moved.');

			return;
		}

		const grew = result.done.pages ? ` The binder now has ${plural(result.done.pages.to, 'page', 'pages')}.` : '';

		toast(`An empty pocket is now page ${page}, pocket ${position}; the pockets after it moved on one.${grew}`, shiftUndo(result.done));
	}

	// Remove this empty pocket (js/binders.js closePocket), with Undo.
	async function closeHere(page, position) {
		const result = await closePocketAt(binder.id, {page, position});

		if (!result.changed.length) {
			toast('No pocket after this one is in use, so nothing moved.');

			return;
		}

		toast('The empty pocket is gone; the pockets after it moved back one.', shiftUndo(result.done));
	}

	// Undo on the toast of a shift: every pocket back, only while each holds
	// what the shift put there (js/binders.js undoShift).
	const shiftUndo = (done) => ({
		action: async () => {
			try {
				const result = await undoShifted(done);

				if (!result.back) {
					toast('Those pockets have changed since, so they stay as they are.');
				}
			}
			catch (err) {
				showError('Could not undo.', err);
			}
		},
		actionLabel: 'Undo',
		timeout: UNDO_MS,
	});

	// ------------------------------------------------------ arrange mode
	//
	// Arrange (Eric, 2026-12-09: "I should be able to add a pocket wherever I
	// wanted in the binder... after Pyroar, the binder goes to Flabébé, but I
	// wanted an extra pocket for a female Pyroar"; his design pick): a mode
	// that stands a + between every two pockets and at the end of each page,
	// and a − on an empty pocket, over the open pages (js/binder-spread.js
	// draws them, js/binder-arrange.js says where). A + inserts through the
	// paths the pocket sheets use (insertHere for a hand-made binder,
	// insertListPocket for one from a list), with their Undo toast; a −
	// closes through closeHere and closeListPocket. It is a sheet with no
	// backdrop (js/sheet.js), so Back and Escape leave it like any other.

	const arrangeBar = h('section', {'aria-label': 'Arrange the pockets', class: 'binder-arrange-bar', hidden: true, id: 'binder-arrange'},
		h('p', {class: 'muted', id: 'binder-arrange-text'}, 'Tap + to add an empty pocket, − to remove an empty one.'),
		h('button', {class: 'primary', id: 'arrange-done', onclick: () => leaveArrange(), type: 'button'}, 'Done'));
	const lastPocketUsed = () => {
		if (lastUsed === null) {
			lastUsed = lastInUse(binder, placed);
		}

		return lastUsed;
	};

	const arrangeMode = {
		add: (page, position, where) => arrangeAdd(page, position, where),
		canAdd(page, position, where) {
			const i = indexAt(page, position, binder.rows, binder.cols);

			return listMode ? canInsertList(listKeys(), i, where) : canInsertHand(lastPocketUsed(), i, where);
		},
		canRemove(page, position) {
			const i = indexAt(page, position, binder.rows, binder.cols);

			return listMode
				? i < listKeys().length && !listState(i) && Boolean(emptyMark(i))
				: !slotsOn(page).has(position) && canCloseHand(lastPocketUsed(), i);
		},
		on: () => arranging,
		remove: (page, position) => arrangeRemove(page, position),
		toggle: () => (arranging ? leaveArrange() : enterArrange()),
	};

	async function arrangeAdd(page, position, where) {
		const at = where === 'before' ? [page, position] : pocketAfter(page, position);

		try {
			if (listMode) {
				await insertListPocket(indexAt(page, position, binder.rows, binder.cols), where, `An empty pocket is now page ${at[0]}, pocket ${at[1]}; the pockets after it moved on one.`);
			}
			else {
				await insertHere(...at);
			}
		}
		catch (err) {
			showError('Could not insert the pocket.', err);
		}
	}

	async function arrangeRemove(page, position) {
		try {
			if (listMode) {
				await closeListPocket(emptyMark(indexAt(page, position, binder.rows, binder.cols)));
			}
			else {
				await closeHere(page, position);
			}
		}
		catch (err) {
			showError('Could not remove the pocket.', err);
		}
	}

	function enterArrange() {
		if (arranging || !binder || !spread) {
			return;
		}

		arranging = true;
		arrangeBar.hidden = false;
		arrangeHandle = openModeSheet(arrangeBar, {
			lockScroll: false,
			mount: null,
			onClose: () => {
				arrangeHandle = null;
				stopArrange();
			},
			remove: false,
			trap: false,
		});
		spread.update(binder);
		arrangeBar.scrollIntoView({block: 'start'});
		arrangeBar.querySelector('#arrange-done').focus({preventScroll: true});
	}

	function stopArrange() {
		if (!arranging) {
			return;
		}

		arranging = false;
		arrangeBar.hidden = true;

		if (alive && spread && binder) {
			spread.update(binder);
		}
	}

	function leaveArrange() {
		if (arrangeHandle) {
			arrangeHandle.close();
		}
		else {
			stopArrange();
		}
	}

	// Move to... with the cards between shifting: to a pocket, or 'end'.
	async function shiftPockets(from, to) {
		if (!binder || listMode) {
			return;
		}

		const moving = slotIn(binder, from);

		if (!moving) {
			return;
		}

		const label = pocketContent(moving).label;
		const result = await moveWithShift(binder.id, from, to, {expect: contentKey(moving)});

		if (!result.changed.length) {
			toast(to === 'end' ? `${label} is the last pocket in use already.` : 'Nothing moved.');

			return;
		}

		toast(to === 'end'
			? `Moved ${label} to the end of the binder, page ${result.to.page}, pocket ${result.to.position}.`
			: `Moved ${label} to page ${result.to.page}, pocket ${result.to.position}; the cards between shifted one pocket.`, shiftUndo(result.done));
	}

	// Remove from this binder: the pocket's content leaves it (a card goes to
	// no binder and no tray), and the pocket stays empty or the rest shift
	// back one pocket.
	async function removeHere(page, position, shift) {
		const slot = slotIn(binder, {page, position});

		if (!slot) {
			return;
		}

		const label = pocketContent(slot).label;
		const result = await removeFromBinder(binder.id, {page, position}, {expect: contentKey(slot), shift});

		toast(shift
			? `Removed ${label}; the pockets after it moved back one.`
			: `Removed ${label}. Page ${page}, pocket ${position} stays empty.`, shiftUndo(result.done));
	}

	// ------------------------------------------- a card out of its pocket
	//
	// A tap on a pocket holding a card takes the card out, large, over the
	// dimmed binder (js/pocket-viewer.js; Eric, 2026-11-06), with what that
	// pocket's sheet offers there: Edit pocket (the sheet itself), To the
	// tray, Move, and Card page on your own hand-made binder; Edit pocket and
	// Card page on a binder from a list; Card page alone read only. A tap
	// that places a tray card or the card in hand never gets here. Edit
	// pocket was "Details"; not "Edit copy", since the sheet changes what the
	// pocket holds (another card, which copy shows), never the copy itself
	// (design polish, 2026-11-06).

	// The pocket's element now, for the card to come from and go back to:
	// the one tapped while it is on the page, else the one drawn since that
	// is on screen (the spread draws pockets again on a sync).
	function pocketOrigin(pg, position, tapped) {
		return () => {
			if (tapped && tapped.isConnected && tapped.getClientRects().length) {
				return tapped;
			}

			const drawn = spread ? [...spread.element.querySelectorAll(`.pocket[data-page="${pg}"][data-position="${position}"]`)] : [];

			return drawn.find((node) => node.getClientRects().length > 0) || null;
		};
	}

	// One card as the viewer shows it: its art, main image, name, and line.
	function viewerCard(entry, info, line) {
		const records = recordsShown();

		return {
			art: (src) => cardArt(info, src, {eager: true}),
			slide: mainSlide(entry, info.full || info.image, records ? {family: false, records} : {}),
			subtitle: line,
			title: info.shown,
		};
	}

	function showCard({actions, entry, info, pg, position, stack = null, tapped}) {
		openPocketViewer({
			actions,
			origin: pocketOrigin(pg, position, tapped),
			// Pockets open on the page's outer edge: right on a right-hand
			// (odd) page, left on a left-hand one.
			outward: pg % 2 === 1 ? 1 : -1,
			stack,
			...viewerCard(entry, info, `${languageLabel(entry.language)} · Page ${pg}, pocket ${position}`),
		});
	}

	function viewPocket(pg, position, tapped) {
		const slot = slotsOn(pg).get(position) || null;
		const entry = slot && slot.entry_id ? entriesById.get(slot.entry_id) : null;

		if (!entry || !isLive(entry)) {
			if (!source.readOnly) {
				openSheet(pg, position);
			}

			return;
		}

		const info = entryInfo(entry, index, viewing);
		const actions = [];

		if (!source.readOnly) {
			actions.push({id: 'pv-details', label: 'Edit pocket', run: () => openSheet(pg, position)});
			// Only the copy shown: a sync may have changed the pocket since.
			actions.push({id: 'pv-to-tray', label: 'To the tray', run: () => moveToTray(binder.id, pg, position, entry.id).catch((err) => toast(err.message || `Could not move the card to the tray. ${errorText(err)}`))});

			// As the sheet: a one-pocket binder has nowhere to move to.
			if (pocketsPerPage(binder) * binder.page_count > 1) {
				actions.push({id: 'pv-move', label: 'Move to…', run: () => openSheet(pg, position, {move: true})});
			}

		}

		if (info.route) {
			actions.push({id: 'pv-card-page', label: 'Card page', route: info.route});
		}

		// Last, on a row of its own, in the danger style Delete binder has
		// (design review 2, 2026-11-20).
		if (!source.readOnly) {
			actions.push({danger: true, id: 'pv-remove', label: 'Remove from this binder', run: () => openSheet(pg, position, {remove: true})});
		}

		showCard({actions, entry, info, pg, position, tapped});
	}

	function viewListPocket(pg, position, tapped) {
		const state = listState(indexAt(pg, position, binder.rows, binder.cols));

		if (!state || !state.shown) {
			return;
		}

		const {entry} = state.shown;
		const info = entryInfo(entry, index, viewing);
		const stack = listStack(state, pg, position);
		const actions = source.readOnly ? [] : [
			{id: 'pv-details', label: 'Edit pocket', run: () => openListSheet(pg, position)},
			{id: 'pv-move', label: 'Move to…', run: () => openListSheet(pg, position, {move: true})},
		];

		if (info.route) {
			actions.push({id: 'pv-card-page', label: 'Card page', route: info.route});
		}

		if (!source.readOnly) {
			actions.push({danger: true, id: 'pv-remove', label: 'Remove from this binder', run: () => openListSheet(pg, position, {remove: true})});
		}

		showCard({actions, entry, info, pg, position, stack, tapped});
	}

	// The cards stacked in a list pocket, for the viewer to swipe through:
	// the one on top first, then the rest newest first, as Edit pocket
	// lists them (Eric, 2026-11-18). Each card once, however many copies
	// (Eric, 2026-11-25), its line naming its copies and finishes. Null for
	// a pocket of one card.
	function listStack(state, pg, position) {
		const {key, shown} = state;
		const held = gen.items && gen.items.get(key) ? gen.items.get(key).copies : [];
		const groups = cardGroups([shown.entry, ...held.filter((entry) => entry.id !== shown.entry.id)
			.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))]);

		if (groups.length < 2) {
			return null;
		}

		const pocket = {age: binder.created_at, binderId: binder.id, index: indexAt(pg, position, binder.rows, binder.cols), key};
		const faces = groups.map((group) => groupFace(group, {rankOf: gen.rankOf, shownId: shown.entry.id, skipped: skips.get(key), taken: takenFor(claims, group, pocket)}));
		const finishWords = (group) => {
			const codes = [...new Set(group.map((entry) => entryFinish(entry)))];

			return codes.length > 1 ? codes.map((code) => (FINISHES[code] ? FINISHES[code].text || FINISHES[code].label : 'REG')).join(' + ') : null;
		};
		const line = (entry, group) => [languageLabel(entry.language), entry.condition, group.length > 1 ? `${group.length} copies` : null, finishWords(group), `Page ${pg}, pocket ${position}`].filter(Boolean).join(' · ');
		const binderId = binder.id;

		return {
			cards: faces.map((entry, i) => viewerCard(entry, entryInfo(entry, index, viewing), line(entry, groups[i]))),
			onPick: source.readOnly ? null : (i) => {
				setPocketPick(binderId, key, faces[i].id).catch((err) => toast(err.message || `Could not pick the copy. ${errorText(err)}`));
			},
		};
	}

	// ------------------------------------------- lay out from a list
	//
	// A hand-made binder takes a checklist's Pokémon as placeholders in its
	// empty pockets, in Pokédex order (js/binder-layout.js; Eric,
	// 2026-11-06). A sheet picks the list and shows what would happen, then
	// one save, with Undo on the toast.

	let closeLayout = () => {};

	async function openLayout() {
		let doc;

		try {
			doc = await loadDocument();
		}
		catch (err) {
			showError('Could not open the lists.', err);

			return;
		}

		if (!alive || !binder || listMode) {
			return;
		}

		const binderId = binder.id;
		const lists = sourceChoices(doc).checklist;
		const box = h('dialog', {'aria-labelledby': 'layout-title', class: 'pocket-sheet resize-sheet', id: 'layout-sheet'});
		const select = h('select', {'aria-label': 'Checklist', id: 'layout-list'}, lists.map((item) => h('option', {value: item.id}, item.name)));
		const from = h('div', {'aria-label': 'Where the placeholders go', class: 'resize-choice', id: 'layout-from', role: 'radiogroup'},
			h('label', null, h('input', {checked: true, id: 'layout-from-after', name: 'layout-from', type: 'radio', value: 'after'}), h('span', null, 'After the last pocket in use')),
			h('label', null, h('input', {id: 'layout-from-start', name: 'layout-from', type: 'radio', value: 'start'}), h('span', null, 'Every empty pocket from page 1')));
		const lines = h('div', {'aria-live': 'polite', class: 'resize-lines', id: 'layout-preview'});
		const addPages = h('input', {id: 'layout-add-pages', type: 'checkbox'});
		const addText = h('span', {id: 'layout-add-text'});
		// A bordered 48 px row, as the radio rows above it.
		const addRow = h('label', {class: 'layout-add', hidden: true, id: 'layout-add'}, addPages, addText);
		const message = h('p', {'aria-live': 'polite', class: 'form-error', id: 'layout-error'});
		const cancel = h('button', {id: 'layout-cancel', type: 'button'}, lists.length ? 'Cancel' : 'Close');
		const go = h('button', {class: 'primary', disabled: true, id: 'layout-go', type: 'button'}, 'Lay out');
		let loaded = null;
		let asked = 0;
		let handle = null;

		const fromValue = () => from.querySelector('input:checked').value;
		const options = () => ({addPages: addPages.checked, from: fromValue()});

		function finish() {
			closeLayout = () => {};

			if (handle) {
				handle.close();
			}
		}

		// The preview for the list read and the choices now; the latest wins.
		async function draw() {
			const ticket = ++asked;

			go.disabled = true;
			message.textContent = '';

			if (!loaded) {
				return;
			}

			if (loaded.gone) {
				lines.replaceChildren(h('p', null, 'That list was deleted. Choose another.'));

				return;
			}

			try {
				const preview = await previewLayout(binderId, loaded, options());

				if (ticket !== asked || !box.open) {
					return;
				}

				const offer = addPagesText(preview.plan, pocketsPerPage(binder));

				lines.replaceChildren(...previewLines(preview, {from: fromValue(), partial: loaded.partial}).map((line) => h('p', null, line)));
				addText.textContent = offer || addText.textContent;
				addRow.hidden = !offer && !addPages.checked;
				go.disabled = !preview.plan.pockets.length;
			}
			catch (err) {
				if (ticket === asked) {
					message.textContent = `Could not work it out. ${err.message || errorText(err)}`;
				}
			}
		}

		async function read() {
			const ticket = ++asked;

			loaded = null;
			addPages.checked = false;
			addRow.hidden = true;
			go.disabled = true;
			lines.replaceChildren(h('p', {class: 'muted'}, 'Reading the list and your cards…'));

			try {
				const result = await readList(select.value, {index, isAlive: () => alive && box.open});

				if (ticket !== asked || !box.open) {
					return;
				}

				loaded = result;
				index = result.index || index;
				draw();
			}
			catch (err) {
				if (ticket === asked) {
					lines.replaceChildren();
					message.textContent = `The list could not be read. ${err.message || errorText(err)}`;
				}
			}
		}

		select.addEventListener('change', read);
		from.addEventListener('change', draw);
		addPages.addEventListener('change', draw);
		cancel.addEventListener('click', finish);
		closeOnBackdrop(box, () => finish(), {dirty: true});
		go.addEventListener('click', async () => {
			const name = loaded.name || 'the list';

			go.disabled = true;
			cancel.disabled = true;

			let result;

			try {
				result = await applyLayout(binderId, loaded, options());
			}
			catch (err) {
				go.disabled = false;
				cancel.disabled = false;
				message.textContent = `Could not lay it out. Nothing was changed. ${err.message || errorText(err)}`;

				return;
			}

			finish();
			toast(doneText(result, name), {
				action: () => {
					undoLayout(result.done)
						.then((undone) => toast(undoText(undone, result.done)))
						.catch((err) => toast(`Could not undo. ${errorText(err)}`));
				},
				actionLabel: 'Undo',
				timeout: UNDO_MS,
			});
		});

		box.append(
			h('div', {class: 'sheet-head'}, h('h3', {id: 'layout-title'}, `Lay out ${binder.name} from a list`)),
			...(lists.length
				? [
					// One sentence (design polish, 2026-11-06): the preview
					// under it says what is skipped and where it starts.
					h('p', {class: 'muted', id: 'layout-intro'}, 'Puts the list\'s Pokémon in empty pockets as placeholders, in Pokédex order.'),
					h('label', {class: 'field-label', for: 'layout-list'}, 'Checklist'),
					h('span', {class: 'select-wrap'}, select),
					from,
					lines,
					addRow,
				]
				: [h('p', {id: 'layout-none'}, 'You have no checklists yet. Make one in the Lists tab, such as a region, then come back.')]),
			// Lay out and Cancel stay in reach at the sheet's foot while the
			// preview scrolls (design polish, 2026-11-06: off screen at 740
			// px tall).
			h('div', {class: 'sheet-foot', id: 'layout-foot'},
				message,
				h('div', {class: 'button-row'}, cancel, lists.length ? go : null))
		);
		root.append(box);
		handle = openDialogSheet(box, {onClose: () => {
			closeLayout = () => {};
			box.remove();
		}});
		closeLayout = finish;

		if (lists.length) {
			select.focus();
			read();
		}
		else {
			cancel.focus();
		}
	}

	// ------------------------------------------------ print placeholders
	//
	// Paper cards for the pockets still to fill, to slip into the real
	// binder (js/placeholder-print.js picks them, js/placeholder-print-view.js
	// prints them; from a survey of other binder apps, 2026-11-19). Each
	// pocket is described here, where its slot or list state is known: the
	// Pokédex number, the name, a line for a specific card, and the pictures
	// to try (the card's large image, then the official artwork, then the
	// sprite).

	function paperCard(where, what) {
		if (what.kind === 'pokemon') {
			return {
				...where,
				detail: null,
				dex: what.dex,
				images: [artworkUrl(what.dex), spriteUrl(what.dex)],
				name: what.name || `Pokémon ${dexLabel(what.dex)}`,
			};
		}

		const catalog = what.catalog || 'international';
		const record = what.cardId ? index.get(indexKey(catalog, what.cardId)) || null : null;
		const local = display(record, [catalogFor(viewing) === catalog ? viewing : null, what.language || null, catalogLanguage(catalog)]);
		const info = what.entry ? entryInfo(what.entry, index, viewing) : null;
		const dex = (record && Array.isArray(record.dex_ids) && record.dex_ids[0]) || what.dex || null;
		const base = (local && local.image) || what.image || null;

		return {
			...where,
			detail: [(info && info.setName) || (local && local.set_name), (info && info.number) || (record && record.collector_number)].filter(Boolean).join(' · ') || null,
			dex,
			images: [(info && info.full) || cardImage(base, 'high'), dex ? artworkUrl(dex) : null, dex ? spriteUrl(dex) : null],
			name: (info && info.shown) || (local && local.name) || what.name || what.cardId || 'A card',
		};
	}

	const entryCard = (entry) => ({catalog: entry.catalog, cardId: entry.card_id, entry, kind: 'card', language: entry.language});

	// One pocket with something to print, as a paper card.
	function printCard(pocket) {
		const where = {page: pocket.page, position: pocket.position, status: pocket.status};

		if (listMode) {
			const {item} = listState(indexAt(pocket.page, pocket.position, binder.rows, binder.cols));

			return paperCard(where, item.kind === 'pokemon'
				? {dex: item.dex, kind: 'pokemon', name: item.name}
				: {catalog: item.catalog, cardId: item.cardId, dex: item.dexIds && item.dexIds[0], image: item.image, kind: 'card', name: item.name});
		}

		const slot = slotsOn(pocket.page).get(pocket.position);

		if (slot.entry_id) {
			const entry = entriesById.get(slot.entry_id);

			return entry ? paperCard(where, entryCard(entry)) : paperCard(where, {kind: 'card', name: 'A card no longer owned'});
		}

		return isPokemonWant(slot.want)
			? paperCard(where, {dex: slot.want.dex, kind: 'pokemon', name: slot.want.name})
			: paperCard(where, {catalog: slot.want.catalog, cardId: slot.want.card_id, dex: slot.want.dex, image: slot.want.image, kind: 'card', name: slot.want.name});
	}

	function openPrint() {
		const statusAt = listMode
			? (page, position) => {
				const i = indexAt(page, position, binder.rows, binder.cols);
				const key = listKeys()[i];

				return listPocketStatus(key, key ? listState(i).shown : null);
			}
			: (page, position) => handPocketStatus(slotsOn(page).get(position), (entryId) => Boolean(liveEntry(entryId)));

		openPlaceholderPrint({
			binderName: binder.name,
			cards: printablePockets(binder, statusAt).map(printCard),
			shownPages: spread.pages(),
		});
	}

	// ------------------------------------- make a list binder from this
	//
	// A hand-made binder shows one copy per pocket; a binder from a list
	// shows a Pokémon (or a card) per pocket and every copy of it on a tap.
	// This makes a NEW binder from a list with the From a list form,
	// prefilled, and a hand pick for every pocket whose Pokémon or card this
	// binder holds, naming the copy that sits here (js/binder-convert.js;
	// Eric, 2026-11-18). This binder is never changed.

	// The hand-made binder's pockets and the live copies, read fresh, so a
	// card placed on another phone while the form was open counts.
	async function handNow(binderId) {
		const doc = await loadDocument();
		const hand = liveBinders(doc.binders).find((item) => item.id === binderId && !isGenerated(item));

		if (!hand) {
			throw new Error('This binder is not on this phone any more.');
		}

		return {doc, hand, liveIds: new Set((doc.cards || []).filter(isLive).map((entry) => entry.id)), slots: slotsOf(hand, placements(doc.binders))};
	}

	async function openConvert() {
		let now;

		try {
			now = await handNow(binder.id);
		}
		catch (err) {
			showError('Could not open the lists.', err);

			return;
		}

		if (!alive || !binder || listMode) {
			return;
		}

		const {doc, hand} = now;
		// The list it was laid out from is not recorded, so the checklist
		// that matches its Pokémon best starts chosen (guessChecklist).
		const cardDex = cardDexFrom(index);
		const entries = new Map((doc.cards || []).map((entry) => [entry.id, entry]));
		const dex = handDex(now.slots, {
			cardDex,
			copyDex: (entryId) => {
				const entry = entries.get(entryId);

				return entry ? cardDex(entry.catalog || 'international', entry.card_id) : [];
			},
		});
		const lists = sourceChoices(doc).checklist.map((item) => ({dex: checklistDex(sourceEntry({source: {id: item.id, kind: 'checklist'}}, doc)), id: item.id}));
		const guess = guessChecklist(lists, dex) || (lists[0] ? lists[0].id : null);
		const preview = h('p', {'aria-live': 'polite', class: 'muted', id: 'convert-preview'});
		let section = null;
		let asked = 0;

		// What the picks will be for the list chosen now; the latest wins.
		function drawPreview() {
			const ticket = ++asked;

			if (!section) {
				return;
			}

			preview.textContent = '';
			section.ready().then((loaded) => {
				if (ticket === asked && loaded && !loaded.gone) {
					preview.textContent = convertPreview(handPicks(now.slots, loaded.items, {liveIds: now.liveIds}), hand.name);
				}
			}).catch(() => {
				// The list section says what went wrong.
			});
		}

		section = ruleSection({doc, index, onChange: drawPreview, start: {cols: hand.cols, rows: hand.rows, ...(guess ? {id: guess, kind: 'checklist'} : {})}});
		drawPreview();

		editor.replaceChildren(binderForm({
			below: preview,
			initial: {cover_color: hand.cover_color, name: listBinderName(hand.name), notes: hand.notes || ''},
			onCancel: () => editor.replaceChildren(),
			onSubmit: async (fields, form) => {
				const loaded = await form.ready();

				if (loaded.gone) {
					throw new Error('That list was deleted. Choose another.');
				}

				checkWholeList(loaded);

				const rule = form.rule();
				const {plan} = await planLayout({cols: fields.cols, extra_pages: fields.extra_pages, rows: fields.rows, rule}, loaded);
				const fresh = await handNow(hand.id);
				const result = handPicks(fresh.slots, loaded.items, {keys: plan.snapshot.keys, liveIds: fresh.liveIds});
				const made = await createGeneratedBinder(fields, rule, plan.snapshot, {languages: plan.languages, picks: result.picks});

				go(`binders/${encodeURIComponent(made.id)}`);
				// Long enough to read; the × closes it sooner.
				toast(convertDoneText({...result, name: made.name}, fresh.hand.name), {timeout: 12000});
			},
			rule: section,
			title: `Make a list binder from ${hand.name}`,
		}));
		editor.scrollIntoView({block: 'start'});
	}

	// ------------------------------------------------- the pocket sheet

	function closeSheet() {
		if (sheet && sheet.open) {
			sheet.close();
		}
	}

	async function act(work, failText) {
		try {
			await work();
			closeSheet();
		}
		catch (err) {
			const box = sheet.querySelector('.form-error');

			if (box) {
				box.textContent = `${failText} ${err.message || errorText(err)}`;
			}
			else {
				showError(failText, err);
			}
		}
	}

	// How many copies like the one in a pocket you have (same card,
	// language, finish, and condition), with a stepper to fix the count while
	// paging through the binder (js/copy-sheet.js). The copy in the pocket
	// stays there: the count never goes below 1, and + adds copies in no
	// pocket. Copies are alike only in the same Stored in place (alikeKey),
	// so the label names the place when the pocket's copy has one.
	function pocketCount(entry, label) {
		const key = alikeKey(entry);
		const alike = [...entriesById.values()].filter((item) => isLive(item) && alikeKey(item) === key);
		const places = new Map([...placed].map(([entryId, where]) => [entryId, {binder_id: where.binder.id, binder_name: where.binder.name, page: where.slot.page, position: where.slot.position}]));

		return h('div', {class: 'pocket-count', id: 'pocket-count'},
			h('p', {class: 'pocket-count-label', id: 'pocket-count-label'}, entry.storage ? `Copies like this, stored in ${entry.storage}` : 'Copies like this'),
			copyStepper({entries: alike, keep: entry.id, label, min: 1, places}).element
		);
	}

	// The sheet for one pocket. The page travels with it, so a redraw while
	// it is open (a sync, a turn) cannot move what it saves to another page.
	// move: open on Move to... (the Move to... of a card out of its pocket);
	// remove: open on Remove from this binder.
	// Edit this copy (Eric, 2026-12-24; plans/edit-one-copy.md): the card
	// page's sheet on exactly the copy this pocket shows. It opens in this
	// sheet's place, and closing it is back in the binder.
	function editCopyButton(entry, message) {
		return h('button', {class: 'primary pocket-edit-copy', id: 'pocket-edit-copy', onclick: async (event) => {
			const button = event.currentTarget;
			const info = entryInfo(entry, index, viewing);

			if (button.getAttribute('aria-busy') === 'true') {
				return;
			}

			button.setAttribute('aria-busy', 'true');

			try {
				await editOneCopy(entry, {
					name: info.shown || info.name,
					number: info.number || null,
					// The pocket sheet's close, and then its Back, are done
					// before the next opens, or they would close that one.
					ready: async () => {
						const from = button.closest('dialog');

						if (from && from.open) {
							await new Promise((resolve) => {
								from.addEventListener('close', () => queueMicrotask(resolve), {once: true});
								from.close();
							});
						}

						await afterSheetsClosed();
					},
				});
			}
			catch (err) {
				button.removeAttribute('aria-busy');
				message.textContent = `Could not open the copy. ${errorText(err)}`;
			}
		}, type: 'button'}, 'Edit this copy');
	}

	function openSheet(page, position, {move = false, remove = false} = {}) {
		const slot = pageSlots(binder, page, placed).get(position) || null;
		const content = pocketContent(slot);
		const chooser = h('div', {class: 'chooser', hidden: Boolean(slot)});
		const message = h('p', {'aria-live': 'polite', class: 'form-error'});
		const per = pocketsPerPage(binder) * binder.page_count;
		const mover = slot && ['card', 'gone', 'want'].includes(content.kind) && per > 1 ? movePanel(page, position) : null;
		const remover = slot && !slot.art
			? removePanel({
				note: content.kind === 'card'
					? 'The card leaves this binder and goes to Not in a binder. To keep it for this binder, use To the tray.'
					: content.kind === 'want' ? 'The placeholder goes.' : 'The pocket is free again.',
				onEmpty: () => act(() => removeHere(page, position, false), 'Could not remove it.'),
				onShift: () => act(() => removeHere(page, position, true), 'Could not remove it.'),
			})
			: null;

		const header = h('div', {class: 'sheet-head'},
			h('h3', {id: 'sheet-title'}, `Page ${page}, pocket ${position}`),
			h('button', {'aria-label': 'Close', class: 'small', id: 'sheet-close', onclick: closeSheet, type: 'button'}, 'Close')
		);

		const current = slot
			? h('div', {class: 'sheet-current'},
				h('p', {class: 'big', id: 'sheet-current-label'}, content.label),
				content.kind === 'card' ? pocketCount(entriesById.get(slot.entry_id), content.label) : null,
				content.kind === 'card' ? editCopyButton(entriesById.get(slot.entry_id), message) : null,
				h('div', {class: 'button-row'},
					content.info && content.info.route && (content.kind === 'card' || content.kind === 'want')
						? link(content.info.route, {class: 'button', onclick: closeSheet}, 'Open card')
						: null,
					slot.art
						? null
						: h('button', {id: 'pocket-change', onclick: (event) => {
							event.currentTarget.closest('.sheet-current').hidden = true;
							chooser.hidden = false;
						}, type: 'button'}, 'Change'),
					['card', 'gone', 'want'].includes(content.kind) && per > 1
						? h('button', {id: 'pocket-move', onclick: (event) => {
							event.currentTarget.closest('.sheet-current').hidden = true;
							mover.hidden = false;
							mover.querySelector('#move-page').focus();
						}, type: 'button'}, 'Move to…')
						: null,
					content.kind === 'card'
						? h('button', {id: 'pocket-to-tray', onclick: () => act(() => moveToTray(binder.id, page, position, slot.entry_id), 'Could not move the card to the tray.'), type: 'button'}, 'To the tray')
						: null,
					h('button', {id: 'pocket-insert-before', onclick: () => act(() => insertHere(page, position), 'Could not insert the pocket.'), type: 'button'}, 'Insert a pocket before'),
					h('button', {id: 'pocket-insert-after', onclick: () => act(() => insertHere(...pocketAfter(page, position)), 'Could not insert the pocket.'), type: 'button'}, 'Insert a pocket after'),
					slot.art
						? h('p', {class: 'muted'}, 'Michi art is edited with the art tools, which are not here yet.')
						: h('button', {class: 'danger', id: 'pocket-clear', onclick: (event) => {
							event.currentTarget.closest('.sheet-current').hidden = true;
							remover.hidden = false;
							remover.querySelector('#remove-shift').focus();
						}, type: 'button'}, 'Remove from this binder')
				))
			: null;

		chooser.append(...pocketChooser(page, position, message));

		// An empty pocket: Insert a pocket here moves every later pocket on
		// one; Remove this empty pocket moves them back (Eric, 2026-11-24).
		if (!slot) {
			chooser.append(h('div', {class: 'button-row pocket-shift-row'},
				h('button', {id: 'pocket-insert-here', onclick: () => act(() => insertHere(page, position), 'Could not insert the pocket.'), type: 'button'}, 'Insert a pocket here'),
				h('button', {id: 'pocket-close', onclick: () => act(() => closeHere(page, position), 'Could not remove the pocket.'), type: 'button'}, 'Remove this empty pocket')));
		}

		sheet.replaceChildren(header, current || '', mover || '', remover || '', chooser, message);
		// On a phone focus goes to Close, not the search field: most people
		// scroll the list, and a focused field raises the keyboard over it.
		// With a mouse the search takes it. Back closes the sheet instead of
		// leaving the binder.
		if (!sheet.open) {
			openDialogSheet(sheet);
		}

		if (!slot && finePointer()) {
			sheet.querySelector('#owned-search').focus();
		}

		if (move && mover) {
			current.hidden = true;
			mover.hidden = false;
			mover.querySelector('#move-page').focus();
		}
		else if (remove && remover) {
			current.hidden = true;
			remover.hidden = false;
			remover.querySelector('#remove-shift').focus();
		}
	}

	// The three ways to fill a pocket: one of your cards, a placeholder, or
	// empty on purpose.
	function pocketChooser(page, position, message) {
		const ownedPanel = h('div', {id: 'owned-panel'});
		const wantPanel = h('div', {hidden: true, id: 'want-panel'});
		const tabs = h('div', {class: 'segmented sheet-tabs', role: 'radiogroup'},
			h('label', null, h('input', {checked: true, id: 'choose-owned', name: 'pocket-choice', type: 'radio', value: 'owned'}), h('span', null, 'Your cards')),
			h('label', null, h('input', {id: 'choose-want', name: 'pocket-choice', type: 'radio', value: 'want'}), h('span', null, 'Placeholder'))
		);

		tabs.addEventListener('change', () => {
			const want = tabs.querySelector('input:checked').value === 'want';

			ownedPanel.hidden = want;
			wantPanel.hidden = !want;

			// A placeholder is found by typing its name; your cards are
			// mostly scrolled, so their search waits for a tap.
			if (want) {
				wantPanel.querySelector('#want-search').focus();
			}
		});

		ownedPanel.append(...ownedPicker(page, position, message));
		wantPanel.append(...wantPicker(page, position, message));

		return [
			tabs,
			ownedPanel,
			wantPanel,
			h('button', {class: 'leave-empty', id: 'pocket-leave-empty', onclick: () => act(() => leaveEmpty(binder.id, page, position), 'Could not save the pocket.'), type: 'button'}, 'Leave empty on purpose'),
		];
	}

	// Your cards, those not in a binder yet first. Alike copies not in a
	// pocket share one tile with a count (pickKey), and a tap places one of
	// them, one in no tray if it can; a copy in a pocket keeps its own tile,
	// which says where it is.
	// onChoose(entry): a binder made from a list's Add a card here, which
	// takes any copy, one already in a pocket too (a hand pick).
	function ownedPicker(page, position, message, {onChoose = null} = {}) {
		const search = h('input', {'aria-label': 'Search your cards', autocomplete: 'off', class: 'search', id: 'owned-search', placeholder: 'Search your cards', type: 'search'});
		const filter = h('div', {class: 'segmented', id: 'owned-filter', role: 'radiogroup'},
			h('label', null, h('input', {checked: true, name: 'owned-filter', type: 'radio', value: 'unplaced'}), h('span', null, 'Not in a binder')),
			h('label', null, h('input', {name: 'owned-filter', type: 'radio', value: 'all'}), h('span', null, 'All my cards'))
		);
		const count = h('p', {'aria-live': 'polite', class: 'muted', id: 'owned-count'});
		const results = h('div', {class: 'pick-grid', id: 'owned-results'});
		const confirmBox = h('div', {class: 'move-confirm', hidden: true, id: 'move-confirm', role: 'alertdialog'});
		const more = h('button', {hidden: true, id: 'owned-more', type: 'button'}, 'Show more');
		let shown = PICK_PAGE;

		const live = data.cards.filter(isLive).map((entry) => ({entry, info: entryInfo(entry, index, viewing), where: locate(data.binders, entry.id)}));
		const free = new Set(trayCandidates(data.cards, data.binders).map((entry) => entry.id));

		live.sort((a, b) => (Boolean(a.where) - Boolean(b.where)) || a.info.name.localeCompare(b.info.name) || String(a.entry.created_at).localeCompare(String(b.entry.created_at)));

		function choose(item) {
			const {entry, where} = item;

			if (onChoose) {
				onChoose(entry);

				return;
			}

			if (where && where.binder_id === binder.id && where.page === page && where.position === position) {
				closeSheet();

				return;
			}

			if (!where) {
				act(() => placeCard(binder.id, page, position, entry.id), 'Could not place the card.');

				return;
			}

			confirmBox.replaceChildren(
				h('p', {id: 'move-text'}, `This copy is in ${where.binder_name}, page ${where.page}, pocket ${where.position}. Move it here?`),
				h('div', {class: 'button-row'},
					h('button', {id: 'move-no', onclick: () => {
						confirmBox.hidden = true;
					}, type: 'button'}, 'Cancel'),
					h('button', {class: 'primary', id: 'move-yes', onclick: () => act(() => placeCard(binder.id, page, position, entry.id), 'Could not move the card.'), type: 'button'}, 'Move it here')
				)
			);
			confirmBox.hidden = false;
			confirmBox.querySelector('#move-yes').focus();
		}

		const onlyLoose = () => filter.querySelector('input:checked').value === 'unplaced';
		const tilesOf = (list) => groupPicks(list, (item) => (item.where ? item.entry.id : pickKey(item.entry)));
		// The tiles the search and Filters leave.
		const visible = () => {
			const groups = filterPicks(tilesOf(findByText(live.filter((item) => !onlyLoose() || !item.where), search.value, (item) => item.info.search)), bar.state, index);

			// Copies in no pocket yet stay first.
			return [...groups.filter((group) => !group.items[0].where), ...groups.filter((group) => group.items[0].where)];
		};

		function draw() {
			const query = search.value.trim();
			const loose = onlyLoose();
			const offered = live.filter((item) => !loose || !item.where);
			const groups = visible();
			const copies = copiesIn(groups);

			bar.setItems(tilesOf(offered).map((group) => pickFilterItem(group, index)));

			if (!live.length) {
				count.textContent = 'No cards on this phone yet. Add a placeholder for a card you want instead.';
			}
			else if (!copies) {
				count.textContent = loose && !query && !offered.length
					? 'Every card you own is in a binder. Pick All my cards to move one.'
					: 'No cards match.';
			}
			else {
				count.textContent = `${plural(copies, 'card', 'cards')}${loose ? ' not in a binder yet' : ''}.`;
			}

			results.replaceChildren(...groups.slice(0, shown).map((group) => {
				const item = group.items[0];
				const pick = group.items.find((copy) => free.has(copy.entry.id)) || item;
				// Picking a physical copy: its language always shows.
				const frame = artOf(group.items.map((copy) => copy.entry), item.info, (src) => tileArt({count: group.items.length, finish: copyFinish(item.entry), info: item.info, languages: [item.entry.language], src}));

				return h('button', {class: 'pick', 'data-entry': item.entry.id, onclick: () => choose(pick), type: 'button'},
					frame,
					h('span', {class: 'tile-name'}, item.info.shown),
					h('span', {class: 'tile-meta'}, [item.info.number ? `#${item.info.number}` : null, item.info.setName].filter(Boolean).join(' · ') || item.entry.card_id),
					h('span', {class: item.where ? 'tile-meta pick-where' : 'tile-meta pick-where loose'}, item.where ? `In ${item.where.binder_name}, p${item.where.page}` : 'Not in a binder')
				);
			}));
			more.hidden = groups.length <= shown;
			more.textContent = `Show more (${formatCount(groups.length - shown)} left)`;
			readPrintings(draw, () => sheet.open);

			// Names and images for the copies shown that the phone has no
			// catalog record for yet.
			const wanted = groups.slice(0, shown).map(({items: [item]}) => ({cardId: item.entry.card_id, catalog: item.entry.catalog}));

			whenOpen(sheet, () => fillRecords(wanted, index, () => alive && sheet.open)
				.then((filled) => {
					if (filled && alive && sheet.open) {
						index = filled;

						for (const item of live) {
							item.info = entryInfo(item.entry, index, viewing);
						}

						draw();
					}
				})
				.catch(() => {}));
		}

		const restart = () => {
			shown = PICK_PAGE;
			confirmBox.hidden = true;
			message.textContent = '';
			bar.refresh();
			draw();
		};

		// Filters, as in My Cards; Clear all clears the search too.
		const bar = pickerBar({
			countShown: () => visible().length,
			filters: PICK_FILTERS,
			id: 'owned',
			narrowed: () => search.value.trim() !== '',
			onChange: () => restart(),
			onClearAll: () => {
				search.value = '';
			},
		});

		search.addEventListener('input', restart);
		// The English names load once; a search typed before they are in runs again.
		loadedSpeciesNames(() => alive && sheet.open && search.value.trim() && draw());
		filter.addEventListener('change', restart);
		more.addEventListener('click', () => {
			shown += PICK_PAGE;
			draw();
		});

		draw();

		return [search, filter, bar.element, confirmBox, count, results, more];
	}

	// A placeholder: search the catalog by name or number, in the viewing
	// language, with the shared card search (js/wishlist.js searchCards: kept
	// on the phone for a day, so a search made once works offline, and no
	// TCG Pocket cards).
	function wantPicker(page, position, message) {
		const lang = viewing;
		const catalog = catalogFor(lang);
		const search = h('input', {'aria-label': 'Search the catalog by name', autocomplete: 'off', class: 'search', id: 'want-search', placeholder: 'Card name, such as Pikachu', type: 'search'});
		const status = h('p', {'aria-live': 'polite', class: 'muted', id: 'want-status'}, `Searches the ${languageLabel(lang)} catalog for a card you do not own yet.`);
		const results = h('div', {class: 'pick-grid', id: 'want-results'});
		const form = h('form', {class: 'want-form', id: 'want-form'}, search, h('button', {class: 'primary', id: 'want-go', type: 'submit'}, 'Search'));
		let asked = 0;

		async function choose(card) {
			await act(() => placePlaceholder(binder.id, page, position, {
				card_id: card.id,
				catalog: card.catalog || catalog,
				image: card.image || null,
				name: card.name,
				variant_id: null,
			}), 'Could not save the placeholder.');

			// The set name, for the tile: from the search when it knew it,
			// else read from the catalog. The placeholder works without it.
			const known = card.setName
				? Promise.resolve([{catalog: card.catalog || catalog, collector_number: card.localId, id: card.id, localizations: {[lang]: {image: card.image || null, lang, name: card.name, set_name: card.setName}}, set_id: card.setId}])
				: importApi.cardDetail(lang, card.id).then((detail) => (detail && detail.set ? [recordFrom(catalog, lang, detail)] : null));

			known
				.then((records) => (records ? saveToCardIndex(records) : null))
				.then((filled) => {
					if (filled && alive && binder) {
						index = filled;
						drawPage();
					}
				})
				.catch(() => {});
		}

		async function look() {
			message.textContent = '';

			const query = search.value.trim();

			if (query.length < 2) {
				status.textContent = 'Type at least two letters of the name.';

				return;
			}

			const ticket = ++asked;

			status.textContent = 'Searching…';
			results.replaceChildren();

			try {
				const {more, results: list} = await searchCards(query, lang);

				if (ticket !== asked || !alive) {
					return;
				}

				status.textContent = list.length
					? `${plural(list.length + more, 'card', 'cards')} found for "${query}"${more ? `, the first ${formatCount(list.length)} shown` : ''}.`
					: `No ${languageLabel(lang)} cards found for "${query}".`;
				results.replaceChildren(...list.map((card) => {
					// The set's real name when the set list is on the phone;
					// never its raw id.
					const info = {name: card.name, number: card.localId, setName: card.setName};

					return h('button', {class: 'pick', 'data-card': card.id, onclick: () => choose(card), type: 'button'},
						h('div', {class: 'art-wrap'}, cardArt(info, cardImage(card.image, 'low'))),
						h('span', {class: 'tile-name'}, card.shown || card.name),
						h('span', {class: 'tile-meta'}, [card.localId ? `#${card.localId}` : null, card.setName].filter(Boolean).join(' · '))
					);
				}));
			}
			catch (err) {
				if (ticket !== asked) {
					return;
				}

				if (err instanceof SearchHint) {
					status.textContent = err.message;
				}
				else if (!navigator.onLine) {
					status.textContent = 'This search needs a connection the first time. Your own cards are under Your cards.';
				}
				else {
					status.textContent = `The catalog search did not work. ${errorText(err)}`;
				}
			}
		}

		const now = searchAsTyped(search, look);

		form.addEventListener('submit', (event) => {
			event.preventDefault();
			now();
			look();
		});

		return [form, status, results];
	}

	const stop = source.watch ? source.watch(() => {
		if (alive) {
			load();
		}
	}) : () => {};

	// A cover picture that arrives later is painted on the spread's board.
	const stopCovers = onCoversChange(() => {
		if (alive && spread) {
			spread.refreshCover();
		}
	});
	// A twin found, or the twins on the phone read after the first draw,
	// redraws the pages shown, once a frame; a new photo or pin is a save,
	// which the binder already draws again for (source.watch), and a
	// family member's records do not change while it is open.
	let imagesFrame = 0;
	const stopImages = onImagesChange(() => {
		if (alive && spread && !imagesFrame) {
			imagesFrame = requestAnimationFrame(() => {
				imagesFrame = 0;

				if (alive && spread && binder) {
					drawPage();
				}
			});
		}
	}, {records: false});

	// The English names of Japanese and Korean prints, read after the
	// first draw, redraw the pages shown.
	loadedSpeciesNames(() => alive && spread && binder && drawPage());
	document.addEventListener('visibilitychange', onVisible);
	root.append(...[back, body, sheet].filter(Boolean));
	load();

	return () => {
		alive = false;
		closeSheet();
		leaveArrange();
		closeResize();
		closeLayout();
		clearTimeout(trayNoteTimer);
		clearTimeout(handMessageTimer);
		clearTimeout(markTimer);
		document.removeEventListener('keydown', onHandKey);
		document.removeEventListener('visibilitychange', onVisible);
		stop();
		stopCovers();
		stopImages();
		cancelAnimationFrame(imagesFrame);

		if (spread) {
			spread.destroy();
		}
	};
}

// ------------------------------------------- cards not in any binder

export function unplacedView(root) {
	let alive = true;
	let shown = Math.max(LIST_PAGE, fromHistory('shown', LIST_PAGE));
	let index = new Map();
	let groups = [];
	// The tiles on screen, by group.
	let tiles = new Map();

	const viewing = viewingLanguage();
	const summary = h('p', {class: 'muted', id: 'unplaced-summary'});
	const grid = h('div', {class: 'card-grid', id: 'unplaced-grid'});
	const more = h('button', {hidden: true, type: 'button'}, 'Show more');
	const body = h('div');

	more.addEventListener('click', () => {
		shown += LIST_PAGE;
		rememberInHistory({shown});
		draw();
	});

	function build(entries) {
		const map = new Map();

		for (const entry of entries) {
			const key = `${entry.catalog}|${entry.card_id}|${entry.language}`;

			if (!map.has(key)) {
				map.set(key, []);
			}

			map.get(key).push(entry);
		}

		groups = [...map.values()].map((list) => ({entries: list, first: list[0], info: entryInfo(list[0], index, viewing)}))
			.sort((a, b) => a.info.name.localeCompare(b.info.name) || a.first.language.localeCompare(b.first.language));
	}

	const tileOf = (group) => artOf(group.entries, group.info, (src) => cardTile({
		art: {
			count: group.entries.length,
			finish: groupFinish(group.entries),
			info: group.info,
			languages: [group.first.language],
			src,
			viewing,
		},
		meta: [group.info.number ? `#${group.info.number}` : null, group.info.setName].filter(Boolean).join(' · '),
		names: group.info.shown,
		route: group.info.route,
	}));

	// Draws again the tiles of the cards in `changed` (a Set of
	// "catalog~card_id", or null for every tile) from the groups as last
	// read: a new image, never the whole grid.
	function drawImages(changed) {
		for (const [group, tile] of tiles) {
			if (!changed || changed.has(imageCardKey(group.first))) {
				const next = tileOf(group);

				tile.replaceWith(next);
				tiles.set(group, next);
			}
		}
	}

	function draw() {
		const copies = groups.reduce((sum, group) => sum + group.entries.length, 0);

		summary.textContent = copies
			? `${plural(copies, 'copy', 'copies')} not in any binder, in ${plural(groups.length, 'tile', 'tiles')}.`
			: 'Every card you own is in a binder.';

		const visible = groups.slice(0, shown);

		tiles = new Map(visible.map((group) => [group, tileOf(group)]));
		grid.replaceChildren(...tiles.values());
		offerCardList(groups.map((group) => group.info.route), 'Not in a binder');
		more.hidden = groups.length <= shown;
		more.textContent = `Show more (${formatCount(groups.length - shown)} left)`;

		fillRecords(visible.map((group) => ({cardId: group.first.card_id, catalog: group.first.catalog})), index, () => alive).catch(() => null).then((filled) => {
			if (filled && alive) {
				index = filled;
				build(groups.flatMap((group) => group.entries));
				draw();
			}
		});
	}

	async function load() {
		let doc;

		try {
			doc = await loadDocument();
			index = await cardIndex();
		}
		catch (err) {
			body.replaceChildren(failure(err, false));

			return;
		}

		if (!alive) {
			return;
		}

		const live = (doc.cards || []).filter(isLive);

		if (!live.length) {
			body.replaceChildren(h('div', {class: 'card empty-state'},
				h('p', {class: 'big'}, 'No cards on this phone yet.'),
				h('a', {class: 'button primary', 'data-link': 'scan', href: `${BASE}scan`}, 'Scan your first card')
			));

			return;
		}

		body.replaceChildren(summary, grid, more);
		build(unplaced(live, doc.binders));
		draw();
	}

	// The English names of Japanese and Korean prints, read after the
	// first draw.
	loadedSpeciesNames(() => alive && load());
	const stop = onChange(() => alive && load());
	// A twin found, or the twins on the phone read after the first draw:
	// the tiles of those cards, once a frame. A new photo or pin is a save,
	// which loads the screen again.
	const stopImages = onImagesChange((changed) => alive && drawImages(changed), {frame: true, records: false});

	root.append(
		link('binders', {class: 'back'}, backWords('Binders')),
		h('div', {class: 'view-head'}, h('h2', null, 'Not in a binder')),
		body
	);
	load();

	return () => {
		alive = false;
		stop();
		stopImages();
	};
}

// ------------------------------------------------------------- routes

// In app.js's route shape: keys name the pattern's groups, in order. The
// unplaced and new routes come before binders/<id>, so they are matched
// first.
export const binderRoutes = [
	{pattern: /^binders$/, render: bindersListView, tab: 'binders', title: 'Binders | Card Tracker'},
	{pattern: /^binders\/unplaced$/, render: unplacedView, tab: 'binders', title: 'Not in a binder | Card Tracker'},
	{pattern: /^binders\/new$/, render: newFromListView, tab: 'binders', title: 'New binder | Card Tracker'},
	{keys: ['kind', 'id'], pattern: /^binders\/new\/(checklist|collection|goal)\/([^/]+)$/, render: newFromListView, tab: 'binders', title: 'New binder | Card Tracker'},
	{keys: ['id'], pattern: /^binders\/([^/]+)$/, render: binderView, tab: 'binders', title: 'Binder | Card Tracker'},
	{keys: ['id', 'page'], pattern: /^binders\/([^/]+)\/(\d+)$/, render: binderView, tab: 'binders', title: 'Binder | Card Tracker'},
	{keys: ['userId'], pattern: /^family\/([^/]+)\/binders$/, render: familyBindersView, tab: 'binders', title: 'Family binders | Card Tracker'},
	{keys: ['userId', 'id'], pattern: /^family\/([^/]+)\/binders\/([^/]+)$/, render: familyBinderView, tab: 'binders', title: 'Family binder | Card Tracker'},
	{keys: ['userId', 'id', 'page'], pattern: /^family\/([^/]+)\/binders\/([^/]+)\/(\d+)$/, render: familyBinderView, tab: 'binders', title: 'Family binder | Card Tracker'},
];

// Views whose screen depends on who is signed in, for app.js's
// ACCOUNT_ROUTES: the family switcher, the family views, and the document
// that changes hands on sign-in.
export const binderAccountViews = [bindersListView, binderView, unplacedView, newFromListView, familyBindersView, familyBinderView];
