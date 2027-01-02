// The library lives here. The page sends questions and gets small answers, so importing years of history
// or ranking thousands of songs never blocks a click.
import { forgetOldDetails } from '../core/match.js';
import { blend } from '../core/blend.js';
import { REFUSED, alternatives, compose, resolveSong, wanted } from '../core/compose.js';
import { anchors, collect, ENOUGH, mergeCandidates, songsBy } from '../core/discover.js';
import { createEngine } from '../core/engine.js';
import { fillGenres } from '../core/fill.js';
import { addPlays, emptyLibrary, fromLegacy, playsOf, refresh } from '../core/history.js';
import { ideas, overview, suspects, timeline } from '../core/insights.js';
import { artistStory, everyArtist, genreMap, genreStory, home, pictured, songOfTheDay } from '../core/portrait.js';
import { sampleLibrary } from '../core/sample.js';
import { decodeText, readHistory } from '../core/reading.js';
import { searchLibrary } from '../core/search.js';
import { decodeGenres, decodeTaste, encodeGenres, encodeTaste } from '../core/share.js';
import { nearHome } from '../core/places.js';
import { artistKey, fold, songKey, splitTitle, squash, table } from '../core/text.js';
import { readHistoryZip } from '../core/zip.js';
import * as store from './store.js';

let shelves = {}; // what Home showed last
let library = emptyLibrary(), engine = null, sample = false, genres = table(), autoGenres = table();
const blankTaste = () => ({ songs: table(), artists: table(), shown: table(), names: table(), never: { songs: [], artists: [] }, muted: { songs: [], artists: [] } });
let taste = blankTaste(), before = null; // the library as it was before the last import, for undo
let left = null; // after "Delete everything": { at, parts } that are still to be deleted, kept in storage until they are gone
let unmoved = false; // version 1's history could not be read, so it is still to be moved over
let epoch = 0; // rises whenever the library is replaced, so late background answers can tell they are out of date
let pools = new Map(), filling = {}; // who has been asked about for genres, in this library
let lookups = false; // set by the page; nothing below may contact the network while this is off
const sets = (group) => ({ songs: new Set(group.songs), artists: new Set(group.artists) });

/** Saved objects come back with JavaScript's inherited names, so every table is rebuilt without them. */
async function readTaste() {
  const saved = (await store.get('kv', 'taste')) || {}, blank = blankTaste();
  return { songs: table(saved.songs), artists: table(saved.artists), shown: table(saved.shown), names: table(saved.names), never: { ...blank.never, ...saved.never }, muted: { ...blank.muted, ...saved.muted } };
}
const readGenres = async () => table(await store.get('kv', 'genres'));
/** Without the empty lists that earlier versions kept, so those artists are asked about again. */
async function readAutoGenres() {
  const saved = (await store.get('kv', 'autoGenres')) || {};
  return table(Object.fromEntries(Object.entries(saved).filter(([, list]) => list?.length)));
}
const allGenres = () => table(autoGenres, genres); // what the owner typed always wins

function learn() {
  engine = library.song.length ? { ...createEngine(library, { genres: allGenres(), feedback: taste, never: sets(taste.never), muted: sets(taste.muted) }) } : null;
  // The first playlist needs more than the first page does. Prepare that in the pause after it is drawn.
  const mine = engine;
  setTimeout(() => { if (mine && mine === engine) { void mine.neighbors.from; void mine.habits.favorites; } }, 500);
}
/** Without a history there is still a playlist to make: all of it new, around the songs that were chosen. */
const bare = () => createEngine(emptyLibrary(), { feedback: taste, never: sets(taste.never) });
const saveTaste = () => (sample ? null : store.put('kv', 'taste', taste));

function summary() {
  const said = { never: describeTaste('never'), muted: describeTaste('muted'), refused: refused(), left, unmoved };
  if (!engine) return { ready: false, ...said };
  const { profile } = engine;
  let artists = 0, songs = 0, hours = 0;
  for (const a of profile.artists) if (a.loved) artists++;
  for (let s = 0; s < profile.count; s++) if (profile.loved[s]) songs++;
  for (const ms of library.ms) hours += ms / 3600000;
  return {
    ready: true, sample, plays: library.song.length, songs, artists, hours, first: library.date[0], last: library.date.at(-1),
    timeline: timeline(engine), ideas: ideas(engine, Date.now()), genres: genreList(), ...said,
  };
}
function genreList() {
  const count = new Map();
  for (const artist of engine.profile.artists) if (artist.loved) for (const g of engine.genres[artist.key] || []) count.set(g.toLowerCase(), (count.get(g.toLowerCase()) || 0) + artist.loved);
  return [...count].sort((a, b) => b[1] - a[1]).slice(0, 60).map(([name]) => name);
}
const known = (key) => library.tracks[engine?.index.get(key)];
const songName = (key) => { const t = known(key); return t ? t.title + ' by ' + t.artist : taste.names[key] || key; };
const describeTaste = (group) => ({
  songs: taste[group].songs.map((key) => ({ key, name: songName(key) })),
  artists: taste[group].artists.map((key) => ({ key, name: engine?.profile.artists[engine.profile.artistIndex.get(key)]?.name || taste.names[key] || key })),
});

