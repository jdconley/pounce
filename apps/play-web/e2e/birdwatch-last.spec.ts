import { readFileSync } from "node:fs";

import { expect, test, type Page } from "@playwright/test";

import { firstRun, ownAddress, standInServer } from "./helpers";

import type { BirdView } from "@pounce/play-api/birdwatch/view";
import type { RoomView, ServerMessage } from "@pounce/play-api/protocol";

/**
 * The last trick stays in sight on this device until it plays: a stand-in for the room's socket
 * plays a trick to its end, the next one under way, and this player's card into it. The table is
 * Cleo's (seat 2) from the server's own sample snapshot, so no deal or House Cat decides it.
 */
const samples = JSON.parse(readFileSync(new URL("../../play-api/fixtures/protocol/birdwatch-server-messages.json", import.meta.url), "utf8")) as { name: string; message: ServerMessage }[];
const follow = samples.find((s) => s.name === "snapshot-play-follow")!.message as Extract<ServerMessage, { t: "snapshot" }>;
const ME = 2;

const roomWith = (over: Partial<BirdView>): RoomView => {
  const room = structuredClone(follow.room);
  const v = { ...(room.birdwatch as BirdView), ...over };
  if (over.playable === undefined) delete v.playable;
  return { ...room, birdwatch: v };
};

const event = (seq: number, e: object): ServerMessage => ({ t: "event", seq, event: { kind: "birdwatch", event: e } }) as ServerMessage;

const plate = (page: Page) => page.locator("#bw-last");

/** Every other Birdwatch tip learned before the page loads, so the one on show is the last trick's. */
const learnOtherTips = (page: Page) =>
  page.addInitScript(() => {
    const learned = new Set<string>(JSON.parse(localStorage.getItem("pounce.tips") ?? "[]") as string[]);
    for (const id of ["bw.bid", "bw.trump", "bw.follow", "bw.keys", "bw.partner"]) learned.add(id);
    localStorage.setItem("pounce.tips", JSON.stringify([...learned]));
  });
const upCards = (page: Page) => page.locator(".bw-last:not(.leaving) .bw-last-card");

// The table's own pacing, sped up: what is checked is what stays, not how it moves.
test.use({ reducedMotion: "reduce" });

