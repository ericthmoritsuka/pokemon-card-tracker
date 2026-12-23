// A scan session: the tray (DESIGN.md section 3, "Every scan is a session"
// and "A scan session is a tray"). Pure state, no DOM, no network, no
// storage, so Node can test it (tests/scan.test.mjs); js/scan/draft.js keeps
// it in IndexedDB and js/scan/view.js draws it.
//
// The session is a plain object, safe to store as it is:
//   {id, created_at, updated_at, sheetShown, items: [item], lastSave}
// Each item is one physical card held up to the camera:
//   {id, captured_at, status, waitingFor, read, candidates, partial, card,
//    variants, variantId, finishBy, language, languageBy, languageHint,
//    condition, conditionBy, confirmed, sure, why, timings, labelCheck}
// and, in the Trade or sale tray (session.mode 'trade', js/scan/trade.js),
// side ('out' or 'in') and picked (the copies chosen to go out by hand),
// and place, false once Place it there is switched off for a binder
// placeholder the card fits (placeholderPlan below), and copies, how many
// alike copies the card stands for (the Copies stepper on its sheet; 1
// when not set, Eric, 2026-10-09), and worth, what the card is worth for
// the valuable card highlight and the rising price mark (js/scan/worth.js
// scanWorth: {brl, source, valuable, rising, change}; null or missing
// until its price and a rate are known; Eric, 2026-10-15), and blurred,
// true for a holder capture added blurred because no sharper look of it
// came in time (view.js captureDrop): it needs a look only when its match
// is not sure, like any card, and its sheet then says the picture was
// blurred (lookReason; Eric, 2026-11-06: what the scanner is sure of is
// never marked); and check, true for one added blurred because another card
// landed or the scanner left before it was seen sharp: it needs a look
// until confirmed, however sure (never added silently).
// page, the pocket (1 to 9, row by row) of a binder page photo the card was
// cut from (js/scan/page.js; js/scan/view.js readPage), absent for any other
// capture.
//
// languageBy: 'read' (off the card), 'hand', 'all' (Set for all),
// 'default' (the last language picked, for a card the picture settled), or
// null. labelCheck: the label row read in the background for a default
// language, {code, confidence, ms, text}. card.print and card.own: the
// language whose print's name and picture are shown, and the catalog's own
// ones to go back to.
//
// status:  reading   the photo is being read
//          matching  the read is being looked up in the catalog
//          ready     a card is chosen (or none was found: card null)
//          waiting   OCR or the catalog is out of reach; resolves online
//
// Nothing here remembers a choice from one card for the next, with one
// exception: a card the picture settled with no text read starts in the
// language last picked in this session (session.picks, rememberPick;
// Portuguese before any pick; languageBy 'default', Eric, 2026-10-03), and
// its label row, read in the background, can correct it. Otherwise language
// comes from that card's read (or a tap), the finish starts on the
// scanner's default finish when the card lists it (a setting the view
// passes to applyVariants, never the last pick) or else on the card's plain
// print, and the condition starts at Near Mint (conditionBy 'default', so
// Set for all's keep-hand rule treats it as no choice; js/copy-defaults.js,
// Eric, 2026-12-04: most of his cards are Near Mint).
//
// conditionBy: 'default' (the starting Near Mint), 'hand', 'all' (Set for
// all), or null (set back to Not set).
//
// A session runs from the first card into an empty tray until the tray is
// empty again: saved (afterSave) or discarded (the view starts a new one).
// Its picks (session.picks: {western, asian, last}) go with it, so every new
// session starts in Portuguese, or Korean for a card whose label read no
// Latin text, whatever was picked in the last one (Eric, 2026-12-04; they
// used to be kept on the phone and carry over for good).
//
// finishBy: 'default' (the default finish setting), 'plain' (the plain
// print: the card does not list the default finish), 'ask' (the setting is
// Ask and the card lists more than one finish: none is picked until a tap),
// 'hand', 'all' (Set for all), or null (finishes not loaded yet).
//
// The functions change the session in place and return what the caller
// needs to know.

import {catalogFor} from '../catalog.js';
import {ASIAN_LANGUAGES, LANGUAGE_CODES, sortLanguages} from '../languages.js';
import {newId, nowIso} from '../collection.js';
import {wishedBy} from '../wishlist.js';
import {placements, stagedOf} from '../binders.js';
import {copyHash} from '../merge.js';
import {defaultVariantId, findOption, finishOptions, pickOf, plainVariantId} from './finish.js';
import {RAW} from '../generic-finish.js';
import {DEFAULT_CONDITION, DEFAULT_LANGUAGE} from '../copy-defaults.js';

// TCGplayer's condition vocabulary, verbatim (DESIGN.md section 3).
export const CONDITIONS = ['Near Mint', 'Lightly Played', 'Moderately Played', 'Heavily Played', 'Damaged'];

// The languages a card can be printed in here, in the language table's order
// (js/languages.js), which already puts Portuguese and English first.
export const SCAN_LANGUAGES = LANGUAGE_CODES;

export {ASIAN_LANGUAGES};

const isScanLanguage = (code) => SCAN_LANGUAGES.includes(code);

// A language read off the label row needs at least two of its three labels
// (pipeline.js parseLabel gives 0.67 for two, 1 for three).
export const LANGUAGE_SURE = 0.5;

// A collector number read with less word confidence than this asks for a look.
export const NUMBER_SURE = 0.6;

// A name read that matched a species this well (js/scan/match.js looks
// cards up by it from here) names that Pokémon clearly enough to stop a
// number match for another card from counting as sure.
export const NAME_CLEAR = 0.75;

// The catalog a copy in `language` can be saved against: its own, or, for
// Korean, the Japanese record (Korean sets reuse the Japanese set codes and
// numbering, DESIGN.md section 5).
export function catalogFits(language, catalog) {
	if (!language || !catalog) {
		return false;
	}

	return catalogFor(language) === catalog || (language === 'ko' && catalog === 'ja');
}

// The catalog languages to search for a card printed in `language`, in order
// (js/scan/match.js). Null or "non-latin" is a card whose Latin label row
// read nothing: a Japanese, Korean, or Chinese print, or a blurred Latin one.
export function searchOrder(language) {
	if (!language || language === 'non-latin') {
		return ['ja', 'en'];
	}

	if (language === 'ko') {
		return ['ko', 'ja'];
	}

	if (ASIAN_LANGUAGES.includes(language)) {
		return [language];
	}

	return language === 'en' ? ['en'] : [language, 'en'];
}

// ------------------------------------------------------------ the session

export function newSession(now = nowIso(), id = newId()) {
	return {created_at: now, id, items: [], lastSave: null, sheetShown: false, updated_at: now};
}

// ------------------------------------------------------------ picks

// The language a card with no Asian label starts in (Portuguese before any
// pick), the one a card whose label read no Latin text starts in (Korean
// before any: most of the owner's Asian cards are Korean), and the last of
// either kind (js/scan/cjk.js wantsCjk leans on it). This session's only:
// a new session starts over (the header above).
export const FIRST_ASIAN = 'ko';

const picksOf = (session) => (session && session.picks && typeof session.picks === 'object' ? session.picks : {});

export function pickedLanguage(session) {
	const code = picksOf(session).western;

	return isScanLanguage(code) && !ASIAN_LANGUAGES.includes(code) ? code : DEFAULT_LANGUAGE;
}

export function pickedAsian(session) {
	const code = picksOf(session).asian;

	return ASIAN_LANGUAGES.includes(code) ? code : FIRST_ASIAN;
}

export const lastPick = (session) => picksOf(session).last || null;

// A language picked by hand, Set for all, or a page's row: the next cards
// of this session that the picture settles start in it.
export function rememberPick(session, code) {
	if (!isScanLanguage(code)) {
		return;
	}

	session.picks = {...picksOf(session), [ASIAN_LANGUAGES.includes(code) ? 'asian' : 'western']: code, last: code};
}

const touch = (session, now = nowIso()) => {
	session.updated_at = now;

	return session;
};

export const findItem = (session, id) => session.items.find((item) => item.id === id) || null;

// The set a stack of cards is from: the set of at least STACK_LEAST of the
// last STACK_LOOK cards added before this one, or null. A picture that finds
// a reprint's artwork (30th Celebration reprints older art) takes the stack's
// print of it rather than reading its number (js/scan/picture.js
// stackPick, v78). In Eric's 2026-11-18 report the rule applied 33 times and
// named the card he kept every time.
export const STACK_LOOK = 5;
export const STACK_LEAST = 3;

// The last STACK_LOOK cards before this one that were settled without the
// stack: sure by themselves, or confirmed by the person; never an unsure
// guess, and never a card the stack picked, so one wrong pick cannot keep
// the stack going (v79).
function settledBefore(session, id) {
	const at = session.items.findIndex((item) => item.id === id);
	const settled = (item) => item.card && item.card.setId && ((item.sure && !item.stacked) || item.confirmed);

	return (at < 0 ? session.items : session.items.slice(0, at)).filter(settled).slice(-STACK_LOOK);
}

export function stackSet(session, id) {
	const before = settledBefore(session, id);
	const counts = new Map();

	for (const item of before) {
		counts.set(item.card.setId, (counts.get(item.card.setId) || 0) + 1);
	}

	const [best] = [...counts.entries()].sort((a, b) => b[1] - a[1]);

	return best && best[1] >= STACK_LEAST ? best[0] : null;
}

// The sets of the last STACK_LOOK cards settled before this one (the cards
// stackSet counts), as a Set: the sets the next card is likeliest from
// (js/scan/identify.js recentStack, v86).
export function recentSets(session, id) {
	return new Set(settledBefore(session, id).map((item) => item.card.setId));
}

function mustFind(session, id) {
	const item = findItem(session, id);

	if (!item) {
		throw new Error(`No tray card ${id}.`);
	}

	return item;
}

// A new capture lands in the tray at once, before it is read.
export function addCapture(session, {at = nowIso(), id = newId()} = {}) {
	const item = {
		candidates: [],
		captured_at: at,
		card: null,
		condition: DEFAULT_CONDITION,
		conditionBy: 'default',
		confirmed: false,
		finishBy: null,
		id,
		language: null,
		languageBy: null,
		languageHint: null,
		names: [],
		partial: false,
		read: null,
		readSetName: null,
		status: 'reading',
		sure: false,
		timings: {},
		finishRaw: null,
		variantId: null,
		variants: null,
		waitingFor: null,
		why: null,
	};

	// The Trade or sale tray (js/scan/trade.js): a card joins the side chosen
	// when it was scanned, Going out or Coming in.
	if (session.mode === 'trade') {
		item.side = session.side === 'in' ? 'in' : 'out';
	}

	session.items.push(item);
	touch(session, at);

	return item;
}

