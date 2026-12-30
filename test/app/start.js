// Runs the desktop app tests in temporary profiles and removes those afterwards.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';

const electron = createRequire(import.meta.url)('electron');
/** One run of the program. `more` are spawnSync options. */
const start = (file, profile, args = [], more = {}) =>
  spawnSync(electron, [path.join(import.meta.dirname, file), '--user-data-dir=' + profile, ...args], { stdio: 'inherit', timeout: 180000, ...more });
function inProfile(task) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'playlist-studio-test-'));
  const passed = task(profile);
  try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch { console.warn('Left a temporary profile at ' + profile); }
  return passed;
}

/** `--only=<part of a name>`, as often as needed, runs the checks named so, and nothing else. */
const only = process.argv.filter((a) => a.startsWith('--only='));
const features = process.argv.includes('--closing-only') || inProfile((profile) => start('run.cjs', profile, only).status === 0);
/** Several runs on one profile. A run may end by being cut off, so its last line says whether it passed, not its exit code. */
const closing = only.length > 0 || inProfile((profile) => {
  let passed = true;
  for (let step = 1; ; step++) {
    const { stdout } = start('close.cjs', profile, ['--step=' + step], { stdio: ['ignore', 'pipe', 'inherit'], encoding: 'utf8', timeout: 40000 });
    if (/^That was all/m.test(stdout)) return passed;
    process.stdout.write(stdout);
    if (!/^ok/m.test(stdout)) passed = false;
    if (!/^(ok|FAIL)/m.test(stdout) || step > 50) { console.log('FAIL  closing, step ' + step + ' did not start'); return false; }
  }
});
process.exitCode = features && closing ? 0 : 1;
