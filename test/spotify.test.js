import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { createSpotifySession, SPOTIFY_ACTIONS } from '../src/core/spotify.js';
import { createSpotify } from '../src/ui/spotify.js';

const DAY = 86400000, uri = (n) => 'spotify:track:' + String(n).padStart(22, '0'), ok = (data, status = 200, headers = {}) => new Response(status === 204 ? null : JSON.stringify(data), { status, headers });
let requests, route, waits, opened;
beforeEach(() => { requests = []; waits = []; opened = null; route = () => ok({}); });
const request = async (url, options = {}) => { requests.push({ url: String(url), method: options.method || 'GET', body: options.body, headers: options.headers }); return route(String(url), options); };
const token = (more) => ok({ access_token: 'access', refresh_token: 'refresh', expires_in: 3600, scope: 'playlist-modify-private playlist-modify-public', ...more });
const saved = (more) => ({ access_token: 'access', refresh_token: 'refresh', expires: Date.now() + 3600000, scope: 'playlist-modify-private', authorizedAt: Date.now(), ...more });
const makeStore = (session = null, accounts = []) => ({ session, accounts, pending: null, load: async function () { return this.session; }, save: async function (v) { this.session = structuredClone(v); }, clear: async function () { this.session = null; }, loadAccounts: async function () { return structuredClone(this.accounts); }, saveAccounts: async function (v) { this.accounts = structuredClone(v); }, loadPending() { return this.pending; }, savePending(v) { this.pending = v; } });
const make = async (store = makeStore()) => { const s = createSpotifySession({ store, open: (url) => { opened = url; }, fetch: request, wait: async (ms) => waits.push(ms) }); await s.resume(); return s; };

