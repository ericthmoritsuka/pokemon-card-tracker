// Add to binder from a card's page (plans/roadmap.md, Eric 2026-10-16): the
// sheet card detail opens (js/catalog-views.js), and the card "in hand" it
// hands to the binder screen (js/binders-view.js), which draws the bar at the
// bottom and places the card.
//
// The sheet lists the person's hand-made binders (a binder made from a list
// places nothing, js/binder-rules.js) with their cover and how full they
// are. Choosing one opens it with the card in hand. When every copy of the
// card is already in a pocket, the sheet says so and lists none.
//
// The hand travels with the binder's history entry (history.state
// handToken), so a page zoomed and closed again keeps it, and Back off the
// binder leaves it behind. It lives for the page load only: a reload opens
// the binder without it. The one exception is the reload that switches to a
// new version (js/auto-update.js): keepHandsForSwitch puts the hands in
// sessionStorage just before it, and the next load takes them back once,
// within KEPT_MS, so the binder opens with the card still in hand (the
// history entry, and its handToken, survive a reload).

import {isLive, loadDocument} from './collection.js';
import {additionsText, addCopiesToListBinder, copyToShow, handMembersOf, listLanguagesOf, listTarget, outsideTarget, pocketCopies, targetText, undoLeaves} from './binder-add.js';
import {cardKey, claimIndex, isGenerated} from './binder-rules.js';
import {copyForm} from './binder-sources.js';
import {binderStats, copyClaims, handBinders, liveBinders, placements, setPocketSkip, sortBinders, stagedOf, undoListAdds} from './binders.js';
import {cardIndex} from './catalog.js';
import {paintCover} from './binder-cover.js';
import {BASE, errorText, go, h, rememberInHistory} from './dom.js';
import {formatCount} from './format.js';
import {closeOnBackdrop, openDialogSheet} from './sheet.js';

// The hands kept for the reload that switches versions, and how long the
// next load may take them back.
export const HANDS_KEPT_KEY = 'cardTracker.switchHands';
const KEPT_MS = 60 * 1000;

// The hands the switch kept, once: {hands: [[token, hand]], seq}.
function keptHands() {
	try {
		const kept = JSON.parse(sessionStorage.getItem(HANDS_KEPT_KEY));

		sessionStorage.removeItem(HANDS_KEPT_KEY);

		if (kept && Array.isArray(kept.hands) && Number.isInteger(kept.seq) && Math.abs(Date.now() - kept.at) < KEPT_MS) {
			return kept;
		}
	}
	catch {
		// No sessionStorage, or nothing readable kept.
	}

	return {hands: [], seq: 0};
}

const kept = keptHands();

// token -> {binderId, cardId, catalog}
const hands = new Map(kept.hands);
let pending = null;
let seq = kept.seq;

// Just before the reload that switches versions (js/auto-update.js).
export function keepHandsForSwitch() {
	if (!hands.size) {
		return;
	}

	try {
		sessionStorage.setItem(HANDS_KEPT_KEY, JSON.stringify({at: Date.now(), hands: [...hands], seq}));
	}
	catch {
		// Without sessionStorage there is no automatic switch either.
	}
}

const catalogOf = (entry) => entry.catalog || 'international';

// The live copies of the card: {cardId, catalog}, any language.
export const copiesOf = (cards, hand) => (cards || []).filter((entry) => isLive(entry) && entry.card_id === hand.cardId && catalogOf(entry) === hand.catalog);

// The copy of the card to move next, or null when every copy is in a pocket.
// For a pocket: one already in this binder's tray, then one in no tray, then
// one in another binder's tray. For the tray (toTray): one in no tray, then
// one in another binder's tray, never one this tray holds already.
export function handCopy(binders, cards, hand, binderId, {toTray = false} = {}) {
	const placed = placements(binders);
	const trayOfEntry = new Map();

	for (const binder of handBinders(binders)) {
		for (const id of stagedOf(binder)) {
			trayOfEntry.set(id, binder.id);
		}
	}

	const loose = copiesOf(cards, hand).filter((entry) => !placed.has(entry.id));
	const rank = (entry) => {
		const tray = trayOfEntry.get(entry.id);

		if (tray === binderId) {
			return toTray ? null : 0;
		}

		return tray ? 2 : 1;
	};
	const ranked = loose.map((entry) => ({entry, rank: rank(entry)})).filter((item) => item.rank !== null).sort((a, b) => a.rank - b.rank);

	return ranked.length ? {entry: ranked[0].entry, trayId: trayOfEntry.get(ranked[0].entry.id) || null} : null;
}

