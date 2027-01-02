import { createRequire } from 'node:module';

export const { createYouTube, parseConfig } = createRequire(import.meta.url)('../desktop/youtube.cjs');

export const CONFIG = { installed: { client_id: '123-example.apps.googleusercontent.com', client_secret: 'test-only' } }, A = 'abcdefghijk', B = 'zyxwvutsrqp', C = 'aaaaabbbbbb';
export const ok = (data) => ({ ok: true, status: 200, json: async () => data }), no = (status, reason) => ({ ok: false, status, json: async () => ({ error: { errors: [{ reason }] } }) });

/** A tiny YouTube. `insert`, `read`, `create` and `describe` may return a failure for the nth call, before or after storing. */
export function harness({ channel = () => 'channel', respond, insert, read, create, search, token, store, lists = () => [], channels, describe } = {}) {
  let made = 0;
  // `stored` shows video ids; `items` is what YouTube really holds, so a test can add to it as a person would on the website.
  const h = { items: [], get stored() { return this.items.map((x) => x.video); }, put(video, at = h.items.length) { h.items.splice(at, 0, { id: 'item' + ++made, video }); }, edits: 0, details: { title: null, description: 'Mine now' }, calls: [], waits: [], creates: 0, inserts: 0, reads: 0, saved: null }; let handler, open = true;
  const server = { once() { return this; }, listen(_p, _h, cb) { open = true; cb(); return this; }, address: () => (open ? { port: 41234 } : null), close() { open = false; } };
  h.hit = (state, more = {}) => { const res = { setHeader() {}, writeHead(s) { this.status = s; }, end() {} }; handler({ method: 'GET', headers: { host: '127.0.0.1:41234' }, url: '/callback?' + new URLSearchParams({ state, code: 'the-code', ...more }) }, res); return res; };
  const memory = store || { load: async () => h.saved && JSON.parse(h.saved), save: async (v) => { h.saved = JSON.stringify(v); } };
  h.start = () => (h.service = createYouTube({
    store: memory, wait: async (ms) => h.waits.push(ms), makeServer: (fn) => { handler = fn; return server; },
    openExternal: async (url) => { h.auth = new URL(url); const state = h.auth.searchParams.get('state'); respond ? respond(h, state) : h.hit(state); },
    fetch: async (url, options) => {
      h.calls.push({ url, method: options.method, body: options.body, headers: options.headers });
      if (url.startsWith('https://oauth2')) { h.tokenBody = options.body; return token?.(options.body) || ok({ access_token: 'secret-access', refresh_token: 'secret-refresh', expires_in: 3600, scope: 'https://www.googleapis.com/auth/youtube' }); }
      const u = new URL(url), what = u.pathname.split('/').pop(), body = options.body && JSON.parse(options.body);
      if (h.offline) throw new Error('offline');
      if (what === 'channels') return channels?.() || ok({ items: [{ id: channel(), snippet: { title: 'My channel' } }] });
      if (what === 'search') return search?.() || ok({ items: [{ id: { videoId: A } }] });
      if (what === 'videos') return ok({ items: u.searchParams.get('id').split(',').map((id) => ({ id, snippet: { title: 'T', channelTitle: 'C' }, contentDetails: { duration: 'PT3M' }, status: { privacyStatus: id === B ? 'private' : 'public', uploadStatus: 'processed' } })) });
      if (what === 'playlists' && options.method === 'GET') return ok({ items: u.searchParams.has('mine') ? lists() : h.gone ? [] : [{ id: u.searchParams.get('id'), snippet: h.details, status: { privacyStatus: h.privacy } }] });
      if (what === 'playlists' && options.method === 'PUT') { const bad = describe?.(body); if (bad) return bad; h.details = body.snippet; h.privacy = body.status?.privacyStatus ?? h.privacy; return ok({ snippet: h.details, status: { privacyStatus: h.privacy } }); }
      if (what === 'playlists') { h.creates++; h.created = body; const bad = create?.(); if (bad) return bad; h.details = { ...h.details, title: body.snippet.title }; h.privacy = body.status.privacyStatus; return ok({ id: 'PL' + h.creates, snippet: body.snippet, status: body.status }); }
      if (options.method === 'GET') { h.reads++; return read?.(h.reads) || (h.gone ? no(404, 'playlistNotFound') : ok({ items: h.items.map((x) => ({ id: x.id, contentDetails: { videoId: x.video } })) })); }
      if (options.method === 'DELETE') { h.edits++; h.items = h.items.filter((x) => x.id !== u.searchParams.get('id')); return { ok: true, status: 204, json: async () => { throw new Error('empty'); } }; }
      if (options.method === 'PUT') { h.edits++; const [moved] = h.items.splice(h.items.findIndex((x) => x.id === body.id), 1); h.items.splice(body.snippet.position, 0, moved); return ok({}); }
      const id = body.snippet.resourceId.videoId, bad = insert?.((h.inserts += 1), id);
      if (bad && !bad.after) return bad;
      h.put(id, body.snippet.position); if (bad) throw new Error('lost');
      return ok({ id: h.items.find((x) => x.video === id).id });
    },
  }));
  h.start();
  h.connect = async () => { await h.service.configure(CONFIG); await h.service.connect(); return h.service; };
  return h;
}
export const plan = { name: 'For a friend', privacy: 'unlisted', ids: [A, B, C] };

