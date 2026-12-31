import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { test } from 'node:test';
import { fillGenres } from '../src/core/fill.js';
import { createNet } from '../server/sources/net.js';
import { leads, plainTitle } from '../server/sources/names.js';
import { rank } from '../server/sources/search.js';
import { folder, lookup, mbid, picture, rows, sources, spotifyId } from './stand-ins.js';

/* What the app looks up, with stand-ins for every outside service. */

test('the leading artist of a credit is compared exactly', () => {
  assert.ok(leads('Future', 'Future feat. Drake'));
  assert.ok(leads('Future', 'Future'));
  assert.ok(!leads('Future', 'Future Islands'));
  assert.ok(!leads('Future', 'Drake & Future'));
  assert.ok(leads('Tyler, The Creator', 'Tyler, The Creator feat. Kali Uchis')); assert.ok(leads('Simon & Garfunkel', 'Simon & Garfunkel'));
  assert.equal(plainTitle('Starboy (feat. Daft Punk)'), 'Starboy');
  assert.equal(plainTitle('LOYALTY. FEAT. RIHANNA.'), 'LOYALTY.');
  assert.equal(plainTitle('Alors on danse - Radio Edit'), 'Alors on danse');
  assert.equal(plainTitle('Creep - Live'), 'Creep - Live');
});

