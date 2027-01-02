import { spotifyMark } from './brand.js';
import { artistName } from './face.js';
import {
  button, confirmSheet, day, download, field, fill, h, icon, iconButton, keepFocus, link, menu, pickFile, plural, segmented, sheet, toast, toggle,
} from './kit.js';
import { SENT } from './lookups.js';
import { refresh } from './route.js';
import { problem } from './send-parts.js';
import { chooseClient, connectButton, setupSteps, youtube, youtubeSignIn } from './send.js';
import { ask, bus, changed, desktop, flushAll, forgetSaves, forgetSent, loadPlaylists, online, recentStarts, setSummary, spotify, state, working } from './state.js';

const SECTIONS = [['accounts', 'Accounts', accounts], ['lookups', 'Online lookups', lookups], ['history', 'Your history', history],
  ['taste', 'Your taste', taste], ['appearance', 'Appearance', appearance], ['about', 'About', about], ['delete', 'Start over', removal]];
let follow = null; // hears of accounts changed elsewhere, for the page on screen only

/** One page of settings. `id` is the section to start at. */
export function renderSettings(main, { id, returning, importFiles, moveOver, go }) {
  const parts = SECTIONS.filter(([name]) => state.summary.ready || (name === 'taste' ? putAside().length : name === 'delete' ? state.playlists.length || state.draft || state.summary.left : true)).map(([name, title, make]) => {
    const body = h('div', { class: 'setting-list' }), node = h('section', { dataset: { name } }, h('h2', { tabIndex: -1 }, title), body);
    return { name, title, node, draw: () => make(body, { importFiles, moveOver, go }) };
  });
  const list = h('nav', { class: 'settings-nav', 'aria-label': 'Settings' }, parts.map(({ name, title }) =>
    h('button', { type: 'button', dataset: { name }, onClick: () => open(name) }, title)));
  let opened = 0;
  const open = (name) => {
    opened = performance.now();
    const { node } = parts.find((p) => p.name === name) || parts[0];
    node.scrollIntoView();
    node.firstChild.focus({ preventScroll: true });
    mark(name);
  };
  const mark = (name) => {
    list.querySelector('[aria-current]')?.removeAttribute('aria-current');
    list.querySelector(`[data-name=${name}]`).setAttribute('aria-current', 'true');
  };
  const page = h('div', { class: 'page settings' }, h('div', { class: 'page-head' }, h('h1', {}, 'Settings')),
    h('div', { class: 'settings-in' }, list, h('div', {}, parts.map((p) => p.node))));

  bus.removeEventListener('accounts', follow);
  bus.addEventListener('accounts', follow = () => (page.isConnected ? parts[0].draw() : bus.removeEventListener('accounts', follow)));
  for (const p of parts) p.draw();
  main.replaceChildren(page);
  mark(parts[0].name);
  // The section at the top of the window is the one named in the list. The last ones are too short to get there, so the end of the
  // page belongs to the last, unless one of them was just chosen.
  const follows = () => performance.now() - opened > 400, last = parts.at(-1).name;
  const atEnd = () => main.scrollTop > 0 && main.scrollTop + main.clientHeight >= main.scrollHeight - 2;
  const seen = new IntersectionObserver((entries) => {
    const now = entries.filter((e) => e.isIntersecting).at(-1);
    if (now && follows()) mark(atEnd() ? last : now.target.dataset.name);
  }, { root: main, rootMargin: '-10% 0px -80%' });
  for (const p of parts) seen.observe(p.node);
  page.append(h('i', { class: 'page-end' }));
  new IntersectionObserver(([end]) => { if (end.isIntersecting && atEnd() && follows()) mark(last); }, { root: main })
    .observe(page.lastChild);
  if (id && !returning) requestAnimationFrame(() => open(id));
}
const fail = (error) => toast(error.message);
/** One thing to set: what it is, one line about it, and what can be done. */
const setting = (name, about, ...actions) => h('div', { class: 'setting' },
  h('div', {}, h('h3', {}, name), about && h('p', { class: 'hint' }, about)),
  h('div', { class: 'row' }, actions));

