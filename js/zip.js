// A small ZIP writer and reader for the backup file (js/backup.js; DESIGN.md
// section 9, "Full backup"; Eric, 2026-12-10). Store only, no compression:
// nearly all of a backup is WebP photos, which are compressed already, and
// deflating them would cost a phone seconds for a few bytes. No library, so
// nothing new is fetched or cached.
//
// The writer builds the file as a Blob from parts (each header as a small
// Uint8Array, each file as its own Blob), never as one string or one joined
// ArrayBuffer: a backup with every photo can be about 100 MB, and a phone
// that copies that into one buffer may run out of memory. The browser keeps
// a Blob's parts where it likes (on disk when large), and slicing the File
// the reader is given reads only the part asked for.
//
// The reader takes only what this writer makes: a single-disk archive whose
// every entry is stored (method 0) with the sizes in its headers. Anything
// else (deflated entries, ZIP64, a split archive, a file that is no ZIP)
// is refused with a message the person can read, so a backup made by
// another app, or one a computer re-zipped, is never half read.
//
// Pure apart from Blob, TextEncoder, and TextDecoder, which Node has, so Node
// tests it (tests/zip.test.mjs).

const LOCAL = 0x04034b50;
const CENTRAL = 0x02014b50;
const END = 0x06054b50;
const UTF8_FLAG = 0x0800;
const VERSION = 20;

export const NOT_A_BACKUP = 'This file is not a backup from this app.';
export const COMPRESSED = 'This backup was changed by another program (it is compressed), so it cannot be read. Use the file the app saved.';

// ------------------------------------------------------------- CRC-32

let table = null;

function crcTable() {
	if (!table) {
		table = new Uint32Array(256);

		for (let n = 0; n < 256; n++) {
			let c = n;

			for (let k = 0; k < 8; k++) {
				c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
			}

			table[n] = c >>> 0;
		}
	}

	return table;
}

