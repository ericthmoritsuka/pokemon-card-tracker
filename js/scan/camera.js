// The rear camera for the scanner. js/vision/camera.js, with three changes:
// after the stream starts it asks for the largest resolution the camera
// reports (the lab stops at 3840 x 2160), its error names the scanner
// rather than the lab, and the guide is laid out on the screen first and
// mapped back onto the frame (layoutGuide), rather than cut from the frame
// and drawn wherever it lands.
//
// Why: on Eric's phone (2026-10-03: 384 x 854 CSS px, the rear camera
// 2160 x 3840 portrait) the lab's guide, 0.86 of the frame's width, is drawn
// about 461 px tall whatever the room above the tray, and with Chrome's
// toolbar and Android's buttons the video area is about that tall or less,
// so the guide's bottom sat under the tray. He held the card to the part he
// could see, the capture (the guide plus 6 %) cut it short, and the
// straightening worked the top edge out from a wrong bottom: distances of 68
// to 76 against about 30 for a good capture.

import {cancelled, GUIDE_FILL, playStream, stopStream} from '../vision/camera.js';
import {CARD_RATIO, guideRect} from '../vision/pipeline.js';
import {colourfulness, THUMB_H, THUMB_W, toGrey} from './steady.js';

export {GUIDE_FILL};

// CSS pixels kept clear between the guide and the edges of the part of the
// video that shows (at least; 3 % of its shorter side on a large screen).
export const GUIDE_MARGIN_PX = 14;

// The capture is the guide plus this share of the guide's width on the left
// and right, and of its height above and below, kept inside the frame: a
// card held a little large, small, or off centre still has all four of its
// edges in the capture, with table around them, so the straightening finds
// them rather than working one out. (The lab keeps 6 %, which a card held
// to a guide whose bottom could not be seen overran.)
export const CAPTURE_PAD = 0.1;

// Where the guide goes. frame: the camera's {width, height}; stage: the
// {width, height} in CSS pixels of the box the video is drawn in with
// object-fit: cover. The guide is the largest 63:88 box that fits the part
// of the drawn video that shows (the drawn video and the stage overlap)
// with `margin` around it, never larger than the lab's guide (`fill` of the
// frame), centred in that part. With `top`, it never starts above that many
// stage pixels: it moves down, and grows smaller when it would otherwise
// pass the margin at the foot. The view passes the band the running count
// sits in (Eric, 2026-11-19: the How and For rows under the camera took 44
// px of its height, and a centred guide rose under the count).
//
// Returns {screen, guide, capture, scale, visible, view}: screen is the
// guide in stage pixels {x, y, w, h}; guide and capture are frame pixels
// {x, y, w, h}, capture the guide plus `pad` on every side, inside the
// frame; scale is the frame-to-stage scale, visible the part of the stage
// the video shows {x, y, w, h}, and view that same part in frame pixels:
// where the card is looked for (steady.js findCard).
export function layoutGuide(frame, stage, {fill = GUIDE_FILL, margin = GUIDE_MARGIN_PX, pad = CAPTURE_PAD, top = 0} = {}) {
	const scale = Math.max(stage.width / frame.width, stage.height / frame.height);
	const drawnW = frame.width * scale;
	const drawnH = frame.height * scale;
	const offsetX = (stage.width - drawnW) / 2;
	const offsetY = (stage.height - drawnH) / 2;
	const x0 = Math.max(0, offsetX);
	const y0 = Math.max(0, offsetY);
	const visible = {h: Math.min(stage.height, offsetY + drawnH) - y0, w: Math.min(stage.width, offsetX + drawnW) - x0, x: x0, y: y0};
	const m = Math.max(margin, 0.03 * Math.min(visible.w, visible.h));
	const lab = guideRect(frame.width, frame.height, fill);
	const roomW = Math.max(1, Math.min(visible.w - m * 2, lab.w * scale));
	const roomH = Math.max(1, Math.min(visible.h - m * 2, lab.h * scale));
	let h = roomH;
	let w = h * CARD_RATIO;

	if (w > roomW) {
		w = roomW;
		h = w / CARD_RATIO;
	}

	let y = visible.y + (visible.h - h) / 2;

	if (y < top) {
		const below = visible.y + visible.h - m - top;

		if (h > below) {
			h = Math.max(1, below);
			w = h * CARD_RATIO;
		}

		y = Math.max(top, visible.y + (visible.h - h) / 2);
	}

	const screen = {h, w, x: visible.x + (visible.w - w) / 2, y};
	const guide = {
		h: Math.round(h / scale),
		w: Math.round(w / scale),
		x: Math.round((screen.x - offsetX) / scale),
		y: Math.round((screen.y - offsetY) / scale),
	};
	const capture = padRect(frame, guide, pad);
	const vx = Math.max(0, Math.round((visible.x - offsetX) / scale));
	const vy = Math.max(0, Math.round((visible.y - offsetY) / scale));
	const view = {
		h: Math.min(frame.height - vy, Math.round(visible.h / scale)),
		w: Math.min(frame.width - vx, Math.round(visible.w / scale)),
		x: vx,
		y: vy,
	};

	return {capture, guide, scale, screen, view, visible};
}

