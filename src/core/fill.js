/* Filling in the genres of many artists from services that answer for a group at a time. No network here: `ask` does that. */

const GROUP = 25, SLOW_GROUP = 5; // artists per question
const SILENT = 3; // groups in a row without one answer, before it is taken for "offline"
const PATIENCE = 30, LATER = 60, LONGEST = 900; // seconds

/**
 * Asks about every artist `next(amount, skip)` offers, most played first, until there are none. New artists may turn up on the way.
 * First everyone gets the quick question. Those it did not settle are asked about again, a few at a time, with the slow one. An artist
 * whose question failed steps aside for a while, so nobody waits for them, and comes back; nobody is ever given up.
 * - `ask(artists, deep)` returns, per artist, { genres }, { more: true } or { failed: true, wait }, or throws when nothing answers.
 * - `found(entries)` hears each group's genres as [key, genres]. Nothing else is ever handed over, so a failure is never kept as an answer.
 * - `report({ done, total, failed })` follows every group. `failed` counts who is still without an answer after a failure.
 * - `pause(seconds)` waits, and says whether to go on.
 * - `state` carries on from an earlier run: who is settled, and who stepped aside.
 * Returns { done, failed, again }: `again` is after how many seconds another run makes sense, or 0 when everyone is settled.
 */
export async function fillGenres({ next, ask, found, report, pause, now = Date.now, state = {} }) {
  const settled = (state.settled ??= new Set()), aside = (state.aside ??= new Map()); // key → { artist, deep, at, tries }
  let silent = 0;
  const skip = () => new Set([...settled, ...aside.keys()]);
  const failed = () => [...aside.values()].filter((a) => a.tries).length;
  const tell = () => report({ done: settled.size, total: settled.size + aside.size + next(Infinity, skip()).length, failed: failed() });
  const end = (again) => ({ done: settled.size, failed: failed(), again });

  const stepAside = (artist, deep, wait) => {
    const tries = (aside.get(artist.key)?.tries || 0) + 1, longer = Math.min(LONGEST, 5 * 2 ** tries);
    aside.set(artist.key, { artist, tries, deep, at: now() + 1000 * Math.max(longer, Math.min(wait, 4 * 3600)) });
  };
  async function settle(group, deep) {
    const answers = (await Promise.resolve(ask(group, deep)).catch(() => null)) || [], entries = [];
    let heard = false;
    group.forEach((artist, i) => {
      const { genres, more, failed: missed, wait = 0 } = answers[i] || { failed: true };
      if (missed && !deep && wait > PATIENCE) { // a service rests for long. The slow way asks others, so it need not wait
        aside.set(artist.key, { artist, deep: true, at: 0, tries: 0 }); heard = true;
      } else if (missed) stepAside(artist, deep || (aside.get(artist.key)?.tries || 0) > 0, wait);
      else if (more && !deep) { aside.set(artist.key, { artist, deep: true, at: 0, tries: 0 }); heard = true; } else {
        aside.delete(artist.key); settled.add(artist.key); heard = true;
        if (genres?.length) entries.push([artist.key, genres]);
      }
    });
    silent = heard ? 0 : silent + 1;
    if (entries.length) await found(entries);
  }
  /** Who stepped aside and may be asked again now, those with the fewest failures first, so a hopeless case blocks nobody. */
  const due = (deep, amount) => [...aside.values()].filter((a) => a.deep === deep && a.at <= now())
    .sort((a, b) => a.tries - b.tries).slice(0, amount).map((a) => a.artist);

  while (await pause(0)) {
    const back = due(false, GROUP), quick = [...back, ...next(GROUP - back.length, skip())];
    const group = quick.length ? quick : due(true, SLOW_GROUP);
    if (group.length) {
      await settle(group, !quick.length);
      tell();
      if (silent >= SILENT) return end(LATER);
      continue;
    }
    if (!aside.size) return end(0);
    const wait = Math.ceil((Math.min(...[...aside.values()].map((a) => a.at)) - now()) / 1000);
    if (wait > PATIENCE) return end(wait);
    if (!(await pause(Math.max(1, wait)))) break;
  }
  return end(0);
}
