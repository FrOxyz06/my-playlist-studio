import { artistKey, isTrackUri, songKey, table } from './text.js';

// Each play stores four 2-bit facts. Zero always means "the export did not say".
export const FLAG = {
  skip: { shift: 0, no: 1, yes: 2 },
  shuffle: { shift: 2, no: 1, yes: 2 },
  start: { shift: 4, auto: 1, chosen: 2 },
  end: { shift: 6, finished: 1, left: 2, cut: 3 },
};
export const readFlag = (flags, name) => (flags >> FLAG[name].shift) & 3;

const CHOSEN = new Set(['clickrow', 'playbtn', 'backbtn', 'uriopen', 'click-row', 'click-side']);
const LEFT = new Set(['fwdbtn', 'backbtn', 'clickrow', 'click-row', 'nextbtn']);

function flagsOf(row) {
  let flags = 0;
  if (typeof row.skipped === 'boolean') flags |= (row.skipped ? 2 : 1) << FLAG.skip.shift;
  if (typeof row.shuffle === 'boolean') flags |= (row.shuffle ? 2 : 1) << FLAG.shuffle.shift;
  if (row.reason_start) flags |= (CHOSEN.has(row.reason_start) ? 2 : 1) << FLAG.start.shift;
  if (row.reason_end) flags |= (row.reason_end === 'trackdone' ? 1 : LEFT.has(row.reason_end) ? 2 : 3) << FLAG.end.shift;
  return flags;
}

// Spotify started in 2006. One play dated 1970 or 2090 would stretch every timeline and make real listening look old.
const EARLIEST = Date.UTC(2006, 0, 1), possible = (date) => date >= EARLIEST && date <= Date.now() + 86400000;
/** Names as plain, bounded text. Real titles are far shorter; endless ones only slow matching down. */
const odd = /[\u0000-\u001f]|^\s|\s$/;
const name = (value) => (value.length <= 500 && !odd.test(value)) ? value : value.slice(0, 2000).replace(/[\u0000-\u001f]+/g, ' ').trim().slice(0, 500);

/** Read one exported file, in either Spotify format. Podcasts, videos and malformed rows are ignored. */
export function parseRows(rows) {
  if (!Array.isArray(rows)) throw new Error('This is not a Spotify listening-history file.');
  const plays = [];
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const extended = 'master_metadata_track_name' in row;
    const title = extended ? row.master_metadata_track_name : row.trackName;
    const artist = extended ? row.master_metadata_album_artist_name : row.artistName;
    const ms = Number(extended ? row.ms_played : row.msPlayed);
    const stamp = extended ? row.ts : row.endTime;
    if (typeof title !== 'string' || !name(title) || typeof artist !== 'string' || !name(artist)) continue;
    if (!Number.isFinite(ms) || ms < 0 || typeof stamp !== 'string') continue;
    // Both formats record when playback stopped, in UTC. The basic format omits the zone.
    const date = Date.parse(stamp.includes('T') ? stamp : stamp.replace(' ', 'T') + 'Z');
    if (!possible(date)) continue;
    const album = extended ? row.master_metadata_album_album_name : null;
    plays.push({
      title: name(title),
      artist: name(artist),
      album: typeof album === 'string' ? name(album) : null,
      uri: isTrackUri(row.spotify_track_uri) ? row.spotify_track_uri : null,
      ms: Math.min(ms, 86400000),
      date,
      flags: flagsOf(row),
    });
  }
  return plays;
}

/**
 * The listening library: a song table plus one typed-array column per play field.
 * 300,000 plays take about 5 MB, against roughly 60 MB as objects.
 */
export function emptyLibrary() {
  return { version: 2, tracks: [], song: new Int32Array(0), date: new Float64Array(0), ms: new Int32Array(0), flags: new Uint8Array(0) };
}

/** The basic export says only the minute, and nothing else about a play. What it gave can be told by that, so nothing more is stored. */
const roughly = (date, flags) => !flags && date % 60000 === 0;
/** `flags` with the facts it lacks from `more`. */
function filled(flags, more) {
  for (const { shift } of Object.values(FLAG)) if (!((flags >> shift) & 3)) flags |= more & (3 << shift);
  return flags;
}

