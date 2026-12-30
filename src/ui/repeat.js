/**
 * Runs a task one at a time. Asked again meanwhile, it runs once more afterwards, because what it works on may have changed.
 * That second run is `fresh` if any of the calls it stands for was.
 */
export function repeating(task) {
  let running = null, next = null;
  return function run(fresh = false) {
    if (running) { next = { fresh: fresh || !!next?.fresh }; return running; }
    return (running = Promise.resolve(task(fresh)).finally(() => {
      const then = next;
      running = next = null;
      if (then) run(then.fresh);
    }));
  };
}
