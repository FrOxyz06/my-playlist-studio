import { sessions } from './profile.js';

const REACH = 10;

/**
 * Which songs belong together, learned from what this listener plays in the same sitting.
 * Counts are per session, so looping two songs all evening is still one piece of evidence.
 */
export function buildNeighbors(library, signals, { end = library.song.length } = {}) {
  const { song } = library, count = library.tracks.length, session = sessions(library);
  const pairs = Array.from({ length: count }, () => null), seen = new Float64Array(count);
  let total = 0;
  for (let from = 0; from < end; ) {
    let to = from;
    while (to < end && session[to] === session[from]) to++;
    const run = [], best = new Map();
    for (let i = from; i < to; i++) if (signals.value[i] >= 0.5 && song[i] !== run.at(-1)) run.push(song[i]);
    for (const s of new Set(run)) { seen[s]++; total++; }
    for (let i = 0; i < run.length; i++)
      for (let j = i + 1; j <= Math.min(run.length - 1, i + REACH); j++) {
        if (run[i] === run[j]) continue;
        const a = Math.min(run[i], run[j]), b = Math.max(run[i], run[j]), id = a * count + b;
        const weight = 1 / Math.sqrt(j - i);
        if (weight > (best.get(id) || 0)) best.set(id, weight);
      }
    for (const [id, weight] of best) {
      const a = Math.floor(id / count), b = id % count;
      (pairs[a] ??= new Map()).set(b, (pairs[a].get(b) || 0) + weight);
      (pairs[b] ??= new Map()).set(a, (pairs[b].get(a) || 0) + weight);
    }
    from = to;
  }

  // Positive pointwise mutual information, smoothed (Levy et al. 2015) and shrunk for thin evidence.
  let smoothTotal = 0;
  const smooth = Float64Array.from(seen, (n) => { const v = n ** 0.75; smoothTotal += v; return v; });
  const links = pairs.map((map, a) => {
    if (!map) return null;
    let sum = 0;
    for (const n of map.values()) sum += n;
    const row = new Map();
    let norm = 0;
    for (const [b, n] of map) {
      const pmi = Math.log((n / sum) / (smooth[b] / smoothTotal)) * (n / (n + 2));
      if (pmi > 0) { row.set(b, pmi); norm += pmi * pmi; }
    }
    norm = Math.sqrt(norm);
    return row.size ? { row, norm } : null;
  });
  return { links, seen, total };
}

/** Cosine similarity between two songs' listening neighbourhoods, 0–1. */
export function similarity(neighbors, a, b) {
  if (a === b) return 1;
  let x = neighbors.links[a], y = neighbors.links[b];
  if (!x || !y) return 0;
  if (x.row.size > y.row.size) [x, y] = [y, x];
  let dot = 0;
  for (const [k, v] of x.row) { const w = y.row.get(k); if (w) dot += v * w; }
  return dot / (x.norm * y.norm);
}

/** Every song related to `seed`: played beside it, or played beside the same songs. */
export function related(neighbors, seed) {
  const source = neighbors.links[seed], out = new Map();
  if (!source) return out;
  // Adding up in a plain array is about three times as fast as in a Map. `met` keeps the order.
  const dots = new Float64Array(neighbors.links.length), met = [];
  for (const [mid, v] of source.row) {
    const next = neighbors.links[mid];
    if (!next) continue;
    for (const [s, w] of next.row) {
      if (s === seed) continue;
      if (dots[s] === 0) met.push(s);
      dots[s] += v * w;
    }
  }
  let strongest = 0;
  for (const v of source.row.values()) strongest = Math.max(strongest, v);
  for (const s of met) out.set(s, dots[s] / (source.norm * neighbors.links[s].norm));
  for (const [s, v] of source.row) out.set(s, (out.get(s) || 0) + v / strongest);
  return out;
}
