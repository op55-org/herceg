// Hexagonal bins: rows counted in the hexagons of a grid fixed in data
// coordinates, colored by their count or a field's sum or mean.
import { describe, expect, it, vi } from "vitest";
import { time } from "../../src/data/column.ts";
import { RowSet } from "../../src/data/row-set.ts";
import { rowView } from "../../src/data/row-view.ts";
import { selectionStore, selectRows } from "../../src/data/selection.ts";
import { type Table, table } from "../../src/data/table.ts";
import { estimateText } from "../../src/layout/text.ts";
import { heatmapUpdates } from "../../src/marks/heatmap-updates.ts";
import { type HexbinMark, hexbin } from "../../src/marks/hexbin.ts";
import type { Mark, MarkKey } from "../../src/marks/mark.ts";
import { describeChart } from "../../src/model/describe.ts";
import { facet } from "../../src/model/facet.ts";
import { itemResolver } from "../../src/model/items.ts";
import { type ChartConfig, ChartModel } from "../../src/model/model.ts";
import { Picker } from "../../src/model/pick.ts";
import { provenanceOf, rowsOfItem } from "../../src/model/provenance.ts";
import { rowSelection } from "../../src/model/row-selection.ts";
import { brushedRows, clickedRows } from "../../src/model/selected-rows.ts";
import { renderToSVG } from "../../src/render/static.ts";
import type { PolygonGeometry } from "../../src/scene/scene.ts";
import { loadSpec } from "../../src/spec/load.ts";
import { validateSpec } from "../../src/spec/validate.ts";
import { building } from "../helpers/build.ts";
import { rampsOf } from "../helpers/guides.ts";
import { cellOf, positionOf } from "../helpers/keyboard.ts";
import { checkOmissionParity } from "../helpers/omission-parity.ts";
import { pickKit, withPicker } from "../helpers/picker.ts";
import { panelSeries, xScale, yScale } from "../helpers/scales.ts";
import { setViewport } from "../helpers/views.ts";

checkOmissionParity();

const build = building(600, 400);

/** Each drawn hexagon's center and value, by series. */
const cells = (model: ChartModel) =>
  model
    .series()
    .map((s) => Array.from({ length: s.length }, (_, k) => [s.x[k]!, s.y[k]!, s.values[k]!]));

/** The hexagons a scene draws, as polygons. */
const hexagons = (scene: ReturnType<ChartModel["scene"]>) =>
  scene.panels[0]!.marks.filter((m): m is PolygonGeometry => m.kind === "polygons");

/** Matplotlib's fixture: three rows over a 2 x 2 grid on [0, 4] x [0, 4]. */
const fixture = () =>
  table({
    x: [1, 1, 2, Number.NaN, 9],
    y: [1, 1, 2, 3, 1],
    v: [2, 6, -3, 1, 1],
  });

const grid = { bins: { x: 2, y: 2 }, extent: { x: [0, 4], y: [0, 4] } } as const;

