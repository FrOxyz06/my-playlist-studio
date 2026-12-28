import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { createSpotify } from '../src/ui/spotify.js';

const storage = () => { const data = new Map(); return { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, String(v)), removeItem: (k) => data.delete(k), dump: () => JSON.stringify([...data]) }; };
const DAY = 86400000, uri = (n) => 'spotify:track:' + String(n).padStart(22, '0'), ok = (data, status = 200) => ({ ok: status < 400, status, headers: new Headers(), json: async () => data });
let requests, route, waits;
beforeEach(() => {
  requests = []; waits = [];
  route = () => ok({});
  const set = (name, value) => Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  set('localStorage', storage()); set('sessionStorage', storage()); set('location', { search: '', assign(url) { this.assigned = url; } }); set('history', { replaceState() {} });
  set('fetch', async (url, options = {}) => { requests.push({ url: String(url), method: options.method || 'GET', body: options.body, headers: options.headers }); return route(String(url), options); });
});
const token = (more) => ok({ access_token: 'access', refresh_token: 'refresh', expires_in: 3600, scope: 'playlist-modify-private playlist-modify-public', ...more });
const session = (more) => ({ access_token: 'access', refresh_token: 'refresh', expires: Date.now() + 3600000, scope: 'playlist-modify-private', authorizedAt: Date.now(), ...more });
function desk(saved = null, accounts = []) { return { saved, accounts, loadSession: async function () { return this.saved; }, saveSession: async function (v) { this.saved = structuredClone(v); }, clearSession: async function () { this.saved = null; }, loadAccounts: async function () { return structuredClone(this.accounts); }, saveAccounts: async function (v) { this.accounts = structuredClone(v); } }; }
const make = async (desktop) => { const s = createSpotify({ desktop, wait: async (ms) => waits.push(ms) }); await s.start(); return s; };

