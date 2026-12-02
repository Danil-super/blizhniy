import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const collector = fileURLToPath(new URL('../scripts/collect-changed-browser-coverage.mjs', import.meta.url));

test('Chromium covers only executed mapped lines and rejects stale artifacts', async t => {
  const cwd = mkdtempSync(join(tmpdir(), 'blizhniy-browser-coverage-'));
  t.after(() => rmSync(cwd, { force: true, recursive: true }));
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
  git('init', '-q');
  git('config', 'user.email', 'test@example.invalid');
  git('config', 'user.name', 'Fixture');
  git('commit', '-qm', 'base', '--allow-empty');
  const base = git('rev-parse', 'HEAD');
  const path = 'src/widget.tsx';
  const original = [
    'globalThis.fixture = false;',
    'if (globalThis.fixture) {',
    '  globalThis.fixture = ["inactive"];',
    '}',
    'globalThis.values = [',
    '  "executed",',
    '];',
    '',
  ].join('\n');
  mkdirSync(join(cwd, 'src'));
  writeFileSync(join(cwd, path), original);
  git('add', path);
  git('commit', '-qm', 'source');
  const head = git('rev-parse', 'HEAD');

  const chunkPath = '/_next/static/chunks/widget.js';
  const chunk = join(cwd, '.next/static/chunks/widget.js');
  const padding = 1010;
  const program = 'globalThis.coveragePadding = 1;\n'.repeat(padding) + original + '//# sourceMappingURL=widget.js.map\n';
  const emptyMappings = ';'.repeat(padding);
  const map = { version: 3, file: 'static/chunks/widget.js', sources: ['webpack://_N_E/./' + path],
    sourcesContent: [original], names: [], mappings: emptyMappings + 'AAAA;AACA;EACE;AACF;AACA;EACE;AACF' };
  mkdirSync(join(cwd, '.next/static/chunks'), { recursive: true });
  const stamp = join(cwd, '.next/BUILD_ID');
  writeFileSync(stamp, head);
  writeFileSync(chunk, program);
  writeFileSync(chunk + '.map', JSON.stringify(map));

  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.route('http://127.0.0.1:31601/**', route =>
      route.request().url().endsWith(chunkPath)
        ? route.fulfill({ contentType: 'text/javascript', body: program })
        : route.fulfill({ contentType: 'text/html', body: '<script src="' + chunkPath + '"></script>' }));
    await page.coverage.startJSCoverage({ resetOnNavigation: false });
    await page.goto('http://127.0.0.1:31601/');
    assert.equal(await page.evaluate(() => globalThis.fixture), false);
    assert.deepEqual(await page.evaluate(() => globalThis.values), ['executed']);
    writeFileSync(join(cwd, 'raw.json'), JSON.stringify(await page.coverage.stopJSCoverage()));
  } finally {
    await browser.close();
  }

  const run = () => spawnSync(process.execPath, [collector, base, cwd, 'raw.json'], { cwd, encoding: 'utf8' });
  const result = run();
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.head, head);
  assert.deepEqual(report.files.map(({ path, covered, uncovered }) => ({ path, covered, uncovered })),
    [{ path, covered: [1, 2, 5, 6], uncovered: [3] }]);

  writeFileSync(chunk + '.map', JSON.stringify({ ...map, mappings: emptyMappings + 'AAAA;AACA;EACE;AACF;AACA;CACE;AACF' }));
  const shifted = run();
  assert.equal(shifted.status, 0, shifted.stderr);
  assert.deepEqual(JSON.parse(shifted.stdout).files[0].covered, [1, 2, 5]);

  writeFileSync(chunk + '.map', JSON.stringify({ ...map, sourcesContent: [original + ' '] }));
  const staleMap = run();
  assert.equal(staleMap.status, 2);
  assert.match(staleMap.stderr, /Source map differs from Git/);
  writeFileSync(chunk + '.map', JSON.stringify(map));

  writeFileSync(chunk, program + ' ');
  const staleChunk = run();
  assert.equal(staleChunk.status, 2);
  assert.match(staleChunk.stderr, /Browser script differs from build/);
  writeFileSync(chunk, program);

  for (const [invalid, reason] of [
    [{ ...map, sourceRoot: 'foreign' }, /Invalid source map:/],
    [{ ...map, sources: [null] }, /Invalid source map path:/],
  ]) {
    writeFileSync(chunk + '.map', JSON.stringify(invalid));
    const rejected = run();
    assert.equal(rejected.status, 2);
    assert.match(rejected.stderr, reason);
    assert.equal(rejected.stdout, '');
  }
  unlinkSync(chunk + '.map');
  const outside = join(cwd, 'outside.map');
  writeFileSync(outside, JSON.stringify(map));
  symlinkSync(outside, chunk + '.map');
  const escaped = run();
  assert.equal(escaped.status, 2);
  assert.match(escaped.stderr, /Artifact escapes build directory/);
  unlinkSync(chunk + '.map');
  writeFileSync(chunk + '.map', JSON.stringify(map));

  const rawPath = join(cwd, 'raw.json');
  const recorded = JSON.parse(readFileSync(rawPath, 'utf8'));
  const [record] = recorded.filter(item => item.source === program);
  const invalidRange = structuredClone(record);
  invalidRange.functions[0].ranges[0].endOffset = program.length + 1;
  writeFileSync(rawPath, JSON.stringify([invalidRange]));
  const invalid = run();
  assert.equal(invalid.status, 2);
  assert.match(invalid.stderr, /Invalid browser coverage range/);
  assert.equal(invalid.stdout, '');

  const functions = [0, 1].map(count => ({
    functionName: '', isBlockCoverage: true,
    ranges: [{ startOffset: 0, endOffset: program.length, count }],
  }));
  writeFileSync(rawPath, JSON.stringify([{ ...record, functions }]));
  const conflict = run();
  assert.equal(conflict.status, 0, conflict.stderr);
  assert.deepEqual(JSON.parse(conflict.stdout).files, []);

  writeFileSync(rawPath, JSON.stringify([{ ...record, url: 'https://example.invalid' + chunkPath }]));
  const foreign = run();
  assert.equal(foreign.status, 0, foreign.stderr);
  assert.deepEqual(JSON.parse(foreign.stdout).files, []);

  const noCode = '// A script with no execution points.\\n';
  writeFileSync(chunk, noCode);
  writeFileSync(rawPath, JSON.stringify([{ ...record, source: noCode, functions: [] }]));
  const empty = run();
  assert.equal(empty.status, 0, empty.stderr);
  assert.deepEqual(JSON.parse(empty.stdout).files, []);

  const brokenProgram = 'const =';
  writeFileSync(chunk, brokenProgram);
  writeFileSync(rawPath, JSON.stringify([{ ...record, source: brokenProgram }]));
  const broken = run();
  assert.equal(broken.status, 2);
  assert.match(broken.stderr, /Could not parse browser script/);

  writeFileSync(stamp, base);
  const staleBuild = run();
  assert.equal(staleBuild.status, 2);
  assert.match(staleBuild.stderr, /Browser build differs from Git/);
  assert.equal(staleBuild.stdout, '');
});
