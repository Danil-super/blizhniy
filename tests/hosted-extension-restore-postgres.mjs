import {checkReporting} from './reporting-postgres.mjs';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import pg from 'pg';

// Only called by the isolated PG18 release fixture. The source stays read-only
// for the entire rehearsal, including recovery to a separate, empty database.
const extensions = [
 ['0110-editorial-marquee','app_editorial'],
 ['0111-payment-offer','app_payment_terms'],
 ['0112-account-erasure','app_erasure'],
 ['0113-payment-webhook-wake','payment_wake'],
 ['0114-application-removal','application_inbox'],
];

async function fingerprint(db) {
 const result = {};
 for (const table of ['users','payment_orders','payment_checkout_intents','payment_fulfillments','payment_reconciliation_jobs','work_publications','applications','tariffs','service_publications']) {
  const {rows:[row]} = await db.query(`select count(*)::int as total,
   md5(string_agg(to_jsonb(t)::text, E'\\n' order by to_jsonb(t)::text collate "C")) as digest from app.${table} t`);
  result[table] = row;
 }
 return result;
}

async function checkStage(db, step, expected) {
 const {rows} = await db.query(`select name, has_schema_privilege('blizhniy_runtime',name,'USAGE') as granted
   from unnest($1::text[]) name where to_regnamespace(name) is not null order by name`,
   [extensions.map(([,schema])=>schema)]);
 assert.deepEqual(rows, extensions.slice(0,step).map(([,schema])=>schema).sort().map(name=>({name,granted:true})));
 assert.deepEqual(await fingerprint(db),expected);
}

