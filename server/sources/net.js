import { AsyncLocalStorage } from 'node:async_hooks';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { readJson } from '../read.js';
import { guarded, needsYes, notAgreed } from './consent.js';

export const LABS = 'https://labs.api.listenbrainz.org/', LISTENS = 'https://api.listenbrainz.org/1/';
export const LASTFM = 'https://ws.audioscrobbler.com/2.0/', MUSICBRAINZ = 'https://musicbrainz.org/ws/2/';
const DAY = 86400000, FOUND = 30 * DAY, MISSING = 4 * DAY;
/** Milliseconds between two requests to the same host. */
const PACE = {
  'labs.api.listenbrainz.org': 350, 'api.listenbrainz.org': 1000, 'ws.audioscrobbler.com': 250, 'coverartarchive.org': 120,
  'musicbrainz.org': 1100, 'query.wikidata.org': 300, 'commons.wikimedia.org': 200, 'upload.wikimedia.org': 50, 'thumb.wikimedia.org': 50,
  'open.spotify.com': 50, 'image-cdn-ak.spotifycdn.com': 20, 'image-cdn-fa.spotifycdn.com': 20,
};
/** How long to leave a host alone when it says "slow down" without saying for how long. MusicBrainz says so after any short burst. */
const REST = { 'musicbrainz.org': 3 };
const REFUSED = 3600; // seconds, at least, after a host said it wants no programs
const ONCE = 60; // seconds after a single refusal, which may be about one question only, or about a bad moment
/** Hosts of single pictures. One of them may be refused without the host minding the others. */
const PICTURES = /^(coverartarchive\.org|(upload|thumb)\.wikimedia\.org|[\w-]+\.(spotifycdn\.com|scdn\.co))$/;
const IN_A_ROW = 3;
/**
 * Whose request goes next: what someone waits for, then the open page of an artist, faces, and background work. Equals go in the order they
 * came. `open` is that page at Wikidata: its few questions go before the many of a page that was left.
 */
const RANK = { search: 0, open: 0.5, music: 1, covers: 1, names: 2, page: 3, faces: 4, '': 5 };
/**
 * Hosts that get one question at a time, the next when the whole answer is here. Wikidata allows five at once and a minute of work a minute
 * (mediawiki.org, Wikidata Query Service/User Manual, "Query limits"), but was seen refusing a third one.
 */
const ALONE = new Set(['query.wikidata.org']);
const GRACE = 300; // milliseconds faces and background work wait there, because the covers of the same page ask a moment later
/** "Retry-After" is a number of seconds or a date. It is honoured in full. */
function restOf(response) {
  const text = response.headers.get('Retry-After') || '', seconds = /^\d+$/.test(text) ? Number(text) : (Date.parse(text) - Date.now()) / 1000;
  return seconds > 0 ? seconds : 0;
}
/** Nothing, or a list or record with nothing in one of its places: worth asking about again before long. */
const emptyList = (value) => Array.isArray(value) && !value.length;
const empty = (value) => value === null || emptyList(value)
  || (typeof value === 'object' && !Array.isArray(value) && Object.values(value).some(emptyList));
export const MBID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
/** Names from outside end up in matching and on screen, so odd or endless ones are dropped here. */
const usable = (text) => typeof text === 'string' && !!text && text.length <= 500;
export const named = (t) => usable(t.title) && usable(t.artist);
export const isName = usable;

/** The answer, or `otherwise` when it takes too long. The task itself goes on, so its answer is there next time. */
export function within(ms, task, otherwise = null) {
  let timer;
  return Promise.race([task, new Promise((r) => { timer = setTimeout(r, ms, otherwise); })]).finally(() => clearTimeout(timer));
}
/** An error for what is still under way: asking again costs nothing and may find it. */
export const stillLate = () => Object.assign(new Error('late'), { late: true });
/** An error that says after how many seconds asking again makes sense. */
const later = (message, until) => Object.assign(new Error(message), { wait: Math.max(1, Math.ceil((until - Date.now()) / 1000)) });

