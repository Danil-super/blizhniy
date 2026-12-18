import { LocalAccountError, type LocalAccountUser } from "./local-account.ts";

export type AccountAuthSnapshot = {
  state: "loading" | "signed-out" | "signed-in" | "admin" | "unavailable";
  userId: string | null;
  applicationTest?: true;
  specialistTest?: true;
  workPublicationTest?: true;
  listingVerificationTest?: true;
  marqueeTest?: true;
  inboxWatch?: true;
  withdrawalsDisabled?: true;
};

export function canStartListingTest(account: AccountAuthSnapshot | null, owner: string | null): boolean {
  return !!account && !!owner && account.userId === owner && (account.state === "signed-in" || account.state === "admin")
    && (account.workPublicationTest === true || account.listingVerificationTest === true);
}

/** Display state only: resource permissions remain server-owned, never inferred from this cache. */
export function createAccountSessionState(session: (retryRead?: () => boolean) => Promise<LocalAccountUser | null>) {
  let snapshot: AccountAuthSnapshot = { state: "loading", userId: null };
  let version = 0, changing = 0, pending: number | undefined, verifiedAt = -Infinity;
  const listeners = new Set<(value: AccountAuthSnapshot) => void>();
  function publish(state: AccountAuthSnapshot["state"], user?: LocalAccountUser | null) {
    const userId=user?.id??null, specialistTest=user?.specialistTest, workPublicationTest=user?.workPublicationTest;
    const listingVerificationTest=user?.listingVerificationTest, applicationTest=user?.applicationTest, marqueeTest=user?.marqueeTest;
    const withdrawalsDisabled=user?.withdrawalsDisabled;
    if (snapshot.inboxWatch===user?.inboxWatch && snapshot.withdrawalsDisabled===withdrawalsDisabled && snapshot.marqueeTest===marqueeTest && snapshot.applicationTest===applicationTest && snapshot.state === state && snapshot.userId === userId && snapshot.specialistTest===specialistTest && snapshot.workPublicationTest===workPublicationTest && snapshot.listingVerificationTest===listingVerificationTest) return;
    snapshot = { state, userId, ...(user?.inboxWatch?{inboxWatch:true}:{}), ...(withdrawalsDisabled?{withdrawalsDisabled}:{}), ...(marqueeTest?{marqueeTest}:{}), ...(applicationTest?{applicationTest}:{}), ...(specialistTest?{specialistTest}:{}), ...(workPublicationTest?{workPublicationTest}:{}), ...(listingVerificationTest?{listingVerificationTest}:{}) };
    listeners.forEach(listener => listener(snapshot));
  }
  let verifyingLogin: number | undefined;
  async function refresh(background = false, mode?: "editor" | "recent-editor" | "admin" | "focus", verification?: Promise<LocalAccountUser | null>) {
    if (background && verifyingLogin === version) return;
    if (mode && mode !== "focus" && pending === version) return;
    const current = ++version;
    // Anonymous UI holds no private identity. Publishing loading here would
    // unmount an embedded login form on focus or during its own submission.
    const retryRead = snapshot.state === "loading" || (background && mode && snapshot.userId !== null);
    const anonymous = snapshot.state === "signed-out";
    // Focus checks retain the last verified view; explicit account changes still fence it immediately.
    if (!anonymous && !background) publish("loading");
    if (changing) return;
    pending = current;
    if (verification) verifyingLogin = current;
    try {
      const user = await (verification ?? session(retryRead ? () => {
        // A tab can regain focus while reconnecting. Hide the previous owner's
        // data immediately on disconnect, including during the bounded retry.
        if (mode === "focus" && current === version) publish("loading");
        return current === version && changing === 0;
      } : undefined));
      if (user && (user.isBlocked !== false || !["user", "admin"].includes(user.role))) throw new Error("Invalid session view");
      if (current === version) {
        verifiedAt = user ? Date.now() : -Infinity;
        publish(user ? user.role === "admin" ? "admin" : "signed-in" : "signed-out", user);
      }
    } catch (error) {
      // A temporary connection failure does not invalidate a recently verified account.
      const retainAdmin = mode === "admin" && snapshot.state === "admin" && Date.now() - verifiedAt < 5 * 60000;
      const brieflyUnavailable = snapshot.userId !== null && error instanceof LocalAccountError &&
        ((mode === "recent-editor" && error.transient) || (retainAdmin && (error.transient || error.code === "RATE_LIMITED")));
      if (current === version && !anonymous && !brieflyUnavailable) publish("unavailable");
    } finally {
      if (pending === current) pending = undefined;
      if (verifyingLogin === current) verifyingLogin = undefined;
    }
  }
  return {
    read: () => snapshot,
    subscribe(listener: (value: AccountAuthSnapshot) => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    refresh,
    async refreshPublication(skipRecent: boolean) {
      if (skipRecent && snapshot.userId !== null && Date.now() - verifiedAt < 60000) return;
      await refresh(true, "recent-editor");
    },
    async refreshAdmin(skipRecent: boolean, strict: boolean) {
      if (pending === version || (skipRecent && snapshot.state === "admin" && Date.now() - verifiedAt < 60000)) return;
      await refresh(!strict, strict ? undefined : "admin");
    },
    beginChange() { changing++; version++; if (snapshot.state !== "signed-out") publish("loading"); },
    async endChange(verification?: Promise<LocalAccountUser | null>) { if (changing) changing--; await refresh(false, undefined, verification); },
    stop() { version++; changing = 0; pending = undefined; verifiedAt = -Infinity; listeners.clear(); snapshot = { state: "loading", userId: null }; },
  };
}
