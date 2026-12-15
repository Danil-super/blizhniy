// Browser smoke on the project-owned fixture only. No checkout or external mail.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {chromium} from 'playwright';
import {stateFile,stateDirectory,docker} from './local-primary-fixture.mjs';
import {readLocalPrimaryState,validateLocalPrimaryContainer} from './local-primary-config.mjs';

const state=readLocalPrimaryState(stateFile,process.cwd());
validateLocalPrimaryContainer(JSON.parse(await docker(['inspect',state.containerId]))[0],state);
const {origin}=state;
assert.equal(origin,'https://127.0.0.1:3045');
const browser=await chromium.launch();
const context=await browser.newContext({ignoreHTTPSErrors:true,serviceWorkers:'block'});
context.setDefaultTimeout(9500);
const external=[],errors=[];
await context.route('**/*',route=>{
 const url=new URL(route.request().url());
 if(url.origin!==origin&&['http:','https:'].includes(url.protocol)){
  external.push(url.host);
  return route.abort();
 }
 if(url.pathname.endsWith('-checkout')){errors.push('unexpected checkout');return route.abort();}
 return route.continue();
});
context.on('page',page=>page.on('pageerror',error=>errors.push(error.name)));
async function checkPair(page,left,right,width){
 const a=await left.boundingBox(),b=await right.boundingBox();
 assert.ok(a&&b);
 if(width>=1024)assert.ok(Math.abs(a.y-b.y)<8&&a.x+a.width<=b.x,'Desktop columns');
 else assert.ok(a.y+a.height<=b.y,'Stacked fields');
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
}
try{
 const registration=await context.newPage();
 await registration.goto(origin+'/auth/register');
 const register=registration.getByRole('button',{name:'Зарегистрироваться',exact:true});
 await register.waitFor();
 assert.equal(await register.isDisabled(),false);
 assert.equal(await registration.locator('iframe[src*="turnstile"],script[src*="challenges.cloudflare.com"]').count(),0);
 await registration.close();
 const account=JSON.parse(await readFile(join(stateDirectory,'accounts.json'),'utf8')).find(row=>row.role==='user');
 const login=await context.request.post(origin+'/api/account/login',{headers:{Origin:origin,'X-Blizhniy-Request':'1','Sec-Fetch-Site':'same-origin'},data:{email:account.email,password:account.password}});
 assert.equal(login.status(),200);
 for(const width of [1440,390,320]){
  const page=await context.newPage();
  await page.setViewportSize({width,height:900});
  const field=name=>page.locator('form.placement-form [name="'+name+'"]:visible');
  const pay=page.getByRole('button',{name:'К оплате',exact:true});
  await page.goto(origin+'/razmestit/obyavlenie');
  const form=page.locator('form.listing-create-form');
  const category=form.locator('.listing-category-field button'),sub=form.locator('.listing-subcategory-field button');
  await category.waitFor();
  assert.equal(await category.innerText(),'Выберите категорию');
  assert.equal(await sub.isDisabled(),true);
  assert.equal(await form.locator('[name=category]').inputValue(),'');
  await checkPair(page,category,sub,width);
  await field('title').fill('Проверка выбора категории');
  await field('price').fill('1250');
  await field('description').fill('Проверяем обязательные поля объявления.');
  await field('phone').fill('+79990000000');
  for(const name of ['placementRightsAccepted','publicOfferAccepted'])await field(name).check();
  await form.locator('[data-city-selection]').fill('Краснодар');
  await page.getByRole('option',{name:'Краснодар, Краснодарский край',exact:true}).click();
  assert.ok(await pay.isDisabled());
  await category.click();
  await form.getByRole('option',{name:'Животные',exact:true}).click();
  assert.equal(await sub.innerText(),'Выберите подкатегорию');
  assert.ok(await pay.isDisabled());
  await sub.click();
  await form.getByRole('option').first().click();
  assert.ok(await form.locator('[name=subcategoryName]').inputValue());
  await form.locator('button:enabled').filter({hasText:'К оплате'}).waitFor();
  await category.click();
  await form.getByRole('option',{name:'Авто',exact:true}).click();
  assert.equal(await form.locator('[name=subcategoryName]').inputValue(),'');
  await form.locator('button:disabled').filter({hasText:'К оплате'}).waitFor();
  const style=node=>[node.type,getComputedStyle(node).borderRadius,getComputedStyle(node).fontSize,node.offsetHeight];
  const phone=await field('phone').evaluate(style);
  const order=await context.newPage();
  await order.setViewportSize({width,height:900});
  await order.goto(origin+'/rabota/zakazy/sozdat');
  const control=name=>order.locator('form.placement-form [name="'+name+'"]:visible');
  const submit=order.getByRole('button',{name:'К оплате',exact:true});
  const profession=order.getByRole('combobox',{name:'Профессия / специализация',exact:true});
  await submit.waitFor();
  assert.equal(await submit.isDisabled(),true);
  assert.equal(await submit.evaluate(node=>getComputedStyle(node).backgroundColor),await pay.evaluate(node=>getComputedStyle(node).backgroundColor));
  assert.deepEqual(await control('phone').evaluate(style),phone);
  await checkPair(order,control('title'),profession,width);
  await checkPair(order,control('budget'),control('phone'),width);
  await control('title').fill('Нужен сантехник');
  await profession.fill('Сантехник');
  await order.getByRole('option').filter({hasText:'Сантехник'}).first().click();
  await control('phone').fill('+79990000000');
  await control('description').fill('Проверка формы заказа без оплаты.');
  for(const name of ['placementRightConfirmed','workLegalAccepted','publicOfferAccepted'])await control(name).check();
  await order.locator('form.placement-form button[type=submit]:enabled').waitFor();
  await control('phone').fill('');
  await order.locator('form.placement-form button[type=submit]:disabled').waitFor();
  const vacancy=await context.newPage();
  await vacancy.setViewportSize({width,height:900});
  await vacancy.goto(origin+'/rabota/vakansii/sozdat');
  await vacancy.getByRole('button',{name:/Частное лицо/}).click();
  const employer=vacancy.locator('form.placement-form fieldset:visible');
  await employer.locator('input[name=organization]:visible').fill('Иван');
  const contact=employer.locator('input[name=phone]:visible');
  assert.deepEqual(await contact.evaluate(style),phone);
  await contact.fill('+79990000000');
  await vacancy.getByRole('button',{name:'Продолжить к вакансии',exact:true}).click();
  for(const [name,label,choice] of [['schedule','График','5/2'],['workFormat','Формат работы','На месте']]){
   const trigger=vacancy.getByRole('button',{name:new RegExp('^'+label+' ')});
   await trigger.click();
   assert.equal(await trigger.getAttribute('aria-haspopup'),'listbox');
   await vacancy.getByRole('option',{name:choice,exact:true}).click();
   assert.equal(await vacancy.locator('form.placement-form input[name="'+name+'"]').inputValue(),choice);
   assert.ok(await vacancy.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  }
  await vacancy.close();
  await page.close();await order.close();
  console.log(JSON.stringify({width,categoryReset:true,phoneMatch:true,vacancyDropdowns:true,orderDisabledEnabledDisabled:true}));
 }
 assert.deepEqual(errors,[]);
 assert.deepEqual(external,[]);
}finally{
 await context.close();await browser.close();
}
