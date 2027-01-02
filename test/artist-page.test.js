import assert from 'node:assert/strict';
import { test } from 'node:test';
import { shorten } from '../server/sources/page.js';
import { folder, lookup, mbid, picture, rows, sources, spotifyId } from './stand-ins.js';

/* The artist page: what is known is shown, what is late is named, and nothing is guessed. */

const PRINCE = mbid(1), OTHER = mbid(2);
const group = (n, title, date, kinds = [], type = 'Album') => (
  { id: mbid(n), title, 'first-release-date': date, 'primary-type': type, 'secondary-types': kinds });
const ALBUMS = [group(33, 'Purple Rain', '1984-06-25', ['Soundtrack']), group(31, 'For You', '1978-04-07'), group(34, 'Hits', '1993', ['Compilation']),
  group(35, 'Live', '1985', ['Live']), group(36, 'Undated', ''), group(38, 'For You', '1978-11'), group(37, 'Small', '1980', [], 'EP'),
  group(39, 'Purple Rain (Original Motion Picture Soundtrack)', '1984-07', ['Soundtrack'])];
const by = (n, name, date, type, more = {}) => ({ mb: PRINCE, r: 'Q' + name, name, date, type: 'x/' + type, group: mbid(n), ...more });
/** Wikidata's albums: one that MusicBrainz has too, one it does not have, and what is no album of theirs. */
const SOON = [by(33, 'Purple Rain', '1984-06-25T00:00:00Z', 'Q208569'), by(41, 'Only There', '1979-01-01T00:00:00Z', 'Q482994'), by(42, 'The Hits', '1993-01-01T00:00:00Z', 'Q482994'),
  by(43, 'On Stage', '1985-01-01T00:00:00Z', 'Q482994'), by(43, 'On Stage', '1985-01-01T00:00:00Z', 'Q209939'), by(44, 'Kiss', '1986-01-01T00:00:00Z', 'Q134556'),
  by(45, 'Purple Rain', '1984-07-01T00:00:00Z', 'Q482994', { r: 'Q2' })];
const LINKS = [['name', 'Prince'], ['website', 'http://old.prince.com/'], ['website', 'https://www.prince.com/'], ['youtube', 'UC' + 'a'.repeat(22)], ['instagram', 'prince'], ['spotify', spotifyId('prince')],
  ['bandcamp', 'bad name"><'], ['wikipedia', 'Prince (musician)']];
/** `over` replaces the answer of one service: a function per kind of question. */
const world = (over = {}, options) => sources((call) => {
  const { host, path: p, body, query } = call, sparql = p === '/sparql' ? query.get('query') : '';
  const kind = p.includes('acr-lookup') ? 'song' : p.includes('similar-artists') ? 'similar' : host === 'en.wikipedia.org' ? 'text'
    : p.endsWith('/release-group') ? 'albums' : host === 'coverartarchive.org' ? 'cover' : p === '/oembed' ? 'card' : host === 'musicbrainz.org' ? 'more'
      : /\?born/.test(sparql) ? 'records' : /P2397/.test(sparql) ? 'links' : /P436 [?]group/.test(sparql) ? 'soon' : /P463/.test(sparql) ? 'likeness' : sparql ? 'facts' : 'rest';
  const answers = {
    song: () => lookup(body, { 'Prince|Kiss': { artist: PRINCE }, 'Prince|Obia': { artist: OTHER } }),
    links: () => rows(LINKS.map(([what, value]) => ({ mb: PRINCE, item: 'Q1', what, value }))),
    text: () => ({ query: { pages: [{ title: 'Prince (musician)', extract: 'Prince was an American singer. He was great.\nMore.' }] } }),
    albums: () => ({ 'release-group-count': ALBUMS.length, 'release-groups': ALBUMS }),
    similar: () => [[11, 'The Beatles', 900], [12, 'Stevie', 400], [13, 'Bassist', 800], [14, 'Funk Band', 300], [15, 'Drummer', 700], [16, 'Soloist', 350]]
      .map(([n, name, score]) => ({ artist_mbid: mbid(n), name, score, type: n === 14 || n === 11 ? 'Group' : 'Person' })),
    likeness: () => rows([[PRINCE, 'genre', 'funk'], [PRINCE, 'genre', 'soul music'], [mbid(11), 'genre', 'beat music'], [mbid(12), 'genre', 'soul'],
      [mbid(13), 'genre', 'funk'], [mbid(13), 'band', mbid(14)], [mbid(14), 'genre', 'funk'],
      [mbid(15), 'genre', 'funk'], [mbid(15), 'works', '1'], [mbid(16), 'genre', 'funk'], [mbid(16), 'works', '60'], [mbid(12), 'spotify', 'x'], [mbid(13), 'spotify', 'x'], [mbid(15), 'spotify', 'x'], [mbid(16), 'spotify', 'x']].map(([mb, what, value]) => ({ mb, what, value }))),
    card: () => ({ title: 'Prince', thumbnail_url: 'https://image-cdn-ak.spotifycdn.com/image/x' }),
    cover: () => picture('cover'), more: () => ({ name: 'Prince', genres: [], relations: [] }), soon: () => rows(SOON), facts: () => rows([]), rest: () => [], records: () => rows([]),
  };
  return (over[kind] || answers[kind])(call);
}, options);

