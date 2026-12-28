import assert from 'node:assert/strict';
import { test } from 'node:test';
import { alternatives, compose } from '../src/core/compose.js';
import { anchors, mergeCandidates } from '../src/core/discover.js';
import { createEngine } from '../src/core/engine.js';
import { backtest } from '../src/core/evaluate.js';
import { addPlays, emptyLibrary } from '../src/core/history.js';
import { overview, searchLibrary, suspects, timeline } from '../src/core/insights.js';
import { sampleLibrary } from '../src/core/sample.js';
import { artistKey, fold, songKey } from '../src/core/text.js';

const DAY = 86400000, NOW = Date.UTC(2026, 5, 1, 20);
/** plays: [artist, title, days ago, minutes into the session, ms] */
const build = (plays, options) => ({ ...createEngine(addPlays(emptyLibrary(), plays.map(([artist, title, ago, minute = 0, ms = 200000]) => ({ artist, title, album: null, uri: null, ms, flags: 0, date: NOW - ago * DAY + minute * 60000 }))).library, options), fold, clock: NOW });
const { library, genres } = sampleLibrary({ end: NOW }), engine = { ...createEngine(library, { genres }), fold, clock: NOW };
const keys = (result) => result.tracks.map((t) => t.key), byArtist = (tracks) => { const n = {}; for (const t of tracks) n[artistKey(t.artist)] = (n[artistKey(t.artist)] || 0) + 1; return n; };

test('a playlist has the asked length, no repeats, and respects the artist limit', () => {
  for (const flavor of ['favorites', 'lately', 'forgotten', 'surprise']) {
    const result = compose(engine, { flavor, length: 25, perArtist: 2 });
    assert.equal(result.tracks.length, 25, flavor);
    assert.equal(new Set(keys(result)).size, 25, flavor);
    assert.ok(Math.max(...Object.values(byArtist(result.tracks))) <= 2, flavor);
  }
});
test('the same recipe and salt give the same playlist; a new salt changes it', () => {
  const recipe = { flavor: 'surprise', length: 20, salt: 7 };
  assert.deepEqual(keys(compose(engine, recipe)), keys(compose(engine, recipe)));
  assert.notDeepEqual(keys(compose(engine, recipe)), keys(compose(engine, { ...recipe, salt: 8 })));
});
test('forgotten holds only songs unplayed for sixty days; lately holds recent ones', () => {
  const last = (t) => engine.profile.last[engine.index.get(t.key)];
  assert.ok(compose(engine, { flavor: 'forgotten' }).tracks.every((t) => engine.profile.now - last(t) > 60 * DAY));
  assert.ok(compose(engine, { flavor: 'lately' }).tracks.every((t) => engine.profile.now - last(t) < 60 * DAY));
});
test('a chosen song opens the playlist once and counts toward its length', () => {
  const t = library.tracks[3], result = compose(engine, { seeds: [{ type: 'song', key: t.key, title: t.title, artist: t.artist }], length: 10 });
  assert.equal(result.tracks[0].key, t.key);
  assert.equal(result.tracks.length, 10);
  assert.equal(keys(result).filter((k) => k === t.key).length, 1);
  const stranger = compose(engine, { seeds: [{ type: 'song', title: 'Never Heard', artist: 'Nobody' }], length: 1 });
  assert.equal(stranger.tracks[0].title, 'Never Heard');
});
test('songs played together rank above songs that are merely popular', () => {
  const plays = [];
  for (let d = 1; d <= 12; d++) plays.push(['A', 'Seed', d, 0], ['B', 'Partner', d, 4], ['C', 'Partner Two', d, 8], ['Z', 'Hit', d, 600], ['Y', 'Hit Two', d, 604], ['Z', 'Hit', d + 0.4, 600]);
  const result = compose(build(plays), { seeds: [{ type: 'song', artist: 'A', title: 'Seed' }], length: 3, order: 'ranked' });
  assert.deepEqual(keys(result).slice(1).sort(), [songKey('B', 'Partner'), songKey('C', 'Partner Two')].sort());
  assert.match(result.tracks[1].reason.text, /around Seed/);
});
test('a chosen artist leads the playlist, or fills it when asked; a genre keeps to its artists', () => {
  for (const { artist: name } of library.tracks.slice(0, 5)) {
    const seeds = [{ type: 'artist', name }], mix = compose(engine, { seeds, length: 10, perArtist: 1 });
    assert.equal(byArtist(mix.tracks)[artistKey(name)], 4);
    assert.equal(mix.tracks[0].artist, name);
    const all = compose(engine, { seeds, length: 10, perArtist: 1, onlySeeds: true });
    assert.deepEqual(Object.keys(byArtist(all.tracks)), [artistKey(name)]);
  }
  const genre = Object.values(genres)[0][0], inGenre = compose(engine, { seeds: [{ type: 'genre', name: genre }], length: 10 });
  assert.ok(inGenre.tracks.length > 0);
  assert.ok(inGenre.tracks.every((t) => genres[artistKey(t.artist)].includes(genre)));
});
test('locked songs keep their place and removed songs stay out', () => {
  const before = compose(engine, { length: 12 }), locked = [{ index: 4, track: before.tracks[4] }], exclude = [before.tracks[0].key];
  const after = compose(engine, { length: 12, salt: 99, locked, exclude });
  assert.equal(after.tracks[4].key, before.tracks[4].key);
  assert.ok(!keys(after).includes(exclude[0]));
});
test('never-suggest is absolute, and muted listening stops shaping taste', () => {
  const top = compose(engine, { length: 5, order: 'ranked' }).tracks[0];
  const never = { ...createEngine(library, { never: { songs: new Set([top.key]), artists: new Set([artistKey(library.tracks[1].artist)]) } }), clock: NOW };
  const result = compose(never, { length: 60, perArtist: 9 });
  assert.ok(!keys(result).includes(top.key));
  assert.ok(result.tracks.every((t) => artistKey(t.artist) !== artistKey(library.tracks[1].artist)));
  const muted = { ...createEngine(library, { muted: { songs: new Set([top.key]), artists: new Set() } }), clock: NOW };
  assert.ok(!keys(compose(muted, { length: 60, perArtist: 9 })).includes(top.key));
});
test('explicit feedback moves a song up or down', () => {
  const t = compose(engine, { length: 30, order: 'ranked' }).tracks[12], rank = (value) => keys(compose({ ...engine, feedback: { songs: { [t.key]: value }, artists: {}, shown: {} } }, { length: 60, perArtist: 9, order: 'ranked' })).indexOf(t.key);
  assert.ok(rank(3) < rank(0));
  const low = rank(-4); assert.ok(low === -1 || low > rank(0));
});
test('a chosen period uses only songs played in it, in the listener’s own time', () => {
  const period = { from: NOW - 200 * DAY, to: NOW - 170 * DAY }, result = compose(engine, { period, length: 15 }), played = new Set();
  for (let i = 0; i < library.song.length; i++) { const t = library.date[i] - library.ms[i]; if (t >= period.from && t < period.to) played.add(library.tracks[library.song[i]].key); }
  assert.ok(result.tracks.length && keys(result).every((k) => played.has(k)));
});
test('skips do not count as liking a song', () => {
  const plays = [];
  for (let d = 1; d <= 20; d++) plays.push(['Skip', 'Never Finished', d, 0, 4000], ['Keep', 'Finished', d, 3, 200000]);
  assert.deepEqual(compose(build(plays), { length: 5 }).tracks.map((t) => t.title), ['Finished']);
});
test('short history is reported, never padded with repeats', () => {
  const result = compose(build([['A', 'One', 1], ['B', 'Two', 2]]), { length: 10 });
  assert.equal(result.tracks.length, 2);
  assert.deepEqual(result.notes[0], { kind: 'short', wanted: 10, got: 2 });
  assert.equal(compose(build([]), {}).tracks.length, 0);
});
test('artists are never back to back when it can be avoided', () => {
  const { tracks } = compose(engine, { length: 30, perArtist: 3 });
  assert.ok(tracks.every((t, i) => !i || artistKey(t.artist) !== artistKey(tracks[i - 1].artist)));
});

