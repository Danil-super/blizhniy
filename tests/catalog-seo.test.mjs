import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import vm from "node:vm";

const require = createRequire(import.meta.url);
const ts = require("typescript");
const compile = (source) => ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;

test("catalog pages consolidate pagination and expose crawlable category context", () => {
  const dynamicCategorySource = readFileSync(new URL("../src/app/katalog/[categorySlug]/page.tsx", import.meta.url), "utf8");
  const dynamicSubcategorySource = readFileSync(new URL("../src/app/katalog/[categorySlug]/[subcategorySlug]/page.tsx", import.meta.url), "utf8");
  const instrumentsSource = readFileSync(new URL("../src/app/katalog/instrumenty/page.tsx", import.meta.url), "utf8");
  const dishesSource = readFileSync(new URL("../src/app/katalog/posuda/page.tsx", import.meta.url), "utf8");
  const seoContentSource = readFileSync(new URL("../src/components/listings/CatalogSeoContent.tsx", import.meta.url), "utf8");

  for (const source of [dynamicCategorySource, dynamicSubcategorySource, instrumentsSource, dishesSource]) {
    assert.match(source, /canonical: ["`]\/katalog/);
    assert.match(source, /page > 1 \? \{ index: false, follow: true \}/);
  }

  assert.match(seoContentSource, /BreadcrumbList/);
  assert.match(seoContentSource, /CollectionPage/);
  assert.match(seoContentSource, /Смотрите также/);
  assert.match(seoContentSource, /replace\(\/</);
});

test("top-level categories render structured data without the repeated visible panel", async () => {
  const componentSource = readFileSync(new URL("../src/components/listings/CatalogSeoContent.tsx", import.meta.url), "utf8");
  const exports = {};
  const modules = {
    "next/headers": { headers: async () => new Headers({ "x-nonce": "test-nonce" }) },
    "next/link": { default: ({ children }) => children },
    "@/lib/site-url": { getPublicSiteUrl: () => "https://example.test" },
    "react/jsx-runtime": require("react/jsx-runtime"),
  };
  vm.runInNewContext(ts.transpileModule(componentSource, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  }).outputText, { exports, require: (id) => modules[id] });
  const { renderToStaticMarkup } = require("react-dom/server");
  const props = {
    categoryName: "Сад и огород",
    categoryPath: "/katalog/sad-i-rasteniya",
    description: "Описание <раздела>",
    relatedSections: [{ href: "/katalog/sad-i-rasteniya/ovoschi", label: "Овощи" }],
  };
  const top = renderToStaticMarkup(await exports.CatalogSeoContent(props));
  const match = top.match(/^<script nonce="test-nonce" type="application\/ld\+json">([^<]+)<\/script>$/);
  assert.ok(match, top);
  const [breadcrumbs, collection] = JSON.parse(match[1])["@graph"];
  assert.equal(breadcrumbs.itemListElement.length, 2);
  assert.equal(collection.url, "https://example.test/katalog/sad-i-rasteniya");
  assert.equal(collection.description, props.description);

  const child = renderToStaticMarkup(await exports.CatalogSeoContent({
    ...props, sectionName: "Семена", sectionPath: "/katalog/sad-i-rasteniya/semena",
  }));
  assert.match(child, /Объявления: Семена/);
  assert.match(child, /Смотрите также/);
  assert.match(child, /Овощи/);
});

test("all catalogue subcategory slugs are stable latin URLs and legacy slugs redirect", () => {
  const listingViewSource = readFileSync(new URL("../src/lib/catalog-listing-view.ts", import.meta.url), "utf8");
  const source = ts.createSourceFile("catalog-listing-view.ts", listingViewSource, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const slugFunction = source.statements.find(node =>
    ts.isFunctionDeclaration(node) && node.name?.text === "slugifySubcategory" &&
    node.modifiers?.some(modifier => modifier.kind === ts.SyntaxKind.ExportKeyword)
  )?.getText(source);
  assert.ok(slugFunction);

  const exports = {};
  function dedicatedData(path) {
    const exports = {};
    vm.runInNewContext(compile(readFileSync(new URL(`../${path}`, import.meta.url), "utf8")), { exports });
    return exports;
  }
  vm.runInNewContext(compile(slugFunction), {
    exports,
    instrumentSubcategories: dedicatedData("src/lib/instrument-subcategories.ts").instrumentSubcategories,
    posudaSubcategories: dedicatedData("src/lib/posuda-subcategories.ts").posudaSubcategories,
  });

  const expectedSlugs = {
    "Уход и косметика": "uhod-i-kosmetika",
    "Меняю": "menyayu",
    "Отдам даром": "otdam-darom",
    "Коллекции и антиквариат": "kollektsii-i-antikvariat",
    "Ремонт и строительство": "remont-i-stroitelstvo",
    "Бытовые услуги": "bytovye-uslugi",
  };
  for (const [name, slug] of Object.entries(expectedSlugs)) {
    assert.equal(exports.slugifySubcategory(name), slug);
    assert.match(slug, /^[a-z0-9-]+$/);
  }

  const routeSource = readFileSync(new URL("../src/app/katalog/[categorySlug]/[subcategorySlug]/page.tsx", import.meta.url), "utf8");
  assert.match(routeSource, /permanentRedirect\(/);
  assert.match(routeSource, /legacySubcategorySlug/);
  assert.match(routeSource, /decodeSubcategorySlug/);
});

test("listing pagination filters before offset and redacts hidden location", async () => {
  const source = readFileSync(new URL("../src/lib/listing-store.ts", import.meta.url), "utf8");
  const redaction = source.match(/function publicListing\([\s\S]*?(?=\nasync function findCategoryId\()/)?.[0];
  const reader = source.match(/export async function listStoredListings\([\s\S]*?(?=\nexport async function )/)?.[0];
  assert.ok(redaction && reader);

  const rows = Array.from({ length: 56 }, (_, index) => ({
    id: index + 1,
    kind: index < 7 ? "buy" : "sell",
    address: "Private street 41",
    lat: 45.12,
    lng: 38.91,
    showExactAddress: false,
    hasMapPoint: true,
  }));
  const queries = [];
  const exports = {};
  vm.runInNewContext(compile(`${redaction}\n${reader}`), {
    exports,
    process: { env: {} },
    isSupabaseRestConfigured: () => true,
    dbTypeByListingKind: { prodam: "sell" },
    Date,
    encodeURIComponent,
    fetchListingRows: async (query) => {
      const params = new URL(`https://example.test/?${query.slice(1)}`).searchParams;
      queries.push(params);
      return rows
        .filter((row) => row.kind === params.get("listing_type")?.slice(3))
        .slice(Number(params.get("offset")), Number(params.get("offset")) + Number(params.get("limit")));
    },
    mapListing: (row) => ({ ...row }),
    console,
  });

  const page = await exports.listStoredListings(24, { kind: "prodam", offset: 24 });
  assert.equal(page.length, 24);
  assert.equal(page[0].id, 32);
  assert.equal(queries[0].get("listing_type"), "eq.sell");
  assert.equal(queries[0].get("offset"), "24");
  assert.ok(page.every((item) => item.address === undefined && item.lat === undefined && item.lng === undefined));
});

test("sitemap spans batches, includes paid active URLs, and omits redirects and unsupported routes", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-10-01T00:00:00Z") });
  const source = readFileSync(new URL("../src/app/sitemap.ts", import.meta.url), "utf8");
  const exports = {};
  const requests = [];
  const rows = Array.from({ length: 501 }, (_, index) => ({
    id: `listing-${index}`,
    published_at: "2026-09-25T00:00:00Z",
    is_paid: true,
    expires_at: "2027-09-25T00:00:00Z",
  }));
  rows.push({ id: "unpaid", published_at: "2026-09-25T00:00:00Z", is_paid: false, expires_at: "2027-09-25T00:00:00Z" });
  rows.push({ id: "expired", published_at: "2026-09-25T00:00:00Z", is_paid: true, expires_at: "2025-09-25T00:00:00Z" });
  const mockModules = {
    "@/components/listings/ListingPages": { slugifySubcategory: (name) => name.toLowerCase() },
    "@/lib/category-store": {
      getPublicCategories: async () => [
        { slug: "dom", children: ["mebel"] },
        { slug: "instrumenty", children: ["Missing specialized slug"] },
        { slug: "rabota", children: ["work"] },
      ],
    },
    "@/lib/data": { professions: [{ slug: "active", active: true }, { slug: "inactive", active: false }] },
    "@/lib/profession-store": { getPublicProfessions: async () => [{ slug: "active", active: true }] },
    "@/lib/instrument-subcategories": { instrumentSubcategories: [] },
    "@/lib/posuda-subcategories": { posudaSubcategories: [] },
    "@/lib/site-url": { getPublicSiteUrl: () => "https://example.test" },
    "@/lib/supabase-rest": {
      isSupabaseRestConfigured: () => true,
      supabaseRest: async (path) => {
        requests.push(path);
        const url = new URL(`https://example.test${path}`);
        if (url.pathname.endsWith("/vacancies")) return [];
        return rows
          .filter((row) => row.is_paid && Date.parse(row.expires_at) > Date.now())
          .slice(Number(url.searchParams.get("offset")), Number(url.searchParams.get("offset")) + Number(url.searchParams.get("limit")));
      },
    },
  };
  vm.runInNewContext(compile(source), { exports, require: (id) => mockModules[id], process: { env: {} }, Date, Promise, encodeURIComponent, Set, Array, Number });
  const sitemap = await exports.default();
  const urls = Array.from(sitemap, (entry) => entry.url);
  const expectedOrigin = "https://example.test";
  const paths = urls.map((url) => {
    if (url === expectedOrigin) return "/";
    const parsed = new URL(url);
    assert.equal(url, expectedOrigin + parsed.pathname);
    return parsed.pathname;
  });
  const listingPaths = paths.filter((path) => path.startsWith("/obyavlenie/"));
  const expectedListings = Array.from({ length: 501 }, (_, index) => `/obyavlenie/listing-${index}`);
  assert.deepEqual(listingPaths.sort(), expectedListings.sort());
  const publicPaths = new Set(paths);
  assert.equal(publicPaths.size, paths.length);
  assert.ok(publicPaths.has("/katalog/dom/mebel"));
  assert.ok(publicPaths.has("/rabota/specialisty/active"));
  assert.ok(!urls.some((url) => /unpaid|expired|inactive|Missing|\/obyavleniya\/prodam|\/katalog\/rabota/.test(url)));
  assert.ok(requests.every((path) => /\/(listings|vacancies)\?/.test(path) && path.includes("is_paid=eq.true") && path.includes("expires_at=gt.")));
});
