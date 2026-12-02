// Opt-in isolated PostgreSQL fixture; never reads dotenv/private stand/remote DB.
import assert from 'node:assert/strict';import test from 'node:test';
import {getCabinetMigrationPlan} from '../scripts/cabinet-release-plan.mjs';
import {getPaymentReconciliationRolePlan,verifyPaymentReconciliationDatabase} from '../scripts/payment-reconciliation-role.mjs';
import {PostgresDatabase} from '../src/lib/postgres.ts';
import {testPhonePayments} from './telegram-phone-payment-cases.mjs';
import {execFile} from 'node:child_process';import {promisify} from 'node:util';import {randomBytes,createHash} from 'node:crypto';
import {readFile,readdir,writeFile} from 'node:fs/promises';import {createRequire} from 'node:module';import pg from 'pg';
import {fileURLToPath} from 'node:url';
import {bootstrapPostgres,getBootstrapPlan} from '../scripts/bootstrap-postgres.mjs';import {createPostgresDatabase} from '../src/lib/postgres.ts';
const load=createRequire(import.meta.url)('../scripts/local-primary-modules.cjs').loadLocalPrimaryModule;
const {PostgresPhoneVerificationStore}=load('postgres-phone-verification'),{PostgresProfileStore,parseProductionProfile}=load('postgres-profile');
const {hashPassword,hashSessionToken}=load('identity'),{createDefaultCabinetProfile}=load('cabinet-profile');
const run=promisify(execFile),name='blizhniy-telegram-test-'+randomBytes(6).toString('hex'),password=randomBytes(24).toString('hex');
const image='postgres@sha256:77f585114c32fbca283dc835b0596f4e52b51b4c6662d7810b2f4084f60a1873';
const docker=async args=>(await run('docker',['--host','unix:///var/run/docker.sock',...args],{env:{PATH:process.env.PATH,LANG:'C.UTF-8',POSTGRES_PASSWORD:password},timeout:20000,maxBuffer:1048576})).stdout.trim();
const expiryMigration = 'database/operations/telegram-phone-attempt-expiry';
const sqlCoverageBase = process.env.BLIZHNIY_TEST_TELEGRAM_SQL_BASE;

async function applyExpiryMigration(owner, container, suffix, phase) {
  const path = expiryMigration + suffix;
  const source = new URL('../' + path, import.meta.url);
  if (!sqlCoverageBase) {
    await owner.query(await readFile(source, 'utf8'));
    return;
  }
  const fixture = '/tmp/blizhniy-phone-expiry-' + phase + '.sql';
  await docker(['cp',fileURLToPath(source),container + ':' + fixture]);
  await docker(['exec','--user','root',container,'chmod','0644',fixture]);
  await docker(['exec','--user','postgres',container,'env','PGAPPNAME=expiry-coverage-' + phase,
    'PGOPTIONS=-c log_min_duration_statement=0','psql','-XwqAt','--set=ON_ERROR_STOP=1','--dbname=blizhniy_test',
    '--file=' + fixture]);
}

async function writeExpiryCoverage(owner) {
  const {readCoverageChange,verifyCoverageCheckout} = await import('../scripts/check-changed-coverage.mjs');
  const {head,files} = readCoverageChange(sqlCoverageBase);
  verifyCoverageCheckout(head);
  const measured = [[expiryMigration + '.sql','up'],[expiryMigration + '.down.sql','down']]
    .filter(([path]) => files.has(path));
  assert.ok(measured.length, 'At least one changed migration is required for Telegram coverage');
  for (let attempt = 0; attempt < 20; attempt++) {
    const {rows:[{log}]} = await owner.query("select pg_read_file(pg_current_logfile('jsonlog')) as log");
    const reports = new Map(measured.map(([path,phase]) =>
      ['expiry-coverage-' + phase,{path,sha256:files.get(path).sha256,completed:[],routines:[]}]));
    for (const line of log.split('\n').slice(0,-1)) {
      const row = JSON.parse(line);
      const file = reports.get(row.application_name);
      if (file && row.error_severity === 'LOG' && row.backend_type === 'client backend' &&
          /^duration: [\d.]+ ms {2}statement: /u.test(row.message)) {
        file.completed.push({message:row.message,error_severity:row.error_severity,backend_type:row.backend_type});
      }
    }
    const results = [...reports.values()];
    if (results.every(file => file.completed.some(entry => entry.message.endsWith('statement: commit;')))) {
      verifyCoverageCheckout(head);
      await writeFile(new URL('../.next/changed-coverage-telegram-sql.json',import.meta.url),
        JSON.stringify({version:1,head,files:results}),{flag:'wx',mode:0o600});
      return;
    }
    await new Promise(resolve => setTimeout(resolve,100));
  }
  assert.fail('PostgreSQL did not log both migration commits');
}

