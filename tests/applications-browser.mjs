import assert from 'node:assert/strict';import {test} from 'node:test';import {spawn} from 'node:child_process';import {once} from 'node:events';
import {createServer} from 'node:net';import {mkdtemp,writeFile,rm} from 'node:fs/promises';import {tmpdir} from 'node:os';import {join} from 'node:path';import {rootCertificates} from 'node:tls';import {randomBytes} from 'node:crypto';import {createRequire} from 'node:module';import {chromium} from 'playwright';
import {createDefaultCabinetProfile} from '../src/lib/cabinet-profile.ts';
const owner='10000000-0000-4000-8000-000000000001',other='10000000-0000-4000-8000-000000000004',id='10000000-0000-4000-8000-000000000002',targetId='10000000-0000-4000-8000-000000000003',stamp='2026-10-18T12:00:00.123456Z';
const snapshot={name:'Тестовый специалист',profession:'Мастер',price:'100.00',skills:'Ремонт и установка',phone:'+79990000000',email:'fixture@example.invalid',messengerUrl:null};
const detail={id,revision:'9007199254740993',view:'recipient',status:'sent',paid:true,createdAt:stamp,updatedAt:stamp,sentAt:stamp,target:{id:targetId,kind:'workRequest',title:'Синтетический заказ'},specialistId:null,snapshot,message:'Частное сообщение заявителя'};
const summary=value=>({id:value.id,revision:value.revision,view:value.view,status:value.status,paid:value.paid,createdAt:value.createdAt,targetId:value.target.id,kind:value.target.kind,targetTitle:value.target.title,specialistName:value.snapshot.name});
for(const workflow of ['pre-moderation','postmoderation'])test('production application cabinet renders guarded cookie lists, details and decisions in an isolated browser '+workflow,{timeout:90000},async suite=>{
 const directory=await mkdtemp(join(tmpdir(),'blizhniy-applications-browser-'));let app,browser,output='';
 try{
  const key=join(directory,'key'),ca=join(directory,'ca');await writeFile(key,randomBytes(32),{mode:0o600});await writeFile(ca,rootCertificates[0],{mode:0o600});
  const socket=createServer();socket.listen(0,'127.0.0.1');await once(socket,'listening');const port=socket.address().port;await new Promise(resolve=>socket.close(resolve));const origin=`http://127.0.0.1:${port}`;
  const env={BLIZHNIY_LISTING_WORKFLOW:workflow,PATH:process.env.PATH,LANG:'C.UTF-8',NODE_ENV:'production',__NEXT_PROCESSED_ENV:'true',NEXT_TELEMETRY_DISABLED:'1',BLIZHNIY_AUTH_MODE:'postgres',BLIZHNIY_AUTH_ORIGIN:'https://xn----9sbphbgks4a4a.xn--p1ai',
   BLIZHNIY_DB_HOST:'17e86f80f26733d39ef4b84d.twc1.net',BLIZHNIY_DB_PORT:'5432',BLIZHNIY_DB_NAME:'blizhniy_prod',BLIZHNIY_DB_USER:'blizhniy_runtime',BLIZHNIY_DB_PASSWORD:'synthetic-ui-db-password',
   BLIZHNIY_DB_SSL_MODE:'verify-full',BLIZHNIY_DB_CA_FILE:ca,BLIZHNIY_AUTH_MAIL_KEY_FILE:key,BLIZHNIY_AUTH_RATE_SECRET:'synthetic-ui-only-rate-secret-not-used-by-api',BLIZHNIY_MAIL_MODE:'timeweb',
   BLIZHNIY_SMTP_USER:'notifications@ближний-ру.рф',BLIZHNIY_SMTP_PASSWORD:'synthetic-ui-smtp-password',TURNSTILE_SECRET_KEY:'synthetic-ui-captcha-secret'};
  app=spawn(process.execPath,['--experimental-strip-types','--require','./tests/listing-form-browser-pg.cjs','node_modules/next/dist/bin/next','start','-H','127.0.0.1','-p',String(port)],{env,detached:true,stdio:['ignore','pipe','pipe']});
  app.stdout.on('data',chunk=>{output=(output+chunk).slice(-12000);});app.stderr.on('data',chunk=>{output=(output+chunk).slice(-12000);});const deadline=Date.now()+20000;
  for(;;){assert.equal(app.exitCode,null);let ready=false;try{ready=(await fetch(origin+'/api/health',{signal:AbortSignal.timeout(1000)})).ok;}catch(error){assert.ok(error.cause?.code==='ECONNREFUSED'||error.name==='TimeoutError');}if(ready)break;assert.ok(Date.now()<deadline);await new Promise(resolve=>setTimeout(resolve,100));}
  browser=await chromium.launch({headless:true});
  const stage={state:'in_progress',revision:0,outcomesEnabled:true};
  async function fixture(own=false){
   const context=await browser.newContext({viewport:{width:1440,height:1000}}),page=await context.newPage(),state={owner,record:own?{...detail,view:'applicant',status:'pending_payment',paid:false,sentAt:null}:structuredClone(detail),reads:0,writes:[],lost:false,offline:false,authOffline:false,errors:[],legacy:[]};page.setDefaultTimeout(6000);
   if(workflow==='postmoderation'){
    page.setDefaultTimeout(5000);
    if(own)state.owner=other;
    state.record=own?{...detail,status:'selected',view:'applicant',customerContact:{phone:'+79995551303',messengerUrl:null}}:structuredClone(detail);
   }
   page.on('pageerror',error=>state.errors.push(error.message));page.on('console',event=>{if(['warning','error'].includes(event.type())&&!event.text().startsWith('Failed to load resource:'))state.errors.push(event.text());});
   await context.route('**/*',async route=>{const request=route.request(),url=new URL(request.url());if(url.origin!==origin){state.legacy.push(url.hostname);return route.abort();}if(!url.pathname.startsWith('/api/'))return route.continue();
    if(url.pathname==='/api/account/session')return route.fulfill(state.authOffline?{status:503,json:{error:{code:'UNAVAILABLE'}}}:!state.owner?{status:401,json:{error:{code:'UNAUTHENTICATED'}}}:{json:{user:{id:state.owner,email:'fixture@example.invalid',role:'user',isBlocked:false}}});
    if(url.pathname==='/api/account/profile')return route.fulfill({json:{exists:false,profile:createDefaultCabinetProfile({name:'Технический',email:'fixture@example.invalid'}),revision:null}});
    if(url.pathname==='/api/account/work-completion'){
     const body=request.postDataJSON();
     assert.equal(body.applicationId,id);
     assert.equal(body.expectedOwnerId,state.owner);
     if(body.action){
      assert.equal(body.revision,stage.revision);
      if(body.action==='decline')assert.equal(own,true);
      else assert.equal(own,body.action==='submit');
      stage.state={submit:'review',revise:'revision_requested',accept:'completed',cancel:'cancelled',fail:'not_completed',decline:'not_completed'}[body.action];
      stage.revision++;
     }
     return route.fulfill({json:stage});
    }
    if(url.pathname==='/api/account/applications'){
     const body=request.postDataJSON();assert.equal(request.headers().authorization,undefined);assert.equal(body.expectedOwnerId,state.owner);
     if(state.offline)return route.fulfill({status:503,json:{error:{code:'APPLICATIONS_UNAVAILABLE'}}});
     if(body.action==='list'&&state.pages){
      state.pages.push(body.after);
      if(!body.after){
       const items=Array.from({length:20},(_,index)=>({...summary(detail),id:id.slice(0,-3)+String(120-index)}));
       return route.fulfill({json:{items,nextCursor:{id:items.at(-1).id,updatedAt:stamp}}});
      }
      const item=summary(state.record);
      if(item.status==='selected')item.orderStage=stage.state;
      return route.fulfill({json:{items:[item],nextCursor:null}});
     }
     if(body.action==='list'){state.reads++;return route.fulfill({json:{items:state.owner===(own&&workflow==='postmoderation'?other:owner)&&body.mode===state.record.view?[summary(state.record)]:[],nextCursor:null}});}
     if(body.action==='read'){state.reads++;assert.equal(body.applicationId,id);return route.fulfill({json:state.record});}
     assert.equal(body.action,'decide');assert.equal(body.applicationId,id);assert.equal(body.expectedRevision,state.record.revision);state.writes.push(body);
     if(state.pages&&body.state==='selected')state.record.orderStage=stage.state;
     state.record={...state.record,status:body.state,revision:(BigInt(state.record.revision)+BigInt(1)).toString()};if(state.lost){state.lost=false;return route.abort('failed');}return route.fulfill({json:state.record});
    }
    state.legacy.push(url.pathname);return route.fulfill({status:404,json:{error:{code:'NOT_FOUND'}}});
   });
   await page.goto(origin+'/cabinet/otkliki');const panel=page.getByRole('region',{name:'Рабочие отклики',exact:true});await panel.getByRole('button',{name:'Свои отклики',exact:true}).waitFor();
   if(!own)await panel.getByRole('button',{name:'Входящие отклики',exact:true}).click();await panel.getByRole('button',{name:'Подробнее',exact:true}).click();
   await panel.getByRole('heading',{name:'Детали отклика',exact:true}).waitFor();return{context,page,state,panel};
  }
  if(workflow==='postmoderation'){
   await suite.test('removing a response in another tab clears its open detail on refresh without writing again',async()=>{
    const {context,page,panel}=await fixture();
    try{
     await panel.getByText('Просмотрен',{exact:true}).first().waitFor();
     let writes=0;
     await page.route('**/api/account/applications',async route=>{
      const req=route.request();
      if(req.method()==='PUT')writes++;
      if(req.postDataJSON().action==='list'){
       assert.equal(req.headers()['x-blizhniy-refresh'],'1');
       return route.fulfill({json:{items:[],nextCursor:null}});
      }
      return route.fallback();
     });
     await page.evaluate(()=>window.dispatchEvent(new Event('blizhniy:inbox-change')));
     await panel.getByText('Входящих откликов пока нет.').waitFor();
     assert.equal(await panel.getByRole('heading',{name:'Детали отклика'}).count(),0);
     assert.equal(writes,0);
    }finally{await context.close();}
   });
   await suite.test('an inbox without removal stays usable until a refresh enables the action',async()=>{
    const {context,page,state,panel}=await fixture();
    try{
     await page.setViewportSize({width:360,height:800});
     await panel.getByText('Просмотрен',{exact:true}).first().waitFor();
     let unavailable=true,writes=0;
     await page.route('**/api/account/applications',route=>{
      const req=route.request();
      if(req.method()==='PUT')writes++;
      if(req.postDataJSON().action!=='list')return route.fallback();
      return route.fulfill({headers:unavailable?{'X-Blizhniy-Removal':'unavailable'}:{},json:{items:[summary(state.record)],nextCursor:null}});
     });
     const button=panel.getByRole('button',{name:'Удалить отклик',exact:true});
     await panel.getByRole('button',{name:'Обновить список'}).click();
     const note=panel.getByText('Удаление откликов временно недоступно.',{exact:true});
     await note.waitFor();
     assert.equal(await button.isDisabled(),true);
     unavailable=false;
     await panel.getByRole('button',{name:'Обновить список'}).click();
     await note.waitFor({state:'detached'});
     assert.equal(await button.isEnabled(),true);
     assert.equal(writes,0);
    }finally{await context.close();}
   });
   await suite.test('an open response refreshes in place, cancelling removal is safe and deleting removes just its row',async()=>{
    const {context,page,state,panel}=await fixture();
    try{
     await panel.getByText('Просмотрен',{exact:true}).first().waitFor();
     assert.equal(await panel.locator('li').filter({has:page.getByRole('heading',{name:'Детали отклика'})}).count(),1);
     const passiveRead=page.waitForRequest(request=>request.url().endsWith('/api/account/applications')&&request.postDataJSON()?.action==='read');
     state.record.status='rejected';state.record.revision='9007199254740996';
     await page.evaluate(()=>window.dispatchEvent(new Event('blizhniy:inbox-change')));
     await panel.getByRole('region',{name:'Детали отклика'}).getByText('Отклонён',{exact:true}).waitFor();
     assert.equal((await passiveRead).headers()['x-blizhniy-refresh'],'1');
     let removes=0;
     await page.route('**/api/account/applications',async route=>{
      const req=route.request(),body=req.postDataJSON();
      if(body.action==='remove'){
       assert.equal(req.method(),'PUT');
       assert.deepEqual(body,{expectedOwnerId:owner,action:'remove',applicationId:id,expectedRevision:state.record.revision});
       removes++;return route.fulfill({json:{removed:id}});
      }
      if(removes&&body.action==='list')return route.fulfill({json:{items:[],nextCursor:null}});
      return route.fallback();
     });
     const click=name=>panel.getByRole('button',{name,exact:true}).click();
     await click('Удалить отклик');await click('Отмена');assert.equal(removes,0);
     await click('Удалить отклик');await click('Подтвердить удаление');
     await panel.getByText('Входящих откликов пока нет.').waitFor();
     assert.equal(removes,1);assert.equal(await panel.getByRole('heading',{name:'Детали отклика'}).count(),0);
    }finally{await context.close();}
   });
   await suite.test('choosing a worker on page two keeps the current page and the selected contacts',async()=>{
    const {panel,state,context}=await fixture();
    try{
     await panel.getByText('Просмотрен',{exact:true}).first().waitFor();
     state.pages=[];
     const click=name=>panel.getByRole('button',{name,exact:true}).click();
     await click('Обновить список');
     await click('Следующая страница');
     await panel.getByRole('button',{name:'Следующая страница'}).waitFor({state:'hidden'});
     await click('Подробнее');
     await click('Выбрать исполнителя');
     await click('Подтвердить выбор');
     await panel.getByRole('button',{name:'Обновить список'}).click({trial:true});
     assert.deepEqual(state.pages,[null,{id:id.slice(0,-3)+'101',updatedAt:stamp},{id:id.slice(0,-3)+'101',updatedAt:stamp}]);
     await panel.getByText('Контакты исполнителя').waitFor();
     await panel.getByRole('button',{name:'Отменить заказ'}).waitFor();
     assert.equal(state.writes.filter(write=>write.state==='selected').length,1);
    }finally{await context.close();}
   });
   await suite.test('a completion between polling the list and the detail updates both even if progress is unavailable',async()=>{
    const worker=await fixture(true);
    try{
     const {panel,page,state}=worker;
     const progress=panel.getByRole('region',{name:'Выполнение заказа'});
     await progress.getByRole('button',{name:'Работа выполнена'}).waitFor();
     const calls=[];
     await page.route('**/api/account/applications',route=>{
      const request=route.request(),{action}=request.postDataJSON();
      assert.equal(request.headers()['x-blizhniy-refresh'],'1');
      calls.push(action);
      if(action==='list')return route.fulfill({json:{items:[{...summary(state.record),orderStage:'review'}],nextCursor:null}});
      assert.equal(action,'read');
      return route.fulfill({json:{...state.record,orderStage:'completed'}});
     });
     await page.route('**/api/account/work-completion',route=>{
      assert.equal(route.request().postDataJSON().action,null);
      return route.fulfill({status:503,json:{error:{code:'UNAVAILABLE'}}});
     });
     await page.evaluate(()=>window.dispatchEvent(new Event('blizhniy:inbox-change')));
     await progress.getByRole('alert').waitFor();
     assert.deepEqual(calls,['list','read']);
     assert.equal(await panel.getByText('Заказ выполнен',{exact:true}).count(),2);
     assert.equal(await panel.getByText('На приёмке',{exact:true}).count(),0);
     assert.equal(await panel.getByText('Вас выбрали',{exact:true}).count(),0);
     assert.equal(state.writes.length,0);
     assert.deepEqual(state.errors,[]);
    }finally{await worker.context.close();}
   });
   await suite.test('order acceptance updates both open cabinets without manual status checks',async()=>{
    const buyer=await fixture();
    let worker;
    try{
     const click=(user,name)=>user.panel.getByRole('button',{name,exact:true}).click();
     const progress=user=>user.panel.getByRole('region',{name:'Выполнение заказа'});
     await click(buyer,'Выбрать исполнителя');
     await click(buyer,'Подтвердить выбор');
     await progress(buyer).getByText('В работе',{exact:true}).waitFor();
     worker=await fixture(true);
     await progress(worker).getByText('В работе',{exact:true}).waitFor();
     for(const user of [buyer,worker]){
      await user.page.route('**/api/account/applications',route=>{
       const request=route.request(),{action}=request.postDataJSON();
       assert.equal(request.headers()['x-blizhniy-refresh'],'1');
       const record={...user.state.record,orderStage:stage.state};
       if(action==='list')return route.fulfill({json:{items:[{...summary(record),orderStage:stage.state}],nextCursor:null}});
       assert.equal(action,'read');
       return route.fulfill({json:record});
      });
     }
     const notify=user=>user.page.evaluate(()=>window.dispatchEvent(new Event('blizhniy:inbox-change')));
     await click(worker,'Работа выполнена');
     await progress(worker).getByText('На приёмке',{exact:true}).waitFor();
     await notify(buyer);
     await progress(buyer).getByText('На приёмке',{exact:true}).waitFor();
     buyer.page.once('dialog',dialog=>dialog.accept());
     await click(buyer,'Подтвердить выполнение');
     await progress(buyer).getByText('Завершён',{exact:true}).waitFor();
     await notify(worker);
     await progress(worker).getByText('Завершён',{exact:true}).waitFor();
     for(const user of [buyer,worker]){
      assert.equal(await user.panel.getByText('Заказ выполнен',{exact:true}).count(),2);
      assert.equal(await user.panel.getByText('Вас выбрали',{exact:true}).count(),0);
      assert.equal(await progress(user).getByRole('button').count(),0);
      assert.deepEqual(user.state.errors,[]);
     }
     assert.equal(stage.revision,2);
     assert.deepEqual(buyer.state.writes.map(write=>write.state),['viewed','selected']);
     assert.equal(worker.state.writes.length,0);
    }finally{
     await buyer.context.close();await worker?.context.close();
     Object.assign(stage,{state:'in_progress',revision:0});
    }
   });
   await suite.test('opening the same application again reflects completion in another tab without stale worker actions',async()=>{
    const worker=await fixture(true);
    try{
     const {panel,state}=worker;
     const progress=panel.getByRole('region',{name:'Выполнение заказа'});
     await progress.getByRole('button',{name:'Работа выполнена'}).waitFor();
     Object.assign(stage,{state:'completed',revision:2});
     state.record={...state.record,orderStage:'completed'};
     await panel.getByRole('button',{name:'Подробнее',exact:true}).click();
     await panel.getByText('Заказ выполнен',{exact:true}).first().waitFor();
     await progress.getByText('Завершён',{exact:true}).waitFor();
     assert.equal(await panel.getByText('Вас выбрали',{exact:true}).count(),0);
     assert.equal(await progress.getByRole('button').count(),0);
     assert.equal(stage.revision,2);
     assert.equal(state.writes.length,0);
    }finally{Object.assign(stage,{state:'in_progress',revision:0});await worker.context.close();}
   });
   await suite.test('before 0109 only supported operations appear, refresh adopts the migrated schema',async()=>{
    stage.outcomesEnabled=false;
    const worker=await fixture(true);
    try{
     const progress=worker.panel.getByRole('region',{name:'Выполнение заказа'});
     await progress.getByRole('button',{name:'Работа выполнена'}).waitFor();
     assert.equal(await progress.getByRole('button',{name:'Не могу выполнить'}).count(),0);
     stage.outcomesEnabled=true;
     await progress.getByRole('button',{name:'Обновить статус'}).click();
     await progress.getByRole('button',{name:'Не могу выполнить'}).waitFor();
     assert.equal(stage.revision,0);
    }finally{stage.outcomesEnabled=true;await worker.context.close();}
   });
   await suite.test('a viewed order hides contacts until selection, then both parties can finish work', async()=>{
    const buyer=await fixture();
    let worker;
    try{
     await buyer.panel.getByText('Просмотрен',{exact:true}).first().waitFor();
     assert.equal(await buyer.panel.locator('a[href^="tel:"],a[href^="mailto:"]').count(),0);
     const click=(user,name)=>user.panel.getByRole('button',{name,exact:true}).click();
     await click(buyer,'Выбрать исполнителя');
     await click(buyer,'Подтвердить выбор');
     await buyer.panel.getByText('Контакты исполнителя').waitFor();
     await buyer.panel.getByText('Исполнитель выбран',{exact:true}).first().waitFor();
     await buyer.panel.getByRole('button',{name:'Отменить заказ'}).waitFor();
     await buyer.panel.getByRole('button',{name:'Отметить невыполненным'}).waitFor();
     worker=await fixture(true);
     await worker.panel.getByText('Вас выбрали',{exact:true}).first().waitFor();
     await worker.panel.locator('a[href="tel:+79995551303"]').waitFor();
     assert.equal(await worker.panel.locator('a[href^="mailto:"]').count(),0);
     await worker.panel.getByRole('button',{name:'Не могу выполнить'}).waitFor();
     for(const user of [buyer,worker]){
      await user.page.setViewportSize({width:320,height:900});
      assert.equal(await user.page.evaluate(()=>document.body.scrollWidth>innerWidth),false);
     }
     const progress=user=>user.panel.getByRole('region',{name:'Выполнение заказа'});
     for(const action of ['Вернуть на доработку','Подтвердить выполнение']){
      await click(worker,'Работа выполнена');
      await progress(worker).getByText('На приёмке',{exact:true}).waitFor();
      await click(buyer,'Обновить статус');
      if(action==='Подтвердить выполнение')buyer.page.once('dialog',dialog=>dialog.accept());
      await click(buyer,action);
      const label=action==='Вернуть на доработку'?'На доработке':'Завершён';
      await progress(buyer).getByText(label,{exact:true}).waitFor();
      await click(worker,'Обновить статус');
      await progress(worker).getByText(label,{exact:true}).waitFor();
     }
     for(const user of [buyer,worker]){
      assert.equal(await user.panel.getByText('Заказ выполнен',{exact:true}).count(),2);
      assert.equal(await user.panel.getByText('Вас выбрали',{exact:true}).count(),0);
     }
     assert.equal(stage.revision,4);
     for(const user of [buyer,worker]){
      assert.deepEqual(user.state.errors,[]);
      assert.equal(await user.panel.getByRole('region',{name:'Выполнение заказа'}).getByRole('button').count(),0);
     }
    }finally{await buyer.context.close();await worker?.context.close();}
   });
   for(const [own,button,label] of [[false,'Отменить заказ','Отменён'],[false,'Отметить невыполненным','Не выполнен'],[true,'Не могу выполнить','Не выполнен']]){
    await suite.test(button+' requires explicit confirmation and closes further actions',async()=>{
     Object.assign(stage,{state:'in_progress',revision:0});
     const user=await fixture(own);
     try{
      const click=name=>user.panel.getByRole('button',{name,exact:true}).click();
      if(!own){await click('Выбрать исполнителя');await click('Подтвердить выбор');}
      const progress=user.panel.getByRole('region',{name:'Выполнение заказа'});
      await progress.getByText('В работе',{exact:true}).waitFor();
      user.page.once('dialog',dialog=>dialog.dismiss());
      await click(button);
      assert.equal(stage.revision,0);
      user.page.once('dialog',dialog=>dialog.accept());
      await click(button);
      await progress.getByText(label,{exact:true}).waitFor();
      assert.equal(stage.revision,1);
      assert.equal(await progress.getByRole('button').count(),0);
      assert.deepEqual(user.state.errors,[]);
     }finally{await user.context.close();}
    });
   }
  }else{
  await suite.test('a refreshed incoming list drops a stale choice after a decision elsewhere',async()=>{
   const {context,state,panel}=await fixture();try{
    await panel.getByRole('button',{name:'Выбрать исполнителя',exact:true}).click();
    const confirm=panel.getByRole('button',{name:'Подтвердить выбор',exact:true});
    await confirm.waitFor();
    state.record={...state.record,status:'rejected',revision:'9007199254740994'};
    await panel.getByRole('button',{name:'Обновить список',exact:true}).click();
    await panel.getByText('Отклонён',{exact:true}).first().waitFor();
    assert.equal(await confirm.count(),0);
    assert.equal(await panel.getByText('Отправлен',{exact:true}).count(),0);
    assert.equal(state.writes.length,0);
   }finally{await context.close();}
  });
  await suite.test('opening updated application details synchronizes the summary without a second list read',async()=>{
   const {context,state,panel}=await fixture(true);try{
    const reads=state.reads;
    state.record={...detail,view:'applicant',status:'viewed',revision:'9007199254740994'};
    await panel.getByRole('button',{name:'Подробнее',exact:true}).click();
    await panel.getByText('Просмотрен',{exact:true}).first().waitFor();
    assert.equal(await panel.getByText('Ожидает оплаты',{exact:true}).count(),0);
    assert.equal(await panel.getByText('Просмотрен',{exact:true}).count(),2);
    assert.equal(state.reads,reads+1);
    assert.equal(state.writes.length,0);
   }finally{await context.close();}
  });
  await suite.test('delivered recipient can explicitly confirm a decision without reloading or issuing legacy requests',async()=>{
   const {context,page,state,panel}=await fixture();try{
    assert.equal(await panel.locator('[href^="tel:"],[href^="mailto:"]').count(),0);
    await panel.getByRole('button',{name:'Выбрать исполнителя',exact:true}).click();assert.equal(state.writes.length,0);
    await panel.getByRole('button',{name:'Подтвердить выбор',exact:true}).click();await panel.getByRole('status').filter({hasText:'Решение сохранено.'}).waitFor();
    assert.equal(await panel.locator('[href^="tel:"],[href^="mailto:"]').count(),2);
    assert.equal(state.writes.length,1);assert.equal(state.writes[0].expectedRevision,'9007199254740993');assert.equal(page.url(),origin+'/cabinet/otkliki');
    assert.equal(await panel.getByRole('button',{name:'Отклонить отклик',exact:true}).count(),0);assert.deepEqual(state.legacy,[]);assert.deepEqual(state.errors,[]);
   }finally{await context.close();}
  });
  await suite.test('unknown decision blocks replay until detail readback; failed session checks hide but retain only the same owner workspace',async()=>{
   const {context,page,state,panel}=await fixture();try{
    state.lost=true;await panel.getByRole('button',{name:'Отклонить отклик',exact:true}).click();await panel.getByRole('button',{name:'Подтвердить отказ',exact:true}).click();await panel.getByRole('alert').waitFor();
    assert.equal(state.writes.length,1);assert.equal(await panel.getByRole('button',{name:'Выбрать исполнителя',exact:true}).isDisabled(),true);
    assert.equal(await panel.getByRole('button',{name:'Обновить список',exact:true}).isDisabled(),true);
    state.offline=true;await panel.getByRole('button',{name:'Проверить отклик',exact:true}).click();await panel.getByRole('alert').waitFor();assert.equal(state.writes.length,1);
    state.offline=false;await panel.getByRole('button',{name:'Проверить отклик',exact:true}).click();await panel.getByText('Актуальное состояние загружено.',{exact:true}).waitFor();
    state.authOffline=true;await page.evaluate(()=>window.dispatchEvent(new Event('focus')));await panel.getByText('Проверяем доступ. Данные временно скрыты.',{exact:true}).waitFor();assert.equal(await panel.getByText(detail.message,{exact:true}).isVisible(),false);
    state.authOffline=false;await page.evaluate(()=>window.dispatchEvent(new Event('focus')));await panel.getByText(detail.message,{exact:true}).waitFor();
    state.owner=other;await page.evaluate(()=>window.dispatchEvent(new Event('focus')));await panel.getByText('Вы ещё не откликались на вакансии и заказы.',{exact:true}).waitFor();assert.equal(await panel.getByText(detail.message,{exact:true}).count(),0);
    state.owner=null;await page.evaluate(()=>window.dispatchEvent(new Event('focus')));await panel.getByText('Войдите в аккаунт.',{exact:true}).waitFor();assert.equal(await panel.getByText(snapshot.email,{exact:true}).count(),0);
    assert.equal(state.writes.length,1);assert.deepEqual(state.legacy,[]);assert.deepEqual(state.errors,[]);
   }finally{await context.close();}
  });
  await suite.test('unpaid own detail states its delivery status, has no recipient actions, fits breakpoints and has no serious axe findings',async()=>{
   const {context,page,state,panel}=await fixture(true);try{
    await panel.getByText('Отклик ещё не доставлен владельцу публикации.',{exact:true}).waitFor();assert.equal(await panel.getByRole('button',{name:'Выбрать исполнителя',exact:true}).count(),0);
    await page.addScriptTag({path:createRequire(import.meta.url).resolve('axe-core/axe.min.js')});
    for(const width of [320,768,1024,1440]){await page.setViewportSize({width,height:1100});assert.equal(await page.locator('body').evaluate(node=>node.scrollWidth>innerWidth),false);
     const violations=await panel.evaluate(async node=>(await window.axe.run(node,{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21aa']}})).violations.filter(item=>['serious','critical'].includes(item.impact)).map(item=>item.id));assert.deepEqual(violations,[]);
     if(process.env.BLIZHNIY_APPLICATION_VISUAL_REVIEW==='1'&&[320,1440].includes(width)){const review=await mkdtemp(join(tmpdir(),'blizhniy-applications-review-'));await page.screenshot({path:join(review,width+'.png'),fullPage:true});console.info('Synthetic applications visual review: '+join(review,width+'.png'));}}
    await panel.getByRole('button',{name:'Закрыть детали',exact:true}).click();assert.equal(await panel.getByRole('button',{name:'Подробнее',exact:true}).evaluate(node=>node===document.activeElement),true);
    assert.equal(state.writes.length,0);assert.deepEqual(state.legacy,[]);assert.deepEqual(state.errors,[]);
   }finally{await context.close();}
  });
  }
  assert.equal(output.includes('Unexpected browser fixture query'),false);
 }finally{await browser?.close();if(app?.exitCode===null){process.kill(-app.pid,'SIGTERM');await once(app,'exit');}await rm(directory,{recursive:true,force:true});}
});