test('artist page: text with its licence, albums in order, close artists and official links', async () => {
  const { s, count } = world(), page = await s.artistPage('Prince', { titles: ['Kiss'] });
  assert.deepEqual([page.id, page.name, page.pending, page.again], [PRINCE, 'Prince', [], null]);
  assert.deepEqual(page.about, { text: 'Prince was an American singer. He was great.', page: 'https://en.wikipedia.org/wiki/Prince_(musician)',
    source: 'Wikipedia', shortened: true, licence: 'CC BY-SA 4.0', licenceUrl: 'https://creativecommons.org/licenses/by-sa/4.0/' });
  assert.deepEqual(page.albums.map((a) => [a.title, a.year]), [['For You', 1978], ['Purple Rain', 1984]], 'once each, and none without a date when others have one');
  assert.equal(page.albums[0].image, '/api/album-cover?id=' + mbid(31));
  assert.deepEqual(page.similar.map((a) => a.name).sort(), ['Funk Band', 'Soloist', 'Stevie'],
    'nobody without a shared genre, no member of a band on the list, and nobody known only as a member');
  assert.deepEqual(page.links[0], { kind: 'website', label: 'Website (prince.com)', url: 'https://www.prince.com/' });
  assert.deepEqual(page.links.map((l) => l.kind), ['website', 'spotify', 'youtube', 'instagram', 'wikipedia'], 'an impossible address is left out');
  const before = count('');
  await s.artistPage('Prince', { titles: ['Kiss'] });
  assert.equal(count(''), before, 'all of it is remembered');
});
test('artist page: only studio albums stand in front; soundtracks and what nobody else knows as an album come last', async () => {
  const known = (n, name, year) => by(n, name, year + '-01-01T00:00:00Z', 'Q208569'), two = [known(50, 'First', 1990), known(51, 'Second', 1995)], old = new Date().getFullYear() - 5, now = new Date().getFullYear();
  const list = [group(50, 'First', '1990'), group(51, 'Second', '1995'), group(52, 'Film', '2001', ['Soundtrack']), group(53, 'Street', '2002', ['Mixtape/Street']),
    group(54, 'A video', String(old)), group(55, 'Just out', String(now)), group(56, 'On Stage', '1999', ['Live']),
    group(57, 'Main tape', '2003', ['Mixtape/Street']), group(58, 'Third', '1996')];
  const albums = async (soon) => (await world({ albums: () => ({ 'release-groups': list }), soon }).s.artistPage('Prince', { titles: ['Kiss'] })).albums;
  const told = await albums(() => rows([...two, known(58, 'Third', 1996), known(55, 'Just out', now), by(52, 'Film', '2001-01-01T00:00:00Z', 'Q4176708'), known(57, 'Main tape', 2003)]));
  assert.deepEqual(told.filter((a) => a.other).map((a) => a.title), ['Film', 'Street', 'A video'], 'the page turns the list round, so these come last there');
  assert.deepEqual(told.map((a) => a.title), ['Film', 'Street', 'A video', 'First', 'Second', 'Third', 'Main tape', 'Just out'],
    'what Wikidata calls a studio album is one, whatever else it is');
  const unsure = await albums(() => rows([...two, known(58, 'Third', 1996)]));
  assert.deepEqual(unsure.filter((a) => a.other).map((a) => a.title), ['Film', 'Street', 'Main tape'], 'a list that lacks many of them settles nothing');
  const silent = await albums(() => new Response('{}', { status: 500 }));
  assert.deepEqual(silent.filter((a) => a.other).map((a) => a.title), ['Film', 'Street', 'Main tape']);
});
test('artist page: a similar artist is pictured without another question about them', async () => {
  const { s, count } = world({ card: ({ query }) => ({ title: /artist\/(\w+)/.exec(query.get('url'))[1] === spotifyId('stevie') ? 'Stevie' : 'Prince',
    thumbnail_url: 'https://image-cdn-ak.spotifycdn.com/image/x' }),
  likeness: () => rows([[PRINCE, 'genre', 'soul'], [mbid(12), 'genre', 'soul'], [mbid(12), 'spotify', spotifyId('stevie')]].map(([mb, what, value]) => ({ mb, what, value }))) });
  const page = await s.artistPage('Prince', { titles: ['Kiss'] });
  assert.deepEqual(page.similar, [{ id: mbid(12), name: 'Stevie' }]);
  const asked = count('/sparql'), slow = count('musicbrainz.org');
  assert.equal((await s.artistPhoto('Stevie', '', mbid(12))).source, 'spotify');
  assert.deepEqual([count('/sparql'), count('musicbrainz.org')], [asked, slow]);
});
test('artist page: albums that hold the songs sent are marked, from what is known already', async () => {
  const record = (name, group) => ({ n: 0, mb: PRINCE, r: 'Q' + group, name, date: '1984-01-01', born: '1984-01-01', group: mbid(group) });
  let found = [record('Purple Rain', 33)];
  const { s, count } = world({ records: () => rows(found) }), page = () => s.artistPage('Prince', { titles: ['Kiss', 'Obia'] });
  const marked = async () => (await page()).albums.filter((a) => 'heard' in a).map((a) => [a.title, a.heard]);
  assert.deepEqual(await marked(), [], 'nothing is known about the songs yet'); assert.equal(count('born'), 0, 'and nobody is asked for this');
  await s.artwork('Prince', 'Kiss');
  const before = count('');
  assert.deepEqual(await marked(), [['Purple Rain', true]]); assert.equal(count(''), before);
  found = [record('For You', 99)];
  await s.artwork('Prince', 'Obia');
  assert.deepEqual(await marked(), [['Purple Rain', true]], 'another record of the same name is not this one');
});
test('artist page: a slow or failing service costs only its own part, which is named', async () => {
  let up = false;
  const { s } = world({
    albums: () => (up ? { 'release-groups': ALBUMS } : new Response('{}', { status: 500 })),
    text: () => (up ? { query: { pages: [] } } : new Promise(() => {})),
  });
  const page = await s.artistPage('Prince', { titles: ['Kiss'], patience: 1500 });
  assert.deepEqual([...page.pending].sort(), ['about', 'albums']);
  assert.ok(page.again > 0); assert.equal(page.similar.length, 3);
  assert.deepEqual(page.albums.map((a) => [a.title, a.year]), [['Only There', 1979], ['Purple Rain', 1984]], 'what Wikidata knows, until MusicBrainz answers');
  assert.deepEqual(page.albums.map((a) => !!a.other), [true, false], 'studio albums lead here too');
  s.stop(); up = true;
  const next = await s.artistPage('Prince', { titles: ['Kiss'] });
  assert.deepEqual([next.pending, next.about, next.albums.map((a) => a.title)], [[], null, ['For You', 'Purple Rain']], 'then its list alone');
});
test('artist page: a resting service says when to come back', async () => {
  const { s } = world({ similar: () => new Response('{}', { status: 429, headers: { 'Retry-After': '120' } }) });
  const page = await s.artistPage('Prince', { titles: ['Kiss'] });
  assert.deepEqual(page.pending, ['similar']); assert.ok(page.again > 100 && page.again <= 120);
});
test('artist page: two artists of one name stay apart, and an unknown one gets nothing', async () => {
  const many = { more: ({ path: p }) => (p.endsWith('/artist') ? { count: 900, artists: [{ id: mbid(5), name: 'Prince' }] } : { recordings: [] }) };
  const { s } = world(many);
  assert.equal((await s.artistPage('Prince', { titles: ['Obia'] })).id, OTHER);
  assert.equal(await s.artistPage('Prince', { titles: ['Nothing known'] }), null);
  assert.equal((await s.artistPage('Prince', { id: PRINCE })).id, PRINCE);
});
test('artist page: a name written family name first is found by its sort name', async () => {
  const person = { id: mbid(6), name: '宇多田ヒカル', 'sort-name': 'Utada, Hikaru', aliases: [{ name: 'Hikaru Utada' }] };
  const byName = { more: ({ path: p }) => (p.endsWith('/artist') ? { count: 1, artists: [person] } : { recordings: [] }) };
  assert.equal((await world(byName).s.artistPage('Utada Hikaru', { titles: ['First Love'] }))?.id, mbid(6));
  const byAlias = { ...person, 'sort-name': 'x', aliases: [{ name: '宇多田光', 'sort-name': 'Utada, Hikaru' }] };
  const bySong = { more: ({ path: p }) => (p.endsWith('/recording')
    ? { recordings: [{ title: 'First Love', 'artist-credit': [{ name: person.name, artist: byAlias }] }] } : { count: 0, artists: [] }) };
  assert.equal((await world(bySong).s.artistPage('Utada Hikaru', { titles: ['First Love'] }))?.id, mbid(6));
});
test('artist page: two entries for one artist in Wikidata settle nothing', async () => {
  const links = () => rows(['Q1', 'Q2'].flatMap((item) => [['name', 'Prince'], ['wikipedia', item]].map(([what, value]) => ({ mb: PRINCE, item, what, value }))));
  const page = await world({ links }).s.artistPage('Prince', { titles: ['Kiss'] });
  assert.deepEqual([page.about, page.links], [null, null]);
});
test('artist page: a Spotify page of someone else is not linked, and EPs stand in only when there is no album', async () => {
  const { s } = world({
    card: () => ({ title: 'DJ Prince', thumbnail_url: 'https://image-cdn-ak.spotifycdn.com/image/x' }),
    albums: () => ({ 'release-groups': [ALBUMS.find((a) => a['primary-type'] === 'EP'), ALBUMS[2]] }),
  });
  const page = await s.artistPage('Prince', { titles: ['Kiss'] });
  assert.ok(!page.links.some((l) => l.kind === 'spotify')); assert.deepEqual(page.albums.map((a) => a.kind), ['EP']);
});
test('artist page: album covers come from the archive once, and only for a real id', async () => {
  const { s, count } = world();
  assert.equal((await s.albumCover(mbid(31))).toString(), 'cover'); await s.albumCover(mbid(31));
  assert.equal(count('coverartarchive.org'), 1);
  assert.equal(await world({ cover: () => new Response('', { status: 404 }) }).s.albumCover(mbid(31)), null);
  await assert.rejects(s.albumCover('../x'));
});
test('artist page: an album whose number at Spotify came with the list has its cover from there, without waiting for the archive', async () => {
  const title = { value: 'Purple Rain (Deluxe)' }, over = { card: () => ({ title: title.value, thumbnail_url: 'https://image-cdn-ak.spotifycdn.com/image/x' }),
    soon: () => rows([by(33, 'Purple Rain', '1984-06-25T00:00:00Z', 'Q208569', { id: spotifyId('rain') }), by(31, 'For You', '1978-04-07T00:00:00Z', 'Q208569')]),
    rest: ({ host }) => (host.startsWith('image') ? picture('card') : []) };
  const { s, count } = world(over);
  await s.artistPage('Prince', { titles: ['Kiss'] });
  assert.equal((await s.albumCover(mbid(33))).toString(), 'card'); assert.equal(count('coverartarchive.org'), 0);
  assert.equal((await s.albumCover(mbid(31))).toString(), 'cover', 'one without a number');
  title.value = 'Something else'; const other = world(over);
  await other.s.artistPage('Prince', { titles: ['Kiss'] });
  assert.equal((await other.s.albumCover(mbid(33))).toString(), 'cover', 'a card with another name is not it');
});
test('artist page: an album without a number at Spotify has its cover through MusicBrainz when the archive refuses', async () => {
  let name = 'For You', refuses = true;
  const over = { soon: () => rows([by(31, 'For You', '1978-04-07T00:00:00Z', 'Q208569')]), cover: () => (refuses ? new Response('', { status: 503 }) : picture('cover')),
    more: () => ({ name: 'Prince', genres: [], relations: [], releases: [{ relations: [{ url: { resource: 'https://open.spotify.com/album/' + spotifyId('foryou') } }] }] }),
    card: () => ({ title: name, thumbnail_url: 'https://image-cdn-ak.spotifycdn.com/image/x' }), rest: ({ host }) => (host.startsWith('image') ? picture('card') : []) };
  const open = async () => { const w = world(over); await w.s.artistPage('Prince', { titles: ['Kiss'] }); return w; };
  assert.equal((await (await open()).s.albumCover(mbid(31))).toString(), 'card');
  name = 'For You (2011 Remaster)'; assert.equal((await (await open()).s.albumCover(mbid(31))).toString(), 'card', 'a remaster looks the same');
  for (name of ['For You (Live)', 'For You (Deluxe Remastered Edition)']) await assert.rejects((await open()).s.albumCover(mbid(31)), 'another record is not it, and a refusal is not "there is none"');
  refuses = false; assert.equal((await (await open()).s.albumCover(mbid(31))).toString(), 'cover', 'the archive comes first when it answers');
});
test('artist page: when Spotify failed and the archive has none, the album cover is a failure, not "there is none"', async () => {
  let fails = 'card';
  const none = new Response('', { status: 500 }), { s } = world({ card: () => (fails === 'card' ? none.clone() : { title: 'Purple Rain', thumbnail_url: 'https://image-cdn-ak.spotifycdn.com/image/x' }),
    soon: () => rows([by(33, 'Purple Rain', '1984-06-25T00:00:00Z', 'Q208569', { id: spotifyId('rain') })]), cover: () => new Response('', { status: 404 }),
    rest: ({ host }) => (!host.startsWith('image') ? [] : fails ? none.clone() : picture('card')) });
  await s.artistPage('Prince', { titles: ['Kiss'] });
  await assert.rejects(s.albumCover(mbid(33))); fails = 'picture'; await assert.rejects(s.albumCover(mbid(33)));
  fails = ''; assert.equal((await s.albumCover(mbid(33))).toString(), 'card');
});
test('artist page: song covers and genres are not held up by it', async () => {
  const at = [], records = [], { s } = world({ song: ({ body }) => { at.push(body[0].recording_name); return []; },
    records: () => { records.push(at.length); return rows([]); } },
    { cacheDir: folder('turn'), pace: { 'labs.api.listenbrainz.org': 150, 'musicbrainz.org': 0, 'query.wikidata.org': 0 } });
  const all = [s.artistPage('Prince', { titles: ['Page'] }), s.artwork('Prince', 'Cover'), s.genres([{ name: 'Prince', songs: ['Genre'] }])];
  await Promise.allSettled(all);
  // A cover asks Wikidata first, and ListenBrainz only about what is not known there.
  assert.ok(records[0] <= 1, 'asked at once'); assert.ok(at.indexOf('Cover') <= 1, at.join()); assert.ok(at.indexOf('Genre') <= 2, at.join());
});
test('artist page: when ListenBrainz is late or fails, the others say who is meant', async () => {
  const performers = ({ query }) => rows(query.get('query').includes('Kiss') ? [{ artist: 'Prince', title: 'Kiss', mb: PRINCE }] : []);
  const facts = (call) => (call.query.get('query').includes('?artist ?title ?mb') ? performers(call) : rows([]));
  const began = Date.now(), silent = world({ song: () => new Promise(() => {}), facts }).s;
  assert.equal((await silent.artistPage('Prince', { titles: ['Kiss'] })).id, PRINCE); assert.ok(Date.now() - began < 2500, 'without waiting for it');
  const down = () => new Response('{}', { status: 500 });
  const more = ({ path: p }) => (p.endsWith('/recording') ? { recordings: [{ title: 'Kiss', 'artist-credit': [{ name: 'Prince', artist: { id: PRINCE } }] }] } : { artists: [] });
  assert.equal((await world({ song: down, more }).s.artistPage('Prince', { titles: ['Kiss'] })).id, PRINCE);
  const nobody = await world({ song: down, more: () => ({ recordings: [], artists: [] }) }).s.artistPage('Prince', { titles: ['Kiss'] });
  assert.deepEqual([nobody.id, nobody.pending.length], [null, 4], 'not "unknown" while someone who may know is away');
});
test('artist page: artists like this one share more than a broad genre, and can be listened to', async () => {
  const near = [['Broad', 900, 'Group'], ['Close', 500, 'Group'], ['Member', 800, 'Person'], ['Singer', 300, 'Person'], ['x'.repeat(600), 300, 'Group']];
  const genres = [[PRINCE, 'pop music'], ...['a', 'b', 'c', 'd'].map((g) => [PRINCE, 'kind ' + g]), [mbid(21), 'pop music'], ...['e', 'f', 'g', 'h', 'i'].map((g) => [mbid(21), 'kind ' + g]),
    [mbid(22), 'kind a'], [mbid(23), 'kind a'], [mbid(24), 'kind a'], [mbid(25), 'kind a']].map(([mb, value]) => ({ mb, what: 'genre', value }));
  const { s } = world({ similar: () => near.map(([name, score, type], i) => ({ artist_mbid: mbid(21 + i), name, score, type })),
    likeness: () => rows([...genres, { mb: mbid(24), what: 'spotify', value: spotifyId('singer') }]) });
  assert.deepEqual((await s.artistPage('Prince', { titles: ['Kiss'] })).similar.map((a) => a.name), ['Close', 'Singer']);
});
test('the text ends with a whole sentence', () => {
  assert.deepEqual(shorten('One is here. Two is there.'), { text: 'One is here. Two is there.', shortened: false });
  const long = 'A band ( ; born 1970) from Paris. ' + 'They made another record that year. '.repeat(30), { text, shortened } = shorten(long);
  assert.ok(text.startsWith('A band (born 1970) from Paris. They')); assert.ok(text.endsWith('year.') && text.length <= 450); assert.equal(shortened, true);
  assert.equal(shorten('  '), null);
});
test('artist page: what is there is shown soon, and a slow list from Wikidata holds the albums up once, not at every question', async () => {
  const slow = () => new Promise(() => {}), { s } = world({ soon: slow }), at = Date.now();
  const first = await s.artistPage('Prince', { titles: ['Kiss'] });
  assert.ok(Date.now() - at < 1900, 'took ' + (Date.now() - at)); assert.equal(first.again, 1); assert.ok(first.pending.includes('albums')); assert.equal(first.similar.length, 3);
  let page = first;
  while (page.pending.includes('albums') && Date.now() - at < 9000) page = await s.artistPage('Prince', { titles: ['Kiss'] });
  assert.equal(page.albums.length, 2); assert.ok(Date.now() - at < 5500, 'took ' + (Date.now() - at));
  s.stop();
});
