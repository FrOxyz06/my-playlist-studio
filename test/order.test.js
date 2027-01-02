import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lookup, mbid, picture, rows, sources, spotifyId } from './stand-ins.js';

/* Wikidata answers one question at a time, and the covers someone is looking at go before everything else. */

const A = mbid(1), sleep = (ms) => new Promise((r) => setTimeout(r, ms)), songs = Array.from({ length: 6 }, (_, i) => ['Artist ' + i, 'Song ' + i]);
const kind = (q) => (/P463/.test(q) ? 'alike' : /P436 [?]group. [?]r wdt:P577/.test(q) ? 'list' : q.includes('?born') ? 'records' : /P2397/.test(q) ? 'facts' : q.includes('(?artist ?title)') ? 'performers' : 'albums');
/** Every service with a little delay. `wikidata` may answer in its place. Says which questions Wikidata got, and how many at once. */
function world({ wikidata = () => null, listens = () => null } = {}) {
  const asked = [], seen = { most: 0 };
  let now = 0;
  const made = sources(async (call) => {
    const { host, path: p, query, body } = call, id = query.get('url')?.split('/').pop();
    if (p.includes('similar-artists')) return [1, 2, 3].map((n) => ({ artist_mbid: mbid(20 + n), name: 'Near ' + n, score: 100, type: n === 3 ? 'Person' : 'Group' }));
    if (host === 'api.listenbrainz.org') return query.get('artist_mbids').split(',').map((mb) => ({ artist_mbid: mb, type: mb === mbid(23) ? 'Person' : 'Group', tag: { artist: [{ tag: 'dub', genre_mbid: 'x', count: 2 }] } }));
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
  assert.equal(asked[0], 'records', asked.join()); assert.ok(asked.includes('facts'), 'the others had their turn');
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
const paused = () => new Response('', { status: 429, headers: { 'Retry-After': '20' } });
test('while Wikidata rests, a page still names similar artists, by the genres ListenBrainz knows, and no member of a band', async () => {
  const { s, asked } = world({ wikidata: (_what, _so, early) => early && paused() });
  const began = Date.now(); let page;
  do page = await s.artistPage('Artist 0', { titles: ['Song 0'] }); while (!page.similar && Date.now() - began < 5000);
  assert.deepEqual(page.similar?.map((a) => a.name), ['Near 1', 'Near 2']); assert.equal(asked.length, 1, 'and it is left alone');
});
test('a cover found while Wikidata rests is remembered when it is the album’s own', async () => {
  const listens = ({ path: p, body }) => (p.includes('spotify-id') ? body.map((q) => ({ ...q, spotify_track_ids: q.release_name ? [spotifyId('own')] : [spotifyId('any'), spotifyId('own')] })) : null);
  const first = world({ listens, wikidata: (_what, _so, early) => early && paused() });
  assert.equal(String(await first.s.artwork(...songs[0])), spotifyId('own'));
  const next = sources(({ host, path: p }) => (host.startsWith('image') ? picture(p.split('/').pop()) : p === '/oembed' ? { title: 'x', thumbnail_url: 'https://image-cdn-ak.spotifycdn.com/image/' + spotifyId('own') } : []), { cacheDir: first.cacheDir });
  assert.equal(String(await next.s.artwork(...songs[0])), spotifyId('own')); assert.equal(next.calls.length, 2, 'its card and its picture');
});
test('the questions of an open page go before the covers of the page that was left, and covers that wait go together', async () => {
  const { s, asked } = world(), covers = [];
  for (const song of songs) { covers.push(s.artwork(...song)); if (covers.length === 1) await sleep(75); }
  const page = s.artistPage('Artist 0', { titles: ['Song 0'], id: mbid(10) });
  await Promise.allSettled([...covers, page]);
  assert.deepEqual([asked[0], ...asked.slice(1, 3).sort(), asked[3]], ['records', 'alike', 'list', 'records'], asked.join()); assert.equal(asked.filter((what) => what === 'records').length, 2, asked.join());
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
