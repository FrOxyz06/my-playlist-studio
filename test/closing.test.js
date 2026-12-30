import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import { test } from 'node:test';

const { saveBeforeClosing } = createRequire(import.meta.url)('../desktop/closing.cjs'), sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** Behaves like Electron's window: close() asks, and only closes when nobody objects. */
function fakeWindow({ crashed = false } = {}) {
  const w = Object.assign(new EventEmitter(), { closed: false, webContents: { isCrashed: () => crashed }, isDestroyed: () => w.closed, close() { let held = false; w.emit('close', { preventDefault: () => { held = true; } }); if (!held) w.closed = true; } });
  return w;
}
test('closing waits for the last change to be written, once', async () => {
  const w = fakeWindow(); let done, asked = 0;
  saveBeforeClosing(w, () => { asked++; return new Promise((r) => { done = r; }); });
  w.close(); w.close(); await sleep(10); assert.equal(w.closed, false); assert.equal(asked, 1);
  done(); await sleep(10); assert.equal(w.closed, true);
});
test('a page that is stuck, failing or gone never keeps the window open', async () => {
  const stuck = fakeWindow(), failing = fakeWindow(), gone = fakeWindow({ crashed: true });
  saveBeforeClosing(stuck, () => new Promise(() => {}), { limit: 40 }); stuck.close(); await sleep(10); assert.equal(stuck.closed, false); await sleep(60); assert.equal(stuck.closed, true);
  saveBeforeClosing(failing, () => { throw new Error('x'); }); failing.close(); await sleep(10); assert.equal(failing.closed, true);
  saveBeforeClosing(gone, () => new Promise(() => {})); gone.close(); assert.equal(gone.closed, true);
});
test('when Windows shuts down, the page is told to store its last change, without holding Windows up', async () => {
  const w = fakeWindow(); let asked = 0, held = false;
  saveBeforeClosing(w, () => { asked++; return Promise.resolve(); });
  w.emit('query-session-end', { preventDefault() { held = true; } }); await sleep(10);
  assert.equal(asked, 1); assert.equal(held, false); assert.equal(w.closed, false, 'someone may still cancel the shutdown');
  w.close(); await sleep(10); assert.equal(asked, 2); assert.equal(w.closed, true);
});
