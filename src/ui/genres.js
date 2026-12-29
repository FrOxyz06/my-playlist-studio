import { button, download, fill, h, pickFile, plural, toast } from './kit.js';
import { ask, online, setSummary, state } from './state.js';
import { startWith } from './make.js';
import { askOnline, enrich } from './app.js';

const PAGE = 60;

/** Every artist with the genres in use. What is typed here always wins over what was looked up. */
export async function renderGenres(main, go) {
  const top = h('div', { class: 'genre-tags' }), list = h('ul', { class: 'genres' }), foot = h('div', {}), count = h('span', { class: 'hint figures', role: 'status' });
  const filter = h('input', { type: 'search', placeholder: 'Find an artist or genre', 'aria-label': 'Find an artist or genre', autocomplete: 'off', onInput: () => { shown = PAGE; draw(); } });
  const bare = h('input', { type: 'checkbox', onChange: () => { shown = PAGE; draw(); } });
  fill(main, h('div', { class: 'page' },
    h('div', { class: 'page-head' }, h('h1', {}, 'Your genres'), h('div', { class: 'row' }, button('Import', load, { glyph: 'upload' }), button('Export', save, { glyph: 'file' }))),
    h('p', { class: 'hint lead' }, 'Choose a genre to make a playlist from it. Type your own beside an artist, separated by commas; yours always win over the ones looked up.'),
    top, h('div', { class: 'list-tools' }, filter, h('label', { class: 'check-label' }, bare, 'Only artists without a genre'), count), list, foot));
  let artists = await ask('artists'), shown = PAGE, looking = false;
  tags(); draw();

  /** Fill in what is missing now, instead of at the next start. */
  async function find() {
    looking = true; tags();
    await enrich();
    looking = false;
    if (!list.isConnected) return;
    artists = await ask('artists'); tags(); draw();
    if (!state.summary.genres.length) toast('No genres were found. You can type your own.');
  }
  function tags() { fill(top, looking ? h('p', { class: 'hint', role: 'status' }, 'Looking up genres. This can take a minute.') : !state.summary.genres.length && artists.length && !state.summary.sample && h('div', { class: 'row' }, button('Look up genres', () => (online.on() ? find() : askOnline(find)), { kind: 'primary', glyph: 'search' }), h('span', { class: 'hint' }, 'Or type your own below.')), state.summary.genres.map((name) => h('button', { type: 'button', class: 'button', onClick: () => startWith({ seeds: [{ type: 'genre', name }] }, go) }, name))); }
  function draw() {
    const query = filter.value.trim().toLowerCase(), found = artists.filter((a) => (!bare.checked || !a.genres.length) && (!query || a.name.toLowerCase().includes(query) || a.genres.some((g) => g.toLowerCase().includes(query))));
    count.textContent = plural(found.length, 'artist');
    fill(list, found.slice(0, shown).map(row));
    fill(foot, found.length > shown && button('Show more', () => { shown += PAGE; draw(); }, { kind: 'quiet' }), !found.length && h('p', { class: 'hint' }, artists.length ? 'No artist matches this.' : 'Your artists appear here after you import your history.'));
  }
  function row(artist) {
    const input = h('input', { type: 'text', value: artist.genres.join(', '), placeholder: 'Add genres', maxLength: 200, autocomplete: 'off', spellcheck: false, 'aria-label': 'Genres for ' + artist.name, onKeydown: (e) => { if (e.key === 'Enter') input.blur(); },
      onChange: async () => {
        const typed = [...new Set(input.value.split(',').map((g) => g.trim().toLowerCase()).filter(Boolean))].slice(0, 8);
        setSummary(await ask('setGenres', { artist: artist.name, list: typed }));
        artists = await ask('artists');
        const now = artists.find((a) => a.key === artist.key)?.genres || [];
        artist.genres = now; input.value = now.join(', ');
        tags();
      } });
    return h('li', {}, h('div', {}, h('b', {}, artist.name), h('small', { class: 'figures' }, plural(artist.plays, 'play'))), input);
  }
  async function save() { try { download('My genres', '.json', await ask('exportGenres'), 'application/json'); } catch (error) { toast(error.message); } }
  async function load() {
    const [file] = await pickFile('.json');
    if (!file) return;
    try { const result = await ask('importGenres', { text: await file.text() }); setSummary(result); artists = await ask('artists'); tags(); draw(); toast('Added genres for ' + plural(result.read, 'artist') + '.'); } catch (error) { toast(error.message); }
  }
}
