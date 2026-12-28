'use strict';
// Drives the real desktop app in a temporary profile: npm run test:app
// It never touches an installed copy's data. Close Playlist Studio first, because both use port 8791.
const assert = require('node:assert/strict');
const { app, BrowserWindow } = require('electron');
if (!/playlist-studio-test-/.test(app.getPath('userData'))) { console.error('Run this with: npm run test:app'); process.exit(1); }
app.commandLine.appendSwitch('disable-renderer-backgrounding');
const problems = [], results = [], external = [];
require('electron').shell.openExternal = async (url) => { external.push(url); };
app.on('browser-window-created', (_e, w) => w.webContents.on('console-message', (e) => { if (e.level === 'error') problems.push(e.message); }));

// Stand-ins for every outside service, so this test never touches the network.
const lookups = [], spotify = { playlists: [], items: {} }, id = (text) => [...text].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7).toString(16).padStart(8, '0') + '-0000-0000-0000-000000000000';
globalThis.fetch = async (url) => {
  const u = new URL(url); lookups.push(u.href); await sleep(120);
  if (u.pathname.includes('acr-lookup')) return Response.json([{ recording_mbid: id(u.search), artist_mbids: [id('a')] }]);
  if (u.pathname.includes('similar-recordings')) return Response.json(Array.from({ length: 30 }, (_, i) => ({ recording_name: 'Fresh ' + i, artist_credit_name: 'Newcomer ' + i, score: 100 - i, recording_mbid: id('r' + i) })));
  return Response.json([]);
};
app.whenReady().then(() => require('electron').session.defaultSession.protocol.handle('https', async (request) => {
  const u = new URL(request.url), headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*' }, reply = (value) => Response.json(value, { headers });
  if (request.method === 'OPTIONS') return new Response('', { headers });
  if (u.pathname === '/api/token') return reply({ access_token: 'test-access', refresh_token: 'test-refresh', expires_in: 3600, scope: 'playlist-modify-private playlist-modify-public' });
  if (u.pathname === '/v1/me') return reply({ id: 'tester', display_name: 'Test Listener', images: [] });
  if (u.pathname === '/v1/search') { const [, name, artist] = /^track:(.*) artist:(.*)$/.exec(u.searchParams.get('q')) || []; return reply({ tracks: { items: name ? [{ name, artists: [{ name: artist }], uri: 'spotify:track:' + id(name + artist).replaceAll('-', '').slice(0, 22), duration_ms: 200000 }] : [] } }); }
  if (u.pathname === '/v1/me/playlists') { spotify.playlists.push((await request.json()).name); return reply({ id: 'made' + spotify.playlists.length }); }
  if (/items$/.test(u.pathname)) { const key = u.pathname.split('/')[3], { uris } = await request.json(); spotify.items[key] = request.method === 'PUT' ? uris : [...(spotify.items[key] || []), ...uris]; return reply({}); }
  return new Response('', { status: 404, headers });
}));
require('../../desktop/main.cjs');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let page;
const run = (fn, ...args) => page.executeJavaScript(`(${fn})(...${JSON.stringify(args)})`, true);
async function until(fn, what, ...args) { for (let i = 0; i < 80; i++) { const v = await run(fn, ...args).catch(() => null); if (v) return v; await sleep(50); } throw new Error('Timed out waiting for: ' + what); }
async function check(name, task) { const began = Date.now(), took = () => ` (${((Date.now() - began) / 1000).toFixed(1)} s)`; try { await task(); results.push([true, name + took()]); } catch (error) { results.push([false, name + '\n    ' + (error.stack || error)]); } }
const reload = async () => { page.reload(); await sleep(150); await until(() => document.readyState === 'complete' && document.querySelector('#main > *'), 'reload'); };
const key = (keyCode, modifiers = []) => { page.sendInputEvent({ type: 'keyDown', keyCode, modifiers }); page.sendInputEvent({ type: 'keyUp', keyCode, modifiers }); return sleep(120); };
const titles = () => run(() => [...document.querySelectorAll('.track-main b')].map((b) => b.textContent));
const click = (text) => run((t) => { const b = [...document.querySelectorAll('button')].filter((x) => x.offsetParent !== null || x.closest('[popover],dialog')).find((x) => x.textContent.trim() === t || x.getAttribute('aria-label') === t); if (!b) throw new Error('No button: ' + t); b.click(); return true; }, text);
/** 40 songs by 10 artists over 100 days, in Spotify's basic format. */
const rows = (() => { const out = []; for (let d = 0; d < 100; d++) for (let i = 0; i < 12; i++) { const n = (d * 7 + i * 3) % 40; out.push({ endTime: new Date(Date.now() - d * 86400000 - i * 240000).toISOString().slice(0, 16).replace('T', ' '), artistName: 'Artist ' + (n % 10), trackName: 'Song ' + n, msPlayed: 200000 }); } return out; })();
const drop = (name, text) => run((n, t) => { const data = new DataTransfer(); data.items.add(new File([t], n, { type: 'application/json' })); dispatchEvent(new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true })); return true; }, name, text);

