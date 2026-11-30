import { describe, expect, test } from "vitest";

import { seedOf } from "../../../tests/seeds";
import { createRng } from "../../rules/rng";
import { giveUp, HINT_PENALTY_MS, moves, newRun, restart, startView, useHint, type RunState } from "../run-core";

import { LIVES_RULES, NINE, NINE_RULES, nineLives } from "./module";

import type { NineLivesState } from "./grid";
import type { DailyModule } from "../module";

/**
 * The `"nine"` rules (spec, "Nine Lives: nine lives", JD 2026-11-30): nine lives; a wrong number
 * costs one and a hint costs one; a hint never takes the last. Checking is the `"lives"` rules'.
 */
const m = nineLives as unknown as DailyModule;
const date = "2027-01-04"; // a Monday
const p = nineLives.make(createRng(seedOf(7)), 1, { date, key: seedOf(8) });
const open = p.givens.flatMap((d, i) => (d === 0 ? [i] : []));
const T0 = Date.UTC(2027, 0, 4, 18);
const wrongDigit = (i: number) => (p.solution[i]! % 9) + 1;
const right = (i: number) => ({ k: "set", i, d: p.solution[i]! });
const wrong = (i: number) => ({ k: "set", i, d: wrongDigit(i) });
const stateOf = (r: RunState) => r.state as NineLivesState;

function run(rules?: string): RunState {
  return newRun(m, p, { id: "r", playerId: "me", game: "nine-lives", date, zone: "America/Los_Angeles", now: T0, ...(rules ? { rules } : {}) });
}

/** Plays `list` one move per batch, ten seconds apart, from the run's seq. */
function play(r: RunState, list: unknown[], at = T0) {
  return list.map((mv, k) => moves(m, p, r, r.seq, [mv], at + (k + 1) * 10_000));
}

const hint = (r: RunState, at = T0 + 1_000) => useHint(m, p, r, at, r.hints);

describe("Nine Lives with nine lives: what start says", () => {
  test("a run that asks starts with nine lives, eight of them a hint's to take, and no time for hints", () => {
    const v = startView(m, p, run(NINE_RULES), T0);
    expect(v.state).toEqual({ cells: p.givens, hinted: [], rules: "nine", lives: 9, hintsLeft: 8, wrong: [] });
    expect(NINE).toBe(9);
    expect(v.hintMs).toBe(0);
    expect(JSON.stringify(v)).not.toContain(JSON.stringify(p.solution));
  });

  test("a run that asks for lives still gets three lives and three free hints, as TestFlight builds do", () => {
    const r = run(LIVES_RULES);
    expect(startView(m, p, r, T0).state).toMatchObject({ rules: "lives", lives: 3, hintsLeft: 3 });
    for (let k = 0; k < 3; k++) expect(hint(r)).toMatchObject({ ok: true, reveals: [{ i: expect.any(Number), d: expect.any(Number) }] });
    expect(startView(m, p, r, T0).state).toMatchObject({ lives: 3, hintsLeft: 0 });
    expect(hint(r)).toMatchObject({ ok: false, error: "illegal" });
  });
});

describe("Nine Lives with nine lives: a wrong number costs one", () => {
  test("it reveals itself, never reaches the board, and takes a hint with it", () => {
    const r = run(NINE_RULES);
    const i = open[0]!;
    expect(play(r, [wrong(i)])[0]).toEqual({ ok: true, seq: 1, reveals: [{ k: "wrong", i, d: wrongDigit(i), lives: 8 }], progress: 0, result: null });
    expect(stateOf(r).cells[i]).toBe(0);
    expect(startView(m, p, r, T0 + 20_000).state).toMatchObject({ rules: "nine", lives: 8, hintsLeft: 7, wrong: [{ i, d: wrongDigit(i) }] });
  });

  test("a right number locks and costs nothing; clear is illegal", () => {
    const r = run(NINE_RULES);
    const i = open[0]!;
    expect(play(r, [right(i)])[0]).toMatchObject({ ok: true, reveals: [] });
    expect(moves(m, p, r, 1, [wrong(i)], T0 + 60_000)).toMatchObject({ ok: false, error: "illegal" });
    expect(moves(m, p, r, 1, [{ k: "clear", i: open[1]! }], T0 + 60_000)).toMatchObject({ ok: false, error: "illegal" });
    expect(stateOf(r).lives).toBe(9);
  });

  test("the ninth ends the run missed with the solution; the eighth doesn't", () => {
    const r = run(NINE_RULES);
    const answers = play(r, open.slice(0, 9).map(wrong));
    expect(answers.map((a) => (a.ok ? (a.reveals[0] as { lives: number }).lives : a.error))).toEqual([8, 7, 6, 5, 4, 3, 2, 1, 0]);
    expect(answers[7]).toMatchObject({ ok: true, result: null });
    expect(JSON.stringify(answers[7])).not.toContain("solution");
    expect(answers[8]).toMatchObject({ reveals: [{ lives: 0, solution: p.solution }], result: { outcome: "missed", hints: 0 } });
    expect(startView(m, p, r, T0 + 99_000).state).toMatchObject({ rules: "nine", lives: 0, hintsLeft: 0, solution: p.solution });
    expect(hint(r)).toMatchObject({ ok: false, error: "over" });
  });
});

