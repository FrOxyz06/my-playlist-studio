import { spotifyMark } from './brand.js';
import { artistName } from './face.js';
import {
  button, confirmSheet, day, download, field, fill, h, icon, iconButton, link, menu, number, pickFile, plural, segmented, sheet, toast, toggle,
} from './kit.js';
import { chooseClient, clientSteps, connectButton, youtube } from './send.js';
import { ask, bus, changed, desktop, forgetSaves, forgetSent, online, recentStarts, setSummary, spotify, state, working } from './state.js';

const SECTIONS = [['accounts', 'Accounts', accounts], ['lookups', 'Online lookups', lookups], ['history', 'Your history', history],
  ['taste', 'Your taste', taste], ['appearance', 'Appearance', appearance], ['about', 'About', about], ['delete', 'Start over', removal]];
let follow = null; // hears of accounts changed elsewhere, for the page on screen only

/** One page of settings. `id` is the section to start at. */
export function renderSettings(main, { id, returning, importFiles, go }) {
  const parts = SECTIONS.filter(([name]) => state.summary.ready || !['taste', 'delete'].includes(name)).map(([name, title, make]) => {
    const body = h('div', { class: 'setting-list' }), node = h('section', { dataset: { name } }, h('h2', { tabIndex: -1 }, title), body);
    return { name, title, node, draw: () => make(body, { importFiles, go }) };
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
  const list = await spotify.accounts().catch(() => []), me = spotify.connected() && spotify.profile(),
    connect = (options) => spotify.connect(options).catch(fail);
  const ownApp = { label: 'Use your own Spotify app', glyph: 'settings', run: ownClient };
  const others = list.filter((a) => !a.active);
  return [service({
    glyph: 'song', picture: me?.images?.at(-1)?.url, name: spotifyMark(), on: spotify.connected(),
    state: me ? me.display_name : spotify.connected() ? 'Connected' : 'Not connected',
    about: spotify.connected() ? 'Your playlists are saved here. Spotify asks you to sign in again every six months.'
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
  const s = await youtube('status').catch(() => ({}));
  const load = async () => { try { return await chooseClient(); } catch (error) { fail(error); } };
  const step = (label, action, kind) => button(label, async (e) => {
    e.currentTarget.disabled = true;
    try { await youtube(action); } catch (error) { fail(error); }
    draw();
  }, { kind });
  const replace = { label: 'Replace the client file', glyph: 'file', run: async () => { if (await load()) draw(); } };
  if (s.connected) return service({ ...base, state: s.channel || 'Connected', on: true, action: step('Disconnect', 'disconnect'),
    more: [replace],
    about: `${s.searchesLeft} of 100 searches left today. If your Google project is still in testing, the sign-in ends after seven days.` });
  if (s.configured) return service({ ...base, about: 'Set up and ready to connect.', action: step('Connect YouTube', 'connect', 'primary'),
    more: [replace] });
  return service({ ...base, about: 'Save playlists to your channel. Free, with a short setup the first time.',
    action: button('Set up YouTube', () => {
      const setup = sheet('Set up YouTube', [h('p', {}, 'Free, using your own Google project. No payment details are needed.'),
        clientSteps(),
        h('div', { class: 'sheet-actions' }, button('Load the JSON file', async () => { if (await load()) { setup.close(); draw(); } },
          { kind: 'primary' }))]);
    }) });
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
  const draw = () => fill(node,
    toggle('Find new music, covers, artist photos and genres', 'Free, and without an account.', allowed,
      (v) => { online.set(v); lookups(node); }),
    allowed && toggle('Show artist photos', 'Without this, artists are shown by the cover of a song.',
      localStorage.getItem('studio-photos') === 'on', (v) => online.setPhotos(v)),
    setting(['Last.fm', lastfm && h('span', { class: 'state on' }, 'On')],
      'A second opinion on which songs belong together, with a free key.',
      lastfm ? button('Remove key', () => callLastfm('DELETE').then(draw, fail)) : button('Add a key', () => lastfmKey(draw))),
    h('details', {}, h('summary', {}, 'What is sent, and to whom'), h('p', { class: 'hint' }, 'Song and artist names go to ListenBrainz, '
      + 'MusicBrainz and the Cover Art Archive. Artist names, and what you type in a search, also go to Wikidata to find the right artist. '
      + 'Spotify is asked for covers and pictures of artists, and Wikimedia Commons for photos. '
      + 'Your plays and dates never leave this computer.')));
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
function history(node, { importFiles }) {
  const { summary } = state;
  fill(node, setting(!summary.ready ? 'Nothing imported yet' : summary.sample ? 'A made-up listener' : plural(summary.plays, 'play'),
    !summary.ready ? 'Bring the file Spotify sends you.' : summary.sample ? 'Import your own history to replace it.'
      : `From ${day(summary.first)} to ${day(summary.last)}, stored on this computer.`,
    button(summary.ready && !summary.sample ? 'Import more' : 'Import history',
      async () => importFiles(await pickFile('.json,.zip', { multiple: true })), { glyph: 'upload' })));
}
function taste(node) {
  const groups = [['Never suggest these songs', 'never', 'songs'], ['Never suggest these artists', 'never', 'artists'],
    ['Songs left out of your taste', 'muted', 'songs'], ['Artists left out of your taste', 'muted', 'artists']]
    .map(([title, group, type]) => ({ title, group, type, items: state.summary[group][type] })).filter((g) => g.items.length);
  const back = async ({ group, type }, key) => { setSummary(await ask('taste', { group, type, key, on: false })); taste(node); };
  fill(node,
    groups.map((g) => h('div', {}, h('h3', {}, g.title), h('ul', { class: 'list' }, g.items.map((t) => h('li', {},
      h('span', {}, g.type === 'artists' ? artistName(t) : t.name), button('Bring back', () => back(g, t.key))))))),
    !groups.length && h('p', { class: 'hint' }, 'Songs and artists you never want suggested are listed here. Choose them from any song’s menu.'),
    setting('Taste card', 'Up to 300 favorite songs in a file, to blend with a friend. No dates, counts or times.',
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
    link('ListenBrainz', 'https://listenbrainz.org'), ' and MusicBrainz, and covers from Spotify'
    + ' and the Cover Art Archive. It is not made or endorsed by Spotify, YouTube or Last.fm.'],
  desktop && button('Check for updates', () => desktop.checkForUpdates()),
    button('Keyboard shortcuts', () => bus.dispatchEvent(new Event('shortcuts')))));
}

function removal(node, { go }) {
  const { plays } = state.summary, kept = state.playlists.length;
  fill(node, setting('An empty app again', 'Your history, kept playlists, taste and saved lookups, removed from this computer.',
    button('Delete everything', () => confirmSheet('Delete your history and playlists?',
      `This removes ${plural(plays, 'play')}, your ${plural(kept, 'kept playlist')}, all taste settings and saved lookups from this computer. `
      + 'It cannot be undone. Playlists already on Spotify or YouTube stay there.', 'Delete everything', () => deleteEverything(go)),
        { kind: 'danger' })));
}
export async function deleteEverything(go) {
  if (state.busy) return toast('Finish the current import or save first.');
  forgetSaves(); state.draft = null; recentStarts.clear();
  try {
    setSummary(await ask('clear'));
    localStorage.removeItem('studio-recent-recommendations'); // left by version 1
    await fetch('/api/lookups', { method: 'DELETE', headers: { 'Content-Type': 'application/json' } });
    await desktop?.forget(); // cover images kept by the browser engine, and the last YouTube save
  } catch (error) { toast('Not everything could be deleted. ' + error.message); }
  state.playlists = []; changed('playlists'); go('make');
}
