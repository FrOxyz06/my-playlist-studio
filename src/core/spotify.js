import { matchSpotify, nearSpotify } from './match.js';
import { isTrackUri, splitTitle } from './text.js';

// Spotify sign-in (Authorization Code with PKCE, no client secret) and the few requests this app makes.
// The desktop app runs this in its main process, so tokens never reach the page. The browser version runs it
// in the page. Everything returned from here is safe to show: no action ever hands out a token.
const REDIRECT = 'http://127.0.0.1:8791/callback', TEN_MINUTES = 600000;
// Spotify ends every sign-in six months after it was approved, and says so when asked for a new token. See docs/DECISIONS.md.
const LONGEST = 184 * 86400000;
// Reading is needed to see what a person changed in a playlist before it is updated.
const SCOPES = 'playlist-modify-private playlist-modify-public playlist-read-private';
const IMAGE_HOSTS = ['i.scdn.co', 'profile-images.scdn.co'];
const CLIENT = /^[a-f0-9]{32}$/i, ID = /^[A-Za-z0-9]{1,64}$/;
const NOTE = 'Made with Playlist Studio'; // the description of playlists made here
export const DEFAULT_CLIENT = '174eb68079f34f59b1b4ab135823aa20';
export const SPOTIFY_ACTIONS = ['status', 'resume', 'begin', 'disconnect', 'loadProfile', 'accounts', 'switchTo', 'removeAccount', 'search', 'cover', 'find', 'near', 'create', 'rename', 'fill',
  'look', 'version', 'lookFor'];

const base64 = (bytes) => btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
const nonce = () => base64(crypto.getRandomValues(new Uint8Array(32)));
const usable = (s) => !!s && typeof s.access_token === 'string' && typeof s.refresh_token === 'string' && Number.isFinite(s.authorizedAt) && s.authorizedAt <= Date.now() && Date.now() - s.authorizedAt < LONGEST;
const trustedImage = (url) => { try { const u = new URL(url); return u.protocol === 'https:' && IMAGE_HOSTS.includes(u.hostname); } catch { return false; } };
const text = (value, max = 500) => typeof value === 'string' && !!value.trim() && value.length <= max;

/**
 * `store` keeps { session, accounts, pending }: load/save/clear for the session, loadAccounts/saveAccounts, and
 * loadPending/savePending for a sign-in that is under way. `open` shows Spotify's sign-in page.
 */
