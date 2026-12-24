// The scanner's sheets (plans/design-review.md, "Scan: Confirm Sheet" and
// "Scan: Done Sheet"): the confirm sheet for one tray card, the Done sheet
// for the session, Set for all, and the scanner's settings. Each builder takes the view's context
// (js/scan/view.js) and returns {el, refresh}; the view calls refresh after
// every change, so a sheet always shows the session as it is.

import {handBinders, sortBinders} from '../binders.js';
import {cardImage, languageLabel} from '../catalog.js';
import {cardArt} from '../catalog-views.js';
import {openCustomCardSheet} from '../custom-card-view.js';
import {backWords, h} from '../dom.js';
import {flagBadge, flagLanguageName} from '../flags.js';
import {catalogFor} from '../languages.js';
import {mainArt} from '../photos/index.js';
import {plural} from '../format.js';
import {formatBrl} from '../prices.js';
import {searchAsTyped} from '../as-typed.js';
import {SearchHint, searchCards, variantLabel} from '../wishlist.js';
import {cameraLines, lensName} from './camera.js';
import {cluesOf, rankCards} from './evidence.js';
import {DEFAULT_FINISHES, findVariant, finishOptions, pickOf} from './finish.js';
import {purchaseLabel} from './modes.js';
import {
	ASIAN_LANGUAGES,
	blocker,
	canSave,
	CONDITIONS,
	COPIES_MAX,
	copiesOf,
	doneSummary,
	findItem,
	languageChoices,
	lookReason,
	needsLook,
	ownedFor,
	placeholderLine,
	placeholderPlan,
	placeOn,
	quantity,
	readLine,
	searchPrefill,
	sessionFinishes,
	setForAllPreview,
	wishLine,
	wishMarks,
} from './session.js';
import {freePage, homePage, matchPage, pagePockets, pagesInUse, placePlan, placeSummary, whereText} from './page-place.js';
import {cleanThreshold, risePercent} from './worth.js';

const ordinal = (n) => {
	const tens = n % 100;

	if (tens >= 11 && tens <= 13) {
		return `${n}th`;
	}

	return `${n}${{1: 'st', 2: 'nd', 3: 'rd'}[n % 10] || 'th'}`;
};

const langName = (code) => flagLanguageName(code) || languageLabel(code);

// The language chips show the first few; the rest sit behind "More".
const FIRST_CHIPS = 4;

function chip({label, pressed, onclick, id, extra = null}) {
	return h('button', {'aria-pressed': String(Boolean(pressed)), class: 'scan-chip', id, onclick, type: 'button'}, extra, label);
}

function sheetHeader(title, onClose, id) {
	return h('div', {class: 'scan-sheet-head'},
		h('span', {'aria-hidden': 'true', class: 'scan-sheet-grip'}),
		h('h2', {class: 'scan-sheet-title', id}, title),
		h('button', {class: 'scan-control scan-sheet-close', id: 'scan-sheet-close', onclick: onClose, type: 'button'}, 'Close')
	);
}

// ------------------------------------------------------------ the confirm sheet

// A candidate's picture: the catalog's (a pinned photo never replaces it
// here), or, for a card the catalog has no picture of (one the scanner found
// by the family's photo, js/scan/photo-prints.js), the photo, arriving
// later when it is not on the phone yet (js/photos mainArt).
function candidateArt(candidate) {
	const info = {name: candidate.name, number: candidate.localId, setName: candidate.setName};

	if (candidate.image) {
		return cardArt(info, cardImage(candidate.image, 'low'));
	}

	return mainArt({card_id: candidate.id, catalog: catalogFor(candidate.lang)}, null, (src) => cardArt(info, src), (src) => cardArt(info, src));
}

// The most cards the search shows, three to a row.
const MOST_RESULTS = 60;

