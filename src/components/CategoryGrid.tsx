import Link from "next/link";
import type { StaticImageData } from "next/image";
import type { ComponentType } from "react";
import {
  ArrowRight,
  Baby,
  BriefcaseBusiness,
  Building2,
  Car,
  Cog,
  Ellipsis,
  Gift,
  HeartPulse,
  PawPrint,
  Shirt,
  Smartphone,
  Sofa,
  Sprout,
  Store,
  TentTree,
  Utensils,
  Wrench,
} from "lucide-react";
import { getPublicCategories } from "@/lib/category-store";
import type { Category } from "@/lib/types";
import animalsImage from "../../public/images/categories/animals.webp";
import animals640 from "../../public/images/categories/previews/animals-640.webp";
import animals1080 from "../../public/images/categories/previews/animals-1080.webp";
import gardenImage from "../../public/images/categories/garden.webp";
import garden640 from "../../public/images/categories/previews/garden-640.webp";
import garden1080 from "../../public/images/categories/previews/garden-1080.webp";
import kidsImage from "../../public/images/categories/kids.webp";
import kids640 from "../../public/images/categories/previews/kids-640.webp";
import kids1080 from "../../public/images/categories/previews/kids-1080.webp";
import ritualImage from "../../public/images/categories/ritual.webp";
import ritual640 from "../../public/images/categories/previews/ritual-640.webp";
import ritual1080 from "../../public/images/categories/previews/ritual-1080.webp";
import realEstateImage from "../../public/images/categories/real-estate.webp";
import realEstate640 from "../../public/images/categories/previews/real-estate-640.webp";
import realEstate1080 from "../../public/images/categories/previews/real-estate-1080.webp";
import jobsImage from "../../public/images/categories/jobs.webp";
import jobs640 from "../../public/images/categories/previews/jobs-640.webp";
import jobs1080 from "../../public/images/categories/previews/jobs-1080.webp";
import clothingImage from "../../public/images/categories/clothing.webp";
import clothing640 from "../../public/images/categories/previews/clothing-640.webp";
import clothing1080 from "../../public/images/categories/previews/clothing-1080.webp";
import hobbyImage from "../../public/images/categories/hobby.webp";
import hobby640 from "../../public/images/categories/previews/hobby-640.webp";
import hobby1080 from "../../public/images/categories/previews/hobby-1080.webp";
import autoImage from "../../public/images/categories/auto.webp";
import auto640 from "../../public/images/categories/previews/auto-640.webp";
import auto1080 from "../../public/images/categories/previews/auto-1080.webp";
import businessImage from "../../public/images/categories/business-equipment.webp";
import business640 from "../../public/images/categories/previews/business-equipment-640.webp";
import business1080 from "../../public/images/categories/previews/business-equipment-1080.webp";
import servicesImage from "../../public/images/categories/services.webp";
import services640 from "../../public/images/categories/previews/services-640.webp";
import services1080 from "../../public/images/categories/previews/services-1080.webp";
import electronicsImage from "../../public/images/categories/electronics.webp";
import electronics640 from "../../public/images/categories/previews/electronics-640.webp";
import electronics1080 from "../../public/images/categories/previews/electronics-1080.webp";
import homeImage from "../../public/images/categories/home-dacha.webp";
import home640 from "../../public/images/categories/previews/home-dacha-640.webp";
import home1080 from "../../public/images/categories/previews/home-dacha-1080.webp";
import toolsImage from "../../public/images/categories/tools.webp";
import tools640 from "../../public/images/categories/previews/tools-640.webp";
import tools1080 from "../../public/images/categories/previews/tools-1080.webp";
import dishesImage from "../../public/images/categories/dishes.webp";
import dishes640 from "../../public/images/categories/previews/dishes-640.webp";
import dishes1080 from "../../public/images/categories/previews/dishes-1080.webp";
import exchangeFreeImage from "../../public/images/categories/exchange-free.webp";
import exchangeFree640 from "../../public/images/categories/previews/exchange-free-640.webp";
import exchangeFree1080 from "../../public/images/categories/previews/exchange-free-1080.webp";
import beautyImage from "../../public/images/categories/beauty-health.webp";
import beauty640 from "../../public/images/categories/previews/beauty-health-640.webp";
import beauty1080 from "../../public/images/categories/previews/beauty-health-1080.webp";
import otherImage from "../../public/images/categories/other.webp";
import other640 from "../../public/images/categories/previews/other-640.webp";
import other1080 from "../../public/images/categories/previews/other-1080.webp";

function CandleIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M16 3.7c2.2 2.4 3.4 4.2 3.4 5.9a3.4 3.4 0 0 1-6.8 0c0-1.7 1.2-3.5 3.4-5.9Z" />
      <path d="M16 13.2v1.5" />
      <path d="M9.7 15.2h12.6l-1.2 12H10.9l-1.2-12Z" />
      <path d="M14 19.2v4.3" />
      <path d="M18 19.2v4.3" />
    </svg>
  );
}

type CategoryTile = {
  id: string;
  label: string;
  href: string;
  icon: ComponentType<{ className?: string }>;
  image: { original: StaticImageData; small: StaticImageData; medium: StaticImageData };
  description: string;
  bullets: string[];
  tone: "blue" | "green";
  markerClassName: string;
  ageRating?: string;
  imagePositionClassName?: string;
  iconClassName?: string;
};

const categoryImages = {
  animals: { original: animalsImage, small: animals640, medium: animals1080 },
  garden: { original: gardenImage, small: garden640, medium: garden1080 },
  kids: { original: kidsImage, small: kids640, medium: kids1080 },
  ritual: { original: ritualImage, small: ritual640, medium: ritual1080 },
  realEstate: { original: realEstateImage, small: realEstate640, medium: realEstate1080 },
  jobs: { original: jobsImage, small: jobs640, medium: jobs1080 },
  clothing: { original: clothingImage, small: clothing640, medium: clothing1080 },
  hobby: { original: hobbyImage, small: hobby640, medium: hobby1080 },
  auto: { original: autoImage, small: auto640, medium: auto1080 },
  business: { original: businessImage, small: business640, medium: business1080 },
  services: { original: servicesImage, small: services640, medium: services1080 },
  electronics: { original: electronicsImage, small: electronics640, medium: electronics1080 },
  home: { original: homeImage, small: home640, medium: home1080 },
  tools: { original: toolsImage, small: tools640, medium: tools1080 },
  dishes: { original: dishesImage, small: dishes640, medium: dishes1080 },
  exchangeFree: { original: exchangeFreeImage, small: exchangeFree640, medium: exchangeFree1080 },
  beauty: { original: beautyImage, small: beauty640, medium: beauty1080 },
  other: { original: otherImage, small: other640, medium: other1080 },
};

