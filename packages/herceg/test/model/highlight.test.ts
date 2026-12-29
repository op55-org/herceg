import { describe, expect, it } from "vitest";
import { type ColumnInput, time } from "../../src/data/column.ts";
import { col } from "../../src/data/expr.ts";
import { compileExpression, type Expression } from "../../src/data/expression.ts";
import { RowSet } from "../../src/data/row-set.ts";
import {
  type DataSelection,
  type SelectionStore,
  selectionStore,
  selectRows,
  selectWhere,
} from "../../src/data/selection.ts";
import { type Table, table as typed } from "../../src/data/table.ts";

import { textDrawing } from "../../src/draw/labels.ts";
import { estimateText } from "../../src/layout/text.ts";
import { area } from "../../src/marks/area.ts";
import { bar } from "../../src/marks/bar.ts";
import { candlestick } from "../../src/marks/candlestick.ts";
import { errorbar } from "../../src/marks/errorbar.ts";
import { line } from "../../src/marks/line.ts";
import type { ChartMark } from "../../src/marks/mark.ts";
import { DIM } from "../../src/marks/mark.ts";
import { point } from "../../src/marks/point.ts";
import { rug } from "../../src/marks/rug.ts";
import { rule } from "../../src/marks/rule.ts";
import { text } from "../../src/marks/text.ts";
import type { Compilers } from "../../src/model/guides.ts";
import { type Membership, membershipOf } from "../../src/model/memberships.ts";
import { ChartModel } from "../../src/model/model.ts";
import { rowSelection } from "../../src/model/row-selection.ts";
import { clickedRows } from "../../src/model/selected-rows.ts";
import { staticCompilers } from "../../src/render/compilers.ts";
import { renderSvg } from "../../src/render/svg.ts";
import { timeBreaks } from "../../src/scale/breaks.ts";
import type {
  AreaGeometry,
  Geometry,
  LineGeometry,
  PointGeometry,
  RectGeometry,
  SegmentGeometry,
  TextGeometry,
} from "../../src/scene/scene.ts";
import { contractTest } from "../helpers/contracts.ts";
import { channelHighlighter } from "../helpers/highlight.ts";
import { withPicker } from "../helpers/picker.ts";
import { xScale, yScale } from "../helpers/scales.ts";

/** A store of each table, holding the selection read in one channel. */
const stores = new Map<Table, { store: SelectionStore; held: Membership }>();

/** Which of `source`'s rows a store's channel holding `selection` selects, by position. */
function membership(source: Table, selection: DataSelection): Uint8Array {
  let known = stores.get(source);
  if (!known) {
    const store = selectionStore(source);
    known = { store, held: membershipOf(store, "held") };
    stores.set(source, known);
  }
  if (known.store.get("held") !== selection) known.store.set("held", selection);
  return known.held.selected;
}

/** Tables as charts read them, whatever their fields. */
const table = (columns: Record<string, ColumnInput>, options?: { maxRows?: number }): Table =>
  typed(columns, options) as unknown as Table;

/** A chart highlighting what `channel` of a store of `source` selects. */
function highlighted(source: Table, marks: ChartMark[], compilers?: Compilers) {
  const store = selectionStore(source);
  const highlighter = channelHighlighter([{ table: source, store, channel: "focus" }]);
  const model = new ChartModel({ marks, locale: "en-US", timeZone: "UTC" }, undefined, compilers);
  model.setSize(600, 400, 1);
  model.highlight = (mark, series, frame, key) =>
    highlighter.geometry(mark, series, frame, key) ?? mark.geometry(series, frame, key);
  const geometry = () => model.scene(estimateText).panels[0]!.marks;
  return { store, highlighter, model, geometry };
}

const ofKind = <G extends Geometry>(geometry: Geometry[], kind: string) =>
  geometry.filter((g) => g.kind === kind) as G[];

/** A span a highlight's run clip keeps, as its SVG clip path writes it (`clipped`, model/highlight.ts). */
const clipSpan = (x: number, y: number, width: number, height?: number) =>
  `M${x} ${y}h${width}v${height === undefined ? "" : `${height}h`}`;

