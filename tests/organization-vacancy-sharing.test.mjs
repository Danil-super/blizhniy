import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createDefaultCabinetProfile} from '../src/lib/cabinet-profile.ts';
import {filterOrganizationName,validOrganizationName,validRegistrationNumber,validInn} from '../src/lib/cabinet-field-validation.ts';
import {savedEmployerType,vacancyEmployerPrefill} from '../src/lib/vacancy-employer-defaults.ts';
import {loadLocalPrimaryModule} from '../scripts/local-primary-modules.cjs';
import {readVacancyEmployerFormData} from '../src/lib/work-publication-form-data.ts';
import {parseWorkPublicationForm,publicWorkPublicationForm} from '../src/lib/work-publication-contract.ts';
import {loadProfileModule} from './production-profile-module.mjs';

const {checkVacancyEmployer}=loadLocalPrimaryModule('vacancy-checkout-validation');
const company={name:'ООО «Мастер & Дом»',inn:'1000000002',number:'1000000000000'};
const entrepreneur={name:'Иванов Иван Петрович',inn:'100000000074',number:'100000000000000'};
const owner='11111111-1111-4111-8111-111111111111';
const account={name:'Анна Иванова',email:'account@example.invalid'};
const workContacts={organizationContactPerson:'Мария Петрова',organizationEmail:'work@example.invalid',organizationPhone:'+79990000001'};

test('a saved legal entity or entrepreneur supplies only the matching vacancy type and keeps private employer details out of the public record',()=>{
 for(const [type,employer,numberField] of [['organization',company,'ogrn'],['ip',entrepreneur,'ogrnip']]){
  assert.equal(validInn(employer.inn),true);
  assert.equal(validRegistrationNumber(employer.number),true);
  const profile={...createDefaultCabinetProfile(account),...workContacts,phone:'+79990000002',
   organizationName:employer.name,organizationInn:employer.inn,organizationOgrn:employer.number,
   organizationAddress:'Краснодар, ул. Красная, 10/2',organizationWebsite:'https://example.invalid'};
  const prefill=vacancyEmployerPrefill(profile);
  assert.equal(savedEmployerType(profile),type);
  assert.equal(prefill[type==='ip'?'organization':'ip'].inn,undefined);
  assert.deepEqual(prefill.person,{organization:account.name,phone:profile.phone});
  const data=new FormData();
  for(const [field,value] of Object.entries({...prefill[type],employerType:type,emailOrMessenger:prefill[type].email}))data.set(field,value);
  const vacancy=readVacancyEmployerFormData(data);
  assert.deepEqual(checkVacancyEmployer(vacancy),[]);
  assert.equal(vacancy.organization,employer.name);
  assert.equal(vacancy[numberField],employer.number);
  assert.equal(vacancy.email,workContacts.organizationEmail);
  assert.equal(vacancy.contactPhone,workContacts.organizationPhone);
  assert.equal(vacancy.contactPerson,workContacts.organizationContactPerson);
  const publicData=JSON.stringify(publicWorkPublicationForm(parseWorkPublicationForm('vacancy',vacancy,true)));
  for(const value of [...Object.values(workContacts),employer.inn,employer.number,profile.organizationAddress,account.email]){
   assert.equal(publicData.includes(value),false);
  }
 }
});

test('common organization punctuation survives and unsupported characters fail server validation on new records',()=>{
 assert.equal(filterOrganizationName(company.name+'^💬|'),company.name);
 assert.equal(validOrganizationName(company.name),true);
 assert.equal(validOrganizationName(company.name+'^'),false);
 assert.throws(()=>parseWorkPublicationForm('vacancy',{organization:company.name+'^'},true));
 assert.equal(parseWorkPublicationForm('vacancy',{organization:company.name+'^'}).organization,company.name+'^');
});

test('profile storage rejects mismatched valid identifiers and keeps account identity separate from working contacts',async()=>{
 const {parseProductionProfile,PostgresProfileStore,ProfileInputError}=loadProfileModule('postgres-profile');
 let saved=null,writes=0;
 const db={transaction:work=>work({query:async(sql,values)=>{
  if(sql.startsWith('select u.id'))return {rowCount:1,rows:[{id:owner,role:'user',isBlocked:false,verified:true,authVersion:'0'}]};
  if(sql.startsWith('select token_hash')||sql.startsWith('update app.sessions'))return {rowCount:1,rows:[]};
  if(sql.startsWith('select email'))return {rowCount:1,rows:[{email:account.email}]};
  if(sql.startsWith('select profile'))return {rowCount:saved?1:0,rows:saved?[{profile:saved}]:[]};
  if(sql.startsWith('insert into app.cabinet_profiles')){saved=JSON.parse(values[1]);writes++;return {rowCount:1,rows:[]};}
  throw Error('Unexpected fixture query');
 }})};
 const store=new PostgresProfileStore(db),token='a'.repeat(64);
 const input={name:account.name,phone:'+79990000002',organizationName:company.name,organizationInn:company.inn,...workContacts};
 for(const incompatible of [{organizationOgrn:entrepreneur.number},{organizationName:company.name+'^'}]){
  await assert.rejects(store.write(token,owner,parseProductionProfile({...input,...incompatible}),null),ProfileInputError);
 }
 for(const invalid of [{organizationPhone:'телефон'},{organizationEmail:'email'},{organizationContactPerson:'Мария 1'}]){
  assert.throws(()=>parseProductionProfile({...input,...invalid}),ProfileInputError);
 }
 assert.equal(writes,0);
 const result=await store.write(token,owner,parseProductionProfile({...input,organizationOgrn:company.number}),null);
 assert.equal(writes,1);
 assert.equal(result.profile.email,account.email);
 assert.equal(result.profile.phone,input.phone);
 assert.equal(result.profile.phoneVerified,false);
 assert.equal(result.profile.organizationEmail,workContacts.organizationEmail);
 assert.equal(result.profile.organizationPhone,workContacts.organizationPhone);
});