/**
 * Add plays, returning a new library sorted by time. The same play in two export formats counts once: with two exact times they must be
 * equal, and where only the minute is known, one play of that length in that minute is it.
 */
export function addPlays(library, plays) {
  const tracks = library.tracks.map((t) => ({ ...t }));
  const index = new Map(tracks.map((t, i) => [t.key, i]));
  const rows = [], alike = new Map(); // song + minute + milliseconds played → the last such row, which leads to the one before it
  const id = (song, date, ms) => song + ':' + Math.floor(date / 60000) + ':' + ms;
  function put(key, song, date, ms, flags) {
    const row = [song, date, ms, flags, alike.get(key)];
    alike.set(key, row); rows.push(row);
  }
  for (let i = 0; i < library.song.length; i++) {
    const song = library.song[i], date = library.date[i], ms = library.ms[i];
    put(id(song, date, ms), song, date, ms, library.flags[i]);
  }

  let added = 0, duplicates = 0;
  for (const play of plays) {
    const key = songKey(play.artist, play.title);
    let song = index.get(key);
    if (song === undefined) {
      song = tracks.length;
      index.set(key, song);
      tracks.push({ key, title: play.title, artist: play.artist, album: play.album || null, uri: play.uri || null });
    } else {
      const track = tracks[song];
      if (!track.uri && play.uri) track.uri = play.uri;
      if (!track.album && play.album) track.album = play.album;
      if (play.title.length < track.title.length) track.title = play.title; // prefer the plain title over "- Remastered"
    }
    const place = id(song, play.date, play.ms), rough = roughly(play.date, play.flags);
    let known = alike.get(place);
    while (known && !(rough || known[1] === play.date || roughly(known[1], known[3]))) known = known[4];
    if (known) {
      duplicates++;
      if (!rough) { if (roughly(known[1], known[3])) known[1] = play.date; known[3] = filled(known[3], play.flags); } // the richer format wins
      continue;
    }
    put(place, song, play.date, play.ms, play.flags);
    added++;
  }

  const sorted = rows.sort((a, b) => a[1] - b[1]);
  return {
    library: {
      version: 2, tracks,
      song: Int32Array.from(sorted, (r) => r[0]),
      date: Float64Array.from(sorted, (r) => r[1]),
      ms: Int32Array.from(sorted, (r) => r[2]),
      flags: Uint8Array.from(sorted, (r) => r[3]),
    },
    added, duplicates,
  };
}

/** The plays of a library, as an export gives them. */
export function playsOf({ tracks, song, date, ms, flags }) {
  return Array.from(song, (s, i) => ({ ...tracks[s], date: date[i], ms: ms[i], flags: flags[i] }));
}

/** Bring a saved library up to date when the rules for "the same song" or for believable dates have changed. */
export function refresh(library) {
  const { tracks, date } = library;
  if (!date.length || (possible(date[0]) && possible(date.at(-1)) && tracks.every((t) => t.key === songKey(t.artist, t.title)))) return library;
  return addPlays(emptyLibrary(), playsOf(library).filter((p) => possible(p.date))).library;
}

/** Convert what 1.x stored on this device: { plays: [{title, artist, ms, date, skipped, uri}], labels }. */
export function fromLegacy(saved) {
  const plays = (Array.isArray(saved?.plays) ? saved.plays : [])
    .filter((p) => p && typeof p.title === 'string' && typeof p.artist === 'string' && name(p.title) && name(p.artist) && possible(p.date) && Number.isFinite(p.ms))
    // 1.x stored false for "not skipped" and for "unknown", so only true carries information.
    .map((p) => ({ title: name(p.title), artist: name(p.artist), album: null, uri: isTrackUri(p.uri) ? p.uri : null, ms: p.ms, date: p.date, flags: p.skipped === true ? 2 : 0 }));
  const genres = table();
  for (const [artist, list] of Object.entries(saved?.labels || {}))
    if (Array.isArray(list) && list.length) genres[artistKey(artist)] = list.filter((g) => typeof g === 'string' && g);
  return { ...addPlays(emptyLibrary(), plays), genres };
}
