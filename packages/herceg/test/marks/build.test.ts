// The specs mark functions write of options types do not allow, as
// JavaScript or a cast may give them: more numbers than a pair, and ranges an object does not hold as its own.
import { describe, expect, it } from "vitest";
import { table } from "../../src/data/table.ts";
import {
  contour,
  geopoint,
  heatmap,
  hexbin,
  histogram,
  point,
  point3d,
  radar,
  surface,
} from "../../src/index.ts";

const t = table({ a: [1, 2, 3], b: [2, 3, 4], c: [1, 5, 9], k: ["p", "q", "r"] });

/** Options as JavaScript or a cast gives them: unchecked by the compiler. */
const loose = (options: object) => options as never;

const xyz = { x: "a", y: "b", z: "c" };
const xyc = { x: "a", y: "b", color: "c" };
const place = { longitude: "a", latitude: "b", color: "c" };
const colored = {
  contour: (more: object) => contour(t, loose({ ...xyc, ...more })),
  geopoint: (more: object) => geopoint(t, loose({ ...place, ...more })),
  heatmap: (more: object) => heatmap(t, loose({ ...xyc, ...more })),
  hexbin: (more: object) => hexbin(t, loose({ x: "a", y: "b", ...more })),
  histogram: (more: object) => histogram(t, loose({ x: "a", y: "b", ...more })),
  point: (more: object) => point(t, loose({ ...xyc, ...more })),
  point3d: (more: object) => point3d(t, loose({ ...xyz, color: "c", ...more })),
  surface: (more: object) => surface(t, loose({ ...xyz, ...more })),
};

describe("the specs of mark functions", () => {
  it.each(["geopoint", "point", "point3d", "surface"] as const)(
    "keep the two numbers of %s's domain alone",
    (name) => {
      expect(colored[name]({ colorDomain: [0, 5, 9] }).spec).toHaveProperty("colorDomain", [0, 5]);
    },
  );

  it("keep the two numbers of a radar's domain alone", () => {
    const options = { category: "k", value: "c" };
    expect(radar(t, loose({ ...options, domain: [0, 9, 20] })).spec.domain).toEqual([0, 9]);
  });

  /** A range that writes itself as another in JSON. */
  const written = (range: readonly number[]) =>
    Object.assign([...range], { toJSON: () => [0, 100] });

  it.each(["contour", "heatmap", "hexbin", "histogram"] as const)(
    "copy %s's domain whole, as its array holds it",
    (name) => {
      const { spec } = colored[name]({ colorDomain: written([0, 5, 9]) });
      expect(spec).toHaveProperty("colorDomain", [0, 5, 9]);
    },
  );
});
