import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readCoverageChange, verifyCoverageCheckout } from './check-changed-coverage.mjs';

function main([base, ...tests]) {
  const script = /^(?:scripts\/test-|tests\/(?:[\w.-]+\/)*test-)[\w.-]+\.sh$/;
  if (!tests.length || new Set(tests).size !== tests.length ||
      tests.some(path => !script.test(path) || path.split('/').includes('..'))) {
    throw new Error('Supply a merge base and committed Bash test paths');
  }
  const { head, files } = readCoverageChange(base);
  verifyCoverageCheckout(head, tests);

  const targets = new Map();
  for (const [path, { sha256, lineCount }] of files) {
    if (!path.endsWith('.sh')) continue;
    const name = basename(path);
    if (/[\t\r\n]/.test(name)) throw new Error('Unsupported Bash source name: ' + path);
    const key = name + ':' + sha256;
    if (targets.has(key)) throw new Error('Ambiguous Bash sources with identical name and bytes: ' + name);
    targets.set(key, { name, path, sha256, lineCount, covered: new Set() });
  }

  const temporary = mkdtempSync(join(tmpdir(), 'blizhniy-shell-coverage-'));
  try {
    const rows = [...targets.values()];
    const points = join(temporary, 'points.tsv');
    writeFileSync(points, '', { mode: 0o600 });
    writeFileSync(join(temporary, 'targets.tsv'),
      rows.map(({ name, sha256 }, index) => [name, sha256, index].join('\t') + '\n').join(''), { mode: 0o600 });
    const env = {
      ...process.env,
      BASH_ENV: fileURLToPath(new URL('./shell-coverage-probe.sh', import.meta.url)),
      BLIZHNIY_SHELL_COVERAGE_DIRECTORY: temporary,
    };
    for (const test of tests) {
      const result = spawnSync('/usr/bin/bash', [resolve(test)], { env, stdio: ['ignore', 2, 2], timeout: 120000 });
      if (result.error) throw result.error;
      if (result.status !== 0) throw new Error('Bash coverage test failed: ' + test);
    }
    verifyCoverageCheckout(head, tests);

    for (const point of readFileSync(points, 'utf8').trimEnd().split('\n')) {
      if (!point) continue;
      const match = /^(\d+)\t(\d+)$/.exec(point);
      const target = rows[Number(match?.[1])];
      const line = Number(match?.[2]);
      if (!target || !Number.isSafeInteger(line) || line < 1 || line > target.lineCount) {
        throw new Error('Invalid Bash coverage position');
      }
      target.covered.add(line);
    }
    console.log(JSON.stringify({ version: 1, head, tests: tests.length,
      files: rows.filter(row => row.covered.size).map(({ path, sha256, covered }) => ({
        path, sha256, covered: [...covered].sort((a, b) => a - b), uncovered: [], nonExecutable: [],
      })),
    }, null, 2));
  } finally {
    rmSync(temporary, { force: true, recursive: true });
  }
}

try {
  main(process.argv.slice(2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
