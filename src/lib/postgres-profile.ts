import { createHash } from "node:crypto";
import { createDefaultCabinetProfile, type CabinetProfile } from "./cabinet-profile";
import { withAppSessionTransaction } from "./app-session-transaction";
import type { PostgresDatabase, PostgresQueries } from "./postgres";
import {normalizeProfileName,validPlainText,validWebUrl,validInn,validRegistrationNumber,validPublicationLabel,validOrganizationName,organizationIdentifiersMatch,validPersonName,validPhone,validEmail} from './cabinet-field-validation.ts';
import {normalizeProfilePhone} from './phone-verification-contract.ts';

export class ProfileInputError extends Error {
  constructor() { super("Invalid profile input"); this.name = "ProfileInputError"; }
}
export class ProfileOwnerChangedError extends Error {
  constructor() { super("Profile owner changed"); this.name = "ProfileOwnerChangedError"; }
}
export class ProfileConflictError extends Error {
  constructor() { super("Profile content changed"); this.name = "ProfileConflictError"; }
}
export type StoredCabinetProfile = Omit<CabinetProfile, "email" | "phoneVerified" | "verifiedPhone">;
const textLimits = { phone: 40, city: 80, organizationName: 120, organizationInn: 12,
  organizationOgrn: 15, organizationAddress: 160, organizationWebsite: 500, organizationDescription: 500, organizationContactPerson: 80, organizationPhone: 40, organizationEmail: 254 } as const;
const ranges = { avatarZoom: [1, 5], avatarPositionX: [0, 100], avatarPositionY: [0, 100] } as const;
const booleans = ["notifyBookings", "notifyMessages", "notifyPayments", "notifyPublicationStatus", "notifySystem",
  "emailNotifications", "pushNotifications"] as const;

/** Full replacement with defaults for omitted settings. Identity/verification claims are never persisted. */
export function parseProductionProfile(value: unknown): StoredCabinetProfile {
  if (!value || typeof value !== "object" || Array.isArray(value)||![Object.prototype,null].includes(Object.getPrototypeOf(value))) throw new ProfileInputError();
  const input = value as Record<string, unknown>;
  const allowed = new Set(["name", ...Object.keys(textLimits), ...Object.keys(ranges), ...booleans,
    "avatarDataUrl", "email", "phoneVerified", "verifiedPhone"]);
  if (Reflect.ownKeys(input).some(key => typeof key!=='string'||!allowed.has(key))) throw new ProfileInputError();
  const defaults = createDefaultCabinetProfile({ name: "Пользователь", email: "" });
  const result = Object.fromEntries(Object.entries(defaults).filter(([key]) => !["email", "phoneVerified", "verifiedPhone"].includes(key))) as StoredCabinetProfile;
  if (Object.hasOwn(input, "name")) {
    const name = normalizeProfileName(input.name);
    if (name === null) throw new ProfileInputError();
    result.name = name;
  }
  for (const [key, limit] of Object.entries(textLimits)) {
    const field = key as keyof typeof textLimits;
    if (!Object.hasOwn(input, key)) continue;
    const text = input[key];
    const controls = field === "organizationDescription" ? /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/ : /[\u0000-\u001f\u007f]/;
    if (typeof text !== "string" || !validPlainText(text,field==='organizationDescription') || controls.test(text) || text.length > limit) throw new ProfileInputError();
    result[field] = text.trim();
  }
  if ((result.organizationContactPerson && !validPersonName(result.organizationContactPerson)) ||
      !validPhone(result.organizationPhone) || !validEmail(result.organizationEmail)) throw new ProfileInputError();
  if (!validPublicationLabel('address', result.organizationAddress)) throw new ProfileInputError();
  if((result.phone&&!normalizeProfilePhone(result.phone))||!validWebUrl(result.organizationWebsite))throw new ProfileInputError();
  for (const field of booleans) {
    if (!Object.hasOwn(input, field)) continue;
    if (typeof input[field] !== "boolean") throw new ProfileInputError();
    result[field] = input[field];
  }
  for (const field of Object.keys(ranges) as (keyof typeof ranges)[]) {
    if (!Object.hasOwn(input, field)) continue;
    const number = input[field], [min, max] = ranges[field];
    if (typeof number !== "number" || !Number.isFinite(number) || number < min || number > max) throw new ProfileInputError();
    result[field] = number;
  }
  for (const [value, sizes] of [[result.organizationInn, [10, 12]], [result.organizationOgrn, [13, 15]]] as const) {
    if (value && (!/^\d+$/.test(value) || !sizes.some(size => size === value.length))) throw new ProfileInputError();
  }
  if (Object.hasOwn(input, "avatarDataUrl")) {
    const avatar = input.avatarDataUrl;
    if (typeof avatar !== "string" || avatar.length > 409623) throw new ProfileInputError();
    if (avatar) {
      const match = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(avatar);
      if (!match) throw new ProfileInputError();
      const bytes = Buffer.from(match[2], "base64");
      const signature = match[1] === "png" ? bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))
        : match[1] === "jpeg" ? bytes.subarray(0,3).equals(Buffer.from([255,216,255]))
        : bytes.subarray(0,4).toString("ascii") === "RIFF" && bytes.subarray(8,12).toString("ascii") === "WEBP";
      if (!signature || bytes.length > 300*1024 || bytes.toString("base64") !== match[2]) throw new ProfileInputError();
    }
    result.avatarDataUrl = avatar;
  }
  return result;
}

