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
let refused = false; // Spotify has ended the sign-in
let coverless = null; // a song nobody has a cover for
const youtube = { lists: {}, about: {}, left: Infinity, videos: {}, channels: 0, off: true, refuse: null };
const lookups = [], spotify = { playlists: [], half: 'Old name', items: {} }, id = (text) => [...text].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7).toString(16).padStart(8, '0') + '-0000-0000-0000-000000000000';
const PICTURE = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'), picture = () => new Response(PICTURE, { headers: { 'Content-Type': 'image/png' } });
/** A small YouTube. Songs called "Song 3" exist only as a live version, "Song 5" is refused by playlists. */
function google(u, { method = 'GET', body } = {}) {
  const what = u.pathname.split('/').pop(), data = typeof body === 'string' ? JSON.parse(body) : null, no = (reason, status) => Response.json({ error: { errors: [{ reason }] } }, { status });
  if (u.hostname === 'oauth2.googleapis.com') return Response.json({ access_token: 'yt-access', refresh_token: 'yt-refresh', expires_in: 3600, scope: 'https://www.googleapis.com/auth/youtube' });
  if (what === 'channels') return youtube.off ? no('accessNotConfigured', 403) : Response.json({ items: [{ id: 'ch', snippet: { title: 'Test Channel' } }] });
  if (what === 'search') {
    const [, artist, title] = /^(Artist \d+) (.*)$/.exec(u.searchParams.get('q')) || [null, 'A', 'B'], live = title === 'Song 3', video = ('v' + id(title + artist).slice(0, 8) + 'xxxx').slice(0, 11);
    youtube.videos[video] = { id: video, snippet: { title: title + (live ? ' (Live)' : ''), channelTitle: artist + ' - Topic' }, contentDetails: { duration: 'PT3M20S' }, status: { privacyStatus: 'public', uploadStatus: 'processed' } };
    return Response.json({ items: [{ id: { videoId: video } }] });
  }
  if (what === 'videos') return Response.json({ items: u.searchParams.get('id').split(',').map((v) => youtube.videos[v]).filter(Boolean) });
  if (what === 'playlists' && method === 'POST') { const key = 'PLtest' + (Object.keys(youtube.lists).length + 1); youtube.lists[key] = []; youtube.about[key] = { snippet: data.snippet, status: data.status }; return Response.json({ id: key, ...youtube.about[key] }); }
  if (what === 'playlists' && method === 'PUT') { Object.assign(youtube.about[data.id], data); return Response.json(youtube.about[data.id]); }
  if (what === 'playlists') return Response.json({ items: [{ id: u.searchParams.get('id'), ...youtube.about[u.searchParams.get('id')] }] });
  if (method === 'DELETE') { for (const list of Object.values(youtube.lists)) { const at = list.findIndex((x) => x.id === u.searchParams.get('id')); if (at >= 0) list.splice(at, 1); } return new Response(null, { status: 204 }); }
  if (method === 'GET') return Response.json({ items: youtube.lists[u.searchParams.get('playlistId')].map((x) => ({ id: x.id, contentDetails: { videoId: x.video } })) });
  const video = data.snippet.resourceId.videoId, entry = { id: 'item' + Math.random(), video };
  if (youtube.left-- <= 0) return no('quotaExceeded', 403);
  if (youtube.videos[video].snippet.title === youtube.refuse) return no('forbidden', 403);
  youtube.lists[data.snippet.playlistId].splice(data.snippet.position, 0, entry);
  return Response.json({ id: entry.id });
}
globalThis.fetch = async (url, options) => {
  const u = new URL(url);
  if (u.hostname.endsWith('googleapis.com')) return google(u, options);
  lookups.push(u.href); await sleep(120);
  if (u.pathname.includes('acr-lookup')) return Response.json(JSON.parse(options.body).map((q, index) => ({ index, recording_mbid: id(q.artist_credit_name + q.recording_name), artist_mbids: [id('a')],
    artist_credit_name: q.artist_credit_name, release_name: 'Record', release_mbid: q.recording_name === coverless ? null : id('cover') })));
  if (u.hostname === 'coverartarchive.org' || u.hostname === 'image-cdn-ak.spotifycdn.com') return picture();
  if (options?.method === 'POST' && u.pathname.includes('spotify-id-from-metadata')) return Response.json(JSON.parse(options.body).map((t) => ({ ...t, spotify_track_ids: t.track_name === coverless ? [] : [id(t.track_name).replaceAll('-', '').slice(0, 22)] })));
  if (u.pathname === '/oembed') return Response.json({ thumbnail_url: 'https://image-cdn-ak.spotifycdn.com/image/x' });
  if (u.pathname.includes('recording-search')) return Response.json([{ recording_name: 'Outside (Someone cover)', artist_credit_name: 'Someone' }, { recording_name: 'Outside', artist_credit_name: 'Elsewhere' }]);
  if (u.pathname.includes('similar-recordings')) return Response.json(Array.from({ length: 30 }, (_, i) => ({ recording_name: 'Fresh ' + i, artist_credit_name: 'Newcomer ' + i, score: 100 - i, recording_mbid: id('r' + i) })));
  return Response.json([]);
};
app.whenReady().then(() => require('electron').session.defaultSession.protocol.handle('https', async (request) => {
  const u = new URL(request.url), headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*' }, reply = (value) => Response.json(value, { headers });
  if (request.method === 'OPTIONS') return new Response('', { headers });
  if (u.pathname === '/api/token' && refused) return Response.json({ error: 'invalid_grant' }, { status: 400, headers });
  if (refused) return Response.json({}, { status: 401, headers });
  if (u.pathname === '/api/token') return reply({ access_token: 'test-access', refresh_token: 'test-refresh', expires_in: 3600, scope: 'playlist-modify-private playlist-modify-public playlist-read-private' });
  if (u.pathname === '/v1/me') return reply({ id: 'tester', display_name: 'Test Listener', images: [] });
  if (u.pathname === '/v1/search' && !u.searchParams.get('q').startsWith('track:')) return reply({ tracks: { items: [{ name: 'Far Away', artists: [{ name: 'Nobody Here' }], uri: 'spotify:track:' + 'f'.repeat(22), duration_ms: 200000, album: { name: 'X', images: [{ url: 'https://i.scdn.co/image/cover', width: 300 }, { url: 'https://evil.example/x', width: 120 }] } }] } });
  if (u.pathname === '/v1/search') { const [, name, artist] = /^track:(.*) artist:(.*)$/.exec(u.searchParams.get('q')) || []; return reply({ tracks: { items: name ? [{ name, artists: [{ name: artist }], uri: 'spotify:track:' + id(name + artist).replaceAll('-', '').slice(0, 22), duration_ms: 200000 }] : [] } }); }
  const listed = /playlists\/(made\d+|half)(\/items)?$/.exec(u.pathname);
  if (listed && request.method === 'GET') { const held = spotify.items[listed[1]] || []; return reply(listed[2] ? { total: held.length, items: held.slice(+u.searchParams.get('offset')).map((uri) => ({ item: { uri } })) } : { name: listed[1] === 'half' ? spotify.half : spotify.playlists[+listed[1].slice(4) - 1], public: false }); }
  if (listed?.[1] === 'half' && request.method === 'PUT' && !listed[2]) { spotify.half = (await request.json()).name; return reply({}); }
  if (u.pathname === '/v1/me/library/contains') return reply([true]);
  if (u.pathname === '/v1/me/playlists') { spotify.playlists.push((await request.json()).name); return reply({ id: 'made' + spotify.playlists.length, name: spotify.playlists.at(-1), public: false }); }
  if (request.method === 'PUT' && /playlists\/made\d+$/.test(u.pathname)) { spotify.playlists[+u.pathname.slice(-1) - 1] = (await request.json()).name; return reply({}); }
  if (/items$/.test(u.pathname)) { const key = u.pathname.split('/')[3], { uris } = await request.json(); spotify.items[key] = request.method === 'PUT' ? uris : [...(spotify.items[key] || []), ...uris]; return reply({}); }
  return new Response('', { status: 404, headers });
}));
require('../../desktop/main.cjs');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let page;
const run = (fn, ...args) => page.executeJavaScript(`(${fn})(...${JSON.stringify(args)})`, true);
async function until(fn, what, ...args) { return within(80, fn, what, ...args); }
async function within(tries, fn, what, ...args) { for (let i = 0; i < tries; i++) { const v = await run(fn, ...args).catch(() => null); if (v) return v; await sleep(50); } throw new Error('Timed out waiting for: ' + what); }
async function check(name, task) { const began = Date.now(), took = () => ` (${((Date.now() - began) / 1000).toFixed(1)} s)`; try { await task(); results.push([true, name + took()]); } catch (error) { results.push([false, name + '\n    ' + (error.stack || error)]); } }
const reload = async () => { page.reload(); await sleep(150); await until(() => document.readyState === 'complete' && document.querySelector('#main > *'), 'reload'); };
// Keys go through the page's own debugger, so clicking another window during the test cannot swallow them.
const KEY = { Enter: ['Enter', 13, '\r'], Escape: ['Escape', 27], Delete: ['Delete', 46], Space: [' ', 32, ' '], Down: ['ArrowDown', 40], Right: ['ArrowRight', 39], L: ['l', 76, 'l'], Z: ['z', 90] };
const key = async (name, modifiers = []) => {
  const [value, code, text] = KEY[name], event = { key: value, code: name.length === 1 ? 'Key' + name : name === 'Space' ? 'Space' : value, windowsVirtualKeyCode: code, modifiers: (modifiers.includes('alt') ? 1 : 0) + (modifiers.includes('control') ? 2 : 0) };
  await page.debugger.sendCommand('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', ...event, text });
  await page.debugger.sendCommand('Input.dispatchKeyEvent', { type: 'keyUp', ...event });
  return sleep(120);
};
const titles = () => run(() => [...document.querySelectorAll('.track-main b')].map((b) => b.textContent));
const keys = () => run(() => [...document.querySelectorAll('.track')].map((r) => r.dataset.key)); // two songs may share a title
const click = (text) => run((t) => { const b = [...document.querySelectorAll('button')].filter((x) => x.offsetParent !== null || x.closest('[popover],dialog')).find((x) => x.textContent.trim() === t || x.getAttribute('aria-label') === t); if (!b) throw new Error('No button: ' + t); b.click(); return true; }, text);
/** 40 songs by 10 artists over 100 days, in Spotify's basic format. */
const rows = (() => { const out = []; for (let d = 0; d < 100; d++) for (let i = 0; i < 12; i++) { const n = (d * 7 + i * 3) % 40; out.push({ endTime: new Date(Date.now() - d * 86400000 - i * 240000).toISOString().slice(0, 16).replace('T', ' '), artistName: 'Artist ' + (n % 10), trackName: 'Song ' + n, msPlayed: 200000 }); } return out; })();
const drop = (name, text) => run((n, t) => { const data = new DataTransfer(); data.items.add(new File([t], n, { type: 'application/json' })); dispatchEvent(new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true })); return true; }, name, text);

