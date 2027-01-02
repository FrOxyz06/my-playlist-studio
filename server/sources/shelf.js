import fs from 'node:fs/promises';
import path from 'node:path';

const FOLDERS = ['covers', 'photos'], OWN = /^[0-9a-f]{40}\.(jpg|img)$/; // the pictures this app writes, and no other file
const LIMIT = 300_000_000; // bytes, about ten thousand covers
const AFTER = 20000; // milliseconds after the start, when the first page has its pictures

/** The pictures that may be kept on disk. There is a limit to them: once after each start, those not used for the longest time go. */
export function createShelf(cacheDir, { limit = LIMIT, after = AFTER } = {}) {
  const used = new Set(); // since the start. These are or were on screen, so they stay
  const writing = new Set();
  /** A picture on disk, or null. Windows does not always note when a file was read, so its date is set here. */
  async function take(target) {
    const first = !used.has(target);
    used.add(target);
    const bytes = await fs.readFile(target).catch(() => null), now = new Date();
    if (bytes && first) fs.utimes(target, now, now).catch(() => {});
    return bytes;
  }
  async function put(target, bytes) {
    used.add(target);
    const written = fs.mkdir(path.dirname(target), { recursive: true }).then(() => fs.writeFile(target, bytes));
    writing.add(written);
    try { await written; } finally { writing.delete(written); }
    return bytes;
  }
  async function tidy() {
    const all = [];
    for (const name of FOLDERS) {
      const folder = path.join(cacheDir, name);
      if (!(await fs.lstat(folder).catch(() => null))?.isDirectory()) continue; // a link may lead out of the cache
      for (const entry of await fs.readdir(folder, { withFileTypes: true })) {
        if (!entry.isFile() || !OWN.test(entry.name)) continue;
        const target = path.join(folder, entry.name), about = await fs.stat(target).catch(() => null);
        if (about) all.push({ target, size: about.size, at: about.mtimeMs });
      }
    }
    let total = all.reduce((sum, f) => sum + f.size, 0);
    for (const { target, size } of all.sort((a, b) => a.at - b.at)) {
      if (total <= limit) return;
      if (used.has(target)) continue;
      await fs.unlink(target).then(() => { total -= size; }, () => {});
    }
  }
  setTimeout(() => tidy().catch(() => {}), after).unref();
  /** Waits for the pictures that are being written, so that none lands in a cache that was just emptied. */
  const written = async () => { while (writing.size) await Promise.allSettled(writing); };
  return { take, put, written };
}