/* Accounts */
async function accounts(node) {
  const parts = await Promise.all([spotifyAccounts(), youtubeAccount(() => accounts(node))]);
  fill(node, parts);
}
/** A service: its sign or the picture of who is signed in, what is connected, one button, and the rest in a menu. */
function service({ picture, glyph, name, state: now, on, about, action, more }) {
  return h('div', { class: 'service' },
    picture ? h('img', { class: 'service-sign', src: picture, alt: '' }) : h('span', { class: 'service-sign' }, icon(glyph, 22)),
    h('div', {}, h('h3', {}, name, h('span', { class: 'state' + (on ? ' on' : '') }, now)), h('p', { class: 'hint' }, about)),
    h('div', { class: 'row' }, action,
      more?.length > 0 && iconButton('More', 'more', (e) => menu(e.currentTarget, more, { align: 'end', label: 'Account' }),
        { 'aria-haspopup': 'menu' })));
}
const done = () => changed('accounts');
/** Signing out also forgets what was sent with that account. True when it worked. */
async function leave(step) {
  try { await step; await forgetSent(); return true; } catch (error) { fail(error); } finally { done(); }
}
async function spotifyAccounts() {
  const list = await spotify.accounts().catch((error) => { fail(error); return []; }), me = spotify.connected() && spotify.profile(),
    connect = (options) => spotify.connect(options).catch(fail);
  const ownApp = { label: 'Use your own Spotify app', glyph: 'settings', run: ownClient };
  const others = list.filter((a) => !a.active);
  return [service({
    glyph: 'song', picture: me?.images?.at(-1)?.url, name: spotifyMark(), on: spotify.connected(),
    state: me ? me.display_name : spotify.connected() ? 'Connected' : 'Not connected',
    about: spotify.connected() ? 'Your playlists are saved here. Spotify asks you to sign in again every six months. '
      + 'Disconnecting forgets which playlists were saved. They stay on Spotify, but sending one again makes a new one.'
      : 'Save playlists to your account, and search all of Spotify.',
    action: spotify.connected() ? button('Disconnect', async () => {
      if (await leave(spotify.disconnect())) toast('Disconnected. The sign-in was removed from this computer.');
    }, { title: 'Signs out and forgets this account here. Your Spotify playlists stay.' })
      : connectButton('Connect Spotify', fail, { another: list.length > 0 }, 'primary'),
    more: [spotify.connected() && { label: 'Add another account', glyph: 'plus', run: () => connect({ another: true }) },
      ownApp].filter(Boolean),
  }), others.length > 0 && h('ul', { class: 'list accounts' }, others.map((a) => h('li', {},
    a.images.length ? h('img', { class: 'avatar', src: a.images.at(-1).url, alt: '' }) : icon('artist'), h('span', {}, a.display_name),
    a.expired ? connectButton('Sign in again', fail, { another: true }, 'plain')
      : button('Use', async () => { await working(() => spotify.switchTo(a.id)).catch(fail); done(); }),
    iconButton('Forget ' + a.display_name, 'close', () => leave(spotify.removeAccount(a.id))))))];
}
function ownClient() {
  const id = h('input', { type: 'text', value: spotify.client() === spotify.defaultClient ? '' : spotify.client(),
    placeholder: '32 letters and numbers', spellcheck: false, autocomplete: 'off' });
  sheet('Use your own Spotify app', [
    h('p', {}, 'Spotify limits small apps to five invited people. If your account is refused, make a free app of your own.'),
    h('ol', { class: 'steps' },
      h('li', {}, 'Create an app at the ', link('Spotify dashboard', 'https://developer.spotify.com/dashboard'),
        '. Its owner needs Premium.'),
      h('li', {}, 'Add this redirect address: ', h('code', {}, 'http://127.0.0.1:8791/callback')),
      h('li', {}, 'Paste its Client ID below. Never paste the Client Secret.')),
    field('Client ID', id),
    h('div', { class: 'sheet-actions' }, button('Connect with this app',
      () => spotify.connect({ clientId: id.value.trim() || spotify.defaultClient }).catch(fail), { kind: 'primary' }))]);
  id.focus();
}
async function youtubeAccount(draw) {
  const base = { glyph: 'play', name: 'YouTube', state: 'Not connected' };
  if (!desktop) return service({ ...base, about: 'Available in the Windows app.' });
  const s = await youtube('status').catch((error) => { fail(error); return {}; });
  const replace = { label: 'Replace the key', glyph: 'file', run: async () => {
    try { if (await chooseClient()) draw(); } catch (error) { fail(error); }
  } };
  if (s.connected) return service({ ...base, state: s.channel || 'Connected', on: true, more: [replace],
    about: `Your playlists are saved here. ${s.searchesLeft} of 100 searches left today.`,
    action: button('Disconnect', async () => { await youtube('disconnect').catch(fail); draw(); }) });
  return service({ ...base, about: s.configured ? 'The key is here. What is left is to switch YouTube on and sign in.'
    : 'Save playlists to your channel. Free, with a key of your own from Google.', more: s.configured && [replace],
  action: button(s.configured ? 'Connect YouTube' : 'Set up YouTube', () => setUpYouTube(draw), { kind: s.configured ? 'primary' : 'plain' }) });
}
/** The same steps as when sending a playlist, in a window of their own. It closes once YouTube is connected. */
function setUpYouTube(draw) {
  const body = h('div', { class: 'stack' }), signIn = youtubeSignIn();
  const setup = sheet('Set up YouTube', body, { wide: true, onClose: () => { signIn.cancel(); draw(); } });
  const show = async (error) => {
    const { configured = false, project = null } = await youtube('status').catch(() => ({}));
    fill(body, error && problem(error), h('p', {}, 'Only needed once. No payment details are asked for.'),
      setupSteps({ configured, project, off: !!error?.off, onLoaded: () => show(), onProblem: show,
        connect: signIn.button({ off: !!error?.off, disabled: !configured, onDone: () => setup.close(), onProblem: show }) }));
  };
  show();
}

