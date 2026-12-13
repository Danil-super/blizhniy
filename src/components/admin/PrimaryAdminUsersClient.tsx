"use client";
import {useEffect,useState} from 'react';
import {usePrimaryAccountAuth} from '@/components/auth/AccountAuthProvider';
import {DropdownSelect} from '@/components/DropdownSelect';
import {adminUserDirectory,AdminUserDirectoryClientError} from '@/lib/client-admin-user-directory';
import {notifyAccountSessionChange} from '@/lib/local-account';
import type {AdminUserQuery,AdminUserPage,AdminDirectoryUser} from '@/lib/admin-user-directory-contract';
import {AdminUserAccessPanel} from './AdminUserAccessPanel';
import {AdminPasskeyEnrollmentForm} from './AdminPasskeyEnrollmentForm';

const button='min-h-11 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-bold text-blue-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:opacity-50';
const field='h-12 w-full rounded-lg border border-slate-300 bg-white px-4 text-sm text-slate-950 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600 sm:text-base';
const roleOptions=[{value:'all',label:'Все роли'},{value:'user',label:'Пользователь'},{value:'admin',label:'Администратор'}];
const statusOptions=[{value:'all',label:'Все статусы'},{value:'active',label:'Активен'},{value:'blocked',label:'Заблокирован'},{value:'pending',label:'Ожидает email'}];

