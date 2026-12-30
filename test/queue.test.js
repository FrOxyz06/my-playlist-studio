import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createQueue } from '../src/ui/queue.js';

test('slow requests wait their turn, and songs that left the screen are never asked for', async () => {
  const ask = createQueue(2), asked = [], finish = {}; let onScreen = true;
  const want = (n, wanted) => ask(() => { asked.push(n); return new Promise((r) => { finish[n] = r; }); }, wanted), tick = () => new Promise((r) => setTimeout(r));
  const a = want('a'), b = want('b'), gone = ['c', 'd'].map((n) => want(n, () => onScreen)); await tick(); assert.deepEqual(asked, ['a', 'b']);
  onScreen = false; const e = want('e'); assert.deepEqual(await Promise.all(gone), [null, null], 'they leave at once, not when their turn comes');
  finish.a('A'); assert.equal(await a, 'A'); await tick(); assert.deepEqual(asked, ['a', 'b', 'e']); finish.b(); finish.e('E'); await b; assert.equal(await e, 'E');
});
test('a failed request gives no answer and lets the next one through', async () => {
  const ask = createQueue(1); assert.equal(await ask(() => { throw new Error('x'); }), null); assert.equal(await ask(async () => 1), 1);
});
test('the leading picture does not queue behind the small ones, and never more than the limit are asked for', async () => {
  const ask = createQueue(1), order = [], go = (name, options) => ask(async () => { order.push(name); }, undefined, options);
  await Promise.all([go('a'), go('b'), go('c'), go('big', { ahead: true })]); assert.deepEqual(order, ['a', 'big', 'b', 'c']);
  const three = createQueue(3); let now = 0, most = 0;
  await Promise.all(Array.from({ length: 12 }, () => three(async () => {
    most = Math.max(most, ++now); await new Promise((r) => setTimeout(r, 2)); now--;
  })));
  assert.equal(most, 3);
});