/* Online lookups */
let lastfm = false;
const callLastfm = async (method, body) => {
  const r = await fetch('/api/lastfm', { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) }),
    data = await r.json();
  if (!r.ok) throw new Error(data.error);
  lastfm = data.configured;
};
function lookups(node) {
  const allowed = localStorage.getItem('studio-online') === 'on';
  const again = () => keepFocus(() => node, () => lookups(node));
  const draw = () => fill(node,
    toggle('Find new music, covers and genres', 'Free, and without an account. ' + SENT.always, allowed,
      (v) => { online.set(v); again(); }),
    online.on() && toggle('Sooner covers, albums, similar artists and a short text', SENT.more, online.agreed(),
      (v) => { online.answerTerms(v); again(); }),
    allowed && toggle('Show artist photos', SENT.photos,
      localStorage.getItem('studio-photos') === 'on', (v) => online.setPhotos(v)),
    setting(['Last.fm', lastfm && h('span', { class: 'state on' }, 'On')],
      'A second opinion on which songs belong together, with a free key. With it, song and artist names also go to Last.fm.',
      lastfm ? button('Remove key', () => callLastfm('DELETE').then(draw, fail)) : button('Add a key', () => lastfmKey(draw))));
  draw();
  callLastfm('GET').then(() => { if (lastfm) draw(); }, () => {});
}
function lastfmKey(draw) {
  const key = h('input', { type: 'password', placeholder: '32 letters and numbers', autocomplete: 'off' });
  const save = async (e) => {
    e.preventDefault();
    try { await callLastfm('POST', { key: key.value.trim() }); s.close(); draw(); toast('Last.fm is on.'); } catch (error) { fail(error); }
  };
  const s = sheet('Add Last.fm', h('form', { class: 'stack', onSubmit: save },
    h('p', {}, 'Get a free key from ', link('Last.fm', 'https://www.last.fm/api/account/create'),
      ' and paste it here. It stays on this computer.'),
    field('API key', key), h('div', { class: 'sheet-actions' },
      h('button', { class: 'button primary', type: 'submit' }, 'Check and save'))));
  key.focus();
}

