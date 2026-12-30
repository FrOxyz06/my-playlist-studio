// On-device storage. 2.0 uses its own database and copies 1.x data into it, leaving the original untouched
// until the owner clears their history.
const NAME = 'playlist-studio', OLD = 'playlist-studio-history';

const wrap = (request) => new Promise((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
let opening;
function open() {
  opening ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(NAME, 1);
    request.onupgradeneeded = () => { for (const store of ['kv', 'playlists', 'matches']) request.result.createObjectStore(store); };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return opening;
}
const on = async (store, mode, run) => {
  const transaction = (await open()).transaction(store, mode), result = await run(transaction.objectStore(store));
  if (mode === 'readwrite') await new Promise((resolve, reject) => { transaction.oncomplete = resolve; transaction.onabort = transaction.onerror = () => reject(transaction.error); });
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
export const clear = (store) => on(store, 'readwrite', (s) => wrap(s.clear()));

/** Read what 1.x saved, or null. Opening a missing database would create it, so check first. */
export async function readLegacy() {
  const known = await indexedDB.databases();
  if (!known.some((d) => d.name === OLD)) return null;
  const db = await wrap(indexedDB.open(OLD));
  try { return db.objectStoreNames.contains('workspace') ? await wrap(db.transaction('workspace').objectStore('workspace').get('history')) : null; } finally { db.close(); }
}
export const deleteLegacy = () => wrap(indexedDB.deleteDatabase(OLD));
