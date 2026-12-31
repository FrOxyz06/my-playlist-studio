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

/** Has one long list of liked songs, always on shuffle. Something is added most weeks, and what no longer pleases is skipped, then removed. */
export function shuffler({ seed = 25, days = 600 } = {}) {
  const w = world(seed, days), liked = [];
  const add = () => liked.push(w.song('Liked Artist ' + w.int(150), 'Liked ' + w.plays.length + '-' + liked.length, { life: 60 + w.int(900) }));
  for (let n = 0; n < 250; n++) add();
  for (let day = 0; day < days; day++) {
    if (w.random() < 0.3) add();
    if (w.random() < 0.1) continue;
    for (const song of w.mix(liked).slice(0, 8 + w.int(25))) {
      const tired = --song.life < 0;
      w.play(song, day, 8 + w.int(3), tired ? 0.1 : 1);
      if (tired && w.random() < 0.4) liked.splice(liked.indexOf(song), 1);
    }
  }
  return w.plays;
}

/** Goes through artists. A concert, a film or a friend sets off one to three weeks of everything by one of them, old loves included. */
export function phases({ seed = 26, days = 600 } = {}) {
  const w = world(seed, days);
  const artists = Array.from({ length: 70 }, (_, a) => {
    const songs = Array.from({ length: 12 + w.int(40) }, (_, n) => w.song('Phase Artist ' + a, `Phase ${a} song ${n}`));
    return { songs, best: w.mix(songs).slice(0, 6), known: a < 25 };
  });
  let now = artists[0], until = 0, before = artists[1];
  for (let day = 0; day < days; day++) {
    if (day >= until) {
      before = now; now = w.random() < 0.6 ? w.pick(artists.filter((a) => a.known)) : w.pick(artists);
      now.known = true; until = day + 5 + w.int(18);
    }
    if (w.random() < 0.15) continue;
    for (let n = 0; n < 5 + w.int(20); n++) {
      const from = w.random() < 0.65 ? now : w.random() < 0.5 ? before : w.pick(artists.filter((a) => a.known));
      w.play(w.random() < 0.6 ? w.pick(from.best) : w.pick(from.songs), day, 17);
    }
  }
  return w.plays;
}

/** One account for a family: a child who wants the same few songs for weeks, a teenager on this month's hits, a parent with old records. */
export function family({ seed = 27, days = 600 } = {}) {
  const w = world(seed, days), named = (who, n, artists) => w.song(`${who} Artist ${w.int(artists)}`, `${who} ${n}`);
  const records = Array.from({ length: 180 }, (_, n) => named('Parent', n, 45)), nursery = Array.from({ length: 40 }, (_, n) => named('Child', n, 8));
  let wanted = w.mix(nursery).slice(0, 5), hits = Array.from({ length: 40 }, (_, n) => named('Hit', n, 60)), made = 40;
  for (let day = 0; day < days; day++) {
    if (w.random() < 0.05) wanted = w.mix(nursery).slice(0, 3 + w.int(4));
    if (day % 7 === 0) for (let n = 0; n < 4; n++) { hits.shift(); hits.push(named('Hit', made++, 60)); }
    if (w.random() < 0.7) for (let n = 0; n < 3 + w.int(6); n++) w.play(w.pick(wanted), day, 8);
    if (w.random() < 0.8) for (let n = 0; n < 6 + w.int(12); n++) w.play(w.pick(hits), day, 16, w.random() < 0.25 ? 0.2 : 1);
    if (w.random() < 0.4) for (const song of w.mix(records).slice(0, 10)) w.play(song, day, 20);
  }
  return w.plays;
}