app.whenReady().then(async () => {
  for (let i = 0; i < 100 && !page; i++) { await sleep(100); const [w] = BrowserWindow.getAllWindows(); if (w && !w.webContents.isLoading() && w.webContents.getURL()) page = w.webContents; }
  if (!page) { console.error('The app did not start. Is Playlist Studio already open?'); return app.exit(1); }
  const window = BrowserWindow.fromWebContents(page);
  page.debugger.attach('1.3'); await page.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
  await page.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] }); // servers often have animations turned off

  await check('first run explains itself and offers a sample', async () => { await until(() => document.querySelector('.welcome'), 'welcome'); assert.match(await run(() => document.body.innerText), /Choose your history file/); });
  await check('a playlist can start from one song, with no history at all', async () => {
    await run(() => document.querySelector('.start input').focus()); await until(() => document.querySelectorAll('.results .result').length === 7, 'well-known songs'); const seen = () => run(() => document.querySelector('.results b').textContent), one = await seen();
    await run(() => [...document.querySelectorAll('.results .result')].at(-1).dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))); await sleep(200); assert.notEqual(await seen(), one, 'other suggestions'); assert.equal(lookups.length, 0);
    await run(() => { const i = document.querySelector('.start input'); i.value = 'outside'; i.dispatchEvent(new Event('input')); }); await until(() => /Search all music/.test(document.querySelector('.results').innerText), 'offer'); assert.equal(lookups.length, 0, 'nothing is sent before a yes'); await key('Enter');
    await until(() => document.querySelector('dialog.sheet'), 'question'); await click('Turn on lookups'); await until(() => /Elsewhere/.test(document.querySelector('.results').innerText), 'found outside'); assert.equal(await seen(), 'Outside', 'the plain song comes before a cover of it');
    await run(() => document.querySelector('.results .result').dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))); await until(() => document.querySelectorAll('.track').length === 25, 'playlist'); assert.equal((await titles())[0], 'Outside'); assert.match(await run(() => document.querySelector('.name').value), /Outside/);
    await click('Remove Outside by Elsewhere'); await until(() => document.querySelector('.welcome'), 'back to the start');
    await run(() => document.querySelector('.start input').focus()); await until(() => /Recent/.test(document.querySelector('.results').innerText), 'recent picks'); await run(async () => { await (await import('/src/ui/state.js')).online.set(false); localStorage.removeItem('studio-online'); localStorage.removeItem('studio-recent-starts'); }); await sleep(400); lookups.length = 0;
  });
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
    for (const [name, text, why] of [['cut.json', JSON.stringify(rows).slice(0, 5000), /cut off or damaged/], ['none.json', '', /empty/], ['talk.json', JSON.stringify([{ ts: '2026-01-01T00:00:00Z', ms_played: 9, master_metadata_track_name: null, episode_name: 'Talk' }]), /only podcasts/], ['odd.json', JSON.stringify([{ ...rows[0], endTime: '1970-01-01 00:00' }]), /usable date/]]) {
      await drop(name, text); await until((w) => new RegExp(w).test(document.querySelector('dialog.sheet')?.innerText || ''), name, why.source); await click('Close');
    }
  });
  await check('changing the recipe rebuilds the playlist at once', async () => {
    await until(() => document.querySelectorAll('.track').length === 25, 'full playlist'); await run(() => { const i = document.querySelector('.length input[type=number]'); i.value = 30; i.dispatchEvent(new Event('change')); }); await until(() => document.querySelectorAll('.track').length === 30, 'longer playlist');
  });
  await check('any length can be typed, and the list can be searched', async () => {
    const size = (n) => run((v) => { const i = document.querySelector('.length input[type=number]'); i.value = v; i.dispatchEvent(new Event('change')); }, n);
    await size(13); await until(() => document.querySelectorAll('.track').length === 13, 'typed length'); await size(30); await until(() => document.querySelectorAll('.track').length === 30, 'length again');
    const wanted = (await titles())[4]; await run((t) => { const f = document.querySelector('.find-song'); f.value = t; f.dispatchEvent(new Event('input')); }, wanted);
    const visible = await run(() => [...document.querySelectorAll('.track')].filter((r) => r.offsetParent).map((r) => r.querySelector('b').textContent)); assert.ok(visible.includes(wanted) && visible.length < 30); assert.equal((await titles()).length, 30, 'the playlist itself is untouched');
    await run(() => { const f = document.querySelector('.find-song'); f.value = ''; f.dispatchEvent(new Event('input')); });
  });
  await check('genres can be browsed, typed, exported and brought back', async () => {
    await click('Your genres'); await until(() => document.querySelectorAll('.genres li').length > 5, 'artists');
    await run(() => { const i = document.querySelector('[aria-label="Genres for Artist 3"]'); i.value = 'Shoegaze, dream pop'; i.dispatchEvent(new Event('change')); }); await until(() => [...document.querySelectorAll('.genre-tags button')].some((b) => b.textContent === 'shoegaze'), 'new genre');
    const { text, count } = await run(async () => { const { ask } = await import('/src/ui/state.js'), text = await ask('exportGenres'); return { text, count: (await ask('importGenres', { text })).read }; }); assert.match(text, /shoegaze/); assert.ok(count >= 2);
    await click('shoegaze'); await until(() => document.querySelector('.name')?.value === 'shoegaze' && document.querySelectorAll('.track').length > 0, 'genre playlist'); assert.ok(await run(() => [...document.querySelectorAll('.track-main span')].every((s) => s.textContent === 'Artist 3')));
    await click('More'); await sleep(100); await click('Start over'); await until(() => document.querySelectorAll('.track').length === 25, 'favorites again'); await run(() => { const i = document.querySelector('.length input[type=number]'); i.value = 30; i.dispatchEvent(new Event('change')); }); await until(() => document.querySelectorAll('.track').length === 30, 'back to 30');
  });
  await check('keyboard: lock, move, remove, undo', async () => {
    window.focus(); page.focus(); await run(() => document.querySelector('.track').focus()); const before = await titles();
    await key('L'); assert.ok(await run(() => document.querySelector('.track').classList.contains('locked')));
    await click('Different songs'); await until(() => !document.querySelector('.loading'), 'shuffle'); await sleep(200); assert.equal((await titles())[0], before[0], 'a locked song stays');
    const now = await titles(); await run(() => document.querySelector('.track').focus());
    await key('Down', ['alt']); assert.deepEqual((await titles()).slice(0, 2), [now[1], now[0]]);
    await key('Delete'); assert.equal((await titles()).length, 29); assert.deepEqual(await titles(), now.slice(1));
    await key('Z', ['control']); assert.deepEqual((await titles()).slice(0, 2), [now[1], now[0]]);
    assert.ok(await run(() => document.activeElement.classList.contains('track') || document.activeElement === document.body));
  });
  await check('a dragged song takes the place it is dropped on, the last one too', async () => {
    const drag = (from, to) => run((a, b) => { const r = [...document.querySelectorAll('.track')], d = new DataTransfer(), go = (n, k) => r.at(n).dispatchEvent(new DragEvent(k, { dataTransfer: d, bubbles: true, cancelable: true })); go(a, 'dragstart'); go(b, 'dragover'); const mark = r.at(b).className, tall = r.at(b).offsetHeight; if (tall !== r[5].offsetHeight) throw new Error('rows move under the pointer'); go(b, 'drop'); go(a, 'dragend'); return mark; }, from, to);
    const start = await keys(); assert.match(await drag(2, 3), /landing below/); assert.equal((await keys()).indexOf(start[2]), 3, 'one row down');
    await drag(3, -1); assert.equal((await keys()).at(-1), start[2], 'to the end'); await drag(-1, 0); assert.equal((await keys())[0], start[2], 'to the front');
    for (let i = 0; i < 3; i++) await key('Z', ['control']); assert.deepEqual(await keys(), start);
  });
  await check('an impossible length is explained, and an emptied playlist offers a way on', async () => {
    const size = (n) => run((v) => { const i = document.querySelector('.length input[type=number]'); i.value = v; i.dispatchEvent(new Event('change')); }, n), count = (await titles()).length;
    for (const n of [0, -5]) { await run(() => document.getElementById('toasts').replaceChildren()); await size(n); await until(() => /1 to 200/.test(document.getElementById('toasts').innerText), 'explanation of ' + n); await sleep(200); assert.equal((await titles()).length, count); }
    await run(() => document.querySelector('.track').focus()); while ((await titles()).length) { await run(() => document.querySelector('.track [aria-label^=Remove]').click()); }
    assert.match(await run(() => document.querySelector('.songs').innerText), /No songs here[^]*Add a song/); assert.ok(!(await run(() => /came back/.test(document.querySelector('.songs').innerText)))); await run(() => [...document.querySelectorAll('.empty button')].find((b) => b.textContent === 'Undo').click()); assert.equal((await titles()).length, 1);
    await run(() => document.querySelector('.track [aria-label^=Remove]').click()); await click('Fill it again'); await until(() => document.querySelectorAll('.track').length > 5, 'filled again');
  });
  await check('Different songs brings other songs, and says so when the history has run out of them', async () => {
    await click('More'); await sleep(100); await click('Start over'); await run(() => document.querySelector('.length [value="10"]').click()); await until(() => document.querySelectorAll('.track').length === 10 && !document.querySelector('.loading'), 'ten songs'); await run(() => document.querySelectorAll('.track')[4].focus()); await key('L');
    const stays = (await keys())[4], seen = new Set(await keys());
    for (let i = 0; i < 2; i++) { await click('Different songs'); await until(() => !document.querySelector('.loading'), 'others'); const now = await keys(); assert.equal(now[4], stays); for (const t of now) if (t !== stays) { assert.ok(!seen.has(t), t + ' again'); seen.add(t); } }
    for (let i = 0; i < 5; i++) { await click('Different songs'); await until(() => !document.querySelector('.loading'), 'others'); } await until(() => /came back/.test(document.querySelector('.note')?.innerText || ''), 'a word about repeats');
    await run(() => document.querySelector('.length [value="25"]').click()); await until(() => document.querySelectorAll('.track').length === 25, 'as before');
  });
  await check('starting from an artist puts them first', async () => {
    await click('More'); await sleep(100); await click('Start over'); await sleep(200);
    await run(() => { const i = document.querySelector('.start input'); i.focus(); i.value = 'artist 3'; i.dispatchEvent(new Event('input')); }); await until(() => document.querySelector('.result b')?.textContent === 'Artist 3', 'suggestion'); await key('Enter'); await sleep(400);
    assert.ok(await run(() => document.querySelector('.results').hidden && document.activeElement === document.querySelector('.start input')), 'after a choice the playlist is on screen, not another list');
    await key('Down'); await until(() => !document.querySelector('.results').hidden, 'the list opens again when asked'); await key('Escape');
    await until(() => document.querySelector('.name').value === 'Artist 3' && document.querySelector('.track-main span')?.textContent === 'Artist 3', 'artist playlist');
  });
  await check('kept playlists and the working one survive a restart', async () => {
    await run(() => { const b = [...document.querySelectorAll('button')].find((x) => x.textContent === 'Keep'); b.click(); b.click(); }); await until(() => document.querySelectorAll('.shelf-item').length > 0, 'kept'); await sleep(300); assert.equal(await run(() => document.querySelectorAll('.shelf-item').length), 1, 'a double click keeps one'); const kept = await titles();
    await reload(); await until(() => document.querySelector('.shelf-item'), 'shelf'); await run(() => document.querySelector('.shelf-item').click()); await sleep(200); assert.deepEqual(await titles(), kept);
    await click('More'); await sleep(100); await click('Delete playlist'); await until(() => !document.querySelector('.shelf-item'), 'deleted'); await click('Undo'); await until(() => document.querySelector('.shelf-item'), 'restored');
  });
  await check('the last playlist is there before the history has been read, and what is pressed meanwhile still works', async () => {
    const before = await keys();
    page.reload();
    await within(400, () => document.querySelectorAll('.track').length, 'the last playlist');
    assert.deepEqual(await keys(), before);
    await click('Different songs');
    await until((old) => { const now = [...document.querySelectorAll('.track')].map((r) => r.dataset.key); return now.length === old.length && now.join() !== old.join(); }, 'other songs', before);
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
    // A choice made just before opening it belongs to the playlist that was open then.
    await click('Make a playlist'); await until(() => document.querySelector('.track') && !document.querySelector('.loading'), 'the working playlist');
    await run((text) => { document.querySelector('.length input:not(:checked)').click(); const data = new DataTransfer(); data.items.add(new File([text], 'two.playlist.json', { type: 'application/json' })); dispatchEvent(new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true })); }, JSON.stringify({ format: 'playlist-studio', version: 1, name: 'From Kim', tracks: [{ title: 'Y', artist: 'Q' }, { title: 'B', artist: 'R' }] }));
    await until(() => document.querySelector('.name')?.value === 'From Kim', 'second shared'); await sleep(500); assert.deepEqual(await titles(), ['Y', 'B'], 'a shared playlist is never filled up');
  });
  await check('a menu acts on its own song, even when the list or the page changes under it', async () => {
    const share = (name) => JSON.stringify({ format: 'playlist-studio', version: 1, name, tracks: [1, 2, 3, 4].map((n) => ({ title: name + ' ' + n, artist: 'Singer ' + n })) });
    const open = async (name) => { await drop(name + '.playlist.json', share(name)); await until((n) => document.querySelector('.name')?.value === n, 'shared', name); };
    const menuOf = (i) => run((n) => document.querySelectorAll('.track')[n].querySelector('.track-actions > :last-child').click(), i);
    await open('Second'); await open('First'); await menuOf(1);
    await run(() => { [...document.querySelectorAll('.menu button')].find((b) => /^Never suggest this song/.test(b.textContent)).click(); [...document.querySelectorAll('.shelf-item')].find((b) => /Second/.test(b.textContent)).click(); });
    await until(() => /will not be suggested again/.test(document.getElementById('toasts').innerText), 'answer after the page changed');
    assert.deepEqual(await titles(), ['Second 1', 'Second 2', 'Second 3', 'Second 4'], 'another playlist loses nothing');
    // The list moves while the menu is open: the menu still means the song it was opened on.
    await menuOf(1); await run(async () => { const { state } = await import('/src/ui/state.js'), p = state.playlists.find((x) => x.name === 'Second'); p.tracks.unshift(p.tracks.pop()); });
    await click('RemoveDel'); assert.deepEqual(await titles(), ['Second 4', 'Second 1', 'Second 3']);
    await click('Undo'); assert.equal((await titles()).length, 4);
    await run(async () => { const { state, ask, setSummary } = await import('/src/ui/state.js'); for (const s of state.summary.never.songs) setSummary(await ask('taste', { group: 'never', type: 'songs', key: s.key, on: false })); });
    for (const name of ['First', 'Second']) { await run((n) => [...document.querySelectorAll('.shelf-item')].find((b) => b.textContent.includes(n)).click(), name); await sleep(100); await click('More'); await sleep(100); await click('Delete playlist'); await sleep(200); }
  });
  await check('the listening page, its time menu, chart and self test work', async () => {
    await click('Your listening'); await until(() => /You listened/.test(document.querySelector('.sentence')?.innerText || ''), 'overview');
    await run(() => document.querySelector('.strata-handle').focus()); for (let i = 0; i < 4; i++) await key('Right'); await until(() => document.querySelector('.when select').value !== '', 'period'); await key('Escape'); await until(() => document.querySelector('.when select').value === '', 'everything');
    const hours = () => run(() => document.querySelector('.sentence b').textContent), all = await hours(); assert.equal(await run(() => document.querySelectorAll('.rank li').length), 10, 'five songs and five artists');
    const time = (text) => run((t) => { const s = document.querySelector('.when select'); s.focus(); s.value = [...s.options].find((o) => o.textContent === t).value; s.dispatchEvent(new Event('change')); }, text);
    await time('Last 4 weeks'); await until((before) => document.querySelector('.sentence b').textContent !== before, 'less time', all); assert.ok(await run(() => document.activeElement === document.querySelector('.when select') && document.querySelector('.strata').classList.contains('has-period')), 'the menu keeps focus and the chart follows'); await time('All time'); await until((before) => document.querySelector('.sentence b').textContent === before, 'all of it', all);
    await click('Run the test'); await until(() => /played again within four weeks|few months/.test(document.body.innerText), 'self test');
  });
  await check('a playlist can be made from one time, and opened up again', async () => {
    await click('Your listening'); await until(() => document.querySelector('.when select') && document.querySelector('.rank li'), 'listening'); await run(() => { const s = document.querySelector('.when select'); s.value = '0'; s.dispatchEvent(new Event('change')); }); await click('Make a playlist from this');
    await until(() => document.querySelector('.chip') && document.querySelectorAll('.track').length > 5, 'playlist'); assert.equal(await run(() => document.querySelector('.name').value), await run(() => document.querySelector('.chip').textContent));
    await run(() => document.querySelector('.chip button').click()); await until(() => !document.querySelector('.chip') && document.querySelector('.name').value === 'Favorites', 'all time again');
    await run(() => document.querySelector('[data-name=options]').click()); await until(() => !!document.querySelector('.options [data-name=period]'), 'time in options'); await run(() => { const s = document.querySelector('.options [data-name=period]'); s.value = '0'; s.dispatchEvent(new Event('change')); }); await until(() => document.querySelector('.chip'), 'chosen in options'); await run(() => document.querySelector('.popover')?.hidePopover()); await run(() => document.querySelector('.chip button').click()); await until(() => !document.querySelector('.chip'), 'cleared');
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
    for (let i = 0; i < 3; i++) { await click('Different songs'); await sleep(250); assert.equal((await titles())[9], locked); assert.ok(!(await titles()).includes(gone)); }
  });
  await check('Spotify and YouTube open their setup steps, and sign-in leaves for the real browser', async () => {
    await run(() => [...document.querySelectorAll('.shelf-item')].find((b) => /Artist 3/.test(b.textContent)).click()); await sleep(150); await click('Send to Spotify'); await until(() => /Connect Spotify once/.test(document.querySelector('dialog.sheet')?.innerText || ''), 'spotify'); await click('Connect Spotify'); await sleep(400);
    assert.equal(external.length, 1); assert.equal(new URL(external[0]).origin, 'https://accounts.spotify.com'); assert.ok(page.getURL().startsWith('http://127.0.0.1:8791')); await click('Close');
    await click('YouTube'); await until(() => /Get your free key[^]*Switch YouTube on[^]*Sign in/.test(document.querySelector('dialog.sheet')?.innerText || ''), 'youtube'); await click('Close');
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
    // An earlier try stopped halfway. The playlist it made is finished, and that is said.
    await run(async () => { const { state } = await import('/src/ui/state.js'); state.playlists.find((p) => p.id === state.openId).sent = { spotify: { print: '["tester","Old name",false,[]]', id: 'half', complete: false } }; });
    await click('Close'); await click('Send to Spotify'); await until(() => /stopped halfway/.test(document.querySelector('dialog')?.innerText || ''), 'offers to finish');
    await click('Finish saving'); await until(() => /earlier try/.test(document.querySelector('dialog')?.innerText || ''), 'where it went'); assert.equal(spotify.playlists.length, 0); assert.ok(spotify.items.half.length);
    await click('Done'); await run(async () => { const { state } = await import('/src/ui/state.js'); state.playlists.find((p) => p.id === state.openId).sent = {}; }); await click('Send to Spotify');
    const wanted = await titles(); await click('Save to Spotify'); await until(() => /is on Spotify/.test(document.querySelector('.sent')?.innerText || ''), 'saved');
    assert.deepEqual(spotify.playlists, [kept]); assert.equal(spotify.items.made1.length, wanted.length); await click('Done');
    await click('Send to Spotify'); await until(() => /already on Spotify/.test(document.querySelector('dialog')?.innerText || ''), 'says it is there'); await click('Update that playlist'); await until(() => /Nothing needed to change/.test(document.querySelector('dialog')?.innerText || ''), 'nothing to do'); assert.equal(spotify.playlists.length, 1);
    await click('Done'); await run(() => document.querySelector('.track').focus()); await key('Delete'); await click('Send to Spotify'); await click('Update that playlist'); await until(() => /up to date/.test(document.querySelector('dialog')?.innerText || ''), 'updated');
    assert.equal(spotify.playlists.length, 1, 'the same playlist'); assert.equal(spotify.items.made1.length, wanted.length - 1); await click('Done');
    await click('Send to Spotify'); await click('Save as a new playlist'); await until(() => /is on Spotify/.test(document.querySelector('.sent')?.innerText || ''), 'new copy'); assert.equal(spotify.playlists.length, 2); await click('Done'); await click('Undo');
    const theirs = 'spotify:track:' + 'f'.repeat(22), dialogSays = (p, what) => within(160, (x) => new RegExp(x).test(document.querySelector('dialog')?.innerText || ''), what, p); spotify.items.made2.push(theirs); // added on the website
    await click('Send to Spotify'); await click('Update that playlist'); await dialogSays('was changed on Spotify[^]*1 song added', 'asks first'); assert.equal(spotify.items.made2.length, wanted.length); await click('Keep those changes'); await dialogSays('up to date', 'kept');
    assert.equal(spotify.items.made2.length, wanted.length + 1); assert.equal(spotify.items.made2.at(-1), theirs); assert.doesNotMatch(await run(async () => JSON.stringify((await import('/src/ui/state.js')).state.playlists.map((p) => p.sent))), /tester/, 'the account is not written down'); await click('Done');
  });
  await check('YouTube: setup, a live version that waits for a yes, a refused video, and an update of the same playlist', async () => {
    const text = (pattern, what) => until((p) => new RegExp(p).test(document.querySelector('dialog.sheet')?.innerText || ''), what, pattern);
    await drop('tube.playlist.json', JSON.stringify({ format: 'playlist-studio', version: 1, name: 'Tube', tracks: [1, 3, 5, 7].map((n) => ({ title: 'Song ' + n, artist: 'Artist ' + n })) })); await until(() => document.querySelector('.name')?.value === 'Tube', 'playlist');
    await run((config) => desktop.youtube('configure', config), { installed: { client_id: '123-test.apps.googleusercontent.com', client_secret: 'test-only' } });
    const connect = async () => { const before = external.length; await click('Connect YouTube'); for (let i = 0; i < 40 && external.length === before; i++) await sleep(50); const u = new URL(external.at(-1)).searchParams; await new Promise((resolve) => require('node:http').get(u.get('redirect_uri') + '?code=x&state=' + u.get('state'), (r) => { r.resume(); resolve(); })); };
    await click('YouTube'); await text('Almost there', 'last steps'); assert.match(await run(() => [...document.querySelectorAll('.guide a')].map((a) => a.href).join()), /youtube\.googleapis\.com\?project=123/);
    await connect(); await text('One step is missing', 'the missing step'); youtube.off = false; await connect(); await text('needs a matching video', 'connected');
    youtube.refuse = 'Song 5'; await click('Find 4 videos'); await text('3 songs are ready[^]*1 left out[^]*Only a live version', 'the live version is not taken'); await click('Save 3 songs to YouTube'); await within(140, () => /is on YouTube/.test(document.querySelector('.sent')?.innerText || ''), 'saved');
    const held = () => Object.values(youtube.lists).map((l) => l.map((x) => youtube.videos[x.video].snippet.title)); assert.deepEqual(held(), [['Song 1', 'Song 7']]); await text('2 songs are missing[^]*Song 3[^]*Song 5', 'what is missing');
    await run(() => document.querySelector('.missing .choice').click()); await text('Added: Song 3', 'one click'); assert.deepEqual(held(), [['Song 1', 'Song 3 (Live)', 'Song 7']], 'in its own place'); await click('Done');
    await run(() => document.querySelector('.track').focus()); await key('Delete'); await click('YouTube'); await text('already on YouTube', 'says it is there'); await click('Update that playlist'); await text('up to date', 'updated'); assert.deepEqual(held(), [['Song 3 (Live)', 'Song 7']]); await click('Done');
    // Cut off, closed, opened, continued: the alternatives still work.
    await drop('tube2.playlist.json', JSON.stringify({ format: 'playlist-studio', version: 1, name: 'Tube 2', tracks: [2, 3, 4].map((n) => ({ title: 'Song ' + n, artist: 'Artist ' + (n + 1) })) })); await until(() => document.querySelector('.name')?.value === 'Tube 2', 'second playlist');
    await click('YouTube'); await text('needs a matching video', 'opened'); await click('Find 3 videos'); await text('2 songs are ready', 'matched'); youtube.left = 1; await click('Save 2 songs to YouTube'); await within(140, () => /1 of 2 songs/.test(document.querySelector('dialog')?.innerText || ''), 'cut off');
    await click('Close'); await until(() => !document.querySelector('dialog.sheet'), 'closed'); youtube.left = Infinity; await click('YouTube'); await text('1 of 2 songs', 'still there'); await click('Continue saving'); await text('1 song is missing[^]*Song 3', 'continued'); await text('Only you can see it', 'who sees it, as YouTube says');
    await until(() => document.querySelector('.missing .choice'), 'alternative'); await run(() => document.querySelector('.missing .choice').click()); await text('Added: Song 3', 'one click after continuing'); assert.deepEqual(held()[1], ['Song 2', 'Song 3 (Live)', 'Song 4']); await click('Done');
    await click('More'); await sleep(100); await click('Delete playlist'); await sleep(200); await run(() => [...document.querySelectorAll('.shelf-item')].find((b) => /Tube/.test(b.textContent)).click()); await sleep(150);
    assert.doesNotMatch(await run(async () => JSON.stringify([await desktop.youtube('status'), { ...localStorage }])), /yt-access|yt-refresh|test-only/);
  });
  await check('YouTube details older than 30 days are gone after a start; the choice stays', async () => {
    const match = (write) => run(async (at) => { const { ask } = await import('/src/ui/state.js'), song = { artist: 'Artist 7', title: 'Song 7' }, m = await ask('match', song); if (at) await ask('saveMatch', { ...song, match: { ...m, at } }); return m; }, write);
    const { id: video, title } = await match(Date.now() - 31 * 86400000); assert.equal(title, 'Song 7'); await reload(); await until(() => document.querySelector('.track'), 'opened'); await sleep(300);
    assert.deepEqual(Object.keys(await match()).sort(), ['at', 'chosen', 'id', 'other', 'score']); await run(() => [...document.querySelectorAll('.shelf-item')].find((b) => /Tube/.test(b.textContent)).click()); await sleep(150);
    await click('YouTube'); await until(() => /Song 7/.test([...document.querySelectorAll('.match > :nth-child(2)')].map((x) => x.innerText).join()), 'asked for again'); assert.equal((await match()).id, video); await click('Close');
    await click('More'); await sleep(100); await click('Delete playlist'); await sleep(200); await run(() => [...document.querySelectorAll('.shelf-item')].find((b) => /Artist 3/.test(b.textContent)).click()); await sleep(150);
  });
  await check('a sign-in that ends says so, and offers the way back', async () => {
    refused = true;
    await run(async () => {
      const { state, persist } = await import('/src/ui/state.js'), p = state.playlists.find((x) => x.id === state.openId);
      // This one was sent before. Another was sent with an account that is no longer here.
      await persist(p); const other = state.playlists.find((x) => x !== p); other.sent = { spotify: { print: '["someone","x",false,[]]', id: 'y', complete: true } }; await persist(other);
      p.tracks.forEach((t) => { delete t.uri; });
    });
    const sentAs = () => run(async () => (await (await import('/src/ui/state.js')).ask('playlists')).flatMap((p) => Object.keys(p.sent?.spotify || {})).join());
    assert.match(await sentAs(), /[0-9a-f]{24}/); assert.match(await sentAs(), /print/);
    await click('Send to Spotify'); await click('Update that playlist'); await until(() => /expired/.test(document.querySelector('dialog .error')?.innerText || '') && [...document.querySelectorAll('dialog button')].some((b) => b.textContent === 'Connect Spotify'), 'connect button beside the problem');
    assert.match(await run(() => document.querySelector('.account').innerText), /Not connected/); refused = false;
    const signIn = async (search) => { await click('Connect Spotify'); await sleep(300); await new Promise((resolve) => require('node:http').get({ host: '127.0.0.1', port: 8791, path: '/callback?' + search + '&state=' + new URL(external.at(-1)).searchParams.get('state') }, (r) => { r.resume(); resolve(); })); };
    await signIn('error=access_denied'); await until(() => [...document.querySelectorAll('dialog button')].some((b) => b.textContent === 'Connect Spotify' && !b.disabled), 'ready to try again after cancelling');
    await signIn('code=x'); await until(() => [...document.querySelectorAll('dialog button')].some((b) => b.textContent === 'Update that playlist'), 'signed in'); await click('Close');
    await click('Settings'); await until(() => [...document.querySelectorAll('button')].some((b) => b.textContent === 'Disconnect'), 'settings'); assert.match(await run(() => document.querySelector('.settings section').innerText), /every six months/); await click('Disconnect'); await until(() => /Not connected/.test(document.querySelector('.settings section').innerText), 'disconnected');
    assert.deepEqual(await run(async () => (await import('/src/ui/state.js')).spotify.accounts()), [], 'nothing is left to sign in with');
    await sleep(200); assert.equal(await sentAs(), '', 'no account name stays in a kept playlist');
    await signIn('code=x'); await until(() => /Test Listener/.test(document.querySelector('.account').innerText), 'connected again'); await run(() => [...document.querySelectorAll('.shelf-item')].find((b) => /Artist 3/.test(b.textContent)).click()); await sleep(200);
  });
  await check('once connected, all of Spotify can be searched, and only its own covers are shown', async () => {
    await run(() => localStorage.removeItem('studio-online')); await click('More'); await sleep(100); await click('Add a song');
    await run(() => { const i = document.querySelector('.palette input'); i.value = 'far away'; i.dispatchEvent(new Event('input')); }); await until(() => /On Spotify[^]*Far Away/.test(document.querySelector('.palette').innerText), 'Spotify results'); await key('Enter');
    await until(() => [...document.querySelectorAll('.track-main b')].at(-1).textContent === 'Far Away', 'added'); assert.equal(await run(async () => (await (await import('/src/ui/state.js')).spotify.search('x'))[0].cover), 'https://i.scdn.co/image/cover');
    await run(() => localStorage.setItem('studio-online', 'off')); await key('Z', ['control']); assert.ok(!(await titles()).includes('Far Away'));
    assert.equal(await run(async () => (await import('/src/ui/state.js')).catalog.source()), null, 'offline stays offline');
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
    await click('Make a playlist'); await until(() => document.querySelectorAll('.track').length > 5 && !document.querySelector('.loading'), 'draft'); await run(() => document.querySelector('.length [value="10"]').click()); await until(() => document.querySelectorAll('.track').length === 10, 'ten songs'); await run(() => document.querySelector('.length [value="10"]').focus());
    await key('Right'); await until(() => document.querySelectorAll('.track').length === 25, '25 songs'); await key('Right'); await until(() => document.querySelectorAll('.track').length > 40, 'as many of 50 as this history has');
    assert.deepEqual(await run(() => [document.querySelector('.length input:checked').value, document.querySelector('.length input[type=number]').value, document.activeElement.value]), ['50', '', '50'], 'the arrow keys walk through the lengths');
    await run(() => document.querySelector('.length [value="25"]').click()); await until(() => document.querySelectorAll('.track').length === 25, 'back to 25');
    await click('Share or export'); await sleep(100); assert.equal(await run(() => document.querySelectorAll('.menu button').length), 4, 'every export is offered'); await key('Escape');
    await run(() => [...document.querySelectorAll('button')].find((b) => b.textContent === 'Different songs').focus()); await key('Space'); await sleep(300); assert.equal(await run(() => document.activeElement.textContent), 'Different songs');
  });
  await check('the playlist shows a real cover once allowed, from the first song that has one', async () => {
    const [first, second] = await titles(), pictures = () => run(() => document.querySelectorAll('.sleeve img').length); coverless = first; assert.equal(await pictures(), 0);
    const count = lookups.length; await click('Show covers'); await until(() => document.querySelector('dialog.sheet'), 'question'); assert.equal(lookups.length, count, 'nothing is sent before a yes');
    await run(() => { // counts the covers that are being loaded at the same time
      const { set, get } = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src'); let now = 0; window.atOnce = { quick: 0, asked: 0 };
      Object.defineProperty(HTMLImageElement.prototype, 'src', { configurable: true, get, set(url) {
        if (/\/api\/artwork/.test(url) && !/from=archive/.test(url)) {
          atOnce.asked++; atOnce.quick = Math.max(atOnce.quick, ++now);
          for (const end of ['load', 'error']) this.addEventListener(end, () => { now--; }, { once: true, capture: true }); // before the page starts the next one
        }
        set.call(this, url);
      } });
    });
    await click('Turn on lookups');
    await until(() => document.querySelectorAll('.sleeve img').length === 1, 'cover'); await until(() => atOnce.asked > 5, 'covers in the list');
    assert.equal(await run(() => atOnce.quick), 3, 'three covers at a time, so searching always finds a free line'); assert.match(await run(() => document.querySelector('.studio').style.getPropertyValue('--tone')), /^rgb/, 'the page takes the colour of the cover'); assert.ok((await run(() => document.querySelector('.sleeve-face').title)).startsWith(second + ' by ')); assert.match(await run(() => document.querySelector('.sleeve-face').href), /^https:\/\/open\.spotify\.com\//, 'the cover leads to the song'); assert.ok(lookups.some((u) => u.includes('/oembed')));
    assert.ok(!(await run(() => [...document.querySelectorAll('button')].some((b) => b.textContent === 'Show covers'))), 'the offer is gone');
    await run(async () => (await import('/src/ui/state.js')).online.set(false)); await click('Different songs'); await until(() => !document.querySelector('.sleeve img'), 'no covers when offline');
  });
  await check('edits and navigation during a search for new music are kept', async () => {
    await run(async () => (await import('/src/ui/state.js')).online.set(true)); await sleep(100);
    await run(() => { const r = document.querySelector('input[type=range]'); r.value = 2; r.dispatchEvent(new Event('change')); }); await until(() => document.querySelector('.loading'), 'searching');
    const [first] = await titles(); await run(() => document.querySelector('.track').focus()); await key('Delete');
    await click('Settings'); await sleep(200); await click('Make a playlist');
    await within(200, () => document.querySelectorAll('.track-new').length > 3 && !document.querySelector('.loading'), 'new music'); // the app asks each free service about once a second
    assert.ok(!(await titles()).includes(first), 'the removed song stays removed');
    await run(async () => (await import('/src/ui/state.js')).online.set(false)); await sleep(300); const count = lookups.length; await sleep(1500); assert.equal(lookups.length, count, 'nothing is looked up after turning it off');
  });
  await check('a new version found at startup is shown in the title bar', async () => {
    require('electron-updater').autoUpdater.emit('update-available', { version: '9.9.9' }); await sleep(100); assert.ok(!(await run(() => document.querySelector('dialog.sheet'))), 'without interrupting');
    await run(() => dispatchEvent(new Event('focus'))); await until(() => document.querySelector('#titlebar .update')?.textContent === 'Update available', 'notice');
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
    await click('Try the sample'); await until(() => document.querySelectorAll('.track').length === 25, 'sample');
    // The songs on screen say little: only new ones show that the sample's history is still there after a wrong file.
    await drop('photo.json', 'not music'); await until(() => /No listening history/.test(document.querySelector('dialog.sheet')?.innerText || ''), 'first refusal'); await click('Close');
    const before = await titles(); await click('Different songs'); await until(() => !document.querySelector('.loading'), 'different songs'); await sleep(200);
    assert.equal((await titles()).length, 25, 'the sample can still make playlists'); assert.notDeepEqual(await titles(), before);
    await click('Keep'); await until(() => [...document.querySelectorAll('button')].some((b) => b.textContent === 'Make another like this'), 'kept');
    await drop('photo.json', 'not music'); await until(() => /No listening history/.test(document.querySelector('dialog.sheet')?.innerText || ''), 'refusal'); await click('Close'); assert.equal((await titles()).length, 25, 'a wrong file leaves the sample alone'); assert.ok(await run(() => !!document.querySelector('.shelf-item')));
    await click('More'); await sleep(100); await click('Delete playlist'); await until(() => !document.querySelector('.shelf-item'), 'deleted');
    await drop('mix.playlist.json', JSON.stringify({ format: 'playlist-studio', version: 1, name: 'From Kim', tracks: [{ title: 'Z', artist: 'Q' }] })); await until(() => document.querySelector('.name')?.value === 'From Kim', 'shared');
  });
  await check('no errors were logged', async () => assert.deepEqual(problems, []));

  for (const [ok, name] of results) console.log((ok ? 'ok    ' : 'FAIL  ') + name);
  const failed = results.filter((r) => !r[0]).length;
  console.log(`${results.length - failed} of ${results.length} passed`);
  app.exit(failed ? 1 : 0);
});
