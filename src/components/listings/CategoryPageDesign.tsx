import { getImageProps } from "next/image";
import Link from "next/link";
import { ArrowRight, ChevronRight, ClipboardList } from "lucide-react";
import { SubcategoryShareButton } from "@/components/listings/SubcategoryShareButton";
import { categoryDescriptionClassName, categoryTitleClassName } from "@/components/listings/category-typography";

function optimizedCategoryPhoto(src: string, width = 1672, height = 941) {
  const { props } = getImageProps({ src, width, height, alt: "", sizes: "100vw" });
  return { src: props.src, srcSet: props.srcSet, sizes: props.sizes, loading: "eager" as const };
}

type CategoryHeaderBandProps = {
  categorySlug: string;
  createHref: string;
  description?: string;
  title: string;
};

type SubcategoryCardProps = {
  compact?: boolean;
  createHref: string;
  description: string;
  href: string;
  items?: string[];
  spanClassName?: string;
  title: string;
  visualSlug: string;
};

export function subcategoryGridClassName(
  itemCount: number,
  { compact = false, maxColumns = 5 }: { compact?: boolean; maxColumns?: 4 | 5 } = {},
) {
  if (compact) {
    return "grid grid-cols-1 gap-2 sm:gap-3 lg:grid-cols-4 2xl:grid-cols-5";
  }

  if (maxColumns === 4) {
    if (itemCount <= 1) {
      return "grid grid-cols-1 gap-2 sm:gap-3";
    }

    if (itemCount <= 2) {
      return "grid grid-cols-1 gap-2 sm:grid-cols-2 sm:gap-3";
    }

    if (itemCount === 3) {
      return "grid grid-cols-1 gap-2 sm:grid-cols-2 sm:gap-3 lg:grid-cols-3";
    }

    return "grid grid-cols-1 gap-2 sm:grid-cols-2 sm:gap-3 lg:grid-cols-4";
  }

  if (itemCount <= 1) {
    return "grid grid-cols-1 gap-3";
  }

  if (itemCount === 2) {
    return "grid grid-cols-1 gap-3 sm:grid-cols-2";
  }

  if (itemCount === 3) {
    return "grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3";
  }

  return "grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4 2xl:grid-cols-5";
}

