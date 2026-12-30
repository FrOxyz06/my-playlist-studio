'use strict';
const crypto = require('node:crypto'), http = require('node:http');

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
 * `store` keeps { config, session, job, usage } encrypted on disk, which lets an interrupted save resume after a restart.
 */
function createYouTube({ fetch: request = globalThis.fetch, openExternal, store = memoryStore(), makeServer = http.createServer, authTimeout = 180000, wait = (ms) => new Promise((r) => setTimeout(r, ms)), onProgress = () => {} } = {}) {
  let state = null, access = null, auth = null, busy = false, cancelAuth = null;

  async function ready() { state ??= { config: null, session: null, job: null, usage: null, ...(await store.load()) }; return state; }
  const persist = () => store.save(state);
  /** An unfinished playlist belongs to the channel it was created on. It waits there while another is connected. */
  const mine = () => (state.job && state.job.channel === state.session?.channel.id ? state.job : null);
  const usage = () => (state.usage?.day === quotaDay() ? state.usage.searches : 0);

  async function status() {
    await ready();
    const job = mine();
    return {
      configured: !!state.config, connected: !!state.session, channel: state.session?.channel.title || null,
      searchesLeft: Math.max(0, SEARCHES_PER_DAY - usage()),
      unfinished: job && !job.complete ? { name: job.name, done: job.done, total: job.ids.length, uncertain: !!job.uncertain } : null,
    };
  }
  async function configure(value) {
    await ready();
    if (busy || auth) throw new Error('Finish the current YouTube step first.');
    state = { config: parseConfig(value), session: null, job: null, usage: state.usage };
    access = null;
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
      return access.token;
    } catch (error) {
      if (error.reason !== 'invalid_grant') throw error;
      // Google ends sessions after 7 days while an OAuth project is in testing.
      state.session = null; access = null; await persist();
      throw new Error('Your YouTube sign-in has expired. Connect again to continue; your matches are kept.');
    }
  }

  async function api(endpoint, params, body) {
    const bearer = await token();
    let response, data;
    try {
      response = await request('https://www.googleapis.com/youtube/v3/' + endpoint + '?' + new URLSearchParams(params), { method: body ? 'POST' : 'GET', headers: { Authorization: 'Bearer ' + bearer, 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(20000) });
      data = await response.json();
    } catch { throw Object.assign(new Error('YouTube could not be reached. Your progress is saved; try again when you are online.'), { ambiguous: true }); }
    if (response.ok) return data;
    const reason = data?.error?.errors?.[0]?.reason || data?.error?.status, quota = ['quotaExceeded', 'dailyLimitExceeded', 'RESOURCE_EXHAUSTED'].includes(reason);
    if (response.status === 401) access = null;
    const message = quota ? 'YouTube has reached its daily limit for this Google project. It resets at midnight Pacific time. Your matches and progress are saved.'
      : response.status === 401 ? 'YouTube needs you to connect again. Your progress is saved.'
      : reason === 'youtubeSignupRequired' ? 'This Google account has no YouTube channel yet. Create one on YouTube, then connect again.'
      : response.status >= 500 ? 'YouTube is having trouble (error ' + response.status + '). Wait a minute, then try again. Your progress is saved.'
      : 'YouTube refused the request' + (reason ? ' (' + reason + ')' : '') + '. Try again, or connect YouTube again in Settings.';
    throw Object.assign(new Error(message), { status: response.status, reason, quota, ambiguous: response.status >= 500 || (response.status === 409 && /unavailable|aborted/i.test(reason || '')) });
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
      const { items } = await api('channels', { part: 'snippet', mine: 'true' });
      if (!items?.length) throw new Error('This Google account has no YouTube channel yet. Create one on YouTube, then connect again.');
      state.session.channel = { id: items[0].id, title: items[0].snippet.title };
      await persist();
      return status();
    } catch (error) { state.session = before; access = null; throw error; } finally { auth = null; }
  }
  async function disconnect() {
    await ready();
    if (busy) throw new Error('Finish the current YouTube step first.');
    cancelAuth?.();
    const { refresh } = state.session || {};
    state.session = null; access = null;
    await persist();
    // Ask Google to end the sign-in as well. It is already forgotten here, so being offline changes nothing.
    if (refresh) await request('https://oauth2.googleapis.com/revoke', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token: refresh }), signal: AbortSignal.timeout(5000) }).catch(() => {});
    return status();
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
  /** Check a pasted link. Costs one unit of the general allowance, not a search. */
  async function lookup(link) {
    const id = String(link || '').trim().match(/(?:v=|youtu\.be\/|shorts\/|^)([\w-]{11})(?:[?&#]|$)/)?.[1];
    if (!id) throw new Error('Paste a YouTube video link.');
    const [video] = await details([id]);
    if (!video) throw Object.assign(new Error('That video is private or unavailable.'), { gone: true });
    return video;
  }

  const listItems = async (id) => {
    const out = []; let pageToken;
    do {
      const page = await api('playlistItems', { part: 'contentDetails', playlistId: id, maxResults: '50', ...(pageToken ? { pageToken } : {}) });
      out.push(...(page.items || []).map((t) => t.contentDetails.videoId)); pageToken = page.nextPageToken;
      if (out.length > 5000) throw new Error('This YouTube playlist was changed. Check it before continuing.');
    } while (pageToken);
    return out;
  };
  const NEW_PLAYLIST_DELAYS = [1500, 3000, 6000];
  /** A playlist that was just created can be unknown to other YouTube servers for a few seconds. */
  async function patiently(run) {
    for (let attempt = 0; ; attempt++) {
      try { return await run(); } catch (error) {
        if (error.reason !== 'playlistNotFound' || attempt >= NEW_PLAYLIST_DELAYS.length) {
          if (error.reason === 'playlistNotFound') error.message = 'YouTube cannot find the playlist it just created. Check it on YouTube, then continue. No second playlist was made.';
          throw error;
        }
        await wait(NEW_PLAYLIST_DELAYS[attempt]);
      }
    }
  }
  /** Compare what YouTube holds with the plan. Adding a video is not repeat-safe, so nothing is re-sent unseen. */
  async function reconcile(job) {
    const existing = await patiently(() => listItems(job.id));
    if (existing.length > job.ids.length || existing.some((id, i) => job.ids[i] !== id)) throw new Error('This YouTube playlist was changed since the last save. Check it before continuing.');
    job.done = existing.length; job.check = false;
    await persist();
  }

  async function save({ name, privacy = 'private', ids, skipped = [] } = {}) {
    await ready();
    if (busy || auth) throw new Error('A YouTube step is already in progress.');
    if (typeof name !== 'string' || !name.trim() || name.length > 150 || !['private', 'unlisted', 'public'].includes(privacy) || !Array.isArray(ids) || !ids.length || ids.length > 5000 || ids.some((id) => typeof id !== 'string' || !VIDEO.test(id))) throw new Error('Choose a playlist name and at least one matched video.');
    await token();
    const print = JSON.stringify({ name: name.trim(), privacy, ids });
    if (mine() && !state.job.complete && state.job.print !== print) throw Object.assign(new Error('An earlier YouTube save is unfinished. Continue it or set it aside first.'), { unfinished: true });
    if (!mine() || state.job.complete) state.job = { print, name: name.trim(), privacy, ids, channel: state.session.channel.id, done: 0, complete: false, uncertain: false, check: false, skipped };
    return run();
  }
  async function resume() {
    await ready();
    if (!mine() || state.job.complete) throw new Error('There is no unfinished YouTube save.');
    if (busy || auth) throw new Error('A YouTube step is already in progress.');
    return run();
  }
  async function abandon() { await ready(); if (busy) throw new Error('Finish the current YouTube step first.'); state.job = null; await persist(); return status(); }

  async function run() {
    const job = state.job, resumed = !!job.id; // a playlist from before may already hold songs we never heard back about
    busy = true;
    try {
      if (job.uncertain) throw new Error('YouTube did not confirm whether it created “' + job.name + '”. Look for it on YouTube, then set this save aside to start again.');
      if (!job.id) {
        job.uncertain = true;
        await persist(); // written before the request, so a crash cannot lead to a second playlist
        try {
          const made = await api('playlists', { part: 'snippet,status' }, { snippet: { title: job.name, description: 'Made with Playlist Studio' }, status: { privacyStatus: job.privacy } });
          if (!made.id) throw Object.assign(new Error(), { ambiguous: true });
          job.id = made.id; job.uncertain = false;
          await persist();
        } catch (error) {
          if (error.status && !error.ambiguous) { state.job = null; await persist(); throw error; }
          throw new Error('YouTube did not confirm whether it created “' + job.name + '”. Look for it on YouTube, then set this save aside to start again.');
        }
        await wait(2500);
      }
      if (resumed || job.check) await reconcile(job);
      let retries = 0;
      while (job.done < job.ids.length) {
        onProgress({ done: job.done, total: job.ids.length });
        try {
          await patiently(() => api('playlistItems', { part: 'snippet' }, { snippet: { playlistId: job.id, position: job.done, resourceId: { kind: 'youtube#video', videoId: job.ids[job.done] } } }));
          job.done++; retries = 0;
          await persist();
        } catch (error) {
          if (['videoNotFound', 'playlistItemsNotAccessible', 'forbidden'].includes(error.reason) && error.status !== 401 && error.reason === 'videoNotFound') {
            job.skipped.push(job.ids[job.done]); job.ids.splice(job.done, 1);
            await persist();
            continue;
          }
          job.check = !!error.ambiguous || job.check;
          await persist();
          if (!error.ambiguous || !error.status || retries >= 3) throw error;
          // Temporary refusal (409 SERVICE_UNAVAILABLE or 5xx): wait, look at what arrived, then carry on from there.
          await wait(2000 * 2 ** retries++);
          await reconcile(job);
        }
      }
      job.complete = true;
      await persist();
      onProgress({ done: job.ids.length, total: job.ids.length });
      return { url: 'https://www.youtube.com/playlist?list=' + encodeURIComponent(job.id), count: job.ids.length, unavailable: job.skipped.length };
    } finally { busy = false; }
  }
  return { status, configure, connect, cancel: () => { cancelAuth?.(); return status(); }, disconnect, search, lookup, save, resume, abandon };
}
function memoryStore() { let saved = null; return { load: async () => saved && JSON.parse(saved), save: async (value) => { saved = JSON.stringify(value); } }; }

module.exports = { createYouTube, parseConfig, quotaDay };
