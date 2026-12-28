// The library lives here. The page sends questions and gets small answers, so importing years of history
// or ranking thousands of songs never blocks a click.
import { blend } from '../core/blend.js';
import { alternatives, compose, preference } from '../core/compose.js';
import { anchors, mergeCandidates } from '../core/discover.js';
import { createEngine } from '../core/engine.js';
import { backtest } from '../core/evaluate.js';
import { addPlays, emptyLibrary, fromLegacy, parseRows, refresh } from '../core/history.js';
import { ideas, overview, searchLibrary, suspects, timeline } from '../core/insights.js';
import { sampleLibrary } from '../core/sample.js';
import { decodeTaste, encodeTaste } from '../core/share.js';
import { artistKey, fold, songKey, table } from '../core/text.js';
import { readHistoryZip } from '../core/zip.js';
import * as store from './store.js';

let library = emptyLibrary(), engine = null, sample = false, genres = table(), autoGenres = table();
const blankTaste = () => ({ songs: table(), artists: table(), shown: table(), names: table(), never: { songs: [], artists: [] }, muted: { songs: [], artists: [] } });
let taste = blankTaste(), before = null; // the library as it was before the last import, for undo
let epoch = 0; // rises whenever the library is replaced, so late background answers can tell they are out of date
let pools = new Map();
let lookups = false; // set by the page; nothing below may contact the network while this is off
const sets = (group) => ({ songs: new Set(group.songs), artists: new Set(group.artists) });

/** Saved objects come back with JavaScript's inherited names, so every table is rebuilt without them. */
async function readTaste() {
  const saved = (await store.get('kv', 'taste')) || {}, blank = blankTaste();
  return { songs: table(saved.songs), artists: table(saved.artists), shown: table(saved.shown), names: table(saved.names), never: { ...blank.never, ...saved.never }, muted: { ...blank.muted, ...saved.muted } };
}
const readGenres = async () => table(await store.get('kv', 'genres'));
const allGenres = () => table(autoGenres, genres); // what the owner typed always wins

function learn() {
  engine = library.song.length ? { ...createEngine(library, { genres: allGenres(), feedback: taste, never: sets(taste.never), muted: sets(taste.muted) }) } : null;
}
const saveTaste = () => (sample ? null : store.put('kv', 'taste', taste));
const saveLibrary = () => (sample ? null : store.put('kv', 'library', library));

function summary() {
  if (!engine) return { ready: false };
  const { profile } = engine;
  let artists = 0, songs = 0, hours = 0;
  for (const a of profile.artists) if (a.loved) artists++;
  for (let s = 0; s < profile.count; s++) if (profile.loved[s]) songs++;
  for (const ms of library.ms) hours += ms / 3600000;
  return {
    ready: true, sample, plays: library.song.length, songs, artists, hours, first: library.date[0], last: library.date.at(-1),
    timeline: timeline(engine), ideas: ideas(engine), genres: genreList(), never: describeTaste('never'), muted: describeTaste('muted'),
  };
}
function genreList() {
  const count = new Map();
  for (const artist of engine.profile.artists) if (artist.loved) for (const g of engine.genres[artist.key] || []) count.set(g.toLowerCase(), (count.get(g.toLowerCase()) || 0) + artist.loved);
  return [...count].sort((a, b) => b[1] - a[1]).slice(0, 60).map(([name]) => name);
}
const describeTaste = (group) => ({
  songs: taste[group].songs.map((key) => { const t = library.tracks.find((x) => x.key === key); return { key, name: t ? t.title + ' by ' + t.artist : taste.names[key] || key }; }),
  artists: taste[group].artists.map((key) => ({ key, name: engine?.profile.artists[engine.profile.artistIndex.get(key)]?.name || taste.names[key] || key })),
});

async function api(route, song, mine) {
  if (!lookups || mine !== epoch) throw new Error('Lookups are off.');
  const response = await fetch('/api/' + route + '?' + new URLSearchParams({ artist: song.artist, title: song.title }));
  if (!response.ok) throw new Error('offline');
  return response.json();
}

