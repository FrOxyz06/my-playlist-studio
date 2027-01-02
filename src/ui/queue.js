/**
 * A short line for slow requests: at most `limit` at once. Whoever stopped wanting an answer leaves the line without asking,
 * so songs that left the screen neither hold up those on it nor stay in memory. Resolves to null for them.
 * `ahead` is a number: who has a higher one goes before all with a lower one. Equals go in the order they came.
 */
export function createQueue(limit) {
  let line = [], running = 0;
  const next = () => {
    line = line.filter((entry) => entry.wanted() || void entry.done(null));
    while (running < limit && line.length) {
      const { run, done } = line.shift();
      running++;
      Promise.resolve().then(run).catch(() => null).then((value) => { running--; done(value); next(); });
    }
  };
  return (run, wanted = () => true, { ahead = 0 } = {}) => new Promise((done) => {
    const at = line.findIndex((other) => other.ahead < Number(ahead));
    line.splice(at < 0 ? line.length : at, 0, { run, wanted, done, ahead: Number(ahead) });
    next();
  });
}

/** The answer for what is still under way. */
export const LATE = Symbol('late');
const UNDER_WAY = 15000, ROUND = 300, LONGEST = 1000; // milliseconds it is waited for, and the first and the longest pause between two times of asking
/**
 * Asks in a `line` until there is an answer other than LATE, which is given back when none came in time. Between two times others have
 * their turn. "Not yet" comes quickly, so a whole page is asked for at once and each picture is fetched soon after it is there. The pauses get a little longer.
 */
export async function arriving(line, ask, { wanted, ahead, until = Date.now() + UNDER_WAY, wait = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  let pause = ROUND, took = 0;
  for (let again = 0; ; again++) {
    const answer = await line(async () => {
      const from = Date.now(), found = await ask(again);
      took = Date.now() - from;
      return found;
    }, wanted, { ahead });
    if (answer !== LATE) return answer;
    const rest = took < pause ? pause : 0;
    if (Date.now() + rest > until || wanted?.() === false) return LATE;
    if (rest) { await wait(rest); pause = Math.min(pause * 1.5, LONGEST); }
  }
}
