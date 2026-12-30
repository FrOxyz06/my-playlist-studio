import { EDITION, FEATURE, fold, isTrackUri, songKey, splitTitle, squash, words } from './text.js';

const overlap = (wanted, found) => { const set = new Set(found); return wanted.length ? wanted.filter((w) => set.has(w)).length / wanted.length : 0; };

const COVERS = /\b(karaoke|tribute|covers?|covered by|made famous|in the style of|originally performed)\b/;
const JOINERS = new Set(['and', 'the', 'with', 'feat', 'ft', 'featuring', 'x', 'vs']);
/** "Bob Marley" is also "Bob Marley & The Wailers", but "Adele" is not "Adele Tribute Band" or "Adelene". */
function sameArtist(wanted, found, also = JOINERS) {
  if (squash(wanted) === squash(found)) return true;
  if (COVERS.test(fold(found)) && !COVERS.test(fold(wanted))) return false;
  const [short, long] = [words(wanted), words(found)].sort((a, b) => a.length - b.length);
  return short.length > 0 && short.join('').length > 3 && short.every((w, i) => w === long[i]) && also.has(long[short.length]);
}

const NAMES = /\s*(?:,|;|&|\band\b|\bfeat\b\.?|\bft\b\.?|\bfeaturing\b|\bwith\b)\s*/i;
/** A song credited to several people counts when all of them are on it, in any order. */
function sameArtists(wanted, found) {
  if (found.some((name) => sameArtist(wanted, name))) return true;
  const all = wanted.split(NAMES).filter(Boolean);
  return all.length > 1 && all.every((one) => found.some((name) => squash(one) === squash(name)));
}
/** "Paul McCartney & Wings" is sometimes credited to Wings alone. Only good enough beside the exact title. */
const oneOfThem = (wanted, found) => !/[,;]|\b(feat|ft|featuring|with)\b/i.test(wanted)
  && wanted.split(/\s+(?:&|and)\s+/i).some((one, _i, all) => all.length > 1 && found.some((name) => squash(one) === squash(name)));

// Words that name another version of a song. They only count as a note about it: in brackets, after a dash, or behind the title.
const any = (text) => new RegExp(text.normalize('NFKD'));
const MARKS = [
  ['live', any('\\b(live|en vivo|ao vivo|en directo|dal vivo|en concert|concert|tour|festival|unplugged|sessions?|tiny desk|tonight show|late show)\\b'
    + '|ライブ|라이브|现场|現場')],
  ['cover', /\b(covers?|covered|tribute|reaction|tutorial|lesson|how to play|drum cam|made famous|in the style of|originally performed)\b/],
  ['remix', /\b(remix|rmx|rework|mashup|bootleg|(club|dub|vip|extended) mix|(?<!\b(radio|single|album|video|clean|original) )edit)\b/],
  ['karaoke', /\bkaraoke\b/],
  ['instrumental', /\binstrumental\b/],
  ['acoustic', /\b(acoustic|stripped)\b/],
  ['demo', /\bdemo\b/],
  ['piano', /\bpiano (version|ver|mix|solo)\b|^piano$/],
  ['orchestral', /\b(orchestral?|symphonic|philharmonic)\b/],
  ['re-recorded', /\b(re ?recorded|\w+s version)\b/],
  ['sped up', /\b(sped up|speed up|nightcore)\b/],
  ['slowed', /\b(slowed|reverb)\b/],
  ['8d', /\b8d\b/],
  ['extended', /\b(extended|1 hour|10 hours|one hour|loop(ed)?|full album)\b/],
  ['medley', /\bmedley\b/],
  ['reprise', /\breprise\b/],
  ['mixed', /\bmixed\b/],
  ['a cappella', /\ba ?cap+ella\b/],
];
const marksIn = (text) => { const plain = words(text).join(' '); return MARKS.filter(([, test]) => test.test(plain)).map(([name]) => name); };
// Notes about the same recording, besides those in text.js.
const SAME = /\b(radio|single|album|video) (edit|version|mix)\b|^(theme |music )?from\b|\bsoundtrack\b|\bmotion picture\b/;
const harmless = (note) => EDITION.test(note) || FEATURE.test(note.trim()) || SAME.test(note.trim());

