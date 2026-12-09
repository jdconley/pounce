/**
 * Pounce Pass access rules and entitlement state machine
 * (`docs/superpowers/specs/2026-12-07-pounce-pass-design.md` §5).
 */
import { parseApp, olderThan } from "../app/version";

import type { AppleEnvironment, PassPlan, VerifiedRenewalInfo, VerifiedTransaction } from "../apple/jws";

export type { PassPlan };

/** Full-access card-free trial duration: 14 days from first gated action (§5.2). */
export const TRIAL_MS = 14 * 24 * 60 * 60 * 1000;

/** The minimum app version that speaks Pounce Pass (`402 pass_required` / `PassSheet`, §5.4). */
export const PASS_MIN_APP = "1.5";

export type PassStatus = "grandfathered" | "active" | "grace" | "trial" | "not_started" | "expired";

export type Entitlement = {
  originalTransactionId: string;
  productId: string;
  plan: PassPlan;
  environment: AppleEnvironment;
  familyShared: boolean;
  purchasedAt: number;
  expiresAt: number | null;
  graceUntil: number | null;
  revokedAt: number | null;
  autoRenew: boolean | null;
  updatedAt: number;
};

export type StoredPass = {
  grandfathered: boolean;
  trialStartedAt: number | null;
  entitlement: Entitlement | null;
};

export type PassView = {
  enabled: boolean;
  status: PassStatus;
  plan: PassPlan | null;
  grandfathered: boolean;
  familyShared: boolean;
  trialStartedAt: number | null;
  trialEndsAt: number | null;
  expiresAt: number | null;
  autoRenew: boolean | null;
};

export const emptyPass = (): StoredPass => ({
  grandfathered: false,
  trialStartedAt: null,
  entitlement: null,
});

const PLAN_RANK: Record<PassPlan, number> = { monthly: 1, yearly: 2, lifetime: 3 };

/** True when `e` is currently active (not revoked, and either lifetime or unexpired). */
export function isEntitlementActive(e: Entitlement | null, now: number): boolean {
  if (!e || e.revokedAt !== null) return false;
  if (e.plan === "lifetime") return true;
  return e.expiresAt !== null && e.expiresAt > now;
}

/** True when `e` is in Apple's billing grace period at `now`. */
export function isEntitlementGrace(e: Entitlement | null, now: number): boolean {
  if (!e || e.revokedAt !== null || e.plan === "lifetime") return false;
  if (e.expiresAt !== null && e.expiresAt > now) return false;
  return e.graceUntil !== null && e.graceUntil > now;
}

function entitlementScore(e: Entitlement | null, now: number): number {
  if (!e) return 0;
  if (isEntitlementActive(e, now)) return 100 + PLAN_RANK[e.plan] * 10;
  if (isEntitlementGrace(e, now)) return 50 + PLAN_RANK[e.plan];
  return 1;
}

/** Picks the stronger of two entitlements (active > grace > expired; lifetime > yearly > monthly; later expiry). */
export function pickEntitlement(a: Entitlement | null, b: Entitlement | null, now: number): Entitlement | null {
  if (!a) return b;
  if (!b) return a;
  if (a.originalTransactionId === b.originalTransactionId) {
    return b.updatedAt >= a.updatedAt ? b : a;
  }
  const sa = entitlementScore(a, now);
  const sb = entitlementScore(b, now);
  if (sa !== sb) return sb > sa ? b : a;
  const ea = a.expiresAt ?? Number.MAX_SAFE_INTEGER;
  const eb = b.expiresAt ?? Number.MAX_SAFE_INTEGER;
  if (ea !== eb) return eb > ea ? b : a;
  return b.updatedAt >= a.updatedAt ? b : a;
}

/**
 * Combines two `StoredPass` records (device + signed-in account, or merged guest + account):
 * `grandfathered` ORs, strongest entitlement wins, earliest `trialStartedAt` wins (§5.1).
 */
export function mergePass(a: StoredPass | null, b: StoredPass | null, now: number): StoredPass {
  const pa = a ?? emptyPass();
  const pb = b ?? emptyPass();
  const trialStartedAt =
    pa.trialStartedAt !== null && pb.trialStartedAt !== null
      ? Math.min(pa.trialStartedAt, pb.trialStartedAt)
      : (pa.trialStartedAt ?? pb.trialStartedAt);
  return {
    grandfathered: pa.grandfathered || pb.grandfathered,
    trialStartedAt,
    entitlement: pickEntitlement(pa.entitlement, pb.entitlement, now),
  };
}

