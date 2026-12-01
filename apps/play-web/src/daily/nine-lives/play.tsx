/**
 * Nine Lives being played: the quilt, the lives, the number keys, and Notes, Pencil and Hint
 * (Notes, Erase and Hint on the first rules). While Pencil is on, Clear is where Notes was. The
 * Daily Dish host draws everything else (the bar, the clock, give up, the end).
 *
 * The status row between the quilt and the keys (beside the quilt on wide screens, above the keys)
 * holds the lives (nine cats' heads, or three on the older lives rules) and, in the same room, the
 * lines the board says: "Out of lives", "Not quite" for a run on the first rules, and each of its
 * two tips, once, in the heads' place for a moment (a tip never covers a control). The
 * Hint button shows what a hint costs: a cat's head (nine), or the hints left (lives).
 */
import { useEffect, useMemo, useRef, useState } from "preact/hooks";

import { buzz } from "../../lib/haptics";
import { play } from "../../lib/sound";
import { learnTip, tipLearned } from "../../ui/common";

import { LifeIcon, Lives, NineLivesGrid, PawDefs, PawTile } from "./grid";
import {
  adopt,
  answered,
  clearPencil,
  dropWrong,
  erase,
  hasLives,
  hasPencil,
  hintCostsLife,
  hintsSpent,
  isDone,
  isOut,
  isSolved,
  LIVES,
  move,
  notQuite,
  press,
  restore,
  reveal,
  revealSolution,
  start,
  tap,
  toggleNotes,
  togglePencil,
  wasTried,
  wrongAt,
  type BoardState,
  type Puzzle,
  type Step,
  type View,
} from "./model";
import { loadPad, savePad } from "./pad";
import { PencilDigit } from "./pencil";

import type { NineLivesDriver } from "./local";

const ARROWS: Record<string, [number, number]> = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };

/** The first life gone, to a miss or a hint (the nine rules), and the first time Pencil goes on. */
const TIPS = {
  cost: { id: "nine-lives.cost", text: "A miss or a hint costs a life." },
  pencil: { id: "nine-lives.pencil", text: "Pencil isn't checked." },
} as const;

/**
 * `run`: what this device keeps the player's notes and pencil under. `playing` false: the run has ended (the host keeps the board up under its end screen), so the
 * board takes no more input.
 */
