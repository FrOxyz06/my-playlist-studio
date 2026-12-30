import { createRequire } from 'node:module';
import { createSaving } from '../src/core/saving.js';
import { createSpotifySession } from '../src/core/spotify.js';
import { createSpotify } from '../src/ui/spotify.js';

/**
 * A person, the app, and a small Spotify or YouTube, all driven by a seeded dice. After every step the rules of src/core/saving.js are
 * checked on what the service holds:
 *   1. a song somebody added there by hand is never lost, unless they chose Replace in that very save
 *   2. there is never a second playlist without a yes
 *   3. a save that nothing disturbed ends with the right list, name and visibility
 *   4. a change made by hand leads to a question before anything is written over it
 * Included: other releases of a song (linked_from), files from a computer, refused videos, edits in the middle of a save, 100 songs a request.
 */
const { youtubeService } = createRequire(import.meta.url)('../desktop/youtube-saving.cjs');
const START = Date.UTC(2026, 11, 1), NOTE = 'Made with Playlist Studio';
function dice(seed) {
  let a = seed >>> 0;
  const next = () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const below = (n) => Math.floor(next() * n);
  return { below, chance: (p) => next() < p, one: (list) => list[below(list.length)] };
}
const count = (list, id) => list.reduce((n, x) => n + (x === id), 0);
/** `list` without what is in `gone`, each as often as it is there. */
const minus = (list, gone) => { const left = [...gone]; return list.filter((id) => { const i = left.indexOf(id); if (i >= 0) left.splice(i, 1); return i < 0; }); };

/** What both services share: playlists, a clock, and one request per save that goes wrong. */
function server(d) {
  const w = { lists: {}, me: 'anna', now: START, fault: null, stale: null, made: 0, items: 0 };
  /** `change` carries the request out. A fault stops it before, loses the answer after, or is a plain refusal. */
  w.request = (writes, change, atomic) => {
    if (w.meddle && !atomic && --w.meddle.in <= 0) { w.meddle = null; w.hit = 'edited'; w.byHand(); }
    if (writes) w.wrote = true;
    if (w.fault && writes && --w.fault.in <= 0) {
      const { kind } = w.fault; w.fault = null; w.hit = kind;
      if (kind === 'after') { if (d.chance(0.3)) w.stale = structuredClone(w.lists); change(); }
      throw Object.assign(new Error(kind), { kind });
    }
    return change();
  };
  w.add = (name, privacy) => { const id = 'P' + ++w.made; w.lists[id] = { id, owner: w.me, name, privacy, at: w.now, list: [] }; return w.lists[id]; };
  w.item = (id) => ({ id, item: 'i' + ++w.items });
  /** Every state of a playlist has its own number, as Spotify's snapshot_id. */
  w.version = (l) => JSON.stringify([l.name, l.privacy, l.list.map((e) => e.item)]);
  /** Servers can be a moment behind, right after a lost answer. */
  w.read = (id) => { const from = w.stale?.[id] || w.lists[id]; w.stale = null; return from; };
  return w;
}

