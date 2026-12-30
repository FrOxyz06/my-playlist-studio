// Minimal ZIP reader for Spotify exports. Reads JSON history entries in memory; nothing is written to disk.
import { decodeText } from './reading.js';

const MB = 1024 * 1024;
const LIMIT = { entry: 60 * MB, total: 600 * MB, files: 200 }; // Spotify writes about 12 MB per file

/** Yields one { name, text } at a time, so a large export never sits in memory unpacked. */
export async function* readHistoryZip(buffer) {
  const view = new DataView(buffer), bytes = new Uint8Array(buffer), decoder = new TextDecoder();
  let end = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--)
    if (view.getUint32(i, true) === 0x06054b50) { end = i; break; }
  if (end < 0) throw new Error('This ZIP could not be read. Extract it and choose the JSON files inside.');
  const count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true), total = 0;
  if (count === 65535 || at === 0xffffffff) throw new Error('This ZIP is too large to read directly. Extract it and choose the JSON files inside.');

  const ranges = [];
  for (let n = 0; n < count; n++) {
    if (at + 46 > bytes.length || view.getUint32(at, true) !== 0x02014b50) throw new Error('This ZIP is damaged. Download the export again.');
    const flags = view.getUint16(at + 8, true), method = view.getUint16(at + 10, true);
    const packed = view.getUint32(at + 20, true), size = view.getUint32(at + 24, true);
    const nameLength = view.getUint16(at + 28, true), extra = view.getUint16(at + 30, true), comment = view.getUint16(at + 32, true);
    const offset = view.getUint32(at + 42, true);
    if (at + 46 + nameLength + extra + comment > end) throw new Error('This ZIP is damaged. Download the export again.');
    const name = decoder.decode(bytes.subarray(at + 46, at + 46 + nameLength));
    at += 46 + nameLength + extra + comment;
    // Spotify puts identity and payment files in the same ZIP. Only streaming history is ever opened.
    if (!/streaming_?history[^/]*\.json$/i.test(name)) continue;
    if (flags & 1) throw new Error('Encrypted ZIP files are not supported.');
    total += size;
    if (size > LIMIT.entry || total > LIMIT.total) throw new Error('This history is too large to import at once. Extract it and import fewer files.');
    if (offset + 30 > bytes.length || view.getUint32(offset, true) !== 0x04034b50) throw new Error('This ZIP is damaged. Download the export again.');
    const start = offset + 30 + view.getUint16(offset + 26, true) + view.getUint16(offset + 28, true);
    if (start + packed > bytes.length) throw new Error('This ZIP is incomplete. Download the export again.');
    // Entries that share bytes, or hundreds of them, are how a small file unpacks into gigabytes.
    if (ranges.length >= LIMIT.files || ranges.some(([from, to]) => start < to && from < start + packed)) throw new Error('This ZIP is not a Spotify export. Download the export again.');
    ranges.push([start, start + packed]);
    yield { name, text: await inflate(bytes.subarray(start, start + packed), method, size) };
  }
}

async function inflate(payload, method, size) {
  if (method === 0) {
    if (payload.length !== size) throw new Error('This ZIP entry does not match its declared size.');
    return decodeText(payload);
  }
  if (method !== 8) throw new Error('This ZIP uses an unsupported compression. Extract it and choose the JSON files inside.');
  const reader = new Blob([payload]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
  const out = new Uint8Array(size);
  let length = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (length + value.length > size) { await reader.cancel(); throw new Error('This ZIP entry is larger than it declares.'); }
    out.set(value, length);
    length += value.length;
  }
  if (length !== size) throw new Error('This ZIP entry is incomplete.');
  return decodeText(out);
}
