import fs from 'node:fs/promises';
import path from 'node:path';
import { artistKey } from '../../src/core/text.js';
import { readBytes } from '../read.js';
import { within } from './net.js';

const IN_BACKGROUND = 3000; // how long a question waits for MusicBrainz before it is told to come back
const SESSION = 12 * 3600000;
const SIGNS = { '&amp;': '&', '&quot;': '"', '&#39;': "'", '&#039;': "'", '&nbsp;': ' ' };
const text = (html) => String(html || '').replace(/<[^>]*>/g, '').replace(/&(amp|quot|#0?39|nbsp);/g, (sign) => SIGNS[sign])
  .replace(/\s+/g, ' ').trim().slice(0, 200);
const web = (address) => (/^https?:\/\//.test(address || '') ? address.replace(/^http:/, 'https:') : null);

/** Pictures of artists, each with where it is from and who made it. */
export function createPhotos({ begin, polite, json, cached, together, file }, { card, picture }, { whoIs, byName, factsOf, moreOf }) {
  const cards = new Map(); // what Spotify said, for this session only

  /** Spotify's card of an artist, if the name on it is one of theirs. A wrong number must never show a wrong face. */
  async function spotifyFace(ids, names) {
    const known = new Set(names.map(artistKey));
    for (const id of ids.slice(0, 3)) {
      const saved = cards.get(id), found = saved?.until > Date.now() ? saved.found : await card('artist:' + id);
      cards.set(id, { found, until: Date.now() + SESSION });
      if (cards.size > 2000) cards.delete(cards.keys().next().value);
      if (!found || !known.has(artistKey(found.title))) continue;
      return { source: 'spotify', id, image: found.image, page: 'https://open.spotify.com/artist/' + id, author: null, licence: null, licenceUrl: null };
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
      if (!/^https:\/\/upload\.wikimedia\.org\/.+\.(jpe?g|png)(\?.*)?$/i.test(image || '') || !licence || !page) return null;
      return { source: 'commons', id: name, image, page, author: text(about.Artist?.value) || null, licence, licenceUrl: web(about.LicenseUrl?.value) };
    });
  }, { most: 50, wait: 100 });
  /** A free photo. Without a licence to name, it is not shown. */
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
  async function find(artist, title) {
    const id = (await whoIs(artist, [title], 'covers')) || (await soon(byName(artist)));
    if (!id) return null;
    let failure = null;
    const facts = await factsOf(id).catch((error) => { failure = error; return null; }), names = [artist, ...(facts?.names || [])];
    const face = await spotifyFace(facts?.spotify || [], names).catch((error) => { failure = error; return null; });
    if (face) return face;
    const slow = moreOf(id).then((more) => more && spotifyFace(more.spotify, [...names, ...more.names]));
    slow.catch(() => {});
    const free = (await within(150, slow.catch(() => null))) || (await commonsFace(facts?.photo).catch((error) => { failure = error; return null; }));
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
  const key = (artist, source) => source + '\n' + artistKey(artist);
  return {
    /** Who the picture is by and where it is: { image, author, licence, licenceUrl, page, source }, or null. */
    artistPhoto: begin(async (artist, title) => {
      const photo = await find(artist, title);
      if (!photo) return null;
      shown.set(key(artist, photo.source), photo);
      if (shown.size > 2000) shown.delete(shown.keys().next().value);
      const { author, licence, licenceUrl, page, source } = photo;
      return { image: '/api/artist-image?' + new URLSearchParams({ artist, title, from: source }), author, licence, licenceUrl, page, source };
    }),
    /** The picture itself, whole. Only ever the one that was described, so a photo cannot appear under someone else's credit. */
    artistImage: begin(async (artist, title, source) => {
      const photo = shown.get(key(artist, source)) || (await find(artist, title));
      if (photo?.source !== source) return null;
      return source === 'spotify' ? picture('artist:' + photo.id, photo.image) : commonsImage(photo);
    }),
    forgetPhotos: () => { cards.clear(); shown.clear(); },
  };
}
