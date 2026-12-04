// The form part of a binder made from a list (js/binder-rules.js): which
// cards, in which order, and the pocket size, with the count of pockets and
// pages as the choice changes. js/binders-view.js puts it in its binder
// form in place of the grid and pages, for a new binder and for Edit.

import {presetFor, presetPicker} from './binder-presets.js';
import {h} from './dom.js';
import {filterOptions} from './filter-bar.js';
import {formatCount, plural} from './format.js';
import {LANGUAGES, languageLabel} from './catalog.js';
import {FILTER_FIELDS, MAX_PAGES, MAX_SOURCES, cleanBinderRule, checkBinderRule, checkFits, extraPagesOf, layoutWaits, listPageCount, ordersFor, ordersForKinds, pagesFor} from './binder-rules.js';
import {filterItems, loadRuleItems, sourceChoices, sourceEntry} from './binder-sources.js';
import {gapText} from './goals.js';

const KINDS = [
	{label: 'Checklist', value: 'checklist'},
	{label: 'Collection', value: 'collection'},
	{label: 'Goal', value: 'goal'},
	{label: 'Filter', value: 'filter'},
];

const FILTER_LABELS = {language: 'Language', rarity: 'Rarity', region: 'Region', set: 'Set', type: 'Type'};

// The filter's choices offered: region, set, type, and language (rarity
// too when the cards have it), from the owned cards, with "Any" first.
const OFFERED = ['region', 'set', 'type', 'language'];

const choice = (value, label) => h('option', {value}, label);

// The labels of the filter's stored values ({field: {value: label}}), for
// sourceText.
export function filterLabels(doc, index) {
	const options = filterOptions(filterItems(doc.cards, index));
	const out = {};

	for (const field of FILTER_FIELDS) {
		out[field] = Object.fromEntries((options[field] || []).map((option) => [option.value, option.label]));
	}

	for (const lang of LANGUAGES) {
		out.language[lang.code] = out.language[lang.code] || languageLabel(lang.code);
	}

	return out;
}

