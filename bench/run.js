// Usage: node bench/run.js [folder-with-spotify-json] [--task=favorites|lately|forgotten|seeded|speed]
// Without a folder it uses the built-in fictional listener. Prints totals only, never song names.
import { createRequire } from 'node:module';
import { loadFolder } from './data.js';
import { compose, randomFrom, isDormant, remembering } from '../src/core/compose.js';
import { createEngine } from '../src/core/engine.js';
import { cutoffs, future, mean } from '../src/core/evaluate.js';
import { addPlays, emptyLibrary, parseRows } from '../src/core/history.js';
import { similarity } from '../src/core/neighbors.js';
import { engagement } from '../src/core/profile.js';
import { samplePlays } from '../src/core/sample.js';
import { artistKey, songKey } from '../src/core/text.js';

const require = createRequire(import.meta.url), Old = require('./legacy-engine.cjs'), oldFromSong = require('./legacy-seeded.cjs');
const args = process.argv.slice(2), folder = args.find((a) => !a.startsWith('--')), only = args.find((a) => a.startsWith('--task='))?.slice(7);
const tuning = args.find((a) => a.startsWith('--tuning='))?.slice(9); // e.g. --tuning='{"discount":0.1}'
const K = 25, REPEATS = 5;

if (only === 'speed') { speed(); process.exit(); }

let library, oldPlays;
if (folder) { const data = loadFolder(folder); library = data.library; oldPlays = Old.parse(data.rows); }
else { const plays = samplePlays(); library = addPlays(emptyLibrary(), plays).library; oldPlays = plays.map((p) => ({ ...p, skipped: (p.flags & 3) === 2 })); }
const signals = engagement(library), folds = cutoffs(library), index = new Map(library.tracks.map((t, i) => [t.key, i]));
const toSongs = (tracks) => tracks.map((t) => index.get(songKey(t.artist, t.title)));

const tasks = only ? [only] : ['favorites', 'lately', 'forgotten', 'seeded'];
for (const task of tasks) report(task, folds.map((asOf, fold) => runFold(task, asOf, fold)));

function runFold(task, asOf, fold) {
  const engine = { ...createEngine(library, { asOf }), clock: asOf, tuning: tuning ? JSON.parse(tuning) : undefined }, { profile } = engine, { played, sittings } = future(library, signals, asOf);
  const old = Old.summarize(oldPlays.filter((p) => p.date < asOf)), random = randomFrom(fold + 1), turns = [], score = { old: [], new: [] }, lists = { old: [], new: [] }, seeds = [];
  if (task === 'seeded') {
    for (const [n, sitting] of sittings.entries()) {
      const seed = sitting.find((s) => profile.loved[s] > 0), rest = new Set(sitting.filter((s) => s !== seed && profile.loved[s] > 0));
      if (seed === undefined || rest.size < 4) continue;
      const { title, artist } = library.tracks[seed], recall = (songs) => songs.filter((s) => rest.has(s)).length / Math.min(K, rest.size);
      const a = toSongs(oldFromSong(old, { title, artist }, { count: K + 1, cap: 3, random })).filter((s) => s !== seed);
      const b = toSongs(compose(engine, { seeds: [{ type: 'song', title, artist }], length: K + 1, salt: n + 1 }).tracks).filter((s) => s !== seed);
      score.old.push(recall(a)); score.new.push(recall(b)); lists.old.push(a); lists.new.push(b); seeds.push(seed);
    }
  } else {
    const mix = { favorites: 'balanced', lately: 'recent', forgotten: 'rediscover' }[task];
    const good = (s) => played.has(s) && (task !== 'forgotten' || isDormant(profile, s));
    for (let r = 0; r < REPEATS; r++) {
      lists.old.push(toSongs(Old.build(old, { mix, count: K, cap: 3, random })));
      lists.new.push(toSongs(compose(engine, { flavor: task, length: K, perArtist: 3, salt: fold * 100 + r + 1 }).tracks));
    }
    // The button *Different songs*, pressed six times. Every list leaves out what the ones before it showed.
    for (let avoid = [], last = [], n = 0; n <= 6; n++) {
      const { tracks } = compose(engine, { flavor: task, length: K, perArtist: 3, salt: fold * 100 + n + 1, avoid }), songs = toSongs(tracks);
      turns.push({ hit: songs.filter(good).length / Math.max(1, songs.length), other: 1 - songs.filter((s) => last.includes(s)).length / Math.max(1, songs.length) });
      avoid = remembering(avoid, tracks); last = songs;
    }
    for (const side of ['old', 'new']) for (const list of lists[side]) score[side].push(list.length ? list.filter(good).length / list.length : 0);
  }
  const quality = (all) => ({
    artists: mean(all.map((l) => new Set(l.map((s) => artistKey(library.tracks[s].artist))).size / Math.max(1, l.length))),
    clash: mean(all.map((l) => l.slice(1).filter((s, i) => artistKey(library.tracks[s].artist) === artistKey(library.tracks[l[i]].artist)).length)),
    flow: mean(all.map((l) => mean(l.slice(1).map((s, i) => similarity(engine.neighbors, l[i], s))))),
    sameArtist: task === 'seeded' ? mean(all.map((l, i) => l.filter((s) => library.tracks[s].artist === library.tracks[seeds[i]].artist).length / Math.max(1, l.length))) : NaN,
    variety: task === 'seeded' ? NaN : mean(all.slice(1).map((l, i) => 1 - l.filter((s) => all[i].includes(s)).length / Math.max(1, l.length))),
  });
  let pool = 0, back = 0;
  for (let s = 0; s < profile.count; s++) if (profile.loved[s] && (task !== 'forgotten' || isDormant(profile, s))) { pool++; if (played.has(s)) back++; }
  return { old: mean(score.old), new: mean(score.new), chance: task === 'seeded' ? NaN : back / pool, turns, q: { old: quality(lists.old), new: quality(lists.new) } };
}

