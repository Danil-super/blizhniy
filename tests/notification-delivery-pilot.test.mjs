import assert from 'node:assert/strict';
import {test} from 'node:test';
import {runBusinessEmailBatch} from '../src/lib/business-email-worker.ts';
import {parseNotificationWorkerArgs} from '../src/lib/notification-delivery-pilot.ts';
import {runPushDeliveryBatch} from '../src/lib/push-delivery-worker.ts';

const target = 'a0000000-0000-4000-8000-000000000001';
const other = '10000000-0000-4000-8000-000000000002';
const channels = [
 {name: 'Email', run: (db, send, id) => runBusinessEmailBatch(db, {send}, undefined, id),
  job: {recipient: 'pilot@example.invalid'}},
 {name: 'Push', run: (db, send, id) => runPushDeliveryBatch(db, send, undefined, id),
  job: {endpoint: 'https://example.invalid/pilot'}},
];

test('worker arguments never interpret a malformed pilot command as regular delivery', () => {
 assert.deepEqual(parseNotificationWorkerArgs(['--check']), {mode: '--check', targetId: undefined});
 assert.deepEqual(parseNotificationWorkerArgs(['--run']), {mode: '--run', targetId: undefined});
 assert.deepEqual(parseNotificationWorkerArgs(['--run-pilot', target.toUpperCase()]),
  {mode: '--run-pilot', targetId: target});
 for (const args of [[], ['--run', target], ['--run-pilot'], ['--run-pilot', 'invalid'], ['--run-pilot', target, other]]) {
  assert.throws(() => parseNotificationWorkerArgs(args));
 }
});

for (const {name, run, job} of channels) {
 test(`${name} pilot requires a transaction before touching the queue`, async () => {
  const db = {async query() {assert.fail('pilot must not query outside a transaction');}};
  await assert.rejects(run(db, async () => assert.fail('pilot must not send'), target), /requires a database transaction/);
 });

 test(`${name} pilot commits only the chosen claim before one send and finish`, async () => {
  const steps = [];
  let claim;
  const db = {
   async transaction(work) {
    const result = await work({async query(text, values) {
     assert.match(text, /claim_/);
     [claim] = values;
     steps.push('claim');
     return {rows: [{id: target, ...job}]};
    }});
    steps.push('commit');
    return result;
   },
   async query(text, values) {
    assert.match(text, /finish_/);
    assert.deepEqual(values.slice(0, 3), [target, claim, 'accepted']);
    steps.push('finish');
    return {rows: [{state: 'accepted'}]};
   },
  };
  const receipt = await run(db, async message => {
   assert.equal(message.id, target);
   steps.push('send');
   return {code: 'accepted', delay: 0};
  }, target.toUpperCase());
  assert.deepEqual(steps, ['claim', 'commit', 'send', 'finish']);
  assert.deepEqual(receipt, {recovered: 0, outcomes: {accepted: 1}});
 });

 test(`${name} pilot rolls back mismatched claims and sends nothing after failed commit`, async () => {
  for (const id of [other, target, undefined]) {
   let rolledBack = false;
   const db = {
    async transaction(work) {
     try {
      await work({async query() {return {rows: id ? [{id, ...job}] : []};}});
      throw new Error('Commit acknowledgement lost');
     } catch (error) {
      rolledBack = true;
      throw error;
     }
    },
    async query() {assert.fail('pilot must not sweep or finish');},
   };
   await assert.rejects(run(db, async () => assert.fail('pilot must not send'), target),
    id === undefined ? /not claimable/ : id === other ? /outside pilot scope/ : /Commit acknowledgement lost/);
   assert.equal(rolledBack, true);
  }
 });
}
