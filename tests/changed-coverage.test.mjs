import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';

const gate = resolve('scripts/check-changed-coverage.mjs');
const source = 'src/app/[slug]/route.ts';
const program = Array.from({ length: 10 }, (_, i) => `console.log(${i});\n`);
const digest = text => createHash('sha256').update(text).digest('hex');

function fixture(t, changes = { [source]: program.join('') }) {
  const root = mkdtempSync(join(tmpdir(), 'blizhniy-changed-coverage-'));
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
  write(source, program.slice(0, 5).join(''));
  git('add', '.');
  git('commit', '-qm', 'base');
  const base = git('rev-parse', 'HEAD');
  for (const [file, contents] of Object.entries(changes)) write(file, contents);
  git('add', '.');
  git('commit', '-qm', 'change');
  const head = git('rev-parse', 'HEAD');
  const row = (path, covered, nonExecutable = []) => ({
    path, sha256: digest(changes[path]), covered, uncovered: [], nonExecutable,
  });
  const report = (...files) => ({ version: 1, head, files });
  const check = (entries, from = base, executable = gate) => {
    const paths = entries.map((entry, index) => {
      const file = `coverage-${index}.json`;
      write(file, typeof entry === 'string' ? entry : JSON.stringify(entry));
      return file;
    });
    const output = spawnSync(process.execPath, [executable, from, ...paths], { cwd: root, encoding: 'utf8' });
    return { status: output.status, details: output.stdout && JSON.parse(output.stdout), stderr: output.stderr };
  };
  const fromSubdirectory = () => spawnSync(process.execPath, [gate, base], {
    cwd: join(root, 'src'), encoding: 'utf8',
  }).status;
  return { check, git, head, row, report, fromSubdirectory, root };
}

test('changed coverage uses the literal Git path and checks the exact 80% threshold', t => {
  const { check, row, report, head } = fixture(t);
  const passed = check([report(row(source, [1, 6, 7, 8, 9]))]);
  assert.equal(passed.status, 0);
  assert.equal(passed.details.covered, 4);
  assert.equal(passed.details.executable, 5);
  assert.deepEqual(passed.details.files[0].uncovered, [10]);
  const failed = check([report(row(source, [1, 2, 3, 4, 5, 6, 7, 8]))]);
  assert.equal(failed.status, 1);
  assert.equal(failed.details.covered, 3);
  assert.equal(check([report(row(source, [6, 7, 8, 9, 10]))], head).status, 2);
});

test('missing evidence blocks a green result even when the lower bound is 80%', t => {
  const python = 'scripts/check.py';
  const { check, row, report } = fixture(t, {
    [source]: program.join('') + 'console.log(10);\n', [python]: 'print("check")\n',
  });
  const native = report(row(source, [6, 7, 8, 9, 10, 11]));
  const missing = check([native]);
  assert.equal(missing.status, 1);
  assert.equal(missing.details.covered, 6);
  assert.equal(missing.details.executable, 7);
  assert.deepEqual(missing.details.missingFiles, [python]);
  assert.equal(check([native, report(row(python, [1]))]).status, 0);
});

test('independent source reports combine and inconsistent or stale evidence is rejected', t => {
  const { check, row, report } = fixture(t);
  const first = row(source, [6, 7]);
  const second = row(source, [8, 9]);
  assert.equal(check([report(first), report(second)]).status, 0);
  assert.equal(check([report(first, first)]).status, 2);
  assert.equal(check([report(row(source, []))]).status, 2);
  assert.equal(check([report(first), report(row(source, [8, 9], [6]))]).status, 2);
  assert.equal(check([report({ ...first, covered: [6, 11] })]).status, 2);
  assert.equal(check([report({ ...first, sha256: digest('old') })]).status, 2);
  assert.equal(check([{ ...report(first), head: 'a'.repeat(40) }]).status, 2);
});

