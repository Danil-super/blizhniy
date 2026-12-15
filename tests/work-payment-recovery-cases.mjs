import assert from 'node:assert/strict';
import {parseWorkPublicationForm} from '../src/lib/work-publication-contract.ts';
import {createDefaultCabinetProfile} from '../src/lib/cabinet-profile.ts';
import {parseServicePublicationForm} from '../src/lib/service-publication-contract.ts';

// Discard the first write responses after committing to the synthetic store.
// Read back the publication, then a different total, then the original order.
export async function checkWorkPaymentRecovery({context,origin,owner,other,id,stamp,kind}){
 const page=await context.newPage();
 page.setDefaultTimeout(7500);
 const vacancy=kind==='vacancy';
 const checkout=vacancy?'vacancy-checkout':'work-request-checkout';
 const tariff={id:vacancy?'vacancy-publication':'work-publication',name:'Размещение',amount:vacancy?'499.00':'199.00',currency:'RUB',durationDays:30};
 let publication,creationKey,prepared,reads=0;
 const calls=[],visits=[];
 try{
  await page.route(origin+'/oplata/**',async route=>{
   visits.push(route.request().url());
   await route.fulfill({contentType:'text/html',body:'<p>Local checkout</p>'});
  });
  await page.route(origin+'/api/account/work-publications',async route=>{
   const request=route.request(),body=request.postDataJSON();
   assert.equal(body.expectedOwnerId,owner);
   assert.equal(body.kind,kind);
   calls.push(body.action);
   if(body.action==='create'){
    assert.equal(request.method(),'PUT');
    creationKey=body.creationKey;
    const form=parseWorkPublicationForm(kind,body.form);
    publication={id:other,kind,revision:'1',status:'draft',paid:false,form,photos:[],
     professionId:form.professionId,createdAt:stamp,updatedAt:stamp,publishedAt:null,expiresAt:null};
    return route.abort();
   }
   assert.equal(body.action,'intent');
   assert.equal(body.creationKey,creationKey);
   return route.fulfill({json:publication});
  });
  await page.route(origin+'/api/account/'+checkout,async route=>{
   const request=route.request(),body=request.postDataJSON();
   assert.equal(body.expectedOwnerId,owner);
   calls.push(body.action??'prepare');
   if(body.action==='intent'){
    assert.equal(body.creationKey,prepared.creationKey);
    return route.fulfill({json:++reads===1?{...prepared,amount:'1.00'}:prepared});
   }
   assert.equal(body.listingId,publication.id);
   assert.equal(body.expectedRevision,publication.revision);
   if(body.action==='testPreview')return route.fulfill({json:{listingId:other,revision:'1',tariff,activePayment:null}});
   assert.equal(request.method(),'PUT');
   assert.equal(body.expectedAmount,tariff.amount);
   prepared={id,creationKey:body.creationKey,targetId:other,targetRevision:'1',tariffId:tariff.id,amount:tariff.amount,durationDays:30,status:'created',createdAt:stamp};
   return route.abort();
  });
  await page.goto(origin+(vacancy?'/rabota/vakansii/sozdat':'/rabota/zakazy/sozdat'));
  const form=page.locator('form.placement-form');
  const field=name=>form.locator('[name="'+name+'"]:visible');
  if(vacancy){
   await form.getByRole('button',{name:/Частное лицо/}).click();
   await field('organization').fill('Иван');
   await field('phone').fill('+79990000000');
   await form.getByRole('button',{name:'Продолжить к вакансии'}).click();
  }else await field('phone').fill('+79990000000');
  await field('title').fill('Нужен сварщик');
  await field('profession').fill('Свар');
  await form.getByRole('option',{name:/Сварщик/}).click();
  await field('description').fill('Требуется сварщик для ремонта ворот.');
  for(const name of ['placementRightConfirmed','workLegalAccepted','publicOfferAccepted'])await field(name).check();
  await form.getByRole('button',{name:'К оплате',exact:true}).dblclick();
  await form.getByRole('button',{name:'Проверить сохранённую форму'}).click();
  const recover=form.getByRole('button',{name:'Проверить сохранённый заказ'});
  await recover.waitFor();
  assert.deepEqual(calls,['create','intent','testPreview','prepare']);
  await recover.click();
  await form.getByRole('alert').or(page.getByText('Local checkout',{exact:true})).waitFor();
  assert.deepEqual(visits,[],'mismatched terms must not open the checkout');
  assert.equal(await recover.isEnabled(),true);
  await recover.click();
  const destination=origin+'/oplata/'+id+'?type='+kind;
  await page.waitForURL(destination);
  assert.deepEqual(visits,[destination]);
  assert.deepEqual(calls,['create','intent','testPreview','prepare','intent','intent']);
 }finally{await page.close();}
}

