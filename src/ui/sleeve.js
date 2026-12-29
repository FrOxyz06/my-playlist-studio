import { spotifyUrl } from '../core/share.js';
import { h } from './kit.js';
import { stripes } from './strata.js';

const TRIED = 4;

/**
 * The picture of a playlist: the cover of its first song that has one, whole and uncovered, leading to that song on Spotify.
 * Until a cover is there, or when none may be fetched, broad bands in the colours of its artists stand in.
 * `onTone` hears which colour the picture has, so the page around it can follow.
 */
export function sleeve(colorOf, coverOf, onTone) {
  const face = h('a', { class: 'sleeve-face', 'aria-hidden': 'true', tabIndex: -1, target: '_blank', rel: 'noopener noreferrer' }), offer = h('div', { class: 'sleeve-offer' });
  const root = h('div', { class: 'sleeve' }, face, offer);
  let shown = null, run = 0;
  const place = (track, image, plain) => {
    face.querySelector('img')?.remove();
    face.title = track ? track.title + ' by ' + track.artist + ', open in Spotify' : '';
    if (image) { face.href = spotifyUrl(track); face.append(image); } else face.removeAttribute('href');
    onTone((image && toneOf(image)) || plain);
  };
  return {
    root,
    /** `state` is whatever decides if covers may be shown; `button` offers to turn them on. */
    async show(tracks, state, button) {
      face.querySelector('.stripes')?.remove(); face.prepend(stripes(tracks, colorOf));
      offer.replaceChildren(...(button ? [button] : []));
      const first = tracks.slice(0, TRIED), now = state + first.map((t) => t.key).join(' '), plain = first.length ? colorOf(first[0]) : 'var(--c-rest)';
      if (now === shown) return;
      shown = now;
      const mine = ++run, wanted = () => mine === run && root.isConnected;
      if (!root.querySelector('img')) onTone(plain); // a cover on show keeps its colour until the next one is here
      for (const patient of [false, true]) for (const track of first) {
        const image = await coverOf(track, wanted, patient);
        if (!wanted()) return;
        if (image) return place(track, image, plain);
      }
      place(null, null, plain);
    },
  };
}

/** The colour a cover is remembered by: its strongest hue, not its average, which is brown for most pictures. Null if the picture may not be read. */
function toneOf(image) {
  const size = 32, canvas = h('canvas', { width: size, height: size }), context = canvas.getContext('2d', { willReadFrequently: true });
  let data;
  try { context.drawImage(image, 0, 0, size, size); ({ data } = context.getImageData(0, 0, size, size)); } catch { return null; } // pictures from Spotify belong to another site
  const hues = Array.from({ length: 12 }, () => [0, 0, 0, 0]);
  for (let i = 0; i < data.length; i += 4) {
    const [r, g, b] = data.subarray(i, i + 3), max = Math.max(r, g, b), spread = max - Math.min(r, g, b);
    if (spread < 24) continue;
    const hue = (max === r ? (g - b) / spread + 6 : max === g ? (b - r) / spread + 2 : (r - g) / spread + 4) % 6, bin = hues[Math.floor(hue * 2)];
    bin[0] += r * spread; bin[1] += g * spread; bin[2] += b * spread; bin[3] += spread;
  }
  const [r, g, b, weight] = hues.sort((x, y) => y[3] - x[3])[0];
  return weight > size * size * 4 ? `rgb(${Math.round(r / weight)} ${Math.round(g / weight)} ${Math.round(b / weight)})` : 'rgb(128 128 128)';
}
