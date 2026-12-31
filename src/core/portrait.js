import { compose, daysSince, DEFAULT_RECIPE, describe, DORMANT_DAYS, MOMENTS, wanted } from './compose.js';
import { yearAgo } from './insights.js';
import { DAY } from './profile.js';
import { artistKey } from './text.js';

/*
 * What the Home, artist and genre screens show.
 * Everything is counted from the listener's own plays, so nothing here needs the network.
 */

const MIXES = 6; // ready playlists on Home, a full row or two at every window size
const FEWEST = 6; // songs a ready playlist needs to be worth opening
const STOPPED = 45; // days without a play after which a history no longer speaks of now
const SPARE = 3; // more songs of an artist, for a cover that is already on show
const CURVE_STEPS = 64;
const CURVE_DAYS = 45; // a shorter history has no shape to draw yet

const isLoved = (engine, s) => engine.profile.loved[s] > 0;
const byPlays = (engine) => (x, y) => engine.profile.counted[y] - engine.profile.counted[x];

/** The songs that count for each artist, worked out once per library. */
function songsBy(engine) {
  if (engine.songsBy) return engine.songsBy;
  const map = new Map();
  engine.profile.artistOf.forEach((a, s) => {
    if (!isLoved(engine, s)) return;
    if (!map.has(a)) map.set(a, []);
    map.get(a).push(s);
  });
  return (engine.songsBy = map);
}
const ownSongs = (engine, a) => songsBy(engine).get(a) || [];

const song = (engine, s) => ({ ...describe(engine, s), plays: engine.profile.counted[s], last: engine.profile.last[s] });

/**
 * An artist, with the song that stands for them: its cover is their picture until a photo is found. `more` holds other songs of theirs,
 * for when that one has no cover, or one that is already on show.
 */
function person(engine, a) {
  const { artists, loved } = engine.profile, own = ownSongs(engine, a), best = own.reduce((x, s) => (loved[s] > loved[x] ? s : x), own[0]);
  const others = own.filter((s) => s !== best).sort(byPlays(engine)).slice(0, SPARE);
  return { key: artists[a].key, name: artists[a].name, plays: artists[a].counted, best: own.length ? describe(engine, best) : null,
    more: others.map((s) => describe(engine, s)) };
}

/** Artists found by their key, with a song to picture them by. */
export const pictured = (engine, artists) => artists.map((a) => ({ ...person(engine, engine.profile.artistIndex.get(a.key)), ...a }));

/**
 * The one genre an artist stands under, wherever artists are sorted by genre: the first on their list, by its broadest name on that
 * list. "contemporary r&b" is r&b for someone who is filed under both. Null without genres.
 */
export function mainGenre(genres) {
  const names = genres.map((name) => name.toLowerCase()), [first] = names;
  return names.filter((name) => first.endsWith(' ' + name)).sort((a, b) => a.length - b.length)[0] || first || null;
}
/** Every artist that counts, most played first, with the genres in use and the main one. */
export function everyArtist(engine) {
  const { artists } = engine.profile;
  return [...artists.keys()].filter((a) => artists[a].counted).sort((x, y) => artists[y].counted - artists[x].counted)
    .map((a) => { const genres = engine.genres[artists[a].key] || []; return { ...person(engine, a), genres, main: mainGenre(genres) }; });
}

/** Calls back with the number of every play that counts, for some of the songs. */
function eachPlay({ library, heard, profile }, wanted, visit) {
  for (let i = 0; i < profile.end; i++) if (heard.value[i] && wanted.has(library.song[i])) visit(i);
}
/** Plays in equal steps from the first to the last play in the whole history. Null while that is too short to show a shape. */
function curve(engine, wanted) {
  const { library, profile } = engine, start = library.date[0], span = profile.now - start;
  if (span < CURVE_DAYS * DAY) return null;
  const values = Array(CURVE_STEPS).fill(0);
  eachPlay(engine, wanted, (i) => { values[Math.min(CURVE_STEPS - 1, Math.floor(((library.date[i] - start) / span) * CURVE_STEPS))]++; });
  return { start, end: profile.now, values };
}
/** The first day of the calendar month that holds most plays, or null without any. */
function heyday(engine, wanted) {
  const months = new Map();
  eachPlay(engine, wanted, (i) => {
    const d = new Date(engine.library.date[i]), month = d.getFullYear() * 12 + d.getMonth();
    months.set(month, (months.get(month) || 0) + 1);
  });
  const [best] = [...months].sort((a, b) => b[1] - a[1]);
  return best ? +new Date(Math.floor(best[0] / 12), best[0] % 12, 1) : null;
}

