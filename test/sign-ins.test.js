import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { createSpotifySession } from '../src/core/spotify.js';

// What is kept about accounts, when the computer cannot read it for a moment or ever again. All of it is made up.
const require = createRequire(import.meta.url), { createVault } = require('../desktop/vault.cjs'), { createYouTube } = require('../desktop/youtube.cjs');
const safeStorage = { isEncryptionAvailable: () => true, encryptString: (text) => Buffer.from('locked:' + text), decryptString(bytes) { if (!String(bytes).startsWith('locked:')) throw new Error('wrong key'); return String(bytes).slice(7); } };
/** Files in memory. `busy`: another program holds them. */
function disk(files = {}) {
  const fs = { files, busy: false, writes: 0,
    async readFile(name) { if (fs.busy) throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' }); if (!(name in files)) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' }); return files[name]; },
    async writeFile(name, bytes) { fs.writes++; files[name] = bytes; }, async rename(from, to) { files[to] = files[from]; delete files[from]; }, async rm(name) { delete files[name]; } };
  return { fs, vault: (name) => createVault(name, { safeStorage, fs }) };
}
const locked = (value) => Buffer.from('locked:' + JSON.stringify(value)), open = (bytes) => JSON.parse(String(bytes).slice(7));

test('no file is nothing, a file that is busy is an error, and a file that lost its sense is put aside', async () => {
  const { fs, vault } = disk({ good: locked({ a: 1 }), foreign: Buffer.from('from another computer'), odd: Buffer.from('locked:{"cut') });
  assert.equal(await vault('none').load(), null); assert.deepEqual(await vault('good').load(), { a: 1 });
  fs.busy = true; await assert.rejects(vault('good').load(), /could not be read just now/); fs.busy = false; assert.deepEqual(await vault('good').load(), { a: 1 }, 'the next try finds it');
  for (const name of ['foreign', 'odd']) { const before = fs.files[name]; assert.equal(await vault(name).load(), null); assert.equal(fs.files[name + '.unreadable'], before, 'not thrown away'); assert.ok(!(name in fs.files)); }
  const one = vault('foreign'); await one.save({ b: 2 }); assert.deepEqual(await one.load(), { b: 2 }); await one.clear(); assert.ok(!Object.keys(fs.files).some((n) => n.startsWith('foreign')), 'signing out leaves nothing');
});
test('without secure storage nothing is read, written or put aside', async () => {
  const { fs } = disk({ good: locked(1) }), vault = createVault('good', { safeStorage: { ...safeStorage, isEncryptionAvailable: () => false }, fs });
  await assert.rejects(vault.load(), /secure storage/); await assert.rejects(vault.save(2), /secure storage/); assert.deepEqual(Object.keys(fs.files), ['good']);
});

const session = (id) => ({ access_token: 'a-' + id, refresh_token: 'r-' + id, expires: Date.now() + 3600000, scope: 'playlist-modify-private', authorizedAt: Date.now(), accountId: id, clientId: 'b'.repeat(32) });
const entry = (id) => ({ profile: { id, display_name: id, images: [] }, clientId: 'b'.repeat(32), session: session(id) });
async function spotify(ids = ['one', 'two', 'three'], route = (url, token) => ({ id: token.slice(2) })) {
  const { fs, vault } = disk({ session: locked(session(ids[0])), accounts: locked(ids.map(entry)) }), current = vault('session'), list = vault('accounts');
  const service = createSpotifySession({ open() {}, wait: async () => {}, fetch: async (url, { headers } = {}) => Response.json(await route(String(url), headers.Authorization?.slice(7) || '')),
    store: { ...current, loadAccounts: list.load, saveAccounts: (v) => (v.length ? list.save(v) : list.clear()), loadPending: () => null, savePending() {} } });
  await service.resume();
  return { fs, service, kept: () => (fs.files.accounts ? open(fs.files.accounts).map((a) => a.profile.id) : []) };
}
test('removing one of several accounts leaves the others, and the last one leaves no file', async () => {
  const { fs, service, kept } = await spotify();
  await service.removeAccount('two'); assert.deepEqual(kept(), ['one', 'three']);
  await service.disconnect(); assert.deepEqual(kept(), ['three']); assert.ok(!fs.files.session);
  await service.removeAccount('three'); assert.ok(!fs.files.accounts);
});
for (const [what, act] of [['forgetting an account', (s) => s.removeAccount('two')], ['disconnecting', (s) => s.disconnect()], ['switching', (s) => s.switchTo('two')], ['reading the profile', (s) => s.loadProfile()]]) {
  test(`${what} while the saved accounts cannot be read loses none of them`, async () => {
    const { fs, service, kept } = await spotify(), before = fs.files.accounts;
    fs.busy = true; await assert.rejects(act(service), /could not be read just now/); await assert.rejects(service.accounts(), /could not be read/, 'never an empty list'); fs.busy = false;
    assert.equal(fs.files.accounts, before, 'nothing was written'); assert.deepEqual(kept(), ['one', 'two', 'three']);
    if (what === 'disconnecting') { assert.ok(!fs.files.session, 'the sign-in itself is gone'); await service.removeAccount('one'); assert.deepEqual(kept(), ['two', 'three']); }
    else { await act(service); assert.deepEqual(kept().filter((id) => id !== 'two'), ['one', 'three'], 'the next try works'); }
  });
}
test('accounts changed at the same moment are changed one after another', async () => {
  const { service, kept } = await spotify(); await Promise.all([service.switchTo('two'), service.removeAccount('three'), service.accounts()]); assert.deepEqual(kept(), ['one', 'two']);
});
test('a sign-in that cannot be read at the start is not ended', async () => {
  const { fs, service } = await spotify(), before = fs.files.session;
  const again = disk(fs.files); again.fs.busy = true; const store = again.vault('session');
  const late = createSpotifySession({ open() {}, fetch: async () => Response.json({}), store: { ...store, loadAccounts: async () => [], saveAccounts: async () => {}, loadPending: () => null, savePending() {} } });
  await assert.rejects(late.resume(), /could not be read just now/); assert.equal(fs.files.session, before); again.fs.busy = false; assert.equal((await late.resume()).connected, true); assert.ok(service);
});

test('YouTube: a failed read keeps the key, the sign-in and the unfinished save', async () => {
  const saved = { config: { client_id: '1-a.apps.googleusercontent.com', client_secret: 's' }, session: { refresh: 'r', channel: { id: 'c', title: 'Mine', at: Date.now() } }, saved: {}, left: {}, usage: null };
  const { fs, vault } = disk({ youtube: locked(saved) }), youtube = createYouTube({ store: vault('youtube') });
  fs.busy = true; await assert.rejects(youtube.status(), /could not be read/); await assert.rejects(youtube.forget(), /could not be read/); assert.equal(fs.writes, 0); fs.busy = false;
  const { connected, channel } = await youtube.status(); assert.deepEqual([connected, channel], [true, 'Mine']);
});
test('YouTube: what was saved after the deletion is not forgotten with the rest', async () => {
  const day = Date.now(), record = (at) => ({ id: 'PL' + at, at, seen: null, want: null, doubt: null }), { fs, vault } = disk({ youtube: locked({ config: null, session: null, usage: null, left: {}, saved: { 'c/before': record(day - 10), 'c/after': record(day + 10) } }) });
  const youtube = createYouTube({ store: vault('youtube') }); await youtube.forget(day); assert.deepEqual(Object.keys(open(fs.files.youtube).saved), ['c/after']);
  await youtube.forget(); assert.deepEqual(open(fs.files.youtube).saved, {});
});