test('sign-in uses PKCE, asks only for playlist access, and checks the returned state', async () => {
  const s = await make(); await s.connect({});
  const auth = new URL(location.assigned), pending = JSON.parse(sessionStorage.getItem('playlist-studio-spotify-pending'));
  assert.equal(auth.origin, 'https://accounts.spotify.com');
  assert.equal(auth.searchParams.get('scope'), 'playlist-modify-private playlist-modify-public');
  assert.equal(auth.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(auth.searchParams.get('redirect_uri'), 'http://127.0.0.1:8791/callback');
  assert.ok(!location.assigned.includes(pending.verifier));
  route = () => token(); location.search = '?code=C&state=' + pending.state;
  const back = createSpotify(); assert.equal(await back.start(), true);
  assert.equal(requests[0].body.get('code_verifier'), pending.verifier); assert.equal(requests[0].body.has('client_secret'), false);
  assert.equal(back.canSave(), true);
});
test('a forged, stale or cancelled return never exchanges a code', async () => {
  for (const change of [(p) => ({ ...p, state: 'other' }), (p) => ({ ...p, time: Date.now() - 700000 }), (p) => ({ ...p, time: Date.now() + 60000 }), (p) => ({ ...p, time: 'x' })]) {
    const s = createSpotify(); await s.connect({}); const pending = JSON.parse(sessionStorage.getItem('playlist-studio-spotify-pending'));
    sessionStorage.setItem('playlist-studio-spotify-pending', JSON.stringify(change(pending))); location.search = '?code=C&state=' + pending.state;
    await assert.rejects(createSpotify().start(), /could not be verified/); location.search = '';
  }
  const s = createSpotify(); await s.connect({}); location.search = '?error=access_denied&state=' + JSON.parse(sessionStorage.getItem('playlist-studio-spotify-pending')).state;
  await assert.rejects(createSpotify().start(), /cancelled/);
  assert.equal(requests.length, 0);
  await assert.rejects(s.connect({ clientId: 'not an id' }), /32 letters/);
});
test('desktop keeps tokens out of browser storage and ends sign-ins after thirty days', async () => {
  const d = desk(session()), s = await make(d);
  assert.equal(s.connected(), true); assert.ok(!(localStorage.dump() + sessionStorage.dump()).includes('access'));
  const old = desk(session({ authorizedAt: Date.now() - 31 * DAY })); assert.equal((await make(old)).connected(), false); assert.equal(old.saved, null);
});
test('expired tokens refresh once, keep the original sign-in date, and stay out of URLs', async () => {
  const authorizedAt = Date.now() - 5 * DAY, d = desk(session({ expires: Date.now() - 1, authorizedAt })), s = await make(d);
  route = (url) => (url.includes('/api/token') ? token({ access_token: 'new' }) : ok({ id: 'me' }));
  await Promise.all([s.api('/me'), s.api('/me'), s.api('/me')]);
  assert.equal(requests.filter((r) => r.url.includes('/api/token')).length, 1);
  assert.equal(d.saved.authorizedAt, authorizedAt); assert.ok(requests.every((r) => !/access|new/.test(r.url)));
});
test('server trouble does not sign anyone out; a revoked sign-in does', async () => {
  const d = desk(session({ expires: 0 })), s = await make(d);
  route = () => ok({}, 503); await assert.rejects(s.api('/me'), /moment/); assert.equal(s.connected(), true);
  route = () => ok({ error: 'invalid_grant' }, 400); await assert.rejects(s.api('/me'), /expired/); assert.equal(s.connected(), false); assert.equal(d.saved, null);
});
test('short rate limits are waited out; quota limits are not hammered', async () => {
  const s = await make(desk(session())); let n = 0;
  route = () => (n++ ? ok({ id: 'me' }) : { ...ok({}, 429), headers: new Headers({ 'Retry-After': '3' }) });
  assert.equal((await s.api('/me')).id, 'me'); assert.deepEqual(waits, [3000]);
  requests = []; route = () => ok({ error: { reason: 'QUOTA_EXCEEDED' } }, 429); await assert.rejects(s.api('/me'), /limiting/); assert.equal(requests.length, 1);
  route = () => ok({}, 403); await assert.rejects(s.api('/me'), /added to this Spotify app/);
  await assert.rejects(s.api('//evil.example'), /Invalid/);
});
test('accounts list without tokens, verify identity on switching, and never activate the wrong one', async () => {
  const entry = (id, more) => ({ profile: { id, display_name: id, images: [{ url: 'https://evil.example/x.png' }] }, clientId: 'b'.repeat(32), session: session({ access_token: 'token-' + id, ...more }) });
  const d = desk(session({ accountId: 'one' }), [entry('one'), entry('two'), entry('old', { authorizedAt: Date.now() - 40 * DAY })]), s = await make(d);
  const list = await s.accounts(); assert.ok(!/token|refresh/.test(JSON.stringify(list))); assert.equal(list[2].expired, true);
  await assert.rejects(s.switchTo('old'), /expired/);
  route = () => ok({ id: 'impostor' }); await assert.rejects(s.switchTo('two'), /different account/); assert.equal(d.saved.accountId, 'one');
  route = () => ok({ id: 'two', images: [{ url: 'https://evil.example/x.png' }, { url: 'https://i.scdn.co/image/a' }] });
  const p = await s.switchTo('two'); assert.equal(p.images.length, 1); assert.equal(d.saved.access_token, 'token-two');
  assert.equal(requests.at(-1).headers.Authorization, 'Bearer token-two');
});
test('signing in again replaces a saved account instead of duplicating it', async () => {
  const d = desk(session()), s = await make(d); route = () => ok({ id: 'one', display_name: 'One' });
  await s.loadProfile(); await s.loadProfile(); assert.equal(d.accounts.length, 1);
});

const spotify = (state) => (url, options) => {
  const body = options.body && JSON.parse(options.body);
  if (url.endsWith('/me')) return ok({ id: 'me' });
  if (url.endsWith('/me/playlists')) { state.created++; return ok({ id: 'P' + state.created }, 201); }
  if (state.fail?.()) return ok({}, 500);
  if (options.method === 'PUT') state.items = [...body.uris]; else state.items.push(...body.uris);
  return ok({}, 201);
};
test('an interrupted save continues the same playlist with no repeats', async () => {
  const s = await make(desk(session())), uris = Array.from({ length: 250 }, (_, i) => uri(i)), state = { created: 0, items: [] }; let job = null, n = 0;
  route = spotify(state); state.fail = () => ++n === 2;
  const plan = { name: 'Mix', uris, onJob: (j) => { job = j; } };
  await assert.rejects(s.save(plan)); assert.equal(state.created, 1);
  state.fail = null; const result = await s.save({ ...plan, job });
  assert.equal(state.created, 1); assert.deepEqual(state.items, uris); assert.match(result.url, /playlist\/P1$/);
  assert.equal((await s.save({ ...plan, job })).already, true, 'saving again says so'); assert.deepEqual(state.items, uris, 'and changes nothing');
  await s.save({ ...plan, job, name: 'Another' }); assert.equal(state.created, 2);
  await assert.rejects(s.save({ ...plan, uris: [] }), /None of these/);
});
test('songs are found by link, then free lookup, then careful search; misses are listed', async () => {
  const s = await make(desk(session())), tracks = [{ title: 'Has', artist: 'A', uri: uri(1) }, { title: 'Found', artist: 'A' }, { title: 'Gone', artist: 'A' }, { title: 'Free', artist: 'A' }];
  route = (url) => ok({ tracks: { items: decodeURIComponent(url).includes('Found') ? [{ uri: uri(2), name: 'Found', artists: [{ name: 'A' }] }] : [{ uri: uri(9), name: 'Wrong', artists: [{ name: 'B' }] }] } });
  const { uris, missing } = await s.match(tracks, { lookup: async (t) => (t.title === 'Free' ? uri(3) : null) });
  assert.deepEqual(uris, [uri(1), uri(2), uri(3)]); assert.deepEqual(missing.map((t) => t.title), ['Gone']);
  assert.ok(requests.every((r) => /limit=10/.test(r.url)));
});

test('giving up on another client leaves the current connection and its client alone', async () => {
  const other = 'a'.repeat(32), d = desk(session({ expires: 0 })), s = await make(d);
  await s.connect({ clientId: other, target: 'p1' });
  assert.equal(s.client(), s.defaultClient);
  route = (url) => (url.includes('/api/token') ? token() : ok({ id: 'me' })); await s.api('/me');
  assert.equal(requests[0].body.get('client_id'), s.defaultClient);
  // Finishing it does switch, and remembers which playlist was being sent.
  location.search = '?code=C&state=' + JSON.parse(sessionStorage.getItem('playlist-studio-spotify-pending')).state;
  const back = createSpotify({ desktop: d }); await back.start(); location.search = '';
  assert.equal(requests.at(-1).body.get('client_id'), other); assert.equal(back.client(), other); assert.equal(back.returnTo(), 'p1');
});
test('a stray return does not cancel the sign-in under way', async () => {
  const s = createSpotify(); await s.connect({}); location.search = '?code=C&state=stranger';
  await assert.rejects(createSpotify().start(), /could not be verified/); location.search = '';
  assert.ok(sessionStorage.getItem('playlist-studio-spotify-pending'));
});
