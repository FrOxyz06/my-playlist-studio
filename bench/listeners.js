import { randomFrom } from '../src/core/compose.js';
import { FLAG } from '../src/core/history.js';

/*
 * Made-up listeners for the benchmark. Each follows a habit, written as rules about people ("puts on a record", "loops a song until
 * tired of it"). None of them draws songs by a fading or play-count formula, which is what recommenders and simple rules assume.
 * They were written before the recommender was changed, and are not adjusted to it.
 */
const DAY = 86400000, HOUR = 3600000, END = Date.UTC(2026, 11, 20, 20);

function world(seed, days) {
  const random = randomFrom(seed), plays = [], int = (n) => Math.floor(random() * n), pick = (list) => list[int(list.length)];
  const start = END - days * DAY - 20 * HOUR;
  let clock = 0;
  /** One song from `hour` o'clock on `day`, or right after the one before. `part` is the share of it that is heard. */
  const play = (song, day, hour, part = 1) => {
    clock = Math.max(clock + 2000, start + day * DAY + hour * HOUR);
    clock += Math.round(song.length * part);
    const cut = part < 0.99, skip = cut ? FLAG.skip.yes : FLAG.skip.no, end = cut ? FLAG.end.left : FLAG.end.finished;
    plays.push({ title: song.title, artist: song.artist, album: song.album || null, uri: null, ms: Math.round(song.length * part),
      date: clock,
      flags: (skip << FLAG.skip.shift) | (end << FLAG.end.shift) });
  };
  const song = (artist, title, more) => ({ artist, title, length: 140000 + int(160000), ...more });
  const mix = (list) => { const out = [...list];
    for (let i = out.length - 1; i > 0; i--) { const j = int(i + 1); [out[i], out[j]] = [out[j], out[i]]; } return out; };
  return { random, int, pick, play, song, mix, plays, weekday: (day) => new Date(start + day * DAY).getUTCDay(),
    month: (day) => new Date(start + day * DAY).getUTCMonth() };
}

/**
 * Plays whole records, front to back. Buys a new one every couple of weeks and lives with it for a while; on other evenings takes
 * something off the shelf, choosing by mood (a shelf section) and not by how often it was played. Rarely skips.
 */
export function albums({ seed = 21, days = 600 } = {}) {
  const w = world(seed, days), MOODS = 5, shelf = [];
  const buy = (day) => {
    const by = w.random() < 0.35 && shelf.length ? w.pick(shelf).artist : 'Album Artist ' + shelf.length, name = 'Record ' + shelf.length;
    const songs = Array.from({ length: 8 + w.int(5) }, (_, n) => w.song(by, `${name} side ${n + 1}`, { album: name }));
    shelf.push({ artist: by, songs, mood: w.int(MOODS), bought: day, dud: w.random() < 0.3 });
  };
  for (let n = 0; n < 35; n++) buy(-1000);
  let mood = 0;
  for (let day = 0; day < days; day++) {
    if (w.random() < 0.08) buy(day);
    if (w.random() < 0.12) mood = w.int(MOODS);
    if (w.random() < 0.25) continue; // no music today
    for (let n = 0; n < 1 + w.int(2); n++) {
      const newest = shelf.at(-1), fresh = day - newest.bought < 18 && !newest.dud && w.random() < 0.5;
      const record = fresh ? newest : w.pick(shelf.filter((r) => r.mood === mood && !r.dud).concat(w.random() < 0.1 ? shelf : [])) || newest;
      const stop = w.random() < 0.2 ? w.int(record.songs.length) : Infinity; // called away halfway through
      record.songs.forEach((song, i) => { if (i <= stop) w.play(song, day, 19 + n, i === stop ? 0.4 : 1); });
    }
  }
  return w.plays;
}

/**
 * Falls for one song at a time, plays it over and over for some days until sick of it, and drops it completely. An old one comes back
 * out of the blue (heard in a shop) for a day or two. Between loops there is unremarkable background radio, mostly never heard again.
 */
