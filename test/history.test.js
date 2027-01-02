import assert from 'node:assert/strict';
import { test } from 'node:test';
import zlib from 'node:zlib';
import { addPlays, emptyLibrary, fromLegacy, parseRows, readFlag, refresh } from '../src/core/history.js';
import { songKey, splitTitle, words } from '../src/core/text.js';
import { readHistoryZip as readZip } from '../src/core/zip.js';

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
  const uri = 'spotify:track:' + 'b'.repeat(22), T = Date.UTC(2024, 0, 1);
  const { library, genres } = fromLegacy({ plays: [{ title: 'One', artist: 'A', ms: 1000, date: T + 5, skipped: true, uri }, { title: 'Two', artist: 'B', ms: 2000, date: T + 4 }, { broken: true }], labels: { a: ['jazz'], b: [] } });
  assert.equal(library.song.length, 2);
  assert.equal(library.tracks.find((t) => t.title === 'One').uri, uri);
  assert.deepEqual({ ...genres }, { a: ['jazz'] });
  assert.deepEqual([...library.date], [T + 4, T + 5]);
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
const readHistoryZip = (buffer) => Array.fromAsync(readZip(buffer));
const HISTORY = { name: 'MyData/StreamingHistory_music_0.json', text: '[{"trackName":"Song"}]' };
test('a history file inside a ZIP is read whatever it was saved as', async () => {
  const text = '[{"trackName":"Déjà Vu","artistName":"Beyoncé"}]';
  for (const saved of [Buffer.from(text), Buffer.from('\ufeff' + text, 'utf16le'), Buffer.from(text, 'latin1')]) for (const method of [0, 8]) {
    const [found] = await readHistoryZip(zip([{ name: HISTORY.name, text: saved, method }]));
    assert.equal(JSON.parse(found.text)[0].artistName, 'Beyoncé');
  }
});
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

test('a ZIP whose entries share data, or that holds hundreds of them, is refused', async () => {
  const twice = new Uint8Array(zip([HISTORY, { ...HISTORY, name: 'MyData/StreamingHistory_music_1.json' }])), view = new DataView(twice.buffer);
  const second = twice.findLastIndex((_, i) => i + 4 <= twice.length && view.getUint32(i, true) === 0x02014b50);
  view.setUint32(second + 42, 0, true); // the second entry now points at the first one's data
  await assert.rejects(readHistoryZip(twice.buffer), /not a Spotify export/);
  await assert.rejects(readHistoryZip(zip(Array.from({ length: 201 }, (_, i) => ({ ...HISTORY, name: `MyData/StreamingHistory_music_${i}.json` })))), /not a Spotify export/);
});
test('plays with impossible dates are left out, and endless names are cut', () => {
  const plays = parseRows([extended('A', 'Fine'), extended('A', 'Future', '+275760-01-01T00:00:00Z'), extended('A', 'Old', '1970-01-01T00:00:00Z'), extended('A', 'x'.repeat(90000), undefined, 180001)]);
  assert.deepEqual(plays.map((p) => p.title.length), [4, 500]);
});
test('words keep the signs that tell songs apart in other scripts', () => {
  assert.notEqual(songKey('A', 'की'), songKey('A', 'का'), 'Hindi');
  assert.notEqual(songKey('A', 'ที่'), songKey('A', 'ทา'), 'Thai');
  assert.equal(songKey('A', 'مُحَمَّد'), songKey('A', 'محمد'), 'Arabic vowel points are optional');
  assert.deepEqual(words('दिल से'), ['दिल', 'से']);
});
test('a title with several dashes loses only its notes', () => {
  assert.equal(splitTitle('The Planets - Mars - 2011 Remaster').base, 'The Planets - Mars');
  assert.notEqual(songKey('A', 'The Planets - Mars - 2011 Remaster'), songKey('A', 'The Planets - Venus - 2011 Remaster'));
  const started = performance.now(); splitTitle(' '.repeat(50000) + 'x' + ' '.repeat(50000) + '- y'); assert.ok(performance.now() - started < 200, 'long runs of spaces are not slow');
});
test('a library saved under older rules is brought up to date once', () => {
  const { library } = addPlays(emptyLibrary(), parseRows([extended('A', 'One'), extended('A', 'Two', '2026-01-03T00:00:00Z')]));
  assert.equal(refresh(library), library, 'nothing to do');
  library.tracks[1].key = 'stale';
  const fixed = refresh(library);
  assert.deepEqual(fixed.tracks.map((t) => t.key), [songKey('A', 'One'), songKey('A', 'Two')]); assert.equal(fixed.song.length, 2);
});

