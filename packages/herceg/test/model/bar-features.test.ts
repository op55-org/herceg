// Bars: series side by side by default (overlapping with dodge: false),
// colored by a field without being placed apart, outlined, and labeled in
// styles of their own.
import { describe, expect, it } from "vitest";
import { col } from "../../src/data/expr.ts";
import { table } from "../../src/data/table.ts";
import { bar } from "../../src/marks/bar.ts";
import { renderToSVG } from "../../src/render/static.ts";
import { contrastingText } from "../../src/scale/color.ts";
import type { LabelsGeometry, RectGeometry, Scene, TextGeometry } from "../../src/scene/scene.ts";
import type { BarLabelPlaceSpec } from "../../src/spec/encoding.ts";
import { SPEC_VERSION } from "../../src/spec/spec.ts";
import { validateSpec } from "../../src/spec/validate.ts";
import { DARK, LIGHT } from "../../src/theme.ts";
import { building } from "../helpers/build.ts";
import { contractTest } from "../helpers/contracts.ts";
import { keysOf, legendOf } from "../helpers/guides.ts";
import { yScale } from "../helpers/scales.ts";

const build = building(600, 300, { compiled: true });

const rects = (scene: Scene) =>
  scene.panels[0]!.marks.filter((m): m is RectGeometry => m.kind === "rect");
const texts = (scene: Scene) =>
  scene.panels[0]!.marks.filter((m): m is TextGeometry => m.kind === "text");
const widthsOf = (g: RectGeometry) =>
  Array.from({ length: g.count }, (_, i) => g.rects[i * 4 + 2]!);

const sales = table({
  month: ["Jan", "Jan", "Feb", "Feb"],
  v: [3, 5, 4, 6],
  region: ["N", "S", "N", "S"],
});
const zones = table({ zone: ["North", "South", "East"], gain: [12, 7, 9] });

describe("bar placement", () => {
  it("place series side by side by default, and overlap them with dodge: false", () => {
    const grouped = rects(
      build({ marks: [bar(sales, { x: "month", y: "v", series: "region" })] }).scene,
    );
    const overlapping = rects(
      build({ marks: [bar(sales, { x: "month", y: "v", series: "region", dodge: false })] }).scene,
    );
    // Grouped bars share the band; overlapping ones take it whole.
    expect(widthsOf(overlapping[0]!)[0]).toBeGreaterThan(2 * widthsOf(grouped[0]!)[0]!);
    expect(overlapping[0]!.rects[0]).toBe(overlapping[1]!.rects[0]);
    expect(grouped[0]!.rects[0]).toBeLessThan(grouped[1]!.rects[0]!);
    // Wide data's fields are series too; stacks pile them in one slot.
    const fields = table({ month: ["Jan", "Feb"], a: [1, 2], b: [3, 4] });
    const wide = rects(build({ marks: [bar(fields, { x: "month", y: ["a", "b"] })] }).scene);
    expect(wide[0]!.rects[0]).toBeLessThan(wide[1]!.rects[0]!);
    const stacked = rects(
      build({ marks: [bar(fields, { x: "month", y: ["a", "b"], stack: true })] }).scene,
    );
    expect(stacked[0]!.rects[0]).toBe(stacked[1]!.rects[0]);
  });
});

