import { artistKey } from '../core/text.js';
import { appear } from './motion.js';
import { drawnCover, isInvented } from './drawn.js';
import { h } from './kit.js';
import { arriving, createQueue, LATE } from './queue.js';
import { catalog, colorOf, online } from './state.js';

/* Pictures of songs: where they come from, the colour they are remembered by, and the small square that shows one. */

/** Everything that waits for the app's own service to fetch a picture stands in this line: covers first, then pictures of artists. */
export const pictures = createQueue(3);
const BIG = 4000, LEADING = 20000; // milliseconds: how long small covers wait for the big ones, and how long one is looked for that leads a playlist
export const CHOOSING = 3000; // how long a big place looks for the cover of an album, among several songs, before it takes any
const TRIED = 4; // songs of a playlist that may lend it their cover

/** A loaded picture, or null. */
export const loadImage = (src) => new Promise((done) => {
  const image = new Image();
  image.decoding = 'async'; image.alt = '';
  image.onload = () => done(image); image.onerror = () => done(null);
  image.src = src;
});

/**
 * Loads a picture of the app's own service, for `arriving`. Three points in a row mean "still under way" (NOT_YET in server.js).
 * Each try has its own address, because a browser shows a picture it already has without asking.
 */
export const loadPicture = (address) => async (again) => {
  const image = await loadImage(address + (again ? '&again=' + again : ''));
  return image?.naturalWidth === 3 && image.naturalHeight === 1 ? LATE : image;
};

/** Can this song have a cover without asking anyone's leave first? */
const mayShow = (track) => online.on() || isInvented(track) || catalog.hasCover(track);

export const CALM = 4000; // how long a place looks as if its picture were on its way. Then it shows its sign, and the search goes on
/** Run something once a node comes near the screen. */
export function whenSeen(node, run) { waiting.set(node, run); observer.observe(node); }
const waiting = new WeakMap();
const observer = new IntersectionObserver((entries) => {
  for (const { isIntersecting, target } of entries) if (isIntersecting) {
    observer.unobserve(target);
    if (target.classList.contains('waiting')) setTimeout(() => target.classList.remove('waiting'), CALM);
    waiting.get(target)();
  }
}, { scrollMargin: '300px' });

/**
 * A loaded picture for a song, or null. The quick source answers first. With `patient`, the connected Spotify and the slow
 * archive fill in what it lacks, one song at a time. Nothing is asked once it is no longer `wanted`.
 * `ahead` is for the leading cover of a page. `best` is for a big place where another song can stand in: it leaves out a cover that is only
 * a single's, or may be a collection's. Finding none then says nothing about the song, which still has its usual cover.
 */
const archiveLine = createQueue(1);
export async function coverOf(track, wanted = () => true, patient = true, ahead = false, best = false) {
  if (isInvented(track)) return loadImage(drawnCover(track));
  const { artist, title, uri } = track;
  const artwork = (more) => (
    arriving(pictures, loadPicture('/api/artwork?' + new URLSearchParams({ artist, title, ...more })), { wanted, ahead: ahead ? 2 : 1 }));
  let late = false;
  if (!catalog.hasCover(track)) {
    if (!online.on()) return null;
    const quick = await artwork({ ...(uri && { uri }), ...(best && { best: 1 }) });
    if (best) return quick === LATE ? null : quick;
    late = quick === LATE; // it has one, or may have. The slow archive is for songs without
    if ((quick && !late) || !patient || !wanted()) return late ? null : quick;
  }
  const url = await catalog.cover(track), own = url && wanted() && await loadImage(url);
  if (own || late || !online.on() || !wanted()) return own || null;
  const slow = await archiveLine(() => artwork({ from: 'archive' }), () => wanted() && online.on());
  return slow === LATE ? null : slow;
}
const LATER = [0, 3000, 12000, 40000]; // the first again is soon: by then the answer is often here, and nobody outside is asked twice
/**
 * What `ask` finds. While its place is on the page it asks again a little later: a slow service often has the picture by then.
 * `missed` hears when the first try found nothing.
 */