// `guide` (frame pixels) plus `pad` of its width on the left and right and
// of its height above and below, inside the frame.
export function padRect(frame, guide, pad = CAPTURE_PAD) {
	const px = Math.round(guide.w * pad);
	const py = Math.round(guide.h * pad);
	const x = Math.max(0, guide.x - px);
	const y = Math.max(0, guide.y - py);

	return {
		h: Math.min(frame.height, guide.y + guide.h + py) - y,
		w: Math.min(frame.width, guide.x + guide.w + px) - x,
		x,
		y,
	};
}

// The capture area for a frame with no screen layout (a photo picked from
// the gallery): the lab's guide plus CAPTURE_PAD.
export const defaultCapture = (width, height) => padRect({height, width}, guideRect(width, height, GUIDE_FILL));

// The zoom chips (Eric, 2026-11-30: on a Galaxy A57 in the holder, 2x still
// looked halfway there). The steps the camera's range allows; when the
// camera stops short of the last step by half a step or more, its own top
// (rounded down to one decimal, such as 3.7x) closes the row. A top 0.3x
// past a step is not worth a chip, and a top past the last step needs none.
export const ZOOM_STEPS = [1, 1.5, 2, 2.5, 3, 4];
const ZOOM_TOP_GAP = 0.5;

export function zoomSteps(range) {
	if (!range) {
		return [];
	}

	const steps = ZOOM_STEPS.filter((value) => value >= range.min && value <= range.max);
	const top = Math.floor(range.max * 10 + 1e-9) / 10;

	if (steps.length && range.max < ZOOM_STEPS[ZOOM_STEPS.length - 1] && top - steps[steps.length - 1] >= ZOOM_TOP_GAP) {
		steps.push(top);
	}

	return steps;
}

// A remembered zoom held inside what this camera offers.
export function clampZoom(range, value) {
	return range ? Math.min(range.max, Math.max(range.min, value)) : value;
}

// Scanner settings' This camera (Eric, 2026-12-03: after v138 the A57's
// cards were "a bit better, but not sharp enough"): the camera's own
// numbers as lines a screenshot carries, from camera.js describe. The
// closest focus is the lens's (Chrome's focusDistance range starts there,
// in metres); the picture is the video the scanner reads, the photo the
// largest still the camera takes.
export function cameraLines(details) {
	if (!details) {
		return [];
	}

	const {caps, label, photo, settings} = details;
	const size = (width, height) => (width && height ? `${width} x ${height}` : 'not reported');
	const largest = caps && caps.width && caps.height ? `, largest ${size(caps.width.max, caps.height.max)}` : '';
	const fps = settings.frameRate ? ` at ${settings.frameRate} fps` : '';
	const zoom = caps && caps.zoom ? `${settings.zoom || caps.zoom.min}x (${caps.zoom.min}x to ${caps.zoom.max}x)` : 'none';
	const closest = caps && caps.focusDistance && caps.focusDistance.min > 0 ? `${Math.round(caps.focusDistance.min * 100)} cm` : 'not reported';
	const modes = caps && caps.focusModes && caps.focusModes.length ? caps.focusModes.join(', ') : 'none';

	return [
		`Lens: ${label || 'no name'}`,
		`Picture: ${size(settings.width, settings.height)}${fps}${largest}`,
		`Zoom: ${zoom}`,
		`Closest focus: ${closest}`,
		`Focus: ${settings.focusMode || 'not reported'} (offers ${modes})`,
		`Photo: ${photo ? size(photo.width, photo.height) : 'not reported'}`,
		exposureRange(caps)
			? `Brightness: ${exposureText(settings.exposureCompensation)} EV (${exposureText(caps.exposureCompensation.min)} to ${exposureText(caps.exposureCompensation.max)})`
			: 'Brightness: no control (this camera reports no exposure compensation)',
	];
}

