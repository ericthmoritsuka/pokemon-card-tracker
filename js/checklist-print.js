// The printable checklist, the part with no page (DESIGN.md section 11,
// "Printable Checklist"; plans/checklist-print-plan.md): rows from the picked
// sources, one list with each card or Pokémon once, sorted for a store, in
// columns, and as plain text. js/checklist-sources.js reads the sources into
// rows, js/checklist-print-view.js draws the screen and prints; Node tests
// this file (tests/checklist-print.test.mjs).
//
// A row is as specific as its source's slot (Eric, 2026-12-09):
//   {kind: 'card', key, catalog, cardId, name, number, setId, setName,
//    setCode, releaseDate, rarity, type, dexIds, owned}
//   {kind: 'pokemon', key, dex, name, owned, ownedCards, type, wished}
// A card row is a specific print; a Pokémon row is a Pokémon from a list, a
// goal, or a binder pocket that names only a Pokémon. ownedCards (a Set of
// card keys) is the prints of that Pokémon the person owns, for Both under
// Sort Set. wished is the card rows of the wishlist's wanted items that are
// that Pokémon (applyWishes). type is an energy type, "Trainer", "Energy",
// or '' when unknown.
//
// Pure: no DOM, no storage, no request.

export const SHOWS = ['missing', 'owned', 'both'];

export const SORTS = ['number', 'name', 'type', 'set'];

export const COLUMN_CHOICES = ['auto', '2', '3', '4'];

// The headings of Sort Type, in the order stores file them. Fairy is
// Pokémon's own type up to Sword & Shield (XY cards), so it has a heading
// too, after Metal.
export const ENERGY_ORDER = ['Grass', 'Fire', 'Water', 'Lightning', 'Psychic', 'Fighting', 'Darkness', 'Metal', 'Fairy', 'Dragon', 'Colorless'];

export const TYPE_ORDER = [...ENERGY_ORDER, 'Trainer', 'Energy'];

export const UNKNOWN_TYPE = 'Type not known';

export const NOT_IN_SETS = 'Not in these sets';

const collator = new Intl.Collator('en', {numeric: true, sensitivity: 'base'});

const byText = (a, b) => collator.compare(String(a || ''), String(b || ''));

// The usual short names for a rarity, as collectors say them. A rarity with
// no short name prints as TCGdex words it.
const RARITY_TAGS = {
	'ACE SPEC Rare': 'ACE',
	'Common': 'C',
	'Double rare': 'RR',
	'Hyper rare': 'HR',
	'Illustration rare': 'IR',
	'Mega Hyper Rare': 'MHR',
	'Rare': 'R',
	'Secret Rare': 'SR',
	'Special illustration rare': 'SIR',
	'Ultra Rare': 'UR',
	'Uncommon': 'U',
};

export const rarityTag = (rarity) => (rarity ? RARITY_TAGS[rarity] || String(rarity) : '');

// ---------------------------------------------------------- the sources

// A source is named by a ref, a text that is kept on the phone and travels in
// the route: "set:<lang>:<set id>", "binder:<id>", "list:<id>" (a Pokémon
// checklist), "goal:<id>" (a set, artist, or Pokémon goal), "wishlist", and
// "collection:<id>".

export const SOURCE_KINDS = ['set', 'binder', 'list', 'goal', 'wishlist', 'collection'];

export const setRef = (lang, setId) => `set:${lang}:${setId}`;

// {kind, id, lang}, or null for a ref that names nothing.
export function parseRef(ref) {
	const text = String(ref || '');

	if (text === 'wishlist') {
		return {id: null, kind: 'wishlist', lang: null};
	}

	const set = /^set:([^:]+):(.+)$/.exec(text);

	if (set) {
		return {id: set[2], kind: 'set', lang: set[1]};
	}

	const other = /^(binder|list|goal|collection):(.+)$/.exec(text);

	return other ? {id: other[2], kind: other[1], lang: null} : null;
}

// The route that opens the screen with sources picked: "checklist" for none,
// else "checklist/<kind>[/<lang>]/<id>" for one.
export function checklistRoute(ref = null) {
	const parsed = parseRef(ref);

	if (!parsed) {
		return 'checklist';
	}

	if (parsed.kind === 'wishlist') {
		return 'checklist/wishlist';
	}

	return parsed.kind === 'set'
		? `checklist/set/${encodeURIComponent(parsed.lang)}/${encodeURIComponent(parsed.id)}`
		: `checklist/${parsed.kind}/${encodeURIComponent(parsed.id)}`;
}

