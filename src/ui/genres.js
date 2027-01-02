import { genreTitle } from '../core/portrait.js';
import { fold } from '../core/text.js';
import { backdrop, waves } from './backdrop.js';
import { mosaics, once } from './covers.js';
import { artistLink, artistName } from './face.js';
import { button, download, empty, fill, h, icon, iconButton, keepFocus, menu, number, pickFile, plural, toast } from './kit.js';
import { askOnline, enrich, genreProgress } from './lookups.js';
import { listen, startWith, titleLink } from './make.js';
import { go, gone, refresh } from './route.js';
import { ask, bus, colorOf, online, setSummary, state } from './state.js';

const PAGE = 48;
const SETTLE = 1000; // answers that arrive together are drawn together
const percent = (share) => (share < 0.01 ? 'Under 1%' : Math.round(share * 100) + '%');
const make = (name) => startWith({ seeds: [{ type: 'genre', name }] });
let follow = null; // hears how far a search for genres is, for the page on screen only
let view = null; // what was searched for and how much was unfolded, so Back finds the page as it was left

/** Artists and genres: the genres that describe this listener as rows of the people in them, then every artist. `name` opens one genre. */
export async function renderGenres(main, name, returning) {
  if (name) return renderGenre(main, name);
  if (!returning) view = { query: '', gaps: false, shown: PAGE };
  let artists = [], shown = null, drawing = false, again = false;
  const status = h('div', { class: 'genre-status', role: 'status' }), leads = h('div', {}), more = h('div', {}),
    list = h('div', { class: 'people many' }), foot = h('div', {}), count = h('span', { class: 'hint figures', role: 'status' });
  const canLook = !state.summary.sample, people = new Map(); // one node per artist, so pictures stay when answers arrive
  const filter = h('input', { type: 'search', value: view.query, placeholder: 'Find an artist or genre',
    'aria-label': 'Find an artist or genre', autocomplete: 'off',
    onInput: () => { view.query = filter.value; view.shown = PAGE; draw(); } });
  const only = button('', () => { view.gaps = !view.gaps; view.shown = PAGE; draw(); });
  const page = h('div', { class: 'page wide genre-page' },
    h('div', { class: 'page-head' }, h('h1', {}, 'Artists and genres'),
      iconButton('Genre files and lookups', 'more', (e) => files(e.currentTarget), { 'aria-haspopup': 'menu' })), status, leads, more,
    h('section', {}, h('div', { class: 'list-tools' }, h('h2', {}, 'Every artist'), filter, only, count), list, foot));
  await read();
  if (main.dataset.view !== 'genres ') return;
  fill(main, page);
  progress({ detail: genreProgress() });
  bus.removeEventListener('genres', follow);
  bus.addEventListener('genres', follow = progress);

  /** Asks again what is known and changes only what is different, so nobody loses their place while answers arrive. */
  async function read() {
    const [map, all] = await Promise.all([ask('genreMap'), ask('artists')]);
    const searching = !!genreProgress() && !genreProgress().ended, now = JSON.stringify([map, !map.leading.length && searching]);
    artists = all;
    if (now !== shown) keepFocus(() => leads, () => {
      shown = now;
      fill(leads, map.leading.length ? rows(main, map.leading) : searching
        ? empty('Finding your genres', 'They appear here as they are found.')
        : empty('No genres yet', 'Look them up for the artists you play, or add your own on an artist’s page.',
          canLook && button('Look up genres', look, { kind: 'primary' })));
      fill(more, map.others.length > 0 && h('section', {}, h('h2', {}, 'More genres'),
        h('div', { class: 'genre-tags' }, map.others.map((g) =>
        h('button', { type: 'button', class: 'button', onClick: () => go('genres', g) }, genreTitle(g))))));
    });
    draw();
  }
  function draw() {
    const words = fold(view.query.trim()), has = (text) => fold(text).includes(words),
      gaps = artists.filter((a) => !a.genres.length).length;
    view.gaps &&= gaps > 0;
    only.hidden = !gaps;
    only.lastChild.textContent = plural(gaps, 'artist') + ' without a genre';
    only.setAttribute('aria-pressed', String(view.gaps));
    const found = artists.filter((a) => (!view.gaps || !a.genres.length) && (!words || has(a.name) || a.genres.some(has)));
    count.textContent = plural(found.length, 'artist');
    const nodes = found.slice(0, view.shown).map((a) => {
      const node = people.get(a.key) || artistLink(a, { detail: ' ' });
      people.set(a.key, node);
      node.lastChild.textContent = a.main ? genreTitle(a.main) : 'No genre yet';
      return node;
    });
    // Someone filtered out before their picture came starts again when they return.
    for (const [key, node] of people) if (!nodes.includes(node) && !node.querySelector('.filled')) people.delete(key);
    if (nodes.length !== list.children.length || nodes.some((n, i) => n !== list.children[i])) fill(list, nodes);
    fill(foot, found.length > view.shown && button('Show more', () => { view.shown += PAGE; draw(); }),
      !found.length && h('p', { class: 'hint' }, words ? `No artist or genre matches “${view.query.trim()}”.` : 'Every artist has a genre.'));
  }
  /** Follows a search for genres: how far it is, what it brought so far, and whether something could not be reached. */
  async function progress({ detail }) {
    if (!page.isConnected) return bus.removeEventListener('genres', progress);
    const asked = detail && detail.done + (detail.failed || 0); // `done` counts answers only
    if (!detail) fill(status);
    else if (!detail.ended) fill(status, h('p', { class: 'hint' }, 'Finding genres' + (detail.total ? `: ${number(asked)} of ${number(detail.total)}` : '')),
      h('progress', { max: detail.total || 1, ...(detail.total && { value: asked }), 'aria-label': 'Finding genres' }));
    else if (detail.failed) fill(status, h('p', { class: 'note' }, icon('alert'),
      h('span', {}, 'The music databases could not be reached for some artists.'), button('Try again', look)));
    if (drawing) { again = true; return; }
    drawing = true;
    do { again = false; await read(); await new Promise((r) => setTimeout(r, SETTLE)); } while (again && page.isConnected);
    drawing = false;
  }
  async function look() {
    if (!online.on()) return askOnline(look);
    const before = artists.filter((a) => a.genres.length).length;
    await enrich();
    if (genreProgress()?.failed) return; // the page says so, with a way to try again
    const added = (await ask('artists')).filter((a) => a.genres.length).length - before;
    toast(added > 0 ? 'Found genres for ' + plural(added, 'more artist', 'more artists') + '.'
      : 'No more genres were found. You can add your own on an artist’s page.');
  }
  function files(anchor) {
    menu(anchor, [
      canLook && { label: 'Look up missing genres', glyph: 'search', run: look },
      { label: 'Import genres', glyph: 'upload', run: load },
      { label: 'Export genres', glyph: 'file', run: save },
    ], { align: 'end', label: 'Genres' });
  }
}

