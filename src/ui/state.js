import { DEFAULT_RECIPE, MOMENTS } from '../core/compose.js';
import { artistKey } from '../core/text.js';
import { createSpotify } from './spotify.js';
import { day } from './kit.js';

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
export const ask = (action, value, onProgress) => new Promise((resolve, reject) => { const id = ++nextId; waiting.set(id, { resolve, reject, onProgress }); worker.postMessage({ id, action, value }); });

export const desktop = globalThis.desktop;
export const spotify = createSpotify({ desktop });
export const state = { summary: { ready: false }, view: 'make', playlists: [], draft: null, openId: null, busy: 0 };
export const bus = new EventTarget();
export const changed = (name) => bus.dispatchEvent(new Event(name));

/** Anything that must not be interrupted by an update restart goes through here. */
export async function working(task) { state.busy++; try { return await task(); } finally { state.busy--; } }

// Online lookups are off until chosen. They send song and artist names, never plays or dates.
export const online = { asked: () => localStorage.getItem('studio-online') !== null, on: () => localStorage.getItem('studio-online') === 'on' && !state.summary.sample, async set(value) {
  localStorage.setItem('studio-online', value ? 'on' : 'off');
  await online.apply();
  changed('online');
}, /** The worker and the local server both refuse lookups until they are told the choice. */
async apply() {
  const on = localStorage.getItem('studio-online') === 'on';
  ask('lookups', { on });
  await fetch('/api/lookups?on=' + (on ? 1 : 0), { method: 'POST', headers: { 'Content-Type': 'application/json' } }).catch(() => {});
} };
const ready = online.apply();
export const lookupsReady = () => ready;

/** Leading artists keep one colour everywhere. Others get a quieter tint, so a colour never claims to be someone else. */
let lead = new Map();
export function setSummary(summary) {
  state.summary = summary;
  lead = new Map((summary.timeline?.layers || []).slice().sort((a, b) => b.hours - a.hours).map((l, i) => [l.key, `var(--c${i + 1})`]));
  changed('summary');
}
export function colorOf(value) {
  const key = typeof value === 'string' ? value : artistKey(value.artist);
  if (lead.has(key)) return lead.get(key);
  let hash = 7;
  for (const c of key) hash = (hash * 31 + c.codePointAt(0)) >>> 0;
  return `color-mix(in oklab, var(--c${(hash % 7) + 1}) ${38 + (hash % 4) * 8}%, var(--c-rest))`;
}

export const newRecipe = (changes = {}) => ({ ...structuredClone(DEFAULT_RECIPE), adventure: 0.5, salt: 1 + Math.floor(Math.random() * 1e6), ...changes });
export function nameFor(recipe) {
  if (recipe.friend) return 'With ' + recipe.friend.name;
  if (recipe.seeds.length) { const names = recipe.seeds.map((s) => s.title || s.name); return names.length > 2 ? names[0] + ' and more' : names.join(' and '); }
  if (recipe.period) {
    const { from, to } = recipe.period, month = { month: 'long', year: 'numeric' }, a = day(from + 3 * 86400000, month), b = day(to - 3 * 86400000, month);
    return a === b ? a : a.split(' ')[1] === b.split(' ')[1] ? a.split(' ')[0] + ' to ' + b : a + ' to ' + b;
  }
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
addEventListener('pagehide', () => [...waitingToSave.keys()].forEach(flush));

export async function loadPlaylists() {
  const all = await ask('playlists'), open = new Map(state.playlists.map((p) => [p.id, p])), { sample } = state.summary;
  // What is already open is the newest copy. Replacing it would strand the editor's changes.
  state.playlists = [...(sample ? state.playlists.filter((p) => p.sample) : []), ...all.filter((p) => p.id !== 'draft').map((p) => open.get(p.id) || p)].sort((a, b) => b.created - a.created);
  if (!sample) state.draft ??= all.find((p) => p.id === 'draft') || null;
  changed('playlists');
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
export async function keep(playlist) {
  const saved = { ...playlist, id: crypto.randomUUID(), created: Date.now(), stale: false, sample: !!state.summary.sample };
  await addPlaylist(saved);
  forgetSaves(['draft']); state.draft = null;
  await ask('deletePlaylist', { id: 'draft' });
  return saved;
}
