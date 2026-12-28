import { matchSpotify } from '../core/match.js';
import { isTrackUri, splitTitle } from '../core/text.js';

// Spotify sign-in (Authorization Code with PKCE, no client secret) and playlist saving.
const REDIRECT = 'http://127.0.0.1:8791/callback', KEY = 'playlist-studio-spotify', MONTH = 30 * 86400000;
const DEFAULT_CLIENT = '174eb68079f34f59b1b4ab135823aa20';
const SCOPES = 'playlist-modify-private playlist-modify-public';
const IMAGE_HOSTS = ['i.scdn.co', 'profile-images.scdn.co'];

const base64 = (bytes) => btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
const nonce = () => base64(crypto.getRandomValues(new Uint8Array(32)));
const read = (area, key) => { try { return JSON.parse(area.getItem(key)); } catch { return null; } };
const usable = (s) => !!s && Number.isFinite(s.authorizedAt) && s.authorizedAt <= Date.now() && Date.now() - s.authorizedAt < MONTH;

export function createSpotify({ desktop = globalThis.desktop, wait = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  let tokens = null, refreshing = null, profile = null, target = null, queue = Promise.resolve();
  const client = () => localStorage.getItem(KEY + '-client') || DEFAULT_CLIENT;
  const scopes = () => (tokens?.scope || '').split(' ');

  const persist = (value) => (desktop ? desktop.saveSession(value) : sessionStorage.setItem(KEY, JSON.stringify(value)));
  async function remember(data) {
    if (!data.access_token || !data.expires_in) throw new Error('Spotify did not complete the sign-in. Connect again.');
    tokens = { access_token: data.access_token, refresh_token: data.refresh_token || tokens?.refresh_token, expires: Date.now() + data.expires_in * 1000, scope: data.scope || tokens?.scope || '', authorizedAt: tokens?.authorizedAt || Date.now(), accountId: tokens?.accountId };
    await persist(tokens);
    if (tokens.accountId) { const copy = { ...tokens }; await locked(async () => { const list = await readAccounts(), entry = list.find((a) => a.profile?.id === copy.accountId); if (entry) { entry.session = copy; await writeAccounts(list); } }); }
  }
  async function requestToken(body) {
    let response;
    try { response = await fetch('https://accounts.spotify.com/api/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(body), signal: AbortSignal.timeout(20000) }); } catch { throw new Error('Spotify could not be reached. Check your connection and try again.'); }
    if (response.ok) return response.json();
    const reason = await response.json().then((d) => d.error, () => null);
    // Only a rejected grant means the sign-in is over. Server trouble must not sign anyone out.
    throw Object.assign(new Error(reason === 'invalid_grant' ? 'Your Spotify sign-in has expired. Connect again.' : 'Spotify could not refresh the sign-in. Try again in a moment.'), { expired: reason === 'invalid_grant' });
  }

  async function connect({ clientId = client(), another = false, target: heading = null } = {}) {
    if (!/^[a-f0-9]{32}$/i.test(clientId)) throw new Error('A Spotify Client ID is 32 letters and numbers. Never enter a Client Secret here.');
    const verifier = nonce(), state = nonce();
    // The client is only remembered once sign-in succeeds, so giving up leaves the current connection working.
    sessionStorage.setItem(KEY + '-pending', JSON.stringify({ verifier, state, clientId, target: heading, time: Date.now() }));
    const challenge = base64(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
    const params = new URLSearchParams({ response_type: 'code', client_id: clientId, redirect_uri: REDIRECT, scope: SCOPES, state, code_challenge_method: 'S256', code_challenge: challenge });
    if (another) params.set('show_dialog', 'true');
    location.assign('https://accounts.spotify.com/authorize?' + params);
  }
  /** Restore the saved session, or finish a sign-in when Spotify has just sent the browser back. */
  async function start() {
    tokens = desktop ? await desktop.loadSession().catch(() => null) : read(sessionStorage, KEY);
    if (tokens && !usable(tokens)) await disconnect();
    const query = new URLSearchParams(location.search);
    if (!query.has('code') && !query.has('error')) return false;
    history.replaceState(null, '', '/');
    const pending = read(sessionStorage, KEY + '-pending');
    if (!pending || pending.state !== query.get('state')) throw new Error('This sign-in could not be verified. Connect again.');
    sessionStorage.removeItem(KEY + '-pending');
    if (!(Date.now() - pending.time <= 600000) || pending.time > Date.now()) throw new Error('This sign-in could not be verified. Connect again.');
    if (query.has('error')) throw new Error('Spotify sign-in was cancelled.');
    const data = await requestToken({ grant_type: 'authorization_code', code: query.get('code'), redirect_uri: REDIRECT, client_id: pending.clientId, code_verifier: pending.verifier });
    tokens = null;
    localStorage.setItem(KEY + '-client', pending.clientId);
    await remember(data);
    target = pending.target;
    return true;
  }
  function refresh() {
    if (!tokens?.refresh_token) throw new Error('Connect Spotify to continue.');
    const active = tokens;
    refreshing ??= requestToken({ grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id: client() })
      .then((data) => { if (tokens !== active) throw new Error('The Spotify account changed. Try again.'); return remember(data); })
      .catch(async (error) => { if (error.expired && tokens === active) await disconnect(); throw error; })
      .finally(() => { refreshing = null; });
    return refreshing;
  }

  async function api(path, options = {}, attempt = 0) {
    if (!/^\/(?!\/)/.test(path)) throw new Error('Invalid Spotify request.');
    if (tokens && !usable(tokens)) { await disconnect(); throw new Error('Your 30-day Spotify sign-in has ended. Connect again.'); }
    if (!tokens) throw new Error('Connect Spotify first.');
    if (Date.now() >= tokens.expires - 60000) await refresh();
    const active = tokens;
    let response;
    try { response = await fetch('https://api.spotify.com/v1' + path, { ...options, headers: { Authorization: 'Bearer ' + tokens.access_token, 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(20000) }); } catch { throw new Error('Spotify could not be reached. Your progress is saved; try again when you are online.'); }
    if (tokens !== active) throw new Error('The Spotify account changed. Try again.');
    if (response.ok) return response.status === 204 ? null : response.json().catch(() => null);
    if (response.status === 401 && attempt === 0) { await refresh(); return api(path, options, 1); }
    if (response.status === 429) {
      const reason = await response.json().then((d) => d.error?.reason || d.reason, () => null), seconds = Number(response.headers.get('Retry-After')) || 2;
      if (reason !== 'QUOTA_EXCEEDED' && seconds <= 20 && attempt < 3) { await wait(seconds * 1000); return api(path, options, attempt + 1); }
      throw new Error('Spotify is limiting requests. Try again ' + (seconds > 90 ? 'in about ' + Math.ceil(seconds / 60) + ' minutes.' : 'in ' + seconds + ' seconds.') + ' Your progress is saved.');
    }
    if (response.status === 403) throw Object.assign(new Error('Spotify denied access. The account must be added to this Spotify app, and the app’s owner needs Premium. You can use your own Client ID in Settings.'), { status: 403 });
    throw Object.assign(new Error('Spotify could not complete the request (error ' + response.status + ').'), { status: response.status });
  }
  async function disconnect() { tokens = null; profile = null; sessionStorage.removeItem(KEY); sessionStorage.removeItem(KEY + '-pending'); if (desktop) await desktop.clearSession().catch(() => {}); }

  // Several accounts can be kept. Each keeps its own session and client.
  const locked = (task) => { const result = queue.then(task); queue = result.catch(() => {}); return result; };
  const readAccounts = async () => { const list = desktop ? await desktop.loadAccounts() : read(sessionStorage, KEY + '-accounts'); return Array.isArray(list) ? list : []; };
  const writeAccounts = (list) => (desktop ? desktop.saveAccounts(list) : sessionStorage.setItem(KEY + '-accounts', JSON.stringify(list)));
  const tidy = (p) => ({ id: p.id, display_name: p.display_name || p.id, images: (p.images || []).filter((i) => { try { const u = new URL(i.url); return u.protocol === 'https:' && IMAGE_HOSTS.includes(u.hostname); } catch { return false; } }).slice(0, 3) });

  async function loadProfile() {
    if (!tokens) return (profile = null);
    profile = tidy(await api('/me'));
    await locked(async () => {
      const entry = { profile, session: { ...tokens, accountId: profile.id }, clientId: client() }, list = await readAccounts(), at = list.findIndex((a) => a.profile?.id === profile.id);
      if (at >= 0) list[at] = entry; else { if (list.length >= 10) throw new Error('Ten accounts are saved already. Remove one first.'); list.push(entry); }
      await writeAccounts(list);
      tokens.accountId = profile.id;
    });
    return profile;
  }
  const accounts = async () => (await readAccounts()).map((a) => ({ ...a.profile, active: a.profile.id === tokens?.accountId, expired: !usable(a.session) }));
  const switchTo = (id) => locked(async () => {
    const list = await readAccounts(), saved = list.find((a) => a.profile?.id === id);
    if (!saved || !usable(saved.session)) throw new Error('That sign-in has expired. Connect the account again.');
    let next = { ...saved.session };
    if (Date.now() >= next.expires - 60000) { const data = await requestToken({ grant_type: 'refresh_token', refresh_token: next.refresh_token, client_id: saved.clientId }); next = { ...next, access_token: data.access_token, refresh_token: data.refresh_token || next.refresh_token, expires: Date.now() + data.expires_in * 1000, scope: data.scope || next.scope }; }
    const response = await fetch('https://api.spotify.com/v1/me', { headers: { Authorization: 'Bearer ' + next.access_token }, signal: AbortSignal.timeout(20000) });
    if (!response.ok) throw new Error('Spotify could not confirm this account. Connect it again.');
    const found = tidy(await response.json());
    if (found.id !== id) throw new Error('This saved sign-in belongs to a different account.');
    await persist(next);
    tokens = next; profile = found;
    localStorage.setItem(KEY + '-client', saved.clientId);
    Object.assign(saved, { session: next, profile: found });
    await writeAccounts(list);
    return profile;
  });
  const removeAccount = (id) => locked(async () => { await writeAccounts((await readAccounts()).filter((a) => a.profile?.id !== id)); });

  /** Find a track link: the export's own, then the free lookup, then Spotify search with a careful match. */
  async function findUri(song, lookup) {
    if (isTrackUri(song.uri)) return song.uri;
    if (tokens) {
      const { base } = splitTitle(song.title);
      for (const q of ['track:' + base + ' artist:' + song.artist, song.artist + ' ' + song.title]) {
        const data = await api('/search?' + new URLSearchParams({ q, type: 'track', limit: '10' })), found = matchSpotify(song, data?.tracks?.items);
        if (found) return found.uri;
      }
    }
    return (await lookup?.(song).catch(() => null)) || null;
  }
  async function match(tracks, { lookup, onProgress = () => {} } = {}) {
    const uris = [], missing = [];
    for (const [i, track] of tracks.entries()) {
      onProgress({ done: i, total: tracks.length });
      const uri = await findUri(track, lookup);
      if (uri) { track.uri = uri; if (!uris.includes(uri)) uris.push(uri); } else missing.push(track);
    }
    return { uris, missing };
  }
  /**
   * Create or finish a playlist. `job` records what was created, so a retry continues the same playlist.
   * The first batch replaces the contents, which makes repeating it harmless.
   */
  async function save({ name, uris, isPublic = false, job = null, onJob = () => {}, onProgress = () => {} }) {
    if (!uris.length) throw new Error('None of these songs were found on Spotify.');
    const account = (profile || (await loadProfile())).id, print = JSON.stringify([account, name, isPublic, uris]);
    if (job?.print !== print) job = null;
    if (!job) {
      const made = await api('/me/playlists', { method: 'POST', body: JSON.stringify({ name, public: isPublic, description: 'Made with Playlist Studio' }) });
      job = { print, id: made.id, complete: false };
      await onJob(job);
    }
    const already = job.complete;
    if (!already) {
      for (let at = 0; at < uris.length; at += 100) {
        onProgress({ done: at, total: uris.length });
        await api('/playlists/' + encodeURIComponent(job.id) + '/items', { method: at ? 'POST' : 'PUT', body: JSON.stringify({ uris: uris.slice(at, at + 100) }) });
      }
      job = { ...job, complete: true };
      await onJob(job);
    }
    return { url: 'https://open.spotify.com/playlist/' + encodeURIComponent(job.id), count: uris.length, already };
  }
  return {
    start, connect, disconnect, api, loadProfile, accounts, switchTo, removeAccount, match, save, client, defaultClient: DEFAULT_CLIENT,
    /** The playlist someone was sending when they left to sign in. */
    returnTo: () => target,
    connected: () => !!tokens, profile: () => profile,
    canSave: () => scopes().includes('playlist-modify-private'), canPublish: () => scopes().includes('playlist-modify-public'),
  };
}