test('genres: many artists in one request, by several songs each, never from an artist who only shares part of the name', async () => {
  const filed = { 'Drake|Passionfruit': { artist: mbid(1) }, 'Future|Mask Off': { artist: mbid(2) }, 'Future|Seasons': { artist: mbid(3), credit: 'Future Islands' }, 'SZA|Kill Bill': { artist: mbid(4) } };
  const { s, count } = sources(({ path: p, body, query }) => {
    if (p.includes('acr-lookup')) return lookup(body, filed);
    if (p.includes('metadata/artist')) return query.get('artist_mbids').split(',').filter((id) => id !== mbid(4)).map((id) => ({ artist_mbid: id, tag: { artist: [{ tag: 'hip hop', count: 5, genre_mbid: 'x' }, { tag: 'canadian', count: 9 }] } }));
    if (p === '/sparql') return rows([{ mb: mbid(4), what: 'genre', value: 'Contemporary R&B' }, { mb: mbid(4), what: 'name', value: 'SZA' }]);
  });
  const answers = await s.genres([{ name: 'Drake', songs: ['One Dance (feat. Wizkid & Kyla)', 'Passionfruit'] }, { name: 'Future', songs: ['Mask Off', 'Seasons'] }, { name: 'SZA', songs: ['Kill Bill'] }, { name: 'Future', songs: ['Seasons'] }].slice(0, 3));
  assert.deepEqual(answers, [{ genres: ['hip hop'] }, { genres: ['hip hop'] }, { genres: ['contemporary r&b'] }], 'Wikidata fills in what ListenBrainz lacks');
  assert.equal(count('acr-lookup'), 1); assert.equal(count('metadata/artist'), 1);
});
test('genres: a song filed under all its artists still tells who leads it', async () => {
  const { s } = sources(({ path: p, body }) => {
    if (p.includes('acr-lookup')) return lookup(body, { 'Drake feat. Wizkid & Kyla|One Dance': { artist: mbid(1) } });
    if (p.includes('recording-search')) return [{ recording_name: 'One Dance', artist_credit_name: 'Drake feat. Wizkid & Kyla' }];
    if (p.includes('metadata/artist')) return [{ artist_mbid: mbid(1), tag: { artist: [{ tag: 'hip hop', count: 5, genre_mbid: 'x' }] } }];
  });
  assert.deepEqual(await s.genres([{ name: 'Drake', songs: ['One Dance'] }]), [{ genres: ['hip hop'] }]);
});
test('genres: MusicBrainz is the last resort, waits when told to, and only a single artist of that name counts', async () => {
  let busy = 1, same = 1;
  const { s, count } = sources(({ host, path: p }) => {
    if (host !== 'musicbrainz.org') return p === '/sparql' ? rows([]) : [];
    if (busy-- > 0) return new Response('{}', { status: 503, headers: { 'Retry-After': '1' } });
    return p.endsWith('/artist') ? { artists: Array.from({ length: same }, (_, i) => ({ id: mbid(10 + i), name: 'Khaled', aliases: [{ name: 'Cheb Khaled' }] })) } : { name: 'Khaled', genres: [{ name: 'raï', count: 3 }], relations: [] };
  });
  const asked = [{ name: 'Cheb Khaled', songs: ['Didi'] }];
  assert.deepEqual(await s.genres(asked), [{ genres: null, more: true }]);
  assert.equal(count('musicbrainz.org'), 0, 'the quick question does not wait for it');
  assert.deepEqual(await s.genres(asked, { deep: true }), [{ genres: ['raï'] }]);
  same = 2;
  assert.deepEqual(await s.genres([{ name: 'cheb khaled', songs: ['Other'] }].map((a) => ({ ...a, name: 'Cheb  Khaled' })), { deep: true }), [{ genres: null }], 'two of them: nobody can tell');
});
test('genres: a failure is reported as a failure and asked about again, "nothing" is kept for a while', async () => {
  let up = false;
  const { s, calls } = sources(({ path: p }) => {
    if (!up) throw new TypeError('fetch failed');
    return p === '/sparql' ? rows([]) : [];
  }), asked = [{ name: 'A', songs: ['B'] }];
  const [first] = await s.genres(asked, { deep: true }); assert.equal(first.failed, true); assert.equal('genres' in first, false);
  up = true; assert.deepEqual(await s.genres(asked, { deep: true }), [{ genres: null }]);
  const before = calls.length; await s.genres(asked, { deep: true }); assert.equal(calls.length, before, 'the local service remembers');
});
test('a dropped connection is tried once more, and a page meant for browsers is respected', async () => {
  let drops = 1, asked = 0;
  const run = (fetch) => { const net = createNet({ cacheDir: folder('net'), pace: {}, fetch }); return net.begin((url) => net.json(url)); };
  const get = run(async () => { asked++; if (drops-- > 0) throw new TypeError('fetch failed'); return Response.json({ ok: 1 }); });
  assert.deepEqual(await get('https://a.example/x'), { ok: 1 }); assert.equal(asked, 2);
  drops = 9; asked = 0; await assert.rejects(get('https://a.example/x')); assert.equal(asked, 2);
  let pages = 0; const refused = run(async () => { pages++; return new Response('<title>Verifying your browser</title>', { headers: { 'Content-Type': 'text/html; charset=utf-8' } }); });
  await assert.rejects(refused('https://b.example/x'), /refused/);
  await assert.rejects(refused('https://b.example/y'));
  assert.equal(pages, 1, 'it is left alone for a while');
});

