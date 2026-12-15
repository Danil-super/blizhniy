// Disposable synthetic PostgreSQL only. The planner itself always runs read-only.
import assert from 'node:assert/strict';import{test}from'node:test';
import{execFile}from'node:child_process';import{promisify}from'node:util';import{createECDH,createHash,createHmac,randomBytes,randomUUID,randomInt}from'node:crypto';
import{readFile}from'node:fs/promises';import{createRequire}from'node:module';import pg from'pg';
import{mkdtemp,mkdir,rm,writeFile}from'node:fs/promises';import{tmpdir}from'node:os';import{join}from'node:path';
import{getRefundWorkerRolePlan}from'../scripts/refund-worker-role.mjs';
import{getAdminUserAccessMigration}from'../scripts/admin-user-access-release.mjs';import{getAdminTariffMigration}from'../scripts/admin-tariff-release.mjs';
import{localPrimaryImage}from'../scripts/local-primary-config.mjs';
import{readAccountExport,writeAccountExportFiles}from'../scripts/export-local-account-data.mjs';
import{createLocalAccountExportHandler,publishLocalAccountArchive}from'../scripts/local-account-export-delivery.mjs';
import{inspectAccountDeletionCase}from'../src/lib/account-deletion-preflight.ts';
import{loadMediaModule}from'./media-module.mjs';
import{fileWorkerModule}from'./media-file-worker-module.mjs';
const load=createRequire(import.meta.url)('../scripts/local-primary-modules.cjs').loadLocalPrimaryModule,run=promisify(execFile);

