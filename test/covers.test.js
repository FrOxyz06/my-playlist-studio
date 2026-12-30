import assert from 'node:assert/strict';
import { test } from 'node:test';
import { firstRecord } from '../server/sources/records.js';
import { lookup, mbid, picture, rows, sources, spotifyId } from './stand-ins.js';

/* Covers come from two sides at once: ListenBrainz knows the record of a song, and so does Wikidata. Neither may hold up the other. */

const A = mbid(1), B = mbid(2), never = () => new Promise(() => {});
const on = (name, year, more = {}) => (
  { mb: A, r: 'Q' + name, name, date: year + '-05-01T00:00:00Z', born: '1980-01-01T00:00:00Z', id: spotifyId(name), ...more });
const titles = new Map(['Parallel Lines', 'Other'].map((t) => [spotifyId(t), t]));
/** `records` answers for Wikidata's records of songs, by title. `listens` answers for ListenBrainz. */
const world = ({ records = {}, listens = never, archive = () => new Response('', { status: 404 }) }) => sources((call) => {
  const { host, path: p, body, query } = call, id = query.get('url')?.split('/').pop();
  if (host.startsWith('labs.')) return listens(call);
  if (host === 'coverartarchive.org') return archive(p);
  if (p === '/oembed') return { title: titles.get(id) || 'x', thumbnail_url: 'https://image-cdn-ak.spotifycdn.com/image/' + id };
  if (p !== '/sparql') return picture(p.split('/').pop());
  const text = query.get('query');
  if (!text.includes('?born')) return rows([]);
  if (!records) return new Response('{}', { status: 500 });
  return rows([...text.matchAll(/\((\d+) "[^"]*"@en "([^"]*)"@en\)/g)].flatMap(([, n, title]) => (records[title] || []).map((r) => ({ n, ...r }))));
});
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
test('covers: a record that is not on Spotify is shown from the archive', async () => {
  const records = { Kids: [on('Parallel Lines', 1980, { id: '', group: mbid(7) })] };
  const archive = (p) => (p.includes('/release-group/' + mbid(7)) ? picture('group') : new Response('', { status: 404 }));
  const { s, count } = world({ records, archive });
  assert.equal(await shown(s, 'Kids'), 'group'); assert.equal(await shown(s, 'Kids'), 'group');
  assert.equal(count('coverartarchive.org'), 1);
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
  assert.equal(pick(on('One', 1980), on('Two', 1980, { mb: B })), null, 'two artists of one name');
  assert.equal(pick(on('Shared', 1980), on('Shared', 1980, { mb: B })), 'Shared');
  assert.deepEqual(firstRecord([on('One', 1980, { group: mbid(5) }), on('One', 1981, { id: 'bad' })]), { name: 'One', albums: [spotifyId('One')], groups: [mbid(5)] });
});
