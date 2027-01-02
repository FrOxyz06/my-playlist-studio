'use strict';
// Proves the built app's protections on the real program, in a temporary profile:
//   npm run test:packaged            (after npm run dist:win)
//   npm run test:packaged -- "C:/path/to/win-unpacked"
// Close Playlist Studio first, because both use port 8791.
const { execFileSync, spawn } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const folder = path.resolve(process.argv[2] || path.join(__dirname, '../../dist/win-unpacked'));
const exe = path.join(folder, 'Playlist Studio.exe'), asar = path.join(folder, 'resources/app.asar');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms)), reached = (url) => fetch(url).then((r) => r.ok, () => false);
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'playlist-studio-packaged-'));
const marker = path.join(profile, 'script-ran'), probe = path.join(profile, 'probe.js');

/** Start the app, note whether it came up, and stop exactly the process that was started. */
async function start({ args = [], env = {}, during = async () => null } = {}) {
  const app = spawn(exe, ['--user-data-dir=' + profile, ...args], { stdio: 'ignore', env: { ...process.env, ...env } });
  let ended = false, up = false;
  app.on('exit', () => { ended = true; });
  for (let i = 0; i < 40 && !up && !ended; i++) { await sleep(250); up = await reached('http://127.0.0.1:8791/'); }
  const extra = await during();
  if (!ended) try { execFileSync('taskkill', ['/PID', String(app.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { /* it closed by itself */ }
  await sleep(500);
  return { up, extra };
}

(async () => {
  if (!fs.existsSync(exe)) throw new Error('Not found: ' + exe + '. Run npm run dist:win first.');
  if (await reached('http://127.0.0.1:8791/')) throw new Error('Port 8791 is in use. Close Playlist Studio first.');
  const results = [], check = (name, ok) => { results.push(ok); console.log((ok ? 'ok    ' : 'FAIL  ') + name); };
  fs.writeFileSync(probe, `require('node:fs').writeFileSync(${JSON.stringify(marker)}, 'x')`);

  const first = await start({ during: () => fetch('http://127.0.0.1:8791/api/lastfm').then((r) => r.status, () => 0) });
  check('it starts', first.up);
  check('other programs cannot use its local service', first.extra === 403);
  const inspected = await start({ args: ['--inspect=9339'], during: () => reached('http://127.0.0.1:9339/json') });
  check('a debugger cannot be attached from the command line', inspected.up && !inspected.extra);
  await start({ args: [probe], env: { ELECTRON_RUN_AS_NODE: '1' } });
  await start({ env: { NODE_OPTIONS: '--require ' + probe.replaceAll('\\', '/') } });
  check('it cannot be used to run other scripts', !fs.existsSync(marker));

  const original = fs.readFileSync(asar), changed = Buffer.from(original), at = changed.indexOf('setupUpdates');
  if (at < 0) throw new Error('The word this test changes is no longer in the app. Pick another one.');
  changed[at] ^= 1;
  try { fs.writeFileSync(asar, changed); check('it refuses to run when its code was changed', !(await start()).up); } finally { fs.writeFileSync(asar, original); }
  check('it starts again once its code is restored', (await start()).up);
  process.exitCode = results.every(Boolean) ? 0 : 1;
})().catch((error) => { console.error(error.message); process.exitCode = 1; })
  .finally(() => fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
