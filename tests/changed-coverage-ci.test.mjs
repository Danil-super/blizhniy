import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';

const runner = resolve('scripts/run-changed-coverage.mjs');
const plan = 'tests/coverage-plan.json';
const cases = {
  'scripts/test-command.sh': 'bash scripts/command.sh\n',
  'tests/sample.test.mjs': [
    "import { test } from 'node:test';",
    "import assert from 'node:assert/strict';",
    "import { example } from '../src/tested.mjs';",
    "test('example', () => assert.equal(example(), 7));",
  ].join('\n'),
  'tests/test_sample.py': [
    'import unittest',
    'from src.verifier import example',
    'class Example(unittest.TestCase):',
    '    def test_example(self):',
    '        self.assertEqual(example(), 11)',
  ].join('\n'),
};
const producers = [
  ['node', 'tests/sample.test.mjs'],
  ['python', 'tests/test_sample.py'],
  ['shell', 'scripts/test-command.sh'],
];
const programs = {
  'scripts/command.sh': ': measured-command\n',
  'src/tested.mjs': 'export function example() { return 7; }\n',
  'src/verifier.py': 'def example():\n    return 11\n',
};

function setup(t, files, steps = producers) {
  const cwd = mkdtempSync(join(tmpdir(), 'blizhniy-coverage-plan-'));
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
  write('package.json', '{"type":"module"}');
  git('add', '.');
  git('commit', '-qm', 'base');
  const base = git('rev-parse', 'HEAD');
  for (const [file, contents] of Object.entries({ ...cases, ...files })) write(file, contents);
  write(plan, JSON.stringify({ version: 1, steps }));
  git('add', '.');
  git('commit', '-qm', 'change');
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const run = (...plans) => spawnSync(process.execPath, [runner, base, plan, ...plans], { cwd, env, encoding: 'utf8', timeout: 20000 });
  return { run, write, git, head: git('rev-parse', 'HEAD') };
}

test('the CI command obtains fresh Node, Python and Bash reports for the same checkout', t => {
  const { run, head } = setup(t, programs);
  const result = run();
  assert.equal(result.status, 0, result.stderr);
  const verdict = JSON.parse(result.stdout);
  assert.equal(verdict.head, head);
  assert.equal(verdict.passed, true);
  assert.deepEqual(verdict.files.map(file => file.path), Object.keys(programs));
});

test('the CI command fails for unmeasured SQL and publishes a failing verdict', t => {
  const source = 'database/unmeasured.sql';
  const { run } = setup(t, { ...programs, [source]: 'select 1;\n' });
  const result = run();
  assert.equal(result.status, 1, result.stderr);
  const verdict = JSON.parse(result.stdout);
  assert.equal(verdict.passed, false);
  assert.deepEqual(verdict.missingFiles, [source]);
});

test('the CI command rejects invalid or changed plans before executing producers', t => {
  const unknown = setup(t, programs, [['unknown']]).run();
  assert.equal(unknown.status, 2, unknown.stderr);
  assert.match(unknown.stderr, /Invalid coverage step/);
  assert.equal(unknown.stdout, '');
  const { run, write } = setup(t, programs);
  write(plan, JSON.stringify({ version: 1, steps: [] }));
  const dirty = run();
  assert.equal(dirty.status, 2, dirty.stderr);
  assert.match(dirty.stderr, /unchanged committed checkout/);
  assert.equal(dirty.stdout, '');
});

test('source-free changes still return a normal passing verdict without running producers', t => {
  const { run } = setup(t, { 'docs/check.md': '# Fixture' });
  const result = run();
  assert.equal(result.status, 0, result.stderr);
  const verdict = JSON.parse(result.stdout);
  assert.equal(verdict.passed, true);
  assert.equal(verdict.executable, 0);
});

test('the CI plan checks SQL evidence for its exact commit', t => {
  const path = 'database/executed.sql';
  const sql = 'select 7;\n';
  const { run, head, write } = setup(t, { [path]: sql }, [['sql', 'postgres-evidence.json']]);
  write('postgres-evidence.json', JSON.stringify({
    version: 1, head, files: [{
      path, sha256: createHash('sha256').update(sql).digest('hex'),
      completed: [{ message: 'duration: 0.1 ms  statement: select 7;', error_severity: 'LOG', backend_type: 'client backend' }],
      routines: [],
    }],
  }));
  const outcome = run();
  assert.equal(outcome.status, 0, outcome.stderr);
  assert.deepEqual(JSON.parse(outcome.stdout).files[0].covered, [1]);
});

test('the CI command verifies and combines committed plans before running producers', t => {
  const { run, write, git } = setup(t, programs, producers.slice(0, 1));
  const extra = 'tests/extra-coverage-plan.json';
  write(extra, JSON.stringify({ version: 1, steps: producers.slice(1) }));
  git('add', extra);
  git('commit', '-qm', 'complete plan');
  const result = run(extra);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout).files.map(file => file.path), Object.keys(programs));
  write(extra, '{"version":1,"steps":[]}');
  const dirty = run(extra);
  assert.equal(dirty.status, 2, dirty.stderr);
  assert.match(dirty.stderr, /unchanged committed checkout/);
  assert.equal(dirty.stdout, '');
});
