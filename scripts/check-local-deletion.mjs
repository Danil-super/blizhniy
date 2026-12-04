// Browser acceptance against the validated, owned local stand. Synthetic accounts only.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {randomBytes} from 'node:crypto';
import {createRequire} from 'node:module';
import pg from 'pg';
import {chromium} from 'playwright';
import {stateFile,stateDirectory,localPrimaryDatabaseConfig,docker} from './local-primary-fixture.mjs';
import {readLocalPrimaryState,validateLocalPrimaryContainer} from './local-primary-config.mjs';
import {installLocalDeletion} from './local-deletion-migration.mjs';
const require=createRequire(import.meta.url),{loadLocalPrimaryModule:load}=require('./local-primary-modules.cjs');
await installLocalDeletion();
const state=readLocalPrimaryState(stateFile,process.cwd());
validateLocalPrimaryContainer(JSON.parse(await docker(['inspect',state.containerId]))[0],state);
const owner=new pg.Client(localPrimaryDatabaseConfig(state,'owner'));await owner.connect();
const browser=await chromium.launch({headless:true}),created=[],consoleErrors=[];
const suffix=randomBytes(6).toString('hex'),password='Local-deletion-'+randomBytes(12).toString('hex')+'!';
const hash=await load('identity').hashPassword(password),headers={'Origin':state.origin,'X-Blizhniy-Request':'1'};
const contexts=[];
async function context(){const value=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width:1280,height:900}});contexts.push(value);return value;}
async function api(ctx,path,data){return ctx.request.post(state.origin+path,{headers,data});}
async function login(ctx,email,secret){const response=await api(ctx,'/api/account/login',{email,password:secret,captchaToken:''});assert.equal(response.status(),200,'synthetic app login must succeed');}
async function open(ctx,path){const page=await ctx.newPage();page.on('pageerror',error=>consoleErrors.push(error.name));await page.goto(state.origin+path);return page;}
try{
 const testAccounts=[];
 for(const blocked of [false,true]){
  const email=`deletion-${blocked?'blocked':'owner'}-${suffix}@local.invalid`;
  const id=(await owner.query('insert into app.users(email,password_hash,email_verified_at,is_blocked) values($1,$2,clock_timestamp(),$3) returning id',[email,hash,blocked])).rows[0].id;
  created.push(id);testAccounts.push({id,email,blocked});
 }
 const normal=await context();await login(normal,testAccounts[0].email,password);
 const cabinet=await open(normal,'/cabinet');
 await cabinet.getByRole('heading',{name:'Мои объявления',exact:true}).first().waitFor();
 for(const text of ['Мои персональные данные','Запросить удаление аккаунта']){
  assert.equal(await cabinet.getByRole('link',{name:text,exact:true}).count(),0);
 }
 const supportPath='/legal/privacy#obrashcheniya';
 for(const ctx of [normal,await context()]){
  const page=await open(ctx,'/cabinet/udalit-akkaunt');
  assert.equal(page.url(),state.origin+supportPath);
  const contact=page.locator('#obrashcheniya').getByRole('link',{name:'prostova04@yandex.ru',exact:true});
  assert.equal(await contact.getAttribute('href'),'mailto:prostova04@yandex.ru');
  assert.equal(await page.getByRole('button',{name:'Отправить запрос на удаление',exact:true}).count(),0);
 }
 const retired=await api(normal,'/api/account/deletion/request',{access:'account',expectedOwnerId:testAccounts[0].id});
 assert.equal(retired.status(),410);
 assert.deepEqual(await retired.json(),{error:{code:'CONTACT_SUPPORT'},support:supportPath});
 // Seed cases initiated before the change in this disposable fixture.
 for(const account of testAccounts){
  await owner.query('begin');
  try{
   await owner.query("select set_config('blizhniy.deletion_actor',$1,true)",[account.id]);
   await owner.query('insert into app.account_deletion_requests(user_id) values($1)',[account.id]);
   await owner.query('commit');
  }catch(error){await owner.query('rollback');throw error;}
 }
 const limited=await context();
 const denied=await api(limited,'/api/account/login',{email:testAccounts[1].email,password,captchaToken:''});
 assert.equal(denied.status(),401);
 const restricted=await api(limited,'/api/account/deletion/login',{email:testAccounts[1].email,password,captchaToken:''});
 assert.equal(restricted.status(),200);
 assert.equal((await restricted.json()).user.id,testAccounts[1].id);
 const limitedApp=await api(limited,'/api/account/session',{});assert.equal(limitedApp.status(),401);
 assert.equal((await api(limited,'/api/admin/deletion/list',{expectedAdminId:testAccounts[1].id,page:0})).status(),401);
 const adminAccount=JSON.parse(await readFile(join(stateDirectory,'accounts.json'),'utf8')).find(value=>value.role==='admin');
 assert.ok(adminAccount,'owned stand has synthetic administrator');
 const admin=await context();await login(admin,adminAccount.email,adminAccount.password);
 const adminPage=await open(admin,'/admin/account-deletion');
 for(const account of testAccounts){
  const card=adminPage.locator('article').filter({has:adminPage.getByRole('heading',{name:account.email,exact:true})});
  await card.getByRole('button',{name:'Начать рассмотрение',exact:true}).click();
  await card.getByLabel('Номер защищённого дела').fill('LOCAL_REVIEW_'+suffix);
  await card.getByRole('checkbox').check();await card.getByRole('button',{name:'Записать решение',exact:true}).click();
  await card.waitFor({state:'detached'});
 }
 for(const [ctx,account,access] of [[normal,testAccounts[0],'account'],[limited,testAccounts[1],'data-subject']]){
  const response=await api(ctx,'/api/account/deletion/read',{access,expectedOwnerId:account.id});
  assert.equal(response.status(),200);
  const {request}=await response.json();
  assert.equal(request.status,'resolved');
  assert.equal(request.resolution,'declined');
 }
 assert.equal((await api(limited,'/api/account/deletion/logout',{})).status(),200);
 assert.equal((await api(limited,'/api/account/deletion/session',{access:'data-subject'})).status(),401);
 assert.deepEqual(consoleErrors,[],'new primary pages must have no JavaScript errors');
 console.log('Local deletion browser acceptance passed: support contact, retired intake, existing cases, restricted access and admin review.');
}finally{
 await Promise.allSettled(contexts.map(value=>value.close()));await browser.close();
 // Only accounts created above; immutable pseudonymous decision records remain.
 for(const id of created)await owner.query('delete from app.users where id=$1 and email like $2',[id,'deletion-%-'+suffix+'@local.invalid']);
 await owner.end();
}
