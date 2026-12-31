// Do thumbs up and down improve the next list? Usage: node bench/thumbs.js [--people=40] [--from=1] [--rounds=3]
// Every listener here is invented, with a taste that is known: how much they like each song. They are shown a playlist, rate a few songs
// of it, and press "Different songs". Counted is how much they like the songs of the next list that they did not rate themselves.
import { compose, randomFrom, remembering } from '../src/core/compose.js';
import { createEngine } from '../src/core/engine.js';
import { mean } from '../src/core/evaluate.js';
import { addPlays, emptyLibrary, FLAG } from '../src/core/history.js';
import { artistKey, songKey, table } from '../src/core/text.js';

const option = (name, usual) => Number(process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? usual);
const PEOPLE = option('people', 40), FROM = option('from', 1), ROUNDS = option('rounds', 3), RATED = 5, DAY = 86400000, NOW = Date.UTC(2026, 5, 1);
// How much of a person's liking comes from the scene, the artist, and the song itself. The last kind is there to show harm.
const KINDS = { 'by artist': [0.3, 0.6, 0.45], 'by scene': [0.7, 0.3, 0.45], 'by song only': [0, 0, 1] };

/** A year of listening that follows the taste only in part, because playlists and radio choose too, and songs not heard yet. */
export function person(seed, [scene, artist, own]) {
  const random = randomFrom(seed), normal = () => Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
  const scenes = Array.from({ length: 8 }, () => ({ taste: normal(), center: random() * 365, songs: [] })), plays = [], liking = new Map(), pool = [];
  for (let a = 0; a < 72; a++) {
    const from = scenes[a % 8], taste = scene * from.taste + artist * normal(), name = 'Artist ' + a;
    for (let n = 0; n < 10; n++) {
      const song = { artist: name, title: `Song ${a} ${n}`, like: taste + own * normal() }, key = songKey(name, song.title);
      liking.set(key, song.like);
      if (a >= 48 || n >= 7) pool.push({ ...song, key, act: artistKey(name), knownArtist: a < 48, score: Math.exp(0.5 * normal()) });
      else from.songs.push(song);
    }
  }
  for (let day = 0; day < 365; day++) {
    if (random() < 0.2) continue;
    const near = scenes.map((s) => 0.2 + Math.exp(-(((day - s.center) / 60) ** 2)));
    let at = random() * near.reduce((x, y) => x + y), i = 0;
    while (i < 7 && (at -= near[i]) > 0) i++;
    for (let n = 0; n < 14; n++) {
      const { songs } = scenes[i], [x, y] = [songs[Math.floor(random() * songs.length)], songs[Math.floor(random() * songs.length)]];
      const song = random() < 0.5 && y.like > x.like ? y : x, skip = song.like < 0 && random() < 0.25; // sometimes the better one is chosen
      plays.push({ title: song.title, artist: song.artist, album: null, uri: null, ms: skip ? 9000 : 200000,
        date: NOW - (365 - day) * DAY + n * 201000, flags: (skip ? 2 : 1) << FLAG.skip.shift });
    }
  }
  return { library: addPlays(emptyLibrary(), plays).library, pool, liking, random };
}

/** What the app keeps of a rating: see `feedback` in src/ui/worker.js. */
function rate(feedback, track, value) {
  const artist = track.act ?? artistKey(track.artist);
  feedback.songs[track.key] = (feedback.songs[track.key] || 0) + value;
  feedback.artists[artist] = (feedback.artists[artist] || 0) + value / 3;
}

/** Mean liking of unrated songs per list, with and without the ratings, for known songs and for new ones. */
export function trial(seed, kind, newness) {
  const run = (listens) => {
    const { library, pool, liking, random } = person(seed, kind), feedback = { songs: table(), artists: table(), shown: table() };
    const engine = { ...createEngine(library, { feedback }), clock: NOW }, rated = new Set(), out = [];
    for (let avoid = [], n = 0; n <= ROUNDS; n++) {
      const { tracks } = compose(engine, { newness, adventure: 0.5, salt: n + 1, avoid }, pool);
      out.push(mean(tracks.filter((t) => !rated.has(t.key) && !!t.isNew === newness > 0).map((t) => liking.get(t.key))));
      for (const t of [...tracks].sort(() => random() - 0.5).slice(0, RATED)) {
        const like = liking.get(t.key) + (random() - 0.5);
        if (Math.abs(like) < 0.4) continue; // no opinion
        rated.add(t.key);
        if (listens) rate(feedback, t, like > 0 ? 1 : -1);
      }
      avoid = remembering(avoid, tracks);
    }
    return out;
  };
  const without = run(false), withThem = run(true);
  return { without: mean(without.slice(1)), with: mean(withThem.slice(1)), first: without[0] };
}

if (process.argv[1]?.endsWith('thumbs.js')) {
  console.log('Mean liking of songs not rated, 0 is a song picked blindly, 1 is one of the best sixth\n');
  for (const [where, newness] of [['known songs', 0], ['new songs', 1]]) for (const [name, kind] of Object.entries(KINDS)) {
    const rows = Array.from({ length: PEOPLE }, (_, i) => trial(FROM + i, kind, newness)), gain = rows.map((r) => r.with - r.without);
    const m = mean(gain), spread = Math.sqrt(mean(gain.map((g) => (g - m) ** 2)));
    console.log(`${where}, taste ${name}`.padEnd(34), `without ${mean(rows.map((r) => r.without)).toFixed(2)}  with ${mean(rows.map((r) => r.with)).toFixed(2)}`,
      ` gain ${m.toFixed(3)} ± ${spread.toFixed(3)} (error ${(spread / Math.sqrt(PEOPLE)).toFixed(3)}), better for ${gain.filter((g) => g > 0).length} of ${PEOPLE}`);
  }
}
