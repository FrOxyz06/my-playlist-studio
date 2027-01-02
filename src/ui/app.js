import { slide } from './motion.js';
import { tellApart } from './shelf-names.js';
import { decodePlaylist } from '../core/share.js';
import { button, confirmSheet, day, empty, h, icon, iconButton, menu, number, pickFile, plural, sheet, toast } from './kit.js';
import { addPlaylist, ask, bus, changed, desktop, forgetSent, keep, loadPlaylists, newRecipe, online, lookupsReady, persist, removePlaylist, setSummary, spotify, state, working } from './state.js';
import { focusFind, hasEditor, redraw, renderMake, startWith, undo } from './make.js';
import { leaderOf, playlistArt } from './covers.js';
import { renderArtist } from './artist.js';
import { renderGenres } from './genres.js';
import { remindHome, renderHome } from './home.js';
import { renderListening } from './listening.js';
import * as store from './store.js';
import { deleteEverything, finishDeleting, renderSettings } from './settings.js';
import { askOnline, enrich } from './lookups.js';
import { back, canGoBack, go, onRoute, refresh, startOver } from './route.js';
import { openSearch } from './search.js';
import { sendToSpotify } from './send.js';
import { renderWaiting, renderWelcome } from './welcome.js';

const main = document.getElementById('main'), sidebar = document.getElementById('sidebar'), titlebar = document.getElementById('titlebar');
if (desktop) document.documentElement.classList.add('desktop');

/* Navigation */
/** Draws the page for a place in the app. Route.js decides when, and remembers the way back. */
onRoute(async (view, id, returning) => {
  main.dataset.view = view + ' ' + (id || '');
  drawSidebar(); drawTitlebar();
  try { await drawPage(view, id, returning); } catch (error) {
    console.error(error);
    main.replaceChildren(h('div', { class: 'page' }, empty('This page could not be shown', 'Your music is still here.',
      button('Try again', refresh, { kind: 'primary' }))));
  }
});
/** What a page is for, on the pages that need a history to show anything. */
const WAITING = {
  listening: ['Your listening', 'Your top songs, artists and hours appear here once your history is in.'],
  genres: ['Artists and genres', 'The artists you play and their genres appear here once your history is in.'],
};
const isWaiting = (view, id) => !state.summary.ready && !id && !!WAITING[view];
/** The first screen stands in for Home and Make until there is something to show there. */
const isWelcome = (view, id) => !state.summary.ready && !id && !WAITING[view] && view !== 'settings'
  && !(view === 'make' && state.draft?.recipe.seeds.length);
/** Pages to draw again when lookups go on or off. The first screen shows nothing from outside, and someone may be typing there. */
const hasPictures = (view, id) => ['home', 'artist', 'genres', 'listening'].includes(view) && !isWelcome(view, id) && !isWaiting(view, id);
function drawPage(view, id, returning) {
  if (view === 'settings') return renderSettings(main, { id, returning, importFiles, moveOver, go });
  if (isWaiting(view, id)) return renderWaiting(main, view, WAITING[view], { importHistory });
  if (isWelcome(view, id)) return renderWelcome(main, { importHistory, trySample });
  if (view === 'home') return renderHome(main, { importHistory });
  if (view === 'artist') return renderArtist(main, id);
  if (view === 'genres') return renderGenres(main, id, returning);
  if (view === 'listening') return renderListening(main);
  return renderMake(main, id ? state.playlists.find((p) => p.id === id) : null);
}
async function trySample() {
  setSummary(await ask('sample'));
  state.draft = null; state.playlists = [];
  startOver('home');
}

