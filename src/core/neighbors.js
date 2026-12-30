import { sessions } from './profile.js';

const REACH = 10;

/**
 * Which songs belong together, learned from what this listener plays in the same sitting.
 * Counts are per session, so looping two songs all evening is still one piece of evidence.
 *
 * The strengths of song `a` with others are at `from[a]` up to `from[a + 1]` in `ids` (rising) and `values`. Flat arrays, because years of
 * listening give millions of pairs. Nothing is computed before the first question, so opening the app does not wait for it.
 */
export function buildNeighbors(library, signals, { end = library.song.length } = {}) {
  let made = null;
  const get = () => (made ??= learn(library, signals, end));
  return {
    get from() { return get().from; }, get ids() { return get().ids; }, get values() { return get().values; },
    get norms() { return get().norms; },
  };
}

/** Every pair of songs heard near each other, once for each side, in order of time. */
function gather({ song }, signals, session, end, count) {
  let size = 1 << 16, n = 0;
  let one = new Int32Array(size), other = new Int32Array(size), sitting = new Int32Array(size), weight = new Float32Array(size);
  const seen = new Float64Array(count), met = new Int32Array(count).fill(-1), run = [];
  const note = (a, b, id, w) => {
    if (n === size) { size *= 2;
      const grown = (old) => { const more = new old.constructor(size); more.set(old); return more; };
      [one, other, sitting, weight] = [one, other, sitting, weight].map(grown);
    }
    one[n] = a; other[n] = b; sitting[n] = id; weight[n++] = w;
  };
  for (let i = 0; i < end; i++) {
    if (i && session[i] !== session[i - 1]) run.length = 0;
    const s = song[i];
    if (signals.value[i] < 0.5 || s === run.at(-1)) continue;
    if (met[s] !== session[i]) { met[s] = session[i]; seen[s]++; }
    for (let gap = 1; gap <= Math.min(REACH, run.length); gap++) {
      const before = run[run.length - gap];
      if (before === s) continue;
      note(before, s, session[i], 1 / Math.sqrt(gap)); note(s, before, session[i], 1 / Math.sqrt(gap));
    }
    run.push(s);
  }
  return { n, one, other, sitting, weight, seen };
}

function learn(library, signals, end) {
  const count = library.tracks.length, { n, one, other, sitting, weight, seen } = gather(library, signals, sessions(library), end, count);
  // Sort the pairs by their first song, keeping their order in time.
  const starts = new Int32Array(count + 1), order = new Int32Array(n);
  for (let i = 0; i < n; i++) starts[one[i] + 1]++;
  for (let s = 0; s < count; s++) starts[s + 1] += starts[s];
  const next = starts.slice();
  for (let i = 0; i < n; i++) order[next[one[i]]++] = i;

  // Positive pointwise mutual information, smoothed (Levy et al. 2015) and shrunk for thin evidence.
  let smoothTotal = 0;
  const smooth = Float64Array.from(seen, (x) => { const v = x ** 0.75; smoothTotal += v; return v; });
  const together = new Float64Array(count), best = new Float32Array(count), last = new Int32Array(count).fill(-1); // of the song at hand
  const from = new Int32Array(count + 1), norms = new Float32Array(count), ids = new Int32Array(n), values = new Float32Array(n);
  let used = 0;
  for (let a = 0; a < count; a++) {
    const partners = [];
    let sum = 0, norm = 0;
    for (let k = starts[a]; k < starts[a + 1]; k++) {
      const i = order[k], b = other[i];
      if (last[b] === -1) partners.push(b);
      if (last[b] !== sitting[i]) { last[b] = sitting[i]; best[b] = 0; }
      if (weight[i] > best[b]) { together[b] += weight[i] - best[b]; best[b] = weight[i]; } // the closest meeting of a sitting counts
    }
    partners.sort((x, y) => x - y);
    for (const b of partners) sum += together[b];
    for (const b of partners) {
      const pmi = Math.log((together[b] / sum) / (smooth[b] / smoothTotal)) * (together[b] / (together[b] + 2));
      if (pmi > 0) { ids[used] = b; values[used++] = pmi; norm += pmi * pmi; }
      together[b] = 0; last[b] = -1;
    }
    norms[a] = Math.sqrt(norm);
    from[a + 1] = used;
  }
  return { from, ids: ids.slice(0, used), values: values.slice(0, used), norms };
}

export const hasNeighbors = ({ from }, a) => from[a + 1] > from[a];

/** Songs played beside `a`, as [song, strength], strongest first. */
export function closest({ from, ids, values }, a) {
  return Array.from({ length: from[a + 1] - from[a] }, (_, i) => [ids[from[a] + i], values[from[a] + i]]).sort((x, y) => y[1] - x[1]);
}

/** How strongly two songs were played beside each other, 0 when they never were. */
export function strength({ from, ids, values }, a, b) {
  let low = from[a], high = from[a + 1] - 1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    if (ids[mid] === b) return values[mid];
    if (ids[mid] < b) low = mid + 1; else high = mid - 1;
  }
  return 0;
}

/** Cosine similarity between two songs' listening neighbourhoods, 0–1. */
export function similarity(neighbors, a, b) {
  if (a === b) return 1;
  const { from, ids, values, norms } = neighbors, endA = from[a + 1], endB = from[b + 1];
  let i = from[a], j = from[b], dot = 0;
  if (i === endA || j === endB) return 0;
  while (i < endA && j < endB) {
    if (ids[i] === ids[j]) dot += values[i++] * values[j++];
    else if (ids[i] < ids[j]) i++; else j++;
  }
  return dot / (norms[a] * norms[b]);
}

/** Every song related to `seed`: played beside it, or played beside the same songs. */
export function related({ from, ids, values, norms }, seed) {
  // Adding up in a plain array is about three times as fast as in a Map. `met` keeps the order.
  const out = new Map(), dots = new Float64Array(norms.length), met = [];
  let strongest = 0;
  for (let i = from[seed]; i < from[seed + 1]; i++) {
    strongest = Math.max(strongest, values[i]);
    for (let j = from[ids[i]]; j < from[ids[i] + 1]; j++) {
      const s = ids[j];
      if (s === seed) continue;
      if (dots[s] === 0) met.push(s);
      dots[s] += values[i] * values[j];
    }
  }
  for (const s of met) out.set(s, dots[s] / (norms[seed] * norms[s]));
  for (let i = from[seed]; i < from[seed + 1]; i++) out.set(ids[i], (out.get(ids[i]) || 0) + values[i] / strongest);
  return out;
}
