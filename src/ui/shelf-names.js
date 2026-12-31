import * as shelf from '../core/shelf.js';
import { day, plural } from './kit.js';

/**
 * What stands below the name of each kept playlist, by id: how many songs it has. Playlists of the same name often share their picture
 * too, so they also say when they were kept: the day, or the day and time where days repeat. Without that, see core/shelf.js.
 */
export function tellApart(playlists) {
  const about = shelf.tellApart(playlists);
  for (const twins of Map.groupBy(playlists, (p) => p.name.trim().toLowerCase()).values()) {
    if (twins.length < 2 || !twins.every((p) => p.created)) continue;
    const on = (p) => day(p.created, { day: 'numeric', month: 'short' });
    const at = (p) => on(p) + ' ' + new Date(p.created).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
    const say = [on, at].find((f) => new Set(twins.map(f)).size === twins.length);
    if (say) for (const p of twins) about.set(p.id, plural(p.tracks.length, 'song') + ', ' + say(p));
  }
  return about;
}
