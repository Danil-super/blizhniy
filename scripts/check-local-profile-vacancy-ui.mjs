// Only the owned loopback fixture. Register synthetic users, capture mail locally and stop before payment.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile,readdir} from 'node:fs/promises';
import {join} from 'node:path';
import {chromium} from 'playwright';
import {REGISTRATION_LEGAL_VERSIONS as legal} from '../src/lib/registration-legal.ts';
import {stateFile,stateDirectory,docker} from './local-primary-fixture.mjs';
import {readLocalPrimaryState,validateLocalPrimaryContainer} from './local-primary-config.mjs';

const state=readLocalPrimaryState(stateFile,process.cwd());
validateLocalPrimaryContainer(JSON.parse(await docker(['inspect',state.containerId]))[0],state);
const {origin}=state;
assert.equal(origin,'https://127.0.0.1:3045');
const headers={Origin:origin,'X-Blizhniy-Request':'1','Sec-Fetch-Site':'same-origin'};
const browser=await chromium.launch();
const context=await browser.newContext({ignoreHTTPSErrors:true,serviceWorkers:'block'});
context.setDefaultTimeout(10000);
const errors=[],foreign=[];
context.on('page',page=>page.on('pageerror',error=>errors.push(error.name)));
const endpoint=origin+'/api/account/profile';
const organization=origin+'/cabinet/organization';
const button=(page,name)=>page.getByRole('button',{name,exact:true});
const field=(page,name)=>page.locator('[name="'+name+'"]:visible');
const save=page=>button(page,'Сохранить профиль организации').click();
const written=page=>page.waitForResponse(r=>r.url()===endpoint&&r.request().method()==='PUT');
let profileWrites=0,checkoutAttempts=0;
await context.route('**/*',route=>{
  const request=route.request(),url=new URL(request.url());
  if(['http:','https:'].includes(url.protocol)&&url.origin!==origin){
    foreign.push(url.host);
    return route.abort();
  }
  if(url.href===endpoint&&request.method()==='PUT')profileWrites++;
  if(url.pathname.endsWith('-checkout')&&request.method()==='PUT'){
    checkoutAttempts++;
    return route.fulfill({status:503,json:{error:{code:'UNAVAILABLE'}}});
  }
  return route.continue();
});
async function post(path,data){
  const res=await context.request.post(origin+'/api/account/'+path,{headers,data});
  assert.equal(res.status(),path==='register'?202:200,path);
  if(path!=='register'&&path!=='logout')return res.json();
}
async function register(name){
  const email='vacancy-profile-'+randomUUID()+'@local.invalid',password='Synthetic-'+randomUUID()+'!';
  await post('register',{name,email,password,captchaToken:'',acceptedAgreement:true,acknowledgedPrivacy:true,agreementVersion:legal.agreement,privacyVersion:legal.privacy});
  const deadline=Date.now()+10000;
  while(Date.now()<deadline){
    for(const file of (await readdir(stateDirectory)).filter(f=>/^mail-[a-f0-9-]{36}\.json$/.test(f))){
      const mail=JSON.parse(await readFile(join(stateDirectory,file),'utf8'));
      if(mail.to!==email)continue;
      const token=mail.text.match(/#token=([a-f0-9]{64})/)?.[1];
      if(!token)continue;
      await post('confirm',{token});
      const {user}=await post('login',{email,password,captchaToken:''});
      return user.id;
    }
    await new Promise(resolve=>setTimeout(resolve,100));
  }
  throw Error('Missing local confirmation mail');
}
async function expectField(page,name,value){
  await page.waitForFunction(([key,expected])=>Array.from(document.getElementsByName(key)).some(node=>node.getClientRects().length&&node.value===expected),[name,value]);
}
try{
  const owner=await register('Анна-Мария');
  const profile=()=>post('profile',{expectedOwnerId:owner});
  assert.equal((await profile()).profile.name,'Анна-Мария');
  const page=await context.newPage();
  await page.goto(origin+'/rabota/specialisty/anketa');
  const title=page.getByRole('form',{name:'Анкета специалиста'}).locator('[name=title]');
  await title.waitFor({state:'attached'});
  assert.equal(await title.inputValue(),'Анна-Мария');
  await page.goto(organization);
  const oldName='Северная мастерская',newName='Южная мастерская';
  const details={organizationName:oldName,organizationInn:'7707083893',organizationOgrn:'1027700132195',
    organizationContactPerson:'Анна Иванова',organizationPhone:'+79990000000',organizationEmail:'hr@example.invalid'};
  for(const [key,value] of Object.entries(details))await field(page,key).fill(value);
  await button(page,'Настройки').click();
  const settings=page.getByRole('region',{name:'Настройки аккаунта'});
  assert.equal(await settings.getByLabel('Имя',{exact:true}).inputValue(),'Анна-Мария');
  const unchanged=written(page);
  await button(settings,'Сохранить настройки').click();
  assert.equal((await unchanged).status(),200);
  await button(settings,'Закрыть').click();
  assert.equal(await field(page,'organizationName').inputValue(),oldName);
  assert.equal((await profile()).profile.organizationName,'');
  console.log('Registration, specialist, unchanged settings and organization draft passed');

  const before=profileWrites;
  let committed=false;
  await page.route(endpoint,async route=>{
    if(route.request().method()!=='PUT')return route.continue();
    const res=await route.fetch();
    committed=res.status()===200;
    profileWrites++;
    await route.abort('failed');
  });
  await save(page);
  await page.getByText(/Сохранение не подтверждено/).first().waitFor();
  assert.equal(committed,true);
  await page.unroute(endpoint);
  await button(page,'Обновить профиль').first().click();
  await expectField(page,'organizationName',oldName);
  await page.getByText(/Введённые реквизиты совпадают с сохранёнными/).waitFor();
  assert.equal(profileWrites,before+1);
  assert.equal((await profile()).profile.organizationName,oldName);
  await page.reload();
  await expectField(page,'organizationName',oldName);
  console.log('Lost acknowledgement reconciled without a duplicate write');

  const vacancy=await context.newPage();
  const create=origin+'/rabota/vakansii/sozdat';
  async function checkEmployer(target,name){
    await expectField(target,'organization',name);
    for(const [key,expected] of Object.entries({inn:details.organizationInn,ogrn:details.organizationOgrn,
      contactPerson:details.organizationContactPerson,phone:'+7-(999)-000-00-00',emailOrMessenger:details.organizationEmail})){
      assert.equal(await field(target,key).inputValue(),expected,key);
    }
  }
  await vacancy.goto(create);
  await checkEmployer(vacancy,oldName);
  await button(vacancy,'Продолжить к вакансии').click();
  await field(vacancy,'title').fill('Нужен сантехник');
  const profession=vacancy.getByRole('combobox',{name:'Профессия / специализация',exact:true});
  await profession.fill('Сантехник');
  await vacancy.getByRole('option').filter({hasText:'Сантехник'}).first().click();
  await field(vacancy,'salary').fill('45000');
  await vacancy.getByRole('button',{name:/^График /}).click();await vacancy.getByRole('option',{name:'5/2',exact:true}).click();
  await vacancy.getByRole('button',{name:/^Формат работы /}).click();await vacancy.getByRole('option',{name:'На месте',exact:true}).click();
  for(const name of ['description','responsibilities','requirements','conditions'])await field(vacancy,name).fill('Локальная проверка вакансии мастера.');
  for(const name of ['placementRightConfirmed','workLegalAccepted','publicOfferAccepted'])await field(vacancy,name).check();
  const [saved]=await Promise.all([
    vacancy.waitForResponse(r=>r.url()===origin+'/api/account/work-publications'&&r.request().method()==='PUT').then(async response=>{assert.equal(response.status(),200);return response.json();}),
    vacancy.waitForResponse(r=>r.url()===origin+'/api/account/vacancy-checkout'&&r.request().method()==='PUT'&&r.status()===503),
    button(vacancy,'К оплате').click()
  ]);
  assert.equal(saved.form.organization,oldName);
  assert.equal(saved.form.employerType,'organization');
  await vacancy.close();
  assert.equal(checkoutAttempts,1);

  const other=await context.newPage();
  await other.goto(organization);
  await expectField(other,'organizationName',oldName);
  await field(other,'organizationName').fill('Западная мастерская');
  await field(page,'organizationName').fill(newName);
  const change=written(page);
  await save(page);
  assert.equal((await change).status(),200);
  await page.getByText('Профиль организации сохранен.',{exact:true}).waitFor();
  const conflict=written(other);
  await save(other);
  assert.equal((await conflict).status(),409);
  await button(other,'Обновить профиль').first().click();
  const diff=other.getByRole('group',{name:'Сверка реквизитов'});
  await diff.waitFor();
  assert.ok((await diff.innerText()).includes(newName));
  assert.ok((await diff.innerText()).includes('Западная мастерская'));
  await button(diff,'Использовать сохранённые значения').click();
  await expectField(other,'organizationName',newName);
  assert.equal((await profile()).profile.organizationName,newName);
  console.log('Concurrent edit reconciled, saved values preserved');
  const reopened=await context.newPage();
  await reopened.goto(origin+'/rabota/vakansii/'+saved.id+'/edit');
  await checkEmployer(reopened,oldName);
  await reopened.goto(create);
  await checkEmployer(reopened,newName);
  assert.equal(checkoutAttempts,1);
  console.log('Existing vacancy kept its snapshot, new vacancy inherited current organization');

  await field(page,'organizationName').fill('Несохранённое название');
  await post('logout',{});
  const replacement=await register('Мария');
  assert.notEqual(replacement,owner);
  const refresh=page.waitForResponse(r=>r.url()===endpoint&&r.request().method()==='POST'&&r.request().postDataJSON().expectedOwnerId===replacement);
  await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
  assert.equal((await refresh).status(),200);
  await expectField(page,'organizationName','');
  for(const key of Object.keys(details))assert.equal(await field(page,key).inputValue(),'',key);
  assert.equal(await page.getByText('Несохранённое название',{exact:true}).count(),0);
  assert.deepEqual(errors,[]);
  assert.deepEqual(foreign,[]);
  console.log('Different account in this browser cleared the private draft');
}finally{
  await context.close();
  await browser.close();
}
