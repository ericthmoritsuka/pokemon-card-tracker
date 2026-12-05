// The scanner's lens choice and tap to focus (Eric, 2026-12-03: on his
// Galaxy A57 the picture would not come sharp, and a tap did not focus):
// which rear lens opens (camera.js backLenses, pickLens), and where a tap
// on the picture lands on the frame and on the sensor (framePoint,
// sensorPoint).
//
// Run: node --test tests/scan-lens.test.mjs

import assert from 'node:assert/strict';
import test, {describe} from 'node:test';

import {backLenses, cameraLines, exposureRange, exposureText, framePoint, lensInfo, lensName, pickLens, sensorPoint, snapExposure, startCamera} from '../js/scan/camera.js';

// What Android Chrome lists on a Samsung phone once the camera is allowed,
// in the order a phone may list them: an ultra-wide ahead of the main lens.
const SAMSUNG = [
	{deviceId: 'uw', kind: 'videoinput', label: 'camera2 2, facing back'},
	{deviceId: 'front', kind: 'videoinput', label: 'camera2 1, facing front'},
	{deviceId: 'main', kind: 'videoinput', label: 'camera2 0, facing back'},
	{deviceId: 'mic', kind: 'audioinput', label: 'Microphone'},
];

describe('backLenses', () => {
	test('keeps the rear lenses, the main (lowest camera2 id) first', () => {
		assert.deepEqual(backLenses(SAMSUNG).map((lens) => lens.deviceId), ['main', 'uw']);
	});

	test('lists nothing before the camera is allowed (no labels)', () => {
		assert.deepEqual(backLenses(SAMSUNG.map((device) => ({...device, label: ''}))), []);
	});

	test('keeps the browser order for names without a camera2 id', () => {
		const iphone = [
			{deviceId: 'a', kind: 'videoinput', label: 'Back Camera'},
			{deviceId: 'b', kind: 'videoinput', label: 'Back Ultra Wide Camera'},
			{deviceId: 'c', kind: 'videoinput', label: 'Front Camera'},
		];

		assert.deepEqual(backLenses(iphone).map((lens) => lens.deviceId), ['a', 'b']);
	});

	test('takes no list', () => {
		assert.deepEqual(backLenses(undefined), []);
	});
});

describe('pickLens', () => {
	const lenses = backLenses(SAMSUNG);

	test('opens the main lens on Android when there are several', () => {
		assert.equal(pickLens(lenses), 'main');
	});

	test('opens the lens chosen on this phone while it is listed', () => {
		assert.equal(pickLens(lenses, 'uw'), 'uw');
	});

	test('a chosen lens no longer listed falls back to the main one', () => {
		assert.equal(pickLens(lenses, 'gone'), 'main');
	});

	test('leaves the choice to the browser with one lens or no camera2 names', () => {
		assert.equal(pickLens(lenses.slice(0, 1)), null);
		assert.equal(pickLens([{deviceId: 'a', label: 'Back Camera'}, {deviceId: 'b', label: 'Back Ultra Wide Camera'}]), null);
		assert.equal(pickLens([]), null);
	});
});

describe('framePoint', () => {
	// Eric's phone (2026-10-03): a 2160 x 3840 portrait frame drawn with
	// object-fit: cover into a 384 x 600 stage: scaled to 384 x 682.67, so
	// 41.33 px are cut above and below.
	const frame = {height: 3840, width: 2160};
	const stage = {height: 600, width: 384};

	test('the middle of the stage is the middle of the frame', () => {
		const point = framePoint(frame, stage, 192, 300);

		assert.ok(Math.abs(point.x - 0.5) < 1e-9);
		assert.ok(Math.abs(point.y - 0.5) < 1e-9);
	});

	test('the top of the stage is below the top of the frame, which is cut', () => {
		const point = framePoint(frame, stage, 0, 0);

		assert.equal(point.x, 0);
		assert.ok(Math.abs(point.y - 41.333 / 682.667) < 1e-3);
	});

	test('no point before the camera has a picture', () => {
		assert.equal(framePoint({height: 0, width: 0}, stage, 10, 10), null);
	});

	test('no point outside the frame', () => {
		assert.equal(framePoint(frame, {height: 900, width: 384}, 192, -5), null);
	});
});

