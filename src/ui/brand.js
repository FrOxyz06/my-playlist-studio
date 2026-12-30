import { h } from './kit.js';

/*
 * The one place for Spotify's logo. The file comes from their design page (see docs/DECISIONS.md) and is never drawn by hand:
 * put the full logo at assets/spotify-logo.svg and set HAS_LOGO. A test keeps the two in step, so the app never asks for a missing file.
 * Their rules: at least 70 px wide, space around it of half the height of its round sign, never on a picture, one colour on our
 * backgrounds (black on light, white on dark), near everything that came from Spotify.
 */
export const HAS_LOGO = false;
/** Spotify by its logo, or by name until the file is there. */
export const spotifyMark = () => (HAS_LOGO ? h('img', { class: 'spotify-logo', src: '/assets/spotify-logo.svg', alt: 'Spotify' }) : 'Spotify');
