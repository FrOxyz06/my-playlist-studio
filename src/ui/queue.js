/**
 * A short line for slow requests: at most `limit` at once. Whoever stopped wanting an answer leaves the line without asking,
 * so songs that left the screen neither hold up those on it nor stay in memory. Resolves to null for them.
 * `ahead` is for the one picture that matters most: it does not queue behind a page of small ones.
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
  return (run, wanted = () => true, { ahead = false } = {}) => new Promise((done) => {
    line[ahead ? 'unshift' : 'push']({ run, wanted, done });
    next();
  });
}