/** Songs kept out by a second "Less like this". */
const refused = () => ({ artists: [], songs: Object.keys(taste.songs).filter((key) => taste.songs[key] <= REFUSED).map((key) => (
  { key, artist: known(key)?.artist || key.split('|')[0], name: songName(key) })) });
/** After a thumb: Home and the next start must not go on with a song that is refused by now. */
function nowRefused() {
  shelves = {};
  remembered();
  return refused();
}
/** Adds to what was said about a song and its artist, and returns how much each really changed, so that can be taken back. */
function say(key, act, { song, artist }) {
  const add = (list, name, value) => {
    const old = list[name] || 0, now = Math.max(-4, Math.min(4, old + value));
    if (Math.abs(now) < 0.01) delete list[name]; else list[name] = now;
    return now - old;
  };
  return { song: add(taste.songs, key, song), artist: add(taste.artists, act, artist) };
}

let asking = new AbortController(); // everything under way, given up at once when lookups are turned off
async function api(route, about, mine, { limit, body } = {}) {
  if (!lookups || mine !== epoch) throw new Error('Lookups are off.');
  const signal = limit ? AbortSignal.any([asking.signal, limit]) : asking.signal;
  const post = { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
  const response = await (body ? fetch('/api/' + route, { signal, ...post })
    : fetch('/api/' + route + '?' + new URLSearchParams(about), { signal }));
  if (!response.ok) throw new Error('offline');
  return response.status === 204 ? null : response.json();
}
const PATIENCE = 14000; // milliseconds someone waits for new music. A list that comes later is there the next time
const SHORT_WAIT = 4000; // for what only improves the order of new music

/** For each of these artists, by number: the titles of up to three songs, the most played first. */
function songsOf(artists) {
  const { profile } = engine, songs = new Map(artists.map((i) => [i, []]));
  for (let s = 0; s < profile.count; s++) if (profile.loved[s] && library.tracks[s].title.length <= 300) songs.get(profile.artistOf[s])?.push(s);
  for (const [i, list] of songs) songs.set(i, list.sort((x, y) => profile.loved[y] - profile.loved[x]).slice(0, 3).map((s) => library.tracks[s].title));
  return songs;
}
/**
 * Albums with those this listener plays songs from in front, the most played first. Spotify's extended export names the album. Without
 * it, `heard` marks those that hold one of their top songs.
 */
function playedFirst(albums, artist) {
  const { profile } = engine, plays = new Map(), same = (title) => squash(splitTitle(title).base);
  for (let s = 0; s < profile.count; s++) if (profile.artistOf[s] === artist && library.tracks[s].album) {
    const name = same(library.tracks[s].album);
    plays.set(name, (plays.get(name) || 0) + profile.counted[s]);
  }
  const of = (a) => plays.get(same(a.title)) || (a.heard ? 1 : 0);
  // The others newest first, then what is no studio album. What they play is theirs, whatever the databases call it.
  return albums.toReversed().sort((a, b) => of(b) - of(a)).map(({ other, ...a }) => (other && !of(a) ? { ...a, other } : a));
}
/** Played artists that have no genre yet, most played first, each with their most played songs to tell who is meant. */
function withoutGenres(amount, skip) {
  const { profile } = engine;
  const wanted = profile.artists.map((a, i) => ({ key: a.key, name: a.name, loved: a.loved, i }))
    .filter((a) => a.loved && a.name.length <= 300 && !engine.genres[a.key]?.length && !skip.has(a.key))
    .sort((a, b) => b.loved - a.loved).slice(0, amount);
  if (amount === Infinity) return wanted; // only to be counted
  const songs = songsOf(wanted.map((a) => a.i));
  return wanted.map(({ key, name, i }) => ({ key, name, songs: songs.get(i) })).filter((a) => a.songs.length);
}

const AHEAD = 24, SETTLED = 15000; // artists got ready in the background, and milliseconds after Home was first asked for
let readied = null; // the history this was done for
/** The pages of the artists someone plays most are likely to be opened. The service gets them ready whenever nothing else is asked for. */
function getReady() {
  if (!lookups || sample || readied === engine.library) return;
  const { library: mine } = engine, { signal } = asking;
  readied = mine;
  setTimeout(() => {
    if (signal.aborted || sample || engine?.library !== mine) { if (readied === mine) readied = null; return; }
    const top = engine.profile.artists.map((a, i) => ({ name: a.name, loved: a.loved, i })).filter((a) => a.loved && a.name.length <= 300)
      .sort((a, b) => b.loved - a.loved).slice(0, AHEAD), songs = songsOf(top.map((a) => a.i));
    const artists = top.map(({ name, i }) => ({ name, songs: songs.get(i) })).filter((a) => a.songs.length);
    if (artists.length) fetch('/api/ahead', { signal, method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ artists }) }).catch(() => {});
  }, SETTLED);
}
/** The covers of a new list are about to be asked for, a few at a time. Naming its songs in one go first makes them come sooner. */
function prepare(tracks) {
  const songs = tracks.filter((t) => !t.uri && t.artist.length <= 300 && t.title.length <= 300).slice(0, 50).map((t) => [t.artist, t.title]);
  if (lookups && !sample && songs.length) {
    fetch('/api/prepare', { signal: asking.signal, method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ songs }) }).catch(() => {});
  }
}

