// The Checklist screen (route `checklist`, DESIGN.md section 11, "Printable
// Checklist"; plans/checklist-print-plan.md): pick one or more sources, what
// to show, how to sort, and how many columns, see the list as it prints on a
// white sheet, then Print or Copy as text. js/checklist-sources.js reads the
// sources, js/checklist-print.js sorts them and lays them out, and
// css/checklist-print.css holds the print stylesheet, which shows only the
// sheet (body.cl-open hides the rest of the app from the printer, as
// css/placeholder-print.css does for its sheets).
//
// Routes:
//   checklist                       the screen, with the sources it was left with
//   checklist/set/<lang>/<setId>    one set picked
//   checklist/<binder|list|goal|collection>/<id>, checklist/wishlist
//                                   one source picked, in place of the kept ones
//
// The choices are kept on the phone (cardTracker.checklistPrint) so a list
// printed every month is one tap: the sources, Show, Sort, Columns, and the
// sets the Pokémon rows expand into. A source named in the route replaces the
// kept sources, so Print checklist on a set page is one tap and more sources
// are a tap each.
//
// Save as a list (v158, Eric, 2026-12-09; plan section 5): a sheet that says
// what the rows shown would make, which js/checklist-save.js works out, and
// makes it on Save: a custom Pokémon list for the Pokémon rows, wishlist items
// for the missing cards, a hand-picked collection for the owned ones. A toast
// links what was made and Undo takes exactly that away. A family member's
// lens has no Save as a list, as it has no way to write to their account.

import {BASE, backWords, errorText, h} from './dom.js';
import {loadDocument} from './collection.js';
import {createCollection, addToCollection, removeCollection} from './collections.js';
import {createChecklist, deleteChecklist} from './checklists.js';
import {NAME_MAX, cleanName, collectionLine, listLine, madeSentence, planSave, wishlistLine} from './checklist-save.js';
import {UNDO_MS} from './reorder.js';
import {addCardsToWishlist, removeWishes} from './wishlist.js';
import {viewingLanguage, setList} from './catalog.js';
import {SHOWS, SORTS, COLUMN_CHOICES, NOT_IN_SETS, buildGroups, columnsFor, countRows, countsText, lineParts, lineText, listText, listTitle, refFromParams} from './checklist-print.js';
import {defaultSetIds, loadExpansion, loadSources, pokemonTypesIn, seriesChoices, sourceOptions} from './checklist-sources.js';
import {languageLabel} from './languages.js';
import {openDialogSheet} from './sheet.js';
import {lensMember, toast} from './shell.js';

const PREFS_KEY = 'cardTracker.checklistPrint';

const SHOW_LABELS = {both: 'Both', missing: 'Missing', owned: 'Owned'};

const SORT_LABELS = {name: 'Name', number: 'Number', set: 'Set', type: 'Type'};

const COLUMN_LABELS = {2: '2', 3: '3', 4: '4', auto: 'Auto'};

function readPrefs() {
	let saved = {};

	try {
		saved = JSON.parse(localStorage.getItem(PREFS_KEY) || '{}') || {};
	}
	catch {
		saved = {};
	}

	const pick = (value, allowed, fallback) => (allowed.includes(value) ? value : fallback);

	return {
		columns: pick(saved.columns, COLUMN_CHOICES, 'auto'),
		inSets: Array.isArray(saved.inSets) ? saved.inSets.filter((id) => typeof id === 'string') : null,
		show: pick(saved.show, SHOWS, 'missing'),
		sort: pick(saved.sort, SORTS, 'number'),
		sources: Array.isArray(saved.sources) ? saved.sources.filter((ref) => typeof ref === 'string') : [],
	};
}

function savePrefs(prefs) {
	try {
		localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
	}
	catch {
		// Private mode or storage off: the choices last for this visit.
	}
}

async function copyText(text) {
	if (navigator.clipboard && navigator.clipboard.writeText) {
		try {
			await navigator.clipboard.writeText(text);

			return true;
		}
		catch {
			// Fall through to the older method below.
		}
	}

	const area = h('textarea', {class: 'offscreen', readonly: true});

	area.value = text;
	document.body.append(area);
	area.select();
	area.setSelectionRange(0, text.length);

	try {
		return document.execCommand('copy');
	}
	catch {
		return false;
	}
	finally {
		area.remove();
	}
}

const today = () => new Date().toLocaleDateString('en-GB', {day: 'numeric', month: 'long', year: 'numeric'});

