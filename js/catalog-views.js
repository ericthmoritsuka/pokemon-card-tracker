// Catalog browser: Sets, set detail, and card detail.

import {
	NotOnPhoneError,
	cardDetail,
	cardImage,
	cardIndex,
	compareNumbers,
	indexKey,
	logoImage,
	printedCode,
	savedCardRecords,
	savedCatalog,
	setCards,
	setDetail,
	setList,
	setViewingLanguage,
	viewingLanguage,
} from './catalog.js';
import {nameOf, regionTag, speciesNames} from './checklists.js';
import {parseCardQuery, searchOnline, searchSaved} from './card-search.js';
import {graphql} from './tcgdex.js';
import {recordOf, recordsOfCard} from './card-info.js';
import {checklistRoute} from './checklist-print.js';
import {cardInfoList, isLive, listCards, loadDocument, onChange, ownedBySet, ownedBySetOf, ownedIn, sourceNames, updateCards} from './collection.js';
import {alikeKey, closeCopySheet, copyPlaces, copyStepper, languageName, openAddSheet, openEditSheet, placeText, storedLine} from './copy-sheet.js';
import {cardPosition, cardSwipe, offerCardList, restoreCardList} from './card-swipe.js';
import {BASE, backWords, errorText, go, h, keepFocus, segmentCounts} from './dom.js';
import {flagBadge} from './flags.js';
import {CATALOG_LANGUAGES, catalogFor, catalogsOf, hasLiga, htmlLang, languageChip, languageLabel} from './languages.js';
import {ligaUrl} from './liga.js';
import {finishLabel, NO_FINISH} from './monprice.js';
import {cardNames, englishFirst, hasOwnNames} from './names.js';
import {copyPriceText, priceSection} from './price-view.js';
import {hasRealId, printedVariant, sizeName} from './prices.js';
import {readChoice, saveChoice} from './settings.js';
import {findByText} from './search-match.js';
import {valueButton} from './value-sheet.js';
import {cardArt, cardTile, forgetImage, groupFinish, printFinish} from './tile.js';
import {cardPhotos, imageCardKey, onImagesChange, tileSrc, withMainPhoto} from './photos/index.js';
import {cardFileStem} from './photos/save.js';
import {loadTwins, onTwinsChange, twinKey, twinName, twinSlides, twinState} from './twins.js';
import {twinConfirm} from './twins-view.js';
import {plainVariantId} from './scan/finish.js';
import {lensMember, toast} from './shell.js';
import {memberCards, memberDocumentKept, memberRecords, whenMemberName} from './family.js';
import {addToWishlist, listWishlist, markedForSale, sparesFor} from './wishlist.js';
import {listingByCopy, salePrice, shopGroups, shopKey} from './shop.js';
import {checkShopOwner, setConsignPick, setShopTab, shopOwnerKnown, wantsConsignPick} from './shop-owner.js';
import {kitNamesText} from './kits.js';
import {HELD_TEXT, heldByOrder, kitNamesFor, withdrawListings, withdrawNoticeText} from './store-publish.js';
import {customRoute, isCustomId, printKey, printsOfCard, withHandPrints} from './custom-card.js';
import {customCardView, openCustomCardSheet} from './custom-card-view.js';
import {artistLink, setGoalControl} from './goals-view.js';
import {cardDexIds, pokemonCardsRoute} from './pokemon-cards.js';
import {addToBinderButton} from './binder-hand.js';
import {heldCopies, sortBinders} from './binders.js';
import {autoPlaces} from './binder-add.js';
import {copyForm} from './binder-sources.js';
import {cardHistory, historyLine, setPendingMove} from './moves.js';

// Card art lives in js/tile.js with the badges; this name stays for the
// modules that import it from here.
export {cardArt};

// International prints share English card records (DESIGN.md section 3), so
// only these languages fall back to the English list of the same set.
const FALLS_BACK_TO_ENGLISH = new Set(CATALOG_LANGUAGES.map((row) => row.code).filter((code) => code !== 'en' && catalogFor(code) === 'international'));

const cardsText = (n) => `${n} ${n === 1 ? 'card' : 'cards'}`;
const copiesText = (n) => `${n} ${n === 1 ? 'copy' : 'copies'}`;

// A card just starred leaves HOTARU at once, so no order can arrive for a
// favorite (Eric, 2026-11-24; supabase/store-withdraw.sql). Only the shop
// owner lists cards, and only a copy with a sale price can be listed (the
// Shop saves the price on every copy of the card, js/shop.js), so nothing
// is asked otherwise. A copy reserved or sold by an order stays as it is.
// For sale beats the star (Eric, 2026-11-24): a copy marked For sale
// (v111) stays listed, so markedForSale leaves it out here as it lets it
// through js/wishlist.js spareEntries.
// Taking the star off makes the copies spares again, but a copy withdrawn
// when it was starred goes back on HOTARU only from Publish changes (v128
// review, Low 3), so the owner is told where.
async function unstarHint(entries) {
	if (!entries.some((entry) => salePrice(entry) !== null)) {
		return;
	}

	const owner = shopOwnerKnown() ?? await checkShopOwner().catch(() => null);

	if (owner === true) {
		toast('Unstarred. Publish changes in the Shop to put it back on HOTARU.');
	}
}

async function takeOffHotaru(entries) {
	const priced = entries.filter((entry) => salePrice(entry) !== null && !markedForSale(entry));

	if (!priced.length) {
		return;
	}

	const owner = shopOwnerKnown() ?? await checkShopOwner().catch(() => null);

	if (owner !== true) {
		return;
	}

	try {
		const ids = priced.map((entry) => entry.id);
		const gone = await withdrawListings(ids);

		if (gone.length) {
			// A kit holding one of them left HOTARU with it (v114).
			const kits = await kitNamesFor(gone);
			const kitLine = kits.length ? ` ${kitNamesText(kits).replace(/^k/, 'K')} left HOTARU too.` : '';

			toast(`Starred and taken off HOTARU (${copiesText(gone.length)}).${kitLine}${await heldByOrder(ids, gone) ? ` ${HELD_TEXT}` : ''}`);
		}
		else if (await heldByOrder(ids, gone)) {
			toast(`Starred. ${HELD_TEXT}`);
		}
	}
	catch (err) {
		toast(withdrawNoticeText(err));
	}
}

const routeTo = (...parts) => parts.map((part) => encodeURIComponent(part)).join('/');

const link = (route, attrs, ...children) => h('a', {...attrs, 'data-link': route, href: BASE + route}, ...children);

// ------------------------------------------------------- card names
//
// Japanese, Korean, and Chinese prints show an English name first and the
// original name, with a reading, under it (js/names.js). The species names
// those need come from PokeAPI once a device (js/checklists.js); until they
// are on the phone, a card shows its original name.

let speciesTables = null;
let speciesLoad = null;

// Redraws waiting for the tables, each run once however many tiles asked.
const waiting = new Set();

// The species tables, or null while they load. onLoad runs once they are
// in, so a view can redraw with the English names.
export function loadedSpeciesNames(onLoad) {
	if (speciesTables) {
		return speciesTables;
	}

	if (onLoad) {
		waiting.add(onLoad);
	}

	if (!speciesLoad) {
		speciesLoad = speciesNames()
			.then((tables) => {
				speciesTables = tables;
			})
			.catch(() => {
				// Original names only, this visit.
			})
			.finally(() => {
				speciesLoad = null;

				const callbacks = [...waiting];

				waiting.clear();
				callbacks.forEach((callback) => callback());
			});
	}

	return null;
}

// The lang attribute for a name in a catalog language, so the browser picks
// a Japanese, Korean, or Chinese font for it (js/languages.js).
export {htmlLang};

// {english, original, reading} for a card name in a language. Western
// names come back as they are. onLoad as for loadedSpeciesNames.
export function namesFor({category = null, dexId = null, lang, name}, onLoad) {
	if (!hasOwnNames(lang)) {
		return {english: null, original: String(name || ''), reading: null};
	}

	return cardNames({category, dexId, lang, name}, loadedSpeciesNames(onLoad));
}

// The smaller line under the main name: the original with its reading, or
// the reading alone when the original is the main name. Null when there is
// nothing more to say.
export function originalLine({english, original, reading}) {
	if (english) {
		return reading ? `${original} (${reading})` : original;
	}

	return reading ? `(${reading})` : null;
}

export const mainName = (names) => names.english || names.original;

// The names with a confident or confirmed international twin's English name
// (js/twins.js), for a Japanese Trainer or Energy that js/names.js has no
// English name for. item is {card_id, catalog}.
export function withTwinName(names, item) {
	if (names.english) {
		return names;
	}

	const english = twinName(item);

	return english ? {...names, english} : names;
}

// A card's name on one line, as the binders show it: the English name
// with the original in parentheses for a Japanese, Korean, or Chinese print
// (from js/names.js or its international twin), else the name as it is.
// card is namesFor's; item, {card_id, catalog}, finds the twin.
export function oneLineName(card, item = null, onLoad = null) {
	const names = namesFor(card, onLoad);

	return englishFirst(item ? withTwinName(names, item) : names);
}

// A tile's name: the main name, and the original line under it. lang is
// the language the original is written in.
export const tileNames = (names, lang) => [
	h('span', {class: 'tile-name', lang: names.english ? null : htmlLang(lang)}, mainName(names)),
	originalLine(names) ? h('span', {class: 'tile-original', lang: htmlLang(lang)}, originalLine(names)) : null,
];

// -------------------------------------------------------- loading states

function skeletonTiles(count) {
	return Array.from({length: count}, () =>
		h('div', {class: 'tile skeleton', 'aria-hidden': 'true'},
			h('div', {class: 'art loading'}),
			h('span', {class: 'bar'}),
			h('span', {class: 'bar short'})
		)
	);
}

function loadFailure(err, what, retry) {
	let message;

	if (err instanceof NotOnPhoneError) {
		message = `${what} is not on this phone yet. It downloads the next time you're online.`;
	}
	else if (err && err.status) {
		message = `Could not load ${what.toLowerCase()}. ${err.message}`;
	}
	else {
		// A dropped connection, or an API error page without CORS headers.
		message = `Could not load ${what.toLowerCase()}. TCGdex, the card catalog, did not answer. Try again in a minute. (${errorText(err)})`;
	}

	// A full-width panel, never a notice inside a grid column.
	return h('div', {class: 'notice notice-wide', role: 'alert'},
		h('p', null, message),
		h('button', {type: 'button', onclick: retry}, 'Try again')
	);
}

// ------------------------------------------------------------ sets view

// Sets order, remembered like the viewing language.
const SET_SORTS = [
	{label: 'Newest first', value: 'newest'},
	{label: 'Oldest first', value: 'oldest'},
	{label: 'Name A to Z', value: 'name'},
];

const SET_SORT_KEY = 'cardTracker.setSort';

// Set detail: every card, only owned ones, or only missing ones.
const SET_FILTERS = [
	{label: 'All', value: 'all'},
	{label: 'Owned', value: 'owned'},
	{label: 'Missing', value: 'missing'},
];

const SET_FILTER_KEY = 'cardTracker.setFilter';

// What the Sets rings and a set's page count as owned: a card with a copy
// in the language being viewed, or with a copy in any language (Eric,
// 2026-11-20; DESIGN.md section 3). Remembered on this phone.
const SETS_OWNED_KEY = 'cardTracker.setsOwnedIn';
const SETS_OWNED = ['language', 'any'];

// Exported, with setsOwnedCount, for Phone check's set check
// (js/set-check.js), which shows the ring this phone draws.
export const setsOwnedIn = () => readChoice(SETS_OWNED_KEY, SETS_OWNED, 'language');

// A set tile's owned count from ownedBySet's cards (card_id -> languages).
export function setsOwnedCount(cards, lang, mode) {
	if (!cards) {
		return 0;
	}

	if (mode === 'any') {
		return cards.size;
	}

	let count = 0;

	for (const languages of cards.values()) {
		if (languages.has(lang)) {
			count++;
		}
	}

	return count;
}

