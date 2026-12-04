import type { Metadata } from "next";
import Link from "next/link";
import { CreditCard, ShieldCheck } from "lucide-react";
import { SiteHeader } from "@/components/SiteHeader";
import { readAccountTestPaymentConfig } from "@/lib/account-test-payment-config";
import { readListingCheckoutConfig } from "@/lib/listing-checkout-config";
import { getPublicTariffs } from "@/lib/public-tariffs";
import type { Tariff } from "@/lib/types";
import { formatTariffPrice } from "@/lib/tariff-display";
import { readSpecialistAccountTest, readSpecialistCheckoutEnabled } from "@/lib/specialist-checkout-config";

function hostedCheckoutNotice(): string | undefined {
  const origin = process.env.BLIZHNIY_AUTH_ORIGIN;
  if (!origin) return;

  try {
    const checkout = readListingCheckoutConfig(process.env, origin);
    const merchant = checkout && readAccountTestPaymentConfig(process.env, checkout);
    if (merchant) {
      return merchant.registeredAccounts
        ? "Тестовая оплата открыта зарегистрированным пользователям с подтверждённой почтой. Реальные деньги не списываются."
        : "Оплата пока доступна только участникам тестирования. Реальные деньги не списываются. Остальные пользователи могут сохранять черновики.";
    }
  } catch {
    // Keep draft links usable when checkout configuration is invalid.
  }
}

function specialistCheckoutNotice(): string | undefined {
  try {
    const specialist = readSpecialistAccountTest();
    if (specialist) {
      return specialist.merchant.registeredAccounts
        ? "Тестовая оплата анкеты доступна после одобрения её текущей версии. Черновик можно сохранить без оплаты."
        : "Тестовая оплата анкеты доступна участникам с допуском. Черновик можно сохранить без оплаты.";
    }
    if (readSpecialistCheckoutEnabled()) {
      return "Локальная проверка: модерация, симуляция оплаты и публикация анкеты. Реальные деньги не списываются.";
    }
  } catch {
    // Keep the draft link usable when checkout configuration is invalid.
  }
}

function tariffDetail(tariff: Tariff) {
  if (tariff.durationDays !== null) return `Срок размещения — ${tariff.durationDays} дн.`;
  if (tariff.action === "job_response") return "Разовое действие. На вакансию или заказ.";
  return tariff.action === "fair_participation" ? "Разовое действие" : "Срок размещения не указан";
}

function tariffCta(tariff: Tariff, specialistCheckout = false) {
  if (tariff.action === "listing_publication") {
    return { href: "/razmestit/obyavlenie", label: "Создать объявление" };
  }

  if (tariff.action === "vacancy_publication") {
    return { href: "/rabota/vakansii/sozdat", label: "Разместить вакансию" };
  }

  if (tariff.action === "work_request_publication") {
    return { href: "/rabota/zakazy/sozdat", label: "Разместить заказ" };
  }

  if (tariff.action === "specialist_publication") {
    return { href: "/rabota/specialisty/anketa", label: specialistCheckout ? "Подготовить анкету" : "Подготовить черновик анкеты" };
  }

  if (tariff.action === "job_response") {
    return { href: "/rabota/vakansii", label: "Найти вакансию" };
  }

  if (tariff.action === "fair_participation") {
    return { href: "/yarmarka-masterov/zayavka", label: "Подать заявку" };
  }

  if (tariff.action === "ad_marquee") {
    return { href: "/reklama/begushchaya-stroka", label: "Разместить текст" };
  }

  return { href: "/cabinet", label: "Открыть кабинет" };
}

export const metadata: Metadata = {
  title: "Тарифы",
  description: "Стоимость и сроки размещения объявлений, вакансий, заказов и анкет специалистов на БЛИЖНИЙ.",
  alternates: { canonical: "/tarify" },
};

