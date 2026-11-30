import { expect, test } from "@playwright/test";

import { closeAll, newPlayer, scan } from "./helpers";
import { cell, enter, fill, lives, openToday, readBoard, wrongDigit } from "./nine-lives-helpers";

/**
 * Nine Lives, the Daily Dish's number grid, end to end against the real Worker (`DAILY=on`), on
 * the nine rules the browser asks for: nine lives, and a miss or a hint costs one. Home's Today row
 * opens today's puzzle; a wrong number turns red and costs a life, and so does a hint; nine misses
 * fill in the solution and end the run out of lives; a hint never takes the last; a resumed run
 * keeps its lives and wrong numbers; and a run begun under older rules plays by them. Its frame gate is `daily-nine-lives-frames.spec.ts`.
 */

const hint = (page: import("@playwright/test").Page) => page.getByRole("button", { name: /^Hint/ });

test("Nine Lives plays to the end: a hint, a wrong number, every cell, Solved", async ({ browser }) => {
  const nia = await newPlayer(browser, "Nia");
  const { page } = nia;
  const solution = await openToday(page);
  await expect(page.getByRole("timer")).toBeVisible();
  await expect(lives(page)).toHaveAccessibleName("9 lives left");
  await expect(hint(page)).toHaveAccessibleName("Hint, costs a life");
  await scan(page, "Nine Lives");

  // A hint fills one open cell with its answer, and costs a life.
  await hint(page).click();
  await expect.poll(async () => (await readBoard(page)).filter((c) => c.hint).length).toBe(1);
  const hinted = (await readBoard(page)).find((c) => c.hint)!;
  expect(hinted.d).toBe(solution[hinted.i]);
  await expect(lives(page)).toHaveAccessibleName("8 lives left");
  await expect(page.locator(".nl-line")).toHaveText("A miss or a hint costs a life.");

  // A wrong number: the server says so at once, it turns red, and a life goes; then it leaves by
  // itself, and its key is dimmed for that cell.
  const open = (await readBoard(page)).find((c) => c.d === 0)!;
  await enter(page, open.i, wrongDigit(solution, open.i));
  await expect(cell(page, open.i)).toHaveAttribute("aria-label", /, wrong$/);
  await expect(lives(page)).toHaveAccessibleName("7 lives left");
  await expect(page.locator(".nl-lost")).toHaveCount(2);
  await expect(page.locator(".tip")).toHaveCount(0);
  await expect(cell(page, open.i)).toHaveAttribute("aria-label", /empty$/);
  await expect(page.locator(`.nl-key[data-key="${wrongDigit(solution, open.i)}"]`)).toBeDisabled();
  await expect(page.getByRole("button", { name: "Erase" })).toHaveCount(0);

  // A right number stays, and locks.
  await enter(page, open.i, solution[open.i]!);
  await page.keyboard.press("Backspace");
  await expect(cell(page, open.i)).toHaveAttribute("aria-label", new RegExp(`, ${solution[open.i]}$`));

  await fill(page, solution);
  await expect(page.getByRole("heading", { name: "Solved" })).toBeVisible();
  // Minutes faster than any person: the server keeps it off the board. The hint cost no time.
  await expect(page.getByText(/Too fast for the board · 1 hint/)).toBeVisible();
  await scan(page, "Nine Lives solved");

  await page.locator(".dd-end").getByRole("button", { name: "Dish", exact: true }).click();
  await expect(page).toHaveURL(/\/play\/daily$/);
  await expect(page.getByRole("heading", { name: "Nine Lives", level: 3 })).toBeVisible();
  await closeAll(nia.context);
});

