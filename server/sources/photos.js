import fs from 'node:fs/promises';
import path from 'node:path';
import { artistKey } from '../../src/core/text.js';
import { readBytes } from '../read.js';
import { within } from './net.js';

const IN_BACKGROUND = 3000; // how long a question waits for MusicBrainz before it is told to come back
const SESSION = 12 * 3600000;
const TINY = 150; // pixels. Anything smaller is a blur on an artist's page
const FREE = /^(public domain|pd\b|cc0|no restrictions)/i; // licences that ask for no name
const SIGNS = { '&amp;': '&', '&quot;': '"', '&#39;': "'", '&#039;': "'", '&nbsp;': ' ' };
const plain = (html) => String(html || '').replace(/<[^>]*>/g, '').replace(/&(amp|quot|#0?39|nbsp);/g, (sign) => SIGNS[sign])
  .replace(/\s+/g, ' ').trim().slice(0, 200);
/** Commons often holds a name twice, for eyes and for machines, and without its tags that reads "AnnAnn". */
const text = (html) => plain(html).replace(/^(.{6,})\1$/, '$1');
const web = (address) => (/^https?:\/\//.test(address || '') ? address.replace(/^http:/, 'https:') : null);

/** How wide a JPEG or PNG is, from its first bytes, or Infinity when they do not say. */
function widthOf(bytes) {
  if (bytes?.readUInt32BE(0) === 0x89504e47) return bytes.readUInt32BE(16);
  for (let at = 2; at + 9 < (bytes?.length || 0) && bytes[at] === 0xff; at += 2 + bytes.readUInt16BE(at + 2)) {
    const mark = bytes[at + 1];
    if (mark >= 0xc0 && mark <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(mark)) return bytes.readUInt16BE(at + 7);
  }
  return Infinity;
}

/** Pictures of artists, each with where it is from and who made it. */
export function createPhotos({ begin, polite, json, cached, together, file }, { card, picture }, { whoSoon, factsOf, moreOf }) {
  const cards = new Map(); // what Spotify said, for this session only
  const numbers = new Map(); // artist id → Spotify's numbers, for artists another answer already told about

  /** Spotify's card of an artist, if the name on it is one of theirs. A wrong number must never show a wrong face. */
  async function spotifyFace(ids, names) {
    const known = new Set(names.map(artistKey));
    for (const id of ids.slice(0, 3)) {
      const saved = cards.get(id), found = saved?.until > Date.now() ? saved.found : await card('artist:' + id);
      cards.set(id, { found, until: Date.now() + SESSION });
      if (cards.size > 2000) cards.delete(cards.keys().next().value);
      if (!found || !known.has(artistKey(found.title))) continue;
      const page = 'https://open.spotify.com/artist/' + id;
      return { source: 'spotify', id, image: found.image, page, author: null, licence: null, licenceUrl: null };
    }
    return null;
  }

  const askCredits = together(async (files) => {
    const data = await json('https://commons.wikimedia.org/w/api.php?' + new URLSearchParams({
      action: 'query', titles: files.map((f) => 'File:' + f).join('|'), prop: 'imageinfo', iiprop: 'url|extmetadata', iiurlwidth: '500',
      iiextmetadatafilter: 'LicenseShortName|LicenseUrl|Artist', format: 'json', formatversion: '2',
    }));
    const same = (a, b) => a.replace(/_/g, ' ').normalize() === b.replace(/_/g, ' ').normalize();
    return files.map((name) => {
      const info = data?.query?.pages?.find((p) => same(p.title.slice(5), name))?.imageinfo?.[0], about = info?.extmetadata;
      const image = info?.thumburl, licence = text(about?.LicenseShortName?.value), page = web(info?.descriptionurl);
      if (!/^https:\/\/(upload|thumb)\.wikimedia\.org\/.+\.(jpe?g|png)(\?.*)?$/i.test(image || '') || !licence || !page) return null;
      const author = text(about.Artist?.value) || null;
      if (!author && !FREE.test(licence)) return null;
      return { source: 'commons', id: name, image, page, author, licence, licenceUrl: web(about.LicenseUrl?.value) };
    });
  }, { most: 50, wait: 100 });
  /** A free photo. Without the licence, or the author the licence wants named, it is not shown. */
  async function commonsFace(address) {
    if (!address) return null;
    let name;
    try { name = decodeURIComponent(address.split('/').pop()); } catch { return null; }
    return cached('photo-credit', name, () => askCredits(name));
  }

  /**
   * The best picture there is now. Wikidata knows most Spotify numbers at once. MusicBrainz knows others, but slowly: a free photo
   * is shown meanwhile, and the number is remembered for the next time.
   */
  async function find(artist, title, sure) {
    const id = sure || (await whoSoon(artist, [title], 'covers', soon));
    if (!id) return null;
    // Similar artists arrive with their numbers, so a page full of them needs no question about each.
    const known = numbers.has(id) && await spotifyFace(numbers.get(id), [artist]).catch(() => null);
    if (known && (await picture('artist:' + known.id, known.image).then(widthOf, () => TINY)) >= TINY) return known;
    let failure = null;
    const facts = await factsOf(id, 'faces').catch((error) => { failure = error; return null; }), names = [artist, ...(facts?.names || [])];
    const face = await spotifyFace(facts?.spotify || [], names).catch((error) => { failure = error; return null; });
    if (face) {
      const tiny = facts.photo && (await picture('artist:' + face.id, face.image).then(widthOf, () => TINY)) < TINY;
      return (tiny && (await commonsFace(facts.photo).catch(() => null))) || face;
    }
    const slow = moreOf(id).then((more) => more && spotifyFace(more.spotify, [...names, ...more.names]));
    slow.catch(() => {});
    const free = (await within(150, slow.catch(() => null)))
      || (await commonsFace(facts?.photo).catch((error) => { failure = error; return null; }));
    if (free) return free;
    const last = await soon(slow);
    if (!last && failure) throw failure;
    return last;
  }
  /** The answer if it comes soon. Otherwise an error, so the page asks again later instead of believing there is no picture. */
  async function soon(task) {
    const wait = new Error('still looking'), answer = await within(IN_BACKGROUND, task, wait);
    if (answer === wait) throw wait;
    return answer;
  }

  const shown = new Map();
  async function commonsImage(photo) {
    const target = file('photos', photo.id, '.img');
    try { return await fs.readFile(target); } catch { /* not cached yet */ }
    const response = await polite(photo.image, { redirect: 'error' });
    if (!response.ok || !/^image\/(jpeg|png)/.test(response.headers.get('Content-Type') || '')) throw new Error('No image');
    const bytes = await readBytes(response, 5_000_000);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, bytes);
    return bytes;
  }
  const key = (artist, title, source, id) => [source, artist, title, id].join('\n');
  return {
    spotifyFace,
    /** Spotify's numbers of an artist, learned on the way. */
    numbersOf(id, list) {
      if (list?.length) numbers.set(id, list);
      if (numbers.size > 2000) numbers.delete(numbers.keys().next().value);
    },
    /** Who the picture is by and where it is: { image, author, licence, licenceUrl, page, source }, or null. `id` says who is meant without a song. */
    artistPhoto: begin(async (artist, title, id = '') => {
      const photo = await find(artist, title, id);
      if (!photo) return null;
      shown.set(key(artist, title, photo.source, id), photo);
      if (shown.size > 2000) shown.delete(shown.keys().next().value);
      const { author, licence, licenceUrl, page, source } = photo;
      const which = new URLSearchParams({ artist, ...(id ? { id } : { title }), from: source });
      return { image: '/api/artist-image?' + which, author, licence, licenceUrl, page, source };
    }),
    /** The picture itself, whole. Only ever the one that was described, so a photo cannot appear under someone else's credit. */
    artistImage: begin(async (artist, title, source, id = '') => {
      const photo = shown.get(key(artist, title, source, id)) || (await find(artist, title, id));
      if (photo?.source !== source) return null;
      return source === 'spotify' ? picture('artist:' + photo.id, photo.image) : commonsImage(photo);
    }),
    forgetPhotos: () => { cards.clear(); numbers.clear(); shown.clear(); },
  };
}
