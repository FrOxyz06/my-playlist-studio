import assert from 'node:assert/strict';
import { test } from 'node:test';
import { widen, fewOwn } from '../src/ui/advice.js';

test('advice for a short playlist never names a choice that is already made', () => {
  const recipe = { period: null, moment: null, flavor: 'favorites', seeds: [] };
  assert.equal(widen(recipe, false), ' That is everything.');
  assert.equal(widen(recipe, true), ' For more, choose more songs by one artist.');
  assert.equal(widen({ ...recipe, flavor: 'lately' }, false), ' For more, choose Favorites.');
  assert.equal(widen({ ...recipe, flavor: 'lately', moment: 'night' }, true), ' For more, choose any time of day or more songs by one artist.');
  assert.equal(widen({ ...recipe, period: { from: 1, to: 2 } }, false), ' For more, choose a longer time.');
});
test('a list from artists with few songs of theirs says why, and blames the history only when nothing else was asked', () => {
  const say = (from, ...artists) => fewOwn({ from, artists: artists.map(([name, got]) => ({ name, got, wanted: 10 })) });
  assert.equal(say('history', ['Daft Punk', 1]), 'Your history holds only one song by Daft Punk, so others fill the rest.');
  assert.equal(say('history', ['Daft Punk', 1], ['Adele', 3]), 'Your history holds only one song by Daft Punk and 3 by Adele, so others fill the rest.');
  assert.equal(say('history', ['Adele', 0]), 'Your history holds no songs by Adele, so others fill the rest.');
  assert.equal(say('new', ['Adele', 1]), 'Only one song by Adele was found, so others fill the rest.');
  assert.equal(say('both', ['Adele', 0], ['Queen', 2]), 'Only 2 songs by Queen and none by Adele were found, so others fill the rest.');
});
