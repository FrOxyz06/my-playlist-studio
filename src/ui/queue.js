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