export function loops({ seed = 22, days = 600 } = {}) {
  const w = world(seed, days), old = [];
  let crush = null, left = 0, revival = null, radio = 0;
  for (let day = 0; day < days; day++) {
    if (left-- <= 0) { if (crush) old.push(crush); crush = w.song('Crush Artist ' + w.int(90), 'Crush ' + day); left = 3 + w.int(12); }
    if (old.length && w.random() < 0.15) revival = { song: w.pick(old), left: 1 + w.int(3) };
    const hour = 14 + w.int(6);
    for (let n = 0; n < 2 + w.int(7); n++) w.play(crush, day, hour);
    if (revival && revival.left-- > 0) for (let n = 0; n < 2 + w.int(3); n++) w.play(revival.song, day, hour);
    for (let n = 0; n < 4 + w.int(14); n++) {
      const song = w.random() < 0.7 ? w.song('Radio Artist ' + w.int(400), 'Radio ' + radio++)
        : w.song('Radio Artist ' + w.int(12), 'Rotation ' + (Math.floor(day / 30) * 10 + w.int(30)));
      w.play(song, day, hour, w.random() < 0.35 ? 0.05 + 0.3 * w.random() : 1);
    }
  }
  return w.plays;
}

/**
 * Same playlists at the same moments: one for the commute, one for work, one for the gym on three days a week, one for Sundays.
 * Always on shuffle. Now and then swaps a few songs of a playlist, and goes through a different one in December and on holiday.
 */
export function routines({ seed = 23, days = 600 } = {}) {
  const w = world(seed, days);
  let made = 0;
  const add = (name) => w.song(`${name} Artist ${w.int(30)}`, `${name} ${made++}`);
  const list = (name, size) => ({ name, songs: Array.from({ length: size }, () => add(name)) });
  const commute = list('Commute', 40), work = list('Work', 120), gym = list('Gym', 30), sunday = list('Sunday', 60),
    december = list('December', 35), beach = list('Beach', 50);
  const session = (from, count, day, hour) => {
    for (const song of w.mix(from.songs).slice(0, count)) w.play(song, day, hour, w.random() < 0.12 ? 0.1 : 1);
  };
  let away = 0;
  for (let day = 0; day < days; day++) {
    for (const p of [commute, work, gym, sunday]) if (w.random() < 0.04) {
      for (let n = 0; n < 3; n++) p.songs[w.int(p.songs.length)] = add(p.name);
    }
    if (away > 0) { away--; session(beach, 12, day, 11); continue; }
    if (w.random() < 0.006) away = 12;
    const weekday = w.weekday(day), working = weekday > 0 && weekday < 6;
    if (working) { session(commute, 7, day, 7); if (w.random() < 0.6) session(work, 14, day, 9); }
    if ([1, 3, 5].includes(weekday)) session(gym, 9, day, 18);
    if (weekday === 0) session(sunday, 16, day, 10);
    if (w.month(day) === 11 && w.random() < 0.7) session(december, 8, day, 20);
  }
  return w.plays;
}

/**
 * A group of friends decides: every few weeks they are into another scene, together. The person explores that scene widely, keeps two or
 * three finds, and mostly leaves the rest. On quiet evenings the finds of all earlier scenes are played as "my list", in full.
 */
export function explorer({ seed = 24, days = 600 } = {}) {
  const w = world(seed, days), keepers = [];
  let scene = -1, until = 0, songs = [];
  for (let day = 0; day < days; day++) {
    if (day >= until) {
      scene++; until = day + 14 + w.int(35);
      songs = Array.from({ length: 70 + w.int(60) }, (_, n) => w.song(`Scene ${scene} Artist ${w.int(18)}`, `Scene ${scene} song ${n}`));
      keepers.push(...w.mix(songs).slice(0, 2 + w.int(4)));
    }
    if (w.random() < 0.15) continue;
    if (w.random() < 0.3) { const at = w.int(keepers.length);
      for (let n = 0; n < Math.min(14, keepers.length); n++) w.play(keepers[(at + n) % keepers.length], day, 21); continue; }
    for (let n = 0; n < 6 + w.int(16); n++) { const song = w.pick(songs), mine = keepers.includes(song);
      w.play(song, day, 16, !mine && w.random() < 0.3 ? 0.15 : 1); }
  }
  return w.plays;
}

export const LISTENERS = { albums, loops, routines, explorer };
