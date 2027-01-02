import { MOMENTS, remembering } from '../core/compose.js';
import { gather, nudge, putBack } from '../core/picking.js';
import { encodePlaylist, spotifyUrl, toCsv, toLinks } from '../core/share.js';
import { artistKey, fold, songKey } from '../core/text.js';
import { button, clock, download, duration, h, icon, iconButton, keepFocus, menu, plural, popover, segmented, select, field, toast } from './kit.js';
import { addPlaylist, ask, catalog, colorOf, keep, nameFor, newRecipe, online, periodName, periodSelect, recentStarts, removePlaylist, saveSoon, state } from './state.js';
import { fewOwn, widen } from './advice.js';
import { firstMarked, inOrder, nextMarked, performers, showMarked } from './answers.js';
import { reach, waves } from './backdrop.js';
import { art } from './covers.js';
import { artistName, visit } from './face.js';
import { askOnline } from './lookups.js';
import { glide } from './motion.js';
import { createPicking } from './picking.js';
import { openSearch } from './search.js';
import { go } from './route.js';
import { sleeve } from './sleeve.js';
import { openShared } from './app.js';
import { sendToSpotify, sendToYouTube } from './send.js';

const FLAVORS = [['favorites', 'Favorites', 'The ones you return to'], ['lately', 'Lately', 'Most played in your latest weeks'], ['forgotten', 'Forgotten', 'Loved, but not played for two months'], ['surprise', 'Surprise me', 'Anything you know, mixed up']];
const FLAVOR_ICONS = ['song', 'listening', 'again', 'swap'];
function recipeSummary(recipe) {
  return [
    recipe.moment && MOMENTS[recipe.moment]?.label,
    recipe.perArtist !== 3 && (recipe.perArtist === 200 ? 'Unlimited per artist' : 'Max ' + recipe.perArtist + ' per artist'),
    recipe.order !== 'flow' && (recipe.order === 'ranked' ? 'Best match first' : 'Shuffled'),
    recipe.newness && recipe.adventure != null && recipe.adventure !== 0.5 && (recipe.adventure > 0.5 ? 'Mostly new artists' : 'Mostly familiar artists'),
    recipe.onlySeeds && 'Selected artists only',
  ].filter(Boolean).join(' · ');
}
const NEW = ['None', 'A few songs', 'Half', 'Most', 'All'];
const LENGTHS = [10, 25, 50];

let page = null; // what is on screen now
const history = [];
const current = () => page?.playlist;
const isDraft = () => current()?.id === 'draft';

/** The Make screen, and an opened playlist. Both share the same editor; only Make shows the recipe. */
export function renderMake(main, playlist = null) {
  history.length = 0;
  const own = playlist || (state.draft ??= { id: 'draft', name: '', recipe: newRecipe(), tracks: [], sent: {} });
  page = { playlist: own, list: h('ol', { class: 'tracks', 'aria-label': 'Songs' }), head: h('div', { class: 'playlist-head' }), sleeve: sleeve(colorOf, (tone) => { page.root?.style.setProperty('--tone', tone); page.behind?.(tone); }), name: nameField(own), find: findField(), tools: h('div', { class: 'tools' }), notes: h('div', {}), foot: h('div', { class: 'list-end' }), root: null, run: 0 };
  page.start = playlist ? null : startField();
  page.root = h('div', { class: 'studio' }, h('h1', { class: 'hidden' }, playlist ? 'Kept playlist' : 'Make a playlist'), (page.pane = h('section', { class: 'pane', 'aria-label': 'The playlist' }, waves(), page.head)), playlist ? null : recipeBar(), h('div', { class: 'songs' }, page.tools, page.notes, page.list, page.foot));
  page.picking = createPicking(page.list, { focus: focusRow, actions: forChosen, onChange: (n) => { if (page.find.parentNode) page.tools.classList.toggle('picking', n > 0); } });
  wireList(page.list);
  main.replaceChildren(page.root);
  shrink(main, page.pane);
  page.behind = reach(page.pane, STRIP);
  drawPlaylist();
  if (!playlist && (own.stale || !own.tracks.length)) recompose(); // also finishes what was interrupted by leaving
}

const STRIP = 66; // what stays of the coloured band while the songs scroll: a small cover, the name and what to do with it
/** The band slides under the edge until only its last line is left. The style sheet makes the cover small on the way. */
function shrink(main, pane) {
  const measure = new ResizeObserver(() => {
    if (pane.isConnected) pane.style.setProperty('--travel', Math.max(0, pane.offsetHeight - STRIP) + 'px'); else measure.disconnect();
  });
  measure.observe(pane);
  // The field and the name are out of sight then. Reaching them with the keyboard brings the band back.
  pane.addEventListener('focusin', (e) => { if (!e.target.closest('.actions')) main.scrollTop = Math.min(main.scrollTop, 0); });
}

/** Change the recipe and rebuild at once. There is no "generate" step to remember. */
export function update(changes, { fresh = false } = {}) {
  const playlist = current();
  if (!isDraft()) return;
  // With no history, a playlist needs something to start from.
  if (!state.summary.ready && !(changes.seeds || (fresh ? [] : playlist.recipe.seeds)).length) { state.draft = null; removePlaylist('draft'); return go('make'); }
  remember();
  if (fresh) { playlist.tracks = []; playlist.recipe = newRecipe({ length: playlist.recipe.length, perArtist: playlist.recipe.perArtist }); playlist.named = false; playlist.sent = {}; }
  Object.assign(playlist.recipe, { avoid: [] }, changes); // another recipe may bring back any song
  playlist.stale = true;
  save(); // at once, so a window closed during a slow search opens with this choice and builds it then
  drawRecipe();
  recompose();
}
/** A song as the start of a recipe. */
export const seedOf = (t) => ({ type: 'song', key: t.key, title: t.title, artist: t.artist, uri: t.unchecked ? undefined : t.uri });
/** Start a new playlist from anywhere in the app. */
export function startWith(changes) {
  if (state.view === 'make' && isDraft() && page.root.isConnected) return update(changes, { fresh: true });
  replaceDraft({ id: 'draft', name: '', recipe: newRecipe(changes), tracks: [], sent: {} });
}
/** Open a playlist that is already made, song for song. */
export function openReady({ name, recipe, tracks }) {
  const draft = { id: 'draft', name, recipe: newRecipe(recipe), tracks, sent: {} };
  replaceDraft(draft);
}
/** There is one unkept playlist at a time. Replacing it from another screen can be undone. */
function replaceDraft(draft) {
  const old = state.draft;
  state.draft = draft;
  save(draft);
  go('make');
  if (old?.tracks.length) toast('Started a new playlist.', { label: 'Bring back the last one', run: () => { state.draft = old; save(old); go('make'); } });
}
function drawRecipe() {
  keepFocus(() => page.start, () => { const old = page.start; page.start = startField(); old.replaceWith(page.start); });
  keepFocus(() => page.recipe, () => page.recipe.replaceWith(recipeBar()));
  drawTools();
}

