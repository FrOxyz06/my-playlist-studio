import { compose, randomFrom } from './compose.js';
import { artistKey } from './text.js';

/**
 * A playlist for two: songs both play, then each person's favorites in turn. Like any other playlist it keeps
 * locked songs in place and leaves out what was removed or marked "never suggest".
 */
export function blend(engine, friend, recipe, never = { songs: new Set(), artists: new Set() }) {
  const { length } = recipe, slots = new Array(length).fill(null), used = new Set(recipe.exclude), perArtist = new Map();
  const claim = (t) => { used.add(t.key); const a = artistKey(t.artist); perArtist.set(a, (perArtist.get(a) || 0) + 1); };
  for (const { index, track } of recipe.locked || []) if (index < length && !slots[index]) { slots[index] = { ...track, locked: true }; claim(track); }

  const open = slots.filter((t) => !t).length, picks = [];
  const add = (t, reason) => {
    if (!t || picks.length >= open || used.has(t.key) || never.songs.has(t.key) || never.artists.has(artistKey(t.artist)) || (perArtist.get(artistKey(t.artist)) || 0) >= recipe.perArtist) return;
    claim(t); picks.push({ ...t, reason });
  };
  const random = randomFrom(recipe.salt || 1), weight = new Map(friend.songs.map((t) => [t.key, t.strength * (0.75 + 0.5 * random())]));
  const theirs = friend.songs.slice().sort((a, b) => weight.get(b.key) - weight.get(a.key));
  const loved = (t) => { const s = engine.index.get(t.key); return s !== undefined && engine.profile.loved[s] > 0; };
  const shared = theirs.filter(loved), other = theirs.filter((t) => !loved(t));
  const mine = compose(engine, { ...recipe, friend: undefined, seeds: [], locked: [], newness: 0, order: 'ranked' }).tracks;

  for (const t of shared.slice(0, Math.ceil(length / 3))) add(t, { kind: 'shared', text: 'You both play this' });
  for (let i = 0; picks.length < open && (i < mine.length || i < other.length); i++) {
    add(mine[i], mine[i]?.reason);
    if (other[i]) add({ ...other[i], isNew: true }, { kind: 'friend', text: 'A favorite of ' + friend.name });
  }
  return slots.map((t) => t || picks.shift()).filter(Boolean);
}
