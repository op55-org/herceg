// Channel scales (encoding/channel-scales.ts): continuous scales of
// the chart's `scales` mapping number fields onto widths, opacities,
// sizes, and colors, for every mark whose channels read rows; their
// domains span every field read through them, and values out of the
// domain or missing take each channel's rule.
import { describe, expect, it } from "vitest";
import { table } from "../../src/data/table.ts";
import { bar } from "../../src/marks/bar.ts";
import { line } from "../../src/marks/line.ts";
import { point } from "../../src/marks/point.ts";
import type { ChartConfig } from "../../src/model/model.ts";
import type { LineGeometry, PointGeometry, RectGeometry } from "../../src/scene/scene.ts";
import { loadSpec } from "../../src/spec/load.ts";
import { building } from "../helpers/build.ts";
import { contractTest } from "../helpers/contracts.ts";

const build = building(600, 300, { compiled: true });

const drawn = <G>(config: ChartConfig, kind: string) =>
  build(config).scene.panels[0]!.marks.filter((m) => m.kind === kind) as G[];

/** Each drawn point's opacity and area. */
const opacities = (g: PointGeometry) =>
  Array.from({ length: g.count }, (_, i) => (g.opacities ? g.opacities[i]! : g.fillOpacity));
const areas = (g: PointGeometry) =>
  Array.from({ length: g.count }, (_, i) => Math.PI * (g.radii ? g.radii[i]! : g.radius) ** 2);
const fills = (g: PointGeometry) =>
  Array.from({ length: g.count }, (_, i) =>
    g.colors ? g.colors.palette[g.colors.index[i]!] : g.fill,
  );

const rows = table({
  x: [0, 1, 2, 3, 4],
  y: [1, 2, 3, 4, 5],
  age: [0, 10, 20, 30, 40],
  share: [0, 0.25, 0.5, 0.75, 1],
});

