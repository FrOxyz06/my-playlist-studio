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
  await check('Spotify and YouTube open their setup steps, and sign-in leaves for the real browser', async () => {
    await run(() => document.querySelector('.shelf-item').click()); await sleep(150); await click('Send to Spotify'); await until(() => /Connect Spotify once/.test(document.querySelector('dialog.sheet')?.innerText || ''), 'spotify'); await click('Connect Spotify'); await sleep(400);
    assert.equal(external.length, 1); assert.equal(new URL(external[0]).origin, 'https://accounts.spotify.com'); assert.ok(page.getURL().startsWith('http://127.0.0.1:8791')); await click('Close');
    await click('YouTube'); await until(() => /own Google project/.test(document.querySelector('dialog.sheet')?.innerText || ''), 'youtube'); await click('Close');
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
  await check('no errors were logged', async () => assert.deepEqual(problems, []));

  for (const [ok, name] of results) console.log((ok ? 'ok    ' : 'FAIL  ') + name);
  const failed = results.filter((r) => !r[0]).length;
  console.log(`${results.length - failed} of ${results.length} passed`);
  app.exit(failed ? 1 : 0);
});
