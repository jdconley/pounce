/**
 * One Nine Lives board on screen, as plain values: the rules' board, the selection and the notes.
 * Each change is a pure function returning the next view and the move to send, if any. The rules
 * come from the server's own `grid.ts` (light: no maker, solver or grader on this thread).
 *
 * Three sets of rules (docs/daily-protocol.md "## Nine Lives"), fixed per run when it starts:
 *
 * - **Nine** (`state.rules === "nine"`, every run the web starts now): nine lives. A wrong number
 *   costs one and a hint costs one; a hint never takes the last. Checked as under lives.
 * - **Lives** (`"lives"`, a run an app from 2026-11-26 started): three lives and three free
 *   hints. A set shows at once and waits for the server's answer (`pending`); a right digit then
 *   stays and locks, a wrong one comes off the server's board (`wrongAt`), shows red in its cell
 *   (`wrong`) for a moment and costs a life. The last life's wrong number fills in the solution
 *   (`solution`). Pencil (`pencilOn`) writes the player's own digits (`pencil`), never sent or
 *   checked: they are no part of the board.
 * - **The first rules** (a run an older app started): any digit anywhere, clashes, "Not quite" on
 *   a full grid with a mistake, unlimited hints. `lives` and `hintsLeft` are null.
 */
import { applyMove, applyReveal, clashes, isFull, N, peers, type NineLivesMove } from "@pounce/play-api/daily/nine-lives/grid";

export type Puzzle = { givens: number[] };

/** A wrong number the server took a life for. */
export type Wrong = { i: number; d: number };

export type Rules = "first" | "lives" | "nine";

/** The server's public state: the first rules' two fields, and the lives and nine rules' extra ones. */
export type BoardState = {
  cells: number[];
  hinted: number[];
  rules?: string;
  lives?: number;
  hintsLeft?: number;
  /** Every wrong number entered, in order. Never in `cells`. */
  wrong?: Wrong[];
  /** The whole solution, once the run ended out of lives. */
  solution?: number[];
};

/**
 * What a moves answer reveals under the lives and nine rules: one per wrong set. The one that leaves no
 * lives also carries the solution.
 */
export type MoveReveal = { k: "wrong"; i: number; d: number; lives: number; solution?: number[] };

/** Lives a run starts with, and the heads its row draws. */
export const LIVES = { first: 0, lives: 3, nine: 9 } as const;
export const HINTS = 3;

export type View = {
  rules: Rules;
  givens: number[];
  cells: number[];
  hinted: number[];
  clashes: Set<number>;
  selected: number | null;
  /** Pencil marks per cell, a bit per digit (bit d-1). The client's own; never sent. */
  notes: number[];
  notesOn: boolean;
  /** Pencil is on: a number writes `pencil`, here only (lives and nine). Never with `notesOn`. */
  pencilOn: boolean;
  /** The pencilled digit in each cell, 0 for none. The client's own; never sent or checked. */
  pencil: number[];
  /** The last cell placed, and a count that changes each time, so its tile pops. */
  placed: { cell: number; count: number } | null;
  /** Changes when a move makes a new clash (first rules) or a number is wrong (lives). */
  clashBump: number;
  /** Changes when "Not quite" appears. */
  notQuiteBump: number;
  /** Lives left, or null under the first rules. */
  lives: number | null;
  /** Hints left, or null under the first rules (unlimited) and nine (they cost lives). */
  hintsLeft: number | null;
  /** The wrong digit showing in each cell, 0 for none (lives). It leaves by itself (`dropWrong`). */
  wrong: number[];
  /** Every digit known wrong in each cell, a bit per digit: never sent again (lives). */
  tried: number[];
  /** Cells whose set waits for the server's answer (lives). Locked until it comes. */
  pending: number[];
  /** The solution, once the run ended out of lives: the board fills it in. */
  solution: number[] | null;
  /** The last wrong number: its cell, and a count that changes each time, so its tile shakes. */
  missed: { cell: number; count: number } | null;
};

export type Step = { view: View; move?: NineLivesMove };