/** Strongest songs played next to these ones, as [song, strength]. */
function playedBeside(engine, songs) {
  const near = new Map(), { from, ids, values } = engine.neighbors;
  for (const s of songs) {
    for (let i = from[s]; i < from[s + 1]; i++) near.set(ids[i], (near.get(ids[i]) || 0) + values[i]);
  }
  return [...near].filter(([s]) => isLoved(engine, s)).sort((a, b) => b[1] - a[1]);
}

/** Keeps the first item for every artist, up to an amount. */
function onePerArtist(items, artistOf, amount) {
  const seen = new Set(), out = [];
  for (const item of items) {
    const artist = artistOf(item);
    if (out.length === amount) break;
    if (!seen.has(artist)) { seen.add(artist); out.push(item); }
  }
  return out;
}

/** A song worth hearing again: loved, then left. With none of those, one of the favourites. */
function pickSong(engine, { today, skip, blocked }) {
  const { profile } = engine;
  const ranked = (flavor, enough) => {
    const score = wanted(engine, flavor);
    return [...score.keys()].filter((s) => score[s] > 0 && enough(s) && !blocked(s)).sort((a, b) => score[b] - score[a]).slice(0, 60);
  };
  let choices = ranked('forgotten', (s) => profile.days[s] >= 3);
  const forgotten = choices.length > 0;
  if (!forgotten) choices = ranked('favorites', () => true);
  if (!choices.length) return { song: null, choices: 0 };
  const s = choices[(today * 7 + skip) % choices.length], artist = profile.artistOf[s];
  const beside = onePerArtist(playedBeside(engine, [s]).map(([x]) => x).filter((x) => !blocked(x) && profile.artistOf[x] !== artist),
    (x) => profile.artistOf[x], 4);
  return {
    song: { ...song(engine, s), forgotten, peak: heyday(engine, new Set([s])) },
    beside: beside.map((x) => describe(engine, x)),
    choices: choices.length,
  };
}

/** Ideas for ready playlists, best first. More than are shown, because some will turn out too short. */
function wishes(engine, { today, now, genres, leaders }) {
  const { artists } = engine.profile, hour = new Date(now).getHours(), lastYear = yearAgo(engine, now);
  const moment = Object.keys(MOMENTS).find((k) => k !== 'weekend' && MOMENTS[k].test(hour));
  const names = { morning: 'For the morning', afternoon: 'For the afternoon', evening: 'For the evening', night: 'For late at night' };
  const genre = genres[today % Math.min(8, genres.length)];
  const top = leaders.slice(0, 8), around = top.map((_, i) => top[(today + i) % top.length]);
  return [
    { name: names[moment], recipe: { moment } },
    { name: 'On repeat', recipe: { flavor: 'lately' } },
    { name: 'Songs you drifted from', recipe: { flavor: 'forgotten' } },
    lastYear && { name: 'This time last year', recipe: { period: { from: lastYear.from, to: lastYear.to } } },
    genre && { name: 'Your ' + spokenGenre(genre), recipe: { seeds: [{ type: 'genre', name: genre }] } },
    ...around.map((a) => ({ name: 'Around ' + artists[a].name, by: artists[a].key,
      recipe: { seeds: [{ type: 'artist', key: artists[a].key, name: artists[a].name }] } })),
  ].filter(Boolean);
}

/**
 * Finished playlists, each led by another artist's cover. The songs come along, so opening one shows exactly these.
 * A playlist around an artist is always led by that artist, so it is only made for someone who leads none yet.
 */
