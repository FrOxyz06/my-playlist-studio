// A small IndexedDB in memory, with what the app uses of it. Transactions run one after another, and one that fails changes nothing.
export function createStorage() {
  const kept = new Map(); // database → store → key → value
  const storage = {
    kept,
    /** ({ what, database, store, key }) → an error, to let that step fail. `what`: read, write, commit, open or delete. */
    refuse: () => null,
    blocked: false, // somebody else has version 1's database open
    /** As on a new computer. What was still being written is finished first. */
    async reset() {
      storage.refuse = () => null; storage.blocked = false;
      for (let last = null; last !== line;) { last = line; await last; await new Promise((r) => { setTimeout(r, 5); }); }
      for (const [name, stores] of kept) if (name === 'playlist-studio') for (const s of stores.values()) s.clear(); else kept.delete(name);
    },
  };
  const check = (what, more) => { const error = storage.refuse({ what, ...more }); if (error) throw error; };
  const answer = (request, run) => setImmediate(() => {
    try { request.result = run(); } catch (error) { request.error = error; return request.onerror?.(); }
    request.onsuccess?.();
  });
  let line = Promise.resolve();
  function transaction(database, names) {
    const list = [names].flat(), todo = [], copy = new Map(), t = { error: null };
    const store = (name) => {
      const add = (what, key, run) => { const request = {}; todo.push({ request, run: () => { check(what, { database, store: name, key }); return run(copy.get(name)); } }); return request; };
      return {
        get: (key) => add('read', key, (s) => structuredClone(s.get(key))), getAll: () => add('read', undefined, (s) => structuredClone([...s.values()])),
        put(value, key) { const mine = structuredClone(value); return add('write', key, (s) => { s.set(key, mine); }); },
        delete: (key) => add('write', key, (s) => { s.delete(key); }), clear: () => add('write', undefined, (s) => s.clear()),
        openCursor() { // goes through the keys, with one request that succeeds again and again
          const request = {}; let keys = null;
          const step = () => todo.push({ request, run: () => { keys ??= [...copy.get(name).keys()]; const key = keys.shift(); return key === undefined ? null : { value: copy.get(name).get(key), update: (v) => copy.get(name).set(key, v), continue: step }; } });
          step(); return request;
        },
      };
    };
    t.objectStore = store;
    line = line.then(async () => {
      const real = kept.get(database);
      for (const name of list) copy.set(name, new Map(real.get(name)));
      await new Promise((r) => { setImmediate(r); });
      try {
        while (todo.length) {
          const { request, run } = todo.shift();
          try { request.result = run(); } catch (error) { request.error = error; request.onerror?.(); throw error; }
          request.onsuccess?.();
          await new Promise((r) => { setImmediate(r); }); // whoever waited may ask for more
        }
        check('commit', { database, store: list.join() });
        for (const [name, values] of copy) real.set(name, values);
        t.oncomplete?.();
      } catch (error) { t.error = error; t.onabort?.(); }
    });
    return t;
  }
  storage.indexedDB = {
    databases: async () => { check('open', {}); return [...kept.keys()].map((name) => ({ name })); },
    open(name) {
      const request = {};
      setImmediate(() => {
        try { check('open', { database: name }); } catch (error) { request.error = error; return request.onerror?.(); }
        request.result = { transaction: (names) => transaction(name, names), objectStoreNames: { contains: (s) => !!kept.get(name)?.has(s) }, createObjectStore: (s) => kept.get(name).set(s, new Map()), close() {} };
        if (!kept.has(name)) { kept.set(name, new Map()); request.onupgradeneeded?.(); }
        request.onsuccess?.();
      });
      return request;
    },
    deleteDatabase(name) {
      const request = {};
      if (storage.blocked) setImmediate(() => request.onblocked?.());
      else answer(request, () => { check('delete', { database: name }); kept.delete(name); });
      return request;
    },
  };
  return storage;
}
