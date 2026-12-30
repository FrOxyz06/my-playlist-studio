import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decodeText, readHistory } from '../src/core/reading.js';

const row = { endTime: '2026-01-01 10:00', artistName: 'Beyoncé', trackName: 'Déjà vu', msPlayed: 200000 }, text = JSON.stringify([row]), name = (bytes) => readHistory(decodeText(bytes)).plays[0].artist;
test('names survive whatever the file was saved as', () => {
  assert.equal(name(Buffer.from(text)), 'Beyoncé'); assert.equal(name(Buffer.from('\ufeff' + text)), 'Beyoncé'); assert.equal(name(Buffer.from(text, 'latin1')), 'Beyoncé');
  assert.equal(name(Buffer.from('\ufeff' + text, 'utf16le')), 'Beyoncé'); assert.equal(name(Buffer.from('\ufeff' + text, 'utf16le').swap16()), 'Beyoncé');
  assert.match(decodeText(Buffer.concat([Buffer.from('Beyoncé '), Buffer.from([0xff])])), /^Beyoncé/, 'one damaged byte does not spoil the rest');
});
test('a file without plays says why', () => {
  assert.throws(() => readHistory(' '), /empty/); assert.throws(() => readHistory(text.slice(0, 60)), /cut off or damaged/); assert.throws(() => readHistory('hello'), /not a Spotify/); assert.throws(() => readHistory('{"a":1}'), /not a Spotify/);
  for (const [rows, why] of [[[], /empty list/], [[{ ts: '2026-01-01T00:00:00Z', master_metadata_track_name: null, episode_name: 'Talk' }], /podcasts/], [[{ ...row, endTime: '1970-01-01 00:00' }], /usable date/], [[{ a: 1 }], /no songs/]]) assert.match(readHistory(JSON.stringify(rows)).problem, why);
  assert.equal(readHistory(text).problem, null);
});
