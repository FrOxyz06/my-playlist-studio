import { LABS, named } from './net.js';

const plain = (value) => value.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
export function createSearch({ begin, json }) {
  return {
    /** Songs by name, from all music. What was typed is never written to disk. */
    search: begin(async (query) => {
      const wanted = new Set(plain(query)), rows = (await json(LABS + 'recording-search/json?' + new URLSearchParams({ query }))) || [];
      // Covers and medleys carry extra words, so the plainest answer goes first.
      const extra = (t) => plain(t.title + ' ' + t.artist).filter((w) => !wanted.has(w)).length;
      return rows.map((r) => ({ title: r.recording_name, artist: r.artist_credit_name, album: r.release_name || undefined })).filter(named).sort((a, b) => extra(a) - extra(b));
    }),
  };
}