/* The same play or another one. The basic export knows the minute, the extended one the exact time. */
const at = (time, ms = 2000, more = { skipped: true, reason_end: 'fwdbtn' }) => extended('A', 'One', '2026-01-02T' + time + 'Z', ms, more), rough = (time, ms = 2000) => basic('A', 'One', '2026-01-02 ' + time, ms);
const join = (...imports) => imports.reduce((library, rows) => addPlays(library, parseRows(rows)).library, emptyLibrary());
const times = (library) => [...library.date].map((d) => new Date(d).toISOString().slice(11, 19));

test('two plays of a song within one minute are two plays when their exact times are known', () => {
  const both = [at('03:04:10'), at('03:04:40')], first = addPlays(emptyLibrary(), parseRows(both));
  assert.deepEqual([first.added, first.duplicates], [2, 0]); assert.deepEqual(times(first.library), ['03:04:10', '03:04:40']);
  const again = addPlays(first.library, parseRows(both)); assert.deepEqual([again.added, again.duplicates], [0, 2], 'the same file brings nothing new');
  assert.deepEqual(times(join([at('03:04:00'), at('03:04:20'), at('03:04:40'), at('03:04:40')])), ['03:04:00', '03:04:20', '03:04:40'], 'one of them on the minute');
  assert.deepEqual(times(join([at('03:04:59'), at('03:05:00')])), ['03:04:59', '03:05:00']);
});
test('a play from the basic export is one of the exact ones, in whatever order they come', () => {
  const exact = [at('03:04:10'), at('03:04:40')], minute = [rough('03:04')], all = ['03:04:10', '03:04:40'];
  for (const library of [join(minute, exact), join(exact, minute), join([...minute, ...exact]), join([exact[0], ...minute, exact[1]]), join(minute, [exact[0]], minute, [exact[1]], minute, exact)]) {
    assert.deepEqual(times(library), all); assert.deepEqual([...library.flags].map((f) => readFlag(f, 'skip')), [2, 2]); assert.equal(library.tracks[0].album, 'Album');
  }
  assert.equal(join(minute, minute).song.length, 1); assert.deepEqual(times(join(minute, [at('03:05:01')])), ['03:04:00', '03:05:01'], 'another minute is another play');
  assert.equal(join(minute, [at('03:04:10', 2001)]).song.length, 2, 'another length too');
});
test('a library stored by an earlier version keeps its plays, and its export brings back what was merged', () => {
  const stored = join([at('03:04:10')]), { added, library } = addPlays(structuredClone(stored), parseRows([at('03:04:10'), at('03:04:40')]));
  assert.equal(added, 1); assert.deepEqual(times(library), ['03:04:10', '03:04:40']);
  assert.equal(refresh(library), library); const moved = { ...library, tracks: library.tracks.map((t) => ({ ...t, key: 'older rule' })) };
  assert.deepEqual(times(refresh(moved)), ['03:04:10', '03:04:40'], 'also when it is brought up to date');
});
test('plays from version 1 keep their exact times and are completed by the extended export', () => {
  const old = (time, skipped) => ({ title: 'One', artist: 'A', ms: 2000, date: Date.parse('2026-01-02T' + time + 'Z'), skipped, uri: '' });
  const { library } = fromLegacy({ plays: [old('03:04:10', true), old('03:04:40', false)] }); assert.equal(library.song.length, 2);
  const more = addPlays(library, parseRows([at('03:04:10', 2000, { skipped: true, shuffle: true, reason_end: 'fwdbtn' }), at('03:04:40')])); assert.equal(more.added, 0);
  assert.deepEqual([...more.library.flags].map((f) => [readFlag(f, 'skip'), readFlag(f, 'shuffle'), readFlag(f, 'end')]), [[2, 2, 2], [2, 0, 2]]);
});