describe("channel scales", () => {
  contractTest(
    "channel.scale.continuous.numbers",
    () => {
      const [g] = drawn<PointGeometry>(
        {
          scales: {
            fade: { type: "linear", domain: [0, 30], range: [1, 0.4] },
            sizes: { type: "linear", range: [16, 64] },
          },
          marks: [
            point(rows, {
              x: "x",
              y: "y",
              encode: {
                opacity: { field: "age", scale: "fade" },
                size: { field: "age", scale: "sizes" },
              },
            }),
          ],
        },
        "point",
      );
      // Past the domain's end, opacities extend it, kept from 0 to 1.
      expect(opacities(g!).map((o) => Number(o.toFixed(3)))).toEqual([1, 0.8, 0.6, 0.4, 0.2]);
      // Without a domain, the field's extent maps onto the range.
      expect(areas(g!).map((a) => Math.round(a))).toEqual([16, 28, 40, 52, 64]);
    },
    "number fields map onto opacities and sizes through a scale of the chart's",
  );

  contractTest(
    "channel.scale.continuous.clamp",
    () => {
      const scales = (clamp: boolean) => ({
        widths: { type: "linear", domain: [10, 30], range: [1, 5], clamp } as const,
      });
      const widths = (clamp: boolean) =>
        drawn<RectGeometry>(
          {
            scales: scales(clamp),
            marks: [
              bar(rows, {
                x: "x",
                y: "y",
                stroke: "#000000",
                encode: { strokeWidth: { field: "age", scale: "widths" } },
              }),
            ],
          },
          "rect",
        )
          .map((g) => g.edge?.width ?? 0)
          .sort((a, b) => a - b);
      // Inputs past the domain extend it (widths from 0, which draw no
      // outline), or with clamp stay at its ends: a geometry per width.
      expect(widths(false)).toEqual([0, 1, 3, 5, 7]);
      expect(widths(true)).toEqual([1, 3, 5]);
    },
    "inputs past the domain extend it, or with clamp take its ends' outputs",
  );

  contractTest(
    "channel.scale.continuous.colors",
    () => {
      const [g] = drawn<PointGeometry>(
        {
          scales: { heat: { type: "linear", range: ["#000000", "#ffffff"] } },
          marks: [
            point(rows, { x: "x", y: "y", encode: { color: { field: "share", scale: "heat" } } }),
          ],
        },
        "point",
      );
      expect(fills(g!)).toEqual(["#000000", "#404040", "#808080", "#bfbfbf", "#ffffff"]);
    },
    "number fields map onto a ramp of colors",
  );

  contractTest(
    "channel.scale.continuous.missing",
    () => {
      const gaps = table({ x: [0, 1, 2, 3], y: [1, 2, 3, 4], v: [1, Number.NaN, 0, 100] });
      const scales = { logs: { type: "log", range: [0.2, 1] } } as const;
      // Points leave out rows a channel has no output for: missing, or a log's zero.
      const [g] = drawn<PointGeometry>(
        {
          scales,
          marks: [
            point(gaps, { x: "x", y: "y", encode: { opacity: { field: "v", scale: "logs" } } }),
          ],
        },
        "point",
      );
      expect(g!.count).toBe(2);
      expect(opacities(g!).map((o) => Number(o.toFixed(3)))).toEqual([0.2, 1]);
      // Bars draw them with the mark's own paint (opaque).
      const bars = drawn<RectGeometry>(
        {
          scales,
          marks: [
            bar(gaps, { x: "x", y: "y", encode: { opacity: { field: "v", scale: "logs" } } }),
          ],
        },
        "rect",
      );
      expect(bars.reduce((n, b) => n + b.count, 0)).toBe(4);
      expect(bars.map((b) => [b.count, Number(b.fillOpacity.toFixed(3))])).toEqual([
        [1, 0.2],
        [2, 1],
        [1, 1],
      ]);
    },
    "missing values, and values a log scale cannot take, have no output",
  );

  contractTest(
    "channel.scale.continuous.shared",
    () => {
      const small = table({ x: [0, 1], y: [1, 2], w: [0, 1] });
      const large = table({ x: [0, 1], y: [3, 4], w: [1, 3] });
      const widths = { type: "linear", range: [1, 4] } as const;
      const lines = drawn<LineGeometry>(
        {
          scales: { widths },
          marks: [
            line(small, {
              x: "x",
              y: "y",
              encode: { strokeWidth: { field: "w", scale: "widths" } },
            }),
            line(large, {
              x: "x",
              y: "y",
              encode: { strokeWidth: { field: "w", scale: "widths" } },
            }),
          ],
        },
        "line",
      );
      // One domain over both marks' fields, 0 to 3: each line's piece takes
      // the width of the observation it arrives at, 1 and 3 there.
      expect(lines.map((l) => l.strokeWidth)).toEqual([2, 4]);
    },
    "a scale's domain spans every field read through it, in every mark",
  );

  contractTest(
    "channel.scale.continuous.refused",
    () => {
      const named = (scale: object, encode: object) => () =>
        build({
          scales: { s: scale } as never,
          marks: [point(rows, { x: "x", y: "y", encode } as never)],
        });
      expect(
        named({ type: "linear", range: [0, 1] }, { color: { field: "age", scale: "s" } }),
      ).toThrow(
        "chart scales.s.range[0] (read by point (mark 0) encode.color): expected a CSS color; received 0",
      );
      expect(
        named({ type: "linear", range: [0, 2] }, { opacity: { field: "age", scale: "s" } }),
      ).toThrow(
        "chart scales.s.range[1] (read by point (mark 0) encode.opacity): expected a number from 0 to 1; received 2",
      );
      expect(named({ type: "log", domain: [0, 10], range: [0, 1] }, {})).toThrow(
        "chart scales.s.domain: expected two different positive finite numbers; received [0,10]",
      );
      expect(named({ type: "linear", range: ["red", "#ffffff"] }, {})).toThrow(
        'chart scales.s.range[0]: expected a hex color, an rgb() color such as "rgb(8 48 107 / 50%)", or "transparent"; received "red"',
      );
      const kinds = table({ x: [0], y: [1], kind: ["a"] });
      expect(() =>
        build({
          scales: { s: { type: "linear", range: [0, 1] } },
          marks: [
            point(kinds, { x: "x", y: "y", encode: { opacity: { field: "kind", scale: "s" } } }),
          ],
        }),
      ).toThrow(
        'point (mark 0) encode.opacity.field: field "kind" holds categories, and "s" is a channel scale, which maps numbers; give a number field, or name a scale of categories',
      );
      expect(() =>
        build({
          scales: { s: { type: "linear", range: ["#000000", "#ffffff"] } },
          marks: [
            point(kinds, { x: "x", y: "y", encode: { color: { series: true, scale: "s" } } }),
          ],
        }),
      ).toThrow(
        'point (mark 0) encode.color.scale: "s" is a channel scale, mapping numbers, which maps no series\' names; name an ordinal scale',
      );
      // Under the name of a default scale, which marks read categories through unnamed.
      expect(() =>
        build({
          scales: { color: { type: "linear", range: ["#000000", "#ffffff"] } },
          marks: [line(rows, { x: "x", y: "y" })],
        }),
      ).toThrow(
        'chart scales.color: "color" is the scale marks read categories through by default, which a scale with a range does not map; give the channel scale another name, and name it in encode',
      );
    },
    "malformed channel scales and channels they cannot serve are refused at the option",
  );

  it("are read from specs, and refused there when malformed", () => {
    const spec = {
      data: { r: { columns: { x: [0, 1], y: [1, 2], w: [0, 1] } } },
      scales: { widths: { type: "sqrt", range: [1, 4] } },
      marks: [
        {
          type: "line",
          data: "r",
          x: "x",
          y: "y",
          encode: { strokeWidth: { field: "w", scale: "widths" } },
        },
      ],
    };
    const loaded = loadSpec(spec as never);
    const [g] = build(loaded.config).scene.panels[0]!.marks.filter((m) => m.kind === "line");
    // A square root's outputs: the domain 0 to 1 onto widths 1 to 4, the line's piece at 1.
    expect((g as LineGeometry).strokeWidth).toBe(4);
    expect(() =>
      loadSpec({ ...spec, scales: { color: { type: "linear", range: [1, 4] } } } as never),
    ).toThrow(/^scales\.color: "color" is the scale marks read categories through by default/);
    expect(() => loadSpec({ ...spec, scales: { widths: { type: "sqrt" } } } as never)).toThrow(
      'scales.widths.range: required, as a "sqrt" scale maps numbers onto a channel; give range, its outputs at the domain\'s ends',
    );
  });
});
