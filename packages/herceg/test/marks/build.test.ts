// The specs mark functions write of options types do not allow, as
// JavaScript or a cast may give them: null for an option not given, more
// numbers than a pair, and ranges an object does not hold as its own.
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
const loose = <T>(options: object) => options as T;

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
  it.each(Object.entries(colored))("leave out %s's ramp options given as null", (_, make) => {
    const { spec } = make({ colors: null, colorDomain: null });
    expect(spec).not.toHaveProperty("colors");
    expect(spec).not.toHaveProperty("colorDomain");
  });

  it("leave out options of objects given as null", () => {
    expect(colored.point({ jitter: null, radiusRange: null }).spec).toEqual({
      type: "point",
      ...xyc,
    });
    expect(colored.heatmap({ sampling: null }).spec).toEqual({ type: "heatmap", ...xyc });
    expect(colored.hexbin({ bins: null, extent: null, aggregate: null }).spec).toEqual({
      type: "hexbin",
      x: "a",
      y: "b",
      bins: {},
    });
  });

  it.each(["geopoint", "point", "point3d", "surface"] as const)(
    "keep the two numbers of %s's domain alone",
    (name) => {
      expect(colored[name]({ colorDomain: [0, 5, 9] }).spec).toHaveProperty("colorDomain", [0, 5]);
    },
  );

  it("keep the two numbers of a radar's domain alone, and refuse null for one", () => {
    const options = { category: "k", value: "c" };
    expect(radar(t, loose({ ...options, domain: [0, 9, 20] })).spec.domain).toEqual([0, 9]);
    expect(() => radar(t, loose({ ...options, domain: null }))).toThrow(TypeError);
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
