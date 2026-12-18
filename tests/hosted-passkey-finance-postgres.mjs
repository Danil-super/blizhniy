import assert from 'node:assert/strict';
import {createHash,randomBytes,randomUUID} from 'node:crypto';
import {createRequire} from 'node:module';
import {mkdtemp,readFile,rm,symlink,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import pg from 'pg';
import {getAdminPasskeyMigrations} from '../scripts/admin-user-access-release.mjs';
import {verifyAdminPasskeyDatabase} from '../scripts/admin-passkey-verifier-role.mjs';
import {buildUserAccessOperator} from '../scripts/build-user-access-operator.mjs';
import {buildPublicationRestrictionOperator} from '../scripts/build-publication-restriction-operator.mjs';
import {getHostedPublicationRestrictionUpgradeSql,getHostedRefundReleasePlan,getRegisteredTestPaymentUpgradeSql} from '../scripts/publication-test-release-plan.mjs';

export async function testHostedPasskeyFinance(t,{admin,config,docker,container,PostgresDatabase,profiles,load}){
 const migrations=getAdminPasskeyMigrations().map(({name,sha256})=>({name,sha256}));
 const directory=await mkdtemp(join(tmpdir(),'blizhniy-guarded-operator-'));
 t.after(()=>rm(directory,{recursive:true,force:true}));
 const output=join(directory,'operator');
 const hosted='passkey-tariffs',manifest=buildUserAccessOperator(output,{hosted});
 assert.deepEqual(manifest.passkeyMigrations,migrations);
 const connect=(database,credentials)=>new PostgresDatabase(new pg.Pool({...config,...credentials,database,max:1}));
 const restored='hosted_passkey_restored';
 const verify=async (database,expectRejection=false)=>{
  for(const {role,password,verify} of profiles){
   const db=connect(database,{user:role,password});
   try{
    const check=()=>verify(db,database);
    if(expectRejection)await assert.rejects(check(),/preflight failed/);
    else await check();
   }finally{await db.close();}
  }
 };
 await verify(config.database);
 const verifier='blizhniy_passkey_verifier',role='blizhniy_user_operator';
 const verifierPassword=randomBytes(32).toString('hex'),operatorPassword=randomBytes(32).toString('hex');
 await admin.query('create role '+verifier+' login noinherit connection limit 4 password '+pg.escapeLiteral(verifierPassword));
 await admin.query('alter role '+role+' password '+pg.escapeLiteral(operatorPassword));
 await admin.query('grant connect on database "'+config.database+'" to '+verifier);
 const upgrade=await readFile(join(output,'database','admin-passkey-upgrade.sql'),'utf8');
 const apply=async sql=>{
  const client=await admin.connect();
  try{await client.query(sql);}catch(error){await client.query('rollback');throw error;}finally{client.release();}
 };
 await assert.rejects(apply(upgrade.replace(/\ncommit;\n$/,'\nselect 1/0;\ncommit;\n')),{code:'22012'});
 assert.equal((await admin.query("select to_regnamespace('app_admin_passkey') as namespace")).rows[0].namespace,null);
 await verify(config.database);
 await apply(upgrade);
 await admin.query('create database hosted_passkey_restored template template0');
 await admin.query('revoke all on database hosted_passkey_restored from public');
 for(const login of [...profiles.map(profile=>profile.role),role,verifier,'blizhniy_reconciliation_operator','blizhniy_reconciliation_monitor'])
  await admin.query('grant connect on database hosted_passkey_restored to '+login);
 await docker(['exec',container,'bash','-euo','pipefail','-c',
  'pg_dump --format=custom --username=postgres --dbname="$1" | pg_restore --single-transaction --exit-on-error --username=postgres --dbname="$2"',
  'restore-fixture',config.database,restored]);
 await verify(config.database);
 await verify(restored);
 const alter=statement=>admin.query('alter table app_admin_passkey.challenges '+statement);
 await alter('add column fixture_user uuid references app.users(id)');
 try{await verify(config.database,true);}
 finally{await alter('drop column fixture_user');}
 await verify(config.database);
 await t.test('the packaged guarded operator and verifier preserve role boundaries on the restored schema',async t=>{
  await symlink(fileURLToPath(new URL('../node_modules',import.meta.url)),join(output,'node_modules'),'dir');
  const script=name=>import(pathToFileURL(join(output,'scripts',name)).href);
  const {verifyUserAccessDatabase}=await script('user-access-role.mjs');
  const {startLocalAdminOperator}=await script('local-admin-operator.mjs');
  const credentials={user:role,password:operatorPassword};
  const operator=connect(config.database,credentials);
  t.after(()=>operator.close());
  const check=()=>verifyUserAccessDatabase(operator,{database:config.database,hosted});
  await check();
  await assert.rejects(verifyUserAccessDatabase(operator,{database:config.database,hosted:'tariffs'}),/preflight failed/);
  for(const database of [config.database,restored]){
   const db=connect(database,{user:verifier,password:verifierPassword});
   try{await verifyAdminPasskeyDatabase(db,{database});}finally{await db.close();}
  }
  const restoredOperator=connect(restored,credentials);
  try{await verifyUserAccessDatabase(restoredOperator,{database:restored,hosted});}finally{await restoredOperator.close();}
  const path=join(output,'database/candidates/0090-user-access-passkey.sql'),bytes=await readFile(path);
  await writeFile(path,Buffer.concat([bytes,Buffer.from('\n-- fixture drift\n')]));
  try{await assert.rejects(check(),/preflight failed/);}finally{await writeFile(path,bytes);}
  const legacy='app_admin.user_access_before_passkey(text,uuid,text,uuid,uuid,bigint,text,boolean,text)';
  await admin.query('grant execute on function '+legacy+' to '+role);
  try{await assert.rejects(check(),/preflight failed/);}
  finally{await admin.query('revoke execute on function '+legacy+' from '+role);}
  await admin.query('grant usage on schema app_admin_passkey to blizhniy_runtime;grant insert on app_admin_passkey.user_access_permits to blizhniy_runtime');
  try{await assert.rejects(check(),/preflight failed/);}
  finally{await admin.query('revoke insert on app_admin_passkey.user_access_permits from blizhniy_runtime;revoke usage on schema app_admin_passkey from blizhniy_runtime');}
  const {PostgresAdminUserAccess}=createRequire(join(output,'package.json'))('./compiled/lib/postgres-admin-user-access.js');
  const store=new PostgresAdminUserAccess(operator);
  const daemon=await startLocalAdminOperator({async execute(token,command){await check();return store.execute(token,command);},close:async()=>{}});
  try{
   const {hashSessionToken}=load('identity');
   const send=load('local-user-access-operator-client').callLocalUserAccessOperator;
   const actor=randomUUID(),target=randomUUID(),token=randomBytes(32).toString('hex'),session=hashSessionToken(token);
   const passwordHash='scrypt$131072$8$1$'+'0'.repeat(32)+'$'+'0'.repeat(128);
   await admin.query(`insert into app.users(id,email,password_hash,role,email_verified_at)
    values($1,$3,$5,'admin',clock_timestamp()),($2,$4,$5,'user',clock_timestamp())`,
    [actor,target,actor+'@fixture.invalid',target+'@fixture.invalid',passwordHash]);
   await admin.query("insert into app.sessions(token_hash,user_id,auth_version) values($1,$2,0)",[session,actor]);
   const input={targetId:target,id:randomUUID(),expectedVersion:'0',role:'user',isBlocked:true,reason:'Синтетическая проверка доступа'};
   const change={action:'change',expectedAdminId:actor,input};
   await assert.rejects(send(daemon.socketPath,token,change),{code:'PASSKEY_REQUIRED'});
   const key=randomBytes(32).toString('base64url');
   await admin.query('insert into app_admin_passkey.credentials(id,admin_id,user_handle,public_key,counter) values($1,$2,$1,$3,0)',
    [key,actor,randomBytes(32)]);
   await admin.query(`insert into app_admin_passkey.user_access_permits(session_hash,auth_version,credential_id,command,expires_at)
    values($1,0,$2,$3,clock_timestamp()+interval '30 seconds')`,
    [session,key,JSON.stringify([actor,target,input.id,input.expectedVersion,input.role,input.isBlocked,input.reason])]);
   const changed=await send(daemon.socketPath,token,change);
   assert.equal(changed.user.isBlocked,true);
   await assert.rejects(send(daemon.socketPath,token,change),{code:'PASSKEY_REQUIRED'});
   const recovered=await send(daemon.socketPath,token,{action:'recover',expectedAdminId:actor,targetId:target,id:input.id});
   assert.deepEqual(recovered.receipt,changed.receipt);
  }finally{await daemon.close();}
 });
 await t.test('guarded TEST refunds verify a browser key before mutations and read the committed result',async()=>{
  const {testHostedRefundPasskey}=await import('./hosted-refund-passkey-postgres.mjs');
  await testHostedRefundPasskey({admin,config,load,directory,PostgresDatabase,profiles,verifierPassword});
 });
 await t.test('restriction delivery upgrade admits exact packaged roles and survives a logical restore',async restrictions=>{
  const owner=new pg.Pool({...config,database:restored,max:1});
  const restore='blizhniy_prod';
  const options={hostedRefunds:true,merchant:{shopId:'900000001',isTest:true,marqueeRefunds:true,specialistRefunds:true}};
  const extended=[profiles[0]];
  for(const [kind,verify] of [
   ['worker','verifyRefundWorkerDatabase'],
   ['operator','verifyRefundOperatorDatabase'],
  ]){
   const profile=profiles.find(profile=>profile.kind===kind),build=profile.build;
   const destination=join(directory,'publication-restriction-'+kind);
   assert.equal(build(destination,{schema:95}).schema,95);
   const api=await import(pathToFileURL(join(destination,'scripts/refund-'+kind+'-role.mjs')).href);
   extended.push({...profile,verify:(db,database)=>api[verify](db,{...options,database})});
  }
  const api=await import(pathToFileURL(join(output,'scripts/user-access-role.mjs')).href);
  extended.push({role,password:operatorPassword,verify:(db,database)=>api.verifyUserAccessDatabase(db,{database,hosted})});
  const check=async(database,admitted=true)=>{
   for(const {role:user,password,verify} of extended){
    const db=connect(database,{user,password});
    try{
     if(admitted)await verify(db,database);
     else await assert.rejects(verify(db,database),/preflight failed/);
    }finally{await db.close();}
   }
  };
  try{
   await check(restored);
   // This clone has only the earlier synthetic 0093 data, outside the hosted journal.
   await owner.query('drop schema app_publication_restriction cascade');
   await owner.query('create role blizhniy_publication_operator nologin noinherit connection limit 4');
   const sql=getHostedPublicationRestrictionUpgradeSql();
   await assert.rejects(owner.query(sql.replace(/\ncommit;\n$/,'\nselect 1/0;\ncommit;\n')),{code:'22012'});
   await owner.query('rollback');
   assert.equal((await owner.query("select to_regnamespace('app_publication_restriction') as schema")).rows[0].schema,null);
   await check(restored);
   await owner.query(sql);
   const expected=getHostedRefundReleasePlan(95).map(({name,sha256})=>({name,sha256}));
   assert.deepEqual((await owner.query('select name,sha256 from blizhniy_meta.migrations order by name')).rows,expected);
   await check(restored);
   const signature='app_response.deliver(uuid,uuid)';
   await owner.query('alter function '+signature+' set search_path=pg_catalog,pg_temp');
   try{await check(restored,false);}finally{await owner.query('alter function '+signature+' set search_path=pg_catalog');}
   await owner.query('grant select(case_id) on app_publication_restriction.restrictions to blizhniy_runtime');
   try{await check(restored,false);}finally{await owner.query('revoke select(case_id) on app_publication_restriction.restrictions from blizhniy_runtime');}
   await assert.rejects(owner.query(sql),{code:'55000'});
   await owner.query('rollback');
   const moderation=join(directory,'publication-moderation');
   const manifest=buildPublicationRestrictionOperator(moderation);
   const verifyPasskey=async database=>{
    const db=connect(database,{user:verifier,password:verifierPassword});
    try{await verifyAdminPasskeyDatabase(db,{database});}finally{await db.close();}
   };
   const packagedSql=async(name,expectedDigest)=>{
    const sql=await readFile(join(moderation,'database/candidates',name),'utf8');
    assert.equal(createHash('sha256').update(sql).digest('hex'),expectedDigest);
    return sql;
   };
   const withdrawal=await packagedSql('0096-publication-location-withdrawals.sql',manifest.locationWithdrawal.migrationSha256);
   const consent=await packagedSql('0097-publication-location-consent.sql',manifest.locationConsent.migrationSha256);
   assert.match(consent,/\ncommit;\n$/);
   await owner.query(withdrawal);
   await assert.rejects(owner.query(consent.replace(/\ncommit;\n$/,'\nselect 1/0;\ncommit;\n')),{code:'22012'});
   await owner.query('rollback');
   const privacyState=async db=>(await db.query(`select
    to_regclass('app_publication_privacy.location_withdrawals') is not null as withdrawals,
    to_regclass('app_publication_privacy.publication_consents') is not null as consents`)).rows[0];
   assert.deepEqual(await privacyState(owner),{withdrawals:true,consents:false});
   await check(restored);
   await verifyPasskey(restored);
   const inserted=await owner.query(`insert into app_publication_privacy.location_withdrawals(kind,publication_id,scope)
    select kind,id,'location' from app.work_publications where kind in ('vacancy','workRequest') and deleted_at is null order by id limit 1`);
   assert.equal(inserted.rowCount,1);
   const withdrawalLedger='select kind,publication_id,scope,withdrawn_at from app_publication_privacy.location_withdrawals';
   const withdrawals=(await owner.query(withdrawalLedger)).rows;
   await owner.query(consent);
   assert.deepEqual(await privacyState(owner),{withdrawals:true,consents:true});
   assert.deepEqual((await owner.query(withdrawalLedger)).rows,withdrawals);
   await check(restored);
   await verifyPasskey(restored);
   const publication=randomUUID();
   const subject=(await owner.query('select id from app.users order by id limit 1')).rows[0].id;
   const args=[publication,subject];
   const receipt=async()=> (await owner.query(`select to_jsonb(c) as value from app_publication_privacy.publication_consents c
    where c.publication_id=$1 order by id`,[publication])).rows;
   const recordConsent=()=>owner.query(`insert into app_publication_privacy.publication_consents(
    kind,publication_id,category,subject_id,subject_name,subject_email,fingerprint,offer,notice,terms,value,accepted_at,expires_at)
    select 'listing',$1,'location',$2,'Синтетический пользователь','fixture@example.invalid',
     app_publication_privacy.publication_consent_fingerprint(notice,'{}'::jsonb),
     repeat('a',64),notice,'view-only','{}'::jsonb,clock_timestamp(),clock_timestamp()+interval '1 day'
    from app_publication_privacy.publication_consent_notice('listing',$1,'location') notice`,args);
   const currentTerms=async()=> (await owner.query(`select app_publication_privacy.publication_allowed_terms(
    'listing',$1,$2,'location','{}'::jsonb) as terms`,args)).rows[0].terms;
   const noticeFunction=async()=> (await owner.query(`select oid,proowner,proacl,provolatile,proconfig,prosecdef from pg_proc
    where oid='app_publication_privacy.publication_consent_notice(text,uuid,text)'::regprocedure`)).rows[0];
   const notices=async()=> (await owner.query(`select category,app_publication_privacy.publication_consent_notice('listing',$1,category) as notice
    from unnest(array['location','phone','messenger','name','avatar','photo:00000000-0000-4000-8000-000000000010','link','text-field:title']) category`,
   [publication])).rows;
   await recordConsent();
   const previousReceipt=await receipt(), previousNotices=await notices(), previousFunction=await noticeFunction();
   assert.equal(await currentTerms(),'view-only');
   const addressChange=await readFile(new URL('../database/candidates/0098-publication-consent-operator-address.sql',import.meta.url),'utf8');
   await owner.query(addressChange);
   assert.deepEqual(await noticeFunction(),previousFunction);
   assert.deepEqual(await receipt(),previousReceipt);
   assert.equal(await currentTerms(),null);
   const {registeredCompanyAddress}=load('legal-documents');
   assert.deepEqual(await notices(),previousNotices.map(({category,notice})=>({category,notice:{
    ...notice,version:notice.version.replace(/-v2$/,'-v3'),
    operator:'ООО «БЛИЖНИЙ», ИНН 2370010092, ОГРН 1202300009746, '+registeredCompanyAddress,
   }})));
   await assert.rejects(owner.query(addressChange),{code:'55000'});
   await owner.query('rollback');
   await recordConsent();
   assert.equal(await currentTerms(),'view-only');
   assert.deepEqual((await receipt()).slice(0,1),previousReceipt);
   await check(restored);
   await verifyPasskey(restored);

   const renameSubjectKey=(from,to)=>owner.query('alter table app_publication_privacy.publication_consents rename constraint '+from+' to '+to);
   const subjectKey='publication_consents_subject_id_fkey',driftedKey='fixture_drifted_consent_subject_fkey';
   await renameSubjectKey(subjectKey,driftedKey);
   try{await check(restored,false);}finally{await renameSubjectKey(driftedKey,subjectKey);}
   await check(restored);

   const ledger='select kind,publication_id,restricted_revision,case_id,restricted_at from app_publication_restriction.restrictions';
   const seed=await owner.query(`insert into app_publication_restriction.restrictions(kind,publication_id,restricted_revision,case_id)
    select kind,id,revision,$1 from app.work_publications where deleted_at is null order by id limit 1`,[randomUUID()]);
   assert.equal(seed.rowCount,1);
   const cases=(await owner.query(ledger)).rows;
   await admin.query('create database '+restore+' template template0');
   await admin.query('revoke all on database '+restore+' from public');
   await admin.query('grant connect on database '+restore+' to blizhniy_reconciliation_operator,blizhniy_reconciliation_monitor');
   for(const login of [...extended.map(({role})=>role),verifier])await admin.query('grant connect on database '+restore+' to '+login);
   await docker(['exec',container,'bash','-euo','pipefail','-c',
    'pg_dump --format=custom --username=postgres --dbname="$1" | pg_restore --single-transaction --exit-on-error --username=postgres --dbname="$2"',
    'restore-fixture',restored,restore]);
   await check(restore);
   await verifyPasskey(restore);
   const copy=connect(restore,{});
   try{
    assert.deepEqual((await copy.query(ledger)).rows,cases);
    assert.deepEqual(await privacyState(copy),{withdrawals:true,consents:true});
    assert.deepEqual((await copy.query(withdrawalLedger)).rows,withdrawals);
    const {verifyPublicationRestrictionDatabase}=await import(pathToFileURL(join(moderation,'scripts/publication-restriction-operator-role.mjs')).href);
    const password=randomBytes(32).toString('hex');
    await copy.query('alter role '+manifest.role+' login password '+pg.escapeLiteral(password));
    await copy.query('grant connect on database blizhniy_prod to '+manifest.role);
    const executor=connect(restore,{user:manifest.role,password});
    try{
     const verify=()=>verifyPublicationRestrictionDatabase(executor,{database:restore});
     await verify();
     await assert.rejects(executor.query('select case_id from app_publication_restriction.restrictions'),{code:'42501'});
     await copy.query('grant usage on schema app to '+manifest.role);
     try{await assert.rejects(verify(),/preflight failed/);}
     finally{await copy.query('revoke usage on schema app from '+manifest.role);}
     await copy.query('create foreign data wrapper fixture_restriction_wrapper no handler no validator');
     await copy.query('create server fixture_restriction_server foreign data wrapper fixture_restriction_wrapper');
     await copy.query('grant usage on foreign server fixture_restriction_server to '+manifest.role);
     try{await assert.rejects(verify(),/preflight failed/);}
     finally{await copy.query('drop foreign data wrapper fixture_restriction_wrapper cascade');}
     await verify();
     await restrictions.test('registered TEST payments require the exact merchant, receipt and active account',async registered=>{
      const {verifyPaymentReconciliationDatabase}=await import('../scripts/payment-reconciliation-role.mjs');
      const reconciler=connect(restore,{user:profiles[0].role,password:profiles[0].password});
      const options={database:restore,publicationTest:true,specialistAccountTest:true,registeredAccounts:true};
      const installer=new pg.Pool({...config,database:restore,max:1});
      try{
       await assert.rejects(verifyPaymentReconciliationDatabase(reconciler,options));
       await installer.query(getRegisteredTestPaymentUpgradeSql());
       assert.equal(await verifyPaymentReconciliationDatabase(reconciler,options),true);
       await verify();
       const actors=[randomUUID(),randomUUID()],shop='92037';
       const passwordHash='scrypt$131072$8$1$'+'0'.repeat(32)+'$'+'0'.repeat(128);
       for(const actor of actors){
        const session=createHash('sha256').update(actor).digest('hex');
        const phone='+7999555196'+actors.indexOf(actor);
        await copy.query('insert into app.users(id,email,password_hash,email_verified_at) values($1,$2,$3,clock_timestamp())',
         [actor,actor+'@test.invalid',passwordHash]);
        await copy.query("insert into app.sessions(token_hash,user_id,scope,auth_version) values($1,$2,'app',0)",[session,actor]);
        await copy.query('insert into app.cabinet_profiles(user_id,profile) values($1,$2)',[actor,{name:'Стендовый пользователь',phone}]);
        await copy.query('insert into app.telegram_phone_bindings(user_id,phone,telegram_subject) values($1,$2,$3)',
         [actor,phone,actor]);
       }
       const canPay=async(actor,session,merchant=shop,vat=1)=>(await copy.query('select app_response.can_prepare($1,$2,$3,$4) as allowed',
        [actor,session,merchant,vat])).rows[0].allowed;
       const hashes=actors.map(actor=>createHash('sha256').update(actor).digest('hex'));
       for(const [index,actor] of actors.entries())assert.equal(await canPay(actor,hashes[index]),false);
       await copy.query('insert into app.registered_test_payment_policy values(true,$1,1)',[shop]);
       for(const [index,actor] of actors.entries()){
        assert.equal(await canPay(actor,hashes[index]),true);
        assert.equal(await canPay(actor,hashes[1-index]),false);
        assert.equal(await canPay(actor,hashes[index],'92038'),false);
        assert.equal(await canPay(actor,hashes[index],shop,2),false);
       }
       await copy.query('update app.users set is_blocked=true where id=$1',[actors[0]]);
       assert.equal(await canPay(actors[0],hashes[0]),false);
       await copy.query('delete from app.registered_test_payment_policy');
       assert.equal(await canPay(actors[1],hashes[1]),false);
       await registered.test('prepared finance packages accept both sides of the simplified-placement upgrade',async stage=>{
        const {assertHostedRefundRelease,getTestPlacementPhoneAccessUpgradeSql,getSimplifiedPlacementUpgradeSql}=await import('../scripts/publication-test-release-plan.mjs');
        await installer.query(await readFile(new URL('../database/candidates/0070-unpaid-draft-removal.sql',import.meta.url),'utf8'));
        await installer.query(await readFile(new URL('../database/permissions/unpaid-draft-removal.sql',import.meta.url),'utf8'));
        const validators=[{profile:profiles[0],verify:db=>verifyPaymentReconciliationDatabase(db,options)}];
        for(const [kind,method] of [['worker','verifyRefundWorkerDatabase'],['operator','verifyRefundOperatorDatabase']]){
         const profile=profiles.find(item=>item.kind===kind);
         const destination=join(directory,'simplified-placement-'+kind);
         assert.equal(profile.build(destination,{schema:103}).schema,103);
         const bundle=await import(pathToFileURL(join(destination,'scripts/refund-'+kind+'-role.mjs')).href);
         validators.push({profile,verify:db=>bundle[method](db,{database:restore,hostedRefunds:true,
          merchant:{shopId:shop,isTest:true,marqueeRefunds:true,specialistRefunds:true}})});
        }
        validators.push({profile:{role,password:operatorPassword},verify:db=>api.verifyUserAccessDatabase(db,{database:restore,hosted})});
        for(const [schema,migration] of [[100,getTestPlacementPhoneAccessUpgradeSql()],[103,getSimplifiedPlacementUpgradeSql()]]){
         stage.diagnostic('Checking hosted schema '+schema);
         await installer.query(migration);
         await reconciler.readTransaction(async tx=>{
          await tx.query("set local search_path='pg_catalog'");
          const journal=(await tx.query('select name,sha256 from blizhniy_meta.migrations order by name')).rows;
          assert.equal(await assertHostedRefundRelease(tx,journal),schema);
         },{timeoutMs:5000});
         for(const {profile,verify:admit} of validators){
          const connection=connect(restore,{user:profile.role,password:profile.password});
          try{await admit(connection);}finally{await connection.close();}
         }
         await verify();
        }
        await stage.test('packaged access, tariff, restriction and finance checks remain compatible with complimentary publication and offer records',async upgrade=>{
         for(const file of ['0105-cabinet-placement-lifecycle','0108-complimentary-placements','0109-order-outcomes','0110-editorial-marquee','0111-payment-offer']){
          if(file==='0110-editorial-marquee')await upgrade.test('ordered 0110–0114 upgrade, restore and fallback preserve existing payments and admit reconciliation and tariffs',async()=>{
           const {testExtensionRestore}=await import('./hosted-extension-restore-postgres.mjs');
           await testExtensionRestore({admin,source:restore,sourceDb:copy,docker,container,config,
            roles:[...extended.map(item=>item.role),verifier,'blizhniy_reconciliation_operator','blizhniy_reconciliation_monitor'],
            checks:async database=>{
             const worker=connect(database,{user:profiles[0].role,password:profiles[0].password});
             const operator=connect(database,{user:role,password:operatorPassword});
             try{
              await verifyPaymentReconciliationDatabase(worker,{...options,database});
              await api.verifyUserAccessDatabase(operator,{database,hosted});
             }finally{await worker.close();await operator.close();}
            }});
          });
          await installer.query(await readFile(new URL('../database/candidates/'+file+'.sql',import.meta.url),'utf8'));
         }
         for(const {profile,verify:admit} of validators){
          const connection=connect(restore,{user:profile.role,password:profile.password});
          try{await admit(connection);}finally{await connection.close();}
         }
         await verify();
        });
        await stage.test('registered TEST webhook wakes a delayed work order once without confirming a payment',async()=>{
         await installer.query(await readFile(new URL('../database/candidates/0104-test-payment-return-followup.sql',import.meta.url),'utf8'));
         await installer.query(await readFile(new URL('../database/candidates/0113-payment-webhook-wake.sql',import.meta.url),'utf8'));
         const client=await installer.connect(),payment=randomUUID(),provider=randomUUID(),actor=randomUUID(),target=randomUUID();
         const body=JSON.stringify({amount:{value:'199.00',currency:'RUB'},capture:true,confirmation:{type:'redirect',return_url:'https://example.invalid/'},
          metadata:{localPaymentId:payment,targetId:target,targetType:'workRequest',tariffId:'fixture-publication',publicationMode:'account-test-v1'}});
         try{
          await client.query('begin');
          await client.query("insert into app.registered_test_payment_policy values(true,'92037',1) on conflict do nothing");
          await client.query(`insert into app.payment_checkout_intents(id,owner_id,target_type,target_id,target_revision,tariff_id,amount,duration_days,merchant_shop_id,is_test,request_body)
           values($1,$2,'workRequest',$3,1,'fixture-publication',199,30,'92037',true,$4)`,[payment,actor,target,body]);
          await client.query("insert into app.payment_orders(id,owner_id,creation_key,target_type,target_id,target_revision) values($1,$2,$3,'workRequest',$4,1)",[payment,actor,randomUUID(),target]);
          await client.query("insert into app.payment_dispatch_anchors(intent_id) values($1)",[payment]);
          await client.query("insert into app.payment_provider_links(intent_id,provider_payment_id) values($1,$2)",[payment,provider]);
          const wake=async(shop)=>{
           await client.query('set local role blizhniy_runtime');
           const outcome=(await client.query('select payment_wake.schedule($1,$2) as result',[shop,provider])).rows[0].result;
           await client.query('reset role');return outcome;
          };
          assert.equal(await wake('92038'),null);
          assert.equal(await wake('92037'),'queued');
          // A notification can arrive after the provider read started, but before its pending reply is recorded.
          await client.query('savepoint in_flight_callback');
          const {PostgresPaymentReconciliationQueue}=load('postgres-payment-reconciliation');
          const queue=new PostgresPaymentReconciliationQueue({transaction:async work=>{
           await client.query("select set_config('role',$1,true)",[profiles[0].role]);
           try{return await work(client);}finally{await client.query('reset role');}
          }},{shopId:'92037',isTest:true,publicationTestOwner:actor,registeredAccounts:true});
          const inFlight=await queue.claim();
          assert.equal(inFlight.intentId,payment);
          assert.equal(await wake('92037'),'already_present');
          assert.equal(await queue.owns(inFlight),true);
          assert.equal(await queue.claim(),null);
          assert.equal(await queue.finish(inFlight,'retry','provider_pending'),true);
          const next=await queue.claim();
          assert.equal(next?.intentId,payment,'an in-flight callback must advance the pending retry');
          assert.equal(next.attempts,2);
          assert.equal(await wake('92037'),'already_present');
          assert.equal(await queue.finish(next,'retry','provider_pending'),true);
          assert.equal(await queue.claim(),null,'a duplicate callback cannot advance a second retry');
          assert.equal((await client.query('select status from app.payment_orders where id=$1',[payment])).rows[0].status,'created');
          await client.query('rollback to savepoint in_flight_callback');
          const defer=()=>client.query("update app.payment_reconciliation_jobs set attempts=1,last_code='provider_pending',next_attempt_at=clock_timestamp()+interval '60 seconds' where intent_id=$1",[payment]);
          const ready=async()=>(await client.query("select next_attempt_at<=clock_timestamp() as due from app.payment_reconciliation_jobs where intent_id=$1 and state='queued' and attempts=1",[payment])).rows[0].due;
          // Exercise the return-page fallback independently of a provider callback.
          await client.query('savepoint browser_hints');
          const hint=async owner=>{
           await client.query('set local role blizhniy_runtime');
           await client.query('select app_test_payment_return.prioritize($1,$2)',[owner,payment]);
           await client.query('reset role');
          };
          await defer();
          await hint(randomUUID());assert.equal(await ready(),false);
          await hint(actor);assert.equal(await ready(),true);
          await defer();
          await hint(actor);assert.equal(await ready(),false,'early reads cannot keep waking the worker');
          await client.query("update app.payment_reconciliation_jobs set placement_return_at=clock_timestamp()-interval '16 seconds' where intent_id=$1",[payment]);
          await hint(randomUUID());assert.equal(await ready(),false);
          await hint(actor);assert.equal(await ready(),true,'one follow-up after the 15-second window');
          await defer();
          await hint(actor);assert.equal(await ready(),false,'the follow-up cannot be replayed');
          assert.equal((await client.query('select status from app.payment_orders where id=$1',[payment])).rows[0].status,'created');
          await client.query('rollback to savepoint browser_hints');
          await defer();assert.equal(await ready(),false);
          assert.equal(await wake('92037'),'already_present');assert.equal(await ready(),true);
          await defer();assert.equal(await wake('92037'),'already_present');assert.equal(await ready(),false);
          assert.equal((await client.query('select status from app.payment_orders where id=$1',[payment])).rows[0].status,'created');
         }finally{await client.query('rollback');client.release();}
         await verify();
        });
        await stage.test('self-service erasure preserves packaged operator and finance checks on the restored release',async()=>{
         await installer.query(await readFile(new URL('../database/candidates/0112-account-erasure.sql',import.meta.url),'utf8'));
         const subject=randomUUID(),key=randomBytes(32).toString('hex');
         await installer.query('insert into app.users(id,email,password_hash,email_verified_at) values($1,$2,$3,clock_timestamp())',
          [subject,subject+'@test.invalid',passwordHash]);
         await installer.query("insert into app.sessions(token_hash,user_id,scope,auth_version) values($1,$2,'app',0)",[key,subject]);
         const client=await installer.connect();
         try{
          await client.query('begin');
          await client.query('set local role blizhniy_runtime');
          assert.equal((await client.query("select has_table_privilege(current_user,'app.users','DELETE') as allowed")).rows[0].allowed,false);
          assert.equal((await client.query('select app_erasure.erase_self($1,$2,0,$3) as outcome',[key,subject,passwordHash])).rows[0].outcome,'deleted');
          await client.query('commit');
         }finally{client.release(true);}
         assert.equal((await installer.query('select 1 from app.users where id=$1',[subject])).rowCount,0);
         assert.equal((await installer.query('select 1 from app.sessions where user_id=$1',[subject])).rowCount,0);
         for(const {profile,verify:admit} of validators){
          const connection=connect(restore,{user:profile.role,password:profile.password});
          try{await admit(connection);}finally{await connection.close();}
         }
         await verify();
        });
        await stage.test('a registered order goes from pending through a real webhook handler to one verified publication',async()=>{
         await installer.query(await readFile(new URL('../database/candidates/0114-application-removal.sql',import.meta.url),'utf8'));
         for(const {profile,verify:admit} of validators){
          const connection=connect(restore,{user:profile.role,password:profile.password});
          try{await admit(connection);}finally{await connection.close();}
         }
         await verify();
         const actor=actors[1],target=randomUUID(),payment=randomUUID(),provider=randomUUID();
         const flags={BLIZHNIY_PAYMENT_WEBHOOK:'queued-test',BLIZHNIY_TEST_ACCESS:'registered',BLIZHNIY_PAYMENT_MODE:'test',BLIZHNIY_PAYMENT_SHOP_ID:shop};
         const prior=Object.fromEntries(Object.keys(flags).map(key=>[key,process.env[key]]));
         const client=await installer.connect();
         try{
          Object.assign(process.env,flags);
          const city=(await client.query("select id from app.cities where slug='hosted-refund-city'")).rows[0].id;
          const profession=(await client.query("select id from app.specialist_categories where slug='hosted-refund-work'")).rows[0].id;
          const form=load('work-publication-contract').parseWorkPublicationForm('workRequest',{
           title:'Проверка уведомления об оплате',description:'Синтетическое размещение для проверки финансовой службы.',
           cityName:'Стендовый город',professionName:'Стендовая профессия',professionId:profession,budget:'3500',
           contactPhone:'+79995551961',placementRightConfirmed:true});
          await client.query("insert into app.work_publications(id,author_id,kind,creation_key,form,city_id,profession_id) values($1,$2,'workRequest',$3,$4,$5,$6)",
           [target,actor,randomUUID(),form,city,profession]);
          const amount={value:'199.00',currency:'RUB'};
          const metadata={localPaymentId:payment,targetId:target,targetType:'workRequest',tariffId:'work-request-publication',publicationMode:'account-test-v1'};
          const body=JSON.stringify({amount,capture:true,confirmation:{type:'redirect',return_url:'https://example.invalid/'},metadata});
          await client.query("insert into app.registered_test_payment_policy values(true,$1,1)",[shop]);
          await client.query("insert into app.payment_checkout_intents(id,owner_id,target_type,target_id,target_revision,tariff_id,amount,duration_days,merchant_shop_id,is_test,request_body) values($1,$2,'workRequest',$3,1,$4,199,30,$5,true,$6)",[payment,actor,target,metadata.tariffId,shop,body]);
          await client.query("insert into app.payment_orders(id,owner_id,creation_key,target_type,target_id,target_revision) values($1,$2,$3,'workRequest',$4,1)",[payment,actor,randomUUID(),target]);
          await client.query("insert into app.payment_dispatch_anchors(intent_id) values($1)",[payment]);
          await client.query("insert into app.payment_provider_links(intent_id,provider_payment_id) values($1,$2)",[payment,provider]);

          let paid=false;
          const calls=[];
          const fetcher=async(url,init)=>{
           calls.push([String(url),init.method]);
           return Response.json({id:provider,amount,metadata,recipient:{account_id:shop},test:true,paid,
            status:paid?'succeeded':'pending',...(paid?{captured_at:new Date().toISOString()}:{})});
          };
          const merchant={shopId:shop,isTest:true,secretKey:'test_synthetic_only'};
          const worker=load('payment-reconciliation-worker').createPaymentReconciliationWorker(reconciler,merchant,fetcher,actors[0],true,true,undefined,true);
          assert.deepEqual(await worker.tick(),{state:'deferred',code:'provider_pending'});
          const read=async()=>(await client.query("select o.status,q.state,q.attempts,extract(epoch from q.next_attempt_at-clock_timestamp())::float as delay,(select count(*)::int from app.payment_fulfillments where intent_id=o.id) as receipts from app.payment_orders o join app.payment_reconciliation_jobs q on q.intent_id=o.id where o.id=$1",[payment])).rows[0];
          const pending=await read();
          assert.ok(pending.delay>0&&pending.delay<=5);
          const {formModule}=await import('./listing-form-module.mjs');
          const origin='https://callback.example.invalid';
          const {handlePrimaryPaymentWebhook}=formModule('primary-payment-webhook-runtime',{
           './auth-http':load('auth-http'),'./production-auth-config':{readProductionAuthConfig:()=>({origin})},
           './production-auth-runtime':{getProductionAccountDatabase:async()=>({db:client})},
           './postgres-payment-reconciliation.ts':load('postgres-payment-reconciliation'),
           './primary-payment-webhook.ts':load('primary-payment-webhook')
          });
          const notify=async()=>{
           await client.query('set role blizhniy_runtime');
           try{
            const response=await handlePrimaryPaymentWebhook(new Request(origin+'/api/payments/yookassa/primary-webhook',{
             method:'POST',headers:{host:new URL(origin).host,'x-real-ip':'185.71.76.1','content-type':'application/json'},
             body:JSON.stringify({type:'notification',event:'payment.succeeded',object:{id:provider}})}));
            assert.equal(response.status,200);
           }finally{await client.query('reset role');}
          };
          await notify();
          const queued=await read();
          assert.equal(queued.status,'pending');assert.equal(queued.receipts,0);assert.ok(queued.delay<=0);
          paid=true;
          assert.deepEqual(await worker.tick(),{state:'completed'});
          await notify();
          assert.deepEqual(await worker.tick(),{state:'idle'});
          const completed=await read();
          assert.equal(completed.state,'completed');assert.equal(completed.status,'succeeded');
          assert.equal(completed.attempts,2);assert.equal(completed.receipts,1);
          assert.equal((await client.query("select status from app.work_publications where id=$1",[target])).rows[0].status,'published');
          assert.deepEqual(calls,Array(2).fill(['https://api.yookassa.ru/v3/payments/'+provider,'GET']));
         }finally{
          client.release(true);
          for(const [key,value] of Object.entries(prior)){if(value===undefined)delete process.env[key];else process.env[key]=value;}
         }
        });
        await stage.test('a bounded manual TEST recheck resolves only the linked placement and leaves the final automatic attempt intact',async()=>{
         await installer.query(await readFile(new URL('../database/candidates/0116-manual-test-payment-check.sql',import.meta.url),'utf8'));
         await assert.rejects(verifyPaymentReconciliationDatabase(reconciler,options),/preflight failed/);
         await verifyPaymentReconciliationDatabase(reconciler,{...options,manualChecks:true});
         const actor=actors[1],target=randomUUID(),payment=randomUUID(),provider=randomUUID();
         const client=await installer.connect();
         try{
          const city=(await client.query("select id from app.cities where slug='hosted-refund-city'")).rows[0].id;
          const profession=(await client.query("select id from app.specialist_categories where slug='hosted-refund-work'")).rows[0].id;
          const form=load('work-publication-contract').parseWorkPublicationForm('workRequest',{
           title:'Ручная проверка оплаты',description:'Синтетическое размещение в отдельной приемочной базе.',
           cityName:'Стендовый город',professionName:'Стендовая профессия',professionId:profession,budget:'3500',
           contactPhone:'+79995551961',placementRightConfirmed:true});
          await client.query("insert into app.work_publications(id,author_id,kind,creation_key,form,city_id,profession_id) values($1,$2,'workRequest',$3,$4,$5,$6)",
           [target,actor,randomUUID(),form,city,profession]);
          const amount={value:'199.00',currency:'RUB'};
          const metadata={localPaymentId:payment,targetId:target,targetType:'workRequest',tariffId:'work-request-publication',publicationMode:'account-test-v1'};
          const body=JSON.stringify({amount,capture:true,confirmation:{type:'redirect',return_url:'https://example.invalid/'},metadata});
          await client.query("insert into app.payment_checkout_intents(id,owner_id,target_type,target_id,target_revision,tariff_id,amount,duration_days,merchant_shop_id,is_test,request_body) values($1,$2,'workRequest',$3,1,$4,199,30,$5,true,$6)",[payment,actor,target,metadata.tariffId,shop,body]);
          await client.query("insert into app.payment_orders(id,owner_id,creation_key,target_type,target_id,target_revision) values($1,$2,$3,'workRequest',$4,1)",[payment,actor,randomUUID(),target]);
          await client.query("insert into app.payment_dispatch_anchors(intent_id) values($1)",[payment]);
          await client.query("insert into app.payment_provider_links(intent_id,provider_payment_id) values($1,$2)",[payment,provider]);
          let paid=false;
          const calls=[];
          const fetcher=async(url,init)=>{
           calls.push([String(url),init.method]);
           return Response.json({id:provider,amount,metadata,recipient:{account_id:shop},test:true,paid,
            status:paid?'succeeded':'pending',...(paid?{captured_at:new Date().toISOString()}:{})});
          };
          const merchant={shopId:shop,isTest:true,secretKey:'test_synthetic_only'};
          const worker=load('payment-reconciliation-worker').createPaymentReconciliationWorker(reconciler,merchant,fetcher,actors[0],true,true,undefined,true,true);
          assert.deepEqual(await worker.tick(),{state:'deferred',code:'provider_pending'});
          await client.query("update app.payment_reconciliation_jobs set attempts=11,next_attempt_at=clock_timestamp()+interval '60 minutes' where intent_id=$1",[payment]);
          const state=async()=>(await client.query("select o.status,q.state,q.attempts,q.next_attempt_at::text as next,(select count(*)::int from app.payment_fulfillments where intent_id=o.id) as receipts from app.payment_orders o join app.payment_reconciliation_jobs q on q.intent_id=o.id where o.id=$1",[payment])).rows[0];
          const ask=async(owner,id=payment,store=shop)=>{
           await client.query('set role blizhniy_runtime');
           try{return (await client.query('select payment_manual_check.request($1,$2,$3) as queued',[owner,id,store])).rows[0].queued;}
           finally{await client.query('reset role');}
          };
          const before=await state();
          assert.equal(await ask(actors[0]),false);assert.equal(await ask(actor,provider),false);assert.equal(await ask(actor,payment,shop+'01'),false);
          assert.equal(await ask(actor),true);assert.equal(await ask(actor),false);
          assert.deepEqual(await worker.tick(),{state:'deferred',code:'provider_pending'});
          assert.deepEqual(await state(),before,'pending manual GET must preserve attempt 12 and the original due time');
          await client.query("update payment_manual_check.requests set requested_at=clock_timestamp()-interval '61 seconds' where intent_id=$1",[payment]);
          assert.equal(await ask(actor),true);assert.equal(await ask(actor),false);
          paid=true;
          assert.deepEqual(await worker.tick(),{state:'completed'});
          assert.equal(await ask(actor),false);
          assert.deepEqual(await worker.tick(),{state:'idle'});
          const after=await state();
          assert.equal(after.status,'succeeded');assert.equal(after.attempts,11);assert.equal(after.receipts,1);
          assert.equal((await client.query("select status from app.work_publications where id=$1",[target])).rows[0].status,'published');
          assert.deepEqual(calls,Array(3).fill(['https://api.yookassa.ru/v3/payments/'+provider,'GET']));
         }finally{client.release(true);}
        });
       });
      }finally{await Promise.all([installer.end(),reconciler.close()]);}
     });
    }finally{await executor.close();}
   }finally{await copy.close();}
  }finally{await owner.end();}
 });
}
