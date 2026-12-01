import { readFileSync } from 'node:fs';
import { readCoverageChange, verifyCoverageCheckout } from './check-changed-coverage.mjs';

function commentEnd(source, offset) {
  let depth = 1;
  for (const match of source.slice(offset).matchAll(/\/\*|\*\//g)) {
    depth += match[0] === '/*' ? 1 : -1;
    if (depth === 0) return offset + match.index + 2;
  }
  throw new Error('Unterminated SQL comment');
}

function statements(source) {
  const pattern = /\s+|--[^\r\n]*|\/\*|[eE]'(?:''|\\[\s\S]|[^'\\])*'|'(?:''|[^'])*'|"(?:""|[^"])*"|(\$(?:[\p{L}_][\p{L}\p{N}_]*)?\$)|[\p{L}_][\p{L}\p{N}_$]*|./gysu;
  const result = [];
  let tokens = [], line = 1;
  function finish(end) {
    if (tokens.length) result.push({ text: source.slice(tokens[0].start, end), tokens });
    tokens = [];
  }
  for (let match; (match = pattern.exec(source));) {
    const [value, delimiter] = match;
    const start = match.index;
    const ignored = /^\s/u.test(value) || value.startsWith('--') || value === '/*';
    let body;
    if (value === '/*') pattern.lastIndex = commentEnd(source, pattern.lastIndex);
    if (delimiter) {
      const end = source.indexOf(delimiter, pattern.lastIndex);
      if (end < 0) throw new Error('Unterminated SQL dollar quote');
      body = source.slice(pattern.lastIndex, end);
      pattern.lastIndex = end + delimiter.length;
    }
    if (value === "'" || value === '"') throw new Error('Unterminated SQL quote');
    if (value === ';') finish(pattern.lastIndex);
    else if (!ignored) tokens.push({ value, start, line, end: pattern.lastIndex, body });
    line += source.slice(start, pattern.lastIndex).split('\n').length - 1;
  }
  finish(tokens.at(-1)?.end);
  return result;
}

const identifier = value => value?.startsWith('"')
  ? value.slice(1, -1).replaceAll('""', '"')
  : value?.replace(/[A-Z]/g, character => character.toLowerCase());

function declarationIndex(words) {
  return words[1] === 'or' && words[2] === 'replace' ? 3 : 1;
}

function routineDeclaration(tokens) {
  const words = tokens.map(({ value }) => value.toLowerCase());
  if (words[0] !== 'create') return undefined;
  const index = declarationIndex(words);
  if (!['function', 'procedure'].includes(words[index])) return undefined;
  const qualified = words[index + 2] === '.';
  return {
    name: identifier(tokens[index + (qualified ? 3 : 1)]?.value),
    schema: qualified ? identifier(tokens[index + 1]?.value) : undefined,
    plpgsql: words.some((word, i) => word === 'language' && words[i + 1] === 'plpgsql'),
    bodies: tokens.filter((token, i) => token.body !== undefined && words[i - 1] === 'as'),
  };
}

function addCompletion(file, sql, record) {
  const query = record?.error_severity === 'LOG' && record.backend_type === 'client backend' && typeof record.message === 'string'
    ? /^duration: \d+(?:\.\d+)? ms {2}statement: ([\s\S]+)$/.exec(record.message)?.[1] : undefined;
  if (!query) throw new Error('Invalid PostgreSQL completion log');
  const sent = statements(query);
  const matches = sent.length === 1 ? sql.filter(item => item.text === sent[0].text) : [];
  if (!matches.length) throw new Error('SQL statement differs from Git');
  if (matches.length !== 1) throw new Error('Ambiguous SQL statement in Git source');
  const [{ tokens }] = matches;
  const words = tokens.map(({ value }) => value.toLowerCase());
  const kind = words[declarationIndex(words)];
  const declarationOnly = ['prepare', 'explain'].includes(words[0]) ||
    (words[0] === 'create' && ['view', 'materialized', 'rule', 'trigger', 'constraint'].includes(kind));
  const block = routineDeclaration(tokens) || words[0] === 'do';
  for (const { value, line, body } of tokens) {
    if (declarationOnly && line !== tokens[0].line) break;
    if (block && (body !== undefined || /^[eE]?'/.test(value) || value.toLowerCase() === 'begin')) break;
    if (body === undefined && value !== ')' && value !== ',') file.covered.add(line);
  }
}

function addRoutine(file, declarations, profile) {
  if (typeof profile?.schema !== 'string' || !profile.schema || typeof profile.name !== 'string' || !profile.name ||
      typeof profile.source !== 'string' || !Array.isArray(profile.statements)) {
    throw new Error('Invalid PL/pgSQL profile');
  }
  const matches = declarations.filter(row => row?.plpgsql && row.name === profile.name &&
    (row.schema === undefined || row.schema === profile.schema)).flatMap(row => row.bodies)
    .filter(token => token.body === profile.source);
  if (matches.length !== 1) throw new Error('Unverified PL/pgSQL routine in Git source');
  const [body] = matches;
  const lines = body.body.split('\n');
  for (const item of profile.statements) {
    if (!Number.isSafeInteger(item?.line) || item.line < 1 || !lines[item.line - 1]?.trim() ||
        (item.count !== null && (!Number.isSafeInteger(item.count) || item.count < 0))) {
      throw new Error('Invalid PL/pgSQL statement position or count');
    }
    const line = body.line + item.line - 1;
    if (item.count > 0) file.covered.add(line);
    if (item.count === 0) file.uncovered.add(line);
  }
}

function main([base, ...reports]) {
  if (!reports.length) throw new Error('Supply a merge base and a PostgreSQL evidence file');
  const { head, files } = readCoverageChange(base);
  verifyCoverageCheckout(head);
  for (const report of reports) {
    const raw = JSON.parse(readFileSync(report, 'utf8'));
    if (raw?.version !== 1 || raw.head !== head || !Array.isArray(raw.files)) throw new Error('Invalid SQL report version or commit');
    const seen = new Set();
    for (const row of raw.files) {
      const file = files.get(row?.path);
      if (!file || !row.path.endsWith('.sql') || file.sha256 !== row.sha256 || seen.has(row.path) ||
          !Array.isArray(row.completed) || !Array.isArray(row.routines)) throw new Error('SQL report source differs from Git or is duplicated');
      seen.add(row.path);
      const sql = statements(file.source);
      for (const entry of row.completed) addCompletion(file, sql, entry);
      const routines = sql.map(item => routineDeclaration(item.tokens));
      for (const profile of row.routines) addRoutine(file, routines, profile);
    }
  }
  verifyCoverageCheckout(head);
  const sort = items => [...items].sort((a, b) => a - b);
  const rows = [...files].filter(([, file]) => file.covered.size || file.uncovered.size);
  console.log(JSON.stringify({ version: 1, head, files: rows.map(([path, file]) => ({
    path, sha256: file.sha256, covered: sort(file.covered),
    uncovered: sort([...file.uncovered].filter(line => !file.covered.has(line))), nonExecutable: [],
  })) }, null, 2));
}

try {
  main(process.argv.slice(2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 2;
}
