import { DEFAULT_RECIPE, MOMENTS } from '../core/compose.js';
import { ownName } from '../core/shelf.js';
import { artistKey, songKey } from '../core/text.js';
import { resembling } from './answers.js';
import { createSpotify } from './spotify.js';
import { day, select } from './kit.js';

// One shared state object, one way to change it, one event when it does.
// The page's policy allows no script address except this one.
const policy = globalThis.trustedTypes?.createPolicy('studio', { createScriptURL: (url) => { if (url !== '/src/ui/worker.js') throw new Error('Unknown script.'); return url; } }) || { createScriptURL: (url) => url };
const worker = new Worker(policy.createScriptURL('/src/ui/worker.js'), { type: 'module' }), waiting = new Map();
let nextId = 0;
worker.onmessage = ({ data }) => {
  const call = waiting.get(data.id);
  if (!call) return;
  if ('progress' in data) { call.onProgress?.(data.progress); return; }
  waiting.delete(data.id);
  'error' in data ? call.reject(new Error(data.error)) : call.resolve(data.value);
};
worker.onerror = () => { for (const call of waiting.values()) call.reject(new Error('Playlist Studio’s engine stopped. Restart the app.')); waiting.clear(); };
// Requests that store something. The window waits for these before it closes; anything else may be cut short.
const WRITES = new Set(['savePlaylist', 'deletePlaylist', 'shown', 'feedback', 'takeBack', 'taste', 'setGenres', 'importGenres', 'saveMatch',
  'import', 'moveOver', 'undoImport', 'clear', 'gone']), writing = new Set();
export function ask(action, value, onProgress) {
  const answer = new Promise((resolve, reject) => {
    const id = ++nextId;
    waiting.set(id, { resolve, reject, onProgress });
    worker.postMessage({ id, action, value });
  });
  if (WRITES.has(action)) { const ended = answer.then(() => {}, () => {}).then(() => writing.delete(ended)); writing.add(ended); }
  return answer;
}

export const desktop = globalThis.desktop;
export const spotify = createSpotify({ desktop, onChange: () => changed('accounts') });
export const state = { summary: { ready: false }, view: 'home', playlists: [], draft: null, openId: null, busy: 0 };
export const bus = new EventTarget();
export const changed = (name) => bus.dispatchEvent(new Event(name));

/** Anything that must not be interrupted by an update restart goes through here. */
export async function working(task) { state.busy++; try { return await task(); } finally { state.busy--; } }

// Online lookups are off until chosen. They send song and artist names, never plays or dates.
/** Which text a yes belongs to, as in server/sources/consent.js. 2 added: song names to Wikidata, artist names to Wikipedia. Change it whenever more is sent, or to others. */
const TERMS = '2';
export const online = { asked: () => localStorage.getItem('studio-online') !== null, on: () => localStorage.getItem('studio-online') === 'on' && !state.summary.sample, /** Off, or on again with what was agreed to before. Only `answer` agrees to more. */ async set(value) {
  localStorage.setItem('studio-online', value ? 'on' : 'off');
  await online.apply();
  changed('online');
}, /** Did the yes cover everything that is sent today? Someone who agreed to less keeps what they agreed to, and is asked once. */
agreed: () => online.on() && localStorage.getItem('studio-terms') === TERMS,
mustAsk: () => online.on() && ![TERMS, 'not ' + TERMS].includes(localStorage.getItem('studio-terms')),
/** To a question that named everything sent today, artist photos too. A choice made about the photos alone stays. A yes turns lookups on. */
async answer(yes) {
  if (yes) { localStorage.setItem('studio-online', 'on'); agree(); } else { localStorage.setItem('studio-terms', 'not ' + TERMS); if (!online.photosAsked()) localStorage.setItem('studio-photos', 'off'); }
  await online.apply();
  changed('online');
},
/** To the switch in Settings. Its text says nothing about photos, so it decides nothing about them. */
async answerTerms(yes) { localStorage.setItem('studio-terms', yes ? TERMS : 'not ' + TERMS); await online.apply(); changed('online'); },
photos: () => online.on() && localStorage.getItem('studio-photos') === 'on',
photosAsked: () => localStorage.getItem('studio-photos') !== null,
setPhotos(value) { localStorage.setItem('studio-photos', value ? 'on' : 'off'); changed('online'); }, /** The worker and the local server both refuse lookups until they are told the choice. */
async apply() {
  const on = () => localStorage.getItem('studio-online') === 'on', terms = localStorage.getItem('studio-terms') === TERMS ? TERMS : 1;
  if (!on()) ask('lookups', { on: false });
  await fetch('/api/lookups?on=' + (on() ? 1 : 0) + '&terms=' + terms, { method: 'POST', headers: { 'Content-Type': 'application/json' } }).catch(() => {});
  if (on()) ask('lookups', { on: true }); // only now, so no question arrives before the service knows what was agreed to
} };
function agree() {
  localStorage.setItem('studio-terms', TERMS);
  if (!online.photosAsked()) localStorage.setItem('studio-photos', 'on');
}
const ready = online.apply();
export const lookupsReady = () => ready;

