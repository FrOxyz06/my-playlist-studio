import { MBID } from './net.js';

/* Questions to Wikidata, the free encyclopedia's table of facts. It answers for dozens of artists at once. */

export const SPOTIFY_ID = /^[A-Za-z0-9]{22}$/;
const ENGLISH = (name) => `FILTER(lang(${name}) IN ("en", "mul"))`;
const values = (ids) => ids.filter((id) => MBID.test(id)).map((id) => `"${id}"`).join(' ');

/** Rows of plain texts. `json` decides how patiently they are fetched. */
export async function askWikidata(json, query, options) {
  const data = await json('https://query.wikidata.org/sparql?' + new URLSearchParams({ format: 'json', query }), options);
  if (!Array.isArray(data?.results?.bindings)) throw new Error('No answer from Wikidata.');
  return data.results.bindings.map((row) => Object.fromEntries(Object.entries(row).map(([name, { value }]) => [name, value])));
}
/** For each artist, by MusicBrainz id: names, Spotify ids, genres, and the file name of a photo at Wikimedia Commons. */
export const FACTS = (ids) => `SELECT DISTINCT ?mb ?what ?value WHERE { VALUES ?mb { ${values(ids)} } ?i wdt:P434 ?mb.
  { ?i wdt:P1902 ?value. BIND("spotify" AS ?what) } UNION { ?i wdt:P18 ?value. BIND("photo" AS ?what) }
  UNION { ?i wdt:P136/rdfs:label ?value. FILTER(lang(?value) = "en") BIND("genre" AS ?what) }
  UNION { ?i rdfs:label|skos:altLabel ?value. ${ENGLISH('?value')} BIND("name" AS ?what) } }`;
/** For each artist: their records that are on Spotify. */
export const ALBUMS = (ids) => `SELECT DISTINCT ?mb ?id ?name WHERE { VALUES ?mb { ${values(ids)} } ?a wdt:P434 ?mb.
  ?i wdt:P175 ?a; wdt:P2205 ?id; rdfs:label ?name. ${ENGLISH('?name')} }`;

const quoted = (text) => `"${text.replace(/[\p{C}\\"]/gu, ' ')}"`;
/** Who performs these songs: one row per song and performer of that name. For pairs of [artist, title]. */
export const PERFORMERS = (songs) => `SELECT DISTINCT ?artist ?title ?mb WHERE {
  VALUES (?artist ?title) { ${songs.flatMap(([a, t]) => ['en', 'mul'].map((l) => `(${quoted(a)}@${l} ${quoted(t)}@${l})`)).join(' ')} }
  ?p rdfs:label|skos:altLabel ?artist; wdt:P434 ?mb. ?item wdt:P175 ?p; rdfs:label ?title. }`;

const SONGS = ['Q134556', 'Q7366', 'Q105543609', 'Q55850593']; // single, song, musical work, music track with vocals
const FAME = `?item wikibase:sitelinks ?fame; rdfs:label ?title. ${ENGLISH('?title')}`;
/** Words for the search. With `slips`, longer ones may be off by a letter or two. */
const searched = (words, slips) => words.map((w) => w.replace(/[^\p{L}\p{N}\p{M}]/gu, '')).filter(Boolean)
  .map((w) => (slips && w.length >= 5 ? w + '~' : w)).join(' ');
const IS_SONG = 'haswbstatement:' + SONGS.map((s) => 'P31=' + s).join('|');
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
/** For each artist: the English article and the official addresses that are still in use, with the entry each is from. */
export const LINKS = (ids) => `SELECT DISTINCT ?mb ?item ?what ?value WHERE { VALUES ?mb { ${values(ids)} } ?item wdt:P434 ?mb.
  { VALUES (?what ?p ?ps) { ("website" p:P856 ps:P856) ("youtube" p:P2397 ps:P2397) ("instagram" p:P2003 ps:P2003)
      ("bandcamp" p:P3283 ps:P3283) ("spotify" p:P1902 ps:P1902) }
    ?item ?p ?s. ?s ?ps ?value; a wikibase:BestRank. FILTER NOT EXISTS { ?s pq:P582 ?ended } }
  UNION { ?page schema:about ?item; schema:isPartOf <https://en.wikipedia.org/>; schema:name ?value. BIND("wikipedia" AS ?what) } }`;
/** For each artist: all genres, and for members of a band which one, and how many records are their own. */
export const LIKENESS = (ids) => `SELECT DISTINCT ?mb ?what ?value WHERE { VALUES ?mb { ${values(ids)} } ?i wdt:P434 ?mb.
  { ?i wdt:P136/rdfs:label ?value. FILTER(lang(?value) = "en") BIND("genre" AS ?what) }
  UNION { ?i wdt:P463|^wdt:P527 ?band. ?band wdt:P434 ?value. BIND("band" AS ?what) }
  UNION { { SELECT ?i ("works" AS ?what) (COUNT(DISTINCT ?w) AS ?value) WHERE { VALUES ?mb { ${values(ids)} }
    ?i wdt:P434 ?mb; wdt:P463 []. OPTIONAL { ?w wdt:P175 ?i } } GROUP BY ?i } } }`;
