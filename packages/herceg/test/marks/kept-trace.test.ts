// Lines and areas keep the points they traced while nothing they are read
// from changed: a chart followed through changes draws what a new one does.
import { describe, expect, it, vi } from "vitest";
import { category, time } from "../../src/data/column.ts";
import { col } from "../../src/data/expr.ts";
import { rowView } from "../../src/data/row-view.ts";
import { selectionStore, selectWhere } from "../../src/data/selection.ts";
import { table } from "../../src/data/table.ts";
import { estimateText } from "../../src/layout/text.ts";
import { area } from "../../src/marks/area.ts";
import { line } from "../../src/marks/line.ts";
import { facet } from "../../src/model/facet.ts";
import { type ChartConfig, ChartModel } from "../../src/model/model.ts";
import { staticCompilers } from "../../src/render/compilers.ts";
import { timeBreaks } from "../../src/scale/breaks.ts";
import type { AreaGeometry, LineGeometry, PointGeometry } from "../../src/scene/scene.ts";
import { channelHighlighter } from "../helpers/highlight.ts";
import { seeded } from "../helpers/random.ts";

const HOUR = 3_600_000;
const next = seeded(5);
const N = 900;
const values = () => Float64Array.from({ length: N }, () => 1 + next() * 40);
const data = table({
  t: time(Float64Array.from({ length: N }, (_, i) => Math.floor(i / 2) * HOUR)),
  // Another time field, out of order.
  u: time(Float64Array.from({ length: N }, () => next() * N * 0.5 * HOUR)),
  y: values(),
  z: values(),
  name: category(Array.from({ length: N }, (_, i) => `s${i % 2}`)),
  swapped: category(Array.from({ length: N }, (_, i) => `s${1 - (i % 2)}`)),
  side: category(Array.from({ length: N }, (_, i) => `side ${i % 3}`)),
});
const view = rowView(data, { filter: col("y").gt(5) });
const store = selectionStore(data);
const highlighter = channelHighlighter([{ store, channel: "picked", table: data } as never]);

const NIGHT = [{ from: 9 * HOUR, to: 90 * HOUR }];
const LATER = [{ from: 109 * HOUR, to: 190 * HOUR }];
const SPAN = [0, 600 * HOUR] as [number, number];
const ZOOM = [9.5 * HOUR, 40 * HOUR] as [number, number];
const COLUMN = { id: "m", x: "t", y: "y" } as const;
const SERIES = { ...COLUMN, series: "name" } as const;
const CURVE = { ...COLUMN, curve: "monotone" } as const;
const STACK = { ...COLUMN, y: ["z", "y"], stack: true } as const;
const UP = { id: "m", orient: "y", x: "y", y: "t" } as const;
const ALONG_Y = { x: { domain: [1, 50] }, y: { domain: SPAN } } satisfies Partial<ChartConfig>;
// Each mark is made once: one made again files its rows anew.
const LINE = [line(data, COLUMN)];
const LINES = [line(data, SERIES)];

/** A line of a column with `changes`: its scales are of set domains, which no field moves. */
const chart = (changes: Partial<ChartConfig> = {}): ChartConfig => ({
  locale: "en-US",
  timeZone: "UTC",
  x: { domain: SPAN },
  y: { domain: [1, 50] },
  marks: LINE,
  ...changes,
});

interface Shown {
  config?: ChartConfig;
  size?: [width: number, height: number, pixelRatio: number];
}

function show(model: ChartModel, { config = chart(), size = [300, 200, 1] }: Shown) {
  model.update(config);
  model.highlight = (mark, series, frame, key) =>
    highlighter.geometry(mark, series, frame, key) ?? mark.geometry(series, frame, key);
  model.setSize(...size);
  return model.scene(estimateText).panels.map(({ marks }) =>
    marks.map((mark) => {
      if (mark.kind === "point") return { key: mark.key, points: (mark as PointGeometry).count };
      const path =
        mark.kind === "line" ? (mark as LineGeometry).path : (mark as AreaGeometry).upper;
      const { starts, count, coords, whole } = path;
      return { key: mark.key, starts: [...starts], whole, points: coords.slice(0, count * 2) };
    }),
  );
}

