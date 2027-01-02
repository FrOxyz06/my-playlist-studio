import { spotifyUrl } from '../core/share.js';
import { backdrop } from './backdrop.js';
import { art, coverOf, once, playlistArt, toneOf } from './covers.js';
import { artistLink } from './face.js';
import { story, tiles } from './home.js';
import { button, h, icon, link, plural, sheet, shelf } from './kit.js';
import { startField, startWith } from './make.js';
import { go } from './route.js';
import { strata } from './strata.js';
import { ask, colorOf, setColors, state } from './state.js';

/** The first screen: one clear thing to do, two other ways in, and Home as it will look. */
export function renderWelcome(main, { importHistory, trySample }) {
  const window = h('div', { class: 'preview', inert: true, 'aria-hidden': 'true' }), { draft } = state;
  main.replaceChildren(h('div', { class: 'welcome' },
    h('div', { class: 'welcome-text' },
      h('h1', {}, 'Playlists from the music you have lived with'),
      h('p', { class: 'lead' }, 'Bring your Spotify listening history. It never leaves this computer.'),
      h('div', { class: 'actions' }, button('Choose your history file', importHistory, { kind: 'primary', glyph: 'upload' }),
        button('How to get it', howTo)),
      h('p', { class: 'hint' }, 'A ZIP or JSON file. You can also drop it anywhere in this window.'),
      h('div', { class: 'welcome-other' },
        draft?.tracks.length > 0 && h('button', { type: 'button', class: 'shelf-item go-on', onClick: () => go('make') }, playlistArt(draft.tracks),
          h('span', {}, h('b', {}, 'Go on with “' + draft.name + '”'), h('small', {}, plural(draft.tracks.length, 'song')))),
        h('h2', {}, 'No history? Start with a song or an artist'),
        startField({ seeds: [] }, (seed) => startWith({ seeds: [seed] })),
        h('div', {}, button('Try the sample', trySample, { glyph: 'play' })))),
    h('div', { class: 'preview-frame' }, window)));
  look(window);
}

/** A page that needs a history: what will be there, with a drawn example beside it. */
export function renderWaiting(main, view, [title, text], { importHistory }) {
  const window = h('div', { class: 'preview', inert: true, 'aria-hidden': 'true' });
  main.replaceChildren(h('div', { class: 'welcome' },
    h('div', { class: 'welcome-text' }, h('h1', {}, title), h('p', { class: 'lead' }, text),
      h('div', { class: 'actions' }, button('Choose your history file', importHistory, { kind: 'primary', glyph: 'upload' }))),
    h('div', { class: 'preview-frame' }, window)));
  look(window, view);
}

/** The real Home, or the best part of another page, made of the same parts for a listener who does not exist. */
async function look(window, view = 'home') {
  const { today, mixes, artists, timeline } = await ask('preview').catch(() => ({}));
  if (!window.isConnected || !today?.song || state.summary.ready) return;
  setColors(timeline);
  if (view !== 'home') {
    const isNew = once(), who = h('div', { class: 'people large' }, artists.map((a) => artistLink(a, { isNew, detail: plural(a.plays, 'play') })));
    return window.append(h('div', { class: 'page wide shelves' },
      view === 'listening' && shelf('Who you played over time', strata(timeline, { height: 260, colorOf })), shelf('Top artists', who)));
  }
  const { song } = today, back = backdrop(colorOf(song)), isNew = once();
  window.append(h('div', { class: 'home' }, back,
    h('section', { class: 'today' }, h('div', { class: 'today-cover' }, art(song)),
      h('div', { class: 'today-text' }, h('h2', {}, song.title), h('p', { class: 'today-artist' }, song.artist),
        h('p', { class: 'today-story' }, story(song)),
        h('div', { class: 'actions' }, h('span', { class: 'button primary' }, 'Make a playlist from it'),
          h('a', { class: 'button', href: spotifyUrl(song) }, icon('play', 16), h('span', {}, 'Listen on Spotify'))))),
    h('div', { class: 'page wide shelves' },
      shelf('Ready to play', tiles(mixes.map((m) => ({ ...m, detail: plural(m.tracks.length, 'song') })))),
      shelf('Who you play most now', h('div', { class: 'people' }, artists.map((a) => artistLink(a, { isNew })))))));
  const cover = await coverOf(song), tone = cover && toneOf(cover);
  if (tone) back.tint(tone);
}

const howTo = () => sheet('Get your listening history', [
  h('ol', { class: 'steps' },
    h('li', {}, 'Open ', link('Spotify’s privacy page', 'https://www.spotify.com/account/privacy/'), ' and sign in.'),
    h('li', {}, 'Ask for “Extended streaming history”. It holds everything you ever played.'),
    h('li', {}, 'Spotify emails you a link, usually within 30 days. Bring the ZIP here.')),
  h('p', { class: 'hint' }, 'In a hurry? “Account data” holds the past year and usually takes a few days.')]);
