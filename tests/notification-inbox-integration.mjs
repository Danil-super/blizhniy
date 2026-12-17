import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {createPostgresDatabase} from '../src/lib/postgres.ts';
import {hashSessionToken} from '../src/lib/identity.ts';
import {completionNotificationKey} from '../src/lib/work-completion-contract.ts';
import {workPublicationModule} from './work-publication-module.mjs';
import {loadAdminModule} from './admin-module.mjs';import {createRequire} from 'node:module';
import * as http from '../src/lib/auth-http.ts';import * as cookie from '../src/lib/account-cookie.ts';import * as proxy from '../src/lib/trusted-proxy-ip.ts';import * as drafts from '../src/lib/listing-draft-contract.ts';

export async function testNotificationInbox(suite,admin,config,credentials){
 assert.equal(config.host,'127.0.0.1');
 const {PostgresNotificationInbox,enqueueNotificationInTransaction}=workPublicationModule('postgres-notification-inbox');
 const db=createPostgresDatabase({NODE_ENV:'test',BLIZHNIY_DB_HOST:config.host,BLIZHNIY_DB_PORT:String(config.port),BLIZHNIY_DB_NAME:config.database,BLIZHNIY_DB_USER:credentials.user,BLIZHNIY_DB_PASSWORD:credentials.password,BLIZHNIY_DB_SSL_MODE:'disable'});
 const users=[],store=new PostgresNotificationInbox(db),event=(key,title='Техническое уведомление')=>({eventKey:key,category:'system',tone:'info',title,body:'Синтетическое сообщение',actionHref:'/cabinet',bookingRequestId:null});
 let notice;
 try{
  for(let i=0;i<2;i++){
   const id=randomUUID(),token=randomBytes(32).toString('hex');users.push({id,token});
   await admin.query('insert into app.users(id,email,password_hash,email_verified_at) values($1,$2,$3,clock_timestamp())',[id,`inbox-${id}@example.invalid`,`scrypt$131072$8$1$${'c'.repeat(32)}$${'d'.repeat(128)}`]);
   await admin.query("insert into app.sessions(token_hash,user_id,scope,auth_version,expires_at) values($1,$2,'app',0,clock_timestamp()+interval '1 hour')",[hashSessionToken(token),id]);
  }
  const [owner,other]=users;
  const enqueue=(recipient,input)=>db.transaction(tx=>enqueueNotificationInTransaction(tx,recipient,input));
  await suite.test('server inbox events deduplicate concurrently, reject changed payloads and roll back with their domain transaction',async()=>{
   const results=await Promise.all([enqueue(owner.id,event('synthetic:once')),enqueue(owner.id,event('synthetic:once'))]);
   assert.equal(results[0],results[1]);notice=results[0];
   await assert.rejects(enqueue(owner.id,event('synthetic:once','Другой текст')),{name:'NotificationEventConflictError'});
   assert.notEqual(await enqueue(other.id,event('synthetic:once')),notice);
   await assert.rejects(db.transaction(async tx=>{await enqueueNotificationInTransaction(tx,owner.id,event('synthetic:rollback'));throw Error('Synthetic domain failure');}));
   assert.equal((await admin.query("select count(*)::int as n from app.notifications where user_id=$1 and event_key='synthetic:rollback'",[owner.id])).rows[0].n,0);
  });
  await suite.test('one batched query watches 100 inboxes, drops disconnected tabs and wakes only matching readers',async()=>{
   const {InboxWatch}=await import('../src/lib/inbox-watch.ts');
   const groups=[];
   const watch=new InboxWatch({query:async(sql,params)=>{
    groups.push(params[0].length);
    return db.query(sql,params);
   }});
   const page=await store.list(owner.token,owner.id,null,true,true);
   const controllers=Array.from({length:102},()=>new AbortController());
   const woken=[];
   const reads=controllers.map((controller,index)=>watch.wait(index<2?owner.id:randomUUID(),
    index<2?page.items[0].id:'none',controller.signal).then(()=>{if(!controller.signal.aborted)woken.push(index);}));
   controllers.at(-1).abort();
   let timeout;
   try{
    const inserted=await enqueue(owner.id,event('synthetic:watch_batch'));
    await Promise.race([Promise.all(reads.slice(0,2)),new Promise((_,reject)=>{
     timeout=setTimeout(()=>reject(Error('inbox group did not wake')),4000);
    })]);
    assert.deepEqual(groups,[100]);
    assert.deepEqual(woken,[0,1]);
    await store.mark(owner.token,owner.id,'dismiss',[inserted]);
   }finally{
    clearTimeout(timeout);
    controllers.forEach(controller=>controller.abort());
    await Promise.all(reads);
   }
  });
  await suite.test('a committed event wakes only the right inbox and background reads preserve inactivity',async()=>{
   const {inboxWatch}=await import('../src/lib/inbox-watch.ts');
   const key=hashSessionToken(owner.token);
   const seen=async()=> (await admin.query('select last_seen_at::text from app.sessions where token_hash=$1',[key])).rows[0].last_seen_at;
   const before=await seen(),watch=inboxWatch(db),controller=new AbortController();
   try{
    const page=await store.list(owner.token,owner.id,null,true,true);
    assert.equal(await seen(),before);
    const pending=watch.wait(owner.id,page.items[0].id,controller.signal);
    await enqueue(other.id,event('synthetic:watch_other'));
    let woke=false;
    pending.then(()=>{woke=true;});
    await new Promise(resolve=>setTimeout(resolve,1150));
    assert.equal(woke,false);
    const inserted=await enqueue(owner.id,event('synthetic:watch_owner'));
    await Promise.race([pending,new Promise(resolve=>setTimeout(resolve,2500))]);
    assert.ok(woke);
    assert.equal((await store.list(owner.token,owner.id,null,true,true)).items[0].id,inserted);
    assert.equal(await seen(),before);
    await store.mark(owner.token,owner.id,'dismiss',[inserted]);
   }finally{controller.abort();}
  });
  await suite.test('inbox list exposes only the current owner display fields, never recipient, event identity or session authority',async()=>{
   const page=await store.list(owner.token,owner.id,null);
   assert.equal(page.items.length,1);assert.equal(page.items[0].id,notice);assert.equal(page.items[0].read,false);
   assert.deepEqual(Object.keys(page.items[0]).sort(),['id','category','tone','title','message','createdAt','read','actionHref','bookingRequestId'].sort());
   assert.equal(JSON.stringify(page).includes(owner.id),false);assert.equal(JSON.stringify(page).includes('synthetic:once'),false);
   await assert.rejects(store.list(owner.token,other.id,null),{name:'AppSessionAccessError'});
  });
  await suite.test('descending inbox pagination preserves microseconds and neither duplicates nor skips equal-time rows',async()=>{
   for(let i=0;i<23;i++)await enqueue(owner.id,event(`synthetic:page:${i}`));
   await admin.query("update app.notifications set created_at='2026-10-18T12:00:00.123456Z' where user_id=$1",[owner.id]);
   const first=await store.list(owner.token,owner.id,null),second=await store.list(owner.token,owner.id,first.nextCursor);
   assert.equal(first.items.length,20);assert.equal(second.items.length,4);assert.equal(second.nextCursor,null);
   assert.equal(first.nextCursor.updatedAt,'2026-10-18T12:00:00.123456Z');
   assert.equal(new Set([...first.items,...second.items].map(item=>item.id)).size,24);
  });
  await suite.test('read and dismiss affect only explicit seen IDs of the owner; arrivals, foreign IDs and data remain intact',async()=>{
   const first=await store.list(owner.token,owner.id,null),foreign=(await store.list(other.token,other.id,null)).items[0].id;
   const arrival=await enqueue(owner.id,event('synthetic:arrival'));
   await store.mark(owner.token,owner.id,'read',[...first.items.slice(0,19).map(item=>item.id),foreign]);
   const rows=(await admin.query('select id,read_at is not null as read,dismissed_at is not null as dismissed from app.notifications where id=any($1::uuid[])',[[arrival,foreign,first.items[0].id]])).rows;
   assert.equal(rows.find(row=>row.id===arrival).read,false);assert.equal(rows.find(row=>row.id===foreign).read,false);assert.equal(rows.find(row=>row.id===first.items[0].id).read,true);
   await store.mark(owner.token,owner.id,'dismiss',[first.items[0].id]);await store.mark(owner.token,owner.id,'dismiss',[first.items[0].id]);
   assert.equal((await admin.query('select count(*)::int as n from app.notifications where id=$1 and dismissed_at is not null',[first.items[0].id])).rows[0].n,1);
   assert.equal((await store.list(owner.token,owner.id,null)).items.some(item=>item.id===first.items[0].id),false);
   for(const [action,ids] of [['unknown',[notice]],['read',[]],['read',Array(21).fill(notice)],['read',['invalid']],['read',[notice,notice]]])await assert.rejects(store.mark(owner.token,owner.id,action,ids),{name:'ListingDraftInputError'});
  });
  await suite.test('cookie inbox HTTP performs real restricted-role reads and idempotent marks, denying another owner',async()=>{
   const {createProductionNotificationInboxHandler}=workPublicationModule('production-notification-inbox-http',{
    'node:crypto':createRequire(import.meta.url)('node:crypto'),'./auth-http':http,'./account-cookie':cookie,'./trusted-proxy-ip':proxy,
    './app-session-transaction':loadAdminModule('app-session-transaction'),'./listing-draft-contract.ts':drafts});
   const origin='https://owned-inbox.example.invalid',events=[],handler=createProductionNotificationInboxHandler({origin},()=>({store,limiter:{allowProduction:async()=>true}}),event=>events.push(event));
   const request=(body,method='POST')=>new Request(origin+'/api/account/notifications',{method,headers:{host:'owned-inbox.example.invalid',origin,'x-real-ip':'192.0.2.5','x-blizhniy-request':'1','content-type':'application/json',cookie:'__Host-blizhniy_session='+owner.token},body:JSON.stringify(body)});
   const read=await handler(request({action:'list',expectedOwnerId:owner.id,after:null}));assert.equal(read.status,200);
   const page=await read.json();assert.equal(page.items.length,20);
   const body={action:'read',expectedOwnerId:owner.id,ids:page.items.map(item=>item.id)};
   assert.equal((await handler(request(body,'PUT'))).status,200);
   const before=(await admin.query('select id,read_at from app.notifications where id=any($1::uuid[]) order by id',[body.ids])).rows;
   assert.equal((await handler(request(body,'PUT'))).status,200);
   assert.deepEqual((await admin.query('select id,read_at from app.notifications where id=any($1::uuid[]) order by id',[body.ids])).rows,before);
   assert.equal((await handler(request({action:'list',expectedOwnerId:other.id,after:null}))).status,401);
   assert.equal(JSON.stringify(events).includes(owner.token),false);
  });
  await suite.test('a notification committed behind an already visible newer row wakes the open inbox',async()=>{
   const {InboxWatch}=await import('../src/lib/inbox-watch.ts');
   const {createProductionNotificationInboxHandler}=workPublicationModule('production-notification-inbox-http',{
    'node:crypto':createRequire(import.meta.url)('node:crypto'),'./auth-http':http,'./account-cookie':cookie,'./trusted-proxy-ip':proxy,
    './app-session-transaction':loadAdminModule('app-session-transaction'),'./listing-draft-contract.ts':drafts});
   const origin='https://owned-inbox.example.invalid',controller=new AbortController();
   let checked,timeout,pending,committed=false;
   const firstCheck=new Promise(resolve=>{checked=resolve;});
   const watch=new InboxWatch({query:async(sql,params)=>{
    const result=await db.query(sql,params);checked();return result;
   }});
   const handler=createProductionNotificationInboxHandler({origin},()=>({store,watch,limiter:{allowInboxRefresh:async()=>true}}),()=>{});
   await admin.query('begin');
   try{
    const late=await enqueueNotificationInTransaction(admin,owner.id,event('synthetic:delayed_commit'));
    const top=await enqueue(owner.id,event('synthetic:first_commit'));
    const request=new Request(origin+'/api/account/notifications',{method:'POST',signal:controller.signal,
     headers:{host:'owned-inbox.example.invalid',origin,'x-real-ip':'192.0.2.5','x-blizhniy-request':'1','content-type':'application/json',
      cookie:'__Host-blizhniy_session='+owner.token,'x-blizhniy-inbox-wait':top},
     body:JSON.stringify({action:'list',expectedOwnerId:owner.id,after:null})});
    let woke=false;
    pending=handler(request).then(result=>{woke=true;return result;});
    const limit=new Promise((_,reject)=>{timeout=setTimeout(()=>reject(Error('inbox missed the late commit')),5000);});
    await Promise.race([firstCheck,limit,pending.then(response=>assert.fail('Inbox closed before its first check with HTTP '+response.status))]);
    assert.equal(woke,false);
    await admin.query('commit');committed=true;
    const response=await Promise.race([pending,limit]);
    assert.equal(response.status,200);
    const page=await response.json();
    assert.deepEqual(page.items.slice(0,2).map(item=>item.id),[top,late]);
    assert.equal(page.items.length,20);
   }finally{
    clearTimeout(timeout);controller.abort();await pending;
    if(!committed)await admin.query('rollback');
   }
  });
  await suite.test('an older notice read outside the waiting process refreshes the bell without a new event',async()=>{
   const {InboxWatch}=await import('../src/lib/inbox-watch.ts');
   const {createProductionNotificationInboxHandler}=workPublicationModule('production-notification-inbox-http',{
    'node:crypto':createRequire(import.meta.url)('node:crypto'),'./auth-http':http,'./account-cookie':cookie,'./trusted-proxy-ip':proxy,
    './app-session-transaction':loadAdminModule('app-session-transaction'),'./listing-draft-contract.ts':drafts});
   const origin='https://owned-inbox.example.invalid',controller=new AbortController();
   const before=await store.list(owner.token,owner.id,null,true,true);
   const target=before.items.slice(1).find(item=>!item.read);
   assert.ok(target);
   const watcher=new InboxWatch(db);
   let timer,committed=false;
   const handler=createProductionNotificationInboxHandler({origin},()=>({store,limiter:{allowInboxRefresh:async()=>true},
    watch:{changed:()=>assert.fail('unexpected local write'),wait:async(...args)=>{
     // Another worker commits between the initial authorized read and registration.
     await store.mark(owner.token,owner.id,'read',[target.id]);
     committed=true;
     return watcher.wait(...args);
    }}}),()=>{});
   const request=new Request(origin+'/api/account/notifications',{method:'POST',signal:controller.signal,
    headers:{host:'owned-inbox.example.invalid',origin,'x-real-ip':'192.0.2.5','x-blizhniy-request':'1','content-type':'application/json',
     cookie:'__Host-blizhniy_session='+owner.token,'x-blizhniy-inbox-wait':before.items[0].id},
    body:JSON.stringify({action:'list',expectedOwnerId:owner.id,after:null})});
   const pending=handler(request);
   try{
    const response=await Promise.race([pending,new Promise((_,reject)=>{
     timer=setTimeout(()=>reject(Error('inbox missed remote read')),4000);
    })]);
    assert.equal(response.status,200);
    assert.equal(committed,true);
    const after=await response.json();
    assert.deepEqual(after.items,before.items.map(item=>item.id===target.id?{...item,read:true}:item));
   }finally{clearTimeout(timer);controller.abort();await pending;}
  });
  await suite.test('passive inbox reads can overlap but still lock both identity and session against revocation',async()=>{
   const {withAppSessionTransaction}=loadAdminModule('app-session-transaction');
   await withAppSessionTransaction(db,owner.token,async()=>{
    const page=await store.list(owner.token,owner.id,null,true,true);
    assert.equal(page.items.length,20);
    await assert.rejects(admin.query('select id from app.users where id=$1 for no key update nowait',[owner.id]),{code:'55P03'});
    await assert.rejects(admin.query('select token_hash from app.sessions where token_hash=$1 for no key update nowait',[hashSessionToken(owner.token)]),{code:'55P03'});
   },{passive:true});
  });
  await suite.test('incoming response links use the event kind and clarify when contacts are available without rewriting the event',async()=>{
   const body='На ваш заказ поступил отклик. Анкета и контакты доступны в кабинете.';
   const row={...event('application_paid:'+randomUUID(),'Новый отклик'),body,category:'message',actionHref:'/cabinet/otkliki'};
   const incoming=await enqueue(owner.id,row);
   const outgoing=await enqueue(owner.id,{...row,eventKey:'application_decision:'+randomUUID()+':selected'});
   const current=await store.list(owner.token,owner.id,null,true);
   const result=current.items.find(item=>item.id===incoming);
   assert.equal(result.actionHref,'/cabinet/otkliki?incoming=1');
   assert.equal(result.message,'На ваш заказ поступил отклик. Контакты станут доступны после выбора исполнителя.');
   assert.equal(current.items.find(item=>item.id===outgoing).actionHref,'/cabinet/otkliki');
   assert.equal(JSON.stringify(current).includes(row.eventKey),false);
   assert.equal((await store.list(owner.token,owner.id,null)).items.find(item=>item.id===incoming).actionHref,'/cabinet/otkliki');
   assert.equal(await enqueue(owner.id,row),incoming);
   await store.mark(owner.token,owner.id,'dismiss',[incoming,outgoing]);
  });
  await suite.test('work completion takes the customer to incoming responses and the contractor to their own',async()=>{
   const reply=randomUUID(),incoming='/cabinet/otkliki?incoming=1',own='/cabinet/otkliki';
   for(const [recipient,key,title,expected] of [
    [owner,completionNotificationKey('submit',reply,1),'Проверьте результат',incoming],
    [other,completionNotificationKey('revise',reply,2),'Работа готова к приёмке',own],
    [owner,completionNotificationKey('decline',reply,3),'Отказ от работы',incoming],
    [other,completionNotificationKey('accept',reply,4),'Заказ завершён',own],
    [other,completionNotificationKey('cancel',reply,5),'Заказ отменён',own],
    [other,completionNotificationKey('fail',reply,6),'Заказ не выполнен',own],
    [owner,`work_completion:${reply}:7`,'Работа готова к приёмке',incoming],
    [owner,`work_completion:${reply}:8`,'Исполнитель отказался от работы',incoming],
    [other,`work_completion:${reply}:9`,'Заказ завершён',own],
   ]){
    const noticeId=await enqueue(recipient.id,{...event(key,title),category:'message',actionHref:own});
    const page=await store.list(recipient.token,recipient.id,null,true);
    assert.equal(page.items.find(item=>item.id===noticeId).actionHref,expected);
    await store.mark(recipient.token,recipient.id,'dismiss',[noticeId]);
   }
  });
  await suite.test('0064 suppresses new events per recipient and category, including replay after opt-in',async()=>{
   await admin.query(await readFile(new URL('../database/candidates/0064-inbox-notification-preferences.sql',import.meta.url),'utf8'));
   const categories={booking:'notifyBookings',message:'notifyMessages',payment:'notifyPayments',publication:'notifyPublicationStatus',system:'notifySystem'};
   const pref=(value)=>admin.query(`insert into app.cabinet_profiles(user_id,profile) values($1,$2::jsonb)
    on conflict(user_id) do update set profile=excluded.profile`,[other.id,value]);
   for(const [category,setting] of Object.entries(categories)){
    await pref({[setting]:false});
    const input={...event(`synthetic:preference:${category}`),category};
    const rejected=await enqueue(other.id,input),delivered=await enqueue(owner.id,input);
    assert.equal((await store.list(other.token,other.id,null)).items.some(item=>item.id===rejected),false);
    assert.equal((await store.list(owner.token,owner.id,null)).items.some(item=>item.id===delivered),true);
    await pref({[setting]:true});
    assert.equal(await enqueue(other.id,input),rejected);
    const future=await enqueue(other.id,{...input,eventKey:input.eventKey+':later'});
    const refreshed=(await new PostgresNotificationInbox(db).list(other.token,other.id,null)).items;
    assert.equal(refreshed.some(item=>item.id===future),true);
    assert.equal(refreshed.some(item=>item.id===rejected),false);
   }
  });
  await suite.test('inbox reads and mutations reject revoked, blocked and data-subject-only sessions without affecting stored notices',async()=>{
   await admin.query("update app.sessions set scope='data-subject' where token_hash=$1",[hashSessionToken(owner.token)]);
   await assert.rejects(store.list(owner.token,owner.id,null),{name:'AppSessionAccessError'});
   await assert.rejects(store.mark(owner.token,owner.id,'dismiss',[notice]),{name:'AppSessionAccessError'});
   await admin.query("update app.sessions set scope='app' where token_hash=$1",[hashSessionToken(owner.token)]);
   await admin.query('update app.users set is_blocked=true where id=$1',[owner.id]);
   await assert.rejects(store.list(owner.token,owner.id,null),{name:'AppSessionAccessError'});
   await admin.query('update app.users set is_blocked=false,auth_version=auth_version+1 where id=$1',[owner.id]);
   await assert.rejects(store.mark(owner.token,owner.id,'dismiss',[notice]),{name:'AppSessionAccessError'});
  });
  await suite.test('a session expiring during an inbox mutation rolls the mutation back before commit',async()=>{
   const foreign=(await store.list(other.token,other.id,null)).items[0].id;
   const slow=new PostgresNotificationInbox({transaction:work=>db.transaction(tx=>work({query:async(sql,values)=>{
    if(sql.startsWith('update app.notifications set read_at'))await tx.query('select pg_sleep(0.4)');
    return tx.query(sql,values);
   }}))});
   await admin.query("update app.sessions set expires_at=clock_timestamp()+interval '300 milliseconds' where token_hash=$1",[hashSessionToken(other.token)]);
   await assert.rejects(slow.mark(other.token,other.id,'read',[foreign]),{name:'AppSessionAccessError'});
   assert.equal((await admin.query('select read_at is null as unread from app.notifications where id=$1',[foreign])).rows[0].unread,true);
  });
 }finally{for(const user of users)await admin.query('delete from app.users where id=$1',[user.id]);await db.close();}
}
