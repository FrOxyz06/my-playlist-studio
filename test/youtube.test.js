import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { test } from 'node:test';
const { createYouTube, parseConfig } = createRequire(import.meta.url)('../desktop/youtube.cjs');

const CONFIG = { installed: { client_id: '123-example.apps.googleusercontent.com', client_secret: 'test-only' } }, A = 'abcdefghijk', B = 'zyxwvutsrqp', C = 'aaaaabbbbbb';
const ok = (data) => ({ ok: true, status: 200, json: async () => data }), no = (status, reason) => ({ ok: false, status, json: async () => ({ error: { errors: [{ reason }] } }) });

/** A tiny YouTube. `insert`, `read` and `create` may return a failure for the nth call, before or after storing. */
function harness({ channel = () => 'channel', respond, insert, read, create, search, token, store } = {}) {
  const h = { stored: [], calls: [], waits: [], creates: 0, inserts: 0, reads: 0, saved: null }; let handler, open = true;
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
      if (what === 'channels') return ok({ items: [{ id: channel(), snippet: { title: 'My channel' } }] });
      if (what === 'search') return search?.() || ok({ items: [{ id: { videoId: A } }] });
      if (what === 'videos') return ok({ items: u.searchParams.get('id').split(',').map((id) => ({ id, snippet: { title: 'T', channelTitle: 'C' }, contentDetails: { duration: 'PT3M' }, status: { privacyStatus: id === B ? 'private' : 'public', uploadStatus: 'processed' } })) });
      if (what === 'playlists') { h.creates++; h.created = body; return create?.() || ok({ id: 'PL' + h.creates }); }
      if (options.method === 'GET') { h.reads++; return read?.(h.reads) || ok({ items: h.stored.map((id) => ({ contentDetails: { videoId: id } })) }); }
      const id = body.snippet.resourceId.videoId, bad = insert?.((h.inserts += 1), id);
      if (bad?.after) { h.stored.push(id); throw new Error('lost'); }
      if (bad) return bad;
      h.stored.push(id); return ok({ id: 'item' });
    },
  }));
  h.start();
  h.connect = async () => { await h.service.configure(CONFIG); await h.service.connect(); return h.service; };
  return h;
}
const plan = { name: 'For a friend', privacy: 'unlisted', ids: [A, B, C] };