let searching = 0; // background lookups step aside while someone waits for new music
/** Unheard songs for a recipe. Lists are fetched once per starting song and kept for the session. */
async function discover(engine, recipe, report) {
  const chosen = recipe.seeds.some((s) => s.type !== 'genre'), starts = anchors(engine, recipe, chosen ? ENOUGH : 2 * ENOUGH);
  const id = starts.map((a) => a.key ?? a.artist).join(), plays = library, old = () => mine !== epoch || plays !== library; // an import adds songs that are then no longer new
  if (pools.get(id)?.until > Date.now()) return pools.get(id);
  const mine = epoch, limit = AbortSignal.timeout(PATIENCE), answers = new Map(), lists = [], queue = starts.filter((a) => a.title);
  let reached = false, found;
  const similar = ({ key, artist, title }) => {
    if (!answers.has(key)) answers.set(key, api('similar', { artist, title }, mine, { limit }).then((answer) => {
      if (!answer.reached) throw new Error('offline');
      reached = true;
      return answer.lists;
    }));
    return answers.get(key);
  };
  const ask = {
    similar: (t) => similar({ key: t.key ?? songKey(t.artist, t.title), title: t.title, artist: t.artist }),
    search: (name) => api('search', { q: name, what: 'artist' }, mine, { limit }).then(({ songs }) => { reached = true; return songs; }),
  };
  const areasOf = (songs) => api('areas', null, mine, { body: { songs } }).then((r) => r.areas);
  const home = areasOf(starts.filter((a) => a.title).map((a) => [a.artist, a.title])).catch(() => []); // while the lists are fetched
  searching++;
  try {
    // An artist with one or two songs in the history says little, so better-known songs by them join in.
    await Promise.all(recipe.seeds.filter((s) => s.type === 'artist').map(async ({ name }) => {
      const have = queue.filter((a) => artistKey(a.artist) === artistKey(name));
      if (have.length >= 3) return;
      const songs = await songsBy(name, have, ask), more = songs.slice(0, 3 - have.length);
      // They are new themselves, so they may be offered too.
      if (songs.length) lists.push({ anchor: { artist: name, title: null, key: null, weight: 0.8 }, tracks: songs });
      queue.push(...more);
    }));
    found = await collect(queue, similar, { enough: chosen ? Infinity : ENOUGH, report });
  } finally { searching--; }
  if (old()) throw new Error('Your history changed. Try again.');
  const { answered, asked, failed } = found, little = !chosen && answered < asked / 2 ? { answered, asked } : null;
  const pool = mergeCandidates(engine, [...lists, ...found.lists]);
  if (!pool.length && found.unsure) reached = false; // say so, and ask again next time
  const result = { pool, reached, little, until: failed ? Date.now() + 60000 : Infinity };
  // The service may take long to say where artists are from. A better order that comes late is there for the next list.
  const ordered = nearHome(pool, home, areasOf).then((better) => { result.pool = better; });
  await Promise.race([ordered, new Promise((r) => setTimeout(r, SHORT_WAIT))]);
  if (old()) throw new Error('Your history changed. Try again.');
  if (reached) { if (pools.size > 20) pools.delete(pools.keys().next().value); pools.set(id, result); }
  return result;
}

/** What other listeners play beside chosen songs that are not in this history: strengths by song and by artist. */
async function nearby(known, strangers) {
  const near = new Map(), mine = epoch, limit = AbortSignal.timeout(PATIENCE / 2);
  if (!lookups || sample) return near;
  await Promise.all(strangers.map(async (seed) => {
    const answer = await api('similar', { artist: seed.artist, title: seed.title }, mine, { limit }).catch(() => null), songs = new Map(), artists = new Map();
    for (const list of answer?.lists || []) list.forEach((t, rank) => {
      const strength = 1 / (1 + rank / 10), raise = (map, key) => map.set(key, Math.max(map.get(key) || 0, strength));
      raise(songs, songKey(t.artist, t.title)); raise(artists, known.acts.key(t.artist));
    });
    if (songs.size) near.set(seed.key ?? songKey(seed.artist, seed.title), { songs, artists });
  }));
  return near;
}

