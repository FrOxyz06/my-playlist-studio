import { insist, loadPicture, place, whenSeen } from './covers.js';
import { artistLink, visit } from './face.js';
import { button, fill, h, icon, link, plural } from './kit.js';
import { arriving, createQueue, LATE } from './queue.js';
import { ask, colorOf, desktop, lookupsReady, online } from './state.js';

/* What others know about an artist: albums, similar artists, a short text and links. It takes seconds to arrive, or never comes. */

const ORDER = ['albums', 'similar', 'about'];
const ROW = 6; // albums before "Show all"
const PEOPLE = 8;
const SLOW = 8000; // then the page looks finished, and says what it still looks for. A service may rest for minutes
const PATIENCE = 3 * 60000, REST = 30; // how long to go on asking while the page stays open, and seconds to wait after a failure
const covers = createQueue(2); // a line of their own: these are the slowest pictures, and must not hold up the songs
const known = new Map(); // answers of this session, so coming Back finds the page as it was left

/**
 * Fills `node`, the end of an artist's page, part by part as answers arrive. The page is complete without it, so nothing is said when
 * nothing is found. `spotify` is the page's button for Spotify, which leads to the artist once their address there is known. `credit`
 * is the last line of the page, and `source` its place for where the covers are from.
 */
export async function tellMore(node, { key, name, id, best, top }, { spotify, credit, source }) {
  if (!online.agreed()) return;
  const shown = {}, slots = {}, here = () => node.isConnected && online.agreed();
  let data = known.get(key);
  // The text often arrives before the rest. Places kept free give every artist's page the same order.
  for (const part of ['albums', 'similar']) if (!data || data.pending.includes(part)) node.insertBefore(slots[part] = toCome(part), credit);
  if (data) draw();
  setTimeout(() => { for (const part of Object.keys(slots)) say(part, 'Still looking. This can take a minute or two.'); }, SLOW);
  const end = Date.now() + PATIENCE;
  for (let i = 0; Date.now() < end && (!data || data.again); i++) {
    if (i) await new Promise((r) => setTimeout(r, (data?.again || REST) * 1000));
    await lookupsReady();
    if (!here()) return;
    const answer = await ask('aboutArtist', { name, id, titles: best && !top ? [best.title] : [] }).catch(() => undefined);
    if (!here()) return;
    if (answer === null) break; // nobody can tell who is meant
    if (!answer) continue;
    known.set(key, data = answer);
    draw();
  }
  for (const part of Object.keys(slots)) release(part, 'No answer this time. Open the page again later.');

  /** Is a part below this place in sight, which would move if the place changed its size? */
  function holds(slot) {
    let below = slot.nextElementSibling;
    while (below?.matches('.to-come')) below = below.nextElementSibling;
    return !!below && below !== credit && below.getBoundingClientRect().top < innerHeight && slot.getBoundingClientRect().bottom > 0;
  }
  /** Words instead of empty pictures, in as much room as they need, unless that would move something in sight. */
  function say(part, ...text) {
    const slot = slots[part];
    slot.style.minHeight = holds(slot) ? slot.offsetHeight + 'px' : '';
    slot.lastChild.replaceWith(h('p', { class: 'hint' }, text));
    slot.classList.add('small');
  }
  /** A place nothing came for goes, unless that would move what someone is reading below it. */
  function release(part, text = 'None found.') {
    if (holds(slots[part])) say(part, text); else slots[part].remove();
    delete slots[part];
  }
  function draw() {
    const ready = { ...data, about: data.about || (!data.pending.includes('about') && elsewhere(data).length > 0) };
    for (const part of ORDER) if (ready[part] && !shown[part]) add(part, { albums, similar, about }[part](data, name, key));
    for (const part of Object.keys(slots)) if (!data.pending.includes(part)) release(part);
    if (shown.albums) shown.albums.update(data.albums, shown.albums.getBoundingClientRect().top > innerHeight);
    const address = data.links?.find((l) => l.kind === 'spotify')?.url;
    if (address) spotify.href = address;
    if (data.links && shown.about) shown.about.querySelector('.artist-links').replaceChildren(...elsewhere(data));
  }
  /** In its usual place if that is still below the window, otherwise at the end: what someone is looking at never moves. */
  function add(part, section) {
    if (part === 'albums') source.textContent = ' Album covers from Spotify and the Cover Art Archive.';
    shown[part] = section;
    const slot = slots[part];
    if (slot) {
      delete slots[part];
      if (slot.matches('.small') && holds(slot)) { // it would push away what is being read, so that is left to the reader
        return slot.lastChild.replaceWith(button('Show what was found', () => slot.replaceWith(section)));
      }
      if (slot.getBoundingClientRect().top < innerHeight) section.style.minHeight = slot.offsetHeight + 'px';
      return slot.replaceWith(section);
    }
    const next = ORDER.slice(ORDER.indexOf(part) + 1).map((p) => shown[p]).find(Boolean);
    node.insertBefore(section, next?.getBoundingClientRect().top > innerHeight ? next : credit);
  }
}
/** The place of a part that is still being looked for, as large as that part will be. */
function toCome(part) {
  const box = part === 'albums' ? ['albums', ROW, 'album', 'art'] : ['people alike', online.photos() ? PEOPLE : 0, 'person', 'face'];
  const [list, n, item, picture] = box, one = () => h('div', { class: item }, h('span', { class: picture + ' waiting' }), h('b', {}, '\u00a0'), h('small', {}, '\u00a0'));
  return h('section', { class: 'to-come', 'aria-busy': 'true' },
    part === 'albums' ? h('div', { class: 'shelf-head' }, h('h2', {}, 'Albums')) : h('h2', {}, 'Similar artists'),
    h('div', { class: list, 'aria-hidden': 'true', vars: { '--n': n || 1 } }, Array.from({ length: n }, one)));
}

