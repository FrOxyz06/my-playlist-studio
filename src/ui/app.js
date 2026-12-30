import { genreTitle } from '../core/portrait.js';
import { decodePlaylist } from '../core/share.js';
import { button, confirmSheet, day, h, icon, iconButton, number, pickFile, plural, sheet, toast, link } from './kit.js';
import { addPlaylist, ask, bus, changed, desktop, keep, loadPlaylists, newRecipe, online, lookupsReady, persist, removePlaylist, setSummary, spotify, state } from './state.js';
import { everywhere, focusFind, hasEditor, redraw, renderMake, songItem, startField, startWith, undo } from './make.js';
import { art, playlistArt } from './covers.js';
import { face, visit } from './face.js';
import { renderArtist } from './artist.js';
import { renderGenres } from './genres.js';
import { renderHome } from './home.js';
import { renderListening } from './listening.js';
import { deleteEverything, renderSettings } from './settings.js';
import { askOnline, enrich } from './lookups.js';
import { back, canGoBack, go, onRoute, refresh, startOver } from './route.js';
import { sendToSpotify } from './send.js';

const main = document.getElementById('main'), sidebar = document.getElementById('sidebar'), titlebar = document.getElementById('titlebar');
if (desktop) document.documentElement.classList.add('desktop');

/* Navigation */
/** Draws the page for a place in the app. Route.js decides when, and remembers the way back. */
onRoute(async (view, id, returning) => {
  main.dataset.view = view + ' ' + (id || '');
  drawSidebar(); drawTitlebar();
  if (view === 'settings') return renderSettings(main, { importFiles, go });
  if (!state.summary.ready && !id && !(view === 'make' && state.draft?.recipe.seeds.length)) return renderWelcome();
  if (view === 'home') return renderHome(main, { importHistory });
  if (view === 'artist') return renderArtist(main, id);
  if (view === 'genres') return renderGenres(main, id, returning);
  if (view === 'listening') return renderListening(main);
  return renderMake(main, id ? state.playlists.find((p) => p.id === id) : null);
});

function drawSidebar() {
  // `brief` is the name under the icon, where the window is too narrow for the one beside it.
  const item = (view, label, glyph, brief = label) => h('button', { type: 'button', class: 'nav', title: label, 'aria-label': label, dataset: { brief }, 'aria-current': state.view === view || (view === 'genres' && state.view === 'artist') ? 'page' : null, onClick: () => go(view) }, icon(glyph), h('span', {}, label));
  const focused = sidebar.contains(document.activeElement) ? document.activeElement.title : null, scroll = sidebar.querySelector('.shelf')?.scrollTop || 0;
  sidebar.replaceChildren(item('home', 'Home', 'home'), item('make', 'Make a playlist', 'make', 'Make'), item('genres', 'Artists and genres', 'artist', 'Artists'), item('listening', 'Your listening', 'listening', 'Listening'),
    h('h2', {}, 'Kept playlists'),
    state.playlists.length ? h('ul', { class: 'shelf' }, state.playlists.map((p) => h('li', {}, h('button', { type: 'button', class: 'shelf-item', title: p.name, 'aria-current': state.openId === p.id ? 'page' : null, onClick: () => go('playlist', p.id) }, thumbnail(p), h('span', {}, h('b', {}, p.name), h('small', { class: 'figures' }, plural(p.tracks.length, 'song')))))))
      : h('div', { class: 'shelf' }, h('p', { class: 'hint shelf-empty' }, 'Playlists you keep appear here.')),
    h('button', { type: 'button', class: 'nav', title: 'Import history', 'aria-label': 'Import history', dataset: { brief: 'Import' }, onClick: importHistory }, icon('upload'), h('span', {}, 'Import history')),
    h('button', { type: 'button', class: 'nav', title: 'Open a shared playlist', 'aria-label': 'Open a shared playlist', dataset: { brief: 'Open' }, onClick: openShared }, icon('file'), h('span', {}, 'Open a shared playlist')),
    item('settings', 'Settings', 'settings'));
  sidebar.querySelector('.shelf').scrollTop = scroll;
  if (focused) sidebar.querySelector(`[title="${CSS.escape(focused)}"]`)?.focus({ preventScroll: true });
}
/** The leading cover of a kept playlist. It is kept with the list, so it does not blink each time the sidebar is drawn. */
const thumbnails = new Map();
function thumbnail({ id, tracks }) {
  const now = online.on() + tracks.slice(0, 4).map((t) => t.key).join(' '), old = thumbnails.get(id);
  if (old?.now === now) return old.node;
  const node = playlistArt(tracks);
  thumbnails.set(id, { now, node });
  return node;
}
let update = null; // a newer version, once one has been found
function drawTitlebar() {
  const p = spotify.profile(), picture = p?.images?.at(-1)?.url, dark = document.documentElement.dataset.theme === 'dark';
  titlebar.replaceChildren(h('div', { class: 'wordmark' }, h('img', { src: '/assets/icon.svg', alt: '' }), h('span', {}, 'Playlist Studio')),
    h('div', {}, canGoBack() && iconButton('Back (Alt Left)', 'back', back)),
    h('button', { type: 'button', class: 'find', title: 'Search songs, artists and commands', onClick: () => openSearch(), 'aria-keyshortcuts': 'Control+K' }, icon('search', 16), h('span', {}, 'Search'), h('kbd', {}, 'Ctrl K')),
    h('div', { class: 'titlebar-end' }, update && button(update.ready ? 'Restart to update' : 'Update available', () => desktop.checkForUpdates(), { kind: 'update', title: 'Version ' + update.version }),
      iconButton(dark ? 'Switch to light' : 'Switch to dark', dark ? 'sun' : 'moon', switchTheme), h('button', { type: 'button', class: 'account', title: p ? 'Spotify: ' + p.display_name : 'Accounts', onClick: () => go('settings') }, picture ? h('img', { class: 'avatar', src: picture, alt: '' }) : icon('artist'), h('span', {}, p ? p.display_name : spotify.connected() ? 'Spotify' : 'Not connected'))));
}

