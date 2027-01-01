/* What is likely to be opened next, got ready while nobody waits for anything. Free covers land on disk, for this start and the next ones. */

const CALM = 4000, REST = 1500; // milliseconds nothing was asked for before this goes on, and between two steps that asked someone
const AT_ONCE = 50; // a step that took less than this came from the disk
const ROW = 6; // albums an artist's page shows at first
const LONGEST = 120; // seconds a service that asks for a pause is waited for

export function createAhead({ artistPage, artistPhoto, artistImage, artwork, saveAlbum }, { calm = CALM, rest = REST } = {}) {
  let open = 0, last = 0, round = 0;
  const sleep = (ms) => new Promise((r) => { setTimeout(r, ms).unref(); });
  /** Counts what the page asks for, so that this never stands in its way. */
  const seen = (task) => async (...args) => {
    open++;
    try { return await task(...args); } finally { open--; last = Date.now(); }
  };
  /** Artists as { name, songs }, most important first. A newer list takes the place of an older one. */
  async function ahead(artists) {
    const mine = ++round, here = () => mine === round;
    /** One step, when the page is calm. Undefined when it failed: then it is asked for when someone wants to see it. */
    async function step(task) {
      while (here() && (open || Date.now() - last < calm)) await sleep(Math.min(calm, 500));
      if (!here()) return undefined;
      const from = Date.now(), found = await task().catch(() => undefined);
      if (Date.now() - from > AT_ONCE) await sleep(rest);
      return found;
    }
    for (const { name, songs } of artists) {
      const read = () => step(() => artistPage(name, { titles: songs }));
      let page = await read();
      // What was late is often there a little later, and a service that rests says for how many seconds.
      if (page?.pending.length) { await sleep(Math.min(page.again || 1, LONGEST) * rest); page = await read(); }
      const photo = await step(() => artistPhoto(name, songs[0]));
      if (photo) await step(() => artistImage(name, songs[0], photo.source));
      for (const title of songs) await step(() => artwork(name, title));
      // The list is the oldest first. The page shows the newest studio albums, and those with the songs someone plays.
      const albums = page?.albums || [], row = new Set([...albums.filter((a) => a.heard), ...albums.filter((a) => !a.other).slice(-ROW)]);
      for (const { id } of row) await step(() => saveAlbum(id));
      if (!here()) return;
    }
  }
  return { ahead, seen, stop: () => { round++; } };
}
