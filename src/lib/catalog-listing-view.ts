import type { DemoListing } from "@/components/listings/ListingCard";
import { categories as fallbackCategories } from "@/lib/data";
import { instrumentSubcategories } from "@/lib/instrument-subcategories";
import { posudaSubcategories } from "@/lib/posuda-subcategories";
import type { Listing as StoreListing } from "@/lib/types";

function listingImageTone(tone: StoreListing["imageTone"]): DemoListing["imageTone"] {
  if (tone === "emerald") {
    return "green";
  }

  if (tone === "slate") {
    return "blue";
  }

  return tone;
}

function listingCategoryName(listing: StoreListing) {
  return fallbackCategories.find((category) => category.slug === listing.categorySlug)?.name ?? listing.subcategory;
}

export function toDemoListing(listing: StoreListing): DemoListing {
  const categoryName = listingCategoryName(listing);
  const isSubcategory = listing.isSubcategory ?? listing.subcategory !== categoryName;

  return {
    viewId: listing.id,
    slug: listing.slug,
    ownerKey: listing.ownerKey,
    author: listing.author,
    title: listing.title,
    kind: listing.kind,
    categorySlug: listing.categorySlug,
    categoryName,
    subcategorySlug: isSubcategory ? slugifySubcategory(listing.subcategory) : "",
    subcategoryName: listing.subcategory,
    city: listing.city,
    district: listing.district ?? "",
    address: listing.showExactAddress ? listing.address : undefined,
    lat: listing.showExactAddress ? listing.lat : undefined,
    lng: listing.showExactAddress ? listing.lng : undefined,
    hasMapPoint: Boolean(listing.showExactAddress && listing.hasMapPoint),
    showExactAddress: listing.showExactAddress,
    price: listing.kind === "otdam-darom" ? "Бесплатно" : listing.price ?? "по договоренности",
    images: listing.images,
    booking: listing.booking,
    delivery: listing.delivery,
    description: listing.description,
    phone: listing.phone,
    email: listing.email,
    messengerUrl: listing.messengerUrl,
    status: listing.status,
    paid: listing.paid,
    viewCount: listing.viewCount,
    createdAt: listing.publishedAt,
    publishedAt: listing.publishedAt,
    expiresAt: listing.expiresAt,
    imageTone: listingImageTone(listing.imageTone),
  };
}

export function slugifySubcategory(name: string) {
  const dedicated = instrumentSubcategories.find((item) => item.name === name)
    ?? posudaSubcategories.find((item) => item.name === name);
  if (dedicated) return dedicated.slug;

  const map: Record<string, string> = {
    "Товары времен СССР": "tovary-vremen-sssr",
    "Картины и живопись": "kartiny-i-zhivopis",
    "Продам недвижимость": "prodam-nedvizhimost",
    "Куплю недвижимость": "kuplyu-nedvizhimost",
    "Коммерческая недвижимость": "kommercheskaya-nedvizhimost",
    "Жилье для путешествия": "zhile-dlya-puteshestviya",
    Смартфоны: "smartfony",
    Ноутбуки: "noutbuki",
    Компьютеры: "kompyutery",
    "Аудио и видео": "audio-i-video",
    "Игровые приставки": "igrovye-pristavki",
    "Продам авто": "prodam-avto",
    "Куплю авто": "kuplyu-avto",
    Мототехника: "mototehnika",
    "Продам бизнес": "prodam-biznes",
    "Куплю бизнес": "kuplyu-biznes",
    Оборудование: "oborudovanie",
    Партнерство: "partnerstvo",
    "Организация и проведение обряда прощания": "organizatsiya-i-provedenie-obryada-proshchaniya",
    "Захоронение и сопутствующие работы": "zahoronenie-i-soputstvuyushchie-raboty",
    Кремация: "krematsiya",
    "Продажа и изготовление похоронных принадлежностей": "prodazha-i-izgotovlenie-pohoronnyh-prinadlezhnostey",
    Игрушки: "igrushki",
    "Технические игрушки": "tehnicheskie-igrushki",
    "Дидактические игрушки": "didakticheskie-igrushki",
    "Спортивные (спортивно-моторные) игрушки": "sportivnye-sportivno-motornye-igrushki",
    Одежда: "odezhda",
    Обувь: "obuv",
    Аксессуары: "aksessuary",
    Текстиль: "tekstil",
    "Изготовление, установка и демонтаж намогильных сооружений":
      "izgotovlenie-ustanovka-demontazh-namogilnyh-sooruzheniy",
    "Уход за местом захоронения": "uhod-za-mestom-zahoroneniya",
    "Транспортирование останков": "transportirovanie-ostankov",
    "Предпохоронное содержание останков": "predpohoronnoe-soderzhanie-ostankov",
    "Подготовка тела к погребению": "podgotovka-tela-k-pogrebeniyu",
    "Домашние питомцы": "domashnie-pitomtsy",
    "Сельхоз животные": "selhoz-zhivotnye",
    "Экзотические животные": "ekzoticheskie-zhivotnye",
    Парикмахеры: "parikmahery",
    "Маникюр и педикюр": "manikyur-i-pedikyur",
    "Уход и косметика": "uhod-i-kosmetika",
    "Меняю": "menyayu",
    "Отдам даром": "otdam-darom",
    "Коллекции и антиквариат": "kollektsii-i-antikvariat",
    "Медицинский персонал": "meditsinskiy-personal",
    "Уход на дому": "uhod-na-domu",
    Мебель: "mebel",
    "Мебель для дома и дачи": "mebel-dlya-doma-i-dachi",
    Освещение: "osveshchenie",
    Декор: "dekor",
    "Товары для бани и сауны": "tovary-dlya-bani-i-sauny",
    "Биотуалеты и умывальники": "biotualety-i-umyvalniki",
    Турбазы: "turbazy",
    Гостиницы: "gostinitsy",
    Походы: "pohody",
    Вакансии: "vakansii",
    "Анкеты специалистов": "ankety-spetsialistov",
    "Ремонт квартир": "remont-kvartir",
    Сантехника: "santehnika",
    "Цветы и саженцы": "tsvety-i-sazhentsy",
    Семена: "semena",
    "Выкройки и рукоделие": "vykroyki-i-rukodelie",
    Клининг: "klining",
    "Ремонт и строительство": "remont-i-stroitelstvo",
    "Бытовые услуги": "bytovye-uslugi",
    Рассада: "rassada",
    Овощи: "ovoshchi",
    Зелень: "zelen",
    Корнеплоды: "korneplody",
    Бобовые: "bobovye",
    "Садовый инвентарь": "sadovyy-inventar",
    "Удобрения и средства защиты растений": "udobreniya-i-sredstva-zashchity-rasteniy",
    "Системы полива": "sistemy-poliva",
    Мульча: "mulcha",
    "Плодовые деревья": "plodovye-derevya",
    "Ягодные кустарники": "yagodnye-kustarniki",
    "Декоративные цветы и растения": "dekorativnye-tsvety-i-rasteniya",
    "Газоны, клумбы, альпийские горки, живые изгороди": "gazony-klumby-alpiyskie-gorki-zhivye-izgorodi",
    "Элементы ландшафтного дизайна": "elementy-landshaftnogo-dizayna",
    "Места для отдыха": "mesta-dlya-otdyha",
    Разное: "raznoe",
  };

  return map[name] ?? name.toLowerCase().replaceAll(" ", "-");
}

export function parseListingPage(value?: string) {
  const page = Number(value);

  return Number.isSafeInteger(page) && page >= 1 && page <= 1000 ? page : 1;
}
