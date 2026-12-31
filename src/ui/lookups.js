import { button, h, icon, sheet } from './kit.js';
import { repeating } from './repeat.js';
import { ask, bus, online, state } from './state.js';

/* The question whether anything may be looked up online, and the quiet search for genres that follows a yes. */

/** Who gets what: what a yes always covered, what came later, and the photos. */
export const SENT = {
  always: 'Song and artist names, and what you type in a search, go to ListenBrainz, MusicBrainz, the Cover Art Archive and Spotify. '
    + 'Artist names and searches also go to Wikidata. Your plays and dates never leave this computer.',
  more: 'Song names also go to Wikidata, and artist names to Wikipedia.',
  photos: 'Artist names go to Wikimedia Commons and Spotify for this. Without it, artists are shown by the cover of a song.',
};

/** `then` runs after a yes, `otherwise` when the question was left in any other way. */
export function askOnline(then, otherwise) {
  let agreed = false;
  const gain = (glyph, text) => h('li', {}, icon(glyph, 20), h('span', {}, text));
  const s = sheet('Look things up online?', [
    h('ul', { class: 'gains' }, gain('image', 'Covers, and artists with photos and albums'), gain('search', 'All music, and songs you have never played'),
      gain('tag', 'Genres for your artists')),
    h('p', { class: 'hint' }, 'This sends song and artist names, and what you type in a search, to ListenBrainz, MusicBrainz, the Cover Art '
      + 'Archive and Wikidata. Artist names also go to Wikipedia. Spotify and Wikimedia Commons are asked for the pictures. '
      + 'Once Spotify is connected, searches go there too. Your plays and dates never leave this computer.'),
    h('div', { class: 'sheet-actions' },
      button('Stay offline', () => { online.set(false); s.close(); }),
      button('Turn on lookups', async () => { agreed = true; await online.answer(true); s.close(); then?.(); }, { kind: 'primary' }))],
  { onClose: () => { if (!agreed) otherwise?.(); } });
}

/** Asked once of people who said yes when less was sent. Until then, and after a no, only what they agreed to is asked for. */
export const askMore = () => online.mustAsk() && h('div', { class: 'offer' },
  h('p', { class: 'hint' }, 'New: covers come sooner, and artists get photos, their albums and a short text. For this, song and artist names also '
    + 'go to Wikidata, and artist names to Wikipedia. Spotify and Wikimedia Commons are asked for the pictures.'),
  button('Allow', () => online.answer(true)), button('No, keep it as it is', () => online.answer(false), { kind: 'quiet' }));

let progress = null, later = 0;
/**
 * How far the search for genres is: { done, total, failed, ended }, or null when there is nothing to say. It stays after a search
 * that could not reach everything. Every change is announced on the bus as 'genres', with the same facts as its detail.
 */
export const genreProgress = () => progress;
function tell(now) { progress = now; bus.dispatchEvent(new CustomEvent('genres', { detail: now })); }

/**
 * Genres arrive quietly in the background; nothing waits for them. `enrich(true)`: do not wait for services that rested before.
 * What could not be reached is asked for again by itself, also when the connection comes back.
 */
export const enrich = repeating(findGenres);
addEventListener('online', () => enrich(true));
async function findGenres(fresh) {
  clearTimeout(later);
  if (!online.on() || !state.summary.ready) return tell(null);
  let failed = 1;
  tell({ done: 0, total: 0 }); // the page says at once that the search is on its way
  try {
    const { genresFailed = 0, genresAgain = 0, ...found } = await ask('findGenres', { fresh }, (now) => tell(now));
    state.summary = { ...state.summary, ...found };
    failed = genresFailed;
    if (genresAgain) later = setTimeout(enrich, genresAgain * 1000);
  } catch { /* tried again at the next start */ }
  tell(failed ? { done: 0, total: 0, ...progress, failed, ended: true } : null);
}
