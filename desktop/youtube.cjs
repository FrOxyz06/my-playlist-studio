'use strict';
const crypto = require('node:crypto'), http = require('node:http');
const { address, tidy, youtubeService } = require('./youtube-saving.cjs');

const SCOPE = 'https://www.googleapis.com/auth/youtube';
const VIDEO = /^[\w-]{11}$/;
const SEARCHES_PER_DAY = 100; // YouTube's separate daily allowance for search.list

function parseConfig(value) {
  const c = value?.installed;
  if (!c || typeof c.client_id !== 'string' || !/^[-\w.]+\.apps\.googleusercontent\.com$/.test(c.client_id) || typeof c.client_secret !== 'string' || !c.client_secret || c.client_secret.length > 300)
    throw new Error('Choose the JSON file for a Google OAuth client of type Desktop app.');
  return { client_id: c.client_id, client_secret: c.client_secret };
}
/** YouTube allowances reset at midnight Pacific time. */
const quotaDay = (now = Date.now()) => new Date(now).toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' });

/**
 * YouTube sign-in, search and playlist saving. Runs in Electron's main process, so tokens never reach the page.
 * `store` keeps { config, session, saved, left, usage } encrypted on disk, so an interrupted save resumes after a restart. `saved` has one
 * record per channel and playlist, as described in src/core/saving.js.
 */