test('deletion advisory plans bind one request and observe real domain blockers without changing data',{timeout:90000},async suite=>{
 const name='blizhniy-deletion-plan-'+randomBytes(6).toString('hex'),password=randomBytes(32).toString('hex'),label='blizhniy.deletion-plan';let container,owner,db;
 const docker=async args=>(await run('docker',['--host','unix:///var/run/docker.sock',...args],{timeout:20000,maxBuffer:1048576,env:{PATH:process.env.PATH,LANG:'C.UTF-8',POSTGRES_PASSWORD:password}})).stdout.trim();
 const envKeys=['NODE_ENV','BLIZHNIY_LOCAL_PRIMARY','BLIZHNIY_LOCAL_PRIMARY_ORIGIN','BLIZHNIY_LISTING_WORKFLOW'],saved=Object.fromEntries(envKeys.map(key=>[key,process.env[key]]));
 Object.assign(process.env,{NODE_ENV:'test',BLIZHNIY_LOCAL_PRIMARY:'enabled',BLIZHNIY_LOCAL_PRIMARY_ORIGIN:'https://127.0.0.1:3045',BLIZHNIY_LISTING_WORKFLOW:'postmoderation'});
 try{
  container=await docker(['run','--detach','--pull','never','--name',name,'--label',label+'='+name,'--memory','512m','--cpus','1','--tmpfs','/var/lib/postgresql:rw,size=268435456','--publish','127.0.0.1::5432','--env','POSTGRES_PASSWORD','--env','POSTGRES_DB=blizhniy_test',localPrimaryImage]);
  assert.match(container,/^[a-f0-9]{64}$/);const meta=JSON.parse(await docker(['inspect',container]))[0];assert.equal(meta.Id,container);assert.equal(meta.Config.Labels[label],name);assert.equal(meta.Config.Image,localPrimaryImage);
  const port=meta.NetworkSettings.Ports['5432/tcp'][0];assert.equal(port.HostIp,'127.0.0.1');
  for(const deadline=Date.now()+20000;;){try{await docker(['exec',container,'pg_isready','-h','127.0.0.1','-U','postgres','-d','blizhniy_test']);break;}catch{assert.ok(Date.now()<deadline);}await new Promise(resolve=>setTimeout(resolve,100));}
  const config={host:'127.0.0.1',port:Number(port.HostPort),database:'blizhniy_test',user:'postgres',password,ssl:false,connectionTimeoutMillis:3000};
  owner=new pg.Pool({...config,max:3});db=new(load('postgres').PostgresDatabase)(new pg.Pool({...config,max:3}));
  for(const row of getRefundWorkerRolePlan('blizhniy_test',{schema:60,localPrimary:true}).journal)await owner.query(await readFile(new URL('../database/'+(/^(0058|0060)-/.test(row.name)?'candidates/':'migrations/')+row.name,import.meta.url),'utf8'));
  for(const migration of [getAdminUserAccessMigration(),getAdminTariffMigration()])await owner.query(migration.source);
  await owner.query("insert into app.regions(slug,name) values('krasnodarskiy-kray','Краснодарский край');insert into app.cities(region_id,slug,name) select id,'krasnodar','Краснодар' from app.regions;insert into app.categories(slug,name) values('otdyh','Хобби и отдых');insert into app.tariffs(id,action,name,price,duration_days) values('listing-publication','listing_publication','Объявление',199,30)");
  const city=(await owner.query('select id from app.cities')).rows[0].id,category=(await owner.query('select id from app.categories')).rows[0].id;
  async function person(role='user'){
   const id=randomUUID(),token=randomBytes(32).toString('hex'),phone='+7999'+randomInt(1000000,9999999);
   await owner.query('insert into app.users(id,email,password_hash,role,email_verified_at) values($1,$2,$3,$4,clock_timestamp())',[id,id+'@deletion.invalid','scrypt$131072$8$1$'+'a'.repeat(32)+'$'+'b'.repeat(128),role]);
   await owner.query('insert into app.cabinet_profiles(user_id,profile) values($1,$2)',[id,{name:'Тестовый пользователь',phone,city:'Краснодар'}]);
   await owner.query('insert into app.telegram_phone_bindings(user_id,phone,telegram_subject) values($1,$2,$3)',[id,phone,'synthetic-deletion-'+id]);
   await owner.query("insert into app.sessions(token_hash,user_id,scope,auth_version) values($1,$2,'app',0)",[load('identity').hashSessionToken(token),id]);
   const request=await new(load('postgres-account-deletion').PostgresAccountDeletionStore)(db).request(token,id);return{id,token,phone,request:request.request};
  }
  const plan=actor=>db.readTransaction(tx=>inspectAccountDeletionCase(tx,actor.request.id,actor.request.revision),{timeoutMs:5000});
  async function purchase(actor){
   const id=(await owner.query("insert into app.listings(author_id,listing_type,category_id,city_id,title,description,contact_phone) values($1,'sell',$2,$3,'Синтетическая публикация','Синтетическое описание для проверки удаления.',$4) returning id",[actor.id,category,city,actor.phone])).rows[0].id;
   const merchant={shopId:'local-fixture-shop',isTest:true},store=new(load('postgres-listing-checkout').PostgresListingCheckoutStore)(db,{...merchant,siteOrigin:'https://xn----9sbphbgks4a4a.xn--p1ai',receiptVatCode:1},{postmoderation:true,renewals:true});
   const quote=await store.preview(actor.token,actor.id,id,'1'),order=await store.prepare(actor.token,actor.id,{listingId:id,expectedRevision:'1',creationKey:randomUUID(),expectedTariffId:quote.tariff.id,expectedAmount:quote.tariff.amount,expectedDurationDays:quote.tariff.durationDays});
   return{id,order,store,merchant};
  }
  await suite.test('case binding, exact revision, blocked rights request and strict read-only context',async()=>{
   const actor=await person(),other=await person(),result=await plan(actor);assert.equal(result.subject.id,actor.id);assert.equal(result.decision,'no-operational-blocker');assert.equal(result.executionAuthorized,false);assert.equal(result.counts.caseAudit,'1');
   assert.equal((await plan(other)).subject.id,other.id);
   await assert.rejects(db.readTransaction(tx=>inspectAccountDeletionCase(tx,actor.request.id,'2'),{timeoutMs:5000}),{name:'DeletionPreflightCaseError'});
   await assert.rejects(db.transaction(tx=>inspectAccountDeletionCase(tx,actor.request.id,'1')),{name:'DeletionPreflightUnavailableError'});
   await owner.query('update app.users set is_blocked=true where id=$1',[actor.id]);assert.equal((await plan(actor)).subject.blocked,true);
  });
  await suite.test('created, pending and succeeded without fulfillment remain manual; failed keeps only history review',async()=>{
   for(const status of ['created','pending','succeeded','failed']){
    const actor=await person(),p=await purchase(actor);if(status!=='created')await owner.query('update app.payment_orders set status=$2 where id=$1',[p.order.id,status]);
    const result=await plan(actor);assert.equal(result.counts.payments,'1');assert.equal(result.counts.openPayments,status==='failed'?'0':'1');assert.equal(result.decision,status==='failed'?'storage-policy-review':'manual-review');
    assert.equal((await plan(await person())).counts.payments,'0');
   }
  });
  await suite.test('a verified data subject exports only their stored records without changing their session',async()=>{
   const actor=await person(),other=await person(),own=await purchase(actor),foreign=await purchase(other);
   const token=randomBytes(32).toString('hex'),hash=load('identity').hashSessionToken(token);
   await owner.query("insert into app.sessions(token_hash,user_id,scope,auth_version) values($1,$2,'data-subject',0)",[hash,actor.id]);
   const read=()=>readAccountExport(db,token,actor.id);
   const seen=async()=>(await owner.query('select last_seen_at::text value from app.sessions where token_hash=$1',[hash])).rows[0].value;
   const before=await seen();
   const result=await read();
   assert.equal(result.account.id,actor.id);
   assert.equal(result.account.email,actor.id+'@deletion.invalid');
   assert.equal(result.profile.name,'Тестовый пользователь');
   assert.deepEqual(result.listings.map(row=>row.id),[own.id]);
   assert.deepEqual(result.payments.map(row=>row.id),[own.order.id]);
   assert.equal(result.payments[0].amount,'199.00');
   assert.deepEqual(result.deletionRequests.map(row=>row.id),[actor.request.id]);
   const serialized=JSON.stringify(result);
   for(const privateValue of [hash,token,other.id,foreign.id,foreign.order.id,'scrypt','request_body','merchant_shop_id'])
    assert.equal(serialized.includes(privateValue),false);
   await assert.rejects(readAccountExport(db,other.token,actor.id),{name:'DeletionAccessError'});
   await owner.query('update app.users set is_blocked=true where id=$1',[actor.id]);
   assert.equal((await read()).account.isBlocked,true);
   assert.equal(await seen(),before);
   await owner.query('update app.users set auth_version=auth_version+1 where id=$1',[actor.id]);
   await assert.rejects(read(),{name:'DeletionAccessError'});
  });
  await suite.test('the synthetic export works with a dedicated column-level reader',async t=>{
   const actor=await person(),other=await person(),own=await purchase(actor),foreign=await purchase(other);
   const hashToken=load('identity').hashSessionToken;
   const lifecycle={
    emailConfirmations:['email_confirmations','1 hour'],
    passwordRecoveries:['password_recoveries','30 minutes'],
   };
   const moments=['2026-01-04T10:00:00.000Z','2026-01-04T11:00:00.000Z'];
   const tokenDigests=[];
   for(const [table,lifetime] of Object.values(lifecycle)){
    for(const [index,user] of [actor,other].entries()){
     const tokenDigest=randomBytes(32).toString('hex');
     tokenDigests.push(tokenDigest);
     await owner.query(`insert into app.${table}(token_hash,user_id,email,auth_version,created_at,expires_at)
      values($1,$2,$3,0,$4::timestamptz,$4::timestamptz+$5::interval)`,[tokenDigest,user.id,user.id+'@deletion.invalid',moments[index],lifetime]);
    }
   }
   for(const user of [actor,other])await owner.query(`insert into app.telegram_phone_attempts(user_id,session_hash,state_hash,client_id,nonce,verifier,return_path)
    values($1,$2,$3,'12345678',$4,$5,'/cabinet')`,
    [user.id,hashToken(user.token),randomBytes(32).toString('hex'),randomBytes(32).toString('hex'),randomBytes(32).toString('base64url')]);
   await owner.query(await readFile(new URL('../database/permissions/local-account-export-reader.sql',import.meta.url),'utf8'));
   await owner.query('alter role blizhniy_local_export_reader login password '+pg.escapeLiteral(password));
   const pool=new pg.Pool({...config,user:'blizhniy_local_export_reader',max:1});
   const reader=new(load('postgres').PostgresDatabase)(pool);
   t.after(()=>reader.close());
   const actual=await readAccountExport(reader,actor.token,actor.id);
   const baseline=await readAccountExport(db,actor.token,actor.id);
   assert.deepEqual({...actual,snapshot:null},{...baseline,snapshot:null});
   assert.deepEqual(actual.listings.map(row=>row.id),[own.id]);
   assert.deepEqual(actual.phoneBindings.map(row=>row.phone),[actor.phone]);
   assert.deepEqual(actual.phoneVerification.map(row=>row.state),['pending']);
   assert.deepEqual(actual.emailConfirmations,[{created_at:new Date(moments[0]),expires_at:new Date(moments[1])}]);
   assert.deepEqual(actual.passwordRecoveries,[{created_at:new Date(moments[0]),expires_at:new Date('2026-01-04T10:30:00.000Z')}]);
   assert.equal(JSON.stringify(actual).includes(foreign.id),false);
   assert.equal(JSON.stringify(actual).includes(other.phone),false);
   await assert.rejects(readAccountExport(reader,other.token,actor.id),{name:'DeletionAccessError'});
   for(const table of ['telegram_phone_bindings','telegram_phone_attempts'])
    assert.deepEqual((await pool.query('select user_id from app.'+table)).rows,[]);
   const directory=await mkdtemp(join(tmpdir(),'blizhniy-export-reader-'));
   t.after(()=>rm(directory,{recursive:true}));
   assert.equal(await writeAccountExportFiles(actual,directory,join(directory,'storage')),0);
   const saved=JSON.parse(await readFile(join(directory,'account.json'),'utf8'));
   assert.deepEqual(saved,JSON.parse(JSON.stringify(actual)));
   const serialized=JSON.stringify(saved);
   for(const secret of [...tokenDigests,other.id,'token_hash','auth_version','2026-01-04T11:30:00.000Z'])
    assert.equal(serialized.includes(secret),false);
   for(const [table] of Object.values(lifecycle)){
    for(const privateColumn of ['token_hash','email','auth_version'])
     await assert.rejects(pool.query(`select ${privateColumn} from app.${table}`),{code:'42501'});
   }
   for(const sql of [
    'select password_hash from app.users',
    'select payload from app.mail_outbox',
    'select request_body from app.payment_checkout_intents',
    'select verifier from app.telegram_phone_attempts',
    'update app.users set is_blocked=true where false',
    'delete from app.notifications where false',
    'set role postgres',
   ])await assert.rejects(pool.query(sql),{code:'42501'});
  });
  await suite.test('only an active administrator can prepare a reviewed archive for another verified account',async()=>{
   const actor=await person(),peer=await person(),admin=await person('admin');
   const data=await readAccountExport(db,admin.token,actor.id,admin.id);
   assert.equal(data.account.email,actor.id+'@deletion.invalid');
   await assert.rejects(readAccountExport(db,peer.token,actor.id,peer.id),{name:'DeletionAccessError'});
   await assert.rejects(readAccountExport(db,admin.token,actor.id,peer.id),{name:'DeletionAccessError'});
   await owner.query('update app.users set email_verified_at=null where id=$1',[actor.id]);
   await assert.rejects(readAccountExport(db,admin.token,actor.id,admin.id),{name:'DeletionAccessError'});
  });
  await suite.test('an export fails if the verified session is revoked during snapshot reads',async()=>{
   for(const revoke of ['session','auth version']){
    const actor=await person();
    let revoked=false;
    const concurrentDb={readTransaction:(read,options)=>db.readTransaction(tx=>read({query:async(sql,values)=>{
     const result=await tx.query(sql,values);
     if(!revoked&&sql.includes('from app.notifications')){
      const invalidated=revoke==='session'?
       await owner.query('delete from app.sessions where token_hash=$1',[load('identity').hashSessionToken(actor.token)]):
       await owner.query('update app.users set auth_version=auth_version+1 where id=$1',[actor.id]);
      assert.equal(invalidated.rowCount,1);
      revoked=true;
     }
     return result;
    }}),options)};
    await assert.rejects(readAccountExport(concurrentDb,actor.token,actor.id),{name:'DeletionAccessError'});
    assert.equal(revoked,true);
   }
  });
  await suite.test('the archive includes every notification across multiple batches from one snapshot',async()=>{
   const actor=await person(),peer=await person(),count=1103;
   const insert=async(id,first,last)=>owner.query(`insert into app.notifications(user_id,event_key,category,tone,title,body,created_at)
    select $1,'export-'||n,'system','info','Notification '||n,'Synthetic message',
      timestamp with time zone '2026-01-01 00:00:00+00'+n*interval '1 second'
    from generate_series($2::int,$3::int) as n`,[id,first,last]);
   await insert(actor.id,1,count);
   await insert(peer.id,1,1);
   let changed=false;
   const concurrentDb={readTransaction:(read,options)=>db.readTransaction(tx=>read({query:async(sql,values)=>{
    const result=await tx.query(sql,values);
    if(!changed&&sql.includes('from app.notifications')){
     await insert(actor.id,count+1,count+1);
     changed=true;
    }
    return result;
   }}),options)};
   const before=await readAccountExport(concurrentDb,actor.token,actor.id);
   assert.equal(changed,true);
   assert.deepEqual(before.notifications.map(row=>row.title),Array.from({length:count},(_,index)=>'Notification '+(index+1)));
   const after=await readAccountExport(db,actor.token,actor.id);
   assert.equal(after.notifications.length,count+1);
   assert.equal(after.notifications.at(-1).title,'Notification '+(count+1));
  });
  await suite.test('the export distinguishes the owner actions from another account’s actions',async()=>{
   const actor=await person(),peer=await person();
   const workStore=new(load('postgres-work-owner-actions').PostgresWorkOwnerActions)(db);
   const applications=new(load('postgres-applications').PostgresApplicationStore)(db,{localActions:true});
   const cancellation=new(load('postgres-checkout-cancellation').PostgresCheckoutCancellation)(db);
   const form=load('work-publication-contract').parseWorkPublicationForm('workRequest',{title:'Синтетический черновик'});
   const createWork=async user=>(await owner.query(`insert into app.work_publications(author_id,kind,creation_key,form)
    values($1,'workRequest',$2,$3) returning id`,[user.id,randomUUID(),form])).rows[0].id;
   const work=await createWork(actor),otherWork=await createWork(peer);
   const createApplication=async(user,target)=>(await owner.query(`insert into app.applications
    (applicant_id,work_publication_id,creation_key,target_revision,specialist_revision,snapshot)
    values($1,$2,$3,1,1,'{}') returning id`,[user.id,target,randomUUID()])).rows[0].id;
   const application=await createApplication(actor,otherWork),otherApplication=await createApplication(peer,work);
   const payment=await purchase(actor),otherPayment=await purchase(peer);
   for(const [user,publicationId,applicationId,checkout,reason] of [
    [actor,work,application,payment,'Мой черновик больше не нужен'],
    [peer,otherWork,otherApplication,otherPayment,'Причина другой стороны']
   ]){
    await applications.withdraw(user.token,user.id,applicationId,'1');
    await workStore.change(user.token,user.id,{operationId:randomUUID(),publicationId,kind:'workRequest',
     expectedRevision:'1',action:'remove',reason});
    await cancellation.cancel(user.token,user.id,{paymentId:checkout.order.id,targetType:'listing'});
   }
   const data=await readAccountExport(db,actor.token,actor.id);
   assert.deepEqual(data.workOwnerActions.map(row=>[row.publication_id,row.action,row.reason,row.resulting_revision,row.status]),
    [[work,'remove','Мой черновик больше не нужен','2','archived']]);
   assert.deepEqual(data.applicationWithdrawals.map(row=>[row.application_id,row.withdrawn_revision]),[[application,'1']]);
   assert.ok(data.applicationWithdrawals[0].withdrawn_at);
   assert.deepEqual(data.payments.map(row=>[row.id,row.status,Boolean(row.cancelled_at)]),[[payment.order.id,'failed',true]]);
   const json=JSON.stringify(data);
   for(const privateValue of [peer.id,otherApplication,otherPayment.order.id,'Причина другой стороны'])
    assert.equal(json.includes(privateValue),false);
  });
  await suite.test('completed publication stays in retention review without an unfinished payment',async()=>{
   const actor=await person(),p=await purchase(actor),binding=await p.store.authorizeDispatch(actor.token,actor.id,p.order.id),provider=randomUUID();
   const intents=new(load('postgres-payment-intents').PostgresPaymentIntentStore)(db);await intents.authorize(binding);await intents.bindProvider(binding,provider);
   await owner.query("update app.payment_orders set status='succeeded' where id=$1",[p.order.id]);
   await owner.query("insert into app.payment_verifications(intent_id,provider_payment_id,status,captured_at) values($1,$2,'succeeded',to_char(clock_timestamp() at time zone 'UTC','YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"'))",[p.order.id,provider]);
   await new(load('postgres-listing-payment-fulfillment').PostgresListingPaymentFulfillmentStore)(db,p.merchant,{postmoderation:true,renewals:true}).fulfill(p.order.id);
   const result=await plan(actor);assert.equal(result.counts.openPayments,'0');assert.equal(result.decision,'storage-policy-review');
   const before=(await owner.query('select request_body from app.payment_checkout_intents where id=$1',[p.order.id])).rows[0];await plan(actor);assert.deepEqual((await owner.query('select request_body from app.payment_checkout_intents where id=$1',[p.order.id])).rows[0],before);
  });
  await suite.test('the account export includes the paid extension of only its own placements',async()=>{
   const intents=new(load('postgres-payment-intents').PostgresPaymentIntentStore)(db);
   async function renewPlacement(actor){
    const {id,order,store,merchant}=await purchase(actor);
    const fulfill=new(load('postgres-listing-payment-fulfillment').PostgresListingPaymentFulfillmentStore)(db,merchant,{postmoderation:true,renewals:true});
    async function capture(paymentId){
     const binding=await store.authorizeDispatch(actor.token,actor.id,paymentId),provider=randomUUID();
     await intents.authorize(binding);await intents.bindProvider(binding,provider);
     await owner.query("update app.payment_orders set status='succeeded' where id=$1",[paymentId]);
     await owner.query(`insert into app.payment_verifications(intent_id,provider_payment_id,status,captured_at)
      values($1,$2,'succeeded',to_char(clock_timestamp() at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'))`,[paymentId,provider]);
     assert.equal((await fulfill.fulfill(paymentId)).state,'fulfilled');
     return provider;
    }
    await capture(order.id);
    const first=await store.readOrder(actor.token,actor.id,order.id);
    const quote=await store.preview(actor.token,actor.id,id,'1');
    const renewal=await store.prepare(actor.token,actor.id,{listingId:id,expectedRevision:'1',creationKey:randomUUID(),
     expectedTariffId:quote.tariff.id,expectedAmount:quote.tariff.amount,expectedDurationDays:quote.tariff.durationDays});
    const provider=await capture(renewal.id),second=await store.readOrder(actor.token,actor.id,renewal.id);
    assert.equal(second.fulfillment.publishedAt,first.fulfillment.expiresAt);
    return {firstId:order.id,renewalId:renewal.id,period:second.fulfillment,provider};
   }
   const actor=await person(),own=await renewPlacement(actor),other=await renewPlacement(await person());
   const exported=await readAccountExport(db,actor.token,actor.id);
   assert.deepEqual(exported.paymentRenewals?.map(row=>[row.intent_id,row.previous_intent_id,
    row.additional_starts_at.toISOString(),row.additional_expires_at.toISOString()]),
    [[own.renewalId,own.firstId,new Date(own.period.publishedAt).toISOString(),new Date(own.period.expiresAt).toISOString()]]);
   for(const privateValue of [own.provider,other.firstId,other.renewalId,other.provider])
    assert.equal(JSON.stringify(exported).includes(privateValue),false);
  });
  await suite.test('the approved archive is served only to the matching live PostgreSQL principal',async t=>{
   const actor=await person(),peer=await person(),reviewer=await person('admin'),own=await purchase(actor);
   const binding=await own.store.authorizeDispatch(actor.token,actor.id,own.order.id),provider=randomUUID();
   const intents=new(load('postgres-payment-intents').PostgresPaymentIntentStore)(db);
   await intents.authorize(binding);await intents.bindProvider(binding,provider);
   await owner.query("update app.payment_orders set status='succeeded' where id=$1",[own.order.id]);
   const capturedAt=(await owner.query("select to_char(clock_timestamp() at time zone 'UTC','YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"') as value")).rows[0].value;
   await owner.query("insert into app.payment_verifications(intent_id,provider_payment_id,status,captured_at) values($1,$2,'succeeded',$3)",[own.order.id,provider,capturedAt]);
   const result=await new(load('postgres-listing-payment-fulfillment').PostgresListingPaymentFulfillmentStore)(db,own.merchant,{postmoderation:true,renewals:true}).fulfill(own.order.id);
   assert.equal(result.state,'fulfilled');
   const root=await mkdtemp(join(tmpdir(),'blizhniy-export-db-'));
   t.after(()=>rm(root,{recursive:true}));
   const input=join(root,'input'),delivery=join(root,'delivery'),mediaRoot=join(root,'storage');
   await mkdir(input,{mode:0o700});await mkdir(delivery,{mode:0o700});await mkdir(mediaRoot,{mode:0o700});
   await writeFile(join(mediaRoot,'.writer.lock'),'',{flag:'wx',mode:0o600});
   const files=await loadMediaModule('media-files').createLocalMediaFileStore(mediaRoot);
   const worker=await fileWorkerModule().createLocalMediaFileWorker(process.cwd(),mediaRoot);
   const repo=new(loadMediaModule('media-metadata').MediaMetadataRepository)(db,files,true);
   const writer=new(loadMediaModule('media-write').LocalMediaWriter)(repo,worker);
   const bytes=Buffer.from('UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA','base64');
   const image={mimeType:'image/webp',width:1,height:1,size:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')};
   const photos=[];
   for(const user of [actor,peer]){
    const photo=(await repo.reserve(user.token,randomUUID(),image)).id;
    await writer.write(user.token,photo,{...image,bytes});
    photos.push(photo);
   }
   const rental=(await owner.query("insert into app.listings(author_id,listing_type,category_id,city_id,title,description) values($1,'rent',$2,$3,'Синтетическая аренда','Аренда для проверки архива') returning id",[actor.id,category,city])).rows[0].id;
   await owner.query('insert into app.listing_photos(listing_id,media_id,position) values($1,$2,0)',[rental,photos[0]]);
   const peerBookingNote='Текст второй стороны, скрытый в выгрузке';
   const booking=await db.transaction(async tx=>{
    await tx.query("select set_config('blizhniy.booking_actor',$1,true)",[peer.id]);
    return(await tx.query("insert into app.booking_requests(listing_id,guest_id,creation_key,mode,start_date,end_date,guests,total,details_snapshot) values($1,$2,$3,'stay',current_date+2,current_date+3,1,100,$4) returning id",
     [rental,peer.id,randomUUID(),JSON.stringify({hostContact:peerBookingNote})])).rows[0].id;
   });
   await db.transaction(async tx=>{
    await tx.query("select set_config('blizhniy.booking_actor',$1,true)",[actor.id]);
    await tx.query("update app.booking_requests set status='accepted',revision=revision+1 where id=$1",[booking]);
   });
   const workForm=load('work-publication-contract').parseWorkPublicationForm('workRequest',{title:'Синтетический заказ',description:'Синтетический заказ для проверки архива'});
   const work=(await owner.query("insert into app.work_publications(author_id,kind,creation_key,form) values($1,'workRequest',$2,$3) returning id",
    [actor.id,randomUUID(),workForm])).rows[0].id;
   const serviceForm=load('service-publication-contract').parseServicePublicationForm('specialist',{title:'Синтетическая анкета'});
   const service=(await owner.query("insert into app.service_publications(author_id,kind,creation_key,form) values($1,'specialist',$2,$3) returning id",
    [actor.id,randomUUID(),serviceForm])).rows[0].id;
   const foreign=await purchase(peer);
   const foreignNote='Решение по чужому объявлению',blockReason='Причина блокировки собственного объявления';
   await owner.query(`insert into app.listing_moderation(listing_id,revision,state,decided_at,decided_by,decision_note)
    values($1,1,'rejected',clock_timestamp()+interval '1 second',$3,'Правки объявления'),
     ($2,1,'rejected',clock_timestamp()+interval '1 second',$3,$4)`,[own.id,foreign.id,reviewer.id,foreignNote]);
   await owner.query("insert into app.work_moderation(publication_id,revision) values($1,1)",[work]);
   await owner.query(`insert into app.service_moderation(publication_id,revision,state,decided_at,decided_by)
    values($1,1,'approved',clock_timestamp()+interval '1 second',$2)`,[service,reviewer.id]);
   await owner.query('insert into app.listing_blocks(listing_id,blocked_by,blocked_revision,reason) values($1,$2,1,$3)',[own.id,reviewer.id,blockReason]);
   await owner.query('insert into app.listing_owner_removals(listing_id,owner_id,removed_revision) values($1,$2,1)',[own.id,actor.id]);
   const peerMessage='Текст отклика другой стороны';
   const application=(await owner.query(`insert into app.applications(applicant_id,work_publication_id,creation_key,target_revision,specialist_revision,snapshot,message,status,is_paid,sent_at,created_at)
    values($1,$2,$3,1,1,$4,$5,'sent',true,statement_timestamp(),statement_timestamp()) returning id`,
    [peer.id,work,randomUUID(),JSON.stringify({email:peer.id+'@deletion.invalid',phone:peer.phone}),peerMessage])).rows[0].id;
   await owner.query("update app.applications set status='selected' where id=$1",[application]);
   const data=await readAccountExport(db,actor.token,actor.id);
   const invalidInput=join(root,'invalid-input'),photoPath=join(mediaRoot,photos[0]+'.webp');
   await mkdir(invalidInput,{mode:0o700});
   const damaged=Buffer.from(bytes);damaged[damaged.length-1]^=1;
   await writeFile(photoPath,damaged);
   await assert.rejects(writeAccountExportFiles(data,invalidInput,mediaRoot));
   await assert.rejects(readFile(join(invalidInput,'account.json')),{code:'ENOENT'});
   await writeFile(photoPath,bytes);
   assert.equal(await writeAccountExportFiles(data,input,mediaRoot),1);
   const disclosure={processingConfirmed:true,purpose:'Синтетическая проверка',basis:'Стендовое дело',
    methods:'Чтение снимка и сборка архива',operatorName:'Стендовый оператор',operatorAddress:'Адрес тестового контура',
    sources:'Тестовые записи',recipients:'Владелец',retention:'На время репетиции',rights:'Через форму тестового обращения',
    internationalTransfers:'В репетиции отсутствуют',processors:'В репетиции отсутствуют',
    safeguards:'Закрытый каталог и проверка сессии',otherInformation:'Для репетиции отсутствует'};
   const {id}=await publishLocalAccountArchive(input,delivery,actor.id,disclosure);
   const origin='https://example.invalid',store=new(load('postgres-account-deletion').PostgresAccountDeletionStore)(db);
   const handler=createLocalAccountExportHandler({origin,delivery,session:token=>store.session(token),allow:async()=>true});
   const download=token=>handler(new Request(origin+'/api/account/export',{method:'POST',headers:{
    host:'example.invalid',origin,'x-real-ip':'127.0.0.1','x-blizhniy-request':'1','content-type':'application/json',
    cookie:'__Host-blizhniy_session='+token},body:JSON.stringify({access:'account',id})}));
   assert.equal((await download(peer.token)).status,404);
   const response=await download(actor.token);
   assert.equal(response.status,200);
   const copy=join(root,'download.tar.gz');
   await writeFile(copy,Buffer.from(await response.arrayBuffer()),{mode:0o600});
   const exported=JSON.parse((await run('/usr/bin/tar',['-xOzf',copy,'--','account.json'])).stdout);
   assert.deepEqual(JSON.parse((await run('/usr/bin/tar',['-xOzf',copy,'--','processing.json'])).stdout),disclosure);
   assert.equal(exported.account.id,actor.id);
   assert.deepEqual(exported.payments.map(row=>row.id),[own.order.id]);
   assert.deepEqual(exported.payments.map(row=>[row.is_test,row.status,row.verification_status,row.captured_at]),[[true,'succeeded','succeeded',capturedAt]]);
   assert.ok(exported.payments[0].fulfilled_at);
   assert.deepEqual(exported.listings.map(row=>row.id).sort(),[own.id,rental].sort());
   assert.deepEqual(exported.publicationReviews.map(row=>[row.kind,row.publication_id,row.revision,row.state,row.decision_note]),[
    ['listing',own.id,'1','rejected','Правки объявления'],['service',service,'1','approved',null],['work',work,'1','pending',null]
   ]);
   assert.deepEqual(exported.listingBlocks.map(row=>[row.listing_id,row.blocked_revision,row.reason]),[[own.id,'1',blockReason]]);
   assert.deepEqual(exported.listingRemovals.map(row=>[row.listing_id,row.removed_revision]),[[own.id,'1']]);
   assert.deepEqual(exported.bookings.map(row=>[row.id,row.side]),[[booking,'host']]);
   assert.deepEqual(exported.bookingEvents.map(row=>[row.booking_id,row.status,row.actor_is_owner]),[[booking,'pending',false],[booking,'accepted',true]]);
   assert.deepEqual(exported.applications.map(row=>[row.id,row.side,row.message,row.profile]),[[application,'recipient',null,null]]);
   assert.deepEqual(exported.applicationContactViews.map(row=>[row.application_id,row.evidence]),[[application,'recipient_read']]);
   assert.deepEqual(exported.applicationSelections.map(row=>row.application_id),[application]);
   assert.deepEqual(exported.listingPhotos.map(row=>[row.listing_id,row.media_id]),[[rental,photos[0]]]);
   const mediaPath='media/'+photos[0]+'.webp';
   assert.deepEqual(exported.media.map(row=>row.file),[mediaPath]);
   const listed=(await run('/usr/bin/tar',['-tzf',copy])).stdout.trim().split('\n');
   assert.deepEqual(listed.sort(),['account.json','processing.json','media/',mediaPath].sort());
   assert.deepEqual((await run('/usr/bin/tar',['-xOzf',copy,'--',mediaPath],{encoding:'buffer'})).stdout,bytes);
   const json=JSON.stringify(exported);
   for(const privateValue of [peer.id,peer.phone,peerMessage,peerBookingNote,photos[1],provider,reviewer.id,foreign.id,foreignNote])
    assert.equal(json.includes(privateValue),false);
   await owner.query('update app.users set auth_version=auth_version+1 where id=$1',[actor.id]);
   assert.equal((await download(actor.token)).status,401);
  });
  await suite.test('pending media and unknown mail are operational blockers and admin accounts require manual review',async()=>{
   const actor=await person();await owner.query("insert into app.media_objects(owner_id,intent_id,mime_type,width,height,size,sha256) values($1,$2,'image/webp',2,2,12,$3)",[actor.id,randomUUID(),'a'.repeat(64)]);
   await owner.query("insert into app.mail_outbox(id,user_id,purpose,key_id,payload,created_at,expires_at,state) values($1,$2,'confirm',$3,$4,date_trunc('milliseconds',clock_timestamp()),date_trunc('milliseconds',clock_timestamp())+interval '30 minutes','unknown')",[randomUUID(),actor.id,'a'.repeat(32),Buffer.concat([Buffer.from([1]),Buffer.alloc(29)])]);
   const result=await plan(actor);assert.equal(result.counts.openUploads,'1');assert.equal(result.counts.openMail,'1');assert.equal(result.decision,'manual-review');assert.equal((await plan(await person('admin'))).decision,'manual-review');
  });
  await suite.test('bookings are found for host and guest; cancellation preserves history instead of an open blocker',async()=>{
   const host=await person(),guest=await person();
   const listing=(await owner.query("insert into app.listings(author_id,listing_type,category_id,city_id,title,description) values($1,'rent',$2,$3,'Синтетическая аренда','Проверка связанной брони.') returning id",[host.id,category,city])).rows[0].id;
   const booking=await db.transaction(async tx=>{
    await tx.query("select set_config('blizhniy.booking_actor',$1,true)",[guest.id]);
    return(await tx.query("insert into app.booking_requests(listing_id,guest_id,creation_key,mode,start_date,end_date,guests,total,details_snapshot) values($1,$2,$3,'stay',current_date+2,current_date+3,1,100,'{}') returning id",[listing,guest.id,randomUUID()])).rows[0].id;
   });
   for(const actor of [host,guest]){const result=await plan(actor);assert.equal(result.counts.openBookings,'1');assert.equal(result.decision,'manual-review');}
   await db.transaction(async tx=>{await tx.query("select set_config('blizhniy.booking_actor',$1,true)",[guest.id]);await tx.query("update app.booking_requests set status='cancelled',revision=revision+1,cancelled_by=$2,cancellation_reason='Синтетическая отмена' where id=$1",[booking,guest.id]);});
   const result=await plan(guest);assert.equal(result.counts.openBookings,'0');assert.equal(result.counts.bookings,'1');assert.equal(result.decision,'storage-policy-review');
   const guestExport=await readAccountExport(db,guest.token,guest.id),hostExport=await readAccountExport(db,host.token,host.id);
   assert.equal(guestExport.bookings[0].side,'guest');
   assert.equal(guestExport.bookings[0].cancellation_reason,'Синтетическая отмена');
   assert.equal(hostExport.bookings[0].side,'host');
   assert.equal(hostExport.bookings[0].cancellation_reason,null);
  });
  await suite.test('an incoming response purchase belongs to the requester preflight even when another user paid',async()=>{
   const recipient=await person(),payer=await person();
   const work=(await owner.query("insert into app.work_publications(author_id,kind,creation_key,form) values($1,'workRequest',$2,$3) returning id",[recipient.id,randomUUID(),load('work-publication-contract').parseWorkPublicationForm('workRequest',{title:'Синтетический заказ',description:'Синтетическая проверка входящих откликов.'})])).rows[0].id;
   const application=(await owner.query("insert into app.applications(applicant_id,work_publication_id,creation_key,target_revision,specialist_revision,snapshot) values($1,$2,$3,1,1,'{}') returning id",[payer.id,work,randomUUID()])).rows[0].id;
   const id=randomUUID(),body=JSON.stringify({amount:{value:'99.00',currency:'RUB'},capture:true,confirmation:{type:'redirect',return_url:'https://example.invalid/'},metadata:{localPaymentId:id,targetId:application,targetType:'application',tariffId:'response-payment'}});
   await db.transaction(async tx=>{
    await new(load('postgres-payment-intents').PostgresPaymentIntentStore)(db).persistInTransaction(tx,{id,ownerId:payer.id,targetType:'application',targetId:application,targetRevision:'1',tariffId:'response-payment',amount:'99.00',durationDays:null,shopId:'local-fixture-shop',isTest:true,requestBody:body});
    await tx.query("insert into app.payment_orders(id,owner_id,creation_key,target_type,target_id,target_revision) values($1,$2,$3,'application',$4,1)",[id,payer.id,randomUUID(),application]);
   });
   for(const actor of [recipient,payer]){const result=await plan(actor);assert.equal(result.counts.applications,'1');assert.equal(result.counts.openPayments,'1');assert.equal(result.decision,'manual-review');}
   assert.equal((await plan(await person())).counts.openPayments,'0');
  });
  await suite.test('a reserved refund is operationally unfinished even after the original payment was fulfilled',async()=>{
   const actor=await person(),p=await purchase(actor),binding=await p.store.authorizeDispatch(actor.token,actor.id,p.order.id),provider=randomUUID();
   const intents=new(load('postgres-payment-intents').PostgresPaymentIntentStore)(db);await intents.authorize(binding);await intents.bindProvider(binding,provider);
   await owner.query("update app.payment_orders set status='succeeded' where id=$1",[p.order.id]);
   await owner.query("insert into app.payment_verifications(intent_id,provider_payment_id,status,captured_at) values($1,$2,'succeeded',to_char(clock_timestamp() at time zone 'UTC','YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"'))",[p.order.id,provider]);
   await new(load('postgres-listing-payment-fulfillment').PostgresListingPaymentFulfillmentStore)(db,p.merchant,{postmoderation:true,renewals:true}).fulfill(p.order.id);
   await owner.query('insert into app.payment_refund_reservations(id,payment_intent_id,provider_payment_id,merchant_shop_id,is_test,amount) values($1,$2,$3,$4,true,$5)',[randomUUID(),p.order.id,provider,p.merchant.shopId,p.order.amount]);
   const result=await plan(actor);assert.equal(result.counts.openPayments,'0');assert.equal(result.counts.openRefunds,'1');assert.equal(result.decision,'manual-review');
   const exported=await readAccountExport(db,actor.token,actor.id);
   assert.equal(exported.refunds.length,1);
   assert.equal(exported.refunds[0].payment_intent_id,p.order.id);
   assert.equal(exported.refunds[0].amount,p.order.amount);
   assert.ok(!JSON.stringify(exported).includes(provider));
  });
  await suite.test('a coherent advisory snapshot does not authorize acting on a case changed concurrently',async()=>{
   const actor=await person(),moderator=await person('admin'),store=new(load('postgres-account-deletion').PostgresAccountDeletionStore)(db);let changed=false;
   const result=await db.readTransaction(tx=>inspectAccountDeletionCase({query:async(sql,values)=>{
    const rows=await tx.query(sql,values);
    if(!changed&&sql.includes('from app.account_deletion_requests r join app.users')){changed=true;await store.begin(moderator.token,moderator.id,actor.request.id,'1');}
    return rows;
   }},actor.request.id,'1'),{timeoutMs:5000});
   assert.equal(result.requestRevision,'1');assert.equal(result.executionAuthorized,false);
   await assert.rejects(plan(actor),{name:'DeletionPreflightCaseError'});
   const latest=await db.readTransaction(tx=>inspectAccountDeletionCase(tx,actor.request.id,'2'),{timeoutMs:5000});assert.equal(latest.requestRevision,'2');
   await store.resolve(moderator.token,moderator.id,actor.request.id,'2',{resolution:'declined',caseReference:'SYNTHETIC_CASE_0001',confirmedManualDecision:true});
   await assert.rejects(db.readTransaction(tx=>inspectAccountDeletionCase(tx,actor.request.id,'3'),{timeoutMs:5000}),{name:'DeletionPreflightCaseError'});
  });
  await suite.test('notification inventory counts only the subject and reports ambiguous delivery before erasure',async()=>{
   for(const name of ['0064-inbox-notification-preferences','0085-business-email','0086-push-subscriptions','0087-push-delivery']){
    await owner.query(await readFile(new URL('../database/candidates/'+name+'.sql',import.meta.url),'utf8'));
   }
   const actor=await person(),peer=await person(),unrelated=await person();
   const endpoint=value=>'https://fcm.googleapis.com/fcm/send/synthetic-'+value.id;
   const browserAuth=randomBytes(16).toString('base64url');
   const browserKey=createECDH('prime256v1').generateKeys().toString('base64url');
   for(const value of [actor,peer]){
    await owner.query("update app.cabinet_profiles set profile=profile||'{\"pushNotifications\":true}'::jsonb where user_id=$1",[value.id]);
    await owner.query('select app_push.set_subscription($1,$2,$3,$4,$5,null)',[load('identity').hashSessionToken(value.token),value.id,endpoint(value),browserKey,browserAuth]);
   }
   const event=async value=>(await owner.query("insert into app.notifications(user_id,event_key,category,tone,title,body) values($1,$2,'booking','info','Уведомление','Синтетическая запись') returning id",[value.id,'synthetic-'+value.id])).rows[0].id;
   const id=await event(actor);await event(peer);
   await owner.query("update notification_delivery.business_email set state='unknown',last_code='UNKNOWN' where notification_id=$1",[id]);
   await owner.query("update app_push.deliveries set state='unknown',last_code='unknown' where notification_id=$1",[id]);
   const result=await plan(actor);
   assert.equal(result.counts.notifications,'1');
   assert.equal(result.counts.businessMail,'1');
   assert.equal(result.counts.pushSubscriptions,'1');
   assert.equal(result.counts.pushDeliveries,'1');
   assert.equal(result.counts.openMail,'1');
   assert.equal(result.counts.openPush,'1');
   assert.deepEqual(result.blockers,[{code:'MAIL_IN_FLIGHT',count:'1'},{code:'PUSH_IN_FLIGHT',count:'1'}]);
   assert.equal(result.executionAuthorized,false);
   assert.equal(result.decision,'manual-review');
   for(const secret of [endpoint(actor),endpoint(peer),browserAuth,browserKey])assert.equal(JSON.stringify(result).includes(secret),false);
   assert.equal((await plan(peer)).counts.openMail,'0');
   assert.equal((await plan(peer)).counts.openPush,'0');
   assert.equal((await plan(unrelated)).counts.notifications,'0');
   assert.equal((await owner.query('select state from app_push.deliveries where notification_id=$1',[id])).rows[0].state,'unknown');
   await owner.query('delete from app.sessions where user_id=$1',[actor.id]);
   const after=await plan(actor);
   assert.equal(after.counts.pushSubscriptions,'0');
   assert.equal(after.counts.pushDeliveries,'1');
   await owner.query('alter table app_push.subscriptions rename to absent_subscriptions');
   try{await assert.rejects(plan(actor),{name:'DeletionPreflightUnavailableError'});}
   finally{await owner.query('alter table app_push.absent_subscriptions rename to subscriptions');}
  });
  await suite.test('the archive contains only the account views recorded in migration 0066 across listing pages',async t=>{
   const actor=await person(),peer=await person(),publisher=await person();
   const secret=randomBytes(32).toString('hex');
   await owner.query(await readFile(new URL('../database/candidates/0066-listing-views.sql',import.meta.url),'utf8'));
   const {rows:listings}=await owner.query(`insert into app.listings(author_id,listing_type,category_id,city_id,title,description,
    status,is_paid,published_at,expires_at)
    select $1,'sell',$2,$3,'Синтетическая карточка просмотров','Проверка истории просмотров.',
      'published',true,now(),now()+interval '1 day' from generate_series(1,503) returning id`,[publisher.id,category,city]);
   const ids=listings.map(row=>row.id).sort(),ownIds=[ids[0],ids.at(-1)],peerId=ids[1],guestId=ids[2];
   const save=async(id,viewer)=>{
    const digest=createHmac('sha256',secret).update(`listing-view:${id}:${viewer}`).digest();
    const result=await owner.query('select app_stats.record_listing_view($1,$2,true) as total',[id,digest]);
    assert.equal(result.rows[0].total,1);
    return digest.toString('hex');
   };
   const privateDigests=[];
   for(const id of ownIds)privateDigests.push(await save(id,'user:'+actor.id));
   privateDigests.push(await save(peerId,'user:'+peer.id),await save(guestId,'guest:'+actor.id));
   await assert.rejects(readAccountExport(db,actor.token,actor.id),/listing view key/i);
   const options={listingViewRateSecret:secret};
   const actual=await readAccountExport(db,actor.token,actor.id,undefined,options);
   assert.deepEqual(actual.listingViews,ownIds.map(listing_id=>({listing_id})));
   assert.deepEqual((await readAccountExport(db,peer.token,peer.id,undefined,options)).listingViews,[{listing_id:peerId}]);
   await assert.rejects(readAccountExport(db,peer.token,actor.id,undefined,options),{name:'DeletionAccessError'});
   const directory=await mkdtemp(join(tmpdir(),'blizhniy-export-listing-views-'));
   t.after(()=>rm(directory,{recursive:true}));
   await writeAccountExportFiles(actual,directory,join(directory,'storage'));
   const serialized=await readFile(join(directory,'account.json'),'utf8');
   assert.deepEqual(JSON.parse(serialized).listingViews,actual.listingViews);
   for(const value of [...privateDigests,secret,peer.id,peerId,guestId,'viewer_digest'])
    assert.equal(serialized.includes(value),false);
   const inspect=(subject,config)=>db.readTransaction(tx=>inspectAccountDeletionCase(tx,subject.request.id,subject.request.revision,config),{timeoutMs:5000});
   await assert.rejects(inspect(actor),{name:'DeletionPreflightUnavailableError'});
   const advisory=await inspect(actor,options);
   assert.equal(advisory.counts.listingViews,'2');
   assert.deepEqual(advisory.retentionReview,[{code:'LISTING_VIEW_HISTORY',count:'2'}]);
   assert.equal(advisory.decision,'storage-policy-review');
   assert.equal(advisory.executionAuthorized,false);
   assert.equal((await inspect(peer,options)).counts.listingViews,'1');
  });
  await suite.test('self-service removes only the verified ordinary account and its dependent data atomically',async()=>{
   const {hashPassword,hashSessionToken}=load('identity');
   const secret=randomBytes(16).toString('hex')+'Aa1!',digest=await hashPassword(secret);
   async function member(role='user'){
    const id=randomUUID(),token=randomBytes(32).toString('hex'),phone='+7999'+randomInt(1000000,9999999);
    await owner.query('insert into app.users(id,email,password_hash,role,email_verified_at) values($1,$2,$3,$4,clock_timestamp())',[id,id+'@deletion.invalid',digest,role]);
    await owner.query('insert into app.cabinet_profiles(user_id,profile) values($1,$2)',[id,{name:'Синтетический профиль',phone,organization:{name:'Организация'}}]);
    await owner.query('insert into app.telegram_phone_bindings(user_id,phone,telegram_subject) values($1,$2,$3)',[id,phone,'synthetic-'+id]);
    await owner.query("insert into app.sessions(token_hash,user_id,scope,auth_version) values($1,$2,'app',0),($3,$2,'app',0)",[hashSessionToken(token),id,randomBytes(32).toString('hex')]);
    await owner.query("insert into app.registration_legal(user_id,document,version) values($1,'agreement','2026-01-01')",[id]);
    for(const table of ['email_confirmations','password_recoveries'])
     await owner.query('insert into app.'+table+'(token_hash,user_id,email,auth_version) values($1,$2,$3,0)',[randomBytes(32).toString('hex'),id,id+'@deletion.invalid']);
    await owner.query("insert into app.notifications(user_id,event_key,category,tone,title,body) values($1,$2,'booking','info','Уведомление','Синтетическая запись')",[id,'synthetic-'+id]);
    await owner.query("insert into app.mail_outbox(id,user_id,purpose,key_id,payload,created_at,expires_at) values($1,$2,'confirm',$3,$4,date_trunc('milliseconds',clock_timestamp()),date_trunc('milliseconds',clock_timestamp())+interval '30 minutes')",[randomUUID(),id,'a'.repeat(32),Buffer.concat([Buffer.from([1]),Buffer.alloc(29)])]);
    return {id,token,phone};
   }
   await owner.query('create role blizhniy_runtime; grant usage on schema app to blizhniy_runtime; grant select on app.users,app.sessions to blizhniy_runtime; grant update(auth_version) on app.users to blizhniy_runtime; grant update(last_seen_at) on app.sessions to blizhniy_runtime');
   { // Before 0112 only a verified owner may open a review case.
    await owner.query('grant select,insert(user_id) on app.account_deletion_requests to blizhniy_runtime');
    try{
     const web={transaction:work=>db.transaction(async tx=>{await tx.query('set local role blizhniy_runtime');return work(tx);})};
     const fallback=new(load('postgres-account-deletion').PostgresAccountDeletionStore)(web);
     const subject=await member(),other=await member();
     const cases=async()=> (await owner.query("select status from app.account_deletion_requests where user_id=$1",[subject.id])).rows;
     await assert.rejects(fallback.erase(other.token,subject.id,secret),{name:'DeletionAccessError'});
     assert.equal(await fallback.erase(subject.token,subject.id,secret+'x'),'password');
     assert.deepEqual(await cases(),[]);
     const submit=()=>fallback.erase(subject.token,subject.id,secret);
     assert.deepEqual(await Promise.all([submit(),submit()]),['requested','requested']);
     assert.deepEqual(await cases(),[{status:'requested'}]);
     assert.equal((await fallback.session(subject.token)).id,subject.id);
    }finally{
     await owner.query('revoke select,insert(user_id) on app.account_deletion_requests from blizhniy_runtime');
    }
   }
   await owner.query(await readFile(new URL('../database/candidates/0112-account-erasure.sql',import.meta.url),'utf8'));
   const asWeb={transaction:work=>db.transaction(async tx=>{await tx.query('set local role blizhniy_runtime');return work(tx);})};
   const store=new(load('postgres-account-deletion').PostgresAccountDeletionStore)(asWeb);
   const actor=await member(),peer=await member(),admin=await member('admin');
   const erase=subject=>store.erase(subject.token,subject.id,secret);
   const count=async(table,id,column='user_id')=>(await owner.query('select count(*)::int as n from app.'+table+' where '+column+'=$1',[id])).rows[0].n;
   assert.equal((await owner.query("select has_table_privilege('blizhniy_runtime','app.users','DELETE') as allowed")).rows[0].allowed,false);
   await assert.rejects(store.erase(actor.token,peer.id,secret),{name:'DeletionAccessError'});
   assert.equal(await store.erase(actor.token,actor.id,secret+'x'),'password');
   assert.equal(await erase(admin),'review');
   await owner.query("insert into app.listings(author_id,listing_type,category_id,city_id,title,description,contact_phone) values($1,'sell',$2,$3,'Проверка','Синтетическое описание для проверки удаления.',$4)",[actor.id,category,city,actor.phone]);
   assert.equal(await count('sessions',actor.id),2);
   assert.equal(await erase(actor),'deleted');
   const receipt=async id=>(await owner.query('select 1 from app_erasure.receipts where subject_hash=sha256(uuid_send($1::uuid))',[id])).rowCount;
   assert.equal(await receipt(actor.id),1);
   assert.equal(await receipt(admin.id),0);
   const rights=await owner.query(`select
    has_table_privilege('blizhniy_runtime','app_erasure.receipts','SELECT,INSERT,UPDATE,DELETE,TRUNCATE') as ledger,
    has_function_privilege('blizhniy_runtime','app_erasure.erase_unlinked(uuid)','EXECUTE') as helper`);
   assert.deepEqual(rights.rows,[{ledger:false,helper:false}]);
   await assert.rejects(erase(actor),{name:'AppSessionAccessError'});
   assert.equal(await count('users',actor.id,'id'),0);
   assert.equal(await count('listings',actor.id,'author_id'),0);
   for(const table of ['sessions','cabinet_profiles','telegram_phone_bindings','registration_legal','email_confirmations','password_recoveries','notifications','mail_outbox']){
    assert.equal(await count(table,actor.id),0,table);
    assert.ok(await count(table,peer.id)>0,table);
   }
   const paid=await member();await purchase(paid);
   assert.equal(await erase(paid),'requested');
   assert.equal(await count('payment_orders',paid.id,'owner_id'),1);
   assert.equal(await count('sessions',paid.id),2);
   const media=await member();
   await owner.query("insert into app.media_objects(owner_id,intent_id,mime_type,width,height,size,sha256) values($1,$2,'image/webp',2,2,12,$3)",[media.id,randomUUID(),'a'.repeat(64)]);
   assert.equal(await erase(media),'requested');
   assert.equal(await count('cabinet_profiles',media.id),1);
   await owner.query("update app.mail_outbox set state='unknown' where user_id=$1",[peer.id]);
   assert.equal(await erase(peer),'requested');
   assert.equal(await count('sessions',peer.id),2);
   assert.equal(await erase(paid),'requested');
   for(const subject of [paid,peer,media])assert.equal(await count('account_deletion_requests',subject.id),1);
   for(const subject of [paid,peer,media])assert.equal(await receipt(subject.id),0);
   const rollback=await member();
   await owner.query("alter table app_erasure.receipts add constraint simulate_unavailable check (false) not valid");
   try{
    await assert.rejects(erase(rollback),{code:'23514'});
    assert.equal(await count('sessions',rollback.id),2);
    assert.equal(await count('cabinet_profiles',rollback.id),1);
    assert.equal(await receipt(rollback.id),0);
   }finally{await owner.query('alter table app_erasure.receipts drop constraint simulate_unavailable');}
   assert.equal(await erase(rollback),'deleted');
   assert.equal(await receipt(rollback.id),1);
   assert.equal(await count('account_deletion_requests',admin.id),0);
   const host=await member(),guest=await member();
   const listing=(await owner.query("insert into app.listings(author_id,listing_type,category_id,city_id,title,description) values($1,'rent',$2,$3,'Синтетическая аренда','Проверка связанной брони.') returning id",[host.id,category,city])).rows[0].id;
   const booking=await db.transaction(async tx=>{
    await tx.query("select set_config('blizhniy.booking_actor',$1,true)",[guest.id]);
    return(await tx.query("insert into app.booking_requests(listing_id,guest_id,creation_key,mode,start_date,end_date,guests,total,details_snapshot) values($1,$2,$3,'stay',current_date+2,current_date+3,1,100,'{}') returning id",[listing,guest.id,randomUUID()])).rows[0].id;
   });
   for(const party of [host,guest])assert.equal(await erase(party),'requested');
   assert.equal(await count('booking_requests',booking,'id'),1);
   const recipient=await member(),payer=await member();
   const work=(await owner.query("insert into app.work_publications(author_id,kind,creation_key,form) values($1,'workRequest',$2,$3) returning id",[recipient.id,randomUUID(),load('work-publication-contract').parseWorkPublicationForm('workRequest',{title:'Синтетический заказ',description:'Синтетическая проверка входящих откликов.'})])).rows[0].id;
   const application=(await owner.query("insert into app.applications(applicant_id,work_publication_id,creation_key,target_revision,specialist_revision,snapshot) values($1,$2,$3,1,1,'{}') returning id",[payer.id,work,randomUUID()])).rows[0].id;
   for(const party of [recipient,payer])assert.equal(await erase(party),'requested');
   assert.equal(await count('applications',application,'id'),1);
   const author=await member(),otherPayer=await member();
   const draft=(await owner.query("insert into app.listings(author_id,listing_type,category_id,city_id,title,description) values($1,'sell',$2,$3,'Проверка','Синтетическое объявление с отдельным плательщиком.') returning id",[author.id,category,city])).rows[0].id;
   const intent=randomUUID(),metadata={localPaymentId:intent,targetId:draft,targetType:'listing',tariffId:'listing-publication'};
   const requestBody=JSON.stringify({amount:{value:'199.00',currency:'RUB'},capture:true,confirmation:{type:'redirect',return_url:'https://example.invalid/'},metadata});
   await db.transaction(tx=>new(load('postgres-payment-intents').PostgresPaymentIntentStore)(db).persistInTransaction(tx,{
    id:intent,ownerId:otherPayer.id,targetType:'listing',targetId:draft,targetRevision:'1',tariffId:'listing-publication',
    amount:'199.00',durationDays:30,shopId:'local-fixture-shop',isTest:true,requestBody,
   }));
   assert.equal(await erase(author),'requested','preserve a publication linked to another payer');
   assert.equal(await count('listings',draft,'id'),1);
   assert.equal(await count('payment_checkout_intents',otherPayer.id,'owner_id'),1);
   assert.equal(await count('account_deletion_requests',author.id),1);
   const stale=await member();
   const invoke=(token,subject,version,hash)=>asWeb.transaction(async tx=>(await tx.query(
    'select app_erasure.erase_self($1,$2,$3,$4) as outcome',[hashSessionToken(token),subject,version,hash])).rows[0].outcome);
   assert.equal(await invoke(admin.token,admin.id,0,digest),'denied');
   assert.equal(await invoke(peer.token,stale.id,0,digest),'denied');
   assert.equal(await invoke(stale.token,stale.id,1,digest),'denied');
   assert.equal(await invoke(stale.token,stale.id,0,'changed'),'denied');
   await owner.query("update app.sessions set scope='data-subject' where user_id=$1",[stale.id]);
   assert.equal(await invoke(stale.token,stale.id,0,digest),'denied');
   assert.equal(await count('sessions',stale.id),2);
   const concurrent=await member();
   const outcomes=await Promise.allSettled([erase(concurrent),erase(concurrent)]);
   assert.equal(outcomes.filter(x=>x.status==='fulfilled'&&x.value==='deleted').length,1);
   assert.equal(await count('users',concurrent.id,'id'),0);
   assert.equal(await receipt(concurrent.id),1);
  });
 }finally{
  await db?.close();await owner?.end();if(container){const meta=JSON.parse(await docker(['inspect',container]))[0];assert.equal(meta.Config.Labels[label],name);await docker(['rm','--force',container]);}
  for(const[key,value]of Object.entries(saved)){if(value===undefined)delete process.env[key];else process.env[key]=value;}
 }
});