// The ref a route's params name (app.js): kind, lang, id.
export const refFromParams = ({id = null, kind, lang = null}) => (kind === 'wishlist' ? 'wishlist' : kind === 'set' ? setRef(lang, id) : `${kind}:${id}`);

// ------------------------------------------------------------ the rows

export const dexText = (n) => `#${String(n).padStart(3, '0')}`;

export const cardKey = (catalog, cardId) => `${catalog || 'international'}|${cardId}`;

export function cardRow(fields) {
	const catalog = fields.catalog || 'international';

	return {
		catalog,
		cardId: fields.cardId,
		dexIds: Array.isArray(fields.dexIds) ? fields.dexIds : [],
		key: cardKey(catalog, fields.cardId),
		kind: 'card',
		name: fields.name || fields.cardId,
		number: fields.number || '',
		owned: Boolean(fields.owned),
		rarity: fields.rarity || '',
		releaseDate: fields.releaseDate || '',
		setCode: fields.setCode || '',
		setId: fields.setId || '',
		setName: fields.setName || '',
		type: fields.type || '',
	};
}

export function pokemonRow(fields) {
	return {
		dex: fields.dex,
		key: fields.form ? `dex:${fields.dex}:${fields.form}` : `dex:${fields.dex}`,
		kind: 'pokemon',
		name: fields.name || `Pokémon ${dexText(fields.dex)}`,
		owned: Boolean(fields.owned),
		ownedCards: fields.ownedCards instanceof Set ? fields.ownedCards : new Set(fields.ownedCards || []),
		type: fields.type || '',
		wished: [],
	};
}

// Several sources in one list: a card or Pokémon two sources share is one
// row, owned when any source has it owned (a copy you hold is a copy you
// hold, whichever source asked). The first source's facts stand, and fill
// in from a later source where the first had none.
export function mergeRows(lists) {
	const byKey = new Map();

	for (const rows of lists) {
		for (const row of rows || []) {
			const old = byKey.get(row.key);

			if (!old) {
				byKey.set(row.key, {...row, ...(row.kind === 'pokemon' ? {ownedCards: new Set(row.ownedCards), wished: []} : {})});

				continue;
			}

			old.owned = old.owned || row.owned;

			if (row.kind === 'pokemon') {
				row.ownedCards.forEach((key) => old.ownedCards.add(key));
			}
			else {
				for (const field of ['name', 'number', 'rarity', 'releaseDate', 'setCode', 'setId', 'setName', 'type']) {
					old[field] = old[field] || row[field];
				}
			}
		}
	}

	return [...byKey.values()];
}

// The wishlist fills in Pokémon rows (Eric, 2026-12-09). wishes: the card
// rows of the wanted items (not Got it), each with the Pokémon numbers on it
// (dexIds). A missing Pokémon row takes the wished cards that are that
// Pokémon. With dropAttached (the wishlist is a picked source), a wished
// card that went onto a Pokémon row is not a row of its own as well.
// Returns {rows, attached}: attached is the number of wished cards that
// went onto a Pokémon row.
export function applyWishes(rows, wishes, {dropAttached = false} = {}) {
	const byDex = new Map();

	for (const wish of wishes || []) {
		for (const n of wish.dexIds || []) {
			if (!byDex.has(n)) {
				byDex.set(n, []);
			}

			byDex.get(n).push(wish);
		}
	}

	const used = new Set();
	const out = rows.map((row) => {
		if (row.kind !== 'pokemon' || row.owned || !byDex.has(row.dex)) {
			return row.kind === 'pokemon' ? {...row, wished: []} : row;
		}

		const wished = byDex.get(row.dex);

		wished.forEach((wish) => used.add(wish.key));

		return {...row, wished: [...wished].sort(byWished)};
	});

	return {attached: used.size, rows: dropAttached ? out.filter((row) => row.kind !== 'card' || !used.has(row.key)) : out};
}

// Wished cards in set order, newest set first, then by number.
const byWished = (a, b) => byRelease(a, b) || byText(a.number, b.number);

const byRelease = (a, b) => {
	if (a.releaseDate !== b.releaseDate) {
		if (!a.releaseDate) {
			return 1;
		}

		if (!b.releaseDate) {
			return -1;
		}

		return a.releaseDate < b.releaseDate ? 1 : -1;
	}

	return byText(a.setId, b.setId);
};

// {total, owned, missing} over the rows, before Show or any expansion.
export function countRows(rows) {
	const owned = rows.filter((row) => row.owned).length;

	return {missing: rows.length - owned, owned, total: rows.length};
}