export async function testExtensionRestore({admin,source,sourceDb,docker,container,config,checks,roles}) {
 const expected = await fingerprint(sourceDb);
 assert.ok(expected.users.total>0 && expected.payment_orders.total>0 && expected.work_publications.total>0);
 assert.ok(expected.tariffs.total>0 && expected.service_publications.total>0);
 await checkStage(sourceDb,0,expected);
 // The container's PostgreSQL filesystem is limited. Keep a single scratch
 // database and restore the exact same pre-upgrade archive for fallback.
 const upgraded='fixture_extension_upgrade';
 const save=(from,file)=>docker(['exec',container,'pg_dump','--format=custom','--username=postgres','--dbname='+from,'--file='+file]);
 async function withRestore(file,check) {
  await admin.query('checkpoint');
  await admin.query('create database '+upgraded+' template template0');
  const db=new pg.Pool({...config,database:upgraded,max:1});
  try {
   await admin.query('revoke all on database '+upgraded+' from public');
   for(const role of roles) await admin.query('grant connect on database '+upgraded+' to '+role);
   await docker(['exec',container,'pg_restore','--single-transaction','--exit-on-error','--username=postgres','--dbname='+upgraded,file]);
   await check(db);
  } finally {
   await db.end();
   await admin.query('drop database fixture_extension_upgrade');
  }
 }
 const before='/tmp/fixture-before.dump',after='/tmp/fixture-after.dump';
 const old='/tmp/fixture-before-self-erasure.dump';
 const subject=randomUUID(),key=randomBytes(32).toString('hex'),email=subject+'@test.invalid';
 const receipts=async db=>(await db.query("select encode(subject_hash,'hex') as digest from app_erasure.receipts order by subject_hash")).rows.map(row=>row.digest);
 // This process keeps the exact current set outside the database being restored.
 // Never import a ledger from the old dump as proof of the most recent deletion.
 let current;
 async function checkIdentity(db,count){
  for(const table of ['users','sessions','password_recoveries','cabinet_profiles']){
   const column=table==='users'?'id':'user_id';
   assert.equal((await db.query(`select 1 from app.${table} where ${column}=$1`,[subject])).rowCount,count,table);
  }
 }
 await save(source,before);
 // View counting can ship independently of the other pending extensions.
 // Rehearse that path both alone and with account erasure still deferred.
 const views='/tmp/fixture-with-work-views.dump';
 const viewer=randomBytes(32);
 const target=(await sourceDb.query(`select kind,id,author_id from app.work_publications
  where status='published' and published_at<=statement_timestamp() and expires_at>statement_timestamp()
    and deleted_at is null order by id limit 1`)).rows[0];
 assert.ok(target,'the restore fixture needs a published work item');
 const other=(await sourceDb.query('select id from app.users where id<>$1 order by id limit 1',[target.author_id])).rows[0];
 assert.ok(other);
 const visit=[target.kind,target.id,viewer];
 async function checkStoredVisit(db){
  const client=await db.connect();
  try{
   await client.query('begin');
   await client.query('set local role blizhniy_runtime');
   const total=async actor=>(await client.query(
    'select app_work_views.owner_total($1,$2,$3)::int as n',[target.kind,target.id,actor])).rows[0].n;
   assert.equal(await total(target.author_id),1);
   assert.equal(await total(other.id),null);
   await client.query('select app_work_views.record_view($1,$2,$3,null)',visit);
   assert.equal(await total(target.author_id),1);
   await client.query('select app_work_views.record_view($1,$2,$3,null)',[target.kind,target.id,randomBytes(32)]);
   assert.equal(await total(target.author_id),2);
  }finally{
   try{await client.query('rollback');}finally{client.release();}
  }
 }
 async function checkViews(db){
  const {rows:[rights]}=await db.query(`select
   has_schema_privilege('blizhniy_runtime','app_work_views','USAGE') as access,
   has_function_privilege('blizhniy_runtime','app_work_views.record_view(text,uuid,bytea,uuid)','EXECUTE') as record,
   has_function_privilege('blizhniy_runtime','app_work_views.owner_total(text,uuid,uuid)','EXECUTE') as total,
   has_any_column_privilege('blizhniy_runtime','app_work_views.visits','SELECT,INSERT,UPDATE') as direct,
   to_regnamespace('app_erasure') is not null as erasure`);
  assert.deepEqual(rights,{access:true,record:true,total:true,direct:false,erasure:false});
  assert.equal((await db.query('select count(*)::int as n from app_work_views.visits')).rows[0].n,1,
   'restore must exercise a populated view counter');
  const {rows:[addons]}=await db.query(`select
   has_function_privilege('blizhniy_runtime','app_test_payment_return.prioritize(uuid,uuid)','EXECUTE') as wake,
   has_function_privilege('blizhniy_runtime','app_owner_lifecycle.enqueue_expiry_notices()','EXECUTE') as reminders,
   to_regprocedure('app_payment_admin.find_order(text,uuid,text,text,text,uuid,boolean)') is not null as lookup`);
  assert.deepEqual(addons,{wake:true,reminders:false,lookup:true});
  await checkStoredVisit(db);
  assert.deepEqual(await fingerprint(db),expected);
  await checks(upgraded);
 }
 await withRestore(before,async db=>{
  // Match the installed add-ons, including the historical, disabled reminder.
  // Never run the reminder function or start its timer in this rehearsal.
  for(const file of ['0104-test-payment-return-followup','0106-placement-expiry-notices','0115-work-publication-views']){
   await db.query(await readFile(new URL('../database/candidates/'+file+'.sql',import.meta.url),'utf8'));
  }
  await db.query('select app_work_views.record_view($1,$2,$3,null)',visit);
  await checkViews(db);
  for(const [file,schema] of extensions){
   if(schema!=='app_erasure')await db.query(await readFile(new URL('../database/candidates/'+file+'.sql',import.meta.url),'utf8'));
  }
  await checkViews(db);
  await db.query(await readFile(new URL('../database/candidates/0116-platform-reporting.sql',import.meta.url),'utf8'));
  await db.query(await readFile(new URL('../database/candidates/0117-checkout-stages.sql',import.meta.url),'utf8'));
  await checkReporting(db);
  await checks(upgraded);
  await save(upgraded,views);
 });
 await withRestore(views,checkViews);
 await withRestore(views,checkReporting);
 await withRestore(before,async db=>{
  assert.equal((await db.query("select to_regnamespace('app_work_views') as views")).rows[0].views,null);
  await checkStage(db,0,expected);
  await checks(upgraded);
  for(const [index,[file]] of extensions.entries()) {
   await db.query(await readFile(new URL('../database/candidates/'+file+'.sql',import.meta.url),'utf8'));
   await checkStage(db,index+1,expected);
   await checks(upgraded);
  }
  await save(upgraded,after);
  const hash='scrypt$131072$8$1$'+'0'.repeat(32)+'$'+'0'.repeat(128);
  await db.query('insert into app.users(id,email,password_hash,email_verified_at) values($1,$2,$3,clock_timestamp())',[subject,email,hash]);
  await db.query("insert into app.sessions(token_hash,user_id,scope,auth_version) values($1,$2,'app',0)",[key,subject]);
  await db.query('insert into app.password_recoveries(token_hash,user_id,email,auth_version) values($1,$2,$3,0)',[randomBytes(32).toString('hex'),subject,email]);
  await db.query('insert into app.cabinet_profiles(user_id,profile) values($1,$2)',[subject,{name:'Проверка восстановления'}]);
  await save(upgraded,old);
  assert.equal((await db.query('select app_erasure.erase_self($1,$2,0,$3) as result',[key,subject,hash])).rows[0].result,'deleted');
  await checkIdentity(db,0);
  current=await receipts(db);
  assert.equal(current.length,1);
 });
 await withRestore(old,async db=>{
  await checkIdentity(db,1);
  assert.deepEqual(await receipts(db),[]);
  const replay=async()=>{
   const client=await db.connect();
   try{
    await client.query('begin');
    const {rows}=await client.query(`select id from app.users
     where encode(sha256(uuid_send(id)),'hex')=any($1::text[]) order by id for update`,[current]);
    for(const {id} of rows){
     const {rows:[result]}=await client.query('select app_erasure.erase_unlinked($1) as removed',[id]);
     if(!result.removed)throw Error('Restored subject requires review');
    }
    assert.deepEqual(await receipts(client),current);
    await checkIdentity(client,0);
    await client.query('commit');
    return rows.length;
   }catch(error){await client.query('rollback');throw error;}
   finally{client.release();}
  };
  await db.query('update app.users set is_blocked=true where id=$1',[subject]);
  await assert.rejects(replay(),/Restored subject requires review/);
  await checkIdentity(db,1);
  await db.query('update app.users set is_blocked=false where id=$1',[subject]);
  assert.equal(await replay(),1);
  assert.equal(await replay(),0);
  await checkStage(db,extensions.length,expected);
  await checks(upgraded);
 });
 for(const [file,step] of [[after,extensions.length],[before,0]]) {
  await withRestore(file,async db=>{
   await checkStage(db,step,expected);
   await checks(upgraded);
  });
 }
}
