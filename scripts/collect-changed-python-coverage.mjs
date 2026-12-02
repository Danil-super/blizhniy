import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readCoverageChange, verifyCoverageCheckout } from './check-changed-coverage.mjs';

function main([base, ...tests]) {
  if (!tests.length || new Set(tests).size !== tests.length ||
      tests.some(path => !/^(?:scripts\/test_|tests\/(?:[\w-]+\/)*test_)[\w-]+\.py$/.test(path))) {
    throw new Error('Supply a merge base and committed Python unittest files');
  }
  const { head, files } = readCoverageChange(base);
  verifyCoverageCheckout(head, tests);
  const sources = [...files].filter(([path]) => path.endsWith('.py'))
    .map(([path, { sha256 }]) => ({ path, sha256 }));
  const probe = fileURLToPath(new URL('./python-coverage-probe.py', import.meta.url));
  const result = spawnSync('python3', ['-I', '-B', '-S', probe], {
    input: JSON.stringify({ head, sources, tests }), encoding: 'utf8',
    stdio: ['pipe', 'pipe', 'inherit'], maxBuffer: 16 * 1024 * 1024,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error('Python coverage collection failed');
  verifyCoverageCheckout(head);
  console.log(result.stdout.trim());
}

try {
  main(process.argv.slice(2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
