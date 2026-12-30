import { parseRows } from './history.js';

/**
 * Text of a file, whatever it was saved as. Spotify writes UTF-8, but editors save copies as UTF-16 or in Windows' own
 * Western set, and reading those as UTF-8 turns "Beyoncé" into another artist.
 */
export function decodeText(buffer) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer), [a, b] = bytes;
  if (a === 0xff && b === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (a === 0xfe && b === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { /* damaged, or not UTF-8 */ }
  const text = new TextDecoder().decode(bytes);
  // Real UTF-8 with a damaged byte still holds other accented letters. Without any, it was never UTF-8.
  return /[^\u0000-\u007f\ufffd]/.test(text) ? text : new TextDecoder('windows-1252').decode(bytes);
}

/** Read one history file. When it holds no plays, `problem` says why, to be read after the file's name. */
export function readHistory(text) {
  if (!text.trim()) throw new Error('this file is empty.');
  let rows;
  try { rows = JSON.parse(text); } catch { throw new Error(broken(text)); }
  if (!Array.isArray(rows)) throw new Error('this is not a Spotify history file.');
  const plays = parseRows(rows);
  return { plays, problem: plays.length ? null : whyNothing(rows) };
}
function broken(text) {
  const start = text.trimStart().slice(0, 4000);
  // A list of plays that begins well but cannot be read was cut off or damaged on the way.
  const plays = /^\[\s*\{/.test(start) && /"(endTime|ts|msPlayed|ms_played)"/.test(start);
  return plays ? 'this file is cut off or damaged. Unpack or download it again.' : 'this is not a Spotify history file.';
}
function whyNothing(rows) {
  const some = (test) => rows.some((r) => r && typeof r === 'object' && test(r));
  if (!rows.length) return 'is an empty list. Spotify had nothing to put in it.';
  if (some((r) => typeof (r.master_metadata_track_name ?? r.trackName) === 'string')) return 'has songs, but no play with a usable date and length.';
  if (some((r) => r.episode_name || r.podcastName || r.audiobook_title)) return 'has only podcasts or audiobooks. Playlist Studio reads music.';
  return 'has no songs in it.';
}
