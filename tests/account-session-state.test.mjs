import assert from "node:assert/strict";
import { test } from "node:test";
import { LocalAccountError } from "../src/lib/local-account.ts";
import { createAccountSessionState } from "../src/lib/account-session-state.ts";

const user = (id, role = "user") => ({ id, role, email: "synthetic@example.invalid", isBlocked: false });
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};

test("ordinary focus revalidation preserves the same snapshot without remounting private content", async () => {
  const pending = deferred(); let calls = 0;
  const state = createAccountSessionState(() => ++calls === 1 ? Promise.resolve(user("A")) : pending.promise);
  await state.refresh();
  const previous = state.read(), observed = [];
  state.subscribe(value => observed.push(value));
  const checking = state.refresh(true);
  assert.equal(state.read(), previous);
  pending.resolve(user("A")); await checking;
  assert.equal(state.read(), previous);
  assert.deepEqual(observed, []);
});

test("background checks revoke stale identity on null, blocked or unavailable responses", async () => {
  for (const outcome of [null, {...user("A"), isBlocked: true}, new Error("Synthetic network failure")]) {
    const pending = deferred(); let calls = 0;
    const state = createAccountSessionState(() => ++calls === 1 ? Promise.resolve(user("A")) : pending.promise);
    await state.refresh(); const checking = state.refresh(true);
    assert.equal(state.read().userId, "A");
    if (outcome instanceof Error) pending.reject(outcome); else pending.resolve(outcome);
    await checking;
    assert.deepEqual(state.read(), {state: outcome === null ? "signed-out" : "unavailable", userId: null});
  }
});

test("a known account change fences pending background reads and cannot resurrect the previous owner", async () => {
  const pending = deferred(); let calls = 0;
  const state = createAccountSessionState(() => ++calls === 1 ? Promise.resolve(user("A")) : calls === 2 ? pending.promise : Promise.resolve(user("B")));
  await state.refresh(); const old = state.refresh(true);
  state.beginChange();
  assert.deepEqual(state.read(), {state:"loading", userId:null});
  await state.endChange(); pending.resolve(user("A")); await old;
  assert.deepEqual(state.read(), {state:"signed-in", userId:"B"});
});

test("shared cookie state clears the previous account before checking and cannot restore a stale response", async () => {
  const first = deferred(), next = deferred();
  const queue = [Promise.resolve(user("A", "admin")), first.promise, next.promise];
  const state = createAccountSessionState(() => queue.shift());
  await state.refresh();
  assert.deepEqual(state.read(), { state: "admin", userId: "A" });
  const stale = state.refresh();
  assert.deepEqual(state.read(), { state: "loading", userId: null });
  const current = state.refresh();
  next.resolve(user("B")); await current;
  first.resolve(user("A", "admin")); await stale;
  assert.deepEqual(state.read(), { state: "signed-in", userId: "B" });
});

test("mutation fences hide identity and suppress reads until all local changes finish", async () => {
  let calls = 0;
  const pending = deferred();
  const state = createAccountSessionState(() => { calls++; return calls === 1 ? Promise.resolve(user("A")) : pending.promise; });
  await state.refresh();
  state.beginChange(); state.beginChange();
  assert.deepEqual(state.read(), { state: "loading", userId: null });
  await state.refresh(); await state.endChange();
  assert.equal(calls, 1);
  const finish = state.endChange();
  assert.equal(calls, 2);
  pending.resolve(null); await finish;
  assert.deepEqual(state.read(), { state: "signed-out", userId: null });
});

test("unavailable and blocked sessions never leave an authenticated identity visible", async () => {
  const outcomes = [user("A"), new Error("Synthetic unavailable"), { ...user("A"), isBlocked: true }, null];
  const state = createAccountSessionState(async () => {
    const value = outcomes.shift(); if (value instanceof Error) throw value; return value;
  });
  await state.refresh(); await state.refresh();
  assert.deepEqual(state.read(), { state: "unavailable", userId: null });
  await state.refresh();
  assert.deepEqual(state.read(), { state: "unavailable", userId: null });
  await state.refresh();
  assert.deepEqual(state.read(), { state: "signed-out", userId: null });
});

test("stop invalidates pending responses and the same store can restart after Strict Mode cleanup", async () => {
  const old = deferred(); let calls = 0;
  const state = createAccountSessionState(() => ++calls === 1 ? old.promise : Promise.resolve(user("B")));
  const observed = [];
  state.subscribe(snapshot => observed.push(snapshot));
  const pending = state.refresh(); state.stop();
  state.subscribe(snapshot => observed.push(snapshot));
  await state.refresh(); old.resolve(user("A", "admin")); await pending;
  assert.deepEqual(state.read(), { state: "signed-in", userId: "B" });
  assert.equal(observed.some(snapshot => snapshot.userId === "A"), false);
});

test("a confirmed anonymous view stays anonymous during a background check and its network failure", async () => {
  const pending = deferred(); let calls = 0;
  const state = createAccountSessionState(() => ++calls === 1 ? Promise.resolve(null) : pending.promise);
  await state.refresh();
  const checking = state.refresh();
  assert.deepEqual(state.read(), { state: "signed-out", userId: null }, "no anonymous form unmount on focus");
  pending.reject(new Error("Synthetic network failure")); await checking;
  assert.deepEqual(state.read(), { state: "signed-out", userId: null }, "no private identity exists to retain on failed anonymous refresh");
});