export function confirmSheet(ctx, itemId) {
	const titleId = 'scan-confirm-title';
	const body = h('div', {class: 'scan-sheet-body'});
	const searchBox = h('input', {
		'aria-label': 'Card name or number',
		autocomplete: 'off',
		class: 'scan-search-input',
		enterkeyhint: 'search',
		id: 'scan-search',
		placeholder: 'Name or number, for example Pikachu 25/165',
		type: 'search',
	});
	const searchStatus = h('p', {'aria-live': 'polite', class: 'scan-muted', id: 'scan-search-status'});
	const searchResults = h('ul', {class: 'scan-results', id: 'scan-search-results'});
	const searchPanel = h('form', {class: 'scan-search', hidden: true, id: 'scan-search-panel', onsubmit: (event) => {
		event.preventDefault();
		searchNow();
		runSearch();
	}},
	h('label', {class: 'scan-label', for: 'scan-search'}, 'Search the catalog'),
	h('div', {class: 'scan-search-row'}, searchBox, h('button', {class: 'scan-button', id: 'scan-search-go', type: 'submit'}, 'Search')),
	searchStatus,
	searchResults);
	let showOthers = false;
	let moreLanguages = false;

	const header = sheetHeader('Check this card', () => ctx.closeSheet(), titleId);
	const el = h('div', {'aria-labelledby': titleId, 'aria-modal': 'true', class: 'scan-sheet scan-confirm', id: 'scan-confirm', role: 'dialog'},
		header,
		// A card from the binder page just read goes back to the page
		// (pageSheet), where it was opened from.
		ctx.onPage && ctx.onPage(itemId) ? h('button', {class: 'scan-text-button scan-page-back', id: 'scan-page-back', onclick: () => ctx.openPage(), type: 'button'}, backWords('Back to the page')) : null,
		body,
		searchPanel
	);

	// Search results, ordered by how well each fits what the read found
	// (the name, the total, a partly read number), so the card scanned is
	// near the top even when the name alone matches dozens.
	function byClues(item, results) {
		if (!item || !item.read) {
			return results;
		}

		const clues = {...cluesOf(item.readSetName ? {...item.read, name: null} : item.read), names: item.names || []};
		const ranked = rankCards(clues, results.map((result, index) => ({...result, index, official: result.official ? String(result.official) : null})));

		return ranked.sort((a, b) => b.score - a.score || a.index - b.index);
	}

	// The search at the top of the sheet while it is used, so its results
	// show above the keyboard (Eric, 2026-12-24: they came up behind it, and
	// the search seemed to work only once Search was tapped).
	function raiseSearch() {
		el.classList.add('is-searching');
		el.scrollTop += searchPanel.getBoundingClientRect().top - header.getBoundingClientRect().bottom;
	}

	function endSearch() {
		searchPanel.hidden = true;
		el.classList.remove('is-searching');
		el.scrollTop = 0;
	}

	let searchRun = 0;

	async function runSearch() {
		const item = findItem(ctx.session, itemId);
		const lang = (item && item.language) || 'en';
		const text = searchBox.value;
		const run = ++searchRun;

		searchStatus.textContent = 'Searching.';

		try {
			// A Korean copy of a newer set is kept on its Japanese record.
			const {results} = await searchCards(text, lang, {fallback: true});

			if (run !== searchRun) {
				return;
			}

			const ordered = byClues(item, results);

			// What it found may be in another language: the Japanese records,
			// or English when this language has none.
			const where = [...new Set(ordered.map((result) => result.lang))].map(langName).join(' and ');

			searchStatus.textContent = ordered.length ? `${plural(ordered.length, 'card')} found in ${where}.` : 'No card found in any language.';
			searchResults.replaceChildren(...ordered.slice(0, MOST_RESULTS).map((result) => h('li', null,
				h('button', {class: 'scan-result', 'data-card': result.id, onclick: () => {
					ctx.chooseCard(itemId, {...result, reasons: ['search'], score: 0});
					endSearch();
				}, type: 'button'},
				cardArt({name: result.name, number: result.localId, setName: result.setName}, cardImage(result.image, 'low')),
				h('span', {class: 'scan-result-text'}, result.shown || result.name, h('small', null, `${result.localId}${result.official ? `/${result.official}` : ''} · ${result.setName || result.setId}`))
				))));
		}
		catch (err) {
			if (run !== searchRun) {
				return;
			}

			searchResults.replaceChildren();
			searchStatus.textContent = err instanceof SearchHint ? err.message : navigator.onLine === false ? 'Searching needs a connection for cards not on this phone yet.' : 'The search did not work. Try again.';
		}
	}

	// Candidates as the person types, a moment after the last key.
	const searchNow = searchAsTyped(searchBox, runSearch);

	searchBox.addEventListener('focus', raiseSearch);
	searchBox.addEventListener('input', raiseSearch);

	// A card the read could not settle (no card good enough to show as the
	// answer: session.js isLead) opens with the search showing, filled with
	// the best name read, beside the candidates to pick from, so a poor
	// photo still ends in a saved card within a few taps.
	let seeded = false;

	function seedSearch(item) {
		if (seeded || item.sure || item.confirmed || !item.read || item.card || item.status !== 'ready') {
			return;
		}

		seeded = true;
		searchPanel.hidden = false;

		const prefill = searchPrefill(item);

		if (prefill) {
			searchBox.value = prefill;
			runSearch();
		}
	}

	const candidateNumber = (candidate) => `${candidate.localId}${candidate.official ? `/${candidate.official}` : ''}`;
	const candidateSet = (candidate) => candidate.setCode || candidate.setName || candidate.setId;

	function candidateButton(item, candidate) {
		const chosen = item.card && item.card.id === candidate.id && item.card.lang === candidate.lang;

		return h('button', {
			// The name, then the number and set as the button shows them, then
			// the set's full name (WCAG 2.5.3, label in name; accessibility
			// audit, 2026-11-20).
			'aria-label': [candidate.name, candidateNumber(candidate), candidateSet(candidate), candidate.setName && candidate.setName !== candidateSet(candidate) ? candidate.setName : null].filter(Boolean).join(', '),
			'aria-pressed': String(Boolean(chosen)),
			class: 'scan-candidate',
			'data-card': candidate.id,
			onclick: () => ctx.chooseCard(itemId, candidate),
			type: 'button',
		},
		candidateArt(candidate),
		// The number and the set, one line each, so two printings of one
		// card read apart (design review, 2026-11-19: each said "151").
		// Spaces between the lines, unseen, so they read as separate words.
		' ',
		h('span', {'aria-hidden': 'true', class: 'scan-candidate-number'}, candidateNumber(candidate)),
		' ',
		h('span', {'aria-hidden': 'true', class: 'scan-candidate-set'}, candidateSet(candidate)));
	}

	// The chosen card, or the top three when the match is not sure (or the
	// person asked to see the others). A card picked from the search is shown
	// first even though the match did not find it.
	function shownCandidates(item, others) {
		const chosen = item.card ? item.candidates.find((c) => c.id === item.card.id) || {...item.card, reasons: []} : null;

		if (showOthers || !item.sure) {
			return chosen && !others.includes(chosen) ? [chosen, ...others.slice(0, others.length - 1)] : others;
		}

		return chosen ? [chosen] : [];
	}

	function cardBlock(item) {
		const reason = blocker(item);
		const photo = ctx.photoUrl(item.id);
		// A picture match offers its top five artworks to tap.
		const others = item.candidates.slice(0, item.picture ? 5 : 3);
		const card = item.card;
		const head = h('div', {class: 'scan-compare'},
			h('figure', {class: 'scan-photo'},
				photo ? h('img', {alt: 'Your photo of the card', src: photo}) : h('span', {class: 'scan-tile-blank'}),
				h('figcaption', null, 'Your photo')),
			...shownCandidates(item, others).map((candidate) => candidateButton(item, candidate))
		);

		const lines = [];

		if (card) {
			lines.push(h('p', {class: 'scan-card-name', id: 'scan-card-name'}, card.name));
			lines.push(h('p', {class: 'scan-muted', id: 'scan-card-set'}, `${card.localId}${card.official ? `/${card.official}` : ''} · ${card.setName || card.setId}${card.setCode ? ` (${card.setCode})` : ''}`));
		}
		else if (reason === 'reading' || reason === 'matching') {
			lines.push(h('p', {class: 'scan-card-name'}, reason === 'reading' ? 'Reading the card.' : 'Looking it up.'));
		}
		else if (reason === 'waiting') {
			lines.push(h('p', {class: 'scan-card-name'}, 'Waiting for signal'));
			lines.push(h('p', {class: 'scan-muted'}, item.waitingFor === 'ocr'
				? 'The reader is not on this phone yet. This card is read as soon as there is a connection.'
				: 'This card\'s set is not on this phone yet. It is looked up as soon as there is a connection.'));
		}
		else if (item.candidates.length) {
			lines.push(h('p', {class: 'scan-card-name'}, 'Which card is it?'));
		}
		else {
			lines.push(h('p', {class: 'scan-card-name'}, 'No card found'));
		}

		const look = needsLook(item) ? lookReason(item) : null;
		const readText = !item.sure && !item.confirmed ? readLine(item.read, {setName: item.readSetName}) : null;

		if (readText && (look || !card)) {
			lines.push(h('p', {class: 'scan-read-line', id: 'scan-read'}, readText));
		}

		if (look) {
			lines.push(h('p', {class: 'scan-why', id: 'scan-why', role: 'status'}, h('span', {'aria-hidden': 'true', class: 'scan-why-mark'}, '?'), ' ', look));
		}
		else if (card && (item.sure || item.confirmed)) {
			lines.push(h('p', {class: 'scan-sure', id: 'scan-sure'}, item.confirmed ? 'Checked by you' : 'Sure match'));
		}

		const buttons = [];

		if (card && reason === 'unsure') {
			buttons.push(h('button', {class: 'scan-button scan-primary', id: 'scan-this-card', onclick: () => ctx.chooseCard(itemId, null), type: 'button'}, 'This one'));
		}

		if (card && !showOthers && item.candidates.length > 1 && item.sure) {
			buttons.push(h('button', {class: 'scan-button', id: 'scan-not-this', onclick: () => {
				showOthers = true;
				refresh();
			}, type: 'button'}, 'Not this card'));
		}

		buttons.push(h('button', {class: 'scan-button', id: 'scan-open-search', onclick: () => {
			if (searchPanel.hidden) {
				searchPanel.hidden = false;
				searchBox.focus();
			}
			else {
				endSearch();
			}
		}, type: 'button'}, 'Search'));

		if (item.report) {
			buttons.push(h('button', {class: 'scan-button', id: 'scan-report-open', onclick: () => ctx.openReport(itemId), type: 'button'}, 'Scan report'));
		}

		return [head, h('div', {class: 'scan-card-lines'}, ...lines), h('div', {class: 'scan-row'}, ...buttons), ...handBlock(item)];
	}

	// A card whose number names a set the catalog has not got yet (Korean and
	// Japanese M6, say): its set code, number, and language, prefilled from
	// the read, to add it by hand.
	function handBlock(item) {
		if (!item.hand || item.card) {
			return [];
		}

		const setInput = h('input', {'aria-label': 'Set code', autocomplete: 'off', class: 'scan-hand-input', id: 'scan-hand-set', placeholder: 'Set code, for example M6', value: item.hand.setCode || ''});
		const numberInput = h('input', {'aria-label': 'Card number', autocomplete: 'off', class: 'scan-hand-input', id: 'scan-hand-number', inputmode: 'numeric', value: item.hand.number || ''});
		const languageNote = h('p', {class: 'scan-muted'}, item.language || item.hand.language ? `Language: ${langName(item.language || item.hand.language)}.` : 'Pick the language below first.');
		const problem = h('p', {'aria-live': 'polite', class: 'scan-why', id: 'scan-hand-problem'});

		return [h('form', {class: 'scan-hand', id: 'scan-hand', onsubmit: (event) => {
			event.preventDefault();

			// The hand-made card sheet (js/custom-card-view.js), prefilled from
			// the read; once the card is saved, it leaves the tray.
			try {
				openCustomCardSheet({
					onSaved: () => ctx.remove(itemId, {kind: 'handmade'}),
					openPage: false,
					prefill: {language: item.language || item.hand.language, number: numberInput.value, setCode: setInput.value},
				});
			}
			catch (err) {
				problem.textContent = err.message;
			}
		}},
		h('p', {class: 'scan-label'}, `Add by hand${item.hand.total ? ` (number ${item.hand.number}/${item.hand.total})` : ''}`),
		h('div', {class: 'scan-search-row'}, setInput, numberInput, h('button', {class: 'scan-button scan-primary', id: 'scan-hand-add', type: 'submit'}, 'Add by hand')),
		languageNote,
		problem)];
	}

	function languageBlock(item) {
		const choices = languageChoices(item);
		const shown = moreLanguages ? choices : choices.slice(0, FIRST_CHIPS);

		if (item.language && !shown.includes(item.language)) {
			shown.push(item.language);
		}

		const source = item.languageBy === 'read'
			? 'read from the card'
			: item.languageBy === 'stage'
				? 'read from its stage label'
			: item.languageBy === 'text'
				? 'read from its attack text'
			: item.languageBy === 'hand'
				? 'picked by you'
				: item.languageBy === 'all'
					? 'set for all'
					: item.languageBy === 'default'
						? (ASIAN_LANGUAGES.includes(item.language) ? 'no Latin label, your last Asian pick' : 'your last pick')
						: item.languageHint === 'non-latin'
							? 'no Latin label read, pick one'
							: 'not sure, pick one';

		return h('fieldset', {class: 'scan-field', id: 'scan-language'},
			h('legend', null, 'Printed in ', h('span', {class: 'scan-source', id: 'scan-language-source'}, source)),
			h('div', {class: 'scan-chips'},
				...shown.map((code) => chip({
					extra: flagBadge([code], {prefix: ''}),
					id: `scan-lang-${code}`,
					label: langName(code),
					onclick: () => ctx.setLanguage(itemId, code),
					pressed: item.language === code,
				})),
				moreLanguages ? null : h('button', {class: 'scan-chip', id: 'scan-lang-more', onclick: () => {
					moreLanguages = true;
					refresh();
				}, type: 'button'}, 'More')
			)
		);
	}

	function finishBlock(item) {
		const options = finishOptions(item.variants, item.card && item.card.id);

		if (!item.card) {
			return null;
		}

		if (item.variants === null) {
			return h('div', {class: 'scan-field', id: 'scan-finish'}, h('p', {class: 'scan-label'}, 'Finish'), h('p', {class: 'scan-muted'}, item.status === 'waiting' ? 'Its finishes load when there is signal.' : 'Loading its finishes.'));
		}

		if (!options.length) {
			return h('div', {class: 'scan-field', id: 'scan-finish'}, h('p', {class: 'scan-label'}, 'Finish'), h('p', {class: 'scan-muted'}, 'TCGdex lists no printings for this card, so it is saved without a finish.'));
		}

		const source = item.finishBy === 'default' ? 'your default finish' : item.finishBy === 'ask' && !pickOf(item) ? 'pick one' : null;

		return h('fieldset', {class: 'scan-field', id: 'scan-finish'},
			h('legend', null, 'Finish', source ? h('span', {class: 'scan-source', id: 'scan-finish-source'}, source) : null),
			h('div', {class: 'scan-chips'}, ...options.map((option) => chip({
				id: `scan-finish-${option.value.replace(':', '-')}`,
				label: option.label,
				onclick: () => ctx.setFinish(itemId, option.value),
				pressed: pickOf(item) === option.value,
			})))
		);
	}

	function conditionBlock(item) {
		const select = h('select', {'aria-label': 'Condition', class: 'scan-select', id: 'scan-condition', onchange: () => ctx.setCondition(itemId, select.value || null)},
			h('option', {value: ''}, 'Not set'),
			...CONDITIONS.map((condition) => h('option', {value: condition}, condition)));

		select.value = item.condition || '';

		return h('div', {class: 'scan-field scan-condition'}, h('label', {class: 'scan-label', for: 'scan-condition'}, 'Condition'), select);
	}

	// "−  N  +", how many alike copies this card stands for (the copy
	// stepper's look from card pages, css/copies.css; the number can be
	// typed). Saving adds that many, alike in card, language, finish, and
	// condition.
	function copiesBlock(item) {
		const n = copiesOf(item);
		const name = item.card ? item.card.name : 'this card';
		const less = h('button', {'aria-label': `One copy fewer: ${name}`, class: 'step step-less', disabled: n <= 1, id: 'scan-copies-less', onclick: () => ctx.setCopies(itemId, n - 1), type: 'button'}, '−');
		const more = h('button', {'aria-label': `One copy more: ${name}`, class: 'step step-more', disabled: n >= COPIES_MAX, id: 'scan-copies-more', onclick: () => ctx.setCopies(itemId, n + 1), type: 'button'}, '+');
		const count = h('input', {'aria-label': `Number of copies: ${name}`, class: 'step-count', enterkeyhint: 'done', id: 'scan-copies', inputmode: 'numeric', max: COPIES_MAX, min: 1, type: 'number', value: String(n)});

		count.addEventListener('change', () => {
			const typed = Number.parseInt(count.value, 10);

			if (Number.isInteger(typed)) {
				ctx.setCopies(itemId, typed);
			}
			else {
				count.value = String(n);
			}
		});

		return h('div', {class: 'scan-field scan-copies'},
			h('label', {class: 'scan-label', for: 'scan-copies'}, 'Copies'),
			h('div', {'aria-label': `Copies: ${name}`, class: 'copy-stepper', role: 'group'}, less, count, more));
	}

	function ownedLines(item) {
		const owned = ownedFor(item, ctx.owned);
		const marks = wishMarks(item, ctx.family);
		const lines = [];

		if (owned.total) {
			const byLanguage = new Map();

			for (const entry of owned.entries) {
				const variant = findVariant(item.variants, entry.variant_id);
				const key = `${entry.language}|${variant ? variantLabel(variant, entry.card_id) : ''}`;

				byLanguage.set(key, (byLanguage.get(key) || 0) + 1);
			}

			const parts = [...byLanguage.entries()].map(([key, n]) => {
				const [lang, finish] = key.split('|');

				return `${n} ${langName(lang)}${finish ? ` ${finish}` : ''}`;
			});
			const next = quantity(ctx.session, item, ctx.owned);
			const copies = copiesOf(item);
			const adds = copies > 1 ? ` These add ${copies}, making ${next} in ${langName(item.language)}.` : ` This adds a ${ordinal(next)} in ${langName(item.language)}.`;

			// The trade tray adds nothing here: its card's line says what goes
			// or comes (ctx.tradeBlock).
			lines.push(h('p', {id: 'scan-owned-line'}, `You have ${parts.join(', ')}.${item.language && owned.inLanguage && !ctx.trade ? adds : ''}`));
		}
		else if (item.card) {
			const inTray = quantity(ctx.session, item, ctx.owned);
			const copies = copiesOf(item);

			lines.push(h('p', {id: 'scan-owned-line'}, inTray > copies ? `Not in your cards yet. This session has ${inTray}.` : copies > 1 ? `Not in your cards yet. This adds ${copies}.` : 'Not in your cards yet.'));
		}

		const wish = wishLine(marks);

		if (wish) {
			const unsure = marks.some((mark) => mark.unconfirmed.length);

			lines.push(h('p', {class: 'scan-wish', id: 'scan-wish-line'}, h('span', {'aria-hidden': 'true'}, '♥ '), `${wish} card.`, unsure ? ' Check the language and finish they asked for.' : ''));
		}

		// What it is worth (js/scan/worth.js), for its finish and language:
		// the valuable card highlight and the rising price mark.
		const worth = item.card ? item.worth : null;

		if (worth && worth.brl !== null) {
			const min = ctx.worthSettings.min;

			lines.push(h('p', {class: worth.valuable ? 'scan-worth is-valuable' : 'scan-worth', id: 'scan-worth-line'},
				worth.valuable ? h('span', {'aria-hidden': 'true', class: 'scan-worth-star'}, '★ ') : null,
				`Worth about ${formatBrl(worth.brl)} (${worth.source === 'cardmarket' ? 'Cardmarket trend' : 'TCGplayer market'}).`,
				worth.valuable && min !== null ? ` Valuable: at or above your ${formatBrl(min)} mark.` : ''));
		}

		if (worth && worth.rising) {
			lines.push(h('p', {class: 'scan-worth-rising', id: 'scan-rising-line'}, h('span', {'aria-hidden': 'true'}, '▲ '), `Up ${risePercent(worth.change)}% in 30 days (Cardmarket).`));
		}

		return lines.length ? h('div', {class: 'scan-frame', id: 'scan-lines'}, ...lines) : null;
	}

	// A binder placeholder waiting for this card: where it goes, and Place
	// it there, on unless switched off. Read from the person's own binders
	// on the phone, so it shows offline too.
	function placeholderBlock(item) {
		const plan = placeholderPlan(ctx.session, ctx.placeholders).get(item.id);

		if (!plan) {
			return null;
		}

		if (!plan.spot) {
			return h('div', {class: 'scan-frame scan-place', id: 'scan-place'},
				h('p', {class: 'scan-muted', id: 'scan-place-line'}, 'An earlier card in this session fills its binder placeholder.'));
		}

		const box = h('input', {checked: placeOn(item), class: 'scan-place-box', id: 'scan-place-it', onchange: () => ctx.setPlace(itemId, box.checked), type: 'checkbox'});

		return h('div', {class: 'scan-frame scan-place', id: 'scan-place'},
			h('p', {id: 'scan-place-line'}, placeholderLine(plan)),
			h('label', {class: 'scan-place-toggle', for: 'scan-place-it'}, box, ' Place it there'));
	}

	function actions(item) {
		const total = ctx.session.items.length;
		const single = total === 1;
		const reason = blocker(item);
		const saveBlocked = reason !== null;
		const summary = doneSummary(ctx.session, ctx.owned);

		// In a Review run (ctx.review), the next card that needs a look comes
		// next; after the last, Done.
		const run = ctx.review ? ctx.review(itemId) : null;
		const save = run && run.next
			? h('button', {class: 'scan-button scan-primary scan-wide', id: 'scan-review-next', onclick: () => ctx.reviewNext(), type: 'button'}, 'Next card')
			// The trade tray saves nothing itself: Log <n> cards opens the
			// trades log (the tray's own button, js/scan/trade-sheets.js logLabel).
			: ctx.trade
				? h('button', {class: 'scan-button scan-primary scan-wide', id: 'scan-log-it', onclick: () => ctx.logIt(), type: 'button'}, `Log ${plural(total, 'card')}`)
				// Buy adds nothing itself either: Log purchase hands the tray
				// to the trades log (Eric, 2026-11-19).
				: ctx.buy
					? h('button', {class: 'scan-button scan-primary scan-wide', id: 'scan-log-purchase', onclick: () => ctx.logPurchase(), type: 'button'}, purchaseLabel(total))
					: single
					? h('button', {class: 'scan-button scan-primary scan-wide', disabled: saveBlocked, id: 'scan-save', onclick: () => ctx.save(), type: 'button'}, 'Save')
					: h('button', {class: 'scan-button scan-primary scan-wide', id: 'scan-review-done', onclick: () => ctx.openDone(), type: 'button'}, `Done · ${plural(summary.total, 'card')}`);

		const blockedText = single && saveBlocked && !ctx.trade && !ctx.buy
			? h('p', {class: 'scan-muted', id: 'scan-save-why'}, reason === 'unsure' ? 'Tap the right card before saving.' : reason === 'language' ? 'Pick the language before saving.' : reason === 'finish' ? 'Pick the finish before saving.' : reason === 'unmatched' ? 'Find the card before saving.' : reason === 'waiting' ? 'Saving waits until this card is looked up.' : 'Still working on this card.')
			: null;

		return h('div', {class: 'scan-actions'},
			h('div', {class: 'scan-row'},
				single
					? h('button', {class: 'scan-button', id: 'scan-discard', onclick: () => ctx.discard(), type: 'button'}, 'Discard')
					: h('button', {class: 'scan-button scan-danger', id: 'scan-remove', onclick: () => ctx.remove(itemId), type: 'button'}, 'Remove'),
				h('button', {class: 'scan-button', id: 'scan-next', onclick: () => ctx.closeSheet(), type: 'button'}, 'Scan next')
			),
			blockedText,
			save
		);
	}

	// The Review run's bar: which card of how many, and Stop, which ends
	// the run and leaves the rest marked in the tray.
	function reviewBar() {
		const run = ctx.review ? ctx.review(itemId) : null;

		if (!run) {
			return null;
		}

		return h('div', {class: 'scan-review-bar', id: 'scan-review-bar', role: 'group', 'aria-label': 'Review'},
			h('p', {'aria-live': 'polite', class: 'scan-review-count', id: 'scan-review-count'}, `Card ${run.index} of ${run.total} to check`),
			h('button', {class: 'scan-button', id: 'scan-review-stop', onclick: () => ctx.reviewStop(), type: 'button'}, 'Stop'));
	}

	function refresh() {
		const item = findItem(ctx.session, itemId);

		if (!item) {
			ctx.closeSheet();

			return;
		}

		seedSearch(item);
		// replaceChildren prints a null argument as the text "null", so the
		// Finish field and the owned lines are left out when there is none
		// (a card not found yet has neither).
		body.replaceChildren(...[
			reviewBar(),
			...cardBlock(item),
			languageBlock(item),
			finishBlock(item),
			conditionBlock(item),
			item.card ? copiesBlock(item) : null,
			ownedLines(item),
			ctx.trade ? ctx.tradeBlock(itemId) : null,
			placeholderBlock(item),
			actions(item),
		].filter(Boolean));
	}

	refresh();

	// The keyboard opened or closed over the sheet (view.js).
	const keyboard = () => {
		if (document.activeElement === searchBox) {
			raiseSearch();
		}
	};

	return {el, itemId, keyboard, refresh};
}

