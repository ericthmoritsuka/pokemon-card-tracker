// My Cards: the owned collection, one tile per card and language. The same
// screen shows a family member's cards, read only (plans/ux-plan.md, "A
// family member's cards"); js/shell.js draws the view-only strip and the
// "Mine" switcher. The CSV export lives here and is offered from Profile.

import {
	cardImage,
	cardIndex,
	catalogFor,
	catalogLanguage,
	detailRecords,
	importApi,
	indexKey,
	isLanguage,
	pricesDue,
	readPriceRecord,
	savedCardRecords,
	pictureOf,
	saveToCardIndex,
	setDetailOnce,
	setDetails,
	setIdOfCard,
	setsNeedingDetails,
	viewingLanguage,
} from './catalog.js';
import {currentUser} from './auth.js';
import {listBinders, liveBinders, placements} from './binders.js';
import {copyState as heldAndFree} from './held-free.js';
import {listedOf, salePrice} from './shop.js';
import {shopOwnerKnown} from './shop-owner.js';
import {offerCardList} from './card-swipe.js';
import {mainName, namesFor, tileNames, withTwinName} from './catalog-views.js';
import {recordOf} from './card-info.js';
import {tileKey} from './bulk-edit.js';
import {bulkSelect} from './bulk-select.js';
import {CARDS_VIEW_KEY, cardRow, cardRowFacts, viewSwitch} from './card-view-mode.js';
import {cardInfoList, isLive, listCards, listPlaces, loadDocument, onChange, sourceNames, storedPlaces} from './collection.js';
import {openStoreSheet} from './copy-sheet.js';
import {BASE, errorText, fromHistory, h, rememberInHistory} from './dom.js';
import {whenMemberName} from './family.js';
import {activeFilters, applyFilters, conditionEntries, conditionsOf, FILTERS, filterBar, filterOn, MY_CARDS_CHOICE, searchTextOf, sortItems, storageOf, storedEntries} from './filter-bar.js';
import {flagBadge} from './flags.js';
import {formatCount, freeText, plural} from './format.js';
import {languageChip, languageLabel} from './languages.js';
import {finishLabel} from './monprice.js';
import {tilePrice} from './price-view.js';
import {extractPrices, finishFits, finishOf, formatBrl, formatBrlCompact, listStats, manualPrice, savedRates, tileValue} from './prices.js';
import {readChoice} from './settings.js';
import {memberDocument} from './sync.js';
import {pool} from './tcgdex.js';
import {cardArt, cardTile, groupFinish} from './tile.js';
// Its own line: tests/photos-harness.mjs checks the line above as it is.
import {FINISHES, entryFinish, noPrice} from './tile.js';
import {imageCardKey, onImagesChange, tileSrc, withMainPhoto} from './photos/index.js';
import {loadTwins, onTwinsChange, refreshTwins, twinName, twinSlides} from './twins.js';
import {openValueSheet, priceState} from './value-sheet.js';
import {readValueHistory, recordValue, snapshotOf} from './value-history.js';
import {customRecord, customRoute, isCustom} from './custom-card.js';
import {openCustomCardSheet} from './custom-card-view.js';
import {offerPhotoCleanup} from './photo-cleanup-view.js';
import {printingsReady} from './wishlist.js';

const routeTo = (...parts) => parts.map((part) => encodeURIComponent(part)).join('/');

// The localization a tile shows: the viewing language when the card's
// catalog has it, then the copy's own language, then the catalog's base
// language, then anything.
function display(record, preferred) {
	const localizations = (record && record.localizations) || {};

	for (const lang of preferred) {
		if (lang && localizations[lang]) {
			return localizations[lang];
		}
	}

	return Object.values(localizations)[0] || null;
}

// -------------------------------------------------------------- export

