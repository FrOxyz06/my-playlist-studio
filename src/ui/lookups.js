import { button, h, icon, sheet } from './kit.js';
import { ask, bus, online, state } from './state.js';

/* The question whether anything may be looked up online, and the quiet search for genres that follows a yes. */

export function askOnline(then) {
  const gain = (glyph, text) => h('li', {}, icon(glyph, 20), h('span', {}, text));
  const s = sheet('Look things up online?', [
    h('ul', { class: 'gains' }, gain('image', 'Covers and artist photos'), gain('search', 'All music, and songs you have never played'),
      gain('tag', 'Genres for your artists')),
    h('p', { class: 'hint' }, 'This sends song and artist names to ListenBrainz, MusicBrainz and the Cover Art Archive. Artist names, and what '
      + 'you type in a search, also go to Wikidata. Spotify and Wikimedia Commons are asked for the pictures. '
      + 'Your plays and dates never leave this computer.'),
    h('div', { class: 'sheet-actions' },
      button('Stay offline', () => { online.set(false); s.close(); }),
      button('Turn on lookups', async () => { await online.set(true); s.close(); then?.(); }, { kind: 'primary' }))]);
}

let running = null, progress = null;
/**
 * How far the search for genres is: { done, total, failed, ended }, or null when there is nothing to say. It stays after a search
 * that could not reach everything. Every change is announced on the bus as 'genres', with the same facts as its detail.
 */
export const genreProgress = () => progress;
function tell(now) { progress = now; bus.dispatchEvent(new CustomEvent('genres', { detail: now })); }

/** Genres arrive quietly in the background; nothing waits for them. */
export const enrich = () => (running ??= findGenres().finally(() => { running = null; }));
async function findGenres() {
  if (!online.on() || !state.summary.ready) return;
  let failed = 0;
  try {
    const { genresFailed = 0, ...found } = await ask('findGenres', { amount: 80 }, (now) => tell(now));
    state.summary = { ...state.summary, ...found };
    failed = genresFailed;
  } catch { failed = 1; }
  tell(failed ? { done: 0, total: 0, ...progress, failed, ended: true } : null);
}
