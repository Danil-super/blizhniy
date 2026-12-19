"use client";

import { useCallback } from "react";
import { useRouter } from "next/navigation";
import { productionLoginDestination } from "@/lib/production-login-destination";
import { LocalAccountForm } from "./LocalAccountForm";

export function ProductionLoginForm() {
  const router = useRouter();
  const finishLogin = useCallback((source: "login" | "session" = "login") => {
    const destination = productionLoginDestination(window.location.search);
    if (source === "login") router.replace(destination ?? "/");
    // A failed session check can leave the shared auth provider unavailable until a fresh document loads.
    else if (destination) window.location.replace(destination);
  }, [router]);
  return <LocalAccountForm production onLoginVerified={finishLogin} />;
}
