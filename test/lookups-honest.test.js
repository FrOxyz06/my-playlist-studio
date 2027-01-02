import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { mock, test } from 'node:test';
import { createNet } from '../server/sources/net.js';
import { fillGenres } from '../src/core/fill.js';
import { folder, lookup, mbid, picture, rows, sources, spotifyId } from './stand-ins.js';

/* A wrong answer is worse than none, a failure is not an answer, and a service that says no is left alone. */

const HOUR = 3600000, DAY = 24 * HOUR;
const refuse = (status, after) => new Response('{}', { status, headers: after ? { 'Retry-After': after } : {} });
const tag = (id, name) => ({ artist_mbid: id, tag: { artist: [{ tag: name, count: 3, genre_mbid: 'x' }] } });
/** Runs a task as if time had passed. */
async function after(ms, task) {
  mock.timers.enable({ apis: ['Date'], now: Date.now() + ms });
  try { return await task(); } finally { mock.timers.reset(); }
}

test('a name shared by many settles nothing unless a song does', async () => {
  const people = (n, name = 'Prince') => Array.from({ length: n }, (_, i) => ({ id: mbid(10 + i), name }));
  const ask = async (answer) => {
    const { s, calls } = sources(({ host, path: p }) => {
      if (host === 'musicbrainz.org' && p.endsWith('/artist')) return answer;
      return host === 'musicbrainz.org' && p.includes('/artist/') ? { name: 'Prince', genres: [{ name: 'funk', count: 3 }], relations: [] } : p === '/sparql' ? rows([]) : [];
    });
    const [{ genres }] = await s.genres([{ name: 'Prince', songs: ['Obia'] }], { deep: true });
    return { genres, asked: calls.find((c) => c.path.endsWith('/artist')).query.get('limit') };
  };
  assert.deepEqual(await ask({ count: 1156, artists: [...people(1), ...people(9, 'Prince Paul')] }), { genres: null, asked: '100' });
  assert.equal((await ask({ count: 2, artists: people(2) })).genres, null);
  assert.deepEqual((await ask({ count: 2, artists: [...people(1), { id: mbid(3), name: 'Prince Paul' }] })).genres, ['funk']);
});
test('two artists of one name each keep their own picture', async () => {
  const world = { [mbid(1)]: spotifyId('composer'), [mbid(2)]: spotifyId('guitarist') };
  const { s } = sources(({ path: p, body, query, host }) => {
    if (p.includes('acr-lookup')) return lookup(body, { 'John Williams|Jaws': { artist: mbid(1) }, 'John Williams|Cavatina': { artist: mbid(2) } });
    if (p === '/sparql') return rows(Object.entries(world).filter(([mb]) => query.get('query').includes(mb))
      .flatMap(([mb, id]) => [{ mb, what: 'name', value: 'John Williams' }, { mb, what: 'spotify', value: id }]));
    if (p === '/oembed') return { title: 'John Williams', thumbnail_url: 'https://image-cdn-ak.spotifycdn.com/image/' + query.get('url').split('/').pop() };
    return host.endsWith('spotifycdn.com') ? picture(p.split('/').pop()) : [];
  });
  const [a, b] = [await s.artistPhoto('John Williams', 'Jaws'), await s.artistPhoto('John Williams', 'Cavatina')];
  assert.equal(a.page.slice(-22), world[mbid(1)]); assert.equal(b.page.slice(-22), world[mbid(2)]);
  assert.equal((await s.artistImage('John Williams', 'Jaws', 'spotify')).toString(), world[mbid(1)]);
});

