import fs from 'node:fs/promises';
import { readJson } from './read.js';

const valid = (key) => typeof key === 'string' && /^[a-f0-9]{32}$/i.test(key);

export async function readKey(file) {
  try { const { apiKey } = JSON.parse(await fs.readFile(file, 'utf8')); return valid(apiKey) ? apiKey : null; } catch { return null; }
}
/** Check a key with Last.fm before it replaces the saved one. The key is never sent back to the page. */
export async function checkKey(value, request = fetch) {
  const apiKey = String(value ?? '').trim();
  if (!valid(apiKey)) throw new Error('A Last.fm API key is 32 letters and numbers.');
  let data, ok;
  try {
    const response = await request('https://ws.audioscrobbler.com/2.0/?' + new URLSearchParams({ method: 'chart.getTopTracks', api_key: apiKey, format: 'json', limit: '1' }), { redirect: 'error', signal: AbortSignal.timeout(15000) });
    ok = response.ok; data = await readJson(response);
  } catch { throw new Error('Last.fm could not be reached. Try again when you are online.'); }
  if (!ok || data.error || !data.tracks) throw new Error('Last.fm did not accept this key.');
  return apiKey;
}
export async function saveKey(file, apiKey) {
  await fs.writeFile(file + '.tmp', JSON.stringify({ apiKey }), { mode: 0o600 });
  await fs.rename(file + '.tmp', file);
}
export const removeKey = (file) => fs.rm(file, { force: true });
/** The browser version has no system vault, so its key sits in a plain file next to its other data. */
export const fileKeys = (file) => ({ read: () => readKey(file), save: (key) => saveKey(file, key), remove: () => removeKey(file) });