// The CRC-32 (the ZIP and PNG one) of `bytes`, carried on from `crc` so a
// file can be fed in parts.
export function crc32(bytes, crc = 0) {
	const t = crcTable();
	let c = (crc ^ 0xffffffff) >>> 0;

	for (let i = 0; i < bytes.length; i++) {
		c = t[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
	}

	return (c ^ 0xffffffff) >>> 0;
}

// ------------------------------------------------------------- writing

// MS-DOS time and date, as ZIP keeps them (local time, two-second steps).
function dosTime(date) {
	const d = date instanceof Date && !Number.isNaN(date.getTime()) ? date : new Date();
	const year = Math.min(Math.max(d.getFullYear(), 1980), 2107);

	return {
		date: ((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
		time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1),
	};
}

const encoder = new TextEncoder();

async function bytesOf(data) {
	if (typeof data === 'string') {
		return encoder.encode(data);
	}

	if (data instanceof Uint8Array) {
		return data;
	}

	if (data instanceof ArrayBuffer) {
		return new Uint8Array(data);
	}

	return new Uint8Array(await data.arrayBuffer());
}

function header(size) {
	const bytes = new Uint8Array(size);

	return {bytes, view: new DataView(bytes.buffer)};
}

// A writer: add(name, data) for each file, in order, then blob(). data is a
// string (written as UTF-8), bytes, or a Blob. Only one file's bytes are
// held at a time, to work out its CRC; the Blob keeps the parts.
export function zipWriter({date = new Date()} = {}) {
	const parts = [];
	const central = [];
	const {date: dosDate, time: dosClock} = dosTime(date);
	let offset = 0;
	const names = new Set();

	return {
		async add(name, data) {
			const nameBytes = encoder.encode(name);

			if (!name || names.has(name)) {
				throw new Error(`A ZIP entry needs a name of its own: ${name}`);
			}

			names.add(name);

			const bytes = await bytesOf(data);
			const crc = crc32(bytes);
			const size = bytes.length;

			if (offset + size > 0xfffffff0) {
				throw new Error('The backup is too large for one file (over 4 GB).');
			}

			const local = header(30 + nameBytes.length);

			local.view.setUint32(0, LOCAL, true);
			local.view.setUint16(4, VERSION, true);
			local.view.setUint16(6, UTF8_FLAG, true);
			local.view.setUint16(8, 0, true);
			local.view.setUint16(10, dosClock, true);
			local.view.setUint16(12, dosDate, true);
			local.view.setUint32(14, crc, true);
			local.view.setUint32(18, size, true);
			local.view.setUint32(22, size, true);
			local.view.setUint16(26, nameBytes.length, true);
			local.view.setUint16(28, 0, true);
			local.bytes.set(nameBytes, 30);

			parts.push(local.bytes, data instanceof Blob ? data : bytes);
			central.push({crc, nameBytes, offset, size});
			offset += local.bytes.length + size;
		},

		blob(type = 'application/zip') {
			const start = offset;
			let length = 0;
			const records = central.map(({crc, nameBytes, offset: at, size}) => {
				const record = header(46 + nameBytes.length);

				record.view.setUint32(0, CENTRAL, true);
				record.view.setUint16(4, VERSION, true);
				record.view.setUint16(6, VERSION, true);
				record.view.setUint16(8, UTF8_FLAG, true);
				record.view.setUint16(10, 0, true);
				record.view.setUint16(12, dosClock, true);
				record.view.setUint16(14, dosDate, true);
				record.view.setUint32(16, crc, true);
				record.view.setUint32(20, size, true);
				record.view.setUint32(24, size, true);
				record.view.setUint16(28, nameBytes.length, true);
				record.view.setUint32(42, at, true);
				record.bytes.set(nameBytes, 46);
				length += record.bytes.length;

				return record.bytes;
			});

			const end = header(22);

			end.view.setUint32(0, END, true);
			end.view.setUint16(8, central.length, true);
			end.view.setUint16(10, central.length, true);
			end.view.setUint32(12, length, true);
			end.view.setUint32(16, start, true);

			return new Blob([...parts, ...records, end.bytes], {type});
		},
	};
}

// The whole archive at once, for small files and tests: files is
// [{name, data}].
export async function zipBlob(files, options) {
	const writer = zipWriter(options);

	for (const {data, name} of files) {
		await writer.add(name, data);
	}

	return writer.blob();
}

// ------------------------------------------------------------- reading

const refuse = (message) => Object.assign(new Error(message), {zip: true});

async function bytesAt(blob, start, end) {
	return new Uint8Array(await blob.slice(start, end).arrayBuffer());
}

// Reads the central directory of `blob` (a File the person picked) and
// returns {names, has(name), blob(name), bytes(name), text(name), json(name)}.
// Each read slices the File at that entry, so a 100 MB backup is never read
// whole. bytes, text, and json check the entry's CRC-32; blob does not
// (a photo is checked by the browser that decodes it).
export async function readZip(blob) {
	if (!blob || typeof blob.slice !== 'function' || blob.size < 22) {
		throw refuse(NOT_A_BACKUP);
	}

	// The end record is the last 22 bytes when there is no comment, which
	// this writer never adds; a comment up to 64 KB is looked through too.
	const tailStart = Math.max(0, blob.size - 22 - 0xffff);
	const tail = await bytesAt(blob, tailStart, blob.size);
	const tailView = new DataView(tail.buffer);
	let endAt = -1;

	for (let i = tail.length - 22; i >= 0; i--) {
		if (tailView.getUint32(i, true) === END) {
			endAt = i;
			break;
		}
	}

	if (endAt < 0) {
		throw refuse(NOT_A_BACKUP);
	}

	const disk = tailView.getUint16(endAt + 4, true);
	const count = tailView.getUint16(endAt + 10, true);
	const dirSize = tailView.getUint32(endAt + 12, true);
	const dirAt = tailView.getUint32(endAt + 16, true);

	if (disk !== 0 || count === 0xffff || dirAt === 0xffffffff || dirAt + dirSize > blob.size) {
		throw refuse(NOT_A_BACKUP);
	}

	const dir = await bytesAt(blob, dirAt, dirAt + dirSize);
	const view = new DataView(dir.buffer);
	const decoder = new TextDecoder();
	const entries = new Map();
	let at = 0;

	for (let n = 0; n < count; n++) {
		if (at + 46 > dir.length || view.getUint32(at, true) !== CENTRAL) {
			throw refuse(NOT_A_BACKUP);
		}

		const method = view.getUint16(at + 10, true);
		const flags = view.getUint16(at + 8, true);
		const crc = view.getUint32(at + 16, true);
		const packed = view.getUint32(at + 20, true);
		const size = view.getUint32(at + 24, true);
		const nameLength = view.getUint16(at + 28, true);
		const extraLength = view.getUint16(at + 30, true);
		const commentLength = view.getUint16(at + 32, true);
		const offset = view.getUint32(at + 42, true);
		const name = decoder.decode(dir.subarray(at + 46, at + 46 + nameLength));

		// Encrypted, deflated, or with sizes only after the data: not ours.
		if (method !== 0 || packed !== size || (flags & 0x0001)) {
			throw refuse(COMPRESSED);
		}

		entries.set(name, {crc, offset, size});
		at += 46 + nameLength + extraLength + commentLength;
	}

	// Where each entry's data starts: after its local header, whose name and
	// extra field may differ in length from the central record's.
	async function dataRange(name) {
		const entry = entries.get(name);

		if (!entry) {
			throw refuse(`The backup has no ${name}.`);
		}

		if (entry.start === undefined) {
			const local = await bytesAt(blob, entry.offset, entry.offset + 30);
			const localView = new DataView(local.buffer);

			if (local.length < 30 || localView.getUint32(0, true) !== LOCAL || localView.getUint16(8, true) !== 0) {
				throw refuse(NOT_A_BACKUP);
			}

			entry.start = entry.offset + 30 + localView.getUint16(26, true) + localView.getUint16(28, true);

			if (entry.start + entry.size > blob.size) {
				throw refuse(NOT_A_BACKUP);
			}
		}

		return entry;
	}

	async function bytes(name) {
		const entry = await dataRange(name);
		const data = await bytesAt(blob, entry.start, entry.start + entry.size);

		if (crc32(data) !== entry.crc) {
			throw refuse(`${name} in the backup is damaged.`);
		}

		return data;
	}

	return {
		async blob(name, type = '') {
			const entry = await dataRange(name);

			return blob.slice(entry.start, entry.start + entry.size, type);
		},
		bytes,
		has: (name) => entries.has(name),
		async json(name) {
			try {
				return JSON.parse(decoder.decode(await bytes(name)));
			}
			catch (err) {
				throw err && err.zip ? err : refuse(`${name} in the backup cannot be read.`);
			}
		},
		names: [...entries.keys()],
		size: (name) => (entries.get(name) || {size: 0}).size,
		text: async (name) => decoder.decode(await bytes(name)),
	};
}
