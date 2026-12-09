import { afterEach, beforeAll, describe, expect, test } from "vitest";

import { TRIAL_MS, type PassView } from "../src/pass/rules";

import { signJws, TEST_ROOTS } from "./appstore-fixtures";
import { BASE, bundle, call, mint, newPerson, profile, worker, type Device, type Sent } from "./play-helpers";

import type { Miniflare } from "miniflare";

const APP_15 = { "X-Pounce-App": "platform=ios; version=1.5; build=202612090001; protocol=1" };
const APP_14 = { "X-Pounce-App": "platform=ios; version=1.4; build=202612010027; protocol=1" };

let script = "";
let sent: Sent[] = [];
const open: Miniflare[] = [];

beforeAll(async () => {
  script = await bundle("./pass-entry.ts");
});

afterEach(async () => {
  await Promise.all(open.splice(0).map((mf) => mf.dispose()));
  sent = [];
});

async function start(options: { pass?: boolean; passCutoffAt?: string; passCutoffBuild?: string; siwaWebClientId?: string; daily?: boolean } = {}) {
  const mf = await worker(script, {
    links: true,
    sent,
    pass: options.pass ?? true,
    passCutoffAt: options.passCutoffAt,
    passCutoffBuild: options.passCutoffBuild,
    siwaWebClientId: options.siwaWebClientId,
    daily: options.daily ? true : undefined,
    tv: true,
  });
  open.push(mf);
  return mf;
}

const hook = (mf: Miniflare, path: string, init?: RequestInit) => mf.dispatchFetch(`${BASE}${path}`, init as never) as unknown as Promise<Response>;
const json = async <T>(res: Response | Promise<Response>): Promise<T> => (await (await res).json()) as T;

async function syncTest(mf: Miniflare, d: Device, body: unknown, now = Date.now()) {
  return hook(mf, "/__test/pass-sync", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ deviceId: d.deviceId, body, roots: TEST_ROOTS, now }),
  });
}

