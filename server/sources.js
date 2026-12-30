import { createArtists } from './sources/artists.js';
import { createDiscovery } from './sources/discovery.js';
import { createNet } from './sources/net.js';
import { createSearch } from './sources/search.js';
import { createSongs } from './sources/songs.js';

/**
 * Free music metadata. ListenBrainz, Spotify's public song cards and the Cover Art Archive need no account; Last.fm joins in when the
 * user adds a key. Every answer is cached on disk, every host is paced, and every failure returns "nothing found"
 * so the app keeps working offline.
 */
export function createSources({ loadLastfmKey = async () => null, ...options }) {
  const net = createNet(options), { identify, forget, ...songs } = createSongs(net);
  return {
    ...createSearch(net),
    ...createDiscovery(net, { identify, loadLastfmKey }),
    ...createArtists(net, { identify }),
    ...songs,
    /** Give up everything queued or under way, for when lookups are turned off. */
    stop() { net.stop(); },
    async clearCache() { forget(); await net.clear(); },
  };
}
