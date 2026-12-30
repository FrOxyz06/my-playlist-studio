import { artistKey, fold } from './text.js';

/* Names on the shelf of kept playlists. */

/** A name the app gave, with a number when another playlist has it already. */
export function ownName(name, taken) {
  const used = new Set(taken.map(plain));
  let own = name;
  for (let n = 2; used.has(plain(own)); n++) own = name + ' ' + n;
  return own;
}
/**
 * What stands below the name of each playlist, by id: how many songs it has. Where names repeat, the first of these that differs for
 * all of them: the number of songs, the leading artists, the day it was kept, and at last a number.
 */
export function tellApart(playlists) {
  const count = ({ tracks }) => tracks.length + (tracks.length === 1 ? ' song' : ' songs');
  const artists = ({ tracks }) => [...new Map(tracks.map((t) => [artistKey(t.artist), t.artist])).values()].slice(0, 2).join(' and ');
  const kept = ({ created }) => (created ? 'Kept on ' + new Date(created).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' }) : '');
  const number = (p, twins) => count(p) + ', number ' + (twins.indexOf(p) + 1);
  const groups = Map.groupBy(playlists, (p) => plain(p.name));
  return new Map(playlists.map((p) => {
    const twins = groups.get(plain(p.name));
    const say = [count, artists, kept, number].find((f) => new Set(twins.map((t) => f(t, twins))).size === twins.length);
    return [p.id, say(p, twins)];
  }));
}
const plain = (name) => fold(name).trim();
