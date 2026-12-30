/**
 * At most `most` tasks at the same time, the others in the order they came. The browser has six connections to the local service. Pictures
 * from a slow service would take them all, and then a search or the switch that turns lookups off would have to wait.
 * `ahead` is for the one picture that matters most: it does not queue behind a page of small ones.
 */
export function createTurns(most) {
  const waiting = [];
  let busy = 0;
  const next = () => {
    if (busy === most || !waiting.length) return;
    busy++;
    const { task, resolve, reject } = waiting.shift();
    Promise.resolve().then(task).then(resolve, reject).finally(() => { busy--; next(); });
  };
  return (task, { ahead = false } = {}) => new Promise((resolve, reject) => {
    waiting[ahead ? 'unshift' : 'push']({ task, resolve, reject });
    next();
  });
}
