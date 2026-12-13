import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import { fairCategories } from "../src/lib/data.ts";
import { nextFairEvent } from "../src/lib/fair-calendar.ts";
import { readAccountTestPaymentConfig } from "../src/lib/account-test-payment-config.ts";
import { readListingCheckoutConfig } from "../src/lib/listing-checkout-config.ts";

const require = createRequire(import.meta.url), ts = require("typescript"), React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const fair = { id: "fair-participation", action: "fair_participation", name: "Stored fair", price: 7.29, durationDays: null, active: true };
const accountTestEnv = {
  BLIZHNIY_AUTH_MODE: "postgres",
  BLIZHNIY_AUTH_ORIGIN: "https://xn----9sbphbgks4a4a.xn--p1ai",
  BLIZHNIY_LISTING_WORKFLOW: "postmoderation",
  BLIZHNIY_LISTING_CHECKOUT: "prepare-only",
  BLIZHNIY_LISTING_PAYMENT: "account-publication-test",
  BLIZHNIY_PAYMENT_MODE: "test",
  BLIZHNIY_PAYMENT_SHOP_ID: "12345",
  BLIZHNIY_PAYMENT_RECEIPT_VAT: "1",
  BLIZHNIY_PAYMENT_TEST_USER_ID: "11111111-1111-4111-8111-111111111111",
  YOOKASSA_SHOP_ID: "12345",
  YOOKASSA_SECRET_KEY: "test_private-fixture",
};
function display() {
  const exports = {};
  const source = readFileSync(new URL("../src/lib/tariff-display.ts", import.meta.url), "utf8");
  new Function("exports", ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText)(exports);
  return exports;
}
function page(kind, tariffs, specialistCheckout = false, readSpecialistAccountTest = () => null, env = accountTestEnv) {
  const paths = {
    fair: "src/components/FairPages.tsx",
    tariffs: "src/app/tarify/page.tsx",
    guide: "src/app/kak-rabotaet/page.tsx",
  };
  assert.ok(Object.hasOwn(paths, kind));
  const source = readFileSync(new URL(`../${paths[kind]}`, import.meta.url), "utf8"), exports = {};
  const dependencies = {
    "next/link": { __esModule: true, default: ({ children, ...props }) => React.createElement("a", props, children) },
    "next/image": { __esModule: true, default: props => React.createElement("img", props) },
    "@/lib/public-tariffs": { getPublicTariffs: async () => tariffs },
    "@/lib/specialist-checkout-config": { readSpecialistCheckoutEnabled: () => specialistCheckout, readSpecialistAccountTest },
    "@/lib/account-test-payment-config": { readAccountTestPaymentConfig },
    "@/lib/listing-checkout-config": { readListingCheckoutConfig },
    "@/components/SiteHeader": { SiteHeader: () => React.createElement("header") },
    "@/components/BrandName": { BrandName: () => "БЛИЖНИЙ" },
    "@/components/FairApplicationForm": { FairApplicationForm: () => React.createElement("form") },
    "@/components/PublicPublicationTerms": { PublicPublicationTerms: () => assert.fail("empty fixture must not display publication terms") },
    "@/components/LocationMap": { LocationMap: () => React.createElement("div") },
    "@/lib/data": { fairCategories },
    "@/lib/fair-calendar": { nextFairEvent },
    "@/lib/fair-application-store": { listStoredFairApplications: async () => [] },
    "@/lib/storage-upload": { publicMediaUrl: () => assert.fail("empty fixture must not fetch media") },
  };
  new Function("require", "exports", "process", ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  }).outputText)(path => {
    if (Object.hasOwn(dependencies, path)) return dependencies[path];
    if (path === "@/lib/tariff-display") return display();
    if (["react/jsx-runtime", "lucide-react"].includes(path)) return require(path);
    throw new Error("Unapproved tariff presentation import");
  }, exports, { env });
  return exports;
}

