import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { createStorage } from './storage-stand-in.js';

// The library in the worker, on a storage that fails on demand. Each `open()` is a start of the app on what is stored.
const storage = createStorage(), waiting = new Map(), every = globalThis.setInterval;
globalThis.indexedDB = storage.indexedDB;
globalThis.setInterval = (...args) => every(...args).unref(); // the worker's own; a test that waits for a timer uses `every`, or Node 22 ends before it
let service = null; // answers what the worker asks the local service
globalThis.fetch = async (url, options) => service(String(url), options);
globalThis.self = globalThis;
globalThis.postMessage = ({ id, value, error, progress }) => { const w = waiting.get(id); if (w && !progress) { waiting.delete(id); error === undefined ? w.resolve(value) : w.reject(new Error(error)); } };
let count = 0, starts = 0;
async function open() {
  await import('../src/ui/worker.js?start=' + ++starts);
  const { onmessage } = globalThis;
  const ask = (action, value) => new Promise((resolve, reject) => { const id = ++count; waiting.set(id, { resolve, reject }); onmessage({ data: { id, action, value } }); });
  return { ask, first: await ask('load') };
}
afterEach(async () => { service = null; await storage.reset(); });

const DAY = 86400000, now = Math.floor(Date.now() / 60000) * 60000;
const basic = (n, name = 'Band') => Array.from({ length: n }, (_, i) => ({ endTime: new Date(now - i * DAY).toISOString().slice(0, 16).replace('T', ' '), artistName: name, trackName: 'Song ' + (i % 4), msPlayed: 200000 + i }));
const file = (rows) => new File([JSON.stringify(rows)], 'StreamingHistory_music_0.json');
const old = (n = 6, more = {}) => storage.kept.set('playlist-studio-history', new Map([['workspace', new Map([['history', { plays: Array.from({ length: n }, (_, i) => ({ title: 'Old ' + i, artist: 'Elder', ms: 180000, date: now - i * DAY - 7000, skipped: false, uri: '' })), labels: { elder: ['jazz'] }, ...more }]])]]));
const hasOld = () => storage.kept.has('playlist-studio-history');
const stored = (key) => storage.kept.get('playlist-studio').get('kv').get(key);
const full = new Error('The disk is full.'), refuse = (test) => { storage.refuse = (step) => (test(step) ? full : null); }, works = () => { storage.refuse = () => null; };
const playlist = (id) => ({ playlist: { id, name: id, tracks: [], created: 1 } });

/* Delete everything */
test('deleting everything empties the library and the history of version 1, for good', async () => {
  old();
  const { ask } = await open();
  await ask('savePlaylist', playlist('a')); await ask('saveMatch', { artist: 'A', title: 'B', match: { id: 'x' } });
  const { ready, left } = await ask('clear', { also: ['lookups'] });
  assert.equal(ready, false); assert.deepEqual(left.parts, ['earlier', 'lookups']);
  await ask('gone', { part: 'earlier' });
  assert.equal((await ask('gone', { part: 'lookups' })).left, null);
  assert.ok(!hasOld()); assert.deepEqual(await ask('playlists'), []);
  for (const store of storage.kept.get('playlist-studio').values()) assert.equal(store.size, 0);
  assert.equal((await open()).first.ready, false);
});
test('when storage fails nothing is deleted, on screen or on disk, and it can be tried again', async () => {
  const { ask } = await open(); await ask('import', { files: [file(basic(8))] }); await ask('savePlaylist', playlist('a'));
  for (const failing of [({ what, store }) => what === 'write' && store === 'matches', ({ what }) => what === 'commit']) {
    refuse(failing); await assert.rejects(ask('clear'), /disk is full/); works();
    assert.equal((await ask('overview', { period: null })) !== null, true, 'the history still answers');
    assert.equal((await ask('playlists')).length, 1);
    assert.equal((await open()).first.plays, 8, 'also after a restart');
  }
  const again = await open(); await again.ask('clear'); assert.equal((await open()).first.ready, false);
});
for (const [how, fail] of [['fails', () => refuse(({ what }) => what === 'delete')], ['is blocked by another window', () => { storage.blocked = true; }]]) {
  test(`when deleting version 1's history ${how}, it does not come back at the next start and can be tried again`, async () => {
    old(); const { ask } = await open();
    await ask('clear'); fail(); await assert.rejects(ask('gone', { part: 'earlier' }));
    assert.ok(hasOld());
    const next = await open(); assert.equal(next.first.ready, false, 'not moved over again'); assert.deepEqual(next.first.left.parts, ['earlier']);
    works(); storage.blocked = false;
    assert.equal((await next.ask('gone', { part: 'earlier' })).left, null); assert.ok(!hasOld());
  });
}
test('what is left to delete elsewhere is remembered, whatever is imported meanwhile', async () => {
  const { ask } = await open(); await ask('import', { files: [file(basic(3))] });
  await ask('clear', { also: ['lookups', 'computer'] }); await ask('gone', { part: 'earlier' }); await ask('gone', { part: 'lookups' });
  await ask('import', { files: [file(basic(5))] });
  const { first } = await open(); assert.equal(first.plays, 5); assert.deepEqual(first.left.parts, ['computer']); assert.ok(first.left.at > now);
});
test('what is saved or found while everything is being deleted does not come back', async () => {
  const { ask } = await open(); await ask('import', { files: [file(basic(8))] }); await ask('lookups', { on: true });
  let answer; const asked = new Promise((r) => { service = (url) => (url.includes('/genres') ? (r(), new Promise((done) => { answer = () => done(Response.json({ answers: [['jazz']] })); })) : Response.json({})); });
  const genres = ask('findGenres', {}); genres.catch(() => {}); await asked;
  const clearing = ask('clear'); await new Promise((r) => { setImmediate(r); });
  const late = ask('savePlaylist', playlist('late')), shown = ask('shown', { keys: ['band|song'] }); answer();
  await clearing; await assert.rejects(late, /just deleted/); await assert.rejects(shown, /just deleted/); await genres.catch(() => {});
  await ask('gone', { part: 'earlier' });
  for (const store of storage.kept.get('playlist-studio').values()) assert.equal(store.size, 0);
});
test('deleting while the sample is open closes the sample and nothing else', async () => {
  const { ask } = await open(); await ask('import', { files: [file(basic(8))] }); await ask('sample');
  const after = await ask('clear'); assert.equal(after.plays, 8); assert.equal(after.sample, false); assert.ok(!after.left);
});