// What the read decided, kept small enough to store: the number, total,
// side, set code letters, copyright year, Wizards line, the language, and
// the name, HP, partial number, and attack text the name route uses, so a
// card looked up again later (signal back, language changed) uses every
// clue again.
export function summariseRead(read) {
	const number = read && read.number;
	const language = (read && read.language) || {code: null, confidence: 0, source: null};
	const name = read && read.name && read.name.text ? read.name : null;
	const hp = read && read.hp && read.hp.value ? read.hp : null;
	const partial = read && read.partial && (read.partial.number || read.partial.total) ? read.partial : null;

	return {
		attackText: read && read.attackText ? String(read.attackText).slice(0, 400) : '',
		copyrightYear: (read && read.copyrightYear) || null,
		hp: hp ? {after: Boolean(hp.after), confidence: hp.confidence || 0, value: hp.value, values: hp.values || [hp.value]} : null,
		language: {code: language.code || null, confidence: language.confidence || 0, source: language.source || null},
		name: name ? {confidence: name.confidence || 0, suffix: name.suffix || null, text: String(name.text).slice(0, 60), ...(name.script ? {lang: name.lang || name.script, script: name.script} : {})} : null,
		number: number
			? {
				confidence: number.confidence,
				...(number.misread ? {misread: true} : {}),
				number: number.number,
				numberPrinted: number.numberPrinted,
				setCodeRun: number.setCodeRun || '',
				side: number.side,
				total: number.total,
				totalPrinted: number.totalPrinted,
			}
			: null,
		...(number && number.misread && read.misreads && read.misreads.length ? {misreads: read.misreads.slice(0, 4).map((m) => ({number: m.number, numberPrinted: m.numberPrinted, total: m.total, totalPrinted: m.totalPrinted}))} : {}),
		partial: partial ? {number: partial.number || null, total: partial.total || null} : null,
		script: (read && read.script) || null,
		wizards: Boolean(read && read.wizards),
	};
}

// What was read, in words, for a card that needs a look: "Name: Weedle,
// HP: 50, number: unreadable". Null when nothing was read (a card added
// from the search). setName: the set's name the name strip read instead of
// a name (js/scan/match.js), said as such.
export function readLine(read, {setName = null} = {}) {
	if (!read) {
		return null;
	}

	const parts = [setName
		? `Name: unreadable ("${setName}" is a set's name)`
		: `Name: ${read.name && read.name.text ? read.name.text : 'unreadable'}`];

	if (read.hp && read.hp.value) {
		parts.push(`HP: ${read.hp.value}`);
	}

	if (read.number) {
		parts.push(`number: ${read.number.numberPrinted}/${read.number.totalPrinted}${read.number.misread ? ' (slash misread)' : ''}`);
	}
	else if (read.partial && (read.partial.number || read.partial.total)) {
		parts.push(`number: ${read.partial.number || '?'}/${read.partial.total || '?'}`);
	}
	else {
		parts.push('number: unreadable');
	}

	return parts.join(', ');
}

// What the search box starts with for a card that needs a look: the
// species the read name matched (spelled right), else the name as read,
// unless it was a set's name (item.readSetName).
export function searchPrefill(item) {
	const best = item && item.names && item.names[0];

	if (best && best.score >= 0.75) {
		return best.name;
	}

	if (item && item.readSetName) {
		return '';
	}

	return (item && item.read && item.read.name && item.read.name.text) || '';
}

// The read is in: the item moves on to matching. The language is taken from
// the card only when the read is sure of it; otherwise nothing is
// preselected and languageHint orders the chips after Portuguese and
// English (Japanese, Korean, and Chinese next for "non-latin"). A language
// already set by hand or by Set for all is kept.
//
// A binder page's pocket (item.page) takes no "non-latin" hint: its label
// row, cut from a photo of the whole page under the sleeve, reads no Latin
// text whatever the card, and the hint made the last Asian pick order the
// picture's prints, so the Japanese print of a Western card's artwork came
// first (Eric's page photos, 2026-11-19: his Portuguese Caterpie, Metapod,
// and Pidgey came out as Japanese prints). Japanese, Korean, or Chinese
// text actually read still counts.
export function applyRead(session, id, read, now = nowIso()) {
	const item = mustFind(session, id);
	const summary = summariseRead(read);

	item.read = summary;
	item.status = 'matching';
	item.waitingFor = null;

	const {code, confidence} = summary.language;

	if (!item.languageBy) {
		if (code && code !== 'non-latin' && isScanLanguage(code) && confidence >= LANGUAGE_SURE) {
			item.language = code;
			item.languageBy = 'read';
			item.languageHint = code;
		}
		else {
			item.language = null;
			item.languageHint = item.page && code === 'non-latin' ? null : code || null;
		}
	}

	touch(session, now);

	return item;
}

// OCR could not start (its files are not on the phone yet) or the catalog
// could not be reached: the card stays in the tray and resolves when online.
export function markWaiting(session, id, waitingFor, now = nowIso()) {
	const item = mustFind(session, id);

	item.status = 'waiting';
	item.waitingFor = waitingFor;
	touch(session, now);

	return item;
}

// The photo of a card still being read was lost (the app closed before it
// was kept): the card asks to be scanned again or found in the search.
export function markLost(session, id, now = nowIso()) {
	const item = mustFind(session, id);

	item.status = 'ready';
	item.waitingFor = null;
	item.card = null;
	item.sure = false;
	item.why = 'The photo was lost when the app closed. Scan the card again, or search for it.';
	touch(session, now);

	return item;
}

export function markMatching(session, id, now = nowIso()) {
	const item = mustFind(session, id);

	item.status = 'matching';
	item.waitingFor = null;
	touch(session, now);

	return item;
}

// Whether the match is sure enough to save without a look, and if not, why
// (DESIGN.md section 6, "Scan safety").
//
// With a number read, as before: an exact number and total, one card ahead
// by more than a point, a clear read, every set searched; and now nothing
// read against it: no conflicting clue (an HP that differs), and no name
// read that clearly names another Pokémon (`names`, the species the read
// name matched, js/scan/match.js), since one misread digit turns a card
// into its neighbour in the same set. Without a number, the text clues must
// carry it: at least three agreeing (the name and two of the total, the
// HP, an attack, a partly read number), none against, and no card within a
// point. The artwork never counts here; it only orders.
export function judgeMatch(read, candidates, partial = false, names = []) {
	const number = read && read.number;
	const [top, second] = candidates;

	if (!number) {
		const name = read && read.name && read.name.text;

		if (!candidates.length) {
			return {sure: false, why: name ? `The number did not read, and no card was found for "${name}". Search for it.` : 'The collector number could not be read.'};
		}

		const agree = top.agree || [];
		const level = candidates.filter((c) => c.score >= top.score - 1).length;

		if (agree.includes('name') && agree.length >= 3 && !(top.conflicts || []).length && level === 1 && !partial) {
			return {sure: true, why: null};
		}

		if (level > 1) {
			return {sure: false, why: `The number did not read, and ${level} cards fit what did. Tap the right one.`};
		}

		return {sure: false, why: 'The number did not read, so this card is a best guess. Check it.'};
	}

	const printed = `${number.numberPrinted}/${number.totalPrinted}`;

	if (!candidates.length) {
		return {sure: false, why: `No card in the catalog has the number ${printed}.`};
	}

	const reasons = top.reasons || [];

	if (!reasons.includes('number and total')) {
		return {
			sure: false,
			why: candidates.some((c) => (c.reasons || []).includes('number and total'))
				? `The number reads ${printed}, but the other clues point to another card. Tap the right one.`
				: `The number read as ${printed} matches no card exactly.`,
		};
	}

	const named = names && names[0] && names[0].score >= NAME_CLEAR ? names[0].name : null;

	if (named && !(top.agree || []).includes('name')) {
		return {sure: false, why: `The number reads ${printed}, but the name reads as ${named}. Tap the right card.`};
	}

	if ((top.conflicts || []).length) {
		return {sure: false, why: `The number reads ${printed}, but the ${top.conflicts.includes('hp') ? 'HP' : top.conflicts[0]} does not fit. Check it.`};
	}

	if (second && second.score >= top.score - 1) {
		return {sure: false, why: `${candidates.filter((c) => c.score >= top.score - 1).length} cards match ${printed}. Tap the right one.`};
	}

	if ((number.confidence || 0) < NUMBER_SURE) {
		return {sure: false, why: `The number ${printed} was hard to read.`};
	}

	if (partial) {
		return {sure: false, why: 'Some sets are not on this phone yet, so another card may match.'};
	}

	return {sure: true, why: null};
}

const cardOf = (candidate) => ({
	...(candidate.category ? {category: candidate.category} : {}),
	...(candidate.full ? {full: true} : {}),
	catalog: catalogFor(candidate.lang),
	id: candidate.id,
	image: candidate.image || null,
	lang: candidate.lang,
	localId: candidate.localId,
	name: candidate.name,
	official: candidate.official || null,
	releaseDate: candidate.releaseDate || null,
	setCode: candidate.setCode || null,
	setId: candidate.setId,
	setName: candidate.setName || null,
});

// Whether the best candidate is worth showing as the card before anyone
// taps it, as a guess to confirm: at least two identity clues agree with it
// (number and total, or the name and the HP, say), none is against it (nor
// a name read that clearly names another Pokémon: `names`, as judgeMatch),
// and no other card is within a point. Anything less (one clue, a tie, a
// misread number that fits no card exactly) is a list to pick from, never a
// card that looks like the answer.
export function isLead(candidates, names = []) {
	const [top, second] = candidates || [];
	const named = names && names[0] && names[0].score >= NAME_CLEAR;

	return Boolean(top) && (top.agree || []).length >= 2 && !(top.conflicts || []).length && !(named && !(top.agree || []).includes('name')) && !(second && second.score >= top.score - 1);
}

// The catalog answered. The best candidate is chosen when the match is sure
// or a lead (isLead), and its finish waits for the card's variants
// (applyVariants). Otherwise the item is ready with no card: its sheet
// offers the candidates to pick from and a search filled in with what was
// read. An empty candidate list leaves only the search.
//
// setName: the set's name the name strip read (js/scan/match.js), judged as
// no name at all.
export function applyMatch(session, id, {candidates = [], names = [], partial = false, setName = null} = {}, now = nowIso()) {
	const item = mustFind(session, id);
	const read = setName && item.read ? {...item.read, name: null} : item.read;
	const judged = judgeMatch(read, candidates, partial, names);

	item.candidates = candidates.slice(0, 6);
	item.names = (names || []).slice(0, 3);
	item.readSetName = setName || null;
	item.partial = partial;
	item.sure = judged.sure;
	// Settled by the text route, not by the stack.
	item.stacked = false;
	item.why = judged.why;
	item.status = 'ready';
	item.waitingFor = null;
	setCard(item, candidates.length && (judged.sure || isLead(candidates, names)) ? candidates[0] : null);
	touch(session, now);

	return item;
}

