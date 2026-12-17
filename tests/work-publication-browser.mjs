// Real production pages, owned localhost SQL/API/media fixtures only.
// Build separately before running; this test never builds or contacts the real DB.
import {recheckAfterPublicationInterval} from './publication-session-browser-clock.mjs';
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createServer} from 'node:net';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {rootCertificates} from 'node:tls';
import {createHash,randomBytes} from 'node:crypto';
import {chromium} from 'playwright';
import sharp from 'sharp';
import {parseWorkPublicationForm} from '../src/lib/work-publication-contract.ts';
import {createDefaultCabinetProfile} from '../src/lib/cabinet-profile.ts';

const owner='12345678-1234-4321-8765-123456789abc',other='32345678-1234-4321-8765-123456789abc';
const profession={id:'62345678-1234-4321-8765-123456789abc',slug:'santehnik',name:'Сантехник',parent:'Ремонт',active:true};
const stamp='2026-10-18T12:00:00.123456Z';
const chosen={vacancy:{path:'/rabota/vakansii/sozdat',cabinet:'/cabinet/vakansii',id:'22345678-1234-4321-8765-123456789abc',title:'Синтетическая вакансия'},
 workRequest:{path:'/rabota/zakazy/sozdat',cabinet:'/cabinet/zakazy',id:'42345678-1234-4321-8765-123456789abc',title:'Синтетический заказ'}};
const deferred=()=>{let resolve;const promise=new Promise(done=>{resolve=done;});return{promise,resolve};};
const render=page=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
const profileRevision=profile=>profile?createHash('sha256').update(JSON.stringify(profile)).digest('hex'):null;
const employerField=(page,name)=>page.locator(`input[name="${name}"]`);
async function selectEmployer(page,label){
 await page.getByRole('button',{name:label}).click();
 await page.getByRole('button',{name:'Продолжить',exact:true}).click();
}

async function fillWorkForm(page,kind,pixels){
 if(kind==='vacancy'){
  await page.getByRole('button',{name:/Частное лицо/}).click();
  await page.getByRole('button',{name:'Продолжить',exact:true}).click();
  await page.locator('input[name="organization"]').fill('Синтетический');
  await page.getByRole('button',{name:/^График /}).click();
  await page.getByRole('option',{name:'5/2',exact:true}).click();
  assert.equal(await page.locator('input[name="schedule"]').inputValue(),'5/2');
  await page.getByRole('button',{name:/^Формат работы /}).click();
  await page.getByRole('option',{name:'На месте',exact:true}).click();
  assert.equal(await page.locator('input[name="workFormat"]').inputValue(),'На месте');
  await page.locator('input[name="salary"]').fill('12000');
  await page.locator('textarea[name="responsibilities"]').fill('Выполнение синтетических задач по согласованному графику.');
  await page.locator('textarea[name="requirements"]').fill('Опыт работы и аккуратность при выполнении задания.');
  await page.locator('textarea[name="conditions"]').fill('Инструменты предоставляются, оплата согласована.');
 }else{
  await page.locator('input[name="budget"]').fill('15000');
 }
 await page.locator('input[name="title"]').fill(chosen[kind].title);
 assert.equal(await page.locator('input[name="profession"]').count(),1,'the migrated work form must expose the profession field');
 await page.locator('input[name="profession"]').fill('Сантехник');
 await page.getByRole('option',{name:/Сантехник/}).click();
 await page.locator('input[name="phone"]').fill('+79990000000');
 assert.equal(await page.locator('input[name="messengerUrl"]').count(),0);
 await page.locator('textarea[name="description"]').fill('Синтетическое описание задачи для изолированной проверки переноса формы.');
 await page.locator('input[name="photos"]').setInputFiles({name:'fixture.png',mimeType:'image/png',buffer:pixels});
 for(const checkbox of await page.locator('form input[type="checkbox"]').all())await checkbox.check();
}

