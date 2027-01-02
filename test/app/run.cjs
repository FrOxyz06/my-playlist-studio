'use strict';
// Drives the real desktop app in a temporary profile: npm run test:app
// It never touches an installed copy's data. Close Playlist Studio first, because both use port 8791.
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const { app, BrowserWindow } = require('electron');
if (!/playlist-studio-test-/.test(app.getPath('userData'))) { console.error('Run this with: npm run test:app'); process.exit(1); }
app.commandLine.appendSwitch('disable-renderer-backgrounding');
// The window stands beside the screen and goes on drawing there, so nothing that covers or minimises it can change a result.
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
app.on('browser-window-created', (_e, w) => {
  const aside = () => w.setPosition(-6000, 0), show = w.show.bind(w);
  w.webContents.setBackgroundThrottling(false); w.setSkipTaskbar(true);
  w.show = () => { show(); aside(); }; aside();
  w.on('minimize', () => { w.restore(); aside(); }); // a minimised window draws nothing, and closed dialogs stay
});
const problems = [], results = [], external = [];
require('electron').shell.openExternal = async (url) => { external.push(url); };
app.on('browser-window-created', (_e, w) => w.webContents.on('console-message', (e) => { if (e.level === 'error') problems.push(e.message); }));

// Stand-ins for every outside service, so this test never touches the network.
let network = 'up'; // 'down': nothing can be reached. 'silent': no answer until that changes
let refused = false; // Spotify has ended the sign-in
let coverless = null; // a song nobody has a cover for
let slowCard = 0; // milliseconds until Spotify shows a card
let slowArchive = 0; // and until the archive gives a cover
let facts = false, held = false; // is there more to say about artists, and is the list of their albums late?
const youtube = { lists: {}, about: {}, left: Infinity, videos: {}, channels: 0, off: true, refuse: null };
const lookups = [], spotify = { playlists: [], half: 'Old name', items: {} }, id = (text) => [...text].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7).toString(16).padStart(8, '0') + '-0000-0000-0000-000000000000';
// Every artist has a cover of their own, the same for all their songs, so a cover shown twice can be noticed.
const artistOf = {}, colour = (text) => { const [a, b, c] = require('node:crypto').createHash('md5').update(text).digest(); return Buffer.from([c, b >> 2, 128 + (a >> 1), 255]); };
const picture = (name = '') => new Response(require('electron').nativeImage.createFromBitmap(colour(name), { width: 1, height: 1 }).toPNG(), { headers: { 'Content-Type': 'image/png' } });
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
const escaped = []; // what would have reached the real network. Nothing may
const refuse = (what) => { escaped.push(what); console.error('WOULD REACH THE NETWORK: ' + what); };
const LOCAL = /^(127\.0\.0\.1|localhost|\[?::1\]?)$/;
globalThis.fetch = async (url, options) => {
  const u = new URL(url);
  if (u.hostname.endsWith('googleapis.com')) return google(u, options);
  refuse('fetch ' + u.origin); throw new TypeError('fetch failed');
};
// Below every other way out of Node's side.
const { Socket } = require('node:net'), connect = Socket.prototype.connect;
Socket.prototype.connect = function (...args) {
  const { path: pipe, host = 'localhost' } = [args[0]].flat()[0]?.constructor === Object ? [args[0]].flat()[0] : { host: args[1] };
  if (!pipe && typeof host === 'string' && !LOCAL.test(host)) { refuse('socket ' + host); return this.destroy(new Error('refused by the test')); }
  return connect.apply(this, args);
};
/** The services lookups ask, as the lookups' own session finds them. */
async function services(url, options) {
  const u = new URL(url);
  // Long questions to Wikidata travel in the body, so they are read from both places.
  const query = u.pathname === '/sparql' ? new URLSearchParams(options?.body ?? u.search).get('query') : '';
  lookups.push(u.href + (options?.body ? ' ' + query : '')); await sleep(120);
  while (network === 'silent') await sleep(50);
  if (network === 'down') throw new TypeError('fetch failed');
  if (u.pathname.includes('acr-lookup')) return Response.json(JSON.parse(options.body).map((q, index) => {
    const release = id('cover' + q.artist_credit_name); artistOf[release] = q.artist_credit_name;
    return { index, recording_mbid: id(q.artist_credit_name + q.recording_name), artist_mbids: [id('a')], artist_credit_name: q.artist_credit_name, release_name: 'Record', release_mbid: q.recording_name === coverless ? null : release };
  }));
  if (u.hostname === 'coverartarchive.org') await sleep(slowArchive);
  if (u.hostname === 'coverartarchive.org' || u.hostname === 'image-cdn-ak.spotifycdn.com') return picture(artistOf[u.pathname.split('/')[2]]);
  if (options?.method === 'POST' && u.pathname.includes('spotify-id-from-metadata')) return Response.json(JSON.parse(options.body).map((t) => {
    const track = id(t.track_name).replaceAll('-', '').slice(0, 22); artistOf[track] = t.artist_name;
    return { ...t, spotify_track_ids: t.track_name === coverless ? [] : [track] };
  }));
  if (u.pathname === '/oembed') await sleep(slowCard);
  if (u.pathname === '/oembed') return Response.json({ thumbnail_url: 'https://image-cdn-ak.spotifycdn.com/image/' + u.searchParams.get('url').split('/').at(-1) });
  if (facts && u.pathname.includes('recording-search')) return Response.json(['First', 'Second'].map((title) => ({ recording_name: title, artist_credit_name: 'Newcomer 0' })));
  if (u.pathname.includes('recording-search')) return Response.json([{ recording_name: 'Outside (Someone cover)', artist_credit_name: 'Someone' }, { recording_name: 'Outside', artist_credit_name: 'Elsewhere' },
    ...(/elsewher/i.test(u.search) ? [{ recording_name: 'Further out', artist_credit_name: 'Elsewhere' }] : [])]);
  if (facts && u.pathname.endsWith('/release-group')) {
    while (held) await sleep(50);
    const groups = Array.from({ length: 8 }, (_, i) => ({ id: id('album' + i), title: 'Album ' + i, 'primary-type': 'Album', 'first-release-date': String(1990 + i), ...(i === 7 && { 'secondary-types': ['Soundtrack'] }) }));
    for (const g of groups) artistOf[g.id] = g.title;
    return Response.json({ 'release-group-count': 8, 'release-groups': groups });
  }
  if (facts && u.hostname === 'en.wikipedia.org') return Response.json({ query: { pages: [{ title: 'The Artist', extract: 'A singer <b>from</b> somewhere. ' + 'More was written. '.repeat(40) }] } });
  if (facts && u.pathname === '/sparql' && !query.includes('P463')) {
    if (query.includes('P658')) { // the record of a song: some of Artist 3 are on Album 5
      const songs = new Set([...query.matchAll(/\((\d+) "Artist 3"@\w+ "Song [123]3"/g)].map((m) => m[1]));
      const row = { mb: id('a'), r: 'R5', name: 'Album 5', date: '1995', born: '1995', type: 'http://www.wikidata.org/entity/Q208569', group: id('album5') };
      return Response.json({ results: { bindings: [...songs].map((n) => Object.fromEntries(Object.entries({ n, ...row }).map(([k, value]) => [k, { value }]))) } });
    }
    if (!query.includes('P2397')) return Response.json({ results: { bindings: [] } });
    const link = ([what, value]) => ({ mb: { value: id('a') }, item: { value: 'Q1' }, what: { value: what }, value: { value } });
    return Response.json({ results: { bindings: [['name', 'The Artist'], ['wikipedia', 'The Artist'], ['instagram', 'theartist'], ['website', 'https://www.the-artist.com/']].map(link) } });
  }
  if (u.pathname.includes('similar-artists')) return Response.json([['Artist 1', 'k1', 9], ['Newcomer 0', 'k2', 8]].map(([name, key, score]) => ({ name, score, artist_mbid: id(key) })));
  if (u.pathname === '/sparql' && query.includes('P463')) {
    const genre = (key) => ({ mb: { value: id(key) }, what: { value: 'genre' }, value: { value: 'soul' } });
    return Response.json({ results: { bindings: ['a', 'k1', 'k2'].map(genre) } });
  }
  if (u.pathname.includes('similar-recordings')) return Response.json(Array.from({ length: 30 }, (_, i) => ({ recording_name: 'Fresh ' + i, artist_credit_name: 'Newcomer ' + i, score: 100 - i, recording_mbid: id('r' + i) })));
  return Response.json([]);
}
/** In every session, plain addresses may only lead to this computer. Of all but the window's, https is answered here or refused. */
function fence(session) {
  session.webRequest.onBeforeRequest({ urls: ['http://*/*', 'ws://*/*', 'wss://*/*'] }, ({ url }, answer) => {
    const cancel = !LOCAL.test(new URL(url).hostname);
    if (cancel) refuse(url);
    answer({ cancel });
  });
  const { defaultSession, fromPartition } = require('electron').session;
  if (session !== defaultSession) session.protocol.handle('https', async (request) => {
    if (session !== fromPartition('lookups')) { refuse('another session ' + new URL(request.url).origin); return Response.error(); }
    return services(request.url, { method: request.method, body: await request.text() || undefined }).catch(() => Response.error());
  });
}
app.whenReady().then(() => { fence(require('electron').session.defaultSession); app.on('session-created', fence); });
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
const only = process.argv.filter((a) => a.startsWith('--only=')).map((a) => a.slice(7).toLowerCase());
let usual = null; // what checks from here on expect to find, for one that runs without those before it
/** A `bare` check starts from where the one before it ended, so picked by name it needs that one as well. */
async function check(name, task, { bare = false } = {}) {
  if (only.length && task !== noErrors) {
    if (!only.some((part) => name.toLowerCase().includes(part))) return;
    if (usual && !bare) await judge('(set-up)', usual);
  }
  return judge(name, task);
}
async function judge(name, task) { const began = Date.now(), took = () => ` (${((Date.now() - began) / 1000).toFixed(1)} s)`; try { await task(); results.push([true, name + took()]); } catch (error) { results.push([false, name + '\n    ' + (error.stack || error) + '\n    ' + await run(seenNow).catch(() => 'the page did not answer')]); } }
/** What was on screen when a check failed: an open window or a hidden page explains keys that went nowhere. */
const seenNow = () => JSON.stringify({ page: document.querySelector('main h1')?.textContent, windows: [...document.querySelectorAll('dialog[open]')].map((d) => d.innerText.slice(0, 80)), focus: document.activeElement?.outerHTML.slice(0, 80), visible: document.visibilityState, focused: document.hasFocus(), size: [innerWidth, innerHeight] });
const reload = async () => { page.reload(); await sleep(150); await until(() => document.readyState === 'complete' && document.querySelector('#main > *'), 'reload'); };
// Keys go through the page's own debugger, so clicking another window during the test cannot swallow them.
const KEY = { Enter: ['Enter', 13, '\r'], Escape: ['Escape', 27], Delete: ['Delete', 46], Space: [' ', 32, ' '], Down: ['ArrowDown', 40], Up: ['ArrowUp', 38], Right: ['ArrowRight', 39], Left: ['ArrowLeft', 37], L: ['l', 76, 'l'], Z: ['z', 90], A: ['a', 65], F: ['f', 70] };
const key = async (name, modifiers = []) => {
  const [value, code, text] = KEY[name], event = { key: value, code: name.length === 1 ? 'Key' + name : name === 'Space' ? 'Space' : value, windowsVirtualKeyCode: code, modifiers: (modifiers.includes('alt') ? 1 : 0) + (modifiers.includes('control') ? 2 : 0) + (modifiers.includes('shift') ? 8 : 0) };
  await page.debugger.sendCommand('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', ...event, text });
  await page.debugger.sendCommand('Input.dispatchKeyEvent', { type: 'keyUp', ...event });
  return sleep(120);
};
/** With less motion wanted. Whatever happens, the checks after it find motion as it was. */
const setMotion = (value) => page.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value }] });
async function lessMotion(task) { await setMotion('reduce'); try { return await task(); } finally { await setMotion('no-preference'); } }
const titles = () => run(() => [...document.querySelectorAll('.track-main b')].map((b) => b.textContent));
const keys = () => run(() => [...document.querySelectorAll('.track')].map((r) => r.dataset.key)); // two songs may share a title
const click = (text) => run((t) => { const b = [...document.querySelectorAll('button')].filter((x) => (x.offsetParent !== null || x.closest('[popover]')) && !x.closest('dialog:not([open])')).find((x) => x.textContent.trim() === t || x.getAttribute('aria-label') === t); if (!b) throw new Error('No button: ' + t); b.click(); return true; }, text);
/** 40 songs by 10 artists over 100 days, in Spotify's basic format. */
const rows = (() => { const out = []; for (let d = 0; d < 100; d++) for (let i = 0; i < 12; i++) { const n = (d * 7 + i * 3) % 40; out.push({ endTime: new Date(Date.now() - d * 86400000 - i * 240000).toISOString().slice(0, 16).replace('T', ' '), artistName: 'Artist ' + (n % 10), trackName: 'Song ' + n, msPlayed: 200000 }); } return out; })();
const noErrors = async () => { assert.deepEqual(problems, []); assert.deepEqual(escaped, [], 'nothing may reach the network'); };
/** Opens every page, and the `more` places given, as [view, id]. None may fail, stay blank or log an error. */
async function everyPage(when, ...more) {
  const before = problems.length;
  for (const [view, id = null] of [['home'], ['make'], ['genres'], ['listening'], ['settings'], ...more]) {
    await run(async (v, i) => { await (await import('/src/ui/route.js')).go(v, i); }, view, id); await sleep(150);
    const text = await run(() => document.getElementById('main').innerText);
    assert.ok(text.trim().length > 20 && !/could not be (shown|put together)/.test(text), `${view} ${id || ''}, ${when}: ${text.slice(0, 80)}`);
  }
  await run(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true })); });
  await until(() => document.querySelectorAll('.palette .result').length > 4, 'search, ' + when); await key('Escape');
  assert.deepEqual(problems.slice(before), [], when);
}
/** A real press of the mouse on the words beside a song, which moves the focus before the click arrives. */
async function press(i, modifiers = 0) {
  const [x, y] = await run((n) => { const row = document.querySelectorAll('.track')[n]; row.scrollIntoView({ block: 'center' }); const r = row.querySelector('.track-why').getBoundingClientRect(); return [r.x + 5, r.y + r.height / 2]; }, i);
  for (const type of ['mousePressed', 'mouseReleased']) await page.debugger.sendCommand('Input.dispatchMouseEvent', { type, x, y, modifiers, button: 'left', clickCount: 1 });
  await sleep(80);
}
const undoOffered = () => run(() => [...document.querySelectorAll('#toasts button')].some((b) => b.textContent === 'Undo'));
const drop = (name, text) => run((n, t) => { const data = new DataTransfer(); data.items.add(new File([t], n, { type: 'application/json' })); dispatchEvent(new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true })); return true; }, name, text);