// Newest first: series by their TCGdex releaseDate, and sets within a series
// by their place in the API's release-date order (releaseRank, 0 newest).
// A set list saved before ranks were added has neither, so its API order,
// which is oldest first, is reversed instead.
function orderSeries(series, sort) {
	const sets = (serie) => serie.sets.map((set, i) => ({rank: set.releaseRank ?? (100000 - i), set}));
	const newest = series.map((serie, i) => {
		const ranked = sets(serie).sort((a, b) => a.rank - b.rank);

		return {
			date: serie.releaseDate || '',
			first: ranked.length ? ranked[0].rank : Infinity,
			i,
			serie: {...serie, sets: ranked.map((item) => item.set)},
		};
	}).sort((a, b) => (b.date || a.date ? b.date.localeCompare(a.date) : 0) || a.first - b.first || b.i - a.i)
		.map((item) => item.serie);

	if (sort === 'oldest') {
		return newest.reverse().map((serie) => ({...serie, sets: [...serie.sets].reverse()}));
	}

	return newest;
}

// ------------------------------------------------- a family member's cards
//
// While a family member's lens is on (js/shell.js), Sets, a set, and a card
// show that member's copies, read from their document (js/family.js), and
// no control that would change anything (plans/design-review.md, "Family
// Read-Only Mode").

// The member's name for headings, once known.
function memberLabel(member) {
	const now = lensMember();

	return (now && now.userId === member.userId && now.name) || member.name || 'Family member';
}

// Owned copies for one catalog by card ID, as js/collection.js ownedIn
// gives yours, over the member's copies.
function ownedFrom(entries, catalog) {
	const owned = new Map();

	for (const entry of entries) {
		if (entry.catalog !== catalog) {
			continue;
		}

		if (!owned.has(entry.card_id)) {
			owned.set(entry.card_id, {byLanguage: new Map(), entries: [], total: 0});
		}

		const item = owned.get(entry.card_id);

		item.total++;
		item.entries.push(entry);
		item.byLanguage.set(entry.language, (item.byLanguage.get(entry.language) || 0) + 1);
	}

	return owned;
}

// Distinct cards owned by "<catalog>|<set id>", each with the languages its
// copies are in, as js/collection.js ownedBySet gives yours. A card this
// phone's index has no record of counts under the set its ID begins with
// (TCGdex IDs are <set id>-<number>).
async function ownedBySetFrom(entries) {
	const index = await cardIndex().catch(() => new Map());

	return ownedBySetOf(entries, index);
}

// Why a member's cards are not shown, for a notice.
const memberProblem = (member, err) => `${memberLabel(member)}'s cards could not be read. ${err && err.message ? err.message : errorText(err)}`;

// A card's notes at zero copies (js/card-info.js): one line per language
// that has any, so they show until the card comes back.
function cardNotes(records) {
	const noted = records.filter((record) => record.notes);

	return noted.map((record) => h('p', {class: 'copy-note card-note'}, noted.length > 1 ? `${languageName(record.language)}: ${record.notes}` : record.notes));
}

// A member's photos of a card, read only (no Add photo, no Use as main
// image): js/photos/index.js cardPhotos over their copies and their card
// records (js/card-info.js), made again once those are read (setEntries).
// Shaped like cardPhotos for cardView.
function memberPhotos(cardId, catalog, language) {
	let block = cardPhotos({cardId, catalog, entries: [], readOnly: true, records: []});
	let shown = {};
	let key = '';

	return {
		destroy: () => block.destroy(),
		mainPicture: () => block.mainPicture(),
		// True when the copies changed and the block was made again.
		setEntries(entries, records = []) {
			const mine = recordsOfCard(records, {card_id: cardId, catalog});
			const next = JSON.stringify([entries.map((entry) => [entry.id, entry.language]), mine.map((record) => [record.id, record.main_image || null, record.photos || []])]);

			if (next === key) {
				return false;
			}

			key = next;
			block.destroy();
			block = cardPhotos({cardId, catalog, entries, language, readOnly: true, records: mine});

			return true;
		},
		show(next = {}) {
			shown = {...shown, ...next};

			return block.show(shown);
		},
	};
}

// A member's price section: the market prices and any Liga price they
// kept, with its Remove taken out each time it draws.
function readOnlyPrice(section) {
	const strip = () => {
		for (const control of section.querySelectorAll('form, .price-edit')) {
			control.remove();
		}
	};

	strip();
	new MutationObserver(strip).observe(section, {childList: true, subtree: true});

	return section;
}

export function setsView(root) {
	let alive = true;
	let lang = viewingLanguage();
	let series = null;
	let owned = new Map();
	// A family member's rings while their lens is on.
	const member = lensMember();
	const memberNote = h('div', {hidden: true, id: 'sets-member-note'});

	const select = h('select', {id: 'viewing', onchange: () => changeLanguage(select.value)},
		CATALOG_LANGUAGES.map(({code, label}) => h('option', {selected: code === lang, value: code}, label))
	);
	const sort = h('select', {'aria-label': 'Sort sets', id: 'set-sort', onchange: () => {
		saveChoice(SET_SORT_KEY, sort.value);
		draw();
	}}, SET_SORTS.map(({label, value}) => h('option', {value}, label)));

	sort.value = readChoice(SET_SORT_KEY, SET_SORTS.map((option) => option.value), 'newest');
	const search = h('input', {
		'aria-label': 'Search sets and cards',
		autocomplete: 'off',
		class: 'search',
		oninput: () => {
			draw();
			findCards();
		},
		placeholder: 'Search sets and cards: name, number, MEW 025',
		type: 'search',
	});
	const list = h('div', {class: 'set-list'});
	const cardResults = h('div', {id: 'sets-card-results'});
	let cardTimer = null;
	let cardRun = 0;

	// Owned: In <language> | Any language. A radio group, so the mode on
	// is checked, filled, and underlined; its first label follows the
	// viewing language.
	let ownedMode = setsOwnedIn();
	const inLanguage = () => `In ${languageLabel(lang)}`;
	const ownedSwitch = h('div', {'aria-labelledby': 'sets-owned-label', class: 'segmented owned-in', id: 'sets-owned-in', role: 'radiogroup'},
		[{label: inLanguage(), value: 'language'}, {label: 'Any language', value: 'any'}].map(({label, value}) => h('label', null,
			h('input', {checked: value === ownedMode, name: 'sets-owned-in', onchange: () => {
				ownedMode = value;
				saveChoice(SETS_OWNED_KEY, value);
				draw();
			}, type: 'radio', value}),
			h('span', null, label)
		))
	);
	const ownedRow = h('div', {class: 'toolbar-row owned-row'},
		h('span', {class: 'owned-label', id: 'sets-owned-label'}, 'Owned:'),
		ownedSwitch
	);

	function changeLanguage(code) {
		lang = code;
		select.value = code;
		setViewingLanguage(code);
		ownedSwitch.querySelector('input[value="language"] + span').textContent = inLanguage();
		load();
		findCards();
	}

	function setTile(set) {
		const total = set.cardCount.total ?? set.cardCount.official;
		const logo = h('div', {class: 'logo'});
		const src = logoImage(set.logo);
		const name = h('span', {class: 'set-name'}, set.name);
		// Without a logo the name stands in for it, large, and is not said
		// again underneath (Q-12).
		const noLogo = () => {
			logo.replaceChildren(h('span', {class: 'logo-text'}, set.name));
			name.hidden = true;
		};

		if (src) {
			const img = h('img', {alt: '', decoding: 'async', loading: 'lazy'});

			img.addEventListener('error', () => {
				forgetImage(src);
				noLogo();
			}, {once: true});
			img.src = src;
			logo.append(img);
		}
		else {
			noLogo();
		}

		const have = setsOwnedCount(owned.get(`${catalogFor(lang)}|${set.id}`), lang, ownedMode);
		const where = ownedMode === 'any' ? 'in any language' : `in ${languageLabel(lang)}`;
		// The ring always comes with its "12 / 102" text, never alone.
		const progress = typeof total === 'number'
			? h('span', {'aria-label': `${have} of ${total} cards owned ${where}`, class: have ? 'owned-count owned' : 'owned-count'},
				h('span', {
					'aria-hidden': 'true',
					class: 'ring',
					style: `--p: ${total ? Math.min(100, Math.round((have / total) * 100)) : 0}`,
				}),
				h('span', {'aria-hidden': 'true'}, `${have} / ${total}`)
			)
			: null;

		return link(routeTo('sets', lang, set.id), {class: 'set-tile'},
			logo,
			name,
			h('span', {class: 'set-foot'}, h('span', {class: 'set-meta'}, set.id), progress)
		);
	}

	function draw() {
		if (!series) {
			return;
		}

		const query = search.value.trim().toLowerCase();
		const typed = (set) => !query || set.name.toLowerCase().includes(query) || set.id.toLowerCase().includes(query) || (set.code && set.code.toLowerCase().includes(query));
		const every = series.flatMap((serie) => serie.sets);
		// Words in any order, then the closest spelling, when no set has the
		// text as typed (js/search-match.js).
		const left = new Set(every.some(typed) ? every.filter(typed) : findByText(every, query, (set) => `${set.name} ${set.code || ''} ${set.id}`));
		const matches = (set) => left.has(set);
		let groups;

		if (sort.value === 'name') {
			// One flat list: a series heading means little in name order.
			const all = series.flatMap((serie) => serie.sets).filter(matches);
			const collator = new Intl.Collator(lang, {numeric: true, sensitivity: 'base'});

			groups = all.length ? [{name: null, sets: all.sort((a, b) => collator.compare(a.name, b.name))}] : [];
		}
		else {
			groups = orderSeries(series, sort.value)
				.map((serie) => ({...serie, sets: serie.sets.filter(matches)}))
				.filter((serie) => serie.sets.length);
		}

		const children = groups.map((serie) =>
			h('section', {class: 'serie'},
				serie.name ? h('h3', null, serie.name) : null,
				h('div', {class: 'set-grid'}, serie.sets.map(setTile))
			)
		);

		if (!groups.length) {
			children.push(h('p', {class: 'muted'}, `No ${languageLabel(lang)} sets match "${search.value.trim()}".`));
		}

		if (lang === 'ko') {
			children.unshift(
				h('div', {class: 'notice'},
					h('p', null, 'Korean sets in this catalog end at the SV5 era. Your Korean copies of newer cards, from Scarlet & Violet on (such as M4 and M6), live under the Japanese sets, which have the same set codes. They count as owned there with Owned: Any language.'),
					h('button', {type: 'button', onclick: () => changeLanguage('ja')}, 'Show Japanese sets')
				)
			);
		}

		list.replaceChildren(...children);
	}

	// Card search (js/card-search.js): after a pause in typing, the cards
	// the box names, shown under the sets. Online it asks TCGdex; offline,
	// or when TCGdex fails, it looks through the sets saved on this phone.
	function findCards() {
		clearTimeout(cardTimer);

		const run = ++cardRun;
		const sets = (series || []).flatMap((serie) => serie.sets).map((set) => ({catalog: catalogFor(lang), code: set.code, id: set.id}));
		const query = parseCardQuery(search.value, sets);

		if (!query) {
			cardResults.replaceChildren();

			return;
		}

		const say = (text) => h('p', {class: 'muted', id: 'sets-card-status'}, text);

		cardResults.replaceChildren(h('h3', null, 'Cards'), say('Searching cards...'));
		cardTimer = setTimeout(async () => {
			const tables = loadedSpeciesNames(() => alive && run === cardRun && query.name && speciesTables && findCards());
			const offline = async () => searchSaved(query, await savedCatalog(), {tables, viewing: lang});
			let found;
			let fromPhone = !navigator.onLine;

			try {
				found = fromPhone ? await offline() : await searchOnline(query, {graphql, tables, viewing: lang});
			}
			catch {
				fromPhone = true;
				found = await offline();
			}

			const catalogs = [...new Set(found.results.map((card) => card.catalog))];
			const entries = member ? await memberCards(member.userId).catch(() => []) : null;
			const owned = new Map();

			resultRecords = member ? await memberRecords(member.userId).catch(() => []) : null;

			for (const catalog of catalogs) {
				owned.set(catalog, entries ? ownedFrom(entries, catalog) : await ownedIn(catalog).catch(() => new Map()));
			}

			if (!alive || run !== cardRun) {
				return;
			}

			const where = fromPhone ? ' saved on this phone' : '';
			const note = found.narrow
				? 'Add a name or a number to search promo or full art cards.'
				: !found.results.length
				? `No cards${where} match "${search.value.trim()}".`
				: found.more ? `Showing the first ${found.results.length} cards${where}. Add a name, number, or set code to narrow it.` : `${cardsText(found.results.length)}${where}.`;
			const groups = new Map();

			for (const card of found.results) {
				const key = `${card.catalog}|${card.setId}`;

				if (!groups.has(key)) {
					groups.set(key, {cards: [], name: card.setName || card.setId});
				}

				groups.get(key).cards.push(card);
			}

			resultTiles = new Map();
			cardResults.replaceChildren(
				h('h3', null, 'Cards'),
				say(note),
				...[...groups.values()].map((group) => h('section', {class: 'serie'},
					h('h4', null, group.name),
					h('div', {class: 'card-grid'}, group.cards.map((card) => resultTile(card, owned.get(card.catalog).get(card.id), run)))
				))
			);
		}, 300);
	}

	// The card search's tiles drawn last, by card ("catalog~card_id"), and
	// a family member's card records while their lens is on (null for the
	// person's own), so a new photo or pin redraws only its tiles.
	let resultTiles = new Map();
	let resultRecords = null;

	const imageOptions = () => (member ? {family: false, records: resultRecords || []} : {});

	// One print's tile, as the set view draws it: owned copies show their
	// language flags, count, and the Owned mark; an Asian print its flag.
	function resultTile(card, mine, run) {
		const names = namesFor({lang: card.lang, name: card.name}, () => alive && run === cardRun && speciesTables && findCards());
		const info = {name: mainName(names), number: card.localId, setName: card.setName};
		// The card's main image, as My Cards picks it: the owned copies'
		// photos and pin, or the card's record at zero copies.
		const target = mine ? mine.entries : {catalog: card.catalog, card_id: card.id, language: card.lang};
		const official = cardImage(card.image, 'low');
		// A card nobody owns shows HOLO when holo is its only printing
		// (js/tile.js printFinish), which a card on offer is checked against.
		let art = {finish: printFinish(card), info, languages: card.catalog === 'international' ? [] : [card.lang], src: tileSrc(target, official, imageOptions()), viewing: lang};
		let status = null;

		if (mine) {
			const languages = [...mine.byLanguage.entries()].sort((a, b) => b[1] - a[1]).map(([code]) => code);

			art = {...art, count: mine.total, finish: groupFinish(mine.entries), languages, status: 'owned'};
			status = mine.byLanguage.has(lang) ? 'Owned' : `Owned in ${languages.map(languageChip).join(', ')}`;
		}

		const node = withMainPhoto(cardTile({
			art,
			className: mine ? 'owned' : 'unowned',
			meta: [`#${card.localId}`, status ? h('span', {class: 'owned-text'}, ` · ${status}`) : null],
			names: tileNames(names, card.lang),
			route: routeTo('cards', card.lang, card.id),
		}), target, official, (src) => cardArt(info, src, {decorative: true}), imageOptions());
		const key = imageCardKey({card_id: card.id, catalog: card.catalog});

		if (run === cardRun) {
			resultTiles.set(key, [...(resultTiles.get(key) || []).filter((item) => item.node.isConnected), {card, mine, node, run}]);
		}

		return node;
	}

	// A photo or pin changed, or a twin: the result tiles of those cards
	// are drawn again in place.
	function resultImagesChanged(cards) {
		if (!alive) {
			return;
		}

		for (const [key, tiles] of resultTiles) {
			if (cards && !cards.has(key)) {
				continue;
			}

			resultTiles.set(key, tiles.filter((item) => item.node.isConnected).map((item) => {
				const next = resultTile(item.card, item.mine, -1);

				item.node.replaceWith(next);

				return {...item, node: next};
			}));
		}
	}

	async function load() {
		const wanted = lang;

		series = null;
		list.replaceChildren(h('div', {class: 'set-grid'}, Array.from({length: 8}, () => h('div', {class: 'set-tile skeleton', 'aria-hidden': 'true'}, h('div', {class: 'logo loading'})))));

		try {
			const result = await setList(wanted, (fresh) => {
				if (alive && lang === wanted) {
					series = fresh;
					draw();
				}
			});

			if (!alive || lang !== wanted) {
				return;
			}

			series = result.data;
			draw();
		}
		catch (err) {
			if (alive && lang === wanted) {
				list.replaceChildren(loadFailure(err, `The ${languageLabel(wanted)} set list`, load));
			}
		}
	}

	root.append(
		// For a screen reader, so the series' h3s sit under a heading of
		// their own (accessibility audit, 2026-11-20: h1 to h3); the Sets
		// tab names the screen.
		h('h2', {class: 'visually-hidden'}, 'Sets'),
		h('div', {class: 'toolbar'},
			h('div', {class: 'toolbar-row'},
				h('label', {class: 'viewing', for: 'viewing'}, h('span', null, 'Viewing:'), h('span', {class: 'select-wrap'}, select)),
				h('span', {class: 'select-wrap sort-wrap'}, sort)
			),
			ownedRow,
			search
		),
		memberNote,
		list,
		cardResults
	);

	(member ? memberCards(member.userId).then(ownedBySetFrom) : ownedBySet())
		.then((sets) => {
			owned = sets;

			if (alive) {
				draw();
			}
		})
		.catch((err) => {
			// Rings stay at zero; for a member, the notice says why.
			if (alive && member) {
				memberNote.className = 'notice';
				memberNote.replaceChildren(h('p', null, memberProblem(member, err)));
				memberNote.hidden = false;
			}
		});

	load();

	// The search's tiles follow a new photo or pin, and a twin; a family
	// member's records do not change while the screen is open.
	const stopImages = onImagesChange(resultImagesChanged, {records: !member});

	return () => {
		alive = false;
		stopImages();
	};
}