const people = (n) => Array.from({ length: n }, (_, i) => ({ key: 'a' + i, name: 'A' + i, songs: ['S'] }));
const offer = (list) => { const has = new Set(); return { has, next: (amount, skip) => list.filter((a) => !has.has(a.key) && !skip.has(a.key)).slice(0, amount) }; };
test('filling in genres: every group is handed over at once, past 80 artists, with progress and without storing failures', async () => {
  const { has, next } = offer(people(130)), groups = [], progress = [];
  let clock = 0;
  const result = await fillGenres({
    next, report: (p) => progress.push(p), now: () => clock * 1000, pause: async (s) => { clock += s; return true; },
    ask: async (group, deep) => group.map(({ key }) => (key === 'a3' ? { failed: true } : key === 'a5' ? (deep ? { genres: ['late'] } : { genres: null, more: true }) : key === 'a7' ? { genres: null } : { genres: ['pop'] })),
    found: async (entries) => { groups.push(entries.length); for (const [key, list] of entries) { assert.ok(list.length); has.add(key); } },
  });
  assert.equal(has.size, 128); assert.ok(!has.has('a3') && !has.has('a7')); assert.ok(groups.length >= 6);
  assert.ok(result.again > 0, 'the one that failed is not given up'); assert.deepEqual([result.done, result.failed], [129, 1]);
  assert.deepEqual(progress.at(-1), { done: 129, total: 130, failed: 1 }); assert.ok(progress[0].done > 0 && progress[0].total === 130);
});
test('filling in genres: waits when told to, asks again, and stops when nothing answers', async () => {
  const waits = [], { has, next } = offer(people(3)); let tries = 0, clock = 0;
  const now = () => clock * 1000, pause = async (s) => { waits.push(s); clock += s; return true; };
  await fillGenres({ next, report() {}, now, pause, found: async (e) => e.forEach(([k]) => has.add(k)), ask: async (group) => group.map(() => (tries++ < 3 ? { failed: true, wait: 20 } : { genres: ['pop'] })) });
  assert.equal(has.size, 3); assert.ok(waits.includes(20));
  let asked = 0; const dead = offer(people(500));
  const { failed, again } = await fillGenres({ next: dead.next, report() {}, now, pause, found: async () => assert.fail(), ask: async () => { asked++; throw new Error('offline'); } });
  assert.equal(asked, 3); assert.equal(failed, 75); assert.ok(again > 0);
  let on = true, count = 0; const off = offer(people(100));
  await fillGenres({ next: off.next, report() {}, pause: async () => on, found: async (e) => { count++; on = false; e.forEach(([k]) => off.has.add(k)); }, ask: async (g) => g.map(() => ({ genres: ['pop'] })) });
  assert.equal(count, 1, 'turning lookups off ends it');
});

const COMMONS = { title: 'File:Face.jpg', imageinfo: [{
  thumburl: 'https://upload.wikimedia.org/thumb/Face.jpg', descriptionurl: 'https://commons.wikimedia.org/wiki/File:Face.jpg',
  extmetadata: {
    LicenseShortName: { value: 'CC BY-SA 4.0' }, LicenseUrl: { value: 'http://creativecommons.org/licenses/by-sa/4.0' },
    Artist: { value: '<a href="x">Ann &amp; Bo</a><span style="display: none;">Ann &amp; Bo</span>' },
  },
}] };
/** Stand-ins for pictures. `facts` are rows from Wikidata, `cards` the names on Spotify's cards, `more` the links in MusicBrainz. */
const photoWorld = ({ facts = [], cards = {}, more = [], slow = null }) => sources(async ({ host, path: p, body, query }) => {
  if (p.includes('acr-lookup')) return lookup(body, { 'Khaled|Didi': { artist: mbid(1) }, 'Other|Song': { artist: mbid(2) } });
  if (p === '/sparql') return rows(facts.map(([what, value]) => ({ mb: mbid(1), what, value })));
  if (p === '/oembed') { const id = query.get('url').split('/').pop(); return cards[id] ? { title: cards[id], thumbnail_url: 'https://image-cdn-ak.spotifycdn.com/image/' + id } : new Response('', { status: 404 }); }
  if (host === 'musicbrainz.org') { await slow; return { name: 'Khaled', aliases: [], genres: [], relations: more.map((id) => ({ url: { resource: 'https://open.spotify.com/artist/' + id } })) }; }
  if (host === 'commons.wikimedia.org') return { query: { pages: [COMMONS] } };
  if (host.endsWith('spotifycdn.com') || host === 'upload.wikimedia.org') return picture(host.startsWith('upload') ? 'free' : 'whole');
});
const image = (s, photo) => { const q = new URLSearchParams(photo.image.split('?')[1]); return s.artistImage(q.get('artist'), q.get('title'), q.get('from')); };
test('artist pictures: Spotify first, only under the right name, in memory only, and one question for a whole page', async () => {
  const good = spotifyId('good'), bad = spotifyId('bad');
  const { s, cacheDir, count } = photoWorld({ facts: [['name', 'Khaled'], ['spotify', bad], ['spotify', good], ['photo', 'http://commons.wikimedia.org/wiki/Special:FilePath/Face.jpg']], cards: { [bad]: 'DJ Khaled', [good]: 'Khaled' } });
  const [photo] = await Promise.all([s.artistPhoto('Khaled', 'Didi'), s.artistPhoto('Other', 'Song').catch(() => null)]);
  assert.equal(photo.source, 'spotify');
  assert.equal(photo.page, 'https://open.spotify.com/artist/' + good);
  assert.match(photo.image, /^\/api\/artist-image\?/);
  assert.equal((await image(s, photo)).toString(), 'whole');
  assert.deepEqual([count('P175'), count('P1902'), count('/sparql')], [0, 1, 1], 'ListenBrainz knew who they are');
  assert.ok(!(await fs.readdir(cacheDir)).includes('photos'));
});
test('artist pictures: a free photo with its credit while MusicBrainz is slow, and Spotify the next time', async () => {
  let release; const slow = new Promise((r) => { release = r; }), id = spotifyId('later');
  const { s } = photoWorld({ facts: [['name', 'Khaled'], ['photo', 'http://commons.wikimedia.org/wiki/Special:FilePath/Face.jpg']], cards: { [id]: 'Khaled' }, more: [id], slow });
  const photo = await s.artistPhoto('Khaled', 'Didi');
  assert.deepEqual({ ...photo, image: null }, { image: null, source: 'commons', author: 'Ann & Bo', licence: 'CC BY-SA 4.0', licenceUrl: 'https://creativecommons.org/licenses/by-sa/4.0', page: COMMONS.imageinfo[0].descriptionurl });
  assert.equal((await image(s, photo)).toString(), 'free');
  release(); await new Promise((r) => setTimeout(r, 50));
  assert.equal((await s.artistPhoto('Khaled', 'Didi')).source, 'spotify');
  assert.equal((await image(s, photo)).toString(), 'free', 'a picture never changes under its credit');
});
test('artist pictures: "none" only when that is known, not while someone is still looking', async () => {
  assert.equal(await photoWorld({ facts: [['name', 'Khaled']] }).s.artistPhoto('Khaled', 'Didi'), null);
  await assert.rejects(photoWorld({ facts: [['name', 'Khaled']], slow: new Promise(() => {}) }).s.artistPhoto('Khaled', 'Didi'), /still looking/);
});

