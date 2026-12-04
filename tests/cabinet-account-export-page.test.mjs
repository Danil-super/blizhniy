import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ts from 'typescript';

const require = createRequire(import.meta.url);
const source = readFileSync(new URL('../src/app/cabinet/moi-dannye/page.tsx', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
}).outputText;

function loadPage(approved) {
  const exports = {};
  const modules = {
    'next/link': ({ href, children }) => React.createElement('a', { href }, children),
    'next/navigation': { redirect: destination => { throw new Error(destination); } },
    '@/components/SiteHeader': { SiteHeader: () => null },
    '@/lib/legal-documents': { supportEmail: 'support@example.invalid' },
    '@/components/cabinet/AccountExportTrial': { AccountExportTrial: () => 'Виджет готового архива' },
    '@/lib/production-account-export-trial': { approvedAccountExportEnabled: () => approved },
  };
  runInNewContext(compiled, { exports, require: name => modules[name] ?? require(name) });
  return exports.default;
}

test('old account data page redirects to support when approved downloads are disabled', () => {
  assert.throws(loadPage(false), { message: '/legal/privacy#obrashcheniya' });
});

test('approved account data page still offers the prepared archive and support contact', () => {
  const html = renderToStaticMarkup(React.createElement(loadPage(true)));
  assert.match(html, /Виджет готового архива/);
  assert.match(html, /href="mailto:support@example\.invalid"/);
});
