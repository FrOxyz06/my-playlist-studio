import crypto from 'node:crypto';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSources } from './sources.js';
import { agreedTo } from './sources/consent.js';
import { MBID, stillLate, within } from './sources/net.js';
import { checkKey, fileKeys } from './lastfm.js';

export const HOST = '127.0.0.1', PORT = 8791, ORIGIN = `http://${HOST}:${PORT}`;
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.png': 'image/png' };
const security = (connect) => ({
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Content-Security-Policy': `default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; worker-src 'self'; connect-src 'self'${connect}; img-src 'self' data: https://i.scdn.co https://profile-images.scdn.co; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; require-trusted-types-for 'script'; trusted-types studio`,
});
const same = (a, b) => { const [x, y] = [a, b].map((v) => crypto.createHash('sha256').update(String(v ?? '')).digest()); return crypto.timingSafeEqual(x, y); };

const PICTURE_PATIENCE = 4000; // pictures are asked for a few at a time, so a slow service must not keep the next ones waiting
const RETRY_PATIENCE = 600; // give ongoing work longer on subsequent polls
const COVER_PATIENCE = 250; // the page asks again soon, so a cover that takes longer may not hold a place others could use
/** Three transparent points in a row, a shape no cover has. They tell the page that a cover is still under way: an <img> cannot see a status. */
const NOT_YET = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAMAAAABCAYAAAAb4BS0AAAAC0lEQVR4nGNgQAIAAA0AATBGj/4AAAAASUVORK5CYII=', 'base64');
/** The answer in time, or an error, so it is asked for again later and never taken for "there is none". */
async function soon(task, patience = PICTURE_PATIENCE) {
  const late = stillLate(), answer = await within(patience, task, late);
  if (answer === late) throw late;
  return answer;
}
async function readBody(req, limit) {
  let body = '';
  for await (const chunk of req) { body += chunk; if (body.length > limit) return null; }
  return body;
}
const isName = (v) => typeof v === 'string' && !!v.trim() && v.length <= 300;
/** Up to 50 songs as [artist, title], or null. */
function readSongs(body) {
  let songs;
  try { ({ songs } = JSON.parse(body)); } catch { return null; }
  return Array.isArray(songs) && songs.length <= 50 && songs.every((s) => Array.isArray(s) && s.length === 2 && s.every(isName)) ? songs : null;
}
/** Up to 50 artists with up to three songs each, or null when it is anything else. */
function readArtists(body) {
  let asked;
  try { asked = JSON.parse(body); } catch { return null; }
  const { artists, deep } = asked || {};
  if (!Array.isArray(artists) || !artists.length || artists.length > 50) return null;
  if (!artists.every((a) => isName(a?.name) && Array.isArray(a.songs) && a.songs.length && a.songs.length <= 3 && a.songs.every(isName))) return null;
  return { artists: artists.map((a) => ({ name: a.name.trim(), songs: a.songs })), deep: deep === true };
}

/** Only files that exist under these folders at startup can be served. Request paths never reach the disk. */
function publicFiles() {
  const files = new Map([['/', path.join(root, 'src/ui/index.html')]]);
  for (const folder of ['src/core', 'src/ui', 'assets'])
    for (const entry of fs.readdirSync(path.join(root, folder), { recursive: true, withFileTypes: true }))
      if (entry.isFile() && TYPES[path.extname(entry.name)]) {
        const full = path.join(entry.parentPath, entry.name);
        files.set('/' + path.relative(root, full).split(path.sep).join('/'), full);
      }
  return files;
}

/**
 * `onCallback` and `secret` come from the desktop app: Spotify's return goes to its main process, and only its own
 * window can use /api. The browser version has neither, so its page talks to Spotify itself.
 */