// Brightness (Eric, 2026-12-03: he asked for a torch dimmer; a web page can
// only turn the torch on or off): the camera's exposure compensation, in
// EV, where it offers a range (caps.exposureCompensation, min under max).
// Exposure itself stays automatic: a manual exposure gave black frames on
// some phones (holder mode, 2026-10-09: holdFocus's comment, removed with it
// in 512f2ed; see 2e92173:js/scan/camera.js). {min, max, step} or null.
export function exposureRange(caps) {
	const range = caps && caps.exposureCompensation;

	return range && typeof range.min === 'number' && typeof range.max === 'number' && range.min < range.max
		? {max: range.max, min: range.min, step: range.step > 0 ? range.step : 0}
		: null;
}

// `value` on the camera's own steps from its minimum, rounded to three
// decimals (Android's steps are thirds or sixths of an EV, which a float
// carries as 0.3333...), then kept inside the range: Chrome gives the range
// as Android's whole steps times the step, so its top may be 1.9999998, and
// Blink skips a set with a value past it without a word. 0 with no range.
export function snapExposure(range, value) {
	if (!range) {
		return 0;
	}

	const inside = Math.min(range.max, Math.max(range.min, Number(value) || 0));
	const stepped = range.step ? range.min + Math.round((inside - range.min) / range.step) * range.step : inside;

	return Math.min(range.max, Math.max(range.min, Math.round(stepped * 1000) / 1000));
}

// Brightness as the control and This camera say it: +0.7, 0, -1.3.
export function exposureText(value) {
	const rounded = Math.round((Number(value) || 0) * 10) / 10;

	return rounded > 0 ? `+${rounded}` : String(rounded);
}

export class CameraUnavailable extends Error {
	constructor(message, cause) {
		super(message);
		this.name = 'CameraUnavailable';
		this.cause = cause;
	}
}

const supports = (caps, key, value) => {
	const options = caps && caps[key];

	if (value === undefined) {
		return Boolean(options);
	}

	return options === value || (Array.isArray(options) && options.includes(value));
};

// The phone's rear lenses (Eric, 2026-12-03: on his Galaxy A57 the scanner's
// picture would not come sharp, at 2x in the holder, where his M53 had
// been fine). The scanner asked only for "a rear camera", and a phone with
// several leaves the browser to choose: on some, Chrome opens a wide or an
// ultra-wide lens that cannot focus close. `devices` is what
// enumerateDevices lists (labels are empty until the camera is allowed).
// Android Chrome names each camera "camera2 <id>, facing back", and Android
// gives the main rear camera the lowest id, so those sort by id; others
// keep the browser's order. Returns [{deviceId, label}].
const CAMERA2_ID = /camera2 (\d+)/;
const REAR = /facing back|\bback\b|\brear\b|environment/i;

export function backLenses(devices) {
	const idOf = (lens) => {
		const match = CAMERA2_ID.exec(lens.label);

		return match ? Number(match[1]) : Number.POSITIVE_INFINITY;
	};

	return (devices || [])
		.filter((device) => device.kind === 'videoinput' && device.deviceId && REAR.test(device.label || ''))
		.map((device, order) => ({deviceId: device.deviceId, label: device.label, order}))
		.sort((a, b) => idOf(a) - idOf(b) || a.order - b.order)
		.map(({deviceId, label}) => ({deviceId, label}));
}

// The lens to open: the one chosen on this phone (`chosen`, a deviceId)
// while it is still listed; else, on Android, the main rear camera (the
// lowest camera2 id) when there is more than one; else null, which leaves
// the choice to the browser, as before.
export function pickLens(lenses, chosen = null) {
	if (chosen && lenses.some((lens) => lens.deviceId === chosen)) {
		return chosen;
	}

	if (lenses.length > 1 && CAMERA2_ID.test(lenses[0].label)) {
		return lenses[0].deviceId;
	}

	return null;
}

// A point on the stage (CSS pixels from its top left; `stage` is the
// {width, height} of the box the video is drawn in with object-fit: cover)
// as a share of the camera's frame, {x, y} from 0 to 1, or null outside it.
export function framePoint(frame, stage, px, py) {
	if (!frame.width || !frame.height || !stage.width || !stage.height) {
		return null;
	}

	const scale = Math.max(stage.width / frame.width, stage.height / frame.height);
	const x = (px - (stage.width - frame.width * scale) / 2) / scale / frame.width;
	const y = (py - (stage.height - frame.height * scale) / 2) / scale / frame.height;

	return x < 0 || x > 1 || y < 0 || y > 1 ? null : {x, y};
}

