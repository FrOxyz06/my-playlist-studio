import assert from 'node:assert/strict';
import http from 'node:http';
import { test } from 'node:test';
import { createServer } from '../server/server.js';
import { folder, lookup, mbid, picture, rows, sources, spotifyId } from './stand-ins.js';

/* Only what the person agreed to leaves the computer. Text 2 lets song names go to Wikidata and artist names to Wikipedia; text 1 did not. */

const HOST = '127.0.0.1:8791', KNOWN = mbid(1), TITLE = /zyxtitle/i;
const LESS = ['', '&terms=1', '&terms=', '&terms=x', '&terms=2x', '&terms=-2', '&terms=1&terms=2'];
/** Every service, answering in a way that leads each question as far as it goes. "Nobody" is an artist only MusicBrainz knows. */
const answers = ({ host, path: p, query, body }) => {
  if (p.includes('acr-lookup')) return lookup(body, { 'Qartist|Zyxtitle One': { artist: KNOWN, release: 'Record' } });
  if (p.includes('recording-search')) return [{ recording_name: 'Zyxtitle Corrected', artist_credit_name: 'Qartist', recording_mbid: mbid(7) }];
  if (p.includes('similar-artists')) return [{ artist_mbid: mbid(2), name: 'Near', score: 9, type: 'Group' }];
  if (p === '/oembed') return { title: 'Qartist', thumbnail_url: 'https://image-cdn-ak.spotifycdn.com/image/x' };
  if (p === '/sparql' && /P2397/.test(query.get('query'))) {
    return rows([['name', 'Qartist'], ['wikipedia', 'Qartist'], ['spotify', spotifyId('q')]].map(([what, value]) => ({ mb: KNOWN, item: 'Q1', what, value })));
  }
  if (p === '/sparql') return rows([]);
  if (host === 'en.wikipedia.org') return { query: { pages: [{ title: 'Qartist', extract: 'A singer.' }] } };
  if (p.endsWith('/artist')) return { artists: [{ id: mbid(3), name: 'Nobody' }] };
  if (host === 'musicbrainz.org') return { name: 'Nobody', genres: [{ name: 'jazz', count: 2 }], relations: [], 'release-groups': [] };
  return host.startsWith('image-') || host === 'coverartarchive.org' ? picture('x') : [];
};
/** The real server in front of the stand-ins: { s, calls, ask, terms, everything, close }. */
async function started(options = {}) {
  const world = sources(options.answer || answers, { agreed: false, ...options }), server = createServer({ dataDir: folder(), sources: world.s });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const ask = (path, body) => new Promise((resolve, reject) => {
    const headers = { Host: HOST, Origin: 'http://' + HOST, 'Content-Type': 'application/json' };
    const req = http.request({ port: server.address().port, host: '127.0.0.1', path, method: body ? 'POST' : 'GET', headers }, (res) => {
      let text = '';
      res.on('data', (c) => { text += c; }).on('end', () => resolve({ status: res.statusCode, text }));
    });
    req.on('error', reject).end(body && JSON.stringify(body));
  });
  const terms = (more, on = 1) => ask('/api/lookups?on=' + on + more, {});
  const everything = async () => {
    const song = (artist, title) => new URLSearchParams({ artist, title }), pairs = [['Qartist', 'Zyxtitle One'], ['Nobody', 'Zyxtitle Two']];
    await ask('/api/prepare', { songs: pairs });
    const artists = pairs.map(([name, title]) => ({ name, songs: [title] }));
    return Promise.all([
      ask('/api/genres', { artists }), ask('/api/genres', { artists, deep: true }), ask('/api/areas', { songs: pairs }), ask('/api/search?q=zyxtitel%20corrected&what=typed'),
      ask('/api/search?q=Singername&what=artist'), ask('/api/search?q=Zyxtitle%20Unsaid'), ask('/api/search?q=Zyxtitle%20Odd&what=title'),
      ...pairs.flatMap((p) => ['artwork?', 'artwork?from=archive&', 'artist-photo?', 'artist-image?from=spotify&', 'artist?', 'similar?', 'spotify-uri?']
        .map((route) => ask('/api/' + route + song(...p)))),
    ]);
  };
  return { ...world, ask, terms, everything, close: () => { world.s.stop(); server.close(); } };
}
const wikidata = (calls) => calls.filter((c) => c.host.endsWith('wikidata.org')).map((c) => c.query.get('query'));
const wikipedia = (calls) => calls.filter((c) => c.host.endsWith('wikipedia.org'));

