import { describe, expect, test } from "vitest";

import { bwLayout, lastSpot, MIN_SHOW, type BwLayout } from "../src/table/bw-layout";
import { othersInOrder } from "../src/table/bw-model";
import { pawRect } from "../src/table/ct-layout";

import type { Rect } from "../src/table/drag";

const NONE = { top: 0, right: 0, bottom: 0, left: 0 };
const PHONE = { top: 47, right: 0, bottom: 34, left: 0 };
const SCREENS: [string, number, number, typeof NONE][] = [
  ["iPhone SE", 320, 568, NONE],
  ["iPhone 15", 393, 852, PHONE],
  ["phone sideways", 852, 393, { top: 0, right: 47, bottom: 21, left: 47 }],
  ["iPad portrait", 768, 1024, NONE],
  ["iPad sideways", 1024, 768, NONE],
  ["laptop", 1440, 900, NONE],
  ["monitor", 2560, 1440, NONE],
];

const overlaps = (a: Rect, b: Rect, slack = 0) => a.x + slack < b.x + b.w && b.x + slack < a.x + a.w && a.y + slack < b.y + b.h && b.y + slack < a.y + a.h;
/** A card's box at its pose: a scaled card shrinks about its centre. */
const cardBox = (L: BwLayout, p: { x: number; y: number; s?: number }): Rect => {
  const s = p.s ?? 1;
  return { x: p.x + (L.cw * (1 - s)) / 2, y: p.y + (L.ch * (1 - s)) / 2, w: L.cw * s, h: L.ch * s };
};

function layoutFor(W: number, H: number, insets: typeof NONE, seats: number, hand: number, extra: Partial<Parameters<typeof bwLayout>[0]> = {}) {
  return bwLayout({ width: W, height: H, insets, me: 0, others: othersInOrder({ seats }, 0), hand, ...extra });
}

describe("the Birdwatch table fits every screen", () => {
  for (const [name, W, H, insets] of SCREENS) {
    for (const seats of [4, 5, 6]) {
      for (const hand of [9, 10, 15, 17]) {
        test(`${name}, ${seats} players, ${hand} cards`, () => {
          const L = layoutFor(W, H, insets, seats, hand);
          // Every card on screen, clear of the safe areas (a fan's tilt may graze the side by a few px).
          for (const p of L.hand) {
            const b = cardBox(L, p);
            expect(b.x).toBeGreaterThanOrEqual(insets.left - 6);
            expect(b.x + b.w).toBeLessThanOrEqual(W - insets.right + 6);
            expect(b.y + b.h).toBeLessThanOrEqual(H - insets.bottom + 4);
          }
          // Each card's corner shows under the next in its row.
          const rows = new Map<number, number[]>();
          for (const p of L.hand) rows.set(Math.round(p.y / 20), [...(rows.get(Math.round(p.y / 20)) ?? []), p.x]);
          for (const xs of rows.values()) {
            const sorted = [...xs].sort((a, b) => a - b);
            for (let i = 1; i < sorted.length; i++) expect(sorted[i]! - sorted[i - 1]!).toBeGreaterThanOrEqual(MIN_SHOW - 6);
          }
          // Seats never overlap each other, the paw, the strip or the panel.
          const rects = [...L.seatRects.values()];
          for (let i = 0; i < rects.length; i++) {
            for (let j = i + 1; j < rects.length; j++) expect(overlaps(rects[i]!, rects[j]!, 4), `seats ${i} and ${j}`).toBe(false);
            expect(overlaps(rects[i]!, L.panel), `seat ${i} and the panel`).toBe(false);
            expect(overlaps(rects[i]!, L.strip), `seat ${i} and the strip`).toBe(false);
            expect(overlaps(rects[i]!, pawRect(W, insets)), `seat ${i} and the paw`).toBe(false);
          }
          // The sill has room for a trick, and its cards stay inside it.
          expect(L.sill.w).toBeGreaterThan(L.cw * L.sillScale * 1.4);
          expect(L.sill.h).toBeGreaterThan(L.ch * L.sillScale * 1.4);
          for (const p of L.slots.values()) {
            const b = cardBox(L, p);
            expect(b.x).toBeGreaterThanOrEqual(L.sill.x - 2);
            expect(b.x + b.w).toBeLessThanOrEqual(L.sill.x + L.sill.w + 2);
          }
          // The strip and the panel sit above the hand.
          expect(L.panel.y + L.panel.h).toBeLessThanOrEqual(L.handRect.y + 2);
          expect(L.strip.y + L.strip.h).toBeLessThanOrEqual(L.panel.y + 2);
          expect(L.panel.h).toBeGreaterThanOrEqual(90);
        });
      }
    }
  }

  test("on the smallest phones six players' cats stay big beside the paw", () => {
    expect(layoutFor(375, 667, NONE, 6, 10).avatar).toBeGreaterThanOrEqual(54);
    expect(layoutFor(430, 932, PHONE, 6, 10).avatar).toBeGreaterThanOrEqual(60);
  });

  test("17 cards on a 320 px phone go in two rows, big enough to read", () => {
    const L = layoutFor(320, 568, NONE, 5, 17);
    expect(new Set(L.hand.map((p) => Math.round(p.y / 20))).size).toBeGreaterThanOrEqual(2);
    expect(L.cw).toBeGreaterThanOrEqual(48);
  });

  test("a TV places every seat, with the strip on top and the banner at the foot", () => {
    for (const seats of [4, 5, 6]) {
      const L = bwLayout({ width: 1920, height: 1080, insets: NONE, me: null, others: othersInOrder({ seats }, null), hand: 0, tv: true });
      expect(L.seats.size).toBe(seats);
      expect(L.slots.size).toBe(seats);
      const rects = [...L.seatRects.values()];
      for (let i = 0; i < rects.length; i++) {
        for (let j = i + 1; j < rects.length; j++) expect(overlaps(rects[i]!, rects[j]!)).toBe(false);
        expect(overlaps(rects[i]!, L.sill)).toBe(false);
        expect(overlaps(rects[i]!, L.banner)).toBe(false);
        expect(overlaps(rects[i]!, L.strip)).toBe(false);
      }
      expect(L.cw * L.sillScale).toBeGreaterThanOrEqual(84);
    }
  });

  test("the Cards view gives the hand the screen", () => {
    const L = layoutFor(393, 852, PHONE, 4, 10, { cards: true });
    expect(L.seats.size).toBe(0);
    expect(L.cw).toBeGreaterThan(layoutFor(393, 852, PHONE, 4, 10).cw);
    expect(L.panel.y + L.panel.h).toBeLessThanOrEqual(L.handRect.y + 2);
  });
});