// The picture match is in (js/scan/picture.js pictureMatch): the card it
// settled, or the candidates to tap (the top five artwork groups, as
// pictures). A picture and a number that disagree leave the card shown but
// unsure, so it needs a look. A Japanese or Chinese record hints at an
// Asian print without choosing which (a Korean print shares the Japanese
// art). hand: the add-by-hand prefill, when the number names a set the
// catalog has not got yet.
export function applyPicture(session, id, found, now = nowIso()) {
	const item = mustFind(session, id);

	item.candidates = (found.candidates || []).slice(0, 8);
	item.names = [];
	item.readSetName = null;
	item.partial = false;
	item.sure = Boolean(found.sure && found.card);
	// Picked by the stack (picture.js stackPick), not settled by itself.
	item.stacked = Boolean(found.stack);
	item.why = found.why || null;
	item.disagree = Boolean(found.disagree);
	item.hand = found.hand || null;
	item.status = 'ready';
	item.waitingFor = null;

	// The same card again (the full records after the quick answer): its
	// finishes, loaded meanwhile, are kept.
	const same = item.card && found.card && item.card.id === found.card.id && item.variants !== null ? {finishBy: item.finishBy, finishRaw: item.finishRaw || null, variantId: item.variantId, variants: item.variants, worth: item.worth || null} : null;

	setCard(item, found.card || null);

	if (same) {
		Object.assign(item, same);
	}

	// The languages of the picture's own group (the lead artwork, not the
	// other groups shown after it): whether an Asian print shares this art.
	item.groupLangs = Array.isArray(found.groupLangs) ? found.groupLangs : null;

	if (!item.languageBy && !item.language && found.card && ['ja', 'zh-tw', 'zh-cn'].includes(found.card.lang)) {
		item.languageHint = 'non-latin';
	}

	touch(session, now);

	return item;
}

// A recent-set pick (js/scan/identify.js readPlan verify) is shown at once,
// sure, while its number is read behind it: item.verify is 'pending' until
// that read is in (v86 review: with no number read, a print the index lacks
// came out sure as another print of a recent set).
export const VERIFY_WHY = 'Its number was not read yet. Check the print.';

// The number read behind a recent-set pick, in: kept on the card, so a
// later look-up of it (a language changed) weighs the number, and the card
// no longer waits for it. read: the read (js/scan/read.js), or null when
// none came.
export function applyVerifyRead(session, id, read, now = nowIso()) {
	const item = mustFind(session, id);

	if (read) {
		item.read = summariseRead(read);
	}

	item.verify = null;
	touch(session, now);

	return item;
}

// A recent-set pick whose number names another print, changed by hand
// meanwhile so its match is not replaced: it stays as it is, to check.
export function doubtPick(session, id, why, now = nowIso()) {
	const item = mustFind(session, id);

	item.sure = false;
	item.disagree = true;
	item.why = why || null;
	touch(session, now);

	return item;
}

// The recent-set picks still waiting for their number read when Save, Log
// it, or Log purchase went ahead (js/scan/view.js settleVerifies waits a few
// seconds for them first), or when Scan opened again with the read lost:
// each is made unsure, so it is saved only after a look, never sure without
// its number. A pick already confirmed by hand stays as it is. Returns the
// ids made unsure.
export function doubtUnverified(session, now = nowIso()) {
	const doubted = [];
	let changed = false;

	for (const item of session.items) {
		if (item.verify !== 'pending') {
			continue;
		}

		item.verify = null;
		changed = true;

		if (item.card && item.sure && !item.confirmed) {
			item.sure = false;
			item.why = VERIFY_WHY;
			doubted.push(item.id);
		}
	}

	if (changed) {
		touch(session, now);
	}

	return doubted;
}

// Before Save, Log it, or Log purchase: waits for the number reads behind
// the tray's recent-set picks still waiting (runs: card id -> {done}, a
// promise settled once its read is in and weighed), at most ms, then makes
// any pick still waiting unsure (doubtUnverified), whose ids it resolves
// to. A pick with no read running (lost when Scan closed) does not wait.
export async function settleVerifies(session, runs, ms) {
	const pending = session.items.filter((item) => item.verify === 'pending');
	const running = pending.map((item) => runs.get(item.id)).filter(Boolean);

	if (running.length) {
		let timer = 0;

		await Promise.race([
			Promise.all(running.map((run) => Promise.resolve(run.done).catch(() => {}))),
			new Promise((resolve) => {
				timer = setTimeout(resolve, ms);
			}),
		]);
		clearTimeout(timer);
	}

	return doubtUnverified(session);
}

// A binder page's pocket (item.page, js/scan/page.js) taken for sure on a
// Japanese or Chinese record when no Japanese, Korean, or Chinese text was
// read off it: it is made unsure, so it asks for a look. A pocket is cut
// from a photo of the whole page, smaller than a card held up alone and
// under the sleeve's glare, and its label row often reads no Latin text
// whatever the card: on Eric's page photo (2026-11-18) his Latin-printed
// 151 Pidgeot, its number read 018/165, came out sure as the Japanese twin
// that shares the number. Returns true when it made the card unsure.
export const POCKET_ASIAN_WHY = 'The page photo did not show the card\'s language. Check the print.';

export function doubtPocket(session, id) {
	const item = mustFind(session, id);

	if (!item.page || !item.sure || !item.card || !['ja', 'zh-tw', 'zh-cn'].includes(item.card.lang)) {
		return false;
	}

	const read = item.read || {};
	const asian = (code) => ASIAN_LANGUAGES.includes(code);

	if (asian(read.script) || (read.name && asian(read.name.script)) || (read.language && asian(read.language.code)) || (item.labelCheck && asian(item.labelCheck.code))) {
		return false;
	}

	item.sure = false;
	item.why = POCKET_ASIAN_WHY;

	return true;
}

// A card whose set the catalog has not got yet, added by hand from its set
// code and number (the read's prefill, item.hand). It is saved against the
// record the set will have, `<set>-<number>`, in the catalog its language
// is saved in (Korean against the Japanese one, DESIGN.md section 5), with
// no finish to pick.
export function addByHand(session, id, {setId, number, language}, now = nowIso()) {
	const item = mustFind(session, id);
	const setCode = String(setId || '').trim();
	const localId = String(number || '').trim();

	if (!setCode || !localId || !language) {
		throw new Error('A set code, a number, and a language are needed.');
	}

	const lang = language === 'ko' ? 'ja' : catalogFor(language) === 'international' ? 'en' : language;

	setCard(item, {id: `${setCode}-${localId}`, image: null, lang, localId, name: `${setCode} ${localId}`, official: item.hand && item.hand.total ? String(Number(item.hand.total)) : null, setId: setCode, setName: setCode});
	item.card.byHand = true;
	item.language = language;
	item.languageBy = 'hand';
	item.variants = [];
	item.variantId = null;
	item.finishRaw = null;
	item.finishBy = 'plain';
	item.confirmed = true;
	item.status = 'ready';
	item.waitingFor = null;
	touch(session, now);

	return item;
}

// A card was chosen (by the match or by a tap): its finish starts over on
// the plain print once its variants are known.
function setCard(item, candidate) {
	item.card = candidate ? cardOf(candidate) : null;
	item.variants = null;
	item.variantId = null;
	item.finishRaw = null;
	item.finishBy = null;
	// Place it there starts on again for the new card, and its worth waits
	// for its price.
	delete item.place;
	item.worth = null;
}

// The chosen card's variants_detailed arrived: the picker starts on the
// default finish (js/scan/finish.js DEFAULT_FINISHES: normal, holo,
// reverse, or ask) when the card lists it, else on the plain print. With
// ask, a card with more than one finish starts with none picked and needs a
// look (blocker 'finish'); a card with one starts on it.
export function applyVariants(session, id, cardId, variants, now = nowIso(), finish = null) {
	const item = mustFind(session, id);

	if (!item.card || item.card.id !== cardId) {
		return item;
	}

	item.variants = Array.isArray(variants) ? variants : [];

	const preferred = defaultVariantId(item.variants, finish);

	if (preferred) {
		pick(item, preferred);
		item.finishBy = 'default';
	}
	// Ask counts the catalog's printings only: the raw finishes are on
	// every card, and a card with no printing saves with no finish as before.
	else if (finish === 'ask' && finishOptions(item.variants, item.card && item.card.id).filter((option) => option.variantId).length > 1) {
		pick(item, null);
		item.finishBy = 'ask';
	}
	else {
		pick(item, plainVariantId(item.variants));
		item.finishBy = 'plain';
	}

	item.status = 'ready';
	item.waitingFor = null;
	touch(session, now);

	return item;
}

// "This one", or one of the other candidates, or a search result: a
// tap that clears the low-confidence flag.
export function chooseCard(session, id, candidate, now = nowIso()) {
	const item = mustFind(session, id);

	if (candidate) {
		const same = item.card && item.card.id === candidate.id && item.card.catalog === catalogFor(candidate.lang);

		if (!same) {
			setCard(item, candidate);
		}

		if (!item.candidates.some((c) => c.id === candidate.id && c.lang === candidate.lang)) {
			item.candidates = [candidate, ...item.candidates].slice(0, 6);
		}
	}

	item.confirmed = true;
	item.status = 'ready';
	item.waitingFor = null;
	touch(session, now);

	return item;
}

// The language a card the picture settled starts in, when nothing set one:
// `code` (the person's last Western pick), as languageBy 'default'. Only for
// a card whose catalog holds that language's prints.
//
// A card whose label row read no Latin text, or whose record is Japanese or
// Chinese (languageHint 'non-latin'), never starts in a Western pick: it
// starts in `asian`, the last Asian language picked (Korean before any
// pick: most of the owner's Asian cards are Korean), when its record can
// hold that print (a Korean copy is saved against the Japanese record). On
// Eric's phone (version 25) a Chinese Eevee whose label read nothing
// started in Portuguese. Returns whether it was set.
export function defaultLanguage(session, id, code, now = nowIso(), {asian = null} = {}) {
	const item = mustFind(session, id);

	if (item.languageBy || item.language || !item.card) {
		return false;
	}

	const evidence = item.languageHint === 'non-latin' ? asianEvidence(item) : null;
	const noLatin = Boolean(evidence && evidence.level);

	if (evidence && !evidence.level) {
		// Nothing but a missing label points to an Asian print: Western it is.
		item.languageHint = null;
		item.labelIgnored = evidence.why;
	}

	if (noLatin && asian) {
		item.asianGuess = asian;
	}

	// A weak sign (a full-art card, whose row sits over the art) orders the
	// Asian chips first but keeps a Western pick its record can hold.
	const pick = !noLatin || (evidence.level === 'weak' && catalogFits(code, item.card.catalog)) ? code : asian;

	if (!isScanLanguage(pick) || !catalogFits(pick, item.card.catalog)) {
		touch(session, now);

		return false;
	}

	item.language = pick;
	item.languageBy = 'default';
	touch(session, now);

	return true;
}

// Whether a label read found no Latin text at all.
const noLatinText = (label) => Boolean(label) && (!label.code || label.code === 'non-latin');

// TCGdex's categories for cards with no weakness and resistance row.
const NO_LABEL_ROW = /^(trainer|energy|dresseur|entrenador|allenatore|treinador|energie|energ[ií]a|[eé]nergie|トレーナー|エネルギー)/i;

// The languages of the card's picture group: the picture's own group when
// the match came from the picture, otherwise the card and its candidates.
const groupLangs = (item) => (item.groupLangs && item.groupLangs.length ? item.groupLangs : [item.card && item.card.lang, ...(item.candidates || []).map((c) => c && c.lang)].filter(Boolean));

