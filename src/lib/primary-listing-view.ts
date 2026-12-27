import "server-only";
import { randomUUID } from "node:crypto";
import { authJson, AuthRequestError, readAuthJson } from "./auth-http";
import { readAccountSessionToken } from "./account-cookie";
import { AppSessionAccessError, withAppSessionTransaction } from "./app-session-transaction";
import { getProductionAccountDatabase } from "./production-auth-runtime";
import { readProductionAuthConfig } from "./production-auth-config";
import { getTrustedProxyIp } from "./trusted-proxy-ip";
import { readPostmoderationEnabled } from "./listing-workflow-config";
import { readListingVisibilityPolicy } from "./listing-public-eligibility";
import { PostgresPublicListingStore } from "./postgres-public-listings";
import type { PostgresQueries } from "./postgres";
import { PostgresPublicWorkStore } from "./postgres-public-work";
import { PostgresPublicServiceStore, hasSpecialistPendingPublication } from "./postgres-public-service";
import { hasPublicationRestrictionSchema } from "./publication-restriction-eligibility";
import { hasLocationWithdrawalSchema } from "./publication-location-withdrawal";
import { listingViewDigest } from "./listing-view-history";

const guestCookieName = "__Host-blizhniy_listing_viewer";
const guestIdPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;

function readGuestId(request: Request) {
  const cookies = (request.headers.get("cookie") ?? "").split(";").map(value => value.trim());
  const matches = cookies.filter(value => value.startsWith(guestCookieName + "="));
  if (matches.length !== 1) return null;
  const id = matches[0].slice(guestCookieName.length + 1);
  return guestIdPattern.test(id) ? id : null;
}

export async function handlePrimaryListingView(request: Request, listingId: string) {
  try {
    if (process.env.BLIZHNIY_LISTING_VIEWS !== "enabled") throw new AuthRequestError(503, "VIEWS_UNAVAILABLE");
    const config = readProductionAuthConfig();
    if (!config) throw new AuthRequestError(503, "VIEWS_UNAVAILABLE");
    const body = await readAuthJson(request, config, 2000, "POST", 32);
    const kind = body && typeof body === "object" && "kind" in body ? body.kind : undefined;
    if (!body || typeof body !== "object" || Array.isArray(body) ||
        (Object.keys(body).length && (Object.keys(body).length !== 1 ||
          (kind !== "vacancy" && kind !== "workRequest" && kind !== "specialist")))) {
      throw new AuthRequestError(422, "INVALID_INPUT");
    }

    const ip = getTrustedProxyIp(request.headers);
    if (!ip) throw new AuthRequestError(403, "UNTRUSTED_INGRESS");
    const { db, limiter } = await getProductionAccountDatabase(config);
    if (!await limiter.allowListingView(ip)) {
      return authJson({ error: { code: "RATE_LIMITED" } }, 429, { "Retry-After": "900" });
    }

    const token = readAccountSessionToken(request);
    const guest = readGuestId(request);
    const postmoderation = readPostmoderationEnabled();
    let counted: string | null | undefined;
    const record = async (tx: PostgresQueries, actor: string | null): Promise<"cookie" | void> => {
      if (kind === "vacancy" || kind === "workRequest" || kind === "specialist") {
        const installed = await tx.query("select to_regnamespace('app_work_views') is not null as enabled");
        if (!installed.rows[0]?.enabled) return;
        const policy = {
          enforcePublicationRestrictions: await hasPublicationRestrictionSchema(tx),
          enforceLocationWithdrawals: await hasLocationWithdrawalSchema(tx),
        };
        const publication = kind === "specialist"
          ? await new PostgresPublicServiceStore(tx, {
              ...policy, specialistProfileIdentity: true, specialistPostmoderation: postmoderation,
              specialistPendingPublication: await hasSpecialistPendingPublication(tx),
            }).read(kind, listingId)
          : await new PostgresPublicWorkStore(tx, { ...policy, vacancyPostmoderation: postmoderation }).read(kind, listingId);
        if (!publication) throw new AuthRequestError(404, "NOT_FOUND");
        if (!guest) {
          if (actor) {
            const own = await tx.query(kind === "specialist"
              ? "select 1 from app.service_publications where id=$1 and author_id=$2"
              : "select 1 from app.work_publications where id=$1 and author_id=$2", [listingId, actor]);
            if (own.rows.length) return;
          }
          return "cookie";
        }
        // Scope the anonymous browser key to this one publication, even for signed-in visitors.
        const digest = listingViewDigest(config.rateSecret, kind + ":" + listingId, "guest:" + guest);
        await tx.query("select app_work_views.record_view($1,$2,$3,$4)", [kind, listingId, digest, actor]);
        counted = actor;
        return;
      }

      const requirePublicListing = async () => {
        const store = new PostgresPublicListingStore(tx, await readListingVisibilityPolicy(tx, postmoderation));
        if (!await store.read(listingId)) throw new AuthRequestError(404, "NOT_FOUND");
      };
      if (actor) {
        const own = await tx.query("select 1 from app.listings where id=$1 and author_id=$2", [listingId, actor]);
        if (own.rows.length) return;
      } else if (!guest) {
        await requirePublicListing();
        return "cookie";
      }
      const digest = listingViewDigest(config.rateSecret, listingId, actor ? "user:" + actor : "guest:" + guest);
      const { rows: [row] } = await tx.query<{ views: number | null }>(
        "select app_stats.record_listing_view($1,$2,$3) as views", [listingId, digest, postmoderation],
      );
      if (row?.views == null) throw new AuthRequestError(404, "NOT_FOUND");
      // Validate the full public projection under the listing lock. Rejection rolls back the count.
      await requirePublicListing();
      counted = actor;
    };

    const result = token
      ? await withAppSessionTransaction(db, token, (tx, user) => record(tx, user.id), { passive: true })
      : await db.transaction(tx => record(tx, null));
    if (result === "cookie") {
      return authJson({ cookieRequired: true }, 202, {
        "Set-Cookie": `${guestCookieName}=${randomUUID()}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=31536000`,
      });
    }
    // Only after the public check and its transaction committed. No visitor digest in reporting.
    if (counted !== undefined && process.env.BLIZHNIY_REPORTING === 'enabled') {
      try { await db.query('select app_reporting.view_card($1,$2,$3)', [kind ?? 'listing', listingId, counted]); }
      catch { console.warn('Popularity counter unavailable'); }
    }
    return authJson({ ok: true }, 200);
  } catch (error) {
    if (error instanceof AuthRequestError) return authJson({ error: { code: error.code } }, error.status);
    if (error instanceof AppSessionAccessError) return authJson({ error: { code: "UNAUTHENTICATED" } }, 401);
    return authJson({ error: { code: "VIEWS_UNAVAILABLE" } }, 503);
  }
}
