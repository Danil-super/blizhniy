import assert from "node:assert/strict";
import { test } from "node:test";
import nextConfig from "../next.config.ts";

const catalogAliases = [
  ["/katalog/sad-i-rasteniya-0", "/katalog/sad-i-rasteniya"],
  [encodeURI("/katalog/dlya-doma-i-dachi/для-дома-и-дачи"), "/katalog/dlya-doma-i-dachi"],
  ["/katalog/zhivotnye/domashnie-pitomtsy-1", "/katalog/zhivotnye/domashnie-pitomtsy"],
  ["/katalog/dlya-doma-i-dachi-0", "/katalog/dlya-doma-i-dachi"],
  ["/katalog/zhivotnye-0", "/katalog/zhivotnye"],
  ["/katalog/dlya-doma-i-dachi/dekor-1", "/katalog/dlya-doma-i-dachi/dekor"],
];

for (const [source, destination] of catalogAliases) {
  test("legacy catalog alias is a single direct permanent redirect: " + source, async () => {
    const redirects = await nextConfig.redirects();
    assert.deepEqual(redirects.filter((rule) => rule.source === source), [
      { source, destination, permanent: true },
    ]);
    assert.ok(!redirects.some((rule) => rule.source === destination),
      "the canonical destination is not itself an exact redirect");
  });
}