/* What the app knows */
function history(node, { importFiles, moveOver }) {
  const { summary } = state;
  fill(node, setting(!summary.ready ? 'Nothing imported yet' : summary.sample ? 'A made-up listener' : plural(summary.plays, 'play'),
    !summary.ready ? 'Bring the file Spotify sends you.' : summary.sample ? 'Import your own history to replace it.'
      : `From ${day(summary.first)} to ${day(summary.last)}, stored on this computer.`,
    button(summary.ready && !summary.sample ? 'Import more' : 'Import history',
      async () => importFiles(await pickFile('.json,.zip', { multiple: true })), { glyph: 'upload' })),
    summary.unmoved && !summary.sample && setting('From your earlier version', 'Its history could not be read, so it is not here yet. Nothing of it was deleted.', button('Try again', moveOver)));
}
/** Everything the person does not want suggested, in lists. */
const putAside = () => [['Never suggest these songs', 'never', 'songs'], ['Never suggest these artists', 'never', 'artists'],
  ['Kept out by a second “Less like this”', 'refused', 'songs'],
  ['Songs left out of your taste', 'muted', 'songs'], ['Artists left out of your taste', 'muted', 'artists']]
  .map(([title, group, type]) => ({ title, group, type, items: state.summary[group]?.[type] || [] })).filter((g) => g.items.length);
function taste(node) {
  const groups = putAside();
  const back = async ({ group, type }, key) => {
    setSummary(group === 'refused' ? { ...state.summary, refused: await ask('takeBack', { key }) } : await ask('taste', { group, type, key, on: false }));
    taste(node);
  };
  fill(node,
    groups.map((g) => h('div', {}, h('h3', {}, g.title), h('ul', { class: 'list' }, g.items.map((t) => h('li', {},
      h('span', {}, g.type === 'artists' ? artistName(t) : t.name), button('Bring back', () => back(g, t.key))))))),
    !groups.length && h('p', { class: 'hint' }, 'Songs and artists you never want suggested are listed here. Choose them from any song’s menu.'),
    state.summary.ready && setting('Taste card', 'Up to 300 favorite songs in a file, to blend with a friend. No dates, counts or times.',
      button('Export taste card', async () => {
        try { download('My taste', '.playlist.json', await ask('tasteCard', { name: spotify.profile()?.display_name || 'A friend' }),
          'application/json'); }
        catch (error) { fail(error); }
      })));
}

function appearance(node) { fill(node, setting('Colors', null, segmented('appearance', 'Appearance',
  [['system', 'Match Windows'], ['light', 'Light'], ['dark', 'Dark']], globalThis.theme.get(), (v) => globalThis.theme.set(v)))); }

async function about(node) {
  const u = await desktop?.updateStatus().catch(() => null);
  fill(node, setting('Playlist Studio' + (u ? ' ' + u.current : ''), ['Free, with no account, ads or tracking. Music data comes from ',
    link('ListenBrainz', 'https://listenbrainz.org'), ', MusicBrainz and Wikidata, covers from Spotify and the Cover Art Archive,'
    + ' photos of artists from Spotify and Wikimedia Commons, and texts about them from Wikipedia. It is not made or endorsed by Spotify, YouTube or Last.fm.'],
  desktop && button('Check for updates', () => desktop.checkForUpdates()),
    button('Keyboard shortcuts', () => bus.dispatchEvent(new Event('shortcuts')))));
}

