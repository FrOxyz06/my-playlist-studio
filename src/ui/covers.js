import { artistKey } from '../core/text.js';
import { h } from './kit.js';
import { catalog, colorOf, online } from './state.js';

/* Pictures of songs: where they come from, the colour they are remembered by, and the small square that shows one. */

const TRIED = 4; // songs of a playlist that may lend it their cover

/** A loaded picture, or null. */
export const loadImage = (src) => new Promise((done) => {
  const image = new Image();
  image.decoding = 'async'; image.alt = '';
  image.onload = () => done(image); image.onerror = () => done(null);
  image.src = src;
});

/** Run something once a node comes near the screen. */
export function whenSeen(node, run) { waiting.set(node, run); observer.observe(node); }
const waiting = new WeakMap();
const observer = new IntersectionObserver((entries) => {
  for (const { isIntersecting, target } of entries) if (isIntersecting) { observer.unobserve(target); waiting.get(target)(); }
}, { scrollMargin: '300px' });

/**
 * A loaded picture for a song, or null. The quick source answers first. With `patient`, the connected Spotify and the slow
 * archive fill in what it lacks, one song at a time. Nothing is asked once it is no longer `wanted`.
 */
let archiveLine = Promise.resolve();
export async function coverOf(track, wanted = () => true, patient = true) {
  const { artist, title, uri } = track, artwork = (more) => loadImage('/api/artwork?' + new URLSearchParams({ artist, title, ...more }));
  if (!catalog.hasCover(track)) {
    if (!online.on()) return null;
    const quick = await artwork(uri ? { uri } : {});
    if (quick || !patient || !wanted()) return quick;
  }
  const url = await catalog.cover(track), own = url && wanted() && await loadImage(url);
  if (own || !online.on() || !wanted()) return own || null;
  const answer = archiveLine.then(() => (wanted() && online.on() ? artwork({ from: 'archive' }) : null));
  archiveLine = answer;
  return answer;
}
/** The first song of a playlist that has a cover, with that cover: { track, image }, or null. */
export async function leadingCover(tracks, wanted) {
  for (const patient of [false, true]) for (const track of tracks.slice(0, TRIED)) {
    const image = await coverOf(track, wanted, patient);
    if (!wanted()) return null;
    if (image) return { track, image };
  }
  return null;
}

/** The small square of a song. Bands in the artist's colour stand in until a cover is there. */
export function art(track, { wait = 0 } = {}) {
  const box = h('span', { class: 'art', 'aria-hidden': 'true', vars: { '--c': colorOf(track) } }), here = () => box.isConnected;
  if (!catalog.hasCover(track) && !online.on()) return box;
  whenSeen(box, async () => {
    // A list that changes with every letter typed only asks for what is still there after a pause.
    if (wait && !catalog.hasCover(track)) { await new Promise((r) => setTimeout(r, wait)); if (!here()) return; }
    const image = await coverOf(track, here);
    if (image) box.append(image);
  });
  return box;
}
/** The small square of a playlist: the same cover that leads its page. */
export function playlistArt(tracks) {
  const box = h('span', { class: 'art', 'aria-hidden': 'true', vars: tracks.length ? { '--c': colorOf(tracks[0]) } : {} });
  if (tracks.length && online.on()) whenSeen(box,
    async () => { const found = await leadingCover(tracks, () => box.isConnected); if (found) box.append(found.image); });
  return box;
}

/** The first song by each artist, in the same order. */
export function firstByEach(tracks) {
  const seen = new Set();
  return tracks.filter((t) => { const artist = artistKey(t.artist); return !seen.has(artist) && seen.add(artist); });
}
/** One big cover and three small ones beside it, by four artists where there are as many. Each is whole and nothing lies on top. */
export function mosaic(tracks) {
  const leads = firstByEach(tracks), rest = tracks.filter((t) => !leads.includes(t));
  return h('span', { class: 'mosaic' }, [...leads, ...rest].slice(0, 4).map((t) => art(t)));
}

/**
 * The colour a cover is remembered by: its strongest hue, not its average, which is brown for most pictures.
 * Null for a black-and-white cover, or one that may not be read, so the artist's own colour is used.
 */
export function toneOf(image) {
  const size = 32, context = h('canvas', { width: size, height: size }).getContext('2d', { willReadFrequently: true });
  let data;
  try { context.drawImage(image, 0, 0, size, size); ({ data } = context.getImageData(0, 0, size, size)); } catch { return null;
  } // pictures from Spotify belong to another site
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