function readyPlaylists(engine, options) {
  const out = [], led = new Set();
  for (const wish of wishes(engine, options)) {
    if (out.length === MIXES) break;
    if (led.has(wish.by)) continue;
    const recipe = { ...DEFAULT_RECIPE, adventure: 0.5, ...wish.recipe, salt: (options.today % 100000) + 1 };
    const { tracks } = compose({ ...engine, clock: options.now }, recipe);
    if (tracks.length < FEWEST) continue;
    const leads = onePerArtist(tracks, (t) => artistKey(t.artist), tracks.length);
    const first = leads.find((t) => (wish.by ? artistKey(t.artist) === wish.by : !led.has(artistKey(t.artist))));
    if (!first) continue;
    led.add(artistKey(first.artist));
    out.push({ name: wish.name, recipe, tracks: [first, ...tracks.filter((t) => t !== first)] });
  }
  return out;
}

/** The day in the listener's own time zone, and which songs they never want suggested. */
const daily = ({ profile, library }, { now, never }) => ({
  today: Math.floor((now - new Date(now).getTimezoneOffset() * 60000) / DAY),
  blocked: (s) => never.songs.has(library.tracks[s].key) || never.artists.has(profile.artists[profile.artistOf[s]].key),
});
/** A song worth bringing back. The same day always gives the same one, and `skip` moves on to the next. */
export const songOfTheDay = (engine, options) => pickSong(engine, { ...daily(engine, options), skip: options.skip || 0 });
/** Home changes with the date, not with new plays: an export stands still, so the day itself picks what comes back. */
export function home(engine, options) {
  const { artists, now: until } = engine.profile, { now, never, genres = [] } = options;
  const leaders = [...artists.keys()].filter((a) => artists[a].season > 0 && !never.artists.has(artists[a].key))
    .sort((a, b) => artists[b].season - artists[a].season);
  const stopped = now - until > STOPPED * DAY;
  const people = stopped ? [...leaders].sort((a, b) => artists[b].counted - artists[a].counted) : leaders;
  return {
    until, stopped,
    mixes: readyPlaylists(engine, { ...daily(engine, options), now, genres, leaders }),
    artists: people.slice(0, 8).map((a) => person(engine, a)),
  };
}

/** One artist, told through the listener's own plays. Null for someone they have not played. */
export function artistStory(engine, key) {
  const { profile, library } = engine, a = profile.artistIndex.get(key), own = ownSongs(engine, a);
  if (!own.length) return null;
  const wanted = new Set(own), order = [...own].sort(byPlays(engine)), genres = engine.genres[key] || [];
  const time = new Map();
  eachPlay(engine, wanted, (i) => { time.set(library.song[i], (time.get(library.song[i]) || 0) + library.ms[i]); });

  const strength = new Map();
  for (const [s, v] of playedBeside(engine, order.slice(0, 12))) {
    const b = profile.artistOf[s];
    if (b !== a) strength.set(b, (strength.get(b) || 0) + v);
  }
  const beside = [...strength].sort((x, y) => y[1] - x[1]).map(([b]) => b);
  // Someone with few plays has few neighbours. People of the same genre, then the most played, complete the row.
  const alike = (b) => (engine.genres[profile.artists[b].key] || []).some((g) => genres.includes(g));
  const rest = [...profile.artists.keys()].filter((b) => b !== a && profile.artists[b].counted && !strength.has(b))
    .sort((x, y) => alike(y) - alike(x) || profile.artists[y].counted - profile.artists[x].counted);
  return {
    ...person(engine, a), genres, songs: own.length,
    first: Math.min(...own.map((s) => profile.first[s])), last: Math.max(...own.map((s) => profile.last[s])),
    rank: 1 + profile.artists.filter((x) => x.counted > profile.artists[a].counted).length,
    peak: heyday(engine, wanted), curve: curve(engine, wanted),
    top: order.slice(0, 10).map((s) => ({ ...song(engine, s), first: profile.first[s], ms: time.get(s) || 0 })),
    left: order.filter((s) => daysSince(profile, s) > DORMANT_DAYS && profile.counted[s] > 2).slice(0, 4).map((s) => song(engine, s)),
    besideThem: beside.length >= 4,
    beside: [...beside, ...rest].slice(0, 8).map((b) => person(engine, b)),
  };
}

