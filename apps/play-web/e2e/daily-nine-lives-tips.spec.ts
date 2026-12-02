import { expect, test, type Page } from "@playwright/test";

import { closeAll, newPlayer, scan } from "./helpers";
import { cell, lives, openToday, readBoard, wrongDigit } from "./nine-lives-helpers";

/**
 * Nine Lives' two tips show in the lives' row, in the heads' place, and cover nothing
 * (AGENTS.md: nothing covers the controls): with either showing, every number key, tool button and
 * cell takes a press at its centre, at every size.
 */
const SIZES = {
  "320": { width: 320, height: 568 },
  se: { width: 375, height: 667 },
  "pro-max": { width: 430, height: 932 },
  "ipad-portrait": { width: 810, height: 1080 },
  "ipad-landscape": { width: 1080, height: 810 },
  laptop: { width: 1440, height: 900 },
} as const;

/** What a press at each control's centre would reach, when it isn't the control. */
const covered = (page: Page) =>
  page.locator(".nl-cell, .nl-key, .nl-tools button").evaluateAll((els) =>
    els.flatMap((el) => {
      const r = el.getBoundingClientRect();
      const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return top && el.contains(top) ? [] : [`${el.getAttribute("aria-label") ?? el.textContent}: ${top?.className ?? "off screen"}`];
    }),
  );

/** The line as it shows: one row, inside the window, in the status row. */
async function fits(page: Page, words: string) {
  const line = page.locator(".nl-line", { hasText: words });
  const [box, row, lineHeight, size] = [await line.boundingBox(), await page.locator(".nl-status").boundingBox(), await line.evaluate((el) => parseFloat(getComputedStyle(el).lineHeight)), page.viewportSize()!];
  expect(box!.x, "inside the window").toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width, "inside the window").toBeLessThanOrEqual(size.width);
  expect(box!.y, "inside its row").toBeGreaterThanOrEqual(row!.y - 0.5);
  expect(box!.y + box!.height, "inside its row").toBeLessThanOrEqual(row!.y + row!.height + 0.5);
  expect(box!.height, "one row").toBeLessThan(lineHeight * 2);
  expect(await line.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), "nothing clipped").toBe(true);
}

const places = (page: Page) => page.locator(".nl-board, .nl-status, .nl-keys, .nl-tools").evaluateAll((els) => els.map((el) => JSON.stringify(el.getBoundingClientRect())));

/** The puzzle's screen fits its window: nothing to scroll, so nothing a press could scroll away. */
async function stillScreen(page: Page) {
  const screen = page.locator(".dd-play");
  expect(await screen.evaluate((el) => [el.scrollTop, Math.max(0, el.scrollHeight - el.clientHeight)]), "the screen scrolls").toEqual([0, 0]);
}

/** A short window's header: the title and its number on one line, whole. */
async function oneLineTitle(page: Page) {
  const h1 = page.locator(".dd-play-title h1");
  const [lines, clipped] = await h1.evaluate((el) => [el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight), el.scrollWidth - el.clientWidth]);
  expect(lines, "the title wraps").toBeLessThan(1.5);
  expect(clipped, "the title is cut off").toBeLessThanOrEqual(0);
}

/**
 * Which puzzle: today's, and one numbered 100 (the title a day's number makes wider wraps at a small
 * width and large text), so the layout is checked whatever the day.
 */
const PUZZLES = [null, 100] as const;

