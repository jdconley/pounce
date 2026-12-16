/** Who sits at a seat, in words and as a cat: pure, so the move rules and the UI share it. */
import type { RoomView } from "@pounce/play-api/protocol";

export type SeatInfo = RoomView["seats"][number];

/**
 * A seat's display name: the person's, "House Cat", or nothing for an empty seat. A seat a House
 * Cat took over when its person left (Birdwatch) keeps that person's name tag.
 */
export const seatName = (s: SeatInfo | undefined): string => (s?.kind === "bot" && !s.left ? "House Cat" : (s?.person?.name ?? ""));

/** The House Cat is the gray cat; a seat it took over keeps its person's cat. */
export const seatCat = (s: SeatInfo | undefined): number => (s?.kind === "bot" && !s.left ? 3 : (s?.person?.cat ?? 0));

/** A seat someone plays in: a person or a House Cat, not an open or closed one. */
export const playing = (s: SeatInfo | undefined): boolean => s?.kind === "human" || s?.kind === "bot";

/**
 * The other players at a phone's table, in play order from the one after `me` (your left, the
 * first across the top) round to the one before you, as iOS seats them. With no seat of your own
 * (a spectator, a shared device between turns), seat 0 first.
 */
export function othersAround(seats: readonly (SeatInfo | undefined)[], me: number | null): number[] {
  const n = seats.length;
  const from = me ?? -1;
  const out: number[] = [];
  for (let k = 1; k <= n; k++) {
    const s = (((from + k) % n) + n) % n;
    if (s !== me && playing(seats[s])) out.push(s);
  }
  return out;
}

/**
 * A key for each seat that follows whoever sits there, not the seat: a person by their id, House
 * Cats and open seats by their order among their kind. When seats swap, each cat keeps its key,
 * so it glides to its new spot rather than being drawn anew there.
 */
export function seatKeys(seats: readonly (SeatInfo | undefined)[]): string[] {
  const count = new Map<string, number>();
  const used = new Set<string>();
  return seats.map((s, i) => {
    const kind = s?.kind ?? "open";
    const base = kind === "human" && s?.person ? `p:${s.person.id}` : kind;
    const n = count.get(base) ?? 0;
    count.set(base, n + 1);
    let key = kind === "human" && s?.person ? base : `${base}:${n}`;
    if (used.has(key)) key = `${key}@${i}`;
    used.add(key);
    return key;
  });
}