describe('sensorPoint', () => {
	test('a portrait frame turns a quarter turn onto the sensor', () => {
		const portrait = {height: 3840, width: 2160};

		// The picture's top-left is the sensor's top-right.
		assert.deepEqual(sensorPoint(portrait, {x: 0, y: 0}), {x: 0, y: 1});
		assert.deepEqual(sensorPoint(portrait, {x: 0.25, y: 0.75}), {x: 0.75, y: 0.75});
		assert.deepEqual(sensorPoint(portrait, {x: 0.5, y: 0.5}), {x: 0.5, y: 0.5});
	});

	test('a landscape frame is the sensor\'s own', () => {
		assert.deepEqual(sensorPoint({height: 1080, width: 1920}, {x: 0.2, y: 0.7}), {x: 0.2, y: 0.7});
	});

	test('stays inside 0 to 1', () => {
		assert.deepEqual(sensorPoint({height: 1080, width: 1920}, {x: -0.1, y: 1.2}), {x: 0, y: 1});
	});
});

describe('cameraLines', () => {
	test('names the lens, the picture, the zoom, the closest focus, and the photo', () => {
		const details = {
			caps: {exposureModes: ['continuous'], exposureTime: null, focusDistance: {max: 2, min: 0.1}, focusModes: ['manual', 'single-shot', 'continuous'], frameRate: {max: 30, min: 1}, height: {max: 3000, min: 1}, width: {max: 4000, min: 1}, zoom: {max: 8, min: 1}},
			label: 'camera2 0, facing back',
			photo: {height: 3060, width: 4080},
			settings: {exposureMode: 'continuous', exposureTime: null, focusDistance: 0, focusMode: 'continuous', frameRate: 30, height: 2160, resizeMode: 'none', width: 3840, zoom: 2},
		};

		assert.deepEqual(cameraLines(details), [
			'Lens: camera2 0, facing back',
			'Picture: 3840 x 2160 at 30 fps, largest 4000 x 3000',
			'Zoom: 2x (1x to 8x)',
			'Closest focus: 10 cm',
			'Focus: continuous (offers manual, single-shot, continuous)',
			'Photo: 4080 x 3060',
			'Brightness: no control (this camera reports no exposure compensation)',
		]);
	});

	test('gives the brightness and its range where the camera offers it', () => {
		const details = {caps: {exposureCompensation: {max: 2, min: -2, step: 1 / 6}}, label: 'camera2 0, facing back', photo: null, settings: {exposureCompensation: 2 / 3, height: 2160, width: 3840}};

		assert.equal(cameraLines(details).at(-1), 'Brightness: +0.7 EV (-2 to +2)');
	});

	test('says what the camera does not report', () => {
		const details = {caps: null, label: '', photo: null, settings: {focusMode: null, frameRate: null, height: 720, width: 1280, zoom: null}};

		assert.deepEqual(cameraLines(details), [
			'Lens: no name',
			'Picture: 1280 x 720',
			'Zoom: none',
			'Closest focus: not reported',
			'Focus: not reported (offers none)',
			'Photo: not reported',
			'Brightness: no control (this camera reports no exposure compensation)',
		]);
		assert.deepEqual(cameraLines(null), []);
	});
});