export async function insist(here, ask, missed) {
  for (const pause of LATER) {
    if (pause && !online.on()) return null;
    if (pause) await new Promise((r) => setTimeout(r, pause));
    if (!here()) return null;
    const found = await ask();
    if (found) return found;
    if (!pause) missed?.();
  }
  return null;
}
const leaders = new Map(); // playlist, by its first songs → the song whose cover was found best for its head
const headOf = (tracks) => tracks.slice(0, TRIED).map((t) => t.key).join('\n');
/** The song that leads a playlist since its page was opened, so its small picture can be the same. */
export const leaderOf = (tracks) => leaders.get(headOf(tracks));
/**
 * The first song of a playlist that has a cover, with that cover: { track, image }, or null. For its head (`best`) a cover of an album
 * is looked for first, for part of the time, so that no head stays empty that has any cover.
 */
export async function leadingCover(tracks, still, { ahead = false, best = false } = {}) {
  const until = (ms, from = Date.now()) => () => still() && Date.now() < from + ms, first = tracks.slice(0, TRIED), led = leaderOf(tracks);
  const seek = async (songs, wanted, patient, choosy) => {
    for (const track of songs) {
      const image = await coverOf(track, wanted, patient, ahead, choosy);
      if (!wanted()) return null;
      if (image) return { track, image };
    }
    return null;
  };
  if (best && !led && first.length > 1) {
    const found = await seek(first, until(CHOOSING), false, true);
    if (found) { leaders.set(headOf(tracks), found.track); return found; }
  }
  const songs = led ? [led, ...first.filter((t) => t.key !== led.key)] : first, wanted = until(LEADING);
  return await seek(songs, wanted, false) || seek(songs, wanted, true);
}

/** Puts a picture in its place, whole. One that is not square simply ends sooner, without strips beside it. */
export function place(box, image) {
  if (image.naturalHeight > image.naturalWidth) image.classList.add('upright');
  if (!box.matches('.waiting, .filled, .face')) appear(image); // its sign was on show
  box.classList.add('filled');
  box.replaceChildren(image);
}
/** For one part of the page: true the first time a picture is seen there, false for one that looks the same as an earlier one. */
export function once() {
  const seen = [];
  return (image) => {
    const look = pixels(image, 8) || image.src, same = seen.some((other) => (typeof look === 'string' || typeof other === 'string'
      ? look === other : look.reduce((sum, v, i) => sum + Math.abs(v - other[i]), 0) < look.length * 4));
    if (!same) seen.push(look);
    return !same;
  };
}
/** The first cover among some songs that `isNew` accepts, or null. `best` as for `coverOf`. */
export async function newCover(tracks, isNew, wanted, patient = false, tried = TRIED, best = false) {
  for (const track of tracks.slice(0, tried)) {
    const image = await coverOf(track, wanted, patient, false, best);
    if (!wanted()) return null;
    if (image && isNew(image)) return image;
  }
  return null;
}

/**
 * The small square of a song. It is a quiet empty place (`waiting`) while a cover is looked for, and a note in the artist's colour without one.
 * `wait` is a pause in ms, `after` something to wait for, and `isNew` may refuse a cover (see `once`).
 * `ahead` is for the leading cover of a page, and `onTry` hears what each attempt found.
 */
export function art(track, { wait = 0, after = null, isNew = () => true, ahead = false, onTry } = {}) {
  const box = h('span', { class: 'art', 'aria-hidden': 'true', vars: { '--c': colorOf(track) } }), here = () => box.isConnected;
  if (!mayShow(track)) { onTry?.(null); return box; }
  box.classList.add('waiting');
  whenSeen(box, async () => {
    // A list that changes with every letter typed only asks for what is still there after a pause.
    if (wait && online.on() && !catalog.hasCover(track)) { await new Promise((r) => setTimeout(r, wait)); if (!here()) return; }
    await after;
    const image = await insist(here, async () => {
      const found = await coverOf(track, here, true, ahead);
      onTry?.(found);
      return found;
    });
    box.classList.remove('waiting');
    if (image && isNew(image)) place(box, image);
  });
  return box;
}
/** The small square of a playlist: the same cover that leads its page. */
export function playlistArt(tracks) {
  const box = h('span', { class: 'art', 'aria-hidden': 'true', vars: tracks.length ? { '--c': colorOf(tracks[0]) } : {} });
  if (tracks.some(mayShow)) {
    box.classList.add('waiting');
    whenSeen(box, async () => {
      const here = () => box.isConnected, found = await insist(here, () => leadingCover(tracks, here));
      box.classList.remove('waiting');
      if (found) place(box, found.image);
    });
  }
  return box;
}

