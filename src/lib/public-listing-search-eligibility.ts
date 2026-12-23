// Reviewed records in docs/public-search-indexing.md. Never add a fixture,
// infer purpose from the title, or infer it from the merchant's payment mode.
const confirmedRealPublicListings: ReadonlySet<string> = new Set([
  '43cfcfd0-2286-8497-a4ba-182b68f63c4e',
]);

/** Use only after existing anonymous visibility gates; this never grants visibility. */
export function isPublicListingSearchEligible(listing: { id: string; testPublication?: boolean }): boolean {
  return listing.testPublication !== true || confirmedRealPublicListings.has(listing.id);
}
