import { cities, region } from "@/lib/data";

export type PublicSearchParams = { q?: string | string[]; city?: string | string[]; page?: string | string[]; cursor?: string | string[] };

export function normalizePublicSearchQuery(value: PublicSearchParams["q"]) {
  return (typeof value === "string" ? value : "")
    .replace(/[\p{Cc}]+/gu, " ").trim().slice(0, 200).replace(/[\uD800-\uDBFF]$/, "").trimEnd();
}

export function resolvePublicSearchCity(value: PublicSearchParams["city"], preferredCity?: string) {
  const selected = cities.find(city => value === undefined ? city.name === preferredCity : city.slug === value);
  return { cityName: selected?.name, searchCity: selected?.slug ?? (value === region.slug ? region.slug : undefined) };
}

export function publicSearchHref({ query, city, page = 1, cursor }: { query: string; city?: string; page?: number; cursor?: string }) {
  const params = new URLSearchParams();
  if (query) params.set("q", query);
  if (city) params.set("city", city);
  if (query && page > 1) params.set("page", String(page));
  if (query && cursor) params.set("cursor", cursor);
  return `/obyavleniya${params.size ? `?${params}` : ""}`;
}

export function legacyPublicSearchHref(params: PublicSearchParams) {
  const query = normalizePublicSearchQuery(params.q);
  if (!query) return "/obyavleniya";
  const {searchCity} = resolvePublicSearchCity(params.city);
  const page = typeof params.page === "string" && /^[1-9]\d{0,3}$/.test(params.page) && Number(params.page) <= 1000 ? Number(params.page) : 1;
  const cursor = typeof params.cursor === "string" && /^[A-Za-z0-9_-]{1,4096}$/.test(params.cursor) ? params.cursor : undefined;
  return publicSearchHref({ query, city: searchCity, page, cursor });
}
