import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';

const collector = resolve('scripts/collect-changed-node-coverage.mjs');
const source = 'src/example.ts';
const suite = 'tests/example.test.mjs';
const logic = [
  'export function label(value: boolean) {',
  '  if (value) return "yes";',
  '  return "no";',
  '}',
  '',
].join('\n');
const imports = "import test from 'node:test';\nimport assert from 'node:assert/strict';\n";
const direct = imports + "import { label } from '../src/example.ts';\ntest('direct import', () => assert.equal(label(true), 'yes'));\n";

function collect(t, sourceTest, dirty = false) {
  const root = mkdtempSync(join(tmpdir(), 'blizhniy-node-coverage-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
  const write = (file, contents) => {
    const path = join(root, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, contents);
  };
  git('init', '-q');
  git('config', 'user.email', 'test@example.invalid');
  git('config', 'user.name', 'Coverage Fixture');
  write('package.json', '{"type":"module"}');
  git('add', '.');
  git('commit', '-qm', 'base');
  const base = git('rev-parse', 'HEAD');
  write(source, logic);
  write(suite, sourceTest);
  git('add', '.');
  git('commit', '-qm', 'changed source');
  if (dirty) write(source, logic.replace('"yes"', '"dirty"'));
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const output = spawnSync(process.execPath, [collector, base, suite], { cwd: root, encoding: 'utf8', env, timeout: 15000 });
  return { ...output, head: git('rev-parse', 'HEAD') };
}

test('direct TypeScript execution yields verified hit and zero-count lines', t => {
  const output = collect(t, direct);
  assert.equal(output.status, 0, output.stderr);
  const report = JSON.parse(output.stdout);
  assert.equal(report.version, 1);
  assert.equal(report.head, output.head);
  const [file] = report.files;
  assert.equal(file.path, source);
  assert.equal(file.sha256, createHash('sha256').update(logic).digest('hex'));
  assert.ok(file.covered.includes(2));
  assert.ok(file.uncovered.includes(3));
});

test('different JavaScript with the same VM script URL earns no source coverage', t => {
  const vm = imports + [
    "import { runInThisContext } from 'node:vm';",
    "import { pathToFileURL } from 'node:url';",
    "import { resolve } from 'node:path';",
    "test('different code runs', () => assert.equal(runInThisContext('3+4', { filename: pathToFileURL(resolve('src/example.ts')).href }), 7));",
  ].join('\n');
  const output = collect(t, vm);
  assert.equal(output.status, 0, output.stderr);
  assert.deepEqual(JSON.parse(output.stdout).files, []);
});

test('failed or skipped tests and a dirty tracked tree produce no report', t => {
  for (const [suiteText, dirty] of [
    [direct.replace("'yes'", "'wrong'"), false],
    [direct.replace("test('direct", "test.skip('direct"), false],
    [direct, true],
  ]) {
    const output = collect(t, suiteText, dirty);
    assert.ok(output.status > 0, output.stderr);
    assert.equal(output.stdout, '');
  }
});

test('coverage follows a Node command started by a test', t => {
  const script = imports + [
    "import { spawnSync } from 'node:child_process';",
    "test('command succeeds', () => {",
    "  const script = \"import('./src/example.ts').then(module => console.log(module.label(false)))\";",
    "  const child = spawnSync(process.execPath, ['--experimental-strip-types', '-e', script], { encoding: 'utf8' });",
    "  assert.equal(child.status, 0, child.stderr);",
    "  assert.equal(child.stdout.trim(), 'no');",
    "});",
  ].join('\n');
  const output = collect(t, script);
  assert.equal(output.status, 0, output.stderr);
  const [file] = JSON.parse(output.stdout).files;
  assert.ok(file?.covered.includes(3));
});
