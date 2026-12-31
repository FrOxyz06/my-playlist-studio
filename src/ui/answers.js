import { arrange, mistakes } from '../core/search.js';
import { artistKey, fold, squash, words } from '../core/text.js';

const CLOSE = 'Close to what you typed';
/**
 * The order of answers in every search. Enter takes the first one, so the best guess of what someone means comes first:
 * 1. what they play themselves and typed exactly,
 * 2. all music, but only when it holds a well-known name (`famous`) spelled exactly as typed,
 * 3. what they play themselves and nearly typed (`near`), because a slip is likelier than a stranger with that name,
 * 4. all music otherwise.
 * Takes and returns groups, [heading, items]. Items have a title and a detail.
 */
export function inOrder(query, [heading, mine], outside = ['', []]) {
  const exact = [heading, mine.filter((x) => !x.near)], close = [CLOSE, mine.filter((x) => x.near)];
  // `arrange` puts a third group in between when one of the names fits as typed.
  const named = arrange(query, close, ['', outside[1].filter((x) => x.famous)]).length > 2;
  return named ? [exact, outside, close] : [exact, close, outside];
}

const slips = (word) => (word.length < 4 ? 0 : word.length < 8 ? 1 : 2);
const inside = (word, text) => words(fold(text)).some((w) => mistakes(word, w, slips(word)) <= slips(word));
/**
 * What a music service found, or nothing when none of it resembles what was typed: a service would rather offer anything than say no.
 * Words that are found, give or take a slip, must hold half of the letters typed. Signs and spaces never have to be typed: "acdc" is AC/DC.
 * Names in another alphabet cannot be compared.
 */
export function resembling(query, found) {
  const typed = words(fold(query)), letters = typed.join('').length, joined = squash(query);
  const whole = (name) => mistakes(joined, squash(name), slips(joined.length)) <= slips(joined.length);
  const fits = ({ title, artist, album = '' }) => !/[a-z]/.test(fold(title + artist)) || [title, artist, album, title + artist, artist + title].some(whole)
    || 2 * typed.filter((word) => inside(word, [title, artist, album].join(' '))).join('').length >= letters;
  return /[^\x00-\x7f]/.test(typed.join('')) || found.some(fits) ? found : [];
}
/**
 * The artists among found songs whose whole name was typed, give or take a slip: someone may start from them as well. `several`: more than
 * one of the songs is theirs, so they are likely meant. With one, it may as well be the title of a song that a stranger is named after.
 */
export function performers(query, found) {
  const typed = words(fold(query)), all = new Map();
  for (const { artist } of found) {
    const name = words(fold(artist));
    if (typed.length && name.length === typed.length && typed.every((word, i) => word[0] === name[i][0] && inside(word, name[i]))) all.set(artistKey(artist), { name: artist, songs: (all.get(artistKey(artist))?.songs || 0) + 1 });
  }
  return [...all].slice(0, 2).map(([key, { name, songs }]) => ({ key, name, several: songs > 1 }));
}