// A segmented control of radios (style.css .segmented).
function segmented({id, label, labels, name, onPick, options, value}) {
	return h('div', {'aria-label': label, class: `segmented cl-seg-${options.length}`, id, role: 'radiogroup'},
		options.map((option) => h('label', null,
			h('input', {checked: option === value, name, onchange: () => onPick(option), type: 'radio', value: option}),
			h('span', null, labels[option])
		))
	);
}

// Undo for a save: takes away exactly what it made, by the delete paths the
// screens use (the collection, the wishlist items, the list). Each is tried
// even when an earlier one fails, and the first failure is thrown after.
async function undoMade(made) {
	let failed = null;
	const attempt = async (work) => {
		try {
			await work();
		}
		catch (err) {
			failed = failed || err;
		}
	};

	if (made.collection) {
		await attempt(() => removeCollection(made.collection.id));
	}

	if (made.wishlist && made.wishlist.length) {
		await attempt(() => removeWishes(made.wishlist.map((item) => item.id)));
	}

	if (made.list) {
		await attempt(() => deleteChecklist(made.list.id));
	}

	if (failed) {
		throw failed;
	}
}

export function checklistPrintView(root, params = {}) {
	let alive = true;
	let run = 0;
	const prefs = readPrefs();

	if (params.kind) {
		prefs.sources = [refFromParams(params)];
		savePrefs(prefs);
	}

	// The loaded sources, their names by ref, and what Sort Set expands into.
	let loaded = null;
	let labels = {};
	let typesLoaded = false;
	let expansion = null;
	let expansionKey = '';
	let series = null;

	const back = h('a', {class: 'back', 'data-link': 'lists', href: `${BASE}lists`}, backWords('Lists'));
	const title = h('h2', {id: 'cl-title'}, 'Print a checklist');
	const chips = h('div', {class: 'cl-chips', id: 'cl-chips'});
	const add = h('button', {class: 'button small', id: 'cl-add', onclick: () => openPicker(), type: 'button'}, 'Add a source');
	const sources = h('section', {'aria-labelledby': 'cl-sources-label', class: 'cl-sources'},
		h('h3', {id: 'cl-sources-label'}, 'Sources'), chips, add);
	const showControl = h('div', {class: 'cl-field'}, h('h3', null, 'Show'),
		segmented({id: 'cl-show', label: 'Show', labels: SHOW_LABELS, name: 'cl-show', onPick: (value) => change({show: value}), options: SHOWS, value: prefs.show}));
	const sortControl = h('div', {class: 'cl-field'}, h('h3', null, 'Sort'),
		segmented({id: 'cl-sort', label: 'Sort', labels: SORT_LABELS, name: 'cl-sort', onPick: (value) => change({sort: value}), options: SORTS, value: prefs.sort}));
	const setsButton = h('button', {'aria-haspopup': 'dialog', class: 'cl-sets-button', id: 'cl-sets', onclick: () => openSetsPicker(), type: 'button'});
	const setsControl = h('div', {class: 'cl-field', hidden: true}, h('h3', null, 'In sets'), setsButton);
	const columnsControl = h('div', {class: 'cl-field'}, h('h3', null, 'Columns'),
		segmented({id: 'cl-columns', label: 'Columns', labels: COLUMN_LABELS, name: 'cl-columns', onPick: (value) => change({columns: value}), options: COLUMN_CHOICES, value: prefs.columns}));
	const status = h('p', {'aria-live': 'polite', class: 'muted cl-status', id: 'cl-status'});
	const summary = h('p', {'aria-live': 'polite', class: 'cl-summary', id: 'cl-summary'});
	const printNote = h('p', {class: 'muted cl-printnote', hidden: true, id: 'cl-printnote'});
	const busyNote = h('p', {'aria-live': 'polite', class: 'cl-busy-note', hidden: true, id: 'cl-busy', role: 'status'});
	const sheet = h('div', {'aria-label': 'The checklist as it prints', class: 'cl-sheet', id: 'cl-sheet', role: 'region'});
	const preview = h('div', {class: 'cl-preview', id: 'cl-preview'}, sheet);
	const printButton = h('button', {class: 'primary', disabled: true, id: 'cl-print', onclick: () => printNow(), type: 'button'}, 'Print');
	const copyButton = h('button', {disabled: true, id: 'cl-copy', onclick: () => copyNow(), type: 'button'}, 'Copy as text');
	// Save as a list writes to the person's own account, so a family
	// member's lens has none (it cannot reach this route today, which drops
	// the lens, and the button is left out in case a route ever keeps it).
	const saveButton = lensMember() ? null : h('button', {'aria-describedby': 'cl-savenote', disabled: true, id: 'cl-save', onclick: () => openSaveSheet(), type: 'button'}, 'Save as a list');
	const saveNote = h('p', {class: 'muted cl-savenote', hidden: true, id: 'cl-savenote'});
	const actions = h('div', {class: 'actions cl-actions', 'data-buttons': saveButton ? '3' : '2'}, printButton, copyButton, saveButton);
	const screen = h('div', {class: 'cl-screen', id: 'cl-screen'},
		back, title,
		h('p', {class: 'muted cl-lead'}, lensMember() ? 'Pick what to list, then print it, or copy it as text.' : 'Pick what to list, then print it, copy it as text, or save it as a list.'),
		sources, showControl, sortControl, setsControl, columnsControl, status, summary, printNote, busyNote, preview, saveNote, actions);

	root.append(screen);
	document.title = 'Print a checklist | Card Tracker';
	document.body.classList.add('cl-open');

	// What a change to a choice redraws: a new source or the first Sort
	// Type reads again; the rest only lays the rows out again.
	//
	// Every change says at once that the list is being arranged, and lets
	// the screen show it before any work starts (Eric, 2026-12-10: the
	// screen froze with nothing on it). Columns only lay the rows out again.
	function change(patch) {
		const before = {...prefs};

		Object.assign(prefs, patch);
		savePrefs(prefs);

		if (Object.keys(patch).length === 1 && 'columns' in patch) {
			layoutColumns();

			return;
		}

		if (patch.sources || (patch.sort === 'type' && !typesLoaded && before.sort !== 'type')) {
			load();
		}
		else {
			const mine = ++run;

			setBusy('Arranging the list...');
			nextPaint().then(() => (alive && mine === run ? expand() : null)).then(() => (alive && mine === run ? draw() : null));
		}
	}

	// The screen gets to paint (the busy line, the radio just tapped) before
	// the next piece of work.
	const nextPaint = () => new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));

	// The busy line and the dimmed list show while the rows are made; the
	// sheet's aria-busy stays true until the Save plan is done too, and
	// reads false only once everything on the screen is up to date.
	function setBusy(words) {
		busyNote.textContent = words || '';
		busyNote.hidden = !words;
		preview.classList.toggle('cl-busy', Boolean(words));

		if (words) {
			sheet.setAttribute('aria-busy', 'true');
		}
	}

	const settled = () => sheet.setAttribute('aria-busy', 'false');

	// The columns chosen (Auto from the longest line), and as many of them
	// as fit this screen: one below 480 px, two below 900 px, else all
	// (css/checklist-print.css reads --cl-screen-columns). The paper always
	// gets the columns chosen.
	const twoFit = window.matchMedia('(min-width: 480px)');
	const allFit = window.matchMedia('(min-width: 900px)');
	let laid = null;

	function layoutColumns() {
		if (!laid) {
			return;
		}

		const columns = columnsFor(prefs.columns, laid.groups, {grouped: laid.grouped});
		const onScreen = Math.min(columns, allFit.matches ? 4 : twoFit.matches ? 2 : 1);

		sheet.dataset.columns = String(columns);
		laid.body.style.setProperty('--cl-columns', String(columns));
		laid.body.style.setProperty('--cl-screen-columns', onScreen > 1 ? String(onScreen) : 'auto');
		printNote.textContent = `Prints on A4 in ${columns} columns${onScreen < columns ? ` (${onScreen} ${onScreen === 1 ? 'fits' : 'fit'} on this screen)` : ''}`;
	}

	twoFit.addEventListener('change', layoutColumns);
	allFit.addEventListener('change', layoutColumns);

	function drawChips() {
		const unread = new Set(loaded ? loaded.unread : []);

		chips.replaceChildren(...prefs.sources.map((ref) => h('span', {class: 'cl-chip', 'data-ref': ref, ...(unread.has(ref) ? {'data-unread': 'true'} : {})},
			h('span', {class: 'cl-chip-name'}, labels[ref] || ref),
			unread.has(ref) ? h('span', {class: 'cl-chip-unread'}, 'not read') : null,
			h('button', {'aria-label': `Remove ${labels[ref] || ref}`, class: 'cl-chip-remove', onclick: () => change({sources: prefs.sources.filter((one) => one !== ref)}), type: 'button'}, '×'))));
	}

	// ---------------------------------------------------------- reading

	async function load() {
		const mine = ++run;

		drawChips();

		if (!prefs.sources.length) {
			loaded = null;
			expansion = null;
			draw();

			return;
		}

		status.textContent = 'Reading your sources...';
		setBusy('Reading your sources...');
		printButton.disabled = true;
		copyButton.disabled = true;
		await nextPaint();

		try {
			const needTypes = prefs.sort === 'type' || typesLoaded;
			const result = await loadSources({
				needTypes,
				onProgress: (step) => {
					if (alive && mine === run) {
						status.textContent = step.stage === 'types' ? 'Downloading the energy types (once).' : step.stage === 'list' ? 'Downloading the card list (once, about 750 KB).' : 'Reading your sources...';
					}
				},
				refs: prefs.sources,
			});

			if (!alive || mine !== run) {
				return;
			}

			typesLoaded = typesLoaded || needTypes;
			loaded = result;
			labels = {...labels, ...result.labels};

			if (result.gone.length) {
				prefs.sources = prefs.sources.filter((ref) => !result.gone.includes(ref));
				savePrefs(prefs);
			}

			expansion = null;
			expansionKey = '';
			await expand();

			if (alive && mine === run) {
				status.textContent = '';
				await draw();
			}
		}
		catch (err) {
			if (alive && mine === run) {
				loaded = null;
				status.textContent = `The checklist could not be read. ${errorText(err)}`;
				await draw();
			}
		}
	}

	// Sort Set reads the cards of the Pokémon in the picked sets.
	async function expand() {
		// Sort Type lists a Pokémon under its types in the same picked sets,
		// so it needs the series for the In sets default too.
		if (alive && loaded && prefs.sort === 'type' && loaded.rows.some((row) => row.kind === 'pokemon')) {
			series = series || await seriesChoices().catch(() => []);

			return;
		}

		if (!alive || !loaded || prefs.sort !== 'set' || !loaded.rows.some((row) => row.kind === 'pokemon')) {
			return;
		}

		series = series || await seriesChoices().catch(() => []);

		const picked = pickedSets();
		const key = `${loaded.rows.length}|${picked.join(',')}`;

		if (key === expansionKey && expansion) {
			return;
		}

		const mine = run;

		status.textContent = 'Reading the cards of the sets...';
		setBusy('Reading the cards of the sets...');

		const result = await loadExpansion({context: loaded.context, pickedSets: picked, rows: loaded.rows});

		if (alive && mine === run) {
			expansion = result;
			expansionKey = key;
			status.textContent = '';
		}
	}

	const pickedSets = () => (prefs.inSets || defaultSetIds(series || []));

	// ---------------------------------------------------------- drawing

	// What the copy and the Save plan are made from, kept from the last
	// draw, so neither is worked out until it is asked for.
	let drawnArgs = null;
	let drawRun = 0;

	// Rows are made in slices of ROWS_PER_SLICE, off the page, with the
	// screen free between slices, and put on the page in one go: a few
	// thousand rows made at once froze the screen (Eric, 2026-12-10).
	const ROWS_PER_SLICE = 200;

	async function draw() {
		const mine = ++drawRun;

		drawChips();

		const rows = loaded ? loaded.rows : [];
		const hasPokemon = rows.some((row) => row.kind === 'pokemon');

		setsControl.hidden = !((prefs.sort === 'set' || prefs.sort === 'type') && hasPokemon);
		setsButton.textContent = setsSummary();

		const notes = loaded ? loaded.notes.concat(expansion && prefs.sort === 'set' ? expansion.notes : []) : [];

		if (!loaded) {
			sheet.replaceChildren(h('p', {class: 'cl-empty'}, prefs.sources.length ? 'Reading your sources...' : 'Add a source to start a list.'));
			summary.textContent = '';
			printNote.hidden = true;
			printButton.disabled = true;
			copyButton.disabled = true;
			drawSave(null);
			drawnArgs = null;
			laid = null;
			setBusy(prefs.sources.length && !status.textContent ? 'Reading your sources...' : '');

			if (!prefs.sources.length || status.textContent) {
				settled();
			}

			return;
		}

		const names = loaded.titles;
		const counts = countRows(rows);
		const expander = prefs.sort === 'set' && expansion ? expansion : null;
		const typesOf = prefs.sort === 'type' && hasPokemon ? pokemonTypesIn(loaded.context, pickedSets()) : null;
		const groups = buildGroups({expand: expander, rows, show: prefs.show, sort: prefs.sort, typesOf});
		const grouped = prefs.sort === 'set';
		const lines = groups.reduce((sum, group) => sum + group.entries.length, 0);
		const body = h('div', {class: 'cl-cols'});
		let made = 0;

		setBusy(lines > ROWS_PER_SLICE ? 'Arranging the list...' : busyNote.hidden ? '' : busyNote.textContent);

		for (const group of groups) {
			if (group.heading) {
				body.append(h('h4', {class: 'cl-heading'}, group.heading));
			}

			for (const item of group.entries) {
				body.append(lineNode(item, {grouped: grouped && group.heading !== NOT_IN_SETS}));

				if (++made % ROWS_PER_SLICE === 0) {
					await nextPaint();

					if (!alive || mine !== drawRun) {
						return;
					}
				}
			}
		}

		drawnArgs = {counts, groups, names, show: prefs.show, sort: prefs.sort};
		summary.textContent = `${listTitle(names, prefs.show)}. ${countsText(counts, prefs.show)}.`;
		status.replaceChildren(...notes.map((note) => h('span', {class: 'cl-note'}, note, ' ')));
		laid = {body, grouped, groups};
		layoutColumns();
		printNote.hidden = !lines;
		sheet.replaceChildren(
			h('header', {class: 'cl-head'},
				h('h3', {class: 'cl-sheet-title'}, listTitle(names, prefs.show)),
				h('p', {class: 'cl-sheet-meta'}, `${today()} · ${countsText(counts, prefs.show)}`)),
			lines ? body : h('p', {class: 'cl-empty'}, !names.length && loaded.unread.length ? 'None of the picked sources could be read now.' : prefs.show === 'missing' ? 'Nothing is missing from these sources.' : prefs.show === 'owned' ? 'Nothing is owned from these sources yet.' : 'These sources have nothing in them.')
		);
		printButton.disabled = !lines;
		copyButton.disabled = !lines;
		setBusy('');

		// The Save plan reads every copy in the document, so it waits for
		// the list to be on screen.
		if (saveButton) {
			saveButton.disabled = true;
			await nextPaint();

			if (!alive || mine !== drawRun || !loaded) {
				return;
			}

			drawSave(planNow(loaded.context.doc));
		}

		settled();
	}

	// What the rows shown would save, from the document as given.
	function planNow(doc) {
		return planSave({entries: (doc.cards || []).filter((entry) => !entry.deleted_at), names: loaded.titles, rows: loaded.rows, show: prefs.show, wishlist: doc.wishlist || []});
	}

	// The Save as a list button is on while the rows give something to save,
	// and says why it is off when they give nothing.
	function drawSave(plan) {
		if (!saveButton) {
			return;
		}

		const can = Boolean(plan) && !plan.nothing;

		saveButton.disabled = !can;
		saveNote.textContent = plan && plan.nothing ? plan.nothing : '';
		saveNote.hidden = !(plan && plan.nothing);
	}

	function lineNode(item, options) {
		const parts = lineParts(item, options);

		return h('div', {class: `cl-row cl-${item.row.kind}`, 'data-state': parts.box, 'data-text': lineText(parts)},
			h('span', {'aria-hidden': 'true', class: `cl-box cl-box-${parts.box}`}),
			h('span', {class: 'cl-text'},
				parts.num ? h('span', {class: 'cl-num'}, parts.num) : null,
				' ',
				h('span', {class: 'cl-name'}, parts.name),
				parts.tag ? h('span', {class: 'cl-tag'}, parts.tag) : null,
				parts.wished.length ? h('span', {class: 'cl-wish'}, ` → ${parts.wished.join('; ')}`) : null),
			h('span', {class: 'cl-sr'}, parts.box === 'owned' ? ' (owned)' : ' (missing)'));
	}

	function setsSummary() {
		const ids = new Set(pickedSets());

		if (!series) {
			return prefs.inSets ? `${ids.size} sets` : 'The newest series';
		}

		const whole = series.filter((serie) => serie.sets.length && serie.sets.every((set) => ids.has(set.id)));
		const loose = [...ids].filter((id) => !whole.some((serie) => serie.sets.some((set) => set.id === id))).length;
		const parts = [...whole.map((serie) => serie.name), ...(loose ? [`${loose} more ${loose === 1 ? 'set' : 'sets'}`] : [])];

		return parts.length ? parts.join(', ') : 'No sets picked';
	}

	// ------------------------------------------------------------ output

	async function printNow() {
		if (!sheet.querySelector('.cl-row')) {
			return;
		}

		// The page is drawn, and the font is in: print what is on the sheet.
		try {
			await document.fonts.ready;
		}
		catch {
			// Print anyway.
		}

		await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));

		if (alive) {
			window.print();
		}
	}

	async function copyNow() {
		const text = drawnArgs ? listText(drawnArgs) : '';

		toast(text && await copyText(text) ? 'Checklist copied.' : 'The checklist could not be copied. Press and hold the list to select it instead.');
	}

	// ----------------------------------------------------------- sheets

	// Add a source: tabs for Sets, Binders, Lists, Wishlist, and Collections,
	// each with search, ticked as many as wanted. Closing the sheet reads
	// the sources again when the ticks changed.
	async function openPicker() {
		let options;
		let sets = null;

		try {
			options = sourceOptions(await loadDocument());
			sets = await setList(viewingLanguage()).then((hit) => hit.data, () => null);
		}
		catch (err) {
			toast(`The sources could not be read. ${errorText(err)}`);

			return;
		}

		const lang = viewingLanguage();
		const tabs = [
			{id: 'sets', label: 'Sets', items: (sets || []).flatMap((serie) => (serie.sets || []).map((set) => ({detail: `${serie.name}${set.code ? ` · ${set.code}` : ''}`, name: set.name, ref: `set:${lang}:${set.id}`})))},
			{id: 'binders', label: 'Binders', items: options.binders},
			{id: 'lists', label: 'Lists', items: options.lists},
			{id: 'wishlist', label: 'Wishlist', items: options.wishlist},
			{id: 'collections', label: 'Collections', items: options.collections},
		];
		const chosen = new Set(prefs.sources);
		let active = 'sets';
		let query = '';
		const search = h('input', {'aria-label': 'Search', autocomplete: 'off', class: 'cl-search', id: 'cl-search', placeholder: 'Search', type: 'search'});
		const tabList = h('div', {class: 'cl-tabs', role: 'tablist'});
		const list = h('div', {class: 'cl-options', id: 'cl-options'});
		const done = h('button', {class: 'primary', id: 'cl-picker-done', type: 'button'}, 'Done');
		const box = h('dialog', {'aria-label': 'Add a source', class: 'sheet cl-picker', id: 'cl-picker'},
			h('h3', null, 'Add a source'),
			h('p', {class: 'muted'}, lang === 'en' ? 'Sets are listed in English.' : `Sets are listed in ${languageLabel(lang)}.`),
			tabList, search, list,
			h('div', {class: 'button-row'}, done));

		function drawTabs() {
			tabList.replaceChildren(...tabs.map((tab) => h('button', {
				'aria-selected': String(tab.id === active),
				class: tab.id === active ? 'cl-tab on' : 'cl-tab',
				'data-tab': tab.id,
				onclick: () => {
					active = tab.id;
					drawTabs();
					drawOptions();
				},
				role: 'tab',
				type: 'button',
			}, tab.label)));
		}

		function drawOptions() {
			const tab = tabs.find((one) => one.id === active);
			const words = query.toLowerCase().split(/\s+/).filter(Boolean);
			const items = tab.items.filter((item) => words.every((word) => `${item.name} ${item.detail} ${item.ref}`.toLowerCase().includes(word)));

			list.replaceChildren(...(items.length ? items.map((item) => h('label', {class: 'cl-option'},
				h('input', {checked: chosen.has(item.ref), onchange: (event) => {
					if (event.target.checked) {
						chosen.add(item.ref);
						labels[item.ref] = item.name;
					}
					else {
						chosen.delete(item.ref);
					}
				}, type: 'checkbox'}),
				h('span', {class: 'cl-option-text'}, h('span', {class: 'cl-option-name'}, item.name), h('span', {class: 'muted'}, item.detail))))
				: [h('p', {class: 'muted'}, tab.items.length ? 'Nothing matches.' : 'Nothing here yet.')]));
		}

		search.addEventListener('input', () => {
			query = search.value;
			drawOptions();
		});
		drawTabs();
		drawOptions();

		root.append(box);

		const handle = openDialogSheet(box, {
			onClose: () => {
				box.remove();

				const next = [...prefs.sources.filter((ref) => chosen.has(ref)), ...[...chosen].filter((ref) => !prefs.sources.includes(ref))];

				if (next.join('|') !== prefs.sources.join('|') && alive) {
					change({sources: next});
				}
			},
		});

		done.addEventListener('click', () => handle.close());
		search.focus();
	}

	// Save as a list: a sheet that says what the rows shown would make, one
	// part each with a checkbox (all ticked), and makes it on Save. The rows
	// are the underlying ones, so Sort and the card expansion change
	// nothing. The plan is worked out from the document as it is when the
	// sheet opens.
	async function openSaveSheet() {
		if (!loaded || !saveButton) {
			return;
		}

		let plan;

		try {
			plan = planNow(await loadDocument());
		}
		catch (err) {
			toast(`The list could not be read. ${errorText(err)}`);

			return;
		}

		if (plan.nothing) {
			drawSave(plan);

			return;
		}

		const nameInput = (id, label, value) => h('input', {'aria-label': label, autocomplete: 'off', class: 'search cl-save-name', id, maxlength: NAME_MAX, type: 'text', value});
		const parts = [];

		if (plan.list) {
			parts.push({id: 'list', input: nameInput('cl-save-list-name', 'Name of the Pokémon list', plan.list.name), line: listLine(plan.list)});
		}

		if (plan.wishlist) {
			parts.push({id: 'wishlist', input: null, line: wishlistLine(plan.wishlist)});
		}

		if (plan.collection) {
			parts.push({id: 'collection', input: nameInput('cl-save-collection-name', 'Name of the collection', plan.collection.name), line: collectionLine(plan.collection)});
		}

		const error = h('p', {'aria-live': 'polite', class: 'form-error', id: 'cl-save-error'});
		const cancel = h('button', {id: 'cl-save-cancel', type: 'button'}, 'Cancel');
		const go = h('button', {class: 'primary', id: 'cl-save-go', type: 'button'}, 'Save');
		const boxes = new Map();
		const rowsOf = parts.map((part) => {
			const box = h('input', {checked: true, 'data-part': part.id, id: `cl-save-${part.id}`, onchange: () => {
				if (part.input) {
					part.input.disabled = !box.checked;
				}

				go.disabled = ![...boxes.values()].some((one) => one.checked);
			}, type: 'checkbox'});

			boxes.set(part.id, box);

			return h('div', {class: 'cl-save-part', 'data-part': part.id},
				h('label', {class: 'cl-option'}, box, h('span', {class: 'cl-option-text'}, h('span', {class: 'cl-option-name'}, part.line))),
				part.input);
		});
		const dialog = h('dialog', {'aria-label': 'Save as a list', class: 'sheet cl-picker cl-save-sheet', id: 'cl-save-sheet'},
			h('h3', null, 'Save as a list'),
			h('p', {class: 'muted'}, `This makes a copy of what the list shows now (${SHOW_LABELS[prefs.show]}). It does not change when your cards do, except a Pokémon list, which ticks itself as cards arrive.`),
			rowsOf, error,
			h('div', {class: 'button-row'}, cancel, go));

		root.append(dialog);

		let saving = false;
		const handle = openDialogSheet(dialog, {onClose: () => dialog.remove()});

		cancel.addEventListener('click', () => handle.close());
		go.addEventListener('click', async () => {
			if (saving) {
				return;
			}

			saving = true;
			go.disabled = true;
			error.textContent = '';

			const made = {};
			const on = (id) => boxes.has(id) && boxes.get(id).checked;
			const nameOf = (part, fallback) => cleanName(part.input.value) || fallback;

			try {
				if (on('list')) {
					made.list = await createChecklist({dex_list: plan.list.dex, kind: 'custom_pokemon', name: nameOf(parts.find((part) => part.id === 'list'), plan.list.name)});
				}

				if (on('wishlist')) {
					made.wishlist = await addCardsToWishlist(plan.wishlist.add);
				}

				if (on('collection')) {
					made.collection = await createCollection({kind: 'hand', name: nameOf(parts.find((part) => part.id === 'collection'), plan.collection.name)});
					await addToCollection(made.collection.id, plan.collection.entryIds);
				}
			}
			catch (err) {
				// All or nothing: what was made before the failure goes again.
				await undoMade(made).catch(() => {});
				error.textContent = `Nothing was saved. ${errorText(err)}`;
				saving = false;
				go.disabled = false;

				return;
			}

			handle.close();
			toast(h('span', null, ...madeSentence(made).map((piece) => (typeof piece === 'string' ? piece : h('a', {'data-link': piece.route, href: `${BASE}${piece.route}`}, piece.text)))), {
				action: async () => {
					try {
						await undoMade(made);
						toast('Undone. What the save made is gone.');
					}
					catch (err) {
						toast(`Could not undo all of it. ${errorText(err)}`);
					}
				},
				actionLabel: 'Undo',
				key: 'checklist-save',
				timeout: UNDO_MS,
			});
		});
	}

	// In sets: the sets the Pokémon rows expand into, by series, each set
	// tickable.
	async function openSetsPicker() {
		series = series || await seriesChoices().catch(() => []);

		const chosen = new Set(pickedSets());
		const list = h('div', {class: 'cl-options', id: 'cl-set-options'});
		const done = h('button', {class: 'primary', id: 'cl-sets-done', type: 'button'}, 'Done');
		const box = h('dialog', {'aria-label': 'In sets', class: 'sheet cl-picker', id: 'cl-sets-picker'},
			h('h3', null, 'In sets'),
			h('p', {class: 'muted'}, 'Each Pokémon is listed with its cards in these sets. The newest series start ticked.'),
			list, h('div', {class: 'button-row'}, done));

		function drawSeries() {
			list.replaceChildren(...series.map((serie) => {
				const ticked = serie.sets.filter((set) => chosen.has(set.id)).length;
				const all = h('input', {'aria-label': `Every set in ${serie.name}`, checked: ticked === serie.sets.length && ticked > 0, 'data-series': serie.id, onchange: (event) => {
					serie.sets.forEach((set) => (event.target.checked ? chosen.add(set.id) : chosen.delete(set.id)));
					drawSeries();
				}, type: 'checkbox'});

				all.indeterminate = ticked > 0 && ticked < serie.sets.length;

				return h('details', {class: 'cl-series', open: ticked > 0 && ticked < serie.sets.length ? true : null},
					h('summary', null, all, h('span', {class: 'cl-option-name'}, serie.name), h('span', {class: 'muted'}, ` ${ticked} of ${serie.sets.length}`)),
					serie.sets.map((set) => h('label', {class: 'cl-option cl-set-option'},
						h('input', {checked: chosen.has(set.id), 'data-set': set.id, onchange: (event) => {
							event.target.checked ? chosen.add(set.id) : chosen.delete(set.id);
							const row = event.target.closest('details');

							row.querySelector('summary .muted').textContent = ` ${serie.sets.filter((one) => chosen.has(one.id)).length} of ${serie.sets.length}`;
							const parent = row.querySelector('summary input');
							const count = serie.sets.filter((one) => chosen.has(one.id)).length;

							parent.checked = count === serie.sets.length;
							parent.indeterminate = count > 0 && count < serie.sets.length;
						}, type: 'checkbox'}),
						h('span', {class: 'cl-option-name'}, set.name))));
			}));
		}

		drawSeries();

		root.append(box);

		const handle = openDialogSheet(box, {
			onClose: () => {
				box.remove();

				const next = [...chosen].sort();

				if (alive && next.join('|') !== [...pickedSets()].sort().join('|')) {
					change({inSets: next});
				}
			},
		});

		done.addEventListener('click', () => handle.close());
	}

	drawChips();
	draw();
	load();

	return () => {
		alive = false;
		document.body.classList.remove('cl-open');
	};
}

export const CHECKLIST_ROUTES = [
	{pattern: /^checklist$/, render: checklistPrintView, tab: 'lists', title: 'Print a checklist | Card Tracker'},
	{keys: ['kind'], pattern: /^checklist\/(wishlist)$/, render: checklistPrintView, tab: 'lists', title: 'Print a checklist | Card Tracker'},
	{keys: ['kind', 'lang', 'id'], pattern: /^checklist\/(set)\/([^/]+)\/([^/]+)$/, render: checklistPrintView, tab: 'lists', title: 'Print a checklist | Card Tracker'},
	{keys: ['kind', 'id'], pattern: /^checklist\/(binder|list|goal|collection)\/([^/]+)$/, render: checklistPrintView, tab: 'lists', title: 'Print a checklist | Card Tracker'},
];