test('proved non-executable lines do not count and documentation needs no evidence', t => {
  const documentation = fixture(t, { 'docs/check.md': '# Notes\n' });
  assert.equal(documentation.check([]).status, 0);
  assert.equal(documentation.check([]).details.percent, null);
  const path = 'src/types.ts';
  const types = fixture(t, { [path]: 'export type Name = string;\n' });
  assert.equal(types.check([]).status, 0);
  assert.deepEqual(types.check([]).details.files.find(row => row.path === path).nonExecutable, [1]);
  const outcome = types.check([types.report(types.row(path, [], [1]))]);
  assert.equal(outcome.status, 0);
  assert.equal(outcome.details.percent, null);
});

test('checking from inside a repository requires returning to its root', t => {
  assert.equal(fixture(t, { 'docs/check.md': '# Notes\n' }).fromSubdirectory(), 2);
});

test('Git attributes cannot hide added source lines from the calculation', t => {
  const { check, row, report } = fixture(t, { [source]: program.join(''), '.gitattributes': '*.ts -diff\n' });
  assert.equal(check([report(row(source, [6, 7, 8, 9]))]).status, 0);
});

test('the executable also checks coverage when invoked through a symlink', t => {
  const { check, row, report, root } = fixture(t);
  const alias = join(root, 'coverage-tool.mjs');
  symlinkSync(gate, alias);
  assert.equal(check([report(row(source, [6, 7, 8, 9]))], undefined, alias).details.passed, true);
});

test('parsed syntax preserves executable JSX, template content and empty statements', t => {
  const jsx = 'src/view.tsx';
  const script = 'scripts/empty-statement.mjs';
  const { check } = fixture(t, {
    [jsx]: [
      'import type { Ref } from "./types";',
      '// a comment',
      'const text = `first',
      '// text embedded in a template',
      '}`;',
      'export const view = (',
      '  <section>',
      '    Text shown',
      '  </section>',
      ');',
      '',
    ].join('\n'),
    [script]: 'if (true)\n  ;\n',
  });
  const result = check([]);
  assert.equal(result.status, 1);
  assert.deepEqual(result.details.files.find(row => row.path === jsx).nonExecutable, [1, 2, 9, 10]);
  assert.deepEqual(result.details.files.find(row => row.path === jsx).uncovered, [3, 4, 5, 6, 7, 8]);
  assert.deepEqual(result.details.files.find(row => row.path === script).uncovered, [1, 2]);
});

test('static syntax classification preserves conflicting runtime positions and parse failures', t => {
  const jsx = 'src/view.tsx';
  const invalid = 'src/broken.ts';
  const wrongLanguage = 'src/broken.js';
  const { check, report, row } = fixture(t, {
    [jsx]: 'export const view = (\n  <div>text</div>\n);\n',
    [invalid]: 'const invalid = {\n  // incomplete\n',
    [wrongLanguage]: 'type Value = string;\n',
  });
  const result = check([report(row(jsx, [1, 2, 3]))]);
  assert.equal(result.status, 1);
  assert.deepEqual(result.details.files.find(file => file.path === jsx).covered, [1, 2, 3]);
  assert.deepEqual(result.details.files.find(file => file.path === invalid).uncovered, [1, 2]);
  assert.deepEqual(result.details.files.find(file => file.path === wrongLanguage).uncovered, [1]);
});

test('unreadable coverage and non-regular changed sources fail closed', t => {
  const { check, git, root } = fixture(t);
  const report = check(['{not-json']);
  assert.equal(report.status, 2);
  assert.match(report.stderr, /Could not read coverage report/);
  assert.equal(report.details, '');
  symlinkSync('app/[slug]/route.ts', join(root, 'src/alias.ts'));
  git('add', 'src/alias.ts');
  git('commit', '-qm', 'non-regular input');
  const link = check([]);
  assert.equal(link.status, 2);
  assert.match(link.stderr, /Unsupported source change/);
});