/** Resolves a stored pass record into the client-facing `PassView` at `now`. */
export function resolvePass(stored: StoredPass | null, now: number, enabled: boolean): PassView {
  const s = stored ?? emptyPass();
  const trialStartedAt = s.trialStartedAt;
  const trialEndsAt = trialStartedAt === null ? null : trialStartedAt + TRIAL_MS;

  if (!enabled) {
    return {
      enabled: false,
      status: "active",
      plan: s.entitlement?.plan ?? null,
      grandfathered: s.grandfathered,
      familyShared: s.entitlement?.familyShared ?? false,
      trialStartedAt,
      trialEndsAt,
      expiresAt: s.entitlement?.expiresAt ?? null,
      autoRenew: s.entitlement?.autoRenew ?? null,
    };
  }

  if (s.grandfathered) {
    return {
      enabled: true,
      status: "grandfathered",
      plan: "lifetime",
      grandfathered: true,
      familyShared: false,
      trialStartedAt,
      trialEndsAt,
      expiresAt: null,
      autoRenew: null,
    };
  }

  if (s.entitlement && isEntitlementActive(s.entitlement, now)) {
    return {
      enabled: true,
      status: "active",
      plan: s.entitlement.plan,
      grandfathered: false,
      familyShared: s.entitlement.familyShared,
      trialStartedAt,
      trialEndsAt,
      expiresAt: s.entitlement.expiresAt,
      autoRenew: s.entitlement.autoRenew,
    };
  }

  if (s.entitlement && isEntitlementGrace(s.entitlement, now)) {
    return {
      enabled: true,
      status: "grace",
      plan: s.entitlement.plan,
      grandfathered: false,
      familyShared: s.entitlement.familyShared,
      trialStartedAt,
      trialEndsAt,
      expiresAt: s.entitlement.expiresAt,
      autoRenew: s.entitlement.autoRenew,
    };
  }

  if (trialStartedAt === null) {
    return {
      enabled: true,
      status: "not_started",
      plan: null,
      grandfathered: false,
      familyShared: false,
      trialStartedAt: null,
      trialEndsAt: null,
      expiresAt: null,
      autoRenew: null,
    };
  }

  if (now < (trialEndsAt as number)) {
    return {
      enabled: true,
      status: "trial",
      plan: null,
      grandfathered: false,
      familyShared: false,
      trialStartedAt,
      trialEndsAt,
      expiresAt: null,
      autoRenew: null,
    };
  }

  return {
    enabled: true,
    status: "expired",
    plan: null,
    grandfathered: false,
    familyShared: false,
    trialStartedAt,
    trialEndsAt,
    expiresAt: null,
    autoRenew: null,
  };
}

/** True if this status already unlocks a table for other seated players (NEVER `not_started` or `expired`, §5.3). */
export function canUnlockTableForOthers(status: PassStatus): boolean {
  return status === "grandfathered" || status === "active" || status === "grace" || status === "trial";
}

/** Builds an `Entitlement` from a verified StoreKit transaction + optional renewal info. */
export function entitlementFromTransaction(
  tx: VerifiedTransaction,
  renewal: VerifiedRenewalInfo | null,
  now: number,
  previous?: Entitlement | null,
): Entitlement {
  const autoRenew = tx.plan === "lifetime" ? null : renewal ? renewal.autoRenew : previous?.autoRenew ?? null;
  const graceUntil = tx.plan === "lifetime" ? null : renewal ? renewal.graceUntil : previous?.graceUntil ?? null;
  return {
    originalTransactionId: tx.originalTransactionId,
    productId: tx.productId,
    plan: tx.plan,
    environment: tx.environment,
    familyShared: tx.familyShared,
    purchasedAt: tx.purchasedAt,
    expiresAt: tx.expiresAt,
    graceUntil,
    revokedAt: tx.revokedAt,
    autoRenew,
    updatedAt: now,
  };
}

/**
 * Shield for shipped pre-1.5 native apps (§5.4): never return `402 pass_required` to an iOS or
 * tvOS app older than 1.5, because those versions have no `PassSheet` or `402` handling.
 * Web browsers (`platform=web`) are NOT shielded — they ship with the server.
 */
export function isClientShielded(appHeader: string | null | undefined): boolean {
  const parsed = parseApp(appHeader ?? null);
  if (!parsed) return true; // Version 1.0 sends no X-Pounce-App header.
  if (parsed.platform === "web") return false;
  return olderThan(parsed.version, PASS_MIN_APP);
}

/**
 * Compares two `CFBundleVersion` strings (numeric timestamp builds like `202612010027` or dotted
 * versions like `1.4`). Returns true when `version` is strictly older than `cutoff`.
 */
export function isBuildBefore(version: string, cutoff: string): boolean {
  if (!version || !cutoff) return false;
  if (/^\d+$/.test(version) && /^\d+$/.test(cutoff)) {
    return BigInt(version) < BigInt(cutoff);
  }
  return olderThan(version, cutoff);
}

/** Daily Dish games that stay free forever even when `expired` (§5.3). */
export const FREE_DAILY_GAMES = new Set(["sniff"]);
