import assert from 'node:assert/strict';import {test} from 'node:test';
import {ListingFormClientError} from '../src/lib/client-listing-form.ts';
import {createListingFormSave} from '../src/lib/listing-form-save.ts';
import {parseListingFormDraft} from '../src/lib/listing-form-contract.ts';
const owner='11111111-1111-4111-8111-111111111111',id='22222222-2222-4222-8222-222222222222';
test('a valid-shaped but different write reply remains unknown, never silently reports captured data saved',async()=>{
 const save=createListingFormSave(owner,{kind:'prodam',title:'Не потерять'},[],{create:async()=>({id,revision:'1'}),upload:async()=>assert.fail(),
  write:async()=>({id,revision:'2',form:parseListingFormDraft({kind:'prodam',title:'Другой текст'}),photos:[]}),read:async()=>assert.fail()});
 await assert.rejects(save.save());assert.equal(save.completed,null);assert.equal(save.uncertain,true);
});
test('full form retains stable create/upload intents across lost replies and never repeats an unknown full write',async()=>{
 let creates=0,uploads=0,writes=0,creation,intent,stored;const file=new Blob(['synthetic'],{type:'image/png'}),form=parseListingFormDraft({kind:'prodam',title:'Тест'});
 const save=createListingFormSave(owner,form,[file],{create:async(user,key)=>{assert.equal(user,owner);if(creation)assert.equal(key,creation);creation=key;if(++creates===1)throw Error('Lost create');return{id,revision:'1'};},
  upload:async(user,key)=>{if(intent)assert.equal(key,intent);intent=key;if(++uploads===1)throw Error('Lost upload');return{id,mimeType:'image/webp',width:1,height:1,size:12};},
  write:async(user,key,revision,payload)=>{writes++;assert.equal(revision,'1');stored={id,revision:'2',form:payload,photos:[{id,mimeType:'image/webp',width:1,height:1,size:12}]};throw Error('Lost write');},read:async()=>stored});
 await assert.rejects(save.save());await assert.rejects(save.save());await assert.rejects(save.save());assert.equal(save.uncertain,true);
 await assert.rejects(save.save());assert.equal(writes,1);await save.readback();assert.equal(save.completed.revision,'2');assert.equal(writes,1);assert.equal(uploads,2);
});
test('different readback requires an explicit choice, then uses exact new CAS without discarding captured form',async()=>{
 let writes=0;const form=parseListingFormDraft({kind:'prodam',title:'Мой текст'}),save=createListingFormSave(owner,form,[],{
  create:async()=>({id,revision:'1'}),upload:async()=>assert.fail(),read:async()=>({id,revision:'9007199254740993',form:parseListingFormDraft({kind:'prodam',title:'Другой текст'}),photos:[]}),
  write:async(user,key,revision,payload)=>{if(++writes===1)throw Error('Conflict');assert.equal(revision,'9007199254740993');assert.equal(payload.title,'Мой текст');return{id,revision:'9007199254740994',form:payload,photos:[]};}});
 await assert.rejects(save.save());await save.readback();await assert.rejects(save.save());save.acceptRemoteRevision();assert.equal((await save.save()).revision,'9007199254740994');
});

test('offline edit can retry the unchanged draft, but still checks the revision on that retry',async()=>{
 const initial={id,revision:'4',form:parseListingFormDraft({kind:'prodam',title:'Исходный текст'}),photos:[]};
 let stored=initial;
 const revisions=[];
 const save=createListingFormSave(owner,{kind:'prodam',title:'Моя правка'},[],{
  read:async()=>stored,
  write:async(_owner,_id,revision)=>{revisions.push(revision);throw Error('No acknowledgement');},
 },initial);
 await assert.rejects(save.save());await save.readback();
 assert.equal(save.uncertain,false);assert.equal(save.completed,null);
 assert.deepEqual(revisions,['4']);
 stored={...initial,revision:'5',form:parseListingFormDraft({kind:'prodam',title:'Другая правка'})};
 await assert.rejects(save.save());await save.readback();
 assert.equal(save.uncertain,true);await assert.rejects(save.save());
 assert.deepEqual(revisions,['4','4']);
});

test('editing after a definite rejection reuses the known draft without creating another one',async()=>{
 const owner='10000000-0000-4000-8000-000000000001',id='20000000-0000-4000-8000-000000000001';
 let creates=0,writes=0;
 const dependencies={
  async create(){creates++;return{id,revision:'1'};},
  async upload(){throw Error('No uploads expected');},
  async read(){throw Error('No readback needed after a documented rejection');},
  async write(_owner,target,revision,form){writes++;assert.equal(target,id);assert.equal(revision,'1');
   if(writes===1)throw new ListingFormClientError('INVALID_INPUT');return{id,revision:'2',form,photos:[]};},
 };
 const first=createListingFormSave(owner,{kind:'prodam',title:'Требуется исправление'},[],dependencies);
 await assert.rejects(first.save());
 assert.equal(first.writeRejected,true);
 assert.equal(first.uncertain,false);
 const next=createListingFormSave(owner,{kind:'prodam',title:'Исправленное объявление'},[],dependencies,undefined,undefined,first.target);
 assert.equal((await next.save()).form.title,'Исправленное объявление');
 assert.equal(creates,1);
 assert.equal(writes,2);
});

for(const code of ['INVALID_INPUT','RATE_LIMITED'])test('an edit with a lost reply stays recoverable after a stale read and '+code,async()=>{
 const initial={id,revision:'2',form:parseListingFormDraft({kind:'prodam',title:'До правки'}),photos:[]};
 const changed={...initial.form,title:'После правки'};
 let writes=0,stored=initial;
 const attempt=createListingFormSave(owner,changed,[],{
  read:async()=>stored,
  write:async()=>{
   if(++writes===1)throw Error('lost');
   throw new ListingFormClientError(code);
  },
 },initial);
 await assert.rejects(attempt.save(),/lost/);
 assert.equal(await attempt.readback(),initial);
 await assert.rejects(attempt.save(),ListingFormClientError);
 assert.equal(attempt.writeRejected,false);
 assert.equal(attempt.uncertain,true);
 await assert.rejects(attempt.save(),/проверьте сохранённую версию/);
 stored={...initial,revision:'3',form:changed};
 await attempt.readback();
 assert.equal(attempt.completed,stored);
 assert.equal(writes,2);
});
