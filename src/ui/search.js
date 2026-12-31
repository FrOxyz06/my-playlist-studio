import { genreTitle } from '../core/portrait.js';
import { tellApart } from '../core/shelf.js';
import { inOrder } from './answers.js';
import { importHistory, openShared, shortcuts, switchTheme } from './app.js';
import { art, playlistArt } from './covers.js';
import { face, visit } from './face.js';
import { h, icon, plural } from './kit.js';
import { everywhere, songItem, startWith } from './make.js';
import { go } from './route.js';
import { ask, state } from './state.js';

/* Ctrl K: songs, artists, genres, kept playlists and everything the app can do, in one list. */

/** `also` holds other words someone may type for it. */
const PAGES = [
  { title: 'Home', glyph: 'home', keys: 'Ctrl 1', also: 'start today', run: () => go('home') },
  { title: 'Make a new playlist', glyph: 'make', keys: 'Ctrl 2', also: 'create editor mix', run: () => startWith({}) },
  { title: 'Artists and genres', glyph: 'artist', keys: 'Ctrl 3', also: 'bands styles', run: () => go('genres') },
  { title: 'Your listening', glyph: 'listening', keys: 'Ctrl 4', also: 'stats statistics top history chart time', run: () => go('listening') },
  { title: 'Settings', glyph: 'settings', keys: 'Ctrl ,', also: 'options preferences', run: () => go('settings') },
];
const COMMANDS = [
  { title: 'Import history', glyph: 'upload', also: 'add file zip json spotify data', run: () => importHistory() },
  { title: 'Open a shared playlist', glyph: 'file', also: 'friend file', run: () => openShared() },
  { title: 'Blend with a friend', glyph: 'friend', also: 'taste card together', run: () => openShared() },
  { title: 'Spotify and YouTube accounts', glyph: 'send', also: 'connect sign in out login disconnect', run: () => go('settings', 'accounts') },
  { title: 'Online lookups and artist photos', glyph: 'image', also: 'covers pictures internet offline privacy last.fm',
    run: () => go('settings', 'lookups') },
  { title: 'Songs and artists you never want', glyph: 'close', also: 'taste muted hidden blocked never suggest', run: () => go('settings', 'taste') },
  { title: 'Switch between light and dark', glyph: 'moon', also: 'theme appearance mode color', run: () => switchTheme() },
  { title: 'Delete everything', glyph: 'alert', also: 'remove history reset clear', run: () => go('settings', 'delete') },
  { title: 'Keyboard shortcuts', glyph: 'more', also: 'keys help', run: () => shortcuts() },
];
const KEPT = 3; // kept playlists on show before anything is typed

export function openSearch({ title = 'Search', songsOnly = false, pick = null, query: first = '' } = {}) {
  for (const old of document.querySelectorAll('.palette')) { old.close(); old.remove(); }
  const input = h('input', {
    type: 'text', role: 'combobox', 'aria-expanded': 'true', 'aria-controls': 'palette-list', 'aria-label': title, value: first,
    placeholder: songsOnly ? 'Find any song' : 'Search songs, artists and commands', autocomplete: 'off', spellcheck: false,
  });
  const list = h('div', { class: 'palette-list', id: 'palette-list', role: 'listbox', 'aria-label': 'Results' });
  const dialog = h('dialog', { class: 'palette', 'aria-label': title }, h('div', { class: 'palette-field' }, icon('search'), input), list);
  let items = [], active = 0, run = 0, wanted = false; // `wanted`: Enter was pressed while better answers may be on their way

  const mark = (n) => {
    active = n;
    input.removeAttribute('aria-activedescendant');
    [...list.querySelectorAll('.result')].forEach((node, i) => {
      node.setAttribute('aria-selected', String(i === n));
      if (i !== n) return;
      node.scrollIntoView({ block: 'nearest' });
      input.setAttribute('aria-activedescendant', node.id);
    });
  };
  const choose = (item) => { dialog.close(); item.run(); };

  async function show() {
    wanted = false;
    const mine = ++run, query = input.value.trim(), late = () => mine !== run || !dialog.open;
    const found = query && state.summary.ready ? await ask('search', { query }) : { songs: [], artists: [], genres: [] };
    if (mine !== run) return;
    const again = () => openSearch({ title, songsOnly, pick, query: input.value.trim() });
    const more = everywhere(query, found.songs, late, again);
    draw(query, found, ['', more.offer ? [more.offer] : []], more.waiting || more.hint, !!more.offer);
    mark(more.waiting && (!items.length || items[0].near) ? -1 : items.length ? 0 : -1); // a guess is not marked before the rest is here
    const { found: others, problem } = await more.result;
    if (mine !== run || !more.waiting) return;
    const chosen = items[active]; // what is marked stays marked where it lands, so Enter never takes something else
    draw(query, found, [more.title, others.map((t) => songResult(t, () => (songsOnly ? pick(t) : from(songItem(t).seed))))], problem);
    const same = (x) => chosen && ['title', 'detail', 'glyph'].every((k) => x[k] === chosen[k]);
    mark(items.length ? Math.max(0, items.findIndex(same)) : -1);
    if (wanted && items[0]) choose(items[0]);
  }
  function draw(query, found, outside, message, isOffer = false) {
    const groups = songsOnly ? placed(query, [['', found.songs.map((t) => songResult(t, () => pick(t)))]], outside, isOffer)
      : everything(query, found, outside, isOffer);
    items = groups.flatMap(([, group]) => group);
    let n = 0;
    list.replaceChildren(...groups.filter(([, group]) => group.length).flatMap(([name, group]) =>
      [name && h('h3', { role: 'presentation' }, name), ...group.map((item) => result(item, 'palette-' + n++, choose))]).filter(Boolean));
    const said = message || (!items.length && query && `Nothing matches “${query}”.`);
    if (said) list.append(h('p', { class: 'result hint', role: 'option', 'aria-disabled': 'true' }, said));
  }

  input.addEventListener('input', show);
  dialog.addEventListener('keydown', (e) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (step && items.length) { e.preventDefault(); mark(active < 0 && step < 0 ? items.length - 1 : (active + step + items.length) % items.length); }
    if (e.key === 'Enter') { e.preventDefault(); if (items[active]) choose(items[active]); else wanted = true; }
  });
  dialog.addEventListener('mousedown', (e) => { if (e.target === dialog) dialog.close(); });
  dialog.addEventListener('close', () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
  input.focus();
  show();
}

