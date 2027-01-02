import { createAhead } from './sources/ahead.js';
import { createArtists } from './sources/artists.js';
import { createDiscovery } from './sources/discovery.js';
import { createNet } from './sources/net.js';
import { createPage } from './sources/page.js';
import { createPhotos } from './sources/photos.js';
import { createSearch } from './sources/search.js';
import { createShelf } from './sources/shelf.js';
import { createSongs } from './sources/songs.js';

/**
 * Free music metadata. ListenBrainz, MusicBrainz, Wikidata, Wikimedia Commons, Spotify's public cards and the Cover Art Archive need no
 * account; Last.fm joins in when the user adds a key. Every answer is cached on disk except Spotify's pictures and what someone typed,
 * every host is paced, and a failure is never taken for "nothing found".
 */
export function createSources({ loadLastfmKey = async () => null, keepAfter, tidy, calm, ...options }) {
  const net = { ...createNet(options), ...createShelf(options.cacheDir, tidy) }, songs = createSongs(net, { keepAfter });
  const artists = createArtists(net, songs), photos = createPhotos(net, songs, artists);
  const { similar } = createDiscovery(net, { ...songs, loadLastfmKey }), { search } = createSearch(net, songs);
  const { artistPage } = createPage(net, artists, photos, songs);
  const { ahead, seen, stop } = createAhead({ ...songs, ...photos, artistPage }, calm);
  return {
    ahead, artistPage: seen(artistPage), albumCover: seen(songs.albumCover),
    search: seen(search), similar: seen(similar), genres: artists.genres, areas: artists.areas, spotifyUri: songs.spotifyUri, prepare: seen(songs.prepare),
    artwork: seen(songs.artwork), archiveArtwork: seen(songs.archiveArtwork),
    artistPhoto: seen(photos.artistPhoto), artistImage: seen(photos.artistImage),
    /** A new Last.fm key deserves a new question, even when the old one was turned down. */
    newKey: () => net.wake('ws.audioscrobbler.com'),
    /** Give up everything queued or under way, for when lookups are turned off. */
    stop() { stop(); net.stop(); },
    /** Whether the newer text about what is sent was agreed to. Until this says so, nothing goes out that only that text names. */
    agree: net.agree,
    async clearCache() { stop(); songs.forget(); photos.forgetPhotos(); await net.clear(net.written); },
  };
}
