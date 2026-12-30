import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { A, B, C, harness, no, ok, plan } from './youtube-stand-in.js';
const { nextStep, tidy } = createRequire(import.meta.url)('../desktop/youtube-saving.cjs');

const D = 'ddddddddddd', MARK = 'playlist-one', DAY = 86400000, marked = { ...plan, mark: MARK };
const known = (what) => (e) => e.known === what;

test('any list is brought to the plan with the fewest changes, and strangers’ songs stay', () => {
  const work = (start, ids, placed = []) => {
    const now = start.map((video, i) => ({ item: 'i' + i, video })); let count = 0;
    for (let s; (s = nextStep(now, { ids, placed })); count++) {
      assert.ok(count < 100, 'it ends');
      if (s.add) now.splice(s.at, 0, { item: 'new' + count, video: s.add });
      else if (s.move) { now.splice(s.from, 1); now.splice(s.at, 0, s.move); } else now.splice(s.from, 1);
    }
    return { list: now.map((x) => x.video), count };
  };
  assert.deepEqual(work([], ['a', 'b', 'c']), { list: ['a', 'b', 'c'], count: 3 });
  assert.deepEqual(work(['a', 'b', 'c', 'd'], ['d', 'a', 'b', 'c']), { list: ['d', 'a', 'b', 'c'], count: 1 });
  assert.deepEqual(work(['a', 'x', 'b', 'c'], ['c', 'e', 'a'], ['a', 'b', 'c']).list.filter((v) => v !== 'x'), ['c', 'e', 'a']);
  assert.ok(work(['a', 'x', 'b'], ['a'], ['a', 'b']).list.includes('x'));
  // Every order of five songs, from every other: always right, never more moves than songs out of place.
  const orders = (l) => (l.length < 2 ? [l] : l.flatMap((x, i) => orders([...l.slice(0, i), ...l.slice(i + 1)]).map((r) => [x, ...r])));
  for (const order of orders(['a', 'b', 'c', 'd', 'e'])) { const r = work(order, ['a', 'b', 'c', 'd', 'e']); assert.deepEqual(r.list, ['a', 'b', 'c', 'd', 'e']); assert.ok(r.count <= 4); }
});
test('saving the same playlist again does nothing; a changed one is updated only when asked', async () => {
  const h = harness(), s = await h.connect(), first = await s.save(marked);
  const again = await s.save(marked); assert.equal(again.already, true); assert.equal(again.url, first.url); assert.equal(h.stored.length, 3);
  const changed = { ...marked, ids: [C, D, A] };
  await assert.rejects(s.save(changed), known('saved')); assert.equal(h.creates, 1);
  h.put('theirownone'); // added on YouTube by hand
  const updated = await s.save({ ...changed, mode: 'update' });
  assert.equal(h.creates, 1); assert.equal(updated.url, first.url); assert.equal(updated.updated, true);
  assert.deepEqual(h.stored, [C, D, A, 'theirownone']);
  h.start(); assert.deepEqual((await h.service.status({ mark: MARK })).saved.ids, [C, D, A], 'remembered after a restart');
  await h.service.save({ ...changed, name: 'Copy', mode: 'new' }); assert.equal(h.creates, 2);
});
test('an update changes the name and keeps a description written on YouTube', async () => {
  const h = harness(), s = await h.connect(); await s.save(marked);
  await s.save({ ...marked, name: 'Other name', privacy: 'public', mode: 'update' });
  assert.deepEqual(h.details, { title: 'Other name', description: 'Mine now' }); assert.equal(h.privacy, 'public'); assert.equal(h.edits, 0, 'the songs were right already');
});
test('an interrupted update continues where it stopped', async () => {
  let stop = false; const h = harness({ insert: () => (stop ? no(403, 'quotaExceeded') : null) }), s = await h.connect(); await s.save(marked);
  stop = true; await assert.rejects(s.save({ ...marked, ids: [D, A, B], mode: 'update' }), (e) => e.quota);
  assert.deepEqual(h.stored, [A, B, C], 'nothing is taken out before the new songs are in');
  stop = false; h.start(); assert.equal((await h.service.status()).unfinished.update, true); await h.service.resume(); assert.deepEqual(h.stored, [D, A, B]); assert.equal(h.creates, 1);
});
test('a playlist deleted on YouTube is reported, not silently made again', async () => {
  const h = harness(), s = await h.connect(); await s.save(marked); h.gone = true;
  await assert.rejects(s.save({ ...marked, ids: [A], mode: 'update' }), known('gone')); assert.equal(h.creates, 1);
  const { saved, unfinished } = await s.status({ mark: MARK }); assert.equal(saved, null); assert.equal(unfinished, null);
});
test('one refused video never blocks the rest, whatever reason YouTube gives', async () => {
  for (const [status, reason] of [[404, 'videoNotFound'], [403, 'forbidden'], [403, 'playlistItemsNotAccessible'], [400, 'failedPrecondition'], [400, 'somethingNew']]) {
    const h = harness({ insert: (_n, id) => (id === A ? no(status, reason) : null) }), r = await (await h.connect()).save(marked);
    assert.deepEqual(h.stored, [B, C], reason); assert.deepEqual(r.refused, [A]);
    assert.equal((await h.service.save(marked)).already, true, 'and it does not count as a change');
  }
});
test('when YouTube refuses everything, no song is dropped and the save can be continued', async () => {
  let shut = true; const h = harness({ insert: () => (shut ? no(403, 'forbidden') : null) }), s = await h.connect();
  await assert.rejects(s.save(marked), /refused/); assert.equal((await s.status()).unfinished.total, 3);
  shut = false; await s.resume(); assert.deepEqual(h.stored, plan.ids); assert.equal(h.creates, 1);
  const full = harness({ insert: (n) => (n === 2 ? no(403, 'playlistContainsMaximumNumberOfVideos') : null) }); await assert.rejects((await full.connect()).save(marked), /full/); assert.equal(full.inserts, 2);
  const empty = harness({ insert: () => no(404, 'videoNotFound') }), e = await empty.connect(); await assert.rejects(e.save(marked), /None of these videos/); assert.equal((await e.status()).unfinished, null);
});
test('a playlist that sorts itself, or a video that is already there, does not stop a save', async () => {
  const h = harness({ insert: (n) => (n === 1 ? no(400, 'manualSortRequired') : null) }); await (await h.connect()).save(marked); assert.deepEqual(h.stored, plan.ids);
  const d = harness({ insert: (n) => (n === 2 ? no(409, 'videoAlreadyInPlaylist') : null) }); await (await d.connect()).save(marked); assert.deepEqual(d.stored, [A, C]); assert.equal(d.inserts, 3);
});
test('a request to slow down is waited out', async () => {
  const h = harness({ insert: (n) => (n === 2 ? no(403, 'rateLimitExceeded') : null) }); await (await h.connect()).save(marked); assert.deepEqual(h.stored, plan.ids); assert.ok(h.waits.includes(2000));
});
test('a playlist whose creation was never confirmed is found again and filled', async () => {
  let there = []; const h = harness({ create: () => { throw new Error('cut off'); }, lists: () => there }), s = await h.connect();
  await assert.rejects(s.save(marked), known('uncertain'));
  const entry = (more) => ({ id: 'PLfound', snippet: { title: plan.name, description: 'Made with Playlist Studio', publishedAt: new Date().toISOString() }, contentDetails: { itemCount: 0 }, ...more });
  there = [entry({ id: 'PLfull', contentDetails: { itemCount: 9 } }), entry({ id: 'PLold', snippet: { ...entry().snippet, publishedAt: '2020-01-01T00:00:00Z' } })];
  await assert.rejects(s.resume(), known('uncertain'), 'neither a full nor an old one is taken for it');
  there.push(entry()); const r = await s.save({ ...marked, name: 'Renamed meanwhile' });
  assert.match(r.url, /PLfound/); assert.equal(h.creates, 1); assert.deepEqual(h.stored, plan.ids); assert.equal(h.details.title, 'Renamed meanwhile');
});
test('if it was never made, continuing makes it, once', async () => {
  let cut = true; const h = harness({ create: () => { if (cut) throw new Error('cut off'); return null; } }), s = await h.connect(); await assert.rejects(s.save(marked), known('uncertain'));
  const state = JSON.parse(h.saved); state.jobs.channel.started -= 130000; h.saved = JSON.stringify(state); h.start(); cut = false;
  await assert.rejects(h.service.resume(), known('absent')); await h.service.resume(); assert.deepEqual(h.stored, plan.ids); assert.equal(h.creates, 2);
});
test('being offline is noticed before anything is created', async () => {
  const h = harness(), s = await h.connect(); h.offline = true;
  await assert.rejects(s.save(marked), /could not be reached/); assert.equal((await s.status()).unfinished, null); assert.equal(h.creates, 0);
});
test('a save that was set aside is still known, so the half-made playlist is finished instead of copied', async () => {
  let stop = true; const h = harness({ insert: (n) => (stop && n === 2 ? no(403, 'quotaExceeded') : null) }), s = await h.connect(); await assert.rejects(s.save(marked));
  await s.abandon(); stop = false; await assert.rejects(s.save(marked), known('saved')); await s.save({ ...marked, mode: 'update' }); assert.deepEqual(h.stored, plan.ids); assert.equal(h.creates, 1);
});
test('saving on one channel does not lose the half-made playlist of another', async () => {
  let id = 'mine', stop = true; const h = harness({ channel: () => id, insert: (n) => (stop && n === 2 ? no(403, 'quotaExceeded') : null) }), s = await h.connect(); await assert.rejects(s.save(marked));
  stop = false; id = 'other'; await s.connect(); const kept = h.items; h.items = []; await s.save(marked); assert.equal(h.creates, 2, 'another channel gets its own');
  id = 'mine'; h.items = kept; await s.connect(); assert.equal((await s.status()).unfinished.done, 1);
});
test('what YouTube says about the account is removed after 30 days, and asked for again when online', async () => {
  const h = harness(), s = await h.connect(); await s.save(marked);
  const state = JSON.parse(h.saved); state.session.channel.at -= 31 * DAY; h.saved = JSON.stringify(state); h.start();
  assert.equal((await h.service.status()).channel, null); assert.ok(!h.saved.includes('My channel'), 'gone from the disk too');
  await h.service.search({ title: 'S', artist: 'A' }); assert.equal((await h.service.status()).channel, 'My channel');
});
test('a week after disconnecting nothing about that channel is left; before that, signing in again finds it', async () => {
  const h = harness(), s = await h.connect(); await s.save(marked); await s.disconnect(); await s.connect(); assert.ok((await s.status({ mark: MARK })).saved);
  await s.disconnect(); const state = JSON.parse(h.saved); state.left.channel -= 8 * DAY; assert.deepEqual(tidy(state).saved, {}); assert.deepEqual(tidy(state).left, {});
});
test('an unfinished save from an earlier version is carried over', async () => {
  const h = harness(), s = await h.connect(); h.put(A); const state = JSON.parse(h.saved);
  delete state.jobs; state.job = { print: 'x', name: 'Old', privacy: 'private', ids: [A, B], channel: 'channel', id: 'PLold', done: 1, complete: false, uncertain: false, check: false, skipped: [] };
  h.saved = JSON.stringify(state); h.start(); assert.equal((await h.service.status()).unfinished.name, 'Old'); await h.service.resume(); assert.deepEqual(h.stored, [A, B]); assert.equal(h.creates, 0);
});
test('YouTube not being switched on for the project is explained as the missing step', async () => {
  const h = harness({ channels: () => no(403, 'accessNotConfigured') }); await assert.rejects(h.connect(), (e) => e.off && /switched on/.test(e.message)); assert.equal((await h.service.status()).project, '123');
});