export function createServer({ dataDir = path.join(root, '.data'), keys = fileKeys(path.join(dataDir, 'lastfm.local.json')), sources, secret = null, onCallback = null, fetch: request } = {}) {
  let allowed = false; // until the page says lookups are on
  let emptying = 0; // while saved lookups are deleted, nobody may ask for new ones
  const files = publicFiles(), SECURITY = security(onCallback ? '' : ' https://accounts.spotify.com https://api.spotify.com');
  sources ??= createSources({ cacheDir: path.join(dataDir, 'lookups'), loadLastfmKey: keys.read, fetch: request });

  return http.createServer(async (req, res) => {
    const send = (status, body = '', type = 'text/plain; charset=utf-8', cache = 'no-store') => { res.writeHead(status, { ...SECURITY, 'Content-Type': type, 'Cache-Control': cache }); res.end(body); };
    const reply = (status, value) => send(status, JSON.stringify(value), 'application/json');
    const late = () => reply(502, { error: 'The music service could not be reached.' });
    const notYet = () => send(503, NOT_YET, 'image/png');
    const picture = (bytes) => (bytes === NOT_YET ? notYet() : bytes === false ? late() : bytes ? send(200, bytes, bytes[0] === 0x89 ? 'image/png' : 'image/jpeg') : send(204));
    try {
      if (req.headers.host !== `${HOST}:${PORT}`) return send(403, `Open ${ORIGIN}`);
      const url = new URL(req.url, ORIGIN), route = url.pathname;
      // Spotify's redirect is the one request another site is allowed to cause.
      const site = req.headers['sec-fetch-site'];
      if (site && !['same-origin', 'none'].includes(site) && route !== '/callback' && route !== '/') return send(403, 'Not allowed');

      if (secret && route.startsWith('/api/') && !same(req.headers['x-studio-secret'], secret)) return send(403, 'Not allowed');

      if (route === '/api/lastfm') {
        if (req.method === 'GET') return reply(200, { configured: !!(await keys.read()) });
        if (req.headers.origin !== ORIGIN || req.headers['content-type'] !== 'application/json') return send(403, 'Not allowed');
        if (req.method === 'DELETE') { await keys.remove(); return reply(200, { configured: false }); }
        if (req.method !== 'POST') return send(405);
        const body = await readBody(req, 1024);
        if (body === null) return reply(413, { error: 'That is too long to be a key.' });
        try { fs.mkdirSync(dataDir, { recursive: true }); await keys.save(await checkKey(JSON.parse(body).key, request)); await sources.newKey?.(); return reply(200, { configured: true }); } catch (error) { return reply(400, { error: error instanceof SyntaxError ? 'Invalid request.' : error.message }); }
      }
      if (route === '/api/lookups' && ['DELETE', 'POST'].includes(req.method)) {
        if (req.headers.origin !== ORIGIN || req.headers['content-type'] !== 'application/json') return send(403, 'Not allowed');
        if (req.method === 'DELETE') { emptying++; try { await sources.clearCache(); } finally { emptying--; } }
        else { allowed = url.searchParams.get('on') === '1'; sources.agree(allowed && agreedTo(url.searchParams.get('terms'))); if (!allowed) sources.stop(); }
        return reply(200, {});
      }
      if (['/api/genres', '/api/prepare', '/api/ahead', '/api/areas'].includes(route)) {
        if (req.method !== 'POST') return send(405);
        if (req.headers.origin !== ORIGIN || req.headers['content-type'] !== 'application/json') return send(403, 'Not allowed');
        if (!allowed || emptying) return send(403, 'Lookups are off.');
        const body = await readBody(req, 200_000);
        if (!allowed || emptying) return send(403, 'Lookups are off.'); // they may have been turned off while the question arrived
        if (route === '/api/prepare') {
          const songs = readSongs(body);
          if (songs) sources.prepare(songs).catch(() => {});
          return send(songs ? 204 : 400);
        }
        if (route === '/api/areas') {
          const songs = readSongs(body);
          if (!songs) return reply(400, { error: 'Invalid songs.' });
          try { return reply(200, { areas: await sources.areas(songs) }); } catch { return reply(502, { error: 'The music service could not be reached.' }); }
        }
        const asked = readArtists(body);
        if (!asked) return reply(400, { error: 'Invalid artists.' });
        if (route === '/api/ahead') { sources.ahead(asked.artists).catch(() => {}); return send(204); }
        try { return reply(200, { answers: await sources.genres(asked.artists, { deep: asked.deep }) }); } catch { return reply(502, { error: 'The music service could not be reached.' }); }
      }
      if (req.method !== 'GET') return send(405);

      if (route.startsWith('/api/')) {
        if (!allowed || emptying) return send(403, 'Lookups are off.');
        if (route === '/api/search') {
          const query = url.searchParams.get('q')?.trim();
          if (!query || query.length > 150) return reply(400, { error: 'Invalid search.' });
          try { return reply(200, { songs: await sources.search(query, url.searchParams.get('what')) }); } catch { return reply(502, { error: 'The music service could not be reached.' }); }
        }
        const id = url.searchParams.get('id'), titles = url.searchParams.getAll('title').map((t) => t.trim());
        if (id !== null && !MBID.test(id)) return reply(400, { error: 'Invalid id.' });
        if (route === '/api/album-cover') return id ? picture(await soon(sources.albumCover(id), COVER_PATIENCE).catch((error) => (error.late ? NOT_YET : false))) : send(400);
        const artist = url.searchParams.get('artist')?.trim(), [title] = titles, from = url.searchParams.get('from');
        const byId = id && ['/api/artist', '/api/artist-photo', '/api/artist-image'].includes(route);
        if (!isName(artist) || titles.length > 3 || !titles.every(isName) || !(title || byId)) return reply(400, { error: 'Invalid song.' });
        try {
          if (route === '/api/similar') return reply(200, await sources.similar(artist, title));
          if (route === '/api/spotify-uri') return reply(200, { uri: await sources.spotifyUri(artist, title) });
          if (route === '/api/artwork') return picture(await soon(from === 'archive' ? sources.archiveArtwork(artist, title) : sources.artwork(artist, title, url.searchParams.get('uri'), url.searchParams.get('best') === '1'), from === 'archive' ? PICTURE_PATIENCE : url.searchParams.has('again') ? RETRY_PATIENCE : COVER_PATIENCE));
          if (route === '/api/artist') { const page = await sources.artistPage(artist, { titles, id }); return page ? reply(200, page) : send(204); }
          if (route === '/api/artist-photo') { const photo = await soon(sources.artistPhoto(artist, title, id || '')); return photo ? reply(200, photo) : send(204); }
          if (route === '/api/artist-image') return ['spotify', 'commons'].includes(from) ? picture(await soon(sources.artistImage(artist, title, from, id || ''))) : send(400);
        } catch (error) {
          if (route === '/api/artwork' && error.late) return notYet();
          return reply(502, { error: 'The music service could not be reached.' }); }
        return send(404);
      }
      if (route === '/callback') {
        if (!onCallback) return send(200, fs.readFileSync(files.get('/')), TYPES['.html']);
        if (!onCallback(url.search)) return send(400, 'Playlist Studio is not waiting for this sign-in. Start again from the app.');
        return send(200, '<!doctype html><meta charset="utf-8"><title>Playlist Studio</title><p>You are signed in. Return to Playlist Studio; you can close this tab.</p>', TYPES['.html']);
      }
      const file = files.get(route);
      return file ? send(200, await fs.promises.readFile(file), TYPES[path.extname(file)]) : send(404);
    } catch { if (!res.headersSent) send(500, 'Playlist Studio could not load this.'); else res.end(); }
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  createServer().on('error', (error) => {
    console.error(error.code === 'EADDRINUSE' ? `Port ${PORT} is in use. If Playlist Studio is already running, open ${ORIGIN}.` : 'Playlist Studio could not start.');
    process.exitCode = 1;
  }).listen(PORT, HOST, () => console.log(`Open ${ORIGIN} in your browser. Keep this window open.`));
}
