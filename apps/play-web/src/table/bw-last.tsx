/**
 * The last trick, kept in sight (a phone's or a laptop's table only, not a TV's or the Cards
 * view's). A finished trick holds on the sill a moment, then glides up into the window's sky as a
 * row on a dark plate, in the order it was played, each card under the face of the cat that played
 * it and the winner's lifted with a glow, and "+N" rising from the winner's cat. The next trick plays on the
 * sill under it. It stays on this device until this device plays a card, the plate is tapped,
 * the next trick ends (it sweeps to its winner as the new one lifts), or the hand ends; then it
 * flies to its winner's cat. Someone who looked away (or reloads) finds it there. What was put
 * away is remembered on the device (lib/kv.ts), so a later snapshot never brings it back.
 */
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";

import { catArt, RINGS } from "../lib/art";
import { store as kv } from "../lib/kv";
import { reducedMotion } from "../lib/settings";

import { BirdFace } from "./bw-faces";
import { lastSpot, type BwLast, type BwLayout } from "./bw-layout";
import { cardLabel, type CardId } from "./bw-model";
import { transformOf, type Pose } from "./motion";
import { seatName } from "./seat";
import { seatCat } from "./seat-names";

import type { RoomStore } from "../store/room";
import type { BirdView } from "@pounce/play-api/birdwatch/view";
import type { RoomView } from "@pounce/play-api/protocol";

export type Trick = { cards: { seat: number; card: CardId }[]; winner: number };

/** One trick, anywhere: the table, the hand, who took it and its cards. */
export const trickKey = (code: string, hand: number, t: Trick): string =>
  `${code}:${hand}:${t.winner}:${t.cards
    .map((c) => c.card)
    .sort((a, b) => a - b)
    .join(".")}`;

/** The tricks this device put away, newest last: a few, enough for every table it sits at. */
const AWAY = "pounce.bw.lastAway";
const AWAY_KEPT = 24;
const awayList = (): string[] => kv.json<string[]>(AWAY) ?? [];
export const isPutAway = (key: string): boolean => awayList().includes(key);
export function rememberPutAway(key: string): void {
  if (isPutAway(key)) return;
  kv.set(AWAY, JSON.stringify([...awayList(), key].slice(-AWAY_KEPT)));
}

export type ShownTrick = { key: string; trick: Trick; lifted: boolean };
type Leaving = { shown: ShownTrick; quick: boolean };
type Float = { n: number; seat: number; points: number };

/**
 * The last trick on this device: the one up (if any), the ones on their way to their winners,
 * and the "+N" rising from a winner's cat. `on` is false on a table with no sky for it.
 */
export function useLastTrick(store: RoomStore, room: RoomView, v: BirdView, on: boolean) {
  const [, bump] = useState(0);
  // Tricks seen ending on this table (they lift from the sill); any other came in a snapshot (it fades in).
  const lifted = useRef(new Set<string>());
  const [float, setFloat] = useState<Float | null>(null);
  const [leaving, setLeaving] = useState<Leaving[]>([]);

  useEffect(
    () =>
      store.subscribe({
        event: ({ event: e }, shown) => {
          if (!on || e.kind !== "birdwatch" || e.event.kind !== "trick" || !shown?.birdwatch) return;
          lifted.current.add(trickKey(shown.code, shown.birdwatch.hand, e.event));
          if (e.event.points > 0) setFloat({ n: performance.now(), seat: e.event.winner, points: e.event.points });
        },
      }),
    [store, on],
  );

  const t = v.lastTrick;
  const key = on && t && v.status === "playing" && v.phase === "play" ? trickKey(room.code, v.hand, t) : null;
  const shown: ShownTrick | null = key && t && !isPutAway(key) ? { key, trick: t, lifted: lifted.current.has(key) } : null;

  // The one that was up and isn't now goes to its winner: quickly when a new one takes its place.
  const before = useRef<ShownTrick | null>(null);
  useLayoutEffect(() => {
    const was = before.current;
    before.current = shown;
    if (was && was.key !== shown?.key && on) setLeaving((l) => [...l.filter((x) => x.shown.key !== was.key), { shown: was, quick: shown !== null }]);
  }, [shown?.key, on]);

  return {
    shown,
    leaving,
    float,
    /** Puts the last trick away on this device: it goes to its winner and doesn't come back. */
    putAway: () => {
      if (!shown) return;
      rememberPutAway(shown.key);
      bump((n) => n + 1);
    },
    left: (key: string) => setLeaving((l) => l.filter((x) => x.shown.key !== key)),
    floated: () => setFloat(null),
  };
}

