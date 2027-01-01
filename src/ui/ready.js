import { calm, coverOf, loadKept, quietly } from './covers.js';
import { photoOf } from './face.js';
import { isInvented } from './drawn.js';
import { createQueue } from './queue.js';
import { ask, online, state } from './state.js';

/* The other pages, got ready while Home is on show: their pictures are fetched into memory, so a page that is opened has them at once. */

const SETTLED = 1500; // milliseconds after Home was drawn, so its own pictures are in the line first
const PEOPLE = 48, SONGS = 24, OPENING = 8; // artists of a page, top songs, and songs at the start of a ready playlist
let round = 0, doneFor = null;

/** `mixes` are the playlists on Home. Once for a history: what was fetched stays in memory, and what is new is asked for when it is seen. */
export async function getReady(mixes) {
  const about = state.summary.plays + ' ' + online.photos();
  if (!online.on() || state.summary.sample || doneFor === about) return;
  doneFor = about;
  const mine = ++round, wanted = () => mine === round && online.on() && !state.summary.sample;
  await new Promise((r) => setTimeout(r, SETTLED));
  if (!wanted()) { doneFor = null; return; }
  const [o, map, all] = await Promise.all([ask('overview', { period: null }), ask('genreMap'), ask('artists')]).catch(() => []);
  if (!all) { doneFor = null; return; }
  const people = [...(o?.topArtists || []), ...map.leading.flatMap((g) => g.artists.slice(0, 7)), ...all.slice(0, PEOPLE)];
  const songs = [...(o?.topSongs || []).slice(0, SONGS), ...mixes.flatMap((m) => m.tracks.slice(0, OPENING))];
  const each = (list) => [...new Map(list.map((x) => [x.key, x])).values()], line = createQueue(4), asking = createQueue(1); // one question about a photo, so the page on show always has the other place
  const cover = (track) => !isInvented(track) && coverOf(track, wanted, false, -1);
  const person = async (artist) => {
    const photo = online.photos() && await asking(async () => { await calm(wanted); return wanted() ? photoOf(artist, wanted, -1) : null; }, wanted);
    if (photo) await quietly(() => loadKept(photo.image), wanted);
    else if (artist.best) await cover(artist.best);
  };
  for (const a of each(people)) line(() => person(a), wanted);
  for (const t of each(songs)) line(() => cover(t), wanted);
}
