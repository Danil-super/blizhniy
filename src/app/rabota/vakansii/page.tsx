import { ListingCitySync } from "@/components/listings/useListingCity";
import { readListingCity } from "@/lib/listing-city";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { BackLink } from "@/components/BackLink";
import { SiteHeader } from "@/components/SiteHeader";
import { ListingPagination } from "@/components/listings/ListingPagination";
import { parseListingPage } from "@/components/listings/ListingPages";
import { VacancyGridCard } from "@/components/VacancyGridCard";
import { listStoredVacancies, listVacanciesWithStored } from "@/lib/vacancy-store";

type PageProps = { searchParams?: Promise<{ page?: string }> };

export async function generateMetadata({ searchParams }: PageProps): Promise<Metadata> {
  const page = parseListingPage((await searchParams)?.page);
  return {
    alternates: { canonical: page > 1 ? `/rabota/vakansii?page=${page}` : "/rabota/vakansii" },
    title: "Вакансии",
    description: "Вакансии на БЛИЖНИЙ. Условия работы и требования работодателей.",
  };
}

export const dynamic = "force-dynamic";

export default async function Page({ searchParams }: PageProps) {
  const city = await readListingCity();
  const page = parseListingPage((await searchParams)?.page);
  const pageSize = 24;
  const storedVacancies = await listStoredVacancies(pageSize + 1, (page - 1) * pageSize, city);
  if (page > 1 && !storedVacancies.length) notFound();
  const vacancies = (page === 1 ? listVacanciesWithStored(storedVacancies) : storedVacancies)
    .filter((vacancy) => vacancy.status === "published" && (!city || vacancy.city === city)).slice(0, pageSize);

  return (
    <>
      <SiteHeader />
      <main className="page-container py-10">
        <BackLink fallbackHref="/rabota" />
        <h1 className="mt-3 text-2xl font-bold text-[#060b27] sm:text-3xl">Все вакансии</h1>
        <p className="mt-3 max-w-2xl text-slate-600">Откройте вакансию, чтобы посмотреть условия работы и требования работодателя.</p>
        <div className="mt-6 grid grid-cols-2 gap-2 sm:grid-cols-3 sm:gap-4 lg:grid-cols-4 xl:grid-cols-5">
          {vacancies.length === 0 && <p className="col-span-full text-sm text-slate-600">Открытых вакансий пока нет.</p>}
          {vacancies.map((vacancy) => (
            <VacancyGridCard key={vacancy.id} vacancy={vacancy} />
          ))}
        </div>
        <ListingPagination baseHref="/rabota/vakansii" hasMore={storedVacancies.length > pageSize} page={page} label="Страницы вакансий" />
      </main>
      <ListingCitySync city={city} />
    </>
  );
}
