import type { PostgresQueries } from "./postgres";

export async function hasTestPlacementPhoneAccess(tx: PostgresQueries, owner: string): Promise<boolean> {
  const installed = (await tx.query<{ installed: boolean }>(
    "select to_regprocedure('app_test_placement.has_phone_exception(uuid)') is not null as installed",
  )).rows[0]?.installed;
  if (!installed) return false;

  return (await tx.query<{ allowed: boolean }>(
    "select app_test_placement.has_phone_exception($1) as allowed",
    [owner],
  )).rows[0]?.allowed === true;
}