export function CategoryHeaderBand({ categorySlug, createHref, description, title }: CategoryHeaderBandProps) {
  const isGardenCategory = categorySlug === "sad-i-rasteniya";
  const isRitualCategory = categorySlug === "ritualnye-uslugi";
  const isRealEstateCategory = categorySlug === "nedvizhimost";
  const isKidsCategory = categorySlug === "tovary-dlya-detey";
  const isAnimalsCategory = categorySlug === "zhivotnye";
  const isBeautyCategory = categorySlug === "krasota-i-uhod";
  const isTransportCategory = categorySlug === "transport";
  const isToolsCategory = categorySlug === "instrumenty";
  const isDishesCategory = categorySlug === "posuda";
  const isWorkCategory = categorySlug === "rabota";
  const hasCompactHero = isKidsCategory || isDishesCategory;
  const isBusinessCategory = categorySlug === "biznes";
  const isElectronicsCategory = categorySlug === "elektronika";
  const isHomeAndDachaCategory = categorySlug === "dlya-doma-i-dachi";
  const isExchangeOrFreeCategory = categorySlug === "menyayu-ili-otdam-darom";
  const hasImageHero = isGardenCategory || isRitualCategory || isRealEstateCategory || isKidsCategory || isAnimalsCategory || isBeautyCategory || isTransportCategory || isToolsCategory || isDishesCategory || isBusinessCategory || isElectronicsCategory || isHomeAndDachaCategory || isExchangeOrFreeCategory;
  const usesRightAlignedHero = isRitualCategory || isRealEstateCategory || isKidsCategory || isAnimalsCategory || isBeautyCategory || isTransportCategory || isToolsCategory || isDishesCategory || isBusinessCategory || isElectronicsCategory || isHomeAndDachaCategory || isExchangeOrFreeCategory;
  const heroActionSizeClassName = `h-10 min-w-0 max-w-full gap-1.5 px-2 text-xs leading-4 sm:gap-2 ${
    hasCompactHero ? "[text-shadow:none] md:px-4 md:text-sm"
      : isTransportCategory ? "sm:px-3"
        : hasImageHero ? "sm:px-4 sm:text-sm"
          : "sm:h-11 sm:px-4 sm:text-sm"
  }`;
  const workActionColorClassName = "border-[#b7d957] bg-[#dff39c] text-slate-600 hover:border-[#a8ca47] hover:bg-[#d3eb82]";
  const createAction = () => (
    <Link
      href={createHref}
      className={`inline-flex items-center justify-center rounded-lg font-bold shadow-sm shadow-black/10 transition ${isWorkCategory ? workActionColorClassName : "bg-[#d92d20] text-white hover:bg-[#b42318]"} ${heroActionSizeClassName}`}
    >
      Разместить
      <ArrowRight aria-hidden="true" className="h-4 w-4 shrink-0" />
    </Link>
  );
  const listingsAction = () => (
    <a
      href="#listings"
      className={`inline-flex items-center justify-center rounded-lg border font-bold transition ${isWorkCategory ? workActionColorClassName : "border-[#ef8c84] bg-white text-[#c6251a] hover:bg-[#fff1f0]"} ${heroActionSizeClassName}`}
    >
      Смотреть объявления
      <ClipboardList aria-hidden="true" className="h-4 w-4 shrink-0" />
    </a>
  );
  return (
    <section
      className={`relative isolate overflow-hidden rounded-2xl border border-[var(--category-border)] ${hasCompactHero ? "bg-white" : "bg-[var(--category-soft)]"} px-4 py-5 shadow-[0_12px_32px_rgba(15,23,42,0.06)] sm:px-5 sm:py-6 lg:px-7 lg:py-7 ${hasImageHero ? "pb-28 sm:pb-20 lg:pb-24" : ""} ${
        isGardenCategory
          ? "lg:aspect-[3/1] lg:min-h-0"
          : isDishesCategory
            ? "aspect-[1089/1444] min-h-[360px] sm:aspect-[3/1] sm:min-h-[220px]"
          : isTransportCategory
            ? "aspect-[1370/970] min-h-0 md:aspect-[1536/648]"
          : isBusinessCategory
            ? "aspect-[1672/1200] min-h-0 md:aspect-[3/1] md:min-h-0"
          : isRealEstateCategory
            ? "min-h-[330px] sm:min-h-[410px] lg:aspect-[3/1] lg:min-h-0"
          : isRitualCategory
            ? "min-h-[330px] sm:min-h-[410px] lg:aspect-[3/1] lg:min-h-0"
          : isAnimalsCategory
            ? "min-h-[330px] sm:min-h-[410px] lg:aspect-[3/1] lg:min-h-0"
          : isHomeAndDachaCategory
            ? "min-h-[330px] sm:min-h-[410px] lg:aspect-[3/1] lg:min-h-0"
          : isExchangeOrFreeCategory
            ? "min-h-[330px] sm:min-h-[410px] lg:aspect-[3/1] lg:min-h-0"
          : isElectronicsCategory
            ? "min-h-[330px] sm:min-h-[410px] lg:aspect-[3/1] lg:min-h-0"
          : isBeautyCategory
            ? "aspect-[1069/1471] min-h-0 sm:aspect-[3/2] sm:min-h-[350px] lg:aspect-[8/3] lg:min-h-0"
          : hasCompactHero
            ? "min-h-[280px] md:min-h-[320px]"
            : usesRightAlignedHero
              ? "min-h-[330px] sm:min-h-[410px] lg:min-h-[390px]"
              : ""
      }`}
      data-category-theme={categorySlug}
      data-image-hero={hasImageHero ? "true" : undefined}
      data-category-colors={categorySlug}
    >
      {isGardenCategory ? (
        <picture className="pointer-events-none absolute inset-0">
          <source media="(min-width: 1024px)" srcSet="/images/categories/garden-category-hero-desktop-v1.webp" />
          {/* Preserve the mobile vegetable composition; desktop expands the same produce scene. */}
          <img
            alt=""
            className="h-full w-full object-cover object-center"
            fetchPriority="high"
            height={941}
            src="/images/categories/garden-category-hero.webp"
            width={1672}
          />
        </picture>
      ) : null}
      {isRitualCategory ? (
        <picture className="pointer-events-none absolute inset-0">
          <source media="(min-width: 1024px)" srcSet="/images/categories/ritual-category-hero-desktop-v2.webp" />
          {/* Keep the existing mobile memorial photo; the desktop crop preserves its full scene. */}
          <img
            alt=""
            className="h-full w-full object-cover object-[45%_center] sm:object-[62%_center] lg:object-center"
            fetchPriority="high"
            height={941}
            src="/images/categories/ritual-category-hero.webp"
            width={1672}
          />
        </picture>
      ) : null}
      {isKidsCategory ? (
        <picture className="pointer-events-none absolute bottom-4 right-2 top-4 w-[44%] md:right-4 md:w-[60%]">
          <source media="(min-width: 768px)" srcSet="/images/categories/kids-category-hero-desktop-v5.webp" />
          {/* Native picture selects one composition before loading and keeps the full image visible. */}
          <img
            alt=""
            className="h-full w-full object-contain object-right"
            fetchPriority="high"
            height={1254}
            src="/images/categories/kids-category-hero-mobile-v5.webp"
            width={1254}
          />
        </picture>
      ) : null}
      {isAnimalsCategory ? (
        <picture className="pointer-events-none absolute inset-0">
          <source media="(min-width: 1024px)" srcSet="/images/categories/animals-category-hero-desktop-v2.webp" />
          {/* Keep the mobile animal scene intact; desktop uses the same composition in a wide 3:1 frame. */}
          <img
            alt=""
            className="h-full w-full object-cover object-[76%_center] lg:object-center"
            fetchPriority="high"
            height={720}
            src="/images/categories/animals-category-hero-mobile-1280.webp"
            width={1280}
          />
        </picture>
      ) : null}
      {isBeautyCategory ? (
        <picture className="pointer-events-none absolute inset-0">
          <source media="(min-width: 1024px)" srcSet="/images/categories/beauty-health-category-hero-desktop-v1.webp" />
          {/* Each layout gets a photo composed for its own aspect ratio. */}
          <img
            alt=""
            className="h-full w-full object-cover object-center"
            fetchPriority="high"
            height={1471}
            src="/images/categories/beauty-health-category-hero-v2.webp"
            width={1069}
          />
        </picture>
      ) : null}
      {isToolsCategory ? (
        <picture className="pointer-events-none absolute inset-0">
          <source media="(min-width: 768px)" srcSet="/images/categories/tools-category-hero-desktop-v1.webp" />
          <source
            type="image/avif"
            srcSet="/images/categories/tools-category-hero-mobile-960-v1.avif 960w, /images/categories/tools-category-hero-mobile-1362-v1.avif 1362w"
            sizes="100vw"
          />
          {/* Preserve the mobile cabinet; the desktop photo is composed for a wide banner. */}
          <img
            alt=""
            className="h-full w-full object-cover object-center"
            fetchPriority="high"
            height={1155}
            src="/images/categories/tools-category-hero-clean-v3.webp"
            width={1362}
          />
        </picture>
      ) : null}
      {isTransportCategory ? (
        <picture className="pointer-events-none absolute inset-0">
          <source media="(min-width: 768px)" srcSet="/images/categories/transport-category-hero-desktop-v6.webp" />
          {/* Each breakpoint receives a composition where every vehicle stays in frame. */}
          <img
            alt=""
            className="h-full w-full object-cover object-center"
            fetchPriority="high"
            height={970}
            src="/images/categories/transport-category-hero-mobile-v6.webp"
            width={1370}
          />
        </picture>
      ) : null}
      {isDishesCategory ? (
        <>
          <picture className="pointer-events-none absolute inset-0">
            <source media="(min-width: 640px)" srcSet="/images/categories/dishes-category-hero-desktop-v2.webp" />
            {/* Preserve the original photo; match the banner ratio to avoid cropping. */}
            <img
              alt=""
              className="h-full w-full object-cover object-center"
              fetchPriority="high"
              height={1444}
              src="/images/categories/dishes-category-hero-mobile-v2.webp"
              width={1089}
            />
          </picture>
        </>
      ) : null}
      {isBusinessCategory ? (
        <picture className="pointer-events-none absolute inset-0">
          {/* One clear photo across the whole banner: no fade, mask or white transition. */}
          <img
            alt=""
            className="h-full w-full object-cover object-[58%_center] sm:object-center"
            fetchPriority="high"
            height={941}
            src="/images/categories/business-category-hero-v2.webp"
            width={1672}
          />
        </picture>
      ) : null}
      {isElectronicsCategory ? (
        <picture className="pointer-events-none absolute inset-0">
          <source media="(min-width: 1024px)" srcSet="/images/categories/electronics-category-hero-desktop-v1.webp" />
          {/* Keep the mobile electronics room intact; desktop uses the full room in a wide frame. */}
          <img
            alt=""
            className="h-full w-full object-cover object-[76%_center] lg:object-center"
            fetchPriority="high"
            height={941}
            {...optimizedCategoryPhoto("/images/categories/electronics-category-hero.png")}
            width={1672}
          />
        </picture>
      ) : null}
      {isHomeAndDachaCategory ? (
        <picture className="pointer-events-none absolute inset-0">
          <source media="(min-width: 1024px)" srcSet={optimizedCategoryPhoto("/images/categories/home-dacha-category-hero-desktop-v1.webp", 2172, 724).srcSet} sizes="100vw" />
          <img
            alt=""
            className="absolute inset-0 h-full w-full object-cover object-[68%_center] text-transparent lg:object-center"
            decoding="async"
            fetchPriority="high"
            {...optimizedCategoryPhoto("/images/categories/home-dacha-category-hero.png")}
          />
        </picture>
      ) : null}
      {isExchangeOrFreeCategory ? (
        <picture className="pointer-events-none absolute inset-0">
          <source media="(min-width: 1024px)" srcSet="/images/categories/exchange-free-category-hero-desktop-v1.webp" />
          {/* Keep the mobile giveaway scene intact; desktop uses the same objects in a wide frame. */}
          <img
            alt=""
            className="h-full w-full object-cover object-[68%_center] lg:object-center"
            fetchPriority="high"
            height={941}
            {...optimizedCategoryPhoto("/images/categories/exchange-free-category-hero.png")}
            width={1672}
          />
        </picture>
      ) : null}
      {isRealEstateCategory ? (
        <picture className="pointer-events-none absolute inset-0">
          <source media="(min-width: 1024px)" srcSet="/images/categories/real-estate-category-hero-desktop-v1.webp" />
          {/* Keep the mobile property scene intact; desktop uses the complete estate in a wide frame. */}
          <img
            alt=""
            className="h-full w-full object-cover object-[64%_center] sm:object-[66%_center] lg:object-center"
            fetchPriority="high"
            height={941}
            {...optimizedCategoryPhoto("/images/categories/real-estate-category-hero-v2.png")}
            width={1672}
          />
        </picture>
      ) : null}
      <div
        data-hero-copy
        className={
          isDishesCategory
            ? "relative z-10 min-w-0 w-full max-w-[480px] [text-shadow:0_1px_2px_white,0_0_3px_white]"
            : hasCompactHero
            ? "relative z-10 min-w-0 w-[52%] md:w-[35%] md:max-w-[480px]"
            : isAnimalsCategory || isRitualCategory
              ? "relative z-10 max-w-full lg:max-w-xl"
            : hasImageHero
              ? "relative z-10 max-w-full lg:max-w-[800px]"
            : "grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(280px,0.34fr)] lg:items-end"
        }
      >
        <div className="min-w-0">
          <h1
            className={`${categoryTitleClassName} text-[var(--category-title)] ${
                isGardenCategory ? "max-w-[49%] sm:max-w-[58%] lg:max-w-2xl" : hasCompactHero ? "max-w-full" : isBeautyCategory || isTransportCategory || isDishesCategory || isBusinessCategory ? "max-w-[14rem] sm:max-w-[58%] lg:max-w-2xl" : isAnimalsCategory ? "max-w-[72%] sm:max-w-[58%] lg:max-w-2xl" : usesRightAlignedHero ? "max-w-[78%] sm:max-w-[62%] lg:max-w-2xl" : "max-w-4xl"
            }`}
          >
            {title}
          </h1>
          {description ? (
            <p
              className={`${categoryDescriptionClassName} text-slate-700 ${isHomeAndDachaCategory ? "invisible sm:visible" : ""} ${
                isGardenCategory ? "max-w-[49%] sm:max-w-[58%] lg:max-w-xl" : hasCompactHero ? "max-w-full md:max-w-xl" : isBeautyCategory || isTransportCategory || isDishesCategory ? "max-w-[14rem] sm:max-w-[19rem] lg:max-w-xl" : isBusinessCategory ? "max-w-[15rem] sm:max-w-[19rem] lg:max-w-xl" : isRitualCategory ? "max-w-[28rem] lg:max-w-xl" : isAnimalsCategory || isRealEstateCategory || isElectronicsCategory || isHomeAndDachaCategory ? "max-w-[19rem] lg:max-w-xl" : usesRightAlignedHero ? "max-w-[78%] sm:max-w-[62%] lg:max-w-xl" : "max-w-4xl"
              }`}
            >
              {isTransportCategory && description === "Выберите подкатегорию, посмотрите предложения рядом или разместите свое объявление." ? (
                <>
                  <span className="hidden min-[320px]:inline md:hidden">
                    Выберите подкатегорию,<br />
                    посмотрите предложения<br />
                    рядом или разместите<br />
                    своё объявление.
                  </span>
                  <span className="min-[320px]:hidden md:inline">{description}</span>
                </>
              ) : isBeautyCategory && description === "Выберите подкатегорию, посмотрите предложения рядом или разместите свое объявление." ? (
                <>
                  <span className="sm:hidden">
                    Выберите подкатегорию,
                    <br />
                    посмотрите предложения рядом
                    <br />
                    или разместите свое объявление.
                  </span>
                  <span className="hidden sm:inline">{description}</span>
                </>
              ) : isRitualCategory && description === "Деликатный раздел для организации прощания, ухода за местом захоронения, транспорта, принадлежностей и сопутствующих работ рядом." ? (
                <>
                  <span className="lg:hidden">
                    Деликатный раздел для организации прощания,
                    <br />
                    ухода за местом захоронения, транспорта,
                    <br />
                    принадлежностей и сопутствующих работ рядом.
                  </span>
                  <span className="hidden lg:inline">{description}</span>
                </>
              ) : isBusinessCategory && description === "Выберите подкатегорию, посмотрите предложения рядом или разместите свое объявление." ? (
                <>
                  <span className="sm:hidden">
                    Выберите подкатегорию,
                    <br />
                    посмотрите предложения рядом
                    <br />
                    или разместите свое объявление.
                  </span>
                  <span className="hidden sm:inline">{description}</span>
                </>
              ) : (isElectronicsCategory || isExchangeOrFreeCategory) && description === "Выберите подкатегорию, посмотрите предложения рядом или разместите свое объявление." ? (
                <>
                  <span className="sm:hidden">
                    Выберите подкатегорию, посмотрите
                    <br />
                    предложения рядом или разместите
                    <br />
                    свое объявление.
                  </span>
                  <span className="hidden sm:inline">{description}</span>
                </>
              ) : (
                description
              )}
            </p>
          ) : null}
          {!hasImageHero ? (
            <div
              data-hero-actions
              role="group"
              aria-label="Действия категории"
              className="mt-5 flex min-w-0 max-w-full flex-wrap gap-2"
            >
              {createAction()}
              {listingsAction()}
            </div>
          ) : null}
        </div>
      </div>
      {hasImageHero ? (
        <div
          data-hero-actions
          role="group"
          aria-label="Действия категории"
          className={`pointer-events-auto !absolute !bottom-4 !left-4 !right-4 z-30 flex min-w-0 gap-2 sm:!bottom-5 sm:!left-5 sm:!right-5 lg:!bottom-7 lg:!left-7 lg:!right-7 ${
            isTransportCategory || isBusinessCategory || isDishesCategory ? "flex-nowrap items-center" : "flex-wrap items-start sm:flex-nowrap sm:items-center"
          }`}
        >
          {createAction()}
          {listingsAction()}
        </div>
      ) : null}
    </section>
  );
}

