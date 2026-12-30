import { h } from './kit.js';

const NS = 'http://www.w3.org/2000/svg';
/** [height of the wave, seconds for one loop, how far down it starts in %]. Uneven times, so the layers never line up again. */
const LAYERS = [[9, 90, 8], [7, 120, 25], [10, 76, 41], [6, 140, 58], [8, 104, 74]];

/** One flat wave, drawn twice side by side, so moving it by half its width never shows a seam. */
function wave(depth) {
  const svg = document.createElementNS(NS, 'svg'), path = document.createElementNS(NS, 'path'), rest = depth + 1, low = rest + depth,
    high = rest - depth;
  svg.setAttribute('viewBox', '0 0 2000 100'); svg.setAttribute('preserveAspectRatio', 'none');
  path.setAttribute('d', `M0 ${rest}C166 ${low} 333 ${low} 500 ${rest}S833 ${high} 1000 ${rest}S1333 ${low} 1500 ${rest}S1833 ${high} 2000 ${rest}V100H0Z`);
  svg.append(path);
  return svg;
}
/**
 * The app's own layers of colour, drifting behind the top of a page. Only the hue of `tone` is used.
 * They only ever change `transform`, so nothing is painted again. They stop out of sight, while the window is hidden,
 * and for people who asked for less motion.
 */
export function backdrop(tone) {
  const layers = LAYERS.map(([depth, seconds, top], i) =>
    h('div', { class: 'band', vars: { '--time': seconds + 's', '--delay': -seconds * (0.13 + i * 0.21) + 's', '--at': top + '%' } },
    wave(depth)));
  const root = h('div', { class: 'backdrop', 'aria-hidden': 'true' }, layers);
  root.tint = (color) => root.style.setProperty('--tone', color);
  if (tone) root.tint(tone);
  watcher.observe(root);
  return root;
}
const watcher = new IntersectionObserver((entries) => { for (const e of entries) e.target.classList.toggle('paused', !e.isIntersecting); });
const pause = () => document.documentElement.classList.toggle('window-hidden', document.hidden);
document.addEventListener('visibilitychange', pause);
pause();