// The point of interest Chrome is to focus on, for a point of the upright
// picture. Chrome on Android hands the point to the camera sensor as it is
// (media/capture/video/android VideoCaptureCamera2.java), and a phone's
// rear sensor lies a quarter turn from the upright picture (90 degrees, as
// on Samsung's), so a portrait frame's point is turned: the picture's
// top-left is the sensor's top-right. A landscape frame is the sensor's own.
export function sensorPoint(frame, point) {
	const clamp = (value) => Math.min(1, Math.max(0, value));

	return frame.height > frame.width ? {x: clamp(point.y), y: clamp(1 - point.x)} : {x: clamp(point.x), y: clamp(point.y)};
}

// What one lens can do, for its label and for This camera (Eric,
// 2026-12-03: on the A57 "Lens 2" was much sharper than the main lens, and
// the chips said nothing about either): {label, autofocus, closest (the
// closest it focuses, in metres; 0 for a fixed-focus lens, null when not
// reported; autofocus is null when the lens reports no focus modes), width, height (the largest video), zoom (its top), photo
// ({width, height}, the largest still, or null)}. Chrome gives these only
// for a lens that is open, so each is kept on the phone (LENS_INFO_KEY) as
// the lens opens, and Check all lenses (probeLens) fills in the rest.
export function lensInfo(caps, photo = null, label = '') {
	const focusModes = caps && Array.isArray(caps.focusMode) ? caps.focusMode : null;

	return {
		autofocus: focusModes ? focusModes.includes('continuous') || focusModes.includes('single-shot') : null,
		closest: caps && caps.focusDistance && typeof caps.focusDistance.min === 'number' ? caps.focusDistance.min : null,
		height: caps && caps.height && caps.height.max ? caps.height.max : null,
		label,
		photo: photo && photo.width && photo.height ? {height: photo.height, width: photo.width} : null,
		width: caps && caps.width && caps.width.max ? caps.width.max : null,
		zoom: caps && caps.zoom && typeof caps.zoom.max === 'number' ? caps.zoom.max : null,
	};
}

// A lens's name and its numbers, for its chip: {name, detail}. The first
// lens is Main where Android names the lenses (backLenses sorts them by
// camera2 id); the others are Lens 2, Lens 3 in that order. The detail is
// what the lens is known to do: its megapixels (the still photo's, else the
// video's), and the closest it focuses or that it has a fixed focus. No
// lens is called wide or close-up: Chrome reports no field of view, so such
// a name would be a guess.
export function lensName(lenses, index, info = null) {
	const main = index === 0 && lenses.length > 0 && CAMERA2_ID.test(lenses[0].label);
	const name = main ? 'Main' : `Lens ${index + 1}`;

	if (!info) {
		return {detail: '', name};
	}

	const pixels = info.photo ? info.photo.width * info.photo.height : (info.width && info.height ? info.width * info.height : 0);
	const parts = [];

	if (pixels) {
		parts.push(`${Math.max(1, Math.round(pixels / 1e6))} MP`);
	}

	// Fixed focus only when the lens says so: focus modes reported without
	// an automatic one. A lens that reports none is not called anything.
	if (info.autofocus === false || info.closest === 0) {
		parts.push('fixed focus');
	}
	else if (info.closest) {
		parts.push(`from ${Math.round(info.closest * 100)} cm`);
	}

	return {detail: parts.join(' · '), name};
}

export const LENS_INFO_KEY = 'card-tracker:scan-lens-info';

// The lenses' numbers kept on this phone, {deviceId: lensInfo}.
export function storedLensInfo() {
	try {
		const kept = JSON.parse(localStorage.getItem(LENS_INFO_KEY) || '{}');

		return kept && typeof kept === 'object' && !Array.isArray(kept) ? kept : {};
	}
	catch {
		return {};
	}
}

function keepLensInfo(deviceId, info) {
	if (!deviceId || !info) {
		return;
	}

	try {
		const kept = storedLensInfo();
		const before = kept[deviceId];

		// A photo size found before stays until a new one is read.
		kept[deviceId] = {...info, photo: info.photo || (before && before.photo) || null};
		localStorage.setItem(LENS_INFO_KEY, JSON.stringify(kept));
	}
	catch {
		// Not kept; the lens is described again when it next opens.
	}
}

// The largest still photo of `track`, or null, waiting at most `ms`.
async function photoSize(track, ms) {
	if (typeof ImageCapture !== 'function') {
		return null;
	}

	try {
		const found = await Promise.race([
			new ImageCapture(track).getPhotoCapabilities(),
			new Promise((resolve) => setTimeout(() => resolve(null), ms)),
		]);

		return found && found.imageWidth && found.imageHeight ? {height: found.imageHeight.max, width: found.imageWidth.max} : null;
	}
	catch {
		return null;
	}
}

