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
const LINKS = [['website', 'https://prince.com/'], ['youtube', 'UC' + 'a'.repeat(22)], ['instagram', 'prince'], ['spotify', spotifyId('prince')],
  ['bandcamp', 'bad name"><'], ['wikipedia', 'Prince (musician)']];
/** `over` replaces the answer of one service: a function per kind of question. */
const world = (over = {}, options) => sources((call) => {
  const { host, path: p, body, query } = call, sparql = p === '/sparql' ? query.get('query') : '';
  const kind = p.includes('acr-lookup') ? 'song' : p.includes('similar-artists') ? 'similar' : host === 'en.wikipedia.org' ? 'text'
    : p.endsWith('/release-group') ? 'albums' : host === 'coverartarchive.org' ? 'cover' : p === '/oembed' ? 'card' : host === 'musicbrainz.org' ? 'more'
      : /\?born/.test(sparql) ? 'records' : /P2397/.test(sparql) ? 'links' : /P463/.test(sparql) ? 'likeness' : sparql ? 'facts' : 'rest';
  const answers = {
    song: () => lookup(body, { 'Prince|Kiss': { artist: PRINCE }, 'Prince|Obia': { artist: OTHER } }),
    links: () => rows(LINKS.map(([what, value]) => ({ mb: PRINCE, item: 'Q1', what, value }))),
    facts: () => rows([{ mb: PRINCE, what: 'name', value: 'Prince' }]),
    text: () => ({ query: { pages: [{ title: 'Prince (musician)', extract: 'Prince was an American singer. He was great.\nMore.' }] } }),
    albums: () => ({ 'release-group-count': ALBUMS.length, 'release-groups': ALBUMS }),
    similar: () => [[11, 'The Beatles', 900], [12, 'Stevie', 400], [13, 'Bassist', 800], [14, 'Funk Band', 300], [15, 'Drummer', 700], [16, 'Soloist', 350]]
      .map(([n, name, score]) => ({ artist_mbid: mbid(n), name, score })),
    likeness: () => rows([[PRINCE, 'genre', 'funk'], [PRINCE, 'genre', 'soul music'], [mbid(11), 'genre', 'beat music'], [mbid(12), 'genre', 'soul'],
      [mbid(13), 'genre', 'funk'], [mbid(13), 'band', mbid(14)], [mbid(14), 'genre', 'funk'],
      [mbid(15), 'genre', 'funk'], [mbid(15), 'works', '1'], [mbid(16), 'genre', 'funk'], [mbid(16), 'works', '60']].map(([mb, what, value]) => ({ mb, what, value }))),
    card: () => ({ title: 'Prince', thumbnail_url: 'https://image-cdn-ak.spotifycdn.com/image/x' }),
    cover: () => picture('cover'), more: () => ({ name: 'Prince', genres: [], relations: [] }), rest: () => [], records: () => rows([]),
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
  assert.deepEqual(page.links.map((l) => l.kind), ['website', 'spotify', 'youtube', 'instagram', 'wikipedia'], 'an impossible address is left out');
  const before = count('');
  await s.artistPage('Prince', { titles: ['Kiss'] });
  assert.equal(count(''), before, 'all of it is remembered');
});
test('artist page: a slow or failing service costs only its own part, which is named', async () => {
  let up = false;
  const { s } = world({
    albums: () => (up ? { 'release-groups': ALBUMS } : new Response('{}', { status: 500 })),
    text: () => (up ? { query: { pages: [] } } : new Promise(() => {})),
  });
  const page = await s.artistPage('Prince', { titles: ['Kiss'], patience: 1500 });
  assert.deepEqual([...page.pending].sort(), ['about', 'albums']);
  assert.ok(page.again > 0); assert.equal(page.albums, null); assert.equal(page.similar.length, 3);
  s.stop(); up = true;
  const next = await s.artistPage('Prince', { titles: ['Kiss'] });
  assert.deepEqual([next.pending, next.about, next.albums.length], [[], null, 2]);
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
  const links = () => rows(['Q1', 'Q2'].map((item) => ({ mb: PRINCE, item, what: 'wikipedia', value: item })));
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
test('artist page: song covers and genres are not held up by it', async () => {
  const at = [], records = [], { s } = world({ song: ({ body }) => { at.push(body[0].recording_name); return []; },
    records: () => { records.push(at.length); return rows([]); } },
    { cacheDir: folder('turn'), pace: { 'labs.api.listenbrainz.org': 60, 'musicbrainz.org': 0, 'query.wikidata.org': 0 } });
  const all = [s.artistPage('Prince', { titles: ['Page'] }), s.artwork('Prince', 'Cover'), s.genres([{ name: 'Prince', songs: ['Genre'] }])];
  await Promise.allSettled(all);
  // A cover asks Wikidata first, and ListenBrainz only about what is not known there.
  assert.ok(records[0] <= 1, 'asked at once'); assert.ok(at.indexOf('Cover') <= 1, at.join()); assert.ok(at.indexOf('Genre') <= 2, at.join());
});
test('the text ends with a whole sentence', () => {
  assert.deepEqual(shorten('One is here. Two is there.'), { text: 'One is here. Two is there.', shortened: false });
  const long = 'A band ( ; born 1970) from Paris. ' + 'They made another record that year. '.repeat(30), { text, shortened } = shorten(long);
  assert.ok(text.startsWith('A band (born 1970) from Paris. They')); assert.ok(text.endsWith('year.') && text.length <= 450); assert.equal(shortened, true);
  assert.equal(shorten('  '), null);
});