const REFUSED = (id) => /^video.*[1-9]7$/.test(id) || id === 'video000007';
function youtube(d) {
  const w = server(d), records = {};
  const show = (l) => ({ id: l.id, snippet: { title: l.name, description: NOTE, publishedAt: new Date(l.at).toISOString() }, status: { privacyStatus: l.privacy }, contentDetails: { itemCount: l.list.length } });
  const answer = (endpoint, params, method, body) => {
    if (endpoint === 'playlists' && method === 'POST') return show(w.add(body.snippet.title, body.status.privacyStatus));
    if (endpoint === 'playlists' && method === 'PUT') { const l = w.lists[body.id]; l.name = body.snippet.title; l.privacy = body.status?.privacyStatus ?? l.privacy; return show(l); }
    if (endpoint === 'playlists') return { items: params.mine ? Object.values(w.lists).filter((l) => l.owner === w.me).map(show) : [show(w.lists[params.id])] };
    if (method === 'GET') { const at = +(params.pageToken || 0), { list } = at ? w.lists[params.playlistId] : w.read(params.playlistId);
      return { items: list.slice(at, at + 50).map((e) => ({ id: e.item, contentDetails: { videoId: e.id } })), nextPageToken: at + 50 < list.length ? String(at + 50) : undefined }; }
    if (method === 'DELETE') { for (const l of Object.values(w.lists)) l.list = l.list.filter((e) => e.item !== params.id); return null; }
    if (method === 'POST' && REFUSED(body.snippet.resourceId.videoId)) throw Object.assign(new Error('no'), { kind: 'video' });
    const { list } = w.lists[body.snippet.playlistId], at = body.snippet.position ?? list.length;
    if (method === 'PUT' && !list.some((e) => e.item === body.id)) throw Object.assign(new Error('gone'), { kind: 'gone' });
    if (method === 'PUT') { list.splice(at, 0, ...list.splice(list.findIndex((e) => e.item === body.id), 1)); return {}; }
    const made = w.item(body.snippet.resourceId.videoId); list.splice(at, 0, made); return { id: made.item };
  };
  const api = async (endpoint, params, { method, body } = {}) => {
    const how = method || (body ? 'POST' : 'GET');
    try { return w.request(how !== 'GET', () => answer(endpoint, params, how, body)); }
    catch (error) { throw Object.assign(error, error.kind === 'video' ? { reason: 'forbidden', status: 403 } : error.kind === 'gone' ? { reason: 'playlistItemNotFound', status: 404 } : error.kind === 'refused' ? { quota: true, status: 403 } : { ambiguous: true, status: d.chance(0.2) ? 503 : undefined }); }
  };
  w.record = (me = w.me) => records[me] || null;
  w.save = ({ plan, ...how }) => createSaving({ service: youtubeService({ api, taken: () => Object.values(records).map((r) => r.id) }), load: (key) => records[key] || null,
    store: async (key, r) => { if (r) records[key] = structuredClone(r); else delete records[key]; }, wait: async () => {} }).save(w.me, plan, how);
  return w;
}

/** Spotify plays some songs from another release, and then names the one that was added in `linked_from`. */
const swapped = (uri) => (/^spotify:track.*3$/.test(uri) ? { uri: uri.replace('track:0', 'track:9'), linked_from: { uri } } : { uri });
function spotify(d) {
  const w = server(d), sessions = {}, reply = (data, status = 200) => new Response(JSON.stringify(data), { status });
  const show = (l) => ({ id: l.id, name: l.name, public: l.privacy === 'public', snapshot_id: w.version(l), description: NOTE, owner: { id: w.me }, items: { total: l.list.length } });
  const answer = (path, query, method, body) => {
    if (path === '/me') return { id: w.me, display_name: w.me };
    if (path === '/me/library/contains') return [true];
    if (path === '/me/playlists' && method === 'POST') return show(w.add(body.name, body.public ? 'public' : 'private'));
    if (path === '/me/playlists') { const mine = Object.values(w.lists).filter((l) => l.owner === w.me).map(show); return { total: mine.length, items: mine.slice(+query.get('offset')) }; }
    const [, , id, items] = path.split('/'), l = w.lists[id];
    if (!items && method === 'PUT') return void Object.assign(l, { name: body.name, privacy: body.public ? 'public' : 'private' });
    if (!items) return show(query.get('fields')?.startsWith('name') && w.stale?.[id] || l);
    if (method === 'GET') { const at = +query.get('offset'), { list } = at ? l : w.read(id); return { total: list.length, items: list.slice(at, at + 100).map((e) => ({ item: swapped(e.id) })) }; }
    if (body.uris.length > 100 || body.uris.some((x) => !/^spotify:track:0/.test(x))) throw Object.assign(new Error('bad'), { kind: 'refused' });
    l.list = [...(method === 'PUT' ? [] : l.list), ...body.uris.map(w.item)]; return {};
  };
  const fetch = async (url, { method = 'GET', body } = {}) => {
    // The one gap that is left: Spotify cannot tie a replacement to the state that was just looked at.
    const u = new URL(url), checked = w.checked; w.checked = u.searchParams.get('fields') === 'snapshot_id';
    try { return reply(w.request(method !== 'GET', () => answer(u.pathname.slice(3), u.searchParams, method, body && JSON.parse(body)),
      method === 'PUT' && checked) ?? {}); }
    catch (error) { if (error.kind === 'refused') return reply({}, 400); throw error; }
  };
  const session = async (me) => {
    if (sessions[me]) return sessions[me];
    const tokens = { access_token: 'a', refresh_token: 'r', expires: START + 1e10, authorizedAt: START, scope: 'playlist-modify-private playlist-modify-public playlist-read-private' };
    const store = { load: async () => tokens, save: async () => {}, clear: async () => {}, loadAccounts: async () => [], saveAccounts: async () => {}, loadPending: () => null, savePending() {} };
    sessions[me] = createSpotifySession({ store, open() {}, fetch, wait: async () => {} }); await sessions[me].resume(); return sessions[me];
  };
  const app = createSpotify({ wait: async () => {}, desktop: { onSpotifyReturn() {}, spotify: async (action, value) => {
    const s = await session(w.me);
    try { return { ok: true, value: await s[action](value), status: s.status() }; } catch (e) { return { ok: false, error: e.message, code: e.status, ambiguous: e.ambiguous, status: s.status() }; }
  } } });
  let sent = {}, last = {};
  w.record = (me = w.me) => last[me] || null;
  w.save = ({ plan, ...how }) => app.save({ name: plan.name, uris: plan.ids, isPublic: plan.privacy === 'public', sent, ...how,
    onSent: async (next) => { const was = sent.spotify || {}; for (const [code, r] of Object.entries(next.spotify)) if (JSON.stringify(was[code]) !== JSON.stringify(r)) last[w.me] = r; sent = structuredClone(next); } });
  return w;
}