test('discovery: a list that is not long is topped up from the artist’s other songs, without a question to Wikidata', async () => {
  const some = (from, n) => Array.from({ length: n }, (_, i) => ({ recording_name: 'S' + (from + i), artist_credit_name: 'Else', score: 99 - i, recording_mbid: mbid(100 + from + i) }));
  const made = (own) => sources(({ path: p, body }) => (p.includes('acr-lookup') ? lookup(body, { 'Rihanna|Umbrella': { artist: mbid(1), recording: mbid(7) } })
    : p.includes('similar-recordings') ? (body[0].recording_mbids.includes(mbid(7)) ? some(0, 12) : some(8, 20))
      : p.includes('recording-search') ? some(0, own).map((t) => ({ ...t, artist_credit_name: 'Rihanna' })) : []));
  const { s, count } = made(3), { lists: [list] } = await s.similar('Rihanna', 'Umbrella');
  assert.deepEqual([list.length, new Set(list.map((t) => t.title)).size, count('/sparql')], [28, 28, 0]); assert.equal(list[0].title, 'S0');
  const few = made(1); assert.equal((await few.s.similar('Rihanna', 'Umbrella')).lists[0].length, 12); assert.equal(few.count('/sparql'), 0);
});
test('discovery: keeps what was found when a later step fails, never asks for popularity, and falls back to other songs by the artist', async () => {
  let broken = true;
  const similar = (names) => names.map((n, i) => ({ recording_name: n, artist_credit_name: 'Someone ' + n, score: 9 - i, recording_mbid: mbid(50 + i) }));
  const { s, count } = sources(({ path: p, body, query }) => {
    if (p.includes('acr-lookup')) return lookup(body, { 'Rihanna|Umbrella': { artist: mbid(1), recording: mbid(7) } });
    if (p.includes('similar-recordings')) return similar(body[0].recording_mbids.includes(mbid(7)) ? ['One'] : ['One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight']);
    if (p.includes('recording-search')) return query.get('query') === 'Rihanna' && !broken ? [11, 12, 13].map((n) => ({ recording_name: 'Own ' + n, artist_credit_name: 'Rihanna', recording_mbid: mbid(n) })) : new Response('', { status: 500 });
    return new Response('', { status: 500 });
  });
  const partial = await s.similar('Rihanna', 'Umbrella');
  assert.equal(partial.reached, true); assert.deepEqual(partial.lists[0].map((t) => t.title), ['One']);
  broken = false;
  assert.ok((await s.similar('Rihanna', 'Umbrella')).lists[0].length >= 8, 'a list cut short is asked for again');
  assert.equal(count('popularity'), 0);
});