test("fair homepage never advertises a static participation price when the tariff is missing", async () => {
  const html = renderToStaticMarkup(await page("fair", []).FairHomePage());
  assert.doesNotMatch(html, /1000\s*₽/);
  assert.match(html, /временно недоступен/);
});
test("fair application form never substitutes a static participation price", async () => {
  const html = renderToStaticMarkup(await page("fair", []).FairApplicationFormPage({}));
  assert.doesNotMatch(html, /1000\s*₽/);
  assert.match(html, /временно недоступен/);
});
test("inactive fair tariff remains unavailable rather than advertising its stale price", async () => {
  const html = renderToStaticMarkup(await page("fair", [{ ...fair, active: false }]).FairHomePage());
  assert.doesNotMatch(html, /7\.29\s*₽/);
  assert.match(html, /временно недоступен/);
});
test("inactive public tariff card has an explicit status instead of a purchase link", async () => {
  const tariff = { ...fair, action: "listing_publication", id: "listing-publication", active: false };
  const html = renderToStaticMarkup(await page("tariffs", [tariff]).default());
  assert.doesNotMatch(html, /href="\/razmestit\/obyavlenie"/);
  assert.match(html, /Тариф временно недоступен/);
});
test("active free fair tariff displays zero and preserves the application link", async () => {
  const html = renderToStaticMarkup(await page("fair", [{ ...fair, price: 0 }]).FairHomePage());
  assert.match(html, /0\s*₽/);
  assert.match(html, /href="\/yarmarka-masterov\/zayavka"/);
  assert.doesNotMatch(html, /1000\s*₽/);
});
test("active public tariff keeps its stored display price and existing action", async () => {
  const html = renderToStaticMarkup(await page("tariffs", [fair]).default());
  assert.match(html, /7\.29\s*₽/);
  assert.match(html, /href="\/yarmarka-masterov\/zayavka"/);
});
test("public guide describes checkout recovery, refund requests and order contact disclosure", () => {
  const guide = renderToStaticMarkup(page("guide", []).default());
  assert.doesNotMatch(guide, /черновик/i);
  assert.match(guide, /Если сайт попросит подтвердить номер телефона/);
  assert.match(guide, /«Платежи».*«Продолжить»/);
  assert.match(guide, /«Запросить возврат».*отправьте письмо в поддержку/);
  assert.match(guide, /Контакты заказчика и исполнителя откроются только после выбора исполнителя/);
});
test("public guide and tariffs explain that fair payment is unavailable even with a stored tariff", async () => {
  const tariffs = renderToStaticMarkup(await page("tariffs", [fair]).default());
  const guide = renderToStaticMarkup(page("guide", []).default());
  assert.match(tariffs, /Оплата участия в ярмарке пока недоступна/);
  assert.match(guide, /Оплата участия в ярмарке пока недоступна/);
  assert.match(guide, /Контакты вакансий и заказов закрыты на публичной странице/);
  assert.match(guide, /Подтверждённый отклик поступает автору публикации в личный кабинет/);
});
for (const [action, href, label] of [
  ["listing_publication", "/razmestit/obyavlenie", "Создать объявление"],
  ["vacancy_publication", "/rabota/vakansii/sozdat", "Разместить вакансию"],
  ["work_request_publication", "/rabota/zakazy/sozdat", "Разместить заказ"],
  ["specialist_publication", "/rabota/specialisty/anketa", "Подготовить черновик анкеты"],
  ["job_response", "/rabota/vakansii", "Найти вакансию"],
  ["fair_participation", "/yarmarka-masterov/zayavka", "Подать заявку"],
  ["ad_marquee", "/reklama/begushchaya-stroka", "Разместить текст"],
]) test(`public ${action} tariff opens its matching action`, async () => {
  const html = renderToStaticMarkup(await page("tariffs", [{ ...fair, action }]).default());
  assert.ok(html.includes(`href="${href}"`));
  assert.ok(html.includes(label));
});
test("one response tariff covers vacancies and orders without linking unavailable actions", async () => {
  const tariff = { ...fair, id: "job-response", action: "job_response", name: "Отклик на вакансию", price: 99 };
  const render = async active => renderToStaticMarkup(await page("tariffs", [{ ...tariff, active }]).default());
  const active = await render(true);
  assert.match(active, /99 ₽/);
  assert.match(active, /На вакансию или заказ/);
  assert.match(active, /href="\/rabota\/vakansii"[^>]*>Найти вакансию</);
  assert.match(active, /href="\/rabota\/zakazy"[^>]*>Найти заказ</);

  const inactive = await render(false);
  assert.match(inactive, /Тариф временно недоступен/);
  assert.doesNotMatch(inactive, /99 ₽|href="\/rabota\/(?:vakansii|zakazy)"/);
});
test("public tariffs explain the limited TEST release before offering placement actions", async () => {
  const html = renderToStaticMarkup(await page("tariffs", [{ ...fair, action: "listing_publication" }]).default());
  assert.match(html, /Оплата без списания доступна пользователям с допуском/);
  assert.doesNotMatch(html, /Тестовая оплата|Реальные деньги не списываются/);
  assert.doesNotMatch(html, /Результат теста указан на экране оплаты/);
  assert.doesNotMatch(html, /После подтверждения платежа размещение становится активным/);
});
test("public tariffs describe registered TEST access without advertising a private allowlist", async () => {
  const env = { ...accountTestEnv, BLIZHNIY_TEST_ACCESS: "registered" };
  const hosted = () => ({ merchant: readAccountTestPaymentConfig(env, readListingCheckoutConfig(env, env.BLIZHNIY_AUTH_ORIGIN)) });
  const html = renderToStaticMarkup(await page("tariffs", [{ ...fair, action: "specialist_publication" }], false, hosted, env).default());
  assert.match(html, /Оплата без списания доступна пользователям с подтверждённой почтой/);
  assert.match(html, /Оплата анкеты доступна после одобрения/);
  assert.match(html, /При первом размещении оплатить анкету можно и во время проверки, если доступна кнопка «К оплате»/);
  assert.doesNotMatch(html, /Тестовая оплата|Реальные деньги не списываются/);
  assert.doesNotMatch(html, /пользователям с допуском|test_private-fixture/);
});

