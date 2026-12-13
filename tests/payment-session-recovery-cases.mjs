import assert from 'node:assert/strict';
import {createDefaultCabinetProfile} from '../src/lib/cabinet-profile.ts';
import {paymentHistoryPageSize} from '../src/lib/payment-history-contract.ts';

// Each synthetic account is isolated so a session notification cannot affect another case.
export async function checkPaymentSessionRecovery({browser,origin,order,owner,other},kind){
 const context=await browser.newContext(),page=await context.newPage();
 const history=kind==='history',application=kind==='application';
 const path=history?'/api/account/payments':application?'/api/account/application-checkout':'/api/account/work-request-checkout';
 let actor=owner,denied=true,refunded=false,reads=0,expanded=false;
 const stamp=n=>({id:'10000000-0000-4000-8000-'+String(n).padStart(12,'0'),createdAt:order.createdAt});
 const unexpected=[];
 page.setDefaultTimeout(5000);
 page.on('pageerror',error=>unexpected.push(error.message));
 await context.route('**/*',route=>{
  const request=route.request(),url=new URL(request.url());
  if(url.origin!==origin){unexpected.push(url.origin);return route.abort();}
  if(!url.pathname.startsWith('/api/'))return route.continue();
  if(url.pathname==='/api/account/session')return route.fulfill({
   headers:{'X-Blizhniy-Application-Test':'1','X-Blizhniy-Work-Publication-Test':'1'},
   json:{user:{id:actor,email:'fixture@example.invalid',role:'user',isBlocked:false}},
  });
  if(history&&url.pathname==='/api/account/profile'&&request.method()==='POST'){
   assert.deepEqual(request.postDataJSON(),{expectedOwnerId:actor});
   return route.fulfill({json:{exists:false,profile:createDefaultCabinetProfile({name:'Проверка кабинета',email:'fixture@example.invalid'}),revision:null}});
  }
  if(url.pathname!==path){unexpected.push(url.pathname);return route.abort();}
  const body=request.postDataJSON();
  assert.equal(request.method(),'POST');
  assert.equal(body.expectedOwnerId,actor);
  if(history)assert.deepEqual(body,{cursor:expanded&&body.cursor?stamp(refunded?3:2):null,expectedOwnerId:actor});
  else assert.deepEqual(body,{action:'order',paymentId:order.id,expectedOwnerId:actor});
  reads++;
  // Stop a regression from flooding the fixture and make the excess read observable.
  if(denied&&reads>2)return route.fulfill({status:503,json:{error:{code:'UNAVAILABLE'}}});
  if(denied)return route.fulfill({status:401,json:{error:{code:'UNAUTHENTICATED'}}});
  if(history&&expanded&&actor===owner){
   const first=refunded?3:2;
   const items=Array.from({length:body.cursor?first-1:paymentHistoryPageSize},(_,i)=>{
    const n=(body.cursor?first:first+paymentHistoryPageSize)-1-i;
    return {...stamp(n),targetType:'workRequest',amount:order.amount,isTest:true,status:n===1?(refunded?'refunded':'succeeded'):'failed'};
   });
   return route.fulfill({json:{items,nextCursor:body.cursor?null:stamp(first)}});
  }
  if(history)return route.fulfill({json:{items:actor===owner?[{
   id:order.id,targetType:'workRequest',amount:order.amount,createdAt:order.createdAt,
   isTest:true,status:refunded?'refunded':'succeeded',
  }]:[],nextCursor:null}});
  return route.fulfill({json:application?
   {order:{...order,tariffId:'job-response',durationDays:null},targetClosed:false,deliveredAt:null}:
   {order,fulfillment:null,testPublication:true}});
 });
 try{
  const denial=page.waitForResponse(response=>new URL(response.url()).pathname===path&&response.status()===401&&reads===(history?1:2));
  await page.goto(origin+(history?'/cabinet/oplata':'/oplata/'+order.id+'?type='+kind));
  await denial;
  const panel=page.getByRole('region',{name:history?'История платежей':application?'Оплата отклика':'Статус оплаты',exact:true});
  await panel.getByRole('alert').waitFor();
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
  assert.equal(reads,history?1:2,kind+': repeated automatic reads after a denied payment');
  denied=false;
  await panel.getByRole('button',{name:history?'Повторить проверку входа':'Проверить статус',exact:true}).click();
  if(history){
   const refund=panel.getByRole('link',{name:'Запросить возврат'});
   await refund.waitFor();
   assert.equal(new URL(await refund.getAttribute('href')).protocol,'mailto:');
   refunded=true;
   await page.evaluate(()=>window.dispatchEvent(new Event('online')));
   await panel.getByText('Возвращён',{exact:true}).waitFor();
   assert.equal(await refund.count(),0);
   assert.equal(await panel.locator('li').count(),1);
   expanded=true;refunded=false;
   await page.evaluate(()=>window.dispatchEvent(new Event('online')));
   const more=panel.getByRole('button',{name:'Показать ещё'});
   await more.click();
   await refund.waitFor();
   assert.equal(await panel.locator('li').count(),paymentHistoryPageSize+1);
   refunded=true;
   await page.evaluate(()=>window.dispatchEvent(new Event('online')));
   await panel.getByText('Возвращён',{exact:true}).waitFor();
   assert.equal(await panel.locator('li').count(),paymentHistoryPageSize+2);
   assert.equal(await refund.count(),0);
   denied=true;reads=0;
   await page.evaluate(()=>window.dispatchEvent(new Event('online')));
   await panel.getByRole('alert').waitFor();
   assert.equal(await panel.locator('li').count(),0);
   actor=other;
   denied=false;
   await page.evaluate(()=>window.dispatchEvent(new Event('blizhniy-account-changed')));
   await panel.getByText('Платежей пока нет',{exact:true}).waitFor();
   assert.equal(await panel.locator('li').count(),0);
  }else{
   await panel.getByRole('button',{name:/Восстановить переход/}).waitFor();
   assert.equal(await panel.getByRole('alert').count(),0);
  }
  assert.deepEqual(unexpected,[]);
 }finally{await context.close();}
}