export async function checkSpecialistRecovery({context,origin,owner,other,id,stamp}){
 const page=await context.newPage();
 page.setDefaultTimeout(7500);
 const email='fixture@example.invalid',kind='specialist',revision='1';
 const tariff={id:'specialist-publication',name:'Анкета',amount:'199.00',currency:'RUB',durationDays:30};
 const keys=[];
 let saves=0,submissions=0,reads=0;
 try{
  const account=origin+'/api/account/';
  await page.route(account+'session',route=>route.fulfill({headers:{'X-Blizhniy-Specialist-Test':'1'},json:{user:{id:owner,email,role:'user',isBlocked:false}}}));
  await page.route(account+'profile',route=>route.fulfill({json:{exists:false,revision:null,profile:createDefaultCabinetProfile({name:'Иван',email})}}));
  await page.route(account+'service-publications',route=>{
   const body=route.request().postDataJSON();
   if(body.action==='list')return route.fulfill({json:{items:[],nextCursor:null}});
   assert.equal(body.action,'create');
   assert.equal(body.expectedOwnerId,owner);
   saves++;
   return route.fulfill({json:{id:other,kind,form:parseServicePublicationForm(kind,body.form),photos:[],revision,status:'draft',paid:false,createdAt:stamp,updatedAt:stamp,publishedAt:null,expiresAt:null}});
  });
  await page.route(account+'service-moderation',route=>{
   assert.equal(route.request().postDataJSON().publicationId,other);
   if(route.request().method()==='PUT')submissions++;
   return route.fulfill({json:{id,revision,state:'approved',note:null}});
  });
  await page.route(account+'specialist-checkout',route=>{
   const body=route.request().postDataJSON();
   assert.equal(body.expectedOwnerId,owner);
   if(body.action==='testPreview')return route.fulfill({json:{listingId:other,revision,tariff,activePayment:null}});
   if(body.action==='intent'){
    reads++;
    assert.equal(body.creationKey,keys[0]);
    return route.fulfill({json:null});
   }
   assert.equal(route.request().method(),'PUT');
   keys.push(body.creationKey);
   if(keys.length===1)return route.abort();
   return route.fulfill({json:{id,creationKey:body.creationKey,targetId:other,targetRevision:revision,tariffId:tariff.id,amount:tariff.amount,durationDays:30,status:'created',createdAt:stamp}});
  });
  await page.route(origin+'/oplata/**',route=>route.fulfill({contentType:'text/html',body:'<p>Local checkout</p>'}));
  async function fillSpecialist(){
   await page.goto(origin+'/cabinet/specialist');
   const form=page.getByRole('form',{name:'Анкета специалиста'});
   await form.getByRole('combobox',{name:'Профессия / специализация'}).fill('Свар');
   await form.getByRole('option',{name:/Сварщик/}).click();
   await form.locator('[name=price]').fill('1200');
   await form.locator('[name=description]').fill('Проверка сохранения анкеты специалиста.');
   await form.locator('[name=email]').fill(email);
   for(const field of await form.locator('input[type=checkbox]').all())await field.check();
   const pay=form.getByRole('button',{name:'К оплате',exact:true});
   return {form,pay};
  }
  const {form,pay}=await fillSpecialist();
  await pay.click();
  await form.getByRole('button',{name:'Проверить сохранённый заказ'}).click();
  await pay.click();
  await page.waitForURL(origin+'/oplata/'+id+'?type=specialist');
  assert.equal(saves,1);
  assert.equal(reads,1);
  assert.equal(keys.length,2);
  assert.equal(keys[0],keys[1]);
  assert.equal(submissions,1,'payment retry must not resubmit a confirmed specialist application');
  const changes=[],reviews=[];
  await page.route(account+'service-publications',route=>{
   const body=route.request().postDataJSON();
   if(body.action==='list')return route.fulfill({json:{items:[],nextCursor:null}});
   assert.equal(body.expectedOwnerId,owner);
   if(changes.length){
    assert.equal(body.publicationId,other);
    assert.equal(body.expectedRevision,String(changes.length));
   }
   changes.push(body.action);
   return route.fulfill({json:{id:other,kind,form:parseServicePublicationForm(kind,body.form),photos:[],revision:String(changes.length),status:'draft',paid:false,createdAt:stamp,updatedAt:stamp,publishedAt:null,expiresAt:null}});
  });
  await page.route(account+'service-moderation',route=>{
   const body=route.request().postDataJSON();
   assert.equal(body.publicationId,other);
   assert.equal(body.expectedRevision,String(changes.length));
   reviews.push(route.request().method());
   if(reviews.length===1)return route.abort();
   return route.fulfill({json:{id,revision:String(changes.length),state:'rejected',note:'Уточните описание услуг.'}});
  });
  await page.route(account+'specialist-checkout',route=>{changes.push('checkout');return route.abort();});
  const correction=await fillSpecialist();
  await correction.pay.click();
  await correction.form.getByRole('button',{name:'Проверить сохранённую форму'}).click();
  const description=correction.form.locator('[name=description]');
  await correction.form.getByRole('alert').filter({hasText:/Отправка пока не подтверждена|Уточните описание услуг/}).waitFor();
  assert.equal(await description.isEditable(),true,'a rejected profile must allow corrections');
  await description.fill('Ремонт ворот и калиток на выезде.');
  await correction.pay.click();
  await correction.form.getByRole('alert').filter({hasText:'Уточните описание услуг'}).waitFor();
  assert.equal(await description.isEditable(),true);
  assert.deepEqual(changes,['create','update']);
  assert.deepEqual(reviews,['PUT','POST','PUT']);
 }finally{await page.close();}
}

