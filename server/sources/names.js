import { artistKey, splitTitle } from '../../src/core/text.js';

/* Names of artists and songs, as different databases write them. */

const GUESTS = /[([](?:feat\.?|ft\.?|featuring|with) ([^)\]]+)|\s(?:feat\.|ft\.|featuring) (.+)$/i;
const JOINS = /, | & | \+ | and | x | with | feat\. | feat | ft\. | featuring /gi;
/** "Mustard & Travis Scott" → ["Mustard", "Travis Scott"] */
export const credits = (names) => names.split(JOINS).map((n) => n.trim()).filter(Boolean);
export const guestsIn = (title) => { const found = GUESTS.exec(title); return found ? credits(found[1] || found[2]) : []; };

/**
 * Is this artist the first one in a credit? "Future" leads "Future & Drake", but not "Future Islands". A name is never cut by
 * guesswork: "Tyler, The Creator feat. Kali Uchis" is led by "Tyler, The Creator", because the question names the artist.
 */
export function leads(artist, credit) {
  const me = artistKey(artist);
  return artistKey(credit) === me || [...credit.matchAll(JOINS)].some((join) => artistKey(credit.slice(0, join.index)) === me);
}
/** The title as databases file it: without guests, editions, or "Radio Edit". A live cut or a remix keeps its name. */
export function plainTitle(title) {
  const { base, versions } = splitTitle(title);
  return versions.length ? title.trim() : base.replace(/ - radio edit$| [([]radio edit[)\]]$/i, '').replace(GUESTS, '').trim() || title.trim();
}
