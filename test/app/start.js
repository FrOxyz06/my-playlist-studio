// Runs the desktop app test in a temporary profile and removes the profile afterwards.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'playlist-studio-test-'));
const { status } = spawnSync(createRequire(import.meta.url)('electron'), [path.join(import.meta.dirname, 'run.cjs'), '--user-data-dir=' + profile], { stdio: 'inherit', timeout: 180000 });
try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch { console.warn('Left a temporary profile at ' + profile); }
process.exitCode = status ?? 1;
