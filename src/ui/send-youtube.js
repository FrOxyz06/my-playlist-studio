import { a as an, confidence, MONTH, pickVideo, scoreVideo, usable, versionNoted } from '../core/match.js';
import { button, field, h, icon, iconButton, link, plural, popover, segmented, sheet } from './kit.js';
import { againButtons, bar, changedThere, finished, goneThere, missingSongs, outcome, outside, overlap, problem } from './send-parts.js';
import { ask, changed, desktop, persist, state, working } from './state.js';
import { setupSteps, youtube } from './youtube-setup.js';

const watch = (id) => 'https://www.youtube.com/watch?v=' + id;
const searchPage = (track) => 'https://www.youtube.com/results?' + new URLSearchParams({ search_query: track.artist + ' ' + track.title });
const WHO = { private: 'Only you can see it.', unlisted: 'Anyone with the link can see it.', public: 'Everyone can see it.' };
const VERSIONS = { original: 'Only the original was found', cover: 'Only a cover was found' };

/** Matches of a playlist's songs: loading, refreshing and keeping them. */
function matching(playlist) {
  const songs = playlist.tracks.map((track) => ({ track, match: null, use: false }));
  const set = (song, match) => { song.match = match; song.use = usable(match); };
  async function keep(song, match) {
    set(song, { ...match, at: Date.now() });
    await ask('saveMatch', { artist: song.track.artist, title: song.track.title, match: song.match });
  }
  /** What was matched before. YouTube's details go after 30 days, so those videos are asked about again, 50 at a time. */
  async function load(connected) {
    const old = [];
    for (const song of songs) {
      if (song.match?.title) continue;
      const saved = await ask('match', { artist: song.track.artist, title: song.track.title });
      if (saved?.title && Date.now() - saved.at < MONTH) set(song, { ...saved, other: versionNoted(saved) });
      else if (saved) old.push([song, saved]);
    }
    let problem = null;
    for (let i = 0; i < old.length && connected; i += 50) {
      const part = old.slice(i, i + 50), videos = await youtube('videos',
        part.map(([, m]) => m.id)).catch((error) => { problem = error; return null; });
      if (!videos) break;
      for (const entry of part) {
        const video = videos.find((v) => v.id === entry[1].id);
        entry.checked = true; // a video that is gone leaves the song without one
        if (video) await keep(entry[0], { ...video, ...scoreVideo(entry[0].track, video), chosen: entry[1].chosen });
      }
    }
    // Being offline or out of allowance does not mean a video is gone.
    for (const entry of old) if (connected && !entry.checked) set(entry[0],
      { ...entry[1], title: '', notes: ['Could not be checked just now'] });
    return problem;
  }
  return { songs, keep, load, ready: () => songs.filter((x) => x.match && x.use),
    ids: () => [...new Set(songs.filter((x) => x.match && x.use).map((x) => x.match.id))] };
}

