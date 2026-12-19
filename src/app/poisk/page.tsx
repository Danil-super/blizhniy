import { redirect } from "next/navigation";
import { legacyPublicSearchHref, type PublicSearchParams } from "@/lib/public-search-url";

export default async function LegacySearchPage({ searchParams }: { searchParams: Promise<PublicSearchParams> }) {
  redirect(legacyPublicSearchHref(await searchParams));
}