export async function checkPaidWorkEdit({context,origin,owner,other,id,stamp,kind}){
 const page=await context.newPage();
 page.setDefaultTimeout(7500);
 const vacancy=kind==='vacancy',section=vacancy?'vakansii':'zakazy';
 const initial={id,kind,revision:'1',status:'published',paid:true,photos:[],professionId:other,
  createdAt:stamp,updatedAt:stamp,publishedAt:stamp,expiresAt:'2028-01-19T12:00:00.123456Z',
  form:parseWorkPublicationForm(kind,{title:'Нужен сварщик',description:'Требуется сварщик для ремонта ворот.',
   cityName:'Краснодар',professionName:'Сварщик',professionId:other,placementRightConfirmed:true,contactPhone:'+79990000000',
   ...(vacancy?{employerType:'person',organization:'Иван'}:{budget:'1500'})})};
 const writes=[],errors=[];
 page.on('pageerror',error=>errors.push(error.message));
 try{
  await page.route(origin+'/api/account/*-checkout',route=>{errors.push('checkout on paid edit');return route.abort();});
  await page.route(origin+'/api/account/work-publications',async route=>{
   const body=route.request().postDataJSON();
   assert.equal(body.expectedOwnerId,owner);
   assert.equal(body.kind,kind);
   assert.equal(body.publicationId,id);
   if(body.action==='read')return route.fulfill({json:initial});
   assert.equal(body.action,'update');
   assert.equal(body.expectedRevision,'1');
   writes.push(body.form.title);
   return route.fulfill({json:{...initial,revision:'2',form:parseWorkPublicationForm(kind,body.form)}});
  });
  await page.goto(origin+'/rabota/'+section+'/'+id+'/edit');
  const form=page.getByRole('form',{name:'Редактирование публикации'});
  await form.waitFor();
  const next=form.getByRole('button',{name:'Продолжить к вакансии'});
  if(vacancy&&await next.isVisible())await next.click();
  const title='Нужен сварщик для ворот';
  await form.locator('input[name=title]').fill(title);
  assert.equal(await form.locator('[name=publicOfferAccepted]').count(),0);
  const consent=form.locator('[name=workLegalAccepted]'),save=form.getByRole('button',{name:'Сохранить',exact:true});
  await consent.uncheck();
  await consent.evaluate(input=>input.addEventListener('invalid',()=>{input.dataset.invalid='yes';}));
  await save.click();
  assert.deepEqual(writes,[],'paid edit requires confirmation');
  assert.equal(await consent.getAttribute('data-invalid'),'yes');
  await consent.check();
  await save.click();
  await page.waitForURL(origin+'/cabinet/'+section);
  assert.deepEqual(writes,[title]);
  assert.deepEqual(errors,[]);
 }finally{await page.close();}
}

