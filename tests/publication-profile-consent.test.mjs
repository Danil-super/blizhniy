import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {test} from 'node:test';

const {loadLocalPrimaryModule}=createRequire(import.meta.url)('../scripts/local-primary-modules.cjs');
const {publicProfileNameSql,publicAvatarSql}=loadLocalPrimaryModule('publication-location-withdrawal');
const {PostgresPublicListingStore}=loadLocalPrimaryModule('postgres-public-listings');
const {PostgresPublicServiceStore}=loadLocalPrimaryModule('postgres-public-service');
const {buildPublicSearchSql}=loadLocalPrimaryModule('public-search-sql');

test('public profile values default to hidden in the new mode and saved withdrawals apply in both modes',()=>{
 const prior=process.env.BLIZHNIY_PUBLICATION_PROFILE_CONSENT;
 try{
  process.env.BLIZHNIY_PUBLICATION_PROFILE_CONSENT='required';
  assert.equal(publicProfileNameSql('l',false),'null');
  assert.equal(publicProfileNameSql('s',false),'null');
  assert.equal(publicAvatarSql(false),"''");
  assert.match(publicProfileNameSql('l',true),/scope='name'[\s\S]+publication_is_consented\('listing',l\.id,l\.author_id,'name'/);
  assert.match(publicProfileNameSql('s',true),/scope='name'[\s\S]+publication_is_consented\(s\.kind,s\.id,s\.author_id,'name'/);
  assert.match(publicAvatarSql(true),/scope='avatar'[\s\S]+publication_is_consented\(s\.kind,s\.id,s\.author_id,'avatar',[\s\S]+avatar_facts/);
  delete process.env.BLIZHNIY_PUBLICATION_PROFILE_CONSENT;
  assert.match(publicProfileNameSql('s',true),/scope='name'/);
  assert.match(publicAvatarSql(true),/scope='avatar'/);
  assert.ok(!publicAvatarSql(true).includes('publication_is_consented'));
 }finally{
  if(prior===undefined)delete process.env.BLIZHNIY_PUBLICATION_PROFILE_CONSENT;
  else process.env.BLIZHNIY_PUBLICATION_PROFILE_CONSENT=prior;
 }
});

test('required profile consent keeps names and avatar within the individual publication',async()=>{
 const previous=process.env.BLIZHNIY_PUBLICATION_PROFILE_CONSENT;
 const id='00000000-0000-4000-8000-000000000001',queries=[];
 const db={query:async sql=>{queries.push(sql);return{rows:[]};}};
 const listing=new PostgresPublicListingStore(db,{enforceLocationWithdrawals:true});
 const service=new PostgresPublicServiceStore(db,{enforceLocationWithdrawals:true,specialistProfileIdentity:true});
 const search=()=>buildPublicSearchSql({query:'Технический специалист',page:1},
  {listing:listing.searchScope(),work:{source:'from app.work_publications w',eligible:'true'},service:service.searchScope()},
  null,false,true).text;
 try{
  delete process.env.BLIZHNIY_PUBLICATION_PROFILE_CONSENT;
  await listing.list({ownerId:id});
  assert.match(queries.pop(),/profile\.profile->>'name'[\s\S]+as "authorName"/);
  await service.list('specialist');
  assert.match(queries.pop(),/'publicName',case when exists/);
  assert.match(search(),/select coalesce\(case when exists/);

  process.env.BLIZHNIY_PUBLICATION_PROFILE_CONSENT='required';
  await listing.read(id);
  assert.match(queries.pop(),/publication_is_consented\('listing',l\.id,l\.author_id,'name'/);
  await listing.list({ownerId:id});
  await listing.list();
  await listing.readMany([id]);
  for(const sql of queries.splice(0)){
   assert.match(sql,/null::text as "authorName"/);
   assert.doesNotMatch(sql,/profile\.profile->>'name'/);
  }
  await service.read('specialist',id);
  const detail=queries.pop();
  assert.match(detail,/publication_is_consented\(s\.kind,s\.id,s\.author_id,'name'/);
  assert.match(detail,/publication_is_consented\(s\.kind,s\.id,s\.author_id,'avatar'/);
  await service.list('specialist');
  await service.readMany([id]);
  await service.professionPage(id);
  for(const sql of queries.splice(0)){
   assert.match(sql,/'publicName',null::text[\s\S]+'avatarDataUrl',''/);
   assert.doesNotMatch(sql,/publication_is_consented\(s\.kind,s\.id,s\.author_id,'(?:name|avatar)'/);
  }
  assert.doesNotMatch(search(),/profile\.profile->>'name'/);
 }finally{
  if(previous===undefined)delete process.env.BLIZHNIY_PUBLICATION_PROFILE_CONSENT;
  else process.env.BLIZHNIY_PUBLICATION_PROFILE_CONSENT=previous;
 }
});
