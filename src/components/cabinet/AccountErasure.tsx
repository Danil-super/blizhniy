"use client";

import { type FormEvent, useRef, useState } from "react";
import Link from "next/link";
import { usePrimaryAccountAuth } from "@/components/auth/AccountAuthProvider";
import { DeletionClientError, deletionRequest } from "@/lib/account-deletion-client";
import { notifyAccountSessionChange } from "@/lib/local-account";

const unknownResult = "Не удалось подтвердить удаление. Проверьте, доступен ли аккаунт, прежде чем повторять попытку.";

export function AccountErasure({ ownerId }: { ownerId: string }) {
  const account = usePrimaryAccountAuth();
  const [requested, setRequested] = useState(false);
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const busy = useRef(false);

  if (account?.state !== "signed-in" || account.userId !== ownerId) return null;
  if (requested) return (
    <p role="status" className="mt-3 text-sm text-slate-700">
      Заявка на удаление передана в поддержку. До проверки связанных данных аккаунт остаётся активным.
    </p>
  );

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    if (busy.current || !form.reportValidity()) return;
    const data = new FormData(form);
    busy.current = true;
    setPending(true);
    setMessage("");
    form.reset();
    try {
      const result = await deletionRequest<{ status: string }>("erase", {
        access: "account", expectedOwnerId: ownerId, password: data.get("password"), confirm: data.has("confirm"),
      });
      if (result.status === "requested") {
        setRequested(true);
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
        disabled={pending} onClick={() => { setOpen(!open); setMessage(""); }}>
        Удалить аккаунт
      </button>
      {open && (
        <form onSubmit={submit} aria-label="Подтверждение удаления аккаунта"
          className="grid gap-3 rounded-lg border border-red-200 p-3 text-slate-800">
          <p>Профиль и неопубликованные материалы будут удалены без возможности восстановления. Вход на всех устройствах завершится.</p>
          <p>Если есть платежи, фотографии размещений или связанные заказы, аккаунт останется активным. Заявка на удаление автоматически поступит в поддержку.</p>
          <label className="grid gap-1 font-semibold">
            Текущий пароль
            <input name="password" type="password" autoComplete="current-password" required maxLength={256}
              disabled={pending} className="h-11 min-w-0 rounded-lg border border-slate-300 px-3 text-base" />
          </label>
          <label className="flex items-start gap-2">
            <input type="checkbox" name="confirm" required disabled={pending} className="mt-0.5 h-4 w-4 shrink-0" />
            Подтверждаю удаление моего аккаунта
          </label>
          {message && <p role="alert" className="text-red-700">{message}</p>}
          <div className="flex flex-wrap items-center gap-3">
            <button type="submit" disabled={pending} className="min-h-11 rounded-lg bg-red-700 px-4 font-bold text-white disabled:opacity-60">
              {pending ? "Удаляем…" : "Удалить навсегда"}
            </button>
            <button type="button" disabled={pending} onClick={() => { setOpen(false); setMessage(""); }}
              className="min-h-11 px-2 font-semibold">Отмена</button>
            <Link href="/legal/privacy#obrashcheniya" className="inline-action font-semibold">Связаться с поддержкой</Link>
          </div>
        </form>
      )}
    </div>
  );
}
