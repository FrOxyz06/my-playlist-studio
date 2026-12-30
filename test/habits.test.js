import assert from 'node:assert/strict';
import { test } from 'node:test';
import { simpleRules } from '../bench/rules.js';
import { samplePlays } from '../src/core/sample.js';
import { LISTENERS } from '../bench/listeners.js';
import { compose } from '../src/core/compose.js';
import { createEngine } from '../src/core/engine.js';
import { cutoffs, future, mean } from '../src/core/evaluate.js';
import { FADES } from '../src/core/habits.js';
import { addPlays, emptyLibrary } from '../src/core/history.js';
import { DAY, engagement } from '../src/core/profile.js';

const NOW = Date.UTC(2026, 5, 1, 20), library = (plays) => addPlays(emptyLibrary(), plays).library;
const play = (title, day, minute = 0) => ({ title, artist: 'By ' + title, ms: 200000, flags: 0, date: NOW - day * DAY + minute * 60000 });
/** How slowly songs wear off, as the average place in the list of fading speeds. */
const patience = (engine) => { const { weights } = engine.habits.favorites;
  return FADES.reduce((sum, _, k) => sum + k * (weights[k] + weights[k + FADES.length]), 0); };

test('the app learns how fast songs wear off for this listener', () => {
  const faithful = [], restless = [];
  for (let day = 1; day <= 300; day++) {
    // The same thirty songs all year, with a passing hit each week, against thirty songs that make way for thirty others every month.
    for (let n = 0; n < 6; n++) { faithful.push(play('Old friend ' + ((day * 7 + n * 5) % 30), day, n * 4));
      restless.push(play(`Month ${Math.floor(day / 28)} song ${(day * 7 + n * 5) % 30}`, day, n * 4)); }
    for (let n = 0; n < 5; n++) faithful.push(play(`Hit ${Math.floor(day / 7)} number ${n}`, day, 40 + n * 4));
  }
  assert.ok(patience(createEngine(library(faithful))) > patience(createEngine(library(restless))) + 0.3);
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
  const lib = library(LISTENERS.routines()), signals = engagement(lib), ours = [], counted = [];
  for (const asOf of cutoffs(lib).slice(0, 5)) { // the months that settings may be chosen on
    const engine = { ...createEngine(lib, { asOf }), clock: asOf }, { played } = future(lib, signals, asOf),
      share = (list) => list.filter((s) => played.has(s)).length / list.length;
    ours.push(share(compose(engine, {}).tracks.map((t) => engine.index.get(t.key))));
    counted.push(share(simpleRules(lib, signals, asOf, { task: 'favorites', amount: 25, cap: 3 })['fading over 6 months']));
  }
  assert.ok(mean(ours) >= mean(counted), `${mean(ours)} against ${mean(counted)}`);
});
