import assert from "node:assert/strict";
import { test } from "node:test";
import { createRequire } from "node:module";
import {
  categoryFilters,
  emptyListingFilters,
  listingFilterError,
  listingFilterParams,
  matchesDemoListingFilters,
} from "../src/lib/listing-filters.ts";

test("category filter URL preserves literal text, grouped rubles, kopecks, zero and messages", () => {
  const values = { query: " Чай & кофе 10% ", priceFrom: "0", priceTo: "9 999 999 999,99", messengerOnly: true };
  assert.equal(listingFilterError(values), undefined);
  const params = listingFilterParams(values);
  const { criteria, filtered } = categoryFilters(Object.fromEntries(new URLSearchParams(params.toString())));
  assert.equal(filtered, true);
  assert.deepEqual(criteria, { text: "Чай & кофе 10%", min: 0, max: 9999999999.99, messengerOnly: true });
  assert.equal(matchesDemoListingFilters({price:"от 1 200 ₽/сутки"}, {...emptyListingFilters, priceTo:"1 199,99"}), false);
  assert.equal(matchesDemoListingFilters({price:"Бесплатно"}, {...emptyListingFilters, priceTo:"0"}), true);
  assert.equal(matchesDemoListingFilters({price:"по договоренности"}, {...emptyListingFilters, priceFrom:"0"}), false);
});

test("reject malformed prices, reversed bounds and invalid search text before applying filters", () => {
  for (const priceFrom of ["-1", "1.2.3", "100 р.", "12 34", "10000000000", "1e2", "0,001"]) {
    assert.ok(listingFilterError({...emptyListingFilters, priceFrom}), priceFrom);
    assert.equal(categoryFilters({min:priceFrom}).filtered, false);
  }
  assert.ok(listingFilterError({...emptyListingFilters, priceFrom:"1,01", priceTo:"1"}));
  assert.ok(listingFilterError({...emptyListingFilters, query:"а".repeat(201)}));
  assert.equal(categoryFilters({q:["чай","кофе"]}).filtered, false);
});

test("category matching uses public text and excludes hidden messengers", async () => {
  const { loadLocalPrimaryModule } = createRequire(import.meta.url)("../scripts/local-primary-modules.cjs");
  const { PostgresPublicListingStore } = loadLocalPrimaryModule("postgres-public-listings");
  const flags = ["BLIZHNIY_PUBLICATION_TEXT_CONSENT", "BLIZHNIY_PUBLICATION_CONTACT_CONSENT"];
  const previous = flags.map(key => process.env[key]);
  try {
    let sql, values;
    const db = {query: async (statement, args) => {sql = statement; values = args; return {rows:[]};}};
    for (const key of flags) process.env[key] = "required";
    const store = new PostgresPublicListingStore(db, {enforceLocationWithdrawals:true});
    await store.list({categorySlug:"posuda",filters:{text:"Проверка",messengerOnly:true}});
    const predicate = sql.slice(sql.indexOf("city.name=$8"));
    for (const name of ["title","description"]) {
      assert.ok(predicate.includes("text_is_consented('listing',l.id,l.author_id,'"+name+"'"));
    }
    assert.ok(predicate.includes("and false"));
    assert.deepEqual(values.slice(8),["проверка"]);
    delete process.env.BLIZHNIY_PUBLICATION_CONTACT_CONSENT;
    const ordinary = new PostgresPublicListingStore(db,{enforceLocationWithdrawals:true});
    await ordinary.list({categorySlug:"posuda",filters:{messengerOnly:true}});
    assert.match(sql.slice(sql.indexOf("city.name=$8")),/l\.messenger_url is not null and not exists[\s\S]*privacy\.scope='messenger'/);
  } finally {
    flags.forEach((key,i) => {
      if (previous[i] === undefined) delete process.env[key];
      else process.env[key] = previous[i];
    });
  }
});