function DirectoryPage({input,onNext,onFirst,onRefresh,onManage,onDenied}:{input:AdminUserQuery;onNext:(cursor:AdminUserPage['nextCursor'])=>void;onFirst:()=>void;onRefresh:()=>void;onManage?:(user:AdminDirectoryUser)=>void;onDenied?:(actor:string)=>void}) {
  const [page,setPage]=useState<AdminUserPage|null>(null),[error,setError]=useState(''),[loading,setLoading]=useState(true);
  useEffect(()=>{
    const controller=new AbortController();let active=true;
    setPage(null);setError('');setLoading(true);
    adminUserDirectory.list(input,{signal:controller.signal}).then(value=>{if(active)setPage(value);}).catch(error=>{
      if(!active)return;
      setError(error instanceof AdminUserDirectoryClientError?error.message:'Не удалось загрузить пользователей. Повторите запрос.');
      if(error instanceof AdminUserDirectoryClientError&&['ADMIN_REQUIRED','UNAUTHENTICATED'].includes(error.code)){
        onDenied?.(input.expectedAdminId);
        notifyAccountSessionChange(false);
      }
    }).finally(()=>{if(active)setLoading(false);});
    return ()=>{active=false;controller.abort();};
  },[input,onDenied]);
  return <section aria-label="Список пользователей" aria-busy={loading} className="mt-4">
    <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
      <p className="text-sm text-slate-600">{page?`Показано: ${page.items.length}${page.nextCursor?' · есть ещё':''}`:'Загрузка списка'}</p>
      <button type="button" className={button} disabled={loading} onClick={onRefresh}>Обновить список</button>
    </div>
    {loading&&<p role="status" className="py-6 text-sm text-slate-600">Загружаем пользователей…</p>}
    {error&&<div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800">
      <p>{error}</p><button type="button" className={`${button} mt-3`} onClick={onRefresh}>Повторить загрузку</button>
    </div>}
    {page?.items.length===0&&<p role="status" className="rounded-lg border border-slate-200 bg-white p-6 text-sm text-slate-600">Пользователи не найдены. Измените условия поиска.</p>}
    {page&&page.items.length>0&&<ul tabIndex={0} aria-label="Карточки пользователей" className="admin-card-list admin-card-scroll">{page.items.map(user=>{
      const status=user.isBlocked?'Заблокирован':user.emailVerified?'Активен':'Ожидает email';
      const color=user.isBlocked?'border-red-200 bg-red-50 text-red-800':user.emailVerified?'border-emerald-200 bg-emerald-50 text-emerald-800':'border-amber-200 bg-amber-50 text-amber-900';
      return <li key={user.id} className="flex min-w-0 flex-col rounded-xl border border-slate-200 bg-white p-3 shadow-sm sm:p-4">
        <div className="grid gap-2">
          <div className="min-w-0"><h2 className="break-words font-bold text-slate-950">{user.name||'Имя не указано'}</h2>
            <p className="mt-1 break-all text-xs text-slate-500">ID: {user.id}</p></div>
          <div className="flex flex-wrap gap-1.5"><span className={`rounded-full border px-2 py-0.5 text-xs font-bold ${color}`}>{status}</span>
            <span className="rounded-full border border-blue-200 bg-blue-50 px-2 py-0.5 text-xs font-bold text-blue-800">{user.role==='admin'?'Администратор':'Пользователь'}</span></div>
        </div>
        <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 text-sm">
          <div className="col-span-2 min-w-0"><dt className="text-xs text-slate-500">Email</dt><dd className="mt-1 break-all text-slate-900">{user.email}</dd></div>
          <div><dt className="text-xs text-slate-500">Телефон в профиле</dt><dd className="mt-1 break-words text-slate-900">{user.phone||'Не указан'}</dd></div>
          <div><dt className="text-xs text-slate-500">Дата регистрации</dt><dd className="mt-1 text-slate-900"><time dateTime={user.createdAt}>{new Intl.DateTimeFormat('ru-RU',{dateStyle:'medium',timeZone:'Europe/Moscow'}).format(new Date(user.createdAt))}</time></dd></div>
        </dl>
        {onManage&&user.id!==input.expectedAdminId&&<div className="mt-auto flex justify-end pt-3"><button type="button" id={'user-access-'+user.id} className={button} onClick={()=>onManage(user)}>{user.isBlocked?'Разблокировать':'Управление доступом'}</button></div>}
      </li>;
    })}</ul>}
    <nav aria-label="Страницы пользователей" className="mt-4 flex flex-wrap gap-3">
      {input.cursor&&<button type="button" className={button} disabled={loading} onClick={onFirst}>В начало списка</button>}
      {page?.nextCursor&&<button type="button" className={button} onClick={()=>onNext(page.nextCursor)}>Следующие 25</button>}
    </nav>
  </section>;
}
function UserDirectory({actor,accessManagement=false,passkeyEnrollment=false,onDenied}:{actor:string;accessManagement?:boolean;passkeyEnrollment?:boolean;onDenied:(actor:string)=>void}) {
  const [query,setQuery]=useState('');
  const [input,setInput]=useState<AdminUserQuery>({expectedAdminId:actor,query:'',role:'all',status:'active',cursor:null}),[revision,setRevision]=useState(0);
  const [selected,setSelected]=useState<{id:string;label:string;unblock:boolean}|null>(null);
  useEffect(()=>{
    const search=query.trim();
    const timer=setTimeout(()=>setInput(current=>current.query===search?current:{...current,query:search,cursor:null}),300);
    return ()=>clearTimeout(timer);
  },[query]);
  function applyFilters(change:Partial<Pick<AdminUserQuery,'role'|'status'>>={}){
    setInput(current=>{
      const next={...current,...change,query:query.trim(),cursor:null};
      return !current.cursor&&current.query===next.query&&current.role===next.role&&current.status===next.status?current:next;
    });
  }
  return <div>
    <p className="text-sm leading-6 text-slate-600">Аккаунты сайта. Статус «Активен» означает подтверждённый email и отсутствие блокировки.</p>
    {passkeyEnrollment&&<AdminPasskeyEnrollmentForm/>}
    <form aria-label="Фильтры пользователей" className="mt-4 grid items-end gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:grid-cols-2 lg:grid-cols-[2fr_1fr_1fr]" onSubmit={event=>{event.preventDefault();applyFilters();}}>
      <label className="min-w-0 sm:col-span-2 lg:col-span-1">
        <span className="mb-1 block text-xs font-bold text-slate-600">Поиск</span>
        <input id="admin-user-search" type="search" maxLength={120} value={query} onChange={event=>setQuery(event.target.value)} placeholder="Имя, email, телефон или ID" className={field}/>
      </label>
      <div className="min-w-0">
        <p id="admin-user-role-label" className="mb-1 text-xs font-bold text-slate-600">Роль</p>
        <DropdownSelect labelledBy="admin-user-role-label" options={roleOptions} value={input.role} onValueChange={value=>applyFilters({role:value as AdminUserQuery['role']})}/>
      </div>
      <div className="min-w-0">
        <p id="admin-user-status-label" className="mb-1 text-xs font-bold text-slate-600">Статус</p>
        <DropdownSelect labelledBy="admin-user-status-label" options={statusOptions} value={input.status} onValueChange={value=>applyFilters({status:value as AdminUserQuery['status']})}/>
      </div>
    </form>
    {accessManagement&&selected&&<AdminUserAccessPanel actor={actor} targetId={selected.id} targetLabel={selected.label} unblock={selected.unblock} onChanged={()=>setRevision(value=>value+1)} onClose={()=>{
      setSelected(null);if(typeof document!=='undefined')(document.getElementById('user-access-'+selected.id)??document.getElementById('admin-user-search'))?.focus();
    }}/>}
    <DirectoryPage key={JSON.stringify([input,revision])} input={input} onDenied={onDenied} onRefresh={()=>setRevision(value=>value+1)} onFirst={()=>setInput({...input,cursor:null})} onNext={cursor=>setInput({...input,cursor})}
      onManage={accessManagement?user=>setSelected({id:user.id,label:user.name||user.email,unblock:user.isBlocked}):undefined}/>
    {input.status==='blocked'&&<p className="mt-4 text-sm text-slate-600">Заявки на удаление через поддержку рассматриваются во вкладке «Удаление аккаунтов».</p>}
    {!accessManagement&&<p className="mt-4 text-xs text-slate-500">Служба управления доступом отключена. Для блокировки и разблокировки её нужно подключить на сервере.</p>}
  </div>;
}
export function PrimaryAdminUsersClient({accessManagement=false,passkeyEnrollment=false}:{accessManagement?:boolean;passkeyEnrollment?:boolean}={}) {
  const auth=usePrimaryAccountAuth();
  // Keep only the denied actor across a session recheck. Drop the directory and access panel.
  const [denied,setDenied]=useState<string|null>(null);
  if(auth?.state!=='admin'||!auth.userId)return <p role="status" className="text-sm text-slate-600">{auth?.state==='loading'?'Проверяем права администратора…':'Доступ администратора не подтверждён.'}</p>;
  if(denied===auth.userId)return <section aria-label="Список пользователей">
    <p role="alert" className="text-sm text-red-800">Не удалось подтвердить доступ к списку пользователей.</p>
    <button className={`${button} mt-3`} type="button" onClick={()=>setDenied(null)}>Повторить загрузку</button>
  </section>;
  return <UserDirectory key={auth.userId} actor={auth.userId} onDenied={setDenied} accessManagement={accessManagement} passkeyEnrollment={passkeyEnrollment}/>;
}
