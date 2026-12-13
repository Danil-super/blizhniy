import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';

// Keep provider and cancellation traffic inside the browser fixture.
export async function checkCancellationRecovery(browser,origin,owner,kind){
 const context=await browser.newContext(),page=await context.newPage();
 page.setDefaultTimeout(5000);
 const application=kind==='application',service=kind==='marquee';
 const order={id:randomUUID(),creationKey:randomUUID(),targetId:randomUUID(),targetRevision:'1',
  tariffId:application?'job-response':service?'ad-marquee':'listing-publication',status:'created',
  amount:application?'99.00':service?'299.00':'199.00',durationDays:application?null:service?7:30,
  createdAt:'2026-11-13T10:00:00.000000Z',...(service?{fairEvent:null}:{})};
 const url=()=>origin+(service?'/oplata/uslugi/':'/oplata/')+order.id+(kind==='listing'?'':'?type='+kind);
 const writes=[],reads=[];
 let recheck=false,release;
 const gate=new Promise(done=>{release=done;});
 try{
  await context.route('**/*',async route=>{
   const request=route.request(),path=new URL(request.url());
   if(path.origin!==origin)return route.abort();
   if(!path.pathname.startsWith('/api/'))return route.continue();
   if(path.pathname==='/api/account/session')return route.fulfill({
    headers:{'X-Blizhniy-Work-Publication-Test':'1','X-Blizhniy-Application-Test':'1','X-Blizhniy-Marquee-Test':'1'},
    json:{user:recheck?null:{id:owner,email:'fixture@example.invalid',role:'user',isBlocked:false}}});
   const body=request.postDataJSON();
   assert.equal(body.expectedOwnerId,owner);
   assert.equal(body.paymentId,order.id);
   if(path.pathname==='/api/account/checkout-cancellation'){
    assert.equal(body.targetType,service?'ad_marquee':kind);
    if(request.method()==='PUT'){writes.push('cancel');return route.abort();}
    assert.equal(request.method(),'POST');
    reads.push(order.id);
    if(reads.length===1)return route.fulfill({status:429,json:{error:{code:'RATE_LIMITED'}}});
    if(reads.length===2)return route.fulfill({status:409,json:{error:{code:'CHECKOUT_BUSY'}}});
    if(reads.length===3){
     order.status='failed';
     return route.fulfill({json:{paymentId:order.id,targetType:body.targetType,state:'cancelled'}});
    }
    recheck=true;
    return route.fulfill({status:401,json:{error:{code:'UNAUTHENTICATED'}}});
   }
   assert.equal(path.pathname,'/api/account/'+kind+'-checkout');
   if(body.action==='dispatch'){writes.push('dispatch');await gate;return route.abort();}
   assert.equal(body.action,'order');
   return route.fulfill({json:application?{order,deliveredAt:null,targetClosed:false}:
    service?{order,eventEnded:false,fulfillment:null}:{order,testPublication:true,fulfillment:null}});
  });
  const cancel=page.getByRole('button',{name:'Отменить подготовку оплаты',exact:true});
  const launch=page.getByRole('button',{name:'Перейти в ЮKassa',exact:true});
  const check=page.getByRole('button',{name:'Проверить отмену',exact:true});
  const status=page.getByRole('button',{name:'Проверить статус',exact:true});
  await page.goto(url());
  await cancel.waitFor();
  const dispatch=page.waitForRequest(request=>request.postData()?.includes('"dispatch"'));
  await launch.click();
  await dispatch;
  assert.ok(await cancel.isDisabled(),kind+': cancellation during dispatch');
  release();
  await page.getByRole('alert').first().waitFor();
  order.id=randomUUID();
  await page.goto(url());
  await cancel.click();
  await check.waitFor();
  for(const text of ['Слишком много запросов','Состояние оплаты сейчас обновляется']){
   await check.click();
   await page.getByText(text,{exact:false}).waitFor();
   assert.ok(await check.isVisible(),kind+': read failure must not enable a second cancellation');
   assert.ok(await launch.isDisabled());
   assert.ok(await status.isDisabled());
  }
  await check.click();
  await page.getByText('Подготовка оплаты отменена.',{exact:true}).waitFor();
  assert.deepEqual(reads,[order.id,order.id,order.id]);
  assert.deepEqual(writes,['dispatch','cancel']);
  order.id=randomUUID();
  order.status='created';
  await page.goto(url());
  await cancel.click();
  await check.click();
  if(service)await page.getByText('Войдите в аккаунт владельца публикации.',{exact:true}).waitFor();
  else{
   const login=page.getByRole('link',{name:application?'Войти и посмотреть платёж':'Войти и проверить оплату',exact:true});
   await login.waitFor();
   assert.equal(new URL(await login.getAttribute('href'),origin).searchParams.get('returnTo'),url().slice(origin.length));
  }
  assert.equal(await launch.count(),0);
  assert.deepEqual(writes,['dispatch','cancel','cancel']);
 }finally{release();await context.close();}
}