// Check all lenses: opens one lens on its own (the scanner's camera must be
// off), reads what it can do, keeps it, and closes it. Resolves the
// lensInfo, or null when the lens would not open or answer within `ms`; a
// stream that arrives after that is closed as it comes.
export async function probeLens(deviceId, {ms = 3000} = {}) {
	let late = false;
	const opening = navigator.mediaDevices.getUserMedia({audio: false, video: {deviceId: {exact: deviceId}}});
	const stream = await Promise.race([
		opening.catch(() => null),
		new Promise((resolve) => setTimeout(() => resolve(null), ms)),
	]);

	if (!stream) {
		late = true;
		opening.then((arrived) => (late ? stopStream(arrived) : null)).catch(() => {});

		return null;
	}

	try {
		const track = stream.getVideoTracks()[0];
		const caps = typeof track.getCapabilities === 'function' ? track.getCapabilities() : null;
		const info = lensInfo(caps, await photoSize(track, ms), track.label || '');

		keepLensInfo(deviceId, info);

		return info;
	}
	finally {
		stopStream(stream);
	}
}

// The rear lenses the browser lists now, [] when it will not say.
async function listBackLenses() {
	try {
		return backLenses(await navigator.mediaDevices.enumerateDevices());
	}
	catch {
		return [];
	}
}

// How long the lens is let go before a tap's focus search starts: two or
// three frames.
const FOCUS_RESTART_MS = 120;

const deviceOf = (track) => (track && typeof track.getSettings === 'function' ? track.getSettings().deviceId || null : null);

