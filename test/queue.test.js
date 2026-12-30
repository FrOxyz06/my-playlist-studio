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
