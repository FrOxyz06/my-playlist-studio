import { createSaving, known, summary } from '../core/saving.js';
import { createSpotifySession, DEFAULT_CLIENT } from '../core/spotify.js';
import { isTrackUri } from '../core/text.js';

// What the page may do with Spotify. On the desktop the sign-in itself lives in the main process.
const KEY = 'playlist-studio-spotify';
const read = (key) => { try { return JSON.parse(sessionStorage.getItem(key)); } catch { return null; } };
const write = (key, value) => (value === null ? sessionStorage.removeItem(key) : sessionStorage.setItem(key, JSON.stringify(value)));
/** The browser version keeps its sign-in only for as long as the tab is open. */
const tabStore = { load: () => read(KEY), save: (v) => write(KEY, v), clear: () => write(KEY, null),
  loadAccounts: () => read(KEY + '-accounts'), saveAccounts: (v) => write(KEY + '-accounts', v), loadPending: () => read(KEY + '-pending'),
  savePending: (v) => write(KEY + '-pending', v) };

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
    if (!answer.ok) throw Object.assign(new Error(answer.error), { status: answer.code, ambiguous: answer.ambiguous });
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
  const onReturn = (listener) => desktop?.onSpotifyReturn((result) => { update(result.status); target = result.target || null;
    listener(result.ok ? null : new Error(result.error)); });

  /** Find a link for every song: its own, then a careful search, then the free lookup. */
  async function match(tracks, { lookup, onProgress = () => {} } = {}) {
    const uris = [], missing = [];
    for (const [i, track] of tracks.entries()) {
      onProgress({ done: i, total: tracks.length });
      let uri = isTrackUri(track.uri) && !track.unchecked ? track.uri
        : await call('find', { title: track.title, artist: track.artist, album: track.album, uri: track.uri, unchecked: track.unchecked,
        durationMs: track.durationMs });
      // The free lookup knows names, not versions, so Spotify has the last word on what it found.
      if (!uri) { const other = await lookup?.(track).catch(() => null);
        if (other) uri = await call('find', { title: track.title, artist: track.artist, uri: other, unchecked: true }); }
      if (uri) { track.uri = uri; delete track.unchecked; if (!uris.includes(uri)) uris.push(uri); } else missing.push(track);
    }
    return { uris, missing };
  }

  /**
   * What is known about a playlist on Spotify lives with the playlist, in `sent`: { mark, spotify: { [account]: record } }. An account is
   * only written down as a code made with the mark, so nothing tells whose it was after disconnecting.
   */
  async function codeOf(mark, account) {
    const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(mark + '/' + account)));
    return [...bytes.slice(0, 12)].map((b) => b.toString(16).padStart(2, '0')).join('');
  }
  /** Bring `sent` into this shape. Returns it unchanged when there is nothing to do. */
  async function tidySent(sent) {
    const old = sent?.spotify;
    if (sent?.mark && !(old && 'print' in old)) return sent;
    const next = { ...sent, mark: sent?.mark || crypto.randomUUID(), spotify: {} };
    if (!old?.print) return next;
    const [account, name, isPublic, ids] = JSON.parse(old.print), privacy = isPublic ? 'public' : 'private';
    const plan = { name, privacy, ids }, done = old.complete && !old.uncertain;
    next.spotify[await codeOf(next.mark, account)] = { id: old.id, seen: old.id && { name, privacy, ids: done ? ids : [] },
      step: old.id && !done ? { write: ids, at: 0 } : null, doubt: old.uncertain ? { name, privacy, at: 0 } : null, want: done ? null : plan,
      asked: done ? plan : null, placed: done ? ids : [], refused: [], out: [], loose: false, exact: false, before: null, at: 0 };
    return next;
  }
  /** `sent` without the accounts that are not among `here`, or null when it holds none of those. */
  async function forgotten(sent, here) {
    if (!Object.keys(sent?.spotify || {}).length) return null;
    const { mark, spotify, ...rest } = await tidySent(sent), codes = await Promise.all(here.map((id) => codeOf(mark, id)));
    const kept = Object.fromEntries(Object.entries(spotify).filter(([code]) => codes.includes(code)));
    return Object.keys(kept).length === Object.keys(spotify).length ? null : { ...rest, mark, spotify: kept };
  }
  const address = (id) => 'https://open.spotify.com/playlist/' + encodeURIComponent(id);
  const mayLook = () => { if (!status.canRead) throw known('permission',
    'Before it changes a playlist, the app looks at how it is on Spotify now. That needs one more permission.'); };
  /** Spotify as src/core/saving.js needs it. It takes whole lists, 100 songs at a time. */
  const service = {
    name: 'Spotify', address, fixed: (uri) => !uri || uri.startsWith('spotify:local:'), // these cannot be written back
    trouble: (error) => (error.status === 404 ? 'missing' : null),
    create: ({ name, privacy }) => call('create', { name, isPublic: privacy === 'public' }),
    /** An empty playlist with our note is the one. Any other that may be ours is for the person to judge. */
    async find({ name }, before) {
      mayLook();
      const maybe = (await call('lookFor', { name })).filter((p) => p.id !== before && p.ours !== false), sure = maybe.find((p) => p.ours && p.empty);
      return sure ? { id: sure.id } : { maybe: maybe[0]?.id };
    },
    async read(id) {
      mayLook();
      const now = await call('look', { id });
      return now && { name: now.name, privacy: now.privacy, version: now.version, list: now.uris.map((uri) => ({ id: uri, item: null })) };
    },
    version: (id) => call('version', { id }),
    describe: (id, { name, privacy }) => call('rename', { id, name, isPublic: privacy === 'public' }),
    next(list, target) {
      const begun = list.length <= target.length && list.every((e, i) => e.id === target[i].id);
      if (begun && list.length === target.length) return null;
      const at = begun ? list.length : 0, value = target.slice(at, at + 100);
      return { step: { write: value.map((e) => e.id), at, ...(begun ? {} : { over: true }) }, value }; // `over` replaces what is there
    },
    apply: (id, { write, over }) => call('fill', { id, uris: write, first: !!over }),
  };
  /** What an earlier save of this playlist left in the account in use, as { unfinished, saved }. */
  async function earlier(sent) {
    const account = (status.profile || (await call('loadProfile')))?.id, { mark, spotify = {} } = await tidySent(sent);
    return summary(account && spotify[await codeOf(mark, account)], address);
  }
  /**
   * Create, finish or change a playlist. `sent` is what is known about it and `onSent` keeps it; `mode` and `theirs` are the answers to
   * the questions in src/core/saving.js.
   */
  async function save({ name, uris, isPublic = false, sent, onSent = () => {}, mode = null, theirs = null, shown, onProgress }) {
    if (!uris.length) throw new Error('None of these songs were found on Spotify.');
    const { id } = await call('loadProfile'); // Being offline shows here, where nothing can be left in doubt.
    sent = await tidySent(sent);
    const store = async (code, record) => {
      const { [code]: _old, ...others } = sent.spotify || {};
      sent = { ...sent, spotify: record ? { ...others, [code]: structuredClone(record) } : others };
      await onSent(sent);
    };
    const saving = createSaving({ service, load: (code) => sent.spotify?.[code] || null, store, onProgress,
      wait: wait || ((ms) => new Promise((r) => setTimeout(r, ms))) });
    return saving.save(await codeOf(sent.mark, id), { name, privacy: isPublic ? 'public' : 'private', ids: uris }, { mode, theirs, shown });
  }
  return {
    start, onReturn, match, save, earlier, tidySent, forgotten, near: ({ title, artist }) => call('near', { title, artist }),
      search: (query) => call('search', { query }),
      cover: ({ title, artist, uri, unchecked }) => call('cover', { title, artist, uri, unchecked }), defaultClient: DEFAULT_CLIENT,
    connect: (options = {}) => call('begin', { clientId: localStorage.getItem(KEY + '-client') || undefined, ...options }),
    disconnect: () => call('disconnect'), loadProfile: () => call('loadProfile'), accounts: () => call('accounts'),
      switchTo: (id) => call('switchTo', id), removeAccount: (id) => call('removeAccount', id),
    client: () => localStorage.getItem(KEY + '-client') || DEFAULT_CLIENT,
    /** The playlist someone was sending when they left to sign in. */
    returnTo: () => target,
    connected: () => status.connected, profile: () => status.profile, canSave: () => status.canSave, canRead: () => status.canRead, canPublish: () => status.canPublish,
  };
}
