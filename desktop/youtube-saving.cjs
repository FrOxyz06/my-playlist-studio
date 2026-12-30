'use strict';
const MINUTE = 60000, DAY = 86400000;
const NOTE = 'Made with Playlist Studio';
const address = (id) => 'https://www.youtube.com/playlist?list=' + encodeURIComponent(id);

/** Which positions of a list of numbers can stay where they are, so that the fewest have to move (longest rising run). */
function rising(values) {
  const ends = [], before = [];
  values.forEach((value, i) => {
    let low = 0, high = ends.length;
    while (low < high) { const mid = (low + high) >> 1; if (values[ends[mid]] < value) low = mid + 1; else high = mid; }
    before[i] = low ? ends[low - 1] : -1;
    ends[low] = i;
  });
  const keep = new Set();
  for (let i = ends.at(-1) ?? -1; i >= 0; i = before[i]) keep.add(i);
  return keep;
}

/**
 * The next single change that brings a playlist closer to `target`, or null when it is there. Both are lists of entries; an entry that
 * stays is the same object in both. Songs are added before anything is taken out.
 */
function nextStep(list, target, { unordered = false } = {}) {
  const goal = new Map(target.map((e, i) => [e, i])), at = new Map(list.map((e, i) => [e, i]));
  const there = list.filter((e) => goal.has(e)), kept = rising(there.map((e) => goal.get(e)));
  const stay = new Set(there.filter((_e, i) => kept.has(i)));
  let last = -1;
  for (const e of target) {
    const i = at.get(e);
    if (i === undefined) return { step: { add: e.id, at: unordered ? list.length : last + 1 }, value: e };
    if (!unordered && !stay.has(e) && e.item) return { step: { move: e.id, from: i, at: i < last ? last : last + 1 }, value: e };
    last = Math.max(last, i);
  }
  const i = list.findIndex((e) => e.item && !goal.has(e));
  return i < 0 ? null : { step: { remove: list[i].id, from: i }, value: list[i] };
}

// Reasons that say something about the account, the project or the playlist. Anything else is about one video.
const NOT_THE_VIDEO = new RegExp('^(playlistContainsMaximumNumberOfVideos|playlistOperationUnsupported|insufficientPermissions'
  + '|accessNotConfigured|youtubeSignupRequired|channel(Closed|Suspended|NotFound)|authenticatedUser\\w+|accountDelegationForbidden'
  + '|unsupportedSupervisedAccount)$');
/** What an error means for the save that ran into it. */
function trouble(error) {
  const { reason = '', status } = error;
  if (error.busy || (error.ambiguous && status)) return 'busy';
  if (reason === 'playlistNotFound') return 'missing';
  if (reason === 'manualSortRequired' || reason === 'invalidPlaylistItemPosition') return 'unordered';
  if (reason === 'videoAlreadyInPlaylist') return 'there';
  if (reason === 'videoNotFound') return 'unavailable';
  return [400, 403, 404, 410].includes(status) && !error.quota && !NOT_THE_VIDEO.test(reason) ? 'refused' : null;
}

