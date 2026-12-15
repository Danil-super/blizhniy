import { categoryFilters, type CategoryParams } from "@/lib/listing-filters";
import type { Metadata } from "next";
import { CategoryListingsPage, parseListingPage } from "@/components/listings/ListingPages";
import { getPublicCategories } from "@/lib/category-store";

type PageProps = {
  searchParams?: Promise<CategoryParams>;
  params: Promise<{ categorySlug: string }>;
};

export const dynamic = "force-dynamic";

export async function generateMetadata({ params, searchParams }: PageProps): Promise<Metadata> {
  const query = await searchParams;
  const page = parseListingPage(query?.page);
  const { categorySlug } = await params;
  const categories = await getPublicCategories();
  const category = categories.find((item) => item.slug === categorySlug);

  return {
    title: category?.name ?? "Категория",
    description: `Объявления категории ${category?.name ?? categorySlug} на БЛИЖНИЙ.`,
    alternates: {
      canonical: `/katalog/${categorySlug}`,
    },
    robots: category ? (categoryFilters(query).filtered || page > 1 ? { index: false, follow: true } : undefined) : { index: false, follow: false },
  };
}

export default async function Page({ params, searchParams }: PageProps) {
  const { categorySlug } = await params;

  const query = await searchParams;
  const page = parseListingPage(query?.page);

  return <CategoryListingsPage query={query} categorySlug={categorySlug} page={page} />;
}