/**
 * Music from outside the history. A search someone types goes to Spotify when it is connected, and otherwise to the free
 * databases. Whoever chose to stay offline stays offline, and the fictional sample has nothing real to look up.
 */
const covers = new Map();
let coverLine = Promise.resolve(), coversPaused = 0;
export const catalog = {
  source: () => (state.summary.sample || localStorage.getItem('studio-online') === 'off' ? null : spotify.connected() ? 'spotify' : online.on() ? 'free' : null),
  /** Songs for what someone typed, without those in `known`, each ready to start from or to add. Never for a song title of ours: it is sent as typed. */
  async search(query, known = []) {
    const source = catalog.source(), seen = new Set(known.map((t) => t.key));
    if (!source) return [];
    let found;
    if (source === 'spotify') { found = await spotify.search(query); if (found.length) found[0] = { ...found[0], famous: true }; } // Spotify puts the best known first
    else { const r = await fetch('/api/search?' + new URLSearchParams({ q: query, what: 'typed' })), data = await r.json().catch(() => ({})); if (!r.ok) throw new Error(data.error || 'The music service could not be reached.'); found = data.songs; }
    return resembling(query, found).map(({ cover, ...t }) => { const key = songKey(t.artist, t.title); if (cover) covers.set(key, Promise.resolve(cover)); return { ...t, key }; }).filter((t) => !seen.has(t.key) && seen.add(t.key)).slice(0, 8);
  },
  /** Is a cover already here from a search? Showing it costs no request. */
  hasCover: (track) => covers.has(track.key),
  /**
   * A cover address from Spotify, or null. Asking sends a song name nobody typed, so it needs lookups to be on.
   * One request at a time, and none for a while after Spotify objects.
   */
  cover(track) {
    const allowed = () => online.on() && spotify.connected();
    if (!covers.has(track.key)) {
      if (!allowed()) return Promise.resolve(null);
      const answer = coverLine.then(() => (Date.now() < coversPaused || !allowed() ? Promise.reject(new Error('paused')) : spotify.cover(track)));
      coverLine = answer.catch(() => {});
      covers.set(track.key, answer.catch(() => { coversPaused = Math.max(coversPaused, Date.now() + 60000); covers.delete(track.key); return null; }));
      if (covers.size > 1000) covers.delete(covers.keys().next().value);
    }
    return covers.get(track.key);
  },
};

/** The last few songs, artists and genres someone started from, offered again. */
const STARTS = 'studio-recent-starts';
export const recentStarts = {
  list() { try { const list = JSON.parse(localStorage.getItem(STARTS)); return Array.isArray(list) ? list.filter((s) => s?.type && (s.title || s.name)) : []; } catch { return []; } },
  add(seed) { if (state.summary.sample) return; const id = (s) => s.type + (s.key || s.name); localStorage.setItem(STARTS, JSON.stringify([seed, ...recentStarts.list().filter((s) => id(s) !== id(seed))].slice(0, 4))); },
  clear: () => localStorage.removeItem(STARTS),
};