// Whether a label row that read no Latin text says the card is a Japanese,
// Korean, or Chinese print: {level, why}. level 'strong' for a Pokémon
// whose picture group holds an Asian print; 'weak' when that Pokémon is
// full art (its row is printed over the art, where it often reads
// nothing); null when nothing else points to an Asian print: a Trainer or
// an Energy (no weakness row to read; Misty's Vitality on Eric's phone,
// version 26, went Korean), or a group with no Asian print at all. A
// category not known yet counts as a Pokémon.
export function asianEvidence(item) {
	const category = item.card && item.card.category;

	if (category && NO_LABEL_ROW.test(category)) {
		return {level: null, why: `a ${category} card has no weakness row to read`};
	}

	if (!groupLangs(item).some((lang) => ASIAN_LANGUAGES.includes(lang))) {
		return {level: null, why: 'no Japanese, Korean, or Chinese print shares this picture'};
	}

	return item.card && item.card.full ? {level: 'weak', why: 'a full-art card, whose row is printed over the art'} : {level: 'strong', why: null};
}

// The label row, read in the background for a card whose language was a
// default: {code, confidence}. A clear read (LANGUAGE_SURE) of a language
// whose prints the card's catalog holds replaces the default, or confirms
// it; a weaker one leaves it. A read that found no Latin text at all takes
// a Western default back (it was the last pick, and nothing on the card
// says so): the card then starts in `asian` (the last Asian pick) when the
// picture's candidates hold a print that language is saved against, and
// otherwise in nothing, with the Asian chips first. Returns true when the
// language changed (the caller looks the card up again when its record
// cannot hold the new language: needsRematch).
export function applyLabel(session, id, label, now = nowIso(), {asian = null, category = null, western = null} = {}) {
	const item = mustFind(session, id);

	item.labelCheck = label ? {code: label.code || null, confidence: label.confidence || 0, ms: label.ms ?? null, text: label.text || '', waitedMs: label.waitedMs ?? null} : null;

	if (category && item.card) {
		item.card.category = category;
	}

	const open = item.languageBy === 'default' || (!item.languageBy && !item.language && Boolean(item.card));

	if (open && noLatinText(label) && !ASIAN_LANGUAGES.includes(item.language)) {
		// A pocket's label row reads no Latin text whatever the card (applyRead):
		// no evidence, so the Western pick stands (Eric's Portuguese Charizard ex
		// on his page photo, 2026-11-19, was left with no language at all).
		const evidence = item.page ? {level: null, why: 'a binder pocket\'s label row, cut from a page photo, often reads no Latin text'} : asianEvidence(item);
		// A Japanese print with no image is in no picture group, so a Korean M6
		// card shows only its English print. When the language picked last in
		// this tray is Japanese or Korean, and a card of the same English set
		// was found in it (applyPrint), it speaks for this one, whose own print
		// is then looked up (Eric, 2026-12-23). Not for other sets: a glared
		// Portuguese label reads no Latin text either.
		const last = lastPick(session);
		const lifted = !item.page && !evidence.level && ['ja', 'ko'].includes(last) && /^pok/i.test(item.card.category || '')
			&& session.items.some((other) => other !== item && other.printOf === item.card.setId && other.language === last);

		if (lifted) {
			item.languageHint = 'non-latin';
			item.asianGuess = last;
			item.labelIgnored = null;
			item.language = last;
			item.languageBy = 'default';
			touch(session, now);

			return true;
		}

		if (!evidence.level) {
			// A missing label alone is no evidence: the Western pick stands, or
			// is applied when the card had none.
			item.languageHint = null;
			item.labelIgnored = evidence.why;

			const fits = !item.language && isScanLanguage(western) && !ASIAN_LANGUAGES.includes(western) && catalogFits(western, item.card.catalog);

			if (fits) {
				item.language = western;
				item.languageBy = 'default';
			}

			touch(session, now);

			return fits;
		}

		const guess = asian || 'ko';
		const printed = groupLangs(item).some((lang) => catalogFits(guess, catalogFor(lang)));

		item.languageHint = 'non-latin';
		item.asianGuess = guess;
		item.labelIgnored = null;

		if (evidence.level === 'weak' && item.language) {
			// Asian chips first, the Western default kept.
			touch(session, now);

			return false;
		}

		item.language = printed ? guess : null;
		item.languageBy = printed ? 'default' : null;
		touch(session, now);

		return true;
	}

	if (item.languageBy !== 'default' || !label || !label.code || label.code === 'non-latin' || (label.confidence || 0) < LANGUAGE_SURE || !isScanLanguage(label.code) || !item.card || !catalogFits(label.code, item.card.catalog)) {
		touch(session, now);

		return false;
	}

	const changed = item.language !== label.code;

	item.language = label.code;
	item.languageBy = 'read';
	touch(session, now);

	return changed;
}

// A binder pocket's language read off its text (view.js checkLabelLater):
// by 'text', its attack text (read.js readTextLanguage), or by 'stage', its
// stage label (read.js readStage). English or Portuguese, set on a pocket
// whose language was a default or never set, when its record holds that
// language's print (the two share one Western record, so the card itself
// never changes). The read is kept for the scan log, as textCheck or
// stageCheck. Returns whether the language changed.
export function applyStage(session, id, stage, now = nowIso(), {by = 'stage'} = {}) {
	const item = mustFind(session, id);

	item[by === 'text' ? 'textCheck' : 'stageCheck'] = stage ? {code: stage.code || null, ms: stage.ms ?? null, text: stage.text || '', votes: stage.votes || null} : null;

	const open = item.languageBy === 'default' || (!item.languageBy && !item.language);

	if (!item.page || !open || !stage || !['en', 'pt'].includes(stage.code) || !item.card || !catalogFits(stage.code, item.card.catalog)) {
		touch(session, now);

		return false;
	}

	const changed = item.language !== stage.code;

	item.language = stage.code;
	item.languageBy = by;
	item.languageHint = stage.code;
	touch(session, now);

	return changed;
}

// The card's name, picture, and set name in its language's print (`local`:
// {lang, name, image, setName} from that language's set record), or back to
// the catalog's own when local is null. The English ones are kept to come
// back to. cardId guards against a card changed meanwhile.
export function localisePrint(session, id, cardId, local, now = nowIso()) {
	const item = mustFind(session, id);

	if (!item.card || item.card.id !== cardId) {
		return item;
	}

	const own = item.card.own || {image: item.card.image, name: item.card.name, setName: item.card.setName};

	if (local) {
		item.card = {...item.card, image: local.image || own.image, name: local.name, own, print: local.lang, setName: local.setName || own.setName};
	}
	else if (item.card.own) {
		const card = {...item.card, image: own.image, name: own.name, setName: own.setName};

		delete card.own;
		delete card.print;
		item.card = card;
	}

	touch(session, now);

	return item;
}

// Sets one card's language. Returns true when the chosen card's catalog does
// not hold prints in that language, so the card must be looked up again
// (a Japanese match changed to English, say).
export function setLanguage(session, id, code, by = 'hand', now = nowIso()) {
	const item = mustFind(session, id);

	if (!isScanLanguage(code)) {
		throw new Error(`Unknown language ${code}.`);
	}

	item.language = code;
	item.languageBy = by;
	touch(session, now);

	// The card taken off it for a language it had no print in (applyPrint)
	// is looked up again.
	if (!item.card && item.noPrint) {
		item.noPrint = null;

		return true;
	}

	return needsRematch(item);
}

// A card found in a catalog its language is not kept in (a Korean copy of
// the English Delta Reign card its picture matched), once its own print was
// looked for (js/scan/asian-print.js asianPrint). Always ends the wait: on
// the print, on several to pick from, or on none, with the search and Add by
// hand (Eric, 2026-12-23: such a card said "Looking it up…" for good).
export function applyPrint(session, id, found, now = nowIso()) {
	const item = mustFind(session, id);
	const {candidates = [], card = null, failed = false, numbered = false, sure = false, why = null} = found || {};
	const was = item.card;
	const settled = item.sure || item.confirmed;

	setCard(item, card);
	item.candidates = candidates;
	item.confirmed = false;
	item.sure = Boolean(card && sure && (settled || numbered));
	item.why = why;
	item.disagree = false;
	item.hand = null;
	item.noPrint = null;
	// The English set it was found in (applyLabel).
	item.printOf = card && was ? was.setId : null;

	if (card && !item.sure && !why) {
		item.why = 'Check the print.';
	}

	if (!card) {
		item.noPrint = item.language;

		if (!candidates.length) {
			item.hand = {language: item.language, number: '', setCode: '', total: null};
			item.why = `${failed ? `The print of ${was ? was.name : 'this card'} in the language picked could not be looked up.` : `No print of ${was ? was.name : 'this card'} was found in the language picked.`} Search for it, add it by hand, or pick another language.`;
		}
	}

	item.status = 'ready';
	item.waitingFor = null;
	touch(session, now);

	return item;
}

export const needsRematch = (item) => Boolean(item.card && item.language && !catalogFits(item.language, item.card.catalog));

// A picker value on a tray card: a variantId sets variant_id, "raw:" and
// monprice's word sets finish_raw (js/scan/finish.js finishOptions), never
// both, as the card page's finishFields stores them.
function pick(item, value) {
	const raw = value && value.startsWith(RAW);

	item.variantId = value && !raw ? value : null;
	item.finishRaw = raw ? value.slice(RAW.length) : null;
}

// value: a finishOptions value (a variantId, or "raw:" and a word).
export function setFinish(session, id, value, by = 'hand', now = nowIso()) {
	const item = mustFind(session, id);

	if (!findOption(item.variants, item.card && item.card.id, value)) {
		throw new Error(`The card has no printing ${value}.`);
	}

	pick(item, value);
	item.finishBy = by;
	touch(session, now);

	return item;
}

// What the card is worth (js/scan/worth.js scanWorth), or null. Returns
// true when it has just become valuable (it was not before).
export function setWorth(session, id, worth, now = nowIso()) {
	const item = mustFind(session, id);
	const was = Boolean(item.worth && item.worth.valuable);

	item.worth = worth && (worth.brl !== null || worth.rising) ? {brl: worth.brl, change: worth.change ?? null, rising: Boolean(worth.rising), source: worth.source || null, valuable: Boolean(worth.valuable)} : null;
	touch(session, now);

	return Boolean(item.worth && item.worth.valuable) && !was;
}

export function setCondition(session, id, condition, by = 'hand', now = nowIso()) {
	const item = mustFind(session, id);

	if (condition !== null && !CONDITIONS.includes(condition)) {
		throw new Error(`Unknown condition ${condition}.`);
	}

	item.condition = condition;
	item.conditionBy = condition === null ? null : by;
	touch(session, now);

	return item;
}

// The most copies one tray card stands for, as the Add sheet's MAX_ADD
// (js/copy-sheet.js).
export const COPIES_MAX = 20;

// How many copies a tray card stands for: 1 to COPIES_MAX.
export const copiesOf = (item) => (Number.isInteger(item.copies) ? Math.max(1, Math.min(COPIES_MAX, item.copies)) : 1);

// Sets a tray card's copy count, kept within 1 to COPIES_MAX. Returns the
// count it now has.
export function setCopies(session, id, count, now = nowIso()) {
	const item = mustFind(session, id);
	const next = Math.max(1, Math.min(COPIES_MAX, Math.round(Number(count)) || 1));

	if (next === 1) {
		delete item.copies;
	}
	else {
		item.copies = next;
	}

	touch(session, now);

	return next;
}

