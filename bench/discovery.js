// Usage: node bench/discovery.js [--people=dreamy,metal,jazz,rap,maghreb,spanish] [--cache=FOLDER]
// Does discovery find artists someone really likes? Half of a person's artists are hidden, discovery starts from the others, and we
// count which hidden artists come back. Asks ListenBrainz about a few dozen songs the first time, and uses the saved answers after that.
import fs from 'node:fs/promises';
import path from 'node:path';
import { PEOPLE } from './people.js';
import { actsIn } from '../src/core/credits.js';
import { compose, randomFrom, remembering } from '../src/core/compose.js';
import { nearHome } from '../src/core/places.js';
import { anchors, mergeCandidates } from '../src/core/discover.js';
import { createEngine } from '../src/core/engine.js';
import { mean } from '../src/core/evaluate.js';
import { addPlays, emptyLibrary } from '../src/core/history.js';
import { artistKey, songKey } from '../src/core/text.js';

const option = (name, usual) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? usual;
const cacheDir = path.resolve(option('cache', 'bench/.lists')), names = option('people', Object.keys(PEOPLE).join()).split(','),
  SPLITS = 12, LENGTH = 25, TRIED = Number(option('tried', 16));
const { createSources } = await import(option('sources', '../server/sources.js')); // or another version of the lookups
const sources = createSources({ cacheDir }), lists = new Map(), popular = await mostPopular(), hits = new Set(popular.map((t) => t.key));

// The answers are kept in one file, so every version of the app is judged on the same ones and nothing is asked twice.
const saved = path.join(cacheDir, 'answers.json'), answers = JSON.parse(await fs.readFile(saved, 'utf8').catch(() => '{}'));
for (const [artist, title] of names.flatMap((name) => PEOPLE[name])) {
  const key = songKey(artist, title);
  if (!answers[key]) {
    const answer = await sources.similar(artist, title).catch(() => null);
    if (answer?.reached) { answers[key] = answer.lists; await fs.writeFile(saved, JSON.stringify(answers)); }
  }
  if (answers[key]?.length) lists.set(key, answers[key]);
}
for (const name of names) {
  const known = PEOPLE[name].filter(([a, t]) => lists.has(songKey(a, t))).length;
  console.log(`${name}: ${known} of ${PEOPLE[name].length} songs have a list of similar songs`);
}
// One way to read joint credits for whatever is being judged, so that versions of the app can be compared.
const acts = actsIn({ artistIndex: new Map() }, null, new Set(Object.values(PEOPLE).flat().map(([artist]) => artistKey(artist))));
const read = new Map(); // by credit
const rows = [];
for (const name of names) rows.push({ name, ...(await judge(PEOPLE[name])) });
const columns = Object.keys(rows[0]).filter((k) => k !== 'name');
for (const key of columns) console.log(key.padEnd(58),
  [...rows.map((r) => r[key]), mean(rows.map((r) => r[key]))].map((v) => (100 * v).toFixed(0).padStart(6) + '%').join(''));
console.log(' '.repeat(58), [...names, 'all'].map((n) => n.padStart(7)).join(''));

/** The most played songs of all ListenBrainz listeners, what a recommender that knows nothing would offer. */
async function mostPopular() {
  const file = path.join(cacheDir, 'popular.json');
  try { return JSON.parse(await fs.readFile(file, 'utf8')); } catch { /* not asked yet */ }
  const response = await fetch('https://api.listenbrainz.org/1/stats/sitewide/recordings?range=all_time&count=1000',
    { headers: { 'User-Agent': 'desktop-playlist-app/2.0' } });
  const seen = new Set(), songs = (await response.json()).payload.recordings.map((r) => ({ artist: r.artist_name, title: r.track_name,
    key: songKey(r.artist_name, r.track_name) }));
  const unique = songs.filter((t) => !seen.has(t.key) && seen.add(t.key));
  await fs.mkdir(cacheDir, { recursive: true });
  await fs.writeFile(file, JSON.stringify(unique));
  return unique;
}

/** A simple rule that knows the person: the artists found in most of the lists of their own songs, one song each. */
function mostListed(shown, act) {
  const count = new Map();
  for (const [artist, title] of shown) for (const tracks of lists.get(songKey(artist, title)) || []) {
    const here = new Set();
    for (const t of tracks) {
      const key = act(t), entry = count.get(key) || { ...t, key: songKey(t.artist, t.title), n: 0 };
      if (!here.has(key)) entry.n++;
      here.add(key); count.set(key, entry);
    }
  }
  return [...count.values()].sort((a, b) => b.n - a.n);
}

