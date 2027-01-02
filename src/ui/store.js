// On-device storage. 2.0 uses its own database and copies 1.x data into it, leaving the original untouched
// until the owner clears their history.
const NAME = 'playlist-studio', OLD = 'playlist-studio-history';

const wrap = (request) => new Promise((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
let opening;
function open() {
  opening ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(NAME, 1);
    request.onupgradeneeded = () => { for (const store of ['kv', 'playlists', 'matches']) request.result.createObjectStore(store); };
    request.onsuccess = () => { request.result.onclose = () => { opening = null; }; resolve(request.result); };
    request.onerror = () => { opening = null; reject(request.error); }; // the next question tries again
  });
  return opening;
}
const ended = (transaction) => new Promise((resolve, reject) => {
  transaction.oncomplete = () => resolve();
  transaction.onabort = () => reject(transaction.error || new Error('This computer could not store it.'));
});
const on = async (store, mode, run) => {
  const transaction = (await open()).transaction(store, mode), end = mode === 'readwrite' && ended(transaction);
  if (end) end.catch(() => {}); // the request that failed is heard first
  const result = await run(transaction.objectStore(store));
  await end;
  return result;
};
export const get = (store, key) => on(store, 'readonly', (s) => wrap(s.get(key)));
export const all = (store) => on(store, 'readonly', (s) => wrap(s.getAll()));
export const put = (store, key, value) => on(store, 'readwrite', (s) => wrap(s.put(value, key)));
export const remove = (store, key) => on(store, 'readwrite', (s) => wrap(s.delete(key)));
/** Go through everything in a store. `edit` returns the new value, or null to leave it as it is. */
export const change = (store, edit) => on(store, 'readwrite', (s) => new Promise((resolve, reject) => {
  const request = s.openCursor();
  request.onerror = () => reject(request.error);
  request.onsuccess = () => {
    const cursor = request.result;
    if (!cursor) return resolve();
    const next = edit(cursor.value);
    if (next) cursor.update(next);
    cursor.continue();
  };
}));
/** Several values that belong together: afterwards all of them are there, or none. `undefined` takes one away. */
export async function putAll(store, values) {
  const transaction = (await open()).transaction(store, 'readwrite'), end = ended(transaction), into = transaction.objectStore(store);
  for (const [key, value] of Object.entries(values)) value === undefined ? into.delete(key) : into.put(value, key);
  return end;
}
/** Empty everything at once, or nothing. What is still to be deleted elsewhere is written down in the same step. */
export async function empty(left) {
  const stores = ['kv', 'playlists', 'matches'], transaction = (await open()).transaction(stores, 'readwrite'), end = ended(transaction);
  for (const name of stores) transaction.objectStore(name).clear();
  if (left) transaction.objectStore('kv').put(left, 'left');
  return end;
}

/** Read what 1.x saved, or null when there is nothing. An error means that it may be there. Opening a missing database would create it, so check first. */
export async function readLegacy() {
  const known = await indexedDB.databases();
  if (!known.some((d) => d.name === OLD)) return null;
  const db = await wrap(indexedDB.open(OLD));
  try { return db.objectStoreNames.contains('workspace') ? await wrap(db.transaction('workspace').objectStore('workspace').get('history')) : null; } finally { db.close(); }
}
export const deleteLegacy = () => new Promise((resolve, reject) => {
  const request = indexedDB.deleteDatabase(OLD);
  request.onsuccess = () => resolve();
  request.onerror = () => reject(request.error);
  request.onblocked = () => reject(new Error('Another window still uses it. Close that one first.'));
});
