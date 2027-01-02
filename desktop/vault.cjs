'use strict';
const files = require('node:fs/promises');

/**
 * One small encrypted JSON file. Writes are queued and atomic, so a crash cannot leave half a token behind.
 *
 * `load` tells three things apart. No file is null. A file that cannot be read right now is an error, so nobody takes it for an empty one
 * and writes over it. One that can be read but no longer makes sense never will again: it is put aside, and the answer is null.
 */
exports.createVault = (file, { safeStorage, fs = files, warn = () => {} }) => {
  const aside = file + '.unreadable';
  let queue = Promise.resolve();
  const run = (task) => { const result = queue.then(task); queue = result.catch(() => {}); return result; };
  const available = () => { if (!safeStorage.isEncryptionAvailable()) throw new Error('Windows secure storage is unavailable, so the saved sign-in cannot be used.'); };
  return {
    load: () => run(async () => {
      let bytes;
      try { bytes = await fs.readFile(file); } catch (error) {
        if (error.code === 'ENOENT') return null;
        throw new Error('The saved sign-in could not be read just now. Nothing was changed. Try again in a moment.', { cause: error });
      }
      available();
      try { return JSON.parse(safeStorage.decryptString(bytes)); } catch {
        await fs.rename(file, aside);
        warn('A saved sign-in could not be decrypted and was put aside');
        return null;
      }
    }),
    save: (value) => run(async () => {
      available();
      await fs.writeFile(file + '.tmp', safeStorage.encryptString(JSON.stringify(value)));
      await fs.rename(file + '.tmp', file);
    }),
    /** Also what was put aside: whoever signs out wants nothing left. */
    clear: () => run(() => Promise.all([file, aside].map((name) => fs.rm(name, { force: true })))),
  };
};