test('a batch that is turned away is a failure, not "unknown"', async () => {
  for (const status of [400, 404]) {
    let bad = true;
    const { s } = sources(({ path: p, body }) => {
      if (p.includes('acr-lookup')) return bad ? refuse(status) : lookup(body, { 'A|S': { artist: mbid(1) } });
      return p.includes('metadata/artist') ? [tag(mbid(1), 'pop')] : [];
    });
    assert.equal((await s.genres([{ name: 'A', songs: ['S'] }]))[0].failed, true);
    bad = false;
    assert.deepEqual(await s.genres([{ name: 'A', songs: ['S'] }]), [{ genres: ['pop'] }]);
  }
});
test('one question a service cannot read does not spoil the others in its batch', async () => {
  const { s } = sources(({ path: p, body, query }) => {
    if (p.includes('acr-lookup')) return body.some((q) => q.recording_name === 'Bad') ? refuse(400) : lookup(body, { 'A|S': { artist: mbid(1) }, 'B|S': { artist: mbid(2) } });
    return p.includes('metadata/artist') ? query.get('artist_mbids').split(',').map((id) => tag(id, 'pop')) : [];
  });
  const answers = await s.genres([{ name: 'A', songs: ['S'] }, { name: 'X', songs: ['Bad'] }, { name: 'B', songs: ['S'] }]);
  assert.deepEqual(answers.map((a) => a.genres?.[0] || a.failed), ['pop', true, 'pop']);
});
test('an empty list is asked for again after a few days, like any other "nothing"', async () => {
  const { s, count } = sources(({ path: p, body }) => (p.includes('acr-lookup') ? lookup(body, { 'A|S': { artist: mbid(1) } }) : p === '/sparql' ? rows([]) : []));
  await s.similar('A', 'S');
  const first = count('similar-recordings');
  await after(3 * DAY, () => s.similar('A', 'S')); assert.equal(count('similar-recordings'), first);
  await after(5 * DAY, () => s.similar('A', 'S')); assert.ok(count('similar-recordings') > first);
});

test('a service that says when to come back is left alone until then, also after a restart', async () => {
  const cacheDir = folder('rest'), url = 'https://a.example/x';
  let asked = 0, answer;
  const start = () => { const net = createNet({ cacheDir, pace: {}, fetch: async () => { asked++; return answer(); } }); return net.begin((u) => net.json(u)); };
  const quiet = async (get, ms) => { const before = asked; await after(ms, () => assert.rejects(get(url))); assert.equal(asked, before, 'not asked after ' + ms); };
  const spoken = async (get, ms) => { const before = asked; await after(ms, () => get(url).catch(() => {})); assert.equal(asked, before + 1); };
  answer = () => refuse(429, '3600');
  let get = start();
  await assert.rejects(get(url), (e) => e.wait > 3500); await quiet(get, HOUR - 5000);
  get = start(); await quiet(get, HOUR - 5000);
  answer = () => refuse(503, new Date(Date.now() + 5 * HOUR).toUTCString());
  await spoken(get, HOUR + 5000); await quiet(get, 5 * HOUR - 10000);
});
test('one refusal rests a service for a minute, or as long as it asks, and only the third in a row for an hour', async () => {
  for (const status of [401, 403]) {
    let asked = 0, answer = () => refuse(status);
    const net = createNet({ cacheDir: folder('minute'), pace: {}, fetch: async () => { asked++; return answer(); } }), get = net.begin((u) => net.json(u));
    const url = 'https://d.example/same', no = (ms) => after(ms, () => assert.rejects(get(url)));
    // Requests that were on their way together are one refusal, not several.
    await Promise.allSettled(['1', '2', '3', '4'].map((n) => get('https://d.example/' + n)));
    const first = asked;
    await no(55000); assert.equal(asked, first); await no(65000); assert.equal(asked, first + 1);
    answer = () => Response.json({}); await after(130000, () => get(url)); // it said yes, so the count starts again
    answer = () => refuse(status, '300'); await no(131000); await no(131000 + 290000); assert.equal(asked, first + 3, 'five minutes were asked for');
    answer = () => refuse(status); await no(131000 + 305000); await no(131000 + 370000); assert.equal(asked, first + 5);
    await no(131000 + 370000 + HOUR - 5000); assert.equal(asked, first + 5, 'the third in a row');
  }
});
test('a page for browsers means no, for an hour at least', async () => {
  for (const no of [() => new Response('<p>Verifying your browser', { headers: { 'Content-Type': 'text/html' } })]) {
    let asked = 0;
    const net = createNet({ cacheDir: folder('no'), pace: {}, fetch: async () => { asked++; return no(); } }), get = net.begin((u) => net.json(u));
    for (let i = 0; i < 5; i++) await assert.rejects(get('https://b.example/' + i));
    assert.equal(asked, 1);
    await after(HOUR - 5000, () => assert.rejects(get('https://b.example/late'))); assert.equal(asked, 1);
    await assert.rejects(get('https://c.example/')); assert.equal(asked, 2, 'other services go on');
  }
});
test('one clock per service: what someone looks at goes first, but nothing goes faster', async () => {
  const times = [], net = createNet({ cacheDir: folder('pace'), pace: { 'a.example': 40 }, fetch: async (url) => { times.push([url.slice(-2), Date.now()]); return Response.json(1); } });
  const get = net.begin((name, lane) => net.json('https://a.example/' + name, { lane }));
  await Promise.all([get('b1'), get('b2'), get('b3'), get('c1', 'covers'), get('s1', 'search')]);
  assert.deepEqual(times.map(([name]) => name), ['s1', 'c1', 'b1', 'b2', 'b3']);
  for (let i = 1; i < times.length; i++) assert.ok(times[i][1] - times[i - 1][1] >= 30, 'too close: ' + (times[i][1] - times[i - 1][1]));
});