export function removeItem(session, id, now = nowIso()) {
	const index = session.items.findIndex((item) => item.id === id);

	if (index < 0) {
		return null;
	}

	const [item] = session.items.splice(index, 1);

	touch(session, now);

	return item;
}

// ------------------------------------------------------------ what each card needs

// Why a card cannot be saved yet, or null when it can: reading, matching,
// waiting (for signal), unmatched, unsure, language, rematch, finishes,
// finish (the default finish is Ask and none is picked yet).
export function blocker(item) {
	if (item.status === 'reading') {
		return 'reading';
	}

	if (item.status === 'matching') {
		return 'matching';
	}

	if (item.status === 'waiting') {
		return 'waiting';
	}

	// No card chosen: unsure while there are candidates to pick from,
	// unmatched when there are none.
	if (!item.card) {
		return item.candidates && item.candidates.length ? 'unsure' : 'unmatched';
	}

	if (!item.sure && !item.confirmed) {
		return 'unsure';
	}

	// A blurred holder capture added because another card landed, or the
	// scanner left, before a sharper look of it came (view.js flushRetry):
	// checked by a tap, however sure its match, so it is never added
	// silently (Eric, 2026-11-06).
	if (item.check && !item.confirmed) {
		return 'unsure';
	}

	if (!item.language) {
		return 'language';
	}

	if (needsRematch(item)) {
		return 'rematch';
	}

	if (item.variants === null) {
		return 'finishes';
	}

	if (item.finishBy === 'ask' && !pickOf(item)) {
		return 'finish';
	}

	return null;
}

// A card a person has to look at: everything but the ones still being
// worked on or waiting for signal.
const LOOK = new Set(['unmatched', 'unsure', 'language', 'finish']);

export const needsLook = (item) => LOOK.has(blocker(item));

export const isSavable = (item) => blocker(item) === null;

// The plain-language reason a card needs a look, for its sheet. A blurred
// capture says so first, and whether its number read (design review,
// 2026-11-06: one short line for a reader whose first language is not
// English).
export const BLURRED_WHY = 'Blurred picture';

export function lookReason(item) {
	switch (blocker(item)) {
		case 'unmatched':
			return item.blurred ? `${BLURRED_WHY}, and no card was found. Search for it, or remove it.` : item.why || 'No card was found. Search for it, or remove it.';
		case 'unsure':
			if (!item.blurred) {
				return item.why || 'Not sure this is the card. Tap the right one.';
			}

			if (item.card && item.sure) {
				return `${BLURRED_WHY}. Tap This one if it is right.`;
			}

			return item.read && item.read.number ? `${BLURRED_WHY}. Tap the right card.` : `${BLURRED_WHY}, and the number did not read. Tap the right card.`;
		case 'language':
			return 'Not sure of the language. Pick the one printed on the card.';
		case 'finish':
			return 'Pick the finish of this card.';
		default:
			return null;
	}
}

// ------------------------------------------------------------ duplicates

const cardKey = (catalog, cardId) => `${catalog}|${cardId}`;

// The person's live card entries by card: Map "<catalog>|<card id>" ->
// {total, byLanguage: Map lang -> count, entries}.
export function ownedIndex(entries) {
	const owned = new Map();

	for (const entry of entries || []) {
		if (!entry || entry.deleted_at || !entry.card_id) {
			continue;
		}

		const key = cardKey(entry.catalog || 'international', entry.card_id);

		if (!owned.has(key)) {
			owned.set(key, {byLanguage: new Map(), entries: [], total: 0});
		}

		const item = owned.get(key);

		item.total++;
		item.entries.push(entry);
		item.byLanguage.set(entry.language, (item.byLanguage.get(entry.language) || 0) + 1);
	}

	return owned;
}

// How many of this card the person owns: in the scan's language
// (inLanguage), in all (total), and the languages they own it in.
export function ownedFor(item, owned) {
	if (!item.card) {
		return {entries: [], inLanguage: 0, languages: [], total: 0};
	}

	const found = owned && owned.get(cardKey(item.card.catalog, item.card.id));

	if (!found) {
		return {entries: [], inLanguage: 0, languages: [], total: 0};
	}

	return {entries: found.entries, inLanguage: item.language ? found.byLanguage.get(item.language) || 0 : 0, languages: sortLanguages([...found.byLanguage.keys()].filter(Boolean)), total: found.total};
}

const sameCopy = (a, b) => a.card && b.card && a.card.id === b.card.id && a.card.catalog === b.card.catalog && a.language === b.language;

// How many copies of this card the tray holds in this language, each tray
// card counted with its copies.
const trayCopies = (session, item) => session.items.filter((other) => sameCopy(other, item)).reduce((sum, other) => sum + copiesOf(other), 0);

// How many copies of this card, in this language, there will be once the
// session is saved: the ones owned plus the ones in the tray (with each
// tray card's copies). A tile badges it from 2 up (never ×1).
export function quantity(session, item, owned) {
	if (!item.card) {
		return copiesOf(item);
	}

	return ownedFor(item, owned).inLanguage + trayCopies(session, item);
}

// Why the badge is there: "owned" when the person already has one in that
// language, "twice" when the session holds it more than once.
export function duplicateKind(session, item, owned) {
	if (!item.card) {
		return null;
	}

	if (ownedFor(item, owned).inLanguage) {
		return 'owned';
	}

	return trayCopies(session, item) > 1 ? 'twice' : null;
}

// ------------------------------------------------------------ wishlist marks

// Which family members want this card, from their wishlists kept on the
// phone: [{name, userId, unconfirmed}]. The names come from the data as
// wishlist.familyWishlists() returns it, never made up.
export function wishMarks(item, family) {
	if (!item.card) {
		return [];
	}

	const rows = wishedBy(item.card.id, {catalog: item.card.catalog, language: item.language, variantId: item.variantId}, family);
	const seen = new Map();

	for (const row of rows) {
		if (!seen.has(row.userId || row.name)) {
			seen.set(row.userId || row.name, {name: row.name, unconfirmed: row.unconfirmed, userId: row.userId});
		}
	}

	return [...seen.values()];
}

// "Member A wants this", "Member A and Member B want this", "Member A, Member B, and Member C want this".
export function wishLine(marks) {
	const names = marks.map((mark) => mark.name);

	if (!names.length) {
		return null;
	}

	const list = names.length === 1
		? names[0]
		: names.length === 2
			? `${names[0]} and ${names[1]}`
			: `${names.slice(0, -1).join(', ')}, and ${names[names.length - 1]}`;

	return `${list} ${names.length === 1 ? 'wants' : 'want'} this`;
}

// ------------------------------------------------------------ binder placeholders

// A placeholder (js/binders.js placeholderList) fits a tray card with the
// same card ID in the same catalog; one that names no catalog fits any.
const fitsPlaceholder = (item, spot) => Boolean(item.card) && spot.card_id === item.card.id && (!spot.catalog || spot.catalog === item.card.catalog);

const spotKey = (spot) => `${spot.binder_id}|${spot.page}|${spot.position}`;

// Place it there: on unless switched off on this card (item.place false).
export const placeOn = (item) => item.place !== false;

// What a scanner answer left on a card that a person can change before the
// next answer comes (js/scan/view.js pictureItemNow's full answer,
// narrowLater): the card, Confirm, the language and how it was set, and the
// finish and Place it there picked by hand. The next answer replaces the
// card's only when none of these changed, since applyPicture puts a new
// card on its plain finish with Place it there on again (setCard), and a
// pick made while the card was read would be reset with no word (a review,
// 2026-11-20). A finish the scanner set itself (its default, the plain
// print, or Ask) is not a pick: the finishes load between the two answers.
const PICKED_FINISH = ['all', 'hand'];

export const answerSnapshot = (item) => ({
	card: item.card ? item.card.id : null,
	confirmed: Boolean(item.confirmed),
	finish: PICKED_FINISH.includes(item.finishBy) ? `${item.finishBy}:${pickOf(item)}` : null,
	language: item.language || null,
	languageBy: item.languageBy || null,
	place: typeof item.place === 'boolean' ? item.place : null,
});

export function untouchedSince(before, item) {
	const now = answerSnapshot(item);

	return Object.keys(now).every((key) => now[key] === before[key]);
}

export function setPlace(session, id, on, now = nowIso()) {
	const item = mustFind(session, id);

	item.place = Boolean(on);
	touch(session, now);

	return item;
}

// Which placeholder each tray card goes in (DESIGN.md section 3, "If a
// binder placeholder waits"): Map item id -> {spot, more, taken}, for the
// cards some placeholder fits. Cards claim placeholders in the order they
// were scanned, each the first by binder order that no earlier card set to
// Place it there has claimed, so two copies and one placeholder fill it
// once. spot is null (and taken true) when earlier cards claimed every one
// that fits; more counts the other free ones that fit. ids: only these
// cards claim (the ones being saved); every card when left out.
export function placeholderPlan(session, placeholders, {ids = null} = {}) {
	const claimed = new Set();
	const out = new Map();

	for (const item of session.items) {
		if (ids && !ids.has(item.id)) {
			continue;
		}

		const free = (placeholders || []).filter((spot) => fitsPlaceholder(item, spot) && !claimed.has(spotKey(spot)));
		const fits = free.length || (placeholders || []).some((spot) => fitsPlaceholder(item, spot));

		if (!fits) {
			continue;
		}

		const spot = free[0] || null;

		if (spot && placeOn(item)) {
			claimed.add(spotKey(spot));
		}

		out.set(item.id, {more: Math.max(0, free.length - 1), spot, taken: !spot});
	}

	return out;
}

// "Goes in Binder 2, page 7, pocket 4", "+2 more" after it when more fit.
export function placeholderLine(plan) {
	if (!plan || !plan.spot) {
		return null;
	}

	const {binder_name: name, page, position} = plan.spot;

	return `Goes in ${name}, page ${page}, pocket ${position}${plan.more ? ` +${plan.more} more` : ''}`;
}

// The pockets to fill once the cards are saved: saved is [{itemId,
// entryId}] as the save wrote them. Returns [{binderId, page, position,
// entryId, cardId}] for the saved cards set to Place it there.
export function placementsToSave(session, saved, placeholders) {
	const ids = new Set(saved.map((row) => row.itemId));
	const plan = placeholderPlan(session, placeholders, {ids});
	const out = [];
	// One copy of a tray card with several fills its pocket; the rest are
	// spares.
	const placed = new Set();

	for (const row of saved) {
		const item = findItem(session, row.itemId);
		const found = plan.get(row.itemId);

		if (item && found && found.spot && placeOn(item) && !placed.has(row.itemId)) {
			placed.add(row.itemId);
			out.push({binderId: found.spot.binder_id, cardId: item.card.id, entryId: row.entryId, page: found.spot.page, position: found.spot.position});
		}
	}

	return out;
}

// ------------------------------------------------------------ Set for all