// ------------------------------------------------------ set detail view

export function setView(root, {lang, setId}) {
	let alive = true;
	// A family member's copies while their lens is on.
	const member = lensMember();

	const back = link('sets', {class: 'back'}, backWords('All sets'));
	const title = h('h2', null, setId);
	const meta = h('p', {class: 'muted'});
	const note = h('div', {hidden: true});
	const problem = h('div');
	const grid = h('div', {class: 'card-grid'});
	// The value of the copies owned from this set, on demand: a small Value
	// button opens the sheet (js/value-sheet.js), never a big box.
	const stats = h('div', {class: 'set-stats', id: 'set-stats'});

	let owned = new Map();
	let shown = null;
	// The set's cards with their printings ({cardId: record}, js/catalog.js
	// setCards), for the HOLO corner of a card nobody owns. Null until they
	// arrive, or when they cannot (offline and never loaded): those tiles
	// then show no finish.
	let prints = null;
	let printsFor = null;
	let show = readChoice(SET_FILTER_KEY, SET_FILTERS.map((option) => option.value), 'all');
	// A card counts as owned when a copy is in the set's language, or with
	// Owned: Any language on the Sets tab, in any (DESIGN.md section 3).
	// The Value sheet and the tiles' pictures still take every copy.
	const anyLanguage = setsOwnedIn() === 'any';
	const counted = (cardId) => {
		const item = owned.get(cardId);

		return item && (anyLanguage || item.byLanguage.has(lang)) ? item : null;
	};
	// A family member's card records while their lens is on, whose photos
	// and pin their tiles show; null for the person's own.
	let records = null;
	const imageOptions = () => (member ? {family: false, records: records || []} : {});
	// The copies owned from the set, for the Value sheet.
	let statsEntries = [];
	let statsSet = null;

	const valueOpen = valueButton({
		entries: () => statsEntries,
		id: 'set-value',
		label: () => `${member ? `${memberLabel(member)}'s` : 'your'} cards from ${statsSet ? statsSet.name : setId}`,
	});

	// The button shows only while some copies from the set are owned.
	function drawStats(set, cards) {
		statsSet = set;
		statsEntries = cards.filter((card) => owned.has(card.id)).flatMap((card) => owned.get(card.id).entries);

		if (!statsEntries.length) {
			stats.replaceChildren();
		}
		else if (!stats.contains(valueOpen)) {
			stats.replaceChildren(valueOpen);
		}
	}

	const filter = h('div', {'aria-label': 'Show', class: 'segmented', role: 'radiogroup'},
		SET_FILTERS.map(({label, value}) => h('label', null,
			h('input', {checked: value === show, name: 'set-filter', onchange: () => {
				show = value;
				saveChoice(SET_FILTER_KEY, value);

				if (shown) {
					draw(...shown);
				}
			}, type: 'radio', value}),
			h('span', {'data-label': label}, label)
		))
	);

	// What the tiles drawn last took from international twins (js/twins.js),
	// so a twin found or answered while the set is open redraws it only
	// when a tile here would change.
	let twinsDrawn = '';
	const twinItem = (card, cardLang) => ({card_id: card.id, catalog: catalogFor(cardLang)});
	// A card with no image of its own borrows its twin's, as on its page
	// and in My Cards; a Trainer or Energy with no English name, its name.
	const twinParts = (card, cardLang) => {
		const item = twinItem(card, cardLang);

		return {name: twinName(item), src: card.image ? null : (twinSlides(item, {size: 'low'})[0] || {}).src || null};
	};
	const twinsOf = (cards, cardLang) => cards.map((card) => {
		const {name, src} = twinParts(card, cardLang);

		return name || src ? `${card.id}:${name || ''}:${src || ''}` : '';
	}).filter(Boolean).join('|');

	function twinsChanged(key) {
		if (!alive || !shown) {
			return;
		}

		const [, cards, cardLang] = shown;

		if (key && !cards.some((card) => twinKey(twinItem(card, cardLang)) === key)) {
			return;
		}

		if (twinsOf(cards, cardLang) !== twinsDrawn) {
			draw(...shown);
		}
	}

	const stopTwins = onTwinsChange(twinsChanged);

	function draw(set, cards, cardLang) {
		shown = [set, cards, cardLang];
		twinsDrawn = twinsOf(cards, cardLang);

		const redraw = () => alive && shown && draw(...shown);

		const total = set.cardCount && (set.cardCount.total ?? set.cardCount.official);

		title.textContent = set.name;
		document.title = `${set.name} | Card Tracker`;
		meta.textContent = [set.id, set.serie && set.serie.name, typeof total === 'number' ? cardsText(total) : null, languageLabel(lang)]
			.filter(Boolean)
			.join(' · ');

		if (!cards.length) {
			// TCGdex lists many Chinese sets with no cards (49 of 57 Simplified
			// and 15 of 98 Traditional, checked 2026-12-09), so this page is the
			// one place a card of the set could be added from: a hand-made card
			// (js/custom-card-view.js) with the set and language filled in, and
			// the set code that links it once TCGdex lists the card (Eric,
			// 2026-12-09). Never under a member's lens.
			grid.replaceChildren(
				h('p', {class: 'muted grid-wide'}, `TCGdex lists no cards for this set in ${languageLabel(lang)}.`),
				member ? null : h('p', {class: 'grid-wide'}, h('button', {class: 'button set-hand-add', id: 'set-hand-add', onclick: () => openCustomCardSheet({
					prefill: {language: lang, setCode: set.id, setName: set.name},
				}), type: 'button'}, 'Add a card by hand'))
			);
			offerCardList([], set.name);

			return;
		}

		const sorted = [...cards].sort((a, b) => compareNumbers(a.localId, b.localId));

		const have = sorted.filter((card) => counted(card.id)).length;

		meta.textContent += ` · ${have} / ${sorted.length} owned${anyLanguage ? ' in any language' : ''}`;
		segmentCounts(filter, {all: sorted.length, missing: sorted.length - have, owned: have});
		drawStats(set, sorted);

		const visible = sorted.filter((card) => show === 'all' || (show === 'owned') === Boolean(counted(card.id)));

		if (!visible.length) {
			const where = anyLanguage ? '' : ` in ${languageLabel(lang)}`;
			const none = member ? `${memberLabel(member)} has no cards from this set${where}.` : `No cards from this set${where} are saved yet.`;

			grid.replaceChildren(h('p', {class: 'muted grid-wide'}, show === 'owned' ? none : 'Every card in this set is owned.'));
			offerCardList([], set.name);

			return;
		}

		const tiles = visible.map((card) => {
			const twin = twinParts(card, cardLang);
			const plain = namesFor({lang: cardLang, name: card.name}, redraw);
			const names = plain.english || !twin.name ? plain : {...plain, english: twin.name};
			const info = {name: mainName(names), number: card.localId, setName: set.name};
			const mine = counted(card.id);
			const copies = owned.get(card.id);
			const route = routeTo('cards', cardLang, card.id);
			// The card's main image, as My Cards picks it: the official image,
			// the twin, or the photos and pin of the copies, in any language,
			// or of the card's record at zero copies.
			const target = copies && copies.entries.length ? copies.entries : {catalog: catalogFor(cardLang), card_id: card.id, language: cardLang};
			const official = cardImage(card.image, 'low');
			let art = {finish: mine ? null : printFinish(prints && prints[card.id]), info, src: tileSrc(target, official, imageOptions())};
			let status = null;

			if (mine) {
				const languages = [...mine.byLanguage.entries()].sort((a, b) => b[1] - a[1]).map(([code]) => code);
				// The count is for the language the corner flag names: the
				// viewing language when a copy is in it, else the only other.
				const count = mine.byLanguage.has(lang)
					? mine.byLanguage.get(lang)
					: languages.length === 1 ? mine.total : 0;

				// Owned: a check in a yellow disc and full color, plus the
				// words in the meta line. Never the danger red.
				art = {...art, count, finish: mine.entries.length ? groupFinish(mine.entries) : null, languages, status: 'owned', viewing: lang};

				// "Owned in PT" when no copy is in the language being viewed
				// (DESIGN.md section 3).
				status = mine.byLanguage.has(lang) ? 'Owned' : `Owned in ${languages.map(languageChip).join(', ')}`;
			}

			return {
				node: withMainPhoto(cardTile({
					art,
					className: mine ? 'owned' : 'unowned',
					meta: [`#${card.localId}`, status ? h('span', {class: 'owned-text'}, ` · ${status}`) : ' · Missing'],
					names: tileNames(names, cardLang),
					route,
				}), target, official, (src) => cardArt(info, src, {decorative: true}), imageOptions()),
				route,
			};
		});

		grid.replaceChildren(...tiles.map((tile) => tile.node));
		offerCardList(tiles.map((tile) => tile.route), set.name);
	}

	// Asks once per catalog for the set's printings, after the tiles are
	// drawn, and draws them again when they arrive. A failure leaves the
	// tiles as they are.
	function loadPrints(cardLang) {
		const catalog = catalogFor(cardLang);

		if (printsFor === catalog) {
			return;
		}

		printsFor = catalog;

		const take = (data) => {
			if (alive && printsFor === catalog) {
				prints = data;

				if (shown) {
					draw(...shown);
				}
			}
		};

		setCards(catalog, setId, take).then(({data}) => take(data), () => {});
	}

	async function load() {
		note.hidden = true;
		problem.replaceChildren();
		grid.replaceChildren(...skeletonTiles(12));

		try {
			// Hand-made prints of the set's cards count too (a Chinese copy
			// added from a 30th Celebration card, js/custom-card.js).
			const memberEntries = member ? await memberCards(member.userId) : null;
			const catalog = catalogFor(lang);

			owned = withHandPrints(memberEntries ? ownedFrom(memberEntries, catalog) : await ownedIn(catalog), memberEntries || await listCards(), catalog);
			records = member ? await memberRecords(member.userId).catch(() => []) : null;
		}
		catch (err) {
			owned = new Map();

			if (member && alive) {
				problem.replaceChildren(h('div', {class: 'notice', id: 'set-member-note'}, h('p', null, memberProblem(member, err))));
			}
		}

		try {
			const {data: set} = await setDetail(lang, setId, (fresh) => {
				if (alive && (fresh.cards || []).length) {
					draw(fresh, fresh.cards, lang);
				}
			});

			if (!alive) {
				return;
			}

			const cards = set.cards || [];

			if (!cards.length && FALLS_BACK_TO_ENGLISH.has(lang)) {
				const {data: english} = await setDetail('en', setId);

				if (!alive) {
					return;
				}

				note.replaceChildren(h('p', null, `No ${languageLabel(lang)} list for this set. Showing English.`));
				note.className = 'notice';
				note.hidden = false;
				draw(set, english.cards || [], 'en');
				loadPrints('en');

				return;
			}

			draw(set, cards, lang);
			loadPrints(lang);
		}
		catch (err) {
			if (alive) {
				grid.replaceChildren();
				problem.replaceChildren(loadFailure(err, 'This set', load));
			}
		}
	}

	// "Make this a goal" (js/goals-view.js), for your own cards only.
	const goal = member ? null : setGoalControl({lang, nameOf: () => (shown ? shown[0].name : null), setId});

	// The goal link and Value side by side (design review 2, 2026-11-20).
	// And Print checklist (js/checklist-print-view.js), the set picked.
	const printRoute = checklistRoute(`set:${lang}:${setId}`);
	const printLink = h('a', {class: 'button small cl-entry', 'data-link': printRoute, href: `${BASE}${printRoute}`, id: 'set-print'}, 'Print checklist');
	const tools = goal ? h('div', {class: 'set-tools', id: 'set-tools'}, goal, stats, printLink) : stats;

	root.append(...[back, title, meta, tools, filter, note, problem, grid].filter(Boolean));
	load();

	// The twins saved on this phone load once a session; tiles drawn before
	// they are in are drawn again only when a twin changes one.
	loadTwins().then(() => twinsChanged(null), () => {});

	// A new photo or pin of a card in the set draws the set again (the
	// twins are followed above); a family member's do not change while it
	// is open.
	const stopImages = member ? () => {} : onImagesChange((cards) => {
		if (alive && shown && (!cards || shown[1].some((card) => cards.has(imageCardKey({card_id: card.id, catalog: catalogFor(shown[2])}))))) {
			draw(...shown);
		}
	}, {twins: false});

	return () => {
		alive = false;
		stopTwins();
		stopImages();
	};
}