const OPEN = '([\u3010\u300c\u300e\u3008\u300a\u3014', CLOSE = ')\\]\u3011\u300d\u300f\u3009\u300b\u3015';
const PIECE = new RegExp(`[${OPEN}]([^${OPEN}${CLOSE}]*)[${CLOSE}]|[^${OPEN}${CLOSE}]+`, 'g');
/** The parts of a title in order: what is in brackets, and what stands between dashes and bars. */
const pieces = (title) => [...fold(title).matchAll(PIECE)].flatMap(([all, note]) => (note !== undefined ? [{ text: note, note: true }]
  : all.split(/(?:^|\s+)[-–—~:]+(?:\s+|$)|\s*[|•]\s*|\s*\/\/\s*/).filter((t) => t.trim()).map((text) => ({ text, note: false }))));

/** A title without its notes: "Levels - Radio Edit" is "Levels", and "Blue (Da Ba Dee)" stays whole. */
function bare(title) {
  const isNote = (text) => harmless(fold(text)) || marksIn(text).length > 0, { base } = splitTitle(title);
  const [first, ...rest] = base.replace(/\s*[([]([^()[\]]*)[)\]]/g, (all, note, at) => (at && isNote(note) ? '' : all)).split(/ [-–—] /);
  return [first, ...rest.filter((part) => !isNote(part))].join(' - ').trim() || base;
}
/** The notes in `title` beside the song's own name. `also` lists texts that may stand there, such as the artist. */
function notesIn(title, name, also = []) {
  const parts = pieces(title), own = words(name), known = new Set([...pieces(name).map((p) => p.text), ...also].map(squash));
  const fit = parts.map((p) => overlap(own, words(p.text)) - (p.note ? 0.01 : 0)), main = fit.indexOf(Math.max(...fit)), notes = [];
  parts.forEach((p, i) => {
    if (i === main) {
      const said = words(p.text);
      let last = -1;
      for (const w of own) { const at = said.indexOf(w, last + 1); if (at >= 0) last = at; }
      if (last + 1 < said.length) notes.push({ text: said.slice(last + 1).join(' '), behind: true });
    } else if ((p.note || i > main) && (!known.has(squash(p.text)) || marksIn(p.text).some((m) => squash(m) === squash(p.text)))) notes.push(p);
  });
  return notes;
}
const marksOf = (...args) => [...new Set(notesIn(...args).flatMap((n) => marksIn(n.text)))];

// Album names that say the recording is a concert. "Live Through This" is only a title.
const LIVE_ALBUM = /\b(live (at|in|from|on)|unplugged|in concert|en vivo|ao vivo)\b|[([]live[)\]]|- live$/;
/** Which other version of the song this is, or null when it is the one that was asked for. */
function otherVersion(song, item) {
  const name = bare(song.title), want = marksOf(song.title, name), got = marksOf(item.name, name);
  // Notes nobody can place, such as "10 Minute Version" or somebody's own mix, have to be on both.
  const unknown = (title) => notesIn(title, name).filter((n) => !n.behind && !harmless(n.text) && !marksIn(n.text).length).map((n) => squash(n.text));
  const asked = unknown(song.title), found = unknown(item.name);
  // Whoever asks for the 10 minute version means that one, also where it is called "Taylor's Version" as well.
  const odd = got.find((v) => !want.includes(v) && !(v === 're-recorded' && /\bversion\b/.test(fold(name))));
  if (odd) return odd;
  if (want.some((v) => !got.includes(v))) return 'original';
  if (found.some((n) => !squash(song.title).includes(n)) || asked.some((n) => !squash(item.name).includes(n))) return 'other';
  const album = fold(item.album?.name), own = want.includes('live') || (song.album && squash(song.album) === squash(item.album?.name));
  return !own && LIVE_ALBUM.test(album) ? 'live' : null;
}