app.whenReady().then(async () => {
  for (let i = 0; i < 100 && !page; i++) { await sleep(100); const [w] = BrowserWindow.getAllWindows(); if (w && !w.webContents.isLoading() && w.webContents.getURL()) page = w.webContents; }
  if (!page) { console.error('The app did not start. Is Playlist Studio already open?'); return app.exit(1); }
  const window = BrowserWindow.fromWebContents(page);
  page.debugger.attach('1.3'); await page.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
  await setMotion('no-preference'); // servers often have animations turned off

  if (only.includes('studio-preview')) await check('studio-preview', async () => {
    await until(() => document.querySelector('.welcome'), 'welcome');
    await click('Try the sample');
    await until(() => !document.querySelector('.welcome') && document.querySelectorAll('.tile').length === 6, 'sample');
    await click('Make a playlist');
    await until(() => document.querySelectorAll('.track').length === 25, 'playlist');
    await run(() => document.querySelector('.track').focus());
    await key('L');
    await until(() => document.querySelector('.locked'), 'lock');
    for (const [width, height, theme] of [[1360, 840, 'dark'], [760, 560, 'light']]) {
      window.setContentSize(width, height);
      await page.debugger.sendCommand('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
      await run((value) => { document.documentElement.dataset.theme = value; }, theme);
      await sleep(600);
      fs.writeFileSync(path.resolve('../studio-' + theme + '.png'), (await page.capturePage()).toPNG());
      assert.ok(await run(() => document.querySelector('.mix-hint') && document.querySelector('main').scrollWidth <= document.querySelector('main').clientWidth));
    }
    assert.match(await run(() => document.querySelector('.meta').textContent), /1 locked/);
    await click('Send to Spotify');
    await until(() => document.querySelector('.transfer-guide'), 'transfer guide');
    await sleep(350);
    fs.writeFileSync(path.resolve('../studio-transfer.png'), (await page.capturePage()).toPNG());
    await key('Escape');
    await page.debugger.sendCommand('Emulation.clearDeviceMetricsOverride');
    window.setContentSize(1320, 800);
    await click('Keep');
    await until(() => document.querySelector('.shelf-item'), 'first playlist');
    await click('Make a playlist');
    await until(() => document.querySelector('.recipe') && document.querySelectorAll('.track').length === 25 && !document.querySelector('.loading'), 'recipe');
    await click('Keep');
    await until(() => document.querySelector('.recent-sort'), 'recent option');
    await run(() => document.querySelectorAll('.shelf-item')[1].click());
    await until(() => document.querySelectorAll('.shelf-item')[1]?.hasAttribute('aria-current'), 'older playlist');
    await click('Recent');
    assert.ok(await run(() => document.querySelector('.shelf-item').hasAttribute('aria-current')));
  });
  await check('first run explains itself and offers a sample', async () => { await until(() => document.querySelector('.welcome'), 'welcome'); assert.match(await run(() => document.body.innerText), /Choose your history file/); });
  await check('the first screen shows Home as it will look, with drawn covers, and asks nobody for them', async () => {
    await until(() => document.querySelectorAll('.preview .mosaic img').length > 8 && document.querySelectorAll('.preview .face img').length > 3, 'a filled Home');
    assert.deepEqual(await run(() => [document.querySelector('.preview').inert, [...document.querySelectorAll('.preview img')].every((i) => i.src.startsWith('data:'))]), [true, true]);
    assert.doesNotMatch(await run(() => document.querySelector('.preview').innerText), /Invalid|undefined|null/); assert.equal(lookups.length, 0);
    await click('How to get it'); await sleep(50); assert.match(await run(() => document.activeElement.textContent), /privacy page/, 'the keyboard starts on the first choice'); await click('Close');
    for (const name of ['Your listening', 'Artists and genres']) { await click(name); await until((n) => document.querySelector('h1')?.textContent === n && document.querySelectorAll('.welcome .actions .button').length === 1 && document.querySelectorAll('.preview .face img').length > 3, 'one sentence, one way on and a drawn example', name); }
    await click('Make a playlist');
  });
  await check('a playlist can start from one song, with no history at all', async () => {
    await run(() => document.querySelector('.start input').focus()); await until(() => document.querySelectorAll('.results .result').length === 7, 'well-known songs'); const seen = () => run(() => document.querySelector('.results b').textContent), one = await seen();
    await run(() => [...document.querySelectorAll('.results .result')].at(-1).dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))); await sleep(200); assert.notEqual(await seen(), one, 'other suggestions'); assert.equal(lookups.length, 0);
    await run(() => { const i = document.querySelector('.start input'); i.value = 'outside'; i.dispatchEvent(new Event('input')); }); await until(() => /Search all music/.test(document.querySelector('.results').innerText), 'offer'); assert.equal(lookups.length, 0, 'nothing is sent before a yes'); await key('Enter');
    await until(() => document.querySelector('dialog.sheet'), 'question'); await click('Turn on lookups'); await until(() => /Elsewhere/.test(document.querySelector('.results').innerText), 'found outside'); assert.equal(await seen(), 'Outside', 'the plain song comes before a cover of it');
    await run(() => document.querySelector('.results .result').dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))); await until(() => document.querySelectorAll('.track').length === 25, 'playlist'); assert.equal((await titles())[0], 'Outside'); assert.match(await run(() => document.querySelector('.name').value), /Outside/);
    await click('Remove Outside by Elsewhere'); await until(() => document.querySelector('.welcome'), 'back to the start');
    await run(() => document.querySelector('.start input').focus()); await until(() => /Recent/.test(document.querySelector('.results').innerText), 'recent picks'); await run(async () => { await (await import('/src/ui/state.js')).online.set(false); localStorage.removeItem('studio-online'); localStorage.removeItem('studio-recent-starts'); }); await sleep(400); lookups.length = 0;
  });
  await check('what was typed first survives the question about lookups, and an artist can be typed without a history', async () => {
    await until(() => document.querySelector('.preview .home'), 'the first screen');
    await run(async () => { await (await import('/src/ui/route.js')).go('home'); }); await until(() => document.querySelector('.welcome .start input'), 'the first screen, as Home');
    const type = (text) => run((t) => { const i = document.querySelector('.start input'); i.focus(); i.value = t; i.dispatchEvent(new Event('input')); }, text), field = () => run(() => [document.querySelector('.start input').value, document.activeElement === document.querySelector('.start input')]);
    const list = () => run(() => document.querySelector('.results').innerText);
    await type('outside'); await until(() => /Search all music/.test(document.querySelector('.results').innerText), 'offer'); await key('Enter'); await click('Stay offline');
    await until(() => /Without lookups you can still/.test(document.querySelector('.results')?.innerText), 'what still works'); assert.deepEqual(await field(), ['outside', true]); assert.equal(lookups.length, 0);
    await key('Enter'); await click('Turn on lookups'); await until(() => /Elsewhere/.test(document.querySelector('.results').innerText), 'the search goes on'); assert.deepEqual(await field(), ['outside', true]);
    assert.deepEqual(lookups.filter((url) => /Alder|Dela.Noor|Third.Rail/.test(decodeURIComponent(url))), [], 'nobody asks for artists that do not exist');
    await type('zzqx vlorp'); await until(() => /Nothing matches/.test(document.querySelector('.results').innerText), 'nothing like it');
    await type('elsewher'); await until(() => [...document.querySelectorAll('.results .result')].some((r) => /^Elsewhere\s+Artist$/.test(r.innerText.trim())), 'the artist'); assert.match(await list(), /^Elsewhere\s+Artist/, 'before the songs');
    await key('Enter'); await until(() => document.querySelector('.chip')?.textContent.includes('Elsewhere') && document.querySelectorAll('.track').length > 5 && !document.querySelector('.loading'), 'a playlist from an artist'); const made = await titles(); await sleep(400);
    await click('Home'); await until(() => /Go on with “Elsewhere”/.test(document.querySelector('.go-on')?.innerText), 'Home knows it'); await run(() => document.querySelector('.go-on').click()); await until(() => document.querySelector('.track'), 'the same playlist'); assert.deepEqual(await titles(), made);
    // It outlives the sample, also when something is kept there, and then an import.
    await click('Home'); await click('Try the sample'); await until(() => !document.querySelector('.welcome') && document.querySelectorAll('.tile').length === 6, 'sample'); await click('Make a playlist'); await until(() => document.querySelectorAll('.track').length === 25, 'its playlist'); await click('Keep'); await until(() => document.querySelector('.shelf-item'), 'kept in the sample'); await sleep(300);
    await run(async () => { await (await import('/src/ui/state.js')).online.set(false); }); // so no cover is asked for that a later check waits for
    await drop('StreamingHistory_music_0.json', JSON.stringify(rows)); await until(() => /“Elsewhere” is now in your kept playlists/.test(document.getElementById('toasts').innerText), 'said');
    assert.deepEqual(await run(async () => (await import('/src/ui/state.js')).state.playlists.map((p) => [p.name, p.tracks.map((t) => t.title)])), [['Elsewhere', made]]);
    await run(async () => { const { ask } = await import('/src/ui/state.js'); await ask('clear'); await ask('gone', { part: 'earlier' }); localStorage.clear(); }); // both halves, or the next start deletes what the next check puts there
    await reload(); await until(() => document.querySelector('.welcome'), 'empty again'); lookups.length = 0;
  });
  await check('history and genres saved by version 1 are carried over, and the original is left alone', async () => {
    await run(() => new Promise((resolve, reject) => {
      const open = indexedDB.open('playlist-studio-history', 1);
      open.onupgradeneeded = () => open.result.createObjectStore('workspace');
      open.onerror = reject;
      open.onsuccess = () => { const plays = []; for (let d = 0; d < 60; d++) for (let i = 0; i < 6; i++) plays.push({ title: 'Old ' + (d * i % 20), artist: 'Band ' + (i % 5), ms: 190000, date: Date.now() - d * 86400000 - i * 300000, skipped: false, uri: '' }); const tx = open.result.transaction('workspace', 'readwrite'); tx.objectStore('workspace').put({ plays, labels: { 'band 1': ['jazz'] } }, 'history'); tx.oncomplete = () => { open.result.close(); resolve(true); }; };
    }));
    await reload();
    await until(() => document.querySelector('.today h2') && document.querySelector('.person'), 'Home, from the plays that were carried over');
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
  usual = async () => {
    await until(() => document.querySelector('#main > *'), 'the first page');
    if (await run(() => !!document.querySelector('.welcome'))) {
      await drop('StreamingHistory_music_0.json', JSON.stringify(rows)); await within(200, () => [...document.querySelectorAll('dialog button')].some((b) => b.textContent === 'Stay offline'), 'the question');
      await click('Stay offline'); await run(async () => { await (await import('/src/ui/state.js')).ask('setGenres', { artist: 'Artist 1', list: ['jazz'] }); });
    }
    await run(() => document.querySelectorAll('dialog[open]').forEach((d) => d.close())); await click('Make a playlist'); await within(200, () => document.querySelectorAll('.track').length > 9 && !document.querySelector('.loading'), 'a playlist');
  };
  await check('Home brings back a song, and its ready playlists open song for song', async () => {
    await click('Home'); await until(() => document.querySelectorAll('.tile').length > 2 && document.querySelectorAll('.people .person').length === 8, 'home'); assert.equal(await run(() => document.querySelector('.nav[aria-current]').title), 'Home');
    const song = () => run(() => document.querySelector('.today h2').textContent), one = await song(); await click('Show another song'); await until((before) => document.querySelector('.today h2').textContent !== before, 'another song', one);
    assert.ok(await run(() => document.activeElement.getAttribute('aria-label') === 'Show another song'), 'the keyboard stays where it was');
    const [name, artists] = await run(() => { const tile = document.querySelector('.tile'); return [tile.querySelector('b').textContent, [...tile.querySelectorAll('.by')].map((b) => b.textContent)]; });
    await run(() => document.querySelector('.tile > button').click()); await until((n) => document.querySelector('.name')?.value === n && document.querySelectorAll('.track').length > 5, 'the ready playlist', name);
    const first = await titles(); assert.equal(await run(() => document.querySelector('.track-main .by').textContent), artists[0]); await sleep(400); assert.deepEqual(await titles(), first, 'it is not made again');
    await click('Back (Alt Left)'); await until(() => document.querySelector('.today h2'), 'back on Home'); const wanted = await song(); await click('Make a playlist from it'); await until((t) => document.querySelector('.name')?.value === t && document.querySelector('.track-main b')?.textContent === t, 'a playlist from the song of the day', wanted);
    await click('More'); await sleep(100); await click('Start over');
  });
  await check('without lookups there are no pictures to wait for, no letters, and nothing is asked', async () => {
    await click('Home'); await until(() => document.querySelector('.person'), 'home'); await sleep(200);
    assert.deepEqual(await run(() => [document.querySelectorAll('main img').length, [...document.querySelectorAll('main .art, main .face')].map((n) => n.textContent).join('')]), [0, '']); assert.equal(lookups.length, 0);
  });
  await check('an artist’s page opens from any name, by mouse or keyboard, and Back returns to the same place', async () => {
    await click('Artists and genres'); await until(() => document.querySelectorAll('.people .person').length > 9, 'artists');
    const top = await run(() => { const main = document.getElementById('main'), all = [...document.querySelectorAll('.people .person')], node = all.find((p) => /Artist 3/.test(p.textContent)); main.scrollTop = 120; node.focus({ preventScroll: true }); return main.scrollTop; });
    await key('Enter'); await until(() => document.querySelector('.artist-page h1')?.textContent === 'Artist 3', 'artist page'); assert.match(await run(() => document.querySelector('.artist-facts').textContent), /Number \d+ in your history\. \d+ plays of 4 songs since/); assert.equal(await run(() => document.querySelectorAll('.plays li').length), 4); assert.ok(await run(() => document.querySelectorAll('.artist-side .person').length >= 4), 'people beside them');
    await key('Left', ['alt']); await until(() => document.querySelector('.list-tools') && !document.querySelector('.artist-page'), 'back'); await sleep(100); assert.deepEqual(await run(() => [document.getElementById('main').scrollTop, /Artist 3/.test(document.activeElement.textContent)]), [top, true], 'same place, same control');
    await click('Make a playlist'); await until(() => document.querySelector('.track') && !document.querySelector('.loading'), 'the working playlist'); const by = await run(() => { const b = document.querySelector('.track .by'); b.click(); return b.textContent; }); await until((n) => document.querySelector('.artist-page h1')?.textContent === n, 'from a song', by);
    await run(() => document.querySelector('.artist-side .person').click()); await until((n) => ![undefined, n].includes(document.querySelector('.artist-page h1')?.textContent), 'from another artist', by);
    await run(() => document.querySelector('.artist-head .primary').click()); await until(() => document.querySelector('.chip') && document.querySelectorAll('.track').length > 5, 'a playlist from an artist');
    await run(() => document.querySelector('.track').focus()); await key('Enter'); await sleep(100); await run(() => [...document.querySelectorAll('.menu button')].find((b) => /^Go to /.test(b.textContent)).click()); await until(() => document.querySelector('.artist-page h1'), 'from the menu of a song');
    await click('Your listening'); await until(() => document.querySelector('.legend button'), 'listening'); await run(() => document.querySelector('.legend button').click()); await until(() => document.querySelector('.artist-page'), 'from the chart');
    await run(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true }))); await run(() => { const i = document.querySelector('.palette input'); i.value = 'artist 7'; i.dispatchEvent(new Event('input')); }); await until(() => document.querySelector('.palette .result b')?.textContent === 'Artist 7', 'search'); await key('Enter'); await until(() => document.querySelector('.artist-page h1')?.textContent === 'Artist 7', 'from search');
    await run(() => dispatchEvent(new MouseEvent('mouseup', { button: 3 }))); await until(() => document.querySelector('.artist-page h1') && document.querySelector('.artist-page h1').textContent !== 'Artist 7', 'the back button of a mouse');
    await click('Make a playlist'); await click('More'); await sleep(100); await click('Start over');
  });
  await check('nothing moves for people who asked for less motion, and no page is wider than its window', async () => {
    const bands = () => run(() => document.getAnimations().filter((a) => a.animationName === 'drift').length);
    await click('Home'); await until(() => document.querySelector('.person'), 'home'); assert.equal(await bands(), 5); await lessMotion(async () => {
      await sleep(800); assert.deepEqual(await run(() => document.getAnimations().map((a) => [a.animationName || a.transitionProperty, a.effect.target.className || a.effect.target.id])), []);
      assert.deepEqual(await run(async () => { const m = document.getElementById('main'), at = []; for (const y of [100, 1e6, 0]) { m.scrollTop = y; await new Promise((r) => setTimeout(r, 100)); at.push(Math.abs(parseFloat(getComputedStyle(m).backgroundPositionY) + Math.min(m.scrollTop, m.querySelector('.backdrop').offsetHeight)) < 1); } return at; }), [true, true, true], 'the colour beside the header still goes along with the page');
    });
    const size = window.getSize(), widest = [], looked = await run(async () => { const { online } = await import('/src/ui/state.js'), on = online.on(); await online.set(false); return on; }); // with lookups off there is one button more
    try {
      for (const width of [744, 760, 1060, 1500]) {
        // The window is some pixels wider inside than asked for, so the smallest page is set directly.
        if (width === 744) await page.debugger.sendCommand('Emulation.setDeviceMetricsOverride', { width, height: 560, deviceScaleFactor: 1, mobile: false }); else { await page.debugger.sendCommand('Emulation.clearDeviceMetricsOverride'); window.setSize(width, 640); }
        await sleep(150);
        for (const view of [['home'], ['genres'], ['artist', 'artist3'], ['make'], ['listening']]) { await run(async (v) => { await (await import('/src/ui/route.js')).go(...v); }, view); await sleep(60); if (view[0] === 'listening') await until(() => document.querySelector('.listening-head'), 'the whole page'); widest.push(await run(() => document.querySelector('.listening-head')?.innerText.includes('Show covers') || false)); assert.ok(await run(() => { const m = document.getElementById('main'); return m.scrollWidth <= m.clientWidth && document.documentElement.scrollWidth <= innerWidth; }), view[0] + ' at ' + width); }
      }
      assert.equal(widest.filter(Boolean).length, 4, 'seen with its extra button');
    } finally { await page.debugger.sendCommand('Emulation.clearDeviceMetricsOverride'); window.setSize(...size); if (looked) await run(async () => { await (await import('/src/ui/state.js')).online.set(true); }); await sleep(100); }
  });
  await check('changing the recipe rebuilds the playlist at once', async () => {
    await click('Make a playlist'); await until(() => document.querySelectorAll('.track').length === 25, 'full playlist'); await run(() => { const i = document.querySelector('.length input[type=number]'); i.value = 30; i.dispatchEvent(new Event('change')); }); await until(() => document.querySelectorAll('.track').length === 30, 'longer playlist');
  });
  await check('any length can be typed, and the list can be searched', async () => {
    const size = (n) => run((v) => { const i = document.querySelector('.length input[type=number]'); i.value = v; i.dispatchEvent(new Event('change')); }, n);
    await size(13); await until(() => document.querySelectorAll('.track').length === 13, 'typed length'); await size(30); await until(() => document.querySelectorAll('.track').length === 30, 'length again');
    const wanted = (await titles())[4]; await run((t) => { const f = document.querySelector('.find-song'); f.value = t; f.dispatchEvent(new Event('input')); }, wanted);
    const visible = await run(() => [...document.querySelectorAll('.track')].filter((r) => r.offsetParent).map((r) => r.querySelector('b').textContent)); assert.ok(visible.includes(wanted) && visible.length < 30); assert.equal((await titles()).length, 30, 'the playlist itself is untouched');
    await run(() => { const f = document.querySelector('.find-song'); f.value = ''; f.dispatchEvent(new Event('input')); });
  });
  await check('genres can be browsed, typed, exported and brought back', async () => {
    const open = async (name) => { await click('Artists and genres'); await until(() => document.querySelectorAll('.people .person').length > 5, 'artists'); await run((n) => [...document.querySelectorAll('.people.many .person')].find((p) => p.querySelector('b').textContent === n).click(), name); await until((n) => document.querySelector('.artist-page h1')?.textContent === n, 'artist', name); };
    const type = async (value) => { await run(() => { const b = [...document.querySelectorAll('.genre-line button')].at(-1); b.focus(); b.click(); }); await until(() => document.activeElement.getAttribute('aria-label') === 'Genres for Artist 3', 'field'); await run((v) => { document.activeElement.value = v; }, value); await key('Enter'); await until(() => !document.querySelector('.popover'), 'saved'); return run(() => [...document.querySelectorAll('.genre-line button')].map((b) => b.textContent)); };
    await open('Artist 3'); assert.deepEqual(await type('Shoegaze, dream pop, shoegaze'), ['Shoegaze', 'Dream pop', 'Edit genres'], 'typed on the page of the artist'); assert.ok(await run(() => document.activeElement.textContent === 'Edit genres'), 'the keyboard stays there');
    await click('Artists and genres'); await until(() => /Shoegaze/.test(document.querySelector('.genre-page')?.innerText) && /Jazz/.test(document.querySelector('.genre-page')?.innerText), 'both genres on the page');
    await run(() => { const f = document.querySelector('.list-tools input'); f.value = 'shoeg'; f.dispatchEvent(new Event('input')); }); assert.deepEqual(await run(() => [...document.querySelectorAll('.people.many .person b')].map((b) => b.textContent)), ['Artist 3'], 'found by genre');
    await click('Genre files and lookups'); await sleep(100); assert.deepEqual(await run(() => [...document.querySelectorAll('.menu button')].map((b) => b.textContent)), ['Look up missing genres', 'Import genres', 'Export genres']); await key('Escape');
    // Through the menu itself: what is saved, then taken away, comes back from the file.
    const file = await run(() => { const make = URL.createObjectURL; return new Promise((done) => { URL.createObjectURL = (blob) => { URL.createObjectURL = make; blob.text().then(done); return 'blob:none'; }; const click = HTMLAnchorElement.prototype.click; HTMLAnchorElement.prototype.click = function () { HTMLAnchorElement.prototype.click = click; }; document.querySelector('[aria-label="Genre files and lookups"]').click(); [...document.querySelectorAll('.menu button')].at(-1).click(); }); }); assert.match(file, /shoegaze/);
    await open('Artist 3'); assert.deepEqual(await type(''), ['Add a genre'], 'taken away'); await click('Artists and genres'); await until(() => document.querySelector('.list-tools'), 'genres');
    await run((text) => { const click = HTMLInputElement.prototype.click; HTMLInputElement.prototype.click = function () { if (this.type !== 'file') return click.call(this); HTMLInputElement.prototype.click = click; const data = new DataTransfer(); data.items.add(new File([text], 'My genres.json')); this.files = data.files; this.dispatchEvent(new Event('change')); }; document.querySelector('[aria-label="Genre files and lookups"]').click(); [...document.querySelectorAll('.menu button')].at(-2).click(); }, file);
    await until(() => /Added genres for \d+ artist/.test(document.getElementById('toasts').innerText) && /Shoegaze/.test(document.querySelector('.genre-page')?.innerText), 'brought back');
    await run(() => [...document.querySelectorAll('.genre-about h2 button, .genre-tags button')].find((b) => b.textContent === 'Shoegaze').click()); await until(() => document.querySelector('.genre-head h1')?.textContent === 'Shoegaze', 'genre page'); assert.deepEqual(await run(() => [...document.querySelectorAll('.people .person b')].map((b) => b.textContent)), ['Artist 3']);
    await run(() => document.querySelector('.genre-head .primary').click()); await until(() => document.querySelector('.name')?.value === 'shoegaze' && document.querySelectorAll('.track').length > 0, 'genre playlist'); assert.ok(await run(() => [...document.querySelectorAll('.track-main span')].every((s) => s.textContent === 'Artist 3')));
    await click('More'); await sleep(100); await click('Start over'); await until(() => document.querySelectorAll('.track').length === 25, 'favorites again'); await run(() => { const i = document.querySelector('.length input[type=number]'); i.value = 30; i.dispatchEvent(new Event('change')); }); await until(() => document.querySelectorAll('.track').length === 30, 'back to 30');
  });
  await check('keyboard: lock, move, remove, undo', async () => {
    window.focus(); page.focus(); await run(() => document.querySelector('.track').focus()); const before = await titles();
    await key('L'); assert.ok(await run(() => document.querySelector('.track').classList.contains('locked')));
    await click('Different songs'); await until(() => !document.querySelector('.loading'), 'shuffle'); await sleep(200); assert.equal((await titles())[0], before[0], 'a locked song stays');
    const now = await titles(); await run(() => document.querySelector('.track').focus());
    await key('Down', ['alt']); assert.deepEqual((await titles()).slice(0, 2), [now[1], now[0]]);
    await key('Delete'); assert.deepEqual(await titles(), now.slice(1));
    await key('Z', ['control']); assert.deepEqual((await titles()).slice(0, 2), [now[1], now[0]]);
    const at = () => run(() => document.activeElement.querySelector?.('.track-main b')?.textContent); assert.equal(await at(), now[0], 'the keyboard stands on the song that came back');
    await key('Down'); await key('Down'); const third = await at(); await key('Delete'); assert.notEqual(await at(), third); await key('Z', ['control']); assert.equal(await at(), third, 'further down as well');
    const why = () => run(() => document.activeElement.querySelector('.track-why').textContent), before3 = await why(); await key('Down', ['alt']); assert.equal(await why(), 'Stays here when the songs change', 'a lock that comes by itself is said');
    await key('Z', ['control']); assert.deepEqual([await at(), await why()], [third, before3]);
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
  await check('Home is the same after opening again, and what is pressed while the history is being read still works', async () => {
    const before = await keys(), seen = () => run(() => [...document.querySelectorAll('.today h2, .tile b, .person b')].map((n) => n.textContent)); await click('Home'); await until(() => document.querySelector('.today h2') && document.querySelector('.tile b'), 'Home'); const home = await seen(); await sleep(200);
    await run(() => { window.old = true; }); page.reload(); await within(400, () => !window.old && [...document.querySelectorAll('.nav')].some((b) => b.title === 'Make a playlist') && document.querySelector('.home'), 'the page, opened again'); await click('Make a playlist'); await within(400, () => document.querySelectorAll('.track').length, 'the last playlist'); assert.deepEqual(await keys(), before);
    await click('Home'); await until(() => document.querySelector('.tile b'), 'Home again'); assert.deepEqual(await seen(), home);
    // Genres that arrive change nothing on the Home someone looks at, and a start shows the choice from last time.
    const genres = (list) => run(async (all) => { const { ask } = await import('/src/ui/state.js'), was = (await ask('artists')).map((a) => [a.name, a.genres]); for (const [artist, names] of all || was.map(([n], i) => [n, i % 2 ? ['zydeco'] : ['fado']])) await ask('setGenres', { artist, list: names }); await (await import('/src/ui/route.js')).refresh(); return was; }, list);
    const was = await genres(); await until(() => document.querySelector('.tile b'), 'Home drawn again'); assert.deepEqual(await seen(), home, 'nothing changes in sight'); await run(() => { window.old = true; }); page.reload(); await within(400, () => !window.old && document.querySelector('.tile b'), 'opened once more'); await sleep(1500); assert.deepEqual(await seen(), home, 'the next start too');
    await click('Make a playlist'); await click('Home'); await until(() => document.querySelector('.tile b'), 'a new visit'); assert.ok((await seen()).some((name) => /zydeco|fado/i.test(name)), 'a new visit may choose anew'); await genres(was); await click('Make a playlist'); await until(() => document.querySelector('.track'), 'the playlist');
    await click('Different songs');
    await until((old) => { const now = [...document.querySelectorAll('.track')].map((r) => r.dataset.key); return now.length === old.length && now.join() !== old.join(); }, 'other songs', before);
  });
  await check('an import can be undone', async () => {
    const before = await run(async () => (await import('/src/ui/state.js')).state.summary.plays);
    await drop('StreamingHistory_music_1.json', JSON.stringify([{ endTime: '2024-02-02 10:00', artistName: 'Constructor', trackName: '__proto__', msPlayed: 200000 }, { endTime: '2024-02-03 10:00', artistName: '__proto__', trackName: 'Constructor', msPlayed: 200000 }])); await until(() => /Added 2 plays/.test(document.getElementById('toasts').innerText), 'odd names');
    await reload(); await until(() => document.querySelector('.person'), 'opens again after odd names');
    for (const [name, key] of [['Constructor', 'constructor'], ['__proto__', 'proto']]) { await run(async (k) => { await (await import('/src/ui/route.js')).go('artist', k); }, key); await until((n) => document.querySelector('.artist-page h1')?.textContent === n, name, name); }
    assert.equal(await run(async () => (await import('/src/ui/state.js')).state.summary.plays), before + 2);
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
    // A second "Less like this" keeps the song out, can be undone as pressed, and is listed in Settings with a way back.
    const thumb = async (name) => { await menuOf(1); await click(name); await sleep(150); return run(() => document.getElementById('toasts').innerText); }, less = 'Less like this';
    const kept = () => run(async () => (await (await import('/src/ui/state.js')).ask('takeBack', { key: 'nobody' })).songs.map((t) => t.name));
    assert.match(await thumb(less), /come up less/); assert.deepEqual(await kept(), []); assert.match(await thumb(less), /“\w+ \d” stays out of new playlists from now on\./); assert.equal((await kept()).length, 1);
    await click('Undo'); await sleep(150); assert.deepEqual(await kept(), [], 'that press only'); assert.match(await thumb(less), /stays out/, 'the first one still counts'); assert.doesNotMatch(await thumb('More like this'), /stays out/); assert.deepEqual(await kept(), []); await thumb(less);
    await click('Remove here too'); await sleep(100); assert.equal((await titles()).length, 3); await click('Undo'); await sleep(100); assert.equal((await titles()).length, 4);
    await run(() => { const post = Worker.prototype.postMessage; Worker.prototype.postMessage = function (m) { if (m.action === 'feedback') this.onmessage({ data: { id: m.id, error: 'full' } }); else post.call(this, m); }; window.postAgain = () => { Worker.prototype.postMessage = post; }; });
    try { assert.match(await thumb(less), /could not be saved/); } finally { await run(() => window.postAgain()); }
    await click('Settings'); const row = () => run(() => [...document.querySelectorAll('[data-name=taste] li')].map((li) => li.innerText.replace(/\s+/g, ' ').trim()));
    await until(() => document.querySelector('[data-name=taste] li'), 'the song in Settings'); assert.match((await row()).join(), /^\w+ \d by Singer \d Bring back$/); await click('Bring back'); await sleep(200); assert.deepEqual([await row(), await kept()], [[], []]);
    for (const name of ['First', 'Second']) { await run((n) => [...document.querySelectorAll('.shelf-item')].find((b) => b.textContent.includes(n)).click(), name); await sleep(100); await click('More'); await sleep(100); await click('Delete playlist'); await sleep(200); }
  });
  await check('answers stand in one order: exact ones of theirs, exact and well known, close ones of theirs, the rest', async () => {
    const first = (query, own, found) => run(async (q, mine, others) => {
      const { inOrder } = await import('/src/ui/answers.js'), item = ([title, detail, mark]) => ({ title, detail, [mark]: true });
      return inOrder(q, ['', mine.map(item)], ['All music', others.map(item)]).flatMap(([, list]) => list.map((x) => x.title + ', ' + x.detail));
    }, query, own, found);
    const strangers = [['Bohemian Rapsody', 'Someone'], ['Bohemian Rapsody', 'Another']];
    assert.equal((await first('bohemian rapsody', [['Bohemian Rhapsody', 'Queen', 'near']], strangers))[0], 'Bohemian Rhapsody, Queen');
    assert.equal((await first('jolene', [['Jolee Gordon', 'Artist', 'near']], [['Jolene', 'Dolly Parton', 'famous'], ['Jolene', 'Someone']]))[0], 'Jolene, Dolly Parton', 'known, and spelled like that');
    assert.equal((await first('jolene', [['Jolee Gordon', 'Artist', 'near']], [['Jolene', 'Someone'], ['Joleen', 'Dolly Parton', 'famous']]))[0], 'Jolee Gordon, Artist', 'neither is enough alone');
    assert.equal((await first('running up that hill', [['Running Up That Hill (A Deal With God)', 'Kate Bush']], [['Running Up That Hill', 'Placebo', 'famous']]))[0], 'Running Up That Hill (A Deal With God), Kate Bush');
    assert.deepEqual(await first('bjork', [['Björk', 'Artist'], ['Bjorn', 'Artist', 'near']], [['Bjork', 'Someone']]), ['Björk, Artist', 'Bjorn, Artist', 'Bjork, Someone']);
    const like = (query, ...found) => run(async (q, list) => (await import('/src/ui/answers.js')).resembling(q, list.map(([title, artist]) => ({ title, artist }))).length, query, found);
    assert.equal(await like('zzqx vlorp', ['ZZX', 'Lind'], ['L’épée du dôme', 'Z-zx'], ['Witchgasmବାୟୋ', 'zz.3.x']), 0, 'nothing like it');
    assert.deepEqual([await like('bohemian rapsodie', ['Bohemian Rhapsody', 'Queen']), await like('utada hikaru', ['初恋', '宇多田ヒカル']), await like('初恋', ['First Love', 'Someone'])], [1, 1, 1], 'a slip, and names in another alphabet');
  });
  await check('Enter never takes what has just moved: it waits for answers on their way, or keeps what is marked', async () => {
    const search = (query, found) => run(async (q, list) => {
      const { catalog } = await import('/src/ui/state.js'), { openSearch } = await import('/src/ui/search.js'); globalThis.took = null;
      globalThis.own ??= { source: catalog.source, search: catalog.search }; catalog.source = () => 'free';
      catalog.search = () => new Promise((r) => setTimeout(() => r(list.map(([title, artist, famous]) => ({ key: title, title, artist, famous }))), 500));
      openSearch({ songsOnly: true, pick: (t) => { globalThis.took = t.title; }, query: q });
    }, query, found), took = () => run(() => globalThis.took), marked = () => run(() => document.querySelector('.palette [aria-selected=true] b')?.textContent), names = () => run(() => [...document.querySelectorAll('.palette .result b')].map((b) => b.textContent));
    await search('sonng 3', [['Sonng 3', 'Known', true]]); await until(() => document.querySelector('.palette .result b'), 'close ones'); await key('Enter'); await sleep(150); assert.equal(await took(), null, 'not a guess while better may come');
    await until(() => globalThis.took, 'the answer'); assert.equal(await took(), 'Sonng 3');
    await search('song 3', [['Song 3', 'Stranger', true]]); await until(() => document.querySelector('.palette [aria-selected=true] b'), 'theirs'); await key('Down'); const before = await marked(); await until(() => /Stranger/.test(document.querySelector('.palette').innerText), 'the rest'); assert.equal(await marked(), before, 'stays marked');
    // The arrow keys go around the list, in the search and in the field on Make a playlist. What is marked is also what a screen reader hears.
    const around = async (field, count) => {
      const at = () => run((f) => { const i = document.querySelector(f), all = [...document.querySelectorAll('#' + i.getAttribute('aria-controls') + ' .result:not(.hint)')]; return [all.findIndex((r) => r.getAttribute('aria-selected') === 'true'), all.findIndex((r) => r.id === i.getAttribute('aria-activedescendant')), all.length, document.activeElement === i]; }, field);
      const [from, , length] = await at(); assert.ok(length > 2, field); assert.equal(from, count);
      for (const [press, to] of [['Up', from < 0 ? length - 1 : (from - 1 + length) % length], ['Down', from < 0 ? 0 : from], ['Down', from < 0 ? 1 : (from + 1) % length]]) { await key(press); assert.deepEqual(await at(), [to, to, length, true], field + ' ' + press); }
    };
    await run(() => { const i = document.querySelector('.palette input'); i.value = 'song 1'; i.dispatchEvent(new Event('input')); }); await until(() => /Stranger/.test(document.querySelector('.palette').innerText) && /^Song 1/.test(document.querySelector('.palette .result b').textContent), 'songs'); await around('.palette input', 0);
    await key('Escape'); await until(() => !document.querySelector('.palette'), 'closed'); await run(async () => { Object.assign((await import('/src/ui/state.js')).catalog, globalThis.own); });
    await click('Make a playlist'); await until(() => document.querySelector('.start input'), 'the field'); await run(() => { const i = document.querySelector('.start input'); i.focus(); i.value = 'song 1'; i.dispatchEvent(new Event('input')); }); await until(() => /^Song 1/.test(document.querySelector('.results .result b')?.textContent), 'its songs'); await around('.start input', 0);
    await key('Escape'); assert.ok(await run(() => document.querySelector('.results').hidden && document.querySelector('.start input').getAttribute('aria-expanded') === 'false'), 'Escape closes only the list');
    await run(() => { const i = document.querySelector('.start input'); i.value = ''; i.dispatchEvent(new Event('input')); }); await until(() => !document.querySelector('.results').hidden && document.querySelectorAll('.results .result').length > 4, 'suggestions'); await around('.start input', -1); await key('Escape');
  });
  await check('the listening page, its time menu, chart and self test work', async () => {
    await click('Your listening'); await until(() => /You listened/.test(document.querySelector('.sentence')?.innerText || ''), 'overview');
    await run(() => document.querySelector('.strata-handle').focus()); for (let i = 0; i < 4; i++) await key('Right'); await until(() => document.querySelector('.when select').value !== '', 'period'); await key('Escape'); await until(() => document.querySelector('.when select').value === '', 'everything');
    const hours = () => run(() => document.querySelector('.sentence b').textContent), all = await hours(); assert.equal(await run(() => document.querySelectorAll('.rank li').length), 12, 'a full list of songs'); assert.ok(await run(() => document.querySelectorAll('.stats .person').length >= 8 && !document.querySelector('.rank .face')), 'artists as people, not as a second list');
    const time = (text) => run((t) => { const s = document.querySelector('.when select'); s.focus(); s.value = [...s.options].find((o) => o.textContent === t).value; s.dispatchEvent(new Event('change')); }, text);
    await time('Last 4 weeks'); await until((before) => document.querySelector('.sentence b').textContent !== before, 'less time', all); assert.ok(await run(() => document.activeElement === document.querySelector('.when select') && document.querySelector('.strata').classList.contains('has-period')), 'the menu keeps focus and the chart follows'); await time('All time'); await until((before) => document.querySelector('.sentence b').textContent === before, 'all of it', all);
    const result = () => /played again within four weeks|few months/.test(document.querySelector('.check')?.innerText || '');
    await run(() => document.querySelector('.check').scrollIntoView()); await until(() => /Run the test/.test(document.querySelector('.check').innerText), 'an offer'); await sleep(300); assert.equal(await run(result), false, 'nothing runs by itself');
    await click('Run the test'); await until(result, 'the self test');
    await click('Home'); await until(() => !document.querySelector('.check'), 'another page'); await click('Your listening'); await until(result, 'the last result, at once'); assert.ok(await run(() => !/Run the test|Test again/.test(document.querySelector('.check').innerText)), 'nothing to run again without new plays');
    assert.deepEqual(await run(async () => {
      const { ask } = await import('/src/ui/state.js'), old = async () => (await ask('backtest', {})).old, plays = [{ endTime: '2025-01-01 10:00', artistName: 'New', trackName: 'One more', msPlayed: 200000 }];
      await ask('import', { files: [new File([JSON.stringify(plays)], 'StreamingHistory_music_9.json')] });
      const after = await old(); await ask('undoImport'); return [after, await old()];
    }), [true, false], 'an import makes it old, taking that back does not');
  });
  await check('a playlist can be made from one time, and opened up again', async () => {
    await click('Your listening'); await until(() => document.querySelector('.when select') && document.querySelector('.rank li'), 'listening'); await run(() => { const s = document.querySelector('.when select'); s.value = '0'; s.dispatchEvent(new Event('change')); }); await click('Make a playlist from this');
    await until(() => document.querySelector('.chip') && document.querySelectorAll('.track').length > 5, 'playlist'); assert.equal(await run(() => document.querySelector('.name').value), await run(() => document.querySelector('.chip').textContent));
    await run(() => document.querySelector('.chip button').click()); await until(() => !document.querySelector('.chip') && document.querySelector('.name').value === 'Favorites', 'all time again');
    await run(() => document.querySelector('[data-name=options]').click()); await until(() => !!document.querySelector('.options [data-name=period]'), 'time in options'); await run(() => { const s = document.querySelector('.options [data-name=period]'); s.value = '0'; s.dispatchEvent(new Event('change')); }); await until(() => document.querySelector('.chip'), 'chosen in options'); await run(() => document.querySelector('.popover')?.hidePopover()); await run(() => document.querySelector('.chip button').click()); await until(() => !document.querySelector('.chip'), 'cleared');
  });
  await check('offline means offline: nothing was looked up', async () => {
    const urls = await run(() => performance.getEntriesByType('resource').map((r) => r.name)); assert.ok(!urls.some((u) => /\/api\/(similar|genres|artwork|artist-photo|spotify-uri)/.test(u) || !u.startsWith('http://127.0.0.1:8791/')), urls.filter((u) => /api/.test(u)).join());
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
    await click('Finish saving'); await within(160, () => /earlier try/.test(document.querySelector('dialog')?.innerText || ''), 'where it went'); /* the app itself waits 4.5 seconds before it looks again */ assert.equal(spotify.playlists.length, 0); assert.ok(spotify.items.half.length);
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
  }, { bare: true });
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
  }, { bare: true });
  await check('YouTube details older than 30 days are gone after a start; the choice stays', async () => {
    const match = (write) => run(async (at) => { const { ask } = await import('/src/ui/state.js'), song = { artist: 'Artist 7', title: 'Song 7' }, m = await ask('match', song); if (at) await ask('saveMatch', { ...song, match: { ...m, at } }); return m; }, write);
    const { id: video, title } = await match(Date.now() - 31 * 86400000); assert.equal(title, 'Song 7'); await reload(); await until(() => document.querySelector('.shelf-item'), 'opened'); await sleep(300);
    assert.deepEqual(Object.keys(await match()).sort(), ['at', 'chosen', 'id', 'other', 'score']); await run(() => [...document.querySelectorAll('.shelf-item')].find((b) => /Tube/.test(b.textContent)).click()); await sleep(150);
    await click('YouTube'); await until(() => /Song 7/.test([...document.querySelectorAll('.match > :nth-child(2)')].map((x) => x.innerText).join()), 'asked for again'); assert.equal((await match()).id, video); await click('Close');
    await click('More'); await sleep(100); await click('Delete playlist'); await sleep(200); await run(() => [...document.querySelectorAll('.shelf-item')].find((b) => /Artist 3/.test(b.textContent)).click()); await sleep(150);
  }, { bare: true });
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
    await until(async () => !(await (await import('/src/ui/state.js')).spotify.accounts()).length, 'nothing is left to sign in with');
    await sleep(200); assert.equal(await sentAs(), '', 'no account name stays in a kept playlist');
    // The same from the menu in the title bar.
    await signIn('code=x'); await until(() => /Test Listener/.test(document.querySelector('.account').innerText), 'connected for the menu');
    await run(async () => { const { state, persist } = await import('/src/ui/state.js'), p = state.playlists[0]; p.sent = { spotify: { print: '["tester","x",false,[]]', id: 'z', complete: true } }; await persist(p); }); assert.match(await sentAs(), /print/);
    await run(() => document.querySelector('.account').click()); await until(() => document.querySelector('.menu'), 'account menu'); await click('Disconnect Spotify'); await until(() => /Not connected/.test(document.querySelector('.account').innerText), 'disconnected from the menu');
    for (let i = 0; i < 40 && await sentAs(); i++) await sleep(50);
    assert.equal(await sentAs(), '', 'nor after leaving from the menu');
    await signIn('code=x'); await until(() => /Test Listener/.test(document.querySelector('.account').innerText), 'connected again'); await run(() => [...document.querySelectorAll('.shelf-item')].find((b) => /Artist 3/.test(b.textContent)).click()); await sleep(200);
  }, { bare: true });
  await check('once connected, all of Spotify can be searched, and only its own covers are shown', async () => {
    await run(() => localStorage.removeItem('studio-online')); await click('More'); await sleep(100); await click('Add a song');
    await run(() => { const i = document.querySelector('.palette input'); i.value = 'far away'; i.dispatchEvent(new Event('input')); }); await until(() => /On Spotify[^]*Far Away/.test(document.querySelector('.palette').innerText), 'Spotify results'); await key('Enter');
    await until(() => [...document.querySelectorAll('.track-main b')].at(-1).textContent === 'Far Away', 'added'); assert.equal(await run(async () => (await (await import('/src/ui/state.js')).spotify.search('x'))[0].cover), 'https://i.scdn.co/image/cover');
    await run(() => localStorage.setItem('studio-online', 'off')); await key('Z', ['control']); assert.ok(!(await titles()).includes('Far Away'));
    assert.equal(await run(async () => (await import('/src/ui/state.js')).catalog.source()), null, 'offline stays offline');
  }, { bare: true });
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
    slowCard = 2500; await click('Turn on lookups');
    await within(200, () => document.querySelectorAll('.sleeve img').length === 1, 'cover'); slowCard = 0; // the slow card alone takes 2.5 s
    assert.ok(await run(() => performance.getEntriesByType('resource').some((r) => r.responseStatus === 503 && /artwork/.test(r.name))), 'a cover still under way is asked for again, and is not taken for none');
    assert.ok(await run(() => [...document.querySelectorAll('img')].every((i) => i.naturalWidth === i.naturalHeight)), 'and the answer "not yet" is never shown'); await until(() => atOnce.asked > 5, 'covers in the list');
    assert.equal(await run(() => atOnce.quick), 4, 'four covers at a time, so searching always finds a free line'); assert.match(await run(() => document.querySelector('.studio').style.getPropertyValue('--tone')), /^rgb/, 'the page takes the colour of the cover'); assert.ok((await run(() => document.querySelector('.sleeve-face').title)).startsWith(second + ' by ')); assert.match(await run(() => document.querySelector('.sleeve-face').href), /^https:\/\/open\.spotify\.com\//, 'the cover leads to the song'); assert.ok(lookups.some((u) => u.includes('/oembed')));
    assert.ok(!(await run(() => [...document.querySelectorAll('button')].some((b) => b.textContent === 'Show covers'))), 'the offer is gone');
    await run(async () => (await import('/src/ui/state.js')).online.set(false)); await click('Different songs'); await until(() => !document.querySelector('.sleeve img'), 'no covers when offline');
  });
  await check('a cover that stays under way is still looked for at the connected Spotify, but not in the slow archive', async () => {
    slowCard = 6000;
    try {
      const [found, archive] = await run(async () => {
        const { online, catalog } = await import('/src/ui/state.js'), { coverOf } = await import('/src/ui/covers.js'), was = online.on(), { cover } = catalog, now = Date.now;
        const image = document.createElement('canvas'); image.width = image.height = 8; image.getContext('2d').fillRect(0, 0, 8, 8);
        await online.answer(true); catalog.cover = async () => image.toDataURL();
        setTimeout(() => { Date.now = () => now() + 60000; }, 300); // as if it had been waited for long enough
        try { return [(await coverOf({ key: 'late', artist: 'Late Artist', title: 'Late Song' }))?.naturalWidth, performance.getEntriesByType('resource').some((r) => /from=archive/.test(r.name) && /Late/.test(r.name))]; }
        finally { Date.now = now; catalog.cover = cover; await online.set(was); }
      });
      assert.deepEqual([found, archive], [8, false]);
    } finally { slowCard = 0; }
  });
  await check('artists show a credited photo, or a whole cover without one, and each is asked for once', async () => {
    await run(async () => {
      const real = window.fetch; window.photoAsked = [];
      window.fetch = (url, ...rest) => { const u = new URL(url, location.href); if (u.pathname !== '/api/artist-photo') return real(url, ...rest); const name = u.searchParams.get('artist'); window.photoAsked.push(name); if (name === 'Artist 6') return Promise.resolve(Response.json({ image: '/api/artwork?artist=Artist+6&title=Song+6', page: 'https://open.spotify.com/artist/six', source: 'spotify' })); if (name !== 'Artist 5') return Promise.resolve(new Response('', { status: 404 })); return Promise.resolve(Response.json({ image: '/api/artwork?artist=Artist+5&title=Song+5', author: 'Jo Doe', licence: 'CC BY 4.0', licenceUrl: 'https://creativecommons.org/licenses/by/4.0/', page: 'https://commons.wikimedia.org/wiki/File:X.jpg', source: 'commons' })); };
      await (await import('/src/ui/state.js')).online.answer(true);
    });
    await click('Artists and genres'); await until(() => document.querySelector('.people.many .person'), 'artists'); await run(() => { document.getElementById('main').scrollTop = 1e6; }); await within(400, () => { const faces = [...document.querySelectorAll('.people.many .person')].map((p) => [p.querySelector('b').textContent, p.querySelector('.face').className]).filter(([n]) => /^Artist/.test(n)); return faces.length === 10 && faces.every(([n, c]) => c === (n === 'Artist 5' ? 'face photo filled' : n === 'Artist 6' ? 'face photo whole filled' : 'face cover filled')); }, 'two photos, eight covers');
    // The picture that was pressed is seen going to the head of the page, above it and out of the way of clicks.
    const opened = (name) => run(async (n) => {
      const seen = []; const watch = new MutationObserver((all) => { for (const { addedNodes } of all) for (const f of addedNodes) if (f.matches?.('.flying')) { const a = f.getAnimations()[0]; seen.push([a.effect.getTiming().duration, getComputedStyle(f).pointerEvents, getComputedStyle(f).position, !!document.querySelector('.portrait .face img')]); } });
      watch.observe(document.body, { childList: true }); [...document.querySelectorAll('.people.many .person')].find((p) => p.querySelector('b').textContent === n).click();
      await new Promise((r) => setTimeout(r, 700)); watch.disconnect(); return [document.querySelector('.artist-page h1').textContent, seen, document.querySelectorAll('.flying').length];
    }, name), backTo = async () => { await click('Back (Alt Left)'); await until(() => document.querySelector('.people.many .face.photo img'), 'the artists again'); };
    assert.deepEqual(await opened('Artist 5'), ['Artist 5', [[240, 'none', 'fixed', true]], 0]); await backTo(); await lessMotion(async () => { await sleep(300); assert.deepEqual(await opened('Artist 5'), ['Artist 5', [], 0]); }); await backTo();
    assert.deepEqual(await run(async () => { // after a while a place shows its sign, and what comes later takes its place softly
      const { whenSeen, place, loadImage } = await import('/src/ui/covers.js'), clock = window.setTimeout, box = document.createElement('span'), sleep = (ms) => new Promise((r) => clock(r, ms)); box.className = 'art waiting'; const sign = () => getComputedStyle(box, '::after').content !== 'none', image = await loadImage('/assets/icon.svg');
      try { window.setTimeout = (f, ms, ...rest) => clock(f, ms === 4000 ? 300 : ms, ...rest); box.style.cssText = 'position: fixed; top: 80px; left: 300px; width: 40px; height: 40px'; document.getElementById('main').prepend(box); whenSeen(box, () => {}); /* in sight, however far a long page is scrolled */ await sleep(100); const at = [sign()]; await sleep(400); at.push(sign()); place(box, image); await sleep(100); /* pictures are gathered for a moment, to come in together */ return [...at, sign(), image.getAnimations().length]; } finally { window.setTimeout = clock; box.remove(); }
    }), [false, true, false, 1]);
    await run(async () => { await (await import('/src/ui/route.js')).go('artist', 'artist6'); }); await until(() => document.querySelector('.portrait a img'), 'the picture leads to Spotify'); assert.deepEqual(await run(() => [document.querySelector('.portrait a').href, document.querySelector('.credit').textContent]), ['https://open.spotify.com/artist/six', 'Picture from Spotify.']);
    await click('Artists and genres'); await until(() => document.querySelector('.people.many .person'), 'artists again');
    await run(() => [...document.querySelectorAll('.people.many .person')].find((p) => /Artist 5/.test(p.textContent)).click()); await until(() => /Photo by Jo Doe, CC BY 4.0, from Wikimedia Commons, cropped/.test(document.querySelector('.credit')?.textContent), 'credit'); assert.equal(await run(() => document.querySelector('.credit a').href), 'https://commons.wikimedia.org/wiki/File:X.jpg');
    await click('Home'); await sleep(800); const asked = await run(() => window.photoAsked);
    await click('Settings'); // a page without pictures: on Home this would measure how long its own covers take, which go first
    assert.deepEqual(await run(async () => { // their photo cannot be had at first, and is found when another place asks later
      const { face } = await import('/src/ui/face.js'), stubbed = window.fetch, clock = window.setTimeout, main = document.getElementById('main');
      const who = { key: 'late', name: 'Late', best: { key: 'late', artist: 'Late', title: 'Late song' } }, sleep = (ms) => new Promise((r) => clock(r, ms)), look = () => boxes.map((b) => b.classList.contains('photo'));
      let ready = false, refused = 0; const settle = async (enough) => { for (let i = 0; i < 80 && !enough(); i++) await sleep(50); await sleep(100); return look(); }, boxes = [face(who, { size: '40px' }), face(who, { size: '40px' }), face(who, { size: '40px' })];
      window.fetch = (url, ...rest) => (!String(url).startsWith('/api/artist-photo') ? stubbed(url, ...rest) : Promise.resolve(ready ? Response.json({ image: '/api/artwork?artist=Artist+5&title=Song+5', source: 'commons' }) : (refused++, new Response('', { status: 503 }))));
      window.setTimeout = (f, ms, ...rest) => clock(f, [5000, 20000, 300000].includes(ms) ? 20 : ms, ...rest);
      try {
        main.prepend(boxes[0], boxes[1]); const before = await settle(() => refused === 3); boxes[1].remove();
        ready = true; main.prepend(boxes[2]); const after = await settle(() => look()[0] && look()[2]);
        main.prepend(boxes[1]); return [before, after, await settle(() => look()[1])];
      } finally { window.fetch = stubbed; window.setTimeout = clock; boxes.forEach((b) => b.remove()); }
    }), [[false, false, false], [true, false, true], [true, true, true]], 'one artist, one picture, also where it was a cover or comes back');
    assert.deepEqual(await run(async () => { // big places take the cover of an album first, and any cover rather than none. The service here is a stand-in
      const { leadingCover, mosaics, playlistArt } = await import('/src/ui/covers.js'), { online } = await import('/src/ui/state.js'), Real = window.Image, asked = [], main = document.getElementById('main'), result = [online.on()];
      window.Image = function () {
        const image = new Real(), src = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src');
        Object.defineProperty(image, 'src', { get() { return src.get.call(this); }, set(address) { const q = new URL(address, location.href).searchParams, title = q.get('title') || '', best = q.get('best') === '1'; asked.push(title + (best ? '*' : '')); src.set.call(this, best && /^Poor/.test(title) ? '/no-such-picture' : '/assets/icon.svg?' + title); } });
        return image;
      };
      const list = (...titles) => titles.map((title) => ({ key: title, title, artist: 'Standin' })), here = () => true, take = () => asked.splice(0).join(), lead = async (tracks, options) => (await leadingCover(tracks, here, options)).track.title + ': ' + take();
      try {
        const mixed = list('Poor 1', 'Good 1', 'Good 2'), poor = list('Poor 2', 'Poor 3');
        result.push(await lead(mixed, {}), await lead(mixed, { best: true }), await lead(mixed, {}), await lead(poor, { best: true }), await lead(list('Good 3', 'Good 4'), { best: true }));
        const [tile] = mosaics([list('Poor 4', 'Good 5')]), small = playlistArt(list('Poor 5', 'Good 6')); main.prepend(tile, small);
        for (let i = 0; i < 60 && (asked.length < 4 || !small.querySelector('img')); i++) await new Promise((r) => setTimeout(r, 50));
        result.push(decodeURIComponent(tile.firstElementChild.querySelector('img').src.split('?')[1]), decodeURIComponent(small.querySelector('img').src.split('?')[1]), asked.includes('Poor 5*')); tile.remove(); small.remove(); return result;
      } finally { window.Image = Real; }
    }), [true, 'Poor 1: Poor 1', 'Good 1: Poor 1*,Good 1*', 'Good 1: Good 1', 'Poor 2: Poor 2*,Poor 3*,Poor 2', 'Good 3: Good 3*', 'Good 5', 'Poor 5', false]);
    await click('Home'); await until(() => document.querySelector('.person'), 'Home');
 assert.equal(new Set(asked).size, asked.length, 'nobody is asked for twice');
    await run(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true })); const i = document.querySelector('.palette input'); i.value = 'artist 5'; i.dispatchEvent(new Event('input')); }); await until(() => document.querySelector('.palette .result .face.photo img'), 'their picture in search'); await key('Escape');
    await run(async () => (await import('/src/ui/state.js')).online.set(false)); await until(() => document.querySelector('.person') && !document.querySelector('main img'), 'no pictures once offline'); await click('Make a playlist'); await until(() => document.querySelector('.track') && !document.querySelector('.loading'), 'the playlist again');
  });
  await check('covers repeat on Home only where a place would be plain, and genre rows are full at every width', async () => {
    await run(async () => {
      const { ask, online } = await import('/src/ui/state.js'), names = ['Shoegaze', 'Jazz', 'Soul'];
      for (let i = 0; i < 10; i++) await ask('setGenres', { artist: 'Artist ' + i, list: i < 7 ? ['shoegaze', 'jazz'] : i === 9 ? ['soul'] : ['jazz', 'shoegaze'] });
      window.twice = (box) => {
        const seen = [...box.querySelectorAll('img')].map((image) => { const c = document.createElement('canvas').getContext('2d'); c.drawImage(image, 0, 0, 1, 1); return c.getImageData(0, 0, 1, 1).data.join(); });
        return [seen.length, seen.length - new Set(seen).size];
      };
      await online.answer(true);
    });
    // The bad order, made on purpose: small places have the covers before the slow big ones, the archive never answers, and neither does the search for albums. On Settings, where nothing else asks for covers.
    await click('Settings'); await until(() => document.querySelector('main h1')?.textContent === 'Settings', 'Settings');
    assert.deepEqual(await run(async () => {
      const { mosaics } = await import('/src/ui/covers.js'), Real = window.Image, clock = window.setTimeout, main = document.getElementById('main'), held = [], known = new Set(), color = document.createElement('canvas').getContext('2d'); color.canvas.width = color.canvas.height = 8;
      const drawn = (look) => { color.fillStyle = look; color.fillRect(0, 0, 8, 8); return color.canvas.toDataURL(); };
      window.setTimeout = (task, ms, ...rest) => clock(task, ms === 4000 ? 40 : ms, ...rest); // small places wait for big ones no longer than this
      window.Image = function () {
        const image = new Real(), src = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src');
        Object.defineProperty(image, 'src', { get() { return src.get.call(this); }, set(address) {
          const q = new URL(address, location.href).searchParams, [look, kind] = (q.get('title') || '').split(' '), best = q.has('best');
          if (!q.get('artist')?.startsWith('Standin')) return src.set.call(this, address);
          const answer = (none) => { src.set.call(this, none ? 'data:,' : drawn(look)); };
          if (q.has('from') || (best && kind === 'stuck')) held.push(() => answer(true)); else if (best) answer(true); else if (kind === 'slow' && !known.has(address)) held.push(() => { known.add(address); answer(); }); else answer();
        } });
        return image;
      };
      let n = 0; const list = (...titles) => titles.map((title) => ({ key: 'standin ' + ++n, title, artist: 'Standin ' + (title.includes(' ') ? 'lead ' + titles[0] : n) }));
      const looks = (tile) => [...tile.children].map((box) => { const image = box.querySelector('img'); if (!image) return ''; color.drawImage(image, 0, 0); return [...color.getImageData(0, 0, 1, 1).data.slice(0, 3)].map((v) => Math.round(v / 255)).join(''); });
      const filled = async (tile, from, to = 4) => { for (let i = 0; i < 120 && !looks(tile).slice(from, to).every(Boolean); i++) await new Promise((r) => clock(r, 50)); return looks(tile); };
      const result = [], show = (...lists) => { const tiles = mosaics(lists); main.prepend(...tiles); return tiles; };
      try {
        const [one, other] = show(list('red slow', 'red other', 'lime', 'blue', 'cyan'), list('yellow', 'red', 'magenta', 'black')); // the other playlist was first
        await filled(one, 1); const before = await filled(other, 1, 2); result.push(looks(one)[0], before[1]); held.splice(0).forEach((go) => go()); result.push((await filled(one, 0))[0], looks(other)[1]); one.remove(); other.remove();
        const [same] = show(list('red slow', 'red other', 'red', 'lime', 'blue', 'cyan')); // a small place of the same playlist was first
        await filled(same, 1); held.splice(0).forEach((go) => go()); await filled(same, 0); await new Promise((r) => clock(r, 100)); result.push(await filled(same, 0)); same.remove();
        const [stuck] = show(list('red stuck', 'lime stuck', 'blue', 'cyan', 'yellow')); result.push((await filled(stuck, 0, 1))[0]); stuck.remove(); return result;
      } finally { window.Image = Real; window.setTimeout = clock; held.splice(0).forEach((go) => go(true)); }
    }), ['', '100', '100', '100', ['100', '011', '010', '001'], '100'], 'a small place that was first leaves no big one empty, and no cover is twice in one playlist');
    await click('Home'); await within(200, () => document.querySelectorAll('.tiles .mosaic > :first-child img').length >= 6, 'the big covers').catch(async (error) => {
      const seen = await run(() => [...[...document.querySelectorAll('.mosaic')].map((m) => [...m.children].map((c) => +c.classList.contains('filled')).join('')), ...performance.getEntriesByType('resource').filter((r) => r.name.includes('/api/artwork')).slice(-12).map((r) => r.responseStatus + ' ' + Math.round(r.duration) + ' ms ' + r.name.split('?')[1])]);
      throw new Error(error.message + '\n' + seen.join('\n'));
    }); await within(600, () => !document.querySelector('.mosaic:has(> .filled:first-child) .art:not(.filled)'), 'no place left plain: ten covers are enough'); await sleep(300);
    for (const [covers, again] of await run(() => [...document.querySelectorAll('.today, .people, .mosaic')].filter((s) => s.querySelector('img')).map(window.twice))) { assert.ok(covers > 0); assert.equal(again, 0, 'a cover is there twice'); }
    await click('Artists and genres'); await within(200, () => document.querySelectorAll('.genre-row img').length > 5, 'pictures'); await sleep(1500);
    const people = await run(() => [...document.querySelectorAll('.genre-row .person b')].map((b) => b.textContent)); assert.equal(new Set(people).size, people.length, 'nobody stands in two rows');
    const size = window.getSize();
    try {
      for (const width of [760, 1280, 1500, 1920]) {
        window.setSize(width, 640); await sleep(300);
        const gaps = await run(() => [...document.querySelectorAll('.genre-row')].map((row) => { const box = row.querySelector('.genre-people').getBoundingClientRect(); return Math.round(box.right - Math.max(...[...row.querySelectorAll('.genre-people > *')].map((n) => n.getBoundingClientRect().right))); }));
        assert.ok(gaps.length >= 2 && gaps.every((g) => Math.abs(g) <= 1), 'rows are full at ' + width + ': ' + gaps);
        assert.deepEqual(await run(() => [...document.querySelectorAll('.genre-row')].map((row) => new Set([...row.querySelectorAll('.genre-people > .person')].map((n) => Math.round(n.getBoundingClientRect().top))).size).filter((lines) => lines > 1)), [], 'one line of people each');
      }
    } finally { window.setSize(...size); await sleep(100); }
    assert.equal(await run(() => document.querySelectorAll('.genre-people .art').length), 0, 'songs do not look like artists');
  });
  await check('the genre page fills in while answers arrive, without losing the place, and says when it could not', async () => {
    const tell = (detail) => run((d) => (import('/src/ui/state.js').then(({ bus }) => bus.dispatchEvent(new CustomEvent('genres', { detail: d }))), true), detail), look = () => run(() => document.querySelector('.genre-page').innerText);
    // The real search reports on the same page and tries again by itself after a pause, so it has to be over before this one is played.
    const on = await run(async () => { const { online } = await import('/src/ui/state.js'), was = online.on(); await online.set(false); return was; });
    await until(async () => (await import('/src/ui/lookups.js')).genreProgress() === null, 'the real search has ended');
    await click('Artists and genres'); await until(() => document.querySelector('.people.many .person'), 'artists'); await sleep(1100); assert.doesNotMatch(await look(), /Zydeco/);
    await run(() => { const f = document.querySelector('.list-tools input'); f.focus(); f.value = 'ÁRTIST 9'; f.dispatchEvent(new Event('input')); window.kept = document.querySelector('.people.many .person'); }); assert.equal(await run(() => window.kept?.querySelector('b').textContent), 'Artist 9', 'found without its accents');
    await run(async () => { const s = await import('/src/ui/state.js'); await s.ask('setGenres', { artist: 'Artist 9', list: ['zydeco', 'soul'] }); }); await tell({ done: 3, total: 10, failed: 1 });
    await until(() => /Finding genres: 4 of 10/.test(document.querySelector('.genre-status').innerText) && /Zydeco/.test(document.querySelector('.people.many').innerText), 'the answer, on the open page');
    assert.deepEqual(await run(() => [document.activeElement.type, document.activeElement.value, document.querySelector('.people.many .person') === window.kept]), ['search', 'ÁRTIST 9', true], 'typing goes on, and pictures stay');
    await tell({ done: 6, total: 10, failed: 4, ended: true }); await until(() => /could not be reached/.test(document.querySelector('.genre-status').innerText) && [...document.querySelectorAll('.genre-status button')].some((b) => b.textContent === 'Try again'), 'the failure');
    await tell(null); await until(() => !document.querySelector('.genre-status').innerText, 'quiet again'); await run(async () => { await (await import('/src/ui/state.js')).ask('setGenres', { artist: 'Artist 9', list: ['soul'] }); }); await sleep(1100); if (on) await run(async () => { await (await import('/src/ui/state.js')).online.answer(true); });
  });
  await check('a genre shows whose main genre it is first, as many as the overview says, then who is also filed under it', async () => {
    const old = await run(async () => { const { ask } = await import('/src/ui/state.js'), was = (await ask('artists')).map((a) => [a.name, a.genres]); for (const [n, list] of [[1, ['polka']], [2, ['polka']], [3, ['ska', 'polka']]]) await ask('setGenres', { artist: 'Artist ' + n, list }); return was; });
    await click('Home'); await click('Artists and genres'); const count = await until(() => [...document.querySelectorAll('.genre-row')].find((r) => r.querySelector('h2').textContent === 'Polka')?.querySelector('.hint').textContent.match(/(\d+) artists/)?.[1], 'the overview'); assert.equal(count, '2');
    await run(() => [...document.querySelectorAll('.genre-about h2 button')].find((b) => b.textContent === 'Polka').click()); await until(() => document.querySelector('.genre-head h1')?.textContent === 'Polka', 'its page');
    assert.deepEqual(await run(() => [...document.querySelectorAll('.artist-body section')].slice(0, 2).map((s) => [s.querySelector('h2').textContent, [...s.querySelectorAll('.person b')].map((b) => b.textContent).sort()])), [['Artists', ['Artist 1', 'Artist 2']], ['Also filed under Polka', ['Artist 3']]]);
    await run(async (was) => { const { ask } = await import('/src/ui/state.js'); for (const [artist, list] of was) await ask('setGenres', { artist, list }); }, old);
  });
  await check('search finds what the app can do by other words, and settings open at the right place', async () => {
    const type = async (text) => { await run((t) => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true })); const i = [...document.querySelectorAll('.palette input')].at(-1); i.value = t; i.dispatchEvent(new Event('input')); }, text); await sleep(250); return shown(); }, shown = () => run(() => [...document.querySelectorAll('.palette .result b')].map((b) => b.textContent));
    assert.deepEqual((await type('')).slice(0, 5), ['Home', 'Make a new playlist', 'Artists and genres', 'Your listening', 'Settings']); assert.ok((await type('theme')).includes('Switch between light and dark')); await type('sett'); await until(() => document.querySelector('.palette .result b')?.textContent === 'Settings', 'the page before the commands'); assert.ok((await type('sign in')).includes('Spotify and YouTube accounts'));
    await type('artst 7'); await until(() => document.querySelector('.palette .result b')?.textContent === 'Artist 7', 'the artist'); assert.deepEqual(await run(() => [document.querySelector('.palette h3').textContent, document.querySelector('.palette .result b').textContent]), ['Close to what you typed', 'Artist 7'], 'a typing mistake is forgiven, and said');
    await type('last.fm'); await until(() => [...document.querySelectorAll('.palette .result')].some((r) => /Online lookups/.test(r.textContent)), 'the setting'); await run(() => [...document.querySelectorAll('.palette .result')].find((r) => /Online lookups/.test(r.textContent)).click()); await until(() => document.activeElement.textContent === 'Online lookups' && document.querySelector('.settings'), 'the section');
    await run(async () => { await desktop.youtube('disconnect'); (await import('/src/ui/state.js')).changed('accounts'); }); const way = await until(() => [...document.querySelectorAll('.settings button')].map((b) => b.textContent).find((t) => /^(Set up|Connect) YouTube$/.test(t)), 'the accounts'); await click(way); await until(() => document.querySelectorAll('dialog .guide li').length === 4, 'steps in a sheet'); await click('Close'); await click('Add a key'); await until(() => document.activeElement.type === 'password', 'ready to paste'); await click('Close');
  });
  await check('songs start high on the page, and the band grows small without losing its buttons or covering the picture', async () => {
    await click('Make a playlist'); await until(() => document.querySelectorAll('.track').length > 9 && !document.querySelector('.loading'), 'a playlist');
    const size = window.getContentSize(), whole = () => run(() => [...document.querySelectorAll('.track')].filter((r) => r.getBoundingClientRect().bottom <= innerHeight).length);
    try {
      for (const [w, h, least] of [[1280, 860, 6], [760, 560, 4]]) {
        // The page gets exactly this size: a window can be some pixels wider inside than asked for, which hid a row that did not fit.
        window.setContentSize(w, h); await page.debugger.sendCommand('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false }); await run(() => { document.getElementById('main').scrollTop = 0; }); await sleep(250); assert.ok(await whole() >= least, `${await whole()} songs at ${w}x${h}`);
        const parts = (top) => run(async (t) => {
          const main = document.getElementById('main'); main.scrollTop = t; await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
          const box = (q) => document.querySelector(q).getBoundingClientRect(), edge = main.getBoundingClientRect().top, cover = box('.sleeve'), name = document.querySelector('.strip-name');
          return { cover: Math.round(cover.width), whole: cover.top >= edge, buttons: box('.actions').top >= edge, name: +getComputedStyle(name).opacity, over: box('.strip-name').left < cover.right };
        }, top);
        const big = await parts(0); assert.ok(big.cover > 120 && !big.name);
        for (const top of [30, 60, 90, 120, 400]) { const now = await parts(top); assert.ok(now.whole && now.buttons, 'whole and in reach at ' + top); assert.ok(!(now.name && now.over), 'no words on the picture at ' + top); }
        const small = await parts(400); assert.equal(small.cover, 44); assert.equal(small.name, 1);
        await run(() => { document.activeElement.blur(); document.querySelector('.name').focus(); }); await sleep(80); assert.equal(await run(() => document.getElementById('main').scrollTop), 0, 'the name comes back when it is reached with the keyboard');
      }
    } finally { await page.debugger.sendCommand('Emulation.clearDeviceMetricsOverride'); window.setContentSize(...size); await sleep(150); }
  });
  await check('several songs can be chosen with Ctrl, Shift or the keyboard, then moved, locked and removed as one step', async () => {
    const pick = (i, keys = {}) => run((n, o) => document.querySelectorAll('.track b a')[n].dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ...o })), i, keys);
    const chosen = () => run(() => [...document.querySelectorAll('.track')].flatMap((r, i) => (r.classList.contains('chosen') ? [i] : []))), before = await titles(), opened = external.length;
    await pick(1, { ctrlKey: true }); await pick(3, { ctrlKey: true }); assert.deepEqual(await chosen(), [1, 3]); assert.match(await run(() => document.querySelector('.picked').innerText), /2 songs chosen/); assert.match(await run(() => document.querySelectorAll('.track')[3].getAttribute('aria-label')), /Chosen$/);
    await click('Move to top'); assert.deepEqual((await titles()).slice(0, 4), [before[1], before[3], before[0], before[2]]); assert.deepEqual(await chosen(), [0, 1], 'still chosen where they are now'); assert.equal(await run(() => document.querySelectorAll('.track.locked').length), 2);
    await key('Down', ['alt']); assert.deepEqual((await titles()).slice(0, 3), [before[0], before[1], before[3]]); await click('Unlock'); assert.equal(await run(() => document.querySelectorAll('.track.locked').length), 0);
    await pick(5, { shiftKey: true }); const range = await chosen(); assert.equal(range.at(-1), 5); assert.ok(range.length > 1);
    await key('Escape'); assert.deepEqual(await chosen(), []); await key('Down', ['shift']); assert.equal((await chosen()).length, 2);
    const count = (await titles()).length; await key('Delete'); assert.equal((await titles()).length, count - 2); await key('Z', ['control']); assert.equal((await titles()).length, count, 'one step back'); assert.equal(external.length, opened, 'no song was opened meanwhile');
    await key('A', ['control']); assert.equal((await chosen()).length, count); await click('Clear'); assert.ok(await run(() => document.querySelector('.change').offsetParent && document.querySelector('.picked').hidden));
  });
  await check('a click and then Ctrl clicks choose all of those songs, and a filtered list still moves and finds songs', async () => {
    const chosen = () => run(() => [...document.querySelectorAll('.track')].flatMap((r, i) => (r.classList.contains('chosen') ? [i] : [])));
    await press(1); await press(2, 2); await press(3, 2); assert.deepEqual(await chosen(), [1, 2, 3]);
    await press(1, 2); await press(2, 2); await press(3, 2); assert.deepEqual(await chosen(), []); await press(5, 2); assert.deepEqual(await chosen(), [5], 'what was let go stays out');
    await key('F', ['control']); assert.deepEqual([await chosen(), await run(() => document.activeElement.className)], [[], 'find-song'], 'the choice makes room for the field');
    const find = (text) => run((t) => { const f = document.querySelector('.find-song'); f.value = t; f.dispatchEvent(new Event('input')); }, text), seen = () => run(() => [...document.querySelectorAll('.track')].filter((r) => !r.hidden).map((r) => r.dataset.key));
    const often = await run(() => { const all = [...document.querySelectorAll('.track')].map((r) => r.track.artist); return all.find((a, i) => all.indexOf(a) !== i); }); await find(often); const [one, two, ...rest] = await seen(); assert.ok(two);
    await run(() => [...document.querySelectorAll('.track')].find((r) => !r.hidden).focus()); await key('Down', ['alt']); assert.deepEqual(await seen(), [two, one, ...rest], 'past the next song on show'); await key('Z', ['control']); await find('');
  });
  await check('Undo in a message takes back what the message names, or is not offered any more', async () => {
    await click('Make a playlist'); await until(() => document.querySelectorAll('.track').length > 9 && !document.querySelector('.loading'), 'a playlist'); const before = await titles(), on = (n) => run((i) => document.querySelectorAll('.track')[i].focus(), n);
    await on(3); await key('Delete'); await on(0); const locked = await run(() => document.querySelector('.track').classList.contains('locked')); await key('L'); await click('Undo');
    assert.deepEqual(await titles(), before); assert.notEqual(await run(() => document.querySelector('.track').classList.contains('locked')), locked, 'a later change stays'); await key('L');
    await on(3); await key('Delete'); await click('Home'); await until(() => document.querySelector('.home'), 'home'); await click('Undo'); await click('Make a playlist'); await until(() => document.querySelector('.track'), 'the playlist'); assert.deepEqual(await titles(), before, 'from another page');
    await on(3); await key('Delete'); await key('Z', ['control']); assert.ok(!(await undoOffered()), 'already undone'); assert.deepEqual(await titles(), before);
    await on(3); await key('Delete'); await click('Different songs'); await until(() => !document.querySelector('.loading'), 'other songs'); assert.ok(!(await undoOffered()), 'the list it belonged to is gone');
  });
  await check('long, shared and repeated names stay readable, and Settings says where it ends', async () => {
    const name = (text) => run((t) => { const n = document.querySelector('.name'); n.value = t; n.dispatchEvent(new Event('input')); n.dispatchEvent(new Event('change')); }, text), shelf = () => run(() => [...document.querySelectorAll('.shelf-item')].map((b) => b.innerText)), old = (await shelf()).length;
    await run(async () => { (await import('/src/ui/make.js')).startWith({}); }); await sleep(200); await until(() => document.querySelectorAll('.track').length > 9 && !document.querySelector('.loading'), 'a playlist'); await name('Songs for a very long evening '.repeat(4).slice(0, 100)); await run(() => { document.getElementById('main').scrollTop = 500; }); await sleep(250);
    const box = await run(() => { const p = document.querySelector('.strip-name').firstElementChild, r = p.getBoundingClientRect(), whole = document.querySelector('.strip-name').getBoundingClientRect(); return [getComputedStyle(p).overflow, r.top >= whole.top - 1 && r.bottom <= whole.bottom + 1]; }); assert.deepEqual(box, ['hidden', true]);
    await name(''); const auto = await run(() => document.querySelector('.name').value); await click('Keep'); await until((n) => document.querySelectorAll('.shelf-item').length === n, 'kept', old + 1);
    await click('Make a playlist'); await until(() => document.querySelectorAll('.track').length > 9 && !document.querySelector('.loading'), 'another'); assert.equal(await run(() => document.querySelector('.name').value), auto); await click('Keep'); await until((n) => document.querySelectorAll('.shelf-item').length === n, 'kept too', old + 2);
    assert.equal(await run(() => document.querySelector('.name').value), auto + ' 2'); await name(auto); await sleep(200); const lines = await shelf(); assert.equal(new Set(lines).size, lines.length, 'told apart: ' + lines.join(' | '));
    await click('Settings'); await sleep(300); window.setContentSize(1280, 860); await sleep(500); await run(() => { document.getElementById('main').scrollTop = 1e6; }); await sleep(300); assert.ok(await run(() => document.querySelector('.settings-nav :last-child').hasAttribute('aria-current')), 'the last section is marked at the end'); await click('Make a playlist'); await until(() => document.querySelectorAll('.track').length > 9 && !document.querySelector('.loading'), 'a playlist');
  });
  await check('songs glide to their place, unless less motion is wanted, and “Favorites” is not chosen when all is new', async () => {
    const swapTwo = () => run(() => { const r = document.querySelector('.track'); r.focus(); r.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', altKey: true, bubbles: true })); return document.querySelector('.tracks').getAnimations({ subtree: true }).filter((a) => a.effect.getKeyframes().some((k) => /translateY/.test(k.transform))).map((a) => Object.keys(a.effect.getKeyframes()[0]).filter((k) => !/offset|easing|composite/i.test(k)).join()); });
    const moved = await swapTwo(); assert.equal(moved.length, 2); assert.ok(moved.every((k) => /^(opacity,)?transform$/.test(k)));
    await lessMotion(async () => { await sleep(300); assert.deepEqual(await swapTwo(), []); });
    const waves = await run(async () => { // a list made anew comes in in order, and all of it is there within a quarter of a second
      const seen = [], list = document.querySelector('.tracks'), watch = new MutationObserver(() => queueMicrotask(() => { for (const a of list.getAnimations({ subtree: true })) { const t = a.effect.getComputedTiming(); seen.push([a.effect.target.track?.key, t.delay, t.endTime]); } }));
      watch.observe(list, { childList: true }); [...document.querySelectorAll('button')].find((b) => /Different songs/.test(b.textContent)).click(); await new Promise((r) => setTimeout(r, 1500)); watch.disconnect(); return seen;
    }); assert.ok(waves.length > 3 && waves.every(([, , end]) => end <= 250), JSON.stringify(waves)); const delays = waves.map(([, d]) => d).filter((d) => d); assert.deepEqual(delays, delays.toSorted((a, b) => a - b));
    const amount = (v) => run((n) => { const r = document.querySelector('.newness input'); r.value = n; r.dispatchEvent(new Event('change')); }, v), flavor = () => run(() => document.querySelector('.controls .segmented input:checked')?.value);
    await amount(4); assert.notEqual(await flavor(), 'favorites'); await run(() => document.querySelector('.controls [value=lately]').click()); assert.equal(await flavor(), 'lately'); assert.equal(await run(() => document.querySelector('.newness input').value), '2', 'choosing your own songs brings them back');
    await amount(0); await run(() => document.querySelector('.controls [value=favorites]').click()); await until(() => document.querySelectorAll('.track').length > 9 && !document.querySelector('.loading'), 'favorites again');
  });
  await check('Back always moves, also past a genre that is gone', async () => {
    const heading = () => run(() => document.querySelector('main h1')?.textContent), go = (...to) => run(async (to) => { await (await import('/src/ui/route.js')).go(...to); }, to);
    await go('home'); await go('genres'); await go('genres', 'soul'); assert.equal(await heading(), 'Soul'); await go('artist', 'artist9');
    await run(async () => { await (await import('/src/ui/state.js')).ask('setGenres', { artist: 'Artist 9', list: ['jazz'] }); });
    const seen = [await heading()];
    for (let i = 0; i < 2; i++) { await click('Back (Alt Left)'); await sleep(400); seen.push(await heading()); }
    assert.deepEqual(seen, ['Artist 9', 'Artists and genres', 'Home']);
  });
  // Covers go before the open page, and that before faces, so on a page full of covers the others may take some seconds.
  await check('people who said yes when less was sent are asked once, and nothing more is sent before that or after a no', async () => {
    const stored = () => run(() => [localStorage.getItem('studio-terms'), localStorage.getItem('studio-photos')]);
    const listen = () => run(() => { const real = window.fetch; window.asked = []; window.fetch = (url, ...rest) => { window.asked.push(String(url)); return String(url).startsWith('/api/artist-photo') ? Promise.resolve(new Response(null, { status: 204 })) : real(url, ...rest); }; });
    /** Opens the app as someone who agreed to an earlier text, and notes what the page asks its own service for. */
    const earlier = async (photos) => {
      await run((p) => { localStorage.setItem('studio-online', 'on'); localStorage.removeItem('studio-terms'); if (p) localStorage.setItem('studio-photos', p); else localStorage.removeItem('studio-photos'); }, photos); await reload();
      await listen();
      await click('Artists and genres'); await until(() => document.querySelector('.genre-row'), 'genres'); await click('Home');
      await until(() => /Wikidata[^]*Wikipedia/.test(document.querySelector('.offer')?.innerText), 'the question names both');
    };
    const asked = (what) => run((w) => window.asked.filter((url) => url.startsWith(w)), what), told = () => lookups.filter((url) => /^https:\/\/\w+\.wikipedia\.org/.test(url) || (url.includes('wikidata.org') && /Song\W+\d/.test(url.replace(/%20/g, ' ')))).length;
    facts = true;
    try {
      await earlier(null); const before = told();
      await run(async () => { await (await import('/src/ui/route.js')).go('artist', 'artist4'); await (await import('/src/ui/state.js')).online.apply(); }); await sleep(1500);
      assert.deepEqual([told() - before, await run(() => document.querySelectorAll('.artist-more section').length), await asked('/api/artist-photo')], [0, 0, []], 'not before a yes');
      assert.deepEqual(await asked('/api/lookups'), ['/api/lookups?on=1&terms=1'], 'the local service hears which text was agreed to');
      await click('Home'); await until(() => document.querySelector('.offer'), 'still there'); await click('No, keep it as it is'); await until(() => document.querySelector('.person') && !document.querySelector('.offer'), 'gone');
      assert.deepEqual(await stored(), ['not 2', 'off']); assert.equal(await run(() => localStorage.getItem('studio-online')), 'on', 'what they had stays'); assert.deepEqual(await asked('/api/artist-photo'), []);
      await reload(); await click('Home'); await until(() => document.querySelector('.person'), 'home'); await sleep(200); assert.ok(await run(() => !document.querySelector('.offer')), 'not asked again');
      await click('Settings'); await until(() => /Sooner covers/.test(document.querySelector('.settings').innerText), 'the way to change it');
      const flip = async (name) => { await run((n) => [...document.querySelectorAll('.settings .toggle')].find((t) => t.innerText.startsWith(n)).querySelector('input').click(), name); await sleep(150); };
      await flip('Find new music'); assert.equal(await run(() => localStorage.getItem('studio-online')), 'off'); await listen(); await flip('Find new music');
      assert.deepEqual([await stored(), await run(() => localStorage.getItem('studio-online')), await asked('/api/lookups')], [['not 2', 'off'], 'on', ['/api/lookups?on=1&terms=1']], 'off and on gives back what was agreed to, not more');
      assert.match(await run(() => [...document.querySelectorAll('.settings .toggle')].find((t) => t.innerText.startsWith('Sooner covers')).innerText), /Song names[^]*Wikidata[^]*Wikipedia/, 'who gets what stands beside the switch');
      await flip('Sooner covers');
      assert.deepEqual(await stored(), ['2', 'off'], 'a no to photos outlives it');
      await earlier(null); await click('Allow'); await within(300, () => window.asked.some((url) => url.startsWith('/api/artist-photo')), 'photos are looked for'); assert.deepEqual(await stored(), ['2', 'on']); assert.ok((await asked('/api/lookups')).includes('/api/lookups?on=1&terms=2'));
      await run(async () => { localStorage.removeItem('studio-photos'); localStorage.removeItem('studio-terms'); const { online } = await import('/src/ui/state.js'); await online.set(false); await online.set(true); }); assert.deepEqual(await stored(), [null, null], 'turning on again is not a yes to what is new'); await run(async () => { await (await import('/src/ui/state.js')).online.answer(true); }); assert.deepEqual(await stored(), ['2', 'on'], 'a new yes covers everything');
      await run(async () => { const { online } = await import('/src/ui/state.js'); online.setPhotos(false); await online.set(false); await online.set(true); }); assert.deepEqual(await stored(), ['2', 'off'], 'a no to photos outlives lookups being off'); await run(() => localStorage.setItem('studio-photos', 'on'));
    } finally { facts = false; }
    await run(async () => { await (await import('/src/ui/state.js')).online.set(false); }); await click('Make a playlist'); await until(() => document.querySelector('.track') && !document.querySelector('.loading'), 'the playlist');
  });
  await check('switching on more lookups leaves artist photos alone', async () => {
    const count = lookups.length, saved = await run(() => { const all = { ...localStorage }; for (const k of ['studio-online', 'studio-terms', 'studio-photos']) localStorage.removeItem(k); return all; });
    try {
      await click('Settings'); await until(() => /Find new music, covers and genres/.test(document.getElementById('main').innerText), 'settings');
      const flip = async (text) => { await run((t) => { const i = [...document.querySelectorAll('[data-name=lookups] label, [data-name=lookups] .setting')].find((l) => l.innerText.startsWith(t)).querySelector('input'); i.focus(); i.click(); }, text); await sleep(200); };
      network = 'silent'; await flip('Find new music'); await until(() => /Sooner covers/.test(document.getElementById('main').innerText), 'the second one'); await flip('Sooner covers');
      assert.deepEqual(await run(() => [localStorage.getItem('studio-terms'), localStorage.getItem('studio-photos')]), ['2', null], 'its text does not name the photo services');
      assert.match(await run(() => document.activeElement.closest('label, .setting')?.innerText || ''), /^Sooner covers/, 'the keyboard stays there');
    } finally { // off again with everything it asked for over and forgotten
      network = 'up';
      await run(async (all) => { const { online } = await import('/src/ui/state.js'); await online.set(false); localStorage.clear(); Object.assign(localStorage, all); await online.apply(); }, saved);
      await sleep(300); lookups.length = count; await reload();
    }
  });
  await check('an artist’s page grows below what is there, moves nothing, and drops answers for someone who was left', async () => {
    const parts = () => run(() => [...document.querySelectorAll('.artist-more h2')].map((n) => n.textContent)), open = (key) => run(async (k) => { await (await import('/src/ui/route.js')).go('artist', k); }, key);
    await run(async () => { const { online } = await import('/src/ui/state.js'); await online.set(false); await fetch('/api/lookups', { method: 'DELETE', headers: { 'Content-Type': 'application/json' } }); });
    await open('artist2'); await sleep(300); assert.deepEqual(await parts(), [], 'lookups are off');
    // The same plays from Spotify's extended export add nothing but the name of the album.
    const extended = rows.filter((r) => r.trackName === 'Song 3').map((r) => ({ ts: r.endTime.replace(' ', 'T') + ':00Z', ms_played: r.msPlayed, master_metadata_track_name: r.trackName, master_metadata_album_artist_name: r.artistName, master_metadata_album_album_name: 'Album 2 (Deluxe Edition)' }));
    await drop('Streaming_History_Audio_2026.json', JSON.stringify(extended)); await until(async () => (await (await import('/src/ui/state.js')).ask('artist', { key: 'artist3' })).top.some((t) => t.album), 'the album is known');
    facts = held = true;
    try {
      await run(async () => { const clock = window.setTimeout; window.setTimeout = (f, ms, ...rest) => clock(f, ms === 8000 ? 300 : ms, ...rest); window.clockBack = () => { window.setTimeout = clock; }; await (await import('/src/ui/state.js')).online.answer(true); }); await open('artist2'); await until(() => document.querySelectorAll('.plays li').length === 4, 'their own songs at once'); await open('artist3');
      await within(300, () => document.querySelector('.artist-links a') && document.querySelector('section:not(.to-come) > .alike'), 'what is known already'); assert.deepEqual(await parts(), ['Albums', 'Similar artists', 'About Artist 3'], 'one order from the start, and nothing about the one before'); assert.ok(await run(() => document.querySelector('.artist-more section').matches('.to-come')), 'the albums are still looked for');
      const seen = await run(() => ({ text: document.querySelector('.artist-about p').textContent, tags: document.querySelectorAll('.artist-about b').length, source: document.querySelector('.artist-about .hint').textContent, links: [...document.querySelectorAll('.artist-more section a')].map((a) => a.href), people: [...document.querySelectorAll('.alike .person')].map((p) => p.innerText.split('\n').filter(Boolean)) }));
      assert.match(seen.text, /^A singer <b>from<\/b> somewhere/); assert.equal(seen.tags, 0, 'a text stays a text'); assert.equal(seen.source, 'From Wikipedia, shortened. CC BY-SA 4.0');
      assert.deepEqual(seen.links, ['https://en.wikipedia.org/wiki/The_Artist', 'https://creativecommons.org/licenses/by-sa/4.0/', 'https://www.the-artist.com/', 'https://www.instagram.com/theartist/']); assert.match(await run(() => document.querySelector('.artist-links').innerText), /Website \(the-artist\.com\)/); assert.deepEqual(seen.people, [['Artist 1', '120 plays'], ['Newcomer 0']]);
      external.length = 0; await run(() => document.querySelectorAll('.artist-more section a').forEach((a) => a.click())); await sleep(200); assert.deepEqual(external, seen.links, 'every link opens in the browser');
      await until(() => /Still looking/.test(document.querySelector('.to-come').innerText) && !document.querySelector('.to-come .waiting') && document.querySelector('.to-come').offsetHeight < 120, 'words instead of gray places'); await run(() => window.clockBack());
      await run(() => { document.querySelector('.artist-more').scrollIntoView(); window.places = () => [...document.querySelectorAll('.artist-page h1, .artist-page section')].filter((n) => !n.querySelector('.album')).map((n) => Math.round(n.getBoundingClientRect().top)); window.were = window.places(); });
      held = false; await within(400, () => /Show what was found/.test(document.querySelector('.to-come')?.innerText), 'the albums, later, would push away what is read'); const still = await run(() => window.places()); await click('Show what was found'); await until(() => document.querySelectorAll('.album').length === 6, 'the albums'); assert.deepEqual(await run((now) => [now, [...document.querySelectorAll('.album b')].slice(0, 3).map((b) => b.textContent)], still), [await run(() => window.were), ['Album 2', 'Album 5', 'Album 6']], 'nothing moved; the album they play first, then one that holds a top song, then the newest that is no soundtrack');
      assert.ok(await run(() => ![...document.querySelectorAll('.album b')].some((b) => b.textContent === 'Album 7')), 'a soundtrack waits behind the button');
      assert.deepEqual(await run(async () => {
        const { albums } = await import('/src/ui/artist-more.js'), list = (...names) => names.map((n) => ({ id: n[0], title: n[0], other: n.endsWith('*') })), made = (...names) => albums({ albums: list(...names) }, 'X', 'x');
        const say = (s) => [...s.querySelectorAll('.album b')].map((b) => b.textContent).join('') + ' ' + [...s.querySelectorAll('button')].filter((b) => !b.hidden).map((b) => b.textContent).join();
        const few = made('a', 'b', 'c*', 'd*'), seen = made('c', 'a', 'b'), was = say(seen); seen.update(list('a', 'b', 'c', 'd', 'e*'), false); const after = say(seen); seen.update(list('a', 'b', 'c', 'd', 'e*'), true);
        return [say(few), say(made('a', 'b', 'c', 'd*')), was, after, say(seen)];
      }), ['abcd ', 'abc Show all 4', 'cab ', 'cab Show all 5', 'abcd Show all 5'], 'few studio albums are filled up, and what is in sight stays');

      assert.equal(await run(() => document.querySelector('.artist-page').lastElementChild.lastElementChild.textContent.trim()), 'Album covers from Spotify and the Cover Art Archive.', 'credits come last');
      await until(() => { document.querySelector('.albums').scrollIntoView(); return document.querySelectorAll('.album .filled').length === 6; }, 'their covers'); await click('Show all 8'); assert.equal(await run(() => document.querySelectorAll('.album').length), 8);
      slowArchive = 2500; await run(async () => { // one that takes its time is there when it arrives, not at some later try
        const { arriving, createQueue } = await import('/src/ui/queue.js'), { loadPicture } = await import('/src/ui/covers.js'), from = performance.now();
        window.slowly = await arriving(createQueue(1), loadPicture('/api/album-cover?id=99999999-0000-0000-0000-000000000000'), {}).then((image) => [image.naturalWidth === image.naturalHeight, performance.now() - from]);
      });
      const [whole, took] = await run(() => window.slowly); assert.ok(whole && took < 4500, 'took ' + took); slowArchive = 0;
      await run(() => [...document.querySelectorAll('.alike .person')].at(-1).click()); await until(() => document.querySelector('.artist-page h1')?.textContent === 'Newcomer 0', 'a page for someone new'); await run(() => document.querySelector('.artist-head .primary').click()); await within(400, () => document.querySelector('.chip')?.textContent.includes('Newcomer 0') && !document.querySelector('.loading') && [...document.querySelectorAll('.track .by')].some((b) => b.textContent === 'Newcomer 0'), 'a playlist with songs of theirs');
      await click('Back (Alt Left)'); await click('Back (Alt Left)'); await until(() => document.querySelector('.artist-page h1')?.textContent === 'Artist 3', 'back'); assert.deepEqual(await parts(), ['Albums', 'Similar artists', 'About Artist 3'], 'at once, in the usual order');
      await run(() => [...document.querySelectorAll('.alike .person')][0].click()); await until(() => document.querySelector('.artist-page h1')?.textContent === 'Artist 1' && document.querySelector('.plays'), 'someone known opens with their songs');
    } finally { facts = held = false; slowArchive = 0; }
    await run(async () => { await (await import('/src/ui/state.js')).online.set(false); await fetch('/api/lookups', { method: 'DELETE', headers: { 'Content-Type': 'application/json' } }); }); await click('Make a playlist'); await until(() => document.querySelector('.track') && !document.querySelector('.loading'), 'the playlist');
  });
  await check('edits and navigation during a search for new music are kept', async () => {
    // What an earlier check found would be here again within a moment. A list of favorites and an empty memory make it a real search.
    await run(async () => { const { online } = await import('/src/ui/state.js'); await online.set(false); await fetch('/api/lookups', { method: 'DELETE', headers: { 'Content-Type': 'application/json' } }); }); await reload();
    await run(async () => (await import('/src/ui/make.js')).startWith({})); await until(() => document.querySelectorAll('.track').length > 9 && !document.querySelector('.chip') && !document.querySelector('.loading'), 'favorites');
    await run(async () => (await import('/src/ui/state.js')).online.answer(true)); await sleep(100);
    network = 'silent'; let first;
    try {
      await run(() => { const r = document.querySelector('input[type=range]'); r.value = 2; r.dispatchEvent(new Event('change')); }); await until(() => document.querySelector('.loading'), 'searching');
      [first] = await titles(); await run(() => document.querySelector('.track').focus()); await key('Delete');
      await click('Settings'); await sleep(200); await click('Make a playlist'); assert.equal(await run(() => document.querySelectorAll('.track-new').length), 0, 'the search is still on its way');
    } finally { network = 'up'; }
    await within(200, () => document.querySelectorAll('.track-new').length > 3 && !document.querySelector('.loading'), 'new music');
    const stranger = await run(() => { const b = document.querySelector('.track:has(.track-new) .by'); b.click(); return b.textContent; }); await until((n) => document.querySelector('.artist-page h1')?.textContent === n && /Not in your listening history yet/.test(document.querySelector('.artist-page')?.innerText), 'a page for an artist never played', stranger); await click('Back (Alt Left)'); await until(() => document.querySelector('.track'), 'back to the playlist');
    // The app asks each free service about once a second.
    assert.ok(!(await titles()).includes(first), 'the removed song stays removed');
    await run(async () => (await import('/src/ui/state.js')).online.set(false)); await sleep(300); const count = lookups.length; await sleep(1500); assert.equal(lookups.length, count, 'nothing is looked up after turning it off');
  });
  await check('the data for an artist page marks who is new to the listener, and stays off when lookups are off', async () => {
    const page = () => run(async () => (await import('/src/ui/state.js')).ask('aboutArtist', { name: 'Artist 3' }).catch((e) => e.message));
    assert.equal(await page(), 'Lookups are off.');
    await run(async () => (await import('/src/ui/state.js')).online.answer(true)); await sleep(100);
    let answer = await page();
    for (let i = 0; i < 10 && !answer.similar; i++) { assert.ok(answer.pending.includes('similar'), 'what is late is named'); await sleep(500); answer = await page(); }
    const { name, similar, pending } = answer;
    assert.equal(name, 'Artist 3');
    assert.deepEqual(similar.map((a) => [a.name, a.new]), [['Artist 1', false], ['Newcomer 0', true]]);
    assert.ok(pending.includes('albums'), 'a service that gave no proper answer is named, not taken for "nothing"');
    await run(async () => (await import('/src/ui/state.js')).online.set(false));
  });
  await check('a search says whether its words were typed or are an artist, and a song title is sent as neither', async () => {
    // Spotify may still be connected from an earlier check. Then it alone is asked; without it, the free service is.
    const connected = (yes) => run(async (yes) => { const { spotify } = await import('/src/ui/state.js'); window.wasConnected ??= spotify.connected; spotify.connected = yes === null ? window.wasConnected : yes ? () => true : () => false; }, yes);
    const sent = []; page.session.webRequest.onCompleted({ urls: ['http://127.0.0.1:8791/api/search*'] }, ({ url }) => { const u = new URL(url).searchParams; sent.push([u.get('q'), u.get('what')]); });
    await run(async () => { await (await import('/src/ui/state.js')).online.answer(true); });
    const type = () => run(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true })); const i = [...document.querySelectorAll('.palette input')].at(-1); i.value = 'outsid'; i.dispatchEvent(new Event('input')); });
    try {
      await run(async () => { const { spotify } = await import('/src/ui/state.js'); window.realSearch = spotify.search; window.askedSpotify = []; spotify.search = async (q) => { window.askedSpotify.push(q); return [{ title: 'Track one', artist: 'Someone', album: 'Outside', uri: 'spotify:track:' + 'a'.repeat(22) }]; }; });
      await connected(true); await type(); await until(() => /On Spotify[^]*Track one/.test(document.querySelector('.palette').innerText), 'found at Spotify'); await key('Escape'); assert.deepEqual([await run(() => window.askedSpotify), sent], [['outsid'], []], 'nobody else hears it');
      await connected(false); await type();
      await until(() => /Elsewhere/.test(document.querySelector('.palette').innerText), 'found in all music'); await key('Escape');
      await run(async () => { const { ask, newRecipe } = await import('/src/ui/state.js'); await ask('compose', { recipe: newRecipe({ seeds: [{ type: 'artist', key: 'elsewhere', name: 'Elsewhere' }, { type: 'song', key: 'nobody|unheard', artist: 'Nobody', title: 'Unheard' }], newness: 1 }) }); });
      assert.deepEqual(sent, [['outsid', 'typed'], ['Elsewhere', 'artist']]);
    } finally {
      page.session.webRequest.onCompleted(null); await connected(null);
      await run(async () => { const { online, spotify } = await import('/src/ui/state.js'); spotify.search = window.realSearch; await online.set(false); });
    }
  });
  await check('known services and the website of an artist open in the browser, and no other address does', async () => {
    external.length = 0;
    const open = (how, url) => run((how, url) => desktop[how](url), how, url);
    for (const url of ['https://en.wikipedia.org/wiki/Sade', 'https://www.sade.com/', 'https://spotify.com@evil.example/', 'file:///C:/x.exe']) await open('openExternal', url);
    for (const url of ['https://www.sade.com/', 'http://www.sade.com/', 'https://127.0.0.1/', 'https://spotify.com@sade.com/']) await open('openWebsite', url);
    assert.deepEqual(external, ['https://en.wikipedia.org/wiki/Sade', 'https://www.sade.com/']);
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
  await check('lookups leave through a session of their own, which sends no cookie and keeps nothing', async () => {
    const fs = require('node:fs'), path = require('node:path'), { session } = require('electron'), key = 'c0ffee'.repeat(5) + 'c0', asked = [], closed = [];
    const server = require('node:http').createServer(async (q, answer) => {
      let body = ''; for await (const part of q) body += part;
      asked.push({ path: q.url.split('?')[0], headers: q.headers, body });
      if (q.url === '/moved') answer.writeHead(302, { Location: '/elsewhere' }).end();
      else if (q.url.startsWith('/slow')) { q.socket.on('close', () => closed.push(q.url)); if (q.url === '/slow-body') answer.write('part'); }
      else if (q.url === '/dropped' && count('/dropped') === 1) q.socket.destroy();
      else if (q.url === '/cut' && count('/cut') === 1) { answer.writeHead(200, { 'Content-Length': 100 }).write('['); setTimeout(() => q.socket.destroy(), 50); }
      else answer.writeHead(200, { 'Set-Cookie': 'who=me; Max-Age=9999', 'Cache-Control': 'max-age=9999' }).end('["fine"]');
    });
    const count = (at) => asked.filter((a) => a.path === at).length, ends = async (task, name) => assert.equal((await task.then(() => ({}), (error) => error)).name, name);
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    try {
      const at = `http://127.0.0.1:${server.address().port}`, lookups = require('../../desktop/lookups.cjs').createLookups(session), { createNet } = await import('../../server/sources/net.js');
      const net = createNet({ cacheDir: path.join(app.getPath('userData'), 'unused'), fetch: lookups.fetch, pace: {} }), ask = net.begin((where, options) => net.json(at + where, options));
      const own = session.fromPartition('lookups'); assert.ok(own !== page.session && !own.isPersistent() && !own.storagePath, 'in memory, apart from the window');
      await assert.rejects(ask('/moved', { redirect: 'error' }), /redirect/); assert.deepEqual([count('/moved'), count('/elsewhere')], [1, 0], 'a redirect is not followed, and not tried again');
      await ends(ask('/slow', { limit: 200 }), 'TimeoutError'); await ends(ask('/slow-body', { limit: 200 }), 'TimeoutError');
      const waiting = ends(ask('/slow-stopped'), 'AbortError'); while (!count('/slow-stopped')) await sleep(10); net.stop(); await waiting;
      await sleep(100); assert.deepEqual(closed.sort(), ['/slow', '/slow-body', '/slow-stopped'], 'each asked once, and its connection closed');
      for (let i = 0; i < 2; i++) assert.deepEqual(await ask('/cookie?api_key=' + key), ['fine']);
      const [, again] = asked.filter((a) => a.path === '/cookie'); assert.ok(again, 'asked again, not answered from a cache');
      assert.deepEqual([again.headers.cookie, again.headers['user-agent'], again.headers['accept-language'], again.headers['x-studio-secret']], [undefined, 'desktop-playlist-app/2.0', '*', undefined]);
      assert.equal((await own.cookies.get({})).length, 0);
      await ask('/sparql', { method: 'POST', body: new URLSearchParams({ query: 'SELECT é' }) }); assert.equal(new URLSearchParams(asked.at(-1).body).get('query'), 'SELECT é');
      for (const where of ['/dropped', '/cut']) { assert.deepEqual(await ask(where), ['fine'], where); assert.equal(count(where), 2, where + ' is tried once more'); }
      await lookups.forget(); const { checkKey } = await import('../../server/lastfm.js'); await assert.rejects(checkKey(key, lookups.fetch), /did not accept/);
      await own.flushStorageData(); await sleep(300);
      const port = String(server.address().port), found = fs.readdirSync(app.getPath('userData'), { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => path.join(f.parentPath, f.name))
        .filter((file) => { let text = ''; try { text = fs.readFileSync(file, 'latin1'); } catch { /* in use by the window */ } return [key, 'audioscrobbler', '127.0.0.1:' + port].some((t) => text.includes(t)); });
      assert.deepEqual(found, [], 'nothing about it is in the profile, its logs included');
    } finally { server.closeAllConnections(); server.close(); }
  });
  await check('deleting everything removes both the new and the old copy', async () => {
    await click('Settings'); await until(() => [...document.querySelectorAll('button')].some((b) => b.textContent === 'Delete everything'), 'settings'); await click('Delete everything'); await run(() => document.querySelector('dialog .button.danger').click()); await until(() => document.querySelector('.welcome'), 'empty');
    await reload(); await until(() => document.querySelector('.welcome'), 'still empty'); assert.ok(!(await run(async () => (await indexedDB.databases()).some((d) => d.name === 'playlist-studio-history'))));
  });
  await check('Home says so when a history holds nothing to show', async () => {
    const skipped = Array.from({ length: 30 }, (_, i) => ({ endTime: new Date(Date.now() - i * 3600000).toISOString().slice(0, 16).replace('T', ' '), artistName: 'Artist ' + i, trackName: 'Song ' + i, msPlayed: 1500 }));
    await drop('StreamingHistory_music_0.json', JSON.stringify(skipped)); await until(() => document.querySelector('.home'), 'home'); await sleep(500); if (await run(() => !!document.querySelector('dialog.sheet'))) await click('Stay offline');
    await until(() => !document.querySelector('.skeleton') && /Nothing to bring back/.test(document.querySelector('.home').innerText), 'one sentence'); assert.ok(await run(() => [...document.querySelectorAll('.home button')].some((b) => b.textContent === 'Import history')));
    await click('Settings'); await click('Delete everything'); await run(() => document.querySelector('dialog .button.danger').click()); await until(() => document.querySelector('.welcome'), 'empty');
  }, { bare: true });
  await check('every page opens in every state: no history, no genres, lookups off, running or failing, and everything there', async () => {
    await run(async () => { const { online, state, ask } = await import('/src/ui/state.js'); await online.set(false); if (state.summary.ready) { await ask('clear'); await ask('gone', { part: 'earlier' }); location.reload(); } }).catch(() => {}); await sleep(600); await until(() => document.querySelector('.welcome'), 'nothing here yet'); const text = () => run(() => document.getElementById('main').innerText);
    await everyPage('no history'); await click('Home'); assert.ok(await run(() => document.querySelector('.welcome') && !document.querySelector('#sidebar [aria-current]')), 'the first screen is none of the places');
    await drop('StreamingHistory_music_0.json', JSON.stringify(rows)); await within(200, () => document.querySelector('.home') && !document.querySelector('dialog.sheet'), 'home');
    await everyPage('no genres', ['artist', 'artist1'], ['artist', 'nobody']); await click('Artists and genres'); await sleep(200); assert.match(await text(), /No genres yet[^]*Look up genres/);
    network = 'silent'; await run(async () => { await (await import('/src/ui/state.js')).online.answer(true); }); await until(() => /Finding your genres/.test(document.getElementById('main').innerText), 'the search is announced'); assert.doesNotMatch(await text(), /No genres yet|Look up genres/);
    await everyPage('lookups running', ['artist', 'artist1']); network = 'down'; await sleep(300); await everyPage('offline', ['artist', 'artist1']);
    network = 'up'; await run(async () => { const { ask, online } = await import('/src/ui/state.js'); await online.set(false); for (let i = 0; i < 10; i++) await ask('setGenres', { artist: 'Artist ' + i, list: [i % 2 ? 'jazz' : 'soul'] }); });
    await click('Make a playlist'); await until(() => document.querySelectorAll('.track').length > 9 && !document.querySelector('.loading'), 'a playlist'); await click('Keep'); await until(() => document.querySelector('.shelf-item'), 'kept'); const kept = await run(async () => (await import('/src/ui/state.js')).state.playlists[0].id);
    await run(async () => { await (await import('/src/ui/state.js')).online.answer(true); }); await everyPage('everything there', ['artist', 'artist1'], ['genres', 'jazz'], ['genres', 'gone'], ['playlist', kept]); await run(async () => { await (await import('/src/ui/state.js')).online.set(false); });
    await click('Settings'); await click('Delete everything'); await run(() => document.querySelector('dialog .button.danger').click()); await until(() => document.querySelector('.welcome'), 'empty');
  }, { bare: true });
  await check('what fails is said, nothing is lost by it, and it can be tried again', async () => {
    const said = () => run(() => document.getElementById('toasts').innerText), says = (text) => until((t) => document.getElementById('toasts').innerText.includes(t), text, text), again = (label) => run((l) => { [...document.querySelectorAll('#toasts button')].find((b) => b.textContent === l).click(); }, label);
    /** Until `mend()` the worker does not know this action, as when its storage fails. */
    const breaks = (action) => run((a) => { const { postMessage } = Worker.prototype; globalThis.mend = () => { Worker.prototype.postMessage = postMessage; }; Worker.prototype.postMessage = function post(m, ...more) { return postMessage.call(this, m.action === a ? { ...m, action: 'nonsense' } : m, ...more); }; }, action), mend = () => run(() => globalThis.mend());
    const deletes = async () => { await click('Settings'); await until(() => document.querySelector('[data-name=delete] .button'), 'settings'); await click('Delete everything'); await run(() => document.querySelector('dialog .button.danger').click()); };
    const here = () => run(async () => { const { ask, state } = await import('/src/ui/state.js'); return [state.summary.plays || 0, state.playlists.length, (await ask('playlists')).filter((p) => p.id !== 'draft').length, !!state.draft]; });
    await run(async () => { await (await import('/src/ui/state.js')).online.set(false); });
    await run(async () => { const { button } = await import('/src/ui/kit.js'), b = button('Try', async () => { throw new Error('No room on the disk.'); }); b.click(); }); await says('No room on the disk.');
    await drop('StreamingHistory_music_0.json', JSON.stringify(rows)); await until(() => document.querySelector('.home') && !document.querySelector('dialog.sheet'), 'home'); await click('Make a playlist'); await until(() => document.querySelectorAll('.track').length > 9 && !document.querySelector('.loading'), 'a playlist'); await click('Keep'); await until(() => document.querySelector('.shelf-item'), 'kept');
    // Undo
    await drop('StreamingHistory_music_1.json', JSON.stringify([{ endTime: '2025-01-01 10:00', artistName: 'New', trackName: 'One more', msPlayed: 200000 }])); await says('Added 1 play'); const more = (await here())[0];
    await breaks('undoImport'); await again('Undo'); await says('Those plays are still here.'); assert.equal((await here())[0], more); await again('Try again'); await sleep(150); assert.match(await said(), /still here/, 'as often as it takes');
    await mend(); await again('Try again'); await says('Those plays were taken out again.'); assert.equal((await here())[0], more - 1);
    // What version 1 left
    await run(async () => { const { setSummary, state } = await import('/src/ui/state.js'); setSummary({ ...state.summary, unmoved: true }); }); await click('Settings'); await breaks('moveOver'); await until(() => /From your earlier version/.test(document.querySelector('.settings').innerText), 'an offer'); await click('Try again'); await says('could not be read. It was not deleted.');
    await mend(); await again('Try again'); await says('has nothing that is not here already'); await until(() => !/From your earlier version/.test(document.querySelector('.settings').innerText), 'done with');
    // Saved accounts, in a file that cannot be read: here a folder has its name
    const file = path.join(app.getPath('userData'), 'spotify-accounts.bin'), aside = file + '.test'; const had = fs.existsSync(file); if (had) fs.renameSync(file, aside); fs.mkdirSync(file);
    try { await click('Home'); await click('Settings'); await says('could not be read just now'); } finally { fs.rmdirSync(file); if (had) fs.renameSync(aside, file); }
    // Delete everything: first nothing of it, then a part
    const before = await here(), accounts = () => run(async () => [await desktop.spotify('status'), await desktop.youtube('status')]), signedIn = await accounts(); assert.ok(before[0] && before[1]);
    await breaks('clear'); await deletes(); await says('Nothing was deleted.'); assert.deepEqual(await here(), before); await mend();
    const { clearCache } = page.session, refusing = () => { page.session.clearCache = () => Promise.reject(new Error('busy')); }; refusing();
    try {
      await run(() => { const own = window.fetch; globalThis.calls = 0; window.fetch = (url, o) => (o?.method === 'DELETE' ? (globalThis.calls++ ? Promise.resolve(new Response('{}', { status: 500 })) : Promise.reject(new TypeError('Failed to fetch'))) : own(url, o)); });
      await again('Try again'); await says('Still on this computer: saved lookups and '); await until(() => document.querySelector('.welcome'), 'the library is gone'); assert.deepEqual(await here(), [0, 0, 0, false]);
      await again('Try again'); await until(() => globalThis.calls === 2, 'asked once more'); await says('Still on this computer: saved lookups and ');
      await click('Settings'); await until(() => /Not everything is gone yet/.test(document.querySelector('section[data-name=delete]')?.innerText || ''), 'the offer stays with an empty library'); assert.ok(await run(() => ![...document.querySelectorAll('[data-name=delete] button')].some((b) => b.textContent === 'Delete everything')), 'nothing else to delete');
      await reload(); await until(async () => (await import('/src/ui/state.js')).state.summary.left?.parts.join() === 'computer', 'the next start deletes what it can'); assert.ok(await run(() => document.querySelector('.welcome')));
    } finally { page.session.clearCache = clearCache; }
    await click('Settings'); await click('Delete the rest'); await until(async () => !(await import('/src/ui/state.js')).state.summary.left && !document.querySelector('section[data-name=delete]')?.innerText.includes('Not everything'), 'all of it');
    assert.deepEqual(await accounts(), signedIn, 'sign-ins are not part of it'); await reload(); await until(() => document.querySelector('.welcome'), 'still empty'); assert.equal(await run(async () => (await import('/src/ui/state.js')).state.summary.left), null);
  }, { bare: true });
  await check('closing the sample keeps what the person made, and deleting counts it', async () => {
    await run(async () => { const { addPlaylist, state, newRecipe, saveSoon } = await import('/src/ui/state.js'), { go } = await import('/src/ui/route.js'), make = (id) => ({ id, name: 'Mine ' + id, created: Date.now(), recipe: newRecipe({}), tracks: [{ key: id, title: 'T' + id, artist: 'A' }], sent: {} });
      for (const id of ['1', '2', '3']) await addPlaylist(make(id)); state.draft = { ...make('draft'), recipe: newRecipe({ seeds: [{ type: 'song', key: 'x', title: 'X', artist: 'Y' }] }) }; saveSoon(state.draft); go('home'); });
    await sleep(500); await click('Try the sample'); await until(() => document.querySelectorAll('.tile').length === 6 && !document.querySelector('.welcome'), 'sample'); assert.ok(await run(() => !document.querySelector('.shelf-item')), 'theirs are out of sight');
    const stored = () => run(async () => (await (await import('/src/ui/state.js')).ask('playlists')).map((p) => p.id).sort());
    await click('Settings'); await until(() => document.querySelector('[data-name=delete] .button'), 'start over'); assert.equal(await run(() => document.querySelector('[data-name=delete] .button').textContent), 'Close the sample'); await click('Close the sample');
    await until(() => document.querySelectorAll('#sidebar .shelf-item').length === 3, 'theirs are back'); assert.deepEqual(await stored(), ['1', '2', '3', 'draft']); assert.ok(await run(async () => { const { state } = await import('/src/ui/state.js'); return !state.summary.ready && state.draft?.recipe.seeds.length === 1; }), 'the draft too');
    await click('Settings'); await click('Delete everything'); await until(() => /your 3 kept playlists/.test(document.querySelector('dialog.sheet')?.innerText || ''), 'the count'); await run(() => document.querySelector('dialog .button.danger').click()); await until(() => document.querySelector('.welcome') && !document.querySelector('#sidebar .shelf-item'), 'empty'); assert.deepEqual(await stored(), []);
  }, { bare: true });
  await check('the sample can open shared playlists and delete kept ones', async () => {
    await click('Try the sample'); await until(() => !document.querySelector('.welcome') && document.querySelectorAll('.tile').length === 6 && document.querySelector('.person'), 'sample'); await click('Artists and genres'); await until(() => document.querySelectorAll('.genre-row').length > 2, 'its genres'); await click('Make a playlist'); await until(() => document.querySelectorAll('.track').length === 25, 'sample playlist');
    // The songs on screen say little: only new ones show that the sample's history is still there after a wrong file.
    await drop('photo.json', 'not music'); await until(() => /No listening history/.test(document.querySelector('dialog.sheet')?.innerText || ''), 'first refusal'); await click('Close');
    const before = await titles(); await click('Different songs'); await until(() => !document.querySelector('.loading'), 'different songs'); await sleep(200);
    assert.equal((await titles()).length, 25, 'the sample can still make playlists'); assert.notDeepEqual(await titles(), before);
    await click('Keep'); await until(() => [...document.querySelectorAll('button')].some((b) => b.textContent === 'Make another like this'), 'kept');
    await drop('photo.json', 'not music'); await until(() => /No listening history/.test(document.querySelector('dialog.sheet')?.innerText || ''), 'refusal'); await click('Close'); assert.equal((await titles()).length, 25, 'a wrong file leaves the sample alone'); assert.ok(await run(() => !!document.querySelector('.shelf-item')));
    await click('More'); await sleep(100); await click('Delete playlist'); await until(() => !document.querySelector('.shelf-item'), 'deleted');
    await drop('mix.playlist.json', JSON.stringify({ format: 'playlist-studio', version: 1, name: 'From Kim', tracks: [{ title: 'Z', artist: 'Q' }] })); await until(() => document.querySelector('.name')?.value === 'From Kim', 'shared');
  }, { bare: true });
  await check('no errors were logged', noErrors);

  for (const [ok, name] of results) console.log((ok ? 'ok    ' : 'FAIL  ') + name);
  const failed = results.filter((r) => !r[0]).length;
  console.log(`${results.length - failed} of ${results.length} passed`);
  app.exit(failed ? 1 : 0);
});
