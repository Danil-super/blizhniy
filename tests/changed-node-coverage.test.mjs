import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';

const collector = resolve('scripts/collect-changed-node-coverage.mjs');
const source = 'src/example.ts';
const logic = [
  'export function label(value: boolean) {',
  '  if (value) return "yes";',
  '  return "no";',
  '}',
  '',
].join('\n');
const imports = "import test from 'node:test';\nimport assert from 'node:assert/strict';\n";
const direct = imports + "import { label } from '../src/example.ts';\ntest('direct import', () => assert.equal(label(true), 'yes'));\n";

function collect(t, sourceTest, dirty = false, original = logic, flags = []) {
  const suite = flags.includes('--command') ? 'scripts/example.mjs' : 'tests/example.test.mjs';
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
  write(source, original);
  write(suite, sourceTest);
  git('add', '.');
  git('commit', '-qm', 'changed source');
  if (dirty) write(source, logic.replace('"yes"', '"dirty"'));
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const output = spawnSync(process.execPath, [collector, base, ...flags, suite], { cwd: root, encoding: 'utf8', env, timeout: 15000 });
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

test('transformed TypeScript maps parameter properties to committed source positions', t => {
  const original = [
    'export class Label {',
    '  constructor(private value: boolean) {}',
    '  text() {',
    '    if (this.value) return "yes";',
    '    return "no";',
    '  }',
    '}',
    '',
  ].join('\n');
  const use = imports + [
    "import { Label } from '../src/example.ts';",
    "test('transform input', () => assert.equal(new Label(true).text(), 'yes'));",
  ].join('\n');
  const output = collect(t, use, false, original, ['--transform-types']);
  assert.equal(output.status, 0, output.stderr);
  const [file] = JSON.parse(output.stdout).files;
  assert.equal(file.sha256, createHash('sha256').update(original).digest('hex'));
  assert.ok(file.covered.includes(4));
  assert.ok(file.uncovered.includes(5));
});

test('a successful standalone command yields coverage without adding stdout to the report', t => {
  const output = collect(t, [
    "import { label } from '../src/example.ts';",
    "console.log(label(false));",
  ].join('\n'), false, logic, ['--command']);
  assert.equal(output.status, 0, output.stderr);
  assert.match(output.stderr, /no/);
  const report = JSON.parse(output.stdout);
  assert.equal(report.commands, 1);
  assert.ok(report.files.find(file => file.path === source)?.covered.includes(3));
});

test('literal array entries share only an actually executed initializer position', t => {
  const original = [
    'export const fixed = [',
    '  "alpha",',
    '  ["bravo",',
    '    "charlie"],',
    '];',
    'export function skipped(value: boolean) {',
    '  if (!value) return [];',
    '  return [',
    '    "unreached",',
    '  ];',
    '}',
    'export function interrupted() {',
    '  return [',
    '    (() => { throw Error("stop"); })(),',
    '    "after throw",',
    '  ];',
    '}',
    'export function afterCall(stop: () => void) {',
    '  stop();',
    '  const later = [',
    '    "not initialized",',
    '  ];',
    '  return later;',
    '}',
    '',
  ].join('\n');
  const use = imports + [
    "import { fixed, skipped, interrupted, afterCall } from '../src/example.ts';",
    "test('initializer execution', () => {",
    "  assert.deepEqual(fixed, ['alpha', ['bravo', 'charlie']]);",
    "  assert.deepEqual(skipped(false), []);",
    "  assert.throws(interrupted, /stop/);",
    "  assert.throws(() => afterCall(() => { throw Error('stop'); }), /stop/);",
    "});",
  ].join('\n');
  const output = collect(t, use, false, original);
  assert.equal(output.status, 0, output.stderr);
  const [file] = JSON.parse(output.stdout).files;
  assert.ok([2, 3, 4].every(line => file.covered.includes(line)));
  assert.ok([9, 15, 21].every(line => !file.covered.includes(line)));
});

test('mixed array entries require the following initializer to execute', t => {
  const original = [
    'const input = ["base"];',
    'const accepted = [',
    '  ...input,',
    '  ["mixed"],',
    '];',
    'export const seen = accepted.length;',
    'export function failed() {',
    '  const stop = { [Symbol.iterator]() { throw Error("stop"); } };',
    '  const rejected = [',
    '    ...stop,',
    '    "not observed",',
    '  ];',
    '  const after = rejected.length;',
    '  return after;',
    '}',
    '',
  ].join('\n');
  const use = imports + [
    "import { seen, failed } from '../src/example.ts';",
    "test('completed collection', () => {",
    "  assert.equal(seen, 2);",
    "  assert.throws(failed, /stop/);",
    "});",
  ].join('\n');
  const output = collect(t, use, false, original);
  assert.equal(output.status, 0, output.stderr);
  const [file] = JSON.parse(output.stdout).files;
  assert.ok([3, 4].every(line => file.covered.includes(line)), JSON.stringify(file));
  assert.ok([10, 11].every(line => !file.covered.includes(line)));
});

test('literal arguments require call completion, including calls with throwing getters', t => {
  const original = [
    'const receiver = { take(value: string) { return value; } };',
    'const read = receiver.take(',
    '  "observed",',
    ');',
    'export const seen = read;',
    'export function failed() {',
    '  const rejected = { get take() { throw Error("stop"); } };',
    '  const halted = rejected.take(',
    '    "not observed",',
    '  );',
    '  const after = halted;',
    '  return after;',
    '}',
    '',
  ].join('\n');
  const use = imports + [
    "import { seen, failed } from '../src/example.ts';",
    "test('reached call', () => {",
    "  assert.equal(seen, 'observed');",
    "  assert.throws(failed, /stop/);",
    "});",
  ].join('\n');
  const output = collect(t, use, false, original);
  assert.equal(output.status, 0, output.stderr);
  const [file] = JSON.parse(output.stdout).files;
  assert.ok(file.covered.includes(3), JSON.stringify(file));
  assert.ok(!file.covered.includes(9));
});

test('coverage refuses invalid test paths and standalone command failures', t => {
  const invalid = collect(t, direct, false, logic, ['tests/../scripts/example.mjs']);
  assert.equal(invalid.status, 1, invalid.stderr);
  assert.match(invalid.stderr, /committed test paths or a standalone script/);
  assert.equal(invalid.stdout, '');

  const untracked = collect(t, direct, false, logic, ['tests/uncommitted.test.mjs']);
  assert.equal(untracked.status, 1, untracked.stderr);
  assert.match(untracked.stderr, /Test differs from committed source/);
  assert.equal(untracked.stdout, '');

  const failed = collect(t, 'process.exitCode = 9;', false, logic, ['--command']);
  assert.equal(failed.status, 1, failed.stderr);
  assert.match(failed.stderr, /requires a successful command/);
  assert.equal(failed.stdout, '');
});

test('strip mode leaves files requiring TypeScript transformation without evidence', t => {
  const source = 'export class Label { constructor(public name: string) {} }';
  const output = collect(t, imports + "test('valid setup', () => assert.equal(2 + 3, 5));", false, source);
  assert.equal(output.status, 0, output.stderr);
  assert.deepEqual(JSON.parse(output.stdout).files, []);
});

test('static value imports require module evaluation after linking succeeds', t => {
  const valid = "import { basename } from 'node:path';\nexport const label: string = basename('/tmp/example');\n";
  const loaded = collect(t, imports + [
    "import { label } from '../src/example.ts';",
    "test('module linked', () => assert.equal(label, 'example'));",
  ].join('\n'), false, valid);
  assert.equal(loaded.status, 0, loaded.stderr);
  assert.ok(JSON.parse(loaded.stdout).files[0].covered.includes(1));

  const missing = valid.replace('node:path', './missing.ts');
  const failed = collect(t, imports +
    "test('module fails to link', () => assert.rejects(import('../src/example.ts'), { code: 'ERR_MODULE_NOT_FOUND' }));",
  false, missing);
  assert.equal(failed.status, 0, failed.stderr);
  assert.deepEqual(JSON.parse(failed.stdout).files, []);
});
