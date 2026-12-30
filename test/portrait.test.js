import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createEngine } from '../src/core/engine.js';
import { addPlays, emptyLibrary } from '../src/core/history.js';
import { artistStory, everyArtist, genreMap, genreStory, genreTitle, home as shelves, songOfTheDay } from '../src/core/portrait.js';
import { sampleLibrary } from '../src/core/sample.js';
import { artistKey, table } from '../src/core/text.js';

/** All of Home: the song of the day and the shelves under it. */
const home = (engine, options) => ({ today: songOfTheDay(engine, options), ...shelves(engine, options) });
const DAY = 86400000, NOW = Date.UTC(2026, 5, 1, 20), nothing = () => ({ songs: new Set(), artists: new Set() });
/** plays: [artist, title, days ago, minutes into the session] */
const build = (plays, genres = {}) => createEngine(addPlays(emptyLibrary(), plays.map(([artist, title, ago, minute = 0]) => (
  { artist, title, album: null, uri: null, ms: 200000, flags: 0, date: NOW - ago * DAY + minute * 60000 }))).library,
    { genres: table(genres) });
const today = (extra = {}) => ({ now: NOW, never: nothing(), genres: [], ...extra });
const { library, genres } = sampleLibrary({ end: NOW }), sample = createEngine(library, { genres });