/** Names cut short in the sidebar, or hidden in a narrow window: whole beside the one the keyboard is at. The mouse has the title. */
const tip = h('span', { class: 'shelf-tip', 'aria-hidden': 'true' });
sidebar.addEventListener('focusout', () => tip.remove());
sidebar.addEventListener('focusin', ({ target }) => {
  const name = target.matches('.shelf-item:focus-visible') && target.querySelector('b');
  if (!name || (name.offsetWidth && name.scrollWidth <= name.clientWidth)) return tip.remove();
  const { right, top, height } = target.getBoundingClientRect();
  tip.textContent = target.title; tip.style.left = right + 8 + 'px'; tip.style.top = top + height / 2 + 'px';
  document.body.append(tip);
});
// Remember the order only for this session. Never reorder the stored playlists.
const lastOpened = new WeakMap();
let recentFirst = false, opened = 0;
function drawSidebar() {
  const selected = state.playlists.find((p) => p.id === state.openId);
  if (selected) lastOpened.set(selected, ++opened);
  const shelf = recentFirst ? state.playlists.slice().sort((a, b) =>
    (lastOpened.get(b) || 0) - (lastOpened.get(a) || 0)) : state.playlists;
  tip.remove();
  // `brief` is the name under the icon, where the window is too narrow for the one beside it.
  const isOn = (view) => !isWelcome(state.view, state.openId) && (state.view === view || (view === 'genres' && state.view === 'artist'));
  const from = sidebar.querySelector('.nav-mark')?.getBoundingClientRect().top;
  const item = (view, label, glyph, brief = label) => h('button', { type: 'button', class: 'nav', title: label, 'aria-label': label, dataset: { brief }, 'aria-current': isOn(view) ? 'page' : null, onClick: () => go(view) }, isOn(view) && h('span', { class: 'nav-mark' }), icon(glyph), h('span', {}, label));
  const about = tellApart(state.playlists), focused = sidebar.contains(document.activeElement) ? document.activeElement.title : null, scroll = sidebar.querySelector('.shelf')?.scrollTop || 0;
  sidebar.replaceChildren(item('home', 'Home', 'home'), item('make', 'Make a playlist', 'make', 'Make'), item('genres', 'Artists and genres', 'artist', 'Artists'), item('listening', 'Your listening', 'listening', 'Listening'),
    state.summary.ready && h('section', { class: 'library-counts' },
      h('b', {}, state.summary.sample ? 'Sample library' : 'Your library'),
      h('span', {}, plural(state.summary.songs, 'song') + ' · ' + plural(state.summary.artists, 'artist')),
      h('small', {}, 'Through ' + day(state.summary.last))),
    h('h2', { class: 'shelf-heading' }, 'Kept playlists',
      shelf.length > 1 && h('button', { type: 'button', class: 'recent-sort', 'aria-pressed': String(recentFirst),
        title: 'Recently opened first this session', onClick: () => {
          recentFirst = !recentFirst;
          drawSidebar();
          sidebar.querySelector('.shelf').scrollTop = 0;
        } }, 'Recent')),
    state.playlists.length ? h('ul', { class: 'shelf' }, shelf.map((p) => h('li', {}, h('button', { type: 'button', class: 'shelf-item', title: p.name + ', ' + about.get(p.id), 'aria-current': state.openId === p.id ? 'page' : null, onClick: () => go('playlist', p.id) }, thumbnail(p), h('span', {}, h('b', {}, p.name), h('small', { class: 'figures' }, about.get(p.id)))))))
      : h('div', { class: 'shelf' }, h('p', { class: 'hint shelf-empty' }, 'Playlists you keep appear here.')),
    h('hr', {}), h('button', { type: 'button', class: 'nav', title: 'Import history', 'aria-label': 'Import history', dataset: { brief: 'Import' }, onClick: importHistory }, icon('upload'), h('span', {}, 'Import history')),
    h('button', { type: 'button', class: 'nav', title: 'Open a shared playlist', 'aria-label': 'Open a shared playlist', dataset: { brief: 'Open' }, onClick: openShared }, icon('file'), h('span', {}, 'Open a shared playlist')),
    item('settings', 'Settings', 'settings'));
  sidebar.querySelector('.shelf').scrollTop = scroll;
  slide(sidebar.querySelector('.nav-mark'), from);
  if (focused) sidebar.querySelector(`[title="${CSS.escape(focused)}"]`)?.focus({ preventScroll: true });
}
/** The leading cover of a kept playlist. It is kept with the list, so it does not blink each time the sidebar is drawn. */
const thumbnails = new Map();
function thumbnail({ id, tracks }) {
  const now = online.on() + tracks.slice(0, 4).map((t) => t.key).join(' ') + leaderOf(tracks)?.key, old = thumbnails.get(id);
  if (old?.now === now) return old.node;
  const node = playlistArt(tracks);
  thumbnails.set(id, { now, node });
  return node;
}
let update = null; // a newer version, once one has been found
function drawTitlebar() {
  const p = spotify.profile(), picture = p?.images?.at(-1)?.url, dark = document.documentElement.dataset.theme === 'dark';
  titlebar.replaceChildren(h('div', { class: 'wordmark' }, h('img', { src: '/assets/icon.svg', alt: '' }), h('span', {}, 'Playlist Studio')),
    h('div', { class: 'titlebar-back' }, canGoBack() && iconButton('Back (Alt Left)', 'back', back)),
    h('button', { type: 'button', class: 'find', title: 'Search songs, artists and commands', onClick: () => openSearch(), 'aria-keyshortcuts': 'Control+K' }, icon('search', 16), h('span', {}, 'Search'), h('kbd', {}, 'Ctrl K')),
    h('div', { class: 'titlebar-end' }, update && button(update.ready ? 'Restart to update' : 'Update available', () => desktop.checkForUpdates(), { kind: 'update', title: 'Version ' + update.version }),
      iconButton(dark ? 'Switch to light' : 'Switch to dark', dark ? 'sun' : 'moon', switchTheme), h('button', { type: 'button', class: 'account', title: p ? 'Spotify: ' + p.display_name : 'Accounts', 'aria-haspopup': p ? 'menu' : null, onClick: (e) => (p ? accountMenu(e.currentTarget) : go('settings', 'accounts')) }, picture ? h('img', { class: 'avatar', src: picture, alt: '' }) : icon('artist'), h('span', {}, p ? p.display_name : spotify.connected() ? 'Spotify' : 'Not connected'))));
}

