"use client";

import Link from "next/link";
import { ReactNode, useEffect, useState } from "react";
import { useAdminAccess } from "@/components/auth/useAdminAccess";

// Preserve a mounted editor during a session change, but never show its data
// or multiple competing sign-in prompts while the account is unresolved.
export function AdminSessionBoundary({ children }: { children: ReactNode }) {
  const {state} = useAdminAccess();
  const [delayed, setDelayed] = useState(false);
  useEffect(() => {
    if (state !== "loading") {
      setDelayed(false);
      return;
    }
    const timer = window.setTimeout(() => setDelayed(true), 800);
    return () => window.clearTimeout(timer);
  }, [state]);
  if (state !== "loading" && state !== "admin") {
    return <main data-admin-workspace className="page-container py-8"><AdminAuthGate>{null}</AdminAuthGate></main>;
  }
  // Show one notice only for a slow check. Never expose a previous actor's work.
  return <>
    {delayed && state === "loading" && <p className="page-container py-8" role="status">Проверяем права. Данные модерации временно скрыты.</p>}
    <div hidden={state === "loading"} inert={state === "loading"} aria-busy={state === "loading"}>{children}</div>
  </>;
}

export function AdminAuthGate({ children }: { children: ReactNode }) {
  const { state, message } = useAdminAccess();

  if (state === "admin") {
    return <>{children}</>;
  }

  if (state === "loading") {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-6 text-sm font-semibold text-slate-600 shadow-card">
        Загрузка…
      </div>
    );
  }

  const title = state === "error" ? "Проверка сессии недоступна" : state === "signed-out" ? "Нужно войти" : "Доступ администратора не подтверждён.";
  const text =
    state === "signed-out"
      ? "Админка доступна только авторизованным администраторам."
      : state === "error"
        ? message
        : "У этого аккаунта нет роли администратора.";

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-card">
      <h2 className="text-xl font-bold text-[#060b27]">{title}</h2>
      <p className="mt-3 leading-7 text-slate-600">{text}</p>
      <div className="mt-5 flex flex-wrap gap-3">
        {state === "error" ? <button type="button" onClick={() => window.location.reload()} className="inline-flex h-11 items-center justify-center rounded-lg bg-[#0875d1] px-6 font-bold text-white">
          Повторить проверку
        </button> : <Link href="/auth" className="inline-flex h-11 items-center justify-center rounded-lg bg-[#0875d1] px-6 font-bold text-white">
          Войти
        </Link>}
        <Link href="/cabinet" className="inline-flex h-11 items-center justify-center rounded-lg border border-slate-300 bg-white px-6 font-bold text-slate-700">
          В кабинет
        </Link>
      </div>
    </div>
  );
}
