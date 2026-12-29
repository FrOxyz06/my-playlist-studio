import { AsyncLocalStorage } from 'node:async_hooks';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { artistKey, isTrackUri, songKey, splitTitle } from '../src/core/text.js';
import { readBytes, readJson } from './read.js';

const LABS = 'https://labs.api.listenbrainz.org/', LISTENS = 'https://api.listenbrainz.org/1/', LASTFM = 'https://ws.audioscrobbler.com/2.0/';
const SIMILAR_RECORDINGS = 'session_based_days_9000_session_300_contribution_5_threshold_15_limit_50_skip_30';
const SIMILAR_ARTISTS = 'session_based_days_7500_session_300_contribution_3_threshold_10_limit_100_filter_True_skip_30';
const DAY = 86400000, FOUND = 30 * DAY, MISSING = 4 * DAY;
const MBID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

const SPOTIFY_IMAGES = /^https:\/\/([a-z0-9-]+\.)+(spotifycdn\.com|scdn\.co)\//;
const TOGETHER = 25, IN_MEMORY = 300;

const GUESTS = /[([](?:feat\.?|ft\.?|featuring|with) ([^)\]]+)|\s(?:feat\.|ft\.|featuring) (.+)$/i;
/** "Mustard & Travis Scott" → ["Mustard", "Travis Scott"] */
const credits = (names) => names.split(/, | & | \+ | and | x | with | feat\. | ft\. | featuring /i).map((n) => n.trim()).filter(Boolean);
const guestsIn = (title) => { const found = GUESTS.exec(title); return found ? credits(found[1] || found[2]) : []; };

/**
 * Free music metadata. ListenBrainz, Spotify's public song cards and the Cover Art Archive need no account; Last.fm joins in when the
 * user adds a key. Every answer is cached on disk, every host is paced, and every failure returns "nothing found"
 * so the app keeps working offline.
 */
