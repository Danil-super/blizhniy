"use client";

import { createContext, useContext, useEffect, useState } from "react";
import type { ReactNode } from "react";
import { flushSync } from "react-dom";
import { dismissAccountPushNotices, isOwnLoginNotice, loginVerification, productionAccount, openAccountAuthChannel } from "@/lib/local-account";
import { createAccountSessionState } from "@/lib/account-session-state";
import type { AccountAuthSnapshot } from "@/lib/account-session-state";

const Context = createContext<AccountAuthSnapshot | null>(null);
export function usePrimaryAccountAuth() { return useContext(Context); }

function PrimaryAccountAuth({ children, available }: { children: ReactNode; available: boolean }) {
  const [store] = useState(() => createAccountSessionState(productionAccount.session));
  const [snapshot, setSnapshot] = useState<AccountAuthSnapshot>({ state: available ? "loading" : "unavailable", userId: null });
  useEffect(() => {
    if (!available) return;
    let previousOwner = store.read().userId;
    const unsubscribe = store.subscribe(value => {
      setSnapshot(value);
      if (value.state === "loading" || value.state === "unavailable") return;
      if (value.state === "signed-out" || (previousOwner && previousOwner !== value.userId)) {
        void dismissAccountPushNotices();
      }
      previousOwner = value.userId;
    });
    const refresh = () => { void store.refresh(); };
    const revalidate = (event: Event) => {
      // Another tab may have switched accounts. Hide the previous reply before
      // focus returns, keeping its keyed workspace until the owner is known.
      if (document.querySelector('[data-application-reply]')) {
        flushSync(refresh);
        return;
      }
      // Moderation editors can hide private material and retain the same moderator's unsaved note.
      const strict = document.querySelector('[data-recheck-moderator]') !== null;
      if (document.querySelector('[data-admin-workspace]')) {
        void store.refreshAdmin(!!channel && event.type !== "online", strict);
        return;
      }
      const publicationOpen = document.querySelector('[data-publication-session-retry]') !== null;
      if (publicationOpen && !strict) {
        // Without a channel, focus is the fallback for detecting a different owner.
        if (!channel || event.type === "online") void store.refreshPublication(false);
        return;
      }
      if (strict) refresh();
      else void store.refresh(true, "focus");
    };
    const visibility = (event: Event) => { if (document.visibilityState === "visible") revalidate(event); };
    let cached = false;
    const pagehide = (event: PageTransitionEvent) => {
      if (!event.persisted || cached) return;
      cached = true;
      // React must commit the private view's loading state before the browser freezes it.
      flushSync(() => store.beginChange());
    };
    const pageshow = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      if (cached) {
        cached = false;
        void store.endChange();
      } else refresh();
    };
    const begin = () => store.beginChange();
    const end = (event: Event) => { void store.endChange(loginVerification(event)); };
    const recheck = (event: Event) => {
      const verification = loginVerification(event);
      if (verification) void store.refresh(false, undefined, verification);
    };
    const channel = openAccountAuthChannel();
    if (channel) channel.onmessage = event => {
      if (event.data && typeof event.data === "object" && event.data.type === "changed" && !isOwnLoginNotice(event.data)) refresh();
    };
    window.addEventListener("focus", revalidate);
    window.addEventListener("online", revalidate);
    window.addEventListener("pagehide", pagehide);
    window.addEventListener("pageshow", pageshow);
    window.addEventListener("blizhniy-account-changing", begin);
    window.addEventListener("blizhniy-account-changed", end);
    window.addEventListener("blizhniy-account-read", recheck);
    document.addEventListener("visibilitychange", visibility);
    refresh();
    return () => {
      unsubscribe(); store.stop(); channel?.close();
      window.removeEventListener("focus", revalidate);
      window.removeEventListener("online", revalidate);
      window.removeEventListener("pagehide", pagehide);
      window.removeEventListener("pageshow", pageshow);
      window.removeEventListener("blizhniy-account-changing", begin);
      window.removeEventListener("blizhniy-account-changed", end);
      window.removeEventListener("blizhniy-account-read", recheck);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [available, store]);
  return <Context.Provider value={snapshot}>{children}</Context.Provider>;
}

export function AccountAuthProvider({ backend, children }: { backend: "legacy" | "postgres" | "unavailable"; children: ReactNode }) {
  if (backend === "legacy") return children;
  return <PrimaryAccountAuth key={backend} available={backend === "postgres"}>{children}</PrimaryAccountAuth>;
}
