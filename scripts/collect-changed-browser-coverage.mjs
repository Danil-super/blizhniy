import { createHash } from 'node:crypto';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { SourceMap } from 'node:module';
import { join, relative, sep } from 'node:path';
import { chromium } from 'playwright';
import { readCoverageChange, verifyCoverageCheckout } from './check-changed-coverage.mjs';
import { expressionPositions, nonExecutableSourceLines } from './coverage-source-syntax.mjs';

const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const readJson = path => JSON.parse(readFileSync(path, 'utf8'));

function buildFile(root, path) {
  const resolved = realpathSync(path);
  if (!resolved.startsWith(root + sep)) throw new Error('Artifact escapes build directory: ' + path);
  return text.decode(readFileSync(resolved));
}

function changedMappings(map, path, files) {
  if (map.version !== 3 || (map.file !== undefined && map.file !== path)
      || (map.sourceRoot !== undefined && map.sourceRoot !== '') || !Array.isArray(map.sources)
      || typeof map.mappings !== 'string') throw new Error('Invalid source map: ' + path);
  const changed = new Map();
  for (const [index, source] of map.sources.entries()) {
    if (typeof source !== 'string') throw new Error('Invalid source map path: ' + path);
    const original = source.replace(/^webpack:\/\/_N_E\/\.\//, '');
    const file = files.get(original);
    if (!file) continue;
    const content = map.sourcesContent?.[index];
    if (typeof content !== 'string' || createHash('sha256').update(content).digest('hex') !== file.sha256) {
      throw new Error('Source map differs from Git: ' + original);
    }
    const syntax = nonExecutableSourceLines(original, content, file.added);
    changed.set(source, { file, added: new Set(file.added.filter(line => !syntax.has(line))) });
  }
  return changed;
}

function readRanges(record) {
  return record.functions.flatMap(({ ranges, isBlockCoverage }) => ranges.map(range => {
    const { startOffset, endOffset, count } = range;
    if (typeof isBlockCoverage !== 'boolean' ||
        ![startOffset, endOffset, count].every(Number.isSafeInteger) || startOffset < 0 ||
        endOffset <= startOffset || endOffset > record.source.length || count < 0) {
      throw new Error('Invalid browser coverage range: ' + record.url);
    }
    return { startOffset, endOffset, width: endOffset - startOffset,
      hit: !isBlockCoverage && count > 0 ? undefined : count > 0 };
  })).sort((a, b) => a.width - b.width);
}

function hitAt(ranges, offset) {
  const first = ranges.findIndex(range => range.startOffset <= offset && offset < range.endOffset);
  if (first < 0) return undefined;
  const { hit, width } = ranges[first];
  for (let i = first + 1; i < ranges.length && ranges[i].width === width; i++) {
    const range = ranges[i];
    if (range.startOffset <= offset && offset < range.endOffset && range.hit !== hit) return undefined;
  }
  return hit;
}

async function measure(session, record, map, changed) {
  const program = record.source;
  const { scriptId } = await session.send('Runtime.compileScript', {
    expression: program, sourceURL: record.url, persistScript: true,
  });
  if (!scriptId) throw new Error('Could not parse browser script: ' + record.url);
  const { scriptSource } = await session.send('Debugger.getScriptSource', { scriptId });
  if (scriptSource !== program) throw new Error('Chromium changed the script source: ' + record.url);
  const starts = [0];
  for (const newline of program.matchAll(/\r\n|[\n\r\u2028\u2029]/gu)) starts.push(newline.index + newline[0].length);
  const sourceMap = new SourceMap(map);
  const ranges = readRanges(record);
  function recordPosition(lineNumber, columnNumber, offset, exact) {
    const entry = sourceMap.findEntry(lineNumber, columnNumber);
    if (entry.generatedLine !== lineNumber || (exact && entry.generatedColumn !== columnNumber)) return;
    const target = changed.get(entry.originalSource);
    const line = entry.originalLine + 1;
    if (!target?.added.has(line)) return;
    const hit = hitAt(ranges, offset);
    if (hit === true) target.file.covered.add(line);
    if (hit === false) target.file.uncovered.add(line);
  }
  let start = { scriptId, lineNumber: 0, columnNumber: 0 };
  for (;;) {
    const { locations } = await session.send('Debugger.getPossibleBreakpoints', { start });
    if (!locations.length) break;
    for (const { lineNumber, columnNumber, type } of locations) {
      const offset = starts[lineNumber] + columnNumber;
      const end = starts[lineNumber + 1] ?? program.length;
      if (!Number.isSafeInteger(offset) || offset >= end) continue;
      if (type === 'return' && /^[)}\];]+$/.test(program.slice(starts[lineNumber], end).trim())) continue;
      recordPosition(lineNumber, columnNumber, offset, false);
    }
    const last = locations.at(-1);
    // CDP returns at most 1,000 positions per call.
    if (locations.length < 1000) break;
    if (last.lineNumber < start.lineNumber || (last.lineNumber === start.lineNumber &&
        last.columnNumber < start.columnNumber)) throw new Error('Invalid breakpoint order: ' + record.url);
    start = { scriptId, lineNumber: last.lineNumber, columnNumber: last.columnNumber + 1 };
  }
  for (const { line, character, offset } of expressionPositions(program)) {
    recordPosition(line, character, offset, true);
  }
}

async function collectBrowserCoverage([base, artifact, ...reports]) {
  if (!artifact || !reports.length) throw new Error('Supply a build directory and raw Playwright coverage');
  const { head, files } = readCoverageChange(base);
  verifyCoverageCheckout(head);
  const root = realpathSync(join(artifact, '.next'));
  if (buildFile(root, join(root, 'BUILD_ID')).trim() !== head) throw new Error('Browser build differs from Git HEAD');
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ offline: true });
    const page = await context.newPage();
    const session = await context.newCDPSession(page);
    await session.send('Runtime.enable');
    await session.send('Debugger.enable');
    for (const report of reports) {
      for (const record of readJson(report)) {
        const url = URL.parse(record.url);
        if (!url || !['http:', 'https:'].includes(url.protocol) || !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
            || !/^\/_next\/static\/[A-Za-z0-9._/-]+\.js$/.test(url.pathname)) continue;
        const chunk = join(root, url.pathname.slice('/_next/'.length));
        if (!existsSync(chunk + '.map')) continue;
        const map = JSON.parse(buildFile(root, chunk + '.map'));
        const changed = changedMappings(map, relative(root, chunk), files);
        if (!changed.size) continue;
        if (record.source !== buildFile(root, chunk)) throw new Error('Browser script differs from build: ' + url.pathname);
        await measure(session, record, map, changed);
      }
    }
  } finally {
    await browser.close();
  }
  verifyCoverageCheckout(head);
  const rows = [];
  for (const [path, { sha256, covered, uncovered }] of files) {
    if (!covered.size && !uncovered.size) continue;
    rows.push({ path, sha256, covered: [...covered].sort((a, b) => a - b),
      uncovered: [...uncovered].filter(line => !covered.has(line)).sort((a, b) => a - b), nonExecutable: [] });
  }
  console.log(JSON.stringify({ version: 1, head, files: rows }, null, 2));
}

try {
  await collectBrowserCoverage(process.argv.slice(2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 2;
}