const snapshot = () => structuredClone({ name: current().name, named: current().named, recipe: current().recipe, tracks: current().tracks, stale: !!current().stale });
/** The message that offers to bring removed songs back. It goes when there is nothing left it could bring back. */
let withdraw = () => {};
const remember = () => { history.push(snapshot()); if (history.length > 50) history.shift(); };
export function undo() {
  const last = history.pop();
  if (!last || !page?.root.isConnected) return false;
  withdraw();
  const before = current().tracks;
  Object.assign(current(), last);
  if (isDraft()) drawRecipe();
  edited(); standOn(before);
  return true;
}
/** After an undo the keyboard goes to the song that came back, unless the whole list is another one or someone is busy elsewhere. */
function standOn(before) {
  const now = current().tracks, had = new Set(before.map((t) => t.key)), has = new Set(now.map((t) => t.key));
  const at = now.findIndex((t) => !had.has(t.key)), here = document.activeElement;
  if (at >= 0 && before.filter((t) => !has.has(t.key)).length < 2 && (here === document.body || page.list.contains(here))) focusRow(at);
}
const save = (playlist = current()) => saveSoon(playlist, () => toast('This playlist could not be saved on this device.'));
/** After any change by hand: an answer still on its way would overwrite it, so drop that one and ask again if needed. */
function edited() {
  drawPlaylist(); save();
  if (!isDraft()) return;
  page.run++; clearTimeout(timer); settled(page);
  if (current().stale) recompose();
}
const settled = (here) => { here.root.classList.remove('loading'); here.root.removeAttribute('aria-busy'); };

let timer;
/** Only for the page that asked: by the time it runs, a kept or shared playlist may be open, and those are never rebuilt. */
function recompose() { const here = page; clearTimeout(timer); timer = setTimeout(() => { if (here === page && isDraft()) compose(); }, 60); }
async function compose() {
  const here = page, playlist = here.playlist, run = ++here.run, { recipe } = playlist;
  // Anything changed by hand stays exactly where it is.
  const locked = playlist.tracks.map((track, index) => ({ track, index })).filter((x) => x.track.locked);
  here.root.classList.add('loading');
  here.root.setAttribute('aria-busy', 'true');
  try {
    const asking = recipe.newness > 0 && !online.on() ? { ...recipe, newness: 0 } : recipe;
    const { tracks, notes } = await ask('compose', { recipe: { ...asking, locked } }, ({ done, total }) => { if (run === here.run) here.notes.replaceChildren(note('search', 'Looking for new music: ' + done + ' of ' + total)); });
    if (run !== here.run || here !== page) return;
    withdraw(); // the list it spoke of is gone
    playlist.tracks = tracks; playlist.stale = false;
    if (!playlist.named) playlist.name = nameFor(recipe);
    if (recipe.newness > 0 && !online.on() && !state.summary.sample) notes.unshift({ kind: 'online' });
    if (run !== here.run || here !== page) return;
    here.result = notes; here.anew = true;
    drawPlaylist(); save();
  } catch (error) { if (run === here.run) here.notes.replaceChildren(note('alert', error.message, button('Try again', recompose))); } finally { if (run === here.run) settled(here); }
}
function again() {
  remember();
  const { recipe, tracks } = current();
  ask('shown', { keys: tracks.filter((t) => !t.locked && !t.isSeed).map((t) => t.key) });
  recipe.avoid = remembering(recipe.avoid, tracks.filter((t) => !t.locked && !t.isSeed));
  recipe.salt++; current().stale = true;
  save();
  compose();
}

const note = (glyph, text, action) => h('div', { class: 'note' }, icon(glyph), h('span', {}, text), action);
function describeNote(n) {
  if (n.kind === 'stranger') return note('search', 'You have not played “' + n.name + '”, so the rest are your own favorites. New music brings songs that go with it.', button('Add new music', () => update({ newness: 0.5 })));
  if (n.kind === 'few-own') {
    if (!n.artists?.length) return null;
    return note('search', fewOwn(n), n.from === 'history' && !state.summary.sample && button('Add new music', () => update({ newness: 0.5 })));
  }
  if (!state.summary.ready && n.kind === 'few-new') return null;
  if (!state.summary.ready && n.kind === 'short') return online.on() ? note('search', 'Found ' + plural(n.got, 'song') + ' of ' + n.wanted + '. Add another starting song for more.') : null;
  if (n.kind === 'online') return note('search', 'New music needs online lookups. Your history is never sent.', button('Turn on', () => askOnline(recompose)));
  if (n.kind === 'offline') return note('alert', state.summary.ready ? 'The music databases could not be reached, so these are all songs you know.' : 'The music databases could not be reached.', button('Try again', recompose));
  if (n.kind === 'sample') return note('search', 'The sample listener is fictional, so there is nothing real to discover from. Import your own history to find new music.');
  if (n.kind === 'few-new') return note('search', n.got ? 'Found ' + n.got + ' of ' + n.wanted + ' new songs for this mix. The rest are songs you know.' : 'No new songs were found for this mix. Try another starting song.');
  if (n.kind === 'few-known')
    return note('search', (n.got ? 'Only ' + plural(n.got, 'new song') : 'No new songs') + ' by artists you know '
      + (n.got === 1 ? 'was' : 'were') + ' found this time. The others are by new artists.');
  if (n.kind === 'little-known')
    return note('search', 'Similar songs were found for only ' + n.answered + ' of the ' + n.asked
      + ' favorites tried, so some of these may just be worldwide hits.');
  if (n.kind === 'short') {
    if (!n.got) return note('alert', 'Nothing in your history fits this yet. Try a wider period or fewer choices.');
    return note('alert', 'Your history has ' + plural(n.got, 'song') + ' for this, not ' + n.wanted + '.' + widen(current().recipe, n.capped));
  }
  if (n.kind === 'repeats' && n.count > n.total / 10 && current().tracks.length)
    return note('again', 'You have seen the songs that fit best, so ' + plural(n.count, 'song') + ' came back.');
  return null;
}

