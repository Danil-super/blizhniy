export type LocalAccountUser = { id: string; email: string; role: "user" | "admin"; isBlocked: false; applicationTest?:true; specialistTest?:true; workPublicationTest?:true; listingVerificationTest?:true; marqueeTest?:true; inboxWatch?:true; withdrawalsDisabled?:true };

const errorStatuses: Record<string, number> = { UNAUTHENTICATED: 401, INVALID_CREDENTIALS: 401, RATE_LIMITED: 429,
  HTTPS_REQUIRED: 503, INVALID_INPUT: 422, AUTH_UNAVAILABLE: 503, SYNTHETIC_EMAIL_REQUIRED: 422, CAPTCHA_REQUIRED: 403 };
export class LocalAccountError extends Error {
  readonly code: string;
  readonly transient: boolean;
  constructor(code: string, transient = false) {
    super("Local account request failed");
    this.name = "LocalAccountError";
    this.code = Object.hasOwn(errorStatuses, code) ? code : "AUTH_UNAVAILABLE";
    this.transient = transient;
  }
}

/** Display hint only. The HttpOnly proof remains unreadable and is verified by the server. */
export function consumeAccountCaptchaResponse(response: Response): void {
  const value = response.headers?.get("X-Blizhniy-Human-Proof");
  if (typeof window === "undefined" || !value || !/^\d{1,16}$/.test(value)) return;
  const expiresAt = Number(value);
  if (!Number.isSafeInteger(expiresAt) || (expiresAt !== 0 && (expiresAt <= Date.now() || expiresAt > Date.now() + 900000))) return;
  window.dispatchEvent(new CustomEvent("blizhniy-human-proof", { detail: { expiresAt } }));
}

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new LocalAccountError("AUTH_UNAVAILABLE");
  return value as Record<string, unknown>;
}
function userView(value: unknown, production: boolean): LocalAccountUser {
  const row = object(value);
  if (Object.keys(row).length !== 4 || typeof row.id !== "string" || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(row.id) ||
      typeof row.email !== "string" || row.email.length > 254 ||
      !(production ? /^[a-z0-9.!#$%&'*+\-/=?^_`{|}~]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/ : /^[^\s@]+@[^\s@]+\.invalid$/).test(row.email) ||
      !["user", "admin"].includes(row.role as string) || row.isBlocked !== false) throw new LocalAccountError("AUTH_UNAVAILABLE");
  return { id: row.id, email: row.email, role: row.role as "user" | "admin", isBlocked: false };
}
async function request(action: "login" | "session" | "logout", body: unknown, anonymousView = false, onSuccess?: (response:Response)=>void, retryRead?: () => boolean): Promise<Record<string, unknown>> {
  try {
    const signal = AbortSignal.timeout(10000);
    const send = () => fetch(`/api/account/${action}`, { method: "POST", credentials: "same-origin", cache: "no-store", redirect: "error",
      signal, headers: { "Content-Type": "application/json", "X-Blizhniy-Request": "1", ...(anonymousView ? { "X-Blizhniy-Session-View": "1" } : {}) }, body: JSON.stringify(body) });
    let response: Response;
    try { response = await send(); } catch (error) {
      if (action !== "session" || (!(error instanceof TypeError) && !signal.aborted)) throw error;
      if (signal.aborted || !retryRead?.()) throw new LocalAccountError("AUTH_UNAVAILABLE", true);
      try { response = await send(); }
      catch (retryError) {
        if (retryError instanceof TypeError || signal.aborted) throw new LocalAccountError("AUTH_UNAVAILABLE", true);
        throw retryError;
      }
    }
    consumeAccountCaptchaResponse(response);
    const gatewayUnavailable = [502, 504].includes(response.status) ||
      response.status === 503 && !response.headers?.get("content-type")?.includes("application/json");
    if (action === "session" && gatewayUnavailable) throw new LocalAccountError("AUTH_UNAVAILABLE", true);
    const payload = object(await response.json());
    if (!response.ok) {
      const error = object(payload.error);
      if (typeof error.code !== "string" || !Object.hasOwn(errorStatuses, error.code) || response.status !== errorStatuses[error.code]) throw new LocalAccountError("AUTH_UNAVAILABLE");
      throw new LocalAccountError(error.code, action === "session" && error.code === "AUTH_UNAVAILABLE");
    }
    if (response.status !== 200) throw new LocalAccountError("AUTH_UNAVAILABLE");
    onSuccess?.(response);
    return payload;
  } catch (error) {
    if (error instanceof LocalAccountError) throw error;
    throw new LocalAccountError("AUTH_UNAVAILABLE");
  }
}

export async function dismissAccountPushNotices(): Promise<void> {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
  try {
    const registration = await navigator.serviceWorker.getRegistration("/cabinet");
    const active = registration?.active;
    if (registration?.scope !== location.origin + "/cabinet" ||
        active?.scriptURL !== location.origin + "/push-notifications.js") return;
    active.postMessage("blizhniy-clear-push-notices");
    // Older registrations may not yet listen for the message.
    for (const notice of await registration.getNotifications()) {
      if (notice.tag.startsWith("blizhniy-")) notice.close();
    }
  } catch { return; } // Browser notification cleanup cannot interrupt a session change.
}

// The browser owns the HttpOnly cookie; this adapter never receives or persists its token.
function accountClient(production: boolean) { return {
  async login(email: string, password: string): Promise<LocalAccountUser> {
    const payload = await request("login", { email, password });
    if (Object.keys(payload).length !== 2 || payload.status !== "authenticated") throw new LocalAccountError("AUTH_UNAVAILABLE");
    const user = userView(payload.user, production);
    if (production) void dismissAccountPushNotices();
    return user;
  },
  async session(retryRead?: () => boolean): Promise<LocalAccountUser | null> {
    try {
      const capabilities: Pick<LocalAccountUser,"applicationTest"|"specialistTest"|"workPublicationTest"|"listingVerificationTest"|"marqueeTest"|"withdrawalsDisabled"|"inboxWatch"> = {};
      const payload = await request("session", {}, production, response=>{
        if (!production) return;
        if (response.headers?.get("X-Blizhniy-Inbox-Watch")==="1") capabilities.inboxWatch=true;
        if (response.headers?.get("X-Blizhniy-Publication-Withdrawals")==="disabled") capabilities.withdrawalsDisabled=true;
        if (response.headers?.get("X-Blizhniy-Application-Test")==="1") capabilities.applicationTest=true;
        if (response.headers?.get("X-Blizhniy-Specialist-Test")==="1") capabilities.specialistTest=true;
        if (response.headers?.get("X-Blizhniy-Marquee-Test")==="1") capabilities.marqueeTest=true;
        if (response.headers?.get("X-Blizhniy-Work-Publication-Test")==="1") capabilities.workPublicationTest=true;
        else if (response.headers?.get("X-Blizhniy-Listing-Verification-Test")==="1") capabilities.listingVerificationTest=true;
      }, production ? retryRead : undefined);
      if (Object.keys(payload).length !== 1) throw new LocalAccountError("AUTH_UNAVAILABLE");
      if (production && payload.user === null) return null;
      const user=userView(payload.user, production);
      return {...user,...capabilities};
    } catch (error) {
      if (error instanceof LocalAccountError && error.code === "UNAUTHENTICATED") return null;
      throw error;
    }
  },
  async logout(): Promise<void> {
    const payload = await request("logout", {});
    if (Object.keys(payload).length !== 1 || payload.status !== "logged_out") throw new LocalAccountError("AUTH_UNAVAILABLE");
    if (production) void dismissAccountPushNotices();
  },
}; }

export const localAccount = accountClient(false);
export const productionAccount = accountClient(true);

export function openAccountAuthChannel(): BroadcastChannel | null {
  try { return typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel("blizhniy-account-auth"); }
  catch { return null; } // Restricted browsers still recheck on focus/visibility/bfcache.
}

// Share only the pending server read with the same document. Never accept a
// user from an event payload or keep a verification after synchronous dispatch.
const verifications = new WeakMap<Event, Promise<LocalAccountUser | null>>();
let loginSource: string | undefined;
export function loginVerification(event: Event) { return verifications.get(event); }
export function isOwnLoginNotice(message: { source?: unknown }) {
  return loginSource !== undefined && message.source === loginSource;
}

/** Invalidation only: messages carry no identity and cannot grant access. */
export function notifyAccountSessionChange(changing: boolean, publisher?: BroadcastChannel | null, verification?: Promise<LocalAccountUser | null>) {
  if (typeof window === "undefined") return;
  const event = new Event(changing ? "blizhniy-account-changing" : "blizhniy-account-changed");
  if (verification) verifications.set(event, verification);
  try { window.dispatchEvent(event); }
  finally { verifications.delete(event); }
  if (!changing) {
    // Reuse a form's listener for publishing: BroadcastChannel excludes the sending object,
    // whereas a new object would invalidate that same form and erase known login errors.
    const channel = publisher ?? openAccountAuthChannel();
    try {
      // The form and header have distinct channel objects in one tab.
      if (verification && channel) loginSource ??= globalThis.crypto?.randomUUID?.();
      channel?.postMessage(verification ? { type: "changed", source: loginSource } : { type: "changed" });
    }
    catch { return; } // Same-tab invalidation above has already happened; focus is the cross-tab fallback.
    finally { if (!publisher) channel?.close(); }
  }
}
