import Link from "next/link";
import { getImageProps } from "next/image";
import { ArrowRight, BriefcaseBusiness, MapPinned, PlusCircle, Search } from "lucide-react";
import mobileHero from "../../public/images/categories/home-hero-main.webp";
import desktopHero from "../../public/images/categories/home-hero-desktop.webp";
import mobileHero640 from "../../public/images/categories/previews/home-hero-640.avif";
import mobileHero750 from "../../public/images/categories/previews/home-hero-750.avif";
import mobileHero828 from "../../public/images/categories/previews/home-hero-828.avif";
import mobileHero1080 from "../../public/images/categories/previews/home-hero-1080.avif";
import mobileHero1200 from "../../public/images/categories/previews/home-hero-1200.avif";
import mobileHero1672 from "../../public/images/categories/previews/home-hero-1672.avif";

const mobileAvif = [mobileHero640, mobileHero750, mobileHero828, mobileHero1080, mobileHero1200, mobileHero1672]
  .map(image => `${image.src} ${image.width}w`).join(", ");

export function HomeIntro() {
  const { props: mobile } = getImageProps({ src: mobileHero, alt: "", fill: true, quality: 60, sizes: "(max-width: 359px) 800px, (max-width: 679px) 680px, 100vw" });
  const { props: desktop } = getImageProps({ src: desktopHero, alt: "", sizes: "(min-width: 1524px) 1080px, 72vw" });
  return (
    <section className="page-container pb-3 pt-3 sm:pb-4 sm:pt-4 lg:pb-5" aria-label="Главный экран">
      <div className="relative isolate overflow-hidden rounded-[28px] border border-emerald-100/80 bg-[#fbfdf9] shadow-[0_22px_70px_rgba(15,23,42,0.08)] ring-1 ring-white">
        <picture className="pointer-events-none absolute inset-0 z-[1] lg:left-auto lg:w-[72%] lg:[mask-image:linear-gradient(to_right,transparent_0%,black_45%,black_100%)] lg:[-webkit-mask-image:linear-gradient(to_right,transparent_0%,black_45%,black_100%)]">
          <source media="(min-width: 1024px)" srcSet={desktop.srcSet} sizes={desktop.sizes} />
          <source type="image/avif" srcSet={mobileAvif} sizes={mobile.sizes} />
          {/* Native picture selects one composition before scripts; text remains server-rendered. */}
          <img alt="" srcSet={mobile.srcSet} sizes={mobile.sizes} src={mobile.src} loading="eager" fetchPriority="high" decoding="async" className="absolute inset-0 h-full w-full text-transparent object-cover object-[62%_center] lg:object-right" />
        </picture>
        <div className="relative z-10 grid min-h-[360px] items-center gap-5 p-5 sm:min-h-[390px] sm:p-7 lg:min-h-[430px] lg:grid-cols-[minmax(0,0.84fr)_minmax(520px,1.16fr)] lg:p-10">
          <div className="max-w-[34rem] rounded-[24px] p-0 lg:max-w-[39rem]">
            <h1 className="max-w-[19rem] text-[1.65rem] font-black leading-[1.06] text-black max-lg:[text-shadow:0_1px_2px_white,0_0_3px_white] sm:max-w-none sm:text-[2.55rem] sm:leading-[1.04] lg:text-[3rem] lg:text-[#06102d]">
              <span className="block sm:whitespace-nowrap">Все нужное рядом.</span>
              <span className="block sm:whitespace-nowrap lg:text-[#087030]">Для вас и ваших близких.</span>
            </h1>
            <p className="mt-4 max-w-[20rem] text-[13px] font-semibold leading-6 text-black max-lg:[text-shadow:0_1px_2px_white,0_0_3px_white] sm:max-w-[46rem] sm:text-base sm:leading-7 lg:max-w-[52rem] lg:text-slate-700">
              <span className="block lg:hidden">
                Местная платформа демонстрирует устойчивость к развитию услуг и размещению объявлений.
              </span>
              <span className="block lg:hidden">Товары, услуги, работа и многое</span>
              <span className="block lg:hidden">другое рядом с вами.</span>
              <span className="hidden lg:block">Местная платформа демонстрирует устойчивость</span>
              <span className="hidden lg:block">к развитию услуг и размещению объявлений.</span>
              <span className="hidden lg:block">Товары, услуги, работа и многое другое рядом с вами.</span>
            </p>
            <div className="mt-5 flex flex-wrap items-center justify-start gap-2 sm:mt-6">
              <Link
                href="/razmestit"
                className="inline-flex h-10 touch-manipulation items-center justify-center gap-1.5 rounded-xl bg-[#d92d20] px-3.5 text-xs font-bold text-white shadow-sm shadow-black/10 transition hover:bg-[#b42318] sm:h-12 sm:gap-2 sm:px-6 sm:text-sm"
              >
                <PlusCircle className="h-4 w-4 sm:h-5 sm:w-5" />
                Разместить
              </Link>
              <Link
                href="/obyavleniya"
                className="inline-flex h-10 touch-manipulation items-center justify-center gap-1.5 rounded-xl border border-[#ef8c84] bg-white/90 px-3.5 text-xs font-bold text-[#c6251a] shadow-sm transition hover:border-[#d92d20] hover:bg-[#fff1f0] sm:h-12 sm:gap-2 sm:px-6 sm:text-sm"
              >
                Объявления
                <ArrowRight className="h-4 w-4 sm:h-5 sm:w-5" />
              </Link>
              <Link
                href="/poisk"
                prefetch={false}
                className="inline-flex h-10 touch-manipulation items-center justify-center gap-1.5 rounded-xl border border-blue-200 bg-white/95 px-3 text-xs font-bold text-blue-800 shadow-sm transition hover:border-blue-400 hover:bg-blue-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 sm:h-12 sm:px-5 sm:text-sm"
              >
                <Search aria-hidden="true" className="h-4 w-4 sm:h-5 sm:w-5" />
                Поиск
              </Link>
            </div>
            <div className="mt-5 grid w-fit max-w-full gap-2 text-xs font-bold text-slate-700 sm:mt-6 sm:grid-cols-2 sm:gap-3 sm:text-sm">
              <span className="inline-flex min-w-0 items-center gap-2 rounded-xl bg-white/80 px-3 py-2 shadow-sm ring-1 ring-slate-200">
                <MapPinned className="h-4 w-4 shrink-0 text-[#0875d1]" />
                Районы, города и местные предложения
              </span>
              <span className="inline-flex min-w-0 items-center gap-2 rounded-xl bg-white/80 px-3 py-2 shadow-sm ring-1 ring-slate-200">
                <BriefcaseBusiness className="h-4 w-4 shrink-0 text-[#0aa337]" />
                Вакансии, заказы и анкеты специалистов
              </span>
            </div>
          </div>
          <div aria-hidden="true" className="hidden lg:block" />
        </div>
      </div>
    </section>
  );
}
