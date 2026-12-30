import { compose, describe, placeLocked, randomFrom } from './compose.js';
import { artistKey } from './text.js';

/**
 * A playlist for two: songs both play, then each person's favorites in turn. Like any other playlist it keeps
 * locked songs in place and leaves out what was removed or marked "never suggest".
 */
export function blend(engine, friend, recipe, never = { songs: new Set(), artists: new Set() }) {
  const length = Math.max(recipe.length, (recipe.locked || []).length), slots = new Array(length).fill(null), used = new Set(recipe.exclude), perArtist = new Map();
  const claim = (t) => { used.add(t.key); const a = artistKey(t.artist); perArtist.set(a, (perArtist.get(a) || 0) + 1); };
  placeLocked(slots, recipe.locked || [], claim);

  const open = slots.filter((t) => !t).length, picks = [];
  const add = (t, reason) => {
    if (!t || picks.length >= open || used.has(t.key) || never.songs.has(t.key) || never.artists.has(artistKey(t.artist)) || (perArtist.get(artistKey(t.artist)) || 0) >= recipe.perArtist) return;
    claim(t); picks.push({ ...t, reason });
  };
  const random = randomFrom(recipe.salt || 1), weight = new Map(friend.songs.map((t) => [t.key, t.strength * (0.75 + 0.5 * random())]));
  const shown = new Map((recipe.avoid || []).map((key, i) => [key, i])), turn = (t) => shown.get(t.key) ?? -1; // not shown yet first, then the longest ago
  const theirs = friend.songs.slice().sort((a, b) => turn(a) - turn(b) || weight.get(b.key) - weight.get(a.key));
  // Songs you have both played use your own copy. Ones you muted or always skip are neither shared nor new, so they stay out.
  const mineOf = (t) => engine.index.get(t.key), played = (t) => mineOf(t) !== undefined && engine.profile.plays[mineOf(t)] > 0;
  const shared = theirs.filter((t) => played(t) && engine.profile.loved[mineOf(t)] > 0).map((t) => describe(engine, mineOf(t))), other = theirs.filter((t) => !played(t));
  const mine = compose(engine, { ...recipe, friend: undefined, seeds: [], locked: [], newness: 0, order: 'ranked' }).tracks;

  for (const t of shared.slice(0, Math.ceil(length / 3))) add(t, { kind: 'shared', text: 'You both play this' });
  for (let i = 0; picks.length < open && (i < mine.length || i < other.length); i++) {
    add(mine[i], mine[i]?.reason);
    if (other[i]) add({ ...other[i], isNew: true }, { kind: 'friend', text: 'A favorite of ' + friend.name });
  }
  return slots.map((t) => t || picks.shift()).filter(Boolean);
}