export async function checkRejectedWork({browser,origin,owner,id,other}){
 const page=await browser.newPage();
 page.setDefaultTimeout(6500);
 const writes=[],reviews=[],errors=[],kind='workRequest',stamp='2026-10-19T12:00:00.123456Z';
 page.on('pageerror',error=>errors.push(error.message));
 try{
  await page.route('**/*',route=>{
   const request=route.request(),url=new URL(request.url()),path=url.pathname;
   if(url.origin!==origin){errors.push('external request');return route.abort();}
   if(!path.startsWith('/api/'))return route.continue();
   if(path==='/api/account/session')return route.fulfill({json:{user:{id:owner,email:'fixture@example.invalid',role:'user',isBlocked:false}}});
   if(path==='/api/reference/professions')return route.fulfill({json:{items:[{id:other,slug:'svarshik',name:'Сварщик',parent:'Строительство',active:true}]}});
   if(path==='/api/account/work-publications'&&request.method()==='PUT'){
    const body=request.postDataJSON();
    assert.equal(body.expectedOwnerId,owner);
    assert.equal(body.kind,kind);
    if(writes.length){
     assert.equal(body.publicationId,id);
     assert.equal(body.expectedRevision,String(writes.length));
    }
    writes.push(body.action);
    return route.fulfill({json:{id,kind,form:parseWorkPublicationForm(kind,body.form),professionId:other,photos:[],
     revision:String(writes.length),status:'draft',paid:false,createdAt:stamp,updatedAt:stamp,publishedAt:null,expiresAt:null}});
   }
   if(path==='/api/account/work-moderation'){
    const revision=String(writes.length);
    assert.deepEqual(request.postDataJSON(),{expectedOwnerId:owner,kind,publicationId:id,expectedRevision:revision});
    reviews.push(request.method());
    if(reviews.length===1)return route.abort();
    return route.fulfill({json:revision==='3'?{id:other,revision,state:'pending',note:null}
     :{id:other,revision,state:'rejected',note:'Уточните описание работ.'}});
   }
   if(path.includes('checkout'))errors.push('checkout on rejection');
   return route.fulfill({status:404,json:{error:{code:'NOT_FOUND'}}});
  });
  await page.goto(origin+'/rabota/zakazy/sozdat');
  const form=page.getByRole('form',{name:'Создание заказа'}),description=form.locator('textarea[name=description]');
  await form.locator('input[name=title]').fill('Нужен сварщик');
  await form.locator('input[name=profession]').fill('Свар');
  await form.getByRole('option',{name:/Сварщик/}).click();
  await form.locator('input[name=phone]').fill('+79990000000');
  await description.fill('Ремонт ворот и калитки.');
  for(const name of ['placementRightConfirmed','workLegalAccepted'])await form.locator('[name='+name+']').check();
  const submit=form.getByRole('button',{name:'На модерацию',exact:true});
  await submit.click();
  await form.getByRole('button',{name:'Проверить сохранённую форму'}).click();
  for(const text of ['Ремонт металлических ворот.','Ремонт металлических ворот на участке.']){
   await form.getByRole('alert').filter({hasText:'Уточните описание работ'}).waitFor();
   assert.equal(await description.isEditable(),true,'a confirmed rejection must allow corrections');
   await description.fill(text);
   await submit.click();
  }
  await page.waitForURL(origin+'/cabinet/zakazy');
  assert.deepEqual(writes,['create','update','update']);
  assert.deepEqual(reviews,['PUT','POST','PUT','PUT']);
  assert.deepEqual(errors,[]);
 }finally{await page.close();}
}