/** Are these the same Spotify recording? Exact titles are not required, but artist and version are. */
export function matchSpotify(song, items) {
  const want = bare(song.title), own = fold([song.title, song.artist, song.album].join(' '));
  let best = null;
  for (const item of items || []) {
    if (!isTrackUri(item?.uri) || item.is_playable === false) continue;
    const got = bare(item.name), album = fold(item.album?.name), exact = squash(want) === squash(got);
    if (/\b(karaoke|tribute)\b/.test(album) && !/\b(karaoke|tribute)\b/.test(own)) continue;
    const by = (item.artists || []).map((a) => a.name);
    if (!(sameArtists(song.artist, by) || (exact && oneOfThem(song.artist, by))) || otherVersion(song, item)) continue;
    const title = exact ? 1 : Math.min(overlap(words(want), words(got)), overlap(words(got), words(want)));
    if (title < 0.75) continue;
    let score = title;
    if (song.album && item.album?.name && squash(splitTitle(song.album).base) === squash(splitTitle(item.album.name).base)) score += 0.1;
    if (song.durationMs && item.duration_ms) score -= Math.min(0.3, Math.abs(song.durationMs - item.duration_ms) / 60000);
    if (/\bcovers?\b/.test(album) && !/\bcovers?\b/.test(own)) score -= 0.3;
    if (!best || score > best.score) best = { score, item };
  }
  return best && best.score >= 0.6 ? best.item : null;
}

const VERSION_NAMES = { live: 'Live version', cover: 'Cover version', original: 'Original version', other: 'Another version' };
/**
 * Songs that were not close enough to take without asking, for a person to choose from: other versions by the same artist first,
 * then the same title by someone else.
 */
export function nearSpotify(song, items, limit = 3) {
  const want = bare(song.title), found = new Map();
  for (const item of items || []) {
    if (!isTrackUri(item?.uri) || item.is_playable === false || !item.name || !item.artists?.[0]?.name) continue;
    const got = bare(item.name), same = sameArtists(song.artist, item.artists.map((a) => a.name)), version = otherVersion(song, item);
    if (overlap(words(want), words(got)) < 0.6 && squash(want) !== squash(got)) continue;
    const why = !same ? 'By ' + item.artists[0].name : !version ? 'Similar title' : VERSION_NAMES[version] || version[0].toUpperCase() + version.slice(1) + ' version';
    const key = squash(item.name) + '|' + squash(item.artists[0].name);
    if (!found.has(key)) found.set(key, { uri: item.uri, title: item.name, artist: item.artists[0].name, why, far: same ? 0 : 1 });
  }
  return [...found.values()].sort((a, b) => a.far - b.far).slice(0, limit).map(({ far: _far, ...rest }) => rest);
}

export const secondsOf = (iso) => {
  const m = String(iso || '').match(/^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/);
  return m ? +(m[1] || 0) * 86400 + +(m[2] || 0) * 3600 + +(m[3] || 0) * 60 + +(m[4] || 0) : 0;
};

const OFFICIAL = new Set([...JOINERS, 'official', 'music', 'channel', 'band', 'tv', 'records', 'hd']), ON_CHANNEL = new Set(['cover', 'karaoke', 'instrumental', 'sped up', 'slowed']);
// Channels that only film performances.
const STAGES = /^(kexp|npr music|audiotree( live)?|bbc radio 1|colors|a colors show|jimmy kimmel live|the tonight show starring jimmy fallon)$/;

/**
 * Score a YouTube video against a song. Returns a 0–1 confidence and the reasons behind it, so the review
 * screen can say why a match looks wrong instead of only that it does. `other` names a version nobody asked for.
 */