export function sendToYouTube(playlist, save) {
  let active = false, stopped = false, status = null, privacy = null, meter = null, cancelling = false;
  const body = h('div', { class: 'stack' });
  const s = sheet('Send to YouTube', body, { wide: true, busy: () => active,
    onClose: () => { stopped = true; off?.(); if (cancelling) youtube('cancel').catch(() => {}); } });
  const show = (...nodes) => body.replaceChildren(...nodes.flat(2).filter(Boolean));
  const off = desktop?.onYouTubeProgress(({ done, total }) => meter?.at(done, total, `Adding songs, ${done} of ${total}`));
  const { songs, keep, load, ready, ids } = matching(playlist);

  if (!desktop) return void show(h('p', {}, 'YouTube playlists need the Windows app, which keeps your Google sign-in encrypted on this computer.'));
  begin();

  async function begin(error) {
    try { status = await youtube('status', { mark: playlist.sent?.mark }); } catch (e) { error ??= e; }
    const late = await load(status?.connected).catch((e) => e);
    if (!s.dialog.isConnected) return;
    if (status?.connected) review(error || late); else setup(error);
  }

  function setup(error) {
    const { configured = false, project = null } = status || {};
    const go = button('Connect YouTube', async () => {
      go.disabled = true; go.lastChild.textContent = 'Finish in your browser'; cancelling = true;
      try { await youtube('connect'); cancelling = false; changed('accounts'); begin(); } catch (e) { cancelling = false;
        if (s.dialog.isConnected) setup(e); }
    }, { kind: error?.off ? 'plain' : 'primary', disabled: !configured });
    show(error && problem(error),
      h('p', {}, configured ? 'Almost there. This is only needed once.'
        : 'Free, once, and without payment details. YouTube only lets an app save playlists with a key, and this one is yours alone.'),
      setupSteps({ configured, project, off: !!error?.off, connect: go, onLoaded: () => begin(), onProblem: setup }), openList(),
        withoutSetup());
  }
  /** Plain links to YouTube need no key and no sign-in. */
  const withoutSetup = () => h('details', {}, h('summary', {}, 'Listen without setting anything up'), h('ul', { class: 'list' },
    playlist.tracks.map((t) => h('li', {}, h('span', {}, t.title + ' by ' + t.artist), link('Find on YouTube', searchPage(t))))));

  /** What the list holds now, in one sentence. */
  function summary(missing) {
    const count = ready().length, check = songs.filter((x) => x.use && !x.match.chosen && confidence(x.match.score) !== 'high').length,
      left = songs.filter((x) => x.match && !x.use).length;
    if (!count && missing.length === songs.length) return 'Each song needs a matching video. You can check every match before anything is saved.';
    const worth = check && (check === count ? (check > 1 ? ', all worth checking' : ', but worth checking')
      : ', ' + check + ' of them worth checking');
    return [plural(count, 'song is', 'songs are') + ' ready' + (worth || ''), left && left + ' left out', missing.length
      && missing.length + ' without a video'].filter(Boolean).join('. ') + '.';
  }
  function review(error) {
    if (status.unfinished) return unfinished(error);
    const missing = songs.filter((x) => !x.match), unsure = songs.filter((x) => x.match && !x.match.chosen
      && (x.match.other || confidence(x.match.score) !== 'high'));
    const order = [...unsure, ...missing, ...songs.filter((x) => x.match && !unsure.includes(x))], saved = status.saved;
    privacy ??= saved?.privacy || 'private';
    show(error && error.known !== 'saved' && problem(error), earlier(saved), h('p', {}, summary(missing)), searchNote(missing),
      h('ul', { class: 'matches' }, order.map(matchRow)), openList(), ready().length > 0 && saveForm(saved));
  }
  function earlier(saved) {
    const old = !saved && playlist.sent?.youtube?.url;
    if (saved) return h('p', {}, 'This playlist is already on YouTube as ', link('“' + saved.name + '”', saved.url), '.');
    return old && h('p', {}, 'You saved this playlist to YouTube ', link('before', old),
      '. That one cannot be changed from here, so saving makes a new one.');
  }
  function searchNote(missing) {
    const can = Math.min(missing.length, status.searchesLeft);
    return missing.length > 0 && h('div', { class: 'note' }, icon('search'),
      h('span', {}, status.searchesLeft ? `YouTube allows 100 searches a day. You have ${status.searchesLeft} left.`
        : 'Today’s 100 YouTube searches are used. They reset at midnight Pacific time.'),
      can > 0 && button('Find ' + plural(can, 'video'), () => findAll(missing.slice(0, can)),
        { kind: ready().length ? 'plain' : 'primary' }));
  }
  function saveForm(saved) {
    // A name given on YouTube is offered as it is there, unless the playlist was renamed here since.
    const offered = saved && playlist.name === saved.appName ? saved.name : playlist.name;
    const name = h('input', { type: 'text', value: offered, maxLength: 150 }), had = new Set(saved?.ids);
    const start = (mode) => () => saveAll('save', { name: name.value.trim() || offered, privacy, ids: ids(), mode });
    // Google's allowance is 10,000 points a day, and a song costs 50.
    const days = Math.ceil((ids().filter((id) => !had.has(id)).length + 2) / 200);
    return [h('div', { class: 'row' }, h('div', { class: 'grow' }, field('Name', name)),
      h('div', { class: 'field' }, h('span', { class: 'toggle-label' }, 'Who can see it'),
      segmented('privacy', 'Who can see it', [['private', 'Only you'], ['unlisted', 'Anyone with the link'], ['public', 'Everyone']], privacy,
        (v) => { privacy = v; }))),
    days > 1 && h('p', { class: 'hint' }, `YouTube allows about 198 new songs a day, so this takes ${days} days. Continue here each day; nothing is added twice.`),
    h('div', { class: 'sheet-actions in-view' }, h('span', { class: 'hint grow' }, 'Saving to ' + (status.channel || 'your channel') + '.'),
      saved ? againButtons({ share: overlap(saved.ids, ids()), update: start('update'),
      copy: start('new') })
      : button('Save ' + plural(ready().length, 'song') + ' to YouTube', start(null), { kind: 'primary' }))];
  }

  function matchRow(song) {
    const { track, match } = song, sure = match && (match.chosen || (!match.other && confidence(match.score) === 'high'));
    const label = !match ? 'No video yet' : match.chosen ? 'Your choice' : match.other ? VERSIONS[match.other]
      || `Only ${an(match.other)} version was found` : sure ? null : 'Check this';
    const notes = match && [label, ...(match.notes || []).filter((n) => !match.other || !/ version$|^Official audio$|^Artist channel$/.test(n)),
      match.channel].filter(Boolean).join(', ');
    return h('li', { class: 'match' + (match && !song.use ? ' out' : '') },
      h('div', {}, h('b', {}, track.title), h('small', {}, track.artist)),
      match ? h('div', {}, h('b', {}, match.title || 'Your saved video'), h('small', { class: sure ? '' : 'doubt' }, notes))
        : h('div', {}, h('small', {}, label)),
      h('div', { class: 'match-actions' },
        match && iconButton(song.use ? 'Leave out ' + track.title : 'Use this video', song.use ? 'check' : 'plus',
          async () => { if (song.use) song.use = false; else await keep(song, { ...match, chosen: true }); review(); },
            { 'aria-pressed': String(song.use) }),
        match && iconButton('Watch', 'open', () => outside(watch(match.id))),
        iconButton('Choose another video for ' + track.title, 'swap', (e) => choose(song, e.currentTarget))));
  }
  const detail = (v) => [v.other && (v.other === 'original' ? 'Original' : v.other[0].toUpperCase() + v.other.slice(1) + ' version'),
    v.channel].filter(Boolean).join(', ');
  const othersOf = (song) => (song.match?.candidates || []).filter((v) => v.id !== song.match.id);
  /** Pick from the other videos that were found, or paste a link. */
  function choose(song, anchor, after = null) {
    const paste = h('input', { type: 'url', placeholder: watch('') }), out = h('div', {});
    const use = async (video) => {
      panel.hidePopover();
      const match = { ...video, ...scoreVideo(song.track, video), candidates: song.match?.candidates, chosen: true };
      if (after) return after(match);
      await keep(song, match);
      status = await youtube('status', { mark: playlist.sent?.mark });
      review();
    };
    const pasted = async (e) => { e.preventDefault();
      try { await use(await youtube('lookup', paste.value)); } catch (error) { out.replaceChildren(problem(error)); } };
    const panel = popover(anchor, h('div', { class: 'swap' },
      othersOf(song).slice(0, 5).map((v) => h('button', { type: 'button', class: 'result', onClick: () => use(v) }, icon('song'),
        h('span', {}, h('b', {}, v.title), h('small', {}, detail(v))), h('span', {}))),
      h('form', { class: 'options', onSubmit: pasted },
        h('p', { class: 'hint' }, link('Find it on YouTube', searchPage(song.track)), ', then copy its link.'),
        field('Paste a YouTube link', paste), out,
        h('button', { class: 'button', type: 'submit' }, 'Use this link'))), { align: 'end', label: 'Choose a video' });
  }

  async function findAll(list) {
    active = true; stopped = false;
    const progress = bar('Searching YouTube');
    show(progress.node, h('div', { class: 'sheet-actions' }, button('Stop', () => { stopped = true; })));
    let failure = null;
    await working(async () => {
      for (const [i, song] of list.entries()) {
        if (stopped) break;
        progress.at(i, list.length, `Searching YouTube, ${i + 1} of ${list.length}`);
        try {
          const best = pickVideo(song.track, await youtube('search', { title: song.track.title, artist: song.track.artist }));
          if (best) await keep(song, best);
        } catch (error) { failure = error; break; }
      }
    });
    active = false;
    status = await youtube('status', { mark: playlist.sent?.mark }).catch(() => status);
    review(failure);
  }

  function unfinished(error) {
    const { name, done, total, uncertain, update } = status.unfinished;
    const text = uncertain ? `YouTube never confirmed that it created “${name}”. The app looks for it on your channel first, and only makes one if there is none.`
      : `“${name}” has ${done} of ${total} songs. Continuing ${update ? 'finishes the changes to' : 'adds the rest to'} the same playlist, with no repeats.`;
    show(error && (error.known !== 'uncertain' || error.url) && problem(error), error?.url && h('p', {}, link('Open that playlist', error.url)),
      !error?.url && h('p', {}, text),
      !uncertain && h('progress', { max: total, value: done, 'aria-label': 'Songs saved' }),
      h('p', { class: 'hint' }, uncertain ? 'If you stop, the app still looks for it the next time you save.'
        : 'If you stop, the playlist stays on YouTube as it is now. Saving again later goes on with it.'),
      h('div', { class: 'sheet-actions' }, button('Stop this save', stop), uncertain && button('Save as a new playlist', () => saveAll('resume', { mode: 'new' }), { kind: error?.url ? 'primary' : undefined }),
        button(uncertain ? 'Look again' : 'Continue saving', () => saveAll('resume', {}), { kind: error?.url ? undefined : 'primary' })));
  }
  const stop = async () => { try { await youtube('abandon'); begin(); } catch (e) { unfinished(e); } };
  async function saveAll(action, value) {
    active = true;
    meter = bar(action === 'save' ? 'Preparing the playlist' : 'Looking at the playlist');
    show(meter.node);
    try { const result = await working(() => request(action, value)); active = false; done(result); } catch (error) {
      active = false;
      const again = (theirs) => () => saveAll(action, { ...value, theirs, shown: error.shown, ...(action === 'save' ? { mode: 'update' } : {}) });
      const copy = () => saveAll('save', { name: playlist.name, privacy: privacy || 'private', ids: ids(), ...(action === 'save' ? value : {}), theirs: null, mode: 'new' });
      if (!s.dialog.isConnected) return;
      if (error.known === 'changed') show(changedThere('YouTube', error, { keep: again('keep'), replace: again('replace'),
        copy: action === 'save' ? copy : async () => { await youtube('abandon'); copy(); } }));
      else if (error.known === 'gone') show(goneThere(error, { look: again(null), copy: action === 'save' && copy }),
        action === 'resume' && h('div', { class: 'sheet-actions' }, button('Stop this save', stop)));
      else await begin(error);
    } finally { meter = null; }
  }
  /** The mark ties this playlist to the one on YouTube. It is stored first, so even a crash in between does not separate them. */
  async function request(action, value) {
    if (!playlist.sent?.mark) { playlist.sent = { ...playlist.sent, mark: crypto.randomUUID() }; await persist(playlist); }
    const result = await youtube(action, { ...value, mark: playlist.sent.mark });
    // An unfinished save that was continued here may belong to another playlist.
    const owner = [playlist, state.draft, ...state.playlists].find((p) => p?.sent?.mark && p.sent.mark === result.mark);
    if (owner) { owner.sent = { ...owner.sent, youtube: { url: result.url } }; await persist(owner); if (owner === playlist) save(); }
    // Only then can the songs on screen be compared with it: the playlist may have changed since an interrupted save began.
    return { ...result, own: owner === playlist && (action === 'save' || result.ids.join() === ids().join()) };
  }

  function done(result) {
    const refused = new Set(result.refused), left = result.own ? songs.filter((x) => !x.match || !x.use || refused.has(x.match.id)) : [],
      out = new Set(left);
    privacy = result.privacy || result.wantedPrivacy;
    const total = result.own ? songs.length : result.ids.length;
    const finish = () => finished({ ...outcome('YouTube', result, { have: result.own ? total - out.size - result.out.length : result.count, total,
      to: status.channel || 'your channel', who: WHO }), open: 'Open on YouTube', url: result.url, close: () => s.close() });
    const top = h('div', {}, finish());
    /** Add one more video to the playlist that was just saved, in the song's own place. */
    const add = (song, video) => working(async () => {
      const wanted = [...new Set(songs.filter((x) => x === song || !out.has(x)).map((x) => (x === song ? video.id : x.match.id)))];
      result = await request('save', { name: result.name, privacy, ids: wanted, mode: 'update' });
      if (result.refused.includes(video.id)) throw new Error('YouTube does not allow that video in a playlist. Choose another.');
      await keep(song, { ...video, candidates: song.match?.candidates, chosen: true });
      out.delete(song);
      top.replaceChildren(finish());
    });
    const byTrack = new Map(left.map((x) => [x.track, x]));
    const find = async (track) => {
      const song = byTrack.get(track), all = [song.match, ...othersOf(song)].filter((v) => v?.title && !refused.has(v.id));
      return all.slice(0, 3).map((v) => ({ title: v.title, detail: detail(v), take: () => add(song, v) }));
    };
    const other = (track, take) => h('div', { class: 'row' }, link('Find on YouTube', searchPage(track)),
      button('Paste a link', (e) => choose(byTrack.get(track), e.currentTarget,
        (v) => take({ title: v.title, take: () => add(byTrack.get(track), v) }))));
    show(top, missingSongs([...byTrack.keys()], { find, other }));
    body.querySelector('.sent .primary')?.focus();
  }

  /** Works with no sign-in and no daily allowance, once videos are matched. */
  function openList() {
    const all = ids();
    if (!all.length) return null;
    const parts = Array.from({ length: Math.ceil(all.length / 50) }, (_, i) => all.slice(i * 50, i * 50 + 50));
    return h('p', { class: 'hint' }, 'Or play without saving: ',
      parts.map((part, i) => [i ? ', ' : '', link(parts.length > 1 ? `songs ${i * 50 + 1} to ${i * 50 + part.length}`
      : 'open the matched videos as a temporary list', 'https://www.youtube.com/watch_videos?video_ids=' + part.join())]),
      '. YouTube does not promise that this link will always work.');
  }
}