/** The first song by each artist, in the same order. */
export function firstByEach(tracks) {
  const seen = new Set();
  return tracks.filter((t) => { const artist = artistKey(t.artist); return !seen.has(artist) && seen.add(artist); });
}
/**
 * For each playlist of a shelf, one big cover and three small ones, all whole. No cover shows twice on the shelf: the small ones
 * go to artists no other place has, and when a cover still looks like an earlier one, the next song is tried. Big ones load first.
 * The big one belongs to the first artist, unless `anyLead` lets others stand in, or no song by that artist has a cover.
 */
export function mosaics(lists, { anyLead = false } = {}) {
  const isNew = once(), big = [], bands = (t) => h('span', { class: mayShow(t) ? 'art waiting' : 'art', 'aria-hidden': 'true', vars: { '--c': colorOf(t) } });
  const used = new Set(lists.map(([lead]) => artistKey(lead.artist)));
  return lists.map((tracks) => {
    const by = artistKey(tracks[0].artist), others = firstByEach(tracks).filter((t) => artistKey(t.artist) !== by);
    const fresh = others.filter((t) => !used.has(artistKey(t.artist))), first = [...fresh, ...others.filter((t) => !fresh.includes(t))];
    const queue = [...first, ...tracks.slice(1).filter((t) => !first.includes(t))], small = queue.splice(0, 3);
    for (const t of small) used.add(artistKey(t.artist));

    const lead = bands(tracks[0]), inTile = once(); // no cover twice in one playlist, whatever happens
    const fill = async (box, songs, patient, repeat = false, best = false) => {
      const end = best ? Date.now() + CHOOSING : Infinity;
      const image = await newCover(songs, (cover) => (repeat || isNew(cover)) && inTile(cover), () => box.isConnected && Date.now() < end, patient,
        repeat ? songs.length : TRIED, best);
      if (image) place(box, image);
      return !!image;
    };
    whenSeen(lead, () => {
      const own = tracks.filter((t) => artistKey(t.artist) === by);
      if (anyLead) own.splice(1, Infinity, ...others);
      const albums = own.length > 1 ? fill(lead, own, false, false, true) : Promise.resolve(false); // their covers go before those of singles
      const quick = albums.then((found) => found || fill(lead, own));
      big.push(Promise.race([quick, new Promise((r) => { setTimeout(r, BIG); })]));
      // Then the cover its own page leads with.
      quick.then((found) => found || insist(() => lead.isConnected, async () => await fill(lead, own, true) || fill(lead, tracks, false, true))).then(() => lead.classList.remove('waiting'));
    });
    return h('span', { class: 'mosaic' }, lead, small.map((t) => {
      const box = bands(t);
      whenSeen(box, async () => {
        await new Promise((r) => setTimeout(r)); // until every big one in sight has been asked for
        await Promise.all(big);
        const spare = queue.splice(0, 2);
        // Few artists have few covers. Better one that another playlist shows too than a plain block.
        await insist(() => box.isConnected, async () =>
          await fill(box, [t, ...spare]) || fill(box, [t, ...firstByEach(tracks).filter((x) => x !== t)], false, true));
        box.classList.remove('waiting');
      });
      return box;
    }));
  });
}

/** The colours of a picture made small, or null for one that belongs to another site and may not be read. */
function pixels(image, size) {
  const context = h('canvas', { width: size, height: size }).getContext('2d', { willReadFrequently: true });
  try { context.drawImage(image, 0, 0, size, size); return context.getImageData(0, 0, size, size).data; } catch { return null; }
}
/**
 * The colour a cover is remembered by: its strongest hue, not its average, which is brown for most pictures.
 * Null for a black-and-white cover, or one that may not be read, so the artist's own colour is used.
 */
export function toneOf(image) {
  const size = 32, data = pixels(image, size);
  if (!data) return null;
  const hues = Array.from({ length: 12 }, () => [0, 0, 0, 0]);
  for (let i = 0; i < data.length; i += 4) {
    const [r, g, b] = data.subarray(i, i + 3), max = Math.max(r, g, b), spread = max - Math.min(r, g, b);
    if (spread < 24) continue;
    const hue = (max === r ? (g - b) / spread + 6 : max === g ? (b - r) / spread + 2 : (r - g) / spread + 4) % 6,
      bin = hues[Math.floor(hue * 2)];
    bin[0] += r * spread; bin[1] += g * spread; bin[2] += b * spread; bin[3] += spread;
  }
  const [r, g, b, weight] = hues.sort((x, y) => y[3] - x[3])[0];
  return weight > size * size * 4 ? `rgb(${Math.round(r / weight)} ${Math.round(g / weight)} ${Math.round(b / weight)})` : null;
}
