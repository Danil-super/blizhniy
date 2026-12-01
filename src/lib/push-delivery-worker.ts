import { randomUUID } from "node:crypto";
import { claimNotification, type NotificationDeliveryDatabase } from "./notification-delivery-pilot.ts";
import type { PushJob, PushOutcome } from "./push-web-transport.ts";

/** A bounded worker batch. Only a durable claim allows an external call. */
export async function runPushDeliveryBatch(db: NotificationDeliveryDatabase,
  send: (job: PushJob, signal?: AbortSignal) => Promise<PushOutcome>, signal?: AbortSignal, targetId?: string) {
  const outcomes: Record<string, number> = {};
  if (signal?.aborted) return { recovered: 0, outcomes };
  const pilot = targetId !== undefined;
  const recovered = pilot ? 0
    : (await db.query<{ recovered: number }>("select app_push.sweep_delivery() as recovered")).rows[0].recovered;
  for (let i = 0; i < (pilot ? 1 : 6) && !signal?.aborted; i++) {
    const claim = randomUUID();
    const job = await claimNotification(db, async tx =>
      (await tx.query<PushJob>("select * from app_push.claim_delivery($1)", [claim])).rows[0], targetId);
    if (!job || signal?.aborted) break;
    if (!job.endpoint) {
      outcomes.cancelled = (outcomes.cancelled ?? 0) + 1;
      continue;
    }
    let result: PushOutcome;
    try { result = await send(job, signal); }
    catch { result = { code: "unknown", delay: 0 }; }
    const { rows: [done] } = await db.query<{ state: string | null }>(
      "select app_push.finish_delivery($1,$2,$3,$4) as state", [job.id, claim, result.code, result.delay]);
    const state = done?.state ?? "lost";
    outcomes[state] = (outcomes[state] ?? 0) + 1;
  }
  return { recovered, outcomes };
}
