import assert from 'node:assert/strict';
import { test } from 'node:test';
import { repeating } from '../src/ui/repeat.js';

test('a task asked for again while it runs is repeated once, and remembers that the connection came back', async () => {
  const runs = [], ends = [], rest = () => new Promise((r) => setTimeout(r));
  const run = repeating((fresh) => { runs.push(fresh); return new Promise((r) => ends.push(r)); });
  run(); run(true); run();
  ends[0](); await rest();
  assert.deepEqual(runs, [false, true]);
  ends[1](); await rest();
  assert.equal(runs.length, 2);
  run(); assert.deepEqual(runs, [false, true, false], 'the next one is an ordinary one again');
});