// For the binder screen as it opens: the card in hand for this binder,
// {token, binderId, cardId, catalog}, or null.
export function takeHand(binderId) {
	if (pending && pending.binderId === binderId) {
		const token = `hand-${++seq}`;

		hands.set(token, pending);
		pending = null;
		rememberInHistory({handToken: token});
	}

	const token = history.state && history.state.handToken;
	const hand = token ? hands.get(token) : null;

	return hand && hand.binderId === binderId ? {...hand, token} : null;
}

// The card is placed, kept in the tray, or put down: Back to this entry
// does not pick it up again.
export function dropHand(token) {
	hands.delete(token);
}

function coverThumb(binder) {
	const node = h('span', {'aria-hidden': 'true', class: 'atb-thumb'});

	paintCover(node, binder).catch(() => {
		// The cover color shows instead.
	});

	return node;
}

// The binders to choose from, each with its cover and how full it is. Also
// My Cards' bulk Add to binder (js/bulk-select.js). noteOf(binder): what
// choosing a binder made from a list will do (js/binder-add.js), shown in
// place of how full it is.
export function binderList({binders, choose, id, liveIds, noteOf = () => null, placed}) {
	return h('ul', {'aria-label': 'Binders', class: 'atb-list', id}, binders.map((binder) => {
		const note = noteOf(binder);
		const stats = note ? null : binderStats(binder, placed, liveIds);

		return h('li', null, h('button', {class: 'atb-binder', 'data-binder': binder.id, 'data-list': isGenerated(binder) ? 'true' : null, onclick: () => choose(binder), type: 'button'},
			coverThumb(binder),
			h('span', {class: 'atb-text'},
				h('span', {class: 'atb-name'}, binder.name),
				h('span', {class: 'atb-fill muted'}, note || `${formatCount(stats.filled)} of ${formatCount(stats.total)} pockets`))
		));
	}));
}

// Words and the toast for copies saved into a list's binder
// (js/binder-add.js addCopiesToListBinder's result).
export function listAddText(binder, result) {
	const shown = result.picks.length ? `${result.picks.length === 1 ? '1 copy shows' : `${result.picks.length} copies show`} in ${binder.name}'s pockets` : '';
	const added = result.adds.length ? `${result.adds.length === 1 ? '1 card' : `${result.adds.length} cards`} added after the list` : '';
	const outside = result.outside && result.outside.length ? `${result.outside.length === 1 ? '1 copy is' : `${result.outside.length} copies are`} not in the collection, so ${result.outside.length === 1 ? 'it does' : 'they do'} not show in ${binder.name}` : '';
	const kept = result.skipped ? `${result.skipped === 1 ? '1 copy stays' : `${result.skipped} copies stay`} where ${result.skipped === 1 ? 'it is' : 'they are'}: one copy per card, and one card per pocket` : '';

	return `${[shown, added, outside, kept].filter(Boolean).join('; ')}.`;
}

// Undo for that toast.
export const listAddUndo = (binder, result, toast) => () => undoListAdds(binder.id, {adds: result.adds, previous: result.previous})
	.catch((err) => toast(`Could not undo. ${errorText(err)}`));