/** Unheard songs for a recipe. Lists are fetched once per starting song and kept for the session. */
async function discover(recipe, report) {
  const starts = anchors(engine, recipe).filter((a) => a.title), id = starts.map((a) => a.key).join() + '|' + recipe.adventure;
  if (pools.has(id)) return pools.get(id);
  let done = 0, reached = false;
  const mine = epoch;
  const lists = [], queue = [...starts];
  await Promise.all(Array.from({ length: 3 }, async () => {
    for (let anchor; (anchor = queue.shift()); ) {
      try {
        const answer = await api('similar', anchor, mine);
        reached ||= answer.reached;
        for (const tracks of answer.lists) lists.push({ anchor, tracks });
      } catch { /* one missing list only makes the pool smaller */ }
      report({ done: ++done, total: starts.length });
    }
  }));
  if (mine !== epoch) throw new Error('Your history changed. Try again.');
  const result = { pool: mergeCandidates(engine, lists, { adventure: recipe.adventure ?? 0.5 }), reached };
  if (reached) { if (pools.size > 20) pools.delete(pools.keys().next().value); pools.set(id, result); }
  return result;
}

const actions = {
  lookups({ on }) { lookups = on; },
  async load() {
    let migrated = 0;
    const saved = await store.get('kv', 'library');
    taste = await readTaste();
    genres = await readGenres();
    autoGenres = table(await store.get('kv', 'autoGenres'));
    if (saved) { library = refresh(saved); if (library !== saved) await saveLibrary(); }
    else {
      const old = await store.readLegacy().catch(() => null);
      if (old?.plays?.length) {
        const result = fromLegacy(old);
        library = result.library; genres = result.genres; migrated = library.song.length;
        await saveLibrary(); await store.put('kv', 'genres', genres);
      }
    }
    learn();
    return { ...summary(), migrated };
  },
  async import({ files }, report) {
    if (sample) { library = emptyLibrary(); sample = false; epoch++; genres = await readGenres(); taste = await readTaste(); }
    const notes = []; let plays = [], read = 0;
    for (const file of files) {
      report({ stage: 'reading', name: file.name });
      try {
        if (file.size > 600e6) throw new Error('this file is too large. Spotify’s own files are much smaller.');
        const entries = /\.zip$/i.test(file.name) ? readHistoryZip(await file.arrayBuffer()) : [{ name: file.name, text: await file.text() }], already = read;
        for await (const entry of entries) { const found = parseRows(JSON.parse(entry.text)); read++; plays = plays.concat(found); report({ stage: 'reading', name: entry.name.split('/').pop(), plays: plays.length }); }
        if (read === already) notes.push(file.name + ' holds no listening history.');
      } catch (error) { notes.push(file.name + ': ' + (error instanceof SyntaxError ? 'this is not a Spotify history file.' : error.message)); }
    }
    report({ stage: 'learning', plays: plays.length });
    const result = addPlays(library, plays), old = library;
    // Plays already here can still bring links, albums and skips the first export did not have.
    if (result.added || result.duplicates) library = result.library;
    let learned;
    // Save only what has been read back successfully, so no file can leave a library that will not open.
    try { learn(); learned = summary(); if (library !== old) await saveLibrary(); } catch (error) { library = old; learn(); throw error; }
    pools.clear();
    before = result.added && old.song.length ? old : null;
    return { ...learned, canUndo: !!before, added: result.added, duplicates: result.duplicates, notes, read };
  },
  async undoImport() { if (!before || sample) return summary(); library = before; before = null; epoch++; pools.clear(); learn(); await saveLibrary(); return summary(); },
  sample() { before = null; ({ library, genres } = sampleLibrary({ end: Date.now() - 6 * 3600000 })); sample = true; epoch++; taste = blankTaste(); autoGenres = table(); pools.clear(); learn(); return summary(); },
  async clear() {
    epoch++; before = null;
    library = emptyLibrary(); genres = table(); autoGenres = table(); sample = false; pools.clear(); taste = blankTaste();
    await Promise.all(['kv', 'playlists', 'matches'].map(store.clear));
    await store.deleteLegacy();
    learn();
    return summary();
  },

  async compose({ recipe }, report) {
    if (!engine) return { tracks: [], notes: [] };
    if (recipe.friend) return { tracks: blend(engine, recipe.friend, recipe, sets(taste.never)), notes: [] };
    let pool = [], reached = true;
    if (recipe.newness > 0 && !sample && lookups) ({ pool, reached } = await discover(recipe, report));
    const result = compose({ ...engine, clock: Date.now() }, recipe, pool);
    if (recipe.newness > 0 && !reached) result.notes.unshift({ kind: 'offline' });
    if (recipe.newness > 0 && sample) result.notes.unshift({ kind: 'sample' });
    return result;
  },
  async alternatives({ recipe, tracks, index }, report) {
    const pool = tracks[index]?.isNew && !sample && lookups ? (await discover(recipe, report)).pool : [];
    return alternatives({ ...engine, clock: Date.now() }, recipe, tracks, index, pool);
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
    const artist = artistKey(track.artist), clamp = (n) => Math.max(-4, Math.min(4, n));
    taste.songs[track.key] = clamp((taste.songs[track.key] || 0) + value);
    taste.artists[artist] = clamp((taste.artists[artist] || 0) + value / 3);
    if (value > 0) delete taste.shown[track.key];
    await saveTaste();
  },
  async taste({ group, type, key, name, on }) {
    const list = taste[group][type].filter((k) => k !== key);
    if (on) { list.push(key); if (name) taste.names[key] = name; }
    taste[group][type] = list;
    await saveTaste();
    learn();
    return summary();
  },

  search: ({ query }) => (engine ? { ...searchLibrary(engine, query), genres: genreList().filter((g) => g.includes(fold(query))).slice(0, 3) } : { songs: [], artists: [], genres: [] }),
  overview: ({ period }) => (engine ? overview(engine, period) : null),
  suspects: () => (engine ? suspects(engine) : []),
  backtest: () => ({ favorites: backtest(library, { genres: engine.genres }), forgotten: backtest(library, { flavor: 'forgotten', genres: engine.genres }) }),
  starters: () => { if (!engine) return []; const score = preference(engine.profile, 'favorites'), seen = new Set(), out = [];
    for (const s of [...score.keys()].sort((a, b) => score[b] - score[a])) { const a = engine.profile.artistOf[s]; if (seen.has(a) || !score[s]) continue; seen.add(a); out.push({ ...library.tracks[s], plays: engine.profile.counted[s] }); if (out.length === 6) break; }
    return out; },

  /** Look up genres for the most-played artists that have none. Runs quietly in the background. */
  async findGenres({ amount = 60 }, report) {
    if (!engine || sample) return summary();
    const wanted = engine.profile.artists.map((a, i) => ({ ...a, i })).filter((a) => a.loved && !engine.genres[a.key] && !(a.key in autoGenres)).sort((a, b) => b.loved - a.loved).slice(0, amount);
    const mine = epoch;
    let found = 0, failures = 0;
    for (const [n, artist] of wanted.entries()) {
      if (!lookups || mine !== epoch) break;
      const s = library.tracks.findIndex((_, x) => engine.profile.artistOf[x] === artist.i && engine.profile.loved[x]);
      try { const { genres: list } = await api('genres', library.tracks[s], mine); if (mine !== epoch) return summary(); autoGenres[artist.key] = list || []; if (list) found++; failures = 0; } catch { if (++failures >= 3) break; }
      report({ done: n + 1, total: wanted.length });
      if (n % 10 === 9 && mine === epoch) await store.put('kv', 'autoGenres', autoGenres);
    }
    if (found && mine === epoch) { await store.put('kv', 'autoGenres', autoGenres); engine.genres = allGenres(); }
    return summary();
  },
  async setGenres({ artist, list }) { const key = artistKey(artist); if (list.length) genres[key] = list; else delete genres[key]; if (!sample) await store.put('kv', 'genres', genres); engine.genres = allGenres(); return summary(); },
  artistGenres: ({ artist }) => engine?.genres[artistKey(artist)] || [],

  tasteCard({ name }) {
    const score = preference(engine.profile, 'favorites');
    return encodeTaste(name, [...score.keys()].filter((s) => score[s] > 0).sort((a, b) => score[b] - score[a]).slice(0, 300).map((s) => ({ title: library.tracks[s].title, artist: library.tracks[s].artist, uri: library.tracks[s].uri, weight: score[s] })));
  },
  readTaste: ({ text }) => decodeTaste(text),

  playlists: () => store.all('playlists'),
  savePlaylist: ({ playlist }) => store.put('playlists', playlist.id, playlist),
  deletePlaylist: ({ id }) => store.remove('playlists', id),
  match: ({ artist, title }) => store.get('matches', songKey(artist, title)),
  saveMatch: ({ artist, title, match }) => store.put('matches', songKey(artist, title), match),
};

self.onmessage = async ({ data: { id, action, value } }) => {
  try { self.postMessage({ id, value: await actions[action](value || {}, (progress) => self.postMessage({ id, progress })) }); } catch (error) { self.postMessage({ id, error: error.message || 'Something went wrong.' }); }
};