test('search: the well-known original first, one line per song, typing errors forgiven', async () => {
  const song = (recording_name, artist_credit_name, release_name) => ({ recording_name, artist_credit_name, release_name }), famous = (title, artist, fame, weight = 10) => ({ item: title + fame, title, artist, fame, weight });
  const world = (named, known) => sources(({ path: p, query }) => (p === '/sparql' ? rows(known(query.get('query'))) : named)).s;
  const hill = await world([song('Running Up That Hill', 'Tilt!'), song('Running Up That Hill', 'Placebo'), song('Running up That Hill (A Deal With God)', 'Kate Bush', 'Hounds of Love')],
    () => [famous('Running Up That Hill', 'Kate Bush', 26), famous('Running Up That Hill', 'Placebo', 1)]).search('running up that hill');
  assert.deepEqual(hill.map((t) => t.artist), ['Kate Bush', 'Placebo', 'Tilt!']);
  const typo = await world([song('Bohemian Rapsody', 'Dusty Cowshit'), song('Bohemian Rapsody', 'Queen')], () => [famous('Bohemian Rhapsody', 'Queen', 64)]).search('bohemian rapsody');
  assert.deepEqual([typo[0].title, typo[0].artist], ['Bohemian Rhapsody', 'Queen']);
  assert.equal(typo.filter((t) => t.artist === 'Queen').length, 1);
  const obscure = await world([song('Bohemian Rapsody', 'Dusty Cowshit')], (q) => (/rhapsody|~/.test(q) ? [famous('Bohemian Rhapsody', 'Queen', 64)]
    : [famous('Bohemian Rapsody', 'Nobody', 1)])).search('bohemian rapsody');
  assert.equal(obscure[0].artist, 'Queen', 'an unknown song that is spelled as typed does not end the search');
  const second = await world([song('Blinding Lights', 'Pugma Ho!')], (q) => (/blinding lights/.test(q) ? [famous('Blinding Lights', 'The Weeknd', 60)] : [])).search('blinding lihgts');
  assert.equal(second[0].artist, 'The Weeknd');
  const duet = await world([], () => [famous('Umbrella', 'JAY-Z', 30, 5), famous('Umbrella', 'Rihanna', 30, 90)]).search('umbrella');
  assert.deepEqual(duet.map((t) => t.artist), ['Rihanna']);
});
test('search: a well-known song says so, and one nobody writes about says nothing', async () => {
  const { s } = sources(({ path: p }) => (p === '/sparql' ? rows([{ item: 'q', title: 'Jolene', artist: 'Dolly Parton', fame: 30, weight: 9 }, { item: 'r', title: 'Jolene', artist: 'Cake', fame: 4, weight: 9 }])
    : [{ recording_name: 'Jolene', artist_credit_name: 'Dolly Parton' }, { recording_name: 'Jolene', artist_credit_name: 'Broon' }]));
  const found = await s.search('jolene');
  assert.deepEqual(found.map((t) => [t.artist, t.famous]), [['Dolly Parton', true], ['Cake', undefined], ['Broon', undefined]]);
  assert.ok(found.slice(1).every((t) => !('famous' in t)));
});
test('search: near words are asked for only when that is another question, and beside the listener counts', async () => {
  const world = (names, events = []) => sources(async ({ path: p, query, body }) => {
    if (p === '/sparql' && !query.get('query').includes('mwapi')) return rows([]);
    if (p === '/sparql') { events.push('fame'); if (events.length > 1) { await new Promise((r) => setTimeout(r, 400)); events.push('answered'); } return rows([]); }
    if (p.includes('acr-lookup')) return lookup(body, Object.fromEntries(names.map(([t, a], i) => [a + '|' + t, { artist: mbid(i + 1), recording: mbid(i + 50) }])));
    if (p.includes('similar-recordings')) { events.push('counts'); return []; }
    return names.map(([recording_name, artist_credit_name]) => ({ recording_name, artist_credit_name }));
  });
  for (const query of ['abba', '紅蓮華']) {
    const events = []; await world([[query, 'One'], [query, 'Two']], events).s.search(query);
    assert.deepEqual(events, ['fame', 'counts'], query);
  }
  const events = []; await world([['Quiet Thing', 'One'], ['Quiet Thing', 'Two']], events).s.search('quiet thing');
  assert.deepEqual(events, ['fame', 'fame', 'counts', 'answered']);
});
test('search: a famous song whose own entry is hardly heard still comes before its covers', () => {
  const t = (artist, fame, heard) => ({ title: 'Running Up That Hill', artist, fame, heard });
  assert.deepEqual(rank('running up that hill', [t('Placebo', 1, 3764), t('Within Temptation', 6, 586), t('Kate Bush', 26, 100)]).map((s) => s.artist)[0], 'Kate Bush');
});
test('search: one service failing leaves the other, both failing is an error, and nothing typed reaches a query as code', async () => {
  const one = sources(({ path: p, query }) => { if (p !== '/sparql') throw new Error('down'); assert.ok(!/["\\]\s*\}|DROP|haswbstatement:P1\b/.test(query.get('query').split('mwapi:srsearch')[1].split('haswb')[0].slice(3))); return rows([{ item: 'q', title: 'Hurt', artist: 'Nine Inch Nails', fame: 20, weight: 1 }]); });
  assert.equal((await one.s.search('hurt" } \\ haswbstatement:P1'))[0].artist, 'Nine Inch Nails');
  await assert.rejects(sources(() => { throw new Error('down'); }).s.search('hurt'));
});

test('covers: the record a song first came out on, not the first of many collections', async () => {
  const album = spotifyId('heroine'), hits = spotifyId('hits');
  const { s } = sources(({ host, path: p, body, query }) => {
    if (p.includes('acr-lookup')) return lookup(body, { 'Lorde|Royals': { artist: mbid(1), release: 'Pure Heroine' }, 'Eagles|Hotel California': { artist: mbid(2), release: 'Hotel California' } });
    if (p === '/sparql') return rows([{ mb: mbid(1), id: album, name: 'Pure Heroine' }]);
    if (p.includes('spotify-id')) return body.map((q) => ({ ...q, spotify_track_ids: [hits, spotifyId('more')] }));
    if (p === '/oembed') { const id = query.get('url').split('/').pop(); return { title: id === album ? 'Pure Heroine' : 'Song', thumbnail_url: 'https://image-cdn-ak.spotifycdn.com/image/' + id }; }
    return picture(host === 'coverartarchive.org' ? 'archive' : p.split('/').pop());
  });
  assert.equal((await s.artwork('Lorde', 'Royals')).toString(), album);
  assert.equal((await s.artwork('Eagles', 'Hotel California')).toString(), 'archive', 'when Spotify’s list does not know the record, the archive does');
  assert.equal((await s.artwork('Lorde', 'Royals', 'spotify:track:' + hits)).toString(), hits, 'a song that says which one it is keeps its own cover');
});
