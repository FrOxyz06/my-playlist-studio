import { createSpotifySession, DEFAULT_CLIENT } from '../core/spotify.js';
import { isTrackUri } from '../core/text.js';

// What the page may do with Spotify. On the desktop the sign-in itself lives in the main process.
const KEY = 'playlist-studio-spotify';
const read = (key) => { try { return JSON.parse(sessionStorage.getItem(key)); } catch { return null; } };
const write = (key, value) => (value === null ? sessionStorage.removeItem(key) : sessionStorage.setItem(key, JSON.stringify(value)));
/** The browser version keeps its sign-in only for as long as the tab is open. */
const tabStore = { load: () => read(KEY), save: (v) => write(KEY, v), clear: () => write(KEY, null), loadAccounts: () => read(KEY + '-accounts'), saveAccounts: (v) => write(KEY + '-accounts', v), loadPending: () => read(KEY + '-pending'), savePending: (v) => write(KEY + '-pending', v) };

export function createSpotify({ desktop = globalThis.desktop, wait, onChange = () => {} } = {}) {
  const local = desktop ? null : createSpotifySession({ store: tabStore, open: (url) => location.assign(url), wait });
  let status = { connected: false, profile: null, clientId: DEFAULT_CLIENT, canSave: false, canPublish: false }, target = null;
  function update(next) {
    const other = next.connected !== status.connected || next.profile?.id !== status.profile?.id;
    status = next;
    if (status.connected) localStorage.setItem(KEY + '-client', status.clientId);
    if (other) onChange(); // a sign-in can also end by itself, in the middle of a request
  }
  async function call(action, value) {
    if (local) { try { return await local[action](value); } finally { update(local.status()); } }
    const answer = await desktop.spotify(action, value);
    if (answer.status) update(answer.status);
    if (!answer.ok) throw Object.assign(new Error(answer.error), { status: answer.code });
    return answer.value;
  }

  /** Restore the saved session. In the browser this also finishes a sign-in when Spotify has just sent the tab back. */
  async function start() {
    await call('resume', { clientId: localStorage.getItem(KEY + '-client') || undefined });
    const { search } = location;
    if (!local || !/[?&](code|error)=/.test(search)) return false;
    history.replaceState(null, '', '/');
    target = await local.finish(search).finally(() => update(local.status()));
    return true;
  }
  /** The desktop app reports the end of a sign-in here, without reloading the page. */
  const onReturn = (listener) => desktop?.onSpotifyReturn((result) => { update(result.status); target = result.target || null; listener(result.ok ? null : new Error(result.error)); });

  /** Find a link for every song: its own, then a careful search, then the free lookup. */
  async function match(tracks, { lookup, onProgress = () => {} } = {}) {
    const uris = [], missing = [];
    for (const [i, track] of tracks.entries()) {
      onProgress({ done: i, total: tracks.length });
      let uri = isTrackUri(track.uri) && !track.unchecked ? track.uri : await call('find', { title: track.title, artist: track.artist, album: track.album, uri: track.uri, unchecked: track.unchecked, durationMs: track.durationMs });
      if (!uri) uri = (await lookup?.(track).catch(() => null)) || null;
      if (uri) { track.uri = uri; delete track.unchecked; if (!uris.includes(uri)) uris.push(uri); } else missing.push(track);
    }
    return { uris, missing };
  }
  /** Create or finish a playlist. `job` records what was created, so a retry continues the same playlist. */
  async function save({ name, uris, isPublic = false, job = null, onJob = () => {}, onProgress = () => {} }) {
    if (!uris.length) throw new Error('None of these songs were found on Spotify.');
    const account = (status.profile || (await call('loadProfile'))).id, print = JSON.stringify([account, name, isPublic, uris]);
    let continued = !!job && !job.complete; // Spotify does not say whether the user has deleted it since, so the page does
    if (job?.print !== print) {
      // A save that stopped halfway left a playlist behind. Finish that one with today's songs instead of adding another.
      const half = job && !job.complete && JSON.parse(job.print)[0] === account ? job.id : null;
      // If it is gone or may not be changed, a new one is made.
      const again = half && (await call('rename', { id: half, name, isPublic }).then(() => half, (error) => { if (error.status >= 400 && error.status < 429) return null; throw error; }));
      continued = !!again;
      job = { print, id: again || (await call('create', { name, isPublic })), complete: false };
      await onJob(job);
    }
    const already = job.complete;
    if (!already) {
      for (let at = 0; at < uris.length; at += 100) { onProgress({ done: at, total: uris.length }); await call('fill', { id: job.id, uris: uris.slice(at, at + 100), first: at === 0 }); }
      job = { ...job, complete: true };
      await onJob(job);
    }
    return { url: 'https://open.spotify.com/playlist/' + encodeURIComponent(job.id), count: uris.length, already, continued };
  }
  return {
    start, onReturn, match, save, search: (query) => call('search', { query }), cover: ({ title, artist, uri, unchecked }) => call('cover', { title, artist, uri, unchecked }), defaultClient: DEFAULT_CLIENT,
    connect: (options = {}) => call('begin', { clientId: localStorage.getItem(KEY + '-client') || undefined, ...options }),
    disconnect: () => call('disconnect'), loadProfile: () => call('loadProfile'), accounts: () => call('accounts'), switchTo: (id) => call('switchTo', id), removeAccount: (id) => call('removeAccount', id),
    client: () => localStorage.getItem(KEY + '-client') || DEFAULT_CLIENT,
    /** The playlist someone was sending when they left to sign in. */
    returnTo: () => target,
    connected: () => status.connected, profile: () => status.profile, canSave: () => status.canSave, canPublish: () => status.canPublish,
  };
}
