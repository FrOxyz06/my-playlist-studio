import { insist, loadImage, place, whenSeen } from './covers.js';
import { artistLink, visit } from './face.js';
import { button, h, icon, link, plural } from './kit.js';
import { createQueue } from './queue.js';
import { ask, colorOf, lookupsReady, online } from './state.js';

/* What others know about an artist: albums, similar artists, a short text and links. It takes seconds to arrive, or never comes. */

const ORDER = ['albums', 'similar', 'about'];
const ROW = 6; // albums before "Show all"
const PEOPLE = 8;
const TRIES = 15, REST = 30; // questions while the page stays open, and seconds to wait after one that failed
const covers = createQueue(2); // a line of their own: these are the slowest pictures, and must not hold up the songs
const known = new Map(); // answers of this session, so coming Back finds the page as it was left

/**
 * Fills `node`, the end of an artist's page, part by part as answers arrive. The page is complete without it, so nothing is said when
 * nothing is found. `spotify` is the page's button for Spotify, which leads to the artist once their address there is known. `credit`
 * is the last line of the page, and `source` its place for where the covers are from.
 */
export async function tellMore(node, { key, name, id, best, top }, { spotify, credit, source }) {
  if (!online.agreed()) return;
  const shown = {}, here = () => node.isConnected && online.agreed();
  let data = known.get(key);
  if (data) draw();
  for (let i = 0; i < TRIES && (!data || data.again); i++) {
    if (i) await new Promise((r) => setTimeout(r, (data?.again || REST) * 1000));
    await lookupsReady();
    if (!here()) return;
    const answer = await ask('aboutArtist', { name, id, titles: best && !top ? [best.title] : [] }).catch(() => undefined);
    if (!here() || answer === null) return; // they left, or nobody can tell who is meant
    if (!answer) continue;
    known.set(key, data = answer);
    draw();
  }

  function draw() {
    const ready = { ...data, about: data.about || (!data.pending.includes('about') && elsewhere(data).length > 0) };
    for (const part of ORDER) if (ready[part] && !shown[part]) add(part, { albums, similar, about }[part](data, name, key));
    const address = data.links?.find((l) => l.kind === 'spotify')?.url;
    if (address) spotify.href = address;
    if (data.links && shown.about) shown.about.querySelector('.artist-links').replaceChildren(...elsewhere(data));
  }
  /** In its usual place if that is still below the window, otherwise at the end: what someone is looking at never moves. */
  function add(part, section) {
    const next = ORDER.slice(ORDER.indexOf(part) + 1).map((p) => shown[p]).find(Boolean);
    node.insertBefore(section, next?.getBoundingClientRect().top > innerHeight ? next : credit);
    if (part === 'albums') source.textContent = ' Album covers from the Cover Art Archive.';
    shown[part] = section;
  }
}

function albums({ albums: list }, name, key) {
  const few = list.length < 4;
  const grid = h('div', { class: few ? 'albums few' : 'albums', vars: { '--n': Math.min(list.length, ROW) } }, list.slice(0, ROW).map(album));
  const all = list.length > ROW && button(`Show all ${list.length}`, () => {
    all.remove();
    grid.append(...list.slice(ROW).map(album));
    grid.children[ROW].focus();
  }, { kind: 'quiet' });
  const title = list[0].kind === 'EP' ? 'EPs' : 'Albums';
  return h('section', {}, h('div', { class: 'shelf-head' }, h('h2', {}, title), all), grid);

  function album({ title: called, year, image }) {
    const cover = h('span', { class: 'art', 'aria-hidden': 'true', vars: { '--c': colorOf(key) } }), wanted = () => cover.isConnected;
    whenSeen(cover, async () => {
      const found = await insist(wanted, () => covers(() => loadImage(image), wanted));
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
/** Their other pages. Spotify is a button of the page already. Websites are left out: the app opens only addresses it knows. */
const elsewhere = ({ about: text, links }) => (links || []).filter((l) => !['spotify', 'website', text && 'wikipedia'].includes(l.kind))
  .map((l) => h('a', { class: 'button', href: l.url, target: '_blank', rel: 'noopener noreferrer' }, icon('open', 16), h('span', {}, l.label)));
