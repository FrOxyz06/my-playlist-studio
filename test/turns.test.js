import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createTurns } from '../src/core/turns.js';

const tick = () => new Promise((r) => setTimeout(r));

test('slow requests wait their turn, and songs that left the screen are never asked for', async () => {
  const inTurn = createTurns(2), asked = [], finish = {}, onScreen = new Set(['a', 'b', 'c', 'e']);
  const want = (n) => inTurn(() => (onScreen.has(n) ? (asked.push(n), new Promise((r) => { finish[n] = r; })) : null));
  const all = ['a', 'b', 'c', 'e'].map(want);
  await tick();
  assert.deepEqual(asked, ['a', 'b']);
  onScreen.delete('c');
  finish.a('A');
  await tick();
  assert.deepEqual(asked, ['a', 'b', 'e'], 'whoever left does not hold up the next one');
  finish.b('B'); finish.e('E');
  assert.deepEqual(await Promise.all(all), ['A', 'B', null, 'E']);
});
test('a failed task lets the next one through, and the most important one does not queue', async () => {
  const inTurn = createTurns(1), order = [];
  const failed = inTurn(() => { throw new Error('x'); }), small = inTurn(() => order.push('small'));
  const big = inTurn(() => order.push('big'), { ahead: true });
  await assert.rejects(failed);
  await Promise.all([small, big]);
  assert.deepEqual(order, ['big', 'small']);
});
