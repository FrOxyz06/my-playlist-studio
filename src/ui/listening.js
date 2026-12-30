import { button, day, fill, h, keepFocus, number, plural, toast } from './kit.js';
import { artistName, face, visit } from './face.js';
import { askOnline } from './lookups.js';
import { ask, colorOf, online, periodSelect, setSummary, state } from './state.js';
import { listen, startWith } from './make.js';
import { strata } from './strata.js';

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
let period = null;

export function renderListening(main) {
  const songs = h('div', {}), hours = h('div', {}), extra = h('div', {}), when = h('div', { class: 'when' }),
    offer = online.on() || state.summary.sample ? null : button('Show covers', () => askOnline(() => { offer.remove(); draw(); }), { glyph: 'image' }), make = button('Make a playlist from this', () => startWith({ period }), { kind: 'primary' });
  const chart = strata(state.summary.timeline, { height: 200, period, colorOf, onPeriod: (value) => { period = value; choose(); draw(); } });
  fill(main, h('div', { class: 'page' }, h('div', { class: 'page-head listening-head' }, h('h1', {}, 'Your listening'), offer, when, make), songs,
    h('section', { class: 'section block' }, h('h2', {}, 'Who you played over time'), h('p', { class: 'hint' }, 'Each color is one of your most played artists. The thicker it is, the more you played them then. Drag across it to look at one part only.'), chart, legend(chart.shown)), hours, extra));
  const choose = () => keepFocus(() => when, () => {
    const menu = periodSelect(period, (value) => { period = value; chart.setPeriod(value); choose(); draw(); });
    menu.setAttribute('aria-label', 'Time'); when.replaceChildren(menu);
  });
  choose();
  let run = 0;
  async function draw() {
    const mine = ++run, o = await ask('overview', { period });
    if (mine !== run) return;
    make.disabled = !o?.plays;
    if (!o?.plays) { fill(songs, h('div', { class: 'empty' }, h('h2', {}, 'Nothing played here'), h('p', {}, 'Choose another time at the top.'))); fill(hours); return; }
    const skipped = Math.round(o.skipRate * 100);
    fill(songs,
      h('p', { class: 'sentence' }, 'You listened for ', h('b', {}, plural(o.hours, 'hour')), ' on ', h('b', {}, plural(o.days, 'day')), ', to ', h('b', {}, plural(o.songs, 'song')), ' by ', h('b', {}, plural(o.artists, 'artist')), period && o.newSongs ? `. ${number(o.newSongs)} of the songs were new to you` : '', skipped ? `. You skipped ${skipped}% of what came on.` : '.'),
      h('div', { class: 'columns' },
        ranked('Top songs', o.topSongs.map((t) => ({ name: t.title, detail: artistName(t), plays: t.plays, picture: listen(t) }))),
        ranked('Top artists', o.topArtists.map((a) => ({ name: artistName(a), plays: a.plays, picture: h('button', { type: 'button', class: 'face-link', tabIndex: -1, 'aria-hidden': 'true', onClick: () => visit(a) }, face(a)) })))));
    fill(hours, h('section', { class: 'section block' }, h('h2', {}, 'When you listen'), heat(o.clock)));
  }
  draw();
  suspects(extra);
  extra.append(honesty());
}

/** Which band is whose. Each name leads to that artist's page. */
const legend = (layers) => h('div', { class: 'legend' }, layers.slice().sort((a, b) => b.hours - a.hours).map((l) => h('button', { type: 'button', class: 'strata-key', vars: { '--c': colorOf(l.key) }, onClick: () => visit({ key: l.key, name: l.artist }) }, l.artist)));

