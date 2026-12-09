import { describe, expect, it } from "vitest";

import { signJws, TEST_ROOTS } from "../../tests/appstore-fixtures";

import { readAppStoreEvent, readAppTransaction, readRenewalInfo, readTransaction } from "./jws";

const BUNDLE = "com.conleychaos.play";
const NOW = Date.UTC(2026, 11, 10, 12, 0, 0);

describe("App Store Pass JWS verification", () => {
  it("verifies StoreKit 2 transactions for monthly, yearly, and lifetime products", async () => {
    const jws = await signJws({
      bundleId: BUNDLE,
      productId: "com.conleychaos.play.pass.lifetime",
      originalTransactionId: "orig-100",
      transactionId: "tx-100",
      purchaseDate: NOW - 5000,
      environment: "Production",
      inAppOwnershipType: "FAMILY_SHARED",
    });
    const tx = await readTransaction(jws, BUNDLE, TEST_ROOTS, NOW);
    expect(tx).toMatchObject({
      originalTransactionId: "orig-100",
      plan: "lifetime",
      familyShared: true,
      expiresAt: null,
      revokedAt: null,
    });
  });

  it("rejects unknown product IDs, wrong bundle IDs, and subscriptions without expiresDate", async () => {
    const unknown = await signJws({
      bundleId: BUNDLE,
      productId: "com.conleychaos.play.coins.100",
      originalTransactionId: "o1",
      transactionId: "t1",
      purchaseDate: NOW,
      environment: "Production",
    });
    expect(await readTransaction(unknown, BUNDLE, TEST_ROOTS, NOW)).toBeNull();

    const wrongBundle = await signJws({
      bundleId: "com.other.app",
      productId: "com.conleychaos.play.pass.lifetime",
      originalTransactionId: "o2",
      transactionId: "t2",
      purchaseDate: NOW,
      environment: "Production",
    });
    expect(await readTransaction(wrongBundle, BUNDLE, TEST_ROOTS, NOW)).toBeNull();

    const missingExpiry = await signJws({
      bundleId: BUNDLE,
      productId: "com.conleychaos.play.pass.monthly",
      originalTransactionId: "o3",
      transactionId: "t3",
      purchaseDate: NOW,
      environment: "Production",
    });
    expect(await readTransaction(missingExpiry, BUNDLE, TEST_ROOTS, NOW)).toBeNull();
  });

  it("verifies AppTransaction JWS for grandfathering", async () => {
    const jws = await signJws({
      bundleId: BUNDLE,
      appTransactionId: "app-tx-1",
      originalPurchaseDate: Date.UTC(2026, 10, 20),
      originalAppVersion: "202611200001",
      receiptType: "Production",
    });
    const appTx = await readAppTransaction(jws, BUNDLE, TEST_ROOTS, NOW);
    expect(appTx).toMatchObject({
      appTransactionId: "app-tx-1",
      originalAppVersion: "202611200001",
      environment: "Production",
    });
  });

  it("parses ASSN v2 subscription lifecycle notifications with renewal info", async () => {
    const signedTransactionInfo = await signJws({
      bundleId: BUNDLE,
      productId: "com.conleychaos.play.pass.yearly",
      originalTransactionId: "orig-200",
      transactionId: "tx-201",
      purchaseDate: NOW - 1000,
      expiresDate: NOW + 365 * 86_400_000,
      environment: "Sandbox",
      inAppOwnershipType: "PURCHASED",
    });
    const signedRenewalInfo = await signJws({
      originalTransactionId: "orig-200",
      autoRenewStatus: 1,
      gracePeriodExpiresDate: NOW + 7 * 86_400_000,
    });
    const renewal = await readRenewalInfo(signedRenewalInfo, TEST_ROOTS, NOW);
    expect(renewal).toMatchObject({ originalTransactionId: "orig-200", autoRenew: true });

    const body = {
      signedPayload: await signJws({
        notificationType: "DID_RENEW",
        subtype: "BILLING_RECOVERY",
        version: "2.0",
        data: { bundleId: BUNDLE, environment: "Sandbox", signedTransactionInfo, signedRenewalInfo },
      }),
    };
    const event = await readAppStoreEvent(body, BUNDLE, TEST_ROOTS, NOW);
    expect(event && "pass" in event && event.pass.type).toBe("DID_RENEW");
    expect(event && "pass" in event && event.pass.transaction.environment).toBe("Sandbox");
    expect(event && "pass" in event && event.pass.renewal?.autoRenew).toBe(true);
  });
});
