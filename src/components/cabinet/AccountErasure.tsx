"use client";

import { type FormEvent, useRef, useState } from "react";
import Link from "next/link";
import { usePrimaryAccountAuth } from "@/components/auth/AccountAuthProvider";
import type { DeletionCase } from "@/lib/account-deletion-contract";
import { DeletionClientError, deletionRequest, deletionResolution } from "@/lib/account-deletion-client";
import { notifyAccountSessionChange } from "@/lib/local-account";

const unknownResult = "Не удалось подтвердить удаление. Проверьте, доступен ли аккаунт, прежде чем повторять попытку.";

export function AccountErasure({ ownerId }: { ownerId: string }) {
  const account = usePrimaryAccountAuth();
  const [requestStatus, setRequestStatus] = useState<DeletionCase["status"] | null>(null);
  const [checking, setChecking] = useState(false);
  const [notice, setNotice] = useState("");
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const busy = useRef(false);

  if (account?.state !== "signed-in" || account.userId !== ownerId) return null;
  async function checkRequest() {
    if (busy.current) return;
    busy.current = true;
    setChecking(true);
    setMessage("");
    setNotice("");
    try {
      const { request } = await deletionRequest<{ request: DeletionCase | null }>("read", {
        access: "account", expectedOwnerId: ownerId,
      });
      if (request === null) {
        setNotice("Заявок на удаление нет.");
      } else if (request.status === "resolved" && request.resolution) {
        setNotice(deletionResolution[request.resolution]);
      } else if (request.status !== "requested" && request.status !== "in_review") {
        throw new DeletionClientError("DELETION_UNAVAILABLE");
      }
      setRequestStatus(request?.status ?? null);
    } catch (error) {
      setMessage(error instanceof DeletionClientError ? error.message : "Не удалось проверить заявку.");
    } finally {
      busy.current = false;
      setChecking(false);
    }
  }

  const checkButton = (
    <button type="button" className="min-h-11 font-semibold" onClick={checkRequest} disabled={pending || checking}>
      {checking ? "Проверяем…" : "Проверить заявку"}
    </button>
  );
  if (requestStatus === "requested" || requestStatus === "in_review") return (
    <div className="mt-3 text-sm text-slate-700">
      <p role="status">
        {requestStatus === "in_review" ? "Поддержка рассматривает заявку на удаление." : "Заявка на удаление передана в поддержку."}
        {" "}До проверки связанных данных аккаунт остаётся активным.
      </p>
      {message && <p role="alert" className="text-red-700">{message}</p>}
      {checkButton}
    </div>
  );

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    if (busy.current || !form.reportValidity()) return;
    const data = new FormData(form);
    busy.current = true;
    setPending(true);
    setMessage("");
    setNotice("");
    form.reset();
    try {
      const result = await deletionRequest<{ status: string }>("erase", {
        access: "account", expectedOwnerId: ownerId, password: data.get("password"), confirm: data.has("confirm"),
      });
      if (result.status === "requested") {
        setRequestStatus("requested");
        return;
      }
      if (result.status !== "deleted") throw new DeletionClientError("DELETION_UNAVAILABLE");
    } catch (error) {
      let explanation = unknownResult;
      if (error instanceof DeletionClientError) {
        if (error.code === "INVALID_CREDENTIALS") explanation = "Неверный пароль. Аккаунт сохранён.";
        if (error.code === "REVIEW_REQUIRED") explanation = "Аккаунт сохранён. Чтобы удалить связанные данные, нужна проверка поддержки.";
        if (["RATE_LIMITED", "UNAUTHENTICATED", "INVALID_INPUT"].includes(error.code)) explanation = error.message;
      }
      setMessage(explanation);
      setPending(false);
      busy.current = false;
      return;
    }
    notifyAccountSessionChange(false);
    window.location.replace("/");
  }

  return (
    <div className="mt-3 text-sm">
      <button type="button" className="min-h-11 font-semibold text-red-700" aria-expanded={open}
        disabled={pending || checking} onClick={() => { setOpen(!open); setMessage(""); setNotice(""); }}>
        Удалить аккаунт
      </button>
      {open && (
        <form onSubmit={submit} aria-label="Подтверждение удаления аккаунта"
          className="grid gap-3 rounded-lg border border-red-200 p-3 text-slate-800">
          <p>После удаления восстановить профиль и неопубликованные материалы будет нельзя. Вход на всех устройствах завершится.</p>
          <p>Если автоматическое удаление недоступно или нужно проверить связанные данные, заявка поступит в поддержку. До её рассмотрения аккаунт останется активным.</p>
          <label className="grid gap-1 font-semibold">
            Текущий пароль
            <input name="password" type="password" autoComplete="current-password" required maxLength={256}
              disabled={pending || checking} className="h-11 min-w-0 rounded-lg border border-slate-300 px-3 text-base" />
          </label>
          <label className="flex items-start gap-2">
            <input type="checkbox" name="confirm" required disabled={pending || checking} className="mt-0.5 h-4 w-4 shrink-0" />
            Подтверждаю удаление моего аккаунта
          </label>
          {notice && <p role="status">{notice}</p>}
          {message && <p role="alert" className="text-red-700">{message}</p>}
          <div className="flex flex-wrap items-center gap-3">
            <button type="submit" disabled={pending || checking} className="min-h-11 rounded-lg bg-red-700 px-4 font-bold text-white disabled:opacity-60">
              {pending ? "Удаляем…" : "Удалить навсегда"}
            </button>
            <button type="button" disabled={pending || checking} onClick={() => { setOpen(false); setMessage(""); }}
              className="min-h-11 px-2 font-semibold">Отмена</button>
            {checkButton}
            <Link href="/legal/privacy#obrashcheniya" className="inline-action font-semibold">Связаться с поддержкой</Link>
          </div>
        </form>
      )}
    </div>
  );
}