/** Switch, leave or manage, without a trip to Settings. */
async function accountMenu(anchor) {
  const others = (await spotify.accounts().catch(() => [])).filter((a) => !a.active && !a.expired);
  const change = (task) => working(task).catch((error) => toast(error.message)).finally(() => changed('accounts'));
  menu(anchor, [
    ...others.map((a) => ({ label: 'Use ' + a.display_name, glyph: 'swap', run: () => change(() => spotify.switchTo(a.id)) })),
    { label: 'Disconnect Spotify', glyph: 'close', run: () => change(async () => { await spotify.disconnect(); await forgetSent(); }) },
    '-',
    { label: 'Accounts', glyph: 'settings', run: () => go('settings', 'accounts') },
  ], { align: 'end', label: 'Spotify account' });
}

export const switchTheme = () => globalThis.theme.set(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
export const importHistory = async () => importFiles(await pickFile('.json,.zip', { multiple: true }));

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
    } catch (error) {
      return problemSheet('This shared file could not be opened', [error.message], 'It may have been changed or cut off on the way. '
        + 'Ask your friend to use “Share with a friend” or “Export taste card” once more, and to send you the new file.');
    }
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

/** For the first history here. A playlist made before there was any is kept, and a new one starts from that history. */
async function keepEarlier() {
  state.draft = null; await loadPlaylists();
  const kept = state.draft?.tracks.length ? await keep(state.draft) : null;
  state.draft = null;
  return kept;
}
const nowKept = (kept) => (kept ? ` “${kept.name}” is now in your kept playlists.` : '');
let importing = false;
async function importFiles(files) {
  if (!files.length || importing) return;
  importing = true; state.busy++;
  const label = h('p', {}, 'Reading your files'), count = h('p', { class: 'hint figures' }, ' '), s = sheet('Importing', h('div', { class: 'stack', role: 'status' }, label, h('progress', { 'aria-label': 'Importing' }), count), { busy: () => importing });
  try {
    const result = await ask('import', { files }, (p) => { label.textContent = p.stage === 'learning' ? 'Learning what you finish, skip and return to' : 'Reading ' + p.name; if (p.plays) count.textContent = number(p.plays) + ' plays so far'; });
    importing = false; s.close();
    if (!result.ready || (!result.added && !result.duplicates)) {
      return void problemSheet('No listening history found', result.notes); // what was here, sample or history, stays
    }
    const first = !state.summary.ready || state.summary.sample;
    setSummary(result);
    const kept = first ? await keepEarlier() : null;
    // More history means a better playlist, unless someone has already arranged this one by hand.
    if (result.added && state.draft && !state.draft.tracks.some((t) => t.locked)) state.draft.tracks = [];
    startOver('home');
    toast((result.added ? `Added ${plural(result.added, 'play')}, back to ${day(result.first)}.` + (result.duplicates ? ` ${number(result.duplicates)} were already here.` : '') : 'You already had all of these plays.') + nowKept(kept),
      result.canUndo ? { label: 'Undo', run: undoImport } : undefined);
    if (result.notes.length) problemSheet('Some files were skipped', result.notes);
    if (first && !online.asked()) askOnline(); else enrich();
  } catch (error) { importing = false; s.close(); problemSheet('The import did not finish', [error.message]); } finally { importing = false; state.busy--; }
}
async function undoImport() {
  try { setSummary(await working(() => ask('undoImport'))); } catch (error) {
    return toast('Those plays are still here. ' + error.message, { label: 'Try again', run: undoImport });
  }
  if (state.draft && !state.draft.tracks.some((t) => t.locked)) state.draft.tracks = [];
  startOver('home'); toast('Those plays were taken out again.');
}
/** What version 1 left could not be read at the start. Asked for by hand, so it never joins another history by itself. */
async function moveOver() {
  const first = !state.summary.ready;
  let summary;
  try { summary = await working(() => ask('moveOver')); } catch { return cannotMove(); }
  setSummary(summary);
  const kept = first && summary.ready ? await keepEarlier() : null;
  if (summary.migrated) { startOver('home'); enrich(); } else refresh();
  toast(summary.migrated ? `Moved ${plural(summary.migrated, 'play')} over from your earlier version.` + nowKept(kept) : 'Your earlier version has nothing that is not here already.');
}
const cannotMove = () => toast('The history of your earlier version could not be read. It was not deleted.', { label: 'Try again', run: moveOver });
const problemSheet = (title, notes, hint = 'Playlist Studio reads files named StreamingHistory or Streaming_History, or the ZIP that Spotify sends.') => sheet(title, [h('ul', { class: 'list' }, notes.map((n) => h('li', {}, h('span', { class: 'wrap' }, n)))), hint && h('p', { class: 'hint' }, hint)]);