/** The way out: every host is paced, every answer is cached on disk, and everything under way can be given up at once. */
export function createNet({ cacheDir, fetch: request = globalThis.fetch, pace = PACE }) {
  const pending = new Map(), brief = new Map(), queues = new Map(), onStop = [], restFile = path.join(cacheDir, 'rests.json');
  const refusals = new Map(); // host → what it refused since its last answer. The same picture counts once
  let resting = null; // host → when it may be asked again. Kept on disk, so a restart does not forget it
  let running = new AbortController(), agreed = false; // to the newer text about what is sent, see consent.js
  // A lookup takes several requests. All of them follow the signal that was current when it began.
  const scope = new AsyncLocalStorage(), begin = (task) => (...args) => scope.run(running.signal, task, ...args);
  function stop() {
    running.abort(); running = new AbortController();
    const left = [...pending.values()];
    pending.clear(); brief.clear();
    for (const tell of onStop) tell();
    return left;
  }
  /** Taking a yes back also gives up what is waiting or under way. */
  function agree(yes) {
    const less = agreed && !yes;
    agreed = yes === true;
    brief.clear(); // more may be asked now
    if (less) stop();
  }
  const sleep = (ms, signal) => new Promise((r) => {
    const done = () => { clearTimeout(timer); signal.removeEventListener('abort', done); r(); }, timer = setTimeout(done, ms);
    signal.addEventListener('abort', done, { once: true });
  });

  const rests = () => (resting ??= fs.readFile(restFile, 'utf8').then((text) => new Map(Object.entries(JSON.parse(text))), () => new Map()));
  async function keepRests(map) {
    const left = [...map].filter(([, until]) => until > Date.now() + 5000);
    if (!left.length) return;
    await fs.mkdir(cacheDir, { recursive: true });
    await fs.writeFile(restFile, JSON.stringify(Object.fromEntries(left)));
  }
  /** Leave a host alone for some seconds. Whoever was waiting for a turn there hears it at once. */
  async function rest(host, seconds, message) {
    const map = await rests(), until = Math.max(map.get(host) || 0, Date.now() + seconds * 1000);
    map.set(host, until);
    for (const w of queues.get(host)?.waiting.splice(0) || []) w.go();
    if (seconds > 5) await keepRests(map).catch(() => {});
    return Object.assign(later(message, until), { host, asked: true });
  }

  /** Waits for a turn, and returns what to call when it is over. There is one clock per host; a lane only decides who goes next. */
  function turn(host, lane, signal) {
    if (!queues.has(host)) queues.set(host, { at: 0, waiting: [], timer: null, busy: null });
    const line = queues.get(host), rank = RANK[lane], alone = ALONE.has(host);
    const chosen = () => line.waiting.reduce((a, b) => (b.rank < a.rank ? b : a), line.waiting[0]);
    const next = () => {
      clearTimeout(line.timer); line.timer = null;
      if (line.busy || !line.waiting.length) return;
      line.timer = setTimeout(() => {
        line.timer = null;
        const first = chosen();
        if (!first) return;
        line.waiting.splice(line.waiting.indexOf(first), 1);
        line.at = performance.now() + (pace[host] ?? 300);
        const mine = alone ? {} : null; // whose turn it is. It ends once, also when everything is given up
        line.busy = mine;
        const over = () => { first.signal.removeEventListener('abort', over); if (mine && line.busy === mine) { line.busy = null; next(); } };
        if (mine) first.signal.addEventListener('abort', over, { once: true });
        first.go(over); next();
      }, Math.max(0, Math.max(line.at, chosen().from) - performance.now()));
    };
    return new Promise((go) => {
      // The signal lives as long as lookups are on, so nobody who had their turn stays on its list.
      const mine = { rank, signal, go: (over) => { signal.removeEventListener('abort', leave); go(over); }, from: alone && rank > RANK.page ? performance.now() + GRACE : 0 };
      const leave = () => { const i = line.waiting.indexOf(mine); if (i >= 0) line.waiting.splice(i, 1); go(); };
      signal.addEventListener('abort', leave, { once: true });
      line.waiting.push(mine);
      next();
    });
  }

  /**
   * One request, in its turn. `lane` is for what someone is looking at right now: it goes ahead of background work. A connection
   * that drops is tried once more. A host that says "slow down" or "no" is left alone, for as long as it asks. `read` turns the response
   * into the answer, still within the turn.
   */
  async function polite(url, { read = (response) => response, lane = '', limit = 10000, what = null, ...options } = {}) {
    const { hostname: host } = new URL(url), signal = scope.getStore(), map = await rests(), more = needsYes(url, options.body, what);
    if (guarded(url)) options.redirect = 'error';
    const check = () => {
      signal.throwIfAborted();
      if (more && !agreed) throw notAgreed();
      const until = map.get(host) || 0;
      if (until > Date.now()) throw Object.assign(later('paused', until), { host });
    };
    for (let again = true; ; again = false) {
      check();
      const over = (await turn(host, lane, signal)) || (() => {});
      try {
        check(); // it may have objected while this one waited
        const headers = { 'User-Agent': 'desktop-playlist-app/2.0', ...options.headers };
        const response = await request(url, { ...options, headers, signal: AbortSignal.any([signal, AbortSignal.timeout(limit)]) });
        signal.throwIfAborted();
        const { status } = response;
        if (status === 429 || status === 503) throw await rest(host, restOf(response) || REST[host] || 20, 'paused');
        // "Verifying your browser" is a no as well. That is respected, not worked around.
        const page = status === 200 && /^text\/html/.test(response.headers.get('Content-Type') || '');
        const no = status === 401 || status === 403;
        if (no) {
          const one = PICTURES.test(host), refused = refusals.get(host) || new Set();
          check(); // refusals that were on their way together are one
          refusals.set(host, refused.add(one ? url : Symbol('refusal')));
          if (refused.size < IN_A_ROW) throw one ? Object.assign(new Error('refused'), { host, refused: true }) : await rest(host, restOf(response) || ONCE, 'refused');
        }
        refusals.delete(host);
        if (no || page) throw await rest(host, Math.max(REFUSED, restOf(response)), 'refused');
        return await read(response);
      } catch (error) {
        if (!again || !(error instanceof TypeError) || signal.aborted) throw error; // fetch reports a dropped connection as a TypeError
      } finally { over(); }
    }
  }
  /**
   * An answer as data. A status that is not a success is a failure. Only where it is known to mean "there is no such thing" does
   * `none` turn a 404 into null. `anyway` reads the body whatever the status, for a service that explains itself there.
   */
  const json = (url, { none = false, anyway = false, ...options } = {}) => polite(url, { ...options, read(response) {
    if (none && response.status === 404) return null;
    if (!response.ok && !anyway) throw Object.assign(new Error('HTTP ' + response.status), { status: response.status });
    return readJson(response);
  } });
  /**
   * For background work: waits out a "slow down" of up to `longest` seconds and asks again. MusicBrainz is often busy for everyone, and free
   * a second later.
   */
  async function patiently(url, { longest = 30, ...options } = {}) {
    for (let tries = 1; ; ) {
      try { return await json(url, options); } catch (error) {
        if (!(error.wait <= longest) || tries === 8) throw error;
        if (error.asked) tries++; // waiting because others were told to is not a try
        await sleep(error.wait * 1000 + 500 * tries, scope.getStore());
      }
    }
  }

  const nameOf = (id) => crypto.createHash('sha1').update(id.toLowerCase()).digest('hex');
  const file = (kind, id, extension) => path.join(cacheDir, kind, nameOf(id) + extension);
  /** An answer kept on disk, or null. Asks nobody and waits for nobody. */
  const known = (kind, id) => fs.readFile(file(kind, id, '.json'), 'utf8').then((text) => JSON.parse(text).value ?? null).catch(() => null);
  /**
   * Remember successful answers, including "nothing exists". Failures are not remembered, nor what `keep` turns down:
   * that is only at hand for `moment` ms, so a page that asks again at once costs nothing. */
  function cached(kind, id, load, keep = () => true, moment = 0) {
    const key = kind + '\n' + id, last = brief.get(key);
    if (last?.until > Date.now()) return Promise.resolve(last.value);
    brief.delete(key);
    if (!pending.has(key)) {
      const answer = (async () => {
        const target = file(kind, id, '.json'), signal = scope.getStore();
        try {
          const saved = JSON.parse(await fs.readFile(target, 'utf8'));
          if (Date.now() - saved.at < (empty(saved.value) ? MISSING : FOUND)) return saved.value;
        } catch { /* not cached yet */ }
        const value = (await load()) ?? null;
        signal.throwIfAborted();
        if (!keep(value)) { if (moment) brief.set(key, { value, until: Date.now() + moment }); return value; }
        await fs.mkdir(path.dirname(target), { recursive: true });
        await fs.writeFile(target, JSON.stringify({ at: Date.now(), value }));
        return value;
      })().finally(() => { if (pending.get(key) === answer) pending.delete(key); });
      pending.set(key, answer);
    }
    return pending.get(key);
  }
  /**
   * Many questions, one request. A page asks about everything on it at the same moment, so questions are collected for `wait` ms.
   * `ask` gets up to `most` of them and returns the answers in the same order. With `oneByOne`, those that come while an answer is under way
   * wait for it and then go together: a service that takes one question at a time gets a few long ones instead of many short ones.
   */
  function together(ask, { most, wait, oneByOne = false }) {
    const waiting = [];
    let timer = null, asking = null;
    onStop.push(() => { clearTimeout(timer); timer = asking = null; for (const w of waiting.splice(0)) w.reject(new Error('stopped')); });
    /** Hands out the answers, or returns why there are none. */
    async function attempt(group) {
      try {
        const answers = await ask(group.map((w) => w.question));
        group.forEach((w, i) => w.resolve(answers[i] ?? null));
        return null;
      } catch (error) { return error; }
    }
    /** One question the service cannot read must not spoil the others. If neither half can be read, it is not about one question. */
    async function divide(group, error, first = true) {
      const half = group.length >> 1, halves = [group.slice(0, half), group.slice(half)], errors = [];
      if (error.status === 400 && half) for (const part of halves) errors.push(await attempt(part));
      if (!errors.length || (first && errors.every(Boolean))) { for (const w of group) w.reject(error); return; }
      for (const [i, part] of halves.entries()) if (errors[i]) await divide(part, errors[i], false);
    }
    function send() {
      const group = waiting.splice(0, most), mine = asking = {};
      timer = waiting.length && !oneByOne ? setTimeout(send, 0) : null;
      attempt(group).then((error) => error && divide(group, error)).finally(() => {
        if (asking !== mine) return; // everything was given up meanwhile
        asking = null;
        if (waiting.length) timer ??= setTimeout(send, 0);
      });
    }
    return (question) => new Promise((resolve, reject) => {
      waiting.push({ question, resolve, reject });
      if (!oneByOne || !asking) timer ??= setTimeout(send, wait);
    });
  }
  /** Give everything up and empty the cache. `settled` waits for what is still being written by others. */
  async function clear(settled = async () => {}) {
    await Promise.allSettled(stop());
    await settled();
    await fs.rm(cacheDir, { recursive: true, force: true, maxRetries: 3 }); // on Windows a file that is just being read stays a moment
    await keepRests(await rests()); // emptying the cache is no reason to ask a resting service again
  }
  /** Forget that a host said no, because the reason is gone. */
  async function wake(host) {
    const map = await rests();
    if (map.delete(host)) await fs.writeFile(restFile, JSON.stringify(Object.fromEntries(map))).catch(() => {});
  }
  return { begin, polite, json, patiently, cached, known, together, file, stop, agree, clear, wake };
}

/** A question in a JSON body. */
export const post = (value) => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value) });
