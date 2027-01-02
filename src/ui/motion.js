/*
 * Motion that explains a change: songs move to their new place, a list made anew comes in in order, and a picture travels to the head
 * of the page it opens. In a list all of it is over in a quarter of a second, a page or a wave of pictures takes up to half a second. It runs beside the page and never in front of a click or a key.
 */

const still = matchMedia('(prefers-reduced-motion: reduce)');
const EASE = 'cubic-bezier(.2, .8, .2, 1)', GLIDE = 240, COME = 140, STAGGER = 8, WAVE = 12; // milliseconds, and songs in one wave

/**
 * Runs `draw`, which rebuilds the rows of a list, then moves rows from where their song was and lets new ones come in one by one.
 * A list that was empty simply stands there, unless it was just made (`anew`).
 */
export function glide(list, draw, anew = false) {
  const tops = () => new Map([...list.children].filter((n) => !n.hidden).map((n) => [n.dataset.key, n.offsetTop - list.offsetTop]));
  if (still.matches || !list.isConnected || !(list.children.length || anew)) return draw();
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
      { duration: COME, easing: EASE, delay: Math.min(n++, WAVE) * STAGGER, fill: 'backwards' });
  }
}

const TOGETHER = 50, STEP = 14, RIPPLE = 12; // milliseconds pictures are gathered for, between two of them, and pictures in one wave
let coming = [];
/** Pictures that come at about the same time appear as one wave, in the order they are read, and not each when it happens to be there. */
export function arrive(image) {
  if (still.matches || document.hidden) return;
  if (image.closest('.track')) return void image.animate([{ opacity: 0 }, { opacity: 1 }], COME); // its row has a motion of its own
  image.style.opacity = 0;
  if (coming.push(image) > 1) return;
  setTimeout(() => {
    const wave = coming.map((node) => ({ node, at: node.getBoundingClientRect() })).sort((a, b) => Math.round((a.at.top - b.at.top) / 40) || a.at.left - b.at.left);
    coming = [];
    wave.forEach(({ node }, i) => {
      node.style.opacity = '';
      node.animate([{ opacity: 0, transform: 'scale(.94)' }, { opacity: 1, transform: 'none' }], { duration: GLIDE, easing: EASE, delay: Math.min(i, RIPPLE) * STEP, fill: 'backwards' });
    });
  }, TOGETHER);
}
/** A page that was opened comes in from below, one part after the other. Going back only fades, because the page was there before. */
export function enter(main, { back = false, travelled = false } = {}) {
  if (still.matches) return;
  const parts = [...main.querySelectorAll(':scope > * > *')].filter((n) => !n.matches('.backdrop, .hidden') && n.getBoundingClientRect().top < innerHeight);
  parts.slice(0, 8).forEach((node, i) => node.animate([{ opacity: 0, ...(!back && !travelled && { transform: 'translateY(14px)' }) }, { opacity: 1, transform: 'none' }],
    { duration: back ? COME : GLIDE, easing: EASE, delay: back || travelled ? 0 : i * 30, fill: 'backwards' }));
}
/** The mark of the page in the menu slides from the last one to this one. */
export function slide(mark, from) {
  const to = mark?.getBoundingClientRect();
  if (still.matches || !to || from === undefined || from === to.top) return;
  mark.animate([{ transform: `translateY(${from - to.top}px)` }, { transform: 'none' }], { duration: GLIDE, easing: EASE });
}

let pressed = null; // the picture on what was pressed last: { box, image, from, at }
document.addEventListener('click', ({ target }) => {
  const control = target.closest?.('button, a, [role=option]'), box = control?.querySelector('.mosaic > :first-child') || control?.querySelector('.face, .art');
  const image = box?.classList.contains('filled') && box.querySelector('img');
  pressed = image ? { box, image, from: box.getBoundingClientRect(), at: performance.now() } : null;
}, true);
const RECENT = 1500; // a page that took longer to open has nothing to do with the press any more

/**
 * After a page was opened by a picture of its artist or playlist: the same picture stands at its head at once, until the page has
 * its own, and is seen going there. A copy travels above the page, where it takes no clicks.
 */
export function travel(main, view) {
  const source = pressed;
  pressed = null;
  if (!source || performance.now() - source.at > RECENT || !['artist', 'playlist'].includes(view)) return false;
  const face = view === 'artist', head = main.querySelector(face ? '.portrait .face' : '.sleeve-face');
  if (!head || face !== source.box.classList.contains('face')) return false;
  const copy = () => Object.assign(source.image.cloneNode(), { decoding: 'sync' });
  if (!head.querySelector('img')) {
    if (face) { head.className = source.box.className; head.replaceChildren(copy()); } else { head.parentNode.classList.remove('waiting'); head.append(copy()); }
  }
  head.dataset.travelled = '';
  const { from } = source, to = head.getBoundingClientRect();
  if (still.matches || !to.width || !from.width) return true;
  const flying = document.createElement('span');
  flying.className = 'flying ' + (face ? head.className : 'art filled');
  flying.setAttribute('aria-hidden', 'true');
  Object.assign(flying.style, { position: 'fixed', left: to.left + 'px', top: to.top + 'px', width: to.width + 'px', height: to.height + 'px' });
  flying.append(copy());
  document.body.append(flying);
  head.animate([{ opacity: 0 }, { opacity: 0 }], GLIDE);
  const flight = flying.animate([{ transform: `translate(${from.left - to.left}px, ${from.top - to.top}px) scale(${from.width / to.width})` },
    { transform: 'none' }], { duration: GLIDE, easing: EASE });
  flight.onfinish = flight.oncancel = () => flying.remove();
  return true;
}
