import { website } from '../../src/core/links.js';
import { squash } from '../../src/core/text.js';
import { genreName } from './artists.js';
import { unasked } from './consent.js';
import { SIMILAR_ARTISTS } from './discovery.js';
import { isName, LABS, MBID, MUSICBRAINZ, within } from './net.js';
import { COLLECTION, recordsIn } from './records.js';
import { askWikidata, LIKENESS, RECORDS_BY, SPOTIFY_ID } from './wikidata.js';

const PATIENCE = 1200; // milliseconds. What is not here by then is named, and arrives in the background
const SOON = 1, TIMED_OUT = 5, LATER = 30; // seconds until it makes sense to ask again
const LISTED = 4000; // milliseconds Wikidata's list is waited for, from the first time the page asks
const RECENT = 2; // years in which a record may be missing from that list
const REST_ANSWER = 60000; // milliseconds in which similar artists found without Wikidata are not looked for again
const WELL_KNOWN = 0.75; // of someone's albums Wikidata must know, before one it lacks says anything
const SLOW = 30000; // milliseconds. MusicBrainz often needs longer for a list of albums than for anything else
const CLOSE = 12, COMPARED = 49; // artists shown, and artists looked at to find them
const FAINT = 0.1; // of the closest artist's score. Below this, "like this one" would be a guess
const BROAD = new Set(['pop', 'rock', 'hip hop', 'electronic', 'dance']), ALIKE = 0.25; // sharing only these, artists must be alike in the rest
const SOLO = 5; // records of their own that make a member of a band an artist too
const SCORE = /\s*[([][^()[\]]*\bsoundtrack[)\]]\s*$/i; // the same record, filed twice
const TEXT = 450; // letters
const HIDDEN = new Set(['Compilation', 'Live', 'Remix', 'DJ-mix', 'Interview', 'Audiobook', 'Audio drama', 'Spokenword', 'Demo']);
const LICENCE = { licence: 'CC BY-SA 4.0', licenceUrl: 'https://creativecommons.org/licenses/by-sa/4.0/' };

/** The beginning of an article, up to the end of a sentence: { text, shortened }, or null. */
export function shorten(article) {
  // Sounds and symbols are lost when an article becomes plain text, which leaves holes such as "( ; born 1970)".
  const whole = String(article || '').replace(/\(\s*[;,]\s*/g, '(').replace(/\s*\(\s*\)/g, '').replace(/ +([,.;)])/g, '$1').trim();
  if (!whole) return null;
  const first = whole.split('\n')[0].replace(/\s+/g, ' ').trim();
  let text = '';
  for (const { segment } of new Intl.Segmenter('en', { granularity: 'sentence' }).segment(first)) {
    if (text && (text + segment).trimEnd().length > TEXT) break;
    text += segment;
  }
  text = text.trim();
  if (text.length > TEXT * 2) text = text.slice(0, TEXT).replace(/\s+\S*$/, '') + ' …';
  return { text, shortened: text !== whole };
}

const ADDRESS = {
  website: (v) => website(v)?.url,
  youtube: (v) => (/^UC[\w-]{22}$/.test(v) ? 'https://www.youtube.com/channel/' + v : null),
  instagram: (v) => (/^[\w.]{1,30}$/.test(v) ? `https://www.instagram.com/${v}/` : null),
  bandcamp: (v) => (/^[a-z0-9-]+$/i.test(v) ? `https://${v}.bandcamp.com/` : null),
  wikipedia: (v) => 'https://en.wikipedia.org/wiki/' + encodeURIComponent(v.replace(/ /g, '_')).replace(/%2C/g, ',').replace(/%3A/g, ':'),
};
const LABEL = {
  website: 'Website', spotify: 'Spotify', youtube: 'YouTube', instagram: 'Instagram', bandcamp: 'Bandcamp', wikipedia: 'Wikipedia',
};

