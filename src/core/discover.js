import { closest } from './neighbors.js';
import { artistKey, songKey, splitTitle } from './text.js';
import { resolveSong } from './compose.js';
import { actsIn, alreadyPlayed, isJoint, leadOf } from './credits.js';

/**
 * Which songs should discovery start from? Chosen songs first. Otherwise, a spread of current favorites with
 * at most one song per artist, so discovery reflects the whole taste and not the single most-played act.
 */
export const ENOUGH = 8;
export function anchors(engine, recipe, amount = ENOUGH) {
  const { profile, library, neighbors } = engine, out = [];
  const describe = (s, weight) => ({ title: library.tracks[s].title, artist: library.tracks[s].artist, key: library.tracks[s].key, weight });
  for (const seed of recipe.seeds || []) {
    if (seed.type === 'song') out.push({ title: seed.title, artist: seed.artist, key: seed.key ?? songKey(seed.artist, seed.title), weight: 1 });
    if (seed.type === 'artist') {
      const a = profile.artistIndex.get(artistKey(seed.name)), own = [];
      if (a !== undefined) for (let s = 0; s < profile.count; s++) if (profile.artistOf[s] === a && profile.loved[s]) own.push(s);
      own.sort((x, y) => profile.loved[y] - profile.loved[x]).slice(0, 3).forEach((s) => out.push(describe(s, 0.8)));
      if (!own.length) out.push({ title: null, artist: seed.name, key: null, weight: 0.8 });
    }
  }
  const wanted = (recipe.seeds || []).filter((s) => s.type === 'genre').map((s) => s.name.toLowerCase());
  if (out.length >= 1 && !wanted.length && out.length >= Math.min(amount, 1) && (recipe.seeds || []).length) {
    // A single song gives a narrow pool. Add what this listener plays around it, at lower weight.
    for (const seed of recipe.seeds) {
      const s = seed.type === 'song' ? resolveSong(engine, seed) : undefined, near = s === undefined ? [] : closest(neighbors, s);
      near.slice(0, 3).forEach(([n]) => {
        if (out.length < amount && !out.some((o) => o.key === library.tracks[n].key)) out.push(describe(n, 0.4));
      });
    }
    return out;
  }
  const ranked = [], artists = new Set();
  for (let s = 0; s < profile.count; s++) if (profile.loved[s]) ranked.push(s);
  const value = (s) => (Math.log1p(profile.season[s]) + 0.5 * Math.log1p(profile.month[s])) * (profile.loved[s] / Math.max(1, profile.plays[s]));
  ranked.sort((x, y) => value(y) - value(x));
  for (const s of ranked) {
    const artist = profile.artists[profile.artistOf[s]];
    if (artists.has(artist.key) || (wanted.length && !(engine.genres?.[artist.key] || []).some((g) => wanted.includes(g.toLowerCase())))) continue;
    artists.add(artist.key);
    out.push(describe(s, 0.75));
    if (out.length >= amount) break;
  }
  return out;
}

/**
 * Ask for the lists beside each starting song, two at a time, until `enough` of them have one. Smaller scenes have fewer lists, so
 * there are more starting songs than needed. `similar(song)` gives its lists. `answered` of the `asked` songs had one, and `failed` more
 * questions got no answer. `unsure`: nothing was found, but not everyone answered. Only two, because the page has six connections in all, and pictures and the search need theirs.
 */
export async function collect(starts, similar, { enough = Infinity, report = () => {} } = {}) {
  const found = [], total = Math.min(enough, starts.length);
  let next = 0, answered = 0, done = 0, failed = 0;
  await Promise.all([1, 2].map(async () => {
    while (next < starts.length && answered < enough) {
      const at = next++;
      try {
        const lists = await similar(starts[at]);
        if (lists.length) answered++;
        found[at] = lists.map((tracks) => ({ anchor: starts[at], tracks }));
      } catch { failed++; } // one missing list only makes the pool smaller
      report({ done: Math.min(++done, total), total });
    }
  }));
  return { lists: found.filter((l) => l?.length).slice(0, enough).flat(), answered, asked: next - failed, failed, unsure: !answered && failed > 0 };
}

// Lists of similar songs start with worldwide hits: four in ten of the first songs, against one in thirty of the last. So the place in a
// list says little about fit. What does is how many lists an artist is in. Of their songs, those further down are the less obvious ones.
// Both numbers were set with bench/discovery.js.
const LATE = 60, DEPTH = 5;

