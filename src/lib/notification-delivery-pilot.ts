import { parseListingDraftId } from "./listing-draft-contract.ts";
import type { PostgresDatabase, PostgresQueries } from "./postgres.ts";

export type NotificationDeliveryDatabase = PostgresQueries & Partial<Pick<PostgresDatabase, "transaction">>;

export function parseNotificationWorkerArgs(args: string[]) {
  const [mode, id] = args;
  if (mode === "--run-pilot" && args.length === 2) {
    return { mode, targetId: parseListingDraftId(id) };
  }
  if ((mode === "--check" || mode === "--run") && args.length === 1) {
    return { mode, targetId: undefined };
  }
  throw new Error("Invalid notification worker arguments");
}

export function claimNotification<T extends { id: string }>(
  db: NotificationDeliveryDatabase,
  claim: (queries: PostgresQueries) => Promise<T | undefined>,
  targetId?: string,
): Promise<T | undefined> {
  if (targetId === undefined) return claim(db);
  const expectedId = parseListingDraftId(targetId);
  if (!db.transaction) throw new Error("Pilot claim requires a database transaction");
  return db.transaction(async queries => {
    const job = await claim(queries);
    // The existing claim can touch any ready job. Reject a mismatch before COMMIT or delivery.
    if (!job) throw new Error("Pilot notification is not claimable");
    if (job.id !== expectedId) throw new Error("Notification outside pilot scope");
    return job;
  });
}