describe("Nine Lives with nine lives: a hint costs one", () => {
  test("it fills a cell, says the lives left, and adds no time", () => {
    const r = run(NINE_RULES);
    const a = hint(r);
    expect(a).toMatchObject({ ok: true, reveals: [{ i: expect.any(Number), d: expect.any(Number), lives: 8 }] });
    const { i, d } = (a as unknown as { reveals: [{ i: number; d: number }] }).reveals[0];
    expect(d).toBe(p.solution[i]);
    expect(startView(m, p, r, T0 + 2_000).state).toMatchObject({ lives: 8, hintsLeft: 7, hinted: [i], wrong: [] });
    // A resent hint gets its own answer, and costs nothing more.
    expect(useHint(m, p, r, T0 + 3_000, 0)).toEqual(a);
    expect(stateOf(r).lives).toBe(8);
    const rest = open.filter((c) => c !== i);
    play(r, rest.map(right));
    expect(r.result).toMatchObject({ outcome: "solved", hints: 1, timeMs: rest.length * 10_000 });
  });

  test("never the last life: eight hints, then it is refused and nothing changes", () => {
    const r = run(NINE_RULES);
    for (let k = 8; k > 0; k--) expect(hint(r)).toMatchObject({ ok: true, reveals: [{ lives: k }], result: null });
    expect(hint(r)).toMatchObject({ ok: false, error: "illegal" });
    expect(startView(m, p, r, T0 + 2_000).state).toMatchObject({ lives: 1, hintsLeft: 0 });
    expect(r.hints).toBe(8);
    expect(r.ended).toBeNull();
    // A miss on the last life ends it.
    const still = open.find((i) => stateOf(r).cells[i] === 0)!;
    expect(play(r, [wrong(still)])[0]).toMatchObject({ reveals: [{ lives: 0, solution: p.solution }], result: { outcome: "missed", hints: 8 } });
  });

  test("misses and hints share the nine", () => {
    const r = run(NINE_RULES);
    play(r, open.slice(0, 4).map(wrong));
    for (let k = 0; k < 4; k++) hint(r);
    expect(stateOf(r).lives).toBe(1);
    expect(hint(r)).toMatchObject({ ok: false, error: "illegal" });
  });

  test("a hint that fills the last cell solves it", () => {
    const r = run(NINE_RULES);
    play(r, open.slice(0, -1).map(right));
    expect(hint(r, T0 + 999_000)).toMatchObject({ ok: true, reveals: [{ i: open.at(-1), lives: 8 }], result: { outcome: "solved", hints: 1 } });
  });
});

describe("an app that can't show nine lives never plays by them", () => {
  const nineRun = () => {
    const r = run(NINE_RULES);
    play(r, [right(open[0]!), wrong(open[1]!)]);
    hint(r, T0 + 30_000);
    return r;
  };

  test.each([
    ["lives (the TestFlight builds)", LIVES_RULES],
    ["nothing (1.2 and before)", undefined],
    ["rules the server doesn't know", "hearts"],
  ])("a start asking for %s puts an open nine run back on the first rules, for good", (_, rules) => {
    const r = nineRun();
    const { hinted, cells } = stateOf(r);
    expect(restart(m, p, r, NINE_RULES)).toBe(false);
    expect(restart(m, p, r, rules)).toBe(true);
    const v = startView(m, p, r, T0 + 40_000);
    expect(v.state).toEqual({ cells, hinted });
    expect(v.hintMs).toBe(HINT_PENALTY_MS);
    // Nothing brings lives back, and no number ends it.
    expect(restart(m, p, r, NINE_RULES)).toBe(false);
    expect(restart(m, p, r, rules)).toBe(false);
    const still = open.filter((i) => stateOf(r).cells[i] === 0);
    expect(play(r, still.slice(0, 9).map(wrong), T0 + 40_000).every((a) => a.ok && a.result === null)).toBe(true);
    // The hint already paid for stays free; one after costs 30 seconds.
    useHint(m, p, r, T0 + 150_000, 1);
    expect(giveUp(m, p, r, T0 + 200_000, 100_000)).toMatchObject({ result: { hints: 2, timeMs: 100_000 + HINT_PENALTY_MS } });
  });

  test("a start asking for nine on an open run begun under older rules keeps that run's rules", () => {
    const lives = run(LIVES_RULES);
    play(lives, [wrong(open[0]!)]);
    expect(restart(m, p, lives, NINE_RULES)).toBe(false);
    expect(startView(m, p, lives, T0 + 20_000).state).toMatchObject({ rules: "lives", lives: 2, hintsLeft: 3 });
    const first = run();
    expect(restart(m, p, first, NINE_RULES)).toBe(false);
    expect(startView(m, p, first, T0).state).toEqual({ cells: p.givens, hinted: [] });
    expect(startView(m, p, first, T0).hintMs).toBe(HINT_PENALTY_MS);
  });

  test("an ended nine run is left as it is", () => {
    const r = run(NINE_RULES);
    play(r, open.slice(0, 9).map(wrong));
    expect(restart(m, p, r, LIVES_RULES)).toBe(false);
    expect(restart(m, p, r, undefined)).toBe(false);
    expect(startView(m, p, r, T0 + 100_000).state).toMatchObject({ rules: "nine", lives: 0 });
  });
});
