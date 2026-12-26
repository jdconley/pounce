import { describe, expect, it } from "vitest";

import { catTower } from "../games/cat-tower";
import { parseClientMessage } from "../protocol";
import { SHORT_LEVELS } from "../rules/phases";
import { createRng } from "../rules/rng";

import { RoomCore } from "./core";

import type { Outbound } from "./core";
import type { CatTowerState } from "../rules/engine";

/** Cat Tower's length: 3 levels or all 10, the host's choice in the lobby (docs/game-brief.md). */
let clock = 1_000;
const person = (n: number) => ({ id: `${String(n).repeat(8)}-1111-4111-8111-111111111111`, name: `P${n}`, cat: n });

function lobby(): RoomCore {
  const r = new RoomCore(RoomCore.create("BCDFG", "phone", clock), () => clock, createRng([1, 2, 3, 4]));
  r.connect("phone");
  r.connect("tablet");
  r.handle("phone", { t: "claim", seat: 0, person: person(1) });
  r.handle("phone", { t: "configure", seat: 1, kind: "bot" });
  return r;
}
const game = (r: RoomCore) => r.state.gameState as CatTowerState;
const errorsOf = (out: Outbound[]) => out.flatMap((o) => (o.message.t === "error" ? [o.message.code] : []));
function set(r: RoomCore, device: string, options: unknown): string[] {
  const msg = parseClientMessage(JSON.stringify({ t: "setOptions", options }), r.parseAction, r.parseAim, r.parseOptions);
  return "error" in msg ? [msg.error] : errorsOf(r.handle(device, msg));
}

describe("Cat Tower's length", () => {
  it("is ten levels unless someone chooses, and says nothing about it", () => {
    const r = lobby();
    expect("options" in r.snapshotFor("phone").room).toBe(false);
    r.handle("phone", { t: "start" });
    expect("levels" in game(r)).toBe(false);
    expect("levels" in (r.snapshotFor("phone").room.game as object)).toBe(false);
  });

  it("is the host's choice, in the lobby only, of 3 or 10", () => {
    const r = lobby();
    expect(set(r, "phone", { levels: 3 })).toEqual([]);
    expect(r.snapshotFor("tablet").room.options).toEqual({ levels: 3 });
    expect(set(r, "tablet", { levels: 10 })).toEqual(["not_allowed"]);
    for (const bad of [{ levels: 5 }, { levels: "3" }, { levels: 3, rules: "tucker" }, {}, { rules: "tucker" }]) {
      expect(set(r, "phone", bad)).toEqual(["bad_message"]);
    }
    r.handle("phone", { t: "start" });
    expect(set(r, "phone", { levels: 10 })).toEqual(["not_lobby"]);
    expect(r.snapshotFor("phone").room.game).toMatchObject({ levels: 3 });
  });

  it("choosing three, then ten again, deals a full game", () => {
    const r = lobby();
    set(r, "phone", { levels: 3 });
    set(r, "phone", { levels: 10 });
    r.handle("phone", { t: "start" });
    expect("levels" in game(r)).toBe(false);
  });

  it("a short game ends when someone finishes level 3, never later", () => {
    const r = lobby();
    set(r, "phone", { levels: 3 });
    r.handle("phone", { t: "start" });
    // The House Cat plays its own seat on the room's clock; seat 0 plays as one would, too.
    const rng = createRng([5, 6, 7, 8]);
    for (let i = 0; i < 5_000 && game(r).status !== "gameOver"; i++) {
      const s = game(r);
      if (s.status === "playing" && s.turn === 0) {
        expect(errorsOf(r.handle("phone", { t: "act", seat: 0, action: catTower.botAction(s, 0, rng) }))).toEqual([]);
      } else {
        clock = Math.max(clock, (r.state.timers.botAt ?? r.state.timers.nextRoundAt) as number);
        r.tick();
      }
    }
    expect(game(r).status).toBe("gameOver");
    expect(Math.max(...game(r).phase)).toBe(SHORT_LEVELS);
    expect(game(r).winners.length).toBeGreaterThan(0);
  });
});