describe('lensInfo and lensName', () => {
	const lenses = backLenses(SAMSUNG);

	test('a main lens that focuses from 10 cm, with its photo size', () => {
		const info = lensInfo({focusDistance: {max: 2, min: 0.1}, focusMode: ['manual', 'continuous'], height: {max: 3000}, width: {max: 4000}, zoom: {max: 8, min: 1}}, {height: 6120, width: 8160}, 'camera2 0, facing back');

		assert.deepEqual(info, {autofocus: true, closest: 0.1, height: 3000, label: 'camera2 0, facing back', photo: {height: 6120, width: 8160}, width: 4000, zoom: 8});
		assert.deepEqual(lensName(lenses, 0, info), {detail: '50 MP · from 10 cm', name: 'Main'});
	});

	test('a fixed-focus lens, its megapixels from the video when no photo size is known', () => {
		const info = lensInfo({focusMode: [], height: {max: 3000}, width: {max: 4000}}, null, 'camera2 2, facing back');

		assert.deepEqual(lensName(lenses, 1, info), {detail: '12 MP · fixed focus', name: 'Lens 2'});
	});

	test('a lens that reports no focus modes is not called fixed focus', () => {
		for (const caps of [null, {height: {max: 3000}, width: {max: 4000}}]) {
			const info = lensInfo(caps, null, 'camera2 2, facing back');

			assert.equal(info.autofocus, null, 'autofocus is not known');
			assert.equal(lensName(lenses, 1, info).detail.includes('fixed focus'), false);
		}

		assert.equal(lensInfo({focusMode: ['manual']}).autofocus, false, 'manual only is fixed focus as reported');
	});

	test('a lens not seen yet has only its name; without camera2 names there is no Main', () => {
		assert.deepEqual(lensName(lenses, 1), {detail: '', name: 'Lens 2'});
		assert.deepEqual(lensName([{deviceId: 'a', label: 'Back Camera'}, {deviceId: 'b', label: 'Back Ultra Wide Camera'}], 0), {detail: '', name: 'Lens 1'});
	});
});

describe('brightness: exposureRange, snapExposure, exposureText', () => {
	test('a camera with exposure compensation has a range in its steps', () => {
		assert.deepEqual(exposureRange({exposureCompensation: {max: 2, min: -2, step: 1 / 6}}), {max: 2, min: -2, step: 1 / 6});
	});

	test('no range without one, or with one that cannot move', () => {
		assert.equal(exposureRange(null), null);
		assert.equal(exposureRange({}), null);
		assert.equal(exposureRange({exposureCompensation: {max: 0, min: 0, step: 0.1}}), null);
		assert.equal(exposureRange({exposureCompensation: {max: 2}}), null);
	});

	test('a range with no step takes any value', () => {
		assert.deepEqual(exposureRange({exposureCompensation: {max: 1, min: -1}}), {max: 1, min: -1, step: 0});
		assert.equal(snapExposure({max: 1, min: -1, step: 0}, 0.37), 0.37);
	});

	test('values round to the camera\'s step and stay in range', () => {
		const range = {max: 2, min: -2, step: 1 / 3};

		assert.equal(snapExposure(range, 0.5), 0.667);
		assert.equal(snapExposure(range, 0.4), 0.333);
		assert.equal(snapExposure(range, -1.1), -1);
		assert.equal(snapExposure(range, 5), 2);
		assert.equal(snapExposure(range, -5), -2);
		assert.equal(snapExposure({max: 2, min: -2, step: 0.5}, 1.3), 1.5);
	});

	test('never past the ends Chrome gives, which may fall short of whole numbers', () => {
		const step = 0.3333333;
		const range = {max: 6 * step, min: -6 * step, step};

		assert.ok(snapExposure(range, 2) <= range.max);
		assert.ok(snapExposure(range, -2) >= range.min);
		assert.equal(snapExposure(range, 2), range.max);
	});

	test('anything not a number is 0, and with no range 0', () => {
		assert.equal(snapExposure({max: 2, min: -2, step: 0.5}, 'x'), 0);
		assert.equal(snapExposure(null, 1), 0);
	});

	test('reads with a sign and one decimal', () => {
		assert.equal(exposureText(2 / 3), '+0.7');
		assert.equal(exposureText(0), '0');
		assert.equal(exposureText(-4 / 3), '-1.3');
		assert.equal(exposureText(undefined), '0');
	});
});

