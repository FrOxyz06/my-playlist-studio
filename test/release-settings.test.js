import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';

const yaml = createRequire(import.meta.url)('js-yaml');
const dir = new URL('../.github/workflows/', import.meta.url);
const flows = Object.fromEntries(readdirSync(dir).map((f) => [f, yaml.load(readFileSync(new URL(f, dir), 'utf8'))]));
const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

test('every GitHub action is pinned to an exact commit', () => {
  for (const [file, flow] of Object.entries(flows)) {
    for (const step of Object.values(flow.jobs).flatMap((j) => j.steps)) {
      if (step.uses) assert.match(step.uses, /^[\w-]+\/[\w-]+@[0-9a-f]{40}$/, file);
    }
  }
});

test('a job that runs package code cannot write to the repository', () => {
  for (const [file, flow] of Object.entries(flows)) {
    for (const [name, job] of Object.entries(flow.jobs)) {
      const access = job.permissions ?? flow.permissions;
      assert.ok(access && typeof access === 'object', `${file} ${name} states its access`);
      const runsPackages = job.steps.some((s) => /\bnp[mx]\b/.test(s.run ?? ''));
      if (runsPackages) assert.deepEqual(Object.values(access).filter((v) => v !== 'read'), [], `${file} ${name}`);
    }
  }
});

test('the packaged app refuses changed code and script switches', () => {
  assert.deepEqual(pkg.build.electronFuses, {
    runAsNode: false,
    enableCookieEncryption: true,
    enableNodeOptionsEnvironmentVariable: false,
    enableNodeCliInspectArguments: false,
    enableEmbeddedAsarIntegrityValidation: true,
    onlyLoadAppFromAsar: true,
    grantFileProtocolExtraPrivileges: false,
  });
  assert.notEqual(pkg.build.win.signAndEditExecutable, false, 'this setting would drop the code checksum');
});
