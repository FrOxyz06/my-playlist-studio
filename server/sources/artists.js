import { website } from '../../src/core/links.js';
import { artistKey, songKey } from '../../src/core/text.js';
import { unasked } from './consent.js';
import { LISTENS, MBID, MUSICBRAINZ, within } from './net.js';
import { leads, plainTitle } from './names.js';
import { askWikidata, FACTS, PERFORMERS, SPOTIFY_ID } from './wikidata.js';

const TOP = 4; // genres kept per artist
const HEAD_START = 2500; // milliseconds the quick services have before MusicBrainz is asked as well
const FIRST = 700; // milliseconds ListenBrainz has before Wikidata is asked as well, whose time is short
/** Wikidata's names for genres, written the way MusicBrainz and listeners write them. */
const SPELLED = { 'hip-hop': 'hip hop', 'rhythm and blues': 'r&b', 'popular music': 'pop', 'electronic dance music': 'edm' };
export function genreName(name) {
  const whole = name.toLowerCase(), plain = whole.replace(/ music$/, '');
  return SPELLED[plain] || SPELLED[whole] || plain;
}
const SPOTIFY_PAGE = /open\.spotify\.com\/artist\/([A-Za-z0-9]{22})/;
const PLACE = /^(music|culture|folk music|arts?) (of|in) /i; // "music of Lebanon" says where, not what
const byVotes = (tags) => tags.sort((a, b) => b.count - a.count).slice(0, TOP);

