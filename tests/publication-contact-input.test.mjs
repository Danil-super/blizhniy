import assert from 'node:assert/strict';
import {test} from 'node:test';
import {cabinetFieldIssue} from '../src/lib/cabinet-form-validation.ts';
import {parseListingFormDraft} from '../src/lib/listing-form-contract.ts';
import {parseWorkPublicationForm} from '../src/lib/work-publication-contract.ts';
import {parseServicePublicationForm} from '../src/lib/service-publication-contract.ts';
import {loadProfileModule} from './production-profile-module.mjs';

const {parseProductionProfile} = loadProfileModule('postgres-profile');
const forms = {
  listing: (data,write) => parseListingFormDraft({kind:'prodam',...data},write),
  vacancy: (data,write) => parseWorkPublicationForm('vacancy',data,write),
  order: (data,write) => parseWorkPublicationForm('workRequest',data,write),
  specialist: (data,write) => parseServicePublicationForm('specialist',data,write),
  fair: (data,write) => parseServicePublicationForm('fair',data,write),
};
const wrongPhones = ['+7999123456','+89991234567','+4999123456','7 (999 123-45-67','8 999) 1234567','+7 () 9991234567'];
const phones = ['','9991234567','8 (999) 123-45-67','+7-(999)-123-45-67','79991234567'];
const wrongEmails = ['.name@example.ru','name.@example.ru','a..b@example.ru','a@.example.ru','a@example..ru','a@-example.ru','a@example-.ru','a@example.ru.','a@bad_domain.ru','a@exam\u200bple.ru','a@'+ 'a'.repeat(64)+'.ru'];
const emails = ['','name+tag@example.ru','john.o\'connor@sub-domain.example.ru','mail@пример.рф'];

test('forms and organization settings agree about optional phone and email syntax',()=>{
  for (const [names,field,invalid,valid] of [
    [['phone','contactPhone','organizationPhone'],'organizationPhone',wrongPhones,phones],
    [['email','organizationEmail'],'organizationEmail',wrongEmails,emails],
  ]) {
    for (const value of invalid) {
      for (const name of names) assert.ok(cabinetFieldIssue(name,value),name+' '+value);
      assert.throws(()=>parseProductionProfile({[field]:value}),value);
    }
    for (const value of valid) {
      for (const name of names) assert.equal(cabinetFieldIssue(name,value),'',name+' '+value);
      assert.equal(parseProductionProfile({[field]:value})[field],value);
    }
  }
});

for (const [kind,parse] of Object.entries(forms)) test(kind+' validates new contacts without losing older snapshots',()=>{
  for (const contactPhone of wrongPhones) assert.throws(()=>parse({contactPhone},true),contactPhone);
  for (const contactPhone of phones) assert.equal(parse({contactPhone},true).contactPhone,contactPhone||null);
  assert.equal(parse({contactPhone:'+7999123456'},false).contactPhone,'+7999123456');
  if (kind==='listing'||kind==='order') return;
  for (const email of wrongEmails) assert.throws(()=>parse({email},true),email);
  for (const email of emails) assert.equal(parse({email},true).email,email||null);
  assert.equal(parse({email:'a..b@example.ru'},false).email,'a..b@example.ru');
});
