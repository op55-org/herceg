import { describe, expect, it } from "vitest";
import { hoverItems } from "../page/targets.ts";
import { scenario } from "../scenarios/index.ts";
import { HOVER_ROUNDS, movesOf, roundsOf, scaled } from "./samples.ts";

describe("--sample-scale", () => {
  it("takes 0, for one sample without warmup", () => {
    expect(scaled({ samples: 60, warmup: 10 }, 0)).toEqual({ samples: 1, warmup: 0 });
  });

  it.each([Number.NaN, Number.POSITIVE_INFINITY, -0.5])("refuses %d", (scale) => {
    expect(() => scaled({ samples: 60, warmup: 10 }, scale)).toThrow(
      `--sample-scale: ${scale} is not a scale; give a number of 0 or more`,
    );
  });
});

describe("a scenario's rounds", () => {
  it.each([
    // Scenario, `--sample-scale`, samples in all, and in each round.
    ["hover-line-medium", 0, 1, [1]],
    ["hover-line-medium", 0.5, 30, [5, 5, 5, 5, 5, 5]],
    ["hover-line-medium", 1, 60, [10, 10, 10, 10, 10, 10]],
    ["hover-line-large", 0, 1, [1]],
    ["hover-line-large", 0.1, 3, [1, 1, 1]],
    ["hover-line-large", 0.5, 15, [2, 3, 2, 3, 2, 3]],
    ["hover-line-large", 1, 30, [5, 5, 5, 5, 5, 5]],
  ])("share out %s's samples at scale %d: %d", (id, scale, samples, counts) => {
    const s = scaled(scenario(id), scale);
    expect(s.samples).toBe(samples);
    expect(roundsOf(s).map(({ count }) => count)).toEqual(counts);
    expect(counts.length).toBeLessThanOrEqual(HOVER_ROUNDS);
  });

  it("are one, of every sample, for anything but hover", () => {
    expect(roundsOf(scenario("zoom-line-large"))).toEqual([{ index: 0, offset: 0, count: 30 }]);
  });

  it.each(["hover-line-medium", "hover-line-large", "hover-scatter-medium"])(
    "measure the moves one block of %s would, each after its warmup",
    (id) => {
      for (const scale of [0, 0.5, 1]) {
        const s = scaled(scenario(id), scale);
        const path = hoverItems(s.chart, s.points, s.warmup + s.samples);
        const moves = roundsOf(s).map((round) => movesOf(path, s.warmup, round));
        expect(moves.flatMap((round) => round.slice(s.warmup))).toEqual(path.slice(s.warmup));
        for (const [k, round] of roundsOf(s).entries())
          expect(moves[k]).toHaveLength(s.warmup + round.count);
      }
    },
  );
});