// ------------------------------------------------------------ the scan report

// Copies text to the clipboard: the Clipboard API, or a selected text area
// where it is missing or refused (an older WebView, no permission).
async function copyText(text, area) {
	try {
		await navigator.clipboard.writeText(text);

		return true;
	}
	catch {
		area.focus();
		area.select();

		try {
			return document.execCommand('copy');
		}
		catch {
			return false;
		}
	}
}

// The report as a text box (selectable by hand too) with Copy. A long run
// of scans is better kept with Record every scan (Phone check, the scan
// log in js/scan/log.js).
function reportPanel(ctx, itemId, said = {line: ''}) {
	const text = ctx.reportText(itemId);
	const area = h('textarea', {'aria-label': 'Scan report', class: 'scan-report-text', id: 'scan-report-text', readonly: true, rows: 20, spellcheck: 'false'});
	const status = h('p', {'aria-live': 'polite', class: 'scan-muted', id: 'scan-report-status'}, said.line);
	// The sheet may be drawn again while a copy or a save is under way (a
	// card finishing behind it): the line is kept for the next drawing
	// (`said`) and found again when it is told.
	const tell = (line) => {
		said.line = line;
		(document.getElementById('scan-report-status') || status).textContent = line;
	};

	area.value = text;

	return h('section', {class: 'scan-report', id: 'scan-report-body'},
		area,
		h('div', {class: 'scan-row'},
			h('button', {class: 'scan-button scan-primary', id: 'scan-report-copy', onclick: async () => {
				tell((await copyText(area.value, area)) ? 'Copied. Paste it into a message.' : 'Copying did not work here; select the text and copy it.');
			}, type: 'button'}, 'Copy report'),
			ctx.hasCapture && ctx.hasCapture(itemId)
				? h('button', {class: 'scan-button', id: 'scan-report-capture', onclick: async () => {
					try {
						const names = await ctx.saveCapture(itemId);

						tell(names.length ? `Saved ${names.join(' and ')}. Send them with the report.` : 'This capture is no longer kept.');
					}
					catch {
						tell('The capture image could not be made here.');
					}
				}, type: 'button'}, 'Save capture image')
				: null),
		status,
		h('p', {class: 'scan-muted'}, 'The report is text only: the phone, each step\'s time, what each read got, and the cards considered. Save capture image downloads the straightened card and the whole capture, with what was found drawn on, for the last few scans.'));
}

