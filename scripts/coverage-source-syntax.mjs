import ts from 'typescript';

const closingTokens = new Set([
  ts.SyntaxKind.CloseBraceToken,
  ts.SyntaxKind.CloseBracketToken,
  ts.SyntaxKind.CloseParenToken,
  ts.SyntaxKind.SemicolonToken,
  ts.SyntaxKind.CommaToken,
]);

function erased(node) {
  return ts.isTypeNode(node) || ts.isTypeParameterDeclaration(node)
    || ts.isTypeAliasDeclaration(node) || ts.isInterfaceDeclaration(node)
    || (ts.isImportDeclaration(node) && node.importClause?.isTypeOnly)
    || ((ts.isExportDeclaration(node) || ts.isImportSpecifier(node) || ts.isExportSpecifier(node)) && node.isTypeOnly);
}

export function nonExecutableSourceLines(path, source, lines) {
  if (!/\.[cm]?[jt]sx?$/.test(path) || /\r(?!\n)|[\u2028\u2029]/u.test(source)) return new Set();
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
  if (file.parseDiagnostics.length) return new Set();

  const typed = /\.[cm]?tsx?$/.test(path);
  const runtime = new Set();
  const lineOf = offset => file.getLineAndCharacterOfPosition(offset).line + 1;
  function mark(start, end) {
    if (end <= start) return;
    const last = lineOf(end - 1);
    for (let line = lineOf(start); line <= last; line++) runtime.add(line);
  }
  function visit(node) {
    if (closingTokens.has(node.kind) || ts.isJSDoc(node) || (typed && erased(node))
        || ts.isJsxClosingElement(node) || ts.isJsxClosingFragment(node)) return;
    const start = node.getStart(file);
    if (ts.isEmptyStatement(node)) {
      mark(start, node.end);
      return;
    }
    if (ts.isJsxText(node)) {
      for (const text of source.slice(node.pos, node.end).matchAll(/\S[^\n\r]*/gu)) {
        const offset = node.pos + text.index;
        mark(offset, offset + text[0].length);
      }
      return;
    }
    const children = node.getChildren(file);
    if (children.length) children.forEach(visit);
    else mark(start, node.end);
  }

  visit(file);
  return new Set(lines.filter(line => !runtime.has(line)));
}

export function nodeCoveragePositions(path, source) {
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
  const positions = [];
  if (file.parseDiagnostics.length) return { literals: positions, imports: [] };
  const location = offset => file.getLineAndCharacterOfPosition(offset);
  const imports = file.statements.filter(node => ts.isImportDeclaration(node) && !node.importClause?.isTypeOnly)
    .map(node => location(node.getStart(file)));
  function elements(node, completed) {
    if (ts.isStringLiteral(node) || ts.isNumericLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)
        || node.kind === ts.SyntaxKind.TrueKeyword || node.kind === ts.SyntaxKind.FalseKeyword
        || node.kind === ts.SyntaxKind.NullKeyword) return [node.getStart(file)];
    if (completed && (ts.isIdentifier(node) || (ts.isSpreadElement(node) && ts.isIdentifier(node.expression)))) {
      return [node.getStart(file)];
    }
    if (!ts.isArrayLiteralExpression(node)) return undefined;
    const entries = node.elements.map(entry => elements(entry, completed));
    return entries.every(Boolean) ? entries.flat() : undefined;
  }
  function followingCheckpoint(node) {
    if (ts.isAwaitExpression(node.parent) && node.parent.expression === node) node = node.parent;
    const declaration = node.parent;
    if (!ts.isVariableDeclaration(declaration) || declaration.initializer !== node) return undefined;
    const list = declaration.parent;
    const statement = list.parent;
    if (list.declarations.length !== 1 || !ts.isVariableStatement(statement)) return undefined;
    const block = statement.parent;
    if (!ts.isBlock(block) && !ts.isSourceFile(block)) return undefined;
    const next = block.statements[block.statements.indexOf(statement) + 1];
    if (!next) return undefined;
    if (ts.isIfStatement(next)) return [next.getStart(file), next.expression.end];
    if (!ts.isVariableStatement(next) || next.declarationList.declarations.length !== 1) return undefined;
    const initializer = next.declarationList.declarations[0].initializer;
    return initializer && [initializer.getStart(file), initializer.end];
  }
  function visit(node) {
    if (ts.isArrayLiteralExpression(node)) {
      const pure = elements(node, false);
      const start = node.getStart(file);
      const checkpoint = pure ? [start, start + 1] : followingCheckpoint(node);
      const literals = pure ?? (checkpoint && elements(node, true));
      if (checkpoint && literals?.length) {
        positions.push([...checkpoint, literals.map(location)]);
        return;
      }
    }
    if (ts.isCallExpression(node) && !ts.isCallChain(node)) {
      const checkpoint = followingCheckpoint(node);
      const literals = checkpoint && node.arguments.map(argument => elements(argument, false));
      if (literals?.length && literals.every(Boolean)) {
        positions.push([...checkpoint, literals.flat().map(location)]);
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(file);
  return { literals: positions, imports };
}

export function expressionPositions(source) {
  const file = ts.createSourceFile('generated.js', source, ts.ScriptTarget.Latest, true);
  if (file.parseDiagnostics.length) return [];
  const offsets = new Set();
  function visit(node) {
    const start = node => offsets.add(node.getStart(file));
    if (ts.isBinaryExpression(node) || ts.isConditionalExpression(node) || ts.isCallExpression(node)) start(node);
    if (ts.isPropertyAccessExpression(node)) start(node.name);
    if (ts.isStringLiteral(node) && (ts.isCallExpression(node.parent) ||
        ts.isArrayLiteralExpression(node.parent) ||
        (ts.isPropertyAssignment(node.parent) && node.parent.initializer === node))) start(node);
    ts.forEachChild(node, visit);
  }
  visit(file);
  return [...offsets].map(offset => ({ offset, ...file.getLineAndCharacterOfPosition(offset) }));
}
