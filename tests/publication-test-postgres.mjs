// Disposable PostgreSQL, synthetic identities and provider responses; no production credentials or network.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {randomBytes,randomUUID,randomInt} from 'node:crypto';
import {readFile,readdir} from 'node:fs/promises';
import {createRequire} from 'node:module';
import pg from 'pg';
const load=createRequire(import.meta.url)('../scripts/local-primary-modules.cjs').loadLocalPrimaryModule;
const run=promisify(execFile),image='postgres@sha256:77f585114c32fbca283dc835b0596f4e52b51b4c6662d7810b2f4084f60a1873';
const name='blizhniy-publication-test-'+randomBytes(8).toString('hex'),label='blizhniy.publication-test-fixture',password=randomBytes(32).toString('hex');
const docker=async args=>(await run('/usr/bin/docker',['--host','unix:///var/run/docker.sock',...args],{timeout:20000,maxBuffer:1048576,env:{PATH:'/usr/bin:/bin',LANG:'C.UTF-8',POSTGRES_PASSWORD:password}})).stdout.trim();

test('production-shaped TEST admission: new marked payments publish each placement once; old TEST and other owners never publish',{timeout:90000},async suite=>{
 let container,admin,db;const originalFetch=globalThis.fetch;globalThis.fetch=async()=>{throw Error('External network forbidden');};
 const variables=['BLIZHNIY_AUTH_MODE','BLIZHNIY_AUTH_ORIGIN','BLIZHNIY_LISTING_WORKFLOW','BLIZHNIY_LOCAL_PRIMARY'];
 const saved=Object.fromEntries(variables.map(k=>[k,process.env[k]]));Object.assign(process.env,{BLIZHNIY_AUTH_MODE:'postgres',BLIZHNIY_AUTH_ORIGIN:'https://xn----9sbphbgks4a4a.xn--p1ai',BLIZHNIY_LISTING_WORKFLOW:'postmoderation'});delete process.env.BLIZHNIY_LOCAL_PRIMARY;
 try{
  container=await docker(['run','--detach','--pull','never','--name',name,'--label',label+'='+name,'--memory','512m','--cpus','1','--tmpfs','/var/lib/postgresql:rw,size=268435456','--publish','127.0.0.1::5432','--env','POSTGRES_PASSWORD','--env','POSTGRES_DB=blizhniy_test',image]);
  const metadata=JSON.parse(await docker(['inspect',container]))[0];assert.equal(metadata.Id,container);assert.equal(metadata.Config.Labels[label],name);assert.equal(metadata.Config.Image,image);
  const binding=metadata.NetworkSettings.Ports['5432/tcp'][0];assert.equal(binding.HostIp,'127.0.0.1');const config={host:'127.0.0.1',port:Number(binding.HostPort),database:'blizhniy_test',user:'postgres',password,ssl:false,connectionTimeoutMillis:3000};
  const deadline=Date.now()+20000;for(;;){try{await docker(['exec',container,'pg_isready','-h','127.0.0.1','-U','postgres','-d','blizhniy_test']);break;}catch{assert.ok(Date.now()<deadline);}await new Promise(r=>setTimeout(r,100));}
  admin=new pg.Pool({...config,max:3});db=new(load('postgres').PostgresDatabase)(new pg.Pool({...config,max:4}));
  const migrations=(await readdir(new URL('../database/migrations/',import.meta.url))).filter(n=>/^\d{4}-[a-z-]+\.sql$/.test(n)&&n<'0034').sort();assert.equal(migrations.length,33);
  for(const n of migrations)await admin.query(await readFile(new URL('../database/migrations/'+n,import.meta.url),'utf8'));
  await admin.query("insert into app.regions(slug,name) values('krasnodarskiy-kray','Краснодарский край');insert into app.cities(region_id,slug,name) select id,'krasnodar','Краснодар' from app.regions;insert into app.categories(slug,name) values('otdyh','Хобби и отдых');insert into app.specialist_categories(slug,name,parent_name) values('plumber','Сантехник','Строительство');insert into app.tariffs(id,action,name,price,duration_days) values('listing-publication','listing_publication','Объявление',199,30),('vacancy-publication','vacancy_publication','Вакансия',199,30),('work-request-publication','work_request_publication','Заказ',199,30)");
  const city=(await admin.query('select id from app.cities')).rows[0].id,category=(await admin.query('select id from app.categories')).rows[0].id,profession=(await admin.query('select id from app.specialist_categories')).rows[0].id;
  async function actor(){
   const owner=randomUUID(),phone='+7999'+String(randomInt(10000000)).padStart(7,'0'),token=randomBytes(32).toString('hex');
   await admin.query('insert into app.users(id,email,password_hash,email_verified_at) values($1,$2,$3,clock_timestamp())',[owner,owner+'@publication.invalid','scrypt$131072$8$1$'+'a'.repeat(32)+'$'+'b'.repeat(128)]);
   await admin.query('insert into app.cabinet_profiles(user_id,profile) values($1,$2)',[owner,{name:'Тестовый пользователь',phone}]);await admin.query('insert into app.telegram_phone_bindings(user_id,phone,telegram_subject) values($1,$2,$3)',[owner,phone,'test-'+owner]);
   await admin.query("insert into app.sessions(token_hash,user_id,scope,auth_version,expires_at) values($1,$2,'app',0,clock_timestamp()+interval '1 hour')",[load('identity').hashSessionToken(token),owner]);return{owner,phone,token};
  }
  const current=await actor(),other=await actor(),merchant={shopId:'publication-fixture',isTest:true,secretKey:'test_synthetic_only'},checkout={...merchant,siteOrigin:process.env.BLIZHNIY_AUTH_ORIGIN,receiptVatCode:1};
  async function draft(kind,actor=current){
   const target=kind==='listing'?(await admin.query("insert into app.listings(author_id,listing_type,category_id,city_id,title,description,contact_phone) values($1,'sell',$2,$3,'ТЕСТ: новое размещение','Синтетический прогон нового размещения.',$4) returning id,revision::text",[actor.owner,category,city,actor.phone])).rows[0]:
    (await admin.query('insert into app.work_publications(author_id,kind,creation_key,form,city_id,profession_id) values($1,$2,$3,$4,$5,$6) returning id,revision::text',[actor.owner,kind,randomUUID(),load('work-publication-contract').parseWorkPublicationForm(kind,{kind,title:'ТЕСТ: новое размещение',description:'Синтетический прогон нового размещения.',cityName:'Краснодар',professionName:'Сантехник',professionId:profession,contactPhone:actor.phone,placementRightConfirmed:true,...(kind==='vacancy'?{employerType:'person',organization:'Иван Иванов',salary:'3500'}:{budget:'3500'})}),city,profession])).rows[0];
   return{...actor,...target,kind};
  }
  const Store=load('postgres-listing-checkout').PostgresListingCheckoutStore;
  const store=kind=>new Store(db,checkout,{postmoderation:true,...(kind==='listing'?{}:{targetType:kind}),publicationTestOwner:current.owner});
  const provider=new Map();let posts=0,gets=0;
  const fetcher=async(url,init)=>{
   assert.equal(new URL(url).origin,'https://api.yookassa.ru');
   if(init.method==='POST'){
    posts++;const body=JSON.parse(init.body);assert.equal(body.metadata.publicationMode,'account-test-v1');const id=randomUUID();provider.set(id,{body,status:'succeeded'});
    return Response.json({id,status:'pending',paid:false,test:true,recipient:{account_id:merchant.shopId},amount:body.amount,metadata:body.metadata,confirmation:{type:'redirect',confirmation_url:'https://yoomoney.ru/checkout'}});
   }
   assert.equal(init.method,'GET');gets++;const id=new URL(url).pathname.split('/').at(-1),entry=provider.get(id);assert.ok(entry);return Response.json({id,status:entry.status,paid:entry.status==='succeeded',test:true,recipient:{account_id:merchant.shopId},amount:entry.body.amount,metadata:entry.body.metadata,...(entry.status==='succeeded'?{captured_at:new Date().toISOString()}:{})});
  };
  const worker=load('payment-reconciliation-worker').createPaymentReconciliationWorker(db,merchant,fetcher,current.owner);
  for(const kind of ['listing','vacancy','workRequest'])await suite.test(kind+': immutable admission, session owner, provider binding, one fulfillment and stable readback',async()=>{
   const d=await draft(kind),s=store(kind),quote=await s.preview(d.token,d.owner,d.id,d.revision),input={listingId:d.id,expectedRevision:d.revision,creationKey:randomUUID(),expectedTariffId:quote.tariff.id,expectedAmount:quote.tariff.amount,expectedDurationDays:quote.tariff.durationDays};
   const order=await s.prepare(d.token,d.owner,input);assert.deepEqual(await s.prepare(d.token,d.owner,input),order);
   const raw=(await admin.query('select request_body from app.payment_checkout_intents where id=$1',[order.id])).rows[0].request_body;assert.equal(JSON.parse(raw).metadata.publicationMode,'account-test-v1');
   await assert.rejects(s.preview(other.token,other.owner,d.id,d.revision));
   const payment=load('account-test-listing-payment').createAccountTestListingPayment(db,s,{...merchant,ownerId:current.owner},fetcher);await payment.dispatch(d.token,d.owner,order.id);
   assert.deepEqual(await worker.tick(),{state:'completed'});const read=await s.readOrder(d.token,d.owner,order.id);assert.equal(read.order.status,'succeeded');assert.ok(read.fulfillment);
   const fulfillment=new(load('postgres-listing-payment-fulfillment').PostgresListingPaymentFulfillmentStore)(db,merchant,{postmoderation:true,publicationTestOwner:current.owner,...(kind==='listing'?{}:{targetType:kind})});assert.equal((await fulfillment.fulfill(order.id)).state,'fulfilled');assert.deepEqual(await s.readOrder(d.token,d.owner,order.id),read);
   assert.equal((await admin.query('select count(*)::int n from app.payment_fulfillments where intent_id=$1',[order.id])).rows[0].n,1);
   const inbox=new (load('postgres-notification-inbox').PostgresNotificationInbox)(db,load('checkout-notices').syncCheckoutNotices);
   await inbox.list(current.token,current.owner,null,true,true);
   await inbox.list(current.token,current.owner,null,true,true);
   const receipts=(await admin.query('select user_id,action_href from app.notifications where event_key=$1',['checkout_completed:'+order.id])).rows;
   assert.deepEqual(receipts,[{user_id:current.owner,action_href:kind==='listing'?'/cabinet/obyavleniya':kind==='vacancy'?'/cabinet/vakansii':'/cabinet/zakazy'}]);
   const publicRow=kind==='listing'?await new(load('postgres-public-listings').PostgresPublicListingStore)(db,{postmoderation:true}).read(d.id):await new(load('postgres-public-work').PostgresPublicWorkStore)(db,{vacancyPostmoderation:true}).read(kind,d.id);
   assert.ok(publicRow);assert.equal(publicRow.title,'ТЕСТ: новое размещение');assert.equal(publicRow.testPublication,true);
   assert.deepEqual(await worker.tick(),{state:'idle'});
  });
  await suite.test('old unmarked TEST success cannot enter discovery, claim or direct publication',async()=>{
   const d=await draft('listing'),s=new Store(db,checkout,{postmoderation:true}),q=await s.preview(d.token,d.owner,d.id,d.revision),order=await s.prepare(d.token,d.owner,{listingId:d.id,expectedRevision:d.revision,creationKey:randomUUID(),expectedTariffId:q.tariff.id,expectedAmount:q.tariff.amount,expectedDurationDays:q.tariff.durationDays});
   assert.equal(JSON.parse((await admin.query('select request_body from app.payment_checkout_intents where id=$1',[order.id])).rows[0].request_body).metadata.publicationMode,undefined);
   await assert.rejects(store('listing').authorizeDispatch(d.token,d.owner,order.id),{name:'ListingCheckoutUnavailableError'});
   assert.equal((await admin.query('select count(*)::int n from app.payment_dispatch_anchors where intent_id=$1',[order.id])).rows[0].n,0);
   const b=await s.authorizeDispatch(d.token,d.owner,order.id),providerId=randomUUID(),intents=new(load('postgres-payment-intents').PostgresPaymentIntentStore)(db);await intents.authorize(b);await intents.bindProvider(b,providerId);
   await admin.query("update app.payment_orders set status='succeeded' where id=$1",[order.id]);
   assert.deepEqual(await worker.tick(),{state:'idle'});
   const fulfillment=new(load('postgres-listing-payment-fulfillment').PostgresListingPaymentFulfillmentStore)(db,merchant,{postmoderation:true,publicationTestOwner:current.owner});assert.deepEqual(await fulfillment.fulfill(order.id),{state:'blocked',reason:'publication_not_admitted'});
   assert.equal((await admin.query('select count(*)::int n from app.payment_fulfillments where intent_id=$1',[order.id])).rows[0].n,0);
  });
  await suite.test('disabled work payments remain readable only by their owner and exact bookmark type',async()=>{
   const history=new(load('postgres-payment-history').PostgresPaymentHistoryStore)(db);
   const applicationId=randomUUID(),targetId=randomUUID(),tariffId='job-response';
   const body=JSON.stringify({capture:true,amount:{value:'99.00',currency:'RUB'},metadata:{localPaymentId:applicationId,targetId,targetType:'application',tariffId}});
   await admin.query(`insert into app.payment_checkout_intents(id,owner_id,target_type,target_id,target_revision,tariff_id,amount,merchant_shop_id,is_test,request_body)
    values($1,$2,'application',$3,1,$4,99,'local-fixture-shop',true,$5)`,[applicationId,current.owner,targetId,tariffId,body]);
   await admin.query("insert into app.payment_orders(id,owner_id,creation_key,target_type,target_id,target_revision) values($1,$2,$3,'application',$4,1)",[applicationId,current.owner,randomUUID(),targetId]);
   const orders=(await admin.query("select id,target_type,status from app.payment_orders where owner_id=$1 and target_type in ('vacancy','workRequest','application')",[current.owner])).rows;
   assert.equal(orders.length,3);
   process.env.BLIZHNIY_LISTING_WORKFLOW='pre-moderation';
   for(const order of orders){
    const receipt={id:order.id,targetType:order.target_type};
    const page=await history.list(current.token,current.owner,receipt);
    assert.equal(page.items.length,1);assert.equal(page.items[0].id,order.id);assert.equal(page.items[0].status,order.status);
    assert.equal(page.items[0].isTest,true);assert.equal(page.nextCursor,null);
    assert.deepEqual(await history.list(other.token,other.owner,receipt),{items:[],nextCursor:null});
    assert.deepEqual(await history.list(current.token,current.owner,{...receipt,targetType:receipt.targetType==='application'?'vacancy':'application'}),{items:[],nextCursor:null});
    await assert.rejects(history.list(other.token,current.owner,receipt),{name:'AppSessionAccessError',message:'App session access required'});
   }
  });
  assert.equal(posts,3);assert.equal(gets,3);
  await suite.test('a temporary verification failure gets two prompt retries for registered TEST placement, then normal backoff',async()=>{
   process.env.BLIZHNIY_LISTING_WORKFLOW='postmoderation';
   const d=await draft('workRequest'),s=store(d.kind),quote=await s.preview(d.token,d.owner,d.id,d.revision);
   const order=await s.prepare(d.token,d.owner,{listingId:d.id,expectedRevision:d.revision,creationKey:randomUUID(),
    expectedTariffId:quote.tariff.id,expectedAmount:quote.tariff.amount,expectedDurationDays:quote.tariff.durationDays});
   const payment=load('account-test-listing-payment').createAccountTestListingPayment(db,s,{...merchant,ownerId:current.owner},fetcher);
   await payment.dispatch(d.token,d.owner,order.id);
   const [providerId,entry]=[...provider.entries()].at(-1);
   const states=['pending','invalid','pending','invalid','succeeded'];
   const stages=[];
   let reads=0;
   const recovering=load('payment-reconciliation-worker').createPaymentReconciliationWorker(db,merchant,async(url,request)=>{
    assert.equal(request.method,'GET');assert.equal(url,'https://api.yookassa.ru/v3/payments/'+providerId);
    entry.status=states[reads++];
    return fetcher(url,request);
   },current.owner,undefined,undefined,undefined,true);

   for(const [code,seconds] of [['provider_pending',5],['processing_unavailable',10],['provider_pending',10],['processing_unavailable',240]]){
    assert.deepEqual(await recovering.tick(stage=>stages.push(stage)),{state:'deferred',code});
    const {remaining}=(await admin.query('select extract(epoch from (next_attempt_at-clock_timestamp()))::float as remaining from app.payment_reconciliation_jobs where intent_id=$1',[order.id])).rows[0];
    assert.ok(remaining>seconds-3&&remaining<=seconds,`expected about ${seconds}s, got ${remaining}s`);
    const status=await s.readOrder(d.token,d.owner,order.id);
    assert.equal(status.order.status,'pending');assert.equal(status.fulfillment,null);
    assert.equal((await recovering.tick()).state,'idle');
    await admin.query("update app.payment_reconciliation_jobs set next_attempt_at=clock_timestamp()-interval '1 second' where intent_id=$1",[order.id]);
   }
   assert.deepEqual(stages,['validate_response','validate_response']);
   assert.deepEqual(await recovering.tick(),{state:'completed'});
   assert.equal((await s.readOrder(d.token,d.owner,order.id)).order.status,'succeeded');
   assert.equal((await admin.query('select count(*)::int as n from app.payment_fulfillments where intent_id=$1',[order.id])).rows[0].n,1);
   assert.equal(posts,4);assert.equal(reads,5);
   assert.deepEqual(await recovering.tick(),{state:'idle'});
  });
  await suite.test('consecutive pending TEST checks stay fast under the production queue column grants',async()=>{
   const d=await draft('listing'),s=store(d.kind),quote=await s.preview(d.token,d.owner,d.id,d.revision);
   const order=await s.prepare(d.token,d.owner,{listingId:d.id,expectedRevision:d.revision,creationKey:randomUUID(),
    expectedTariffId:quote.tariff.id,expectedAmount:quote.tariff.amount,expectedDurationDays:quote.tariff.durationDays});
   const payment=load('account-test-listing-payment').createAccountTestListingPayment(db,s,{...merchant,ownerId:current.owner},fetcher);
   await payment.dispatch(d.token,d.owner,order.id);
   await admin.query(`alter table app.payment_reconciliation_jobs add column placement_return_at timestamptz;
    create role fixture_reconciler;
    grant usage on schema app to fixture_reconciler;
    grant select (id,merchant_shop_id,is_test,target_type,request_body) on app.payment_checkout_intents to fixture_reconciler;
    grant select (intent_id,state,attempts,claim_id,lease_until,next_attempt_at,last_code) on app.payment_reconciliation_jobs to fixture_reconciler;
    grant update (state,attempts,claim_id,lease_until,next_attempt_at,last_code) on app.payment_reconciliation_jobs to fixture_reconciler`);
   await admin.query('insert into app.payment_reconciliation_jobs(intent_id) values($1) on conflict do nothing',[order.id]);
   const {PostgresPaymentReconciliationQueue}=load('postgres-payment-reconciliation');
   const queue=new PostgresPaymentReconciliationQueue({
    transaction:work=>db.transaction(async tx=>{await tx.query('set local role fixture_reconciler');return work(tx);}),
   },{...merchant,publicationTestOwner:current.owner,registeredAccounts:true});
   for(const [attempt,seconds] of [[1,5],[2,5],[5,20],[6,30],[7,60],[8,120],[9,240],[10,105],[11,3600],[12,3600]]){
    await admin.query(`update app.payment_reconciliation_jobs set state='queued',claim_id=null,lease_until=null,
     next_attempt_at=clock_timestamp(),attempts=$2 where intent_id=$1`,[order.id,attempt-1]);
    const claim=await queue.claim();
    assert.equal(claim.intentId,order.id);
    assert.equal(claim.attempts,attempt);
    assert.equal(await queue.finish(claim,'retry','provider_pending'),true);
    const {state,last_code:code,remaining}=(await admin.query(`select state,last_code,extract(epoch from (next_attempt_at-clock_timestamp()))::float as remaining
     from app.payment_reconciliation_jobs where intent_id=$1`,[order.id])).rows[0];
    assert.equal(state,attempt===12?'blocked':'queued');
    assert.equal(code,attempt===12?'attempts_exhausted':'provider_pending');
    assert.ok(remaining>seconds-1&&remaining<=seconds,`expected about ${seconds}s, got ${remaining}s`);
   }
  });

  for(const kind of ['listing','vacancy','workRequest'])await suite.test(kind+': a stale quote cannot reach the provider or lock a prepared order',async()=>{
   const d=await draft(kind),s=store(kind);
   const {tariff}=await s.preview(d.token,d.owner,d.id,d.revision);
   const order=await s.prepare(d.token,d.owner,{listingId:d.id,expectedRevision:d.revision,creationKey:randomUUID(),
    expectedTariffId:tariff.id,expectedAmount:tariff.amount,expectedDurationDays:tariff.durationDays});
   const payment=load('account-test-listing-payment').createAccountTestListingPayment(db,s,{...merchant,ownerId:d.owner},fetcher);
   const before=[posts,gets];
   try{
    for(const [amount,days] of [['205.25',tariff.durationDays],[tariff.amount,tariff.durationDays+1]]){
     await admin.query('update app.tariffs set price=$2,duration_days=$3 where id=$1',[tariff.id,amount,days]);
     await assert.rejects(payment.dispatch(d.token,d.owner,order.id),{name:'ListingCheckoutConflictError'});
     assert.deepEqual([posts,gets],before);
     assert.equal((await admin.query('select 1 from app.payment_dispatch_anchors where intent_id=$1',[order.id])).rowCount,0);
     const saved=await s.readOrder(d.token,d.owner,order.id);
     assert.equal(saved.order.status,'created');
     assert.equal(saved.order.amount,tariff.amount);
     assert.equal(saved.order.durationDays,tariff.durationDays);
    }
   }finally{
    await admin.query('update app.tariffs set price=$2,duration_days=$3 where id=$1',[tariff.id,tariff.amount,tariff.durationDays]);
   }
  });

  await suite.test('registered TEST recovery is bounded by the previous outcome and attempt under restricted grants',async()=>{
   const d=await draft('workRequest'),s=store(d.kind),{tariff}=await s.preview(d.token,d.owner,d.id,d.revision);
   const order=await s.prepare(d.token,d.owner,{listingId:d.id,expectedRevision:d.revision,creationKey:randomUUID(),
    expectedTariffId:tariff.id,expectedAmount:tariff.amount,expectedDurationDays:tariff.durationDays});
   const sent=posts;
   await load('account-test-listing-payment').createAccountTestListingPayment(db,s,{...merchant,ownerId:d.owner},fetcher)
    .dispatch(d.token,d.owner,order.id);
   await admin.query('insert into app.payment_reconciliation_jobs(intent_id) values($1) on conflict do nothing',[order.id]);
   const queue=new(load('postgres-payment-reconciliation').PostgresPaymentReconciliationQueue)({
    transaction:work=>db.transaction(async tx=>{await tx.query('set local role fixture_reconciler');return work(tx);}),
   },{...merchant,publicationTestOwner:current.owner,registeredAccounts:true});
   for(const [attempt,seconds] of [[4,10],[5,480]]){
    await admin.query("update app.payment_reconciliation_jobs set state='queued',claim_id=null,lease_until=null,next_attempt_at=clock_timestamp(),attempts=$2,last_code='processing_unavailable' where intent_id=$1",[order.id,attempt-1]);
    const claim=await queue.claim();
    assert.equal(claim.intentId,order.id);
    assert.equal(await queue.finish(claim,'retry','processing_unavailable','transition'),true);
    const {remaining}=(await admin.query('select extract(epoch from (next_attempt_at-clock_timestamp()))::float as remaining from app.payment_reconciliation_jobs where intent_id=$1',[order.id])).rows[0];
    assert.ok(remaining>seconds-3&&remaining<=seconds);
   }
   for(const [attempt,previous,seconds] of [[4,'provider_pending',10],[5,'processing_unavailable',480],
    [6,'provider_pending',10],[7,'provider_pending',1920]]){
    await admin.query(`update app.payment_reconciliation_jobs set state='queued',claim_id=null,lease_until=null,
     next_attempt_at=clock_timestamp(),attempts=$2,last_code=$3 where intent_id=$1`,[order.id,attempt-1,previous]);
    const claim=await queue.claim();
    assert.equal(claim.intentId,order.id);
    assert.equal(await queue.finish(claim,'retry','processing_unavailable','network'),true);
    const {remaining}=(await admin.query('select extract(epoch from (next_attempt_at-clock_timestamp()))::float as remaining from app.payment_reconciliation_jobs where intent_id=$1',[order.id])).rows[0];
    assert.ok(remaining>seconds-2&&remaining<=seconds,`attempt ${attempt} after ${previous} expected ${seconds}s, got ${remaining}s`);
   }
   await admin.query('update app.payment_reconciliation_jobs set next_attempt_at=clock_timestamp() where intent_id=$1',[order.id]);
   assert.deepEqual(await worker.tick(),{state:'completed'});
   assert.equal(posts,sent+1);
  });

  await suite.test('a dropped GET after pending does not strand a registered TEST order or repeat dispatch',async()=>{
   const d=await draft('workRequest'),s=store(d.kind),{tariff}=await s.preview(d.token,d.owner,d.id,d.revision);
   const order=await s.prepare(d.token,d.owner,{listingId:d.id,expectedRevision:d.revision,creationKey:randomUUID(),
    expectedTariffId:tariff.id,expectedAmount:tariff.amount,expectedDurationDays:tariff.durationDays});
   const sent=posts;
   await load('account-test-listing-payment').createAccountTestListingPayment(db,s,{...merchant,ownerId:d.owner},fetcher)
    .dispatch(d.token,d.owner,order.id);
   const [providerId,entry]=[...provider.entries()].at(-1);
   let failures=0;
   const recovering=load('payment-reconciliation-worker').createPaymentReconciliationWorker(db,merchant,async(url,request)=>{
    assert.equal(request.method,'GET');assert.equal(url,'https://api.yookassa.ru/v3/payments/'+providerId);
    if(entry.status==='offline'){failures++;throw new Error('simulated connection loss');}
    if(entry.status==='limited')return new Response('{}',{status:429});
    return fetcher(url,request);
   },d.owner,undefined,undefined,undefined,true);
   const due=()=>admin.query("update app.payment_reconciliation_jobs set next_attempt_at=clock_timestamp() where intent_id=$1",[order.id]);
   for(const [status,seconds] of [['pending',5],['pending',5],['pending',10],['offline',10],['pending',20],['limited',960]]){
    entry.status=status;
    assert.deepEqual(await recovering.tick(),{state:'deferred',code:status==='pending'?'provider_pending':'processing_unavailable'});
    const {remaining}=(await admin.query('select extract(epoch from (next_attempt_at-clock_timestamp()))::float as remaining from app.payment_reconciliation_jobs where intent_id=$1',[order.id])).rows[0];
    assert.ok(remaining>seconds-3&&remaining<=seconds,`${status} expected about ${seconds}s, got ${remaining}s`);
    const snapshot=await s.readOrder(d.token,d.owner,order.id);
    assert.equal(snapshot.order.status,'pending');assert.equal(snapshot.fulfillment,null);
    assert.deepEqual(await recovering.tick(),{state:'idle'});
    await due();
   }
   assert.equal(failures,3);
   entry.status='succeeded';
   assert.deepEqual(await recovering.tick(),{state:'completed'});
   assert.deepEqual(await recovering.tick(),{state:'idle'});
   assert.equal(posts,sent+1);
   assert.equal((await admin.query('select count(*)::int as n from app.payment_fulfillments where intent_id=$1',[order.id])).rows[0].n,1);
  });

 }finally{
  for(const key of variables){if(saved[key]===undefined)delete process.env[key];else process.env[key]=saved[key];}globalThis.fetch=originalFetch;
  await db?.close();await admin?.end();if(container){const metadata=JSON.parse(await docker(['inspect',container]))[0];assert.equal(metadata.Id,container);assert.equal(metadata.Config.Labels[label],name);await docker(['rm','--force','--volumes',container]);}
 }
});
