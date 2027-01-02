/*
 * Lists of similar songs lean to worldwide hits, most of all for listeners of smaller scenes, about which least is known. Where artists
 * are from helps: someone who plays much from one part of the world is likely to enjoy more from there. This only changes the order of
 * suggestions. It is worked out when needed, never stored and never shown.
 */
const ENGLISH = ['United States', 'United Kingdom', 'England', 'Scotland', 'Wales', 'Northern Ireland', 'Ireland', 'Canada', 'Australia',
  'New Zealand'];
// Countries whose music is shared through a language. A country may be in several; any other country stands for itself.
const SHARED = [
  ['France', 'Belgium', 'Switzerland', 'Luxembourg', 'Monaco', 'Morocco', 'Algeria', 'Tunisia', 'Mali', 'Senegal', 'Côte d’Ivoire',
    'Cameroon', 'Guinea', 'Haiti', 'Democratic Republic of the Congo'],
  ['Morocco', 'Algeria', 'Tunisia', 'Libya', 'Egypt', 'Sudan', 'Lebanon', 'Syria', 'Jordan', 'Palestine', 'Iraq', 'Saudi Arabia',
    'United Arab Emirates', 'Kuwait', 'Qatar', 'Bahrain', 'Oman', 'Yemen'],
  ['Spain', 'Mexico', 'Colombia', 'Argentina', 'Chile', 'Peru', 'Venezuela', 'Ecuador', 'Bolivia', 'Paraguay', 'Uruguay', 'Cuba',
    'Dominican Republic', 'Puerto Rico', 'Panama', 'Costa Rica', 'Guatemala', 'Honduras', 'El Salvador', 'Nicaragua'],
  ['Brazil', 'Portugal', 'Angola', 'Mozambique', 'Cape Verde'],
  ['Germany', 'Austria', 'Switzerland'],
  ['China', 'Taiwan', 'Hong Kong', 'Macao', 'Singapore', 'Malaysia'],
];
const CLEAR = 0.25, SEVERAL = 3; // the part of the favorites that makes a lean, and the fewest artists
const PULL = 2; // how much more a song counts when all favorites are from there
const ASKED = 50; // artists, about one question to each service

const groupsOf = (area) => {
  const shared = SHARED.flatMap((group, i) => (group.includes(area) ? [i] : []));
  return shared.length ? shared : [area];
};

/** How much more a suggestion counts by the area of its artist, or null without a clear lean. English is what the lists offer anyway. */
export function leanings(areas) {
  const known = areas.filter(Boolean), count = new Map();
  for (const area of known) if (!ENGLISH.includes(area)) for (const g of groupsOf(area)) count.set(g, (count.get(g) || 0) + 1);
  const clear = new Map([...count].filter(([, n]) => n >= SEVERAL && n / known.length >= CLEAR).map(([g, n]) => [g, n / known.length]));
  return clear.size ? (area) => 1 + PULL * Math.max(0, ...groupsOf(area).map((g) => clear.get(g) || 0)) : null;
}

/**
 * Move suggestions up that come from where many of the favorites come from. `home` holds the areas of the favorites, or null for
 * unknown, and may be a promise. `ask([[artist, title], …])` gives the same for suggestions, and is used only when there is a lean.
 */
export async function nearHome(pool, home, ask) {
  try {
    const lean = pool.length ? leanings(await home) : null;
    if (!lean) return pool;
    const first = new Map(); // one song tells who the artist is
    for (const t of pool) if (first.size < ASKED && !first.has(t.act)) first.set(t.act, [t.artist, t.title]);
    const areas = await ask([...first.values()]), weight = new Map([...first.keys()].map((act, i) => [act, lean(areas[i])]));
    const top = Math.max(...weight.values());
    return pool.map((t) => ({ ...t, score: (t.score * (weight.get(t.act) || 1)) / top })).sort((a, b) => b.score - a.score);
  } catch { return pool; }
}