/* The history of version 1 */
test('the history of version 1 is moved over once, with its genres, and stays where it was', async () => {
  old(); const { first } = await open();
  assert.equal(first.migrated, 6); assert.deepEqual(first.genres, ['jazz']); assert.ok(hasOld());
  for (let i = 0; i < 3; i++) { const { first: next } = await open(); assert.equal(next.migrated, 0); assert.equal(next.plays, 6); }
});
test('with nothing from version 1, nothing is said about it', async () => {
  const { first } = await open(); assert.equal(first.ready, false); assert.equal(first.unmoved, false);
  old(0, { plays: 'odd', labels: 7 }); assert.equal((await open()).first.ready, false); assert.ok(hasOld());
});
const unreadable = ({ database, what }) => database === 'playlist-studio-history' && what !== 'delete';
test('a history of version 1 that cannot be read is reported, kept, and moved over when asked again or at the next start', async () => {
  old(); refuse(unreadable); const { ask, first } = await open();
  assert.equal(first.ready, false); assert.equal(first.unmoved, true);
  await assert.rejects(ask('moveOver')); works();
  const moved = await ask('moveOver'); assert.equal(moved.migrated, 6); assert.equal(moved.unmoved, false); assert.ok(hasOld());
  await storage.reset(); old(); refuse(unreadable); await open(); works();
  const { first: next } = await open(); assert.equal(next.migrated, 6); assert.equal(next.unmoved, false); assert.equal(stored('unmoved'), undefined);
});
test('a history imported meanwhile does not hide the unread one, and is joined only when asked, without doubles', async () => {
  old(); refuse(unreadable); const { ask } = await open(); works();
  await ask('import', { files: [file([...basic(4), ...basic(1, 'Other')])] });
  const same = storage.kept.get('playlist-studio-history').get('workspace').get('history').plays; same.push({ title: 'Song 1', artist: 'Band', ms: 200001, date: now - DAY, skipped: false, uri: '' });
  const next = await open(); assert.equal(next.first.plays, 5, 'not by itself'); assert.equal(next.first.unmoved, true);
  await next.ask('setGenres', { artist: 'Elder', list: ['soul'] });
  const moved = await next.ask('moveOver'); assert.equal(moved.migrated, 6); assert.equal(moved.plays, 11); assert.deepEqual(moved.genres, ['soul'], 'what was typed here wins');
  const last = (await open()).first; assert.equal(last.plays, 11); assert.equal(last.unmoved, false);
});
test('library and genres are moved over together or not at all', async () => {
  old(); refuse(({ what, key }) => what === 'write' && key === 'genres');
  await assert.rejects(open(), /disk is full/); assert.equal(stored('library'), undefined, 'no half of it'); works();
  const { first } = await open(); assert.equal(first.migrated, 6); assert.deepEqual(first.genres, ['jazz']);
});

