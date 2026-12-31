'use strict';
// Opens the real desktop app several times on one temporary profile, as separate programs, and checks what each run finds of
// what the run before it left behind. Started by start.js. Only this shows whether closing the window keeps the last change:
// inside one program the page's engine would live on and finish the work after its window is gone.
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const { app, BrowserWindow, shell } = require('electron');
const profile = app.getPath('userData'), step = +process.argv.find((a) => a.startsWith('--step='))?.slice(7), LEFT = path.join(profile, 'left.json');
if (!/playlist-studio-test-/.test(profile) || !step) { console.error('Run this with: npm run test:app'); process.exit(1); }
app.commandLine.appendSwitch('disable-renderer-backgrounding');
shell.openExternal = async () => {};
// Every outside service is so slow that no answer arrives while a step runs, and nothing reaches the network.
globalThis.fetch = (_url, { signal } = {}) => new Promise((_, reject) => signal?.addEventListener('abort', () => reject(signal.reason)));
app.whenReady().then(() => {
  require('electron').session.defaultSession.protocol.handle('https', () => new Response('', { status: 503 }));
  app.on('session-created', (session) => session.protocol.handle('https', () => new Promise(() => {}))); // that of the lookups
});
require('../../desktop/main.cjs');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let window, page;
const run = (fn, ...args) => page.executeJavaScript(`(${fn})(...${JSON.stringify(args)})`, true);
async function until(fn, what, ...args) {
  for (let i = 0; i < 120; i++) { const v = await run(fn, ...args).catch(() => null); if (v) return v; await sleep(50); }
  throw new Error('Timed out waiting for: ' + what);
}
const click = (text) => run((t) => {
  const b = [...document.querySelectorAll('button')].find((x) => x.offsetParent && (x.textContent.trim() === t || x.getAttribute('aria-label') === t));
  if (!b) throw new Error('No button: ' + t);
  b.click();
}, text);
const titles = () => run(() => [...document.querySelectorAll('.track-main b')].map((b) => b.textContent));
const recipe = () => run(async () => (await import('/src/ui/state.js')).state.draft.recipe);
const name = () => run(() => document.querySelector('.name').value);
const settled = (count) => until((n) => document.querySelectorAll('.track').length === n && !document.querySelector('.loading'), count + ' songs', count);
const typeName = async (text) => {
  await run(() => { const n = document.querySelector('.name'); n.focus(); n.select(); });
  await page.debugger.sendCommand('Input.insertText', { text });
};
/** Give the engine about a second of work, so what is saved now has to wait its turn. A quick save could win the race unaided. */
const keepBusy = () => run(async () => {
  const { ask, state } = await import('/src/ui/state.js'), one = () => ask('compose', { recipe: { ...state.draft.recipe, length: 200 } });
  const began = performance.now(); for (let i = 0; i < 20; i++) await one();
  const each = (performance.now() - began) / 20;
  for (let i = 0; i < 1000 / each; i++) one();
  return true;
});
/** The app opens on Home. The playlist being made is one click away. */
const openMake = async () => {
  await until(() => document.querySelector('.home') && document.querySelector('.nav[title="Make a playlist"]'), 'home');
  await click('Make a playlist');
};
const goOnline = (on) => run(async (value) => { const { online } = await import('/src/ui/state.js'); await (value ? online.answer(true) : online.set(false)); }, on);
const note = (value) => fs.writeFileSync(LEFT, JSON.stringify(value)), noted = () => JSON.parse(fs.readFileSync(LEFT, 'utf8'));
// How a run ends: as a person closes the window, or as if the power went, with no closing and no saving.
const close = () => window.close(), pullThePlug = () => process.kill(process.pid, 'SIGKILL');

const plays = [];
for (let d = 0; d < 100; d++) for (let i = 0; i < 12; i++) {
  const n = (d * 7 + i * 3) % 40;
  plays.push(['Artist ' + (n % 10), 'Song ' + n, d, i]);
}
for (let d = 0; d < 40; d++) plays.push(['Coldplay', 'Yellow', d, 20]);
for (let d = 0; d < 2; d++) plays.push(['Yello', 'Oh Yeah', d, 21]);
const history = plays.map(([artistName, trackName, d, i]) => ({
  endTime: new Date(Date.now() - d * 86400000 - i * 240000).toISOString().slice(0, 16).replace('T', ' '), artistName, trackName, msPlayed: 200000,
}));

