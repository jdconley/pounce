import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

import { expect, test } from "vitest";

/**
 * Version 1.0 of the app decodes exactly these samples (PounceKit's tests read the same files),
 * and it decodes strictly. They are pinned by hash as they stood when the second game was wired
 * in, so nothing done for another game can change one byte of what a Cat Tower table sends: the
 * suites that generate them (`protocol-fixtures`, `push-fixtures`, `live-fixtures`, `http-fixtures`) check the
 * server still produces these bytes, and this checks nobody regenerated the files to match a
 * changed server.
 *
 * A change here is a change to what 1.0 receives. Add new samples to a new file instead (the
 * tile game's are `tiles-server-messages.json` and `tiles-client-messages.json`).
 */
const PINNED: Record<string, string> = {
  "protocol/client-messages.json": "13f43983d1aa66633ef8e82c000609b5604f5952ac52093d4b9d259d73c793bf",
  "protocol/server-messages.json": "b33837062fee1cc2f143bac5629f8fbfff60219f87bbf9465dddd5b27ee5d320",
  "protocol/streaks-client-messages.json": "a313a999554d4dd3eeb3de5a74fb28f39a349886d99d3d185872ecae84d8633d",
  "protocol/streaks-server-messages.json": "a084330216a80cc53bc032c1af746d3f54d6c6a7e76b3fc3c1b5a93e9c58d869",
  "push/live-activity.json": "5d57a563563b51de7d2b3b7cb1d4f32e419baa2b35400393f431eb4ab3c0e57e",
  "push/payloads.json": "48d7b87c1b338763b1ec6148f2ebc51c1b38c76e300e2508ac6637269a531676",
  "groups.json": "d9240a4a63b2518fd58a197684ae68b8c6e1abb86859045ac0464f11454a9a1b",
  // The HTTP bodies 1.0 decodes, sampled for the first time alongside the second game's wiring
  // (`tests/http-fixtures.test.ts` builds them and checks the real Worker's answers against them).
  "http/pounces.json": "052d726c2b8095d898553e8bea3dd95e274c8edbf6eede05f911f34716ce4c80",
  "http/state.json": "0a11ab2ee9155562d7d651046931d80db66e0ba70148373254e1d93f32c4de37",
  "http/streaks.json": "b5ae27a9ebba0af58b07dfd432a4b93c8888a3f4fabc00779e799e6edac47dd5",
  "http/tables.json": "9d954ddc509c5552c57bed4f551bb97b10c978d78267ec813d8da8671fdaeab1",
  "http/trophies.json": "f2a7e91b8d7f0296a55ef8eba68eb41a02d8b75a3fb951cc3a887a06b783253b",
};

test.each(Object.entries(PINNED))("fixtures/%s is byte for byte what version 1.0 decodes", (file, sha256) => {
  const bytes = readFileSync(new URL(`../fixtures/${file}`, import.meta.url));
  expect(createHash("sha256").update(bytes).digest("hex")).toBe(sha256);
});

test("no Cat Tower sample mentions another game", () => {
  for (const file of Object.keys(PINNED)) {
    const text = readFileSync(new URL(`../fixtures/${file}`, import.meta.url), "utf8");
    // In an HTTP body a `game` key is a table's game (the socket's `game` is Cat Tower's own view), and
    // the trophy room's catalog has a `progress` of its own (elsewhere the word is the tile game's live table).
    const words = ["gameId", '"tiles"', "progressKind", file.startsWith("http/") ? '"game"' : '"progress"'];
    for (const word of words) expect(text.includes(word), `${file}: ${word}`).toBe(false);
  }
});

/**
 * The tile game's samples (`tests/tiles-protocol-fixtures.test.ts`), pinned when the third game,
 * Birdwatch, was wired in: the app's and the web player's tile game decode them, and nothing done
 * for another game may change one byte of what a tile game table sends.
 */
const PINNED_TILES: Record<string, string> = {
  "protocol/tiles-server-messages.json": "9dfddec5e3ba2639db5ca29b2107a06546ef379842eec0cf3851bfa0f8bceb34",
  "protocol/tiles-client-messages.json": "e6a7e01383bcfb5cf942968aa961a74db4b3e328cbdef7b972c5ffabed8769c7",
};

test.each(Object.entries(PINNED_TILES))("fixtures/%s is byte for byte what the tile game's clients decode", (file, sha256) => {
  const bytes = readFileSync(new URL(`../fixtures/${file}`, import.meta.url));
  expect(createHash("sha256").update(bytes).digest("hex")).toBe(sha256);
});

test("no tile game sample mentions Birdwatch or table options", () => {
  for (const file of Object.keys(PINNED_TILES)) {
    const text = readFileSync(new URL(`../fixtures/${file}`, import.meta.url), "utf8");
    for (const word of ["birdwatch", '"options"', "houseCat", '"left": true']) expect(text.includes(word), `${file}: ${word}`).toBe(false);
  }
});

/**
 * The Daily Dish's samples (docs/daily-protocol.md), pinned when the server core landed: the app's
 * and the web player's Dish decode them, and four game sessions build against them. They are not
 * 1.0's, so they live apart from the list above. `tests/daily-fixtures.test.ts` makes them; a change
 * to one is a change to the wire, made here on purpose.
 */
const PINNED_DAILY: Record<string, string> = {
  // 2026-11-26, all additive: start gained `hintMs` and `activeMs`, results `percent`, and each
  // call on a run an optional `activeMs` (JD: active time, ranking by percent); Nine Lives' "lives"
  // rules got their own samples (docs/daily-protocol.md "## Nine Lives"). 2026-11-30, additive:
  // its "nine" rules' samples, and the start that asks for them.
  "daily/protocol/http.json": "b7d3a629e6f7adeb80b3571c4acedecbc6af7ef3d41cfcc0551127305cb7b0ac",
  "daily/protocol/socket.json": "a9a604530a6a945ce1c9365c6b4de017e4f0dca67571a2d4bfd7a0161b7e7e58",
  "daily/protocol/client.json": "f5c02e9da2b841a5977794f36711e00a6f2b278e9bb1f41237501ae5af1bf09d",
  "daily/protocol/nine-lives.json": "afa0b0709154afe18212a2da45c4d8f2569e5de6692ab7337689f7efdfd49d95",
};

test.each(Object.entries(PINNED_DAILY))("fixtures/%s is byte for byte what the Dish's clients decode", (file, sha256) => {
  const bytes = readFileSync(new URL(`../fixtures/${file}`, import.meta.url));
  expect(createHash("sha256").update(bytes).digest("hex")).toBe(sha256);
});

/**
 * Purrtrait's samples (`tests/purrtrait-protocol-fixtures.test.ts`), pinned when the server half
 * landed: the web player, the browser TV page, the app and the Apple TV app build against them. A
 * change to one is a change to the wire, made here on purpose.
 */
const PINNED_PURRTRAIT: Record<string, string> = {
  "protocol/purrtrait-server-messages.json": "c737266e2c7cb96a652ca2a0d945b90900b2ede533dbeddf5032a2bc8cf3ee70",
  "protocol/purrtrait-client-messages.json": "187b3b97f0ef5b65a2b19f2dd097c6402d44cbaa6977b773cffeb01d5b1c2c24",
};

test.each(Object.entries(PINNED_PURRTRAIT))("fixtures/%s is byte for byte what Purrtrait's clients decode", (file, sha256) => {
  const bytes = readFileSync(new URL(`../fixtures/${file}`, import.meta.url));
  expect(createHash("sha256").update(bytes).digest("hex")).toBe(sha256);
});
