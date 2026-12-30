import { artistKey, songKey, table } from './text.js';

// Who made a song? A history names one artist, while music databases name everyone: "Travis Scott feat. Kendrick Lamar".
// "feat." always separates people. "&", "and", "+", "x", "with" and commas also occur inside the name of a single act.
const GUEST = /\s*[([]?\b(?:feat\.?|ft\.?|featuring)\s+/i;
const JOINT = /(\s*,\s*(?:and\s+|&\s+)?|\s+(?:&|\+|x|×|and|with|vs\.?)\s+)/i;
const ANY = /[,&+×]|\b(?:feat|ft|featuring|x|and|with|vs)\b/i;
const TITLE_GUESTS = /[([](?:feat\.?|ft\.?|featuring|with)\s+([^)\]]+)|\s(?:feat\.|ft\.|featuring)\s+(.+)$/i;

/** One act each, although the name reads like several. Knowing them here spares a lookup and works offline. */
const WHOLE = table(Object.fromEntries([
  'Tyler, The Creator', 'Earth, Wind & Fire', 'Simon & Garfunkel', 'Florence + The Machine', 'Florence and the Machine', 'Hall & Oates',
  'Daryl Hall & John Oates', 'Mumford & Sons', 'Of Monsters and Men', 'Iron & Wine', 'Kool & The Gang', 'Crosby, Stills & Nash',
  'Crosby, Stills, Nash & Young', 'Emerson, Lake & Palmer', 'Blood, Sweat & Tears', 'Peter, Paul and Mary', 'Peter Bjorn and John',
  'Ike & Tina Turner', 'Sonny & Cher', 'Chase & Status', 'Above & Beyond', 'Dan + Shay', 'Brooks & Dunn', 'Big & Rich', 'Matt and Kim',
  'Tegan and Sara', 'Belle and Sebastian', 'Angus & Julia Stone', 'She & Him', 'Marina and the Diamonds', 'Echo & the Bunnymen',
  'Huey Lewis & The News', 'Bob Marley & The Wailers', 'Tom Petty and the Heartbreakers', 'Nick Cave & The Bad Seeds',
  'Derek & The Dominos', 'Gladys Knight & The Pips', 'Martha and the Vandellas', 'Prince and the Revolution', 'KC and the Sunshine Band',
  'Katrina and the Waves', 'Sly & The Family Stone', 'Bruce Hornsby and the Range', 'Hootie & The Blowfish', 'Diana Ross & The Supremes',
  'Smokey Robinson & The Miracles', 'Siouxsie and the Banshees', 'Nathaniel Rateliff & The Night Sweats', 'Captain & Tennille',
  'Macklemore & Ryan Lewis', 'Zion & Lennox', 'Wisin & Yandel', 'Amadou & Mariam', 'Seals & Crofts', 'Loggins & Messina', 'Ashford & Simpson',
  'Sam & Dave', 'Eric B. & Rakim', 'Pete Rock & C.L. Smooth', 'Black Country, New Road', 'Love and Rockets', 'Coheed and Cambria',
  'Between the Buried and Me', 'King Gizzard & The Lizard Wizard', 'Edward Sharpe & The Magnetic Zeros', 'Joan Jett & The Blackhearts',
  'Gerry & The Pacemakers', 'Years & Years', 'Aly & AJ', 'Santo & Johnny', 'Peaches & Herb', 'Polo & Pan', 'Mike + The Mechanics',
  'Bigflo & Oli', 'Lilly Wood and The Prick', 'Medeski, Martin & Wood', '10,000 Maniacs',
].map((name) => [artistKey(name), true])));
/** Could this name several people? */
export const isJoint = (artist) => ANY.test(artist) && !inOne(artist);
const inOne = (text) => WHOLE[artistKey(text)] === true;

/**
 * The pieces of a credit, keeping names of single acts together: "A, Tyler, The Creator & B" → [A] [Tyler, The Creator] [B].
 * `isAct` recognises further acts, such as artists in the listener's own history.
 */
function pieces(text, isAct) {
  const parts = text.split(JOINT), out = []; // names at even places, what stood between them at odd places
  for (let from = 0; from < parts.length; ) {
    let to = parts.length - 1, name;
    for (; to > from; to -= 2) { name = parts.slice(from, to + 1).join('').trim(); if (inOne(name) || isAct(artistKey(name))) break; }
    if (to === from) name = parts[from].trim();
    if (name) out.push(name);
    from = to + 2;
  }
  return out;
}
const nobody = () => false;
const cleaned = (text) => text.replace(/[)\]]+\s*$/, '').trim();

