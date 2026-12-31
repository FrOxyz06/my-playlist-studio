import { MBID } from './net.js';

/* Questions to Wikidata, the free encyclopedia's table of facts. It answers for dozens of artists at once. */

const LONGEST = 6000; // letters
export const SPOTIFY_ID = /^[A-Za-z0-9]{22}$/;
const ENGLISH = (name) => `FILTER(lang(${name}) IN ("en", "mul"))`;
const values = (ids) => ids.filter((id) => MBID.test(id)).map((id) => `"${id}"`).join(' ');

/** Rows of plain texts. `json` decides how patiently they are fetched. */
export async function askWikidata(json, query, options) {
  // A long question is refused as an address, so it goes in the body.
  const question = new URLSearchParams({ format: 'json', query }), long = String(question).length > LONGEST, at = 'https://query.wikidata.org/sparql';
  const data = await (long ? json(at, { ...options, method: 'POST', body: question }) : json(at + '?' + question, options));
  if (!Array.isArray(data?.results?.bindings)) throw new Error('No answer from Wikidata.');
  return data.results.bindings.map((row) => Object.fromEntries(Object.entries(row).map(([name, { value }]) => [name, value])));
}
/**
 * For each artist, by MusicBrainz id: names, Spotify ids, genres, the file name of a photo at Wikimedia Commons, the English article, and
 * the official addresses still in use. `item` is the entry each is from.
 */
export const FACTS = (ids) => `SELECT DISTINCT ?mb (?i AS ?item) ?what ?value WHERE { VALUES ?mb { ${values(ids)} } ?i wdt:P434 ?mb.
  { ?i wdt:P1902 ?value. BIND("spotify" AS ?what) } UNION { ?i wdt:P18 ?value. BIND("photo" AS ?what) }
  UNION { ?i wdt:P136/rdfs:label ?value. FILTER(lang(?value) = "en") BIND("genre" AS ?what) }
  UNION { ?i rdfs:label|skos:altLabel ?value. ${ENGLISH('?value')} BIND("name" AS ?what) }
  UNION { VALUES (?what ?p ?ps) { ("website" p:P856 ps:P856) ("youtube" p:P2397 ps:P2397) ("instagram" p:P2003 ps:P2003) ("bandcamp" p:P3283 ps:P3283) }
    ?i ?p ?s. ?s ?ps ?value; a wikibase:BestRank. FILTER NOT EXISTS { ?s pq:P582 ?ended } }
  UNION { ?page schema:about ?i; schema:isPartOf <https://en.wikipedia.org/>; schema:name ?value. BIND("wikipedia" AS ?what) } }`;
/** For each artist: what they recorded, with its date, its kinds and its number at Spotify, by the id MusicBrainz gives it. */
export const RECORDS_BY = (ids) => `SELECT DISTINCT ?mb ?r ?name ?date ?type ?form ?group ?id WHERE { hint:Query hint:optimizer "None".
  VALUES ?mb { ${values(ids)} } ?p wdt:P434 ?mb. ?r wdt:P175 ?p. ?r wdt:P436 ?group. ?r wdt:P577 ?date. ?r rdfs:label ?name. ${ENGLISH('?name')}
  OPTIONAL { ?r wdt:P31 ?type } OPTIONAL { ?r wdt:P7937 ?form } OPTIONAL { ?r wdt:P2205 ?id } }`;
/** For each artist: their records that are on Spotify. */
export const ALBUMS = (ids) => `SELECT DISTINCT ?mb ?id ?name WHERE { VALUES ?mb { ${values(ids)} } ?a wdt:P434 ?mb.
  ?i wdt:P175 ?a; wdt:P2205 ?id; rdfs:label ?name. ${ENGLISH('?name')} }`;

const quoted = (text) => `"${text.replace(/[\p{C}\\"]/gu, ' ')}"`;
/** Who performs these songs: one row per song and performer of that name. For pairs of [artist, title]. */
export const PERFORMERS = (songs) => `SELECT DISTINCT ?artist ?title ?mb WHERE { hint:Query hint:optimizer "None".
  VALUES (?artist ?title) { ${songs.flatMap(([a, t]) => ['en', 'mul'].map((l) => `(${quoted(a)}@${l} ${quoted(t)}@${l})`)).join(' ')} }
  ?item rdfs:label ?title. ?item wdt:P175 ?p. ?p rdfs:label|skos:altLabel ?artist. ?p wdt:P434 ?mb. }`;

const SONGS = ['Q134556', 'Q7366', 'Q105543609', 'Q55850593']; // single, song, musical work, music track with vocals
const FAME = `?item wikibase:sitelinks ?fame; rdfs:label ?title. ${ENGLISH('?title')}`;
/** Words for the search. With `slips`, longer ones may be off by a letter or two. */
const searched = (words, slips) => words.map((w) => w.replace(/[^\p{L}\p{N}\p{M}]/gu, '')).filter(Boolean)
  .map((w) => (slips && w.length >= 5 ? w + '~' : w)).join(' ');