function report(task, rows) {
  const half = Math.floor(rows.length / 2), pct = (x) => (Number.isNaN(x) ? '   – ' : (100 * x).toFixed(1).padStart(5)), col = (side, from, to) => mean(rows.slice(from, to).map((r) => r[side]));
  const diff = rows.map((r) => r.new - r.old), random = randomFrom(99);
  const boots = Array.from({ length: 4000 }, () => mean(diff.map(() => diff[Math.floor(random() * diff.length)]))).sort((a, b) => a - b);
  let extreme = 0;
  for (let bits = 0; bits < 1 << diff.length; bits++) if (Math.abs(mean(diff.map((d, i) => (bits >> i) & 1 ? -d : d))) >= Math.abs(mean(diff)) - 1e-12) extreme++;
  console.log(`\n${task} · ${rows.length} monthly folds · ${task === 'seeded' ? 'share of the rest of a real sitting recovered' : 'share of picks played in the next 28 days'}`);
  console.log('             tuning  held-out   all');
  for (const [name, side] of [['chance', 'chance'], ['1.0.21', 'old'], ['2.0', 'new']]) console.log(name.padEnd(12), pct(col(side, 0, half)), ' ', pct(col(side, half)), ' ', pct(col(side, 0)));
  console.log(`difference ${(100 * mean(diff)).toFixed(1)} points, 95% interval ${(100 * boots[100]).toFixed(1)} to ${(100 * boots[3899]).toFixed(1)}, sign-flip p = ${(extreme / (1 << diff.length)).toFixed(3)}`);
  for (const [name, side] of [['1.0.21', 'old'], ['2.0', 'new']]) {
    const m = (k) => mean(rows.map((r) => r.q[side][k]));
    console.log(name.padEnd(8), `distinct artists ${pct(m('artists'))}%  same artist twice in a row ${m('clash').toFixed(2)}  neighbour fit ${m('flow').toFixed(3)}  changed when regenerated ${pct(m('variety'))}%  by the starting artist ${pct(m('sameArtist'))}%`);
  }
  const turn = (key, from = 0) => rows[0].turns.slice(from).map((_, n) => pct(mean(rows.map((r) => r.turns[n + from][key])))).join(' ');
  if (rows[0].turns.length) console.log(`2.0, Different songs pressed 0 to 6 times: played later ${turn('hit')}  changed since the last list     – ${turn('other', 1)}`);
}

function speed() {
  const random = randomFrom(3), rows = [], start = Date.UTC(2017, 0, 1), N = 200000;
  let now = start;
  for (let i = 0; i < N; i++) {
    now += random() < 0.05 ? 6 * 3600000 * random() : 200000;
    const a = Math.floor(2500 * random() ** 2.4), t = Math.floor(14 * random() ** 1.5);
    rows.push({ ts: new Date(now).toISOString(), master_metadata_track_name: 'Song ' + t, master_metadata_album_artist_name: 'Artist ' + a, ms_played: random() < 0.2 ? 9000 : 180000 + t * 4000, skipped: false, shuffle: false, reason_start: 'trackdone', reason_end: 'trackdone', spotify_track_uri: null });
  }
  const time = (name, run) => { const t = performance.now(), value = run(); console.log(name.padEnd(42), (performance.now() - t).toFixed(0).padStart(6), 'ms'); return value; };
  console.log(N.toLocaleString('en'), 'plays, extended format');
  const plays = time('parse', () => parseRows(rows)), { library: big } = time('merge and remove duplicates', () => addPlays(emptyLibrary(), plays));
  console.log(big.tracks.length.toLocaleString('en'), 'songs');
  const engine = time('learn (profile and song relationships)', () => createEngine(big));
  time('compose 25 favorites', () => compose(engine, {}));
  time('compose 100 from one song', () => compose(engine, { length: 100, seeds: [{ type: 'song', title: 'Song 1', artist: 'Artist 1' }] }));
  const bytes = big.song.byteLength + big.date.byteLength + big.ms.byteLength + big.flags.byteLength;
  console.log('play storage', (bytes / 1e6).toFixed(1), 'MB, as 1.x objects about', (JSON.stringify(Old.parse(rows)).length / 1e6).toFixed(0), 'MB of JSON');
}