export type LastTrickState = ReturnType<typeof useLastTrick>;

/** What the plate says: whose trick it was and every card in it, in the order played. */
export function lastTrickWords(room: RoomView, v: BirdView, t: Trick): string {
  const cards = t.cards.map((c) => `${seatName(room.seats[c.seat])}, ${cardLabel(c.card, v.rules)}`).join("; ");
  return `Last trick, ${seatName(room.seats[t.winner])} took it: ${cards}`;
}

/** Where a seat's cat is (mine: the top of the hand). */
const catOf = (L: BwLayout, seat: number) => L.seats.get(seat) ?? { x: L.handRect.x + L.handRect.w / 2, y: L.handRect.y };

/** The last trick in the sky and the ones leaving it (over the sill, under the cats), and the points rising over the winner's cat. */
export function LastTrickLayer(props: { state: LastTrickState; L: BwLayout; room: RoomView; v: BirdView; onPutAway: () => void }) {
  const { state, L, room, v } = props;
  const last = L.last;
  if (!last) return null;
  return (
    <>
      <div class="bw-last-layer">
        {state.leaving.map((l) => (
          <LastGroup key={`out-${l.shown.key}`} shown={l.shown} L={L} last={last} room={room} rules={v.rules} leaving={l.quick ? "quick" : "slow"} onDone={() => state.left(l.shown.key)} />
        ))}
        {state.shown ? <LastGroup key={state.shown.key} shown={state.shown} L={L} last={last} room={room} rules={v.rules} words={lastTrickWords(room, v, state.shown.trick)} onPutAway={props.onPutAway} /> : null}
      </div>
      {state.float ? <PointsFloat key={state.float.n} at={catOf(L, state.float.seat)} points={state.float.points} size={L.avatar} onDone={state.floated} /> : null}
    </>
  );
}

/** Each card's place in the row, in play order: each over the one before it, the winner's lifted (not raised over the rest). */
function rowOf(t: Trick, L: BwLayout, last: BwLast) {
  return t.cards.map((c, i) => {
    const won = c.seat === t.winner;
    return { seat: c.seat, card: c.card, won, ...lastSpot(last, L.cw, L.ch, i, won) };
  });
}

