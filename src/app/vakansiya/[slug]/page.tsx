import { publicationOpenGraph } from "@/lib/publication-open-graph";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { BriefcaseBusiness, MapPin, Wrench } from "lucide-react";
import { BackLink } from "@/components/BackLink";
import { PublicPublicationTerms } from "@/components/PublicPublicationTerms";
import { PublicationComplaintLink } from "@/components/PublicationComplaintLink";
import { DetailImageGallery } from "@/components/DetailImageGallery";
import { SiteHeader } from "@/components/SiteHeader";
import { StatusBadge } from "@/components/StatusBadge";
import { LocationMap } from "@/components/LocationMap";
import { VacancyApplicationButton } from "@/components/VacancyApplicationButton";
import { ListingViewTracker } from "@/components/listings/ListingViewTracker";
import { hasMapCoordinates } from "@/lib/map-location";
import { listVacancies } from "@/lib/mock-store";
import {PublicationDates} from '@/components/PublicationDates';
import {PublicationHeading} from '@/components/PublicationHeading';
import { shouldShowFallbackContent } from "@/lib/runtime-mode";
import { isUuid } from "@/lib/supabase-rest";
import type { JobVacancy } from "@/lib/types";
import { getStoredVacancyById, listVacanciesWithStored } from "@/lib/vacancy-store";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const vacancy = (await getStoredVacancyById(slug, { publicOnly: true })) ?? (shouldShowFallbackContent() ? listVacanciesWithStored(listVacancies()).find((item) => item.id === slug) : undefined);

  const title = vacancy ? `${vacancy.title} — вакансия` : "Вакансия";
  const description = vacancy?.description ?? "Карточка вакансии на платформе БЛИЖНИЙ.";
  const url = `/vakansiya/${slug}`;
  return {
    ...(vacancy?.testPublication ? { robots: { index: false, follow: true } } : {}),
    title: vacancy?.city ? `${title}, ${vacancy.city}` : title,
    description,
    openGraph: vacancy ? publicationOpenGraph(title, description, url, vacancy.images) : undefined,
    alternates: {
      canonical: url,
    },
  };
}

function vacancyLocationLabel(vacancy: JobVacancy) {
  if (vacancy.showExactAddress && vacancy.address) {
    return [vacancy.city, vacancy.address].filter(Boolean).join(", ");
  }

  return [vacancy.city, vacancy.district].filter(Boolean).join(", ");
}

