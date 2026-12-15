"use client";

import { useCallback, useState } from "react";
import { TurnstileWidget } from "@/components/TurnstileWidget";
import { LocalRegistrationForm } from "./LocalRegistrationForm";
import { useAccountCaptcha } from "./AccountCaptchaProvider";

export function ProductionRegistrationForm({ mode, captchaDisabled = false }: { mode: "register" | "confirm"; captchaDisabled?: boolean }) {
  const [captchaToken, setCaptchaToken] = useState("");
  const [version, setVersion] = useState(0);
  const remembered = useAccountCaptcha();
  const required = !captchaDisabled && !remembered;
  const reset = useCallback(() => { setCaptchaToken(""); setVersion(value => value + 1); }, []);
  return <LocalRegistrationForm mode={mode} production captchaToken={captchaToken} captchaReady={!required || Boolean(captchaToken)} onCaptchaReset={reset}
    captcha={mode === "register" && required ? <div className="-mx-3 flex justify-center sm:mx-0"><TurnstileWidget requireProvider manualRetry size="normal" inline onVerify={setCaptchaToken} resetKey={version} /></div> : undefined} />;
}
