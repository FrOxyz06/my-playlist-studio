import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { createSpotify } from '../src/ui/spotify.js';
import { A, B, C, harness, no, plan } from './youtube-stand-in.js';

// The service is the truth: a playlist can change there, answers get lost, and people have more than one account.
const D = 'ddddddddddd', MARK = 'playlist-one', marked = { ...plan, mark: MARK }, known = (what) => (e) => e.known === what;
const saved = async (options) => { const h = harness(options), s = await h.connect(); await s.save(marked); return { h, s }; };

test('YouTube: a visibility that never arrived is sent again, also after the save was set aside', async () => {
  let cut = false; const { h, s } = await saved({ describe: () => { if (cut) throw new Error('cut off'); return null; } });
  cut = true; await assert.rejects(s.save({ ...marked, privacy: 'private', mode: 'update' })); await s.abandon(); cut = false;
  assert.equal((await s.status({ mark: MARK })).saved.privacy, 'unlisted', 'only what YouTube confirmed');
  const r = await s.save({ ...marked, privacy: 'private', mode: 'update' }); assert.equal(h.privacy, 'private'); assert.equal(r.privacy, 'private'); assert.equal(r.already, false);
});
test('YouTube: songs taken out there are noticed, and can be put back', async () => {
  const { h, s } = await saved(); h.items = h.items.slice(0, 1);
  await assert.rejects(s.save({ ...marked, mode: 'update' }), (e) => e.known === 'changed' && e.changes.removed === 2 && e.changes.added === 0); assert.deepEqual(h.stored, [A], 'nothing happens before the answer');
  await s.save({ ...marked, mode: 'update', theirs: 'replace' }); assert.deepEqual(h.stored, plan.ids);
});
test('YouTube: keeping what was changed there adds only what is new here, now and next time', async () => {
  const { h, s } = await saved(); h.items = h.items.filter((x) => x.video !== B).reverse(); h.put('theirownone', 0); h.details.title = 'Theirs';
  const next = { ...marked, ids: [A, B, C, D], mode: 'update' };
  await assert.rejects(s.save(next), (e) => known('changed')(e) && e.changes.added === 1 && e.changes.removed === 1 && e.changes.moved && e.changes.name === 'Theirs');
  const r = await s.save({ ...next, theirs: 'keep' }); assert.deepEqual(h.stored, ['theirownone', C, D, A]); assert.equal(h.details.title, 'Theirs'); assert.equal(r.name, 'Theirs');
  assert.equal((await s.save({ ...next, name: 'Theirs' })).already, true, 'and it is not asked again');
});
test('YouTube: a visibility changed there is not put back by a new name', async () => {
  const { h, s } = await saved(); h.privacy = 'private';
  await assert.rejects(s.save({ ...marked, name: 'New', mode: 'update' }), (e) => known('changed')(e) && e.changes.privacy === 'private');
  await s.save({ ...marked, name: 'New', mode: 'update', theirs: 'keep' }); assert.equal(h.privacy, 'private'); assert.equal(h.details.title, 'New');
});
test('YouTube: one “not found” forgets nothing; a playlist that stays away is asked about and still remembered', async () => {
  let misses = 1; const { h, s } = await saved({ read: () => (misses-- > 0 ? no(404, 'playlistNotFound') : null) });
  await s.save({ ...marked, ids: [A, B, C, D], mode: 'update' }); assert.deepEqual(h.stored, [A, B, C, D]);
  h.gone = true; await assert.rejects(s.save({ ...marked, mode: 'update' }), known('gone')); h.gone = false;
  await assert.rejects(s.save({ ...marked, name: 'Other' }), known('saved')); assert.equal(h.creates, 1);
});
test('YouTube: a song whose answer was lost counts as ours, so it can be taken out again', async () => {
  const h = harness({ insert: (n) => (n === 2 ? { after: true } : null) }), s = await h.connect(); await assert.rejects(s.save(marked)); h.start(); await h.service.resume(); assert.deepEqual(h.stored, plan.ids);
  await h.service.save({ ...marked, ids: [A, C], mode: 'update' }); assert.deepEqual(h.stored, [A, C]);
});
test('YouTube: refused songs are still listed the next time, and “already there” is only said after a look', async () => {
  const h = harness({ insert: (_n, id) => (id === B ? no(403, 'forbidden') : null) }), s = await h.connect(); await s.save(marked); const reads = h.reads;
  const r = await s.save(marked); assert.equal(r.already, true); assert.deepEqual(r.refused, [B]); assert.equal(r.count, 2); assert.ok(h.reads > reads);
  h.gone = true; await assert.rejects(s.save(marked), known('gone'));
});
test('YouTube: setting an unconfirmed playlist aside does not forget it', async () => {
  let cut = true, there = []; const h = harness({ create: () => { if (cut) throw new Error('cut off'); return null; }, lists: () => there }), s = await h.connect();
  await assert.rejects(s.save(marked), known('uncertain')); await s.abandon(); cut = false;
  await assert.rejects(s.save(marked), known('uncertain')); assert.equal(h.creates, 1);
  there = [{ id: 'PLfound', snippet: { title: plan.name, description: 'Made with Playlist Studio', publishedAt: new Date().toISOString() }, contentDetails: { itemCount: 0 } }]; h.details.title = plan.name; h.privacy = plan.privacy;
  assert.match((await s.save(marked)).url, /PLfound/); assert.equal(h.creates, 1); assert.deepEqual(h.stored, plan.ids);
});
test('YouTube: replacing the key ends the old sign-in at Google', async () => {
  const { h, s } = await saved(); await s.configure({ installed: { client_id: '9-x.apps.googleusercontent.com', client_secret: 'other' } });
  assert.ok(h.calls.some((c) => c.url.endsWith('/revoke'))); assert.ok(JSON.parse(h.saved).left.channel);
});

