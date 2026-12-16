/**
 * The host arranges the lobby's rug like the real table: a seat's cushion (a person's, a House
 * Cat's or an open one) dragged onto another swaps the two (`swapSeats`). The seat lifts and
 * follows the finger, the seat under it lights up, and a drop anywhere else puts it back. When
 * seats change, each cat glides from where it was to its new spot (FLIP: drawn at the new spot,
 * moved back to the old one, and let go); the one dropped lands on its new seat from the finger.
 *
 * Main thread: one read of the seats' rects when a drag starts and one of the rug's size when
 * seats move; the drag itself writes only a translate.
 */
import { useLayoutEffect, useRef, useState } from "preact/hooks";

import { reducedMotion } from "../lib/settings";

import type { RefObject } from "preact";

/** How far a press moves before it is a drag rather than a tap, in CSS pixels. */
const SLOP = 8;
const GLIDE: KeyframeAnimationOptions = { duration: 420, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" };

type Press = {
  key: string;
  seat: number;
  id: number;
  x: number;
  y: number;
  dx: number;
  dy: number;
  moved: boolean;
  el: HTMLElement;
  /** Every other seat's centre on screen, read once as the drag starts. */
  centers: { seat: number; x: number; y: number }[];
  reach: number;
  over: number | null;
  /** Its own centre as the drag started. */
  cx: number;
  cy: number;
};

export type Arrange = {
  /** The seat being dragged, or null. */
  lifted: number | null;
  /** The seat a drop would swap with, or null. */
  over: number | null;
  rug: RefObject<HTMLDivElement | null>;
  /** The handlers and ref for a seat's element. */
  bind: (key: string, seat: number) => {
    ref: (el: HTMLElement | null) => void;
    onPointerDown?: (e: PointerEvent) => void;
    onPointerMove?: (e: PointerEvent) => void;
    onPointerUp?: (e: PointerEvent) => void;
    onPointerCancel?: (e: PointerEvent) => void;
  };
  /** True once after a drag: the click the browser sends after it is not a tap. */
  takeClick: () => boolean;
};

export function useArrange(opts: {
  enabled: boolean;
  /** Each shown seat's key (it follows who sits there) and its spot, as shares of the rug. */
  spots: Map<string, [number, number]>;
  onSwap: (a: number, b: number) => void;
}): Arrange {
  const rug = useRef<HTMLDivElement>(null);
  const els = useRef(new Map<string, HTMLElement>());
  const press = useRef<Press | null>(null);
  /** When the click a drag ends with stops counting as one (a tap's click comes straight after). */
  const swallowUntil = useRef(0);
  const prev = useRef<Map<string, [number, number]> | null>(null);
  const [lifted, setLifted] = useState<number | null>(null);
  const [over, setOver] = useState<number | null>(null);

  /** Lets go of the glides running on `el`, and says where they had it (its translate now). */
  const stop = (el: HTMLElement): [number, number] => {
    const glides = el.getAnimations().filter((a) => !(a instanceof CSSAnimation));
    if (glides.length === 0) return [0, 0];
    const [x = "0", y = "0"] = getComputedStyle(el).translate.split(" ");
    for (const a of glides) a.cancel();
    return [parseFloat(x) || 0, parseFloat(y) || 0];
  };

  const settle = (el: HTMLElement, dx: number, dy: number) => {
    el.style.translate = "";
    if (reducedMotion() || (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5)) return;
    el.animate([{ translate: `${dx}px ${dy}px` }, { translate: "0px 0px" }], GLIDE);
  };

  // Seats that moved glide from where they were (FLIP), the one dropped from over its new seat.
  useLayoutEffect(() => {
    const was = prev.current;
    prev.current = opts.spots;
    if (!was) return;
    const moved = [...opts.spots].filter(([key, [x, y]]) => {
      const p = was.get(key);
      return p && (p[0] !== x || p[1] !== y);
    });
    if (moved.length === 0) return;
    const w = rug.current?.offsetWidth ?? 0;
    const h = rug.current?.offsetHeight ?? 0;
    for (const [key, [x, y]] of moved) {
      const el = els.current.get(key);
      const p = was.get(key)!;
      if (!el) continue;
      const [cx, cy] = stop(el);
      settle(el, (p[0] - x) * w + cx, (p[1] - y) * h + cy);
    }
  });

  const end = (p: Press, target: number | null) => {
    press.current = null;
    setLifted(null);
    setOver(null);
    if (!p.moved) return;
    swallowUntil.current = performance.now() + 400;
    const to = target === null || target === p.seat ? null : p.centers.find((c) => c.seat === target);
    if (!to) {
      settle(p.el, p.dx, p.dy);
      return;
    }
    // It lands on the seat it was dropped on and waits there for the room to swap the two (then
    // the glide above takes over from where it is). Should the room never answer, it goes home.
    p.el.style.translate = "";
    if (!reducedMotion()) {
      const at = `${to.x - p.cx}px ${to.y - p.cy}px`;
      p.el.animate(
        [
          { translate: `${p.dx}px ${p.dy}px`, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" },
          { translate: at, offset: 0.08 },
          { translate: at, offset: 0.85, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" },
          { translate: "0px 0px" },
        ],
        { duration: 3000 },
      );
    }
    opts.onSwap(p.seat, target!);
  };

  const bind: Arrange["bind"] = (key, seat) => {
    const ref = (el: HTMLElement | null) => {
      if (el) els.current.set(key, el);
      else els.current.delete(key);
    };
    if (!opts.enabled) return { ref };
    return {
      ref,
      onPointerDown: (e) => {
        if (press.current || (e.pointerType === "mouse" && e.button !== 0)) return;
        const el = e.currentTarget as HTMLElement;
        el.setPointerCapture?.(e.pointerId);
        press.current = { key, seat, id: e.pointerId, x: e.clientX, y: e.clientY, dx: 0, dy: 0, moved: false, el, centers: [], reach: 0, over: null, cx: 0, cy: 0 };
      },
      onPointerMove: (e) => {
        const p = press.current;
        if (!p || p.id !== e.pointerId) return;
        p.dx = e.clientX - p.x;
        p.dy = e.clientY - p.y;
        if (!p.moved) {
          if (Math.hypot(p.dx, p.dy) < SLOP) return;
          p.moved = true;
          stop(p.el);
          const r = p.el.getBoundingClientRect();
          p.reach = Math.max(r.width * 0.8, 48);
          p.cx = r.left + r.width / 2;
          p.cy = r.top + r.height / 2;
          p.centers = [];
          for (const [k, el] of els.current) {
            if (k === key) continue;
            const b = el.getBoundingClientRect();
            const s = Number(el.dataset.seat);
            if (Number.isInteger(s)) p.centers.push({ seat: s, x: b.left + b.width / 2, y: b.top + b.height / 2 });
          }
          setLifted(seat);
        }
        e.preventDefault();
        p.el.style.translate = `${p.dx}px ${p.dy}px`;
        let best: number | null = null;
        let near = p.reach;
        for (const c of p.centers) {
          const d = Math.hypot(e.clientX - c.x, e.clientY - c.y);
          if (d < near) {
            near = d;
            best = c.seat;
          }
        }
        p.over = best;
        setOver(best);
      },
      onPointerUp: (e) => {
        const p = press.current;
        if (!p || p.id !== e.pointerId) return;
        end(p, p.over);
      },
      onPointerCancel: (e) => {
        const p = press.current;
        if (!p || p.id !== e.pointerId) return;
        end(p, null);
      },
    };
  };

  const takeClick = () => {
    if (performance.now() > swallowUntil.current) return false;
    swallowUntil.current = 0;
    return true;
  };

  return { lifted, over, rug, bind, takeClick };
}
