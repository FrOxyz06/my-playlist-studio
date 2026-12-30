import { createRequire } from 'node:module';
import { compose, randomFrom } from '../src/core/compose.js';
import { createEngine } from '../src/core/engine.js';
import { addPlays, emptyLibrary, parseRows } from '../src/core/history.js';

const Old = createRequire(import.meta.url)('./legacy-engine.cjs');

/** How long the work behind the window takes with 200,000 plays. */
export function speed() {
  const random = randomFrom(3), rows = [], start = Date.UTC(2017, 0, 1), N = 200000;
  let now = start;
  for (let i = 0; i < N; i++) {
    now += random() < 0.05 ? 6 * 3600000 * random() : 200000;
    const a = Math.floor(2500 * random() ** 2.4), t = Math.floor(14 * random() ** 1.5);
    rows.push({ ts: new Date(now).toISOString(), master_metadata_track_name: 'Song ' + t, master_metadata_album_artist_name: 'Artist ' + a,
      ms_played: random() < 0.2 ? 9000 : 180000 + t * 4000, skipped: false, shuffle: false, reason_start: 'trackdone',
      reason_end: 'trackdone', spotify_track_uri: null });
  }
  const time = (name, run) => { const t = performance.now(), value = run();
    console.log(name.padEnd(42), (performance.now() - t).toFixed(0).padStart(6), 'ms'); return value; };
  console.log(N.toLocaleString('en'), 'plays, extended format');
  const plays = time('parse', () => parseRows(rows)),
    { library: big } = time('merge and remove duplicates', () => addPlays(emptyLibrary(), plays));
  console.log(big.tracks.length.toLocaleString('en'), 'songs');
  const engine = time('learn (profile and song relationships)', () => createEngine(big));
  time('compose 25 favorites', () => compose(engine, {}));
  time('compose 100 from one song', () => compose(engine, { length: 100, seeds: [{ type: 'song', title: 'Song 1', artist: 'Artist 1' }] }));
  const bytes = big.song.byteLength + big.date.byteLength + big.ms.byteLength + big.flags.byteLength;
  console.log('play storage', (bytes / 1e6).toFixed(1), 'MB, as 1.x objects about',
    (JSON.stringify(Old.parse(rows)).length / 1e6).toFixed(0), 'MB of JSON');
}
