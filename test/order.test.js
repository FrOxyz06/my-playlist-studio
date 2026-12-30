import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lookup, mbid, picture, rows, sources, spotifyId } from './stand-ins.js';

/* Wikidata answers one question at a time, and the covers someone is looking at go before everything else. */

const A = mbid(1), sleep = (ms) => new Promise((r) => setTimeout(r, ms)), songs = Array.from({ length: 6 }, (_, i) => ['Artist ' + i, 'Song ' + i]);
const kind = (q) => (q.includes('?born') ? 'records' : /P2397/.test(q) ? 'facts' : q.includes('(?artist ?title)') ? 'performers' : 'albums');
/** Every service with a little delay. `wikidata` may answer in its place. Says which questions Wikidata got, and how many at once. */
function world({ wikidata = () => null, listens = () => null } = {}) {
  const asked = [], seen = { most: 0 };
  let now = 0;
  const made = sources(async (call) => {
    const { host, path: p, query, body } = call, id = query.get('url')?.split('/').pop();
    if (host.startsWith('labs.')) return listens(call) ?? (p.includes('acr-lookup') ? lookup(body, Object.fromEntries(songs.map(([a, t], i) => [a + '|' + t, { artist: mbid(10 + i), release: 'Else' }]))) : []);
    if (p === '/oembed') return { title: 'The Record', thumbnail_url: 'https://image-cdn-ak.spotifycdn.com/image/' + id };
    if (p !== '/sparql') return host.startsWith('image') ? picture(p.split('/').pop()) : [];
    const text = query.get('query'), what = kind(text);
    asked.push(what); seen.most = Math.max(seen.most, ++now);
    // The answer is only over when its last byte is here.
    const over = new Response(new ReadableStream({ async start(c) {
      await sleep(40);
      const found = await wikidata(what, asked) || rows(what !== 'records' ? [] : [...text.matchAll(/\((\d+) "[^"]*"@en "[^"]*"@en\)/g)].map(([, n]) => (
        { n, mb: A, r: 'Q1', name: 'The Record', date: '1980-01-01', born: '1980-01-01', id: spotifyId('record') })));
      now--; c.enqueue(new Uint8Array(await found.arrayBuffer())); c.close();
    } }));
    const refused = wikidata(what, asked, true);
    if (refused) { now--; return refused; }
    return over;
  });
  return { ...made, asked, seen };
}

test('covers, faces and genres at the same moment, background first: the records of the covers are asked for first, one question at a time', async () => {
  const { s, asked, seen } = world(), artists = songs.map(([name, title]) => ({ name, songs: [title] }));
  const all = [s.genres(artists), ...songs.map(([a, t]) => s.artistPhoto(a, t).catch(() => null)), s.areas(songs)];
  await sleep(5);
  const covers = [s.prepare(songs), ...songs.map(([a, t]) => s.artwork(a, t))];
  assert.equal(String(await covers[1]), spotifyId('record'));
  await Promise.all([...covers, ...all]);
  assert.equal(asked[0], 'records', asked.join()); assert.ok(asked.length > 2, 'the others had their turn');
  assert.equal(seen.most, 1);
});
test('the background waits while covers have questions left, and an open page goes before faces', async () => {
  const { s, asked, seen } = world({ listens: ({ path: p }) => (p.includes('acr-lookup') ? [] : null) });
  const first = s.artwork('Artist 0', 'Song 0');
  await sleep(80); // now that question is under way
  const later = [s.genres([{ name: 'Artist 1', songs: ['Song 1'] }]), s.artistPhoto('Artist 2', 'Song 2').catch(() => null)];
  await sleep(1);
  later.push(s.artwork('Artist 3', 'Song 3'));
  await Promise.all([first, ...later]);
  assert.deepEqual(asked.slice(0, 2), ['records', 'records'], asked.join()); assert.equal(seen.most, 1);
});
test('a short "slow down" from Wikidata does not cost a page its records', async () => {
  const { s, asked } = world({ listens: () => new Promise(() => {}),
    wikidata: (what, so, early) => early && so.length === 1 && new Response('', { status: 429, headers: { 'Retry-After': '1' } }) });
  assert.equal(String(await s.artwork(...songs[0])), spotifyId('record'));
  assert.deepEqual(asked, ['records', 'records']);
});
test('preparing a page asks for the albums of artists only when the record is not known', async () => {
  const slow = world({ wikidata: (what, _so, early) => (!early && what === 'records' ? sleep(1700) : null) });
  await slow.s.prepare(songs);
  assert.deepEqual(slow.asked, ['records']);
  const none = world({ wikidata: (what, _so, early) => !early && what === 'records' && rows([]) });
  await none.s.prepare(songs);
  assert.deepEqual(none.asked, ['records', 'albums']);
});
test('a cover that is not kept for good is still there a moment later', async () => {
  const { s, calls } = world({ wikidata: (_what, _so, early) => early && new Response('{}', { status: 500 }),
    listens: ({ path: p, body }) => (p.includes('spotify-id') ? body.map((q) => ({ ...q, spotify_track_ids: [spotifyId('any')] })) : []) });
  assert.equal(String(await s.artwork('Artist 0', 'Song 0')), spotifyId('any'));
  const before = calls.length;
  await s.artwork('Artist 0', 'Song 0'); assert.equal(calls.length, before, 'a page that asks again at once costs nothing');
  s.stop(); await s.artwork('Artist 0', 'Song 0'); assert.ok(calls.length > before);
});