/** YouTube as src/core/saving.js needs it. `taken()` are the playlists that are already known. */
function youtubeService({ api, taken }) {
  async function pages(endpoint, params, limit) {
    const out = [];
    let pageToken;
    do {
      const page = await api(endpoint, { ...params, maxResults: '50', ...(pageToken ? { pageToken } : {}) });
      out.push(...(page.items || []));
      pageToken = page.nextPageToken;
    } while (pageToken && out.length < limit);
    return out;
  }
  const details = (p) => ({ name: p?.snippet?.title ?? null, privacy: p?.status?.privacyStatus ?? null });
  const one = async (id) => (await api('playlists', { part: 'snippet,status', id })).items?.[0];
  return {
    name: 'YouTube', address, trouble, next: nextStep,
    pause: 2500, // a playlist that was just created can be unknown to other YouTube servers for a few seconds
    async create({ name, privacy }) {
      const made = await api('playlists', { part: 'snippet,status' },
        { body: { snippet: { title: name, description: NOTE }, status: { privacyStatus: privacy } } });
      if (!made?.id) throw Object.assign(new Error('YouTube did not confirm the playlist.'), { ambiguous: true });
      return { id: made.id, ...details(made) };
    },
    /** An empty playlist with our name and note, made since, is the one whose answer was lost. A filled one is for the person to judge. */
    async find({ name, at }, known) {
      const mine = await pages('playlists', { part: 'snippet,contentDetails', mine: 'true' }, 1000), old = new Set([...taken(), known]);
      const maybe = mine.filter((p) => p.snippet?.title === name && p.snippet.description === NOTE && !old.has(p.id)
        && Date.parse(p.snippet.publishedAt) >= at - 5 * MINUTE), sure = maybe.find((p) => !p.contentDetails?.itemCount);
      return sure ? { id: sure.id } : { maybe: maybe[0]?.id };
    },
    async read(id) {
      try {
        const playlist = await one(id);
        if (!playlist) return null;
        const items = await pages('playlistItems', { part: 'contentDetails', playlistId: id }, 6000);
        return { ...details(playlist), list: items.map((t) => ({ item: t.id, id: t.contentDetails.videoId })) };
      } catch (error) { if (error.reason === 'playlistNotFound') return null; throw error; }
    },
    /** A new name or visibility. A description someone wrote is kept, and the visibility is only sent when it should change. */
    async describe(id, { name, privacy, privacyChanged }) {
      const snippet = { title: name, description: (await one(id))?.snippet?.description ?? NOTE };
      const body = { id, snippet, ...(privacyChanged ? { status: { privacyStatus: privacy } } : {}) };
      const now = await api('playlists', { part: privacyChanged ? 'snippet,status' : 'snippet' }, { method: 'PUT', body });
      return privacyChanged && now?.status ? details(now) : details(await one(id));
    },
    async apply(id, step, entry, { unordered }) {
      const resourceId = { kind: 'youtube#video', videoId: entry.id };
      const snippet = { playlistId: id, resourceId, ...(unordered ? {} : { position: step.at }) };
      if (step.add) return (await api('playlistItems', { part: 'snippet' }, { body: { snippet } }))?.id;
      if (step.move) return void (await api('playlistItems', { part: 'snippet' }, { method: 'PUT', body: { id: entry.item, snippet } }));
      await api('playlistItems', { id: entry.item }, { method: 'DELETE' })
        .catch((error) => { if (error.reason !== 'playlistItemNotFound') throw error; });
    },
  };
}

/** Bring what earlier versions stored into shape, and drop what may no longer be kept. */
function tidy(state, now = Date.now()) {
  const next = { ...state, saved: { ...state.saved }, left: { ...state.left } }, { job } = state;
  delete next.job; // one unfinished save, as kept before every playlist had its own record
  if (job && !job.complete) {
    const { id = null, name, privacy, ids, channel, uncertain, done = 0, skipped = [] } = job, placed = ids.slice(0, done);
    next.saved[channel + '/'] ??= { id, seen: id && { name, privacy, ids: placed }, step: id && ids[done] ? { add: ids[done], at: done } : null,
      doubt: uncertain || !id ? { name, privacy, at: 0 } : null, want: { name, privacy, ids }, asked: null, placed, refused: skipped, out: [],
      loose: false, exact: false, before: null, at: now };
  }
  // YouTube's rules: what it says about an account goes after 30 days unless asked for again, and a week after disconnecting.
  const { session } = next;
  if (session?.channel?.title && !(now - session.channel.at < 30 * DAY)) next.session = { ...session,
    channel: { id: session.channel.id, title: '' } };
  for (const [channel, since] of Object.entries(next.left)) {
    if (now - since < 7 * DAY) continue;
    delete next.left[channel];
    for (const key of Object.keys(next.saved)) if (key.startsWith(channel + '/')) delete next.saved[key];
  }
  return next;
}

module.exports = { address, nextStep, tidy, youtubeService };
