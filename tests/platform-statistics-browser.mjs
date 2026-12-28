// Isolated UI exercise after next build. All requests are intercepted.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import ts from 'typescript';
import {chromium} from 'playwright';
import {randomUUID} from 'node:crypto';

const owner=randomUUID(),modules={};
for(const name of ['react','react/jsx-runtime','react-dom','react-dom/client','scheduler']){
 const file=name.replace('/','-')+'.production.js';
 modules[name]=fs.readFileSync('node_modules/'+name.split('/')[0]+'/cjs/'+file,'utf8');
}
for(const path of ['lib/reporting.ts','lib/analytics-consent.ts','lib/cookie-notice.ts','components/CookieNotice.tsx',
 'components/ReportingSteps.tsx','components/admin/PlatformStatistics.tsx']){
 modules[path.split('/').pop().split('.')[0]]=ts.transpileModule(fs.readFileSync('src/'+path,'utf8'),{
  fileName:path,compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}
 }).outputText;
}
modules['next/navigation']='exports.usePathname=()=>location.pathname';
modules['next/link']='exports.default="a"';
modules['lucide-react']='exports.Cookie=exports.X=()=>null';
modules.AccountAuthProvider='exports.usePrimaryAccountAuth=()=>window.auth';
const css=fs.readdirSync('.next/static/css').filter(name=>name.endsWith('.css')).map(name=>fs.readFileSync('.next/static/css/'+name,'utf8')).join('\n');
const live={paid:2,refunds:1,gross:398,returned:199,prepared:1,pending:1,failed:1,blocked:0,average:0.31,samples:2};
const data={checkout:{test:{listing:{created:4,paid:3,done:3},application:{created:1,paid:1,done:1}}},users:5,confirmed:3,responses:9,completed:3,serverErrors:2,since:'2026-12-27',publications:{listing:5,vacancy:2},
 finance:{live,test:{...live,paid:3,gross:597}},journeys:{listing:{open:12,started:5,submit:4,paid:3,done:2}},
 cities:[{label:'Краснодар',views:30}],categories:[{label:'Товары для детей',views:21}]};
function render({modules,owner}){
 const cache={};
 function load(name){
  if(!modules[name])name=name.split('/').pop().replace('.ts','');
  if(!modules[name])throw Error(name);
  if(cache[name])return cache[name];
  const m={exports:{}};cache[name]=m.exports;
  new Function('require','exports','module',modules[name])(load,m.exports,m);
  return m.exports;
 }
 const h=load('react').createElement,root=load('react-dom/client').createRoot(document.getElementById('root'));
 window.auth={userId:owner,state:'admin'};
 window.draw=()=>root.render(h('main',{className:'p-3'},h(load('ReportingSteps').ReportingSteps),
  h(load('CookieNotice').CookieNotice,{analyticsAvailable:true,replayAvailable:true,stepsAvailable:true,initiallyAcknowledged:false}),
  h(load('PlatformStatistics').PlatformStatistics)));
 window.draw();
}
const browser=await chromium.launch();
try{
 for(const width of [320,375,1440]){
  const page=await browser.newPage({viewport:{width,height:820}});
  const failures=[],events=[],reports=[];
  page.on('pageerror',err=>failures.push(err.message));
  await page.route('**/*',route=>{
   const request=route.request(),url=new URL(request.url());
   if(request.isNavigationRequest())return route.fulfill({contentType:'text/html',body:'<meta name="viewport" content="width=device-width"><div id="root"></div><form data-report-flow="listing"><input></form>'});
   if(url.pathname==='/api/admin/statistics'){
    reports.push(request.postDataJSON());
    return route.fulfill({json:data});
   }
   if(url.pathname==='/api/analytics/step'){
    if(request.headers().origin!==url.origin||request.headers().referer!==url.origin+'/')failures.push('unexpected private referrer or origin');
    events.push(request.postDataJSON());
    return route.fulfill({status:204});
   }
   failures.push(url.pathname);return route.abort();
  });
  await page.goto('https://report.invalid/form?private=1');
  page.setDefaultTimeout(15000);
  await page.addStyleTag({content:css});
  await page.evaluate(render,{modules,owner});
  await page.getByText('Краснодар',{exact:true}).waitFor();
  await page.locator('form[data-report-flow] input').fill('secret');
  assert.equal(events.length,0);
  await page.getByText('Принять все').click();
  await page.locator('form[data-report-flow] input').fill('private');
  await page.locator('form[data-report-flow] input').fill('private again');
  await page.evaluate(()=>{
   window.reportCheckout('private-id','renewal','redirect');
   window.reportCheckout('other-id',undefined,'paid');
   for(const stage of ['paid','paid','done','done'])window.reportCheckout('private-id',undefined,stage);
  });
  await page.getByText('Сегодня',{exact:true}).click();
  await page.getByText('Краснодар',{exact:true}).waitFor();
  await page.getByText('Тестовые · 3').click();
  await page.getByText(/Тестовые операции/).waitFor();
  const paid=page.locator('li').filter({hasText:'Оплата подтверждена'}).locator('b');
  assert.equal(await paid.innerText(),'3');
  await page.getByText('Реальные · 2').click();
  assert.equal(await paid.innerText(),'0');
  await page.getByText('Тестовые · 3').click();
  await page.getByText('Отклики',{exact:true}).click();
  assert.equal(await paid.innerText(),'1');
  await page.getByText('Отклик доставлен').waitFor();
  await page.evaluate(()=>window.dispatchEvent(new Event('blizhniy-cookie-notice-open')));
  await page.getByRole('switch',{name:'Статистика этапов'}).click();
  await page.getByText('Сохранить',{exact:true}).click();
  await page.evaluate(()=>window.reportStep('login','done'));
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),'overflow at '+width);
  assert.equal(reports.length,2);
  assert.equal(reports[1].expectedAdminId,owner);
  assert.equal(reports[1].range.from,reports[1].range.to);
  const from=page.getByLabel('С какой даты',{exact:true}),to=page.getByLabel('По какую дату',{exact:true});
  await from.fill('2024-02-29');await to.fill('2024-02-28');
  const update=page.getByRole('button',{name:'Обновить',exact:true});
  assert.ok(await update.isDisabled());
  await to.fill('2024-03-01');await update.click();
  await page.getByText('Краснодар',{exact:true}).waitFor();
  assert.deepEqual(reports.at(-1).range,{from:'2024-02-29',to:'2024-03-01'});
  await page.getByText(/с 29\.02\.2024 по 01\.03\.2024 включительно/).waitFor();
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth));
  await page.evaluate(()=>{window.auth={state:'signed-out'};window.draw();});
  await page.getByText('Краснодар',{exact:true}).waitFor({state:'detached'});
  assert.deepEqual(failures,[]);
  assert.deepEqual(events.map(event=>JSON.stringify(event)).sort(),['listing/open','listing/started','renewal/redirect','renewal/paid','renewal/done']
   .map(pair=>{const [flow,step]=pair.split('/');return JSON.stringify({flow,step});}).sort());
  await page.close();
  console.log('OK',width,'consent, bounded event payloads, deduplication, period, payment mode, access, width');
 }
}finally{await browser.close();}
