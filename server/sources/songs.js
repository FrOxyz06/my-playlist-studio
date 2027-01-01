import { artistKey, isTrackUri, songKey, splitTitle, squash } from '../../src/core/text.js';
import { readBytes } from '../read.js';
import { LABS, MBID, MUSICBRAINZ, named, post, stillLate, within } from './net.js';
import { credits, guestsIn, leads, plainTitle } from './names.js';
import { COLLECTION, createRecords } from './records.js';
import { ALBUMS, askWikidata, SPOTIFY_ID } from './wikidata.js';

const SPOTIFY_IMAGES = /^https:\/\/([a-z0-9-]+\.)+(spotifycdn\.com|scdn\.co)\//;
const SPOTIFY = 'https://open.spotify.com/', TOGETHER = 25, IN_MEMORY = 300;
const ARCHIVE = 'coverartarchive.org';
const REMASTER = /\s*[([](\d{4} )?(digital )?remaster(ed)?( \d{4})?[)\]]$/i; // the same record with the same cover
const ARCHIVE_ALONE = 4000; // milliseconds the archive has for an album before another source is asked as well
// A list on screen does not wait longer to learn which record was the original, or for its cover.
const ALBUM_PATIENCE = 3000, ARCHIVE_PATIENCE = 4000, RECORD_PATIENCE = 3000, HEAD_START = 1500;
const IN_SIGHT = 24; // songs at the start of a list whose covers are on screen, at most
const MOMENT = 10000; // milliseconds in which a cover that is not certain is not looked for again
const PATIENT = 25000; // milliseconds. The archive sometimes needs more than ten seconds, and giving up starts it all over
const KEPT = 200; // free copies fetched in one session, for the next start

