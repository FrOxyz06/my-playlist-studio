'use strict';

/**
 * Hold the window open until the page has written its last change, so closing right after an edit loses nothing.
 * `ask` tells the page to finish and resolves when it has. A page that is stuck or gone cannot keep the window open.
 */
function saveBeforeClosing(window, ask, { limit = 2000 } = {}) {
  let state = 'open';
  window.on('close', (event) => {
    if (state === 'saved' || window.webContents.isCrashed()) return;
    event.preventDefault();
    if (state === 'saving') return;
    state = 'saving';
    let timer;
    const late = new Promise((resolve) => { timer = setTimeout(resolve, limit); });
    Promise.race([Promise.resolve().then(ask).catch(() => {}), late]).then(() => {
      clearTimeout(timer);
      state = 'saved';
      if (!window.isDestroyed()) window.close();
    });
  });
  // Windows is shutting down and may not wait for a close, so the page starts storing now. It may also be called off.
  window.on('query-session-end', () => {
    if (state === 'open' && !window.webContents.isCrashed()) Promise.resolve().then(ask).catch(() => {});
  });
}
module.exports = { saveBeforeClosing };
