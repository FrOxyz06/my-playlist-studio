import { AsyncLocalStorage } from 'node:async_hooks';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { readJson } from '../read.js';

export const LABS = 'https://labs.api.listenbrainz.org/', LISTENS = 'https://api.listenbrainz.org/1/', LASTFM = 'https://ws.audioscrobbler.com/2.0/';
const DAY = 86400000, FOUND = 30 * DAY, MISSING = 4 * DAY;
export const PACE = { 'labs.api.listenbrainz.org': 350, 'api.listenbrainz.org': 1000, 'ws.audioscrobbler.com': 250, 'coverartarchive.org': 120, 'open.spotify.com': 50, 'image-cdn-ak.spotifycdn.com': 20, 'image-cdn-fa.spotifycdn.com': 20 };
export const MBID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
/** Names from outside end up in matching and on screen, so odd or endless ones are dropped here. */
export const named = (t) => typeof t.title === 'string' && typeof t.artist === 'string' && !!t.title && !!t.artist && t.title.length <= 500 && t.artist.length <= 500;

/** The way out: every host is paced, every answer is cached on disk, and everything under way can be given up at once. */
export function createNet({ cacheDir, fetch: request = globalThis.fetch, pace = PACE }) {
  const pending = new Map(), next = new Map(), pausedUntil = new Map();
  let running = new AbortController();
  const onStop = [];
  // A lookup takes several requests. All of them follow the signal that was current when it began.
  const scope = new AsyncLocalStorage(), begin = (task) => (...args) => scope.run(running.signal, task, ...args);
  const stop = () => { running.abort(); running = new AbortController(); next.clear(); const left = [...pending.values()]; pending.clear(); for (const tell of onStop) tell(); return left; };

  /** Requests to one host leave one after another. `lane` is for what someone is looking at right now: it does not wait behind background work. */
  async function polite(url, { lane = '', ...options } = {}) {
    const host = new URL(url).hostname, line = host + lane, now = Date.now(), signal = scope.getStore();
    signal.throwIfAborted();
    if ((pausedUntil.get(host) || 0) > now) throw new Error('paused');
    const at = Math.max(now, next.get(line) || 0);
    next.set(line, at + (pace[host] ?? 300));
    if (at > now) await new Promise((r) => { const timer = setTimeout(r, at - now); signal.addEventListener('abort', () => { clearTimeout(timer); r(); }, { once: true }); });
    signal.throwIfAborted();
    if ((pausedUntil.get(host) || 0) > Date.now()) throw new Error('paused'); // asked to slow down while this one waited
    const response = await request(url, { ...options, headers: { 'User-Agent': 'desktop-playlist-app/2.0', ...options.headers }, signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]) });
    signal.throwIfAborted();
    if (response.status === 429 || response.status === 503) pausedUntil.set(host, Date.now() + Math.min(120, Number(response.headers.get('Retry-After')) || 20) * 1000);
    return response;
  }
  const json = async (url, options) => {
    const response = await polite(url, options);
    if (response.status === 404 || response.status === 400 || response.status === 204) return null;
    if (!response.ok) throw new Error('HTTP ' + response.status);
    return readJson(response);
  };
  const file = (kind, id, extension) => path.join(cacheDir, kind, crypto.createHash('sha1').update(id.toLowerCase()).digest('hex') + extension);
  /** Remember successful answers, including "nothing exists". Network failures are not remembered. */
  function cached(kind, id, load) {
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
        await fs.mkdir(path.dirname(target), { recursive: true });
        await fs.writeFile(target, JSON.stringify({ at: Date.now(), value }));
        return value;
      })().finally(() => { if (pending.get(key) === answer) pending.delete(key); });
      pending.set(key, answer);
    }
    return pending.get(key);
  }
  return { begin, polite, json, cached, file, stop, onStop, clear: async () => { await Promise.allSettled(stop()); await fs.rm(cacheDir, { recursive: true, force: true }); } };
}
