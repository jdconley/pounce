import { describe, expect, it } from "vitest";

import {
  canUnlockTableForOthers,
  emptyPass,
  entitlementFromTransaction,
  isBuildBefore,
  isClientShielded,
  mergePass,
  resolvePass,
  TRIAL_MS,
  type Entitlement,
} from "./rules";

const NOW = Date.UTC(2026, 11, 10, 12, 0, 0);

const sub = (over: Partial<Entitlement> = {}): Entitlement => ({
  originalTransactionId: "tx-1",
  productId: "com.conleychaos.play.pass.yearly",
  plan: "yearly",
  environment: "Production",
  familyShared: false,
  purchasedAt: NOW - 10_000,
  expiresAt: NOW + 86_400_000,
  graceUntil: null,
  revokedAt: null,
  autoRenew: true,
  updatedAt: NOW,
  ...over,
});

describe("resolvePass", () => {
  it("reports enabled=false and active when PASS is off", () => {
    const view = resolvePass(emptyPass(), NOW, false);
    expect(view.enabled).toBe(false);
    expect(view.status).toBe("active");
  });

  it("moves through not_started -> trial -> expired across the 14-day window", () => {
    expect(resolvePass(emptyPass(), NOW, true).status).toBe("not_started");
    const trial = resolvePass({ ...emptyPass(), trialStartedAt: NOW }, NOW + TRIAL_MS - 1, true);
    expect(trial.status).toBe("trial");
    expect(trial.trialEndsAt).toBe(NOW + TRIAL_MS);
    const expired = resolvePass({ ...emptyPass(), trialStartedAt: NOW }, NOW + TRIAL_MS, true);
    expect(expired.status).toBe("expired");
  });

  it("respects precedence: grandfathered > active > grace > trial > expired", () => {
    expect(resolvePass({ grandfathered: true, trialStartedAt: NOW - TRIAL_MS * 2, entitlement: null }, NOW, true).status).toBe("grandfathered");
    expect(resolvePass({ grandfathered: false, trialStartedAt: NOW - TRIAL_MS * 2, entitlement: sub() }, NOW, true).status).toBe("active");
    const grace = sub({ expiresAt: NOW - 1000, graceUntil: NOW + 60_000 });
    expect(resolvePass({ grandfathered: false, trialStartedAt: NOW - TRIAL_MS * 2, entitlement: grace }, NOW, true).status).toBe("grace");
    const revoked = sub({ revokedAt: NOW - 100 });
    expect(resolvePass({ grandfathered: false, trialStartedAt: NOW - TRIAL_MS * 2, entitlement: revoked }, NOW, true).status).toBe("expired");
  });

  it("never lets a guest's not_started or expired state unlock a TV table for others", () => {
    expect(canUnlockTableForOthers("grandfathered")).toBe(true);
    expect(canUnlockTableForOthers("active")).toBe(true);
    expect(canUnlockTableForOthers("grace")).toBe(true);
    expect(canUnlockTableForOthers("trial")).toBe(true);
    expect(canUnlockTableForOthers("not_started")).toBe(false);
    expect(canUnlockTableForOthers("expired")).toBe(false);
  });
});

describe("mergePass", () => {
  it("keeps earliest trialStartedAt, ORs grandfathered, and picks strongest entitlement", () => {
    const a = { grandfathered: false, trialStartedAt: NOW - 5000, entitlement: sub({ plan: "monthly", productId: "com.conleychaos.play.pass.monthly" }) };
    const b = {
      grandfathered: false,
      trialStartedAt: NOW - 10_000,
      entitlement: sub({ originalTransactionId: "tx-life", plan: "lifetime", productId: "com.conleychaos.play.pass.lifetime", expiresAt: null }),
    };
    const merged = mergePass(a, b, NOW);
    expect(merged.trialStartedAt).toBe(NOW - 10_000);
    expect(merged.entitlement?.plan).toBe("lifetime");
  });
});

describe("isClientShielded and isBuildBefore", () => {
  it("shields pre-1.5 native apps and 1.0 (missing header), but never 1.5+ or web", () => {
    expect(isClientShielded(null)).toBe(true);
    expect(isClientShielded("platform=ios; version=1.4; build=202612010027; protocol=1")).toBe(true);
    expect(isClientShielded("platform=tvos; version=1.4.1; protocol=1")).toBe(true);
    expect(isClientShielded("platform=ios; version=1.5; build=202612090001; protocol=1")).toBe(false);
    expect(isClientShielded("platform=web; version=2026.1208; protocol=1")).toBe(false);
  });

  it("compares numeric timestamp build strings accurately", () => {
    expect(isBuildBefore("202612010027", "202612090001")).toBe(true);
    expect(isBuildBefore("202612090001", "202612090001")).toBe(false);
    expect(isBuildBefore("202612100000", "202612090001")).toBe(false);
  });

  it("builds entitlement from verified transaction and renewal info", () => {
    const ent = entitlementFromTransaction(
      {
        originalTransactionId: "orig-1",
        transactionId: "tx-2",
        productId: "com.conleychaos.play.pass.yearly",
        plan: "yearly",
        environment: "Production",
        familyShared: true,
        purchasedAt: NOW - 500,
        expiresAt: NOW + 10_000,
        revokedAt: null,
      },
      { originalTransactionId: "orig-1", autoRenew: true, graceUntil: null },
      NOW,
    );
    expect(ent.familyShared).toBe(true);
    expect(ent.autoRenew).toBe(true);
  });
});