/** Plays that count: finished or nearly so. Skips are left out everywhere in the app. */
function ranked(title, items) {
  const list = h('ol', { class: 'rank' });
  let all = false;
  const draw = () => list.replaceChildren(...items.slice(0, all ? 25 : 5).map((t, i) => h('li', {}, h('span', { class: 'figures' }, i + 1), t.picture, h('div', {}, h('b', {}, t.name), t.detail && h('small', {}, t.detail)), h('span', { class: 'figures' }, plural(t.plays, 'play')))));
  draw();
  const toggle = button('Show more', () => { all = !all; toggle.lastChild.textContent = all ? 'Show fewer' : 'Show more'; draw(); }, { kind: 'quiet' });
  return h('section', { class: 'block' }, h('h2', {}, title), list, items.length > 5 && toggle);
}
function heat(clock) {
  const top = Math.max(...clock.flat(), 1e-9), order = [1, 2, 3, 4, 5, 6, 0], tag = (hr) => new Date(2024, 0, 1, hr).toLocaleTimeString('en', { hour: 'numeric' });
  let best = [0, 0];
  clock.forEach((row, d) => row.forEach((v, hr) => { if (v > clock[best[0]][best[1]]) best = [d, hr]; }));
  return [h('p', { class: 'hint' }, `Mostly ${new Date(2024, 0, 7 + best[0]).toLocaleDateString('en', { weekday: 'long' })}s around ${tag(best[1])}. Stronger color means more hours.`),
    h('div', { class: 'heat', role: 'img', 'aria-label': 'Hours of listening by day of the week and hour of the day' }, order.map((d) => [h('span', {}, DAYS[d]), clock[d].map((v, hr) => h('i', { title: `${DAYS[d]} ${tag(hr)}: ${v.toFixed(1)} hours`, vars: { '--v': Math.round(100 * Math.sqrt(v / top)) + '%' } }))]), h('span', {}), [0, 6, 12, 18].map((hr) => h('span', { class: 'hour' }, tag(hr))))];
}

async function suspects(slot) {
  const list = (await ask('suspects')).filter((s) => !state.summary.muted.songs.some((m) => m.key === s.key));
  if (!list.length) return;
  const section = h('section', { class: 'section block' }, h('h2', {}, 'Does this sound like you?'), h('p', { class: 'hint' }, 'These songs were played over and over in a short burst. If it was a party, a child or a sleep timer, stop them from shaping your playlists.'),
    h('ul', { class: 'list' }, list.map((t) => { const item = h('li', {}, h('span', {}, t.title + ' by ', artistName(t)), h('span', { class: 'hint figures' }, `${t.burst} times in one day`), button('Leave it out', async () => { setSummary(await ask('taste', { group: 'muted', type: 'songs', key: t.key, name: t.title + ' by ' + t.artist, on: true })); item.remove(); if (!section.querySelector('li')) section.remove(); toast('Left out of your taste. You can bring it back in Settings.'); })); return item; })));
  slot.prepend(section);
}

/** The same test the project uses, run on this listener's own data, bad months included. */
function honesty() {
  const out = h('div', { class: 'check' }), go = button('Run the test', async () => {
    go.disabled = true; go.lastChild.textContent = 'Testing on your past months';
    try {
      const { favorites, forgotten } = await ask('backtest');
      if (!favorites.length) { fill(out, h('p', { class: 'hint' }, 'This needs at least a few months of history.')); go.remove(); return; }
      const rows = (list) => list.map((m) => h('div', { class: 'check-row' }, h('span', {}, 'From ' + day(m.asOf, { day: 'numeric', month: 'short' })), h('div', { class: 'dots', role: 'img', 'aria-label': `${m.hits} of ${m.length}` }, Array.from({ length: m.length }, (_, i) => h('i', { class: i < m.hits ? 'hit' : '' }))), h('span', { class: 'figures' }, `${m.hits} of ${m.length}`)));
      const sum = (list, f) => list.reduce((a, m) => a + f(m), 0), say = (list) => { const n = sum(list, (m) => m.length); return n ? `${Math.round((100 * sum(list, (m) => m.hits)) / n)}% were played again within four weeks. A random song you know: ${Math.round((100 * sum(list, (m) => m.chance)) / list.length)}%.` : 'There was not enough history for this one.'; };
      fill(out, h('h3', {}, 'Favorites'), h('p', { class: 'hint' }, say(favorites)), ...rows(favorites), h('h3', {}, 'Forgotten favorites'), h('p', { class: 'hint' }, say(forgotten)), ...rows(forgotten.filter((m) => m.length)));
      go.remove();
    } catch (error) { go.disabled = false; go.lastChild.textContent = 'Run the test'; toast(error.message); }
  });
  return h('section', { class: 'section block' }, h('h2', {}, 'How well does it know you?'), h('p', { class: 'hint' }, 'Playlist Studio can go back in time: make a playlist using only what it knew at the start of a month, then count how many of those songs you really went on to play.'), out, go);
}