test("the last trick waits in the sky while the next is played, and goes when this player plays", async ({ page, context }, info) => {
  test.skip(info.project.name === "iphone-safari", "the phone and the laptop are enough");
  await ownAddress(context);
  const { send } = await standInServer(page);
  await learnOtherTips(page);
  await page.goto("/play/");
  await firstRun(page, "Cleo");

  let seq = follow.seq;
  send(follow);
  await page.goto("/play/t/BCDFG");
  await expect(page.locator(".bw-table.choosing")).toBeVisible();
  await expect(plate(page)).toHaveCount(0);

  // Cleo plays; Dev and Alice follow; Dev takes it.
  const trick = [
    { seat: 1, card: 4 },
    { seat: 2, card: 8 },
    { seat: 3, card: 5 },
    { seat: 0, card: 7 },
  ];
  const hand = [12, 13, 25, 26, 37, 39, 51, 52];
  send(event(++seq, { kind: "played", seat: 2, card: 8 }));
  send(event(++seq, { kind: "played", seat: 3, card: 5 }));
  send(event(++seq, { kind: "played", seat: 0, card: 7 }));
  send(event(++seq, { kind: "trick", winner: 3, cards: trick, points: 10 }));
  send(event(++seq, { kind: "turn", seat: 3 }));
  const after = { trick: [], lastTrick: { cards: trick, winner: 3 }, leader: 3, played: [4, 8, 5, 7], hands: { [ME]: hand }, handCounts: [8, 8, 8, 8], turn: 3, points: [0, 0, 0, 10], tricks: [0, 0, 0, 1] };
  send({ t: "snapshot", protocol: 1, seq: ++seq, room: roomWith(after) });

  // Up in the sky: a row of all four in play order, each under its cat's face, Dev's lifted with
  // the glow (not drawn over the rest), and the plate says it.
  await expect(plate(page)).toBeVisible();
  await expect(upCards(page)).toHaveCount(4);
  await expect(page.locator(".bw-last:not(.leaving) .bw-last-face")).toHaveCount(4);
  await expect(page.locator(".bw-last:not(.leaving) .bw-last-card.won")).toHaveCount(1);
  // Once it has landed.
  await expect.poll(() => page.locator(".bw-last:not(.leaving)").evaluate((el) => el.getAnimations({ subtree: true }).length)).toBe(0);
  const row = await upCards(page).evaluateAll((els) => els.map((e) => ({ x: e.getBoundingClientRect().x, y: e.getBoundingClientRect().y, z: Number((e as HTMLElement).style.zIndex), won: e.classList.contains("won") })));
  for (let i = 1; i < row.length; i++) {
    expect(row[i]!.x).toBeGreaterThan(row[i - 1]!.x);
    expect(row[i]!.z).toBeGreaterThan(row[i - 1]!.z);
  }
  expect(row[2]!.won).toBe(true);
  expect(row[2]!.y).toBeLessThan(row[0]!.y);
  await expect(plate(page)).toHaveAttribute("aria-label", /^Last trick, Dev took it: Bob, .+; Cleo, .+; Dev, .+; Alice, /);
  await expect(page.locator(".card.on-sill:not(.bw-last-card)")).toHaveCount(0);

  // Dev leads the next trick and Alice follows: it stays, the new trick on the sill under it.
  send(event(++seq, { kind: "played", seat: 3, card: 14 }));
  send(event(++seq, { kind: "turn", seat: 0 }));
  send(event(++seq, { kind: "played", seat: 0, card: 15 }));
  send(event(++seq, { kind: "turn", seat: 1 }));
  send(event(++seq, { kind: "played", seat: 1, card: 16 }));
  send(event(++seq, { kind: "turn", seat: ME }));
  const next = [
    { seat: 3, card: 14 },
    { seat: 0, card: 15 },
    { seat: 1, card: 16 },
  ];
  send({ t: "snapshot", protocol: 1, seq: ++seq, room: roomWith({ ...after, trick: next, leader: 3, played: [...after.played, 14, 15, 16], handCounts: [7, 7, 8, 7], turn: ME, playable: [12, 13] }) });
  await expect(page.locator(".card.on-sill:not(.bw-last-card)")).toHaveCount(3);
  await expect(page.locator(".bw-table.choosing")).toBeVisible();
  await expect(plate(page)).toBeVisible();
  await expect(upCards(page)).toHaveCount(4);

  // A reload finds it still there: the "I looked away" case.
  await page.reload();
  await expect(page.locator(".bw-table.choosing")).toBeVisible();
  await expect(plate(page)).toBeVisible();

  // Cleo plays: it goes, and stays gone when the next snapshot still carries it.
  const card = page.locator(".bw-hand-card:not(.dim)").first();
  await card.locator("button").focus();
  await page.keyboard.press("Enter");
  await expect(plate(page)).toHaveCount(0);
  send(event(++seq, { kind: "played", seat: ME, card: 12 }));
  send({ t: "snapshot", protocol: 1, seq: seq + 1, room: roomWith({ ...after, trick: [...next, { seat: ME, card: 12 }], played: [...after.played, 14, 15, 16, 12], hands: { [ME]: hand.filter((c) => c !== 12) }, handCounts: [7, 7, 7, 7], turn: null as unknown as number }) });
  await expect(page.locator(".card.on-sill:not(.bw-last-card)")).toHaveCount(4);
  await expect(plate(page)).toHaveCount(0);
  await page.reload();
  await expect(page.locator(".card.on-sill:not(.bw-last-card)")).toHaveCount(4);
  await expect(plate(page)).toHaveCount(0);
});

test("a tap on the plate puts it away, and its tip is learned", async ({ page, context }, info) => {
  test.skip(info.project.name === "iphone-safari", "the phone and the laptop are enough");
  await ownAddress(context);
  const { send } = await standInServer(page);
  await learnOtherTips(page);
  await page.goto("/play/");
  await firstRun(page, "Cleo");
  const after = samples.find((s) => s.name === "snapshot-play-after-trick")!.message;
  send(after);
  await page.goto("/play/t/BCDFG");
  await expect(plate(page)).toBeVisible();
  const tip = page.locator(".tip", { hasText: "The last trick stays here until you play." });
  await expect(tip).toBeVisible();
  await plate(page).click();
  await expect(plate(page)).toHaveCount(0);
  await expect(tip).toHaveCount(0);
  await page.reload();
  await expect(page.locator(".bw-table")).toBeVisible();
  await expect(plate(page)).toHaveCount(0);
});