const categoryTileVisuals: Record<string, Omit<CategoryTile, "id" | "label" | "href">> = {
  "zhivotnye": {
    icon: PawPrint,
    image: categoryImages.animals,
    description: "Питомцы, товары для ухода и объявления от владельцев рядом с вами.",
    bullets: ["Домашние питомцы", "Корма и уход", "Товары для животных"],
    tone: "green",
    markerClassName: "bg-[#5f7f1f]",
    ageRating: "7+",
  },
  "sad-i-ogorod": {
    icon: Sprout,
    image: categoryImages.garden,
    description: "Все для участка, сада, растений и сезонных работ.",
    bullets: ["Рассада и саженцы", "Инвентарь", "Цветы и огород"],
    tone: "green",
    markerClassName: "bg-[#4f8f1f]",
  },
  "tovary-dlya-detey": {
    icon: Baby,
    image: categoryImages.kids,
    description: "Игрушки, вещи и полезные товары для детей.",
    bullets: ["Игрушки", "Детская комната", "Спорт и развитие"],
    tone: "green",
    markerClassName: "bg-[#c1842e]",
    ageRating: "7+",
  },
  "ritualnye-uslugi": {
    icon: CandleIcon,
    image: categoryImages.ritual,
    description: "Деликатные услуги, организация и сопутствующие товары.",
    bullets: ["Организация", "Транспорт", "Уход и принадлежности"],
    tone: "green",
    markerClassName: "bg-[#3f8f18]",
    iconClassName: "h-10 w-10 sm:h-11 sm:w-11",
  },
  "nedvizhimost": {
    icon: Building2,
    image: categoryImages.realEstate,
    description: "Квартиры, дома и коммерческие объекты в вашем городе.",
    bullets: ["Продажа", "Покупка", "Аренда и объекты"],
    tone: "blue",
    markerClassName: "bg-[#1f78b6]",
  },
  "rabota": {
    icon: BriefcaseBusiness,
    image: categoryImages.jobs,
    description: "Вакансии, заказы и анкеты специалистов рядом с домом.",
    bullets: ["Вакансии", "Заказы", "Анкеты специалистов"],
    tone: "green",
    markerClassName: "bg-[#438a25]",
    ageRating: "14+",
  },
  "odezhda-obuv-aksessuary": {
    icon: Shirt,
    image: categoryImages.clothing,
    description: "Гардероб, обувь, сумки и аксессуары на каждый день.",
    bullets: ["Одежда и обувь", "Аксессуары", "Текстиль и разное"],
    tone: "green",
    markerClassName: "bg-[#6f8434]",
  },
  "hobbi-i-otdyh": {
    icon: TentTree,
    image: categoryImages.hobby,
    description: "Отдых, турбазы, гостиницы и походы рядом с вами.",
    bullets: ["Турбазы", "Гостиницы", "Походы"],
    tone: "green",
    markerClassName: "bg-[#3f8427]",
  },
  "transport": {
    icon: Car,
    image: categoryImages.auto,
    description: "Автомобили, мототехника и транспортные объявления.",
    bullets: ["Авто", "Мототехника", "Запчасти"],
    tone: "blue",
    markerClassName: "bg-[#267da7]",
  },
  "biznes": {
    icon: Store,
    image: categoryImages.business,
    description: "Готовый бизнес, оборудование и рабочие решения.",
    bullets: ["Оборудование", "Готовый бизнес", "Партнерство"],
    tone: "blue",
    markerClassName: "bg-[#2f75a8]",
  },
  "uslugi": {
    icon: Wrench,
    image: categoryImages.services,
    description: "Мастера, ремонт, уборка и бытовая помощь рядом.",
    bullets: ["Проверенные мастера", "Ремонт и сервис", "Отзывы и рейтинг"],
    tone: "blue",
    markerClassName: "bg-[#1f82b8]",
  },
  "elektronika": {
    icon: Smartphone,
    image: categoryImages.electronics,
    description: "Гаджеты, техника, ноутбуки и аудио для дома и работы.",
    bullets: ["Смартфоны", "Ноутбуки", "Аудио и видео"],
    tone: "blue",
    markerClassName: "bg-[#2d6fb2]",
  },
  "dlya-doma-i-dachi": {
    icon: Sofa,
    image: categoryImages.home,
    description: "Мебель, декор, освещение и вещи для уютного дома.",
    bullets: ["Мебель", "Декор", "Дача и баня"],
    tone: "green",
    markerClassName: "bg-[#6c8c3b]",
  },
  "instrumenty": {
    icon: Cog,
    image: categoryImages.tools,
    description: "Ручной и электрический инструмент для ремонта и сада.",
    bullets: ["Ручной инструмент", "Электроинструмент", "Для сада"],
    tone: "blue",
    markerClassName: "bg-[#3b78a5]",
  },
  "posuda": {
    icon: Utensils,
    image: categoryImages.dishes,
    description: "Кухонная посуда, сервировка и предметы для хранения.",
    bullets: ["Кухня", "Столовая", "Хранение"],
    tone: "green",
    markerClassName: "bg-[#7d8f32]",
  },
  "menyayu-ili-otdam-darom": {
    icon: Gift,
    image: categoryImages.exchangeFree,
    description: "Обмен вещей рядом с вами",
    bullets: ["Меняю", "Отдам даром", "Полезные находки"],
    tone: "green",
    markerClassName: "bg-[#638b3f]",
  },
  "krasota-i-zdorove": {
    icon: HeartPulse,
    image: categoryImages.beauty,
    description: "Красота, уход, здоровье и специалисты рядом с вами.",
    bullets: ["Косметика", "Уход", "Здоровье"],
    tone: "green",
    markerClassName: "bg-[#5d9564]",
  },
  "raznoe": {
    icon: Ellipsis,
    image: categoryImages.other,
    description: "Редкие находки, коллекции, книги и полезные мелочи.",
    bullets: ["Винтаж", "Коллекции", "Разные находки"],
    tone: "blue",
    markerClassName: "bg-[#3f7fa3]",
    imagePositionClassName: "object-[center_68%]",
  },
};

