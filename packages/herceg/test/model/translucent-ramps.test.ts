// Ramps with translucent colors: how they mix, and what draws them otherwise
// than opaque ones.
import { describe, expect, it } from "vitest";
import { table } from "../../src/data/table.ts";
import { contour } from "../../src/marks/contour.ts";
import { heatmap } from "../../src/marks/heatmap.ts";
import { hexbin } from "../../src/marks/hexbin.ts";
import { point } from "../../src/marks/point.ts";
import { surface } from "../../src/marks/surface.ts";
import { SequentialScale } from "../../src/scale/ramp.ts";
import type { PointGeometry, PolygonGeometry } from "../../src/scene/scene.ts";
import { building } from "../helpers/build.ts";

const build = building(400, 300);

const grid = table({
  x: [0, 1, 2, 0, 1, 2, 0, 1, 2],
  y: [0, 0, 0, 1, 1, 1, 2, 2, 2],
  v: [0, 1, 2, 1, 3, 4, 2, 4, 9],
});
const fields = { x: "x", y: "y", color: "v" } as const;

describe("translucent ramps", () => {
  it("fade a color in from transparent, never through gray, in the scale and its legend", () => {
    const scale = new SequentialScale([0, 2], ["transparent", "#08306b"]);
    expect([0, 1, 2].map((v) => scale.color(v))).toEqual([
      "rgba(8, 48, 107, 0)",
      "rgba(8, 48, 107, 0.502)",
      "#08306b",
    ]);
    expect(scale.legendStops()[0]).toBe("rgba(8, 48, 107, 0)");
    // Through a clear middle, each side keeps its own color: no blue on the red side.
    const through = new SequentialScale([-1, 1], ["#ff0000", "transparent", "#0000ff"]);
    for (const color of [through.color(-0.1), ...through.legendStops().slice(0, 8)])
      expect(color).toMatch(/^#ff0000$|^rgba\(255, 0, 0, /);
    expect(through.color(0.1)).toMatch(/^rgba\(0, 0, 255, /);
    // Half of red at a third, half of blue: three parts blue to one of red.
    const mixed = new SequentialScale([0, 2], ["#ff000055", "#0000ff"]);
    expect(mixed.color(1)).toBe("rgba(64, 0, 191, 0.667)");
  });

  it("read every spelling of a stop alike", () => {
    for (const half of ["#3366cc80", "rgb(51 102 204 / 50.2%)", "rgba(51, 102, 204, 0.502)"])
      expect(new SequentialScale([0, 1], [half, half]).color(0), half).toBe(
        "rgba(51, 102, 204, 0.502)",
      );
    expect(new SequentialScale([0, 1], ["#36c8", "#36c8"]).color(0)).toBe(
      "rgba(51, 102, 204, 0.533)",
    );
    // As a page computes a fallback of hardly any alpha; and a number past its most, as CSS takes it.
    expect(new SequentialScale([0, 1], ["rgba(300, 0, 0, 1e-7)", "#fff"]).color(0)).toBe(
      "rgba(255, 0, 0, 0)",
    );
  });

  it("take only stops that are colors in every output, and hold nothing markup escapes", () => {
    for (const good of ["TRANSPARENT", "rgb(1,2,3)", "rgb( .5 2 3 /1e-7 )", "RGBA(1%, 2%, 3%, 1)"])
      expect(() => heatmap(grid, { ...fields, colors: [good, "#fff"] }), good).not.toThrow();
    const signed = ["rgb(-1 2 3)", "rgb(1 2 3 / none)"];
    const numbers = ["rgb(. 0 0)", "rgb(1. 2 3)", "rgb(1 2% 3)", "rgb(12)", "#12345"];
    const separators = ["rgb(1,,2,,3)", "rgb(1, 2 3)", "rgb(1 2 3 0.2)", "rgb(1, 2, 3 / 1)"];
    const others = ['rgb(1 2 3 / 1 "><a>)', "rgb(1, 2, 3", "hsl(0 0% 0%)", " #fff", "red"];
    for (const bad of [...signed, ...numbers, ...separators, ...others])
      expect(() => heatmap(grid, { ...fields, colors: [bad, "#fff"] }), bad).toThrow(
        "heatmap colors: expected a hex",
      );
  });

  it("draw without the hairlines and grouping that need opaque colors", () => {
    const drawn = (colors: readonly string[]) => {
      const [bands, hexagons, points] = [
        contour(grid, { ...fields, variant: "bands", colors }),
        hexbin(grid, { x: "x", y: "y", bins: 3, colors }),
        point(grid, { ...fields, colors }),
      ].map((mark) => build({ marks: [mark] }).scene.panels[0]!.marks[0]!);
      return [
        (bands as PolygonGeometry).strokeWidth,
        (hexagons as PolygonGeometry).strokeWidth,
        (points as PointGeometry).opaque,
      ];
    };
    expect(drawn(["#ffffff", "#08306b"])).toEqual([0.5, 0.5, true]);
    expect(drawn(["#08306b20", "#08306b80"])).toEqual([0, 0, false]);
  });

  it("show a series by its ramp's most opaque color, for hover dots", () => {
    const ink = (spec: object, theme = {}) => {
      const { model } = build({ theme, marks: [heatmap(grid, { ...fields, ...spec })] });
      const [panel] = model.panels();
      return model.inspect(panel!.x.map(1), panel!.y.map(1))!.points[0]!.color;
    };
    expect(ink({ colors: ["#08306b", "#ffffff", "transparent"] })).toBe("#ffffff");
    expect(ink({ colors: ["transparent", "#ff000088", "transparent"] })).toBe("#ff000088");
    const tokens = { diverging: ["#111111", "#222222", "#333333"], text: "#abcdef" };
    expect(ink({ colorMidpoint: 3 }, { tokens })).toBe("#333333");
    expect(ink({ colors: ["transparent", "#fff0"] }, { tokens })).toBe("#abcdef");
  });

  it("are refused by surfaces, whether given or the theme's", () => {
    const spec = { x: "x", y: "y", z: "v" } as const;
    expect(() => surface(grid, { ...spec, colors: ["var(--c)", "rgb(8 48 107 / 20%)"] })).toThrow(
      `surface colors: a surface's colors are opaque; received "rgb(8 48 107 / 20%)"; give opaque colors, or fillOpacity`,
    );
    expect(() =>
      build({
        theme: { tokens: { sequential: ["#08306b00", "#08306b"] } },
        marks: [surface(grid, spec)],
      }),
    ).toThrow('received "#08306b00" from the theme');
  });
});
