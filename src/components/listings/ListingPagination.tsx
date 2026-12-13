import { listingFilterParams, type ListingFilterCriteria } from "@/lib/listing-filters";
import Link from "next/link";

export function ListingPagination({ filters, baseHref, hasMore, page, label = "Страницы объявлений" }: { filters?: ListingFilterCriteria; baseHref: string; hasMore: boolean; page: number; label?: string }) {
  if (page === 1 && !hasMore) {
    return null;
  }

  const pageHref = (number: number) => {
    const params = filters ? listingFilterParams(filters) : new URLSearchParams();
    if (number > 1) params.set("page", String(number));
    return baseHref + (params.size ? "?" + params.toString() : "") + (filters ? "#listings" : "");
  };

  return (
    <nav aria-label={label} className="mt-6 flex items-center justify-center gap-3">
      {page > 1 ? (
        <Link className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-bold text-[#0875d1]" href={pageHref(page - 1)}>
          Назад
        </Link>
      ) : null}
      <span className="text-sm font-bold text-slate-700">Страница {page}</span>
      {hasMore && page < 1000 ? (
        <Link className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-bold text-[#0875d1]" href={pageHref(page + 1)}>
          Далее
        </Link>
      ) : null}
    </nav>
  );
}
