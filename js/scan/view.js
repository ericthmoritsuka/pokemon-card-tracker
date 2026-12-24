// The scanner (/scan): a full-screen rear camera with a card guide, auto
// capture when the frame holds still, a shutter as the fallback, the tray of
// this session's cards, and the confirm, Done, and Set for all sheets
// (plans/design-review.md, "Scan: Viewfinder and Tray", "Scan: Confirm
// Sheet", "Scan: Done Sheet").
//
// Always dark, whatever the theme; every control sits in the bottom part of
// the screen, for one hand. Every capture lands in the tray at once and is
// read behind it; the tray is a draft in IndexedDB (js/scan/draft.js), so
// closing the app keeps it. Done saves one entry per physical card through
// js/collection.js and offers Undo session; Discard saves nothing.
//
// Scanning flows card after card with no tap between them (Eric,
// 2026-10-09): no sheet opens by itself after a camera scan, a buzz says
// whether each card was recognised or needs a look, and a count over the
// camera says how many are in the tray. With Record every scan on (Phone
// check), each scan is kept in the scan log (js/scan/log.js).

import {createBinder, deleteBinder, handBinders, heldCopies, listBinders, placements, placeOnPage, updateBinder, waitingPlaceholderList} from '../binders.js';
import {afterAdding, undoAdding} from '../placeholder-fill.js';
import {additionsLink} from '../binder-hand.js';
import {setPendingMove} from '../moves.js';
import {addCards, deleteCard, listCards, loadDocument, onChange} from '../collection.js';
import {cardIndex, saveToCardIndex, viewingLanguage} from '../catalog.js';
import {BASE, go, h} from '../dom.js';
import {flagLanguageName} from '../flags.js';
import {plural} from '../format.js';
import {euroRates, exchangeRates, formatBrl, savedEuroRates, savedRates} from '../prices.js';
import {closeOnBackdrop, openSheet} from '../sheet.js';
import {familyWishlists, refreshFamilyWishlists, spareEntries} from '../wishlist.js';
import {boxAround, CameraUnavailable, clampZoom, exposureText, framePoint, grabBitmap, grabFrame, layoutGuide, lensName, probeLens, startCamera, storedLensInfo, thumbnailFrame, viewFrame, zoomSteps} from './camera.js';
import {asianPrint} from './asian-print.js';
import * as draft from './draft.js';
import {asksRepeat, boxOf, captureFocus, contentAt, contentCheck, createDropDetector, disturbedBy, dropCapture, fromView, HAND_BLUR, landedOn, NEW_PRINT, planCapture, planQuads, printDistance, printOf, regionStir, retryUntil, retryVerdict, revealedIn, SAME_PRINT, sameCardThere, sameSpot, SHARP_WAIT_MS, sharpEnough, spotVerdict, takenCard, thumbAt, toView} from './drop.js';
import {DEFAULT_FINISH, DEFAULT_FINISHES, isDefaultFinish, pickOf} from './finish.js';
import {canReadAway, EngineUnavailable, engineStarted, identify, identifyPictureAway, identifyText, readLanguageLabel, readPlan, readStageLabel, readTextLabel, releaseEngineSoon, warmEngine, warmPicture} from './identify.js';
import {refreshPhotoPrints} from './photo-prints-app.js';
import {blobImage, imageBlob, saveCaptureImages} from './image.js';
import * as scanLog from './log.js';
import {asianNameScore, latinNameScore} from './local-names.js';
import {cardCategory, cardRecord, cardVariants, DEFAULT_API, findCandidates, WaitingForSignal, warmNameRoute} from './match.js';
import {pageSummary, pageTrouble, pocketProgress, readPagePhoto} from './page.js';
import {knownFrom, localPrint, noCard, pictureKey, pictureMatch, pictureVerdict, repeatOfLast, repeatOfPrevious} from './picture.js';
import {matchPage, pagePockets, PER_PAGE, placePlan, placeSummary} from './page-place.js';
import {withPocketCard} from './pocket.js';
import * as S from './session.js';
import {controlButton, drawFor, forRow, icon, iconChip, logAria, logButtonText, MODE_NAMES} from './modes.js';
import {confirmSheet, doneSheet, lensSheet, pageChoiceSheet, pageSheet, reportSheet, setAllSheet, settingsSheet, trayMenuSheet} from './sheets.js';
import {coarse, COLOURLESS, createAutoCapture, createHolderCapture, createStance, difference, FIND_SIDE, FIND_SIDE_CAPTURE, findCard, presence, STILL, THUMB_H, THUMB_W} from './steady.js';
import {trayTile} from './tile.js';
import * as T from './trade.js';
import {copyPicker, langName, leaveTradeSheet, picksSheet, tradeBlock, tradeColumns} from './trade-sheets.js';
import {playChime, playShutter, saveShutterSound, shutterSoundOn, unlockChime} from './chime.js';
import {saveWorthSetting, scanWorth, WORTH_DEFAULTS, worthSettings} from './worth.js';

const FRAME_MS = 125;

// A developer switch (localStorage card-tracker:scan-text-first = on): read
// every card in full and look it up by text, as before the picture-first
// switch, to compare the two on a phone. The browser tests of the text
// route use it.
const TEXT_FIRST_KEY = 'card-tracker:scan-text-first';

function textFirst() {
	try {
		return localStorage.getItem(TEXT_FIRST_KEY) === 'on';
	}
	catch {
		return false;
	}
}

// The language last picked in this scan session (by a tap on a card's
// sheet, Set for all, or a page's row), which a card the picture settled
// starts in (session.js defaultLanguage, pickedLanguage, pickedAsian): the
// last Western pick (Portuguese before any) and the last Asian one (Korean
// before any), for a card whose label row read no Latin text. A Western
// pick never starts such a card (Eric's phone, version 25: a Chinese Eevee
// started in Portuguese). The picks live on the session, so a new session
// starts in Portuguese again (Eric, 2026-12-04); they used to be kept on
// the phone under these keys, which are cleared once.
const OLD_LANGUAGE_KEYS = ['card-tracker:scan-language', 'card-tracker:scan-language-asian', 'card-tracker:scan-language-last'];

try {
	for (const key of OLD_LANGUAGE_KEYS) {
		localStorage.removeItem(key);
	}
}
catch {
	// Storage off: nothing was kept.
}

// What the name strip's Japanese and Korean reading goes by (read.js
// readName, js/scan/cjk.js wantsCjk): the card's own language when it is
// already Japanese or Korean (picked, or Set for all), the last Asian pick
// to try first, and whether the last pick of all was Japanese or Korean.
// session is the tray the card is in.
function cjkOptionsIn(session, item) {
	const own = item && item.language && item.languageBy !== 'default' ? item.language : null;

	return {
		guess: S.pickedAsian(session),
		language: ['ja', 'ko'].includes(own) ? own : null,
		lean: ['ja', 'ko'].includes(S.lastPick(session)),
	};
}

// The card last added from the camera ({key: picture.js pictureKey, item:
// its tray id}), kept across visits and reloads, so opening Scan again with
// it still in view does not add it again (picture.js repeatOfLast). A card
// removed from the tray or discarded is forgotten: taking it again is meant.
const LAST_CARD_KEY = 'card-tracker:scan-last-card';

function lastCard() {
	try {
		const last = JSON.parse(localStorage.getItem(LAST_CARD_KEY) || 'null');

		return last && typeof last.key === 'string' ? last : null;
	}
	catch {
		return null;
	}
}

function rememberCard(key, item) {
	try {
		localStorage.setItem(LAST_CARD_KEY, JSON.stringify({item, key}));
	}
	catch {
		// Not kept; a return with the card in view may add it again.
	}
}

function forgetCard(items) {
	const last = lastCard();

	if (last && items.includes(last.item)) {
		try {
			localStorage.removeItem(LAST_CARD_KEY);
		}
		catch {
			// Kept; the next return with it in view skips it.
		}
	}
}

// How long the first answer to a picture match waits for each set's record
// before showing the card from what the phone has (the card index, the
// fingerprint index's own ids and pictures). The records keep loading
// behind it, and the card is named again when they come.
const QUICK_MS = 120;

// Resolves with `promise`, or with `fallback` after ms.
const within = (promise, ms, fallback) => Promise.race([promise, new Promise((resolve) => setTimeout(() => resolve(fallback), ms))]);

// The text route's catalog calls, answered only from what the phone has
// within a moment (js/catalog.js keeps set lists and records once read):
// no full records for HP and attacks, and no artwork tiebreak. A set list
// out of reach counts as out of reach, so the route answers at once.
const quickApi = {
	...DEFAULT_API,
	allSets: (lang) => within(DEFAULT_API.allSets(lang), QUICK_MS * 2, null).then((list) => {
		if (!list) {
			throw new WaitingForSignal();
		}

		return list;
	}),
	artworkSims: null,
	cardDetail: async () => null,
	setDetail: (lang, setId) => within(Promise.resolve().then(() => DEFAULT_API.setDetail(lang, setId)), QUICK_MS, null),
	species: null,
	speciesPrints: async () => [],
};

const PHOTO_HEIGHT = 420;

// How many scans keep their capture in memory for the scan report's "Save
// capture image": a phone frame is a few megabytes, and nothing is stored.
const TRACES_KEPT = 3;

// A photo from the gallery is read at most this many pixels on its longer
// side: a phone camera's 4000 x 3000 photo would hold 48 MB of pixels, and
// the camera's own captures are smaller than this.
const PHOTO_MAX_SIDE = 2400;

// Holder mode (Eric, 2026-10-09, steady.js createHolderCapture): the phone
// held still in a stand over cards dropped under it. Since version 40
// (Eric, 2026-10-16) a choice of three, remembered on the phone: Auto (the
// first), holder mode coming on and off by itself (steady.js
// createStance); Holder ('on', what the switch kept before); or Hand-held
// ('off').
const HOLDER_KEY = 'card-tracker:scan-holder';
const HOLDER_CHOICES = ['auto', 'holder', 'hand'];

function holderChoice() {
	try {
		const value = localStorage.getItem(HOLDER_KEY);

		return value === 'on' ? 'holder' : value === 'off' ? 'hand' : 'auto';
	}
	catch {
		return 'auto';
	}
}

function rememberHolder(choice) {
	try {
		localStorage.setItem(HOLDER_KEY, choice === 'holder' ? 'on' : choice === 'hand' ? 'off' : 'auto');
	}
	catch {
		// Not kept; the next visit starts on Auto.
	}
}

// The zoom last chosen in holder mode (Eric, 2026-11-30), remembered on the
// phone: the phone is fixed over the box, so the zoom that frames a card
// there is the same every time, and the camera starts at its own default
// (1x) each time the scanner opens. Hand-held mode starts at the camera's
// default, as before.
const HOLDER_ZOOM_KEY = 'card-tracker:scan-holder-zoom';

function storedHolderZoom() {
	try {
		const value = Number.parseFloat(localStorage.getItem(HOLDER_ZOOM_KEY));

		return Number.isFinite(value) && value > 0 ? value : null;
	}
	catch {
		return null;
	}
}

function rememberHolderZoom(value) {
	try {
		localStorage.setItem(HOLDER_ZOOM_KEY, String(value));
	}
	catch {
		// Not kept; holder mode starts at the camera's default zoom.
	}
}

// The rear lens chosen in Scanner settings (Eric, 2026-12-03: the A57's
// picture would not come sharp, where his M53's had), a deviceId kept on
// the phone, so each phone keeps its own; none means the main rear lens
// (camera.js pickLens).
const LENS_KEY = 'card-tracker:scan-lens';

function storedLens() {
	try {
		return localStorage.getItem(LENS_KEY) || null;
	}
	catch {
		return null;
	}
}

function rememberLens(deviceId) {
	try {
		if (deviceId) {
			localStorage.setItem(LENS_KEY, deviceId);
		}
		else {
			localStorage.removeItem(LENS_KEY);
		}
	}
	catch {
		// Not kept; the scanner opens the main lens next time.
	}
}

// The brightness chosen for each lens (Eric, 2026-12-03), {deviceId: EV},
// kept on the phone like the lens: 0 for a lens never changed.
const BRIGHTNESS_KEY = 'card-tracker:scan-brightness';

function storedBrightness(deviceId) {
	try {
		const kept = JSON.parse(localStorage.getItem(BRIGHTNESS_KEY) || '{}');
		const value = kept && deviceId ? Number(kept[deviceId]) : 0;

		return Number.isFinite(value) ? value : 0;
	}
	catch {
		return 0;
	}
}

function rememberBrightness(deviceId, value) {
	if (!deviceId) {
		return;
	}

	try {
		const kept = JSON.parse(localStorage.getItem(BRIGHTNESS_KEY) || '{}') || {};

		if (value) {
			kept[deviceId] = value;
		}
		else {
			delete kept[deviceId];
		}

		localStorage.setItem(BRIGHTNESS_KEY, JSON.stringify(kept));
	}
	catch {
		// Not kept; the lens opens at 0 next time.
	}
}

// The chip's words for the mode in use and the choice.
const holderLabel = (on, choice) => `${on ? 'Holder' : 'Hand-held'}${choice === 'auto' ? ' (auto)' : ''}`;
const CHOICE_WORDS = {auto: 'Auto', hand: 'Hand-held', holder: 'Holder'};

// The default finish (Eric, 2026-10-15, finish.js DEFAULT_FINISHES): the
// finish each scanned card starts on when it lists it. Remembered on the
// phone; Normal at first, which is what the scanner did before.
const FINISH_KEY = 'card-tracker:scan-finish';

function storedFinish() {
	try {
		const value = localStorage.getItem(FINISH_KEY);

		return isDefaultFinish(value) ? value : DEFAULT_FINISH;
	}
	catch {
		return DEFAULT_FINISH;
	}
}

function rememberFinish(value) {
	try {
		localStorage.setItem(FINISH_KEY, value);
	}
	catch {
		// Not kept; the next visit starts on Normal.
	}
}

const finishLabel = (value) => (DEFAULT_FINISHES.find((finish) => finish.value === value) || DEFAULT_FINISHES[0]).label;

// Holder mode's lighting tip (Eric's videos, 2026-10-09: the phone's torch
// and a lamp beside the box both gave sure answers; a lamp high behind the
// box gave the most cards to check, and glare on holo foil is worst under
// one light from above), shown once holder mode is on until dismissed.
const HOLDER_TIP = 'Light tip: the torch or a lamp beside the box works best. Cover the phone\'s indicator light.';
const TIP_KEY = 'card-tracker:scan-holder-tip';

function tipDismissed() {
	try {
		return localStorage.getItem(TIP_KEY) === 'off';
	}
	catch {
		return false;
	}
}

function rememberTipDismissed() {
	try {
		localStorage.setItem(TIP_KEY, 'off');
	}
	catch {
		// Shown again next visit.
	}
}

// A card found anywhere in the frame is taken on its own only when its
// long side is at least this share of the guide's height; a smaller one
// says "Move closer" (Q-19) and is taken only by the shutter.
const MIN_CARD_SHARE = 0.5;

// Two boxes round a found card (frame pixels) closer than this share of
// their size on every side are the same place: the box is kept, so a card
// held still is compared with itself frame after frame (steady.js), not
// with a box a pixel off.
const SAME_BOX = 0.06;

const sameBox = (a, b, share = SAME_BOX) => Boolean(a && b) && ['x', 'y', 'w', 'h'].every((key) => Math.abs(a[key] - b[key]) <= share * Math.max(a.w, a.h, b.w, b.h));

// How much two boxes overlap: their shared area over their joint area.
function overlap(a, b) {
	if (!a || !b) {
		return 0;
	}

	const w = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x));
	const h = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));

	return (w * h) / (a.w * a.h + b.w * b.h - w * h);
}

// Two outlines of one card still in place (its edge and its inner border,
// found in turn from frame to frame) keep the box: the box only moves
// when the card does.
const STEADY_OVERLAP = 0.85;
const samePlace = (a, b) => sameBox(a, b) || overlap(a, b) >= STEADY_OVERLAP;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// The shutter pressed with no whole card in the frame keeps looking for
// this long, every SHUTTER_STEP_MS, for a frame where a whole card is
// found and still, then takes the picture anyway (Eric's log, version 32:
// the shutter was pressed exactly when auto capture could not find the
// card's edges, and took the bad crop).
const SHUTTER_WAIT_MS = 1000;
const SHUTTER_STEP_MS = 60;

// The buzzes (navigator.vibrate, in milliseconds). The capture's tick says
// the picture was taken, so the next card can go in; once the card is read,
// one short buzz says it was recognised, and a double one that it needs a
// look. The read takes a few tenths of a second at least, so the tick and
// the answer never run together.
const BUZZ_CAPTURE = 30;
const BUZZ_SURE = 40;
const BUZZ_LOOK = [60, 80, 60];
// A valuable card (js/scan/worth.js): three short buzzes, unlike the others.
const BUZZ_VALUABLE = [40, 60, 40, 60, 40];
// How long the notice that a card is already owned stays over the camera.
const OWNED_NOTE_MS = 3500;

function buzz(pattern) {
	if (navigator.vibrate) {
		try {
			navigator.vibrate(pattern);
		}
		catch {
			// No haptics here.
		}
	}
}

const online = () => navigator.onLine !== false;

// What the tests and the phone check can read back: the last few reads'
// timings, in milliseconds.
// grabs: how each full capture was read (away: a bitmap read in the
// picture worker; here: its pixels read on the main thread).
export const scanStats = {captures: 0, grabs: {away: 0, here: 0}, prized: [], reads: [], retries: 0, shutterSounds: 0};

// A developer switch (localStorage card-tracker:scan-grab-here = on): read
// each full capture's pixels on the main thread, as before version 39, to
// measure what reading them in the worker saves.
const GRAB_HERE_KEY = 'card-tracker:scan-grab-here';

function grabHere() {
	try {
		return localStorage.getItem(GRAB_HERE_KEY) === 'on';
	}
	catch {
		return false;
	}
}

