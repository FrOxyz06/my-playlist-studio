import { MOMENTS, remembering } from '../core/compose.js';
import { arrange } from '../core/search.js';
import { encodePlaylist, spotifyUrl, toCsv, toLinks } from '../core/share.js';
import { artistKey, fold, songKey } from '../core/text.js';
import { button, clock, download, duration, h, icon, iconButton, keepFocus, menu, plural, popover, segmented, select, field, toast } from './kit.js';
import { addPlaylist, ask, catalog, colorOf, keep, nameFor, newRecipe, online, periodName, periodSelect, recentStarts, removePlaylist, saveSoon, state } from './state.js';
import { widen } from './advice.js';
import { createQueue } from './queue.js';
import { sleeve } from './sleeve.js';
import { askOnline, openShared, openSearch } from './app.js';
import { sendToSpotify, sendToYouTube } from './send.js';

const FLAVORS = [['favorites', 'Favorites', 'The ones you return to'], ['lately', 'Lately', 'Most played in your latest weeks'], ['forgotten', 'Forgotten', 'Loved, but not played for two months'], ['surprise', 'Surprise me', 'Anything you know, mixed up']];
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
  page = { playlist: own, list: h('ol', { class: 'tracks', 'aria-label': 'Songs' }), head: h('div', { class: 'playlist-head' }), sleeve: sleeve(colorOf, (track, wanted, patient) => coverOf(track, wanted, patient, true), (tone) => page.root?.style.setProperty('--tone', tone)), name: nameField(own), find: findField(), tools: h('div', { class: 'tools' }), notes: h('div', {}), foot: h('div', { class: 'list-end' }), root: null, run: 0 };
  page.start = playlist ? null : startField();
  page.root = h('div', { class: 'studio' }, h('h1', { class: 'hidden' }, playlist ? 'Kept playlist' : 'Make a playlist'), h('section', { class: 'pane', 'aria-label': 'The playlist' }, page.head), playlist ? null : recipeBar(), h('div', { class: 'songs' }, page.tools, page.notes, page.list, page.foot));
  wireList(page.list);
  main.replaceChildren(page.root);
  drawPlaylist();
  if (!playlist && (own.stale || !own.tracks.length)) recompose(); // also finishes what was interrupted by leaving
}

/** Change the recipe and rebuild at once. There is no "generate" step to remember. */
export function update(changes, { fresh = false } = {}) {
  const playlist = current();
  if (!isDraft()) return;
  // With no history, a playlist needs something to start from.
  if (!state.summary.ready && !(changes.seeds || (fresh ? [] : playlist.recipe.seeds)).length) { state.draft = null; removePlaylist('draft'); return page.go(); }
  remember();
  if (fresh) { playlist.tracks = []; playlist.recipe = newRecipe({ length: playlist.recipe.length, perArtist: playlist.recipe.perArtist }); playlist.named = false; playlist.sent = {}; }
  Object.assign(playlist.recipe, { avoid: [] }, changes); // another recipe may bring back any song
  playlist.stale = true;
  save(); // at once, so a window closed during a slow search opens with this choice and builds it then
  drawRecipe();
  recompose();
}
/** Start a new playlist from anywhere in the app. */
export function startWith(changes, go) {
  if (state.view === 'make' && isDraft() && page.root.isConnected) return update(changes, { fresh: true });
  replaceDraft({ id: 'draft', name: '', recipe: newRecipe(changes), tracks: [], sent: {} }, go);
}
/** There is one unkept playlist at a time. Replacing it from another screen can be undone. */
function replaceDraft(draft, go) {
  const old = state.draft;
  state.draft = draft;
  saveSoon(draft);
  go();
  if (old?.tracks.length) toast('Started a new playlist.', { label: 'Bring back the last one', run: () => { state.draft = old; saveSoon(old); go(); } });
}
function drawRecipe() {
  keepFocus(() => page.start, () => { const old = page.start; page.start = startField(); old.replaceWith(page.start); });
  keepFocus(() => page.recipe, () => page.recipe.replaceWith(recipeBar()));
}