/** Genres by how much of the listening they hold. An artist counts in every genre they have; those whose main genre it is come first. */
function genreShares(engine) {
  const { artists } = engine.profile, map = new Map(), total = artists.reduce((sum, a) => sum + a.counted, 0) || 1;
  artists.forEach((artist, a) => {
    if (!artist.counted) return;
    for (const name of new Set((engine.genres[artist.key] || []).map((g) => g.toLowerCase()))) {
      if (!map.has(name)) map.set(name, { name, plays: 0, main: [], also: [] });
      const g = map.get(name);
      g.plays += artist.counted;
      (mainGenre(engine.genres[artist.key]) === name ? g.main : g.also).push(a);
    }
  });
  const byPlaysOf = (x, y) => artists[y].counted - artists[x].counted;
  for (const g of map.values()) { g.share = g.plays / total; g.artists = [...g.main.sort(byPlaysOf), ...g.also.sort(byPlaysOf)]; }
  return [...map.values()].sort((x, y) => y.plays - x.plays);
}

/**
 * The few genres that describe someone best, and the names of the others. Databases file one artist under many near-identical
 * names (R&B, contemporary R&B, neo soul), so the genres that lead are the main genres of the artists played most. Each artist stands
 * with their main genre only, and the page of a genre starts with the same people.
 */
export function genreMap(engine, { amount = 6, people = 9, songs = 12 } = {}) {
  const { artists } = engine.profile, shares = genreShares(engine), led = shares.filter((g) => g.main.length);
  // One artist with one song is no picture of a genre, unless that is all there is.
  const thin = (g) => g.artists.length === 1 && ownSongs(engine, g.artists[0]).length === 1;
  const allThin = led.every(thin), weight = (g) => g.main.reduce((sum, a) => sum + artists[a].counted, 0);
  const chosen = new Set(led.filter((g) => allThin || !thin(g)).sort((x, y) => weight(y) - weight(x)).slice(0, amount));
  const others = shares.filter((g) => !chosen.has(g)).map((g) => g.name);
  const leading = shares.filter((g) => chosen.has(g)).map((g) => {
    const row = g.main.slice(0, people);
    return { name: g.name, share: g.share, count: g.artists.length,
      artists: row.map((a) => person(engine, a)), songs: songsInTurn(engine, row, songs) };
  });
  return { leading, others: others.slice(0, 30) };
}
/** Songs by some artists: everyone's first one, then everyone's second, so nobody fills the list. */
function songsInTurn(engine, artists, amount) {
  const turns = artists.flatMap((a) => [...ownSongs(engine, a)].sort(byPlays(engine)).map((s, turn) => ({ s, turn })));
  return turns.sort((x, y) => x.turn - y.turn || byPlays(engine)(x.s, y.s)).slice(0, amount).map(({ s }) => song(engine, s));
}
const genreSongs = (engine, g, amount) => g.artists.flatMap((a) => ownSongs(engine, a))
  .sort(byPlays(engine)).slice(0, amount).map((s) => song(engine, s));

/** Everything about one genre, or null when nobody has it any more. The first `main` artists stand here, the others are also filed under it. */
export function genreStory(engine, name) {
  const g = genreShares(engine).find((x) => x.name === name);
  return g ? { name, share: g.share, main: g.main.length, artists: g.artists.map((a) => person(engine, a)), songs: genreSongs(engine, g, 10) } : null;
}

/** Genres arrive in small letters. The ones that are spoken letter by letter keep their capitals. */
const spokenGenre = (name) => name.replace(/\b(r&b|edm|idm|uk|dnb|mpb)\b/g, (x) => x.toUpperCase())
  .replace(/\b(k|j|c)-(pop|rock)\b/g, (x) => x[0].toUpperCase() + x.slice(1));
export const genreTitle = (name) => { const spoken = spokenGenre(name); return spoken.slice(0, 1).toUpperCase() + spoken.slice(1); };
