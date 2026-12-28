import assert from 'node:assert/strict';
import { test } from 'node:test';
import zlib from 'node:zlib';
import { addPlays, emptyLibrary, fromLegacy, parseRows, readFlag } from '../src/core/history.js';
import { songKey } from '../src/core/text.js';
import { readHistoryZip } from '../src/core/zip.js';

const basic = (artistName, trackName, endTime = '2026-01-02 03:04', msPlayed = 180000) => ({ artistName, trackName, endTime, msPlayed });
const extended = (artist, title, ts = '2026-01-02T03:04:31Z', ms = 180000, more = {}) => ({ ts, ms_played: ms, master_metadata_track_name: title, master_metadata_album_artist_name: artist, master_metadata_album_album_name: 'Album', spotify_track_uri: 'spotify:track:' + 'a'.repeat(22), ...more });

test('both Spotify formats are read; podcasts and broken rows are ignored', () => {
  const plays = parseRows([basic('A', 'One'), extended('B', 'Two', undefined, undefined, { skipped: true, reason_end: 'fwdbtn' }), { ts: '2026-01-01T00:00:00Z', ms_played: 5, episode_name: 'Podcast', master_metadata_track_name: null }, basic('A', 'Bad date', 'yesterday'), basic('', 'No artist'), null, 7]);
  assert.deepEqual(plays.map((p) => p.title), ['One', 'Two']);
  assert.equal(plays[0].date, Date.UTC(2026, 0, 2, 3, 4));
  assert.equal(plays[1].uri, 'spotify:track:' + 'a'.repeat(22));
  assert.equal(readFlag(plays[1].flags, 'skip'), 2);
  assert.equal(readFlag(plays[0].flags, 'skip'), 0, 'the basic export does not say whether a play was skipped');
  assert.throws(() => parseRows({ not: 'a list' }), /not a Spotify/);
});

test('importing the same history twice, or in both formats, counts each play once', () => {
  const first = addPlays(emptyLibrary(), parseRows([basic('A', 'One'), basic('A', 'One', '2026-01-03 03:04')]));
  assert.equal(first.added, 2);
  const again = addPlays(first.library, parseRows([basic('A', 'One')]));
  assert.deepEqual([again.added, again.duplicates], [0, 1]);
  const richer = addPlays(first.library, parseRows([extended('A', 'One', undefined, undefined, { skipped: false })]));
  assert.deepEqual([richer.added, richer.duplicates], [0, 1]);
  assert.equal(richer.library.tracks[0].uri, 'spotify:track:' + 'a'.repeat(22), 'the richer export adds the track link');
  assert.equal(readFlag(richer.library.flags[0], 'skip'), 1);
});

test('remasters and featured credits merge; live cuts and remixes stay separate', () => {
  assert.equal(songKey('Queen', 'Bohemian Rhapsody - Remastered 2011'), songKey('queen', 'Bohemian Rhapsody'));
  assert.equal(songKey('A', 'Song (feat. B)'), songKey('A', 'Song'));
  assert.notEqual(songKey('A', 'Song (Live)'), songKey('A', 'Song'));
  assert.notEqual(songKey('A', 'Song - Club Remix'), songKey('A', 'Song'));
  assert.notEqual(songKey('A', 'Alive'), songKey('A', 'Alive (Live)'));
  assert.equal(songKey('Beyoncé', 'Déjà Vu'), songKey('Beyonce', 'Deja Vu'));
  assert.notEqual(songKey('!!!', '???'), songKey('!!!', '!!!'));
  assert.notEqual(songKey('米津玄師', '海の幽霊'), songKey('米津玄師', '馬と鹿'));
});

test('data saved by version 1 is converted with plays, links and genre labels', () => {
  const uri = 'spotify:track:' + 'b'.repeat(22);
  const { library, genres } = fromLegacy({ plays: [{ title: 'One', artist: 'A', ms: 1000, date: 5, skipped: true, uri }, { title: 'Two', artist: 'B', ms: 2000, date: 4 }, { broken: true }], labels: { a: ['jazz'], b: [] } });
  assert.equal(library.song.length, 2);
  assert.equal(library.tracks.find((t) => t.title === 'One').uri, uri);
  assert.deepEqual(genres, { a: ['jazz'] });
  assert.deepEqual([...library.date], [4, 5]);
  assert.equal(fromLegacy(null).library.song.length, 0);
});

function zip(entries, { lie } = {}) {
  const parts = [], central = [];
  let at = 0;
  for (const { name, text, method = 8, encrypted } of entries) {
    const file = Buffer.from(name), plain = Buffer.from(text), packed = method === 8 ? zlib.deflateRawSync(plain) : plain, local = Buffer.alloc(30), head = Buffer.alloc(46);
    local.writeUInt32LE(0x04034b50); local.writeUInt16LE(method, 8); local.writeUInt16LE(file.length, 26);
    head.writeUInt32LE(0x02014b50); head.writeUInt16LE(encrypted ? 1 : 0, 8); head.writeUInt16LE(method, 10); head.writeUInt32LE(packed.length, 20); head.writeUInt32LE(lie ?? plain.length, 24); head.writeUInt16LE(file.length, 28); head.writeUInt32LE(at, 42);
    parts.push(local, file, packed); central.push(head, file); at += 30 + file.length + packed.length;
  }
  const end = Buffer.alloc(22), size = central.reduce((n, b) => n + b.length, 0);
  end.writeUInt32LE(0x06054b50); end.writeUInt16LE(entries.length, 10); end.writeUInt32LE(size, 12); end.writeUInt32LE(at, 16);
  const all = Buffer.concat([...parts, ...central, end]);
  return all.buffer.slice(all.byteOffset, all.byteOffset + all.length);
}
const HISTORY = { name: 'MyData/StreamingHistory_music_0.json', text: '[{"trackName":"Song"}]' };
test('a Spotify ZIP gives only listening history, never identity or payment files', async () => {
  for (const method of [0, 8]) {
    const found = await readHistoryZip(zip([{ name: 'MyData/Payments.json', text: '{"card":1}' }, { ...HISTORY, method }, { name: 'MyData/Identity.json', text: '{}' }]));
    assert.deepEqual(found.map((f) => f.name), [HISTORY.name]);
    assert.equal(JSON.parse(found[0].text)[0].trackName, 'Song');
  }
});
test('damaged, encrypted or dishonest ZIP files are refused with guidance', async () => {
  await assert.rejects(readHistoryZip(new TextEncoder().encode('bad zip').buffer), /Extract/);
  await assert.rejects(readHistoryZip(zip([{ ...HISTORY, method: 0 }], { lie: 1 })), /declared size/);
  await assert.rejects(readHistoryZip(zip([HISTORY], { lie: 3 })), /larger than it declares/);
  await assert.rejects(readHistoryZip(zip([{ ...HISTORY, encrypted: true }])), /Encrypted/);
  const cut = zip([HISTORY]); await assert.rejects(readHistoryZip(cut.slice(0, cut.byteLength - 30)), /Extract|damaged/);
});
