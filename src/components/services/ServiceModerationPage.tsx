"use client";
import {useState} from 'react';import {AdminWorkspaceShell} from '@/components/admin/AdminShell';
import {usePrimaryAccountAuth} from '@/components/auth/AccountAuthProvider';
import type {ServicePublicationKind} from '@/lib/service-publication-contract';
import {ServiceModerationWorkspace} from './ServiceModerationWorkspace';import {serviceFormLabels} from './ServicePublicationForm';
export function ServiceModerationPage({kind}:{kind:ServicePublicationKind}){
 const auth=usePrimaryAccountAuth(),actor=auth?.state==='admin'?auth.userId:null,[scope,setScope]=useState(actor);
 if(actor&&actor!==scope)setScope(actor);if((auth?.state==='signed-out'||auth?.state==='signed-in')&&scope)setScope(null);const visible=!!actor&&actor===scope;
 const activeHref={specialist:'/admin/specialisty',fair:'/admin/fair-applications',marquee:'/admin/ad-marquee'}[kind];
 return <AdminWorkspaceShell recheckModerator activeHref={activeHref} title={kind==='marquee'?'Бегущая строка':serviceFormLabels[kind]} description={kind==='marquee'?'Сообщения сайта и рекламные публикации.':'Модерация материалов: проверяйте форму, фотографии и контакты автора.'}>
  {scope&&<ServiceModerationWorkspace key={`${scope}:${kind}`} actor={scope} kind={kind} visible={visible}/>}
 </AdminWorkspaceShell>;
}
