"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { LocalAccountError, localAccount, productionAccount, notifyAccountSessionChange, notifyAccountSessionRead, openAccountAuthChannel } from "@/lib/local-account";
import type { LocalAccountUser } from "@/lib/local-account";
import Link from "next/link";
import { isValidAccountPassword, PASSWORD_MIN_LENGTH } from "@/lib/account-validation";
import { PasswordField } from "./PasswordField";

type View = { kind: "checking" | "anonymous" | "switch" } | { kind: "unavailable"; retryOwnerId?: string } | { kind: "active"; user: LocalAccountUser };
const buttonStyle = "min-h-11 scroll-mb-28 rounded-xl bg-brand-blue px-5 py-3 font-semibold text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue disabled:cursor-wait disabled:opacity-60";
const secondaryStyle = "min-h-11 rounded-xl border border-slate-300 px-4 py-3 text-sm font-semibold text-brand-blue focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-blue disabled:opacity-60";
const inputStyle = "mt-2 min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-brand-ink focus:border-brand-blue focus:outline-none focus:ring-2 focus:ring-brand-blue";
const unavailable = "Проверьте сессию ещё раз. Пока успешный вход или выход не подтверждён.";
const errors: Record<string, string> = {
  INVALID_CREDENTIALS: "Неверный email или пароль, либо аккаунт ещё не подтверждён.",
  RATE_LIMITED: "Слишком много попыток входа. Повторите вход через 15 минут или восстановите пароль — восстановление доступно отдельно.",
  INVALID_INPUT: "Проверьте email и пароль.",
  SYNTHETIC_EMAIL_REQUIRED: "На локальном стенде используйте адрес, заканчивающийся на .invalid.",
};

