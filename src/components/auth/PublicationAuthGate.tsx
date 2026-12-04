"use client";

import { Fragment, ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AuthForm } from "@/components/auth/AuthForm";
import { useAuthState } from "@/components/auth/useAuthState";
import { usePrimaryAccountAuth } from "@/components/auth/AccountAuthProvider";
import { LocalAccountForm } from "@/components/auth/LocalAccountForm";
import Link from "next/link";
import {notifyAccountSessionChange} from '@/lib/local-account';

type PublicationAuthGateProps = {
  children: ReactNode;
  title?: string;
  preserveDraftDuringRecheck?: boolean;
  expectedOwnerId?:string;
};

function PlacementLogin() {
  const linkStyle = "inline-flex min-h-11 items-center text-sm font-semibold text-blue-700 underline";
  return <>
    <LocalAccountForm production headingLevel="h2" />
    <nav aria-label="Помощь со входом" className="mt-3 flex flex-wrap gap-x-5">
      <a href="/auth/register" target="_blank" rel="noopener noreferrer" className={linkStyle}>
        Зарегистрироваться<span className="sr-only"> (в новой вкладке)</span>
      </a>
      <a href="/auth/recover" target="_blank" rel="noopener noreferrer" className={linkStyle}>
        Забыли пароль?<span className="sr-only"> (в новой вкладке)</span>
      </a>
    </nav>
  </>;
}

// Keep unsaved fields mounted for their owner, outside the document during a session check.
function DraftFields({children, visible}: {children: ReactNode; visible: boolean}) {
  const host = useRef<HTMLDivElement>(null);
  const [fields] = useState(() => document.createElement("div"));
  useLayoutEffect(() => {
    if (visible) host.current?.appendChild(fields);
    return () => fields.remove();
  }, [fields, visible]);
  return <div ref={host} data-publication-session-retry={visible ? "" : undefined}>{createPortal(children, fields)}</div>;
}

function PrimaryDraftGate({children,title,expectedOwnerId}:{children:ReactNode;title:string;expectedOwnerId?:string}){
  const auth=usePrimaryAccountAuth(),owner=auth?.state==='signed-in'||auth?.state==='admin'?auth.userId:null;
  const [scopeOwner,setScopeOwner]=useState(owner);
  if(owner&&owner!==scopeOwner)setScopeOwner(owner);
  if(auth?.state==='signed-out'&&scopeOwner)setScopeOwner(null);
  const visible=owner!==null&&owner===scopeOwner;
  if(owner&&expectedOwnerId&&owner!==expectedOwnerId)return <main className="page-container py-10"><p role="alert">Аккаунт изменился. Откройте своё объявление из личного кабинета.</p><Link href="/cabinet/obyavleniya">Мои объявления</Link></main>;
  if (!scopeOwner && auth?.state === 'unavailable') {
    // No editor is mounted yet. Reload also recovers when the auth provider could not initialize.
    return <main className="page-container py-10"><section className="mx-auto max-w-2xl">
      <h1 className="mb-5 text-2xl font-bold">{title}</h1>
      <p role="alert">Не удалось проверить вход.</p>
      <button type="button" className="mt-3 min-h-11 font-semibold text-blue-700 underline" onClick={() => window.location.reload()}>
        Повторить проверку входа
      </button>
    </section></main>;
  }
  if(!scopeOwner)return <main className="page-container py-10"><section className="mx-auto max-w-2xl"><h1 className="mb-5 text-2xl font-bold">{title}</h1>
    {auth?.state==='signed-out'?<PlacementLogin/>:<p role="status">Проверяем вход…</p>}</section></main>;
  return <>{!visible&&<div className="page-container py-6">
    <div role="status" className="max-w-2xl rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-700">
      {auth?.state==='unavailable'?<>
        <p>Не удалось проверить сессию. Введённые данные остались в этой вкладке.</p>
        <button type="button" className="mt-2 min-h-11 font-semibold text-blue-700 underline" onClick={()=>notifyAccountSessionChange(false)}>Повторить проверку входа</button>
      </>:<p>Проверяем вход. Заполненная форма скрыта до подтверждения аккаунта.</p>}
    </div>
  </div>}
    <DraftFields key={scopeOwner} visible={visible}>{children}</DraftFields></>;
}

export function PublicationAuthGate({ children, title = "Войдите, чтобы разместить публикацию",preserveDraftDuringRecheck=false,expectedOwnerId }: PublicationAuthGateProps) {
  const { state, userId } = useAuthState();
  const primary = usePrimaryAccountAuth();
  const [returnHref, setReturnHref] = useState("/cabinet");

  useEffect(() => {
    setReturnHref(`${window.location.pathname}${window.location.search}`);
  }, []);

  if(primary&&preserveDraftDuringRecheck)return <PrimaryDraftGate title={title} expectedOwnerId={expectedOwnerId}>{children}</PrimaryDraftGate>;

  if ((state === "signed-in" || state === "admin") && userId) {
    return <Fragment key={userId}>{children}</Fragment>;
  }

  if (state === "unavailable") return <main className="page-container py-10"><div role="alert" className="rounded-xl border border-slate-200 bg-white p-6 text-slate-700 shadow-card">
    Не удалось проверить вход. <Link href="/auth" className="font-semibold text-blue-700 underline">Проверить сессию</Link>
  </div></main>;

  if (state === "loading" || state === "signed-in" || state === "admin") {
    return (
      <main className="page-container py-10">
        <div className="rounded-xl border border-slate-200 bg-white p-6 text-sm font-semibold text-slate-600 shadow-card">
          Проверяем вход...
        </div>
      </main>
    );
  }

  return (
    <main className="page-container py-6 sm:py-10">
      <section className="mx-auto min-w-0 max-w-2xl">
        <div className="mb-5 rounded-xl border border-blue-100 bg-blue-50 p-4 sm:p-5">
          <h1 className="text-xl font-bold text-[#060b27] [overflow-wrap:anywhere] sm:text-2xl">{title}</h1>
          <p className="mt-2 text-sm leading-6 text-slate-700 [overflow-wrap:anywhere] sm:text-base sm:leading-7">
            Размещать объявления, вакансии, заказы и заявки могут только зарегистрированные пользователи. После входа вы вернетесь к этой форме.
          </p>
        </div>
        {primary ? <PlacementLogin /> : <AuthForm
          initialMessage="Зарегистрируйтесь или войдите, чтобы продолжить размещение."
          returnHref={returnHref}
          successLinkLabel="Вернуться к размещению"
          successMessage="Готово, возвращаю к размещению..."
        />}
      </section>
    </main>
  );
}