const list = (...titles) => titles.map((title, i) => ({ title, artist: 'New Artist ' + i }));
test('discovery offers only unheard songs and rewards agreement between lists', () => {
  const [a, b] = anchors(engine, { seeds: [] }), known = library.tracks[0];
  assert.notEqual(artistKey(a.artist), artistKey(b.artist));
  const pool = mergeCandidates(engine, [{ anchor: a, tracks: [{ title: known.title, artist: known.artist }, ...list('Solo', 'Both')] }, { anchor: b, tracks: [{ title: 'Both', artist: 'New Artist 1' }] }]);
  assert.ok(!pool.some((t) => t.key === known.key), 'a song already played is not a discovery');
  assert.equal(pool[0].title, 'Both');
  assert.deepEqual(pool[0].because, [b.title, a.title], 'the stronger link is named first');
  const result = compose(engine, { newness: 0.5, length: 4 }, pool);
  assert.equal(result.tracks.filter((t) => t.isNew).length, 2);
  const none = compose(engine, { newness: 1, length: 5 }, []);
  assert.equal(none.notes[0].kind, 'few-new');
  assert.equal(none.tracks.length, 5, 'known songs fill in and the note says so');
});
test('swap suggestions leave out everything already in the playlist', () => {
  const { tracks } = compose(engine, { length: 15 }), offers = alternatives(engine, { length: 15 }, tracks, 6);
  assert.ok(offers.length >= 3);
  assert.ok(offers.every((o) => !tracks.some((t) => t.key === o.key)));
});

test('the timeline accounts for every counted hour', () => {
  const t = timeline(engine), shown = t.rest.reduce((a, b) => a + b, 0) + t.layers.flatMap((l) => l.values).reduce((a, b) => a + b, 0);
  let counted = 0; for (let i = 0; i < library.song.length; i++) if (engine.signals.value[i]) counted += library.ms[i] / 3600000;
  assert.ok(Math.abs(shown - counted) < 1e-6);
  assert.equal(t.layers.length, 7);
  assert.ok(overview(engine).hours >= counted);
  assert.equal(overview(engine, { from: 0, to: 1 }).plays, 0);
});
test('search finds words in any order and ignores accents', () => {
  const e = build([['Beyoncé', 'Déjà Vu', 1], ['Other', 'Song', 1]]);
  assert.equal(searchLibrary(e, 'vu beyonce').songs[0].title, 'Déjà Vu');
  assert.equal(searchLibrary(e, 'zzz').songs.length, 0);
});
test('one-day loops are offered for review, steady favorites are not', () => {
  const plays = [];
  for (let i = 0; i < 14; i++) plays.push(['Toddler', 'Loop', 5, i * 4]);
  for (let d = 1; d < 30; d++) plays.push(['A', 'Steady', d]);
  assert.deepEqual(suspects(build(plays)).map((s) => s.title), ['Loop']);
});
test('the in-app test never lets a playlist see the month it is judged on', () => {
  const months = backtest(library, { max: 3 });
  assert.equal(months.length, 3);
  const { asOf } = months[0], cut = createEngine(library, { asOf });
  assert.ok(cut.profile.end < library.song.length && library.date[cut.profile.end - 1] < asOf);
  assert.ok(months.every((m) => m.hits <= m.length && m.chance >= 0 && m.chance <= 1));
});
