import { spotifyUrl } from '../core/share.js';
import { backdrop } from './backdrop.js';
import { art, coverOf, firstByEach, mosaic, toneOf } from './covers.js';
import { artistLink, artistName } from './face.js';
import { button, day, fill, h, icon, iconButton, plural } from './kit.js';
import { askOnline } from './lookups.js';
import { listen, openReady, seedOf, startWith } from './make.js';
import { go } from './route.js';
import { ask, colorOf, online, state } from './state.js';

const OLD = 45 * 86400000; // when to mention that a history has stopped
let skip = 0; // how many songs of the day were passed over

/** Home: one song worth hearing again, playlists that are ready, and the people behind them. New every day. */
export async function renderHome(main) {
  const back = backdrop(), hero = h('section', { class: 'today', 'aria-label': 'A song to bring back' }),
    rest = h('div', { class: 'page wide shelves' }, waitingTiles());
  fill(main, h('div', { class: 'home' }, back, h('h1', { class: 'hidden' }, 'Home'), hero, rest));
  const first = await ask('songOfTheDay', { skip });
  if (!hero.isConnected || !first) return;
  drawSong(first); // at once: with a long history the playlists take a second longer
  const data = await ask('home');
  if (!hero.isConnected || !data) return;

  const kept = state.playlists.slice(0, 6);
  fill(rest,
    data.mixes.length > 0 && shelf('Ready to play',
      tiles(data.mixes.map((m) => tile(m.name, names(m.tracks), m.tracks, () => openReady(m)))), 'Make your own', () => go('make')),
    data.artists.length > 0 && shelf('Who you play most now', h('div', { class: 'people' }, data.artists.map((a) => artistLink(a))),
      'All artists', () => go('genres')),
    kept.length > 0 && shelf('Playlists you kept',
      tiles(kept.map((p) => tile(p.name, plural(p.tracks.length, 'song'), p.tracks, () => go('playlist', p.id))))),
    !state.summary.sample && Date.now() - data.until > OLD && h('p', { class: 'note' }, icon('upload'),
      h('span', {}, `Your history stops on ${day(data.until, { day: 'numeric', month: 'long', year: 'numeric' })}. A newer export keeps this page up to date.`)),
    online.on() && h('p', { class: 'hint' }, 'Covers from Spotify and the Cover Art Archive. Photos are credited on each artist’s page.'));

  async function drawSong({ song, beside, choices }) {
    if (!song) return hero.remove();
    const cover = h('a', { class: 'today-cover', ...toSpotify(song), title: 'Listen on Spotify', tabIndex: -1, 'aria-hidden': 'true' },
      art(song));
    fill(hero, cover,
      h('div', { class: 'today-text' }, h('h2', {}, song.title), h('p', { class: 'today-artist' }, artistName(song)),
        h('p', { class: 'today-story' }, story(song)),
        h('div', { class: 'actions' },
          button('Make a playlist from it', () => startWith({ seeds: [seedOf(song)] }), { kind: 'primary' }),
          h('a', { class: 'button', ...toSpotify(song) }, icon('play', 16), h('span', {}, 'Listen on Spotify')),
          choices > 1 && iconButton('Show another song', 'again', another),
          !online.on() && !state.summary.sample && button('Show covers', () => askOnline(), { glyph: 'image' }))),
      beside.length === 4 && h('div', { class: 'today-beside' }, h('h3', {}, 'You play it beside'),
        h('div', {}, beside.map((t) => { const a = listen(t); a.title = `${t.title} by ${t.artist}`; return a; }))));
    back.tint(colorOf(song));
    const image = await coverOf(song, () => cover.isConnected), tone = image && toneOf(image);
    if (cover.isConnected && tone) back.tint(tone);
  }
  async function another() {
    skip++;
    const next = await ask('songOfTheDay', { skip });
    if (!hero.isConnected) return;
    drawSong(next);
    hero.querySelector('[aria-label="Show another song"]')?.focus();
  }
}

const toSpotify = (track) => ({ href: spotifyUrl(track), target: '_blank', rel: 'noopener noreferrer' });
/** Only facts that were counted. A year is named once it is not this one. */
function story({ forgotten, plays, peak, last }) {
  const date = day(last, { day: 'numeric', month: 'long',
    ...(new Date(last).getFullYear() !== new Date().getFullYear() && { year: 'numeric' }) });
  if (forgotten) return `You played this ${plural(plays, 'time')}, most of all in ${day(peak, { month: 'long', year: 'numeric' })}. The last time was ${date}.`;
  return plays > 2 ? `One of the songs you return to most: ${plays} plays so far.` : `You played this on ${date}.`;
}

/** The first artists of a playlist, each leading to their page. */
function names(tracks) {
  const each = firstByEach(tracks), shown = each.slice(0, 3);
  return [shown.map((t, i) => [i > 0 && ', ', artistName(t)]), each.length > shown.length && ' and more'];
}
const shelf = (title, body, action, run) => h('section', {},
  h('div', { class: 'shelf-head' }, h('h2', {}, title), action && button(action, run, { kind: 'quiet' })), body);
const tiles = (list) => h('div', { class: 'tiles' }, list);
const tile = (name, detail, tracks, run) => h('article', { class: 'tile' },
  h('button', { type: 'button', onClick: run }, mosaic(tracks), h('b', {}, name)), h('small', {}, detail));

/** The page's own shape while the first answer is on its way. It appears only if that takes longer than a moment. */
const waitingTiles = () => h('div', { class: 'tiles skeleton', role: 'status', 'aria-label': 'Loading' },
  Array.from({ length: 6 }, () => h('div', { class: 'tile' }, h('span', { class: 'mosaic' }, h('i'), h('i'), h('i'), h('i')),
    h('i', { class: 'line' }))));