// Starts the rear camera into `video`. Throws CameraUnavailable with a
// reason a person can act on. lens: the deviceId chosen on this phone, or
// null for the main rear lens (pickLens); a chosen lens that will not open
// falls back to the main one, and the camera returned says so
// (chosenFailed: true) so the caller can forget the choice and later opens
// go straight to the main lens; that open keeps the browser's rear camera
// and does not try the chosen lens again. signal (an AbortSignal) cancels the start:
// the stream is stopped, even one that arrives after the cancel, and it
// throws an AbortError. A start that fails after the camera opened stops
// it too.
export async function startCamera(video, {lens = null, signal = null} = {}) {
	if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
		throw new CameraUnavailable('This browser gives no camera access here.');
	}

	if (signal && signal.aborted) {
		throw cancelled();
	}

	const size = {height: {ideal: 2160}, width: {ideal: 3840}};
	const open = (deviceId) => navigator.mediaDevices.getUserMedia({
		audio: false,
		video: deviceId ? {deviceId: {exact: deviceId}, ...size} : {facingMode: {ideal: 'environment'}, ...size},
	});
	const denied = (err) => Boolean(err && (err.name === 'NotAllowedError' || err.name === 'SecurityError'));
	const unavailable = (err) => new CameraUnavailable(denied(err) ? 'Camera access is turned off for this app.' : 'The camera could not start.', err);
	let stream = null;

	const stillWanted = () => {
		if (signal && signal.aborted) {
			if (stream) {
				stopStream(stream);
			}

			throw cancelled();
		}
	};

	// The lenses are named once the camera has been allowed, so a phone that
	// allowed it before opens the right lens at the first ask.
	let lenses = await listBackLenses();
	let opened = pickLens(lenses, lens);
	let chosenFailed = false;

	try {
		stream = await open(opened);
	}
	catch (err) {
		if (!opened || denied(err)) {
			throw unavailable(err);
		}

		// The chosen lens is gone or busy: the browser's rear camera.
		opened = null;
		chosenFailed = true;

		try {
			stream = await open(null);
		}
		catch (again) {
			throw unavailable(again);
		}
	}

	stillWanted();

	// The first start on this phone: the lenses are named only now, and
	// the browser may have opened another rear lens than the main one.
	// After a chosen lens failed, the browser's camera is kept as it is: the
	// re-pick could land on the failing lens again.
	if (!opened && !chosenFailed) {
		lenses = await listBackLenses();
		stillWanted();

		const main = pickLens(lenses, lens);

		if (main && main !== deviceOf(stream.getVideoTracks()[0])) {
			stopStream(stream);
			stream = null;

			try {
				stream = await open(main);
			}
			catch {
				try {
					stream = await open(null);
				}
				catch (again) {
					throw unavailable(again);
				}
			}

			stillWanted();
		}
	}

	const track = stream.getVideoTracks()[0];
	const caps = typeof track.getCapabilities === 'function' ? track.getCapabilities() : null;
	const supported = typeof navigator.mediaDevices.getSupportedConstraints === 'function' ? navigator.mediaDevices.getSupportedConstraints() : {};
	const openedLens = deviceOf(track);

	// The highest resolution offered, when it is above what the first ask got.
	if (caps && caps.width && caps.height && caps.width.max && caps.height.max) {
		const settings = track.getSettings ? track.getSettings() : {};

		if ((settings.width || 0) * (settings.height || 0) < caps.width.max * caps.height.max) {
			try {
				await track.applyConstraints({height: {ideal: caps.height.max}, width: {ideal: caps.width.max}});
			}
			catch {
				// Keeps the resolution the first ask got.
			}

			stillWanted();
		}
	}

	if (supports(caps, 'focusMode', 'continuous')) {
		try {
			await track.applyConstraints({advanced: [{focusMode: 'continuous'}]});
		}
		catch {
			// Focus stays as the browser chose.
		}
	}

	await playStream(video, stream, {noPicture: () => new CameraUnavailable('The camera sent no picture within 10 seconds.'), signal});

	let torchOn = false;
	let zoom = caps && caps.zoom ? (track.getSettings().zoom || caps.zoom.min) : null;
	const brightness = exposureRange(caps);
	let exposure = brightness ? snapExposure(brightness, track.getSettings().exposureCompensation || 0) : 0;
	// The largest still photo the camera takes (ImageCapture), read once the
	// stream runs, for describe(): null until known or where not offered.
	// The open lens's numbers are kept as it opens, and again with the photo
	// size once known (lensInfo).
	let photo = null;

	keepLensInfo(openedLens, lensInfo(caps, null, track.label || ''));
	photoSize(track, 3000).then((found) => {
		photo = found;

		if (found) {
			keepLensInfo(openedLens, lensInfo(caps, found, track.label || ''));
		}
	});

	return {
		get frame() {
			return {height: video.videoHeight, width: video.videoWidth};
		},
		stop() {
			stopStream(stream, video);
		},
		get torch() {
			return torchOn;
		},
		torchSupported: supports(caps, 'torch', true),
		async setTorch(on) {
			await track.applyConstraints({advanced: [{torch: on}]});
			torchOn = on;
		},
		get zoom() {
			return zoom;
		},
		zoomRange: caps && caps.zoom && caps.zoom.max > caps.zoom.min ? {max: caps.zoom.max, min: caps.zoom.min} : null,
		async setZoom(value) {
			await track.applyConstraints({advanced: [{zoom: value}]});
			zoom = value;
		},
		// Brightness (exposureRange): null where the camera offers none.
		exposureRange: brightness,
		get exposure() {
			return exposure;
		},
		// Sets the brightness, on the camera's steps; resolves the value set.
		async setExposure(value) {
			const next = snapExposure(brightness, value);

			if (!brightness) {
				return 0;
			}

			await track.applyConstraints({advanced: [{exposureCompensation: next}]});
			exposure = next;

			return next;
		},
		// What the camera is doing and can do (Eric, 2026-12-03: after v138
		// the A57's cards were "a bit better, but not sharp enough"), for
		// Scanner settings' This camera and the scan log: the lens's name,
		// the settings now (focusDistance is what Chrome was last asked for,
		// not where its automatic focus put the lens), the capability ranges
		// (focusDistance.min is the closest the lens focuses, in metres),
		// and the largest still photo.
		describe() {
			const now = typeof track.getSettings === 'function' ? track.getSettings() : {};
			const range = (value) => (value && typeof value.max === 'number' ? {max: value.max, min: value.min, step: typeof value.step === 'number' ? value.step : null} : null);
			const list = (value) => (Array.isArray(value) ? value.slice() : []);
			const plain = (key) => (now[key] === undefined ? null : now[key]);

			return {
				caps: caps ? {
					exposureCompensation: range(caps.exposureCompensation),
					exposureModes: list(caps.exposureMode),
					exposureTime: range(caps.exposureTime),
					focusDistance: range(caps.focusDistance),
					focusModes: list(caps.focusMode),
					frameRate: range(caps.frameRate),
					height: range(caps.height),
					width: range(caps.width),
					zoom: range(caps.zoom),
				} : null,
				label: track.label || '',
				photo,
				settings: {
					exposureCompensation: brightness ? exposure : plain('exposureCompensation'),
					exposureMode: plain('exposureMode'),
					exposureTime: plain('exposureTime'),
					focusDistance: plain('focusDistance'),
					focusMode: plain('focusMode'),
					frameRate: typeof now.frameRate === 'number' ? Math.round(now.frameRate * 10) / 10 : null,
					height: plain('height'),
					resizeMode: plain('resizeMode'),
					width: plain('width'),
					zoom: typeof now.zoom === 'number' ? now.zoom : zoom,
				},
			};
		},
		// The lens open, {deviceId, label}, and the phone's rear lenses
		// (backLenses), for the lens chip and the scan log.
		lens: {deviceId: openedLens, label: track.label || ''},
		// The lens asked for would not open, and another opened instead.
		chosenFailed,
		lenses,
		// The focus modes the camera offers, for the scan log.
		focusModes: caps && Array.isArray(caps.focusMode) ? caps.focusMode.slice() : [],
		// Tap to focus (Eric, 2026-12-03: "i can't tap to focus"), where the
		// camera focuses by itself (Android Chrome; iOS offers no focus
		// control, and focuses by itself). point: where on the upright picture,
		// {x, y} as shares of the frame. Chrome's preview has one way to focus
		// on demand: continuous focus, on a point of interest where it takes
		// one (it reads single-shot only when a photo is taken). A focus that
		// has settled may not search again for a new point, so where the camera
		// also offers manual focus it is let go first and found again from the
		// start, as a camera app does on a tap.
		//
		// This replaces holder mode's held focus and white balance (2026-10-09),
		// which never held what the camera had found in Chrome: Chrome reports
		// the focus distance and colour temperature it was asked for, not the
		// ones its automatic modes reached, so the hold either asked for 0 and
		// was ignored, or pinned the lens at a distance that was not the card.
		canFocus: supports(caps, 'focusMode', 'continuous'),
		async focusAt(point) {
			if (!supports(caps, 'focusMode', 'continuous')) {
				return false;
			}

			if (supports(caps, 'focusMode', 'manual')) {
				try {
					await track.applyConstraints({advanced: [{focusMode: 'manual'}]});
					await new Promise((resolve) => setTimeout(resolve, FOCUS_RESTART_MS));
				}
				catch {
					// Continuous focus below starts the search on its own.
				}
			}

			// The brightness chosen is asked for again with the focus, so a tap
			// never resets it on a browser that would.
			const set = brightness ? {exposureCompensation: exposure, focusMode: 'continuous'} : {focusMode: 'continuous'};

			if (point && supported.pointsOfInterest) {
				set.pointsOfInterest = [sensorPoint({height: video.videoHeight, width: video.videoWidth}, point)];
			}

			// Never leave the lens in manual focus: when the full set fails, or
			// is skipped as unsatisfiable (Chrome skips an advanced set it cannot
			// meet, silently), continuous focus is asked for alone.
			const continuous = () => track.applyConstraints({advanced: [{focusMode: 'continuous'}]});

			try {
				await track.applyConstraints({advanced: [set]});
			}
			catch (err) {
				await continuous().catch(() => {});

				throw err;
			}

			if (typeof track.getSettings === 'function' && track.getSettings().focusMode === 'manual') {
				await continuous().catch(() => {});
			}

			return true;
		},
	};
}

