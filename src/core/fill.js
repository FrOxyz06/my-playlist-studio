/* Filling in the genres of many artists from a service that answers for a group at a time. No network here: `ask` does that. */

const GROUP = 25, SLOW_GROUP = 5, TRIES = 3, GIVE_UP = 3;

/**
 * Asks about every artist `next(amount, skip)` offers, best first, until there are none. New artists may turn up on the way.
 * First everyone gets the quick question. Those it did not settle are asked about again, a few at a time, with the slow one.
 * - `ask(artists, deep)` returns, per artist, { genres }, { more: true } or { failed: true, wait }. It throws when nothing answers.
 * - `found(entries)` hears each group's genres as [key, genres]. Nothing else is ever handed over, so a failure is never kept as an answer.
 * - `report({ done, total, failed })` follows every group.
 * - `pause(seconds)` waits, and says whether to go on.
 */
export async function fillGenres({ next, ask, found, report, pause }) {
  const settled = new Set(), lost = new Set(), unsure = [];
  let failed = 0, silent = 0;
  const skip = () => new Set([...settled, ...lost, ...unsure.map((a) => a.key)]);
  const tell = () => { const done = settled.size + failed; report({ done, total: done + unsure.length + next(Infinity, skip()).length, failed }); };

  /** One group, asked again while a service says "slow down". Returns the artists that still have no answer. */
  async function settle(group, deep) {
    let left = group;
    for (let tries = 1; left.length; tries++) {
      let answers = null;
      try { answers = await ask(left, deep); silent = 0; } catch { if (++silent >= GIVE_UP) return null; }
      if (answers) {
        const entries = [], again = [];
        left.forEach((artist, i) => {
          const { genres, more, failed: missed } = answers[i] || { failed: true };
          if (missed) again.push(artist);
          else if (more && !deep) unsure.push(artist);
          else { settled.add(artist.key); if (genres?.length) entries.push([artist.key, genres]); }
        });
        if (entries.length) await found(entries);
        left = again;
      }
      if (!left.length || tries === TRIES) break;
      const wait = Math.max(2 * tries, ...(answers || []).map((a) => a?.wait || 0));
      if (!(await pause(Math.min(wait, 120)))) return null;
    }
    if (deep) for (const a of left) { lost.add(a.key); failed++; } else unsure.push(...left);
    return left;
  }

  for (;;) {
    const quick = next(GROUP, skip()), deep = !quick.length;
    const group = deep ? unsure.splice(0, SLOW_GROUP) : quick;
    if (!group.length || !(await pause(0))) break;
    if ((await settle(group, deep)) === null) { failed += group.filter((a) => !settled.has(a.key) && !unsure.includes(a)).length; tell(); break; }
    tell();
  }
  return { done: settled.size, failed };
}
