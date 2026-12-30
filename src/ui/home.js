import { spotifyUrl } from '../core/share.js';
import { backdrop } from './backdrop.js';
import { art, coverOf, firstByEach, mosaics, once, toneOf } from './covers.js';
import { artistLink, artistName } from './face.js';
import { button, day, fill, h, icon, iconButton, plural } from './kit.js';
import { askOnline } from './lookups.js';
import { listen, openReady, seedOf, startWith } from './make.js';
import { go, refresh } from './route.js';
import { ask, colorOf, online, state } from './state.js';

const KEPT = 3; // fewer kept playlists than this leave a row empty, and the sidebar has them already
let skip = 0; // how many songs of the day were passed over

/** Home: one song worth hearing again, playlists that are ready, and the people behind them. New every day. */
export async function renderHome(main, { importHistory }) {
  const back = backdrop(), hero = h('section', { class: 'today', 'aria-label': 'A song to bring back' }),
    rest = h('div', { class: 'page wide shelves' }, waitingTiles());
  fill(main, h('div', { class: 'home' }, back, h('h1', { class: 'hidden' }, 'Home'), hero, rest));
  let first, data;
  try {
    first = await ask('songOfTheDay', { skip });
    if (!rest.isConnected) return;
    if (first?.song) drawSong(first); else hero.remove(); // at once: with a long history the playlists take a moment longer
    data = await ask('home');
  } catch { /* said below */ }
  if (!rest.isConnected) return;
  if (!data) return fill(rest, empty('Home could not be put together', 'Your history is still here.', button('Try again', refresh)));

  const kept = state.playlists.filter((p) => p.tracks.length).slice(0, 6), isNew = once();
  if (!first.song && !data.mixes.length && !data.artists.length) return fill(rest, empty('Nothing to bring back yet',
    'Your history holds no song you listened to for long enough, or you asked not to have them suggested.',
    button('Import history', importHistory, { kind: 'primary', glyph: 'upload' })));
  fill(rest,
    data.mixes.length > 0 && shelf('Ready to play',
      tiles(data.mixes.map((m) => ({ ...m, detail: names(m.tracks), run: () => openReady(m) }))), 'Make your own', () => go('make')),
    data.artists.length > 0 && shelf(data.stopped ? 'Who you play most' : 'Who you play most now', [
      h('div', { class: 'people' }, data.artists.map((a) => artistLink(a, { isNew }))), photoOffer()], 'All artists', () => go('genres')),
    kept.length >= KEPT && shelf('Playlists you kept',
      tiles(kept.map((p) => ({ ...p, detail: plural(p.tracks.length, 'song'), run: () => go('playlist', p.id) })), { anyLead: true })),
    data.stopped && !state.summary.sample && h('p', { class: 'note' }, icon('upload'),
      h('span', {}, `Your history stops on ${day(data.until, { day: 'numeric', month: 'long', year: 'numeric' })}. `
        + 'A newer export keeps this page up to date.')),
    online.on() && h('p', { class: 'hint' }, 'Covers from Spotify and the Cover Art Archive. '
      + (online.photos() ? 'Where a photo comes from is said on the page of each artist.' : '')));

  async function drawSong({ song, beside, choices }) {
    const isNew = once();
    const cover = h('a', { class: 'today-cover', ...toSpotify(song), title: 'Listen on Spotify', tabIndex: -1, 'aria-hidden': 'true' },
      art(song));
    // The song itself first, so no song beside it can take its cover.
    const main = coverOf(song).then((image) => { if (image) isNew(image); return image; });
    fill(hero, cover,
      h('div', { class: 'today-text' }, h('h2', {}, song.title), h('p', { class: 'today-artist' }, artistName(song)),
        h('p', { class: 'today-story' }, story(song)),
        h('div', { class: 'actions' },
          button('Make a playlist from it', () => startWith({ seeds: [seedOf(song)] }), { kind: 'primary' }),
          h('a', { class: 'button', ...toSpotify(song) }, icon('play', 16), h('span', {}, 'Listen on Spotify')),
          choices > 1 && iconButton('Show another song', 'again', another),
          !online.on() && !state.summary.sample && button('Show covers', () => askOnline(), { glyph: 'image' }))),
      beside.length === 4 && h('div', { class: 'today-beside' }, h('h3', {}, 'Often played with'), h('ul', { class: 'rank unnumbered' },
        beside.map((t) => h('li', {}, listen(t, { after: main, isNew }), h('div', {}, h('b', {}, t.title), h('small', {}, artistName(t))))))));
    back.tint(colorOf(song));
    const image = await main, tone = image && toneOf(image);
    if (cover.isConnected && tone) back.tint(tone);
  }
  async function another() {
    skip++;
    const next = await ask('songOfTheDay', { skip });
    if (!hero.isConnected || !next?.song) return;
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
/** Playlists as { name, detail, tracks, run }. */
function tiles(list, options) {
  const pictures = mosaics(list.map((p) => p.tracks), options);
  return h('div', { class: 'tiles' }, list.map(({ name, detail, run }, i) => h('article', { class: 'tile' },
    h('button', { type: 'button', onClick: run }, pictures[i], h('b', {}, name)), h('small', {}, detail))));
}
const empty = (title, text, action) => h('div', { class: 'empty' }, h('h2', {}, title), h('p', {}, text), action);
/** Asked once, of people who said yes to lookups before artist photos existed. Any answer takes it away. */
const photoOffer = () => online.on() && !online.photosAsked() && h('div', { class: 'photo-offer' },
  h('p', { class: 'hint' }, 'To show photos, the names of artists go to Wikidata (Wikimedia) to find the right one, and Spotify is asked for the picture.'),
  button('Show artist photos', () => online.setPhotos(true)), button('No, keep covers', () => online.setPhotos(false), { kind: 'quiet' }));

/** The page's own shape while the first answer is on its way. It appears only if that takes longer than a moment. */
const waitingTiles = () => h('div', { class: 'tiles skeleton', role: 'status', 'aria-label': 'Loading' },
  Array.from({ length: 6 }, () => h('div', { class: 'tile' }, h('span', { class: 'mosaic' }, h('i'), h('i'), h('i'), h('i')),
    h('i', { class: 'line' }))));
