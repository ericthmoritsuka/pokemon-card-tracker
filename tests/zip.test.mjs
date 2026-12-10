// Unit tests for the backup's ZIP writer and reader (js/zip.js; DESIGN.md
// section 9, "Full backup"; Eric, 2026-12-10): CRC-32 against known values,
// a round trip of several files (text, a binary blob, names with folders),
// the layout another unzip tool reads, and the refusals (no ZIP, a
// compressed entry). Plain Node, nothing is requested.
//
// Run: node --test tests/zip.test.mjs

import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {describe, test} from 'node:test';
import {deflateRawSync} from 'node:zlib';

import {COMPRESSED, NOT_A_BACKUP, crc32, readZip, zipBlob, zipWriter} from '../js/zip.js';

const text = (s) => new TextEncoder().encode(s);

describe('crc32', () => {
	test('matches the published check values', () => {
		assert.equal(crc32(text('123456789')), 0xcbf43926);
		assert.equal(crc32(new Uint8Array()), 0);
		assert.equal(crc32(text('The quick brown fox jumps over the lazy dog')), 0x414fa339);
	});

	test('carries on across parts', () => {
		assert.equal(crc32(text('56789'), crc32(text('1234'))), 0xcbf43926);
	});
});

describe('a round trip', () => {
	const binary = new Uint8Array(70000).map((_, i) => (i * 7919) % 256);

	async function sample() {
		return zipBlob([
			{data: JSON.stringify({app: 'card-tracker', format: 1}), name: 'manifest.json'},
			{data: '{"cards":[{"id":"a","name":"Pokémon é"}]}', name: 'document.json'},
			{data: new Blob([binary], {type: 'image/webp'}), name: 'photos/p1.webp'},
			{data: new Uint8Array([1, 2, 3]), name: 'photos/p1-detail.webp'},
			{data: '', name: 'photos/empty.txt'},
		], {date: new Date(2026, 11, 10, 12, 30, 0)});
	}

	test('reads back every file, by name, in order', async () => {
		const zip = await readZip(await sample());

		assert.deepEqual(zip.names, ['manifest.json', 'document.json', 'photos/p1.webp', 'photos/p1-detail.webp', 'photos/empty.txt']);
		assert.deepEqual(await zip.json('manifest.json'), {app: 'card-tracker', format: 1});
		assert.equal((await zip.json('document.json')).cards[0].name, 'Pokémon é');
		assert.deepEqual(await zip.bytes('photos/p1.webp'), binary);
		assert.deepEqual(new Uint8Array(await (await zip.blob('photos/p1-detail.webp')).arrayBuffer()), new Uint8Array([1, 2, 3]));
		assert.equal(await zip.text('photos/empty.txt'), '');
		assert.equal(zip.has('photos/none.webp'), false);
		assert.equal(zip.size('photos/p1.webp'), binary.length);
	});

	test('stores, so the file is the sum of its parts and headers', async () => {
		const blob = await sample();
		const names = ['manifest.json', 'document.json', 'photos/p1.webp', 'photos/p1-detail.webp', 'photos/empty.txt'];
		const data = JSON.stringify({app: 'card-tracker', format: 1}).length + text('{"cards":[{"id":"a","name":"Pokémon é"}]}').length + binary.length + 3;
		const headers = names.reduce((sum, name) => sum + 30 + 46 + 2 * text(name).length, 0) + 22;

		assert.equal(blob.size, data + headers);
	});

	test('the system unzip reads it and checks every CRC', async (t) => {
		let has = true;

		try {
			execFileSync('unzip', ['-v'], {stdio: 'ignore'});
		}
		catch {
			has = false;
		}

		if (!has) {
			t.skip('no unzip on this machine');

			return;
		}

		const dir = mkdtempSync(join(tmpdir(), 'zip-test-'));

		try {
			const file = join(dir, 'b.zip');

			writeFileSync(file, Buffer.from(await (await sample()).arrayBuffer()));

			const out = execFileSync('unzip', ['-t', file], {encoding: 'utf8'});

			assert.match(out, /No errors detected/);
		}
		finally {
			rmSync(dir, {force: true, recursive: true});
		}
	});

	test('a damaged file is caught by its CRC', async () => {
		const bytes = new Uint8Array(await (await sample()).arrayBuffer());
		// The first byte of manifest.json's data, after its 30-byte header
		// and 13-byte name.
		bytes[30 + 13] ^= 0xff;

		const zip = await readZip(new Blob([bytes]));

		await assert.rejects(zip.json('manifest.json'), /damaged/);
	});

	test('two files with one name are refused while writing', async () => {
		const writer = zipWriter();

		await writer.add('a.txt', 'x');
		await assert.rejects(writer.add('a.txt', 'y'), /name of its own/);
	});
});

describe('refusals', () => {
	test('a file that is no ZIP', async () => {
		await assert.rejects(readZip(new Blob(['just some text, long enough to look at'])), {message: NOT_A_BACKUP});
		await assert.rejects(readZip(new Blob(['tiny'])), {message: NOT_A_BACKUP});
	});

	// A ZIP another tool made, with its entry deflated (method 8).
	function deflatedZip() {
		const name = text('document.json');
		const raw = text('{"cards":[]}'.repeat(20));
		const packed = deflateRawSync(raw);
		const crc = crc32(raw);
		const local = new DataView(new ArrayBuffer(30));

		local.setUint32(0, 0x04034b50, true);
		local.setUint16(4, 20, true);
		local.setUint16(8, 8, true);
		local.setUint32(14, crc, true);
		local.setUint32(18, packed.length, true);
		local.setUint32(22, raw.length, true);
		local.setUint16(26, name.length, true);

		const central = new DataView(new ArrayBuffer(46));

		central.setUint32(0, 0x02014b50, true);
		central.setUint16(10, 8, true);
		central.setUint32(16, crc, true);
		central.setUint32(20, packed.length, true);
		central.setUint32(24, raw.length, true);
		central.setUint16(28, name.length, true);

		const dirAt = 30 + name.length + packed.length;
		const end = new DataView(new ArrayBuffer(22));

		end.setUint32(0, 0x06054b50, true);
		end.setUint16(8, 1, true);
		end.setUint16(10, 1, true);
		end.setUint32(12, 46 + name.length, true);
		end.setUint32(16, dirAt, true);

		return new Blob([local, name, packed, central, name, end]);
	}

	test('a compressed entry', async () => {
		await assert.rejects(readZip(deflatedZip()), {message: COMPRESSED});
	});
});