export default async function VacancyDetailPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const vacancy = (await getStoredVacancyById(slug, { publicOnly: true })) ?? (shouldShowFallbackContent() ? listVacanciesWithStored(listVacancies()).find((item) => item.id === slug) : undefined);

  if (!vacancy) {
    notFound();
  }

  if (vacancy.status !== "published") {
    notFound();
  }

  const images = vacancy.images ?? [];
  const hasPoint = Boolean(vacancy.showExactAddress) && hasMapCoordinates(vacancy.lat, vacancy.lng);
  const canReceivePaidApplications = isUuid(vacancy.id);
  const placeLabel = vacancyLocationLabel(vacancy);

  return (
    <>
      <SiteHeader />
      <ListingViewTracker listingId={`work-vacancy-${vacancy.id}`} />
      <main className="page-container pb-28 pt-4 sm:py-10">
        <div className="mx-auto max-w-[1120px]">
          <BackLink fallbackHref="/rabota/vakansii" className="mb-4 inline-flex items-center gap-2 text-sm font-bold text-[#0875d1]">
            Назад
          </BackLink>
          <article className="grid gap-4 lg:grid-cols-[minmax(0,740px)_340px] lg:justify-center">
          <section className="grid gap-4">
            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-card sm:p-5">
              <PublicationHeading title={vacancy.title} price={vacancy.salary}>
                <p className="inline-flex items-center gap-2 rounded-lg bg-blue-50 px-3 py-2 text-sm font-semibold text-blue-800"><Wrench aria-hidden="true" className="h-4 w-4 shrink-0"/>{vacancy.profession}</p>
                <StatusBadge status={vacancy.status}/>
              </PublicationHeading>
              <div className="grid gap-5 md:grid-cols-[minmax(18rem,28rem)_minmax(0,1fr)] md:items-start">
                <DetailImageGallery images={images} title={vacancy.title} fallbackIcon={<BriefcaseBusiness className="h-16 w-16 text-slate-300" />} />
                <div className="order-1 min-w-0 md:order-2">
                  <p className="text-sm font-semibold text-slate-600 [overflow-wrap:anywhere]">{vacancy.organization}</p>
                  {vacancy.schedule || vacancy.workFormat ? (
                    <div className="mt-4 flex flex-wrap gap-2">
                      {vacancy.schedule ? <span className="min-w-0 rounded-full bg-blue-50 px-3 py-1 text-sm font-bold text-blue-800 [overflow-wrap:anywhere]">{vacancy.schedule}</span> : null}
                      {vacancy.workFormat ? <span className="min-w-0 rounded-full bg-emerald-50 px-3 py-1 text-sm font-bold text-emerald-700 [overflow-wrap:anywhere]">{vacancy.workFormat}</span> : null}
                    </div>
                  ) : null}
                  <div className="mt-3 grid gap-2 text-sm font-semibold text-slate-600">
                    <PublicationDates publishedAt={vacancy.publishedAt??vacancy.createdAt}/>
                    <p className="flex min-w-0 items-start gap-2">
                      <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-[#0875d1] sm:h-5 sm:w-5" />
                      <span className="min-w-0 [overflow-wrap:anywhere]">{placeLabel}</span>
                    </p>
                  </div>
                </div>
              </div>
            </div>
            <div className="grid gap-4">
              <section>
                <div className="rounded-2xl border border-slate-200 bg-white p-4 text-sm leading-6 text-slate-700 shadow-card sm:p-5">
                  <h2 className="text-lg font-bold text-[#060b27]">Описание</h2>
                  <p className="mt-3 whitespace-pre-line [overflow-wrap:anywhere]">{vacancy.description}</p>
                </div>
              </section>
              {(vacancy.requirements || vacancy.responsibilities) ? (
                <section className="grid gap-4 md:grid-cols-2">
                  {vacancy.requirements ? (
                    <div className="rounded-2xl border border-slate-200 bg-white p-4 text-sm leading-6 text-slate-700 shadow-card sm:p-5">
                      <h2 className="text-lg font-bold text-[#060b27]">Требования</h2>
                      <p className="mt-3 whitespace-pre-line [overflow-wrap:anywhere]">{vacancy.requirements}</p>
                    </div>
                  ) : null}
                  {vacancy.responsibilities ? (
                    <div className="rounded-2xl border border-slate-200 bg-white p-4 text-sm leading-6 text-slate-700 shadow-card sm:p-5">
                      <h2 className="text-lg font-bold text-[#060b27]">Обязанности</h2>
                      <p className="mt-3 whitespace-pre-line [overflow-wrap:anywhere]">{vacancy.responsibilities}</p>
                    </div>
                  ) : null}
                </section>
              ) : null}
              {vacancy.conditions ? (
                <div className="rounded-2xl border border-slate-200 bg-white p-4 text-sm leading-6 text-slate-700 shadow-card sm:p-5">
                  <h2 className="text-lg font-bold text-[#060b27]">Условия</h2>
                  <p className="mt-3 whitespace-pre-line [overflow-wrap:anywhere]">{vacancy.conditions}</p>
                </div>
              ) : null}
            </div>
          </section>
          <aside className="grid h-fit gap-4">
            <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-card sm:p-6">
              <div className="flex items-center gap-4">
                <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-emerald-50 text-[#0aa337] sm:h-16 sm:w-16">
                  <BriefcaseBusiness className="h-7 w-7 sm:h-8 sm:w-8" />
                </div>
                <h2 className="text-xl font-bold text-[#060b27]">Связаться</h2>
              </div>
              <div className="mt-5 grid gap-2">
                {canReceivePaidApplications ? (
                  <>
                    <VacancyApplicationButton vacancyId={vacancy.id} vacancyTitle={vacancy.title} />
                    <p className="rounded-xl bg-slate-50 px-3 py-2 text-xs font-semibold leading-5 text-slate-600">
                      Контакты работодателя не показываются публично. После отклика работодатель сам свяжется с выбранным исполнителем.
                    </p>
                  </>
                ) : (
                  <p className="rounded-xl bg-slate-50 px-3 py-2 text-sm font-semibold leading-6 text-slate-600">
                    Отклики доступны для опубликованных вакансий пользователей.
                  </p>
                )}
              </div>
              <div className="mt-3">
                <PublicPublicationTerms terms={vacancy.publicationTerms} images={vacancy.images}/>
                <PublicationComplaintLink section="vakansiya" slug={vacancy.id} />
              </div>
            </section>
            {hasPoint || vacancy.showExactAddress&&vacancy.address ? (
              <div className={hasPoint ? "hidden lg:block" : undefined}>
                <LocationMap location={{ city: vacancy.city, district: vacancy.district, address: vacancy.address, lat: vacancy.lat, lng: vacancy.lng, showExactAddress: Boolean(vacancy.showExactAddress), hasMapPoint: hasPoint }} exactLabel="Для вакансий организаций можно показывать точный адрес" />
              </div>
            ) : placeLabel !== vacancy.city ? (
              <section className="hidden rounded-2xl border border-slate-200 bg-white p-4 shadow-card sm:p-6 lg:block">
                <h2 className="text-xl font-bold text-[#060b27]">Адрес</h2>
                <p className="mt-3 flex items-start gap-2 text-sm font-semibold text-slate-600">
                  <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-[#0875d1]" />
                  {placeLabel}
                </p>
              </section>
            ) : null}
          </aside>
          </article>
        </div>
      </main>
    </>
  );
}