// The capture area to use for `video` now: `rect` (from layoutGuide) when
// it was laid out for this frame size, else the guide as the lab places it
// plus CAPTURE_PAD.
const areaOf = (width, height, rect) => (rect && rect.x + rect.w <= width && rect.y + rect.h <= height ? rect : defaultCapture(width, height));

// A small grey picture of the capture area (`rect`, frame pixels), for the
// steadiness check, and how much colour its middle has (steady.js
// colourfulness: a card's artwork has some, a sheet of paper none). Null
// before the video has a picture.
export function thumbnailFrame(video, canvas, rect = null) {
	const width = video.videoWidth;
	const height = video.videoHeight;

	if (!width || !height) {
		return null;
	}

	const area = areaOf(width, height, rect);

	canvas.width = THUMB_W;
	canvas.height = THUMB_H;

	const ctx = canvas.getContext('2d', {willReadFrequently: true});

	ctx.imageSmoothingEnabled = true;
	ctx.imageSmoothingQuality = 'medium';
	ctx.drawImage(video, area.x, area.y, area.w, area.h, 0, 0, THUMB_W, THUMB_H);

	const rgba = ctx.getImageData(0, 0, THUMB_W, THUMB_H).data;

	return {colour: colourfulness(rgba, THUMB_W, THUMB_H), grey: toGrey(rgba, THUMB_W, THUMB_H)};
}

