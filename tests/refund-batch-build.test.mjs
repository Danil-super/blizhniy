import assert from 'node:assert/strict';
import {lstatSync, mkdtempSync, readdirSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {buildRefundOperator, createRefundOperatorBuilder} from '../scripts/build-refund-operator.mjs';
import {buildRefundWorker, createRefundWorkerBuilder} from '../scripts/build-refund-worker.mjs';

function comparePackages(fresh, batched) {
  const names = readdirSync(fresh, {recursive: true}).sort();
  assert.deepEqual(readdirSync(batched, {recursive: true}).sort(), names);
  for (const name of names) {
    const original = join(fresh, name), reused = join(batched, name);
    const file = lstatSync(original);
    const actual = lstatSync(reused);
    assert.equal(actual.isDirectory(), file.isDirectory(), name);
    assert.equal(actual.mode & 0o777, file.mode & 0o777, name);
    if (file.isFile()) assert.deepEqual(readFileSync(reused), readFileSync(original), name);
  }
}

for (const [name, buildFresh, createBuilder] of [
  ['worker', buildRefundWorker, createRefundWorkerBuilder],
  ['operator', buildRefundOperator, createRefundOperatorBuilder],
]) {
  test(`refund ${name} batch preserves package bytes, modes and schema boundaries`, () => {
    const directory = mkdtempSync(join(tmpdir(), 'blizhniy-refund-artifact-batch-'));
    try {
      const build = createBuilder();
      const earlier = build(join(directory, 'earlier'), {schema: 75});
      earlier.sources.length = 0;
      const batched = join(directory, 'batched');
      const later = build(batched, {schema: 95});
      const fresh = join(directory, 'fresh');
      assert.equal(later.schema, 95);
      assert.deepEqual(later, buildFresh(fresh, {schema: 95}));
      comparePackages(fresh, batched);
    } finally {
      rmSync(directory, {recursive: true, force: true});
    }
  });
}
