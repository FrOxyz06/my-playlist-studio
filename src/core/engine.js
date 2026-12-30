import { buildProfile, engagement, estimateDurations } from './profile.js';
import { buildNeighbors } from './neighbors.js';
import { actsIn } from './credits.js';
import { learnHabits } from './habits.js';
import { table } from './text.js';

/** Everything the recommender needs, computed once per library. `asOf` rewinds it for backtests. */
export function createEngine(library, { asOf, genres = {}, feedback = null, never = null, muted = null, signals } = {}) {
  signals ??= engagement(library, estimateDurations(library, asOf));
  const heard = signals; // what was really played, for statistics; `signals` is what the owner wants learned from
  if (muted && (muted.songs?.size || muted.artists?.size)) signals = mute(library, signals, muted);
  const profile = buildProfile(library, { asOf, signals });
  return {
    library, signals, heard, profile, genres: table(genres), feedback, never, acts: actsIn(profile, never),
    neighbors: buildNeighbors(library, signals, { end: profile.end }),
    habits: learnHabits(library, signals, profile),
    index: new Map(library.tracks.map((t, i) => [t.key, i])),
  };
}

/** Listening the owner has left out of their taste keeps its place in the history but teaches nothing. */
function mute(library, signals, muted) {
  const value = signals.value.slice(), off = library.tracks.map((t) => muted.songs?.has(t.key) || muted.artists?.has(t.key.split('|')[0]));
  for (let i = 0; i < value.length; i++) if (off[library.song[i]]) value[i] = 0;
  return { ...signals, value };
}