// ----------------------------------------------------- card detail view

// A copy's place on its row, short: "Kanto 151 p1 #6" (js/copy-sheet.js
// placeText says it in words). In an automatic binder, a copy its pocket
// does not show is one of the pocket's other versions, and says so.
const shortPlace = (where) => `${where.binder_name} p${where.page} #${where.position}${where.other ? ' (other version)' : ''}`;
const longPlace = (where) => `${placeText(where)}${where.other ? ' (other version)' : ''}`;

const VARIANT_TYPES = {holo: 'Holo', normal: 'Normal', reverse: 'Reverse holo'};

const FOILS = {masterball: 'Master Ball pattern', pokeball: 'Poké Ball pattern'};
const STAMPS = {'1st-edition': '1st Edition stamp'};

// TCGdex writes some Portuguese records' variant fields in Portuguese
// ("Padrão", "Poké Bola", "Logo da coleção") where the English record of the
// same variantId has its English value (checked against TCGdex on
// 2026-10-02, sv03.5-001 and sv08.5-001). Known words are read as the English
// value, so finishes are named as on English pages; the size is named by
// js/prices.js sizeName, which never names the standard size.
const TCGDEX_WORDS = {
	foil: {'master bola': 'masterball', 'poké bola': 'pokeball', 'poke bola': 'pokeball'},
	stamp: {'logo da coleção': 'set-logo', 'logo da colecao': 'set-logo'},
};

const inEnglish = (kind, value) => TCGDEX_WORDS[kind][String(value).trim().toLowerCase()] || value;

const sentence = (text) => {
	// "1999-2000-copyright" becomes "1999-2000 copyright".
	const words = String(text).replace(/_+/g, ' ').replace(/-(?=\D)|(?<=\D)-/g, ' ');

	return words.charAt(0).toUpperCase() + words.slice(1);
};

function variantText(printing, cardId) {
	const variant = printedVariant(printing, cardId);
	const parts = [VARIANT_TYPES[String(variant.type).toLowerCase()] || sentence(variant.type || 'Unknown')];

	if (variant.subtype) {
		parts.push(sentence(variant.subtype));
	}

	if (variant.foil) {
		const foil = inEnglish('foil', variant.foil);

		parts.push(FOILS[foil] || `${sentence(foil)} foil`);
	}

	for (const raw of variant.stamp || []) {
		const stamp = inEnglish('stamp', raw);

		parts.push(STAMPS[stamp] || `${sentence(stamp)} stamp`);
	}

	const size = sizeName(variant);

	if (size) {
		parts.push(size);
	}

	return parts.join(', ');
}

// The finish select's options for a card: each variant TCGdex gives an ID,
// with the variant itself, so the sheet can tell which plain finishes the
// list lacks (js/copy-sheet.js finishOptions). TCGdex's "generated"
// placeholder names no printing, so it is never offered (hasRealId).
export const finishChoices = (variants, cardId) => variants
	.filter(hasRealId)
	.map((variant) => ({label: variantText(variant, cardId), value: variant.variantId, variant}));

// What one copy's finish is called on a row: the card page's Your copies
// and Check spares (js/spare-check-view.js). variants: the card's
// variants_detailed; offline: true when they could not be read, so a
// variant ID the list lacks says so rather than "No finish set".
export function copyFinishName(entry, variants, offline = false) {
	const variant = (variants || []).find((item) => item.variantId && item.variantId === entry.variant_id);

	if (variant) {
		return variantText(variant, entry.card_id);
	}

	if (entry.variant_id && offline) {
		return 'Finish (catalog offline)';
	}

	if (!entry.finish_raw) {
		return 'No finish set';
	}

	// The word monprice gave, never matched; or a finish picked in the
	// sheet that the catalog does not list (Eric, 2026-11-18), named as
	// the sheet names it. The import key keeps monprice's word.
	const imported = String(entry.import_key || '').split('|')[3];

	return entry.import_key && imported === entry.finish_raw
		? `${finishLabel(entry.finish_raw)} (from monprice, finish not matched)`
		: `${finishLabel(entry.finish_raw)} (not in the catalog)`;
}