test('consent: without a yes to the newer text no song name goes to Wikidata and nothing to Wikipedia, on any way', async () => {
  for (const less of LESS) {
    const { calls, terms, everything, close } = await started();
    await terms(less); await everything(); close();
    assert.deepEqual(wikidata(calls).filter((q) => TITLE.test(q)), [], 'terms: ' + less);
    assert.equal(wikipedia(calls).length, 0, 'terms: ' + less);
    assert.ok(wikidata(calls).some((q) => /zyxtitel/i.test(q)), 'what is typed in a search was agreed to before');
    assert.ok(wikidata(calls).some((q) => q.includes(KNOWN)) && wikidata(calls).some((q) => /singername/i.test(q)), 'and so were artists');
  }
});
test('consent: with the yes to the newer text they are asked', async () => {
  const { calls, terms, everything, close } = await started();
  await terms('&terms=2'); await everything(); close();
  const asked = wikidata(calls);
  for (const [what, part] of [['records', '?born'], ['performers', '(?artist ?title)'], ['search', 'zyxtitle corrected'], ['search of an unknown kind', 'zyxtitle unsaid']]) {
    assert.ok(asked.some((q) => q.includes(part) && TITLE.test(q)), what);
  }
  assert.ok(wikipedia(calls).length);
  const guarded = calls.filter((c) => /(wikidata|wikipedia)\.org$/.test(c.host));
  assert.deepEqual([...new Set(guarded.map((c) => c.redirect))], ['error'], 'nobody is sent on to an address the gate has not seen');
});
test('consent: what is left out is no failure, and is not remembered as an answer', async () => {
  const { calls, ask, terms, close } = await started(), nobody = { artists: [{ name: 'Nobody', songs: ['Zyxtitle Two'] }] };
  await terms('&terms=1');
  assert.deepEqual(JSON.parse((await ask('/api/genres', nobody)).text).answers, [{ genres: null, more: true }]);
  assert.deepEqual(JSON.parse((await ask('/api/genres', { ...nobody, deep: true })).text).answers, [{ genres: ['jazz'] }]);
  const page = JSON.parse((await ask('/api/artist?artist=Qartist&title=Zyxtitle%20One')).text);
  assert.equal(page.about, null); assert.ok(!page.pending.includes('about'), 'the page does not ask for it again and again');
  assert.equal((await ask('/api/artwork?artist=Nobody&title=Zyxtitle%20Two')).status, 204);
  assert.ok(!wikidata(calls).some((q) => TITLE.test(q)));
  await terms('&terms=2');
  await ask('/api/artwork?artist=Nobody&title=Zyxtitle%20Two');
  assert.ok(wikidata(calls).some((q) => q.includes('Zyxtitle Two')));
  assert.equal(JSON.parse((await ask('/api/artist?artist=Qartist&title=Zyxtitle%20One')).text).about.text, 'A singer.');
  close();
});
test('consent: covers that are not kept for good do not ask ListenBrainz again each time', async () => {
  let failing = true;
  const { calls, ask, terms, count, close } = await started({ answer: (call) => {
    if (call.path.includes('acr-lookup') || call.path.includes('recording-search')) return [];
    if (!call.path.includes('spotify-id')) return answers(call);
    if (failing) return new Response('{}', { status: 500 });
    return call.body.map((q) => ({ ...q, spotify_track_ids: q.track_name === 'Zyxtitle Found' ? [spotifyId('found')] : [] }));
  } });
  await terms('&terms=1');
  const both = async () => (await Promise.all(['Found', 'Missing'].map((t) => ask('/api/artwork?artist=A&title=Zyxtitle%20' + t)))).map((r) => r.status);
  assert.deepEqual(await both(), [502, 502]);
  failing = false;
  assert.deepEqual(await both(), [200, 204], 'a failure is not remembered');
  const before = count('spotify-id');
  assert.deepEqual(await both(), [200, 204]); assert.equal(count('spotify-id'), before);
  await terms('&terms=2'); await both(); close();
  assert.ok(wikidata(calls).some((q) => q.includes('Zyxtitle Found')) && wikidata(calls).some((q) => q.includes('Zyxtitle Missing')), 'Wikidata still gets its say');
});
test('consent: questions still waiting are given up when lookups are turned off or the yes is taken back', async () => {
  for (const [more, on] of [['&terms=1', 1], ['', 1], ['&terms=2', 0]]) {
    const { calls, ask, terms, close } = await started({ pace: { 'query.wikidata.org': 400, 'labs.api.listenbrainz.org': 0 } });
    await terms('&terms=2');
    ask('/api/artwork?artist=A&title=Zyxtitle%201').catch(() => {});
    while (!wikidata(calls).length) await new Promise((r) => setTimeout(r, 5));
    const waiting = ask('/api/artwork?artist=A&title=Zyxtitle%202');
    await new Promise((r) => setTimeout(r, 120)); // now it stands in the queue
    await terms(more, on); await waiting;
    await new Promise((r) => setTimeout(r, 450)); close();
    assert.deepEqual(wikidata(calls).filter((q) => q.includes('Zyxtitle 2')), [], more + on);
  }
});
