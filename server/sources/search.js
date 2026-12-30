import { splitTitle, squash, words } from '../../src/core/text.js';
import { LABS, named, within } from './net.js';
import { leads } from './names.js';
import { askWikidata, SONGS_CALLED } from './wikidata.js';

const PATIENCE = 5500; // milliseconds. Whatever has arrived by then is the answer

/** Is this the same word, give or take a slip of the finger? One in a word of four letters, two from eight. */
export function alike(a, b) {
  if (a === b) return true;
  const slips = Math.min(a.length, b.length) >= 8 ? 2 : Math.min(a.length, b.length) >= 4 ? 1 : 0;
  if (Math.abs(a.length - b.length) > slips) return false;
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const last = row;
    row = [i];
    for (let j = 1; j <= b.length; j++) row[j] = Math.min(last[j] + 1, row[j - 1] + 1, last[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  }
  return row[b.length] <= slips;
}
/** "Running Up That Hill (A Deal With God)" and "Running Up That Hill" are one song. */
const core = (title) => { const { base } = splitTitle(title); return base.replace(/\s*[([][^)\]]*[)\]]/g, '').trim() || base; };

/**
 * One line per song, the one most likely meant first: songs that hold every word that was typed, then titles without other words,
 * then by fame. An obscure cover carries the same title as the original, but no encyclopedia writes about it.
 */
export function rank(query, found) {
  const asked = words(query), wantsVersion = splitTitle('x - ' + query).versions.length > 0, songs = [];
  const holds = (list, word) => list.some((w) => alike(w, word));
  for (const [order, t] of found.entries()) {
    const title = words(core(t.title)), by = words(t.artist), all = [...words(t.title), ...by];
    const spelled = title.every((word) => asked.includes(word));
    const rest = asked.filter((word) => !by.includes(word)); // "kate" is not a slip for "Kite" when Kate Bush is meant
    const entry = {
      ...t, order, version: wantsVersion ? splitTitle(t.title).versions.join() : '',
      missing: asked.filter((word) => !holds(all, word)).length, plain: spelled || title.every((word) => holds(rest, word)), spelled,
      fame: t.fame || 0, extra: all.filter((word) => !asked.includes(word)).length,
    };
    const same = songs.find((s) => s.version === entry.version && (leads(s.artist, t.artist) || leads(t.artist, s.artist))
      && alike(squash(core(s.title)), squash(core(t.title))));
    if (!same) { songs.push(entry); continue; }
    // The more famous entry has the right spelling; the other may know the record.
    const [best, other] = entry.fame > same.fame ? [entry, same] : [same, entry];
    const album = best.album || (squash(best.title) === squash(other.title) ? other.album : undefined);
    Object.assign(same, best, { album, order: Math.min(same.order, order), plain: same.plain || entry.plain, spelled: same.spelled || entry.spelled });
  }
  const known = (s) => (s.fame >= 5 ? 1 : 0);
  return songs.sort((a, b) => a.missing - b.missing || b.plain - a.plain || known(b) - known(a) || b.spelled - a.spelled
    || b.fame - a.fame || a.extra - b.extra || a.order - b.order)
    .map(({ title, artist, album }) => ({ title, artist, album }));
}

export function createSearch({ begin, json }) {
  const lane = 'search', limit = PATIENCE;
  const byName = async (query) => ((await json(LABS + 'recording-search/json?' + new URLSearchParams({ query }), { lane, limit })) || [])
    .map((r) => ({ title: r.recording_name, artist: r.artist_credit_name, album: r.release_name || undefined })).filter(named);
  /** Songs that encyclopedias know. A song with several performers goes to the best known of them, unless one was typed. */
  async function byFame(query, text = query) {
    const rows = (await askWikidata(json, SONGS_CALLED(words(text)), { lane, limit })).filter(named), songs = new Map(), typed = words(query);
    const weight = (r) => (words(r.artist).every((w) => typed.includes(w)) ? 1e6 : 0) + Number(r.weight || 0);
    for (const r of rows) if (!songs.has(r.item) || weight(r) > weight(songs.get(r.item))) songs.set(r.item, r);
    return [...songs.values()].map(({ title, artist, fame }) => ({ title: title.replace(/ \((song|single)\)$/i, ''), artist, fame: Number(fame) || 0 }));
  }
  return {
    /** Songs by name, from all music. What was typed is never written to disk. */
    search: begin(async (query) => {
      if (!words(query).length) return [];
      const until = Date.now() + PATIENCE, soon = (task) => within(until - Date.now(), task.catch(() => null));
      const [plain, famous] = await Promise.all([byName(query), byFame(query)].map(soon));
      if (!plain && !famous) throw new Error('No service answered.');
      // Only the search by name forgives every typing error. The title it understood is then looked for among the famous songs.
      const [best] = rank(query, plain || []), read = best ? words(best.title + ' ' + best.artist) : [];
      const corrected = best && !famous?.length && words(query).some((word) => !read.includes(word)) && core(best.title);
      const second = corrected && until - Date.now() > 500 ? await soon(byFame(query, corrected)) : null;
      return rank(query, [...(plain || []), ...(famous || []), ...(second || [])]);
    }),
  };
}