export function cardView(root, {lang, cardId}) {
	// A hand-made card has no catalog record: its own page
	// (js/custom-card-view.js), told by its id ("hand_...").
	if (isCustomId(cardId)) {
		return customCardView(root, {cardId});
	}

	let alive = true;

	// Opened from a list, the card keeps it: a position line, edge arrows,
	// and swiping move through it (js/card-swipe.js).
	const route = routeTo('cards', lang, cardId);

	restoreCardList();

	const position = cardPosition(route);
	const swipe = cardSwipe(root, route);
	// A family member's card is read only and shows their copies: no copy
	// sheets, no Add, no photos to add or pin, no Liga form
	// (plans/design-review.md, "Family Read-Only Mode"). Add to wishlist
	// stays, since it writes only to your own wishlist.
	const member = lensMember();
	const photos = member ? memberPhotos(cardId, catalogFor(lang), lang) : cardPhotos({cardId, catalog: catalogFor(lang), language: lang});
	// A Japanese print's international twin: its image joins the carousel,
	// its English name leads for a Trainer or Energy, and the picker asks
	// when the matcher was unsure (js/twins.js, js/twins-view.js).
	const twinItem = {card_id: cardId, catalog: catalogFor(lang)};
	const twin = twinConfirm({cardId, catalog: catalogFor(lang)});
	const twinShown = () => JSON.stringify([twinSlides(twinItem), twinName(twinItem)]);
	let twinDrawn = null;
	const twinChanged = (key) => alive && current && (!key || key === twinKey(twinItem)) && twinShown() !== twinDrawn && draw(current);
	const stopTwins = onTwinsChange(twinChanged);
	const readOnly = Boolean(member);
	// Whose copies the section names.
	const whose = () => (member ? `${memberLabel(member)}'s` : 'Your');
	// At least 48 px wide, like its height, however short the label ("‹ 151").
	const back = link('sets', {class: 'back', style: 'min-width: 48px'}, backWords(position && position.label ? position.label : 'Back'));
	const body = h('div', {class: 'card-detail'},
		h('div', {class: 'card-hero'}, h('div', {class: 'art loading hero-art', 'aria-hidden': 'true'}))
	);

	back.addEventListener('click', (event) => {
		// Return to the grid the card was opened from, which may be another
		// language when a set fell back to English.
		if (history.state && history.state.inApp) {
			event.preventDefault();
			event.stopPropagation();
			history.back();
		}
	});

	// One fact, its label over its value, in a div of its own (dl allows
	// it) so the short ones can sit side by side: pair marks Number and
	// Rarity, which share a line where the column is wide enough.
	function row(label, value, {pair = false} = {}) {
		return value ? h('div', {class: pair ? 'fact fact-pair' : 'fact'}, h('dt', null, label), h('dd', null, value)) : null;
	}

	// The set's name, opening the set's page in this card's catalog and
	// language, as Back and the Sets tab open it.
	function setLink(set, setName) {
		if (!setName || !set.id) {
			return setName;
		}

		return link(routeTo('sets', lang, set.id), {class: 'fact-link', id: 'card-set-link'}, setName);
	}

	// Every card of each Pokémon the card shows (Eric, 2026-11-09), one link
	// per Pokédex number, so a TAG TEAM card has two, on a line of their own
	// across the foot of the hero, under the art and the facts: in the facts
	// column they pushed Ver na Liga below the first screen at 360 x 740
	// (Q-04). The link says what it opens, so it needs no label. It opens
	// the screen on this card's language, whose flag is pressed there
	// (pokemon/<dex>/<language>). Each names the Pokémon as that screen's
	// title does (nameOf): the species' English name from the names the
	// phone keeps (js/checklists.js speciesNames, read once per device),
	// else "Pokémon #039", while they load or when they never come. Their
	// arrival rewrites the links' text alone, not the page. Your own card
	// page only: the screen shows your own cards, so it ends a family
	// member's lens, and Back would then show this card with your copies
	// rather than theirs.
	let pokemonShown = [];

	const pokemonLabel = (n) => `Every ${nameOf(speciesTables && speciesTables.en, n)} card`;

	function relabelPokemon() {
		if (alive) {
			pokemonShown.forEach(({anchor, n}) => {
				anchor.textContent = pokemonLabel(n);
				// Kept to one line under the art (style.css): the whole name
				// on a long press or hover.
				anchor.title = anchor.textContent;
			});
		}
	}

	function pokemonLinks(card) {
		const numbers = member ? [] : cardDexIds(card);

		pokemonShown = numbers.map((n) => ({anchor: link(pokemonCardsRoute(n, lang), {class: 'fact-link', 'data-dex': n, id: `card-pokemon-${n}`}), n}));

		if (!numbers.length) {
			return null;
		}

		loadedSpeciesNames(relabelPokemon);
		relabelPokemon();

		return h('div', {class: 'hero-pokemon', id: 'card-pokemon'}, pokemonShown.map(({anchor}) => anchor));
	}

	// The names the source gave the owner's copies, when every copy of this
	// card is one the catalog has no names for in its language (a Korean
	// copy on a Japanese record). Null shows the catalog's names.
	let source = null;

	// The catalog's error while card detail shows what the phone knows
	// instead (Q-07), else null.
	let unreachable = null;

	function draw(card, failure = null) {
		current = card;
		unreachable = failure;
		render(card);
		twin.check(card);
		drawCopies(card, Array.isArray(card.variants_detailed) ? card.variants_detailed : []);
		drawLiga(card);
	}

	// The names shown: English first for an Asian print, in the language the
	// name is written in (a Korean copy's own name on a Japanese record).
	const nameLang = () => (source && source.language) || lang;
	const shownNames = (card) => withTwinName(namesFor({
		category: card.category || null,
		dexId: card.dexId || null,
		lang: nameLang(),
		name: (source && source.name) || card.name,
	}, redrawNames), twinItem);

	let current = null;

	function redrawNames() {
		if (alive && current) {
			draw(current);
		}
	}

	function render(card) {
		const set = card.set || {};
		const official = set.cardCount && set.cardCount.official;
		const number = official ? `${card.localId} / ${official}` : card.localId;
		const names = shownNames(card);
		const name = mainName(names);
		const below = originalLine(names);
		const region = card.category === 'Trainer' || card.category === 'Energy' ? '' : regionTag(card.dexId, [card.name, name, below]);
		const setName = (source && source.setName) || set.name;
		const info = {name, number: card.localId, setName};
		const variants = Array.isArray(card.variants_detailed) ? card.variants_detailed : null;
		const twins = twinSlides(twinItem);

		twinDrawn = twinShown();
		shareInfo = {name, number, setName, stem: cardFileStem(info)};
		document.title = `${name} | Card Tracker`;

		if (set.id) {
			back.href = BASE + routeTo('sets', lang, set.id);
			back.dataset.link = routeTo('sets', lang, set.id);

			if (!position || !position.label) {
				back.replaceChildren(...backWords(set.name || set.id));
			}
		}

		// The art beside the facts, at about 45 percent of the width, then
		// Your copies and Ver na Liga, so all of them are on the first screen
		// at 360 x 740; the Liga price form and the US and EU markets come
		// after (plans/design-review.md section 3, "Card Detail"; Q-04).
		// replaceChildren prints a null argument as "null", so the optional
		// sections are filtered out when there are none.
		body.replaceChildren(...[
			unreachable ? unreachableNotice(unreachable) : null,
			h('div', {class: 'card-hero'},
				h('div', {class: 'hero-art'}, photos.show({art: cardArt, info, official: cardImage(card.image, 'high'), twins})),
				h('div', {class: 'hero-facts'},
					h('h2', {lang: names.english ? null : htmlLang(nameLang())}, name,
						// The space before the region stays outside it, so a long
						// name wraps there rather than carry its last word ("GX")
						// onto a line of its own.
						region ? [' ', h('span', {class: 'name-region', lang: 'en'}, `(${region})`)] : null),
					below ? h('p', {class: 'name-original', lang: htmlLang(nameLang())}, below) : null,
					h('dl', {class: 'facts'},
						row('Set', setLink(set, setName)),
						row('Number', number, {pair: true}),
						row('Rarity', card.rarity, {pair: true}),
						row('Illustrator', card.illustrator && !member ? artistLink(card.illustrator) : card.illustrator),
						row('Catalog', languageLabel(lang)),
						glance
					)
				),
				pokemonLinks(card)
			),
			twin.element,
			copies,
			ligaRow,
			collectSlot,
			priceSlot,
			variants && variants.length
				? h('section', {class: 'variants-section'},
					h('h3', null, 'Variants'),
					h('ul', {class: 'variants'}, variants.map((variant) => h('li', null, variantText(variant, cardId))))
				)
				: null,
		].filter(Boolean));
	}

	// Shown while TCGdex fails: what follows is the phone's saved record.
	function unreachableNotice(err) {
		return h('div', {class: 'notice card-unreachable', id: 'card-unreachable', role: 'status'},
			h('div', {class: 'card-unreachable-text'},
				h('p', null, 'The card catalog is not answering. This is what the phone has saved.'),
				h('p', {class: 'card-unreachable-why'}, err && err.message ? err.message : errorText(err))
			),
			h('button', {class: 'small', id: 'card-retry', onclick: load, type: 'button'}, 'Try again')
		);
	}

	const copies = h('section', {'aria-labelledby': 'copies-title', class: 'copies', hidden: true});

	// How your copies of this card came and went (js/moves.js cardHistory):
	// "Left: sold for R$ 30,50 to Ana, 3 Nov", each line opening History,
	// at the end of Your copies. Yours only: a family member's moves are not
	// shown.
	const movesSlot = h('div', {class: 'card-moves', hidden: true, id: 'card-moves'});
	let movesRun = 0;

	async function drawMoves() {
		const run = ++movesRun;

		if (readOnly) {
			movesSlot.hidden = true;

			return;
		}

		const rows = cardHistory(await loadDocument(), {card_id: cardId, catalog: catalogFor(lang)});

		if (run !== movesRun || !alive) {
			return;
		}

		movesSlot.hidden = !rows.length;
		movesSlot.replaceChildren(...rows.map((row) => {
			const languages = [...new Set(row.entries.map((entry) => entry.language).filter(Boolean))].map(languageName).join(', ');
			const copiesText = row.entries.length > 1 ? `${row.entries.length} copies` : null;
			const extra = [copiesText, languages].filter(Boolean).join(', ');

			return h('a', {class: `card-move-line card-move-${row.side}`, 'data-link': 'trades', 'data-move': row.move.id, href: `${BASE}trades`}, `${historyLine(row)}${extra ? ` (${extra})` : ''}`);
		}));
	}

	// Trade or sale (was "Sell or trade"): Log a trade or sale with this
	// card's copy, or, with several, this card's copies to pick from
	// (js/moves-view.js).
	function moveButton(live) {
		return h('button', {class: 'small', id: 'card-move', onclick: () => {
			setPendingMove(live.length === 1 ? {out: [live[0].id]} : {card: {card_id: cardId, catalog: catalogFor(lang)}});
			go('trades/new');
		}, type: 'button'}, 'Trade or sale');
	}

	// Share (2026-11-19, from a survey of other collection apps: Eric sends
	// cards to his family on WhatsApp): a picture of the card, its main
	// image with its name, set, number, and the copies in each language and
	// finish, handed to the phone's share sheet, or downloaded on a computer
	// (js/share-image.js, read only when tapped). On every card page, a
	// family member's and one with no copy too, at the end of the row under
	// Ver na Liga.
	let shareInfo = null;

	function shareButton() {
		return h('button', {class: 'small share-open', id: 'card-share', onclick: (event) => shareCard(event.currentTarget), type: 'button'}, 'Share');
	}

	// What one copy's finish says on the picture: nothing when it is not set.
	function shareFinish(entry, variants) {
		const text = finishName(entry, variants);

		return text === 'No finish set' || text === 'Finish (catalog offline)' ? null : text;
	}

	async function shareCard(button) {
		if (!current || !shareInfo || button.disabled) {
			return;
		}

		const variants = Array.isArray(current.variants_detailed) ? current.variants_detailed : [];
		const count = owned.length;

		button.disabled = true;
		button.textContent = 'Making the image';

		try {
			const share = await import('./share-image.js');

			await share.shareCard({
				copies: share.copyLines(owned.map((entry) => ({finish: shareFinish(entry, variants), language: languageName(entry.language)}))),
				copiesTitle: count ? `${member ? `${memberLabel(member)}'s` : 'My'} ${count === 1 ? 'copy' : `copies (${count})`}` : null,
				// At zero copies, the catalog's language stands in for theirs.
				details: [[shareInfo.setName, shareInfo.number].filter(Boolean).join(' · '), count ? null : languageLabel(lang)],
				name: shareInfo.name,
				stem: shareInfo.stem,
			}, {notify: toast, picture: () => photos.mainPicture()});
		}
		catch (err) {
			toast(`The image was not made. ${errorText(err)}`);
		}
		finally {
			button.disabled = false;
			button.textContent = 'Share';
		}
	}

	// Ver na Liga, or why there is none, right under Your copies, with Add
	// to wishlist beside it.
	const ligaRow = h('div', {class: 'card-liga', hidden: true, id: 'card-liga'});
	const collectSlot = h('div', {class: 'copies-collect-row', hidden: true});

	// The price, full width under Ver na Liga (js/price-view.js): the Liga
	// price the person typed in and its form, then the US and EU references.
	// The section's own Ver na Liga is left out (withLiga), since the button
	// above stands for it.
	const priceSlot = h('div', {class: 'price-slot', id: 'card-price'});
	// The price at a glance, last in the facts beside the art (design review,
	// 2026-11-19: at 360 x 740 the Price section starts below the first
	// screen, under Your copies and Ver na Liga, which stay where they are):
	// the first market row the section shows, in reais, and a line under it,
	// as a button down to the section. Drawn from the section itself after
	// each drawing, so the finish and the rates are always the section's.
	// Its room is kept from the first drawing ("…" until the section is
	// drawn, "No price" when it has none), so nothing under the facts moves
	// while a finger is on its way to it.
	const glance = h('div', {class: 'fact card-glance', id: 'card-glance'},
		h('dt', null, 'Price'),
		h('dd', null, h('span', {'aria-label': 'Reading the price', class: 'price-glance-wait'}, '…')));

	function drawGlance(section) {
		const shown = section.querySelector('.price-markets .price-row:not(.price-row-none)');
		const value = shown && shown.querySelector('.price-value > :first-child');

		if (!value) {
			glance.replaceChildren(h('dt', null, 'Price'), h('dd', null, h('span', {class: 'price-glance-none', id: 'card-glance-none'}, 'No price')));

			return;
		}

		// One short line, so the facts end level with the art: the amount
		// as listed and its date ("US$ 8,00 · 18 Nov"); the market is in the
		// button's name, and its currency says which. A price of another
		// finish says whose, as its row does ("· for Normal"; a review,
		// 2026-11-20: the glance showed it as the copies' own).
		const {amount, date, for: borrowed, source} = shown.dataset;
		const line = [[amount, date].filter(Boolean).join(' · ') || source, borrowed ? `for ${borrowed}` : null].filter(Boolean).join(' · ');

		glance.replaceChildren(
			h('dt', null, 'Price'),
			h('dd', null,
				h('button', {class: 'link-button price-glance', id: 'card-glance-open', onclick: () => {
					const title = priceSlot.querySelector('.price h3');

					priceSlot.scrollIntoView({behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start'});

					if (title) {
						title.focus({preventScroll: true});
					}
				}, type: 'button'}, value.cloneNode(true), h('span', {'aria-hidden': 'true', class: 'price-glance-more'}, ' ›'), h('span', {class: 'price-sr'}, `${source ? `, ${source}` : ''}${borrowed ? `, the price for ${borrowed}` : ''}, see the prices`)),
				line ? h('span', {class: 'price-glance-line', id: 'card-glance-line'}, line) : null));
	}
	// The person's live copies of this card, and the Ver na Liga link once
	// known (null for none).
	let owned = [];
	let ownedKnown = false;
	let ligaHref = null;
	let priceKey = null;

	const copiesKey = (entries) => JSON.stringify(entries.map((entry) => [entry.id, entry.variant_id || null, entry.language, entry.price_manual || null]));

	// The copies' printed language, which picks the copies a Liga price is
	// saved to: the one language they share, else the catalog's when some
	// are in it, else any.
	function priceLanguage() {
		const languages = new Set(owned.map((entry) => entry.language));

		if (!languages.size) {
			return lang;
		}

		return languages.size === 1 ? [...languages][0] : languages.has(lang) ? lang : null;
	}

	// Redrawn when the card record, the copies, or the link change, but never
	// while a field in the panel has focus.
	function drawPrice() {
		// Drawn once the copies are read, so it never flashes "Add a copy"
		// on a card the person owns.
		if (!alive || !current || !ownedKnown) {
			return;
		}

		const key = [current, ligaHref, copiesKey(owned)];

		if (priceKey && priceKey[0] === key[0] && priceKey[1] === key[1] && priceKey[2] === key[2]) {
			return;
		}

		const typing = priceSlot.contains(document.activeElement) && document.activeElement.tagName === 'INPUT';

		if (typing && priceKey && priceKey[0] === key[0] && priceKey[1] === key[1]) {
			return;
		}

		priceKey = key;

		const section = priceSection({
			card: current,
			entries: owned,
			language: priceLanguage(),
			ligaHref,
			onSaved: (entries) => {
				// The section already shows the saved price; only the copies
				// list below it needs the news.
				owned = entries;
				priceKey = [current, ligaHref, copiesKey(owned)];
			},
			onDraw: drawGlance,
			recordLanguage: lang,
			withLiga: false,
			// Nothing of a family member's is ever saved from here.
			save: readOnly ? () => Promise.reject(new Error('A family member\'s cards are view only.')) : undefined,
		});

		priceSlot.replaceChildren(readOnly ? readOnlyPrice(section) : section);
	}

	// Ver na Liga: a link to Liga Pokémon's own search, never a fetch from
	// it (DESIGN.md section 10). Liga matches the English name, so the link is
	// built from TCGdex's English record of the same card, and there is none
	// when that record or the set's official count is not available.
	function setLiga(href) {
		ligaHref = href || null;
		drawPrice();
		drawLigaRow();
	}

	// The wishlist item for this card, any language or finish, once read;
	// undefined until then.
	let wished;
	let wishing = false;

	function ligaControl() {
		if (ligaHref) {
			return h('a', {class: 'button primary liga-link', href: ligaHref, id: 'card-liga-link', rel: 'noopener noreferrer', target: '_blank'},
				// Portuguese words on an English page, said in Portuguese (WCAG
				// 3.1.2; accessibility audit, 2026-11-20).
				h('span', {lang: 'pt-BR'}, 'Ver na Liga'),
				h('span', {'aria-hidden': 'true', class: 'liga-out'}, ' ↗'),
				h('span', {class: 'copies-sr'}, ' (opens Liga Pokémon)')
			);
		}

		const language = priceLanguage();

		return h('p', {class: 'muted liga-none', id: 'card-liga-none'}, !hasLiga(language) ? `No Liga link for ${languageLabel(language)} prints.` : 'No Liga link for this card.');
	}

	// The language a new wish asks for: the catalog's on your own card. On a
	// member's card, the language most of their copies are in, so wanting
	// what they hold asks for that print. The languages counted are the ones
	// the wishlist takes on this catalog (js/wishlist.js languagesFor), so
	// their Korean copies on a Japanese record ask for Korean (v74; Japanese
	// before).
	function wishLanguage() {
		if (!readOnly) {
			return lang;
		}

		const counts = new Map();

		for (const entry of owned) {
			if (entry.language && catalogsOf(entry.language).includes(catalogFor(lang))) {
				counts.set(entry.language, (counts.get(entry.language) || 0) + 1);
			}
		}

		const common = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];

		return common ? common[0] : lang;
	}

	function wishControl() {
		if (wished === undefined) {
			return null;
		}

		if (wished) {
			// Short enough for half the row at 360 px; the language is in the
			// label and the tooltip.
			const which = wished.language ? ` in ${languageName(wished.language)}` : '';

			return link('wishlist', {'aria-label': `On your wishlist${which}. Open the wishlist`, class: 'button wish-on', id: 'card-wished', title: `On your wishlist${which}`},
				h('span', {'aria-hidden': 'true', class: 'wish-check'}, '✓ '),
				'On your wishlist'
			);
		}

		return h('button', {class: 'wish-add', disabled: wishing, id: 'card-wish', onclick: wish, type: 'button'}, 'Add to wishlist');
	}

	async function wish() {
		wishing = true;
		drawLigaRow();

		// Always your own wishlist, on a member's card too: nothing is
		// written to their document.
		const language = wishLanguage();

		try {
			wished = await addToWishlist(cardId, {catalog: catalogFor(lang), language});
			toast(`Added to your wishlist (${languageName(language)}).`);
		}
		catch (err) {
			toast(`Not added to the wishlist. ${errorText(err)}`);
		}
		finally {
			wishing = false;
			drawLigaRow();
			keepFocus('card-wished', 'card-wish');
		}
	}

	async function readWish() {
		try {
			const catalog = catalogFor(lang);
			const items = await listWishlist();

			wished = items.find((item) => item.card_id === cardId && (item.catalog || 'international') === catalog) || null;
		}
		catch {
			wished = null;
		}

		drawLigaRow();
	}

	// Drawn once the copies are read, like the price, so a Korean copy on a
	// Japanese record never flashes the Japanese button.
	function drawLigaRow() {
		if (!alive || !current || !ownedKnown) {
			return;
		}

		ligaRow.replaceChildren(...[ligaControl(), wishControl()].filter(Boolean));
		ligaRow.hidden = false;
	}

	let ligaRun = 0;

	function showLiga(english, card) {
		const set = english.set || card.set || {};
		const href = english.id === cardId
			? ligaUrl({
				localId: english.localId,
				name: english.name,
				official: set.cardCount && set.cardCount.official,
				setId: set.id,
				setName: set.name,
			})
			: null;

		setLiga(href);
	}

	// A Japanese print has its own Liga page under its English name and the
	// Japanese set's number and official total (DESIGN.md section 10,
	// "Languages on Liga"), so it gets the button once an English name is
	// found. Korean and Chinese prints, and a Japanese record shown for
	// Korean copies, get none: whether Liga lists them is unchecked. That
	// holds for a Korean copy the scanner saved with no Korean name as much
	// as for an imported one (Q-30): what counts is the copies' language.
	function showJapaneseLiga(card) {
		const set = card.set || {};
		const names = shownNames(card);
		const href = !source && priceLanguage() === 'ja' && names.english
			? ligaUrl({
				catalog: 'ja',
				localId: card.localId,
				name: names.english,
				official: set.cardCount && set.cardCount.official,
				setId: set.id,
				setName: set.name,
			})
			: null;

		setLiga(href);
	}

	async function drawLiga(card) {
		const run = ++ligaRun;

		if (lang === 'ja') {
			showJapaneseLiga(card);

			return;
		}

		if (catalogFor(lang) !== 'international') {
			setLiga(null);

			return;
		}

		if (lang === 'en') {
			showLiga(card, card);

			return;
		}

		try {
			const {data} = await cardDetail('en', cardId, (fresh) => alive && run === ligaRun && showLiga(fresh, card));

			if (alive && run === ligaRun) {
				showLiga(data, card);
			}
		}
		catch {
			if (alive && run === ligaRun) {
				setLiga(null);
			}
		}
	}

	// What one copy's finish is called on its row (copyFinishName).
	function finishName(entry, variants) {
		return copyFinishName(entry, variants, Boolean(unreachable));
	}

	// The name and number the sheets show under their title.
	function sheetCard(card) {
		const set = card.set || {};
		const official = set.cardCount && set.cardCount.official;

		return {
			id: cardId,
			name: mainName(shownNames(card)),
			number: card.localId ? (official ? `${card.localId} / ${official}` : card.localId) : null,
		};
	}

	function addButton(card, variants) {
		return h('button', {class: 'small copy-add', id: 'copy-add', onclick: () => openAddSheet({
			card: sheetCard(card),
			catalog: catalogFor(lang),
			chinese: chineseByHand(card),
			finishes: finishChoices(variants, cardId),
			lang,
			offline: Boolean(unreachable),
			plain: plainVariantId(variants),
		}), type: 'button'}, 'Add a copy');
	}

	// Consign (plans/hotaru-consignment-plan.md): someone else's card of
	// this print goes on HOTARU, never into the collection. The shop's owner
	// only; the sheet is read when it opens. Picked from the Shop's Consign
	// tab (js/shop-owner.js wantsConsignPick), the sheet opens by itself once
	// a page, and saving it goes back to that tab (Eric, 2026-11-26).
	let consignOpened = false;

	function openConsign(card, variants) {
		import('./shop-consignment.js')
			.then((consign) => consign.openConsignSheet({
				card: {
					card_id: cardId,
					catalog: catalogFor(lang),
					language: lang,
					name: mainName(shownNames(card)),
					number: card.localId || null,
					pictureBase: card.image || null,
					rarity: card.rarity || null,
					set_name: (card.set && card.set.name) || null,
				},
				finishes: finishChoices(variants, cardId),
				onSaved: () => {
					if (wantsConsignPick()) {
						setConsignPick(false);
						setShopTab('consign');
						go('shop');
					}
				},
				toast,
			}))
			.catch((err) => toast(`Consign did not open. ${errorText(err)}`));
	}

	// The button waits in an empty slot until the phone knows this is the
	// shop's owner: at once from the answer kept on the phone, or once the
	// server says so, as on a phone that never opened the Shop.
	function consignButton(card, variants) {
		const slot = h('span', {class: 'copy-consign-slot', style: 'display: contents'});
		const show = (owner) => {
			if (owner !== true || !alive || slot.firstChild) {
				return;
			}

			slot.append(h('button', {class: 'small copy-consign', id: 'copy-consign', onclick: () => openConsign(card, variants), type: 'button'}, 'Consign'));

			if (wantsConsignPick() && !consignOpened) {
				consignOpened = true;
				openConsign(card, variants);
			}
		};
		const known = shopOwnerKnown();

		if (known === true) {
			queueMicrotask(() => show(true));
		}
		else if (known === null) {
			checkShopOwner().then(show).catch(() => {});
		}

		return slot;
	}

	// Sell on HOTARU (js/sell-sheet.js; Eric, 2026-12-17), beside Add a copy
	// and Consign: the shop's owner only, and only for a card with copies.
	function sellButton(card, live, variants) {
		const slot = h('span', {class: 'copy-sell-slot', style: 'display: contents'});
		const show = (owner) => {
			if (owner !== true || !alive || slot.firstChild) {
				return;
			}

			slot.append(h('button', {class: 'small copy-sell', id: 'copy-sell', onclick: () => {
				import('./sell-sheet.js')
					.then((sell) => sell.openSellSheet({
						entries: live,
						finishName: (entry) => finishName(entry, variants),
						name: mainName(shownNames(card)),
					}))
					.catch((err) => toast(`Sell did not open. ${errorText(err)}`));
			}, type: 'button'}, 'Sell'));
		};
		const known = shopOwnerKnown();

		if (known === true) {
			queueMicrotask(() => show(true));
		}
		else if (known === null) {
			checkShopOwner().then(show).catch(() => {});
		}

		return slot;
	}

	// A Chinese copy of a card on an international, Japanese, or Korean page:
	// those catalogs take no Chinese copies (js/languages.js
	// copyLanguageCodes), and TCGdex lacks many Chinese sets (the 30th
	// Celebration, checked 2026-12-09) or lists them with no cards, so the
	// Add a copy sheet links, under Language, to a hand-made card
	// (js/custom-card-view.js) with this card's name, set, and Pokémon
	// filled in. The number and set code stay empty: a Chinese print is often
	// numbered apart (Fuecoco ex SIR is 147 in the 30th Celebration and 124
	// in M6a), and only the card in hand says which (Eric, 2026-12-09). In
	// the sheet, not on the page, so Ver na Liga stays on the first screen.
	const CHINESE = ['zh-cn', 'zh-tw'];

	function chineseByHand(card) {
		if (CHINESE.includes(lang)) {
			return null;
		}

		return () => openCustomCardSheet({
			prefill: {
				dex: (card.dexId || [])[0] || null,
				language: CHINESE[0],
				name: mainName(shownNames(card)),
				// The card it is a print of, so this card's set counts it
				// (Eric, 2026-12-17).
				printOf: printKey(catalogFor(lang), card.id),
				setName: (card.set && card.set.name) || '',
			},
		});
	}

	// Under the copies: the hand-made prints of this card, each a link to its
	// own page, where its copies are edited. A list, empty when there are
	// none, spread into replaceChildren, which would print a null.
	function printsLine(prints) {
		if (!prints.length) {
			return [];
		}

		return [h('p', {class: 'muted copies-prints', id: 'copies-prints'},
			prints.length === 1 ? 'Also a hand-made print: ' : 'Also hand-made prints: ',
			...prints.flatMap((print, i) => [
				i ? ', ' : null,
				link(customRoute(print.cardId, print.language), {class: 'copies-print'},
					`${print.name} (${languageLabel(print.language)}, ${print.count === 1 ? '1 copy' : `${print.count} copies`})`),
			]),
			'. It counts in this set.')];
	}

	// Tick the collections these copies are in (js/collections-view.js, read
	// when the button is tapped, so card detail loads without it).
	function collectButton(live, shownName) {
		return h('button', {'aria-haspopup': 'dialog', class: 'small col-add', id: 'copies-collect', onclick: () => {
			import('./collections-view.js')
				.then((view) => view.openCollectionsSheet({entries: live, name: shownName}))
				.catch((err) => toast(`Collections did not open. ${errorText(err)}`));
		}, type: 'button'}, 'Add to collection');
	}

	let copiesRun = 0;

	async function drawCopies(card, variants) {
		const run = ++copiesRun;
		let mine;
		let record;
		let placed = new Map();
		// Hand-made prints of this card (a Chinese copy, js/custom-card.js):
		// they count in the set, so the page says where they are.
		let handPrints = [];

		// A family member's document: their copies and their binders.
		let memberDoc = null;
		// Whose card records (photos and notes, js/card-info.js) show.
		const cardRecords = () => (member ? (memberDoc && memberDoc.card_info) || [] : cardInfoList());

		try {
			const catalog = catalogFor(lang);

			memberDoc = member ? await memberDocumentKept(member.userId) : null;

			const memberLive = memberDoc ? (memberDoc.cards || []).filter((entry) => entry && !entry.deleted_at) : null;
			const [owned, index] = await Promise.all([memberLive ? ownedFrom(memberLive, catalog) : ownedIn(catalog), cardIndex()]);

			mine = owned.get(cardId);
			record = index.get(`${catalog}|${cardId}`) || null;
			handPrints = printsOfCard(memberLive || await listCards().catch(() => []), catalog, cardId);
		}
		catch (err) {
			ownedKnown = true;
			drawPrice();
			drawLigaRow();

			if (member && alive && run === copiesRun) {
				copies.hidden = false;
				copies.replaceChildren(h('p', {class: 'muted', id: 'copies-member-note'}, memberProblem(member, err)));
			}

			return;
		}

		try {
			placed = await copyPlaces(memberDoc ? memberDoc.binders || [] : null);
		}
		catch {
			// No binder places this time; the copies still show.
		}

		// Your automatic binders too, which place no copy but show one per
		// pocket (Eric, 2026-12-05): the copy a pocket shows, and a copy
		// that is one of its other versions, from each binder's stored
		// layout (js/binder-add.js autoPlaces). Kept apart from placed, which
		// also decides which copies a lower count takes away.
		let autoPlaced = new Map();

		if (!member && mine && mine.entries.length) {
			try {
				const doc = await loadDocument();
				const dexIds = (record && record.dex_ids) || [];
				const one = new Map(record ? [[indexKey(catalogFor(lang), cardId), record]] : []);

				autoPlaced = autoPlaces(sortBinders(doc.binders || []), doc, mine.entries, {cardOf: (entry) => ({dexIds, form: copyForm(entry, one, dexIds.length ? dexIds : null)})});
			}
			catch {
				// No automatic binder places this time.
			}
		}

		// For the shop owner, which copies are on HOTARU and at what price,
		// worked out as the Shop does, for Edit copy's For sale switch
		// (plans/hotaru-for-sale-plan.md). Nobody else sells, so nobody else
		// sees the switch.
		let forSale = null;
		let priceCopies = null;

		if (!member && shopOwnerKnown() === true) {
			try {
				const doc = await loadDocument();

				forSale = listingByCopy(shopGroups(doc.cards || [], {codeOf: printedCode, held: heldCopies(doc)}));

				// Every live copy of each finish (card, language, finish, as
				// the Shop keys a row), for the sheet's price: one finish
				// keeps one price, saved on all its copies as the Shop saves it.
				const byKey = new Map();

				for (const entry of (doc.cards || []).filter(isLive)) {
					const key = shopKey(entry);

					byKey.set(key, [...(byKey.get(key) || []), entry]);
				}

				priceCopies = new Map([...byKey.values()].flatMap((copies) => copies.map((entry) => [entry.id, copies])));
			}
			catch {
				// No switch this time; the copies still show.
			}
		}

		if (!alive || run !== copiesRun) {
			return;
		}

		// The member's photos of their copies join the carousel.
		if (member && photos.setEntries(mine ? mine.entries : [], (memberDoc && memberDoc.card_info) || [])) {
			render(card);
		}

		const live = mine ? mine.entries : [];
		const names = live.map((entry) => sourceNames(entry, record));
		const next = names.length && names.every(Boolean) ? {...names[0], language: live[0].language} : null;

		if ((next && next.name) !== (source && source.name) || (next && next.setName) !== (source && source.setName)) {
			source = next;
			render(card);
			drawLiga(card);
		}

		owned = live;
		ownedKnown = true;
		drawPrice();

		// Which language decides the Japanese button can change with the
		// copies (Q-30).
		if (lang === 'ja') {
			showJapaneseLiga(card);
		}
		else {
			drawLigaRow();
		}

		// Your wishlist, on a member's card too.
		readWish();

		drawMoves().catch(() => {});

		if (!live.length) {
			// Share alone under Ver na Liga: with no copy, the rest of that
			// row has nothing to act on.
			collectSlot.replaceChildren(shareButton());
			collectSlot.hidden = false;

			// A member's card says so; yours offers Add.
			copies.hidden = false;
			copies.replaceChildren(h('div', {class: 'copies-head'},
				h('h3', {id: 'copies-title'}, member ? `Not in ${memberLabel(member)}'s cards` : 'Not in your cards'),
				readOnly ? null : addButton(card, variants),
				readOnly ? null : consignButton(card, variants)
			), ...printsLine(handPrints), ...cardNotes(recordsOfCard(cardRecords(), {card_id: cardId, catalog: catalogFor(lang)})), movesSlot);

			return;
		}

		const shownName = (source && source.name) || card.name;
		const groups = new Map();

		// One row per set of alike copies (same language, finish, and
		// condition; js/copy-sheet.js alikeKey), so its stepper counts them.
		for (const entry of live) {
			const key = alikeKey(entry);
			const group = groups.get(key) || {condition: entry.condition || null, entries: [], finish: finishName(entry, variants), language: entry.language, localNames: new Set(), notes: new Set(), prices: new Set()};

			// Each copy's own name, when it differs from the one shown above.
			if (entry.name_local && entry.name_local !== shownName) {
				group.localNames.add(entry.name_local);
			}

			// Its Liga price, when one is saved on it, and its note.
			if (copyPriceText(entry)) {
				group.prices.add(copyPriceText(entry));
			}

			// The card's notes in the copy's language (js/card-info.js).
			const info = recordOf(cardRecords(), entry);

			if (info && info.notes) {
				group.notes.add(info.notes);
			}

			group.entries.push(entry);
			groups.set(key, group);
		}

		// The words of a row (design review 2, 2026-11-20: "No finish set"
		// led on three copies in four). The title is the copy's language and
		// where it is, "Portuguese · Kanto 151 p1 #6"; under it, the finish
		// and condition, or "No finish set" (design review F1: one name everywhere). Read
		// only, the count is in the title; with a stepper, the stepper
		// shows it. The words name the language, so the row has no flag:
		// the room it took keeps a plain copy's row to one line at 360 px,
		// and Ver na Liga on the first screen.
		const unset = (group) => group.finish === 'No finish set';
		// Alike copies in one automatic pocket (the one shown and its spares)
		// name it once each way.
		const placesOf = (group) => [...new Map(group.entries.flatMap((entry) => [...(placed.has(entry.id) ? [placed.get(entry.id)] : []), ...(autoPlaced.get(entry.id) || [])])
			.map((where) => [where.auto ? shortPlace(where) : Symbol('hand'), where])).values()];
		const rowContent = (group) => [
			h('span', {class: 'copy-title'},
				[languageName(group.language), ...group.localNames].join(' · '),
				...placesOf(group).flatMap((where) => [' · ', h('span', {class: 'copy-place'}, shortPlace(where))]),
				readOnly && group.entries.length > 1 ? ` ×${group.entries.length}` : null
			),
			// The two lines are separate words when read as text, as on
			// screen ("Portuguese No finish set", not "PortugueseNo finish set").
			' ',
			h('span', {class: 'copy-text'},
				...(unset(group)
					? [readOnly ? null : h('span', {class: 'copy-chip'}, NO_FINISH), group.condition ? `${readOnly ? '' : ' · '}${group.condition}` : null]
					: [[group.finish, group.condition].filter(Boolean).join(' · ')])
			),
			...[...group.prices].map((price) => h('span', {class: 'copy-price'}, price)),
			storedLine(group.entries),
			...[...group.notes].map((note) => h('span', {class: 'copy-note'}, note)),
		];

		const rowLabel = (group) => [languageName(group.language), group.finish, group.condition].filter(Boolean).join(', ');
		// The row's name: the words it shows, in order, so voice control
		// finds it by them (WCAG 2.5.3, label in name; accessibility audit,
		// 2026-11-20), then where it is in full words, since "p1 #6" is for
		// the eye.
		const rowName = (group, content) => [
			content.map((node) => (typeof node === 'string' ? node : (node && node.textContent) || '').replace(/\s+/g, ' ').trim()).filter(Boolean).join(', '),
			...placesOf(group).map(longPlace),
		].join('. ');
		const editableRow = (group) => {
			const content = rowContent(group);

			return h('li', {class: 'copy-line', 'data-alike': alikeKey(group.entries[0]), 'data-language': group.language || ''},
				h('button', {
					'aria-haspopup': 'dialog',
					'aria-label': rowName(group, content),
					class: 'copy-row',
					onclick: () => openEditSheet({
						card: sheetCard(card),
						catalog: catalogFor(lang),
						entries: group.entries,
						finishes: finishChoices(variants, cardId),
						forSale,
						offline: Boolean(unreachable),
						priceCopies,
						places: placed,
					}),
					type: 'button',
				}, content),
				copyStepper({entries: group.entries, label: rowLabel(group), places: placed}).element
			);
		};

		// A redraw (after a step, a sync) keeps the focus on the same control
		// of the same row, so a thumb or a screen reader stays where it was.
		const focused = copies.contains(document.activeElement) ? document.activeElement : null;
		const focusRow = focused && focused.closest('[data-alike]') ? focused.closest('[data-alike]').dataset.alike : null;
		const focusClass = focused ? ['step-less', 'step-more', 'step-count', 'copy-row'].find((name) => focused.classList.contains(name)) : null;

		copies.hidden = false;
		copies.replaceChildren(
			h('div', {class: 'copies-head'},
				titleBlock(h('h3', {id: 'copies-title'}, `${whose()} copies (${live.length})`), checkLink(live)),
				favoriteControl(live),
				readOnly ? null : addButton(card, variants),
				readOnly ? null : sellButton(card, live, variants),
				readOnly ? null : consignButton(card, variants)
			),
			h('ul', {class: readOnly ? 'variants copy-rows' : 'variants copy-rows editable'}, [...groups.values()].map((group) =>
				readOnly
					? h('li', {'data-language': group.language || ''}, rowContent(group))
					: editableRow(group)
			)),
			...printsLine(handPrints),
		);

		copies.append(movesSlot);

		// Under a member's copies, how many they could spare.
		const spare = spareLine(live, heldCopies(memberDoc));

		if (spare) {
			copies.append(spare);
		}

		// Under your own favorite, what the star means (js/wishlist.js
		// favoriteCards): no copy is a spare.
		if (!readOnly && live.some((entry) => entry.is_favorite === true)) {
			const twinSlot = h('div', {class: 'copies-favorite-twin', id: 'copies-favorite-twin'});

			copies.append(h('p', {class: 'muted copies-favorite', id: 'copies-favorite'}, live.length > 1
				? `A favorite: none of your ${live.length} copies is a spare, so none shows in Spares, Trade ideas, or the Shop.`
				: 'A favorite: never a spare, so it never shows in Spares, Trade ideas, or the Shop.'), twinSlot);

			// The other print of the card, which is a card record of its own
			// and so has its own star (Eric, 2026-11-24): one tap stars it too.
			linkedPrint().then((linked) => {
				const unstarred = linked ? linked.entries.filter((entry) => entry.is_favorite !== true) : [];

				if (!alive || run !== copiesRun || !unstarred.length) {
					return;
				}

				twinSlot.replaceChildren(h('button', {
					class: 'small',
					id: 'favorite-twin',
					onclick: async () => {
						try {
							await updateCards(unstarred.map((entry) => ({id: entry.id, patch: {is_favorite: true}})));
						}
						catch {
							return;
						}

						takeOffHotaru(unstarred);
					},
					type: 'button',
				}, `★ Also star the ${linked.label} (${copiesText(unstarred.length)})`));
			}).catch(() => {});
		}

		// Under Ver na Liga, so the copies and the Liga button stay on the
		// first screen.
		// Add to binder beside it: a binder to pick, then a pocket there
		// (js/binder-hand.js). Never on a family member's card.
		// Share last, on a family member's card too.
		collectSlot.replaceChildren(...(readOnly ? [] : [
			collectButton(live, shownName),
			addToBinderButton({cardId, catalog: catalogFor(lang), name: shownName, toast}),
			moveButton(live),
		]), shareButton());
		collectSlot.hidden = false;

		if (focusRow && focusClass) {
			const row = [...copies.querySelectorAll('[data-alike]')].find((item) => item.dataset.alike === focusRow);
			const target = row && row.querySelector(`.${focusClass}`);

			if (target && !target.disabled) {
				target.focus({preventScroll: true});
			}
		}
	}

	// Your own card with more than one copy: Check, beside the heading, for
	// where each copy is and why it is free or not, and a copy you no longer
	// have logged as given away (js/spare-check-view.js; Eric, 2026-11-25).
	// A small link under the heading, within the height Add a copy already
	// takes, so the copies and Ver na Liga stay on the first screen.
	const titleBlock = (heading, link) => (link ? h('div', {class: 'copies-title'}, heading, link) : heading);

	function checkLink(live) {
		if (readOnly || live.length < 2) {
			return null;
		}

		const route = routeTo('trade', 'check', lang, cardId);

		return h('a', {'aria-label': 'Check where each copy is', class: 'copies-check', 'data-link': route, href: BASE + route, id: 'copies-check'}, 'Check');
	}

	// On a member's card, the copies beyond one of each language they could
	// trade (js/wishlist.js sparesFor), else null. held: the copies in use
	// in their binders (js/binders.js heldCopies), which are not spares.
	function spareLine(live, held) {
		const spares = readOnly ? sparesFor({card_id: cardId, catalog: catalogFor(lang)}, live, {held}) : 0;

		return spares ? h('p', {class: 'muted copies-spares', id: 'copies-spares'}, `${memberLabel(member)} has ${spares} ${spares === 1 ? 'spare' : 'spares'}`) : null;
	}

	// The star: the card is a favorite when any copy is, in any language.
	// Yours toggles all your copies of it (is_favorite on each, so a copy
	// kept apart on another phone merges field by field); a member's card
	// shows their star and nothing to press.
	// The other print of this card that you own, linked by its international
	// twin (js/twins.js, Japanese prints only, as this phone knows them): on
	// an international card, the Japanese cards whose confident or confirmed
	// twin it is; on a Japanese card, its twin. {label, entries} with the
	// live copies, or null.
	async function linkedPrint() {
		await loadTwins();

		const catalog = catalogFor(lang);

		if (catalog === 'international') {
			const entries = [...await ownedIn('ja')]
				.filter(([id]) => (twinState({card_id: id, catalog: 'ja'}).twin || {}).id === cardId)
				.flatMap(([, item]) => item.entries);

			return entries.length ? {entries, label: 'Japanese print'} : null;
		}

		if (catalog === 'ja') {
			const {twin} = twinState({card_id: cardId, catalog: 'ja'});
			const item = twin ? (await ownedIn('international')).get(twin.id) : null;

			return item && item.entries.length ? {entries: item.entries, label: 'international print'} : null;
		}

		return null;
	}

	function favoriteControl(live) {
		const on = live.some((entry) => entry.is_favorite === true);

		if (readOnly) {
			return on ? h('span', {class: 'favorite-mark', id: 'favorite-mark'}, '★ Favorite') : null;
		}

		return h('button', {
			'aria-label': 'Favorite',
			'aria-pressed': String(on),
			class: 'small favorite-toggle',
			id: 'favorite-toggle',
			onclick: async () => {
				try {
					await updateCards(live.map((entry) => ({id: entry.id, patch: {is_favorite: !on}})));
				}
				catch {
					return;
				}

				if (!on) {
					takeOffHotaru(live);
				}
				else {
					unstarHint(live);
				}

				keepFocus('favorite-toggle');
			},
			title: on ? 'Remove from favorites' : 'Mark as a favorite (never a spare)',
			type: 'button',
		}, on ? '★' : '☆');
	}

	// What the phone knows about the card while TCGdex fails (Q-07): the
	// card index record My Cards keeps for owned cards, and any full record
	// saved in another language (an English record for a Portuguese copy),
	// shaped like a TCGdex card. Null when the phone knows nothing.
	async function knownCard() {
		const catalog = catalogFor(lang);
		const [index, owned] = await Promise.all([cardIndex().catch(() => new Map()), ownedIn(catalog).catch(() => new Map())]);
		const record = index.get(`${catalog}|${cardId}`) || null;
		const entries = (owned.get(cardId) || {entries: []}).entries;
		const saved = (await savedCardRecords(entries.length ? entries : [{card_id: cardId, catalog, language: lang}]).catch(() => new Map())).get(`${catalog}|${cardId}`) || null;

		if (!record && !saved && !entries.length) {
			return null;
		}

		const localizations = (record && record.localizations) || {};
		const local = localizations[lang] || Object.values(localizations)[0] || {};
		const base = saved || {};
		const set = base.set || {};
		const official = (set.cardCount && set.cardCount.official) || (record && record.official) || null;

		return {
			...base,
			id: cardId,
			image: local.image || base.image || null,
			localId: base.localId || (record && record.collector_number) || cardId,
			name: local.name || base.name || cardId,
			set: {
				...set,
				cardCount: official ? {...(set.cardCount || {}), official} : set.cardCount,
				id: set.id || (record && record.set_id) || null,
				name: local.set_name || set.name || (record && record.set_id) || null,
			},
			variants_detailed: Array.isArray(base.variants_detailed) ? base.variants_detailed : [],
		};
	}

	// A Western print TCGdex has no record of in this language (a 404:
	// Portuguese and French list fewer sets than English), or whose record in
	// it is not on the phone, shows the English record it shares, as the set
	// page does: the Pokémon screen opens a card on its flag's language
	// (DESIGN.md section 11).
	async function englishRecord(err) {
		if (!FALLS_BACK_TO_ENGLISH.has(lang) || !(err instanceof NotOnPhoneError || (err && err.status === 404))) {
			return null;
		}

		try {
			return (await cardDetail('en', cardId)).data || null;
		}
		catch {
			return null;
		}
	}

	async function load() {
		try {
			const {data} = await cardDetail(lang, cardId, (fresh) => alive && draw(fresh));

			if (alive) {
				draw(data);
			}
		}
		catch (err) {
			if (!alive) {
				return;
			}

			const english = await englishRecord(err);

			if (!alive) {
				return;
			}

			if (english) {
				draw(english);

				return;
			}

			const known = await knownCard().catch(() => null);

			if (!alive) {
				return;
			}

			if (known) {
				draw(known, err);
			}
			else {
				body.replaceChildren(loadFailure(err, 'This card', load));
			}
		}
	}

	root.append(h('div', {class: 'card-top'}, back, swipe.line), body, ...[swipe.element].filter(Boolean));
	load();
	// The twins saved on this phone load once a session; a card drawn before
	// they are in is drawn again only when its twin then shows something.
	loadTwins().then(() => twinChanged(null), () => {});

	// A copy added, removed, or priced elsewhere (or arriving with a sync)
	// redraws Your copies and the price.
	const redrawCopies = () => {
		if (alive && current) {
			drawCopies(current, Array.isArray(current.variants_detailed) ? current.variants_detailed : []);
		}
	};
	const stopWatching = onChange(redrawCopies);

	// A member's name can arrive after the first draw.
	if (member && !member.name) {
		whenMemberName(member.userId, redrawCopies);
	}

	return () => {
		alive = false;
		stopWatching();
		swipe.stop();
		twin.destroy();
		stopTwins();
		closeCopySheet();
		photos.destroy();
	};
}
