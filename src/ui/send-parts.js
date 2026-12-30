import { art } from './make.js';
import { button, h, icon, plural } from './kit.js';

export const problem = (error) => h('p', { class: 'error', role: 'alert' }, error.message);
export function bar(text) {
  const label = h('p', {}, text), meter = h('progress', { max: 1, 'aria-label': text });
  return { node: h('div', { class: 'stack', role: 'status' }, label, meter),
    at(value, total, say) { meter.max = total || 1; meter.value = value; if (say) label.textContent = say; } };
}
export const outside = (url) => open(url, '_blank', 'noopener');

/** How much of a saved playlist is still in this one, from 0 to 1. Decides whether changing it or making a new one is the likelier wish. */
export const overlap = (before, now) => { const set = new Set(now); return before.length
  ? before.filter((id) => set.has(id)).length / before.length : 0; };

/**
 * A playlist that was saved before: change that one, or make another. The likelier wish is the strong button.
 * `share` is how much of it is still in the playlist, or null when that is not known yet.
 */
export function againButtons({ share, update, copy }) {
  const mostly = share === null || share >= 0.5;
  const pair = [button('Save as a new playlist', copy, { kind: mostly ? 'plain' : 'primary' }),
    button('Update that playlist', update, { kind: mostly ? 'primary' : 'plain' })];
  return mostly ? pair : pair.reverse();
}

/** The end of every save: what was made, with the way there as the strong button. */
export const finished = ({ title, detail, open: label, url, close }) => h('div', { class: 'sent' },
  h('span', { class: 'sent-mark' }, icon('check', 22)), h('div', {}, h('b', {}, title), h('small', {}, detail)),
  h('div', { class: 'sheet-actions' }, button('Done', close),
    button(label, () => { outside(url); close(); }, { kind: 'primary', glyph: 'open' })));

/** Offered when nothing changed: the app cannot see that a playlist was deleted on the website. */
export const deletedThere = (service, copy) => h('div', { class: 'sheet-actions' },
  h('span', { class: 'hint grow' }, 'Deleted it on ' + service + '?'), button('Save as a new playlist', copy));

/**
 * The songs that did not make it, each with what the service has instead. Nothing is swapped without a click.
 * `find(song)` gives choices as [{ title, detail, take }]; `take` adds one to the playlist that was just saved. When there are none,
 * `other(song, choose)` is shown, which may still offer a choice.
 */
export function missingSongs(songs, { find, other, saved = true }) {
  if (!songs.length) return null;
  let left = songs.length;
  const say = () => (!saved ? 'What could be used instead' : left ? plural(left, 'song is', 'songs are') + ' missing'
    : 'Every song has a place now'), head = h('h3', {}, say());
  let line = Promise.resolve(); // one search and one change at a time
  const rows = songs.map((song) => {
    const state = h('small', { class: 'hint' }, 'Looking for other versions'), choices = h('div', { class: 'choices' });
    const choose = (choice) => async () => {
      const all = [...document.querySelectorAll('.missing .choice')], lock = (on) => all.forEach((b) => { b.disabled = on; });
      lock(true); state.textContent = 'Adding'; choices.before(state);
      try {
        await choice.take();
        left--; saved = true; head.textContent = say();
        choices.replaceChildren(h('span', { class: 'state on' }, 'Added: ' + choice.title));
        state.remove();
      } catch (error) { state.textContent = error.message; } finally { lock(false); }
    };
    const row = h('li', {}, art(song), h('div', {}, h('b', {}, song.title), h('small', {}, song.artist), state, choices));
    line = line.then(async () => {
      if (!row.isConnected) return;
      const found = await find(song).catch(() => []);
      if (!found.length) { state.textContent = 'Nothing close was found.'; choices.append(other(song, (choice) => choose(choice)())); return;
        }
      state.remove();
      choices.append(...found.map((c) => h('button', { type: 'button', class: 'choice', title: 'Add ' + c.title, onClick: choose(c) },
        icon('plus', 16), h('span', {}, h('b', {}, c.title), h('small', {}, c.detail)))));
    });
    return row;
  });
  return h('div', { class: 'stack missing' }, head,
    h('p', { class: 'hint' }, 'Another version is only added when you choose it.'), h('ul', {}, rows));
}
