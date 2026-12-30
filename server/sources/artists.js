import { artistKey } from '../../src/core/text.js';
import { LISTENS, MBID, MUSICBRAINZ } from './net.js';
import { leads } from './names.js';
import { askWikidata, FACTS, SPOTIFY_ID } from './wikidata.js';

const TOP = 4; // genres kept per artist
/** Wikidata's names for genres, written the way MusicBrainz and listeners write them. */
const SPELLED = { 'hip-hop': 'hip hop', 'rhythm and blues': 'r&b', 'popular music': 'pop', 'electronic dance music': 'edm' };
function genreName(name) {
  const whole = name.toLowerCase(), plain = whole.replace(/ music$/, '');
  return SPELLED[plain] || SPELLED[whole] || plain;
}
const byVotes = (tags) => tags.sort((a, b) => b.count - a.count).slice(0, TOP);

/** Who an artist is, and what is known about them. Every answer belongs to a MusicBrainz id, so two artists of one name stay apart. */
export function createArtists({ begin, json, patiently, cached, together }, { identify, alsoFiledAs }) {
  /**
   * The id of an artist, sure because of their songs: each song votes for the artist who leads its credit.
   * Null when no song settles it. That is not remembered under the name, because another song may.
   */
  const whoIs = (artist, titles, lane = '') => cached('artist-id', artist, async () => {
    const votes = new Map(), found = await Promise.allSettled(titles.map((title) => identify(artist, title, lane)));
    const vote = (song) => { if (song?.artist && leads(artist, song.credit)) votes.set(song.artist, (votes.get(song.artist) || 0) + 1); };
    found.forEach((f) => vote(f.value));
    if (!votes.size && found.some((f) => f.status === 'rejected')) throw found.find((f) => f.reason).reason;
    // Songs with guests are filed under everyone on them. The search by name says under whom, and then the lookup works.
    if (!votes.size) {
      const others = (await alsoFiledAs(artist, titles[0])).filter((r) => leads(artist, r.artist)).slice(0, 2);
      for (const other of others) vote(await identify(other.artist, other.title, lane));
    }
    return [...votes].sort((a, b) => b[1] - a[1])[0]?.[0] || null;
  }, Boolean);

  /** The only artist of this name or alias in MusicBrainz. With two of them nobody can tell which one is meant. */
  const byName = (artist) => cached('artist-by-name', artist, async () => {
    const name = artist.replace(/["\\]/g, ' '), query = new URLSearchParams({ query: `artist:"${name}" OR alias:"${name}"`, limit: '10', fmt: 'json' });
    const { artists = [] } = (await patiently(MUSICBRAINZ + 'artist?' + query)) || {}, key = artistKey(artist);
    const same = artists.filter((a) => MBID.test(a.id) && [a, ...(a.aliases || [])].some((x) => artistKey(x.name) === key));
    return same.length === 1 ? same[0].id : null;
  });

  const askFacts = together(async (ids) => {
    const rows = await askWikidata(json, FACTS([...new Set(ids)])), common = new Map();
    for (const r of rows) if (r.what === 'genre') { r.value = genreName(r.value); common.set(r.value, (common.get(r.value) || 0) + 1); }
    return ids.map((mb) => {
      const all = (what) => [...new Set(rows.filter((r) => r.mb === mb && r.what === what).map((r) => r.value))];
      const facts = { spotify: all('spotify').filter((id) => SPOTIFY_ID.test(id)), photo: all('photo')[0] || null, names: all('name').slice(0, 40) };
      // Wikidata does not say which genre matters most. The ones shared by more artists are the broader ones, so they go first.
      facts.genres = byVotes(all('genre').map((tag) => ({ tag, count: common.get(tag) }))).map((g) => g.tag);
      return facts.names.length ? facts : null;
    });
  }, { most: 50, wait: 150 });
  const factsOf = (mbid) => cached('artist-facts', mbid, () => askFacts(mbid));

  /** The same from MusicBrainz, which knows more of the smaller artists but answers one question a second. */
  const moreOf = (mbid) => cached('artist-more', mbid, async () => {
    const found = await patiently(MUSICBRAINZ + 'artist/' + mbid + '?inc=url-rels+aliases+genres&fmt=json');
    return found && {
      spotify: (found.relations || []).map((r) => /open\.spotify\.com\/artist\/([A-Za-z0-9]{22})/.exec(r.url?.resource || '')?.[1]).filter(Boolean),
      names: [found, ...(found.aliases || [])].map((x) => x.name).filter((n) => typeof n === 'string').slice(0, 40),
      genres: byVotes((found.genres || []).filter((g) => g.count > 0)).map((g) => g.name),
    };
  });

  const askTags = together(async (ids) => {
    const rows = (await json(LISTENS + 'metadata/artist/?' + new URLSearchParams({ artist_mbids: [...new Set(ids)].join(), inc: 'tag' }))) || [];
    return ids.map((id) => {
      const tags = rows.find((r) => (r.artist_mbid || r.mbid) === id)?.tag?.artist || [];
      const list = byVotes(tags.filter((t) => t.genre_mbid && t.count > 0)).map((t) => t.tag);
      return list.length ? list : null;
    });
  }, { most: 25, wait: 150 });
  const tagsOf = (mbid) => cached('artist-tags', mbid, () => askTags(mbid));

  /**
   * One artist's genres. The quick way asks services that answer for many artists at once. `deep` also asks MusicBrainz, about one
   * artist a second. A service that failed is never taken for "no genres".
   */
  async function genresOf({ name, songs }, deep) {
    let failure = null;
    const attempt = (task) => task.catch((error) => { failure = error; return null; });
    const id = (await attempt(whoIs(name, songs))) || (deep ? await attempt(byName(name)) : null);
    let list = null;
    if (id) list = (await attempt(tagsOf(id))) || (await attempt(factsOf(id)))?.genres;
    if (id && deep && !list?.length) list = (await attempt(moreOf(id)))?.genres;
    if (list?.length) return { genres: list };
    if (failure) return { failed: true, wait: failure.wait || 0 };
    return deep ? { genres: null } : { genres: null, more: true };
  }
  return {
    whoIs, byName, factsOf, moreOf,
    /**
     * Broad genres for several artists, each with a few of their songs to be sure who is meant. In the same order: { genres },
     * with `more` when asking again with `deep` may help, or { failed, wait } when a service did not answer.
     */
    genres: begin((artists, { deep = false } = {}) => Promise.all(artists.map((a) => genresOf(a, deep)))),
  };
}
