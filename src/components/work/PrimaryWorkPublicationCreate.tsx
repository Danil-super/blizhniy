"use client";
import {useEffect,useState} from 'react';
import {usePrimaryAccountAuth} from '@/components/auth/AccountAuthProvider';
import {BackLink} from '@/components/BackLink';
import {FormPanel} from '@/components/FormPanel';
import {WorkPublicationForm} from './WorkPublicationForm';
import {VacancyOrganizationSave} from './VacancyOrganizationSave';
import type {WorkPublicationKind} from '@/lib/work-publication-contract';
import {productionProfile} from '@/lib/client-postgres-profile';
import type {CabinetProfile} from '@/lib/cabinet-profile';
import {vacancyEmployerPrefill,savedEmployerType} from '@/lib/vacancy-employer-defaults';
export function PrimaryWorkPublicationCreate({kind}:{kind:WorkPublicationKind}){
 const auth=usePrimaryAccountAuth(),owner=auth?.state==='signed-in'||auth?.state==='admin'?auth.userId:null;
 // PublicationAuthGate retains the same component while a known owner is rechecked.
 // Its keyed private boundary destroys this buffer on a confirmed account change.
 const [scope]=useState(owner);
 const [saved,setSaved]=useState<{profile:CabinetProfile;revision:string|null}|null>();
 useEffect(()=>{
  if(kind!=='vacancy'||!scope||owner!==scope||saved!==undefined)return;
  const controller=new AbortController();
  void productionProfile.read(scope,{signal:controller.signal}).then(({profile,revision})=>{
   if(!controller.signal.aborted)setSaved({profile,revision});
  }).catch(()=>{
   if(!controller.signal.aborted)setSaved(null);
  });
  return ()=>controller.abort();
 },[kind,owner,saved,scope]);
 const savedProfile=saved?.revision?saved.profile:undefined;
 const saveOrganization=kind==='vacancy'&&scope&&saved?<VacancyOrganizationSave owner={scope} profile={saved.profile} onSaved={setSaved}/>:undefined;
 return <main className="page-container py-6">
  <BackLink fallbackHref="/razmestit" className="mb-4 inline-flex items-center gap-2 text-sm font-bold text-[#b42318]" />
  <FormPanel title={kind==='vacancy'?'Разместить вакансию':'Разместить заказ'}>
  {scope?<WorkPublicationForm key={scope} owner={scope} kind={kind} saveOrganization={saveOrganization} preferredEmployer={savedProfile?savedEmployerType(savedProfile):undefined} employerPrefill={savedProfile?vacancyEmployerPrefill(savedProfile):undefined} hostedTest={owner===scope&&auth?.workPublicationTest===true}/>:<p role="status">Проверяем вход…</p>}
 </FormPanel></main>;
}
