/**
 * Where everything sits on a Birdwatch table (design §5.2): the other cats around the window, the
 * sill with the trick in the middle (each card in front of the cat that played it), the score
 * strip, the panel for this step (bid, trump, nest, the cue), and the hand. Pure geometry from the
 * screen's size and what is on it, like ct-layout.ts: tested without a browser, computed once per
 * change, never per frame.
 */
import { fan, pawRect, seatTagOf, TV, TV_H, TV_MENU, TV_W, bannerRoomOf, tvMap, type Insets, type SeatTag } from "./ct-layout";

import type { Rect } from "./drag";
import type { Pose } from "./motion";

export type BwInput = {
  width: number;
  height: number;
  insets: Insets;
  /** The seat whose hand this is (bottom of the screen), or null for a TV or a spectator. */
  me: number | null;
  /** Every other seat, in play order from `me`'s left (bw-model `othersInOrder`). */
  others: number[];
  /** Cards in the hand on show. */
  hand: number;
  /** A TV across the room: no hand, sized for the couch. */
  tv?: boolean;
  /** The phone's Cards view while a TV shows the table: no window or sill, a bigger hand. */
  cards?: boolean;
  /** The reader's text size against the default (the root font over 16 px). */
  text?: number;
};

export type BwLayout = {
  landscape: boolean;
  /** A card's size at scale 1 (the hand's). */
  cw: number;
  ch: number;
  avatar: number;
  /** Each other seat: its cat's centre, and the box its cat, name and sign take. */
  seats: Map<number, { x: number; y: number }>;
  seatRects: Map<number, Rect>;
  /** How the seats' name tags are drawn. Null on a TV, whose CSS sizes them. */
  seatTag: SeatTag | null;
  /** The window the cats sit around, and the sill inside it where the trick lands. */
  window: Rect;
  sill: Rect;
  /** Where each seat's card lands on the sill (mine too), at `sillScale`. */
  slots: Map<number, Pose>;
  sillScale: number;
  /** The trump badge and the high bid, in the sill's corner. */
  trump: Rect;
  /** The score strip: one chip per side. Stacked down a column when `stripColumn`. */
  strip: Rect;
  stripColumn: boolean;
  /** This step's controls (bid, trump, nest) or the cue line. */
  panel: Rect;
  hand: Pose[];
  handRect: Rect;
  /** TV only: where "<Name>'s turn" sits. On a phone, the panel's cue line. */
  banner: Rect;
  bannerRoom: Rect;
  /** TV only: the menu's corner. On a phone, the paw's (top right). */
  menu: Rect;
  centre: { x: number; y: number };
  /**
   * Where the last trick waits after it leaves the sill (a phone's or a laptop's table only): a
   * row of its cards in the clearest part of the sky, clear of every cat and of the sill. Null on
   * a TV, in the Cards view, and where the sky has no room for it (the trick then sweeps to its
   * winner).
   */
  last: BwLast | null;
};

export type BwLast = {
  /** The plate behind the row: one button round the cards and their faces. */
  plate: Rect;
  /** A card's size on it, and its scale of the hand's card. */
  w: number;
  h: number;
  scale: number;
  /** From one card's left edge to the next's (play order, left to right). */
  step: number;
  /** A cat's face over its card, across; the winner's card and face sit `lift` higher. */
  face: number;
  lift: number;
  /** In the band over the hand: where the turn pill's middle sits, clear of the plate. */
  cueY?: number;
};

const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);

/** The least of a card that shows under the next in the hand: its numeral's corner. */
export const MIN_SHOW = 24;

/**
 * The hand's poses: one fan when it fits with each card's corner showing, else two rows (the
 * nest's 17 cards on a small phone), the back row's corners above the front row.
 */
export function handPoses(n: number, centreX: number, baseY: number, cw: number, ch: number, maxWidth: number, twoRows = false): { poses: Pose[]; rows: 1 | 2 } {
  const minStep = Math.max(MIN_SHOW, cw * 0.36);
  if (n <= 1 || (!twoRows && (n - 1) * minStep + cw <= maxWidth)) return { poses: fan(n, centreX, baseY, cw, ch, maxWidth), rows: 1 };
  const back = Math.ceil(n / 2);
  const front = n - back;
  const lift = ch * 0.46;
  const top = fan(back, centreX, baseY - lift, cw, ch, maxWidth).map((p) => ({ ...p, r: (p.r ?? 0) * 0.5, z: 100 + (p.z ?? 0) - 100 }));
  const bottom = fan(front, centreX, baseY, cw, ch, maxWidth).map((p, i) => ({ ...p, r: (p.r ?? 0) * 0.5, z: 200 + i }));
  return { poses: [...top, ...bottom], rows: 2 };
}

