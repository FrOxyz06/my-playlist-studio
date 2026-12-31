import { artistKey } from '../core/text.js';
import { CHOOSING, insist, loadImage, newCover, pictures, place, whenSeen } from './covers.js';
import { isInvented } from './drawn.js';
import { h } from './kit.js';
import { createQueue } from './queue.js';
import { go } from './route.js';
import { colorOf, online } from './state.js';

/* Artists: their picture, their name, and the way to their page. */

const AT_ONCE = 2; // photo questions at one time, so slow answers always leave a turn to the covers
const PATIENCE = 500; // how long to hope for a photo before showing a cover in the meantime
const GIVE_UP = 20000; // a question without an answer must not hold up the others for ever
const AGAIN = [5000, 20000]; // pauses before a failed question is put again
const FORGET = 5 * 60000; // when a failed question may be asked again. "There is no photo" is final for the session

/**
 * The picture of an artist, everywhere one is shown. Always a square.
 * 1. Their picture on Spotify, whole, or a free photo from Wikimedia Commons, cropped. Only after a yes to artist photos.
 * 2. Otherwise the cover of their most played song, whole.
 * 3. Otherwise bands in their colour. Never a letter.
 * Someone from outside the history has no song, only the `id` a service knows them by, so for them it is 1 or 3.
 * A photo that arrives later replaces the cover wherever that artist is shown.
 * `large` is the head of their page: there the cover of an album goes before that of a single.
 * `onPhoto` hears where the photo comes from. `isNew` may refuse a cover; then one of `artist.more` is tried (see `once`).
 */
export function face(artist, { size, onPhoto, isNew = () => true, large = false } = {}) {
  const box = h('span', { class: 'face', 'aria-hidden': 'true', vars: { '--c': colorOf(artist.key), ...(size && { '--face': size }) } });
  if (artist.best ? online.on() || isInvented(artist.best) : artist.id && online.photos()) {
    box.classList.add('waiting');
    whenSeen(box, () => load(box, artist, onPhoto, isNew, large).finally(() => box.classList.remove('waiting')));
  }
  return box;
}
async function load(box, artist, onPhoto, isNew, large) {
  const wanted = () => box.isConnected, asked = online.photos() && !(artist.best && isInvented(artist.best)) ? photoOf(artist, wanted) : null;
  const show = (image, kind) => { box.className = 'face ' + kind; place(box, image); };
  const quick = asked && await Promise.race([asked, new Promise((r) => setTimeout(r, PATIENCE))]);
  const instead = !quick && artist.best && (large || !box.classList.contains('cover')) && coverFor(artist, isNew, wanted, large).then((cover) => { if (cover && !box.classList.contains('photo')) show(cover, 'cover'); });
  const about = await asked, image = about && await pictures(() => loadImage(about.image), wanted, { ahead: 3 }); // it is found, so it is quick
  if (!image || !wanted()) {
    again.set(box, () => load(box, artist, onPhoto, isNew, large));
    if (!box.isConnected) whenSeen(box, again.get(box)); // a kept part of a page, which may come back
    else if (asked) remember(artist.key, box);
    return instead;
  }
  // Spotify wants its pictures whole. In a tall photo the face is nearer the top.
  const tall = image.naturalHeight > image.naturalWidth * 1.15;
  show(image, about.source === 'spotify' ? 'photo whole' : tall ? 'photo tall' : 'photo');
  onPhoto?.(about);
}
const stands = new Map(); // artist → the song whose cover was found best for the head of their page, and stands for them everywhere since
const coverFor = ({ key, best, more = [] }, isNew, wanted, large) => insist(wanted, async () => {
  const songs = [...new Set([stands.get(key) || best, best, ...more])];
  const end = Date.now() + CHOOSING, choosing = () => wanted() && Date.now() < end;
  if (large && !stands.has(key) && songs.length > 1) for (const song of songs) {
    const image = await newCover([song], isNew, choosing, false, 1, true);
    if (image) { stands.set(key, song); return image; }
  }
  return await newCover(songs, isNew, wanted) || newCover([best], isNew, wanted, true);
});

const without = new Map(); // artist → the places that show them without a photo, as far as they still exist
/** Places of a page that was left go: what is kept of it asks again by itself when it comes back. */
function remember(key, box) {
  const here = (without.get(key) || []).filter((place) => {
    const old = place.deref();
    if (old && !old.isConnected) whenSeen(old, again.get(old));
    return old?.isConnected && old !== box;
  });
  without.set(key, [...here, new WeakRef(box)]);
}
/** One artist, one picture: a photo found at a later try goes to every place that shows them. */
function tellOthers(key) {
  const places = without.get(key) || [];
  without.delete(key);
  for (const place of places) { const box = place.deref(); if (box) whenSeen(box, again.get(box)); }
}
const again = new WeakMap(); // place → how to look for its photo once more

const photos = new Map(), questions = createQueue(AT_ONCE);
/** What the app's own service knows about a photo: { image, author, licence, licenceUrl, page, source }, or null. One question per artist. */
function photoOf({ key, name, best, id }, wanted) {
  let photo = photos.get(key);
  if (photo) photo.wanted.push(wanted);
  else {
    photo = { wanted: [wanted] };
    photos.set(key, photo);
    photo.answer = find(best ? { artist: best.artist, title: best.title } : { artist: name, id }, () => online.photos() && photo.wanted.some((w) => w())).then((found) => {
      if (found === LEFT) photos.delete(key);
      if (found === FAILED) setTimeout(() => photos.delete(key), FORGET);
      if (!String(found?.image).startsWith('/api/')) return null;
      tellOthers(key);
      return found;
    });
  }
  return photo.answer;
}
const LEFT = 'left', FAILED = 'failed';
/** A slow source answers "not yet", so the question is put again while someone still looks at the artist. Who comes with an id is found quickly, and goes first. */
async function find(who, wanted) {
  const about = '/api/artist-photo?' + new URLSearchParams(who);
  const question = () => fetch(about, { signal: AbortSignal.timeout(GIVE_UP) })
    .then((r) => ([204, 404].includes(r.status) ? { none: true } : r.ok ? r.json() : FAILED)).catch(() => FAILED);
  for (const pause of [0, ...AGAIN]) {
    if (pause) await new Promise((r) => setTimeout(r, pause));
    const found = await questions(() => pictures(question, wanted), wanted, { ahead: who.id ? 1 : 0 }) || LEFT; // no answer at all: everyone left first
    if (found !== FAILED) return found;
  }
  return FAILED;
}

/** Artists met outside the listening history: their page starts from the song or the artist that led there. */
const strangers = new Map();
export const strangerBy = (key) => strangers.get(key) || null;
/** Open an artist's page, from an artist or from one of their songs. */
export function visit(from) {
  const name = from.name || from.artist, key = from.name ? from.key : artistKey(name);
  const met = strangers.get(key);
  strangers.set(key, { key, name, id: from.name && from.id || met?.id, best: from.title ? { ...from } : met?.best || from.best || null });
  go('artist', key);
}

/** An artist by picture and name, leading to their page. */
export const artistLink = (artist, { detail, isNew } = {}) =>
  h('button', { type: 'button', class: 'person', onClick: () => visit(artist) }, face(artist, { isNew }),
    h('b', {}, artist.name), detail && h('small', { class: 'figures' }, detail));
/** The name of an artist wherever it stands in a line of text, leading to their page. Takes an artist or a song. */
export const artistName = (from, rest = {}) =>
  h('button', { type: 'button', class: 'by', onClick: (e) => { e.stopPropagation(); visit(from); }, ...rest }, from.name || from.artist);
