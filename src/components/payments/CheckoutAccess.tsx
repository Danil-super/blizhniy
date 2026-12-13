'use client';

import {usePrimaryAccountAuth} from '@/components/auth/AccountAuthProvider';
import {LocalAccountForm} from '@/components/auth/LocalAccountForm';
import {notifyAccountSessionChange} from '@/lib/local-account';

// Keep #checkout in this tab while the owner signs in. It must not be sent
// as a return URL or discarded before the original attempt is checked.
export function CheckoutAccess({denied,signIn}:{denied?:string;signIn:string}){
 const auth=usePrimaryAccountAuth();
 if(denied)return <p role="status" className="text-sm text-slate-700">{denied}</p>;
 if(auth?.state==='signed-out')return <>
  <p className="mb-3 text-sm text-slate-700">{signIn}</p>
  <LocalAccountForm production headingLevel="h2"/>
 </>;
 if(!auth||auth.state==='unavailable')return <div role="status" className="text-sm text-slate-700">
  <p>Не удалось проверить вход. Данные оплаты временно скрыты.</p>
  <button type="button" className="inline-action mt-3 min-h-11" onClick={()=>notifyAccountSessionChange(false)}>Повторить проверку входа</button>
 </div>;
 return <p role="status" className="text-sm text-slate-700">Проверяем вход. Данные оплаты временно скрыты.</p>;
}