/** Somewhere to begin for someone with no history yet: the same well-known songs version 1 offered. */
const WELL_KNOWN = [
  ['Blinding Lights', 'The Weeknd', '0VjIjW4GlUZAMYd2vXMi3b'],
  ['BIRDS OF A FEATHER', 'Billie Eilish', '6dOtVTDdiauQNBQEDOtlAB'],
  ['Pink + White', 'Frank Ocean', '3xKsf9qdS1CyvXSMEid6g8'],
  ['Good Days', 'SZA', '4PMqSO5qyjpvzhlLI5GnID'],
  ['Get Lucky', 'Daft Punk', '5R3mdf4GdDgLNVqMEeNJzB'],
  ['Dreams', 'Fleetwood Mac', '1lbXEepatjRVjoG8pZMtdp'],
  ['Shape of You', 'Ed Sheeran', '7qiZfU4dY1lWllzX7mPBI3'],
  ['Mr. Brightside', 'The Killers', '3n3Ppam7vgaVa1iaRUc9Lp'],
  ['Time is Running Out', 'Muse', '2takcwOaAZWiXQijPHIx7B'],
  ['One More Time', 'Daft Punk', '0DiWol3AO6WpXZgp0goxAV'],
  ['Billie Jean', 'Michael Jackson', '5ChkMS8OtdzJeqyybCc9R5'],
  ['Enemy', 'Imagine Dragons', '1r9xUipOqoNwggBpENDsvJ'],
  ['Never Gonna Give You Up', 'Rick Astley', '4uLU6hMCjMI75M1A2tKUQC'],
  ['Yellow', 'Coldplay', '3AJwUDP919kvQ9QcozQPxg'],
  ['Despacito', 'Luis Fonsi', '6habFhsOp2NvshLv26DqMb'],
  ['Mask Off', 'Future', '0VgkVdmE4gld66l8iyGjgx'],
  ['Pumped Up Kicks', 'Foster The People', '7w87IxuO7BDcJ3YUqCyMTT'],
  ["Ain't No Sunshine", 'Bill Withers', '1k1Bqnv2R0uJXQN4u6LKYt'],
].map(([title, artist, id]) => ({ title, artist, key: songKey(artist, title), uri: 'spotify:track:' + id }));

const policy = self.trustedTypes?.createPolicy('studio', { createScriptURL: (url) => (url === '/src/ui/tester.js' ? url : '') });
let sampleTest = null; // the sample leaves nothing behind in storage
/** Judge past months in a second worker, which is closed afterwards. */
function testMonths(library) {
  const url = '/src/ui/tester.js', tester = new Worker(policy ? policy.createScriptURL(url) : url, { type: 'module' });
  return new Promise((resolve, reject) => {
    tester.onmessage = ({ data }) => resolve(data);
    tester.onerror = () => reject(new Error('The test did not finish.'));
    tester.postMessage(library);
  }).finally(() => tester.terminate());
}

/** Keep the summary for the next start, so the window can show the last playlist before the history has been read. */
function remembered(now = summary()) {
  if (!sample) store.put('kv', 'opening', now).catch(() => {}); // only a head start: the next opening does without
  return now;
}
let loaded = Promise.resolve();
const giveUp = () => { asking.abort(); asking = new AbortController(); readied = null; };

/** Version 1's history beside the plays that are here, none of them twice. Library and genres are stored together or not at all. */
async function moveOver(old) {
  const found = fromLegacy(old), here = library.song.length;
  const next = here ? addPlays(library, playsOf(found.library)).library : found.library, names = table(found.genres, genres);
  await store.putAll('kv', { library: next, genres: names, unmoved: undefined });
  library = next; genres = names; unmoved = false;
  return next.song.length - here;
}
/** Change what the person typed. When it cannot be stored, it was not said. */
async function nameGenres(change) {
  const was = table(genres);
  change();
  try { if (!sample) await store.put('kv', 'genres', genres); } catch (error) { genres = was; throw error; }
}