/** The rules that check each set: lives and nine. */
export const hasLives = (v: View): boolean => v.lives !== null;
/** The nine rules: a hint costs a life. */
export const hintCostsLife = (v: View): boolean => v.rules === "nine";
/** Out of lives: the solution is on the board. */
export const isOut = (v: View): boolean => v.solution !== null;
export const isLocked = (v: View, cell: number): boolean =>
  v.givens[cell] !== 0 || v.hinted.includes(cell) || (hasLives(v) && v.cells[cell] !== 0);
export const isSolved = (v: View): boolean => !isOut(v) && isFull(v.cells) && v.clashes.size === 0 && v.pending.length === 0;
/** Over, either way: nothing more goes in. */
const isOver = (v: View): boolean => isSolved(v) || isOut(v);
/** Full with a clash: with one solution, that's exactly "full and wrong" (first rules only). */
export const notQuite = (v: View): boolean => !hasLives(v) && isFull(v.cells) && v.clashes.size > 0;
export const countOf = (v: View, digit: number): number => v.cells.filter((d) => d === digit).length;
/**
 * All nine of `digit` are placed and none clashes: its key rests. A clashing one keeps the key
 * awake, or a mistake could lock out the right cell.
 */
export const isDone = (v: View, digit: number): boolean =>
  countOf(v, digit) >= 9 && ![...v.clashes].some((i) => v.cells[i] === digit);
export const hasNote = (v: View, cell: number, digit: number): boolean => (v.notes[cell]! & (1 << (digit - 1))) !== 0;
/** Pencil is for runs whose numbers are checked: the first rules' cells can be changed anyway. */
export const hasPencil = hasLives;
/** A digit the server already called wrong in this cell: never sent again. */
export const wasTried = (v: View, cell: number, digit: number): boolean => (v.tried[cell]! & bit(digit)) !== 0;
/** The hint button has nothing left to give: no hints, or (nine) only the last life. */
export const hintsSpent = (v: View): boolean => (hintCostsLife(v) ? v.lives! <= 1 : v.hintsLeft === 0);

const bit = (d: number): number => 1 << (d - 1);

/** The rules a state plays. A name a newer server gave plays as nine, the newest rules here. */
const rulesOf = (state: BoardState | undefined): Rules => (state?.rules === undefined ? "first" : state.rules === "lives" ? "lives" : "nine");

/** The lives and nine rules' fields from the server's state; the first rules' when it has none. */
function livesOf(state: BoardState | undefined, watching = false): Pick<View, "rules" | "lives" | "hintsLeft" | "wrong" | "tried" | "solution"> {
  const wrong = new Array<number>(N).fill(0);
  const tried = new Array<number>(N).fill(0);
  const rules = rulesOf(state);
  if (state === undefined || rules === "first") return { rules: "first", lives: null, hintsLeft: null, wrong, tried, solution: null };
  for (const w of state.wrong ?? []) {
    tried[w.i] = tried[w.i]! | bit(w.d);
    // A TV shows the latest wrong number in each cell still open; a player saw theirs come and go.
    if (watching && state.cells[w.i] === 0) wrong[w.i] = w.d;
  }
  return {
    rules,
    lives: state.lives ?? LIVES[rules],
    hintsLeft: rules === "nine" ? null : (state.hintsLeft ?? HINTS),
    wrong,
    tried,
    solution: state.solution ? [...state.solution] : null,
  };
}

/** The board to play, or (`watching`) as a TV shows it, with each open cell's last wrong number. */
export function start(puzzle: Puzzle, state?: BoardState, watching = false): View {
  const cells = state ? [...state.cells] : [...puzzle.givens];
  const lives = livesOf(state, watching);
  const v: View = {
    givens: [...puzzle.givens],
    cells,
    hinted: state ? [...state.hinted] : [],
    clashes: new Set(lives.lives === null ? clashes(cells) : []),
    selected: null,
    notes: new Array<number>(N).fill(0),
    notesOn: false,
    pencilOn: false,
    pencil: new Array<number>(N).fill(0),
    placed: null,
    clashBump: 0,
    notQuiteBump: 0,
    pending: [],
    missed: null,
    ...lives,
  };
  const first = cells.indexOf(0);
  return { ...v, selected: isOver(v) || first < 0 ? null : first };
}

export function tap(v: View, cell: number): View {
  return isOver(v) ? v : { ...v, selected: cell };
}