async function judge(person) {
  const sums = {}, note = (name, value) => (sums[name] ??= []).push(value);
  for (let split = 1; split <= SPLITS; split++) {
    const random = randomFrom(split * 77), mixed = person.map((song) => [random(), song]).sort((a, b) => a[0] - b[0]).map(([, song]) => song);
    const half = Math.ceil(mixed.length / 2), shown = mixed.slice(0, half),
      hidden = new Set(mixed.slice(half).map(([artist]) => artistKey(artist)));
    const engine = listener(shown), known = new Set(shown.map(([artist]) => artistKey(artist)));
    const act = (t) => { if (!read.has(t.artist)) read.set(t.artist, acts.key(t.artist)); return read.get(t.artist); },
      found = (tracks) => new Set(tracks.map(act).filter((a) => hidden.has(a))).size / hidden.size;
    const pool = await poolOf(engine, { seeds: [] });
    const make = (adventure, more) => { const recipe = { seeds: [], newness: 1, length: LENGTH, adventure, ...more };
      return compose(engine, recipe, pool).tracks.filter((t) => t.isNew); };
    const share = (tracks, test) => tracks.filter(test).length / LENGTH;

    const best = (songs) => songs.filter((t, i, all) => !known.has(act(t)) &&
      all.slice(0, i).filter((x) => act(x) === act(t)).length < 2).slice(0, LENGTH);
    const far = make(0.9), half5 = make(0.5), near = make(0.15);
    note('hidden artists that are in any of the lists', found(pool));
    note('hidden artists found, most popular songs', found(best(popular)));
    note('hidden artists found, artists in most of their lists', found(best(mostListed(shown, act))));
    note('hidden artists found, mostly artists never played', found(far));
    note('hidden artists found, a mix of both', found(half5));
    note('worldwide hits, artists in most of their lists', share(best(mostListed(shown, act)), (t) => hits.has(t.key)));
    note('songs by hidden artists, mostly artists never played', share(far, (t) => hidden.has(act(t))));
    note('worldwide hits, mostly artists never played', share(far, (t) => hits.has(t.key)));
    note('worldwide hits, a mix of both', share(half5, (t) => hits.has(t.key)));
    note('by artists they know, mostly artists you know', share(near, (t) => known.has(act(t))));
    note('by artists they know, a mix of both', share(half5, (t) => known.has(act(t))));
    note('by artists they know, mostly artists never played', share(far, (t) => known.has(act(t))));
    note('playlist filled with new songs, a mix of both', half5.length / LENGTH);
    let last = half5, avoid = []; const all = new Set(half5.map((t) => t.key));
    for (let press = 1; press <= 3; press++) {
      avoid = remembering(avoid, last);
      const next = make(0.5, { avoid, salt: press + 1 });
      note('changed by Different songs, press ' + press,
        1 - next.filter((t) => last.some((x) => x.key === t.key)).length / Math.max(1, next.length));
      note('never shown before, press ' + press, 1 - next.filter((t) => all.has(t.key)).length / Math.max(1, next.length));
      next.forEach((t) => all.add(t.key)); last = next;
    }
    const other = compose(engine, { seeds: [], newness: 1, length: LENGTH, adventure: 0.5, salt: 99 },
      pool).tracks;
    note('changed by chance alone, without leaving out',
      1 - other.filter((t) => half5.some((x) => x.key === t.key)).length / Math.max(1, other.length));
  }
  return Object.fromEntries(Object.entries(sums).map(([k, v]) => [k, mean(v)]));
}

/** Where the artists of these songs are from, asked once and kept like the lists. */
async function areas(songs) {
  const file = path.join(cacheDir, 'areas.json'), id = ([artist, title]) => songKey(artist, title);
  const kept = JSON.parse(await fs.readFile(file, 'utf8').catch(() => '{}')), missing = songs.filter((s) => !(id(s) in kept));
  if (missing.length) {
    (await sources.areas(missing)).forEach((area, i) => { if (area !== undefined) kept[id(missing[i])] = area; });
    await fs.writeFile(file, JSON.stringify(kept));
  }
  return songs.map((s) => kept[id(s)]);
}

/** Someone who played these songs now and then over the last months. */
function listener(songs) {
  const now = Date.UTC(2026, 5, 1), plays = songs.flatMap(([artist, title], i) => Array.from({ length: 12 },
    (_, n) => ({ artist, title, ms: 200000, flags: 0, date: now - (n * 9 + i) * 86400000 })));
  return { ...createEngine(addPlays(emptyLibrary(), plays).library), clock: now };
}
async function poolOf(engine, recipe) {
  // As the app does: further favorites are tried until eight have a list.
  const starts = anchors(engine, recipe, TRIED).filter((anchor) => lists.has(anchor.key)).slice(0, 8);
  const pool = mergeCandidates(engine, starts.flatMap((anchor) => lists.get(anchor.key).map((tracks) => ({ anchor, tracks }))));
  return option('places', 'yes') === 'no' ? pool : nearHome(pool, areas(anchors(engine, recipe, TRIED).map((a) => [a.artist, a.title])), areas);
}