const actions = {
  lookups({ on }) { lookups = on; if (!on) giveUp(); },
  async load() {
    let migrated = 0;
    const saved = await store.get('kv', 'library');
    taste = await readTaste();
    genres = await readGenres();
    // Earlier versions kept "nothing found" for good, also when the service had only failed. Those artists are asked about again.
    autoGenres = await readAutoGenres();
    left = (await store.get('kv', 'left')) || null;
    unmoved = !!(await store.get('kv', 'unmoved'));
    if (saved) { library = refresh(saved); if (library !== saved) await store.put('kv', 'library', library); }
    else if (!left?.parts.includes('earlier')) { // what was to be deleted does not come back
      let old = null;
      try { old = await store.readLegacy(); unmoved = false; } catch {
        // It may well be there. That is remembered, so a history that is imported first does not hide it for good.
        if (!unmoved) await store.put('kv', 'unmoved', unmoved = true).catch(() => {});
      }
      if (old?.plays?.length) migrated = await moveOver(old);
      else if (!unmoved) await store.putAll('kv', { unmoved: undefined });
    }
    learn();
    return { ...remembered(), migrated };
  },
  /** Once more, when the person asks for it. By now there may be another history here, which stays. */
  async moveOver() {
    if (sample || !unmoved) return { ...summary(), migrated: 0 };
    const old = await store.readLegacy();
    let migrated = 0;
    if (old?.plays?.length) migrated = await moveOver(old); else { await store.putAll('kv', { unmoved: undefined }); unmoved = false; }
    before = null; pools.clear(); learn();
    return { ...remembered(), migrated };
  },
  async import({ files }, report) {
    const notes = [], nothing = []; let plays = [], read = 0;
    for (const file of files) {
      report({ stage: 'reading', name: file.name });
      try {
        if (file.size > 600e6) throw new Error('this file is too large. Spotify’s own files are much smaller.');
        const buffer = await file.arrayBuffer(), entries = /\.zip$/i.test(file.name) ? readHistoryZip(buffer) : [{ name: file.name, text: decodeText(buffer) }], already = read;
        for await (const entry of entries) { const { plays: found, problem } = readHistory(entry.text); read++; if (problem) nothing.push(entry.name.split('/').pop() + ' ' + problem); plays = plays.concat(found); report({ stage: 'reading', name: entry.name.split('/').pop(), plays: plays.length }); }
        if (read === already) notes.push(file.name + ' holds no listening history.');
      } catch (error) { notes.push(file.name + ': ' + error.message); }
    }
    if (!plays.length) notes.push(...nothing.slice(0, 6)); // an export full of music may well hold a podcast file too
    // The sample makes room only for real plays, never for a wrong file.
    if (sample && !plays.length) return { ...summary(), added: 0, duplicates: 0, notes, read };
    report({ stage: 'learning', plays: plays.length });
    const shown = { library, genres, taste, autoGenres, sample }, old = sample ? emptyLibrary() : library;
    if (sample) { genres = await readGenres(); taste = await readTaste(); autoGenres = await readAutoGenres(); library = old; sample = false; epoch++; }
    const result = addPlays(old, plays);
    // Plays already here can still bring links, albums and skips the first export did not have.
    if (result.added || result.duplicates) library = result.library;
    let learned;
    // Save only what has been read back successfully, so no file can leave a library that will not open.
    try { learn(); learned = summary(); if (library !== old) await store.put('kv', 'library', library); remembered(learned); }
    catch (error) { ({ library, genres, taste, autoGenres, sample } = shown); learn(); throw error; }
    pools.clear();
    before = result.added && old.song.length ? old : null;
    return { ...learned, canUndo: !!before, added: result.added, duplicates: result.duplicates, notes, read };
  },
  /** Stored first. When that fails everything stays as it is, and it can be tried again. */
  async undoImport() {
    if (!before || sample) return summary();
    await store.put('kv', 'library', before);
    library = before; before = null; epoch++; pools.clear(); learn();
    return remembered();
  },
  sample() { before = null; ({ library, genres } = sampleLibrary({ end: Date.now() - 6 * 3600000 })); sample = true; epoch++; taste = blankTaste(); autoGenres = table(); pools.clear(); learn(); return summary(); },
  /** A look at the made-up listener's Home for the first screen, without opening their library. */
  preview() {
    const { library, genres } = sampleLibrary({ end: Date.now() - 6 * 3600000 }), made = createEngine(library, { genres }), now = Date.now();
    return { ...home(made, { now, never: sets(blankTaste().never), genres: [] }), today: songOfTheDay(made, { skip: 0, now, never: sets(blankTaste().never) }), timeline: timeline(made) };
  },
  /** Close the sample. What the person has of their own, playlists and settings, was only out of sight. */
  leaveSample() {
    before = null; library = emptyLibrary(); sample = false; epoch++; pools.clear();
    return actions.load();
  },
  /** Everything stored here goes in one step, or nothing does. `also`: what the page has to delete elsewhere afterwards. */
  async clear({ also = [] } = {}) {
    if (sample) return actions.leaveSample(); // whoever looks at the sample does not see what this would delete
    epoch++; // what is still on its way belongs to the history that goes
    const gone = { at: Date.now(), parts: ['earlier', ...also] };
    await store.empty(gone);
    left = gone; unmoved = false; before = null; giveUp(); shelves = {}; filling = {};
    library = emptyLibrary(); genres = table(); autoGenres = table(); pools.clear(); taste = blankTaste();
    learn();
    return summary();
  },
  /** One part of what was left is deleted. The history of version 1 is deleted here, the other parts by the page. */
  async gone({ part }) {
    if (part === 'earlier') await store.deleteLegacy();
    const parts = left?.parts.filter((p) => p !== part) || [];
    left = parts.length ? { ...left, parts } : null;
    await store.putAll('kv', { left: left || undefined });
    return summary();
  },

  async compose({ recipe }, report) {
    if (!engine && !recipe.seeds.length) return { tracks: [], notes: [] };
    const known = engine || bare();
    if (recipe.friend) {
      const tracks = blend(known, recipe.friend, recipe, sets(taste.never)), shown = new Set(recipe.avoid), count = tracks.filter((t) => !t.locked && shown.has(t.key)).length;
      return { tracks, notes: count ? [{ kind: 'repeats', count, total: tracks.length }] : [] };
    }
    let pool = [], reached = true, little = null;
    if (recipe.newness > 0 && !sample && lookups) ({ pool, reached, little } = await discover(known, recipe, report));
    const strangers = engine ? recipe.seeds.filter((s) => s.type === 'song' && resolveSong(engine, s) === undefined && !engine.profile.artistIndex.has(artistKey(s.artist))) : [];
    const near = strangers.length ? await nearby(known, strangers) : null;
    const result = compose({ ...known, near, clock: Date.now() }, recipe, pool);
    prepare(result.tracks);
    // Say so when a chosen song has nothing to do with the rest, instead of letting it look like a match.
    const lost = strangers.find((s) => !library.tracks.some((t) => { const n = near.get(s.key); return n && (n.songs.has(t.key) || n.artists.has(artistKey(t.artist))); }));
    if (lost && !recipe.newness) result.notes.unshift({ kind: 'stranger', name: lost.title });
    if (little && result.tracks.some((t) => t.isNew)) result.notes.unshift({ kind: 'little-known', ...little });
    if (recipe.newness > 0 && !reached) result.notes.unshift({ kind: 'offline' });
    if (recipe.newness > 0 && sample) result.notes.unshift({ kind: 'sample' });
    return result;
  },
  async alternatives({ recipe, tracks, index }, report) {
    const known = engine || bare(), pool = tracks[index]?.isNew && !sample && lookups ? (await discover(known, recipe, report)).pool : [];
    return alternatives({ ...known, clock: Date.now() }, recipe, tracks, index, pool);
  },
  /** Showing the same songs over and over is how recommenders go stale. Remember what was offered. */
  async shown({ keys }) {
    const now = Date.now();
    for (const key of keys) { const old = taste.shown[key], faded = old ? old.count * Math.exp(-(now - old.at) / (14 * 86400000)) : 0; taste.shown[key] = { count: Math.min(6, faded + 0.34), at: now }; }
    const entries = Object.entries(taste.shown);
    if (entries.length > 4000) taste.shown = table(Object.fromEntries(entries.sort((a, b) => b[1].at - a[1].at).slice(0, 3000)));
    await saveTaste();
  },
  async feedback({ track, value }) {
    const act = track.act ?? (engine || bare()).acts.key(track.artist), by = say(track.key, act, { song: value, artist: value / 3 });
    if (value > 0) delete taste.shown[track.key];
    if (value < 0 && track.title) taste.names[track.key] = track.title + ' by ' + track.artist;
    try { await saveTaste(); } catch (error) { say(track.key, act, { song: -by.song, artist: -by.artist }); throw error; } // not kept, so not said
    return { said: { key: track.key, act, by }, refused: nowRefused() };
  },
  /** Takes back one press, exactly as it counted, or with `key` alone every thumb down of that song. */
  async takeBack({ key, act, by }) {
    if (!by) {
      const song = taste.songs[key] || 0, { artist } = refused().songs.find((t) => t.key === key) || {};
      if (!artist) return nowRefused();
      act = (engine || bare()).acts.key(artist); by = { song, artist: song / 3 };
    }
    const now = say(key, act, { song: -by.song, artist: -by.artist });
    try { await saveTaste(); } catch (error) { say(key, act, { song: -now.song, artist: -now.artist }); throw error; }
    return nowRefused();
  },
  async taste({ group, type, key, name, on }) {
    const was = taste[group][type], list = was.filter((k) => k !== key);
    if (on) { list.push(key); if (name) taste.names[key] = name; }
    taste[group][type] = list;
    try { await saveTaste(); } catch (error) { taste[group][type] = was; throw error; }
    learn();
    return remembered();
  },

  search({ query }) {
    if (!engine) return { songs: [], artists: [], genres: [] };
    const { songs, artists } = searchLibrary(engine, query);
    return { songs, artists: pictured(engine, artists), genres: genreList().filter((g) => g.includes(fold(query))).slice(0, 3) };
  },
  /** Made once an hour, or again after anything was learned, because its playlists take the longest of all pages. */
  home: () => {
    const hour = new Date().setMinutes(0, 0, 0);
    if (engine && (shelves.genres !== engine.genres || shelves.hour !== hour)) {
      shelves = { genres: engine.genres, hour, made: home(engine, { now: Date.now(), never: sets(taste.never), genres: genreList() }) };
    }
    if (engine) {
      // Every playlist's first songs before anyone's second ones: those are the covers on the page.
      const { mixes } = shelves.made, songs = Array.from({ length: 50 }, (_, i) => mixes.flatMap((m) => m.tracks[i] || [])).flat();
      prepare([...new Map(songs.map((t) => [t.key, t])).values()]);
      getReady();
    }
    return engine && shelves.made;
  },
  songOfTheDay: ({ skip }) => {
    const today = engine && songOfTheDay(engine, { skip, now: Date.now(), never: sets(taste.never) });
    if (today?.song) prepare([today.song, ...today.beside]);
    return today;
  },
  artist: ({ key }) => (engine ? artistStory(engine, key) : null),
  /** `count` is of the artists whose main genre it is, who stand first on the genre's page. */
  genreMap() {
    if (!engine) return { leading: [], others: [] };
    const { leading, others } = genreMap(engine), mains = everyArtist(engine).map((a) => a.main);
    return { leading: leading.map((g) => ({ ...g, count: mains.filter((name) => name === g.name).length })), others };
  },
  genre: ({ name }) => (engine ? genreStory(engine, name) : null),
  overview: ({ period }) => (engine ? overview(engine, period) : null),
  suspects: () => (engine ? suspects(engine) : []),
  /** The last test of past months, or nothing. `run` makes one, unless the last is of these same plays. `old`: plays came in since. */
  async backtest({ run = false } = {}) {
    const { plays, first, last, hours } = summary(), of = [plays, first, last, hours].join(), at = epoch, mine = !sample;
    let result = mine ? await store.get('kv', 'tested') : sampleTest;
    if (run && result?.of !== of) {
      result = { of, ...(await testMonths(library)) };
      if (at === epoch) { if (mine) await store.put('kv', 'tested', result); else sampleTest = result; }
    }
    return result ? { ...result, old: result.of !== of } : null;
  },
  /** Favorites to start from, one per artist. `skip` moves on to the next ones, and starts again after the last. */
  starters: ({ skip = 0 } = {}) => { if (!engine) { const at = skip % WELL_KNOWN.length; return WELL_KNOWN.slice(at, at + 6); }
    const score = wanted(engine, 'favorites'), seen = new Set(), out = [];
    for (const s of [...score.keys()].sort((a, b) => score[b] - score[a])) { const a = engine.profile.artistOf[s]; if (seen.has(a) || !score[s]) continue; seen.add(a); out.push({ ...library.tracks[s], plays: engine.profile.counted[s] }); if (out.length === 60) break; }
    const at = out.length ? skip % out.length : 0;
    return out.slice(at, at + 6); },

  /**
   * Look up genres for artists that have none, most played first. Runs quietly while the app is open and hands over each group as it
   * arrives. An artist nobody knows is asked about again at the next start; the local service remembers for a few days. `again` says after
   * how many seconds to call this again, because a service was silent or rests. `fresh`: the connection is back, so nobody has to wait.
   */
  async findGenres({ fresh = false }, report) {
    if (!engine || sample) return summary();
    const mine = epoch, open = () => lookups && mine === epoch;
    if (filling.epoch !== epoch) filling = { epoch };
    if (fresh) for (const waiting of filling.aside?.values() || []) waiting.at = 0;
    const { failed, again } = await fillGenres({
      state: filling,
      next: (amount, skip) => (open() && engine ? withoutGenres(amount, skip) : []), report,
      ask: async (artists, deep) => (await api('genres', null, mine, { body: { artists: artists.map(({ name, songs }) => ({ name, songs })), deep } })).answers,
      async found(entries) {
        if (!open()) return;
        for (const [key, list] of entries) autoGenres[key] = list;
        engine.genres = allGenres();
        await store.put('kv', 'autoGenres', autoGenres);
      },
      async pause(seconds) {
        const until = Date.now() + seconds * 1000;
        while (open() && (searching || Date.now() < until)) await new Promise((r) => setTimeout(r, 200));
        return open();
      },
    });
    return { ...summary(), genresFailed: failed, genresAgain: open() ? again : 0 };
  },
  async setGenres({ artist, list }) {
    const key = artistKey(artist);
    await nameGenres(() => { if (list.length) genres[key] = list; else delete genres[key]; });
    engine.genres = allGenres();
    return summary();
  },
  /**
   * What the page of an artist shows, or null when nobody can tell who is meant. The songs the listener plays most say who it is, else
   * `titles` or `id`. Whether an artist is new to the listener is decided here, so nothing about plays leaves this computer.
   */
  async aboutArtist({ name, titles = [], id = null }) {
    const at = engine?.profile.artistIndex, mine = at?.get(artistKey(name));
    const played = mine === undefined ? [] : songsOf([mine]).get(mine);
    const songs = [...new Set([...played, ...titles])].slice(0, 3);
    if (!id && !songs.length) return null;
    const page = await api('artist', [['artist', name], ...songs.map((title) => ['title', title]), ...(id ? [['id', id]] : [])], epoch);
    if (page?.albums) page.albums = playedFirst(page.albums, mine);
    if (page?.similar) page.similar = page.similar.map((a) => {
      const key = artistKey(a.name), known = !!at?.has(key);
      return known ? pictured(engine, [{ ...a, key, new: false }])[0] : { ...a, key, new: true };
    });
    return page;
  },
  /** Every artist that counts, most played first, with the genres in use. */
  artists: () => (engine ? everyArtist(engine) : []),
  /** The same file format as version 1, so older label files open too. Holds only what the owner typed. */
  exportGenres() { if (!Object.keys(genres).length) throw new Error('You have not typed any genres yet.'); return encodeGenres(genres); },
  async importGenres({ text }) {
    const found = decodeGenres(text);
    await nameGenres(() => { for (const [name, list] of found) genres[artistKey(name)] = list; });
    if (engine) engine.genres = allGenres();
    return { ...summary(), read: found.length };
  },

  tasteCard({ name }) {
    const score = wanted(engine, 'favorites');
    return encodeTaste(name, [...score.keys()].filter((s) => score[s] > 0).sort((a, b) => score[b] - score[a]).slice(0, 300).map((s) => ({ title: library.tracks[s].title, artist: library.tracks[s].artist, uri: library.tracks[s].uri, weight: score[s] })));
  },
  readTaste: ({ text }) => decodeTaste(text),

  playlists: () => store.all('playlists'),
  savePlaylist: ({ playlist }) => store.put('playlists', playlist.id, playlist),
  deletePlaylist: ({ id }) => store.remove('playlists', id),
  match: ({ artist, title }) => store.get('matches', songKey(artist, title)),
  saveMatch: ({ artist, title, match }) => store.put('matches', songKey(artist, title), match),
};