export function SubcategoryCard({ compact = false, createHref, description, href, items = [], spanClassName = "", title, visualSlug }: SubcategoryCardProps) {
  const isWorkCategory = visualSlug === "rabota";
  const actionButtonClassName = `${
    compact
      ? "h-8 px-1 text-[11px] sm:h-9 sm:px-1.5 sm:text-xs lg:px-0.5 lg:text-[10px] xl:px-1.5 xl:text-xs"
      : "h-10 px-1 text-[11px] sm:px-1.5 sm:text-xs lg:px-0.5 lg:text-[10px] xl:px-1.5 xl:text-xs"
  } inline-flex min-w-0 items-center justify-center rounded-lg border font-bold leading-none transition`;
  const workActionColorClassName = "border-[#b7d957] bg-[#dff39c] text-slate-600 hover:border-[#a8ca47] hover:bg-[#d3eb82]";

  return (
    <details
      className={`group min-w-0 overflow-hidden rounded-xl border border-[var(--category-border)] bg-[var(--category-card)] shadow-sm transition-colors duration-200 hover:bg-[var(--category-card-open)] hover:shadow-md open:bg-[var(--category-card-open)] ${spanClassName}`}
      data-category-colors={visualSlug}
    >
      <summary className={`flex cursor-pointer list-none items-center justify-between marker:hidden [&::-webkit-details-marker]:hidden ${compact ? "min-h-12 gap-2 p-2.5" : "min-h-14 gap-3 p-3"}`}>
        <span className={`min-w-0 self-center break-words font-bold text-[#142315] [overflow-wrap:anywhere] ${compact ? "text-xs leading-4 sm:text-[15px] sm:leading-5" : "text-sm leading-5 sm:text-[15px]"}`}>
          {title}
        </span>
        <ChevronRight className="h-4 w-4 shrink-0 text-slate-400 transition group-open:rotate-90 group-open:text-[var(--category-accent)]" />
      </summary>

      <div className={`border-t border-[var(--category-border)] ${compact ? "px-2.5 pb-2.5" : "px-3 pb-3"}`}>
        <p className={`break-words font-medium text-slate-700 [overflow-wrap:anywhere] ${compact ? "mt-2 text-xs leading-5 sm:text-sm sm:leading-6" : "mt-3 text-sm leading-6"}`}>{description}</p>
        {items.length ? (
          <ul className={`${compact ? "mt-2" : "mt-3"} grid gap-1.5 text-xs font-semibold leading-5 text-slate-600 sm:text-sm`}>
            {items.slice(0, 6).map((item) => (
              <li key={item} className="flex gap-2">
                <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--category-accent)]" />
                <span className="break-words [overflow-wrap:anywhere]">{item}</span>
              </li>
            ))}
          </ul>
        ) : null}
        <div className={`${compact ? "mt-2 gap-1" : "mt-3 gap-1.5"} grid grid-cols-3`}>
          <Link
            href={href}
            className={`${actionButtonClassName} ${isWorkCategory ? workActionColorClassName : "border-[#ef8c84] bg-white text-[#c6251a] hover:bg-[#fff1f0]"}`}
            aria-label={`Открыть объявления: ${title}`}
            title="Объявления"
          >
            <span className="min-w-0 whitespace-nowrap">Объявления</span>
          </Link>
          <Link
            href={createHref}
            className={`${actionButtonClassName} ${isWorkCategory ? workActionColorClassName : "border-[#d92d20] bg-[#d92d20] text-white hover:border-[#b42318] hover:bg-[#b42318]"}`}
            aria-label={`Разместить объявление: ${title}`}
            title="Разместить"
          >
            <span className="min-w-0 whitespace-nowrap">Разместить</span>
          </Link>
          <SubcategoryShareButton
            className={`${actionButtonClassName} ${isWorkCategory ? workActionColorClassName : "border-[#ef8c84] bg-white text-[#c6251a] hover:bg-[#fff1f0]"}`}
            href={href}
            label="Поделиться"
            title={title}
          />
        </div>
      </div>
    </details>
  );
}
