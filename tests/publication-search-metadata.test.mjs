import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import vm from 'node:vm';
import * as eligibility from '../src/lib/public-listing-search-eligibility.ts';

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
      '@/lib/public-listing-search-eligibility': eligibility,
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

    if (prefix === '/obyavlenie') {
      const confirmedId = '43cfcfd0-2286-8497-a4ba-182b68f63c4e';
      row = { ...row, id: confirmedId };
      const confirmed = await exports.generateMetadata({ params: Promise.resolve({ slug: confirmedId }) });
      assert.equal(confirmed.robots, undefined, 'approval for a real public card is independent of payment provenance');
      assert.equal(confirmed.alternates.canonical, prefix + '/' + confirmedId);
      row = { ...row, id: '43cfcfd0-2286-8497-a4ba-182b68f63c4f' };
      const unclassified = await exports.generateMetadata({ params: Promise.resolve({ slug: row.id }) });
      assert.equal(unclassified.robots.index, false);
    }
  });
}
