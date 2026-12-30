import assert from 'node:assert/strict';
import { test } from 'node:test';
import { between, gather, nudge } from '../src/core/picking.js';

const list = [...'abcdef'], to = (...args) => gather(list, ...args).join('');

test('chosen songs land together where they are dropped, and every place can be reached', () => {
  assert.equal(to([1, 3], 5), 'acefbd');
  assert.equal(to([1, 3], 0), 'bdacef');
  assert.equal(to([0], 2), 'bcadef', 'one song moves the same way');
  assert.equal(to([4], 1), 'aebcdf');
  assert.equal(to([1, 2], 2), 'abcdef', 'dropped on themselves, nothing changes');
  assert.equal(list.join(''), 'abcdef');
});
test('chosen songs move one place, and stop at the edge without passing each other', () => {
  assert.equal(nudge(list, [1, 3], -1).join(''), 'badcef');
  assert.equal(nudge(list, [0, 1], -1).join(''), 'abcdef');
  assert.equal(nudge(list, [0, 2], -1).join(''), 'acbdef');
  assert.equal(nudge(list, [4, 5], 1).join(''), 'abcdef');
  assert.equal(nudge(list, [1, 2], 1).join(''), 'adbcef');
  assert.deepEqual(between(4, 2), [2, 3, 4]);
});