test("an anonymous credential change keeps the form mounted but cannot grant identity before verified readback", async () => {
  const pending = deferred(); let calls = 0;
  const state = createAccountSessionState(() => ++calls === 1 ? Promise.resolve(null) : pending.promise);
  await state.refresh(); state.beginChange();
  assert.deepEqual(state.read(), { state: "signed-out", userId: null });
  await state.refresh();
  assert.equal(calls, 1, "the mutation fence still prevents premature session reads");
  const completion = state.endChange();
  assert.equal(calls, 2);
  assert.deepEqual(state.read(), { state: "signed-out", userId: null });
  pending.resolve(user("B")); await completion;
  assert.deepEqual(state.read(), { state: "signed-in", userId: "B" });
});

test("initially unknown failure is unavailable and an old anonymous response cannot erase a newer verified account", async () => {
  const old = deferred(); let calls = 0;
  const state = createAccountSessionState(async () => {
    calls++;
    if (calls === 1) throw new Error("Synthetic initial failure");
    if (calls === 2) return null;
    if (calls === 3) return old.promise;
    return user("B");
  });
  await state.refresh();
  assert.deepEqual(state.read(), { state: "unavailable", userId: null });
  await state.refresh(); const previous = state.refresh(); await state.refresh();
  old.resolve(null); await previous;
  assert.deepEqual(state.read(), { state: "signed-in", userId: "B" });
});

test("a recently verified publication form skips tab churn and keeps one outstanding read", async t => {
  let now = 100000, calls = 0;
  t.mock.method(Date, "now", () => now);
  const pending = deferred();
  const state = createAccountSessionState(() => ++calls === 1 ? Promise.resolve(user("A")) : pending.promise);
  await state.refresh();
  await state.refreshPublication(true);
  assert.equal(calls, 1);
  now += 61000;
  const first = state.refreshPublication(true);
  await state.refreshPublication(true);
  assert.equal(calls, 2);
  assert.equal(state.read().userId, "A");
  pending.resolve(null);
  await first;
  assert.deepEqual(state.read(), {state: "signed-out", userId: null});
});

test("a transient background failure preserves a recent editor but a strict read and expiry still fence it", async t => {
  let now = 100000;
  t.mock.method(Date, "now", () => now);
  const error = new LocalAccountError("AUTH_UNAVAILABLE", true);
  const queue = [user("A"), error, user("A"), error, user("A"), error, error];
  const state = createAccountSessionState(async () => {
    const next = queue.shift();
    if (next instanceof Error) throw next;
    return next;
  });
  await state.refresh();
  await state.refreshPublication(false);
  assert.equal(state.read().userId, "A");
  await state.refreshPublication(false);
  await state.refresh();
  assert.equal(state.read().state, "unavailable");
  await state.refresh();
  now += 121000;
  await state.refreshPublication(true);
  assert.equal(state.read().userId, "A");
  await state.refresh(true, "editor");
  assert.equal(state.read().state, "unavailable");
});


test("admin focus coalesces recent checks, retains on temporary failure and honors a role change", async t => {
  let now = 100000, calls = 0;
  t.mock.method(Date, "now", () => now);
  const pending = deferred();
  const state = createAccountSessionState(() => {
    calls++;
    if (calls === 1) return Promise.resolve(user("A", "admin"));
    if (calls === 2) return pending.promise;
    if (calls === 3) return Promise.reject(new LocalAccountError("RATE_LIMITED"));
    return Promise.resolve(user("A"));
  });
  await state.refresh();
  await state.refreshAdmin(true, false);
  await state.refreshAdmin(true, true);
  assert.equal(calls, 1);
  now += 61000;
  const checking = state.refreshAdmin(true, false);
  await state.refreshAdmin(true, false);
  assert.equal(calls, 2);
  assert.equal(state.read().state, "admin");
  pending.reject(new LocalAccountError("AUTH_UNAVAILABLE", true));
  await checking;
  assert.equal(state.read().state, "admin");
  await state.refreshAdmin(false, false);
  assert.equal(state.read().state, "admin");
  await state.refreshAdmin(false, false);
  assert.deepEqual(state.read(), {state:"signed-in", userId:"A"});
});

test("admin grace does not survive expiry or a forced recheck of a moderation screen", async t => {
  let now = 100000, admin = true;
  t.mock.method(Date, "now", () => now);
  const state = createAccountSessionState(async () => {
    if (admin) return user("A", "admin");
    throw new LocalAccountError("AUTH_UNAVAILABLE", true);
  });
  await state.refresh();
  admin = false;
  await state.refreshAdmin(false, true);
  assert.equal(state.read().state, "unavailable");
  admin = true;
  await state.refresh();
  admin = false;
  now += 5 * 60000;
  await state.refreshAdmin(false, false);
  assert.deepEqual(state.read(), {state:"unavailable", userId:null});
});