/** The filling with the real service module behind it. Time is counted, not waited for. */
async function fill(list, answer, { minutes = 600, state, start = 0 } = {}) {
  let clock = start, on = true;
  const { s, calls } = sources((call) => answer(call, clock)), has = new Map(), when = [];
  const result = await fillGenres({
    state, now: () => clock * 1000, report() {},
    next: (amount, skip) => list.filter((a) => !has.has(a.key) && !skip.has(a.key)).slice(0, amount),
    ask: async (group, deep) => { clock += deep ? 5 : 2; return s.genres(group.map(({ name, songs }) => ({ name, songs })), { deep }); },
    found: async (entries) => { for (const [key, genres] of entries) { has.set(key, genres); when.push([key, clock]); } },
    pause: async (seconds) => { clock += seconds; if (clock - start > minutes * 60) on = false; return on; },
  });
  return { result, has, when, calls, seconds: clock - start };
}
const crowd = (n) => Array.from({ length: n }, (_, i) => ({ key: 'a' + i, name: 'Artist ' + i, songs: ['Song'] }));
const known = (body) => lookup(body, Object.fromEntries(body.map((q) => [q.artist_credit_name + '|Song', { artist: mbid(100 + Number(q.artist_credit_name.slice(7))) }])));
const facts = (query, but = []) => rows([...query.matchAll(/"([0-9a-f-]{36})"/g)].filter(([, mb]) => !but.includes(mb))
  .flatMap(([, mb]) => [{ mb, what: 'name', value: 'N' }, { mb, what: 'genre', value: 'pop music' }]));