describe("bar colors", () => {
  it("color bars by a field through the color scale: as series, or with series: false, each bar", () => {
    const { scene } = build({
      scales: { color: { type: "ordinal", map: { South: "#00ab41" } } },
      marks: [bar(zones, { x: "zone", y: "gain", color: "zone" })],
    });
    const drawn = rects(scene);
    expect(drawn.map((g) => [g.fill, g.count])).toEqual([
      [LIGHT.palette[0], 1],
      ["#00ab41", 1],
      [LIGHT.palette[2], 1],
    ]);
    const [whole] = rects(build({ marks: [bar(zones, { x: "zone", y: "gain" })] }).scene);
    expect(widthsOf(drawn[0]!)[0]).toBeCloseTo(widthsOf(whole!)[0]!, 6);
    // A color field is the series field, so bars of one position stand side by side,
    const [band] = rects(build({ marks: [bar(sales, { x: "month", y: "v" })] }).scene);
    const grouped = rects(
      build({ marks: [bar(sales, { x: "month", y: "v", color: "region" })] }).scene,
    );
    for (const g of grouped) expect(widthsOf(g)[0]).toBeLessThan(widthsOf(band!)[0]! / 1.5);
    // unless series: false, with which rows of one position take the whole band.
    const colored = rects(
      build({ marks: [bar(sales, { x: "month", y: "v", color: "region", series: false })] }).scene,
    );
    expect(colored.map((g) => widthsOf(g)[0])).toEqual(colored.map(() => widthsOf(band!)[0]));
  });

  it("list the colors a field gives them in a key, and their series in a neutral color", () => {
    const sales = table({
      month: ["Jan", "Jan", "Feb", "Feb"],
      v: [1, 2, 3, 4],
      good: ["yes", "no", "no", "yes"],
      region: ["a", "b", "a", "b"],
    });
    const { scene } = build({
      scales: { color: { type: "ordinal", map: { no: "#c00000" } } },
      marks: [bar(sales, { x: "month", y: "v", series: "region", color: "good" })],
    });
    const [key] = keysOf(scene);
    expect(key!.title.text).toBe("good");
    expect(key!.entries.map((e) => [e.label.text, e.fill])).toEqual([
      ["yes", LIGHT.palette[0]],
      ["no", "#c00000"],
    ]);
    expect(legendOf(scene).map((item) => [item.label, item.color])).toEqual([
      ["a", LIGHT.muted],
      ["b", LIGHT.muted],
    ]);
  });

  it("take opacity per row from a condition, and looks by a field's value", () => {
    const flagged = table({ zone: ["a", "b", "c"], gain: [1, 2, 3], provisional: [1, 0, 1] });
    const { scene } = build({
      marks: [
        bar(flagged, {
          x: "zone",
          y: "gain",
          encode: {
            // biome-ignore lint/suspicious/noThenProperty: a condition's branch, as specs name it.
            opacity: { condition: { when: col("provisional").eq(1), then: 0.45, otherwise: 1 } },
          },
          style: { by: { field: "zone", map: { c: { stroke: "#222222", strokeWidth: 2 } } } },
        }),
      ],
    });
    expect(rects(scene).map((g) => [g.fillOpacity, g.count, g.edge?.stroke])).toEqual([
      [0.45, 1, undefined],
      [1, 1, undefined],
      [0.45, 1, "#222222"],
    ]);
  });
});

describe("bar edges", () => {
  it("take series' outlines by their names, with looks per row too", () => {
    const flagged = table({ zone: ["a", "b"], v: [1, 2], kind: ["x", "y"] });
    const scales = {
      outlines: { type: "ordinal", map: { v: "#123456", Custom: "#abcdef" } },
    } as const;
    const outline = { stroke: { series: true, scale: "outlines" } } as const;
    const edges = (encode: object) =>
      rects(
        build({
          scales,
          marks: [bar(flagged, { x: "zone", y: "v", label: "Custom", encode: encode as never })],
        }).scene,
      ).map((g) => [g.count, g.edge?.stroke, g.fillOpacity]);
    // A series is named by its label.
    expect(edges(outline)).toEqual([[2, "#abcdef", 1]]);
    // Rows' own looks keep the series' outline.
    const opacity = { field: "kind", scale: "fade" };
    expect(
      rects(
        build({
          scales: { ...scales, fade: { type: "ordinal", map: { x: 0.5, y: 1 } } },
          marks: [
            bar(flagged, {
              x: "zone",
              y: "v",
              label: "Custom",
              encode: { ...outline, opacity } as never,
            }),
          ],
        }).scene,
      ).map((g) => [g.count, g.edge?.stroke]),
    ).toEqual([
      [1, "#abcdef"],
      [1, "#abcdef"],
    ]);
  });

  it("outline bars in their stroke, 1 pixel wide by default", () => {
    const [g] = rects(
      build({ marks: [bar(zones, { x: "zone", y: "gain", stroke: "#222222" })] }).scene,
    );
    expect(g!.edge).toEqual({ stroke: "#222222", width: 1, opacity: 1, dash: undefined });
    const svg = renderToSVG({
      width: 300,
      height: 200,
      marks: [bar(zones, { x: "zone", y: "gain", stroke: "#222222", strokeWidth: 1.5 })],
    });
    expect(svg).toMatch(
      /<path d="[^"]*" fill="#3266d6" fill-opacity="1" stroke="#222222" stroke-width="1.5"\/>/,
    );
  });
});