/* Recipe */
function recipeBar() {
  const { recipe } = current(), allNew = recipe.newness === 1; // then none of your own songs are in it
  const at = Math.round(recipe.newness * 4), out = h('output', {}, NEW[at]);
  const range = h('input', { type: 'range', min: 0, max: 4, step: 1, value: at, 'aria-label': 'New music', 'aria-valuetext': NEW[at], vars: { '--fill': at * 25 + '%' },
    onInput: () => { out.textContent = NEW[range.value]; range.style.setProperty('--fill', range.value * 25 + '%'); range.setAttribute('aria-valuetext', NEW[range.value]); }, onChange: () => update({ newness: range.value / 4 }) });
  const resize = (length) => {
    if (!(length >= 1 && length <= 200)) toast('A playlist holds 1 to 200 songs.');
    const next = Math.min(200, Math.round(length));
    next >= 1 && next !== recipe.length ? update({ length: next }) : drawRecipe();
  }, known = state.summary.ready;
  const other = !LENGTHS.includes(recipe.length), size = h('input', { type: 'number', min: 1, max: 200, value: other ? recipe.length : '', placeholder: 'Other',
    class: other ? 'chosen' : '', 'aria-label': 'Another number of songs', title: 'Type any number up to 200',
    onChange: () => { if (size.value) resize(+size.value); else drawRecipe(); },
    onFocus: () => size.select(), onKeydown: (e) => { if (e.key === 'Enter') size.blur(); } });
  const lengths = segmented('length', 'Length', LENGTHS.map((n) => [n, String(n)]), recipe.length, resize);
  lengths.classList.add('length'); lengths.append(size);
  page.recipe = h('section', { class: 'recipe', 'aria-label': 'What goes in' },
    h('div', { class: 'controls' },
      known && !recipe.friend && segmented('flavor', 'Your songs', FLAVORS, allNew ? null : recipe.flavor,
        (flavor) => update({ flavor, ...(allNew && { newness: 0.5 }) })),
      known && !recipe.friend && h('div', { class: 'newness' }, h('p', {}, h('b', {}, 'New music'), out), range),
      h('div', { class: 'sized' }, lengths, h('span', { 'aria-hidden': 'true' }, 'songs'))));
  const flavors = page.recipe.querySelector('.segmented:not(.length)');
  if (flavors) {
    flavors.querySelectorAll('label > span').forEach((span, i) => span.prepend(icon(FLAVOR_ICONS[i], 15)));
    const hint = h('p', { class: 'mix-hint', id: 'mix-hint' });
    const explain = () => {
      const portion = Number(range.value) / 4;
      const mode = FLAVORS.find(([key]) => key === recipe.flavor)?.[2] || '';
      hint.textContent = portion === 1 ? 'All new to you' : mode +
        (portion ? ' · Aim for ' + plural(Math.round(recipe.length * portion), 'new song') : '');
    };
    range.addEventListener('input', explain);
    explain();
    flavors.setAttribute('aria-describedby', hint.id);
    page.recipe.append(hint);
  }
  const summary = recipeSummary(recipe);
  if (summary) page.recipe.append(h('p', { class: 'active-options' }, summary));
  return page.recipe;
}
function options(anchor) {
  const { recipe } = current();
  popover(anchor, h('div', { class: 'options' },
    state.summary.ready && !recipe.friend && field('Music you played in', periodSelect(recipe.period, (period) => update({ period }))),
    state.summary.ready && field('Time of day', select([['', 'Any time'], ...Object.entries(MOMENTS).map(([k, m]) => [k, m.label])], recipe.moment || '', (v) => update({ moment: v || null }))),
    recipe.seeds.some((s) => s.type === 'artist') && recipe.seeds.every((s) => s.type === 'artist') && field('Songs by', select([['', 'Those you chose and others that fit'], ['1', 'Only those you chose']], recipe.onlySeeds ? '1' : '', (v) => update({ onlySeeds: !!v }))),
    field('Most songs by one artist', select([1, 2, 3, 4, 5, 8, 200].map((n) => [n, n === 200 ? 'No limit' : String(n)]), recipe.perArtist, (v) => update({ perArtist: +v }))),
    field('Order', select([['flow', 'Songs that fit side by side'], ['ranked', 'Best match first'], ['shuffle', 'Shuffled']], recipe.order, (v) => update({ order: v }))),
    field('New music comes from', select([[0.15, 'Mostly artists you know'], [0.5, 'A mix of both'], [0.9, 'Mostly artists you have never played']], recipe.adventure, (v) => update({ adventure: +v })))), { label: 'Options', home: () => page.tools.querySelector('[data-name=options]') });
}

/**
 * Look past the listening history while someone types. Waits for a pause in typing, so half a word is not sent.
 * Without permission to look anything up, it offers to ask for it instead.
 */
export function everywhere(query, known, late, retry) {
  const source = catalog.source(), nothing = Promise.resolve({ found: [] });
  if (state.summary.sample || query.length < 2) return { result: nothing };
  if (!source) return { result: nothing, offer: { glyph: 'search', title: 'Search all music for “' + query + '”', detail: 'Needs online lookups', run: () => askOnline(retry, retry) },
    hint: online.asked() && (state.summary.ready ? 'Without lookups, the search covers the music you play.'
      : 'Without lookups you can still import your history, open a shared playlist or try the sample.') };
  const title = source === 'spotify' ? 'On Spotify' : 'All music';
  return { title, waiting: source === 'spotify' ? 'Searching Spotify' : 'Searching all music', result: (async () => {
    await new Promise((r) => setTimeout(r, 350));
    if (late()) return { found: [] };
    try { return { found: await catalog.search(query, known) }; } catch (error) { return { found: [], problem: error.message }; }
  })() };
}

