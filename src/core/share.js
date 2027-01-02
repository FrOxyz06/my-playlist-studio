import { isTrackUri, songKey } from './text.js';

const MAX_TRACKS = 5000, MAX_BYTES = 5 * 1024 * 1024;
const size = (text) => new TextEncoder().encode(text).length;

function clean(value, label, max = 500) {
  if (typeof value !== 'string' || !value.trim() || value.length > max || /[\u0000-\u001f]/.test(value)) throw new Error('This file has an invalid ' + label + '.');
  return value.trim();
}
function cleanTrack(t) {
  if (!t || typeof t !== 'object') throw new Error('This file has an invalid song.');
  const track = { title: clean(t.title, 'song title'), artist: clean(t.artist, 'artist') };
  if (isTrackUri(t.uri)) track.uri = t.uri;
  if (Number.isFinite(t.durationMs) && t.durationMs > 0 && t.durationMs <= 86400000) track.durationMs = Math.round(t.durationMs);
  return track;
}

// Exporting must not fail because one song has an odd name, so names are tidied here. Opening a file stays strict.
const neat = (t) => ({ ...t, title: String(t.title ?? '').replace(/[\u0000-\u001f]+/g, ' ').trim().slice(0, 500), artist: String(t.artist ?? '').replace(/[\u0000-\u001f]+/g, ' ').trim().slice(0, 500) });
/** Links in someone else's file can point at any track, so they are checked with Spotify before use. */
const received = (t) => ({ ...t, key: songKey(t.artist, t.title), ...(t.uri ? { unchecked: true } : {}) });

/** A playlist file holds names, order and optional track links. Never plays, dates, reasons or accounts. */
export function encodePlaylist(name, tracks) {
  if (!Array.isArray(tracks) || !tracks.length || tracks.length > MAX_TRACKS) throw new Error('Choose between 1 and 5,000 songs.');
  const text = JSON.stringify({ format: 'playlist-studio', version: 1, name: clean(name, 'playlist name', 200), tracks: tracks.map(neat).map(cleanTrack) }, null, 2);
  if (size(text) > MAX_BYTES) throw new Error('This playlist is too large to export.');
  return text;
}

function read(text) {
  if (typeof text !== 'string' || size(text) > MAX_BYTES) throw new Error('This file is larger than 5 MB.');
  try { return JSON.parse(text); } catch { throw new Error('This is not a Playlist Studio file.'); }
}
const list = (tracks) => { if (!Array.isArray(tracks) || !tracks.length || tracks.length > MAX_TRACKS) throw new Error('This file must hold between 1 and 5,000 songs.'); return tracks; };

export function decodePlaylist(text) {
  const file = read(text);
  if (file?.format !== 'playlist-studio' || file.version !== 1) throw new Error('This is not a Playlist Studio playlist. Ask your friend to export it again.');
  return { name: clean(file.name, 'playlist name', 200), tracks: list(file.tracks).map(cleanTrack).map(received) };
}

/** A taste card: up to 300 favorite songs with a 1–10 strength. No dates, counts or times of day. */
export function encodeTaste(name, songs) {
  const top = Math.max(...songs.map((s) => s.weight), 1e-9);
  return JSON.stringify({ format: 'playlist-studio-taste', version: 1, name: clean(name, 'name', 60),
    songs: songs.slice(0, 300).map((s) => ({ ...cleanTrack(neat(s)), strength: Math.max(1, Math.round((10 * s.weight) / top)) })) }, null, 2);
}
export function decodeTaste(text) {
  const file = read(text);
  if (file?.format !== 'playlist-studio-taste' || file.version !== 1) throw new Error('This is not a Playlist Studio taste card.');
  return { name: clean(file.name, 'name', 60), songs: list(file.songs).map((s) => ({ ...received(cleanTrack(s)), strength: Math.min(10, Math.max(1, Number(s.strength) || 1)) })) };
}

export const encodeGenres = (labels) => JSON.stringify({ version: 1, labels }, null, 2);
/** Genre labels as [artist, genres] pairs. */
export function decodeGenres(text) {
  const file = read(text), names = (list) => Array.isArray(list) && list.length <= 30 && list.every((g) => typeof g === 'string' && g.length <= 100);
  if (file?.version !== 1 || !file.labels || typeof file.labels !== 'object' || Array.isArray(file.labels)) throw new Error('Choose a genre file exported by Playlist Studio.');
  const pairs = Object.entries(file.labels);
  if (!pairs.every(([artist, list]) => artist.trim() && artist.length <= 300 && names(list))) throw new Error('This file has invalid genres.');
  return pairs.map(([artist, list]) => [artist, [...new Set(list.map((g) => g.trim().toLowerCase()).filter(Boolean))]]).filter(([, list]) => list.length);
}
/** Names and links, ready to paste into a message. */
export const toLinks = (tracks) => tracks.map((t) => t.title + ' by ' + t.artist + '\n' + spotifyUrl(t)).join('\n\n');

export function toCsv(tracks) {
  // A leading = + - or @ would run as a formula in a spreadsheet, so those cells are escaped.
  const cell = (v) => '"' + String(/^[=+@\-\t\r]/.test(String(v ?? '')) ? "'" + v : v ?? '').replaceAll('"', '""') + '"';
  return ['Title,Artist,Album,Spotify link,Why', ...tracks.map((t) => [t.title, t.artist, t.album, spotifyUrl(t), t.reason?.text].map(cell).join(','))].join('\r\n');
}
export const spotifyUrl = (t) => (isTrackUri(t.uri) ? 'https://open.spotify.com/track/' + t.uri.split(':')[2] : 'https://open.spotify.com/search/' + encodeURIComponent(t.artist + ' ' + t.title));
