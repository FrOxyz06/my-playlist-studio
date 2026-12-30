import { LABS, LASTFM, LISTENS, MBID, named } from './net.js';

const SIMILAR_RECORDINGS = 'session_based_days_9000_session_300_contribution_5_threshold_15_limit_50_skip_30';
const SIMILAR_ARTISTS = 'session_based_days_7500_session_300_contribution_3_threshold_10_limit_100_filter_True_skip_30';

/** Songs that other people play beside a song. */
export function createDiscovery({ begin, json, cached }, { identify, loadLastfmKey }) {
  const listenBrainz = (artist, title) => cached('similar', artist + '\n' + title, async () => {
    const id = await identify(artist, title);
    if (!id) return null;
    const rows = await json(LABS + 'similar-recordings/json?' + new URLSearchParams({ recording_mbids: id.recording, algorithm: SIMILAR_RECORDINGS }));
    const tracks = (rows || []).sort((a, b) => b.score - a.score)
      .map((r) => ({ title: r.recording_name, artist: r.artist_credit_name, album: r.release_name || undefined, mbid: r.recording_mbid })).filter(named);
    if (tracks.length >= 8 || !id.artist) return tracks;
    // Rare songs have no song-level data. Fall back to well-loved songs by the closest artists.
    const near = ((await json(LABS + 'similar-artists/json?' + new URLSearchParams({ artist_mbids: id.artist, algorithm: SIMILAR_ARTISTS }))) || []).slice(0, 4);
    for (const other of near) {
      if (!MBID.test(other.artist_mbid || '')) continue;
      const popular = (await json(LISTENS + 'popularity/top-recordings-for-artist/' + other.artist_mbid)) || [];
      tracks.push(...popular.slice(0, 4).map((r) => ({ title: r.recording_name, artist: r.artist_name, album: r.release_name || undefined, mbid: r.recording_mbid, durationMs: r.length || undefined })).filter(named));
    }
    return tracks;
  });

  const lastfm = (artist, title) => cached('lastfm', artist + '\n' + title, async () => {
    const key = await loadLastfmKey();
    if (!key) throw new Error('no key'); // thrown so that adding a key later takes effect at once
    const data = await json(LASTFM + '?' + new URLSearchParams({ method: 'track.getSimilar', artist, track: title, api_key: key, format: 'json', limit: '60', autocorrect: '1' }));
    if (data?.error && data.error !== 6) throw new Error('Last.fm error ' + data.error);
    return (data?.similartracks?.track || []).map((t) => ({ title: t.name, artist: t.artist?.name, durationMs: t.duration ? t.duration * 1000 : undefined })).filter(named);
  });

  return {
    /** One list per source, best first. `reached` is false when no source could be contacted at all. */
    similar: begin(async (artist, title) => {
      const results = await Promise.allSettled([listenBrainz(artist, title), lastfm(artist, title)]);
      return { reached: results.some((r) => r.status === 'fulfilled'), lists: results.filter((r) => r.status === 'fulfilled' && r.value?.length).map((r) => r.value) };
    }),
  };
}
