import assert from "node:assert/strict";
import { test } from "node:test";
import * as account from "../src/lib/local-account.ts";
import { createAccountSessionState } from "../src/lib/account-session-state.ts";

const user = { id: "12345678-1234-4321-8765-123456789abc", email: "fixture@example.invalid", role: "user", isBlocked: false };

test("a confirmed login and its shared header use one session read, also during focus", async () => {
  let reads = 0, release;
  const store = createAccountSessionState(async () => { reads++; return null; });
  await store.refresh();
  store.beginChange();
  const verification = new Promise(resolve => { release = resolve; });
  const result = store.endChange(verification);
  const focus = store.refresh(true);
  release(user);
  await Promise.all([result, focus]);
  assert.equal(reads, 1, "only the initial anonymous lookup makes an independent request");
  assert.equal(store.read().userId, user.id);
});

test("a newer change invalidates pending login verification", async () => {
  let release;
  const store = createAccountSessionState(async () => null);
  store.beginChange();
  const result = store.endChange(new Promise(resolve => { release = resolve; }));
  store.beginChange();
  release(user);
  await result;
  assert.equal(store.read().userId, null);
  await store.endChange();
  assert.equal(store.read().state, "signed-out");
});

test("only the original local event shares verification, other tabs must recheck their cookies", async t => {
  const previous = globalThis.window;
  const target = new EventTarget();
  globalThis.window = target;
  t.after(() => { if (previous === undefined) delete globalThis.window; else globalThis.window = previous; });
  const verification = Promise.resolve(user);
  let emitted, received, message;
  target.addEventListener("blizhniy-account-changed", event => {
    emitted = event;
    received = account.loginVerification(event);
  });
  assert.equal(typeof account.loginVerification, "function");
  account.notifyAccountSessionChange(false, { postMessage: value => { message = value; } }, verification);
  assert.equal(received, verification);
  assert.equal(account.loginVerification(emitted), undefined);
  assert.equal(account.loginVerification(new Event("blizhniy-account-changed")), undefined);
  assert.equal(message.type, "changed");
  assert.equal(account.isOwnLoginNotice(message), true);
  assert.equal(account.isOwnLoginNotice({type: "changed"}), false);
  assert.equal(account.isOwnLoginNotice({type: "changed", source: "another"}), false);
  assert.equal(JSON.stringify(message).includes(user.id), false);
  assert.equal(JSON.stringify(message).includes(user.email), false);
});
