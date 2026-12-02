import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { nonExecutableSourceLines } from './coverage-source-syntax.mjs';

const commit = /^[0-9a-f]{40}$/;
const checksum = /^[0-9a-f]{64}$/;
const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const git = (...args) => execFileSync('git', ['--literal-pathspecs', ...args], { maxBuffer: 16 * 1024 * 1024 });
const gitText = (...args) => text.decode(git(...args));
const logic = file => /\.(?:[cm]?[jt]sx?|py|sh|sql)$/.test(file)
  && !/^(?:docs|tests)\//.test(file) && !/^scripts\/test[-_]/.test(file);

function changedFiles(base, head) {
  const names = gitText('diff', '--name-status', '--no-renames', '-z', base, head).split('\0');
  if (names.pop() !== '' || names.length % 2 !== 0) throw new Error('Invalid Git change list');
  const files = new Map(), otherChanges = [];
  for (let index = 0; index < names.length; index += 2) {
    const [status, path] = names.slice(index, index + 2);
    if (!logic(path) || status === 'D') {
      otherChanges.push({ path, status });
      continue;
    }
    const listing = gitText('ls-tree', '-z', head, '--', path);
    if (!['A', 'M'].includes(status) || !/^100(?:644|755) blob [0-9a-f]{40}\t/.test(listing)) {
      throw new Error('Unsupported source change: ' + path);
    }
    const blob = git('show', head + ':' + path);
    const source = text.decode(blob);
    if (source.includes('\0')) throw new Error('Binary source change: ' + path);
    const lineCount = source ? source.split('\n').length - Number(source.endsWith('\n')) : 0;
    const patch = gitText('diff', '--no-color', '--no-ext-diff', '--no-textconv', '--no-renames',
      '--text', '--unified=0', base, head, '--', path);
    const added = [];
    for (const [, offset, size] of patch.matchAll(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/gm)) {
      const first = Number(offset), count = Number(size ?? 1);
      if (count && (first < 1 || first + count - 1 > lineCount)) throw new Error('Invalid diff range: ' + path);
      for (let i = 0; i < count; i++) added.push(first + i);
    }
    if (added.length) {
      files.set(path, { added, lineCount, source, sha256: createHash('sha256').update(blob).digest('hex'),
        covered: new Set(), uncovered: new Set(), nonExecutable: new Set(), measured: false });
    } else {
      otherChanges.push({ path, status });
    }
  }
  return { files, otherChanges };
}

function readEvidence(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    throw new Error('Could not read coverage report: ' + path);
  }
}

function applyEvidence(files, head, report) {
  if (report?.version !== 1 || report.head !== head || !Array.isArray(report.files)) {
    throw new Error('Invalid report header or commit');
  }
  const seen = new Set();
  for (const row of report.files) {
    const file = files.get(row?.path);
    if (!file || seen.has(row.path) || !checksum.test(row.sha256) || row.sha256 !== file.sha256) {
      throw new Error('Unknown, duplicate or stale report source');
    }
    seen.add(row.path);
    const lines = new Set();
    for (const category of ['covered', 'uncovered', 'nonExecutable']) {
      if (!Array.isArray(row[category])) throw new Error('Missing line list: ' + row.path);
      for (const line of row[category]) {
        if (!Number.isSafeInteger(line) || line < 1 || line > file.lineCount || lines.has(line)) {
          throw new Error('Duplicate or invalid line: ' + row.path);
        }
        lines.add(line);
        file[category].add(line);
      }
    }
    if (!lines.size) throw new Error('Empty line evidence: ' + row.path);
    file.measured = true;
  }
}

export function readCoverageChange(base) {
  if (gitText('rev-parse', '--show-prefix').trim()) throw new Error('Run from the root of the repository');
  const head = gitText('rev-parse', 'HEAD').trim();
  if (!commit.test(base ?? '') || head === base || gitText('merge-base', base, head).trim() !== base) {
    throw new Error('Supply the full merge base of the change as the first argument');
  }
  return { head, ...changedFiles(base, head) };
}

export function verifyCoverageCheckout(head, tests = []) {
  if (gitText('rev-parse', 'HEAD').trim() !== head || git('status', '--porcelain', '--untracked-files=no').length) {
    throw new Error('Coverage requires the unchanged committed checkout');
  }
  for (const path of tests) {
    if (!/^100(?:644|755) blob /.test(gitText('ls-tree', head, '--', path)) ||
        !readFileSync(path).equals(git('show', head + ':' + path))) throw new Error('Test differs from committed source');
  }
}

function main([base, ...reports]) {
  const { head, files, otherChanges } = readCoverageChange(base);
  for (const path of reports) applyEvidence(files, head, readEvidence(path));
  let covered = 0, executable = 0;
  const missingFiles = [];
  const details = [];
  for (const [path, file] of files) {
    for (const line of file.nonExecutable) {
      if (file.covered.has(line) || file.uncovered.has(line)) throw new Error('Conflicting line evidence: ' + path);
    }
    for (const line of nonExecutableSourceLines(path, file.source, file.added)) {
      if (!file.covered.has(line) && !file.uncovered.has(line)) file.nonExecutable.add(line);
    }
    const measured = file.added.filter(line => !file.nonExecutable.has(line));
    if (measured.length && !file.measured) missingFiles.push(path);
    const hits = measured.filter(line => file.covered.has(line));
    covered += hits.length;
    executable += measured.length;
    details.push({ path, covered: hits, uncovered: measured.filter(line => !file.covered.has(line)),
      nonExecutable: file.added.filter(line => file.nonExecutable.has(line)) });
  }
  const passed = !missingFiles.length && 5 * covered >= 4 * executable;
  console.log(JSON.stringify({ base, head, covered, executable, percent: executable ? 100 * covered / executable : null,
    passed, missingFiles, files: details, otherChanges }, null, 2));
  process.exitCode = passed ? 0 : 1;
}

if (process.argv[1] && pathToFileURL(realpathSync(process.argv[1])).href === import.meta.url) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
}
