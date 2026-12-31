import { DAY } from './profile.js';

/*
 * People differ in how fast songs wear off. One plays this month's songs, another the same records for years. Instead of one formula
 * for everybody, the app looks back: which way of counting would have named the right songs in this listener's own past months?
 */
export const FADES = [14, 42, 100, 182, Infinity]; // days until a play counts for about a third
const MONTH = 28 * DAY, MONTHS_BACK = 6, LEAST = 60 * DAY;
const PICKS = 50, PER_ARTIST = 3; // songs each way of counting may name per month
const CONFIDENCE = 25; // how quickly the ways that were right take over from the usual mix
const OPEN = 0.1; // the say of a way outside the usual mix, so that it can prove itself

// The ways of counting: every play at each speed, then days with a play at each speed, then `stillGoing`.
// `usual` is the mix that counts before there are past months to learn from, and what they are weighed against. It counts days, so that
// one night of repeats does not make a favorite. A forgotten song needs two days, and one that went quiet lately returns more often.
const KINDS = {
  favorites: { allowed: () => true, usual: [0, 0, 0, 0, 0, 0, 3, 0, 1, 0, 1] },
  lately: { allowed: (gap) => gap <= 60, usual: [0, 0, 0, 0, 0, 1, 3, 0, 0, 0, 1] },
  forgotten: { allowed: (gap, days) => gap > 60 && days > 1, usual: [0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0] },
};

/** Running counts per song. Reading them is right after `settle`, which lets time pass for every song. */
function counter(count) {
  const columns = () => FADES.map(() => new Float64Array(count));
  const plays = columns(), days = columns(), steady = new Float64Array(count);
  const first = new Float64Array(count), last = new Float64Array(count), faded = new Float64Array(count), today = new Float64Array(count);
  const heard = new Uint32Array(count); // on how many days
  const fade = (s, now) => {
    const gap = (now - faded[s]) / DAY;
    faded[s] = now;
    if (gap <= 0) return;
    for (let k = 0; k < FADES.length - 1; k++) { // the last speed never fades
      const left = Math.exp(-gap / FADES[k]);
      plays[k][s] *= left; days[k][s] *= left;
    }
  };
  return {
    ways: [...plays, ...days, steady], last, heard,
    add(s, date, value) {
      fade(s, date);
      const day = Math.floor(date / DAY), fresh = day !== today[s];
      for (let k = 0; k < FADES.length; k++) { plays[k][s] += value; if (fresh) days[k][s] += value; }
      today[s] = day; first[s] ||= date; last[s] = date;
      if (fresh) heard[s]++;
    },
    settle(now) {
      const often = days.at(-1);
      for (let s = 0; s < count; s++) {
        if (!last[s]) continue;
        fade(s, now);
        steady[s] = stillGoing(often[s], (last[s] - first[s]) / DAY, (now - first[s]) / DAY);
      }
    },
  };
}

/**
 * Plays to expect from a song heard on `days` days, over a `span` from the first to the last, that is `age` days old. A song that used
 * to come by every other day and has been silent for three weeks was dropped; one that comes by monthly has not. (BG/NBD, Fader 2005.)
 */
function stillGoing(days, span, age) {
  const dropped = days > 1 ? ((7 + age) / (7 + span)) ** (1 + days) / (2 + days) : ((7 + age) / 7) ** 2 / 3;
  return (28 * (1 + days)) / (7 + age) / (1 + dropped);
}

/** The best songs by `score`, at most a few per artist. One pass, because most songs never come near the top. */
function best(score, allowed, artistOf, amount) {
  const top = [], room = amount * 2; // spare places, for songs the artist limit turns away
  for (let s = 0; s < score.length; s++) {
    if (!(score[s] > 0) || (top.length === room && score[s] <= score[top[room - 1]]) || !allowed(s)) continue;
    let i = top.length < room ? top.length : room - 1;
    for (; i > 0 && score[top[i - 1]] < score[s]; i--) top[i] = top[i - 1];
    top[i] = s;
  }
  const perArtist = new Map(), out = [];
  for (const s of top) {
    const used = perArtist.get(artistOf[s]) || 0;
    if (used < PER_ARTIST && out.length < amount) { perArtist.set(artistOf[s], used + 1); out.push(s); }
  }
  return out;
}

/**
 * Scores for every song, one list per kind of playlist, around 1 for a song that belongs in it. Uses nothing after `profile.now`,
 * and is worked out when the first playlist asks, so opening the app does not wait for it.
 */
export function habitsOf(library, signals, profile) {
  let made = null;
  const get = (kind) => (made ??= learnHabits(library, signals, profile))[kind];
  return { get favorites() { return get('favorites'); }, get lately() { return get('lately'); }, get forgotten() { return get('forgotten'); } };
}

function learnHabits(library, signals, profile) {
  const { now, end, count, artistOf } = profile, { song, date } = library, counts = counter(count), { ways, last, heard } = counts;
  const allowedAt = (kind, at) => (s) => last[s] > 0 && KINDS[kind].allowed((at - last[s]) / DAY, heard[s]);
  const months = [];
  for (let k = MONTHS_BACK; k > 0; k--) {
    const at = now - k * MONTH;
    if (end && at - date[0] >= LEAST) months.push({ at, played: new Set(), picks: {} });
  }

  let next = 0;
  const look = (month) => {
    counts.settle(month.at);
    for (const kind of Object.keys(KINDS)) month.picks[kind] = ways.map((score) => best(score, allowedAt(kind, month.at), artistOf, PICKS));
  };
  for (let i = 0; i < end; i++) {
    while (next < months.length && date[i] >= months[next].at) look(months[next++]);
    const value = signals.value[i];
    if (!value) continue;
    if (value >= 0.5 && next && date[i] < months[next - 1].at + MONTH) months[next - 1].played.add(song[i]);
    counts.add(song[i], date[i], value);
  }
  while (next < months.length) look(months[next++]);
  counts.settle(now);

  return Object.fromEntries(Object.keys(KINDS).map((kind) => {
    const weights = trust(months, kind), allowed = allowedAt(kind, now), score = new Float64Array(count);
    ways.forEach((way, k) => {
      if (weights[k] < 0.01) return;
      const scale = Math.log1p(way[best(way, allowed, artistOf, 25).at(-1)] || 1);
      for (let s = 0; s < count; s++) if (way[s] && allowed(s)) score[s] += (weights[k] * Math.log1p(way[s])) / scale;
    });
    return [kind, { score, weights }];
  }));
}

/**
 * How far to trust each way of counting: its place in the usual mix, times how often the songs it named were played in the month after.
 * Months that cannot tell the ways apart therefore change nothing.
 */
function trust(months, kind) {
  const { usual } = KINDS[kind], sum = (list) => list.reduce((a, b) => a + b, 0);
  const share = (list) => { const total = sum(list); return list.map((x) => x / total); };
  if (!months.length) return share(usual);
  const right = usual.map((_, k) => {
    let hits = 0, named = 0;
    for (const { picks, played } of months) picks[kind][k].forEach((s, rank) => {
      const weight = rank < 25 ? 2 : 1; // the length of an ordinary playlist
      named += weight;
      if (played.has(s)) hits += weight;
    });
    return named ? hits / named : 0;
  });
  const top = Math.max(...right), start = share(usual);
  return share(right.map((r, k) => (start[k] + OPEN) * Math.exp((CONFIDENCE * (r - top)) / Math.max(0.1, top))));
}
