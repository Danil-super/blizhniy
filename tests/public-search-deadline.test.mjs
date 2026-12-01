import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {test} from 'node:test';
const {loadLocalPrimaryModule:load}=createRequire(import.meta.url)('../scripts/local-primary-modules.cjs');
const {PostgresPublicSearchStore}=load('postgres-public-search');

test('the search store forwards the original absolute deadline instead of starting a new budget',async()=>{
 const deadline=performance.now()+1000;let received;
 const store=new PostgresPublicSearchStore({readTransaction:async(_,options)=>{received=options;return{items:[],hasMore:false};}});
 assert.deepEqual(await store.search({query:'ремонт',page:1},{timeoutMs:1000,deadline}),{items:[],hasMore:false});
 assert.equal(received.deadline,deadline);assert.equal(received.timeoutMs,1000);
});

test('an invalid or expired search deadline releases admission once without delegating to the database',async()=>{
 for(const deadline of [null,-1,'100',NaN,Infinity,performance.now()-1]){
  let complete=0,reads=0;
  const store=new PostgresPublicSearchStore({readTransaction:()=>{reads++;throw Error('Unexpected DB delegation');}});
  await assert.rejects(store.search({query:'ремонт',page:1},{timeoutMs:1000,deadline,onComplete:()=>complete++}));
  assert.equal(complete,1);assert.equal(reads,0);
 }
});

test('public search retries a missing privacy schema, then shares the positive probe across transaction scopes', async () => {
  let installed = false;
  let privacyProbes = 0;
  let blockProbes = 0;
  const searches = [];
  const store = new PostgresPublicSearchStore({
    readTransaction: work => work({
      query: async sql => {
        if (sql === 'set local jit=off') return { rows: [] };
        if (sql.startsWith('select true as installed where pg_catalog.to_regnamespace(')) {
          privacyProbes += 1;
          return { rows: installed ? [{ installed: true }] : [] };
        }
        if (sql.includes("to_regclass('app.listing_blocks')")) {
          blockProbes += 1;
          return { rows: [{ installed: false }] };
        }
        if (sql.includes("to_regnamespace('app_publication_restriction')")) return { rows: [{ installed: false }] };
        assert.match(sql, /app\.listings/);
        searches.push(sql);
        return { rows: [] };
      },
    }),
  });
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
  assert.deepEqual(searches.map(sql => sql.includes('app_publication_privacy')), [false, true, true, true]);
});