describe("Pounce Pass server flow", () => {
  test("serves /terms HTML page", async () => {
    const mf = await start();
    const res = await hook(mf, "/terms");
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("Pounce Terms of Use");
    expect(html).toContain("Pounce Pass");
  });

  test("starts 14-day trial on first room creation, gates after expiry, and shields <1.5 apps", async () => {
    const mf = await start({ daily: true });
    const d = await mint(mf);
    const me = newPerson("Ada", 0);
    await profile(mf, d, [me]);

    // Fresh device is not_started.
    const initial = await json<PassView>(call(mf, d, "GET", "/v1/pass", undefined, APP_15));
    expect(initial.enabled).toBe(true);
    expect(initial.status).toBe("not_started");

    // Playing free Sniff does NOT start the 14-day trial.
    const sniff = await call(mf, d, "POST", `/v1/daily/sniff/start?person=${me.id}`, undefined, APP_15);
    expect(sniff.status).toBe(200);
    const afterSniff = await json<PassView>(call(mf, d, "GET", "/v1/pass", undefined, APP_15));
    expect(afterSniff.status).toBe("not_started");

    // Creating a table starts the 14-day trial and succeeds.
    const created = await call(mf, d, "POST", "/v1/rooms", { game: "cat-tower" }, APP_15);
    expect(created.status).toBe(201);
    const inTrial = await json<PassView>(call(mf, d, "GET", "/v1/pass", undefined, APP_15));
    expect(inTrial.status).toBe("trial");
    expect(inTrial.trialStartedAt).not.toBeNull();

    // Move trial start 15 days into the past -> expired.
    const expiredAt = Date.now() - TRIAL_MS - 86_400_000;
    await hook(mf, `/__test/set-trial?device=${d.deviceId}&at=${expiredAt}`);
    const expired = await json<PassView>(call(mf, d, "GET", "/v1/pass", undefined, APP_15));
    expect(expired.status).toBe("expired");

    // 1.5 client is gated with 402 on new room, new-game pounce, and gated daily games.
    const blockedRoom = await call(mf, d, "POST", "/v1/rooms", { game: "cat-tower" }, APP_15);
    expect(blockedRoom.status).toBe(402);
    expect((await json<{ error: string }>(blockedRoom)).error).toBe("pass_required");

    const blockedPounce = await call(mf, d, "POST", `/v1/pounces?person=${me.id}`, { target: "new" }, APP_15);
    expect(blockedPounce.status).toBe(402);

    const blockedNine = await call(mf, d, "POST", `/v1/daily/nine-lives/start?person=${me.id}`, undefined, APP_15);
    expect(blockedNine.status).toBe(402);

    // Sniff stays free forever even when expired; board returns locked: true.
    const freeSniff = await call(mf, d, "POST", `/v1/daily/sniff/start?person=${me.id}`, undefined, APP_15);
    expect(freeSniff.status).toBe(200);
    const lockedBoard = await json<{ locked?: boolean }>(call(mf, d, "GET", `/v1/daily/board?person=${me.id}`, undefined, APP_15));
    expect(lockedBoard.locked).toBe(true);

    // 1.4 client is shielded and never receives 402.
    const oldAppRoom = await call(mf, d, "POST", "/v1/rooms", { game: "cat-tower" }, APP_14);
    expect(oldAppRoom.status).toBe(201);
  });

  test("grandfathers Production pre-cutoff AppTransaction, never Sandbox, and handles ASSN v2 REFUND", async () => {
    const cutoff = Date.now() - 86_400_000;
    const mf = await start({ passCutoffAt: new Date(cutoff).toISOString(), passCutoffBuild: "202612090001" });
    const d1 = await mint(mf);
    const d2 = await mint(mf);
    const now = Date.now();

    // Sandbox AppTransaction with old version must NOT grandfather.
    const sandboxApp = await signJws({
      bundleId: "com.conleychaos.play",
      appTransactionId: "sb-app-1",
      originalPurchaseDate: Date.UTC(2026, 10, 1),
      originalAppVersion: "1.0",
      receiptType: "Sandbox",
    });
    const rSandbox = await json<PassView>(syncTest(mf, d1, { appTransaction: sandboxApp }, now));
    expect(rSandbox.grandfathered).toBe(false);

    // Production pre-cutoff AppTransaction DOES grandfather.
    const prodApp = await signJws({
      bundleId: "com.conleychaos.play",
      appTransactionId: "prod-app-1",
      originalPurchaseDate: Date.UTC(2026, 10, 20),
      originalAppVersion: "202611200001",
      receiptType: "Production",
    });
    const rProd = await json<PassView>(syncTest(mf, d1, { appTransaction: prodApp }, now));
    expect(rProd.grandfathered).toBe(true);
    expect(rProd.status).toBe("grandfathered");

    // Syncing a valid Yearly transaction unlocks d2, then ASSN v2 REFUND revokes it.
    const txJws = await signJws({
      bundleId: "com.conleychaos.play",
      productId: "com.conleychaos.play.pass.yearly",
      originalTransactionId: "orig-sub-9",
      transactionId: "tx-sub-9",
      purchaseDate: now - 1000,
      expiresDate: now + 365 * 86_400_000,
      environment: "Production",
      inAppOwnershipType: "PURCHASED",
    });
    const synced = await json<PassView>(syncTest(mf, d2, { transactions: [txJws] }, now));
    expect(synced.status).toBe("active");
    expect(synced.plan).toBe("yearly");

    // Expire d2's trial in the background so revoking falls back to expired.
    await hook(mf, `/__test/set-trial?device=${d2.deviceId}&at=${now - TRIAL_MS - 1000}`);

    const refundTx = await signJws({
      bundleId: "com.conleychaos.play",
      productId: "com.conleychaos.play.pass.yearly",
      originalTransactionId: "orig-sub-9",
      transactionId: "tx-sub-9",
      purchaseDate: now - 1000,
      expiresDate: now + 365 * 86_400_000,
      revocationDate: now,
      environment: "Production",
      inAppOwnershipType: "PURCHASED",
    });
    const refundBody = {
      signedPayload: await signJws({
        notificationType: "REFUND",
        version: "2.0",
        data: { bundleId: "com.conleychaos.play", environment: "Production", signedTransactionInfo: refundTx },
      }),
    };
    const hookRes = await hook(mf, "/__test/appstore", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ roots: TEST_ROOTS, body: refundBody, now: now + 500 }),
    });
    expect(hookRes.status).toBe(200);

    const afterRefund = await json<PassView>(call(mf, d2, "GET", "/v1/pass", undefined, APP_15));
    expect(afterRefund.status).toBe("expired");
  });

  test("Web Sign in with Apple start -> callback -> finish handoff rejects bad CSRF state", async () => {
    const mf = await start({ siwaWebClientId: "com.conleychaos.play.web" });
    const startRes = await hook(mf, "/v1/auth/apple/web/start?return=/play/", { redirect: "manual" });
    expect(startRes.status).toBe(302);
    const cookie = startRes.headers.get("set-cookie")?.split(";")[0] ?? "";
    expect(cookie).toContain("pounce_siwa=");

    // Wrong state redirects with #siwa_error=bad_state and clears cookie.
    const badCb = await hook(mf, "/v1/auth/apple/web/callback", {
      method: "POST",
      redirect: "manual",
      headers: { "content-type": "application/x-www-form-urlencoded", cookie },
      body: new URLSearchParams({ state: "wrong-state", id_token: "abc" }).toString(),
    });
    expect(badCb.status).toBe(303);
    expect(badCb.headers.get("location")).toContain("#siwa_error=bad_state");
  });
});
