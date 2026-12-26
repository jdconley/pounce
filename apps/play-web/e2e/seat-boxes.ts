import { expect, type Page } from "@playwright/test";

import type { RoomView } from "@pounce/play-api/protocol";

/**
 * The other players' seats on a phone's table, measured in the page: every cat, count, badge and
 * name tag, against every other seat's, the paw's and the screen's edges.
 */
export const ME = "11111111-1111-4111-8111-111111111111";

/** The screens every table is checked on; `text` is the root font in px (26 is the largest). */
export const SEAT_SIZES = [
  { name: "se", viewport: { width: 375, height: 667 }, text: 16 },
  { name: "se-largest-text", viewport: { width: 375, height: 667 }, text: 26 },
  { name: "pro-max", viewport: { width: 430, height: 932 }, text: 16 },
  { name: "pro-max-largest-text", viewport: { width: 430, height: 932 }, text: 26 },
  { name: "sideways", viewport: { width: 844, height: 390 }, text: 16 },
  { name: "ipad", viewport: { width: 820, height: 1180 }, text: 16 },
  { name: "ipad-largest-text", viewport: { width: 820, height: 1180 }, text: 26 },
  { name: "ipad-landscape", viewport: { width: 1180, height: 820 }, text: 16 },
  { name: "ipad-landscape-largest-text", viewport: { width: 1180, height: 820 }, text: 26 },
];

/** Long names (20 characters is the most), and everything a seat can wear: a House Cat, a weak link. */
const NAMES = ["Bartholomew", "Wilhelmina Fitzgerald".slice(0, 20), "Maximilian", "Great Aunt Josephine", "Christopher"];

/** This player and `n - 1` others with long names, the last with a lost connection. */
export function longNames(n: number): RoomView["seats"] {
  return [
    { kind: "human", person: { id: ME, name: "Ada", cat: 1 }, yours: true, presence: "awake" },
    ...Array.from({ length: n - 1 }, (_, i): RoomView["seats"][number] => ({
      kind: "human",
      person: { id: `22222222-2222-4222-8222-22222222222${i}`, name: NAMES[i % NAMES.length]!, cat: (i + 2) % 6 },
      yours: false,
      presence: "awake",
      ...(i === n - 2 ? { link: "lost" as const } : i === 0 ? { link: "weak" as const } : {}),
    })),
  ];
}

/** The page at `size`, with the reader's text size. */
export async function sized(page: Page, size: (typeof SEAT_SIZES)[number]) {
  await page.setViewportSize(size.viewport);
  await page.addInitScript((px) => addEventListener("DOMContentLoaded", () => (document.documentElement.style.fontSize = `${px}px`)), size.text);
}

/** Checks that `n` other seats are drawn, and that nothing of theirs is over anything it shouldn't be. */
export async function seatsApart(page: Page, n: number) {
  await expect(page.locator(".avatar-at .name-tag")).toHaveCount(n);
  // Everything where it stays: a seat glides to its place, a tag pops in.
  await page.evaluate(() => new Promise((r) => setTimeout(() => requestAnimationFrame(() => requestAnimationFrame(r)), 700)));
  const problems = await page.evaluate(() => {
    type Part = { seat: number; kind: string; what: string; x: number; y: number; r: number; b: number };
    const of = (el: Element, seat: number, kind: string): Part => {
      const q = el.getBoundingClientRect();
      return { seat, kind, what: `${kind} ${seat} ${(el.textContent ?? "").trim()}`, x: q.left, y: q.top, r: q.right, b: q.bottom };
    };
    const kinds = { cat: ".ring", tag: ".name-tag", count: ".count", badge: ".badge", laid: ".laid", link: ".link", pickled: ".pickled-tag", sign: ".bw-sign", dealer: ".bw-dealer" };
    const parts = [...document.querySelectorAll(".avatar-at")].flatMap((seat, i) => Object.entries(kinds).flatMap(([kind, q]) => [...seat.querySelectorAll(q)].map((el) => of(el, i, kind))));
    const paw = of(document.querySelector("#table-menu")!, -1, "paw");
    const switches = [...document.querySelectorAll("#view-switch")].map((el) => of(el, -2, "switch"));
    const hit = (a: Part, b: Part) => Math.min(a.r, b.r) - Math.max(a.x, b.x) > 0.5 && Math.min(a.b, b.b) - Math.max(a.y, b.y) > 0.5;
    const out: string[] = [];
    const all = [...parts, paw, ...switches];
    all.forEach((a, i) => {
      if (a.x < -0.5 || a.y < -0.5 || a.r > innerWidth + 0.5) out.push(`${a.what} off the screen`);
      for (const b of all.slice(i + 1)) {
        // A seat's own badges sit on its cat, its name over the cat's foot, and "Pickled" across the cat's top.
        const own = a.seat === b.seat;
        if (own && [a.kind, b.kind].some((k) => k === "cat" || k === "pickled")) continue;
        if (hit(a, b)) out.push(`${a.what} on ${b.what}`);
      }
    });
    // A name that doesn't fit ends in an ellipsis, with enough of it left to know who it is.
    for (const el of document.querySelectorAll<HTMLElement>(".avatar-at .name-tag")) {
      const s = getComputedStyle(el);
      if (s.textOverflow !== "ellipsis" || s.overflowX !== "hidden" || s.whiteSpace !== "nowrap") out.push(`${el.textContent} is cut without an ellipsis`);
      if (el.scrollHeight > el.clientHeight + 1) out.push(`${el.textContent}'s letters are cut off`);
      const room = el.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight);
      if (el.scrollWidth > el.clientWidth && room < parseFloat(s.fontSize) * 3) out.push(`${el.textContent} has room for ${(room / parseFloat(s.fontSize)).toFixed(1)} em only`);
      if (parseFloat(s.fontSize) < 11) out.push(`${el.textContent} is ${s.fontSize}`);
    }
    return out;
  });
  expect(problems).toEqual([]);
}
