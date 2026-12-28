import { button, confirmSheet, day, download, field, fill, h, iconButton, link, number, pickFile, plural, segmented, toast, toggle } from './kit.js';
import { ask, bus, changed, desktop, forgetSaves, online, setSummary, spotify, state, working } from './state.js';
import { chooseClient, clientSteps, connectButton, youtube } from './send.js';

export function renderSettings(main, { importFiles, go }) {
  const sections = [accounts, youtubeSection, lookups, taste, history, look, about];
  main.replaceChildren(h('div', { class: 'page settings' }, h('div', { class: 'page-head' }, h('h1', {}, 'Settings')), sections.map((make) => { const node = h('section', {}); make(node, { importFiles, go }); return node; })));
}
const fail = (error) => toast(error.message);
const head = (title, status, on) => h('h2', {}, title, status && h('span', { class: 'state' + (on ? ' on' : '') }, status));

async function accounts(node) {
  const draw = async () => {
    const list = await spotify.accounts().catch(() => []);
    const id = h('input', { type: 'text', value: spotify.client() === spotify.defaultClient ? '' : spotify.client(), placeholder: '32 letters and numbers', spellcheck: false, autocomplete: 'off' });
    fill(node, head('Spotify', spotify.connected() ? 'Connected' : 'Not connected', spotify.connected()),
      h('p', { class: 'hint' }, 'Used only to create playlists you send. Spotify asks you to sign in again every 30 days.'),
      list.length > 0 && h('ul', { class: 'list' }, list.map((a) => h('li', {}, h('span', {}, a.display_name), a.active ? h('span', { class: 'state on' }, 'In use') : a.expired ? h('span', { class: 'state' }, 'Sign-in ended') : button('Use', async () => { try { await working(() => spotify.switchTo(a.id)); changed('accounts'); } catch (e) { fail(e); } draw(); }), iconButton('Remove ' + a.display_name, 'close', async () => { await spotify.removeAccount(a.id); if (a.active) await spotify.disconnect(); changed('accounts'); draw(); })))),
      h('div', { class: 'row' }, connectButton(spotify.connected() ? 'Add another account' : 'Connect Spotify', fail, { another: list.length > 0 }, spotify.connected() ? 'plain' : 'primary'), spotify.connected() && button('Disconnect', async () => { await spotify.disconnect(); changed('accounts'); draw(); })),
      h('details', {}, h('summary', {}, 'Use your own Spotify app'), h('div', { class: 'stack' },
        h('p', { class: 'hint' }, 'Spotify limits small apps to five invited people, so your account may not be allowed on the built-in one. Create a free app at the ', link('Spotify dashboard', 'https://developer.spotify.com/dashboard'), ' (its owner needs Premium), add http://127.0.0.1:8791/callback as the redirect address, and paste its Client ID here. Never paste the Client Secret.'),
        field('Client ID', id), h('div', {}, button('Connect with this app', () => spotify.connect({ clientId: id.value.trim() || spotify.defaultClient }).catch(fail))))));
  };
  await draw();
}

async function youtubeSection(node) {
  if (!desktop) return fill(node, head('YouTube'), h('p', { class: 'hint' }, 'Available in the Windows app.'));
  const draw = async () => {
    const s = await youtube('status').catch(() => ({}));
    const load = (label) => button(label, async () => { try { if (await chooseClient()) draw(); } catch (e) { fail(e); } });
    const step = (label, action, kind) => button(label, async (e) => { const b = e.currentTarget; b.disabled = true; try { await youtube(action); } catch (error) { fail(error); } draw(); }, { kind });
    fill(node, head('YouTube', s.connected ? 'Connected' : 'Not connected', s.connected),
      h('p', { class: 'hint' }, s.connected ? `Playlists are saved to ${s.channel}. ${s.searchesLeft} of 100 searches left today.` : 'Free, using your own Google project. No payment details are needed.'),
      !s.configured && clientSteps(),
      h('div', { class: 'row' }, !s.configured ? load('Load the JSON file') : s.connected ? step('Disconnect', 'disconnect') : step('Connect YouTube', 'connect', 'primary'), s.configured && load('Replace the client file')),
      s.connected && h('p', { class: 'hint' }, 'If your Google project is still in testing, Google ends the sign-in after seven days.'));
  };
  await draw();
}

async function lookups(node) {
  let configured = false;
  const call = async (method, body) => { const r = await fetch('/api/lastfm', { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) }), data = await r.json(); if (!r.ok) throw new Error(data.error); return data; };
  const draw = () => {
    const key = h('input', { type: 'password', placeholder: '32 letters and numbers', autocomplete: 'off' });
    fill(node, head('Online lookups'),
      toggle('Find new music, cover art and genres', 'Sends song and artist names to ListenBrainz, MusicBrainz and the Cover Art Archive. These are free and need no account. Your plays and dates never leave this computer.', localStorage.getItem('studio-online') === 'on', (v) => { online.set(v); draw(); }),
      h('details', {}, h('summary', {}, 'Add Last.fm for more suggestions'), h('div', { class: 'stack' }, h('p', { class: 'hint' }, 'Optional. A free key from ', link('Last.fm', 'https://www.last.fm/api/account/create'), ' adds a second opinion on which songs belong together.'),
        configured ? h('div', { class: 'row' }, h('span', { class: 'state on' }, 'Key saved on this computer'), button('Remove key', async () => { try { configured = (await call('DELETE')).configured; draw(); } catch (e) { fail(e); } }))
          : h('form', { class: 'stack', onSubmit: async (e) => { e.preventDefault(); try { configured = (await call('POST', { key: key.value.trim() })).configured; draw(); toast('Last.fm is on.'); } catch (error) { fail(error); } } }, field('API key', key), h('div', {}, h('button', { class: 'button', type: 'submit' }, 'Check and save'))))));
  };
  draw();
  configured = await call('GET').then((r) => r.configured, () => false);
  if (configured) draw();
}