export function scoreVideo(song, video) {
  const title = fold(video.title), channel = fold(video.channel), want = splitTitle(song.title), notes = [];
  const nameWords = words(want.base), artistWords = words(song.artist.replace(/ (feat|ft|featuring)\b.*$/i, '')), topic = channel.endsWith(' - topic');
  const byArtist = sameArtist(song.artist, channel.replace(/ - topic$/, '').replace(/ ?vevo$/, ''), OFFICIAL);
  const hasTitle = nameWords.length ? overlap(nameWords, words(title)) : title.includes(fold(want.base)) ? 1 : 0;
  const hasArtist = byArtist ? 1 : artistWords.length ? overlap(artistWords, words(title + ' ' + channel)) : 0;

  let score = 0.5 * hasTitle + 0.28 * hasArtist, other = null;
  if (topic && byArtist) { score += 0.16; notes.push('Official audio'); }
  else if (byArtist) { score += 0.12; notes.push('Artist channel'); }
  if (/\bofficial (audio|video|music video|lyric video|visualizer)\b/.test(title)) score += 0.03;

  const name = bare(song.title), asked = marksOf(song.title, name), found = marksOf(video.title, name, [song.artist, song.album].filter(Boolean));
  if (!byArtist) for (const [mark, test] of MARKS) if (ON_CHANNEL.has(mark) && test.test(words(video.channel).join(' '))) found.push(mark);
  if (STAGES.test(channel)) found.push('live');
  for (const mark of new Set(found)) if (!asked.includes(mark)) { score -= 0.3; other ??= mark; notes.push(`Looks like ${a(mark)} version`); }
  for (const mark of asked) if (!found.includes(mark)) { score -= 0.25; other ??= 'original'; notes.push('Not the ' + mark + ' version'); }
  const length = video.seconds ?? secondsOf(video.duration), wantLength = song.durationMs ? song.durationMs / 1000 : 0;
  if (length && wantLength) {
    const off = Math.abs(length - wantLength);
    if (off <= 4) score += 0.1;
    else if (off > 60) { score -= 0.3; notes.push(length > wantLength ? 'Much longer' : 'Much shorter'); }
    else if (off > 15) { score -= 0.1; notes.push(length > wantLength ? 'Longer than the song' : 'Shorter than the song'); }
  }
  if (hasTitle < 0.6) notes.push('Title differs');
  if (hasArtist < 0.5) notes.push('Artist not named');
  // Someone else's upload can be the song itself, or that person singing it. Worth a look either way.
  if (!byArtist && score >= 0.8) { score = 0.79; notes.push('Not from the artist'); }
  return { score: Math.max(0, Math.min(1, score)), notes, other };
}

/** "a live", "an acoustic": for sentences about versions. */
export const a = (mark) => (/^([aeio]|8)/.test(mark) ? 'an ' : 'a ') + mark;
export const confidence = (score) => (score >= 0.8 ? 'high' : score >= 0.55 ? 'medium' : 'low');

/** May this video be used without asking? Never when it is unlikely, or a live, cover or other version nobody asked for. */
export const usable = (match) => !!match.chosen || (confidence(match.score) !== 'low' && !match.other);

/** Best first. The song itself always comes before another version of it. */
export function rankVideos(song, videos) {
  return videos.map((v) => ({ ...v, ...scoreVideo(song, v) })).sort((a, b) => usable(b) - usable(a) || b.score - a.score);
}
/** The best video with the runners-up beside it, or null. */
export function pickVideo(song, videos) {
  const ranked = rankVideos(song, videos);
  return ranked.length ? { ...ranked[0], candidates: ranked.slice(0, 6) } : null;
}

/** YouTube lets apps keep what it says about a video for 30 days. */
export const MONTH = 30 * 86400000;
/** A match without YouTube's details once they are too old, or null when there is nothing to remove. The person's own choice stays. */
export function forgetOldDetails(match, now = Date.now()) {
  if (now - (match.at || 0) < MONTH || !['title', 'channel', 'duration', 'notes', 'candidates'].some((name) => name in match)) return null;
  const { id, score, chosen = false, at = 0 } = match;
  return { id, score, chosen, other: versionNoted(match), at };
}
/** Matches saved before versions had their own field say it in their notes. */
export const versionNoted = ({ other, notes = [] }) => other ?? /^(?:Looks like an?|Not the) (.+) version$/.exec(notes.find((n) => / version$/.test(n)) || '')?.[1] ?? null;

/** Matches are remembered per song, so a second transfer costs no search quota. */
export const matchKey = (song) => songKey(song.artist, song.title);
