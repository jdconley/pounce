// @vitest-environment happy-dom
/**
 * Nine Lives' nine rules on the web (docs/daily-protocol.md "## Nine Lives", JD 2026-11-30): nine
 * lives, and a miss or a hint costs one. The board model, the play screen against a fake run
 * session, and the TV's watch view. `daily-nine-lives-lives.test.ts` has the older lives rules.
 */
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, test } from "vitest";

import nineLives from "../src/daily/nine-lives/dish";
import { SAMPLE_GIVENS, SAMPLE_SOLUTION } from "../src/daily/nine-lives/local";
import { adopt, hasLives, hintCostsLife, hintsSpent, press, reveal, start, tap, wrongAt, type BoardState, type View } from "../src/daily/nine-lives/model";
import NineLivesWatch from "../src/daily/nine-lives/watch";
import { store } from "../src/lib/env";

import type { RunEvent, RunSession } from "../src/daily/client";
import type { Reveal } from "../src/daily/nine-lives/dish";
import type { NineLivesMove } from "@pounce/play-api/daily/nine-lives/grid";

const open = SAMPLE_GIVENS.flatMap((d, i) => (d === 0 ? [i] : []));
const right = (i: number) => SAMPLE_SOLUTION[i]!;
const wrongOf = (i: number) => (SAMPLE_SOLUTION[i]! % 9) + 1;
const nine = (extra: Partial<BoardState> = {}): BoardState => ({ cells: [...SAMPLE_GIVENS], hinted: [], rules: "nine", lives: 9, hintsLeft: 8, wrong: [], ...extra });
const fresh = (extra: Partial<BoardState> = {}): View => start({ givens: SAMPLE_GIVENS }, nine(extra));

describe("the board model under the nine rules", () => {
  test("nine lives, no hint count", () => {
    const v = fresh();
    expect([v.rules, v.lives, v.hintsLeft]).toEqual(["nine", 9, null]);
    expect([hasLives(v), hintCostsLife(v), hintsSpent(v)]).toEqual([true, true, false]);
  });

  test("all three rules read from the state; a newer server's name plays as nine", () => {
    expect(start({ givens: SAMPLE_GIVENS }, { cells: [...SAMPLE_GIVENS], hinted: [] }).rules).toBe("first");
    const lives = start({ givens: SAMPLE_GIVENS }, nine({ rules: "lives", lives: 3, hintsLeft: 3 }));
    expect([lives.rules, lives.lives, lives.hintsLeft, hintCostsLife(lives)]).toEqual(["lives", 3, 3, false]);
    expect(fresh({ rules: "more" }).rules).toBe("nine");
    // Missing counts are a fresh run's.
    expect(fresh({ lives: undefined, hintsLeft: undefined, wrong: undefined }).lives).toBe(9);
  });

  test("a hint costs a life, by the server's count; said twice, it counts once", () => {
    const i = open[0]!;
    const v = reveal(fresh(), { i, d: right(i), lives: 8 });
    expect([v.lives, v.hinted]).toEqual([8, [i]]);
    expect(reveal(v, { i, d: right(i), lives: 8 }).lives).toBe(8);
    // A server that left it out: one life.
    expect(reveal(v, { i: open[1]!, d: right(open[1]!) }).lives).toBe(7);
    // Never up: a late answer to an earlier hint.
    expect(reveal({ ...v, lives: 4 }, { i: open[2]!, d: right(open[2]!), lives: 7 }).lives).toBe(4);
  });

  test("a hint is spent on the last life, whatever took the rest", () => {
    expect(hintsSpent(fresh({ lives: 2 }))).toBe(false);
    expect(hintsSpent(fresh({ lives: 1 }))).toBe(true);
    const i = open[0]!;
    const v = wrongAt(press(tap(fresh({ lives: 2 }), i), wrongOf(i)).view, { i, d: wrongOf(i), lives: 1 });
    expect(hintsSpent(v)).toBe(true);
  });

  test("an older app's start moved the run to the first rules: adopting it drops the lives", () => {
    const v = adopt(fresh({ lives: 4 }), { cells: [...SAMPLE_GIVENS], hinted: [] });
    expect([v.rules, v.lives]).toEqual(["first", null]);
  });
});

