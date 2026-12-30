import { spotifyUrl } from '../core/share.js';
import { button, field, h, link, plural, segmented, sheet } from './kit.js';
import { againButtons, bar, deletedThere, finished, missingSongs, outside, overlap, problem } from './send-parts.js';
import { bus, changed, desktop, online, persist, spotify, working } from './state.js';

/** A free second source of track links, for songs Spotify's own search does not find. */
async function lookup({ artist, title }) {
  if (!online.on()) return null;
  const r = await fetch('/api/spotify-uri?' + new URLSearchParams({ artist, title }));
  return r.ok ? (await r.json()).uri : null;
}
/** The links of the songs that have one, each once and in order. */
const linksOf = (tracks) => [...new Set(tracks.map((t) => t.uri))];

export function sendToSpotify(playlist, save) {
  let active = false, isPublic = false;
  const body = h('div', { class: 'stack' }), s = sheet('Send to Spotify', body, { busy: () => active });
  const show = (...nodes) => body.replaceChildren(...nodes.flat().filter(Boolean));
  const jobNow = () => playlist.sent?.spotify || null;

  if (!spotify.connected() || !spotify.canSave()) return void connect();
  const { isPublic: before = false } = spotify.earlier(jobNow()) || {};
  isPublic = before;
  form();

  function connect(error) {
    show(error && problem(error), h('p', {}, error ? 'Your playlist is safe here. Sign in and it continues where it stopped.'
      : 'Connect Spotify once and Playlist Studio can create this playlist in your account. It can only create and fill playlists; it cannot see your password.'),
    h('div', { class: 'sheet-actions' }, connectButton('Connect Spotify', connect, { target: playlist.id })));
  }

  function form(error) {
    const earlier = spotify.earlier(jobNow()), name = h('input', { type: 'text', value: playlist.name, maxLength: 100 });
    const start = (mode) => () => { playlist.name = name.value.trim() || playlist.name; playlist.named = true; run(mode); };
    const gone = error?.known === 'gone';
    show(error && !(error.known === 'uncertain') && problem(error), earlier && !gone && h('p', {}, ...situation(earlier)),
      field('Name', name),
      spotify.canPublish() && h('div', { class: 'field' }, h('span', { class: 'toggle-label' }, 'Who can find it'),
        segmented('visibility', 'Who can find it', [[false, 'Only you'], [true, 'Public on your profile']], isPublic,
          (v) => { isPublic = v; })),
      h('p', { class: 'hint' }, [spotify.profile() && 'Saving to ' + spotify.profile().display_name + '.', earlier?.state === 'saved' && !gone
        && 'Updating also replaces songs you added to it on Spotify.'].filter(Boolean).join(' ')),
      h('div', { class: 'sheet-actions' }, buttons(gone ? null : earlier, start, gone)));
    name.select();
  }
  /** What an earlier save left behind, in words. */
  function situation({ state, url, name }) {
    if (state === 'saved') return ['This playlist is already on Spotify as ', link('“' + name + '”', url), '.'];
    if (state === 'half') return ['The last save stopped halfway. Saving again finishes the same playlist.'];
    return ['Spotify never confirmed that it created “' + name + '”. Look in ',
      link('your Spotify library', 'https://open.spotify.com/collection/playlists'), ' first. If it is there, delete it. Then save again.'];
  }
  function buttons(earlier, start, gone) {
    if (earlier?.state === 'saved') {
      const complete = playlist.tracks.every((t) => t.uri && !t.unchecked);
      return againButtons({ share: complete ? overlap(earlier.uris, linksOf(playlist.tracks)) : null, update: start('update'),
        copy: start('new') });
    }
    const label = gone ? 'Save as a new playlist' : earlier?.state === 'uncertain' ? 'Save again' : earlier ? 'Finish saving'
      : 'Save to Spotify';
    return button(label, start(gone || earlier?.state === 'uncertain' ? 'new' : null), { kind: 'primary' });
  }

  /** Kept at once and not a moment later: this is what stops a second playlist after a crash. */
  const onJob = async (job) => { playlist.sent = { ...playlist.sent, spotify: job }; await persist(playlist); };
  async function run(mode) {
    active = true;
    const progress = bar('Finding your songs on Spotify');
    show(progress.node);
    try {
      await working(async () => {
        const onFound = ({ done, total }) => progress.at(done, total, `Finding your songs on Spotify, ${done + 1} of ${total}`);
        const { uris, missing } = await spotify.match(playlist.tracks, { lookup, onProgress: onFound });
        save();
        if (!uris.length) return done(null, missing, mode);
        progress.at(0, uris.length, 'Saving the playlist');
        const onProgress = ({ done: n, total }) => progress.at(n, total);
        const result = await spotify.save({ name: playlist.name, uris, isPublic, mode, job: jobNow(), onJob, onProgress });
        done(result, missing);
      });
    } catch (error) { active = false; if (spotify.connected()) form(error); else connect(error); } finally { active = false; }
  }

  function done(result, missing, mode = null) {
    changed('sent');
    const left = new Set(missing), total = playlist.tracks.length;
    const text = () => (left.size ? total - left.size + ' of ' : '') + plural(total,
      'song') + ', saved to ' + (spotify.profile()?.display_name || 'your account');
    const title = result && (result.already ? `“${playlist.name}” is on Spotify already, and nothing changed since.`
      : `“${playlist.name}” is ${result.updated ? 'up to date on' : 'on'} Spotify`);
    /** One click: the chosen version takes the song's place, here and in the playlist on Spotify. */
    const take = (song, uri) => () => working(async () => {
      const kept = { uri: song.uri, unchecked: song.unchecked };
      Object.assign(song, { uri, unchecked: undefined });
      const uris = linksOf(playlist.tracks.filter((t) => !left.has(t) || t === song));
      try { await spotify.save({ name: playlist.name, uris, isPublic, mode: result ? 'update' : mode, job: jobNow(), onJob });
        } catch (error) { Object.assign(song, kept); throw error; }
      left.delete(song); save();
      if (!result) result = { url: spotify.earlier(jobNow()).url };
      go.replaceChildren(finish());
    });
    const finish = () => finished({ title: title || `“${playlist.name}” is on Spotify`, detail: text(), open: 'Open in Spotify',
      url: result.url, close: () => s.close() });
    const go = h('div', {}, result ? finish() : h('p', {}, 'Spotify has none of these songs as they are here, so nothing was saved.'));
    const find = async (song) => (await spotify.near(song)).map((c) => ({ title: c.title,
      detail: c.why + (c.why.startsWith('By ') ? '' : ', ' + c.artist), take: take(song, c.uri) }));
    show(go, missingSongs(missing, { find, saved: !!result, other: (song) => link('Search on Spotify', spotifyUrl({ ...song, uri: null })) }),
      result?.already && deletedThere('Spotify', () => run('new')));
    body.querySelector('.sent .primary')?.focus();
  }
}

/** Sign-in leaves the page and comes back, so remember where the user was heading. */
export function connectButton(label, onError, options = {}, kind = 'primary') {
  return button(label, async (e) => {
    const target = e.currentTarget, say = (text, disabled) => { target.disabled = disabled; target.lastChild.textContent = text; };
    try {
      await spotify.connect(options);
      if (!desktop) return;
      // Whoever closed the browser page by mistake can open it again: the app cannot see that happen.
      say('Finish in your browser', true);
      const again = setTimeout(() => say('Open the sign-in page again', false), 3000);
      bus.addEventListener('returned', () => { clearTimeout(again); say(label, false); }, { once: true });
    } catch (error) { onError(error); }
  }, { kind });
}
