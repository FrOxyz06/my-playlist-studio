import crypto from 'node:crypto';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSources } from './sources.js';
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
  const files = publicFiles(), SECURITY = security(onCallback ? '' : ' https://accounts.spotify.com https://api.spotify.com');
  sources ??= createSources({ cacheDir: path.join(dataDir, 'lookups'), loadLastfmKey: keys.read, fetch: request });

  return http.createServer(async (req, res) => {
    const send = (status, body = '', type = 'text/plain; charset=utf-8', cache = 'no-store') => { res.writeHead(status, { ...SECURITY, 'Content-Type': type, 'Cache-Control': cache }); res.end(body); };
    const reply = (status, value) => send(status, JSON.stringify(value), 'application/json');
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
        let body = '';
        for await (const chunk of req) { body += chunk; if (body.length > 1024) return reply(413, { error: 'That is too long to be a key.' }); }
        try { fs.mkdirSync(dataDir, { recursive: true }); await keys.save(await checkKey(JSON.parse(body).key, request)); return reply(200, { configured: true }); } catch (error) { return reply(400, { error: error instanceof SyntaxError ? 'Invalid request.' : error.message }); }
      }
      if (route === '/api/lookups' && ['DELETE', 'POST'].includes(req.method)) {
        if (req.headers.origin !== ORIGIN || req.headers['content-type'] !== 'application/json') return send(403, 'Not allowed');
        if (req.method === 'DELETE') await sources.clearCache();
        else { allowed = url.searchParams.get('on') === '1'; if (!allowed) sources.stop(); }
        return reply(200, {});
      }
      if (req.method !== 'GET') return send(405);

      if (route.startsWith('/api/')) {
        if (!allowed) return send(403, 'Lookups are off.');
        if (route === '/api/search') {
          const query = url.searchParams.get('q')?.trim();
          if (!query || query.length > 150) return reply(400, { error: 'Invalid search.' });
          try { return reply(200, { songs: await sources.search(query) }); } catch { return reply(502, { error: 'The music service could not be reached.' }); }
        }
        const artist = url.searchParams.get('artist')?.trim(), title = url.searchParams.get('title')?.trim();
        if (!artist || !title || artist.length > 300 || title.length > 300) return reply(400, { error: 'Invalid song.' });
        try {
          if (route === '/api/similar') return reply(200, await sources.similar(artist, title));
          if (route === '/api/genres') return reply(200, { genres: await sources.genres(artist, title) });
          if (route === '/api/spotify-uri') return reply(200, { uri: await sources.spotifyUri(artist, title) });
          if (route === '/api/artwork') { const image = await (url.searchParams.get('from') === 'archive' ? sources.archiveArtwork(artist, title) : sources.artwork(artist, title, url.searchParams.get('uri'))); return image ? send(200, image, 'image/jpeg') : send(404); }
        } catch { return reply(502, { error: 'The music service could not be reached.' }); }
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
