import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const pluginName = "PhotoDecoderNotices";
const expected = new Map([
  ["heic-to", "1.6.7"],
  ["utif2", "4.1.0"],
  ["pako", "1.0.11"],
]);
const noticeRelativePath = "public/licenses/photo-decoders.txt";

// Next supplies its bundled webpack; use only the compiler APIs we need, without a second webpack dependency.
type DecoderModule = {
  resource?: string;
  nameForCondition?: () => string | null;
  modules?: Iterable<DecoderModule>;
};
type Asset = { source(): string | Buffer };
type Chunk = { files: Iterable<string> };
type Compilation = {
  chunks: Iterable<Chunk>;
  chunkGraph: { getChunkModulesIterable(chunk: Chunk): Iterable<DecoderModule> };
  fileDependencies: { add(file: string): void };
  getAsset(name: string): { source: Asset } | undefined;
  updateAsset(name: string, update: (asset: Asset) => Asset): void;
  hooks: { processAssets: { tap(options: { name: string; stage: number }, run: () => void): void } };
};
type Compiler = {
  context: string;
  webpack: {
    Compilation: { PROCESS_ASSETS_STAGE_DEV_TOOLING: number };
    sources: { ConcatSource: new (prefix: string, original: Asset) => Asset };
  };
  hooks: { thisCompilation: { tap(name: string, run: (compilation: Compilation) => void): void } };
};

function decoderPackages(input: Iterable<DecoderModule>): Set<string> {
  const found = new Set<string>();
  const visited = new Set<DecoderModule>();
  function visit(candidate: DecoderModule) {
    if (visited.has(candidate)) return;
    visited.add(candidate);
    const resource = candidate.resource ?? candidate.nameForCondition?.() ?? "";
    const packageName = resource.match(/[/\\]node_modules[/\\](heic-to|utif2|pako)[/\\]/)?.[1];
    if (packageName) found.add(packageName);
    // ConcatenatedModule can hold package modules under an application module.
    for (const child of candidate.modules ?? []) visit(child);
  }
  for (const candidate of input) visit(candidate);
  return found;
}

export function photoDecoderNoticePlugin(requireAll: boolean) {
  return {
    apply(compiler: Compiler) {
      const file = resolve(compiler.context, noticeRelativePath);
      compiler.hooks.thisCompilation.tap(pluginName, (compilation) => {
        compilation.fileDependencies.add(file);
        // Keep the text in the actual executable asset: after minimization, before real content hashing.
        compilation.hooks.processAssets.tap({
          name: pluginName,
          stage: compiler.webpack.Compilation.PROCESS_ASSETS_STAGE_DEV_TOOLING,
        }, () => {
          const seen = new Set<string>();
          const files = new Map<string, boolean>();
          for (const chunk of compilation.chunks) {
            const found = decoderPackages(compilation.chunkGraph.getChunkModulesIterable(chunk));
            if (!found.size) continue;
            const emitted = [...chunk.files].filter((filename) => filename.endsWith(".js") && !!compilation.getAsset(filename));
            const usesTiff = found.has("utif2") || found.has("pako");
            for (const filename of emitted) files.set(filename, usesTiff || files.get(filename) === true);
            if (emitted.length) for (const name of found) seen.add(name);
          }
          if (requireAll && [...expected.keys()].some((name) => !seen.has(name))) {
            throw new Error("Cannot verify notice coverage for every bundled photo decoder");
          }
          if (!files.size) return;
          const original = readFileSync(file, "utf8");
          if (original.includes("*/") || !original.endsWith("\n") ||
              !original.includes("GNU LESSER GENERAL PUBLIC LICENSE") ||
              !original.includes("GNU GENERAL PUBLIC LICENSE")) {
            throw new Error("Invalid photo decoder notices for browser distribution");
          }
          for (const [name, version] of expected) {
            if (!seen.has(name)) continue;
            const pkg = JSON.parse(readFileSync(resolve(compiler.context, "node_modules", name, "package.json"), "utf8"));
            if (pkg.version !== version) throw new Error(`Review notice and corresponding source for ${name} before distributing this version`);
          }
          // The notice begins the chunk on every entry path, including admin, draft and original upload forms.
          const prefix = "/*! Photo decoder license notices and source links (LGPL/GPL, MIT and Zlib)\n" + original + "*/\n";
          const zlibPath = resolve(compiler.context, "node_modules/pako/lib/zlib/README");
          const needsZlib = [...files.values()].some(Boolean);
          const zlib = needsZlib ? readFileSync(zlibPath, "utf8") : "";
          if (needsZlib) {
            compilation.fileDependencies.add(zlibPath);
            if (zlib.includes("*/") || !zlib.includes("Copyright notice:") || !zlib.includes("Jean-loup Gailly")) {
              throw new Error("Missing packaged zlib notice for pako");
            }
          }
          for (const [filename, usesTiff] of files) {
            const banner = usesTiff && zlib ? prefix + "/*! pako zlib notice\n" + zlib + "\n*/\n" : prefix;
            compilation.updateAsset(filename, (asset) => new compiler.webpack.sources.ConcatSource(banner, asset));
          }
        });
      });
    },
  };
}