const ENOUGH = 3; // studio albums that make a row by themselves
/**
 * One row of studio albums and what they play, and everything else behind "Show all". With few of those, the rest fills the row.
 * A quick list comes first, the complete one later. What is in sight by then stays where it is, and the rest waits behind "Show all".
 */
export function albums({ albums: list }, name, key) {
  let row = [], open = false;
  const nodes = new Map(), grid = h('div', {}), title = h('h2'), all = button('', () => {
    const next = row.length;
    all.hidden = open = true;
    row = list;
    draw();
    grid.children[next].focus();
  }, { kind: 'quiet' });
  const section = h('section', {}, h('div', { class: 'shelf-head' }, title, all), grid);
  section.update = (now, unseen) => {
    if (!now || open) return; // once unfolded, it stays as it is
    list = unseen ? now : [...row, ...now.filter((a) => !row.some((b) => b.id === a.id))];
    if (unseen) choose();
    draw();
  };
  choose();
  draw();
  return section;

  function choose() {
    const own = list.filter((a) => !a.other);
    row = (own.length < ENOUGH ? list : own).slice(0, ROW);
  }

  function draw() {
    grid.className = row.length < 4 ? 'albums few' : 'albums';
    grid.style.setProperty('--n', Math.min(row.length, ROW));
    title.textContent = row[0].kind === 'EP' ? 'EPs' : 'Albums';
    all.hidden = list.length <= row.length;
    all.lastChild.textContent = 'Show all ' + list.length;
    const wanted = row.map(nodeOf);
    if (wanted.length !== grid.children.length || wanted.some((node, i) => node !== grid.children[i])) fill(grid, wanted);
  }
  function nodeOf(a) { if (!nodes.has(a.id)) nodes.set(a.id, album(a)); return nodes.get(a.id); }
  function album({ id, title: called, year, image }) {
    const cover = h('span', { class: 'art waiting', 'aria-hidden': 'true', vars: { '--c': colorOf(key) } }), wanted = () => cover.isConnected;
    whenSeen(cover, async () => {
      // Those seen without "Show all" go first, also when they come back into the line.
      const ahead = list.slice(0, ROW).some((a) => a.id === id) ? 1 : 0;
      const found = await insist(wanted, async () => {
        const cover = await arriving(covers, loadPicture(image), { wanted, ahead });
        return cover === LATE ? null : cover;
      });
      cover.classList.remove('waiting');
      if (found) place(cover, found);
    });
    return h('a', { class: 'album', href: `https://open.spotify.com/search/${encodeURIComponent(name + ' ' + called)}/albums`,
      target: '_blank', rel: 'noopener noreferrer', title: `Find ${called} on Spotify` }, cover,
    h('span', {}, h('b', {}, called), year && h('small', { class: 'figures' }, year)));
  }
}

function similar({ similar: list }) {
  const people = list.slice(0, PEOPLE);
  return h('section', {}, h('h2', {}, 'Similar artists'), online.photos()
    ? h('div', { class: 'people alike', vars: { '--n': people.length } }, people.map((a) => artistLink(a, { detail: !a.new && plural(a.plays, 'play') })))
    : h('div', { class: 'genre-tags' }, list.map((a) => button(a.name, () => visit(a))))); // without photos, most would be empty squares
}

function about({ about: text }, name) {
  return h('section', {}, h('h2', {}, text ? 'About ' + name : name + ' elsewhere'), h('div', { class: 'artist-about' },
    text && h('div', {}, h('p', {}, text.text), h('p', { class: 'hint' }, 'From ', link(text.source, text.page), text.shortened && ', shortened', '. ',
      link(text.licence, text.licenceUrl))),
    h('div', { class: 'artist-links' })));
}
/** Their other pages. Spotify is a button of the page already. A website may be anyone's, so its label says where it leads. */
const elsewhere = ({ about: text, links }) => (links || []).filter((l) => !['spotify', text && 'wikipedia'].includes(l.kind))
  .map((l) => h('a', { class: 'button', href: l.url, target: '_blank', rel: 'noopener noreferrer',
    ...(desktop && l.kind === 'website' && { onClick: (e) => { e.preventDefault(); desktop.openWebsite(l.url); } }) },
  icon('open', 16), h('span', {}, l.label)));