export function reportSheet(ctx, itemId) {
	const titleId = 'scan-report-title';
	const body = h('div', {class: 'scan-sheet-body'});
	const el = h('div', {'aria-labelledby': titleId, 'aria-modal': 'true', class: 'scan-sheet scan-report-sheet', id: 'scan-report', role: 'dialog'},
		sheetHeader('Scan report', () => ctx.closeSheet(), titleId),
		body);
	const said = {line: ''};

	function refresh() {
		if (!findItem(ctx.session, itemId)) {
			ctx.closeSheet();

			return;
		}

		body.replaceChildren(
			reportPanel(ctx, itemId, said),
			h('button', {class: 'scan-button scan-wide', id: 'scan-report-back', onclick: () => ctx.openItem(itemId), type: 'button'}, 'Back to the card'));
	}

	refresh();

	return {el, itemId, refresh};
}

// ------------------------------------------------------------ the Done sheet

// "Add all to a collection": the hand-picked collection the session's cards
// join when it is saved. The cards are found after the save as the copies
// made since it began, and added in one step. js/collections.js is read
// when it is needed, so the scanner opens without it.
async function addSavedToCollection(collectionId, before, since) {
	const [{addToCollection, getCollection}, {listCards}, {toast}] = await Promise.all([import('../collections.js'), import('../collection.js'), import('../shell.js')]);
	const ids = (await listCards()).filter((entry) => !before.has(entry.id) && String(entry.created_at) >= since).map((entry) => entry.id);
	const collection = await getCollection(collectionId);

	if (!collection || !ids.length) {
		return;
	}

	await addToCollection(collectionId, ids);
	toast(`${ids.length === 1 ? '1 card' : `${ids.length} cards`} added to ${collection.name}.`);
}

export function doneSheet(ctx) {
	const titleId = 'scan-done-title';
	const body = h('div', {class: 'scan-sheet-body'});
	let skipOwned = false;
	// The hand-picked collections to choose from (null until read), the one
	// chosen, and whether the choices are showing.
	let collections = null;
	let collectionId = null;
	let choosing = false;
	// What was typed in the new-collection field, kept across redraws.
	let draftName = '';

	async function readCollections() {
		const {listCollections} = await import('../collections.js');

		const found = (await listCollections()).filter((item) => item.kind === 'hand');

		// One made while this was reading stays in the choices.
		collections = [...found, ...(collections || []).filter((made) => !found.some((item) => item.id === made.id))];
		refresh();
	}

	// Set from the tap until the save is done, so Save says at once that it
	// is working and cannot be tapped twice.
	let saveRunning = false;

	async function saveSession() {
		const chosen = collectionId;
		const since = new Date().toISOString();

		saveRunning = true;
		refresh();

		try {
			const before = chosen ? new Set((await (await import('../collection.js')).listCards()).map((entry) => entry.id)) : null;

			await ctx.save({skipOwned});

			if (chosen) {
				await addSavedToCollection(chosen, before, since).catch(() => {});
			}
		}
		finally {
			saveRunning = false;
			refresh();
		}
	}

	function collectionRow() {
		const picked = (collections || []).find((item) => item.id === collectionId);
		const row = [h('div', {class: 'scan-done-row'},
			h('span', {class: 'scan-label'}, 'Collection'),
			h('div', {class: 'scan-chips'},
				h('button', {class: 'scan-chip', 'aria-pressed': picked ? 'true' : 'false', id: 'scan-all-collection', onclick: () => {
					choosing = !choosing;

					if (collections === null) {
						readCollections().catch(() => {});
					}

					refresh();
				}, type: 'button'}, picked ? `In ${picked.name}` : 'Add all to a collection')))];

		if (!choosing) {
			return row;
		}

		const name = h('input', {'aria-label': 'New collection name', autocomplete: 'off', class: 'scan-collection-name', id: 'scan-collection-name', maxlength: 60, oninput: () => {
			draftName = name.value;
			name.setCustomValidity('');
		}, placeholder: 'New collection', type: 'text', value: draftName});

		row.push(h('div', {class: 'scan-chips', id: 'scan-collection-choices', role: 'group', 'aria-label': 'Collections'},
			...(collections || []).map((item) => chip({id: `scan-collection-${item.id}`, label: item.name, onclick: () => {
				collectionId = collectionId === item.id ? null : item.id;
				refresh();
			}, pressed: item.id === collectionId})),
			h('span', {class: 'scan-collection-new'}, name,
				h('button', {class: 'scan-chip', id: 'scan-collection-create', onclick: async () => {
					try {
						const {createCollection} = await import('../collections.js');
						const made = await createCollection({kind: 'hand', name: name.value});

						collections = [...(collections || []), made];
						draftName = '';
						collectionId = made.id;
						choosing = false;
						refresh();
					}
					catch (err) {
						name.setCustomValidity(err.message);
						name.reportValidity();
					}
				}, type: 'button'}, 'Create')),
			collections && !collections.length ? h('p', {class: 'scan-muted'}, 'No hand-picked collections yet. Name one to start.') : null));

		return row;
	}

	const el = h('div', {'aria-labelledby': titleId, 'aria-modal': 'true', class: 'scan-sheet scan-done', id: 'scan-done', role: 'dialog'},
		sheetHeader('Save this session', () => ctx.closeSheet(), titleId),
		body
	);

	function refresh() {
		const summary = doneSummary(ctx.session, ctx.owned);
		const firstLook = ctx.session.items.find((item) => needsLook(item));
		const languages = summary.byLanguage.map(([lang, n]) => `${String(lang).toUpperCase()} ${n}`).join(' · ');
		// Counted in copies: a card with the Copies stepper at 3 saves 3.
		const saving = summary.savableCopies - (skipOwned ? summary.ownedCopies : 0);
		const rows = [h('p', {class: 'scan-done-count', id: 'scan-done-count'}, `${plural(summary.copies, 'card')}${languages ? ` · ${languages}` : ''}`)];

		if (summary.look) {
			rows.push(h('div', {class: 'scan-done-row scan-done-look'},
				h('span', {id: 'scan-done-look'}, h('span', {'aria-hidden': 'true', class: 'scan-why-mark'}, '!'), ` ${summary.look} to check`),
				h('button', {class: 'scan-button', id: 'scan-done-review', onclick: () => (ctx.openReview ? ctx.openReview() : ctx.openItem(firstLook.id)), type: 'button'}, 'Review')));
		}

		if (summary.busy) {
			rows.push(h('p', {class: 'scan-muted', id: 'scan-done-busy'}, `Still reading ${plural(summary.busy, 'card')}.`));
		}

		if (summary.waiting) {
			rows.push(h('p', {class: 'scan-muted', id: 'scan-done-waiting'}, `${plural(summary.waiting, 'card')} waiting for signal ${summary.waiting === 1 ? 'stays' : 'stay'} in the tray and can be saved later.`));
		}

		if (summary.owned) {
			rows.push(h('div', {class: 'scan-done-owned'},
				h('p', {id: 'scan-done-owned'}, `${summary.owned} you already own`),
				h('div', {class: 'scan-chips', role: 'group', 'aria-label': 'Cards you already own'},
					chip({id: 'scan-owned-extras', label: 'Add as extras', onclick: () => {
						skipOwned = false;
						refresh();
					}, pressed: !skipOwned}),
					chip({id: 'scan-owned-skip', label: 'Skip them', onclick: () => {
						skipOwned = true;
						refresh();
					}, pressed: skipOwned}))));
		}

		// The cards this save fills placeholders with.
		const going = new Set(ctx.session.items.filter((item) => blocker(item) === null && !(skipOwned && ownedFor(item, ctx.owned).inLanguage)).map((item) => item.id));
		const placing = [...placeholderPlan(ctx.session, ctx.placeholders, {ids: going}).entries()]
			.filter(([id, plan]) => plan.spot && placeOn(findItem(ctx.session, id))).length;

		if (placing) {
			rows.push(h('p', {class: 'scan-muted', id: 'scan-done-place'}, `${plural(placing, 'card')} ${placing === 1 ? 'goes' : 'go'} in a binder placeholder.`));
		}

		rows.push(h('div', {class: 'scan-done-row'},
			h('span', {class: 'scan-label'}, 'Set for all'),
			h('div', {class: 'scan-chips'},
				h('button', {class: 'scan-chip', id: 'scan-all-language', onclick: () => ctx.openSetAll('language'), type: 'button'}, 'Language'),
				h('button', {class: 'scan-chip', id: 'scan-all-finish', onclick: () => ctx.openSetAll('finish'), type: 'button'}, 'Finish'),
				h('button', {class: 'scan-chip', id: 'scan-all-condition', onclick: () => ctx.openSetAll('condition'), type: 'button'}, 'Condition'))));

		rows.push(...collectionRow());

		// The tray as it stands, bought rather than added (Eric, 2026-11-19):
		// the trades log's form opens with every card coming in, and nothing
		// is added until it is saved there, so Skip them and the collection
		// above do not apply to it. It waits as Buy's Log purchase does: off
		// while a card is still read or waits for signal, and cards that need
		// a look open Review first. Above the sticky Discard and Save, which
		// stay the sheet's foot.
		if (ctx.logPurchase) {
			rows.push(h('div', {class: 'scan-done-purchase'},
				h('button', {class: 'scan-button scan-wide', disabled: saveRunning || summary.busy > 0 || summary.waiting > 0, id: 'scan-log-as-purchase', onclick: () => ctx.logPurchase(), type: 'button'}, 'Log as a purchase'),
				h('p', {class: 'scan-muted', id: 'scan-log-as-purchase-help'}, 'Opens Trades and sales with these cards coming in. They are added when you save it there.')));
		}

		const ready = canSave(summary) && saving > 0;
		const label = summary.look || summary.busy
			? `Save ${summary.savableCopies}, ${summary.look ? `${summary.look} to check` : `${summary.busy} still reading`}`
			: `Save ${plural(saving, 'card')}`;

		rows.push(h('div', {class: 'scan-actions'},
			h('button', {class: 'scan-button', disabled: saveRunning, id: 'scan-discard-session', onclick: () => ctx.discard(), type: 'button'}, 'Discard session'),
			// Blocked by cards that need a look, Save starts the Review run
			// through them (version 36) rather than doing nothing.
			h('button', {'aria-busy': saveRunning ? 'true' : null, class: 'scan-button scan-primary scan-wide', disabled: saveRunning || (!ready && !(summary.look && ctx.openReview)), id: 'scan-save-session', onclick: () => (!ready && summary.look && ctx.openReview ? ctx.openReview() : saveSession()), type: 'button'}, saveRunning ? `Saving ${plural(saving, 'card')}…` : label)));


		body.replaceChildren(...rows);
	}

	refresh();

	return {el, refresh};
}