describe("hexagonal bins", () => {
  it("count, sum, and average rows per hexagon as Matplotlib's hexbin does", () => {
    const data = fixture();
    const of = (aggregate?: { op: "count" } | { op: "sum" | "mean"; field: "v" }) =>
      cells(
        build({
          marks: [hexbin(data, { x: "x", y: "y", ...grid, ...(aggregate && { aggregate }) })],
        }).model,
      )[0];
    // Matplotlib 3.11.2: (1, 1) holds count 2, sum 8, mean 4; (2, 2) count 1, sum -3, mean -3.
    // The row missing x is not counted, and (9, 1) lies outside the extent.
    expect(of()).toEqual([
      [2, 2, 1],
      [1, 1, 2],
    ]);
    expect(of({ op: "sum", field: "v" })).toEqual([
      [2, 2, -3],
      [1, 1, 8],
    ]);
    // An extent whose ranges are getters of its class leaves the same row out.
    class Bounds {
      get x() {
        return grid.extent.x;
      }
      get y() {
        return grid.extent.y;
      }
    }
    const { bins } = grid;
    const read = hexbin(data, { x: "x", y: "y", bins, extent: new Bounds() });
    expect(cells(build({ marks: [read] }).model)[0]).toEqual(of());
    // So does a range that writes itself wider in JSON.
    const x = Object.assign([0, 4] as [number, number], { toJSON: () => [0, 10] });
    const own = hexbin(data, { x: "x", y: "y", bins, extent: { x, y: [0, 4] } });
    expect(cells(build({ marks: [own] }).model)[0]).toEqual(of());
    expect(of({ op: "mean", field: "v" })).toEqual([
      [2, 2, -3],
      [1, 1, 4],
    ]);
    // minCount leaves out hexagons of fewer rows.
    expect(
      cells(build({ marks: [hexbin(data, { x: "x", y: "y", ...grid, minCount: 2 })] }).model)[0],
    ).toEqual([[1, 1, 2]]);
  });

  it("draw hexagons whose neighbors share corners, on a ramp from 0 to the fullest", () => {
    const { model, scene } = build({ marks: [hexbin(fixture(), { x: "x", y: "y", ...grid })] });
    const drawn = hexagons(scene);
    // One geometry per color, six corners per hexagon.
    expect(drawn.flatMap((g) => g.shapes.map((s) => s.coords.length / 12))).toEqual([1, 1]);
    // The domain holds the edge hexagons whole: half a cell across, a third of a row down.
    expect(xScale(model)!.domain).toEqual([-1, 5]);
    expect(yScale(model)!.domain[0]).toBeCloseTo(-2 / 3, 12);
    const corners = (g: PolygonGeometry) => Array.from(g.shapes[0]!.coords);
    const [x, y] = [xScale(model)!, yScale(model)!];
    // The hexagon at (2, 2): its top corner a third of a row (2/3) above its center.
    const at22 = drawn.find((g) => Math.abs(corners(g)[0]! - x.map(2)) < 1e-3)!;
    expect(corners(at22)[1]).toBeCloseTo(y.map(2 + 2 / 3), 3);
    expect(rampsOf(scene)[0]!.low.text).toBe("0");
    expect(rampsOf(scene)[0]!.high.text).toBe("2");
    expect(rampsOf(scene)[0]!.title.text).toBe("Count");
    const mean = build({
      marks: [
        hexbin(fixture(), { x: "x", y: "y", ...grid, aggregate: { op: "mean", field: "v" } }),
      ],
    });
    expect(rampsOf(mean.scene)[0]!.title.text).toBe("Mean of v");
    expect(rampsOf(mean.scene)[0]!.low.text).toBe("-3");
  });

  it("report a hexagon's center, value, and rows, and click exactly its rows", () => {
    const data = fixture();
    const { model } = build({
      marks: [hexbin(data, { x: "x", y: "y", ...grid, aggregate: { op: "mean", field: "v" } })],
    });
    const [px, py] = [xScale(model)!.map(1.1), yScale(model)!.map(0.9)];
    expect(model.inspect(px, py)!.points[0]).toMatchObject({
      label: "x 1, y 1",
      text: "4 from 2 rows",
      value: 4,
      row: undefined,
    });
    const picked = withPicker(model);
    expect(
      Array.from(clickedRows(picked, new Set([data as unknown as Table]), px, py)!.rows),
    ).toEqual([0, 1]);
    // An empty place reports nothing.
    expect(model.inspect(xScale(model)!.map(3), yScale(model)!.map(3))).toBeUndefined();
  });

  it("read the rows of a hexagon through its chain, not the table", () => {
    const data = table({ x: [0, 1, 0.1, 3, 0.05], y: [0, 1, 0.1, 3, 0] });
    const mark = hexbin(data, { x: "x", y: "y", ...grid }) as unknown as Mark;
    const { model } = build({ marks: [mark as never] });
    const s = model.series()[0]!;
    const numbers = vi.spyOn(data, "numbers");
    const position = Array.from(s.x).findIndex((x, k) => x === 0 && s.y[k] === 0);
    expect(Array.from(mark.members!(s, position)!)).toEqual([0, 2, 4]);
    expect(numbers).not.toHaveBeenCalled();
  });

  it("read no rows while hovering and zooming", () => {
    const data = table({
      x: Array.from({ length: 2000 }, (_, i) => Math.sin(i) * 10),
      y: Array.from({ length: 2000 }, (_, i) => Math.cos(i * 1.3) * 10),
    });
    const { model } = build({ marks: [hexbin(data, { x: "x", y: "y", bins: 20 })] });
    const numbers = vi.spyOn(data, "numbers");
    for (let i = 0; i < 20; i++) model.inspect(100 + i * 10, 100 + i * 5);
    setViewport(model, { x: [-2, 2] });
    model.scene(estimateText);
    for (let i = 0; i < 20; i++) model.inspect(100 + i * 10, 100 + i * 5);
    expect(numbers).not.toHaveBeenCalled();
  });

  it("classify only appended rows while the grid stays, and count again when it moves", () => {
    const data = table({ x: [0, 1, 2], y: [0, 1, 2] }, { name: "t" });
    const fixed = { bins: 4, extent: { x: [0, 10], y: [0, 10] } } as const;
    const mark = hexbin(data, { x: "x", y: "y", ...fixed }) as unknown as HexbinMark;
    const { model } = build({ marks: [mark] });
    const counted = () => mark.cellsOf(model.series()[0]!)!.counted;
    const total = () => Array.from(model.series()[0]!.values).reduce((a, b) => a + b, 0);
    expect(total()).toBe(3);
    const before = counted();
    data.append({ x: [3, 4, 20], y: [3, 4, 5] });
    model.scene(estimateText);
    // The counts extended by the appended rows alone; (20, 5) is outside the given extent.
    expect(counted()).toBe(before);
    expect(counted().read).toBe(6);
    expect(total()).toBe(5);
    const fresh = build({ marks: [hexbin(data, { x: "x", y: "y", ...fixed })] });
    expect(cells(fresh.model)).toEqual(cells(model));
    // An inferred extent counts every row again when appended rows widen it.
    const inferred = hexbin(data, { x: "x", y: "y", bins: 4 }) as unknown as HexbinMark;
    const live = build({ marks: [inferred] });
    const first = inferred.cellsOf(live.model.series()[0]!)!.counted;
    data.append({ x: [-5], y: [0] });
    live.model.scene(estimateText);
    expect(inferred.cellsOf(live.model.series()[0]!)!.counted).not.toBe(first);
    const again = build({ marks: [hexbin(data, { x: "x", y: "y", bins: 4 })] });
    expect(cells(live.model)).toEqual(cells(again.model));
    // Drops count again: the rows that stay.
    data.dropFirst(2);
    model.scene(estimateText);
    expect(counted()).not.toBe(before);
    expect(cells(model)).toEqual(
      cells(build({ marks: [hexbin(data, { x: "x", y: "y", ...fixed })] }).model),
    );
  });

  it("keep a clicked hexagon's rows by identity across appends and drops", () => {
    const data = table({ x: [1, 1, 2], y: [1, 1, 2] }, { name: "t" });
    const { model } = build({ marks: [hexbin(data, { x: "x", y: "y", ...grid })] });
    const picked = new Picker(pickKit).pick(model, {
      x: xScale(model)!.map(1),
      y: yScale(model)!.map(1),
      slop: 4,
    })!;
    const mark = model.config.marks[0] as Mark;
    const panel = model.panels()[0]!.key;
    const { part } = picked.item;
    if (part.kind !== "group") throw new Error("expected a hexagon");
    // Named by its grid and place, with no condition: a hexagon's rows have no portable one.
    expect(JSON.parse(part.key)).toEqual([0, [0, 4], [0, 4], 2, 2, 1, 0, 0]);
    expect(provenanceOf(model, mark, part.key, panel)).toMatchObject({
      groups: [],
      condition: null,
    });
    const resolver = itemResolver([{ mark, key: 0 as MarkKey }]);
    const rows = rowsOfItem(model, resolver, mark, part.key, panel, part.point)!;
    expect(Array.from(rows().positions)).toEqual([0, 1]);
    data.append({ x: [1], y: [1] });
    data.dropFirst(1);
    // The rows clicked, where they are now: the first was dropped, and the appended one is not among them.
    expect(Array.from(rows().positions)).toEqual([0]);
  });

  it("step the keyboard across hexagons in screen order, skipping empty ones", () => {
    const data = table({ x: [0, 2, 4, 1, 3], y: [0, 0, 0, 1, 1] });
    const { model } = build({ marks: [hexbin(data, { x: "x", y: "y", ...grid })] });
    const key = model.series()[0]!.key;
    const panel = model.panels()[0]!.key;
    const first = cellOf(model, panel, key, -1, 0, 0)!;
    const label = (p: number) => positionOf(model, key, p)!.points[0]!.label;
    // The top row first: the offset hexagons at y 1, left to right.
    expect(label(first)).toBe("x 1, y 1");
    expect(label(cellOf(model, panel, key, first, 1, 0)!)).toBe("x 3, y 1");
    // Down to the whole row at y 0.
    const below = cellOf(model, panel, key, first, 0, -1)!;
    expect(positionOf(model, key, below)!.points[0]!.label).toMatch(/y 0$/);
  });

  it("describe their rows, hexagons, and fullest, and count what they leave out", () => {
    const { model } = build({
      marks: [
        hexbin(fixture(), { x: "x", y: "y", ...grid, aggregate: { op: "mean", field: "v" } }),
      ],
    });
    expect(describeChart(model)).toContain(
      "Mean of v: 3 rows in 2 hexagons of 2 across x from 0 to 4 and 2 down y from 0 to 4; the fullest, at x 1 and y 1, holds 2 rows, mean of v 4",
    );
    // Missing x is lost; outside the extent is left out as asked.
    expect(model.omissions()[0]!.omissions).toEqual([
      { reason: "missing-value", unit: "row", count: 1, field: "x" },
    ]);
  });

  it("place values on a log ramp, leaving out hexagons at or below zero and counting their rows", () => {
    const log = { ...grid, colorType: "log" } as const;
    // Counts are above zero: the ramp spans the emptiest hexagon to the fullest.
    const counts = build({ marks: [hexbin(fixture(), { x: "x", y: "y", ...log })] });
    expect([rampsOf(counts.scene)[0]!.low.text, rampsOf(counts.scene)[0]!.high.text]).toEqual([
      "1",
      "2",
    ]);
    // A sum of -3 has no place on it: its hexagon is not drawn, and its row is counted.
    const sums = build({
      marks: [hexbin(fixture(), { x: "x", y: "y", ...log, aggregate: { op: "sum", field: "v" } })],
    });
    expect(cells(sums.model)[0]).toEqual([[1, 1, 8]]);
    expect(hexagons(sums.scene).flatMap((g) => g.shapes)).toHaveLength(1);
    expect(sums.model.omissions()[0]!.omissions).toEqual([
      { reason: "missing-value", unit: "row", count: 1, field: "x" },
      { reason: "non-positive-log", unit: "row", count: 1, field: "v" },
    ]);
    expect(describeChart(sums.model)).toContain("Sum of v: 2 rows in 1 hexagon");
    // Where nothing is left but one value, the ramp spans a decade either side.
    const one = build({
      marks: [hexbin(table({ x: [1, 1], y: [1, 1] }), { x: "x", y: "y", ...log })],
    });
    expect([rampsOf(one.scene)[0]!.low.text, rampsOf(one.scene)[0]!.high.text]).toEqual([
      "0.2",
      "20",
    ]);
    // At the ends of the number range, an end a decade away would underflow to 0 or overflow
    // to Infinity: that end stays on the value, and the hexagon is still painted from the ramp.
    for (const [v, color] of [
      [Number.MIN_VALUE, "#ff0000"],
      [1e308, "#00ff00"],
    ] as const) {
      const extreme = build({
        marks: [
          hexbin(table({ x: [1], y: [1], v: [v] }), {
            x: "x",
            y: "y",
            ...log,
            aggregate: { op: "sum", field: "v" },
            colors: ["#ff0000", "#00ff00"],
          }),
        ],
      });
      expect(hexagons(extreme.scene).flatMap((g) => g.colors)).toEqual([color]);
      const ramp = rampsOf(extreme.scene)[0]!;
      expect([ramp.low.text, ramp.high.text]).not.toContain("NaN");
      expect([ramp.low.text, ramp.high.text].join(" ")).not.toMatch(/∞|Infinity|^0 /);
    }
    expect(() => hexbin(fixture(), { x: "x", y: "y", ...log, colorDomain: [0, 4] })).toThrow(
      /hexbin colorDomain/,
    );
  });

  it("bin each facet panel's rows on its axes' grid, on one color scale", () => {
    const data = table({
      x: [0, 1, 2, 10, 11, 12, 13],
      y: [0, 1, 2, 0, 1, 2, 3],
      group: ["a", "a", "a", "b", "b", "b", "b"],
    });
    const shared = build({
      marks: [hexbin(data, { x: "x", y: "y", bins: 3 })],
      facet: facet("group"),
    });
    const panels = shared.model.panels();
    expect(panels).toHaveLength(2);
    const counted = panels.map(({ key }) =>
      panelSeries(shared.model, key).map((s) => Array.from(s.values.subarray(0, s.length))),
    );
    expect(counted.flat(2).reduce((a, b) => a + b, 0)).toBe(7);
    expect(rampsOf(shared.scene)).toHaveLength(1);
  });

  it("bin times, load from specs, and draw in static SVG", () => {
    const day = 86_400_000;
    const at = table({
      day: time(Array.from({ length: 30 }, (_, i) => Date.UTC(2026, 0, 1) + i * day)),
      v: Array.from({ length: 30 }, (_, i) => i % 7),
    });
    expect(
      build({ marks: [hexbin(at, { x: "day", y: "v" })] }).model.series()[0]!.length,
    ).toBeGreaterThan(0);
    const loaded = loadSpec({
      data: { t: { columns: { x: [1, 2, 3, 4], y: [4, 3, 2, 1] } } },
      marks: [{ type: "hexbin", x: "x", y: "y", bins: { x: 3 }, colors: "viridis" }],
    });
    const svg = renderToSVG({ ...loaded.config, width: 300, height: 200 });
    expect(svg).toContain("<path ");
    expect(svg).not.toContain("<image");
  });

  it("refuse what they cannot do, at the option", () => {
    expect(() =>
      validateSpec({
        data: { t: { columns: { x: [1], y: [1] } } },
        marks: [{ type: "hexbin", x: "x", y: "y", aggregate: { op: "mean" } as never }],
      }),
    ).toThrow("marks[0].aggregate.field: mean needs a number field; name the field to average");
    expect(() =>
      validateSpec({
        data: { t: { columns: { x: [1], y: [1] } } },
        marks: [{ type: "hexbin", x: "x", y: "y", bins: 400 }],
      }),
    ).toThrow(/marks\[0\]\.bins: 400 by 231 hexagons make .* candidate cells, more than 32768/);
    const words = table({ x: [1], y: [1], w: ["a"] });
    expect(() =>
      // @ts-expect-error a mean reads a number field
      hexbin(words, { x: "x", y: "y", aggregate: { op: "mean", field: "w" } }),
    ).toThrow(/hexbin aggregate.field/);
    const log = new ChartModel({
      marks: [hexbin(fixture(), { x: "x", y: "y" })],
      x: { type: "log" },
    });
    log.setSize(300, 200, 1);
    expect(() => log.scene(estimateText)).toThrow(/hexagons cannot go on a log x axis yet/);
  });

  it("refuse extents numbers cannot split into hexagons, given or inferred", () => {
    const wide = table({ x: [-1e308, 1e308], y: [0, 1] });
    expect(() => hexbin(wide, { x: "x", y: "y", extent: { x: [-1e308, 1e308] } })).toThrow(
      "hexbin extent.x: 40 hexagons across -1e+308 to 1e+308 are wider than numbers hold; give a range numbers can split, or other bins",
    );
    expect(() => hexbin(wide, { x: "x", y: "y", extent: { y: [1e16, 1e16 + 4] } })).toThrow(
      /extent\.y: 23 hexagons .* too narrow for numbers to tell their corners apart/,
    );
    // Overhanging the extent by half a column past numbers' largest, and corners closer than they part.
    const two = { x: 2, y: 2 };
    expect(() =>
      hexbin(wide, { x: "x", y: "y", bins: two, extent: { x: [-8e307, 8e307] } }),
    ).toThrow("hexbin extent.x: 2 hexagons across -8e+307 to 8e+307 are wider than numbers hold");
    expect(() => hexbin(wide, { x: "x", y: "y", extent: { x: [1e16, 1e16 + 128] } })).toThrow(
      /extent\.x: 40 hexagons .* too narrow/,
    );
    const inferred = new ChartModel({ marks: [hexbin(wide, { x: "x", y: "y" })] });
    inferred.setSize(300, 200, 1);
    expect(() => inferred.scene(estimateText)).toThrow(
      /hexbin x: the rows' x values: .* wider than numbers hold; give extent\.x/,
    );
  });

  it("place every corner of grids reaching toward numbers' largest", () => {
    const one = table({ x: [0, -5e307, 5e307], y: [0, -1, 1] });
    const extent = { x: [-5e307, 5e307], y: [-1, 1] } as const;
    const { scene } = build({
      marks: [hexbin(one, { x: "x", y: "y", bins: { x: 2, y: 2 }, extent })],
    });
    const coords = hexagons(scene).flatMap((g) => g.shapes.flatMap((s) => Array.from(s.coords)));
    expect(coords.length).toBeGreaterThan(0);
    expect(coords.every(Number.isFinite)).toBe(true);
  });

  it("pick only what the plot shows of a hexagon", () => {
    const one = table({ x: [0], y: [0] });
    const { model } = build({
      marks: [hexbin(one, { x: "x", y: "y", ...grid })],
      x: { domain: [0.9, 10] },
      y: { domain: [0.65, 30] },
    });
    // The hexagon's bounding box reaches into the plot's corner; the hexagon does not.
    const [px, py] = [xScale(model)!.map(0.91), yScale(model)!.map(0.66)];
    expect(new Picker(pickKit).pick(model, { x: px, y: py, slop: 4 })).toBeUndefined();
  });
});

