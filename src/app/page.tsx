import type { Metadata } from "next";
import { CategoryGrid } from "@/components/CategoryGrid";
import { HomeHero } from "@/components/HomeHero";
import { HomeIntro } from "@/components/HomeIntro";
import { SiteHeader } from "@/components/SiteHeader";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  alternates: { canonical: "/" },
  openGraph: {
    type: "website",
    locale: "ru_RU",
    siteName: "БЛИЖНИЙ",
    title: "БЛИЖНИЙ — объявления, работа и специалисты Краснодарского края",
    description: "Объявления, вакансии, заказы и анкеты специалистов Краснодарского края.",
    url: "/",
    images: [{
      url: "/brand/home-preview-v2.jpg",
      width: 1200,
      height: 675,
      type: "image/jpeg",
      alt: "Все нужное рядом. Для вас и ваших близких. Городской парк у воды.",
    }],
  },
};

export default async function Home() {
  return (
    <>
      <SiteHeader />
      <main data-replay-path="/">
        <HomeHero />
        <HomeIntro />
        <CategoryGrid />
      </main>
    </>
  );
}