const switchTheme = () => globalThis.theme.set(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
const importHistory = async () => importFiles(await pickFile('.json,.zip', { multiple: true }));

/* First run */
function renderWelcome() {
  main.replaceChildren(h('div', { class: 'welcome' },
    h('div', {}, h('h1', {}, 'Playlists from the music you have really lived with'), h('p', { class: 'lead' }, 'Bring your Spotify listening history. Playlist Studio learns what you finish, skip and return to, then builds playlists you can question and change. All of it stays on this computer.')),
    h('div', { class: 'drop', id: 'drop' }, button('Choose your history file', importHistory, { kind: 'primary', glyph: 'upload' }), h('p', { class: 'hint' }, 'or drop it anywhere in this window. A ZIP from Spotify, or the StreamingHistory JSON files inside it.')),
    h('div', { class: 'stack' }, h('h2', {}, 'Or start with a song'), startField({ seeds: [] }, (seed) => startWith({ seeds: [seed] })), h('p', { class: 'hint' }, 'No history needed. You get a playlist of songs that go well with it.')),
    h('div', { class: 'columns' },
      h('div', { class: 'stack' }, h('h2', {}, 'No file yet?'), h('ol', { class: 'steps' }, h('li', {}, 'Open ', link('Spotify’s privacy page', 'https://www.spotify.com/account/privacy/'), ' and sign in.'), h('li', {}, 'Request “Extended streaming history” for everything you have ever played, or “Account data” for the past year.'), h('li', {}, 'Spotify emails you a download link. Account data usually takes a few days, extended history up to 30.'))),
      h('div', { class: 'stack' }, h('h2', {}, 'Look around first'), h('p', { class: 'hint' }, 'Explore with a made-up listener. Your own import replaces it.'), h('div', {}, button('Try the sample', async () => { setSummary(await ask('sample')); state.draft = null; state.playlists = []; startOver('home'); }))))));
}
/* Files: history, a shared playlist or a taste card, told apart by what is inside. */
async function openFiles(files, { shared = false } = {}) {
  if (!files.length) return;
  if (files.length === 1 && /\.json$/i.test(files[0].name) && files[0].size < 6e6) {
    const text = await files[0].text();
    let format;
    try { format = JSON.parse(text)?.format; } catch { /* handled as history below */ }
    try {
      if (format === 'playlist-studio-taste') return await blend(text);
      if (format === 'playlist-studio') {
        const { name, tracks } = decodePlaylist(text), playlist = { id: crypto.randomUUID(), created: Date.now(), name, named: true, shared: true, recipe: newRecipe({ seeds: tracks.slice(0, 3).map((t) => ({ type: 'song', key: t.key, title: t.title, artist: t.artist })) }), tracks: tracks.map((t) => ({ ...t, reason: { kind: 'shared', text: 'From a shared playlist' } })), sent: {} };
        await addPlaylist(playlist); go('playlist', playlist.id);
        return toast('Opened “' + name + '”.', { label: 'Undo', run: async () => { await removePlaylist(playlist.id); if (state.openId === playlist.id) go('make'); } });
      }
    } catch (error) { return toast(error.message); }
  }
  // Someone who asked for a friend's file must never end up with its contents in their own history.
  if (shared) return problemSheet('This is not a shared playlist', ['Ask your friend to use “Share with a friend” on a playlist, or “Export taste card” in Settings.'], '');
  return importFiles(files);
}
async function blend(text) {
  if (!state.summary.ready) return toast('Import your own history first, then blend it with a friend.');
  const friend = await ask('readTaste', { text });
  startWith({ friend });
}
export const openShared = async () => openFiles(await pickFile('.json'), { shared: true });

let importing = false;
async function importFiles(files) {
  if (!files.length || importing) return;
  importing = true; state.busy++;
  const label = h('p', {}, 'Reading your files'), count = h('p', { class: 'hint figures' }, ' '), s = sheet('Importing', h('div', { class: 'stack', role: 'status' }, label, h('progress', { 'aria-label': 'Importing' }), count), { busy: () => importing });
  try {
    const result = await ask('import', { files }, (p) => { label.textContent = p.stage === 'learning' ? 'Learning what you finish, skip and return to' : 'Reading ' + p.name; if (p.plays) count.textContent = number(p.plays) + ' plays so far'; });
    importing = false; s.close();
    if (!result.ready || (!result.added && !result.duplicates)) { if (state.summary.sample) { setSummary(result); state.draft = null; await loadPlaylists(); startOver('home'); } problemSheet('No listening history found', result.notes); return; }
    const first = !state.summary.ready || state.summary.sample;
    setSummary(result);
    if (first) {
      state.draft = null; await loadPlaylists();
      // A playlist made before there was any history is kept, and a new one starts from what was imported.
      if (state.draft?.tracks.length) await keep(state.draft);
      state.draft = null;
    }
    // More history means a better playlist, unless someone has already arranged this one by hand.
    if (result.added && state.draft && !state.draft.tracks.some((t) => t.locked)) state.draft.tracks = [];
    startOver('home');
    toast(result.added ? `Added ${plural(result.added, 'play')}, back to ${day(result.first)}.` + (result.duplicates ? ` ${number(result.duplicates)} were already here.` : '') : 'You already had all of these plays.', result.canUndo ? { label: 'Undo', run: undoImport } : undefined);
    if (result.notes.length) problemSheet('Some files were skipped', result.notes);
    if (first && !online.asked()) askOnline(); else enrich();
  } catch (error) { importing = false; s.close(); problemSheet('The import did not finish', [error.message]); } finally { importing = false; state.busy--; }
}
async function undoImport() {
  setSummary(await ask('undoImport'));
  if (state.draft && !state.draft.tracks.some((t) => t.locked)) state.draft.tracks = [];
  startOver('home'); toast('Those plays were taken out again.');
}
const problemSheet = (title, notes, hint = 'Playlist Studio reads files named StreamingHistory or Streaming_History, or the ZIP that Spotify sends.') => sheet(title, [h('ul', { class: 'list' }, notes.map((n) => h('li', {}, h('span', { class: 'wrap' }, n)))), hint && h('p', { class: 'hint' }, hint)]);

/* Search and commands */
export function openSearch({ title = 'Search', songsOnly = false, pick = null, query: first = '' } = {}) {
  document.querySelector('.palette')?.close();
  const input = h('input', { type: 'text', role: 'combobox', 'aria-expanded': 'true', 'aria-controls': 'palette-list', 'aria-label': title, value: first, placeholder: songsOnly ? 'Find any song' : 'Search songs, artists and commands', autocomplete: 'off', spellcheck: false });
  const list = h('div', { class: 'palette-list', id: 'palette-list', role: 'listbox', 'aria-label': 'Results' }), dialog = h('dialog', { class: 'palette', 'aria-label': title }, input, list);
  const commands = [
    { title: 'Make a new playlist', glyph: 'make', run: () => startWith({}) },
    { title: 'Home', glyph: 'home', run: () => go('home') },
    { title: 'Artists and genres', glyph: 'artist', run: () => go('genres') },
    { title: 'Your listening', glyph: 'listening', run: () => go('listening') },
    { title: 'Import history', glyph: 'upload', run: importHistory },
    { title: 'Open a shared playlist', glyph: 'file', run: openShared },
    { title: 'Blend with a friend', glyph: 'friend', run: openShared },
    { title: 'Switch between light and dark', glyph: 'settings', run: switchTheme },
    { title: 'Keyboard shortcuts', glyph: 'settings', run: shortcuts },
    { title: 'Settings', glyph: 'settings', run: () => go('settings') },
  ];
  let items = [], active = 0, run = 0;
  const mark = (n) => { active = n; input.removeAttribute('aria-activedescendant'); [...list.querySelectorAll('.result')].forEach((node, i) => { node.setAttribute('aria-selected', String(i === n)); if (i === n) { node.scrollIntoView({ block: 'nearest' }); input.setAttribute('aria-activedescendant', node.id); } }); };
  const choose = (item) => { dialog.close(); item.run(); };
  async function show() {
    const mine = ++run, query = input.value.trim(), words = query.toLowerCase().split(/\s+/), found = query && state.summary.ready ? await ask('search', { query }) : { songs: [], artists: [], genres: [] };
    if (mine !== run) return;
    const more = everywhere(query, found.songs, () => mine !== run || !dialog.open, () => openSearch({ title, songsOnly, pick, query: input.value.trim() }));
    draw(more.offer ? ['', [more.offer]] : ['', []], more.waiting);
    mark(items.length ? 0 : -1);
    const { found: others, problem } = await more.result;
    if (mine !== run || !more.waiting) return;
    draw([more.title, others.map((t) => ({ ...songItem(t), picture: () => art(t, { wait: 400 }), run: () => (songsOnly ? pick(t) : startWith({ seeds: [songItem(t).seed] })) }))], problem);
    mark(items.length ? Math.max(0, Math.min(active, items.length - 1)) : -1);

    function draw(outside, waiting) {
      const groups = songsOnly ? [['', found.songs.map((t) => ({ title: t.title, detail: t.artist, glyph: 'song', picture: () => art(t, { wait: 400 }), run: () => pick(t) }))], outside] : [
        ['Artists', found.artists.map((a) => ({ title: a.name, detail: 'Artist', plays: a.plays, glyph: 'artist', picture: () => face(a), run: () => visit(a) }))],
        ['Genres', found.genres.map((g) => ({ title: genreTitle(g), detail: 'Genre', glyph: 'tag', run: () => go('genres', g) }))],
        ['Make a playlist from', [...found.artists.slice(0, 2).map((a) => ({ title: a.name, detail: 'Artist', glyph: 'make', run: () => startWith({ seeds: [{ type: 'artist', key: a.key, name: a.name }] }) })), ...found.songs.slice(0, 6).map((t) => ({ title: t.title, detail: t.artist, plays: t.plays, glyph: 'song', picture: () => art(t, { wait: 400 }), run: () => startWith({ seeds: [{ type: 'song', key: t.key, title: t.title, artist: t.artist, uri: t.uri }] }) })), ...found.genres.map((g) => ({ title: genreTitle(g), detail: 'Genre', glyph: 'make', run: () => startWith({ seeds: [{ type: 'genre', name: g }] }) }))]],
        outside,
        ['Kept playlists', state.playlists.filter((p) => query && words.every((w) => p.name.toLowerCase().includes(w))).slice(0, 5).map((p) => ({ title: p.name, detail: plural(p.tracks.length, 'song'), glyph: 'keep', picture: () => playlistArt(p.tracks), run: () => go('playlist', p.id) }))],
        ['Commands', commands.filter((c) => !query || words.every((w) => c.title.toLowerCase().includes(w)))],
      ];
      items = groups.flatMap(([, g]) => g);
      let n = 0;
      list.replaceChildren(...groups.filter(([, g]) => g.length).flatMap(([name, g]) => [name && h('h3', { role: 'presentation' }, name), ...g.map((item) => h('div', { class: 'result', role: 'option', id: 'palette-' + n++, onClick: () => choose(item) }, item.picture?.() || icon(item.glyph), h('span', {}, h('b', {}, item.title), item.detail && h('small', {}, item.detail)), item.plays ? h('em', { class: 'figures' }, plural(item.plays, 'play')) : h('span', {})))]).filter(Boolean));
      if (waiting) list.append(h('p', { class: 'result hint', role: 'option', 'aria-disabled': 'true' }, waiting));
      else if (!items.length && query) list.replaceChildren(h('p', { class: 'result hint', role: 'option', 'aria-disabled': 'true' }, 'Nothing matches “' + query + '”.'));
    }
  }
  input.addEventListener('input', show);
  dialog.addEventListener('keydown', (e) => { const step = { ArrowDown: 1, ArrowUp: -1 }[e.key]; if (step && items.length) { e.preventDefault(); mark((active + step + items.length) % items.length); } if (e.key === 'Enter' && items[active]) { e.preventDefault(); choose(items[active]); } });
  dialog.addEventListener('mousedown', (e) => { if (e.target === dialog) dialog.close(); });
  dialog.addEventListener('close', () => dialog.remove());
  document.body.append(dialog); dialog.showModal(); show();
}

const KEYS = [['Ctrl K', 'Search and commands'], ['Ctrl F', 'Find in this playlist'], ['Ctrl 1 to Ctrl 4', 'Home, make a playlist, artists and genres, your listening'], ['Alt Left', 'Back to the page before'], ['Ctrl ,', 'Settings'], ['Ctrl Z', 'Undo the last change to a playlist'], ['Up, Down', 'Move through songs'], ['L', 'Lock a song in place'], ['S', 'Swap a song'], ['Delete', 'Remove a song'], ['Alt Up, Alt Down', 'Move a song'], ['Enter', 'Open a song’s menu']];
function shortcuts() { sheet('Keyboard shortcuts', h('ul', { class: 'list' }, KEYS.map(([key, what]) => h('li', {}, h('span', {}, what), h('kbd', {}, key))))); }
bus.addEventListener('shortcuts', shortcuts);

addEventListener('keydown', (e) => {
  if (e.altKey && e.key === 'ArrowLeft' && !document.querySelector('dialog[open]')) { e.preventDefault(); return back(); }
  if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
  const typing = e.target.closest?.('input:not([type=radio], [type=checkbox], [type=range]), textarea, select'), modal = document.querySelector('dialog[open]'), key = e.key.toLowerCase();
  if (key === 'k') { e.preventDefault(); if (!modal || modal.classList.contains('palette')) openSearch(); } else if (modal) return;
  else if (key === 'z' && !typing) { if (hasEditor() && undo()) { e.preventDefault(); toast('Undone.'); } }
  else if (key === 'f') { if (focusFind()) e.preventDefault(); }
  else if (['1', '2', '3', '4', ','].includes(key)) { e.preventDefault(); go({ 1: 'home', 2: 'make', 3: 'genres', 4: 'listening', ',': 'settings' }[key]); }
});
// The back button on the side of a mouse.
addEventListener('mouseup', (e) => { if (e.button === 3 && !document.querySelector('dialog[open]')) back(); });

let depth = 0;
const carriesFiles = (e) => e.dataTransfer?.types.includes('Files');
addEventListener('dragenter', (e) => { if (carriesFiles(e)) { depth++; document.body.classList.add('dropping'); } });
addEventListener('dragleave', (e) => { if (carriesFiles(e) && --depth <= 0) { depth = 0; document.body.classList.remove('dropping'); } });
addEventListener('dragover', (e) => { if (carriesFiles(e)) e.preventDefault(); });
addEventListener('drop', (e) => { if (!carriesFiles(e)) return; e.preventDefault(); depth = 0; document.body.classList.remove('dropping'); openFiles([...e.dataTransfer.files]); });

/* Updates */
let updateSheet = null;
desktop?.onUpdatePrompt((prompt) => {
  if (prompt.dismiss) { updateSheet?.dialog.close(); return; }
  const respond = (value) => { answered = true; s.dialog.close(); desktop.respondToUpdate(prompt.id, value); };
  let answered = false;
  // Restarting in the middle of a save could leave half a playlist behind.
  const act = button(prompt.buttons[0], () => { if (/^Restart/.test(prompt.buttons[0]) && state.busy) return toast('Finish the current import or save first.'); respond(0); }, { kind: 'primary' });
  const s = (updateSheet = sheet(prompt.title, [h('p', {}, prompt.message), prompt.detail && h('p', { class: 'hint' }, prompt.detail), h('div', { class: 'sheet-actions' }, prompt.buttons[1] && button(prompt.buttons[1], () => respond(1)), act)], { onClose: () => { if (!answered) desktop.respondToUpdate(prompt.id, 1); } }));
});

/** Updates are looked for quietly at startup, so the window has to say when one is found. */
async function noticeUpdate() {
  const found = await desktop.updateStatus().catch(() => null), next = found?.available || found?.ready ? found : null;
  if (next?.version === update?.version && next?.ready === update?.ready) return;
  update = next; drawTitlebar();
}
if (desktop) { setTimeout(noticeUpdate, 15000); setInterval(noticeUpdate, 60000); addEventListener('focus', noticeUpdate); }

/* Start */
addEventListener('themechange', drawTitlebar);
bus.addEventListener('playlists', drawSidebar);
bus.addEventListener('accounts', drawTitlebar);
bus.addEventListener('online', () => { redraw(); drawSidebar(); if (['home', 'artist', 'genres', 'listening'].includes(state.view)) refresh(); enrich(); });

async function start() {
  drawTitlebar(); drawSidebar();
  let signedIn = false, problem = null;
  const session = spotify.start().then((v) => { signedIn = v; }, (error) => { problem = error; });
  try {
    const summary = await ask('load');
    setSummary(summary);
    await loadPlaylists();
    startOver(summary.ready ? 'home' : 'make');
    if (summary.migrated) { toast(`Moved ${plural(summary.migrated, 'play')} over from your earlier version.`); if (!online.asked()) askOnline(); }
  } catch (error) { main.replaceChildren(h('div', { class: 'welcome' }, h('div', {}, h('h1', {}, 'Your library could not be opened'), h('p', { class: 'lead' }, error.message + ' Nothing has been deleted.')), h('div', { class: 'row' }, button('Try again', () => location.reload(), { kind: 'primary' }), button('Delete everything', () => confirmSheet('Start over with an empty library?', 'This deletes the listening history, kept playlists and taste settings on this computer. You can import your history again afterwards.', 'Delete everything', () => deleteEverything(go)), { kind: 'danger' })))); return; }
  await session;
  await welcomeBack(problem, signedIn);
  await lookupsReady();
  enrich();
}
/** Show who is connected. After a sign-in, carry on with the playlist they were sending. */
async function welcomeBack(problem, signedIn) {
  if (problem) toast(problem.message);
  if (spotify.connected()) await spotify.loadProfile().catch((error) => { if (signedIn) toast(error.message); });
  if (signedIn && spotify.profile()) {
    toast('Spotify is connected as ' + spotify.profile().display_name + '.');
    const id = spotify.returnTo(), playlist = id === 'draft' ? state.draft : state.playlists.find((p) => p.id === id);
    if (playlist?.tracks.length && !state.busy) { document.querySelectorAll('dialog[open]').forEach((d) => d.close()); go(...(id === 'draft' ? ['make'] : ['playlist', id])); sendToSpotify(playlist, () => persist(playlist)); }
  }
  changed('accounts');
  if (state.view === 'settings' && signedIn) go('settings');
}
spotify.onReturn((problem) => welcomeBack(problem, !problem));
start();