const snapshot = () => structuredClone({ name: current().name, named: current().named, recipe: current().recipe, tracks: current().tracks, stale: !!current().stale });
const remember = () => { history.push(snapshot()); if (history.length > 50) history.shift(); };
export function undo() {
  const last = history.pop();
  if (!last || !page?.root.isConnected) return false;
  Object.assign(current(), last);
  if (isDraft()) drawRecipe();
  edited();
  return true;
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
    playlist.tracks = tracks; playlist.stale = false;
    if (!playlist.named) playlist.name = nameFor(recipe);
    if (recipe.newness > 0 && !online.on() && !state.summary.sample) notes.unshift({ kind: 'online' });
    here.result = notes;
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
  if (!state.summary.ready && n.kind === 'few-new') return null;
  if (!state.summary.ready && n.kind === 'short') return online.on() ? note('search', 'Found ' + plural(n.got, 'song') + ' of ' + n.wanted + '. Add another starting song for more.') : null;
  if (n.kind === 'online') return note('search', 'New music needs online lookups. Song and artist names are sent to free music databases, never your history.', button('Turn on', async () => { await online.set(true); recompose(); }));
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
/** A choice with its name above it, and beside the name what is chosen now. */
const control = (label, now, ...body) => h('div', { class: 'control' }, h('p', { class: 'control-label' }, h('b', {}, label), now && h('span', {}, now)), ...body);
function recipeBar() {
  const { recipe } = current(), seeded = recipe.seeds.length > 0 || !!recipe.friend;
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
  const extra = [recipe.moment, recipe.perArtist !== 3, recipe.order !== 'flow', recipe.adventure !== 0.5, recipe.onlySeeds].filter(Boolean).length;
  page.recipe = h('section', { class: 'recipe', 'aria-label': 'What goes in' },
    h('div', { class: 'controls' },
      known && !recipe.friend && control('Your songs', FLAVORS.find(([key]) => key === recipe.flavor)?.[2], segmented('flavor', 'Your songs', FLAVORS, recipe.flavor, (flavor) => update({ flavor }))),
      known && !recipe.friend && control('New music', out, h('div', { class: 'newness' }, range)),
      control('Length', plural(recipe.length, 'song'), lengths),
      button(extra ? 'Options, ' + extra + ' set' : 'Options', (e) => options(e.currentTarget), { kind: 'quiet', glyph: 'make', 'aria-haspopup': 'dialog', dataset: { name: 'options' } })),
    !seeded && !recipe.period && !recipe.moment && state.summary.ideas?.length ? h('div', { class: 'ideas' }, h('span', {}, 'Or try'), state.summary.ideas.map((idea) => h('button', { type: 'button', title: idea.detail, onClick: () => update(idea.recipe) }, idea.title))) : null);
  return page.recipe;
}
function options(anchor) {
  const { recipe } = current();
  popover(anchor, h('div', { class: 'options' },
    state.summary.ready && !recipe.friend && field('Music you played in', periodSelect(recipe.period, (period) => update({ period }))),
    state.summary.ready && field('Time of day', select([['', 'Any time'], ...Object.entries(MOMENTS).map(([k, m]) => [k, m.label])], recipe.moment || '', (v) => update({ moment: v || null }))),
    recipe.seeds.some((s) => s.type === 'artist') && recipe.seeds.every((s) => s.type === 'artist') && field('Songs by', select([['', 'The artists you chose and others that fit'], ['1', 'Only the artists you chose']], recipe.onlySeeds ? '1' : '', (v) => update({ onlySeeds: !!v }))),
    field('Most songs by one artist', select([1, 2, 3, 4, 5, 8, 200].map((n) => [n, n === 200 ? 'No limit' : String(n)]), recipe.perArtist, (v) => update({ perArtist: +v }))),
    field('Order', select([['flow', 'Songs that fit side by side'], ['ranked', 'Best match first'], ['shuffle', 'Shuffled']], recipe.order, (v) => update({ order: v }))),
    field('New music comes from', select([[0.15, 'Mostly artists you know'], [0.5, 'A mix of both'], [0.9, 'Mostly artists you have never played']], recipe.adventure, (v) => update({ adventure: +v })))), { label: 'Options', home: () => page.recipe.querySelector('[data-name=options]') });
}

/**
 * Look past the listening history while someone types. Waits for a pause in typing, so half a word is not sent.
 * Without permission to look anything up, it offers to ask for it instead.
 */
export function everywhere(query, known, late, retry) {
  const source = catalog.source(), nothing = Promise.resolve({ found: [] });
  if (state.summary.sample || query.length < 2) return { result: nothing };
  if (!source) return { result: nothing, offer: { glyph: 'search', title: 'Search all music for “' + query + '”', detail: 'Needs online lookups', run: () => askOnline(retry) } };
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
  const input = h('input', { type: 'text', role: 'combobox', autocomplete: 'off', 'aria-expanded': 'false', 'aria-controls': id, 'aria-autocomplete': 'list', 'aria-label': known ? 'Start from a song, artist or genre' : 'Start from a song', placeholder: recipe.seeds.length ? 'Add another' : known ? 'Start from a song, artist or genre' : 'Any song you like' });
  const results = h('div', { class: 'results', id, role: 'listbox', hidden: true, 'aria-label': 'Suggestions' });
  let items = [], active = -1, asked = 0, skip = 0;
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
  const mark = (next) => { active = next; input.removeAttribute('aria-activedescendant'); [...results.querySelectorAll('[role=option]')].forEach((node, i) => { node.setAttribute('aria-selected', String(i === active)); if (i === active) { node.scrollIntoView({ block: 'nearest' }); input.setAttribute('aria-activedescendant', node.id); } }); };
  const option = (item, i) => h('div', { class: 'result', role: 'option', id: 'start-' + i, 'aria-selected': 'false', onMousedown: (e) => { e.preventDefault(); choose(item); } }, item.seed?.type === 'song' ? art(item.seed, { ready: !!input.value.trim() }) : icon(item.glyph), h('span', {}, h('b', {}, item.title), h('small', {}, item.detail)), item.plays ? h('em', { class: 'figures' }, plural(item.plays, 'play')) : h('span', {}));
  function draw(groups, waiting) {
    let n = 0;
    items = groups.flatMap(([, list]) => list);
    results.replaceChildren(...groups.filter(([, list]) => list.length).flatMap(([name, list]) => [name && h('h3', { role: 'presentation' }, name), ...list.map((item) => option(item, n++))]).filter(Boolean), ...(waiting ? [h('p', { class: 'result hint', role: 'option', 'aria-disabled': 'true' }, waiting)] : []));
    results.hidden = false; input.setAttribute('aria-expanded', 'true');
  }
  async function show() {
    const run = ++asked, query = input.value.trim(), late = () => run !== asked || document.activeElement !== input;
    if (!query) {
      const recent = recentStarts.list().filter((s) => !recipe.seeds.some((x) => (x.key || x.name) === (s.key || s.name))), taken = new Set(recent.map((s) => s.key)), songs = (await ask('starters', { skip })).filter((t) => !taken.has(t.key));
      if (late()) return;
      draw([[recent.length && 'Recent', recent.map((seed) => ({ glyph: { song: 'song', artist: 'artist', genre: 'tag' }[seed.type], title: seed.title || seed.name, detail: seed.artist || (seed.type === 'genre' ? 'Genre' : 'Artist'), seed }))],
        [recent.length && songs.length && 'Suggestions', [...songs.map(songItem), ...(songs.length ? [{ glyph: 'again', title: 'Show other suggestions', detail: known ? 'More of your favorites' : 'More well-known songs', stay: () => { skip += 6; show(); } }] : []), ...(recipe.friend || !known ? [] : [{ glyph: 'friend', title: 'Blend with a friend', detail: 'Open their taste card, a small file with no listening history in it', run: openShared }])]]]);
      return mark(-1);
    }
    const { songs, artists, genres } = await ask('search', { query });
    if (late()) return;
    const genreItem = (g) => ({ glyph: 'tag', title: g, detail: 'Genre', seed: { type: 'genre', name: g } });
    const mine = ['', [...artists.slice(0, 3).map(artistItem), ...songs.slice(0, 6).map(songItem), ...genres.map(genreItem)]];
    const more = everywhere(query, songs, late, () => input.focus());
    const nothing = mine[1].length || more.offer ? '' : known ? 'Nothing in your history matches “' + query + '”.' : 'Keep typing the name of a song';
    draw([...arrange(query, mine), ['', more.offer ? [more.offer] : []]], more.waiting || nothing);
    mark(items.length ? 0 : -1);
    const { found, problem } = await more.result;
    if (late() || more.offer || !more.waiting) return;
    const chosen = active > 0 && items[active]; // moved to on purpose, so it stays chosen where it lands
    draw(arrange(query, mine, [more.title, found.map(songItem)]), problem || (mine[1].length || found.length ? '' : 'Nothing matches “' + query + '”.'));
    mark(items.length ? Math.max(0, items.indexOf(chosen)) : -1);
  }
  input.addEventListener('input', show); input.addEventListener('focus', () => { if (!quiet) show(); }); input.addEventListener('blur', close);
  input.addEventListener('click', () => { if (results.hidden) show(); });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (results.hidden) show(); else if (items.length) mark((active + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length); }
    else if (e.key === 'Enter' && !results.hidden && items[active]) { e.preventDefault(); choose(items[active]); }
    else if (e.key === 'Escape') { if (!results.hidden) { e.stopPropagation(); close(); } }
    else if (e.key === 'Backspace' && !input.value && recipe.seeds.length) drop(recipe.seeds.at(-1));
  });
  const drop = (seed) => quietly(() => update({ seeds: recipe.seeds.filter((s) => s !== seed) }));
  const chip = (text, remove) => h('span', { class: 'chip' }, h('span', {}, text), iconButton('Remove ' + text, 'close', remove));
  return h('div', { class: 'start' }, icon('search'),
    recipe.friend && chip('With ' + recipe.friend.name, () => update({ friend: undefined })),
    recipe.period && chip(periodName(recipe.period), () => update({ period: null })),
    recipe.seeds.map((s) => chip(s.type === 'song' ? s.title + ' by ' + s.artist : s.name, () => drop(s))), input, results);
}
function quietly(change) {
  quiet = true;
  try { change(); page.start?.querySelector('input')?.focus(); } finally { quiet = false; }
}
export const songItem = ({ key, title, artist, uri, durationMs, plays, near }) =>
  ({ glyph: 'song', title, detail: artist, plays, near, seed: { type: 'song', key, title, artist, uri, ...(durationMs ? { durationMs } : {}) } });
