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
const layers = (shift = 0) => LAYERS.map(([depth, seconds, top], i) =>
  h('div', { class: 'band', vars: { '--time': seconds + 's', '--delay': -seconds * (0.13 + i * 0.21) + 's', '--at': top + '%', ...(shift && { '--shift': -((shift * 7 + i * 11) % 50) + '%' }) } },
    wave(depth)));
/** The same layers standing still, behind a smaller part of a page. They take the `--tone` around them; `shift` gives each place waves of its own. */
export const waves = (shift = 1) => h('div', { class: 'waves', 'aria-hidden': 'true' }, layers(shift));
/**
 * The app's own layers of colour, drifting behind the top of a page. Only the hue of `tone` is used.
 * They only ever change `transform`, so nothing is painted again. They stop out of sight, while the window is hidden,
 * and for people who asked for less motion.
 */
export function backdrop(tone) {
  const root = h('div', { class: 'backdrop', 'aria-hidden': 'true' }, layers());
  const behind = reach(root);
  root.tint = (color) => { root.style.setProperty('--tone', color); behind(color); };
  if (tone) root.tint(tone);
  watcher.observe(root);
  return root;
}

/**
 * Let the colour at the top of a page run on behind the scrollbar. Nothing inside the page can paint there, only the scroller itself, so it
 * is told the colour and the height, and moves it along with the page, all but `stays`. That is no animation: it belongs to people who want
 * less motion as well. Returns the way to change the colour.
 */
export function reach(part, stays = 0) {
  let tone = 'var(--c-rest)', shown = false, gone = 0;
  const slide = ({ currentTarget: main }) => {
    if (part.isConnected) main.style.backgroundPositionY = -Math.min(main.scrollTop, gone) + 'px'; else main.removeEventListener('scroll', slide);
  };
  const say = () => {
    const main = !part.closest('.preview') && part.closest('main');
    if (!main) return;
    const tall = part.offsetHeight;
    main.classList.toggle('turning', shown); // a new page starts in its own colour, a new song on it fades over
    main.style.setProperty('--top', tone); main.style.setProperty('--tall', tall + 'px');
    gone = Math.max(0, tall - stays);
    main.addEventListener('scroll', slide, { passive: true });
    slide({ currentTarget: main });
    shown = true;
  };
  const sizes = new ResizeObserver(() => (part.isConnected ? say() : sizes.disconnect()));
  sizes.observe(part);
  return (color) => { tone = color; if (shown && part.isConnected) say(); };
}
const watcher = new IntersectionObserver((entries) => { for (const e of entries) e.target.classList.toggle('paused', !e.isIntersecting); });
const pause = () => document.documentElement.classList.toggle('window-hidden', document.hidden);
document.addEventListener('visibilitychange', pause);
pause();
