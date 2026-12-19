import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import vm from "node:vm";
import * as validation from '../src/lib/account-validation.ts';
import { PasswordField } from './password-field-module.mjs';
import * as captchaProvider from './account-captcha-provider-module.mjs';
import * as browserProof from '../src/lib/account-browser-proof.ts';
import * as trustedProxy from '../src/lib/trusted-proxy-ip.ts';
import * as loginDestination from '../src/lib/production-login-destination.ts';

const require = createRequire(import.meta.url);
const ts = require("typescript"), React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
function load(path, deps, globals = {}) {
  const exports = {};
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL(`../${path}`, import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText, { ...globals, exports, require: (name) => Object.hasOwn(deps, name) ? deps[name] : require(name) });
  return exports;
}
const dependencies = {
  './AccountCaptchaProvider': captchaProvider,
  '@/lib/account-validation': validation,
  './PasswordField': { PasswordField },
  "@/lib/local-account": load("src/lib/local-account.ts", {}),
  "next/link": { default: ({ children, href, className }) => React.createElement("a", { href, className }, children) },
  "@/lib/registration-legal": { REGISTRATION_LEGAL_VERSIONS: { agreement: "test-version", privacy: "test-version" } },
  "@/components/TurnstileWidget": { TurnstileWidget: (props) => React.createElement("div", { "data-provider-required": String(props.requireProvider) }) },
};
test("primary registration reuses the validated form without showing local-only instructions and requires real CAPTCHA", () => {
  const { LocalRegistrationForm } = load("src/components/auth/LocalRegistrationForm.tsx", dependencies);
  const { ProductionRegistrationForm } = load("src/components/auth/ProductionRegistrationForm.tsx", { ...dependencies, "./LocalRegistrationForm": { LocalRegistrationForm } });
  const html = renderToStaticMarkup(React.createElement(ProductionRegistrationForm, { mode: "register" }));
  assert.doesNotMatch(html, /\.invalid|локальн|тестовый аккаунт/i);
  assert.match(html, /data-provider-required="true"/);
  assert.match(html, /пользовательское соглашение/);
  assert.match(html, /политикой обработки персональных данных/);
  assert.match(html, /type="submit"[^>]*disabled=""/);
  const local = renderToStaticMarkup(React.createElement(LocalRegistrationForm, { mode: "register" }));
  assert.match(local, /\.invalid/);
  assert.doesNotMatch(local, /data-provider-required/);
});
test("primary confirmation does not consume a link during SSR and navigation stays out of local routes", () => {
  const { LocalRegistrationForm } = load("src/components/auth/LocalRegistrationForm.tsx", dependencies);
  const html = renderToStaticMarkup(React.createElement(LocalRegistrationForm, { mode: "confirm", production: true }));
  assert.match(html, /href="\/auth\/register"/);
  assert.doesNotMatch(html, /auth\/local|#token=|Подтвердить email<\/button>/);
});

test("recovery SSR has a labelled email and a fail-closed CAPTCHA; reset waits for a fragment without collecting a password", () => {
  const { ProductionRecoveryForm } = load("src/components/auth/ProductionRecoveryForm.tsx", dependencies);
  const html = renderToStaticMarkup(React.createElement(ProductionRecoveryForm, { mode: "recover" }));
  assert.match(html, /type="email"/);
  assert.match(html, /data-provider-required="true"/);
  assert.match(html, /type="submit"[^>]*disabled=""/);
  assert.doesNotMatch(html, /type="password"/);
  const reset = renderToStaticMarkup(React.createElement(ProductionRecoveryForm, { mode: "reset" }));
  assert.match(reset, /Подготавливаем ссылку/);
  assert.doesNotMatch(reset, /type="password"|#token=/);
});

test("primary pages are opt-in, configuration failures never fall back or reveal server data", () => {
  const captured = [];
  const form = props => { captured.push(props); return React.createElement("div", null, "Account form"); };
  const deps = { ...dependencies,
    "next/navigation": { notFound: () => { throw new Error("not-found"); } },
    "@/lib/production-auth-config": { readProductionAuthConfig: () => ({ origin: "https://example.invalid", rateSecret: "must-stay-server-side", mailKeyFile: "/private/key" }) },
    "./ProductionRegistrationForm": { ProductionRegistrationForm: form },
    "./LocalAccountForm": { LocalAccountForm: form }, "./ProductionRecoveryForm": { ProductionRecoveryForm: form },
    "./ProductionLoginForm": { ProductionLoginForm: form },
  };
  const page = (env, config = deps["@/lib/production-auth-config"]) => load("src/components/auth/ProductionAuthPage.tsx", {
    ...deps, "@/lib/production-auth-config": config,
  }, { process: { env } }).ProductionAuthPage;
  for (const mode of [undefined, "local", "unexpected"]) assert.throws(() => page({ BLIZHNIY_AUTH_MODE: mode })({ mode: "register" }), /not-found/);
  const html = renderToStaticMarkup(React.createElement(page({ BLIZHNIY_AUTH_MODE: "postgres" }), { mode: "register" }));
  assert.deepEqual(JSON.parse(JSON.stringify(captured)), [{ mode: "register" }]);
  assert.doesNotMatch(html, /must-stay-server-side|\/private\/key/);
  assert.doesNotMatch(html, /href="\/auth\/register"/);
  assert.match(html, /Уже есть аккаунт/);
  captured.length = 0;
  const failed = renderToStaticMarkup(React.createElement(page({ BLIZHNIY_AUTH_MODE: "postgres" }, {
    readProductionAuthConfig: () => { throw new Error("private configuration failure"); },
  }), { mode: "register" }));
  assert.match(failed, /Сервис аккаунтов временно недоступен/);
  assert.doesNotMatch(failed, /private configuration|Account form/);
  assert.equal(captured.length, 0);
});

test("shared root selects public backend and CAPTCHA settings after the request boundary and never serializes config secrets", async () => {
  let release;
  const connected = new Promise(resolve => { release = resolve; });
  const environment = { BLIZHNIY_DB_PASSWORD: "synthetic-root-password", TURNSTILE_SECRET_KEY: "synthetic-root-captcha",
    NEXT_PUBLIC_TURNSTILE_SITE_KEY: "synthetic-before-request-key", NEXT_PUBLIC_SUPABASE_URL: "https://synthetic-legacy.invalid",
    NEXT_PUBLIC_SUPABASE_ANON_KEY: "synthetic-legacy-anon", SUPABASE_SERVICE_ROLE_KEY: "synthetic-private-service-key",
    NEXT_PUBLIC_2GIS_API_KEY: 'synthetic-map-"<key>', BLIZHNIY_YANDEX_METRICA_ID: "246801357" };
  const backends = [];
  const analytics = [];
  const publicRuntime = load("src/lib/public-runtime-config.ts", {}, { process: { env: environment } });
  const { default: Root } = load("src/app/layout.tsx", {
    "next/server": { connection: () => connected },
    'next/headers': { headers: async () => new Headers() },
    '@/components/auth/AccountCaptchaProvider': captchaProvider,
    '@/lib/account-browser-proof': browserProof,
    '@/lib/trusted-proxy-ip': trustedProxy,
    '@/lib/telegram-phone-config': load('src/lib/telegram-phone-config.ts', {}, {process:{env:environment},URL}),
    '@/components/phone/PhonePlacementProvider': {PhonePlacementProvider:({children})=>children},
    '@/components/payments/PlacementReturnNotice': {PlacementReturnNoticeProvider:({children})=>children},
    '@/lib/listing-workflow-config': load('src/lib/listing-workflow-config.ts', {}, {process:{env:environment},URL}),
    '@/lib/work-owner-actions-contract': {readWorkOwnerActionsEnabled:()=>false},
    '@/lib/placement-renewal-config': {readPlacementRenewalsEnabled:()=>false},
    '@/lib/service-checkout-config': {readServiceCheckoutEnabled:()=>false},
    '@/lib/specialist-checkout-config': {readSpecialistCheckoutEnabled:()=>false},
    '@/components/listings/ListingWorkflowProvider': load('src/components/listings/ListingWorkflowProvider.tsx', {
      '@/components/auth/AccountAuthProvider': {usePrimaryAccountAuth:()=>null},
    }),
    "@/lib/site-url": { getPublicSiteUrl: () => "https://example.invalid" },
    "@/lib/turnstile-public-config": load("src/lib/turnstile-public-config.ts", {}, { process: { env: environment } }),
    "@/lib/public-runtime-config": publicRuntime,
    "@/lib/metrica-config": load("src/lib/metrica-config.ts", { "./public-runtime-config": publicRuntime }, { process: { env: environment } }),
    "@/components/YandexMetrica": { YandexMetrica: props => { analytics.push(props); return null; } },
    "@/components/auth/AccountAuthProvider": { AccountAuthProvider: ({ backend, children }) => { backends.push(backend); return children; } },
    "@/components/SiteFooter": { SiteFooter: () => null },
    "@/components/CookieNotice": { CookieNotice: () => null },
    "@/lib/cookie-notice": load("src/lib/cookie-notice.ts", {}),
    "@/components/MobileBottomNav": { MobileBottomNav: () => null },
    "@/components/BookingLegacyStorageCleanup": { BookingLegacyStorageCleanup: () => null },
    "./globals.css": {},
  }, { process: { env: environment }, URL });
  const pending = Root({ children: React.createElement("main", null, "Synthetic page") });
  environment.BLIZHNIY_AUTH_MODE = "postgres";
  environment.BLIZHNIY_YANDEX_METRICA_ID = " 135790246 ";
  environment.NEXT_PUBLIC_TURNSTILE_SITE_KEY = "synthetic-root-site-key"; release();
  const html = renderToStaticMarkup(await pending);
  assert.match(html, /name="blizhniy-auth-backend" content="postgres"/);
  assert.match(html, /name="blizhniy-turnstile-site-key" content="synthetic-root-site-key"/);
  assert.equal(html.includes("synthetic-before-request-key"), false);
  assert.match(html, /name="blizhniy-metrica-id" content="135790246"/);
  assert.equal(html.includes("246801357"), false);
  assert.equal(analytics.at(-1).counterId, 135790246);
  assert.equal(analytics.at(-1).siteUrl, "https://example.invalid");
  assert.deepEqual(backends, ["postgres"]);
  assert.match(html, /name="blizhniy-legacy-url" content=""/);
  assert.match(html, /name="blizhniy-legacy-anon-key" content=""/);
  assert.match(html, /name="blizhniy-dgis-key" content="synthetic-map-&quot;&lt;key&gt;"/);
  assert.equal(html.includes(environment.NEXT_PUBLIC_SUPABASE_ANON_KEY), false);
  assert.equal(html.includes(environment.SUPABASE_SERVICE_ROLE_KEY), false);
  for (const secret of [environment.BLIZHNIY_DB_PASSWORD, environment.TURNSTILE_SECRET_KEY]) assert.equal(html.includes(secret), false);
  environment.BLIZHNIY_AUTH_MODE = "invalid";
  assert.match(renderToStaticMarkup(await Root({ children: null })), /content="unavailable"/);
  delete environment.BLIZHNIY_AUTH_MODE;
  const legacy = renderToStaticMarkup(await Root({ children: null }));
  assert.match(legacy, /name="blizhniy-legacy-url" content="https:\/\/synthetic-legacy.invalid"/);
  assert.match(legacy, /name="blizhniy-legacy-anon-key" content="synthetic-legacy-anon"/);
  assert.equal(legacy.includes(environment.SUPABASE_SERVICE_ROLE_KEY), false);
  environment.BLIZHNIY_YANDEX_METRICA_ID = "357912468";
  const changed = renderToStaticMarkup(await Root({ children: null }));
  assert.match(changed, /name="blizhniy-metrica-id" content="357912468"/);
  assert.equal(changed.includes("135790246"), false);
  assert.equal(analytics.at(-1).counterId, 357912468);
  environment.BLIZHNIY_YANDEX_METRICA_MODE = "measurement-protocol";
  environment.BLIZHNIY_YANDEX_METRICA_MEASUREMENT_TOKEN = "00000000-0000-4000-8000-000000000000";
  const measured = renderToStaticMarkup(await Root({ children: null }));
  assert.match(measured, /name="blizhniy-metrica-id" content="357912468"/);
  assert.ok(!measured.includes(environment.BLIZHNIY_YANDEX_METRICA_MEASUREMENT_TOKEN));
  assert.equal(analytics.at(-1).transport, "measurement-protocol");
  assert.ok(!JSON.stringify(analytics.at(-1)).includes(environment.BLIZHNIY_YANDEX_METRICA_MEASUREMENT_TOKEN));
  delete environment.BLIZHNIY_YANDEX_METRICA_MEASUREMENT_TOKEN;
  assert.doesNotMatch(renderToStaticMarkup(await Root({ children: null })), /name="blizhniy-metrica-id"/);
  delete environment.BLIZHNIY_YANDEX_METRICA_MODE;
  for (const id of [undefined, "", "0", "9007199254740992", 'synthetic-invalid-metrica\"><script>']) {
    if (id === undefined) delete environment.BLIZHNIY_YANDEX_METRICA_ID;
    else environment.BLIZHNIY_YANDEX_METRICA_ID = id;
    const disabled = renderToStaticMarkup(await Root({ children: null }));
    assert.doesNotMatch(disabled, /blizhniy-metrica-id|synthetic-invalid-metrica/);
    assert.equal(analytics.at(-1).counterId, null);
    assert.equal(disabled.includes(environment.SUPABASE_SERVICE_ROLE_KEY), false);
    for (const secret of [environment.BLIZHNIY_DB_PASSWORD, environment.TURNSTILE_SECRET_KEY]) assert.equal(disabled.includes(secret), false);
  }
});

test("primary administrator UI state never queries legacy roles and errors stay fail-closed", () => {
  for (const [state, expected] of [["loading", "loading"], ["admin", "admin"], ["signed-in", "forbidden"], ["signed-out", "signed-out"], ["unavailable", "error"]]) {
    const effects = [];
    const { useAdminAccess: readAdminSnapshot } = load("src/components/auth/useAdminAccess.ts", {
      "react": { useState: initial => [initial, () => {}], useEffect: effect => effects.push(effect) },
      "@/components/auth/AccountAuthProvider": { usePrimaryAccountAuth: () => ({ state, userId: state === "admin" ? "synthetic-admin" : null }) },
      "@/lib/supabase-browser": {
        isSupabaseBrowserConfigured: () => assert.fail("primary UI cannot consult legacy configuration"),
        getSupabaseBrowserClient: () => assert.fail("primary UI cannot create a legacy client"),
      },
    });
    const snapshot = readAdminSnapshot(); effects.forEach(effect => effect());
    assert.equal(snapshot.state, expected);
    assert.equal(Boolean(snapshot.message), state === "unavailable");
  }
});

test("primary publication login retains one main h1 and does not render the legacy form", () => {
  const { LocalAccountForm } = load("src/components/auth/LocalAccountForm.tsx", dependencies);
  const { PublicationAuthGate } = load("src/components/auth/PublicationAuthGate.tsx", {
    ...dependencies,
    "@/components/auth/useAuthState": { useAuthState: () => ({ state: "signed-out", userId: null }) },
    "@/components/auth/AccountAuthProvider": { usePrimaryAccountAuth: () => ({ state: "signed-out", userId: null }) },
    "@/components/auth/LocalAccountForm": { LocalAccountForm },
    "@/components/auth/AuthForm": { AuthForm: () => assert.fail("primary gate cannot render legacy Auth") },
  });
  const html = renderToStaticMarkup(React.createElement(PublicationAuthGate));
  assert.equal((html.match(/<h1(?:\s|>)/g) ?? []).length, 1);
  assert.match(html, /<h2[^>]*>Вход<\/h2>/);
  for (const preserveDraftDuringRecheck of [false, true]) {
    const guest = renderToStaticMarkup(React.createElement(PublicationAuthGate, { preserveDraftDuringRecheck }));
    for (const href of ["/auth/register", "/auth/recover"]) {
      assert.ok(guest.includes('href="' + href + '" target="_blank" rel="noopener noreferrer"'));
    }
  }
});

test("draft gate offers a retry when the first session check fails, without mounting the editor", () => {
  const auth = { state: "unavailable", userId: null };
  const { PublicationAuthGate } = load("src/components/auth/PublicationAuthGate.tsx", {
    ...dependencies,
    "@/components/auth/useAuthState": { useAuthState: () => auth },
    "@/components/auth/AccountAuthProvider": { usePrimaryAccountAuth: () => auth },
    "@/components/auth/LocalAccountForm": { LocalAccountForm: () => assert.fail("session is unknown") },
    "@/components/auth/AuthForm": { AuthForm: () => assert.fail("unexpected legacy login") },
  });
  const editor = () => assert.fail("unverified editor must stay hidden");
  const render = () => renderToStaticMarkup(React.createElement(PublicationAuthGate,
    { preserveDraftDuringRecheck: true }, React.createElement(editor)));
  assert.match(render(), /<button[^>]*>Повторить проверку входа<\/button>/);
  auth.state = "loading";
  assert.doesNotMatch(render(), /Повторить проверку входа/);
});

test("verified standalone login returns only to an exact local payment or vacancy URL", () => {
  const id = "12345678-1234-4321-8765-123456789abc", location = { search: "" }, visits = [];
  const { ProductionLoginForm } = load("src/components/auth/ProductionLoginForm.tsx", {
    react: { useCallback: fn => fn },
    "next/navigation": { useRouter: () => ({ replace: value => visits.push(value) }) },
    "@/lib/production-login-destination": loginDestination,
    "./LocalAccountForm": { LocalAccountForm: () => null },
  }, { window: { location }, URLSearchParams });
  const restored = [];
  location.replace = value => restored.push(value);
  const base = "/oplata/" + id;
  for (const suffix of ["", "?type=vacancy", "?type=workRequest", "?type=application", "?type=specialist"]) {
    location.search = new URLSearchParams({ returnTo: base + suffix }).toString();
    ProductionLoginForm().props.onLoginVerified();
    assert.equal(visits.pop(), base + suffix);
    ProductionLoginForm().props.onLoginVerified("session");
    assert.equal(restored.pop(), base + suffix);
  }
  for (const suffix of ["?resume=1", "?type=workRequest&resume=1", "?type=vacancy&resume=1", "?type=specialist&resume=1"]) {
    location.search = new URLSearchParams({ returnTo: base + suffix }).toString();
    ProductionLoginForm().props.onLoginVerified();
    assert.equal(visits.pop(), base + suffix);
    ProductionLoginForm().props.onLoginVerified("session");
    assert.equal(restored.pop(), base + suffix);
  }
  for (const suffix of ["?type=application&resume=1", "?resume=0", "?type=workRequest&resume=1&resume=1", "?resume=1&next=other"]) {
    location.search = new URLSearchParams({ returnTo: base + suffix }).toString();
    ProductionLoginForm().props.onLoginVerified();
    assert.equal(visits.pop(), "/");
  }
  const vacancy = "/vakansiya/" + id;
  location.search = new URLSearchParams({ returnTo: vacancy }).toString();
  ProductionLoginForm().props.onLoginVerified();
  assert.equal(visits.pop(), vacancy);
  ProductionLoginForm().props.onLoginVerified("session");
  assert.equal(restored.pop(), vacancy);
  for (const search of ["", "returnTo=//example.invalid", "returnTo=/oplata/bad",
    new URLSearchParams({ returnTo: vacancy + "?city=sochi" }).toString(),
    new URLSearchParams({ returnTo: base + "?type=other" }).toString(),
    new URLSearchParams([["returnTo", base], ["returnTo", base]]).toString()]) {
    location.search = search;
    ProductionLoginForm().props.onLoginVerified();
    assert.equal(visits.pop(), "/");
    ProductionLoginForm().props.onLoginVerified("session");
    assert.deepEqual(visits, []);
    assert.deepEqual(restored, []);
  }
});