// The section: {element, fields(), rule(), ready(), nameHint()}.
//   fields()   {rows, cols, preset, page_count, extra_pages} for the binder
//              form; the pages follow the pockets counted last, plus the
//              extra pages after the list (Eric, 2026-11-24)
//   rule()     the rule, checked (throws words for the form)
//   ready()    resolves the source's items for the rule now ({items, ...},
//              js/binder-sources.js loadRuleItems)
//   nameHint() the list's name, for a binder left unnamed
// start: {binder} to edit, or {kind, id} to preselect a list, and rows and
// cols for the pocket size to start on (Make a list binder from this starts
// on the hand-made binder's own grid).
//
// Several lists (Eric, 2026-11-24): the source chosen above is the first;
// Add another list adds a row under it, a checklist, collection, or goal,
// each with Remove. The lists keep the order they were added in, each kept
// together (js/binder-rules.js joinListItems). An added row offers no
// filter, whose four choices would not fit a row at 390 px; a filter can
// still be the first.
export function ruleSection({binder = null, doc, index, onChange = () => {}, start = {}}) {
	const rule = binder ? cleanBinderRule(binder.rule) : null;
	const choices = sourceChoices(doc);
	// The kinds of list an added row offers, as [kind, group label]; its
	// options' values are '<kind>:<id>'.
	const LIST_GROUPS = [['checklist', 'Checklists'], ['collection', 'Collections'], ['goal', 'Goals']];
	const anyList = LIST_GROUPS.some(([value]) => choices[value].length);
	const firstKind = (rule && rule.source.kind) || start.kind || KINDS.find((kind) => kind.value === 'filter' || choices[kind.value].length).value;
	const kindGroup = h('div', {'aria-label': 'Made from', class: 'segmented rule-kinds', id: 'rule-kind', role: 'radiogroup'},
		KINDS.map(({label, value}) => h('label', null,
			h('input', {checked: value === firstKind, name: 'rule-kind', type: 'radio', value}),
			h('span', null, label))));
	const listSelect = h('select', {'aria-label': 'List', id: 'rule-list'});
	const listWrap = h('span', {class: 'select-wrap', id: 'rule-list-wrap'}, listSelect);
	const listNote = h('p', {class: 'muted', id: 'rule-list-note'});
	const options = filterOptions(filterItems(doc.cards, index));
	const filterSelects = Object.fromEntries(OFFERED.map((field) => [field, h('select', {'aria-label': FILTER_LABELS[field], id: `rule-filter-${field}`},
		choice('', `Any ${FILTER_LABELS[field].toLowerCase()}`),
		(field === 'language' && !(options.language || []).length
			? LANGUAGES.map((lang) => ({label: lang.label, value: lang.code}))
			: options[field] || []).map((option) => choice(option.value, option.label)))]));
	const filterBox = h('div', {class: 'rule-filters', id: 'rule-filters'},
		OFFERED.map((field) => h('label', {class: 'rule-filter'}, h('span', {class: 'field-label'}, FILTER_LABELS[field]), h('span', {class: 'select-wrap'}, filterSelects[field]))));
	const orderSelect = h('select', {'aria-label': 'Order', id: 'rule-order'});
	const rowsSelect = h('select', {'aria-label': 'Rows', id: 'binder-rows'}, [1, 2, 3, 4, 5].map((n) => choice(n, `${n} ${n === 1 ? 'row' : 'rows'}`)));
	const colsSelect = h('select', {'aria-label': 'Columns', id: 'binder-cols'}, [1, 2, 3, 4, 5].map((n) => choice(n, `${n} ${n === 1 ? 'column' : 'columns'}`)));
	const count = h('p', {'aria-live': 'polite', class: 'muted', id: 'rule-count'});
	// The lists added after the first (addRow), in the order added.
	const moreRows = [];
	const moreBox = h('div', {'aria-label': 'Then, after it', class: 'rule-more', id: 'rule-more', role: 'group'},
		h('span', {class: 'field-label'}, 'Then, after it'));
	const addButton = h('button', {class: 'small', id: 'rule-add-list', type: 'button'}, 'Add another list');
	// One pocket per form (rule forms, js/forms.js), offered while a
	// checklist is among the lists; off by default.
	const formsBox = h('input', {checked: Boolean(rule && rule.forms), id: 'rule-forms', role: 'switch', type: 'checkbox'});
	const formsRow = h('div', {class: 'rule-forms', id: 'rule-forms-row'},
		h('label', {class: 'pc-switch', for: 'rule-forms'}, formsBox, h('span', {class: 'pc-switch-track', 'aria-hidden': 'true'}), h('span', null, 'One pocket per form')),
		h('p', {class: 'muted', id: 'rule-forms-hint'}, 'Meowstic ♂ and ♀ get a pocket each, and so do regional forms.'));
	const anyChecklist = () => kind() === 'checklist' || moreRows.some((row) => row.kind() === 'checklist');

	formsBox.setAttribute('aria-describedby', 'rule-forms-hint');
	// Blank pages after the list's pockets (js/binder-rules.js extraPagesOf).
	const extraPages = h('input', {class: 'search', id: 'rule-extra-pages', inputmode: 'numeric', max: MAX_PAGES, min: 0, type: 'number', value: String(extraPagesOf(binder))});
	const extra = () => {
		const n = Number(extraPages.value || 0);

		return Number.isInteger(n) && n > 0 ? n : 0;
	};
	let counted = null;
	// The card index as the last count left it, with the Pokédex numbers it read.
	let known = index;
	let asked = 0;
	let pending = null;
	// An order picked by hand stays; until then a new binder starts on the
	// order its list suggests (a Pokémon goal's oldest set first,
	// js/binder-sources.js sourceChoices), else the first.
	let orderPicked = false;

	rowsSelect.value = String(binder ? binder.rows : start.rows || 3);
	colsSelect.value = String(binder ? binder.cols : start.cols || 3);

	if (rule && rule.source.kind === 'filter') {
		for (const field of OFFERED) {
			const value = (rule.source.filter[field] || [])[0] || '';

			if (value && ![...filterSelects[field].options].some((option) => option.value === value)) {
				filterSelects[field].append(choice(value, value));
			}

			filterSelects[field].value = value;
		}
	}

	const kind = () => kindGroup.querySelector('input:checked').value;

	// Pocket sizes fill in the grid; their page counts do not apply, since
	// the pages follow the cards.
	const presets = presetPicker({
		onPick: (picked) => {
			if (!picked.rows) {
				rowsSelect.focus();

				return;
			}

			rowsSelect.value = String(picked.rows);
			colsSelect.value = String(picked.cols);
			recount();
		},
		value: presetFor({cols: colsSelect.value, page_count: 40, rows: rowsSelect.value}),
	});

	function fillList() {
		const list = choices[kind()] || [];
		const wanted = (rule && rule.source.kind === kind() && rule.source.id) || (start.kind === kind() && start.id) || listSelect.value;

		listSelect.replaceChildren(...list.map((item) => choice(item.id, item.name)));

		if (rule && rule.source.kind === kind() && !list.some((item) => item.id === rule.source.id)) {
			listSelect.prepend(choice(rule.source.id, 'The list it was made from (deleted)'));
		}

		if ([...listSelect.options].some((option) => option.value === wanted)) {
			listSelect.value = wanted;
		}

		const none = kind() !== 'filter' && !listSelect.options.length;

		listNote.textContent = none ? `You have no ${kind()}s yet. Make one in the Lists tab, or use a filter.` : '';
		listWrap.hidden = kind() === 'filter' || none;
		filterBox.hidden = kind() !== 'filter';

		fillOrders();
		suggestOrder();
	}

	// The orders every list allows: a checklist among them allows only
	// Pokédex number and name.
	function fillOrders() {
		const orders = ordersForKinds([kind(), ...moreRows.map((row) => row.kind())]);
		const keep = (!orderPicked && rule && orders.some((order) => order.value === rule.order) && rule.order) || orderSelect.value;

		orderSelect.replaceChildren(...orders.map((order) => choice(order.value, order.label)));

		if (orders.some((order) => order.value === keep)) {
			orderSelect.value = keep;
		}
	}

	// An added list's row: a select of every checklist, collection, and goal,
	// and Remove. value: '<kind>:<id>' to start on; a list deleted since
	// stays, named so, until it is removed or changed.
	function addRow(value = null) {
		const select = h('select', {class: 'rule-more-list'},
			LIST_GROUPS.filter(([group]) => choices[group].length).map(([group, label]) => h('optgroup', {label},
				choices[group].map((item) => choice(`${group}:${item.id}`, item.name)))));
		const used = new Set([draftFirst(), ...moreRows.map((row) => row.source())].map((source) => source && `${source.kind}:${source.id}`));

		if (value && ![...select.options].some((option) => option.value === value)) {
			select.prepend(choice(value, 'A list it was made from (deleted)'));
		}

		select.value = value || ([...select.options].find((option) => !used.has(option.value)) || select.options[0] || {}).value || '';

		const remove = h('button', {class: 'small rule-more-remove', type: 'button'}, 'Remove');
		const element = h('div', {class: 'rule-more-row'}, h('span', {class: 'select-wrap'}, select), remove);
		const row = {
			element,
			kind: () => select.value.slice(0, select.value.indexOf(':')),
			name: () => (select.selectedOptions[0] ? select.selectedOptions[0].textContent : ''),
			source: () => (select.value ? {id: select.value.slice(select.value.indexOf(':') + 1), kind: select.value.slice(0, select.value.indexOf(':'))} : null),
		};
		const label = () => {
			const n = moreRows.indexOf(row) + 2;

			select.setAttribute('aria-label', `List ${n}`);
			remove.setAttribute('aria-label', `Remove list ${n}, ${row.name()}`);
		};

		row.label = label;
		select.addEventListener('change', () => {
			label();
			listsChanged();
		});
		remove.addEventListener('click', () => {
			const at = moreRows.indexOf(row);

			moreRows.splice(at, 1);
			element.remove();
			listsChanged();
			(moreRows[at] ? moreRows[at].element.querySelector('select') : addButton).focus();
		});
		moreRows.push(row);
		moreBox.append(element);
		label();

		return row;
	}

	function drawMore() {
		formsRow.hidden = !anyChecklist();
		moreRows.forEach((row) => row.label());
		moreBox.hidden = !moreRows.length;
		addButton.hidden = !anyList || moreRows.length + 1 >= MAX_SOURCES;
	}

	function listsChanged() {
		drawMore();
		fillOrders();
		recount();
	}

	function suggestOrder() {
		if (rule || orderPicked) {
			return;
		}

		const item = (choices[kind()] || []).find((one) => one.id === listSelect.value);
		const wanted = (item && item.order) || ordersFor(kind())[0].value;

		if ([...orderSelect.options].some((option) => option.value === wanted)) {
			orderSelect.value = wanted;
		}
	}

	// The first list's source as the form has it.
	function draftFirst() {
		if (kind() === 'filter') {
			const filter = {};

			for (const field of OFFERED) {
				if (filterSelects[field].value) {
					filter[field] = [filterSelects[field].value];
				}
			}

			// A field the screen does not offer (rarity) stays as it was.
			if (rule && rule.source.kind === 'filter' && rule.source.filter.rarity) {
				filter.rarity = rule.source.filter.rarity;
			}

			return {filter, kind: 'filter'};
		}

		return {id: listSelect.value, kind: kind()};
	}

	// The rule as the form has it: sources only with an added list.
	function draft() {
		const source = draftFirst();
		const forms = formsBox.checked && anyChecklist() ? {forms: true} : {};

		return moreRows.length
			? {order: orderSelect.value, source, sources: [source, ...moreRows.map((row) => row.source())], ...forms}
			: {order: orderSelect.value, source, ...forms};
	}

	const grid = () => ({cols: Number(colsSelect.value), rows: Number(rowsSelect.value)});

	function drawCount() {
		const {cols, rows} = grid();

		presets.set({cols, page_count: 40, rows});

		if (!counted) {
			return;
		}

		const n = counted.items.length;
		const owned = counted.items.filter((item) => item.copies.length).length;

		// Part of the list read: its count would be short, and the binder
		// waits for the whole list (js/binders-view.js checkWholeList), but
		// for a binder kept in place through sets not read (layoutWaits).
		if (layoutWaits(binder && {...binder, rule: draft()}, counted)) {
			count.className = 'form-error';
			count.textContent = `${gapText(counted.gaps, {online: navigator.onLine})} Open the list with a connection, then make the binder.`;

			return;
		}

		try {
			checkFits(n, rows, cols);

			const more = extra();

			if (pagesFor(n, rows, cols) + more > MAX_PAGES) {
				throw new Error(`The list takes ${plural(pagesFor(n, rows, cols), 'page', 'pages')}, so up to ${MAX_PAGES - pagesFor(n, rows, cols)} extra pages fit.`);
			}

			const after = more ? `, then ${plural(more, 'blank page', 'blank pages')}` : '';

			count.className = 'muted';
			count.textContent = n
				? `${plural(n, 'pocket', 'pockets')} (${formatCount(owned)} with a card you own): ${plural(pagesFor(n, rows, cols), 'page', 'pages')} of ${rows} × ${cols}${after}.`
				: `No cards fit this yet, so the binder starts with one empty page${after}.`;
		}
		catch (err) {
			count.className = 'form-error';
			count.textContent = err.message;
		}
	}

	// Counts the pockets for the rule now; the latest ask wins.
	function recount() {
		const ticket = ++asked;
		let checked;

		counted = null;

		try {
			checked = checkBinderRule(draft());
		}
		catch (err) {
			count.className = 'muted';
			count.textContent = err.message;
			pending = Promise.reject(err);
			pending.catch(() => {});
			drawCount();
			onChange();

			return;
		}

		count.className = 'muted';
		count.textContent = 'Counting the pockets…';
		// A binder in Pokédex order reads the numbers its cards lack first
		// (loadRuleItems readDex), and says so.
		pending = loadRuleItems(checked, doc, {dexRetryMs: 0, index: known, onReading: () => {
			if (ticket === asked) {
				count.className = 'muted';
				count.textContent = 'Reading Pokédex numbers…';
			}
		}, readDex: true}).then((result) => {
			known = result.index || known;

			if (ticket === asked) {
				counted = result;

				if (result.gone) {
					count.className = 'form-error';
					count.textContent = 'That list was deleted. Choose another.';
				}
				else {
					drawCount();
				}
			}

			return result;
		});
		pending.catch((err) => {
			if (ticket === asked) {
				count.className = 'form-error';
				count.textContent = `The cards could not be read. ${err.message || ''}`.trim();
			}
		});
		drawCount();
		onChange();
	}

	kindGroup.addEventListener('change', () => {
		fillList();
		drawMore();
		recount();
	});
	formsBox.addEventListener('change', recount);
	listSelect.addEventListener('change', () => {
		suggestOrder();
		recount();
	});
	orderSelect.addEventListener('change', () => {
		orderPicked = true;
		recount();
	});
	rowsSelect.addEventListener('change', () => {
		drawCount();
		onChange();
	});
	colsSelect.addEventListener('change', () => {
		drawCount();
		onChange();
	});

	for (const select of Object.values(filterSelects)) {
		select.addEventListener('change', recount);
	}

	for (const source of rule && rule.sources ? rule.sources.slice(1) : []) {
		addRow(`${source.kind}:${source.id}`);
	}

	addButton.addEventListener('click', () => {
		addRow().element.querySelector('select').focus();
		listsChanged();
	});
	drawMore();
	fillList();

	const element = h('div', {class: 'rule-section', id: 'rule-section'},
		h('span', {class: 'field-label'}, 'Cards from'),
		kindGroup,
		listWrap,
		listNote,
		filterBox,
		moreBox,
		addButton,
		h('label', {for: 'rule-order'}, 'Order'),
		h('span', {class: 'select-wrap'}, orderSelect),
		formsRow,
		h('span', {class: 'field-label'}, 'Pocket size'),
		presets.element,
		h('div', {class: 'toolbar two grid-steppers'}, h('span', {class: 'select-wrap'}, rowsSelect), h('span', {class: 'select-wrap'}, colsSelect)),
		h('label', {for: 'rule-extra-pages'}, 'Extra pages after the list'),
		extraPages,
		count
	);

	extraPages.addEventListener('input', () => {
		drawCount();
		onChange();
	});

	recount();

	return {
		element,
		fields: () => {
			const {cols, rows} = grid();
			const n = counted ? counted.items.length : 0;

			return {cols, extra_pages: extra(), page_count: listPageCount(n, rows, cols, extra()), preset: presetFor({cols, page_count: 40, rows}), rows};
		},
		grid,
		nameHint: () => {
			const checked = cleanBinderRule(draft());

			if (!checked) {
				return '';
			}

			const first = checked.source.kind === 'filter'
				? OFFERED.flatMap((field) => (filterSelects[field].value ? [filterSelects[field].selectedOptions[0].textContent] : [])).join(', ')
				: (sourceEntry(checked, doc) || {}).name || '';

			// Every list's name, joined as the binder's line joins them.
			return [first, ...moreRows.map((row) => (sourceEntry({source: row.source()}, doc) || {}).name || '')].filter(Boolean).join(' + ');
		},
		ready: () => pending,
		rule: () => checkBinderRule(draft()),
	};
}
