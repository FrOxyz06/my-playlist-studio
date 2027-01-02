import assert from 'node:assert/strict';
import { test } from 'node:test';
import { blend } from '../src/core/blend.js';
import { DEFAULT_RECIPE } from '../src/core/compose.js';
import { createEngine } from '../src/core/engine.js';
import { sampleLibrary } from '../src/core/sample.js';
import { artistKey, songKey } from '../src/core/text.js';

const { library, genres } = sampleLibrary({ end: Date.UTC(2026, 9, 1) }), engine = createEngine(library, { genres });
const friend = { name: 'Sam', songs: Array.from({ length: 40 }, (_, i) => ({ title: 'Theirs ' + i, artist: 'Band ' + i, key: songKey('Band ' + i, 'Theirs ' + i), strength: 10 - (i % 10) })) };
const recipe = { ...DEFAULT_RECIPE, length: 25, friend }, nobody = { songs: new Set(), artists: new Set() };

test('a blend draws on both people', () => {
  const list = blend(engine, friend, recipe), theirs = list.filter((t) => t.isNew);
  assert.equal(list.length, 25); assert.equal(new Set(list.map((t) => t.key)).size, 25);
  assert.ok(theirs.length >= 8 && theirs.length <= 17); assert.match(theirs[0].reason.text, /Sam/);
});
test('locked songs keep their places in a blend', () => {
  const first = blend(engine, friend, recipe), locked = [3, 21].map((index) => ({ index, track: first[index] })), next = blend(engine, friend, { ...recipe, salt: 99, locked });
  for (const { index, track } of locked) assert.equal(next[index].key, track.key);
  assert.equal(next.length, 25); assert.notDeepEqual(next.map((t) => t.key), first.map((t) => t.key), 'the rest changes');
});
test('removed and unwanted songs stay out of a blend', () => {
  const [a, b, c] = blend(engine, friend, recipe).filter((t) => t.isNew), never = { ...nobody, songs: new Set([b.key]), artists: new Set([artistKey(c.artist)]) };
  for (let salt = 1; salt < 12; salt++) { const keys = blend(engine, friend, { ...recipe, salt, exclude: [a.key] }, never).map((t) => t.key); for (const t of [a, b, c]) assert.ok(!keys.includes(t.key)); }
});

test('in a blend, muted and always-skipped songs are neither shared nor new, and shorter lists keep locks', () => {
  const [known] = library.tracks, sams = { name: 'Sam', songs: [{ ...known, strength: 10 }, ...friend.songs] }, muted = createEngine(library, { genres, muted: { songs: new Set([known.key]), artists: new Set() } });
  assert.ok(!blend(muted, sams, recipe).some((t) => t.key === known.key));
  const list = blend(engine, friend, recipe), locked = [{ index: 22, track: list[22] }]; assert.ok(blend(engine, friend, { ...recipe, length: 10, locked }).some((t) => t.key === list[22].key));
});