const from = (seed) => startWith({ seeds: [seed] });
const songResult = (t, run) => ({ title: t.title, detail: t.onAlbum ? `${t.artist}, ${t.album}` : t.artist, plays: t.plays, near: t.near, famous: t.famous, picture: () => art(t, { wait: 400 }), run });
const result = (item, id, choose) => h('div', { class: 'result', role: 'option', id, onClick: () => choose(item) },
  item.picture?.() || icon(item.glyph), h('span', {}, h('b', {}, item.title), item.detail && h('small', {}, item.detail)),
  item.plays ? h('em', { class: 'figures' }, plural(item.plays, 'play')) : item.keys ? h('kbd', {}, item.keys) : h('span', {}));

/**
 * The groups of what was found, and what a music service has, see answers.js. An offer to look online stays below everything found.
 */
function placed(query, groups, outside, isOffer) {
  const exact = groups.map(([name, items]) => [name, items.filter((x) => !x.near)]);
  const near = groups.flatMap(([, items]) => items.filter((x) => x.near));
  return [...exact, ...(isOffer ? [...inOrder(query, ['', near]), outside] : inOrder(query, ['', near], outside))];
}
/** Everything that matches, in groups. A command someone is clearly typing the name of comes before the music. */
function everything(query, { songs, artists, genres }, outside, isOffer) {
  const typed = query.toLowerCase().split(/\s+/).filter(Boolean);
  const fits = (text) => { const words = text.toLowerCase().split(/\s+/); return typed.every((t) => words.some((w) => w.startsWith(t))); };
  const todo = [...PAGES, ...COMMANDS].filter((c) => fits(c.title + ' ' + c.also));
  const named = query.length > 2 && todo.some((c) => c.title.toLowerCase().startsWith(query.toLowerCase()));
  const about = tellApart(state.playlists), kept = state.playlists.filter((p) => fits(p.name)).slice(0, query ? 5 : KEPT).map((p) => (
    { title: p.name, detail: about.get(p.id), picture: () => playlistArt(p.tracks), run: () => go('playlist', p.id) }));
  if (!query) return [['Go to', PAGES], ['Kept playlists', kept], ['Do', COMMANDS]];
  const actions = ['Commands', todo];
  return [
    ...(named ? [actions] : []),
    ...placed(query, [['Artists', artists.map((a) => ({ title: a.name, detail: 'Artist', plays: a.plays, near: a.near, picture: () => face(a), run: () => visit(a) }))],
    ['Genres', genres.map((g) => ({ title: genreTitle(g), detail: 'Genre', glyph: 'tag', run: () => go('genres', g) }))],
    ['Make a playlist from', [
      ...artists.filter((a) => !a.near).slice(0, 2).map((a) => (
        { title: a.name, detail: 'Artist', glyph: 'make', run: () => from({ type: 'artist', key: a.key, name: a.name }) })),
      ...songs.slice(0, 6).map((t) => songResult(t, () => from(songItem(t).seed))),
      ...genres.map((g) => ({ title: genreTitle(g), detail: 'Genre', glyph: 'make', run: () => from({ type: 'genre', name: g }) }))]]], outside, isOffer),
    ['Kept playlists', kept],
    ...(named ? [] : [actions]),
  ];
}
