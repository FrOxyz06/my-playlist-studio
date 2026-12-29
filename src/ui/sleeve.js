import { h } from './kit.js';
import { stripes } from './strata.js';

const TRIED = 4;

/**
 * The picture of a playlist: the cover of its first song that has one, with a disc pressed from the same cover
 * looking out behind it. Until a cover is there, or when none may be fetched, the playlist's own stripes stand in.
 */
export function sleeve(colorOf, coverOf) {
  const face = h('div', { class: 'sleeve-face', 'aria-hidden': 'true' }), disc = h('div', { class: 'sleeve-disc', 'aria-hidden': 'true' }), offer = h('div', { class: 'sleeve-offer' });
  const root = h('div', { class: 'sleeve' }, disc, face, offer);
  let shown = null, run = 0;
  const place = (track, image) => {
    root.querySelectorAll('img').forEach((old) => old.remove());
    root.title = track ? track.title + ' by ' + track.artist : '';
    if (image) { face.append(image); disc.append(image.cloneNode()); }
  };
  return {
    root,
    /** `state` is whatever decides if covers may be shown; `button` offers to turn them on. */
    async show(tracks, state, button) {
      for (const side of [face, disc]) { side.querySelector('.stripes')?.remove(); side.prepend(stripes(tracks, colorOf)); }
      offer.replaceChildren(...(button ? [button] : []));
      const first = tracks.slice(0, TRIED), now = state + first.map((t) => t.key).join(' ');
      if (now === shown) return;
      shown = now;
      const mine = ++run, wanted = () => mine === run && root.isConnected;
      for (const track of first) {
        const image = await coverOf(track, wanted);
        if (!wanted()) return;
        if (image) return place(track, image);
      }
      place(null);
    },
    /** A new mix: the disc comes out of the sleeve. */
    reveal() {
      if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      disc.animate([{ translate: '-24% 0', rotate: '-140deg' }, { translate: '0 0', rotate: '0deg' }], { duration: 700, easing: 'cubic-bezier(.2,.7,.2,1)' });
    },
  };
}
