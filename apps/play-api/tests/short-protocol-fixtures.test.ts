import { readFileSync, writeFileSync } from "node:fs";

import { expect, test } from "vitest";

import { parseClientMessage, type ClientMessage, type Person, type ServerMessage } from "../src/protocol";
import { RoomCore } from "../src/room/core";
import { createRng } from "../src/rules/rng";

/**
 * A short Cat Tower's samples, shared with the Swift client (PounceKit), in files of their own:
 * version 1.0's are pinned byte for byte (`fixtures-pinned.test.ts`). Regenerate with
 * `UPDATE_FIXTURES=1 pnpm --filter @pounce/play-api exec vitest run tests/short-protocol-fixtures.test.ts`.
 */
type Sample<M> = { name: string; message: M };

function check(file: string, data: unknown): void {
  const path = new URL(`../fixtures/protocol/${file}`, import.meta.url);
  const text = JSON.stringify(data, null, 2) + "\n";
  if (process.env.UPDATE_FIXTURES === "1") writeFileSync(path, text);
  expect(readFileSync(path, "utf8")).toBe(text);
}

const alice: Person = { id: "11111111-1111-4111-8111-111111111111", name: "Alice", cat: 0 };

test("server samples: a short table's lobby and game", () => {
  const room = new RoomCore(RoomCore.create("BCDFG", "devA", 1_000), () => 1_000, createRng([1, 2, 3, 4]));
  room.connect("devA");
  room.handle("devA", { t: "claim", seat: 0, person: alice });
  room.handle("devA", { t: "configure", seat: 1, kind: "bot" });
  room.handle("devA", { t: "setOptions", options: { levels: 3 } });
  const lobby = room.snapshotFor("devA");
  room.handle("devA", { t: "start" });
  const samples: Sample<ServerMessage>[] = [
    { name: "short-lobby", message: lobby },
    { name: "short-playing", message: room.snapshotFor("devA") },
  ];
  check("short-server-messages.json", samples);
});

test("client samples: the host picks the length", () => {
  const samples: Sample<ClientMessage>[] = [
    { name: "setOptions-3", message: { t: "setOptions", options: { levels: 3 } } },
    { name: "setOptions-10", message: { t: "setOptions", options: { levels: 10 } } },
  ];
  check("short-client-messages.json", samples);
  const room = new RoomCore(RoomCore.create("BCDFG", "devA", 1_000), () => 1_000, createRng([1, 2, 3, 4]));
  for (const { message } of samples) {
    expect(parseClientMessage(JSON.stringify(message), room.parseAction, room.parseAim, room.parseOptions)).toEqual(message);
  }
});