async function checkLayout(page,scope){
 await page.addScriptTag({path:createRequire(import.meta.url).resolve('axe-core/axe.min.js')});
 for(const width of [320,768,1024,1440]){
  await page.setViewportSize({width,height:900});
  assert.equal(await page.locator('body').evaluate(node=>node.scrollWidth>innerWidth),false,`work publication fits ${width}px`);
  const violations=await page.evaluate(async selector=>{
   const target=document.querySelector(selector);if(!target)throw new Error('Expected accessibility scope is missing');
   const result=await window.axe.run(target,{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21aa']}});
   return result.violations.filter(item=>['serious','critical'].includes(item.impact)).map(item=>({id:item.id,targets:item.nodes.map(node=>node.target)}));
  },scope);
  assert.deepEqual(violations,[],'work form/editor has no serious or critical scoped axe findings');
 }
}

test('work publication production pages preserve complete forms and use Russian cookie publication/moderation APIs',{timeout:120000},async suite=>{
 const directory=await mkdtemp(join(tmpdir(),'blizhniy-work-browser-'));let app,browser,output='';
 try{
  const key=join(directory,'key'),ca=join(directory,'ca');
  await writeFile(key,randomBytes(32),{mode:0o600});await writeFile(ca,rootCertificates[0],{mode:0o600});
  const probe=createServer();probe.listen(0,'127.0.0.1');await once(probe,'listening');const port=probe.address().port;await new Promise(resolve=>probe.close(resolve));
  const origin=`http://127.0.0.1:${port}`;
  const env={PATH:process.env.PATH,LANG:'C.UTF-8',NODE_ENV:'production',__NEXT_PROCESSED_ENV:'true',NEXT_TELEMETRY_DISABLED:'1',BLIZHNIY_AUTH_MODE:'postgres',
   BLIZHNIY_AUTH_ORIGIN:'https://xn----9sbphbgks4a4a.xn--p1ai',BLIZHNIY_DB_HOST:'17e86f80f26733d39ef4b84d.twc1.net',BLIZHNIY_DB_PORT:'5432',BLIZHNIY_DB_NAME:'blizhniy_prod',BLIZHNIY_DB_USER:'blizhniy_runtime',
   BLIZHNIY_DB_PASSWORD:'synthetic-ui-db-password',BLIZHNIY_DB_SSL_MODE:'verify-full',BLIZHNIY_DB_CA_FILE:ca,BLIZHNIY_AUTH_MAIL_KEY_FILE:key,
   BLIZHNIY_AUTH_RATE_SECRET:'synthetic-ui-only-rate-secret-not-used-by-api',BLIZHNIY_MAIL_MODE:'timeweb',BLIZHNIY_SMTP_USER:'notifications@ближний-ру.рф',
   BLIZHNIY_SMTP_PASSWORD:'synthetic-ui-smtp-password',TURNSTILE_SECRET_KEY:'synthetic-ui-captcha-secret',NEXT_PUBLIC_TURNSTILE_SITE_KEY:''};
  const launch=workflow=>spawn(process.execPath,['--experimental-strip-types','--require','./tests/listing-form-browser-pg.cjs','node_modules/next/dist/bin/next','start','-H','127.0.0.1','-p',String(port)],
   {env:{...env,BLIZHNIY_LISTING_WORKFLOW:workflow},detached:true,stdio:['ignore','pipe','pipe']});
  app=launch('pre-moderation');
  app.stdout.on('data',chunk=>{output=(output+chunk).slice(-16000);});app.stderr.on('data',chunk=>{output=(output+chunk).slice(-16000);});
  const deadline=Date.now()+20000;
  for(;;){
   assert.equal(app.exitCode,null,'owned production process is running');
   try{if((await fetch(origin+'/api/health',{signal:AbortSignal.timeout(1000)})).ok)break;}
   catch(error){assert.ok(error.cause?.code==='ECONNREFUSED'||error.name==='TimeoutError');}
   assert.ok(Date.now()<deadline,'owned production app starts');await new Promise(resolve=>setTimeout(resolve,100));
  }
  browser=await chromium.launch({headless:true});
  const pixels=await sharp({create:{width:80,height:40,channels:3,background:'red'}}).png().toBuffer();
  const webp=await sharp(pixels).webp().toBuffer();
  async function run(name,kind,scenario){
   await suite.test(name,{timeout:45000},async()=>{
    const context=await browser.newContext({viewport:{width:1440,height:900}}),page=await context.newPage();
    page.setDefaultTimeout(10000);
    const state={active:owner,sessionGate:null,loseCreate:false,records:new Map(),intents:new Map(),media:new Map(),moderation:new Map(),
     profiles:new Map(),profileGates:new Map(),profileReads:[],cancellations:[],loseCancellation:false,cancelledOrder:null,
     workCalls:[],moderationCalls:[],uploads:[],sequence:[],foreign:[],legacy:[],errors:[],sessionReads:0};
    const collection=()=>{const key=state.active+':'+kind;if(!state.records.has(key))state.records.set(key,new Map());return state.records.get(key);};
    context.on('page',item=>item.on('pageerror',()=>state.errors.push('pageerror')));page.on('pageerror',()=>state.errors.push('pageerror'));
    await context.route('**/*',async route=>{
     const request=route.request(),url=new URL(request.url());
     if(['http:','https:'].includes(url.protocol)&&url.origin!==origin){state.foreign.push(url.host);return route.abort();}
     if(url.pathname==='/api/reference/professions'){
      assert.equal(request.method(),'GET');assert.equal(url.search,'');assert.equal(request.headers().authorization,undefined);
      return route.fulfill({json:{items:[profession]}});
     }
     if(url.pathname.startsWith('/api/')&&!url.pathname.startsWith('/api/account/')){state.legacy.push(url.pathname);return route.fulfill({status:404,json:{error:{code:'NOT_FOUND'}}});}
     if(!url.pathname.startsWith('/api/account/'))return route.continue();
     assert.equal(request.headers().authorization,undefined,'work publication never sends Bearer/legacy authority');
     assert.equal(request.headers()['x-blizhniy-request'],'1');assert.equal(url.search,'');
     if(url.pathname==='/api/account/session'){
      assert.equal(request.method(),'POST');assert.deepEqual(request.postDataJSON(),{});state.sessionReads++;
      if(state.sessionGate)await state.sessionGate.promise;
      return route.fulfill({json:{user:{id:state.active,email:state.active===owner?'first@example.invalid':'second@example.invalid',role:'user',isBlocked:false}}});
     }
     if(url.pathname==='/api/account/media'){
      assert.equal(request.method(),'POST');assert.equal(request.headers()['x-blizhniy-owner'],state.active);
      const mediaId=request.headers()['x-blizhniy-intent'];assert.match(mediaId,/^[a-f0-9-]{36}$/);
      const photo={id:mediaId,mimeType:'image/webp',width:80,height:40,size:webp.length};
      state.media.set(mediaId,{owner:state.active,photo});state.uploads.push(mediaId);state.sequence.push('upload');return route.fulfill({json:photo});
     }
    const body=request.postDataJSON();
    if(url.pathname==='/api/account/publication-location'&&['link-consent-status','confirm-link-consent','withdraw-link'].includes(body.action)){
     const {action}=body;
     const target={kind:'vacancy',publicationId:chosen.vacancy.id,expectedOwnerId:state.active,
      ...(action==='confirm-link-consent'?{terms:'none'}:{})};
     const fingerprint='f'.repeat(64);
     assert.deepEqual(body,{...target,action,...(action==='confirm-link-consent'?{fingerprint,fullName:'Стендовый Пользователь'}:{})});
     assert.equal(kind,'vacancy');
     const response={kind,publicationId:body.publicationId,category:'link'};
     if(action==='withdraw-link')return route.fulfill({json:{...response,withdrawnAt:stamp}});
     return route.fulfill({json:{...response,consent:{
      linkValue:'https://example.invalid/work-fixture',
      notice:{version:'link-test',operator:'Оператор проверки',purpose:'Показ ссылки',resource:origin+'/vakansiya/'+body.publicationId,
       term:'90 суток с момента подтверждения',statement:'Разрешаю публиковать указанную ссылку.'},
      email:'fixture@example.invalid',fingerprint,revisionFingerprint:fingerprint,terms:action==='confirm-link-consent'?'none':null,
      expiresAt:action==='confirm-link-consent'?'2027-01-25T21:00:00.000001Z':null,
     }}});
    }
    if(url.pathname==='/api/account/publication-location'&&['publication-status','withdraw-publication'].includes(body.action)){
     assert.equal(request.method(),'POST');
     const {action,...target}=body;
     assert.deepEqual(target,{kind,publicationId:chosen[kind].id,expectedOwnerId:state.active});
     if(!state.locationEnabled||!collection().has(body.publicationId))return route.fulfill({status:404,json:{error:{code:'NOT_FOUND'}}});
     if(action==='withdraw-publication')state.publicationReceipt=stamp;
     return route.fulfill({json:{kind,publicationId:body.publicationId,withdrawnAt:state.publicationReceipt??null,
      ...(kind==='vacancy'&&!state.publicationReceipt?{linkConsent:true}:{})}});
    }
    if(url.pathname==='/api/account/publication-location'){
     assert.equal(request.method(),'POST');
     const {action,...target}=body;
     assert.deepEqual(target,{kind,publicationId:chosen[kind].id,expectedOwnerId:state.active});
     if(!state.locationEnabled||!collection().has(body.publicationId))return route.fulfill({status:404,json:{error:{code:'NOT_FOUND'}}});
     assert.ok(action===undefined||action==='status');
     if(action===undefined){
      state.locationWrites=(state.locationWrites??0)+1;
      state.locationReceipt=stamp;
     }
     return route.fulfill({json:{kind,publicationId:body.publicationId,withdrawnAt:state.locationReceipt??null}});
    }
     if(url.pathname==='/api/account/profile'){
      const actor=state.active,profile=state.profiles.get(actor),revision=profileRevision(profile);
      if(request.method()==='PUT'){
       assert.equal(body.expectedOwnerId,actor);assert.equal(body.expectedRevision,revision);
       const saved={...body.profile,email:actor===owner?'first@example.invalid':'second@example.invalid',phoneVerified:false,verifiedPhone:''};
       state.profiles.set(actor,saved);
       return route.fulfill({json:{profile:saved,revision:profileRevision(saved)}});
      }
      assert.equal(request.method(),'POST');assert.deepEqual(body,{expectedOwnerId:state.active});
      state.profileReads.push(actor);
      await state.profileGates.get(actor)?.promise;
      return route.fulfill({json:{exists:!!profile,profile:profile??createDefaultCabinetProfile({name:'Технический',email:'fixture@example.invalid'}),revision}});
     }
     if(body.expectedOwnerId!==state.active)return route.fulfill({status:404,json:{error:{code:'PUBLICATION_NOT_FOUND'}}});
     if(url.pathname==='/api/account/work-cabinet'){
      assert.equal(request.method(),'POST');assert.deepEqual(body,{kind,expectedOwnerId:state.active,after:null});
      state.workCalls.push({method:request.method(),body:{...body,action:'list'}});
      const items=[...collection().values()].map(({id,kind,revision,status,paid,updatedAt,form,photos})=>({
       id,kind,revision,status,paid,updatedAt,title:form.title,amount:kind==='vacancy'?form.salary:form.budget,
       organization:form.organization??null,city:form.cityName,district:form.district,profession:form.professionName,
       schedule:form.schedule??null,workFormat:form.workFormat??null,coverPhotoId:photos[0]?.id??null,
      }));
      return route.fulfill({json:{items,nextCursor:null}});
     }
     if(url.pathname==='/api/account/media/read'){
      assert.equal(request.method(),'POST');if(state.media.get(body.fileId)?.owner!==state.active)return route.fulfill({status:404,json:{error:{code:'MEDIA_NOT_FOUND'}}});
      return route.fulfill({contentType:'image/webp',body:webp});
     }
     if(url.pathname==='/api/account/work-moderation'){
      assert.deepEqual(Object.keys(body).sort(),['expectedOwnerId','expectedRevision','kind','publicationId']);assert.equal(body.kind,kind);
      const saved=collection().get(body.publicationId);assert.ok(saved);assert.equal(body.expectedRevision,saved.revision);
      state.moderationCalls.push({method:request.method(),body});
      if(request.method()==='PUT')state.moderation.set(saved.id,{id:'52345678-1234-4321-8765-123456789abc',revision:saved.revision,state:'pending',note:null});
      else assert.equal(request.method(),'POST');
      return route.fulfill({json:state.moderation.get(saved.id)??{id:null,revision:null,state:'not_submitted',note:null}});
     }
     if(url.pathname==='/api/account/checkout-cancellation'){
      const saved=collection().get(chosen[kind].id);
      const checkout=saved?.activeCheckout??state.cancelledOrder;
      assert.ok(checkout);
      assert.deepEqual(body,{expectedOwnerId:state.active,paymentId:checkout.paymentId,targetType:kind});
      state.cancellations.push(request.method());
      if(request.method()==='PUT'){
       assert.equal(saved.activeCheckout.status,'created');
       state.cancelledOrder=saved.activeCheckout;
       const {activeCheckout,...draft}=saved;assert.equal(activeCheckout.paymentId,body.paymentId);
       collection().set(saved.id,draft);
       if(state.loseCancellation)return route.abort('connectionreset');
      }else assert.equal(request.method(),'POST');
      return route.fulfill({json:{paymentId:body.paymentId,targetType:kind,state:'cancelled'}});
     }
     if(url.pathname!=='/api/account/work-publications')return route.fulfill({status:404,json:{error:{code:'NOT_FOUND'}}});
     state.workCalls.push({method:request.method(),body});state.sequence.push('work:'+body.action);assert.equal(body.kind,kind);
     const keys={list:['action','after','expectedOwnerId','kind'],read:['action','expectedOwnerId','kind','publicationId'],intent:['action','creationKey','expectedOwnerId','kind'],
      create:['action','creationKey','expectedOwnerId','form','kind'],update:['action','expectedOwnerId','expectedRevision','form','kind','publicationId']}[body.action];
     assert.ok(keys,'only explicit read/write actions are accepted');assert.deepEqual(Object.keys(body).sort(),keys.sort());
     assert.equal(request.method(),['create','update'].includes(body.action)?'PUT':'POST');
     if(body.action==='list')return route.fulfill({json:{items:[...collection().values()].map(row=>({id:row.id,kind:row.kind,revision:row.revision,status:row.status,paid:row.paid,updatedAt:row.updatedAt,title:row.form.title})),nextCursor:null}});
     if(body.action==='intent')return route.fulfill({json:collection().get(state.intents.get(state.active+':'+kind+':'+body.creationKey))??null});
     if(body.action==='read'){
      const saved=collection().get(body.publicationId);
      if(saved?.activeCheckout)assert.equal(request.headers()['x-blizhniy-active-checkout'],'1');
      return route.fulfill(saved?{json:saved}:{status:404,json:{error:{code:'PUBLICATION_NOT_FOUND'}}});
     }
     const form=parseWorkPublicationForm(kind,body.form);
     const photos=form.photoIds.map(id=>{const media=state.media.get(id);assert.equal(media?.owner,state.active,'all attached photos belong to the current owner');return media.photo;});
     let saved;
     if(body.action==='create'){
      assert.match(body.creationKey,/^[a-f0-9-]{36}$/);assert.equal(collection().size,0,'lost acknowledgement must not cause a second create');
      saved={id:chosen[kind].id,kind,revision:'9007199254740993',status:'draft',paid:false,form,photos,createdAt:stamp,updatedAt:stamp,publishedAt:null,expiresAt:null};
      collection().set(saved.id,saved);state.intents.set(state.active+':'+kind+':'+body.creationKey,saved.id);
      if(state.loseCreate){state.loseCreate=false;return route.abort('connectionreset');}
     }else{
      const before=collection().get(body.publicationId);assert.ok(before);if(body.expectedRevision!==before.revision)return route.fulfill({status:409,json:{error:{code:'PUBLICATION_CHANGED'}}});
      saved={...before,revision:String(BigInt(before.revision)+1n),form,photos};collection().set(saved.id,saved);
     }
     return route.fulfill({json:saved});
    });
    try{await scenario({page,state,collection});assert.deepEqual(state.foreign,[]);assert.deepEqual(state.legacy,[]);assert.deepEqual(state.errors,[]);}
    finally{state.sessionGate?.resolve();await context.close();}
   });
  }
  for(const kind of ['vacancy','workRequest']){
   await run(kind+' incomplete form stays private, complete form saves once before moderation',kind,async({page,state})=>{
    await page.goto(origin+chosen[kind].path);
    if(kind==='vacancy'){
     await page.getByRole('button',{name:/Частное лицо/}).click();await page.getByRole('button',{name:'Продолжить',exact:true}).click();
     assert.equal(await employerField(page,'organization').inputValue(),'');
     await page.locator('input[name="organization"]').fill('Синтетический');
    }
    await page.locator('input[name="title"]').fill('Незавершённый рабочий черновик');
    await page.locator('input[name="profession"][data-reference-state="empty"]').waitFor();
    assert.equal(await page.getByRole('button',{name:'Сохранить черновик',exact:true}).count(),0);
    await page.getByRole('button',{name:'На модерацию',exact:true}).click();
    assert.equal(state.workCalls.filter(row=>row.method==='PUT').length,0);
    await page.locator('input[name="profession"]').fill('Сантехник');
    await page.getByRole('option',{name:/Сантехник/}).click();
    await page.locator('input[name="phone"]').fill('+79990000000');
    await page.locator('textarea[name="description"]').fill('Работы на строительной площадке.');
    for(const checkbox of await page.locator('form input[type="checkbox"]').all())await checkbox.check();
    state.loseCreate=true;
    const created=page.waitForRequest(request=>new URL(request.url()).pathname==='/api/account/work-publications'&&request.method()==='PUT'&&request.postDataJSON()?.action==='create',{timeout:3000}).catch(()=>null);
    await page.getByRole('button',{name:'На модерацию',exact:true}).click();
    assert.ok(await created,'the first valid submission must create one work publication');
    await page.getByRole('button',{name:'Проверить сохранённую форму',exact:true}).waitFor();
    assert.equal(state.workCalls.filter(row=>row.body.action==='create').length,1);assert.equal(state.uploads.length,0);
    assert.equal(state.moderationCalls.filter(row=>row.method==='PUT').length,0,'saving a draft does not submit or pay for it');
   });
   await run(kind+' complete form survives focus, recovers lost create acknowledgement by intent and edits through cabinet CAS',kind,async({page,state,collection})=>{
    const response=await page.goto(origin+chosen[kind].path,{waitUntil:'domcontentloaded'});assert.equal(response.status(),200,output);
    await fillWorkForm(page,kind,pixels);
    if(kind==='vacancy'){
     const district=page.locator('input[name="district"]');
     await district.fill('Северо-Западный!%;?*');
     assert.equal(await district.inputValue(),'Северо-Западный');
     assert.equal(await district.getAttribute('maxlength'),'160');
     assert.equal(await district.evaluate(field=>field.checkValidity()),true);
    }
    const descriptionField=page.locator('textarea[name="description"]');
    const originalDescription=await descriptionField.inputValue();
    await descriptionField.fill('\u3164'.repeat(24));
    assert.equal(await descriptionField.evaluate(field=>field.validationMessage),'Добавьте текст описания.');
    await descriptionField.fill(originalDescription);
    assert.equal(await descriptionField.evaluate(field=>field.checkValidity()),true);
    const focused=page.waitForResponse(response=>new URL(response.url()).pathname==='/api/account/session');
    await recheckAfterPublicationInterval(page);
    assert.equal((await focused).status(),200);
    assert.equal(await page.locator('input[name="title"]').inputValue(),chosen[kind].title);
    const gate=deferred();state.sessionGate=gate;
    const read=page.waitForRequest(request=>new URL(request.url()).pathname==='/api/account/session');
    await page.evaluate(()=>window.dispatchEvent(new Event('blizhniy-account-changed')));await read;await render(page);
    assert.equal(await page.locator('input[name="title"]').isVisible(),false,'unknown identity temporarily hides the private form');
    gate.resolve();state.sessionGate=null;await page.locator('input[name="title"]').waitFor();
    assert.equal(await page.locator('input[name="title"]').inputValue(),chosen[kind].title);
    assert.equal(await page.locator('input[name="profession"]').inputValue(),'Сантехник');
    assert.equal(await page.locator('input[name="photos"]').evaluate(input=>input.files.length),1);
    await page.locator('input[name="profession"][data-reference-state="selected"]').waitFor();
    state.loseCreate=true;await page.getByRole('button',{name:'На модерацию',exact:true}).click();
    await page.getByRole('button',{name:'Проверить сохранённую форму',exact:true}).waitFor();
    assert.equal(state.workCalls.filter(row=>row.method==='PUT').length,1);assert.equal(state.uploads.length,1);
    assert.ok(state.sequence.indexOf('upload')<state.sequence.indexOf('work:create'),'photos are uploaded before creating the publication');
    const create=state.workCalls.find(row=>row.body.action==='create').body;
    if(kind==='vacancy')assert.equal(create.form.district,'Северо-Западный');
    assert.equal(create.form.professionName,'Сантехник');assert.equal(create.form.cityName,'Краснодар');
    assert.equal(create.form.professionId,profession.id);
    assert.equal(create.form.photoIds.length,1);assert.equal(create.form.messengerUrl,null);
    assert.equal(create.form[kind==='vacancy'?'salary':'budget'],kind==='vacancy'?'12000.00':'15000.00');
    if(kind==='vacancy')assert.equal(create.form.employerType,'person');
    await checkLayout(page,'form');
    await page.getByRole('button',{name:'Проверить сохранённую форму',exact:true}).click();await page.waitForURL(origin+chosen[kind].cabinet);
    await page.getByRole('button',{name:chosen[kind].title,exact:true}).waitFor();
    assert.equal(state.workCalls.filter(row=>row.method==='PUT').length,1);assert.equal(state.workCalls.filter(row=>row.body.action==='intent').length,1);
    assert.equal(state.uploads.length,1);assert.ok(state.workCalls.some(row=>row.body.action==='list'));
    const original=collection().get(chosen[kind].id);
    const privateLocation={showExactAddress:false,address:'Стендовый адрес',latitude:45.1,longitude:38.9};
    collection().set(original.id,{...original,form:{...original.form,...privateLocation}});
    await page.getByRole('button',{name:chosen[kind].title,exact:true}).click();
    await page.locator('input[name="title"]').waitFor();assert.equal(await page.locator('input[name="title"]').inputValue(),chosen[kind].title);
    if(kind==='vacancy')assert.equal(await page.locator('input[name="district"]').inputValue(),'Северо-Западный');
    assert.equal(await page.locator('input[name="locationMode"]').inputValue(),'city');
    assert.equal(await page.locator('input[name="address"]').inputValue(),'');
    assert.equal(await page.locator('input[name="privateAddress"]').getAttribute('type'),'hidden');
    assert.equal(await page.locator('input[name="privateAddress"]').inputValue(),privateLocation.address);
    const nextTitle=chosen[kind].title+' исправлена';await page.locator('input[name="title"]').fill(nextTitle);
    await page.locator('[name=workLegalAccepted]').check();
    const updated=page.waitForResponse(response=>new URL(response.url()).pathname==='/api/account/work-publications'&&response.request().postDataJSON()?.action==='update')
     .then(async response=>{await page.waitForURL(origin+chosen[kind].cabinet);return response;});
    await page.getByRole('button',{name:'На модерацию',exact:true}).click();assert.equal((await updated).status(),200);await page.getByRole('button',{name:nextTitle,exact:true}).waitFor();
    assert.equal(state.workCalls.find(row=>row.body.action==='update').body.expectedRevision,'9007199254740993');
    assert.equal(collection().get(chosen[kind].id).revision,'9007199254740994');assert.equal(collection().get(chosen[kind].id).form.title,nextTitle);
    for(const [field,value] of Object.entries(privateLocation))assert.equal(collection().get(original.id).form[field],value,field);
    await page.reload();await page.getByRole('button',{name:nextTitle,exact:true}).click();await page.locator('input[name="title"]').waitFor();
    assert.equal(await page.locator('input[name="title"]').inputValue(),nextTitle);await checkLayout(page,'form');
    await page.getByText('На модерации',{exact:true}).waitFor();
    assert.equal(state.moderationCalls.filter(row=>row.method==='PUT').length,2);
    assert.deepEqual(state.moderationCalls.filter(row=>row.method==='PUT').map(row=>row.body.expectedRevision),['9007199254740993','9007199254740994']);
    assert.deepEqual(state.moderationCalls.filter(row=>row.method==='PUT').at(-1).body,{expectedOwnerId:owner,kind,publicationId:chosen[kind].id,expectedRevision:'9007199254740994'});
    assert.equal(state.workCalls.filter(row=>row.method==='PUT').length,2,'moderation is not another publication save');
    assert.equal(await page.getByRole('button',{name:'К оплате',exact:true}).count(),0,'work publication follows moderation before payment');
    await page.goto(origin+(kind==='vacancy'?'/rabota/vakansii/':'/rabota/zakazy/')+chosen[kind].id+'/edit');
    await page.locator('input[name="title"]').waitFor();assert.equal(await page.locator('input[name="title"]').inputValue(),nextTitle,'the canonical edit URL also reads the cookie-owned Russian record');
    assert.equal(state.workCalls.filter(row=>row.method==='PUT').length,2);
   });
   await run(kind+' opens the original checkout before save and recovers a lost cancellation before editing',kind,async({page,state,collection})=>{
    const {id,title}=chosen[kind],paymentId='62345678-1234-4321-8765-123456789abc';
    const draft={id,kind,revision:'1',status:'draft',paid:false,form:parseWorkPublicationForm(kind,{title}),photos:[],
     createdAt:stamp,updatedAt:stamp,publishedAt:null,expiresAt:null};
    const url=origin+(kind==='vacancy'?'/rabota/vakansii/':'/rabota/zakazy/')+id+'/edit';
    collection().set(id,{...draft,activeCheckout:{paymentId,status:'pending'}});
    await page.goto(url);
    let order=page.getByRole('region',{name:'Исходный заказ'});
    await order.waitFor();
    assert.equal(await order.getByRole('link',{name:'Продолжить',exact:true}).getAttribute('href'),`/oplata/${paymentId}?type=${kind}`);
    assert.equal(await order.getByRole('button',{name:'Отменить подготовку и редактировать',exact:true}).count(),0);
    collection().set(id,{...draft,activeCheckout:{paymentId,status:'created'}});
    state.loseCancellation=true;
    await page.reload();
    order=page.getByRole('region',{name:'Исходный заказ'});
    await order.getByRole('button',{name:'Отменить подготовку и редактировать',exact:true}).click();
    await order.getByRole('button',{name:'Проверить отмену',exact:true}).click();
    await page.locator('input[name="title"]').waitFor();
    assert.equal(await page.locator('input[name="title"]').inputValue(),title);
    assert.deepEqual(state.cancellations,['PUT','POST']);
    assert.deepEqual(collection().get(id),draft);
    assert.equal(state.workCalls.filter(row=>row.method==='PUT').length,0);
   });
   await run(kind+' withdraws the exact address while an order locks editing and reads the receipt after reload',kind,async({page,state,collection})=>{
    const {id,title}=chosen[kind],paymentId='62345678-1234-4321-8765-123456789abc';
    const current={id,kind,revision:'1',status:'draft',paid:false,
     form:parseWorkPublicationForm(kind,{title,address:'Стендовый адрес',latitude:45.1,longitude:38.9,showExactAddress:true}),photos:[],
     createdAt:stamp,updatedAt:stamp,publishedAt:null,expiresAt:null,activeCheckout:{paymentId,status:'pending'}};
    collection().set(id,current);
    state.locationEnabled=true;
    await page.goto(origin+(kind==='vacancy'?'/rabota/vakansii/':'/rabota/zakazy/')+id+'/edit');
    await page.getByRole('region',{name:'Исходный заказ'}).waitFor();
    const hide=page.getByRole('button',{name:'Скрыть точный адрес',exact:true});
    await hide.click();
    assert.equal(state.locationWrites,undefined,'opening the confirmation never writes');
    await page.getByRole('button',{name:'Оставить как есть',exact:true}).click();
    await hide.click();
    await page.getByRole('button',{name:'Подтвердить скрытие',exact:true}).click();
    await page.getByText('Точный адрес скрыт.',{exact:true}).waitFor();
    assert.equal(state.locationWrites,1);
    assert.deepEqual(collection().get(id),current);
    await page.reload();
    await page.getByRole('region',{name:'Исходный заказ'}).waitFor();
    await page.getByText('Точный адрес скрыт.',{exact:true}).waitFor();
    assert.equal(await hide.count(),0);
    assert.equal(state.locationWrites,1);
    if(kind==='vacancy'){
     const linkConsent=page.getByRole('region',{name:'Согласие на публикацию ссылки'});
     await linkConsent.getByRole('button',{name:'Открыть согласие на публикацию ссылки'}).click();
     await linkConsent.getByText('https://example.invalid/work-fixture',{exact:true}).waitFor();
     assert.equal(await linkConsent.getByRole('link').count(),0);
     await linkConsent.getByRole('textbox',{name:'Фамилия, имя, отчество (при наличии)'}).fill('Стендовый Пользователь');
     const confirmLink=linkConsent.getByRole('button',{name:'Подтвердить согласие',exact:true});
     assert.equal(await confirmLink.isDisabled(),true);
     await linkConsent.getByLabel('Условия и запреты').selectOption('none');
     await linkConsent.getByRole('checkbox',{name:'Разрешаю публиковать указанную ссылку.'}).check();
     await confirmLink.click();
     await linkConsent.getByText(/Согласие на публикацию ссылки действует до/).waitFor();
     await linkConsent.getByRole('button',{name:'Отозвать согласие'}).click();
     await linkConsent.getByRole('button',{name:'Подтвердить отзыв'}).click();
     await linkConsent.getByText('Ссылка скрыта.',{exact:true}).waitFor();
    }
    await page.getByRole('button',{name:'Скрыть всю публикацию',exact:true}).click();
    await page.getByRole('button',{name:'Подтвердить скрытие публикации',exact:true}).click();
    await page.getByText('Публикация скрыта.',{exact:true}).waitFor();
    await page.reload();
    await page.getByText('Публикация скрыта.',{exact:true}).waitFor();
    assert.deepEqual(collection().get(id),current);
   });
   await run(kind+' owner switch removes a private unsaved form and its selected file without writing it under another account',kind,async({page,state})=>{
    await page.goto(origin+chosen[kind].path);await fillWorkForm(page,kind,pixels);
    await page.locator('input[name="title"]').fill('Буфер первого владельца');
    state.active=other;
    const checked=page.waitForResponse(response=>new URL(response.url()).pathname==='/api/account/session');
    await recheckAfterPublicationInterval(page);await checked;await render(page);
    if(kind==='vacancy'){
     await page.getByRole('button',{name:/Частное лицо/}).click();await page.getByRole('button',{name:'Продолжить',exact:true}).click();
    }
    await page.locator('input[name="title"]').waitFor();
    assert.equal(await page.locator('input[name="title"]').inputValue(),'');assert.equal(await page.locator('input[name="photos"]').evaluate(input=>input.files.length),0);
    assert.equal(state.workCalls.filter(row=>row.method==='PUT').length,0);assert.equal(state.uploads.length,0);
    assert.equal((await page.locator('main').textContent()).includes('Буфер первого владельца'),false);
   });
  }
  await run('a new vacancy uses saved employer requisites and retains its own snapshot after the profile changes','vacancy',async({page,state,collection})=>{
   state.profiles.set(owner,{...createDefaultCabinetProfile({name:'Анна Тестовая',email:'first@example.invalid'}),phone:'+79990001234'});
   const saveOrganization=async(name,inn,ogrn,site)=>{
    await page.goto(origin+'/cabinet/organization');
    await page.getByLabel('Название организации или ИП',{exact:true}).fill(name);
    await page.getByLabel('ИНН',{exact:true}).fill(inn);
    await page.getByLabel('ОГРН / ОГРНИП',{exact:true}).fill(ogrn);
    await page.getByLabel('Сайт или профиль',{exact:true}).fill(site);
    await page.getByRole('button',{name:'Сохранить профиль организации',exact:true}).click();
    await page.getByText('Профиль организации сохранен.',{exact:true}).waitFor();
   };
   await saveOrganization('Синтетическая мастерская','1000000002','1000000000000','https://first.example.invalid');
   await page.goto(origin+chosen.vacancy.path);
   await selectEmployer(page,/^Организация/);
   await page.waitForFunction(()=>document.querySelector('input[name="organization"]')?.value==='Синтетическая мастерская');
   assert.equal(await employerField(page,'inn').inputValue(),'1000000002');
   assert.equal(await employerField(page,'ogrn').inputValue(),'1000000000000');
   assert.equal(await employerField(page,'contactPerson').inputValue(),'Анна Тестовая');
   assert.equal(await employerField(page,'emailOrMessenger').inputValue(),'first@example.invalid');
   assert.equal((await employerField(page,'phone').inputValue()).replace(/\D/g,''),'79990001234');
   assert.equal(await employerField(page,'website').inputValue(),'https://first.example.invalid');
   await employerField(page,'title').fill(chosen.vacancy.title);
   await page.locator('input[name="profession"][data-reference-state="empty"]').waitFor();
   await page.locator('input[name="profession"]').fill('Сантехник');
   await page.getByRole('option',{name:/Сантехник/}).click();
   await page.locator('textarea[name="description"]').fill('Требуется сотрудник для проверки оборудования.');
   for(const name of ['workLegalAccepted','placementRightConfirmed'])await page.locator('input[name='+name+']').check();
   state.loseCreate=true;
   await page.getByRole('button',{name:'На модерацию',exact:true}).click();
   await page.getByRole('button',{name:'Проверить сохранённую форму',exact:true}).click();
   await page.waitForURL(origin+chosen.vacancy.cabinet);
   const saved=collection().get(chosen.vacancy.id);
   assert.equal(saved.form.organization,'Синтетическая мастерская');
   assert.equal(saved.form.inn,'1000000002');
   assert.equal(saved.form.ogrn,'1000000000000');
   assert.equal(saved.form.email,'first@example.invalid');
   assert.equal(state.workCalls.filter(row=>row.body.action==='create').length,1);
   assert.equal(state.workCalls.filter(row=>row.body.action==='intent').length,1);
   await saveOrganization('Обновлённая мастерская','2000000004','2000000000009','https://updated.example.invalid');
   await page.goto(origin+chosen.vacancy.cabinet);
   assert.equal(state.moderationCalls.filter(call=>call.method==='PUT').length,1);
   await page.getByRole('button',{name:chosen.vacancy.title,exact:true}).click();
   await page.locator('input[name="title"]').waitFor();
   assert.equal(await employerField(page,'organization').inputValue(),'Синтетическая мастерская');
   assert.equal(await employerField(page,'website').inputValue(),'https://first.example.invalid');
   assert.deepEqual(collection().get(saved.id),saved);
   await page.goto(origin+chosen.vacancy.path);
   await selectEmployer(page,/^Организация/);
   await page.waitForFunction(()=>document.querySelector('input[name="organization"]')?.value==='Обновлённая мастерская');
   assert.equal(await employerField(page,'inn').inputValue(),'2000000004');
  });
  await run('late profile data fills only untouched employer fields for the selected employer type','vacancy',async({page,state})=>{
   const gate=deferred();
   state.profiles.set(owner,{...createDefaultCabinetProfile({name:'Анна Тестовая',email:'first@example.invalid'}),
    organizationName:'Тестовый предприниматель',organizationInn:'100000000074',organizationOgrn:'100000000000000',organizationWebsite:'https://ip.example.invalid'});
   state.profileGates.set(owner,gate);
   try{
    await page.goto(origin+chosen.vacancy.path);
    await selectEmployer(page,/^ИП/);
    await employerField(page,'organization').fill('Имя введено вручную');
    await employerField(page,'emailOrMessenger').fill('temporary@example.invalid');
    await employerField(page,'emailOrMessenger').fill('');
    gate.resolve();
    await page.waitForFunction(()=>document.querySelector('input[name="inn"]')?.value==='100000000074');
    assert.equal(await employerField(page,'organization').inputValue(),'Имя введено вручную');
    assert.equal(await employerField(page,'ogrnip').inputValue(),'100000000000000');
    assert.equal(await employerField(page,'website').inputValue(),'https://ip.example.invalid');
    assert.equal(await employerField(page,'emailOrMessenger').inputValue(),'');
    assert.equal(await employerField(page,'phone').inputValue(),'');
    await page.getByRole('button',{name:'Изменить',exact:true}).click();
    await selectEmployer(page,/^Организация/);
    assert.equal(await employerField(page,'inn').inputValue(),'');
    assert.equal(await employerField(page,'ogrn').inputValue(),'');
    assert.equal(await employerField(page,'organization').inputValue(),'');
    await page.getByRole('button',{name:'Изменить',exact:true}).click();
    await selectEmployer(page,/^Частное лицо/);
    assert.equal(await employerField(page,'organization').inputValue(),'Анна Тестовая');
    assert.equal(await employerField(page,'inn').count(),0);
   }finally{gate.resolve();}
  });
  await run('a delayed profile from another owner cannot fill the new vacancy','vacancy',async({page,state})=>{
   const gate=deferred();
   const profile=(name,email,organizationName)=>({...createDefaultCabinetProfile({name,email}),organizationName});
   state.profiles.set(owner,profile('Первый Владелец','first@example.invalid','Данные первого владельца'));
   state.profiles.set(other,profile('Второй Владелец','second@example.invalid','Данные второго владельца'));
   state.profileGates.set(owner,gate);
   try{
    const firstRead=page.waitForRequest(request=>new URL(request.url()).pathname==='/api/account/profile');
    await page.goto(origin+chosen.vacancy.path);
    await firstRead;
    await selectEmployer(page,/^Организация/);
    await employerField(page,'organization').fill('Первый частный черновик');
    state.active=other;
    const rechecked=page.waitForResponse(response=>new URL(response.url()).pathname==='/api/account/session');
    await recheckAfterPublicationInterval(page);
    await rechecked;
    await selectEmployer(page,/^Организация/);
    await page.waitForFunction(()=>document.querySelector('input[name="organization"]')?.value==='Данные второго владельца');
    gate.resolve();await render(page);
    assert.equal(await employerField(page,'organization').inputValue(),'Данные второго владельца');
    assert.equal((await page.locator('main').textContent()).includes('Первый частный черновик'),false);
    assert.deepEqual(state.profileReads,[owner,other]);
    assert.equal(state.workCalls.length,0);
   }finally{gate.resolve();}
  });
  await run('the premoderation vacancy form keeps keyboard focus in its active step','vacancy',async({page})=>{
   await page.goto(origin+chosen.vacancy.path);
   const typeHeading=page.getByRole('heading',{name:'Кто размещает вакансию?',exact:true});
   await typeHeading.waitFor();
   assert.equal(await typeHeading.evaluate(heading=>heading===document.activeElement),false);
   await page.getByRole('button',{name:/^Частное лицо/}).press('Enter');
   await page.getByRole('button',{name:'Продолжить',exact:true}).press('Enter');
   const detailsHeading=page.getByRole('heading',{name:'Данные работодателя',exact:true});
   await detailsHeading.waitFor();
   await render(page);
   assert.equal(await detailsHeading.evaluate(heading=>heading===document.activeElement),true);
   await page.getByRole('button',{name:'Изменить',exact:true}).press('Enter');
   await typeHeading.waitFor();
   await render(page);
   assert.equal(await typeHeading.evaluate(heading=>heading===document.activeElement),true);
  });
  process.kill(-app.pid,'SIGTERM');await once(app,'exit');
  app=launch('postmoderation');
  app.stdout.resume();app.stderr.resume();
  const postmoderationDeadline=Date.now()+20000;
  for(;;){
   assert.equal(app.exitCode,null,'owned postmoderation process is running');
   const response=await fetch(origin+'/api/health',{signal:AbortSignal.timeout(1000)}).catch(()=>null);
   if(response?.ok)break;
   assert.ok(Date.now()<postmoderationDeadline,'owned postmoderation app starts');
   await new Promise(resolve=>setTimeout(resolve,100));
  }
  await run('the stepped vacancy form prefills its employer and keeps manual edits when returning to that step','vacancy',async({page,state})=>{
   const profile=createDefaultCabinetProfile({name:'Анна Тестовая',email:'first@example.invalid'});
   const registration='100000000000',ogrn=registration+String(BigInt(registration)%11n%10n);
   state.profiles.set(owner,{...profile,organizationName:'Синтетическая мастерская',organizationInn:'1000000002',organizationOgrn:ogrn,
    organizationWebsite:'https://first.example.invalid',phone:'+79990001234'});
   await page.goto(origin+chosen.vacancy.path);
   assert.equal(await page.locator('meta[name="blizhniy-listing-workflow"]').getAttribute('content'),'postmoderation');
   const employer=page.getByRole('region',{name:'Данные работодателя',exact:true});
   await employer.getByRole('button',{name:/^Организация/}).click();
   await page.waitForFunction(()=>document.querySelector('input[name="organization"]:not(:disabled)')?.value==='Синтетическая мастерская');
   const field=name=>employer.locator(`input[name="${name}"]:visible`);
   assert.equal(await field('inn').inputValue(),'1000000002');
   assert.equal(await field('ogrn').inputValue(),ogrn);
   assert.equal(await field('website').inputValue(),'https://first.example.invalid');
   await field('organization').fill('Название для этой вакансии');
   await employer.getByRole('button',{name:'Продолжить к вакансии',exact:true}).click();
   await employerField(page,'title').waitFor();
   const vacancyHeading=page.getByRole('heading',{name:'Организация · Вакансия',exact:true});
   await render(page);
   assert.equal(await vacancyHeading.evaluate(heading=>heading===document.activeElement),true);
   await page.keyboard.press('Tab');
   assert.equal(await page.getByRole('button',{name:'Изменить работодателя',exact:true})
    .evaluate(button=>button===document.activeElement),true);
   await page.getByRole('button',{name:'Изменить работодателя',exact:true}).click();
   const employerHeading=employer.getByRole('heading',{name:'Кто размещает вакансию?',exact:true});
   await render(page);
   assert.equal(await employerHeading.evaluate(heading=>heading===document.activeElement),true);
   assert.equal(await field('organization').inputValue(),'Название для этой вакансии');
   assert.equal(state.workCalls.length,0);
  });
 }finally{
  await browser?.close();if(app&&app.exitCode===null){process.kill(-app.pid,'SIGTERM');await once(app,'exit');}await rm(directory,{recursive:true});
 }
});
