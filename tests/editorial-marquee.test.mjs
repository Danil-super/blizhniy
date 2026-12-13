import {test} from 'node:test';
import assert from 'node:assert/strict';
import {initialMarquee,parseEditorialVersion,editorialSlots} from '../src/lib/editorial-marquee.ts';

test('editorial messages preserve selection, order, empty state and priority of paid slots',()=>{
 assert.deepEqual(parseEditorialVersion(initialMarquee),initialMarquee);
 const messages=[' Первое  сообщение ','Скрыто','Последнее'].map((text,index)=>({text,enabled:index!==1}));
 const edition=parseEditorialVersion({revision:2,messages});
 assert.deepEqual(editorialSlots(edition,0),['Первое сообщение','Последнее']);
 assert.deepEqual(editorialSlots(edition,1),[]);
 assert.deepEqual(editorialSlots(parseEditorialVersion({revision:3,messages:[]}),0),[]);
});

test('reject invalid, duplicated and excessive marquee messages',()=>{
 const check=messages=>parseEditorialVersion({messages,revision:0});
 for(const text of ['','   ','<b>Текст</b>','Новая\nстрока','а'.repeat(161)])assert.throws(()=>check([{text,enabled:true}]));
 for(const count of [6,21])assert.throws(()=>check(Array.from({length:count},(_,i)=>({text:String(i),enabled:count===6}))));
 assert.throws(()=>check([{text:'Слово',enabled:true},{text:'слово ',enabled:false}]));
 assert.throws(()=>check([{text:'Test',enabled:'true'}]));
 assert.throws(()=>parseEditorialVersion({...initialMarquee,revision:-1}));
});
