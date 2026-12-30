import assert from 'node:assert/strict';
import { test } from 'node:test';
import { widen } from '../src/ui/advice.js';

test('advice for a short playlist never names a choice that is already made', () => {
  const recipe = { period: null, moment: null, flavor: 'favorites', seeds: [] };
  assert.equal(widen(recipe, false), ' That is everything.');
  assert.equal(widen(recipe, true), ' For more, choose more songs by one artist.');
  assert.equal(widen({ ...recipe, flavor: 'lately' }, false), ' For more, choose Favorites.');
  assert.equal(widen({ ...recipe, flavor: 'lately', moment: 'night' }, true), ' For more, choose any time of day or more songs by one artist.');
  assert.equal(widen({ ...recipe, period: { from: 1, to: 2 } }, false), ' For more, choose a longer time.');
});
