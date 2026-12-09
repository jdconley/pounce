/**
 * Server-side Pounce Pass orchestration: reading status, verifying StoreKit 2 JWS syncs,
 * handling App Store Server Notifications V2, enforcing hosting & Daily Dish gates, and
 * cleaning up entitlements on account deletion (`docs/superpowers/specs/2026-12-07-pounce-pass-design.md`).
 */
import { isObj, readAppTransaction, readTransaction, type PassNotification } from "../apple/jws";
import { passCutoffMs, passOn, type Env } from "../env";
import { reached } from "../funnel/funnel";
import { player } from "../players/accounts";

import {
  canUnlockTableForOthers,
  emptyPass,
  entitlementFromTransaction,
  isBuildBefore,
  isClientShielded,
  isEntitlementActive,
  isEntitlementGrace,
  mergePass,
  pickEntitlement,
  resolvePass,
  TRIAL_MS,
  type Entitlement,
  type PassView,
  type StoredPass,
} from "./rules";

import type { PassOwner } from "./pass-tx";

export type Later = (work: Promise<unknown>) => void;

const MAX_SYNC_TRANSACTIONS = 10;
const SYNC_PER_HOUR = 30;
const HOUR_MS = 3_600_000;

const deviceStub = (env: Env, id: string) => env.DEVICES.get(env.DEVICES.idFromName(id));
const passTxStub = (env: Env, originalTxId: string) => env.PASS_TX?.get(env.PASS_TX.idFromName(originalTxId));
const limiter = (env: Env, key: string) => env.LIMITS.get(env.LIMITS.idFromName(key));

/** Combined stored pass state for `deviceId` (merging device record + signed-in account record). */
async function combinedRecord(env: Env, deviceId: string, now: number): Promise<{ record: StoredPass; accountId: string | null }> {
  const cutoff = passCutoffMs(env);
  const dev = deviceStub(env, deviceId);
  const [{ account }, devRecord] = await Promise.all([dev.players(), dev.passRecord(cutoff)]);
  if (!account) return { record: devRecord, accountId: null };
  const acctRecord = await player(env, account).passRecord().catch(() => null);
  return { record: mergePass(devRecord, acctRecord, now), accountId: account };
}

/** `GET /v1/pass`: resolved pass state for the calling device (and its signed-in account). */
export async function getPass(env: Env, deviceId: string, now: number): Promise<PassView> {
  const { record } = await combinedRecord(env, deviceId, now);
  return resolvePass(record, now, passOn(env));
}

/** Syncs device and account pass state right after a device signs in to `accountId`. */
export async function syncPassOnSignIn(env: Env, deviceId: string, accountId: string, now: number): Promise<void> {
  const cutoff = passCutoffMs(env);
  const dev = deviceStub(env, deviceId);
  const p = player(env, accountId);
  const [devRecord, acctRecord] = await Promise.all([dev.passRecord(cutoff), p.passRecord().catch(() => null)]);
  const merged = mergePass(devRecord, acctRecord, now);
  await Promise.all([
    dev.updatePass(merged, now, cutoff),
    p.updatePass(merged, now).catch(() => undefined),
    merged.entitlement
      ? passTxStub(env, merged.entitlement.originalTransactionId)?.record(
          merged.entitlement,
          [
            { kind: "device", id: deviceId },
            { kind: "player", id: accountId },
          ],
          now,
        )
      : undefined,
  ]);
}

export type SyncResult = { ok: PassView } | { status: number; error: string };

/**
 * `POST /v1/pass/sync`: verifies StoreKit 2 `AppTransaction` (for Production grandfathering) and
 * `Transaction.currentEntitlements` JWS strings, updates `PASS_TX`, `DeviceIndex`, and signed-in
 * `Player`, and logs first production/sandbox purchases to the D1 funnel.
 */