// The finishes Set for all can offer: every finish some tray card has, by
// finishKey, with a label and how many cards have it.
export function sessionFinishes(session) {
	const found = new Map();

	for (const item of session.items) {
		// The catalog's printings only: a raw finish is offered on one card at a
		// time, never set across the tray.
		for (const option of finishOptions(item.variants, item.card && item.card.id).filter((entry) => entry.variantId)) {
			const entry = found.get(option.key) || {count: 0, key: option.key, label: option.label};

			entry.count++;
			found.set(option.key, entry);
		}
	}

	return [...found.values()];
}

function plannedChange(item, field, value) {
	if (field === 'language') {
		return item.language === value ? null : {by: item.languageBy};
	}

	if (field === 'condition') {
		return item.condition === value ? null : {by: item.conditionBy};
	}

	if (field === 'finish') {
		if (!item.variants) {
			return {skip: true};
		}

		const option = finishOptions(item.variants, item.card && item.card.id).find((entry) => entry.variantId && entry.key === value);

		if (!option) {
			return {skip: true};
		}

		return option.value === pickOf(item) ? null : {by: item.finishBy, value: option.value};
	}

	throw new Error(`Set for all sets language, finish, or condition, not ${field}.`);
}

// What Set for all would do: {total, changes, hand, skipped}. hand counts
// the cards among the changes that were set by hand; skipped, for a finish,
// the cards with no such printing (or no card yet).
export function setForAllPreview(session, field, value, {ids = null, onlyDefault = false} = {}) {
	const items = scopeOf(session, {ids, onlyDefault});
	const out = {changes: 0, hand: 0, skipped: 0, total: items.length};

	// A page's row says how many of its cards it leaves as they are.
	if (ids || onlyDefault) {
		out.kept = (ids ? ids.length : session.items.length) - items.length;
	}

	for (const item of items) {
		const change = plannedChange(item, field, value);

		if (!change) {
			continue;
		}

		if (change.skip) {
			out.skipped++;
			continue;
		}

		out.changes++;

		if (change.by === 'hand') {
			out.hand++;
		}
	}

	return out;
}

// The cards Set for all reaches: every card in the tray, or only `ids` (a
// binder page's, js/scan/sheets.js pageSheet); with onlyDefault, only those
// whose language is a default, not set, or set for all (the row itself
// sets it so, and a second tap must reach it), so a language read off the
// card or picked by hand stays as it is (the page's language row).
function scopeOf(session, {ids = null, onlyDefault = false} = {}) {
	const wanted = ids ? new Set(ids) : null;

	return session.items.filter((item) => (!wanted || wanted.has(item.id)) && (!onlyDefault || !item.languageBy || item.languageBy === 'default' || item.languageBy === 'all'));
}

// Applies Set for all. keepHand leaves the cards set by hand alone; ids and
// onlyDefault narrow it as scopeOf says. Returns {changed: [ids], rematch:
// [ids]}: rematch lists the cards whose new language lives in another
// catalog, so they must be looked up again.
export function setForAll(session, field, value, {ids = null, keepHand = false, onlyDefault = false} = {}, now = nowIso()) {
	const changed = [];
	const rematch = [];

	for (const item of scopeOf(session, {ids, onlyDefault})) {
		const change = plannedChange(item, field, value);

		if (!change || change.skip || (keepHand && change.by === 'hand')) {
			continue;
		}

		if (field === 'language') {
			if (setLanguage(session, item.id, value, 'all', now)) {
				rematch.push(item.id);
			}
		}
		else if (field === 'condition') {
			setCondition(session, item.id, value, 'all', now);
		}
		else {
			setFinish(session, item.id, change.value, 'all', now);
		}

		changed.push(item.id);
	}

	touch(session, now);

	return {changed, rematch};
}

// ------------------------------------------------------------ Done

// The Done sheet's numbers: {total, savable, look, waiting, busy, owned,
// copies, savableCopies, ownedCopies, byLanguage: [[lang, n]]}. total and
// the counts beside it count tray cards; copies counts every copy they
// stand for (the Copies stepper), savableCopies and ownedCopies the copies
// of the savable and the already owned ones. byLanguage counts the copies
// of every card whose language is set; owned counts the savable cards
// already owned in their language.
export function doneSummary(session, owned) {
	const out = {busy: 0, byLanguage: [], copies: 0, look: 0, owned: 0, ownedCopies: 0, savable: 0, savableCopies: 0, total: session.items.length, waiting: 0};
	const languages = new Map();

	for (const item of session.items) {
		const reason = blocker(item);
		const copies = copiesOf(item);

		out.copies += copies;

		if (item.language) {
			languages.set(item.language, (languages.get(item.language) || 0) + copies);
		}

		if (reason === null) {
			out.savable++;
			out.savableCopies += copies;

			if (ownedFor(item, owned).inLanguage) {
				out.owned++;
				out.ownedCopies += copies;
			}
		}
		else if (reason === 'waiting') {
			out.waiting++;
		}
		else if (LOOK.has(reason)) {
			out.look++;
		}
		else {
			out.busy++;
		}
	}

	out.byLanguage = [...languages.entries()].sort((a, b) => b[1] - a[1]);

	return out;
}

// Done is blocked while a card needs a look or is still being read.
export const canSave = (summary) => summary.look === 0 && summary.busy === 0 && summary.savable > 0;

// The card entries to save, one per physical card (DESIGN.md section 3,
// "One physical card, one entry"): [{itemId, fields}], a tray card with
// copies giving that many alike rows. skipOwned leaves out the cards
// already owned in their language ("Skip" on the Done sheet).
export function entriesToSave(session, owned, {skipOwned = false} = {}) {
	const out = [];

	for (const item of session.items) {
		if (!isSavable(item)) {
			continue;
		}

		if (skipOwned && ownedFor(item, owned).inLanguage) {
			continue;
		}

		const fields = {
			card_id: item.card.id,
			catalog: item.card.catalog,
			language: item.language,
			language_source: 'scan',
			variant_id: item.variantId || null,
		};

		// A raw finish (the catalog lists no plain print of that kind) is
		// monprice's word with no variant ID, as copy-sheet finishFields saves it.
		if (!item.variantId && item.finishRaw) {
			fields.finish_raw = item.finishRaw;
		}

		if (item.card.catalog !== catalogFor(item.language)) {
			fields.fallback = true;
		}

		if (item.condition) {
			fields.condition = item.condition;
		}

		for (let i = 0; i < copiesOf(item); i++) {
			out.push({fields: {...fields}, itemId: item.id});
		}
	}

	return out;
}

// After a save: the saved cards leave the tray, and Undo session remembers
// exactly the entries that were written. skippedIds: the cards Skip cards I
// own left out, which leave the tray too, before the emptied-tray check, so
// a tray that ends empty always drops the language picks.
export function afterSave(session, saved, now = nowIso(), skippedIds = []) {
	const ids = new Set([...saved.map((row) => row.itemId), ...skippedIds]);

	session.items = session.items.filter((item) => !ids.has(item.id));
	session.lastSave = {at: now, entryIds: saved.map((row) => row.entryId), count: saved.length};

	// An emptied tray ends the session: the next card starts in Portuguese
	// again (the header above), and the next card in it starts a new
	// session, which ends Undo session (liveUndo).
	if (!session.items.length) {
		delete session.picks;
		session.lastSave.emptied = true;
	}

	session.sheetShown = session.items.length > 0 && session.sheetShown;
	touch(session, now);

	return session.lastSave;
}

// How long Undo session stays on offer after a save. It used to stay
// until the next save, across restarts and days, so one tap a week later
// deleted every copy saved, with all its edits since.
export const UNDO_SESSION_MS = 60 * 60 * 1000;

// The save Undo session may still take back, or null. Drops it (mutating
// the session) once it is over an hour old, or once a card was scanned into
// the tray the save emptied: that card starts a new session. Call it before
// offering the Undo, and on loading a stored draft.
export function liveUndo(session, now = nowIso()) {
	const last = session && session.lastSave;

	if (!last) {
		return null;
	}

	const age = Date.parse(now) - Date.parse(last.at);
	const newSession = last.emptied && (session.items || []).some((item) => String(item.captured_at || '') > String(last.at));

	if (!(age >= 0 && age < UNDO_SESSION_MS) || newSession) {
		session.lastSave = null;

		return null;
	}

	return last;
}

// A saved copy's fingerprint, for Undo session to tell whether it changed
// since the save: the copy's own fields (start-over.js copyHash) and where
// it sits in the binders (a pocket, or a binder's tray), since a placement
// lives on the binder rather than on the copy.
export function copyFingerprint(entry, doc) {
	const spot = placements((doc && doc.binders) || []).get(entry.id);
	const staged = ((doc && doc.binders) || []).filter((binder) => binder && stagedOf(binder).includes(entry.id)).map((binder) => binder.id).sort();
	const place = spot ? `${spot.binder.id}/${spot.slot.page}/${spot.slot.position}` : null;

	return copyHash({...entry, __place: place, __staged: staged});
}

// The fingerprints of the copies a save wrote, taken right after it (and
// after the scanner placed them), kept with the save.
export function recordFingerprints(session, doc) {
	const last = session.lastSave;

	if (!last) {
		return;
	}

	const ids = new Set(last.entryIds);

	last.hashes = Object.fromEntries((doc.cards || []).filter((entry) => entry && ids.has(entry.id)).map((entry) => [entry.id, copyFingerprint(entry, doc)]));
}

// Which saved copies Undo session removes: those still as saved. A copy
// changed since (graded, priced, favorited, placed) is kept. A save with no
// fingerprints (an older draft) removes nothing it cannot vouch for.
// Resolves {remove, kept}: entry IDs.
export function undoPlan(lastSave, doc) {
	const out = {kept: [], remove: []};

	if (!lastSave) {
		return out;
	}

	const live = new Map((doc.cards || []).filter((entry) => entry && !entry.deleted_at).map((entry) => [entry.id, entry]));
	const hashes = lastSave.hashes || {};

	for (const id of lastSave.entryIds || []) {
		const entry = live.get(id);

		if (!entry) {
			continue;
		}

		(hashes[id] && hashes[id] === copyFingerprint(entry, doc) ? out.remove : out.kept).push(id);
	}

	return out;
}

// Undo session: the entry IDs to delete, and the session forgets them.
export function takeUndo(session, now = nowIso()) {
	const last = session.lastSave;

	session.lastSave = null;
	touch(session, now);

	return last ? last.entryIds : [];
}

// The languages a tile's chips offer, in the order to show them: Portuguese
// and English first (the owner collects in Brazil, so those are most of the
// cards he holds; Q-21 in plans/audit-qa.md), then the read's guess when it
// is neither, then the rest in the language table's order. A card whose label row read
// no Latin text ('non-latin') leads with the Asian languages instead: the
// last Asian one picked (item.asianGuess), then Japanese, Korean, and
// Chinese (Traditional, Simplified). An order, never a preselection.
export const LEADING_LANGUAGES = ['pt', 'en'];

const ASIAN_CHIPS = ['ja', 'ko', 'zh-tw', 'zh-cn'];

export function languageChoices(item) {
	const hint = item.languageHint;
	const order = hint === 'non-latin'
		? [...(ASIAN_LANGUAGES.includes(item.asianGuess) ? [item.asianGuess] : []), ...ASIAN_CHIPS, ...LEADING_LANGUAGES, ...SCAN_LANGUAGES]
		: [...LEADING_LANGUAGES, ...(isScanLanguage(hint) ? [hint] : []), ...SCAN_LANGUAGES];

	return order.filter((code, index) => order.indexOf(code) === index);
}