const cache = new Map();
/**
 * Everybody a song may be credited to, as artist keys: the credit as it stands, each piece of it, and guests named in the title.
 * Generous on purpose. It answers "is an artist I never want on this song?", where a miss is worse than a name too many.
 */
export function everyone(artist, title = '') {
  let names = cache.get(artist);
  if (!names) {
    names = [artistKey(artist)];
    if (ANY.test(artist)) for (const group of artist.split(GUEST)) {
      for (const name of pieces(cleaned(group), nobody)) names.push(artistKey(name));
    }
    names = [...new Set(names)].filter(Boolean);
    if (cache.size > 60000) cache.clear();
    cache.set(artist, names);
  }
  const found = TITLE_GUESTS.exec(title);
  return found ? [...new Set([...names, ...pieces(found[1] || found[2], nobody).map(artistKey)])] : names;
}

/**
 * The name of the act a song belongs to, for counting songs per artist and for telling songs apart. A joint credit is only taken
 * apart when `isAct` knows one of the names on its own; otherwise "Alder & Ash" stays what it most likely is, a duo.
 */
export function leadOf(artist, isAct = nobody) {
  if (!ANY.test(artist)) return artist;
  const first = cleaned(artist.split(GUEST)[0]) || artist;
  if (inOne(first) || isAct(artistKey(first))) return first;
  const names = pieces(first, isAct);
  return names.length > 1 && names.some((name) => inOne(name) || isAct(artistKey(name))) ? names[0] : first;
}

/**
 * Who a song counts for, by artist key. Artists in the history, and ones never to be suggested, are known names.
 * `others` are more names seen on their own, such as those in a list of suggestions.
 */
export function actsIn(profile, never, others = new Set()) {
  const known = (key) => profile.artistIndex.has(key) || others.has(key) || !!never?.artists.has(key);
  return { lead: (artist) => leadOf(artist, known), key: (artist) => artistKey(leadOf(artist, known)) };
}

const LONG_ENOUGH = 4, byTitle = new WeakMap(); // the artists of every title that was played, by engine index
function artistsOf({ index, profile }) {
  if (!byTitle.has(index)) {
    const titles = new Map();
    for (const [key, s] of index) {
      if (!(profile.plays[s] > 0)) continue;
      const at = key.indexOf('|'), title = key.slice(at), names = titles.get(title);
      if (names) names.push(key.slice(0, at)); else titles.set(title, [key.slice(0, at)]);
    }
    byTitle.set(index, titles);
  }
  return byTitle.get(index);
}
/** One name inside the other, as in Gims and Maître Gims. Only used together with an equal title. */
const sameAct = (a, b) => a === b || (Math.min(a.length, b.length) >= LONG_ENOUGH && (a.includes(b) || b.includes(a)));

/** Is this song in the history under any of its credited names? */
export function alreadyPlayed(engine, artist, title) {
  const played = artistsOf(engine).get(songKey('', title));
  return !!played && everyone(artist, title).some((name) => played.some((other) => sameAct(name, other)));
}

/** Nobody on the "never suggest" list may appear, whichever place they have in the credit. */
export function unwanted(never, track) {
  return never.songs.has(track.key) || (never.artists.size > 0 &&
    everyone(track.artist, track.title).some((name) => never.artists.has(name)));
}