export async function syncPass(
  env: Env,
  deviceId: string,
  body: unknown,
  roots: readonly string[],
  now: number,
  later: Later,
): Promise<SyncResult> {
  if (!isObj(body)) return { status: 400, error: "bad_request" };
  for (const k of Object.keys(body)) {
    if (k !== "appTransaction" && k !== "transactions") return { status: 400, error: "bad_request" };
  }
  if ("appTransaction" in body && typeof body.appTransaction !== "string") return { status: 400, error: "bad_request" };
  if ("transactions" in body) {
    if (!Array.isArray(body.transactions) || body.transactions.length > MAX_SYNC_TRANSACTIONS || !body.transactions.every((t) => typeof t === "string")) {
      return { status: 400, error: "bad_request" };
    }
  }
  if (!(await limiter(env, `pass-sync:${deviceId}`).take("pass-sync", SYNC_PER_HOUR, HOUR_MS, now))) {
    return { status: 429, error: "rate_limited" };
  }

  const cutoff = passCutoffMs(env);
  const cutoffBuild = env.PASS_CUTOFF_BUILD?.trim() ?? "";
  const bundleId = env.SIWA_CLIENT_ID;
  const dev = deviceStub(env, deviceId);
  const [{ account }, prevDev] = await Promise.all([dev.players(), dev.passRecord(cutoff)]);

  let grandfathered = false;
  if (typeof body.appTransaction === "string") {
    const appTx = await readAppTransaction(body.appTransaction, bundleId, roots, now);
    if (!appTx) return { status: 400, error: "bad_jws" };
    // Never grandfather from Sandbox AppTransactions (Sandbox reports synthetic version "1.0", §5.4).
    if (appTx.environment === "Production") {
      const beforeDate = cutoff !== null && appTx.originalPurchaseDate < cutoff;
      const beforeBuild = cutoffBuild !== "" && isBuildBefore(appTx.originalAppVersion, cutoffBuild);
      if (beforeDate || beforeBuild) grandfathered = true;
    }
  }

  let best: Entitlement | null = null;
  const transactionsProvided = Array.isArray(body.transactions);
  const seenTxIds = new Set<string>();
  if (transactionsProvided) {
    for (const jws of body.transactions as string[]) {
      const tx = await readTransaction(jws, bundleId, roots, now);
      if (!tx) return { status: 400, error: "bad_jws" };
      seenTxIds.add(tx.originalTransactionId);
      const ent = entitlementFromTransaction(tx, null, now);
      best = pickEntitlement(best, ent, now);
    }
  }

  const owners: PassOwner[] = [{ kind: "device", id: deviceId }, ...(account ? [{ kind: "player" as const, id: account }] : [])];

  if (best) {
    const stored = await passTxStub(env, best.originalTransactionId)?.record(best, owners, now);
    if (stored) best = stored;
  }

  // If the client sent an explicit list of current entitlements and a previously stored
  // family-shared transaction is no longer present, clear it cleanly (user left Family Sharing).
  if (transactionsProvided && prevDev.entitlement?.familyShared && !seenTxIds.has(prevDev.entitlement.originalTransactionId)) {
    const removed = await dev.clearEntitlement(true, cutoff);
    if (removed) await passTxStub(env, removed)?.removeOwner("device", deviceId);
    if (account) {
      const removedP = await player(env, account).clearFamilyEntitlement().catch(() => null);
      if (removedP) await passTxStub(env, removedP)?.removeOwner("player", account);
    }
  }

  const patch: Partial<StoredPass> = {
    ...(grandfathered ? { grandfathered: true } : {}),
    ...(best ? { entitlement: best } : {}),
  };

  let updatedDev = prevDev;
  if (grandfathered || best) {
    updatedDev = await dev.updatePass(patch, now, cutoff);
    if (account) await player(env, account).updatePass(patch, now).catch(() => undefined);
  }

  if (best && (isEntitlementActive(best, now) || isEntitlementGrace(best, now))) {
    const milestone = best.environment === "Production" ? "pass_purchased" : "pass_sandbox_purchased";
    later(reached(env, [{ deviceId, milestone, game: best.plan }], now).catch(() => undefined));
  }

  const finalRecord = account ? mergePass(updatedDev, await player(env, account).passRecord().catch(() => null), now) : updatedDev;
  return { ok: resolvePass(finalRecord, now, passOn(env)) };
}

export type GateResult = { ok: true } | { ok: false; trialEndedAt: number | null };

/**
 * Checks whether `deviceId` may perform a gated action (`POST /v1/rooms`, `POST /v1/pounces` for
 * new games, `POST /v1/daily/{game}/start` for gated puzzles, Daily board link/ws).
 * Starts the 14-day trial automatically when `status === "not_started"`.
 */
export async function requirePassForAction(
  env: Env,
  deviceId: string,
  appHeader: string | null | undefined,
  now: number,
  later: Later,
): Promise<GateResult> {
  if (!passOn(env) || isClientShielded(appHeader)) return { ok: true };
  const cutoff = passCutoffMs(env);
  const { record, accountId } = await combinedRecord(env, deviceId, now);
  const view = resolvePass(record, now, true);
  if (view.status === "expired") return { ok: false, trialEndedAt: view.trialEndsAt };
  if (view.status === "not_started") {
    await deviceStub(env, deviceId).updatePass({ trialStartedAt: now }, now, cutoff);
    if (accountId) await player(env, accountId).updatePass({ trialStartedAt: now }, now).catch(() => undefined);
    later(reached(env, [{ deviceId, milestone: "trial_started" }], now).catch(() => undefined));
  }
  return { ok: true };
}