test('only a Desktop client file is accepted and its extra fields are dropped', () => {
  assert.throws(() => parseConfig({ web: CONFIG.installed })); assert.throws(() => parseConfig({ installed: { client_id: 'bad', client_secret: 'x' } })); assert.throws(() => parseConfig(null));
  assert.deepEqual(parseConfig({ installed: { ...CONFIG.installed, token_uri: 'https://evil.example' } }), CONFIG.installed);
});
test('sign-in checks state, uses PKCE on loopback, and never shows tokens to the page', async () => {
  const h = harness({ respond: (x, state) => { assert.equal(x.hit('wrong').status, 400); x.hit(state); } }), s = await h.connect(), status = await s.status();
  assert.equal(status.channel, 'My channel'); assert.ok(!/secret/.test(JSON.stringify(status)));
  assert.equal(crypto.createHash('sha256').update(h.tokenBody.get('code_verifier')).digest('base64url'), h.auth.searchParams.get('code_challenge'));
  assert.equal(h.tokenBody.get('redirect_uri'), 'http://127.0.0.1:41234/callback');
  assert.ok(h.calls.every((c) => !/secret/.test(c.url)));
  await s.disconnect(); assert.equal((await s.status()).connected, false); assert.ok(!/secret-refresh/.test(h.saved));
});
test('late or repeated browser requests after sign-in do not crash or reuse the code', async () => {
  const h = harness({ respond: (x, state) => { x.hit(state); assert.equal(x.hit(state).status, 410); assert.equal(x.hit('').status, 410); } });
  await h.connect(); assert.equal(h.calls.filter((c) => c.url.startsWith('https://oauth2')).length, 1);
  const denied = harness({ respond: (x, state) => { x.hit(state, { error: 'access_denied' }); x.hit(state); } });
  await assert.rejects(denied.connect(), /cancelled or denied/); assert.equal(denied.calls.length, 0); assert.equal((await denied.service.status()).connected, false);
});
test('missing permission, cancelling and a missing channel leave no half-made sign-in', async () => {
  const h = harness({ token: () => ok({ access_token: 'x', expires_in: 1, scope: 'profile' }) }); await assert.rejects(h.connect(), /did not grant/); assert.equal((await h.service.status()).connected, false);
  const c = harness({ respond: (x) => x.service.cancel() }); await assert.rejects(c.connect(), /cancelled/);
});
test('a restart keeps the sign-in; an ended sign-in is explained and matches are kept', async () => {
  let dead = false; const h = harness({ token: (body) => (dead && body.get('grant_type') === 'refresh_token' ? { ok: false, status: 400, json: async () => ({ error: 'invalid_grant' }) } : null) });
  await h.connect(); h.start(); assert.equal((await h.service.status()).connected, true); await h.service.search({ title: 'S', artist: 'A' });
  dead = true; h.start(); await assert.rejects(h.service.search({ title: 'S', artist: 'A' }), /has expired/); assert.equal((await h.service.status()).connected, false);
});
test('searches are counted against the daily 100 and stop before YouTube refuses', async () => {
  const h = harness(), s = await h.connect(); await s.search({ title: 'S', artist: 'A' }); assert.equal((await s.status()).searchesLeft, 99);
  const state = JSON.parse(h.saved); state.usage.searches = 100; h.saved = JSON.stringify(state); h.start(); const before = h.calls.length;
  await assert.rejects(h.service.search({ title: 'S', artist: 'A' }), (e) => e.quota && /100 YouTube searches/.test(e.message)); assert.equal(h.calls.length, before);
  const q = harness({ search: () => no(403, 'quotaExceeded') }); await assert.rejects((await q.connect()).search({ title: 'S', artist: 'A' }), (e) => e.quota && /saved/.test(e.message)); assert.equal((await q.service.status()).searchesLeft, 0, 'YouTube knows better than the count kept here');
});
test('a pasted link is checked, and unavailable videos are refused', async () => {
  const s = await harness().connect();
  for (const l of ['https://www.youtube.com/watch?v=' + A + '&t=3', 'https://youtu.be/' + A + '?si=x', 'https://www.youtube.com/shorts/' + A, A]) assert.equal((await s.lookup(l)).id, A);
  await assert.rejects(s.lookup('https://youtu.be/' + B), /private or unavailable/); await assert.rejects(s.lookup('https://example.com'), /Paste a YouTube/);
});
test('a fresh playlist is filled in order without listing its contents first', async () => {
  const h = harness(), result = await (await h.connect()).save(plan); assert.deepEqual(h.stored, plan.ids); assert.equal(h.reads, 0); assert.equal(h.created.status.privacyStatus, 'unlisted'); assert.equal(result.count, 3);
});
test('a lost reply mid-save resumes after a restart with no repeats and no second playlist', async () => {
  const h = harness({ insert: (n) => (n === 2 ? { after: true } : null) }), s = await h.connect();
  await assert.rejects(s.save(plan), /could not be reached/);
  await assert.rejects(s.save({ ...plan, name: 'Other' }), (e) => e.unfinished);
  h.start(); assert.deepEqual((await h.service.status()).unfinished, { name: plan.name, done: 1, total: 3, uncertain: false });
  await h.service.resume(); assert.deepEqual(h.stored, plan.ids); assert.equal(h.creates, 1); assert.equal((await h.service.status()).unfinished, null);
});
test('SERVICE_UNAVAILABLE is waited out, checking what arrived before sending again', async () => {
  const h = harness({ insert: (n) => (n === 2 || n === 3 ? no(409, 'SERVICE_UNAVAILABLE') : null) }); await (await h.connect()).save(plan);
  assert.deepEqual(h.stored, plan.ids); assert.equal(h.reads, 2); assert.equal(h.creates, 1);
  const down = harness({ insert: () => no(503, 'backendError') }), s = await down.connect();
  await assert.rejects(s.save(plan), /YouTube is having trouble \(error 503\)\. Wait a minute, then try again/); assert.equal(down.inserts, 4, 'retries are bounded'); assert.equal((await s.status()).unfinished.done, 0);
});
test('a new playlist YouTube cannot see yet is retried, never replaced', async () => {
  const h = harness({ insert: (n) => (n <= 2 ? no(404, 'playlistNotFound') : null) }); await (await h.connect()).save(plan); assert.deepEqual(h.stored, plan.ids); assert.equal(h.creates, 1);
  const gone = harness({ insert: () => no(404, 'playlistNotFound') }), s = await gone.connect(); await assert.rejects(s.save(plan), /No second playlist/); await assert.rejects(s.resume(), /No second playlist/); assert.equal(gone.creates, 1);
});
test('a playlist missing during a check is never treated as empty', async () => {
  const h = harness({ insert: (n) => (n === 1 ? { after: true } : null), read: () => no(404, 'playlistNotFound') }), s = await h.connect(); await assert.rejects(s.save(plan)); await assert.rejects(s.resume(), /cannot find/); assert.deepEqual(h.stored, [A]);
});
test('unconfirmed creation blocks a second playlist until it is set aside', async () => {
  const h = harness({ create: () => { throw new Error('network'); } }), s = await h.connect();
  await assert.rejects(s.save(plan), /did not confirm/); await assert.rejects(s.resume(), /did not confirm/); assert.equal(h.creates, 1); assert.equal((await s.status()).unfinished.uncertain, true);
  await s.abandon(); assert.equal((await s.status()).unfinished, null);
});
test('videos that vanished are skipped and counted; a changed playlist is left alone', async () => {
  const h = harness({ insert: (_n, id) => (id === B ? no(404, 'videoNotFound') : null) }), r = await (await h.connect()).save(plan); assert.deepEqual(h.stored, [A, C]); assert.deepEqual([r.count, r.unavailable], [2, 1]);
  const x = harness({ insert: (n) => (n === 2 ? { after: true } : null) }), s = await x.connect(); await assert.rejects(s.save(plan)); x.stored.reverse(); await assert.rejects(s.resume(), /was changed/); assert.equal(x.stored.length, 2);
});
test('quota on insert stops at once and keeps progress; bad input never reaches YouTube', async () => {
  const h = harness({ insert: (n) => (n === 2 ? no(403, 'quotaExceeded') : null) }), s = await h.connect(); await assert.rejects(s.save(plan), (e) => e.quota); assert.equal(h.inserts, 2); assert.equal((await s.status()).unfinished.done, 1);
  const i = harness(), t = await i.connect(); for (const bad of [{ ids: ['javascript:x'] }, { privacy: 'odd' }, { name: ' ' }, { ids: [] }]) await assert.rejects(t.save({ ...plan, ...bad })); assert.equal(i.creates, 0);
});
test('a first song whose reply was lost is not added twice', async () => {
  const h = harness({ insert: (n) => (n === 1 ? { after: true } : null) }), s = await h.connect(); await assert.rejects(s.save(plan)); assert.deepEqual(h.stored, [A]);
  const saved = JSON.parse(h.saved); saved.job.check = false; h.saved = JSON.stringify(saved); h.start(); // as if the app was closed before it could note the doubt
  await h.service.resume(); assert.deepEqual(h.stored, plan.ids);
});
test('an unfinished save waits while another channel is connected', async () => {
  let id = 'mine'; const h = harness({ channel: () => id, insert: (n) => (n === 2 ? no(403, 'quotaExceeded') : null) }), s = await h.connect(); await assert.rejects(s.save(plan));
  id = 'other'; await s.connect(); assert.equal((await s.status()).unfinished, null); await assert.rejects(s.resume(), /no unfinished/);
  id = 'mine'; await s.connect(); assert.equal((await s.status()).unfinished.done, 1); await s.resume(); assert.deepEqual(h.stored, plan.ids); assert.equal(h.creates, 1);
});
test('a missing video is told apart from being offline', async () => {
  const s = await harness().connect(); await assert.rejects(s.lookup('https://youtu.be/' + B), (e) => e.gone === true);
});
