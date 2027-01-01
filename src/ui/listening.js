import { artistLink, artistName, visit } from './face.js';
import { backdrop } from './backdrop.js';
import { once } from './covers.js';
import { button, day, empty, fill, h, keepFocus, number, plural, shelf, toast } from './kit.js';
import { askOnline } from './lookups.js';
import { listen, startWith, titleLink } from './make.js';
import { go } from './route.js';
import { strata } from './strata.js';
import { ask, colorOf, online, periodSelect, setSummary, state } from './state.js';

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const SONGS = 12; // fills one, two or three columns
let period = null;

export async function renderListening(main) {
  const top = h('div', { class: 'stats' }), hours = h('div', {}), extra = h('div', {}), when = h('div', { class: 'when' });
  const offer = online.on() || state.summary.sample ? null
    : button('Show covers', () => askOnline(() => { offer.remove(); draw(); }), { glyph: 'image' });
  const make = button('Make a playlist from this', () => startWith({ period }), { kind: 'primary' });
  const chart = strata(state.summary.timeline, { height: 220, period, colorOf,
    onPeriod: (value) => { period = value; choose(); draw(); } });
  const choose = () => keepFocus(() => when, () => {
    const menu = periodSelect(period, (value) => { period = value; chart.setPeriod(value); choose(); draw(); });
    menu.setAttribute('aria-label', 'Time');
    when.replaceChildren(menu);
  });
  let run = 0, back = null, tone = 'var(--c-rest)'; // the colour of who is played most
  async function draw() {
    const mine = ++run, o = await ask('overview', { period });
    if (mine !== run) return;
    make.disabled = !o?.plays;
    if (!o?.plays) { fill(top, empty('Nothing played here', 'Choose another time at the top.')); return fill(hours); }
    tone = colorOf(o.topArtists[0].key);
    back?.tint(tone);
    fill(top, sentence(o), people(o.topArtists), songs(o.topSongs));
    fill(hours, h('h2', {}, 'When you listen'), heat(o.clock));
  }
  choose();
  await draw(); // the page appears whole, so nothing below jumps
  if (main.dataset.view !== 'listening ') return;
  fill(main, h('div', { class: 'listening-page' }, back = backdrop(tone), h('div', { class: 'page wide listening' },
    h('div', { class: 'page-head listening-head' }, h('h1', {}, 'Your listening'), offer, when, make), top,
    h('section', { class: 'section block' }, h('h2', {}, 'Who you played over time'),
      h('p', { class: 'hint' }, 'The thicker a color, the more you played that artist. Drag across it to look at one part only.'), chart,
        legend(chart.shown)),
    h('div', { class: 'section listening-foot' }, h('section', { class: 'block' }, hours), honesty()), extra)));
  suspects(extra);
}

/** Which band is whose. Each name leads to that artist's page. */
const legend = (layers) => h('div', { class: 'legend' }, layers.slice().sort((a, b) => b.hours - a.hours).map((l) =>
  h('button', { type: 'button', class: 'strata-key', vars: { '--c': colorOf(l.key) },
    onClick: () => visit({ key: l.key, name: l.artist }) }, l.artist)));

function sentence(o) {
  const skipped = Math.round(o.skipRate * 100), fact = (n, one) => h('b', {}, plural(n, one));
  return h('p', { class: 'sentence' }, 'You listened for ', fact(o.hours, 'hour'), ' on ', fact(o.days, 'day'), ', to ',
    fact(o.songs, 'song'), ' by ',
    fact(o.artists, 'artist'), period && o.newSongs ? `. ${number(o.newSongs)} of the songs were new to you` : '',
    skipped ? `. You skipped ${skipped}% of what came on.` : '.');
}
/** The artist played most, large, and the next ones around them. Too few to go around stand in one row. */
function people(artists) {
  const isNew = once(), one = (a) => artistLink(a, { detail: plural(a.plays, 'play'), isNew }), led = artists.length > 12;
  return shelf('Top artists', h('div', { class: led ? 'people led' : 'people' + (artists.length < 7 ? ' few' : '') },
    artists.slice(0, led ? 17 : 8).map(one)), 'All artists', () => go('genres'));
}
/** Plays that count: finished or nearly so. Skips are left out everywhere in the app. */
function songs(tracks) {
  const list = h('ol', { class: 'rank plays flowing' });
  let all = false;
  const draw = () => fill(list, tracks.slice(0, SONGS * (all ? 2 : 1)).map((t, i) =>
    h('li', { vars: { '--share': (100 * t.plays) / tracks[0].plays + '%', '--tone': colorOf(t) } },
    h('span', { class: 'figures' }, i + 1), listen(t),
      h('div', {}, h('b', {}, titleLink(t)), h('small', {}, artistName(t)), h('span', { class: 'bar' })),
    h('span', { class: 'figures' }, plural(t.plays, 'play')))));
  draw();
  const more = button('Show more', () => { all = !all; more.lastChild.textContent = all ? 'Show fewer' : 'Show more'; draw(); },
    { kind: 'quiet' });
  return h('section', { class: 'block' }, h('h2', {}, 'Top songs'), list, tracks.length > SONGS && more);
}
function heat(clock) {
  const top = Math.max(...clock.flat(), 1e-9), order = [1, 2, 3, 4, 5, 6, 0];
  const tag = (hour) => new Date(2024, 0, 1, hour).toLocaleTimeString('en', { hour: 'numeric' });
  let best = [0, 0];
  clock.forEach((row, d) => row.forEach((v, hour) => { if (v > clock[best[0]][best[1]]) best = [d, hour]; }));
  return [h('p', { class: 'hint' }, `Mostly ${new Date(2024, 0, 7 + best[0]).toLocaleDateString('en', { weekday: 'long' })}s around ${tag(best[1])}.`),
    h('div', { class: 'heat', role: 'img', 'aria-label': 'Hours of listening by day of the week and hour of the day' },
      order.map((d) => [h('span', {}, DAYS[d]), clock[d].map((v, hour) =>
        h('i', { title: `${DAYS[d]} ${tag(hour)}: ${v.toFixed(1)} hours`, vars: { '--v': Math.round(100 * Math.sqrt(v / top)) + '%' } }))]),
      h('span', {}), [0, 6, 12, 18].map((hour) => h('span', { class: 'hour' }, tag(hour))))];
}

