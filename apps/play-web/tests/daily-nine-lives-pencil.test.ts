// @vitest-environment happy-dom
/**
 * Nine Lives' Pencil on the web (spec, "Nine Lives: pencil", JD 2026-11-30): a mode whose digits
 * are the player's own, never sent or checked; Clear; and a wrong number that leaves by itself.
 */
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, test } from "vitest";

import nineLives from "../src/daily/nine-lives/dish";
import { SAMPLE_GIVENS, SAMPLE_SOLUTION } from "../src/daily/nine-lives/local";
import { adopt, answered, clearPencil, dropWrong, erase, hasPencil, isSolved, press, restore, reveal, start, tap, togglePencil, toggleNotes, wrongAt, type BoardState, type View } from "../src/daily/nine-lives/model";
import { loadPad, savePad } from "../src/daily/nine-lives/pad";
import NineLivesWatch from "../src/daily/nine-lives/watch";
import { store } from "../src/lib/env";

import type { RunEvent, RunSession } from "../src/daily/client";
import type { Reveal } from "../src/daily/nine-lives/dish";
import type { NineLivesMove } from "@pounce/play-api/daily/nine-lives/grid";

const open = SAMPLE_GIVENS.flatMap((d, i) => (d === 0 ? [i] : []));
const [a, b] = open as [number, number];
const right = (i: number) => SAMPLE_SOLUTION[i]!;
const wrongOf = (i: number) => (SAMPLE_SOLUTION[i]! % 9) + 1;
const nine = (extra: Partial<BoardState> = {}): BoardState => ({ cells: [...SAMPLE_GIVENS], hinted: [], rules: "nine", lives: 9, hintsLeft: 8, wrong: [], ...extra });
const fresh = (extra: Partial<BoardState> = {}): View => start({ givens: SAMPLE_GIVENS }, nine(extra));
const pencilling = (v = fresh()) => togglePencil(tap(v, a));