const ID = { spotify: (n) => 'spotify:track:' + String(n).padStart(22, '0'), youtube: (n) => 'video' + String(n).padStart(6, '0') };
/** One life of a playlist. Returns null, or what went wrong with the steps that led there. */
export async function live(kind, seed, { faults = true, steps = 12, long = kind === 'spotify' ? 0.25 : 0.02, switching = true } = {}) {
  const d = dice(seed), w = (kind === 'spotify' ? spotify : youtube)(d), id = ID[kind], log = [], real = Date.now;
  let strangers = 9000, failed = {}, wrong = null, yes = {}, creates = 0;
  const size = d.chance(long) ? 95 + d.below(156) : 1 + d.below(10), plan = { name: 'Mix', privacy: 'private', ids: Array.from({ length: size }, (_, i) => id(i)) };
  // Per account: the playlist in use, songs `hand` added to it, and songs whose origin nobody could prove or that were taken out by hand.
  const about = {}, all = {}, mine = () => (about[w.me] ??= {}), of = (l) => (all[l.id] ??= { hand: [], out: new Set(), unsure: new Set(), touched: false });
  const ids = (l) => l.list.map((e) => e.id), say = (what) => log.push(what), brief = (list) => (list.length > 14 ? list.length + ' songs' : list.map((x) => +x.slice(-6)).join(' '));
  const fail = (why) => { wrong ??= { kind, seed, why, log: log.slice(-(globalThis.WHOLE || 9)) }; };

  const flight = () => { const s = w.record()?.step; return s ? [s.add, ...(s.write || [])].filter(Boolean) : []; };
  function byHand(during) {
    const l = w.lists[mine().id] || (during && Object.values(w.lists).findLast((x) => x.owner === w.me)); if (!l) return;
    const a = of(l), what = d.below(10), { list } = l; a.touched = true;
    if (failed[w.me] || during) for (const x of [...plan.ids, ...ids(l), ...flight()]) a.unsure.add(x);
    if (what < 6 || !list.length) {
      let song = kind === 'spotify' && d.chance(0.04) ? 'spotify:local:a:b:' + ++strangers : d.chance(0.7) ? id(++strangers) : id(d.below(size + 12));
      // The very song the app was just asked to add, or one just taken out there, looks the same on the service either way.
      if (flight().includes(song) || a.gone?.has(song)) song = id(++strangers);
      a.hand.push(song); (a.fresh ??= []).push(song); a.out.delete(song); list.splice(d.chance(0.6) ? list.length : d.below(list.length + 1), 0, w.item(song)); say('hand adds ' + brief([song]));
    } else if (what < 8) {
      const [e] = list.splice(d.below(list.length), 1); a.out.add(e.id); (a.gone ??= new Set()).add(e.id);
      // Added and removed between two looks: only the ids are to be seen, so that comes to nothing.
      const undone = a.fresh?.indexOf(e.id) ?? -1; if (undone >= 0) a.fresh.splice(undone, 1);
      if (undone >= 0 || count(a.hand, e.id) > count(ids(l), e.id)) a.hand.splice(a.hand.indexOf(e.id), 1); say('hand removes ' + brief([e.id]));
    } else if (what < 9) { list.splice(d.below(list.length), 0, ...list.splice(d.below(list.length), 1)); say('hand moves one'); } else { l.name = d.one(['Mix', 'Theirs']); a.named = l.name; (a.names ??= new Set()).add(l.name); say('hand renames'); }
    w.stale = null; // by now every server has caught up
  }
  w.byHand = () => byHand(true);
  const lost = (l) => minus(of(l).hand, ids(l));
  /** Songs that are missing because a save was cut off must at least be written down, to be put back. */
  const owed = (l) => JSON.stringify(w.record(l.owner) || {});
  function check(l, done) {
    const gone = lost(l); if (!gone.length) return;
    if (done || failed[l.owner] !== l.id || gone.some((x) => !owed(l).includes(x))) fail(`hand-added ${brief(gone)} lost`);
  }

  async function save({ calm = false, mode = null } = {}) {
    let theirs = null, shown;
    for (let turn = 0; turn < 12 && !wrong; turn++) {
      w.fault = faults && !calm && d.chance(0.45) ? { in: 1 + d.below(d.chance(0.7) ? 4 : 2 * plan.ids.length + 4), kind: d.one(['before', 'after', 'refused']) } : null;
      w.meddle = faults && !calm && d.chance(0.12) ? { in: 1 + d.below(8) } : null;
      const goal = structuredClone(plan), before = Object.keys(w.lists).length, had = mine().id; let result = null, error = null; w.hit = null; w.wrote = false;
      const { rest = [], step } = w.record() || {}, debt = [...rest, ...(step?.write || []), ...(step?.rest || [])]; // cut off, and counted in the question
      const empty = Object.values(w.lists).filter((x) => !x.list.length && !of(x).touched).map((x) => x.id);
      const start = had && JSON.stringify(ids(w.lists[had])), title = had && w.lists[had].name;
      const edited = had && !failed[w.me] && of(w.lists[had]).last !== undefined && of(w.lists[had]).last !== start;
      try { result = await w.save({ plan: goal, mode, theirs, shown }); } catch (e) { error = e; }
      w.fault = null; w.meddle = null; creates = Object.keys(w.lists).length - before;
      say(`save ${brief(goal.ids)} ${mode || ''} ${theirs || ''} -> ${result ? 'done' : error.known || error.message}${w.hit ? ', cut ' + w.hit : ''}`);
      if (creates) { const l = Object.values(w.lists).at(-1); if (mine().any && mode !== 'new' && !yes[w.me]) fail('a second playlist without a yes'); mine().any = true; mine().id = l.id; yes[w.me] = false; }
      if (mode === 'new' && !creates && !result) yes[w.me] = true;
      const l = w.lists[mine().id], a = l && of(l);
      if (l) say('  there: ' + brief(ids(l)));
      if (theirs === 'replace' && had && w.wrote) { // the one save that may take songs of theirs out, but only those the question was about
        const kept = ids(w.lists[had]), old = of(w.lists[had]), told = [...JSON.parse(shown)[2], ...debt];
        old.hand = old.hand.filter((x, i) => count(old.hand.slice(0, i + 1), x) <= Math.max(count(kept, x), count(old.hand, x) - count(told, x)));
      }
      if (error?.known === 'changed' && had && start !== JSON.stringify(ids(w.lists[had])) && !w.hit && error.changes.added + error.changes.removed === 0) fail('changed before the question');
      failed[w.me] = result ? null : l?.id;
      for (const x of Object.values(w.lists)) check(x, x === l ? !!result : x.owner === w.me);
      if (l && w.record()?.seen?.ids.join() === ids(l).join()) { a.gone?.clear(); a.fresh = []; }
      if (result && edited && !theirs && !creates && w.hit !== 'edited') fail('no question about a change made by hand');
      if (a && theirs === 'replace' && error?.known !== 'changed' && l.name !== a.named) a.named = null;
      if (a && w.hit === 'edited') a.plan = null; // a name given in the moment of renaming cannot be told from one that was not taken
      if (result) {
        const there = ids(l);
        const wanted = goal.ids.filter((x) => kind === 'spotify' || !REFUSED(x) || there.includes(x));
        const other = Object.values(w.lists).find((x) => result.url.endsWith(x.id));
        // One of ours that an earlier, abandoned try left empty may be taken for an unconfirmed new one.
        if (other !== l && empty.includes(other.id) && mode === 'new') { mine().id = other.id; return true; }
        if (other !== l) { fail('saved into another playlist than the last one'); return true; }
        a.last = JSON.stringify(w.record()?.seen?.ids || there); // what the app knows
        if (!w.hit) {
          const [named, right] = [a.named, l.name === goal.name]; a.named = right ? null : l.name;
          if (!right && (theirs === 'replace' || !a.names?.has(l.name))) fail('the name is ' + l.name);
          if (right && theirs !== 'replace' && named && title === named && named !== goal.name && a.plan === goal.name) fail('a name given by hand was undone');
          if (l.privacy !== goal.privacy) fail('the visibility is ' + l.privacy);
          a.plan = goal.name;
          if ((theirs === 'replace' || !a.touched) && there.join() !== wanted.join()) fail('the list is not the one asked for: ' + brief(there));
          const missing = wanted.filter((x) => !there.includes(x) && !a.out.has(x)); if (missing.length) fail('missing ' + brief(missing));
          const extra = minus(there, a.hand).filter((x, i, rest) => rest.indexOf(x) !== i || !(goal.ids.includes(x) || a.unsure.has(x))); if (extra.length) fail('left behind or twice: ' + brief(extra));
        }
        if (theirs === 'replace' && w.hit !== 'edited') { a.out.clear(); a.hand = a.hand.filter((x) => there.includes(x)); a.touched = a.hand.length > 0 || a.unsure.size > 0; }
        return true;
      }
      if (error.known === 'saved') { mode = d.chance(0.9) ? 'update' : 'new'; theirs = null; }
      else if (error.known === 'changed') { theirs = !error.changes.empty && !error.changes.fixed && d.chance(0.65) ? 'keep' : 'replace'; shown = error.shown; mode = mode === 'new' ? 'new' : 'update'; if (shown && !calm && d.chance(0.15)) byHand(); }
      else if (error.known === 'uncertain') { w.now += 180000; theirs = null; if (error.url) mode = 'new'; }
      else if (w.hit) { theirs = null; if (!calm && d.chance(0.5)) return false; if (!calm && d.chance(0.3)) byHand(); }
      else if (kind === 'youtube' && goal.ids.every(REFUSED)) return true; // nothing in this list can be saved
      else { fail('unexpected: ' + error.message); return false; }
    }
    if (!wrong && calm) fail('never finished');
    return false;
  }

  Date.now = () => w.now;
  try {
    await save();
    for (let i = 0; i < steps && !wrong; i++) {
      w.now += 180000; const what = d.below(20);
      if (what < 6) byHand();
      else if (what < 9) {
        const n = d.below(3); if (n === 0 && plan.ids.length > 1) plan.ids.splice(d.below(plan.ids.length), 1);
        else if (n === 1) { const x = id(d.below(size + 12)); if (!plan.ids.includes(x)) plan.ids.splice(d.below(plan.ids.length + 1), 0, x); } else plan.ids.push(plan.ids.shift());
      } else if (what < 10 && d.chance(0.3)) { plan.name = d.one(['Mix', 'Mix 2']); plan.privacy = d.one(['private', 'public']); say('app renames'); } else if (what < 10 && switching) { w.me = w.me === 'anna' ? 'ben' : 'anna'; say('now ' + w.me); } else await save({ mode: d.chance(0.06) ? 'new' : null });
    }
    if (!wrong) await save({ calm: true }); // whatever happened, a last quiet save brings everything together
  } catch (error) { fail('crash: ' + error.stack.split('\n').slice(0, 3).join(' | ')); } finally { Date.now = real; }
  return wrong;
}
export const setUp = () => { const data = new Map(); globalThis.localStorage = { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, String(v)), removeItem: (k) => data.delete(k) }; };
