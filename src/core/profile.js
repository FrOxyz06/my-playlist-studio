import { artistKey } from './text.js';
import { readFlag } from './history.js';

export const DAY = 86400000;
export const SESSION_GAP = 30 * 60000;
export const RECENT_DAYS = 30;

/**
 * How long is each song? Exports never say. When a song is played to the end, its playing time is the same
 * every time, so the most common long playing time is its length. One-off songs fall back to their longest play.
 * Plays from `asOf` on are ignored: a later, longer play must not change what was known before.
 */
export function estimateDurations(library, asOf = Infinity) {
  const { tracks, song, ms, flags, date } = library;
  const finished = tracks.map(() => null), all = tracks.map(() => null);
  for (let i = 0; i < song.length; i++) {
    if (ms[i] < 30000 || date[i] >= asOf) continue;
    (all[song[i]] ??= []).push(ms[i]);
    if (readFlag(flags[i], 'end') === 1) (finished[song[i]] ??= []).push(ms[i]);
  }
  return Float64Array.from(tracks, (_, s) => {
    const values = finished[s] || all[s];
    if (!values) return 0;
    values.sort((a, b) => a - b);
    if (finished[s]) return values[values.length >> 1];
    let best = 0, bestCount = 1;
    for (let i = 0, j = 0; i < values.length; i++) {
      while (values[i] - values[j] > 1500) j++;
      const count = i - j + 1;
      if (count >= 2 && count >= bestCount) { bestCount = count; best = values[i]; }
    }
    return best || values.at(-1);
  });
}

/**
 * Turn each play into a 0–1 engagement value and a skip decision.
 * Explicit export fields win. Otherwise both are inferred from the share of the song that was heard.
 */
export function engagement(library, durations = estimateDurations(library)) {
  const n = library.song.length, value = new Float32Array(n), skipped = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const length = durations[library.song[i]], heard = length ? Math.min(1, library.ms[i] / length) : 0;
    const skip = readFlag(library.flags[i], 'skip'), end = readFlag(library.flags[i], 'end');
    // Cut off by a disconnect or a closed app is not a rejection.
    const left = end === 2 || (end === 0 && skip !== 1);
    skipped[i] = skip === 2 && heard < 0.8 ? 1 : left && (library.ms[i] < 30000 || heard < 0.35) ? 1 : 0;
    value[i] = skipped[i] || library.ms[i] < 30000 ? 0 : heard >= 0.8 ? 1 : heard;
  }
  return { value, skipped, durations };
}

/** Session number for every play. A gap of 30 minutes starts a new session. */
export function sessions(library) {
  const out = new Int32Array(library.date.length);
  for (let i = 1; i < out.length; i++) out[i] = out[i - 1] + (library.date[i] - library.ms[i] - library.date[i - 1] > SESSION_GAP ? 1 : 0);
  return out;
}

export const FEATURES = ['often', 'days', 'activation', 'week', 'month', 'season', 'finish', 'skips', 'artist', 'gap', 'age', 'chosen'];

/**
 * Per-song facts and model features, using only plays before `asOf`.
 * Everything the recommender knows comes from here, so a backtest cannot see the future by accident.
 */
export function buildProfile(library, { asOf = Infinity, signals = engagement(library, estimateDurations(library, asOf)) } = {}) {
  const { tracks, song, date, flags } = library, count = tracks.length;
  let end = date.length;
  if (asOf !== Infinity) { let low = 0; while (low < end) { const mid = (low + end) >> 1; date[mid] < asOf ? (low = mid + 1) : (end = mid); } }
  const now = asOf === Infinity ? (end ? date[end - 1] : 0) + 1 : asOf;

  const column = () => new Float64Array(count);
  const plays = column(), loved = column(), skips = column(), days = column(), first = column(), last = column(), power = column();
  const week = column(), month = column(), season = column(), chosen = column(), counted = column(), recent = column(), lastDay = new Float64Array(count).fill(-1);
  for (let i = 0; i < end; i++) {
    const s = song[i], age = Math.max(0.04, (now - date[i]) / DAY), e = signals.value[i];
    plays[s]++;
    if (signals.skipped[i]) skips[s] += Math.exp(-age / 180);
    if (!e) continue;
    loved[s] += e;
    counted[s]++;
    if (age <= RECENT_DAYS) recent[s]++;
    if (!first[s]) first[s] = date[i];
    last[s] = date[i];
    const day = Math.floor(date[i] / DAY);
    // Playing one song on repeat all night is one strong day, not forty separate votes.
    const fresh = day !== lastDay[s];
    if (fresh) { days[s]++; lastDay[s] = day; }
    const weight = e * (fresh ? 1 : 0.25);
    power[s] += weight / Math.sqrt(age);
    week[s] += weight * Math.exp(-age / 10);
    month[s] += weight * Math.exp(-age / 43);
    season[s] += weight * Math.exp(-age / 173);
    if (readFlag(flags[i], 'start') === 2) chosen[s] += e;
  }

  const artistOf = new Int32Array(count), artists = [], artistIndex = new Map();
  tracks.forEach((track, s) => {
    const key = artistKey(track.artist);
    let a = artistIndex.get(key);
    if (a === undefined) { a = artists.length; artistIndex.set(key, a); artists.push({ key, name: track.artist, loved: 0, counted: 0, season: 0, songs: 0, last: 0 }); }
    artistOf[s] = a;
    if (!loved[s]) return;
    const artist = artists[a];
    artist.loved += loved[s]; artist.counted += counted[s]; artist.season += season[s]; artist.songs++; artist.last = Math.max(artist.last, last[s]);
  });

  const features = new Float64Array(count * FEATURES.length);
  for (let s = 0; s < count; s++) {
    if (!loved[s]) continue;
    const artist = artists[artistOf[s]], row = s * FEATURES.length;
    features.set([
      Math.log1p(loved[s]), Math.log1p(days[s]), Math.log(power[s] + 0.02),
      Math.log1p(week[s]), Math.log1p(month[s]), Math.log1p(season[s]),
      (loved[s] + 3) / (plays[s] + 5), Math.log1p(skips[s]),
      Math.log1p(artist.season - season[s]), Math.log1p((now - last[s]) / DAY),
      Math.log1p((now - first[s]) / DAY), Math.log1p(chosen[s]),
    ], row);
  }
  // `loved` weighs a half-heard play as half. `counted` and `recent` are whole plays, for anything shown to a person.
  return { now, end, count, plays, loved, counted, recent, skips, days, first, last, week, month, season, artistOf, artists, artistIndex, features, durations: signals.durations };
}
