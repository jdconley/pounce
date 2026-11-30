/**
 * What a player has on their own pad in a Nine Lives run, notes and pencilled digits, kept on this
 * device so leaving and coming back keeps them. Never sent. Keyed by the run; the last few runs
 * only. `store` reads memory and writes in idle time (lib/kv.ts).
 */
import { store } from "../../lib/env";

/** Per cell: notes, a bit per digit, and the pencilled digit, 0 for none. */
export type Pad = { notes: number[]; pencil: number[] };

const KEY = "pounce.nine-lives.pads";
const KEPT = 8;
const N = 81;

type Saved = { run: string; notes: [number, number][]; pencil: [number, number][] };

const all = (): Saved[] => {
  const list = store.json<unknown>(KEY);
  return Array.isArray(list) ? list.filter((s): s is Saved => typeof (s as Saved | null)?.run === "string") : [];
};

const pack = (cells: number[]): [number, number][] => cells.flatMap((v, i) => (v ? [[i, v] as [number, number]] : []));

/** The cells back, dropping any odd entry. */
function unpack(list: unknown, most: number): number[] {
  const out = new Array<number>(N).fill(0);
  for (const item of Array.isArray(list) ? list : []) {
    const [i, v] = Array.isArray(item) ? (item as unknown[]) : [];
    if (Number.isInteger(i) && (i as number) >= 0 && (i as number) < N && Number.isInteger(v) && (v as number) > 0 && (v as number) <= most) out[i as number] = v as number;
  }
  return out;
}

export function loadPad(run: string): Pad | null {
  const s = all().find((x) => x.run === run);
  return s ? { notes: unpack(s.notes, 0x1ff), pencil: unpack(s.pencil, 9) } : null;
}

/** Keeps `pad` for `run`; null, or an empty one, forgets it. */
export function savePad(run: string, pad: Pad | null): void {
  const had = all();
  const rest = had.filter((s) => s.run !== run);
  const mine = pad && { run, notes: pack(pad.notes), pencil: pack(pad.pencil) };
  if (mine && (mine.notes.length || mine.pencil.length)) rest.push(mine);
  else if (rest.length === had.length) return;
  store.set(KEY, JSON.stringify(rest.slice(-KEPT)));
}
