import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';

const collector = resolve('scripts/collect-changed-shell-coverage.mjs');
const source = 'scripts/example.sh';
const suite = 'scripts/test-example.sh';
const program = [
  '#!/usr/bin/env bash',
  'set -euo pipefail',
  'probe() {',
  '  if [[ "${SELECT:-yes}" == yes ]]; then',
  "    printf '%s\\n' 'synthetic-private-marker' >/dev/null",
  '  else',
  '    : branch-not-executed',
  '  fi',
  '}',
  'probe',
  '',
].join('\n');

function setup(t, tests) {
  const cwd = mkdtempSync(join(tmpdir(), 'blizhniy-shell-coverage-'));
  t.after(() => rmSync(cwd, { force: true, recursive: true }));
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
  const write = (file, contents) => {
    const path = join(cwd, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, contents);
  };
  git('init', '-q');
  git('config', 'user.email', 'test@example.invalid');
  git('config', 'user.name', 'Coverage Fixture');
  git('commit', '-qm', 'base', '--allow-empty');
  const base = git('rev-parse', 'HEAD');
  write(source, program);
  write(suite, tests);
  git('add', '.');
  git('commit', '-qm', 'source');
  const run = () => spawnSync(process.execPath, [collector, base, suite], { cwd, encoding: 'utf8', timeout: 15000 });
  return { run, head: git('rev-parse', 'HEAD') };
}

test('Bash covers an executed branch from an exact copied script and hides values', t => {
  const { run, head } = setup(t, [
    'set -euo pipefail',
    'mkdir replica',
    'cp scripts/example.sh "replica/example.sh"',
    'bash ./replica/example.sh',
    'sed -i "s/== yes/== no/" replica/example.sh',
    'bash ./replica/example.sh',
  ].join('\n'));
  const result = run();
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.head, head);
  const [file] = report.files;
  assert.equal(file.path, source);
  assert.ok(file.covered.includes(5));
  assert.ok(!file.covered.includes(7));
  assert.doesNotMatch(result.stdout + result.stderr, /synthetic-private-marker/);
});

test('Bash emits no report after a failing suite or a changed tracked target', t => {
  for (const [command, diagnostic] of [
    ['bash scripts/example.sh\nexit 7\n', /Bash coverage test failed/],
    ['bash scripts/example.sh\nprintf "\\n" >> scripts/example.sh\n', /unchanged committed checkout/],
  ]) {
    const { run } = setup(t, command);
    const result = run();
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, diagnostic);
    assert.equal(result.stdout, '');
  }
});
