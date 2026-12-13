"use client";
import {useState} from 'react';import {usePrimaryAccountAuth} from '@/components/auth/AccountAuthProvider';
import {ListingModerationWorkspace} from './ListingModerationWorkspace';

/** Private display boundary only; every API operation independently checks the current database role. */
export function PostgresListingModeration(){
 const auth=usePrimaryAccountAuth(),actor=auth?.state==='admin'?auth.userId:null;
 const [scopeActor,setScopeActor]=useState(actor);
 if(actor&&actor!==scopeActor)setScopeActor(actor);
 if((auth?.state==='signed-out'||auth?.state==='signed-in')&&scopeActor)setScopeActor(null);
 const visible=actor!==null&&actor===scopeActor;
 return <>
  {scopeActor&&<ListingModerationWorkspace key={scopeActor} actor={scopeActor} visible={visible}/>}
 </>;
}
