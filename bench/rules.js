import { DORMANT_DAYS } from '../src/core/compose.js';

/*
 * Recommenders of one line each. They share nothing with the app's own scoring: they count plays that lasted, straight from the
 * history. Anything more elaborate has to beat them to be worth having.
 */
const DAY = 86400000, FADES = { 'fading over 6 weeks': 42, 'fading over 6 months': 182, 'most played': Infinity };

/** For each rule the best `amount` songs before `asOf`, at most `cap` per artist, exactly as many as the app is asked for. */
export function simpleRules(library, signals, asOf, { task, amount, cap }) {
  const count = library.tracks.length, last = new Float64Array(count),
    scores = Object.fromEntries(Object.keys(FADES).map((name) => [name, new Float64Array(count)]));
  for (let i = 0; i < library.song.length && library.date[i] < asOf; i++) {
    if (!signals.value[i]) continue;
    const s = library.song[i];
    last[s] = library.date[i];
    for (const [name, days] of Object.entries(FADES)) scores[name][s] += Math.exp(-(asOf - library.date[i]) / DAY / days);
  }
  const allowed = (s) => last[s] > 0 && (task !== 'forgotten' || asOf - last[s] > DORMANT_DAYS * DAY);
  const best = (score) => {
    const perArtist = new Map(), out = [];
    for (const s of [...score.keys()].filter(allowed).sort((a, b) => score[b] - score[a])) {
      const { artist } = library.tracks[s], used = perArtist.get(artist) || 0;
      if (used < cap) { perArtist.set(artist, used + 1); out.push(s); }
      if (out.length === amount) break;
    }
    return out;
  };
  return Object.fromEntries(Object.entries(scores).map(([name, score]) => [name, best(score)]));
}
