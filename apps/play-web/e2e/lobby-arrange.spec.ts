import { expect, test, type Page } from "@playwright/test";

import { firstRun, ownAddress, standInServer } from "./helpers";

import type { RoomView } from "@pounce/play-api/protocol";

/**
 * The host arranges the lobby's rug like the real table (ring.ts, arrange.ts): seats round the
 * rug in play order with yours at the bottom, a cat dragged onto another seat swaps the two, and
 * "Swap seats" does the same by taps in every game. Handed its room by a stand-in for the server.
 */
type Seat = RoomView["seats"][number];
const person = (n: number, name: string, yours = false): Seat => ({ kind: "human", person: { id: `1111111${n}-1111-4111-8111-111111111111`, name, cat: n }, yours, presence: "awake" });
const ada = person(1, "Ada", true);
const bo = person(2, "Bo");
const cy = person(3, "Cy");
const bot: Seat = { kind: "bot", yours: false, presence: null };
const lobby = (seats: Seat[], over: Partial<RoomView> = {}): RoomView => ({ code: "BCDFG", name: "Kitchen", status: "lobby", youAreHost: true, seats, game: null, ...over });

const seat = (page: Page, name: string) => page.locator(".lobby-seat", { has: page.locator(".name-tag", { hasText: name }) });
const centre = async (page: Page, name: string) => {
  const b = (await seat(page, name).boundingBox())!;
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
};

test.beforeEach(async ({ page, context }, info) => {
  test.skip(info.project.name === "laptop-firefox" || info.project.name === "laptop-safari", "phones and the laptop");
  await ownAddress(context);
  await page.goto("/play/");
  await firstRun(page, "Ada");
  await expect(page.getByRole("button", { name: "Practice" })).toBeVisible();
});

test("the rug is the table: you at the bottom, the next player on your left, across at the top", async ({ page }) => {
  const { send } = await standInServer(page);
  // Seat 2 is this device's: Cy (3) on its left, Bo (0) across, the House Cat (1) on its right.
  send({ t: "snapshot", protocol: 1, seq: 1, room: lobby([bo, bot, ada, cy]) });
  await page.goto("/play/t/BCDFG");
  await expect(seat(page, "Ada")).toBeVisible();
  const me = await centre(page, "Ada");
  const left = await centre(page, "Cy");
  const across = await centre(page, "Bo");
  const right = await centre(page, "House Cat");
  expect(me.y).toBeGreaterThan(left.y);
  expect(left.x).toBeLessThan(me.x - 40);
  expect(across.y).toBeLessThan(left.y);
  expect(right.x).toBeGreaterThan(me.x + 40);
  expect(Math.abs(across.x - me.x)).toBeLessThan(2);
});

test("the host drags a cat onto another seat to swap them; a drop elsewhere does nothing", async ({ page }) => {
  const { send, sent } = await standInServer(page);
  const room = lobby([ada, bo, bot, cy], { gameId: "birdwatch", options: { rules: "official" } });
  send({ t: "snapshot", protocol: 1, seq: 1, room });
  await page.goto("/play/t/BCDFG");
  await expect(page.getByText("Drag cats to match your table.")).toBeVisible();

  // Dropped on the rug's middle: back where it was, nothing sent.
  const from = await centre(page, "Bo");
  const rug = (await page.locator(".lobby-rug").boundingBox())!;
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 30, from.y + 10, { steps: 4 });
  await expect(seat(page, "Bo")).toHaveClass(/\blifted\b/);
  await page.mouse.move(rug.x + rug.width / 2, rug.y + rug.height / 2, { steps: 6 });
  await page.mouse.up();
  await expect(seat(page, "Bo")).not.toHaveClass(/\blifted\b/);
  expect(sent.filter((m) => m.t === "swapSeats")).toEqual([]);
  // It glides home.
  await expect.poll(async () => Math.hypot((await centre(page, "Bo")).x - from.x, (await centre(page, "Bo")).y - from.y)).toBeLessThan(1);

  // Bo onto the House Cat: the House Cat's seat lights up, and the drop swaps seats 1 and 2.
  const to = await centre(page, "House Cat");
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 10 });
  await expect(seat(page, "House Cat")).toHaveClass(/\bdrop-target\b/);
  await page.mouse.up();
  await expect.poll(() => sent.filter((m) => m.t === "swapSeats")).toEqual([{ t: "swapSeats", seats: [1, 2] }]);
  // A drag is not a tap: no seat sheet opened.
  await expect(page.getByRole("dialog")).toHaveCount(0);
  // The tip is learned.
  await expect(page.getByText("Drag cats to match your table.")).toHaveCount(0);

  // The room swaps them: Bo glides to the top, the House Cat to Ada's left.
  send({ t: "snapshot", protocol: 1, seq: 2, room: { ...room, seats: [ada, bot, bo, cy] } });
  await expect.poll(async () => Math.round((await centre(page, "Bo")).x - (await centre(page, "Ada")).x)).toBe(0);
  const me = await centre(page, "Ada");
  await expect.poll(async () => (await centre(page, "House Cat")).x < me.x - 40).toBe(true);
});

test("Swap seats by taps, in any game", async ({ page }) => {
  const { send, sent } = await standInServer(page);
  send({ t: "snapshot", protocol: 1, seq: 1, room: lobby([ada, bo, bot, { kind: "open", yours: false, presence: null }]) });
  await page.goto("/play/t/BCDFG");
  await seat(page, "Bo").click();
  await page.locator("#swap-seats").click();
  await expect(page.getByText("Tap a seat to swap")).toBeVisible();
  await page.getByRole("button", { name: "Swap with open seat" }).click();
  await expect.poll(() => sent.filter((m) => m.t === "swapSeats")).toEqual([{ t: "swapSeats", seats: [1, 3] }]);
});

test("a player who isn't the host can't drag", async ({ page }) => {
  const { send, sent } = await standInServer(page);
  send({ t: "snapshot", protocol: 1, seq: 1, room: lobby([bo, ada, bot, cy], { youAreHost: false }) });
  await page.goto("/play/t/BCDFG");
  const from = await centre(page, "Cy");
  const to = await centre(page, "House Cat");
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 10 });
  await expect(seat(page, "Cy")).not.toHaveClass(/\blifted\b/);
  await page.mouse.up();
  expect(sent.filter((m) => m.t === "swapSeats")).toEqual([]);
  await expect(page.getByText("Drag cats to match your table.")).toHaveCount(0);
});
