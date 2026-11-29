import { mkdirSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import ts from 'typescript';

export function compileRefundArtifact(root, entries, kind) {
  const sourceRoot = join(root, 'src');
  const outDir = join(root, 'compiled');
  const program = ts.createProgram(entries.map(name => join(sourceRoot, 'lib', name)), {
    target: ts.ScriptTarget.ES2022, lib: ['lib.esnext.d.ts', 'lib.dom.d.ts'], module: ts.ModuleKind.CommonJS,
    moduleResolution: ts.ModuleResolutionKind.Node10, strict: true, esModuleInterop: true, skipLibCheck: true,
    noEmitOnError: true, rewriteRelativeImportExtensions: true, rootDir: sourceRoot, outDir,
    paths: {'@/*': [join(root, 'src/*')]},
  });

  const failed = () => new Error(`Refund ${kind} compilation failed`);
  if (ts.getPreEmitDiagnostics(program).length) throw failed();
  const sources = program.getSourceFiles().filter(file => !file.isDeclarationFile)
    .map(file => relative(sourceRoot, file.fileName).replace(/\.ts$/, '.js')).sort();
  if (sources.some(path => !/^lib\/[a-z0-9-]+\.js$/.test(path))) {
    throw new Error(`Unexpected refund ${kind} source`);
  }

  const output = new Map();
  const emitted = program.emit(undefined, (filename, contents, writeByteOrderMark) => {
    output.set(relative(outDir, filename), (writeByteOrderMark ? '\uFEFF' : '') + contents);
  });
  if (emitted.emitSkipped || emitted.diagnostics.length ||
      output.size !== sources.length || sources.some(name => !output.has(name))) throw failed();

  return {
    sources,
    typescript: ts.version,
    write(destination) {
      mkdirSync(join(destination, 'compiled', 'lib'), {recursive: true});
      for (const name of sources) {
        writeFileSync(join(destination, 'compiled', name), output.get(name), {flag: 'wx'});
      }
    },
  };
}
