import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { run } from 'node:test';
import { pathToFileURL } from 'node:url';
import { readCoverageChange, verifyCoverageCheckout } from './check-changed-coverage.mjs';
import { literalCoveragePositions } from './coverage-source-syntax.mjs';

const hash = data => createHash('sha256').update(data).digest('hex');

async function main([base, ...tests]) {
  const transform = tests[0] === '--transform-types';
  if (transform) tests.shift();
  const command = tests[0] === '--command';
  if (command) tests.shift();
  const entrypoints = command ? tests.slice(0, 1) : tests;
  const entryPattern = command ? /^scripts\/(?:[\w.-]+\/)*[\w.-]+\.[cm]?js$/ : /^tests\/(?:[\w.-]+\/)*[\w.-]+\.[cm]?[jt]s$/;
  if (Number(process.versions.node.split('.')[0]) !== 22 || !entrypoints.length ||
      new Set(entrypoints).size !== entrypoints.length ||
      entrypoints.some(path => !entryPattern.test(path) || path.split('/').includes('..'))) {
    throw new Error('Supply a merge base and committed test paths or a standalone script using Node 22');
  }
  const { head, files } = readCoverageChange(base);
  verifyCoverageCheckout(head, entrypoints);

  const targets = new Map();
  for (const [path, { sha256 }] of files) {
    if (!/\.[cm]?[jt]s$/.test(path)) continue;
    const source = readFileSync(path);
    if (hash(source) !== sha256) throw new Error('Source differs from committed bytes: ' + path);
    const original = source.toString('utf8');
    const url = pathToFileURL(resolve(path)).href;
    let loaded = original;
    let length = original.length;
    let map;
    if (/\.[cm]?ts$/.test(path)) {
      try {
        loaded = transform
          ? stripTypeScriptTypes(original, { mode: 'transform', sourceMap: true, sourceUrl: url })
          : stripTypeScriptTypes(original, { mode: 'strip' });
      } catch {
        continue;
      }
      if (transform) {
        const inline = /\n\/\/# sourceMappingURL=data:application\/json;base64,([A-Za-z0-9+/=]+)$/.exec(loaded);
        if (!inline) throw new Error('Node did not produce the expected inline source map: ' + path);
        map = JSON.parse(Buffer.from(inline[1], 'base64').toString('utf8'));
        if (map.sources?.length !== 1 || map.sources[0] !== url) throw new Error('Invalid Node source map: ' + path);
        length = inline.index;
      } else {
        if (loaded.length !== original.length) continue;
        loaded += '\n\n//# sourceURL=' + url;
      }
    }
    const sourceInfo = { sha256: hash(loaded), length, map,
      literals: literalCoveragePositions(path, loaded.slice(0, length)) };
    targets.set(url, { path, sha256, sourceInfo, covered: new Set(), uncovered: new Set() });
  }

  const temporary = mkdtempSync(join(tmpdir(), 'blizhniy-node-coverage-'));
  try {
    const inventory = join(temporary, 'targets.json');
    writeFileSync(inventory, JSON.stringify([...targets].map(([url, file]) => [url, file.sourceInfo])), { mode: 0o600 });
    process.env.BLIZHNIY_COVERAGE_TARGETS = inventory;
    const hook = new URL('./node-coverage-probe.mjs', import.meta.url).href;
    // The test runner's own V8 profiler takes precedence in its separate processes.
    const preload = 'if (!process.env.NODE_V8_COVERAGE && !process.execArgv.includes("--experimental-test-coverage")) await import(' + JSON.stringify(hook) + ');';
    process.env.NODE_OPTIONS = [process.env.NODE_OPTIONS, '--import=data:text/javascript,' + encodeURIComponent(preload)]
      .filter(Boolean).join(' ');
    const execArgv = [transform ? '--experimental-transform-types' : '--experimental-strip-types'];
    let runInfo;
    if (command) {
      const result = spawnSync(process.execPath, [...execArgv, ...tests], { stdio: ['ignore', 2, 2], timeout: 120000 });
      if (result.error) throw result.error;
      if (result.status !== 0) throw new Error('Coverage requires a successful command');
      runInfo = { commands: 1 };
    } else {
      let summary;
      for await (const event of run({ files: tests, isolation: 'process', execArgv })) {
        if (event.type === 'test:summary' && event.data.file === undefined) summary = event.data;
        if (event.type === 'test:fail') console.error('Failed coverage test: ' + event.data.name);
      }
      const counts = summary?.counts;
      if (!summary?.success || !Number.isSafeInteger(counts?.tests) || counts.tests <= 0 || counts.passed !== counts.tests ||
          ['failed', 'skipped', 'cancelled', 'todo'].some(key => counts[key] !== 0)) throw new Error('Coverage requires a complete passing test run');
      runInfo = { tests: counts.tests };
    }
    verifyCoverageCheckout(head);

    for (const entry of readdirSync(temporary).filter(name => /^lines-\d+-\d+\.json$/.test(name))) {
      for (const [url, hits] of JSON.parse(readFileSync(join(temporary, entry), 'utf8'))) {
        const target = targets.get(url);
        for (const [line, executed] of hits) target[executed ? 'covered' : 'uncovered'].add(line);
      }
    }
    const rows = [...targets.values()].filter(file => file.covered.size || file.uncovered.size);
    const sorted = items => [...items].sort((a, b) => a - b);
    console.log(JSON.stringify({ version: 1, head, ...runInfo,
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
