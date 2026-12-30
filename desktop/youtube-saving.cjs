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
 * The next single change that brings a playlist closer to the plan, or null when it is there. `now` is what YouTube holds:
 * [{ item, video }]. Songs are added before anything is taken out, and only videos this app put there are ever taken out.
 */
function nextStep(now, { ids, placed = [], unordered = false }) {
  const rank = new Map(ids.map((id, i) => [id, i])), at = new Map();
  now.forEach(({ video }, i) => { if (rank.has(video) && !at.has(video)) at.set(video, i); });
  const there = [...at.keys()], kept = rising(there.map((id) => rank.get(id))), stay = new Set(there.filter((_id, i) => kept.has(i)));
  let last = -1;
  for (const id of ids) {
    const i = at.get(id);
    if (i === undefined) return { add: id, at: unordered ? now.length : last + 1 };
    if (!unordered && !stay.has(id) && now[i].item) return { move: now[i], from: i, at: i < last ? last : last + 1 };
    last = Math.max(last, i);
  }
  const old = new Set(placed), i = now.findIndex(({ item, video }) => item && old.has(video) && !rank.has(video));
  return i < 0 ? null : { remove: now[i], from: i };
}

// Reasons that say something about the account, the project or the playlist. Anything else is about one video.
const NOT_THE_VIDEO = /^(playlistNotFound|playlistContainsMaximumNumberOfVideos|playlistOperationUnsupported|insufficientPermissions|accessNotConfigured|youtubeSignupRequired|channel(Closed|Suspended|NotFound)|authenticatedUser\w+|accountDelegationForbidden|unsupportedSupervisedAccount)$/;
const aboutVideo = (error) => [400, 403, 404, 410].includes(error.status) && !error.quota && !error.busy
  && !NOT_THE_VIDEO.test(error.reason || '');
/** The songs that were asked for, including those YouTube refused later. */
const wanted = (x) => x.wanted || x.ids;
const same = (a, b) => a.name === b.name && a.privacy === b.privacy && wanted(a).join() === wanted(b).join();
const known = (reason, message) => Object.assign(new Error(message), { known: reason });

/**
 * Saves playlists to YouTube one change at a time. What is under way is written down before every request that cannot be repeated,
 * so a save continues after a lost reply, a used-up allowance or a restart, and never makes a second playlist or adds a song twice.
 *
 * `state.jobs` holds one unfinished save per channel. `state.saved` remembers finished ones by channel and `mark`, a name the page
 * gives each playlist, so that saving again changes the playlist that is already there.
 */