test('filling in genres: with ListenBrainz resting, Wikidata goes on at full speed', async () => {
  const { has, seconds } = await fill(crowd(300), ({ host, path: p, body, query }) => {
    if (host === 'api.listenbrainz.org') return refuse(429, '3600');
    if (p.includes('acr-lookup')) return known(body);
    return p === '/sparql' ? facts(query.get('query') || '', [mbid(103), mbid(140)]) : host === 'musicbrainz.org' ? { name: 'N', genres: [], relations: [] } : [];
  });
  assert.equal(has.size, 298); assert.ok(seconds < 90, seconds + ' seconds');
});
test('filling in genres: offline it stops, says when to go on, and starts again with the most played', async () => {
  const state = {}, list = crowd(200);
  const first = await fill(list, () => { throw new TypeError('fetch failed'); }, { state });
  assert.ok(first.seconds < 300, first.seconds + ' seconds'); assert.equal(first.has.size, 0);
  assert.ok(first.result.again > 0); assert.equal(first.result.done, 0);
  assert.equal(first.calls.filter((c) => c.path.includes('recording-search')).length, 0, 'a silent service is not asked once more per artist');
  const { when, has } = await fill(list, ({ path: p, body, query }) => (p.includes('acr-lookup') ? known(body) : p === '/sparql' ? facts(query.get('query')) : []),
    { state, start: first.seconds + first.result.again });
  assert.equal(has.size, 200, 'nobody was given up');
  assert.ok(when.findIndex(([key]) => key === 'a0') < 25, 'the most played is among the first');
});
test('filling in genres: one that keeps failing does not hold up the rest', async () => {
  const { has, result } = await fill(crowd(60), ({ path: p, host, body, query }) => {
    if (p.includes('acr-lookup')) return body.some((q) => q.artist_credit_name === 'Artist 0') ? refuse(400) : known(body);
    if (host === 'musicbrainz.org') throw new TypeError('fetch failed');
    return p === '/sparql' ? facts(query.get('query')) : [];
  }, { minutes: 120 });
  assert.equal(has.size, 59); assert.equal(result.failed, 1); assert.ok(result.again > 0);
});
test('genres: when ListenBrainz cannot say who an artist is, Wikidata and MusicBrainz can, by a song', async () => {
  const { s } = sources(({ host, path: p, query }) => {
    if (host.includes('listenbrainz')) return refuse(403);
    if (p === '/sparql') {
      const q = query.get('query');
      return q.includes('Drake') ? rows([{ artist: 'Drake', title: 'Passionfruit', mb: mbid(1) }]) : facts(q);
    }
    const by = (name, id) => ({ title: 'Kaikai Kitan', 'artist-credit': [{ name, artist: { id: mbid(id), name } }] });
    if (p.endsWith('/recording')) return { recordings: [by('Eve', 5), by('Someone', 6)] };
    return [];
  });
  const asked = [{ name: 'Drake', songs: ['Passionfruit'] }, { name: 'Eve', songs: ['Kaikai Kitan'] }];
  assert.deepEqual((await s.genres(asked))[0], { genres: ['pop'] });
  assert.deepEqual(await s.genres(asked, { deep: true }), [{ genres: ['pop'] }, { genres: ['pop'] }]);
});
test('genres: a place is not a genre', async () => {
  const { s } = sources(({ path: p, body }) => (p.includes('acr-lookup') ? lookup(body, { 'Fairuz|S': { artist: mbid(1) } }) : p === '/sparql'
    ? rows([['name', 'Fairuz'], ['genre', 'music of Lebanon'], ['genre', 'Arabic pop music']].map(([what, value]) => ({ mb: mbid(1), what, value }))) : []));
  assert.deepEqual(await s.genres([{ name: 'Fairuz', songs: ['S'] }]), [{ genres: ['arabic pop'] }]);
});

test('covers: when the archive is late, the page hears "later", never a collection’s cover', async () => {
  let archive = () => new Promise(() => {});
  const { s, count } = sources(async ({ host, path: p, body, query }) => {
    if (p.includes('acr-lookup')) return lookup(body, { 'Elton John|Tiny Dancer': { artist: mbid(1), release: 'Madman Across the Water' } });
    if (p.includes('spotify-id')) return body.map((q) => ({ ...q, spotify_track_ids: [spotifyId('hits'), spotifyId('more')] }));
    if (p === '/oembed') return { title: 'Hits', thumbnail_url: 'https://image-cdn-ak.spotifycdn.com/image/' + query.get('url').split('/').pop() };
    if (host === 'coverartarchive.org') return archive(p);
    if (host === 'musicbrainz.org') return { 'release-group': { id: mbid(77) } };
    return p === '/sparql' ? rows([]) : picture('collection');
  });
  await assert.rejects(s.artwork('Elton John', 'Tiny Dancer'), /late/);
  s.stop();
  archive = (p) => (p.includes('/release-group/' + mbid(77)) ? picture('group') : refuse(404));
  assert.equal((await s.artwork('Elton John', 'Tiny Dancer')).toString(), 'group', 'the picture may belong to another edition of the same record');
  assert.ok(count('release-group') >= 1);
});

