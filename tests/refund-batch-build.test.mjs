import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {closeSync, constants, fstatSync, mkdtempSync, openSync, readdirSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {buildRefundOperator, createRefundOperatorBuilder} from '../scripts/build-refund-operator.mjs';
import {buildRefundWorker, createRefundWorkerBuilder} from '../scripts/build-refund-worker.mjs';

function packageContents(root) {
  return readdirSync(root, {recursive: true}).sort().map(name => {
    const handle = openSync(join(root, name), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const info = fstatSync(handle);
      const mode = info.mode & 0o777;
      if (info.isDirectory()) return {name, mode, directory: true};
      assert.equal(info.isFile(), true, name);
      const sha256 = createHash('sha256').update(readFileSync(handle)).digest('hex');
      return {name, mode, sha256};
    } finally {
      closeSync(handle);
    }
  });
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
      assert.deepEqual(packageContents(batched), packageContents(fresh));
    } finally {
      rmSync(directory, {recursive: true, force: true});
    }
  });
}
