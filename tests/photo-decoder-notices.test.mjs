import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { photoDecoderNoticePlugin } from "../src/lib/photo-decoder-webpack-notice.ts";

const directory = fileURLToPath(new URL("..", import.meta.url));
const file = (name) => readFileSync(new URL("../" + name, import.meta.url));
const expected = file("public/licenses/photo-decoders.txt");
const zlib = file("node_modules/pako/lib/zlib/README");
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");

function compile(items, requireAll = true) {
  const byteMap = new Map(items.flatMap(([assetNames]) => assetNames.map((name) => [name, Buffer.from("body: " + name)])));
  const chunks = items.map(([files, modules]) => ({ files, modules }));
  const filesRead = new Set();
  const updates = [];
  photoDecoderNoticePlugin(requireAll).apply({
    context: directory,
    webpack: {
      Compilation: { PROCESS_ASSETS_STAGE_DEV_TOOLING: 500 },
      sources: { ConcatSource: class {
        constructor(prefix, previous) { this.bytes = Buffer.concat([Buffer.from(prefix), previous.source()]); }
        source() { return this.bytes; }
      } },
    },
    hooks: { thisCompilation: { tap(_name, run) {
      run({
        chunks,
        chunkGraph: { getChunkModulesIterable: (chunk) => chunk.modules },
        fileDependencies: filesRead,
        getAsset: (name) => byteMap.has(name) ? { source: () => byteMap.get(name) } : undefined,
        updateAsset: (name, update) => { updates.push(name); byteMap.set(name, update({ source: () => byteMap.get(name) }).source()); },
        hooks: { processAssets: { tap(options, add) { assert.equal(options.stage, 500); add(); } } },
      });
    } } },
  });
  return { byteMap, updates, filesRead };
}

const h = { resource: "/fixture/node_modules/heic-to/dist/csp/heic-to.js" };
const u = { nameForCondition: () => "/fixture/node_modules/utif2/UTIF.js" };
const p = { resource: "/fixture/node_modules/pako/index.js" };

test("notice is byte-identical and accompanies each affected client asset while unrelated startup stays lean", () => {
  const { byteMap, updates, filesRead } = compile([
    [["app.js"], [{ resource: "/fixture/src/ui.tsx" }]],
    [["heic.js", "heic.css"], [{ resource: "/fixture/src/bridge.js", modules: [h] }]],
    [["tiff.js"], [u]],
    [["pako.js"], [p]],
    [["pako.js"], [p]],
  ]);
  assert.equal(hash(expected), "69195b9a77dc77749f3c4a7e8a9c25b3b7a965526e8338722f4f2820be10425a");
  assert.deepEqual(updates, ["heic.js", "tiff.js", "pako.js"]);
  for (const name of updates) {
    const delivered = byteMap.get(name);
    assert.ok(delivered.toString("utf8").startsWith("/*! Photo decoder license notices and source links"));
    assert.notEqual(delivered.indexOf(expected), -1);
    assert.equal(delivered.indexOf(zlib) !== -1, name !== "heic.js");
    assert.ok(delivered.toString("utf8").endsWith("body: " + name));
  }
  assert.equal(byteMap.get("app.js").toString("utf8"), "body: app.js");
  assert.equal(byteMap.get("heic.css").toString("utf8"), "body: heic.css");
  assert.ok([...filesRead].some((name) => name.endsWith("/node_modules/pako/lib/zlib/README")));
});

test("production build refuses to ship without verifying coverage, while on-demand development accepts partial modules", () => {
  for (const absent of [h, u, p]) {
    const subset = [h, u, p].filter((value) => value !== absent);
    assert.throws(() => compile([[["asset.js"], subset]]), /Cannot verify notice coverage/);
    const dev = compile([[["asset.js"], subset]], false);
    assert.equal(dev.updates.length, 1);
  }
  assert.throws(() => compile([[["no-js.css"], [h, u, p]]]), /Cannot verify notice coverage/);
});
