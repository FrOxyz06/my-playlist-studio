import assert from 'node:assert/strict';
import { test } from 'node:test';
import { blend } from '../src/core/blend.js';
import { alternatives, compose, remembering } from '../src/core/compose.js';
import { anchors, collect, mergeCandidates, songsBy } from '../src/core/discover.js';
import { createEngine } from '../src/core/engine.js';
import { backtest, cutoffs, future, mean } from '../src/core/evaluate.js';
import { addPlays, emptyLibrary } from '../src/core/history.js';
import { ideas, overview, suspects, timeline } from '../src/core/insights.js';
import { engagement } from '../src/core/profile.js';
import { searchLibrary } from '../src/core/search.js';
import { sampleLibrary } from '../src/core/sample.js';
import { LISTENERS } from '../bench/listeners.js';
import { artistKey, fold, songKey, table } from '../src/core/text.js';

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
test('Different songs replaces every song on screen, and locked songs stay', () => {
  for (const recipe of [{}, { flavor: 'lately' }, { flavor: 'surprise' }, { seeds: [{ type: 'song', ...library.tracks[3] }] }]) {
    let list = compose(engine, { ...recipe, salt: 1 }), avoid = [];
    const locked = [{ track: list.tracks[5], index: 5 }], all = new Set(), free = (t) => t.key !== locked[0].track.key && !t.isSeed;
    for (let salt = 2; salt < 7; salt++) {
      const before = new Set(list.tracks.filter(free).map((t) => t.key));
      before.forEach((key) => all.add(key));
      avoid = remembering(avoid, list.tracks.filter(free));
      list = compose(engine, { ...recipe, salt, avoid, locked });
      assert.equal(list.tracks[5].key, locked[0].track.key); assert.equal(list.tracks.length, 25);
      assert.equal(list.tracks.filter((t) => free(t) && before.has(t.key)).length, 0, JSON.stringify(recipe));
    }
    assert.ok(all.size >= 60, 'not the same two lists in turn');
  }
});
test('after many presses the songs are still good ones', () => {
  const lib = sampleLibrary({ end: NOW }).library, signals = engagement(lib), shares = [], chance = [];
  for (const asOf of cutoffs(lib).slice(0, 5)) {
    const then = { ...createEngine(lib, { asOf }), clock: asOf }, { played } = future(lib, signals, asOf),
      known = [...then.profile.loved.keys()].filter((s) => then.profile.loved[s]);
    chance.push(known.filter((s) => played.has(s)).length / known.length);
    for (let press = 0, avoid = []; press <= 6; press++) {
      const { tracks } = compose(then, { salt: press + 1, avoid });
      if (press) (shares[press - 1] ??= []).push(tracks.filter((t) => played.has(then.index.get(t.key))).length / 25);
      avoid = remembering(avoid, tracks);
    }
  }
  for (const [n, list] of shares.entries()) assert.ok(mean(list) > mean(chance) + 0.1,
    `press ${n + 1}: ${mean(list)} against ${mean(chance)}`);
});
test('a history too small for other songs repeats the longest unseen first, and says so', () => {
  const small = build(Array.from({ length: 12 }, (_, i) => ['Band ' + i, 'Song ' + i, i + 1])), first = compose(small, { length: 5 }), second = compose(small, { length: 5, salt: 2, avoid: remembering([], first.tracks) });
  assert.ok(second.tracks.every((t) => !keys(first).includes(t.key)));
  const third = compose(small, { length: 5, salt: 3, avoid: remembering(remembering([], first.tracks), second.tracks) });
  assert.equal(third.tracks.length, 5); assert.ok(third.tracks.every((t) => !keys(second).includes(t.key)), 'nothing from the list just seen'); assert.ok(third.notes.some((n) => n.kind === 'repeats' && n.count === 3));
  assert.deepEqual(remembering(['a', 'b', 'c'], [{ key: 'a' }]), ['b', 'c', 'a']);
});
test('a blend and new music move on to other songs too', () => {
  const friend = { name: 'Sam', songs: Array.from({ length: 60 }, (_, i) => ({ key: 'band' + i + '|theirs' + i, title: 'Theirs ' + i, artist: 'Band ' + i, strength: 1 + (i % 9) })) }, recipe = { length: 20, perArtist: 3, seeds: [], exclude: [] };
  const one = blend(engine, friend, { ...recipe, salt: 1 }), two = blend(engine, friend, { ...recipe, salt: 2, avoid: remembering([], one) }), before = new Set(one.map((t) => t.key));
  assert.equal(two.length, 20); assert.equal(two.filter((t) => before.has(t.key)).length, 0);
  const pool = Array.from({ length: 60 }, (_, i) => ({ key: 'n' + i + '|s' + i, title: 'S' + i, artist: 'N' + i, score: 1 - i / 100 })), a = compose(engine, { newness: 1 }, pool), b = compose(engine, { newness: 1, salt: 2, avoid: remembering([], a.tracks) }, pool);
  assert.equal(b.tracks.filter((t) => t.isNew).length, 25); assert.equal(b.tracks.filter((t) => keys(a).includes(t.key)).length, 0);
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
test('a playlist from one song stays close to it: more by its artist, fewer overall favorites', () => {
  const plays = [];
  for (let n = 0; n < 12; n++) for (let d = 1; d <= 3; d++) plays.push(['A', 'Own ' + n, d + n, 5 * n]);
  for (let n = 0; n < 30; n++) for (let d = 1; d <= 25; d++) plays.push(['Hit ' + n, 'Favorite', d, 600 + 5 * n]);
  for (let n = 0; n < 15; n++) for (let d = 1; d <= 3; d++) plays.push(['Near ' + n, 'Beside', 40 + d, 5 + 5 * n]);
  for (let d = 1; d <= 3; d++) plays.push(['A', 'Seed', 40 + d, 0]);
  const e = build(plays), seeds = [{ type: 'song', artist: 'A', title: 'Seed' }], mix = compose(e, { seeds }).tracks, count = (list, test) => list.filter(test).length;
  assert.equal(mix.length, 25);
  assert.equal(count(mix, (t) => t.artist === 'A'), 7, 'the song and six more by its artist');
  assert.equal(count(mix, (t) => t.title === 'Beside'), 15, 'everything played around it');
  assert.match(mix.find((t) => t.title.startsWith('Own')).reason.text, /^Also by A, like Seed$/);
  for (const perArtist of [1, 2, 5]) assert.ok(count(compose(e, { seeds, perArtist }).tracks, (t) => t.artist === 'A') <= perArtist, 'a limit the listener set wins');
  const two = compose(e, { seeds: [...seeds, { type: 'song', artist: 'Hit 1', title: 'Favorite' }] }).tracks;
  assert.ok(count(two, (t) => t.artist === 'A') <= 4, 'two chosen artists share the room');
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
  assert.deepEqual(result.notes[0], { kind: 'short', wanted: 10, got: 2, capped: false });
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
  for (const a of overview(engine).topArtists) assert.equal(a.best.artist, a.name, 'an artist is pictured by their own song');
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

test('later plays do not change what an earlier month knew about a song’s length', () => {
  const at = (day) => Date.UTC(2025, 0, 1) + day * 86400000, play = (day, ms) => ({ title: 'Song', artist: 'A', date: at(day), ms, flags: 0 });
  const before = [1, 2, 3].map((d) => play(d, 60000)), later = [40, 41, 42].map((d) => play(d, 300000));
  const known = (plays) => { const { profile } = createEngine(addPlays(emptyLibrary(), plays).library, { asOf: at(30) }); return [profile.loved[0], profile.last[0]]; };
  assert.deepEqual(known([...before, ...later]), known(before));
  assert.ok(known(before)[0] > 0);
});

test('artists named like built-in words are ordinary artists', () => {
  const names = ['Constructor', '__proto__', 'toString', 'hasOwnProperty'], plays = names.flatMap((n) => [1, 2, 3].map((d) => [n, 'Song by ' + n, d]));
  const e = build(plays, { genres: { constructor: ['jazz'] }, feedback: { songs: table(), artists: table(), shown: table() } });
  assert.equal(compose(e, { length: 4 }).tracks.length, 4);
  assert.deepEqual(compose(e, { length: 4, seeds: [{ type: 'genre', name: 'jazz' }] }).tracks.map((t) => t.artist), ['Constructor']);
});
test('locked songs survive when the playlist gets shorter', () => {
  const { tracks } = compose(engine, { length: 25 }), locked = [20, 24].map((index) => ({ index, track: tracks[index] })), shorter = compose(engine, { length: 10, locked });
  assert.equal(shorter.tracks.length, 10); for (const { track } of locked) assert.ok(keys(shorter).includes(track.key));
  assert.deepEqual(keys(shorter).slice(-2), locked.map((l) => l.track.key), 'and stay in order');
  assert.equal(compose(engine, { length: 5, locked: tracks.slice(0, 8).map((track, index) => ({ index, track })) }).tracks.length, 8, 'a list is never shorter than its locked songs');
});
test('songs that were muted or always skipped are not offered as new', () => {
  const e = build([['A', 'Kept', 1], ['B', 'Skipped', 1, 5, 4000], ['C', 'Muted', 1, 9]], { muted: { songs: new Set([songKey('C', 'Muted')]), artists: new Set() } });
  const pool = ['B|Skipped', 'C|Muted', 'D|Fresh'].map((x) => { const [artist, title] = x.split('|'); return { artist, title, key: songKey(artist, title), score: 1 }; });
  assert.deepEqual(compose(e, { length: 4, newness: 1 }, pool).tracks.filter((t) => t.isNew).map((t) => t.title), ['Fresh']);
  assert.deepEqual(mergeCandidates(e, [{ anchor: { title: 'Kept', artist: 'A', key: songKey('A', 'Kept'), weight: 1 }, tracks: pool }]).map((t) => t.title), ['Fresh']);
});
test('a swap stays on the chosen theme and within the limit per artist', () => {
  const [genre] = Object.values(genres).flat(), options = { length: 12, perArtist: 1, seeds: [{ type: 'genre', name: genre }] }, { tracks } = compose(engine, options);
  const rest = new Set(tracks.filter((_, i) => i !== 5).map((t) => artistKey(t.artist)));
  const wide = compose(engine, { ...options, perArtist: 2 }).tracks, offers = alternatives(engine, { ...options, perArtist: 2 }, wide, 5);
  for (const o of offers) assert.ok(genres[artistKey(o.artist)]?.includes(genre), o.artist);
  const single = compose(engine, { length: 12, perArtist: 1 }).tracks, others = new Set(single.filter((_, i) => i !== 3).map((t) => artistKey(t.artist)));
  for (const o of alternatives(engine, { length: 12, perArtist: 1 }, single, 3)) assert.ok(!others.has(artistKey(o.artist)));
  assert.ok(offers.length && rest.size);
});
test('reasons state only what the history holds', () => {
  const plays = []; for (let d = 100; d < 140; d++) plays.push(['A', 'Old love', d]); for (const d of [1, 2, 3]) plays.push(['B', 'New', d], ['A', 'Old love', d, 30, 90000]);
  plays.push(['C', 'Morning', 2, -600], ['C', 'Morning', 3]);
  const e = build(plays), reason = (title, recipe) => compose(e, { length: 5, ...recipe }).tracks.find((t) => t.title === title).reason.text;
  assert.equal(reason('Old love', { flavor: 'lately' }), 'Played 3 times in your latest 30 days');
  assert.equal(reason('Old love'), 'Played 43 times on 43 days', 'half-heard plays still count as plays');
  assert.match(reason('New', { period: { from: NOW - 2.5 * DAY, to: NOW } }), /^Played twice in this period$/);
  for (const moment of ['morning', 'afternoon', 'evening', 'night']) for (const t of compose(e, { length: 5, moment }).tracks) assert.match(t.reason.text, /^\d+% of its plays are /);
});
test('muting changes suggestions, never the listening record', () => {
  const plays = [['A', 'One', 1], ['A', 'One', 2], ['B', 'Two', 1, 20]], all = build(plays), muted = build(plays, { muted: { songs: new Set(), artists: new Set(['a']) } });
  assert.deepEqual(overview(muted).topSongs, overview(all).topSongs); assert.deepEqual(timeline(muted), timeline(all));
  assert.deepEqual(compose(muted, { length: 5 }).tracks.map((t) => t.title), ['Two']);
});
test('search forgives missing punctuation', () => {
  const e = build([['Fleetwood Mac', "Don't Stop", 1], ['AC/DC', 'T.N.T.', 1], ['JAY-Z', '99 Problems', 1], ['P!nk', 'So What', 1], ['!!!', '???', 1]]);
  for (const [query, title] of [['dont stop', "Don't Stop"], ["don't stop", "Don't Stop"], ['acdc', 'T.N.T.'], ['ac dc', 'T.N.T.'], ['tnt', 'T.N.T.'], ['jay z', '99 Problems'], ['jayz', '99 Problems'], ['!!!', '???']]) assert.equal(searchLibrary(e, query).songs[0]?.title, title, query);
});
test('“This time last year” appears only with plays from then', () => {
  const recent = Array.from({ length: 12 }, (_, i) => ['A' + i, 'S' + i, 400 - (i % 3)]), has = (plays) => ideas(build(plays)).find((i) => i.id === 'year-ago');
  assert.equal(has([['X', 'Now', 0], ['X', 'Long ago', 700], ...recent.map(([a, t]) => [a, t, 500])]), undefined);
  assert.match(has([['X', 'Now', 0], ...recent.map(([a, t]) => [a, t, 366])]).detail, /June 2025/);
});
test('with no history, one chosen song still makes a playlist', () => {
  const e = createEngine(emptyLibrary(), {}), pool = Array.from({ length: 40 }, (_, i) => ({ key: 'a' + i + '|t', title: 'T', artist: 'A' + i, score: 1 - i / 50, because: ['Yellow'] }));
  const { tracks, notes } = compose(e, { seeds: [{ type: 'song', title: 'Yellow', artist: 'Coldplay' }], newness: 1, length: 12 }, pool);
  assert.equal(tracks.length, 12); assert.equal(tracks[0].title, 'Yellow'); assert.equal(notes.length, 0); assert.ok(tracks.slice(1).every((t) => t.isNew));
});
test('new songs come from known artists as often as promised', () => {
  const e = build(Array.from({ length: 20 }, (_, i) => ['Known ' + i, 'Played', i + 1])),
    song = (artist, n) => ({ artist, title: 'New ' + n, act: artistKey(artist), key: songKey(artist, 'New ' + n), score: 1 - n / 100 });
  const pool = Array.from({ length: 60 }, (_, n) => [{ ...song('Stranger ' + n, n) },
    { ...song('Known ' + (n % 20), n), knownArtist: true, score: 0.1 }]).flat();
  for (const [adventure, share] of [[0.15, 0.75], [0.5, 0.5], [0.9, 0.1]]) {
    const { tracks, notes } = compose(e, { newness: 1, adventure, length: 40 }, pool),
      known = tracks.filter((t) => t.artist.startsWith('Known')).length / 40;
    assert.ok(Math.abs(known - share) <= 0.03, `${adventure}: ${known}`); assert.deepEqual(notes, []);
  }
  const few = compose(e, { newness: 1, adventure: 0.15, length: 20 }, pool.filter((t) => !t.knownArtist || t.artist === 'Known 1'));
  assert.equal(few.tracks.filter((t) => t.isNew).length, 20);
  assert.ok(few.notes.some((n) => n.kind === 'few-known'), 'and it says so when there are too few');
  const none = compose(e, { newness: 1, adventure: 0.15, length: 20 }, pool.filter((t) => !t.knownArtist));
  assert.deepEqual(none.notes, [{ kind: 'few-known', wanted: 15, got: 0 }], 'or none at all');
  const far = compose(e, { newness: 1, adventure: 0.9, length: 20 }, pool.filter((t) => !t.knownArtist));
  assert.deepEqual(far.notes, [], 'which nobody misses when they asked for new artists');
});
test('a new artist brings one song before anyone brings two; unseen new songs come first', () => {
  const pool = Array.from({ length: 90 },
    (_, i) => ({ artist: 'N' + (i % 30), title: 'S' + i, act: 'n' + (i % 30), key: `n${i % 30}|s${i}`, score: 1 / (1 + i) })),
    e = build([['A', 'One', 1]]), seen = new Set();
  let avoid = [];
  for (let salt = 1; salt <= 3; salt++) {
    const { tracks } = compose(e, { newness: 1, length: 25, salt, avoid }, pool), fresh = tracks.filter((t) => t.isNew);
    assert.equal(new Set(fresh.map((t) => t.act)).size, 25); assert.ok(fresh.every((t) => !seen.has(t.key)), 'press ' + salt);
    fresh.forEach((t) => seen.add(t.key)); avoid = remembering(avoid, tracks);
  }
});
test('an artist played once is started from songs they are known for', async () => {
  const lists = { [songKey('Beyoncé', 'Halo')]: [[{ artist: 'Rihanna', title: 'Umbrella' }, { artist: 'Adele', title: 'Hello' }]],
    [songKey('Rihanna', 'Umbrella')]: [[{ artist: 'Beyoncé feat. Jay-Z', title: 'Crazy in Love' }, { artist: 'Beyoncé', title: 'Halo' }]],
    [songKey('Adele', 'Hello')]: [[{ artist: 'Beyoncé', title: 'Formation (Live)' }, { artist: 'Beyoncé', title: 'Irreplaceable' },
      { artist: 'Jay-Z & Beyoncé', title: 'Bonnie' }]] };
  const ask = { similar: async (t) => lists[songKey(t.artist, t.title)] || [], search: async () => { throw new Error('offline'); } };
  const have = [{ artist: 'Beyoncé', title: 'Halo', key: songKey('Beyoncé', 'Halo') }];
  assert.deepEqual((await songsBy('Beyoncé', have, ask)).map((t) => t.title), ['Crazy in Love', 'Irreplaceable']);
  const e = build([['Beyoncé', 'Halo', 1]]), more = await songsBy('Beyoncé', have, ask);
  const pool = mergeCandidates(e, [{ anchor: { artist: 'Beyoncé', title: null, key: null, weight: 0.8 }, tracks: more },
    { anchor: more[0], tracks: lists[songKey('Beyoncé', 'Halo')][0] }]);
  const { tracks } = compose(e, { newness: 1, length: 4, seeds: [{ type: 'artist', name: 'Beyoncé' }] }, pool);
  assert.ok(tracks.some((t) => t.isNew && t.title === 'Crazy in Love' && t.reason.text === 'More by Beyoncé'), 'and those songs are offered too');
  const stranger = await songsBy('SZA', [],
    { similar: ask.similar, search: async () => [{ artist: 'SZA', title: 'Good Days' }, { artist: 'Tede', title: 'Sza' },
    { artist: 'Isaiah Rashad feat. SZA', title: 'Ronnie Drake' }] });
  assert.deepEqual(stranger.map((t) => t.title), ['Good Days']);
  assert.deepEqual(await songsBy('Nobody', [], ask), [], 'a failed search is not an error');
});
test('an artist with one or two songs gets enough new ones, for one search at most', async () => {
  const titles = (from, n) => Array.from({ length: n }, (_, i) => ({ artist: 'SZA', title: 'Known ' + (from + i) })), have = titles(0, 2).map((t) => ({ ...t, key: songKey(t.artist, t.title) }));
  const run = async (near) => {
    let searches = 0;
    const similar = async (t) => (t.artist === 'SZA' ? [[{ artist: 'Other', title: 'Song' }]] : [near]);
    const songs = await songsBy('SZA', have, { similar, search: async () => { searches++; return titles(0, 14); } });
    return [songs.length, songs[0].title, searches];
  };
  assert.deepEqual(await run(titles(5, 2)), [10, 'Known 5', 1], 'what neighbours play comes first, the search fills up');
  assert.deepEqual(await run(titles(5, 10)), [10, 'Known 5', 0], 'and is not needed when they name enough');
});
test('one starting song does not crowd out the others, unless it was chosen', () => {
  const e = build(Array.from({ length: 6 }, (_, i) => ['Known ' + i, 'Played', i + 1]));
  const lists = Array.from({ length: 6 }, (_, i) => ({ anchor: { artist: 'Known ' + i, title: 'Played', key: songKey('Known ' + i, 'Played'),
    weight: i ? 0.4 : 1 }, tracks: Array.from({ length: 40 }, (_, n) => ({ artist: `From ${i} ${n}`, title: 'New' })) }));
  const from0 = (recipe, some) => compose(e, { newness: 1, length: 24, adventure: 0.9, ...recipe }, mergeCandidates(e, some)).tracks
    .filter((t) => t.artist.startsWith('From 0')).length;
  assert.ok(from0({}, lists) <= 6, 'a quarter');
  assert.equal(from0({}, lists.slice(0, 1)), 24, 'but the playlist is still filled');
  assert.ok(from0({ seeds: [{ type: 'song', artist: 'Known 0', title: 'Played' }] }, lists) > 6);
});
test('new music tries further favorites until enough of them are known', async () => {
  const starts = Array.from({ length: 16 }, (_, i) => ({ artist: 'A' + i, title: 'T', key: `a${i}|t` })), asked = [];
  const similar = (known) => async (t) => { asked.push(t.key); return known(Number(t.artist.slice(1))) ? [[{ artist: 'B', title: t.key }]] : []; };
  const half = await collect(starts, similar((i) => i % 2), { enough: 4 });
  assert.deepEqual(half.lists.map((l) => l.anchor.artist), ['A1', 'A3', 'A5', 'A7']); assert.ok(asked.length < 12);
  assert.ok(half.answered >= 4); assert.ok(half.asked >= 8);
  const poor = await collect(starts, similar((i) => i === 3), { enough: 4 });
  assert.deepEqual([poor.answered, poor.asked], [1, 16]);
  const offline = await collect(starts, async () => { throw new Error('offline'); }, { enough: 4 });
  assert.equal(offline.unsure, true); assert.equal(poor.unsure, false);
  const slow = await collect(starts.slice(0, 4), async (song) => { if (song !== starts[0]) throw new Error('late'); return []; });
  assert.deepEqual([slow.unsure, slow.asked, slow.answered], [true, 1, 0], 'silence is neither an answer nor "nothing found"');
  assert.deepEqual([offline.answered, offline.lists], [0, []], 'a failure is not an error');
});
test('a new song is never explained by one the listener has not played or chosen', () => {
  const e = build([['Beyoncé', 'Halo', 1]]);
  const [t] = mergeCandidates(e, [{ anchor: { artist: 'Beyoncé', title: 'Déjà Vu', key: 'x', weight: 1, unheard: true },
    tracks: [{ artist: 'Ciara', title: 'Goodies' }] }]);
  assert.deepEqual(t.because, ['Beyoncé']);
});
/** Unheard songs: `by` says how many per artist. */
const unheard = (by) => Object.entries(by).flatMap(([artist, n]) => Array.from({ length: n }, (_, i) => ({ artist, title: 'New ' + i, act: artistKey(artist),
  key: songKey(artist, 'New ' + i), score: 1 - i / 100, because: [] })));
const near = (n) => Object.fromEntries(Array.from({ length: n }, (_, i) => ['Near ' + i, 1]));
const from = (...names) => names.map((name) => ({ type: 'artist', name })), countOf = (r, name) => r.tracks.filter((t) => t.artist === name).length;
const fewOwn = (r) => r.notes.find((n) => n.kind === 'few-own');
/** `n` songs by an artist, each played on some days, always followed by songs of others. */
const heard = (artist, n, start = 1) => Array.from({ length: n }, (_, i) => [0, 9, 18].flatMap((more) => [[artist, 'Known ' + i, start + i + more, i],
  ['Friend ' + (i % 12), 'Song ' + more, start + i + more, i + 4], ['Friend ' + ((i + 5) % 12), 'Song ' + (i % 4), start + i + more, i + 8]])).flat();

test('a playlist from an artist has several songs by them, new ones where the history holds too few, and says when it cannot', () => {
  const seeds = from('Portishead'), empty = build([]), all = compose(empty, { seeds, newness: 1 }, unheard({ Portishead: 10, ...near(40) }));
  assert.equal(countOf(all, 'Portishead'), 10, 'no history'); assert.equal(all.tracks.length, 25); assert.equal(fewOwn(all), undefined);
  assert.equal(all.tracks.find((t) => t.artist === 'Portishead').reason.text, 'More by Portishead');
  const row = (got) => ({ artists: [{ name: 'Portishead', wanted: 10, got }], names: ['Portishead'], wanted: 10, got });
  assert.deepEqual(fewOwn(compose(empty, { seeds, newness: 1 }, unheard({ Portishead: 2, ...near(40) }))), { kind: 'few-own', ...row(2), from: 'new' });
  const e = build(heard('Portishead', 1).concat(heard('Other', 12)));
  assert.deepEqual(fewOwn(compose(e, { seeds })), { kind: 'few-own', ...row(1), from: 'history' });
  assert.deepEqual(fewOwn(compose(e, { seeds, newness: 0.5 }, unheard({ Portishead: 3, ...near(40) }))), { kind: 'few-own', ...row(4), from: 'both' });
  const strange = compose(build(heard('Other', 12)), { seeds, newness: 0.5 }, unheard({ Portishead: 3, ...near(40) }));
  assert.deepEqual(fewOwn(strange), { kind: 'few-own', ...row(3), from: 'new' }, 'never played, so the history is not to blame');
  assert.equal(countOf(compose(e, { seeds, newness: 0.5 }, unheard({ Portishead: 10, ...near(40) })), 'Portishead'), 10, 'one they know and nine new ones');
  assert.equal(fewOwn(compose(e, { seeds, onlySeeds: true })), undefined, 'a list of only their songs has its own note');
  assert.equal(fewOwn(compose(e, {})), undefined);
});
test('a playlist from an artist never holds more new songs than were asked for', () => {
  const e = build(heard('Mine', 12).concat(Array.from({ length: 30 }, (_, i) => ['Known ' + i, 'Song', i + 1]))), known = unheard(Object.fromEntries(Array.from({ length: 30 }, (_, i) => ['Known ' + i, 1])));
  const pool = unheard({ Stranger: 10, ...near(40) }).concat(known.map((t) => ({ ...t, knownArtist: true })));
  for (const [newness, most] of [[0.25, 6], [0.5, 13], [0.75, 19], [1, 25]]) for (const adventure of [0.15, 0.5, 0.9]) {
    // The second artist is one they know, so there are known songs for the other places.
    const { tracks, notes } = compose(e, { seeds: from('Stranger', 'Mine'), newness, adventure }, pool), found = tracks.filter((t) => t.isNew).length;
    assert.ok(found <= most, `${found} new songs at ${newness}`); assert.ok(tracks.length <= 25);
    assert.equal(notes.find((n) => n.kind === 'few-known'), undefined, 'the places taken by the chosen artist are no shortage');
    if (newness === 1) assert.equal(countOf(compose(e, { seeds: from('Stranger'), newness, adventure }, pool), 'Stranger'), 10, 'none falls off the end');
  }
});
test('songs by a chosen artist that are kept in the list count for their share', () => {
  const e = build(heard('Mine', 14).concat(heard('Other', 12))), seeds = from('Mine'), first = compose(e, { seeds }).tracks;
  const locked = first.map((track, index) => ({ track, index })).filter(({ track }) => track.artist === 'Mine');
  assert.equal(locked.length, 10);
  const again = compose(e, { seeds, locked, salt: 2 });
  assert.equal(fewOwn(again), undefined); assert.equal(countOf(again, 'Mine'), 10);
  const some = compose(build(heard('Mine', 5).concat(heard('Other', 12))), { seeds, locked: locked.slice(0, 3) });
  assert.equal(fewOwn(some)?.got, countOf(some, 'Mine')); assert.equal(fewOwn(some)?.wanted, 10);
});
test('several chosen artists each get their share, and each is counted', () => {
  const e = build(heard('Often', 20).concat(heard('Seldom', 6, 60), heard('Other', 12))), seeds = from('Often', 'Seldom'), both = compose(e, { seeds });
  assert.deepEqual([countOf(both, 'Often'), countOf(both, 'Seldom')], [5, 5]); assert.equal(fewOwn(both), undefined);
  const few = compose(e, { seeds: from('Often', 'Nobody') });
  assert.equal(countOf(few, 'Often'), 10, 'what one cannot give, the other may');
  assert.deepEqual(fewOwn(few), { kind: 'few-own', artists: [{ name: 'Nobody', wanted: 5, got: 0 }], names: ['Nobody'], wanted: 5, got: 0, from: 'history' });
  const mixed = compose(e, { seeds: from('Often', 'Nobody'), newness: 0.5 }, unheard({ Often: 10, Nobody: 10, ...near(40) }));
  assert.deepEqual([countOf(mixed, 'Often'), countOf(mixed, 'Nobody')], [5, 5]);
  // A limit the listener set wins, for known and for new songs. With one artist chosen it is about the others.
  for (const options of [{ newness: 0 }, { newness: 0.5 }, { newness: 1 }]) {
    const r = compose(e, { seeds: from('Often', 'Nobody'), perArtist: 2, ...options }, unheard({ Often: 10, Nobody: 10, ...near(40) }));
    assert.ok(countOf(r, 'Often') <= 2 && countOf(r, 'Nobody') <= 2, JSON.stringify(options));
    assert.ok(!fewOwn(r)?.artists.some((a) => a.wanted > 2));
  }
  assert.equal(countOf(compose(e, { seeds: from('Often'), perArtist: 2 }), 'Often'), 10);
});
test('Lately and Favorites from the same artist stay different', () => {
  // Played with one group of artists for most of a year, and with another one in the last ten days.
  const beside = (name, days, start) => Array.from({ length: days }, (_, i) => [['Mine', 'Song ' + (i % 12), start + i, 0], [name + (i % 14), 'One', start + i, 4],
    [name + ((i + 1) % 14), 'One', start + i, 8]]).flat();
  const e = build(beside('Before ', 200, 30).concat(beside('Now ', 10, 1)));
  const recent = (flavor) => compose(e, { seeds: from('Mine'), flavor }).tracks.filter((t) => t.artist.startsWith('Now')).length;
  assert.ok(recent('lately') >= recent('favorites') + 3, `${recent('lately')} and ${recent('favorites')}`);
});
test('two and three chosen artists get five songs each, and more than three share fifteen', () => {
  const names = ['Ann', 'Ben', 'Cid', 'Dee', 'Eve'], e = build(names.flatMap((name, i) => heard(name, 8, 1 + i * 3)).concat(heard('Other', 12)));
  for (const [chosen, wanted] of [[1, [8]], [2, [5, 5]], [3, [5, 5, 5]], [5, [3, 3, 3, 3, 3]]]) {
    const r = compose(e, { seeds: from(...names.slice(0, chosen)) });
    assert.deepEqual(names.slice(0, chosen).map((name) => countOf(r, name)), wanted); assert.equal(r.tracks.length, 25);
  }
});
test('replacing a song in a playlist from an artist offers mostly others', () => {
  const e = build(heard('Mine', 20).concat(heard('Other', 12))), recipe = { seeds: from('Mine') }, { tracks } = compose(e, recipe);
  for (const index of [0, 5, 12, 20]) {
    const offers = alternatives(e, recipe, tracks, index);
    assert.ok(offers.filter((t) => t.artist === 'Mine').length <= 2, offers.map((t) => t.artist).join()); assert.equal(offers.length, 5);
  }
  // Three artists have three songs in five of the list, and of the offers.
  const trio = build(['Mine', 'Yours', 'Hers'].flatMap((name, i) => heard(name, 14, 1 + i * 3)).concat(heard('Other', 12))), three = { seeds: from('Mine', 'Yours', 'Hers') };
  const some = alternatives(trio, three, compose(trio, three).tracks, 5).filter((t) => three.seeds.some((s) => s.name === t.artist));
  assert.equal(some.length, 3);
  const only = { ...recipe, onlySeeds: true, length: 8 }, list = compose(e, only).tracks;
  const same = alternatives(e, only, list, 2);
  assert.equal(same.length, 5); assert.ok(same.every((t) => t.artist === 'Mine'));
});
test('the others in a playlist from an artist are close to them, not simply favorites', () => {
  // This made-up listener goes from scene to scene, and the names say which scene an artist belongs to.
  const e = createEngine(addPlays(emptyLibrary(), LISTENERS.explorer()).library), scene = (name) => name.split(' Artist')[0], shares = [];
  for (const { name } of e.profile.artists.filter((a, i) => a.loved && i % 9 === 0)) {
    const others = compose({ ...e, clock: e.profile.now }, { seeds: [{ type: 'artist', name }] }).tracks.filter((t) => t.artist !== name);
    if (others.length) shares.push(others.filter((t) => scene(t.artist) === scene(name)).length / others.length);
  }
  const share = shares.reduce((a, b) => a + b, 0) / shares.length;
  assert.ok(share > 0.7, String(share));
});
test('a thumb speaks for other songs by the artist, a first thumb down only for its own song', () => {
  const pool = [['A', 1], ['B', 0.8]].map(([x, score]) => ({ artist: x, title: 'New', act: artistKey(x), key: songKey(x, 'New'), score, because: ['Song'] }));
  const top = (artists, score = 1) => compose({ ...build([]), feedback: { songs: {}, artists, shown: {} } }, { newness: 1, length: 1, order: 'ranked' },
    pool.map((t) => (t.artist === 'A' ? { ...t, score } : t))).tracks[0].artist;
  assert.equal(top({}), 'A'); assert.equal(top({ a: -1 / 3 }), 'A', 'one thumb down'); assert.equal(top({ a: -2 / 3 }), 'B', 'two');
  assert.equal(top({ b: 1 / 3 }), 'B', 'one thumb up');
  // Known songs: the artist's other songs keep their place after one thumb down and lose it after more.
  const e = build([['Loved', 'One', 2], ['Loved', 'One', 4], ['Loved', 'One', 6], ['Next', 'Song', 2, 20], ['Next', 'Song', 4, 20]]);
  const best = (artists) => compose({ ...e, feedback: { songs: {}, artists, shown: {} }, tuning: { spread: 0 } }, { length: 1 }).tracks[0].artist;
  assert.equal(best({}), 'Loved'); assert.equal(best({ loved: -1 / 3 }), 'Loved'); assert.equal(best({ loved: -4 / 3 }), 'Next');
});
test('a thumb down on a song never raises it, and after two it is gone while there are others', () => {
  const e = build(heard('Mine', 5).concat(heard('Other', 12))), key = songKey('Mine', 'Known 2'), others = songKey('Mine', 'Known 3');
  const list = (engine, down, options) => compose({ ...engine, feedback: { songs: { [key]: -down, [others]: -1 }, artists: { mine: -(down + 1) / 3 }, shown: {} } }, options).tracks.map((t) => t.key);
  for (const order of ['flow', 'shuffle', 'ranked']) for (let salt = 1; salt <= 8; salt++) {
    const options = { seeds: from('Mine'), order, salt }, once = list(e, 1, options);
    assert.ok(once.indexOf(key) >= once.length - 2, `${order} ${salt}: place ${once.indexOf(key) + 1} of ${once.length} after one`);
    const twice = list(e, 2, options);
    assert.ok(!twice.includes(key), `${order} ${salt}: place ${twice.indexOf(key) + 1} after two`); assert.equal(twice.length, 25);
    assert.equal(twice.filter((k) => k.startsWith(artistKey('Mine'))).length, 4, 'the others by the artist stay');
  }
  assert.equal(list(e, 2, { seeds: from('Mine'), onlySeeds: true }).length, 4, 'a shorter list rather than that song');
  // New songs too, and replacements.
  const pool = unheard({ Mine: 3, ...near(40) }), gone = pool[0].key, thumbs = { songs: { [gone]: -2 }, artists: {}, shown: {} };
  assert.ok(!compose({ ...build([]), feedback: thumbs }, { seeds: from('Mine'), newness: 1 }, pool).tracks.some((t) => t.key === gone));
  const down = { ...e, feedback: { songs: { [key]: -2 }, artists: {}, shown: {} } }, recipe = { seeds: from('Mine') }, { tracks } = compose(down, recipe);
  for (let i = 0; i < tracks.length; i++) assert.ok(!alternatives(down, recipe, tracks, i).some((t) => t.key === key));
  // Nothing else to play, and songs the listener keeps, are another matter.
  assert.deepEqual(list(build([['Mine', 'Known 2', 3]]), 2), [key]);
  const kept = compose(down, { ...recipe, locked: [{ index: 3, track: { key, title: 'Known 2', artist: 'Mine' } }] }).tracks;
  assert.equal(kept[3].key, key);
});
test('many old thumbs do not drown everything else', () => {
  const pool = [['A', 0.1], ['B', 1]].map(([x, score]) => ({ artist: x, title: 'New', act: artistKey(x), key: songKey(x, 'New'), score, because: ['Song'] }));
  const { tracks } = compose({ ...build([]), feedback: { songs: {}, artists: { a: 4 }, shown: {} } }, { newness: 1, length: 1, order: 'ranked' }, pool);
  assert.equal(tracks[0].artist, 'B', 'a song ten times as fitting still wins');
});
