import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';

const collector = resolve('scripts/collect-changed-sql-coverage.mjs');
const source = 'database/migration.sql';
const table = 'create table demo (\n  id integer\n);';
const body = '\nbegin\n  if flag then\n    return 17;\n  else\n    return 29;\n  end if;\nend;\n';
const routine = 'create or replace function public.measure(flag boolean)\nreturns integer language plpgsql\nas $fixture$' + body + '$fixture$;';
const program = '/* ignored /* nested */ comment */\n' + table + '\n\n' + routine + '\n';

const completion = query => ({
  message: 'duration: 0.123 ms  statement: ' + query,
  error_severity: 'LOG', backend_type: 'client backend',
});
const profile = {
  schema: 'public', name: 'measure', source: body,
  statements: [{ line: 2, count: 1 }, { line: 3, count: 1 }, { line: 4, count: 1 }, { line: 6, count: 0 }],
};

function setup(t, sql = program) {
  const cwd = mkdtempSync(join(tmpdir(), 'blizhniy-sql-coverage-'));
  t.after(() => rmSync(cwd, { force: true, recursive: true }));
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
  git('init', '-q');
  git('config', 'user.email', 'test@example.invalid');
  git('config', 'user.name', 'Coverage Fixture');
  git('commit', '-qm', 'base', '--allow-empty');
  const base = git('rev-parse', 'HEAD');
  mkdirSync(join(cwd, 'database'));
  writeFileSync(join(cwd, source), sql);
  git('add', source);
  git('commit', '-qm', 'source');
  const head = git('rev-parse', 'HEAD');
  const sha256 = createHash('sha256').update(sql).digest('hex');
  const run = (parts = {}, stamp = head) => {
    const row = { path: source, sha256, completed: [], routines: [], ...parts };
    writeFileSync(join(cwd, 'raw.json'), JSON.stringify({ version: 1, head: stamp, files: [row] }));
    return spawnSync(process.execPath, [collector, base, 'raw.json'], { cwd, encoding: 'utf8', timeout: 10000 });
  };
  return { run, head };
}

test('SQL completion covers the declaration and only profiler evidence reaches routine lines', t => {
  const { run, head } = setup(t);
  const completed = [completion('/* client comment */\n' + table), completion(routine)];
  const definition = run({ completed });
  assert.equal(definition.status, 0, definition.stderr);
  assert.deepEqual(JSON.parse(definition.stdout).files[0].covered, [2, 3, 6, 7, 8]);
  const measured = run({ completed, routines: [profile] });
  assert.equal(measured.status, 0, measured.stderr);
  const report = JSON.parse(measured.stdout);
  assert.equal(report.head, head);
  assert.deepEqual(report.files[0].covered, [2, 3, 6, 7, 8, 9, 10, 11]);
  assert.deepEqual(report.files[0].uncovered, [13]);
});

test('SQL rejects an attempted query, stale or mismapped evidence and malformed counters', t => {
  const { run } = setup(t);
  for (const [parts, reason] of [
    [{ completed: [{ ...completion(table), message: 'statement: ' + table }] }, /completion log/],
    [{ completed: [completion(table.replace('integer', 'text'))] }, /SQL statement differs/],
    [{ routines: [{ ...profile, name: 'other' }] }, /Unverified PL\/pgSQL routine/],
    [{ routines: [{ ...profile, source: body.trim() }] }, /Unverified PL\/pgSQL routine/],
    [{ routines: [{ ...profile, statements: [{ line: 50, count: 1 }] }] }, /Invalid PL\/pgSQL statement position/],
    [{ sha256: 'b'.repeat(64), completed: [completion(table)] }, /SQL report source differs/],
  ]) {
    const rejected = run(parts);
    assert.equal(rejected.status, 2, rejected.stderr);
    assert.match(rejected.stderr, reason);
    assert.equal(rejected.stdout, '');
  }
  assert.equal(run({}, 'a'.repeat(40)).status, 2);
});

test('an SQL fragment in an inert comment or in two identical positions earns no coverage', t => {
  const comment = setup(t, '/*\n' + routine + '\n*/\n' + table + '\n');
  const missing = comment.run({ routines: [profile] });
  assert.equal(missing.status, 2, missing.stderr);
  assert.match(missing.stderr, /Unverified PL\/pgSQL routine/);
  const repeat = setup(t, table + '\n' + table + '\n');
  const duplicate = repeat.run({ completed: [completion(table)] });
  assert.equal(duplicate.status, 2, duplicate.stderr);
  assert.match(duplicate.stderr, /Ambiguous SQL statement/);
});

test('completed view and prepared statement declarations leave stored queries unmeasured', t => {
  const view = 'create view inspected as\nselect 7;';
  const prepared = 'prepare inspected_plan as\nselect 11;';
  const { run } = setup(t, view + '\n' + prepared + '\n');
  const outcome = run({ completed: [completion(view), completion(prepared)] });
  assert.equal(outcome.status, 0, outcome.stderr);
  assert.deepEqual(JSON.parse(outcome.stdout).files[0].covered, [1, 3]);
});

test('SQL lexing keeps quoted names and semicolons inside string values', t => {
  const name = routine.replace('public.measure', '"Public"."Measure"');
  const query = "select 'value with ''escaped; delimiter''';";
  const { run } = setup(t, query + '\n' + name + '\n');
  const outcome = run({ completed: [completion(query)], routines: [{ ...profile, schema: 'Public', name: 'Measure' }] });
  assert.equal(outcome.status, 0, outcome.stderr);
  const [file] = JSON.parse(outcome.stdout).files;
  assert.deepEqual(file.covered, [1, 5, 6, 7]);
  assert.deepEqual(file.uncovered, [9]);
});

test('unterminated SQL tokens make an artifact unusable', t => {
  for (const [invalid, label] of [
    ['/* comment', 'SQL comment'],
    ['select $block$;', 'SQL dollar quote'],
    ["select 'unterminated;", 'SQL quote'],
  ]) {
    const { run } = setup(t, invalid);
    const outcome = run({ completed: [completion(table)] });
    assert.equal(outcome.status, 2, outcome.stderr);
    assert.ok(outcome.stderr.includes(label));
    assert.equal(outcome.stdout, '');
  }
});
