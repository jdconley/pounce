import { expect, test } from "@playwright/test";
import { newGame } from "@pounce/play-api/birdwatch/engine";
import { viewFor } from "@pounce/play-api/birdwatch/view";

import { firstRun, ownAddress, standInServer } from "./helpers";
import { longNames, SEAT_SIZES, seatsApart, sized } from "./seat-boxes";

import type { RoomView } from "@pounce/play-api/protocol";
import type { TilesView } from "@pounce/play-api/tiles/view";

/**
 * Tuna Tiles and Birdwatch with their most players and long names: no cat, count, badge or name
 * tag on another, or on the paw. (Cat Tower's is in ct-table.spec.ts.)
 */
const SHOTS = process.env.SHOTS;
const base = { code: "BCDFG", name: "Pickles", status: "playing", youAreHost: true } as const;

test.beforeEach(async ({ page, context }, info) => {
  test.skip(info.project.name !== "android-chrome" && info.project.name !== "iphone-safari", "phone sizes, set here, in Blink and WebKit");
  await ownAddress(context);
  await page.goto("/play/");
  await firstRun(page, "Ada");
  await expect(page.getByRole("button", { name: "Practice" })).toBeVisible();
});

for (const size of SEAT_SIZES) {
  test(`Tuna Tiles, four players, ${size.name}`, async ({ page }, info) => {
    await sized(page, size);
    const { send } = await standInServer(page);
    const tiles: TilesView = {
      status: "playing", turn: 3, turns: 9, table: [[0, 1, 2], [30, 31, 32, 33]], poolCount: 40, rackCounts: [6, 14, 21, 13], racks: { 0: [5, 6, 7, 40, 41, 42] },
      opened: [true, true, true, false], passed: [false, false, false, false], winners: [], scores: [0, 0, 0, 0], forfeited: [false, false, false, false],
    };
    const room: RoomView = { ...base, seats: longNames(4), gameId: "tiles", game: null, tiles };
    send({ t: "snapshot", protocol: 1, seq: 1, room });
    await page.goto("/play/t/BCDFG");
    await expect(page.locator(".tile.mine")).toHaveCount(6);
    if (SHOTS) {
      await page.waitForTimeout(700);
      await page.screenshot({ path: `${SHOTS}/tuna-tiles-${size.name}-${info.project.name}.png` });
    }
    await seatsApart(page, 3);
  });

  test(`Birdwatch, six players, ${size.name}`, async ({ page }, info) => {
    await sized(page, size);
    const { send } = await standInServer(page);
    // Mid-bidding, so every seat has a sign over its cat: a bid, or a pass.
    const v = viewFor(newGame(6, [1, 2, 3, 4]), [0]);
    const birdwatch = { ...v, dealer: 3, bids: [null, 100, 105, 110, 115, 120], passed: [false, true, false, false, true, false], high: { seat: 5, amount: 120 } };
    const room: RoomView = { ...base, seats: longNames(6), gameId: "birdwatch", game: null, birdwatch };
    send({ t: "snapshot", protocol: 1, seq: 1, room });
    await page.goto("/play/t/BCDFG");
    await expect(page.locator(".bw-hand-card").first()).toBeVisible();
    if (SHOTS) {
      await page.waitForTimeout(700);
      await page.screenshot({ path: `${SHOTS}/birdwatch-${size.name}-${info.project.name}.png` });
    }
    await seatsApart(page, 5);
  });
}