for (const [name, viewport] of Object.entries(SIZES)) {
  for (const big of name === "320" || name === "se" ? [false, true] : [false]) {
    for (const number of PUZZLES) {
    test(`Nine Lives' tips cover no control at ${name}${big ? ", largest text" : ""}${number ? `, puzzle ${number}` : ""}`, async ({ browser }, info) => {
      test.skip(info.project.name !== "laptop-chrome", "sizes of its own");
      test.skip(number !== null && !big && name !== "320", "a long title matters where the bar is narrow");
      const tess = await newPlayer(browser, "Tess", { context: { viewport, hasTouch: viewport.width < 1200 } });
      const { page } = tess;
      if (number) {
        await page.route(/\/v1\/daily\/nine-lives\/start/, async (route) => {
          const res = await route.fetch();
          await route.fulfill({ response: res, json: { ...(await res.json()), number } });
        });
      }
      if (big) await page.addInitScript(() => document.addEventListener("DOMContentLoaded", () => (document.documentElement.style.fontSize = "200%")));
      if (big) await page.reload();
      const solution = await openToday(page);
      if (number) await expect(page.locator(".dd-play-title")).toContainText(String(number));
      const open = (await readBoard(page)).filter((c) => c.d === 0).map((c) => c.i);
      await stillScreen(page);
      if (viewport.height <= 760) await oneLineTitle(page);
      const before = await places(page);

      // Pencil, the first time: its line, and nothing covered or moved.
      const pencil = page.getByRole("button", { name: "Pencil", exact: true });
      await pencil.click();
      await expect(page.getByText("Pencil isn't checked.").first()).toBeVisible();
      await page.waitForTimeout(400);
      expect(await covered(page)).toEqual([]);
      await fits(page, "Pencil isn't checked.");
      expect(await places(page)).toEqual(before);
      await stillScreen(page);
      if (process.env.TIP_SHOTS) await page.screenshot({ path: `${process.env.TIP_SHOTS}/web-pencil-${name}${big ? "-largest-text" : ""}.png` });
      // Seven, under where the tip's X used to be: it writes, and the heads are back.
      await cell(page, open[0]!).click();
      await page.locator('.nl-key[data-key="7"]').click({ timeout: 3000 });
      await expect(cell(page, open[0]!)).toHaveAttribute("aria-label", /, pencil 7$/);
      await expect(page.locator(".nl-line")).toHaveCount(0);
      // Never again.
      await pencil.click();
      await pencil.click();
      await page.waitForTimeout(300);
      await expect(page.locator(".nl-line")).toHaveCount(0);
      await pencil.click();

      // The first life, to a hint: the head goes first, then the line, and nothing covered.
      await page.locator("#nl-hint").click();
      await expect(lives(page)).toHaveAccessibleName("8 lives left");
      await page.waitForTimeout(1300);
      await expect(page.getByText("A miss or a hint costs a life.").first()).toBeVisible();
      expect(await covered(page)).toEqual([]);
      await fits(page, "A miss or a hint costs a life.");
      expect(await places(page)).toEqual(before);
      await stillScreen(page);
      if (process.env.TIP_SHOTS) await page.screenshot({ path: `${process.env.TIP_SHOTS}/web-cost-${name}${big ? "-largest-text" : ""}.png` });
      // A press ends it early and does what it means.
      const free = (await readBoard(page)).find((c) => c.d === 0 && c.i !== open[0])!.i;
      await cell(page, free).click();
      await expect(page.locator(".nl-line")).toHaveCount(0);
      await page.keyboard.press(String(wrongDigit(solution, free)));
      await expect(lives(page)).toHaveAccessibleName("7 lives left");
      await closeAll(tess.context);
    });
    }
  }
}

test("Nine Lives' tips leave by themselves, and with reduced motion too; a life lost brings the heads back at once", async ({ browser }) => {
  for (const reducedMotion of ["no-preference", "reduce"] as const) {
    const uma = await newPlayer(browser, "Uma", { context: { reducedMotion } });
    const { page } = uma;
    await openToday(page);
    const pencil = page.getByRole("button", { name: "Pencil", exact: true });
    await pencil.click();
    const line = page.locator(".nl-line");
    await expect(line).toHaveText("Pencil isn't checked.");
    await page.waitForTimeout(1500);
    await expect(line).toBeVisible();
    await expect(line).toHaveCSS("opacity", "1");
    await expect(line).toHaveCount(0, { timeout: 3000 });
    await scan(page, "Nine Lives, Pencil's line gone");
    // The cost's line, unpressed, the same.
    await page.locator("#nl-hint").click();
    await page.waitForTimeout(2000);
    await expect(line).toHaveText("A miss or a hint costs a life.");
    await expect(line).toHaveCSS("opacity", "1");
    await expect(line).toHaveCount(0, { timeout: 4000 });
    await closeAll(uma.context);

    const vic = await newPlayer(browser, "Vic", { context: { reducedMotion } });
    await openToday(vic.page);
    await vic.page.getByRole("button", { name: "Pencil", exact: true }).click();
    await expect(vic.page.locator(".nl-line")).toHaveText("Pencil isn't checked.");
    await vic.page.locator("#nl-hint").click();
    await expect(lives(vic.page)).toHaveAccessibleName("8 lives left");
    await expect(vic.page.locator(".nl-line", { hasText: "Pencil" })).toHaveCount(0, { timeout: 500 });
    await closeAll(vic.context);
  }
});
