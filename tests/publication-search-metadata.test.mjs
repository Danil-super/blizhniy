import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import vm from 'node:vm';

const ts = createRequire(import.meta.url)('typescript');

const cases = [
  ['/obyavlenie', '@/lib/listing-store', 'getStoredListingById', { title: 'Деревянный стул' }, 'Деревянный стул — Краснодар'],
  ['/vakansiya', '@/lib/vacancy-store', 'getStoredVacancyById', { title: 'Швея' }, 'Швея — вакансия, Краснодар'],
  ['/rabota/zakazy', '@/lib/work-request-store', 'getStoredWorkRequestById', { title: 'Пошив штор' }, 'Пошив штор — заказ, Краснодар'],
  ['/specialist', '@/lib/specialist-profile-store', 'getStoredSpecialistProfileById', { name: 'Мастер', profession: 'Швея' }, 'Мастер — Швея, Краснодар'],
];

for (const [prefix, storeModule, read, details, title] of cases) {
  test(prefix + ' metadata describes the public card and excludes test materials from search', async () => {
    const source = readFileSync(new URL('../src/app' + prefix + '/[slug]/page.tsx', import.meta.url), 'utf8');
    const { outputText } = ts.transpileModule(source, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
    });
    let row = { ...details, city: 'Краснодар', address: 'Непубличный адрес', phone: 'Непубличный телефон' };
    const modules = {
      [storeModule]: { [read]: async () => row },
      '@/components/listings/ListingPages': { toDemoListing: listing => listing },
      '@/lib/runtime-mode': { shouldShowFallbackContent: () => false },
      '@/lib/publication-open-graph': { publicationOpenGraph: title => ({ title }) },
    };
    const exports = {};
    vm.runInNewContext(outputText, { exports, require: name => modules[name] ?? {} });

    const params = { params: Promise.resolve({ slug: 'public-card' }) };
    const metadata = await exports.generateMetadata(params);
    assert.equal(metadata.title, title);
    assert.equal(metadata.alternates.canonical, prefix + '/public-card');
    assert.equal(metadata.robots, undefined);
    assert.doesNotMatch(JSON.stringify(metadata), /Непубличный/);

    row = { ...row, testPublication: true };
    const testMetadata = await exports.generateMetadata(params);
    assert.equal(testMetadata.robots.index, false);
    assert.equal(testMetadata.robots.follow, true);
  });
}
