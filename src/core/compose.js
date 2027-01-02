import { alreadyPlayed, unwanted } from './credits.js';
import { artistKey, songKey } from './text.js';
import { DAY, FEATURES, RECENT_DAYS } from './profile.js';
import { hasNeighbors, related, similarity, strength } from './neighbors.js';

export const MOMENTS = {
  morning: { label: 'Mornings', test: (hour) => hour >= 5 && hour < 11 },
  afternoon: { label: 'Afternoons', test: (hour) => hour >= 11 && hour < 17 },
  evening: { label: 'Evenings', test: (hour) => hour >= 17 && hour < 22 },
  night: { label: 'Late nights', test: (hour) => hour >= 22 || hour < 5 },
  weekend: { label: 'Weekends', test: (_hour, weekday) => weekday === 0 || weekday === 6 },
};
export const DORMANT_DAYS = 60;
export const DEFAULT_RECIPE = {
  seeds: [], flavor: 'favorites', newness: 0, period: null, moment: null,
  length: 25, perArtist: 3, order: 'flow', salt: 1, locked: [], exclude: [], onlySeeds: false,
  avoid: [], // songs shown by earlier versions of this playlist, oldest first: see byTurn
};

// How strongly a second song by the same artist is held back, and how much regenerating shuffles the ranking.
// Both trade accuracy for variety, so both were set by benchmark rather than by taste.
const TUNING = {
  favorites: { discount: 0.08, spread: 0.02 },
  lately: { discount: 0.08, spread: 0.02 },
  forgotten: { discount: 0.08, spread: 0.02 },
  surprise: { discount: 0.35, spread: 0.8 },
  seeded: { discount: 0.08, spread: 0.05 },
  // From a song: overall favorites count for less, and part of the playlist is kept for the song's own artist.
  song: { discount: 0.08, spread: 0.05, liking: 0.5, own: 0.25 },
  // From artists: closeness counts most, or the biggest favorites fill the list whoever was chosen.
  artist: { discount: 0.08, spread: 0.05, liking: 0.25 },
};
/** The part of a playlist, and of the offers for one place in it, that is by the chosen artists. So two or three get five of 25 songs each. */
const leadShare = (artists) => (artists > 2 ? 0.6 : 0.4);

/** How many of the new songs should be by artists already in the history, for each choice of "New music comes from". */
export function knownShare(adventure = 0.5) {
  return adventure <= 0.5 ? 0.75 - (0.25 * Math.max(0, adventure - 0.15)) / 0.35 : Math.max(0, 1 - adventure);
}