function LastGroup(props: {
  shown: ShownTrick;
  L: BwLayout;
  last: BwLast;
  room: RoomView;
  rules: BirdView["rules"];
  /** On its way to the winner's cat. */
  leaving?: "quick" | "slow";
  words?: string;
  onPutAway?: () => void;
  onDone?: () => void;
}) {
  const { shown, L, last } = props;
  const host = useRef<HTMLDivElement>(null);
  const plateRef = useRef<HTMLElement | null>(null);
  const facesRef = useRef<HTMLDivElement>(null);
  const setPlate = (el: HTMLElement | null) => {
    plateRef.current = el;
  };
  const cardEls = useRef<(HTMLElement | null)[]>([]);
  const cards = rowOf(shown.trick, L, last);
  const plate = last.plate;
  const mid = { x: plate.x + plate.w / 2, y: plate.y + plate.h / 2 };

  // Its entrance (lifted from the sill, or faded in), or its way out: once, as it mounts.
  useLayoutEffect(() => {
    const el = host.current;
    if (!el) return;
    const anims: Animation[] = [];
    const reduced = reducedMotion();
    if (props.leaving) {
      if (reduced) anims.push(el.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 150, fill: "forwards" }));
      else {
        // The trick's sweep (bw-public TrickSweep): the cards gather, then fly to the winner's cat
        // and shrink; the group fades as one layer as they go.
        const duration = props.leaving === "quick" ? 320 : 560;
        const at = catOf(L, shown.trick.winner);
        const to: Pose = { x: at.x - L.cw / 2, y: at.y - L.ch / 2, r: 0, s: Math.min(0.3, last.scale * 0.6) };
        const gather: Pose = { x: mid.x - L.cw / 2, y: mid.y - L.ch / 2, r: 0, s: last.scale };
        cards.forEach((c, i) => {
          const card = cardEls.current[i];
          if (card) anims.push(card.animate([{ transform: transformOf(c.pose) }, { transform: transformOf(gather), offset: 0.35 }, { transform: transformOf(to) }], { duration, easing: "cubic-bezier(0.4, 0, 0.3, 1)", fill: "forwards" }));
        });
        for (const under of [plateRef.current, facesRef.current]) if (under) anims.push(under.animate([{ opacity: 1 }, { opacity: 0 }], { duration: duration * 0.35, easing: "ease-in", fill: "forwards" }));
        anims.push(el.animate([{ opacity: 1 }, { opacity: 1, offset: 0.55 }, { opacity: 0 }], { duration, fill: "forwards" }));
      }
      void Promise.all(anims.map((a) => a.finished)).then(props.onDone, props.onDone);
    } else if (shown.lifted && !reduced) {
      // Up from the sill: each card from its place in the trick to its place in the row; then the
      // plate and the cats' faces fade in round them.
      cards.forEach((c, i) => {
        const card = cardEls.current[i];
        const from = L.slots.get(c.seat);
        if (card && from) anims.push(card.animate([{ transform: transformOf(from) }, { transform: transformOf(c.pose) }], { duration: 480, easing: "cubic-bezier(0.25, 0.8, 0.25, 1)" }));
      });
      for (const under of [plateRef.current, facesRef.current]) if (under) anims.push(under.animate([{ opacity: 0 }, { opacity: 0, offset: 0.6 }, { opacity: 1 }], { duration: 720, easing: "ease-out" }));
    } else {
      anims.push(el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: reduced ? 150 : 220, easing: "ease-out" }));
    }
    return () => anims.forEach((a) => a.cancel());
  }, []);

  const plateStyle = { transform: `translate3d(${plate.x}px, ${plate.y}px, 0)`, width: `${plate.w}px`, height: `${plate.h}px` };
  // The winner's glow, as thick on a small card as on a big one.
  const ring = `${(3 / last.scale).toFixed(1)}px`;
  return (
    <div ref={host} class={`bw-last ${props.leaving ? "leaving" : ""}`} style={{ ["--won-ring" as string]: ring }} aria-hidden={props.leaving ? "true" : undefined}>
      <div class="bw-last-plate-at" style={plateStyle}>
        {props.leaving ? (
          <div ref={setPlate} class="bw-last-plate" />
        ) : (
          <button ref={setPlate} type="button" class="bw-last-plate" id="bw-last" aria-label={props.words} onClick={props.onPutAway} />
        )}
      </div>
      {cards.map((c, i) => (
        <div
          key={c.card}
          ref={(el) => {
            cardEls.current[i] = el;
          }}
          class={`card on-sill bw-last-card ${c.won ? "won" : ""}`}
          style={{ transform: transformOf(c.pose), zIndex: c.pose.z }}
        >
          <div class="card-inner">
            <BirdFace id={c.card} rules={props.rules} />
          </div>
        </div>
      ))}
      <div ref={facesRef} class="bw-last-faces" style={{ ["--face" as string]: `${last.face}px` }}>
        {cards.map((c) => (
          <span key={c.seat} class="bw-last-face" style={{ transform: `translate3d(${(c.face.x - last.face / 2).toFixed(1)}px, ${(c.face.y - last.face / 2).toFixed(1)}px, 0)`, ["--ring" as string]: RINGS[c.seat % RINGS.length] }}>
            <img src={catArt(seatCat(props.room.seats[c.seat]))} alt="" width={last.face} height={last.face} draggable={false} decoding="async" />
          </span>
        ))}
      </div>
    </div>
  );
}

/** "+25" rising from the cat that took the trick. */
function PointsFloat(props: { at: { x: number; y: number }; points: number; size: number; onDone: () => void }) {
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const rise = reducedMotion() ? 0 : Math.max(36, props.size * 0.6);
    const a = el.animate(
      [
        { transform: "translate(-50%, -50%) translateY(0)", opacity: 1 },
        { transform: `translate(-50%, -50%) translateY(${-rise}px)`, opacity: 1, offset: 0.75 },
        { transform: `translate(-50%, -50%) translateY(${-rise}px)`, opacity: 0 },
      ],
      { duration: 900, easing: "ease-out", fill: "forwards" },
    );
    void a.finished.then(props.onDone, props.onDone);
    return () => a.cancel();
  }, []);
  return (
    <span class="bw-points-at" style={{ transform: `translate3d(${props.at.x}px, ${props.at.y}px, 0)`, ["--float" as string]: `${Math.round(Math.min(Math.max(props.size * 0.48, 22), 40))}px` }} aria-hidden="true">
      <span ref={ref} class="bw-points">
        +{props.points}
      </span>
    </span>
  );
}
