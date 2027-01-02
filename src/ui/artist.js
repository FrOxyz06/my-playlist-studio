import { genreTitle } from '../core/portrait.js';
import { tellMore } from './artist-more.js';
import { backdrop } from './backdrop.js';
import { artistLink, face, strangerBy } from './face.js';
import { button, day, duration, fill, h, icon, iconButton, link, menu, number, plural, popover, toast } from './kit.js';
import { listen, seedOf, startWith, titleLink } from './make.js';
import { go } from './route.js';
import { ask, colorOf, setSummary } from './state.js';

const MONTH = { month: 'long', year: 'numeric' }, DATE = { day: 'numeric', month: 'long', year: 'numeric' };

/** One artist, told through this listener's own plays. */
export async function renderArtist(main, key) {
  const page = h('div', { class: 'artist-page', vars: { '--tone': colorOf(key) } });
  const a = await ask('artist', { key });
  if (main.dataset.view !== 'artist ' + key) return;
  fill(main, page);
  if (!a) return renderStranger(page, strangerBy(key));

  const genres = h('div', { class: 'genre-line' }), end = ending(a.name);
  drawGenres();
  fill(page,
    header(a, { facts: facts(a), credit: end.photo }, genres, [
      button('Make a playlist', () => startWith({ seeds: [{ type: 'artist', key, name: a.name }] }), { kind: 'primary' }),
      end.spotify,
      iconButton('More', 'more', (e) => more(e.currentTarget), { 'aria-haspopup': 'menu' }),
    ]),
    h('div', { class: 'page wide artist-body' + (a.top.length <= FEW ? ' stacked' : '') },
      h('section', {}, h('h2', {}, a.songs === 1 ? 'Your song' : 'Your songs'), a.top.length <= FEW ? fewSongs(a) : songs(a)),
      h('div', { class: 'artist-side' },
        a.top.length > ROOMY && a.left.length > 0 && h('section', {}, h('h2', {}, 'Not played lately'),
          h('ul', { class: 'rank unnumbered' },
          a.left.map((t) => h('li', {}, listen(t), h('div', {}, h('b', {}, t.title), h('small', {}, 'Last in ' + day(t.last, MONTH))))))),
        a.beside.length > 0 && h('section', {}, h('h2', {}, a.besideThem ? 'Often played with' : 'Others you play'),
          h('div', { class: a.top.length <= FEW ? 'people' : 'people few' }, a.beside.map((b) => artistLink(b)))))), end.node);
  tellMore(end.node, a, end);

  function drawGenres() {
    fill(genres, a.genres.map((g) => h('button', { type: 'button', class: 'button', onClick: () => go('genres', g.toLowerCase()) },
      genreTitle(g))),
      button(a.genres.length ? 'Edit genres' : 'Add a genre', (e) => edit(e.currentTarget), { kind: 'quiet', glyph: 'edit' }));
  }
  function edit(anchor) {
    const label = 'Genres for ' + a.name, input = h('input', {
      type: 'text', value: a.genres.join(', '), maxLength: 200, spellcheck: false, autocomplete: 'off', 'aria-label': label,
      onKeydown: (e) => { if (e.key === 'Enter') save(); },
    });
    const panel = popover(anchor, h('div', { class: 'options' },
      h('p', { class: 'hint' }, 'Separate genres with commas. Yours always win over the ones looked up. Leave it empty to use those again.'),
      input,
      h('div', { class: 'sheet-actions' }, button('Save', save, { kind: 'primary' }))), { label, home: () => genres.lastChild });
    input.focus();
    async function save() {
      const list = [...new Set(input.value.split(',').map((g) => g.trim().toLowerCase()).filter(Boolean))].slice(0, 8);
      setSummary(await ask('setGenres', { artist: a.name, list }));
      a.genres = (await ask('artist', { key })).genres;
      drawGenres();
      panel.hidePopover();
    }
  }
  function more(anchor) {
    const never = async (on) => setSummary(await ask('taste', { group: 'never', type: 'artists', key, name: a.name, on }));
    menu(anchor, [
      { label: 'Edit genres', glyph: 'edit', run: () => edit(genres.lastChild) },
      '-',
      { label: 'Never suggest ' + a.name, glyph: 'close',
        run: async () => {
          await never(true);
          toast(a.name + ' will not be suggested again. Change this in Settings.', { label: 'Undo', run: () => never(false) });
        } },
    ], { align: 'end', label: a.name });
  }
}

/** Someone from outside the history, met through a new or a shared song. */
function renderStranger(page, artist) {
  if (!artist) return fill(page, h('div', { class: 'page' },
    h('div', { class: 'empty' }, h('h2', {}, 'You have not played this artist'),
    h('p', {}, 'Artists get a page once they are in your listening history.'))));
  const { key, name, best } = artist, end = ending(name);
  fill(page, header(artist, { facts: 'Not in your listening history yet.', credit: end.photo }, null, [
    best ? button('Make a playlist from ' + best.title, () => startWith({ seeds: [seedOf(best)] }), { kind: 'primary' })
      : button('Make a playlist', () => startWith({ seeds: [{ type: 'artist', key, name }], newness: 1 }), { kind: 'primary' }),
    end.spotify]),
  best && h('div', { class: 'page wide artist-body' }, h('section', {}, h('h2', {}, 'The song that led here'),
    h('ul', { class: 'rank unnumbered', vars: { '--row': '120px' } },
      h('li', {}, listen(best), h('div', {}, h('b', {}, best.title), h('small', {}, name)))))), end.node);
  tellMore(end.node, artist, end);
}

