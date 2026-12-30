import { LISTENS } from './net.js';

/** What is known about an artist. */
export function createArtists({ begin, json, cached }, { identify }) {
  return {
    /** Broad genres for an artist, using one of their songs to be sure which artist is meant. */
    genres: begin((artist, title) => cached('genres', artist, async () => {
      const id = await identify(artist, title);
      if (!id?.artist) return null;
      const [row] = (await json(LISTENS + 'metadata/artist/?' + new URLSearchParams({ artist_mbids: id.artist, inc: 'tag' }))) || [];
      const tags = (row?.tag?.artist || []).filter((t) => t.genre_mbid && t.count > 0).sort((a, b) => b.count - a.count).slice(0, 4).map((t) => t.tag);
      return tags.length ? tags : null;
    })),
  };
}
