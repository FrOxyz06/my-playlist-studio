import assert from 'node:assert/strict';
import { test } from 'node:test';
import { shareRequests, arriving, createQueue, LATE } from '../src/ui/queue.js';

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
  order.length = 0; // faces give nothing, covers 1, the leading one 2
  await Promise.all([go('first'), go('face'), go('cover', { ahead: 1 }), go('next cover', { ahead: 1 }), go('leading', { ahead: 2 })]);
  assert.deepEqual(order, ['first', 'leading', 'cover', 'next cover', 'face']);
  const three = createQueue(3); let now = 0, most = 0;
  await Promise.all(Array.from({ length: 12 }, () => three(async () => {
    most = Math.max(most, ++now); await new Promise((r) => setTimeout(r, 2)); now--;
  })));
  assert.equal(most, 3);
});
test('a picture under way is asked for again until it is there, and one that is "not yet" at once with pauses, for a limited time', async () => {
  const now = Date.now, waits = [];
  let clock = now(), asked = 0;
  Date.now = () => clock;
  try {
    const line = createQueue(1), wait = async (ms) => { waits.push(ms); clock += ms; };
    assert.equal(await arriving(line, async (again) => { asked++; clock += 1200; return again < 5 ? LATE : 'picture'; }, { wait }), 'picture');
    assert.deepEqual([asked, waits], [6, []], 'the wait for the answer is pause enough');
    assert.equal(await arriving(line, async (again) => { clock += 250; return again ? 'picture' : LATE; }, { wait }), 'picture');
    assert.deepEqual(waits.splice(0), [50], 'the server already waited 250 ms of the first 300 ms');
    asked = 0; const from = clock;
    assert.equal(await arriving(line, async () => { asked++; return LATE; }, { wait }), LATE);
    assert.ok(asked <= 20 && clock - from <= 15000, asked + ' times'); assert.ok(waits[0] >= 300 && waits.at(-1) === 1000);
    assert.equal(await arriving(line, async () => null, { wait }), null, 'a failure is not asked about again here');
    let here = true; asked = 0;
    assert.equal(await arriving(line, async () => { asked++; here = false; return LATE; }, { wanted: () => here, wait }), LATE); assert.equal(asked, 1);
  } finally { Date.now = now; }
});

test('shared covers survive navigation, skip abandoned work and release finished requests', async () => {
  const share = shareRequests();
  let calls = 0, attached = true;
  const start = (needed) => { calls++; return needed() && 'image'; };
  const first = share('a', () => attached, start);
  attached = false;
  const second = share('a', () => true, start);
  assert.equal(await first, 'image');
  assert.equal(await second, 'image');
  assert.equal(calls, 1);
  assert.equal(await share('a', () => false, start), null);
  assert.equal(await share('a', () => true, start), 'image');
  assert.equal(calls, 2);
});