export function NineLivesPlay(props: { puzzle: Puzzle; state?: BoardState; driver: NineLivesDriver; playing?: boolean; run?: string }) {
  const { run } = props;
  const [view, setView] = useState<View>(() => {
    const v = start(props.puzzle, props.state);
    return run && (props.playing ?? true) ? restore(v, loadPad(run)) : v;
  });
  const [asking, setAsking] = useState(false);
  /** The tip in the lives' row. Its time is its animation's (`nl-line`, which waits for the head to go). */
  const [line, setLine] = useState<keyof typeof TIPS | null>(null);
  const lineUp = useRef(false);
  const solved = isSolved(view);
  const out = isOut(view);
  const lives = hasLives(view);
  const nine = hintCostsLife(view);
  const live = (props.playing ?? true) && !solved && !out;

  /** A tip shows, the first time ever on this device. */
  const showLine = (tip: keyof typeof TIPS): void => {
    if (!live || tipLearned(TIPS[tip].id)) return;
    lineUp.current = false;
    setLine(tip);
  };
  const endLine = (tip: keyof typeof TIPS): void => setLine((l) => (l === tip ? null : l));
  /** A press on a key or a cell ends the cost's line, once it is up. */
  const pressed = (): void => {
    if (lineUp.current) endLine("cost");
  };
  useEffect(() => {
    if (view.pencilOn) showLine("pencil");
    else endLine("pencil");
  }, [view.pencilOn]);
  // A life went: the heads are back at once to show it, and the first time, the line after.
  const livesWere = useRef(view.lives);
  useEffect(() => {
    const went = view.lives !== null && livesWere.current !== null && view.lives < livesWere.current;
    livesWere.current = view.lives;
    if (!went) return;
    if (lineUp.current) setLine(null);
    if (nine) showLine("cost");
  }, [view.lives]);

  // The pad is kept on this device while the run goes on, and goes with it.
  useEffect(() => {
    if (run) savePad(run, live ? { notes: view.notes, pencil: view.pencil } : null);
    if (!live) setView(clearPencil);
  }, [run, live, view.notes, view.pencil]);

  // The server's board wins when it replaces ours.
  useEffect(() => props.driver.resyncs?.((state) => setView((v) => adopt(v, state))), [props.driver]);

  // Lives and nine: the server calls a number wrong (a life goes); the last life brings the solution.
  useEffect(
    () =>
      props.driver.reveals?.((r) => {
        if (r.k !== "wrong") return;
        const { solution } = r;
        setView((v) => (solution ? revealSolution(wrongAt(v, r), solution) : wrongAt(v, r)));
        play("nope", 0.6);
        buzz("nope");
      }),
    [props.driver],
  );

  const apply = (step: Step): void => {
    if (!live) return;
    const m = step.move;
    if (m) {
      if (lives) {
        // Every set goes at once: its answer (right, or a life) is what the board waits for.
        void Promise.resolve(props.driver.send(m, true)).then(() => setView((v) => answered(v, m)));
        play("tick", 0.5);
        buzz("tap");
      } else {
        void props.driver.send(m, isSolved(step.view));
        const clash = step.view.clashBump !== view.clashBump;
        play(clash ? "nope" : "tick", 0.5);
        buzz(clash ? "nope" : "tap");
      }
    } else if (step.view.pencilOn && step.view !== view) {
      endLine("pencil");
      play("tick", 0.35);
      buzz("tap");
    }
    setView(step.view);
  };

  useEffect(() => {
    if (solved) {
      play("sparkle", 0.7);
      buzz("win");
    }
  }, [solved]);

  const onKey = (e: KeyboardEvent): void => {
    if (!live) return;
    const arrow = ARROWS[e.key];
    if (arrow) {
      e.preventDefault();
      setView(move(view, arrow[0], arrow[1]));
    } else if (/^[1-9]$/.test(e.key)) {
      e.preventDefault();
      pressed();
      apply(press(view, Number(e.key)));
    } else if (e.key === "Backspace" || e.key === "Delete" || e.key === "0") {
      e.preventDefault();
      apply(erase(view));
    } else if (e.key === "n" || e.key === "N") {
      setView(toggleNotes(view));
    } else if (e.key === "p" || e.key === "P") {
      setView(togglePencil(view));
    }
  };

  const askHint = async (): Promise<void> => {
    if (asking || !live || hintsSpent(view)) return;
    setAsking(true);
    try {
      const r = await props.driver.hint();
      if (r) {
        setView((v) => reveal(v, r));
        endLine("pencil");
        if (nine) {
          // A life goes, as it does for a miss: the head pops off the row.
          play("nope", 0.6);
          buzz("nope");
        }
      }
    } finally {
      setAsking(false);
    }
  };

  // The heads change only when a life goes: the same element otherwise, so a move never walks them.
  const heads = useMemo(() => (lives ? <Lives id="nl-lives" lives={view.lives!} of={LIVES[view.rules]} /> : null), [lives, view.lives, view.rules]);
  const pencil = hasPencil(view);
  const mode = view.pencilOn ? "pencil" : view.notesOn ? "notes" : "play";
  const said = view.missed && view.wrong[view.missed.cell] && !out ? `${view.wrong[view.missed.cell]}, wrong. ${view.lives} ${view.lives === 1 ? "life" : "lives"} left` : "";
  const message = out ? "Out of lives" : notQuite(view) ? "Not quite" : "";
  const spent = hintsSpent(view);
  const shown = live ? line : null;

  return (
    <div class={`nl-play${lives ? " nl-has-lives" : ""}${view.pencilOn ? " nl-pencilling" : ""}`}>
      <PawDefs />
      <div class="nl-layout">
        <div class="nl-board-slot">
          <NineLivesGrid view={view} solved={solved} onTap={(cell) => {
              if (!live) return;
              pressed();
              setView(tap(view, cell));
            }} onKey={onKey} onGone={(cell) => setView((v) => dropWrong(v, cell))} />
        </div>
        <div class="nl-side">
          <div class={`nl-status${message ? " nl-saying" : ""}${shown ? ` nl-lining nl-lining-${shown}` : ""}`}>
            {heads}
            <div class={`nl-not-quite${message ? " nl-show" : ""}`} key={out ? "out" : view.notQuiteBump} role="status" aria-live="polite">
              {message}
            </div>
            {shown ? (
              <div
                class="nl-line"
                key={shown}
                aria-hidden="true"
                onAnimationStart={() => {
                  lineUp.current = true;
                  learnTip(TIPS[shown].id);
                }}
                onAnimationEnd={() => setLine(null)}
              >
                {TIPS[shown].text}
              </div>
            ) : null}
          </div>
          <div class={`nl-keys${view.notesOn ? " nl-notes-on" : ""}`}>
            {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((d) => {
              const tried = mode === "play" && view.selected !== null && view.cells[view.selected] === 0 && wasTried(view, view.selected, d);
              const done = isDone(view, d) && mode === "play";
              return (
                <button
                  type="button"
                  key={d}
                  class="nl-key"
                  data-key={d}
                  disabled={done || tried || !live}
                  aria-label={mode === "pencil" ? `Pencil ${d}` : mode === "notes" ? `Note ${d}` : String(d)}
                  onClick={() => {
                    pressed();
                    apply(press(view, d));
                  }}
                >
                  {mode === "pencil" ? (
                    <span class="nl-pencil-key">
                      <PencilDigit digit={d} />
                    </span>
                  ) : (
                    <PawTile digit={d} kind="mine" hollow={view.notesOn} />
                  )}
                </button>
              );
            })}
          </div>
          <div class="nl-tools">
            {view.pencilOn ? (
              <button
                type="button"
                key="clear"
                class="btn small violet"
                aria-label="Clear pencil"
                disabled={!live || !view.pencil.some(Boolean)}
                onClick={() => {
                  play("tick", 0.5);
                  buzz("tap");
                  setView(clearPencil);
                }}
              >
                Clear
              </button>
            ) : (
              <button
                type="button"
                key="notes"
                class={`btn small ${view.notesOn ? "nl-notes-active" : "teal"}`}
                aria-pressed={view.notesOn}
                disabled={!live}
                onClick={() => setView(toggleNotes(view))}
              >
                {view.notesOn ? "Notes on" : "Notes"}
              </button>
            )}
            {pencil ? (
              <button
                type="button"
                id="nl-pencil"
                class={`btn small ${view.pencilOn ? "nl-pencil-active" : ""}`}
                aria-pressed={view.pencilOn}
                disabled={!live}
                onClick={() => setView(togglePencil(view))}
              >
                Pencil
              </button>
            ) : (
              <button type="button" class="btn small" disabled={!live} onClick={() => apply(erase(view))}>
                Erase
              </button>
            )}
            <button
              type="button"
              id="nl-hint"
              class={`btn small magenta nl-hint${spent ? " nl-spent" : ""}`}
              disabled={asking || !live || spent}
              aria-label={nine ? "Hint, costs a life" : view.hintsLeft === null ? "Hint" : `Hint, ${view.hintsLeft} left`}
              onClick={() => void askHint()}
            >
              Hint{" "}
              {nine ? <LifeIcon /> : null}
              {view.hintsLeft === null ? null : (
                <span class="nl-hints-left" aria-hidden="true">
                  {view.hintsLeft}
                </span>
              )}
            </button>
          </div>
        </div>
      </div>
      <span class="sr-only" role="status">
        {said}
      </span>
      <span class="sr-only" role="status">
        {shown ? TIPS[shown].text : ""}
      </span>
    </div>
  );
}
