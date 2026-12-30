import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createEngine } from '../src/core/engine.js';
import { addPlays, emptyLibrary } from '../src/core/history.js';
import { mistakes, searchLibrary } from '../src/core/search.js';

const NOW = Date.UTC(2026, 5, 1), play = (artist, title, n = 1) => Array.from({ length: n }, (_, i) => ({ artist, title, album: null, uri: null, ms: 200000, flags: 0, date: NOW - i * 86400000 }));
const make = (plays) => createEngine(addPlays(emptyLibrary(), plays).library);
const engine = make([...play('Queen', 'Bohemian Rhapsody', 2), ...play('Tool', 'Ænema', 2), ...play('Björk', 'Jóga', 3), ...play('Stevie Wonder', 'Isn’t She Lovely', 9), ...play('The Beatles', 'Help!', 4), ...play('Adele', 'Hello', 5), ...play('Lionel Richie', 'Hallo', 9), ...play('Sigur Rós', 'Hoppípolla', 2)]);
const titles = (q) => searchLibrary(engine, q).songs.map((t) => t.title);

test('search forgives small typing errors', () => {
  for (const [q, title] of [['bohemian rapsody', 'Bohemian Rhapsody'], ['bohemain', 'Bohemian Rhapsody'], ['aenema', 'Ænema'], ['anema', 'Ænema'], ['stevie wonde lovley', 'Isn’t She Lovely'], ['beatels help', 'Help!'], ['joga bjrok', 'Jóga'], ['hopipolla', 'Hoppípolla']]) assert.equal(titles(q)[0], title, q);
  assert.equal(searchLibrary(engine, 'beetles').artists[0].name, 'The Beatles');
});
test('exact answers come first, and nonsense finds nothing', () => {
  assert.deepEqual(titles('hello').slice(0, 2), ['Hello', 'Hallo'], 'the song as typed comes before a more played near miss');
  assert.deepEqual(titles('xqzwv'), []); assert.deepEqual(titles('abc'), []); assert.deepEqual(titles('!!!'), []);
});
test('mistakes are counted against the start of a word, swaps as one', () => {
  assert.equal(mistakes('rapsody', 'rhapsody', 2), 1); assert.equal(mistakes('raps', 'rhapsody', 1), 1); assert.equal(mistakes('recieve', 'receive', 2), 1);
  assert.equal(mistakes('queen', 'green', 1), 2); assert.equal(mistakes('abcdefgh', 'zzzzzzzz', 2), 3);
});
test('a mistyped search stays quick in a very large history', () => {
  const syllables = 'ka lo mi ra ten sul var ben dor fi gan hel'.split(' '), word = (n) => syllables[n % 12] + syllables[(n / 12 | 0) % 12] + syllables[(n / 144 | 0) % 12];
  const plays = Array.from({ length: 200000 }, (_, i) => ({ artist: word(i % 1700) + ' ' + word(i % 1300), title: word(i * 7 % 1728) + ' ' + word(i % 1601) + ' ' + (i % 33000), album: null, uri: null, ms: 200000, flags: 0, date: NOW - i * 60000 }));
  const big = make([...plays, ...play('Queen', 'Bohemian Rhapsody', 2)]);
  searchLibrary(big, 'bohemain rapsody'); // builds the word list once
  const began = performance.now(), found = searchLibrary(big, 'bohemain rapsody').songs[0], took = performance.now() - began;
  assert.equal(found.title, 'Bohemian Rhapsody'); assert.ok(took < 150, Math.round(took) + ' ms'); console.log(`${big.library.tracks.length} songs, ${Math.round(took)} ms`);
});
