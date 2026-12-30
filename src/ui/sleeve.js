import { spotifyUrl } from '../core/share.js';
import { insist, leadingCover, toneOf } from './covers.js';
import { h } from './kit.js';
import { stripes } from './strata.js';

/**
 * The picture of a playlist: the cover of its first song that has one, whole and uncovered, leading to that song on Spotify.
 * Until a cover is there, or when none may be fetched, broad bands in the colours of its artists stand in.
 * `onTone` hears which colour the picture has, so the page around it can follow.
 */
export function sleeve(colorOf, onTone) {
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
      const now = state + tracks.slice(0, 4).map((t) => t.key).join(' '), plain = tracks.length ? colorOf(tracks[0]) : 'var(--c-rest)';
      if (now === shown) return;
      shown = now;
      const mine = ++run, wanted = () => mine === run && root.isConnected;
      if (!root.querySelector('img')) onTone(plain); // a cover on show keeps its colour until the next one is here
      const nothing = () => { if (wanted()) place(null, null, plain); }; // the cover of the list before must not stay
      const found = await insist(wanted, () => leadingCover(tracks, wanted, true), nothing);
      if (found && wanted()) place(found.track, found.image, plain);
    },
  };
}
