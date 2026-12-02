import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';

const collector = resolve('scripts/collect-changed-python-coverage.mjs');
const source = 'src/example.py';
const suite = 'scripts/test_example.py';
const logic = 'def label(value):\n    if value:\n        return "yes"\n    return "no"\n';
const direct = [
  'import unittest',
  'from src.example import label',
  'class Example(unittest.TestCase):',
  '    def test_label(self):',
  '        self.assertEqual(label(True), "yes")',
  '',
].join('\n');

function collect(t, sourceTest, dirty = false) {
  const root = mkdtempSync(join(tmpdir(), 'blizhniy-python-coverage-'));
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
  write('README.md', '# Test fixture\n');
  git('add', '.');
  git('commit', '-qm', 'base');
  const base = git('rev-parse', 'HEAD');
  write(source, logic);
  write(suite, sourceTest);
  git('add', '.');
  git('commit', '-qm', 'change');
  if (dirty) write(source, logic.replace('"yes"', '"different"'));
  return { ...spawnSync(process.execPath, [collector, base, suite], {
    cwd: root, encoding: 'utf8', timeout: 15000,
  }), head: git('rev-parse', 'HEAD') };
}

test('Python produces an exact-source report with executed and zero-count lines', t => {
  const result = collect(t, direct);
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.version, 1);
  assert.equal(report.head, result.head);
  assert.equal(report.tests, 1);
  assert.deepEqual(report.files, [{
    path: source, sha256: createHash('sha256').update(logic).digest('hex'),
    covered: [1, 2, 3], uncovered: [4], nonExecutable: [],
  }]);
});

test('Python rejects coverage attribution for different code using the original filename', t => {
  const spoof = [
    'import unittest',
    'from pathlib import Path',
    'class Example(unittest.TestCase):',
    '    def test_spoof(self):',
    '        scope = {}',
    '        exec(compile("result = 2+3", str(Path("src/example.py").resolve()), "exec"), scope)',
    '        self.assertEqual(scope["result"], 5)',
  ].join('\n');
  const result = collect(t, spoof);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout).files, []);
});

test('Python coverage records code executed by a test thread', t => {
  const threaded = direct.replace(
    '        self.assertEqual(label(True), "yes")',
    [
      '        from threading import Thread',
      '        items = []',
      '        thread = Thread(target=lambda: items.append(label(False)))',
      '        thread.start()',
      '        thread.join()',
      '        self.assertEqual(items, ["no"])',
    ].join('\n'),
  );
  const result = collect(t, threaded);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout).files[0].covered, [1, 2, 4]);
});

test('Python publishes no report for failed or skipped tests or changed tracked bytes', t => {
  for (const [suiteText, dirty] of [
    [direct.replace('"yes"', '"wrong"'), false],
    [direct.replace('    def test_label', '    @unittest.skip("fixture")\n    def test_label'), false],
    [direct, true],
  ]) {
    const result = collect(t, suiteText, dirty);
    assert.ok(result.status > 0, result.stderr);
    assert.equal(result.stdout, '');
  }
});

test('Python checks locations inside nested code as well as instruction bytes', t => {
  const alternate = JSON.stringify(logic.replace('if value:', 'if    value:'));
  const disguised = [
    'import unittest',
    'from pathlib import Path',
    'class Example(unittest.TestCase):',
    '    def test_locations(self):',
    '        scope = {}',
    `        exec(compile(${alternate}, str(Path("src/example.py").resolve()), "exec"), scope)`,
    '        self.assertEqual(scope["label"](True), "yes")',
  ].join('\n');
  const result = collect(t, disguised);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout).files, []);
});

test('Python probe rejects tampering and filters trace events at the code boundary', () => {
  const result = spawnSync('python3', ['-I', '-B', '-m', 'unittest', 'discover', '-s', 'tests', '-p', 'test_coverage_probe.py'], {
    encoding: 'utf8', timeout: 10000,
  });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stderr, /Ran 5 tests/);
});

test('Python collector rejects duplicate suite paths before launching unittest', () => {
  const result = spawnSync(process.execPath, [collector, 'fixture', suite, suite], {encoding: 'utf8'});
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /committed Python unittest files/);
  assert.equal(result.stdout, '');
});