// The sheet on card detail. card: {cardId, catalog, name}. Every binder is
// offered (Eric, 2026-11-24): a hand-made one takes a copy into the hand to
// place, when a copy is not in a pocket yet; a binder made from a list
// shows a copy in the card's pocket there, or adds the card after its list,
// and its row says which before the tap (js/binder-add.js).
export async function openAddToBinder({cardId, catalog, name = 'this card', toast = () => {}}) {
	const id = 'add-binder-sheet';
	const opener = document.activeElement;
	const [doc, index] = await Promise.all([loadDocument(), cardIndex().catch(() => new Map())]);
	const hand = {cardId, catalog};
	const copies = copiesOf(doc.cards, hand);
	const placed = placements(doc.binders);
	const loose = copies.filter((entry) => !placed.has(entry.id));
	const liveIds = new Set((doc.cards || []).filter(isLive).map((entry) => entry.id));
	const all = sortBinders(liveBinders(doc.binders));
	const lists = new Set(all.filter(isGenerated).map((binder) => binder.id));
	// Hand-made binders only while a copy is free to place.
	const binders = all.filter((binder) => lists.has(binder.id) || loose.length);
	const dialog = h('dialog', {'aria-labelledby': `${id}-title`, class: 'sheet add-binder-sheet', id});
	const claims = claimIndex(copyClaims(doc));
	const shownCopy = copies.length ? copyToShow(copies, claims) : null;
	const record = index.get(cardKey(catalog, cardId));
	// The copy's form, as the save routes it (planListAdds), so a form
	// pocket's page is the one the sheet names.
	// A binder of hand-picked collections shows one of their members first,
	// as the save picks it (planListAdds).
	const copyFor = new Map(shownCopy ? all.filter((binder) => lists.has(binder.id)).map((binder) => {
		const members = handMembersOf(binder, doc);
		const inside = members ? copies.filter((entry) => members.has(entry.id)) : [];

		return [binder.id, {members, one: inside.length ? copyToShow(inside, claims) : shownCopy}];
	}) : []);
	const targets = new Map([...copyFor].map(([binderId, {members, one}]) => {
		const binder = all.find((item) => item.id === binderId);

		return [binderId, outsideTarget(listTarget(binder, {catalog, cardId, dexIds: (record && record.dex_ids) || [], form: copyForm(one, index, (record && record.dex_ids) || null), language: one.language}, {languages: listLanguagesOf(binder, doc)}), one.id, members)];
	}));
	let body;
	let sheet = null;

	const choose = (binder) => {
		const target = targets.get(binder.id);

		if (target) {
			dialog.close();
			// The save takes time, so the route comes after the click: wait
			// for the sheet's history entry to go, or going back over it
			// would land after the push and undo the binder's address.
			const left = sheet ? sheet.close() : Promise.resolve();

			Promise.all([addCopiesToListBinder(binder.id, [copyFor.get(binder.id).one]), left]).then(([result]) => {
				go(`binders/${encodeURIComponent(binder.id)}/${target.page}`);
				toast(listAddText(binder, result), {action: listAddUndo(binder, result, toast), actionLabel: 'Undo', timeout: 8000});
			}, (err) => toast(`Could not add it to ${binder.name}. ${errorText(err)}`));

			return;
		}

		pending = {binderId: binder.id, cardId, catalog};
		dialog.close();
		// In the same click as the close, so the sheet's history entry
		// becomes the binder's and one Back returns to the card.
		go(`binders/${encodeURIComponent(binder.id)}`);
	};
	const where = loose.length ? [] : copies.map((entry) => placed.get(entry.id)).map(({binder, slot}) => `${binder.name}, page ${slot.page}, pocket ${slot.position}`);
	const allPlaced = copies.length && !loose.length
		? [
			h('p', {id: 'add-binder-all-placed'}, copies.length === 1 ? 'Your copy of this card is already in a pocket.' : `All ${copies.length} copies of this card are already in pockets.`),
			h('ul', {class: 'atb-where', id: 'add-binder-where'}, where.map((text) => h('li', null, text))),
		]
		: [];

	if (!copies.length) {
		body = [h('p', {id: 'add-binder-none'}, 'You have no copy of this card to place.')];
	}
	else if (!binders.length) {
		body = [
			...allPlaced,
			h('p', {id: 'add-binder-none'}, allPlaced.length ? 'You have no binder made from a list to show it in.' : 'You have no binders yet.'),
			h('a', {class: 'button', 'data-link': 'binders', href: `${BASE}binders`, onclick: () => dialog.close()}, 'Make a binder'),
		];
	}
	else {
		body = [
			...allPlaced,
			h('p', {class: 'muted', id: 'add-binder-intro'}, lists.size && loose.length
				? `Choose a binder. In one you arrange by hand, you then choose a pocket for ${loose.length === 1 ? 'the copy' : 'one copy'}.`
				: lists.size ? 'Choose a binder made from a list.' : `Choose a binder, then a pocket for ${loose.length === 1 ? 'the copy' : 'one copy'}.`),
			binderList({binders, choose, id: 'add-binder-list', liveIds, noteOf: (binder) => (targets.has(binder.id) ? targetText(targets.get(binder.id)) : null), placed}),
		];
	}

	dialog.append(
		h('div', {class: 'sheet-head'},
			h('h2', {id: `${id}-title`}, 'Add to binder'),
			h('button', {class: 'small', id: 'add-binder-close', onclick: () => dialog.close(), type: 'button'}, 'Close')
		),
		h('p', {class: 'muted', id: 'add-binder-card'}, name),
		...body
	);
	closeOnBackdrop(dialog, () => dialog.close());
	dialog.addEventListener('close', () => {
		dialog.remove();

		if (opener && opener.isConnected && typeof opener.focus === 'function' && !pending) {
			opener.focus();
		}
	});
	document.getElementById(id)?.remove();
	document.body.append(dialog);
	sheet = openDialogSheet(dialog);

	return dialog;
}