/** Leading artists keep one colour everywhere. Others get a quieter tint, so a colour never claims to be someone else. */
let lead = new Map();
export function setSummary(summary) {
  state.summary = summary;
  setColors(summary.timeline);
  changed('summary');
}
export function setColors(timeline) {
  lead = new Map((timeline?.layers || []).slice().sort((a, b) => b.hours - a.hours).map((l, i) => [l.key, `var(--c${i + 1})`]));
}
export function colorOf(value) {
  const key = typeof value === 'string' ? value : artistKey(value.artist);
  if (lead.has(key)) return lead.get(key);
  let hash = 7;
  for (const c of key) hash = (hash * 31 + c.codePointAt(0)) >>> 0;
  return `color-mix(in oklab, var(--c${(hash % 7) + 1}) ${38 + (hash % 4) * 8}%, var(--c-rest))`;
}

export const newRecipe = (changes = {}) => ({ ...structuredClone(DEFAULT_RECIPE), newness: state.summary.ready ? 0 : 1, adventure: 0.5, salt: 1 + Math.floor(Math.random() * 1e6), ...changes });
export function periodName({ from, to }) {
  const month = { month: 'long', year: 'numeric' }, a = day(from + 3 * 86400000, month), b = day(to - 3 * 86400000, month);
  return a === b ? a : a.split(' ')[1] === b.split(' ')[1] ? a.split(' ')[0] + ' to ' + b : a + ' to ' + b;
}
/** Which part of the history to look at: everything, lately, a year, or whatever was picked elsewhere. */
export function periodSelect(period, onChange) {
  const { start, size, weeks } = state.summary.timeline, end = start + weeks.length * size, back = (days) => ({ from: Math.max(start, end - days * 86400000), to: end });
  const choices = [['Last 4 weeks', back(28)], ['Last 6 months', back(182)]];
  const first = new Date(start).getFullYear(), latest = new Date(end - 1).getFullYear();
  if (first !== latest) for (let y = latest; y >= first; y--) choices.push([String(y), { from: Math.max(start, +new Date(y, 0, 1)), to: Math.min(end, +new Date(y + 1, 0, 1)) }]);
  const same = (p) => period && Math.abs(p.from - period.from) < 60000 && Math.abs(p.to - period.to) < 60000;
  if (period && !choices.some(([, p]) => same(p))) choices.unshift([periodName(period), period]);
  const node = select([['', 'All time'], ...choices.map(([name], i) => [i, name])], period ? choices.findIndex(([, p]) => same(p)) : '', (i) => onChange(i === '' ? null : choices[i][1]));
  node.dataset.name = 'period';
  return node;
}
export function nameFor(recipe) {
  if (recipe.friend) return 'With ' + recipe.friend.name;
  if (recipe.seeds.length) { const names = recipe.seeds.map((s) => s.title || s.name); return names.length > 2 ? names[0] + ' and more' : names.join(' and '); }
  if (recipe.period) return periodName(recipe.period);
  const base = { favorites: 'Favorites', lately: 'On repeat', forgotten: 'Forgotten favorites', surprise: 'Out of the hat' }[recipe.flavor];
  if (recipe.moment) return recipe.flavor === 'favorites' ? MOMENTS[recipe.moment].label : base + ', ' + MOMENTS[recipe.moment].label.toLowerCase();
  return recipe.newness >= 0.95 ? 'All new' : recipe.newness > 0 && recipe.flavor === 'favorites' ? 'Favorites and firsts' : base;
}