/** Type a song, artist or genre to build around it. The first-run screen passes its own `pick`, as it has no recipe yet. */
let quiet = false; // true while focus returns to the field after a choice: the answer is on screen, so no list covers it
export function startField(recipe = current().recipe, pick = null) {
  const id = 'start-list', known = state.summary.ready;
  const input = h('input', { type: 'text', role: 'combobox', autocomplete: 'off', 'aria-expanded': 'false', 'aria-controls': id, 'aria-autocomplete': 'list', 'aria-label': known ? 'Start from a song, artist or genre' : 'Start from a song or an artist', placeholder: recipe.seeds.length ? 'Add another' : known ? 'Start from a song, artist or genre' : 'Any song or artist you like' });
  const results = h('div', { class: 'results', id, role: 'listbox', hidden: true, 'aria-label': 'Suggestions' });
  let items = [], active = -1, asked = 0, skip = 0, wanted = false; // `wanted`: Enter was pressed while better answers may be on their way
  const close = () => { results.hidden = true; input.setAttribute('aria-expanded', 'false'); };
  const choose = (item) => {
    if (item.stay) return item.stay();
    close();
    if (item.run) return item.run();
    if (pick) { recentStarts.add(item.seed); return pick(item.seed); }
    if (recipe.seeds.some((s) => s.type === item.seed.type && (s.key || s.name) === (item.seed.key || item.seed.name))) return;
    recentStarts.add(item.seed);
    quietly(() => update({ seeds: [...recipe.seeds, item.seed].slice(-6), friend: undefined }));
  };
  const mark = (n) => { active = n; showMarked(input, results, n); };
  const option = (item, i) => h('div', { class: 'result', role: 'option', id: 'start-' + i, 'aria-selected': 'false', onMousedown: (e) => { e.preventDefault(); choose(item); } }, item.seed?.type === 'song' ? art(item.seed, { wait: input.value.trim() ? 400 : 0 }) : icon(item.glyph), h('span', {}, h('b', {}, item.title), h('small', {}, item.detail)), item.plays ? h('em', { class: 'figures' }, plural(item.plays, 'play')) : h('span', {}));
  function draw(groups, waiting) {
    let n = 0;
    items = groups.flatMap(([, list]) => list);
    results.replaceChildren(...groups.filter(([, list]) => list.length).flatMap(([name, list]) => [name && h('h3', { role: 'presentation' }, name), ...list.map((item) => option(item, n++))]).filter(Boolean), ...(waiting ? [h('p', { class: 'result hint', role: 'option', 'aria-disabled': 'true' }, waiting)] : []));
    results.hidden = false; input.setAttribute('aria-expanded', 'true');
  }
  async function show() {
    wanted = false;
    const run = ++asked, query = input.value.trim(), late = () => run !== asked || document.activeElement !== input;
    if (!query) {
      const recent = recentStarts.list().filter((s) => !recipe.seeds.some((x) => (x.key || x.name) === (s.key || s.name))), taken = new Set(recent.map((s) => s.key)), songs = (await ask('starters', { skip })).filter((t) => !taken.has(t.key));
      if (late()) return;
      const plain = !pick && !recipe.friend && !recipe.seeds.length && !recipe.period && !recipe.moment;
      const ready = (plain && state.summary.ideas || []).map((x) => ({ glyph: 'listening', title: x.title, detail: x.detail, run: () => update(x.recipe) }));
      draw([['From your listening', ready], [recent.length && 'Recent', recent.map((seed) => ({ glyph: { song: 'song', artist: 'artist', genre: 'tag' }[seed.type], title: seed.title || seed.name, detail: seed.artist || (seed.type === 'genre' ? 'Genre' : 'Artist'), seed }))],
        [(recent.length || ready.length) && songs.length && 'Suggestions', [...songs.map(songItem), ...(songs.length ? [{ glyph: 'again', title: 'Show other suggestions', detail: known ? 'More of your favorites' : 'More well-known songs', stay: () => { skip += 6; show(); } }] : []), ...(recipe.friend || !known ? [] : [{ glyph: 'friend', title: 'Blend with a friend', detail: 'Open their taste card, a small file with no listening history in it', run: openShared }])]]]);
      return mark(-1);
    }
    const { songs, artists, genres } = await ask('search', { query });
    if (late()) return;
    const genreItem = (g) => ({ glyph: 'tag', title: g, detail: 'Genre', seed: { type: 'genre', name: g } });
    const mine = ['', [...artists.slice(0, 3).map(artistItem), ...songs.slice(0, 6).map(songItem), ...genres.map(genreItem)]];
    const more = everywhere(query, songs, late, () => { input.focus(); show(); });
    const nothing = more.offer ? more.hint : mine[1].length ? '' : known ? 'Nothing in your history matches “' + query + '”.' : 'Keep typing the name of a song';
    draw([...inOrder(query, mine), ['', more.offer ? [more.offer] : []]], more.waiting || nothing);
    mark(firstMarked(items, more.waiting));
    const { found, problem } = await more.result;
    if (late() || more.offer || !more.waiting) return;
    const chosen = items[active]; // what is marked stays marked where it lands, so Enter never takes something else
    const artistsToo = known ? [] : performers(query, found), offer = (several) => artistsToo.filter((a) => a.several === several).map(artistItem);
    mine[1].push(...offer(true));
    draw([...inOrder(query, mine, [more.title, found.map(songItem)]), ['Or start from the artist', offer(false)]], problem || (mine[1].length || found.length ? '' : 'Nothing matches “' + query + '”.'));
    mark(items.length ? Math.max(0, items.indexOf(chosen)) : -1);
    if (wanted && items[0]) choose(items[0]);
  }
  input.addEventListener('input', show); input.addEventListener('focus', () => { if (!quiet) show(); }); input.addEventListener('blur', close);
  input.addEventListener('click', () => { if (results.hidden) show(); });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (results.hidden) show(); else if (items.length) mark(nextMarked(e.key, active, items.length)); }
    else if (e.key === 'Enter' && !results.hidden && (items[active] || input.value.trim())) { e.preventDefault(); if (items[active]) choose(items[active]); else wanted = true; }
    else if (e.key === 'Escape') { if (!results.hidden) { e.stopPropagation(); close(); } }
    else if (e.key === 'Backspace' && !input.value && recipe.seeds.length) drop(recipe.seeds.at(-1));
  });
  const drop = (seed) => quietly(() => update({ seeds: recipe.seeds.filter((s) => s !== seed) }));
  const chip = (text, remove, artist) => h('span', { class: 'chip' }, artist ? artistName(artist) : h('span', {}, text), iconButton('Remove ' + text, 'close', remove));
  return h('div', { class: 'start' }, icon('search'),
    recipe.friend && chip('With ' + recipe.friend.name, () => update({ friend: undefined })),
    recipe.period && chip(periodName(recipe.period), () => update({ period: null })),
    recipe.seeds.map((s) => chip(s.type === 'song' ? s.title + ' by ' + s.artist : s.name, () => drop(s), s.type === 'artist' && s)), input, results);
}
function quietly(change) {
  quiet = true;
  try { change(); page.start?.querySelector('input')?.focus(); } finally { quiet = false; }
}
export const songItem = ({ key, title, artist, uri, durationMs, plays, near, famous }) =>
  ({ glyph: 'song', title, detail: artist, plays, near, famous, seed: { type: 'song', key, title, artist, uri, ...(durationMs ? { durationMs } : {}) } });