// For card detail's button: opens the sheet, or says why it did not.
export function addToBinderButton({cardId, catalog, name, toast}) {
	return h('button', {'aria-haspopup': 'dialog', class: 'small atb-open', id: 'copies-binder', onclick: () => {
		openAddToBinder({cardId, catalog, name, toast}).catch((err) => toast(`Add to binder did not open. ${errorText(err)}`));
	}, type: 'button'}, 'Add to binder');
}

// ------------------------------------------- new copies in automatic binders

// A copy's name as the binder view names it: its saved local name, else
// its card's name in the card index, else its card id. oneLine, when given,
// is js/catalog-views.js oneLineName, which puts the English name of a
// Japanese, Korean, or Chinese print first.
export function copyName(entry, index = new Map(), oneLine = null) {
	const catalog = entry.catalog || 'international';
	const record = index.get(`${catalog}|${entry.card_id}`);
	const names = Object.values((record && record.localizations) || {}).map((local) => local && local.name).filter(Boolean);
	const own = record && record.localizations && record.localizations[entry.language];
	const name = entry.name_local || (own && own.name) || names[0] || entry.card_id;

	if (!oneLine || catalog === 'custom') {
		return name;
	}

	return oneLine({
		category: (record && record.category) || null,
		dexId: (record && record.dex_ids) || null,
		lang: entry.language,
		name,
	}, {card_id: entry.card_id, catalog});
}

// The list of copies in automatic binders, by binder, in two parts: Main
// (each copy a pocket shows) and Other versions (copies in a pocket's list
// that it does not show). The same list serves the "New in" dialog on
// opening a binder and the details of an add's summary, so the two read
// alike. groups: [{binderId, name, main: [{name, where}], other: [...]}];
// heads: name each binder (several binders), with a link to it. Closing
// it any way runs onClose once. A row's undo, {label, run, back}, puts a
// button on it (mainUndo below): run takes the change back, back redoes it.
export function openNewsSheet({groups, heads = true, id = 'binder-news-sheet', onClose = null, title}) {
	const dialog = h('dialog', {'aria-labelledby': `${id}-title`, class: 'sheet binder-news-sheet', id});
	const rows = (list, kind) => h('ul', {class: 'binder-news-list', 'data-kind': kind}, list.map((row) => h('li', null,
		h('span', {class: 'binder-news-text'},
			h('span', {class: 'binder-news-name'}, row.name),
			h('span', {class: 'muted binder-news-where'}, ` · ${row.where}`)),
		row.undo ? undoControl(row.undo) : null
	)));
	const part = (heading, list, kind) => (list.length ? [h('h4', {class: 'binder-news-part'}, heading), rows(list, kind)] : []);

	dialog.append(
		h('div', {class: 'sheet-head'},
			h('h2', {id: `${id}-title`}, title),
			h('button', {class: 'small', id: `${id}-close`, onclick: () => dialog.close(), type: 'button'}, 'Close')
		),
		...groups.map((group) => h('section', {class: 'binder-news-group', 'data-binder-id': group.binderId},
			heads ? h('h3', null, h('a', {'data-link': `binders/${group.binderId}`, href: `${BASE}binders/${encodeURIComponent(group.binderId)}`, onclick: () => dialog.close()}, group.name)) : null,
			...part('Main', group.main, 'main'),
			...part('Other versions', group.other, 'other')
		))
	);
	closeOnBackdrop(dialog, () => dialog.close());
	dialog.addEventListener('close', () => {
		dialog.remove();

		if (onClose) {
			const run = onClose;

			onClose = null;
			run();
		}
	});
	document.getElementById(id)?.remove();
	document.body.append(dialog);

	return openDialogSheet(dialog);
}

