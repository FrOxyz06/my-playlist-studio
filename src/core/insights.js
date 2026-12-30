import { DAY } from './profile.js';
import { daysSince, MOMENTS } from './compose.js';
import { squash, words } from './text.js';

/** The listening timeline: hours per week for the leading artists, with everyone else grouped. */
export function timeline(engine, { layers = 7 } = {}) {
  const { library, heard: signals, profile } = engine;
  if (!profile.end) return { weeks: [], layers: [], rest: [] };
  const start = Math.floor(library.date[0] / DAY / 7) * 7 * DAY, bins = Math.floor((profile.now - start) / (7 * DAY)) + 1;
  // Long histories are drawn by fortnight or month so the shape stays readable.
  const step = Math.max(1, Math.ceil(bins / 130)), size = step * 7 * DAY, count = Math.ceil(bins / step), byArtist = new Map(), rest = new Float64Array(count);
  for (let i = 0; i < profile.end; i++) {
    if (!signals.value[i]) continue;
    const bin = Math.min(count - 1, Math.floor((library.date[i] - start) / size)), a = profile.artistOf[library.song[i]];
    let row = byArtist.get(a);
    if (!row) byArtist.set(a, (row = { total: 0, peak: 0, values: new Float64Array(count) }));
    row.values[bin] += library.ms[i] / 3600000;
    row.total += library.ms[i] / 3600000;
  }
  // Rank by total and by best stretch, so an intense three-month phase earns a layer next to lifelong favorites.
  for (const row of byArtist.values()) for (let i = 0; i < count; i++) row.peak = Math.max(row.peak, row.values[i] + (row.values[i + 1] || 0) + (row.values[i + 2] || 0));
  const chosen = [...byArtist].sort((x, y) => y[1].total * 0.5 + y[1].peak - (x[1].total * 0.5 + x[1].peak)).slice(0, layers);
  const kept = new Set(chosen.map(([a]) => a));
  for (const [a, row] of byArtist) if (!kept.has(a)) row.values.forEach((v, i) => { rest[i] += v; });
  const middle = (row) => row.values.reduce((sum, v, i) => sum + v * i, 0) / (row.total || 1);
  return {
    start, size, weeks: Array.from({ length: count }, (_, i) => start + i * size), rest: [...rest],
    layers: chosen.sort((x, y) => middle(x[1]) - middle(y[1])).map(([a, row]) => ({ artist: profile.artists[a].name, key: profile.artists[a].key, hours: row.total, values: [...row.values] })),
  };
}

const LISTED = 12; // songs the listening page shows at first
export function overview(engine, period = null) {
  const { library, heard: signals, profile } = engine, songs = new Float64Array(profile.count), debut = new Float64Array(profile.count), hours = Array.from({ length: 7 }, () => new Float64Array(24));
  let ms = 0, plays = 0, skips = 0, first = Infinity, last = 0;
  const days = new Set();
  for (let i = 0; i < profile.end; i++) {
    const started = library.date[i] - library.ms[i];
    if (signals.value[i]) debut[library.song[i]] ||= library.date[i];
    if (period && (started < period.from || started >= period.to)) continue;
    plays++; ms += library.ms[i]; skips += signals.skipped[i];
    first = Math.min(first, library.date[i]); last = Math.max(last, library.date[i]);
    if (!signals.value[i]) continue;
    songs[library.song[i]]++;
    const d = new Date(started);
    hours[d.getDay()][d.getHours()] += library.ms[i] / 3600000;
    days.add(Math.floor((started - d.getTimezoneOffset() * 60000) / DAY));
  }
  const artists = new Map(), own = new Map();
  let songCount = 0, newSongs = 0;
  songs.forEach((n, s) => {
    if (!n) return;
    songCount++;
    if (!period || debut[s] >= period.from) newSongs++;
    const a = profile.artistOf[s];
    artists.set(a, (artists.get(a) || 0) + n);
    own.has(a) ? own.get(a).push(s) : own.set(a, [s]);
  });
  const top = [...songs.keys()].filter((s) => songs[s]).sort((a, b) => songs[b] - songs[a]).slice(0, 25);
  // An artist is pictured by a song that is not in the list of songs beside them, where there is one.
  const cover = (s) => library.tracks[s].album || s, listed = new Set(top.slice(0, LISTED).map(cover)), isListed = (s) => listed.has(cover(s));
  const pictures = (a) => {
    const [best, ...more] = own.get(a).sort((x, y) => isListed(x) - isListed(y) || songs[y] - songs[x]).slice(0, 4).map((s) => library.tracks[s]);
    return { best, more };
  };
  return {
    plays, hours: ms / 3600000, skipRate: plays ? skips / plays : 0, days: days.size, songs: songCount, artists: artists.size, newSongs, first, last,
    topSongs: top.map((s) => ({ ...library.tracks[s], plays: songs[s] })),
    topArtists: [...artists].sort((a, b) => b[1] - a[1]).slice(0, 25).map(([a, n]) => ({ key: profile.artists[a].key, name: profile.artists[a].name, plays: n, ...pictures(a) })),
    clock: hours.map((row) => [...row]),
  };
}