export default async function Page() {
  const tariffs = await getPublicTariffs();
  const testNotice = hostedCheckoutNotice();
  const specialistNotice = specialistCheckoutNotice();

  return (
    <>
      <SiteHeader />
      <main className="page-container py-8 sm:py-12">
        <section className="max-w-4xl">
          <p className="text-sm font-bold uppercase tracking-wide text-[#087f2b]">Оплата публикаций</p>
          <h1 className="mt-3 text-2xl font-bold leading-tight text-[#060b27] sm:text-4xl">Тарифы</h1>
          <p className="mt-4 text-base leading-7 text-slate-600 sm:text-lg sm:leading-8">
            Выберите нужное действие и сохраните черновик. Доступность оплаты и условия размещения будут показаны перед оплатой.
          </p>
          {testNotice ? (
            <p className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm leading-6 text-amber-900">{testNotice}</p>
          ) : null}
        </section>

        {tariffs.length ? (
        <section className="mt-8 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          {tariffs.map((tariff) => {
            const cta = tariffCta(tariff, Boolean(specialistNotice));

            return (
              <article key={tariff.id} className="rounded-xl border border-slate-200 bg-white p-5 shadow-card">
                <div className="flex items-center justify-between gap-3">
                  <h2 className="text-xl font-bold text-[#060b27]">{tariff.name}</h2>
                  <CreditCard className="h-5 w-5 shrink-0 text-[#0875d1]" />
                </div>
                {tariff.active ? <p className="mt-4 text-2xl font-bold text-[#0875d1]">{formatTariffPrice(tariff)}</p> : null}
                <p className="mt-2 text-sm leading-6 text-slate-600">{tariffDetail(tariff)}</p>
                {tariff.active && tariff.action === "specialist_publication" ? (
                  <p className="mt-2 text-sm font-semibold leading-6 text-amber-700">{specialistNotice ?? "Публикация и оплата анкеты временно недоступны. Черновик можно сохранить."}</p>
                ) : null}
                {tariff.active && tariff.action === "fair_participation" ? (
                  <p className="mt-2 text-sm font-semibold leading-6 text-amber-700">Оплата участия в ярмарке пока недоступна.</p>
                ) : null}
                {tariff.active ? <Link href={cta.href} className="mt-5 inline-flex h-11 w-full items-center justify-center rounded-lg bg-[#087f2b] text-sm font-bold text-white">
                  {cta.label}
                </Link> : <p role="status" className="mt-5 text-sm font-semibold leading-6 text-slate-700">Тариф временно недоступен</p>}
                {tariff.active && tariff.action === "job_response" ? (
                  <Link href="/rabota/zakazy" className="mt-2 inline-flex min-h-11 items-center justify-center rounded-lg border border-slate-300 px-3 text-sm font-bold text-slate-800">
                    Найти заказ
                  </Link>
                ) : null}
              </article>
            );
          })}
        </section>
        ) : (
          <section className="mt-8 rounded-xl border border-amber-200 bg-amber-50 p-5 text-sm font-semibold leading-6 text-amber-800">
            Тарифы пока не настроены в базе. Пожалуйста, вернитесь позже.
          </section>
        )}

        <section className="mt-8 grid gap-4 lg:grid-cols-2">
          <article className="rounded-xl border border-blue-200 bg-blue-50 p-5 sm:p-6">
            <h2 className="flex items-center gap-2 text-xl font-bold text-[#060b27]">
              <ShieldCheck className="h-5 w-5 text-[#0875d1]" />
              Оплата размещений
            </h2>
            <p className="mt-3 text-sm leading-6 text-slate-700">
              Перед оплатой проверьте сумму, срок и условия размещения.{" "}
              {testNotice && "Результат теста указан на экране оплаты. "}
              Проверка платежа и публикация — отдельные этапы.
            </p>
          </article>
          <article className="rounded-xl border border-slate-200 bg-white p-5 shadow-card sm:p-6">
            <h2 className="text-xl font-bold text-[#060b27]">Платежный провайдер</h2>
            <p className="mt-3 text-sm leading-6 text-slate-700">
              Платежи обрабатываются через подключенного провайдера. Статус публикации обновляется после подтверждения оплаты сервером.
            </p>
          </article>
        </section>
      </main>
    </>
  );
}