export const showRows = (rows, show) => (show === 'both' ? rows : rows.filter((row) => (show === 'owned') === Boolean(row.owned)));

// -------------------------------------------------------- the type group

// The heading a type sorts under.
export function typeGroup(type) {
	return type ? String(type) : UNKNOWN_TYPE;
}

const typeRank = (group) => {
	const i = TYPE_ORDER.indexOf(group);

	return group === UNKNOWN_TYPE ? TYPE_ORDER.length + 1 : i < 0 ? TYPE_ORDER.length : i;
};

// The card ids of each Pokémon from the bulk dex map ({cardId: [dex, ...]}):
// Map dex -> [cardId, ...], a TAG TEAM card under each of its numbers.
export function dexIndex(dexMap) {
	const out = new Map();

	for (const [id, numbers] of Object.entries(dexMap || {})) {
		for (const n of Array.isArray(numbers) ? numbers : []) {
			if (!out.has(n)) {
				out.set(n, []);
			}

			out.get(n).push(id);
		}
	}

	return out;
}

// A Pokémon's type: its newest card's, among the cards that have one
// (Fuecoco: Fire). ids: its card ids; typesMap: {cardId: group}; releaseOf
// gives a card's set release date, '' when unknown. '' when no card has a
// type known, which sorts under Type not known.
export function pokemonType(ids, typesMap, releaseOf = () => '') {
	const known = (ids || []).filter((id) => typesMap && typesMap[id]);

	known.sort((a, b) => {
		const x = releaseOf(a) || '';
		const y = releaseOf(b) || '';

		return x === y ? byText(b, a) : x < y ? 1 : -1;
	});

	return known.length ? typesMap[known[0]] : '';
}

// A Pokémon's energy types for Sort Type (Eric, 2026-12-10: "multiple
// pokemon have different energies"; stores file singles by type): every
// one its cards come in among ids, its cards in the picked sets, in energy
// order. Trainer, Energy, and a card with no known type add none. [] when
// none of its cards has one, and the row keeps its single type then.
export function pokemonTypes(ids, typesMap) {
	const found = new Set();

	for (const id of ids || []) {
		const type = typesMap && typesMap[id];

		if (type && ENERGY_ORDER.includes(type)) {
			found.add(type);
		}
	}

	return ENERGY_ORDER.filter((type) => found.has(type));
}

// ----------------------------------------------------------- the layout

// An entry is one printed line: {row, wish}. wish is a wished card of a
// Pokémon row when the line is filed under that card's set (Sort Set).
// also: under Sort Type, the other types a Pokémon row is listed under.
const entry = (row, wish = null, also = []) => ({also, row, wish});

const byDexRow = (a, b) => a.row.dex - b.row.dex || byText(a.row.name, b.row.name);

const byCardRow = (a, b) => {
	if (a.row.setId !== b.row.setId) {
		const x = a.row.releaseDate || '\uffff';
		const y = b.row.releaseDate || '\uffff';

		return x === y ? byText(a.row.setId, b.row.setId) : x < y ? -1 : 1;
	}

	return byText(a.row.number, b.row.number) || byText(a.row.name, b.row.name);
};

// Pokémon rows first, by Pokédex number, then card rows in set order (oldest
// set first) and number: what Number means.
const byNumber = (a, b) => {
	if (a.row.kind !== b.row.kind) {
		return a.row.kind === 'pokemon' ? -1 : 1;
	}

	return a.row.kind === 'pokemon' ? byDexRow(a, b) : byCardRow(a, b);
};

const byName = (a, b) => byText(a.row.name, b.row.name) || byNumber(a, b);

// Rows of one set, by number.
const byNumberInSet = (a, b) => byText(a.row.number, b.row.number) || byText(a.row.name, b.row.name);