/** The widest a hand's cards may be for `n` of them to fit `maxWidth` in its rows. */
function cardFor(n: number, maxWidth: number, want: number): number {
  const rows = n > 12 ? 2 : 1;
  const perRow = Math.ceil(n / rows);
  // Each row: one whole card plus a corner of each of the others.
  const fits = (cw: number) => (perRow - 1) * Math.max(MIN_SHOW, cw * 0.36) + cw <= maxWidth;
  let cw = want;
  while (cw > 40 && !fits(cw)) cw -= 2;
  return cw;
}

/**
 * Seats around an ellipse at `angles` (degrees, counter-clockwise from the right, y up), each
 * `seatW` by `seatH`, centred on `c`.
 */
function ring(seats: number[], angles: number[], c: { x: number; y: number }, rx: number, ry: number, avatar: number, seatW: number, seatH: number) {
  const centres = new Map<number, { x: number; y: number }>();
  const rects = new Map<number, Rect>();
  seats.forEach((s, i) => {
    const a = ((angles[i] ?? 0) * Math.PI) / 180;
    const x = c.x + Math.cos(a) * rx;
    // The seat's box is its cat with the name under it: its centre sits a little below the cat's.
    const boxY = c.y - Math.sin(a) * ry;
    const rect = { x: x - seatW / 2, y: boxY - seatH / 2, w: seatW, h: seatH };
    rects.set(s, rect);
    centres.set(s, { x, y: rect.y + avatar / 2 + 4 });
  });
  return { centres, rects };
}

const MIN_AVATAR = 34;
/** What a seat keeps clear of the paw. */
const PAW_GAP = 2;

/** A seat's box for a cat `avatar` wide: the cat, its name under it, its bid sign over its corner. */
const seatBox = (avatar: number) => ({ w: Math.round(avatar * 1.6), h: avatar + 30 });

const anyOverlap = (rects: Rect[], slack = 4): boolean =>
  rects.some((a, i) => rects.some((b, j) => j > i && a.x + slack < b.x + b.w && b.x + slack < a.x + a.w && a.y + slack < b.y + b.h && b.y + slack < a.y + a.h));

/** The sill inside `window`: between the seats beside the centre, below every seat above it. */
function sillAmong(window: Rect, rects: Rect[]): Rect {
  const c = { x: window.x + window.w / 2, y: window.y + window.h / 2 };
  const besides = rects.filter((r) => r.y + r.h > c.y && r.y < c.y);
  const above = rects.filter((r) => !besides.includes(r));
  const left = Math.max(window.x, ...besides.filter((r) => r.x + r.w / 2 < c.x).map((r) => r.x + r.w + 6));
  const right = Math.min(window.x + window.w, ...besides.filter((r) => r.x + r.w / 2 > c.x).map((r) => r.x - 6));
  const top = Math.max(window.y, ...above.map((r) => r.y + r.h + 6));
  return { x: left, y: top, w: Math.max(0, right - left), h: Math.max(0, window.y + window.h - top) };
}

/**
 * The others' seats and the sill they leave. Tries the ring (cats beside the sill and over it),
 * then a row along the window's top, each with cats as big as `avatar0` and smaller, and takes
 * the first that overlaps nothing and leaves the sill room for a trick. A seat that would touch
 * the paw moves just clear of it.
 */
function placeSeats(others: number[], window: Rect, paw: Rect, avatar0: number, cw: number, ch: number, short: boolean) {
  const c = { x: window.x + window.w / 2, y: window.y + window.h / 2 };
  const roomy = (sill: Rect) => sill.w >= cw * 0.42 * 2.3 && sill.h >= ch * 0.42 * 1.95;
  const tryRing = (avatar: number) => {
    const { w, h } = seatBox(avatar);
    const angles = phoneAngles(others.length);
    const { centres, rects } = ring(others, angles, c, Math.max(0, window.w / 2 - w / 2), Math.max(0, window.h / 2 - h / 2), avatar, w, h);
    for (const [s, r] of rects) {
      const left = r.x + r.w - (paw.x - PAW_GAP);
      const down = paw.y + paw.h + PAW_GAP - r.y;
      if (left <= 0 || down <= 0) continue;
      const [dx, dy] = left < down ? [-left, 0] : [0, down];
      const at = centres.get(s)!;
      rects.set(s, { ...r, x: r.x + dx, y: r.y + dy });
      centres.set(s, { x: at.x + dx, y: at.y + dy });
    }
    return { seats: centres, seatRects: rects, angles, avatar, sill: sillAmong(window, [...rects.values()]) };
  };
  const tryRow = (avatar: number) => {
    const { w, h } = seatBox(avatar);
    // Short of the paw, where it is over the window.
    const right = paw.y < window.y + h && paw.x < window.x + window.w ? paw.x - PAW_GAP : window.x + window.w;
    const slot = (right - window.x) / Math.max(others.length, 1);
    const seats = new Map<number, { x: number; y: number }>();
    const seatRects = new Map<number, Rect>();
    others.forEach((s, i) => {
      const x = window.x + slot * (i + 0.5);
      seatRects.set(s, { x: x - w / 2, y: window.y, w, h });
      seats.set(s, { x, y: window.y + avatar / 2 + 4 });
    });
    // Seats in a row point down at the sill from above: left of centre leans left.
    const angles = others.map((_, i) => 180 - (i * 180) / Math.max(others.length - 1, 1));
    const sill = { x: window.x, y: window.y + h + 6, w: window.w, h: Math.max(0, window.h - h - 6) };
    return { seats, seatRects, angles, avatar, sill };
  };
  const sizes: number[] = [];
  for (let a = avatar0; a >= MIN_AVATAR; a -= 4) sizes.push(a);
  // A short window (a phone on its side) seats the cats along its top first.
  const plans = short ? [tryRow, tryRing] : [tryRing, tryRow];
  for (const plan of plans) {
    for (const a of sizes) {
      const p = plan(a);
      if (!anyOverlap([...p.seatRects.values()]) && roomy(p.sill)) return p;
    }
  }
  return tryRow(MIN_AVATAR);
}

