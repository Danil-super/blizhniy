import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {test} from 'node:test';

const {loadLocalPrimaryModule}=createRequire(import.meta.url)('../scripts/local-primary-modules.cjs');
const {locationWithdrawalColumn}=loadLocalPrimaryModule('publication-location-withdrawal');
const {PostgresPublicListingStore}=loadLocalPrimaryModule('postgres-public-listings');
const {PostgresPublicWorkStore}=loadLocalPrimaryModule('postgres-public-work');
const {PostgresPublicServiceStore}=loadLocalPrimaryModule('postgres-public-service');

test('required location consent gates each anonymous projection and hides locations without the base schema',()=>{
 const prior=process.env.BLIZHNIY_PUBLICATION_LOCATION_CONSENT;
 process.env.BLIZHNIY_PUBLICATION_LOCATION_CONSENT='required';
 try{
  for (const [alias,kind] of [['l',"'listing'"],['w','w.kind'],['s','s.kind']]){
   assert.equal(locationWithdrawalColumn(alias,false),',true as "locationWithdrawn"');
   const projection=locationWithdrawalColumn(alias,true);
   assert.ok(projection.includes(`not app_publication_privacy.location_is_consented(${kind},${alias}.id,`));
   assert.ok(projection.includes("scope='location'"));
  }
 }finally{
  if(prior===undefined)delete process.env.BLIZHNIY_PUBLICATION_LOCATION_CONSENT;
  else process.env.BLIZHNIY_PUBLICATION_LOCATION_CONSENT=prior;
 }
});

test('required exact location consent applies to the individual card across every public store',async()=>{
 const previous=process.env.BLIZHNIY_PUBLICATION_LOCATION_CONSENT;
 const id='00000000-0000-4000-8000-000000000001',queries=[];
 const db={query:async sql=>{queries.push(sql);return{rows:[]};}};
 const options={enforceLocationWithdrawals:true};
 try{
  delete process.env.BLIZHNIY_PUBLICATION_LOCATION_CONSENT;
  await new PostgresPublicListingStore(db,options).list({ownerId:id});
  await new PostgresPublicWorkStore(db,options).list('vacancy');
  await new PostgresPublicServiceStore(db,options).list('specialist');
  for(const sql of queries.splice(0)){
   assert.match(sql,/scope='location'/);
   assert.doesNotMatch(sql,/location_is_consented/);
  }
  process.env.BLIZHNIY_PUBLICATION_LOCATION_CONSENT='required';
  const listing=new PostgresPublicListingStore(db,options);
  const work=new PostgresPublicWorkStore(db,options);
  const service=new PostgresPublicServiceStore(db,options);
  await listing.read(id);
  await work.read('vacancy',id);
  await work.read('workRequest',id);
  await service.read('specialist',id);
  for(const sql of queries.splice(0))assert.match(sql,/app_publication_privacy\.location_is_consented\(/);

  await listing.list({ownerId:id});
  await listing.list();
  await listing.readMany([id]);
  await work.list('vacancy');
  await work.list('workRequest');
  await work.readMany([id]);
  await service.list('specialist');
  await service.readMany([id]);
  await service.professionPage(id);
  for(const sql of queries){
   assert.match(sql,/true as "locationWithdrawn"/);
   assert.doesNotMatch(sql,/location_is_consented/);
  }
 }finally{
  if(previous===undefined)delete process.env.BLIZHNIY_PUBLICATION_LOCATION_CONSENT;
  else process.env.BLIZHNIY_PUBLICATION_LOCATION_CONSENT=previous;
 }
});