const KEYS = [['Ctrl K', 'Search and commands'], ['Ctrl F', 'Find in this playlist'], ['Ctrl 1 to Ctrl 4', 'Home, make a playlist, artists and genres, your listening'], ['Alt Left', 'Back to the page before'], ['Ctrl ,', 'Settings'], ['Ctrl Z', 'Undo the last change to a playlist'], ['Up, Down', 'Move through songs'], ['Ctrl or Shift click, Ctrl A', 'Choose several songs'], ['L', 'Lock a song in place'], ['S', 'Swap a song'], ['Delete', 'Remove a song'], ['Alt Up, Alt Down', 'Move a song'], ['Enter', 'Open a song’s menu']];
export function shortcuts() { sheet('Keyboard shortcuts', h('ul', { class: 'list' }, KEYS.map(([key, what]) => h('li', {}, h('span', {}, what), h('kbd', {}, key))))); }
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
bus.addEventListener('online', () => { redraw(); drawSidebar(); if (hasPictures(state.view, state.openId)) refresh(); enrich(); });

/**
 * Show Home as it was last time, and the kept playlists, while the history is still being read. The page looks in the storage itself,
 * because the worker is only just starting. Anything pressed meanwhile is answered once the history is there.
 */
async function openEarly() {
  const [summary, playlists, seen] = await Promise.all([store.get('kv', 'opening'), store.all('playlists'), store.get('kv', 'home')]);
  if (!summary?.ready) return null;
  setSummary(summary);
  await loadPlaylists(playlists);
  remindHome(seen);
  startOver('home');
  return summary;
}

async function start() {
  drawTitlebar(); drawSidebar();
  let signedIn = false, problem = null;
  const session = spotify.start().then((v) => { signedIn = v; }, (error) => { problem = error; });
  try {
    const loading = ask('load');
    loading.catch(() => {}); // reported below, once it is waited for
    await lookupsReady(); // the first pictures are asked for as soon as a page is drawn
    const early = await openEarly().catch(() => null), summary = await loading;
    setSummary(summary);
    if (!early) await loadPlaylists();
    if (!early || summary.plays !== early.plays) startOver(summary.ready ? 'home' : 'make');
    if (summary.migrated) { toast(`Moved ${plural(summary.migrated, 'play')} over from your earlier version.`); if (!online.asked()) askOnline(); }
    else if (summary.unmoved) cannotMove();
    if (summary.left) finishDeleting(); // the rest of what was to be deleted before the app was closed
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
  if (state.view === 'settings' && signedIn) refresh();
}
spotify.onReturn((problem) => { changed('returned'); welcomeBack(problem, !problem); });
start();
