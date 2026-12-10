// A binder's History as a sheet (DESIGN.md section 11, "A binder's History
// (Eric, 2026-12-09)"), the way the "New in" list is one (js/binder-hand.js
// openNewsSheet): a dialog sheet, with the days newest first and a card on
// each line. The rows come from js/binder-history.js; this file only draws
// them, and js/binders-view.js says how a copy is named and pictured, so the
// sheet reads like the pockets do.

import {BASE, h} from './dom.js';
import {formatCount, plural} from './format.js';
import {closeOnBackdrop, openDialogSheet} from './sheet.js';

export const HISTORY_ID = 'binder-history-sheet';

// The line under the title, and the words when there is nothing to list.
export function historyIntro({count, laidOut}) {
	if (!laidOut) {
		return 'This binder has no layout yet. Its History shows once it has opened and been laid out.';
	}

	return count
		? `${plural(count, 'card')} in this binder, newest first. A card that has left it is not listed.`
		: 'Nothing in this binder yet.';
}

// binder: the binder; history: js/binder-history.js binderHistory; rowOf(row):
// {art, meta, name}, the card's picture node, its set and number, and its
// name; route(row): the app route that opens its pocket; versions: whether to
// say Main card or Another version (an automatic binder's rows). A tap on a
// row follows its link, and drawing the route closes the sheet
// (js/sheet.js closeSheets), as it does for any link inside one.
export function openHistorySheet({binder, history, route, rowOf, versions}) {
	const dialog = h('dialog', {'aria-labelledby': `${HISTORY_ID}-title`, class: 'sheet binder-history-sheet', id: HISTORY_ID});
	const line = (row) => {
		const shown = rowOf(row);
		const where = `Page ${formatCount(row.page)}, pocket ${formatCount(row.position)}`;

		return h('li', null, h('a', {
			class: 'binder-history-row',
			'data-entry': row.entryId,
			'data-link': route(row),
			href: BASE + route(row),
		},
		h('span', {'aria-hidden': 'true', class: 'binder-history-art'}, shown.art),
		h('span', {class: 'binder-history-text'},
			h('span', {class: 'binder-history-name'}, shown.name),
			shown.meta ? h('span', {class: 'muted binder-history-meta'}, shown.meta) : null,
			h('span', {class: 'binder-history-where'}, where, versions ? h('span', {class: `binder-history-tag${row.main ? '' : ' other'}`}, row.main ? 'Main card' : 'Another version') : null))));
	};

	dialog.append(
		h('div', {class: 'sheet-head'},
			h('h2', {id: `${HISTORY_ID}-title`}, `History of ${binder.name}`),
			h('button', {class: 'small', id: `${HISTORY_ID}-close`, onclick: () => dialog.close(), type: 'button'}, 'Close')),
		h('p', {class: 'muted binder-history-intro', id: `${HISTORY_ID}-intro`}, historyIntro(history)),
		...history.days.map((day) => h('section', {class: 'binder-history-day', 'data-day': day.day || 'unknown'},
			h('h3', null, day.heading || 'Date not known'),
			h('ul', {class: 'binder-history-list'}, day.rows.map(line))))
	);
	closeOnBackdrop(dialog, () => dialog.close());
	dialog.addEventListener('close', () => dialog.remove());
	document.getElementById(HISTORY_ID)?.remove();
	document.body.append(dialog);

	return openDialogSheet(dialog);
}
