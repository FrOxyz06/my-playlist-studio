import { button, h, sheet } from './kit.js';
import { ask, changed, online, state } from './state.js';

/* The question whether anything may be looked up online, and the quiet search for genres that follows a yes. */

export function askOnline(then) {
  const s = sheet('Look things up online?', [
    h('p', {}, 'Playlist Studio works fully offline. With lookups on, it can also search all music, find songs you have never played, show covers and photos of artists, and learn genres.'),
    h('p', {}, 'It sends song and artist names to ListenBrainz, MusicBrainz and the Cover Art Archive, and artist names to Wikidata (Wikimedia) to find the right artist. It asks Spotify for covers and for pictures of artists. All are free and need no account. Your plays and dates stay on this computer.'),
    h('div', { class: 'sheet-actions' },
      button('Stay offline', () => { online.set(false); s.close(); }, { autofocus: true }),
      button('Turn on lookups', async () => { await online.set(true); s.close(); then?.(); }, { kind: 'primary' }))]);
}

let running = null, progress = null;
/** How far the search for genres is, as { done, total }, or null while none is running. Changes are announced as 'genres'. */
export const genreProgress = () => progress;
/** Genres arrive quietly in the background; nothing waits for them. */
export const enrich = () => (running ??= findGenres().finally(() => { running = null; progress = null; changed('genres'); }));
async function findGenres() {
  if (!online.on() || !state.summary.ready) return;
  try {
    const found = await ask('findGenres', { amount: 80 }, (now) => { progress = now; changed('genres'); });
    state.summary = { ...state.summary, ...found };
  } catch { /* tried again next start */ }
}
