import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';

const owner = 'a0000000-0000-4000-8000-000000000001';
for (const [channel, user, flag] of [
  ['business-email', 'blizhniy_business_email', 'BLIZHNIY_BUSINESS_EMAIL'],
  ['push-delivery', 'blizhniy_push_worker', 'BLIZHNIY_PUSH'],
]) {
  test(channel + ' CLI checks access and passes the exact requested target', () => {
    for (const [args, expected, target, stage] of [
      [['--check'], 0],
      [['--run'], 0],
      [['--run-pilot', owner.toUpperCase()], 0, owner],
      [['--run-pilot', 'wrong-identifier'], 1, undefined, 'configuration'],
      [['--run'], 1, undefined, 'database'],
    ]) {
      const result = spawnSync(process.execPath, ['--experimental-strip-types', '--import',
        './tests/notification-worker-cli-fixture.mjs', 'scripts/' + channel + '-worker.mjs', ...args], {
        cwd: new URL('../', import.meta.url), encoding: 'utf8', timeout: 5000,
        env: {
          NODE_OPTIONS: process.env.NODE_OPTIONS,
          BLIZHNIY_COVERAGE_TARGETS: process.env.BLIZHNIY_COVERAGE_TARGETS,
          NODE_ENV: 'production',
          [flag]: 'inbox-v1',
          BLIZHNIY_DB_PLACEMENT: 'same-host',
          BLIZHNIY_DB_HOST: '127.0.0.1',
          BLIZHNIY_DB_PORT: '5432',
          BLIZHNIY_DB_NAME: 'blizhniy_prod',
          BLIZHNIY_DB_USER: user,
          BLIZHNIY_DB_SSL_MODE: 'verify-full',
          TEST_DB_UNAVAILABLE: stage === 'database' ? '1' : '0',
        },
      });
      assert.equal(result.status, expected, result.error?.message ?? result.stderr ?? result.stdout);
      const output = JSON.parse(result.stdout);
      assert.equal(output.status, expected ? 'unavailable' : 'complete');
      assert.equal(output.fixtureDelivery, expected === 0 && args[0] !== '--check' ? true : undefined);
      assert.equal(output.fixtureTarget, target);
      assert.equal(output.stage, stage);
    }
  });
}
