import { between } from '../core/picking.js';
import { button, h, plural } from './kit.js';

/* Choosing several songs of a list, the way files are chosen: Ctrl click, Shift click, Ctrl A, Shift with the arrows, Escape. */

/**
 * `keys` holds the chosen songs. `focus(i, step)` puts the keyboard on a row. `actions` are the buttons offered for the
 * chosen ones, [label, glyph, run], asked for again whenever the choice changes.
 */
export function createPicking(list, { focus, actions, onChange }) {
  const keys = new Set(), rows = () => [...list.children], at = (e) => rows().indexOf(e.target.closest('.track'));
  let anchor = null, clicked = null; // the song a range starts from, and the one clicked last without choosing it
  const place = (key) => rows().findIndex((r) => r.dataset.key === key);
  const bar = h('div', { class: 'picked', role: 'group', 'aria-label': 'Chosen songs', hidden: true });

  function draw() {
    const here = rows();
    for (const key of keys) if (!here.some((r) => r.dataset.key === key)) keys.delete(key);
    here.forEach((r) => {
      const on = keys.has(r.dataset.key);
      r.classList.toggle('chosen', on);
      const said = r.getAttribute('aria-label').replace(/\. Chosen$/, '');
      r.setAttribute('aria-label', on ? said + '. Chosen' : said);
    });
    bar.hidden = !keys.size;
    bar.replaceChildren(...(keys.size ? [h('b', { role: 'status' }, plural(keys.size, 'song') + ' chosen'),
      ...actions().map(([label, glyph, run]) => button(label, run, { glyph })), button('Clear', clear, { kind: 'quiet' })] : []));
    onChange?.(keys.size);
  }
  function clear() { clicked = null; if (keys.size) { keys.clear(); draw(); } }
  const range = (i) => {
    keys.clear();
    if (place(anchor) < 0) anchor = rows()[i].dataset.key;
    for (const n of between(place(anchor), i)) if (rows()[n] && !rows()[n].hidden) keys.add(rows()[n].dataset.key);
  };
  const toggle = (i) => { const { key } = rows()[i].dataset; if (!keys.delete(key)) keys.add(key); anchor = key; };

  // Before anything else hears of the click, so a title does not open Spotify while songs are being chosen.
  list.addEventListener('click', (e) => {
    const i = at(e);
    if (i < 0) return;
    const many = e.ctrlKey || e.metaKey;
    if (!many && !e.shiftKey) { if (!e.target.closest('a, button')) { clear(); anchor = clicked = rows()[i].dataset.key; focus(i); } return; }
    e.preventDefault(); e.stopPropagation();
    // The song clicked before is the first of the choice. The press of the mouse has already moved the focus away from it.
    const first = rows()[place(clicked)];
    if (many && !keys.size && first && !first.hidden && first !== rows()[i]) keys.add(clicked);
    clicked = null;
    many ? toggle(i) : range(i);
    focus(i); draw();
  }, true);
  list.addEventListener('mousedown', (e) => { if (e.shiftKey && at(e) >= 0) e.preventDefault(); }); // no text is selected along
  list.addEventListener('keydown', (e) => {
    const i = at(e), step = { ArrowDown: 1, ArrowUp: -1 }[e.key], many = e.ctrlKey || e.metaKey;
    if (i < 0 || e.altKey) return;
    if (step) clicked = null;
    if (e.shiftKey && step) { if (!keys.size) anchor = rows()[i].dataset.key; focus(i + step, step); range(at({ target: document.activeElement })); }
    else if (many && e.key.toLowerCase() === 'a') { anchor = rows()[0].dataset.key; range(rows().length - 1); }
    else if (many && e.key === ' ') toggle(i);
    else if (e.key === 'Escape' && keys.size) keys.clear();
    else return;
    e.preventDefault(); e.stopPropagation(); draw();
  }, true);
  return { bar, keys, draw, clear };
}