describe("highlighting marks' features", () => {
  function featured(source: Table, marks: ChartMark[]) {
    const store = selectionStore(source);
    const highlighter = channelHighlighter([{ table: source, store, channel: "focus" }]);
    const model = new ChartModel(
      { marks, locale: "en-US", timeZone: "UTC" },
      undefined,
      staticCompilers(),
    );
    model.setSize(600, 400, 1);
    model.highlight = (mark, series, frame, key) =>
      highlighter.geometry(mark, series, frame, key) ?? mark.geometry(series, frame, key);
    return { store, geometry: () => model.scene(estimateText).panels[0]!.marks };
  }

  it("draws no dot for a selected row `where` leaves out, and lights markers in the selection", () => {
    const source = table({ x: [0, 1, 2, 3, 4], y: [1, 2, -1, 3, 4] });
    const { store, geometry } = featured(source, [
      line(source, { x: "x", y: "y", where: col("y").gt(0), markers: true }),
    ]);
    store.set("focus", selectRows(new RowSet(source).add(2)));
    const points = ofKind<PointGeometry>(geometry(), "point");
    // Only the markers, dimmed outside the (empty) selected spans: no dot at row 2.
    expect(points.every((p) => p.key.includes("|markers"))).toBe(true);
    store.set("focus", selectRows(new RowSet(source).addAll([0, 1])));
    const lit = ofKind<PointGeometry>(geometry(), "point");
    // The markers drawn twice: dimmed outside the selected run, as drawn inside it.
    expect(lit.filter((p) => p.key.includes("|markers")).length).toBeGreaterThanOrEqual(2);
  });

  it("draws selected values and lone rows at the line's own opacity", () => {
    const unsorted = table({ x: [0, 2, 1, 3], y: [1, 3, 2, 4] });
    const half = featured(unsorted, [line(unsorted, { x: "x", y: "y", opacity: 0.5 })]);
    half.store.set("focus", selectWhere(true));
    const alphas = ofKind<LineGeometry>(half.geometry(), "line").map((g) => g.draw.opacity ?? 1);
    const [under, top] = [Math.min(...alphas), Math.max(...alphas)];
    expect(top + under * (1 - top)).toBeCloseTo(0.5);
    // Its markers too, and their outlines.
    const marked = featured(unsorted, [
      line(unsorted, {
        x: "x",
        y: "y",
        markers: true,
        style: { marker: { opacity: 0.5, stroke: "#000000" } },
      }),
    ]);
    marked.store.set("focus", selectWhere(true));
    const [dimmed, lit] = ofKind<PointGeometry>(marked.geometry(), "point");
    const shown = (a: number, b: number) => a + b * (1 - a);
    expect(shown(lit!.fillOpacity, dimmed!.fillOpacity)).toBeCloseTo(0.5);
    expect(shown(lit!.ring!.opacity!, dimmed!.ring!.opacity!)).toBeCloseTo(0.5);
    // An invisible line's lone selected row stays invisible.
    const sorted = table({ x: [0, 1, 2, 3, 4], y: [1, 2, 3, 4, 5] });
    const unseen = featured(sorted, [line(sorted, { x: "x", y: "y", opacity: 0 })]);
    unseen.store.set("focus", selectRows(new RowSet(sorted).add(2)));
    const dots = ofKind<PointGeometry>(unseen.geometry(), "point");
    expect(dots.map((p) => p.fillOpacity)).toEqual([0]);
  });
});

