import assert from 'node:assert/strict';
import {parseListingFormDraft} from '../src/lib/listing-form-contract.ts';
import {createDefaultCabinetProfile} from '../src/lib/cabinet-profile.ts';

export async function checkListingRejectedEdit({browser,origin,owner,id,other,rejectReview=false}){
 const page=await browser.newPage();
 page.setDefaultTimeout(6500);
 let creates=0,submissions=0,saved;
 const writes=[],errors=[];
 page.on('pageerror',error=>errors.push(error.message));
 try{
  await page.route('**/*',async route=>{
   const request=route.request(),url=new URL(request.url()),path=url.pathname;
   if(url.origin!==origin){errors.push('external request');return route.abort();}
   if(!path.startsWith('/api/'))return route.continue();
   if(path==='/api/account/session')return route.fulfill({json:{user:{id:owner,email:'fixture@example.invalid',role:'user',isBlocked:false}}});
   if(path==='/api/account/profile')return route.fulfill({json:{exists:false,profile:createDefaultCabinetProfile({name:'Проверка',email:'fixture@example.invalid'}),revision:null}});
   if(path==='/api/account/listing-drafts/collection'){
    if(request.method()==='POST')return route.fulfill({json:{items:[],nextCursor:null}});
    assert.equal(request.method(),'PUT');
    assert.equal(request.postDataJSON().expectedOwnerId,owner);
    creates++;
    return route.fulfill({json:{id,revision:'1',draft:{kind:'prodam',title:'',description:'',price:null,categoryId:null,cityId:null}}});
   }
   if(path==='/api/account/listing-form'){
    const body=request.postDataJSON();
    assert.equal(body.expectedOwnerId,owner);
    assert.equal(body.listingId,id);
    if(request.method()==='POST')return route.fulfill({json:saved});
    assert.equal(request.method(),'PUT');
    if(saved){
     assert.equal(body.expectedRevision,saved.revision);
     assert.equal(body.form.title,'Дубовый стол');
     saved={...saved,revision:'3',form:parseListingFormDraft(body.form)};
     return route.fulfill({json:saved});
    }
    assert.equal(body.expectedRevision,'1');
    writes.push(body.form.title);
    if(writes.length===1)return route.fulfill({status:422,json:{error:{code:'INVALID_INPUT'}}});
    saved={id,revision:'2',form:parseListingFormDraft(body.form),photos:[]};
    return route.abort();
   }
   if(path==='/api/account/listing-moderation'&&request.method()==='PUT'){
    submissions++;
    if(rejectReview&&submissions===1)return route.fulfill({json:{id:other,revision:'2',state:'rejected',note:'Уточните материал.'}});
    return route.fulfill({json:{id:other,revision:saved.revision,state:'pending',note:null}});
   }
   return route.fulfill({status:404,json:{error:{code:'NOT_FOUND'}}});
  });
  await page.goto(origin+'/razmestit/obyavlenie');
  const form=page.locator('form.placement-form'),title=form.locator('input[name=title]');
  const submit=form.getByRole('button',{name:'На модерацию',exact:true});
  await form.locator('.listing-category-field button').click();
  await form.getByRole('option',{name:'Для дома и дачи',exact:true}).click();
  await form.locator('.listing-subcategory-field button').click();
  await form.getByRole('option',{name:'Мебель для дома и дачи',exact:true}).click();
  await title.fill('Продам стол');
  await form.locator('input[name=price]').fill('1200');
  await form.locator('[data-city-selection]').fill('Краснодар');
  await page.getByRole('option',{name:'Краснодар, Краснодарский край',exact:true}).click();
  await form.locator('textarea[name=description]').fill('Деревянный стол в отличном состоянии.');
  await form.locator('input[name=phone]').fill('+79990000000');
  await form.locator('input[name=placementRightsAccepted]').check();
  await form.locator('input[name=publicOfferAccepted]').check();
  await submit.click();
  await form.getByRole('alert').filter({hasText:'Сервер отклонил данные объявления'}).waitFor();
  assert.deepEqual(writes,['Продам стол']);
  await title.fill('Продам деревянный стол');
  await form.locator('button[data-primary-control=submit]:enabled').waitFor();
  await submit.click();
  await form.getByRole('button',{name:'Проверить сохранённую форму'}).click();
  await form.getByText(/Форма сохранена/).waitFor();
  assert.equal(submissions,0);
  await submit.click();
  if(rejectReview){
   await form.getByRole('alert').filter({hasText:'Уточните материал'}).waitFor();
   await title.fill('Дубовый стол');
   await submit.click();
  }
  await page.waitForURL(origin+'/cabinet/obyavleniya');
  assert.equal(creates,1);
  assert.deepEqual(writes,['Продам стол','Продам деревянный стол']);
  assert.equal(submissions,rejectReview?2:1);
  assert.equal(saved.revision,rejectReview?'3':'2');
  assert.deepEqual(errors,[]);
 }finally{await page.close();}
}
