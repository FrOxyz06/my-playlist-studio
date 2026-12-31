import { spotifyUrl } from '../core/share.js';
import { CALM, insist, leadingCover, toneOf } from './covers.js';
import { h } from './kit.js';
import { stripes } from './strata.js';

/**
 * The picture of a playlist: the cover of its first song that has one, whole and uncovered, leading to that song on Spotify.
 * A quiet empty place while a cover is looked for. When there is none, or none may be fetched, broad bands in the colours of its artists
 * stand in. `onTone` hears which colour the page around it takes: none while waiting, so it changes once and not from one to another.
 */
export function sleeve(colorOf, onTone) {
  const face = h('a', { class: 'sleeve-face', 'aria-hidden': 'true', tabIndex: -1, target: '_blank', rel: 'noopener noreferrer' }), offer = h('div', { class: 'sleeve-offer' });
  const root = h('div', { class: 'sleeve' }, face, offer);
  let shown = null, run = 0;
  const tones = new Map(); // by song, so a playlist that is drawn again has its colour at once
  const place = (track, image, plain) => {
    face.querySelector('img')?.remove();
    face.title = track ? track.title + ' by ' + track.artist + ', open in Spotify' : '';
    if (image) { face.href = spotifyUrl(track); face.append(image); } else face.removeAttribute('href');
    root.classList.remove('waiting');
    const tone = (image && toneOf(image)) || plain;
    if (track) tones.set(track.key, tone);
    onTone(tone);
  };
  return {
    root,
    /** `state` is whatever decides if covers may be shown; `button` offers to turn them on. */
    async show(tracks, state, button) {
      face.querySelector('.stripes')?.remove(); face.prepend(stripes(tracks, colorOf));
      offer.replaceChildren(...(button ? [button] : []));
      const now = state + tracks.slice(0, 4).map((t) => t.key).join(' '), plain = tracks.length ? colorOf(tracks[0]) : 'var(--c-rest)';
      if (now === shown) return;
      shown = now;
      const mine = ++run, wanted = () => mine === run && root.isConnected;
      if (!root.querySelector('img')) { // a cover on show keeps its colour until the next one is here
        root.classList.toggle('waiting', state && tracks.length > 0);
        onTone(state ? tones.get(tracks[0]?.key) || 'var(--c-rest)' : plain);
      }
      const nothing = () => { if (wanted()) place(null, null, plain); }; // the cover of the list before must not stay
      setTimeout(() => { if (root.classList.contains('waiting')) nothing(); }, CALM);
      const found = await insist(wanted, () => leadingCover(tracks, wanted, { ahead: true, best: true }), nothing);
      if (found && wanted()) place(found.track, found.image, plain);
    },
  };
}
