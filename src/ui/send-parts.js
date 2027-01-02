import { art } from './covers.js';
import { button, h, icon, link, plural } from './kit.js';

export function transferSteps(current, playlist) {
  return h('div', { class: 'transfer-guide' },
    h('b', {}, playlist.name + ' · ' + plural(playlist.tracks.length, 'song')),
    h('ol', { 'aria-label': 'Transfer progress' }, ['Connect', 'Review', 'Save', 'Results'].map((label, i) =>
      h('li', { 'aria-current': current === i ? 'step' : null }, label))));
}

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

/** The end of a save in words. Who can see it is only said when the service confirmed it. */
export function outcome(service, result, { have, total, to, who }) {
  const { name, privacy, wantedPrivacy, already, updated, continued, out, stay } = result;
  const seen = privacy === null ? service + ' did not confirm who can see it.' : privacy === wantedPrivacy ? who[privacy]
    : service + ' did not take over who can see it. You can change that there.';
  return { title: `“${name}” is ${already || updated ? 'up to date on' : 'on'} ${service}`, detail: [already && 'Nothing needed to change.',
    (have < total ? have + ' of ' : '') + plural(total, 'song') + ', saved to ' + to + '.', seen,
    continued && 'It finished the playlist that an earlier try began.', out.length && plural(out.length, 'song') + ' you took out there ' + (out.length > 1 ? 'stay' : 'stays') + ' out.',
    stay && plural(stay, 'song') + (stay > 1 ? ' stay' : ' stays') + ' on ' + service
      + ', because the app only takes out songs it added.'].filter(Boolean).join(' ') };
}

/** Somebody changed the playlist on the website. What to do with that is their choice. */
export function changedThere(service, { changes, url }, { keep, replace, copy }) {
  const { added, removed, moved, name, privacy, fixed, empty, loses } = changes, keeps = !fixed && !empty;
  const what = [added && plural(added, 'song') + ' added', removed && plural(removed, 'song') + ' removed', moved && 'a different order',
    name !== null && 'a new name, “' + name + '”',
    privacy && 'now ' + { private: 'private', public: 'public', unlisted: 'open to anyone with the link' }[privacy]].filter(Boolean);
  const choice = (label, text, run, kind) => h('div', { class: 'decision' }, h('span', { class: 'hint' }, text), button(label, run, { kind }));
  return [h('p', {}, link('This playlist', url), what.length ? ' was changed on ' + service + ' since the last save: ' + what.join(', ') + '.' : ' is on ' + service + '.'),
    h('div', { class: 'decisions' },
      fixed ? h('p', { class: 'hint' }, plural(fixed, 'song') + ' in it cannot be written back by an app, such as files from a computer, so an update cannot keep '
        + (fixed > 1 ? 'them.' : 'it.'))
        : empty ? h('p', { class: 'hint' }, 'If those changes were kept, no song would be left.')
          : choice('Keep those changes', 'Adds what is new here and leaves the changes alone.', keep, 'primary'),
      choice(what.length ? 'Replace them' : 'Replace it', (loses ? 'Removes ' + plural(loses, 'song') + ' that this app did not add there, and makes' : 'Makes')
        + ' it exactly like the playlist in this app.', replace),
      choice('Save as a new playlist', 'Leaves that one as it is.', copy, keeps ? undefined : 'primary'))];
}
/** It was looked for more than once. It is still remembered, because this may pass. */
export const goneThere = (error, { look, copy }) => [problem(error),
  h('div', { class: 'sheet-actions' }, button('Look again', look), copy && button('Save as a new playlist', copy, { kind: 'primary' }))];

/**
 * The songs that did not make it, each with what the service has instead. Nothing is swapped without a click.
 * `find(song)` gives choices as [{ title, detail, take }]; `take` adds one to the playlist that was just saved. When there are none,
 * `other(song, choose)` is shown, which may still offer a choice.
 */
export function missingSongs(songs, { find, other, saved = true, note }) {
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
      if (!find) { state.remove(); choices.append(other(song, (choice) => choose(choice)())); return; }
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
    h('p', { class: 'hint' }, find ? 'Another version is only added when you choose it.' : note), h('ul', {}, rows));
}
