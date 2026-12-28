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

/** Are these the same Spotify recording? Exact titles are not required, but artist and version are. */
export function matchSpotify(song, items) {
  const want = splitTitle(song.title), own = fold([song.title, song.artist, song.album].join(' '));
  let best = null;
  for (const item of items || []) {
    if (!isTrackUri(item?.uri) || item.is_playable === false) continue;
    const got = splitTitle(item.name), album = fold(item.album?.name);
    if (/\b(karaoke|tribute)\b/.test(album) && !/\b(karaoke|tribute)\b/.test(own)) continue;
    if (!(item.artists || []).some((a) => sameArtist(song.artist, a.name)) || want.versions.join() !== got.versions.join()) continue;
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

export const secondsOf = (iso) => {
  const m = String(iso || '').match(/^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/);
  return m ? +(m[1] || 0) * 86400 + +(m[2] || 0) * 3600 + +(m[3] || 0) * 60 + +(m[4] || 0) : 0;
};

const UNWANTED = [
  ['live', /\b(live|concert|tour|festival|unplugged|session)\b/],
  ['cover', /\b(covers?|covered by|tribute|reaction|tutorial|lesson|how to play|drum cam)\b/],
  ['remix', /\b(remix|rework|mashup|bootleg|edit)\b/],
  ['karaoke', /\bkaraoke\b/],
  ['instrumental', /\binstrumental\b/],
  ['acoustic', /\bacoustic\b/],
  ['sped up', /\b(sped up|speed up|nightcore)\b/],
  ['slowed', /\b(slowed|reverb)\b/],
  ['8d', /\b8d\b/],
  ['extended', /\b(1 hour|10 hours|one hour|loop(ed)?|full album)\b/],
];

const OFFICIAL = new Set([...JOINERS, 'official', 'music', 'channel', 'band', 'tv', 'records', 'hd']), ON_CHANNEL = new Set(['cover', 'karaoke', 'instrumental', 'sped up', 'slowed']);

/**
 * Score a YouTube video against a song. Returns a 0–1 confidence and the reasons behind it, so the review
 * screen can say why a match looks wrong instead of only that it does.
 */
export function scoreVideo(song, video) {
  const title = fold(video.title), channel = fold(video.channel), want = splitTitle(song.title), notes = [];
  const nameWords = words(want.base), artistWords = words(song.artist), topic = channel.endsWith(' - topic');
  const byArtist = sameArtist(song.artist, channel.replace(/ - topic$/, '').replace(/ ?vevo$/, ''), OFFICIAL);
  const hasTitle = nameWords.length ? overlap(nameWords, words(title)) : title.includes(fold(want.base)) ? 1 : 0;
  const hasArtist = byArtist ? 1 : artistWords.length ? overlap(artistWords, words(title + ' ' + channel)) : 0;

  let score = 0.5 * hasTitle + 0.28 * hasArtist;
  if (topic && byArtist) { score += 0.16; notes.push('Official audio'); }
  else if (byArtist) { score += 0.12; notes.push('Artist channel'); }
  if (/\bofficial (audio|video|music video|lyric video|visualizer)\b/.test(title)) score += 0.03;

  const own = ' ' + fold(song.title) + ' ' + fold(want.base) + ' ' + fold(song.artist) + ' ';
  for (const [name, test] of UNWANTED) {
    const wanted = want.versions.includes(name), found = test.test(title.replace(fold(want.base), ' ')) || (ON_CHANNEL.has(name) && test.test(channel));
    if (found && !wanted && !test.test(own)) { score -= 0.3; notes.push(name === 'extended' ? 'Extended upload' : 'Looks like a ' + name + ' version'); }
    if (wanted && !found && !test.test(title)) { score -= 0.25; notes.push('Not the ' + name + ' version'); }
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
  return { score: Math.max(0, Math.min(1, score)), notes };
}

export const confidence = (score) => (score >= 0.8 ? 'high' : score >= 0.55 ? 'medium' : 'low');

export function rankVideos(song, videos) {
  return videos.map((v) => ({ ...v, ...scoreVideo(song, v) })).sort((a, b) => b.score - a.score);
}

/** Matches are remembered per song, so a second transfer costs no search quota. */
export const matchKey = (song) => songKey(song.artist, song.title);
