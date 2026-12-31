import assert from 'node:assert/strict';
import { test } from 'node:test';
import { simpleRules } from '../bench/rules.js';
import { samplePlays } from '../src/core/sample.js';
import { CHECKERS, LISTENERS } from '../bench/listeners.js';
import { compose } from '../src/core/compose.js';
import { createEngine } from '../src/core/engine.js';
import { cutoffs, future, mean } from '../src/core/evaluate.js';
import { addPlays, emptyLibrary } from '../src/core/history.js';
import { DAY, engagement } from '../src/core/profile.js';

const NOW = Date.UTC(2026, 5, 1, 20), library = (plays) => addPlays(emptyLibrary(), plays).library;
const play = (title, day, minute = 0) => ({ title, artist: 'By ' + title, ms: 200000, flags: 0, date: NOW - day * DAY + minute * 60000 });
/** Share of the named songs played in the month after, over the past months of a made-up listener: by the app, and by plays that fade. */
function against(plays, rule, months) {
  const lib = library(plays), signals = engagement(lib), ours = [], counted = [];
  for (const asOf of months(cutoffs(lib))) {
    const engine = { ...createEngine(lib, { asOf }), clock: asOf }, { played } = future(lib, signals, asOf),
      share = (list) => list.filter((s) => played.has(s)).length / list.length;
    ours.push(share(compose(engine, {}).tracks.map((t) => engine.index.get(t.key))));
    counted.push(share(simpleRules(lib, signals, asOf, { task: 'favorites', amount: 25, cap: 3 })[rule]));
  }
  return [mean(ours), mean(counted)];
}
test('the app learns how fast songs wear off for this listener', () => {
  // Someone who makes a new playlist every month and wears it out. Plays that fade over six weeks still name last month's.
  const [ours, counted] = against(CHECKERS.monthly(), 'fading over 6 weeks', (all) => all.slice(-4));
  assert.ok(ours > counted + 0.1, `${ours} against ${counted}`);
});
test('a history of a few weeks works without past months to learn from', () => {
  const engine = createEngine(library([1, 2, 3].flatMap((day) => ['A', 'B', 'C'].map((title, n) => play(title, day, n * 4)))));
  assert.equal(compose({ ...engine, clock: NOW }, { length: 3 }).tracks.length, 3);
});
test('nothing after the chosen moment changes what was learned', () => {
  const plays = samplePlays({ end: NOW }), asOf = NOW - 100 * DAY, all = createEngine(library(plays), { asOf }),
    then = createEngine(library(plays.filter((p) => p.date < asOf)), { asOf });
  for (const kind of ['favorites', 'lately', 'forgotten']) assert.deepEqual(all.habits[kind].weights, then.habits[kind].weights, kind);
});
test('songs of a listener with fixed playlists are named at least as well as by counting plays', () => {
  const [ours, counted] = against(LISTENERS.routines(), 'fading over 6 months', (all) => all.slice(0, 5)); // where settings may be chosen
  assert.ok(ours >= counted, `${ours} against ${counted}`);
});
test('one night of repeats does not make a favorite in a young history', () => {
  const plays = [];
  for (let day = 40; day > 0; day--) for (let n = 0; n < 15; n++) plays.push(play('Daily ' + ((day * 7 + n) % 90), day, n * 4));
  for (let n = 0; n < 96; n++) plays.push(play('Binge ' + (n % 12), 10, 100 + n * 4));
  for (const flavor of ['favorites', 'lately']) {
    const { tracks } = compose({ ...createEngine(library(plays)), clock: NOW }, { flavor });
    assert.ok(tracks.filter((t) => t.title.startsWith('Binge')).length <= 1, flavor);
  }
});
test('a song heard on one day is not a forgotten one', () => {
  const plays = [];
  for (let n = 0; n < 40; n++) for (const day of n < 10 ? [100, 90] : [80]) plays.push(play('Song ' + n, day, n), play('Song ' + n, day, 60 + n));
  for (let day = 1; day < 30; day++) plays.push(play('Now', day));
  const { tracks } = compose({ ...createEngine(library(plays)), clock: NOW }, { flavor: 'forgotten' });
  assert.deepEqual(tracks.map((t) => Number(t.title.slice(5))).sort((a, b) => a - b), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
});
test('past months that say nothing leave the start as it is', () => {
  const plays = []; // every song is played on two days and never again, so no way of counting was ever right
  for (let day = 300; day > 1; day--) for (let n = 0; n < 5; n++) plays.push(play(`Once ${day >> 1} ${n}`, day, n * 4));
  const { weights } = createEngine(library(plays)).habits.forgotten, fast = weights[1];
  assert.ok(fast > 0.5, 'what it starts from, plays that fade over six weeks: ' + fast);
});
