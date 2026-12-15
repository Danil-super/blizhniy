import type { DemoListing, ListingKind } from "@/components/listings/ListingCard";
import type { DemoPublication } from "@/lib/demo-publications";

export type ListingFilterCriteria = {
  query: string;
  priceFrom: string;
  priceTo: string;
  messengerOnly: boolean;
};

export const emptyListingFilters: ListingFilterCriteria = {
  query: "",
  priceFrom: "",
  priceTo: "",
  messengerOnly: false,
};

export function normalizeListingFilters(filters: ListingFilterCriteria): ListingFilterCriteria {
  return {
    query: filters.query.trim(),
    priceFrom: filters.priceFrom.trim(),
    priceTo: filters.priceTo.trim(),
    messengerOnly: filters.messengerOnly,
  };
}

export function listingFiltersEqual(first: ListingFilterCriteria, second: ListingFilterCriteria) {
  const normalizedFirst = normalizeListingFilters(first);
  const normalizedSecond = normalizeListingFilters(second);

  return (
    normalizedFirst.query === normalizedSecond.query &&
    normalizedFirst.priceFrom === normalizedSecond.priceFrom &&
    normalizedFirst.priceTo === normalizedSecond.priceTo &&
    normalizedFirst.messengerOnly === normalizedSecond.messengerOnly
  );
}

export function parsePriceValue(value?: string) {
  if (!value) {
    return undefined;
  }

  const normalized = value.toLowerCase();

  if (normalized.includes("бесплат")) {
    return 0;
  }

  const match = normalized.replace(",", ".").match(/\d[\d\s.]*/);

  if (!match) {
    return undefined;
  }

  const parsed = Number(match[0].replace(/\s/g, ""));
  return Number.isFinite(parsed) ? parsed : undefined;
}

function includesQuery(values: Array<string | undefined>, query: string) {
  if (!query) {
    return true;
  }

  const normalizedQuery = query.toLowerCase();
  return values.some((value) => value?.toLowerCase().includes(normalizedQuery));
}

function matchesPrice(price: string | undefined, filters: ListingFilterCriteria) {
  const from = filterAmount(filters.priceFrom);
  const to = filterAmount(filters.priceTo);

  if (from === undefined && to === undefined) {
    return true;
  }

  const value = parsePriceValue(price);

  if (value === undefined) {
    return false;
  }

  return (from === undefined || value >= from) && (to === undefined || value <= to);
}

export function matchesDemoListingFilters(listing: DemoListing, filters: ListingFilterCriteria) {
  const normalized = normalizeListingFilters(filters);

  return (
    includesQuery(
      [
        listing.title,
        listing.description,
        listing.price,
        listing.city,
        listing.district,
        listing.categoryName,
        listing.subcategoryName,
      ],
      normalized.query,
    ) &&
    matchesPrice(listing.price, normalized) &&
    (!normalized.messengerOnly || Boolean(listing.messengerUrl))
  );
}

export function matchesDemoPublicationFilters(item: DemoPublication, filters: ListingFilterCriteria) {
  const normalized = normalizeListingFilters(filters);

  return (
    includesQuery([item.title, item.subtitle, item.description, item.price, item.city], normalized.query) &&
    matchesPrice(item.price, normalized) &&
    (!normalized.messengerOnly || Boolean(item.messengerUrl))
  );
}

export function matchesListingScope(
  item: Pick<DemoPublication, "type" | "listingKind" | "categorySlug" | "subcategorySlug">,
  scope: {
    categorySlug?: string;
    kind?: ListingKind | ListingKind[];
    subcategorySlug?: string;
  },
) {
  const visibleKinds = Array.isArray(scope.kind) ? scope.kind : scope.kind ? [scope.kind] : [];

  return (
    item.type === "listing" &&
    (!visibleKinds.length || visibleKinds.includes(item.listingKind ?? "prodam")) &&
    (!scope.categorySlug || item.categorySlug === scope.categorySlug) &&
    (!scope.subcategorySlug || item.subcategorySlug === scope.subcategorySlug)
  );
}

export type CategoryParams = {page?: string; q?: string; min?: string; max?: string; messages?: string};

function filterAmount(input: string) {
  const value = input.trim();
  if (!value) return undefined;
  if (!/^(?:\d+|\d{1,3}(?:[ \u00a0\u202f]\d{3})+)(?:[.,]\d{1,2})?$/.test(value)) return NaN;
  const amount = Number(value.replace(/\s/g, "").replace(",", "."));
  return amount < 1e10 ? amount : NaN;
}

export function listingFilterError(filters: ListingFilterCriteria) {
  if (filters.query.length > 200 || /[\x00-\x1f\x7f]/.test(filters.query)) return "Введите запрос до 200 символов без переносов строк.";
  const from = filterAmount(filters.priceFrom), to = filterAmount(filters.priceTo);
  if (Number.isNaN(from) || Number.isNaN(to)) return "Укажите цену от 0 до 9 999 999 999,99 ₽, с точностью до копеек.";
  if (from !== undefined && to !== undefined && from > to) return "Цена «от» не может превышать цену «до».";
}

export function listingFilterParams(filters: ListingFilterCriteria) {
  const params = new URLSearchParams();
  if (filters.query.trim()) params.set("q", filters.query.trim());
  const min = filterAmount(filters.priceFrom), max = filterAmount(filters.priceTo);
  if (min !== undefined) params.set("min", String(min));
  if (max !== undefined) params.set("max", String(max));
  if (filters.messengerOnly) params.set("messages", "1");
  return params;
}

export function categoryFilters(params?: CategoryParams) {
  const field = (value?: string) => typeof value === "string" ? value : "";
  const input = normalizeListingFilters({
    query: field(params?.q), priceFrom: field(params?.min), priceTo: field(params?.max), messengerOnly: params?.messages === "1",
  });
  const filters = listingFilterError(input) ? emptyListingFilters : input;
  return {
    filters,
    filtered: !listingFiltersEqual(filters, emptyListingFilters),
    criteria: {
      text: filters.query || undefined, min: filterAmount(filters.priceFrom), max: filterAmount(filters.priceTo), messengerOnly: filters.messengerOnly,
    },
  };
}
