/**
 * The lobby's rug is the table: its seats sit evenly round an ellipse in play order, clockwise on
 * screen, with the viewer's seat at the bottom. With four seats: you at the bottom, the next
 * player on your left, the one across at the top, the one before you on your right, as the game
 * seats them once it is dealt. Pure, so it is tested without a page.
 */

/** An ellipse inside a box, as shares of the box's width (x) and height (y). */
export type Ring = { cx: number; cy: number; rx: number; ry: number };

/**
 * Where seat `k` of `n` sits, in degrees in screen coordinates (y down, so 90 is straight down and
 * the angle grows clockwise), with seat `viewer` at the bottom.
 */
export const ringAngle = (k: number, viewer: number, n: number): number => 90 + ((((k - viewer) % n) + n) % n) * (360 / n);

/** Each seat's spot, as shares of the box: `n` seats, `viewer`'s at the bottom. */
export function ringSpots(n: number, viewer: number, ring: Ring): [number, number][] {
  return Array.from({ length: n }, (_, k): [number, number] => {
    const a = (ringAngle(k, viewer, n) * Math.PI) / 180;
    return [tidy(ring.cx + ring.rx * Math.cos(a)), tidy(ring.cy + ring.ry * Math.sin(a))];
  });
}

/** Rounded off, so a seat straight below the centre is at its x exactly. */
const tidy = (v: number): number => Math.round(v * 1e6) / 1e6;

/**
 * The phone lobby's rug box is 1.3 times as wide as it is tall (`.lobby-rug`). A seat is 0.3 of
 * its height wide (0.26 with five or six, 0.21 with Purrtrait's seven to ten), and the ellipse
 * keeps every cushion, cat and name tag inside the box.
 */
export const PHONE_RUG_ASPECT = 1.3;

export function phoneRing(n: number): Ring {
  if (n > 6) return { cx: 0.5, cy: 0.5, rx: 0.41, ry: 0.38 };
  if (n > 4) return { cx: 0.5, cy: 0.5, rx: 0.39, ry: 0.34 };
  return { cx: 0.5, cy: 0.5, rx: 0.37, ry: 0.31 };
}

/** The TV's rug stage (820 by 600 of its units): seats 210 wide, 170 with five or six. */
export function tvRing(n: number): Ring {
  if (n > 4) return { cx: 0.5, cy: 0.5, rx: 0.36, ry: 0.335 };
  return { cx: 0.5, cy: 0.5, rx: 0.33, ry: 0.3 };
}