export function scanView(root) {
	let session = null;
	// Add, Buy, or Trade or sale (js/scan/trade.js), remembered on the
	// phone, and the other tray, kept as it was while this one shows. Add
	// and Buy share the Add tray; Trade or sale has its own.
	let mode = T.storedMode();
	let parked = null;
	// For Trade or sale: the person's live copies, where each is in the
	// binders, which are spares, and which copy each card going out takes.
	let ownCards = [];
	// Whether ownCards was read: 'loading', 'loaded', or 'failed'. Until it
	// is 'loaded', no card going out is matched, so an unread list never
	// reads as "not in your cards".
	let ownState = 'loading';
	// Gallery photos being opened, which join the tray once they are.
	let photosOpening = 0;
	// A binder page being read (readPage): one at a time, and the camera's
	// frame loop rests meanwhile, so the page in front of it is not taken
	// as a card as well.
	let pageBusy = false;
	// What the read is doing, for the page sheet (sheets.js pageSheet):
	// {step, done, of}, of null while the page is found; null when no page
	// is being read.
	let pageReading = null;
	// The language steps still to run on a binder page's pockets, which run
	// behind its read (checkLabelLater: the attack text and stage label, then
	// narrowLater): pocket id -> {run, timer}. Already mine waits for them,
	// since it takes the pockets out of the tray, where those steps would
	// find nothing to act on (a review, 2026-11-20). Each counts for at most
	// LABEL_SETTLE_MS, so a reader that never answers cannot hold it back.
	const settling = new Map();
	const LABEL_SETTLE_MS = 60000;
	let where = new Map();
	let spareIds = new Set();
	// The copies in use in a binder (js/binders.js heldCopies), never spares.
	let heldIds = new Set();
	let outResults = new Map();
	let owned = new Map();
	let family = [];
	// The placeholders in the person's own binders (js/binders.js
	// placeholderList), read from the phone, so they work offline.
	let placeholders = [];
	let camera = null;
	// Check all lenses is opening each lens in turn (checkLenses).
	let checkingLenses = false;
	// When the camera last opened (performance.now()), for Q-20's window,
	// and the cards captured since then: Q-20 is for a card added before
	// the camera opened; one added since is the repeat bar's (askRepeat).
	let cameraOpenedAt = -Infinity;
	const sinceOpen = new Set();
	// The camera start in progress (an AbortController), so there is never
	// a second one, and leaving or hiding the page can cancel it.
	let cameraStart = null;
	let sheet = null;
	// The sheet layer's js/sheet.js handle while a sheet shows: Escape, the
	// system Back, and Tab staying inside. Swapping one sheet for another
	// keeps it.
	let sheetHandle = null;
	let loop = null;
	let discarded = null;
	// True while Undo session asks before removing the saved copies.
	let undoAsking = false;
	// The card last taken out with its tile's x, until Undo, another
	// removal, Done, or Discard: {item, index}. Its photos stay until then.
	// Scanning on keeps it, so a run of captures does not lose the Undo.
	let removed = null;
	// The card index once read (js/catalog.js cardIndex), kept for the
	// quick picture answer.
	let knownIndex = null;
	let alive = true;
	// Whether the text reader has been started ahead of need this visit
	// (warmTextSoon).
	let textWarmTimer = 0;
	// The stack each card was read with (session.js stackSet), decided once.
	const stackOf = new Map();
	// The number reads behind recent-set picks (identify.js readPlan verify),
	// by card: {done}, a promise settled once the read is in and weighed
	// (verifyAfter). Save, Log it, and Log purchase wait for them, at most
	// VERIFY_WAIT_MS (settleVerifies).
	const verifying = new Map();
	let wakeLock = null;
	let engineState = 'idle';
	const photoUrls = new Map();
	// How far each card being read has got (0 to 1), for its tile, and each
	// read card's artwork vector, for the tiebreak. Neither is stored: a card
	// read again after the app closes gets both again.
	const progress = new Map();
	const artworks = new Map();
	// Cards being read or looked up right now, so resume() never starts a
	// second read of the same card.
	const working = new Set();
	// Photos picked from the gallery, whose sheet opens once looked up.
	const openWhenMatched = new Set();
	// Straightened cards waiting for their label row to be read (no text was
	// read for them), dropped once read.
	const cardImages = new Map();
	// Camera captures not yet answered, which buzz once when their first
	// answer comes. Memory only: a card read again after the app reopens
	// does not buzz.
	const toBuzz = new Set();
	// The last few scans' captures and what was found on them (identify's
	// trace), for "Save capture image". Memory only.
	const traces = new Map();
	const detector = createAutoCapture();
	// Holder mode's detector; it also measures how long the picture has been
	// still, for the scan log, in either mode.
	const holderDetector = createHolderCapture();
	// Holder mode's drop detector (drop.js).
	const dropDetector = createDropDetector();
	let choice = holderChoice();
	let holder = choice === 'holder';
	// Automatic holder mode's detector, and the picture's stillness and the
	// work in progress it goes by (stanceTick).
	const stance = createStance();
	let pictureStillMs = 0;
	let capturing = 0;
	let picturing = 0;
	let defaultFinish = storedFinish();
	// The valuable card highlight, the rising price mark, and the chime
	// (js/scan/worth.js), and the last threshold of each before it was
	// switched off, which switching it on again brings back.
	let worth = worthSettings();
	// The shutter sound (Eric, 2026-10-15): a click as each capture is taken.
	let shutterSound = shutterSoundOn();
	const lastWorth = {min: worth.min ?? WORTH_DEFAULTS.min, rise: worth.rise ?? WORTH_DEFAULTS.rise};
	// The rates the values are converted with (js/prices.js), saved on the
	// phone, asked of frankfurter.dev at most once a day.
	let rates = savedRates();
	let eurRates = savedEuroRates();
	// Each tray card's TCGdex record, for its price, in memory only.
	const records = new Map();
	// The cards whose valuable highlight has been told (buzz, flash,
	// chime): once each.
	const prized = new Set();
	// The box round the card found in the frame, kept while the card stays
	// in place (SAME_BOX), and where the last frame's thumbnail came from.
	let stableBox = null;
	let thumbFrom = null;
	// Whether the picture settled on a card running off the frame.
	let pileHigh = false;
	// The shutter is waiting for a whole card (SHUTTER_WAIT_MS).
	let shutterBusy = false;
	// The camera captures' pictures as soon as they are matched, before their
	// photos are saved, so the next capture can tell whether it repeats one
	// (askRepeat), and the reads in progress.
	const pictures = new Map();
	const readings = new Map();
	// And their prints (identify.js print), for a picture that names no card
	// clearly.
	const prints = new Map();
	// How long each capture waited in the picture queue and the text queue
	// before its turn (ms), for the scan report.
	const queueWaits = new Map();
	// A Review run through the cards that need a look (openReview), or null.
	let review = null;
	const viewCanvas = document.createElement('canvas');
	const fineCanvas = document.createElement('canvas');
	// Where the guide is (camera.js layoutGuide): on the screen, and the
	// guide and capture area in the camera's frame. Laid out again when the
	// screen or the camera's frame changes size.
	let geometry = null;
	const thumbCanvas = document.createElement('canvas');

	const video = h('video', {'aria-hidden': 'true', autoplay: true, class: 'scan-video', id: 'scan-video', muted: true, playsinline: true});
	const guide = h('div', {'aria-hidden': 'true', class: 'scan-guide', hidden: true, id: 'scan-guide'}, h('span', {class: 'scan-hint', id: 'scan-hint'}, 'Card inside the frame. Hold still.'));
	const status = h('p', {'aria-live': 'polite', class: 'scan-top-status', id: 'scan-top-status', hidden: true});
	// The running count over the camera ("Add · 12 cards · 2 to check"), so a
	// long run needs no look at the tray.
	const runCount = h('p', {'aria-live': 'polite', class: 'scan-run-count', hidden: true, id: 'scan-run-count'});
	// The repeat bar (askRepeat), at the foot of the camera, clear of the
	// shutter. The region is always there, so what appears in it is read
	// out.
	const repeatBar = h('div', {'aria-live': 'polite', class: 'scan-repeat', id: 'scan-repeat', role: 'group', 'aria-label': 'Same card again'});
	const cameraOff = h('div', {class: 'scan-camera-off', hidden: true, id: 'scan-camera-off'});
	// A binder page being read (Eric, 2026-11-19: "there was no indication
	// of something working. I had to wait and the cards appeared at the
	// bottom"): a panel over the camera for the whole read, with a spinner,
	// the step, and a bar that moves while the page is found (a large photo
	// takes several seconds before any pocket shows) and fills as the
	// pockets are read. #scan-note says the same words to a screen reader,
	// so the panel is hidden from one.
	const pageBarFill = h('span', {class: 'scan-page-bar-fill', id: 'scan-page-bar-fill'});
	const pageStep = h('p', {class: 'scan-page-step', id: 'scan-page-step'});
	const pagePanel = h('div', {'aria-hidden': 'true', class: 'scan-page-busy', hidden: true, id: 'scan-page-busy'},
		h('span', {class: 'scan-spinner'}),
		h('p', {class: 'scan-page-title'}, 'Reading the binder page'),
		pageStep,
		h('span', {class: 'scan-page-bar'}, pageBarFill));
	const note = h('div', {'aria-live': 'polite', class: 'scan-note', id: 'scan-note'});
	const count = h('p', {class: 'scan-count', id: 'scan-count'});
	// A photo from the gallery, read the way a capture is.
	const photoInput = h('input', {accept: 'image/*', class: 'scan-photo-input', hidden: true, id: 'scan-photo-input', onchange: () => {
		const [file] = photoInput.files || [];

		photoInput.value = '';

		if (file) {
			readPhoto(file);
		}
	}, type: 'file'});
	// A whole binder page from one still photo (js/scan/page.js), from the
	// camera app or the gallery: kept apart from the single-card flow, behind
	// the How row's Page (sheets.js pageChoiceSheet).
	const pageInput = (id, capture) => h('input', {accept: 'image/*', capture, class: 'scan-photo-input', hidden: true, id, onchange: (event) => {
		const input = event.target;
		const [file] = input.files || [];

		input.value = '';

		if (file) {
			readPage(file);
		}
	}, type: 'file'});
	const pageCamera = pageInput('scan-page-camera', 'environment');
	const pageGallery = pageInput('scan-page-gallery', null);
	// Empties the tray in one tap, with Undo, as Discard session does.
	// The tray's menu: Set for all and Clear, away from the controls that bring
	// cards in (design review, 2026-11-19: Clear, which throws the whole tray
	// away, sat beside Page in a row of ways in).
	const trayMenuButton = h('button', {'aria-haspopup': 'dialog', 'aria-label': 'The tray: set for all, or clear it', class: 'scan-icon-button scan-tray-menu', hidden: true, id: 'scan-tray-menu', onclick: () => showSheet(trayMenuSheet(ctx)), type: 'button'}, icon('more'));
	const tray = h('ul', {'aria-label': 'Cards in this session', class: 'scan-tray', id: 'scan-tray'});
	const zoomRow = h('div', {class: 'scan-zoom', hidden: true, id: 'scan-zoom', role: 'group', 'aria-label': 'Zoom'});
	// The scanning mode: a chip that shows the mode in use ("Holder (auto)",
	// "Hand-held"), and changes the choice in turn: Auto, Holder, Hand-held.
	const holderSwitch = h('button', {
		class: 'scan-chip scan-holder',
		'data-choice': choice,
		'data-holder': holder ? 'on' : 'off',
		id: 'scan-holder',
		onclick: () => chooseHolder(HOLDER_CHOICES[(HOLDER_CHOICES.indexOf(choice) + 1) % HOLDER_CHOICES.length]),
		type: 'button',
	}, holderLabel(holder, choice));
	// The scanner's settings (the default finish, valuable cards, rising
	// prices, the chime), a chip at the foot of the camera on the left,
	// opening their sheet (settingsSheet).
	const settingsLabel = () => `Scanner settings: default finish ${finishLabel(defaultFinish)}, ${worth.min === null ? 'valuable cards not highlighted' : `valuable cards from ${formatBrl(worth.min)}`}`;
	// A gear over the camera's foot, on the left (design review, 2026-11-19:
	// the word Settings covered the corner where a card's number strip is,
	// the strip Eric aims by). Its name says the default finish and the
	// valuable threshold, as the chip's did.
	const finishButton = iconChip({'aria-haspopup': 'dialog', id: 'scan-settings-open', label: settingsLabel(), name: 'settings', onclick: () => showSheet(settingsSheet(ctx))});
	// The shutter's row: Close, then the other ways in, Photo (one card from
	// the gallery) and Page (a whole binder page), where a camera app keeps
	// its gallery button (design review, 2026-11-19: a How row of their own
	// cost the camera 44 px). The camera is the card way in itself.
	const closeButton = controlButton({id: 'scan-close', name: 'close', onclick: close, word: 'Close'});
	const photoButton = controlButton({id: 'scan-photo-open', label: 'Photo: pick a photo of one card', name: 'photo', onclick: () => photoInput.click(), word: 'Photo'});
	const pageButton = controlButton({'aria-haspopup': 'dialog', id: 'scan-page-open', label: 'Page: a whole binder page from a photo', name: 'page', onclick: () => showSheet(pageChoiceSheet(ctx)), word: 'Page'});
	// The torch beside the gear, shown when the camera has one.
	const torchButton = iconChip({'aria-pressed': 'false', hidden: true, id: 'scan-torch', label: 'Torch', name: 'torch', onclick: toggleTorch});
	// Brightness beside the torch (Eric, 2026-12-03: a torch dimmer; a web
	// page can only turn the torch on or off), shown when the camera offers
	// exposure compensation: a sun that opens a strip over the camera's foot
	// with a slider and a step either way.
	const brightnessButton = iconChip({'aria-controls': 'scan-brightness-panel', 'aria-expanded': 'false', hidden: true, id: 'scan-brightness', label: 'Brightness', name: 'brightness', onclick: () => showBrightness(brightnessPanel.hidden)});
	const brightnessSlider = h('input', {'aria-label': 'Brightness', class: 'scan-brightness-slider', id: 'scan-brightness-slider', max: 0, min: 0, step: 'any', type: 'range', value: 0});
	const brightnessValue = h('output', {'aria-live': 'polite', class: 'scan-brightness-value', for: 'scan-brightness-slider', id: 'scan-brightness-value'}, '0');
	const brightnessStep = (dir) => () => setBrightness(brightnessWanted() + dir * ((camera && camera.exposureRange && camera.exposureRange.step) || 0.1));
	const brightnessPanel = h('div', {'aria-label': 'Brightness', class: 'scan-brightness-panel', hidden: true, id: 'scan-brightness-panel', role: 'group'},
		h('button', {'aria-label': 'Darker', class: 'scan-chip scan-brightness-step', id: 'scan-brightness-down', onclick: brightnessStep(-1), type: 'button'}, '−'),
		brightnessSlider,
		h('button', {'aria-label': 'Brighter', class: 'scan-chip scan-brightness-step', id: 'scan-brightness-up', onclick: brightnessStep(1), type: 'button'}, '+'),
		brightnessValue);

	brightnessSlider.addEventListener('input', () => setBrightness(Number(brightnessSlider.value)));

	// The lens in use, beside the torch, when the phone has more than one
	// rear lens (Eric, 2026-12-03: he had not known Scanner settings could
	// change it): it opens the lens sheet (sheets.js lensSheet).
	const lensButton = h('button', {'aria-haspopup': 'dialog', class: 'scan-chip scan-lens-chip', hidden: true, id: 'scan-lens-open', onclick: () => showSheet(lensSheet(ctx)), type: 'button'}, 'Lens');
	// The camera off, to go through the tray with nothing taken (Eric,
	// 2026-12-24: it kept taking pictures of the background meanwhile).
	const offButton = iconChip({id: 'scan-camera-turn-off', label: 'Turn the camera off', name: 'cameraOff', onclick: turnCameraOff});
	const footLeft = h('div', {class: 'scan-foot-left', id: 'scan-foot-left'}, finishButton, offButton, torchButton, brightnessButton, lensButton);
	const shutter = h('button', {'aria-label': 'Take the picture', class: 'scan-shutter', disabled: true, id: 'scan-shutter', onclick: () => capture('shutter'), type: 'button'}, h('span', {'aria-hidden': 'true'}));
	// Done; Log N › in Trade or sale and in Buy (js/scan/modes.js logButtonText).
	const doneButton = h('button', {class: 'scan-control scan-done-button', disabled: true, id: 'scan-done-open', onclick: () => (T.isTrade(session) ? logIt() : buying() ? logPurchase() : openDone()), type: 'button'}, 'Done');
	const live = h('p', {'aria-live': 'polite', class: 'scan-live', id: 'scan-live'});
	const sheetLayer = h('div', {class: 'scan-sheet-layer', hidden: true, id: 'scan-sheet-layer'});

	// A genuine tap on the layer around the sheet closes it (js/sheet.js).
	closeOnBackdrop(sheetLayer, () => closeSheet(), {content: () => sheetLayer.firstElementChild});

	// Holder mode's lighting tip, one line, until dismissed (drawTip).
	// A card already owned, said over the camera as it is matched (tellOwned).
	// Spoken with the Added line, so hidden from a screen reader here.
	const ownedNote = h('p', {'aria-hidden': 'true', class: 'scan-owned-note', hidden: true, id: 'scan-owned-note'});
	let ownedNoteTimer = 0;
	// Which tray card the notice is about, so a language read later can
	// take it back (retellOwned).
	let ownedNoteFor = null;
	const toldOwned = new Map();
	const tip = h('p', {class: 'scan-tip', hidden: true, id: 'scan-tip'},
		h('span', null, HOLDER_TIP),
		h('button', {'aria-label': 'Dismiss the lighting tip', class: 'scan-tip-close', id: 'scan-tip-close', onclick: () => {
			rememberTipDismissed();
			drawTip();
		}, type: 'button'}, h('span', {'aria-hidden': 'true'}, '×')));
	// The For row (js/scan/modes.js; Eric, 2026-11-19) at the head of the
	// tray under the camera: always in view, never over the picture or under
	// the repeat bar. Add, Buy, or Trade or sale.
	const modeBar = forRow((next) => chooseMode(next));
	const stageTop = h('div', {class: 'scan-stage-top'}, status, runCount, ownedNote, tip);
	const stage = h('div', {class: 'scan-stage', id: 'scan-stage'}, video, guide, stageTop, footLeft, brightnessPanel, holderSwitch, repeatBar, cameraOff, pagePanel);
	const screen = h('section', {'aria-label': 'Scan cards', class: 'scan', id: 'scan'},
		stage,
		h('div', {class: 'scan-bottom'},
			note,
			h('div', {class: 'scan-tray-head'},
				h('div', {class: 'scan-head-line'}, modeBar, count, trayMenuButton),
				photoInput, pageCamera, pageGallery),
			tray,
			zoomRow,
			h('div', {class: 'scan-controls'}, closeButton, photoButton, pageButton, shutter, doneButton)
		),
		sheetLayer,
		live
	);

	root.replaceChildren(screen);
	document.documentElement.classList.add('scan-open');
	drawHolderSwitch();
	drawMode();

	// ------------------------------------------------------------ context for the sheets

	const ctx = {
		addByHand,
		applySetAll,
		// The binder page just read (sheets.js pageSheet): the read, a card's
		// tile as the tray draws it, whether a card is from it, and the
		// language row for its cards whose language was not read.
		get pageRun() {
			return session && session.pageRun ? session.pageRun : null;
		},
		get pageReading() {
			return pageReading;
		},
		// Pockets of the page whose language is still being read (pageSettling).
		get pageSettling() {
			return pageSettling();
		},
		applyPageLanguage,
		onPage: (id) => {
			const item = S.findItem(session, id);

			return Boolean(item && item.pageRun && session.pageRun && item.pageRun === session.pageRun.id);
		},
		openPage,
		// "I already have these cards" (js/scan/page-place.js): the page's
		// cards out of the tray, matched to his copies, placed in a binder.
		get pageOwned() {
			return pageOwned;
		},
		pageItems: () => pageItemsOf(),
		pickPageCopy: (itemId, entryId) => {
			const run = session.pageRun;

			if (run && run.mine) {
				run.picks = {...(run.picks || {}), [itemId]: entryId};
				persist();
				draw();
			}
		},
		placePage: (target) => placePageNow(target),
		undoPlace: (undo) => undoPlaceNow(undo),
		openBinder: (id) => closeSheet().then(() => go(`binders/${encodeURIComponent(id)}`)),
		setPageMine,
		pagePreview: (code) => S.setForAllPreview(session, 'language', code, {ids: pageIds(), onlyDefault: true}),
		removeTile,
		tile: (item) => trayTile(item, {
			marks: S.wishMarks(item, family),
			owned: S.ownedFor(item, owned),
			photoUrl: photoUrls.get(item.id) || null,
			progress: progress.get(item.id) ?? null,
			quantity: S.quantity(session, item, owned),
		}),
		chooseCard,
		closeSheet,
		discard,
		// Trade or sale (js/scan/trade.js): whether the tray is the trade
		// tray, Log it, and what a card's sheet says about its side and copy.
		get trade() {
			return T.isTrade(session);
		},
		logIt: () => logIt(),
		// Buy (Eric, 2026-11-19): the Add tray, logged as a purchase instead
		// of added. logPurchase is also Log as a purchase on Add's Done sheet.
		get buy() {
			return buying();
		},
		logPurchase: () => logPurchase(),
		tradeBlock: (id) => {
			const item = T.isTrade(session) ? S.findItem(session, id) : null;

			return item ? tradeBlock(item, {onMove: moveSide, onPick: openPicker, result: outResults.get(id) || null, where}) : null;
		},
		get defaultFinish() {
			return defaultFinish;
		},
		get shutterSound() {
			return shutterSound;
		},
		setShutterSound: (on) => {
			shutterSound = on;
			saveShutterSound(on);

			if (on) {
				unlockChime();
			}

			draw();
			announce(`Shutter sound ${on ? 'on' : 'off'}.`);
		},
		get lastWorth() {
			return lastWorth;
		},
		// The phone's rear lenses and the one open (camera.js backLenses),
		// for Scanner settings' Camera lens.
		get lenses() {
			return camera && camera.lenses ? camera.lenses : [];
		},
		get lens() {
			return camera && camera.lens ? camera.lens.deviceId : null;
		},
		setLens: (deviceId) => switchLens(deviceId),
		// Scanner settings' This camera (camera.js describe), what this phone
		// knows of each lens (camera.js storedLensInfo), and Check all lenses.
		get cameraDetails() {
			return camera && camera.describe ? camera.describe() : null;
		},
		get lensInfo() {
			return storedLensInfo();
		},
		checkLenses: (progress) => checkLenses(progress),
		get worthSettings() {
			return worth;
		},
		// The copy picker (js/scan/trade-sheets.js copyPicker).
		get cardIndex() {
			return knownIndex || new Map();
		},
		isSpare: (entryId) => spareIds.has(entryId),
		outResult: (id) => outResults.get(id) || null,
		// How many cards going out still wait for Eric's pick (picksSheet).
		tradeAsks: () => T.tradeSummary(session, outResults).ask,
		pickCopies: (id, entryIds) => {
			change(() => T.pickCopies(session, id, entryIds));
			announce(entryIds.length ? 'Copy picked.' : 'The scanner chooses the copy again.');
		},
		get viewing() {
			return viewingLanguage();
		},
		get where() {
			return where;
		},
		setWorthSetting: (name, value) => {
			saveWorthSetting(name, value);
			worth = worthSettings();

			if (name !== 'chime' && value !== null) {
				lastWorth[name] = value;
			}

			if (name === 'chime' && value) {
				unlockChime();
			}

			finishButton.setAttribute('aria-label', settingsLabel());
			// The tray's marks follow the new thresholds, told by no buzz.
			worthAll();
			draw();
			announce(name === 'chime' ? `Chime for valuable cards ${value ? 'on' : 'off'}.` : name === 'min' ? (value === null ? 'Valuable cards not highlighted.' : `Valuable cards: worth at least ${formatBrl(value)}.`) : value === null ? 'Rising prices not marked.' : `Rising prices: up at least ${value}%.`);
		},
		get family() {
			return family;
		},
		openDone,
		openItem,
		openReport,
		// The binder page's two ways in (sheets.js pageField): the camera app
		// or the gallery. The input is clicked within the tap, as a file input
		// must be. pageBusy: a page is being read.
		get pageBusy() {
			return pageBusy;
		},
		// Cards of a page "Already mine" not placed yet (unplacedPage), which
		// a new page read would drop: Page waits until it is placed.
		get pageUnplaced() {
			return unplacedPage();
		},
		pagePhoto: (how) => {
			(how === 'camera' ? pageCamera : pageGallery).click();
			closeSheet();
		},
		openReview,
		review: (id) => reviewState(id),
		reviewNext: () => reviewNext(),
		reviewStop: () => reviewStop(),
		openSetAll,
		get owned() {
			return owned;
		},
		photoUrl: (id) => photoUrls.get(id) || null,
		// The trade tray, and the tray in Buy, fill no placeholder by their own
		// choice: a move's cards in fill them as the trades log decides
		// (js/moves.js planMove).
		get placeholders() {
			return T.isTrade(session) || buying() ? [] : placeholders;
		},
		remove,
		reportText: (id) => S.reportText(S.findItem(session, id), {device: deviceInfo()}),
		hasCapture: (id) => traces.has(id),
		saveCapture: async (id) => {
			const trace = traces.get(id);

			if (!trace) {
				return [];
			}

			// read.js is on the phone with the app (sw.js), so this works offline.
			const {REGIONS} = await import('./read.js');

			return saveCaptureImages(trace, {regions: REGIONS});
		},
		save,
		get session() {
			return session;
		},
		setCondition: (id, value) => change(() => S.setCondition(session, id, value)),
		setCopies: (id, count) => change(() => S.setCopies(session, id, count)),
		setFinish: (id, variantId) => {
			scanLog.lockFirst(id);
			change(() => S.setFinish(session, id, variantId));
			worthOf(id);
		},
		setDefaultFinish: (value) => {
			defaultFinish = value;
			rememberFinish(value);
			finishButton.setAttribute('aria-label', settingsLabel());
			draw();
			announce(`Default finish: ${finishLabel(value)}. It applies to the next cards you scan.`);
		},
		setPlace: (id, on) => change(() => S.setPlace(session, id, on)),
		setLanguage: (id, code) => {
			scanLog.lockFirst(id);

			const rematch = change(() => S.setLanguage(session, id, code));

			rememberLanguage(code);

			if (rematch) {
				rematchItem(id);
			}
			else {
				localiseLater(id);
				worthOf(id);
			}
		},
	};

	// ------------------------------------------------------------ state

	function persist() {
		if (session) {
			draft.saveSession(session).catch((err) => setNote(`The tray could not be saved on this phone. ${err.message}`));
		}
	}

	// A language picked in this session starts its next cards (session.js
	// rememberPick); kept with the tray, so a reload mid-session keeps it.
	function rememberLanguage(code) {
		if (session) {
			S.rememberPick(session, code);
			persist();
		}
	}

	function change(fn) {
		const result = fn();

		persist();
		draw();

		return result;
	}

	// A change the scanner makes on its own to card `id` (a read, a match,
	// finishes loaded, the label row): the scan log keeps it as the
	// scanner's answer until a change by hand, and a camera capture buzzes
	// once its first answer is in.
	function scannerChange(id, fn) {
		const result = change(fn);

		answered(id);

		return result;
	}

	function answered(id) {
		const item = S.findItem(session, id);

		if (!item) {
			return;
		}

		scanLog.noteFirst(id, answerOf(item), {report: item.report || null, timings: item.timings || null});

		if (item.status === 'reading' || item.status === 'matching' || !toBuzz.has(id)) {
			return;
		}

		toBuzz.delete(id);

		// Waiting for signal: it resolves on its own, with no buzz. A card
		// already known to be valuable is told so instead, once.
		if (item.status !== 'waiting') {
			if (item.worth && item.worth.valuable && !prized.has(id)) {
				prize(id);
			}
			else {
				buzz(S.needsLook(item) ? BUZZ_LOOK : BUZZ_SURE);
			}
		}
	}

	// What the scanner answered for a card, as the scan log keeps it.
	function answerOf(item) {
		const card = item.card;

		return {
			card: card ? {catalog: card.catalog || null, id: card.id, lang: card.lang || null, name: card.name, number: `${card.localId}${card.official ? `/${card.official}` : ''}`, set: card.setName || card.setId || null} : null,
			finish: pickOf(item),
			finishBy: item.finishBy || null,
			worth: item.worth ? {brl: item.worth.brl, change: item.worth.change, min: worth.min, rise: worth.rise, rising: item.worth.rising, source: item.worth.source, valuable: item.worth.valuable} : null,
			labelCheck: item.labelCheck || null,
			stageCheck: item.stageCheck || null,
			textCheck: item.textCheck || null,
			language: item.language || null,
			languageBy: item.languageBy || null,
			languageSource: S.languageSource(item),
			status: S.blocker(item) || 'ready',
			sure: Boolean(item.sure),
			why: item.why || null,
		};
	}

	async function loadPhotoUrl(id) {
		if (photoUrls.has(id)) {
			return;
		}

		try {
			const blob = await draft.loadPhoto(id);

			if (blob && alive) {
				// A capture's small picture shown while this waited (showThumb)
				// gives way, its URL let go.
				const shown = photoUrls.get(id);

				if (shown) {
					URL.revokeObjectURL(shown);
				}

				photoUrls.set(id, URL.createObjectURL(blob));
			}
		}
		catch {
			// The tile shows a blank card.
		}
	}

	// A card still being read shows its capture, small (Eric, 2026-12-03:
	// "it shows a blank placeholder instead of the card"), from the picture
	// worker before it reads the card (identify.js onThumb), until the
	// straightened card replaces it (dropPhoto, then loadPhotoUrl). Only a
	// card with no picture yet takes it.
	function showThumb(id, blob) {
		if (!blob || !alive || photoUrls.has(id) || !S.findItem(session, id)) {
			return;
		}

		photoUrls.set(id, URL.createObjectURL(blob));
		draw();
	}

	function dropPhoto(id) {
		const url = photoUrls.get(id);

		if (url) {
			URL.revokeObjectURL(url);
			photoUrls.delete(id);
		}
	}

	async function refreshOwned() {
		try {
			ownCards = await listCards();
			owned = S.ownedIndex(ownCards);
			ownState = 'loaded';
		}
		catch {
			ownCards = [];
			owned = new Map();
			ownState = 'failed';
		}

		// For the trade tray's cards going out: where each copy is, which are
		// in use in a binder, and which are spares.
		try {
			const doc = await loadDocument();

			where = T.copyWhere(doc.binders || []);
			heldIds = heldCopies(doc);
		}
		catch {
			where = new Map();
			heldIds = new Set();
		}

		spareIds = new Set(spareEntries(ownCards, {held: heldIds}).map((entry) => entry.id));

		try {
			placeholders = await waitingPlaceholderList();
		}
		catch {
			placeholders = [];
		}

		draw();
	}

	// The family's wishlists as kept on the phone, at once, then fresh from
	// the server when there is signal, so a wish added a minute ago shows.
	async function refreshFamily() {
		try {
			family = await familyWishlists();
		}
		catch {
			family = [];
		}

		draw();

		if (online()) {
			try {
				const fresh = await refreshFamilyWishlists({warm: false});

				if (alive) {
					family = fresh;
					draw();
				}
			}
			catch {
				// Keeps the saved copy.
			}
		}
	}

	// ------------------------------------------------------------ drawing

	function draw() {
		if (!alive || !session) {
			return;
		}

		const items = session.items;
		const summary = S.doneSummary(session, owned);

		// Newest at the left.
		tray.replaceChildren(...[...items].reverse().map((item) => trayTile(item, {
			marks: S.wishMarks(item, family),
			photoUrl: photoUrls.get(item.id) || null,
			owned: S.ownedFor(item, owned),
			progress: progress.get(item.id) ?? null,
			quantity: S.quantity(session, item, owned),
		})));

		const parts = [items.length ? `Session · ${plural(items.length, 'card')}` : 'No cards yet'];

		if (summary.look) {
			parts.push(`${summary.look} to check`);
		}

		if (summary.waiting) {
			parts.push(`${summary.waiting} waiting for signal`);
		}

		count.textContent = parts.join(' · ');

		// The mode first, so it is in sight over the picture: "Add · 2 cards",
		// "Buy · 1 card", "Trade or sale · 3 cards · 1 to check", or the mode
		// alone.
		const modeName = MODE_NAMES[T.isTrade(session) ? 'trade' : buying() ? 'buy' : 'add'];
		const counted = [modeName, items.length ? plural(items.length, 'card') : null].filter(Boolean).join(' · ');
		const running = `${counted}${summary.look ? ` · ${summary.look} to check` : ''}`;

		// "N to check" is a way into the Review run (openReview).
		if (runCount.textContent !== running) {
			runCount.replaceChildren(counted, ...(summary.look ? [' · ', h('button', {'aria-label': `${summary.look} to check: check them one after the other`, class: 'scan-look-count', id: 'scan-look-count', onclick: () => openReview(), type: 'button'}, `${summary.look} to check`)] : []));
		}

		runCount.hidden = false;
		// Clear has something to throw away: the tray, or a page Already
		// mine and not placed (discard).
		trayMenuButton.hidden = !items.length && !unplacedPage();
		doneButton.disabled = !items.length;
		doneButton.textContent = buying() ? logButtonText(items.length) : items.length ? `Done ${items.length}` : 'Done';
		doneButton.classList.toggle('is-log', buying());

		if (buying() && items.length) {
			doneButton.setAttribute('aria-label', logAria(items.length, 'buy'));
		}
		else {
			doneButton.removeAttribute('aria-label');
		}

		if (T.isTrade(session)) {
			drawTrade();
		}

		// The count beside the For row shows only when it fits whole: a cut
		// "Sess…" says nothing the running count over the camera does not.
		count.style.visibility = '';
		count.style.visibility = count.scrollWidth > count.clientWidth + 1 ? 'hidden' : '';

		drawNote();

		// A Review run moves on from a card once it no longer needs a look.
		if (review && sheet && sheet.itemId === review.current && reviewMoved()) {
			return;
		}

		if (sheet) {
			// The sheet is redrawn from the session, only when what it shows
			// changed: in holder mode cards keep arriving while one is checked,
			// and a redraw under the finger swapped the button being tapped, or
			// shrank the sheet so a second tap landed on the backdrop and closed
			// it (Eric, 2026-10-09: "I select the card, it closes"). It never
			// shrinks while open. Focus stays on the same control, found again
			// by its id.
			const mark = sheetMark(summary);

			if (mark !== null && mark === sheet.mark) {
				return;
			}

			sheet.mark = mark;

			const focused = sheet.el.contains(document.activeElement) ? document.activeElement.id : null;
			const before = sheet.el.offsetHeight;

			sheet.refresh();

			if (sheet && sheet.el.offsetHeight < before) {
				sheet.el.style.minHeight = `${before}px`;
			}

			if (focused && sheet && !sheet.el.contains(document.activeElement)) {
				const again = document.getElementById(focused);

				if (again) {
					again.focus({preventScroll: true});
				}
			}
		}
	}

	// What the open sheet shows, to tell whether it needs a redraw: its card
	// and what the sheet says about the session around it. Null for a sheet
	// with no card of its own (Done, Set for all), which is always redrawn.
	function sheetMark(summary) {
		const item = sheet && sheet.itemId ? S.findItem(session, sheet.itemId) : null;

		if (!item) {
			return null;
		}

		const run = review && review.current === item.id ? reviewState(item.id) : null;

		const copy = T.isTrade(session) && outResults.get(item.id);
		const trade = copy ? [copy.status, copy.copies.map((entry) => entry.id), copy.candidates.length, where.size] : null;

		return JSON.stringify([item, photoUrls.has(item.id), session.items.length, summary.look, summary.waiting, summary.total, run, owned.size, family.length, placeholders.length, Boolean(S.liveUndo(session)), undoAsking, trade]);
	}

	// ------------------------------------------------------------ Trade or sale

	// The trade tray (js/scan/trade-sheets.js tradeColumns) in place of the
	// Add tray's tiles, and Log <n> cards in place of Done.
	function drawTrade() {
		outResults = T.outCopies(session, ownCards, {held: heldIds, known: ownState, where});

		const sum = T.tradeSummary(session, outResults);
		// Short: the columns count the cards on each side.
		const parts = [sum.look ? `${sum.look} to check` : null, sum.ask ? `${sum.ask} to pick` : null].filter(Boolean);

		tray.replaceChildren(...tradeColumns({photoUrl: (id) => photoUrls.get(id) || null, results: outResults, session, where}));
		count.textContent = parts.join(' · ');
		doneButton.disabled = !session.items.length;
		doneButton.textContent = logButtonText(session.items.length);
		doneButton.classList.add('is-log');

		if (session.items.length) {
			doneButton.setAttribute('aria-label', logAria(session.items.length, 'trade'));
		}
	}

	// Whether Done hands the Add tray over as a purchase: Buy, while the
	// tray on the screen is the Add tray.
	function buying() {
		return mode === 'buy' && !T.isTrade(session);
	}

	function drawMode() {
		const trade = mode === 'trade';

		drawFor(modeBar, mode);
		screen.classList.toggle('is-trade', trade);
		tray.classList.toggle('is-trade', trade);
		tray.setAttribute('aria-label', trade ? 'Trade or sale: cards going out and coming in' : 'Cards in this session');
	}

	// Add, Buy, or Trade or sale, from the For row. Leaving Trade or sale
	// with cards in its tray asks first; the Add tray is kept as it is.
	function chooseMode(next) {
		if (!session || next === mode) {
			drawMode();

			return;
		}

		// Add and Buy share the Add tray, so between them only Done changes:
		// nothing waits for a card being taken, which joins the same tray
		// either way.
		if (next !== 'trade' && mode !== 'trade') {
			mode = next;
			T.rememberMode(next);
			drawMode();
			draw();
			announce(modeWords(next));

			return;
		}

		// A card being taken or read finishes in the tray it was taken for.
		// A holder drop held for a sharper frame (pendingDrop), or a blurred
		// capture waiting for a sharper look (retry), is a card being taken
		// too: it goes to the tray of the mode it was dropped in.
		if (capturing > 0 || shutterBusy || photosOpening > 0 || pageBusy || pendingDrop || retry || session.items.some((item) => working.has(item.id))) {
			drawMode();
			setNote('A card is still being taken or read. Switch once it is in the tray.');

			return;
		}

		if (T.isTrade(session) && session.items.length) {
			drawMode();
			showSheet(leaveTradeSheet(ctx, {action: `Discard and switch to ${MODE_NAMES[next]}`, count: session.items.length, onLeave: () => {
				discardTrade();
				closeSheet();
				switchMode(next);
			}}));

			return;
		}

		switchMode(next);
	}

	function switchMode(next) {
		answerRepeat(false);
		closeSheet();
		forgetRemoved();
		discarded = null;
		noteText = null;
		persist();

		const other = parked;

		parked = session;
		mode = next;
		T.rememberMode(next);
		session = other && T.isTrade(other) === (next === 'trade') ? other : next === 'trade' ? T.newTradeSession() : S.newSession();

		for (const item of session.items) {
			loadPhotoUrl(item.id).then(draw);
		}

		drawMode();
		draw();
		announce(modeWords(next));
		resume().catch(() => {});
	}

	// What a switch to each mode announces.
	function modeWords(next) {
		switch (next) {
			case 'trade':
				return 'Trade or sale. Cards you scan go to Going out. Nothing changes in your cards until you log them.';
			case 'buy':
				return 'Buy. Log opens Trades and sales with the cards you scan, as a purchase. Nothing changes in your cards until you save it there.';
			default:
				return 'Add. Cards you scan are added to your cards when you save.';
		}
	}

	// Throws the trade tray away (asked first by leaveTradeSheet). Nothing in
	// the collection changed, so nothing is undone.
	function discardTrade() {
		const gone = session.items.map((item) => item.id);

		for (const id of gone) {
			scanLog.setOutcome(id, {kind: 'discarded'});
			toBuzz.delete(id);
			dropPhoto(id);
		}

		forgetCard(gone);
		forgetRemoved();
		session = {...T.newTradeSession(), side: session.side};
		persist();
		draft.prunePhotos([]).catch(() => {});
		draw();
	}

	function setSide(side) {
		change(() => T.setSide(session, side));
		announce(`Next scans go to ${T.SIDE_NAMES[side]}.`);
	}

	function moveSide(id, side) {
		change(() => T.moveToSide(session, id, side));
		announce(`Moved to ${T.SIDE_NAMES[side]}.`);
	}

	function openPicker(id) {
		const result = outResults.get(id);

		if (!result || !result.candidates.length) {
			return;
		}

		endReview();
		showSheet(copyPicker(ctx, id));
	}

	// Log it: the trades log's form (js/moves-view.js), filled with the
	// cards going out (the copies chosen), the cards coming in, the kind the
	// sides suggest, and today. Eric adds who and the price and saves there;
	// that save is the only one, and it empties this tray.
	function logIt() {
		if (!T.isTrade(session) || !session.items.length) {
			return;
		}

		if (stillTaking()) {
			return;
		}

		// As Save does (settleVerifies), then again.
		if (verifyPending()) {
			settleVerifies().then(() => alive && logIt());

			return;
		}

		const sum = T.tradeSummary(session, outResults);

		if (sum.look) {
			openReview();

			return;
		}

		// Every card whose copy he must pick, on one sheet (picksSheet); the
		// last pick comes back here and goes on to the form.
		if (sum.ask) {
			endReview();
			showSheet(picksSheet(ctx));

			return;
		}

		if (ownState !== 'loaded') {
			setNote(ownState === 'failed' ? 'Could not read your cards; try again.' : 'Wait a moment: your cards are still being read.');
			refreshOwned();

			return;
		}

		if (sum.busy) {
			setNote(`Wait a moment: ${plural(sum.busy, 'card is', 'cards are')} still being read or looked up.`);

			return;
		}

		if (!sum.loggable) {
			setNote('Nothing to log: no card going out is yours, and no card is coming in.');

			return;
		}

		const handoff = T.tradeHandoff(session, outResults, owned);
		const sessionId = session.id;

		saveToCardIndex(handoff.records).catch(() => {});
		// The form lets go of the tray's cards it saved (js/moves-view.js
		// letGoOfTray, draft.js clearTrade), from what it keeps for a reload.
		setPendingMove({...handoff, from: 'scan', session: sessionId, tray: 'trade'});
		persist();
		closeSheet().then(() => go('trades/new'));
	}

	// Buy's Log purchase, and Log as a purchase on Add's Done sheet (Eric,
	// 2026-11-19): the trades log's form, filled with every tray card coming
	// in as a purchase (Bought, today), the way Log it hands over a trade's
	// cards coming in (js/scan/trade.js purchaseHandoff). Nothing is added
	// here: the form's save adds the copies (js/moves.js applyMove), and only
	// then do the cards handed over leave the tray. It waits as Log it does:
	// for a card still being taken, read, or looked up, and cards that need
	// a look open Review first.
	function logPurchase() {
		if (T.isTrade(session) || !session.items.length) {
			return;
		}

		if (stillTaking()) {
			return;
		}

		// As Save does (settleVerifies), then again.
		if (verifyPending()) {
			settleVerifies().then(() => alive && logPurchase());

			return;
		}

		const sum = T.purchaseSummary(session);

		if (sum.look) {
			openReview();

			return;
		}

		if (sum.busy) {
			closeSheet();
			setNote(`Wait a moment: ${plural(sum.busy, 'card is', 'cards are')} still being read or looked up.`);

			return;
		}

		if (!sum.loggable) {
			return;
		}

		const handoff = T.purchaseHandoff(session, owned);
		const sessionId = session.id;

		saveToCardIndex(handoff.records).catch(() => {});
		// The form saves the cards coming in for every kind but Sold (which it
		// refuses with nothing going out), and then lets go of them
		// (js/moves-view.js letGoOfTray, draft.js clearPurchase).
		setPendingMove({...handoff, from: 'scan', session: sessionId, tray: 'add'});
		persist();
		closeSheet().then(() => go('trades/new'));
	}

	let noteText = null;

	function setNote(text) {
		noteText = text;
		drawNote();
	}

	// The binder page panel: `step` in words, and `done` pockets of `of`
	// read, or no count while the page is still being found. null hides it.
	// The page sheet shows the read itself, so the panel waits behind it,
	// and shows again when the sheet is closed while the page is read.
	function showPageBusy(step, {done = null, of = null} = {}) {
		pageReading = step === null ? null : {done, of, step};
		drawPageBusy();

		if (pageSheetOpen()) {
			sheet.refresh();
		}

		if (step === null) {
			return;
		}

		const finding = of === null;

		pageStep.textContent = step;
		pagePanel.classList.toggle('is-finding', finding);
		pageBarFill.style.width = finding ? '' : `${Math.round((Math.min(done, of) / Math.max(1, of)) * 100)}%`;
	}

	const pageSheetOpen = () => Boolean(sheet && sheet.el && sheet.el.id === 'scan-pagegrid');

	function drawPageBusy() {
		pagePanel.hidden = pageReading === null || pageSheetOpen();
		// The camera-off panel would show round its edges (no camera, a
		// photo picked from the gallery): the read is all that matters then.
		stage.classList.toggle('is-reading-page', pageReading !== null);
	}

	// A read that ends with no page to show (not found, nothing in it, an
	// error) closes the sheet it opened, so the note over the camera says why.
	function closeReadingSheet() {
		return pageSheetOpen() ? closeSheet() : Promise.resolve();
	}

	function drawNote() {
		const children = [];

		if (noteText) {
			children.push(h('span', null, noteText));
		}
		else if (removed) {
			children.push(h('span', {id: 'scan-removed-line'}, `Removed ${removed.item.card ? removed.item.card.name : 'the card'}.`),
				h('button', {class: 'scan-text-button', id: 'scan-undo-remove', onclick: undoRemove, type: 'button'}, 'Undo'));
		}
		else if (discarded) {
			const run = discarded.pageRun;
			const page = run && run.mine && (run.held || []).length ? 'the page not placed' : null;
			const what = [discarded.items.length ? plural(discarded.items.length, 'card') : null, page].filter(Boolean).join(' and ');

			children.push(h('span', {id: 'scan-discarded-line'}, `Discarded ${what}. Nothing saved.`),
				h('button', {class: 'scan-text-button', id: 'scan-undo-discard', onclick: undoDiscard, type: 'button'}, 'Undo'));
		}
		else if (session && S.liveUndo(session)) {
			const inBinders = (session.lastSave.placed || []).length;

			// Undo session deletes copies, so it asks first.
			if (undoAsking) {
				children.push(h('span', {id: 'scan-undo-session-ask'}, `Remove the ${plural(session.lastSave.count, 'card')} this session saved?`),
					h('button', {class: 'scan-text-button', id: 'scan-undo-session-remove', onclick: undoSession, type: 'button'}, 'Remove'),
					h('button', {class: 'scan-text-button', id: 'scan-undo-session-keep', onclick: () => {
						undoAsking = false;
						drawNote();
					}, type: 'button'}, 'Keep'));
			}
			else {
				children.push(h('span', {id: 'scan-saved-line'}, `Saved ${plural(session.lastSave.count, 'card')}${inBinders ? `, ${inBinders} placed in a binder` : ''}`),
					h('button', {class: 'scan-text-button', id: 'scan-undo-session', onclick: () => {
						undoAsking = true;
						drawNote();
					}, type: 'button'}, 'Undo session'));

				// "5 went into binders: Kanto (3), Favorites (2).", a tap
				// away from the list.
				const link = additionsLink(session.lastSave.binders || [], {id: 'scan-binder-additions'});

				if (link) {
					children.push(link);
				}
			}
		}

		note.replaceChildren(...children);
		note.hidden = !children.length;
	}

	function drawStatus() {
		const lines = [];

		if (!online()) {
			lines.push(engineState === 'unavailable' ? 'Offline · the reader downloads once there is signal' : 'Offline · reads still work');
		}
		else if (engineState === 'loading') {
			lines.push('Getting the reader ready');
		}
		else if (engineState === 'unavailable') {
			lines.push('The reader could not start. Cards wait in the tray.');
		}

		status.textContent = lines.join(' ');
		status.hidden = !lines.length;
	}

	// ------------------------------------------------------------ sheets

	function showSheet(next) {
		sheet = next;
		sheetLayer.replaceChildren(next.el);
		sheetLayer.hidden = false;
		screen.classList.add('has-sheet');
		detector.pause();
		holderDetector.pause();
		dropDetector.pause();

		if (!sheetHandle) {
			sheetHandle = openSheet(sheetLayer, {
				focusables: () => (sheet ? [...sheet.el.querySelectorAll('button:not([disabled]), select, input, [tabindex]:not([tabindex="-1"])')] : []),
				lockScroll: false,
				mount: null,
				onClose: sheetClosed,
				remove: false,
			});
		}

		drawPageBusy();

		const focus = next.el.querySelector('.scan-sheet-title');

		if (focus) {
			focus.setAttribute('tabindex', '-1');
			focus.focus({preventScroll: true});
		}
	}

	// Resolves once the sheet's history entry is gone, so a route change
	// made after it is not undone by the sheet's own Back.
	function closeSheet() {
		return sheetHandle ? sheetHandle.close() : Promise.resolve();
	}

	// After the sheet layer closes, however it closed (focus goes back to
	// what opened it). Back, Escape, or Close end a Review run.
	function sheetClosed() {
		endReview();
		sheetHandle = null;
		sheet = null;
		sheetLayer.replaceChildren();
		sheetLayer.hidden = true;
		screen.classList.remove('has-sheet');
		detector.resume();
		holderDetector.resume();
		// What lies under the phone now is the picture to compare with: what
		// changed behind the sheet is not taken for a card.
		dropDetector.reframe();
		dropDetector.resume();
		drawPageBusy();
	}

	function openItem(id) {
		if (!S.findItem(session, id)) {
			return;
		}

		endReview();

		showSheet(confirmSheet(ctx, id));
	}

	// ------------------------------------------------------------ Review

	// Review (Eric, 2026-10-09): the cards that need a look open one after
	// the other, in the tray's order (newest first) from the one tapped,
	// round to the start. Every way in starts a run: a tile that needs a
	// look, the "N to check" count over the camera, Done's Review, and Save
	// when a card still needs a look. Once the card open no longer needs a
	// look (the right card tapped, its language picked), the next one opens
	// by itself, a moment later so the change shows; Next card skips to it
	// at once. After the last, the camera comes back (version 36; scanning
	// goes on). Stop, Back, or Close end the run, and the cards left stay
	// marked in the tray. A card dropped while the run is open joins it.
	//
	// review: {current, seen, timer}: the card open, the cards opened in this
	// run (a card skipped is not opened again), and the pending move.
	const REVIEW_MOVE_MS = 700;

	// The cards that need a look, in the tray's order from card `startId`
	// (or from the newest), round to the start.
	function lookOrder(startId = null) {
		const shown = [...session.items].reverse();
		const at = startId ? Math.max(0, shown.findIndex((item) => item.id === startId)) : 0;

		return [...shown.slice(at), ...shown.slice(0, at)].filter((item) => S.needsLook(item));
	}

	const unseenLook = () => (review ? lookOrder(review.current).find((item) => !review.seen.has(item.id)) || null : null);

	function openReview(startId = null) {
		const [first] = lookOrder(startId);

		if (!first) {
			if (startId) {
				openItem(startId);
			}

			return;
		}

		endReview();
		review = {current: first.id, seen: new Set([first.id]), timer: 0};
		showSheet(confirmSheet(ctx, first.id));
	}

	// The run, as the confirm sheet of card `id` shows it: which card of how
	// many to check, and whether another follows. Null outside a run.
	function reviewState(id) {
		if (!review || review.current !== id) {
			return null;
		}

		const left = lookOrder(id).filter((item) => !review.seen.has(item.id)).length;

		return {index: review.seen.size, next: left > 0, total: review.seen.size + left};
	}

	// Called as the tray is drawn: the card open was taken out (the next one
	// opens at once) or no longer needs a look (it opens after a moment).
	// Returns true when the sheet was swapped.
	function reviewMoved() {
		const item = S.findItem(session, review.current);

		if (!item) {
			reviewNext();

			return true;
		}

		if (!S.needsLook(item) && !review.timer) {
			const current = review.current;

			review.timer = setTimeout(() => {
				if (!review || review.current !== current) {
					return;
				}

				review.timer = 0;

				const now = S.findItem(session, current);

				if (!now || !S.needsLook(now)) {
					reviewNext();
				}
			}, REVIEW_MOVE_MS);
		}

		return false;
	}

	function reviewNext() {
		if (!review) {
			return;
		}

		clearTimeout(review.timer);
		review.timer = 0;

		const next = unseenLook();

		if (!next) {
			endReview();
			announce('No more cards to check.');
			closeSheet();

			return;
		}

		review.current = next.id;
		review.seen.add(next.id);
		showSheet(confirmSheet(ctx, next.id));
	}

	function reviewStop() {
		endReview();
		closeSheet();
	}

	function endReview() {
		if (review) {
			clearTimeout(review.timer);
			review = null;
		}
	}

	function openReport(id) {
		if (S.findItem(session, id)) {
			showSheet(reportSheet(ctx, id));
		}
	}

	// The phone, for the scan report: nothing that names the person.
	function deviceInfo() {
		return {
			camera: camera && camera.frame.width ? `${camera.frame.width} x ${camera.frame.height}` : null,
			// The camera's settings and ranges (camera.js describe), from
			// version 139 (Eric, 2026-12-03: the A57's soft cards).
			cameraDetails: camera && camera.describe ? camera.describe() : null,
			cores: navigator.hardwareConcurrency || null,
			memory: navigator.deviceMemory || null,
			online: online(),
			screen: `${window.screen.width} x ${window.screen.height} at ${window.devicePixelRatio || 1}x`,
			userAgent: navigator.userAgent,
		};
	}

	// A card still being taken (a holder drop held for a sharper frame, a
	// blurred capture waiting for a sharper look, a frame being grabbed) is
	// not in the tray yet: Log it and Done wait for it, so it is never left
	// out of the form or the save. A waiting capture goes in at once, as it
	// is (flushRetry). Returns whether to wait.
	function stillTaking() {
		const flushed = flushRetry('log it');

		if (capturing > 0 || pendingDrop || retry) {
			setNote('A card is still being taken.');
			// The capture's own note-clearing must not hide why nothing opened.
			flushed.then((id) => (id ? setNote('A card is still being taken.') : null));

			return true;
		}

		return false;
	}

	function openDone() {
		// The trade tray has Log it, and Buy Log purchase, never Done's Save
		// (Set for all comes back here).
		if (T.isTrade(session) || buying()) {
			closeSheet();

			return;
		}

		if (!session.items.length || stillTaking()) {
			return;
		}

		showSheet(doneSheet(ctx));
	}

	function openSetAll(field) {
		showSheet(setAllSheet(ctx, field));
	}

	// ------------------------------------------------------------ actions

	function chooseCard(id, candidate) {
		scanLog.lockFirst(id);

		const item = S.findItem(session, id);
		const before = item && item.card && item.card.id;

		change(() => S.chooseCard(session, id, candidate));

		const after = S.findItem(session, id);

		// The English card tapped for a Korean copy: its own print is found.
		if (after && S.needsRematch(after)) {
			settlePrint(id);

			return;
		}

		localiseLater(id);

		if (after && after.card && (after.card.id !== before || after.variants === null)) {
			loadVariants(id);
		}
	}

	// A card whose set the catalog has not got yet, from the add-by-hand form.
	function addByHand(id, fields) {
		scanLog.lockFirst(id);
		change(() => S.addByHand(session, id, fields));
	}

	// Takes a card out of the tray. outcome: how the scan log records it
	// (kept only when the scan has none yet: a card the scanner dropped
	// already says why), or null to leave it for later (the repeat bar).
	function remove(id, outcome = {kind: 'removed'}) {
		if (outcome) {
			scanLog.setOutcome(id, outcome);
		}

		toBuzz.delete(id);
		forgetCard([id]);
		artworks.delete(id);
		cardImages.delete(id);
		progress.delete(id);
		change(() => S.removeItem(session, id));
		draft.deletePhoto(id).catch(() => {});
		draft.deletePhoto(`${id}:full`).catch(() => {});
		dropPhoto(id);

		if (sheet && sheet.itemId === id) {
			closeSheet();
		}
	}

	// The tile's x: out of the tray at once, with Undo, which puts it back
	// exactly as it was (its read, answer, and choices). The sheet does not
	// open.
	function removeTile(id) {
		const index = session.items.findIndex((item) => item.id === id);

		if (index < 0) {
			return;
		}

		forgetRemoved();
		removed = {index, item: JSON.parse(JSON.stringify(session.items[index]))};
		noteText = null;
		scanLog.setOutcome(id, {kind: 'removed'});
		toBuzz.delete(id);
		forgetCard([id]);
		change(() => S.removeItem(session, id));
		announce(`Removed ${removed.item.card ? removed.item.card.name : 'the card'}. Undo is below the camera.`);
	}

	function undoRemove() {
		if (!removed) {
			return;
		}

		const {index, item} = removed;

		removed = null;
		session.items.splice(Math.min(index, session.items.length), 0, item);
		scanLog.setOutcome(item.id, null);
		persist();
		draw();
		announce(`${item.card ? item.card.name : 'The card'} is back.`);
		// A card taken out while it was read is read again.
		resume().catch(() => {});
	}

	// The removed card's photos go once Undo can no longer bring it back.
	function forgetRemoved() {
		if (!removed) {
			return;
		}

		const {id} = removed.item;

		removed = null;
		artworks.delete(id);
		cardImages.delete(id);
		progress.delete(id);
		draft.deletePhoto(id).catch(() => {});
		draft.deletePhoto(`${id}:full`).catch(() => {});
		dropPhoto(id);
		drawNote();
	}

	// The binder page's cards: in the tray, or, once he said they are his
	// already, held on the page read itself (setPageMine).
	function pageItemsOf() {
		const run = session && session.pageRun;

		if (!run) {
			return [];
		}

		return run.mine ? run.held || [] : session.items.filter((item) => item.pageRun === run.id);
	}

	// His copies and binders, read when the page turns to "Already mine":
	// null, 'loading', 'failed', or {binders, entries, placed}.
	let pageOwned = null;

	// The cards whose photos the draft keeps: the tray's, and those of a page
	// held as Already mine and not placed yet, so its grid keeps their photos.
	const keptPhotoIds = () => [...session.items, ...((session.pageRun && session.pageRun.held) || [])].map((item) => item.id);

	async function loadPageOwned() {
		pageOwned = 'loading';

		try {
			const [entries, binders] = await Promise.all([listCards(), listBinders()]);

			pageOwned = {binders, entries, placed: placements(binders)};
		}
		catch {
			pageOwned = 'failed';
		}

		if (alive) {
			draw();
		}
	}

	// "Already mine" takes the page's cards out of the tray, so Done never
	// adds them as new copies (they are his already); "New to my cards"
	// puts them back where they were.
	function setPageMine(mine) {
		const run = session && session.pageRun;

		// While a page is found or read, the run may still be the page before
		// it, and the one being read is not known yet; and its pockets'
		// languages are read before they leave the tray (pageSettling).
		if (!run || Boolean(run.mine) === mine || pageBusy || (mine && pageSettling())) {
			return;
		}

		change(() => {
			if (mine) {
				run.held = session.items.filter((item) => item.pageRun === run.id);
				session.items = session.items.filter((item) => item.pageRun !== run.id);
				run.picks = run.picks || {};
			}
			else {
				session.items.push(...(run.held || []));
				delete run.held;
			}

			run.mine = mine;
		});

		if (mine) {
			loadPageOwned();
		}
	}

	// Places the page "Already mine" on page `page` of binder `binderId`, or
	// of a new binder named `name` (3 x 3, as a page read is), adding pages
	// the binder lacks. The page's cards then leave the scan: they were never
	// in the tray to save. Returns {binderId, text}.
	async function placePageNow({binderId = null, name = '', page = 1} = {}) {
		const run = session && session.pageRun;

		if (!run || !run.mine || !pageOwned || typeof pageOwned !== 'object') {
			throw new Error('Your cards are still being read.');
		}

		const items = run.held || [];
		const copies = pageOwned;
		const pages = Math.max(1, Math.ceil(run.pockets / PER_PAGE));
		let binder;
		let first = page;

		if (binderId) {
			binder = handBinders(pageOwned.binders).find((one) => one.id === binderId);

			if (!binder) {
				throw new Error('That binder is not on this phone any more.');
			}

			const needed = first + pages - 1;

			if (needed > binder.page_count) {
				binder = await updateBinder(binder.id, {cols: binder.cols, cover_color: binder.cover_color, name: binder.name, notes: binder.notes, page_count: needed, preset: binder.preset, rows: binder.rows});
			}
		}
		else {
			binder = await createBinder({cols: 3, name, page_count: pages, rows: 3});
			first = 1;
		}

		// As the sheet matched them: a copy already in its pocket there stays.
		const matches = matchPage(items, copies.entries, copies.placed, new Map(Object.entries(run.picks || {})), binderId ? {binderId: binder.id, page: first} : null);
		const pockets = pagePockets(items, matches, first);
		// From the binders as they are now, not as they were when the page
		// turned to Already mine: what comes out, and how to put it back.
		const plan = placePlan(await listBinders(), {binderId: binderId ? binder.id : null, pockets});

		await placeOnPage(binder.id, pockets);

		const done = placeSummary(items, matches);
		const text = [
			`Placed on ${pages > 1 ? `pages ${first} and ${first + 1}` : `page ${first}`} of ${binder.name}: ${plural(done.copies, 'card')}${done.placeholders ? ` and ${plural(done.placeholders, 'placeholder')}` : ''}.`,
			plan.loose ? `${plural(plan.loose, 'card')} that ${plan.loose === 1 ? 'was' : 'were'} there ${plan.loose === 1 ? 'is' : 'are'} loose now.` : null,
		].filter(Boolean).join(' ');
		const runBefore = JSON.parse(JSON.stringify(run));

		change(() => {
			delete session.pageRun;
		});
		pageOwned = null;
		setNote(text);
		announce(text);

		return {binderId: binder.id, text, undo: {...plan.undo, binderId: binder.id, created: !binderId, run: runBefore}};
	}

	// Undo of a placed page: the pockets it wrote get back what they held
	// (a new binder it made is deleted), the copies it took from other
	// pockets go back there, and the page comes back to the scan, still
	// "Already mine", to place again.
	async function undoPlaceNow(undo) {
		if (undo.created) {
			await deleteBinder(undo.binderId);
		}
		else {
			await placeOnPage(undo.binderId, undo.target);
		}

		const byBinder = new Map();

		for (const {binderId, ...pocket} of undo.moved) {
			byBinder.set(binderId, [...(byBinder.get(binderId) || []), pocket]);
		}

		for (const [binderId, pockets] of byBinder) {
			await placeOnPage(binderId, pockets);
		}

		change(() => {
			session.pageRun = undo.run;
		});
		loadPageOwned();

		const text = 'Undone: the binder pages are as they were.';

		setNote(text);
		announce(text);
	}

	function startSettling(id, run) {
		endSettling(id, {quiet: true});
		settling.set(id, {run, timer: setTimeout(() => endSettling(id), LABEL_SETTLE_MS)});

		// A step that starts once the page is read: Already mine waits again.
		if (alive && pageReading === null && pageSheetOpen()) {
			sheet.refresh();
		}
	}

	function endSettling(id, {quiet = false} = {}) {
		const one = settling.get(id);

		if (!one) {
			return;
		}

		clearTimeout(one.timer);
		settling.delete(id);

		// The last of the page's steps: Already mine is offered now.
		if (!quiet && alive && !pageSettling() && pageSheetOpen()) {
			sheet.refresh();
		}
	}

	// How many of the page's pockets still have a language step to run.
	function pageSettling() {
		const run = session && session.pageRun;

		return run ? [...settling.values()].filter((one) => one.run === run.id).length : 0;
	}

	// A page "Already mine" not placed yet: its cards are held on the page
	// read, out of the tray, so another page read, which takes its place,
	// would drop them from the scan. A new page waits until it is placed or
	// turned back to New to my cards (a review, 2026-11-20). Returns how
	// many cards it holds, or 0.
	function unplacedPage() {
		const run = session && session.pageRun;

		return run && run.mine ? (run.held || []).length : 0;
	}

	const UNPLACED_PAGE = 'The page before is Already mine and not placed yet. Place it, or turn it to New to my cards, then read the next page.';

	// The cards of the binder page just read, still in the tray.
	function pageIds() {
		const run = session && session.pageRun;

		return run ? session.items.filter((item) => item.pageRun === run.id).map((item) => item.id) : [];
	}

	function openPage() {
		if (session && session.pageRun) {
			// A page restored as Already mine (the tab left, or the app
			// reloaded) has no copies read in this view yet.
			if (session.pageRun.mine && pageOwned === null) {
				loadPageOwned();
			}

			endReview();
			showSheet(pageSheet(ctx));
		}
	}

	// The page's language row: `code` for its cards whose language was not
	// read (a default, or set for all), as Set for all sets it, without
	// opening Done after. Returns {changed, kept}.
	function applyPageLanguage(code) {
		const ids = pageIds();
		const preview = S.setForAllPreview(session, 'language', code, {ids, onlyDefault: true});
		const {changed, rematch} = change(() => S.setForAll(session, 'language', code, {ids, onlyDefault: true}));

		rememberLanguage(code);

		for (const id of changed) {
			scanLog.lockFirst(id);
		}

		for (const id of changed.filter((other) => !rematch.includes(other))) {
			localiseLater(id);
			worthOf(id);
		}

		for (const id of rematch) {
			rematchItem(id);
		}

		return {changed: changed.length, kept: preview.kept || 0};
	}

	function applySetAll(field, value, options) {
		const {changed, rematch} = change(() => S.setForAll(session, field, value, options));

		if (field !== 'condition') {
			for (const id of changed) {
				scanLog.lockFirst(id);
			}
		}

		if (field === 'language') {
			rememberLanguage(value);

			for (const id of changed.filter((other) => !rematch.includes(other))) {
				localiseLater(id);
			}
		}

		for (const id of rematch) {
			rematchItem(id);
		}

		for (const id of changed.filter((other) => !rematch.includes(other))) {
			worthOf(id);
		}

		openDone();
	}

	let saving = false;

	async function save(options = {}) {
		if (saving) {
			return;
		}

		saving = true;

		try {
			await saveNow(options);
		}
		finally {
			saving = false;
		}
	}

	async function saveNow({skipOwned = false} = {}) {
		// A recent-set pick still waiting for its number read: a few seconds
		// for it, then to check (settleVerifies).
		await settleVerifies();

		if (!alive) {
			return;
		}

		// The trade tray never adds cards by itself: they go through Log it.
		if (T.isTrade(session)) {
			logIt();

			return;
		}

		// Nor does Buy: its cards go through Log purchase.
		if (buying()) {
			logPurchase();

			return;
		}

		const summary = S.doneSummary(session, owned);

		if (!S.canSave(summary)) {
			openReview();

			return;
		}

		const rows = S.entriesToSave(session, owned, {skipOwned});

		forgetRemoved();
		const skipped = skipOwned ? session.items.filter((item) => S.isSavable(item) && S.ownedFor(item, owned).inLanguage) : [];
		const saved = [];
		let addedEntries = [];

		// One save for the whole tray (js/collection.js addCards): a save per
		// card wrote the whole document and woke every listener (sync's diff,
		// the owned index, a redraw of the tray and this sheet) once per card,
		// which held a phone's main thread for many seconds with nothing on
		// the screen changing (Eric, version 38: "Save did nothing", the
		// screen frozen until he left the scanner).
		try {
			const entries = await addCards(rows.map((row) => row.fields));

			addedEntries = entries;
			entries.forEach((entry, index) => saved.push({entryId: entry.id, itemId: rows[index].itemId}));
		}
		catch (err) {
			setNote(`Saving stopped after ${plural(saved.length, 'card')}. ${err.message}`);
		}

		// The catalog record for each saved card, so My Cards can name it
		// with no signal.
		const savedIds = [...new Set(saved.map((row) => row.itemId))];
		const records = savedIds.map((id) => rows.find((row) => row.itemId === id)).map((row) => {
			const item = S.findItem(session, row.itemId);
			const card = item.card;

			return {
				catalog: card.catalog,
				collector_number: card.localId,
				id: card.id,
				localizations: {[card.lang]: {image: card.image || null, lang: card.lang, name: card.name, set_name: card.setName || null}},
				official: card.official ? Number(card.official) : null,
				release_date: card.releaseDate || null,
				set_id: card.setId,
			};
		});

		saveToCardIndex(records).catch(() => {});

		const leaving = [...saved.map((row) => row.itemId), ...skipped.map((item) => item.id)];
		// The saved copies set to Place it there go in their placeholders,
		// worked out before they leave the tray, and the wishes the copies
		// fit move to Got it: the same step every path that adds copies takes
		// (js/placeholder-fill.js afterAdding), with the scanner's own choice
		// of pockets.
		const toPlace = S.placementsToSave(session, saved, placeholders);
		const after = await afterAdding(addedEntries, {place: toPlace});
		const placed = after.placed;
		const placeError = after.error;

		discarded = null;
		noteText = placeError ? `Saved, but the binder pockets were not filled. ${placeError.message}` : null;

		for (const id of savedIds) {
			const row = rows.find((one) => one.itemId === id);

			scanLog.savedOutcome(id, {card: row.fields.card_id, catalog: row.fields.catalog, copies: saved.filter((done) => done.itemId === id).length, finish: row.fields.variant_id, finishBy: (S.findItem(session, id) || {}).finishBy || null, language: row.fields.language});
		}

		for (const item of skipped) {
			scanLog.setOutcome(item.id, {kind: 'skipped', why: 'already owned'});
		}

		S.afterSave(session, saved, undefined, skipped.map((item) => item.id));
		// Which scans Undo session takes back, for the scan log.
		session.lastSave.items = saved.map((row) => row.itemId);

		if (placed.length) {
			// Undo session puts the placeholders back.
			session.lastSave.placed = placed;
		}

		if (after.got.length) {
			// And the wishes back to wanted.
			session.lastSave.got = after.got;
		}

		// Which automatic binders the copies fall into, for the saved line
		// (Eric, 2026-12-05).
		if (after.binders && after.binders.length) {
			session.lastSave.binders = after.binders;
		}

		// Each copy as saved (and placed), so Undo session keeps the ones
		// changed since.
		undoAsking = false;

		try {
			S.recordFingerprints(session, await loadDocument());
		}
		catch {
			// No fingerprints: Undo session then removes nothing it cannot
			// vouch for.
		}

		for (const id of leaving) {
			dropPhoto(id);
		}

		persist();
		draft.prunePhotos(keptPhotoIds()).catch(() => {});
		closeSheet();
		announce(`Saved ${plural(saved.length, 'card')}.${placed.length ? ` ${plural(placed.length, 'card')} placed in a binder.` : ''}`);
		await refreshOwned();
	}

	async function undoSession() {
		undoAsking = false;

		const last = S.liveUndo(session);

		if (!last) {
			persist();
			drawNote();

			return;
		}

		// Only the copies still as saved go: one graded, priced, favorited,
		// or placed since is kept (S.undoPlan).
		const plan = S.undoPlan(last, await loadDocument());
		const removing = new Set(plan.remove);
		const placed = (last.placed || []).filter((row) => removing.has(row.entryId));
		const got = (last.got || []).filter((mark) => removing.has(mark.entry_id));
		const undone = new Set((last.items || []).filter((itemId, index) => removing.has(last.entryIds[index])));

		S.takeUndo(session);

		for (const id of undone) {
			scanLog.markUndone(id);
		}

		persist();

		if (placed.length || got.length) {
			await undoAdding({got, placed});
		}

		let removed = 0;

		for (const id of plan.remove) {
			if (await deleteCard(id).catch(() => null)) {
				removed++;
			}
		}

		const keptLine = plan.kept.length ? ` Kept ${plural(plan.kept.length, 'card')} you changed since saving.` : '';

		setNote(`Undid the session: ${plural(removed, 'card')} removed from your cards.${keptLine}`);
		announce(`Removed ${plural(removed, 'card')}.`);
		await refreshOwned();
	}

	// Clear, Discard, and Discard session throw away the tray, and with it
	// the page read last: a page Already mine and not placed (unplacedPage)
	// goes too, its cards held out of the tray. Its copies are in his cards
	// already, but its matching and placing would be lost, so Undo brings it
	// back even when the tray was empty (a review, 2026-11-20: an empty tray
	// cleared dropped the page with no Undo).
	function discard() {
		const kept = session;
		const page = kept.pageRun && kept.pageRun.mine ? (kept.pageRun.held || []).length : 0;

		forgetRemoved();

		discarded = kept.items.length || page ? kept : null;
		forgetCard(kept.items.map((item) => item.id));

		for (const item of kept.items) {
			scanLog.setOutcome(item.id, {kind: 'discarded'});
			toBuzz.delete(item.id);
		}

		noteText = null;
		session = T.isTrade(kept) ? {...T.newTradeSession(), side: kept.side} : S.newSession();
		session.lastSave = kept.lastSave;

		// The next card scanned starts a new session, which ends Undo
		// session (S.liveUndo).
		if (session.lastSave) {
			session.lastSave.emptied = true;
		}

		persist();
		closeSheet();
		draw();
		announce('Discarded. Nothing saved.');
	}

	function undoDiscard() {
		if (!discarded) {
			return;
		}

		const lastSave = session.lastSave;

		session = discarded;
		session.lastSave = lastSave;
		discarded = null;

		for (const item of session.items) {
			scanLog.setOutcome(item.id, null);
		}

		for (const item of [...session.items, ...((session.pageRun && session.pageRun.held) || [])]) {
			loadPhotoUrl(item.id).then(draw);
		}

		persist();
		draw();

		// A page Already mine comes back to place again (unplacedPage).
		if (session.pageRun && session.pageRun.mine) {
			loadPageOwned();
		}
	}

	function announce(text) {
		live.textContent = '';
		setTimeout(() => {
			live.textContent = text;
		}, 50);
	}

	// What a read came to, said once the answer is in (accessibility audit,
	// 2026-11-20: a read that found no card said nothing, so after the
	// shutter a screen reader heard silence). A card found is Added, with
	// Check it when it is only a guess; no card, or none until there is
	// signal, says so once, on the last answer (final), never on the quick
	// one the full records may still change. A binder page's pockets are
	// summed up by the page's own line (pageSummary) instead.
	function tellRead(id, {final = true} = {}) {
		const item = S.findItem(session, id);

		if (!item) {
			return;
		}

		const reason = S.blocker(item);

		if (item.card) {
			announce(`Added ${item.card.name}${item.language ? `, ${flagLanguageName(item.language)}` : ''}.${reason === 'unsure' ? ' Check it in the tray.' : ''} ${plural(session.items.length, 'card')} in this session.${tellOwned(id)}`);

			return;
		}

		if (!final || item.page) {
			return;
		}

		announce(reason === 'waiting' ? 'Waiting for signal to look the card up.' : reason === 'unsure' ? 'Not sure which card. Check it in the tray.' : 'No card found. Check it in the tray.');
	}

	// ------------------------------------------------------------ capture and reading

	// What the camera shows now (Eric, 2026-10-09): the card found anywhere
	// in the part of the frame on the screen (steady.js findCard), judged as
	// a card on a thumbnail of the box round it with every check made on the
	// guide's since version 17 (presence: stripes, a colourless sheet, a card
	// too far away); with no card found there, the guide's capture area,
	// judged as before. fine: the finer copy, for the corners at the moment
	// of capture (its box is then not kept as the steady one).
	//
	// Returns {card, seen, shot, view, touching}, or null before the camera
	// has a picture: card is the card found ({quad, others, box, angle,
	// ratio, upright, small}, frame pixels; others are other outlines found
	// close to it, for the picture to choose from), or null; seen presence's
	// verdict on shot, the thumbnail judged; view the copy searched; touching
	// whether, with no card found, a card-shaped outline runs off the frame.
	function look({fine = false} = {}) {
		const area = currentGeometry();

		if (!area || !video.videoWidth) {
			return null;
		}

		const view = viewFrame(video, viewCanvas, area.view, fine ? FIND_SIDE_CAPTURE : FIND_SIDE);

		if (!view) {
			return null;
		}

		const found = findCard(view.grey, view.width, view.height);
		const toFrame = (p) => ({x: view.rect.x + p.x / view.scale, y: view.rect.y + p.y / view.scale});

		if (found.quad) {
			// The outlines found, in frame pixels, the best first. The one where
			// the card was found a moment ago is kept while it is still among
			// them: two outlines a few pixels apart (the card's edge and its
			// inner border) can trade places from frame to frame.
			const all = [{angle: found.angle, corners: found.quad, ratio: found.ratio, upright: found.upright}, ...found.others]
				.map((one) => ({...one, box: boxAround(area.frame, one.corners.map(toFrame)), corners: one.corners.map(toFrame)}));
			const chosen = (!fine && all.find((one) => samePlace(one.box, stableBox))) || all[0];
			const quad = chosen.corners;
			const long = (Math.hypot(quad[3].x - quad[0].x, quad[3].y - quad[0].y) + Math.hypot(quad[2].x - quad[1].x, quad[2].y - quad[1].y)) / 2;
			const small = long < area.guide.h * MIN_CARD_SHARE;
			let box = chosen.box;

			if (!fine) {
				if (samePlace(box, stableBox)) {
					box = stableBox;
				}
				else {
					stableBox = box;
				}
			}

			const shot = thumbnailFrame(video, thumbCanvas, box);
			// A card standing up, turned no more than presence turns back, is
			// judged the way a card held to the guide is; one lying on its side,
			// or turned further, has its colour to show it is no sheet of paper.
			const upright = chosen.upright && Math.abs(chosen.angle) <= 20;
			const judged = !shot ? null : upright
				? presence(shot.grey, THUMB_W, THUMB_H, {colour: shot.colour})
				: {detail: 99, edges: {left: 0, right: 0}, glare: false, present: shot.colour >= COLOURLESS, reason: shot.colour >= COLOURLESS ? null : 'colourless', small: false, turn: chosen.angle};

			if (judged && judged.present) {
				const inBox = (c) => c.x >= box.x && c.y >= box.y && c.x <= box.x + box.w && c.y <= box.y + box.h;
				const others = all.filter((one) => one !== chosen && one.corners.every(inBox)).map(({angle, corners, ratio, upright}) => ({angle, corners, ratio, upright}));
				const card = {angle: chosen.angle, box, others, quad, ratio: chosen.ratio, small, upright: chosen.upright};

				return {card, seen: small ? {...judged, present: false, small: true} : judged, shot, touching: false, view};
			}
		}
		else if (!fine) {
			stableBox = null;
		}

		const shot = thumbnailFrame(video, thumbCanvas, area.capture);

		return shot ? {card: null, seen: presence(shot.grey, THUMB_W, THUMB_H, {colour: shot.colour}), shot, touching: found.touching, view} : null;
	}

	const whole = (now) => Boolean(now && now.card && !now.card.small && now.seen.present);

	// The shutter: a whole card found in the frame now is taken at once;
	// otherwise the frames of the next SHUTTER_WAIT_MS are looked at for one
	// where a whole card is found and still (the same box, its thumbnail
	// within STILL of the frame before), which is taken; with none, the
	// picture is taken anyway when the time is up. The shutter always takes
	// a picture. Returns {now, shutterFound, shutterWaitMs}, or null when the
	// camera went away meanwhile.
	async function waitForCard() {
		const started = performance.now();
		const first = look({fine: true});

		if (whole(first)) {
			return {now: first, shutterFound: true, shutterWaitMs: 0};
		}

		shutterBusy = true;
		shutter.setAttribute('aria-busy', 'true');

		try {
			let before = null;

			while (performance.now() - started < SHUTTER_WAIT_MS) {
				await sleep(SHUTTER_STEP_MS);

				if (!alive || !camera) {
					return null;
				}

				const next = look();

				if (whole(next) && whole(before) && sameBox(next.card.box, before.card.box) && difference(coarse(next.shot.grey), coarse(before.shot.grey)) <= STILL) {
					const fine = look({fine: true});

					return {now: whole(fine) ? fine : next, shutterFound: true, shutterWaitMs: Math.round(performance.now() - started)};
				}

				before = next;
			}

			return {now: look({fine: true}), shutterFound: false, shutterWaitMs: Math.round(performance.now() - started)};
		}
		finally {
			shutterBusy = false;
			shutter.removeAttribute('aria-busy');
		}
	}

	// Takes the picture. how: 'auto' or 'shutter'; looked: what the frame
	// loop saw (look) when auto capture fired; settleMs: how long the
	// picture had been still by then, for the scan log.
	//
	// The part of the frame cut is the box round the card found in it, so a
	// card larger than the guide, beside it, or turned is whole in the
	// capture, and the outlines found are handed to identify.js to cut by
	// their own corners; with no card found, the guide's capture area, as
	// before.
	async function capture(how, options = {}) {
		if (!camera || !video.videoWidth || shutterBusy) {
			return;
		}

		// Auto never switches the mode while a picture is taken (stanceTick).
		capturing++;

		try {
			await captureNow(how, options);
		}
		finally {
			capturing--;
		}
	}

	async function captureNow(how, {looked = null, settleMs = null} = {}) {
		// The tray this capture is for: the mode never changes under it
		// (chooseMode waits), and should it, the card is not put in the
		// other mode's tray.
		const target = session;
		let now = null;
		let shutterFound = null;
		let shutterWaitMs = null;

		if (how === 'shutter') {
			const waited = await waitForCard();

			if (!waited || !camera || !video.videoWidth) {
				return;
			}

			({now, shutterFound, shutterWaitMs} = waited);
		}
		else {
			const fine = look({fine: true});

			now = fine && fine.card ? fine : looked || fine;
		}

		const area = currentGeometry();
		const card = now && now.card && (how === 'shutter' || !now.card.small) ? now.card : null;
		const region = card ? boxAround(area.frame, [...card.quad, ...card.others.flatMap((other) => other.corners)]) : area && area.capture;
		const {captureMs, frame} = await takeFrame(region);
		const shot = now ? now.shot : thumbnailFrame(video, thumbCanvas, area && area.capture);
		// What the frame held as it was taken, for telling a frame with no
		// card from one with a card too far away (Q-19).
		const seen = now ? now.seen : shot ? presence(shot.grey, THUMB_W, THUMB_H, {colour: shot.colour}) : null;
		// The detectors compare what follows with the thumbnail the frame
		// loop saw (the steady box), not the finer copy's.
		const steadyShot = looked && looked.shot ? looked.shot : shot;

		detector.captured(steadyShot ? steadyShot.grey : null);
		holderDetector.captured();
		// Printed again on the first steady look after it (checkPrint), from
		// the frame loop's own copy: a print of the finer copy taken here
		// would not compare with them.
		heldPrint = null;
		newPrints = 0;

		// The shutter in holder mode: the card it took is the pile now, not a
		// drop still to take.
		if (holder) {
			flushRetry('shutter');
			dropDetector.reframe();
			pendingDrop = null;
		}
		scanStats.captures++;
		flash();

		if (how === 'shutter') {
			setNote(null);
		}

		noteText = null;

		// A new scan ends the chance to bring a discarded session back.
		if (discarded) {
			discarded = null;
			draft.prunePhotos(keptPhotoIds()).catch(() => {});
		}

		if (T.isTrade(session) !== T.isTrade(target)) {
			setNote('The mode changed while the card was taken, so it was not added. Scan it again.');

			return;
		}

		const item = S.addCapture(session);

		toBuzz.add(item.id);
		sinceOpen.add(item.id);
		scanLog.startEntry(item.id, {at: item.captured_at, how, phone: deviceInfo(), source: 'camera'});
		persist();
		draw();

		// The full capture is kept until it is read, so a read cut short by the
		// app closing starts again next time.
		const fullSaved = keepFull(item.id, frame);

		// Where the guide sits in the capture, for identify.js to fingerprint
		// it as one more crop, when no card was found in the frame; else the
		// outlines found, in the capture's pixels.
		const guideIn = !card && area && area.capture ? {h: area.guide.h, w: area.guide.w, x: area.guide.x - area.capture.x, y: area.guide.y - area.capture.y} : null;
		const quads = card ? [{...card, corners: card.quad}, ...card.others].map((quad) => ({corners: quad.corners.map((c) => ({x: c.x - region.x, y: c.y - region.y})), ratio: quad.ratio, upright: quad.upright})) : [];

		await readItem(item.id, frame, {auto: how === 'auto', captureMs, fullSaved, geometry: area ? geometryReport(area, how, {card, region, settleMs, shutterFound, shutterWaitMs}) : null, guide: guideIn, quads, seen});
	}

	// A photo picked from the gallery joins the tray like a capture and is
	// read the same way (the whole photo first, then the part a camera's
	// guide would hold), and its sheet opens when it is looked up.
	async function readPhoto(file) {
		const started = performance.now();
		const target = session;
		let frame;

		photosOpening++;

		try {
			frame = await blobImage(file, {maxSide: PHOTO_MAX_SIDE});
		}
		catch {
			setNote('That photo could not be opened. Try another one.');

			return;
		}
		finally {
			photosOpening--;
		}

		if (T.isTrade(session) !== T.isTrade(target)) {
			setNote('The mode changed while the photo opened, so it was not added. Pick it again.');

			return;
		}

		const captureMs = Math.round(performance.now() - started);

		setNote(null);
		noteText = null;

		if (discarded) {
			discarded = null;
			draft.prunePhotos(keptPhotoIds()).catch(() => {});
		}

		const item = S.addCapture(session);

		openWhenMatched.add(item.id);
		scanLog.startEntry(item.id, {at: item.captured_at, how: null, phone: deviceInfo(), source: 'photo'});
		persist();
		draw();

		const fullSaved = imageBlob(frame, {quality: 0.92}).then((blob) => draft.savePhoto(`${item.id}:full`, blob)).catch(() => {});

		await readItem(item.id, frame, {captureMs, fullSaved, photo: true});
	}

	// A binder page from one still photo (js/scan/page.js): the page found
	// and cut into its pockets off the main thread, then every pocket with a
	// card in it joins the tray at once, in reading order, and is read as a
	// capture is (readItem: the picture, and the number when the picture
	// wants it), so a sure match is a sure card and anything else asks for a
	// look, as an unsure scan does. Empty pockets are skipped. A page that
	// cannot be found is said so, and nothing is added. Two pages side by
	// side are read as one page of 18 pockets, the left page's first.
	async function readPage(file) {
		if (pageBusy) {
			return;
		}

		if (unplacedPage()) {
			setNote(UNPLACED_PAGE);
			announce(UNPLACED_PAGE);
			openPage();

			return;
		}

		const target = session;

		pageBusy = true;
		setNote('Finding the page.');
		showPageBusy('Finding the page and its pockets. A large photo can take about a minute.');

		// The page opens now, its pockets filling as they are read (design
		// review, 2026-11-19), unless another sheet is open.
		if (!sheet) {
			endReview();
			showSheet(pageSheet(ctx));
		}

		try {
			const found = await readPagePhoto(file);

			if (!alive) {
				return;
			}

			if (found.status !== 'page') {
				await closeReadingSheet();
				setNote(pageTrouble(found.status));
				announce(pageTrouble(found.status));

				return;
			}

			// Clear or Done starts a new session of the same mode while the
			// page is found: the pockets go to it. Only a change between
			// adding and a trade, or a trade's side, drops the page (review,
			// 2026-11-19).
			if (T.isTrade(session) !== T.isTrade(target) || (T.isTrade(target) && session.side !== target.side)) {
				await closeReadingSheet();
				setNote('The mode changed while the page was read, so it was not added. Take it again.');

				return;
			}

			if (discarded) {
				discarded = null;
				draft.prunePhotos(keptPhotoIds()).catch(() => {});
			}

			const pockets = found.pockets.filter((pocket) => !pocket.empty);
			const empty = found.pockets.length - pockets.length;

			if (!pockets.length) {
				await closeReadingSheet();
				setNote(pageSummary({added: 0, empty, look: 0, pages: found.pages}));

				return;
			}

			// The read, for the page sheet (sheets.js pageSheet): its pockets in
			// order, which were empty, and which cards came from it.
			const run = {empty: found.pockets.filter((pocket) => pocket.empty).map((pocket) => pocket.index + 1), id: `page-${Date.now().toString(36)}`, pockets: found.pockets.length};

			session.pageRun = run;

			// Every card joins the tray first, its pocket kept as its full
			// capture, so a read cut short by the app closing starts again
			// next time (resume).
			const joined = pockets.map((pocket) => {
				const item = S.addCapture(session);

				item.page = pocket.index + 1;
				item.pageRun = run.id;
				scanLog.startEntry(item.id, {at: item.captured_at, how: null, phone: deviceInfo(), pocket: item.page, source: 'page'});

				const fullSaved = imageBlob(pocket.image, {quality: 0.92}).then((blob) => draft.savePhoto(`${item.id}:full`, blob)).catch(() => {});

				return {fullSaved, id: item.id, pocket};
			});

			persist();
			draw();

			// One pocket's picture at a time; its number read, when wanted,
			// runs behind the next pocket's picture.
			const reads = [];

			for (const {fullSaved, id, pocket} of joined) {
				if (!alive) {
					return;
				}

				if (!S.findItem(session, id)) {
					continue;
				}

				setNote(pocketProgress(pocket.index + 1, found.pockets.length));
				showPageBusy(pocketProgress(pocket.index + 1, found.pockets.length), {done: reads.length, of: joined.length});

				let pictured = () => {};
				const seen = new Promise((resolve) => {
					pictured = resolve;
				});
				const read = readItem(id, pocket.image, {fullSaved, onPicture: () => pictured(), page: true, pocketCard: pocket.card || null, quads: pocket.quads});

				reads.push(read);
				await Promise.race([seen, read]);
			}

			showPageBusy('Finishing the last cards.', {done: joined.length - 1, of: joined.length});
			await Promise.all(reads);

			if (!alive) {
				return;
			}

			const items = joined.map(({id}) => S.findItem(session, id)).filter(Boolean);

			// Every one taken out meanwhile (removed, or the tray cleared).
			if (!items.length) {
				setNote(null);

				return;
			}

			const look = items.filter((item) => !(item.card && (item.sure || item.confirmed))).length;
			const summary = pageSummary({added: items.length, empty, look, missed: found.missed, pages: found.pages, rough: !found.fitted, tall: Boolean(found.tall)});

			setNote(summary);
			announce(summary);

			// The page as the photo has it, to check and set its language
			// (Eric, 2026-11-19), unless a sheet is open meanwhile.
			if (!sheet) {
				openPage();
			}
		}
		catch (err) {
			if (alive) {
				await closeReadingSheet();
				setNote(`The page could not be read. ${err && err.message ? err.message : ''}`.trim());
			}
		}
		finally {
			pageBusy = false;
			showPageBusy(null);

			if (sheet && sheet.refresh) {
				sheet.refresh();
			}
		}
	}

	// The full-resolution capture of `region` (frame pixels): a bitmap whose
	// pixels the picture worker reads (camera.js grabBitmap), where it can,
	// else the pixels read here (grabFrame, 380 to 550 ms of the main thread
	// on Eric's phone). captureMs: how long the grab held this capture up.
	async function takeFrame(region) {
		const started = performance.now();

		if (!textFirst() && !grabHere() && canReadAway()) {
			const grab = await grabBitmap(video, region);

			if (grab) {
				scanStats.grabs.away++;

				return {captureMs: Math.round(performance.now() - started), frame: grab};
			}
		}

		const frame = grabFrame(video, region);

		scanStats.grabs.here++;

		return {captureMs: Math.round(performance.now() - started), frame};
	}

	// The full capture kept in the draft until it is read, so a read cut
	// short by the app closing starts again next time: encoded in the worker
	// for a bitmap (identify.js onFull), here for pixels.
	function keepFull(id, frame) {
		const save = (blob) => (blob ? draft.savePhoto(`${id}:full`, blob).catch(() => {}) : null);

		if (frame.bitmap) {
			return new Promise((resolve) => {
				frame.onFull = (blob) => resolve(save(blob));
			});
		}

		return imageBlob(frame, {quality: 0.92}).then(save).catch(() => {});
	}

	// What tray card `id` is worth (js/scan/worth.js), from its record and
	// the rates; its tile and sheet redraw. tell: a card that has just become
	// valuable, taken this visit and already answered, is told now (its
	// price came after its first answer); one still being read is told by
	// its answer (answered).
	async function worthOf(id, {tell = false} = {}) {
		const item = S.findItem(session, id);

		if (!item || !item.card) {
			return;
		}

		const card = item.card;
		let record = records.get(id);

		if (!record || record.id !== card.id) {
			record = await cardRecord(card);

			if (!record) {
				return;
			}

			records.set(id, record);
		}

		const now = S.findItem(session, id);

		if (!alive || !now || !now.card || now.card.id !== card.id) {
			return;
		}

		const before = JSON.stringify(now.worth || null);
		const became = S.setWorth(session, id, scanWorth(now, record, {eurRates, min: worth.min, rates, rise: worth.rise}));

		if (JSON.stringify(now.worth || null) !== before) {
			persist();
			draw();
			scanLog.noteFirst(id, answerOf(now), {report: now.report || null, timings: now.timings || null});
		}

		if (tell && became && !prized.has(id) && !toBuzz.has(id) && sinceOpen.has(id)) {
			prize(id);
		}
	}

	function worthAll() {
		for (const item of session ? session.items : []) {
			worthOf(item.id);
		}
	}

	// A card already in the person's cards, told as it is matched (Eric,
	// 2026-11-09: the tray's ×N corner was too easy to miss): a green notice
	// over the camera for OWNED_NOTE_MS, with how many they have in the
	// scan's language, or the languages they have it in when none in that
	// one, or "language not set" when their only copies have none. In a trade
	// only a card coming in is told, since every card going out is owned.
	//
	// toldOwned remembers, per tray card, the card and language last told,
	// so a later answer that changes either (the picture route's full answer
	// after its quick one, the language label read, a look-up again in
	// another catalog) tells it again, and one that changes neither says
	// nothing. A notice that no longer holds is taken back. Told again
	// (`again`), it never covers a newer card's notice. Returns the sentence
	// for the Added line, or ''.
	function tellOwned(id, {again = false} = {}) {
		const item = S.findItem(session, id);
		const tellable = item && item.card && !(T.isTrade(session) && T.sideOf(item) !== 'in');
		const key = tellable ? `${item.card.catalog}|${item.card.id}|${item.language || ''}` : null;

		if (key && toldOwned.get(id) === key) {
			return '';
		}

		const mine = key ? S.ownedFor(item, owned) : null;

		if (!mine || !mine.total) {
			if (key) {
				toldOwned.set(id, key);
			}
			else {
				toldOwned.delete(id);
			}

			takeBackOwned(id);

			return '';
		}

		toldOwned.set(id, key);

		const where = mine.languages.map((code) => flagLanguageName(code)).join(' and ');
		const name = item.card.name;
		const shown = mine.inLanguage
			? `✓ ${name}: you have ${mine.inLanguage}`
			: where ? `${name}: you have it in ${where}` : `${name}: you have it, language not set`;
		const said = mine.inLanguage
			? `You already have ${plural(mine.inLanguage, 'copy', 'copies')} in this language.`
			: where ? `You have it in ${where} only.` : 'You have it, with no language set.';

		if (!again || ownedNoteFor === id || ownedNote.hidden) {
			ownedNote.textContent = shown;
			ownedNote.classList.toggle('is-elsewhere', !mine.inLanguage);
			ownedNote.hidden = false;
			ownedNoteFor = id;
			clearTimeout(ownedNoteTimer);
			ownedNoteTimer = setTimeout(() => takeBackOwned(id), OWNED_NOTE_MS);
		}

		return again ? `${name}${item.language ? `, ${flagLanguageName(item.language)}` : ''}: ${said}` : ` ${said}`;
	}

	// Hides the notice when it is about this tray card.
	function takeBackOwned(id) {
		if (ownedNoteFor === id) {
			clearTimeout(ownedNoteTimer);
			ownedNote.hidden = true;
			ownedNoteFor = null;
		}
	}

	// The language label read behind the match changed the card's language
	// (checkLabelLater): tell it again in the new language. When the card is
	// looked up again in another catalog (lookAgain), take the notice back
	// for now; the look-up's Added line tells the card it finds.
	function retellOwned(id, {lookAgain = false} = {}) {
		if (lookAgain) {
			takeBackOwned(id);
			toldOwned.delete(id);

			return;
		}

		const said = tellOwned(id, {again: true});

		if (said) {
			announce(said);
		}
	}

	// A valuable card, told once: a gold flash, three short buzzes, and the
	// chime when it is on.
	function prize(id) {
		const item = S.findItem(session, id);

		prized.add(id);
		guide.classList.remove('is-flash', 'is-flash-gold');
		void guide.offsetWidth;
		guide.classList.add('is-flash-gold');
		buzz(BUZZ_VALUABLE);
		scanStats.prized.push(id);

		if (worth.chime) {
			playChime();
		}

		if (item && item.worth) {
			announce(`Valuable card: ${item.card ? item.card.name : 'this card'}, worth about ${formatBrl(item.worth.brl)}.`);
		}
	}

	// The capture's moment, once per capture (capture, takeDrop): the flash,
	// the tick, and the shutter sound when it is on. What the read later
	// says of the frame (not a card, a repeat) takes nothing back.
	function flash() {
		guide.classList.remove('is-flash', 'is-flash-gold');
		void guide.offsetWidth;
		guide.classList.add('is-flash');
		buzz(BUZZ_CAPTURE);

		if (shutterSound) {
			scanStats.shutterSounds++;
			playShutter();
		}
	}

	async function readItem(id, frame, options = {}) {
		working.add(id);

		try {
			await readItemNow(id, frame, options);
		}
		catch (err) {
			readStopped(id, err);
		}
		finally {
			working.delete(id);
		}

		await settlePrint(id);
	}

	// A read that threw after the picture was matched (Eric's logs, versions
	// 32 and 38: a card left "Reading…" for minutes with no answer, holding
	// Save back as "still reading", until he removed it). The error goes in
	// the scan log, and the card asks for a look instead of waiting forever.
	function readStopped(id, err) {
		scanLog.updateEntry(id, {error: String((err && (err.stack || err.message)) || err).slice(0, 600)});

		const item = alive && S.findItem(session, id);

		if (!item || (item.status !== 'reading' && item.status !== 'matching')) {
			return;
		}

		progress.delete(id);

		try {
			scannerChange(id, () => {
				S.markLost(session, id);
				item.why = 'The read stopped before an answer. Scan the card again, or search for it.';
			});
		}
		catch {
			// What threw may throw again; the card is marked either way.
		}

		tellRead(id);
	}

	async function readItemNow(id, frame, {askIfSame = false, auto = false, captureMs = null, dropped = false, fullSaved = null, geometry: area = null, guide: guideIn = null, onPicture = null, page = false, photo = false, pocketCard = null, quads = [], seen = null, straight = false} = {}) {
		let result;
		let readDone = () => {};
		// A recent-set pick, shown at once: the picture answer whose number
		// is read behind it (verifyAfter), and the read's options.
		let verifySeen = null;
		let verifyOptions = null;

		readings.set(id, new Promise((resolve) => {
			readDone = resolve;
		}));

		try {
			engineState = engineState === 'ready' ? 'ready' : 'loading';
			drawStatus();
			let drawn = 0;

			progress.set(id, 0.05);
			draw();

			const readOptions = {cjk: cjkOptionsIn(session, S.findItem(session, id)), scoreLatin: (text) => latinNameScore(text), scoreName: (text) => asianNameScore(text), onProgress: (fraction) => {
				progress.set(id, fraction);

				// At most a redraw every tenth of the way.
				if (fraction - drawn >= 0.1) {
					drawn = fraction;
					draw();
				}
			}};
			const options = {guide: guideIn, onFull: frame.onFull || null, onThumb: frame.bitmap ? (blob) => showThumb(id, blob) : null, photo, quads, readOptions, straight};

			if (textFirst()) {
				result = await identify(frame, {...options, pictureFirst: false});

				if (onPicture) {
					onPicture();
				}
			}
			else {
				// The picture in its own queue (in a worker, off the frame loop),
				// then the text, when the picture wants it, in another: a card
				// whose number is being read never holds up the next card's
				// picture (Eric's holder log, 2026-10-09: 3 to 14 s).
				const asked = performance.now();
				let seen;

				picturing++;

				try {
					// A binder pocket's number is read from its card cut to its own
					// edges (js/scan/pocket.js): the crop that wins the picture is
					// often a few percent off the card, which puts the number strip
					// on the sleeve (Eric's page photos, 2026-11-19: one number read
					// in 97 pockets).
					seen = withPocketCard(await identifyPictureAway(frame, options), pocketCard);
				}
				finally {
					picturing--;

					// A binder page's next pocket goes to the picture worker now
					// (readPage).
					if (onPicture) {
						onPicture();
					}
				}

				queueWaits.set(id, {picture: Math.max(0, Math.round(performance.now() - asked - (seen.timings.total || 0))), pictureMs: Math.round(performance.now() - asked)});
				progress.set(id, 0.3);
				draw();

				const textAsked = performance.now();

				// The stack's print of a shared artwork needs no number read
				// (picture.js stackPick): the text queue is left free.
				// The stack is decided once per card, here, and pictureItemNow
				// reuses it, so skipping the number read and picking the print
				// always agree.
				// A binder page's pockets take no stack: a page is not a pile from
				// one set. A picture whose one card is a little short of sure,
				// from one of the last few cards' sets, is shown at once as that
				// card and its number is read behind it (identify.js readPlan,
				// recentStack; verifyAfter).
				const plan = readPlan(seen.picture, {needsText: seen.needsText, page, recent: page ? null : S.recentSets(session, id), stack: page ? null : S.stackSet(session, id)});

				stackOf.set(id, plan.stack);

				if (plan.verify) {
					verifySeen = seen;
					verifyOptions = readOptions;
				}

				result = plan.text ? await identifyText(seen, {readOptions}) : seen;

				// Only a card that went to the text reader waited for it (a stack
				// pick skips it).
				if (result !== seen) {
					queueWaits.set(id, {...queueWaits.get(id), text: Math.max(0, Math.round(performance.now() - textAsked - ((result.timings.total || 0) - (seen.timings.total || 0))))});
				}
			}

			engineState = 'ready';
			drawStatus();
		}
		catch (err) {
			progress.delete(id);
			readings.delete(id);
			readDone(null);

			if (!alive || !S.findItem(session, id)) {
				return;
			}

			engineState = err instanceof EngineUnavailable ? 'unavailable' : engineState;
			drawStatus();
			scannerChange(id, () => S.markWaiting(session, id, 'ocr'));

			return;
		}

		// The picture, kept the moment it is known: the capture after this one
		// asks whether it repeats it before this one's photo is saved (Eric's
		// log, version 32: the same card taken again 2.6 s later joined the
		// tray as a second tile, because the picture was only kept on the card
		// after its photos were saved, which on his phone took longer).
		pictures.set(id, result.picture || null);
		prints.set(id, result.print || null);
		readings.delete(id);
		readDone(result.picture || null);

		if (!alive || !S.findItem(session, id)) {
			return;
		}

		progress.delete(id);
		artworks.set(id, result.artwork);

		if (result.trace && result.trace.card) {
			traces.delete(id);
			traces.set(id, result.trace);

			while (traces.size > TRACES_KEPT) {
				traces.delete(traces.keys().next().value);
			}
		}

		// A card the picture settled with no text read, or with its number
		// alone (identify.js): its straightened image is kept until its label
		// row has been read in the background. A binder pocket's always is,
		// for its stage label (checkLabelLater), which nothing else reads.
		if (result.picture && (page || !result.read || !result.read.label)) {
			cardImages.set(id, result.card);
		}

		scanStats.reads.push({ocr: result.timings.ocr, rectify: result.timings.rectify, total: result.timings.total, workers: result.timings.workers});

		// An automatic capture with no card edges and no number read was not a
		// card (a hand, the table): it leaves the tray. A shutter capture
		// always stays, because the person meant it.
		const report = () => ({...S.reportOfRead(result, {captureMs, frame: `${frame.width} x ${frame.height}`, geometry: area, source: photo ? 'photo' : page ? 'page' : 'camera'}), queue: queueWaits.get(id) || null});

		if (auto && !result.found && !(result.read && result.read.number) && !(result.picture && pictureVerdict(result.picture).sure)) {
			await drop(id, 'not a card', {fullSaved, report: report(), result});
			setNote('That did not look like a card. Hold one inside the frame.');

			return;
		}

		// A frame with no card in it (a blank wall, a sheet of paper) does not
		// join the tray, even from the shutter (Q-19, picture.js noCard).
		if (!photo && !straight && noCard(result, seen)) {
			await drop(id, 'not a card', {fullSaved, report: report(), result});
			setNote('That did not look like a card. Hold one inside the frame.');

			return;
		}

		// The card just added, still in front of the camera when Scan opened
		// again (Q-20): taken once is enough. The shutter adds it anyway.
		const last = lastCard();

		if (auto && !dropped && last && !sinceOpen.has(last.item) && repeatOfLast(result.picture, last.key, performance.now() - cameraOpenedAt)) {
			await drop(id, 'repeat on reopen', {fullSaved, report: report(), result});
			setNote('That card was just added. Tap the shutter to add it again.');

			return;
		}

		// The same card as the camera's capture just before it: held a
		// moment longer, or a second copy. The repeat bar asks which; the
		// capture itself never joins the tray.
		// The same: the picture names the same card clearly, or, when it
		// names either one unclearly, the two prints agree (drop.js
		// SAME_PRINT). In holder mode a drop's picture was checked against
		// the last card's before it was taken (view.js holderTick), so nothing
		// is asked here, except for a drop on the very place of the card
		// before (askIfSame, takeDrop): there a hand that covered it, or the
		// picture taken a moment before it settled, can make the same card
		// print new, and a card the picture names the same is asked about,
		// never added twice without a word (review of 2026-11-06).
		const previous = auto && (!dropped || askIfSame) ? previousCapture(id) : null;
		const previousPicture = previous ? await pictureOf(previous) : null;

		if (!alive || !S.findItem(session, id)) {
			return;
		}

		if (previous && sameCapture(result, previousPicture, prints.get(previous.id))) {
			await drop(id, 'repeat', {fullSaved, outcome: null, report: report(), result});
			askRepeat(id, previous.id);

			return;
		}

		// Any other card taken: the open question is answered No.
		answerRepeat(false);

		if (!photo && !straight && !page) {
			const key = pictureKey(result.picture);

			if (key) {
				rememberCard(key, id);
			}
		}

		// A card held too far away to read well (Q-19).
		if (seen && seen.small && !(result.picture && pictureVerdict(result.picture).sure)) {
			setNote('Move closer: the card is small in the frame.');
		}

		try {
			const blob = await imageBlob(result.card, {maxHeight: PHOTO_HEIGHT, quality: 0.82});

			scanLog.savePicture(id, blob);
			await draft.savePhoto(id, blob);
			dropPhoto(id);
			await loadPhotoUrl(id);
		}
		catch {
			// The tile shows a blank card.
		}

		const item = S.findItem(session, id);

		if (!item) {
			return;
		}

		item.timings = {...result.timings};
		item.report = report();
		item.picture = result.picture || null;

		// A recent-set pick: its number read joins the text queue now, and
		// Save waits for it (settleVerifies).
		const verify = verifySeen ? {done: null} : null;
		const numberRead = verify ? identifyText(verifySeen, {readOptions: verifyOptions}) : null;
		let verified = () => {};

		// Weighed by verifyAfter, after the photo is kept: a read that fails
		// before then is not an unhandled rejection.
		if (numberRead) {
			numberRead.catch(() => {});
		}

		if (verify) {
			verify.done = new Promise((resolve) => {
				verified = resolve;
			});
			verifying.set(id, verify);
		}
		else if (verifying.has(id)) {
			// Read again: a read behind the last answer no longer counts.
			verifying.delete(id);
		}

		item.verify = verify ? 'pending' : null;
		scannerChange(id, () => (result.read ? S.applyRead(session, id, result.read) : S.markMatching(session, id)));

		if (fullSaved) {
			await fullSaved;
		}

		draft.deletePhoto(`${id}:full`).catch(() => {});

		const matched = matchItemNow(id);

		if (verify) {
			verifyAfter(id, verify, numberRead, matched).catch(() => {}).finally(() => {
				if (verifying.get(id) === verify) {
					verifying.delete(id);
				}

				verified();
			});
		}

		await matched;
	}

	// How long Save, Log it, and Log purchase wait for the number reads
	// behind recent-set picks before they make the unread ones to check
	// (settleVerifies). A number read took about 2.5 s on Eric's phone
	// (picture.js numberSides).
	const VERIFY_WAIT_MS = 4000;

	// The number read behind a recent-set pick (identify.js readPlan verify),
	// weighed once the pick is shown (matched: its matchItemNow, both of its
	// answers). A number that fits the pick leaves it as it is; one that
	// names another print matches the card again with it (picture.js
	// pictureMatch: the picture and the number disagree), so the tile turns
	// to check, and it is never saved sure as the wrong print (v86 review: a
	// stamped reprint the index lacks came out sure as a recent set's
	// print). No number read leaves the pick as it is. A pick confirmed by
	// hand, or read again, meanwhile, is left alone.
	async function verifyAfter(id, run, numberRead, matched) {
		let answer = null;

		try {
			answer = await numberRead;
		}
		catch {
			answer = null;
		}

		await matched.catch(() => {});

		const item = alive && S.findItem(session, id);

		if (!item || verifying.get(id) !== run || item.verify !== 'pending') {
			return;
		}

		change(() => S.applyVerifyRead(session, id, answer && answer.read));

		if (!item.read || !item.read.number || !item.card || !item.picture || item.confirmed) {
			return;
		}

		const before = snapshot(item);
		const language = item.language || item.languageHint;
		let found = null;

		try {
			const index = knownIndex || await within(cardIndex().catch(() => null), QUICK_MS, null);

			found = await pictureMatch(item.picture, item.read, language, {asian: S.pickedAsian(session), heldIn: heldLanguage(item), known: knownFrom(index), stack: stackOf.get(id) || null, textRoute: (read, lang) => findCandidates(read, lang, {artwork: artworks.get(id) || null})});
		}
		catch {
			found = null;
		}

		const current = alive && S.findItem(session, id);

		if (!current || !current.card || current.confirmed) {
			return;
		}

		if (found && found.sure && found.card && found.card.id === current.card.id) {
			return;
		}

		const cardBefore = current.card.id;

		if (found && found.card && sameAs(before, current)) {
			scannerChange(id, () => S.applyPicture(session, id, found));
		}
		else {
			scannerChange(id, () => S.doubtPick(session, id, (found && found.why) || `The number reads ${item.read.number.numberPrinted || item.read.number.number}, which this print does not have. Check it.`));
		}

		tellRead(id);

		const after = S.findItem(session, id);

		if (after && after.card && after.card.id !== cardBefore) {
			localiseLater(id);
			await loadVariants(id);
		}
	}

	// Save, Log it, and Log purchase on a tray with recent-set picks still
	// waiting for their number read (verifyAfter): they wait for those reads,
	// at most VERIFY_WAIT_MS, and any still not in is made to check
	// (session.js doubtUnverified), so a pick is never saved sure without its
	// number. Returns whether any pick was waiting.
	async function settleVerifies() {
		if (!verifyPending()) {
			return false;
		}

		const tray = session;

		await S.settleVerifies(tray, verifying, VERIFY_WAIT_MS);

		if (alive && tray === session) {
			persist();
			draw();
		}

		return true;
	}

	const verifyPending = () => Boolean(session && session.items.some((item) => item.verify === 'pending'));

	// How long a capture waits for the read of the capture before it, to
	// tell whether it repeats it.
	const REPEAT_WAIT_MS = 20000;

	// Whether a read (identify's answer) is the same card as the capture
	// before it (its picture match and print): the picture names the same
	// card clearly, or it names one of the two unclearly and their prints
	// agree.
	function sameCapture(result, previousPicture, previousPrint) {
		if (repeatOfPrevious(result.picture, previousPicture)) {
			return true;
		}

		const unclear = !pictureKey(result.picture) || !pictureKey(previousPicture);

		return unclear && Boolean(result.print && previousPrint) && printDistance(result.print, previousPrint) <= SAME_PRINT;
	}

	// A tray card's picture match: on the card, kept from its read, or, while
	// it is still being read, once that read is done (at most REPEAT_WAIT_MS).
	async function pictureOf(item) {
		if (item.picture) {
			return item.picture;
		}

		if (pictures.has(item.id)) {
			return pictures.get(item.id);
		}

		const reading = readings.get(item.id);

		return reading ? within(reading, REPEAT_WAIT_MS, null) : null;
	}

	// The camera's capture just before card `id` in the tray, or null:
	// photos picked from the gallery, a binder page's pockets, and cards
	// added from the search are passed over. One still being read has no
	// picture yet, so it repeats nothing.
	function previousCapture(id) {
		const index = session.items.findIndex((item) => item.id === id);

		for (let i = index - 1; i >= 0; i--) {
			const item = session.items[i];
			const fromPhoto = openWhenMatched.has(item.id) || Boolean(item.page) || (item.report && item.report.source === 'photo');
			const fromSearch = !item.report && !item.picture && !item.read && item.status !== 'reading';

			if (!fromPhoto && !fromSearch) {
				return item;
			}
		}

		return null;
	}

	// A capture the scanner drops from the tray on its own (`why`: not a
	// card, or the card just added again), kept in the scan log with its
	// report and picture.
	async function drop(id, why, {fullSaved, outcome = {kind: 'dropped', why}, report, result}) {
		if (fullSaved) {
			await fullSaved;
		}

		scanLog.updateEntry(id, {report});

		if (result.card && scanLog.recording() && scanLog.picturesOn()) {
			scanLog.savePicture(id, await imageBlob(result.card, {maxHeight: PHOTO_HEIGHT, quality: 0.82}).catch(() => null));
		}

		remove(id, outcome);
	}

	// ------------------------------------------------------------ the repeat bar

	// How long the repeat bar waits for an answer before it counts as No.
	const REPEAT_ASK_MS = 8000;

	// The open question, {id: the dropped capture, previous: the tray card
	// it repeats, timer}, or null.
	let repeat = null;

	// "Same card as the last one." with Add a copy and Mistake, over the
	// camera; scanning goes on under it. A further repeat of the same card
	// while it shows is dropped quietly, not asked again.
	function askRepeat(id, previous) {
		if (repeat && repeat.previous === previous) {
			outcomeOf(id, {kind: 'dropped', why: 'repeat'});

			return;
		}

		answerRepeat(false);
		repeat = {id, previous, timer: setTimeout(() => answerRepeat(false), REPEAT_ASK_MS)};
		drawRepeat();
	}

	// Add a copy (yes: the card before gets one more copy) or Mistake, no
	// answer, or another card (no: nothing is added).
	function answerRepeat(yes) {
		if (!repeat) {
			return;
		}

		const {id, previous, timer} = repeat;
		const item = S.findItem(session, previous);

		clearTimeout(timer);
		repeat = null;

		if (yes && item) {
			change(() => S.setCopies(session, previous, S.copiesOf(item) + 1));
			outcomeOf(id, {kind: 'added-copy', to: previous});
			buzz(BUZZ_SURE);
			announce(`${item.card ? item.card.name : 'The card'}: ${plural(S.copiesOf(S.findItem(session, previous)), 'copy', 'copies')}.`);
		}
		else {
			outcomeOf(id, {kind: 'dropped', why: 'repeat'});
		}

		drawRepeat();
	}

	// A scan log entry's outcome, for an entry id or the promise of one (a
	// holder repeat's entry, log.js logEvent).
	function outcomeOf(id, outcome) {
		Promise.resolve(id).then((entry) => (entry ? scanLog.setOutcome(entry, outcome) : null)).catch(() => {});
	}

	function drawRepeat() {
		if (!repeat) {
			repeatBar.replaceChildren();
			repeatBar.classList.remove('is-open');

			return;
		}

		repeatBar.classList.add('is-open');
		repeatBar.replaceChildren(
			h('p', {class: 'scan-repeat-text', id: 'scan-repeat-text'}, 'Same card as the last one.'),
			h('button', {class: 'scan-button scan-primary', id: 'scan-repeat-add', onclick: () => answerRepeat(true), type: 'button'}, 'Add a copy'),
			h('button', {class: 'scan-button', id: 'scan-repeat-no', onclick: () => answerRepeat(false), type: 'button'}, 'Mistake'));
	}

	async function matchItem(id) {
		if (working.has(id)) {
			return;
		}

		working.add(id);

		try {
			await matchItemNow(id);
		}
		finally {
			working.delete(id);
		}

		await settlePrint(id);
	}

	// A card still in a catalog its language is not kept in once its look-up
	// is over: its own print is looked for (js/scan/asian-print.js), and the
	// card leaves "Looking it up…" whatever the answer (session.js
	// applyPrint). Run after every look-up, so a language picked while one was
	// running, which matchItem leaves to it, is not lost either.
	const PRINT_MS = 15000;

	async function settlePrint(id) {
		const item = alive && S.findItem(session, id);

		if (!item || working.has(id) || item.status !== 'ready' || !S.needsRematch(item)) {
			return;
		}

		const {card, language} = item;
		let found = null;

		working.add(id);

		try {
			found = await within(asianPrint(card, language, {number: item.read && item.read.number}), PRINT_MS, {failed: true});
		}
		catch (err) {
			if (alive && S.findItem(session, id) && !online()) {
				scannerChange(id, () => S.markWaiting(session, id, 'catalog'));

				return;
			}

			found = {failed: true};
			setNote(`Looking up a card's print failed. ${err.message}`);
		}
		finally {
			working.delete(id);
		}

		const now = alive && S.findItem(session, id);

		if (!now) {
			return;
		}

		// Changed meanwhile: looked at again as it is now.
		if (now.language !== language || !now.card || now.card.id !== card.id) {
			await settlePrint(id);

			return;
		}

		scannerChange(id, () => S.applyPrint(session, id, found));
		await loadVariants(id);
	}

	async function matchItemNow(id) {
		const item = S.findItem(session, id);

		if (!item || (!item.read && !item.picture)) {
			return;
		}

		scannerChange(id, () => S.markMatching(session, id));

		if (item.picture) {
			await pictureItemNow(id);

			return;
		}

		const started = performance.now();
		const language = item.language || item.languageHint;
		let found;

		try {
			// The language picked, or else the read's guess ("non-latin"
			// searches Japanese first), never another card's.
			found = await findCandidates(item.read, language, {artwork: artworks.get(id) || null});
		}
		catch (err) {
			if (alive && S.findItem(session, id)) {
				scannerChange(id, () => S.markWaiting(session, id, 'catalog'));
				tellRead(id);
			}

			if (!(err instanceof WaitingForSignal)) {
				setNote(`Looking a card up failed. ${err.message}`);
			}

			return;
		}

		if (!alive || !S.findItem(session, id)) {
			return;
		}

		const current = S.findItem(session, id);

		current.confirmed = false;
		current.timings = {...current.timings, match: Math.round(performance.now() - started)};

		if (current.report) {
			current.report = {...current.report, match: S.reportOfMatch(found, {language, ms: current.timings.match})};
		}

		scannerChange(id, () => {
			S.applyMatch(session, id, found);
			// As on the picture route: a pocket settled by its number alone is
			// not sure of a Japanese or Chinese print (review, 2026-11-19).
			S.doubtPocket(session, id);
		});

		const last = scanStats.reads[scanStats.reads.length - 1];

		if (last && last.match === undefined) {
			last.match = current.timings.match;
		}

		tellRead(id);

		await loadVariants(id);
		openIfPicked(id);
	}

	// Picture first (js/scan/picture.js): the artwork groups, a number read
	// to choose inside one, and the text route behind them for a card the
	// picture could not settle.
	//
	// Shown in two steps, because waiting for every set's record took 0.4 to
	// 5.8 s on Eric's phone (version 24): first from what the phone has (the
	// records already kept, waiting QUICK_MS for each, then the card index
	// and the fingerprint index's own ids and pictures), then again with the
	// full records behind it. The second answer replaces the first only when
	// nobody has touched the card in between; otherwise it just fills in the
	// names.
	async function pictureItemNow(id) {
		const item = S.findItem(session, id);
		const started = performance.now();
		const language = item.language || item.languageHint;
		const artwork = artworks.get(id) || null;
		// The card index read when the scanner opened, or, while that is still
		// being read, at most QUICK_MS of waiting for it.
		const index = knownIndex || await within(cardIndex().catch(() => null), QUICK_MS, null);
		const indexMs = Math.round(performance.now() - started);
		const known = knownFrom(index);
		const asian = S.pickedAsian(session);
		// The text route from what the phone has too (quickApi), so a card the
		// picture could not settle (a set with no images yet, a number that
		// names none of the five) is shown at once rather than after every
		// set list and record has been fetched (Eric's phone, version 25: 0.6
		// to 2 s to show, 1.8 to 6.9 s for the full records).
		// The set the cards before this one are from (session.js stackSet).
		const stack = stackOf.has(id) ? stackOf.get(id) : item.page ? null : S.stackSet(session, id);
		// A language read off the card or picked by hand, never a default,
		// puts first the prints TCGdex lists in it (picture.js heldIn).
		const heldIn = heldLanguage(item);
		const quick = await pictureMatch(item.picture, item.read, language, {asian, heldIn, known, stack, textRoute: (read, lang) => findCandidates(read, lang, {api: quickApi}), wait: QUICK_MS});

		if (!alive || !S.findItem(session, id)) {
			return;
		}

		const quickMs = Math.round(performance.now() - started);
		let shown = null;

		// Recognised, but its set is not on this phone yet: the quick answer
		// knows only the card's id (swsh3-102), which the tile would show and
		// a screen reader announce as its name. It stays Looking it up until
		// the full answer names it, or, with no signal, until there is signal.
		const bare = quick.unnamed || Boolean(quick.card && quick.card.named === false);

		if (!bare) {
			showPicture(id, quick, {final: false, indexMs, language, ms: quickMs});
			shown = snapshot(S.findItem(session, id));
			openIfPicked(id);
			// The finishes load beside the full records, not after them.
			loadVariants(id);
		}

		const full = await pictureMatch(item.picture, item.read, language, {asian, heldIn, known, stack, textRoute: (read, lang) => findCandidates(read, lang, {artwork})});

		if (!alive || !S.findItem(session, id)) {
			return;
		}

		const fullMs = Math.round(performance.now() - started);
		const current = S.findItem(session, id);

		if (!shown && full.unnamed && !online()) {
			scannerChange(id, () => S.markWaiting(session, id, 'catalog'));
			tellRead(id);

			return;
		}

		if (!shown || sameAs(shown, current)) {
			showPicture(id, full, {fullMs: shown ? fullMs : null, indexMs, language, ms: shown ? quickMs : fullMs});
		}
		else if (current.report && current.report.match) {
			current.report = {...current.report, match: {...current.report.match, fullMs}};
			persist();
			answered(id);
		}

		const after = S.findItem(session, id);

		if (after && after.card && after.variants === null) {
			await loadVariants(id);
		}

		if (!shown) {
			openIfPicked(id);
		}
	}

	// The language a card's prints are ordered by (picture.js heldIn): one
	// read off it or picked by hand, never a default.
	const heldLanguage = (item) => (item.language && ['hand', 'read', 'stage', 'text'].includes(item.languageBy) ? item.language : null);

	// A binder pocket whose own text has just told its language (checkLabelLater)
	// while its picture's group held several prints: the group matched again in
	// that language (picture.js pictureMatch heldIn), so a Western language
	// leaves out a Japanese twin (a 151 Pidgey whose number 16/165 the Japanese
	// twin shares is the Western one), and a print TCGdex lists in it comes
	// first (a Portuguese Spearow whose artwork Jungle, Base Set 2, and
	// Legendary Collection share is offered as the Jungle print, still to
	// check). The answer replaces the card's only when it is sure or puts
	// another print first, and nobody touched the card meanwhile.
	async function narrowLater(id) {
		const item = S.findItem(session, id);
		const heldIn = item && heldLanguage(item);

		if (!heldIn || !item.picture || !item.card || item.sure || item.confirmed || !pictureVerdict(item.picture).several) {
			return;
		}

		const before = snapshot(item);
		let found;

		try {
			const index = knownIndex || await within(cardIndex().catch(() => null), QUICK_MS, null);

			found = await pictureMatch(item.picture, item.read, heldIn, {asian: S.pickedAsian(session), heldIn, known: knownFrom(index), stack: null});
		}
		catch {
			return;
		}

		const current = alive && S.findItem(session, id);

		if (!current || !sameAs(before, current) || !found.card || (!found.sure && found.card.id === current.card.id)) {
			return;
		}

		const cardBefore = current.card.id;

		scannerChange(id, () => {
			S.applyPicture(session, id, found);
			S.doubtPocket(session, id);
		});

		const after = S.findItem(session, id);

		if (after && after.card && after.card.id !== cardBefore) {
			localiseLater(id);
			await loadVariants(id);
		}
	}

	// What a picture answer left on the card, to tell whether anyone changed
	// it before the next one (session.js answerSnapshot).
	const snapshot = (item) => S.answerSnapshot(item);
	const sameAs = (before, item) => S.untouchedSince(before, item);

	// A picture answer onto the card: the match, the language a settled card
	// starts in, the scan report, and, behind it, the print in that language
	// and the label row read.
	// The text reader (the OCR engine, js/scan/identify.js warmEngine) loads
	// when a card first needs text, so Scan opens without it; but about a
	// third of cards need it (Eric's 2026-11-18 report), and the first of
	// them waited for the load. Once the first card is on the tray it starts
	// behind it, unless it already has; closing Scan lets it go as before
	// (releaseEngineSoon).
	const TEXT_WARM_MS = 1500;

	function warmTextSoon() {
		if (textWarmTimer || engineStarted()) {
			return;
		}

		textWarmTimer = setTimeout(() => {
			if (alive && !engineStarted()) {
				warmEngine().catch(() => {
					// Started again by the first card that needs it.
				});
			}
		}, TEXT_WARM_MS);
	}

	function showPicture(id, found, {final = true, fullMs = null, indexMs = null, language, ms}) {
		const current = S.findItem(session, id);

		warmTextSoon();

		current.confirmed = false;
		current.timings = {...current.timings, match: ms};

		if (current.report) {
			current.report = {...current.report, match: S.reportOfMatch({...found, candidates: found.card ? [found.card, ...found.candidates.filter((c) => c !== found.card)] : found.candidates, routes: ['picture']}, {fullMs, indexMs, language, ms})};
		}

		scannerChange(id, () => {
			S.applyPicture(session, id, found);
			// A binder page's pocket is not sure of a Japanese or Chinese print
			// its label did not show (session.js doubtPocket).
			S.doubtPocket(session, id);

			if (found.card) {
				S.defaultLanguage(session, id, S.pickedLanguage(session), undefined, {asian: S.pickedAsian(session)});
			}
		});

		tellRead(id, {final});
		localiseLater(id);
		checkLabelLater(id);
	}

	// The card's name and picture in its language's print, read behind the
	// tray (a set record, kept on the phone once read).
	function localiseLater(id) {
		const item = S.findItem(session, id);

		if (!item || !item.card) {
			return;
		}

		const cardId = item.card.id;

		localPrint(item.card, item.language).then((local) => {
			const now = S.findItem(session, id);

			if (alive && now && now.card && now.card.id === cardId && (local || now.card.own)) {
				scannerChange(id, () => S.localisePrint(session, id, cardId, local));
			}
		}).catch(() => {});
	}

	// A card that starts in the last picked language has its label row read
	// in the background (a few small OCR calls), which corrects the language
	// when it clearly names another. Waits a moment, so the tray and the
	// sheet draw first.
	function checkLabelLater(id) {
		const image = cardImages.get(id);
		const item = S.findItem(session, id);

		// A card left with no language because its label row read nothing is
		// read again too: a Trainer or Energy then takes the Western pick.
		const open = item && (item.languageBy === 'default' || (!item.languageBy && !item.language && item.card && item.languageHint === 'non-latin'));

		if (!image || !open) {
			return;
		}

		cardImages.delete(id);

		const pageCardId = item.page && item.card ? item.card.id : null;

		// A binder page's pocket: Already mine waits for this (pageSettling).
		if (item.pageRun) {
			startSettling(id, item.pageRun);
		}

		const steps = async () => {
			// A binder pocket's stage label first (read.js readStage): the only
			// thing on a pocket that tells English from Portuguese.
			// A binder pocket's language from its own text (a review of the
			// scanner, 2026-11-19): its attack text first, which names English
			// against Portuguese on most pockets, then its stage label.
			if (pageCardId) {
				for (const [by, reader] of [['text', readTextLabel], ['stage', readStageLabel]]) {
					const answer = await reader(image).catch(() => null);
					const card = alive && S.findItem(session, id);

					if (!card || (card.card && card.card.id) !== pageCardId) {
						return;
					}

					const languageBefore = card.language;

					scannerChange(id, () => S.applyStage(session, id, answer, undefined, {by}));

					if (S.findItem(session, id).language !== languageBefore) {
						retellOwned(id, {lookAgain: false});
					}

					if (S.findItem(session, id).languageBy === by) {
						await narrowLater(id);

						return;
					}
				}

				const after = S.findItem(session, id);

				// Its label row was read with the card already.
				if (after.read && after.read.language && after.read.language.source === 'label') {
					return;
				}
			}

			let label = null;

			try {
				label = await readLanguageLabel(image);
			}
			catch {
				// No reader on this phone yet: the default stands.
				return;
			}

			const now = alive && S.findItem(session, id);

			if (!now) {
				return;
			}

			// Only a label row with no Latin text needs the category.
			const card = now.card;
			const category = card && !card.category && (!label || !label.code || label.code === 'non-latin') ? await cardCategory(card) : null;

			const later = alive && S.findItem(session, id);

			if (!later || (later.card && later.card.id) !== (card && card.id)) {
				return;
			}

			const languageBefore = later.language;
			const changed = scannerChange(id, () => S.applyLabel(session, id, label, undefined, {asian: S.pickedAsian(session), category, western: S.pickedLanguage(session)}));

			if (changed) {
				const lookAgain = S.needsRematch(S.findItem(session, id));

				if (S.findItem(session, id).language !== languageBefore) {
					retellOwned(id, {lookAgain});
				}

				// Awaited, so Already mine waits for the card it looks up
				// again (endSettling runs after; LABEL_SETTLE_MS still caps it).
				if (lookAgain) {
					await rematchItem(id).catch(() => {});
				}
				else {
					localiseLater(id);
				}
			}
		};

		setTimeout(() => {
			steps().finally(() => endSettling(id));
		}, 300);
	}

	// A language that lives in another catalog (a Japanese match changed to
	// English): look the card up again in that language.
	async function rematchItem(id) {
		const item = S.findItem(session, id);

		if (!item) {
			return;
		}

		if (!item.read && !item.picture) {
			// Added from the search, so there is nothing to look up again: search
			// in the new language. The card it had is no candidate there.
			change(() => {
				item.card = null;
				item.candidates = [];
				item.variants = null;
				item.variantId = null;
				item.finishRaw = null;
				item.confirmed = false;
				item.sure = false;
				item.why = `Search for this card in ${flagLanguageName(item.language)}.`;
			});

			return;
		}

		await matchItem(id);
	}

	async function loadVariants(id) {
		const item = S.findItem(session, id);

		if (!item || !item.card) {
			return;
		}

		const card = item.card;

		try {
			const variants = await cardVariants(card);

			if (alive && S.findItem(session, id)) {
				scannerChange(id, () => S.applyVariants(session, id, card.id, variants, undefined, defaultFinish));
				worthOf(id, {tell: true});
			}
		}
		catch (err) {
			if (alive && S.findItem(session, id)) {
				scannerChange(id, () => S.markWaiting(session, id, 'catalog'));
			}

			if (!(err instanceof WaitingForSignal)) {
				setNote(`A card's finishes did not load. ${err.message}`);
			}
		}
	}

	// A photo picked from the gallery opens its sheet once looked up. A
	// camera scan never opens one by itself, the first of a session
	// included, so scanning flows with no tap between cards (Eric,
	// 2026-10-09, DESIGN.md section 3); a tap on its tile opens it.
	function openIfPicked(id) {
		if (openWhenMatched.delete(id) && !sheet && S.findItem(session, id)) {
			openItem(id);
		}
	}

	// Picks up every card left unfinished: the app closed mid-read, or the
	// signal came back.
	async function resume() {
		for (const item of [...session.items]) {
			if (!alive) {
				return;
			}

			if (!S.findItem(session, item.id) || working.has(item.id)) {
				continue;
			}

			if (item.status === 'reading' || (item.status === 'waiting' && item.waitingFor === 'ocr')) {
				const blob = await draft.loadPhoto(`${item.id}:full`).catch(() => null);

				if (blob) {
					const frame = await blobImage(blob);

					// A binder page's pocket keeps its page guards (no stack) when
					// it is picked up again (review, 2026-11-19).
					await readItem(item.id, frame, item.page ? {page: true} : {});
				}
				else {
					scannerChange(item.id, () => S.markLost(session, item.id));
				}
			}
			else if (item.status === 'matching' || (item.status === 'waiting' && !item.card) || S.needsRematch(item)) {
				await matchItem(item.id);
			}
			// A match made while some sets were out of reach (the name route
			// can answer offline from the lists on the phone) is made again
			// once they can be reached; that also loads its finishes.
			else if (item.partial && !item.confirmed && online()) {
				await matchItem(item.id);
			}
			else if (item.card && item.variants === null) {
				await loadVariants(item.id);
			}
		}
	}

	function onOnline() {
		drawStatus();
		resume().catch(() => {});
		refreshFamily();
	}

	function onOffline() {
		drawStatus();
	}

	// ------------------------------------------------------------ the camera

	// The guide inside the part of the video that shows (camera.js
	// layoutGuide), so its whole outline is on the screen whatever the room
	// above the tray.
	function placeGuide() {
		if (!camera || !video.videoWidth) {
			return;
		}

		const box = stage.getBoundingClientRect();

		if (!box.width || !box.height) {
			return;
		}

		const before = geometry && geometry.capture;

		geometry = {...layoutGuide(camera.frame, box, {top: countBand()}), frame: {...camera.frame}, stage: {height: Math.round(box.height), width: Math.round(box.width)}};

		if (before && ['x', 'y', 'w', 'h'].some((key) => before[key] !== geometry.capture[key])) {
			detector.reframe();
		}

		const {screen: place} = geometry;

		guide.style.left = `${place.x}px`;
		guide.style.top = `${place.y}px`;
		guide.style.width = `${place.w}px`;
		guide.style.height = `${place.h}px`;
		guide.hidden = false;
	}

	// The band at the top of the camera the running count sits in, which the
	// guide stays under (camera.js layoutGuide top): the count's line, 20 px
	// before it first shows, below the safe area, and 2 px to spare. The How
	// and For rows (Eric, 2026-11-19) made the camera 44 px shorter, and a
	// guide centred in it rose under the count.
	function countBand() {
		return stageTop.offsetTop + (runCount.offsetHeight || 20) + 2;
	}

	// The layout for the camera's frame as it is now (a phone turned, or the
	// camera switching resolution, changes it between resizes).
	function currentGeometry() {
		if (camera && video.videoWidth && (!geometry || geometry.frame.width !== video.videoWidth || geometry.frame.height !== video.videoHeight)) {
			placeGuide();
		}

		return geometry;
	}

	// The geometry as the scan report keeps it: where the guide was, the part
	// of the frame captured, and (Eric, 2026-10-09) the card found in the
	// frame (its box as shares of the frame's width and height, its shape,
	// and its turn), the zoom, whether holder mode was on, how long the
	// picture had been still, and how long the shutter waited for a whole
	// card and whether one came.
	function geometryReport(area, how, {card = null, region = null, settleMs = null, shutterFound = null, shutterWaitMs = null} = {}) {
		const rect = (r) => `${Math.round(r.w)} x ${Math.round(r.h)} at ${Math.round(r.x)}, ${Math.round(r.y)}`;
		const share = (value, of) => Math.round((value / of) * 1000) / 1000;
		let found = null;

		if (card) {
			const xs = card.quad.map((p) => p.x);
			const ys = card.quad.map((p) => p.y);

			found = {
				angle: card.angle,
				h: share(Math.max(...ys) - Math.min(...ys), area.frame.height),
				others: card.others.length,
				ratio: card.ratio,
				small: card.small,
				upright: card.upright,
				w: share(Math.max(...xs) - Math.min(...xs), area.frame.width),
				x: share(Math.min(...xs), area.frame.width),
				y: share(Math.min(...ys), area.frame.height),
			};
		}

		return {
			capture: rect(region || area.capture),
			card: found,
			frame: `${area.frame.width} x ${area.frame.height}`,
			guide: rect(area.guide),
			holder,
			// The scanning mode chosen (Auto, Holder, Hand-held: view.js
			// holderChoice), from version 40.
			holderChoice: choice,
			how,
			screen: rect(area.screen),
			settleMs: settleMs === null ? null : Math.round(settleMs),
			shutterFound,
			shutterWaitMs,
			stage: `${area.stage.width} x ${area.stage.height}`,
			zoom: camera && typeof camera.zoom === 'number' ? Math.round(camera.zoom * 100) / 100 : null,
			// The lens the picture came from ("camera2 0, facing back" on
			// Android) and how many rear lenses the phone lists, from version
			// 138 (Eric, 2026-12-03: the A57's pictures were soft).
			lens: camera && camera.lens ? camera.lens.label || null : null,
			lenses: camera && camera.lenses ? camera.lenses.length : null,
		};
	}

	function showCameraOff(err) {
		cameraOff.hidden = false;
		guide.hidden = true;
		shutter.disabled = true;
		cameraOff.replaceChildren(
			h('p', {class: 'scan-card-name', id: 'scan-camera-off-title'}, 'Camera is off'),
			h('p', {class: 'scan-muted'}, err && err.message ? err.message : 'The camera could not start.'),
			h('button', {class: 'scan-button scan-primary', id: 'scan-search-instead', onclick: addBySearch, type: 'button'}, 'Search by name or number'),
			h('button', {class: 'scan-button', id: 'scan-photo-instead', onclick: () => photoInput.click(), type: 'button'}, 'Pick a photo'),
			h('a', {class: 'scan-button', 'data-link': 'check', href: `${BASE}check`, id: 'scan-phone-check'}, 'Run phone check')
		);
	}

	// With no camera, a card can still join the tray from the search.
	function addBySearch() {
		const item = S.addCapture(session);

		item.status = 'ready';
		item.why = 'Search for the card, then pick its language.';
		persist();
		draw();
		openItem(item.id);

		const panel = document.getElementById('scan-search-panel');

		if (panel) {
			panel.hidden = false;
			document.getElementById('scan-search').focus();
		}
	}

	// Turned off by hand until turned on again; leaving the scanner forgets
	// it. Coming back to the app does not open the camera (openCamera).
	let turnedOff = false;

	function turnCameraOff() {
		turnedOff = true;
		stopCamera();
		showBrightness(false);
		stage.classList.add('is-turned-off');
		guide.hidden = true;
		cameraOff.hidden = false;
		cameraOff.replaceChildren(
			h('p', {class: 'scan-card-name', id: 'scan-camera-off-title'}, 'Camera is off'),
			h('p', {class: 'scan-muted'}, 'Your cards are in the tray below. Nothing is taken until you turn it on.'),
			h('button', {class: 'scan-button scan-primary', id: 'scan-camera-on', onclick: turnCameraOn, type: 'button'}, 'Turn the camera on'),
			h('button', {class: 'scan-button', id: 'scan-search-instead', onclick: addBySearch, type: 'button'}, 'Search by name or number')
		);
		document.getElementById('scan-camera-on').focus({preventScroll: true});
		announce('Camera off.');
	}

	async function turnCameraOn() {
		turnedOff = false;
		stage.classList.remove('is-turned-off');
		cameraOff.hidden = true;
		await openCamera();

		if (camera) {
			offButton.focus({preventScroll: true});
			announce('Camera on.');
		}
	}

	async function openCamera() {
		// Already on, or starting: hiding and showing the page during a
		// start must not open the camera twice.
		if (camera || cameraStart || !alive || checkingLenses || turnedOff) {
			return;
		}

		const run = new AbortController();
		let started;

		cameraStart = run;

		try {
			started = await startCamera(video, {lens: storedLens(), signal: run.signal});
		}
		catch (err) {
			if (run.signal.aborted) {
				// Left or hidden while starting: startCamera has stopped the
				// stream it opened.
				return;
			}

			cameraStart = null;

			if (alive) {
				showCameraOff(err instanceof CameraUnavailable ? err : new CameraUnavailable('The camera could not start.', err));
			}

			return;
		}

		cameraStart = null;

		if (!alive || document.hidden) {
			started.stop();

			return;
		}

		camera = started;

		// The lens chosen would not open: forget it, so later opens go
		// straight to the main lens.
		if (started.chosenFailed) {
			rememberLens(null);
		}

		cameraOpenedAt = performance.now();
		sinceOpen.clear();

		cameraOff.hidden = true;
		shutter.disabled = false;
		placeGuide();
		drawCameraControls();

		// The brightness kept for this lens.
		if (camera.exposureRange && storedBrightness(camera.lens && camera.lens.deviceId)) {
			setBrightness(storedBrightness(camera.lens.deviceId));
		}

		drawTip();

		defaultZoom = started.zoom;
		zoomFromHolder = false;

		if (holder) {
			document.getElementById('scan-hint').textContent = 'Drop a card in.';
			applyHolderZoom();
		}

		reframeHolder();
		startLoop();
		requestWakeLock();
		startEngine();
	}

	// The reader starts as the screen opens, and again with the camera if it
	// failed: the picture index (about 1.4 MB, kept by the service worker).
	function startEngine() {
		if (engineState === 'ready' || engineState === 'loading') {
			return;
		}

		engineState = 'loading';
		drawStatus();
		// The picture index only: the OCR engine loads when a card needs text
		// (identify.js), so the screen opens without its download.
		warmPicture().then(() => {
			engineState = 'ready';
			drawStatus();
			// The family's photos of cards the index lacks, matched beside it
			// once their prints are made (js/scan/photo-prints-app.js).
			refreshPhotoPrints();
		}).catch(() => {
			engineState = 'unavailable';
			drawStatus();
		});
	}

	// The camera's own zoom when it started, and whether the zoom now is the
	// holder's (applied from what was remembered, or chosen in holder mode),
	// which Hand-held goes back from.
	let defaultZoom = null;
	let zoomFromHolder = false;

	// Holder mode's remembered zoom, held inside this camera's range, applied
	// when holder mode comes on or the camera starts in it. The picture
	// changed, so the drop detector starts again, as for a chip.
	async function applyHolderZoom() {
		const wanted = storedHolderZoom();
		const running = camera;

		if (wanted === null || !running || !running.zoomRange) {
			return;
		}

		const value = clampZoom(running.zoomRange, wanted);

		zoomFromHolder = true;

		if (Math.abs((running.zoom || 1) - value) < 0.01) {
			return;
		}

		try {
			await running.setZoom(value);
		}
		catch {
			// Zoom stays where it was.
		}

		if (camera === running) {
			drawCameraControls();
			reframeHolder();
		}
	}

	// Hand-held again: the zoom holder mode set goes back to the camera's own,
	// as a hand-held start would have it. A zoom chosen hand-held stays.
	async function releaseHolderZoom() {
		const running = camera;

		if (!zoomFromHolder || !running || !running.zoomRange || defaultZoom === null) {
			return;
		}

		zoomFromHolder = false;

		try {
			await running.setZoom(clampZoom(running.zoomRange, defaultZoom));
		}
		catch {
			// Zoom stays where it was.
		}

		if (camera === running) {
			drawCameraControls();
			reframeHolder();
		}
	}

	function drawCameraControls() {
		torchButton.hidden = !camera.torchSupported;
		// A new lens opens with its torch off (stopping a track turns it off).
		torchButton.setAttribute('aria-pressed', String(Boolean(camera.torch)));
		drawLensButton();
		drawBrightness();
		fitFoot();

		const range = camera.zoomRange;

		if (!range) {
			zoomRow.hidden = true;

			return;
		}

		const steps = zoomSteps(range);

		zoomRow.replaceChildren(...steps.map((value) => h('button', {
			'aria-pressed': String(Math.abs((camera.zoom || 1) - value) < 0.05),
			class: 'scan-chip',
			onclick: async () => {
				try {
					await camera.setZoom(value);

					// Chosen in holder mode, it is the zoom holder mode starts at
					// next time; chosen hand-held, it is not.
					zoomFromHolder = holder;

					if (holder) {
						rememberHolderZoom(value);
					}

					reframeHolder();
				}
				catch {
					// Zoom stays where it was.
				}

				drawCameraControls();
			},
			type: 'button',
		}, `${value}x`)));
		zoomRow.hidden = steps.length < 2;
	}

	async function toggleTorch() {
		try {
			await camera.setTorch(!camera.torch);
		}
		catch {
			setNote('The torch could not be switched.');
		}

		torchButton.setAttribute('aria-pressed', String(Boolean(camera && camera.torch)));
	}

	function stopCamera() {
		// A capture waiting for a sharper look goes in as it is: no look of
		// it comes while the camera is off.
		flushRetry('stopped');
		clearInterval(loop);
		loop = null;

		if (cameraStart) {
			cameraStart.abort();
			cameraStart = null;
		}

		if (camera) {
			camera.stop();
			camera = null;
		}

		// A brightness ask in flight or queued belongs to the camera stopped:
		// the next camera's own (its saved value) must not wait on it.
		brightnessBusy = false;
		brightnessNext = null;
		brightnessAsked = null;
		brightnessRun++;

		geometry = null;

		shutter.disabled = true;

		if (wakeLock) {
			wakeLock.release().catch(() => {});
			wakeLock = null;
		}
	}

	async function requestWakeLock() {
		try {
			wakeLock = navigator.wakeLock ? await navigator.wakeLock.request('screen') : null;
		}
		catch {
			wakeLock = null;
		}
	}

	// ------------------------------------------------------------ holder mode

	// Holder mode (Eric, 2026-10-09, version 36): a card is what changed
	// since the picture was last still (drop.js), so a card is taken when it
	// lands whatever its edges look like, once, and the next one is taken
	// even when it lands on the same spot. Detection goes on while a sheet is
	// open, so cards dropped while one is checked still join the tray.
	//
	// pendingDrop: a drop held for a sharper frame (drop.js sharpEnough):
	// {before, change, until}. lastDrop: the card taken last (drop.js
	// takenCard), forgotten when the zoom changes. sharpRecent: the last few
	// cards' sharpness. retry: a capture taken blurred, waiting for a sharper
	// look of its spot (captureDrop, version 64).
	let pendingDrop = null;
	let retry = null;
	let lastDrop = null;
	let pileCheckedAt = -Infinity;
	let holderView = null;
	const PILE_CHECK_MS = 1000;
	const sharpRecent = [];
	// A small copy of the view as it was before the last drop, for the scan
	// log (the frames a replay needs), redrawn on every still frame.
	const beforeCanvas = document.createElement('canvas');
	const LOG_VIEW_SIDE = 320;

	function holderTick() {
		const laid = currentGeometry();

		if (!laid || !video.videoWidth) {
			// The camera stalled: a capture waiting for a sharper look goes in
			// now, as it is, rather than keep the mode switch and Auto waiting.
			flushRetry('stall');

			return;
		}

		// The part of the frame watched stays where it was when holder mode
		// started (or the zoom changed): the screen laid out again (a tray tile
		// added, a note) moves the part on the screen, and every card would
		// seem to move with it.
		holderView = holderView || laid.view;

		const area = {...laid, view: holderView};

		const view = viewFrame(video, viewCanvas, area.view, FIND_SIDE);

		if (!view) {
			flushRetry('stall');

			return;
		}

		const at = performance.now();
		// The picture a still look is judged against (the base before it), so
		// a blurred capture can tell later whether its spot still differs
		// from it (retryTick).
		const before = dropDetector.base;
		const step = dropDetector.push(view, at);

		pictureStillMs = step.moving ? 0 : step.still;

		if (pendingDrop) {
			const plan = planDrop(pendingDrop.change, view, area);

			if (plan.skip || step.moving || at >= pendingDrop.until || sharpEnough(plan.sharpness, sharpRecent)) {
				const held = pendingDrop;

				pendingDrop = null;

				if (!plan.skip) {
					captureDrop(held.change, plan, {...held.step, heldMs: Math.round(at - held.at)}, area, contentCheck(plan, plan.fine, lastDrop), held.before);
				}
			}

			return;
		}

		if (retryTick(step, view, area, at)) {
			return;
		}

		if (!step.change) {
			return;
		}

		// A disturbance like a drop's before this still picture, a moment
		// after the last card was taken: the same card found after it is a
		// second copy dropped in, or a hand that passed, and is asked about
		// (askRepeat); after a smaller one (the last card nudged) or a card
		// settling, nothing is.
		const disturbed = asksRepeat(step.burst, lastDrop);

		if (!step.drop) {
			// What changed is no card's shape, but after a disturbance the card
			// on top may still be a new one: a card landing on the very spot of
			// the last, with its layout and colours, changes too few cells
			// (Eric, 2026-10-16). Its picture tells.
			const fine = step.burst && ['none', 'small', 'shape'].includes(step.change.kind) ? viewFrame(video, fineCanvas, area.view, FIND_SIDE_CAPTURE) : null;
			const content = fine ? contentAt(lastDrop, fine) : null;

			if (content && content.verdict === 'new') {
				const plan = planSpot(view, fine);

				setPile(false);
				captureDrop(step.change, plan, step, area, {...contentCheck(plan, fine, null), distance: content.distance, verdict: 'new on the same spot'}, before, {byPicture: true});

				return;
			}

			if (content && content.verdict === 'same' && disturbed) {
				sameCardAgain(step, area, content);
			}
			else if (step.change.kind !== 'none') {
				logSkipped(step.change.kind, step, area, content);
			}
			else if (!step.burst && lastDrop && lastDrop.quad && !lastDrop.fresh && !retry) {
				// The first still look after a card is taken prints it again
				// where it lies: the print taken with it may come from a frame
				// a moment before it settled. Not while a blurred capture waits:
				// what blurred it may lie over that card still.
				const fineNow = viewFrame(video, fineCanvas, area.view, FIND_SIDE_CAPTURE);

				lastDrop.fresh = true;

				if (fineNow) {
					lastDrop.print = printOf(fineNow.grey, fineNow.width, fineNow.height, lastDrop.quad.map(toView(fineNow)));
					lastDrop.thumb = thumbAt(fineNow, lastDrop.quad);
				}
			}

			// A still picture with nothing new: the last drop's frame for the
			// log is this one, and once a second the pile is checked for a card
			// running off the frame (a hint only).
			keepBeforeView(area);

			if (at - pileCheckedAt >= PILE_CHECK_MS) {
				pileCheckedAt = at;

				const found = findCard(view.grey, view.width, view.height);

				setPile(Boolean(found.touching && !found.quad));
			}

			return;
		}

		const plan = planDrop(step.change, view, area);

		if (plan.skip) {
			if (plan.skip === 'off the frame') {
				setPile(true);
			}

			logSkipped(plan.skip, step, area);
			keepBeforeView(area);

			return;
		}

		setPile(false);

		// A new card means a new picture (Eric, 2026-10-16): the card where
		// the change is, printed, against the last card taken. The same
		// picture is the last card, nudged (nothing) or dropped again after a
		// disturbance (asked); anything else is a new card, even on the very
		// same spot.
		const content = contentCheck(plan, plan.fine, lastDrop);

		if (content.verdict === 'same') {
			// The last card where it lies now (nudged), for the next check.
			lastDrop.print = content.match.print;
			lastDrop.quad = content.match.quad;

			if (disturbed) {
				sameCardAgain(step, area, content);
			}
			else {
				logSkipped('same card', step, area, content);
			}

			keepBeforeView(area);

			return;
		}

		if (!sharpEnough(plan.sharpness, sharpRecent)) {
			pendingDrop = {at, before, change: step.change, step, until: at + SHARP_WAIT_MS};

			return;
		}

		captureDrop(step.change, plan, step, area, content, before);
	}

	// ------------------------------------------------------------ a blurred capture

	// Never lose a card (Eric, 2026-11-06, version 64): every drop the loop
	// above decides to take comes here. Its card's focus on the finer view
	// (drop.js captureFocus) decides: sharp, it is taken at once, as before;
	// out of focus (a card still sliding, the next card in a hand near the
	// lens over it), its frame is grabbed and kept, and it waits up to
	// drop.js RETRY_MS for a sharper still look of its spot (retryTick). The
	// loop itself is unchanged: the base still moves on every still look, so
	// a card that lands meanwhile is still seen. A drop on the same spot
	// while it waits is the same card, looked at again: taken when sharp,
	// logged when still blurred. A drop elsewhere adds the waiting one first,
	// as it is. Every way out adds the card or logs why not (resolveRetry,
	// flushRetry).
	//
	// before: the base the drop was judged against (drop.js
	// createDropDetector base), for telling later whether the spot still
	// differs from it. byPicture: the drop was told by its picture alone, on
	// the very spot of the last card (contentAt).
	function captureDrop(change, plan, step, area, content, before, {byPicture = false} = {}) {
		const fine = plan.fine;
		// The outline the capture cuts first, and the card where it changed
		// (frame pixels).
		const quads = [planQuads(plan, fine, 1)[0].map(fromView(fine)), plan.card.corners];
		const focus = captureFocus(fine, quads.map((quad) => quad.map(toView(fine))));
		const planned = {...plan, focus};
		const box = boxOf(plan.card.corners);

		if (retry) {
			// A card-shaped change on the waiting card's spot: the waiting card
			// seen again (settled, or a hand over it moved), or another card
			// dropped on it.
			const held = retry;
			const spot = sameSpot(box, held.box) ? spotVerdict({fell: disturbedBy(step.burst), landed: true, print: nearestPrint(planned, fine, held), same: sameCardThere(held.thumb, thumbAt(fine, held.quads[0])), sharp: !focus.why, waiting: held.content.print}) : null;

			if (spot === 'settled') {
				// Sharp, and the waiting card: its sharp look is the card.
				endRetry();
				discardFrame(held.grabbed);
				takeDrop(change, planned, {...step, retry: retryReport(held, 'retaken', performance.now(), {focus})}, area, content);

				return;
			}

			if (spot === 'second copy') {
				// A second copy of the same card dropped on it (two Fire
				// Energies): the waiting card goes in, and the repeat bar asks
				// about the second, as for any repeat (version 40).
				secondCopy(flushRetry('same card dropped on it'), change, planned, step, area, content);

				return;
			}

			if (spot === 'waiting') {
				// Still out of focus, and the waiting card (a hand over it
				// moving slowly): one more look at it, logged, and it waits on.
				held.folded++;
				logSkipped('blurred, waiting', step, area, content);

				return;
			}

			// Another card, elsewhere or dropped on the waiting one: the
			// waiting one goes in first, marked to check, and this one is its
			// own.
			flushRetry('next card');
		}

		if (!focus.why) {
			// Sharp where a blurred capture was just added (a hand held over
			// the spot for longer than RETRY_MS): the card under the hand.
			const flushed = lastDrop && lastDrop.flushed && lastDrop.quad && sameSpot(box, boxOf(lastDrop.quad)) ? lastDrop : null;
			const under = flushed && flushed.over ? contentCheck(planned, fine, flushed.over) : null;

			if (under && under.verdict === 'same') {
				// The card before, again: a repeat, not a new card.
				const over = flushed.over;

				lastDrop = {...over, print: under.match.print, quad: under.match.quad};
				logRepeat(change, planned, step, area, under, over, null);

				return;
			}

			const replaced = flushed && flushed.item && flushed.thumb && sameCardThere(flushed.thumb, thumbAt(fine, flushed.quad)) ? S.findItem(session, flushed.item) : null;

			if (replaced && !replaced.confirmed) {
				// The blurred look added a moment ago shows again, sharp: it was
				// this card under the hand. Its sharp look takes its place, so
				// the card is in the tray once.
				remove(replaced.id, {kind: 'dropped', why: 'retaken sharp'});
				takeDrop(change, planned, {...step, retry: {replaced: replaced.id, verdict: 'retaken after adding'}}, area, content);

				return;
			}

			takeDrop(change, planned, step, area, content);

			return;
		}

		const at = performance.now();
		const prev = lastDrop;

		scanStats.retries++;
		capturing++;
		retry = {
			area,
			at,
			before,
			best: focus.blur,
			box,
			byPicture,
			change,
			content,
			folded: 0,
			grabbed: takeFrame(plan.region).catch(() => null).finally(() => {
				capturing--;
			}),
			landed: false,
			looks: 0,
			plan: planned,
			prev,
			quads,
			step,
			// The picture taken, for telling later whether a sharp look of the
			// spot shows the same card (drop.js revealedIn)...
			thumb: thumbAt(fine, quads[0]),
			// ...and whether all it shows sharp is the card before: a hand's
			// card out of focus over it, not a card (flushRetry).
			underPrev: Boolean(prev && prev.thumb && prev.quad) && revealedIn(thumbAt(fine, prev.quad), prev.thumb),
			// At most RETRY_CAP_MS while the frame is taken; set again once
			// it is in hand, below.
			until: retryUntil(at),
		};

		// The wait counts from the frame in hand: a slow grab (pixels read on
		// the main thread) must not use it up before any look of the spot,
		// nor run it out while the frame is still being read (a grab longer
		// than RETRY_MS added the card at once, after a single look).
		const waiting = retry;

		waiting.grabbed.then(() => {
			if (retry === waiting) {
				waiting.until = retryUntil(at, performance.now());
			}
		});
	}

	// Each look of the frame loop while a blurred capture waits: a still look
	// judges its spot (drop.js retryVerdict). Returns true when the look was
	// the waiting card's and the loop has nothing more to do with it (a card
	// that landed elsewhere in the same look is still judged by the loop).
	function retryTick(step, view, area, at) {
		if (!retry) {
			return false;
		}

		const fine = step.change ? viewFrame(video, fineCanvas, area.view, FIND_SIDE_CAPTURE) : null;

		if (fine) {
			const held = retry;
			const spotBox = boxOf(held.quads[1].map(toView(view)));
			const focus = captureFocus(fine, held.quads.map((quad) => quad.map(toView(fine))));
			const stir = regionStir(dropDetector.base, held.before, spotBox);

			// A card-shaped change on the spot since the capture (a drop there,
			// or a new picture on the very spot of the card before): a sharp
			// look of it may be another card that landed there (landedOn).
			if (step.drop && sameSpot(boxOf(step.change.corners), spotBox)) {
				held.landed = true;
			}
			else if (step.burst && ['none', 'small', 'shape'].includes(step.change.kind) && held.prev && held.prev.quad && sameSpot(boxOf(held.prev.quad.map(toView(view))), spotBox)) {
				const there = contentAt(held.prev, fine);

				held.landed = held.landed || Boolean(there && there.verdict === 'new');
			}

			let plan = null;
			let content = null;

			if (!focus.why) {
				const found = findCard(fine.grey, fine.width, fine.height);

				plan = {...planCapture(held.quads[1], [], view, fine, found, {frame: camera.frame, sharpBox: spotBox}), fine, focus};
				content = contentCheck(plan, fine, held.prev);
			}

			held.looks++;
			held.best = Math.min(held.best, focus.blur);

			const verdict = retryVerdict({byPicture: held.byPicture, content, focus, stir});

			// Sharp, and not the waiting card: another card on the spot, or
			// something the capture held that left (landedOn, landed or not).
			const other = verdict === 'sharp' && landedOn({landed: true, print: nearestPrint(plan, fine, held), same: sameCardThere(held.thumb, thumbAt(fine, held.quads[0])), waiting: held.content.print});

			if (other && !held.landed) {
				// Sharp now, but not the waiting card, and no card landed on its
				// spot: what the capture held (a hand's card out of focus) left.
				// The capture goes in by flushRetry's rules (over the card before,
				// a repeat; else marked), and the loop judges this look.
				flushRetry('left the spot');

				return false;
			}

			if (other) {
				// Another card landed on the waiting one: never lose it. The
				// waiting capture goes in first, marked to check, then this
				// look is the new card's own, cut from its own change when it
				// landed in this look, and judged against the waiting one.
				flushRetry('next card');

				const dropped = step.drop && sameSpot(boxOf(step.change.corners), spotBox) ? planDrop(step.change, view, area) : null;
				const own = dropped && !dropped.skip ? {...dropped, focus: captureFocus(dropped.fine, [planQuads(dropped, dropped.fine, 1)[0]])} : plan;

				takeDrop(dropped && !dropped.skip ? step.change : held.change, own, step, area, contentCheck(own, own.fine, lastDrop));

				return !(step.drop && !sameSpot(boxOf(step.change.corners), spotBox));
			}

			if (verdict) {
				resolveRetry(verdict, plan, content, area, at, {focus, stir});

				return !(step.drop && !sameSpot(boxOf(step.change.corners), spotBox));
			}
		}

		if (at >= retry.until) {
			flushRetry('time');
		}

		return false;
	}

	// The spot of a blurred capture judged: 'sharp' takes this look,
	// 'repeat' logs the card taken before seen again (the repeat bar asks
	// after a disturbance like a drop's, as for any repeat), 'gone' logs a
	// spot that shows nothing new.
	function resolveRetry(verdict, plan, content, area, at, measured) {
		const held = endRetry();
		const report = retryReport(held, verdict, at, measured);

		discardFrame(held.grabbed);

		if (verdict === 'sharp') {
			takeDrop(held.change, plan, {...held.step, retry: report}, area, content);

			return;
		}

		if (verdict === 'repeat') {
			// The card before, where it lies now, for the next check.
			if (held.prev && content.match) {
				held.prev.print = content.match.print;
				held.prev.quad = content.match.quad;
			}

			logRepeat(held.change, held.plan, held.step, area, content, held.prev, report);

			return;
		}

		logViews(scanLog.logEvent({at: new Date().toISOString(), drop: {...dropReport(held.change, held.plan, held.step, held.content), retry: report}, how: 'holder', why: 'blurred, nothing left'}), area).catch(() => {});
	}

	// The card taken before seen again where a capture was: logged as a
	// repeat and never added. After a disturbance like a drop's the repeat
	// bar asks (Add a copy), as for any repeat, so a real second copy is one
	// tap away.
	function logRepeat(change, plan, step, area, content, prev, report) {
		const id = scanLog.logEvent({at: new Date().toISOString(), drop: {...dropReport(change, plan, step, content), retry: report}, how: 'holder', outcome: null, why: 'repeat'});

		logViews(id, area).catch(() => {});

		if (asksRepeat(step.burst, prev) && prev && prev.item && S.findItem(session, prev.item)) {
			buzz(BUZZ_CAPTURE);
			askRepeat(id, prev.item);
		}
		else {
			outcomeOf(id, {kind: 'skipped', why: 'repeat'});
		}
	}

	// Of a look's candidate outlines (plan quads, the outlines found first),
	// the print closest to the waiting capture's, where it lay: a card
	// landing half over another changes an L of the view, whose own
	// rectangle is no card's outline, so its first quad would print apart
	// from the same card.
	function nearestPrint(plan, fine, held) {
		const near = contentCheck(plan, fine, {print: held.content.print, quad: held.content.quad});

		return near.match ? near.match.print : near.print;
	}

	// The waiting capture joins the tray as it was taken: no sharper look
	// came in time (reason 'time'), another card landed elsewhere or on it
	// ('next card', 'same card dropped on it'), the zoom changed or the
	// camera restarted ('reframe'), the shutter was pressed ('shutter'), Log
	// it or Done was tapped ('log it'), the camera stopped or stalled
	// ('stopped', 'stall'), or the scanner closed ('left'). Never added
	// silently (Eric, 2026-11-06): after a wait that ran out it is marked to
	// check when its match is not sure (a basic Energy reads soft), and for
	// any other reason, or when it reads as soft as a card held in a hand
	// (HAND_BLUR), it is marked however sure (session.js check). One whose
	// only sharp part is the card taken before (a hand's card out of focus
	// over it) is logged as a repeat instead; after a wait that ran out,
	// only when it reads as a hand's (a soft card of its own lying half on
	// the card before is added). Resolves with the tray card's id, or null.
	function flushRetry(reason) {
		const held = endRetry();

		if (!held) {
			return Promise.resolve(null);
		}

		const at = performance.now();
		// A card held out of focus near the lens rather than one lying in
		// the box (HAND_BLUR): never added without a mark, whatever the reason.
		const hand = held.plan.focus.blur > HAND_BLUR;

		if (held.underPrev && (reason !== 'time' || hand)) {
			discardFrame(held.grabbed);
			logRepeat(held.change, held.plan, held.step, held.area, held.content, held.prev, retryReport(held, 'repeat', at, {reason}));

			return Promise.resolve(null);
		}

		return takeDrop(held.change, held.plan, {...held.step, retry: retryReport(held, 'kept blurred', at, {reason})}, held.area, held.content, {blurred: true, check: reason !== 'time' || hand, grabbed: held.grabbed, over: held.prev, thumb: held.thumb}).catch(() => null);
	}

	// A second copy of the waiting card dropped on it (the same picture,
	// after a fall like a drop's): logged as the same card again, and once
	// the waiting card is in the tray (added: a promise of its id), the
	// repeat bar asks (Add a copy), as sameCardAgain does.
	function secondCopy(added, change, plan, step, area, content) {
		const id = scanLog.logEvent({at: new Date().toISOString(), drop: dropReport(change, plan, step, content), how: 'holder', outcome: null, why: 'same card again'});

		logViews(id, area).catch(() => {});
		added.then((item) => {
			if (item && S.findItem(session, item)) {
				buzz(BUZZ_CAPTURE);
				askRepeat(id, item);
			}
			else {
				outcomeOf(id, {kind: 'skipped', why: 'same card again'});
			}
		});
	}

	function endRetry() {
		const held = retry;

		retry = null;

		return held;
	}

	// A kept frame no longer needed: the camera's frame it holds is let go.
	function discardFrame(grabbed) {
		grabbed.then((got) => {
			const frame = got && got.frame;

			if (frame && frame.bitmap && frame.bitmap.close) {
				frame.bitmap.close();
			}
		}).catch(() => {});
	}

	// What the scan log keeps of a blurred capture's wait: how it ended
	// (verdict), how long it waited and over how many still looks, the
	// drops on its spot meanwhile, its focus when taken and its best since,
	// and what the last look measured.
	const roundTo = (value, places = 2) => (typeof value === 'number' ? Math.round(value * 10 ** places) / 10 ** places : null);

	function retryReport(held, verdict, at, {focus = null, reason = null, stir = null} = {}) {
		return {
			best: roundTo(held.best),
			blur: roundTo(held.plan.focus.blur),
			landed: Boolean(held.landed),
			folded: held.folded,
			looks: held.looks,
			ms: Math.round(at - held.at),
			now: focus ? {blur: roundTo(focus.blur), stir: roundTo(stir, 3), texture: roundTo(focus.texture)} : null,
			reason,
			texture: roundTo(held.plan.focus.texture),
			verdict,
			why: held.plan.focus.why,
		};
	}

	// The capture for a drop (drop.js dropCapture), with the card outlines
	// found on the finer copy of the view, which the plan keeps (fine) for
	// the content check.
	function planDrop(change, view, area) {
		const fine = viewFrame(video, fineCanvas, area.view, FIND_SIDE_CAPTURE);
		const found = fine ? findCard(fine.grey, fine.width, fine.height) : null;

		return {...dropCapture(change, view, fine || view, found, {frame: camera.frame, last: lastDrop}), fine: fine || view};
	}

	// The capture of a new card lying where the last one lay (lastDrop.quad,
	// frame pixels), with the outlines found over it.
	function planSpot(view, fine) {
		const found = findCard(fine.grey, fine.width, fine.height);

		return {...planCapture(lastDrop.quad, [], view, fine, found, {frame: camera.frame, sharpBox: boxOf(lastDrop.quad.map(toView(view)))}), fine};
	}

	// The last card's picture again after a disturbance: a second copy
	// dropped in on it, or a hand that passed over the pile. Nothing is
	// taken; the repeat bar asks (Add a copy adds one to the last card's
	// tile), as it does in hand-held scanning, and the scan log keeps it.
	function sameCardAgain(step, area, content) {
		const id = scanLog.logEvent({at: new Date().toISOString(), drop: dropReport(step.change, null, step, content), how: 'holder', outcome: null, why: 'same card again'});

		logViews(id, area).catch(() => {});

		if (lastDrop && lastDrop.item && S.findItem(session, lastDrop.item)) {
			buzz(BUZZ_CAPTURE);
			askRepeat(id, lastDrop.item);
		}
		else {
			outcomeOf(id, {kind: 'skipped', why: 'same card again'});
		}
	}

	function drawTip() {
		tip.hidden = !holder || tipDismissed();
	}

	function setPile(on) {
		if (on !== pileHigh) {
			pileHigh = on;
			guide.classList.toggle('is-pile', on);
			document.getElementById('scan-hint').textContent = on ? 'Pile too high: empty the box.' : 'Drop a card in.';

			if (on) {
				announce('Pile too high: empty the box.');
			}
		}
	}

	function keepBeforeView(area) {
		if (!scanLog.recording() || !scanLog.picturesOn()) {
			return;
		}

		const scale = Math.min(1, LOG_VIEW_SIDE / Math.max(area.view.w, area.view.h));

		beforeCanvas.width = Math.max(1, Math.round(area.view.w * scale));
		beforeCanvas.height = Math.max(1, Math.round(area.view.h * scale));
		beforeCanvas.getContext('2d').drawImage(video, area.view.x, area.view.y, area.view.w, area.view.h, 0, 0, beforeCanvas.width, beforeCanvas.height);
	}

	// The view now and the view before the drop, as small JPEGs for the scan
	// log, so lab/holder/replay-log.mjs can replay the drop from a log. Both
	// are taken at once (toBlob copies the canvas as it is called), so a
	// still frame redrawing the view before meanwhile changes nothing. id:
	// the entry, or a promise of it (a skipped drop's, log.js logEvent).
	function logViews(id, area) {
		if (!scanLog.recording() || !scanLog.picturesOn() || !beforeCanvas.width) {
			return Promise.resolve();
		}

		const after = document.createElement('canvas');

		after.width = beforeCanvas.width;
		after.height = beforeCanvas.height;
		after.getContext('2d').drawImage(video, area.view.x, area.view.y, area.view.w, area.view.h, 0, 0, after.width, after.height);

		const blob = (canvas) => new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.7));

		return Promise.all([id, blob(beforeCanvas), blob(after)]).then(([entry, before, now]) => (entry ? scanLog.saveViews(entry, {after: now, before}) : null));
	}

	// What the scan log keeps of a drop. content: the content check
	// (drop.js contentCheck or contentAt), whose distance from the last
	// card's print and verdict it keeps; disturbed whether the picture moved
	// as a drop makes it (drop.js disturbedBy).
	const dropReport = (change, plan, step, content = null) => ({
		agree: plan ? plan.agree : null,
		blob: change ? Math.round((change.blob || 0) * 1000) / 1000 : null,
		cover: change && change.cover !== undefined ? Math.round(change.cover * 100) / 100 : null,
		disturbed: disturbedBy(step.burst),
		// The card's focus on the finer view (drop.js captureFocus), and a
		// blurred capture's wait (retryReport), from version 64.
		focus: plan && plan.focus ? {blur: Math.round(plan.focus.blur * 100) / 100, texture: Math.round(plan.focus.texture * 100) / 100, why: plan.focus.why} : null,
		heldMs: step.heldMs ?? null,
		kind: change ? change.kind : null,
		motionFrames: step.burst ? step.burst.frames : null,
		motionPeak: step.burst ? Math.round(step.burst.peak * 10) / 10 : null,
		movingMs: step.burst ? Math.round(performance.now() - step.burst.start - step.still) : null,
		print: content && typeof content.distance === 'number' ? content.distance : null,
		printVerdict: content ? content.verdict : null,
		retry: step.retry || null,
		share: change ? Math.round(change.share * 1000) / 1000 : null,
		sharpness: plan ? plan.sharpness : null,
		stillFrames: step.stillFrames ?? null,
		stillMs: Math.round(step.still),
	});

	// A drop the detector saw that took nothing: why, in the scan log, with
	// the views before and after it, as a drop taken keeps them (Eric's v38
	// log: a real drop skipped as "moved" left nothing to replay it from).
	function logSkipped(why, step, area, content = null) {
		const id = scanLog.logEvent({at: new Date().toISOString(), drop: dropReport(step.change, null, step, content), how: 'holder', why});

		logViews(id, area).catch(() => {});
	}

	// Takes the card a drop brought: a tile at once, the picture matched off
	// the frame loop. content: its content check, whose print the next
	// card is checked against.
	// blurred: added as taken blurred, to check (flushRetry); grabbed: its
	// frame, grabbed when it was taken (a promise of takeFrame's answer);
	// over: the card taken before a blurred one, which a sharp look of the
	// same spot may show again (captureDrop); check: marked to check however
	// sure (session.js check); thumb: the blurred capture's picture, for
	// telling a sharp look of the same card later (captureDrop). Resolves
	// with the tray card's id.
	async function takeDrop(change, plan, step, area, content, {blurred = false, check = false, grabbed: kept = null, over = null, thumb = null} = {}) {
		sharpRecent.push(plan.sharpness);

		if (sharpRecent.length > 5) {
			sharpRecent.shift();
		}

		// The card taken, at once, so the next look checks against it; its
		// tray card once added.
		// On the very place of the card before: its picture match is checked
		// against that card's too (readItemNow askIfSame).
		const overLast = Boolean(lastDrop && lastDrop.quad && sameSpot(boxOf(plan.card.corners), boxOf(lastDrop.quad)));
		const taken = {...takenCard(lastDrop, plan.card), at: performance.now(), flushed: blurred, fresh: false, item: null, over: blurred ? over : null, print: content.print, quad: content.quad, thumb: blurred ? thumb : (plan.fine ? thumbAt(plan.fine, content.quad) : null)};

		lastDrop = taken;
		capturing++;

		let grabbed;

		try {
			grabbed = (kept && await kept) || await takeFrame(plan.region);
		}
		finally {
			capturing--;
		}

		const {captureMs, frame} = grabbed;

		scanStats.captures++;
		flash();
		noteText = null;

		if (discarded) {
			discarded = null;
			draft.prunePhotos(keptPhotoIds()).catch(() => {});
		}

		const item = S.addCapture(session);

		if (blurred) {
			item.blurred = true;
		}

		if (check) {
			item.check = true;
		}

		taken.item = item.id;
		toBuzz.add(item.id);
		sinceOpen.add(item.id);
		scanLog.startEntry(item.id, {at: item.captured_at, how: 'auto', phone: deviceInfo(), source: 'camera'});
		logViews(item.id, area).catch(() => {});
		persist();
		draw();

		const fullSaved = keepFull(item.id, frame);
		// The card as the change found it, in the scan log's terms (the
		// outlines found over it are the others).
		// A card told by its picture on the very spot of the last (contentAt)
		// comes with a change that has no rectangle: its box stands in.
		const rect = change && change.rect ? change.rect : {angle: 0, ...boxOf(plan.card.corners)};
		const card = {angle: rect.angle, others: plan.quads.slice(1), quad: plan.card.corners, ratio: Math.round((Math.min(rect.w, rect.h) / Math.max(rect.w, rect.h, 1)) * 1000) / 1000, small: false, upright: rect.h >= rect.w};
		const geometry = {...geometryReport(area, 'auto', {card, region: plan.region, settleMs: Math.round(step.still)}), drop: dropReport(change, plan, step, content)};

		readItem(item.id, frame, {askIfSame: overLast, auto: true, captureMs, dropped: true, fullSaved, geometry, quads: plan.quads});

		return item.id;
	}

	// The zoom changed, or the camera restarted: the drop detector starts
	// again from the next still picture, and the last card's size is
	// forgotten.
	function reframeHolder() {
		flushRetry('reframe');
		dropDetector.reframe();
		holderView = null;
		pendingDrop = null;
		lastDrop = null;
		sharpRecent.length = 0;
	}

	function startLoop() {
		clearInterval(loop);
		loop = setInterval(() => {
			if (!camera || document.hidden || shutterBusy || pageBusy) {
				return;
			}

			// Nothing new is taken behind an open sheet (Eric, 2026-12-24), in
			// holder mode either; a card already seen is still finished.
			if (sheet && !(holder && (pendingDrop || retry))) {
				return;
			}

			if (holder) {
				holderTick();
				stanceTick();

				return;
			}

			const now = look();

			if (!now) {
				return;
			}

			const {seen} = now;
			const from = now.card ? now.card.box : 'guide';

			// The thumbnail moved to another part of the frame: the next one is
			// not compared with this one as a jump.
			if (from !== thumbFrom) {
				detector.reframe();
				thumbFrom = from;
			}

			// How long the picture has been still, for the scan log and Auto.
			const step = holderDetector.push(now.view.grey, now.view.width, now.view.height, {card: whole(now), touching: now.touching}, performance.now());

			pictureStillMs = step.settleMs;

			document.getElementById('scan-hint').textContent = seen.glare && seen.present ? 'Tilt to cut the glare.' : seen.small ? 'Move closer.' : 'Card inside the frame. Hold still.';
			guide.classList.toggle('is-seen', seen.present);

			if (detector.push(now.shot.grey, seen)) {
				capture('auto', {looked: now, settleMs: step.settleMs});
			}
			else {
				checkPrint(now, step);
			}

			stanceTick();
		}, FRAME_MS);
	}

	// Hand-held, a new card means a new picture too (Eric, 2026-10-16): once
	// a card is taken, the card held still is printed every PRINT_EVERY looks
	// (drop.js printOf, on the frame loop's small copy) and compared with the
	// one taken; a picture NEW_PRINT or farther from it twice in a row re-arms
	// auto capture, however close the two cards are in the coarse copy
	// (steady.js CHANGED: two cards of one set laid in the same place often
	// differ by less). heldPrint: the card's print on the first steady look
	// after the last capture.
	const PRINT_EVERY = 2;
	const PRINT_STILL_MS = 250;
	let heldPrint = null;
	let printLooks = 0;
	let newPrints = 0;

	const printLook = (now) => (now && now.card ? printOf(now.view.grey, now.view.width, now.view.height, now.card.quad.map(toView(now.view))) : null);

	function checkPrint(now, step) {
		if (detector.state !== 'cooldown' || !whole(now) || step.settleMs < PRINT_STILL_MS) {
			newPrints = 0;

			return;
		}

		if (!heldPrint) {
			heldPrint = printLook(now);

			return;
		}

		printLooks++;

		if (printLooks % PRINT_EVERY) {
			return;
		}

		newPrints = printDistance(printLook(now), heldPrint) >= NEW_PRINT ? newPrints + 1 : 0;

		if (newPrints >= 2) {
			newPrints = 0;
			detector.rearm();
		}
	}

	// The chip's words and state.
	function drawHolderSwitch() {
		const next = HOLDER_CHOICES[(HOLDER_CHOICES.indexOf(choice) + 1) % HOLDER_CHOICES.length];

		holderSwitch.textContent = holderLabel(holder, choice);
		fitFoot();
		holderSwitch.dataset.choice = choice;
		holderSwitch.dataset.holder = holder ? 'on' : 'off';
		holderSwitch.setAttribute('aria-label', `Scanning mode: ${CHOICE_WORDS[choice]}${choice === 'auto' ? `, now ${holder ? 'holder mode' : 'hand-held'}` : ''}. Tap for ${CHOICE_WORDS[next]}.`);
	}

	// The choice made on the chip: Auto, Holder, or Hand-held. Auto keeps the
	// mode in use until the phone's motion says otherwise.
	function chooseHolder(next) {
		choice = next;
		rememberHolder(next);
		stance.reset();
		askMotionPermission();

		if (next === 'auto') {
			drawHolderSwitch();
			announce(`Scanning mode: Auto. Holder mode comes on by itself once the phone lies still in a stand, and goes off when you pick it up. ${holder ? 'Holder mode now.' : 'Hand-held now.'}`);
		}
		else {
			setHolder(next === 'holder');
		}

		logMode(`${CHOICE_WORDS[next].toLowerCase()} chosen`, null);
	}

	// Each switch of the mode and why, in the scan log: how 'mode', why
	// what switched it, evidence the numbers it went by (steady.js
	// createStance).
	function logMode(why, evidence) {
		scanLog.logEvent({at: new Date().toISOString(), evidence, how: 'mode', mode: holder ? 'holder' : 'hand', outcome: {at: new Date().toISOString(), kind: 'mode'}, why});
	}

	// The phone's motion, for Auto (steady.js createStance).
	function onMotion(event) {
		stance.sample({accel: event.acceleration || null, at: performance.now(), gravity: event.accelerationIncludingGravity || null, rotation: event.rotationRate || null});
	}

	// iOS gives the motion sensors only once asked, from a tap: the first tap
	// on the scanner asks, when Auto is chosen.
	let motionAsked = false;

	function askMotionPermission() {
		const ask = typeof DeviceMotionEvent !== 'undefined' && typeof DeviceMotionEvent.requestPermission === 'function' ? DeviceMotionEvent.requestPermission : null;

		if (!ask || motionAsked || choice !== 'auto') {
			return;
		}

		motionAsked = true;
		ask.call(DeviceMotionEvent).catch(() => {});
	}

	// Auto: each look of the frame loop asks the stance detector whether to
	// switch, never while a picture is being taken or matched.
	function stanceTick() {
		if (choice !== 'auto') {
			return;
		}

		const busy = shutterBusy || capturing > 0 || picturing > 0 || Boolean(pendingDrop) || Boolean(retry);
		const {evidence, switchTo} = stance.decide({at: performance.now(), busy, holder, pictureStillMs});

		if (switchTo && (switchTo === 'holder') !== holder) {
			setHolder(switchTo === 'holder', {auto: true, evidence});
		}
	}

	// Holder mode on or off (the chip at the foot of the camera, or Auto).
	// auto: switched by Auto, with the evidence, which the scan log keeps;
	// the choice is not changed.
	function setHolder(on, {auto = false, evidence = null} = {}) {
		holder = on;

		if (!auto) {
			choice = on ? 'holder' : 'hand';
			rememberHolder(choice);
		}
		else {
			logMode(on ? 'holder (auto)' : 'hand-held (auto)', evidence);
		}

		drawHolderSwitch();
		pictureStillMs = 0;
		holderDetector.reframe();
		reframeHolder();
		setPile(false);
		guide.classList.remove('is-seen');
		document.getElementById('scan-hint').textContent = on ? 'Drop a card in.' : 'Card inside the frame. Hold still.';
		drawTip();

		if (on) {
			applyHolderZoom();
		}
		else {
			releaseHolderZoom();
		}

		announce(auto
			? (on ? 'Holder mode on by itself: the phone is still. Each card dropped under it is taken once it settles.' : 'Hand-held by itself: the phone was picked up.')
			: (on ? 'Holder mode on: each card dropped under the phone is taken once it settles.' : 'Holder mode off.'));
	}

	function onVisibility() {
		if (document.hidden) {
			stopCamera();
		}
		else if (alive && !camera) {
			openCamera();
		}
	}

	// The brightness button and strip, for the camera open: hidden with no
	// exposure compensation, the slider on the camera's range and steps.
	function drawBrightness() {
		const range = camera && camera.exposureRange;

		brightnessButton.hidden = !range;

		if (!range) {
			showBrightness(false);

			return;
		}

		brightnessSlider.min = String(range.min);
		brightnessSlider.max = String(range.max);
		brightnessSlider.step = range.step ? String(range.step) : 'any';
		brightnessSlider.value = String(camera.exposure);
		brightnessValue.textContent = `${exposureText(camera.exposure)} EV`;
		brightnessButton.classList.toggle('is-changed', camera.exposure !== 0);
	}

	// The chips at the camera's foot keep clear of the holder chip: on a
	// narrow phone (a 324 px Realme with large text, 2026-11-09) with the
	// torch, the sun, and a lens chip, the last of them go up a row, and the
	// brightness strip sits above them.
	function fitFoot() {
		footLeft.style.maxWidth = '';

		const room = holderSwitch.hidden ? 0 : holderSwitch.getBoundingClientRect().left - footLeft.getBoundingClientRect().left - 8;

		footLeft.style.maxWidth = room > 0 ? `${room}px` : '';
		brightnessPanel.style.bottom = `${footLeft.offsetHeight + 16}px`;
	}

	function showBrightness(on) {
		brightnessPanel.hidden = !on;
		brightnessButton.setAttribute('aria-expanded', String(Boolean(on)));
	}

	// Sets the brightness, one ask at a time: a slider dragged asks again
	// with the latest value once the ask before is done. Kept for the lens;
	// in holder mode the drop detector starts again, so the picture growing
	// lighter is not taken for a card.
	let brightnessBusy = false;
	let brightnessNext = null;
	let brightnessAsked = null;
	// Bumped as a camera stops, so an ask for the old camera that finishes
	// late leaves the new camera's state alone.
	let brightnessRun = 0;

	// The value a step goes from: the last asked for while the camera is
	// still taking it, so quick taps add up.
	function brightnessWanted() {
		if (brightnessNext !== null) {
			return brightnessNext;
		}

		return brightnessAsked !== null ? brightnessAsked : (camera ? camera.exposure : 0);
	}

	async function setBrightness(value) {
		const running = camera;

		if (!running || !running.exposureRange) {
			return;
		}

		if (brightnessBusy) {
			brightnessNext = value;

			return;
		}

		brightnessBusy = true;
		brightnessAsked = value;

		const run = brightnessRun;

		try {
			const set = await running.setExposure(value);

			rememberBrightness(running.lens && running.lens.deviceId, set);

			if (holder) {
				reframeHolder();
			}
		}
		catch {
			setNote('The brightness could not be changed.');
		}
		finally {
			if (run === brightnessRun) {
				brightnessBusy = false;
				brightnessAsked = null;
			}
		}

		if (run !== brightnessRun) {
			return;
		}

		if (camera === running) {
			drawBrightness();
		}

		// A value still waiting belongs to this lens: a lens switched in the
		// meantime opens at its own.
		const next = brightnessNext;

		brightnessNext = null;

		if (next !== null && camera === running) {
			setBrightness(next);
		}
	}

	// The lens chip: the name of the lens open (camera.js lensName).
	function drawLensButton() {
		const lenses = camera && camera.lenses ? camera.lenses : [];

		lensButton.hidden = lenses.length < 2;

		if (lensButton.hidden) {
			return;
		}

		const index = lenses.findIndex((lens) => lens.deviceId === camera.lens.deviceId);
		const name = index < 0 ? 'Lens' : lensName(lenses, index).name;

		lensButton.textContent = name;
		lensButton.setAttribute('aria-label', `Camera lens: ${name}. Choose another lens`);
	}

	// Check all lenses (This camera): the camera goes off, each rear lens
	// opens in turn for its numbers (camera.js probeLens, at most 3 seconds
	// each; one that will not open is skipped), and the camera comes back.
	// progress(done, total) before each lens. checkingLenses keeps the
	// camera from opening meanwhile (openCamera).

	async function checkLenses(progress) {
		if (!camera || checkingLenses) {
			return;
		}

		checkingLenses = true;

		const lenses = camera.lenses.slice();

		stopCamera();

		try {
			for (const [index, lens] of lenses.entries()) {
				if (!alive) {
					break;
				}

				progress(index + 1, lenses.length);

				try {
					await probeLens(lens.deviceId, {ms: 3000});
				}
				catch {
					// Skipped: the next lens.
				}
			}
		}
		finally {
			checkingLenses = false;
		}

		if (alive && !document.hidden) {
			await openCamera();
			draw();
		}
	}

	// Scanner settings' Camera lens: kept on the phone, and the camera opens
	// again on it (openCamera reframes holder mode for the new picture).
	async function switchLens(deviceId) {
		rememberLens(deviceId);
		stopCamera();
		await openCamera();
		draw();
	}

	// Tap to focus (Eric, 2026-12-03: "i can't tap to focus"): a tap on the
	// picture, not on a control over it, focuses there (camera.js focusAt),
	// with a ring where the tap was. In holder mode the drop detector starts
	// again as the tap lands and once the focus has had a second to settle,
	// so the picture going soft and sharp is not taken for a card.
	const FOCUS_SETTLE_MS = 1000;
	const focusRing = h('span', {'aria-hidden': 'true', class: 'scan-focus-ring', hidden: true, id: 'scan-focus-ring'});
	let focusRingTimer = 0;

	stage.append(focusRing);
	stage.addEventListener('click', (event) => {
		if (!camera || !(event.target === video || event.target === stage || guide.contains(event.target))) {
			return;
		}

		const box = video.getBoundingClientRect();
		const point = framePoint(camera.frame, {height: box.height, width: box.width}, event.clientX - box.left, event.clientY - box.top);

		if (!point) {
			return;
		}

		if (!camera.canFocus) {
			setNote('This camera sets its own focus.');

			return;
		}

		const at = stage.getBoundingClientRect();

		focusRing.style.left = `${event.clientX - at.left}px`;
		focusRing.style.top = `${event.clientY - at.top}px`;
		focusRing.hidden = false;
		focusRing.classList.remove('is-on');
		void focusRing.offsetWidth;
		focusRing.classList.add('is-on');
		clearTimeout(focusRingTimer);
		focusRingTimer = setTimeout(() => {
			focusRing.hidden = true;
		}, FOCUS_SETTLE_MS);

		const running = camera;

		if (holder) {
			dropDetector.reframe();
		}

		running.focusAt(point).then(() => {
			setTimeout(() => {
				if (holder && camera === running) {
					dropDetector.reframe();
				}
			}, FOCUS_SETTLE_MS);
		}).catch(() => {
			if (camera === running) {
				setNote('The camera would not focus there.');
			}
		});
	});

	function onResize() {
		fitFoot();

		if (camera) {
			placeGuide();
		}
	}

	// ------------------------------------------------------------ leaving

	// Close returns to where the person came from: back, when they came from
	// another screen in the app; My Cards, when the scanner was opened
	// directly (the home screen shortcut, a reload).
	function close() {
		// Leaving with cards in the trade tray asks first (Eric, 2026-11-06).
		// The system Back cannot be asked about; the tray is kept for next
		// time instead.
		if (T.isTrade(session) && session.items.length) {
			showSheet(leaveTradeSheet(ctx, {action: 'Discard and close', count: session.items.length, onLeave: () => {
				discardTrade();
				closeSheet().then(() => close());
			}}));

			return;
		}

		if (history.state && history.state.inApp && history.length > 1) {
			history.back();
		}
		else {
			go('cards', {replace: true});
		}
	}

	// The trade tray's Pick buttons and its column heads (Going out, Coming
	// in), which choose where the next scans go.
	tray.addEventListener('click', (event) => {
		const pick = event.target.closest('[data-pick]');

		if (pick) {
			openPicker(pick.dataset.pick);

			return;
		}

		const side = event.target.closest('[data-side-to]');

		if (side && T.isTrade(session)) {
			setSide(side.dataset.sideTo);
		}
	});

	tray.addEventListener('click', (event) => {
		const x = event.target.closest('[data-remove]');

		if (x) {
			removeTile(x.dataset.remove);

			return;
		}

		const tile = event.target.closest('[data-item]');

		if (tile) {
			const item = S.findItem(session, tile.dataset.item);

			if (item && S.needsLook(item)) {
				openReview(item.id);
			}
			else {
				openItem(tile.dataset.item);
			}
		}
	});

	document.addEventListener('visibilitychange', onVisibility);
	window.addEventListener('devicemotion', onMotion);
	screen.addEventListener('pointerdown', askMotionPermission, {once: true});
	window.addEventListener('online', onOnline);
	window.addEventListener('offline', onOffline);
	window.addEventListener('resize', onResize);
	window.addEventListener('orientationchange', onResize);

	// The part of the sheets the phone's keyboard covers: they sit above it.
	const seen = window.visualViewport || null;
	const onKeyboard = () => {
		const covered = sheetLayer.hidden ? 0 : Math.max(0, Math.round(sheetLayer.getBoundingClientRect().bottom - (seen.offsetTop + seen.height)));

		// Less than a keyboard is the browser's own bar sliding.
		sheetLayer.classList.toggle('has-keyboard', covered > 120 && seen.scale < 1.05);
		sheetLayer.style.setProperty('--scan-keyboard', `${covered}px`);

		if (sheet && sheet.keyboard) {
			sheet.keyboard();
		}
	};

	if (seen) {
		seen.addEventListener('resize', onKeyboard);
	}

	// The stage changes size without the window doing so too (the tray
	// growing, the browser's toolbar sliding away), and the camera's frame
	// changes size when the phone turns.
	const stageWatch = typeof ResizeObserver === 'function' ? new ResizeObserver(onResize) : null;

	if (stageWatch) {
		stageWatch.observe(stage);
	}

	video.addEventListener('resize', onResize);

	const stopOwned = onChange(() => refreshOwned());

	// ------------------------------------------------------------ start

	(async () => {
		try {
			// Both trays: the one for the mode in use, and the other kept as it
			// is for a switch. Buy scans into the Add tray.
			const [add, trade] = await Promise.all([draft.loadSession('add'), draft.loadSession('trade').catch(() => null)]);
			const both = {add: add || S.newSession(), trade: T.isTrade(trade) ? trade : T.newTradeSession()};

			session = mode === 'trade' ? both.trade : both.add;
			parked = mode === 'trade' ? both.add : both.trade;

			// A recent-set pick whose number read was lost when Scan closed
			// is to check (session.js doubtUnverified).
			for (const tray of [session, parked]) {
				// A stored save over an hour old, or followed by a new
				// session, is no longer Undo session's to take back.
				const stale = tray.lastSave && !S.liveUndo(tray);

				if (S.doubtUnverified(tray).length || stale) {
					draft.saveSession(tray).catch(() => {});
				}
			}
		}
		catch {
			session = mode === 'trade' ? T.newTradeSession() : S.newSession();
			setNote('This phone could not keep a draft tray; save before closing the app.');
		}

		if (!alive) {
			return;
		}

		await Promise.all(keptPhotoIds().map((id) => loadPhotoUrl(id)));
		draft.prunePhotos(keptPhotoIds()).catch(() => {});
		draw();
		drawStatus();
		refreshOwned();
		refreshFamily();

		// The rates for what each card is worth: the saved ones at once, and
		// fresh ones when the day's are not saved yet (js/prices.js asks
		// frankfurter.dev at most once a day, and app.js has asked already).
		worthAll();
		Promise.all([exchangeRates().catch(() => null), euroRates().catch(() => null)]).then(([usd, eur]) => {
			if (alive && ((usd && JSON.stringify(usd) !== JSON.stringify(rates)) || (eur && JSON.stringify(eur) !== JSON.stringify(eurRates)))) {
				rates = usd || rates;
				eurRates = eur || eurRates;
				worthAll();
			}
		});

		// The reader and the name lists start with the screen, alongside the
		// camera, so the first capture does not wait for them.
		startEngine();
		// The card index, read once, so a picture match can name a card from
		// it at once.
		cardIndex().then((index) => {
			knownIndex = index;
		}).catch(() => {});

		if (online()) {
			warmNameRoute();
		}

		openCamera();
		resume().catch(() => {});
	})();

	return () => {
		// A blurred holder capture still waiting for a sharper look joins the
		// tray as it is, marked to check: never lost on leaving.
		flushRetry('left');
		alive = false;
		clearTimeout(textWarmTimer);

		if (repeat) {
			clearTimeout(repeat.timer);
			outcomeOf(repeat.id, {kind: 'dropped', why: 'repeat'});
			repeat = null;
		}

		stopCamera();
		closeSheet();
		persist();
		stopOwned();
		document.removeEventListener('visibilitychange', onVisibility);
		window.removeEventListener('devicemotion', onMotion);
		window.removeEventListener('online', onOnline);
		window.removeEventListener('offline', onOffline);
		window.removeEventListener('resize', onResize);
		window.removeEventListener('orientationchange', onResize);

		if (seen) {
			seen.removeEventListener('resize', onKeyboard);
		}

		if (stageWatch) {
			stageWatch.disconnect();
		}

		video.removeEventListener('resize', onResize);
		document.documentElement.classList.remove('scan-open');

		for (const url of photoUrls.values()) {
			URL.revokeObjectURL(url);
		}

		photoUrls.clear();
		releaseEngineSoon();
	};
}