function taste(node) {
  const draw = () => {
    const { never, muted, ready } = state.summary;
    if (!ready) { node.remove(); return; }
    const list = (title, hint, group, type) => (state.summary[group][type].length ? h('div', { class: 'stack' }, h('div', {}, h('h3', {}, title), h('p', { class: 'hint' }, hint)), h('ul', { class: 'list' }, state.summary[group][type].map((t) => h('li', {}, h('span', {}, t.name), button('Bring back', async () => { setSummary(await ask('taste', { group, type, key: t.key, on: false })); draw(); }))))) : null);
    const any = [never.songs, never.artists, muted.songs, muted.artists].some((l) => l.length);
    const artist = h('input', { type: 'text', autocomplete: 'off' }), genres = h('input', { type: 'text', placeholder: 'jazz, neo soul', autocomplete: 'off' });
    artist.addEventListener('change', async () => { if (artist.value.trim()) genres.value = (await ask('artistGenres', { artist: artist.value })).join(', '); });
    fill(node, head('Your taste'), !any && h('p', { class: 'hint' }, 'Songs and artists you never want suggested will be listed here. Choose them from any song’s menu.'),
      list('Never suggest these songs', 'They still count as listening.', 'never', 'songs'), list('Never suggest these artists', 'They still count as listening.', 'never', 'artists'), list('Left out of your taste', 'These plays no longer shape your playlists.', 'muted', 'songs'), list('Artists left out of your taste', 'These plays no longer shape your playlists.', 'muted', 'artists'),
      h('div', { class: 'row' }, h('span', { class: 'grow hint' }, 'Share a taste card to blend with a friend. It lists up to 300 favorite songs, with no dates, counts or times.'), button('Export taste card', async () => { try { download('My taste', '.playlist.json', await ask('tasteCard', { name: spotify.profile()?.display_name || 'A friend' }), 'application/json'); } catch (e) { fail(e); } })),
      h('details', {}, h('summary', {}, 'Correct an artist’s genres'), h('form', { class: 'stack', onSubmit: async (e) => { e.preventDefault(); if (!artist.value.trim()) return; setSummary(await ask('setGenres', { artist: artist.value, list: genres.value.split(',').map((g) => g.trim()).filter(Boolean).slice(0, 8) })); toast('Genres saved for ' + artist.value.trim() + '.'); } }, field('Artist', artist), field('Genres, separated by commas', genres), h('div', {}, h('button', { class: 'button', type: 'submit' }, 'Save genres')))));
  };
  draw();
}

function history(node, { importFiles, go }) {
  const { summary } = state;
  fill(node, head('Listening history'), h('p', { class: 'hint' }, !summary.ready ? 'Nothing imported yet.' : summary.sample ? 'You are looking at a fictional listener. Import your own history to replace it.' : `${number(summary.plays)} plays from ${day(summary.first)} to ${day(summary.last)}, stored on this computer.`),
    h('div', { class: 'row' }, button('Import more history', async () => importFiles(await pickFile('.json,.zip', { multiple: true })), { glyph: 'upload' }), summary.ready && button('Delete everything', () => confirmSheet('Delete your history and playlists?', `This removes ${plural(summary.plays, 'play')}, your ${plural(state.playlists.length, 'kept playlist')}, all taste settings and saved lookups from this computer. It cannot be undone. Playlists already on Spotify or YouTube stay there.`, 'Delete everything', () => deleteEverything(go)), { kind: 'danger' })));
}
export async function deleteEverything(go) {
  if (state.busy) return toast('Finish the current import or save first.');
  forgetSaves(); state.draft = null;
  try {
    setSummary(await ask('clear'));
    localStorage.removeItem('studio-recent-recommendations'); // left by version 1
    await fetch('/api/lookups', { method: 'DELETE', headers: { 'Content-Type': 'application/json' } });
    await desktop?.forget(); // cover images kept by the browser engine, and the last YouTube save
  } catch (error) { toast('Not everything could be deleted. ' + error.message); }
  state.playlists = []; changed('playlists'); go('make');
}

const look = (node) => fill(node, head('Appearance'), h('div', {}, segmented('appearance', 'Appearance', [['system', 'Match Windows'], ['light', 'Light'], ['dark', 'Dark']], globalThis.theme.get(), (v) => globalThis.theme.set(v))));

async function about(node) {
  const u = await desktop?.updateStatus().catch(() => null);
  fill(node, head('About'), h('p', { class: 'hint' }, 'Playlist Studio' + (u ? ' ' + u.current : '') + ' is free, with no account, ads or tracking. Music data comes from ', link('ListenBrainz', 'https://listenbrainz.org'), ' and MusicBrainz. It is not made or endorsed by Spotify, YouTube or Last.fm.'),
    h('div', { class: 'row' }, desktop && button('Check for updates', () => desktop.checkForUpdates()), button('Keyboard shortcuts', () => bus.dispatchEvent(new Event('shortcuts')))));
}