describe("the board model's pencil", () => {
  test("writes a digit, takes it back, replaces it; nothing is sent, checked or counted", () => {
    const one = press(pencilling(), 5);
    expect(one.move).toBeUndefined();
    expect([one.view.pencil[a], one.view.cells[a], one.view.lives, one.view.pending.length, one.view.clashes.size]).toEqual([5, 0, 9, 0, 0]);
    expect(press(one.view, 5).view.pencil[a]).toBe(0);
    expect(press(one.view, 7).view.pencil[a]).toBe(7);
    // Never on a given, or a locked cell.
    const given = SAMPLE_GIVENS.findIndex((d) => d !== 0);
    const g = tap(one.view, given);
    expect(press(g, 4)).toEqual({ view: g });
  });

  test("a full board of pencil is never solved", () => {
    const cells = [...SAMPLE_SOLUTION];
    cells[a] = 0;
    const v = press(pencilling(fresh({ cells })), right(a)).view;
    expect(isSolved(v)).toBe(false);
  });

  test("Notes and Pencil turn each other off; the first rules have no pencil", () => {
    const v = togglePencil(toggleNotes(fresh()));
    expect([v.notesOn, v.pencilOn]).toEqual([false, true]);
    expect([toggleNotes(v).notesOn, toggleNotes(v).pencilOn]).toEqual([true, false]);
    const first = start({ givens: SAMPLE_GIVENS }, { cells: [...SAMPLE_GIVENS], hinted: [] });
    expect(hasPencil(first)).toBe(false);
    expect(togglePencil(first).pencilOn).toBe(false);
  });

  test("notes hide under a pencilled digit and come back", () => {
    const noted = press(toggleNotes(tap(fresh(), a)), 3).view;
    const over = press(togglePencil(noted), 8).view;
    expect([over.notes[a], over.pencil[a]]).toEqual([4, 8]);
    // A note there changes nothing while it is hidden.
    expect(press(toggleNotes(over), 6).view.notes[a]).toBe(4);
    expect(press(over, 8).view.notes[a]).toBe(4);
  });

  test("Clear wipes every pencilled digit and only those", () => {
    let v = press(pencilling(), 5).view;
    v = press(tap(v, b), 6).view;
    v = press(tap(toggleNotes(v), open[2]!), 2).view;
    const c = clearPencil(v);
    expect(c.pencil.some(Boolean)).toBe(false);
    expect(c.notes[open[2]!]).not.toBe(0);
    expect(clearPencil(c)).toBe(c);
  });

  test("with Pencil off, a number plays and replaces the pencil; a hint fills over it", () => {
    const v = togglePencil(press(pencilling(), 5).view);
    const s = press(v, right(a));
    expect(s.move).toEqual({ k: "set", i: a, d: right(a) });
    expect(s.view.pencil[a]).toBe(0);
    const hinted = reveal(v, { i: a, d: right(a), lives: 8 });
    expect(hinted.pencil[a]).toBe(0);
    expect(hinted.hinted).toEqual([a]);
  });

  test("a wrong number keeps the cell's notes and its neighbours'; a right one clears them", () => {
    const peer = open.find((i) => i !== a && Math.floor(i / 9) === Math.floor(a / 9))!;
    let v = press(toggleNotes(tap(fresh(), a)), right(a)).view;
    v = press(tap(v, peer), right(a)).view;
    const bit = 1 << (right(a) - 1);
    v = tap(toggleNotes(v), a);
    const bad = press(v, wrongOf(a));
    const missed = dropWrong(wrongAt(bad.view, { i: a, d: wrongOf(a), lives: 8 }), a);
    expect([missed.notes[a], missed.notes[peer]]).toEqual([bit, bit]);
    const good = press(missed, right(a));
    const done = answered(good.view, good.move!);
    expect([done.notes[a], done.notes[peer]]).toEqual([0, 0]);
  });

  test("a number wrong there once isn't sent again, even from the keyboard", () => {
    const bad = press(tap(fresh(), a), wrongOf(a));
    const v = dropWrong(wrongAt(bad.view, { i: a, d: wrongOf(a), lives: 8 }), a);
    expect(v.wrong[a]).toBe(0);
    expect(press(v, wrongOf(a)).move).toBeUndefined();
    // Pencil isn't checked: it may go there.
    expect(press(togglePencil(v), wrongOf(a)).view.pencil[a]).toBe(wrongOf(a));
  });

  test("Backspace takes out a pencilled digit first, then notes; neither is sent", () => {
    const v = press(togglePencil(press(toggleNotes(tap(fresh(), a)), 3).view), 8).view;
    const one = erase(v);
    expect([one.move, one.view.pencil[a], one.view.notes[a]]).toEqual([undefined, 0, 4]);
    expect(erase(one.view).view.notes[a]).toBe(0);
  });

  test("restored on a resume, only in cells still open; gone when an older app took the run back", () => {
    const v = press(toggleNotes(tap(press(pencilling(), 5).view, b)), 3).view;
    const pad = { notes: v.notes, pencil: v.pencil };
    expect(restore(fresh(), pad)).toMatchObject({ pencil: v.pencil, notes: v.notes });
    const cells = [...SAMPLE_GIVENS];
    cells[a] = right(a);
    expect(restore(fresh({ cells }), pad).pencil[a]).toBe(0);
    const server = adopt(v, nine({ cells }));
    expect([server.pencil[a], server.notes[b]]).toEqual([0, 4]);
    const first = adopt(togglePencil(toggleNotes(v)), { cells: [...SAMPLE_GIVENS], hinted: [] });
    expect([first.pencil.some(Boolean), first.pencilOn]).toEqual([false, false]);
  });
});

