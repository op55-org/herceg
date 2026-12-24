// How many samples a scenario takes, the rounds a hover scenario takes them
// in, and each round's moves.

import type { Scenario } from "../scenarios/types.ts";

/**
 * `s` with its samples and warmup at `--sample-scale`: one sample at least,
 * never more warmup than it lists. Refuses a scale that is no finite number,
 * which would leave a hover scenario without rounds and so out of the
 * results, or a negative one.
 */
export function scaled<S extends Pick<Scenario, "samples" | "warmup">>(s: S, scale: number): S {
  if (!Number.isFinite(scale) || scale < 0)
    throw new Error(`--sample-scale: ${scale} is not a scale; give a number of 0 or more`);
  return {
    ...s,
    samples: Math.max(1, Math.round(s.samples * scale)),
    warmup: Math.round(s.warmup * Math.min(1, scale)),
  };
}

/**
 * The most rounds a hover scenario takes its samples in. Each round times
 * every library in a page of its own, meant to make a median less sensitive
 * to drift in the machine's speed than one block a library, which reads the
 * speed that block met.
 */
export const HOVER_ROUNDS = 6;

/** A part of a scenario's samples: `count` of them, from the `offset`th on. */
export interface Round {
  index: number;
  offset: number;
  count: number;
}

/** The rounds of a scenario, sharing out all its samples: one, or for hover up to `HOVER_ROUNDS`. */
export function roundsOf({ operation, samples }: Pick<Scenario, "operation" | "samples">): Round[] {
  const rounds = operation === "hover" ? Math.min(HOVER_ROUNDS, samples) : 1;
  const from = (index: number) => Math.floor((index * samples) / rounds);
  return Array.from({ length: rounds }, (_, index) => ({
    index,
    offset: from(index),
    count: from(index + 1) - from(index),
  }));
}

/**
 * A round's moves along the scenario's whole path (its warmup moves, then
 * one per sample): the round's own samples, after the `warmup` moves that
 * lead up to them on the path. The rounds together measure what one block
 * would.
 */
export function movesOf<T>(path: readonly T[], warmup: number, { offset, count }: Round): T[] {
  return path.slice(offset, offset + warmup + count);
}