// ------------------------------------------------------------ Set for all

export function setAllSheet(ctx, field) {
	const titleId = 'scan-setall-title';
	const body = h('div', {class: 'scan-sheet-body'});
	let value = null;
	let picked = false;

	const el = h('div', {'aria-labelledby': titleId, 'aria-modal': 'true', class: 'scan-sheet scan-setall', id: 'scan-setall', role: 'dialog'},
		sheetHeader('Set for all', () => ctx.closeSheet(), titleId),
		body
	);

	const fieldNames = {condition: 'Condition', finish: 'Finish', language: 'Language'};

	function choices() {
		if (field === 'language') {
			return languageChoices({languageHint: 'pt'}).map((code) => ({extra: flagBadge([code], {prefix: ''}), label: langName(code), value: code}));
		}

		if (field === 'finish') {
			return sessionFinishes(ctx.session).map((finish) => ({label: `${finish.label} (${finish.count})`, value: finish.key}));
		}

		return [{label: 'Not set', value: null}, ...CONDITIONS.map((condition) => ({label: condition, value: condition}))];
	}

	function refresh() {
		const fieldChips = h('div', {class: 'scan-chips', role: 'group', 'aria-label': 'What to set'},
			...['language', 'finish', 'condition'].map((name) => chip({id: `scan-setall-field-${name}`, label: fieldNames[name], onclick: () => {
				field = name;
				value = null;
				picked = false;
				refresh();
			}, pressed: field === name})));
		const options = choices();
		const valueChips = options.length
			? h('div', {class: 'scan-chips', id: 'scan-setall-values'}, ...options.map((option) => chip({
				extra: option.extra || null,
				id: `scan-setall-${String(option.value).replace(/[^a-z0-9-]/gi, '_')}`,
				label: option.label,
				onclick: () => {
					value = option.value;
					picked = true;
					refresh();
				},
				pressed: picked && value === option.value,
			})))
			: h('p', {class: 'scan-muted'}, 'No card in the tray has its finishes yet.');
		const rows = [fieldChips, valueChips];

		if (picked) {
			const preview = setForAllPreview(ctx.session, field, value);
			const skipped = preview.skipped ? ` ${plural(preview.skipped, 'card')} ${preview.skipped === 1 ? 'has' : 'have'} no such printing and ${preview.skipped === 1 ? 'stays' : 'stay'} as ${preview.skipped === 1 ? 'it is' : 'they are'}.` : '';

			rows.push(h('p', {'aria-live': 'polite', class: 'scan-preview', id: 'scan-setall-preview'}, preview.changes
				? `Changes ${plural(preview.changes, 'card')}.${skipped}${preview.hand ? ` Keep the ${preview.hand} you set by hand?` : ''}`
				: `Nothing changes.${skipped}`));

			if (preview.changes) {
				if (preview.hand) {
					rows.push(h('div', {class: 'scan-row'},
						h('button', {class: 'scan-button', id: 'scan-setall-keep', onclick: () => ctx.applySetAll(field, value, {keepHand: true}), type: 'button'}, `Keep my ${preview.hand}`),
						h('button', {class: 'scan-button scan-primary', id: 'scan-setall-apply', onclick: () => ctx.applySetAll(field, value, {keepHand: false}), type: 'button'}, `Change all ${preview.changes}`)));
				}
				else {
					rows.push(h('button', {class: 'scan-button scan-primary scan-wide', id: 'scan-setall-apply', onclick: () => ctx.applySetAll(field, value, {keepHand: false}), type: 'button'}, `Apply to ${plural(preview.changes, 'card')}`));
				}
			}
		}

		body.replaceChildren(...rows);
	}

	refresh();

	return {el, refresh};
}

// ------------------------------------------------------------ the scanner's settings

// The tray's menu (design review, 2026-11-19): Set for all, and Clear,
// which throws the whole tray away, kept apart from the controls that bring
// cards in. Set for all is for the Add tray of two cards or more.
export function trayMenuSheet(ctx) {
	const titleId = 'scan-tray-menu-title';
	const count = ctx.session.items.length;
	const el = h('div', {'aria-labelledby': titleId, 'aria-modal': 'true', class: 'scan-sheet scan-tray-menu-sheet', id: 'scan-tray-menu-sheet', role: 'dialog'},
		sheetHeader('The tray', () => ctx.closeSheet(), titleId),
		h('div', {class: 'scan-sheet-body'},
			h('p', {class: 'scan-muted', id: 'scan-tray-menu-count'}, `${plural(count, 'card')} in the tray.${ctx.pageUnplaced ? ' And a page Already mine, not placed yet, which Clear drops too.' : ''}`),
			!ctx.trade && count > 1 ? h('button', {class: 'scan-button scan-wide', id: 'scan-setall-open', onclick: () => ctx.openSetAll('language'), type: 'button'}, 'Set for all') : null,
			h('button', {'aria-label': 'Clear the tray: discard every card in this session', class: 'scan-button scan-danger scan-wide', id: 'scan-clear', onclick: () => {
				ctx.closeSheet();
				ctx.discard();
			}, type: 'button'}, 'Clear the tray')));

	return {el, refresh: () => {}};
}

// Camera lens and This camera (Eric, 2026-12-03: on the A57 "Lens 2" was
// much sharper than the main lens; he had not known the choice existed, and
// the chips said nothing about the lenses), in Scanner settings and in the
// lens sheet the lens chip over the camera opens. state.checking is Check
// all lenses' progress line while it runs; refresh draws the sheet again.
// labelledBy: the sheet title's id where the sheet is itself named Camera
// lens, so the field does not say it twice.
function lensFields(ctx, state, refresh, {labelledBy = null} = {}) {
	return [lensField(ctx, labelledBy), cameraField(ctx, state, refresh)];
}

// The lens chips, when the phone lists more than one rear lens: each lens's
// name and what it is known to do (camera.js lensName). The first is the
// main one where Android names the lenses; picking it forgets the choice.
// The choice is kept on this phone.
function lensField(ctx, labelledBy = null) {
	const lenses = ctx.lenses || [];

	if (lenses.length < 2) {
		return '';
	}

	const known = ctx.lensInfo || {};
	const chosen = lenses.some((lens) => lens.deviceId === ctx.lens) ? ctx.lens : null;
	const main = /camera2 \d+/.test(lenses[0].label);

	return h('div', {class: 'scan-field'},
		labelledBy ? '' : h('p', {class: 'scan-label', id: 'scan-lens-label'}, 'Camera lens'),
		h('p', {class: 'scan-muted', id: 'scan-lens-help'}, `This phone has ${lenses.length} rear lenses. If cards will not come sharp, try another; this phone keeps the one you pick. Tap the picture to focus.`),
		h('div', {'aria-describedby': 'scan-lens-help', 'aria-labelledby': labelledBy || 'scan-lens-label', class: 'scan-chips', id: 'scan-lens-values', role: 'group'},
			...lenses.map((lens, index) => {
				const {detail, name} = lensName(lenses, index, known[lens.deviceId] || null);

				return h('button', {
					'aria-pressed': String(chosen === lens.deviceId),
					class: 'scan-chip scan-lens-option',
					'data-lens': name,
					id: `scan-lens-${index + 1}`,
					onclick: () => ctx.setLens(index === 0 && main ? null : lens.deviceId),
					type: 'button',
				}, h('span', {class: 'scan-lens-name'}, name), detail ? h('span', {class: 'scan-lens-detail'}, detail) : '');
			})));
}

// This camera: the open lens's numbers (camera.js cameraLines), every other
// lens's that this phone has seen, and Check all lenses, which opens each
// lens in turn to read them.
function cameraField(ctx, state, refresh) {
	const lines = cameraLines(ctx.cameraDetails);

	if (!lines.length && !state.checking) {
		return '';
	}

	const lenses = ctx.lenses || [];
	const known = ctx.lensInfo || {};
	const others = lenses
		.map((lens, index) => ({index, info: known[lens.deviceId], lens}))
		.filter(({info, lens}) => info && lens.deviceId !== ctx.lens)
		.map(({index, info}) => {
			const {detail, name} = lensName(lenses, index, info);
			const video = info.width && info.height ? `video ${info.width} x ${info.height}` : '';
			const photo = info.photo ? `photo ${info.photo.width} x ${info.photo.height}` : '';
			const zoom = info.zoom ? `zoom to ${info.zoom}x` : '';

			return [`${name}: ${info.label || 'no name'}`, detail, video, photo, zoom].filter(Boolean).join(' · ');
		});
	const check = async () => {
		await ctx.checkLenses((done, total) => {
			state.checking = `Checking lens ${done} of ${total}…`;
			refresh();
		});
		state.checking = null;
		refresh();
	};

	return h('div', {class: 'scan-field', id: 'scan-camera-details'},
		h('p', {class: 'scan-label'}, 'This camera'),
		h('p', {class: 'scan-muted'}, 'If cards come out soft, a screenshot of this helps find why.'),
		...lines.map((line) => h('p', {class: 'scan-muted scan-camera-line'}, line)),
		...others.map((line) => h('p', {class: 'scan-muted scan-camera-line scan-camera-other'}, line)),
		lenses.length > 1
			? h('div', {class: 'scan-chips'},
				h('button', {class: 'scan-chip', disabled: Boolean(state.checking), id: 'scan-lens-check', onclick: check, type: 'button'}, 'Check all lenses'))
			: '',
		state.checking ? h('p', {'aria-live': 'polite', class: 'scan-muted', id: 'scan-lens-checking'}, state.checking) : '');
}