// The finish chip for the item's current pick, or null on the plain print.
export function itemFinishChip(item) {
	const option = findOption(item.variants, item.card && item.card.id, pickOf(item));

	return option ? option.chip : null;
}


// ------------------------------------------------------------ the scan report

// The scan report: everything a read and a lookup did, as plain text the
// owner can copy on the phone and paste to us (no images). reportOfRead and
// reportOfMatch keep the facts on the tray card (item.report), small enough
// to store with the draft, so a report still shows after the app closes;
// reportText words them.

// The OCR reads, in the order the report lists them, with their names.
export const REPORT_FIELDS = [
	['name', 'Name strip'],
	['hp', 'HP'],
	['numberLeft', 'Number, bottom left'],
	['numberRight', 'Number, bottom right'],
	['setCode', 'Set code box'],
	['label', 'Weakness row (language)'],
	['attacks', 'Attack names'],
];

// How many candidates the report lists.
export const REPORT_CANDIDATES = 5;

// The mean confidence (0 to 100) of the words OCR found, or null.
function wordConfidence(result) {
	const words = (result.lines || []).flatMap((line) => line.words || []);

	if (!words.length) {
		return typeof result.confidence === 'number' && result.confidence > 0 ? result.confidence : null;
	}

	return Math.round(words.reduce((sum, word) => sum + (word.confidence || 0), 0) / words.length);
}

// What the read left for the report: result is js/scan/identify.js's
// answer. captureMs: how long the capture took; source: 'camera', 'photo',
// or 'page' (a pocket of a binder page photo, js/scan/page.js); frame: the
// image's size, "width x height"; geometry: where the guide and the capture
// were (js/scan/view.js geometryReport: the camera's
// frame, the stage, the guide on the screen, the guide and the capture in
// the frame, and how the capture was taken), or null.
export function reportOfRead(result, {captureMs = null, frame = null, geometry = null, source = 'camera'} = {}) {
	const read = result.read || {};
	const raw = read.raw || {};
	const timings = read.timings || {};
	const fields = {};

	for (const [key] of REPORT_FIELDS) {
		if (raw[key]) {
			// The OCR calls the region took, where the read counts them (read.js
			// readNumber timings.reads, v86).
			fields[key] = {...(timings.reads && timings.reads[key] ? {calls: timings.reads[key]} : {}), confidence: wordConfidence(raw[key]), ms: timings[key] ?? null, text: String(raw[key].text || '').trim().slice(0, 300)};
		}
	}

	const number = read.number || null;
	const box = read.setCodeBox || {};

	return {
		artworkMs: result.timings && result.timings.artwork != null ? result.timings.artwork : null,
		attackText: read.attackText ? String(read.attackText).slice(0, 200) : '',
		captureMs,
		copyrightYear: read.copyrightYear || null,
		fields,
		frame,
		geometry: geometry || null,
		hp: read.hp && read.hp.value ? {after: Boolean(read.hp.after), value: read.hp.value} : null,
		label: read.label ? {code: read.label.code || null, confidence: read.label.confidence || 0} : null,
		language: read.language ? {code: read.language.code || null, confidence: read.language.confidence || 0, source: read.language.source || null} : null,
		name: read.name && read.name.text ? {confidence: read.name.confidence || 0, suffix: read.name.suffix || null, text: String(read.name.text).slice(0, 60)} : null,
		number: number
			? {
				confidence: number.confidence || 0,
				printed: `${number.numberPrinted}/${number.totalPrinted}`,
				// A number past the set's total: a secret rare (a special
				// illustration, a gold card), numbered after the set proper.
				secret: Number(number.number) > Number(number.total),
				side: number.side || null,
			}
			: null,
		ocr: result.ocr !== undefined ? Boolean(result.ocr) : true,
		ocrMs: result.timings ? result.timings.ocr : null,
		// How sharp the likelier number strip was (read.js stripSharpness).
		...(read.sharpness && read.sharpness.value !== null ? {sharpness: read.sharpness} : {}),
		// The number named one card, so the set code box was left unread
		// (read.js readNumber settled, v86).
		...(read.settled ? {settled: true} : {}),
		// A binder pocket's own cut that lost the picture, so the crop that
		// won was read instead (js/scan/pocket.js withPocketCard).
		...(result.ownCut === 'lost' ? {ownCut: 'lost'} : {}),
		// The picture match: the five best artwork groups with their
		// distances, the lead of the first over the second, the crop the
		// fingerprint chose, and how long it took.
		picture: result.picture
			? {
				fingerprintMs: result.timings ? result.timings.fingerprint ?? null : null,
				before: result.picture.before ?? null,
				gap: result.picture.gap,
				groups: result.picture.groups.slice(0, 5).map((group) => ({cards: group.cards.slice(0, 4).map((c) => c.id), score: group.score})),
				how: result.picture.how || null,
				matchMs: result.timings ? result.timings.match ?? null : null,
				turn: result.picture.turn || 0,
				variants: result.picture.variants || [],
			}
			: null,
		partial: read.partial && (read.partial.number || read.partial.total) ? `${read.partial.number || '?'}/${read.partial.total || '?'}` : null,
		// Where the picture was matched (identify.js identifyPictureAway):
		// 'worker' or 'main', and why not in the worker when it was meant to
		// be ('no worker', 'worker error', 'timeout').
		pictureIn: result.where || null,
		pictureWhy: result.fallback || null,
		rectify: {
			angle: result.angle ?? null,
			card: result.card ? `${result.card.width}x${result.card.height}` : null,
			found: Boolean(result.found),
			guessed: result.guessed || null,
			ms: result.timings ? result.timings.rectify : null,
			placed: Boolean(result.placed),
			placedEdges: Array.isArray(result.placedEdges) ? result.placedEdges : [],
			note: result.note || null,
			ratio: typeof result.ratio === 'number' ? result.ratio : null,
		},
		setCodeBox: box.text ? {langCode: box.langCode || null, setCode: box.setCode || null, text: String(box.text).trim().slice(0, 60)} : null,
		source,
		totalMs: result.timings ? result.timings.total : null,
		wizards: Boolean(read.wizards),
		workers: result.timings ? result.timings.workers ?? null : null,
	};
}

// What the lookup left for the report: found is js/scan/match.js
// findCandidates's answer, ms how long it took, language what was searched
// for. fullMs: for a picture match shown at once from what the phone had,
// how long the full records took behind it (null when not yet in, or not
// done that way).
export function reportOfMatch(found, {fullMs = null, indexMs = null, language = null, ms = null} = {}) {
	return {
		artwork: found.artwork || null,
		candidates: (found.candidates || []).slice(0, REPORT_CANDIDATES).map((c) => ({
			agree: c.agree || [],
			artwork: typeof c.artwork === 'number' ? Math.round(c.artwork * 100) / 100 : null,
			confidence: c.confidence ?? null,
			conflicts: c.conflicts || [],
			id: c.id,
			lang: c.lang || null,
			name: c.name,
			number: `${c.localId}${c.official ? `/${c.official}` : ''}`,
			reasons: c.reasons || [],
			score: typeof c.score === 'number' ? Math.round(c.score * 100) / 100 : c.score,
			setName: c.setName || c.setId || null,
		})),
		count: (found.candidates || []).length,
		fullMs,
		indexMs,
		language,
		ms,
		names: (found.names || []).slice(0, 3).map((n) => ({name: n.name, score: Math.round((n.score || 0) * 100) / 100})),
		partial: Boolean(found.partial),
		routes: found.routes || [],
		searched: (found.searched || []).slice(0, 12),
		setName: found.setName || null,
		// Picked by the set of the cards before it (picture.js stackPick).
		...(found.stack ? {stack: true} : {}),
	};
}

// The script the label row suggests, in words: a Latin label read names the
// language; none read means a Japanese, Korean, or Chinese print is
// suspected (the reader has only the English model, so it cannot tell those
// apart), or the row was blurred or covered.
export function scriptLine(report) {
	const language = report && report.language;
	const code = language && language.code;

	if (code && code !== 'non-latin') {
		return `Latin script. Language guess: ${code} (${Math.round((language.confidence || 0) * 100)} %, from ${language.source || 'the label row'}).`;
	}

	return 'No Latin weakness row was read: Japanese, Korean, or Chinese text is suspected (or the row was blurred or covered). This reader has no Japanese or Korean model, so it cannot tell which; pick the language by hand.';
}

const ms = (value) => (typeof value === 'number' ? `${value} ms` : 'not timed');
const pct = (value) => (typeof value === 'number' ? `${Math.round(value <= 1 ? value * 100 : value)} %` : '?');
const oneLine = (text) => String(text || '').replace(/\s*\n\s*/g, ' | ').trim();

// Where the card's language came from, in words, for the scan report. A
// default says whether the label row was read (Skrelp on Eric's phone,
// version 25, read pt at 36 % and the report said no text was read).
export function languageSource(item) {
	const check = item.labelCheck;
	const ocr = Boolean(item.report && item.report.ocr);

	if (item.languageBy === 'default') {
		const asian = ASIAN_LANGUAGES.includes(item.language);
		const pick = asian ? 'your last Asian pick in Scan' : 'your last pick in Scan';

		if (check && check.code && check.code !== 'non-latin') {
			return `${pick}; the label row read ${check.code} at ${Math.round((check.confidence || 0) * 100)} %, ${check.code === item.language ? 'which agrees' : 'too faint to change it'}`;
		}

		if (item.labelIgnored && (check || item.read)) {
			return `${pick}; no Latin label was read, but ${item.labelIgnored}`;
		}

		if (check || item.languageHint === 'non-latin') {
			return `${pick}; no Latin label was read, so a Japanese, Korean, or Chinese print is suspected`;
		}

		return `${pick} (${ocr ? 'the label row named no language' : 'no text was read'})`;
	}

	if (!item.language && item.languageHint === 'non-latin') {
		return 'no Latin label was read; pick it';
	}

	return {all: 'set for all', hand: 'picked by you', read: 'read from the card', stage: `read from its stage label${item.stageCheck && item.stageCheck.text ? ` ("${item.stageCheck.text.slice(0, 40)}")` : ''}`, text: `read from its attack text${item.textCheck && item.textCheck.votes ? ` (${item.textCheck.votes.pt} Portuguese, ${item.textCheck.votes.en} English words)` : ''}`}[item.languageBy] || 'not set';
}