test('Telegram phone: real SQL uniqueness, sessions, RLS, replacement and publication guard',{timeout:120000},async suite=>{
 let container,owner,db;
 try{
  container=await docker(['run','--detach','--pull','never','--name',name,'--label','blizhniy.telegram-test='+name,'--memory','512m','--cpus','1','--tmpfs','/var/lib/postgresql:rw,size=268435456','--publish','127.0.0.1::5432','--env','POSTGRES_PASSWORD','--env','POSTGRES_DB=blizhniy_test',image,
   ...(sqlCoverageBase ? ['-c','logging_collector=on','-c','log_destination=jsonlog','-c','log_directory=log'] : [])]);
  const meta=JSON.parse(await docker(['inspect',container]))[0];assert.equal(meta.Config.Labels['blizhniy.telegram-test'],name);const binding=meta.NetworkSettings.Ports['5432/tcp'][0];assert.equal(binding.HostIp,'127.0.0.1');
  const config={host:'127.0.0.1',port:Number(binding.HostPort),user:'postgres',password,database:'blizhniy_test',ssl:false,connectionTimeoutMillis:3000};
  const until=Date.now()+20000;for(;;){try{await docker(['exec',container,'pg_isready','-h','127.0.0.1','-U','postgres','-d','blizhniy_test']);break;}catch{if(Date.now()>until)throw Error('Owned test DB not ready');await new Promise(r=>setTimeout(r,150));}}
  owner=new pg.Client(config);await owner.connect();await bootstrapPostgres(owner,'127.0.0.1:blizhniy_test');
  const applied=new Set(getBootstrapPlan().map(p=>p.name));const files=(await readdir(new URL('../database/migrations/',import.meta.url))).filter(f=>/^\d{4}-.+\.sql$/.test(f)&&!f.endsWith('.down.sql')&&!applied.has(f)).sort();
  for(const file of files){const source=await readFile(new URL('../database/migrations/'+file,import.meta.url),'utf8');await owner.query(source);await owner.query('insert into blizhniy_meta.migrations(name,sha256) values($1,$2)',[file,createHash('sha256').update(source).digest('hex')]);}
  const runtimePassword=randomBytes(24).toString('hex');await owner.query(`create role blizhniy_runtime login nosuperuser nocreatedb nocreaterole noinherit noreplication nobypassrls password '${runtimePassword}';grant usage on schema app to blizhniy_runtime;
   grant select on app.users,app.sessions,app.cabinet_profiles to blizhniy_runtime;grant update(auth_version) on app.users to blizhniy_runtime;grant update(last_seen_at) on app.sessions to blizhniy_runtime;
   grant insert(user_id,profile),update(profile,updated_at) on app.cabinet_profiles to blizhniy_runtime;`);
  await owner.query(await readFile(new URL('../database/permissions/telegram-phone.sql',import.meta.url),'utf8'));
  db=createPostgresDatabase({NODE_ENV:'test',BLIZHNIY_DB_HOST:'127.0.0.1',BLIZHNIY_DB_PORT:String(config.port),BLIZHNIY_DB_NAME:config.database,BLIZHNIY_DB_USER:'blizhniy_runtime',BLIZHNIY_DB_PASSWORD:runtimePassword,BLIZHNIY_DB_SSL_MODE:'disable'});
  const store=new PostgresPhoneVerificationStore(db),profiles=new PostgresProfileStore(db,{phoneVerification:true}),accounts=[];
  for(let n=0;n<3;n++){const email='phone'+n+'@example.invalid',token=randomBytes(32).toString('hex');const row=(await owner.query('insert into app.users(email,password_hash,email_verified_at) values($1,$2,clock_timestamp()) returning id',[email,await hashPassword('Synthetic-password-42!')])).rows[0];await owner.query('insert into app.sessions(token_hash,user_id,auth_version) values($1,$2,0)',[hashSessionToken(token),row.id]);const profile=parseProductionProfile(createDefaultCabinetProfile({name:'Synthetic User',email}));await owner.query('insert into app.cabinet_profiles(user_id,profile) values($1,$2)',[row.id,JSON.stringify(profile)]);accounts.push({id:row.id,token});}
  const [a,b,c]=accounts,phone='+79991234567';
  const stage=async(account,number=phone,subject='synthetic-subject-a')=>{const attempt=await store.start(account.token,account.id,'12345678','/cabinet');await store.claim(account.token,attempt.state,'12345678');await store.finishExchange(account.token,attempt.id,{phone:number,subject,tokenHash:randomBytes(32).toString('hex')});return attempt;};
  const clearAttempts=()=>owner.query('delete from app.telegram_phone_attempts');
  await suite.test('migration is inactive and cannot mark existing manual phones verified',async()=>{const policy=(await owner.query('select available,required from app.phone_verification_policy')).rows[0];assert.deepEqual(policy,{available:false,required:false});assert.equal((await profiles.read(a.token,a.id)).profile.phoneVerified,false);await assert.rejects(store.start(a.token,a.id,'12345678','/cabinet'),{code:'UNAVAILABLE'});await owner.query('update app.phone_verification_policy set available=true');});
  await suite.test('ordinary SQL role cannot write attestations without the authenticated owner scope',async()=>{await assert.rejects(db.query('insert into app.telegram_phone_bindings(user_id,phone,telegram_subject) values($1,$2,$3)',[a.id,phone,'forged']),{code:'42501'});assert.equal((await db.query('select * from app.telegram_phone_bindings')).rowCount,0);await assert.rejects(db.query('update app.phone_verification_policy set required=true'),{code:'42501'});});
  await suite.test('a refused final transition rolls back the profile and phone binding together', async () => {
    const attempt = await stage(a);
    const review = await store.review(a.token, a.id, attempt.id);
    const original = await profiles.read(a.token, a.id);
    // Model the database declining the final write. No wall-clock sleeps or provider calls.
    await owner.query(`create function app.test_skip_phone_confirmation() returns trigger
      language plpgsql as $$ begin return null; end $$;
      create trigger test_skip_phone_confirmation before update on app.telegram_phone_attempts
      for each row when (new.state = 'confirmed') execute function app.test_skip_phone_confirmation()`);
    try {
      await assert.rejects(store.confirm(a.token, a.id, attempt.id, review.profileRevision, true), {code:'INVALID_ATTEMPT'});
      assert.deepEqual(await profiles.read(a.token, a.id), original);
      assert.equal((await owner.query('select phone from app.telegram_phone_bindings where user_id=$1', [a.id])).rowCount, 0);
      assert.equal((await owner.query('select state from app.telegram_phone_attempts where id=$1', [attempt.id])).rows[0].state, 'review');
    } finally {
      await owner.query('drop trigger test_skip_phone_confirmation on app.telegram_phone_attempts; drop function app.test_skip_phone_confirmation()');
      await clearAttempts();
    }
  });
  await suite.test('callback state is single-use and bound to the precise authorized session',async()=>{const attempt=await store.start(a.token,a.id,'12345678','/cabinet');await assert.rejects(store.claim(b.token,attempt.state,'12345678'),{code:'INVALID_ATTEMPT'});const claimed=await store.claim(a.token,attempt.state,'12345678');assert.equal(claimed.id,attempt.id);await assert.rejects(store.claim(a.token,attempt.state,'12345678'),{code:'INVALID_ATTEMPT'});await clearAttempts();});
  await suite.test('a lost callback response cannot bind a phone or repeat the exchange',async()=>{
    const {createTelegramPhoneHandler}=load('telegram-phone-http');
    const origin='https://telegram-fixture.invalid';
    const config={origin,clientId:'12345678',clientSecret:'synthetic-secret',callbackUrl:origin+'/api/account/phone/telegram/callback'};
    const token=randomBytes(32).toString('hex'),candidatePhone='+79991234597';
    const {rows:[account]}=await owner.query('insert into app.users(email,password_hash,email_verified_at) values($1,$2,clock_timestamp()) returning id',
      ['callback-loss@example.invalid',await hashPassword('Synthetic-password-42!')]);
    await owner.query('insert into app.sessions(token_hash,user_id,auth_version) values($1,$2,0)',[hashSessionToken(token),account.id]);
    let exchanges=0;
    const handler=createTelegramPhoneHandler({origin},config,async()=>({
      store,
      limiter:{allowProduction:async()=>true,allowPhoneVerification:async()=>true},
      policy:async()=>({available:true,required:false}),
      oidc:{
        authorization:attempt=>origin+'/synthetic-provider?state='+attempt.state,
        exchange:async()=>{
          exchanges++;
          return {phone:candidatePhone,subject:'synthetic-callback-loss',tokenHash:randomBytes(32).toString('hex')};
        },
      },
    }));
    const headers={host:new URL(origin).host,origin,'x-real-ip':'192.0.2.41','x-forwarded-proto':'https',
      'x-blizhniy-request':'1','sec-fetch-site':'same-origin','content-type':'application/json',
      cookie:'__Host-blizhniy_session='+token};
    const post=(action,body)=>handler(new Request(origin+'/api/account/phone/'+action,{
      method:'POST',headers,body:JSON.stringify({expectedOwnerId:account.id,...body}),
    }),action);
    const started=await post('start',{returnTo:'/cabinet'});
    assert.equal(started.status,200);
    const {attemptId,authorizationUrl}=await started.json();
    const state=new URL(authorizationUrl).searchParams.get('state');
    assert.match(state,/^[0-9a-f]{64}$/);
    const callback=()=>handler(new Request(config.callbackUrl+'?code=synthetic-code&state='+state,{headers}),'callback');
    // Process the callback, then discard its redirect as a disconnected client would.
    assert.equal((await callback()).status,303);
    const replay=await callback();
    assert.equal(replay.status,303);
    assert.equal(replay.headers.get('location'),'/cabinet/phone?error=invalid');
    assert.equal(exchanges,1);
    assert.equal((await owner.query('select state from app.telegram_phone_attempts where id=$1',[attemptId])).rows[0].state,'review');
    assert.equal((await owner.query('select phone from app.telegram_phone_bindings where user_id=$1',[account.id])).rowCount,0);
    const status=await post('status',{});
    assert.equal(status.status,200);
    assert.equal((await status.json()).verified,false);

    const review=await post('review',{attemptId});
    assert.equal(review.status,200);
    const pending=await review.json();
    assert.equal(pending.confirmed,false);
    assert.equal(pending.phone,candidatePhone);
    const confirmation={attemptId,expectedRevision:pending.profileRevision,acceptReplacement:false};
    assert.equal((await post('confirm',confirmation)).status,200);
    assert.equal((await post('confirm',confirmation)).status,400);
    const reloaded=await post('status',{});
    assert.equal(reloaded.status,200);
    assert.equal((await reloaded.json()).verifiedPhone,candidatePhone);
    assert.deepEqual((await owner.query('select phone from app.telegram_phone_bindings where user_id=$1',[account.id])).rows,[{phone:candidatePhone}]);
    assert.equal(exchanges,1);
  });
  await suite.test('successful attestation preserves email and unrelated fields, returning trusted profile claims',async()=>{const attempt=await stage(a);const review=await store.review(a.token,a.id,attempt.id);assert.equal(review.phone,phone);await store.confirm(a.token,a.id,attempt.id,review.profileRevision,false);const saved=await profiles.read(a.token,a.id);assert.equal(saved.profile.phone,phone);assert.equal(saved.profile.verifiedPhone,phone);assert.equal(saved.profile.phoneVerified,true);assert.equal(saved.profile.name,'Synthetic User');assert.equal(saved.profile.email,'phone0@example.invalid');await assert.rejects(store.confirm(a.token,a.id,attempt.id,review.profileRevision,true),{code:'INVALID_ATTEMPT'});await clearAttempts();});
  await suite.test('simultaneous same phone cannot bind to two accounts and errors reveal no account',async()=>{await store.unlink(a.token,a.id);const attempts=await Promise.all([stage(a,phone,'race-a'),stage(b,phone,'race-b')]);const reviews=await Promise.all(attempts.map((v,i)=>store.review(accounts[i].token,accounts[i].id,v.id)));const results=await Promise.allSettled(attempts.map((v,i)=>store.confirm(accounts[i].token,accounts[i].id,v.id,reviews[i].profileRevision,true)));assert.equal(results.filter(r=>r.status==='fulfilled').length,1);const failed=results.find(r=>r.status==='rejected');assert.equal(failed.reason.code,'PHONE_CONFLICT');assert.equal((await owner.query('select * from app.telegram_phone_bindings where phone=$1',[phone])).rowCount,1);await owner.query('delete from app.telegram_phone_bindings');await clearAttempts();});
  await suite.test('same Telegram subject also cannot bind a different phone to a second account',async()=>{let x=await stage(a,phone,'same-telegram');let r=await store.review(a.token,a.id,x.id);await store.confirm(a.token,a.id,x.id,r.profileRevision,true);x=await stage(b,'+79991234568','same-telegram');r=await store.review(b.token,b.id,x.id);await assert.rejects(store.confirm(b.token,b.id,x.id,r.profileRevision,true),{code:'PHONE_CONFLICT'});await clearAttempts();});
  await suite.test('manual replacement does not inherit confirmation, failed replacement preserves old binding',async()=>{const original=await profiles.read(a.token,a.id);const changed=await profiles.write(a.token,a.id,parseProductionProfile({...original.profile,phone:'+79991234569',phoneVerified:true,verifiedPhone:'+79991234569'}),original.revision);assert.equal(changed.profile.phoneVerified,false);assert.equal((await owner.query('select phone from app.telegram_phone_bindings where user_id=$1',[a.id])).rows[0].phone,phone);let x=await stage(a,'+79991234570','replacement');let r=await store.review(a.token,a.id,x.id);assert.equal(r.replaceRequired,true);await assert.rejects(store.confirm(a.token,a.id,x.id,r.profileRevision,false),{code:'REPLACEMENT_REQUIRED'});await store.confirm(a.token,a.id,x.id,r.profileRevision,true);assert.equal((await profiles.read(a.token,a.id)).profile.phoneVerified,true);await clearAttempts();});
  await suite.test('ordinary profile API data cannot persist verification fields and deleting number clears binding',async()=>{const current=await profiles.read(a.token,a.id);const parsed=parseProductionProfile({...current.profile,phoneVerified:true,verifiedPhone:phone});assert.equal(Object.hasOwn(parsed,'phoneVerified'),false);await assert.rejects(owner.query("update app.cabinet_profiles set profile=profile||'{\"phoneVerified\":true}'::jsonb where user_id=$1",[a.id]),{code:'23514'});const changed=await profiles.write(a.token,a.id,parseProductionProfile({...current.profile,phone:''}),current.revision);assert.equal(changed.profile.phoneVerified,false);assert.equal((await owner.query('select * from app.telegram_phone_bindings where user_id=$1',[a.id])).rowCount,0);});
  await suite.test('concurrent profile changes require a fresh explicit replacement decision',async()=>{const x=await stage(c,'+971577777777','foreign-phone'),r=await store.review(c.token,c.id,x.id);const current=await profiles.read(c.token,c.id);await profiles.write(c.token,c.id,parseProductionProfile({...current.profile,name:'New Name'}),current.revision);await assert.rejects(store.confirm(c.token,c.id,x.id,r.profileRevision,true),{code:'PROFILE_CHANGED'});const fresh=await store.review(c.token,c.id,x.id);await store.confirm(c.token,c.id,x.id,fresh.profileRevision,true);assert.equal((await profiles.read(c.token,c.id)).profile.phone,'+971577777777');await clearAttempts();});
  await suite.test('another session of the same account cannot finish the original attempt',async()=>{const token=randomBytes(32).toString('hex');await owner.query('insert into app.sessions(token_hash,user_id,auth_version) values($1,$2,0)',[hashSessionToken(token),b.id]);const x=await store.start(b.token,b.id,'12345678','/cabinet');await assert.rejects(store.claim(token,x.state,'12345678'),{code:'INVALID_ATTEMPT'});await clearAttempts();});
  await suite.test('unlink cancels an in-flight exchange and a late response cannot recreate its binding',async()=>{const x=await store.start(b.token,b.id,'12345678','/cabinet');await store.claim(b.token,x.state,'12345678');await store.unlink(b.token,b.id);await assert.rejects(store.finishExchange(b.token,x.id,{phone:'+79991234573',subject:'late-response',tokenHash:randomBytes(32).toString('hex')}),{code:'INVALID_ATTEMPT'});assert.equal((await store.status(b.token,b.id)).verified,false);await clearAttempts();});
  await suite.test('expired state is rejected and the account attempt budget is enforced',async()=>{const state=randomBytes(32).toString('hex');await owner.query("insert into app.telegram_phone_attempts(user_id,session_hash,state_hash,client_id,nonce,verifier,return_path,created_at,expires_at) values($1,$2,$3,'12345678',$4,$5,'/cabinet',clock_timestamp()-interval '11 minutes',clock_timestamp()-interval '1 minute')",[b.id,hashSessionToken(b.token),createHash('sha256').update(state).digest('hex'),randomBytes(32).toString('hex'),randomBytes(32).toString('base64url')]);await assert.rejects(store.claim(b.token,state,'12345678'),{code:'INVALID_ATTEMPT'});await clearAttempts();for(let n=0;n<5;n++)await store.start(b.token,b.id,'12345678','/cabinet');await assert.rejects(store.start(b.token,b.id,'12345678','/cabinet'),{code:'RATE_LIMITED'});await clearAttempts();});
  await suite.test('revocation blocks completion of a previously valid Telegram response',async()=>{const x=await stage(a,'+79991234571','revoked');await owner.query('update app.users set auth_version=auth_version+1 where id=$1',[a.id]);await assert.rejects(store.review(a.token,a.id,x.id),{name:'AppSessionAccessError'});await clearAttempts();});
  await suite.test('new publications are guarded by SQL while old published rows remain available',async()=>{const category=(await owner.query('select id from app.categories where active limit 1')).rows[0].id,city=(await owner.query('select id from app.cities limit 1')).rows[0].id;const published=(await owner.query("insert into app.listings(author_id,listing_type,category_id,city_id,title,description,price,status,is_paid,published_at,expires_at) values($1,'sell',$2,$3,'Synthetic title','Synthetic description',100,'published',true,clock_timestamp(),clock_timestamp()+interval '30 days') returning id",[b.id,category,city])).rows[0].id;await owner.query('update app.phone_verification_policy set required=true');await owner.query("update app.listings set title='Still available' where id=$1",[published]);await owner.query("update app.listings set status='archived' where id=$1",[published]);await assert.rejects(owner.query("update app.listings set status='published' where id=$1",[published]),{code:'P7601'});const x=await stage(b,'+79991234572','publish-verified'),r=await store.review(b.token,b.id,x.id);await store.confirm(b.token,b.id,x.id,r.profileRevision,true);await owner.query("update app.listings set status='published' where id=$1",[published]);assert.equal((await owner.query('select status from app.listings where id=$1',[published])).rows[0].status,'published');});
  await testPhonePayments(suite,owner,config,load,b,store,stage);
  await suite.test('production postmoderation keeps paid work visible after edits without a fixture merchant',async()=>{
   const keys=['BLIZHNIY_LISTING_WORKFLOW','BLIZHNIY_LOCAL_PRIMARY','BLIZHNIY_LOCAL_PRIMARY_ORIGIN','BLIZHNIY_AUTH_MODE','BLIZHNIY_AUTH_ORIGIN'],before=Object.fromEntries(keys.map(k=>[k,process.env[k]]));
   try{process.env.BLIZHNIY_LISTING_WORKFLOW='postmoderation';delete process.env.BLIZHNIY_LOCAL_PRIMARY;delete process.env.BLIZHNIY_LOCAL_PRIMARY_ORIGIN;process.env.BLIZHNIY_AUTH_MODE='postgres';process.env.BLIZHNIY_AUTH_ORIGIN='https://xn----9sbphbgks4a4a.xn--p1ai';
    const city=(await owner.query('select id,name from app.cities limit 1')).rows[0],profession=(await owner.query('select id,name from app.specialist_categories where active limit 1')).rows[0];
    const form=load('work-publication-contract').parseWorkPublicationForm('vacancy',{kind:'vacancy',title:'Тестовая вакансия',description:'Подробное описание тестовой вакансии',salary:'1000',placementRightConfirmed:true,cityName:city.name,professionName:profession.name,contactPhone:'+79991234572',employerType:'person',organization:'Тестовый работодатель'});
    const row=(await owner.query("insert into app.work_publications(author_id,kind,creation_key,form,city_id,profession_id,status,is_paid,published_at,expires_at) values($1,'vacancy',gen_random_uuid(),$2::jsonb,$3,$4,'published',true,clock_timestamp()-interval '1 day',clock_timestamp()+interval '29 days') returning id",[b.id,JSON.stringify(form),city.id,profession.id])).rows[0];
    await owner.query("insert into app.work_moderation(publication_id,revision,state,decided_at) values($1,1,'approved',clock_timestamp())",[row.id]);
    const Reader=load('postgres-public-work').PostgresPublicWorkStore,reader=new Reader(owner,{vacancyPostmoderation:true});assert.ok(await reader.read('vacancy',row.id));
    await owner.query("update app.work_publications set form=jsonb_set(form,'{title}','\"Обновлённая вакансия\"'),revision=revision+1,updated_at=clock_timestamp() where id=$1",[row.id]);
    const edited=await reader.read('vacancy',row.id);assert.ok(edited);assert.equal(edited.title,'Обновлённая вакансия');
    await owner.query("update app.work_publications set status='archived' where id=$1",[row.id]);assert.equal(await reader.read('vacancy',row.id),undefined);
   }finally{for(const k of keys)if(before[k]===undefined)delete process.env[k];else process.env[k]=before[k];}
  });
  await suite.test('an old phone confirmation cannot describe a new Telegram identity with the same number', async () => {
    const number = '+971577777777';
    const confirmNumber = async subject => {
      const attempt = await stage(c, number, subject);
      const review = await store.review(c.token, c.id, attempt.id);
      await store.confirm(c.token, c.id, attempt.id, review.profileRevision, false);
      assert.equal((await store.review(c.token, c.id, attempt.id)).confirmed, true);
      return attempt;
    };
    const original = await confirmNumber('synthetic-original-telegram');
    await store.unlink(c.token, c.id);
    await assert.rejects(store.review(c.token, c.id, original.id), { code: 'INVALID_ATTEMPT' });
    const current = await confirmNumber('synthetic-different-telegram');
    await assert.rejects(store.review(c.token, c.id, original.id), { code: 'INVALID_ATTEMPT' });
    assert.equal((await store.review(c.token, c.id, current.id)).confirmed, true);
  });
  await suite.test('scheduled cleanup purges old attempts in bounded batches without altering verified phones', async () => {
    await owner.query(`grant connect on database blizhniy_test to blizhniy_runtime;
      revoke connect,temporary on database blizhniy_test from public;
      create role synthetic_attempt_owner nologin;
      grant usage on schema app to synthetic_attempt_owner;
      alter table app.telegram_phone_attempts owner to synthetic_attempt_owner`);
    await applyExpiryMigration(owner,container,'.sql','up');
    const functionOwner = (await owner.query(`select pg_get_userbyid(proowner) as owner from pg_proc
      where oid='operations_auth.prune_telegram_phone_attempts()'::regprocedure`)).rows[0].owner;
    assert.equal(functionOwner,'synthetic_attempt_owner');
    await clearAttempts();
    const before = (await owner.query('select user_id,phone,telegram_subject,confirmed_at from app.telegram_phone_bindings order by user_id')).rows;
    assert.ok(before.length > 0);
    const insert = (hours, count) => owner.query(`insert into app.telegram_phone_attempts
       (user_id,session_hash,state_hash,client_id,nonce,verifier,return_path,created_at,expires_at)
       select $1,$2,encode(sha256(gen_random_uuid()::text::bytea),'hex'),'12345678',repeat('1',64),repeat('a',43),'/cabinet',
         statement_timestamp()-make_interval(hours => $3)-interval '9 minutes',
         statement_timestamp()-make_interval(hours => $3)+interval '1 minute'
       from generate_series(1,$4) returning id`, [b.id,hashSessionToken(b.token),hours,count]);
    const old = (await insert(25,102)).rows.map(x => x.id);
    const recent = (await insert(1,1)).rows[0].id;
    const active = (await insert(0,1)).rows[0].id;
    await owner.query("update app.telegram_phone_attempts set state='exchanging' where id=$1", [old[1]]);
    await owner.query(`update app.telegram_phone_attempts set state='review',candidate_phone='+79991234584',
       candidate_subject='synthetic-expiry',token_hash=repeat('3',64) where id=$1`, [old[1]]);
    await owner.query("update app.telegram_phone_attempts set state='confirmed' where id=$1", [old[1]]);

    const invoke = async () => {
      await owner.query('begin');
      try {
        await owner.query('set local role "blizhniy-phone-expiry"');
        return (await owner.query('select operations_auth.prune_telegram_phone_attempts() as removed')).rows[0].removed;
      } finally { await owner.query('commit'); }
    };
    const permissions = (await owner.query(`select rolcanlogin,
      has_database_privilege(rolname,current_database(),'CONNECT') as can_connect,
      has_database_privilege(rolname,current_database(),'CREATE,TEMP,CONNECT WITH GRANT OPTION') as extra_database_access,
      has_any_column_privilege(rolname,'app.telegram_phone_attempts','SELECT') as can_read,
      has_table_privilege(rolname,'app.telegram_phone_attempts','DELETE') as can_delete
      from pg_roles where rolname='blizhniy-phone-expiry'`)).rows[0];
    assert.deepEqual(permissions,{rolcanlogin:false,can_connect:true,extra_database_access:false,can_read:false,can_delete:false});
    await assert.rejects(db.query('select operations_auth.prune_telegram_phone_attempts()'), {code:'42501'});

    const locker = new pg.Client(config);
    await locker.connect();
    try {
      await locker.query('begin');
      await locker.query('select id from app.telegram_phone_attempts where id=$1 for update', [old[0]]);
      assert.equal(await invoke(),100);
      assert.equal(await invoke(),1);
      assert.equal(await invoke(),0);
    } finally { await locker.end(); }
    assert.equal(await invoke(),1);
    assert.equal(await invoke(),0);
    const remaining = (await owner.query('select id from app.telegram_phone_attempts order by expires_at')).rows.map(x => x.id);
    assert.deepEqual(remaining,[recent,active]);
    assert.deepEqual((await owner.query('select user_id,phone,telegram_subject,confirmed_at from app.telegram_phone_bindings order by user_id')).rows,before);
    const login = 'blizhniy-phone-expiry';
    await docker(['exec','--user','root',container,'adduser','-D','-H',login]);
    await docker(['exec','--user','postgres',container,'sh','-ec',`
      hba="$(mktemp "$PGDATA/pg_hba.XXXXXXXX")"
      printf '%s\n' \
        'local blizhniy_test blizhniy-phone-expiry peer' \
        'local all blizhniy-phone-expiry reject' \
        'host all blizhniy-phone-expiry all reject' \
        > "$hba"
      cat "$PGDATA/pg_hba.conf" >> "$hba"
      mv "$hba" "$PGDATA/pg_hba.conf"
    `]);
    assert.deepEqual((await owner.query('select count(*)::int as errors from pg_hba_file_rules where error is not null')).rows,[{errors:0}]);
    const {rows:[{loaded}]} = await owner.query('select pg_conf_load_time() as loaded');
    await owner.query('select pg_reload_conf()');
    for (let attempt=0; ; attempt++) {
      const {rows:[{reloaded}]} = await owner.query('select pg_conf_load_time()>$1::timestamptz as reloaded', [loaded]);
      if (reloaded) break;
      assert.ok(attempt < 20, 'PostgreSQL must reload the test HBA');
      await new Promise(resolve => setTimeout(resolve,100));
    }
    await owner.query('alter role "blizhniy-phone-expiry" login');
    const runPsql = (user,host,database) => docker(['exec','--user',user,container,'psql','-XwqAt','--set=ON_ERROR_STOP=1',
      `--dbname=host=${host} port=5432 dbname=${database} user=${login} requirepeer=postgres`,
      '--command=select operations_auth.prune_telegram_phone_attempts()']);
    assert.equal(await runPsql(login,'/var/run/postgresql','blizhniy_test'),'0');
    await assert.rejects(runPsql(login,'127.0.0.1','blizhniy_test'),/pg_hba.conf rejects connection/);
    await assert.rejects(runPsql(login,'/var/run/postgresql','postgres'),/pg_hba.conf rejects connection/);
    await assert.rejects(runPsql('postgres','/var/run/postgresql','blizhniy_test'),/Peer authentication failed/);

    await applyExpiryMigration(owner,container,'.down.sql','down');
    assert.deepEqual((await owner.query(`select to_regnamespace('operations_auth') as schema,
      to_regrole('blizhniy-phone-expiry') as role`)).rows,[{schema:null,role:null}]);
    const afterRollback = (await owner.query('select id from app.telegram_phone_attempts order by expires_at')).rows.map(x => x.id);
    assert.deepEqual(afterRollback,[recent,active]);
    await owner.query(`alter table app.telegram_phone_attempts owner to postgres;
      revoke usage on schema app from synthetic_attempt_owner;
      drop role synthetic_attempt_owner;
      grant connect,temporary on database blizhniy_test to public;
      revoke connect on database blizhniy_test from blizhniy_runtime`);
    if (sqlCoverageBase) await writeExpiryCoverage(owner);
    await clearAttempts();
  });
  await suite.test('exact financial worker preflight accepts only the complete cabinet suffix and its single new read privilege',async()=>{
   // Phone behavior uses all migrations; the worker must still accept only its reviewed release.
   await owner.query('create database blizhniy_worker_fixture');
   const workerConfig={...config,database:'blizhniy_worker_fixture'},releaseOwner=new pg.Client(workerConfig);await releaseOwner.connect();
   try{
    await bootstrapPostgres(releaseOwner,'127.0.0.1:blizhniy_worker_fixture',{includeListingContactMethod:true});
    for(const migration of getCabinetMigrationPlan()){await releaseOwner.query(migration.sql);await releaseOwner.query('insert into blizhniy_meta.migrations(name,sha256) values($1,$2)',[migration.name,migration.sha256]);}
    const owner=releaseOwner,config=workerConfig;
   await owner.query('revoke all on database blizhniy_worker_fixture from public');
   const plan=getPaymentReconciliationRolePlan(config.database,{cabinet:true}),password=randomBytes(24).toString('hex');await owner.query(plan.createRole);await owner.query(`alter role ${plan.role} login password '${password}'`);for(const sql of plan.grants)await owner.query(sql);
   const workerDb=new PostgresDatabase(new pg.Pool({...config,user:plan.role,password,options:'-c search_path=pg_catalog,public',max:2,statement_timeout:8000}));
   const check=()=>verifyPaymentReconciliationDatabase(workerDb,{database:config.database});
   try{await check();await owner.query(`grant select(reason) on app.listing_blocks to ${plan.role}`);await assert.rejects(check(),/preflight failed/);await owner.query(`revoke select(reason) on app.listing_blocks from ${plan.role}`);await check();
    const last=(await owner.query('select name,sha256 from blizhniy_meta.migrations order by name desc limit 1')).rows[0];await owner.query('update blizhniy_meta.migrations set sha256=$2 where name=$1',[last.name,'a'.repeat(64)]);await assert.rejects(check(),/preflight failed/);await owner.query('update blizhniy_meta.migrations set sha256=$2 where name=$1',[last.name,last.sha256]);await check();
    await owner.query('delete from blizhniy_meta.migrations where name=$1',[last.name]);await assert.rejects(check(),/preflight failed/);await owner.query('insert into blizhniy_meta.migrations(name,sha256) values($1,$2)',[last.name,last.sha256]);await check();
   }finally{await workerDb.close();}
   }finally{await releaseOwner.end();}
  });
 }finally{if(db)await db.close();if(owner)await owner.end();if(container){const meta=JSON.parse(await docker(['inspect',container]))[0];assert.equal(meta.Config.Labels['blizhniy.telegram-test'],name);await docker(['rm','--force',container]);}}
});
