import { spotifyUrl } from '../core/share.js';
import { button, field, h, link, plural, segmented, sheet } from './kit.js';
import { transferSteps, againButtons, bar, changedThere, finished, goneThere, missingSongs, outcome, overlap, problem } from './send-parts.js';
import { bus, desktop, online, persist, spotify, working } from './state.js';

/** A free second source of track links, for songs Spotify's own search does not find. */
async function lookup({ artist, title }) {
  if (!online.on()) return null;
  const r = await fetch('/api/spotify-uri?' + new URLSearchParams({ artist, title }));
  return r.ok ? (await r.json()).uri : null;
}
/** The links of the songs that have one, each once and in order. */
const linksOf = (tracks) => [...new Set(tracks.map((t) => t.uri))];
const WHO = { private: 'It is not on your public profile.', public: 'It is public on your profile.' };

export function sendToSpotify(playlist, save) {
  let active = false, isPublic = null, name = playlist.name;
  const body = h('div', { class: 'stack' }), s = sheet('Send to Spotify', body, { busy: () => active });
  const show = (step, ...nodes) => body.replaceChildren(transferSteps(step, playlist), ...nodes.flat().filter(Boolean));

  if (!spotify.connected() || !spotify.canSave()) return void connect();
  form();

  function connect(error) {
    show(0, error && problem(error), h('p', {}, error ? 'Your playlist is safe here. Sign in and it continues where it stopped.'
      : 'Connect Spotify once and Playlist Studio can create this playlist in your account. It can see and change your playlists, and it only changes the ones it made. It cannot see your password.'),
    h('div', { class: 'sheet-actions' }, connectButton('Connect Spotify', connect, { target: playlist.id })));
  }
  /** Sign-ins from before the app looked at playlists do not allow it yet. */
  const allow = (error) => show(0, h('p', {}, error.message + ' Connect once more to allow it.'), h('div', { class: 'sheet-actions' },
    button('Save as a new playlist', () => run('new')), connectButton('Connect Spotify', connect, { target: playlist.id })));

  async function form(error) {
    const { unfinished, saved } = await spotify.earlier(playlist.sent).catch((e) => { error ??= e; return {}; });
    if (!s.dialog.isConnected) return;
    if (!spotify.connected()) return connect(error);
    isPublic ??= saved?.privacy === 'public';
    // A name given on Spotify is offered as it is there, unless the playlist was renamed here since.
    const offered = unfinished?.name ?? (saved && playlist.name === saved.appName ? saved.name : playlist.name);
    const input = h('input', { type: 'text', value: offered, maxLength: 100 });
    const start = (mode) => () => {
      name = input.value.trim() || offered;
      if (name !== offered) { playlist.name = name; playlist.named = true; }
      run(mode);
    };
    show(1, error && problem(error), error?.url && h('p', {}, link('Open that playlist', error.url)), error?.known !== 'uncertain' && (unfinished || saved) && h('p', {}, ...situation(unfinished, saved)),
      h('details', { class: 'send-preview' }, h('summary', {}, 'Review songs before sending'),
        h('ol', {}, playlist.tracks.map((t) => h('li', {}, t.title + ' — ' + t.artist,
          (!t.uri || t.unchecked) && h('small', {}, ' · Needs matching'))))),
      field('Name', input),
      spotify.canPublish() && h('div', { class: 'field' }, h('span', { class: 'toggle-label' }, 'Who can find it'),
        segmented('visibility', 'Who can find it', [[false, 'Only you'], [true, 'Public on your profile']], isPublic,
          (v) => { isPublic = v; })),
      spotify.profile() && h('p', { class: 'hint' }, 'Saving to ' + spotify.profile().display_name + '.'),
      h('div', { class: 'sheet-actions' }, buttons(unfinished, saved, start, !!error?.url)));
    input.select();
  }
  /** What an earlier save left behind, in words. */
  function situation(unfinished, saved) {
    if (unfinished?.uncertain) return ['Spotify never confirmed that it created “' + unfinished.name + '”. The app looks for it first, and only makes one if there is none.'];
    if (unfinished) return ['The last save stopped halfway. Finishing it goes on with the same playlist.'
      + (unfinished.owed ? ' ' + plural(unfinished.owed, 'song') + ' that were in it before are put back then.' : '')];
    return ['This playlist is already on Spotify as ', link('“' + saved.name + '”', saved.url), '.'];
  }
  function buttons(unfinished, saved, start, found) {
    if (unfinished) return [(saved || unfinished.uncertain) && button('Save as a new playlist', start('new'), { kind: found ? 'primary' : undefined }),
      button(unfinished.uncertain ? 'Look again' : 'Finish saving', start(null), { kind: found ? undefined : 'primary' })];
    if (!saved) return button('Save to Spotify', start(null), { kind: 'primary' });
    const complete = playlist.tracks.every((t) => t.uri && !t.unchecked);
    return againButtons({ share: complete ? overlap(saved.ids, linksOf(playlist.tracks)) : null, update: start('update'),
      copy: start('new') });
  }

  /** Kept at once and not a moment later: this is what stops a second playlist after a crash. */
  const onSent = async (sent) => { playlist.sent = sent; await persist(playlist); };
  const send = (uris, more) => spotify.save({ name, uris, isPublic, sent: playlist.sent, onSent, ...more });
  async function run(mode, theirs = null, shown) {
    active = true;
    const progress = bar('Finding your songs on Spotify');
    show(2, progress.node);
    try {
      await working(async () => {
        const onFound = ({ done, total }) => progress.at(done, total, `Finding your songs on Spotify, ${done + 1} of ${total}`);
        const { uris, missing } = await spotify.match(playlist.tracks, { lookup, onProgress: onFound });
        save();
        if (!uris.length) return done(null, missing, mode);
        progress.at(0, uris.length, 'Saving the playlist');
        done(await send(uris, { mode, theirs, shown, onProgress: ({ done: n, total }) => progress.at(n, total) }), missing);
      });
    } catch (error) {
      active = false;
      const again = (how) => () => run('update', how, error.shown), copy = () => run('new');
      if (!spotify.connected()) connect(error);
      else if (error.known === 'permission') allow(error);
      else if (error.known === 'changed') show(1, changedThere('Spotify', error, { keep: again('keep'), replace: again('replace'), copy }));
      else if (error.known === 'gone') show(1, goneThere(error, { look: again(null), copy }));
      else form(error);
    } finally { active = false; }
  }

  function done(result, missing, mode = null) {
    const left = new Set(missing), total = playlist.tracks.length;
    /** One click: the chosen version takes the song's place, here and in the playlist on Spotify. */
    const take = (song, uri) => () => working(async () => {
      const kept = { uri: song.uri, unchecked: song.unchecked };
      Object.assign(song, { uri, unchecked: undefined });
      const uris = linksOf(playlist.tracks.filter((t) => !left.has(t) || t === song));
      try { result = await send(uris, { mode: result ? 'update' : mode }); } catch (error) { Object.assign(song, kept); throw error; }
      left.delete(song); save();
      go.replaceChildren(finish());
    });
    const finish = () => finished({ ...outcome('Spotify', result, { have: total - left.size - result.out.length, total,
      to: spotify.profile()?.display_name || 'your account', who: WHO }), open: 'Open in Spotify', url: result.url, close: () => s.close() });
    const go = h('div', {}, result ? finish() : h('p', {}, 'Spotify has none of these songs as they are here, so nothing was saved.'));
    const find = async (song) => (await spotify.near(song)).map((c) => ({ title: c.title,
      detail: c.why + (c.why.startsWith('By ') ? '' : ', ' + c.artist), take: take(song, c.uri) }));
    // Adding one more changes the playlist, and for that the app has to look at it first.
    const looks = !result || spotify.canRead();
    show(3, go, missingSongs(missing, { find: looks ? find : null,
      note: 'To add another version from here, the app has to look at the playlist first. Connect once more to allow it.', saved: !!result, other: (song) => link('Search on Spotify', spotifyUrl({ ...song, uri: null })) }));
    if (!looks) body.querySelector('.missing > .hint')?.after(h('div', { class: 'row' }, connectButton('Connect Spotify', connect, { target: playlist.id }, 'plain')));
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
