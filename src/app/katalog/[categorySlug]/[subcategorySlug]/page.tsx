import { categoryFilters, listingFilterParams, type CategoryParams } from "@/lib/listing-filters";
import type { Metadata } from "next";
import { CategoryListingsPage, parseListingPage, slugifySubcategory } from "@/components/listings/ListingPages";
import { getPublicCategories } from "@/lib/category-store";
import { permanentRedirect } from "next/navigation";

type PageProps = {
  searchParams?: Promise<CategoryParams>;
  params: Promise<{ categorySlug: string; subcategorySlug: string }>;
};

export const dynamic = "force-dynamic";

function legacySubcategorySlug(name: string) {
  return name.toLowerCase().replaceAll(" ", "-");
}

function decodeSubcategorySlug(value: string) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function resolveSubcategory(category: { children: string[] } | undefined, subcategorySlug: string) {
  const subcategory = category?.children.find((item) => slugifySubcategory(item) === subcategorySlug);
  const legacySubcategory = category?.children.find((item) => legacySubcategorySlug(item) === subcategorySlug);

  return {
    subcategory: subcategory ?? legacySubcategory,
    canonicalSlug: legacySubcategory ? slugifySubcategory(legacySubcategory) : subcategorySlug,
  };
}

export async function generateMetadata({ params, searchParams }: PageProps): Promise<Metadata> {
  const query = await searchParams;
  const page = parseListingPage(query?.page);
  const { categorySlug, subcategorySlug } = await params;
  const decodedSubcategorySlug = decodeSubcategorySlug(subcategorySlug);
  const categories = await getPublicCategories();
  const category = categories.find((item) => item.slug === categorySlug);
  const { subcategory, canonicalSlug } = resolveSubcategory(category, decodedSubcategorySlug);

  const section = category && subcategory === category.name ? "Другие объявления" : subcategory;

  return {
    title: category && section ? `${section} — ${category.name}` : "Подкатегория",
    description: category && subcategory ? `Объявления в подкатегории «${subcategory}» раздела «${category.name}» на БЛИЖНИЙ.` : undefined,
    alternates: {
      canonical: `/katalog/${categorySlug}/${canonicalSlug}`,
    },
    robots: subcategory ? (categoryFilters(query).filtered || page > 1 ? { index: false, follow: true } : undefined) : { index: false, follow: false },
  };
}

export default async function Page({ params, searchParams }: PageProps) {
  const { categorySlug, subcategorySlug } = await params;
  const decodedSubcategorySlug = decodeSubcategorySlug(subcategorySlug);
  const query = await searchParams;
  const page = parseListingPage(query?.page);
  const categories = await getPublicCategories();
  const category = categories.find((item) => item.slug === categorySlug);
  const { subcategory, canonicalSlug } = resolveSubcategory(category, decodedSubcategorySlug);

  if (subcategory && canonicalSlug !== decodedSubcategorySlug) {
    const params = listingFilterParams(categoryFilters(query).filters);
    if (page > 1) params.set("page", String(page));
    const pageQuery = params.size ? "?" + params.toString() : "";
    permanentRedirect(`/katalog/${categorySlug}/${canonicalSlug}${pageQuery}`);
  }

  return <CategoryListingsPage query={query} categorySlug={categorySlug} subcategorySlug={subcategorySlug} page={page} />;
}
