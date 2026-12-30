import { randomFrom } from '../core/compose.js';
import { inventedArtists } from '../core/sample.js';
import { state } from './state.js';

/* The made-up listener plays music that does not exist, so its covers are drawn here: one look per artist, one picture per song. */

const number = (text) => { let n = 7; for (const c of text) n = (n * 31 + c.codePointAt(0)) >>> 0; return n; };

/** Real music never gets a drawn cover, whatever its artist is called. */
export const isInvented = ({ artist }) => (state.summary.sample || !state.summary.ready) && inventedArtists.has(artist);

export function drawnCover({ artist, title }) {
  const by = number(artist), at = randomFrom(number(artist + title)), hue = by % 360, night = (by >>> 9) % 2;
  const color = (step, turn = 0) => `oklch(${(night ? .26 : .93) + (night ? 1 : -1) * step * .13} ${.05 + step * .025} ${hue + turn + at() * 14})`;
  const shapes = LOOKS[(by >>> 4) % LOOKS.length](at, color);
  return 'data:image/svg+xml,' + encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300"><rect width="300" height="300" fill="${color(0)}"/>${shapes}</svg>`);
}

const times = (n, make) => Array.from({ length: n }, (_, i) => make(i)).join('');
const disc = (x, y, r, fill) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${fill}"/>`;
const LOOKS = [
  // A sun over hills
  (at, color) => disc(60 + at() * 180, 70 + at() * 60, 28 + at() * 34, color(4, 60)) + times(4, (i) => {
    const y = 140 + i * 38 + at() * 16, lift = 20 + at() * 50;
    return `<path d="M0 ${y}C80 ${y - lift} 130 ${y + lift} 200 ${y}S280 ${y - lift} 300 ${y}V300H0Z" fill="${color(1 + i, i * 9)}"/>`;
  }),
  // Rings
  (at, color) => { const x = at() * 300, y = at() * 300; return times(6, (i) => disc(x, y, 270 - i * 42, color(1 + (i % 4), i * 12))); },
  // Slanted layers
  (at, color) => { const lean = at() * 160 - 80; return times(6, (i) => {
    const x = i * 50 + at() * 26 - 10;
    return `<path d="M${x + lean} 0h${20 + at() * 40}L${x + 40 - lean} 300h-${20 + at() * 40}Z" fill="${color(1 + (i % 4), i * 16)}"/>`;
  }); },
  // Peaks
  (at, color) => disc(80 + at() * 140, 90, 44, color(3, 80)) + times(5, (i) => {
    const x = at() * 300, y = 90 + i * 34;
    return `<path d="M${x - 190} 300L${x} ${y}L${x + 190} 300Z" fill="${color(1 + (i % 4), i * 10)}"/>`;
  }),
  // Two halves
  (at, color) => { const y = 110 + at() * 80, x = 90 + at() * 120; return `<path d="M0 ${y}H300V300H0Z" fill="${color(3, 30)}"/>` +
    `<path d="M${x - 80} ${y}a80 80 0 0 1 160 0Z" fill="${color(4, 70)}"/>` +
    `<path d="M${x - 80} ${y}a80 80 0 0 0 160 0Z" fill="${color(1, 50)}"/>`; },
];