test('search: between singers of one title, listeners decide together with fame', async () => {
  const famous = (artist, fame) => ({ item: artist, title: 'Torn', artist, fame, weight: 5 });
  const { s, cacheDir } = sources(({ path: p, body }) => {
    if (p === '/sparql') return rows([famous('Ednaswap', 18), famous('Ava Max', 7), famous('Natalie Imbruglia', 1)]);
    const ids = { Ednaswap: 1, 'Ava Max': 2, 'Natalie Imbruglia': 3 };
    if (p.includes('acr-lookup')) return body.map((q, index) => ({ index, recording_mbid: mbid(ids[q.artist_credit_name]), artist_mbids: [mbid(9)] }));
    return p.includes('similar-recordings') ? [[1, 19], [2, 4000], [3, 30000]].map(([n, score]) => ({ recording_name: 'x', artist_credit_name: 'y', reference_mbid: mbid(n), score })) : [];
  });
  assert.equal((await s.search('torn'))[0].artist, 'Natalie Imbruglia');
  await assert.rejects(fs.access(path.join(cacheDir, 'song')), 'nothing about a search is written down');
});
/** Search with a few famous songs [title, artist, fame, listeners] and a few plain ones [title, artist]. */
function shelf({ famous = () => [], plain = [] }) {
  const all = [];
  return sources(({ path: p, body, query }) => {
    if (p === '/sparql') {
      const list = famous(query.get('query'));
      all.push(...list);
      return rows(list.map(([title, artist, fame]) => ({ item: artist + title, title, artist, fame, weight: 9 })));
    }
    if (p.includes('recording-search')) return plain.map(([title, artist]) => ({ recording_name: title, artist_credit_name: artist }));
    const at = (q) => all.findIndex(([title, artist]) => title === q.recording_name && artist === q.artist_credit_name);
    if (p.includes('acr-lookup')) return body.flatMap((q, index) => (at(q) < 0 ? [] : [{ index, recording_mbid: mbid(1 + at(q)), artist_mbids: [mbid(9)] }]));
    return all.flatMap(([, , , score], i) => (score ? [{ recording_name: 'x', artist_credit_name: 'y', reference_mbid: mbid(1 + i), score }] : []));
  }).s;
}
test('search: a famous song without listening data is not taken for one nobody hears', async () => {
  const s = shelf({ famous: () => [['Zombie', 'Jamie T', 1, 3600], ['Zombie', 'The Cranberries', 36, 0], ['Zombie', 'Nobody Much', 0, 0]] });
  assert.deepEqual((await s.search('zombie')).map((t) => t.artist), ['The Cranberries', 'Jamie T', 'Nobody Much']);
});
test('search: the title as it was typed comes before the same words in another order, or fewer of them', async () => {
  const s = shelf({ famous: () => [['Good Feeling', 'Flo Rida', 30, 9000], ['Feeling Good', 'Nina Simone', 9, 300], ['Feeling', 'Someone', 40, 9000]] });
  assert.equal((await s.search('feeling good'))[0].artist, 'Nina Simone');
  assert.equal((await s.search('nina simone feeling good'))[0].artist, 'Nina Simone');
});
test('search: a typing error is forgiven even when an unknown song is really called that', async () => {
  const famous = (q) => (/wonderwal~/i.test(q) ? [['Wonderwall', 'Oasis', 40, 9000]] : []);
  assert.equal((await shelf({ famous, plain: [['Wonderwal', 'Golden Deejays']] }).search('wonderwal'))[0].artist, 'Oasis');
});
test('search: one slow service does not use up the time of the others', async () => {
  const s = sources(({ path: p, body }) => {
    if (p === '/sparql') return new Promise(() => {});
    if (p.includes('recording-search')) return ['Cover Band', 'Gloria Gaynor'].map((artist_credit_name) => ({ recording_name: 'I Will Survive', artist_credit_name }));
    if (p.includes('acr-lookup')) return body.map((_, index) => ({ index, recording_mbid: mbid(1 + index), artist_mbids: [mbid(9)] }));
    return [{ recording_name: 'x', artist_credit_name: 'y', reference_mbid: mbid(2), score: 500 }];
  }).s;
  assert.equal((await s.search('i will survive'))[0].artist, 'Gloria Gaynor');
});
test('search: what a slow service still knows in time is used', async () => {
  const s = sources(async ({ path: p }) => {
    if (p !== '/sparql') return p.includes('recording-search') ? [{ recording_name: 'Broken Dreams', artist_credit_name: 'Guys' }] : [];
    await new Promise((r) => setTimeout(r, 4300));
    return rows([{ item: 'q', title: 'Dreams', artist: 'Fleetwood Mac', fame: 30, weight: 90 }]);
  }).s;
  assert.equal((await s.search('dreams'))[0].artist, 'Fleetwood Mac');
});
test('search: one song under an artist’s name in two scripts is one line', async () => {
  const { s } = sources(({ path: p, body }) => {
    if (p === '/sparql') return rows([{ item: 'q', title: 'Nour El Ain', artist: 'Amr Diab', fame: 6, weight: 40 }]);
    if (p.includes('acr-lookup')) return body.map((_, index) => ({ index, recording_mbid: mbid(4), artist_mbids: [mbid(9)] }));
    return p.includes('recording-search') ? [{ recording_name: 'Nour El Ain', artist_credit_name: 'عمرو دياب', recording_mbid: mbid(4) }] : [];
  });
  assert.deepEqual((await s.search('nour el ain')).map((t) => t.artist), ['Amr Diab']);
});

