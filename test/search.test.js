import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createEngine } from '../src/core/engine.js';
import { addPlays, emptyLibrary } from '../src/core/history.js';
import { arrange, mistakes, searchLibrary } from '../src/core/search.js';

const NOW = Date.UTC(2026, 5, 1), play = (artist, title, n = 1) => Array.from({ length: n }, (_, i) => ({ artist, title, album: null, uri: null, ms: 200000, flags: 0, date: NOW - i * 86400000 }));
const make = (plays) => createEngine(addPlays(emptyLibrary(), plays).library);
const engine = make([...play('Queen', 'Bohemian Rhapsody', 2), ...play('Tool', 'Ænema', 2), ...play('Björk', 'Jóga', 3), ...play('Stevie Wonder', 'Isn’t She Lovely', 9), ...play('The Beatles', 'Help!', 4), ...play('Adele', 'Hello', 5), ...play('Lionel Richie', 'Hallo', 9), ...play('Sigur Rós', 'Hoppípolla', 2)]);
const titles = (q) => searchLibrary(engine, q).songs.map((t) => t.title);

test('search forgives small typing errors', () => {
  for (const [q, title] of [['bohemian rapsody', 'Bohemian Rhapsody'], ['bohemain', 'Bohemian Rhapsody'], ['aenema', 'Ænema'], ['anema', 'Ænema'], ['stevie wonde lovley', 'Isn’t She Lovely'], ['beatels help', 'Help!'], ['joga bjrok', 'Jóga'], ['hopipolla', 'Hoppípolla']]) assert.equal(titles(q)[0], title, q);
  assert.equal(searchLibrary(engine, 'beetles').artists[0].name, 'The Beatles');
});
test('an album finds their own songs of it, after the ones that fit by themselves', () => {
  const on = (album, plays) => plays.map((p) => ({ ...p, album }));
  const mine = make([...on('The Dark Side of the Moon', [...play('Pink Floyd', 'Time', 2), ...play('Pink Floyd', 'Money', 5)]), ...play('Pink Floyd', 'Hey You', 9), ...play('Lunatic', 'Dark Side of the Moon'), ...on('Hello', play('Lunatic', 'Howl', 9))]);
  const found = (q) => searchLibrary(mine, q).songs.map((t) => [t.title, !!t.onAlbum, !!t.near]);
  assert.deepEqual(found('dark side of the moon'), [['Dark Side of the Moon', false, false], ['Money', true, false], ['Time', true, false]]);
  assert.deepEqual(found('pink floyd dark side'), [['Money', true, false], ['Time', true, false]]);
});
test('exact answers come first, and nonsense finds nothing', () => {
  assert.deepEqual(titles('hello').slice(0, 2), ['Hello', 'Hallo'], 'the song as typed comes before a more played near miss');
  assert.deepEqual(titles('xqzwv'), []); assert.deepEqual(titles('abc'), []); assert.deepEqual(titles('!!!'), []);
});
test('an exact answer comes before near misses of any type', () => {
  const near = make([...play('Coldplay', 'Yellow', 40), ...play('Yello', 'Oh Yeah', 2), ...play('Dolly Parton', 'Jolene', 4), ...play('Jolee Gordon', 'Rain', 9)]);
  /** The one list people see: artists, then songs, then genres. */
  const seen = (q, genres = [], outside = []) => {
    const { artists, songs } = searchLibrary(near, q), item = (t) => ({ title: t.title, detail: t.artist, near: t.near });
    const mine = [...artists.map((a) => ({ title: a.name, detail: 'Artist', near: a.near })), ...songs.map(item), ...genres.map((title) => ({ title, detail: 'Genre' }))];
    return arrange(q, ['', mine], ['Elsewhere', outside]).flatMap(([, list]) => list.map((x) => x.title));
  };
  assert.deepEqual(seen('yellow').slice(0, 2), ['Yellow', 'Yello']);
  assert.deepEqual(seen('jolene').slice(0, 2), ['Jolene', 'Jolee Gordon']);
  assert.equal(seen('yelloe', ['yelloe core'])[0], 'yelloe core', 'a genre too');
  assert.equal(seen('jolenes', [], [{ title: 'Jolenes', detail: 'Someone' }])[0], 'Jolenes', 'found elsewhere, as typed');
  assert.equal(seen('jolenes', [], [{ title: 'Other', detail: 'Someone' }])[0], 'Jolene', 'a guess from the history beats a guess from elsewhere');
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