/** Small seeded generator, so a recipe and its salt always give the same playlist. */
export function randomFrom(seed) {
  let a = (seed * 2654435761) >>> 0 || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const at = (profile, s, name) => profile.features[s * FEATURES.length + FEATURES.indexOf(name)];
export const daysSince = (profile, s) => (profile.now - profile.last[s]) / DAY;
export const isDormant = (profile, s) => profile.loved[s] > 0 && daysSince(profile, s) > DORMANT_DAYS;

/** For *surprise*, which should not follow the last months: any liked song, a little more often one from many days. */
function anyLiked(profile) {
  const out = new Float64Array(profile.count);
  for (let s = 0; s < profile.count; s++) if (profile.loved[s]) out[s] = at(profile, s, 'finish') * (0.4 + 0.15 * at(profile, s, 'days'));
  return out;
}

/** How much this listener wants each familiar song, by flavor, learned from their own past months: see habits.js. */
export function wanted(engine, flavor) {
  const { profile, habits } = engine;
  if (!habits[flavor]) return anyLiked(profile);
  return habits[flavor].score.map((v, s) => 4 * v * at(profile, s, 'finish')); // songs that get skipped count for less
}

/** Listening inside a date range and/or a time of day, as a per-song weight. Hours use the listener's own clock. */
function windowed(engine, { period, moment }) {
  const { library, signals, profile } = engine, inside = new Float64Array(profile.count), days = new Float64Array(profile.count), count = new Float64Array(profile.count);
  const lastDay = new Float64Array(profile.count).fill(-1), test = MOMENTS[moment]?.test;
  let matched = 0, total = 0;
  for (let i = 0; i < profile.end; i++) {
    const started = library.date[i] - library.ms[i];
    if (period && (started < period.from || started >= period.to)) continue;
    const e = signals.value[i];
    if (!e) continue;
    total += e;
    if (test) { const d = new Date(started); if (!test(d.getHours(), d.getDay())) continue; }
    const s = library.song[i], day = Math.floor(started / DAY);
    matched += e;
    inside[s] += e;
    count[s]++;
    if (day !== lastDay[s]) { days[s]++; lastDay[s] = day; }
  }
  return { inside, days, count, share: total ? matched / total : 0 };
}

export function resolveSong(engine, song) {
  return engine.index.get(song.key ?? songKey(song.artist, song.title));
}

/** Relevance of every familiar song to the chosen songs, artists and genres. Null when nothing was chosen. */
function seedRelevance(engine, seeds) {
  if (!seeds.length) return null;
  const { profile, neighbors, genres = {} } = engine, parts = [];
  for (const seed of seeds) {
    const part = new Float64Array(profile.count);
    if (seed.type === 'genre') {
      const wanted = seed.name.toLowerCase();
      for (let s = 0; s < profile.count; s++)
        if ((genres[profile.artists[profile.artistOf[s]].key] || []).some((g) => g.toLowerCase() === wanted)) part[s] = 1;
    } else {
      let anchors = [];
      if (seed.type === 'song') { const s = resolveSong(engine, seed); if (s !== undefined) anchors = [s]; }
      else {
        const a = profile.artistIndex.get(artistKey(seed.name));
        if (a !== undefined)
          for (let s = 0; s < profile.count; s++) if (profile.artistOf[s] === a && profile.loved[s]) anchors.push(s);
        anchors.sort((x, y) => profile.loved[y] - profile.loved[x]).splice(12);
      }
      // A song nobody here has played gets its place from what other listeners play beside it.
      const near = seed.type === 'song' && !anchors.length && engine.near?.get(seed.key ?? songKey(seed.artist, seed.title));
      if (near) for (let s = 0; s < profile.count; s++) part[s] = Math.max(near.songs.get(engine.library.tracks[s].key) || 0, 0.5 * (near.artists.get(profile.artists[profile.artistOf[s]].key) || 0));
      for (const anchor of anchors) {
        for (const [s, value] of related(neighbors, anchor)) part[s] = Math.max(part[s], Math.sqrt(value));
        if (seed.type === 'artist') part[anchor] = 1.4;
      }
      // A chosen song nobody has played beside anything else still says something about its artist.
      if (seed.type === 'song' && !anchors.some((s) => hasNeighbors(neighbors, s))) {
        const a = profile.artistIndex.get(artistKey(seed.artist));
        if (a !== undefined) for (let s = 0; s < profile.count; s++) if (profile.artistOf[s] === a) part[s] = Math.max(part[s], 0.6);
      }
    }
    parts.push(part);
  }
  const out = new Float64Array(profile.count);
  for (let s = 0; s < out.length; s++) {
    let sum = 0, low = Infinity;
    for (const part of parts) { sum += part[s]; low = Math.min(low, part[s]); }
    out[s] = (0.7 * sum) / parts.length + 0.3 * low; // songs that suit every seed rise above songs that suit one
  }
  return out;
}

// How far a thumb speaks for the artist's other songs. Known songs have their own plays to speak for them, new ones have nothing else.
// Set with bench/thumbs.js. Letting it speak for similar songs as well was tried there and made lists worse for most tastes.
const OF_ARTIST = { known: 0.6, fresh: 1.2 }, MOST = 1.5;
/** What is stored per artist is a third per thumb. A first thumb down is about its own song only, and many thumbs end at a limit. */
const saidOfArtist = (stored = 0) => Math.max(-MOST, Math.min(MOST, stored < 0 ? Math.min(0, stored + 1 / 3) : stored));

/** A second thumb down on the same song: it stays out, unless there is nothing else or the listener keeps it. */
export const REFUSED = -2;

/** Learned adjustments: explicit choices count, and repeatedly shown songs that were never kept fade for a while. */
function feedbackWeight(feedback, key, artist, now, byArtist) {
  if (!feedback) return 1;
  const within = (x) => Math.max(-4, Math.min(4, x || 0)), shown = feedback.shown?.[key];
  let weight = Math.exp(0.35 * within(feedback.songs?.[key]) + byArtist * saidOfArtist(feedback.artists?.[artist]));
  if (shown) weight *= 0.85 ** (shown.count * Math.exp(-Math.max(0, now - shown.at) / (14 * DAY)));
  return weight;
}

/** The act a song counts for when a playlist limits songs per artist. */
const actOf = (engine, track) => track.act ?? engine.acts.key(track.artist);
/**
 * An empty list that holds the locked songs, and what is counted in it. `claim` counts a song in, `countOf` says how many an act has.
 */
export function startList(engine, { exclude, locked = [] }, length) {
  const slots = new Array(length).fill(null), used = new Set(exclude), perAct = new Map();
  const claim = (track) => { used.add(track.key); const act = actOf(engine, track); perAct.set(act, (perAct.get(act) || 0) + 1); };
  placeLocked(slots, locked, claim);
  return { slots, used, claim, countOf: (act) => perAct.get(act) || 0, actOf: (track) => actOf(engine, track) };
}
/** Locked songs keep their places. When the list has become shorter, they move into its last free places instead of vanishing. */
function placeLocked(slots, locked, claim) {
  const late = [];
  for (const entry of locked) { if (entry.index < slots.length && !slots[entry.index]) { slots[entry.index] = { ...entry.track, locked: true }; claim(entry.track); } else late.push(entry.track); }
  for (const track of late.reverse()) { const free = slots.lastIndexOf(null); if (free < 0) break; slots[free] = { ...track, locked: true }; claim(track); }
}

/** Remember what a playlist showed, so *Different songs* can bring others. Songs shown again move to the end. */
export function remembering(avoid, tracks) {
  const now = new Set(tracks.map((t) => t.key));
  return [...(avoid || []).filter((key) => !now.has(key)), ...now].slice(-2000);
}
// How much less a familiar song counts right after its turn, and how much of that is left one list later. Set by benchmark: only songs
// nobody had seen yet ended near chance after a few presses, and a lighter handicap brought the same songs back every other time.
const HANDICAP = 0.4, LINGERS = 0.7;

/**
 * Note which candidates were shown before, and let familiar ones compete at a handicap that wears off, so good songs return before poor
 * ones appear. New music has no such hurry: there, songs nobody has seen go first.
 */
function recall(candidates, avoid, length, keyOf) {
  const shown = new Map(avoid.map((key, i) => [key, i]));
  for (const c of candidates) {
    const i = shown.get(keyOf(c)), listsAgo = i === undefined ? -1 : Math.floor((avoid.length - 1 - i) / length);
    if (listsAgo > 0) c.score *= 1 - HANDICAP * LINGERS ** (listsAgo - 1);
    c.again = i !== undefined;
    c.turn = listsAgo === 0 ? 2 : listsAgo > 0 && c.track ? 1 : 0; // the songs on screen now always come last
  }
  return candidates;
}

/** `total` songs shared between artists as evenly as can be, none with more than `most`. */
function shareOut(artists, total, most) {
  return new Map([...artists].map((a, i) => [a, Math.min(most, Math.floor(total / artists.size) + (i < total % artists.size ? 1 : 0))]));
}

/**
 * Build a playlist. `engine` is { library, signals, profile, neighbors, index, genres, feedback, never }.
 * `pool` holds unheard candidates from discover.js. Returns { tracks, notes }.
 *
 * A playlist from artists holds fewer of their songs than it should when there is a note { kind: 'few-own', artists, from, … }. `artists`
 * lists who falls short, as { name, wanted, got }; `names`, `wanted` and `got` sum that up. `from` says where their songs could have come
 * from in this recipe: 'history', 'new' (only new music: nothing else was asked for, or the history holds no more of them) or 'both'.
 */
export function compose(engine, options = {}, pool = []) {
  const job = readRecipe(engine, options), { recipe, only, cap, ownShare, length } = job, places = openPlaces(job), { open } = places;
  const wantNew = only ? 0 : Math.round(open * Math.max(0, Math.min(1, recipe.newness))), notes = [];
  const songs = withoutRefused(job, familiarSongs(job, places), unheardSongs(job, places, pool)), { familiar, fresh } = songs;
  recall(familiar, recipe.avoid || [], length, (c) => job.known(c).key); recall(fresh, recipe.avoid || [], length, (c) => c.track.key);
  const picker = createPicker(job, places, wantNew), { rotate } = picker, left = (list) => list.filter((c) => !c.done);

  const own = chosenArtistsShare(job, places, songs, rotate, wantNew), picks = own.fresh;
  addNew(job, fresh, picker, picks, wantNew, notes);
  const gotNew = picks.length;
  picks.push(...own.familiar(open - picks.length));
  if (ownShare && !recipe.beside) {
    const amount = Math.min(open - picks.length, Math.round((open - gotNew) * ownShare));
    picks.push(...rotate(left(familiar).filter((c) => c.songArtist), amount, job.known, cap, true));
  }
  if (!only) picks.push(...rotate(left(familiar), open - picks.length, job.known, cap));
  notes.push(...own.missing());
  if (wantNew > gotNew) notes.push({ kind: 'few-new', wanted: wantNew, got: gotNew });
  if (!only && picks.length < open && !familiar.length && fresh.length) picks.push(...rotate(left(fresh), open - picks.length, unheard, cap));
  if (picks.length < open) notes.push({ kind: 'short', wanted: length, got: length - open + picks.length, capped: left(familiar).length > 0 });
  const repeats = picks.filter((c) => c.again).length;
  if (repeats) notes.push({ kind: 'repeats', count: repeats, total: picks.length });

  const tracks = picks.map((c) => (c.track
    ? { ...c.track, isNew: true, reason: { kind: 'new', text: newReason(engine, c.track) } }
    : { ...describe(engine, c.s), reason: explain({ ...engine, clock: job.clock }, c.s, recipe, job.window) }));
  return { tracks: sequence(engine, places.slots, tracks, recipe.order, job.random, job.chosenArtists, job.thumbs), notes };
}

const unheard = (c) => c.track; // a new song among the candidates. A familiar one is `known` below

/** What a recipe asks for, with everything left open filled in. */
function readRecipe(engine, options) {
  const recipe = { ...DEFAULT_RECIPE, ...options }, { seeds } = recipe, { library, feedback } = engine;
  const length = Math.max(1, Math.min(200, Math.max(Math.floor(recipe.length) || 25, recipe.locked.length)));
  const fromSongs = seeds.some((s) => s.type === 'song'), onlyArtists = seeds.length > 0 && seeds.every((s) => s.type === 'artist');
  const start = fromSongs ? TUNING.song : onlyArtists ? TUNING.artist : seeds.length ? TUNING.seeded : null;
  const { discount, spread, liking = 1, own: ownShare = 0 } = { ...TUNING[recipe.flavor], ...start, ...engine.tuning };
  const cap = Math.max(1, recipe.perArtist || 3), random = randomFrom(recipe.salt);
  const chosenArtists = new Set(seeds.filter((s) => s.type === 'artist').map((s) => artistKey(s.name)));
  // The artist of a chosen song gets a fair part of the playlist, unless the listener set their own limit per artist.
  const songArtists = new Set(seeds.filter((s) => s.type === 'song').map((s) => artistKey(s.artist)));
  return {
    engine, recipe, length, discount, spread, liking, ownShare, cap, random, chosenArtists, songArtists, onlyArtists,
    clock: engine.clock ?? Date.now(), never: engine.never || { songs: new Set(), artists: new Set() },
    only: recipe.onlySeeds && onlyArtists, window: recipe.period || recipe.moment ? windowed(engine, recipe) : null,
    ownLimit: cap !== DEFAULT_RECIPE.perArtist || !songArtists.size ? cap : Math.max(cap, Math.ceil((length * ownShare) / songArtists.size)),
    actOf: (track) => actOf(engine, track),
    known: (c) => library.tracks[c.s],
    thumbs: (key) => feedback?.songs?.[key] || 0,
    // Variety comes from sampling in score order. A stronger spread for "surprise", a light one elsewhere.
    jitter: () => Math.exp(-spread * Math.log(-Math.log(Math.min(1 - 1e-9, Math.max(1e-9, random()))))),
  };
}

/** The places of the playlist. Locked songs hold their positions, chosen songs open it, and `open` places are left. `claim` counts a song in. */
function openPlaces({ engine, recipe, length }) {
  const list = startList(engine, recipe, length), { slots, claim } = list;
  for (const track of recipe.beside || []) claim(track); // songs already in the playlist, when looking for a replacement
  for (const seed of recipe.beside ? [] : recipe.seeds) {
    if (seed.type !== 'song') continue;
    const key = seed.key ?? songKey(seed.artist, seed.title), free = slots.indexOf(null);
    if (free < 0 || slots.some((t) => t?.key === key)) continue;
    const known = resolveSong(engine, seed), song = known === undefined ? { ...seed, key, type: undefined } : describe(engine, known);
    slots[free] = { ...song, isSeed: true, reason: { kind: 'seed', text: 'You started here' } };
    claim(slots[free]);
  }
  return { ...list, open: slots.filter((t) => !t).length };
}

/** Songs from the history that may be used, with a score. */
function familiarSongs({ engine, recipe, never, window, liking, onlyArtists, only, chosenArtists, songArtists, clock, jitter }, { used }) {
  const { profile, library, feedback } = engine, relevance = seedRelevance(engine, recipe.seeds), base = wanted(engine, recipe.flavor), out = [];
  const forgotten = recipe.flavor === 'forgotten', nearby = onlyArtists || recipe.seeds.every((x) => x.type === 'genre') ? 0 : 0.02;
  for (let s = 0; s < profile.count; s++) {
    const track = library.tracks[s], artist = profile.artists[profile.artistOf[s]];
    if (!profile.loved[s] || used.has(track.key) || unwanted(never, track)) continue;
    let score = base[s];
    if (window) {
      if (!window.inside[s]) continue;
      if (recipe.period) score = forgotten && !isDormant(profile, s) ? 0 : Math.log1p(window.inside[s]) + 0.6 * Math.log1p(window.days[s]);
      else score *= (window.inside[s] + 6 * window.share) / (profile.loved[s] + 6) / (window.share || 1);
    }
    if (relevance) score = (relevance[s] + nearby) * (score + (forgotten ? 0 : 0.1)) ** liking;
    if (!(score > 0)) continue;
    if (only && !chosenArtists.has(artist.key)) continue;
    score *= feedbackWeight(feedback, track.key, artist.key, clock, OF_ARTIST.known) * jitter();
    out.push({ s, own: chosenArtists.has(artist.key), songArtist: songArtists.has(artist.key), score });
  }
  return out;
}

/** New songs that may be used, with a score. */
function unheardSongs({ engine, never, actOf, clock, jitter }, { used }, pool) {
  return pool
    .filter((t) => !used.has(t.key) && !unwanted(never, t) && !alreadyPlayed(engine, t.artist, t.title))
    .map((t) => ({ track: t, score: t.score * feedbackWeight(engine.feedback, t.key, actOf(t), clock, OF_ARTIST.fresh) * jitter() }));
}

/**
 * Without the songs that got a second thumb down, unless nothing else is left. Left out and not only marked down: an artist with few
 * songs needs them all for their share, however low they score.
 */
function withoutRefused({ known, thumbs }, familiar, fresh) {
  const wanting = (key) => thumbs(key) > REFUSED, old = familiar.filter((c) => wanting(known(c).key)), young = fresh.filter((c) => wanting(c.track.key));
  return old.length || young.length ? { familiar: old, fresh: young } : { familiar, fresh };
}

/** Takes the best candidates within the limits per artist and per starting song. */
function createPicker({ recipe, discount, actOf, songArtists, ownLimit }, { used, claim, countOf }, wantNew) {
  // Unless they were chosen, no starting song brings more than a quarter while others still have something to offer.
  const perStart = new Map(), startLimit = recipe.seeds.some((s) => s.type !== 'genre') ? Infinity : Math.ceil(wantNew / 4);
  let limited = true;
  const crowded = (track) => limited && track.via && (perStart.get(track.via) || 0) >= startLimit;
  function take(candidates, amount, trackOf, limit) {
    const chosen = [], list = candidates.sort((a, b) => b.score - a.score);
    while (chosen.length < amount) {
      let best = null, bestScore = 0;
      for (const c of list) {
        if (c.score <= bestScore) break; // sorted, and the artist discount only lowers a score
        if (c.done) continue;
        const key = actOf(trackOf(c)), count = countOf(key);
        if (count >= (songArtists.has(key) ? Math.max(limit, ownLimit) : limit) || used.has(trackOf(c).key) || crowded(trackOf(c))) continue;
        const score = c.score / (limit === Infinity ? 1 : 1 + discount * count);
        if (score > bestScore) { best = c; bestScore = score; }
      }
      if (!best) break;
      best.done = true;
      claim(trackOf(best));
      if (best.track?.via) perStart.set(best.track.via, (perStart.get(best.track.via) || 0) + 1);
      chosen.push(best);
    }
    return chosen;
  }
  return {
    /** Fill from the songs whose turn it is, and only then from the next. `firstTurn` never repeats a song. */
    rotate(candidates, amount, trackOf, limit, firstTurn = false) {
      const chosen = [];
      for (let turn = 0; turn <= 2 && chosen.length < amount; turn++) {
        const list = candidates.filter((c) => !c.done && c.turn === turn && !(firstTurn && c.again));
        chosen.push(...take(list, amount - chosen.length, trackOf, limit));
      }
      return chosen;
    },
    anyStart() { limited = false; },
  };
}

/** Fill up the new songs in `picks`. "Mostly artists you know" is a promise about numbers. The rest introduces as many new artists as it can. */
function addNew({ engine, recipe, cap }, fresh, { rotate, anyStart }, picks, wantNew, notes) {
  const isKnown = (c) => c.track.knownArtist, strangers = fresh.filter((c) => !isKnown(c)), promised = knownShare(recipe.adventure);
  const wanted = Math.min(Math.round(wantNew * promised), wantNew - picks.filter((c) => !isKnown(c)).length); // the chosen artists came first
  picks.push(...rotate(fresh.filter((c) => isKnown(c) && !c.done), Math.max(0, wanted - picks.filter(isKnown).length), unheard, cap));
  for (const limit of [1, Math.min(cap, 2)]) picks.push(...rotate(strangers, wantNew - picks.length, unheard, limit));
  anyStart();
  picks.push(...rotate(fresh.filter((c) => !c.done), wantNew - picks.length, unheard, Math.min(cap, 2)));
  const got = picks.filter(isKnown).length;
  if (picks.length && engine.profile.count && promised >= 0.5 && wanted > got + 1) notes.push({ kind: 'few-known', wanted, got });
}

/**
 * An artist someone picked should lead the playlist, not merely influence it: see leadShare, songs kept in the list included. Several
 * artists share these places, and take turns. New songs join in when new music was asked for, and more of them when the history holds too
 * few. "Most songs by one artist", when set, wins over that share for known and new songs alike, unless only one artist was chosen: then
 * it is about the others. A list of nothing but chosen artists has no such limit.
 *
 * Gives the new songs at once, then `familiar(room)` for the known ones, then `missing()`, a note when somebody falls short.
 */
function chosenArtistsShare({ engine, recipe, length, cap, only, chosenArtists, actOf, known }, { countOf, open }, { familiar, fresh }, rotate, wantNew) {
  if (!chosenArtists.size) return { fresh: [], familiar: () => [], missing: () => [] };
  const { profile } = engine, most = chosenArtists.size > 1 && !only && cap !== DEFAULT_RECIPE.perArtist ? cap : Infinity;
  const there = () => [...chosenArtists].reduce((sum, a) => sum + countOf(a), 0);
  const goal = Math.min(Math.ceil((length + (recipe.beside?.length || 0)) * (only ? 1 : leadShare(chosenArtists.size))), there() + open);
  const share = shareOut(chosenArtists, goal, most);
  const heard = Map.groupBy(familiar.filter((c) => c.own), (c) => profile.artists[profile.artistOf[c.s]].key);
  const unknown = Map.groupBy(fresh.filter((c) => chosenArtists.has(actOf(c.track))), (c) => actOf(c.track));
  /** One song at a time, for whoever has the fewest and may have more. */
  const inTurns = (songs, room, trackOf, wants) => {
    const out = [], done = new Set();
    while (out.length < room) {
      const next = [...chosenArtists].filter((a) => !done.has(a) && countOf(a) < most && wants(a)).sort((a, b) => countOf(a) - countOf(b))[0];
      if (next === undefined) break;
      const found = rotate(songs.get(next) || [], 1, trackOf, Infinity);
      if (found.length) out.push(...found); else done.add(next);
    }
    return out;
  };
  const start = new Map([...chosenArtists].map((a) => [a, countOf(a)])), left = (a) => Math.max(0, share.get(a) - start.get(a));
  const newOnes = (a) => Math.max(Math.round(left(a) * recipe.newness), left(a) - (heard.get(a)?.length || 0));
  const picked = inTurns(unknown, wantNew, unheard, (a) => countOf(a) - start.get(a) < newOnes(a));
  // What is still missing when all their known songs are in comes from new ones too, whoever has them.
  const lacking = goal - there() - [...heard.values()].reduce((sum, list) => sum + list.length, 0);
  picked.push(...inTurns(unknown, Math.min(lacking, wantNew - picked.length), unheard, () => true));
  return {
    fresh: picked,
    familiar(room) {
      const first = inTurns(heard, room, known, (a) => countOf(a) < share.get(a));
      return [...first, ...inTurns(heard, Math.min(room - first.length, goal - there()), known, () => true)];
    },
    missing() {
      const artists = recipe.seeds.filter((seed) => seed.type === 'artist')
        .map(({ name }) => ({ name, wanted: share.get(artistKey(name)), got: countOf(artistKey(name)) })).filter((a) => a.got < a.wanted);
      if (!artists.length || only || recipe.beside) return [];
      const sum = (field) => artists.reduce((total, a) => total + a[field], 0);
      return [{ kind: 'few-own', artists, names: artists.map((a) => a.name), wanted: sum('wanted'), got: sum('got'),
        from: !wantNew ? 'history' : wantNew === open || !artists.some((a) => heard.has(artistKey(a.name))) ? 'new' : 'both' }];
    },
  };
}

export function describe(engine, s) {
  const t = engine.library.tracks[s], length = engine.profile.durations[s];
  return { key: t.key, title: t.title, artist: t.artist, album: t.album, uri: t.uri, durationMs: length || undefined };
}

const listNames = (names) => (names.length > 1 ? names.slice(0, -1).join(', ') + ' and ' + names.at(-1) : names[0]);
const newReason = (engine, track) => (track.because?.length ? 'Goes with ' + listNames(track.because.slice(0, 2)) : 'More by ' + engine.acts.lead(track.artist));
const times = (n) => (n === 1 ? 'once' : n === 2 ? 'twice' : n + ' times');
const monthOf = (time, now) =>
  new Date(time).toLocaleDateString('en', new Date(time).getFullYear() === new Date(now).getFullYear() ? { month: 'long' } : { month: 'long', year: 'numeric' });

/** One plain sentence built from counted facts. If a number appears here, it is in the listener's history. */
export function explain(engine, s, recipe, window) {
  const { profile, neighbors } = engine, plays = profile.counted[s], gap = daysSince(profile, s);
  const anchor = (recipe.seeds || []).filter((x) => x.type === 'song').map((x) => resolveSong(engine, x))
    .filter((x) => x !== undefined).map((x) => [strength(neighbors, x, s), x]).sort((a, b) => b[0] - a[0])[0];
  if (anchor?.[0] > 0) return { kind: 'together', text: 'You play this around ' + engine.library.tracks[anchor[1]].title };
  const own = (recipe.seeds || []).find((x) => x.type === 'song' && artistKey(x.artist) === profile.artists[profile.artistOf[s]].key);
  if (own) return { kind: 'artist', text: 'Also by ' + engine.library.tracks[s].artist + ', like ' + own.title };
  const when = recipe.moment && MOMENTS[recipe.moment].label.toLowerCase();
  if (window && recipe.period) return { kind: 'period', text: 'Played ' + times(window.count[s]) + ' in this period' + (when ? ', counting only ' + when : '') };
  if (window && when) return { kind: 'moment', text: Math.round((100 * window.count[s]) / plays) + '% of its plays are ' + when };
  if (gap > DORMANT_DAYS) return { kind: 'forgotten', text: 'Played ' + times(plays) + ', last in ' + monthOf(profile.last[s], engine.clock ?? Date.now()) };
  if (recipe.flavor === 'lately' && profile.recent[s]) return { kind: 'lately', text: 'Played ' + times(profile.recent[s]) + ' in your latest ' + RECENT_DAYS + ' days' };
  return { kind: 'favorite', text: 'Played ' + times(plays) + ' on ' + profile.days[s] + (profile.days[s] === 1 ? ' day' : ' days') };
}

/** Order songs so neighbours fit together, artists are spaced out, and unfamiliar songs sit between known ones. Songs with a
 * thumb down come last in any order: a place given by chance would look like an answer to that thumb. */
export function sequence(engine, slots, tracks, order, random = Math.random, openers = new Set(), thumbs = () => 0) {
  const out = [...slots], free = out.flatMap((t, i) => (t ? [] : [i])).slice(0, tracks.length);
  if (order === 'shuffle') for (let i = tracks.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [tracks[i], tracks[j]] = [tracks[j], tracks[i]]; }
  const down = (track) => Math.min(0, thumbs(track.key));
  tracks.sort((a, b) => down(b) - down(a));
  free.forEach((slot, i) => { out[slot] = tracks[i]; });
  const list = out.filter(Boolean);
  if (list.length < 3) return list;

  const songs = list.map((t) => engine.index.get(t.key) ?? engine.index.get(t.via));
  const artists = list.map((t) => t.act ?? engine.acts.key(t.artist)), cache = new Map();
  const distance = (a, b) => {
    const id = a < b ? a * 1000 + b : b * 1000 + a;
    let d = cache.get(id);
    if (d === undefined) {
      const x = songs[a], y = songs[b];
      d = x === undefined || y === undefined ? 0.9 : 1 - similarity(engine.neighbors, x, y);
      cache.set(id, d);
    }
    return d;
  };
  const flow = order === 'flow', movable = list.flatMap((t, i) => (t.locked || t.isSeed || down(t) ? [] : [i]));
  const place = list.map((_, i) => i);
  const cost = (i) => {
    let sum = 0;
    if (flow && i > 0) sum += distance(place[i - 1], place[i]);
    for (let gap = 1; gap <= 3 && i - gap >= 0; gap++) if (artists[place[i]] === artists[place[i - gap]]) sum += 4 / gap;
    if (i > 0 && list[place[i]].isNew && list[place[i - 1]].isNew) sum += 0.6;
    if (i === 0 && list[place[0]].isNew) sum += 2;
    if (i === 0 && openers.size && !openers.has(artists[place[0]])) sum += 4;
    return sum;
  };
  const around = (i, j) => { const set = new Set(); for (const x of [i, j]) for (let k = x; k <= Math.min(place.length - 1, x + 3); k++) set.add(k); let sum = 0; for (const k of set) sum += cost(k); return sum; };
  // Pairwise swaps until nothing improves. Bounded, and fast for playlist-sized lists.
  for (let round = 0, improved = true; improved && round < 12; round++) {
    improved = false;
    for (let a = 0; a < movable.length; a++)
      for (let b = a + 1; b < movable.length; b++) {
        const i = movable[a], j = movable[b], before = around(i, j);
        [place[i], place[j]] = [place[j], place[i]];
        if (around(i, j) < before - 1e-9) improved = true;
        else [place[i], place[j]] = [place[j], place[i]];
      }
  }
  return place.map((i) => list[i]);
}

/** Alternatives for one position: same recipe, judged by how well they sit between the two neighbours. */
export function alternatives(engine, options, tracks, index, pool = [], amount = 5) {
  const target = tracks[index], rest = tracks.filter((_, i) => i !== index);
  const find = (beside) => compose(engine, {
    ...options, length: Math.min(200, amount * 4), locked: [], salt: (options.salt || 1) + index + 101, beside,
    newness: target?.isNew ? 1 : 0, order: 'ranked', exclude: [...(options.exclude || []), ...tracks.map((t) => t.key)],
  }, pool).tracks;
  // The rest of the playlist counts towards the limit per artist, unless that leaves nothing to offer.
  let result = find(rest);
  if (!result.length) result = find([]);
  const near = [tracks[index - 1], tracks[index + 1]].filter(Boolean).map((t) => engine.index.get(t.key)).filter((s) => s !== undefined);
  const ranked = result
    .map((track, rank) => { const s = engine.index.get(track.key); return { track, value: (s === undefined ? 0 : near.reduce((sum, n) => sum + similarity(engine.neighbors, n, s), 0)) - rank * 0.03 }; })
    .sort((a, b) => b.value - a.value).map((x) => x.track);
  // Chosen artists have their share of the list already, so they get no more than that share of the offers while there are others.
  const chosen = new Set((options.seeds || []).filter((s) => s.type === 'artist').map((s) => artistKey(s.name)));
  const isOwn = (track) => chosen.has(track.act ?? engine.acts.key(track.artist)), own = ranked.filter(isOwn), others = ranked.filter((t) => !isOwn(t));
  const few = Math.max(Math.floor(amount * leadShare(chosen.size)), amount - others.length), offered = new Set([...own.slice(0, few), ...others.slice(0, amount - Math.min(few, own.length))]);
  return ranked.filter((track) => offered.has(track));
}
