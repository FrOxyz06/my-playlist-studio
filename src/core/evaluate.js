import { compose, DORMANT_DAYS } from './compose.js';
import { createEngine } from './engine.js';
import { DAY, engagement, sessions } from './profile.js';

export const mean = (list) => (list.length ? list.reduce((a, b) => a + b, 0) / list.length : 0);

/** Rewind points: every 28 days, keeping at least 60 days to learn from and 28 days to check against. */
export function cutoffs(library, { max = 10, horizon = 28 } = {}) {
  const first = library.date[0], last = library.date.at(-1), out = [];
  for (let t = last - horizon * DAY; t - first >= 60 * DAY && out.length < max; t -= horizon * DAY) out.unshift(t);
  return out;
}

/** What was really played in the weeks after a cutoff. */
export function future(library, signals, from, horizon = 28) {
  const played = new Set(), sittings = [], session = sessions(library);
  let current = null, id = -1;
  for (let i = 0; i < library.date.length; i++) {
    if (library.date[i] < from || library.date[i] >= from + horizon * DAY || signals.value[i] < 0.5) continue;
    if (session[i] !== id) { id = session[i]; sittings.push((current = [])); }
    if (!current.includes(library.song[i])) current.push(library.song[i]);
    played.add(library.song[i]);
  }
  return { played, sittings };
}

/**
 * The in-app honesty check. For each past month: build a playlist from only what was known then, and count
 * how many of its songs the listener went on to play. `chance` is the same count for a random familiar song.
 */
export function backtests(library, flavors, { length = 25, max = 6 } = {}) {
  const signals = engagement(library), out = Object.fromEntries(flavors.map((flavor) => [flavor, []]));
  for (const asOf of cutoffs(library, { max })) {
    const engine = { ...createEngine(library, { asOf }), clock: asOf }, { played } = future(library, signals, asOf), { profile } = engine;
    for (const flavor of flavors) {
      const { tracks } = compose(engine, { flavor, length, order: 'ranked' }),
        hits = tracks.filter((t) => played.has(engine.index.get(t.key))).length;
      let pool = 0, returned = 0;
      for (let s = 0; s < profile.count; s++) {
        if (!profile.loved[s] || (flavor === 'forgotten' && profile.now - profile.last[s] <= DORMANT_DAYS * DAY)) continue;
        pool++;
        if (played.has(s)) returned++;
      }
      out[flavor].push({ asOf, hits, length: tracks.length, chance: pool ? returned / pool : 0 });
    }
  }
  return out;
}
export const backtest = (library, { flavor = 'favorites', ...options } = {}) => backtests(library, [flavor], options)[flavor];
