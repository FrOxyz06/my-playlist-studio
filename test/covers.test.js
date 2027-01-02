import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { firstRecord } from '../server/sources/records.js';
import { folder, lookup, mbid, picture, rows, sources, spotifyId } from './stand-ins.js';

/* Covers come from two sides at once: ListenBrainz knows the record of a song, and so does Wikidata. Neither may hold up the other. */

const A = mbid(1), B = mbid(2), never = () => new Promise(() => {});
const on = (name, year, more = {}) => (
  { mb: A, r: 'Q' + name, name, date: year + '-05-01T00:00:00Z', born: '1980-01-01T00:00:00Z', id: spotifyId(name), ...more });
const titles = new Map(['Parallel Lines', 'Other'].map((t) => [spotifyId(t), t]));
/** `records` answers for Wikidata's records of songs, by title. `listens` answers for ListenBrainz. */
const world = ({ records = {}, listens = never, albums = [], card = () => null, archive = () => new Response('', { status: 404 }), books = () => picture('no data') }, options) => sources((call) => {
  const { host, path: p, body, query } = call, id = query.get('url')?.split('/').pop();
  if (host.startsWith('labs.')) return listens(call);
  if (host === 'coverartarchive.org') return archive(p);
  if (host === 'musicbrainz.org') return books();
  if (p === '/oembed') return card(id) || { title: titles.get(id) || 'x', thumbnail_url: 'https://image-cdn-ak.spotifycdn.com/image/' + id };
  if (p !== '/sparql') return picture(p.split('/').pop());
  const text = query.get('query');
  if (!text.includes('?born')) return rows(albums);
  if (typeof records === 'function') return records();
  if (!records) return new Response('{}', { status: 500 });
  return rows([...text.matchAll(/\((\d+) "[^"]*"@en "([^"]*)"@en\)/g)].flatMap(([, n, title]) => (records[title] || []).map((r) => ({ n, ...r }))));
}, options);
const shown = async (s, title, artist = 'Blondie') => (await s.artwork(artist, title))?.toString();

test('covers: with ListenBrainz silent, Wikidata names the record, for a whole page in one question', async () => {
  const names = Array.from({ length: 40 }, (_, i) => 'Song number ' + i), records = Object.fromEntries(names.map((t) => [t, [on('Parallel Lines', 1978)]]));
  const { s, calls } = world({ records });
  s.prepare(names.map((t) => ['Blondie', t])).catch(() => {});
  assert.deepEqual([...new Set(await Promise.all(names.map((t) => shown(s, t))))], [spotifyId('Parallel Lines')]);
  assert.equal(calls.filter((c) => c.path === '/sparql').length, 1);
  assert.ok(calls.every((c) => c.url.length < 7000), 'Wikidata turns down longer addresses');
});
test('covers: ListenBrainz is only asked about songs whose record is not known soon', async () => {
  const listens = ({ path: p, body }) => (p.includes('acr-lookup') ? lookup(body, { 'Blondie|Rare': { artist: A, release: 'Other' } }) : []);
  const { s, calls } = world({ listens, records: { Call: [on('Parallel Lines', 1980)] } });
  await s.prepare([['Blondie', 'Call'], ['Blondie', 'Rare']]);
  await shown(s, 'Call'); await shown(s, 'Rare');
  assert.deepEqual(calls.filter((c) => c.path.includes('acr-lookup')).map((c) => c.body.map((q) => q.recording_name)), [['Rare']]);
});
test('covers: ListenBrainz still answers when Wikidata is away, and a song nobody could tell is asked about again', async () => {
  const listens = ({ path: p, body }) => (p.includes('acr-lookup') ? lookup(body, { 'Blondie|Heart of Glass': { artist: A, release: 'Parallel Lines' } })
    : p.includes('spotify-id') ? body.map((q) => ({ ...q, spotify_track_ids: [spotifyId(q.release_name ? 'right' : 'any')] })) : []);
  assert.equal(await shown(world({ records: null, listens }).s, 'Heart of Glass'), spotifyId('right'));
  await assert.rejects(shown(world({ listens: () => new Response('{}', { status: 500 }) }).s, 'Heart of Glass'));
});
const only = (what) => ({ path: p, body }) => (p.includes('spotify-id') ? body.map((q) => ({ ...q, spotify_track_ids: what })) : []);
/** Runs something as if so many milliseconds had passed. */
async function after(ms, task) { const now = Date.now; Date.now = () => now() + ms; try { return await task(); } finally { Date.now = now; } }

test('covers: Spotify’s first find is not remembered when Wikidata failed or was late', async () => {
  for (const first of [() => new Response('{}', { status: 500 }), never]) {
    let answer = first;
    const { s, count } = world({ listens: only([spotifyId('collection')]), records: () => answer() });
    assert.equal(await shown(s, 'Call'), spotifyId('collection'));
    s.stop(); answer = () => rows([{ n: 0, ...on('Parallel Lines', 1980) }]);
    const before = count('/sparql');
    assert.equal(await shown(s, 'Call'), spotifyId('Parallel Lines')); assert.ok(count('/sparql') > before);
  }
  const { s, count } = world({ listens: only([spotifyId('collection')]) });
  await shown(s, 'Call'); const before = count('/sparql');
  await shown(s, 'Call'); assert.equal(count('/sparql'), before, 'but it is when Wikidata does not know the song');
});
test('covers: "no cover" is not remembered when a card could not be read', async () => {
  for (const source of ['Wikidata', 'ListenBrainz']) {
    let busy = true;
    const card = () => (busy ? (busy = false, new Response('{}', { status: 429 })) : null), known = source === 'Wikidata';
    const listens = ({ path: p, body }) => (p.includes('acr-lookup') && !known ? lookup(body, { 'Blondie|Call': { artist: A, release: 'Parallel Lines' } }) : []);
    const { s } = world({ listens, card, records: known ? { Call: [on('Parallel Lines', 1980)] } : {}, albums: [{ mb: A, id: spotifyId('Parallel Lines'), name: 'Parallel Lines' }] });
    assert.equal(await shown(s, 'Call').catch(() => null) ?? null, null, source);
    assert.equal(await after(30000, () => shown(s, 'Call')), spotifyId('Parallel Lines'), source);
  }
});
test('covers: a record that is not on Spotify is shown from the archive', async () => {
  const records = { Kids: [on('Parallel Lines', 1980, { id: '', group: mbid(7) })] };
  const archive = (p) => (p.includes('/release-group/' + mbid(7)) ? picture('group') : new Response('', { status: 404 }));
  const { s, count } = world({ records, archive });
  assert.equal(await shown(s, 'Kids'), 'group'); assert.equal(await shown(s, 'Kids'), 'group');
  assert.equal(count('coverartarchive.org'), 1);
});
/** Records by title, whose editions MusicBrainz knows with these cards at Spotify. */
const linked = (cards, more = {}) => {
  const made = sources((call) => {
    const { host, path: p, query } = call, id = query.get('url')?.split('/').pop();
    if (host === 'musicbrainz.org') return more.links?.() ?? { releases: Object.keys(cards).map((card) => ({ relations: [{ url: { resource: 'https://open.spotify.com/album/' + card } }] })) };
    if (host === 'coverartarchive.org') return (more.archive || never)();
    if (p === '/oembed') return { title: cards[id], thumbnail_url: 'https://image-cdn-ak.spotifycdn.com/image/' + id };
    if (p !== '/sparql') return host.startsWith('image') ? picture(p.split('/').pop()) : never();
    return query.get('query').includes('?born') ? rows([{ n: 0, ...on('Parallel Lines', 1980, { id: '', group: mbid(7) }) }]) : rows([]);
  });
  return made;
};
test('covers: a record without an address at Spotify is found by its editions, and only under exactly its name', async () => {
  const right = spotifyId('right'), other = spotifyId('other'), quick = linked({ [other]: 'Parallel Lines (Super Deluxe)', [right]: 'Parallel Lines' });
  assert.equal(await shown(quick.s, 'Kids'), right, 'before the slow archive');
  const wrong = linked({ [other]: 'Parallel Lines Live' }, { archive: () => picture('group') }); assert.equal(await shown(wrong.s, 'Kids'), 'group');
  const away = linked({}, { archive: () => picture('group'), links: () => new Response('', { status: 500 }) }); assert.equal(await shown(away.s, 'Kids'), 'group');
});
test('covers: the picture of such a record is asked for as soon as the page is prepared, and once', async () => {
  const { s, count } = linked({}, { archive: () => picture('group') });
  await s.prepare([['Blondie', 'Kids']]); await new Promise((r) => setTimeout(r, 50)); assert.equal(count('coverartarchive.org'), 1);
  assert.equal(await shown(s, 'Kids'), 'group'); assert.equal(count('coverartarchive.org'), 1); assert.equal(count('musicbrainz.org'), 1);
});
test('covers: the free copy of a record is kept in the background, and is there at once at the next start', async () => {
  const records = { Call: [on('Parallel Lines', 1980, { group: mbid(7) })] }, archive = () => picture('kept'), cacheDir = folder('kept');
  const first = world({ records, archive }, { cacheDir, keepAfter: 20 });
  assert.equal(await shown(first.s, 'Call'), spotifyId('Parallel Lines')); assert.equal(first.count('coverartarchive.org'), 0, 'not while someone waits');
  await new Promise((r) => setTimeout(r, 200)); await shown(first.s, 'Call'); await new Promise((r) => setTimeout(r, 400));
  assert.equal(first.count('coverartarchive.org'), 1);
  const next = world({ records, archive }, { cacheDir });
  await next.s.prepare([['Blondie', 'Call']]);
  assert.equal(await shown(next.s, 'Call'), 'kept'); assert.equal(next.calls.length, 0, 'nobody is asked');
});
test('covers: a known cover from Spotify is fetched when the page is prepared, before its turn', async () => {
  const records = { Call: [on('Parallel Lines', 1980)] }, cacheDir = folder('warm');
  assert.ok(await shown(world({ records }, { cacheDir }).s, 'Call'));
  const next = world({ records }, { cacheDir });
  await next.s.prepare([['Blondie', 'Call']]); await new Promise((r) => setTimeout(r, 50));
  const before = next.calls.length; assert.equal(before, 2, 'its card and its picture');
  assert.equal(await shown(next.s, 'Call'), spotifyId('Parallel Lines')); assert.equal(next.calls.length, before);
});
test('covers: an archive that fails is a failure, not a cover under way', async () => {
  const listens = ({ path: p, body }) => (p.includes('acr-lookup') ? lookup(body, { 'Blondie|Call': { artist: A, release: 'Unknown' } })
    : p.includes('spotify-id') ? body.map((q) => ({ ...q, spotify_track_ids: [spotifyId('a'), spotifyId('b')] })) : []);
  for (const [answer, late] of [[() => new Response('', { status: 500 }), undefined], [() => new Response('', { status: 429, headers: { 'Retry-After': '9' } }), undefined], [never, true]]) {
    await assert.rejects(shown(world({ listens, archive: answer }).s, 'Call'), (error) => error.late === late);
  }
});
test('covers: a known original goes before Spotify’s first find for a song', async () => {
  const listens = ({ path: p, body }) => (p.includes('spotify-id') ? body.map((q) => ({ ...q, spotify_track_ids: [spotifyId('collection')] })) : []);
  assert.equal(await shown(world({ listens, records: { Call: [on('Parallel Lines', 1980)] } }).s, 'Call'), spotifyId('Parallel Lines'));
  assert.equal(await shown(world({ listens }).s, 'Call'), spotifyId('collection'), 'without one it is better than nothing');
});
test('the first record of a song: an album before a single, and never a collection, a live record or a much later one', () => {
  const pick = (...list) => firstRecord(list)?.name ?? null;
  assert.equal(pick(on('The Whole Story', 1986), on('Hounds', 1981)), 'Hounds');
  assert.equal(pick(on('Call Me', 1980, { type: 'x/Q134556' }), on('Autoamerican', 1981)), 'Autoamerican');
  assert.equal(pick(on('Call Me', 1980, { type: 'x/Q134556' })), 'Call Me');
  assert.equal(pick(on('Best Of', 1980), on('At the Hall', 1980, { form: 'x/Q209939' }), on('At the Hall', 1980, { type: 'x/Q482994' })), null);
  assert.equal(pick(on('Box', 1999)), null, 'the song is much older than this record');
  assert.equal(pick(on('Undated', '')), null);
  assert.equal(pick(on('Any Album', 1999, { born: '' })), null, 'without a date of the song it may be a collection');
  assert.equal(pick(on('Any Album', 1979, { born: '' }), on('Arrival', 1981, { born: '', type: 'x/Q208569' })), 'Arrival', 'a studio album is none');
  assert.equal(pick(on('One', 1980), on('Two', 1980, { mb: B })), null, 'two artists of one name');
  assert.equal(pick(on('Shared', 1980), on('Shared', 1980, { mb: B })), 'Shared');
  assert.deepEqual(firstRecord([on('One', 1980, { group: mbid(5) }), on('One', 1981, { id: 'bad' })]), { name: 'One', single: false, albums: [spotifyId('One')], groups: [mbid(5)] });
  assert.equal(firstRecord([on('Call Me', 1980, { type: 'x/Q134556' })]).single, true);
});

/** A song Wikidata knows only as a single, which ListenBrainz files under `release`. `ids` are Spotify's, on that record and on any. */
const single = (release, { albums = [], ids = [[], []], group = 'single' } = {}) => world({
  books: () => ({}), records: { Reptilia: [on('Reptilia', 1980, { id: '', group: mbid(7), type: 'x/Q134556' })] },
  albums: albums.map((name) => ({ mb: A, id: spotifyId(name), name })), card: (id) => ({ title: albums.find((name) => spotifyId(name) === id) || 'x', thumbnail_url: 'https://image-cdn-ak.spotifycdn.com/image/' + id }),
  listens: ({ path: p, body }) => (p.includes('acr-lookup') ? lookup(body, { 'Blondie|Reptilia': { artist: A, release } })
    : p.includes('spotify-id') ? body.map((q) => ({ ...q, spotify_track_ids: ids[q.release_name ? 0 : 1] })) : []),
  archive: (p) => (group && p.includes('/release-group/' + mbid(7)) ? picture(group) : new Response('', { status: 404 })),
});
test('covers: the album of a song goes before its single, and the single before a collection', async () => {
  const a = spotifyId('a'), b = spotifyId('b');
  assert.equal(await shown(single('Room on Fire', { albums: ['Room on Fire'] }).s, 'Reptilia'), spotifyId('Room on Fire'));
  assert.equal(await shown(single('Room on Fire', { ids: [[a], [b, a]] }).s, 'Reptilia'), a, 'Spotify knows the song on that album');
  assert.equal(await shown(single('Hits of the Year', { ids: [[a], [a, b]] }).s, 'Reptilia'), 'single');
  assert.equal(await shown(single('Room on Fire', { ids: [[a, b], [a, b]] }).s, 'Reptilia'), 'single', 'the first of Spotify’s may be any collection');
  assert.equal(await shown(single('Hits of the Year', { ids: [[a], [a, b]], group: null }).s, 'Reptilia'), a, 'better than nothing');
});
test('covers: a page asks once about all its songs that are only known as singles', async () => {
  const { s, count } = single('Room on Fire', { albums: ['Room on Fire'] });
  await s.prepare([['Blondie', 'Reptilia'], ['Blondie', 'Unknown']]); await shown(s, 'Reptilia');
  assert.equal(count('acr-lookup'), 1); assert.equal(count('coverartarchive.org'), 0, 'the single is not needed');
});
test('covers: exactly the name of the album goes before an edition of it, and that before a collection', async () => {
  const names = ['Parallel Lines: Greatest Hits', 'Parallel Lines (Deluxe Edition)', 'Parallel Lines'], card = (id) => ({ title: names.find((n) => spotifyId(n.split('').reverse().join('')) === id), thumbnail_url: 'https://image-cdn-ak.spotifycdn.com/image/' + id });
  const id = (n) => spotifyId(n.split('').reverse().join('')), of = (...list) => shown(world({ card, records: { Call: list.map((n) => on('Parallel Lines', 1980, { id: id(n) })) } }).s, 'Call');
  assert.equal(await of(...names), id(names[2])); assert.equal(await of(names[0], names[1]), id(names[1])); assert.equal(await of(names[0]), id(names[0]));
});
test('covers: for a big place only a record’s own cover counts, not a single’s or one that may be a collection’s', async () => {
  const best = async ({ s }) => (await s.artwork('Blondie', 'Reptilia', null, true))?.toString() ?? null, a = spotifyId('a'), b = spotifyId('b');
  assert.equal(await best(single('Room on Fire', { albums: ['Room on Fire'] })), spotifyId('Room on Fire'));
  assert.equal(await best(single('Room on Fire', { ids: [[a], [b, a]] })), a);
  const poor = single('Hits of the Year', { ids: [[a], [a, b]] });
  assert.equal(await best(poor), null); assert.equal(await shown(poor.s, 'Reptilia'), 'single', 'elsewhere it is shown');
  assert.equal(await best(single('Hits of the Year', { ids: [[a], [a, b]], group: null })), null);
});
test('covers: a free copy that failed is tried again, and one of another edition is not shown instead of Spotify’s', async () => {
  const records = { Call: [on('Parallel Lines', 1980, { group: mbid(7) })] }, pause = (ms) => new Promise((r) => setTimeout(r, ms));
  let fails = true;
  const { s, count, cacheDir } = world({ records, archive: () => (fails ? new Response('', { status: 500 }) : picture('kept')) }, { keepAfter: 5 });
  await shown(s, 'Call'); await pause(80); assert.equal(count('coverartarchive.org'), 1);
  fails = false; await shown(s, 'Call'); await pause(80); assert.equal(count('coverartarchive.org'), 2);
  assert.equal(await shown(world({ records }, { cacheDir }).s, 'Call'), 'kept');
  const card = (id) => ({ title: 'Parallel Lines (Deluxe Edition)', thumbnail_url: 'https://image-cdn-ak.spotifycdn.com/image/' + id });
  const deluxe = world({ records, card, archive: () => picture('kept') }, { keepAfter: 5 });
  await deluxe.s.albumCover(mbid(7)); // the archive's picture is on disk already
  await shown(deluxe.s, 'Call'); await pause(80);
  assert.equal(await shown(world({ records, card }, { cacheDir: deluxe.cacheDir }).s, 'Call'), spotifyId('Parallel Lines'));
});

const size = async (dir) => (await fs.readdir(dir).catch(() => [])).length;
test('covers on disk: the least recently used go first, never what was shown, and nothing else', async () => {
  const cacheDir = folder('room'), covers = path.join(cacheDir, 'covers'), old = (n) => path.join(covers, String(n).repeat(40) + '.jpg');
  await fs.mkdir(covers, { recursive: true });
  const first = world({ archive: () => picture('x'.repeat(100)) }, { cacheDir });
  await first.s.albumCover(mbid(7)); const [own] = await fs.readdir(covers);
  for (const n of [1, 2, 3]) { await fs.writeFile(old(n), 'x'.repeat(100)); await fs.utimes(old(n), n, n); }
  await fs.utimes(path.join(covers, own), 0, 0); // the oldest of all, but on screen
  await fs.writeFile(path.join(covers, 'notes.txt'), 'x'.repeat(1000)); await fs.writeFile(path.join(cacheDir, 'rests.json'), '{}');
  const { s, count } = world({ archive: () => picture('again') }, { cacheDir, tidy: { limit: 250, after: 60 } });
  await s.albumCover(mbid(7)); await new Promise((r) => setTimeout(r, 300));
  assert.deepEqual((await fs.readdir(covers)).sort(), [path.basename(old(3)), 'notes.txt', own].sort()); assert.equal(await size(cacheDir) >= 2, true);
  assert.equal(count('coverartarchive.org'), 0);
});
test('covers on disk: one that was cleaned away is fetched again', async () => {
  const cacheDir = folder('gone'), { s, count } = world({ archive: () => picture('cover') }, { cacheDir });
  assert.equal((await s.albumCover(mbid(7))).toString(), 'cover');
  await fs.rm(path.join(cacheDir, 'covers'), { recursive: true });
  assert.equal((await s.albumCover(mbid(7)))?.toString(), 'cover'); assert.equal(count('coverartarchive.org'), 2);
});
