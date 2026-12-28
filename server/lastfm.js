import fs from 'node:fs/promises';

const valid = (key) => typeof key === 'string' && /^[a-f0-9]{32}$/i.test(key);

export async function readKey(file) {
  try { const { apiKey } = JSON.parse(await fs.readFile(file, 'utf8')); return valid(apiKey) ? apiKey : null; } catch { return null; }
}
/** Check a key with Last.fm before replacing the saved one. The key is never sent back to the page. */
export async function saveKey(file, value, request = fetch) {
  const apiKey = String(value ?? '').trim();
  if (!valid(apiKey)) throw new Error('A Last.fm API key is 32 letters and numbers.');
  let data, ok;
  try {
    const response = await request('https://ws.audioscrobbler.com/2.0/?' + new URLSearchParams({ method: 'chart.getTopTracks', api_key: apiKey, format: 'json', limit: '1' }), { signal: AbortSignal.timeout(15000) });
    ok = response.ok; data = await response.json();
  } catch { throw new Error('Last.fm could not be reached. Try again when you are online.'); }
  if (!ok || data.error || !data.tracks) throw new Error('Last.fm did not accept this key.');
  await fs.writeFile(file + '.tmp', JSON.stringify({ apiKey }), { mode: 0o600 });
  await fs.rename(file + '.tmp', file);
}
export const removeKey = (file) => fs.rm(file, { force: true });