test("public tariffs avoid advertising disabled or invalid TEST checkout", async () => {
  for (const env of [{}, { ...accountTestEnv, BLIZHNIY_TEST_ACCESS: "registered", YOOKASSA_SECRET_KEY: "invalid-fixture" }]) {
    const html = renderToStaticMarkup(await page("tariffs", [{ ...fair, action: "listing_publication" }], false, () => null, env).default());
    assert.doesNotMatch(html, /Оплата без списания доступна|Результат теста|invalid-fixture/);
    assert.match(html, /Создать объявление/);
  }
});
test("local specialist tariff describes moderation and synthetic placement only when enabled", async () => {
  const tariffs = [{ ...fair, action: "specialist_publication", id: "specialist-publication" }];
  const html = renderToStaticMarkup(await page("tariffs", tariffs, true).default());
  assert.match(html, /Анкету можно оплатить без списания/);
  assert.doesNotMatch(html, /Публикация и оплата анкеты временно недоступны/);
  const disabled = renderToStaticMarkup(await page("tariffs", tariffs).default());
  assert.match(disabled, /Публикация и оплата анкеты временно недоступны/);
});
test("hosted specialist tariff explains restricted TEST access and keeps the draft entry point", async () => {
  const tariffs = [{ ...fair, action: "specialist_publication" }];
  const hosted = () => ({ merchant: { ownerId: "private-owner-fixture", secretKey: "private-merchant-fixture" } });
  const render = async rows => renderToStaticMarkup(await page("tariffs", rows, false, hosted).default());
  const active = await render(tariffs);
  assert.match(active, /Оплата анкеты доступна пользователям с допуском/);
  assert.doesNotMatch(active, /Черновик можно сохранить без оплаты/);
  assert.match(active, /href="\/rabota\/specialisty\/anketa"[^>]*>Подготовить анкету</);
  assert.doesNotMatch(active, /временно недоступны|симуляция|private-owner-fixture|private-merchant-fixture/);
  const inactive = await render([{ ...tariffs[0], active: false }]);
  assert.match(inactive, /Тариф временно недоступен/);
  assert.doesNotMatch(inactive, /Оплата анкеты доступна|href="\/rabota\/specialisty\/anketa"/);
});

test("invalid hosted specialist settings leave the public tariff and draft route available", async () => {
  const invalid = () => { throw new Error("private-configuration-fixture"); };
  const html = renderToStaticMarkup(await page("tariffs", [{ ...fair, action: "specialist_publication" }], false, invalid).default());
  assert.match(html, /Публикация и оплата анкеты временно недоступны/);
  assert.match(html, /Подготовить черновик анкеты/);
  assert.doesNotMatch(html, /private-configuration-fixture|Оплата анкеты доступна/);
});

test("price labels distinguish active zero from missing or inactive tariffs", () => {
  const { formatTariffPrice } = display();
  assert.equal(formatTariffPrice({ ...fair, price: 0 }), "0 ₽");
  assert.equal(formatTariffPrice(fair), "7.29 ₽");
  assert.equal(formatTariffPrice(), "временно недоступен");
  assert.equal(formatTariffPrice({ ...fair, active: false }), "временно недоступен");
});
test("listing terms use the stored duration without inventing a thirty-day entitlement", () => {
  const { formatListingPublicationTerm } = display();
  assert.equal(formatListingPublicationTerm({ ...fair, durationDays: 7 }), "После оплаты объявление будет опубликовано на 7 дней.");
  for (const tariff of [undefined, { ...fair, active: false }, fair]) {
    assert.doesNotMatch(formatListingPublicationTerm(tariff), /30|на .* дней/);
  }
});

test("duration labels never invent a seven-day advertising term", () => {
  const { formatTariffDuration } = display();
  assert.equal(formatTariffDuration({ ...fair, durationDays: 10 }), "10 дн.");
  assert.equal(formatTariffDuration(fair), "не указан");
  assert.equal(formatTariffDuration(), "временно недоступен");
  assert.equal(formatTariffDuration({ ...fair, active: false, durationDays: 7 }), "временно недоступен");
});

test("a missing placement term never turns a listing, job, order or profile into a one-off service", async () => {
  for (const action of ["listing_publication", "vacancy_publication", "work_request_publication", "specialist_publication"]) {
    const tariff = { ...fair, action, durationDays: null };
    const html = renderToStaticMarkup(await page("tariffs", [tariff]).default());
    assert.match(html, /Срок размещения не указан/);
    assert.doesNotMatch(html, /Разовое действие/);
    assert.match(html, /<a href=/);
  }
  const once = renderToStaticMarkup(await page("tariffs", [{ ...fair, action: "job_response" }]).default());
  assert.match(once, /Разовое действие/);
});
