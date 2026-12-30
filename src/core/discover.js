import { artistKey, songKey } from './text.js';
import { resolveSong } from './compose.js';
import { actsIn, alreadyPlayed, isJoint } from './credits.js';

/**
 * Which songs should discovery start from? Chosen songs first. Otherwise, a spread of current favorites with
 * at most one song per artist, so discovery reflects the whole taste and not the single most-played act.
 */
export function anchors(engine, recipe, amount = 8) {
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
      const s = seed.type === 'song' ? resolveSong(engine, seed) : undefined, link = s === undefined ? null : neighbors.links[s];
      if (!link) continue;
      [...link.row].sort((x, y) => y[1] - x[1]).slice(0, 3).forEach(([n]) => { if (out.length < amount && !out.some((o) => o.key === library.tracks[n].key)) out.push(describe(n, 0.4)); });
    }
    return out.slice(0, amount);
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
 * Merge several "similar to X" lists into one ranked pool. Rank fusion ignores each source's private score scale,
 * and agreement between lists is what separates a real fit from a song that merely shares an artist.
 */
export function mergeCandidates(engine, lists, { adventure = 0.5 } = {}) {
  const pool = new Map(), { profile } = engine;
  // A name that stands alone somewhere in these lists is one act, which tells how to read the joint credits.
  const names = lists.flatMap((l) => l.tracks.map((t) => t?.artist)).filter((name) => name && !isJoint(name));
  const acts = actsIn(profile, engine.never, new Set(names.map(artistKey)));
  const seeds = new Set(lists.map((l) => l.anchor.key));
  for (const { anchor, tracks } of lists) {
    tracks.forEach((t, rank) => {
      if (!t?.title || !t?.artist) return;
      const lead = acts.lead(t.artist), key = songKey(lead, t.title);
      if (seeds.has(key) || alreadyPlayed(engine, t.artist, t.title)) return; // already played, even if only to skip it: not a discovery
      const entry = pool.get(key) || { ...t, key, act: artistKey(lead), score: 0, links: new Map(), via: anchor.key }, gain = anchor.weight / (20 + rank);
      entry.score += gain;
      const name = anchor.title || anchor.artist;
      entry.links.set(name, (entry.links.get(name) || 0) + gain);
      for (const field of ['uri', 'art', 'durationMs', 'album', 'mbid']) entry[field] ??= t[field];
      pool.set(key, entry);
    });
  }
  let top = 0;
  for (const t of pool.values()) top = Math.max(top, t.score);
  return [...pool.values()].map(({ links, ...t }) => {
    const because = [...links].sort((a, b) => b[1] - a[1]).map(([name]) => name); // strongest link first
    const a = profile.artistIndex.get(t.act), known = a !== undefined && profile.artists[a].loved > 0;
    // "How adventurous" moves weight between new songs by known artists and artists never played.
    const reach = known ? 1.25 - 0.9 * adventure : 0.75 + 0.5 * adventure;
    return { ...t, because, knownArtist: known, score: (t.score / top) * reach * (1 + 0.25 * (because.length - 1)) };
  }).sort((x, y) => y.score - x.score);
}