const artistItem = ({ key, name, plays, near }) => ({ glyph: 'artist', title: name, detail: 'Artist', plays, near, seed: { type: 'artist', key, name } });

/* Playlist */
/** Lives as long as the page, so a playlist arriving mid-word never takes the name away from whoever is typing it. */
function nameField(playlist) {
  let before = null; // how it was when typing began, so undo takes back the whole name and not one letter
  const take = () => {
    if (!before) { remember(); before = history.at(-1); }
    const typed = name.value.replace(/\s+/g, ' ').trim();
    playlist.named = !!typed; playlist.name = typed || nameFor(playlist.recipe);
    page.head.querySelector('.strip-name > span').textContent = playlist.name;
    save(playlist);
  };
  const leave = () => {
    if (before && before.name === playlist.name) { playlist.named = before.named; if (history.at(-1) === before) history.pop(); }
    before = null; name.value = playlist.name;
  };
  // Saved while typing: a window closed in the middle of a word keeps the word.
  const name = h('textarea', { class: 'name', rows: 1, 'aria-label': 'Playlist name', maxLength: 100, spellcheck: false, onInput: take,
    onChange: () => { take(); leave(); }, onBlur: leave, onKeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); name.blur(); } } });
  return name;
}
/** Narrows the list on screen. The playlist itself does not change. */
function findField() {
  return h('input', { type: 'search', class: 'find-song', placeholder: 'Find in this playlist', 'aria-label': 'Find in this playlist', autocomplete: 'off', spellcheck: false, onInput: () => filterSongs(), onKeydown: (e) => { if (e.key === 'Escape' && page.find.value) { e.stopPropagation(); page.find.value = ''; filterSongs(); } } });
}
function filterSongs() {
  const query = fold(page.find.value.trim()), { tracks } = current(), rows = [...page.list.children];
  let shown = 0;
  rows.forEach((node, i) => { node.hidden = !!query && !fold(tracks[i].title + ' ' + tracks[i].artist).includes(query); if (!node.hidden) shown++; });
  page.find.hidden = tracks.length < 8;
  if (query && !rows.some((r) => !r.hidden && r.tabIndex === 0)) { for (const r of rows) r.tabIndex = -1; const first = rows.find((r) => !r.hidden); if (first) first.tabIndex = 0; }
  page.list.dataset.empty = query && !shown ? 'No song here matches “' + page.find.value.trim() + '”.' : '';
}
export function focusFind() { if (!hasEditor() || page.find.hidden) return false; page.picking.clear(); page.find.focus(); page.find.select(); return true; }
function drawPlaylist() {
  const playlist = current(), { tracks } = playlist, focus = page.list.contains(document.activeElement) ? document.activeElement.closest('.track')?.dataset.key : null;
  const total = tracks.reduce((sum, t) => sum + (t.durationMs || 210000), 0), artists = new Set(tracks.map((t) => artistKey(t.artist))).size, fresh = tracks.filter((t) => t.isNew).length;
  if (document.activeElement !== page.name) page.name.value = playlist.name;
  if (!page.head.firstChild) { page.head.append(page.sleeve.root, h('p', { class: 'strip-name', 'aria-hidden': 'true' }, h('span', {})), h('div', { class: 'about' }, page.start, page.name, h('p', { class: 'meta figures', 'aria-live': 'polite' }), h('div', { class: 'actions' }))); page.tools.append(h('div', { class: 'change' }), page.find, page.picking.bar); }
  page.head.querySelector('.strip-name > span').textContent = playlist.name;
  page.sleeve.show(tracks, online.on(), online.on() || state.summary.sample || !tracks.length ? null : button('Show covers', () => askOnline(drawPlaylist), { glyph: 'image' }));
  const locked = tracks.filter((t) => t.locked).length;
  const length = (tracks.some((t) => !t.durationMs) ? 'About ' : '') + duration(total);
  const facts = [plural(tracks.length, 'song'), length, plural(artists, 'artist'),
    fresh && fresh + ' new to you', locked && locked + ' locked'].filter(Boolean);
  page.head.querySelector('.meta').textContent = tracks.length ? facts.join(', ') : isDraft() && !page.result ? '' : 'No songs';
  const actions = () => page.head.querySelector('.actions');
  keepFocus(actions, () => actions().replaceWith(h('div', { class: 'actions' },
      button('Send to Spotify', () => sendToSpotify(playlist, () => save(playlist)), { kind: 'primary', disabled: !tracks.length }),
      button('YouTube', () => sendToYouTube(playlist, () => save(playlist)), { disabled: !tracks.length }),
      isDraft() && button('Keep', keepIt, { glyph: 'keep', disabled: !tracks.length }),
      button('Share or export', (e) => menu(e.currentTarget, exports(playlist), { label: 'Share or export' }), { 'aria-haspopup': 'menu', disabled: !tracks.length }),
      iconButton('More', 'more', (e) => more(e.currentTarget), { 'aria-haspopup': 'menu' }))));
  drawTools();
  page.notes.replaceChildren(...(isDraft() ? (page.result || []).map(describeNote).filter(Boolean) : []));
  const covers = new Map([...page.list.querySelectorAll('.track:has(.art.filled)')].map((n) => [n.dataset.key, n.querySelector('.listen')]));
  glide(page.list, () => {
    page.list.replaceChildren(...tracks.map((t, i) => row(t, i, covers.get(t.key))));
    page.picking.draw();
  }, page.anew);
  page.anew = false;
  const below = () => [button('Add a song', pickSong, { glyph: 'plus' }), online.on() && h('span', { class: 'hint' }, 'Covers from Spotify and the Cover Art Archive')];
  page.foot.replaceChildren(...(tracks.length ? below().filter(Boolean) : page.drawn || !isDraft() ? [emptied()] : []));
  page.drawn ||= tracks.length > 0;
  if (tracks.length < 8) page.find.value = '';
  filterSongs();
  if (focus) page.list.querySelector(`[data-key="${CSS.escape(focus)}"]`)?.focus({ preventScroll: true });
}
/** Above the songs: other ones, and the choices few people need. */
function drawTools() {
  const playlist = current(), { recipe, tracks } = playlist, change = () => page.tools.firstChild;
  const extra = [recipe.moment, recipe.perArtist !== 3, recipe.order !== 'flow', recipe.adventure !== 0.5, recipe.onlySeeds].filter(Boolean).length;
  const another = () => replaceDraft({ id: 'draft', name: '', tracks: [], sent: {},
    recipe: { ...newRecipe(), ...recipe, salt: Date.now() % 1e6, exclude: [], avoid: remembering([], tracks) } });
  keepFocus(change, () => change().replaceWith(h('div', { class: 'change' }, isDraft()
    ? [button('Different songs', again, { glyph: 'again', disabled: !tracks.length }),
      button(extra ? 'Options, ' + extra + ' set' : 'Options', (e) => options(e.currentTarget),
        { kind: 'quiet', glyph: 'make', 'aria-haspopup': 'dialog', dataset: { name: 'options' } })]
    : button('Make another like this', another, { glyph: 'again' }))));
}
/** Every song was taken out. Say what can be done next instead of leaving the page blank. */
const emptied = () => h('div', { class: 'empty' }, h('h2', {}, 'No songs here'), h('div', { class: 'row' },
  button('Add a song', pickSong, { kind: 'primary', glyph: 'plus' }),
  isDraft() && (state.summary.ready || current().recipe.seeds.length > 0) && button('Fill it again', recompose, { glyph: 'again' }),
  history.length > 0 && button('Undo', undo)));