// The lens sheet, from the lens chip over the camera: Camera lens and This
// camera, as in Scanner settings.
export function lensSheet(ctx) {
	const titleId = 'scan-lens-sheet-title';
	const body = h('div', {class: 'scan-sheet-body'});
	const el = h('div', {'aria-labelledby': titleId, 'aria-modal': 'true', class: 'scan-sheet scan-lens-sheet', id: 'scan-lens-sheet', role: 'dialog'},
		sheetHeader('Camera lens', () => ctx.closeSheet(), titleId),
		body);
	const state = {checking: null};

	function refresh() {
		body.replaceChildren(...lensFields(ctx, state, refresh, {labelledBy: titleId}));
	}

	refresh();

	return {el, refresh};
}

// The scanner's settings, kept on this phone by the view: the default finish
// (Eric, 2026-10-15: the finish each scanned card starts on when it lists
// it; the cards already in the tray stay as they are, Set for all changes
// them), the shutter sound (ctx.shutterSound, ctx.setShutterSound), and the
// valuable card highlight, the rising price mark, and the chime
// (js/scan/worth.js; ctx.worthSettings, ctx.setWorthSetting).
export function settingsSheet(ctx) {
	const titleId = 'scan-settings-title';
	const body = h('div', {class: 'scan-sheet-body'});

	const el = h('div', {'aria-labelledby': titleId, 'aria-modal': 'true', class: 'scan-sheet scan-settings', id: 'scan-settings', role: 'dialog'},
		sheetHeader('Scanner settings', () => ctx.closeSheet(), titleId),
		body
	);

	const toggle = ({id, label, on, onclick}) => h('button', {'aria-checked': String(Boolean(on)), class: 'scan-chip scan-switch', id, onclick, role: 'switch', type: 'button'}, label);
	const lensState = {checking: null};

	// A whole number typed in, kept on change; anything else goes back to
	// what was kept.
	function numberField({id, label, max, value, disabled, onchange}) {
		const input = h('input', {class: 'scan-select scan-number', disabled, enterkeyhint: 'done', id, inputmode: 'numeric', max, min: 1, step: 1, type: 'number', value: value === null ? '' : String(value)});

		input.addEventListener('change', () => {
			const typed = cleanThreshold(input.value, {max});

			if (typed === null) {
				input.value = value === null ? '' : String(value);
			}
			else {
				onchange(typed);
			}
		});

		return h('div', {class: 'scan-field scan-setting-number'}, h('label', {class: 'scan-label', for: id}, label), input);
	}

	function refresh() {
		const current = ctx.defaultFinish;
		const worth = ctx.worthSettings;
		const lastMin = ctx.lastWorth.min;
		const lastRise = ctx.lastWorth.rise;

		body.replaceChildren(
			...lensFields(ctx, lensState, refresh),
			h('div', {class: 'scan-field'},
				h('p', {class: 'scan-label', id: 'scan-finish-default-label'}, 'Default finish'),
				h('p', {class: 'scan-muted', id: 'scan-finish-default-help'}, 'Each card you scan starts on this finish when it has it; a card without it starts on its plain print. Ask leaves a card with more than one finish for you to pick. A card\'s sheet still changes it.'),
				h('div', {'aria-describedby': 'scan-finish-default-help', 'aria-labelledby': 'scan-finish-default-label', class: 'scan-chips', id: 'scan-finish-default-values', role: 'group'},
					...DEFAULT_FINISHES.map((finish) => chip({
						id: `scan-finish-default-${finish.value}`,
						label: finish.label,
						onclick: () => ctx.setDefaultFinish(finish.value),
						pressed: current === finish.value,
					})))),
			h('div', {class: 'scan-field'},
				h('p', {class: 'scan-label'}, 'Sound'),
				h('div', {class: 'scan-chips'},
					toggle({id: 'scan-shutter-sound', label: 'Shutter sound', on: ctx.shutterSound, onclick: () => ctx.setShutterSound(!ctx.shutterSound)}))),
			h('div', {class: 'scan-field'},
				h('p', {class: 'scan-label'}, 'Valuable cards'),
				h('p', {class: 'scan-muted', id: 'scan-worth-help'}, 'A card worth at least this much (the price its card page leads with, for its finish) gets a gold rim and a star in the tray, a gold flash, and three short buzzes. Japanese, Korean, and Chinese prints have no price here.'),
				h('div', {class: 'scan-chips'},
					toggle({id: 'scan-worth-on', label: 'Highlight valuable cards', on: worth.min !== null, onclick: () => ctx.setWorthSetting('min', worth.min === null ? lastMin : null)}),
					toggle({id: 'scan-chime', label: 'Chime for valuable cards', on: worth.chime, onclick: () => ctx.setWorthSetting('chime', !worth.chime)})),
				numberField({disabled: worth.min === null, id: 'scan-worth-min', label: 'Worth at least (R$)', max: 100000, onchange: (value) => ctx.setWorthSetting('min', value), value: worth.min ?? lastMin})),
			h('div', {class: 'scan-field'},
				h('p', {class: 'scan-label'}, 'Rising prices'),
				h('p', {class: 'scan-muted', id: 'scan-rise-help'}, 'A card whose Cardmarket price over the last 7 days is up on its 30 day average by at least this much gets an up arrow in the tray, and its card page says so.'),
				h('div', {class: 'scan-chips'},
					toggle({id: 'scan-rise-on', label: 'Mark rising prices', on: worth.rise !== null, onclick: () => ctx.setWorthSetting('rise', worth.rise === null ? lastRise : null)})),
				numberField({disabled: worth.rise === null, id: 'scan-worth-rise', label: 'Up at least (%)', max: 1000, onchange: (value) => ctx.setWorthSetting('rise', value), value: worth.rise ?? lastRise}))
		);
	}

	refresh();

	return {el, refresh};
}

// ------------------------------------------------------------ the page read

// The binder page being read, then read (Eric, 2026-11-19: "maybe i could
// see the cards in a binder page? and then tap them to select the language
// and other attributes"): its cards in their pockets, as the photo has them,
// each the tray's own tile, which opens its card (and the card goes back
// here) or is removed with its x. An empty pocket says so; a card taken out
// of the tray leaves its pocket blank.
//
// The grid leads and the page's actions stay at the sheet's foot whatever
// the scroll (design review, 2026-11-19: three rows of cards fill a phone's
// sheet, so the grid sat under a mode row, a language row, and their notes).
// It opens as soon as a photo is chosen (view.js readPage), not after the
// whole read (it took about a minute on a busy panel over the camera): nine
// waiting pockets while the page is found, then each pocket's tile as it
// joins and is read. Already mine waits for the last pocket, so no card is
// matched or placed while it is still being read.
//
// At the foot, while the page is new to his cards, one tap sets the
// language of the page's cards whose language could not be read: a binder
// page's pockets rarely show it (on Eric's pages, English against
// Portuguese on none), and a page is mostly one language. A language read
// off a card, or picked by hand, stays.
const PAGE_LANGUAGES = ['pt', 'en', 'ja', 'ko'];

