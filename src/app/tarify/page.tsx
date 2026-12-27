import type { Metadata } from "next";
import Link from "next/link";
import { CreditCard } from "lucide-react";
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
        ? "Оплата без списания доступна пользователям с подтверждённой почтой."
        : "Оплата без списания доступна пользователям с допуском.";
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
        ? "Оплата анкеты доступна после одобрения. При первом размещении оплатить анкету можно и во время проверки, если доступна кнопка «К оплате»."
        : "Оплата анкеты доступна пользователям с допуском.";
    }
    if (readSpecialistCheckoutEnabled()) {
      return "Анкету можно оплатить без списания.";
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
      <main data-replay-path="/tarify" className="ym-show-content page-container py-8 sm:py-12">
        <section className="max-w-4xl">
          <p className="text-sm font-bold uppercase tracking-wide text-[#087f2b]">Оплата публикаций</p>
          <h1 className="mt-3 text-2xl font-bold leading-tight text-[#060b27] sm:text-4xl">Тарифы</h1>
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

      </main>
    </>
  );
}
