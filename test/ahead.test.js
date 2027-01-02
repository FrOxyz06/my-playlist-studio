import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAhead } from '../server/sources/ahead.js';
import { folder, lookup, mbid, picture, rows, sources, spotifyId } from './stand-ins.js';

/* Getting the artists ready that someone plays most: free covers land on disk, and it never stands in the way of a page. */

const PRINCE = mbid(1), ARTISTS = [{ name: 'Prince', songs: ['Kiss'] }];
const ALBUMS = Array.from({ length: 9 }, (_, i) => ({ id: mbid(30 + i), title: 'Album ' + i, 'first-release-date': String(1980 + i), 'primary-type': 'Album', 'secondary-types': [] }));
const answer = ({ host, path, body, query }) => {
  if (path.includes('acr-lookup')) return lookup(body, { 'Prince|Kiss': { artist: PRINCE } });
  if (host === 'coverartarchive.org') return picture('free');
  if (path === '/oembed') return { title: 'Prince', thumbnail_url: 'https://image-cdn-ak.spotifycdn.com/image/x' };
  if (host.startsWith('image')) return picture('card');
  if (path.endsWith('/release-group')) return { 'release-group-count': ALBUMS.length, 'release-groups': ALBUMS };
  if (host === 'musicbrainz.org') return { name: 'Prince', genres: [], relations: [] };
  if (path === '/sparql') return rows(/P2397/.test(query.get('query')) ? [{ mb: PRINCE, item: 'Q1', what: 'name', value: 'Prince' }, { mb: PRINCE, item: 'Q1', what: 'spotify', value: spotifyId('prince') }] : []);
  return [];
};
const calm = { calm: 0, rest: 0 };
/** Its timers never keep a program open. In the app the window and the local service do; here Node 22 would stop halfway through a test. */
const heldOpen = (work) => async () => { const open = setInterval(() => {}, 1000); try { await work(); } finally { clearInterval(open); } };

test('ahead: the albums an artist page shows first are on disk, so the next start asks nobody for them', heldOpen(async () => {
  const cacheDir = folder(), first = sources(answer, { cacheDir, calm });
  await first.s.ahead(ARTISTS);
  const asked = first.calls.filter((c) => c.host === 'coverartarchive.org').map((c) => c.path.split('/')[2]);
  assert.deepEqual([...asked].sort(), ALBUMS.slice(-6).map((a) => a.id), 'the six newest, each once');
  const next = sources(answer, { cacheDir, calm });
  for (const id of asked) assert.equal((await next.s.albumCover(id)).toString(), 'free');
  await next.s.ahead(ARTISTS);
  assert.equal(next.count('coverartarchive.org'), 0);
}));

test('ahead: it waits while a page asks for something, and a failed step does not end it', heldOpen(async () => {
  const order = [], step = (name, result) => async () => { order.push(name); if (name === 'photo') throw new Error('busy'); return result; };
  const { ahead, seen } = createAhead({ artistPage: step('page', { pending: [], albums: [{ id: 'a' }] }), artistPhoto: step('photo'), artistImage: step('image'),
    artwork: step('song'), saveAlbum: step('album') }, { calm: 20, rest: 0 });
  let finish; const shown = seen(() => new Promise((r) => { finish = r; }))();
  const ready = ahead(ARTISTS);
  await new Promise((r) => setTimeout(r, 80)); assert.deepEqual(order, [], 'the page is still loading');
  finish(); await shown; await ready;
  assert.deepEqual(order, ['page', 'photo', 'song', 'album']);
}));

test('ahead: it ends when lookups are turned off or the cache is emptied, and a newer list replaces an older one', heldOpen(async () => {
  for (const end of ['stop', 'clearCache', 'ahead']) {
    const { s, calls } = sources(answer, { calm: { calm: 30, rest: 0 } }), running = s.ahead(ARTISTS);
    await s[end]([]); await running;
    assert.ok(!calls.some((c) => c.host === 'coverartarchive.org'), end + ': no step follows the one under way');
  }
}));

test('ahead: without a yes to the newer text it sends no song to Wikidata and nothing to Wikipedia', heldOpen(async () => {
  const { s, calls } = sources(answer, { calm, agreed: false });
  await s.ahead(ARTISTS);
  assert.ok(calls.length > 0); assert.ok(!calls.some((c) => c.host.endsWith('wikipedia.org')));
  assert.ok(!calls.some((c) => c.host.endsWith('wikidata.org') && /Kiss/i.test(c.query.get('query'))));
}));