test("Nine Lives: nine wrong numbers fill in the solution, Out of lives", async ({ browser }) => {
  const otto = await newPlayer(browser, "Otto");
  const { page } = otto;
  const solution = await openToday(page);
  const open = (await readBoard(page)).filter((c) => c.d === 0).map((c) => c.i);
  for (const [n, i] of open.slice(0, 9).entries()) {
    await enter(page, i, wrongDigit(solution, i));
    if (n < 8) await expect(lives(page)).toHaveAccessibleName(`${8 - n} ${n === 7 ? "life" : "lives"} left`);
  }
  // The board fills in every open cell with its answer, under one line, then the end.
  await expect(page.locator(".nl-status").getByText("Out of lives")).toBeVisible();
  await expect.poll(async () => (await readBoard(page)).filter((c) => c.answer).length).toBe(open.length);
  for (const c of await readBoard(page)) expect(c.d).toBe(solution[c.i]);
  await expect(page.getByRole("heading", { name: "Out of lives" })).toBeVisible();
  await expect(page.locator(".dd-end")).toBeInViewport();
  await scan(page, "Nine Lives out of lives");

  // Resumed: still the solution, no lives, and the end.
  await page.reload();
  await expect(page.getByRole("heading", { name: "Out of lives" })).toBeVisible();
  await expect.poll(async () => (await readBoard(page)).filter((c) => c.answer).length).toBe(open.length);

  // The Dish card: how far it got, plain, with no tick (a tick is for a finished run).
  await page.locator(".dd-end").getByRole("button", { name: "Dish", exact: true }).click();
  const mine = page.getByRole("button", { name: /^Nine Lives: Out of lives, \d+%\. Result$/ });
  await expect(mine).toBeVisible();
  await expect(mine).toHaveText(/^\d+%$/);
  await expect(mine.locator(".dd-tick")).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath("nine-lives-dish-out-of-lives.png") });
  // Home's Today tile: the same, no tick.
  await page.getByRole("button", { name: "Home" }).first().click();
  const tile = page.locator(".dd-tile", { hasText: "Nine Lives" });
  await expect(tile.locator(".dd-tile-sub")).toHaveText(/^\d+%$/);
  await expect(tile.locator(".dd-tick")).toHaveCount(0);
  await closeAll(otto.context);
});

test("Nine Lives: hints never take the last life; a resumed run keeps its lives and wrong numbers", async ({ browser }) => {
  const ada = await newPlayer(browser, "Ada");
  const { page } = ada;
  const solution = await openToday(page);
  let asked: import("@playwright/test").Request | null = null;
  page.on("request", (r) => {
    if (r.url().includes("/hint")) asked = r;
  });
  for (let n = 8; n > 1; n--) {
    await hint(page).click();
    await expect(lives(page)).toHaveAccessibleName(`${n} lives left`);
  }
  const open = (await readBoard(page)).find((c) => c.d === 0)!;
  await enter(page, open.i, wrongDigit(solution, open.i));
  await expect(lives(page)).toHaveAccessibleName("1 life left");
  await expect(hint(page)).toBeDisabled();
  expect((await readBoard(page)).filter((c) => c.hint)).toHaveLength(7);

  // Another, asked of the server anyway (the page's own call, again, with the count at seven), is refused.
  const last = asked as import("@playwright/test").Request | null;
  expect(last).not.toBeNull();
  const { authorization } = await last!.allHeaders();
  const again = await page.request.post(last!.url(), { headers: { authorization: authorization! }, data: { hints: 7 } });
  expect(await again.json()).toMatchObject({ ok: false, error: "illegal" });

  await page.reload();
  await expect(page.getByRole("group", { name: "Nine Lives" })).toBeVisible();
  await expect(lives(page)).toHaveAccessibleName("1 life left");
  await expect(hint(page)).toBeDisabled();
  // What was wrong has gone; the same wrong number again isn't sent, and costs nothing.
  await expect(cell(page, open.i)).toHaveAttribute("aria-label", /empty$/);
  const sent: string[] = [];
  page.on("request", (r) => {
    if (r.url().includes("/moves")) sent.push(r.postData() ?? "");
  });
  await cell(page, open.i).click();
  await expect(page.locator(`.nl-key[data-key="${wrongDigit(solution, open.i)}"]`)).toBeDisabled();
  await page.keyboard.press(String(wrongDigit(solution, open.i)));
  await page.waitForTimeout(1500);
  expect(sent).toEqual([]);
  await expect(lives(page)).toHaveAccessibleName("1 life left");
  await closeAll(ada.context);
});

