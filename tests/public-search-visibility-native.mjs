import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { extname } from 'node:path';
import { test } from 'node:test';

const library = new URL('../src/lib/', import.meta.url);
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL?.startsWith(library.href) && specifier.startsWith('./') && !extname(specifier)) {
      const qualified = new URL(specifier + '.ts', context.parentURL);
      if (qualified.href.startsWith(library.href) && existsSync(qualified)) return next(qualified.href, context);
    }
    return next(specifier, context);
  },
});
let PostgresPublicSearchStore;
try {
  ({ PostgresPublicSearchStore } = await import('../src/lib/postgres-public-search.ts'));
} finally {
  hooks.deregister();
}

test('public search retries a missing privacy schema and shares an available probe across transactions', async () => {
  let installed = false;
  let privacyProbes = 0;
  let blockProbes = 0;
  const searches = [];
  const db = {
    readTransaction: work => work({
      query: async sql => {
        if (sql === 'set local jit=off') return { rows: [] };
        if (sql.startsWith('select true as installed where pg_catalog.to_regnamespace(')) {
          privacyProbes++;
          return { rows: installed ? [{ installed: true }] : [] };
        }
        if (sql.includes("to_regclass('app.listing_blocks')")) {
          blockProbes++;
          return { rows: [{ installed: false }] };
        }
        if (sql.includes("to_regnamespace('app_publication_restriction')")) return { rows: [{ installed: false }] };
        assert.match(sql, /app\.listings/);
        searches.push(sql);
        return { rows: [] };
      },
    }),
  };
  const store = new PostgresPublicSearchStore(db);
  const input = { query: 'ремонт', page: 1 };
  const empty = { items: [], hasMore: false };
  assert.deepEqual(await store.search(input), empty);
  assert.equal(privacyProbes, 1);
  installed = true;
  assert.deepEqual(await store.search(input, { verifyListingBlocks: true }), empty);
  assert.deepEqual(await store.search(input), empty);
  assert.deepEqual(await store.search(input, { verifyListingBlocks: true }), empty);
  assert.equal(privacyProbes, 2);
  assert.equal(blockProbes, 2);
  assert.doesNotMatch(searches[0], /app_publication_privacy/);
  assert.ok(searches.slice(1).every(sql => /app_publication_privacy/.test(sql)));
});
