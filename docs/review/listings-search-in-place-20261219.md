# Reviewed test replacements: search on the listings page

The repository owner approved these three specific test replacements on 2026-12-19 (14:43 Moscow time), after reviewing the scope of [PR #261](https://github.com/Danil-super/blizhniy/pull/261/files) at `b91ca1d502a41037fc2f311fd23539ae0d791cb3`. The user-visible change is to remove the shortcut from the home hero, place search and results on the existing listings page, and retain the old search URL as a redirect. The guard remains in effect for all other changes.

| Test file | Before SHA-256 | After SHA-256 |
| --- | --- | --- |
| `tests/home-image-delivery.test.mjs` | `1f9a768115b6a280a98306ace232fdaa5029adfb761aa5d0985c200ba3270423` | `3820e28f88fc9ae1e0aec437f3d291aca7169f6d6ea8f4f68ba26430f6f6de1d` |
| `tests/primary-search-page.test.mjs` | `e48ead9885627bb341841f63af3e04c4df59b1c36ada0ccdc117342709996b3b` | `c553d758beb590ae84a5dfeee4e7f04918032544f252d702411b8f3a63824fc2` |
| `tests/public-listing-browser.mjs` | `6086a5b9d4dcadfe593e80cabcb9b232fb2383376a881e363e5182027bd411e6` | `91011ce94ff628d7ebb624c47463511d4ff3e28dbabf296b83753419f7d7b356` |

- `home-image-delivery`: the home hero previously had to link to search. It must now contain exactly the existing publication and listings actions. Responsive picture and accessibility assertions are unchanged.
- `primary-search-page`: the query result heading is a section heading in listings, and the same pagination, cursor recovery, accessible GET form, city and noindex protections now apply to that route. Added checks cover the unchanged catalog branch and the allowlisted legacy redirect.
- `public-listing-browser`: at 320, 375 and 1440 px, keyboard navigation reaches listings from the home hero, submitting a query keeps users there, and the old path redirects without stray params. Existing primary DTO and public listing scenarios keep their assertions.
