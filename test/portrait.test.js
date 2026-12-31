import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createEngine } from '../src/core/engine.js';
import { ideas } from '../src/core/insights.js';
import { related } from '../src/core/neighbors.js';
import { addPlays, emptyLibrary } from '../src/core/history.js';
import { artistStory, everyArtist, genreMap, genreStory, genreTitle, home as shelves, mainGenre, songOfTheDay } from '../src/core/portrait.js';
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
test('genres of a very small history lead, also when a genre all share is nobody’s main one', () => {
  const { leading, others } = genreMap(build([['A', 'One', 0], ['B', 'Two', 0, 9]], { a: ['jazz', 'vocal'], b: ['soul', 'vocal'] }));
  assert.deepEqual([leading.map((g) => g.name).sort(), others], [['jazz', 'soul'], ['vocal']]);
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
test('“This time last year” counts back from today, not from the last play in the file', () => {
  const at = (name, ago) => Array.from({ length: 14 }, (_, i) => [name + ' ' + i, name + ' song ' + i, ago + (i % 5)]);
  const stopped = [...at('Recent', 90), ...at('Then', 365), ...at('Wrong', 455)];
  const tile = (plays) => home(build(plays), today()).mixes.find((m) => m.name === 'This time last year');
  assert.ok(tile(stopped).tracks.every((t) => t.artist.startsWith('Then')), tile(stopped).tracks.map((t) => t.artist).join());
  assert.equal(tile([...at('Recent', 90), ...at('Wrong', 455)]), undefined, 'no tile without plays from then');
  const idea = (plays) => ideas(build(plays), NOW).find((x) => x.id === 'year-ago');
  assert.match(idea(stopped).detail, /June 2025/); assert.equal(idea([...at('Recent', 90), ...at('Wrong', 455)]), undefined);
});
test('“Around X” is led by X, and nobody leads two playlists while there are others', () => {
  // Three artists are played together all the time, so they lead the first tiles too.
  const plays = [];
  for (let d = 0; d < 120; d++) for (let i = 0; i < 9; i++) plays.push(['Artist ' + ((d + i) % 9), 'Song ' + ((d * 5 + i * 7) % 63), d, i * 4]);
  for (const engine of [sample, build(plays)]) for (let day = 0; day < 6; day++) {
    const { mixes } = home(engine, today({ now: NOW + day * DAY, genres: ['house'] })), around = mixes.filter((m) => m.name.startsWith('Around '));
    assert.ok(around.length > 0);
    for (const m of around) assert.equal('Around ' + m.tracks[0].artist, m.name);
    assert.equal(new Set(mixes.map((m) => artistKey(m.tracks[0].artist))).size, mixes.length);
  }
});
test('an artist stands in one genre row only, the one that fits them best', () => {
  const plays = [], tags = { a: ['soul', 'r&b'], b: ['r&b'], c: ['r&b'], d: ['soul'], e: ['soul'], f: ['r&b'] };
  for (let d = 0; d < 10; d++) for (const name of ['A', 'B', 'C', 'D', 'E', 'F']) for (const song of ['One', 'Two']) plays.push([name, song, d, plays.length % 50]);
  const engine = build(plays, tags), rows = Object.fromEntries(genreMap(engine).leading.map((g) => [g.name, g]));
  const all = Object.values(rows).flatMap((g) => g.artists.map((a) => a.name));
  assert.equal(new Set(all).size, all.length, all.join());
  assert.ok(rows.soul.artists.some((a) => a.name === 'A'), 'soul comes first for A');
  for (const g of Object.values(rows)) {
    assert.ok(g.artists.length > 0, g.name);
    for (const t of g.songs) assert.ok(g.artists.some((a) => a.name === t.artist), 'songs belong to the people of the row');
  }
});
test('an artist belongs to their main genre, in the overview and on the page of a genre', () => {
  const plays = [], tags = { sza: ['contemporary r&b', 'electronic', 'r&b'], a: ['r&b'], b: ['electronic'], c: ['electronic'], d: ['alternative rock', 'pop', 'rock'],
    e: ['rock'], f: ['pop', 'rock'], g: ['pop'] };
  for (let d = 0; d < 10; d++) for (const name of ['SZA', 'A', 'B', 'C', 'D', 'E', 'F', 'G']) for (const song of ['One', 'Two']) plays.push([name, song, d, plays.length % 50]);
  assert.deepEqual([mainGenre(tags.sza), mainGenre(tags.d), mainGenre(['Neo Soul']), mainGenre([])], ['r&b', 'rock', 'neo soul', null]);
  const engine = build(plays, tags), { leading } = genreMap(engine), names = (list) => list.map((a) => a.name).sort();
  const row = (name) => names(leading.find((g) => g.name === name).artists);
  assert.deepEqual([row('r&b'), row('electronic'), row('rock'), row('pop')], [['A', 'SZA'], ['B', 'C'], ['D', 'E'], ['F', 'G']]);
  for (const g of leading) {
    const page = genreStory(engine, g.name);
    assert.deepEqual(page.artists.slice(0, page.main).map((a) => a.key), g.artists.map((a) => a.key), 'the page starts with the people of the row');
    assert.equal(page.artists.length, g.count);
  }
  assert.equal(everyArtist(engine).find((a) => a.name === 'SZA').main, 'r&b');
});
test('a row that would be left without people keeps them, even if they stand elsewhere', () => {
  const plays = [], tags = { a: ['soul', 'jazz'], b: ['soul', 'jazz'], c: ['jazz', 'soul'], d: ['soul'] };
  const often = { A: 1, B: 1, C: 9, D: 9 };
  for (let d = 0; d < 10; d++) for (const [name, n] of Object.entries(often)) for (let i = 0; i < n; i++) plays.push([name, 'Song ' + i, d, plays.length % 50]);
  for (const g of genreMap(build(plays, tags)).leading) assert.ok(g.artists.length > 0, g.name);
});
test('the faster search for related songs gives exactly the same answer, in the same order', () => {
  /** How it was worked out before. */
  const before = ({ from, ids, values, norms }, seed) => {
    const out = new Map(), row = (s) => Array.from({ length: from[s + 1] - from[s] }, (_, i) => [ids[from[s] + i], values[from[s] + i]]), source = row(seed);
    for (const [mid, v] of source) for (const [s, w] of row(mid)) if (s !== seed) out.set(s, (out.get(s) || 0) + v * w);
    let strongest = 0;
    for (const [, v] of source) strongest = Math.max(strongest, v);
    for (const [s, dot] of out) out.set(s, dot / (norms[seed] * norms[s]));
    for (const [s, v] of source) out.set(s, (out.get(s) || 0) + v / strongest);
    return out;
  };
  let compared = 0;
  sample.neighbors.norms.forEach((_, s) => { const old = [...before(sample.neighbors, s)]; compared += old.length; assert.deepEqual([...related(sample.neighbors, s)], old); });
  assert.ok(compared > 1000);
});
test('a genre leads only if it brings people no earlier one has shown', () => {
  const plays = [], tags = { a: ['r&b', 'neo soul'], b: ['r&b', 'neo soul'], c: ['r&b'], d: ['rock'], e: ['rock', 'grunge'] };
  for (let d = 0; d < 10; d++) for (const name of ['A', 'B', 'C', 'D', 'E']) for (const song of ['One', 'Two']) plays.push([name, song, d,
    plays.length % 50]);
  const engine = build(plays, tags), { leading, others } = genreMap(engine);
  assert.deepEqual(leading.map((g) => g.name), ['r&b', 'rock']); assert.deepEqual(others.sort(), ['grunge', 'neo soul']);
  assert.equal(leading[0].share, 0.6); assert.equal(leading[0].count, 3);
  assert.deepEqual(leading[0].songs.slice(0, 3).map((s) => s.artist).sort(), ['A', 'B', 'C'], 'nobody fills the row alone');
  assert.equal(genreStory(engine, 'grunge').artists.length, 1);
});
test('genre names are written the way they are said', () => {
  assert.deepEqual(['r&b', 'contemporary r&b', 'hip hop', 'edm', 'uk garage', 'k-pop', ''].map(genreTitle),
    ['R&B', 'Contemporary R&B', 'Hip hop', 'EDM', 'UK garage', 'K-pop', '']);
});