describe("highlighting", () => {
  it("draws every row as usual while the channel holds no selection", () => {
    const source = table({ x: [1, 2, 3], y: [1, 2, 3] });
    const { geometry } = highlighted(source, [point(source, { x: "x", y: "y" })]);
    const [points] = ofKind<PointGeometry>(geometry(), "point");
    expect(points!.count).toBe(3);
    expect(points!.fillOpacity).toBe(1);
  });

  it("dims the points not selected and draws the selected ones over them, each once", () => {
    const source = table({ x: [1, 2, 3, 4], y: [1, 2, 3, 4] });
    const { store, geometry } = highlighted(source, [point(source, { x: "x", y: "y" })]);
    store.set("focus", selectRows(new RowSet(source).addAll([1, 3])));
    const [dimmed, selected] = ofKind<PointGeometry>(geometry(), "point");
    expect([dimmed!.count, dimmed!.fillOpacity, dimmed!.opaque]).toEqual([2, DIM, false]);
    expect([selected!.count, selected!.fillOpacity]).toEqual([2, 1]);
    expect(Array.from(selected!.coords.subarray(0, 4))).toEqual(
      Array.from(geometryOfRows(source, [1, 3])),
    );
    // An empty selection dims everything.
    store.set("focus", selectRows(new RowSet(source)));
    const [all, none] = ofKind<PointGeometry>(geometry(), "point");
    expect([all!.count, none!.count]).toEqual([4, 0]);
  });

  contractTest("highlight.lines.order", () => {
    // Every line's selected parts over every series' dimmed ones, as marks
    // of a glyph per row draw theirs: an earlier series' selected markers
    // over a later one's dimmed markers, where picking finds them.
    const two = table({ x: [0, 1, 0, 1], y: [5, 5, 5, 5], s: ["a", "a", "b", "b"] });
    const { store, highlighter, model } = highlighted(two, [
      line(two, { x: "x", y: "y", series: "s", markers: true }),
    ]);
    model.layoutHighlight = (source) => highlighter.selected(source);
    store.set("focus", selectRows(new RowSet(two).addAll([0, 1])));
    const keys = model.scene(estimateText).panels[0]!.marks.map(({ key }) => key);
    const litA = keys.findIndex((key) => key.includes('"a"') && key.includes("\u0001on"));
    const ofB = keys.map((key) => key.includes('"b"'));
    expect(litA).toBeGreaterThan(ofB.lastIndexOf(true));
    const [px, py] = [xScale(model)!.map(1), yScale(model)!.map(5)];
    expect(model.inspect(px, py, "nearest")!.points[0]!.row).toBe(1);
    // A lone selected row's dot too: over every series' dimmed lines.
    const plain = highlighted(two, [line(two, { x: "x", y: "y", series: "s" })]);
    plain.model.layoutHighlight = (source) => plain.highlighter.selected(source);
    plain.store.set("focus", selectRows(new RowSet(two).add(1)));
    const drawn = plain.model.scene(estimateText).panels[0]!.marks.map(({ key }) => key);
    const dot = drawn.findIndex((key) => key.includes('"a"') && key.endsWith("-dots"));
    expect(dot).toBeGreaterThan(drawn.map((key) => key.includes('"b"')).lastIndexOf(true));
    expect(plain.model.inspect(px, py, "nearest")!.points[0]!.row).toBe(1);
    // A line whose x does not ascend, drawn whole and dimmed with its
    // selected rows' values over it: the two go over the other series' together.
    const back = table({
      x: [0, 2, 1, 0, 2, 1],
      y: [5, 5, 5, 5, 5, 5],
      s: ["a", "a", "a", "b", "b", "b"],
    });
    const whole = highlighted(back, [line(back, { x: "x", y: "y", series: "s" })]);
    whole.model.layoutHighlight = (source) => whole.highlighter.selected(source);
    whole.store.set("focus", selectRows(new RowSet(back).addAll([0, 1, 2])));
    const order = whole.model.scene(estimateText).panels[0]!.marks.map(({ key }) => key);
    const dimmedA = order.indexOf('[0,"a"]');
    expect(dimmedA).toBeGreaterThan(order.indexOf('[0,"b"]'));
    expect(order[dimmedA + 1]).toBe('[0,"a"]\u0001on');
  });

  it("picks a selected candle's wick painted over another's body", () => {
    // At one time, a falling candle and, selected and so painted over it, a rising one.
    const prices = table({ t: [1, 1], o: [7, 2], h: [9, 9], l: [1, 1], c: [3, 4] });
    const candles = (over?: number) => {
      const marks = [candlestick(prices, { x: "t", open: "o", high: "h", low: "l", close: "c" })];
      const made = highlighted(prices, over === undefined ? marks : [...marks, rule({ y: over })]);
      made.store.set("focus", selectRows(new RowSet(prices).add(1)));
      made.model.scene(estimateText);
      return made.model;
    };
    const plain = candles();
    const [x, y] = [xScale(plain)!.map(1), yScale(plain)!.map(5)];
    // On the wick, inside the falling body, a rule 2 px off over both: the
    // candles, the wick a stroke painted over the body. (Which of two candles
    // at one time it names is its lookup's.)
    const model = candles(yScale(plain)!.invert(y - 2));
    expect(withPicker(model).picker!(x, y)?.key).toBe(0);
  });

  it("measures a line's selected part to what its span shows of it", () => {
    // Two lines over each other rising steeply past x 1; a's rows at x 0 and
    // 1 selected, its rise not drawn selected past its span.
    const two = table({
      x: [0, 1, 1.01, 2, 0, 1, 1.01, 2],
      y: [1, 1, 9, 9, 1, 1, 9, 9],
      s: ["a", "a", "a", "a", "b", "b", "b", "b"],
    });
    const { store, model } = highlighted(two, [line(two, { x: "x", y: "y", series: "s" })]);
    store.set("focus", selectRows(new RowSet(two).addAll([0, 1])));
    model.scene(estimateText);
    // A pixel left of the rise, inside a's span: b's rise, drawn there.
    const [x, y] = [xScale(model)!.map(1) - 1, yScale(model)!.map(5)];
    expect(withPicker(model).picker!(x, y)?.series?.key).toContain('"b"');
  });

  contractTest("highlight.clouds.order", () => {
    // Every series' dimmed cloud, then every series' selected rows: a later
    // series' dimmed points never cover an earlier one's selected rows.
    const n = 100_000;
    const source = table({
      x: Float64Array.from({ length: 2 * n }, (_, i) => i % n),
      y: new Float64Array(2 * n),
      s: Array.from({ length: 2 * n }, (_, i) => (i < n ? "a" : "b")),
    });
    const { store, model } = highlighted(source, [point(source, { x: "x", y: "y", series: "s" })]);
    store.set("focus", selectWhere(col("x").lt(10)));
    const marks = model.scene(estimateText, true).panels[0]!.marks as PointGeometry[];
    expect(marks.map((g) => [g.key.split("\u0001")[0], g.fillOpacity])).toEqual([
      [expect.stringContaining("a"), DIM],
      [expect.stringContaining("b"), DIM],
      [expect.stringContaining("a"), 1],
      [expect.stringContaining("b"), 1],
    ]);
    // Series of a point each, drawn on the CPU before a cloud, keep their
    // place: under it, where picking finds the later series' point.
    const few = 1000;
    const mixed = table({
      x: Float64Array.from({ length: n + few }, (_, i) => (i < few ? 5 : i - few)),
      y: new Float64Array(n + few),
      s: Array.from({ length: n + few }, (_, i) => (i < few ? `few ${i}` : "many")),
    });
    const both = highlighted(mixed, [point(mixed, { x: "x", y: "y", series: "s" })]);
    both.store.set("focus", selectWhere(true));
    const drawn = both.model.scene(estimateText, true).panels[0]!.marks as PointGeometry[];
    const lit = drawn.filter((g) => g.key.includes("\u0001on"));
    expect(lit).toHaveLength(few + 1);
    expect(lit.findIndex((g) => g.cloud)).toBe(few);
    expect(lit[few]!.key).toContain("many");
    const [px, py] = [xScale(both.model)!.map(5), yScale(both.model)!.map(0)];
    expect(both.model.inspect(px, py, "nearest")!.points[0]!.row).toBe(few + 5);
  });

  it("dims outlined points' rings too, and draws translucent clouds' points once", () => {
    const source = table({ x: [1, 2], y: [1, 2] });
    const ringed = point(source, { x: "x", y: "y", stroke: "#000000", strokeWidth: 2 });
    const { store, geometry } = highlighted(source, [ringed]);
    store.set("focus", selectRows(new RowSet(source).add(0)));
    const [dimmed, lit] = ofKind<PointGeometry>(geometry(), "point");
    expect(dimmed!.ring!.opacity).toBe(DIM);
    expect(lit!.ring!.opacity).toBeUndefined();
    const n = 100_000;
    const many = table({
      x: Float64Array.from({ length: n }, (_, i) => i),
      y: new Float64Array(n),
    });
    const translucent = highlighted(many, [point(many, { x: "x", y: "y", fillOpacity: 0.5 })]);
    translucent.store.set("focus", selectWhere(col("x").lt(10)));
    const clouds = translucent.model.scene(estimateText, true).panels[0]!.marks as PointGeometry[];
    expect(clouds.map((g) => [g.cloud?.rows?.length, g.fillOpacity])).toEqual([
      [n - 10, 0.5 * DIM],
      [10, 0.5],
    ]);
  });

  it("lets each cloud part's upload follow its rows as the table streams", () => {
    const n = 100_000;
    const source = table(
      { x: Float64Array.from({ length: n }, (_, i) => i), y: new Float64Array(n) },
      { maxRows: n },
    );
    const { store, model } = highlighted(source, [point(source, { x: "x", y: "y" })]);
    store.set("focus", selectWhere(["==", ["%", ["field", "x"], 2], 0]));
    const clouds = () =>
      (model.scene(estimateText, true).panels[0]!.marks as PointGeometry[]).map((g) => g.cloud!);
    const streams = () => clouds().map((cloud) => cloud.stream!);
    const before = clouds().map((cloud) => cloud.rows!.slice());
    const [off, on] = streams();
    // 1,000 rows appended drop 1,000 from the front: 500 of each part.
    source.append({
      x: Float64Array.from({ length: 1000 }, (_, i) => n + i),
      y: new Float64Array(1000),
    });
    const after = clouds().map((cloud) => cloud.rows!);
    const [off2, on2] = streams();
    expect([off2!.key, on2!.key]).toEqual([off!.key, on!.key]);
    expect([off2!.offset - off!.offset, on2!.offset - on!.offset]).toEqual([500, 500]);
    expect([off2!.modified, on2!.modified]).toEqual([off!.modified, on!.modified]);
    // What uploads keep is the same rows, now 1,000 positions earlier, with appended ones after.
    for (const [i, rows] of after.entries()) {
      const kept = Array.from(before[i]!.subarray(500), (row) => row - 1000);
      expect(Array.from(rows.subarray(0, kept.length))).toEqual(kept);
      expect(rows.length - kept.length).toBe(500);
    }
    // A new selection uploads the parts again, under keys of its own.
    store.set("focus", selectWhere(["<", ["field", "x"], 10]));
    const [off3] = streams();
    expect(off3!.key).not.toBe(off2!.key);
  });

  it("keeps grouped bars in their slots", () => {
    const sales = table({ region: ["N", "S"], a: [10, 20], b: [30, 5] });
    const mark = bar(sales, { x: "region", y: ["a", "b"] });
    const { store, geometry } = highlighted(sales, [mark]);
    const plain = ofKind<RectGeometry>(geometry(), "rect");
    store.set("focus", selectRows(new RowSet(sales).add(1)));
    const rects = ofKind<RectGeometry>(geometry(), "rect");
    // Unselected a and b, then selected a and b: each in the slot it had.
    expect(rects.map((r) => [r.count, r.fillOpacity])).toEqual([
      [1, DIM],
      [1, DIM],
      [1, 1],
      [1, 1],
    ]);
    const x = (r: RectGeometry) => Array.from(r.rects.subarray(0, r.count * 4));
    expect([...x(rects[0]!), ...x(rects[2]!)].sort()).toEqual(x(plain[0]!).sort());
    expect([...x(rects[1]!), ...x(rects[3]!)].sort()).toEqual(x(plain[1]!).sort());
  });

  contractTest("label.group.highlight", () => {
    // Bars' labels that hide where a note shows, under a selection: a's,
    // under the note, is left out of its dimmed part; b's is lit, and c's
    // keeps its dimmed look.
    const rows = table({ g: ["a", "b", "c"], v: [50, 60, 70] });
    const mark = bar(rows, { x: "g", y: "v", labels: { overlap: "hide" } });
    const note = text(typed({ g: ["a"], v: [50] }), { x: "g", y: "v", label: { text: "note" } });
    const { store, geometry } = highlighted(rows, [mark, note], staticCompilers());
    store.set("focus", selectRows(new RowSet(rows).add(1)));
    const labels = ofKind<TextGeometry>(geometry(), "text").filter((g) =>
      g.key.includes("|labels"),
    );
    const written = (g: TextGeometry) => g.labels.slice(0, g.count);
    expect(labels.flatMap(written).sort()).toEqual(["60", "70"]);
    const lit = labels.find((g) => written(g).includes("60"))!;
    const dimmed = labels.find((g) => written(g).includes("70"))!;
    expect(lit.draw).toBe(textDrawing);
    expect(dimmed.draw).not.toBe(textDrawing);
  });

  contractTest("label.group.highlight.order", () => {
    // Two bars at one place whose labels hide: the first row's label stays,
    // whichever of them a selection lights.
    const rows = table({ t: [1, 1], v: [10, 10.2], name: ["row0", "row1"] });
    const mark = bar(rows, { x: "t", y: "v", labels: { field: "name", overlap: "hide" } });
    const { store, geometry } = highlighted(rows, [mark], staticCompilers());
    const written = () =>
      ofKind<TextGeometry>(geometry(), "text")
        .filter((g) => g.key.includes("|labels"))
        .flatMap((g) => g.labels.slice(0, g.count));
    expect(written()).toEqual(["row0"]);
    for (const row of [0, 1]) {
      store.set("focus", selectRows(new RowSet(rows).add(row)));
      expect(written()).toEqual(["row0"]);
    }
  });

  it("dims a line and draws it again over its runs of selected rows, with dots for lone rows", () => {
    const source = table({ x: [0, 1, 2, 3, 4, 5], y: [1, 3, 2, 4, 3, 5] });
    const mark = line(source, { x: "x", y: "y", curve: "monotone" });
    const { store, geometry, model } = highlighted(source, [mark]);
    const [plain] = ofKind<LineGeometry>(geometry(), "line");
    store.set("focus", selectRows(new RowSet(source).addAll([1, 2, 4])));
    const drawn = geometry();
    const [base, runs] = ofKind<LineGeometry>(drawn, "line");
    // The same curve, its controls too: the selected part is drawn, not traced again.
    expect(Array.from(runs!.path.controls.subarray(0, 24))).toEqual(
      Array.from(plain!.path.controls.subarray(0, 24)),
    );
    expect(base!.path).toBe(runs!.path);
    // Clipped to the run of rows 1 and 2; row 4 stands alone, a dot.
    const svg = renderSvg(model.scene(estimateText), {});
    const [panel] = model.panels();
    const [a, b] = [panel!.x.map(1), panel!.x.map(2)];
    expect(svg).toContain(clipSpan(a, panel!.plot.y, b - a));
    const [dots] = ofKind<PointGeometry>(drawn, "point");
    expect(dots!.count).toBe(1);
    // The dimmed line draws at a fraction of its opacity.
    expect(svg).toContain(`opacity="${DIM}"`);
  });

  it("keeps a dodged line's slot when its selected rows are drawn over it", () => {
    // Two rows of series a at Jan: no span tells their segments apart, so
    // the selected rows' values are drawn over the line.
    const source = table({
      month: ["Jan", "Jan", "Feb", "Jan", "Feb"],
      v: [1, 2, 3, 3, 2],
      g: ["a", "a", "a", "b", "b"],
    });
    const mark = line(source, { x: "month", y: "v", series: "g", dodge: true });
    const { store, geometry } = highlighted(source, [mark]);
    const [a] = ofKind<LineGeometry>(geometry(), "line");
    const slot = a!.path.coords[0]!;
    store.set("focus", selectRows(new RowSet(source).addAll([0, 1])));
    const drawn = ofKind<LineGeometry>(geometry(), "line");
    const lit = drawn.find((g) => g.path !== a!.path && g.key.includes('"a"'));
    expect(lit).toBeDefined();
    expect(lit!.path.coords[0]).toBeCloseTo(slot, 3);
  });

  it("paints an area once: as it is within its selected runs, dimmed outside them", () => {
    const source = table({ x: [0, 1, 2, 3], y: [1, 3, 2, 4] });
    const { store, geometry, model } = highlighted(source, [area(source, { x: "x", y: "y" })]);
    const [plain] = ofKind<AreaGeometry>(geometry(), "area");
    store.set("focus", selectWhere(col("x").ge(1)));
    // Fills (outlines are areas of no fill, drawn apart).
    const [dimmed, selected] = ofKind<AreaGeometry>(geometry(), "area").filter(
      (g) => !g.key.includes("-outline"),
    );
    expect(dimmed!.fillOpacity).toBeCloseTo(plain!.fillOpacity * DIM);
    expect(dimmed!.stroke).toBeNull();
    expect(selected!.fillOpacity).toBe(plain!.fillOpacity);
    // Clipped apart: the plot left of x = 1, and x = 1 to 3.
    const svg = renderSvg(model.scene(estimateText), {});
    const [panel] = model.panels();
    const { plot } = panel!;
    // Past the outline's round cap at x = 3, where the area ends.
    const [one, three] = [panel!.x.map(1), panel!.x.map(3) + plain!.strokeWidth / 2];
    expect(svg).toContain(clipSpan(plot.x - 1, plot.y, one - plot.x + 1));
    expect(svg).toContain(clipSpan(one, plot.y, three - one));
  });

  it("finds runs on reversed axes, and runs of rows at one x as values", () => {
    const source = table({ x: [0, 1, 2, 3, 4, 5], y: [1, 3, 2, 4, 3, 5] });
    const { store, model } = highlighted(source, [line(source, { x: "x", y: "y" })]);
    model.update({ marks: [line(source, { x: "x", y: "y" })], x: { domain: [5, 0] } });
    store.set("focus", selectRows(new RowSet(source).addAll([0, 1, 4, 5])));
    const scene = model.scene(estimateText);
    const svg = renderSvg(scene, {});
    const [panel] = model.panels();
    // Rows 0 and 5 end the line: their runs reach over its round caps.
    const cap = scene.theme.style.line.strokeWidth / 2;
    const span = (a: number, b: number, end: number) => {
      const [pa, pb] = [panel!.x.map(a), panel!.x.map(b)];
      const pe = panel!.x.map(end);
      // The cap reaches away from the run, at its end that ends the line.
      const [lo, hi] = [Math.min(pa, pb), Math.max(pa, pb)];
      const [x0, x1] = pe === lo ? [lo - cap, hi] : [lo, hi + cap];
      return clipSpan(x0, panel!.plot.y, x1 - x0);
    };
    expect(svg).toContain(span(0, 1, 0));
    expect(svg).toContain(span(4, 5, 5));
    // A vertical run (two rows at x = 0) has no width to clip to: its values draw.
    const upright = table({ x: [0, 0, 1], y: [1, 2, 1] });
    const both = highlighted(upright, [line(upright, { x: "x", y: "y" })]);
    both.store.set("focus", selectRows(new RowSet(upright).addAll([0, 1])));
    const lines = ofKind<LineGeometry>(both.geometry(), "line");
    expect(lines.map((g) => g.path.count)).toEqual([3, 2]);
  });

  it("follows stacks' layers through their edges, and lines across axis breaks", () => {
    const rect = (model: ChartModel, from: number, to: number, cap = 0) => {
      const [panel] = model.panels();
      const [a, b] = [panel!.x.map(from) - cap, panel!.x.map(to) + cap];
      return clipSpan(a, panel!.plot.y, b - a);
    };
    // A layer in x order leaves out its rows without an x, as the stack does.
    const odd = table({ x: [2, 0, Number.NaN, 1], y: [1, 2, 3, 4], g: ["a", "a", "a", "a"] });
    const layer = highlighted(odd, [area(odd, { x: "x", y: "y", series: "g", stack: true })]);
    layer.store.set("focus", selectRows(new RowSet(odd).addAll([1, 3])));
    expect(renderSvg(layer.model.scene(estimateText), {})).toContain(rect(layer.model, 0, 1));
    // Layer b's one row stands on a's value at x = 0 that a log axis cannot place;
    // the stack's edges draw b there all the same, and so it is highlighted.
    const held = table({ x: [0, 0, 0, 1], y: [-1, 2, 3, 2], g: ["a", "a", "b", "a"] });
    const marks = [area(held, { x: "x", y: "y", series: "g", stack: true })];
    const stack = highlighted(held, marks);
    stack.model.update({ marks, y: { type: "log" } });
    stack.store.set("focus", selectWhere(true));
    const lit = ofKind<AreaGeometry>(stack.geometry(), "area").filter(
      (g) => g.fillOpacity === 0.85,
    );
    expect(lit).toHaveLength(2);
    // Rows at t = 4, 5, and 6 are inside a break: the line joins t = 1 to 9, both selected.
    const times = table({ t: time([0, 1, 4, 5, 6, 9, 10]), v: [1, 2, 3, 4, 3, 2, 1] });
    const across = highlighted(times, [line(times, { x: "t", y: "v" })]);
    across.model.update({
      marks: [line(times, { x: "t", y: "v" })],
      x: { breaks: timeBreaks([{ from: 3, to: 8 }]) },
    });
    across.store.set("focus", selectRows(new RowSet(times).addAll([0, 1, 5, 6])));
    const scene = across.model.scene(estimateText);
    expect(renderSvg(scene, {})).toContain(
      rect(across.model, 0, 10, scene.theme.style.line.strokeWidth / 2),
    );
  });

  it("draws values over a dimmed series at the opacity that shows the color's own", () => {
    // One color over itself at a quarter of its alpha: what each drawing adds.
    const composite = (a: number, under: number) => a + under * (1 - a);
    const unsorted = table({ x: [0, 2, 1, 3], y: [1, 3, 2, 4] });
    const translucent = "rgba(255, 0, 0, 0.5)";
    const lines = highlighted(unsorted, [line(unsorted, { x: "x", y: "y", stroke: translucent })]);
    lines.store.set("focus", selectWhere(true));
    const svg = renderSvg(lines.model.scene(estimateText), {});
    const fractions = [...svg.matchAll(/<g opacity="([\d.]+)">/g)].map((m) => Number(m[1]));
    const [under, top] = [Math.min(...fractions), Math.max(...fractions)];
    expect(under).toBe(DIM);
    expect(composite(0.5 * top, 0.5 * under)).toBeCloseTo(0.5);
    // An area's fill, of a translucent color and opacity of its own.
    const areas = highlighted(unsorted, [
      area(unsorted, { x: "x", y: "y", fill: "#0000ff80", fillOpacity: 0.5 }),
    ]);
    areas.store.set("focus", selectWhere(true));
    const fills = ofKind<AreaGeometry>(areas.geometry(), "area")
      .filter((g) => !g.key.includes("-outline"))
      .map((g) => g.fillOpacity);
    const alpha = 0x80 / 255;
    expect(composite(alpha * Math.max(...fills), alpha * Math.min(...fills))).toBeCloseTo(
      alpha * 0.5,
    );
  });

  it("follows a live condition as rows stream, testing only the rows appended", () => {
    const source = table({ x: [1, 2, 3], y: [1, 2, 3] }, { maxRows: 4 });
    const condition = selectWhere(col("x").ge(2));
    expect(Array.from(membership(source, condition))).toEqual([0, 1, 1]);
    source.append({ x: [0, 5], y: [0, 5] });
    // Row 1 (x = 1) dropped; 0 out, 5 in.
    expect(Array.from(membership(source, condition))).toEqual([1, 1, 0, 1]);
    source.reset({ x: [9], y: [9] });
    expect(Array.from(membership(source, condition))).toEqual([1]);
  });

  it("keeps rows of a snapshot while rows are appended and dropped, and none after a reset", () => {
    const source = table({ x: [1, 2, 3], y: [1, 2, 3] }, { maxRows: 3 });
    const rows = selectRows(new RowSet(source).addAll([0, 2]));
    source.append({ x: [4], y: [4] });
    // x = 1 left with its row; x = 3, now row 1, stays; x = 4 was never selected.
    expect(Array.from(membership(source, rows))).toEqual([0, 1, 0]);
    source.reset({ x: [1, 3], y: [1, 3] });
    expect(Array.from(membership(source, rows))).toEqual([0, 0]);
  });

  it("draws every row again once a reset leaves a row set of earlier rows", () => {
    const source = table({ x: [1, 2], y: [1, 2] });
    const { store, geometry } = highlighted(source, [point(source, { x: "x", y: "y" })]);
    store.set("focus", selectRows(new RowSet(source).add(0)));
    expect(ofKind<PointGeometry>(geometry(), "point")).toHaveLength(2);
    source.reset({ x: [3, 4], y: [3, 4] });
    const [points] = ofKind<PointGeometry>(geometry(), "point");
    expect([points!.count, points!.fillOpacity]).toEqual([2, 1]);
  });
});