/** Listening that probably says nothing about taste: loops and one-day binges. Offered for review, never applied alone. */
export function suspects(engine) {
  const { library, signals, profile } = engine, perDay = new Map();
  for (let i = 0; i < profile.end; i++) {
    if (!signals.value[i]) continue;
    const id = library.song[i] + ':' + Math.floor(library.date[i] / DAY);
    perDay.set(id, (perDay.get(id) || 0) + 1);
  }
  const best = new Map();
  for (const [id, n] of perDay) { const s = +id.split(':')[0]; if (n > (best.get(s) || 0)) best.set(s, n); }
  return [...best]
    .filter(([s, n]) => n >= 10 && n / profile.counted[s] >= 0.4 && profile.days[s] <= 6)
    .sort((a, b) => b[1] - a[1]).slice(0, 12)
    .map(([s, n]) => ({ ...library.tracks[s], plays: profile.counted[s], burst: n, days: profile.days[s] }));
}

/** Search songs and artists the way people type: any word order, prefixes allowed, loved songs first. */
export function searchLibrary(engine, query, limit = 8) {
  const terms = words(query), joined = squash(query), { profile, library } = engine;
  if (!joined) return { songs: [], artists: [] };
  // Punctuation never has to be typed: "dont stop" finds "Don't Stop", and "acdc" finds "AC/DC".
  const entry = (...names) => ({ text: ' ' + words(names.join(' ')).join(' '), solid: names.map(squash) });
  engine.searchText ??= library.tracks.map((t) => entry(t.title, t.artist));
  engine.artistText ??= profile.artists.map((a) => entry(a.name));
  const hit = ({ text, solid }) => (terms.length > 0 && terms.every((t) => text.includes(' ' + t) || (t.length > 3 && text.includes(t)))) || solid.some((name) => name.startsWith(joined) || (joined.length > 4 && name.includes(joined)));
  const songs = [], artists = [];
  engine.searchText.forEach((item, s) => { if (hit(item)) songs.push(s); });
  engine.artistText.forEach((item, a) => { if (hit(item)) artists.push(a); });
  return {
    songs: songs.sort((a, b) => profile.loved[b] - profile.loved[a]).slice(0, limit).map((s) => ({ ...library.tracks[s], plays: profile.counted[s] })),
    artists: artists.sort((a, b) => profile.artists[b].loved - profile.artists[a].loved).slice(0, 4).map((a) => ({ key: profile.artists[a].key, name: profile.artists[a].name, plays: profile.artists[a].counted })),
  };
}

/** The six weeks around this day last year, or null when too little was played then. An export may have stopped long before today. */
export function yearAgo({ profile, library, signals }, now) {
  const ago = new Date(now);
  ago.setFullYear(ago.getFullYear() - 1);
  ago.setHours(0, 0, 0, 0); // the same all day
  const from = ago.getTime() - 21 * DAY, to = ago.getTime() + 21 * DAY, then = new Set();
  for (let i = 0; i < profile.end; i++) {
    if (signals.value[i] && library.date[i] >= from && library.date[i] < to) then.add(library.song[i]);
  }
  return then.size >= 10 ? { from, to, middle: ago } : null;
}
/** Ready-made starting points drawn from this listener's own history. Only offered when the data supports them. */
export function ideas(engine, now = engine.profile.now) {
  const { profile, library, signals } = engine, out = [];
  if (!profile.end) return out;
  let dormant = 0;
  for (let s = 0; s < profile.count; s++) if (profile.days[s] >= 3 && daysSince(profile, s) > 60) dormant++;
  if (dormant >= 15) out.push({ id: 'forgotten', title: 'Songs you drifted from', detail: dormant + ' favorites you have not played in two months', recipe: { flavor: 'forgotten' } });
  const then = yearAgo(engine, now);
  if (then) {
    const { from, to, middle } = then, detail = middle.toLocaleDateString('en', { month: 'long', year: 'numeric' });
    out.push({ id: 'year-ago', title: 'This time last year', detail, recipe: { period: { from, to } } });
  }
  const share = Object.fromEntries(Object.keys(MOMENTS).map((k) => [k, 0]));
  let total = 0;
  for (let i = 0; i < profile.end; i++) if (signals.value[i]) { const d = new Date(library.date[i] - library.ms[i]); total++; for (const [k, m] of Object.entries(MOMENTS)) if (m.test(d.getHours(), d.getDay())) share[k]++; }
  for (const [k, n] of Object.entries(share).filter(([k]) => k !== 'weekend').sort((a, b) => b[1] - a[1]).slice(0, 2))
    if (n / total > 0.15) out.push({ id: k, title: 'Your ' + MOMENTS[k].label.toLowerCase(), detail: Math.round((100 * n) / total) + '% of your listening happens then', recipe: { moment: k } });
  return out;
}
