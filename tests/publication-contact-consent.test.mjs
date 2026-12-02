import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {test} from 'node:test';

const {loadLocalPrimaryModule}=createRequire(import.meta.url)('../scripts/local-primary-modules.cjs');
const {listingContactVisibility}=loadLocalPrimaryModule('publication-location-withdrawal');
const {PostgresPublicListingStore}=loadLocalPrimaryModule('postgres-public-listings');

test('listing contacts require independent grants and withdrawals override the rollout mode',()=>{
 const prior=process.env.BLIZHNIY_PUBLICATION_CONTACT_CONSENT;
 try{
  process.env.BLIZHNIY_PUBLICATION_CONTACT_CONSENT='required';
  assert.equal(listingContactVisibility(false),',true as "phoneHidden",true as "messengerHidden"');
  const strict=listingContactVisibility(true);
  assert.match(strict,/scope='phone'\)[\s\S]*'phone',to_jsonb\(l\.contact_phone\)\)\) as "phoneHidden"/);
  assert.match(strict,/scope='messenger'\)[\s\S]*'messenger',to_jsonb\(l\.messenger_url\)\)\) as "messengerHidden"/);
  delete process.env.BLIZHNIY_PUBLICATION_CONTACT_CONSENT;
  const legacy=listingContactVisibility(true);
  assert.ok(legacy.includes("scope='phone'")&&legacy.includes("scope='messenger'"));
  assert.ok(!legacy.includes('publication_is_consented'));
  assert.equal(listingContactVisibility(false),'');
 }finally{
  if(prior===undefined)delete process.env.BLIZHNIY_PUBLICATION_CONTACT_CONSENT;
  else process.env.BLIZHNIY_PUBLICATION_CONTACT_CONSENT=prior;
 }
});

test('required listing contact consent applies to the direct card without exposing contact values on summary surfaces',async()=>{
 const previous=process.env.BLIZHNIY_PUBLICATION_CONTACT_CONSENT;
 const id='00000000-0000-4000-8000-000000000001',queries=[];
 const db={query:async sql=>{queries.push(sql);return{rows:[]};}};
 try{
  delete process.env.BLIZHNIY_PUBLICATION_CONTACT_CONSENT;
  await new PostgresPublicListingStore(db,{enforceLocationWithdrawals:true}).list({ownerId:id});
  const legacy=queries.pop();
  assert.match(legacy,/scope='phone'/);
  assert.match(legacy,/scope='messenger'/);
  assert.doesNotMatch(legacy,/publication_is_consented/);

  process.env.BLIZHNIY_PUBLICATION_CONTACT_CONSENT='required';
  const store=new PostgresPublicListingStore(db,{enforceLocationWithdrawals:true});
  await store.read(id);
  const detail=queries.pop();
  assert.match(detail,/publication_is_consented\('listing',l\.id,l\.author_id,'phone'/);
  assert.match(detail,/publication_is_consented\('listing',l\.id,l\.author_id,'messenger'/);
  await store.list({ownerId:id});
  await store.list();
  await store.readMany([id]);
  for(const sql of queries){
   assert.match(sql,/true as "phoneHidden",true as "messengerHidden"/);
   assert.doesNotMatch(sql,/publication_is_consented\('listing',l\.id,l\.author_id,'(?:phone|messenger)'/);
  }
 }finally{
  if(previous===undefined)delete process.env.BLIZHNIY_PUBLICATION_CONTACT_CONSENT;
  else process.env.BLIZHNIY_PUBLICATION_CONTACT_CONSENT=previous;
 }
});
