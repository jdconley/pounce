import { describe, expect, test } from "vitest";

import { othersAround, seatKeys } from "../src/table/seat-names";
import { phoneRing, ringAngle, ringSpots, tvRing, type Ring } from "../src/ui/ring";
import { spotsFor as tvSpots } from "../src/ui/tv/tv-lobby";
import { lobbySeats } from "../src/ui/tv/tv-model";

import type { RoomView } from "@pounce/play-api/protocol";

type Seat = RoomView["seats"][number];
const open: Seat = { kind: "open", yours: false, presence: null };
const closed: Seat = { kind: "closed", yours: false, presence: null };
const bot: Seat = { kind: "bot", yours: false, presence: null };
const human = (name: string, yours = false): Seat => ({ kind: "human", person: { id: name, name, cat: 1 }, yours, presence: "awake" });

const RING: Ring = { cx: 0.5, cy: 0.5, rx: 0.4, ry: 0.3 };

/** Which side of the centre a spot is on: "bottom", "left", "top", "right", or a mix. */
function side([x, y]: [number, number]): string {
  const v = Math.abs(y - 0.5) < 1e-6 ? "" : y > 0.5 ? "bottom" : "top";
  const h = Math.abs(x - 0.5) < 1e-6 ? "" : x < 0.5 ? "left" : "right";
  return [v, h].filter(Boolean).join("-");
}

describe("the rug is the table (ring.ts)", () => {
  test("four seats: you at the bottom, the next player on your left, across at the top, the one before you on your right", () => {
    const spots = ringSpots(4, 0, RING);
    expect(spots).toEqual([
      [0.5, 0.8],
      [0.1, 0.5],
      [0.5, 0.2],
      [0.9, 0.5],
    ]);
    expect(spots.map(side)).toEqual(["bottom", "left", "top", "right"]);
  });

  test("the viewer's seat turns to the bottom, and play still goes clockwise from it", () => {
    // Seat 2 is mine: 3 on my left, 0 across, 1 on my right.
    expect(ringSpots(4, 2, RING).map(side)).toEqual(["top", "right", "bottom", "left"]);
    expect(ringSpots(4, 3, RING).map(side)).toEqual(["left", "top", "right", "bottom"]);
  });

  test("two seats face each other; three make a triangle with you at its point", () => {
    expect(ringSpots(2, 0, RING).map(side)).toEqual(["bottom", "top"]);
    expect(ringSpots(2, 1, RING).map(side)).toEqual(["top", "bottom"]);
    expect(ringSpots(3, 0, RING).map(side)).toEqual(["bottom", "top-left", "top-right"]);
  });

  test("five and six go clockwise round from the bottom, evenly", () => {
    expect(ringSpots(5, 0, RING).map(side)).toEqual(["bottom", "bottom-left", "top-left", "top-right", "bottom-right"]);
    expect(ringSpots(6, 0, RING).map(side)).toEqual(["bottom", "bottom-left", "top-left", "top", "top-right", "bottom-right"]);
    for (const n of [2, 3, 4, 5, 6, 7, 10]) {
      const angles = Array.from({ length: n }, (_, k) => ringAngle(k, 0, n));
      expect(angles[0]).toBe(90);
      for (let k = 1; k < n; k++) expect(angles[k]! - angles[k - 1]!).toBeCloseTo(360 / n);
    }
  });

  test("with no seat of yours, the first seat shown is at the bottom", () => {
    expect(ringSpots(4, 0, RING)[0]).toEqual([0.5, 0.8]);
  });

  test("the phone's and the TV's rings keep every seat inside the rug box", () => {
    for (const n of [2, 3, 4, 5, 6, 7, 8, 9, 10]) {
      for (const [x, y] of ringSpots(n, 0, phoneRing(n))) {
        expect(x).toBeGreaterThanOrEqual(0.09);
        expect(x).toBeLessThanOrEqual(0.91);
        expect(y).toBeGreaterThanOrEqual(0.12);
        expect(y).toBeLessThanOrEqual(0.88);
      }
    }
    for (const n of [2, 3, 4, 5, 6]) {
      expect(tvSpots(n)).toEqual(ringSpots(n, 0, tvRing(n)));
      expect(side(tvSpots(n)[0]!)).toBe("bottom");
    }
    // Purrtrait's ten still sit in two rows on the TV.
    expect(new Set(tvSpots(10).map(([, y]) => y)).size).toBe(2);
  });
});

describe("opponents across the top, in play order from your left (iOS)", () => {
  const four = [human("Bo"), bot, human("Ada", true), human("Cy")];

  test("from seat 2 of four: 3, then 0, then 1", () => {
    expect(othersAround(four, 2)).toEqual([3, 0, 1]);
    expect(othersAround(four, 0)).toEqual([1, 2, 3]);
    expect(othersAround(four, 3)).toEqual([0, 1, 2]);
  });

  test("no seat (a spectator, a shared phone between turns): seat 0 first", () => {
    expect(othersAround(four, null)).toEqual([0, 1, 2, 3]);
  });

  test("open and closed seats are skipped", () => {
    expect(othersAround([human("Ada", true), closed, bot, open, human("Bo")], 4)).toEqual([0, 2]);
  });
});

describe("seat keys follow who sits there", () => {
  test("a swap moves each key with its cat", () => {
    const before = seatKeys([human("Ada"), bot, human("Bo"), open]);
    const after = seatKeys([human("Bo"), bot, human("Ada"), open]);
    expect(after).toEqual([before[2], before[1], before[0], before[3]]);
    expect(new Set(before).size).toBe(4);
  });

  test("House Cats and open seats by their order among their kind", () => {
    expect(seatKeys([bot, open, bot, open])).toEqual(["bot:0", "open:0", "bot:1", "open:1"]);
  });

  test("the TV's lobby keys its seats the same way, so swapped cats glide there too", () => {
    const room = (seats: Seat[]) => ({ code: "BCDFG", name: "T", status: "lobby", youAreHost: false, seats, game: null }) as RoomView;
    const a = lobbySeats(room([human("Ada"), closed, human("Bo")]));
    const b = lobbySeats(room([human("Bo"), closed, human("Ada")]));
    expect(b.map((s) => s.key)).toEqual([a[1]!.key, a[0]!.key]);
  });
});