test('sign-in uses PKCE, asks only for playlist access, and checks the returned state', async () => {
  const store = makeStore(), s = await make(store); await s.begin();
  const auth = new URL(opened), { pending } = store;
  assert.equal(auth.origin, 'https://accounts.spotify.com');
  assert.equal(auth.searchParams.get('scope'), 'playlist-modify-private playlist-modify-public playlist-read-private');
  assert.equal(auth.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(auth.searchParams.get('redirect_uri'), 'http://127.0.0.1:8791/callback');
  assert.ok(!opened.includes(pending.verifier));
  route = () => token(); await s.finish('?code=C&state=' + pending.state);
  const sent = new URLSearchParams(requests[0].body);
  assert.equal(sent.get('code_verifier'), pending.verifier); assert.equal(sent.has('client_secret'), false);
  assert.equal(s.status().canSave, true); assert.equal(store.pending, null);
  await assert.rejects(s.finish('?code=C&state=' + pending.state), /could not be verified/, 'a return works once');
});
test('a forged, stale or cancelled return never exchanges a code', async () => {
  for (const change of [(p) => ({ ...p, state: 'other' }), (p) => ({ ...p, time: Date.now() - 700000 }), (p) => ({ ...p, time: Date.now() + 60000 }), (p) => ({ ...p, time: 'x' })]) {
    const store = makeStore(), s = await make(store); await s.begin(); const { state } = store.pending;
    store.pending = change(store.pending);
    await assert.rejects(s.finish('?code=C&state=' + state), /could not be verified/);
  }
  const store = makeStore(), s = await make(store); await s.begin();
  await assert.rejects(s.finish('?code=C&state=stranger'), /could not be verified/);
  assert.equal(s.expects('?code=C&state=stranger'), false); assert.equal(s.expects(''), false);
  assert.ok(store.pending, 'a stray return does not cancel the sign-in under way');
  await assert.rejects(s.finish('?error=access_denied&state=' + store.pending.state), /cancelled/);
  assert.equal(requests.length, 0);
  await assert.rejects(s.begin({ clientId: 'not an id' }), /32 letters/);
});
test('nothing the page can ask for ever contains a token', async () => {
  const store = makeStore(saved({ access_token: 'SECRET-A', refresh_token: 'SECRET-R' })), s = await make(store);
  route = (url) => (url.includes('/api/token') ? token({ access_token: 'SECRET-B', refresh_token: 'SECRET-S' }) : url.includes('/me/playlists') ? ok({ id: 'P1' }) : ok({ id: 'me', tracks: { items: [] } }));
  const values = { switchTo: 'me', removeAccount: 'me', find: { title: 'T', artist: 'A' }, create: { name: 'N' }, fill: { id: 'P1', uris: [uri(1)], first: true } };
  for (const action of ['resume', 'loadProfile', 'accounts', 'switchTo', 'status', 'find', 'create', 'fill', 'begin', 'removeAccount', 'disconnect']) {
    assert.ok(SPOTIFY_ACTIONS.includes(action), action);
    assert.doesNotMatch(JSON.stringify([await s[action](values[action]), s.status()]), /SECRET|refresh_token|verifier/, action);
  }
  assert.ok(!SPOTIFY_ACTIONS.includes('finish') && !SPOTIFY_ACTIONS.includes('expects'), 'the page cannot finish a sign-in itself');
  assert.equal(store.session, null);
});
test('sign-ins last as long as Spotify allows, six months, and end without losing a new one under way', async () => {
  const store = makeStore(saved({ authorizedAt: Date.now() - 185 * DAY })), first = await make(makeStore()); await first.begin();
  store.pending = { state: 's', verifier: 'v', clientId: 'a'.repeat(32), time: Date.now(), target: 'p1' };
  const s = await make(store);
  assert.equal(s.status().connected, false); assert.equal(store.session, null);
  assert.equal((await make(makeStore(saved({ authorizedAt: Date.now() - 170 * DAY })))).status().connected, true);
  route = () => token(); assert.equal(await s.finish('?code=C&state=s'), 'p1');
  assert.equal(s.status().connected, true); assert.equal(s.status().clientId, 'a'.repeat(32));
});
test('expired tokens refresh once, keep the original sign-in date, and stay out of URLs', async () => {
  const authorizedAt = Date.now() - 5 * DAY, store = makeStore(saved({ expires: Date.now() - 1, authorizedAt })), s = await make(store);
  route = (url) => (url.includes('/api/token') ? token({ access_token: 'new' }) : ok({ tracks: { items: [] } }));
  await Promise.all([1, 2, 3].map((n) => s.find({ title: 'T' + n, artist: 'A' })));
  assert.equal(requests.filter((r) => r.url.includes('/api/token')).length, 1);
  assert.equal(store.session.authorizedAt, authorizedAt); assert.ok(requests.every((r) => !/access|new/.test(r.url)));
});
test('server trouble does not sign anyone out; a revoked sign-in does', async () => {
  const store = makeStore(saved({ expires: 0 })), s = await make(store);
  route = () => ok({}, 503); await assert.rejects(s.loadProfile(), /moment/); assert.equal(s.status().connected, true);
  route = () => ok({ error: 'invalid_grant' }, 400); await assert.rejects(s.loadProfile(), /expired/); assert.equal(s.status().connected, false); assert.equal(store.session, null);
});
test('short rate limits are waited out; quota limits are not hammered', async () => {
  const s = await make(makeStore(saved())); let n = 0;
  route = () => (n++ ? ok({ id: 'me' }) : ok({}, 429, { 'Retry-After': '3' }));
  assert.equal((await s.loadProfile()).id, 'me'); assert.deepEqual(waits, [3000]);
  requests = []; route = () => ok({ error: { reason: 'QUOTA_EXCEEDED' } }, 429); await assert.rejects(s.loadProfile(), /limiting/); assert.equal(requests.length, 1);
  route = () => ok({}, 403); await assert.rejects(s.loadProfile(), /added to this Spotify app/);
});
test('the page cannot send Spotify anything but a playlist of tracks', async () => {
  const s = await make(makeStore(saved()));
  for (const bad of [{ id: '../me', uris: [uri(1)] }, { id: 'P1', uris: ['spotify:user:x'] }, { id: 'P1', uris: [] }, { id: 'P1', uris: Array(101).fill(uri(1)) }, undefined]) await assert.rejects(s.fill(bad), /Invalid/);
  await assert.rejects(s.find({ title: 'x'.repeat(501), artist: 'A' }), /Invalid/); await assert.rejects(s.create({ name: '' }), /name/);
  assert.equal(requests.length, 0);
});
test('accounts verify identity on switching and never activate the wrong one', async () => {
  const entry = (id, more) => ({ profile: { id, display_name: id, images: [{ url: 'https://evil.example/x.png' }] }, clientId: 'b'.repeat(32), session: saved({ access_token: 'token-' + id, ...more }) });
  const store = makeStore(saved({ accountId: 'one' }), [entry('one'), entry('two'), entry('old', { authorizedAt: Date.now() - 200 * DAY })]), s = await make(store);
  const list = await s.accounts(); assert.equal(list[2].expired, true); assert.equal(list[0].images.length, 0);
  assert.equal(s.status().clientId, 'b'.repeat(32), 'a session saved before 2.0 finds its client through its account');
  await assert.rejects(s.switchTo('old'), /expired/);
  route = () => ok({ id: 'impostor' }); await assert.rejects(s.switchTo('two'), /different account/); assert.equal(store.session.accountId, 'one');
  route = () => ok({ id: 'two', images: [{ url: 'https://evil.example/x.png' }, { url: 'https://i.scdn.co/image/a' }] });
  assert.equal((await s.switchTo('two')).images.length, 1); assert.equal(store.session.access_token, 'token-two');
  assert.equal(requests.at(-1).headers.Authorization, 'Bearer token-two');
});
test('disconnecting forgets the account; a refused sign-in stays listed as needing a new one', async () => {
  const entry = (id) => ({ profile: { id, display_name: id, images: [] }, clientId: 'b'.repeat(32), session: saved() });
  const store = makeStore(saved({ accountId: 'one', expires: 0 }), [entry('one'), entry('two')]), s = await make(store);
  route = () => ok({ error: 'invalid_grant' }, 400); await assert.rejects(s.loadProfile(), /expired/);
  assert.deepEqual((await s.accounts()).map((a) => a.expired), [true, false]); await assert.rejects(s.switchTo('one'), /expired/);
  const other = makeStore(saved({ accountId: 'one' }), [entry('one'), entry('two')]), t = await make(other);
  await t.disconnect(); assert.deepEqual(other.accounts.map((a) => a.profile.id), ['two']); assert.equal(other.session, null); assert.equal(t.status().connected, false);
});
test('disconnecting forgets the account when the session does not say whose it is', async () => {
  const entry = { profile: { id: 'one', display_name: 'One', images: [] }, clientId: 'b'.repeat(32), session: saved() }, other = structuredClone(entry);
  Object.assign(other.profile, { id: 'two' }); other.session.refresh_token = 'theirs';
  const store = makeStore(saved(), [entry, other]), s = await make(store);
  route = () => { throw new Error('offline'); };
  await s.disconnect(); assert.deepEqual(store.accounts.map((a) => a.profile.id), ['two']);
});
test('server trouble comes with advice', async () => {
  const s = await make(makeStore(saved())); route = () => ok({}, 502);
  await assert.rejects(s.create({ name: 'N' }), /Wait a minute, then try again/); route = () => ok({}, 400); await assert.rejects(s.create({ name: 'N' }), /Try again/);
});
test('signing in again replaces a saved account instead of duplicating it', async () => {
  const store = makeStore(saved()), s = await make(store); route = () => ok({ id: 'one', display_name: 'One' });
  await s.loadProfile(); await s.loadProfile(); assert.equal(store.accounts.length, 1);
});
test('giving up on another client leaves the current connection and its client alone', async () => {
  const other = 'a'.repeat(32), store = makeStore(saved({ expires: 0 })), s = await make(store), own = s.status().clientId;
  await s.begin({ clientId: other, target: 'p1' }); assert.equal(s.status().clientId, own);
  route = (url) => (url.includes('/api/token') ? token() : ok({ id: 'me' })); await s.loadProfile();
  assert.equal(new URLSearchParams(requests[0].body).get('client_id'), own);
  assert.equal(await s.finish('?code=C&state=' + store.pending.state), 'p1');
  assert.equal(s.status().clientId, other);
});
test('a link from a shared file only counts when Spotify says it is the song that was shown', async () => {
  const s = await make(makeStore(saved())), song = { title: 'Yellow', artist: 'Coldplay', uri: uri(1), unchecked: true };
  route = (url) => (url.includes('/tracks/') ? ok({ uri: uri(1), name: 'Something Else', artists: [{ name: 'Stranger' }] }) : ok({ tracks: { items: [{ uri: uri(2), name: 'Yellow', artists: [{ name: 'Coldplay' }] }] } }));
  assert.equal(await s.find(song), uri(2));
  route = () => ok({ uri: uri(1), name: 'Yellow', artists: [{ name: 'Coldplay' }] }); assert.equal(await s.find(song), uri(1));
  requests = []; assert.equal(await s.find({ ...song, unchecked: undefined }), uri(1)); assert.equal(requests.length, 0, 'your own links need no check');
});

// The page's side: the same calls whether the sign-in lives in this tab or in the desktop app.
const storage = () => { const data = new Map(); return { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, String(v)), removeItem: (k) => data.delete(k), dump: () => JSON.stringify([...data]) }; };
beforeEach(() => {
  const set = (name, value) => Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  set('localStorage', storage()); set('sessionStorage', storage()); set('location', { search: '', assign(url) { this.assigned = url; } }); set('history', { replaceState() {} }); set('fetch', request);
});
const page = async (store = makeStore(saved())) => {
  const session = await make(store), calls = [];
  const s = createSpotify({ desktop: { spotify: async (action, value) => { calls.push(action); try { return { ok: true, value: await session[action](value), status: session.status() }; } catch (e) { return { ok: false, error: e.message, code: e.status, ambiguous: e.ambiguous, status: session.status() }; } } } });
  await s.start(); return { s, calls };
};
/** Spotify's playlists as its Web API describes them. `state.gone` is a playlist someone deleted: it only leaves the library. */
const service = (state) => (url, options) => {
  const u = new URL(url), body = options.body && JSON.parse(options.body), path = u.pathname, get = (options.method || 'GET') === 'GET';
  const about = () => ({ id: 'P1', name: state.name, public: state.public, owner: { id: 'me' }, description: state.note ?? 'Made with Playlist Studio', items: { total: state.items.length } });
  if (path.endsWith('/me')) return ok({ id: 'me' });
  if (path.endsWith('/contains')) return ok([!state.gone]);
  if (path.endsWith('/me/playlists') && get) return ok({ total: 1, items: state.created ? [about()] : [] });
  if (path.endsWith('/me/playlists')) { state.created++; Object.assign(state, { name: body.name, public: body.public, items: [] }); return ok({ ...about(), id: 'P' + state.created }, 201); }
  if (/playlists\/\w+$/.test(path)) { if (state.lost) return ok({}, 404); if (!get) Object.assign(state, body); return ok(get ? about() : {}); }
  if (get) { const at = +u.searchParams.get('offset'); return ok({ total: state.items.length, items: state.items.slice(at, at + 100).map((id) => ({ item: { uri: id } })) }); }
  if (state.fail?.()) return ok({}, 500);
  if (options.method === 'PUT') state.items = [...body.uris]; else state.items.push(...body.uris);
  return ok({}, 201);
};
const READ = 'playlist-modify-private playlist-modify-public playlist-read-private';
const saving = async (state = { created: 0, items: [] }) => {
  const { s } = await page(makeStore(saved({ scope: READ }))); let sent = {};
  route = service(state); return { state, s, sent: () => sent, save: (more) => s.save({ name: 'Mix', uris: [uri(1), uri(2)], sent, onSent: (v) => { sent = v; }, ...more }) };
};
const known = (what) => (e) => e.known === what;
test('an interrupted save continues the same playlist with no repeats', async () => {
  const { state, save } = await saving(), uris = Array.from({ length: 250 }, (_, i) => uri(i)); let n = 0; state.fail = () => ++n === 2;
  await assert.rejects(save({ uris })); assert.equal(state.created, 1); state.fail = null;
  const result = await save({ uris }); assert.equal(result.continued, true); assert.equal(state.created, 1); assert.deepEqual(state.items, uris); assert.match(result.url, /playlist\/P1$/);
  assert.equal((await save({ uris })).already, true, 'saving again says so'); assert.deepEqual(state.items, uris, 'and changes nothing');
  await assert.rejects(save({ uris, name: 'Another' }), known('saved')); assert.equal(state.created, 1, 'a changed playlist is never copied without asking');
  assert.equal((await save({ uris, name: 'Another', mode: 'new' })).continued, false); assert.equal(state.created, 2); await assert.rejects(save({ uris: [] }), /None of these/);
  assert.ok(!(localStorage.dump() + sessionStorage.dump()).includes('access'), 'the page stores no tokens');
});
test('after a failed save, a changed song list goes into the playlist that was already made', async () => {
  const { state, save } = await saving(); state.fail = () => true; await assert.rejects(save(), /Try|try/); state.fail = null;
  await save({ name: 'New name', uris: [uri(3)] }); assert.equal(state.created, 1); assert.equal(state.name, 'New name'); assert.deepEqual(state.items, [uri(3)]);
});
test('a saved playlist is updated in place when asked, and one that is gone or deleted is asked about', async () => {
  const { state, save, s, sent } = await saving(); await save();
  const result = await save({ name: 'Mix 2', uris: [uri(2), uri(3)], isPublic: true, mode: 'update' });
  assert.deepEqual([state.created, state.items, state.name, state.public], [1, [uri(2), uri(3)], 'Mix 2', true]); assert.equal(result.updated, true); assert.equal(result.privacy, 'public', 'as Spotify says');
  for (const how of ['lost', 'gone']) { state[how] = true; await assert.rejects(save({ uris: [uri(4)], mode: 'update' }), known('gone')); state[how] = false; }
  assert.deepEqual(state.items, [uri(2), uri(3)]); assert.match((await s.earlier(sent())).saved.url, /P1$/, 'and what is known about it is kept');
});
test('when the reply to creating a playlist is lost, saving again finds it', async () => {
  const { state, save } = await saving(), seen = []; const answer = route;
  route = (url, options) => { const r = answer(url, options); if (url.endsWith('/me/playlists') && options.method === 'POST') throw new Error('cut off'); return r; };
  await assert.rejects(save({ onSent: (v) => seen.push(v) }), known('uncertain')); assert.ok(Object.values(seen[0].spotify)[0].doubt, 'noted before the request, so closing the app cannot lose it');
  route = answer; await save({ sent: seen.at(-1) }); assert.equal(state.created, 1); assert.deepEqual(state.items, [uri(1), uri(2)]);
});
test('a refused or unreachable Spotify leaves no doubt behind, and keeps what was known', async () => {
  const { save, sent } = await saving(), answer = route; route = (url, options) => (url.endsWith('/me/playlists') ? ok({}, 403) : answer(url, options));
  await assert.rejects(save(), /denied/); assert.deepEqual(sent().spotify, {}); route = answer; await save(); const before = sent();
  route = () => { throw new Error('offline'); }; await assert.rejects(save({ name: 'New', mode: 'new' }), /could not be reached/); assert.deepEqual(sent(), before);
});
test('a song Spotify swapped for another release of itself is still the one that was sent', async () => {
  const { state, save } = await saving(), answer = route; await save();
  route = async (url, options) => { const r = answer(url, options); if (!/items\?/.test(url) || (options?.method || 'GET') !== 'GET') return r;
    const page = await r.json(); page.items = page.items.map(({ item }) => ({ item: { uri: uri(900), linked_from: { uri: item.uri } } })); return ok(page); };
  assert.equal((await save({ mode: 'update' })).already, true); assert.deepEqual(state.items, [uri(1), uri(2)]);
});
test('files that only exist on someone’s computer cannot be kept, so that is said instead of losing them', async () => {
  const { state, save } = await saving(); await save(); state.items.push('spotify:local:a:b:c:1');
  await assert.rejects(save({ mode: 'update', theirs: 'keep' }), (e) => e.known === 'changed' && e.changes.fixed === 1); assert.equal(state.items.length, 3);
});
test('what was sent is forgotten with its account, also in the older form; other accounts and YouTube stay', async () => {
  const { s, save, sent } = await saving(); await save(); const now = { ...sent(), youtube: { url: 'y' } }, [code] = Object.keys(now.spotify), who = s.profile().id;
  assert.equal(await s.forgotten(now, [who, 'else']), null, 'nothing to do'); assert.equal(await s.forgotten({ mark: 'm' }, []), null); assert.equal(await s.forgotten(undefined, []), null);
  const two = { ...now, spotify: { ...now.spotify, other: { id: 'P9' } } };
  assert.deepEqual(await s.forgotten(two, [who]), now); assert.ok(now.spotify[code]);
  const old = await s.forgotten({ spotify: { print: '["someone","x",false,[]]', id: 'y', complete: true } }, [who]); assert.deepEqual(old.spotify, {}); assert.doesNotMatch(JSON.stringify(old), /someone/);
});
test('songs are found by link, then careful search, then free lookup; misses are listed', async () => {
  const { s } = await page(), tracks = [{ title: 'Has', artist: 'A', uri: uri(1) }, { title: 'Found', artist: 'A' }, { title: 'Gone', artist: 'A' }, { title: 'Free', artist: 'A' }];
  const free = (url) => (url.endsWith(uri(3).slice(14)) ? { uri: uri(3), name: 'Free', artists: [{ name: 'A' }] } : url.endsWith(uri(4).slice(14)) ? { uri: uri(4), name: 'Gone - Live', artists: [{ name: 'A' }] } : null);
  route = (url) => ok(free(url) || { tracks: { items: decodeURIComponent(url).includes('Found') ? [{ uri: uri(2), name: 'Found', artists: [{ name: 'A' }] }] : [{ uri: uri(9), name: 'Wrong', artists: [{ name: 'B' }] }] } });
  const { uris, missing } = await s.match(tracks, { lookup: async (t) => ({ Free: uri(3), Gone: uri(4) })[t.title] });
  assert.deepEqual(uris, [uri(1), uri(2), uri(3)]); assert.deepEqual(missing.map((t) => t.title), ['Gone']);
  assert.ok(requests.every((r) => /limit=10|tracks\/0/.test(r.url)));
});
test('near misses can be listed for a person to choose from', async () => {
  const { s } = await page(); route = () => ok({ tracks: { items: [{ uri: uri(4), name: 'Gone - Live', artists: [{ name: 'A' }] }] } });
  assert.deepEqual(await s.near({ title: 'Gone', artist: 'A' }), [{ uri: uri(4), title: 'Gone - Live', artist: 'A', why: 'Live version' }]);
});
test('in the browser version the tab signs in by itself and remembers what was being sent', async () => {
  const s = createSpotify({ desktop: null }); await s.start(); await s.connect({ target: 'p1' });
  location.search = '?code=C&state=' + JSON.parse(sessionStorage.getItem('playlist-studio-spotify-pending')).state; route = () => token();
  const back = createSpotify({ desktop: null }); assert.equal(await back.start(), true);
  assert.equal(back.connected(), true); assert.equal(back.returnTo(), 'p1'); assert.ok(!localStorage.dump().includes('access'));
});
test('searching returns only real tracks and Spotify’s own cover addresses, never tokens', async () => {
  const s = await make(makeStore(saved())), track = (more) => ({ name: 'Song', uri: uri(1), artists: [{ name: 'Act' }], duration_ms: 1000, album: { name: 'LP', images: [{ url: 'https://i.scdn.co/image/big', width: 640 }, { url: 'https://i.scdn.co/image/mid', width: 300 }, { url: 'https://i.scdn.co/image/tiny', width: 64 }] }, ...more });
  route = () => ok({ tracks: { items: [track(), track({ uri: 'spotify:episode:1' }), track({ uri: uri(2), album: { images: [{ url: 'https://evil.example/x', width: 300 }, { url: 'http://i.scdn.co/y', width: 300 }] } }), null, track({ name: '' })] } });
  const found = await s.search({ query: ' song ' });
  assert.deepEqual(found.map((t) => [t.uri, t.cover]), [[uri(1), 'https://i.scdn.co/image/mid'], [uri(2), null]]);
  assert.equal(new URL(requests[0].url).searchParams.get('q'), 'song'); assert.doesNotMatch(JSON.stringify(found), /access|refresh/);
  const asked = requests.length; assert.deepEqual(await s.search({ query: 'x'.repeat(151) }), []); assert.deepEqual(await s.search(), []); assert.equal(requests.length, asked);
  route = () => ok(track()); assert.equal(await s.cover({ title: 'Song', artist: 'Act', uri: uri(1) }), 'https://i.scdn.co/image/mid');
  route = () => ok(track({ name: 'Other' })); assert.equal(await s.find({ title: 'Song', artist: 'Act', uri: uri(1), unchecked: true }), null, 'a link to a different song is still refused');
});
