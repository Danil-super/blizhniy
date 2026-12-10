import {parseWorkPublicationForm,WorkPublicationInputError,type WorkPublicationKind} from './work-publication-contract.ts';
import {readPublicationAddress} from './publication-form-address.ts';

import type {VacancyEmployerInput} from './vacancy-checkout-validation';

const social=(value:string)=>value.startsWith('@')?`https://t.me/${value.slice(1)}`:value;
const isEmail=(value:string)=>value.includes('@')&&!value.startsWith('@')&&!/^https?:/i.test(value);
export function readVacancyEmployerFormData(data:FormData):VacancyEmployerInput {
 const read=(name:string)=>String(data.get(name)??'').trim();
 const selected=read('employerType')||'organization';
 const employerType=selected==='private'?'person':selected;
 if(employerType!=='organization'&&employerType!=='ip'&&employerType!=='person')throw new WorkPublicationInputError();
 const secondary=read('emailOrMessenger'),secondaryIsEmail=isEmail(secondary);
 return {employerType,organization:read('organization')||null,inn:read('inn'),ogrn:read('ogrn'),ogrnip:read('ogrnip'),
  contactPerson:read('contactPerson')||null,contactPhone:read('phone')||null,email:(secondaryIsEmail?secondary:read('email'))||null,
  messengerUrl:social((!secondaryIsEmail&&secondary)||read('messengerUrl'))||null,website:social(read('website'))||null};
}

export function readWorkPublicationFormData(kind:WorkPublicationKind,data:FormData){
 const read=(name:string)=>String(data.get(name)??'').trim();
 const secondary=read('emailOrMessenger');
 const amount=read(kind==='vacancy'?'salary':'budget').replace(/\s/g,'').replace(',','.');
 const common={kind,title:read('title'),description:String(data.get('description')??''),cityName:(read('location')||read('city')).split(',')[0].trim()||null,
  professionName:read('profession')||null,...(read('professionId')?{professionId:read('professionId')}:{}),district:read('district')||null,
  ...readPublicationAddress(data),contactPhone:read('phone')||null,
  messengerUrl:social((!isEmail(secondary)&&secondary)||read('messengerUrl'))||null,placementRightConfirmed:['1','on'].includes(read('placementRightConfirmed'))};
 return parseWorkPublicationForm(kind,kind==='workRequest'?{...common,budget:amount||null}:{...common,...readVacancyEmployerFormData(data),
  salary:amount||null,requirements:read('requirements')||null,responsibilities:read('responsibilities')||null,
  conditions:read('conditions')||null,schedule:read('schedule')||null,workFormat:read('workFormat')||null});
}
