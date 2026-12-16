import { createHmac, randomInt } from "node:crypto";
import { isIP } from "node:net";
import type { PostgresQueries } from "./postgres";

export type LocalAuthConfig = { origin: string; mailUrl: string; rateSecret: string };
export type CredentialAction = "login" | "register" | "resend" | "recover" | "reset";
const credentialActions = ["login", "register", "resend", "recover", "reset"];

export function readLocalAuthConfig(env: NodeJS.ProcessEnv = process.env): LocalAuthConfig | null {
  if (!env.BLIZHNIY_AUTH_MODE) return null;
  const invalid = () => { throw new Error("Invalid local auth configuration"); };
  if (env.BLIZHNIY_AUTH_MODE !== "local" || !["test", "development"].includes(env.NODE_ENV ?? "") ||
      !["127.0.0.1", "::1"].includes(env.BLIZHNIY_DB_HOST ?? "") || env.BLIZHNIY_DB_SSL_MODE !== "disable") return invalid();
  const origin = env.BLIZHNIY_AUTH_ORIGIN ?? "";
  const mailUrl = env.BLIZHNIY_LOCAL_MAIL_URL ?? "";
  const rateSecret = env.BLIZHNIY_AUTH_RATE_SECRET ?? "";
  try {
    const app = new URL(origin);
    const mail = new URL(mailUrl);
    if (!["http:", "https:"].includes(app.protocol) || mail.protocol !== "http:") return invalid();
    for (const url of [app, mail]) {
      if (url.hostname !== "127.0.0.1" || Number(url.port) < 1024 ||
          url.username || url.password || url.search || url.hash) return invalid();
    }
    if (origin !== app.origin || mailUrl !== `${mail.origin}/messages` || !/^[a-zA-Z0-9_-]{32,128}$/.test(rateSecret)) return invalid();
  } catch { return invalid(); }
  return { origin, mailUrl, rateSecret };
}

export class AuthRequestError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string) {
    super("Invalid request"); this.name = "AuthRequestError"; this.status = status; this.code = code;
  }
}