export function createSources({ cacheDir, loadLastfmKey = async () => null, fetch: request = globalThis.fetch, pace = { 'labs.api.listenbrainz.org': 350, 'api.listenbrainz.org': 1000, 'ws.audioscrobbler.com': 250, 'coverartarchive.org': 120, 'open.spotify.com': 50, 'image-cdn-ak.spotifycdn.com': 20, 'image-cdn-fa.spotifycdn.com': 20 } }) {
  const pending = new Map(), next = new Map(), pausedUntil = new Map();
  const waiting = [], images = new Map();
  let running = new AbortController(), gathering = null;
  // A lookup takes several requests. All of them follow the signal that was current when it began.
  const scope = new AsyncLocalStorage(), begin = (task) => (...args) => scope.run(running.signal, task, ...args);
  const stop = () => { running.abort(); running = new AbortController(); next.clear(); const left = [...pending.values()]; pending.clear(); clearTimeout(gathering); gathering = null; for (const w of waiting.splice(0)) w.reject(new Error('stopped')); return left; };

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
  /** Names from outside end up in matching and on screen, so odd or endless ones are dropped here. */
  const named = (t) => typeof t.title === 'string' && typeof t.artist === 'string' && !!t.title && !!t.artist && t.title.length <= 500 && t.artist.length <= 500;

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

  const identify = (artist, title) => cached('identity', artist + '\n' + title, async () => {
    const [row] = (await json(LABS + 'acr-lookup/json?' + new URLSearchParams({ artist_credit_name: artist, recording_name: title }))) || [];
    return MBID.test(row?.recording_mbid || '') ? { recording: row.recording_mbid, release: row.release_mbid, artist: row.artist_mbids?.[0] || null, album: row.release_name || null } : null;
  });

  const listenBrainz = (artist, title) => cached('similar', artist + '\n' + title, async () => {
    const id = await identify(artist, title);
    if (!id) return null;
    const rows = await json(LABS + 'similar-recordings/json?' + new URLSearchParams({ recording_mbids: id.recording, algorithm: SIMILAR_RECORDINGS }));
    const tracks = (rows || []).sort((a, b) => b.score - a.score)
      .map((r) => ({ title: r.recording_name, artist: r.artist_credit_name, album: r.release_name || undefined, mbid: r.recording_mbid })).filter(named);
    if (tracks.length >= 8 || !id.artist) return tracks;
    // Rare songs have no song-level data. Fall back to well-loved songs by the closest artists.
    const near = ((await json(LABS + 'similar-artists/json?' + new URLSearchParams({ artist_mbids: id.artist, algorithm: SIMILAR_ARTISTS }))) || []).slice(0, 4);
    for (const other of near) {
      if (!MBID.test(other.artist_mbid || '')) continue;
      const popular = (await json(LISTENS + 'popularity/top-recordings-for-artist/' + other.artist_mbid)) || [];
      tracks.push(...popular.slice(0, 4).map((r) => ({ title: r.recording_name, artist: r.artist_name, album: r.release_name || undefined, mbid: r.recording_mbid, durationMs: r.length || undefined })).filter(named));
    }
    return tracks;
  });

  const lastfm = (artist, title) => cached('lastfm', artist + '\n' + title, async () => {
    const key = await loadLastfmKey();
    if (!key) throw new Error('no key'); // thrown so that adding a key later takes effect at once
    const data = await json(LASTFM + '?' + new URLSearchParams({ method: 'track.getSimilar', artist, track: title, api_key: key, format: 'json', limit: '60', autocorrect: '1' }));
    if (data?.error && data.error !== 6) throw new Error('Last.fm error ' + data.error);
    return (data?.similartracks?.track || []).map((t) => ({ title: t.name, artist: t.artist?.name, durationMs: t.duration ? t.duration * 1000 : undefined })).filter(named);
  });

  /** Which song this is on Spotify. A list on screen asks for all its songs at the same moment, so they travel in one request. */
  const spotifyId = (artist, title) => new Promise((resolve, reject) => { waiting.push({ artist, title, resolve, reject }); gathering ??= setTimeout(askTogether, 30); });
  async function askTogether() {
    const group = waiting.splice(0, TOGETHER);
    gathering = waiting.length ? setTimeout(askTogether, 0) : null;
    try {
      const rows = (await json(LABS + 'spotify-id-from-metadata/json', { lane: 'covers', method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(group.map((w) => ({ artist_name: w.artist, release_name: '', track_name: w.title }))) })) || [];
      for (const w of group) w.resolve(rows.find((r) => r.artist_name === w.artist && r.track_name === w.title)?.spotify_track_ids?.find((x) => /^[A-Za-z0-9]{22}$/.test(x)) || null);
    } catch (error) { for (const w of group) w.reject(error); }
  }
  const firstId = async (pairs) => (await Promise.all(pairs.map(([artist, title]) => spotifyId(artist, title)))).find(Boolean);
  /**
   * The same song under the names other databases use. A listening history names only the first artist, while a song with guests is filed
   * under all of them. Only the same title, in the same version, by the same artist counts.
   */
  const alsoFiledAs = (artist, title) => cached('filed-as', artist + '\n' + title, async () => {
    const { base, versions } = splitTitle(title), short = versions.length ? base : base.split(' - ')[0];
    const rows = (await json(LABS + 'recording-search/json?' + new URLSearchParams({ query: short + ' ' + artist }), { lane: 'names' })) || [];
    const titles = new Set([songKey(artist, title), versions.length ? '' : songKey(artist, short)]), me = artistKey(artist);
    return rows.map((r) => ({ title: r.recording_name, artist: r.artist_credit_name, release: r.release_mbid || null })).filter(named)
      .filter((r) => titles.has(songKey(artist, r.title)) && [r.artist, ...credits(r.artist)].some((name) => artistKey(name) === me)).slice(0, 8);
  });
  const spotifyUri = (artist, title) => cached('spotify-song', artist + '\n' + title, async () => {
    const guests = guestsIn(title);
    let id = await firstId([[artist, title], ...(guests.length ? [[[artist, ...guests].join(', '), title]] : [])]);
    if (!id) {
      const names = (await alsoFiledAs(artist, title)).flatMap((r) => {
        const all = credits(r.artist), others = all.filter((name) => artistKey(name) !== artistKey(artist)), titles = [title, r.title];
        // Many titles on Spotify name the guests themselves.
        if (others.length) for (const and of [' & ', ' and ']) titles.push(`${r.title} (feat. ${[others.slice(0, -1).join(', '), others.at(-1)].filter(Boolean).join(and)})`);
        return [r.artist, all.join(', ')].flatMap((who) => titles.map((name) => who + '\n' + name));
      });
      id = await firstId([...new Set(names)].slice(0, TOGETHER).map((n) => n.split('\n')));
    }
    return id ? 'spotify:track:' + id : null;
  });

  /** The cover on a song's public Spotify card. Spotify's pictures are kept in memory only, never on disk. */
  function spotifyCover(uri) {
    if (!images.has(uri)) {
      const answer = (async () => {
        const card = await json('https://open.spotify.com/oembed?' + new URLSearchParams({ url: 'https://open.spotify.com/track/' + uri.split(':')[2] }));
        if (!SPOTIFY_IMAGES.test(card?.thumbnail_url || '')) return null;
        const response = await polite(card.thumbnail_url, { redirect: 'error' });
        if (!response.ok || !/^image\/(jpeg|png)/.test(response.headers.get('Content-Type') || '')) throw new Error('No image');
        return readBytes(response, 2_000_000);
      })();
      images.set(uri, answer);
      answer.catch(() => images.delete(uri));
      if (images.size > IN_MEMORY) images.delete(images.keys().next().value);
    }
    return images.get(uri);
  }

  const plain = (value) => value.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  return {
    /** Songs by name, from all music. What was typed is never written to disk. */
    search: begin(async (query) => {
      const wanted = new Set(plain(query)), rows = (await json(LABS + 'recording-search/json?' + new URLSearchParams({ query }))) || [];
      // Covers and medleys carry extra words, so the plainest answer goes first.
      const extra = (t) => plain(t.title + ' ' + t.artist).filter((w) => !wanted.has(w)).length;
      return rows.map((r) => ({ title: r.recording_name, artist: r.artist_credit_name, album: r.release_name || undefined })).filter(named).sort((a, b) => extra(a) - extra(b));
    }),
    /** One list per source, best first. `reached` is false when no source could be contacted at all. */
    similar: begin(async (artist, title) => {
      const results = await Promise.allSettled([listenBrainz(artist, title), lastfm(artist, title)]);
      return { reached: results.some((r) => r.status === 'fulfilled'), lists: results.filter((r) => r.status === 'fulfilled' && r.value?.length).map((r) => r.value) };
    }),
    /** Broad genres for an artist, using one of their songs to be sure which artist is meant. */
    genres: begin((artist, title) => cached('genres', artist, async () => {
      const id = await identify(artist, title);
      if (!id?.artist) return null;
      const [row] = (await json(LISTENS + 'metadata/artist/?' + new URLSearchParams({ artist_mbids: id.artist, inc: 'tag' }))) || [];
      const tags = (row?.tag?.artist || []).filter((t) => t.genre_mbid && t.count > 0).sort((a, b) => b.count - a.count).slice(0, 4).map((t) => t.tag);
      return tags.length ? tags : null;
    })),
    spotifyUri: begin(spotifyUri),
    /** A cover as bytes, or null. Spotify's is quick and nearly always there. */
    artwork: begin(async (artist, title, uri) => {
      const known = isTrackUri(uri) ? uri : await spotifyUri(artist, title);
      return known ? spotifyCover(known) : null;
    }),
    /** The same from the free archive, which has fewer and can take many seconds. Asked separately, so it holds nothing up. */
    archiveArtwork: begin(async (artist, title) => {
      const release = [(await identify(artist, title))?.release, ...(await alsoFiledAs(artist, title)).map((r) => r.release)].find((id) => MBID.test(id || ''));
      if (!release) return null;
      const target = file('covers', release, '.jpg');
      try { return await fs.readFile(target); } catch { /* not cached yet */ }
      const found = await cached('cover-status', release, async () => {
        const response = await polite('https://coverartarchive.org/release/' + release + '/front-250');
        if (response.status === 404) return null;
        if (!response.ok || !/^image\/(jpeg|png)/.test(response.headers.get('Content-Type') || '')) throw new Error('No image');
        const bytes = await readBytes(response, 2_000_000).catch(() => null);
        if (!bytes) return null;
        await fs.mkdir(path.dirname(target), { recursive: true });
        await fs.writeFile(target, bytes);
        return true;
      });
      return found ? fs.readFile(target).catch(() => null) : null;
    }),
    /** Give up everything queued or under way, for when lookups are turned off. */
    stop() { stop(); },
    async clearCache() { await Promise.allSettled(stop()); images.clear(); await fs.rm(cacheDir, { recursive: true, force: true }); },
  };
}
