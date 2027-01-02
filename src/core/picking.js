/* What can be done to several songs of a playlist at once. `at` holds their places, in order. None of these change the list given. */

/** The songs together, in the order they had, starting where the one at `to` stands now. */
export function gather(tracks, at, to) {
  const chosen = new Set(at), rest = tracks.filter((_, i) => !chosen.has(i));
  // Coming from above, they land below the one they are dropped on; from below, above it. So first and last can be reached.
  const before = tracks.slice(0, to + (at[0] < to ? 1 : 0)).filter((_, i) => !chosen.has(i)).length;
  return [...rest.slice(0, before), ...at.map((i) => tracks[i]), ...rest.slice(before)];
}
/** Each song one place up (-1) or down (1). Those already at the edge stay, and so do the ones behind them. */
export function nudge(tracks, at, step) {
  const out = [...tracks], taken = new Set();
  for (const i of step < 0 ? at : [...at].reverse()) {
    const to = i + step, free = to >= 0 && to < out.length && !taken.has(to);
    if (free) [out[i], out[to]] = [out[to], out[i]];
    taken.add(free ? to : i);
  }
  return out;
}
/** The places between two songs, both included. */
export const between = (a, b) => Array.from({ length: Math.abs(a - b) + 1 }, (_, i) => Math.min(a, b) + i);
/** Songs taken out of `before` stand again behind the song they followed there. The others stay as they are now. */
export function putBack(tracks, before, keys) {
  const out = [...tracks], place = (key) => out.findIndex((t) => t.key === key);
  before.forEach((track, i) => {
    if (!keys.includes(track.key) || place(track.key) >= 0) return;
    const behind = before.slice(0, i).findLast((t) => place(t.key) >= 0);
    out.splice(behind ? place(behind.key) + 1 : 0, 0, track);
  });
  return out;
}
