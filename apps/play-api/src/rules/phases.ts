import { buildGroup, type Group, type Requirement } from "./groups";

import type { CardId } from "./cards";

const set = (size: number): Requirement => ({ kind: "set", size });
const run = (size: number): Requirement => ({ kind: "run", size });
const coat = (size: number): Requirement => ({ kind: "coat", size });

/** The 10 phases; index 0 = phase 1. */
export const PHASES: readonly (readonly Requirement[])[] = [
  [set(3), set(3)],
  [set(3), run(4)],
  [set(4), run(4)],
  [run(7)],
  [run(8)],
  [run(9)],
  [set(4), set(4)],
  [coat(7)],
  [set(5), set(2)],
  [set(5), set(3)],
];

/** What a full game is played to: every phase. */
export const FULL_LEVELS = 10;
/** A short game: sets and a run, in about a quarter of a full game's turns (docs/game-brief.md). */
export const SHORT_LEVELS = 3;

/** What a table chose in its lobby: how many phases to play to. */
export type CatTowerOptions = { levels: typeof SHORT_LEVELS | typeof FULL_LEVELS };

/** The phases a seat finishes to end the game: a game or a lobby that says nothing plays them all. */
export const levelsOf = (s: { levels?: number } | null | undefined): number => s?.levels ?? FULL_LEVELS;

/** The level a seat shows (1 up): the one it is on, or the last once it has finished. */
export const levelShown = (phase: number | undefined, levels: number): number => Math.min((phase ?? 0) + 1, levels);

/**
 * Validate a lay-down against a phase. `groups` must be in `PHASES[phaseIndex]`
 * order and share no cards. Returns the built groups, or null if anything is
 * invalid.
 */
export function matchPhase(
  phaseIndex: number,
  groups: { cards: CardId[]; runStart?: number }[],
): Group[] | null {
  const reqs = PHASES[phaseIndex];
  if (reqs === undefined || groups.length !== reqs.length) return null;
  const seen = new Set<CardId>();
  const built: Group[] = [];
  for (const [i, req] of reqs.entries()) {
    const g = groups[i] as { cards: CardId[]; runStart?: number };
    for (const id of g.cards) {
      if (seen.has(id)) return null;
      seen.add(id);
    }
    const group = buildGroup(req, g.cards, g.runStart);
    if (group === null) return null;
    built.push(group);
  }
  return built;
}