export function pageSheet(ctx) {
	const titleId = 'scan-pagegrid-title';
	const body = h('div', {class: 'scan-sheet-body'});
	const foot = h('div', {class: 'scan-sheet-foot', id: 'scan-pagegrid-foot'});
	const el = h('div', {'aria-labelledby': titleId, 'aria-modal': 'true', class: 'scan-sheet scan-pagegrid', id: 'scan-pagegrid', role: 'dialog'},
		sheetHeader('The page', () => ctx.closeSheet(), titleId),
		body,
		foot);
	let told = null;
	let picked = null;
	// "Already mine": the pocket whose copies are listed, the binder and
	// page chosen, the new binder's name, and the placing's outcome.
	let selected = null;
	let target = null;
	let targetPage = null;
	let newName = '';
	let placing = false;
	let placed = null;
	let placeError = null;
	let askName = false;

	body.addEventListener('click', (event) => {
		const mineCell = event.target.closest('[data-mine-item]');

		if (mineCell) {
			selected = selected === mineCell.dataset.mineItem ? null : mineCell.dataset.mineItem;
			refresh();

			return;
		}

		const copy = event.target.closest('[data-pick-copy]');

		if (copy) {
			ctx.pickPageCopy(copy.dataset.forItem, copy.dataset.pickCopy || null);

			return;
		}

		const x = event.target.closest('[data-remove]');

		if (x) {
			ctx.removeTile(x.dataset.remove);
			refresh();

			return;
		}

		const tile = event.target.closest('[data-item]');

		if (tile) {
			ctx.openItem(tile.dataset.item);
		}
	});

	// New to my cards or Already mine. Already mine waits while the page is
	// read: its pockets are matched to his copies once each card is known.
	// While a page is found, the run is still the page before it, so neither
	// chip is offered then (a review, 2026-11-20: New to my cards put the
	// page before's cards back in the tray, to be added again by Done).
	const modeRow = (mine, reading, {finding = false} = {}) => h('div', {'aria-label': 'These cards are', class: 'scan-chips scan-page-mode', role: 'group'},
		h('button', {
			'aria-pressed': String(!mine),
			class: 'scan-chip',
			disabled: finding,
			id: 'scan-page-new',
			onclick: () => ctx.setPageMine(false),
			type: 'button',
		}, 'New to my cards'),
		h('button', {
			'aria-pressed': String(Boolean(mine)),
			class: 'scan-chip',
			disabled: reading,
			id: 'scan-page-mine',
			onclick: () => ctx.setPageMine(true),
			title: reading ? 'Once every pocket and its language is read' : null,
			type: 'button',
		}, 'Already mine'));

	// What the read is doing, over the grid: the step, and a bar that runs
	// while the page is found and fills as its pockets are read. #scan-note
	// says the same words to a screen reader.
	const statusLine = (reading) => h('div', {class: 'scan-page-status', id: 'scan-pagegrid-status'},
		h('p', {class: 'scan-muted', id: 'scan-pagegrid-line'}, reading.step),
		h('span', {'aria-hidden': 'true', class: `scan-page-bar${reading.of === null ? ' is-finding' : ''}`},
			h('span', {class: 'scan-page-bar-fill', style: reading.of === null ? null : `width: ${Math.round((Math.min(reading.done, reading.of) / Math.max(1, reading.of)) * 100)}%`})));

	const sideGrids = (run, cell) => {
		const pages = Math.max(1, Math.ceil(run.pockets / 9));

		return Array.from({length: pages}, (_, p) => h('section', {class: 'scan-page-side'},
			pages > 1 ? h('h3', {class: 'scan-label'}, p ? 'Right page' : 'Left page') : null,
			h('ul', {'aria-label': pages > 1 ? (p ? 'Right page' : 'Left page') : 'The page\'s pockets', class: 'scan-page-grid', id: `scan-page-grid-${p + 1}`},
				...Array.from({length: 9}, (__, k) => cell((p * 9) + k + 1)))));
	};

	function refresh() {
		const reading = ctx.pageReading || null;
		const finding = Boolean(reading && reading.of === null);
		// While a page is found, the run is still the one before it, if any.
		const run = finding ? null : ctx.pageRun;

		// Placed: the page has left the scan, so this comes before the read.
		if (placed && !reading) {
			body.replaceChildren(h('p', {'aria-live': 'polite', class: 'scan-preview', id: 'scan-place-done'}, placed.text));
			foot.replaceChildren(
				h('button', {class: 'scan-button scan-primary scan-wide', id: 'scan-place-open', onclick: () => ctx.openBinder(placed.binderId), type: 'button'}, 'Open the binder'),
				h('button', {class: 'scan-button scan-wide', id: 'scan-place-undo', onclick: async () => {
					const undo = placed.undo;

					placed = null;
					target = null;
					targetPage = null;
					await ctx.undoPlace(undo);
					refresh();
				}, type: 'button'}, 'Undo'),
				h('button', {class: 'scan-button scan-wide', id: 'scan-pagegrid-done', onclick: () => ctx.closeSheet(), type: 'button'}, 'Back to the camera'));

			return;
		}

		// The page is being found: nine pockets waiting, in a page's shape.
		if (finding) {
			body.replaceChildren(
				statusLine(reading),
				h('ul', {'aria-hidden': 'true', class: 'scan-page-grid is-waiting'},
					...Array.from({length: 9}, () => h('li', {class: 'scan-page-empty scan-page-waiting'}))));
			foot.replaceChildren(modeRow(false, true, {finding: true}));

			return;
		}

		if (!run) {
			body.replaceChildren(h('p', {class: 'scan-muted'}, 'No binder page has been read in this session.'));
			foot.replaceChildren();

			return;
		}

		if (run.mine && !reading) {
			const parts = mineParts(run);

			body.replaceChildren(...parts.body);
			foot.replaceChildren(modeRow(true, false), ...parts.foot);

			if (askName) {
				askName = false;

				const name = body.querySelector('#scan-place-name');

				if (name) {
					name.scrollIntoView({block: 'center'});
					name.focus({preventScroll: true});
				}
			}

			return;
		}

		const items = ctx.session.items.filter((item) => item.pageRun === run.id);
		const byPocket = new Map(items.map((item) => [item.page, item]));
		const grids = sideGrids(run, (pocket) => {
			const item = byPocket.get(pocket);

			if (item) {
				return ctx.tile(item);
			}

			return h('li', {'aria-label': `Pocket ${pocket}: ${run.empty.includes(pocket) ? 'empty' : 'taken out of the tray'}`, class: 'scan-page-empty', 'data-pocket': pocket},
				run.empty.includes(pocket) ? 'Empty' : '');
		});
		const scoped = !reading && items.length && ctx.pagePreview ? ctx.pagePreview(picked || 'pt') : null;
		// Pockets whose language is still read off the card, behind the read
		// (view.js pageSettling): Already mine waits for them, and says so.
		const settling = !reading && items.length ? ctx.pageSettling || 0 : 0;

		// One line over the grid, so its three rows fit at 360 x 740 (design
		// review, 2026-11-20: two lines and the foot left room for two); the
		// cards and those to check are counted at the top of the camera.
		body.replaceChildren(...[
			reading
				? statusLine(reading)
				: h('p', {class: 'scan-muted', id: 'scan-pagegrid-line'}, items.length
					? settling ? 'Reading languages. Already mine waits.' : 'Tap a card to check or change it.'
					: 'Every card of this page was taken out of the tray.'),
			...grids,
			scoped ? h('p', {class: 'scan-muted', id: 'scan-pagegrid-kept'}, scoped.kept
				? `The language row sets only the cards whose language was not read: ${plural(scoped.kept, 'card')} read off the card or picked by you ${scoped.kept === 1 ? 'stays' : 'stay'} as ${scoped.kept === 1 ? 'it is' : 'they are'}.`
				: 'The language row sets only the cards whose language was not read: one read off a card, or picked by you, stays.') : null,
			h('button', {class: 'scan-button scan-wide', id: 'scan-pagegrid-done', onclick: () => ctx.closeSheet(), type: 'button'}, 'Back to the camera'),
		].filter(Boolean));

		// The language row at the foot, once every pocket is read: a card
		// still being read has no language to keep or set yet.
		foot.replaceChildren(...[
			modeRow(false, Boolean(reading) || settling > 0),
			!reading && items.length ? h('div', {class: 'scan-field scan-page-language', id: 'scan-pagegrid-language'},
				// What a tap did takes the label's place, so the foot keeps its
				// height and the grid its room.
				told
					? h('p', {'aria-live': 'polite', class: 'scan-preview', id: 'scan-pagegrid-told'}, told)
					: h('p', {class: 'scan-label', id: 'scan-pagegrid-language-label'}, 'Language of the cards it could not read'),
				h('div', {'aria-label': 'Language of the cards it could not read', class: 'scan-chips scan-page-langs', role: 'group'},
					...PAGE_LANGUAGES.map((code) => h('button', {
						'aria-label': langName(code),
						'aria-pressed': String(picked === code),
						class: 'scan-chip',
						id: `scan-pagegrid-lang-${code}`,
						onclick: () => {
							const done = ctx.applyPageLanguage(code);

							picked = code;
							told = done.changed
								? `${plural(done.changed, 'card')} set to ${langName(code)}.`
								: `No card changed: every one ${done.kept ? 'whose language was not read ' : ''}is ${langName(code)} already.`;
							refresh();
						},
						type: 'button',
					}, flagBadge([code], {prefix: ''}), h('span', {'aria-hidden': 'true'}, code.toUpperCase()))))) : null,
		].filter(Boolean));
	}

	// The line over the grid: the copies, those already in their pockets on
	// the page chosen, those taken from another pocket, and placeholders.
	function placeLine({copies, kept, moved, placeholders}) {
		const there = kept && kept === copies
			? `, ${copies === 1 ? 'already in its pocket' : `all ${copies} already in their pockets`} on that page`
			: kept ? `, ${kept} of them already in ${kept === 1 ? 'its pocket' : 'their pockets'} on that page` : '';
		const taken = moved ? `, ${moved}${kept ? '' : ' of them'} taken from the pocket ${moved === 1 ? 'it is' : 'they are'} in now` : '';

		return `${plural(copies, 'card')} from your cards${there}${taken}${placeholders ? `; ${plural(placeholders, 'placeholder')} for cards you have none left of` : ''}. Tap a card to pick another copy.`;
	}

	// "Already mine" (js/scan/page-place.js): each pocket as the copy of his
	// it will be, where that copy is now, and the binder page it goes to.
	// Returns {body, foot}: the grid and the choices, and at the foot where
	// the page goes, what it replaces there, and Place.
	function mineParts(run) {
		const owned = ctx.pageOwned;

		if (!owned || owned === 'loading') {
			return {body: [h('p', {'aria-live': 'polite', class: 'scan-muted', id: 'scan-place-line'}, 'Finding your copies…')], foot: []};
		}

		if (owned === 'failed') {
			return {body: [h('p', {class: 'scan-muted', id: 'scan-place-line', role: 'alert'}, 'Your cards could not be read. Turn to New to my cards and back to try again.')], foot: []};
		}

		const items = ctx.pageItems();
		const byPocket = new Map(items.map((item) => [item.page, item]));
		const pages = Math.max(1, Math.ceil(run.pockets / 9));
		const binders = sortBinders(handBinders(owned.binders)).filter((binder) => binder.rows === 3 && binder.cols === 3);
		// The page these cards already sit on, in these pockets, is offered
		// first (a QA pass, v94), so placing it changes nothing there.
		const found = homePage(items, owned.entries, owned.placed);
		const home = found && binders.some((one) => one.id === found.binderId) ? found : null;

		if (target === null) {
			target = home ? home.binderId : binders.length ? binders[0].id : 'new';
		}

		const binder = binders.find((one) => one.id === target) || null;

		if (!binder && target !== 'new') {
			target = 'new';
		}

		// The page the cards are on already; else a free page first (design
		// review, 2026-11-19), never one with other cards on it unless he
		// picks it.
		if (binder && (targetPage === null || targetPage > binder.page_count + 1)) {
			targetPage = home && home.binderId === binder.id && home.page + pages - 1 <= binder.page_count ? home.page : freePage(binder, pages);
		}

		const goesTo = binder ? {binderId: binder.id, page: targetPage} : null;
		const matches = matchPage(items, owned.entries, owned.placed, new Map(Object.entries(run.picks || {})), goesTo);
		const summary = placeSummary(items, matches, goesTo);
		const used = binder ? pagesInUse(binder) : new Map();
		const plan = binder ? placePlan(owned.binders, {binderId: binder.id, pockets: pagePockets(items, matches, targetPage)}) : {loose: 0, replaced: 0};

		const cell = (pocket) => {
			const item = byPocket.get(pocket);

			if (!item) {
				return h('li', {'aria-label': `Pocket ${pocket}: ${run.empty.includes(pocket) ? 'empty' : 'taken out'}`, class: 'scan-page-empty'}, run.empty.includes(pocket) ? 'Empty' : '');
			}

			const match = matches.get(item.id);
			const entry = match && match.entry;
			const src = ctx.photoUrl(item.id) || (item.card && item.card.image ? cardImage(item.card.image, 'low') : null);
			const where = entry ? whereText(match.where) : 'No copy left: placeholder';

			return h('li', {class: 'scan-tray-item'},
				h('button', {
					'aria-label': `Pocket ${pocket}: ${item.card ? item.card.name : 'Unknown card'}, ${entry ? `your ${langName(entry.language)} copy, ${where}` : 'not in your cards, a placeholder'}`,
					'aria-pressed': String(selected === item.id),
					class: `scan-tile scan-page-mine-cell${entry ? '' : ' is-placeholder'}`,
					'data-mine-item': item.id,
					type: 'button',
				},
				h('span', {class: 'scan-tile-art'},
					src ? h('img', {alt: '', class: 'scan-tile-photo', decoding: 'async', src}) : h('span', {class: 'scan-tile-blank'}),
					entry && entry.language ? flagBadge([entry.language], {className: 'scan-badge scan-badge-tl'}) : null),
				h('span', {class: 'scan-tile-caption'}, item.card ? item.card.name : 'Unknown card'),
				h('span', {class: 'scan-page-where'}, where)));
		};

		const parts = [
			h('p', {class: 'scan-muted', id: 'scan-place-line'}, placeLine(summary)),
			...sideGrids(run, cell),
		];

		const chosen = selected && items.find((item) => item.id === selected);

		if (chosen) {
			const match = matches.get(chosen.id);
			const current = match && match.entry ? match.entry.id : null;

			parts.push(h('div', {class: 'scan-field', id: 'scan-place-copies'},
				h('p', {class: 'scan-label'}, `Pocket ${chosen.page}: ${chosen.card ? chosen.card.name : 'Unknown card'}`),
				match && match.choices.length
					? h('div', {class: 'scan-chips', role: 'group'},
						...match.choices.map(({entry, where}) => h('button', {
							'aria-pressed': String(entry.id === current),
							class: 'scan-chip',
							'data-for-item': chosen.id,
							'data-pick-copy': entry.id,
							type: 'button',
						}, entry.language ? flagBadge([entry.language], {prefix: ''}) : null, [langName(entry.language) || 'Language not set', entry.condition || null, whereText(where)].filter(Boolean).join(' · '))),
						h('button', {'aria-pressed': String(current === null), class: 'scan-chip', 'data-for-item': chosen.id, 'data-pick-copy': '', type: 'button'}, 'None of these: a placeholder'))
					: h('p', {class: 'scan-muted'}, 'You have no copy of this card, so its pocket gets a placeholder.')));
		}

		const binderSelect = h('select', {class: 'scan-select', id: 'scan-place-binder', onchange: (event) => {
			target = event.target.value;
			targetPage = null;
			refresh();
		}},
		...binders.map((one) => h('option', {selected: one.id === target, value: one.id}, one.name)),
		h('option', {selected: target === 'new', value: 'new'}, 'A new binder'));

		const where = binder
			? h('select', {class: 'scan-select', id: 'scan-place-page', onchange: (event) => {
				// What that page holds changes the warning and the button.
				targetPage = Number(event.target.value);
				refresh();
			}},
			...Array.from({length: binder.page_count}, (_, i) => h('option', {selected: targetPage === i + 1, value: i + 1}, `Page ${i + 1}, ${used.get(i + 1) ? `${used.get(i + 1)} in use` : 'empty'}`)),
			h('option', {selected: targetPage === binder.page_count + 1, value: binder.page_count + 1}, `A new page at the end (page ${binder.page_count + 1})`))
			: h('input', {autocomplete: 'off', class: 'scan-select', id: 'scan-place-name', maxlength: 60, oninput: (event) => {
				newName = event.target.value;
				// The foot names the new binder as it is typed.
				const to = foot.querySelector('#scan-place-to-text');

				if (to) {
					to.textContent = toText();
				}
			}, placeholder: 'Name of the new binder', type: 'text', value: newName});

		parts.push(h('div', {class: 'scan-field', id: 'scan-place'},
			h('label', {class: 'scan-label', for: 'scan-place-binder'}, 'Place this page in'),
			binderSelect,
			binder ? h('label', {class: 'scan-label', for: 'scan-place-page'}, pages > 1 ? 'Left page goes on' : 'On') : h('label', {class: 'scan-label', for: 'scan-place-name'}, 'Name'),
			where,
			binder && binders.length < sortBinders(handBinders(owned.binders)).length ? h('p', {class: 'scan-muted'}, 'Only binders of 3 by 3 pockets are listed, as a page photo has.') : null));

		// Where the page goes, in a line at the foot, so Place never writes
		// to a page out of sight; Change goes to the choice under the grid.
		function toText() {
			if (!binder) {
				return `To a new binder${newName.trim() ? `, ${newName.trim()}` : ''}`;
			}

			const spread = pages > 1 ? ` and ${targetPage + 1}` : '';

			return targetPage > binder.page_count
				? `To ${binder.name}, a new page at the end (page ${targetPage}${spread})`
				: `To ${binder.name}, page ${targetPage}${spread}`;
		}

		const footParts = [
			h('p', {class: 'scan-muted scan-place-to', id: 'scan-place-to'},
				h('span', {id: 'scan-place-to-text'}, toText()),
				h('button', {class: 'scan-text-button', id: 'scan-place-change', onclick: () => {
					const field = body.querySelector(binder ? '#scan-place-page' : '#scan-place-name') || body.querySelector('#scan-place-binder');

					if (field) {
						field.scrollIntoView({block: 'center'});
						field.focus({preventScroll: true});
					}
				}, type: 'button'}, 'Change')),
			plan.loose || plan.replaced ? h('p', {class: 'scan-preview', id: 'scan-place-warning', role: 'note'}, [
				plan.loose ? `${plural(plan.loose, 'card')} on that page will come out of ${plan.loose === 1 ? 'its pocket' : 'their pockets'} and be loose.` : null,
				plan.replaced ? `${plural(plan.replaced, 'placeholder or mark', 'placeholders or marks')} there will be replaced.` : null,
				'Undo puts it back.',
			].filter(Boolean).join(' ')) : null,
			placeError ? h('p', {class: 'scan-muted form-error', role: 'alert'}, placeError) : null,
			h('button', {class: 'scan-button scan-primary scan-wide', disabled: placing || !items.length, id: 'scan-place-go', onclick: async () => {
				if (!binder && !newName.trim()) {
					placeError = 'Give the new binder a name.';
					askName = true;
					refresh();

					return;
				}

				placing = true;
				placeError = null;
				refresh();

				try {
					placed = await ctx.placePage({binderId: binder ? binder.id : null, name: newName.trim(), page: binder ? targetPage || 1 : 1});
				}
				catch (err) {
					placeError = `Not placed. ${err && err.message ? err.message : ''}`.trim();
				}
				finally {
					placing = false;
					refresh();
				}
			}, type: 'button'}, placing
				? 'Placing…'
				: plan.loose
					? `Replace ${plural(plan.loose, 'card')} on page ${targetPage}`
					: `Place ${[summary.copies ? plural(summary.copies, 'card') : null, summary.placeholders ? plural(summary.placeholders, 'placeholder') : null].filter(Boolean).join(' and ') || 'the page'}`),
		].filter(Boolean);

		return {body: parts, foot: footParts};
	}

	refresh();

	return {el, refresh};
}