describe("hexagonal bins with a selection", () => {
  function highlighted(
    source: Table,
    marks: ChartConfig["marks"],
    config: Partial<ChartConfig> = {},
  ) {
    const store = selectionStore(source);
    const selection = rowSelection({ store, channel: "focus" });
    const model = new ChartModel({
      marks,
      locale: "en-US",
      timeZone: "UTC",
      rowSelection: selection,
      ...config,
    });
    model.setSize(600, 400, 1);
    selection.highlight(model);
    const polygons = () => hexagons(model.scene(estimateText));
    const select = (rows: number[]) =>
      store.set("focus", selectRows(new RowSet(source).addAll(rows)));
    return { model, polygons, select, store };
  }

  it("draw each hexagon's selected share, say it in tooltips, and take fill looks", () => {
    const data = table({ x: [1, 1, 2], y: [1, 1, 2] });
    const looks = {
      selected: { fill: "#ff0000" },
      unselected: { fill: "#00ff00", fillOpacity: 0.1 },
    };
    const { model, polygons, select } = highlighted(data as unknown as Table, [
      hexbin(data, { x: "x", y: "y", ...grid, ...looks }),
    ]);
    select([0]);
    const drawn = polygons();
    // Every hexagon in the unselected look, and over the one holding row 0 its share in the selected one.
    const fills = drawn.map((g) => [g.colors[0], g.fillOpacity]);
    expect(fills.filter(([fill]) => fill === "#00ff00")).toEqual([
      ["#00ff00", 0.1],
      ["#00ff00", 0.1],
    ]);
    expect(fills.filter(([fill]) => fill === "#ff0000")).toEqual([["#ff0000", 1]]);
    const [px, py] = [xScale(model)!.map(1), yScale(model)!.map(1)];
    expect(model.inspect(px, py)!.points[0]!.text).toBe("2; 1 of 2 rows selected");
  });

  it("take outline looks apart from the fill's", () => {
    const data = table({ x: [1, 1, 2], y: [1, 1, 2] });
    const unselected = { stroke: "#ff00ff", strokeWidth: 2, opacity: 0.3 };
    const { polygons, select } = highlighted(data as unknown as Table, [
      hexbin(data, { x: "x", y: "y", ...grid, unselected }),
    ]);
    select([0]);
    const outlined = polygons().filter((g) => g.stroke === "#ff00ff");
    expect(outlined.length).toBeGreaterThan(0);
    for (const g of outlined) {
      expect([g.strokeWidth, g.strokeOpacity, g.fillOpacity]).toEqual([2, 0.3, 0.3]);
      const markup = (g.draw.svg as (mark: PolygonGeometry) => string)(g);
      expect(markup).toContain('stroke-opacity="0.3"');
      expect(markup).toContain('fill-opacity="0.3"');
    }
  });

  it("count a sorted view's rows in their hexagons, listed in table order", () => {
    const data = table({ x: [1, 1, 1], y: [1, 1, 1], v: [1, 2, 3] });
    const view = rowView(data, { sort: [{ field: "v", order: "descending" }] });
    const mark = hexbin(view, { x: "x", y: "y", ...grid }) as unknown as HexbinMark;
    const { model } = build({ marks: [mark] });
    const s = model.series()[0]!;
    expect(Array.from(mark.members(s, 0)!)).toEqual([0, 1, 2]);
  });

  for (const faceted of [false, true])
    it(`count a sorted view's selected rows as the selection changes, once updates load${faceted ? ", in facets" : ""}`, async () => {
      heatmapUpdates(true);
      await vi.dynamicImportSettled();
      const data = table({
        x: [1, 1, 1, 3],
        y: [1, 1, 1, 3],
        v: [1, 2, 3, 4],
        g: ["a", "a", "a", "b"],
      });
      const view = rowView(data, { sort: [{ field: "v", order: "descending" }] });
      const { model, polygons, select, store } = highlighted(
        data as unknown as Table,
        [hexbin(view, { x: "x", y: "y", ...grid })],
        faceted ? { facet: facet("g") } : {},
      );
      polygons();
      expect(model.panels()).toHaveLength(faceted ? 2 : 1);
      // Facet a, holding the three rows at (1, 1).
      const panel = model.panels().find(({ key }) => key === "a") ?? model.panels()[0]!;
      const { frame } = model.inspectorOf(panel.key)!;
      const [px, py] = [frame.x.map(1), frame.y.map(1)];
      const read = () => {
        polygons();
        return model.inspect(px, py)!.points[0]!.text;
      };
      select([0]);
      expect(read()).toBe("3; 1 of 3 rows selected");
      select([0, 1, 2]);
      expect(read()).toBe("3; 3 of 3 rows selected");
      select([2, 3]);
      expect(read()).toBe("3; 1 of 3 rows selected");
      store.set("focus", null);
      expect(read()).toBe("3");
    });

  it("brush a restricted view's rows at their own x and y", () => {
    const data = table({ x: [0, 0, 1, 1], y: [0, 0, 1, 1] });
    const view = rowView(data);
    view.restrict(new RowSet(data).addAll([2, 3]));
    const { model } = build({ marks: [hexbin(view, { x: "x", y: "y", ...grid })] });
    const found = brushedRows(
      model,
      data as unknown as Table,
      {
        x: [0.5, 1.5],
        y: [0.5, 1.5],
        lasso: null,
      },
      null,
    );
    if (found?.kind !== "rows") throw new Error("expected rows");
    expect(Array.from(found.rows.positions())).toEqual([2, 3]);
  });
});