describe("a kept trace", () => {
  const edit = (row: number, value: number) => data.set("y", row, value);
  const cases: [string, Shown | (() => void)][] = [
    ["a line", {}],
    ["a line in view", { config: chart({ x: { domain: ZOOM } }) }],
    ["lines of a series field", { config: chart({ marks: LINES }) }],
    ["of another", { config: chart({ marks: [line(data, { ...SERIES, series: "swapped" })] }) }],
    ["an area", { config: chart({ marks: [area(data, COLUMN)] }) }],
    ["stacked", { config: chart({ marks: [area(data, STACK)] }) }],
    ["another position", { config: chart({ marks: [line(data, { ...COLUMN, x: "u" })] }) }],
    ["rows of a view", { config: chart({ marks: [line(view, COLUMN)] }) }],
    ["a line along y", { config: chart({ ...ALONG_Y, marks: [line(data, UP)] }) }],
    ["an area along y", { config: chart({ ...ALONG_Y, marks: [area(data, UP)] }) }],
    ["a curve in view", { config: chart({ x: { domain: ZOOM }, marks: [line(data, CURVE)] }) }],
    ["markers", { config: chart({ marks: [line(data, { ...COLUMN, markers: true })] }) }],
    ["a log scale", { config: chart({ y: { domain: [1, 50], type: "log" } }) }],
    ["breaks", { config: chart({ x: { domain: SPAN, breaks: timeBreaks(NIGHT) } }) }],
    [
      "breaks of their length",
      { config: chart({ x: { domain: SPAN, breaks: timeBreaks(LATER) } }) },
    ],
    ["panels", { config: chart({ facet: facet("side") }) }],
    ["a device's pixels", { size: [300, 200, 3] }],
    ["another size", { size: [500, 200, 1] }],
    ["a selection", () => store.set("picked", selectWhere(col("y").gt(30)))],
    ["another selection", () => store.set("picked", selectWhere(col("y").lt(10)))],
    ["no selection", () => store.set("picked", null)],
    ["an edit", () => edit(7, 45)],
    ["the view's query", () => view.setQuery({ filter: col("y").gt(20) })],
  ];

  it("is drawn again where anything it is read from changed", async () => {
    // Rows of a series field are split by code of its own once that has loaded.
    show(new ChartModel(chart(), undefined, staticCompilers()), {
      config: chart({ marks: LINES }),
    });
    await vi.dynamicImportSettled();
    const starts =
      /^(a line|a line in view|lines of a series field|an area|an? \w+ along y|breaks)$/;
    for (const [start, from] of cases) {
      if (typeof from === "function" || !starts.test(start)) continue;
      const followed = new ChartModel(chart(), undefined, staticCompilers());
      show(followed, from);
      for (const [name, change] of cases) {
        if (typeof change === "function") change();
        const to = typeof change === "function" ? from : change;
        for (const [shown, what] of [
          [to, name],
          [from, `${name}, and back`],
        ] as const)
          expect(show(followed, shown), `${start}, then ${what}`).toEqual(
            show(new ChartModel(chart(), undefined, staticCompilers()), shown),
          );
      }
    }
  });

  it("is drawn again from another table that borrows the same arrays", () => {
    const [x, y] = [Float64Array.of(0, 1, 2), Float64Array.of(1, 2, 1)];
    const of = () => ({
      config: chart({ x: { domain: [0, 2] }, marks: [line(table({ x, y }), { x: "x", y: "y" })] }),
    });
    const followed = new ChartModel(chart(), undefined, staticCompilers());
    show(followed, of());
    y[1] = 9;
    expect(show(followed, of())).toEqual(
      show(new ChartModel(chart(), undefined, staticCompilers()), of()),
    );
  });

  it("is drawn again between the writes of a transaction", () => {
    const followed = new ChartModel(chart(), undefined, staticCompilers());
    data.transaction(() => {
      for (const value of [2, 48]) {
        edit(400, value);
        expect(show(followed, {})).toEqual(
          show(new ChartModel(chart(), undefined, staticCompilers()), {}),
        );
      }
    });
  });

  it("is drawn again from a line and a table another copy of Herceg made", async () => {
    const [x, y] = [Float64Array.of(0, 1, 2), Float64Array.of(1, 2, 1)];
    // Each copy's first table has as many writes as the other's.
    const copy = async () => {
      vi.resetModules();
      const { table } = await import("../../src/data/table.ts");
      const { line } = await import("../../src/marks/line.ts");
      return { line, data: table({ x, y }) };
    };
    const [one, other] = [await copy(), await copy()];
    const of = (by: typeof one, data: typeof one.data) => ({
      config: chart({ x: { domain: [0, 2] }, marks: [by.line(data, { x: "x", y: "y" })] }),
    });
    const followed = new ChartModel(chart(), undefined, staticCompilers());
    show(followed, of(one, one.data));
    y[1] = 9;
    for (const next of [of(other, other.data), of({ ...one, line }, other.data)])
      expect(show(followed, next)).toEqual(
        show(new ChartModel(chart(), undefined, staticCompilers()), next),
      );
  });
});