async function suspects(slot) {
  const list = (await ask('suspects')).filter((s) => !state.summary.muted.songs.some((m) => m.key === s.key));
  if (!list.length) return;
  const section = h('section', { class: 'section block' }, h('h2', {}, 'Does this sound like you?'),
    h('p', { class: 'hint' }, 'Played over and over in a short burst. If it was a party, a child or a sleep timer, stop it from shaping your playlists.'),
    h('ul', { class: 'list flowing' }, list.map((t) => {
      const item = h('li', {}, listen(t), h('span', {}, h('b', {}, titleLink(t)),
        h('small', {}, artistName(t), `, ${t.burst} times in one day`)),
        button('Leave it out', async () => {
          setSummary(await ask('taste', { group: 'muted', type: 'songs', key: t.key, name: t.title + ' by ' + t.artist, on: true }));
          item.remove();
          if (!section.querySelector('li')) section.remove();
          toast('Left out of your taste. You can bring it back in Settings.');
        }));
      return item;
    })));
  slot.append(section);
}

let running = null; // a test under way, and the plays it is for: leaving the page and coming back finds the same one
/** The same test the project uses, run on this listener's own data, bad months included. It takes much memory
 * for a moment, so it runs when asked to, and its result is kept until more plays are imported. */
function honesty() {
  const out = h('div', { class: 'check', tabindex: '-1' }), sum = (list, f) => list.reduce((a, m) => a + f(m), 0);
  const rows = (list) => list.map((m) => h('div', { class: 'check-row' },
    h('span', {}, 'From ' + day(m.asOf, { day: 'numeric', month: 'short' })),
    h('div', { class: 'dots', role: 'img', 'aria-label': `${m.hits} of ${m.length}` },
      Array.from({ length: m.length }, (_, i) => h('i', { class: i < m.hits ? 'hit' : '' }))),
    h('span', { class: 'figures' }, `${m.hits} of ${m.length}`)));
  const say = (list) => {
    const n = sum(list, (m) => m.length);
    if (!n) return 'There was not enough history for this one.';
    return `${Math.round((100 * sum(list, (m) => m.hits)) / n)}% were played again within four weeks. `
      + `A random song you know: ${Math.round((100 * sum(list, (m) => m.chance)) / list.length)}%.`;
  };
  const show = (result) => {
    if (!result) {
      return fill(out, h('p', { class: 'hint' }, 'Playlist Studio can go back in time, make playlists from what it knew then, and count how many of those songs you '
        + 'went on to play.'), h('div', {}, button('Run the test', test)));
    }
    const { favorites, forgotten, old } = result;
    fill(out, h('p', { class: 'hint' }, 'Playlist Studio went back in time, made playlists from what it knew then, and counted how many of those songs you went '
      + 'on to play.'), old && h('p', { class: 'hint again' }, 'This was before your last import. ', button('Test again', test)));
    if (!favorites.length) out.append(h('p', { class: 'hint' }, 'This needs at least a few months of history.'));
    else out.append(...[h('h3', {}, 'Favorites'), h('p', { class: 'hint' }, say(favorites)), rows(favorites),
        h('h3', {}, 'Forgotten favorites'), h('p', { class: 'hint' }, say(forgotten)), rows(forgotten.filter((m) => m.length))].flat());
  };
  const test = async () => {
    fill(out, h('p', { class: 'hint', role: 'status' }, 'Testing on your past months'));
    if (out.isConnected) out.focus({ preventScroll: true }); // the button is gone
    const { plays } = state.summary;
    if (running?.plays !== plays) {
      const mine = running = { plays, result: ask('backtest', { run: true }) };
      mine.result.catch(() => {}).then(() => { if (running === mine) running = null; });
    }
    try { show(await running.result); } catch (error) { fill(out, h('p', { class: 'hint' }, error.message), button('Try again', test)); }
  };
  if (running?.plays === state.summary.plays) test(); else ask('backtest', {}).then(show, () => show(null));
  return h('section', { class: 'block' }, h('h2', {}, 'How well does it know you?'), out);
}