/** Which song is meant, which one it is on Spotify, and its cover. */
export function createSongs({ begin, polite, json, patiently, cached, known, together, file, take, put }, { keepAfter = 3000 } = {}) {
  const images = new Map(), names = new Map(), firstRecordOf = createRecords({ patiently, cached, together });

  /** What the databases know about up to 50 songs. Covers on screen have a line of their own, ahead of background work. */
  const lookUp = (lane) => together(async (songs) => {
    const question = post(songs.map(([artist, title]) => ({ artist_credit_name: artist, recording_name: title })));
    const rows = await json(LABS + 'acr-lookup/json', { lane, ...question });
    const answers = [];
    for (const row of rows || []) if (MBID.test(row?.recording_mbid || '')) answers[row.index ?? 0] = {
      recording: row.recording_mbid, release: row.release_mbid, album: row.release_name || null,
      artist: row.artist_mbids?.find((id) => MBID.test(id)) || null, credit: String(row.artist_credit_name || ''),
    };
    return answers;
  }, { most: 50, wait: 30 });
  const lines = { '': lookUp(''), covers: lookUp('covers'), search: lookUp('search'), music: lookUp('music'), page: lookUp('page') };
  /** The recording, its first release, and the leading artist's id. */
  const identify = (artist, title, lane = '') => (
    cached('song', artist + '\n' + plainTitle(title), () => lines[lane]([artist, plainTitle(title)])));

  const askSpotifyIds = together(async (songs) => {
    const asked = songs.map(([artist, title, album = '']) => ({ artist_name: artist, release_name: album, track_name: title }));
    const rows = (await json(LABS + 'spotify-id-from-metadata/json', { lane: 'covers', ...post(asked) })) || [];
    const answer = (q) => rows.find((r) => Object.keys(q).every((k) => (r[k] ?? '') === q[k]))?.spotify_track_ids;
    return asked.map((q) => answer(q)?.filter((x) => SPOTIFY_ID.test(x)));
  }, { most: TOGETHER, wait: 30 });
  /** Spotify's numbers for a song, on one record if it is named. Kept for themselves, because a cover made from them may not be. */
  const spotifyIds = (song) => cached('spotify-ids', song.join('\n'), () => askSpotifyIds(song));
  const firstId = async (songs) => (await Promise.all(songs.map(spotifyIds))).find((ids) => ids?.length)?.[0];

  /**
   * The same song under the names other databases use. A listening history names only the first artist, while a song with guests is filed
   * under all of them. Only the same title, in the same version, by the same artist counts.
   */
  const alsoFiledAs = (artist, title) => cached('filed-as', artist + '\n' + title, async () => {
    const { base, versions } = splitTitle(title), short = versions.length ? base : base.split(' - ')[0];
    const rows = (await json(LABS + 'recording-search/json?' + new URLSearchParams({ query: short + ' ' + artist }), { lane: 'names' })) || [];
    const titles = new Set([songKey(artist, title), versions.length ? '' : songKey(artist, short)]), me = artistKey(artist);
    return rows.map((r) => ({ title: r.recording_name, artist: r.artist_credit_name, release: r.release_mbid || null })).filter(named)
      .filter((r) => titles.has(songKey(artist, r.title)) && [r.artist, ...credits(r.artist)].some((name) => artistKey(name) === me))
      .slice(0, 8);
  });

  const spotifyUri = (artist, title) => cached('spotify-track', artist + '\n' + title, async () => {
    const guests = guestsIn(title), song = await identify(artist, title, 'covers').catch((error) => ({ error })), { album } = song || {};
    const withAlbum = album ? [[artist, title, album]] : [], withGuests = guests.length ? [[[artist, ...guests].join(', '), title]] : [];
    let id = await firstId([...withAlbum, [artist, title], ...withGuests]);
    if (!id) {
      const names = (await alsoFiledAs(artist, title)).flatMap((r) => {
        const all = credits(r.artist), others = all.filter((name) => artistKey(name) !== artistKey(artist)), titles = [title, r.title];
        // Many titles on Spotify name the guests themselves.
        if (others.length) for (const and of [' & ', ' and ']) {
          titles.push(`${r.title} (feat. ${[others.slice(0, -1).join(', '), others.at(-1)].filter(Boolean).join(and)})`);
        }
        return [r.artist, all.join(', ')].flatMap((who) => titles.map((name) => who + '\n' + name));
      });
      id = await firstId([...new Set(names)].slice(0, TOGETHER).map((n) => n.split('\n')));
    }
    if (!id && song?.error) throw song.error; // the name of its record might have found it
    return id ? 'spotify:track:' + id : null;
  });

  /** A public card at Spotify: { title, image }, or null. `what` is "track:…", "album:…" or "artist:…". */
  async function card(what) {
    const question = new URLSearchParams({ url: SPOTIFY + what.replace(':', '/') }), lane = what.startsWith('artist:') ? 'faces' : 'covers';
    const found = await json(SPOTIFY + 'oembed?' + question, { none: true, lane });
    if (found && what.startsWith('album:')) names.set(what, squash(found.title));
    return SPOTIFY_IMAGES.test(found?.thumbnail_url || '') ? { title: String(found.title || ''), image: found.thumbnail_url } : null;
  }
  /** The picture on a card. Spotify's pictures are kept in memory only, never on disk. */
  function picture(what, known) {
    if (!images.has(what)) {
      const answer = (async () => {
        const image = known || (await card(what))?.image;
        if (!image) return null;
        const response = await polite(image, { redirect: 'error', lane: what.startsWith('artist:') ? 'faces' : 'covers' });
        if (!response.ok || !/^image\/(jpeg|png)/.test(response.headers.get('Content-Type') || '')) throw new Error('No image');
        return readBytes(response, 2_000_000);
      })();
      images.set(what, answer);
      answer.catch(() => images.delete(what));
      if (images.size > IN_MEMORY) images.delete(images.keys().next().value);
    }
    return images.get(what);
  }

  const askAlbums = together(async (artists) => {
    const rows = await askWikidata(patiently, ALBUMS([...new Set(artists)]), { lane: 'covers', longest: 5 });
    return artists.map((mb) => rows.filter((r) => r.mb === mb && SPOTIFY_ID.test(r.id)).map(({ id, name }) => ({ id, name })));
  }, { most: 25, wait: 60, oneByOne: true });
  const albumsOf = (mbid) => cached('artist-albums', mbid, () => askAlbums(mbid));
  /** The record a song first came out on, as "album:…", if that artist has a record of that name on Spotify. */
  async function originalOf(song) {
    if (!song?.artist || !song.album) return null;
    const name = squash(song.album), late = stillLate(), albums = await within(ALBUM_PATIENCE, albumsOf(song.artist), late);
    if (albums === late) throw late;
    return onSpotify(name, (albums || []).filter((a) => squash(a.name) === name).map((a) => a.id));
  }
  /**
   * The one of these records whose card bears exactly the name. Unless `only` that will do, an edition of it comes next ("… (Deluxe)"),
   * and a collection called after it last. A card that could not be read is an error, unless another one fits.
   */
  async function onSpotify(name, ids, only = false) {
    let failure = null, best = null;
    const choose = ({ what, image }) => { picture(what, image).catch(() => {}); return what; };
    for (const id of ids.slice(0, 3)) {
      const what = 'album:' + id, found = await card(what).catch((error) => { failure = error; return null; });
      const title = squash((found?.title || '').replace(only ? REMASTER : '', '')), rank = COLLECTION.test(found?.title || '') ? 2 : 1;
      if (found && title === name) return choose({ what, image: found.image });
      if (found && !only && title.startsWith(name) && rank < (best?.rank || 3)) best = { what, image: found.image, rank };
    }
    if (best) return choose(best);
    if (failure) throw failure;
    return null;
  }
  /**
   * Which cover stands for a song: the record it first came out on, not the first of many collections it is on. Songs with guests are
   * often filed under all artists, and then only the search by name finds the original. Without an album, the single, which `alone` finds,
   * and at last Spotify's card of the song, which may be any collection's. These two are marked ":poor", unless the card is the album's.
   */
  function byListens(artist, title, needed, alone) {
    let sure = true;
    const original = (song) => originalOf(song).catch(() => { sure = false; return null; });
    const single = () => alone().catch(() => { sure = false; return null; });
    const find = async () => {
      const song = await identify(artist, title, 'covers'); // when this fails nobody knows which cover is right, so the page asks again
      if (!needed()) return null;
      const found = await original(song);
      if (found) return found;
      const plain = !song && !guestsIn(title).length && await firstId([[artist, title]]);
      if (plain) return (await single()) || 'track:' + plain + ':poor';
      if (!song || guestsIn(title).length || COLLECTION.test(song.album || '')) {
        const filed = (await alsoFiledAs(artist, title)).filter((r) => leads(artist, r.artist));
        const names = [...new Set(filed.map((r) => r.artist + '\n' + r.title))];
        for (const name of names.slice(0, 3)) {
          const other = await original(await identify(...name.split('\n'), 'covers'));
          if (other) return other;
        }
      }
      let own = false; // whether Spotify's first find is on the album itself
      const album = song?.album && !COLLECTION.test(song.album), other = album ? null : await single();
      if (other) return other;
      if (song?.album && song.release) {
        // Nothing on the record, or the same with and without its name: Spotify's list does not know the record, and its first song may
        // be on any collection. Its only one mostly is on the record, and quick, so that will do for a small place.
        const [on, any] = await Promise.all([song.album, ''].map((name) => spotifyIds([artist, plainTitle(title), name])))
          .catch(() => { sure = false; return []; });
        own = album && on?.length > 0 && on.join() !== any?.join();
        if (any && (any.length > 1 ? on?.join() === any.join() || (album && !own) : album && !on?.length)) {
          // The original is known and only its picture is late. Better none now than a collection's: the page asks again. But when the
          // archive will not give it for a long time, Spotify's card stands in, and the archive is asked again another day.
          const late = stillLate(), image = await within(ARCHIVE_PATIENCE, archived(song.release).catch((error) => error), late);
          const away = image?.host === ARCHIVE && (image.refused || image.wait > 60);
          if (away) sure = false; else if (image instanceof Error) throw image; // `late` only when it still is under way
          else if (image) { sure ||= album; return 'archive:' + song.release + (album ? '' : ':poor'); }
        }
      }
      if (own) sure = true; // whatever failed on the way, this is the album
      const last = (!own && album && await single()) || (await spotifyUri(artist, title))?.replace('spotify:', '') || null;
      return last?.startsWith('track:') && !own ? last + ':poor' : last;
    };
    return find().then((what) => ({ what, sure }));
  }
  /** The cover of the album Wikidata names, if there is a picture of it. */
  const byRecord = async (artist, title) => {
    const record = await firstRecordOf(artist, title);
    return record && !record.single ? pictured(record) : null;
  };
  async function pictured(record) {
    let failure = null;
    const found = await onSpotify(squash(record.name), record.albums).catch((error) => { failure = error; return null; });
    if (found) return found;
    for (const id of record.groups.slice(0, 2)) {
      // The archive often takes 5 to 10 seconds, so both are asked at once and the first picture is enough.
      const some = (what) => what || Promise.reject(new Error('nothing'));
      const sides = [albumCover(id, 'covers').then((bytes) => bytes && 'group:' + id), editionOf(id, record.name)];
      const one = await Promise.any(sides.map((side) => side.then(some))).catch(() => null);
      if (one) return one;
      await Promise.all(sides); // a failure is not "there is none"
    }
    if (failure) throw failure;
    return null;
  }
  /**
   * An edition of a record that MusicBrainz knows at Spotify, as "album:…", or null. Only the id of the record is sent. The card has to
   * bear exactly its name, at most with "Remaster" behind it, because a "Deluxe Edition" may look different.
   */
  const editionOf = (group, name) => cached('group-album', group + '\n' + name, async () => {
    const question = MUSICBRAINZ + 'release?' + new URLSearchParams({ 'release-group': group, inc: 'url-rels', limit: '100', fmt: 'json' });
    // Asked once: when MusicBrainz is busy, the archive is there before it, and the list of an artist's albums needs it more.
    const urls = ((await json(question, { lane: 'covers' }))?.releases || []).flatMap((r) => (r.relations || []).map((l) => l.url?.resource || ''));
    const ids = urls.map((url) => /^https:\/\/open\.spotify\.com\/album\/([A-Za-z0-9]{22})$/.exec(url)?.[1]).filter(Boolean);
    return onSpotify(squash(name), [...new Set(ids)], true);
  });
  /**
   * Two services know the first record of a song. Wikidata answers for a whole page in a second or two, so ListenBrainz is asked about
   * what it does not know, or when it is late. The first to name a record is enough.
   */
  function coverOf(artist, title) {
    let done = false, keep = false; // only an answer that no failure had a part in is remembered
    return cached('song-cover', artist + '\n' + title, async () => {
      let complete = false, until = 0; // whether Wikidata's side came to an end without an error, and how long it is still waited for
      const left = () => Math.max(0, (until ||= Date.now() + RECORD_PATIENCE) - Date.now());
      const record = byRecord(artist, title), quick = record.then((what) => { complete = true; return what; }, () => null);
      const listens = within(HEAD_START, quick).then((known) => (known || done ? { what: null, sure: true } : byListens(artist, title, () => !done, alone)));
      // Wikidata often knows a song only by its own single, while ListenBrainz names the album.
      async function alone() {
        const found = await within(left(), firstRecordOf(artist, title)), what = found?.single && await pictured(found);
        return what ? what + ':poor' : null;
      }
      const nothing = () => Promise.reject(new Error('nothing'));
      const one = quick.then((what) => (what ? { what, sure: true } : nothing())), other = listens.then(async ({ what, sure }) => {
        // Spotify's card of a song may belong to any collection, so it waits a moment for a real record.
        const card = what?.startsWith('track:'), real = card && await within(left(), quick);
        if (real) return { what: real, sure: true };
        return what ? { what, sure: sure && (!what.endsWith(':poor') || complete) } : nothing();
      });
      try {
        const { what, sure } = await Promise.any([one, other]);
        keep = sure;
        return what;
      } catch {
        const { sure } = await listens; // nobody could tell: then this throws, and the page asks again
        keep = sure && complete;
        return null;
      } finally { done = true; }
    }, () => keep, MOMENT);
  }

  /** The records known to hold a song, by the ids MusicBrainz gives to all editions of one together. Only from what was found before. */
  async function recordsKnown(artist, title) {
    const [record, cover] = await Promise.all([known('song-record', artist + '\n' + plainTitle(title)), known('song-cover', artist + '\n' + title)]);
    return [...(record?.groups || []), ...(cover?.startsWith?.('group:') ? [cover.split(':')[1]] : [])];
  }

  const isNone = (bytes) => !bytes; // only that is written down as an answer. A picture is on disk itself, until it is tidied away
  /** The cover of a release from the free archive. It may be kept on disk. */
  async function archived(release) {
    const target = file('covers', release, '.jpg'), kept = await take(target);
    if (kept) return kept;
    return cached('no-cover', release, async () => {
      let bytes = await archivePicture('release/' + release);
      if (!bytes) {
        // Another edition of the same record may have the picture.
        const question = MUSICBRAINZ + 'release/' + release + '?inc=release-groups&fmt=json';
        const group = (await patiently(question, { none: true, lane: 'covers' }))?.['release-group']?.id;
        if (MBID.test(group || '')) bytes = await archivePicture('release-group/' + group);
      }
      return bytes && put(target, bytes);
    }, isNone);
  }
  /** The cover of an album, by the id MusicBrainz gives to all its editions together. In the background, unless a song on screen needs it. */
  async function albumCover(id, lane = '', limit = undefined) {
    if (!MBID.test(id)) throw new Error('Not an id');
    const target = file('covers', 'album ' + id, '.jpg'), kept = await take(target);
    if (kept) return kept;
    return cached('no-album-cover', id, async () => {
      const bytes = await archivePicture('release-group/' + id, lane, limit);
      return bytes && put(target, bytes);
    }, isNone);
  }
  async function archivePicture(what, lane = 'covers', limit = undefined) {
    const response = await polite('https://' + ARCHIVE + '/' + what + '/front-250', { lane, limit });
    if (response.status === 404) return null;
    if (!response.ok || !/^image\/(jpeg|png)/.test(response.headers.get('Content-Type') || '')) throw new Error('No image');
    return readBytes(response, 2_000_000);
  }

  const cards = new Map(); // record → its name and numbers at Spotify, as the list of an artist's albums gave them
  function cardsOf(group, name, ids) {
    cards.set(group, { name, ids });
    if (cards.size > 5000) cards.delete(cards.keys().next().value);
  }
  /**
   * The cover of an album on an artist's page. Spotify's takes a moment, the archive's 2 to 20 seconds. Without a number at Spotify, or when
   * its card is another record's, MusicBrainz is asked for one as well, once the archive is late, has none or refuses.
   */
  async function albumArtwork(id) {
    if (!MBID.test(id)) throw new Error('Not an id');
    let failure = null;
    const note = (error) => { failure = error; return null; };
    const saved = await take(file('covers', 'album ' + id, '.jpg'));
    if (saved) return saved;
    const { name, ids } = cards.get(id) || {}, what = ids?.length && await onSpotify(squash(name), ids).catch(note);
    const own = what && await picture(what).catch(note);
    if (own) return own;
    const archive = albumCover(id, 'page', PATIENT), soon = await within(ARCHIVE_ALONE, archive.catch(() => null));
    if (soon) return soon;
    const some = (bytes) => bytes || Promise.reject(new Error('nothing'));
    const edition = name ? editionOf(id, name).then((found) => found && picture(found)).catch(note) : Promise.resolve(null);
    const bytes = await Promise.any([archive.then(some), edition.then(some)]).catch(() => archive); // when both have nothing, the archive's reason counts
    if (!bytes && failure) throw failure; // the archive has none, but Spotify was not heard
    return bytes;
  }

  let keeping = Promise.resolve();
  const kept = new Set();
  /** Fetches the archive's picture of a record for the next start, because Spotify's (`what`) may not be kept. One at a time, with pauses. */
  function keep(what, group) {
    if (kept.has(group) || kept.size >= KEPT) return;
    kept.add(group);
    keeping = keeping.then(() => new Promise((r) => { setTimeout(r, keepAfter).unref(); })).then(() => albumCover(group, '', PATIENT))
      .then((bytes) => bytes && cached('free-copy', what, () => group)).catch(() => { kept.delete(group); }); // then the next time it is shown
  }
  /** The picture for a cover that was chosen. For a record, its free copy is there at once if it was kept. */
  async function pictureOf(artist, title, chosen) {
    const [from, id] = chosen.split(':'), what = from + ':' + id;
    if (from === 'archive') return archived(id);
    if (from === 'group') return albumCover(id, 'covers');
    if (from !== 'album') return picture(what);
    const same = !images.has(what) && await known('free-copy', what), copy = same && await take(file('covers', 'album ' + same, '.jpg'));
    if (copy) return copy;
    const [bytes, record] = await Promise.all([picture(what), known('song-record', artist + '\n' + plainTitle(title))]);
    // Only for the record itself: a "Deluxe Edition" often looks different, and the cover would change at the next start.
    if (bytes && record?.albums?.includes(id) && record.groups.length === 1 && names.get(what) === squash(record.name)) keep(what, record.groups[0]);
    return bytes;
  }

  return {
    identify, alsoFiledAs, card, picture, recordsKnown, cardsOf,
    /** Which song this is, for a search: what someone typed leaves no trace, so nothing is written down. */
    recognise: (artist, title) => lines.search([artist, plainTitle(title)]),
    albumCover: begin(albumArtwork),
    /** Its free cover, for the disk. */
    saveAlbum: begin((id) => albumCover(id, '', PATIENT)),
    spotifyUri: begin(spotifyUri),
    /** Finds out about a whole list at once, because its covers are then asked for only a few at a time. */
    prepare: begin((songs) => Promise.allSettled(songs.map(async ([artist, title], i) => {
      // What is known from last time only has to be fetched, all of it at once.
      if (i < IN_SIGHT) known('song-cover', artist + '\n' + title).then((what) => what && pictureOf(artist, title, what)).catch(() => {});
      const record = firstRecordOf(artist, title).catch(() => null);
      // The covers that take longest, those of records without an address at Spotify, are begun before their turn on the page.
      record.then((found) => found && !found.albums.length && i < IN_SIGHT && byRecord(artist, title)).catch(() => {});
      const early = await within(HEAD_START, record);
      if (early && !early.single) return;
      const song = await identify(artist, title, 'covers');
      // Wikidata answers one question at a time, so it is not asked for albums while it may still name the record.
      const late = await record;
      if ((!late || late.single) && song?.artist) await albumsOf(song.artist);
    }))),
    /**
     * A cover as bytes, or null. Spotify's is quick and nearly always there. `best` is for a big place, where another song can stand in:
     * a single's cover, or one that may be a collection's, does not count there.
     */
    artwork: begin(async (artist, title, uri, best = false) => {
      const what = isTrackUri(uri) ? uri.replace('spotify:', '') : await coverOf(artist, title);
      return what && !(best && what.endsWith(':poor')) ? pictureOf(artist, title, what) : null;
    }),
    /** The same from the free archive, which has fewer and can take many seconds. Asked separately, so it holds nothing up. */
    archiveArtwork: begin(async (artist, title) => {
      const releases = [(await identify(artist, title))?.release, ...(await alsoFiledAs(artist, title)).map((r) => r.release)];
      const release = releases.find((id) => MBID.test(id || ''));
      return release ? archived(release) : null;
    }),
    forget: () => { images.clear(); names.clear(); cards.clear(); kept.clear(); },
  };
}