const categoryVisualAliases: Record<string, string> = {
  "krasota-i-uhod": "krasota-i-zdorove",
  "otdyh": "hobbi-i-otdyh",
  "sad-i-rasteniya": "sad-i-ogorod",
  "uslugi-dlya-doma": "uslugi",
};

function categoryVisualKey(slug: string) {
  return categoryVisualAliases[slug] ?? slug;
}

function categoryHref(category: Category) {
  if (category.slug === "rabota") {
    return "/rabota";
  }

  return `/katalog/${category.slug}`;
}

function categoryTilesFromCategories(categories: Category[]): CategoryTile[] {
  return categories
    .map((category) => {
      const visual = categoryTileVisuals[categoryVisualKey(category.slug)];

      if (!visual) {
        return undefined;
      }

      return {
        ...visual,
        href: categoryHref(category),
        id: category.slug,
        label: category.name,
      };
    })
    .filter((tile): tile is CategoryTile => Boolean(tile));
}

const toneClasses: Record<CategoryTile["tone"], { button: string; buttonIcon: string; hover: string; icon: string; marker: string }> = {
  blue: {
    button: "border-[#f2b8b3] bg-white/95 text-[#c6251a] shadow-rose-100 group-hover:border-[#d92d20] group-hover:bg-[#fff5f4]",
    buttonIcon: "bg-[#d92d20] text-white",
    hover: "hover:border-blue-200",
    icon: "bg-[#0875d1] text-white shadow-blue-100",
    marker: "bg-[#0875d1]",
  },
  green: {
    button: "border-[#f2b8b3] bg-white/95 text-[#c6251a] shadow-rose-100 group-hover:border-[#d92d20] group-hover:bg-[#fff5f4]",
    buttonIcon: "bg-[#d92d20] text-white",
    hover: "hover:border-lime-200",
    icon: "bg-[#3f8f18] text-white shadow-lime-100",
    marker: "bg-[#3f8f18]",
  },
};