export function LocalAccountForm({ production = false, headingLevel = "h1", onLoginVerified }: {
  production?: boolean; headingLevel?: "h1" | "h2"; onLoginVerified?: (source: "login" | "session") => void;
} = {}) {
  const Heading = headingLevel;
  const account = production ? productionAccount : localAccount;
  const [view, setView] = useState<View>({ kind: "checking" });
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [issue, setIssue] = useState("");
  const [busy, setBusy] = useState(false);
  const viewRef = useRef<View>({ kind: "checking" });
  const mounted = useRef(false);
  const version = useRef(0);
  const busyRef = useRef(false);
  const pendingCheck = useRef(false);
  const backgroundCheck = useRef<number | null>(null);
  const verificationCheck = useRef<number | null>(null);
  const channel = useRef<BroadcastChannel | null>(null);
  const alert = useRef<HTMLParagraphElement>(null);
  const show = useCallback((next: View) => { viewRef.current = next; setView(next); }, []);
  const clearIdentity = useCallback(() => { show({ kind: "checking" }); setEmail(""); setPassword(""); setIssue(""); }, [show]);
  const reconcile = useCallback(async (mode: "foreground" | "background" | "manual" = "foreground", expectedOwnerId?: string) => {
    const background = mode === "background";
    // Lifecycle events must not cancel an in-flight credential request. An explicit
    // authority change still invalidates it and hides the previous identity.
    if (busyRef.current) {
      pendingCheck.current = true;
      if (!background) { version.current += 1; clearIdentity(); }
      return;
    }
    // Unknown commits require explicit recovery. Focus must not dismiss their
    // warning or supersede the cookie verification of a successful login.
    if (background && (viewRef.current.kind === "unavailable" || verificationCheck.current === version.current)) return;
    const preserveForm = background && ["anonymous", "switch"].includes(viewRef.current.kind);
    if (preserveForm && backgroundCheck.current === version.current) return;
    const current = ++version.current;
    if (expectedOwnerId || mode === "manual") verificationCheck.current = current;
    if (preserveForm) backgroundCheck.current = current;
    else clearIdentity();
    try {
      // Share a single, owner-checked read for both initial and manual verification.
      const verification = production && expectedOwnerId
        ? account.session(() => mounted.current && current === version.current, expectedOwnerId)
        : account.session();
      if (production && mode === "manual") notifyAccountSessionRead(verification);
      else if (production && expectedOwnerId) notifyAccountSessionChange(false, channel.current, verification);
      const user = await verification;
      if (mounted.current && current === version.current) {
        if (expectedOwnerId && user?.id !== expectedOwnerId) {
          show({ kind: "unavailable", retryOwnerId: expectedOwnerId });
          setIssue("Не удалось сохранить сессию входа. Проверьте, разрешены ли cookie для сайта и не сменился ли аккаунт в другой вкладке.");
        } else if (user) {
          setEmail(""); setPassword(""); setIssue(""); show({ kind: "active", user });
          onLoginVerified?.(expectedOwnerId ? "login" : "session");
        } else if (!preserveForm) show({ kind: "anonymous" });
      }
    } catch {
      if (mounted.current && current === version.current) {
        if (preserveForm) setIssue(previous => previous || "Не удалось обновить состояние сессии. Введённые данные сохранены. Можно повторить вход.");
        else {
          show({ kind: "unavailable", retryOwnerId: expectedOwnerId });
          setIssue(expectedOwnerId ? "Не удалось получить ответ сервера. Нажмите «Проверить сессию». Повторно вводить пароль не нужно." : unavailable);
        }
      }
    } finally {
      if (backgroundCheck.current === current) backgroundCheck.current = null;
      if (verificationCheck.current === current) verificationCheck.current = null;
    }
  }, [clearIdentity, show, account, onLoginVerified, production]);

  useEffect(() => {
    mounted.current = true;
    void reconcile();
    const focus = () => { void reconcile("background"); };
    const visibility = () => { if (document.visibilityState === "visible") void reconcile("background"); };
    const pageshow = (event: PageTransitionEvent) => { if (event.persisted) void reconcile(); };
    if (typeof BroadcastChannel !== "undefined") {
      channel.current = production ? openAccountAuthChannel() : new BroadcastChannel("blizhniy-local-auth");
      if (channel.current) channel.current.onmessage = (event: MessageEvent<unknown>) => {
        if (event.data && typeof event.data === "object" && "type" in event.data && event.data.type === "changed") void reconcile();
      };
    }
    window.addEventListener("focus", focus);
    window.addEventListener("pageshow", pageshow);
    document.addEventListener("visibilitychange", visibility);
    return () => {
      mounted.current = false; version.current += 1;
      channel.current?.close(); channel.current = null;
      window.removeEventListener("focus", focus);
      window.removeEventListener("pageshow", pageshow);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [reconcile, production]);
  useEffect(() => { if (issue) alert.current?.focus(); }, [issue]);

  function switchAccount() {
    version.current += 1;
    clearIdentity();
    show({ kind: "switch" });
  }

  function checkSession() {
    const current = viewRef.current;
    void reconcile("manual", current.kind === "unavailable" ? current.retryOwnerId : undefined);
  }

  async function mutate(action: "login" | "logout") {
    if (busyRef.current) return;
    const previousForm = view.kind === "switch" ? "switch" : "anonymous";
    const current = ++version.current;
    busyRef.current = true; setBusy(true); setIssue("");
    if (action === "logout") clearIdentity();
    if (production) notifyAccountSessionChange(true);
    let completed = false;
    let expectedOwnerId: string | undefined;
    try {
      if (action === "login") expectedOwnerId = (await account.login(email, password)).id;
      else await account.logout();
      if(action==="login")globalThis.window?.reportStep?.('login','done');
      completed = true;
    } catch (error) {
      if (mounted.current && current === version.current) {
        if(action==="login")globalThis.window?.reportStep?.('login','error');
        const message = error instanceof LocalAccountError ? errors[error.code] : undefined;
        show({ kind: action === "login" && message ? previousForm : "unavailable" });
        setIssue(message ?? unavailable);
      }
    } finally {
      // No identity or credential is broadcast or persisted. Unknown commits also invalidate other tabs.
      if (!production) channel.current?.postMessage({ type: "changed" });
      else if (!expectedOwnerId || !mounted.current || current !== version.current) {
        notifyAccountSessionChange(false, channel.current);
      }
      busyRef.current = false;
      if (mounted.current) {
        setPassword("");
        setBusy(false);
        const superseded = current !== version.current;
        const deferredBackgroundCheck = pendingCheck.current && viewRef.current.kind !== "unavailable";
        pendingCheck.current = false;
        if (completed || superseded || deferredBackgroundCheck) {
          void reconcile(completed || superseded ? "foreground" : "background", superseded ? undefined : expectedOwnerId);
        }
      }
    }
  }
  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busyRef.current) return;
    if (!isValidAccountPassword(password)) { globalThis.window?.reportStep?.('login','invalid'); setIssue("Пароль должен содержать от 8 до 128 символов."); return; }
    void mutate("login");
  }
  const form = view.kind === "anonymous" || view.kind === "switch";
  return <div aria-busy={busy || view.kind === "checking"}>
    <Heading className="text-2xl font-bold text-brand-ink">{view.kind === "active" ? production ? "Ваш аккаунт" : "Локальный аккаунт" : view.kind === "switch" ? "Смена аккаунта" : "Вход"}</Heading>
    <p role="status" className="mt-3 text-sm leading-6 text-slate-600">{busy ? "Обрабатываем запрос…" : view.kind === "checking" ? "Проверяем сессию…" : form ? production ? "Войдите с email и паролем. Email должен быть подтверждён." : "Для входа подтвердите адрес .invalid." : ""}</p>
    {issue && <p ref={alert} tabIndex={-1} role="alert" className="mt-5 rounded-xl border border-red-300 bg-red-50 p-3 text-sm text-red-800">{issue}</p>}
    {form && issue === errors.INVALID_CREDENTIALS && <Link href={production ? "/auth/register#resend" : "/auth/local#resend"} prefetch={false}
      className="mt-2 inline-flex min-h-11 items-center text-sm font-semibold inline-action">Не подтвердили почту? Запросить письмо</Link>}
    {view.kind === "active" && <div className="mt-6 space-y-4">
      <p className="break-all font-semibold text-brand-ink">{view.user.email}</p>
      <p className="text-sm text-slate-600">{view.user.role === "admin" ? "Администратор" : "Пользователь"}</p>
      {production && <Link href="/cabinet" prefetch={false} className={`${buttonStyle} flex justify-center`}>Личный кабинет</Link>}
      <button type="button" className={`${secondaryStyle} w-full`} onClick={switchAccount}>Сменить аккаунт</button>
    </div>}
    {form && <form data-report-flow="login" onSubmit={onSubmit} className="mt-4 space-y-3">
      <fieldset disabled={busy} className="space-y-3">
      <label className="block font-semibold text-brand-ink">Email
        <input type="email" required autoComplete="email" maxLength={254} value={email} onChange={(event) => setEmail(event.target.value)} className={inputStyle} placeholder={production ? "you@example.ru" : "test@example.invalid"} />
      </label>
      <PasswordField label="Пароль" value={password} onChange={setPassword} autoComplete="current-password" minLength={PASSWORD_MIN_LENGTH} />
      <button type="submit" disabled={busy} className={`${buttonStyle} w-full`}>Войти</button>
      {view.kind === "switch" && <button type="button" disabled={busy} onClick={() => { void reconcile(); }} className={`${secondaryStyle} w-full`}>Отменить смену аккаунта</button>}
      </fieldset>
    </form>}
    {(view.kind === "active" || view.kind === "unavailable") && <div className="mt-5 flex flex-wrap gap-3">
      <button type="button" disabled={busy} onClick={checkSession} className={`${secondaryStyle} flex-1`}>Проверить сессию</button>
      {view.kind === "unavailable" && view.retryOwnerId &&
        <button type="button" disabled={busy} onClick={switchAccount} className={secondaryStyle}>Войти заново</button>}
      <button type="button" disabled={busy} onClick={() => { void mutate("logout"); }} className={`${secondaryStyle} flex-1`}>Выйти</button>
    </div>}
  </div>;
}
