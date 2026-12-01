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

export function literalArrayPositions(path, source) {
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
  if (file.parseDiagnostics.length) return [];
  const positions = [];
  function elements(node) {
    if (ts.isStringLiteral(node) || ts.isNumericLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)
        || node.kind === ts.SyntaxKind.TrueKeyword || node.kind === ts.SyntaxKind.FalseKeyword
        || node.kind === ts.SyntaxKind.NullKeyword) return [node.getStart(file)];
    if (!ts.isArrayLiteralExpression(node)) return undefined;
    const entries = node.elements.map(elements);
    return entries.every(Boolean) ? entries.flat() : undefined;
  }
  function visit(node) {
    if (ts.isArrayLiteralExpression(node)) {
      const literals = elements(node);
      if (literals?.length) {
        positions.push([node.getStart(file), literals.map(offset => file.getLineAndCharacterOfPosition(offset))]);
        return;
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(file);
  return positions;
}