/** A PNG header that says how wide the picture is. */
function png(width, name) {
  const b = Buffer.alloc(40);
  for (const [value, at] of [[0x89504e47, 0], [0x0d0a1a0a, 4], [width, 16], [width, 20]]) b.writeUInt32BE(value, at);
  b.write('IHDR', 12); b.write(name, 28);
  return b;
}
function faces({ width = 300, author = 'Ann', licence = 'CC BY 4.0', host2 = 'thumb.wikimedia.org' }) {
  const id = spotifyId('nico');
  return sources(({ host, path: p, body }) => {
    if (p.includes('acr-lookup')) return lookup(body, { 'Nico|S': { artist: mbid(1) } });
    const facts = [['name', 'Nico'], ...(width ? [['spotify', id]] : []), ['photo', 'http://commons.wikimedia.org/wiki/Special:FilePath/N.jpg']];
    if (p === '/sparql') return rows(facts.map(([what, value]) => ({ mb: mbid(1), what, value })));
    if (p === '/oembed') return { title: 'Nico', thumbnail_url: 'https://image-cdn-ak.spotifycdn.com/image/x' };
    if (host === 'commons.wikimedia.org') return { query: { pages: [{ title: 'File:N.jpg', imageinfo: [{
      thumburl: `https://${host2}/N.jpg?utm_source=commons.wikimedia.org`, descriptionurl: 'https://commons.wikimedia.org/wiki/File:N.jpg',
      extmetadata: { LicenseShortName: { value: licence }, ...(author && { Artist: { value: author } }) } }] }] } };
    if (host === 'musicbrainz.org') return { name: 'Nico', genres: [], relations: [] };
    return host.endsWith('spotifycdn.com') ? new Response(png(width, 'spotify'), { headers: { 'Content-Type': 'image/png' } }) : [];
  }).s;
}
test('artist pictures: a free photo comes from either of the hosts Wikimedia uses, and from no other', async () => {
  const from = async (host2) => (await faces({ width: 0, host2 }).artistPhoto('Nico', 'S'))?.source;
  assert.deepEqual([await from('thumb.wikimedia.org'), await from('upload.wikimedia.org')], ['commons', 'commons']);
  assert.equal(await from('thumb.wikimedia.org.example.com'), undefined);
});
test('artist pictures: a tiny one gives way to a free photo, and a photo that must name its author does', async () => {
  assert.equal((await faces({ width: 64 }).artistPhoto('Nico', 'S')).source, 'commons');
  assert.equal((await faces({ width: 300 }).artistPhoto('Nico', 'S')).source, 'spotify');
  assert.equal((await faces({ width: 64, author: null }).artistPhoto('Nico', 'S')).source, 'spotify', 'small is better than none');
  assert.equal(await faces({ width: 0, author: null }).artistPhoto('Nico', 'S'), null);
  assert.equal((await faces({ width: 0, author: null, licence: 'Public domain' }).artistPhoto('Nico', 'S')).source, 'commons');
});