function createYouTube({ fetch: request = globalThis.fetch, openExternal, store = memoryStore(), makeServer = http.createServer, authTimeout = 180000, wait = (ms) => new Promise((r) => setTimeout(r, ms)), onProgress = () => {} } = {}) {
  let state = null, access = null, auth = null, busy = false, cancelAuth = null;

  const persist = () => store.save(state);
  let core = null, saving = null;
  async function ready() {
    core ??= await import('../src/core/saving.js');
    saving ??= core.createSaving({ service: youtubeService({ api, taken: () => Object.values(state.saved).map((r) => r.id) }),
      load: (key) => state.saved[key] || null, store: keep, wait, onProgress });
    const stored = state ? null : await store.load();
    state ??= { config: null, session: null, usage: null, ...stored }; // somebody else may have been asking too
    const before = JSON.stringify(state), now = tidy(state);
    if (before !== JSON.stringify(now)) { Object.assign(state, now); delete state.job; await persist().catch(() => {}); } // what is too old leaves the disk as well
    return state;
  }
  /** Records are found by channel and by `mark`, a name the page gives each playlist. One without a mark is forgotten when it is done. */
  const keyOf = (mark) => state.session?.channel.id + '/' + (typeof mark === 'string' ? mark : '');
  async function keep(key, record) {
    if (record && (record.want || record.doubt || !key.endsWith('/'))) state.saved[key] = structuredClone(record); else delete state.saved[key];
    for (const old of Object.keys(state.saved).sort((a, b) => state.saved[b].at - state.saved[a].at).slice(500)) delete state.saved[old];
    await persist();
  }
  /** The key of the save that is under way on this channel, if any. There is one at a time. */
  const openKey = () => Object.keys(state.saved).find((key) => state.session && key.startsWith(keyOf()) && state.saved[key].want);
  function saves(mark) {
    const open = openKey(), { unfinished } = core.summary(state.saved[open], address), { saved } = core.summary(state.saved[keyOf(mark)], address);
    return { unfinished: unfinished && { ...unfinished, mark: open.split('/')[1] || null }, saved };
  }
  const usage = () => (state.usage?.day === quotaDay() ? state.usage.searches : 0);

  async function status({ mark } = {}) {
    await ready();
    return {
      configured: !!state.config, connected: !!state.session, channel: state.session?.channel.title || null,
      project: state.config?.client_id.match(/^\d+/)?.[0] || null, searchesLeft: Math.max(0, SEARCHES_PER_DAY - usage()),
      ...saves(mark),
    };
  }
  async function configure(value) {
    await ready();
    if (busy || auth) throw new Error('Finish the current YouTube step first.');
    const config = parseConfig(value);
    await leave(); // the old key's sign-in ends with it
    state.config = config;
    await persist();
    return status();
  }

  async function exchange(body) {
    let response, data;
    try {
      response = await request('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ ...state.config, ...body }), signal: AbortSignal.timeout(20000) });
      data = await response.json();
    } catch { throw new Error('Google could not be reached. Check your connection and try again.'); }
    if (!response.ok) { const error = new Error('Google did not accept this sign-in.'); error.reason = data.error; throw error; }
    return data;
  }
  async function token() {
    await ready();
    if (!state.session) throw new Error('Connect YouTube first.');
    if (access && Date.now() < access.expires) return access.token;
    try {
      const data = await exchange({ grant_type: 'refresh_token', refresh_token: state.session.refresh });
      access = { token: data.access_token, expires: Date.now() + data.expires_in * 1000 - 60000 };
      if (data.refresh_token) { state.session.refresh = data.refresh_token; await persist(); }
      if (!state.session.channel.title) await channelInfo().catch(() => {}); // removed after 30 days; ask again
      return access.token;
    } catch (error) {
      if (error.reason !== 'invalid_grant') throw error;
      // Google ends sessions after 7 days while an OAuth project is in testing.
      state.session = null; access = null; await persist();
      throw new Error('Your YouTube sign-in has expired. Connect again to continue; your matches are kept.');
    }
  }

  async function api(endpoint, params, { body, method = body ? 'POST' : 'GET' } = {}) {
    const bearer = await token();
    let response, data;
    try {
      response = await request('https://www.googleapis.com/youtube/v3/' + endpoint + '?' + new URLSearchParams(params), { method, headers: { Authorization: 'Bearer ' + bearer, 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(20000) });
      data = response.status === 204 ? null : await response.json();
    } catch { throw Object.assign(new Error('YouTube could not be reached. Your progress is saved; try again when you are online.'), { ambiguous: true }); }
    if (response.ok) return data;
    const reason = data?.error?.errors?.[0]?.reason || data?.error?.status, quota = ['quotaExceeded', 'dailyLimitExceeded', 'RESOURCE_EXHAUSTED'].includes(reason);
    const busy = response.status === 429 || reason === 'rateLimitExceeded', off = ['accessNotConfigured', 'SERVICE_DISABLED'].includes(reason);
    if (response.status === 401) access = null;
    const message = quota ? 'YouTube has reached its daily limit for this Google project. It resets at midnight Pacific time. Your matches and progress are saved.'
      : response.status === 401 ? 'YouTube needs you to connect again. Your progress is saved.'
      : reason === 'youtubeSignupRequired' ? 'This Google account has no YouTube channel yet. Create one on YouTube, then connect again.'
      : off ? 'One step is missing: YouTube is not switched on for your Google project. Switch it on, wait a minute, then connect again.'
      : busy ? 'YouTube asks for a break. Wait a few minutes, then continue. Your progress is saved.'
      : reason === 'playlistContainsMaximumNumberOfVideos' ? 'This YouTube playlist is full.'
      : response.status >= 500 ? 'YouTube is having trouble (error ' + response.status + '). Wait a minute, then try again. Your progress is saved.'
      : 'YouTube refused the request' + (reason ? ' (' + reason + ')' : '') + '. Try again, or connect YouTube again in Settings.';
    throw Object.assign(new Error(message), { status: response.status, reason, quota, busy: busy && !quota, off, ambiguous: response.status >= 500 || (response.status === 409 && /unavailable|aborted/i.test(reason || '')) });
  }

  async function channelInfo() {
    const { items } = await api('channels', { part: 'snippet', mine: 'true' });
    if (!items?.length) throw new Error('This Google account has no YouTube channel yet. Create one on YouTube, then connect again.');
    state.session.channel = { id: items[0].id, title: items[0].snippet.title, at: Date.now() };
    await persist();
  }

  async function connect() {
    await ready();
    if (!state.config) throw new Error('Load your Google client file first.');
    if (auth || busy) throw new Error('A YouTube step is already in progress.');
    const nonce = crypto.randomBytes(24).toString('base64url'), verifier = crypto.randomBytes(48).toString('base64url');
    auth = new Promise((resolve, reject) => {
      let timer, finished = false, redirect, host;
      const finish = (error, code) => { if (finished) return; finished = true; clearTimeout(timer); cancelAuth = null; server.close(); error ? reject(error) : resolve({ code, redirect }); };
      cancelAuth = () => finish(new Error('Sign-in cancelled.'));
      const server = makeServer((req, res) => {
        // Browsers may request the callback again after it has served its purpose.
        if (finished) { res.writeHead(410); return res.end('Google sign-in has finished. Return to Playlist Studio.'); }
        const url = URL.parse(req.url, 'http://127.0.0.1');
        res.setHeader('Cache-Control', 'no-store'); res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        if (!url || req.method !== 'GET' || req.headers.host !== host || url.pathname !== '/callback' || url.searchParams.get('state') !== nonce) { res.writeHead(400); return res.end('Invalid authorization response.'); }
        const code = url.searchParams.get('code');
        res.end('Return to Playlist Studio. You can close this tab.');
        if (url.searchParams.has('error') || !code || code.length > 4096) return finish(new Error('Google sign-in was cancelled or denied.'));
        finish(null, code);
      });
      server.once('error', () => finish(new Error('Google sign-in could not start on this computer.')));
      server.listen(0, '127.0.0.1', () => {
        if (finished) return;
        const address = server.address();
        if (!address || typeof address === 'string') return finish(new Error('Google sign-in could not start on this computer.'));
        host = '127.0.0.1:' + address.port; redirect = 'http://' + host + '/callback';
        const url = 'https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({ client_id: state.config.client_id, redirect_uri: redirect, response_type: 'code', scope: SCOPE, state: nonce, code_challenge: crypto.createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256', access_type: 'offline', prompt: 'consent select_account' });
        Promise.resolve().then(() => openExternal(url)).catch(() => finish(new Error('Your browser could not be opened for Google sign-in.')));
      });
      timer = setTimeout(() => finish(new Error('Google sign-in timed out. Connect again.')), authTimeout);
      timer.unref?.();
    });
    const before = state.session;
    try {
      const { code, redirect } = await auth;
      const data = await exchange({ code, redirect_uri: redirect, grant_type: 'authorization_code', code_verifier: verifier });
      if (typeof data.access_token !== 'string' || !Number.isFinite(data.expires_in) || !(data.scope || '').split(' ').includes(SCOPE)) throw new Error('Google did not grant access to YouTube playlists. Connect again and allow it.');
      access = { token: data.access_token, expires: Date.now() + data.expires_in * 1000 - 60000 };
      state.session = { refresh: data.refresh_token || null, channel: { id: null, title: '' } };
      await channelInfo();
      delete state.left[state.session.channel.id];
      await persist();
      return status();
    } catch (error) { state.session = before; access = null; throw error; } finally { auth = null; }
  }
  async function disconnect() {
    await ready();
    if (busy) throw new Error('Finish the current YouTube step first.');
    cancelAuth?.();
    await leave();
    return status();
  }
  async function leave() {
    const { refresh, channel } = state.session || {};
    if (channel?.id) state.left[channel.id] = Date.now(); // what was saved there is forgotten a week from now
    state.session = null; access = null;
    await persist();
    // Ask Google to end the sign-in as well. It is already forgotten here, so being offline changes nothing.
    if (refresh) await request('https://oauth2.googleapis.com/revoke', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token: refresh }), signal: AbortSignal.timeout(5000) }).catch(() => {});
  }

  /** When YouTube says the searches are used up, believe it over the count kept here: the project may be used elsewhere too. */
  const searchApi = (params) => api('search', params).catch(async (error) => { if (error.quota && error.reason !== 'RESOURCE_EXHAUSTED') { state.usage = { day: quotaDay(), searches: SEARCHES_PER_DAY }; await persist(); } throw error; });
  /** Candidate videos for one song. Scoring happens in src/core/match.js so it can be tested and explained. */
  async function search(song) {
    await ready();
    if (!song || typeof song.title !== 'string' || typeof song.artist !== 'string' || song.title.length > 500 || song.artist.length > 500) throw new Error('Invalid song.');
    if (usage() >= SEARCHES_PER_DAY) throw Object.assign(new Error('Today’s 100 YouTube searches are used. They reset at midnight Pacific time. Songs already matched are saved.'), { quota: true });
    const found = await searchApi({ part: 'snippet', type: 'video', maxResults: '8', videoCategoryId: '10', q: song.artist + ' ' + song.title });
    state.usage = { day: quotaDay(), searches: usage() + 1 };
    await persist();
    const ids = (found.items || []).map((t) => t.id?.videoId).filter((id) => VIDEO.test(id));
    return ids.length ? details(ids) : [];
  }
  async function details(ids) {
    const data = await api('videos', { part: 'snippet,contentDetails,status', id: ids.join(',') });
    return (data.items || []).filter((v) => v.status?.privacyStatus === 'public' && v.status?.uploadStatus === 'processed')
      .map((v) => ({ id: v.id, title: v.snippet.title, channel: v.snippet.channelTitle, duration: v.contentDetails?.duration || '' }));
  }
  /** What YouTube says now about videos that were matched before. Those that are gone are left out. Costs one unit. */
  async function videos(ids) {
    if (!Array.isArray(ids) || !ids.length || ids.length > 50 || !ids.every((id) => typeof id === 'string' && VIDEO.test(id))) throw new Error('Invalid videos.');
    return details(ids);
  }
  /** Check a pasted link. Costs one unit of the general allowance, not a search. */
  async function lookup(link) {
    const id = String(link || '').trim().match(/(?:v=|youtu\.be\/|shorts\/|^)([\w-]{11})(?:[?&#]|$)/)?.[1];
    if (!id) throw new Error('Paste a YouTube video link.');
    const [video] = await details([id]);
    if (!video) throw Object.assign(new Error('That video is private or unavailable.'), { gone: true });
    return video;
  }

  const MARK = /^[\w-]{8,64}$/, THEIRS = [null, 'keep', 'replace'], fits = (shown) => shown === undefined || typeof shown === 'string';
  /**
   * Save a playlist. `mark` names it, so saving it again finds the playlist made before. That one is only changed with `mode`
   * 'update' and only copied with 'new'; without a mode the error says it is already there. When somebody changed it on YouTube the error
   * says what, and `theirs` is the answer, 'keep' or 'replace', for the state that error had `shown`.
   */
  async function save({ name, privacy = 'private', ids, mark = null, mode = null, theirs = null, shown } = {}) {
    await ready();
    if (busy || auth) throw new Error('A YouTube step is already in progress.');
    const valid = typeof name === 'string' && name.trim() && name.length <= 150 && ['private', 'unlisted', 'public'].includes(privacy)
      && Array.isArray(ids) && ids.length > 0 && ids.length <= 5000 && ids.every((id) => typeof id === 'string' && VIDEO.test(id))
      && (mark === null || MARK.test(mark)) && [null, 'new', 'update'].includes(mode) && THEIRS.includes(theirs) && fits(shown);
    if (!valid) throw new Error('Choose a playlist name and at least one matched video.');
    const plan = { name: name.trim(), privacy, ids: [...new Set(ids)] };
    return alone(async () => {
      await channelInfo(); // Being offline or signed out shows here, where nothing can be left in doubt.
      const key = keyOf(mark), open = openKey(), other = open && (open !== key || (!mark && JSON.stringify(state.saved[open].want) !== JSON.stringify(plan)));
      if (other) throw Object.assign(new Error('An earlier YouTube save is unfinished. Continue it or stop it first.'), { unfinished: true });
      return { ...(await saving.save(key, plan, { mode, theirs, shown })), mark };
    });
  }
  async function resume({ mode = null, theirs = null, shown } = {}) {
    await ready();
    const key = openKey();
    if (!key) throw new Error('There is no unfinished YouTube save.');
    if (busy || auth) throw new Error('A YouTube step is already in progress.');
    if (!THEIRS.includes(theirs) || ![null, 'new'].includes(mode) || !fits(shown)) throw new Error('Unknown YouTube step.');
    return alone(async () => { await token(); return { ...(await saving.save(key, null, { mode, theirs, shown })), mark: key.split('/')[1] || null }; });
  }
  async function alone(task) { busy = true; try { return await task(); } finally { busy = false; } }
  async function abandon() {
    await ready();
    if (busy) throw new Error('Finish the current YouTube step first.');
    const key = openKey();
    if (key) await saving.setAside(key);
    return status();
  }
  /** Forget every playlist saved from here until `at`, for "Delete everything". The playlists themselves stay on YouTube. */
  async function forget(at = Infinity) {
    await ready();
    state.saved = Object.fromEntries(Object.entries(state.saved).filter(([, record]) => record.at > at));
    await persist();
  }

  return { status, configure, connect, cancel: () => { cancelAuth?.(); return status(); }, disconnect, search, videos, lookup, save, resume, abandon, forget };
}
function memoryStore() { let saved = null; return { load: async () => saved && JSON.parse(saved), save: async (value) => { saved = JSON.stringify(value); } }; }

module.exports = { createYouTube, parseConfig, quotaDay };