const steps = [
  ['the song as typed is chosen, not an artist with a similar name', async () => {
    await until(() => document.querySelector('.welcome'), 'welcome');
    await run((text) => {
      const data = new DataTransfer();
      data.items.add(new File([text], 'StreamingHistory_music_0.json', { type: 'application/json' }));
      dispatchEvent(new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true }));
    }, JSON.stringify(history));
    await until(() => document.querySelector('dialog.sheet') && /Stay offline/.test(document.querySelector('dialog.sheet').innerText), 'import');
    await click('Stay offline'); await openMake(); await settled(25);
    await run(() => { const i = document.querySelector('.start input'); i.focus(); i.value = 'yellow'; i.dispatchEvent(new Event('input')); });
    await until(() => document.querySelectorAll('.results .result').length > 1, 'answers');
    assert.equal(await run(() => document.querySelector('.results [aria-selected=true] small').textContent), 'Coldplay');
    await run(() => { const i = document.querySelector('.start input'); i.value = ''; i.blur(); });
    // Take a song out, type half a name, and close in the middle of it.
    await sleep(400); const before = await titles(); await keepBusy();
    await run(() => document.querySelector('.track [aria-label^=Remove]').click()); await typeName('Half a na');
    note(before.slice(1)); return close;
  }],
  ['closing at once keeps a removed song out and a name that is still being typed', async () => {
    await openMake(); await settled(24); assert.equal(await name(), 'Half a na'); assert.deepEqual(await titles(), noted());
    await sleep(400);
    await run(() => { const i = document.querySelector('.length input[type=number]'); i.focus(); i.select(); });
    await page.debugger.sendCommand('Input.insertText', { text: '12' }); return close; // without leaving the field
  }],
  ['a length typed just before closing is kept, and the playlist is built from it', async () => {
    await openMake(); await until(() => document.querySelector('.track'), 'playlist'); assert.equal((await recipe()).length, 12); await settled(12);
    await goOnline(true);
    await run(() => { const r = document.querySelector('input[type=range]'); r.value = 2; r.dispatchEvent(new Event('change')); });
    await until(() => document.querySelector('.loading'), 'searching'); await sleep(1500);
    assert.ok(await run(() => !!document.querySelector('.loading')), 'still searching'); return close;
  }],
  ['a choice is kept when the window closes during a slow search, and the search goes on', async () => {
    await openMake(); await until(() => document.querySelector('.track'), 'playlist'); assert.equal((await recipe()).newness, 0.5);
    assert.equal(await run(() => document.querySelector('input[type=range]').value), '2'); await until(() => document.querySelector('.loading'), 'the search goes on');
    const { salt } = await recipe(); await click('Different songs'); await sleep(500); note(salt + 1); return close;
  }],
  ['“Different songs” is kept when the window closes before they arrive', async () => {
    await openMake(); await until(() => document.querySelector('.track'), 'playlist'); const { salt, avoid } = await recipe();
    assert.equal(salt, noted()); assert.ok(avoid.length > 0);
    await typeName('Typed, not finished'); await sleep(700); return pullThePlug;
  }],
  ['a name is saved while it is typed, even when the program is cut off', async () => {
    await openMake(); await until(() => document.querySelector('.track'), 'playlist'); assert.equal(await name(), 'Typed, not finished');
    await sleep(700); await typeName('Before Windows stops');
    window.emit('query-session-end', { preventDefault() {}, reasons: ['shutdown'] }); await sleep(150); return pullThePlug;
  }],
  ['the last change is stored when Windows shuts down', async () => {
    await openMake(); await until(() => document.querySelector('.track'), 'playlist'); assert.equal(await name(), 'Before Windows stops');
    return () => app.exit(0);
  }],
];

app.whenReady().then(async () => {
  if (step > steps.length) { console.log('That was all.'); return app.exit(0); }
  const [title, task] = steps[step - 1];
  const late = setTimeout(() => { console.log('FAIL  ' + title + '\n    The program did not end.'); app.exit(1); }, 25000);
  try {
    for (let i = 0; i < 100 && !page; i++) {
      await sleep(100); [window] = BrowserWindow.getAllWindows();
      if (window && !window.webContents.isLoading() && window.webContents.getURL()) page = window.webContents;
    }
    if (!page) throw new Error('The app did not start. Is Playlist Studio already open?');
    page.debugger.attach('1.3'); await page.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
    const end = await task(); console.log('ok    ' + title); end();
  } catch (error) { clearTimeout(late); console.log('FAIL  ' + title + '\n    ' + (error.stack || error)); app.exit(1); }
});
