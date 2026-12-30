import { AsyncLocalStorage } from 'node:async_hooks';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { readJson } from '../read.js';

export const LABS = 'https://labs.api.listenbrainz.org/', LISTENS = 'https://api.listenbrainz.org/1/';
export const LASTFM = 'https://ws.audioscrobbler.com/2.0/', MUSICBRAINZ = 'https://musicbrainz.org/ws/2/';
const DAY = 86400000, FOUND = 30 * DAY, MISSING = 4 * DAY;
/** Milliseconds between two requests to the same host. */
const PACE = {
  'labs.api.listenbrainz.org': 350, 'api.listenbrainz.org': 1000, 'ws.audioscrobbler.com': 250, 'coverartarchive.org': 120,
  'musicbrainz.org': 1100, 'query.wikidata.org': 300, 'commons.wikimedia.org': 200, 'upload.wikimedia.org': 50,
  'open.spotify.com': 50, 'image-cdn-ak.spotifycdn.com': 20, 'image-cdn-fa.spotifycdn.com': 20,
};
/** How long to leave a host alone when it says "slow down" without saying for how long. MusicBrainz says so after any short burst. */
const REST = { 'musicbrainz.org': 3 };
const REFUSED = 600; // seconds, after a page meant for browsers came back instead of an answer
export const MBID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
/** Names from outside end up in matching and on screen, so odd or endless ones are dropped here. */
const usable = (text) => typeof text === 'string' && !!text && text.length <= 500;
export const named = (t) => usable(t.title) && usable(t.artist);

/** The answer, or `otherwise` when it takes too long. The task itself goes on, so its answer is there next time. */
export function within(ms, task, otherwise = null) {
  let timer;
  return Promise.race([task, new Promise((r) => { timer = setTimeout(r, ms, otherwise); })]).finally(() => clearTimeout(timer));
}
/** An error that says after how many seconds asking again makes sense. */
const later = (message, until) => Object.assign(new Error(message), { wait: Math.max(1, Math.ceil((until - Date.now()) / 1000)) });

/** The way out: every host is paced, every answer is cached on disk, and everything under way can be given up at once. */
export function createNet({ cacheDir, fetch: request = globalThis.fetch, pace = PACE }) {
  const pending = new Map(), next = new Map(), pausedUntil = new Map(), onStop = [];
  let running = new AbortController();
  // A lookup takes several requests. All of them follow the signal that was current when it began.
  const scope = new AsyncLocalStorage(), begin = (task) => (...args) => scope.run(running.signal, task, ...args);
  function stop() {
    running.abort(); running = new AbortController(); next.clear();
    const left = [...pending.values()];
    pending.clear();
    for (const tell of onStop) tell();
    return left;
  }
  const sleep = (ms, signal) => new Promise((r) => {
    const timer = setTimeout(r, ms);
    signal.addEventListener('abort', () => { clearTimeout(timer); r(); }, { once: true });
  });

  /**
   * Requests to one host leave one after another. `lane` is for what someone is looking at right now: it does not wait
   * behind background work. A connection that drops is tried once more; a host that objects is left alone for a while.
   */
  async function polite(url, { lane = '', limit = 10000, ...options } = {}) {
    const host = new URL(url).hostname, line = host + lane, signal = scope.getStore();
    const paused = () => { const until = pausedUntil.get(host) || 0; if (until > Date.now()) throw later('paused', until); };
    for (let again = true; ; again = false) {
      signal.throwIfAborted(); paused();
      const now = Date.now(), at = Math.max(now, next.get(line) || 0);
      next.set(line, at + (pace[host] ?? 300));
      if (at > now) await sleep(at - now, signal);
      signal.throwIfAborted(); paused(); // it may have objected while this one waited
      try {
        const headers = { 'User-Agent': 'desktop-playlist-app/2.0', ...options.headers };
        const response = await request(url, { ...options, headers, signal: AbortSignal.any([signal, AbortSignal.timeout(limit)]) });
        signal.throwIfAborted();
        if (response.status === 429 || response.status === 503) {
          const until = Date.now() + Math.min(120, Number(response.headers.get('Retry-After')) || REST[host] || 20) * 1000;
          pausedUntil.set(host, until);
          throw Object.assign(later('paused', until), { asked: true });
        }
        return response;
      } catch (error) {
        if (!again || !(error instanceof TypeError) || signal.aborted) throw error; // fetch reports a dropped connection as a TypeError
      }
    }
  }
  async function json(url, options) {
    const response = await polite(url, options);
    if ([204, 400, 404].includes(response.status)) return null;
    if (!response.ok) throw new Error('HTTP ' + response.status);
    // "Verifying your browser": the host wants no programs just now. That is respected, not worked around.
    if (/^text\/html/.test(response.headers.get('Content-Type') || '')) {
      const host = new URL(url).hostname, until = Date.now() + REFUSED * 1000;
      pausedUntil.set(host, until);
      throw later('refused', until);
    }
    return readJson(response);
  }
  /** For background work: waits out a short "slow down" and asks again. MusicBrainz is often busy for everyone, and free a second later. */
  async function patiently(url, options) {
    for (let tries = 1; ; ) {
      try { return await json(url, options); } catch (error) {
        if (!(error.wait <= 30) || tries === 8) throw error;
        if (error.asked) tries++; // waiting because others were told to is not a try
        await sleep(error.wait * 1000 + 500 * tries, scope.getStore());
      }
    }
  }

  const file = (kind, id, extension) => path.join(cacheDir, kind, crypto.createHash('sha1').update(id.toLowerCase()).digest('hex') + extension);
  /** Remember successful answers, including "nothing exists". Failures are not remembered, nor what `keep` turns down. */
  function cached(kind, id, load, keep = () => true) {
    const key = kind + '\n' + id;
    if (!pending.has(key)) {
      const answer = (async () => {
        const target = file(kind, id, '.json'), signal = scope.getStore();
        try {
          const saved = JSON.parse(await fs.readFile(target, 'utf8'));
          if (Date.now() - saved.at < (saved.value === null ? MISSING : FOUND)) return saved.value;
        } catch { /* not cached yet */ }
        const value = (await load()) ?? null;
        signal.throwIfAborted();
        if (!keep(value)) return value;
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
   * `ask` gets up to `most` of them and returns the answers in the same order.
   */
  function together(ask, { most, wait }) {
    const waiting = [];
    let timer = null;
    onStop.push(() => { clearTimeout(timer); timer = null; for (const w of waiting.splice(0)) w.reject(new Error('stopped')); });
    async function send() {
      const group = waiting.splice(0, most);
      timer = waiting.length ? setTimeout(send, 0) : null;
      try {
        const answers = await ask(group.map((w) => w.question));
        group.forEach((w, i) => w.resolve(answers[i] ?? null));
      } catch (error) { for (const w of group) w.reject(error); }
    }
    return (question) => new Promise((resolve, reject) => { waiting.push({ question, resolve, reject }); timer ??= setTimeout(send, wait); });
  }
  const clear = async () => { await Promise.allSettled(stop()); await fs.rm(cacheDir, { recursive: true, force: true }); };
  return { begin, polite, json, patiently, cached, together, file, stop, clear };
}

/** A question in a JSON body. */
export const post = (value) => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value) });
