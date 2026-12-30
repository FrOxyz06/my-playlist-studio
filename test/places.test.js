import assert from 'node:assert/strict';
import { test } from 'node:test';
import { leanings, nearHome } from '../src/core/places.js';

const many = (area, n) => Array(n).fill(area);
const song = (artist, score) => ({ artist, title: 'T', act: artist, key: artist + '|t', score });

test('a clear part of the favorites from countries that share a language counts, whatever the mix of countries', () => {
  const lean = leanings(['Morocco', 'Algeria', 'France', 'Belgium', ...many('United States', 4)]);
  assert.ok(lean('France') > 1); assert.ok(lean('Tunisia') > 1); assert.equal(lean('Sweden'), 1); assert.equal(lean(null), 1);
});
test('one or two artists from somewhere are no lean, and English needs no help', () => {
  assert.equal(leanings(['France', 'Sweden', ...many('United States', 4)]), null);
  assert.equal(leanings(['France', 'France', null, null]), null);
  assert.equal(leanings([...many('United Kingdom', 5), 'Canada', 'Ireland']), null);
});
test('new songs from there move up, and none is left out', async () => {
  const from = { hit: 'United States', near: 'Japan', unknown: null }, asked = [];
  const ask = async (songs) => { asked.push(songs.length); return songs.map(([artist]) => from[artist]); };
  const home = ['Japan', 'Japan', 'Japan'], pool = [song('hit', 1), song('unknown', 0.9), song('near', 0.8)];
  const moved = await nearHome(pool, Promise.resolve(home), ask);
  assert.deepEqual(moved.map((t) => t.artist), ['near', 'hit', 'unknown']); assert.deepEqual(asked, [3]);
  assert.equal(await nearHome(pool, ['United States', 'United States', 'United States'], ask), pool); assert.equal(asked.length, 1, 'nothing more is asked without a lean');
  assert.equal(await nearHome(pool, home, async () => { throw new Error('offline'); }), pool, 'a failure changes nothing');
});