/** Who an artist is, and what is known about them. Every answer belongs to a MusicBrainz id, so two artists of one name stay apart. */
export function createArtists({ begin, json, patiently, cached, together }, { identify, alsoFiledAs }) {
  /** Wikidata's answer to who performs a song. Asked when ListenBrainz does not know, or rests. Null when several fit. */
  const performersIn = (lane) => together(async (songs) => {
    const found = await askWikidata(json, PERFORMERS(songs), { lane });
    return songs.map(([artist, title]) => {
      const ids = [...new Set(found.filter((r) => r.artist === artist && r.title === title && MBID.test(r.mb)).map((r) => r.mb))];
      return ids.length === 1 ? ids[0] : null;
    });
  }, { most: 50, wait: 60, oneByOne: true });
  const askPerformers = { page: performersIn('open'), covers: performersIn('faces'), '': performersIn('') };
  const performerOf = (artist, title, lane = '') => (
    cached('performer', artist + '\n' + title, () => askPerformers[lane]([artist, plainTitle(title)])).catch(unasked));

  /**
   * The id of an artist, sure because of their songs: each song votes for the artist who leads its credit. Null when no song settles
   * it. Nothing is remembered under the bare name, because two artists may share it; what each song said is remembered.
   */
  async function whoIs(artist, titles, lane = '') {
    const votes = new Map();
    let failure = null;
    const attempt = (task) => task.catch((error) => { failure = error; return null; });
    const vote = (id) => { if (id) votes.set(id, (votes.get(id) || 0) + 1); };
    const lead = (song) => (song?.artist && leads(artist, song.credit) ? song.artist : null);
    (await Promise.all(titles.map((title) => attempt(identify(artist, title, lane))))).forEach((song) => vote(lead(song)));
    const silent = failure; // the search by name is at the same service
    if (!votes.size) (await Promise.all(titles.map((title) => attempt(performerOf(artist, title, lane))))).forEach(vote);
    // Songs with guests are filed under everyone on them. The search by name says under whom, and then the lookup works.
    if (!votes.size && !silent) {
      const others = ((await attempt(alsoFiledAs(artist, titles[0]))) || []).filter((r) => leads(artist, r.artist)).slice(0, 2);
      for (const other of others) vote(lead(await attempt(identify(other.artist, other.title, lane))));
    }
    if (!votes.size && failure) throw failure;
    return [...votes].sort((a, b) => b[1] - a[1])[0]?.[0] || null;
  }

  /** Every way MusicBrainz writes a name. Its sort name ("Utada, Hikaru") is how a name reads with the family name first. */
  const spellings = (artist) => [artist, ...(artist?.aliases || [])].flatMap((x) => [x?.name, x?.['sort-name']])
    .filter((n) => typeof n === 'string');
  const inQuotes = (text) => '"' + text.replace(/["\\]/g, ' ') + '"';
  /** MusicBrainz' answer to who leads a song of this title: { id }, { several } when two artists of the name do, or null. */
  const byRecording = (artist, title, lane) => cached('song-leader', artist + '\n' + title, async () => {
    const query = `recording:${inQuotes(plainTitle(title))} AND artist:${inQuotes(artist)}`;
    const question = new URLSearchParams({ query, limit: '50', fmt: 'json' });
    const { recordings = [] } = (await patiently(MUSICBRAINZ + 'recording?' + question, { lane })) || {};
    const wanted = songKey(artist, plainTitle(title)), me = artistKey(artist), ids = new Set();
    for (const { title: name, 'artist-credit': [first] = [] } of recordings) {
      const names = [first?.name || '', ...spellings(first?.artist)];
      const fits = typeof name === 'string' && songKey(artist, name) === wanted && names.some((n) => artistKey(n) === me);
      if (fits && MBID.test(first.artist?.id)) ids.add(first.artist.id);
    }
    return ids.size > 1 ? { several: true } : ids.size ? { id: [...ids][0] } : null;
  });
  /** The only artist of this name or alias in MusicBrainz. If the list is longer than one answer, or holds two, nobody can tell. */
  const byName = (artist, lane) => cached('only-artist', artist, async () => {
    const query = `artist:${inQuotes(artist)} OR alias:${inQuotes(artist)}`, key = artistKey(artist);
    const question = new URLSearchParams({ query, limit: '100', fmt: 'json' });
    const { artists = [], count = artists.length } = (await patiently(MUSICBRAINZ + 'artist?' + question, { lane })) || {};
    const same = artists.filter((a) => MBID.test(a.id) && spellings(a).some((n) => artistKey(n) === key));
    return same.length === 1 && count <= 100 ? same[0].id : null;
  });
  /** The slow way to tell who is meant: by a song, and only then by a name nobody else has. */
  async function slowlyWho(artist, title, lane = '') {
    const lead = await byRecording(artist, title, lane);
    return lead ? lead.id || null : byName(artist, lane);
  }
  /**
   * Who an artist is, as soon as anyone can tell: ListenBrainz, then Wikidata as well, and MusicBrainz when neither knows soon.
   * Null when all of them do not know. When one that may know has failed, that is an error: nobody may take it for "unknown".
   */
  async function whoSoon(artist, titles, lane, slowly = (task) => task) {
    const nobody = () => Promise.reject(new Error('nobody')), some = (task) => task.then((id) => id || nobody());
    const listens = whoIs(artist, titles, lane), wikidata = within(FIRST, listens.catch(() => null)).then(async (sure) => {
      if (sure) return null;
      const found = await Promise.all(titles.map((title) => performerOf(artist, title, lane)));
      const ids = new Set(found.filter(Boolean));
      return ids.size === 1 ? [...ids][0] : null;
    });
    const quick = [some(listens), some(wikidata)], known = Promise.any(quick).catch(() => null);
    const slow = within(HEAD_START, known).then((id) => id || slowly(slowlyWho(artist, titles[0], lane)));
    try { return await Promise.any([...quick, some(slow)]); } catch ({ errors }) {
      const failure = errors.findLast((error) => error.message !== 'nobody');
      if (failure) throw failure;
      return null;
    }
  }

  const factsIn = (lane) => together(async (ids) => {
    const rows = await askWikidata(json, FACTS([...new Set(ids)]), { lane }), common = new Map();
    for (const r of rows) {
      if (r.what !== 'genre' || PLACE.test(r.value)) continue;
      r.value = genreName(r.value); common.set(r.value, (common.get(r.value) || 0) + 1);
    }
    return ids.map((mb) => {
      const all = (what) => [...new Set(rows.filter((r) => r.mb === mb && r.what === what).map((r) => r.value))];
      const spotify = all('spotify').filter((id) => SPOTIFY_ID.test(id));
      const facts = { spotify, photo: all('photo')[0] || null, names: all('name').slice(0, 40) };
      // Wikidata does not say which genre matters most. The ones shared by more artists are the broader ones, so they go first.
      facts.genres = byVotes(all('genre').filter((tag) => common.has(tag)).map((tag) => ({ tag, count: common.get(tag) }))).map((g) => g.tag);
      // Two entries for one artist, and no way to tell which is right: then neither its article nor its addresses are used.
      const links = {}, sure = new Set(rows.filter((r) => r.mb === mb && r.item).map((r) => r.item)).size === 1;
      if (sure) for (const what of ['wikipedia', 'website', 'youtube', 'instagram', 'bandcamp']) {
        links[what] = all(what).find((value) => what !== 'website' || website(value)) || null;
      }
      facts.links = sure ? links : null;
      return facts.names.length ? facts : null;
    });
  }, { most: 50, wait: 150, oneByOne: true });
  const askFacts = { page: factsIn('open'), faces: factsIn('faces'), '': factsIn('') };
  const factsOf = (mbid, lane = '') => cached('artist-entry', mbid, () => askFacts[lane](mbid));

  /** The same from MusicBrainz, which knows more of the smaller artists but answers one question a second. */
  const moreOf = (mbid) => cached('artist-more', mbid, async () => {
    const found = await patiently(MUSICBRAINZ + 'artist/' + mbid + '?inc=url-rels+aliases+genres&fmt=json', { none: true });
    return found && {
      spotify: (found.relations || []).map((r) => SPOTIFY_PAGE.exec(r.url?.resource || '')?.[1]).filter(Boolean),
      names: [found, ...(found.aliases || [])].map((x) => x.name).filter((n) => typeof n === 'string').slice(0, 40),
      genres: byVotes((found.genres || []).filter((g) => g.count > 0)).map((g) => g.name),
    };
  });

  const tagsIn = (lane) => together(async (ids) => {
    const question = new URLSearchParams({ artist_mbids: [...new Set(ids)].join(), inc: 'tag' });
    const rows = (await json(LISTENS + 'metadata/artist/?' + question, { lane })) || [];
    const found = (id) => rows.find((r) => (r.artist_mbid || r.mbid) === id);
    // The same answer says where they are from, which new music asks about later. Only for artists it knows: silence is not "unknown".
    await Promise.all(ids.filter(found).map((id) => cached('artist-area', id, () => found(id).area || null).catch(() => {})));
    for (const id of ids.filter(found)) people.set(id, found(id).type === 'Person');
    return ids.map((id) => {
      const tags = found(id)?.tag?.artist || [];
      const list = byVotes(tags.filter((t) => t.genre_mbid && t.count > 0)).map((t) => t.tag);
      return list.length ? list : null;
    });
  }, { most: 25, wait: 150 });
  const people = new Map(), askTags = { '': tagsIn(''), page: tagsIn('page') }; // artist → whether it is one person, as far as heard
  const tagsOf = (mbid, lane = '') => cached('artist-tags', mbid, () => askTags[lane](mbid));

  const askAreas = together(async (ids) => {
    const rows = (await json(LISTENS + 'metadata/artist/?' + new URLSearchParams({ artist_mbids: [...new Set(ids)].join() }), { lane: 'music' })) || [];
    return ids.map((id) => rows.find((r) => (r.artist_mbid || r.mbid) === id)?.area || null);
  }, { most: 25, wait: 150 });
  /** Where the leading artist of a song is from, as MusicBrainz writes it: mostly a country. Null when nobody says. */
  async function areaOf([artist, title]) {
    const song = await identify(artist, title, 'music'), id = song?.artist && leads(artist, song.credit) ? song.artist : null;
    return id ? cached('artist-area', id, () => askAreas(id)) : null;
  }

  /**
   * One artist's genres. The quick way asks services that answer for many artists at once. `deep` also asks MusicBrainz, about one
   * artist a second. A service that failed is never taken for "no genres".
   */
  async function genresOf({ name, songs }, deep) {
    let failure = null;
    const attempt = (task) => task.catch((error) => { failure = error; return null; });
    const id = (await attempt(whoIs(name, songs))) || (deep ? await attempt(slowlyWho(name, songs[0])) : null);
    let list = null;
    if (id) list = (await attempt(tagsOf(id))) || (await attempt(factsOf(id)))?.genres;
    if (id && deep && !list?.length) list = (await attempt(moreOf(id)))?.genres;
    if (list?.length) return { genres: list };
    if (failure) return { failed: true, wait: failure.wait || 0 };
    return deep ? { genres: null } : { genres: null, more: true };
  }
  return {
    whoSoon, factsOf, moreOf, tagsOf, isPerson: (id) => people.get(id) === true,
    /** For songs as [artist, title], the areas of their artists in the same order. Undefined when the question failed. */
    areas: begin((songs) => Promise.all(songs.map((song) => areaOf(song).catch(() => undefined)))),
    /**
     * Broad genres for several artists, each with a few of their songs to be sure who is meant. In the same order: { genres },
     * with `more` when asking again with `deep` may help, or { failed, wait } when a service did not answer.
     */
    genres: begin((artists, { deep = false } = {}) => Promise.all(artists.map((a) => genresOf(a, deep)))),
  };
}
