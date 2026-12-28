'use strict';
const { app, BrowserWindow, dialog, ipcMain, Menu, safeStorage, screen, shell } = require('electron');
const fs = require('node:fs/promises'), path = require('node:path');
const log = require('electron-log/main');

const ORIGIN = 'http://127.0.0.1:8791', MONTH = 30 * 86400000;
const CHROME = { dark: { color: '#1C1A21', symbolColor: '#EDEAF2' }, light: { color: '#E9E7EE', symbolColor: '#211E29' } };
const EXTERNAL = new Set(['accounts.spotify.com', 'open.spotify.com', 'www.spotify.com', 'support.spotify.com', 'developer.spotify.com', 'www.last.fm', 'www.youtube.com', 'music.youtube.com', 'console.cloud.google.com', 'listenbrainz.org', 'github.com']);
let window, server, awaiting = null; // the sign-in this app started, if any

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
const validSession = (s) => !!s && typeof s.access_token === 'string' && typeof s.refresh_token === 'string' && Number.isFinite(s.authorizedAt) && s.authorizedAt <= Date.now() && Date.now() - s.authorizedAt < MONTH;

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

  // Spotify sessions. File names match 1.x, so existing sign-ins carry over.
  const session = vault(at('spotify-session.bin')), accounts = vault(at('spotify-accounts.bin'));
  handle('session:load', async () => { const saved = await session.load().catch(() => null); if (saved && !validSession(saved)) { await session.clear(); return null; } return saved; });
  handle('session:save', async (value) => { if (!validSession(value)) throw new Error('Connect Spotify again to save this sign-in.'); await session.save(value); });
  handle('session:clear', () => session.clear());
  handle('accounts:load', async () => (await accounts.load()) || []);
  handle('accounts:save', async (list) => {
    if (!Array.isArray(list) || list.length > 10 || JSON.stringify(list).length > 200000 || list.some((a) => typeof a?.profile?.id !== 'string' || !a.profile.id || typeof a.clientId !== 'string' || typeof a.session?.access_token !== 'string' || typeof a.session.refresh_token !== 'string' || !Number.isFinite(a.session.authorizedAt))) throw new Error('Invalid saved accounts.');
    await accounts.save(list);
  });

  // YouTube. 1.x kept only the Google client in youtube-client.bin; 2.0 keeps it with the resumable save.
  const store = vault(at('youtube.bin')), oldClient = vault(at('youtube-client.bin'));
  const youtube = require('./youtube.cjs').createYouTube({
    openExternal: (url) => shell.openExternal(url),
    store: { load: async () => (await store.load().catch(() => null)) || { config: await oldClient.load().catch(() => null) }, save: store.save },
    onProgress: (value) => { if (window && !window.isDestroyed()) window.webContents.send('youtube:progress', value); },
  });
  const actions = ['status', 'configure', 'connect', 'cancel', 'disconnect', 'search', 'lookup', 'save', 'resume', 'abandon'];
  handle('youtube', async (action, value) => {
    if (!actions.includes(action)) return { ok: false, error: 'Unknown YouTube step.' };
    try { return { ok: true, value: await youtube[action](value) }; } catch (error) { return { ok: false, error: error.message, quota: !!error.quota, unfinished: !!error.unfinished }; }
  });
  handle('chrome:appearance', (name) => { if (CHROME[name]) { window.setTitleBarOverlay({ ...CHROME[name], height: 48 }); window.setBackgroundColor(CHROME[name].color); } });
  handle('open', (url) => external(url));
  handle('data:forget', async () => { await youtube.abandon(); await window.webContents.session.clearCache(); });

  const { createServer } = await import('../server/server.js');
  server = createServer({ dataDir: data, onCallback: (search) => {
    // Only the sign-in started here may reload the page. Old tabs and other sites cannot.
    if (!awaiting || new URLSearchParams(search).get('state') !== awaiting || !window || window.isDestroyed()) return false;
    awaiting = null;
    window.loadURL(ORIGIN + '/' + search); window.show(); window.focus();
    return true;
  } });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(8791, '127.0.0.1', resolve); });

  window = new BrowserWindow({
    ...(await savedBounds(at('window.json'))), minWidth: 760, minHeight: 560, title: 'Playlist Studio', show: false,
    backgroundColor: CHROME.dark.color, titleBarStyle: 'hidden', titleBarOverlay: { ...CHROME.dark, height: 48 },
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), nodeIntegration: false, contextIsolation: true, sandbox: true, spellcheck: false },
  });
  window.once('ready-to-show', () => window.show());
  window.on('close', () => { if (!window.isMinimized()) try { require('node:fs').writeFileSync(at('window.json'), JSON.stringify({ ...window.getNormalBounds(), maximized: window.isMaximized() })); } catch { /* position is a nicety */ } });
  window.webContents.setWindowOpenHandler(({ url }) => { external(url); return { action: 'deny' }; });
  window.webContents.on('will-navigate', (event, url) => { if (new URL(url).origin !== ORIGIN) { event.preventDefault(); external(url); } });
  window.webContents.session.setPermissionRequestHandler((_contents, permission, callback) => callback(permission === 'clipboard-sanitized-write'));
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

function external(url) { try { const u = new URL(url); if (u.protocol === 'https:' && EXTERNAL.has(u.hostname)) { if (u.hostname === 'accounts.spotify.com' && u.searchParams.has('redirect_uri')) awaiting = u.searchParams.get('state'); shell.openExternal(u.href); } } catch { /* not a link */ } }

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