async function profileEmail(tx: PostgresQueries, userId: string): Promise<string> {
  const row = (await tx.query<{ email: string }>("select email from app.users where id=$1", [userId])).rows[0];
  if (!row) throw new Error("Profile identity unavailable");
  return row.email;
}
function profileRevision(profile: StoredCabinetProfile): string {
  const entries = Object.entries(profile).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
  return createHash("sha256").update(JSON.stringify(Object.fromEntries(entries))).digest("hex");
}

export class PostgresProfileStore {
  constructor(private readonly db: Pick<PostgresDatabase, "transaction">, private readonly options: {phoneVerification?:boolean; normalizeAvatar?:(dataUrl:string)=>Promise<string>} = {}) {
    if (typeof window !== "undefined") throw new Error("Profile storage is server-only");
  }
  private async phoneView(tx: PostgresQueries, owner: string, profile: StoredCabinetProfile, email: string): Promise<CabinetProfile> {
    const visible = {
      ...createDefaultCabinetProfile({ name: "Пользователь", email }),
      ...profile, email, phoneVerified: false, verifiedPhone: "",
    };
    if (!this.options.phoneVerification) return visible;
    await tx.query("select set_config('app.phone_user_id',$1,true)",[owner]);
    const binding=(await tx.query<{phone:string}>('select phone from app.telegram_phone_bindings where user_id=$1',[owner])).rows[0];
    const verified=Boolean(binding&&binding.phone===normalizeProfilePhone(visible.phone));
    return { ...visible, phoneVerified: verified, verifiedPhone: verified ? visible.phone : "" };
  }
  async read(token: string, expectedOwnerId: string): Promise<{ exists: boolean; profile: CabinetProfile; revision: string | null }> {
    return withAppSessionTransaction(this.db, token, async (tx, user) => {
      if (user.id !== expectedOwnerId) throw new ProfileOwnerChangedError();
      const email = await profileEmail(tx, user.id);
      const row = (await tx.query<{ profile: StoredCabinetProfile }>("select profile from app.cabinet_profiles where user_id=$1", [user.id])).rows[0];
      return { exists: Boolean(row), revision: row ? profileRevision(row.profile) : null, profile: row ? await this.phoneView(tx,user.id,row.profile,email)
        : createDefaultCabinetProfile({ name: "Пользователь", email }) };
    });
  }
  async write(token: string, expectedOwnerId: string, profile: StoredCabinetProfile, expectedRevision: string | null): Promise<{ profile: CabinetProfile; revision: string }> {
    if (this.options.normalizeAvatar) {
      // Snapshot untrusted fields before any await. Native decode runs outside a
      // transaction, after admission; the final transaction repeats auth + CAS.
      profile = parseProductionProfile(profile);
      if (expectedRevision !== null && (typeof expectedRevision !== "string" || !/^[a-f0-9]{64}$/.test(expectedRevision))) throw new ProfileInputError();
      const before = await this.read(token, expectedOwnerId);
      if (before.revision !== expectedRevision) throw new ProfileConflictError();
      if (profile.avatarDataUrl && profile.avatarDataUrl !== before.profile.avatarDataUrl) {
        profile = parseProductionProfile({ ...profile, avatarDataUrl: await this.options.normalizeAvatar(profile.avatarDataUrl) });
      }
    }
    return withAppSessionTransaction(this.db, token, async (tx, user) => {
      if (user.id !== expectedOwnerId) throw new ProfileOwnerChangedError();
      if (expectedRevision !== null && (typeof expectedRevision !== "string" || !/^[a-f0-9]{64}$/.test(expectedRevision))) throw new ProfileInputError();
      const email = await profileEmail(tx, user.id);
      const current = (await tx.query<{ profile: StoredCabinetProfile }>("select profile from app.cabinet_profiles where user_id=$1 for update", [user.id])).rows[0];
      if ((current ? profileRevision(current.profile) : null) !== expectedRevision) throw new ProfileConflictError();
      const { organizationInn, organizationOgrn } = profile;
      const oldProfile = current?.profile;
      if (profile.organizationName && profile.organizationName !== oldProfile?.organizationName && !validOrganizationName(profile.organizationName)) {
        throw new ProfileInputError();
      }
      if ((organizationInn !== (oldProfile?.organizationInn ?? "") || organizationOgrn !== (oldProfile?.organizationOgrn ?? "")) &&
          !organizationIdentifiersMatch(organizationInn, organizationOgrn)) throw new ProfileInputError();
      // Legacy numbers can survive an unrelated edit while corrected numbers must be valid.
      if ((organizationInn && organizationInn !== current?.profile.organizationInn && !validInn(organizationInn)) ||
          (organizationOgrn && organizationOgrn !== current?.profile.organizationOgrn && !validRegistrationNumber(organizationOgrn))) throw new ProfileInputError();
      const saved = await tx.query(current
        ? "update app.cabinet_profiles set profile=$2::jsonb,updated_at=clock_timestamp() where user_id=$1 returning user_id"
        : "insert into app.cabinet_profiles(user_id,profile) values($1,$2::jsonb) on conflict(user_id) do nothing returning user_id",
      [user.id, JSON.stringify(profile)]);
      if (saved.rowCount !== 1) throw new ProfileConflictError();
      return { profile: await this.phoneView(tx,user.id,profile,email), revision: profileRevision(profile) };
    });
  }
}
