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

// Starts the rear camera into `video`. Throws CameraUnavailable with a
// reason a person can act on. signal (an AbortSignal) cancels the start:
// the stream is stopped, even one that arrives after the cancel, and it
// throws an AbortError. A start that fails after the camera opened stops
// it too.
export async function startCamera(video, {signal = null} = {}) {
	if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
		throw new CameraUnavailable('This browser gives no camera access here.');
	}

	if (signal && signal.aborted) {
		throw cancelled();
	}

	let stream;

	try {
		stream = await navigator.mediaDevices.getUserMedia({
			audio: false,
			video: {facingMode: {ideal: 'environment'}, height: {ideal: 2160}, width: {ideal: 3840}},
		});
	}
	catch (err) {
		const denied = err && (err.name === 'NotAllowedError' || err.name === 'SecurityError');

		throw new CameraUnavailable(denied ? 'Camera access is turned off for this app.' : 'The camera could not start.', err);
	}

	const stillWanted = () => {
		if (signal && signal.aborted) {
			stopStream(stream);

			throw cancelled();
		}
	};

	stillWanted();

	const track = stream.getVideoTracks()[0];
	const caps = typeof track.getCapabilities === 'function' ? track.getCapabilities() : null;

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
		// Holder mode (Eric, 2026-10-09): the phone still over a box, so the
		// focus and white balance the camera has found are held, where the
		// camera lets them be (Android Chrome; iOS offers neither), and a card
		// landing cannot set it hunting or turn the picture bluer. Exposure
		// stays continuous: a manual exposure gave black frames on some
		// phones. Resolves true when something was held.
		async holdFocus() {
			const settings = track.getSettings ? track.getSettings() : {};
			const hold = {};

			if (supports(caps, 'focusMode', 'manual') && caps.focusDistance && typeof settings.focusDistance === 'number') {
				hold.focusMode = 'manual';
				hold.focusDistance = settings.focusDistance;
			}
			else if (supports(caps, 'focusMode', 'single-shot')) {
				hold.focusMode = 'single-shot';
			}

			if (supports(caps, 'whiteBalanceMode', 'manual') && caps.colorTemperature && typeof settings.colorTemperature === 'number') {
				hold.whiteBalanceMode = 'manual';
				hold.colorTemperature = settings.colorTemperature;
			}

			if (!Object.keys(hold).length) {
				return false;
			}

			await track.applyConstraints({advanced: [hold]});

			return true;
		},
		// Lets the camera find its focus (and white balance) again; holdFocus
		// holds them once more after it.
		async refocus() {
			const free = {};

			if (supports(caps, 'focusMode', 'continuous')) {
				free.focusMode = 'continuous';
			}

			if (supports(caps, 'whiteBalanceMode', 'continuous')) {
				free.whiteBalanceMode = 'continuous';
			}

			if (Object.keys(free).length) {
				await track.applyConstraints({advanced: [free]});
			}
		},
		async releaseFocus() {
			await this.refocus();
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