/** Arrow keys: move the selection, wrapping at the edges. */
export function move(v: View, dr: number, dc: number): View {
  if (isOver(v)) return v;
  const at = v.selected ?? 0;
  const r = (Math.floor(at / 9) + dr + 9) % 9;
  const c = ((at % 9) + dc + 9) % 9;
  return { ...v, selected: r * 9 + c };
}

/** Notes and Pencil: one at a time. */
export const toggleNotes = (v: View): View => ({ ...v, notesOn: !v.notesOn, pencilOn: false });
export const togglePencil = (v: View): View => (hasPencil(v) ? { ...v, pencilOn: !v.pencilOn, notesOn: false } : v);

/** Clear: every pencilled digit goes. */
export const clearPencil = (v: View): View => (v.pencil.some(Boolean) ? { ...v, pencil: new Array<number>(N).fill(0) } : v);

/** `list` with `value` at `cell`; the same list when it is there already. */
function put(list: number[], cell: number, value: number): number[] {
  if (list[cell] === value) return list;
  const out = [...list];
  out[cell] = value;
  return out;
}

/** The pad kept from an earlier visit, in the cells still open. */
export function restore(v: View, pad: { notes: number[]; pencil: number[] } | null): View {
  if (!pad || isOver(v)) return v;
  const keep = (list: number[]) => list.map((x, i) => (v.cells[i] === 0 ? x : 0));
  return { ...v, notes: keep(pad.notes), pencil: hasPencil(v) ? keep(pad.pencil) : v.pencil };
}

/** A wrong number has shown long enough: its cell is empty again, with whatever was noted there. */
export const dropWrong = (v: View, cell: number): View => (v.wrong[cell] ? { ...v, wrong: put(v.wrong, cell, 0) } : v);

/**
 * A number pressed: the cell's pencilled digit while Pencil is on (the same again takes it out), a
 * note in notes mode, else the cell's digit. First rules: the same digit twice clears it. Lives: a
 * set, shown at once and waiting for the server; a digit already known wrong in that cell does
 * nothing (its key is dimmed).
 */
export function press(v: View, digit: number): Step {
  const cell = v.selected;
  if (cell === null || isOver(v) || isLocked(v, cell)) return { view: v };
  if (v.pencilOn) return { view: { ...dropWrong(v, cell), pencil: put(v.pencil, cell, v.pencil[cell] === digit ? 0 : digit) } };
  if (v.notesOn) {
    // Notes under a pencilled digit are out of sight: they wait.
    if (v.cells[cell] !== 0 || v.pencil[cell] !== 0) return { view: v };
    return { view: { ...dropWrong(v, cell), notes: put(v.notes, cell, v.notes[cell]! ^ bit(digit)) } };
  }
  if (!hasLives(v)) return play(v, v.cells[cell] === digit ? { k: "clear", i: cell } : { k: "set", i: cell, d: digit });
  if (wasTried(v, cell, digit)) return { view: v };
  const cells = [...v.cells];
  cells[cell] = digit;
  const wrong = [...v.wrong];
  wrong[cell] = 0;
  const m: NineLivesMove = { k: "set", i: cell, d: digit };
  // The notes it would settle wait for the server's answer: a wrong number settles none.
  const out = refresh({ ...v, cells, wrong, pencil: put(v.pencil, cell, 0), pending: [...v.pending, cell], placed: { cell, count: (v.placed?.count ?? 0) + 1 } });
  return { view: out, move: m };
}

/** Erase (first rules), and Backspace: a digit (first rules), a pencilled one, or the notes. */
export function erase(v: View): Step {
  const cell = v.selected;
  if (cell === null || isOver(v) || isLocked(v, cell)) return { view: v };
  if (!hasLives(v) && v.cells[cell] !== 0) return play(v, { k: "clear", i: cell });
  if (v.pencil[cell] !== 0) return { view: { ...v, pencil: put(v.pencil, cell, 0) } };
  const notes = [...v.notes];
  notes[cell] = 0;
  return { view: { ...v, notes } };
}

/**
 * The server answered the batch that carried `m` (lives). A set it didn't call wrong (`wrongAt`
 * comes first, with the batch's reveals) was right: it stays, locked.
 */
export function answered(v: View, m: NineLivesMove): View {
  if (m.k !== "set" || !v.pending.includes(m.i)) return v;
  return refresh({ ...v, notes: settledNotes(v, m.i, m.d), pending: v.pending.filter((i) => i !== m.i) });
}