/** Angles for a phone's others: from my left, over the top, to my right. */
const phoneAngles = (n: number): number[] => (n === 1 ? [90] : Array.from({ length: n }, (_, i) => 180 - (i * 180) / (n - 1)));

/** Angles for a table seen from outside (a TV): seat 0 at the bottom, then on round to the left. */
const tvAngles = (n: number): number[] => Array.from({ length: n }, (_, i) => 270 - (i * 360) / n);

/** Each seat's card on the sill: towards its cat from the sill's centre, overlapping like a real trick. */
function slotsFor(sill: Rect, seats: { seat: number; angle: number }[], cw: number, ch: number, s: number, spread = 1): Map<number, Pose> {
  const cx = sill.x + sill.w / 2;
  const cy = sill.y + sill.h / 2;
  const out = new Map<number, Pose>();
  // A scaled card shrinks about its centre: its pose is the unscaled card's corner.
  const reachX = Math.max(0, Math.min(cw * s * 0.62 * spread, sill.w / 2 - (cw * s) / 2 - 4));
  const reachY = Math.max(0, Math.min(ch * s * 0.42 * spread, sill.h / 2 - (ch * s) / 2 - 4));
  seats.forEach(({ seat, angle }, i) => {
    const a = (angle * Math.PI) / 180;
    const x = cx + Math.cos(a) * reachX;
    const y = cy - Math.sin(a) * reachY;
    out.set(seat, { x: x - cw / 2, y: y - ch / 2, r: ((seat * 37) % 11) - 5, s, z: 300 + i });
  });
  return out;
}

/** Room round the last trick's row and its faces, inside its plate. */
export const LAST_PAD = 6;
/** Cards side by side, a little apart; or, where that leaves them small, overlapped this much (every numeral and toy still shows). */
const LAST_APART = 1.06;
const LAST_OVER = 0.62;
/** A face is this many card widths across, and overlaps its card's top by this much of itself. */
const LAST_FACE = 0.5;
const LAST_FACE_OVER = 0.15;
/** The winner's card (and its face) sits this much of a card's height above the rest. */
const LAST_LIFT = 0.08;
/** Narrower than this, a card's numeral is hard to read: no plate then (the trick sweeps to its winner). */
const LAST_MIN_W = 26;
// Inside the window's white frame; a gap under or over what the plate keeps clear of, a little
// one beside it (`clear` already has a margin round each), and one over the sill.
const FRAME = 14;
const GAP = 6;
const SIDE = 6;
const OVER_SILL = 10;
const BESIDE_SILL = 10;

/**
 * The last trick's `i`th card (in play order, left to right), lifted if it took the trick: its
 * pose (drawn over the ones before it) and its cat's face's centre, over its top edge.
 */
export function lastSpot(last: BwLast, cw: number, ch: number, i: number, won: boolean): { pose: Pose; face: { x: number; y: number } } {
  const x = last.plate.x + LAST_PAD + i * last.step + last.w / 2;
  const top = last.plate.y + last.plate.h - LAST_PAD - last.h - (won ? last.lift : 0);
  return {
    pose: { x: x - cw / 2, y: top + last.h / 2 - ch / 2, r: 0, s: last.scale, z: 10 + i },
    face: { x, y: top - last.face * (0.5 - LAST_FACE_OVER) },
  };
}