/** A plate in the band over the hand: clear of the window, the strip, the hand's cards and the turn pill's row. */
function bandClear(L: BwLayout, plate: Rect, cueY: number) {
  expect(overlaps(plate, L.window), "the window").toBe(false);
  expect(overlaps(plate, L.strip), "the strip").toBe(false);
  expect(plate.y).toBeGreaterThanOrEqual(L.strip.y + L.strip.h);
  for (const p of L.hand) {
    const a = (Math.abs(p.r ?? 0) * Math.PI) / 180;
    const b = cardBox(L, p);
    const w = b.w * Math.cos(a) + b.h * Math.sin(a);
    const h = b.w * Math.sin(a) + b.h * Math.cos(a);
    expect(overlaps(plate, { x: b.x + b.w / 2 - w / 2, y: b.y + b.h / 2 - h / 2, w, h }), "a card in the hand").toBe(false);
  }
  expect(overlaps(plate, { x: L.panel.x, y: cueY - 18, w: L.panel.w, h: 36 }), "the turn pill").toBe(false);
  expect(cueY - 18).toBeGreaterThanOrEqual(L.strip.y + L.strip.h);
  expect(plate.x).toBeGreaterThanOrEqual(L.panel.x);
  expect(plate.x + plate.w).toBeLessThanOrEqual(L.panel.x + L.panel.w);
}