export function authJson(body: unknown, status: number, headers?: Record<string, string>): Response {
  const response = Response.json(body, { status, headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'", ...headers } });
  if (status === 429 && !response.headers.has("Retry-After")) {
    response.headers.set("Retry-After", inboxRetryAfter());
  }
  return response;
}

/** Reject simple/cross-origin requests before reading the bounded body. No Referer fallback. */
export async function readAuthJson(request: Request, config: Pick<LocalAuthConfig, "origin">, deadlineMs = 2000, method: "POST" | "PATCH" | "PUT" = "POST", maxBytes = 4096): Promise<unknown> {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > 500000) throw new Error("Invalid JSON boundary limit");
  if (request.method !== method) throw new AuthRequestError(405, "METHOD_NOT_ALLOWED");
  const url = new URL(request.url);
  // NextURL normalizes 127.0.0.1 to localhost. Trust configured target + actual Host, not that normalized URL or Forwarded headers.
  if (request.headers.get("host") !== new URL(config.origin).host) throw new AuthRequestError(403, "FORBIDDEN_TARGET");
  if (request.headers.get("origin") !== config.origin ||
      request.headers.get("x-blizhniy-request") !== "1" ||
      (request.headers.has("sec-fetch-site") && request.headers.get("sec-fetch-site") !== "same-origin")) {
    throw new AuthRequestError(403, "FORBIDDEN_ORIGIN");
  }
  if (url.search) throw new AuthRequestError(400, "QUERY_NOT_ALLOWED");
  if (!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(request.headers.get("content-type") ?? "")) {
    throw new AuthRequestError(415, "JSON_REQUIRED");
  }
  const length = request.headers.get("content-length");
  if (length && (!/^\d+$/.test(length) || Number(length) > maxBytes)) throw new AuthRequestError(413, "BODY_TOO_LARGE");
  if (!request.body) throw new AuthRequestError(400, "INVALID_JSON");
  const reader = request.body.getReader();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let complete = false;
  try {
    const text = await Promise.race([
      (async () => {
        let size = 0;
        let text = "";
        const decoder = new TextDecoder("utf-8", { fatal: true });
        for (;;) {
          const { done, value } = await reader.read();
          if (done) { complete = true; return text + decoder.decode(); }
          size += value.byteLength;
          if (size > maxBytes) throw new AuthRequestError(413, "BODY_TOO_LARGE");
          text += decoder.decode(value, { stream: true });
        }
      })(),
      new Promise<never>((_resolve, reject) => { timer = setTimeout(() => reject(new AuthRequestError(408, "BODY_TIMEOUT")), deadlineMs); }),
    ]);
    return JSON.parse(text) as unknown;
  } catch (error) {
    if (error instanceof AuthRequestError) throw error;
    throw new AuthRequestError(400, "INVALID_JSON");
  } finally {
    if (timer) clearTimeout(timer);
    if (!complete) await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

// The inbox shares the fixed quarter-hour windows used by consume() in PostgreSQL.
export function inboxRetryAfter() {
  return String(900 - Math.floor(Date.now() / 1000) % 900);
}

export class AuthRateLimiter {
  private readonly db: PostgresQueries;
  private readonly secret: string;
  constructor(db: PostgresQueries, secret: string) {
    if (typeof window !== "undefined" || !/^[a-zA-Z0-9_-]{32,128}$/.test(secret)) throw new Error("Invalid rate limiter configuration");
    this.db = db; this.secret = secret;
  }

  private async consume(key: string, limit: number): Promise<boolean> {
    const digest = createHmac("sha256", this.secret).update(key).digest("hex");
    const { rows: [row] } = await this.db.query<{ allowed: boolean }>(`
      insert into app.auth_rate_limits (key_hash, window_start, attempts)
      values ($1, to_timestamp(floor(extract(epoch from clock_timestamp())/900)*900), 1)
      on conflict (key_hash, window_start) do update set attempts=least(app.auth_rate_limits.attempts+1, $2+1)
      where app.auth_rate_limits.attempts <= $2
      returning attempts <= $2 as allowed
    `, [digest, limit]);
    return row?.allowed === true;
  }

  /** Conservative shared local limit: 60 overall + 5 per email per fixed 15-minute window. */
  async allow(email?: string): Promise<boolean> {
    if (email !== undefined && (typeof email !== "string" || email.length > 254)) throw new Error("Invalid rate limit key");
    if (!await this.consume("auth:all", 60)) return false;
    return email === undefined || await this.consume(`auth:email:${email.trim().toLowerCase()}`, 5);
  }

  /** Separate shared production budgets. IP is canonicalized by the trusted-ingress boundary, not XFF/CF headers. */
  async allowProduction(scope: "credential" | "session", ip: string, email?: string, sessionOperation?: "payment-status"): Promise<boolean> {
    if (!["credential", "session"].includes(scope) || !isIP(ip) ||
        (email !== undefined && (typeof email !== "string" || email.length > 254))) throw new Error("Invalid production rate limit key");
    // A status page can poll many times for one payment. All checkout types
    // share one bounded allowance for reads, independent from account actions.
    if (sessionOperation !== undefined) {
      if (scope !== "session" || sessionOperation !== "payment-status" || email !== undefined) throw new Error("Invalid production rate limit key");
      return await this.consume(`production:payment-status:ip:${ip}`, 300) && await this.consume("production:payment-status:all", 2000);
    }
    // A request already denied by a narrower cap must not spend shared capacity.
    if (!await this.consume(`production:${scope}:ip:${ip}`, scope === "session" ? 300 : 20)) return false;
    if (email !== undefined && !await this.consume(`production:credential:email:${email}`, 5)) return false;
    return this.consume(`production:${scope}:all`, scope === "session" ? 2000 : 600);
  }

  /** Independent Telegram budget: verification cannot exhaust login/recovery attempts. */
  async allowPhoneVerification(ip: string): Promise<boolean> {
    if (!isIP(ip)) throw new Error('Invalid phone rate key');
    return await this.consume(`production:phone:ip:${ip}`,10) && await this.consume('production:phone:all',100);
  }

  /** Background display checks never spend the ordinary account session budget. */
  async allowInboxRefresh(ip: string): Promise<boolean> {
    if (!isIP(ip)) throw new Error("Invalid inbox rate key");
    // A visible responses tab uses ~145 reads per 15 min (20s wait + 9s fallback).
    // Reserve room for 100 active tabs without consuming sign-in or write quotas.
    if (!await this.consume('production:inbox:ip:'+ip,300)) return false;
    // Migration 0010 caps a row at 2001 including the denial sentinel.
    // Spread contention, then try the remaining slots before denying the shared 20k budget.
    const start = randomInt(10);
    for (let offset = 0; offset < 10; offset++) {
      const slot = (start + offset) % 10;
      const key = slot === 0 ? 'production:inbox:all' : 'production:inbox:all:' + slot;
      if (await this.consume(key, 2000)) return true;
    }
    return false;
  }

  async allowPushSubscription(ip: string): Promise<boolean> {
    if (!isIP(ip)) throw new Error("Invalid push rate key");
    return await this.consume('production:push:ip:'+ip,300) && await this.consume('production:push:all',2000);
  }

  /** Rate-limit the source before either verifying CAPTCHA or using a remembered proof. */
  async allowProductionAttempt(action: CredentialAction, ip: string): Promise<boolean> {
    if (!credentialActions.includes(action) || !isIP(ip)) throw new Error("Invalid production rate limit key");
    return this.consume(`production:credential:${action}:ip:${ip}`, 20);
  }

  async allowProductionCaptchaCheck(): Promise<boolean> {
    return this.consume("production:captcha:all", 600);
  }

  /** Credential actions have separate email budgets. */
  async allowProductionEmail(action: CredentialAction, email: string): Promise<boolean> {
    if (!credentialActions.includes(action) || typeof email !== "string" || !email || email.length > 254) {
      throw new Error("Invalid production rate limit key");
    }
    return this.consume(`production:credential:${action}:email:${email}`, 5);
  }

  /** A denied email must leave the shared budget available to other accounts. */
  async allowProductionVerifiedCredential(action: CredentialAction, email?: string): Promise<boolean> {
    if (email !== undefined && !await this.allowProductionEmail(action, email)) return false;
    return this.consume(action === "login" ? "production:credential:login:all" : "production:credential:all", 600);
  }

  async allowListingView(ip: string): Promise<boolean> {
    if (!isIP(ip)) throw new Error("Invalid listing view rate limit key");
    return await this.consume(`listing-view:ip:${ip}`, 300) && await this.consume("listing-view:all", 2000);
  }

  async prune(): Promise<number> {
    const result = await this.db.query(`with candidates as (
      select key_hash, window_start from app.auth_rate_limits where window_start < clock_timestamp()-interval '24 hours'
      order by window_start, key_hash limit 1000 for update skip locked
    ) delete from app.auth_rate_limits r using candidates c where r.key_hash=c.key_hash and r.window_start=c.window_start`);
    return result.rowCount ?? 0;
  }
}
