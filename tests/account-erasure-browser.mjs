// Disposable local-primary instance with 0064, 0085–0087 and 0112 installed.
// Only the synthetic account created in this test may be deleted.
import assert from 'node:assert/strict';
import test from 'node:test';
import {randomUUID} from 'node:crypto';
import {readdir,readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {chromium} from 'playwright';
import pg from 'pg';
import {stateFile,stateDirectory,docker,localPrimaryDatabaseConfig} from '../scripts/local-primary-fixture.mjs';
import {readLocalPrimaryState,validateLocalPrimaryContainer} from '../scripts/local-primary-config.mjs';
import {REGISTRATION_LEGAL_VERSIONS as legal} from '../src/lib/registration-legal.ts';

for(const withUpload of [false,true])test(withUpload
  ? 'an unfinished upload routes one authenticated case to support without claiming deletion'
  : 'a newly registered account can erase itself through profile settings on mobile',{timeout:45000}, async()=>{
  assert.equal(process.env.NODE_ENV,'test');
  const state=readLocalPrimaryState(stateFile,process.cwd());
  validateLocalPrimaryContainer(JSON.parse(await docker(['inspect',state.containerId]))[0],state);
  const {origin}=state;
  assert.equal(origin,'https://127.0.0.1:3045');
  const db=new pg.Client(localPrimaryDatabaseConfig(state));
  const browser=await chromium.launch();
  try{
    await db.connect();
    assert.equal((await db.query("select has_function_privilege('app_erasure.erase_self(text,uuid,bigint,text)','EXECUTE') as ready")).rows[0].ready,true);
    const email='erase-'+randomUUID()+'@local.invalid',password='Synthetic-'+randomUUID()+'!';
    const context=await browser.newContext({ignoreHTTPSErrors:true,serviceWorkers:'block',viewport:{width:360,height:800}});
    await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
    const headers={Origin:origin,'Content-Type':'application/json','X-Blizhniy-Request':'1','Sec-Fetch-Site':'same-origin'};
    const post=(path,data)=>context.request.post(origin+'/api/account/'+path,{headers,data,maxRedirects:0});
    assert.equal((await post('register',{name:'Удаление профиля',email,password,captchaToken:'',acceptedAgreement:true,
      acknowledgedPrivacy:true,agreementVersion:legal.agreement,privacyVersion:legal.privacy})).status(),202);
    let token;
    for(const deadline=Date.now()+10000;!token&&Date.now()<deadline;){
      for(const name of (await readdir(stateDirectory)).filter(n=>/^mail-[a-f0-9-]{36}\.json$/.test(n))){
        const mail=JSON.parse(await readFile(join(stateDirectory,name),'utf8'));
        if(mail.to===email)token=mail.text.match(/#token=([a-f0-9]{64})/)?.[1];
      }
      if(!token)await new Promise(resolve=>setTimeout(resolve,100));
    }
    assert.ok(token);
    assert.equal((await post('confirm',{token})).status(),200);
    const login=await post('login',{email,password,captchaToken:''});
    assert.equal(login.status(),200);
    const id=(await login.json()).user.id;
    const present=async()=> (await db.query('select 1 from app.users where id=$1 and email=$2',[id,email])).rowCount;
    assert.equal(await present(),1);
    if(withUpload)await db.query("insert into app.media_objects(owner_id,intent_id,mime_type,width,height,size,sha256) values($1,$2,'image/webp',2,2,12,$3)",[id,randomUUID(),'a'.repeat(64)]);
    const page=await context.newPage();
    page.setDefaultTimeout(9000);
    const results=[];
    page.on('response',response=>{if(response.url()===origin+'/api/account/deletion/erase')results.push(response.status());});
    await page.goto(origin+'/cabinet?settings=1');
    const panel=page.getByRole('region',{name:'Настройки аккаунта',exact:true});
    const toggle=panel.getByRole('button',{name:'Удалить аккаунт',exact:true});
    const form=panel.getByRole('form',{name:'Подтверждение удаления аккаунта'});
    await toggle.click();
    await form.getByRole('button',{name:'Отмена'}).click();
    await toggle.click();
    const submit=form.getByRole('button',{name:'Удалить навсегда'});
    await submit.click();
    assert.deepEqual(results,[]);
    const confirm=async value=>{
      await form.getByLabel('Текущий пароль').fill(value);
      await form.getByRole('checkbox').check();
      await submit.click();
    };
    await form.getByRole('button',{name:'Проверить заявку'}).click();
    await form.getByText('Заявок на удаление нет.').waitFor();
    assert.deepEqual(results,[]);
    await confirm(password+'x');
    await form.getByText('Неверный пароль. Аккаунт сохранён.').waitFor();
    assert.deepEqual(results,[403]);
    assert.equal(await present(),1);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    await confirm(password);
    if(withUpload){
      await panel.getByText('Заявка на удаление передана в поддержку.',{exact:false}).waitFor();
      assert.equal(await present(),1);
      assert.equal((await db.query("select 1 from app.account_deletion_requests where user_id=$1 and status='requested'",[id])).rowCount,1);
      assert.equal((await post('session',{})).status(),200);
      assert.deepEqual(results,[403,200]);
      await page.reload();
      await toggle.click();
      await form.getByRole('button',{name:'Проверить заявку'}).click();
      await panel.getByText('Заявка на удаление передана в поддержку.',{exact:false}).waitFor();
      assert.equal(await form.count(),0);
      assert.equal(await present(),1);
      assert.deepEqual(results,[403,200]);
      return;
    }
    await page.waitForURL(origin+'/');
    assert.deepEqual(results,[403,200]);
    assert.equal(await present(),0);
    for(const table of ['cabinet_profiles','registration_legal','sessions','email_confirmations','mail_outbox'])
      assert.equal((await db.query('select 1 from app.'+table+' where user_id=$1',[id])).rowCount,0,table);
    assert.equal((await context.cookies()).some(c=>c.name==='__Host-blizhniy_session'),false);
    assert.equal((await post('session',{})).status(),401);
  }finally{await browser.close();await db.end();}
});
