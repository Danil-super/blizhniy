"use client";
import {usePrimaryAccountAuth} from '@/components/auth/AccountAuthProvider';
import {CabinetAuthGate} from '@/components/auth/CabinetAuthGate';
import type {ReactNode} from 'react';
import {PrivateDraftsPanel} from './PrivateDraftsPage';
import {CabinetStart} from '@/components/cabinet/CabinetStart';
/** Primary drafts own their private display boundary and preserve state through session rechecks. */
export function CabinetDraftWorkspace({children,overview=false}:{children:ReactNode;overview?:boolean}){
 const primary=usePrimaryAccountAuth();
 const signedIn=primary?.state==='signed-in'||primary?.state==='admin';
 return primary?<>{overview&&signedIn?<CabinetStart/>:null}<PrivateDraftsPanel listing/></>:<CabinetAuthGate>{children}</CabinetAuthGate>;
}