test('Home stays the same all day, and changes with the date and when asked for another song', () => {
  const one = home(sample, today()), again = home(sample, today({ now: NOW + 60000 }));
  assert.deepEqual(one, again);
  assert.notEqual(home(sample, today({ now: NOW + DAY })).today.song.key, one.today.song.key);
  assert.equal(songOfTheDay(sample, today()).song.key, one.today.song.key);
  assert.notEqual(songOfTheDay(sample, today({ skip: 1 })).song.key, one.today.song.key);
});
test('ready playlists are complete, each led by another artist, and hold no song twice', () => {
  const { mixes, artists } = home(sample, today({ genres: ['house'] }));
  assert.equal(mixes.length, 6);
  assert.equal(new Set(mixes.map((m) => artistKey(m.tracks[0].artist))).size, 6);
  for (const { tracks, name } of mixes) { assert.ok(tracks.length >= 6, name);
  assert.equal(new Set(tracks.map((t) => t.key)).size, tracks.length, name); }
  assert.equal(artists.length, 8);
  assert.ok(artists.every((a) => a.best && a.plays > 0));
});
test('the song of the day is one that was loved and left; with none of those, a favourite', () => {
  const left = Array.from({ length: 12 }, (_, i) => ['Lost', 'Old one', 100 + i]),
    now = Array.from({ length: 12 }, (_, i) => ['Here', 'New one', i]);
  const { today: pick } = home(build([...left, ...now]), today());
  assert.equal(pick.song.title, 'Old one'); assert.equal(pick.song.forgotten, true); assert.equal(pick.song.plays, 12);
  assert.equal(pick.choices, 1);
  const { today: other } = home(build(now), today());
  assert.equal(other.song.title, 'New one'); assert.equal(other.song.forgotten, false);
});
test('what someone never wants suggested is not brought back', () => {
  const engine = build([...Array.from({ length: 9 }, (_, i) => ['Lost', 'Old one', 100 + i]), ['Here', 'New one', 0]]),
    never = { songs: new Set(), artists: new Set(['lost']) };
  const { today: pick, artists } = home(engine, today({ never }));
  assert.equal(pick.song.title, 'New one');
  assert.ok(!artists.some((a) => a.key === 'lost'));
  assert.equal(home(engine, today({ never: { songs: new Set(), artists: new Set(['lost', 'here']) } })).today.song, null);
});
test('an artist page counts plays, songs and dates, and names who they are played beside', () => {
  const plays = []; for (let d = 0; d < 90; d++) plays.push(['A', d % 3 ? 'One' : 'Two', d, 0], ['B', 'Beside', d, 4], ['C', 'Third', d, 8],
    ['D', 'Fourth', d, 12], ['E', 'Fifth', d, 16]);
  const a = artistStory(build(plays, { a: ['jazz'] }), 'a');
  assert.equal(a.plays, 90); assert.equal(a.songs, 2); assert.deepEqual(a.top.map((t) => [t.title, t.plays]), [['One', 60], ['Two', 30]]);
  assert.equal(a.first, NOW - 89 * DAY); assert.equal(a.last, NOW); assert.equal(a.rank, 1); assert.deepEqual(a.genres, ['jazz']);
  assert.equal(a.top[0].ms, 60 * 200000);
  assert.equal(a.curve.values.reduce((x, y) => x + y, 0), 90, 'every play is in the curve');
  assert.deepEqual(a.beside.map((b) => b.name).sort(), ['B', 'C', 'D', 'E']);
  assert.equal(artistStory(build(plays), 'nobody'), null);
});
test('an empty history gives empty pages, not errors', () => {
  const engine = build([]), page = home(engine, today());
  assert.deepEqual([page.today.song, page.mixes, page.artists], [null, [], []]);
  assert.equal(artistStory(engine, 'a'), null);
  assert.deepEqual(genreMap(engine), { leading: [], others: [] });
  assert.equal(genreStory(engine, 'jazz'), null);
  assert.deepEqual(everyArtist(engine), []);
});
test('one song is enough for every page', () => {
  const engine = build([['Solo', 'Only', 0]], { solo: ['Jazz'] }), page = home(engine, today()), a = artistStory(engine, 'solo');
  assert.equal(page.today.song.title, 'Only'); assert.equal(page.today.choices, 1); assert.deepEqual(page.today.beside, []);
  assert.deepEqual(page.mixes, []);
  assert.equal(a.plays, 1); assert.equal(a.curve, null, 'one day has no shape'); assert.deepEqual(a.beside, []);
  const { leading } = genreMap(engine);
  assert.deepEqual([leading.length, leading[0].name, leading[0].share], [1, 'jazz', 1]);
});
test('one day of listening works too', () => {
  const engine = build(Array.from({ length: 30 }, (_, i) => ['Artist ' + (i % 5), 'Song ' + (i % 15), 0, i * 4])),
    page = home(engine, today());
  assert.ok(page.today.song); assert.ok(page.mixes.length > 0);
  for (const { key } of everyArtist(engine)) { const a = artistStory(engine, key); assert.equal(a.curve, null);
  assert.ok(a.beside.length > 0); }
});
test('artists named like parts of JavaScript are ordinary artists', () => {
  const plays = []; for (let d = 0; d < 20; d++) for (const name of ['Constructor', '__proto__', 'toString', 'Other']) plays.push([name,
    '__proto__', d, plays.length % 40]);
  const plain = build(plays);
  for (const name of ['Constructor', '__proto__', 'toString']) {
    const a = artistStory(plain, artistKey(name));
    assert.equal(a.name, name); assert.equal(a.plays, 20); assert.deepEqual(a.genres, []);
  }
  assert.deepEqual(genreMap(plain), { leading: [], others: [] });
  assert.ok(home(plain, today()).today.song);
  const named = table(); named[artistKey('Constructor')] = ['constructor']; named[artistKey('__proto__')] = ['__proto__'];
  const { leading } = genreMap(build(plays, named));
  assert.equal(leading.length, 2); assert.equal(genreStory(build(plays, named), '__proto__').artists[0].name, '__proto__');
});
test('a genre leads only if it brings people no earlier one has shown', () => {
  const plays = [], tags = { a: ['r&b', 'neo soul'], b: ['r&b', 'neo soul'], c: ['r&b'], d: ['rock'], e: ['rock', 'grunge'] };
  for (let d = 0; d < 10; d++) for (const name of ['A', 'B', 'C', 'D', 'E']) for (const song of ['One', 'Two']) plays.push([name, song, d,
    plays.length % 50]);
  const engine = build(plays, tags), { leading, others } = genreMap(engine);
  assert.deepEqual(leading.map((g) => g.name), ['r&b', 'rock']); assert.deepEqual(others.sort(), ['grunge', 'neo soul']);
  assert.equal(leading[0].share, 0.6); assert.equal(leading[0].count, 3);
  assert.equal(new Set(leading[0].songs.map((s) => s.artist)).size, 3, 'nobody fills the row alone');
  assert.ok(!leading[0].songs.some((s) => leading[0].artists.some((a) => a.best.key === s.key)), 'no cover twice');
  assert.equal(genreStory(engine, 'grunge').artists.length, 1);
});
test('genre names are written the way they are said', () => {
  assert.deepEqual(['r&b', 'contemporary r&b', 'hip hop', 'edm', 'uk garage', 'k-pop', ''].map(genreTitle),
    ['R&B', 'Contemporary R&B', 'Hip hop', 'EDM', 'UK garage', 'K-pop', '']);
});