/** The end of the page: what others know about the artist goes here, above one line that says where the pictures are from. */
function ending(name) {
  const photo = h('span'), source = h('span'), credit = h('p', { class: 'hint credit' }, photo, source);
  return { node: h('div', { class: 'page wide artist-more' }, credit), credit, photo, source, spotify: onSpotify(name) };
}
const onSpotify = (name) => h('a', { class: 'button', href: `https://open.spotify.com/search/${encodeURIComponent(name)}/artists`,
  target: '_blank', rel: 'noopener noreferrer' }, icon('open', 16), h('span', {}, 'Open in Spotify'));
function header(a, { facts: text, credit }, genres, actions) {
  const picture = face(a, { size: 'var(--portrait)', large: true, onPhoto: (photo) => {
    fill(credit, creditOf(photo));
    if (photo.source === 'spotify' && isWeb(photo.page)) frame.replaceChildren(h('a', { href: photo.page, target: '_blank',
      rel: 'noopener noreferrer', title: a.name + ' on Spotify', 'aria-label': a.name + ' on Spotify' }, picture));
  } }), frame = h('div', { class: 'portrait' }, picture);
  return h('header', { class: 'artist-head' }, backdrop(colorOf(a.key)),
    h('div', { class: 'artist-in' }, frame, h('div', {}, h('h1', {}, a.name), h('p', { class: 'artist-facts' }, text), genres,
      h('div', { class: 'actions' }, actions))),
    a.curve && history(a));
}
const isWeb = (url) => /^https:\/\//.test(url || '');
/** Who made the photo and under which licence, and that it was cropped, as free licences ask. */
function creditOf({ author, licence, licenceUrl, page, source }) {
  const web = (label, url) => (isWeb(url) ? link(label, url) : label);
  if (source === 'spotify') return ['Picture from ', web('Spotify', page), '.'];
  return ['Photo by ', web(author || 'an unnamed author', page), ', ', licence && [web(licence, licenceUrl), ', '],
    'from Wikimedia Commons, cropped.'];
}

function facts({ rank, plays, songs: count, first, last, peak, curve }) {
  if (plays === 1) return `You played one song, on ${day(first, DATE)}.`;
  const since = `${plural(plays, 'play')} of ${plural(count, 'song')} ` + 
    (last - first < 86400000 ? 'on ' + day(first, DATE) : 'since ' + day(first, MONTH));
  return [rank <= 20 && h('b', {}, `Number ${rank} in your history. `), since + '.',
    curve && ` You played ${count > 1 ? 'them' : 'it'} most in ${day(peak, MONTH)}.`];
}

// A short list must not leave the page empty: a few songs take the full width with more about each, some get bigger covers.
const FEW = 3, ROOMY = 5;
function fewSongs({ top }) {
  const fact = (value, label) => h('div', {}, h('b', { class: 'figures' }, value), h('small', {}, label)),
    short = { day: 'numeric', month: 'short', year: 'numeric' };
  return h('ol', { class: 'song-facts', vars: { '--row': [160, 128, 104][top.length - 1] + 'px' } },
    top.map((t) => h('li', {}, listen(t), h('h3', {}, titleLink(t)),
    fact(number(t.plays), t.plays === 1 ? 'play' : 'plays'), fact(duration(t.ms), 'of listening'),
      fact(day(t.first, short), 'first played'), fact(day(t.last, short), 'last played'))));
}
function songs({ top }) {
  const roomy = top.length <= ROOMY;
  return h('ol', { class: 'rank plays' + (roomy ? ' roomy' : ''), vars: roomy ? { '--row': top.length === 4 ? '84px' : '66px' } : {} },
    top.map((t, i) => h('li', { vars: { '--share': (100 * t.plays) / top[0].plays + '%' } },
    h('span', { class: 'figures' }, i + 1), listen(t),
    h('div', {}, h('b', {}, t.title), roomy && h('small', {}, 'Last played on ' + day(t.last, DATE)), h('span', { class: 'bar' })),
    h('span', { class: 'figures' }, roomy ? plural(t.plays, 'play') : number(t.plays)))));
}

/** Their place in this history, from its first play to its last, along the foot of the header. */
function history({ curve: { start, end, values }, name }) {
  const NS = 'http://www.w3.org/2000/svg', svg = document.createElementNS(NS, 'svg'), path = document.createElementNS(NS, 'path');
  const smooth = values.map((v, i) => ((values[i - 1] ?? v) + 2 * v + (values[i + 1] ?? v)) / 4), top = Math.max(...smooth, 1);
  const points = smooth.map((v, i) => [(i / (values.length - 1)) * 1000, 100 - (v / top) * 94]);
  const line = points.slice(1).map(([x, y], i) => {
    const [fromX, fromY] = points[i], middle = (fromX + x) / 2;
    return `C${middle} ${fromY} ${middle} ${y} ${x} ${y}`;
  });
  svg.setAttribute('viewBox', '0 0 1000 100'); svg.setAttribute('preserveAspectRatio', 'none');
  path.setAttribute('d', `M0 100V${points[0][1]}${line.join('')}V100Z`);
  svg.append(path);
  const label = (t) => day(t, { month: 'short', year: 'numeric' });
  return h('div', { class: 'artist-curve', role: 'img',
    'aria-label': `How often you played ${name}, from ${label(start)} to ${label(end)}` }, svg,
    h('p', { class: 'figures', 'aria-hidden': 'true' }, h('span', {}, label(start)), h('span', {}, 'How often you played them'),
      h('span', {}, label(end))));
}