export async function CategoryGrid({ variant = "scroll" }: { variant?: "scroll" | "grid" }) {
  const sectionClassName = variant === "grid" ? "py-6 sm:py-8" : "home-category-grid pb-8 pt-4 sm:pb-10 sm:pt-5";
  const categoryTiles = categoryTilesFromCategories(await getPublicCategories());

  return (
    <section className={`${sectionClassName} page-container ym-show-content`} id="kategorii" aria-label="Категории">
      <div className="grid grid-cols-1 gap-3 sm:gap-4 lg:grid-cols-2">
        {categoryTiles.map((category, index) => {
          const tone = toneClasses[category.tone];
          const isFirstCatalogImage = variant === "grid" && index === 0;
          const isLastOddCard = categoryTiles.length % 2 === 1 && index === categoryTiles.length - 1;
          const { original, small, medium } = category.image;
          const sizes = isLastOddCard ? "(min-width: 1524px) 1500px, 124vw" : "(min-width: 1524px) 780px, (min-width: 1024px) 52vw, (min-width: 640px) 108vw, 124vw";

          return (
            <Link
              key={`${category.label}-${category.href}`}
              href={category.href}
              data-category-card
              className={`group relative isolate block min-h-[320px] overflow-hidden rounded-[22px] border border-slate-200/90 bg-white shadow-[0_14px_42px_rgba(15,23,42,0.06)] ring-1 ring-white transition duration-300 [clip-path:inset(0_round_22px)] [transform:translateZ(0)] hover:-translate-y-1 hover:border-slate-300 hover:shadow-[0_24px_70px_rgba(15,23,42,0.12)] sm:min-h-[400px] sm:rounded-[26px] sm:[clip-path:inset(0_round_26px)] lg:min-h-[430px] xl:min-h-[440px] ${isLastOddCard ? "lg:col-span-2 lg:min-h-[540px]" : ""} ${tone.hover}`}
            >
              <picture className="contents">
                <img
                  alt=""
                  aria-hidden="true"
                  className={`absolute inset-y-0 right-0 h-full w-[124%] max-w-none rounded-[22px] object-cover brightness-[1.04] contrast-[1.12] saturate-[1.16] transition duration-500 [clip-path:inset(0_round_22px)] [transform:translateZ(0)] group-hover:scale-[1.02] sm:w-[108%] sm:rounded-[26px] sm:[clip-path:inset(0_round_26px)] lg:w-[104%] text-transparent ${category.imagePositionClassName ?? "object-right"}`}
                  decoding="async"
                  height={original.height}
                  fetchPriority={isFirstCatalogImage ? "high" : undefined}
                  loading={isFirstCatalogImage ? "eager" : "lazy"}
                  sizes={sizes}
                  srcSet={`${small.src} 640w, ${medium.src} 1080w, ${original.src} ${original.width}w`}
                  src={medium.src}
                  width={original.width}
                />
              </picture>
              <span
                aria-hidden="true"
                className={`absolute inset-y-0 left-0 hidden bg-gradient-to-r from-white via-white/90 via-[80%] to-transparent sm:block ${
                  isLastOddCard ? "w-[94%] sm:w-[65%] lg:w-[39%]" : "w-[94%] sm:w-[77%] lg:w-[53%]"
                }`}
              />
              {category.ageRating ? (
                <span className="absolute right-4 top-4 z-20 inline-flex h-8 min-w-10 items-center justify-center rounded-full border border-white/80 bg-white/90 px-2 text-xs font-bold text-slate-700 shadow-sm">
                  {category.ageRating}
                </span>
              ) : null}
              <span
                className={`relative z-10 flex min-h-[320px] flex-col p-3.5 pb-14 pt-4 text-black max-sm:text-photo-halo sm:min-h-[400px] sm:p-6 sm:pb-24 sm:pt-8 lg:min-h-[430px] lg:p-8 lg:pb-24 lg:pt-10 xl:min-h-[440px] ${
                  isLastOddCard ? "max-w-[76%] sm:max-w-[52%] lg:min-h-[540px] lg:max-w-[31%]" : "max-w-[76%] sm:max-w-[62%] lg:max-w-[42%]"
                }`}
              >
                <h2 className="block text-lg font-black leading-tight sm:text-3xl sm:text-[#102414] lg:text-[32px] lg:text-photo-halo">{category.label}</h2>
                <span className="mt-2 block w-[229px] max-w-full text-[13px] font-semibold leading-5 sm:mt-3 sm:w-auto sm:max-w-[25rem] sm:text-base sm:leading-7 sm:text-slate-700">{category.description}</span>
                <span className="mt-3 grid gap-1.5 text-[13px] font-bold leading-[18px] sm:mt-5 sm:gap-2 sm:text-base sm:leading-6 sm:text-slate-700">
                  {category.bullets.slice(0, 3).map((bullet) => (
                    <span key={bullet} className="flex min-w-0 items-start gap-2">
                      <span className={`mt-2 h-1.5 w-1.5 shrink-0 rounded-full ${category.markerClassName}`} />
                      <span className="min-w-0 [overflow-wrap:anywhere]">{bullet}</span>
                    </span>
                  ))}
                </span>
              </span>
              <span className={`absolute bottom-4 left-4 z-20 inline-flex h-9 w-fit items-center justify-center gap-1.5 rounded-full border px-3 text-xs font-bold shadow-lg backdrop-blur transition sm:bottom-6 sm:left-6 sm:h-10 sm:gap-2 sm:px-3.5 sm:text-sm lg:bottom-8 lg:left-8 ${tone.button}`}>
                <span>Открыть</span>
                <span
                  className={`inline-flex h-6 w-6 items-center justify-center rounded-full transition group-hover:translate-x-0.5 ${tone.buttonIcon}`}
                >
                  <ArrowRight className="h-3.5 w-3.5" />
                </span>
              </span>
            </Link>
          );
        })}
      </div>
    </section>
  );
}