describe("memberships", () => {
  const source = table(
    {
      x: [1, Number.NaN, 3, 4, Number.NEGATIVE_INFINITY, 6, 3],
      c: ["a", null, "b", "c", "a", null, "b"],
    },
    { maxRows: 7 },
  );
  // Brushes' conditions, which are tested a column at a time, and others, row by row.
  const conditions: Expression[] = [
    true,
    false,
    [">=", ["field", "x"], 3],
    ["<", 3, ["field", "x"]],
    ["!=", ["field", "x"], 3],
    ["==", ["field", "x"], 3],
    ["and", [">=", ["field", "x"], 1], ["<=", ["field", "x"], 4]],
    ["and", ["<=", ["field", "x"], 4], [">=", ["field", "x"], 1]],
    ["or", ["in", ["field", "c"], "a", null], [">", ["field", "x"], 5]],
    ["and", ["not", ["in", ["field", "c"], "b"]], ["or", true, [">", ["field", "x"], 9]]],
    ["or", ["and", [">=", ["field", "x"], 1], ["<=", ["field", "x"], 3]], false],
    ["and", ["in", ["field", "c"], "z"], [">", ["*", ["field", "x"], 2], 2]],
    ["==", ["field", "c"], "a"],
  ];

  it.each(conditions.map((condition) => [JSON.stringify(condition), condition]))(
    "hold the rows %s holds",
    (_, condition) => {
      const { at } = compileExpression(condition, source);
      const expected = Array.from({ length: source.length }, (_, row) =>
        at(row) === true ? 1 : 0,
      );
      expect(Array.from(membership(source, selectWhere(condition)))).toEqual(expected);
    },
  );
});