describe("on a phone the last trick waits in the band over the hand", () => {
  // Where origin/main put the strip and the hand (they don't move for the plate): width, cards
  // in hand, the strip, the hand's box, and each card's x, y and turn.
  const MAIN: [number, number, number[], number[], number[][]][] = [
    [320, 2, [10,305.2,300,42], [10,457.2,300,106.8], [[109.3,479.2,-1.6],[153.7,479.2,1.6]]],
    [320, 10, [10,286.1,300,42], [10,438.1,300,125.9], [[10,472.9,-14.4],[37,468.3,-11.2],[64,464.6,-8],[91,461.9,-4.8],[118,460.1,-1.6],[145,460.1,1.6],[172,461.9,4.8],[199,464.6,8],[226,468.3,11.2],[253,472.9,14.4]]],
    [375, 2, [10,380.3,355,42], [10,539.3,355,123.7], [[127.9,564.1,-1.6],[180.1,564.1,1.6]]],
    [375, 10, [10,357.8,355,42], [10,516.8,355,146.2], [[10,556.7,-14.4],[42,551.2,-11.2],[74,546.9,-8],[106,543.7,-4.8],[138,541.6,-1.6],[170,541.6,1.6],[202,543.7,4.8],[234,546.9,8],[266,551.2,11.2],[298,556.7,14.4]]],
    [390, 2, [10,503.4,370,42], [10,677.4,370,128.6], [[132.7,703,-1.6],[187.3,703,1.6]]],
    [390, 10, [10,480,370,42], [10,654,370,152], [[10,695.3,-14.4],[43.3,689.6,-11.2],[76.7,685.1,-8],[110,681.8,-4.8],[143.3,679.6,-1.6],[176.7,679.6,1.6],[210,681.8,4.8],[243.3,685.1,8],[276.7,689.6,11.2],[310,695.3,14.4]]],
    [430, 2, [10,565.3,410,42], [10,753.3,410,140.7], [[146.5,780.9,-1.6],[206.5,780.9,1.6]]],
    [430, 10, [10,539.5,410,42], [10,727.5,410,166.5], [[10,772.4,-14.4],[47,766.2,-11.2],[84,761.2,-8],[121,757.5,-4.8],[158,755.1,-1.6],[195,755.1,1.6],[232,757.5,4.8],[269,761.2,8],[306,766.2,11.2],[343,772.4,14.4]]],
  ];
  const SIZES: [number, number, typeof NONE][] = [
    [320, 568, NONE],
    [375, 667, NONE],
    [390, 844, PHONE],
    [430, 932, PHONE],
  ];
  for (const [W, H, insets] of SIZES) {
    for (const seats of [4, 5, 6]) {
      for (const hand of [2, 10]) {
        test(`${W} wide, ${seats} players, ${hand} cards`, () => {
          const L = layoutFor(W, H, insets, seats, hand);
          const last = L.last;
          expect(last, "a plate").not.toBeNull();
          if (!last) return;
          expect(last.cueY, "in the band").not.toBeUndefined();
          if (W >= 375) expect(last.w).toBeGreaterThanOrEqual(30);
          bandClear(L, last.plate, last.cueY!);
          // The pill moves no further than it must: its row against the plate's edge.
          expect(Math.min(Math.abs(last.cueY! + 18 + 6 - last.plate.y), Math.abs(last.plate.y + last.plate.h + 6 + 18 - last.cueY!))).toBeLessThanOrEqual(1);
          // The strip and the hand where they were.
          const [, , strip, handRect, poses] = MAIN.find(([w, n]) => w === W && n === hand)!;
          const r = (v: number) => Math.round(v * 10) / 10;
          expect([L.strip.x, L.strip.y, L.strip.w, L.strip.h].map(r)).toEqual(strip);
          expect([L.handRect.x, L.handRect.y, L.handRect.w, L.handRect.h].map(r)).toEqual(handRect);
          expect(L.hand.map((p) => [r(p.x), r(p.y), r(p.r ?? 0)])).toEqual(poses);
        });
      }
    }
  }
});

