import { fold, isTrackUri, songKey, splitTitle, squash, words } from './text.js';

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

// Album names that say the recording is a concert. "Live Through This" is only a title.
const LIVE_ALBUM = /\b(live (at|in|from|on)|unplugged|in concert|en vivo|ao vivo)\b|[([]live[)\]]|- live$/;
// Notes that splitTitle leaves in the name. In a long title they would hide among the words that do match.
const REWORKED = /\b(version|sessions?|mixed|medley|reprise|a ?cappella|orchestral|re-?recorded)\b/;
/** Which other version of the song this is, or null when it is the one that was asked for. */
function otherVersion(song, item) {
  const want = splitTitle(song.title), got = splitTitle(item.name), odd = got.versions.find((v) => !want.versions.includes(v));
  if (odd) return odd;
  if (want.versions.some((v) => !got.versions.includes(v))) return 'original';
  if (REWORKED.test(fold(got.base)) !== REWORKED.test(fold(want.base))) return 'other';
  const album = fold(item.album?.name), own = want.versions.includes('live') || (song.album && squash(song.album) === squash(item.album?.name));
  return !own && LIVE_ALBUM.test(album) ? 'live' : null;
}

/** Are these the same Spotify recording? Exact titles are not required, but artist and version are. */
export function matchSpotify(song, items) {
  const want = splitTitle(song.title), own = fold([song.title, song.artist, song.album].join(' '));
  let best = null;
  for (const item of items || []) {
    if (!isTrackUri(item?.uri) || item.is_playable === false) continue;
    const got = splitTitle(item.name), album = fold(item.album?.name);
    if (/\b(karaoke|tribute)\b/.test(album) && !/\b(karaoke|tribute)\b/.test(own)) continue;
    if (!sameArtists(song.artist, (item.artists || []).map((a) => a.name)) || otherVersion(song, item)) continue;
    const title = squash(want.base) === squash(got.base) ? 1 : Math.min(overlap(words(want.base), words(got.base)), overlap(words(got.base), words(want.base)));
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
  const want = splitTitle(song.title), found = new Map();
  for (const item of items || []) {
    if (!isTrackUri(item?.uri) || item.is_playable === false || !item.name || !item.artists?.[0]?.name) continue;
    const got = splitTitle(item.name), same = sameArtists(song.artist, item.artists.map((a) => a.name)), version = otherVersion(song, item);
    if (overlap(words(want.base), words(got.base)) < 0.6 && squash(want.base) !== squash(got.base)) continue;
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

const UNWANTED = [
  ['live', /\b(live|en vivo|ao vivo|concert|tour|festival|unplugged|sessions?|tiny desk|live lounge|tonight show|late show)\b/],
  ['cover', /\b(covers?|covered by|tribute|reaction|tutorial|lesson|how to play|drum cam)\b/],
  ['remix', /\b(remix|rework|mashup|bootleg|(?<!radio )edit)\b/],
  ['karaoke', /\bkaraoke\b/],
  ['instrumental', /\binstrumental\b/],
  ['acoustic', /\bacoustic\b/],
  ['sped up', /\b(sped up|speed up|nightcore)\b/],
  ['slowed', /\b(slowed|reverb)\b/],
  ['8d', /\b8d\b/],
  ['extended', /\b(1 hour|10 hours|one hour|loop(ed)?|full album)\b/],
];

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

  const own = ' ' + fold(song.title) + ' ' + fold(want.base) + ' ' + fold(song.artist) + ' ';
  for (const [name, test] of UNWANTED) {
    const wanted = want.versions.includes(name), found = test.test(title.replace(fold(want.base), ' ')) || (ON_CHANNEL.has(name) && test.test(channel)) || (name === 'live' && STAGES.test(channel));
    if (found && !wanted && !test.test(own)) { score -= 0.3; other ??= name; notes.push(name === 'extended' ? 'Extended upload' : 'Looks like a ' + name + ' version'); }
    if (wanted && !found && !test.test(title)) { score -= 0.25; other ??= 'original'; notes.push('Not the ' + name + ' version'); }
  }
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
export const versionNoted = ({ other, notes = [] }) => other ?? /^(?:Looks like a|Not the) (.+) version$/.exec(notes.find((n) => / version$/.test(n)) || '')?.[1] ?? null;

/** Matches are remembered per song, so a second transfer costs no search quota. */
export const matchKey = (song) => songKey(song.artist, song.title);