/** A run session whose hints cost a life, as the server's do. */
function fakeSession(state: BoardState = nine()) {
  const answers: (() => void)[] = [];
  const listeners = new Set<(e: RunEvent<BoardState, Reveal>) => void>();
  let hints = 0;
  let left = state.lives ?? 9;
  const session: RunSession<{ givens: number[] }, BoardState, NineLivesMove, Reveal> = {
    start: { run: "r", game: "nine-lives", date: "2027-01-04", number: 1, level: 1, startedAt: 0, now: 0, puzzle: { givens: [...SAMPLE_GIVENS] }, state, seq: 0, hints: 0, result: null, closesAt: 1, hintMs: 0 },
    game: "nine-lives",
    result: null,
    get hints() {
      return hints;
    },
    send: () => new Promise((done) => answers.push(() => done(null))),
    flush: async () => {},
    hint: async () => {
      if (left <= 1) return null;
      left--;
      const i = open[10 + hints++]!;
      return { i, d: right(i), lives: left };
    },
    giveUp: async () => null,
    subscribe: (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    serverNow: () => 0,
    elapsedMs: () => 0,
  };
  const answer = async (reveals: Reveal[] = []) => {
    for (const r of reveals) if ("k" in r) left = r.lives;
    await act(async () => {
      listeners.forEach((fn) => fn({ kind: "accepted", seq: 1, reveals, progress: 0 }));
      answers.shift()?.();
    });
  };
  return { session, answer };
}

let root: HTMLElement | undefined;
beforeEach(() => store.remove("pounce.tips"));
afterEach(() => {
  if (root) {
    render(null, root);
    root.remove();
  }
  root = undefined;
});

function mount(session: ReturnType<typeof fakeSession>["session"]): void {
  const el = document.createElement("div");
  root = el;
  document.body.append(el);
  act(() => render(h(nineLives.Screen, { session, playing: true }), el));
}

const cell = (i: number) => root!.querySelector<HTMLButtonElement>(`[data-cell="${i}"]`)!;
const key = (d: number) => root!.querySelector<HTMLButtonElement>(`[data-key="${d}"]`)!;
const hintButton = () => root!.querySelector<HTMLButtonElement>("#nl-hint")!;
const lives = () => root!.querySelector(".nl-lives")!;
const click = (el: HTMLElement) => act(() => el.click());
const ask = async () => {
  await act(async () => hintButton().click());
  await act(async () => {});
};
/** The tip in the lives' row, and its animation as it starts and ends. */
const tips = () => [...document.querySelectorAll(".nl-line, .tip span")].map((t) => t.textContent);
const line = (type: "animationstart" | "animationend") => act(() => void document.querySelector(".nl-line")!.dispatchEvent(Object.assign(new Event(type, { bubbles: true }), { animationName: "nl-line" })));
const TIP = "A miss or a hint costs a life.";

describe("the play screen under the nine rules", () => {
  test("nine heads; the Hint button costs a life and carries no count", () => {
    mount(fakeSession().session);
    expect(lives().getAttribute("aria-label")).toBe("9 lives left");
    expect(root!.querySelectorAll(".nl-lives > .nl-life:not(.nl-lost)")).toHaveLength(9);
    expect(hintButton().getAttribute("aria-label")).toBe("Hint, costs a life");
    expect(hintButton().textContent?.trim()).toBe("Hint");
    expect(hintButton().querySelectorAll(".nl-cat")).toHaveLength(1);
    expect(root!.querySelector(".nl-hints-left")).toBeNull();
  });

  test("a hint pops a head as a miss does, and the one tip shows once for either", async () => {
    const fake = fakeSession();
    mount(fake.session);
    await ask();
    expect(lives().getAttribute("aria-label")).toBe("8 lives left");
    expect(root!.querySelectorAll(".nl-life-pop")).toHaveLength(1);
    expect(tips()).toEqual([TIP]);
    // Up, then its time is over; the next life lost shows no more.
    line("animationstart");
    line("animationend");
    expect(tips()).toEqual([]);
    await ask();
    expect(tips()).toEqual([]);
    expect(root!.querySelectorAll(".nl-lost")).toHaveLength(2);
    const i = open[0]!;
    click(cell(i));
    click(key(wrongOf(i)));
    await fake.answer([{ k: "wrong", i, d: wrongOf(i), lives: 6 }]);
    expect(lives().getAttribute("aria-label")).toBe("6 lives left");
    expect(root!.querySelectorAll(".nl-life-pop")).toHaveLength(3);
    expect(tips()).toEqual([]);
  });

  test("a miss shows the same tip", async () => {
    const fake = fakeSession();
    mount(fake.session);
    const i = open[0]!;
    click(cell(i));
    click(key(wrongOf(i)));
    await fake.answer([{ k: "wrong", i, d: wrongOf(i), lives: 8 }]);
    expect(tips()).toEqual([TIP]);
    // Said once, for a screen reader; in the lives' row, over nothing.
    expect([...root!.querySelectorAll(".sr-only")].map((e) => e.textContent)).toContain(TIP);
    expect(document.querySelector(".nl-status .nl-line")).not.toBeNull();
    // A press before it is up (the head is still going) doesn't lose it; one after ends it, and plays.
    click(cell(open[1]!));
    expect(tips()).toEqual([TIP]);
    line("animationstart");
    click(cell(open[2]!));
    expect(tips()).toEqual([]);
    expect(cell(open[2]!).getAttribute("aria-current")).toBe("true");
  });

  test("a life lost while the line is up brings the heads back, and it never shows again", async () => {
    const fake = fakeSession();
    mount(fake.session);
    await ask();
    line("animationstart");
    await ask();
    expect(tips()).toEqual([]);
    expect(lives().getAttribute("aria-label")).toBe("7 lives left");
  });

  test("at one life the Hint button is disabled", async () => {
    mount(fakeSession(nine({ lives: 2, hintsLeft: 1 })).session);
    expect(root!.querySelectorAll(".nl-life-pop")).toHaveLength(0);
    expect(hintButton().disabled).toBe(false);
    await ask();
    expect(lives().getAttribute("aria-label")).toBe("1 life left");
    expect(hintButton().disabled).toBe(true);
    expect(hintButton().classList.contains("nl-spent")).toBe(true);
    expect(root!.querySelectorAll(".nl-lost")).toHaveLength(8);
  });

  test("a lives run keeps its three heads, its hint count and no tip of its own", async () => {
    const fake = fakeSession(nine({ rules: "lives", lives: 3, hintsLeft: 3 }));
    mount(fake.session);
    expect(root!.querySelectorAll(".nl-life")).toHaveLength(3);
    expect(hintButton().getAttribute("aria-label")).toBe("Hint, 3 left");
    expect(hintButton().querySelector(".nl-hints-left")!.textContent).toBe("3");
    await ask();
    expect(lives().getAttribute("aria-label")).toBe("3 lives left");
    expect(tips()).toEqual([]);
  });

  test("out of lives: the solution, and nine ghosts", async () => {
    const fake = fakeSession(nine({ lives: 1, hintsLeft: 0 }));
    mount(fake.session);
    const i = open[0]!;
    click(cell(i));
    click(key(wrongOf(i)));
    await fake.answer([{ k: "wrong", i, d: wrongOf(i), lives: 0, solution: SAMPLE_SOLUTION }]);
    expect(root!.querySelector(".nl-not-quite")!.textContent).toBe("Out of lives");
    expect(root!.querySelectorAll(".nl-lives > .nl-lost")).toHaveLength(9);
    expect(root!.querySelectorAll(".nl-answer")).toHaveLength(open.length);
  });
});

describe("the TV's watch view under the nine rules", () => {
  const watch = (state: BoardState) => {
    const el = document.createElement("div");
    root = el;
    document.body.append(el);
    act(() => render(h(NineLivesWatch, { state, puzzle: { givens: SAMPLE_GIVENS } }), el));
    return el;
  };

  test("nine heads and the lives left in words; no hint count", () => {
    const i = open[0]!;
    const el = watch(nine({ lives: 4, hintsLeft: 3, wrong: [{ i, d: wrongOf(i) }] }));
    expect(el.querySelector(".nl-lives")!.getAttribute("aria-label")).toBe("4 lives left");
    expect(el.querySelectorAll(".nl-life")).toHaveLength(9);
    expect(el.querySelectorAll(".nl-lost")).toHaveLength(5);
    expect(el.querySelector(".nl-watch-line")!.textContent).toBe("4 lives left");
    expect(el.querySelector(`[data-cell="${i}"] .nl-clash .nl-digit`)!.textContent).toBe(String(wrongOf(i)));
    render(null, el);
    expect(watch(nine({ lives: 1, hintsLeft: 0 })).querySelector(".nl-watch-line")!.textContent).toBe("1 life left");
  });

  test("out of lives: the solution, and the words", () => {
    const el = watch(nine({ lives: 0, hintsLeft: 0, solution: SAMPLE_SOLUTION }));
    expect(el.querySelector(".nl-watch-line")!.textContent).toBe("Out of lives");
    expect(el.querySelectorAll(".nl-answer")).toHaveLength(open.length);
  });
});