test('one refused picture is one failure; three different ones in a row mean the host says no', async () => {
  for (const host of ['coverartarchive.org', 'thumb.wikimedia.org', 'upload.wikimedia.org', 'image-cdn-ak.spotifycdn.com']) {
    let asked = 0;
    const fetch = async (url) => { asked++; return url.includes('bad') ? refuse(403) : picture('ok'); };
    const net = createNet({ cacheDir: folder('pic'), pace: { [host]: 0 }, fetch }), get = net.begin((what) => net.polite(`https://${host}/${what}`));
    for (let i = 0; i < 4; i++) await assert.rejects(get('bad1'));
    assert.equal((await get('good')).status, 200, host);
    await assert.rejects(get('bad1')); await assert.rejects(get('bad2')); await get('good');
    for (const bad of ['bad1', 'bad2', 'bad3']) await assert.rejects(get(bad));
    const before = asked;
    await assert.rejects(get('good'), (error) => error.wait > 3500); assert.equal(asked, before);
  }
});
test('covers: while the archive rests, Spotify’s card stands in and is not remembered', async () => {
  let resting = true;
  const { s } = sources(({ host, path: p, body, query }) => {
    if (p.includes('acr-lookup')) return lookup(body, Object.fromEntries(['A', 'B'].map((t) => ['Elton John|' + t, { artist: mbid(1), release: 'Record' }])));
    if (p.includes('spotify-id')) return body.map((q) => ({ ...q, spotify_track_ids: [spotifyId('hits'), spotifyId('more')] }));
    if (p === '/oembed') return { title: 'Hits', thumbnail_url: 'https://image-cdn-ak.spotifycdn.com/image/' + query.get('url').split('/').pop() };
    if (host === 'coverartarchive.org') return resting ? refuse(429, '3600') : picture('original');
    return p === '/sparql' ? rows([]) : picture('card');
  });
  await s.artwork('Elton John', 'A').catch(() => {});
  assert.equal((await s.artwork('Elton John', 'B')).toString(), 'card');
  resting = false;
  assert.equal((await after(2 * HOUR, () => s.artwork('Elton John', 'B'))).toString(), 'original');
});
test('a service that cannot read anything is not asked in ever smaller pieces', async () => {
  const { s, count } = sources(({ path: p }) => (p.includes('acr-lookup') ? refuse(400) : p === '/sparql' ? rows([]) : []));
  const group = Array.from({ length: 25 }, (_, i) => ({ name: 'Artist ' + i, songs: ['Song'] }));
  assert.ok((await s.genres(group)).every((a) => a.failed));
  assert.equal(count('acr-lookup'), 3);
});
test('genres: two artists of one name found by the song are not looked for by name as well', async () => {
  const by = (id) => ({ title: 'Obia', 'artist-credit': [{ name: 'Prince', artist: { id: mbid(id), name: 'Prince' } }] });
  const { s, calls } = sources(({ path: p }) => (p === '/sparql' ? rows([]) : p.endsWith('/recording') ? { recordings: [by(1), by(2)] } : []));
  assert.deepEqual(await s.genres([{ name: 'Prince', songs: ['Obia'] }], { deep: true }), [{ genres: null }]);
  assert.deepEqual(calls.filter((c) => c.host === 'musicbrainz.org').map((c) => c.path.split('/').pop()), ['recording']);
});
test('new music is found while a page of covers loads, not after it', async () => {
  const pace = { 'labs.api.listenbrainz.org': 100, 'query.wikidata.org': 0, 'open.spotify.com': 0, 'image-cdn-ak.spotifycdn.com': 0 };
  const { s } = sources(({ path: p, body, query }) => {
    if (p.includes('acr-lookup')) return body.map((q, index) => ({ index, recording_mbid: mbid(1 + index), artist_mbids: [mbid(9)], release_name: 'Record' }));
    if (p.includes('spotify-id')) return body.map((q) => ({ ...q, spotify_track_ids: [spotifyId(q.track_name)] }));
    if (p.includes('similar-recordings')) return Array.from({ length: 9 }, (_, i) => ({ recording_name: 'New ' + i, artist_credit_name: 'N' + i, score: 9 }));
    if (p === '/oembed') return { title: 'x', thumbnail_url: 'https://image-cdn-ak.spotifycdn.com/image/' + query.get('url').split('/').pop() };
    return p === '/sparql' ? rows([]) : picture('x');
  }, { pace });
  let covers = 0;
  const line = async (from) => { for (let i = from; i < 30; i += 6) { await s.artwork('A' + i, 'Song ' + i); covers++; } };
  const all = Promise.all([0, 1, 2, 3, 4, 5].map(line));
  await s.similar('Someone', 'Their song');
  const first = covers;
  await all;
  assert.ok(first <= 12, first + ' covers came first');
});
test('covers: when nobody can say yet which song it is, the page hears "later", never any cover of that name', async () => {
  let up = false;
  const { s } = sources(({ path: p, body, query }) => {
    if (p.includes('acr-lookup')) return up ? lookup(body, { 'Blondie|Heart of Glass': { artist: mbid(1), release: 'Parallel Lines' } }) : refuse(500);
    if (p.includes('spotify-id')) return body.map((q) => ({ ...q, spotify_track_ids: [spotifyId(q.release_name ? 'original' : 'texas')] }));
    if (p === '/oembed') return { title: 'x', thumbnail_url: 'https://image-cdn-ak.spotifycdn.com/image/' + query.get('url').split('/').pop() };
    return p === '/sparql' ? rows([{ mb: mbid(1), id: spotifyId('original'), name: 'Parallel Lines' }]) : picture(p.split('/').pop());
  });
  await assert.rejects(s.artwork('Blondie', 'Heart of Glass'));
  await assert.rejects(s.artwork('Blondie', 'Heart of Glass (feat. Someone)'), 'nor with guests');
  up = true;
  assert.ok(await s.artwork('Blondie', 'Heart of Glass'));
});
test('areas: the answer about genres says where an artist is from, so that is not asked again', async () => {
  const { s, count } = sources(({ path: p, body }) => {
    if (p.includes('acr-lookup')) return lookup(body, { 'A|S': { artist: mbid(1) }, 'B|S': { artist: mbid(2) } });
    return p.includes('metadata/artist') ? [{ artist_mbid: mbid(1), area: 'Mali', tag: { artist: [{ tag: 'blues', count: 2, genre_mbid: 'x' }] } }, { artist_mbid: mbid(2) }] : p === '/sparql' ? rows([]) : [];
  });
  await s.genres([{ name: 'A', songs: ['S'] }, { name: 'B', songs: ['S'] }]);
  const before = count('metadata/artist');
  assert.deepEqual(await s.areas([['A', 'S'], ['B', 'S']]), ['Mali', null]);
  assert.equal(count('metadata/artist'), before);
});
test('areas: asked for many artists at once, remembered, and a failure is neither "unknown" nor kept', async () => {
  let down = true;
  const { s, count } = sources(({ path: p, body }) => {
    if (p.includes('acr-lookup')) return lookup(body, { 'A|S': { artist: mbid(1) }, 'B|S': { artist: mbid(2) } });
    if (!p.includes('metadata/artist')) return [];
    return down ? refuse(500) : [{ artist_mbid: mbid(2), area: 'Mali' }, { artist_mbid: mbid(1) }];
  });
  const songs = [['A', 'S'], ['B', 'S'], ['Nobody', 'S']];
  assert.deepEqual(await s.areas(songs), [undefined, undefined, null]);
  down = false; const before = count('metadata/artist');
  assert.deepEqual(await s.areas(songs), [null, 'Mali', null]); assert.deepEqual(await s.areas(songs), [null, 'Mali', null]);
  assert.equal(count('metadata/artist') - before, 1);
});
test('no two services keep different answers under one name in the cache', async () => {
  const from = new URL('../server/sources/', import.meta.url), at = new Map();
  for (const file of await fs.readdir(from)) {
    const text = await fs.readFile(new URL(file, from), 'utf8');
    for (const [, kind] of text.matchAll(/\bcached\('([\w-]+)'/g)) at.set(kind, new Set(at.get(kind)).add(file));
  }
  assert.ok(at.size > 15);
  assert.deepEqual([...at].filter(([, files]) => files.size > 1).map(([kind]) => kind), []);
});