// A grey copy of `rect` (frame pixels: the part of the frame on the
// screen, layoutGuide's view) at most `side` pixels on its longer side, for
// finding the card anywhere in it (steady.js findCard). Returns {grey,
// width, height, scale, rect}: scale is the copy's pixels per frame pixel.
// Null before the video has a picture.
export function viewFrame(video, canvas, rect, side) {
	const width = video.videoWidth;
	const height = video.videoHeight;

	if (!width || !height) {
		return null;
	}

	const area = rect && rect.x + rect.w <= width && rect.y + rect.h <= height ? rect : {h: height, w: width, x: 0, y: 0};
	const scale = Math.min(1, side / Math.max(area.w, area.h));
	const w = Math.max(1, Math.round(area.w * scale));
	const h = Math.max(1, Math.round(area.h * scale));

	canvas.width = w;
	canvas.height = h;

	const ctx = canvas.getContext('2d', {willReadFrequently: true});

	ctx.imageSmoothingEnabled = true;
	ctx.imageSmoothingQuality = 'medium';
	ctx.drawImage(video, area.x, area.y, area.w, area.h, 0, 0, w, h);

	return {grey: toGrey(ctx.getImageData(0, 0, w, h).data, w, h), height: h, rect: area, scale: w / area.w, width: w};
}

// The box round some points (frame pixels), plus `pad` of its width on the
// left and right and of its height above and below, inside the frame: the
// part of the frame cut for a card found anywhere in it.
export function boxAround(frame, points, pad = CAPTURE_PAD) {
	const xs = points.map((p) => p.x);
	const ys = points.map((p) => p.y);
	const x = Math.floor(Math.min(...xs));
	const y = Math.floor(Math.min(...ys));

	return padRect(frame, {h: Math.ceil(Math.max(...ys)) - y, w: Math.ceil(Math.max(...xs)) - x, x, y}, pad);
}

// The grey thumbnail alone.
export function thumbnail(video, canvas, rect = null) {
	const frame = thumbnailFrame(video, canvas, rect);

	return frame ? frame.grey : null;
}

// The full-resolution capture area (`rect`, frame pixels) as ImageData.
export function grabFrame(video, rect = null) {
	const area = areaOf(video.videoWidth, video.videoHeight, rect);
	const canvas = document.createElement('canvas');

	canvas.width = area.w;
	canvas.height = area.h;

	const ctx = canvas.getContext('2d', {willReadFrequently: true});

	ctx.drawImage(video, area.x, area.y, area.w, area.h, 0, 0, area.w, area.h);

	return ctx.getImageData(0, 0, area.w, area.h);
}

// The full-resolution capture area (`rect`, frame pixels) taken without
// reading its pixels here: {bitmap, crop, width, height}, for the picture
// worker to draw and read (identify.js identifyPictureAway), where
// grabFrame's getImageData took 380 to 550 ms of the main thread on Eric's
// phone. bitmap is the camera's frame as a VideoFrame (WebCodecs: it holds
// the frame the camera made, with no copy; crop is the area to cut from
// it), or else an ImageBitmap of the area (crop null). Measured in
// headless Chromium (tests/scan-grab-browser.test.mjs) on a 1901 x 2688
// area: a VideoFrame holds the main thread under 1 ms where grabFrame took
// 74 ms (377 ms with the CPU slowed four times), and createImageBitmap
// took as long as grabFrame, so it is only the second choice, for a
// browser without VideoFrame where it may run on the GPU. Null when neither
// can be had: then grabFrame.
export async function grabBitmap(video, rect = null) {
	const area = areaOf(video.videoWidth, video.videoHeight, rect);

	if (typeof VideoFrame === 'function') {
		try {
			const frame = new VideoFrame(video, {timestamp: 0});

			// A frame the browser would draw turned or scaled is not the
			// picture the scanner measured: the bitmap instead.
			if (frame.displayWidth === video.videoWidth && frame.displayHeight === video.videoHeight && !frame.rotation && !frame.flip) {
				return {bitmap: frame, crop: area, height: area.h, width: area.w};
			}

			frame.close();
		}
		catch {
			// The bitmap below.
		}
	}

	if (typeof createImageBitmap !== 'function') {
		return null;
	}

	try {
		return {bitmap: await createImageBitmap(video, area.x, area.y, area.w, area.h), crop: null, height: area.h, width: area.w};
	}
	catch {
		return null;
	}
}
