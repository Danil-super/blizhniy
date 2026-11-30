import assert from 'node:assert/strict';
import {test} from 'node:test';
import {randomBytes,randomUUID} from 'node:crypto';
import webPush from 'web-push';
import {createWebPushTransport} from '../src/lib/push-web-transport.ts';

const vapid={subject:'https://synthetic.example.invalid',...webPush.generateVAPIDKeys()};
const job={id:randomUUID(),endpoint:'https://fcm.googleapis.com/fcm/send/synthetic-endpoint',
 p256dh:webPush.generateVAPIDKeys().publicKey,auth:randomBytes(16).toString('base64url'),ttl:180};

test('delivery revalidates stored addresses and keys and never follows a provider redirect',async()=>{
 const seen=[];
 const transport=createWebPushTransport(vapid,async(url,options)=>{
  seen.push({url,redirect:options.redirect});
  return new Response(null,{status:308,headers:{Location:'https://synthetic.example.invalid/other'}});
 });
 assert.deepEqual(await transport({...job,endpoint:'https://synthetic.example.invalid/other'}),{code:'gone',delay:0});
 assert.deepEqual(await transport({...job,auth:'malformed'}),{code:'gone',delay:0});
 assert.deepEqual(seen,[]);
 assert.deepEqual(await transport(job),{code:'rejected',delay:0});
 assert.deepEqual(seen,[{url:job.endpoint,redirect:'manual'}]);
 assert.throws(()=>createWebPushTransport({...vapid,publicKey:job.p256dh}),/Invalid Web Push configuration/);
});

test('only explicit throttling retries and expiry responses invalidate the exact device',async()=>{
 let response;
 const transport=createWebPushTransport(vapid,async()=>response);
 for(const [status,code] of [[201,'accepted'],[403,'rejected'],[404,'gone'],[410,'gone'],[503,'unknown']]){
  response=new Response(null,{status});
  assert.deepEqual(await transport(job),{code,delay:0});
 }
 response=new Response(null,{status:429,headers:{'Retry-After':'malformed'}});
 assert.deepEqual(await transport(job),{code:'retry',delay:60});
 response=new Response(null,{status:429,headers:{'Retry-After':'999999'}});
 assert.deepEqual(await transport(job),{code:'retry',delay:86400});
});

test('provider topic is opaque and stable only for the same delivery and subscription',async()=>{
 const topics=[];
 const transport=createWebPushTransport(vapid,async(_url,options)=>{
  topics.push(new Headers(options.headers).get('Topic'));
  return new Response(null,{status:201});
 });
 await transport(job);
 await transport({...job,ttl:30});
 await transport({...job,id:randomUUID()});
 await transport({...job,endpoint:'https://fcm.googleapis.com/fcm/send/other-synthetic-endpoint'});
 await transport({...job,auth:randomBytes(16).toString('base64url')});
 const [first,retry,otherDelivery,otherEndpoint,otherSecret]=topics;
 assert.match(first,/^[A-Za-z0-9_-]{32}$/);
 assert.notEqual(first,job.id.replaceAll('-',''));
 assert.equal(retry,first);
 assert.equal(new Set([first,otherDelivery,otherEndpoint,otherSecret]).size,4);
});
