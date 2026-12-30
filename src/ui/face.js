import { artistKey } from '../core/text.js';
import { coverOf, loadImage, whenSeen } from './covers.js';
import { h } from './kit.js';
import { go } from './route.js';
import { colorOf, online } from './state.js';

/* Artists: their picture, their name, and the way to their page. */

const AT_ONCE = 2; // photo questions at one time, so slow answers never hold up the covers
const PATIENCE = 500; // how long to hope for a photo before showing a cover in the meantime
const FORGET = 5 * 60000; // when a failed question may be asked again. "There is no photo" is final for the session

/**
 * The picture of an artist, everywhere one is shown.
 * 1. A free photo from Wikimedia Commons, cropped to a circle and credited on the artist's page.
 * 2. Otherwise the cover of their most played song, whole and square: covers may not be cropped.
 * 3. Otherwise bands in their colour. Never a letter.
 * `onPhoto` hears who made the photo.
 */
export function face(artist, { size, onPhoto } = {}) {
  const box = h('span', { class: 'face', 'aria-hidden': 'true', vars: { '--c': colorOf(artist.key), ...(size && { '--face': size }) } });
  if (artist.best && online.on()) whenSeen(box, () => load(box, artist, onPhoto));
  return box;
}
async function load(box, artist, onPhoto) {
  const wanted = () => box.isConnected, asked = photoOf(artist, wanted);
  const show = (image, kind) => { box.classList.remove('photo', 'cover', 'tall'); box.classList.add(...kind); box.replaceChildren(image); };
  const quick = await Promise.race([asked, new Promise((r) => setTimeout(r, PATIENCE))]);
  if (!quick) coverOf(artist.best, wanted).then((cover) => {
    if (!wanted() || box.classList.contains('photo')) return;
    if (cover) show(cover, ['cover']); else box.classList.add('cover'); // nothing found: the bands take the shape of the covers around them
  });
  const about = await asked, image = about && wanted() && await loadImage(about.image);
  if (!image || !wanted()) return;
  // Pictures from Spotify stay whole. In a tall photo the face is nearer the top.
  if (about.source === 'spotify') show(image, ['photo', 'cover']);
  else show(image, image.naturalHeight > image.naturalWidth * 1.15 ? ['photo', 'tall'] : ['photo']);
  onPhoto?.(about);
}

const photos = new Map(), queue = [];
let busy = 0;
/** What the app's own service knows about a photo: { image, author, licence, licenceUrl, page, source }, or null. Asked once per artist. */
function photoOf({ key, best }, wanted) {
  if (!photos.has(key)) photos.set(key, new Promise((done) => {
    queue.push({ wanted, done, key, about: new URLSearchParams({ artist: best.artist, title: best.title }) });
    next();
  }));
  return photos.get(key);
}
async function next() {
  if (busy === AT_ONCE || !queue.length) return;
  // The page on screen goes first.
  const [{ about, key, done }] = queue.splice(Math.max(0, queue.findIndex((q) => q.wanted())), 1);
  busy++;
  const again = () => { setTimeout(() => photos.delete(key), FORGET); return null; };
  const photo = await fetch('/api/artist-photo?' + about).then((r) => ([204, 404].includes(r.status) ? null : r.ok ? r.json() : again())).catch(again);
  busy--;
  done(photo && String(photo.image).startsWith('/api/') ? photo : null);
  next();
}

/** Artists met outside the listening history: their page only knows what the song that led there says. */
const strangers = new Map();
export const strangerBy = (key) => strangers.get(key) || null;
/** Open an artist's page, from an artist or from one of their songs. */
export function visit(from) {
  const name = from.name || from.artist, key = from.name ? from.key : artistKey(name);
  if (from.title || !strangers.has(key)) strangers.set(key, { key, name, best: from.title ? { ...from } : from.best || null });
  go('artist', key);
}

/** An artist by picture and name, leading to their page. */
export const artistLink = (artist, { detail } = {}) => h('button', { type: 'button', class: 'person', onClick: () => visit(artist) },
  face(artist), h('b', {}, artist.name), detail && h('small', { class: 'figures' }, detail));
/** The name of an artist wherever it stands in a line of text, leading to their page. Takes an artist or a song. */
export const artistName = (from, rest = {}) =>
  h('button', { type: 'button', class: 'by', onClick: (e) => { e.stopPropagation(); visit(from); }, ...rest }, from.name || from.artist);
