import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readlinkSync, realpathSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const recovery = fileURLToPath(new URL('../scripts/deploy-pm2-recovery.mjs', import.meta.url));

function fixture(t) {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'deploy-pm2-recovery-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const releases = join(root, 'releases');
  const pm2 = join(root, 'pm2');
  const app = join(root, 'blizhniy');
  const dump = join(pm2, 'dump.pm2');
  const backup = join(pm2, 'dump.pm2.bak');
  mkdirSync(pm2, { mode: 0o700 });

  function makeRelease(timestamp, sha) {
    const path = join(releases, timestamp + '-' + sha.slice(0, 12));
    mkdirSync(join(path, '.next'), { recursive: true, mode: 0o700 });
    writeFileSync(join(path, '.next', 'BUILD_ID'), sha + '\n', { mode: 0o600 });
    writeFileSync(join(path, 'ecosystem.config.cjs'), 'module.exports = {};\n');
    writeFileSync(join(path, 'server.js'), '// synthetic entry point\n', { mode: 0o600 });
    return path;
  }
  const previous = makeRelease('20261128230000', 'a5de88a56ed7370d754c5c6f36a1264840d7e4f3');
  const candidate = makeRelease('20261128233000', '41962844200cc003e055c1d88160622d4e49b7f4');
  const other = makeRelease('20261129000000', 'b'.repeat(40));
  const web = path => ({ name: 'blizhniy', pm_cwd: path, pm_exec_path: join(path, 'server.js') });
  const worker = {
    name: 'synthetic-worker',
    pm_cwd: join(root, 'worker'),
    pm_exec_path: join(root, 'worker', 'index.js'),
    restart_time: 1,
  };
  const readDump = path => JSON.parse(readFileSync(path, 'utf8'));
  function activate(path, unrelated = worker) {
    unlinkSync(app);
    symlinkSync(path, app);
    for (const file of [dump, backup]) {
      writeFileSync(file, JSON.stringify([web(path), unrelated]), { mode: 0o600 });
    }
  }
  function command(action, path, { succeeds = true } = {}) {
    const result = spawnSync(process.execPath, [recovery, action, ...(path ? [path] : [])], {
      env: { APP_DIR: app, RELEASES_DIR: releases, PM2_HOME: pm2, APP_NAME: 'blizhniy' },
      encoding: 'utf8',
      timeout: 5_000,
    });
    assert.ifError(result.error);
    assert.equal(result.signal, null);
    if (succeeds) assert.equal(result.status, 0, result.stderr);
    else assert.notEqual(result.status, 0);
  }
  function assertBoot(path, unrelated = worker) {
    assert.equal(readlinkSync(app), path);
    for (const file of [dump, backup]) {
      assert.deepEqual(readDump(file).sort((left, right) => left.name.localeCompare(right.name)), [web(path), unrelated]);
    }
  }

  symlinkSync(previous, app);
  activate(previous);
  return { app, dump, backup, previous, candidate, other, worker, activate, command, assertBoot };
}

test('an interrupted deployment restores the previous symlink and saved PM2 process', t => {
  const { candidate, previous, worker, activate, command, assertBoot } = fixture(t);
  command('prepare', candidate);
  const updatedWorker = { ...worker, restart_time: 2 };
  activate(candidate, updatedWorker);

  command('recover');
  assertBoot(previous, updatedWorker);
  command('recover');
  assertBoot(previous, updatedWorker);
});

test('recovery before activation leaves the previous release in place and allows a new attempt', t => {
  const { previous, candidate, command, assertBoot } = fixture(t);
  command('prepare', candidate);
  command('recover');
  assertBoot(previous);

  command('prepare', candidate);
  command('cancel', candidate);
});

test('a confirmed release remains selected after boot recovery', t => {
  const { candidate, activate, command, assertBoot } = fixture(t);
  command('prepare', candidate);
  activate(candidate);
  command('confirm', candidate);

  command('recover');
  assertBoot(candidate);
});

test('normal rollback cancels pending recovery before another release is attempted', t => {
  const { previous, candidate, other, activate, command, assertBoot } = fixture(t);
  command('prepare', candidate);
  activate(candidate);
  activate(previous);
  command('cancel', candidate);
  command('prepare', other);
  activate(other);
  command('confirm', other);

  command('recover');
  assertBoot(other);
});

test('an active record cannot be overwritten or confirmed for the wrong saved release', t => {
  const { app, candidate, previous, command, assertBoot } = fixture(t);
  command('prepare', candidate);
  command('prepare', candidate, { succeeds: false });
  assertBoot(previous);

  unlinkSync(app);
  symlinkSync(candidate, app);
  command('confirm', candidate, { succeeds: false });
  command('recover');
  assertBoot(previous);
});

test('recovery refuses to overwrite an unrelated active release and keeps the record', t => {
  const { other, candidate, previous, activate, command, assertBoot } = fixture(t);
  command('prepare', candidate);
  activate(other);

  command('recover', undefined, { succeeds: false });
  assertBoot(other);
  activate(candidate);
  command('recover');
  assertBoot(previous);
});

test('recovery restores a corrupt primary dump using the backup and prior web process', t => {
  const { dump, candidate, previous, worker, activate, command, assertBoot } = fixture(t);
  command('prepare', candidate);
  const updatedWorker = { ...worker, restart_time: 2 };
  activate(candidate, updatedWorker);
  writeFileSync(dump, '[');

  command('recover');
  assertBoot(previous, updatedWorker);
});

test('recovery refuses to replace a saved web process from an unrelated release', t => {
  const { app, candidate, other, previous, activate, command, assertBoot } = fixture(t);
  command('prepare', candidate);
  activate(other);
  unlinkSync(app);
  symlinkSync(candidate, app);

  command('recover', undefined, { succeeds: false });
  assert.equal(readlinkSync(app), candidate);
  activate(candidate);
  command('recover');
  assertBoot(previous);
});