describe("the last trick waits in the sky or over the hand, clear of everything", () => {
  // Phones (no insets, and a notch's), iPads both ways, laptops and a desktop: with 4, 5 and 6
  // players and a full hand or a nearly empty one.
  const LAST_SCREENS: [string, number, number, typeof NONE][] = [
    ["phone 375 x 667", 375, 667, NONE],
    ["phone 390 x 844", 390, 844, PHONE],
    ["phone 430 x 932", 430, 932, PHONE],
    ["phone sideways", 852, 393, { top: 0, right: 47, bottom: 21, left: 47 }],
    ["iPad mini portrait", 768, 1024, NONE],
    ["iPad portrait", 1024, 1366, NONE],
    ["iPad landscape", 1366, 1024, NONE],
    ["laptop 1280 x 800", 1280, 800, NONE],
    ["laptop 1366 x 768", 1366, 768, NONE],
    ["laptop 1440 x 900", 1440, 900, NONE],
    ["desktop", 1920, 1080, NONE],
  ];
  const inside = (b: Rect, r: Rect, pad = 0) => b.x >= r.x + pad - 0.01 && b.y >= r.y + pad - 0.01 && b.x + b.w <= r.x + r.w - pad + 0.01 && b.y + b.h <= r.y + r.h - pad + 0.01;
  const grow = (r: Rect, by: number): Rect => ({ x: r.x - by, y: r.y - by, w: r.w + 2 * by, h: r.h + 2 * by });
  for (const [name, W, H, insets] of LAST_SCREENS) {
    for (const seats of [4, 5, 6]) {
      for (const hand of [2, 10]) {
        test(`${name}, ${seats} players, ${hand} cards`, () => {
          const L = layoutFor(W, H, insets, seats, hand);
          const last = L.last;
          expect(last, "a place for the last trick").not.toBeNull();
          if (!last) return;
          // Smaller than a card on the sill, big enough to read.
          expect(last.w).toBeLessThanOrEqual(L.cw * L.sillScale * 0.85 + 0.01);
          expect(last.w).toBeGreaterThanOrEqual(26);
          expect(last.scale).toBeCloseTo(last.w / L.cw, 5);
          // Side by side, or overlapped no more than leaves every numeral and toy showing.
          expect(last.step / last.w).toBeGreaterThanOrEqual(0.6);
          expect(Math.abs(last.step / last.w - 1.06) < 0.03 || Math.abs(last.step / last.w - 0.62) < 0.03).toBe(true);
          // A face is half a card across; the winner's card sits 8% of a card higher.
          expect(Math.abs(last.face - last.w * 0.5)).toBeLessThanOrEqual(0.5);
          expect(Math.abs(last.lift - last.h * 0.08)).toBeLessThanOrEqual(0.5);
          // Each card and its face (lifted, if it won) on the plate, inside its padding.
          let right = -Infinity;
          for (let i = 0; i < seats; i++) {
            for (const won of [false, true]) {
              const { pose, face } = lastSpot(last, L.cw, L.ch, i, won);
              const card = cardBox(L, pose);
              expect(card.w).toBeCloseTo(last.w, 5);
              const disc = { x: face.x - last.face / 2, y: face.y - last.face / 2, w: last.face, h: last.face };
              expect(inside(card, last.plate, 5.5), `card ${i}`).toBe(true);
              expect(inside(disc, last.plate, 5.5), `face ${i}`).toBe(true);
              // Over its card's top edge, by about 15% of the face; centred on it.
              expect(disc.y + disc.h - card.y).toBeCloseTo(last.face * 0.15, 5);
              expect(face.x).toBeCloseTo(card.x + card.w / 2, 5);
              // In play order, left to right, each drawn over the one before.
              expect(pose.z).toBe(10 + i);
              if (!won) {
                expect(card.x).toBeGreaterThan(right - last.w);
                right = card.x + card.w;
              }
            }
          }
          const plate = last.plate;
          if (last.cueY !== undefined) {
            bandClear(L, plate, last.cueY);
            return;
          }
          // In the sky: inside the window's frame, clear of the sill, the trump badge, every cat
          // (its name, count and sign over its corner) and the paw.
          const sky = { x: L.window.x + 11, y: L.window.y + 11, w: L.window.w - 22, h: L.window.h - 22 };
          expect(inside(plate, sky), "in the sky").toBe(true);
          expect(overlaps(plate, grow(L.sill, 6)), "the sill").toBe(false);
          expect(overlaps(plate, grow(L.trump, 6)), "the trump badge").toBe(false);
          for (const [s, r] of L.seatRects) expect(overlaps(plate, { x: r.x, y: r.y - L.avatar * 0.16, w: r.w, h: r.h + L.avatar * 0.16 }), `seat ${s}`).toBe(false);
          expect(overlaps(plate, L.menu), "the paw").toBe(false);
          // Centred over the sill where that has room for it (a tall iPad's sky, or one with no cat at the top).
          const centred = Math.abs(plate.x + plate.w / 2 - (L.sill.x + L.sill.w / 2)) <= 1;
          if (W === 1024 && H === 1366) expect(centred).toBe(true);
          if (seats === 5 && [1366, 1920].includes(W) && H > 900) expect(centred).toBe(true);
          // On an iPad, a laptop or a desktop, cards a family reads across the table.
          if (Math.min(W, H) >= 768 && W >= 1024) expect(last.w).toBeGreaterThanOrEqual(56);
        });
      }
    }
  }

  test("nothing shrinks or moves for it: the sill keeps its size", () => {
    for (const seats of [4, 5, 6]) {
      for (const [W, H, insets] of [
        [375, 667, NONE],
        [430, 932, PHONE],
        [1024, 1366, NONE],
        [1366, 1024, NONE],
        [1440, 900, NONE],
        [1920, 1080, NONE],
      ] as const)
        expect(layoutFor(W, H, insets, seats, 10).sillScale).toBeCloseTo(0.9);
    }
  });

  test("a TV and the Cards view have none", () => {
    expect(bwLayout({ width: 1920, height: 1080, insets: NONE, me: null, others: othersInOrder({ seats: 4 }, null), hand: 0, tv: true }).last).toBeNull();
    expect(layoutFor(393, 852, PHONE, 4, 10, { cards: true }).last).toBeNull();
  });
});