export function titleLink(track) {
  const a = h('a', { href: spotifyUrl(track), target: '_blank', rel: 'noopener noreferrer', tabIndex: -1, title: 'Open in Spotify' }, track.title);
  a.draggable = false; // dragging a title moves the song, not the link
  return a;
}
/** The picture of a song opens it where it can be heard. The title does the same for keyboards and screen readers. */
export const listen = (track, options) => toSpotify(track, 'listen', art(track, options));
function toSpotify(track, name, ...body) {
  const a = h('a', { class: name, href: spotifyUrl(track), target: '_blank', rel: 'noopener noreferrer', tabIndex: -1, 'aria-hidden': 'true', title: 'Listen on Spotify' }, ...body);
  a.draggable = false;
  return a;
}
/**
 * Where a song is now, or -1. The list can change while a menu is open or an answer is on its way, so everything done to a
 * song asks again instead of remembering its row number. A playlist that is no longer on screen is left alone.
 */
function placeOf(track, playlist = current()) {
  if (!track || current() !== playlist) return -1;
  const { tracks } = playlist, at = tracks.indexOf(track);
  return at >= 0 ? at : tracks.findIndex((t) => t.key === track.key);
}
const act = (track, run, playlist = current()) => () => { const at = placeOf(track, playlist); if (at >= 0) run(at); };
/** The reason as a row has room for it: names without what stands in brackets, and one song instead of two long ones. */
function reasonOf({ reason, because }) {
  const short = (text) => text.replace(/\s*[([][^)\]]*[)\]]/g, ''), text = short(reason?.text || '');
  return text.length > 60 && reason.kind === 'new' && because?.length > 1 ? 'Goes with ' + short(because[0]) : text;
}
/** `cover` is the picture this song already has on screen, so it does not load again. */
function row(track, index, cover) {
  const locked = !!track.locked, why = reasonOf(track);
  const node = h('li', { class: 'track' + (locked ? ' locked' : ''), dataset: { key: track.key }, tabIndex: index ? -1 : 0, draggable: true, 'aria-label': `${index + 1}. ${track.title} by ${track.artist}. ${track.reason?.text || ''}${locked ? '. Locked' : ''}` },
    toSpotify(track, 'track-number', h('span', {}, index + 1), icon('play')), cover || listen(track),
    h('div', { class: 'track-main' }, h('b', {}, titleLink(track)), h('span', {}, artistName(track, { tabIndex: -1 }))),
    h('span', { class: 'track-why', title: track.reason?.text }, track.isNew && why !== 'New to you' && h('b', { class: 'track-new' }, 'New. '), why),
    h('span', { class: 'track-length figures' }, track.durationMs ? clock(track.durationMs) : ''),
    h('div', { class: 'track-actions' },
      isDraft() && iconButton(locked ? 'Unlock' : 'Lock in place (L)', locked ? 'lock' : 'unlock', act(track, toggleLock), { class: 'icon-button later', 'aria-pressed': String(locked), tabIndex: -1 }),
      iconButton('Swap for another song (S)', 'swap', (e) => swap(track, e.currentTarget), { tabIndex: -1, dataset: { action: 'swap' } }),
      iconButton('Remove (Del)', 'close', act(track, removeTrack), { tabIndex: -1 }),
      iconButton('More for ' + track.title, 'more', (e) => rowMenu(track, e.currentTarget), { tabIndex: -1, 'aria-haspopup': 'menu' })));
  node.track = track;
  return node;
}

