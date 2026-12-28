// Text identity for songs. Everything that decides "is this the same recording?" lives here.

export const fold = (value) =>
  String(value ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[’‘`´]/g, "'")
    .replace(/&/g, ' and ')
    .replace(/\s+/g, ' ')
    .trim();

/** Letters and digits only, any script. Falls back to the folded text for names such as "!!!". */
export const squash = (value) => {
  const folded = fold(value);
  return folded.replace(/[^\p{L}\p{N}]+/gu, '') || folded;
};

export const words = (value) => fold(value).replace(/'/g, '').split(/[^\p{L}\p{N}]+/u).filter(Boolean);

// Edition notes describe the same recording. Version notes describe a different one.
const EDITION =
  /\b(\d{4}\s+)?(digital(ly)?\s+)?re-?master(ed)?(\s+\d{4})?(\s+version)?\b|\b(single|album|original|explicit|clean|mono|stereo)\s+(version|mix|edit)\b|\b(deluxe|expanded|anniversary|bonus track)\b|^(explicit|clean|mono|stereo|\d{4})$/i;
const FEATURE = /^(feat\.?|ft\.?|featuring|with)\s/i;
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
  let base = String(title ?? '').trim();
  const notes = [];
  base = base.replace(/\s*[([]([^()[\]]*)[)\]]/g, (whole, note) => {
    const keep = !EDITION.test(note) && !FEATURE.test(note.trim()) && !VERSIONS.some(([, re]) => re.test(note));
    if (keep) return whole; // "(I Can't Get No) Satisfaction" is part of the name
    notes.push(note);
    return '';
  });
  const dash = base.match(/^(.+?)\s+[-–—]\s+(.+)$/);
  if (dash && (EDITION.test(dash[2]) || FEATURE.test(dash[2]) || VERSIONS.some(([, re]) => re.test(dash[2])))) {
    base = dash[1];
    notes.push(dash[2]);
  }
  base = base.replace(/\s+(feat\.?|ft\.?|featuring)\s.+$/i, '').trim() || String(title ?? '').trim();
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