// The report as text. device: {userAgent, cores, memory, screen, camera,
// online, version}; at: when it was made (ISO time).
export function reportText(item, {at = nowIso(), device = {}} = {}) {
	const report = (item && item.report) || {};
	const lines = [`Card Tracker scan report, ${at}`];

	lines.push('', 'Device');
	lines.push(`- Browser: ${device.userAgent || 'unknown'}`);
	lines.push(`- CPU cores: ${device.cores || 'unknown'}; memory: ${device.memory ? `${device.memory} GB` : 'not reported'}; screen: ${device.screen || 'unknown'}`);

	if (device.camera) {
		lines.push(`- Camera: ${device.camera}`);
	}

	lines.push(`- Online: ${device.online === false ? 'no' : 'yes'}${device.version ? `; app ${device.version}` : ''}; OCR workers: ${report.workers ?? '?'}`);

	lines.push('', 'Steps');
	lines.push(`- Source: ${report.source === 'photo' ? 'a photo picked from the gallery' : report.source === 'page' ? `a binder page photo${item.page ? `, pocket ${item.page}` : ''}` : 'the camera'}${report.frame ? `, ${report.frame}` : ''}`);
	lines.push(`- Capture: ${ms(report.captureMs)}${report.geometry && report.geometry.how ? ` (${report.geometry.how === 'auto' ? 'taken automatically' : 'shutter'})` : ''}`);

	if (report.geometry) {
		const g = report.geometry;

		lines.push(`- Guide: ${g.screen} on a ${g.stage} screen area; in the ${g.frame} frame, guide ${g.guide}, captured ${g.capture}`);

		const pct = (share) => `${Math.round(share * 100)} %`;
		const card = g.card ? `card found in the frame at ${pct(g.card.x)}, ${pct(g.card.y)}, ${pct(g.card.w)} wide and ${pct(g.card.h)} tall, ${g.card.ratio} wide for its height, turned ${g.card.angle} degrees${g.card.upright === false ? ', lying on its side' : ''}` : 'no card found in the frame (the guide was used)';
		const parts = [card, `zoom ${g.zoom ?? 'not reported'}`, g.holder ? 'holder mode' : 'held by hand'];

		if (typeof g.settleMs === 'number') {
			parts.push(`still for ${g.settleMs} ms`);
		}

		if (typeof g.shutterWaitMs === 'number') {
			parts.push(`the shutter waited ${g.shutterWaitMs} ms ${g.shutterFound ? 'and found a whole card' : 'and found no whole card'}`);
		}

		if ('holder' in g) {
			lines.push(`- Framing: ${parts.join('; ')}`);
		}
	}

	if (report.rectify) {
		lines.push(`- Edges and straightening: ${ms(report.rectify.ms)}; ${report.rectify.found ? 'card edges found' : 'card edges NOT found'}${typeof report.rectify.angle === 'number' ? `, turned ${report.rectify.angle} degrees` : ''}${report.rectify.card ? `, card ${report.rectify.card} px` : ''}. ${report.rectify.note || ''}`.trim());
	}

	if (report.rectify && report.rectify.found) {
		const guessed = report.rectify.guessed;

		// A report kept from before placedEdges (version 59 and earlier)
		// has only placed and guessed: it keeps the wording it had.
		if (!Array.isArray(report.rectify.placedEdges)) {
			const placed = report.rectify.placed ? '; an edge PLACED past the capture\'s edge, the card running out of it' : '';

			lines.push(`- Edges: ${guessed === 'top' ? 'left, right, and bottom found; top GUESSED (worked out from the width)' : guessed === 'bottom' && report.rectify.placed ? 'left, right, and top found; bottom PLACED past the capture\'s edge (worked out from the top and the width)' : guessed === 'bottom' ? 'all four found, but the box was too tall; snapped up from the bottom, which may be the wrong edge' : 'all four found'}${guessed === 'bottom' ? '' : placed}`);
		}
		else {
			// The edges placed past the capture's edge (rectify.js
			// placedEdges): the bottom from the top and the width, a side
			// at or past the capture's edge.
			const placedEdges = report.rectify.placedEdges;
			const bottomPlaced = placedEdges.includes('bottom');
			const sides = placedEdges.filter((edge) => edge === 'left' || edge === 'right');
			const sidesText = sides.length ? `; the ${sides.join(' and ')} side${sides.length > 1 ? 's' : ''} PLACED at or past the capture's edge, the card running out of it` : '';

			lines.push(`- Edges: ${bottomPlaced ? 'left, right, and top found; bottom PLACED past the capture\'s edge (worked out from the top and the width)' : guessed === 'top' ? 'left, right, and bottom found; top GUESSED (worked out from the width)' : guessed === 'bottom' ? 'all four found, but the box was too tall; snapped up from the bottom, which may be the wrong edge' : 'all four found'}${sidesText}`);
		}
	}

	if (report.rectify && typeof report.rectify.ratio === 'number') {
		lines.push(`- Crop shape: the edges made a box ${report.rectify.ratio} wide for its height (a card is 0.716); the crop was snapped to a card's shape${report.picture && report.picture.how ? `, ${report.picture.how}` : ''}`);
	}

	if (report.picture) {
		const where = report.pictureIn === 'worker' ? '; in the picture worker' : report.pictureIn === 'main' ? `; on the main thread${report.pictureWhy ? ` (${report.pictureWhy === 'timeout' ? 'the picture worker stopped answering' : report.pictureWhy === 'worker error' ? 'the picture worker failed' : 'no picture worker'})` : ''}` : '';

		lines.push(`- Picture match: fingerprint ${ms(report.picture.fingerprintMs)}, match ${ms(report.picture.matchMs)}; lead over the second ${report.picture.gap ?? 'none (one group)'}${where}`);

		if ((report.picture.variants || []).length) {
			lines.push(`- Crops tried for a weak match: ${report.picture.variants.join(', ')}; ${report.picture.before !== null ? `${report.picture.how} won (the crop as found was ${report.picture.before} away)` : 'none beat the crop as found'}`);
		}
		else if (report.picture.how) {
			lines.push(`- Crop used: ${report.picture.how}, which matched closer than the box the edges made`);
		}

		for (const [index, group] of report.picture.groups.entries()) {
			lines.push(`  ${index + 1}. ${group.cards.join(', ')}: distance ${group.score}`);
		}
	}
	else if (report.ocr !== false) {
		lines.push('- Picture match: not done (the picture index was not on this phone); read in full');
	}

	lines.push(report.ocr === false ? '- OCR: not run (the picture was enough)' : `- OCR, all reads: ${ms(report.ocrMs)} (reads run side by side, so their times overlap)`);

	for (const [key, title] of REPORT_FIELDS) {
		const field = report.fields && report.fields[key];

		if (field) {
			lines.push(`  - ${title}: ${ms(field.ms)}, confidence ${field.confidence ?? '?'}: "${oneLine(field.text) || '(nothing)'}"`);
		}
	}

	lines.push(`- Artwork fingerprint: ${ms(report.artworkMs)}`);

	const match = report.match;

	if (match) {
		const index = typeof match.indexMs === 'number' ? ` (card index ready after ${ms(match.indexMs)})` : '';

		lines.push(`- Catalog lookup: ${match.fullMs !== undefined && match.fullMs !== null ? `shown after ${ms(match.ms)} from what the phone had${index}; full records ${ms(match.fullMs)}, behind it` : `${ms(match.ms)}${index}`}; routes ${match.routes.length ? match.routes.join(', ') : 'none'}; searched for ${match.language || 'an unknown language'}${match.partial ? '; some sets were out of reach' : ''}`);
		lines.push(`- Artwork tiebreak: ${match.candidates.some((c) => c.artwork !== null) ? 'compared the level cards' : 'not needed or not possible'}`);
	}
	else {
		lines.push('- Catalog lookup: not done yet');
	}

	lines.push(`- Total from capture to read: ${ms(report.totalMs)}`);

	lines.push('', 'What was read');
	lines.push(`- Name: ${report.name ? `"${report.name.text}" (${pct(report.name.confidence)})${report.name.suffix ? `, suffix ${report.name.suffix}` : ''}` : 'unreadable'}`);
	lines.push(`- HP: ${report.hp ? `${report.hp.value}${report.hp.after ? ' (printed after the number, an old card)' : ''}` : 'unreadable'}`);

	if (report.number) {
		lines.push(`- Number: ${report.number.printed} (${pct(report.number.confidence)}, ${report.number.side || '?'} side)${report.number.secret ? '; past the set total: a secret rare' : ''}`);
	}
	else {
		lines.push(`- Number: unreadable${report.partial ? `; partly read as ${report.partial}` : ''}`);
	}

	if (report.setCodeBox) {
		lines.push(`- Set code box: "${report.setCodeBox.text}"${report.setCodeBox.setCode ? `, set ${report.setCodeBox.setCode}` : ''}${report.setCodeBox.langCode ? `, language ${report.setCodeBox.langCode}` : ''}`);
	}

	lines.push(`- Copyright year: ${report.copyrightYear || 'unread'}${report.wizards ? '; Wizards of the Coast' : ''}`);

	if (report.attackText) {
		lines.push(`- Attack names: "${oneLine(report.attackText)}"`);
	}

	lines.push(`- Language: ${report.language ? `${report.language.code || 'none'} (${pct(report.language.confidence)}, ${report.language.source || '?'})` : 'unknown'}`);
	lines.push(`- Script: ${scriptLine(report)}`);

	if (match) {
		if (match.setName) {
			lines.push(`- The name strip read a set's name ("${match.setName}"), so it was not used as a name.`);
		}

		lines.push(`- Species the name matched: ${match.names.length ? match.names.map((n) => `${n.name} (${n.score})`).join(', ') : 'none'}`);

		lines.push('', `Candidates (${match.count} found, first ${Math.min(match.count, REPORT_CANDIDATES)} shown)`);

		if (!match.candidates.length) {
			lines.push('- none');
		}

		for (const [index, c] of match.candidates.entries()) {
			lines.push(`${index + 1}. ${c.name}, ${c.number}, ${c.setName} (${c.id}, ${c.lang || '?'}): score ${c.score}${c.confidence !== null ? `, confidence ${pct(c.confidence)}` : ''}${c.artwork !== null ? `, artwork ${c.artwork}` : ''}`);
			lines.push(`   why: ${c.reasons.join('; ') || 'nothing'}${c.agree.length ? `; agrees: ${c.agree.join(', ')}` : ''}${c.conflicts.length ? `; against: ${c.conflicts.join(', ')}` : ''}`);
		}
	}

	lines.push('', 'Result');

	if (item && item.card) {
		lines.push(`- Shown: ${item.card.name}, ${item.card.localId}${item.card.official ? `/${item.card.official}` : ''}, ${item.card.setName || item.card.setId} (${item.card.id})`);
	}
	else {
		lines.push('- Shown: no card');
	}

	lines.push(`- ${item && item.sure ? 'Sure match' : `Not sure${item && item.why ? `: ${item.why}` : ''}`}`);

	if (item) {
		const by = languageSource(item);

		lines.push(`- Language: ${item.language || 'none'} (${by})${item.card && item.card.print ? `; showing the ${item.card.print} print` : ''}`);

		if (item.labelCheck) {
			lines.push(`- Label row read in the background: ${item.labelCheck.code ? `${item.labelCheck.code} (${pct(item.labelCheck.confidence)})` : 'no language'}${item.labelCheck.ms !== null ? `, ${ms(item.labelCheck.ms)}` : ''}${item.labelCheck.waitedMs ? ` after waiting ${ms(item.labelCheck.waitedMs)} for card reads` : ''}${item.labelCheck.text ? `: "${oneLine(item.labelCheck.text)}"` : ''}`);
		}
	}

	return lines.join('\n');
}
