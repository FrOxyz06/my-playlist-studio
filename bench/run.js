// Usage: node bench/run.js [folder-with-spotify-json] [--listener=sample|albums|loops|routines|explorer|all] [--seed=N]
//        [--task=favorites|lately|forgotten|seeded|speed] [--tuning-only] [--brief]
// Without a folder it uses a made-up listener. Prints totals only, never song names.
// --tuning-only hides the held-out months. Use it while changing the recommender.
import { createRequire } from 'node:module';
import { loadFolder } from './data.js';
import { LISTENERS } from './listeners.js';
import { simpleRules } from './rules.js';
import { speed } from './speed.js';
import { compose, randomFrom, isDormant, remembering } from '../src/core/compose.js';
import { createEngine } from '../src/core/engine.js';
import { cutoffs, future, mean } from '../src/core/evaluate.js';
import { addPlays, emptyLibrary } from '../src/core/history.js';
import { similarity } from '../src/core/neighbors.js';
import { engagement } from '../src/core/profile.js';
import { samplePlays } from '../src/core/sample.js';
import { artistKey, songKey } from '../src/core/text.js';

const require = createRequire(import.meta.url), Old = require('./legacy-engine.cjs'), oldFromSong = require('./legacy-seeded.cjs');
const args = process.argv.slice(2), folder = args.find((a) => !a.startsWith('--')), has = (name) => args.includes('--' + name);
const option = (name) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const only = option('task'), tuningOnly = has('tuning-only');
const tuning = option('tuning') ? JSON.parse(option('tuning')) : undefined; // e.g. --tuning='{"discount":0.1}'
const K = 25, CAP = 3, REPEATS = 5, MADE_UP = { sample: samplePlays, ...LISTENERS };
const RULES = ['fading over 6 weeks', 'fading over 6 months', 'most played'];

const percent = (x) => (Number.isNaN(x) ? '    –' : (100 * x).toFixed(1).padStart(5));

if (only === 'speed') speed();
else {
  const names = folder ? ['this history'] : option('listener') === 'all' ? Object.keys(MADE_UP) : [option('listener') || 'sample'];
  for (const name of names) {
    console.log(`\n=== ${name} ===`);
    const listener = open(name), folds = cutoffs(listener.library), shown = tuningOnly ? folds.slice(0, Math.floor(folds.length / 2)) : folds;
    for (const task of only ? [only] : ['favorites', 'lately', 'forgotten', 'seeded']) report(task,
      shown.map((asOf, fold) => runFold(listener, task, asOf, fold)));
  }
}

function open(name) {
  let library, oldPlays;
  if (folder) { const data = loadFolder(folder); library = data.library; oldPlays = Old.parse(data.rows); }
  else {
    const plays = MADE_UP[name](option('seed') ? { seed: +option('seed') } : {});
    library = addPlays(emptyLibrary(), plays).library; oldPlays = plays.map((p) => ({ ...p, skipped: (p.flags & 3) === 2 }));
  }
  const index = new Map(library.tracks.map((t, i) => [t.key, i]));
  return { library, oldPlays, signals: engagement(library), toSongs: (tracks) => tracks.map((t) => index.get(songKey(t.artist, t.title))) };
}

/** One month: every recommender builds its lists from what came before, and the next 28 days judge them. */
function runFold(listener, task, asOf, fold) {
  const { library, signals } = listener, engine = { ...createEngine(library, { asOf }), clock: asOf, tuning },
    { played, sittings } = future(library, signals, asOf);
  const old = Old.summarize(listener.oldPlays.filter((p) => p.date < asOf)),
    month = { ...listener, engine, played, sittings, old, asOf, fold };
  return task === 'seeded' ? seeded(month) : flavored(month, task);
}

function flavored({ library, signals, toSongs, engine, played, old, asOf, fold }, task) {
  const { profile } = engine, random = randomFrom(fold + 1), mix = { favorites: 'balanced', lately: 'recent', forgotten: 'rediscover' }[task];
  const good = (s) => played.has(s) && (task !== 'forgotten' || isDormant(profile, s)),
    share = (list) => list.filter(good).length / Math.max(1, list.length);
  const build = (salt, avoid = []) => compose(engine, { flavor: task, length: K, perArtist: CAP, salt: fold * 100 + salt, avoid }).tracks;
  const lists = { ...simpleRules(library, signals, asOf, { task, amount: K, cap: CAP }) };
  for (const name of RULES) lists[name] = [lists[name]];
  lists['1.0.21'] = Array.from({ length: REPEATS }, () => toSongs(Old.build(old, { mix, count: K, cap: CAP, random })));
  lists['2.0'] = Array.from({ length: REPEATS }, (_, r) => toSongs(build(r + 1)));
  let pool = 0, back = 0;
  for (let s = 0; s < profile.count; s++) if (profile.loved[s] && (task !== 'forgotten' || isDormant(profile, s))) { pool++; if (played.has(s)) back++; }
  const score = { chance: pool ? back / pool : 0 }, quality = {};
  for (const [name, all] of Object.entries(lists)) { score[name] = mean(all.map(share)); quality[name] = qualityOf(all, engine); }
  // The button *Different songs*, pressed six times. Every list leaves out what the ones before it showed.
  const turns = [];
  for (let avoid = [], last = [], n = 0; n <= 6; n++) {
    const tracks = build(n + 1, avoid), songs = toSongs(tracks);
    turns.push({ hit: share(songs), other: 1 - songs.filter((s) => last.includes(s)).length / Math.max(1, songs.length) });
    avoid = remembering(avoid, tracks); last = songs;
  }
  return { score, quality, turns };
}