const strip = ({ dragging: _d, ...track }) => track;
export async function persist(playlist) {
  // A made-up listener's playlists never mix with real ones, and a draft that was replaced or deleted stays gone.
  if (playlist.sample || (playlist.id === 'draft' && (state.summary.sample || state.draft !== playlist))) return;
  await ask('savePlaylist', { playlist: { ...playlist, tracks: playlist.tracks.map(strip), updated: Date.now() } });
}
/** Save shortly after the last change. Each playlist has its own timer, so one never cancels another's. */
const waitingToSave = new Map();
export function saveSoon(playlist, onError) {
  clearTimeout(waitingToSave.get(playlist.id)?.timer);
  waitingToSave.set(playlist.id, { playlist, onError, timer: setTimeout(() => flush(playlist.id), 250) });
}
function flush(id) {
  const { playlist, onError, timer } = waitingToSave.get(id);
  clearTimeout(timer);
  waitingToSave.delete(id);
  persist(playlist).then(() => { if (id !== 'draft') changed('playlists'); }, (error) => onError?.(error));
}
export const forgetSaves = (ids = [...waitingToSave.keys()]) => { for (const id of ids) { clearTimeout(waitingToSave.get(id)?.timer); waitingToSave.delete(id); } };
export const flushAll = () => [...waitingToSave.keys()].forEach(flush);
addEventListener('pagehide', flushAll);
if (desktop?.close) globalThis.close = () => { desktop.close(); }; // the page's own close would skip the step below
/** The window is closing: finish what is being typed, then wait until everything is stored. */
desktop?.onClosing?.(async () => {
  try {
    document.activeElement?.blur?.(); // a field reports its text when it is left
    flushAll();
    while (writing.size) await Promise.all(writing);
  } finally { desktop.saved(); }
});

export async function loadPlaylists(stored = null) {
  const all = stored || (await ask('playlists')), open = new Map(state.playlists.map((p) => [p.id, p])), { sample } = state.summary;
  // What is already open is the newest copy. Replacing it would strand the editor's changes.
  state.playlists = [...(sample ? state.playlists.filter((p) => p.sample) : []), ...all.filter((p) => p.id !== 'draft').map((p) => open.get(p.id) || p)].sort((a, b) => b.created - a.created);
  if (!sample) state.draft ??= all.find((p) => p.id === 'draft') || null;
  changed('playlists');
  // Earlier versions wrote down which Spotify account a playlist went to.
  for (const p of [state.draft, ...state.playlists]) if (p?.sent?.spotify?.print) { p.sent = await spotify.tidySent(p.sent); await persist(p); }
}
export async function addPlaylist(playlist) {
  await persist(playlist);
  state.playlists = [playlist, ...state.playlists.filter((p) => p.id !== playlist.id)].sort((a, b) => b.created - a.created);
  changed('playlists');
}
export async function removePlaylist(id) {
  forgetSaves([id]);
  await ask('deletePlaylist', { id });
  state.playlists = state.playlists.filter((p) => p.id !== id);
  changed('playlists');
}
/**
 * Forget what was sent to Spotify with accounts that are no longer here. Spotify asks for personal data
 * to go when someone disconnects.
 */
export async function forgetSent() {
  const here = (await spotify.accounts()).map((a) => a.id), open = state.summary.sample ? [] : [state.draft, ...state.playlists].filter(Boolean);
  const all = new Map([...(await ask('playlists')), ...open].map((p) => [p.id, p])); // what is open is the newest copy
  for (const playlist of all.values()) {
    const sent = await spotify.forgotten(playlist.sent, here);
    if (!sent) continue;
    playlist.sent = sent;
    await ask('savePlaylist', { playlist: { ...playlist, tracks: playlist.tracks.map(strip) } });
  }
}
/** A name the app gave gets a number when a kept playlist has it already. One that was typed stays as it is. */
export async function keep(playlist) {
  const name = playlist.named ? playlist.name : ownName(playlist.name, state.playlists.map((p) => p.name));
  const saved = { ...playlist, name, id: crypto.randomUUID(), created: Date.now(), stale: false, sample: !!state.summary.sample };
  await addPlaylist(saved);
  forgetSaves(['draft']); state.draft = null;
  if (!saved.sample) await ask('deletePlaylist', { id: 'draft' }); // beside the sample, the one in storage is the person's own
  return saved;
}
