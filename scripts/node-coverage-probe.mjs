import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { Session } from 'node:inspector';
import { SourceMap } from 'node:module';
import { dirname, join } from 'node:path';
import { threadId } from 'node:worker_threads';

const inventory = process.env.BLIZHNIY_COVERAGE_TARGETS;
const expected = new Map(JSON.parse(readFileSync(inventory, 'utf8')));
const scripts = new Map();
const literalBreakpoints = new Map();
const literalBinding = '__coverage_literal_' + randomBytes(16).toString('hex');
let bindingEnabled = false;
const session = new Session();
session.connect();

function post(command, params) {
  let result;
  session.post(command, params, (error, value) => {
    assert.ifError(error);
    result = value;
  });
  assert.ok(result, 'Expected response from local inspector');
  return result;
}

session.on('Debugger.scriptParsed', ({ params }) => {
  const { url, scriptId } = params;
  const source = expected.get(url);
  if (!source || params.startLine !== 0 || params.startColumn !== 0) return;
  const { scriptSource } = post('Debugger.getScriptSource', { scriptId });
  if (createHash('sha256').update(scriptSource).digest('hex') !== source.sha256) return;
  const { locations } = post('Debugger.getPossibleBreakpoints', { start: { scriptId, lineNumber: 0, columnNumber: 0 } });
  let gitLine = 1;
  const starts = [{ offset: 0, gitLine }];
  for (const newline of scriptSource.matchAll(/\r\n|[\n\r\u2028\u2029]/gu)) {
    if (newline[0].endsWith('\n')) gitLine++;
    starts.push({ offset: newline.index + newline[0].length, gitLine });
  }
  const map = source.map ? new SourceMap(source.map) : null;
  const pointOffsets = locations.map(({ lineNumber, columnNumber }) => starts[lineNumber]?.offset + columnNumber);
  const literals = new Map();
  for (const [start, end, entries] of source.literals) {
    const anchor = pointOffsets.find(offset => start <= offset && offset < end);
    if (anchor !== undefined) literals.set(anchor, [...(literals.get(anchor) ?? []), ...entries]);
  }
  function originalLine(lineNumber, columnNumber, exact = false) {
    if (!map) return starts[lineNumber]?.gitLine;
    const entry = map.findEntry(lineNumber, columnNumber);
    if (entry.generatedLine === lineNumber && entry.originalSource === url &&
        (!exact || entry.generatedColumn === columnNumber)) return entry.originalLine + 1;
  }
  const literalHits = new Set();
  const points = locations.flatMap(({ lineNumber, columnNumber, type }) => {
    const start = starts[lineNumber];
    if (!start) return [];
    const line = scriptSource.slice(start.offset, starts[lineNumber + 1]?.offset).trim();
    // V8 places generated function epilogues on closing delimiters.
    if (type === 'return' && /^[)}\];]+$/.test(line)) return [];
    const offset = start.offset + columnNumber;
    if (offset >= source.length) return [];
    const lineNumberInGit = originalLine(lineNumber, columnNumber);
    const entries = (literals.get(offset) ?? []).map(({ line, character }) => originalLine(line, character, true))
      .filter(line => Number.isInteger(line) && line !== lineNumberInGit);
    if (entries.length) {
      if (!bindingEnabled) {
        post('Runtime.addBinding', { name: literalBinding });
        bindingEnabled = true;
      }
      const payload = scriptId + ':' + offset;
      // The condition records one real arrival and returns false to keep the program running.
      const { breakpointId, actualLocation } = post('Debugger.setBreakpoint', {
        location: { scriptId, lineNumber, columnNumber },
        condition: '(' + literalBinding + '(' + JSON.stringify(payload) + '), false)',
      });
      if (actualLocation.lineNumber === lineNumber && actualLocation.columnNumber === columnNumber) {
        literalBreakpoints.set(payload, { breakpointId, entries, literalHits });
      } else {
        post('Debugger.removeBreakpoint', { breakpointId });
      }
    }
    return Number.isInteger(lineNumberInGit) ? [[lineNumberInGit, offset]] : [];
  });
  const imports = source.imports.map(({ line, character }) => originalLine(line, character, true)).filter(Number.isInteger);
  scripts.set(scriptId, { url, points, literalHits, imports, length: scriptSource.length });
});
session.on('Runtime.bindingCalled', ({ params }) => {
  if (params.name !== literalBinding) return;
  const literal = literalBreakpoints.get(params.payload);
  if (!literal) return;
  for (const line of literal.entries) literal.literalHits.add(line);
  literalBreakpoints.delete(params.payload);
  post('Debugger.removeBreakpoint', { breakpointId: literal.breakpointId });
});
post('Runtime.enable');
post('Debugger.enable');
post('Profiler.enable');
post('Profiler.startPreciseCoverage', { callCount: true, detailed: true });

function executed(ranges, offset) {
  const covering = ranges.filter(range => range.startOffset <= offset && offset < range.endOffset);
  const width = Math.min(...covering.map(range => range.endOffset - range.startOffset));
  const outcomes = new Set(covering.filter(range => range.endOffset - range.startOffset === width)
    .map(range => range.count > 0));
  return outcomes.size === 1 ? outcomes.values().next().value : undefined;
}

process.on('exit', () => {
  const records = [];
  for (const record of post('Profiler.takePreciseCoverage').result) {
    const script = scripts.get(record.scriptId);
    if (!script || record.url !== script.url) continue;
    const ranges = record.functions.flatMap(fn => fn.ranges);
    const lines = new Map([...script.literalHits].map(line => [line, true]));
    // An evaluated ES module has completed the linking of all static value imports.
    if (record.functions.some(({ functionName, ranges: [entry] }) =>
      functionName === '' && entry?.startOffset === 0 && entry.endOffset === script.length && entry.count > 0)) {
      for (const line of script.imports) lines.set(line, true);
    }
    for (const [line, offset] of script.points) {
      const hit = executed(ranges, offset);
      if (hit !== undefined) lines.set(line, Boolean(lines.get(line) || hit));
    }
    if (lines.size) records.push([script.url, [...lines]]);
  }
  writeFileSync(join(dirname(inventory), `lines-${process.pid}-${threadId}.json`),
    JSON.stringify(records), { flag: 'wx', mode: 0o600 });
  session.disconnect();
});
