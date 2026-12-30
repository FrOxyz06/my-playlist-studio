import assert from 'node:assert/strict';
import { test } from 'node:test';
import { live, setUp } from './saving-model.js';

setUp();
for (const [kind, lives] of [['spotify', 2000], ['youtube', 4000]]) test(`${kind}: ${lives} random lives of a playlist lose no song added by hand, make no copy unasked, and end right`, async () => {
  for (let seed = 1; seed <= lives; seed++) { const wrong = await live(kind, seed); assert.equal(wrong, null, JSON.stringify(wrong, null, 1)); }
});