function removal(node, { go }) {
  const { plays, sample } = state.summary;
  if (sample) {
    const made = state.playlists.length, close = () => closeSample(go);
    return fill(node, setting('This is the sample', 'Your own playlists and settings are kept, and come back when you close it.', button('Close the sample', () => (made
      ? confirmSheet('Close the sample?', `The ${plural(made, 'playlist')} you kept in it will be gone. Your own playlists stay.`, 'Close the sample', close) : close()))));
  }
  const { left } = state.summary;
  fill(node, left && setting('Not everything is gone yet', `Still on this computer: ${leftNames(left)}.`,
    button('Delete the rest', finishDeleting, { kind: 'danger' })),
  (plays || state.playlists.length || state.draft || !left) && setting('An empty app again',
    'Your history, kept playlists, taste and saved lookups, removed from this computer.',
    button('Delete everything', () => confirmSheet('Delete your history and playlists?',
      `This removes ${plays ? plural(plays, 'play') + ', ' : ''}your ${plural(state.playlists.length, 'kept playlist')}, all taste settings and saved lookups from this computer. `
      + 'It cannot be undone. Playlists already on Spotify or YouTube stay there.', 'Delete everything', () => deleteEverything(go)),
        { kind: 'danger' })));
}
async function closeSample(go) {
  if (state.busy) return toast('Finish the current import or save first.');
  setSummary(await ask('leaveSample'));
  state.draft = null; state.playlists = [];
  await loadPlaylists();
  go('home');
}
/**
 * The library goes first, in one step: when that fails nothing was deleted and everything stays on screen. What is kept elsewhere follows,
 * and whatever is left of that can be tried again, also after a restart.
 */
export async function deleteEverything(go) {
  if (state.busy) return toast('Finish the current import or save first.');
  if (state.summary.sample) return closeSample(go);
  flushAll(); // so that nothing typed a moment ago is stored afterwards, or lost when this fails
  try { setSummary(await working(() => ask('clear', { also: ['lookups', ...(desktop ? ['computer'] : [])] }))); } catch (error) {
    return toast('Nothing was deleted. ' + error.message, { label: 'Try again', run: () => deleteEverything(go) });
  }
  forgetSaves(); state.draft = null; state.playlists = []; recentStarts.clear();
  localStorage.removeItem('studio-recent-recommendations'); // left by version 1
  changed('playlists'); go('make'); // nothing on screen asks for the old covers any more
  await finishDeleting();
}
/** What is not part of the library, and how it is deleted. */
const ELSEWHERE = {
  earlier: ['the history of your earlier version', () => {}], // the worker does that one
  lookups: ['saved lookups', async () => {
    const answer = await fetch('/api/lookups', { method: 'DELETE', headers: { 'Content-Type': 'application/json' } });
    if (!answer.ok) throw new Error('The lookups could not be deleted.');
  }],
  computer: ['saved pictures and notes about YouTube playlists', async (at) => { if (!(await desktop.forget(at))) throw new Error('Something could not be deleted.'); }],
};
const leftNames = ({ parts }) => new Intl.ListFormat('en').format(parts.map((part) => ELSEWHERE[part][0]));
/** Delete what is left, each part whatever happens to the others. Only what is really gone is crossed off. */
export async function finishDeleting() {
  if (!state.summary.left) return;
  const { at, parts } = state.summary.left;
  await working(() => Promise.allSettled(parts.map(async (part) => { await ELSEWHERE[part][1](at); setSummary(await ask('gone', { part })); })));
  if (state.summary.left) toast(`Not everything could be deleted. Still on this computer: ${leftNames(state.summary.left)}.`, { label: 'Try again', run: finishDeleting });
  if (state.view === 'settings') refresh();
}