describe("marks drawing a glyph per row", () => {
  const rows = table({
    x: [1, 2, 3],
    y: [2, 4, 3],
    low: [1, 3, 2],
    high: [3, 5, 4],
    open: [1, 3, 2],
    close: [3, 4, 2.5],
  });
  it.each([
    ["error bars", () => errorbar(rows, { x: "x", y1: "low", y2: "high" })],
    [
      "candlesticks",
      () => candlestick(rows, { x: "x", open: "open", high: "high", low: "low", close: "close" }),
    ],
    ["rugs", () => rug(rows, { x: "x" })],
  ])("dim %s' rows the selection leaves out, drawing each row once", (_, make) => {
    const { store, geometry } = highlighted(rows, [make()]);
    const plain = geometry().reduce((sum, g) => sum + ((g as SegmentGeometry).count ?? 0), 0);
    store.set("focus", selectRows(new RowSet(rows).add(1)));
    const drawn = geometry();
    const count = (part: string) =>
      drawn
        .filter((g) => g.key.includes(part))
        .reduce((sum, g) => sum + ((g as SegmentGeometry).count ?? 0), 0);
    expect(count("\u0001off") + count("\u0001on")).toBe(plain);
    expect(count("\u0001on")).toBeGreaterThan(0);
    expect(
      drawn
        .filter((g) => g.key.includes("\u0001off"))
        .every(
          (g) =>
            (g.draw as { opacity?: number }).opacity === DIM ||
            (g as RectGeometry).fillOpacity === DIM,
        ),
    ).toBe(true);
  });
});

