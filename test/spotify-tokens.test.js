import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createSpotifySession } from '../src/core/spotify.js';

// Sign-ins under pressure: tokens that change, accounts that change, and answers that arrive in between.
const answer = (data, status = 200) => new Response(JSON.stringify(data), { status });
const session = (more) => ({ access_token: 'old', refresh_token: 'first', expires: Date.now() + 3600000, scope: 'playlist-modify-private', authorizedAt: Date.now(), ...more });
const entry = (id, more) => ({ profile: { id, display_name: id, images: [] }, clientId: 'b'.repeat(32), session: session({ accountId: id, ...more }) });
const later = () => { const d = {}; d.promise = new Promise((resolve) => { d.resolve = resolve; }); return d; };
async function start({ saved = session(), accounts = [], route }) {
  const store = {
    session: saved, accounts, load: async () => store.session, save: async (v) => { store.session = structuredClone(v); }, clear: async () => { store.session = null; },
    loadAccounts: async () => structuredClone(store.accounts), saveAccounts: async (v) => { store.accounts = structuredClone(v); }, loadPending: () => null, savePending() {},
  };
  const service = createSpotifySession({ store, open() {}, fetch: async (url, options = {}) => route(String(url), options), wait: async () => {} });
  await service.resume();
  return { store, service };
}
const fresh = (more) => answer({ access_token: 'new', refresh_token: 'second', expires_in: 3600, ...more });

test('switching accounts keeps a rotated token even when the profile cannot be read', async () => {
  let down = true;
  const { store, service } = await start({
    saved: session({ accountId: 'one' }), accounts: [entry('one'), entry('two', { expires: 0 })],
    route: (url) => (url.includes('/api/token') ? fresh() : down ? answer({}, 503) : answer({ id: 'two' })),
  });
  await assert.rejects(service.switchTo('two'));
  assert.equal(store.accounts[1].session.refresh_token, 'second', 'the old one no longer works at Spotify');
  assert.equal(store.session.accountId, 'one', 'the account in use did not change');
  down = false;
  assert.equal((await service.switchTo('two')).id, 'two');
});
test('an answer that arrives after another request renewed the token still counts', async () => {
  const slow = later();
  const { service } = await start({ route: (url, { headers }) => {
    if (url.includes('/api/token')) return fresh();
    if (url.includes('q=slow')) return slow.promise;
    return headers.Authorization === 'Bearer old' ? answer({}, 401) : answer({ tracks: { items: [] } });
  } });
  const first = service.search({ query: 'slow' });
  await service.search({ query: 'quick' });
  slow.resolve(answer({ tracks: { items: [{ uri: 'spotify:track:' + 'a'.repeat(22), name: 'Song', artists: [{ name: 'Act' }] }] } }));
  assert.equal((await first).length, 1);
});
test('requests refused together renew the token once', async () => {
  let renewed = 0;
  const { service } = await start({ route: (url, { headers }) => {
    if (url.includes('/api/token')) { renewed++; return fresh(); }
    return headers.Authorization === 'Bearer old' ? answer({}, 401) : answer({ tracks: { items: [] } });
  } });
  await Promise.all(['a', 'b', 'c'].map((query) => service.search({ query })));
  assert.equal(renewed, 1);
});
test('an answer for an account that is no longer in use is dropped, and its renewed token is kept', async () => {
  const slow = later(), renewal = later();
  const { store, service } = await start({
    saved: session({ accountId: 'one' }), accounts: [entry('one'), entry('two')],
    route: (url) => (url.includes('/api/token') ? renewal.promise : url.includes('q=slow') ? slow.promise : url.endsWith('/me') ? answer({ id: 'two' }) : answer({}, 401)),
  });
  const late = service.search({ query: 'slow' }), refused = service.search({ query: 'refused' });
  const both = Promise.all([assert.rejects(late, /account changed/), assert.rejects(refused, /account changed/)]);
  await new Promise((r) => setTimeout(r, 5));
  await service.switchTo('two');
  slow.resolve(answer({ tracks: { items: [] } })); renewal.resolve(fresh());
  await both;
  assert.equal(store.accounts[0].session.refresh_token, 'second'); assert.equal(store.session.accountId, 'two');
});
test('only a lost reply leaves doubt about whether a playlist was created', async () => {
  let reply;
  const { service } = await start({ route: () => reply() });
  for (const [what, make, doubt] of [['cut off', () => { throw new Error('cut'); }, true], ['server error', () => answer({}, 502), true], ['no id', () => answer({}), true], ['refused', () => answer({}, 403), false], ['bad request', () => answer({}, 400), false]]) {
    reply = make;
    await assert.rejects(service.create({ name: 'N' }), (e) => !!e.ambiguous === doubt, what);
  }
});
test('disconnecting forgets the account even when the session does not say whose it is', async () => {
  const { store, service } = await start({ accounts: [entry('one'), entry('two', { refresh_token: 'other' })], route: () => answer({}, 503) });
  await service.disconnect(); assert.deepEqual(store.accounts.map((a) => a.profile.id), ['two']);
});