/** Everything the page of one artist shows. Each part comes from its own service, and the page never waits for all of them. */
export function createPage({ begin, json, patiently, cached, together }, { whoSoon, factsOf, tagsOf, isPerson }, { spotifyFace, numbersOf }, { recordsKnown, cardsOf }) {
  const askText = together(async (titles) => {
    const data = await json('https://en.wikipedia.org/w/api.php?' + new URLSearchParams({
      action: 'query', titles: titles.join('|'), prop: 'extracts|pageprops', ppprop: 'disambiguation',
      exintro: '1', explaintext: '1', exlimit: '20', format: 'json', formatversion: '2',
    }), { lane: 'page' });
    if (!Array.isArray(data?.query?.pages)) throw new Error('No answer from Wikipedia.');
    const page = (title) => data.query.pages.find((p) => p.title === title && !p.pageprops);
    return titles.map((title) => page(title)?.extract || null);
  }, { most: 20, wait: 60 });
  async function about(id) {
    const title = (await factsOf(id, 'page'))?.links?.wikipedia;
    const found = title && shorten(await cached('wikipedia', title, () => askText(title)).catch(unasked));
    return found ? { text: found.text, page: ADDRESS.wikipedia(title), source: 'Wikipedia', shortened: found.shortened, ...LICENCE } : null;
  }

  /** Records in the order they came out, each once. */
  function inOrder(records) {
    const once = new Map();
    for (const g of [...records].sort((a, b) => a.date.localeCompare(b.date))) {
      const year = Number(g.date.slice(0, 4)) || null, key = year + squash(g.title.replace(SCORE, ''));
      if (!once.has(key)) once.set(key, { id: g.id, title: g.title, year, kind: g.kind, ...(g.other && { other: true }) });
    }
    return [...once.values()];
  }
  /** Albums, oldest first, with what else has a type (a soundtrack) marked. EPs only for an artist without one. */
  const albumsOf = (id) => cached('artist-records-typed', id, async () => {
    const question = { artist: id, type: 'album|ep', 'release-group-status': 'website-default', limit: '100', fmt: 'json' }, all = [];
    for (let offset = 0, count = 1; offset < count && offset < 300; offset += 100) {
      const found = await patiently(MUSICBRAINZ + 'release-group?' + new URLSearchParams({ ...question, offset: String(offset) }),
        { lane: 'page', limit: SLOW });
      if (!Array.isArray(found?.['release-groups'])) throw new Error('No answer from MusicBrainz.');
      all.push(...found['release-groups']);
      count = found['release-group-count'] || 0;
    }
    const hidden = (g) => (g['secondary-types'] || []).some((kind) => HIDDEN.has(kind));
    const own = all.filter((g) => MBID.test(g.id) && typeof g.title === 'string' && !hidden(g));
    const of = (kind) => own.filter((g) => g['primary-type'] === kind), records = of('Album').length ? of('Album') : of('EP');
    const dated = records.filter((g) => /^\d{4}/.test(g['first-release-date'] || ''));
    return inOrder((dated.length ? dated : records).map((g) => (
      { id: g.id, title: g.title, date: dated.length ? g['first-release-date'] : '', kind: g['primary-type'],
        other: g['secondary-types']?.length > 0 })));
  });
  /** Wikidata's list, quick but with gaps. It is shown until MusicBrainz answers, and never mixed with that list, so nothing is there twice. */
  const askSoon = together(async (ids) => {
    const rows = await askWikidata(json, RECORDS_BY([...new Set(ids)]), { lane: 'open' });
    return ids.map((mb) => recordsIn(rows.filter((r) => r.mb === mb))
      .filter((r) => r.groups.length).map(({ name, year, kind, studio, groups, ids }) => (
        { name, year: year < Infinity ? year : null, kind, studio, groups, ids })));
  }, { most: 10, wait: 30 });
  const known = async (id) => {
    const listed = await cached('artist-records-found', id, () => askSoon(id));
    for (const { groups, name, ids } of listed) for (const group of groups) cardsOf(group, name, ids);
    return listed;
  };
  // The page turns the list round, newest first, so what stands first here comes last there.
  const studioLast = (list) => [...list.filter((a) => a.other), ...list.filter((a) => !a.other)];
  const albumsSoon = async (id) => shown(studioLast(inOrder((await known(id))
    .filter((r) => r.kind === 'album' && r.year && !COLLECTION.test(r.name))
    .map((r) => ({ id: r.groups[0], title: r.name, date: String(r.year), kind: 'Album', other: !r.studio })))));
  const since = new Map(); // artist → until when Wikidata's list is waited for
  /**
   * MusicBrainz' list. `other` marks what is no studio album of theirs: soundtracks, mixtapes, and what MusicBrainz calls an album but
   * Wikidata does not know at all, such as a film about them. That last one only for older records, by someone whose records it knows well.
   * What Wikidata calls a studio album is one, also when MusicBrainz adds a type.
   */
  async function albums(id) {
    const list = known(id).catch(() => []).finally(() => since.delete(id)), end = since.get(id) || Date.now() + LISTED;
    since.set(id, end);
    const [found, listed] = await Promise.all([albumsOf(id), within(Math.max(0, end - Date.now()), list, [])]);
    const groups = new Set(listed.flatMap((r) => r.groups)), studio = new Set(listed.filter((r) => r.studio).flatMap((r) => r.groups));
    const plain = found.filter((a) => a.kind === 'Album' && !a.other);
    const sure = plain.filter((a) => groups.has(a.id)).length >= plain.length * WELL_KNOWN, before = new Date().getFullYear() - RECENT;
    const unknown = (a) => sure && plain.includes(a) && !groups.has(a.id) && a.year && a.year < before;
    const marked = found.map(({ other, ...a }, i) => ((other && !studio.has(a.id)) || unknown(found[i]) ? { ...a, other: true } : a));
    return shown(studioLast(marked));
  }
  function shown(found) {
    return found.length ? found.map((a) => (
      { ...a, image: '/api/album-cover?id=' + a.id, page: 'https://musicbrainz.org/release-group/' + a.id })) : null;
  }

  /**
   * Artists like this one. ListenBrainz knows who is played together, but the most popular ones are played with everybody, and it lists
   * the members of a band beside the band. So only those who share a genre count, a rare genre more than a common one. A member counts
   * only with a career of their own, and not beside their band. A person who is not on Spotify is mostly a member too, whom nobody wrote down.
   * Artists who share nothing but "pop" or the like must be alike in most of their genres.
   */
  function similarTo(id) {
    let whole = true;
    return cached('artists-alike', id, () => alike(id, () => { whole = false; }), () => whole, REST_ANSWER);
  }
  /** `partly` is called when the answer had to do without Wikidata. */
  async function alike(id, partly) {
    const question = new URLSearchParams({ artist_mbids: id, algorithm: SIMILAR_ARTISTS });
    const near = ((await json(LABS + 'similar-artists/json?' + question, { lane: 'page' })) || [])
      .filter((a) => MBID.test(a.artist_mbid || '') && a.artist_mbid !== id && isName(a.name)).slice(0, COMPARED);
    if (!near.length) return [];
    const found = await askWikidata(json, LIKENESS([id, ...near.map((a) => a.artist_mbid)]), { lane: 'open' }).catch((error) => {
      if (!(error.wait > TIMED_OUT)) throw error;
      partly(); // good enough while Wikidata rests, and asked again another time
      return genresHeard(id, near.map((a) => a.artist_mbid));
    });
    const all = (mb, what) => new Set(found.filter((r) => r.mb === mb && r.what === what)
      .map((r) => (what === 'genre' ? genreName(r.value) : r.value)));
    const me = all(id, 'genre'), listed = new Set([id, ...near.map((a) => a.artist_mbid)]), common = new Map();
    const people = near.map((a) => ({ id: a.artist_mbid, name: a.name, person: a.type === 'Person', score: Number(a.score) || 0,
      genres: all(a.artist_mbid, 'genre') }));
    for (const { genres } of people) for (const genre of genres) common.set(genre, (common.get(genre) || 0) + 1);
    const size = (genres) => [...genres].reduce((sum, genre) => sum + Math.log((people.length + 2) / ((common.get(genre) || 0) + 1)) ** 2, 0);
    const closeness = ({ genres, score }) => {
      const shared = [...genres].filter((genre) => me.has(genre)), alike = size(shared) / Math.sqrt(size(genres) * size(me) || 1);
      return shared.every((genre) => BROAD.has(genre)) && alike < ALIKE ? 0 : Math.sqrt(score) * alike;
    };
    const only = (mb) => [...all(mb, 'works')].some((works) => Number(works) < SOLO) || [...all(mb, 'band')].some((band) => listed.has(band));
    const close = people.filter((a) => !only(a.id) && !(a.person && !all(a.id, 'spotify').size))
      .map((a) => ({ id: a.id, name: a.name, close: closeness(a) })).sort((a, b) => b.close - a.close);
    return close.filter((a) => a.close > 0 && a.close >= FAINT * close[0].close).slice(0, CLOSE).map(({ id: mb, name }) => (
      { id: mb, name, spotify: [...all(mb, 'spotify')].filter((number) => SPOTIFY_ID.test(number)) }));
  }
  /**
   * ListenBrainz' genres, in the form of Wikidata's answer. It does not say who plays in which band, so beside a band only bands count,
   * and beside a person everybody does.
   */
  async function genresHeard(id, others) {
    const all = [id, ...others], tags = await Promise.all(all.map((mb) => tagsOf(mb, 'page')));
    const everybody = isPerson(id) ? all.map((mb) => ({ mb, what: 'spotify', value: '' })) : [];
    return [...all.flatMap((mb, i) => (tags[i] || []).map((value) => ({ mb, what: 'genre', value }))), ...everybody];
  }
  const similar = async (id) => {
    const found = await similarTo(id);
    for (const a of found) numbersOf(a.id, a.spotify);
    return found.length ? found.map(({ id: mb, name }) => ({ id: mb, name })) : null;
  };

  async function links(id, name) {
    const facts = await factsOf(id, 'page'), known = facts?.links;
    if (!known) return null;
    const face = await spotifyFace(facts.spotify, [name, ...facts.names]);
    const url = (kind) => (kind === 'spotify' ? face?.page : known[kind] && ADDRESS[kind](known[kind]));
    const list = Object.keys(LABEL).filter(url).map((kind) => ({ kind, label: LABEL[kind], url: url(kind) }));
    if (list[0]?.kind === 'website') list[0].label += ` (${website(list[0].url).host})`; // so a person sees where it leads
    return list.length ? list : null;
  }

  const LATE = {};
  /** `titles` are songs that tell who is meant, or `id` says so. Null when nobody can tell. */
  async function artistPage(name, { titles = [], id = null, patience = PATIENCE }) {
    const until = Date.now() + patience, soon = (task) => within(Math.max(0, until - Date.now()), task.catch((error) => ({ error })), LATE);
    const missing = (answer) => answer === LATE || !!answer?.error;
    const rest = (error) => error.wait || (error.name === 'TimeoutError' ? TIMED_OUT : LATER);
    const wait = (answer) => (answer === LATE ? SOON : Math.max(SOON, Math.ceil(rest(answer.error))));
    const parts = { about, albums, similar, links };
    const page = { id, name, about: null, albums: null, similar: null, links: null, pending: [], again: null };
    const who = id || await soon(whoSoon(name, titles, 'page'));
    if (!who) return null;
    if (missing(who)) return { ...page, pending: Object.keys(parts), again: wait(who) };
    page.id = who;
    const early = albumsSoon(who).catch(() => null); // shown while MusicBrainz is asked
    const answers = await Promise.all(Object.values(parts).map((part) => soon(part(who, name))));
    for (const [i, part] of Object.keys(parts).entries()) if (missing(answers[i])) page.pending.push(part); else page[part] = answers[i];
    if (page.pending.includes('albums')) page.albums = await within(0, early);
    // `heard`: it holds one of the songs. Left out when that is not known.
    const heard = new Set((await Promise.all(titles.map((title) => recordsKnown(name, title)))).flat());
    page.albums &&= page.albums.map((a) => (heard.has(a.id) ? { ...a, heard: true } : a));
    if (page.pending.length) page.again = Math.min(...answers.filter(missing).map(wait));
    return page;
  }
  return { artistPage: begin(artistPage) };
}