/* Undoing an import */
test('an undo that cannot be stored changes nothing and can be tried again', async () => {
  const { ask } = await open(); await ask('import', { files: [file(basic(4))] });
  const second = await ask('import', { files: [file(basic(3, 'Other'))] }); assert.equal(second.plays, 7); assert.ok(second.canUndo);
  refuse(({ what, key }) => what === 'write' && key === 'library'); await assert.rejects(ask('undoImport'), /disk is full/); works();
  assert.ok((await ask('artists')).some((a) => a.name === 'Other'), 'what is shown is what is stored');
  assert.equal((await open()).first.plays, 7);
});
test('after a failed undo the same button works, also after a restart nothing is left of it', async () => {
  const { ask } = await open(); await ask('import', { files: [file(basic(4))] }); await ask('import', { files: [file(basic(3, 'Other'))] });
  refuse(({ what, key }) => what === 'write' && key === 'library'); await assert.rejects(ask('undoImport')); works();
  const after = await ask('undoImport'); assert.equal(after.plays, 4); assert.ok(!(await ask('artists')).some((a) => a.name === 'Other'));
  assert.equal((await ask('undoImport')).plays, 4, 'once is enough'); assert.equal((await open()).first.plays, 4);
});
test('an undo and an import pressed right after each other happen in that order', async () => {
  const { ask } = await open(); await ask('import', { files: [file(basic(4))] }); await ask('import', { files: [file(basic(3, 'Other'))] });
  const [undone, added] = await Promise.all([ask('undoImport'), ask('import', { files: [file(basic(2, 'Third'))] })]);
  assert.equal(undone.plays, 4); assert.equal(added.plays, 6); assert.equal((await open()).first.plays, 6);
});
test('an import that cannot be stored leaves the library and the next first page as they were', async () => {
  const { ask } = await open(); await ask('import', { files: [file(basic(4))] });
  refuse(({ what, key }) => what === 'write' && key === 'library'); await assert.rejects(ask('import', { files: [file(basic(3, 'Other'))] })); works();
  await new Promise((r) => { setTimeout(r, 20); });
  assert.equal(stored('opening').plays, 4); assert.equal((await open()).first.plays, 4);
});

/* What was said about music */
test('a choice that cannot be stored is not shown as made', async () => {
  const { ask } = await open(), { songs } = await ask('import', { files: [file(basic(8))] }).then(() => ask('search', { query: 'song' })), { key } = songs[0];
  const track = { key, title: songs[0].title, artist: 'Band' }; await ask('feedback', { track, value: -2 }); await ask('feedback', { track, value: -2 });
  refuse(({ what }) => what === 'write');
  await assert.rejects(ask('taste', { group: 'muted', type: 'artists', key: 'band', on: true })); await assert.rejects(ask('setGenres', { artist: 'Band', list: ['rock'] })); await assert.rejects(ask('takeBack', { key }));
  works(); const now = await ask('undoImport');
  assert.deepEqual(now.muted.artists, []); assert.deepEqual(now.genres, []); assert.equal(now.refused.songs.length, 1);
});
test('new music that was asked for before an import is not offered to the history after it', async () => {
  const { ask } = await open(); await ask('import', { files: [file(basic(40))] }); await ask('lookups', { on: true });
  let count = 0; const held = [], answer = () => Response.json({ reached: true, lists: [] });
  let began; const asked = new Promise((r) => { began = r; });
  service = (url) => { if (!url.includes('/similar')) return Response.json({ areas: [], answers: [] }); count++; began(); return new Promise((r) => { held.push(() => r(answer())); }); };
  const recipe = { seeds: [], flavor: 'favorites', newness: 1, length: 10, perArtist: 3, order: 'flow', salt: 1, locked: [], exclude: [] };
  const release = every(() => { for (const go of held.splice(0)) go(); }, 300);
  try {
    const list = ask('compose', { recipe }); list.catch(() => {}); await asked;
    await ask('import', { files: [file(basic(3, 'Other'))] });
    await assert.rejects(list, /history changed/); const before = count;
    await ask('compose', { recipe }); assert.ok(count > before, 'and the next list asks anew');
  } finally { clearInterval(release); }
});