export function createSpotifySession({ store, open, fetch: request = (...args) => fetch(...args), wait = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  let tokens = null, refreshing = null, profile = null, queue = Promise.resolve(), fallback = DEFAULT_CLIENT;
  let turn = 0; // goes up when another account takes over or the sign-in ends, never when a token is only renewed
  const client = () => tokens?.clientId || fallback;
  const status = () => { const scopes = (tokens?.scope || '').split(' '); return { connected: !!tokens, profile, clientId: client(), canSave: scopes.includes('playlist-modify-private'), canRead: scopes.includes('playlist-read-private'), canPublish: scopes.includes('playlist-modify-public') }; };

  // Several accounts can be kept. Each keeps its own session and client.
  const locked = (task) => { const result = queue.then(task); queue = result.catch(() => {}); return result; };
  /** Throws when they cannot be read. Nothing may be written on top of a list nobody has seen. */
  const readAccounts = async () => { const list = await store.loadAccounts(); return Array.isArray(list) ? list.filter((a) => typeof a?.profile?.id === 'string') : []; };

  /** What Spotify answered, on top of what was known about this sign-in. Spotify may replace the refresh token, which ends the old one. */
  function renewed(data, before = {}) {
    const refresh = data?.refresh_token || before.refresh_token;
    if (!text(data?.access_token, 5000) || !(data.expires_in > 0) || !text(refresh, 5000)) throw new Error('Spotify did not complete the sign-in. Connect again.');
    return { ...before, access_token: data.access_token, refresh_token: refresh, expires: Date.now() + data.expires_in * 1000, scope: data.scope || before.scope || '', authorizedAt: before.authorizedAt || Date.now() };
  }
  /** Keep a session with its account in the list. An account that was forgotten in the meantime stays forgotten. */
  async function file(session) {
    const list = await readAccounts().catch(() => []), entry = list.find((a) => a.profile.id === session.accountId); // unread, the next `loadProfile` does it
    if (entry) { entry.session = session; await store.saveAccounts(list); }
  }
  async function remember(data, before, clientId) {
    const next = tokens = { ...renewed(data, before), clientId };
    await store.save(next);
    if (next.accountId) await locked(() => file({ ...next }));
  }
  async function requestToken(body) {
    let response;
    try { response = await request('https://accounts.spotify.com/api/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(body).toString(), signal: AbortSignal.timeout(20000) }); } catch { throw new Error('Spotify could not be reached. Check your connection and try again.'); }
    if (response.ok) return response.json();
    const reason = await response.json().then((d) => d.error, () => null);
    // Only a rejected grant means the sign-in is over. Server trouble must not sign anyone out.
    throw Object.assign(new Error(reason === 'invalid_grant' ? 'Your Spotify sign-in has expired. Connect again.' : 'Spotify could not refresh the sign-in. Try again in a moment.'), { expired: reason === 'invalid_grant' });
  }

  /** Restore the saved session. `clientId` is the last one the page used, for sessions saved before 2.0. */
  async function resume({ clientId } = {}) {
    if (CLIENT.test(clientId || '')) fallback = clientId;
    const saved = await store.load();
    if (!saved) return status();
    if (!usable(saved)) { await end(); return status(); }
    // Older sessions do not say whose they are. The account saved with the same sign-in is theirs.
    const its = (a) => (saved.accountId ? a.profile.id === saved.accountId : a.session?.refresh_token === saved.refresh_token);
    const known = (await readAccounts().catch(() => [])).find(its);
    tokens = { ...saved, accountId: saved.accountId || known?.profile.id, clientId: saved.clientId || known?.clientId || fallback };
    return status();
  }
  async function begin({ clientId = client(), another = false, target = null } = {}) {
    if (!CLIENT.test(clientId)) throw new Error('A Spotify Client ID is 32 letters and numbers. Never enter a Client Secret here.');
    const verifier = nonce(), state = nonce();
    // The client is only remembered once sign-in succeeds, so giving up leaves the current connection working.
    store.savePending({ verifier, state, clientId, target: text(target, 100) ? target : null, time: Date.now() });
    const challenge = base64(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
    const params = new URLSearchParams({ response_type: 'code', client_id: clientId, redirect_uri: REDIRECT, scope: SCOPES, state, code_challenge_method: 'S256', code_challenge: challenge });
    if (another) params.set('show_dialog', 'true');
    await open('https://accounts.spotify.com/authorize?' + params);
  }
  /** Is this the return of the sign-in started here? Old tabs and other sites are turned away with this. */
  const expects = (search) => { const pending = store.loadPending(), state = new URLSearchParams(search).get('state'); return !!pending?.state && pending.state === state; };
  /** Finish a sign-in when Spotify has sent the browser back. Returns the playlist that was being sent, if any. */
  async function finish(search) {
    const query = new URLSearchParams(search), pending = store.loadPending();
    if (!expects(search)) throw new Error('This sign-in could not be verified. Connect again.');
    store.savePending(null);
    if (!(Date.now() - pending.time <= TEN_MINUTES) || pending.time > Date.now()) throw new Error('This sign-in could not be verified. Connect again.');
    if (query.has('error') || !text(query.get('code'), 4096)) throw new Error('Spotify sign-in was cancelled.');
    const data = await requestToken({ grant_type: 'authorization_code', code: query.get('code'), redirect_uri: REDIRECT, client_id: pending.clientId, code_verifier: pending.verifier });
    turn++; profile = null;
    await remember(data, undefined, pending.clientId);
    return pending.target;
  }
  const otherAccount = () => new Error('The Spotify account changed. Try again.');
  /** Renew the token once for everyone who is waiting. If the account changed meanwhile, the new token still goes to its own account. */
  function refresh() {
    if (refreshing?.turn === turn) return refreshing.task;
    const active = tokens, mine = turn;
    const task = requestToken({ grant_type: 'refresh_token', refresh_token: active.refresh_token, client_id: active.clientId })
      .then(async (data) => {
        if (mine === turn) return remember(data, active, active.clientId);
        if (active.accountId) await locked(() => file(renewed(data, active)));
        throw otherAccount();
      })
      .catch(async (error) => { if (error.expired && mine === turn) { await spent(active.accountId).catch(() => {}); await end(); } throw error; })
      .finally(() => { if (refreshing?.task === task) refreshing = null; });
    refreshing = { turn: mine, task };
    return task;
  }

  async function api(path, options = {}, attempt = 0) {
    if (tokens && !usable(tokens)) { await end(); throw new Error('Your Spotify sign-in has ended, as it does every six months. Connect again.'); }
    if (!tokens) throw new Error('Connect Spotify first.');
    if (!(Date.now() < tokens.expires - 60000)) await refresh();
    if (!tokens) throw new Error('Connect Spotify first.'); // disconnected while the token was renewed
    const mine = turn, used = tokens.access_token, headers = { Authorization: 'Bearer ' + used, 'Content-Type': 'application/json' };
    let response;
    // `ambiguous`: Spotify may have done it, but the answer never arrived.
    try { response = await request('https://api.spotify.com/v1' + path, { ...options, headers, signal: AbortSignal.timeout(20000) }); }
    catch { throw Object.assign(new Error('Spotify could not be reached. Your progress is saved; try again when you are online.'), { ambiguous: true }); }
    if (mine !== turn) throw Object.assign(otherAccount(), { ambiguous: true });
    if (response.ok) return response.status === 204 ? null : response.json().catch(() => null);
    if (response.status === 401 && attempt === 0) { if (tokens.access_token === used) await refresh(); return api(path, options, 1); }
    if (response.status === 429) {
      const reason = await response.json().then((d) => d.error?.reason || d.reason, () => null), seconds = Number(response.headers.get('Retry-After')) || 2;
      if (reason !== 'QUOTA_EXCEEDED' && seconds <= 20 && attempt < 3) { await wait(seconds * 1000); return api(path, options, attempt + 1); }
      throw new Error('Spotify is limiting requests. Try again ' + (seconds > 90 ? 'in about ' + Math.ceil(seconds / 60) + ' minutes.' : 'in ' + seconds + ' seconds.') + ' Your progress is saved.');
    }
    if (response.status === 403) throw Object.assign(new Error('Spotify denied access. The account must be added to this Spotify app, and the app’s owner needs Premium. You can use your own Client ID in Settings.'), { status: 403 });
    const advice = response.status >= 500 ? 'Spotify is having trouble (error ' + response.status + '). Wait a minute, then try again. Your progress is saved.'
      : 'Spotify could not do this (error ' + response.status + '). Try again. If it keeps happening, choose Connect Spotify again.';
    throw Object.assign(new Error(advice), { status: response.status, ambiguous: response.status >= 500 });
  }
  /** The session is over. A new sign-in that is already under way in the browser is left alone. */
  async function end() { turn++; tokens = null; profile = null; await store.clear(); }
  /** Spotify refused this saved sign-in, so the account is listed as needing a new one. */
  const spent = (id) => locked(async () => { const list = await readAccounts(), entry = list.find((a) => a.profile.id === id); if (entry) { entry.session = null; await store.saveAccounts(list); } });
  /** Forget the sign-in and the account. Spotify's terms ask for that when someone disconnects. */
  async function disconnect() {
    const id = tokens?.accountId;
    store.savePending(null);
    await end();
    if (id) await removeAccount(id).catch((error) => { throw new Error('You are signed out, but this account is still in the list of saved ones. Choose Forget beside it. ' + error.message); });
  }

  const tidy = (p) => ({ id: p.id, display_name: p.display_name || p.id, images: (p.images || []).filter((i) => trustedImage(i.url)).slice(0, 3) });
  async function loadProfile() {
    if (!tokens) return (profile = null);
    const mine = turn, found = await api('/me');
    if (!text(found?.id, 200)) throw new Error('Spotify could not confirm this account. Connect it again.');
    profile = tidy(found);
    await locked(async () => {
      if (mine !== turn) throw otherAccount();
      const entry = { profile, session: { ...tokens, accountId: profile.id }, clientId: tokens.clientId }, list = await readAccounts(), at = list.findIndex((a) => a.profile.id === profile.id);
      if (at >= 0) list[at] = entry; else { if (list.length >= 10) throw new Error('Ten accounts are saved already. Remove one first.'); list.push(entry); }
      await store.saveAccounts(list);
      tokens.accountId = profile.id;
      await store.save(tokens);
    });
    return profile;
  }
  const accounts = async () => (await readAccounts()).map((a) => ({ ...tidy(a.profile), active: a.profile.id === tokens?.accountId, expired: !usable(a.session) }));
  const switchTo = (id) => locked(async () => {
    const list = await readAccounts(), saved = list.find((a) => a.profile.id === id);
    if (!saved || !usable(saved.session)) throw new Error('That sign-in has expired. Connect the account again.');
    let next = { ...saved.session, clientId: saved.clientId };
    if (!(Date.now() < next.expires - 60000)) {
      const body = { grant_type: 'refresh_token', refresh_token: next.refresh_token, client_id: saved.clientId };
      const data = await requestToken(body).catch(async (error) => { if (error.expired) { saved.session = null; await store.saveAccounts(list); } throw error; });
      next = renewed(data, next);
      saved.session = next; // stored before anything else can fail: the token it replaces no longer works
      await store.saveAccounts(list);
      if (tokens?.accountId === id) { tokens = next; await store.save(next); }
    }
    const response = await request('https://api.spotify.com/v1/me', { headers: { Authorization: 'Bearer ' + next.access_token }, signal: AbortSignal.timeout(20000) });
    if (!response.ok) throw new Error('Spotify could not confirm this account. Connect it again.');
    const found = tidy(await response.json());
    if (found.id !== id) throw new Error('This saved sign-in belongs to a different account.');
    await store.save(next);
    turn++; tokens = next; profile = found;
    Object.assign(saved, { session: next, profile: found });
    await store.saveAccounts(list);
    return profile;
  });
  const removeAccount = (id) => locked(async () => { await store.saveAccounts((await readAccounts()).filter((a) => a.profile.id !== id)); });

  /**
   * Find a track link. A link that came with the listening history is used as it is. A link from a file someone
   * else made is `unchecked`: it only counts if Spotify says it is the song that was shown.
   */
  async function find(song) { return isTrackUri(song?.uri) && !song.unchecked ? song.uri : (await locate(song))?.uri || null; }
  /** The same careful search, for the whole track instead of only its link. */
  async function locate(song) {
    if (!text(song?.title) || !text(song.artist)) throw new Error('Invalid song.');
    if (isTrackUri(song.uri)) {
      const track = await api('/tracks/' + song.uri.split(':')[2]).catch((error) => { if ([400, 403, 404].includes(error.status)) return null; throw error; });
      if (track && (!song.unchecked || matchSpotify(song, [track]))) return { ...track, uri: song.uri };
    }
    const { base } = splitTitle(song.title);
    for (const q of ['track:' + base + ' artist:' + song.artist, song.artist + ' ' + song.title]) {
      const data = await api('/search?' + new URLSearchParams({ q, type: 'track', limit: '10' })), found = matchSpotify(song, data?.tracks?.items);
      if (found) return found;
    }
    return null;
  }
  /** What Spotify has instead of a song that was not found: other versions and other singers, with the difference named. */
  async function near(song) {
    if (!text(song?.title) || !text(song.artist)) throw new Error('Invalid song.');
    const data = await api('/search?' + new URLSearchParams({ q: song.artist + ' ' + splitTitle(song.title).base, type: 'track', limit: '10' }));
    return nearSpotify(song, data?.tracks?.items);
  }
  /** The smallest cover that still looks sharp at list size. Only Spotify's own image addresses are passed on. */
  function coverOf(track) {
    const images = (track?.album?.images || []).filter((i) => trustedImage(i?.url)).sort((a, b) => (a.width || 0) - (b.width || 0));
    return (images.find((i) => i.width >= 100) || images.at(-1))?.url || null;
  }
  const cover = async (song) => coverOf(await locate(song));
  /** Songs from all of Spotify, for starting from or adding something the listening history does not have. */
  async function search({ query } = {}) {
    if (!text(query, 150)) return [];
    const data = await api('/search?' + new URLSearchParams({ q: query.trim(), type: 'track', limit: '8' }));
    return (data?.tracks?.items || []).filter((t) => isTrackUri(t?.uri) && text(t.name) && text(t.artists?.[0]?.name))
      .map((t) => ({ title: t.name, artist: t.artists[0].name, album: text(t.album?.name) ? t.album.name : undefined, uri: t.uri, durationMs: t.duration_ms > 0 ? t.duration_ms : undefined, cover: coverOf(t) }));
  }
  async function create({ name, isPublic = false } = {}) {
    if (!text(name, 200)) throw new Error('Give the playlist a name.');
    const made = await api('/me/playlists', { method: 'POST', body: JSON.stringify({ name, public: isPublic === true, description: NOTE }) });
    if (!ID.test(made?.id || '')) throw Object.assign(new Error('Spotify did not confirm the playlist.'), { ambiguous: true });
    return { id: made.id, ...details(made) };
  }
  const details = (p) => ({ name: p?.name ?? null, privacy: typeof p?.public === 'boolean' ? (p.public ? 'public' : 'private') : null });
  /** Change the name and who can find it. Returns what Spotify says afterwards. */
  async function rename({ id, name, isPublic = false } = {}) {
    if (!ID.test(id || '') || !text(name, 200)) throw new Error('Invalid playlist.');
    await api('/playlists/' + id, { method: 'PUT', body: JSON.stringify({ name, public: isPublic === true }) });
    let now = {};
    for (let i = 0; i < 2; i++) {
      if (i) await wait(1500); // it can take a moment to show
      now = details(await api('/playlists/' + id + '?fields=name,public').catch(() => null));
      if (now.name === name && now.privacy === (isPublic ? 'public' : 'private')) break;
    }
    return now;
  }
  const missing = (error) => { if (error.status === 404) return null; throw error; };
  /** A playlist as it is on Spotify now, or null when it is gone. Deleting one there only takes it out of the library. */
  async function look({ id } = {}) {
    if (!ID.test(id || '')) throw new Error('Invalid playlist.');
    const about = await api('/playlists/' + id + '?fields=name,public,snapshot_id').catch(missing);
    if (!about) return null;
    const kept = await api('/me/library/contains?uris=spotify:playlist:' + id).catch(() => null);
    if (kept?.[0] === false) return null;
    const uris = [];
    for (let total = 1; uris.length < total;) {
      const page = await api('/playlists/' + id + '/items?limit=100&offset=' + uris.length).catch(missing);
      if (!page) return null;
      const songs = (page.items || []).map((entry) => entry?.item || entry?.track); // `track` is the older name
      uris.push(...songs.map((song) => song?.linked_from?.uri || song?.uri || null));
      total = songs.length ? page.total : 0;
    }
    return { ...details(about), version: about.snapshot_id || null, uris };
  }
  /** The number of the playlist's present state. Any change gives it a new one. */
  async function version({ id } = {}) {
    if (!ID.test(id || '')) throw new Error('Invalid playlist.');
    return (await api('/playlists/' + id + '?fields=snapshot_id').catch(missing))?.snapshot_id || null;
  }
  /**
   * Playlists of this account with this name: one of them may be the one whose creation was never confirmed. `ours` says whether the app's
   * note is in it, or null when Spotify does not tell.
   */
  async function lookFor({ name } = {}) {
    if (!text(name, 200)) throw new Error('Invalid playlist.');
    const found = [], me = profile || (await loadProfile());
    for (let offset = 0, total = 1; offset < Math.min(total, 1000); offset += 50) {
      const page = await api('/me/playlists?limit=50&offset=' + offset);
      total = page?.total || 0;
      found.push(...(page?.items || []).filter((p) => p?.name === name && p.owner?.id === me.id));
    }
    return found.map((p) => ({ id: p.id, empty: (p.items || p.tracks)?.total === 0, ours: p.description ? p.description === NOTE : null }));
  }
  const EPISODE = /^spotify:episode:[A-Za-z0-9]{22}$/; // someone may have added one by hand
  /** Add up to 100 songs. With `first` they replace the contents. */
  async function fill({ id, uris, first } = {}) {
    if (!ID.test(id || '') || !Array.isArray(uris) || !uris.length || uris.length > 100 || !uris.every((uri) => isTrackUri(uri) || EPISODE.test(uri))) throw new Error('Invalid playlist.');
    await api('/playlists/' + id + '/items', { method: first ? 'PUT' : 'POST', body: JSON.stringify({ uris }) });
  }
  return { status, resume, begin, expects, finish, disconnect, loadProfile, accounts, switchTo, removeAccount, search, cover, find, near, create, rename, fill,
    look, version, lookFor };
}