describe("the pad kept on this device", () => {
  beforeEach(() => store.remove("pounce.nine-lives.pads"));

  test("kept by run, and lenient about what it reads", () => {
    const pencil = new Array<number>(81).fill(0);
    pencil[a] = 5;
    const notes = new Array<number>(81).fill(0);
    notes[b] = 0b101;
    savePad("r1", { notes, pencil });
    expect(loadPad("r1")).toEqual({ notes, pencil });
    expect(loadPad("r2")).toBeNull();
    savePad("r1", null);
    expect(loadPad("r1")).toBeNull();
    for (const odd of ["{", "7", '[{"run":"r1"}]', '[{"run":"r1","notes":[[99,1],[2,"x"]],"pencil":[[3,12],[4,9]]}]']) {
      store.set("pounce.nine-lives.pads", odd);
      expect(() => loadPad("r1")).not.toThrow();
    }
    expect(loadPad("r1")!.pencil[4]).toBe(9);
    expect(loadPad("r1")!.pencil[3]).toBe(0);
  });

  test("only the last few runs", () => {
    const pencil = new Array<number>(81).fill(0);
    pencil[a] = 5;
    const notes = new Array<number>(81).fill(0);
    for (let k = 0; k < 20; k++) savePad(`r${k}`, { notes, pencil });
    expect(loadPad("r0")).toBeNull();
    expect(loadPad("r19")).not.toBeNull();
  });
});