// ------------------------------------------------------------ a binder page

// A whole binder page from one still photo (js/scan/page.js), from the How
// row's Page (Eric, 2026-11-19: moved out of the scanner's settings into
// a button of its own beside Card and Photo): one line on how to take
// it, and the two ways in, the camera app or the gallery. ctx.pagePhoto
// clicks the file input within the tap, as a browser asks. While a page is
// read, both wait and the line says so.
export function pageChoiceSheet(ctx) {
	const titleId = 'scan-page-label';
	const body = h('div', {class: 'scan-sheet-body'});
	const el = h('div', {'aria-labelledby': titleId, 'aria-modal': 'true', class: 'scan-sheet scan-page-sheet', id: 'scan-page', role: 'dialog'},
		sheetHeader('Binder page', () => ctx.closeSheet(), titleId),
		body
	);

	function refresh() {
		const busy = ctx.pageBusy;
		const unplaced = !busy && ctx.pageUnplaced;

		// The page before is Already mine and not placed: its cards are out
		// of the tray, and a new page read would drop them (view.js
		// unplacedPage), so it is placed, or turned back, first.
		if (unplaced) {
			body.replaceChildren(
				h('p', {class: 'scan-muted', id: 'scan-page-unplaced'}, `The page before is Already mine and not placed yet: its ${plural(unplaced, 'card')} ${unplaced === 1 ? 'is' : 'are'} not in the tray. Place it, or turn it to New to my cards, then read the next page.`),
				h('button', {class: 'scan-button scan-primary', id: 'scan-page-unplaced-open', onclick: () => ctx.openPage(), type: 'button'}, 'Open that page'));

			return;
		}

		body.replaceChildren(
			h('p', {class: 'scan-muted', id: 'scan-page-help'}, busy ? 'A page is being read. Its cards join the tray as each pocket is read.' : 'Add a whole page of cards from one photo, or two pages side by side, filling the photo. Set the camera to 3:4, hold the phone flat over it, no zoom, a lamp to the side.'),
			h('div', {'aria-labelledby': titleId, class: 'scan-row', role: 'group'},
				h('button', {class: 'scan-button', disabled: busy, id: 'scan-page-take', onclick: () => ctx.pagePhoto('camera'), type: 'button'}, 'Take a photo'),
				h('button', {class: 'scan-button scan-primary', disabled: busy, id: 'scan-page-pick', onclick: () => ctx.pagePhoto('gallery'), type: 'button'}, 'Choose a photo')));
	}

	refresh();

	return {el, itemId: null, refresh};
}
