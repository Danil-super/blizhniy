import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const baseUrl = process.env.BASE_URL;
assert.ok(baseUrl, "BASE_URL is required");

const base = new URL(baseUrl);

function pageUrl(pathname) {
  return new URL(pathname, base).href;
}

function requestOptions(options = {}) {
  return {
    cache: "no-store",
    signal: AbortSignal.timeout(15_000),
    ...options,
  };
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

async function fetchOk(pathname, options) {
  const response = await fetch(pageUrl(pathname), requestOptions(options));
  assert.equal(response.status, 200, `${pathname}: expected HTTP 200`);
  return response;
}

function assertSelfCanonical(html, pathname) {
  const canonical = pageUrl(pathname);
  assert.match(
    html,
    new RegExp(`<link[^>]*rel="canonical"[^>]*href="${escapeRegExp(canonical)}"[^>]*>`),
    `${pathname}: self-canonical is required`,
  );
}

const noindexPages = ["/legal/agreement", "/legal/offer", "/o-proekte"];
const privacyPath = "/legal/privacy";
const adEditorPath = "/reklama/begushchaya-stroka";
const licensePath = "/licenses/photo-decoders.txt";
const noindexPaths = new Set([...noindexPages, adEditorPath, licensePath]);

const requiredCatalogPaths = [
  "/katalog/krasota-i-uhod/uhod-i-kosmetika",
  "/katalog/menyayu-ili-otdam-darom/menyayu",
  "/katalog/menyayu-ili-otdam-darom/otdam-darom",
  "/katalog/raznoe/kollektsii-i-antikvariat",
  "/katalog/uslugi-dlya-doma/bytovye-uslugi",
  "/katalog/uslugi-dlya-doma/remont-i-stroitelstvo",
];

const legacyRedirects = [
  ["/katalog/krasota-i-uhod/%D1%83%D1%85%D0%BE%D0%B4-%D0%B8-%D0%BA%D0%BE%D1%81%D0%BC%D0%B5%D1%82%D0%B8%D0%BA%D0%B0", requiredCatalogPaths[0]],
  ["/katalog/menyayu-ili-otdam-darom/%D0%BC%D0%B5%D0%BD%D1%8F%D1%8E", requiredCatalogPaths[1]],
  ["/katalog/menyayu-ili-otdam-darom/%D0%BE%D1%82%D0%B4%D0%B0%D0%BC-%D0%B4%D0%B0%D1%80%D0%BE%D0%BC", requiredCatalogPaths[2]],
  ["/katalog/raznoe/%D0%BA%D0%BE%D0%BB%D0%BB%D0%B5%D0%BA%D1%86%D0%B8%D0%B8-%D0%B8-%D0%B0%D0%BD%D1%82%D0%B8%D0%BA%D0%B2%D0%B0%D1%80%D0%B8%D0%B0%D1%82", requiredCatalogPaths[3]],
  ["/katalog/uslugi-dlya-doma/%D0%B1%D1%8B%D1%82%D0%BE%D0%B2%D1%8B%D0%B5-%D1%83%D1%81%D0%BB%D1%83%D0%B3%D0%B8", requiredCatalogPaths[4]],
  ["/katalog/uslugi-dlya-doma/%D1%80%D0%B5%D0%BC%D0%BE%D0%BD%D1%82-%D0%B8-%D1%81%D1%82%D1%80%D0%BE%D0%B8%D1%82%D0%B5%D0%BB%D1%8C%D1%81%D1%82%D0%B2%D0%BE", requiredCatalogPaths[5]],
];

const robotsResponse = await fetchOk("/robots.txt");
const robots = await robotsResponse.text();
for (const expected of [
  "User-Agent: *",
  "Allow: /",
  "Disallow: /admin",
  "Disallow: /cabinet",
  "Disallow: /oplata",
  "Disallow: /api",
  `Sitemap: ${pageUrl("/sitemap.xml")}`,
]) {
  assert.ok(robots.includes(expected), `robots.txt: missing ${expected}`);
}

const sitemapResponse = await fetchOk("/sitemap.xml");
const sitemap = await sitemapResponse.text();
const sitemapUrls = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1]);
assert.ok(sitemapUrls.length >= 100, "sitemap: unexpectedly few public URLs");
assert.doesNotMatch(sitemap, /<loc>[^<]*[А-Яа-яЁё]/, "sitemap: catalogue URLs must not contain Cyrillic slugs");

