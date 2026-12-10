import assert from 'node:assert/strict';
import test from 'node:test';
import {showInRecentPaymentJournal} from '../src/lib/admin-payment-journal-contract.ts';

const today = Date.parse('2026-12-10T12:00:00Z');
const old = '2026-11-09T12:00:00Z';
const cutoff = '2026-11-10T12:00:00Z';
const settled = {
  orderStatus:'succeeded', fulfillment:'fulfilled', fulfilledAt:old, capturedAt:old,
  reconciliation:'completed', refund:'none', compensation:'not_applicable',
};

test('completed placement payments leave the recent view 30 days after fulfillment', () => {
  assert.equal(showInRecentPaymentJournal(settled,today),false);
  assert.equal(showInRecentPaymentJournal({...settled,fulfilledAt:cutoff},today),true);
  assert.equal(showInRecentPaymentJournal({...settled,capturedAt:cutoff},today),true);
});

test('older payments with unsettled reconciliation, delivery, compensation or refund remain visible', () => {
  for (const change of [
    {orderStatus:'pending'}, {reconciliation:'blocked'}, {fulfilledAt:null},
    {refund:'pending'}, {refund:'approved'}, {refundAction:{kind:'recover'}}, {compensation:'queued'},
  ]) {
    assert.equal(showInRecentPaymentJournal({...settled,...change},today),true,JSON.stringify(change));
  }
});

test('applied refunds age from the refund date, independent of the payment date', () => {
  const refunded = {...settled,orderStatus:'refunded',refund:'applied'};
  assert.equal(showInRecentPaymentJournal({...refunded,refundedAt:old},today),false);
  assert.equal(showInRecentPaymentJournal({...refunded,refundedAt:cutoff},today),true);
});
