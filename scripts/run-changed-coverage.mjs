import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readCoverageChange, verifyCoverageCheckout } from './check-changed-coverage.mjs';

const scriptPath = name => fileURLToPath(new URL(name, import.meta.url));
const node = 'collect-changed-node-coverage.mjs';
const known = new Map([
  ['node', [node]],
  ['node-transform', [node, '--transform-types']],
  ['node-command', [node, '--command']],
  ['python', ['collect-changed-python-coverage.mjs']],
  ['shell', ['collect-changed-shell-coverage.mjs']],
  ['sql', ['collect-changed-sql-coverage.mjs']],
  ['browser', ['collect-changed-browser-coverage.mjs']],
]);
const observers = new Map([
  ['python-probe', ['scripts/python-coverage-probe.py', 'tests/observe-python-coverage-probe.py',
    'tests/test_coverage_probe.py', 'scripts/test_zap_cache.py']],
  ['shell-probe', ['scripts/shell-coverage-probe.sh', 'tests/observe-shell-coverage-probe.py']],
]);

function launch(command, args) {
  const result = spawnSync(command, args, { stdio: ['ignore', 'pipe', 'inherit'], encoding: 'utf8',
    timeout: 10 * 60 * 1000, maxBuffer: 16 * 1024 * 1024 });
  if (result.error) throw result.error;
  return result;
}

function readPlan(path) {
  const plan = JSON.parse(readFileSync(path, 'utf8'));
  if (plan?.version !== 1 || !Array.isArray(plan.steps)) throw new Error('Invalid coverage plan header');
  for (const step of plan.steps) {
    if (!Array.isArray(step) ||
        (observers.has(step[0]) ? step.length !== 1 : !known.has(step[0]) || step.length < 2) ||
        step.some(arg => typeof arg !== 'string' || !arg || arg.includes('\0'))) {
      throw new Error('Invalid coverage step');
    }
  }
  return plan.steps;
}

function main([base, ...plans]) {
  if (!plans.length || new Set(plans).size !== plans.length) throw new Error('Supply the full merge base and distinct committed coverage plans');
  const { head, files } = readCoverageChange(base);
  verifyCoverageCheckout(head, plans);
  const steps = plans.flatMap(readPlan);
  const output = mkdtempSync(join(tmpdir(), 'blizhniy-coverage-plan-'));
  try {
    const reports = [];
    for (const [kind, ...args] of files.size ? steps : []) {
      let result;
      if (observers.has(kind)) {
        const [target, observer, ...inputs] = observers.get(kind);
        if (!files.has(target)) continue;
        verifyCoverageCheckout(head, [target, observer, ...inputs]);
        result = launch('python3', ['-I', '-B', observer]);
      } else {
        const [collector, ...flags] = known.get(kind);
        result = launch(process.execPath, [scriptPath(collector), base, ...flags, ...args]);
      }
      if (result.status !== 0) throw new Error('Coverage step failed: ' + kind);
      const path = join(output, 'report-' + reports.length + '.json');
      writeFileSync(path, result.stdout, { mode: 0o600 });
      reports.push(path);
    }
    verifyCoverageCheckout(head, plans);
    const verdict = launch(process.execPath, [scriptPath('check-changed-coverage.mjs'), base, ...reports]);
    process.stdout.write(verdict.stdout);
    process.exitCode = verdict.status ?? 2;
  } finally {
    rmSync(output, { force: true, recursive: true });
  }
}

try {
  main(process.argv.slice(2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 2;
}