/** The server called a set wrong: it comes off the board, shows red, and a life goes. */
export function wrongAt(v: View, r: { i: number; d: number; lives: number }): View {
  const cells = [...v.cells];
  if (cells[r.i] === r.d && !v.hinted.includes(r.i)) cells[r.i] = 0;
  const wrong = [...v.wrong];
  wrong[r.i] = r.d;
  const tried = [...v.tried];
  tried[r.i] = tried[r.i]! | bit(r.d);
  return {
    ...v,
    cells,
    wrong,
    tried,
    pending: v.pending.filter((i) => i !== r.i),
    lives: Math.max(0, Math.min(v.lives ?? r.lives, r.lives)),
    missed: { cell: r.i, count: (v.missed?.count ?? 0) + 1 },
    clashBump: v.clashBump + 1,
  };
}

/** Out of lives: the server's solution fills in the board. */
export function revealSolution(v: View, cells: number[]): View {
  return { ...clearPencil(v), pencilOn: false, notesOn: false, solution: [...cells], pending: [], selected: null, lives: 0 };
}

/**
 * The server's hint filled `i` with `d`. Under nine it cost a life: `r.lives` is what was left
 * after it. Said twice, or late, it never counts again.
 */
export function reveal(v: View, r: { i: number; d: number; lives?: number }): View {
  const cost = v.hinted.includes(r.i) ? 0 : 1;
  const lives = hintCostsLife(v) ? Math.max(0, Math.min(v.lives!, r.lives ?? v.lives! - cost)) : v.lives;
  const next = applyReveal({ cells: v.cells, hinted: v.hinted }, r);
  const wrong = [...v.wrong];
  wrong[r.i] = 0;
  const hintsLeft = v.hintsLeft === null ? null : Math.max(0, v.hintsLeft - 1);
  const out = { ...v, cells: next.cells, hinted: next.hinted, selected: r.i, wrong, hintsLeft, lives, pencil: put(v.pencil, r.i, 0), pending: v.pending.filter((i) => i !== r.i) };
  return placed(out, r.i, r.d);
}

/**
 * The server's own board (a correction, or an older app took the run back to the first rules): it
 * wins. Notes stay, and pencilled digits and wrong numbers still showing in cells still open.
 */
export function adopt(v: View, state: BoardState): View {
  const rules = livesOf(state);
  const kept = (list: number[]) => (rules.lives === null ? rules.wrong : list.map((d, i) => (state.cells[i] === 0 ? d : 0)));
  const mode = rules.lives === null ? { pencilOn: false } : {};
  return refresh({ ...v, cells: [...state.cells], hinted: [...state.hinted], pending: [], ...rules, ...mode, pencil: kept(v.pencil), wrong: kept(v.wrong) });
}

function play(v: View, m: NineLivesMove): Step {
  const next = applyMove(v.givens, { cells: v.cells, hinted: v.hinted }, m);
  if (!next) return { view: v };
  const moved = { ...v, cells: next.cells };
  return { view: m.k === "set" ? placed(moved, m.i, m.d) : refresh(moved), move: m };
}

/** The notes once `digit` is in `cell`: none there, and not that digit anywhere it would clash. */
function settledNotes(v: View, cell: number, digit: number): number[] {
  const notes = [...v.notes];
  notes[cell] = 0;
  for (const p of peers(cell)) notes[p] = notes[p]! & ~bit(digit);
  return notes;
}

function placed(v: View, cell: number, digit: number): View {
  const out = refresh({ ...v, notes: settledNotes(v, cell, digit), placed: { cell, count: (v.placed?.count ?? 0) + 1 } });
  const newClash = out.clashes.has(cell) && !v.clashes.has(cell);
  return newClash ? { ...out, clashBump: out.clashBump + 1 } : out;
}

function refresh(v: View): View {
  // Under lives a clash isn't the test (the server is): only a wrong number shows red.
  const out = { ...v, clashes: new Set(hasLives(v) ? [] : clashes(v.cells)) };
  const bump = notQuite(out) && !notQuite(v) ? 1 : 0;
  return { ...out, notQuiteBump: out.notQuiteBump + bump, selected: isOver(out) ? null : out.selected };
}
