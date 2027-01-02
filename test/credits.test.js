import assert from 'node:assert/strict';
import { test } from 'node:test';
import { alternatives, compose } from '../src/core/compose.js';
import { blend } from '../src/core/blend.js';
import { everyone, leadOf } from '../src/core/credits.js';
import { mergeCandidates } from '../src/core/discover.js';
import { createEngine } from '../src/core/engine.js';
import { addPlays, emptyLibrary } from '../src/core/history.js';
import { artistKey, songKey } from '../src/core/text.js';

const NOW = Date.UTC(2026, 5, 1), never = (...names) => ({ songs: new Set(), artists: new Set(names.map(artistKey)) });
const listener = (songs, options) => {
  const plays = songs.flatMap(([artist, title]) =>
    [1, 2, 3].map((ago) => ({ artist, title, ms: 200000, flags: 0, date: NOW - ago * 86400000 })));
  return { ...createEngine(addPlays(emptyLibrary(), plays).library, options), clock: NOW };
};
const from = (artist, title) => ({ title, artist, key: songKey(artist, title), weight: 1 });
const offered = (engine, tracks) => mergeCandidates(engine,
  [{ anchor: from('Somebody', 'Start'), tracks: tracks.map(([artist, title]) => ({ artist, title })) }]);
const WHOLE = ['Tyler, The Creator', 'Earth, Wind & Fire', 'Simon & Garfunkel', 'Florence + The Machine'];

test('a song already played is not new because its guests are named', () => {
  const engine = listener([['Travis Scott', 'goosebumps (feat. Kendrick Lamar)'], ['Future', 'Life Is Good']]);
  const pool = offered(engine, [['Travis Scott feat. Kendrick Lamar', 'goosebumps'], ['Travis Scott, Kendrick Lamar', 'goosebumps'],
    ['Drake & Future', 'Life Is Good'], ['Travis Scott feat. Drake', 'SICKO MODE']]);
  assert.deepEqual(pool.map((t) => t.title), ['SICKO MODE']);
  assert.ok(pool[0].knownArtist, 'and its leading artist is known');
  const raw = [{ artist: 'Travis Scott feat. Kendrick Lamar', title: 'goosebumps', key: 'travisscottfeatkendricklamar|goosebumps',
    score: 1 }];
  assert.ok(!compose(engine, { newness: 1, length: 3 }, raw).tracks.some((t) => t.isNew), 'nor when it comes from an older pool');
});
test('one song under two credits is offered once', () => {
  const pool = offered(listener([['Drake', 'One']]), [['Travis Scott feat. Kendrick Lamar', 'goosebumps'], ['Travis Scott', 'goosebumps']]);
  assert.equal(pool.length, 1);
});
test('"never" covers every credited artist, in new and in familiar songs', () => {
  const engine = listener([['SZA', 'Kill Bill'], ['Travis Scott', 'goosebumps (feat. Kendrick Lamar)'],
    ['Rihanna', 'LOYALTY. (with Kendrick Lamar)']],
    { never: never('Drake', 'Kendrick Lamar') });
  const pool = offered(engine, [['Drake & Future', 'Sicko'], ['Future feat. Drake', 'Two'], ['Rihanna', 'Work (feat. Drake)'],
    ['Drake x Yebba', 'Three'], ['Future', 'Mask Off']]);
  const { tracks } = compose(engine, { newness: 0.5, length: 10 }, pool);
  assert.deepEqual(tracks.map((t) => t.title).sort(), ['Kill Bill', 'Mask Off']);
  assert.ok(alternatives(engine, { newness: 1 }, tracks, 0, pool).every((t) => !/Drake/.test(t.artist + t.title)));
  const friend = { name: 'Sam', songs: [['Drake & Future', 'Sicko'],
    ['Lorde', 'Royals']].map(([artist, title]) => ({ artist, title, key: songKey(artist, title), strength: 1 })) };
  const mix = blend(engine, friend, { length: 9, perArtist: 3, seeds: [], exclude: [] }, engine.never);
  assert.ok(mix.some((t) => t.title === 'Royals') && !mix.some((t) => t.title === 'Sicko'));
});
test('the limit per artist counts songs with guests', () => {
  const engine = listener([['Drake', 'One']]), names = ['Drake', 'Drake & Future', 'Drake feat. Wizkid', 'Drake, 21 Savage', 'Drake x Yebba'];
  const pool = offered(engine, [...names.map((name, i) => [name, 'New ' + i]), ['Lorde', 'Royals'], ['Muse', 'Uprising']]);
  const { tracks } = compose(engine, { newness: 1, length: 8, perArtist: 1 }, pool);
  assert.equal(tracks.filter((t) => t.artist.startsWith('Drake')).length, 1);
});
test('acts whose name reads like several people stay whole', () => {
  for (const name of WHOLE) {
    assert.equal(leadOf(name), name);
    assert.equal(leadOf(name, (key) => ['tyler', 'earth', 'simon', 'florence', 'fire'].includes(key)), name,
      name + ' with a namesake in the history');
    assert.equal(leadOf(name + ' feat. Drake'), name);
    assert.equal(leadOf('Drake & ' + name, (key) => key === 'drake'), 'Drake');
    assert.deepEqual(everyone(name), [artistKey(name)]);
    assert.ok(everyone('Drake & ' + name).includes(artistKey(name)));
    const engine = listener([[name, 'Known']], { never: never('Earth', 'Tyler', 'Simon', 'Fire') });
    const pool = offered(engine, [[name, 'Known'], [name, 'Other']]);
    assert.deepEqual(pool.map((t) => [t.title, t.artist, t.knownArtist]), [['Other', name, true]]);
    assert.ok(compose(engine, { newness: 1, length: 3 }, pool).tracks.some((t) => t.title === 'Other'));
  }
  assert.equal(leadOf('Alder & Ash'), 'Alder & Ash', 'an unknown duo is a duo');
  assert.equal(leadOf('Drake & Future', (key) => key === 'future'), 'Drake');
  assert.equal(leadOf('Lil Nas X'), 'Lil Nas X');
});
test('a song already played is not new under a longer name of its artist', () => {
  const engine = listener([['Gims', 'Sapés comme jamais'], ['Sia', 'Chandelier']]);
  const pool = offered(engine, [['Maître Gims feat. Niska', 'Sapés comme jamais'], ['Maître Gims', 'Bella'], ['Sianna', 'Chandelier']]);
  assert.deepEqual(pool.map((t) => t.title).sort(), ['Bella', 'Chandelier'], 'names of three letters are too short to tell');
});