test("Nine Lives: Pencil tests an idea, never sent or checked, kept through leaving; Clear wipes it", async ({ browser }) => {
  const pip = await newPlayer(browser, "Pip");
  const { page } = pip;
  const solution = await openToday(page);
  const open = (await readBoard(page)).filter((c) => c.d === 0).map((c) => c.i);
  const sent: string[] = [];
  page.on("request", (r) => {
    const body = r.url().includes("/moves") ? (r.postData() ?? "") : "";
    if (body.includes('"k"')) sent.push(body);
  });
  const pencil = page.getByRole("button", { name: "Pencil", exact: true });
  await pencil.click();
  await expect(pencil).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".nl-line")).toHaveText("Pencil isn't checked.");
  // Seven first, whatever the day's puzzle: the key a tip once covered.
  for (const [k, i] of open.slice(0, 4).entries()) {
    const d = k === 0 ? 7 : wrongDigit(solution, i);
    await cell(page, i).click();
    await page.getByRole("button", { name: `Pencil ${d}`, exact: true }).click();
    await expect(cell(page, i)).toHaveAttribute("aria-label", new RegExp(`, pencil ${d}$`));
  }
  await expect(page.locator(".nl-line, .tip")).toHaveCount(0);
  await page.waitForTimeout(600);
  await page.screenshot({ path: test.info().outputPath("nine-lives-pencil.png") });
  await scan(page, "Nine Lives pencil");
  await expect(lives(page)).toHaveAccessibleName("9 lives left");

  // Off to the Dish and back, and a reload: still there.
  await page.getByRole("button", { name: "Dish" }).first().click();
  await page.getByRole("button", { name: "Play Nine Lives" }).click();
  await expect(cell(page, open[0]!)).toHaveAttribute("aria-label", /, pencil \d$/);
  await page.waitForTimeout(2500);
  await page.reload();
  await expect(cell(page, open[1]!)).toHaveAttribute("aria-label", /, pencil \d$/);
  expect(sent).toEqual([]);

  // Pencil off: a number plays in a pencilled cell, checked, and takes the pencil's place.
  await enter(page, open[0]!, solution[open[0]!]!);
  expect(sent).toHaveLength(1);
  await pencil.click();
  await page.getByRole("button", { name: "Clear pencil" }).click();
  await expect(page.locator(".nl-cell .nl-pencil-digit")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Clear pencil" })).toBeDisabled();
  await closeAll(pip.context);
});

test("Nine Lives with reduced motion: a wrong number shows as long, then just goes", async ({ browser }) => {
  const rue = await newPlayer(browser, "Rue", { context: { reducedMotion: "reduce" } });
  const { page } = rue;
  const solution = await openToday(page);
  const i = (await readBoard(page)).find((c) => c.d === 0)!.i;
  await enter(page, i, wrongDigit(solution, i));
  // Its time is an animation's, which reduced motion must not cut short.
  await page.waitForTimeout(600);
  await expect(cell(page, i)).toHaveAttribute("aria-label", /, wrong$/, { timeout: 100 });
  await expect(cell(page, i)).toHaveAttribute("aria-label", /empty$/);
  await closeAll(rue.context);
});

/** A start from an older app: the page's own start, with the rules that app asks for. */
const startAs = (page: import("@playwright/test").Page, rules: string | null) =>
  page.route(/\/v1\/daily\/nine-lives\/start/, (route) => route.continue({ postData: rules ? JSON.stringify({ rules }) : "" }));

test("Nine Lives: a run an older app began plays by that app's rules in the browser", async ({ browser }) => {
  for (const rules of ["lives", null]) {
    const bea = await newPlayer(browser, "Bea");
    const { page } = bea;
    await startAs(page, rules);
    const solution = await openToday(page);
    await page.unroute(/\/v1\/daily\/nine-lives\/start/);
    // Opened again by the browser itself, which asks for nine: still the run's own rules.
    await page.reload();
    await expect(page.getByRole("group", { name: "Nine Lives" })).toBeVisible();
    const i = (await readBoard(page)).find((c) => c.d === 0)!.i;
    if (rules === "lives") {
      await expect(lives(page)).toHaveAccessibleName("3 lives left");
      await hint(page).click();
      await expect(hint(page)).toHaveAccessibleName("Hint, 2 left");
      await expect(lives(page)).toHaveAccessibleName("3 lives left");
    } else {
      await expect(lives(page)).toHaveCount(0);
      await expect(hint(page)).toHaveAccessibleName("Hint");
      await cell(page, i).click();
      await page.keyboard.press(String(wrongDigit(solution, i)));
      await page.waitForTimeout(1500);
      await expect(cell(page, i)).not.toHaveAttribute("aria-label", /wrong/);
    }
    await closeAll(bea.context);
  }
});

test("Nine Lives: an older app that opens a nine run puts it back on the first rules", async ({ browser }) => {
  for (const rules of ["lives", null]) {
    const dot = await newPlayer(browser, "Dot");
    const { page } = dot;
    const solution = await openToday(page);
    const i = (await readBoard(page)).find((c) => c.d === 0)!.i;
    await enter(page, i, solution[i]!);
    await startAs(page, rules);
    await page.reload();
    await expect(page.getByRole("group", { name: "Nine Lives" })).toBeVisible();
    await expect(lives(page)).toHaveCount(0);
    await page.unroute(/\/v1\/daily\/nine-lives\/start/);
    await page.reload();
    await expect(cell(page, i)).toHaveAttribute("aria-label", new RegExp(`, ${solution[i]}$`));
    await expect(lives(page)).toHaveCount(0);
    await closeAll(dot.context);
  }
});