describe("bar value labels", () => {
  it("are white inside mid-tone bars and black inside light ones", () => {
    const backdrop = "#ffffff";
    for (const color of [...LIGHT.palette, ...DARK.palette])
      expect(contrastingText(color, 1, backdrop), color).toBe("#ffffff");
    for (const color of ["#e8c547", "#ffcc00", "#4fd18b", "#ffffff"])
      expect(contrastingText(color, 1, backdrop), color).toBe("#000000");
  });

  const big = table({ zone: ["a", "b", "c"], gain: [80, 60, 2] });

  it("take their own color inside bars and out, and leave out bars shorter than minLength", () => {
    const { scene } = build({
      marks: [
        bar(big, {
          x: "zone",
          y: "gain",
          stack: true,
          labels: { style: { color: "white" }, minLength: 24 },
        }),
      ],
    });
    const [labels] = texts(scene);
    expect(labels!.fill).toBe("white");
    expect(labels!.labels).toEqual(["80", "60"]);
  });

  it("go inside bars where their place says, white on blue, taking no room past the ends", () => {
    const placed = (attachment: "start" | "center" | "end") => {
      const { scene, model } = build({
        marks: [
          bar(big, {
            x: "zone",
            y: "gain",
            fill: "#3266d6",
            labels: { place: { attachment, outside: false } },
          }),
        ],
      });
      const [labels] = texts(scene);
      return { labels: labels!, y: yScale(model)! };
    };
    const end = placed("end");
    expect(end.labels.fill).toBe("#ffffff");
    // Two labels fit inside their bars; the bar of 2 is too short for one.
    expect(end.labels.labels).toEqual(["80", "60"]);
    // No headroom: the domain ends at the data's nice end.
    expect(end.y.domain[1]).toBe(80);
    const tip = end.y.map(80);
    expect(end.labels.coords[1]).toBeGreaterThan(tip);
    expect(end.labels.coords[1]).toBeLessThan(tip + 20);
    const center = placed("center").labels.coords[1]!;
    expect(center).toBeCloseTo((end.y.map(0) + tip) / 2, 0);
    const start = placed("start").labels.coords[1]!;
    expect(start).toBeLessThan(end.y.map(0));
    expect(start).toBeGreaterThan(end.y.map(0) - 20);
  });

  contractTest("bar.labels.offset", () => {
    // A fixed domain keeps the bars where they are whatever room labels take.
    const signed = table({ zone: ["a", "b", "c"], gain: [80, -60, 2] });
    const half = LIGHT.fontSize / 2;
    const placed = (place: BarLabelPlaceSpec, domain: [number, number] = [-100, 100]) => {
      const { scene } = build({
        y: { domain },
        marks: [bar(signed, { x: "zone", y: "gain", labels: { place } })],
      });
      const [bars] = rects(scene);
      const [labels] = texts(scene);
      // Each label's middle beside its bar's tip and root (y grows down).
      return labels!.labels.map((text, i) => {
        const k = ["80", "-60", "2"].indexOf(text);
        const [top, height] = [bars!.rects[k * 4 + 1]!, bars!.rects[k * 4 + 3]!];
        const up = k !== 1;
        return {
          text,
          y: labels!.coords[i * 2 + 1]!,
          tip: up ? top : top + height,
          root: up ? top + height : top,
          up,
        };
      });
    };
    // Past the end, from the end outward: up above positive bars, down below negative ones.
    for (const offset of [0, 4, 10])
      for (const { y, tip, up } of placed({ offset }))
        expect(y).toBeCloseTo(up ? tip - offset - half : tip + offset + half, 3);
    // 4 pixels by default.
    expect(placed({}).map(({ y }) => y)).toEqual(placed({ offset: 4 }).map(({ y }) => y));
    // Inside at the end, from the end inward; at the start, from the root inward.
    for (const offset of [0, 6])
      for (const { y, tip, up } of placed({ outside: false, offset }))
        expect(y).toBeCloseTo(up ? tip + offset + half : tip - offset - half, 3);
    for (const { y, root, up } of placed({ outside: false, attachment: "start", offset: 6 }))
      expect(y).toBeCloseTo(up ? root - 6 - half : root + 6 + half, 3);
    // Where past the end would leave the plot, just inside, from the end.
    const edge = placed({ offset: 7 }, [-60, 80]);
    for (const { text, y, tip, up } of edge.filter((label) => label.text !== "2"))
      expect(y, text).toBeCloseTo(up ? tip + 7 + half : tip - 7 - half, 3);
  });

  it("fit inside where their text and offset do, and keep room past the ends for them", () => {
    const short = table({ zone: ["a", "b"], gain: [100, 7] });
    const inside = (offset: number) =>
      build({
        y: { domain: [0, 100] },
        marks: [
          bar(short, { x: "zone", y: "gain", labels: { place: { outside: false, offset } } }),
        ],
      }).scene;
    const length = rects(inside(4))[0]!.rects[7]!;
    const size = LIGHT.fontSize;
    // The bar of 7 holds its label 4 px in, and 1 px less than its length allows; not 1 px more.
    expect(texts(inside(4))[0]!.labels).toEqual(["100", "7"]);
    expect(texts(inside(Math.floor(length - size)))[0]!.labels).toEqual(["100", "7"]);
    expect(texts(inside(Math.floor(length - size) + 1))[0]!.labels).toEqual(["100"]);
    // Horizontal bars fit a label's width and its offset.
    const across = (offset: number) =>
      texts(
        build({
          x: { domain: [0, 100] },
          marks: [
            bar(table({ zone: ["a", "b"], gain: [100, 9] }), {
              x: "gain",
              y: "zone",
              labels: { place: { outside: false, offset } },
            }),
          ],
        }).scene,
      )[0]!.labels;
    expect(across(4)).toEqual(["100", "9"]);
    expect(across(60)).toEqual(["100"]);
    // Past the ends, the axis keeps room for the label and its offset.
    for (const offset of [4, 30]) {
      const { model, scene } = build({
        marks: [bar(short, { x: "zone", y: "gain", labels: { place: { offset } } })],
      });
      const room = yScale(model)!.map(100) - scene.panels[0]!.plot.y;
      expect(room).toBeGreaterThan(size + offset + 2 - 1e-6);
      expect(texts(scene)[0]!.labels).toEqual(["100", "7"]);
    }
  });

  it("refuse an offset for centered labels, stacked bars' by default, and negative ones", () => {
    const refused = (options: object, message: string) => {
      // Refused as the bar's other options are, with the option's path.
      expect(() => bar(big, { x: "zone", y: "gain", ...options })).toThrow(
        expect.objectContaining({
          code: "invalid-option",
          path: "labels.place.offset",
          message: `bar labels.place.offset: ${message}`,
        }),
      );
      // Specs say where, as the spec spells it.
      expect(() =>
        validateSpec({
          version: SPEC_VERSION,
          data: { t: { columns: { zone: ["a"], gain: [1] } } },
          marks: [{ type: "bar", data: "t", x: "zone", y: "gain", ...options }],
        } as never),
      ).toThrow(`marks[0].labels.place.offset: ${message}`);
    };
    const centered =
      'centered labels, stacked bars\' by default, take no offset; attach them at "start" or "end"';
    refused({ labels: { place: { attachment: "center", outside: false, offset: 6 } } }, centered);
    refused({ stack: true, labels: { place: { offset: 6 } } }, centered);
    // Pixels, in the words of the bar's other pixels and the spec's lengths.
    refused({ labels: { place: { offset: -2 } } }, "expected a number of at least 0; received -2");
    refused(
      { labels: { place: { offset: Number.POSITIVE_INFINITY } } },
      "expected a number of at least 0; received Infinity",
    );
    refused(
      { labels: { place: { offset: "6px" } } },
      'expected a number of at least 0; received "6px"',
    );
    // Stacked bars' labels at a segment's end or root take one.
    const stacked = bar(big, {
      x: "zone",
      y: "gain",
      stack: true,
      labels: { place: { attachment: "end", offset: 6 } },
    });
    expect(texts(build({ marks: [stacked] }).scene)[0]!.labels).toEqual(["80", "60"]);
  });

  it("write values in a pattern, or a field's values", () => {
    const patterned = texts(
      build({ marks: [bar(big, { x: "zone", y: "gain", labels: { format: { number: ".1f" } } })] })
        .scene,
    );
    expect(patterned.flatMap((t) => t.labels)).toEqual(["80.0", "60.0", "2.0"]);
    const named = texts(
      build({ marks: [bar(big, { x: "zone", y: "gain", labels: { field: "zone" } })] }).scene,
    );
    expect(named.flatMap((t) => t.labels)).toEqual(["a", "b", "c"]);
  });

  it("draw in a style of their own", () => {
    const { scene } = build({
      marks: [
        bar(big, { x: "zone", y: "gain", labels: { style: { fontSize: 16, fontWeight: 700 } } }),
      ],
    });
    const items = scene.panels[0]!.marks.filter(
      (m): m is LabelsGeometry => m.kind === "labels",
    ).flatMap((g) => g.items);
    expect(items.map((item) => [item.text, item.paint.size, item.paint.weight])).toEqual([
      ["80", 16, 700],
      ["60", 16, 700],
      ["2", 16, 700],
    ]);
  });
});
