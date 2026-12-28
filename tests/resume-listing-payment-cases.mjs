import assert from 'node:assert/strict';
import {createDefaultCabinetProfile} from '../src/lib/cabinet-profile.ts';

export async function checkListingResume({browser,origin,owner,id,other,stamp}) {
 const context=await browser.newContext();
 const page=await context.newPage();
 page.setDefaultTimeout(5000);
 const calls=[],writes=[];
 let expired=false;
 const order={id,creationKey:other,targetId:other,targetRevision:'1',tariffId:'listing-publication',
  amount:'199.00',durationDays:30,status:'pending',createdAt:stamp};
 const email='listing-check@example.invalid';
 try{
  await context.route('**/*',async route=>{
   const request=route.request(),url=new URL(request.url());
   if(url.origin!==origin)return route.abort();
   if(!url.pathname.startsWith('/api/'))return route.continue();
   if(url.pathname==='/api/account/session'&&expired)return route.fulfill({json:{user:null}});
   if(url.pathname==='/api/account/session')return route.fulfill({headers:{'X-Blizhniy-Work-Publication-Test':'1'},
    json:{user:{id:owner,email,role:'user',isBlocked:false}}});
   if(url.pathname==='/api/account/profile')return route.fulfill({json:{exists:false,profile:createDefaultCabinetProfile({name:'Владелец',email}),revision:null}});
   if(url.pathname==='/api/account/listings')return route.fulfill({json:{items:[{
    id:other,revision:'1',kind:'prodam',title:'Стул',price:'900.00',card:{city:'Сочи',district:null,coverPhotoId:null,status:'pending_payment',blockReason:null}
   }],nextCursor:null,workflow:'postmoderation'}});
   if(url.pathname!=='/api/account/listing-checkout')return route.abort();
   const body=request.postDataJSON();
   assert.equal(body.expectedOwnerId,owner);
   if(body.action==='dispatch'){
    assert.equal(body.paymentId,id);
    writes.push(body.action);
    expired=true;
    return route.fulfill({status:401,json:{error:{code:'UNAUTHENTICATED'}}});
   }
   if(expired)return route.abort();
   if(request.method()!=='POST'||!['testPreview','order'].includes(body.action)){
    writes.push(body.action??request.method());return route.abort();
   }
   calls.push(body.action);
   if(body.action==='testPreview'){
    assert.equal(body.listingId,other);
    return route.fulfill({json:{listingId:other,revision:'1',activePayment:order,
     tariff:{id:order.tariffId,name:'Размещение',amount:order.amount,currency:'RUB',durationDays:30}}});
   }
   assert.equal(body.paymentId,id);
   return route.fulfill({json:{order,fulfillment:null,testPublication:true}});
  });
  // A local timer must not hide a payment whose outcome is still unknown.
  const waiting=await context.newPage();
  waiting.setDefaultTimeout(5000);
  await waiting.clock.install();
  await waiting.goto(origin+'/cabinet/obyavleniya');
  const pending=waiting.getByRole('button',{name:'Продолжить оплату'});
  await pending.waitFor();
  await waiting.clock.fastForward(601000);
  await pending.waitFor();
  assert.equal(await waiting.getByText('Стул',{exact:true}).count(),1);
  // After provider cancellation the next list read omits the unpaid placement.
  await waiting.route('**/api/account/listings',route=>route.fulfill({json:{items:[],nextCursor:null,workflow:'postmoderation'}}));
  await waiting.clock.runFor(46000);
  await pending.waitFor({state:'detached'});
  assert.equal(await waiting.getByText('Стул',{exact:true}).count(),0);
  assert.deepEqual(writes,[]);
  await waiting.close();
  await page.goto(origin+'/cabinet/obyavleniya');
  await page.evaluate(payment=>sessionStorage.setItem('blizhniy:placement-provider-return',payment),id);
  const resume=page.getByRole('button',{name:'Продолжить оплату'});
  await resume.waitFor();
  assert.deepEqual(calls,[]);
  assert.deepEqual(writes,[]);
  const visited=[];
  page.on('framenavigated',frame=>{if(frame===page.mainFrame())visited.push(new URL(frame.url()).pathname);});
  await resume.evaluate(button=>{button.click();button.click();});
  await page.waitForURL(url=>url.pathname==='/auth');
  assert.equal(new URL(page.url()).searchParams.get('returnTo'),'/cabinet/obyavleniya');
  assert.ok(!visited.some(path=>path.startsWith('/oplata/')));
  assert.deepEqual(calls,['testPreview','order']);
  assert.equal(await resume.count(),0);
  assert.deepEqual(writes,['dispatch']);
 }finally{await context.close();}
}
