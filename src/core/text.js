// Text identity for songs. Everything that decides "is this the same recording?" lives here.

/** A lookup table with no inherited names. An artist called "Constructor" is just another key in it. */
export const table = (...sources) => Object.assign(Object.create(null), ...sources);

// Latin accents, optional Hebrew and Arabic vowel points, and emoji style marks. Every other mark is part of a word:
// removing the signs of Hindi, Thai or Japanese turns different words into the same one.
const OPTIONAL_MARKS = /[\u0300-\u036f\u0591-\u05c7\u064b-\u065f\u0670\ufe00-\ufe0f]/g;

export const fold = (value) =>
  String(value ?? '')
    .normalize('NFKD')
    .replace(OPTIONAL_MARKS, '')
    .toLowerCase()
    .replace(/[’‘`´]/g, "'")
    .replace(/&/g, ' and ')
    .replace(/\s+/g, ' ')
    .trim();

/** Letters and digits only, any script. Falls back to the folded text for names such as "!!!". */
export const squash = (value) => {
  const folded = fold(value);
  return folded.replace(/[^\p{L}\p{N}\p{M}]+/gu, '') || folded;
};

export const words = (value) => fold(value).replace(/'/g, '').split(/[^\p{L}\p{N}\p{M}]+/u).filter(Boolean);

// Edition notes describe the same recording. Version notes describe a different one.
export const EDITION =
  /\b(\d{4}\s+)?(digital(ly)?\s+)?re-?master(ed|is[ée]e?|izad[oa])?(\s+(en\s+)?\d{4})?(\s+version)?\b|\b(single|album|original|explicit|clean|mono|stereo)\s+(version|mix|edit)\b|\b(deluxe|expanded|anniversary|bonus track)\b|^(explicit|clean|mono|stereo|\d{4})$/i;
export const FEATURE = /^(feat\.?|ft\.?|featuring|with)\s/i;
const VERSIONS = [
  ['live', /\b(live|en vivo|ao vivo|unplugged|in concert|mtv unplugged)\b/i],
  ['remix', /\b(remix|rmx|rework|bootleg|vip mix|club mix|dub mix|extended mix|radio mix)\b/i],
  ['cover', /\b(cover|tribute|made famous by|in the style of|originally performed)\b/i],
  ['karaoke', /\bkaraoke\b/i],
  ['instrumental', /\binstrumental\b/i],
  ['acoustic', /\b(acoustic|stripped)\b/i],
  ['demo', /\bdemo\b/i],
  ['sped up', /\b(sped up|speed up|nightcore)\b/i],
  ['slowed', /\b(slowed|reverb)\b/i],
  ['8d', /\b8d( audio)?\b/i],
];

/**
 * Split a title into its base name and its version notes.
 * "Heroes - 2017 Remaster" → { base: "Heroes", versions: [] }
 * "Creep (Acoustic)"       → { base: "Creep",  versions: ["acoustic"] }
 */
export function splitTitle(title) {
  const whole = String(title ?? '').replace(/\s+/g, ' ').trim(); // single spaces keep the patterns below fast
  let base = whole;
  const notes = [];
  base = base.replace(/\s*[([]([^()[\]]*)[)\]]/g, (all, note) => {
    const keep = !EDITION.test(note) && !FEATURE.test(note.trim()) && !VERSIONS.some(([, re]) => re.test(note));
    if (keep) return all; // "(I Can't Get No) Satisfaction" is part of the name
    notes.push(note);
    return '';
  });
  // Only a part that is a note ends the name, so "The Planets - Mars - 2011 Remaster" stays Mars.
  const parts = base.split(/ [-–—] /), at = parts.findIndex((p, i) => i > 0 && (EDITION.test(p) || FEATURE.test(p) || VERSIONS.some(([, re]) => re.test(p))));
  if (at > 0) { base = parts.slice(0, at).join(' - '); notes.push(...parts.slice(at)); }
  base = base.replace(/ (feat\.?|ft\.?|featuring) .+$/i, '').trim() || whole;
  const text = notes.join(' ');
  return { base, versions: VERSIONS.filter(([, re]) => re.test(text)).map(([name]) => name) };
}

const keyCache = new Map();
/** Stable identity for a song. Remasters and featured-artist credits merge; live cuts and remixes do not. */
export function songKey(artist, title) {
  const raw = artist + '\u0000' + title;
  let key = keyCache.get(raw);
  if (key === undefined) {
    const { base, versions } = splitTitle(title);
    key = squash(artist) + '|' + squash(base) + (versions.length ? '|' + versions.join('+') : '');
    if (keyCache.size > 60000) keyCache.clear();
    keyCache.set(raw, key);
  }
  return key;
}

export const artistKey = (artist) => squash(artist);

/** The key 1.x used, kept so saved genre labels and shared files still resolve. */
export const legacyNorm = (value) => String(value || '').trim().toLocaleLowerCase();

export const isTrackUri = (uri) => /^spotify:track:[A-Za-z0-9]{22}$/.test(uri || '');
