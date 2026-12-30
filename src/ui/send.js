import { confidence, rankVideos, scoreVideo } from '../core/match.js';
import { button, field, h, icon, iconButton, link, pickFile, plural, popover, segmented, sheet, toast } from './kit.js';
import { ask, bus, changed, desktop, online, spotify, state, working } from './state.js';

const MONTH = 30 * 86400000;
const problem = (error) => h('p', { class: 'error', role: 'alert' }, error.message);
const bar = (text) => { const label = h('p', {}, text), meter = h('progress', { max: 1, 'aria-label': text }); return { node: h('div', { class: 'stack', role: 'status' }, label, meter), at(value, total, say) { meter.max = total || 1; meter.value = value; if (say) label.textContent = say; } }; };

/** A free second source of track links, for songs Spotify's own search does not find. */
const lookup = async ({ artist, title }) => { if (!online.on()) return null; const r = await fetch('/api/spotify-uri?' + new URLSearchParams({ artist, title })); return r.ok ? (await r.json()).uri : null; };

/* Spotify */
export function sendToSpotify(playlist, save) {
  let active = false, isPublic = false;
  const body = h('div', { class: 'stack' });
  const s = sheet('Send to Spotify', body, { busy: () => active });
  const show = (...nodes) => body.replaceChildren(...nodes.flat().filter(Boolean));

  if (!spotify.connected() || !spotify.canSave()) return void connect();
  form();

  function connect(error) {
    show(error && problem(error), h('p', {}, error ? 'Your playlist is safe here. Sign in and it continues where it stopped.' : 'Connect Spotify once and Playlist Studio can create this playlist in your account. It can only create and fill playlists; it cannot see your password.'),
      h('div', { class: 'sheet-actions' }, connectButton('Connect Spotify', connect, { target: playlist.id })));
  }

  function form(error) {
    const name = h('input', { type: 'text', value: playlist.name, maxLength: 100 });
    show(error && problem(error), field('Name', name),
      spotify.canPublish() && h('div', { class: 'field' }, h('span', { class: 'toggle-label' }, 'Who can find it'), segmented('visibility', 'Who can find it', [[false, 'Only you'], [true, 'Public on your profile']], isPublic, (v) => { isPublic = v; })),
      h('div', { class: 'sheet-actions' }, h('span', { class: 'hint grow' }, spotify.profile() ? 'Saving to ' + spotify.profile().display_name : ''), button('Save to Spotify', () => { playlist.name = name.value.trim() || playlist.name; playlist.named = true; run(); }, { kind: 'primary' })));
    name.select();
  }
  async function run(accepted = null) {
    active = true;
    const progress = bar('Finding your songs on Spotify');
    show(progress.node);
    try {
      await working(async () => {
        const { uris, missing } = accepted || (await spotify.match(playlist.tracks, { lookup, onProgress: ({ done, total }) => progress.at(done, total, `Finding your songs on Spotify, ${done + 1} of ${total}`) }));
        save();
        if (missing.length && !accepted) return partial(uris, missing);
        progress.at(0, uris.length, 'Saving the playlist');
        const result = await spotify.save({ name: playlist.name, uris, isPublic, job: playlist.sent?.spotify, onJob: (job) => { playlist.sent = { ...playlist.sent, spotify: job }; save(); }, onProgress: ({ done, total }) => progress.at(done, total) });
        done(result, missing, uris);
      });
    } catch (error) { active = false; spotify.connected() ? form(error) : connect(error); } finally { active = false; }
  }
  function partial(uris, missing) {
    show(h('p', {}, uris.length ? `Spotify has ${uris.length} of ${playlist.tracks.length} songs. These were not found:` : 'None of these songs were found on Spotify.'),
      h('ul', { class: 'list' }, missing.map((t) => h('li', {}, h('span', {}, t.title + ' by ' + t.artist)))),
      h('div', { class: 'sheet-actions' }, button('Cancel', () => s.close()), uris.length > 0 && button('Save the other ' + uris.length, () => run({ uris, missing }), { kind: 'primary' })));
  }
  function done(result, missing, uris) {
    const copy = () => button('Save a new copy', () => { playlist.sent = { ...playlist.sent, spotify: null }; run({ uris, missing }); });
    changed('sent');
    if (result.already) return void show(h('p', {}, 'You have already saved this playlist to Spotify, and it has not changed since. If you deleted it there, save a new copy.'),
      h('div', { class: 'sheet-actions' }, copy(), button('Open in Spotify', () => { open(result.url, '_blank', 'noopener'); s.close(); }, { kind: 'primary' })));
    show(h('p', {}, `“${playlist.name}” is on Spotify with ${plural(result.count, 'song')}.` + (missing.length ? ` ${plural(missing.length, 'song was', 'songs were')} left out.` : '')),
      result.continued && h('p', { class: 'hint' }, 'It went into the playlist that an earlier try began. If you deleted that one on Spotify, save a new copy.'),
      h('div', { class: 'sheet-actions' }, result.continued && copy(), button('Done', () => s.close()), button('Open in Spotify', () => { open(result.url, '_blank', 'noopener'); s.close(); }, { kind: 'primary' })));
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

/* YouTube */
const youtube = async (action, value) => { const r = await desktop.youtube(action, value); if (!r.ok) throw Object.assign(new Error(r.error), { quota: r.quota, unfinished: r.unfinished, gone: r.gone }); return r.value; };
export { youtube };
export async function chooseClient() {
  const [file] = await pickFile('.json,application/json');
  if (!file) return null;
  let value;
  try { value = JSON.parse(await file.text()); } catch { throw new Error('Choose the JSON file for a Google OAuth client of type Desktop app.'); }
  return youtube('configure', value);
}
export const clientSteps = () => h('ol', { class: 'steps' },
  h('li', {}, 'In ', link('Google Cloud Console', 'https://console.cloud.google.com/apis/library/youtube.googleapis.com'), ', create a project and enable YouTube Data API v3.'),
  h('li', {}, 'Set up the consent screen for External users and add yourself as a test user.'),
  h('li', {}, 'Create an OAuth client of type Desktop app and download its JSON file.'));

export function sendToYouTube(playlist, save) {
  let active = false, stopped = false, status = null, privacy = 'private', unreachable = null;
  const body = h('div', { class: 'stack' });
  const s = sheet('Send to YouTube', body, { wide: true, busy: () => active, onClose: () => { stopped = true; off?.(); } });
  const show = (...nodes) => body.replaceChildren(...nodes.flat(2).filter(Boolean));
  let meter = null;
  const off = desktop?.onYouTubeProgress(({ done, total }) => meter?.at(done, total, `Adding songs, ${done} of ${total}`));
  const songs = playlist.tracks.map((track) => ({ track, match: null, use: false }));

  if (!desktop) return void show(h('p', {}, 'YouTube playlists need the Windows app, which keeps your Google sign-in encrypted on this computer.'));
  begin();

  async function begin(error) {
    unreachable = null;
    try {
      status = await youtube('status');
      for (const song of songs) if (!song.match) { const saved = await ask('match', { artist: song.track.artist, title: song.track.title }); if (saved) await adopt(song, saved); }
    } catch (e) { error ??= e; }
    error ??= unreachable;
    if (!s.dialog.isConnected) return;
    status?.configured ? status.connected ? review(error) : connect(error) : setup(error);
  }
  /** YouTube asks apps not to keep its video details past 30 days, so older ones are checked again by id. */
  async function adopt(song, saved) {
    if (Date.now() - saved.at < MONTH) { song.match = saved; song.use = saved.chosen || confidence(saved.score) !== 'low'; return; }
    if (!status?.connected) return;
    if (!unreachable) try { const video = await youtube('lookup', saved.id); return await keepMatch(song, { ...video, ...scoreVideo(song.track, video), chosen: saved.chosen }); } catch (error) { if (error.gone) return; unreachable = error; }
    // Being offline or out of allowance does not mean the video is gone. Keep the choice, without its old details.
    song.match = { id: saved.id, score: saved.score, chosen: saved.chosen, at: saved.at, title: 'Your saved video', channel: '', notes: ['Could not be checked just now'] };
    song.use = saved.chosen || confidence(saved.score) !== 'low';
  }
  const keepMatch = async (song, match) => { song.match = { ...match, at: Date.now() }; song.use = match.chosen || confidence(match.score) !== 'low'; await ask('saveMatch', { artist: song.track.artist, title: song.track.title, match: song.match }); };

  function setup(error) {
    show(error && problem(error), h('p', {}, 'YouTube lets each person use its playlist tools for free through their own Google project. Setting it up takes about ten minutes, once, and needs no payment details.'), clientSteps(),
      h('div', { class: 'sheet-actions' }, button('Load the JSON file', async () => { try { if (await chooseClient()) begin(); } catch (e) { setup(e); } }, { kind: 'primary', glyph: 'file' })));
  }
  function connect(error) {
    const go = button('Connect YouTube', async () => {
      go.disabled = true; go.lastChild.textContent = 'Finish in your browser';
      try { await youtube('connect'); changed('accounts'); begin(); } catch (e) { if (s.dialog.isConnected) connect(e); }
    }, { kind: 'primary' });
    show(error && problem(error), h('p', {}, 'Sign in with Google in your browser, then come back here.'), openList(), h('div', { class: 'sheet-actions' }, go));
    s.dialog.addEventListener('close', () => youtube('cancel').catch(() => {}), { once: true });
  }

  function review(error) {
    if (status.unfinished) return unfinished(error);
    const missing = songs.filter((x) => !x.match), ready = songs.filter((x) => x.match && x.use), doubtful = songs.filter((x) => x.match && !x.match.chosen && confidence(x.match.score) !== 'high'), left = songs.filter((x) => x.match && !x.use), check = doubtful.filter((x) => x.use);
    const canSearch = Math.min(missing.length, status.searchesLeft);
    const name = h('input', { type: 'text', value: playlist.name, maxLength: 150 });
    const order = [...doubtful, ...missing, ...songs.filter((x) => !doubtful.includes(x) && x.match)];
    show(error && problem(error),
      h('p', {}, !ready.length && missing.length === songs.length ? 'Each song needs a matching video. You can check every match before anything is saved.' : [plural(ready.length, 'song is', 'songs are') + ' ready' + (check.length ? ', ' + (check.length === ready.length ? (check.length > 1 ? 'all' : 'but') : check.length + ' of them') + ' worth checking' : ''), left.length && left.length + ' left out', missing.length && missing.length + ' without a video'].filter(Boolean).join('. ') + '.'),
      missing.length > 0 && h('div', { class: 'note' }, icon('search'), h('span', {}, status.searchesLeft ? `YouTube allows 100 searches a day. You have ${status.searchesLeft} left.` : 'Today’s 100 YouTube searches are used. They reset at midnight Pacific time.'),
        canSearch > 0 && button('Find ' + plural(canSearch, 'video'), () => findAll(missing.slice(0, canSearch)))),
      h('ul', { class: 'matches' }, order.map(matchRow)),
      openList(),
      ready.length > 0 && h('div', { class: 'row' }, h('div', { class: 'grow' }, field('Name', name)), h('div', { class: 'field' }, h('span', { class: 'toggle-label' }, 'Who can see it'), segmented('privacy', 'Who can see it', [['private', 'Only you'], ['unlisted', 'Anyone with the link'], ['public', 'Everyone']], privacy, (v) => { privacy = v; }))),
      ready.length > 0 && h('div', { class: 'sheet-actions' }, button('Save ' + plural(ready.length, 'song') + ' to YouTube', () => saveAll('save', { name: name.value.trim() || playlist.name, privacy, ids: [...new Set(ready.map((x) => x.match.id))] }), { kind: 'primary' })));
  }
  function matchRow(song) {
    const { track, match } = song, level = match && (match.chosen ? 'chosen' : confidence(match.score));
    return h('li', { class: 'match' }, h('div', {}, h('b', {}, track.title), h('small', {}, track.artist)),
      match ? h('div', {}, h('b', {}, match.title), h('small', { class: level === 'high' || level === 'chosen' ? '' : 'doubt' }, [level === 'chosen' ? 'Your choice' : level === 'high' ? null : 'Check this', ...(match.notes || []), match.channel].filter(Boolean).join(', '))) : h('div', {}, h('small', {}, 'No video yet')),
      h('div', { class: 'match-actions' },
        match && iconButton(song.use ? 'Leave out ' + track.title : 'Use this video', song.use ? 'check' : 'plus', async () => { if (song.use) song.use = false; else await keepMatch(song, { ...match, chosen: true }); review(); }, { 'aria-pressed': String(song.use) }),
        match && iconButton('Watch', 'open', () => open('https://www.youtube.com/watch?v=' + match.id, '_blank', 'noopener')),
        iconButton('Choose another video for ' + track.title, 'swap', (e) => choose(song, e.currentTarget))));
  }
  function choose(song, anchor) {
    const paste = h('input', { type: 'url', placeholder: 'https://www.youtube.com/watch?v=' }), out = h('div', {});
    const use = async (video) => { panel.hidePopover(); await keepMatch(song, { ...video, ...scoreVideo(song.track, video), candidates: song.match?.candidates, chosen: true }); status = await youtube('status'); review(); };
    const others = (song.match?.candidates || []).filter((v) => v.id !== song.match.id).slice(0, 5);
    const panel = popover(anchor, h('div', { class: 'swap' }, others.map((v) => h('button', { type: 'button', class: 'result', onClick: () => use(v) }, icon('song'), h('span', {}, h('b', {}, v.title), h('small', {}, [v.channel, ...(v.notes || [])].join(', '))), h('span', {}))),
      h('form', { class: 'options', onSubmit: async (e) => { e.preventDefault(); try { await use(await youtube('lookup', paste.value)); } catch (error) { out.replaceChildren(problem(error)); } } }, field('Paste a YouTube link', paste), out, h('button', { class: 'button', type: 'submit' }, 'Use this link'))), { align: 'end', label: 'Choose a video' });
  }
  async function findAll(list) {
    active = true;
    const progress = bar('Searching YouTube'), stop = button('Stop', () => { stopped = true; });
    stopped = false;
    show(progress.node, h('div', { class: 'sheet-actions' }, stop));
    let failure = null;
    await working(async () => {
      for (const [i, song] of list.entries()) {
        if (stopped) break;
        progress.at(i, list.length, `Searching YouTube, ${i + 1} of ${list.length}`);
        try { const ranked = rankVideos(song.track, await youtube('search', { title: song.track.title, artist: song.track.artist })); if (ranked[0]) await keepMatch(song, { ...ranked[0], candidates: ranked.slice(0, 6) }); } catch (error) { failure = error; break; }
      }
    });
    active = false;
    status = await youtube('status').catch(() => status);
    review(failure);
  }
  function unfinished(error) {
    const { name, done, total, uncertain } = status.unfinished;
    show(error && problem(error), h('p', {}, uncertain ? `YouTube never confirmed that it created “${name}”. Check your YouTube playlists. If it is there, delete it, then set this save aside to start again.` : `“${name}” has ${done} of ${total} songs. Continuing adds the rest to the same playlist, with no repeats.`),
      h('div', { class: 'sheet-actions' }, button('Set aside', async () => { try { await youtube('abandon'); begin(); } catch (e) { unfinished(e); } }), !uncertain && button('Continue saving', () => saveAll('resume'), { kind: 'primary' })));
  }
  async function saveAll(action, value) {
    active = true;
    meter = bar('Creating the playlist');
    show(meter.node);
    try { const result = await working(() => youtube(action, value)); active = false; done(result); } catch (error) { active = false; await begin(error); } finally { meter = null; }
  }
  function done(result) {
    playlist.sent = { ...playlist.sent, youtube: { url: result.url } }; save();
    show(h('p', {}, `Your playlist is on YouTube with ${plural(result.count, 'song')}.` + (result.unavailable ? ` ${plural(result.unavailable, 'video was', 'videos were')} no longer available.` : '')), h('div', { class: 'sheet-actions' }, button('Done', () => s.close()), button('Open on YouTube', () => { open(result.url, '_blank', 'noopener'); s.close(); }, { kind: 'primary' })));
  }
  /** Works with no sign-in and no daily allowance, once videos are matched. */
  function openList() {
    const ids = [...new Set(songs.filter((x) => x.match && x.use).map((x) => x.match.id))];
    if (!ids.length) return null;
    const parts = Array.from({ length: Math.ceil(ids.length / 50) }, (_, i) => ids.slice(i * 50, i * 50 + 50));
    return h('p', { class: 'hint' }, 'Or play without saving: ', parts.map((part, i) => [i ? ', ' : '', link(parts.length > 1 ? `songs ${i * 50 + 1} to ${i * 50 + part.length}` : 'open the matched videos as a temporary list', 'https://www.youtube.com/watch_videos?video_ids=' + part.join())]), '. YouTube does not promise that this link will always work.');
  }
}
