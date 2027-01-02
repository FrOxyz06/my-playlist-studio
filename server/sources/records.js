import { squash } from '../../src/core/text.js';
import { plainTitle } from './names.js';
import { MBID } from './net.js';
import { askWikidata, kindOf, RECORDS, SPOTIFY_ID, STUDIO } from './wikidata.js';

/* The record a song first came out on, as Wikidata knows it. It answers for a whole page at once, and does not need ListenBrainz. */

export const COLLECTION = new RegExp('\\b(hits|best of|greatest|essentials?|ultimate|anthology|collection|tribute|karaoke|undercover|various|'
  + 'soundtrack|now that|vol)\\b', 'i');
const SOON = 2; // years after the song in which its album may come out. A later record is a collection, whatever it is called

/** One entry for each record among the rows: { mb, name, year, kind, studio, ids, groups }. */
export function recordsIn(rows) {
  const all = new Map();
  for (const r of rows) {
    const key = r.mb + r.r, record = all.get(key) || { mb: r.mb, name: r.name, year: Infinity, kinds: [], ids: [], groups: [] };
    all.set(key, record);
    record.year = Math.min(record.year, yearOf(r.date));
    record.kinds.push(...[r.type, r.form].filter(Boolean).map((url) => url.split('/').pop()));
    if (SPOTIFY_ID.test(r.id || '') && !record.ids.includes(r.id)) record.ids.push(r.id);
    if (MBID.test(r.group || '') && !record.groups.includes(r.group)) record.groups.push(r.group);
  }
  return [...all.values()].map(({ kinds, ...record }) => ({ ...record, kind: kindOf(kinds), studio: kinds.includes(STUDIO) }));
}
const yearOf = (date) => Number(/^\d{4}/.exec(date || '')?.[0]) || Infinity;
/**
 * The first record of the one song these rows are about, or null when unsure: { name, single, albums: Spotify's ids, groups: MusicBrainz' ids }.
 * `single` says that Wikidata names no album with the song, which does not mean there is none.
 */
export function firstRecord(rows) {
  const born = Math.min(...rows.map((r) => yearOf(r.born)));
  // Collections are often filed as plain albums, and only the date of the song tells. Without one, only a studio album is certain.
  const inTime = (r) => (born < Infinity ? r.year <= born + SOON : r.studio);
  const fit = recordsIn(rows).filter((r) => r.name && r.year < Infinity && inTime(r) && r.kind !== 'other' && !COLLECTION.test(r.name)
    && r.ids.length + r.groups.length);
  const firsts = [...new Set(rows.map((r) => r.mb))].map((mb) => {
    const own = fit.filter((r) => r.mb === mb), albums = own.filter((r) => r.kind !== 'single');
    return (albums.length ? albums : own).sort((a, b) => a.year - b.year)[0];
  });
  // When two artists of one name each have a song of this name, nobody can tell which is meant.
  if (!firsts[0] || firsts.some((r) => !r || squash(r.name) !== squash(firsts[0].name))) return null;
  const { name, kind } = firsts[0], same = fit.filter((r) => (r.kind === 'single') === (kind === 'single') && squash(r.name) === squash(name));
  return { name, single: kind === 'single', albums: [...new Set(same.flatMap((r) => r.ids))], groups: [...new Set(same.flatMap((r) => r.groups))] };
}

export function createRecords({ patiently, cached, together }) {
  // Waits out a very short "slow down" only. In a longer one ListenBrainz names the records, and nothing piles up for the end of it.
  const ask = together(async (songs) => {
    const rows = await askWikidata(patiently, RECORDS(songs), { lane: 'covers', longest: 5 });
    return songs.map((_, i) => firstRecord(rows.filter((r) => r.n === String(i))));
  }, { most: 50, wait: 60, oneByOne: true });
  return (artist, title) => cached('song-record', artist + '\n' + plainTitle(title), () => ask([artist, plainTitle(title)]));
}