app.whenReady().then(async () => {
  for (let i = 0; i < 100 && !page; i++) { await sleep(100); const [w] = BrowserWindow.getAllWindows(); if (w && !w.webContents.isLoading() && w.webContents.getURL()) page = w.webContents; }
  if (!page) { console.error('The app did not start. Is Playlist Studio already open?'); return app.exit(1); }
  const window = BrowserWindow.fromWebContents(page);

  await check('first run explains itself and offers a sample', async () => { await until(() => document.querySelector('.welcome'), 'welcome'); assert.match(await run(() => document.body.innerText), /Choose your history file/); });
  await check('history and genres saved by version 1 are carried over, and the original is left alone', async () => {
    await run(() => new Promise((resolve, reject) => {
      const open = indexedDB.open('playlist-studio-history', 1);
      open.onupgradeneeded = () => open.result.createObjectStore('workspace');
      open.onerror = reject;
      open.onsuccess = () => { const plays = []; for (let d = 0; d < 60; d++) for (let i = 0; i < 6; i++) plays.push({ title: 'Old ' + (d * i % 20), artist: 'Band ' + (i % 5), ms: 190000, date: Date.now() - d * 86400000 - i * 300000, skipped: false, uri: '' }); const tx = open.result.transaction('workspace', 'readwrite'); tx.objectStore('workspace').put({ plays, labels: { 'band 1': ['jazz'] } }, 'history'); tx.oncomplete = () => { open.result.close(); resolve(true); }; };
    }));
    await reload();
    await until(() => document.querySelectorAll('.track').length > 5, 'migrated playlist');
    assert.match(await run(() => document.getElementById('toasts').innerText), /Moved 360 plays/);
    assert.deepEqual(await run(async () => (await import('/src/ui/state.js')).state.summary.genres), ['jazz']);
    assert.ok(await run(async () => (await indexedDB.databases()).some((d) => d.name === 'playlist-studio-history')));
    await until(() => document.querySelector('dialog.sheet'), 'online question'); await click('Stay offline');
  });
  await check('dropping a history file adds plays; dropping it again adds none', async () => {
    await drop('StreamingHistory_music_0.json', JSON.stringify(rows)); await until(() => /Added 1,200 plays/.test(document.getElementById('toasts').innerText), 'import');
    await drop('StreamingHistory_music_0.json', JSON.stringify(rows)); await until(() => /already had all/.test(document.getElementById('toasts').innerText), 'second import');
    await drop('notes.json', '{"a":1}'); await until(() => /not a Spotify/.test(document.querySelector('dialog.sheet')?.innerText || ''), 'friendly refusal'); await click('Close');
  });
  await check('changing the recipe rebuilds the playlist at once', async () => {
    await until(() => document.querySelectorAll('.track').length === 25, 'full playlist'); await click('Five more songs'); await until(() => document.querySelectorAll('.track').length === 30, 'longer playlist');
  });
  await check('keyboard: lock, move, remove, undo', async () => {
    window.focus(); page.focus(); await run(() => document.querySelector('.track').focus()); const before = await titles();
    await key('L'); assert.ok(await run(() => document.querySelector('.track').classList.contains('locked')));
    await click('Shuffle again'); await until(() => !document.querySelector('.loading'), 'shuffle'); await sleep(200); assert.equal((await titles())[0], before[0], 'a locked song stays');
    const now = await titles(); await run(() => document.querySelector('.track').focus());
    await key('Down', ['alt']); assert.deepEqual((await titles()).slice(0, 2), [now[1], now[0]]);
    await key('Delete'); assert.equal((await titles()).length, 29); assert.ok(!(await titles()).includes(now[0]));
    await key('Z', ['control']); assert.deepEqual((await titles()).slice(0, 2), [now[1], now[0]]);
    assert.ok(await run(() => document.activeElement.classList.contains('track') || document.activeElement === document.body));
  });
  await check('starting from an artist puts them first', async () => {
    await click('More'); await sleep(100); await click('Start over'); await sleep(200);
    await run(() => { const i = document.querySelector('.start input'); i.focus(); i.value = 'artist 3'; i.dispatchEvent(new Event('input')); }); await until(() => document.querySelector('.result b')?.textContent === 'Artist 3', 'suggestion'); await key('Enter');
    await until(() => document.querySelector('.name').value === 'Artist 3' && document.querySelector('.track-main span')?.textContent === 'Artist 3', 'artist playlist');
  });
  await check('kept playlists and the working one survive a restart', async () => {
    await click('Keep'); await until(() => document.querySelectorAll('.shelf-item').length === 1, 'kept'); const kept = await titles();
    await reload(); await until(() => document.querySelector('.shelf-item'), 'shelf'); await run(() => document.querySelector('.shelf-item').click()); await sleep(200); assert.deepEqual(await titles(), kept);
    await click('More'); await sleep(100); await click('Delete playlist'); await until(() => !document.querySelector('.shelf-item'), 'deleted'); await click('Undo'); await until(() => document.querySelector('.shelf-item'), 'restored');
  });
  await check('an import can be undone', async () => {
    const before = await run(async () => (await import('/src/ui/state.js')).state.summary.plays);
    await drop('StreamingHistory_music_1.json', JSON.stringify([{ endTime: '2024-02-02 10:00', artistName: 'Constructor', trackName: '__proto__', msPlayed: 200000 }, { endTime: '2024-02-03 10:00', artistName: '__proto__', trackName: 'Constructor', msPlayed: 200000 }])); await until(() => /Added 2 plays/.test(document.getElementById('toasts').innerText), 'odd names');
    await reload(); await until(() => document.querySelector('.track'), 'opens again after odd names'); assert.equal(await run(async () => (await import('/src/ui/state.js')).state.summary.plays), before + 2);
    await drop('StreamingHistory_music_2.json', JSON.stringify([{ endTime: '2024-02-04 10:00', artistName: 'Stranger', trackName: 'X', msPlayed: 200000 }])); await until(() => /Added 1 play/.test(document.getElementById('toasts').innerText), 'third'); await click('Undo');
    await until(() => /taken out again/.test(document.getElementById('toasts').innerText), 'undone'); assert.equal(await run(async () => (await import('/src/ui/state.js')).state.summary.plays), before + 2);
  });
  await check('“Open a shared playlist” never adds listening history', async () => {
    const before = await run(async () => (await import('/src/ui/state.js')).state.summary.plays);
    await run((text) => { const click = HTMLInputElement.prototype.click; HTMLInputElement.prototype.click = function () { if (this.type !== 'file') return click.call(this); HTMLInputElement.prototype.click = click; const data = new DataTransfer(); data.items.add(new File([text], 'mix.json')); this.files = data.files; this.dispatchEvent(new Event('change')); }; }, JSON.stringify([{ endTime: '2024-03-04 10:00', artistName: 'Stranger', trackName: 'X', msPlayed: 200000 }]));
    await run(() => document.querySelector('[title="Open a shared playlist"]').click()); await until(() => /not a shared playlist/.test(document.querySelector('dialog.sheet')?.innerText || ''), 'refusal'); await click('Close');
    assert.equal(await run(async () => (await import('/src/ui/state.js')).state.summary.plays), before);
  });
  await check('only the app’s own window can use the local service', async () => {
    const status = await new Promise((resolve, reject) => require('node:http').get({ host: '127.0.0.1', port: 8791, path: '/api/lastfm' }, (r) => { r.resume(); resolve(r.statusCode); }).on('error', reject)); assert.equal(status, 403);
    assert.equal(await run(() => fetch('/api/lastfm').then((r) => r.status)), 200);
    assert.equal(await run(() => fetch('https://api.spotify.com/v1/me').then(() => 'reached', () => 'blocked')), 'blocked'); problems.splice(0, problems.length, ...problems.filter((p) => !/Content Security Policy|Refused to connect|Fetch API cannot load/.test(p)));
  });
  await check('a shared playlist opens with its order intact', async () => {
    await drop('mix.playlist.json', JSON.stringify({ format: 'playlist-studio', version: 1, name: 'From Sam', tracks: [{ title: 'Z', artist: 'Q' }, { title: 'A', artist: 'R' }] })); await until(() => document.querySelector('.name')?.value === 'From Sam', 'shared'); assert.deepEqual(await titles(), ['Z', 'A']);
  });
  await check('the listening page, its self test and the period slider work', async () => {
    await click('Your listening'); await until(() => /you played/.test(document.querySelector('.sentence')?.innerText || ''), 'overview');
    await run(() => document.querySelector('.strata-handle').focus()); for (let i = 0; i < 4; i++) await key('Right'); await until(() => /^Between/.test(document.querySelector('.sentence').innerText), 'period'); await key('Escape'); await until(() => /^Since/.test(document.querySelector('.sentence').innerText), 'everything');
    await click('Run the test'); await until(() => /played again within four weeks|few months/.test(document.body.innerText), 'self test');
  });
  await check('offline means offline: nothing was looked up', async () => {
    const urls = await run(() => performance.getEntriesByType('resource').map((r) => r.name)); assert.ok(!urls.some((u) => /\/api\/(similar|genres|artwork|spotify-uri)/.test(u) || !u.startsWith('http://127.0.0.1:8791/')), urls.filter((u) => /api/.test(u)).join());
  });
  await check('blending with a friend respects locks and removals, and swapping stays offline', async () => {
    await drop('sam.json', JSON.stringify({ format: 'playlist-studio-taste', version: 1, name: 'Sam', songs: Array.from({ length: 30 }, (_, i) => ({ title: 'Theirs ' + i, artist: 'Band ' + i, strength: 9 })) }));
    await until(() => document.querySelector('.name')?.value === 'With Sam' && document.querySelectorAll('.track').length === 25, 'blend');
    const at = await run(() => { const rows = [...document.querySelectorAll('.track')], i = rows.findIndex((r) => /^Theirs/.test(r.querySelector('b').textContent)); rows[i].querySelector('[aria-label^=Swap]').click(); return i; });
    await until(() => document.querySelector('.swap button, .swap .hint:not(:empty)') && !/Finding/.test(document.querySelector('.swap').textContent), 'alternatives'); assert.equal(lookups.length, 0); await key('Escape');
    const gone = (await titles())[at]; await run((i) => document.querySelectorAll('.track')[i].focus(), at); await key('Delete');
    const locked = (await titles())[9]; await run(() => document.querySelectorAll('.track')[9].focus()); await key('L');
    for (let i = 0; i < 3; i++) { await click('Shuffle again'); await sleep(250); assert.equal((await titles())[9], locked); assert.ok(!(await titles()).includes(gone)); }
  });
  await check('Spotify and YouTube open their setup steps, and sign-in leaves for the real browser', async () => {
    await run(() => [...document.querySelectorAll('.shelf-item')].find((b) => /Artist 3/.test(b.textContent)).click()); await sleep(150); await click('Send to Spotify'); await until(() => /Connect Spotify once/.test(document.querySelector('dialog.sheet')?.innerText || ''), 'spotify'); await click('Connect Spotify'); await sleep(400);
    assert.equal(external.length, 1); assert.equal(new URL(external[0]).origin, 'https://accounts.spotify.com'); assert.ok(page.getURL().startsWith('http://127.0.0.1:8791')); await click('Close');
    await click('YouTube'); await until(() => /own Google project/.test(document.querySelector('dialog.sheet')?.innerText || ''), 'youtube'); await click('Close');
  });
  await check('signing in returns to the playlist being sent, and saves it', async () => {
    const kept = await run(async () => { const { state } = await import('/src/ui/state.js'); return state.playlists.find((p) => p.id === state.openId)?.name; }); assert.ok(kept);
    const callback = (search) => new Promise((resolve, reject) => require('node:http').get({ host: '127.0.0.1', port: 8791, path: '/callback' + search }, (r) => { r.resume(); resolve(r.statusCode); }).on('error', reject));
    await run(() => { window.untouched = true; });
    assert.equal(await callback('?code=x&state=stranger'), 400);
    assert.equal(await callback('?code=x&state=' + new URL(external[0]).searchParams.get('state')), 200);
    await until(() => [...document.querySelectorAll('dialog button')].some((b) => b.textContent === 'Save to Spotify'), 'return from sign-in');
    assert.ok(await run(() => window.untouched), 'the page was not reloaded');
    const seen = await run(async () => { const { spotify } = await import('/src/ui/state.js'); return JSON.stringify([{ ...localStorage }, { ...sessionStorage }, spotify.profile(), await spotify.accounts(), await desktop.spotify('status'), await desktop.spotify('finish', '?code=x')]); });
    assert.doesNotMatch(seen, /test-access|test-refresh/, 'the page never sees a token'); assert.match(seen, /"ok":false/);
    assert.equal(await run(() => document.querySelector('.name').value), kept); assert.equal(await run(() => document.querySelector('dialog input').value), kept);
    const wanted = await titles(); await click('Save to Spotify'); await until(() => /is on Spotify with/.test(document.querySelector('dialog')?.innerText || ''), 'saved');
    assert.deepEqual(spotify.playlists, [kept]); assert.equal(spotify.items.made1.length, wanted.length); await click('Done');
    await click('Send to Spotify'); await click('Save to Spotify'); await until(() => /already saved/.test(document.querySelector('dialog')?.innerText || ''), 'already saved'); assert.equal(spotify.playlists.length, 1);
    await click('Save a new copy'); await until(() => /is on Spotify with/.test(document.querySelector('dialog')?.innerText || ''), 'new copy'); assert.equal(spotify.playlists.length, 2); await click('Done');
  });
  await check('renames are saved per playlist, and undoing a delete keeps the open one connected', async () => {
    await run(() => { const n = document.querySelector('.name'); n.value = 'Renamed'; n.dispatchEvent(new Event('change')); }); await click('Make another like this'); await sleep(500);
    await reload(); await until(() => [...document.querySelectorAll('.shelf-item b')].some((b) => b.textContent === 'Renamed'), 'rename kept');
    await run(() => [...document.querySelectorAll('.shelf-item')].find((b) => /From Sam/.test(b.textContent)).click()); await sleep(100); await click('More'); await sleep(100); await click('Delete playlist'); await sleep(150);
    await run(() => [...document.querySelectorAll('.shelf-item')].find((b) => /Renamed/.test(b.textContent)).click()); await sleep(100); await click('Undo'); await sleep(200);
    const [first] = await titles(); await run(() => document.querySelector('.track').focus()); await key('Delete'); await click('Make a playlist'); await sleep(100);
    await run(() => [...document.querySelectorAll('.shelf-item')].find((b) => /Renamed/.test(b.textContent)).click()); await sleep(100); assert.ok(!(await titles()).includes(first)); assert.ok(await run(() => [...document.querySelectorAll('.shelf-item')].some((b) => /From Sam/.test(b.textContent))));
  });
  await check('keyboard focus survives recipe changes', async () => {
    await click('Make a playlist'); await until(() => document.querySelectorAll('.track').length > 5 && !document.querySelector('.loading'), 'draft'); await run(() => document.querySelector('[aria-label="Five more songs"]').focus());
    const length = await run(() => parseInt(document.querySelector('.length output').textContent)); await key('Space'); await sleep(250); await key('Space'); await sleep(250);
    assert.equal(await run(() => parseInt(document.querySelector('.length output').textContent)), length + 10); assert.equal(await run(() => document.activeElement.getAttribute('aria-label')), 'Five more songs');
    await run(() => [...document.querySelectorAll('button')].find((b) => b.textContent === 'Shuffle again').focus()); await key('Space'); await sleep(300); assert.equal(await run(() => document.activeElement.textContent), 'Shuffle again');
  });
  await check('edits and navigation during a search for new music are kept', async () => {
    await run(async () => (await import('/src/ui/state.js')).online.set(true)); await sleep(100);
    await run(() => { const r = document.querySelector('input[type=range]'); r.value = 2; r.dispatchEvent(new Event('change')); }); await until(() => document.querySelector('.loading'), 'searching');
    const [first] = await titles(); await run(() => document.querySelector('.track').focus()); await key('Delete');
    await click('Settings'); await sleep(200); await click('Make a playlist');
    await until(() => document.querySelectorAll('.track-new').length > 3 && !document.querySelector('.loading'), 'new music'); assert.ok(!(await titles()).includes(first), 'the removed song stays removed');
    await run(async () => (await import('/src/ui/state.js')).online.set(false)); await sleep(300); const count = lookups.length; await sleep(1500); assert.equal(lookups.length, count, 'nothing is looked up after turning it off');
  });
  await check('an update prompt waits for an answer, and Escape means later', async () => {
    page.send('updates:prompt', { id: 'x', title: 'Update ready', message: 'Restart?', buttons: ['Restart and install', 'Later'] }); await until(() => /Update ready/.test(document.querySelector('dialog.sheet')?.innerText || ''), 'prompt');
    await run(async () => { (await import('/src/ui/state.js')).state.busy = 1; }); await click('Restart and install'); assert.ok(await run(() => !!document.querySelector('dialog.sheet')), 'restart is held back while saving'); await run(async () => { (await import('/src/ui/state.js')).state.busy = 0; });
    await key('Escape'); await until(() => !document.querySelector('dialog.sheet'), 'dismissed');
  });
  await check('deleting everything removes both the new and the old copy', async () => {
    await click('Settings'); await until(() => [...document.querySelectorAll('button')].some((b) => b.textContent === 'Delete everything'), 'settings'); await click('Delete everything'); await run(() => document.querySelector('dialog .button.danger').click()); await until(() => document.querySelector('.welcome'), 'empty');
    await reload(); await until(() => document.querySelector('.welcome'), 'still empty'); assert.ok(!(await run(async () => (await indexedDB.databases()).some((d) => d.name === 'playlist-studio-history'))));
  });
  await check('the sample can open shared playlists and delete kept ones', async () => {
    await click('Try the sample'); await until(() => document.querySelectorAll('.track').length === 25, 'sample'); await click('Keep'); await until(() => [...document.querySelectorAll('button')].some((b) => b.textContent === 'Make another like this'), 'kept');
    await click('More'); await sleep(100); await click('Delete playlist'); await until(() => !document.querySelector('.shelf-item'), 'deleted');
    await drop('mix.playlist.json', JSON.stringify({ format: 'playlist-studio', version: 1, name: 'From Kim', tracks: [{ title: 'Z', artist: 'Q' }] })); await until(() => document.querySelector('.name')?.value === 'From Kim', 'shared');
  });
  await check('no errors were logged', async () => assert.deepEqual(problems, []));

  for (const [ok, name] of results) console.log((ok ? 'ok    ' : 'FAIL  ') + name);
  const failed = results.filter((r) => !r[0]).length;
  console.log(`${results.length - failed} of ${results.length} passed`);
  app.exit(failed ? 1 : 0);
});
