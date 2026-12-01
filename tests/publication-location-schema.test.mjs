import assert from 'node:assert/strict';
import {test} from 'node:test';
import {formModule} from './listing-form-module.mjs';

const {hasLocationWithdrawalSchema} = formModule('publication-location-withdrawal');
const variable = 'BLIZHNIY_PUBLICATION_LOCATION_WITHDRAWALS';

test('location withdrawal detects a live install across transactions and only remembers presence', async () => {
  const before = process.env[variable];
  const database = {};
  let probes = 0;
  const transaction = rows => ({query: async () => {probes++; return {rows};}});
  try {
    delete process.env[variable];
    assert.equal(await hasLocationWithdrawalSchema(transaction([]), database), false);
    process.env[variable] = 'required';
    await assert.rejects(hasLocationWithdrawalSchema(transaction([]), database), /Required location withdrawal schema unavailable/);
    assert.equal(await hasLocationWithdrawalSchema(transaction([{installed: true}]), database), true);
    assert.equal(await hasLocationWithdrawalSchema(transaction([]), database), true);
    assert.equal(probes, 3);
    await assert.rejects(hasLocationWithdrawalSchema(transaction([]), {}), /Required location withdrawal schema unavailable/);
  } finally {
    if (before === undefined) delete process.env[variable];
    else process.env[variable] = before;
  }
});

test('location withdrawal rejects invalid presence results', async () => {
  for (const rows of [[{}], [{installed: false}], [{installed: true}, {installed: true}]]) {
    await assert.rejects(hasLocationWithdrawalSchema({query: async () => ({rows})}), /Publication privacy capability unavailable/);
  }
});
