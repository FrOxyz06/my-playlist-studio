'use strict';
const { app, BrowserWindow, dialog, ipcMain, Menu, net, safeStorage, screen, session: sessions, shell } = require('electron');
const crypto = require('node:crypto'), fs = require('node:fs/promises'), path = require('node:path');
const log = require('electron-log/main');

const ORIGIN = 'http://127.0.0.1:8791';
const CHROME = { dark: { color: '#1C1A21', symbolColor: '#EDEAF2' }, light: { color: '#E9E7EE', symbolColor: '#211E29' } };
let window, server;

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (window) { window.restore(); window.focus(); } });
  app.whenReady().then(start).catch((error) => {
    log.error('Startup failed', error.code || error.message);
    dialog.showErrorBox('Playlist Studio could not start', error.code === 'EADDRINUSE' ? 'Another copy is already using port 8791. Close the browser version, then open Playlist Studio again.' : error.message);
    app.quit();
  });
}

/** One small encrypted JSON file. Writes are queued and atomic, so a crash cannot leave half a token behind. */
function vault(file) {
  let queue = Promise.resolve();
  const run = (task) => { const result = queue.then(task); queue = result.catch(() => {}); return result; };
  return {
    load: () => run(async () => {
      try { return JSON.parse(safeStorage.decryptString(await fs.readFile(file))); } catch (error) { if (error.code === 'ENOENT') return null; throw new Error('Saved sign-in details could not be read. Connect again.'); }
    }),
    save: (value) => run(async () => {
      if (!safeStorage.isEncryptionAvailable()) throw new Error('Windows secure storage is unavailable, so sign-in cannot be saved.');
      await fs.writeFile(file + '.tmp', safeStorage.encryptString(JSON.stringify(value)));
      await fs.rename(file + '.tmp', file);
    }),
    clear: () => run(() => fs.rm(file, { force: true })),
  };
}

function handle(channel, run) {
  ipcMain.handle(channel, (event, ...args) => {
    const frame = event.senderFrame;
    if (!window || event.sender !== window.webContents || frame !== window.webContents.mainFrame || new URL(frame.url).origin !== ORIGIN) throw new Error('Untrusted request.');
    return run(...args);
  });
}