/**
 * Checks whether a TV `start` or `rematch` may proceed (§5.3):
 * 1. If `actorDeviceId` already has `grandfathered` / `active` / `grace` / `trial` → allow.
 * 2. If any `otherDeviceId` (another seated human on a TV room, or the host on rematch) already
 *    has `grandfathered` / `active` / `grace` / `trial` → allow. (NEVER a guest's `not_started`!)
 * 3. If `actorDeviceId` is `not_started` → start `actorDeviceId`'s trial and allow.
 * 4. Otherwise → refuse with `pass_required`.
 */
export async function requirePassForTable(
  env: Env,
  actorDeviceId: string,
  otherDeviceIds: readonly string[],
  now: number,
  later: Later,
): Promise<boolean> {
  if (!passOn(env)) return true;
  const cutoff = passCutoffMs(env);
  const actorDev = deviceStub(env, actorDeviceId);
  const actorApp = await actorDev.appVersion().catch(() => null);
  // Pre-1.5 native apps are shielded from `pass_required` (§5.4).
  if (actorApp && isClientShielded(`platform=ios; version=${actorApp}; protocol=1`)) return true;

  const { record: actorRecord, accountId: actorAccount } = await combinedRecord(env, actorDeviceId, now);
  const actorView = resolvePass(actorRecord, now, true);
  if (canUnlockTableForOthers(actorView.status)) return true;

  const uniqueOthers = [...new Set(otherDeviceIds.filter((id) => id && id !== actorDeviceId))];
  for (const otherId of uniqueOthers) {
    const { record } = await combinedRecord(env, otherId, now);
    const view = resolvePass(record, now, true);
    if (canUnlockTableForOthers(view.status)) return true;
  }

  if (actorView.status === "not_started") {
    await actorDev.updatePass({ trialStartedAt: now }, now, cutoff);
    if (actorAccount) await player(env, actorAccount).updatePass({ trialStartedAt: now }, now).catch(() => undefined);
    later(reached(env, [{ deviceId: actorDeviceId, milestone: "trial_started" }], now).catch(() => undefined));
    return true;
  }

  return false;
}

/** Applies a verified App Store Server Notification V2 Pounce Pass event to `PASS_TX` and all registered owners. */
export async function handlePassNotification(env: Env, event: PassNotification, now: number): Promise<void> {
  const stub = passTxStub(env, event.transaction.originalTransactionId);
  if (!stub) return;
  const cutoff = passCutoffMs(env);
  const prev = await stub.get();
  let ent = entitlementFromTransaction(event.transaction, event.renewal, now, prev);
  if (event.type === "REFUND" || event.type === "REVOKE") {
    ent = { ...ent, revokedAt: ent.revokedAt ?? now, graceUntil: null };
  } else if (event.type === "GRACE_PERIOD_EXPIRED" || event.type === "EXPIRED") {
    ent = { ...ent, graceUntil: null };
  }
  const { entitlement, owners } = await stub.applyNotification(ent);
  await Promise.allSettled(
    owners.map((o) =>
      o.kind === "device"
        ? deviceStub(env, o.id).applyEntitlement(entitlement, now, cutoff)
        : player(env, o.id).applyEntitlement(entitlement, now),
    ),
  );
}

/**
 * `DELETE /v1/me` cleanup (§6.3): deletes purchase entitlements from `DeviceIndex` and removes
 * owner references from `PassTransactions`, while keeping non-personal `created_at` and
 * `trialStartedAt` on the anonymous `DeviceIndex`.
 */
export async function forgetPassOnDelete(env: Env, playerId: string, deviceIds: readonly string[], playerPass: StoredPass | null): Promise<void> {
  const cutoff = passCutoffMs(env);
  const txIds = new Set<string>();
  if (playerPass?.entitlement?.originalTransactionId) txIds.add(playerPass.entitlement.originalTransactionId);
  for (const deviceId of deviceIds) {
    const removed = await deviceStub(env, deviceId).clearEntitlement(false, cutoff).catch(() => null);
    if (removed) txIds.add(removed);
  }
  await Promise.allSettled([
    ...[...txIds].map((tx) => passTxStub(env, tx)?.removeOwner("player", playerId)),
    ...[...txIds].flatMap((tx) => deviceIds.map((d) => passTxStub(env, tx)?.removeOwner("device", d))),
  ]);
}

/** Helper used by `GET /v1/daily/board` to check whether the board is locked for `deviceId` (read-only: never starts trial). */
export async function isBoardLocked(env: Env, deviceId: string, appHeader: string | null | undefined, now: number): Promise<boolean> {
  if (!passOn(env) || isClientShielded(appHeader)) return false;
  const { record } = await combinedRecord(env, deviceId, now);
  return resolvePass(record, now, true).status === "expired";
}

export { emptyPass, TRIAL_MS };