const artistItem = ({ key, name, plays, near }) => ({ glyph: 'artist', title: name, detail: 'Artist', plays, near, seed: { type: 'artist', key, name } });

/* Playlist */
/** Lives as long as the page, so a playlist arriving mid-word never takes the name away from whoever is typing it. */
function nameField(playlist) {
  let before = null; // how it was when typing began, so undo takes back the whole name and not one letter
  const take = () => {
    if (!before) { remember(); before = history.at(-1); }
    const typed = name.value.replace(/\s+/g, ' ').trim();
    playlist.named = !!typed; playlist.name = typed || nameFor(playlist.recipe);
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
export function focusFind() { if (!hasEditor() || page.find.hidden) return false; page.find.focus(); page.find.select(); return true; }
function drawPlaylist() {
  const playlist = current(), { tracks } = playlist, focus = page.list.contains(document.activeElement) ? document.activeElement.closest('.track')?.dataset.key : null;
  const total = tracks.reduce((sum, t) => sum + (t.durationMs || 210000), 0), artists = new Set(tracks.map((t) => artistKey(t.artist))).size, fresh = tracks.filter((t) => t.isNew).length;
  if (document.activeElement !== page.name) page.name.value = playlist.name;
  if (!page.head.firstChild) { page.head.append(page.sleeve.root, h('div', { class: 'about' }, page.start, page.name, h('p', { class: 'meta figures' }), h('div', { class: 'actions' }))); page.tools.append(h('div', { class: 'change' }), page.find); }
  page.sleeve.show(tracks, online.on(), online.on() || state.summary.sample || !tracks.length ? null : button('Show covers', () => askOnline(drawPlaylist), { glyph: 'image' }));
  const facts = [plural(tracks.length, 'song'), duration(total), plural(artists, 'artist'), fresh && fresh + ' new to you'].filter(Boolean);
  page.head.querySelector('.meta').textContent = tracks.length ? facts.join(', ') : isDraft() && !page.result ? '' : 'No songs';
  const actions = () => page.head.querySelector('.actions');
  keepFocus(actions, () => actions().replaceWith(h('div', { class: 'actions' },
      button('Send to Spotify', () => sendToSpotify(playlist, () => save(playlist)), { kind: 'primary', disabled: !tracks.length }),
      button('YouTube', () => sendToYouTube(playlist, () => save(playlist)), { disabled: !tracks.length }),
      isDraft() && button('Keep', keepIt, { glyph: 'keep', disabled: !tracks.length }),
      button('Share or export', (e) => menu(e.currentTarget, exports(playlist), { label: 'Share or export' }), { 'aria-haspopup': 'menu', disabled: !tracks.length }),
      iconButton('More', 'more', (e) => more(e.currentTarget), { 'aria-haspopup': 'menu' }))));
  const change = () => page.tools.firstChild;
  const another = () => {
    const recipe = { ...newRecipe(), ...playlist.recipe, salt: Date.now() % 1e6, exclude: [], avoid: remembering([], playlist.tracks) };
    replaceDraft({ id: 'draft', name: '', recipe, tracks: [], sent: {} }, page.go);
  };
  keepFocus(change, () => change().replaceWith(h('div', { class: 'change' }, isDraft()
    ? button('Different songs', again, { glyph: 'again', disabled: !tracks.length })
    : button('Make another like this', another, { glyph: 'again' }))));
  page.notes.replaceChildren(...(isDraft() ? (page.result || []).map(describeNote).filter(Boolean) : []));
  page.list.replaceChildren(...tracks.map(row));
  const below = () => [button('Add a song', pickSong, { glyph: 'plus' }), online.on() && h('span', { class: 'hint' }, 'Covers from Spotify and the Cover Art Archive')];
  page.foot.replaceChildren(...(tracks.length ? below().filter(Boolean) : page.drawn || !isDraft() ? [emptied()] : []));
  page.drawn ||= tracks.length > 0;
  if (tracks.length < 8) page.find.value = '';
  filterSongs();
  if (focus) page.list.querySelector(`[data-key="${CSS.escape(focus)}"]`)?.focus({ preventScroll: true });
}
/** Every song was taken out. Say what can be done next instead of leaving the page blank. */
const emptied = () => h('div', { class: 'empty' }, h('h2', {}, 'No songs here'), h('div', { class: 'row' },
  button('Add a song', pickSong, { kind: 'primary', glyph: 'plus' }),
  isDraft() && (state.summary.ready || current().recipe.seeds.length > 0) && button('Fill it again', recompose, { glyph: 'again' }),
  history.length > 0 && button('Undo', undo)));
export const onNavigate = (go) => { if (page) page.go = go; };

/**
 * A loaded picture for a song, or null. The quick source answers first. With `patient`, the connected Spotify and the slow
 * archive fill in what it lacks, one song at a time. Nothing is asked once it is no longer `wanted`. `ahead` is for the leading cover.
 */
const quickLine = createQueue(3), archiveLine = createQueue(1); // the browser allows six requests at once, and searching needs some
async function coverOf(track, wanted = () => true, patient = true, ahead = false) {
  const get = (src) => new Promise((done) => {
    const image = new Image();
    image.decoding = 'async'; image.alt = '';
    image.onload = () => done(image); image.onerror = () => done(null);
    image.src = src;
  });
  if (!catalog.hasCover(track)) {
    if (!online.on()) return null;
    const which = new URLSearchParams({ artist: track.artist, title: track.title, ...(track.uri && { uri: track.uri }) });
    const quick = await quickLine(() => get('/api/artwork?' + which), wanted, { ahead });
    if (quick || !patient || !wanted()) return quick;
  }
  const url = await catalog.cover(track), own = url && wanted() && await get(url);
  if (own || !online.on() || !wanted()) return own || null;
  const slow = new URLSearchParams({ artist: track.artist, title: track.title, from: 'archive' });
  return archiveLine(() => get('/api/artwork?' + slow), () => wanted() && online.on());
}
/** `ready` shows only a cover that is already here, for lists that change with every letter typed. */
export function art(track, { ready = false } = {}) {
  const box = h('span', { class: 'art', 'aria-hidden': 'true', vars: { '--c': colorOf(track) } }, [...track.artist.replace(/^the /i, '')][0]?.toUpperCase());
  if (catalog.hasCover(track) || (online.on() && !ready)) {
    observer.observe(box);
    box.load = async () => { const image = await coverOf(track, () => box.isConnected); if (image) box.append(image); };
  }
  return box;
}
const observer = new IntersectionObserver((entries) => { for (const e of entries) if (e.isIntersecting) { observer.unobserve(e.target); e.target.load(); } }, { scrollMargin: '300px' });

function titleLink(track) {
  const a = h('a', { href: spotifyUrl(track), target: '_blank', rel: 'noopener noreferrer', tabIndex: -1, title: 'Open in Spotify' }, track.title);
  a.draggable = false; // dragging a title moves the song, not the link
  return a;
}
/** The picture of a song opens it where it can be heard. The title does the same for keyboards and screen readers. */
export const listen = (track) => toSpotify(track, 'listen', art(track));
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
function row(track, index) {
  const locked = !!track.locked;
  const node = h('li', { class: 'track' + (locked ? ' locked' : ''), dataset: { key: track.key }, tabIndex: index ? -1 : 0, draggable: true, 'aria-label': `${index + 1}. ${track.title} by ${track.artist}. ${track.reason?.text || ''}${locked ? '. Locked' : ''}` },
    toSpotify(track, 'track-number', h('span', {}, index + 1), icon('play')), listen(track),
    h('div', { class: 'track-main' }, h('b', {}, titleLink(track)), h('span', {}, track.artist)),
    h('span', { class: 'track-why', title: track.reason?.text }, track.isNew && h('b', { class: 'track-new' }, 'New. '), track.reason?.text || ''),
    h('span', { class: 'track-length figures' }, track.durationMs ? clock(track.durationMs) : ''),
    h('div', { class: 'track-actions' },
      isDraft() && iconButton(locked ? 'Unlock' : 'Lock in place (L)', locked ? 'lock' : 'unlock', act(track, toggleLock), { class: 'icon-button later', 'aria-pressed': String(locked), tabIndex: -1 }),
      iconButton('Swap for another song (S)', 'swap', (e) => swap(track, e.currentTarget), { tabIndex: -1 }),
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
  list.addEventListener('drop', (e) => { const from = placeOf(held); if (from < 0) return; e.preventDefault(); e.stopPropagation(); const to = at(e); if (to >= 0) move(from, to); });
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
function toggleLock(i) { remember(); const t = current().tracks[i]; t.locked = !t.locked; edited(); focusRow(i); }
function move(from, to) {
  const { tracks } = current();
  if (to < 0 || to >= tracks.length || from === to) return;
  remember();
  const [track] = tracks.splice(from, 1);
  tracks.splice(to, 0, { ...track, locked: isDraft() || track.locked });
  edited(); focusRow(to);
}
function removeTrack(i) {
  remember();
  const playlist = current(), [track] = playlist.tracks.splice(i, 1);
  playlist.recipe.exclude = [...(playlist.recipe.exclude || []), track.key].slice(-500);
  playlist.recipe.seeds = playlist.recipe.seeds?.filter((s) => s.key !== track.key) || [];
  if (isDraft()) { drawRecipe(); ask('shown', { keys: [track.key] }); }
  edited(); focusRow(i);
  toast('Removed “' + track.title + '”.', { label: 'Undo', run: () => { if (current() === playlist) undo(); } }); // never undoes something in another playlist
}
async function swap(track, anchor) {
  const playlist = current(), box = h('div', { class: 'swap' }, h('p', { class: 'hint' }, 'Finding songs that fit here'));
  const panel = popover(anchor, box, { align: 'end', label: 'Swap ' + track.title });
  try {
    const list = await ask('alternatives', { recipe: playlist.recipe, tracks: playlist.tracks, index: placeOf(track, playlist) });
    box.replaceChildren(...(list.length ? list.map((t) => h('button', { type: 'button', class: 'result', onClick: () => { panel.hidePopover(); const i = placeOf(track, playlist); if (i < 0) return; remember(); playlist.tracks[i] = { ...t, locked: isDraft() }; edited(); focusRow(i); } }, art(t), h('span', {}, h('b', {}, t.title), h('small', {}, t.artist)), h('span', {}))) : [h('p', { class: 'hint' }, state.summary.ready ? 'Nothing else in your history fits this spot.' : 'Nothing else was found for this spot.')]));
    if (panel.isConnected) { const r = panel.getBoundingClientRect(); if (r.bottom > innerHeight - 8) panel.style.top = Math.max(8, innerHeight - r.height - 8) + 'px'; }
    box.querySelector('button')?.focus();
  } catch (error) { box.replaceChildren(h('p', { class: 'hint' }, error.message)); }
}
function rowMenu(track, anchor) {
  const playlist = current(), i = placeOf(track, playlist), here = (run) => act(track, run, playlist);
  if (i < 0) return;
  const say = async (value, text) => { await ask('feedback', { track, value }); toast(text); };
  const never = async (type, key, name) => {
    const summary = await ask('taste', { group: 'never', type, key, name, on: true });
    state.summary = { ...state.summary, never: summary.never };
    here(removeTrack)();
    toast(name + ' will not be suggested again. Change this in Settings.');
  };
  menu(anchor, [
    { label: 'Build around this song', glyph: 'make', run: () => startWith({ seeds: [{ type: 'song', key: track.key, title: track.title, artist: track.artist, uri: track.unchecked ? undefined : track.uri }] }, page.go) },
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
    here.open(saved.id);
    toast('Kept in your playlists.');
  } catch { toast('This playlist could not be kept. Try again.'); } finally { here.keeping = false; }
}
export const onOpen = (open) => { if (page) page.open = open; };

const attempt = (task) => async () => { try { await task(); } catch (error) { toast(error.message); } };
const pickSong = () => openSearch({ title: 'Add a song', songsOnly: true, pick: addTrack });
const exports = (playlist) => [
  { label: 'Share with a friend', glyph: 'friend', run: attempt(() => { download(playlist.name, '.playlist.json', encodePlaylist(playlist.name, playlist.tracks), 'application/json'); toast('Saved a file you can send. It holds song names only, none of your history.'); }) },
  { label: 'Export as spreadsheet', glyph: 'file', run: attempt(() => download(playlist.name, '.csv', '\ufeff' + toCsv(playlist.tracks), 'text/csv')) },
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
      : { label: 'Delete playlist', glyph: 'close', danger: true, run: attempt(async () => { await removePlaylist(playlist.id); page.go(); toast('Deleted “' + playlist.name + '”.', { label: 'Undo', run: () => addPlaylist(playlist) }); }) },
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