for (const url of sitemapUrls) {
  const parsed = new URL(url);
  assert.equal(parsed.origin, base.origin, `sitemap: foreign URL ${url}`);
  assert.doesNotMatch(parsed.pathname, /^\/(admin|api|auth|cabinet|oplata)(?:\/|$)/, `sitemap: private URL ${url}`);
  assert.ok(!noindexPaths.has(parsed.pathname), `sitemap: noindex URL ${url}`);
}

for (const pathname of requiredCatalogPaths) {
  assert.ok(sitemapUrls.includes(pageUrl(pathname)), `sitemap: missing ${pathname}`);
  const response = await fetchOk(pathname);
  assertSelfCanonical(await response.text(), pathname);
}

for (const [legacyPath, canonicalPath] of legacyRedirects) {
  const response = await fetch(pageUrl(legacyPath), requestOptions({ redirect: "manual" }));
  assert.equal(response.status, 308, `${legacyPath}: expected permanent redirect`);
  assert.equal(response.headers.get("location"), canonicalPath, `${legacyPath}: canonical redirect target`);
}

const paginationPath = `${requiredCatalogPaths[0]}?page=2`;
const pagination = await fetchOk(paginationPath);
const paginationHtml = await pagination.text();
assert.match(paginationHtml, /<meta\s+name="robots"\s+content="noindex, follow"\s*\/?\s*>/, "pagination: noindex, follow is required");
assertSelfCanonical(paginationHtml, requiredCatalogPaths[0]);

for (const pathname of [...noindexPages, adEditorPath]) {
  const response = await fetchOk(pathname, { redirect: "manual" });
  const html = await response.text();
  assert.match(html, /<meta\s+name="robots"\s+content="noindex, follow"\s*\/?\s*>/, `${pathname}: noindex, follow is required`);
  if (pathname !== adEditorPath) assertSelfCanonical(html, pathname);
}

assert.ok(sitemapUrls.includes(pageUrl(privacyPath)), `sitemap: missing ${privacyPath}`);
const privacy = await fetchOk(privacyPath, { redirect: "manual" });
const privacyHtml = await privacy.text();
assertSelfCanonical(privacyHtml, privacyPath);
assert.doesNotMatch(privacyHtml, /<meta\s+name="robots"\s+content="[^"]*noindex/i, `${privacyPath}: must remain indexable`);
assert.doesNotMatch(privacy.headers.get("x-robots-tag") ?? "", /\bnoindex\b/i, `${privacyPath}: must remain indexable`);

const home = await fetchOk("/", { redirect: "manual" });
const footer = (await home.text()).match(/<footer\b[\s\S]*?<\/footer>/i)?.[0] ?? "";
for (const pathname of [...noindexPages, privacyPath]) {
  assert.ok(footer.includes(`href="${pathname}"`), `footer: missing public link ${pathname}`);
}

assert.ok(!footer.includes(`href="${licensePath}"`), "footer: standalone photo decoder notice must not be linked");
for (const method of ["GET", "HEAD"]) {
  const license = await fetchOk(licensePath, { method, redirect: "manual" });
  assert.equal(license.headers.get("x-robots-tag")?.trim().toLowerCase(), "noindex", `${licensePath} ${method}: expected X-Robots-Tag: noindex`);
  assert.match(license.headers.get("content-type") ?? "", /^text\/plain\b/i, `${licensePath}: expected plain text`);
  assert.equal(license.headers.get("content-disposition"), 'attachment; filename="photo-decoders.txt"', `${licensePath} ${method}: expected download-only legacy notice`);
  if (method === "GET") {
    const expected = await readFile(new URL("../public/licenses/photo-decoders.txt", import.meta.url));
    assert.ok(expected.equals(Buffer.from(await license.arrayBuffer())), `${licensePath}: delivered text must match the checked-in license byte for byte`);
  }
}

const readiness = await fetchOk("/api/ready");
const readinessPayload = await readiness.json();
assert.equal(readinessPayload.ok, true, "readiness: database-backed check must succeed");

console.log(`PASS public SEO smoke: ${sitemapUrls.length} sitemap URLs, canonical catalogue paths, legacy redirects, legal page visibility, public license and readiness`);
