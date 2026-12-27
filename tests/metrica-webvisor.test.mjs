import assert from 'node:assert/strict';
import test from 'node:test';
import { analyticsConsentCookie, readAnalyticsConsent } from '../src/lib/analytics-consent.ts';
import { metricaPage, webvisorPath, canRecordVisit } from '../src/lib/metrica-page.ts';
import { createMetricaController } from '../src/lib/metrica-controller.ts';

test('ordinary statistics, including all historic grants, never imply replay',()=>{
 const choice=value=>readAnalyticsConsent(analyticsConsentCookie(value,0).split(';')[0]);
 assert.equal(choice('granted'),'granted');
 assert.equal(choice('replay'),'replay');
 assert.equal(readAnalyticsConsent('__Host-blizhniy_analytics=v1.replay; __Host-blizhniy_analytics=v1.granted'),'unknown');
});

test('record only clean public landings without private, unfiltered or aggregated referrers',()=>{
 const origin='https://site.test';
 const accepts=(path,ref='')=>canRecordVisit(origin+path,ref,metricaPage(origin+path,origin,ref));
 for(const path of ['/','/o-proekte','/tarify','/rabota','/obyavleniya','/katalog/avto']) {
  assert.ok(webvisorPath(path));assert.ok(accepts(path));
  assert.ok(accepts(path,'https://ya.ru/'));
  assert.ok(accepts(path,origin+'/rabota'));
  for(const suffix of ['?q=test','#hidden','?token=abc','?','#'])assert.ok(!accepts(path+suffix));
 }
 for(const path of ['/cabinet','/admin','/auth','/oplata','/razmestit','/rabota/zakazy/sozdat','/poisk','/obyavlenie/123','/specialist/123','/prodavets/123','/vakansiya/123','/legal/privacy','/katalog/a/b','/katalog/edit']){
  assert.ok(!accepts(path),path);
  assert.ok(!accepts('/',origin+path),path);
 }
 assert.ok(!accepts('/','https://ya.ru/?q=value'));
 assert.ok(!accepts('/',origin+'/?q=value'));
});

test('changing replay scope stops the recorder before reinitialization and never doubles hits',async()=>{
 const page=metricaPage('https://site.test/','https://site.test');
 let state={page,viewKey:'/',consent:true,replay:true};
 const commands=[];
 const controller=createMetricaController(114694821,{snapshot:()=>state,load:async()=>((...args)=>commands.push(args))});
 controller.refresh();await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(commands.map(row=>row[1]),['init','hit']);
 const options=commands[0][2];
 assert.equal(options.webvisor,true);assert.equal(options.clickmap,true);
 assert.equal(options.disableFormAnalytics,true);assert.equal(options.trackLinks,false);
 assert.equal(options.disableWebsocket,true);
 state.replay=false;controller.refresh();
 assert.deepEqual(commands.map(row=>row[1]),['init','hit','destruct','init']);
 assert.equal(commands[3][2].webvisor,false);
 state.replay=true;controller.refresh();
 controller.stopReplay();
 state={page:null,viewKey:'/cabinet',consent:true,replay:false};controller.refresh();
 assert.deepEqual(commands.map(row=>row[1]),['init','hit','destruct','init','destruct','init','destruct']);
 controller.dispose();
});
