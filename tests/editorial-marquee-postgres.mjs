// Synthetic disposable PG18 only. No persistent DB, dotenv or real provider.
import assert from 'node:assert/strict';import {test} from 'node:test';import {execFile} from 'node:child_process';import {promisify} from 'node:util';
import {randomBytes,randomUUID} from 'node:crypto';import {readFile} from 'node:fs/promises';import pg from 'pg';
const run=promisify(execFile),image='postgres@sha256:77f585114c32fbca283dc835b0596f4e52b51b4c6662d7810b2f4084f60a1873';
const name='blizhniy-marquee-'+randomBytes(8).toString('hex'),password=randomBytes(24).toString('hex');
const docker=async args=>(await run('docker',['--host','unix:///var/run/docker.sock',...args],{env:{PATH:process.env.PATH,LANG:'C.UTF-8',POSTGRES_PASSWORD:password},timeout:20000,maxBuffer:1024*1024})).stdout.trim();
import {readEditorialVersion,saveEditorialVersion} from '../src/lib/postgres-editorial-marquee.ts';
test('site messages are durable, scoped and reject concurrent overwrites',{timeout:60000},async()=>{
 let container,admin;
 try{
  container=await docker(['run','--detach','--pull','never','--name',name,'--label','blizhniy.marquee='+name,'--memory','512m','--cpus','1','--tmpfs','/var/lib/postgresql:rw,size=268435456','--publish','127.0.0.1::5432','--env','POSTGRES_PASSWORD','--env','POSTGRES_DB=blizhniy_test',image]);
  const meta=JSON.parse(await docker(['inspect',container]))[0];assert.equal(meta.Id,container);assert.equal(meta.Config.Image,image);assert.equal(meta.Config.Labels['blizhniy.marquee'],name);
  const binding=meta.NetworkSettings.Ports['5432/tcp'][0];assert.equal(binding.HostIp,'127.0.0.1');const until=Date.now()+20000;
  for(;;){try{await docker(['exec',container,'pg_isready','-h','127.0.0.1','-U','postgres','-d','blizhniy_test']);break;}catch{assert.ok(Date.now()<until);}await new Promise(resolve=>setTimeout(resolve,100));}
  const config={host:'127.0.0.1',port:Number(binding.HostPort),database:'blizhniy_test',user:'postgres',password,ssl:false,connectionTimeoutMillis:3000};admin=new pg.Pool({...config,max:5});
  assert.match((await admin.query('show server_version')).rows[0].server_version,/^18\.6/);
  await admin.query('create role blizhniy_runtime');
  assert.equal(await readEditorialVersion(admin),null);
  await admin.query(await readFile(new URL('../database/candidates/0110-editorial-marquee.sql',import.meta.url),'utf8'));
  const client=await admin.connect();
  try{
   await client.query('set role blizhniy_runtime');
   const original=await readEditorialVersion(client);
   assert.equal(original.revision,0);
   const next={revision:0,messages:[{text:'Новости региона',enabled:true}]};
   const results=await Promise.all([saveEditorialVersion(client,randomUUID(),next),saveEditorialVersion(admin,randomUUID(),next)]);
   assert.equal(results.filter(Boolean).length,1);
   assert.equal(await saveEditorialVersion(client,randomUUID(),original),null);
   assert.deepEqual(await readEditorialVersion(client),{...next,revision:1});
   assert.deepEqual(await saveEditorialVersion(client,randomUUID(),{revision:1,messages:[]}),{revision:2,messages:[]});
   assert.deepEqual(await readEditorialVersion(client),{revision:2,messages:[]});
   for(const sql of ['select actor_id from','delete from'])await assert.rejects(client.query(sql+' app_editorial.marquee_versions'),{code:'42501'});
  }finally{client.release(true);}
 }finally{
  await admin?.end();
  if(container)await docker(['rm','-f',container]);
 }
});
