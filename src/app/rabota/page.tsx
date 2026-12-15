import { ListingCitySync } from "@/components/listings/useListingCity";
import { readListingCity } from "@/lib/listing-city";
import type { Metadata } from "next";
import { CanonicalWorkPage } from "@/components/CanonicalWorkPage";
import { HomeHero } from "@/components/HomeHero";
import { SiteHeader } from "@/components/SiteHeader";
import { listSpecialists, listWorkRequests } from "@/lib/mock-store";
import { shouldShowFallbackContent } from "@/lib/runtime-mode";
import { listSpecialistsWithStored, listStoredSpecialistProfiles } from "@/lib/specialist-profile-store";
import { listStoredVacancies, listVacanciesWithStored } from "@/lib/vacancy-store";
import { listStoredWorkRequests, listWorkRequestsWithStored } from "@/lib/work-request-store";

export const metadata: Metadata = {
  alternates: { canonical: "/rabota" },
  title: "Работа",
  description: "Вакансии, заказчики, специалисты и исполнители на платформе БЛИЖНИЙ.",
};

export const dynamic = "force-dynamic";

export default async function Page() {
  const city = await readListingCity();
  const [storedVacancies, storedWorkRequests, storedSpecialists] = await Promise.all([
    listStoredVacancies(24, 0, city),
    listStoredWorkRequests(24, 0, city),
    listStoredSpecialistProfiles(24, 0, city),
  ]);
  const vacancies = listVacanciesWithStored(storedVacancies).filter(item => !city || item.city === city);
  const requests = listWorkRequestsWithStored(storedWorkRequests);
  const workRequests = (requests.length || !shouldShowFallbackContent() ? requests : listWorkRequestsWithStored(listWorkRequests()))
    .filter(item => !city || item.city === city);
  const specialists = listSpecialistsWithStored(storedSpecialists, shouldShowFallbackContent() ? listSpecialists() : [])
    .filter(item => !city || item.city === city);

  return (
    <>
      <SiteHeader />
      <HomeHero />
      <div className="bg-[var(--category-page)]" data-category-colors="rabota">
        <CanonicalWorkPage specialists={specialists} vacancies={vacancies} workRequests={workRequests} />
      </div>
      <ListingCitySync city={city} />
    </>
  );
}
