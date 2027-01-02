import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { createServer } from '../server/server.js';
import { createSources } from '../server/sources.js';

const prepared = [], LATE_ID = '1'.repeat(8) + '-0000-0000-0000-000000000000', BAD_ID = '2'.repeat(8) + '-0000-0000-0000-000000000000';
let cleared = 0, stopped = 0, agreed, dir, server, callbacks = [], upstream;
const HOST = '127.0.0.1:8791', ORIGIN = 'http://' + HOST, KEY = 'a'.repeat(32);
before(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'studio-server-'));
  const artistPage = async (name, { titles, id }) => (name === 'Known' ? { name, titles, id } : null), albumCover = async (id) => (id === LATE_ID ? new Promise(() => {}) : id === BAD_ID ? Promise.reject(new Error('HTTP 500')) : Buffer.from('jpeg'));
  const sources = { agree: (yes) => { agreed = yes; }, artistPage, albumCover, similar: async () => ({ reached: true, lists: [] }), genres: async (artists) => artists.map(() => ({ genres: ['jazz'] })), spotifyUri: async () => null, clearCache: async () => { cleared++; }, prepare: async (songs) => { prepared.push(...songs); }, areas: async (songs) => songs.map(() => 'France'), artistPhoto: async (artist) => (artist === 'Known' ? { image: '/api/artist-image?x', source: 'commons' } : null), artistImage: async () => Buffer.from([0x89, 1]), stop: () => { stopped++; }, artwork: async (artist, title, uri, best) => (artist === 'Poor' ? (best ? null : Buffer.from('jpeg')) : artist === 'Slow' ? new Promise(() => {}) : artist === 'Boom' ? Promise.reject(new Error('secret path C:/x')) : null) };
  server = createServer({ dataDir: dir, sources, onCallback: (q) => (/state=mine/.test(q) ? callbacks.push(q) : false), fetch: (...a) => upstream(...a) });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
});
const lookups = (on, headers = {}) => call('/api/lookups' + (on ? '?on=1' : ''), { method: 'POST', headers: { Origin: ORIGIN, 'Content-Type': 'application/json', ...headers } });
after(async () => { server.close(); await fs.rm(dir, { recursive: true, force: true }); });
/** Raw requests, so Host, Origin and Sec-Fetch headers can be forged the way another site would. */
const call = (route, { method = 'GET', headers = {}, body } = {}) => new Promise((resolve, reject) => {
  const req = http.request({ port: server.address().port, host: '127.0.0.1', path: route, method, headers: { Host: HOST, ...headers } }, (res) => { let text = ''; res.on('data', (c) => (text += c)); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text })); });
  req.on('error', reject); req.end(body);
});
const askGenres = (body = { artists: [{ name: 'A', songs: ['B'] }] }, headers = {}) => call('/api/genres', { method: 'POST', headers: { Origin: ORIGIN, 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
const post = (body, headers = {}) => call('/api/lastfm', { method: 'POST', headers: { Origin: ORIGIN, 'Content-Type': 'application/json', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) });

test('serves the app with a strict policy and nothing else on disk', async () => {
  const page = await call('/');
  assert.equal(page.status, 200); assert.match(page.text, /<title>Playlist Studio/);
  const policy = page.headers['content-security-policy'];
  assert.match(policy, /default-src 'none'/); assert.ok(!/unsafe/.test(policy)); assert.match(policy, /frame-ancestors 'none'/); assert.match(policy, /require-trusted-types-for 'script'/);
  assert.match(policy, /connect-src 'self';/, 'in the desktop app the page itself cannot reach any other server');
  assert.equal(page.headers['x-content-type-options'], 'nosniff');
  assert.equal((await call('/src/core/compose.js')).status, 200);
  for (const route of ['/package.json', '/server/server.js', '/desktop/main.cjs', '/src/ui/../../package.json', '/src/ui/%2e%2e/%2e%2e/package.json', '/.data/lastfm.local.json']) assert.equal((await call(route)).status, 404, route);
});
test('other hosts, other sites and other methods are refused', async () => {
  assert.equal((await call('/', { headers: { Host: 'evil.example:8791' } })).status, 403);
  assert.equal((await call('/api/similar?artist=A&title=B', { headers: { 'Sec-Fetch-Site': 'cross-site' } })).status, 403);
  assert.equal((await call('/', { method: 'DELETE' })).status, 405);
  assert.equal((await call('/api/similar?artist=A&title=B')).status, 403, 'lookups start switched off');
  await lookups(true);
  assert.equal((await call('/api/similar?artist=A')).status, 400);
  assert.equal((await call('/api/similar?artist=A&title=B', { headers: { 'Sec-Fetch-Site': 'same-origin' } })).status, 200);
});
test('saved lookups can be deleted, but only by this app', async () => {
  assert.equal((await call('/api/lookups', { method: 'DELETE', headers: { Origin: 'https://evil.example', 'Content-Type': 'application/json' } })).status, 403);
  assert.equal((await call('/api/lookups', { method: 'DELETE', headers: { Origin: ORIGIN, 'Content-Type': 'application/json' } })).status, 200);
  assert.equal(cleared, 1);
  assert.equal((await call('/api/lookups', { method: 'POST', headers: { Origin: ORIGIN, 'Content-Type': 'application/json' } })).status, 200);
  assert.equal(stopped, 1); assert.equal(agreed, false);
  assert.equal((await askGenres()).status, 403, 'nothing is looked up while off');
  await call('/api/lookups?on=1', { method: 'POST', headers: { Origin: ORIGIN, 'Content-Type': 'application/json' } });
  assert.deepEqual(JSON.parse((await askGenres()).text), { answers: [{ genres: ['jazz'] }] });
  assert.equal((await askGenres(undefined, { Origin: 'https://evil.example' })).status, 403);
  for (const artists of [[], 'x', [{ name: 'A' }], [{ name: 'A', songs: [] }], [{ name: 'A', songs: [7] }], [{ name: 'x'.repeat(301), songs: ['B'] }], Array(51).fill({ name: 'A', songs: ['B'] })]) assert.equal((await askGenres({ artists })).status, 400);
});
test('a cover still under way is told apart from one that failed and from none', async () => {
  await lookups(true);
  const from = Date.now(), r = await call('/api/artwork?artist=Slow&title=B');
  assert.equal(r.status, 503); assert.equal(r.headers['content-type'], 'image/png'); assert.ok(Date.now() - from < 2500, 'and leaves its place to the next one soon');
  const began = Date.now(), album = await call('/api/album-cover?id=' + LATE_ID);
  assert.deepEqual([album.status, album.headers['content-type']], [503, 'image/png']); assert.ok(Date.now() - began < 2500);
  assert.equal((await call('/api/album-cover?id=' + BAD_ID)).status, 502, 'a failure is not "not yet"');
});
test('a big place can ask for a cover that is good enough to lead', async () => {
  await lookups(true);
  assert.equal((await call('/api/artwork?artist=Poor&title=B')).status, 200); assert.equal((await call('/api/artwork?artist=Poor&title=B&best=1')).status, 204);
});
test('failures do not reveal internals', async () => { await lookups(true); const r = await call('/api/artwork?artist=Boom&title=B'); assert.equal(r.status, 502); assert.ok(!/secret|C:/.test(r.text)); });
test('a list can be named in one go before its covers are asked for', async () => {
  const prepare = (body) => call('/api/prepare', { method: 'POST', headers: { Origin: ORIGIN, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  await lookups(true); prepared.length = 0;
  assert.equal((await prepare({ songs: [['A', 'B']] })).status, 204); assert.deepEqual(prepared, [['A', 'B']]);
  for (const songs of [null, [['A']], [['A', 7]], Array(51).fill(['A', 'B'])]) assert.equal((await prepare({ songs })).status, 400);
  await lookups(false); assert.equal((await prepare({ songs: [['A', 'B']] })).status, 403);
});
test('areas of artists are given only for songs, to this app, with lookups on', async () => {
  const areas = (body, headers) => call('/api/areas', { method: 'POST', headers: { Origin: ORIGIN, 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
  await lookups(true);
  assert.deepEqual(JSON.parse((await areas({ songs: [['A', 'B']] })).text), { areas: ['France'] });
  assert.equal((await areas({ songs: [['A']] })).status, 400); assert.equal((await areas({ songs: [['A', 'B']] }, { Origin: 'https://evil.example' })).status, 403);
  await lookups(false); assert.equal((await areas({ songs: [['A', 'B']] })).status, 403);
});
test('pictures: none is an empty answer, not an error, and only the two known sources can be asked for', async () => {
  await lookups(true);
  assert.equal((await call('/api/artwork?artist=A&title=B')).status, 204); assert.equal((await call('/api/artist-photo?artist=A&title=B')).status, 204);
  assert.deepEqual(JSON.parse((await call('/api/artist-photo?artist=Known&title=B')).text), { image: '/api/artist-image?x', source: 'commons' });
  const image = await call('/api/artist-image?artist=Known&title=B&from=commons'); assert.equal(image.status, 200); assert.equal(image.headers['content-type'], 'image/png');
  assert.equal((await call('/api/artist-image?artist=Known&title=B&from=elsewhere')).status, 400);
});
test('artist page: asked by songs or by an id, only after a yes, and nothing when nobody can tell who is meant', async () => {
  const id = '070d193a-845c-479f-980e-bef15710653e';
  await lookups(false);
  assert.equal((await call('/api/artist?artist=A&title=B')).status, 403); assert.equal((await call('/api/album-cover?id=' + id)).status, 403);
  await lookups(true);
  assert.deepEqual(JSON.parse((await call('/api/artist?artist=Known&title=B&title=C')).text), { name: 'Known', titles: ['B', 'C'], id: null });
  assert.deepEqual(JSON.parse((await call('/api/artist?artist=Known&id=' + id)).text), { name: 'Known', titles: [], id });
  assert.equal((await call('/api/artist?artist=A&title=B')).status, 204);
  const bad = ['artist=A', 'title=B', 'artist=A&id=x', 'artist=A' + '&title=B'.repeat(4), 'artist=A&title=' + 'x'.repeat(301)];
  for (const question of bad) assert.equal((await call('/api/artist?' + question)).status, 400, question);
  assert.equal((await call('/api/album-cover?id=' + id)).headers['content-type'], 'image/jpeg');
  assert.equal((await call('/api/album-cover?id=../x')).status, 400);
  assert.equal((await call('/api/artist-photo?artist=Known&id=' + id)).status, 200);
});
test('the sign-in return is passed on once and shows nothing sensitive', async () => { const r = await call('/callback?code=abc&state=mine', { headers: { 'Sec-Fetch-Site': 'cross-site' } }); assert.equal(r.status, 200); assert.ok(!/abc/.test(r.text)); assert.deepEqual(callbacks, ['?code=abc&state=mine']); });
test('a Last.fm key is checked, stored, never returned, and only accepted from this app', async () => {
  upstream = async () => { throw new Error('must not be contacted'); };
  assert.equal((await post({ key: KEY }, { Origin: 'https://evil.example' })).status, 403);
  assert.equal((await post({ key: KEY }, { 'Content-Type': 'text/plain' })).status, 403);
  assert.equal((await post({ key: 'short' })).status, 400);
  assert.equal((await post('x'.repeat(2000))).status, 413);
  assert.equal((await post('{')).status, 400);
  upstream = async () => reply({ tracks: {} });
  assert.equal((await post({ key: KEY })).status, 200);
  const state = await call('/api/lastfm'); assert.deepEqual(JSON.parse(state.text), { configured: true }); assert.ok(!state.text.includes(KEY));
  upstream = async () => reply({ error: 10 });
  assert.equal((await post({ key: 'b'.repeat(32) })).status, 400);
  assert.equal(JSON.parse(await fs.readFile(path.join(dir, 'lastfm.local.json'), 'utf8')).apiKey, KEY, 'a rejected key does not replace a working one');
  await call('/api/lastfm', { method: 'DELETE', headers: { Origin: ORIGIN, 'Content-Type': 'application/json' } });
  assert.deepEqual(JSON.parse((await call('/api/lastfm')).text), { configured: false });
});

const MBID = '11111111-2222-3333-4444-555555555555', reply = (data, status = 200) => new Response(JSON.stringify(data), { status });
test('lookups are cached, identify the app generically, and survive one source failing', async () => {
  const calls = [], cacheDir = path.join(dir, 'c1');
  const make = () => createSources({ cacheDir, pace: {}, loadLastfmKey: async () => KEY, fetch: async (url, options) => { calls.push(url); assert.ok(!/@|playlist-studio|froxyz/i.test(options.headers['User-Agent'])); if (url.includes('audioscrobbler')) return reply({}, 500); if (url.includes('acr-lookup')) return reply([{ recording_mbid: MBID, artist_mbids: [MBID], release_mbid: MBID }]); return reply(Array.from({ length: 9 }, (_, i) => ({ recording_name: 'S' + i, artist_credit_name: 'A', score: i }))); } });
  const first = await make().similar('A', 'B');
  assert.equal(first.reached, true); assert.equal(first.lists.length, 1); assert.equal(first.lists[0][0].title, 'S8');
  const before = calls.filter((u) => !u.includes('audioscrobbler')).length;
  await make().similar('A', 'B');
  assert.equal(calls.filter((u) => !u.includes('audioscrobbler')).length, before, 'a second start uses the saved answer');
});
test('being offline is reported and not remembered; rate limits pause a host', async () => {
  let online = false, count = 0;
  const s = createSources({ cacheDir: path.join(dir, 'c2'), pace: {}, fetch: async () => { count++; if (!online) throw new Error('offline'); return reply([]); } });
  assert.equal((await s.similar('A', 'B')).reached, false);
  online = true; assert.equal((await s.similar('A', 'B')).reached, true);
  count = 0;
  const limited = createSources({ cacheDir: path.join(dir, 'c3'), pace: {}, fetch: async () => { count++; return reply({}, 429); } });
  await assert.rejects(limited.spotifyUri('A', 'B')); await assert.rejects(limited.spotifyUri('C', 'D'));
  assert.equal(count, 1, 'no more requests are sent while a host asks us to wait');
});

test('turning lookups off gives up queued requests and writes nothing more', async () => {
  const cacheDir = path.join(dir, 'c4'); let asked = 0, release;
  const s = createSources({ cacheDir, pace: { 'labs.api.listenbrainz.org': 40 }, fetch: async (_url, { signal }) => { asked++; await new Promise((r) => { release = r; signal.addEventListener('abort', r); }); return new Response('[]'); } });
  const all = Promise.allSettled(Array.from({ length: 8 }, (_, i) => s.similar('Artist ' + i, 'Song' + i)));
  while (!asked) await new Promise((r) => setTimeout(r, 5));
  await s.clearCache(); release();
  assert.ok((await all).every((r) => r.status === 'rejected' || !r.value.reached));
  const soFar = asked; await new Promise((r) => setTimeout(r, 120));
  assert.equal(asked, soFar); assert.ok(asked < 8); await assert.rejects(fs.access(cacheDir));
});
test('a picture that arrives while the cache is emptied does not stay in it', async () => {
  const cacheDir = path.join(dir, 'c4b'), ID = '3'.repeat(8) + '-0000-0000-0000-000000000000', big = Buffer.alloc(1_500_000, 7);
  const s = createSources({ cacheDir, pace: {}, fetch: async () => new Response(big, { headers: { 'Content-Type': 'image/jpeg' } }) });
  for (const wait of [0, 2, 5, 10]) { const cover = s.albumCover(ID).catch(() => {}); await new Promise((r) => setTimeout(r, wait)); await s.clearCache(); await cover; await assert.rejects(fs.access(cacheDir), 'after ' + wait + ' ms'); }
});
test('while saved lookups are deleted nobody can ask for new ones, and a failure is not called a success', async () => {
  let done, fails = false; const asked = [];
  const own = createServer({ dataDir: dir, fetch: async () => { throw new Error('no network here'); }, sources: { agree() {}, stop() {}, genres: async () => { asked.push(1); return []; }, clearCache: () => (fails ? Promise.reject(new Error('EBUSY')) : new Promise((r) => { done = r; })) } });
  await new Promise((r) => own.listen(0, '127.0.0.1', r));
  const ask = (route, method, body) => new Promise((resolve, reject) => { const req = http.request({ port: own.address().port, host: '127.0.0.1', path: route, method, headers: { Host: HOST, Origin: ORIGIN, 'Content-Type': 'application/json' } }, (res) => { res.resume(); res.on('end', () => resolve(res.statusCode)); }); req.on('error', reject); req.end(body); });
  const genres = () => ask('/api/genres', 'POST', JSON.stringify({ artists: [{ name: 'A', songs: ['B'] }] }));
  try {
    await ask('/api/lookups?on=1', 'POST'); assert.equal(await genres(), 200);
    const deleting = ask('/api/lookups', 'DELETE'); while (!done) await new Promise((r) => setTimeout(r, 2));
    assert.equal(await genres(), 403); assert.equal(asked.length, 1); done(); assert.equal(await deleting, 200); assert.equal(await genres(), 200);
    fails = true; assert.equal(await ask('/api/lookups', 'DELETE'), 500); assert.equal(await genres(), 200, 'and lookups go on');
  } finally { own.close(); }
});
test('covers come from Spotify in one request for the whole list, and from the free archive only when asked', async () => {
  const cacheDir = path.join(dir, 'c8'), calls = [], ID = (i) => String(i).padStart(22, 'x'), picture = (text) => new Response(text, { headers: { 'Content-Type': 'image/jpeg' } });
  let host = 'https://image-cdn-ak.spotifycdn.com/';
  const s = createSources({ cacheDir, pace: {}, fetch: async (url, options) => {
    calls.push(url);
    if (url.includes('spotify-id-from-metadata')) return reply(JSON.parse(options.body).map((t) => ({ ...t, spotify_track_ids: t.track_name === 'Rare' ? [] : [ID(t.track_name)] })).reverse());
    if (url.includes('/oembed')) return reply({ thumbnail_url: host + new URL(url).searchParams.get('url').slice(-22) });
    if (url.includes('recording-search')) return reply([]);
    if (url.includes('/sparql')) return reply({ results: { bindings: [] } });
    if (url.includes('acr-lookup')) return reply(JSON.parse(options.body).map((_, index) => ({ index, recording_mbid: MBID, artist_mbids: [MBID], release_mbid: MBID })));
    return picture(url.includes('coverartarchive') ? 'archive' : url.slice(-22));
  } });
  const text = async (...song) => (await s.artwork(...song))?.toString();
  assert.deepEqual(await Promise.all(Array.from({ length: 20 }, (_, i) => text('A', String(i)))), Array.from({ length: 20 }, (_, i) => ID(i)), 'every song gets its own cover');
  assert.equal(calls.filter((u) => u.includes('spotify-id')).length, 1); assert.ok(!calls.some((u) => u.includes('coverartarchive')));
  await assert.rejects(fs.access(path.join(cacheDir, 'covers')), 'pictures from Spotify are not written to disk');
  const count = calls.length; await text('A', '3'); assert.equal(calls.length, count, 'a cover on show is not fetched again');
  await text('A', 'Known', 'spotify:track:' + ID(77)); assert.equal(calls.filter((u) => u.includes('spotify-id')).length, 1, 'a song that says which one it is needs no search');
  assert.equal(await text('A', 'Rare'), undefined); assert.equal((await s.archiveArtwork('A', 'Rare')).toString(), 'archive');
  host = 'https://spotifycdn.com.evil.example/'; assert.equal(await text('A', '99'), undefined); assert.ok(!calls.some((u) => u.includes('evil.example')), 'only pictures from Spotify itself');
});
test('a song with guests is found under all its artists, and never as another song', async () => {
  const cacheDir = path.join(dir, 'c10'), ID = 'g'.repeat(22), asked = [], FILED = new Set(['Mustard, Travis Scott|Parking Lot', 'Gunna, Burna Boy|wgft (feat. Burna Boy)', 'Simon & Garfunkel|America', 'Daft Punk, Pharrell Williams, Nile Rodgers|Get Lucky (feat. Pharrell Williams and Nile Rodgers)']);
  let names = 0;
  const s = createSources({ cacheDir, pace: {}, fetch: async (url, options) => {
    if (url.includes('recording-search')) { names++; return reply([['Parking Lot (Remix)', 'Mustard & Travis Scott'], ['Parking Lot', 'Mustardeers'], ['Parking Lots', 'Mustard'], ['Parking Lot', 'Mustard & Travis Scott'], ['Get Lucky', 'Daft Punk feat. Pharrell Williams & Nile Rodgers']].map(([recording_name, artist_credit_name]) => ({ recording_name, artist_credit_name, release_mbid: MBID }))); }
    const songs = JSON.parse(options.body); asked.push(...songs.map((x) => x.artist_name + '|' + x.track_name));
    return reply(songs.map((x) => ({ ...x, spotify_track_ids: FILED.has(x.artist_name + '|' + x.track_name) ? [ID] : [] })));
  } });
  assert.equal(await s.spotifyUri('Gunna', 'wgft (feat. Burna Boy)'), 'spotify:track:' + ID); assert.equal(await s.spotifyUri('Simon & Garfunkel', 'America'), 'spotify:track:' + ID); assert.equal(names, 0, 'the title already names the guest');
  assert.equal(await s.spotifyUri('Mustard', 'Parking Lot'), 'spotify:track:' + ID); assert.equal(names, 1);
  assert.equal(await s.spotifyUri('Daft Punk', 'Get Lucky'), 'spotify:track:' + ID, 'the title on Spotify may name the guests');
  assert.ok(!asked.some((x) => /Remix|Mustardeers|Lots/.test(x)), 'other versions, artists and titles are left alone');
  assert.equal(await s.spotifyUri('Mustard', 'Parking Lot - Live'), null, 'a live version is not swapped for the studio one');
});
test('a cover someone is looking at does not wait behind background lookups', async () => {
  const order = [], s = createSources({ cacheDir: path.join(dir, 'c9'), pace: { 'labs.api.listenbrainz.org': 60 }, fetch: async (url) => { order.push(url.includes('spotify-id') ? 'cover' : 'genre'); return reply([]); } });
  const genres = Promise.allSettled(Array.from({ length: 10 }, (_, i) => s.similar('Artist ' + i, 'Song')));
  await s.artwork('A', 'B'); assert.ok(order.indexOf('cover') < 4, order.join());
  s.stop(); await genres;
});
test('a sign-in the app did not start is turned away', async () => {
  assert.equal((await call('/callback?code=x&state=stranger')).status, 400);
});

test('in the desktop app, only its own window can use the local service', async () => {
  const secret = 'S'.repeat(43), guarded = createServer({ dataDir: dir, sources: {}, secret, onCallback: () => true });
  await new Promise((r) => guarded.listen(0, '127.0.0.1', r));
  const ask = (route, headers = {}) => new Promise((resolve, reject) => { http.get({ port: guarded.address().port, host: '127.0.0.1', path: route, headers: { Host: HOST, ...headers } }, (res) => { res.resume(); resolve(res.statusCode); }).on('error', reject); });
  assert.equal(await ask('/api/lastfm'), 403);
  assert.equal(await ask('/api/lastfm', { 'X-Studio-Secret': 'S'.repeat(42) }), 403);
  assert.equal(await ask('/api/lastfm', { 'X-Studio-Secret': secret }), 200);
  assert.equal(await ask('/'), 200);
  guarded.close();
});
test('endless or odd answers are dropped instead of filling memory', async () => {
  const flood = () => new Response(new ReadableStream({ pull(c) { c.enqueue(new Uint8Array(1_000_000)); } }));
  const s = createSources({ cacheDir: path.join(dir, 'c5'), pace: {}, fetch: async () => flood() });
  await assert.rejects(s.search('A'));
  const odd = createSources({ cacheDir: path.join(dir, 'c6'), pace: {}, fetch: async (url) => (url.includes('acr-lookup') ? reply([{ recording_mbid: MBID, artist_mbids: ['../../x'] }]) : reply([{ recording_name: 'x'.repeat(9000), artist_credit_name: 'A', score: 2 }, { recording_name: 'Fine', artist_credit_name: 'A', score: 1 }, { recording_name: 7, artist_credit_name: {}, score: 3 }, ...Array.from({ length: 9 }, (_, i) => ({ recording_name: 'T' + i, artist_credit_name: 'A', score: 0 }))])) });
  assert.equal((await odd.similar('A', 'B')).lists[0][0].title, 'Fine');
});
test('requests already waiting stop when a service asks us to slow down', async () => {
  let count = 0;
  const s = createSources({ cacheDir: path.join(dir, 'c7'), pace: { 'labs.api.listenbrainz.org': 20 }, fetch: async () => { count++; return reply({}, 429); } });
  await Promise.allSettled(Array.from({ length: 5 }, (_, i) => s.similar('A' + i, 'T')));
  assert.equal(count, 1);
});
test('song search needs lookups on, refuses bad input, and leaves no trace of what was typed', async () => {
  const cache = await fs.mkdtemp(path.join(os.tmpdir(), 'studio-search-')), asked = [];
  const sources = createSources({ cacheDir: cache, pace: {}, fetch: async (url) => { asked.push(url); return Response.json([{ recording_name: 'Yellow (Coldplay)', artist_credit_name: 'Tribute' }, { recording_name: 'Yellow', artist_credit_name: 'Coldplay', release_name: 'Parachutes' }, { recording_name: 5 }]); } });
  assert.deepEqual((await sources.search('yellow coldplay', 'typed')).map((t) => t.artist), ['Coldplay', 'Tribute']); assert.equal(asked.length, 3, 'one question to each of the two services, and one about who is listened to'); assert.deepEqual(await fs.readdir(cache), []);
  await fs.rm(cache, { recursive: true });
  await call('/api/lookups', { method: 'POST', headers: { Origin: ORIGIN, 'Content-Type': 'application/json' } }); assert.equal((await call('/api/search?q=a')).status, 403);
  await lookups(true); assert.equal((await call('/api/search')).status, 400); assert.equal((await call('/api/search?q=' + 'a'.repeat(151))).status, 400);
});