/** Listens now and then, a few songs at a time: what comes to mind. What came to mind lately does so again, but anything may. */
export function occasional({ seed = 28, days = 900 } = {}) {
  const w = world(seed, days), known = Array.from({ length: 160 }, (_, n) => w.song('Old Artist ' + w.int(60), 'Old ' + n));
  let mind = w.mix(known).slice(0, 12);
  for (let day = 0; day < days; day++) {
    if (w.random() < 0.65) continue;
    if (w.random() < 0.3) { mind.shift(); mind.push(w.random() < 0.25 ? w.song('New Artist ' + w.int(200), 'New ' + day) : w.pick(known)); }
    for (let n = 0; n < 2 + w.int(6); n++) w.play(w.random() < 0.7 ? w.pick(mind) : w.pick(known), day, 18);
  }
  return w.plays;
}

/** Makes a new playlist each month and wears it out. Now and then puts on the one from a few months or a year ago, for the memories. */
export function monthly({ seed = 29, days = 600 } = {}) {
  const w = world(seed, days), lists = [];
  let current = null, revisit = null, left = 0;
  for (let day = 0; day < days; day++) {
    if (day % 30 === 0) {
      const kept = current ? w.mix(current).slice(0, 6) : [];
      current = kept.concat(Array.from({ length: 25 }, (_, n) => w.song('Month Artist ' + w.int(140), `Month ${day / 30} song ${n}`)));
      lists.push(current);
    }
    if (left-- <= 0 && lists.length > 3 && w.random() < 0.04) { revisit = lists[w.int(lists.length - 2)]; left = 1 + w.int(4); }
    if (w.random() < 0.1) continue;
    for (const song of w.mix(left > 0 && w.random() < 0.7 ? revisit : current).slice(0, 8 + w.int(15))) w.play(song, day, 13);
  }
  return w.plays;
}

/** Stops listening for one to four months, several times a year, and picks up partly where it stopped. Names are Arabic and Japanese. */
export function pauses({ seed = 30, days = 800 } = {}) {
  const w = world(seed, days), names = ['فيروز', 'أم كلثوم', 'وردة', 'خالد', '宇多田ヒカル', '椎名林檎', 'くるり', '中島みゆき', 'スピッツ', '久石譲'];
  const songs = Array.from({ length: 220 }, (_, n) => w.song(w.pick(names) + (n % 3 ? '' : ' ' + (n % 9)), (n % 2 ? 'أغنية ' : '曲 ') + n));
  let phase = w.mix(songs).slice(0, 35), resume = 0, stop = 40 + w.int(60);
  for (let day = 0; day < days; day++) {
    if (day === stop) {
      resume = day + 30 + w.int(90); stop = resume + 40 + w.int(70);
      phase = w.mix(phase).slice(0, 12).concat(w.mix(songs).slice(0, 23)); // some of it is taken along
    }
    if (day < resume || w.random() < 0.2) continue;
    for (let n = 0; n < 6 + w.int(16); n++) w.play(w.random() < 0.85 ? w.pick(phase) : w.pick(songs), day, 15);
  }
  return w.plays;
}

/** Hears a great deal, by hundreds of artists, and seldom the same song twice. A few dozen are kept and come round again. */
export function wide({ seed = 31, days = 600 } = {}) {
  const w = world(seed, days), kept = [];
  let made = 0;
  for (let day = 0; day < days; day++) {
    if (w.random() < 0.05) continue;
    for (let n = 0; n < 15 + w.int(40); n++) {
      if (kept.length > 20 && w.random() < 0.2) { w.play(w.pick(w.random() < 0.5 ? kept.slice(-25) : kept), day, 9); continue; }
      const song = w.song('Wide Artist ' + w.int(900), 'Wide ' + made++);
      w.play(song, day, 9, w.random() < 0.3 ? 0.15 : 1);
      if (w.random() < 0.012) kept.push(song);
    }
  }
  return w.plays;
}

export const LISTENERS = { albums, loops, routines, explorer };
/** Written after all settings had been chosen on the first five. They served one decision since: keep learning from past months. */
export const CHECKERS = { shuffler, phases, family, occasional, monthly, pauses, wide };