const IS_SONG = 'haswbstatement:' + SONGS.map((s) => 'P31=' + s).join('|');
/** The ways a title may be written there: small words with small letters, and the curly apostrophe. */
const SMALL = /(?<=\S )(A|An|And|At|By|For|From|In|Of|On|Or|The|To|With)(?= \S)/g;
const written = (title) => {
  const small = title.replace(SMALL, (word) => word.toLowerCase());
  return [...new Set([title, small, small.replace(/'/g, '’')])];
};
const songForms = (songs) => songs.flatMap(([a, t], n) => written(t).flatMap((x) => (
  ['en', 'mul'].map((l) => `(${n} ${quoted(a)}@${l} ${quoted(x)}@${l})`)))).join(' ');
/**
 * The records of songs, for pairs of [artist, title]: those that hold the song, and what is named after it, its own single included.
 * `n` is the number of the song in the list and `born` its date. The order is fixed, because Wikidata's own choice of it can take half
 * a minute where this takes a second or two.
 */
export const RECORDS = (songs) => `SELECT DISTINCT ?n ?mb ?r ?name ?date ?born ?type ?form ?id ?group WHERE { hint:Query hint:optimizer "None".
  VALUES (?n ?artist ?title) { ${songForms(songs)} }
  ?s rdfs:label ?title. ?s wdt:P175 ?p. ?p rdfs:label|skos:altLabel ?artist. ?p wdt:P434 ?mb. OPTIONAL { ?s wdt:P577 ?born }
  { ?s wdt:P361 ?r } UNION { ?r wdt:P658 ?s } UNION { ?s wdt:P31 ?any. BIND(?s AS ?r) }
  ?r wdt:P175 ?p. ?r wdt:P577 ?date. ?r rdfs:label ?name. ${ENGLISH('?name')}
  OPTIONAL { ?r wdt:P2205 ?id } OPTIONAL { ?r wdt:P436 ?group } OPTIONAL { ?r wdt:P31 ?type } OPTIONAL { ?r wdt:P7937 ?form } }`;
/** Compilation, compilation EP, live, remix and video album. A record of these kinds is "other", whatever else it is. */
const OTHER = ['Q222910', 'Q125807882', 'Q209939', 'Q963099', 'Q10590726'];
export const STUDIO = 'Q208569';
const ALBUM = ['Q482994', STUDIO];
/** What a record is, by the kinds Wikidata gives it. One without a known kind is "record". */
export const kindOf = (kinds) => {
  const is = (list) => kinds.some((k) => list.includes(k));
  return is(OTHER) ? 'other' : is(SONGS) ? 'single' : is(ALBUM) ? 'album' : 'record';
};
/** Songs whose entry holds these words, with their performers. `fame` is the number of encyclopedias that write about the song. */
export const SONGS_CALLED = (words, slips = false) => `SELECT DISTINCT ?item ?title ?artist ?fame ?weight WHERE {
  SERVICE wikibase:mwapi { bd:serviceParam wikibase:endpoint "www.wikidata.org"; wikibase:api "Search"; mwapi:srlimit "40";
    mwapi:srsearch "${searched(words, slips)} ${IS_SONG}".
    ?item wikibase:apiOutputItem mwapi:title }
  ?item wdt:P175 ?p. ${FAME} ?p wikibase:sitelinks ?weight; rdfs:label ?artist. ${ENGLISH('?artist')} } ORDER BY DESC(?fame) LIMIT 120`;
/** The best-known songs of some artists. */
export const SONGS_BY = (ids) => `SELECT DISTINCT ?mb ?title ?fame WHERE {
  VALUES ?mb { ${values(ids)} } VALUES ?type { ${SONGS.map((s) => 'wd:' + s).join(' ')} }
  ?p wdt:P434 ?mb. ?item wdt:P175 ?p; wdt:P31 ?type. ${FAME} FILTER(?fame > 0) } ORDER BY DESC(?fame) LIMIT 200`;
/** For each artist: all genres, whether they are on Spotify, and for members of a band which one, and how many records are their own. */
export const LIKENESS = (ids) => `SELECT DISTINCT ?mb ?what ?value WHERE { VALUES ?mb { ${values(ids)} } ?i wdt:P434 ?mb.
  { ?i wdt:P136/rdfs:label ?value. FILTER(lang(?value) = "en") BIND("genre" AS ?what) }
  UNION { ?i wdt:P1902 ?value. BIND("spotify" AS ?what) }
  UNION { ?i wdt:P463|^wdt:P527 ?band. ?band wdt:P434 ?value. BIND("band" AS ?what) }
  UNION { { SELECT ?i ("works" AS ?what) (COUNT(DISTINCT ?w) AS ?value) WHERE { VALUES ?mb { ${values(ids)} }
    ?i wdt:P434 ?mb; wdt:P463 []. OPTIONAL { ?w wdt:P175 ?i } } GROUP BY ?i } } }`;