/** The top of a card at `p` (the hand's), turned. */
const turnedTop = (p: Pose, cw: number, ch: number): number => {
  const a = (Math.abs(p.r ?? 0) * Math.PI) / 180;
  const s = p.s ?? 1;
  return p.y + ch / 2 - (cw * s * Math.sin(a) + ch * s * Math.cos(a)) / 2;
};

/** Rects overlap (touching is not overlapping). */
const meets = (a: Rect, b: Rect): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** How the last trick's row is sized for `count` cards: no card wider than `maxCard`. */
function rows(count: number, cw: number, ch: number, maxCard: number) {
  const pad = LAST_PAD;
  const n = count - 1;
  // A card, the winner's lift and the face over it, in card widths.
  const tall = (ch / cw) * (1 + LAST_LIFT) + LAST_FACE * (1 - LAST_FACE_OVER);
  /** The biggest row in `roomW` by `roomH` (inside the plate's padding), and how it scores. */
  const rowIn = (roomW: number, roomH: number) => {
    if (roomW <= 0 || roomH <= 0) return null;
    const apart = Math.min(roomW / (1 + LAST_APART * n), roomH / tall, maxCard);
    const over = Math.min(roomW / (1 + LAST_OVER * n), roomH / tall, maxCard);
    const [card, ratio] = apart >= over * 0.9 ? [apart, LAST_APART] : [over, LAST_OVER];
    const w = Math.floor(card);
    if (w < LAST_MIN_W) return null;
    return { w, ratio, score: ratio > 1 ? w : w * 0.9 };
  };
  const plateOf = (w: number, ratio: number) => {
    const h = ch * (w / cw);
    const face = Math.round(w * LAST_FACE);
    const lift = Math.round(h * LAST_LIFT);
    const step = Math.round(w * ratio);
    return { w, h, face, lift, step, pw: w + step * n + 2 * pad, ph: h + lift + face * (1 - LAST_FACE_OVER) + 2 * pad };
  };
  const lastOf = (w: number, ratio: number, at: (pw: number, ph: number) => { x: number; y: number; cueY?: number }): BwLast => {
    const p = plateOf(w, ratio);
    const { x, y, cueY } = at(p.pw, p.ph);
    return { plate: { x, y, w: p.pw, h: p.ph }, w: p.w, h: p.h, scale: w / cw, step: p.step, face: p.face, lift: p.lift, ...(cueY === undefined ? {} : { cueY }) };
  };
  return { rowIn, plateOf, lastOf };
}

/** A row's score: its card's width, a tenth less overlapped (some of each card hides). */
const lastScore = (l: BwLast): number => (l.step >= l.w ? l.w : l.w * 0.9);

/** The turn pill's row, kept clear when the plate shares the band with it. */
const PILL_H = 36;

/**
 * The last trick's plate in the band between the score strip and the hand's cards (`band`),
 * which holds only the turn pill (its middle at `pillY`). The biggest row that leaves the pill a
 * row of its own, over it or under it: the pill stays where it is if the plate fits beside its
 * row, else it moves just enough (`cueY`). Null when the cards would be narrower than LAST_MIN_W.
 */
export function lastInBand(band: Rect, pillY: number, count: number, cw: number, ch: number, maxCard: number): BwLast | null {
  if (count < 2 || band.w <= 0 || maxCard < LAST_MIN_W) return null;
  const { rowIn, plateOf, lastOf } = rows(count, cw, ch, maxCard);
  const row = rowIn(band.w - 2 * LAST_PAD, band.h - PILL_H - GAP - 2 * LAST_PAD);
  if (!row) return null;
  // Rounding a face, a lift or a step may take a pixel more than the room: a card a pixel narrower then.
  const fits = (w: number) => {
    const p = plateOf(w, row.ratio);
    return p.pw <= band.w && p.ph <= band.h - PILL_H - GAP;
  };
  while (row.w >= LAST_MIN_W && !fits(row.w)) row.w -= 1;
  if (row.w < LAST_MIN_W) return null;
  const half = PILL_H / 2;
  const bottom = band.y + band.h;
  return lastOf(row.w, row.ratio, (pw, ph) => {
    // The pill's middle, under the plate or over it: as near where it is as the plate allows.
    const under = band.y + ph + GAP + half <= bottom - half ? clamp(pillY, band.y + ph + GAP + half, bottom - half) : null;
    const over = band.y + half <= bottom - ph - GAP - half ? clamp(pillY, band.y + half, bottom - ph - GAP - half) : null;
    const plateOver = under !== null && (over === null || Math.abs(under - pillY) <= Math.abs(over - pillY));
    const cue = (plateOver ? under : over) ?? bottom - half;
    // The plate in the middle of the room the pill leaves it.
    const [top, end] = plateOver ? [band.y, cue - half - GAP] : [cue + half + GAP, bottom];
    return { x: band.x + (band.w - pw) / 2, y: top + (end - top - ph) / 2, cueY: cue };
  });
}

