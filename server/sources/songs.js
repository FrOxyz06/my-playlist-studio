import fs from 'node:fs/promises';
import path from 'node:path';
import { artistKey, isTrackUri, songKey, splitTitle } from '../../src/core/text.js';
import { readBytes } from '../read.js';
import { LABS, MBID, named } from './net.js';

const SPOTIFY_IMAGES = /^https:\/\/([a-z0-9-]+\.)+(spotifycdn\.com|scdn\.co)\//;
const TOGETHER = 25, IN_MEMORY = 300;

const GUESTS = /[([](?:feat\.?|ft\.?|featuring|with) ([^)\]]+)|\s(?:feat\.|ft\.|featuring) (.+)$/i;
/** "Mustard & Travis Scott" → ["Mustard", "Travis Scott"] */
const credits = (names) => names.split(/, | & | \+ | and | x | with | feat\. | ft\. | featuring /i).map((n) => n.trim()).filter(Boolean);
const guestsIn = (title) => { const found = GUESTS.exec(title); return found ? credits(found[1] || found[2]) : []; };

/** Which song is meant, which one it is on Spotify, and its cover. */
export function createSongs({ begin, polite, json, cached, file, onStop }) {
  const waiting = [], images = new Map();
  let gathering = null;
  onStop.push(() => { clearTimeout(gathering); gathering = null; for (const w of waiting.splice(0)) w.reject(new Error('stopped')); });

  const identify = (artist, title) => cached('identity', artist + '\n' + title, async () => {
    const [row] = (await json(LABS + 'acr-lookup/json?' + new URLSearchParams({ artist_credit_name: artist, recording_name: title }))) || [];
    return MBID.test(row?.recording_mbid || '') ? { recording: row.recording_mbid, release: row.release_mbid, artist: row.artist_mbids?.[0] || null, album: row.release_name || null } : null;
  });

  /** Which song this is on Spotify. A list on screen asks for all its songs at the same moment, so they travel in one request. */
  const spotifyId = (artist, title) => new Promise((resolve, reject) => { waiting.push({ artist, title, resolve, reject }); gathering ??= setTimeout(askTogether, 30); });
  async function askTogether() {
    const group = waiting.splice(0, TOGETHER);
    gathering = waiting.length ? setTimeout(askTogether, 0) : null;
    try {
      const rows = (await json(LABS + 'spotify-id-from-metadata/json', { lane: 'covers', method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(group.map((w) => ({ artist_name: w.artist, release_name: '', track_name: w.title }))) })) || [];
      for (const w of group) w.resolve(rows.find((r) => r.artist_name === w.artist && r.track_name === w.title)?.spotify_track_ids?.find((x) => /^[A-Za-z0-9]{22}$/.test(x)) || null);
    } catch (error) { for (const w of group) w.reject(error); }
  }
  const firstId = async (pairs) => (await Promise.all(pairs.map(([artist, title]) => spotifyId(artist, title)))).find(Boolean);
  /**
   * The same song under the names other databases use. A listening history names only the first artist, while a song with guests is filed
   * under all of them. Only the same title, in the same version, by the same artist counts.
   */
  const alsoFiledAs = (artist, title) => cached('filed-as', artist + '\n' + title, async () => {
    const { base, versions } = splitTitle(title), short = versions.length ? base : base.split(' - ')[0];
    const rows = (await json(LABS + 'recording-search/json?' + new URLSearchParams({ query: short + ' ' + artist }), { lane: 'names' })) || [];
    const titles = new Set([songKey(artist, title), versions.length ? '' : songKey(artist, short)]), me = artistKey(artist);
    return rows.map((r) => ({ title: r.recording_name, artist: r.artist_credit_name, release: r.release_mbid || null })).filter(named)
      .filter((r) => titles.has(songKey(artist, r.title)) && [r.artist, ...credits(r.artist)].some((name) => artistKey(name) === me)).slice(0, 8);
  });
  const spotifyUri = (artist, title) => cached('spotify-song', artist + '\n' + title, async () => {
    const guests = guestsIn(title);
    let id = await firstId([[artist, title], ...(guests.length ? [[[artist, ...guests].join(', '), title]] : [])]);
    if (!id) {
      const names = (await alsoFiledAs(artist, title)).flatMap((r) => {
        const all = credits(r.artist), others = all.filter((name) => artistKey(name) !== artistKey(artist)), titles = [title, r.title];
        // Many titles on Spotify name the guests themselves.
        if (others.length) for (const and of [' & ', ' and ']) titles.push(`${r.title} (feat. ${[others.slice(0, -1).join(', '), others.at(-1)].filter(Boolean).join(and)})`);
        return [r.artist, all.join(', ')].flatMap((who) => titles.map((name) => who + '\n' + name));
      });
      id = await firstId([...new Set(names)].slice(0, TOGETHER).map((n) => n.split('\n')));
    }
    return id ? 'spotify:track:' + id : null;
  });

  /** The cover on a song's public Spotify card. Spotify's pictures are kept in memory only, never on disk. */
  function spotifyCover(uri) {
    if (!images.has(uri)) {
      const answer = (async () => {
        const card = await json('https://open.spotify.com/oembed?' + new URLSearchParams({ url: 'https://open.spotify.com/track/' + uri.split(':')[2] }));
        if (!SPOTIFY_IMAGES.test(card?.thumbnail_url || '')) return null;
        const response = await polite(card.thumbnail_url, { redirect: 'error' });
        if (!response.ok || !/^image\/(jpeg|png)/.test(response.headers.get('Content-Type') || '')) throw new Error('No image');
        return readBytes(response, 2_000_000);
      })();
      images.set(uri, answer);
      answer.catch(() => images.delete(uri));
      if (images.size > IN_MEMORY) images.delete(images.keys().next().value);
    }
    return images.get(uri);
  }

  return {
    identify,
    spotifyUri: begin(spotifyUri),
    /** A cover as bytes, or null. Spotify's is quick and nearly always there. */
    artwork: begin(async (artist, title, uri) => {
      const known = isTrackUri(uri) ? uri : await spotifyUri(artist, title);
      return known ? spotifyCover(known) : null;
    }),
    /** The same from the free archive, which has fewer and can take many seconds. Asked separately, so it holds nothing up. */
    archiveArtwork: begin(async (artist, title) => {
      const release = [(await identify(artist, title))?.release, ...(await alsoFiledAs(artist, title)).map((r) => r.release)].find((id) => MBID.test(id || ''));
      if (!release) return null;
      const target = file('covers', release, '.jpg');
      try { return await fs.readFile(target); } catch { /* not cached yet */ }
      const found = await cached('cover-status', release, async () => {
        const response = await polite('https://coverartarchive.org/release/' + release + '/front-250');
        if (response.status === 404) return null;
        if (!response.ok || !/^image\/(jpeg|png)/.test(response.headers.get('Content-Type') || '')) throw new Error('No image');
        const bytes = await readBytes(response, 2_000_000).catch(() => null);
        if (!bytes) return null;
        await fs.mkdir(path.dirname(target), { recursive: true });
        await fs.writeFile(target, bytes);
        return true;
      });
      return found ? fs.readFile(target).catch(() => null) : null;
    }),
    forget: () => images.clear(),
  };
}