const csvField = (value) => {
	const text = value === null || value === undefined ? '' : String(value);

	return /[;"\r\n]|^\s|\s$/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

// The number goes out as ="001" so a spreadsheet keeps it as text: Excel
// turns 001 into 1 and 4/16 into a date (DESIGN.md section 9).
const asText = (value) => (value ? `="${value}"` : '');

const NAME_COLUMN = 6;

const reais = (value) => (typeof value === 'number' && Number.isFinite(value) ? value.toFixed(2).replace('.', ',') : '');

const importedFinish = (entry) => entry.finish_raw || (entry.import_key ? entry.import_key.split('|')[3] : null);

// notesOf(entry): the notes of the copy's card in its language
// (js/card-info.js); the person's own when left out.
export function collectionCsv(entries, index, notesOf = null) {
	const noteFor = notesOf || ((entry) => {
		const record = recordOf(cardInfoList(), entry);

		return record ? record.notes || '' : entry.notes;
	});

	const header = [
		'entry_id', 'card_id', 'catalog', 'set_id', 'set', 'number', 'name', 'language',
		'variant_id', 'finish', 'finish_matched', 'language_source', 'created_at', 'updated_at',
		'liga_low_nm', 'liga_avg', 'currency', 'price_source', 'price_date',
		// What a re-import needs to give back the same copies (DESIGN.md
		// section 9, 2026-10-03), after the columns older exports had.
		'condition', 'notes', 'name_local', 'set_name_local', 'finish_raw', 'fallback', 'import_key',
		'number_local', 'set_code',
		// Where the copy is stored (Eric, 2026-10-09).
		'storage',
		// Favorite, the HOTARU sale price and for-sale mark, and a hand-made
		// card's Pokémon, so a re-import gives those back too (a review,
		// 2026-12-05). Last, so older files still import as they did.
		'is_favorite', 'sale_price', 'for_sale', 'dex_number',
		// The catalog card a hand-made card is a print of (2026-12-17).
		'print_of',
	];
	const lines = [header.map(csvField).join(';')];

	for (const entry of entries) {
		// A hand-made card has no catalog record: its own fields stand in.
		const record = index.get(`${entry.catalog}|${entry.card_id}`) || customRecord(entry) || {};
		const shown = display(record, [entry.language, catalogLanguage(entry.catalog)]) || {};
		// The names the app shows: a copy the catalog has no names for in
		// its language (a Korean copy on a Japanese record) carries the
		// names the source gave it (DESIGN.md section 5).
		const source = sourceNames(entry, record) || {};
		const finish = importedFinish(entry);
		const manual = manualPrice(entry) || {};

		lines.push([
			entry.id,
			entry.card_id,
			entry.catalog,
			record.set_id,
			source.setName || shown.set_name,
			asText(record.collector_number),
			// Names are always quoted: plenty of card names hold commas.
			`"${String(source.name || shown.name || '').replace(/"/g, '""')}"`,
			// A copy with no language recorded leaves the cell empty (it
			// read "NULL" before v74); a re-import reads it back as none.
			entry.language ? languageChip(entry.language) : '',
			entry.variant_id,
			finish ? finishLabel(finish) : '',
			entry.variant_id ? 'Yes' : 'No',
			entry.language_source,
			entry.created_at,
			entry.updated_at,
			// Liga prices in reais with a decimal comma, as the semicolons
			// already suit a Brazilian spreadsheet: 45,90.
			reais(manual.low_nm),
			reais(manual.avg),
			// The currency of the two prices above: Liga prices are reais.
			typeof manual.low_nm === 'number' || typeof manual.avg === 'number' ? manual.currency || 'BRL' : '',
			manual.source,
			manual.date,
			entry.condition,
			noteFor(entry),
			entry.name_local,
			entry.set_name_local,
			entry.finish_raw,
			entry.fallback ? 'Yes' : '',
			entry.import_key,
			asText(entry.number_local),
			entry.set_code,
			entry.storage,
			entry.is_favorite ? 'Yes' : '',
			reais(entry.sale_price),
			entry.for_sale === true ? 'Yes' : entry.for_sale === false ? 'No' : '',
			Number.isInteger(entry.dex_number) ? String(entry.dex_number) : '',
			entry.print_of,
		].map((value, i) => (i === NAME_COLUMN ? value : csvField(value))).join(';'));
	}

	// UTF-8 with a BOM, or Excel mangles every é.
	return `﻿${lines.join('\r\n')}\r\n`;
}

function download(name, text) {
	const url = URL.createObjectURL(new Blob([text], {type: 'text/csv;charset=utf-8'}));
	const link = h('a', {download: name, href: url, hidden: true});

	document.body.append(link);
	link.click();
	link.remove();
	setTimeout(() => URL.revokeObjectURL(url), 10000);
}

// The phone's share sheet, where Google Drive is one of the targets. Shown
// only where the browser can share files (Chrome on Android can).
const csvFile = (name, text) => new File([text], name, {type: 'text/csv'});

const canShareFiles = () => {
	try {
		return Boolean(navigator.canShare && navigator.canShare({files: [csvFile('check.csv', '')]}));
	}
	catch {
		return false;
	}
};

const csvName = () => `card-tracker-${new Date().toISOString().slice(0, 10)}.csv`;

// The whole collection as CSV, oldest first: a download, or the phone's
// share sheet when share is true and the browser can share files. Profile
// offers both. Resolves to the number of copies written.
export async function exportCollection({share = false} = {}) {
	const [entries, index] = await Promise.all([listCards(), cardIndex()]);
	const text = collectionCsv([...entries].sort((a, b) => String(a.created_at).localeCompare(String(b.created_at))), index);

	if (share && canShareFiles()) {
		try {
			await navigator.share({files: [csvFile(csvName(), text)], title: 'Card Tracker export'});

			return entries.length;
		}
		catch (error) {
			// Closing the share sheet is not an error; anything else falls
			// back to a plain download so the export still happens.
			if (error && error.name === 'AbortError') {
				return 0;
			}
		}
	}

	download(csvName(), text);

	return entries.length;
}

export {canShareFiles};

// ------------------------------------------------------------ the view

// The choice of sort and filters, per screen (js/filter-bar.js). The old
// sort and language keys seed it once, so nobody loses their sort.
const CHOICE_KEY = MY_CARDS_CHOICE;
const SORT_KEY = 'cardTracker.cardsSort';
const FILTER_KEY = 'cardTracker.cardsLanguage';
const OLD_SORTS = ['newest', 'oldest', 'name', 'set'];
const PAGE = 120;

const legacyChoice = () => {
	let language = '';

	try {
		const saved = localStorage.getItem(FILTER_KEY);

		language = saved && saved !== 'all' ? saved : '';
	}
	catch {
		// No language filter then.
	}

	return {filters: {language}, sort: readChoice(SORT_KEY, OLD_SORTS, 'newest')};
};

// The search text this history entry remembered, for Back from a card page.
const queryFromHistory = () => (history.state && typeof history.state.query === 'string' ? history.state.query : '');

// How long My Cards gathers twins found in the background before drawing
// them, so a refresh over hundreds of Japanese cards redraws a few times,
// not once a card.
const TWIN_REDRAW_MS = 1000;

// How long the background pass gathers card details and prices before
// showing them, for the same reason.
const FILL_REDRAW_MS = 1500;

// Requests the background pass keeps in flight: a few, so a first visit
// with 1,500 cards does not crowd TCGdex or the phone's connection.
const FILL_CONCURRENCY = 2;

// What a group's international twin changes on its tile: the image and the
// English name (js/twins.js). Empty until the twins are loaded.
const twinShown = (twins, name) => (twins.length || name ? `${twins.map((twin) => twin.src).join(' ')}|${name || ''}` : '');

// Card records the index lacks: cards synced from another device or held by
// a family member, which this phone never imported. TCGdex card IDs are
// "<set id>-<number>", so each set is read once, cache first, and a card
// whose set that does not find is read on its own.
const SINGLE_CARD_LIMIT = 200;

function recordFrom(catalog, lang, set, card) {
	return {
		catalog,
		collector_number: card.localId,
		id: card.id,
		localizations: {[lang]: {image: card.image || null, lang, name: card.name, set_name: set.name || null}},
		official: (set.cardCount && set.cardCount.official) || null,
		release_date: set.releaseDate || null,
		set_id: set.id,
	};
}

async function fillMissingRecords(entries, index, isAlive) {
	const missing = new Map();

	for (const entry of entries) {
		const key = indexKey(entry.catalog, entry.card_id);

		// A hand-made card has no record to read (js/custom-card.js).
		if (entry.card_id && !index.has(key) && !isCustom(entry)) {
			missing.set(key, {catalog: entry.catalog, cardId: entry.card_id, lang: catalogLanguage(entry.catalog)});
		}
	}

	if (!missing.size) {
		return null;
	}

	const sets = new Map();

	for (const item of missing.values()) {
		const cut = item.cardId.lastIndexOf('-');
		const key = `${item.catalog}|${cut > 0 ? item.cardId.slice(0, cut) : ''}`;

		if (!sets.has(key)) {
			sets.set(key, {catalog: item.catalog, lang: item.lang, setId: cut > 0 ? item.cardId.slice(0, cut) : null});
		}
	}

	const records = [];

	await pool([...sets.values()].filter((set) => set.setId), 4, async ({catalog, lang, setId}) => {
		if (!isAlive()) {
			return;
		}

		const take = (set) => {
			for (const card of (set && set.cards) || []) {
				const key = indexKey(catalog, card.id);

				if (missing.has(key)) {
					records.push(recordFrom(catalog, lang, set, card));
					missing.delete(key);
				}
			}
		};
		const stillMissing = () => [...missing.values()].some((item) => item.catalog === catalog && item.cardId.slice(0, item.cardId.lastIndexOf('-')) === setId);

		try {
			take(await importApi.setDetail(lang, setId));

			// The saved list lacks some of the cards owned from it (a new
			// set saved before TCGdex listed them all): read it again.
			if (stillMissing() && isAlive()) {
				take(await importApi.setDetailAgain(lang, setId));
			}
		}
		catch {
			// Read each card on its own below.
		}
	});

	await pool([...missing.values()].slice(0, SINGLE_CARD_LIMIT), 4, async ({catalog, cardId, lang}) => {
		if (!isAlive()) {
			return;
		}

		try {
			const card = await importApi.cardDetail(lang, cardId);

			if (card && card.set) {
				records.push(recordFrom(catalog, lang, card.set, card));
			}
		}
		catch {
			// The tile keeps its card-back with the card ID.
		}
	});

	return records.length ? saveToCardIndex(records) : null;
}

export function myCardsView(root, params, preset = null) {
	return cardsScreen(root, {
		load: listCards,
		loadBinders: listBinders,
		preset,
		// Bulk select: your own cards only, never a family member's.
		selectable: true,
		statsRoute: 'stats',
		tradeRoute: 'trade',
		valueHistory: true,
		viewKey: CARDS_VIEW_KEY,
		watch: (reload) => onChange(reload),
	});
}

// cards/unplaced: My Cards with Not in a binder on and every other filter
// off, for this visit only, from the binders' "N owned cards not in any
// binder". The route carries it, so a long press or a new tab opens it too,
// and the saved choice is never written with it (v86 review: the link wrote
// it over the person's own filters). A filter changed here stays with the
// history entry, for Back from a card page.
export function unplacedCardsView(root, params) {
	const kept = history.state && history.state.visitFilters;

	return myCardsView(root, params, kept && typeof kept === 'object' ? kept : {unplaced: true});
}

// A family member's My Cards, read only. Their document is read from the
// server each time; scanning and importing still save to you.
export function familyCardsView(root, {userId}) {
	let name = 'Family member';
	let binders = [];
	let records = [];

	whenMemberName(userId, (memberLabel) => {
		name = memberLabel;
		document.title = `${name}'s cards | Card Tracker`;

		const heading = root.querySelector('.view-head h2');

		if (heading) {
			heading.textContent = `${name}'s cards`;
		}
	});

	return cardsScreen(root, {
		emptyText: () => `${name} hasn't added cards yet.`,
		label: 'these cards',
		load: async () => {
			if (!currentUser()) {
				throw new Error('Sign in to see your family\'s cards.');
			}

			if (!navigator.onLine) {
				throw new Error('A family member\'s cards show when you are online.');
			}

			const doc = await memberDocument(userId);

			binders = (doc && doc.binders) || [];
			records = (doc && doc.card_info) || [];

			return ((doc && doc.cards) || []).filter(isLive);
		},
		loadBinders: () => binders,
		loadRecords: () => records,
		// Their cards, as Spares says "Search their spares" (QA 2,
		// 2026-11-20: it said "Search my cards").
		placeholder: 'Search their cards',
		readOnly: true,
		statsRoute: `family/${encodeURIComponent(userId)}/stats`,
		storageKey: `${CHOICE_KEY}.family`,
		title: `Family member's cards`,
		tradeRoute: `family/${encodeURIComponent(userId)}/trade`,
		ideasRoute: `family/${encodeURIComponent(userId)}/ideas`,
		wishlistRoute: `wishlist/${encodeURIComponent(userId)}`,
	});
}

// Also the Trade view's screen (js/trade-view.js): metaFor adds a line to a
// tile's meta, emptyNode draws instead of "No cards yet", toolbar adds
// buttons beside Value, and offered limits the filters. wishlistRoute adds a
// Wishlist link beside Spares (a member's wishlist, one tap from their
// cards). viewKey offers the View switch (js/card-view-mode.js), its choice
// kept under that key; without it the cards are always the Grid.
// valueHistory keeps the collection's value once a day and shows it in the
// Value sheet (js/value-history.js): the person's own My Cards only, never
// the Trade spares or a family member's cards. selectable offers bulk
// select (js/bulk-select.js), on your own My Cards. statsRoute adds a Stats
// link beside Value (js/stats-view.js), on My Cards and a member's.
// The For sale pill names the shop price, so a tile with no market price
// still says what it sells for (design review F9).
function saleBadge(group) {
	const price = group.entries.map(salePrice).find((one) => one !== null);

	return price === undefined || price === null ? 'For sale' : `${formatBrl(price)} on sale`;
}

export function cardsScreen(root, {
	emptyNode = null,
	emptyText = null,
	// Trade ideas with a member (js/wishlist-view.js tradeIdeasView), beside
	// their Wishlist.
	// Check spares (js/spare-check-view.js), on your own Spares.
	checkRoute = null,
	// Spares, whose tiles count spares: the free count shows only when it
	// is fewer, as a spare taken off sale is not free.
	freeWhenFewer = false,
	ideasRoute = null,
	label = 'your collection',
	load: loadEntries,
	loadBinders = () => [],
	// The card records whose photos the tiles show (js/card-info.js): a
	// family member's; null for the person's own.
	loadRecords = () => null,
	metaFor = null,
	offered = undefined,
	placeholder = undefined,
	// Filters for this visit only (js/filter-bar.js), unplacedCardsView's.
	preset = null,
	readOnly = false,
	selectable = false,
	statsRoute = null,
	storageKey = CHOICE_KEY,
	title = 'My Cards',
	toolbar = [],
	tradeRoute = null,
	valueHistory = false,
	viewKey = null,
	watch = null,
	wishlistRoute = null,
}) {
	let alive = true;
	// Back from a card page shows as many tiles as before, so the scroll
	// position it returns to is still there.
	let shown = Math.max(PAGE, fromHistory('shown', PAGE));
	let groups = [];
	// The tiles drawn, by group key, so a twin or a price can redraw just
	// its own.
	const tiles = new Map();
	let entries = [];
	let index = new Map();
	// Full TCGdex records saved on the phone, for the tiles' US estimates.
	let saved = new Map();
	// Whether saved holds every copy's record: null before the rest are
	// asked for (load reads the first screen's first), their read while it
	// runs, true once they are in.
	let savedAll = null;
	// A name arrived while load read the first screen's records.
	let namesMoved = false;
	// Copies placed in a binder, by entry ID.
	let placed = new Map();
	// The ids of the shop owner's copies on HOTARU now (priced and listed,
	// js/shop.js), each tile with one showing For sale.
	let onSale = new Set();
	// The ids of your copies free to trade or sell (js/held-free.js copyState),
	// for the tiles' "×3 | 1", or null on a family member's cards.
	let freeIds = null;
	let rates = savedRates();

	const viewing = viewingLanguage();
	// The count, and on the same line, while a search or filter narrows the
	// list, Clear all and the storage button as text buttons (design review
	// 2, 2026-11-20: they took two lines of their own above the cards).
	const summary = h('span', {class: 'cards-count', id: 'cards-summary'});
	// Large, Grid, Mini, or List: a new view draws the same cards again,
	// as many as were shown.
	const views = viewKey ? viewSwitch({id: 'cards', key: viewKey, onChange: () => ready && draw()}) : null;
	const shownView = () => (views ? views.view : 'grid');
	const grid = h('div', {class: 'card-grid', 'data-view': shownView()});
	const more = h('button', {hidden: true, onclick: () => showMore(), type: 'button'}, 'Show more');
	const body = h('div');
	// The copies shown when a search or filter narrows the list, which the
	// Stored in button sets a place for at once.
	let narrowedCopies = [];
	const storeButton = readOnly ? null : h('button', {'aria-haspopup': 'dialog', class: 'link-button cards-store', hidden: true, id: 'cards-store', onclick: () => openStoreSheet({entries: narrowedCopies}), type: 'button'});
	const clearButton = h('button', {class: 'link-button cards-clear', hidden: true, id: 'cards-clear-all', onclick: () => bar.clearAll(), type: 'button'}, 'Clear all');
	const summaryLine = h('p', {class: 'muted cards-summary-line', id: 'cards-summary-line'}, summary, clearButton, storeButton);
	// The saved storage places, by name, for the Stored in filter.
	let placeNames = [];
	// The tiles the search and filters show, every page of them, as last
	// drawn: what bulk select's Select all shown ticks.
	let lastVisible = [];
	const bulk = selectable && !readOnly
		? bulkSelect({
			conditionFilter: () => bar.state.filters.condition,
			fullRecord: (group) => saved.get(group.recordKey) || null,
			grid,
			recordsReady: () => whenAllSaved(),
			groups: () => groups,
			storageFilter: () => bar.state.filters.storage,
			tiles: () => tiles,
			visible: () => lastVisible,
		})
		: null;
	// Your own My Cards (design review 2, 2026-11-20: the controls took 39%
	// of a 360 x 740 screen) has the count line in its bar, under the tools;
	// the Trade view's and a family member's are under the bar.
	const summaryRow = bulk ? null : summaryLine;
	// A tile as drawn, dressed as a checkbox while bulk select is on.
	const shownTile = (group) => (bulk ? bulk.mark(tile(group), group.key) : tile(group));

	function setPlaces(names) {
		if (names.join('\n') !== placeNames.join('\n')) {
			placeNames = names;
			bar.setPlaces(names);
		}
	}

	// The whole collection's value is on demand only, never a headline
	// total (DESIGN.md section 10): a small button opens the Value sheet.
	const valueButton = h('button', {'aria-haspopup': 'dialog', class: 'small fb-value', id: 'cards-value', onclick: () => openValue(), type: 'button'}, 'Value');
	// Stats for the whole collection (Eric, 2026-11-19, from a survey of
	// other trackers), a screen of its own (js/stats-view.js), as a link
	// beside Value: both are about the whole collection.
	const statsLink = statsRoute ? h('a', {class: 'button small fb-stats', 'data-link': statsRoute, href: BASE + statsRoute, id: 'cards-stats-link'}, 'Stats') : null;
	// A card the catalog does not have is added by hand (js/custom-card-view.js).
	const handButton = readOnly ? null : h('button', {class: 'small fb-hand', id: 'cards-add-hand', onclick: () => openCustomCardSheet(), type: 'button'}, 'Add by hand');
	const tradeLink = tradeRoute ? h('a', {class: 'button small view-head-link', 'data-link': tradeRoute, href: BASE + tradeRoute, id: 'cards-trade'}, 'Spares') : null;
	// The trades and sales log (js/moves-view.js), beside Spares on your own
	// My Cards.
	const movesLink = tradeRoute && !readOnly ? h('a', {class: 'button small view-head-link', 'data-link': 'trades', href: `${BASE}trades`, id: 'cards-moves'}, 'Trades') : null;
	// Your own My Cards (design review 2, 2026-11-20: the controls took 39%
	// of a 360 x 740 screen, the first card 300 px down): the search with
	// Filters and Select; Sort and View; then Value, Stats, Spares, Trades,
	// and Add by hand on one line that scrolls sideways rather than wrap,
	// with the count under it. The heading keeps only the title, for a
	// screen reader on a phone.
	// Design review F13 (2026-11-27): at 360 px three rows of controls put
	// the first tile 255 px down. Now the search is alone on the first line,
	// and Filters, Value, Stats, Sort, View, Spares, Trades, Select, and Add
	// by hand share one strip that scrolls sideways, fading at its edge.
	// Value and Stats were links on the count line (v128); density review
	// 2026-11-30: they are buttons again, right after Filters so a phone
	// shows them without scrolling, and the count line is only the count.
	const tools = bulk ? h('div', {class: 'cards-tools', id: 'cards-tools'}, tradeLink, movesLink, ...toolbar, handButton) : null;

	// Elsewhere (the Trade view, a family member's cards) Value and Stats
	// stay together in the bar's sort line.
	const valueTools = tools || !statsLink ? valueButton : h('span', {class: 'fb-value-pair', id: 'cards-value-stats'}, valueButton, statsLink);

	const bar = filterBar({
		beside: bulk ? [bulk.button] : null,
		below: tools ? [tools, summaryLine] : [],
		clearChip: false,
		extra: (tools ? [views ? views.element : null] : [views ? views.element : null, valueTools, ...toolbar, handButton]).filter(Boolean),
		// Every filter, Pictures included: these items carry photo and
		// catalogPicture (makeGroup).
		filters: offered || FILTERS,
		id: 'cards',
		legacy: storageKey === CHOICE_KEY ? legacyChoice : null,
		placeholder,
		onChange: (state, reason) => {
			shown = PAGE;
			rememberInHistory({...(reason === 'query' ? {query: state.query, shown} : {shown}), ...(preset ? {visitFilters: {...state.filters}} : {})});
			draw();
		},
		preset,
		query: queryFromHistory(),
		storageKey,
	});

	// Filters and Select (beside the search), and Sort and View, lead the
	// tools strip (F13 above).
	if (tools) {
		const top = bar.element.querySelector(':scope > .fb-top');
		const row = bar.element.querySelector(':scope > .fb-row');

		const [filters, select] = top ? [...top.children].slice(1) : [];

		// Filters, Value, Stats, Sort, View lead; Select, a bulk edit and
		// not a view of the list, sits before Add by hand.
		tools.prepend(...(filters ? [filters] : []), valueButton, ...(statsLink ? [statsLink] : []), ...(row ? [...row.children] : []));

		if (select) {
			tools.insertBefore(select, handButton);
		}
	}

	// The account the collection belongs to, so a phone that signs into
	// another account keeps each one's values apart.
	const person = () => {
		const user = currentUser();

		return (user && user.id) || 'local';
	};

	// Today's value of the whole collection (js/value-history.js), with the
	// records and the dollar rate on the phone now. Called only with fresh
	// prices: when the background pass has read every record due, or when
	// the sheet opens with no pass running. Resolves to the snapshots kept,
	// or null when nothing was. Never while load is still reading the saved
	// records (savedAll): a value from part of them would replace today's,
	// and offline nothing would put it right.
	function noteValue() {
		const now = savedRates();

		if (!valueHistory || readOnly || !now || !entries.length || savedAll !== true) {
			return Promise.resolve(null);
		}

		// Only for the person whose collection it is. Another tab's switch
		// of account puts the other person's copies here while this tab's
		// currentUser() stays as it was (js/auth.js does not follow it), and
		// signed out, the copies of the account last signed in stay.
		return loadDocument().then((doc) => {
			if (!alive || savedAll !== true || !doc || (doc.user_id || 'local') !== person()) {
				return null;
			}

			return recordValue(person(), snapshotOf(listStats(entries, new Map([...index, ...saved]), {rates: now})));
		});
	}

	// A tap on Value waiting for the records (openValue): the button says so,
	// and another tap meanwhile opens no second sheet.
	let valueWaiting = false;

	function openValue() {
		// Every price counts, so every record must be in, read by this
		// screen's load (whenAllSaved), however far it has got.
		if (savedAll !== true) {
			if (!valueWaiting) {
				valueWaiting = true;
				valueButton.setAttribute('aria-busy', 'true');
				valueButton.textContent = 'Reading prices…';
				whenAllSaved().then((all) => {
					valueWaiting = false;
					valueButton.removeAttribute('aria-busy');
					valueButton.textContent = 'Value';

					if (all) {
						openValue();
					}
				});
			}

			return;
		}

		ensurePrices(groups);

		const noted = background ? Promise.resolve(null) : noteValue();

		openValueSheet({
			cardsById: new Map([...index, ...saved]),
			entries,
			filling: Boolean(background),
			history: valueHistory && !readOnly ? noted.then(() => readValueHistory(person())) : null,
			label,
			onShowUnpriced: () => bar.setFilter('price', 'unpriced'),
			rates,
			saved,
		});
	}

	function redrawNames() {
		if (alive && groups.length && !ready) {
			namesMoved = true;
		}
		else if (alive && groups.length) {
			build();
			draw();
		}
	}

	// The copies by tile, "<catalog>|<card id>|<language>", in their order.
	function entriesByTile() {
		const map = new Map();

		for (const entry of entries) {
			const key = tileKey(entry);

			if (!map.has(key)) {
				map.set(key, []);
			}

			map.get(key).push(entry);
		}

		return map;
	}

	function build() {
		rates = savedRates();
		groups = [...entriesByTile()].map(([key, list]) => makeGroup({entries: list, key}));
		bar.setItems(groups);
	}

	// After a save: only the tiles whose copies changed (`keys`) are made
	// again; every other keeps its group, with its names, price, and search
	// text already worked out (E-28). False when the whole screen must be
	// built again instead: the exchange rates moved since the last build.
	function rebuild(keys) {
		if (JSON.stringify(savedRates()) !== JSON.stringify(rates)) {
			return false;
		}

		const kept = new Map(groups.map((group) => [group.key, group]));

		groups = [...entriesByTile()].map(([key, list]) => {
			const group = kept.get(key);

			if (group && !keys.has(key)) {
				// The same copies at the same versions; the objects may be
				// new after a sync merge.
				group.entries = list;

				return group;
			}

			return makeGroup({entries: list, key});
		});
		bar.setItems(groups);

		return true;
	}

	// The cards with a live front photo ("<catalog>|<card id>", any language),
	// for the Pictures filter: the person's records, or the member's on a
	// family member's cards. Made again whenever the list of records is a
	// new one, so a photo taken since the tiles were made counts.
	let photoKeysFor = null;
	let photoKeys = new Set();

	function photographed() {
		const records = loadRecords() || cardInfoList();

		if (records !== photoKeysFor) {
			photoKeysFor = records;
			photoKeys = new Set((records || [])
				.filter((record) => record && !record.deleted_at && (record.photos || []).some((photo) => photo && !photo.deleted_at && photo.side !== 'back'))
				.map((record) => `${record.catalog || 'international'}|${record.card_id}`));
		}

		return photoKeys;
	}

	function makeGroup(group) {
		const first = group.entries[0];
		// A hand-made card's own fields stand in for a catalog record,
		// and as its "saved" record, so the Value sheet counts it as
		// having no market price rather than waiting for one.
		const custom = customRecord(first);
		const record = index.get(`${first.catalog}|${first.card_id}`) || custom;

		if (custom) {
			saved.set(`${first.catalog}|${first.card_id}`, custom);
		}

		const base = catalogLanguage(first.catalog);
		const viewingFits = catalogFor(viewing) === first.catalog;
		const preferred = [viewingFits ? viewing : null, first.language, base];
		const local = display(record, preferred);
		// A copy the catalog has no names for in its language shows the
		// names the source gave it (DESIGN.md section 5).
		const source = group.entries.map((entry) => sourceNames(entry, record)).find(Boolean) || null;
		const times = group.entries.map((entry) => String(entry.created_at)).sort();
		// Asian prints: an English name first, the original under it.
		const nameLang = source ? first.language : (local && local.lang) || base;
		const setId = (record && record.set_id) || setIdOfCard(first.card_id);

		return withTwin({
			...group,
			artist: (record && record.illustrator) || null,
			catalog: first.catalog,
			cardId: first.card_id,
			category: (record && record.category) || null,
			dexIds: (record && record.dex_ids) || [],
			language: first.language,
			local,
			nameLang,
			picture: pictureOf(record, preferred),
			newest: times[times.length - 1],
			number: (record && record.collector_number) || null,
			official: (record && record.official) || null,
			oldest: times[0],
			plainNames: namesFor({
				category: (record && record.category) || null,
				dexId: (record && record.dex_ids) || null,
				lang: nameLang,
				name: (source && source.name) || (local && local.name) || first.card_id,
			}, redrawNames),
			priceDone: false,
			rarity: (record && record.rarity) || null,
			record,
			recordKey: `${first.catalog}|${first.card_id}`,
			releaseDate: (record && record.release_date) || '',
			setKey: setId ? `${first.catalog}|${setId}` : null,
			setName: (source && source.setName) || (local && local.set_name) || null,
			sourceName: source && source.name,
			favorite: group.entries.some((entry) => entry.is_favorite === true),
			// For the Pictures filter: whether the catalog has a picture of the
			// card (in any language), and whether a front photo of it is kept.
			catalogPicture: Boolean(record && Object.values(record.localizations || {}).some((one) => one && one.image)),
			get photo() {
				return photographed().has(`${first.catalog}|${first.card_id}`);
			},
			// Whether the international twin's picture stands in on the tile
			// (js/twins.js), so the card needs no photo to be pictured.
			get twinPicture() {
				return twinSlides({card_id: first.card_id, catalog: first.catalog}, {size: 'low'}).length > 0;
			},
			twinItem: {card_id: first.card_id, catalog: first.catalog},
			types: (record && record.types) || [],
			unplaced: group.entries.some((entry) => !placed.has(entry.id)),
			...storageOf(group.entries),
			...conditionsOf(group.entries),
		});
	}

	// Every text a tile can be found by: its names in each language the
	// phone has (shown or not), the reading, the set, the number, the ID.
	function searchOf(group) {
		const {names, record} = group;
		const texts = [names.english, names.original, names.reading, group.sourceName, group.setName, group.number, group.cardId];

		for (const localization of Object.values((record && record.localizations) || {})) {
			texts.push(localization.name, localization.set_name);
		}

		return searchTextOf(texts);
	}

	// A group's names and images with its international twin (js/twins.js):
	// the twin's image for the tile, and for a Japanese Trainer or Energy
	// with no English name, the twin's.
	function withTwin(group) {
		const names = withTwinName(group.plainNames, group.twinItem);
		const twins = twinSlides(group.twinItem, {size: 'low'});

		Object.assign(group, {name: mainName(names), names, twinShown: twinShown(twins, twinName(group.twinItem)), twins});

		// Folded on the first search, not before the first paint: folding
		// every name of 1,600 copies costs more than drawing the tiles.
		let search = null;

		Object.defineProperty(group, 'search', {configurable: true, enumerable: true, get: () => (search = search ?? searchOf(group))});

		return group;
	}

	// The tile's price, its value for the price sort, and whether every copy
	// has one, for the price filter and the Value sheet's coverage. Read
	// only when asked, as the full records are slow to read for 1,600 copies.
	function priceOf(group) {
		const card = saved.get(group.recordKey) || null;
		const value = tileValue(group.entries, card, {rates});
		const states = group.entries.map((entry) => priceState(entry, card, rates));

		group.price = value ? value.brl : null;
		group.priced = states.every((state) => state === 'priced');
		group.noPrice = !value && states.some((state) => state === 'asian' || state === 'none');
		group.priceDone = true;
	}

	function ensurePrices(list) {
		for (const group of list) {
			if (!group.priceDone) {
				priceOf(group);
			}
		}
	}

	// Whether a group's twin would draw differently now.
	const twinMoved = (group) => twinShown(twinSlides(group.twinItem, {size: 'low'}), twinName(group.twinItem)) !== group.twinShown;

	// Redraws only the tiles whose twin changed, or the whole grid when the
	// cards are sorted by name, since a new name can move a tile.
	function applyTwins() {
		const moved = groups.filter(twinMoved);

		if (!moved.length) {
			return;
		}

		moved.forEach(withTwin);

		// A twin's picture takes a card out of Needs a photo (twinPicture):
		// with the Pictures filter on, the list is filtered again, and an
		// open Filters sheet counts again (2026-11-19). Only here, where a
		// twin did change.
		if (bar.state.sort === 'name' || bar.state.query || bar.state.filters.picture) {
			draw();
		}
		else {
			for (const group of moved) {
				replaceTile(group);
			}
		}

		bar.refresh();
	}

	function replaceTile(group) {
		const old = tiles.get(group.key);

		if (old && old.isConnected) {
			const next = shownTile(group);

			tiles.set(group.key, next);
			old.replaceWith(next);
		}
	}

	// A twin found or answered ("<catalog>|<card id>"): drawn a moment
	// later, with any others found meanwhile, when it changes a tile here.
	let twinTimer = null;

	function twinsChanged(key) {
		if (!alive || !groups.length || twinTimer) {
			return;
		}

		if (!groups.some((group) => group.recordKey === key && twinMoved(group))) {
			return;
		}

		twinTimer = setTimeout(() => {
			twinTimer = null;

			if (alive) {
				applyTwins();
			}
		}, TWIN_REDRAW_MS);
	}

	// After the first paint: the twins saved on this phone, drawn when any
	// tile shows one, then the due Japanese cards checked in the background.
	// Neither holds up the tiles, and offline the saved ones still show. The
	// timer inside the frame callback runs once that frame is painted, so a
	// quick read of the twins cannot hold up the first one.
	const afterPaint = (work) => requestAnimationFrame(() => setTimeout(() => alive && work(), 0));

	function startTwins() {
		afterPaint(loadTwinsNow);
	}

	function loadTwinsNow() {
		loadTwins()
			.then(() => {
				if (!alive) {
					return;
				}

				applyTwins();

				return refreshTwins(entries);
			})
			.catch(() => {
				// No twins this visit; the tiles are unchanged.
			});
	}

	const routeOf = (group) => {
		if (group.catalog === 'custom') {
			return customRoute(group.cardId, group.language);
		}

		const lang = group.local && isLanguage(group.local.lang) ? group.local.lang : catalogLanguage(group.catalog);

		return routeTo('cards', lang, group.cardId);
	};

	function priceNode(group) {
		const price = tilePrice(group.entries, saved.get(group.recordKey) || group.record, {rates});

		if (price) {
			return price;
		}

		if (!group.priceDone) {
			priceOf(group);
		}

		return group.noPrice ? noPrice() : null;
	}

	// The number as printed, "025 / 120", or "025" when the set's count is
	// not known.
	const printedNumber = (record) => {
		const number = record && record.collector_number;

		if (!number) {
			return null;
		}

		return record.official ? `${number} / ${record.official}` : number;
	};

	const isFavorite = (group) => group.entries.some((entry) => entry.is_favorite === true);

	// What the copies are, in words, for a List row: each finish once
	// ("Normal, Reverse holo"), by the saved record's printings when the
	// phone has it, else the finish the copy was saved or imported with.
	// Null when no copy's finish is known.
	// The card's printings when the phone has its full record, so a tile
	// names a copy by the printing it holds now rather than by the word
	// its import key keeps: a 1st Edition import set to the listed Holo
	// loses its "1st" corner (review, 2026-11-19; Eric, 2026-11-18: "they
	// appear as ... 1st edition, but they are normal, or reverse holo, or
	// holo"). Null when it has not, and the words decide as before.
	function variantsOf(group) {
		const record = saved.get(group.recordKey) || group.record;

		return record && Array.isArray(record.variants_detailed) ? record.variants_detailed : null;
	}

	function finishText(group) {
		let finishes = [];

		try {
			finishes = extractPrices(saved.get(group.recordKey) || group.record);
		}
		catch {
			// Only the copies' own finishes then.
		}

		const labels = new Set();

		for (const entry of group.entries) {
			// A card's only printing is taken for any copy (finishOf), but a
			// copy whose word says otherwise, such as a Holo on a card listed
			// only as 1st Edition, is named by its word, as its price is.
			const matched = finishOf(entry, finishes);
			const found = matched && finishFits(entry, matched) ? matched : null;
			const code = entryFinish(entry);
			const label = found ? found.label : entry.finish_raw ? finishLabel(entry.finish_raw) : code ? FINISHES[code].label : null;

			if (label) {
				labels.add(label);
			}
		}

		return [...labels].join(', ') || null;
	}

	// The value a List row says to a screen reader: the tile's price in
	// words, "No price" when the card has none, and nothing while it is
	// still unknown.
	function valueText(group) {
		const value = tileValue(group.entries, saved.get(group.recordKey) || group.record, {rates});

		if (!value) {
			return group.priceDone && group.noPrice ? 'no price' : null;
		}

		const text = formatBrlCompact(value.brl);

		return value.kind === 'liga' ? `${text}, Liga Pokémon` : `about ${text}, US market estimate`;
	}

	// The accessible name of a Mini tile, whose caption is gone, and of a
	// List row, read as one: "Pikachu, 25 of 120, Test Beta, Portuguese,
	// 2 copies" (plans/design-review.md section 5), with the finish and
	// value on a row.
	function cardLabel(group, {finish = null, value = null} = {}) {
		const {record} = group;
		const number = record && record.collector_number;
		const official = record && record.official;

		return [
			group.name,
			number ? (official ? `${number} of ${official}` : `number ${number}`) : null,
			group.setName,
			languageLabel(group.language),
			finish,
			group.entries.length > 1 && freeOf(group) !== null ? freeText(group.entries.length, freeOf(group)) : plural(group.entries.length, 'copy', 'copies'),
			isFavorite(group) ? 'favorite' : null,
			value,
		].filter(Boolean).join(', ');
	}

	// A List row's language fact: the flag and chip, or for a copy with no
	// language saved the words its accessible name says (js/languages.js
	// languageLabel), never "NULL".
	const rowLanguage = (code) => (code
		? h('span', {class: 'row-lang'}, flagBadge([code], {prefix: ''}), languageChip(code))
		: languageLabel(code));

	// A List row's facts: language, finish, and copies. ×N follows the
	// badge rule, never ×1.
	function rowFacts(group, finish) {
		const count = group.entries.length;
		const free = freeOf(group);

		return [
			rowLanguage(group.language),
			finish,
			count > 1 ? h('span', {class: 'row-qty'}, free ? `×${count}, ${formatCount(free)} free` : `×${count}`) : null,
			isFavorite(group) ? h('span', {class: 'row-fav'}, '★') : null,
		];
	}

	// A List row (js/card-view-mode.js cardRow): the thumbnail, name and
	// value, set and number, then the facts. The accessible name always
	// counts the copies.
	function listRow(group, info, src) {
		const finish = finishText(group);
		// First, as it works out whether the card has a price at all.
		const price = priceNode(group);

		return cardRow({
			art: {info, src},
			facts: rowFacts(group, finish),
			label: cardLabel(group, {finish, value: valueText(group)}),
			meta: [group.setName, printedNumber(group.record)].filter(Boolean).join(' · '),
			names: tileNames(group.names, group.nameLang),
			price,
			route: routeOf(group),
		});
	}

	function tile(group) {
		const view = shownView();
		const {local, record} = group;
		const info = {
			name: group.name,
			number: record && record.collector_number,
			setName: group.setName,
		};
		const catalogSrc = cardImage(group.picture, 'low');

		if (view === 'list') {
			const src = tileSrc(group.entries, catalogSrc, {family: !readOnly, records: loadRecords(), twins: group.twins});

			return withMainPhoto(listRow(group, info, src), group.entries, catalogSrc, (art) => cardArt(info, art, {decorative: true}), {family: !readOnly, records: loadRecords(), twins: group.twins});
		}

		// Mini: the art and its corners alone, named for a screen reader.
		const mini = view === 'mini';
		// Large: the name, the number as printed, and the value.
		const meta = view === 'large'
			? [printedNumber(record), metaFor ? metaFor(group) : null]
			: [info.number ? `#${info.number}` : null, info.setName, metaFor ? metaFor(group) : null];

		return withMainPhoto(cardTile({
			attrs: mini ? {'aria-label': cardLabel(group)} : {},
			badge: !mini && group.entries.some((entry) => onSale.has(entry.id)) ? saleBadge(group) : null,
			price: mini ? null : priceNode(group),
			art: {
				count: group.entries.length,
				favorite: group.entries.some((entry) => entry.is_favorite === true),
				finish: groupFinish(group.entries, variantsOf(group)),
				free: freeOf(group),
				freeOnly: freeWhenFewer,
				info,
				languages: [group.language],
				src: tileSrc(group.entries, catalogSrc, {family: !readOnly, records: loadRecords(), twins: group.twins}),
				viewing,
			},
			meta: mini ? null : meta.filter(Boolean).join(' · '),
			names: mini ? [] : tileNames(group.names, group.nameLang),
			route: routeOf(group),
		}), group.entries, catalogSrc, (src) => cardArt(info, src, {decorative: true}), {family: !readOnly, records: loadRecords(), twins: group.twins});
	}

	// The price line of a drawn tile, put right after a price arrives, in
	// place: a tile or row drawn again would lose the focus a keyboard or
	// screen reader left on it, and shimmer again while its photo is read.
	function patchPrice(group) {
		const element = tiles.get(group.key);

		if (!element || !element.isConnected || shownView() === 'mini') {
			return;
		}

		const list = shownView() === 'list';
		const node = priceNode(group);
		const slot = element.querySelector('.tile-price');

		if (!node) {
			if (slot) {
				slot.remove();
			}
		}
		else if (slot) {
			slot.replaceChildren(node);
		}
		else {
			((list && element.querySelector('.row-head')) || element).append(h('span', {class: 'tile-price'}, node));
		}

		if (!list) {
			return;
		}

		// A List row says its value in its name too, and the record that
		// brought the price may name its finish.
		const finish = finishText(group);
		const facts = cardRowFacts(rowFacts(group, finish));
		const oldFacts = element.querySelector('.row-facts');

		element.setAttribute('aria-label', cardLabel(group, {finish, value: valueText(group)}));

		// The language fact is always there, so a row always has the line.
		if (oldFacts && facts) {
			oldFacts.replaceWith(facts);
		}
	}

	const needsPrices = () => bar.state.sort === 'price' || Boolean(bar.state.filters.price);

	// The tiles in the grid, in order: the groups draw() last put there.
	let drawnGroups = [];

	// After a save: when the grid would show the same tiles in the same
	// order, only the tiles of `keys` are drawn again, and the counts above;
	// otherwise the whole grid (E-28).
	function redraw(keys) {
		const {filters, query, sort} = bar.state;

		if (needsPrices() && savedAll !== true) {
			draw();

			return;
		}

		if (needsPrices()) {
			ensurePrices(groups);
		}

		const visible = sortItems(applyFilters(groups, {filters, query}), sort);
		const next = visible.slice(0, shown).map((group) => group.key);

		if (!visible.length || next.length !== drawnGroups.length || next.some((key, i) => key !== drawnGroups[i].key)) {
			draw(visible);

			return;
		}

		for (const group of visible.slice(0, shown)) {
			if (keys.has(group.key)) {
				replaceTile(group);
			}
		}

		drawnGroups = visible.slice(0, shown);
		drawCounts(visible);
	}

	function draw(sorted = null) {
		const {filters, query, sort} = bar.state;

		// Sorted or filtered by price before every record is read: drawn
		// once they are, never in an order a missing price decided. While
		// load reads the first screen's records, it draws when they are in.
		if (needsPrices() && savedAll !== true) {
			if (ready) {
				savedReady().then(() => alive && savedAll === true && draw());
			}

			waitForPrices();

			return;
		}

		if (!sorted && needsPrices()) {
			ensurePrices(groups);
		}

		const visible = sorted || sortItems(applyFilters(groups, {filters, query}), sort);

		drawCounts(visible);
		tiles.clear();
		// The search the grid shows, for the tests to wait on.
		grid.dataset.query = query;
		grid.dataset.view = shownView();

		if (!visible.length) {
			drawnGroups = [];
			grid.replaceChildren(h('div', {class: 'card empty-state cards-none', id: 'cards-none'},
				h('p', {class: 'big'}, query.trim() ? `No cards match "${query.trim()}"` : 'No cards match these filters'),
				activeFilters(filters).length ? h('button', {class: 'button', onclick: () => bar.clearFilters(), type: 'button'}, 'Clear filters') : null,
				query.trim() ? h('a', {class: 'button', 'data-link': 'sets', href: `${BASE}sets`}, 'Search the catalog') : null
			));
		}
		else {
			drawnGroups = visible.slice(0, shown);
			grid.replaceChildren(...visible.slice(0, shown).map((group) => {
				const element = shownTile(group);

				tiles.set(group.key, element);

				return element;
			}));
		}
	}

	// Show more: the next page of tiles. When the tiles already drawn are
	// still the first of the list, drawn from the same groups, only the new
	// page is drawn and added after them; anything else draws the grid
	// again, as before. Drawing every shown tile again made each tap slower
	// than the last (1,200 tiles: about 6,500 tiles drawn over nine taps).
	function showMore() {
		const {filters, query, sort} = bar.state;

		shown += PAGE;
		rememberInHistory({shown});

		if (needsPrices() && savedAll !== true) {
			draw();

			return;
		}

		if (needsPrices()) {
			ensurePrices(groups);
		}

		const visible = sortItems(applyFilters(groups, {filters, query}), sort);

		const kept = drawnGroups.length > 0
			&& visible.length >= drawnGroups.length
			&& drawnGroups.every((group, i) => visible[i] === group && tiles.has(group.key) && tiles.get(group.key).isConnected);

		if (!kept) {
			draw(visible);

			return;
		}

		const added = visible.slice(drawnGroups.length, shown);

		grid.append(...added.map((group) => {
			const element = shownTile(group);

			tiles.set(group.key, element);

			return element;
		}));
		drawnGroups = visible.slice(0, shown);
		drawCounts(visible);
	}

	// A price sort or filter waiting for the records (draw): the grid still
	// shows the list before it, so nothing may act on that list as though it
	// were the new one (v86 review: Select all shown ticked the old list).
	// Select is off, a selection under way has nothing shown to tick, the
	// count says why, and Set storage and Show more wait too, until the draw.
	function waitForPrices() {
		lastVisible = [];

		if (bulk) {
			bulk.button.disabled = true;
			bulk.shown([]);
		}

		if (storeButton) {
			narrowedCopies = [];
			storeButton.hidden = true;
		}

		summary.textContent = 'Reading prices…';
		summary.title = '';
		more.hidden = true;
	}

	// The summary line, the storage button, Show more, and the swipe order.
	function drawCounts(visible) {
		const {filters, query} = bar.state;
		// Filtered by place, a tile's copies elsewhere are not counted; with
		// Not in a binder, nor its copies in a binder, so the count matches
		// the binders' "N owned cards not in any binder".
		const shownCopies = visible.flatMap((group) => conditionEntries(storedEntries(group.entries, filters.storage), filters.condition))
			.filter((entry) => !filters.unplaced || !placed.has(entry.id));
		const copies = shownCopies.length;
		const narrowed = Boolean(query.trim()) || activeFilters(filters).length > 0;

		lastVisible = visible;

		if (bulk) {
			bulk.button.disabled = false;
			bulk.shown(visible);
		}

		if (storeButton) {
			narrowedCopies = narrowed ? shownCopies : [];
			storeButton.hidden = !narrowedCopies.length;
			storeButton.textContent = copies === 1 ? 'Set storage for this copy' : `Set storage for these ${plural(copies, 'copy', 'copies')}`;
		}

		clearButton.hidden = !narrowed;

		// One short line, in the reader's words: a tile is a card (design
		// review 2, 2026-11-20: "782 copies in 729 tiles"). Why copies and
		// cards differ is its tooltip.
		summary.textContent = narrowed
			? `${formatCount(copies)} of ${plural(entries.length, 'copy', 'copies')} · ${plural(visible.length, 'card', 'cards')}`
			: `${plural(copies, 'copy', 'copies')} · ${plural(visible.length, 'card', 'cards')}`;
		summary.title = 'A card counts once per language; its copies are every one you have.';

		// Swiping on a card page follows this order, filters included.
		offerCardList(visible.map(routeOf), heading.querySelector('h2').textContent);
		more.hidden = visible.length <= shown;
		more.textContent = `Show more (${formatCount(visible.length - shown)} left)`;
	}

	// Names and images in the viewing language, for international cards the
	// import only read in the copy's language and English. Cache first, four
	// sets at a time.
	async function fillViewingLanguage() {
		if (catalogFor(viewing) !== 'international') {
			return;
		}

		const missing = new Set();

		for (const record of index.values()) {
			if (record.catalog === 'international' && !(record.localizations || {})[viewing]) {
				missing.add(record.set_id);
			}
		}

		const sets = [...missing];
		const found = [];
		let next = 0;

		const worker = async () => {
			while (alive && next < sets.length) {
				const setId = sets[next++];

				try {
					const set = await setDetailOnce(viewing, setId);

					for (const card of (set && set.cards) || []) {
						if (index.has(`international|${card.id}`)) {
							found.push({
								catalog: 'international',
								id: card.id,
								localizations: {[viewing]: {image: card.image || null, lang: viewing, name: card.name, set_name: set.name}},
							});
						}
					}
				}
				catch {
					// Keep the copy's own language for this set.
				}
			}
		};

		await Promise.all([worker(), worker(), worker(), worker()]);

		if (alive && found.length) {
			index = await saveToCardIndex(found);
			build();
			draw();
		}
	}

	// ------------------------------------------------- background pass

	// After the first paint, a few requests at a time: first each owned
	// set's card details (types, Dex numbers, category, rarity: one GraphQL
	// request per set), then the full records that carry the US prices, for
	// the international cards without one and those older than a week. Both
	// are kept on the phone, so a second visit sends nothing until a week
	// has passed. A save reloads the screen; the pass then runs once more
	// when it ends, for any card that was added.
	let background = null;
	let again = false;

	function startBackground() {
		if (!alive) {
			return;
		}

		if (background) {
			again = true;

			return;
		}

		background = runBackground()
			.catch(() => {
				// The tiles keep what they have; the next visit tries again.
			})
			.finally(() => {
				background = null;

				if (again && alive) {
					again = false;
					startBackground();
				}
			});
	}

	async function runBackground() {
		await fillDetails();

		if (alive) {
			await fillPrices();
		}

		// The saved records may now carry an official image for a card
		// that has the person's photos (DESIGN.md section 5).
		if (alive && !readOnly) {
			offerPhotoCleanup();
		}
	}

	async function fillDetails() {
		const sets = setsNeedingDetails(entries, index);
		let pending = [];
		let flushing = Promise.resolve();
		let last = Date.now();

		const flush = () => {
			if (!pending.length) {
				return flushing;
			}

			const records = pending;

			pending = [];
			last = Date.now();
			flushing = flushing.then(async () => {
				const next = await saveToCardIndex(records);

				if (!alive) {
					return;
				}

				index = next;
				detailsArrived();
			});

			return flushing;
		};

		await pool(sets, FILL_CONCURRENCY, async (set) => {
			if (!alive) {
				return;
			}

			const details = await setDetails(set);

			pending.push(...detailRecords(set, details));

			if (Date.now() - last > FILL_REDRAW_MS) {
				flush();
			}
		});
		await flush();
	}

	// Details change what a tile is found by and, for a Japanese or Korean
	// Pokémon, its English name; the grid is drawn again only when that
	// shows: a new name, the Pokédex sort, or a filter that reads them.
	function detailsArrived() {
		const before = new Map(groups.map((group) => [group.key, group.name]));

		build();

		const renamed = groups.some((group) => before.get(group.key) !== group.name);
		const {filters, sort} = bar.state;

		if (renamed || sort === 'dex' || ['region', 'type', 'category', 'rarity'].some((kind) => filterOn(filters[kind]))) {
			draw();
		}
	}

	async function fillPrices() {
		// Records saved before this pass are all in first.
		await savedReady();

		if (!alive) {
			return;
		}

		// The cards on screen first, in their order, then the rest.
		const {filters, query, sort} = bar.state;
		const order = [...sortItems(applyFilters(groups, {filters, query}), sort).flatMap((group) => group.entries), ...entries];
		const due = await pricesDue(order);
		const arrived = new Set();
		let failures = 0;
		// Every failed read in the pass, never reset.
		let missed = 0;
		let timer = null;

		const show = () => {
			timer = null;

			if (!alive) {
				return;
			}

			for (const group of groups) {
				if (arrived.has(group.recordKey)) {
					priceOf(group);
					patchPrice(group);
				}
			}

			arrived.clear();

			// Filtered to the unpriced copies, a priced one leaves the grid;
			// sorted by price, it moves to its place.
			if (bar.state.filters.price || bar.state.sort === 'price') {
				draw();
			}
		};

		// A record saved after this screen's load read them, by another
		// screen's pass still finishing after it was left, is not due but
		// not on the tiles yet either: shown now, before the reads.
		const late = await savedCardRecords(entries.filter((entry) => !saved.has(`${entry.catalog || 'international'}|${entry.card_id}`))).catch(() => new Map());

		for (const [key, record] of late) {
			if (alive) {
				saved.set(key, record);
				arrived.add(key);
				timer = timer || setTimeout(show, FILL_REDRAW_MS);
			}
		}

		await pool(due, FILL_CONCURRENCY, async (item) => {
			if (!alive || failures >= 3) {
				return;
			}

			try {
				const record = await readPriceRecord(item);

				failures = 0;

				if (record && alive) {
					saved.set(`international|${item.cardId}`, record);
					arrived.add(`international|${item.cardId}`);
					timer = timer || setTimeout(show, FILL_REDRAW_MS);
				}
			}
			catch {
				// Offline, or TCGdex failing: three in a row end the pass.
				failures++;
				missed++;
			}
		});

		if (timer) {
			clearTimeout(timer);
			show();
		}

		// Every record due was read: the day's value can be kept. A pass cut
		// short (offline, TCGdex failing), or one where any read failed,
		// keeps nothing, so a missing price never shows as a fall (review,
		// 2026-11-19: scattered failures reset the run of three).
		if (alive && failures < 3 && missed === 0) {
			await noteValue();
		}
	}

	// ------------------------------------------------------------ load

	// Each load's number: a load that finishes after a newer one started
	// draws nothing, so an older read never overwrites a newer one (E-08).
	let loadRun = 0;
	// True once a load has drawn, so a save can patch the screen instead.
	let ready = false;
	// Who waits for a load to draw (whenAllSaved).
	const readyWaiters = [];
	// Each drawn copy's updated_at and card, by entry ID, to tell what a
	// save changed. Kept as text, because an edit changes the entry object
	// the screen holds in place.
	let drawnStamps = new Map();

	const cardOf = (entry) => `${entry.catalog}|${entry.card_id}|${entry.language}`;
	const stampOf = (entry) => `${entry.updated_at}\n${cardOf(entry)}`;

	const remember = () => {
		drawnStamps = new Map(entries.map((entry) => [entry.id, stampOf(entry)]));
	};

	// From one read of the whole document: the copies free to trade or sell
	// (js/held-free.js copyState), and For sale (plans/hotaru-for-sale-plan.md),
	// where only the shop owner sells and only a priced copy is offered.
	// The whole document, because Spares draws only the spares.
	async function copyState() {
		const [doc] = await Promise.all([loadDocument(), printingsReady()]);
		// js/held-free.js copyState: the free copies every screen counts.
		const {free, groups: shop} = heldAndFree(doc);

		return {
			free,
			onSale: shopOwnerKnown() === true ? new Set(shop.filter((group) => group.price !== null).flatMap(listedOf).map((entry) => entry.id)) : new Set(),
		};
	}

	// How many of a tile's copies are free, or null on a family member's
	// cards (js/tile.js qtyBadge).
	function freeOf(group) {
		if (!freeIds) {
			return null;
		}

		const free = group.entries.filter((entry) => freeIds.has(entry.id)).length;

		return freeWhenFewer && free === group.entries.length ? null : free;
	}

	// A copy, a binder, a hand pick, or a star changes which copies are free
	// without always changing the copies on screen, so after every change
	// both sets are worked out again and the tiles they change drawn again.
	function refreshCopyState() {
		if (readOnly) {
			return;
		}

		const run = loadRun;

		copyState().then((next) => {
			if (!alive || run !== loadRun || !ready) {
				return;
			}

			const moved = (before, after) => (entry) => Boolean(before && before.has(entry.id)) !== after.has(entry.id);
			const freeMoved = moved(freeIds, next.free);
			const saleMoved = moved(onSale, next.onSale);
			const keys = new Set(groups.filter((group) => group.entries.some((entry) => freeMoved(entry) || saleMoved(entry))).map((group) => group.key));

			freeIds = next.free;
			onSale = next.onSale;

			if (keys.size && body.contains(grid)) {
				redraw(keys);
			}
		}).catch(() => {});
	}

	async function load() {
		const run = ++loadRun;
		let next;

		ready = false;

		try {
			// A family member's binders come with their cards, so they are
			// read after them.
			const [[list, binders], nextIndex] = await Promise.all([
				loadEntries().then(async (found) => [found, await Promise.resolve(loadBinders()).catch(() => [])]),
				cardIndex(),
			]);

			next = {binders, index: nextIndex, list};
		}
		catch (err) {
			if (alive && run === loadRun) {
				body.replaceChildren(h('div', {class: 'notice', role: 'alert'}, h('p', null, readOnly
					? err.message || errorText(err)
					: `Your cards could not be read from this phone. ${errorText(err)}`)));
				wakeWaiters(false);
			}

			return;
		}

		if (!alive || run !== loadRun) {
			return;
		}

		entries = next.list;
		index = next.index;
		saved = new Map();
		savedAll = null;
		placed = placements(liveBinders(next.binders || []));
		({free: freeIds, onSale} = readOnly ? {free: null, onSale: new Set()} : await copyState().catch(() => ({free: null, onSale: new Set()})));

		if (!alive || run !== loadRun) {
			return;
		}
		remember();

		if (!readOnly) {
			listPlaces().then((places) => alive && setPlaces(places.map((place) => place.name))).catch(() => {});
		}

		// No cards to draw: nothing waits for their records.
		if (!entries.length) {
			wakeWaiters(false);
		}

		if (!entries.length && readOnly) {
			body.replaceChildren(h('div', {class: 'card empty-state'}, h('p', {class: 'big'}, emptyText())));

			return;
		}

		if (!entries.length && emptyNode) {
			body.replaceChildren(emptyNode());

			return;
		}

		if (!entries.length) {
			// The empty state leads to the scanner, with the monprice import
			// as the second way in (plans/design-review.md section 3).
			body.replaceChildren(
				h('div', {class: 'card empty-state', id: 'cards-empty'},
					h('div', {'aria-hidden': 'true', class: 'empty-art'}),
					h('p', {class: 'big'}, 'No cards yet'),
					h('p', {class: 'muted'}, 'Scan your cards one by one, or bring your collection over from monprice. Imported cards are matched to the catalog and listed in a report before anything is saved.'),
					h('a', {class: 'button primary', 'data-link': 'scan', href: `${BASE}scan`, id: 'cards-empty-scan'}, 'Scan your first card'),
					h('a', {class: 'button', 'data-link': 'import', href: `${BASE}import`}, 'Import from monprice'),
					h('button', {class: 'button', id: 'cards-empty-hand', onclick: () => openCustomCardSheet(), type: 'button'}, 'Add a card by hand')
				)
			);

			return;
		}

		if (!body.contains(grid)) {
			body.replaceChildren(...[bar.element, summaryRow, grid, more, bulk ? bulk.bar : null].filter(Boolean));
		}

		build();
		namesMoved = false;

		// The records of the tiles on the first screen only, so they draw
		// with their prices and finishes, and every other one right after
		// the paint (readRest): reading 1,500 records first held the first
		// tile back by about 2.5 s on a slow phone. Sorted or filtered by
		// price, every tile needs its record before the first draw.
		const everyPrice = needsPrices();

		await readSaved(everyPrice ? entries : firstShown(), run).catch(() => null);

		if (!alive || run !== loadRun) {
			return;
		}

		if (everyPrice) {
			savedAll = true;
		}

		// A name that arrived while the records were read.
		if (namesMoved) {
			build();
		}

		ready = true;
		draw();
		wakeWaiters(true);
		afterPaint(() => readRest(run));
		fillViewingLanguage();
		startTwins();
		afterPaint(startBackground);
		await fillMissing(entries, () => alive && run === loadRun);
	}

	// The copies of the tiles the first draw shows.
	function firstShown() {
		const {filters, query, sort} = bar.state;

		return sortItems(applyFilters(groups, {filters, query}), sort).slice(0, shown).flatMap((group) => group.entries);
	}

	// Reads the saved full records of `list` into saved, for load `run`.
	// A record already in saved stays as it is.
	async function readSaved(list, run) {
		const found = await savedCardRecords(list);

		if (alive && run === loadRun) {
			for (const [key, record] of found) {
				if (!saved.has(key)) {
					saved.set(key, record);
				}
			}
		}
	}

	// Every other tile's record, after the first paint. A tile drawn
	// without its record meanwhile (Show more, a redraw) is drawn again with
	// it, and a price worked out without it is worked out again, so the
	// screen ends as it would have had every record been read first.
	function readRest(run) {
		if (!alive || run !== loadRun || savedAll) {
			return;
		}

		const before = new Set(saved.keys());
		const reading = readSaved(entries, run)
			.catch(() => {})
			.then(() => {
				if (!alive || run !== loadRun || savedAll !== reading) {
					return;
				}

				savedAll = true;

				const late = groups.filter((group) => saved.has(group.recordKey) && !before.has(group.recordKey));

				// Every price worked out so far, as makeGroup leaves it, so
				// priceOf works it out again from every record: one worked out
				// before its record was in stays wrong otherwise.
				for (const group of groups) {
					if (group.priceDone) {
						group.priceDone = false;
						delete group.price;
						delete group.priced;
						delete group.noPrice;
					}
				}

				if (needsPrices()) {
					draw();
				}
				else {
					for (const group of late) {
						replaceTile(group);
					}
				}

				bar.refresh();
			});

		savedAll = reading;
	}

	// Resolves true once a load has drawn the cards and every record is in
	// saved, reading them if need be, through any load that starts again
	// meanwhile; false when the screen closes, or a load ends with no cards
	// to draw.
	async function whenAllSaved() {
		while (alive && savedAll !== true) {
			if (ready) {
				await savedReady();
			}
			else if (!await new Promise((done) => readyWaiters.push(done))) {
				return false;
			}
		}

		return alive;
	}

	// Called when a load draws the cards (true) or ends with none (false).
	function wakeWaiters(drawn) {
		for (const done of readyWaiters.splice(0)) {
			done(drawn);
		}
	}

	// Resolves once every record is in saved, reading them if need be.
	function savedReady() {
		readRest(loadRun);

		return savedAll && savedAll !== true ? savedAll : Promise.resolve();
	}

	// Card records the index lacks for these copies, read and drawn.
	async function fillMissing(list, isAlive) {
		const filled = await fillMissingRecords(list, index, isAlive);

		if (filled && isAlive()) {
			index = filled;
			// Reading the missing records saved their prices on the phone too.
			saved = new Map([...saved, ...await savedCardRecords(list)]);

			if (!isAlive()) {
				return;
			}

			build();
			draw();
			// The new records' sets may need their details too.
			startBackground();
		}
	}

	const samePlaces = (a, b) => a.size === b.size && [...a.keys()].every((id) => b.has(id));

	// A save on this phone, a sync, or another tab changed the document.
	// What My Cards shows is patched from it: copies added, edited, or
	// removed, and binder places. A change that touches none of them (a
	// wish, a list, a setting) draws nothing. The first load, the empty
	// state, and a switch of account load the screen again (E-28).
	function changed(doc, {source} = {}) {
		if (!ready || source === 'account' || !doc || !Array.isArray(doc.cards) || !body.contains(grid)) {
			load();

			return;
		}

		const live = doc.cards.filter(isLive);

		if (!live.length) {
			load();

			return;
		}

		// A place renamed, added, or removed shows in the Stored in filter.
		if (!readOnly) {
			setPlaces(storedPlaces(doc).map((place) => place.name));
		}

		refreshCopyState();

		// Copies new to the screen, or moved to another card or language, and
		// the tiles any change touches (a moved copy touches two).
		const added = [];
		const touched = new Set();
		const ids = new Set();
		const tileOf = (stamp) => stamp.slice(stamp.indexOf('\n') + 1);

		for (const entry of live) {
			const before = drawnStamps.get(entry.id);

			ids.add(entry.id);

			if (before === undefined) {
				added.push(entry);
				touched.add(cardOf(entry));

				continue;
			}

			if (before !== stampOf(entry)) {
				touched.add(cardOf(entry));
				touched.add(tileOf(before));

				if (tileOf(before) !== cardOf(entry)) {
					added.push(entry);
				}
			}
		}

		for (const [id, before] of drawnStamps) {
			if (!ids.has(id)) {
				touched.add(tileOf(before));
			}
		}

		const nextPlaced = placements(liveBinders(doc.binders || []));
		const samePlaced = samePlaces(placed, nextPlaced);

		if (!touched.size && samePlaced) {
			return;
		}

		entries = live;
		placed = nextPlaced;
		remember();

		// A binder place changes the "Not in a binder" filter for any tile.
		if (samePlaced && rebuild(touched)) {
			redraw(touched);
		}
		else {
			build();
			draw();
		}

		if (!added.length) {
			return;
		}

		// New copies may bring a card the phone has no record, price, twin,
		// or viewing-language name for yet.
		const run = loadRun;
		const isAlive = () => alive && run === loadRun;

		savedCardRecords(added)
			.then((found) => {
				if (!isAlive() || !found.size) {
					return;
				}

				saved = new Map([...saved, ...found]);

				for (const group of groups) {
					if (found.has(group.recordKey)) {
						priceOf(group);
						patchPrice(group);
					}
				}
			})
			.catch(() => {});
		fillMissing(added, isAlive).catch(() => {});
		fillViewingLanguage();
		refreshTwins(added).catch(() => {});
		afterPaint(startBackground);
	}

	const stop = watch ? watch((doc, info) => alive && changed(doc, info)) : () => {};
	const stopTwins = onTwinsChange(twinsChanged);
	// A photo added, removed, or uploaded, or the pin moved, changes a
	// card's record and none of its copies: only that card's tiles are drawn
	// again (the twins are followed above). A family member's records do
	// not change while their cards are open.
	const stopImages = readOnly ? () => {} : onImagesChange((cards) => {
		if (!alive || !ready || !cards || !body.contains(grid)) {
			return;
		}

		const keys = new Set(groups.filter((group) => cards.has(imageCardKey({card_id: group.cardId, catalog: group.catalog}))).map((group) => group.key));

		if (keys.size) {
			redraw(keys);
		}
	}, {twins: false});
	const wishLink = wishlistRoute ? h('a', {class: 'button small view-head-link', 'data-link': wishlistRoute, href: BASE + wishlistRoute, id: 'cards-wishlist'}, 'Wishlist') : null;
	// Spares and Trades are in the bar's tools on your own My Cards.
	const ideasLink = ideasRoute ? h('a', {class: 'button small view-head-link', 'data-link': ideasRoute, href: BASE + ideasRoute, id: 'cards-ideas'}, 'Trade ideas') : null;
	const checkLink = checkRoute && !readOnly ? h('a', {class: 'button small view-head-link', 'data-link': checkRoute, href: BASE + checkRoute, id: 'cards-check'}, 'Check spares') : null;
	const headLinks = (tools ? [wishLink] : [checkLink, tradeLink, movesLink, wishLink, ideasLink]).filter(Boolean);
	const links = headLinks.length > 1 ? h('div', {class: 'view-head-links'}, ...headLinks) : headLinks[0] || null;
	const heading = h('div', {class: tools ? 'view-head cards-head' : 'view-head'}, h('h2', null, title), links);

	root.append(heading, body);
	load();

	return () => {
		alive = false;
		stop();
		stopTwins();
		stopImages();
		bar.destroy();

		if (bulk) {
			bulk.destroy();
		}

		clearTimeout(twinTimer);
	};
}