const PLACES = [[1600, 8], [1360, 7], [1200, 6], [0, 5]]; // how many people a row holds, by the width of the page
const LINES = 3; // songs under each other
const LONG = 12; // artists on a genre's page before the songs go above them, so no half of it is empty
const FEW = 4; // so few people of one genre get large pictures

/** A row for each leading genre. How a row is filled depends on its width, so it is drawn again when that changes. */
function rows(main, leading) {
  const list = h('ul', { class: 'genre-rows' }), wanted = () => PLACES.find(([width]) => main.clientWidth >= width)[1];
  let places = 0;
  const draw = () => {
    if (places === wanted()) return;
    places = wanted();
    fill(list, leading.map((g, i) => row(g, i + 1, places)));
  };
  draw();
  const observer = new ResizeObserver(() => (list.isConnected ? draw() : observer.disconnect()));
  observer.observe(main);
  return list;
}
/** One genre: its name and share on waves of its own colour, then the people in it at a size that counts. Few people leave room for a list of their songs. */
function row(g, place, places) {
  const people = g.artists.slice(0, places), free = places - people.length, isNew = once();
  return h('li', { class: 'genre-row', vars: { '--tone': colorOf(people[0].key) } },
    h('div', { class: 'genre-about' }, waves(place), h('h2', {},
      h('button', { type: 'button', onClick: () => go('genres', g.name) }, genreTitle(g.name))),
      h('p', { class: 'hint' }, `${percent(g.share)} of your plays, ${plural(g.count, 'artist')}`),
      button('Make a playlist', () => make(g.name), { 'aria-label': 'Make a playlist of ' + genreTitle(g.name) })),
    // One free place is no room for a list, so the people share it.
    h('div', { class: 'genre-people', vars: { '--places': free > 1 ? places : people.length, '--from': people.length + 1 } },
      people.map((a) => artistLink(a, { detail: plural(a.plays, 'play'), isNew })), free > 1 && songList(g.songs, Math.floor(free / 2))));
}
/** Songs as lines of text, so they are not taken for artists: as many as fill whole columns. */
function songList(songs, room) {
  let columns = 1, lines = 1;
  for (let c = 1; c <= room; c++) {
    const l = Math.min(LINES, Math.floor(songs.length / c));
    if (c * l >= columns * lines) [columns, lines] = [c, l];
  }
  const shown = songs.slice(0, columns * lines).sort((a, b) => b.plays - a.plays), top = shown[0].plays;
  return h('ul', { class: 'genre-songs', vars: { '--columns': columns } }, shown.map((t) =>
    h('li', { vars: { '--share': (100 * t.plays) / top + '%' } }, h('b', {}, titleLink(t)),
      h('span', { class: 'figures' }, number(t.plays)),
      h('small', {}, artistName(t)), h('span', { class: 'bar' }))));
}

