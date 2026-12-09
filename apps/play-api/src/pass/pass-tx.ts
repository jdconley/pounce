import { DurableObject } from "cloudflare:workers";

import { pickEntitlement, type Entitlement } from "./rules";

import type { Env } from "../env";

export type PassOwner = { kind: "device" | "player"; id: string };

/**
 * One SQLite Durable Object per Apple `originalTransactionId` (design §6.3):
 * keeps the latest verified `Entitlement` and the list of `DeviceIndex` / `Player` owners so
 * App Store Server Notifications V2 (`DID_RENEW`, `EXPIRED`, `REFUND`, `REVOKE`, etc.) can fan
 * updates out immediately without a single global bottleneck.
 */
export class PassTransactions extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    void ctx.blockConcurrencyWhile(async () => {
      this.ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT)");
      this.ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS owners (kind TEXT, id TEXT, PRIMARY KEY (kind, id))");
    });
  }

  private stored(): Entitlement | null {
    const raw = this.ctx.storage.sql.exec<{ v: string }>("SELECT v FROM meta WHERE k = 'entitlement'").toArray()[0]?.v ?? null;
    if (!raw) return null;
    try {
      return JSON.parse(raw) as Entitlement;
    } catch {
      return null;
    }
  }

  private save(entitlement: Entitlement): void {
    this.ctx.storage.sql.exec(
      "INSERT INTO meta (k, v) VALUES ('entitlement', ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v",
      JSON.stringify(entitlement),
    );
  }

  private listOwners(): PassOwner[] {
    return this.ctx.storage.sql
      .exec<{ kind: string; id: string }>("SELECT kind, id FROM owners")
      .toArray()
      .map((r) => ({ kind: r.kind as "device" | "player", id: r.id }));
  }

  /** Records a client-synced entitlement and registers `owners`. Returns the stored entitlement. */
  record(entitlement: Entitlement, owners: readonly PassOwner[], now: number): Entitlement {
    const current = this.stored();
    const merged = current ? pickEntitlement(current, entitlement, now) ?? entitlement : entitlement;
    this.save(merged);
    for (const o of owners) {
      this.ctx.storage.sql.exec("INSERT OR IGNORE INTO owners (kind, id) VALUES (?, ?)", o.kind, o.id);
    }
    return merged;
  }

  /** Applies an Apple server notification and returns the updated entitlement and owners to fan out to. */
  applyNotification(entitlement: Entitlement): { entitlement: Entitlement; owners: PassOwner[] } {
    const current = this.stored();
    const next: Entitlement = {
      ...entitlement,
      // Keep an earlier autoRenew / graceUntil when a notification carries no renewal info.
      autoRenew: entitlement.autoRenew ?? current?.autoRenew ?? null,
      graceUntil: entitlement.graceUntil ?? (entitlement.revokedAt ? null : current?.graceUntil ?? null),
    };
    this.save(next);
    return { entitlement: next, owners: this.listOwners() };
  }

  /** Removes an owner (on `DELETE /v1/me` or when a family member leaves Family Sharing). */
  removeOwner(kind: "device" | "player", id: string): void {
    this.ctx.storage.sql.exec("DELETE FROM owners WHERE kind = ? AND id = ?", kind, id);
  }

  /** Current stored entitlement, or null. */
  get(): Entitlement | null {
    return this.stored();
  }
}