function fakeSession(state: BoardState = nine(), result: RunSession["result"] = null) {
  const sent: NineLivesMove[] = [];
  const answers: (() => void)[] = [];
  const listeners = new Set<(e: RunEvent<BoardState, Reveal>) => void>();
  const session: RunSession<{ givens: number[] }, BoardState, NineLivesMove, Reveal> = {
    start: { run: "run-1", game: "nine-lives", date: "2027-01-04", number: 1, level: 1, startedAt: 0, now: 0, puzzle: { givens: [...SAMPLE_GIVENS] }, state, seq: 0, hints: 0, result: null, closesAt: 1, hintMs: 0 },
    game: "nine-lives",
    result,
    hints: 0,
    send: (move) => {
      sent.push(move);
      return new Promise((done) => answers.push(() => done(null)));
    },
    flush: async () => {},
    hint: async () => null,
    giveUp: async () => null,
    subscribe: (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    serverNow: () => 0,
    elapsedMs: () => 0,
  };
  const answer = async (reveals: Reveal[] = []) => {
    await act(async () => {
      listeners.forEach((fn) => fn({ kind: "accepted", seq: 1, reveals, progress: 0 }));
      answers.shift()?.();
    });
  };
  return { session, sent, answer };
}

let root: HTMLElement | undefined;
beforeEach(() => {
  store.remove("pounce.tips");
  store.remove("pounce.nine-lives.pads");
});
const unmount = () => {
  if (root) {
    render(null, root);
    root.remove();
  }
  root = undefined;
};
afterEach(unmount);

function mount(session: ReturnType<typeof fakeSession>["session"], playing = true): void {
  unmount();
  root = document.createElement("div");
  document.body.append(root);
  act(() => render(h(nineLives.Screen, { session, playing }), root!));
}

const cell = (i: number) => root!.querySelector<HTMLButtonElement>(`[data-cell="${i}"]`)!;
const key = (d: number) => root!.querySelector<HTMLButtonElement>(`[data-key="${d}"]`)!;
const button = (name: string) => [...root!.querySelectorAll<HTMLButtonElement>(".nl-tools button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").trim().startsWith(name));
const names = () => [...root!.querySelectorAll<HTMLButtonElement>(".nl-tools button")].map((x) => x.textContent!.trim());
const click = (el: HTMLElement) => act(() => el.click());
/** The tip in the lives' row, and its animation as it starts and ends. */
const tips = () => [...document.querySelectorAll(".nl-line, .tip span")].map((t) => t.textContent);
const line = (type: "animationstart" | "animationend") => act(() => void document.querySelector(".nl-line")!.dispatchEvent(Object.assign(new Event(type, { bubbles: true }), { animationName: "nl-line" })));

describe("the play screen's Pencil", () => {
  test("Notes, Pencil, Hint; Pencil on puts Clear in Notes' slot and leaves Hint where it was", () => {
    mount(fakeSession().session);
    expect(names()).toEqual(["Notes", "Pencil", "Hint"]);
    expect(button("Pencil")!.getAttribute("aria-pressed")).toBe("false");
    click(button("Pencil")!);
    expect(names()).toEqual(["Clear", "Pencil", "Hint"]);
    expect(button("Pencil")!.getAttribute("aria-pressed")).toBe("true");
    expect(button("Clear")!.disabled).toBe(true);
    expect(root!.querySelector(".nl-play")!.classList.contains("nl-pencilling")).toBe(true);
    expect(tips()).toEqual(["Pencil isn't checked."]);
    expect(root!.querySelector(".nl-status .nl-line")).not.toBeNull();
    line("animationstart");
    // Pencil off ends it; it was seen, so it never shows again.
    click(button("Pencil")!);
    expect(names()).toEqual(["Notes", "Pencil", "Hint"]);
    expect(tips()).toEqual([]);
    click(button("Pencil")!);
    expect(tips()).toEqual([]);
  });

  test("a first-rules run keeps Erase and has no Pencil", () => {
    mount(fakeSession({ cells: [...SAMPLE_GIVENS], hinted: [] }).session);
    expect(names()).toEqual(["Notes", "Erase", "Hint"]);
  });

  test("pencilled digits are drawn with no paw tile, never sent, and learned the tip", async () => {
    const fake = fakeSession();
    mount(fake.session);
    click(cell(a));
    click(button("Pencil")!);
    expect(key(5).getAttribute("aria-label")).toBe("Pencil 5");
    click(key(5));
    expect(cell(a).getAttribute("aria-label")).toMatch(/, pencil 5$/);
    expect(cell(a).querySelector(".nl-pencil-digit")).not.toBeNull();
    expect(cell(a).querySelector(".nl-tile")).toBeNull();
    expect(fake.sent).toEqual([]);
    expect(tips()).toEqual([]);
    click(button("Clear")!);
    expect(cell(a).getAttribute("aria-label")).toMatch(/empty$/);
    expect(fake.sent).toEqual([]);
  });

  test("kept through leaving and coming back; gone when the run ends", () => {
    const fake = fakeSession();
    mount(fake.session);
    click(cell(a));
    click(button("Pencil")!);
    click(key(5));
    mount(fakeSession().session);
    expect(cell(a).getAttribute("aria-label")).toMatch(/, pencil 5$/);
    mount(fakeSession().session, false);
    expect(cell(a).getAttribute("aria-label")).toMatch(/empty$/);
    expect(loadPad("run-1")).toBeNull();
  });

  test("a wrong number shows red, then leaves by itself, and its key stays dimmed for that cell only", async () => {
    const fake = fakeSession();
    mount(fake.session);
    click(cell(a));
    click(key(wrongOf(a)));
    await fake.answer([{ k: "wrong", i: a, d: wrongOf(a), lives: 8 }]);
    expect(cell(a).getAttribute("aria-label")).toMatch(/, wrong$/);
    expect(root!.querySelector(".sr-only")!.textContent).toBe(`${wrongOf(a)}, wrong. 8 lives left`);
    // Its animations: the shake's end leaves it; the last one's takes it off.
    const ended = (animationName: string) => act(() => void cell(a).querySelector(".nl-leaving")!.dispatchEvent(Object.assign(new Event("animationend", { bubbles: true }), { animationName })));
    ended("nl-wiggle");
    expect(cell(a).getAttribute("aria-label")).toMatch(/, wrong$/);
    ended("nl-leave");
    expect(cell(a).getAttribute("aria-label")).toMatch(/empty$/);
    expect(key(wrongOf(a)).disabled).toBe(true);
    click(cell(b));
    expect(key(wrongOf(a)).disabled).toBe(false);
    click(cell(a));
    click(button("Pencil")!);
    expect(key(wrongOf(a)).disabled).toBe(false);
  });

  test("the TV still shows the last wrong number, and never a pencil", () => {
    root = document.createElement("div");
    document.body.append(root);
    act(() => render(h(NineLivesWatch, { state: nine({ lives: 8, wrong: [{ i: a, d: wrongOf(a) }] }), puzzle: { givens: SAMPLE_GIVENS } }), root!));
    expect(root.querySelector(`[data-cell="${a}"] .nl-clash`)).not.toBeNull();
    expect(root.querySelector(".nl-pencil-digit")).toBeNull();
  });
});