describe("candlesticks and rugs with a selection", () => {
  const n = 10_000;
  const dense = table({
    x: Float64Array.from({ length: n }, (_, i) => i),
    open: Float64Array.from({ length: n }, (_, i) => 10 - (i % 7)),
    close: Float64Array.from({ length: n }, (_, i) => 10 - ((i + 3) % 7)),
    high: Float64Array.from({ length: n }, () => 12),
    low: Float64Array.from({ length: n }, () => 2),
  });
  const coords = (parts: Geometry[]): number[] =>
    parts.flatMap((g) => {
      const values =
        g.kind === "segments" ? (g as SegmentGeometry).coords : (g as RectGeometry).rects;
      return Array.from(values.subarray(0, (g as SegmentGeometry | RectGeometry).count * 4));
    });
  /** Where segments and bodies stand across the plot: the candles' centers and sides. */
  const across = (parts: Geometry[]) =>
    new Set(
      coords(parts)
        .filter((_, i) => i % 2 === 0)
        .map((x) => Math.round(x * 1000)),
    );

  it.each(["candlestick", "ohlc"] as const)(
    "merge dense %s candles as the whole does: each column dimmed, the selected rows' own candle over it",
    (variant) => {
      const mark = candlestick(dense, {
        x: "x",
        open: "open",
        high: "high",
        low: "low",
        close: "close",
        variant,
      });
      const { store, geometry } = highlighted(dense, [mark]);
      const plain = geometry();
      const [whole, places] = [coords(plain), across(plain)];
      for (const selection of [
        selectRows(new RowSet(dense).add(0)),
        selectWhere(col("x").lt(n / 2)),
      ]) {
        store.set("focus", selection);
        const drawn = geometry();
        const lit = drawn.filter((g) => g.key.includes("\u0001on"));
        const rest = drawn.filter((g) => !g.key.includes("\u0001on"));
        // The whole chart, as it was, dimmed.
        expect(coords(rest)).toEqual(whole);
        expect(
          rest.every(
            (g) =>
              (g.draw as { opacity?: number }).opacity === DIM ||
              (g as RectGeometry).fillOpacity === DIM,
          ),
        ).toBe(true);
        // The selected rows' candles stand in the whole's columns.
        expect(coords(lit).length).toBeGreaterThan(0);
        expect([...across(lit)].every((x) => places.has(x))).toBe(true);
      }
    },
  );

  it("find, of candles at one place, the selected one drawn over the others, hovered and clicked", () => {
    const twice = table({
      x: [1, 1],
      open: [10, 10],
      high: [20, 20],
      low: [0, 0],
      close: [15, 15],
    });
    const store = selectionStore(twice);
    const bound = rowSelection({ store, channel: "focus" });
    const prices = { x: "x", open: "open", high: "high", low: "low", close: "close" } as const;
    const model = new ChartModel({
      marks: [candlestick(twice, prices)],
      inspection: { mode: "nearest" },
      rowSelection: bound,
    });
    bound.highlight(model);
    model.setSize(600, 400, 1);
    model.scene(estimateText);
    const [px, py] = [xScale(model)!.map(1), yScale(model)!.map(15)];
    const picked = () => [
      model.inspect(px, py)?.points.map(({ row }) => row),
      clickedRows(withPicker(model), new Set([twice]), px, py)?.rows,
    ];
    // The later row is drawn over the earlier one...
    expect(picked()).toEqual([[1], Uint32Array.of(1)]);
    // ...but under the selected rows, which the highlight draws again on top.
    store.set("focus", selectRows(new RowSet(twice).add(0)));
    model.scene(estimateText);
    expect(picked()).toEqual([[0], Uint32Array.of(0)]);
  });
});

/** Where the default point chart draws rows of `source` (its first panel's scales), as pixel pairs. */
function geometryOfRows(source: Table, rows: number[]): Float32Array {
  const model = new ChartModel({ marks: [point(source, { x: "x", y: "y" })], locale: "en-US" });
  model.setSize(600, 400, 1);
  model.scene(estimateText);
  const [panel] = model.panels();
  return Float32Array.from(
    rows.flatMap((row) => [
      panel!.x.map(source.value("x" as never, row) as number),
      panel!.y.map(source.value("y" as never, row) as number),
    ]),
  );
}