// YouTube's details may be kept for 30 days. Older ones go when the app starts, and while it stays open.
const forgetOld = () => store.change('matches', (match) => forgetOldDetails(match)).catch(() => {});
forgetOld();
setInterval(forgetOld, 6 * 3600000);

// These do not need the history, so they are answered while it is still being read.
const AT_ONCE = new Set(['load', 'lookups', 'playlists', 'savePlaylist', 'deletePlaylist', 'match', 'saveMatch', 'readTaste']);
// These replace the history, so they wait for each other.
const ALONE = new Set(['import', 'moveOver', 'undoImport', 'sample', 'leaveSample', 'clear']);
// And these store something about the history on screen. While everything is being deleted they would bring a part of it back.
const ABOUT = new Set(['savePlaylist', 'saveMatch', 'shown', 'feedback', 'takeBack', 'taste', 'setGenres']);
let alone = Promise.resolve(), emptying = null;
async function run(id, action, value) {
  if (!AT_ONCE.has(action)) await loaded;
  if (ABOUT.has(action) && await emptying) throw new Error('Everything was just deleted.');
  if (!ALONE.has(action)) return perform(id, action, value);
  const turn = alone.then(() => {
    const answer = perform(id, action, value);
    if (action === 'clear' && !sample) { const mine = emptying = answer.then(() => true, () => false).finally(() => { if (emptying === mine) emptying = null; }); }
    return answer;
  });
  alone = turn.catch(() => {});
  return turn;
}
async function perform(id, action, value) {
  return actions[action](value || {}, (progress) => self.postMessage({ id, progress }));
}
self.onmessage = async ({ data: { id, action, value } }) => {
  const answer = run(id, action, value);
  if (action === 'load') loaded = answer.catch(() => {});
  try { self.postMessage({ id, value: await answer }); }
  catch (error) { self.postMessage({ id, error: error?.message || 'Something went wrong.' }); }
};
