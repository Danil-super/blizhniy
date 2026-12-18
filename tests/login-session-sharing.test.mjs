import assert from "node:assert/strict";
import { test } from "node:test";
import * as account from "../src/lib/local-account.ts";
import { createAccountSessionState } from "../src/lib/account-session-state.ts";

const user = { id: "12345678-1234-4321-8765-123456789abc", email: "fixture@example.invalid", role: "user", isBlocked: false };

test("tab focus hides the previous owner before its one transport retry and honors account changes", async t => {
  const store = createAccountSessionState(account.productionAccount.session);
  const fetch = t.mock.method(globalThis, "fetch", async path => {
    assert.equal(path, "/api/account/session");
    return Response.json({ user });
  });
  await store.refresh();
  const observations = [];
  fetch.mock.mockImplementation(async () => {
    observations.push(store.read().userId);
    throw new TypeError("disconnected");
  });
  await store.refresh(true, "focus");
  assert.deepEqual(observations, [user.id, null]);
  assert.equal(fetch.mock.callCount(), 3);
  assert.equal(store.read().state, "unavailable");

  fetch.mock.mockImplementation(async () => Response.json({ user }));
  await store.refresh();
  fetch.mock.mockImplementation(async () => {
    store.beginChange();
    throw new TypeError("disconnected");
  });
  await store.refresh(true, "focus");
  assert.equal(fetch.mock.callCount(), 5);
  fetch.mock.mockImplementation(async () => Response.json({ user: null }));
  await store.endChange();
  assert.equal(store.read().state, "signed-out");
});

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

test("login verification recovers one interrupted body or unavailable service within the same deadline", async t => {
  for (const fail of [
    () => new Response(new ReadableStream({ start(controller) { controller.error(new TypeError("disconnected")); } })),
    () => Response.json({ error: { code: "AUTH_UNAVAILABLE" } }, { status: 503 }),
    () => new Response("Bad gateway", { status: 502 }),
  ]) {
    const signals = [];
    const fetch = t.mock.method(globalThis, "fetch", async (path, init) => {
      assert.equal(path, "/api/account/session");
      assert.equal(init.body, "{}");
      signals.push(init.signal);
      return signals.length === 1 ? fail() : Response.json({ user });
    });
    const result = await account.productionAccount.session(() => true, user.id);
    assert.deepEqual(result, user);
    assert.equal(signals.length, 2);
    assert.equal(signals[0], signals[1]);
    fetch.mock.restore();
  }
});

test("login recovery respects denial, retry headers, invalid data and superseded attempts", async t => {
  for (const [response, current] of [
    [Response.json({ error: { code: "HTTPS_REQUIRED" } }, { status: 503 }), true],
    [Response.json({ error: { code: "RATE_LIMITED" } }, { status: 429 }), true],
    [new Response("Unavailable", { status: 503, headers: { "Retry-After": "30" } }), true],
    [new Response("{"), true],
    [new Response("Timeout", { status: 504 }), false],
  ]) {
    const fetch = t.mock.method(globalThis, "fetch", async () => response);
    await assert.rejects(account.productionAccount.session(() => current, user.id), account.LocalAccountError);
    assert.equal(fetch.mock.callCount(), 1);
    fetch.mock.restore();
  }
});

test("a missing or mismatched login session stays anonymous for the form and shared header", async t => {
  for (const response of [
    Response.json({ error: { code: "UNAUTHENTICATED" } }, { status: 401 }),
    Response.json({ user: null }),
    Response.json({ user: { ...user, id: "22345678-1234-4321-8765-123456789abc", role: "admin" } }),
  ]) {
    const fetch = t.mock.method(globalThis, "fetch", async () => response);
    const store = createAccountSessionState(account.productionAccount.session);
    store.beginChange();
    const verification = account.productionAccount.session(() => true, user.id);
    await store.endChange(verification);
    assert.equal(await verification, null);
    assert.deepEqual(store.read(), { state: "signed-out", userId: null });
    assert.equal(fetch.mock.callCount(), 1);
    fetch.mock.restore();
  }
});

test("a manual cookie recheck shares a read only with this document and does not finish a login mutation", t => {
  const previous = globalThis.window;
  const target = new EventTarget();
  globalThis.window = target;
  t.after(() => { if (previous === undefined) delete globalThis.window; else globalThis.window = previous; });
  let read, received, changes = 0;
  target.addEventListener("blizhniy-account-changed", () => { changes++; });
  target.addEventListener("blizhniy-account-read", event => {
    read = event;
    received = account.loginVerification(event);
  });
  const verification = Promise.resolve(user);
  account.notifyAccountSessionRead(verification);
  assert.equal(received, verification);
  assert.equal(changes, 0);
  assert.equal(account.loginVerification(read), undefined);
});
