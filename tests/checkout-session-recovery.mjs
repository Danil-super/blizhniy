import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';

// Neither a lookup nor a new write is allowed until the owner explicitly resumes.
export async function checkCheckoutSessionRecovery(context,origin){
 for(const path of ['prodlit?type=workRequest','oplata-uslugi?type=fair']){
  const page=await context.newPage();
  const user={id:randomUUID(),email:'owner@example.invalid',role:'user',isBlocked:false};
  const key=randomUUID();
  const url=origin+'/cabinet/'+path+'&id='+randomUUID()+'&revision=2#checkout='+key;
  const checkoutCalls=[];
  let available=false,logins=0,expired=false,previewFailures=0;
  try{
   await page.route('**/api/account/**',route=>{
    const request=route.request(),pathname=new URL(request.url()).pathname;
    if(pathname.endsWith('/session')){
     if(!available)return route.fulfill({status:503,json:{error:{code:'AUTH_UNAVAILABLE'}}});
     return route.fulfill({json:{user:logins&&!expired?user:null}});
    }
    if(pathname.endsWith('/login')){
     logins++;
     assert.equal(request.postData().includes(key),false);
     return route.fulfill({json:{status:'authenticated',user}});
    }
    if(pathname.endsWith('-checkout')){
     const {action,creationKey,expectedOwnerId}=request.postDataJSON();
     if(action==='testPreview'||action==='preview'){
      previewFailures++;
      if(previewFailures>2&&!expired)return route.fulfill({status:503,json:{error:{code:'CHECKOUT_DISABLED'}}});
      return route.fulfill({status:401,json:{error:{code:'UNAUTHENTICATED'}}});
     }
     checkoutCalls.push({method:request.method(),action,creationKey,expectedOwnerId});
     if(expired)return route.fulfill({status:401,json:{error:{code:'UNAUTHENTICATED'}}});
     return route.fulfill({status:503,json:{error:{code:'CHECKOUT_UNAVAILABLE'}}});
    }
    return route.fallback();
   });
   await page.goto(url,{waitUntil:'domcontentloaded'});
   const main=page.getByRole('main');
   const retry=main.getByRole('button',{name:'Повторить проверку входа',exact:true});
   await retry.waitFor({timeout:8000});
   assert.equal(await main.getByLabel('Пароль',{exact:true}).count(),0);
   available=true;
   await retry.click();
   await main.getByLabel('Email',{exact:true}).fill(user.email);
   await main.getByLabel('Пароль',{exact:true}).fill('Local synthetic passphrase 123!');
   await main.getByRole('button',{name:'Войти',exact:true}).click();
   await main.getByRole('button',{name:'Проверить начатую оплату',exact:true}).waitFor();
   assert.equal(page.url(),url);
   assert.equal(logins,1);
   assert.deepEqual(checkoutCalls,[]);
   const checked=page.waitForResponse(response=>new URL(response.url()).pathname.endsWith('-checkout'));
   await main.getByRole('button',{name:'Проверить начатую оплату',exact:true}).click();
   assert.equal((await checked).status(),503);
   await main.getByRole('alert').first().waitFor();
   assert.equal(page.url(),url);
   assert.deepEqual(checkoutCalls,[{method:'POST',action:'intent',creationKey:key,expectedOwnerId:user.id}]);
   expired=true;
   await main.getByRole('button',{name:'Проверить начатую оплату',exact:true}).click();
   await main.getByLabel('Email',{exact:true}).waitFor({timeout:5000});
   assert.equal(page.url(),url);
   assert.equal(await main.getByRole('button',{name:'Проверить начатую оплату'}).count(),0);
   assert.deepEqual(checkoutCalls,[checkoutCalls[0],checkoutCalls[0]]);
   // When the session endpoint is healthy but checkout keeps rejecting the
   // quote, one refresh must not turn into a loop of new preview requests.
   expired=false;
   await page.goto(url.split('#')[0],{waitUntil:'domcontentloaded'});
   await main.getByRole('alert').first().waitFor({timeout:8000});
   await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
   assert.ok(previewFailures>=1&&previewFailures<=2,path+' automatic preview attempts: '+previewFailures);
   const beforeRetry=previewFailures;
   expired=true;
   await main.getByRole('button',{name:/^Проверить (тариф|условия)$/}).click();
   await main.getByLabel('Email',{exact:true}).waitFor({timeout:5000});
   assert.equal(previewFailures,beforeRetry+1);
   assert.equal(checkoutCalls.length,2);
  }finally{await page.close();}
 }
}
