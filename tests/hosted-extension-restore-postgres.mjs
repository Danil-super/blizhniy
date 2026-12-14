import assert from 'node:assert/strict';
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
 for (const table of ['users','payment_orders','payment_checkout_intents','payment_fulfillments','payment_reconciliation_jobs','work_publications','applications']) {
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
 await save(source,before);
 await withRestore(before,async db=>{
  await checkStage(db,0,expected);
  await checks(upgraded);
  for(const [index,[file]] of extensions.entries()) {
   await db.query(await readFile(new URL('../database/candidates/'+file+'.sql',import.meta.url),'utf8'));
   await checkStage(db,index+1,expected);
   await checks(upgraded);
  }
  await save(upgraded,after);
 });
 for(const [file,step] of [[after,extensions.length],[before,0]]) {
  await withRestore(file,async db=>{
   await checkStage(db,step,expected);
   await checks(upgraded);
  });
 }
}
