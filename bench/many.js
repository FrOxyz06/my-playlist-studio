// Many different listeners at once, with the spread between them.
// Usage: node bench/many.js [folder] [--who=first|check] [--months=tuning|held|all] [--seeds=5] [--from=1]
// With a folder: every folder inside it is one person, holding Spotify history files (StreamingHistory*.json). Nobody is named and no
// song is printed. Without one: made-up listeners, each in several random versions. `check` are the seven
// written after the settings had been chosen. They served one decision since: keep learning from past months.
import fs from 'node:fs';
import path from 'node:path';
import { loadFolder } from './data.js';
import { CHECKERS, LISTENERS } from './listeners.js';
import { simpleRules } from './rules.js';
import { compose, isDormant } from '../src/core/compose.js';
import { createEngine } from '../src/core/engine.js';
import { cutoffs, future, mean } from '../src/core/evaluate.js';
import { addPlays, emptyLibrary } from '../src/core/history.js';
import { engagement } from '../src/core/profile.js';
import { samplePlays } from '../src/core/sample.js';

const args = process.argv.slice(2), folder = args.find((a) => !a.startsWith('--'));
const option = (name, usual) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? usual;
const SEEDS = Number(option('seeds', 5)), FROM = Number(option('from', 1)), TASKS = ['favorites', 'lately', 'forgotten'], BASE = 'fading over 6 weeks';

/** One name per group, each with functions that load the libraries in it. */
function people() {
  if (folder) {
    const inside = fs.readdirSync(folder, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => path.join(folder, d.name)).sort();
    return { people: inside.map((dir) => () => loadFolder(dir).library) };
  }
  const makers = option('who', 'first') === 'check' ? CHECKERS : { sample: samplePlays, ...LISTENERS };
  return Object.fromEntries(Object.entries(makers).map(([name, make]) => [name, Array.from({ length: SEEDS }, (_, i) => () => (
    addPlays(emptyLibrary(), make({ seed: (FROM + i) * 7 + 1 })).library))]));
}

/** For each kind of playlist, the share of songs played in the month after, averaged over this person's months. Null with too few months. */
function judge(library) {
  const all = cutoffs(library), half = all.length >> 1, months = { tuning: all.slice(0, half), held: all.slice(half), all }[option('months', 'held')];
  if (all.length < 2) return null;
  const signals = engagement(library), out = Object.fromEntries(TASKS.map((task) => [task, {}]));
  for (const asOf of months) {
    const engine = { ...createEngine(library, { asOf }), clock: asOf }, { played } = future(library, signals, asOf), { profile, index } = engine;
    for (const task of TASKS) {
      const good = (s) => played.has(s) && (task !== 'forgotten' || isDormant(profile, s));
      const lists = simpleRules(library, signals, asOf, { task, amount: 25, cap: 3 });
      for (const salt of [1, 2]) lists['2.0 ' + salt] = compose(engine, { flavor: task, salt }).tracks.map((t) => index.get(t.key));
      for (const [name, list] of Object.entries(lists)) {
        (out[task][name.replace(/^2\.0 \d$/, '2.0')] ??= []).push((100 * list.filter(good).length) / Math.max(1, list.length));
      }
    }
  }
  for (const task of TASKS) for (const name in out[task]) out[task][name] = mean(out[task][name]);
  return out;
}

const groups = Object.entries(people()).map(([name, list]) => [name, list.map((load) => judge(load())).filter(Boolean)]);
const point = (x) => x.toFixed(1).padStart(10);
for (const task of TASKS) {
  console.log('\n' + task.padEnd(22) + groups.map(([name]) => name.padStart(10)).join('') + `      mean   against ${BASE}`);
  for (const name of Object.keys(groups[0][1][0][task])) {
    const gains = groups.flatMap(([, list]) => list.map((p) => p[task][name] - p[task][BASE])), middle = mean(gains);
    const spread = Math.sqrt(mean(gains.map((g) => (g - middle) ** 2)));
    console.log(name.padEnd(22) + groups.map(([, list]) => point(mean(list.map((p) => p[task][name])))).join(''),
      point(mean(groups.map(([, list]) => mean(list.map((p) => p[task][name]))))),
      name === BASE ? '' : `${point(middle)} ± ${spread.toFixed(1)} (error ${(spread / Math.sqrt(gains.length)).toFixed(1)}), better for ${gains.filter((g) => g > 0.05).length} of ${gains.length}`);
  }
}
