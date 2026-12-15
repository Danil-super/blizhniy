"use client";
import {useState} from 'react';

import {AdminWorkspaceShell} from '@/components/admin/AdminShell';
import {usePrimaryAccountAuth} from '@/components/auth/AccountAuthProvider';
import {WorkModerationWorkspace} from './WorkModerationWorkspace';
export function WorkModerationPage({activeHref='/admin/vakansii'}:{activeHref?:string}){
 const auth=usePrimaryAccountAuth(),actor=auth?.state==='admin'?auth.userId:null,[scope,setScope]=useState(actor);
 if(actor&&actor!==scope)setScope(actor);if((auth?.state==='signed-out'||auth?.state==='signed-in')&&scope)setScope(null);
 const visible=!!actor&&actor===scope;
 return <AdminWorkspaceShell recheckModerator activeHref={activeHref} title="Вакансии и заказы на модерации" description="Проверяйте публикации и принимайте решение без перехода в отдельную админку.">
  {scope&&<WorkModerationWorkspace key={scope} actor={scope} visible={visible}/>}
 </AdminWorkspaceShell>;
}