// The groups of a list, each {heading, entries}. rows: every row of the
// picked sources (after mergeRows and applyWishes); show and sort the
// choices; expand, for Sort Set, {printsOf(dex) -> card rows in the sets
// picked}, or null with no Pokémon rows to expand. A heading is null where
// the list has none.
//
// typesOf (Sort Type only): row -> the energy types a Pokémon row is listed
// under, each line naming the others ("also Darkness"); [] or none keeps
// the row's own type. The counts stay one per row.
export function buildGroups({expand = null, rows, show, sort, typesOf = null}) {
	const shown = showRows(rows, show);

	if (sort === 'name') {
		return [{entries: shown.map((row) => entry(row)).sort(byName), heading: null}];
	}

	if (sort === 'type') {
		const groups = new Map();

		for (const row of shown) {
			const several = row.kind === 'pokemon' && typesOf ? typesOf(row) || [] : [];
			const headings = several.length ? several : [typeGroup(row.type)];

			for (const heading of headings) {
				if (!groups.has(heading)) {
					groups.set(heading, []);
				}

				groups.get(heading).push(entry(row, null, headings.filter((other) => other !== heading)));
			}
		}

		return [...groups.entries()]
			.sort(([a], [b]) => typeRank(a) - typeRank(b) || byText(a, b))
			.map(([heading, entries]) => ({entries: entries.sort(byNumber), heading}));
	}

	if (sort === 'set') {
		return setGroups(shown, show, expand);
	}

	const pokemon = shown.filter((row) => row.kind === 'pokemon').map((row) => entry(row)).sort(byNumber);
	const cards = shown.filter((row) => row.kind === 'card').map((row) => entry(row)).sort(byNumber);

	if (pokemon.length && cards.length) {
		return [{entries: pokemon, heading: 'Pokémon'}, {entries: cards, heading: 'Cards'}];
	}

	return [{entries: [...pokemon, ...cards], heading: null}];
}

// Sort Set: card rows under their set, newest set first, then Pokémon rows
// expanded to their cards in the picked sets (or filed under a wished
// card's set), then Not in these sets.
function setGroups(shown, show, expand) {
	const sets = new Map();
	const rest = [];
	const add = (row, wish = null) => {
		const source = wish || row;
		const id = source.setId || '';

		if (!sets.has(id)) {
			sets.set(id, {entries: [], releaseDate: source.releaseDate, setName: source.setName});
		}

		sets.get(id).entries.push(entry(row, wish));
	};

	for (const row of shown) {
		if (row.kind === 'card') {
			add(row);

			continue;
		}

		if (row.wished.length) {
			// The wish is the specific choice: it files under its own set
			// and does not expand to every print.
			row.wished.forEach((wish) => add(row, wish));

			continue;
		}

		const prints = expand ? expand.printsOf(row.dex) : [];
		// Missing: the Pokémon is owned in no card, so every print is a
		// card still to find. Owned: its prints that are owned. Both: each
		// print owned or not, one by one.
		const kept = (show === 'owned' ? prints.filter((card) => row.ownedCards.has(card.key)) : prints)
			.map((card) => ({...card, owned: row.ownedCards.has(card.key)}));

		if (kept.length) {
			kept.forEach((card) => add(card));
		}
		else {
			rest.push(entry(row));
		}
	}

	const out = [...sets.entries()]
		.sort(([idA, a], [idB, b]) => byRelease({releaseDate: a.releaseDate, setId: idA}, {releaseDate: b.releaseDate, setId: idB}))
		.map(([id, set]) => ({entries: dedupeEntries(set.entries).sort(byNumberInSet), heading: set.setName || id || 'No set'}));

	if (rest.length) {
		out.push({entries: rest.sort(byDexRow), heading: NOT_IN_SETS});
	}

	return out;
}

// A card that two Pokémon rows (a TAG TEAM) or a row and a source both
// bring is one line.
function dedupeEntries(entries) {
	const seen = new Set();

	return entries.filter(({row, wish}) => {
		const key = `${row.key}|${wish ? wish.key : ''}`;

		if (seen.has(key)) {
			return false;
		}

		seen.add(key);

		return true;
	});
}

// ------------------------------------------------------------ one line

const TAG_SEPARATOR = ' · ';

// The pieces of an entry's line: {box, num, name, tag, wished}. grouped:
// the set is the heading above it (Sort Set), so its tag leaves the set
// out; otherwise a card's tag starts with its set's code, since the list has
// no set heading to say which print it is.
export function lineParts({also = [], row, wish}, {grouped = false} = {}) {
	if (row.kind === 'pokemon') {
		const wished = wish ? [wish] : row.wished;

		return {
			box: row.owned ? 'owned' : 'missing',
			name: row.name,
			num: dexText(row.dex),
			tag: also.length ? `also ${also.join(', ')}` : '',
			wished: wished.map((card) => [grouped && wish ? '' : card.setName || card.setId, card.number, card.name].filter(Boolean).join(' ')),
		};
	}

	return {
		box: row.owned ? 'owned' : 'missing',
		name: row.name,
		num: row.number,
		tag: [grouped ? '' : row.setCode || row.setId, rarityTag(row.rarity)].filter(Boolean).join(TAG_SEPARATOR),
		wished: [],
	};
}

