import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before } from 'node:test';
import { createSources } from '../server/sources.js';

/* Stand-ins for every outside service, and a folder for each test's cache. */

let dir, made = 0;
before(async () => { dir = await fs.mkdtemp(path.join(os.tmpdir(), 'studio-lookups-')); });
after(() => fs.rm(dir, { recursive: true, force: true }));
export const folder = (name = 'c') => path.join(dir, name + ++made);

const PACE = Object.fromEntries(['labs.api.listenbrainz.org', 'api.listenbrainz.org', 'musicbrainz.org', 'query.wikidata.org', 'commons.wikimedia.org',
  'upload.wikimedia.org', 'thumb.wikimedia.org', 'thumb.wikimedia.org', 'open.spotify.com', 'coverartarchive.org', 'image-cdn-ak.spotifycdn.com'].map((host) => [host, 0]));
export const mbid = (n) => String(n).padStart(8, '0') + '-0000-0000-0000-000000000000', spotifyId = (text) => text.replace(/[^A-Za-z0-9]/g, '').padEnd(22, 'x').slice(0, 22);
export const picture = (text) => new Response(text, { headers: { 'Content-Type': 'image/jpeg' } });
export const rows = (list) => Response.json({ results: { bindings: list.map((row) => Object.fromEntries(Object.entries(row).map(([k, value]) => [k, { value: String(value) }]))) } });
/** `answer` gets { host, path, query, body, url } and returns a Response, plain JSON, or throws. */
export function sources(answer, options = {}) {
  const calls = [], cacheDir = options.cacheDir || folder();
  const s = createSources({ cacheDir, pace: options.pace || PACE, keepAfter: options.keepAfter, tidy: options.tidy, calm: options.calm, fetch: async (url, init) => {
    const u = new URL(url), call = { url, host: u.hostname, path: u.pathname, query: init.body instanceof URLSearchParams ? init.body : u.searchParams,
      body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined, signal: init.signal, redirect: init.redirect };
    calls.push(call);
    const value = await answer(call);
    return value instanceof Response ? value : Response.json(value ?? []);
  } });
  if (options.agreed !== false) s.agree?.(true); // most tests are about people who said yes to everything
  return { s, calls, cacheDir, count: (part) => calls.filter((c) => c.url.includes(part)).length };
}
/** Songs as the database files them: "credit|title" → { artist, release }. */
export const lookup = (body, filed) => body.flatMap((q, index) => {
  const song = filed[q.artist_credit_name + '|' + q.recording_name];
  return song ? [{ index, recording_mbid: song.recording || mbid(900 + index), artist_mbids: [song.artist], release_mbid: mbid(1), release_name: song.release, artist_credit_name: song.credit || q.artist_credit_name }] : [];
});