/**
 * The last trick's plate: the biggest row of `count` cards (each under its cat's face, the
 * winner's lifted) that fits a clear part of the window's sky, no card wider than `maxCard`.
 * Cards sit side by side where that fits, else overlapped; an overlapped row counts as a tenth
 * smaller, so side by side wins a near tie. Centred over the sill where it fits at its biggest
 * there, in a band between the window's top or a cat's tag and the sill or a cat's top; else in
 * any rect of sky (a wide window's, beside its top cat or beside the sill). It keeps clear of
 * everything in `clear` (each cat, its count, name and sign; the paw; the trump badge) and of
 * the sill. Null when the cards would be narrower than LAST_MIN_W.
 */
export function lastTrickPlace(window: Rect, sill: Rect, clear: Rect[], count: number, cw: number, ch: number, maxCard: number): BwLast | null {
  if (count < 2 || window.w <= 0 || sill.w <= 0 || maxCard < LAST_MIN_W) return null;
  const pad = LAST_PAD;
  const inner = { left: window.x + FRAME, right: window.x + window.w - FRAME, top: window.y + FRAME, bottom: window.y + window.h - FRAME };
  const cx = sill.x + sill.w / 2;
  const { rowIn, plateOf, lastOf } = rows(count, cw, ch, maxCard);
  let best: { score: number; last: BwLast; far: number } | null = null;

  // Centred over the sill: a band from the window's top (or under a cat's tag) down to the sill
  // (or over a cat), as wide as the cats in it leave either side of the centre.
  const floor = sill.y - OVER_SILL;
  const bottoms = [floor, ...clear.map((r) => r.y - GAP).filter((y) => y > inner.top && y < floor).sort((a, b) => b - a)];
  const tops = [inner.top, ...clear.map((r) => r.y + r.h + GAP).filter((y) => y > inner.top && y < floor).sort((a, b) => a - b)];
  for (const b of bottoms)
    for (const t of tops) {
      if (b - t <= 40) continue;
      let half = Math.min(cx - inner.left, inner.right - cx);
      for (const r of clear) {
        if (r.y >= b || r.y + r.h <= t) continue;
        if (r.x <= cx && r.x + r.w >= cx) {
          half = 0;
          break;
        }
        half = Math.min(half, r.x > cx ? r.x - cx - SIDE : cx - (r.x + r.w) - SIDE);
      }
      const row = rowIn(2 * half - 2 * pad, b - t - 2 * pad);
      if (!row || (best && row.score <= best.score + 0.5)) continue;
      best = { score: row.score, far: 0, last: lastOf(row.w, row.ratio, (pw, ph) => ({ x: Math.round(cx - pw / 2), y: Math.round((t + b) / 2 - ph / 2) })) };
    }

  // Anywhere else in the sky (beside the sill too), only where a bigger row fits than centred.
  const walls = [...clear, { x: sill.x - BESIDE_SILL, y: sill.y - OVER_SILL + GAP, w: sill.w + 2 * BESIDE_SILL, h: sill.h + OVER_SILL }];
  const xs1 = [inner.left, ...walls.map((r) => r.x + r.w + SIDE)].filter((x) => x >= inner.left && x < inner.right);
  const xs2 = [inner.right, ...walls.map((r) => r.x - SIDE)].filter((x) => x > inner.left && x <= inner.right);
  const ys1 = [inner.top, ...walls.map((r) => r.y + r.h + GAP)].filter((y) => y >= inner.top && y < inner.bottom);
  const ys2 = [inner.bottom, ...walls.map((r) => r.y - GAP)].filter((y) => y > inner.top && y <= inner.bottom);
  const centred = best?.score ?? 0;
  for (const x1 of xs1)
    for (const x2 of xs2) {
      if (x2 - x1 <= 2 * pad + LAST_MIN_W) continue;
      for (const y1 of ys1)
        for (const y2 of ys2) {
          if (y2 - y1 <= 40) continue;
          const room = { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
          const row = rowIn(room.w - 2 * pad, room.h - 2 * pad);
          if (!row || row.score <= centred + 0.5 || (best && row.score < best.score - 0.001)) continue;
          if (walls.some((r) => meets(r, room))) continue;
          // As near the sill's middle as the room allows, half way down it.
          const p = plateOf(row.w, row.ratio);
          const x = Math.round(clamp(cx - p.pw / 2, room.x, room.x + room.w - p.pw));
          const y = Math.round(room.y + (room.h - p.ph) / 2);
          const far = Math.hypot(x + p.pw / 2 - cx, y + p.ph / 2 - sill.y);
          if (best && row.score <= best.score + 0.5 && far >= best.far) continue;
          best = { score: row.score, far, last: lastOf(row.w, row.ratio, () => ({ x, y })) };
        }
    }
  return best?.last ?? null;
}

/** What the last trick keeps clear of: each cat with its name, count, bid sign and turn glow; the paw; the trump badge's glow. */
function lastTrickClear(seatRects: Iterable<Rect>, avatar: number, menu: Rect, trump: Rect): Rect[] {
  const out: Rect[] = [];
  for (const r of seatRects) {
    const up = Math.max(10, avatar * 0.18);
    out.push({ x: r.x - 4, y: r.y - up, w: r.w + 8, h: r.h + up + 4 });
  }
  out.push({ x: menu.x - 4, y: menu.y - 4, w: menu.w + 8, h: menu.h + 8 });
  out.push({ x: trump.x - 8, y: trump.y - 8, w: trump.w + 16, h: trump.h + 16 });
  return out;
}

export function bwLayout(input: BwInput): BwLayout {
  if (input.tv) return tvBird(input);
  // A wide screen gets a table no wider than it needs, centred, the room on either side.
  const stage = Math.min(input.width, Math.max(input.height * 1.75, 360), 1500);
  if (stage >= input.width - 1) return input.cards ? cardsOn(input) : phoneOn(input);
  const dx = (input.width - stage) / 2;
  const inner = { ...input, width: stage, insets: { ...input.insets, left: 0, right: 0 } };
  return shift(input.cards ? cardsOn(inner) : phoneOn(inner), dx);
}

function phoneOn(input: BwInput): BwLayout {
  const { width: W, height: H, insets } = input;
  const landscape = W > H * 1.15;
  const pad = 10;
  const usable = H - insets.top - insets.bottom;
  const avatar0 = Math.round(landscape ? clamp(usable / 8, 40, 84) : clamp(Math.min(W / 6.4, usable / 10.5), 42, 88));
  const handMax = Math.min(W - insets.left - insets.right - 2 * pad, 1180);
  const want = Math.round(landscape ? clamp(Math.min(W / 11, usable / 5.2), 44, 104) : clamp(Math.min(W / 5.6, usable / 6.8), 50, 112));
  const cw = cardFor(input.hand, handMax, want);
  const ch = Math.round(cw * 1.4);
  const handBase = H - insets.bottom - 8;
  const { poses: hand } = handPoses(input.hand, W / 2, handBase, cw, ch, handMax);
  // Room over the fan's highest card for a card lifted to play (a fifth of its height).
  const handTop = Math.min(handBase - ch, ...hand.map((p) => p.y)) - ch * 0.2 - 6;
  const handRect = { x: (W - handMax) / 2, y: handTop, w: handMax, h: handBase - handTop + 4 };

  // The panel and the strip: under the window in portrait; a column on the right sideways.
  const panelH = Math.round(landscape ? clamp(usable * 0.26, 92, 140) : clamp(usable * 0.16, 100, 150));
  const top = insets.top + 8;
  let window: Rect;
  let panel: Rect;
  let strip: Rect;
  // A phone on its side: the strip and the panel take a column on the right, so the window keeps its height.
  const column = landscape && usable < 600;
  if (column) {
    const colW = Math.round(clamp(W * 0.3, 220, 380));
    const colX = W - insets.right - pad - colW;
    // Below the paw's corner.
    strip = { x: colX, y: top + 52, w: colW, h: 0 };
    panel = { x: colX, y: handTop - panelH - 6, w: colW, h: panelH };
    strip.h = Math.max(40, panel.y - 8 - strip.y);
    window = { x: insets.left + pad, y: top, w: colX - 12 - (insets.left + pad), h: handTop - 8 - top };
  } else {
    panel = { x: insets.left + pad, y: handTop - panelH - 4, w: W - insets.left - insets.right - 2 * pad, h: panelH };
    strip = { x: insets.left + pad, y: panel.y - 48, w: panel.w, h: 42 };
    window = { x: insets.left + pad, y: top, w: W - insets.left - insets.right - 2 * pad, h: strip.y - 8 - top };
  }

  // The others around the window, from my left over the top to my right; or, where the window is
  // too short for that, in a row along its top. Cats shrink before anything overlaps.
  const menu = { x: W - insets.right - 52, y: insets.top, w: 52, h: 52 };
  const placed = placeSeats(input.others, window, pawRect(W, insets), avatar0, cw, ch, column);
  const { seats, seatRects, angles, avatar } = placed;
  // The sill is as big as a trick needs, centred in the room the cats leave: the window shows round it.
  const room = placed.sill;
  const sw = Math.min(room.w, cw * 3.8);
  const sh = Math.min(room.h, ch * 2.4);
  const sill = { x: room.x + (room.w - sw) / 2, y: room.y + (room.h - sh) / 2, w: sw, h: sh };
  const sillScale = clamp(Math.min(sill.h / (ch * 1.95), sill.w / (cw * 2.3)), 0.42, 0.9);
  const slotSeats = [...input.others.map((seat, i) => ({ seat, angle: angles[i] ?? 90 })), ...(input.me !== null ? [{ seat: input.me, angle: 270 }] : [])];
  const slots = slotsFor(sill, slotSeats, cw, ch, sillScale);
  const badge = Math.round(clamp(Math.min(sill.w, sill.h) * 0.3, 40, 64));
  const trump = { x: sill.x + 4, y: sill.y + 4, w: badge, h: badge };
  // The last trick waits in the sky in whatever room the rest leaves it, its cards no bigger than
  // 0.85 of the sill's: nothing else moves or shrinks for it.
  const maxCard = cw * sillScale * 0.85;
  const sky = lastTrickPlace(window, sill, lastTrickClear(seatRects.values(), avatar, menu, trump), slotSeats.length, cw, ch, maxCard);
  // Or in the band between the strip and the hand's cards, which holds only the turn pill (in the
  // panel's middle): wherever its row is bigger; the sky's on a tie.
  const cardsTop = hand.length ? Math.min(...hand.map((p) => turnedTop(p, cw, ch))) : handRect.y + ch * 0.2 + 6;
  const bandTop = strip.y + strip.h + GAP;
  const band = { x: panel.x, y: bandTop, w: panel.w, h: cardsTop - GAP - bandTop };
  const below = lastInBand(band, panel.y + panel.h / 2, slotSeats.length, cw, ch, maxCard);
  const last = below && (!sky || lastScore(below) > lastScore(sky) + 0.5) ? below : sky;
  const banner = { x: panel.x, y: panel.y, w: panel.w, h: 40 };

  return {
    landscape,
    cw,
    ch,
    avatar,
    seats,
    seatRects,
    seatTag: seatTagOf(seatBox(avatar).w, avatar, W, input.text),
    window,
    sill,
    slots,
    sillScale,
    trump,
    strip,
    stripColumn: column,
    panel,
    hand,
    handRect,
    banner,
    bannerRoom: banner,
    menu,
    centre: { x: sill.x + sill.w / 2, y: sill.y + sill.h / 2 },
    last,
  };
}

/** The Cards view: just this player's things, big. The strip along the top, then the panel, then the hand. */
function cardsOn(input: BwInput): BwLayout {
  const { width: W, height: H, insets } = input;
  const landscape = W > H * 1.15;
  const pad = 12;
  const usable = H - insets.top - insets.bottom;
  const handMax = Math.min(W - insets.left - insets.right - 2 * pad, 1280);
  // Upright, more than six cards sit in two rows of big cards: the hand is all this view shows.
  const twoRows = !landscape && input.hand > 6;
  const perRow = twoRows ? Math.ceil(input.hand / 2) : input.hand;
  const fits = (w: number) => (perRow - 1) * Math.max(MIN_SHOW, w * 0.36) + w <= handMax;
  let cw = Math.round(clamp(Math.min(W / (twoRows ? 3.2 : 4.8), usable / (landscape ? 3.4 : 4.6)), 56, 160));
  while (cw > 44 && !fits(cw)) cw -= 2;
  const ch = Math.round(cw * 1.4);
  const handBase = H - insets.bottom - 10;
  const { poses: hand } = handPoses(input.hand, W / 2, handBase, cw, ch, handMax, twoRows);
  const handTop = Math.min(handBase - ch, ...hand.map((p) => p.y)) - ch * 0.2 - 6;
  const top = insets.top + 8;
  // Beside the Cards/Table switch and the paw, which sit along the top.
  const strip = { x: insets.left + pad, y: top + 52, w: W - insets.left - insets.right - 2 * pad, h: 44 };
  const panelH = Math.round(clamp(usable * 0.24, 110, 220));
  const panel = { x: strip.x, y: Math.max(strip.y + strip.h + 10, handTop - panelH - 8), w: strip.w, h: panelH };
  const badge = 56;
  const trump = { x: strip.x, y: strip.y + strip.h + 10, w: badge, h: badge };
  const empty = { x: W / 2, y: panel.y, w: 0, h: 0 };
  return {
    landscape,
    cw,
    ch,
    avatar: 0,
    seats: new Map(),
    seatRects: new Map(),
    seatTag: null,
    window: empty,
    sill: empty,
    slots: new Map(),
    sillScale: 0.6,
    trump,
    strip,
    stripColumn: false,
    panel,
    hand,
    handRect: { x: (W - handMax) / 2, y: handTop, w: handMax, h: handBase - handTop + 4 },
    banner: { x: panel.x, y: panel.y, w: panel.w, h: 40 },
    bannerRoom: { x: panel.x, y: panel.y, w: panel.w, h: 40 },
    menu: { x: W - insets.right - 52, y: insets.top, w: 52, h: 52 },
    centre: { x: W / 2, y: panel.y + panel.h / 2 },
    last: null,
  };
}

/** Moves a whole layout `dx` to the right. */
function shift(L: BwLayout, dx: number): BwLayout {
  const p = <T extends { x: number }>(v: T): T => ({ ...v, x: v.x + dx });
  return {
    ...L,
    seats: new Map([...L.seats].map(([k, v]) => [k, p(v)])),
    seatRects: new Map([...L.seatRects].map(([k, v]) => [k, p(v)])),
    window: p(L.window),
    sill: p(L.sill),
    slots: new Map([...L.slots].map(([k, v]) => [k, p(v)])),
    trump: p(L.trump),
    strip: p(L.strip),
    panel: p(L.panel),
    hand: L.hand.map(p),
    handRect: p(L.handRect),
    banner: p(L.banner),
    bannerRoom: p(L.bannerRoom),
    menu: p(L.menu),
    centre: p(L.centre),
    last: L.last ? { ...L.last, plate: p(L.last.plate) } : null,
  };
}

/**
 * The TV, planned at 1920 x 1080 like the other games' TV tables: the score strip across the top,
 * every seat around the window with seat 0 at the bottom, the trick on the sill in the middle, the
 * turn banner along the bottom and the menu in its corner.
 */
function tvBird(input: BwInput): BwLayout {
  const { edge, gap, avatar, seatW, banner: bannerSize } = TV;
  const seatsAll = input.others;
  const n = Math.max(seatsAll.length, 1);
  const stripH = 84;
  const strip = { x: edge + TV.menu + gap, y: edge, w: TV_W - 2 * (edge + TV.menu + gap), h: stripH };
  const banner = { x: TV_W / 2 - bannerSize.w / 2, y: TV_H - edge - bannerSize.h, w: bannerSize.w, h: bannerSize.h };
  const window = { x: edge, y: edge + stripH + gap, w: TV_W - 2 * edge, h: banner.y - gap - (edge + stripH + gap) };
  const seatH = avatar + 76;
  const c = { x: window.x + window.w / 2, y: window.y + window.h / 2 };
  const rx = window.w / 2 - seatW / 2;
  const ry = window.h / 2 - seatH / 2;
  const angles = tvAngles(n);
  const { centres, rects } = ring(seatsAll, angles, c, rx, ry, avatar, seatW, seatH);
  // The sill: across the middle, as tall as the cats above and below it leave room for.
  const sx = c.x - rx * 0.56;
  const sw = rx * 1.12;
  const over = [...rects.values()].filter((r) => r.x < sx + sw && r.x + r.w > sx);
  const top = Math.max(c.y - ry * 0.7, ...over.filter((r) => r.y + r.h / 2 < c.y).map((r) => r.y + r.h + gap));
  const bottom = Math.min(c.y + ry * 0.7, ...over.filter((r) => r.y + r.h / 2 >= c.y).map((r) => r.y - gap));
  const sill = { x: sx, y: top, w: sw, h: Math.max(0, bottom - top) };
  const cw = 168;
  const ch = Math.round(cw * 1.4);
  const sillScale = clamp(Math.min(sill.h / (ch * 1.9), sill.w / (cw * 2.4)), 0.5, 1);
  const slots = slotsFor(
    sill,
    seatsAll.map((seat, i) => ({ seat, angle: angles[i] ?? 270 })),
    cw,
    ch,
    sillScale,
  );
  const trump = { x: sill.x + 8, y: sill.y + 8, w: 112, h: 112 };

  const { unit: u, at, box } = tvMap(input.width, input.height, input.insets);
  return {
    landscape: true,
    cw: Math.round(cw * u),
    ch: Math.round(ch * u),
    avatar: Math.round(avatar * u),
    seats: new Map([...centres].map(([k, v]) => [k, at(v)])),
    seatRects: new Map([...rects].map(([k, v]) => [k, box(v)])),
    seatTag: null,
    window: box(window),
    sill: box(sill),
    slots: new Map([...slots].map(([k, v]) => [k, at(v)])),
    sillScale,
    trump: box(trump),
    strip: box(strip),
    stripColumn: false,
    panel: box({ x: banner.x, y: banner.y, w: 0, h: 0 }),
    hand: [],
    handRect: box({ x: banner.x, y: banner.y, w: 0, h: 0 }),
    banner: box(banner),
    bannerRoom: box(bannerRoomOf(banner)),
    menu: box(TV_MENU),
    centre: at(c),
    last: null,
  };
}
