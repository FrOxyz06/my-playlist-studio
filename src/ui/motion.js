/* Songs glide to their new place, so it can be seen what a change did. Only position and opacity move. */

const still = matchMedia('(prefers-reduced-motion: reduce)');
const EASE = 'cubic-bezier(.2, .8, .2, 1)', GLIDE = 260, STAGGER = 18, WAVE = 12;

/** Runs `draw`, which rebuilds the rows of a list, then moves rows from where their song was and lets new ones come in one by one. */
export function glide(list, draw) {
  const tops = () => new Map([...list.children].filter((n) => !n.hidden).map((n) => [n.dataset.key, n.offsetTop - list.offsetTop]));
  if (still.matches || !list.isConnected || !list.children.length) return draw();
  const before = tops();
  draw();
  const after = tops(), room = document.getElementById('main').getBoundingClientRect(), start = list.getBoundingClientRect().top;
  const seen = (top) => top !== undefined && start + top < room.bottom && start + top > room.top - 60;
  let n = 0;
  for (const node of list.children) {
    const from = before.get(node.dataset.key), to = after.get(node.dataset.key);
    if (to === undefined || from === to || !(seen(from) || seen(to))) continue;
    if (from !== undefined) node.animate([{ transform: `translateY(${from - to}px)` }, { transform: 'none' }], { duration: GLIDE, easing: EASE });
    else node.animate([{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }],
      { duration: GLIDE, easing: EASE, delay: Math.min(n++, WAVE) * STAGGER, fill: 'backwards' });
  }
}