// A fake camera for startCamera in Node: lenses by deviceId, each a track
// that records its applyConstraints calls. failing: deviceIds that will not
// open. Returns the opens asked for and the tracks made.
function fakeCamera({caps = {}, failing = [], settings = {}, apply = null} = {}) {
	const opens = [];
	const tracks = [];
	const devices = [
		{deviceId: 'main', kind: 'videoinput', label: 'camera2 0, facing back'},
		{deviceId: 'uw', kind: 'videoinput', label: 'camera2 2, facing back'},
	];
	const mediaDevices = {
		enumerateDevices: async () => devices,
		getSupportedConstraints: () => ({pointsOfInterest: false}),
		getUserMedia: async (constraints) => {
			const exact = constraints.video.deviceId ? constraints.video.deviceId.exact : null;

			opens.push(exact);

			if (failing.includes(exact)) {
				throw Object.assign(new Error('busy'), {name: 'NotReadableError'});
			}

			const now = {deviceId: exact || 'main', ...settings};
			const track = {
				applied: [],
				async applyConstraints(set) {
					track.applied.push(set);

					if (apply) {
						await apply(set, now);
					}
				},
				getCapabilities: () => caps,
				getSettings: () => now,
				label: exact === 'uw' ? 'camera2 2, facing back' : 'camera2 0, facing back',
				stop() {},
			};

			tracks.push(track);

			return {getTracks: () => [track], getVideoTracks: () => [track]};
		},
	};

	Object.defineProperty(globalThis, 'navigator', {configurable: true, value: {mediaDevices}, writable: true});

	return {opens, tracks};
}

const fakeVideo = () => ({async play() {}, setAttribute() {}, srcObject: null, videoHeight: 480, videoWidth: 640});

describe('startCamera with a chosen lens that will not open', () => {
	test('falls back once, without trying the chosen lens again, and says so', async () => {
		const {opens} = fakeCamera({failing: ['uw']});
		const camera = await startCamera(fakeVideo(), {lens: 'uw'});

		assert.deepEqual(opens, ['uw', null], 'two opens, not four');
		assert.equal(camera.chosenFailed, true);
		camera.stop();
	});

	test('a chosen lens that opens is not reported failed', async () => {
		const {opens} = fakeCamera();
		const camera = await startCamera(fakeVideo(), {lens: 'uw'});

		assert.deepEqual(opens, ['uw']);
		assert.equal(camera.chosenFailed, false);
		camera.stop();
	});
});

describe('focusAt never leaves the lens in manual focus', () => {
	const caps = {focusMode: ['manual', 'continuous']};
	const last = (track) => track.applied[track.applied.length - 1];

	test('a rejected focus set asks for continuous focus alone, then rethrows', async () => {
		const {tracks} = fakeCamera({caps: {...caps, exposureCompensation: {max: 2, min: -2, step: 1}}, apply: async (set, now) => {
			const one = set.advanced && set.advanced[0];

			if (one && one.focusMode === 'manual') {
				now.focusMode = 'manual';
			}
			else if (one && one.focusMode === 'continuous' && Object.keys(one).length > 1) {
				throw new Error('OverconstrainedError');
			}
			else if (one && one.focusMode === 'continuous') {
				now.focusMode = 'continuous';
			}
		}});
		const camera = await startCamera(fakeVideo());

		await assert.rejects(camera.focusAt({x: 0.5, y: 0.5}), /OverconstrainedError/);
		assert.deepEqual(last(tracks[0]), {advanced: [{focusMode: 'continuous'}]});
		assert.equal(tracks[0].getSettings().focusMode, 'continuous');
	});

	test('a focus set skipped silently (still manual) asks for continuous alone', async () => {
		const {tracks} = fakeCamera({caps: {...caps, exposureCompensation: {max: 2, min: -2, step: 1}}, apply: async (set, now) => {
			const one = set.advanced && set.advanced[0];

			// Chrome skips the whole set it cannot meet; only a lone mode lands.
			if (one && Object.keys(one).length === 1 && one.focusMode) {
				now.focusMode = one.focusMode;
			}
		}});
		const camera = await startCamera(fakeVideo());

		assert.equal(await camera.focusAt(null), true);
		assert.deepEqual(last(tracks[0]), {advanced: [{focusMode: 'continuous'}]});
		assert.equal(tracks[0].getSettings().focusMode, 'continuous');
	});
});
