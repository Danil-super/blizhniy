// Real built page, isolated Chromium, synthetic same-origin transports only. Never merchant I/O.
import {parseWorkPublicationForm} from '../src/lib/work-publication-contract.ts';
import assert from 'node:assert/strict';import {test} from 'node:test';import {spawn} from 'node:child_process';
import {once} from 'node:events';import {createServer} from 'node:net';import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';import {join} from 'node:path';import {rootCertificates} from 'node:tls';import {randomBytes} from 'node:crypto';import {chromium} from 'playwright';
import sharp from 'sharp';
import {parseListingFormDraft} from '../src/lib/listing-form-contract.ts';
import {createDefaultCabinetProfile} from '../src/lib/cabinet-profile.ts';

const image=id=>({id,mimeType:'image/webp',width:400,height:300,size:100});
async function png(name,background){
 const buffer=await sharp({create:{width:400,height:300,channels:3,background}}).png().toBuffer();
 return {name,mimeType:'image/png',buffer};
}

test('photo correction before checkout',{timeout:90000},async t=>{
 const directory=await mkdtemp(join(tmpdir(),'blizhniy-photo-retry-'));let app,browser;
 try{
  const key=join(directory,'key'),ca=join(directory,'ca');await writeFile(key,randomBytes(32),{mode:0o600});await writeFile(ca,rootCertificates[0],{mode:0o600});
  const probe=createServer();probe.listen(0,'127.0.0.1');await once(probe,'listening');const port=probe.address().port;await new Promise(resolve=>probe.close(resolve));
  const origin=`http://127.0.0.1:${port}`,owner='12345678-1234-4321-8765-123456789abc',paymentId='32345678-1234-4321-8765-123456789abc',id='22345678-1234-4321-8765-123456789abc';
  const env={PATH:process.env.PATH,LANG:'C.UTF-8',NODE_ENV:'production',__NEXT_PROCESSED_ENV:'true',NEXT_TELEMETRY_DISABLED:'1',BLIZHNIY_AUTH_MODE:'postgres',
   BLIZHNIY_LISTING_CHECKOUT:'prepare-only',BLIZHNIY_PAYMENT_MODE:'test',BLIZHNIY_PAYMENT_SHOP_ID:'fixture',BLIZHNIY_PAYMENT_RECEIPT_VAT:'none',
   BLIZHNIY_AUTH_ORIGIN:'https://xn----9sbphbgks4a4a.xn--p1ai',BLIZHNIY_LISTING_WORKFLOW:'postmoderation',BLIZHNIY_LISTING_PAYMENT:'account-publication-test',BLIZHNIY_DB_HOST:'17e86f80f26733d39ef4b84d.twc1.net',BLIZHNIY_DB_PORT:'5432',BLIZHNIY_DB_NAME:'blizhniy_prod',BLIZHNIY_DB_USER:'blizhniy_runtime',
   BLIZHNIY_DB_PASSWORD:'synthetic-ui-db-password',BLIZHNIY_DB_SSL_MODE:'verify-full',BLIZHNIY_DB_CA_FILE:ca,BLIZHNIY_AUTH_MAIL_KEY_FILE:key,BLIZHNIY_AUTH_RATE_SECRET:'synthetic-ui-only-rate-secret-not-used-by-api',
   BLIZHNIY_MAIL_MODE:'timeweb',BLIZHNIY_SMTP_USER:'notifications@ближний-ру.рф',BLIZHNIY_SMTP_PASSWORD:'synthetic-ui-smtp-password',TURNSTILE_SECRET_KEY:'synthetic-ui-captcha-secret',NEXT_PUBLIC_TURNSTILE_SITE_KEY:''};
  let output='';app=spawn(process.execPath,['--experimental-strip-types','--require','./tests/listing-form-browser-pg.cjs','node_modules/next/dist/bin/next','start','-H','127.0.0.1','-p',String(port)],{env,detached:true,stdio:['ignore','pipe','pipe']});
  for(const stream of [app.stdout,app.stderr])stream.on('data',chunk=>{output=(output+chunk).slice(-12000);});
  const deadline=Date.now()+20000;for(;;){assert.equal(app.exitCode,null,output);try{if((await fetch(origin+'/api/health',{signal:AbortSignal.timeout(1000)})).ok)break;}catch(error){assert.ok(error.cause?.code==='ECONNREFUSED'||error.name==='TimeoutError',String(error.cause)+' '+output);}assert.ok(Date.now()<deadline,'owned app starts');await new Promise(resolve=>setTimeout(resolve,100));}
  browser=await chromium.launch({headless:true});
  for(const kind of ['listing','workRequest'])await t.test(kind+' retries only the rejected image and creates one payment',async()=>{
   const listing=kind==='listing',context=await browser.newContext({serviceWorkers:'block'}),page=await context.newPage();
   const errors=[],uploads=[],checkout=[],stamp='2026-11-17T12:00:00.123456Z';
   let creates=0,writes=0,saved=null,rejected=false;
   page.setDefaultTimeout(7500);
   page.on('pageerror',error=>errors.push(error.message));
   try{
    await context.route('**/*',async route=>{
     const request=route.request(),url=new URL(request.url()),path=url.pathname;
     if(url.origin!==origin){errors.push(url.host);return route.abort();}
     if(path==='/oplata/'+paymentId)return route.fulfill({contentType:'text/html',body:'<p>Local checkout</p>'});
     if(path==='/api/reference/professions')return route.fulfill({json:{items:[{id:'42345678-1234-4321-8765-123456789abc',slug:'santehnik',name:'Сантехник',parent:'Ремонт',active:true}]}});
     if(!path.startsWith('/api/account/'))return route.continue();
     assert.equal(request.headers().authorization,undefined);
     if(path==='/api/account/session')return route.fulfill({headers:{'X-Blizhniy-Work-Publication-Test':'1'},json:{user:{id:owner,email:'fixture@example.invalid',role:'user',isBlocked:false}}});
     if(path==='/api/account/profile')return route.fulfill({json:{exists:false,profile:createDefaultCabinetProfile({name:'Проверка фотографий',email:'fixture@example.invalid'}),revision:null}});
     if(path==='/api/account/media'){
      assert.equal(request.method(),'POST');
      uploads.push(request.headers()['x-blizhniy-intent']);
      if(uploads.length===2)return route.fulfill({status:422,json:{error:{code:'INVALID_INPUT'}}});
      return route.fulfill({json:image(uploads.at(-1))});
     }
     const body=request.postDataJSON();
     assert.equal(body.expectedOwnerId,owner);
     if(listing&&path==='/api/account/listing-drafts/collection'){
      if(request.method()==='POST')return route.fulfill({json:{items:[],nextCursor:null}});
      assert.equal(request.method(),'PUT');
      creates++;
      saved={id,revision:'1',form:parseListingFormDraft({kind:'prodam'}),photos:[]};
      return route.fulfill({json:{id,revision:'1',draft:{kind:'prodam',title:'',description:'',price:null,categoryId:null,cityId:null}}});
     }
     if(listing&&path==='/api/account/listing-form'){
      if(request.method()==='POST')return route.fulfill({json:saved});
      assert.equal(request.method(),'PUT');
      assert.equal(body.listingId,id);
      assert.equal(body.expectedRevision,saved.revision);
      writes++;
      saved={id,revision:'2',form:parseListingFormDraft(body.form),photos:body.form.photoIds.map(image)};
      return route.fulfill({json:saved});
     }
     if(!listing&&path==='/api/account/work-publications'){
      assert.equal(request.method(),'PUT');
      assert.equal(body.action,'create');
      assert.equal(body.kind,kind);
      if(!rejected){
       rejected=true;
       return route.fulfill({status:422,json:{error:{code:'INVALID_INPUT'}}});
      }
      creates++;
      const form=parseWorkPublicationForm(kind,body.form);
      saved={id,kind,revision:'1',status:'draft',paid:false,form,photos:form.photoIds.map(image),professionId:form.professionId??null,createdAt:stamp,updatedAt:stamp,publishedAt:null,expiresAt:null};
      return route.fulfill({json:saved});
     }
     if(path===(listing?'/api/account/listing-checkout':'/api/account/work-request-checkout')){
      checkout.push(request.method());
      assert.equal(body.listingId,id);
      assert.equal(body.expectedRevision,saved.revision);
      const tariff={id:listing?'listing-standard':'work-publication',name:'Размещение',amount:'199.00',currency:'RUB',durationDays:30};
      if(request.method()==='POST'){
       assert.equal(body.action,'testPreview');
       return route.fulfill({json:{listingId:id,revision:saved.revision,tariff,activePayment:null}});
      }
      assert.equal(request.method(),'PUT');
      return route.fulfill({json:{id:paymentId,creationKey:body.creationKey,targetId:id,targetRevision:saved.revision,tariffId:tariff.id,amount:tariff.amount,durationDays:tariff.durationDays,status:'created',createdAt:stamp}});
     }
     errors.push(path);return route.abort();
    });
    await page.goto(origin+(listing?'/razmestit/obyavlenie':'/rabota/zakazy/sozdat'));
    const title='Замена второго фото',file=page.locator('input[name=photos]'),submit=page.getByRole('button',{name:'К оплате',exact:true});
    await page.locator('input[name=title]').fill(title);
    if(listing){
     await page.locator('input[name=price]').fill('1200');
     const form=page.locator('form.listing-create-form'),price=form.locator('input[name="price"]');
     const chooseKind=async name=>{
      await form.locator('.listing-kind-field').getByRole('button').click();
      await page.getByRole('option',{name,exact:true}).click();
     };
     await chooseKind('Отдам даром');
     assert.equal(await price.isVisible(),false);
     assert.equal(await form.evaluate(node=>new FormData(node).get('price')),null);
     await chooseKind('Продам');
     assert.equal(await price.inputValue(),'1200');
     assert.equal(creates,0);
     await page.locator('.listing-category-field button').click();
     await page.getByRole('option',{name:'Животные',exact:true}).click();
     await page.locator('.listing-subcategory-field button').click();
     await page.getByRole('option').first().click();
     await page.locator('form.placement-form [data-city-selection]').fill('Краснодар');
     await page.getByRole('option',{name:'Краснодар, Краснодарский край',exact:true}).click();
    }else{
     await page.locator('input[name=profession]').fill('Сантехник');
     await page.getByRole('option',{name:/Сантехник/}).click();
     await page.locator('input[name=budget]').fill('1200');
    }
    await page.locator('textarea[name=description]').fill('Описание для проверки загрузки фотографий.');
    await page.locator('input[name=phone]').fill('+79990000000');
    const consentNames=listing?['placementRightsAccepted']:['placementRightConfirmed','workLegalAccepted'];
    for(const name of consentNames)await page.locator('input[name="'+name+'"]').check();
    await page.locator('input[name=publicOfferAccepted]').check();
    await file.setInputFiles([await png('first.png','#0875d1'),await png('second.png','#087535')]);
    const remove=page.getByRole('button',{name:listing?'Удалить файл 2':'Убрать second.png',exact:true});
    await remove.waitFor();
    await submit.click();
    await page.getByRole('alert').filter({hasText:'Проверьте файл'}).waitFor();
    assert.equal(creates,listing?1:0);
    assert.equal(writes,0);
    assert.equal(uploads.length,2);
    assert.deepEqual(checkout,[]);
    if(listing){
     await page.getByRole('button',{name:'Кадр',exact:true}).first().click();
     const crop=page.getByRole('dialog',{name:'Кадр для карточки'});
     await crop.waitFor();
     await page.keyboard.press('Escape');
     await crop.waitFor({state:'detached'});
    }
    await remove.click();
    assert.equal(await file.evaluate(input=>input.files.length),1);
    await file.setInputFiles(await png('replacement.png','#267555'));
    await page.getByRole('button',{name:listing?'Удалить файл 2':'Убрать replacement.png',exact:true}).waitFor();
    await submit.click();
    if(!listing){
     await page.getByRole('alert').filter({hasText:'Проверьте поля'}).waitFor();
     assert.equal(await page.locator('input[name=title]').isEditable(),true);
     assert.deepEqual(checkout,[]);
     await page.locator('textarea[name=description]').fill('Описание после исправления.');
     await submit.click();
    }
    await page.waitForURL(origin+'/oplata/'+paymentId+(listing?'':'?type=workRequest'));
    assert.equal(creates,1);
    assert.equal(writes,listing?1:0);
    assert.equal(uploads.length,3,'The successful photo must not be uploaded twice');
    assert.equal(new Set(uploads).size,3);
    assert.deepEqual(saved.form.photoIds,[uploads[0],uploads[2]]);
    assert.equal(saved.form.title,title);
    if(!listing)assert.equal(saved.form.description,'Описание после исправления.');
    assert.deepEqual(checkout,['POST','PUT']);
    assert.deepEqual(errors,[]);
   }finally{await context.close();}
  });
 }finally{await browser?.close();if(app&&app.exitCode===null){process.kill(-app.pid,'SIGTERM');await once(app,'exit');}await rm(directory,{recursive:true});}
});
