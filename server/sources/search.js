import { splitTitle, squash, words } from '../../src/core/text.js';
import { unasked } from './consent.js';
import { SIMILAR_RECORDINGS } from './discovery.js';
import { LABS, named, post, within } from './net.js';
import { leads } from './names.js';
import { askWikidata, SONGS_CALLED } from './wikidata.js';

const PATIENCE = 5500; // milliseconds. Whatever has arrived by then is the answer
const FIRST = 3500; // after this the slower service is not waited for alone
const COMPARED = 25;
const FAMOUS = 5; // encyclopedias that write about a song
/** `famous` marks a well-known song. It is left out when that is not known. */
const clean = (songs) => songs.map(({ title, artist, album, fame }) => ({ title, artist, album, ...(fame >= FAMOUS && { famous: true }) }));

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
 * then by fame. An obscure cover carries the same title as the original, but no encyclopedia writes about it. Between singers of one
 * title, `heard` counts beside fame: an article is often filed under who wrote a song, while people listen to who made it known. But a low
 * count never holds a famous song back: ListenBrainz often files it elsewhere, so it gets at least the usual count of the others.
 */
export function rank(query, found) {
  const asked = words(query), wantsVersion = splitTitle('x - ' + query).versions.length > 0, songs = [];
  const whole = squash(asked.join(' ')), holds = (list, word) => list.some((w) => alike(w, word));
  for (const [order, t] of found.entries()) {
    const title = words(core(t.title)), by = words(t.artist), all = [...words(t.title), ...by];
    const spelled = title.every((word) => asked.includes(word));
    const rest = asked.filter((word) => !by.includes(word)); // "kate" is not a slip for "Kite" when Kate Bush is meant
    const entry = {
      ...t, order, version: wantsVersion ? splitTitle(t.title).versions.join() : '',
      missing: asked.filter((word) => !holds(all, word)).length,
      exact: [whole, squash(rest.join(' '))].some((text) => text && alike(squash(title.join(' ')), text)),
      plain: spelled || title.every((word) => holds(rest, word)), spelled,
      fame: t.fame || 0, heard: t.heard || 0, extra: all.filter((word) => !asked.includes(word)).length,
    };
    const same = songs.find((s) => (t.recording && s.recording === t.recording) || (s.version === entry.version
      && (leads(s.artist, t.artist) || leads(t.artist, s.artist)) && alike(squash(core(s.title)), squash(core(t.title)))));
    if (!same) { songs.push(entry); continue; }
    // The more famous entry has the right spelling; the other may know the record.
    const [best, other] = entry.fame > same.fame ? [entry, same] : [same, entry];
    const album = best.album || (squash(best.title) === squash(other.title) ? other.album : undefined);
    const both = { plain: same.plain || entry.plain, spelled: same.spelled || entry.spelled, exact: same.exact || entry.exact };
    Object.assign(same, best, both, {
      album, order: Math.min(same.order, order), missing: Math.min(same.missing, entry.missing),
      heard: Math.max(same.heard, entry.heard), recording: best.recording || other.recording,
    });
  }
  const counts = songs.filter((s) => s.exact && s.heard).map((s) => Math.log1p(s.heard));
  const usual = counts.reduce((sum, n) => sum + n, 0) / (counts.length || 1);
  const known = (s) => (s.fame >= FAMOUS || s.heard ? 1 : 0);
  const weight = (s) => Math.log1p(s.fame) + Math.max(Math.log1p(s.heard), s.fame >= FAMOUS ? usual : 0);
  return songs.sort((a, b) => a.missing - b.missing || b.plain - a.plain || b.exact - a.exact || known(b) - known(a) || b.spelled - a.spelled
    || weight(b) - weight(a) || a.extra - b.extra || a.order - b.order)
    .map(({ title, artist, album, recording, fame }) => ({ title, artist, album, recording, fame }));
}