/** Merge several "similar to X" lists into one ranked pool: artists that suit several starting songs, and not only their biggest hit. */
export function mergeCandidates(engine, lists) {
  const pool = new Map(), { profile } = engine, fit = new Map();
  // A name that stands alone somewhere in these lists is one act, which tells how to read the joint credits.
  const names = lists.flatMap((l) => l.tracks.map((t) => t?.artist)).filter((name) => name && !isJoint(name));
  const acts = actsIn(profile, engine.never, new Set(names.map(artistKey)));
  const seeds = new Set(lists.filter((l) => !l.anchor.unheard).map((l) => l.anchor.key));
  for (const { anchor, tracks } of lists) {
    const here = new Set(); // artists already met in this list
    tracks.forEach((t, rank) => {
      if (!t?.title || !t?.artist) return;
      const lead = acts.lead(t.artist), act = artistKey(lead), key = songKey(lead, t.title);
      if (!here.has(act)) { here.add(act); fit.set(act, (fit.get(act) || 0) + anchor.weight / (LATE + rank)); }
      if (seeds.has(key) || alreadyPlayed(engine, t.artist, t.title)) return; // even if only to skip it: not a discovery
      const entry = pool.get(key) || { ...t, key, act, depth: 0, lists: 0, links: new Map() };
      const name = anchor.unheard ? anchor.artist : anchor.title || anchor.artist, link = entry.links.get(name) || { worth: 0, via: anchor.key };
      entry.lists++;
      entry.depth += 1 + (DEPTH * rank) / tracks.length;
      if (act !== artistKey(anchor.artist || '')) {
        link.worth += anchor.weight / (LATE + rank);
        entry.links.set(name, link);
      }
      for (const field of ['uri', 'art', 'durationMs', 'album', 'mbid']) entry[field] ??= t[field];
      pool.set(key, entry);
    });
  }
  let top = 0;
  for (const t of pool.values()) { t.score = Math.sqrt(t.depth / t.lists) * fit.get(t.act); top = Math.max(top, t.score); }
  return [...pool.values()].map(({ links, depth: _depth, lists: _lists, ...t }) => {
    const strongest = [...links].sort((a, b) => b[1].worth - a[1].worth), because = strongest.map(([name]) => name);
    const a = profile.artistIndex.get(t.act), knownArtist = a !== undefined && profile.artists[a].loved > 0;
    return { ...t, because, via: strongest[0]?.[1].via ?? null, knownArtist, score: t.score / top };
  }).sort((x, y) => y.score - x.score);
}

/**
 * Songs an artist is known for, to start from when the history holds only one or two. A list of similar songs leaves out the artist
 * itself, but the lists of its neighbours hold that artist's best-known songs first. Searching by name, once, fills up what they
 * leave open.
 * `ask` has similar(song) → lists and search(text) → songs. Either may fail; that only means fewer songs.
 */
export async function songsBy(name, have, ask, amount = 10) {
  const me = artistKey(name), found = new Map(), taken = new Set(have.map((a) => a.key));
  const isMe = (key) => key === me, mine = (t) => t?.title && t.artist && artistKey(leadOf(t.artist, isMe)) === me &&
    !splitTitle(t.title).versions.length;
  const add = (t, worth) => {
    const key = songKey(name, t.title), entry = found.get(key) || { title: t.title, artist: t.artist, key, worth: 0 };
    if (!taken.has(key)) { entry.worth += worth; found.set(key, entry); }
  };
  if (have.length) {
    const near = (await ask.similar(have[0]).catch(() => [])).flat().filter((t) => t?.title && t.artist).slice(0, 2);
    for (const lists of await Promise.all(near.map((t) => ask.similar(t).catch(() => [])))) for (const list of lists) {
      list.forEach((t, rank) => { if (mine(t)) add(t, 1 / (10 + rank)); });
    }
  }
  if (have.length + found.size < amount) for (const t of (await ask.search(name).catch(() => [])).filter(mine)) add(t, 0.001);
  return [...found.values()].sort((a, b) => b.worth - a.worth).slice(0, amount)
    .map(({ worth: _worth, ...t }) => ({ ...t, weight: 0.6, unheard: true }));
}
