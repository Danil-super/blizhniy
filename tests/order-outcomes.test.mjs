import assert from 'node:assert/strict';
import {test} from 'node:test';
import {completionChoices, orderFinished} from '../src/lib/work-completion-contract.ts';

test('order progress offers only actions available to each participant',()=>{
 for(const stage of ['in_progress','revision_requested']){
  assert.deepEqual(completionChoices(stage,true),['cancel','fail']);
  assert.deepEqual(completionChoices(stage,false),['submit','decline']);
 }
 assert.deepEqual(completionChoices('review',true),['accept','revise','fail']);
 assert.deepEqual(completionChoices('review',false),[]);
 for(const stage of ['completed','cancelled','not_completed']){
  assert.equal(orderFinished(stage),true);
  assert.deepEqual(completionChoices(stage,true),[]);
  assert.deepEqual(completionChoices(stage,false),[]);
 }
});

test('before 0109 both participants retain their original workflow',()=>{
 for(const stage of ['in_progress','revision_requested']){
  assert.deepEqual(completionChoices(stage,true,false),[]);
  assert.deepEqual(completionChoices(stage,false,false),['submit']);
 }
 assert.deepEqual(completionChoices('review',true,false),['accept','revise']);
 assert.deepEqual(completionChoices('review',false,false),[]);
});
