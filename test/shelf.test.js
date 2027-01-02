import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ownName, tellApart } from '../src/core/shelf.js';

const list = (id, name, artists, created = Date.UTC(2026, 0, 5, 12)) =>
  ({ id, name, created, tracks: artists.map((artist, i) => ({ artist, title: 'T' + i, key: artist + i })) });
const details = (...lists) => [...tellApart(lists).values()];

test('a playlist kept under a name the app gave gets a number when that name is taken', () => {
  assert.equal(ownName('Favorites', []), 'Favorites');
  assert.equal(ownName('Favorites', ['Lately', 'favorites']), 'Favorites 2');
  assert.equal(ownName('Favorites', ['Favorites', 'Favorites 2']), 'Favorites 3');
});
test('playlists with one name differ in the line below it, by the first thing that differs', () => {
  assert.deepEqual(details(list('a', 'Lately', ['A']), list('b', 'Party', ['A', 'B'])), ['1 song', '2 songs']);
  assert.deepEqual(details(list('a', 'Party', ['A']), list('b', 'Party', ['A', 'B'])), ['1 song', '2 songs']);
  assert.deepEqual(details(list('a', 'Party', ['A', 'B']), list('b', 'party ', ['C', 'B'])), ['A and B', 'C and B']);
  const [one, two] = details(list('a', 'Party', ['A']), list('b', 'Party', ['A'], Date.UTC(2026, 2, 9, 12)));
  assert.match(one, /5 January/); assert.match(two, /9 March/);
  assert.deepEqual(details(list('a', 'Party', ['A']), list('b', 'Party', ['A'])), ['1 song, number 1', '1 song, number 2']);
});