async function start() {
  app.setAppUserModelId('com.froxyz.playliststudio');
  const data = app.getPath('userData'), at = (name) => path.join(data, name);
  await fs.mkdir(data, { recursive: true });

  // Spotify. Tokens stay in this process; the page only gets answers. File names match 1.x, so sign-ins carry over.
  const { createSpotifySession, SPOTIFY_ACTIONS } = await import('../src/core/spotify.js');
  const session = vault(at('spotify-session.bin')), accounts = vault(at('spotify-accounts.bin'));
  let pending = null; // the sign-in under way, if any
  const spotify = createSpotifySession({
    fetch: (url, options) => net.fetch(url, { ...options, credentials: 'omit', redirect: 'error' }),
    open: (url) => shell.openExternal(url),
    store: { load: () => session.load().catch(() => null), save: session.save, clear: session.clear, loadAccounts: () => accounts.load().catch(() => null), saveAccounts: accounts.save, loadPending: () => pending, savePending: (value) => { pending = value; } },
  });
  handle('spotify', async (action, value) => {
    if (!SPOTIFY_ACTIONS.includes(action)) return { ok: false, error: 'Unknown Spotify step.' };
    try { return { ok: true, value: await spotify[action](value), status: spotify.status() }; } catch (error) { return { ok: false, error: error.message, code: error.status, ambiguous: !!error.ambiguous, status: spotify.status() }; }
  });

  // YouTube. 1.x kept only the Google client in youtube-client.bin; 2.0 keeps it with the resumable save.
  const store = vault(at('youtube.bin')), oldClient = vault(at('youtube-client.bin'));
  const youtube = require('./youtube.cjs').createYouTube({
    openExternal: (url) => shell.openExternal(url),
    store: { load: async () => (await store.load().catch(() => null)) || { config: await oldClient.load().catch(() => null) }, save: store.save },
    onProgress: (value) => { if (window && !window.isDestroyed()) window.webContents.send('youtube:progress', value); },
  });
  setInterval(() => youtube.status().catch(() => {}), 6 * 3600000).unref(); // also drops what may no longer be kept
  const actions = ['status', 'configure', 'connect', 'cancel', 'disconnect', 'search', 'videos', 'lookup', 'save', 'resume', 'abandon'];
  handle('youtube', async (action, value) => {
    if (!actions.includes(action)) return { ok: false, error: 'Unknown YouTube step.' };
    try { return { ok: true, value: await youtube[action](value) }; } catch (error) { return { ok: false, error: error.message, quota: !!error.quota, unfinished: !!error.unfinished, gone: !!error.gone, known: error.known, changes: error.changes, shown: error.shown, url: error.url, off: !!error.off }; }
  });
  handle('chrome:appearance', (name) => { if (CHROME[name]) { window.setTitleBarOverlay({ ...CHROME[name], height: 48 }); window.setBackgroundColor(CHROME[name].color); } });
  handle('open', (url) => external(url));
  handle('open:website', (url) => external(url, true));
  const lookups = require('./lookups.cjs').createLookups(sessions);
  handle('data:forget', async () => { await youtube.forget(); await window.webContents.session.clearCache(); await lookups.forget(); });

  // Other programs on this computer can reach the local server too. Only this window knows the secret it asks for.
  const { createServer } = await import('../server/server.js'), secret = crypto.randomBytes(32).toString('base64url');
  server = createServer({ dataDir: data, secret, fetch: lookups.fetch, keys: await lastfmKeys(at), onCallback: (search) => {
    if (!window || window.isDestroyed() || !spotify.expects(search)) return false;
    const report = (result) => { if (!window.isDestroyed()) { window.webContents.send('spotify:returned', { ...result, status: spotify.status() }); window.show(); window.focus(); } };
    spotify.finish(search).then((target) => report({ ok: true, target }), (error) => report({ ok: false, error: error.message }));
    return true;
  } });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(8791, '127.0.0.1', resolve); });

  window = new BrowserWindow({
    ...(await savedBounds(at('window.json'))), minWidth: 760, minHeight: 560, title: 'Playlist Studio', show: false,
    backgroundColor: CHROME.dark.color, titleBarStyle: 'hidden', titleBarOverlay: { ...CHROME.dark, height: 48 },
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), nodeIntegration: false, contextIsolation: true, sandbox: true, webviewTag: false, spellcheck: false, devTools: !app.isPackaged },
  });
  window.once('ready-to-show', () => window.show());
  window.on('close', () => { if (!window.isMinimized()) try { require('node:fs').writeFileSync(at('window.json'), JSON.stringify({ ...window.getNormalBounds(), maximized: window.isMaximized() })); } catch { /* position is a nicety */ } });
  const written = []; // whoever waits for the page to have stored everything
  handle('closing:saved', () => { for (const done of written.splice(0)) done(); });
  handle('window:close', () => window.close());
  require('./closing.cjs').saveBeforeClosing(window, () => new Promise((resolve) => { written.push(resolve); window.webContents.send('closing'); }));
  window.webContents.setWindowOpenHandler(({ url }) => { external(url).catch(() => {}); return { action: 'deny' }; });
  window.webContents.on('will-navigate', (event, url) => { if (new URL(url).origin !== ORIGIN) { event.preventDefault(); external(url).catch(() => {}); } });
  const browser = window.webContents.session, permitted = (permission) => permission === 'clipboard-sanitized-write';
  browser.setPermissionRequestHandler((_contents, permission, callback) => callback(permitted(permission)));
  browser.setPermissionCheckHandler((_contents, permission) => permitted(permission));
  browser.webRequest.onBeforeSendHeaders({ urls: [ORIGIN + '/api/*'] }, (details, callback) => callback({ requestHeaders: { ...details.requestHeaders, 'X-Studio-Secret': secret } }));
  Menu.setApplicationMenu(null);

  const updateDialog = require('./update-dialog.cjs').createUpdateDialog();
  const updates = require('./updates.cjs').setupUpdates({ updater: require('electron-updater').autoUpdater, dialog: updateDialog, getWindow: () => window, log, enabled: app.isPackaged, silentStartup: true });
  handle('updates:respond', (id, response) => updateDialog.respond(id, response));
  handle('updates:status', () => ({ ...updates.status(), current: app.getVersion() }));
  handle('updates:check', () => updates.check(true));

  await window.loadURL(ORIGIN + '/');
  window.show();
  setTimeout(() => updates.check(false), 8000).unref();
  setInterval(() => updates.check(false), 6 * 3600000).unref();
}

/** Opens an address in the system's browser: one of a service the app knows, or an artist's website when that is what was clicked. */
async function external(address, isWebsite = false) {
  const { knownLink, website } = await import('../src/core/links.js'), url = isWebsite ? website(address)?.url : knownLink(address);
  if (url) await shell.openExternal(url);
  return !!url;
}

/** The Last.fm key, encrypted. Earlier versions kept it in a plain file, which is moved here and removed. */
async function lastfmKeys(at) {
  const store = vault(at('lastfm.bin')), plain = at('lastfm.local.json'), { readKey, removeKey } = await import('../server/lastfm.js');
  const keys = { read: async () => (await store.load().catch(() => null))?.apiKey || null, save: (apiKey) => store.save({ apiKey }), remove: async () => { await store.clear(); await removeKey(plain); } };
  const old = await readKey(plain);
  if (old) try { await keys.save(old); await removeKey(plain); } catch (error) { log.warn('The Last.fm key could not be encrypted', error.code || 'unavailable'); }
  return keys;
}

async function savedBounds(file) {
  const fallback = { width: 1280, height: 860 };
  try {
    const { x, y, width, height } = JSON.parse(await fs.readFile(file, 'utf8'));
    if (![x, y, width, height].every(Number.isFinite)) return fallback;
    const visible = screen.getAllDisplays().some(({ workArea: a }) => x < a.x + a.width - 80 && x + width > a.x + 80 && y >= a.y - 10 && y < a.y + a.height - 80);
    return visible ? { x, y, width, height } : { width, height };
  } catch { return fallback; }
}

app.on('window-all-closed', () => app.quit());
app.on('before-quit', () => { if (server?.listening) server.close(); });
