import assert from 'node:assert/strict';
import test from 'node:test';
import {blockModule} from './listing-block-module.mjs';

const admin = '11111111-1111-4111-8111-111111111111';
const cursor = '22222222-2222-4222-8222-222222222222';

test('the published admin list filters before pagination, with archived rows still inspectable separately', async () => {
  const reads = [];
  const tx = {query: async (sql, params) => { reads.push({sql,params}); return {rows:[]}; }};
  const {PostgresListingManagementStore} = blockModule('postgres-listing-management', {
    './app-session-transaction': {withAppSessionTransaction: async (_db,_token,read,options) => {
      assert.equal(options.requireAdmin,true);
      return read(tx,{id:admin});
    }},
  });
  const store = new PostgresListingManagementStore({});
  assert.deepEqual(await store.list('synthetic',admin,null,true), {items:[],nextCursor:null});
  await store.list('synthetic',admin,cursor,true);
  await store.list('synthetic',admin,null);
  for (const {sql} of reads.slice(0,2)) {
    assert.match(sql,/where l\.status='published' and l\.is_paid and l\.published_at<=statement_timestamp\(\) and l\.expires_at>statement_timestamp\(\)/);
    assert.match(sql,/where l\.status='published'[\s\S]+order by l\.created_at desc,l\.id desc limit 21/);
  }
  assert.deepEqual(reads[1].params,[cursor]);
  assert.match(reads[1].sql,/and \(l\.created_at,l\.id\)<\(select created_at,id from app\.listings where id=\$1::uuid\)/);
  assert.doesNotMatch(reads[2].sql,/l\.status='published'/);
});