const fameOf = (song, all) => Math.max(0, ...all.filter((t) => t.artist === song.artist && t.title === song.title).map((t) => t.fame || 0));
export function createSearch({ begin, json }, { recognise }) {
  const lane = 'search', limit = PATIENCE;
  const byName = async (query) => ((await json(LABS + 'recording-search/json?' + new URLSearchParams({ query }), { lane, limit })) || [])
    .map((r) => ({
      title: r.recording_name, artist: r.artist_credit_name, album: r.release_name || undefined, recording: r.recording_mbid,
    })).filter(named);
  /** Songs that encyclopedias know. A song with several performers goes to the best known of them, unless one was typed. */
  async function byFame(query, what, text = query, slips = false) {
    const rows = (await askWikidata(json, SONGS_CALLED(words(text), slips), { lane, limit, what: text === query ? what : null })).filter(named);
    const songs = new Map(), typed = words(query);
    const weight = (r) => (words(r.artist).every((w) => typed.includes(w)) ? 1e6 : 0) + Number(r.weight || 0);
    for (const r of rows) if (!songs.has(r.item) || weight(r) > weight(songs.get(r.item))) songs.set(r.item, r);
    return [...songs.values()].map(({ title, artist, fame }) => (
      { title: title.replace(/ \((song|single)\)$/i, ''), artist, fame: Number(fame) || 0 }));
  }
  /**
   * How much a few songs are listened to: the strength of all their ties to other songs at ListenBrainz. Also says which of them are the
   * same recording, as when an artist's name is written in two scripts.
   */
  async function withListeners(songs) {
    const known = await Promise.all(songs.map((t) => recognise(t.artist, t.title)));
    const ids = [...new Set(known.map((k) => k?.recording).filter(Boolean))], heard = new Map();
    const question = post([{ recording_mbids: ids, algorithm: SIMILAR_RECORDINGS }]);
    const ties = ids.length > 1 ? await json(LABS + 'similar-recordings/json', { lane, limit, ...question }).catch(() => []) : [];
    for (const { reference_mbid: id, score } of ties || []) heard.set(id, (heard.get(id) || 0) + (Number(score) || 0));
    return songs.map((t, i) => ({ ...t, recording: known[i]?.recording || t.recording, heard: heard.get(known[i]?.recording) || 0 }));
  }
  /**
   * Famous songs for a query with a slip in it. Only the search by name forgives every typing error, so the title it understood is
   * looked for. When it understood nothing better, the slip may be the title of an unknown song. Then near words are looked for,
   * unless the words are too short for that: it would be the question that was asked already.
   */
  function nearly(query, what, plain) {
    const [best] = rank(query, plain), read = best ? words(best.title + ' ' + best.artist) : [];
    const corrected = best && words(query).some((word) => !read.includes(word)) ? core(best.title) : null;
    const typed = words(query), same = SONGS_CALLED(typed, true) === SONGS_CALLED(typed);
    const asTyped = async () => (same ? [] : byFame(query, what, query, true));
    return corrected ? byFame(query, null, corrected).catch((error) => unasked(error) ?? asTyped()) : asTyped();
  }
  return {
    /** Songs by name, from all music. `what` is "typed" or "artist", see consent.js. What was typed is never written to disk. */
    search: begin(async (query, what = null) => {
      if (!words(query).length) return [];
      const until = Date.now() + PATIENCE, left = () => until - Date.now();
      const soon = (task) => within(left(), task.catch(() => null));
      const naming = soon(byName(query)), knowing = soon(byFame(query, what)), late = {};
      const plain = await naming;
      let famous = await within(Math.max(0, left() - (PATIENCE - FIRST)), knowing, late), heard = null;
      if (famous === late) {
        // Meanwhile, listeners say something about the songs that are here already.
        [famous, heard] = await Promise.all([knowing, soon(withListeners(rank(query, plain || []).slice(0, COMPARED)))]);
      }
      if (!plain && !famous) throw new Error('No service answered.');
      // An unknown song that is spelled as typed does not rule out a slip in the name of a famous one.
      const slip = famous && !famous.some((t) => t.fame >= FAMOUS) && left() > 500;
      const nearby = slip ? soon(nearly(query, what, plain || [])) : null, first = rank(query, [...(plain || []), ...(famous || [])]);
      // Only the ones at the top are compared; the rest keep their place.
      if (!heard && first.length > 1 && left() > 300) heard = await soon(withListeners(first.slice(0, COMPARED)));
      const all = [...(plain || []), ...(famous || []), ...((await nearby) || [])];
      return clean(rank(query, [...(heard || []).map((t) => ({ ...t, fame: fameOf(t, all) })), ...all]));
    }),
  };
}