async function renderGenre(main, name) {
  const g = await ask('genre', { name });
  if (main.dataset.view !== 'genres ' + name) return;
  if (!g) return gone('genres');
  const own = g.artists.slice(0, g.main), also = g.artists.slice(g.main), filed = (own.length ? number(also.length) + ' also' : plural(also.length, 'artist')) + ' filed under it';
  const group = (title, artists) => artists.length > 0 && h('section', {}, h('h2', {}, title), h('div', { class: 'people ' + (artists.length <= FEW ? 'large' : 'many') },
    artists.map((a) => artistLink(a, { detail: plural(a.plays, 'play') }))));
  const long = g.artists.length > LONG, half = Math.ceil(g.songs.length / 2);
  const songs = h('section', {}, h('h2', {}, 'Most played songs'), h('ol', { class: 'rank', vars: { '--half': half } }, g.songs.map((t, i) => h('li', {},
    h('span', { class: 'figures' }, i + 1), listen(t), h('div', {}, h('b', {}, t.title), h('small', {}, artistName(t))),
    h('span', { class: 'figures' }, number(t.plays))))));
  fill(main, h('div', { class: 'genre-page', vars: { '--tone': colorOf(g.artists[0].key) } },
    h('header', { class: 'genre-head' }, backdrop(colorOf(g.artists[0].key)),
      h('div', { class: 'genre-in' }, g.songs.length > 3 && mosaics([g.songs]), h('div', {}, h('h1', {}, genreTitle(name)), h('p', {},
        `${percent(g.share)} of what you play: ${[own.length && plural(own.length, 'artist'), also.length && filed].filter(Boolean).join(', and ')}`),
        h('div', { class: 'actions' }, button('Make a playlist', () => make(name), { kind: 'primary' }),
          button('All genres', () => go('genres')))))),
    h('div', { class: 'page wide artist-body' + (long ? ' stacked' : '') }, long && songs,
      h('div', { class: 'groups' }, group('Artists', own), group((own.length ? 'Also filed under ' : 'Filed under ') + genreTitle(name), also)),
      !long && songs)));
}

async function save() {
  try { download('My genres', '.json', await ask('exportGenres'), 'application/json'); } catch (error) { toast(error.message); }
}
async function load() {
  const [file] = await pickFile('.json');
  if (!file) return;
  try {
    const result = await ask('importGenres', { text: await file.text() });
    setSummary(result);
    toast('Added genres for ' + plural(result.read, 'artist') + '.');
    refresh();
  } catch (error) { toast(error.message); }
}