// A Main row's button and what it says once tapped: Undo there brings the
// new card back. A failure is said on the row.
function undoControl({back, label, run}) {
	const slot = h('span', {class: 'binder-news-undo'});
	const say = (text) => h('span', {class: 'muted binder-news-done', role: 'status'}, text);

	function act(work, next, failed) {
		return async (event) => {
			event.currentTarget.disabled = true;

			try {
				await work();
				next();
			}
			catch (err) {
				slot.replaceChildren(say(`${failed} ${errorText(err)}`));
			}
		};
	}

	function ready() {
		slot.replaceChildren(h('button', {class: 'small binder-news-revert', onclick: act(run, done, 'Not changed.'), type: 'button'}, label));
	}

	function done() {
		slot.replaceChildren(say('Done.'), ' ', h('button', {class: 'link-button binder-news-back', onclick: act(back, ready, 'Not undone.'), type: 'button'}, 'Undo'));
	}

	ready();

	return slot;
}

// The undo for each Main item of a summary (Eric, 2026-12-17: "there should
// be a way to revert it from there instead of going through the binder"):
// the new copy is skipped in its pocket, as Not this copy here does, so the
// pocket shows the copy it showed before, or its placeholder. Keyed by
// "<binder id>|<entry id>". doc and cardOf as binderAdditions takes them.
export function mainUndos(groups, doc, cardOf) {
	const out = new Map();
	const fresh = new Set(groups.flatMap((group) => group.items.map((item) => item.entryId)));

	for (const group of groups) {
		const binder = liveBinders(doc.binders || []).find((item) => item.id === group.binderId);
		const mains = group.items.filter((item) => item.main);

		if (!binder || !mains.length) {
			continue;
		}

		const fits = pocketCopies(binder, doc, {cardOf});

		for (const item of mains) {
			const leaves = undoLeaves(doc, binder.id, item, fits, fresh);

			out.set(`${binder.id}|${item.entryId}`, {
				back: () => setPocketSkip(binder.id, item.key, [item.entryId], false),
				label: leaves === 'old' ? 'Show the old one' : leaves === 'new' ? 'Not this one here' : 'Leave it empty',
				run: () => setPocketSkip(binder.id, item.key, [item.entryId], true),
			});
		}
	}

	return out;
}

// The details of an add's summary (js/binder-add.js binderAdditions): the
// copies named from the document as it is when tapped.
export async function openAdditions(groups) {
	// Imported here: js/catalog-views.js imports this module.
	const [doc, index, {loadedSpeciesNames, oneLineName}] = await Promise.all([loadDocument(), cardIndex().catch(() => new Map()), import('./catalog-views.js')]);
	const byId = new Map((doc.cards || []).filter(isLive).map((entry) => [entry.id, entry]));

	// The English names, when this visit has not read them yet.
	if (!loadedSpeciesNames(null)) {
		await new Promise((resolve) => loadedSpeciesNames(resolve));
	}

	const cardOf = (entry) => {
		const record = index.get(`${entry.catalog || 'international'}|${entry.card_id}`);
		const dexIds = (record && record.dex_ids) || [];

		return {dexIds, form: copyForm(entry, index, dexIds.length ? dexIds : null)};
	};
	const undos = mainUndos(groups, doc, cardOf);
	const row = (item, binderId) => ({
		name: byId.has(item.entryId) ? copyName(byId.get(item.entryId), index, oneLineName) : 'A copy since removed',
		undo: byId.has(item.entryId) ? undos.get(`${binderId}|${item.entryId}`) || null : null,
		where: `page ${item.page}, pocket ${item.position}`,
	});

	return openNewsSheet({
		groups: groups.map((group) => ({
			binderId: group.binderId,
			main: group.items.filter((item) => item.main).map((item) => row(item, group.binderId)),
			name: group.name,
			other: group.items.filter((item) => !item.main).map(row),
		})),
		id: 'binder-additions-sheet',
		title: 'In your binders',
	});
}

// The summary after a save as a link to its details ("5 went into binders:
// Kanto (3), Favorites (2)."), for a toast or the scanner's saved line; null
// when no copy fell into an automatic binder.
export function additionsLink(groups, {id = null} = {}) {
	const text = additionsText(groups);

	return text
		? h('button', {class: 'link-button binder-additions-link', id, onclick: () => {
			openAdditions(groups).catch(() => {});
		}, type: 'button'}, text)
		: null;
}