function wireList(list) {
  const at = (e) => placeOf(e.target.closest('.track')?.track);
  list.addEventListener('keydown', (e) => {
    const i = at(e), node = e.target.closest('.track');
    if (i < 0) return;
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (step && e.altKey) { e.preventDefault(); move(i, i + step); return; }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (step) { e.preventDefault(); focusRow(i + step, step); return; }
    if (e.target !== node) { if (e.key === 'ArrowLeft') { e.preventDefault(); (e.target.previousElementSibling || node).focus(); } if (e.key === 'ArrowRight') { e.preventDefault(); e.target.nextElementSibling?.focus(); } return; }
    const run = { l: () => isDraft() && toggleLock(i), s: () => swap(node.track, node.querySelector('[aria-label^="Swap"]')), Delete: () => removeTrack(i), Backspace: () => removeTrack(i), Home: () => focusRow(0), End: () => focusRow(list.children.length - 1), Enter: () => rowMenu(node.track, node.querySelector('.track-actions > :last-child')), ArrowRight: () => node.querySelector('.track-actions button').focus() }[e.key.length === 1 ? e.key.toLowerCase() : e.key];
    if (run) { e.preventDefault(); run(); }
  });
  list.addEventListener('contextmenu', (e) => { const node = e.target.closest('.track'); if (node) { e.preventDefault(); rowMenu(node.track, node.querySelector('.track-actions > :last-child')); } });
  let held = null; // a song takes the place of the row it is dropped on, so every place can be reached, first and last too
  list.addEventListener('dragstart', (e) => { held = e.target.closest('.track')?.track; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', held?.title || ''); e.target.classList.add('dragging'); });
  list.addEventListener('dragover', (e) => { const from = placeOf(held); if (from < 0) return; e.preventDefault(); list.querySelector('.landing')?.classList.remove('landing', 'below'); const to = at(e); if (to >= 0 && to !== from) list.children[to].classList.add('landing', ...(to > from ? ['below'] : [])); });
  list.addEventListener('drop', (e) => { const from = placeOf(held); if (from < 0) return; e.preventDefault(); e.stopPropagation(); const to = at(e); if (to >= 0) place(from, to); });
  list.addEventListener('dragend', () => { held = null; list.querySelectorAll('.dragging, .landing').forEach((n) => n.classList.remove('dragging', 'landing', 'below')); });
}
function focusRow(i, step = 0) {
  const rows = [...page.list.children];
  while (step && rows[i]?.hidden) i += step;
  if (step && !rows[i]) return;
  const at = Math.max(0, Math.min(rows.length - 1, i)), node = rows.slice(at).find((r) => !r.hidden) || rows.slice(0, at).findLast((r) => !r.hidden);
  if (!node) return;
  for (const r of rows) r.tabIndex = -1;
  node.tabIndex = 0; node.focus();
}
/** The places a change is for: every chosen song when this one is among them, otherwise only this one. */
function meant(i) {
  const { tracks } = current(), { keys } = page.picking;
  return keys.has(tracks[i]?.key) ? tracks.flatMap((t, n) => (keys.has(t.key) ? [n] : [])) : [i];
}
/** What the chosen songs can do together. */
function forChosen() {
  const { tracks } = current(), { keys } = page.picking, first = () => tracks.findIndex((t) => keys.has(t.key));
  const locked = tracks.every((t) => t.locked || !keys.has(t.key));
  return [...(isDraft() ? [[locked ? 'Unlock' : 'Lock', locked ? 'lock' : 'unlock', () => toggleLock(first())]] : []),
    ['Move to top', 'upload', () => place(first(), 0)], ['Remove', 'close', () => removeTrack(first())]];
}
function toggleLock(i) {
  remember();
  const { tracks } = current(), at = meant(i), locked = !at.every((n) => tracks[n].locked);
  for (const n of at) tracks[n].locked = locked;
  edited(); focusRow(i);
  if (locked) for (const n of at) page.list.children[n]?.classList.add('just-locked');
  // The row and header show the lock. Leave any outstanding removal Undo available.
}
/** One place up or down for the songs meant. While the list is filtered, past the next song on show. */
function move(i, to) {
  const step = Math.sign(to - i), rows = [...page.list.children];
  if (!rows.some((r) => r.hidden)) return arranged(i, (tracks, at) => nudge(tracks, at, step));
  while (rows[to]?.hidden) to += step;
  if (rows[to]) place(i, to);
}
/** The songs meant go where another one stands. */
const place = (i, to) => arranged(i, (tracks, at) => gather(tracks, at, to));
/** A song moved by hand stays where it was put. */
function arranged(i, change) {
  const playlist = current(), { tracks } = playlist, at = meant(i), moved = new Set(at.map((n) => tracks[n].key)), track = tracks[i];
  const next = change(tracks, at);
  if (next.every((t, n) => t === tracks[n])) return;
  remember();
  const held = isDraft() ? next.filter((t) => moved.has(t.key) && !t.locked).map((t) => t.key) : [];
  playlist.tracks = next.map((t) => (moved.has(t.key) ? { ...t, locked: isDraft() || t.locked } : t));
  edited(); focusRow(next.indexOf(track)); sayHeld(held);
}
/** A song put somewhere by hand is locked there. Its own row says so for a moment, where the person is looking. */
function sayHeld(keys) {
  for (const why of [...page.list.children].filter((r) => keys.includes(r.dataset.key)).map((r) => r.querySelector('.track-why'))) {
    const usual = [...why.childNodes];
    why.classList.add('held'); why.replaceChildren('Stays here when the songs change');
    setTimeout(() => { why.classList.remove('held'); why.replaceChildren(...usual); }, 5000);
  }
}
function removeTrack(i) {
  remember();
  const before = history.at(-1), playlist = current(), at = new Set(meant(i)), out = playlist.tracks.filter((_, n) => at.has(n)), keys = out.map((t) => t.key);
  playlist.tracks = playlist.tracks.filter((_, n) => !at.has(n));
  playlist.recipe.exclude = [...(playlist.recipe.exclude || []), ...keys].slice(-500);
  playlist.recipe.seeds = playlist.recipe.seeds?.filter((s) => !keys.includes(s.key)) || [];
  if (isDraft()) { drawRecipe(); ask('shown', { keys }); }
  edited(); focusRow(Math.min(...at));
  withdraw = toast(out.length > 1 ? `Removed ${out.length} songs.` : 'Removed “' + out[0].title + '”.',
    { label: 'Undo', run: () => bringBack(playlist, before, keys) });
}
/** Takes back this removal and nothing else, also after other changes or from another page. */
function bringBack(playlist, before, keys) {
  const here = page?.root.isConnected && current() === playlist;
  if (here && history.at(-1) === before) return undo();
  if (playlist !== state.draft && !state.playlists.includes(playlist)) return;
  if (here) remember();
  const { recipe } = playlist, seeds = recipe.seeds || [];
  const shown = playlist.tracks;
  playlist.tracks = putBack(shown, before.tracks, keys);
  recipe.exclude = recipe.exclude.filter((k) => !keys.includes(k) || before.recipe.exclude?.includes(k));
  recipe.seeds = [...seeds, ...(before.recipe.seeds || []).filter((s) => keys.includes(s.key) && !seeds.some((x) => x.key === s.key))];
  if (!here) return save(playlist);
  if (isDraft()) drawRecipe();
  edited(); standOn(shown);
}
async function swap(track, anchor) {
  const playlist = current(), box = h('div', { class: 'swap' }, h('p', { class: 'hint' }, 'Finding songs that fit here'));
  const panel = popover(anchor, box, { align: 'end', label: 'Swap ' + track.title });
  try {
    const list = await ask('alternatives', { recipe: playlist.recipe, tracks: playlist.tracks, index: placeOf(track, playlist) });
    box.replaceChildren(...(list.length ? list.map((t) => h('button', { type: 'button', class: 'result', onClick: () => { panel.hidePopover(); const i = placeOf(track, playlist); if (i < 0) return; remember(); playlist.tracks[i] = { ...t, locked: isDraft() }; edited(); focusRow(i); if (isDraft()) sayHeld([t.key]); } }, art(t), h('span', {}, h('b', {}, t.title), h('small', {}, t.artist)), h('span', {}))) : [h('p', { class: 'hint' }, state.summary.ready ? 'Nothing else in your history fits this spot.' : 'Nothing else was found for this spot.')]));
    if (panel.isConnected) { const r = panel.getBoundingClientRect(); if (r.bottom > innerHeight - 8) panel.style.top = Math.max(8, innerHeight - r.height - 8) + 'px'; }
    box.querySelector('button')?.focus();
  } catch (error) { box.replaceChildren(h('p', { class: 'hint' }, error.message)); }
}
function rowMenu(track, anchor) {
  const playlist = current(), i = placeOf(track, playlist), here = (run) => act(track, run, playlist);
  if (i < 0) return;
  const know = (refused) => { state.summary = { ...state.summary, refused }; };
  const noted = async (task) => { try { await task(); } catch { toast('This could not be saved on this device. Try again.'); } };
  const say = (value, text) => noted(async () => {
    const { said, refused } = await ask('feedback', { track, value });
    know(refused);
    if (value > 0 || !refused.songs.some((t) => t.key === track.key)) return toast(text);
    toast(`“${track.title}” stays out of new playlists from now on.`, placeOf(track, playlist) >= 0 && current() === playlist
      && { label: 'Remove here too', run: here(removeTrack) }, { label: 'Undo', run: () => noted(async () => {
      know(await ask('takeBack', said));
      toast('Taken back.');
    }) });
  });
  const never = async (type, key, name) => {
    const summary = await ask('taste', { group: 'never', type, key, name, on: true });
    state.summary = { ...state.summary, never: summary.never };
    here((at) => { page.picking.clear(); removeTrack(at); })();
    toast(name + ' will not be suggested again. Change this in Settings.');
  };
  menu(anchor, [
    { label: 'Build around this song', glyph: 'make', run: () => startWith({ seeds: [{ type: 'song', key: track.key, title: track.title, artist: track.artist, uri: track.unchecked ? undefined : track.uri }] }) },
    { label: 'Go to ' + track.artist, glyph: 'artist', run: () => visit(track) },
    { label: 'Open in Spotify', glyph: 'open', run: () => open(spotifyUrl(track), '_blank', 'noopener') },
    '-',
    { label: 'More like this', glyph: 'plus', run: () => say(1, 'Noted. Future playlists will lean this way.') },
    { label: 'Less like this', glyph: 'less', run: () => say(-1, 'Noted. This will come up less.') },
    '-',
    { label: 'Move up', hint: 'Alt Up', disabled: !i, run: here((at) => move(at, at - 1)) },
    { label: 'Move down', hint: 'Alt Down', disabled: i === playlist.tracks.length - 1, run: here((at) => move(at, at + 1)) },
    { label: 'Remove', glyph: 'close', hint: 'Del', run: here(removeTrack) },
    { label: 'Never suggest this song', run: () => never('songs', track.key, '“' + track.title + '”') },
    { label: 'Never suggest ' + track.artist, run: () => never('artists', artistKey(track.artist), track.artist) },
  ], { align: 'end', label: track.title });
}
async function keepIt() {
  const here = page;
  if (here.keeping) return; // a double click keeps one playlist
  here.keeping = true;
  try {
    const saved = await keep(current());
    go('playlist', saved.id);
    toast('Kept in your playlists.');
  } catch { toast('This playlist could not be kept. Try again.'); } finally { here.keeping = false; }
}

const attempt = (task) => async () => { try { await task(); } catch (error) { toast(error.message); } };
const pickSong = () => openSearch({ title: 'Add a song', songsOnly: true, pick: addTrack });
const exports = (playlist) => [
  { label: 'Share with a friend', glyph: 'friend', run: attempt(() => { download(playlist.name, '.playlist.json', encodePlaylist(playlist.name, playlist.tracks), 'application/json'); toast('Saved a file you can send. It holds song names only, none of your history.'); }) },
  { label: 'Export as spreadsheet', glyph: 'file', hint: 'With play counts', run: attempt(() => download(playlist.name, '.csv', '\ufeff' + toCsv(playlist.tracks), 'text/csv')) },
  { label: 'Export song links', glyph: 'file', run: attempt(() => download(playlist.name, '.txt', toLinks(playlist.tracks), 'text/plain')) },
  { label: 'Copy as text', glyph: 'file', run: attempt(async () => { await navigator.clipboard.writeText(playlist.tracks.map((t, i) => `${i + 1}. ${t.title} by ${t.artist}`).join('\n')); toast('Copied.'); }) },
];
function more(anchor) {
  const playlist = current();
  menu(anchor, [
    { label: 'Add a song', glyph: 'plus', run: pickSong },
    { label: 'Undo', glyph: 'swap', hint: 'Ctrl Z', disabled: !history.length, run: undo },
    '-',
    isDraft() ? { label: 'Start over', glyph: 'again', run: () => update({}, { fresh: true }) }
      : { label: 'Delete playlist', glyph: 'close', danger: true, run: attempt(async () => { await removePlaylist(playlist.id); go('make'); toast('Deleted “' + playlist.name + '”.', { label: 'Undo', run: () => addPlaylist(playlist) }); }) },
  ], { align: 'end', label: 'Playlist' });
}
export function addTrack(track) {
  const { tracks } = current(), key = track.key || songKey(track.artist, track.title);
  if (tracks.some((t) => t.key === key)) return toast('“' + track.title + '” is already in this playlist.');
  remember();
  tracks.push({ ...track, key, plays: undefined, locked: isDraft(), reason: { kind: 'added', text: 'You added this' } });
  edited();
  toast('Added “' + track.title + '”.');
}
export const redraw = () => { if (page?.root.isConnected) drawPlaylist(); };
export const hasEditor = () => !!page?.root.isConnected;