// Spotify, from the page's side.
const uri = (n) => 'spotify:track:' + String(n).padStart(22, '0');
beforeEach(() => { const data = new Map(); globalThis.localStorage = { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, String(v)), removeItem: (k) => data.delete(k) }; });
/** A tiny Spotify behind the desktop bridge. `fail(action, value)` may name an error; `after` means it was done all the same. */
function world() {
  const w = { me: 'anna', lists: {}, made: 0, fail: () => null, canRead: true, sent: {}, waits: [] };
  const status = () => ({ connected: true, profile: { id: w.me, display_name: w.me }, clientId: 'x', canSave: true, canPublish: true, canRead: w.canRead });
  const act = {
    loadProfile: () => ({ id: w.me }),
    create: ({ name, isPublic }) => { const id = 'P' + ++w.made; w.lists[id] = { owner: w.me, name, privacy: isPublic ? 'public' : 'private', uris: [] }; return { id, name, privacy: w.lists[id].privacy }; },
    rename: ({ id, name, isPublic }) => { Object.assign(w.lists[id], { name, privacy: isPublic ? 'public' : 'private' }); return { name, privacy: w.lists[id].privacy }; },
    look: ({ id }) => { const l = w.lists[id]; return l && !l.gone ? { name: l.name, privacy: l.privacy, version: act.version({ id }), uris: [...l.uris] } : null; },
    version: ({ id }) => JSON.stringify([w.lists[id], w.touched]), // any change makes a new one
    lookFor: ({ name }) => Object.entries(w.lists).filter(([, l]) => l.owner === w.me && l.name === name).map(([id, l]) => ({ id, empty: !l.uris.length, ours: l.ours === undefined ? true : l.ours })),
    fill: ({ id, uris, first }) => { w.lists[id].uris = first ? [...uris] : [...w.lists[id].uris, ...uris]; },
  };
  w.api = createSpotify({ wait: async (ms) => { w.waits.push(ms); }, desktop: { onSpotifyReturn() {}, spotify: async (action, value) => {
    w.before?.(action, value); const bad = w.fail(action, value); let result = null; if (!bad || bad.after) result = act[action](value);
    return bad ? { ok: false, error: 'boom', code: bad.code, ambiguous: !bad.code, status: status() } : { ok: true, value: result, status: status() };
  } } });
  let job = null;
  w.as = async (id) => { w.me = id; await w.api.loadProfile(); };
  w.save = (more) => w.api.save({ name: 'Mix', uris: [uri(1), uri(2)], job, onJob: async (j) => { job = j; }, sent: w.sent, onSent: async (s) => { w.sent = s; }, ...more });
  return w;
}
test('Spotify: every account keeps its own playlist, also after going back and forth', async () => {
  const w = world(); await w.save(); await w.as('ben'); await w.save(); await w.as('anna');
  assert.equal((await w.save()).url.slice(-2), 'P1'); assert.equal(w.made, 2); assert.doesNotMatch(JSON.stringify(w.sent), /anna|ben/, 'and nothing says whose it was');
});
test('Spotify: a change made there is asked about before any update, finished or not', async () => {
  const w = world(); await w.save(); w.lists.P1.uris.push(uri(9));
  await assert.rejects(w.save({ uris: [uri(1), uri(3)], mode: 'update' }), (e) => known('changed')(e) && e.changes.added === 1); assert.equal(w.lists.P1.uris.length, 3);
  await w.save({ uris: [uri(1), uri(3)], mode: 'update', theirs: 'keep' }); assert.deepEqual(w.lists.P1.uris, [uri(1), uri(3), uri(9)]);
  w.fail = (a) => (a === 'fill' ? {} : null); await assert.rejects(w.save({ uris: [uri(1)], mode: 'update' })); w.fail = () => null; w.lists.P1.uris.push(uri(8));
  await assert.rejects(w.save({ uris: [uri(1)] }), known('changed')); assert.ok(w.lists.P1.uris.includes(uri(8)));
  await w.save({ uris: [uri(1)], theirs: 'replace' }); assert.deepEqual(w.lists.P1.uris, [uri(1)]);
});
test('Spotify: emptied there, an update puts the songs back when asked to', async () => {
  const w = world(); await w.save(); w.lists.P1.uris = []; await assert.rejects(w.save({ mode: 'update' }), known('changed'));
  await w.save({ mode: 'update', theirs: 'replace' }); assert.deepEqual(w.lists.P1.uris, [uri(1), uri(2)]);
});
test('Spotify: a lost answer in the middle is not taken for a change by the person', async () => {
  const w = world(), uris = Array.from({ length: 250 }, (_, i) => uri(i)); let n = 0; w.fail = (a) => (a === 'fill' && ++n === 2 ? { after: true } : null);
  await assert.rejects(w.save({ uris })); await w.save({ uris }); assert.deepEqual(w.lists.P1.uris, uris); assert.equal(w.made, 1);
});
test('Spotify: a copy that was never confirmed is looked for, and the finished playlist stays known', async () => {
  const w = world(); await w.save(); w.fail = (a) => (a === 'create' ? {} : null); await assert.rejects(w.save({ mode: 'new' }), known('uncertain')); w.fail = () => null;
  assert.equal((await w.save({ mode: 'update' })).url.slice(-2), 'P1'); assert.equal(w.made, 1);
  const x = world(); x.fail = (a) => (a === 'create' ? { after: true } : null); await assert.rejects(x.save(), known('uncertain')); x.fail = () => null; await x.save(); assert.equal(x.made, 1); assert.equal(x.lists.P1.uris.length, 2);
});
test('Spotify: a playlist deleted there is asked about, not filled unseen', async () => {
  const w = world(); await w.save(); w.lists.P1.gone = true; await assert.rejects(w.save({ uris: [uri(4)], mode: 'update' }), known('gone')); assert.deepEqual(w.lists.P1.uris, [uri(1), uri(2)]);
  w.lists.P1.gone = false; await w.save({ uris: [uri(4)], mode: 'update' }); assert.equal(w.made, 1);
});
test('Spotify: without permission to look, nothing is changed', async () => {
  const w = world(); await w.save(); w.canRead = false; await w.as('anna'); await assert.rejects(w.save({ uris: [uri(4)], mode: 'update' }), known('permission')); assert.deepEqual(w.lists.P1.uris, [uri(1), uri(2)]);
});
test('Spotify: a save from before accounts were kept apart is carried over', async () => {
  const w = world(); w.lists.P7 = { owner: 'anna', name: 'Mix', privacy: 'private', uris: [uri(1), uri(2)] };
  w.sent = { spotify: { print: JSON.stringify(['anna', 'Mix', false, [uri(1), uri(2)]]), id: 'P7', complete: true } };
  assert.equal((await w.save({ uris: [uri(1)], mode: 'update' })).url.slice(-2), 'P7'); assert.doesNotMatch(JSON.stringify(w.sent), /anna/); assert.equal(w.made, 0);
});
test('Spotify: songs kept once are not taken out by the next update', async () => {
  const w = world(); await w.save(); w.lists.P1.uris.push(uri(9)); await w.save({ mode: 'update', theirs: 'keep' });
  const r = await w.save({ uris: [uri(1)], mode: 'update' }); assert.deepEqual(w.lists.P1.uris, [uri(1), uri(9)]); assert.equal(r.stay, 0);
});
test('Spotify: a rewrite that was cut off puts back what it had cut, also before a new playlist is made', async () => {
  const app = Array.from({ length: 120 }, (_, i) => uri(i)), theirs = Array.from({ length: 30 }, (_, i) => uri(500 + i));
  for (const mode of ['update', 'new']) {
    const w = world(); await w.save({ uris: app }); w.lists.P1.uris.unshift(...theirs); let n = 0; w.fail = (a) => (a === 'fill' && ++n === 2 ? {} : null);
    await assert.rejects(w.save({ uris: app.slice(1), mode: 'update', theirs: 'keep' })); assert.equal(w.lists.P1.uris.length, 100);
    w.fail = () => null; w.lists.P1.name = 'Theirs';
    if (mode === 'update') await assert.rejects(w.save({ uris: [...app.slice(1, 60)], mode }), (e) => e.changes.loses === 30); w.lists.P1.name = 'Mix'; await w.save({ uris: app.slice(1), mode }); assert.deepEqual(w.lists.P1.uris, [...theirs, ...app.slice(1)]);
  }
});
test('Keep and Replace are for one save only: a Replace that was cut off asks again', async () => {
  let full = false; const { h, s } = await saved({ insert: () => (full ? no(403, 'quotaExceeded') : null) }); h.put('theirownone'); h.items = h.items.filter((x) => x.video !== B); full = true;
  await assert.rejects(s.save({ ...marked, mode: 'update', theirs: 'replace' })); full = false; h.put('another_one');
  await assert.rejects(s.resume(), (e) => known('changed')(e) && e.changes.added === 2 && e.changes.removed === 1);
  await s.resume({ theirs: 'keep' }); assert.deepEqual(h.stored, [A, C, 'theirownone', 'another_one']);
});
test('an answer only counts for what was shown', async () => {
  const w = world(); await w.save(); w.lists.P1.uris.push(uri(8)); let shown; await assert.rejects(w.save({ mode: 'update' }), (e) => { shown = e.shown; return e.known === 'changed'; });
  w.lists.P1.uris.push(uri(9)); await assert.rejects(w.save({ mode: 'update', theirs: 'replace', shown }), (e) => e.known === 'changed' && e.changes.added === 2); assert.equal(w.lists.P1.uris.length, 4);
});
test('YouTube: a lost answer and a list that is still behind do not add a song twice', async () => {
  let behind = 0; const h = harness({ insert: (n) => (n === 2 ? { after: true } : null), read: () => (behind-- > 0
    ? { ok: true, status: 200, json: async () => ({ items: h.items.filter((x) => x.video !== B).map((x) => ({ id: x.id, contentDetails: { videoId: x.video } })) }) } : null) }), s = await h.connect();
  await assert.rejects(s.save(marked)); behind = 2; await s.resume(); assert.deepEqual(h.stored, plan.ids);
});
test('Spotify: an unconfirmed playlist is only taken when it is certainly ours; otherwise the person decides', async () => {
  for (const [ours, uris] of [[false, []], [null, []], [true, [uri(7)]]]) {
    const w = world(); w.fail = (a) => (a === 'create' ? {} : null); await assert.rejects(w.save(), known('uncertain')); w.fail = () => null;
    w.lists.PX = { owner: 'anna', name: 'Mix', privacy: 'private', uris: [...uris], ours };
    await assert.rejects(w.save(), (e) => known('uncertain')(e) && !!e.url === (ours !== false)); assert.equal(w.made, 0);
    await w.save({ mode: 'new' }); assert.equal(w.made, 1); assert.deepEqual(w.lists.PX.uris, uris);
  }
});
test('Spotify: without permission to look, a yes to a new playlist is enough', async () => {
  const w = world(); w.canRead = false; await w.as('anna'); w.fail = (a) => (a === 'create' ? {} : null); await assert.rejects(w.save(), known('uncertain')); w.fail = () => null;
  await assert.rejects(w.save(), known('permission')); await w.save({ mode: 'new' }); assert.equal(w.made, 1);
});
test('Spotify: a song added there while a save is under way is noticed before the list is replaced', async () => {
  const w = world(); await w.save(); let once = 1;
  w.before = (a) => { if (a === 'version' && once-- > 0) w.lists.P1.uris.push(uri(9)); };
  await assert.rejects(w.save({ name: 'New', uris: [uri(1), uri(3)], mode: 'update' }), (e) => known('changed')(e) && e.changes.added === 1);
  assert.deepEqual(w.lists.P1.uris, [uri(1), uri(2), uri(9)]); assert.equal(w.lists.P1.name, 'Mix', 'the name comes after the songs');
  w.before = (a) => { if (a === 'version') w.touched = 1; }; // a change that is not about the songs only means another look
  await w.save({ name: 'New', uris: [uri(1), uri(3)], mode: 'update', theirs: 'keep' }); assert.deepEqual(w.lists.P1.uris, [uri(1), uri(3), uri(9)]); assert.equal(w.lists.P1.name, 'New');
});
test('Spotify: an empty playlist is added to, never replaced', async () => {
  const w = world(); w.before = (a) => { if (a === 'fill' && w.lists.P1.uris.length === 0) w.lists.P1.uris.push(uri(9)); };
  await w.save(); assert.deepEqual(w.lists.P1.uris, [uri(9), uri(1), uri(2)]);
});
test('Spotify: of two copies the app drops only its own, also when the answer was lost and more changed', async () => {
  const w = world(), next = { uris: [uri(2), uri(3)], mode: 'update' }; await w.save({ uris: [uri(1), uri(2), uri(3)] }); w.lists.P1.uris.push(uri(1));
  w.fail = (a) => (a === 'fill' ? { after: true } : null); await assert.rejects(w.save({ ...next, theirs: 'keep' })); w.fail = () => null;
  assert.deepEqual(w.lists.P1.uris, [uri(2), uri(3), uri(1)]); w.lists.P1.uris.unshift(uri(9));
  await assert.rejects(w.save(next), known('changed')); await w.save({ ...next, theirs: 'keep' }); assert.deepEqual(w.lists.P1.uris, [uri(9), uri(2), uri(3), uri(1)]);
});
test('a copy put at the end is one song added, not another order', async () => {
  const w = world(); await w.save(); w.lists.P1.uris.push(uri(1));
  await assert.rejects(w.save({ mode: 'update' }), (e) => e.changes.added === 1 && e.changes.moved === false && e.changes.loses === 1);
});
test('Keep is not offered when it would leave nothing', async () => {
  const w = world(); await w.save(); w.lists.P1.uris = [];
  await assert.rejects(w.save({ mode: 'update' }), (e) => e.changes.empty === true && e.changes.removed === 2 && e.changes.loses === 0);
});
test('a public playlist that becomes private does so before any song goes in; the other way round comes last', async () => {
  const w = world(), order = []; await w.save({ isPublic: true }); w.before = (a) => { if (a === 'rename' || a === 'fill') order.push(a + ' ' + w.lists.P1.privacy + ' ' + w.lists.P1.name); };
  await w.save({ name: 'New', uris: [uri(1), uri(3)], mode: 'update' }); assert.deepEqual(order, ['rename public Mix', 'fill private Mix', 'rename private Mix']); assert.equal(w.lists.P1.name, 'New');
  order.length = 0; await w.save({ name: 'New', isPublic: true, uris: [uri(1), uri(4)], mode: 'update' }); assert.deepEqual(order, ['fill private New', 'rename private New']); assert.equal(w.lists.P1.privacy, 'public');
  order.length = 0; await w.save({ name: 'Last', uris: [uri(1), uri(4)], mode: 'update' }); assert.equal(order.length, 1, 'one request is enough without new songs');
  let seen; const { h, s } = await saved({ insert: (n) => { if (n === 4) seen = h.privacy; return n === 4 ? no(403, 'quotaExceeded') : null; } }); // unlisted so far
  await assert.rejects(s.save({ ...marked, name: 'New', privacy: 'private', ids: [A, B, C, D], mode: 'update' })); assert.equal(seen, 'private'); assert.equal(h.details.title, plan.name);
  await s.resume(); assert.deepEqual([h.privacy, h.details.title, h.stored], ['private', 'New', [A, B, C, D]]);
});
