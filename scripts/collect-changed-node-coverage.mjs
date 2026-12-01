import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { run } from 'node:test';
import { pathToFileURL } from 'node:url';
import { readCoverageChange } from './check-changed-coverage.mjs';

const hash = data => createHash('sha256').update(data).digest('hex');
const git = (...args) => execFileSync('git', ['--literal-pathspecs', ...args]);

async function main([base, ...tests]) {
  if (Number(process.versions.node.split('.')[0]) !== 22 || !tests.length ||
      new Set(tests).size !== tests.length || tests.some(path => !/^tests\/(?:[\w.-]+\/)*[\w.-]+\.[cm]?[jt]s$/.test(path) ||
        path.split('/').includes('..'))) {
    throw new Error('Supply a merge base and committed test paths using Node 22');
  }
  const { head, files } = readCoverageChange(base);
  if (git('status', '--porcelain', '--untracked-files=no').length) throw new Error('Commit tracked changes before collecting coverage');
  for (const path of tests) {
    if (!/^100(?:644|755) blob /.test(git('ls-tree', head, '--', path).toString()) ||
        !readFileSync(path).equals(git('show', head + ':' + path))) throw new Error('Test differs from committed source');
  }

  const targets = new Map();
  for (const [path, { sha256 }] of files) {
    if (!/\.[cm]?[jt]s$/.test(path)) continue;
    const source = readFileSync(path);
    if (hash(source) !== sha256) throw new Error('Source differs from committed bytes: ' + path);
    const original = source.toString('utf8');
    const url = pathToFileURL(resolve(path)).href;
    let loaded = original;
    if (/\.[cm]?ts$/.test(path)) {
      try {
        loaded = stripTypeScriptTypes(original, { mode: 'strip' });
      } catch {
        continue;
      }
      if (loaded.length !== original.length) continue;
      loaded += '\n\n//# sourceURL=' + url;
    }
    const sourceInfo = { sha256: hash(loaded), length: original.length };
    targets.set(url, { path, sha256, sourceInfo, covered: new Set(), uncovered: new Set() });
  }

  const temporary = mkdtempSync(join(tmpdir(), 'blizhniy-node-coverage-'));
  try {
    const inventory = join(temporary, 'targets.json');
    writeFileSync(inventory, JSON.stringify([...targets].map(([url, file]) => [url, file.sourceInfo])), { mode: 0o600 });
    process.env.BLIZHNIY_COVERAGE_TARGETS = inventory;
    const hook = new URL('./node-coverage-probe.mjs', import.meta.url).href;
    process.env.NODE_OPTIONS = [process.env.NODE_OPTIONS, '--import=' + hook].filter(Boolean).join(' ');
    let summary;
    for await (const event of run({ files: tests, isolation: 'process', execArgv: ['--experimental-strip-types'] })) {
      if (event.type === 'test:summary' && event.data.file === undefined) summary = event.data;
      if (event.type === 'test:fail') console.error('Failed coverage test: ' + event.data.name);
    }
    const counts = summary?.counts;
    if (!summary?.success || !Number.isSafeInteger(counts?.tests) || counts.tests <= 0 || counts.passed !== counts.tests ||
        ['failed', 'skipped', 'cancelled', 'todo'].some(key => counts[key] !== 0)) throw new Error('Coverage requires a complete passing test run');
    if (git('rev-parse', 'HEAD').toString().trim() !== head || git('status', '--porcelain', '--untracked-files=no').length) {
      throw new Error('Tracked sources changed during coverage collection');
    }

    for (const entry of readdirSync(temporary).filter(name => /^lines-\d+-\d+\.json$/.test(name))) {
      for (const [url, hits] of JSON.parse(readFileSync(join(temporary, entry), 'utf8'))) {
        const target = targets.get(url);
        for (const [line, executed] of hits) target[executed ? 'covered' : 'uncovered'].add(line);
      }
    }
    const rows = [...targets.values()].filter(file => file.covered.size || file.uncovered.size);
    const sorted = items => [...items].sort((a, b) => a - b);
    console.log(JSON.stringify({ version: 1, head, tests: counts.tests,
      files: rows.map(({ path, sha256, covered, uncovered }) => ({
        path, sha256, covered: sorted(covered), uncovered: sorted([...uncovered].filter(line => !covered.has(line))), nonExecutable: [],
      })) }, null, 2));
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
}

try {
  await main(process.argv.slice(2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