function createSaving({ api, channel, getState, persist, wait, onProgress }) {
  const job = () => getState().jobs[channel()] || null;
  const key = (mark) => channel() + '/' + mark;
  const record = (mark) => (mark && getState().saved[key(mark)]) || null;

  function status(mark) {
    const now = job(), saved = record(mark);
    return {
      unfinished: now && { name: now.name, done: now.done, total: now.ids.length, uncertain: !!now.uncertain, mark: now.mark,
        update: !!now.update },
      saved: saved && { url: address(saved.id), name: saved.name, privacy: saved.privacy, ids: wanted(saved) },
    };
  }

  /** Decide what a request to save means. Returns a finished answer, or null when there is a job to run. */
  function begin({ name, privacy, ids, mark = null, mode = null }) {
    const plan = { name, privacy, ids: [...ids], wanted: [...ids] }, open = job(), saved = record(mark);
    if (open) {
      if (!(mark && open.mark === mark) && !same(open,
        plan)) throw Object.assign(new Error('An earlier YouTube save is unfinished. Continue it or set it aside first.'),
        { unfinished: true });
      if (!same(open, plan)) Object.assign(open, plan, { refused: [], details: open.uncertain || !!open.id });
      return null;
    }
    if (saved && mode !== 'new') {
      if (same(saved, plan)) return { url: address(saved.id), count: ids.length, refused: [], already: true, mark, name, ids: wanted(saved) };
      if (mode !== 'update') throw known('saved', 'This playlist is already on YouTube.');
    }
    const again = mode === 'update' && saved;
    getState().jobs[channel()] = {
      ...plan, mark, channel: channel(), id: again ? saved.id : null, placed: again ? [...saved.placed] : [], update: !!again,
      details: !!again && (saved.name !== name || saved.privacy !== privacy), done: 0, refused: [], uncertain: false, started: Date.now(),
    };
    return null;
  }

  function remember(done) {
    const { saved } = getState();
    if (!done.id || !done.mark) return;
    saved[key(done.mark)] = { id: done.id, channel: done.channel, name: done.name, privacy: done.privacy, ids: wanted(done),
      placed: done.placed, at: Date.now() };
    const old = Object.keys(saved).sort((a, b) => saved[b].at - saved[a].at).slice(500);
    for (const k of old) delete saved[k];
  }
  /** Stop working on an unfinished save. What was made stays known, so saving that playlist again still finds it. */
  async function setAside() {
    const now = job();
    if (!now) return;
    remember({ ...now, wanted: now.placed });
    delete getState().jobs[channel()];
    await persist();
  }

  const DELAYS = [1500, 3000, 6000];
  /** A playlist that was just created can be unknown to other YouTube servers for a few seconds. */
  async function patiently(now, run) {
    for (let attempt = 0; ; attempt++) {
      try { return await run(); } catch (error) {
        if (error.reason !== 'playlistNotFound') throw error;
        if (now.update) {
          delete getState().jobs[channel()]; delete getState().saved[key(now.mark)];
          await persist();
          throw known('gone', '“' + now.name + '” is no longer on YouTube. You can save it as a new playlist.');
        }
        if (attempt >= DELAYS.length) { error.message = 'YouTube cannot find the playlist it just created. Check it on YouTube, then continue. No second playlist was made.'; throw error; }
        await wait(DELAYS[attempt]);
      }
    }
  }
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
  const contents = async (now) => (await patiently(now, () => pages('playlistItems', { part: 'contentDetails', playlistId: now.id }, 6000)))
    .map((t) => ({ item: t.id, video: t.contentDetails.videoId }));

  /** Did YouTube make the playlist although its answer was lost? An empty one with our name and note, made since, is that one. */
  async function lookFor(now) {
    const mine = await pages('playlists', { part: 'snippet,contentDetails', mine: 'true' }, 1000),
      taken = new Set(Object.values(getState().saved).map((s) => s.id));
    return mine.find((p) => p.snippet?.title === (now.asked || now.name) && p.snippet.description === NOTE && !p.contentDetails?.itemCount
      && !taken.has(p.id)
      && Date.parse(p.snippet.publishedAt) >= now.started - 5 * MINUTE)?.id || null;
  }
  async function settle(now) {
    const id = await lookFor(now);
    if (id) Object.assign(now, { id, uncertain: false });
    else if (Date.now() - now.started < 2 * MINUTE) throw known('uncertain',
      'YouTube did not confirm whether it created “' + now.name + '”, and does not list it yet. Wait two minutes, then look again.');
    else now.uncertain = false;
    await persist();
    if (!id) throw known('absent', 'YouTube did not create “' + now.name + '”. Continue to create it now.');
  }
  async function create(now) {
    Object.assign(now, { uncertain: true, started: Date.now(), asked: now.name, details: false });
    await persist(); // written before the request, so a crash cannot lead to a second playlist
    try {
      const made = await api('playlists', { part: 'snippet,status' },
        { body: { snippet: { title: now.name, description: NOTE }, status: { privacyStatus: now.privacy } } });
      if (!made?.id) throw Object.assign(new Error(), { ambiguous: true });
      Object.assign(now, { id: made.id, uncertain: false });
      await persist();
    } catch (error) {
      if (error.status && !error.ambiguous) { delete getState().jobs[channel()]; await persist(); throw error; }
      throw known('uncertain', 'YouTube did not confirm whether it created “' + now.name + '”. Your list is safe. Continue, and the app looks for it before making anything.');
    }
    await wait(2500);
  }
  /** A new name or visibility. A description someone wrote on YouTube is kept. */
  async function describe(now) {
    const { items } = await patiently(now, () => api('playlists', { part: 'snippet', id: now.id }));
    if (!items?.length) return patiently(now, () => Promise.reject(Object.assign(new Error(), { reason: 'playlistNotFound' })));
    const snippet = { title: now.name, description: items[0].snippet?.description ?? NOTE };
    await api('playlists', { part: 'snippet,status' },
      { method: 'PUT', body: { id: now.id, snippet, status: { privacyStatus: now.privacy } } });
    now.details = false;
    await persist();
  }

  const spot = (now, video, position) => ({ playlistId: now.id, resourceId: { kind: 'youtube#video', videoId: video },
    ...(now.unordered ? {} : { position }) });
  /** Do one step at YouTube, and the same to our copy of the list. */
  async function carryOut(now, list, step) {
    if (step.add) {
      const made = await patiently(now, () => api('playlistItems', { part: 'snippet' }, { body: { snippet: spot(now, step.add, step.at) } }));
      list.splice(step.at, 0, { item: made?.id || null, video: step.add });
      if (!now.placed.includes(step.add)) now.placed.push(step.add);
    } else if (step.move) {
      await api('playlistItems', { part: 'snippet' },
        { method: 'PUT', body: { id: step.move.item, snippet: spot(now, step.move.video, step.at) } });
      list.splice(step.from, 1);
      list.splice(step.at, 0, step.move);
    } else {
      await api('playlistItems', { id: step.remove.item },
        { method: 'DELETE' }).catch((error) => { if (error.reason !== 'playlistItemNotFound') throw error; });
      list.splice(step.from, 1);
      now.placed = now.placed.filter((id) => id !== step.remove.video);
    }
  }

  async function run() {
    const now = job(), fresh = !now.id;
    if (now.uncertain) await settle(now);
    if (!now.id) await create(now);
    if (now.details) await describe(now);
    // A playlist from before may already hold songs we never heard back about, so look first.
    let list = fresh && !now.update && !now.done ? [] : await contents(now), retries = 0, worked = false, refusals = [];
    const count = () => { const there = new Set(list.map((x) => x.video)); now.done = now.ids.filter((id) => there.has(id)).length; };
    const takeBack = async () => {
      for (const { id, at } of refusals.reverse()) { now.ids.splice(at, 0, id); now.refused = now.refused.filter((r) => r !== id); }
      await persist();
    };
    for (let step; (step = nextStep(list, now));) {
      count();
      onProgress({ done: now.done, total: now.ids.length });
      try {
        await carryOut(now, list, step);
        retries = 0;
        if (step.add) { worked = true; count(); }
        await persist();
      } catch (error) {
        if (['manualSortRequired', 'invalidPlaylistItemPosition'].includes(error.reason) && !now.unordered) { now.unordered = true;
          await persist(); continue; }
        if (step.add && error.reason === 'videoAlreadyInPlaylist') { list.splice(step.at, 0, { item: null, video: step.add }); continue; }
        if (step.add && aboutVideo(error)) {
          // Leave this one out and carry on. If YouTube takes nothing at all, the videos are not the problem.
          const at = now.ids.indexOf(step.add);
          now.ids.splice(at, 1); now.refused.push(step.add);
          if (error.reason !== 'videoNotFound') refusals.push({ id: step.add, at });
          if (!worked && refusals.length >= 10) { await takeBack(); throw error; }
          await persist();
          if (!now.ids.length && refusals.length) { await takeBack(); throw error; }
          if (!now.ids.length) { await setAside(); throw new Error('None of these videos are available on YouTube any more.'); }
          continue;
        }
        await persist();
        if (!(error.busy || (error.ambiguous && error.status)) || retries >= 3) throw error;
        // Temporary refusal: wait, look at what arrived, then carry on from there.
        await wait(2000 * 2 ** retries++);
        list = await contents(now);
      }
    }
    count();
    onProgress({ done: now.ids.length, total: now.ids.length });
    remember(now);
    delete getState().jobs[channel()];
    await persist();
    return { url: address(now.id), count: now.ids.length, refused: now.refused, updated: now.update, mark: now.mark, name: now.name,
      ids: wanted(now) };
  }

  return { status, begin, run, setAside, pending: () => !!job() };
}

/** Bring what earlier versions stored into shape, and drop what may no longer be kept. */
function tidy(state, now = Date.now()) {
  const next = { ...state, jobs: { ...state.jobs }, saved: { ...state.saved }, left: { ...state.left } }, { job } = state;
  delete next.job; // one unfinished save, as kept before there was one per channel
  if (job && !job.complete) {
    const { id = null, name, privacy, ids, channel, uncertain, done = 0, skipped = [] } = job;
    next.jobs[channel] ??= { id, name, privacy, ids, channel, uncertain, done, refused: skipped, placed: ids.slice(0, done), mark: null,
      update: false, started: 0 };
  }
  // YouTube's rules: what it says about an account goes after 30 days unless asked for again, and a week after disconnecting.
  const { session } = next;
  if (session?.channel && !(now - session.channel.at < 30 * DAY)) next.session = { ...session,
    channel: { id: session.channel.id, title: '' } };
  for (const [channel, since] of Object.entries(next.left)) {
    if (now - since < 7 * DAY) continue;
    delete next.left[channel]; delete next.jobs[channel];
    for (const [k, s] of Object.entries(next.saved)) if (s.channel === channel) delete next.saved[k];
  }
  return next;
}

module.exports = { createSaving, nextStep, tidy };