function seeded({ library, toSongs, engine, sittings, old, fold }) {
  const { profile } = engine, random = randomFrom(fold + 1), score = { '1.0.21': [], '2.0': [] }, lists = { '1.0.21': [], '2.0': [] },
    seeds = [];
  for (const [n, sitting] of sittings.entries()) {
    const seed = sitting.find((s) => profile.loved[s] > 0), rest = new Set(sitting.filter((s) => s !== seed && profile.loved[s] > 0));
    if (seed === undefined || rest.size < 4) continue;
    const { title, artist } = library.tracks[seed], found = {
      '1.0.21': oldFromSong(old, { title, artist }, { count: K + 1, cap: CAP, random }),
      '2.0': compose(engine, { seeds: [{ type: 'song', title, artist }], length: K + 1, salt: n + 1 }).tracks,
    };
    seeds.push(artist);
    for (const [name, tracks] of Object.entries(found)) {
      const list = toSongs(tracks).filter((s) => s !== seed);
      lists[name].push(list); score[name].push(list.filter((s) => rest.has(s)).length / Math.min(K, rest.size));
    }
  }
  return { score: Object.fromEntries(Object.entries(score).map(([k, v]) => [k, mean(v)])),
    quality: Object.fromEntries(Object.entries(lists).map(([k, v]) => [k, qualityOf(v, engine, seeds)])), turns: [] };
}

/** What a list is like, apart from being right: how varied, how well neighbours fit, and how much a new one differs. */
function qualityOf(lists, engine, seeds = null) {
  const artist = (s) => engine.library.tracks[s].artist, each = (f) => mean(lists.map(f));
  return {
    artists: each((l) => new Set(l.map((s) => artistKey(artist(s)))).size / Math.max(1, l.length)),
    clash: each((l) => l.slice(1).filter((s, i) => artistKey(artist(s)) === artistKey(artist(l[i]))).length),
    flow: each((l) => mean(l.slice(1).map((s, i) => similarity(engine.neighbors, l[i], s)))),
    own: seeds ? mean(lists.map((l, i) => l.filter((s) => artist(s) === seeds[i]).length / Math.max(1, l.length))) : NaN,
    variety: seeds || lists.length < 2 ? NaN : mean(lists.slice(1).map((l, i) =>
      1 - l.filter((s) => lists[i].includes(s)).length / Math.max(1, l.length))),
  };
}

function report(task, rows) {
  const half = tuningOnly ? rows.length : Math.floor(rows.length / 2), names = Object.keys(rows[0].score),
    column = (name, from, to) => mean(rows.slice(from, to).map((r) => r.score[name]));
  console.log(`\n${task} · ${rows.length} months · ${task === 'seeded' ? 'share of the rest of a real sitting recovered' : 'share of picks played in the next 28 days'}`);
  console.log(' '.repeat(23) + (tuningOnly ? 'tuning' : 'tuning  held-out   all'));
  for (const name of names) console.log(name.padEnd(22), percent(column(name, 0, half)),
    tuningOnly ? '' : `   ${percent(column(name, half))}  ${percent(column(name, 0))}`);
  const rules = names.filter((n) => RULES.includes(n)),
    best = rules.sort((a, b) => column(b, half % rows.length) - column(a, half % rows.length))[0];
  for (const other of ['1.0.21', best].filter(Boolean)) compare(rows.map((r) => r.score['2.0'] - r.score[other]),
    other === best ? `the best simple rule, ${best}` : other);
  if (has('brief')) return;
  for (const name of names.filter((n) => rows[0].quality[n])) {
    const m = (key) => mean(rows.map((r) => r.quality[name][key]));
    console.log(name.padEnd(22), `different artists ${percent(m('artists'))}%  same artist twice in a row ${m('clash').toFixed(2)}  neighbour fit ${m('flow').toFixed(3)}  changed when regenerated ${percent(m('variety'))}%  by the starting artist ${percent(m('own'))}%`);
  }
  const turn = (key, from = 0) => rows[0].turns.slice(from).map((_, n) => percent(mean(rows.map((r) => r.turns[n + from][key])))).join(' ');
  if (rows[0].turns.length) console.log(`2.0, Different songs pressed 0 to 6 times: played later ${turn('hit')}  changed since the last list     – ${turn('other', 1)}`);
}

/** Interval from a bootstrap over months, p from flipping the sign of each month. */
function compare(diff, name) {
  const random = randomFrom(99), boots = Array.from({ length: 4000 },
    () => mean(diff.map(() => diff[Math.floor(random() * diff.length)]))).sort((a, b) => a - b);
  let extreme = 0;
  for (let bits = 0; bits < 1 << diff.length; bits++)
    if (Math.abs(mean(diff.map((d, i) => (bits >> i) & 1 ? -d : d))) >= Math.abs(mean(diff)) - 1e-12) extreme++;
  const points = (x) => (100 * x).toFixed(1);
  console.log(`2.0 against ${name}: ${points(mean(diff))} points, 95% interval ${points(boots[100])} to ${points(boots[3899])}, p = ${(extreme / (1 << diff.length)).toFixed(3)}`);
}
