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
  const [storedVacancies, storedWorkRequests, storedSpecialists] = await Promise.all([
    listStoredVacancies(24),
    listStoredWorkRequests(24),
    listStoredSpecialistProfiles(24),
  ]);
  const vacancies = listVacanciesWithStored(storedVacancies);
  const workRequests = listWorkRequestsWithStored(storedWorkRequests);
  const specialists = listSpecialistsWithStored(storedSpecialists, shouldShowFallbackContent() ? listSpecialists() : []);

  return (
    <>
      <SiteHeader />
      <HomeHero />
      <div className="bg-[var(--category-page)]" data-category-colors="rabota">
        <CanonicalWorkPage specialists={specialists} vacancies={vacancies} workRequests={workRequests.length ? workRequests : shouldShowFallbackContent() ? listWorkRequestsWithStored(listWorkRequests()) : []} />
      </div>
    </>
  );
}