export const OWNED_BOX = '☑';

export const MISSING_BOX = '☐';

// The line as text, without its box.
export function lineText(parts) {
	const head = [parts.num, parts.name].filter(Boolean).join(' ');
	const tag = parts.tag ? `${TAG_SEPARATOR}${parts.tag}` : '';
	const wished = parts.wished.length ? ` → ${parts.wished.join('; ')}` : '';

	return `${head}${tag}${wished}`;
}

// ------------------------------------------------------- the whole sheet

// The list's name: the sources joined, then the choice of Show.
export function listTitle(names, show) {
	const base = names.length ? names.join(' + ') : 'Checklist';

	return show === 'both' ? base : `${base}: ${show}`;
}

// "212 missing of 351", "139 owned of 351", or "139 owned, 212 missing of
// 351".
export function countsText({missing, owned, total}, show) {
	if (show === 'missing') {
		return `${missing.toLocaleString('en-US')} missing of ${total.toLocaleString('en-US')}`;
	}

	if (show === 'owned') {
		return `${owned.toLocaleString('en-US')} owned of ${total.toLocaleString('en-US')}`;
	}

	return `${owned.toLocaleString('en-US')} owned, ${missing.toLocaleString('en-US')} missing of ${total.toLocaleString('en-US')}`;
}

// The lines of a list as plain text, ready for WhatsApp or notes (plan
// section 5): the title in capitals with the counts, then each group under
// its heading in capitals, a blank line between groups.
export function listText({counts, groups, names, show, sort}) {
	const grouped = sort === 'set';
	const countPart = show === 'both' ? countsText(counts, show) : `${show === 'missing' ? counts.missing : counts.owned} of ${counts.total}`;
	const lines = [`${listTitle(names, show).toUpperCase()} (${countPart})`];

	for (const group of groups) {
		if (group.heading) {
			lines.push(group.heading.toUpperCase());
		}
		else if (lines.length > 1 || groups.length > 1) {
			lines.push('');
		}

		for (const item of group.entries) {
			const parts = lineParts(item, {grouped: grouped && group.heading !== NOT_IN_SETS});

			lines.push(`${parts.box === 'owned' ? OWNED_BOX : MISSING_BOX} ${lineText(parts)}`);
		}

		lines.push('');
	}

	while (lines.length && lines[lines.length - 1] === '') {
		lines.pop();
	}

	return lines.join('\n');
}

// ----------------------------------------------------------- the columns

// How many characters of a line (past its box) fit one column of the A4
// sheet at 10 pt, from the sheet's 186 mm and Poppins' average width, kept a
// little under what fits so no line is cut.
export const COLUMN_CAPACITY = {2: 45, 3: 28, 4: 20};

// Auto: the most columns where the longest line still fits, never fewer than
// two (a longer line is cut with an ellipsis, never wrapped).
export function autoColumns(groups, {grouped = false} = {}) {
	let longest = 0;

	for (const group of groups) {
		for (const item of group.entries) {
			longest = Math.max(longest, lineText(lineParts(item, {grouped: grouped && group.heading !== NOT_IN_SETS})).length);
		}

		longest = Math.max(longest, (group.heading || '').length);
	}

	return [4, 3, 2].find((n) => longest <= COLUMN_CAPACITY[n]) || 2;
}

export const columnsFor = (choice, groups, options) => (choice === 'auto' ? autoColumns(groups, options) : Number(choice));

// The In sets default (plan section 7): the two series that started last,
// which today are Mega Evolution and Scarlet & Violet, as ids of the sets in
// them. series is seriesChoices' list ({started, rank, sets}). It ranks by
// when a series started (TCGdex's series releaseDate), not by its newest
// set, because a catch-all series keeps getting new sets: McDonald's
// Collection started in 2011 and has a 2024 set, so a yearly set released
// after the newest main set would push Scarlet & Violet out (checked
// 2026-12-09). A series with no start date ranks after every dated one, by
// its newest set. No set id is written down here.
export const DEFAULT_SERIES_COUNT = 2;

export function defaultSetIds(series) {
	const started = (serie) => (serie.started ? String(serie.started) : '');
	const ranked = [...(series || [])].sort((a, b) => (started(b) > started(a) ? 1 : started(b) < started(a) ? -1 : (a.rank ?? Infinity) - (b.rank ?? Infinity)));

	return ranked.slice(0, DEFAULT_SERIES_COUNT).flatMap((serie) => (serie.sets || []).map((set) => set.id));
}
