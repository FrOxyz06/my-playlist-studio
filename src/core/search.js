import { fold, squash, words } from './text.js';

// Letters people type as two. Only for searching: a song's identity must not depend on this.
const LETTERS = { æ: 'ae', œ: 'oe', ø: 'o', ß: 'ss', ð: 'd', þ: 'th', ł: 'l', đ: 'd', ı: 'i' };
const plain = (value) => fold(value).replace(/[æœøßðþłđı]/g, (c) => LETTERS[c]);
const FEW = 3; // with fewer exact answers than this, near misses are offered as well

/**
 * Search songs and artists the way people type: any word order, prefixes and small mistakes allowed, loved ones first.
 * Songs of an album that fits follow the ones that fit by themselves, marked `onAlbum`.
 * Answers that only fit with a mistake are marked `near`. Use `arrange` to show songs and artists in one list.
 */
export function searchLibrary(engine, query, limit = 8) {
  const asked = plain(query), terms = words(asked), joined = squash(asked), { profile, library } = engine;
  if (!joined) return { songs: [], artists: [] };
  engine.songSearch ??= index(library.tracks.map((t) => [t.title, t.artist]));
  engine.albumSearch ??= index(library.tracks.map((t) => (t.album ? [t.album, t.artist] : [])));
  engine.artistSearch ??= index(profile.artists.map((a) => [a.name]));
  const songs = exact(engine.songSearch, terms, joined), artists = exact(engine.artistSearch, terms, joined);
  const byLove = (loved) => (a, b) => loved(b) - loved(a), songLove = byLove((s) => profile.loved[s]), artistLove = byLove((a) => profile.artists[a].loved);
  songs.sort(songLove); artists.sort(artistLove);
  const known = new Set(songs), onAlbum = new Set(exact(engine.albumSearch, terms, joined).filter((s) => !known.has(s)).sort(songLove));
  songs.push(...onAlbum);
  const sure = { songs: songs.length, artists: artists.length };
  if (songs.length + artists.length < FEW) {
    songs.push(...near(engine.songSearch, terms, songs, songLove));
    artists.push(...near(engine.artistSearch, terms, artists, artistLove));
  }
  const mark = (i, exactOnes) => (i >= exactOnes ? { near: true } : null);
  return {
    songs: songs.slice(0, limit).map((s, i) => ({ ...library.tracks[s], plays: profile.counted[s], ...(onAlbum.has(s) && { onAlbum: true }), ...mark(i, sure.songs) })),
    artists: artists.slice(0, 4).map((a, i) => {
      const { key, name, counted } = profile.artists[a];
      return { key, name, plays: counted, ...mark(i, sure.artists) };
    }),
  };
}

/**
 * The order of one list of answers: near misses never stand above an exact answer, whatever its type. `mine` and `outside`
 * are groups, [heading, items], from the history and from a music service. Items have a title and a detail.
 */
export function arrange(query, [heading, mine], outside = ['', []]) {
  const exactOnes = mine.filter((x) => !x.near), guesses = mine.filter((x) => x.near), asked = plain(query);
  const fits = ({ title, detail }) => exact(index([[title, detail || '']]), words(asked), squash(asked)).length > 0;
  if (!guesses.length || !outside[1].some(fits)) return [[heading, [...exactOnes, ...guesses]], outside];
  return [[heading, exactOnes], outside, ['Close to what you typed', guesses]];
}

function index(list) {
  const item = (names) => { const flat = names.map(plain); return { text: ' ' + words(flat.join(' ')).join(' '), solid: flat.map(squash) }; };
  return { items: list.map(item), byWord: null };
}
/** Punctuation never has to be typed: "dont stop" finds "Don't Stop", and "acdc" finds "AC/DC". */
function exact({ items }, terms, joined) {
  const byWords = (text) => terms.length > 0 && terms.every((t) => text.includes(' ' + t) || (t.length > 3 && text.includes(t)));
  const byLetters = (name) => name.startsWith(joined) || (joined.length > 4 && name.includes(joined));
  const hit = ({ text, solid }) => byWords(text) || solid.some(byLetters);
  const out = [];
  items.forEach((item, i) => { if (hit(item)) out.push(i); });
  return out;
}

/** How many mistakes a word may hold. Short words have too many neighbours to guess. */
const allowed = (term) => (term.length < 4 ? 0 : term.length < 8 ? 1 : 2);
/**
 * Items where every word fits with a small mistake, closest first. Each different word is compared once, however many
 * songs hold it, which keeps this quick for a large history.
 */
function near(search, terms, found, byLove) {
  if (!terms.length || terms.length > 12 || !terms.some(allowed)) return [];
  if (!search.byWord) {
    search.byWord = new Map();
    search.items.forEach(({ text }, i) => {
      for (const word of new Set(text.trim().split(' '))) { const list = search.byWord.get(word); list ? list.push(i) : search.byWord.set(word, [i]); }
    });
  }
  let total = null; // item → mistakes so far, for items that fit every word up to here
  for (const term of terms) {
    const most = allowed(term), best = new Map();
    for (const [word, items] of search.byWord) {
      const wrong = mistakes(term, word, most);
      if (wrong <= most) for (const i of items) if (total === null || total.has(i)) best.set(i, Math.min(best.get(i) ?? 9, wrong));
    }
    if (total) for (const [i, wrong] of best) best.set(i, wrong + total.get(i));
    total = best;
    if (!total.size) return [];
  }
  const known = new Set(found);
  return [...total.keys()].filter((i) => !known.has(i)).sort((a, b) => total.get(a) - total.get(b) || byLove(a, b));
}

const LONGEST = 40;
let row = new Uint8Array(LONGEST + 1), before = new Uint8Array(LONGEST + 1), earlier = new Uint8Array(LONGEST + 1);
/** Letters added, missing, wrong or swapped between a term and the start of a word. Gives up beyond `most`. */
export function mistakes(term, word, most) {
  if (word.startsWith(term)) return 0;
  if (!most || word.length < term.length - most || term.length > LONGEST) return most + 1;
  const width = Math.min(word.length, term.length + most, LONGEST);
  for (let j = 0; j <= width; j++) before[j] = j;
  for (let i = 1; i <= term.length; i++) {
    let low = (row[0] = i);
    for (let j = 1; j <= width; j++) {
      const same = term.charCodeAt(i - 1) === word.charCodeAt(j - 1);
      let n = Math.min(before[j - 1] + (same ? 0 : 1), before[j] + 1, row[j - 1] + 1);
      const swapped = i > 1 && j > 1 && term.charCodeAt(i - 1) === word.charCodeAt(j - 2) && term.charCodeAt(i - 2) === word.charCodeAt(j - 1);
      if (swapped) n = Math.min(n, earlier[j - 2] + 1);
      row[j] = n;
      if (n < low) low = n;
    }
    if (low > most) return most + 1;
    [earlier, before, row] = [before, row, earlier];
  }
  let end = most + 1;
  for (let j = Math.max(0, term.length - most); j <= width; j++) end = Math.min(end, before[j]);
  return end;
}
