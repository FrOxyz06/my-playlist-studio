import { artistKey, songKey, splitTitle } from '../../src/core/text.js';
import { LABS, LASTFM, MBID, named, post } from './net.js';
import { leads } from './names.js';
import { askWikidata, SONGS_BY } from './wikidata.js';

export const SIMILAR_RECORDINGS = 'session_based_days_9000_session_300_contribution_5_threshold_15_limit_50_skip_30';
export const SIMILAR_ARTISTS = 'session_based_days_7500_session_300_contribution_3_threshold_10_limit_100_filter_True_skip_30';
const lane = 'music'; // someone is waiting for this
const ENOUGH = 8, LONG = 30, NEAR = 4, EACH = 3; // songs: below ENOUGH everybody is asked, below LONG only ListenBrainz

/** Songs that other people play beside a song. */
export function createDiscovery({ begin, json, cached }, { identify, loadLastfmKey }) {
  const songs = (rows) => (rows || []).map((r) => ({
    title: r.recording_name, artist: r.artist_credit_name, album: r.release_name || undefined, mbid: r.recording_mbid,
  })).filter(named);
  /** What is played beside any of these recordings, closest first. */
  async function beside(recordings) {
    const question = post([{ recording_mbids: recordings, algorithm: SIMILAR_RECORDINGS }]);
    const rows = (await json(LABS + 'similar-recordings/json', { lane, ...question })) || [], once = new Map();
    for (const t of songs(rows.sort((a, b) => b.score - a.score))) {
      const key = songKey(t.artist, t.title);
      if (!once.has(key)) once.set(key, t);
    }
    return [...once.values()];
  }
  /** A few songs led by an artist, from the search by name. No remixes or live cuts. */
  const songsBy = async (artist) => songs(await json(LABS + 'recording-search/json?' + new URLSearchParams({ query: artist }), { lane }))
    .filter((t) => leads(artist, t.artist) && !splitTitle(t.title).versions.length);
  /** The songs these artists are known for, by artist id. */
  async function knownFor(artists) {
    const found = new Map();
    for (const { mb, title } of await askWikidata(json, SONGS_BY(artists), { lane })) found.set(mb, [...new Set([...(found.get(mb) || []), title])]);
    return found;
  }

  /** Songs beside other songs by the same artist, for a song nobody has listened to enough. */
  async function besideOthers(song, artist, thin) {
    const own = (await songsBy(artist)).map((t) => t.mbid);
    if (thin && own.length < EACH && song.artist) {
      const titles = ((await knownFor([song.artist])).get(song.artist) || []).slice(0, 6);
      for (const other of await Promise.all(titles.map((title) => identify(artist, title, lane)))) if (other) own.push(other.recording);
    }
    const others = own.filter((id) => MBID.test(id || '') && id !== song.recording);
    return others.length && (thin || own.length >= EACH) ? (await beside(others)).slice(0, 50) : [];
  }
  /** Well-known songs by the closest artists, for an artist few people play. */
  async function fromNeighbours(song) {
    const rows = await json(LABS + 'similar-artists/json?' + new URLSearchParams({ artist_mbids: song.artist, algorithm: SIMILAR_ARTISTS }), { lane });
    const near = (rows || []).filter((a) => MBID.test(a.artist_mbid || '') && typeof a.name === 'string').slice(0, NEAR);
    if (!near.length) return [];
    const known = await knownFor(near.map((a) => a.artist_mbid)).catch(() => new Map()), found = [];
    for (const { artist_mbid: id, name } of near) {
      const famous = (known.get(id) || []).slice(0, EACH).map((title) => ({ title, artist: name })).filter(named);
      found.push(...(famous.length ? famous : (await songsBy(name).catch(() => [])).slice(0, EACH)));
    }
    return found;
  }

  function listenBrainz(artist, title) {
    let whole = true; // a list that a failure cut short is used now, but asked for again next time
    return cached('similar-songs', artist + '\n' + title, async () => {
      const song = await identify(artist, title, lane);
      if (!song) return null;
      const tracks = await beside([song.recording]), me = artistKey(artist);
      const keyOf = (t) => songKey(t.artist, t.title), have = new Set(tracks.map(keyOf));
      const fresh = (t) => !have.has(keyOf(t)) && have.add(keyOf(t));
      const others = () => besideOthers(song, artist, tracks.length < ENOUGH), neighbours = () => (song.artist ? fromNeighbours(song) : []);
      for (const [below, more] of [[LONG, others], [ENOUGH, neighbours]]) {
        if (tracks.length >= below) break;
        try { tracks.push(...(await more()).filter((t) => artistKey(t.artist) !== me && fresh(t))); } catch { whole = false; }
      }
      return tracks;
    }, () => whole);
  }

  const lastfm = (artist, title) => cached('lastfm', artist + '\n' + title, async () => {
    const key = await loadLastfmKey();
    if (!key) throw new Error('no key'); // thrown so that adding a key later takes effect at once
    const question = new URLSearchParams({
      method: 'track.getSimilar', artist, track: title, api_key: key, format: 'json', limit: '60', autocorrect: '1',
    });
    const data = await json(LASTFM + '?' + question, { anyway: true });
    if (data?.error === 6) return null; // it does not know the song
    if (!Array.isArray(data?.similartracks?.track)) throw new Error('Last.fm error ' + data?.error);
    return data.similartracks.track.map((t) => (
      { title: t.name, artist: t.artist?.name, durationMs: t.duration ? t.duration * 1000 : undefined })).filter(named);
  });

  return {
    /** One list per source, best first. `reached` is false when no source could be contacted at all. */
    similar: begin(async (artist, title) => {
      const results = await Promise.allSettled([listenBrainz(artist, title), lastfm(artist, title)]);
      const answered = results.filter((r) => r.status === 'fulfilled').map((r) => r.value);
      return { reached: answered.length > 0, lists: answered.filter((list) => list?.length) };
    }),
  };
}
