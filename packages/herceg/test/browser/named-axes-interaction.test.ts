// Value axes beyond y and yRight under input: Novi's chart of three
// measures read each in its own units, zoomed and panned with every value
// axis moving together, viewed by name with `setViewport({ yAxes })`, and
// brushed on the value axis of the panel brushed in.
import "./interactive.ts";
import { describe, expect, it } from "vitest";
import { compileExpression, type Expression } from "../../src/data/expression.ts";
import { selectionStore } from "../../src/data/selection.ts";
import { table } from "../../src/data/table.ts";
import { anchor } from "../../src/dom/anchors.ts";
import type { Chart, ChartOptions } from "../../src/dom/chart.ts";
import { bar } from "../../src/marks/bar.ts";
import { heatmap } from "../../src/marks/heatmap.ts";
import { line } from "../../src/marks/line.ts";
import { point } from "../../src/marks/point.ts";
import { panels } from "../../src/model/panels.ts";
import { rowSelection } from "../../src/model/row-selection.ts";
import { renderToSVG } from "../../src/render/static.ts";
import { inspectionPayload, viewportPayload, viewportStatePayload } from "../../src/web/events.ts";
import { contractTest } from "../helpers/contracts.ts";
import { brushOf } from "../helpers/selections.ts";
import {
  drag,
  frame,
  heard,
  host,
  key,
  mount,
  mountNow,
  pointer,
  wheel,
  within,
} from "./interaction/helpers.ts";

const months = table({
  month: ["Jan", "Feb", "Mar", "Apr"],
  revenue: [48_200, 51_900, 47_300, 60_100],
  orders: [38, 41, 36, 52],
  rate: [0.021, 0.024, 0.019, 0.031],
});

/** Novi's chart: revenue in bars, orders and the rate on value axes of their own, each read in its own format. */
const novi = (extra: Partial<ChartOptions> = {}): ChartOptions => ({
  animation: false,
  y: { title: "Revenue (USD)", tooltipFormat: { number: ",.0f", prefix: "$" } },
  yAxes: [
    {
      name: "orders",
      place: { side: "right" },
      title: "Orders",
      tooltipFormat: { number: ",.0f" },
    },
    {
      name: "rate",
      place: { side: "right" },
      title: "Conversion rate",
      format: { number: ".0%" },
      tooltipFormat: { number: ".1%" },
    },
  ],
  marks: [
    bar(months, { x: "month", y: "revenue" }),
    line(months, { x: "month", y: "orders", axis: "orders" }),
    line(months, { x: "month", y: "rate", axis: "rate" }),
  ],
  ...extra,
});

/** The rows of the tooltip shown. */
function tooltipRows(chart: Chart): (string | null)[] {
  const box = [...chart.root.querySelectorAll<HTMLElement>(":scope > div[aria-hidden]")].find(
    (div) => div.style.display === "block",
  );
  return [...(box?.children ?? [])].map((row) => row.textContent);
}

/** What the chart announced last. */
const said = (chart: Chart) => chart.root.querySelector("[aria-live]")!.textContent;

/**
 * Three measures over x in 0..4 whose value axes are fixed at [0, 100],
 * [0, 40], and [0, 0.04] without padding, on y, yRight, and a third axis.
 */
const thirdsOf = () =>
  table({
    t: [0, 1, 2, 3, 4],
    a: [10, 30, 50, 70, 90],
    b: [4, 12, 20, 28, 36],
    c: [0.004, 0.012, 0.02, 0.028, 0.036],
  });
const thirds = thirdsOf();
const fixed = { domain: [0, 100] as [number, number], nice: false, padding: 0 };
const fitted = (extra: Partial<ChartOptions> = {}): ChartOptions => ({
  animation: false,
  y: fixed,
  yRight: { ...fixed, domain: [0, 40] },
  yAxes: [{ name: "rate", place: { side: "right" }, ...fixed, domain: [0, 0.04] }],
  x: { nice: false, padding: 0 },
  marks: [
    point(thirds, { x: "t", y: "a" }),
    point(thirds, { x: "t", y: "b", axis: "right" }),
    point(thirds, { x: "t", y: "c", axis: "rate" }),
  ],
  ...extra,
});

/** The chart's view along its value axes, rounded. */
function valueViews(chart: Chart) {
  const view = chart.getViewport();
  const round = (range: readonly [number, number] | null | undefined) =>
    range?.map((value) => Number(value.toPrecision(6)));
  return {
    y: round(view.y),
    yRight: round(view.yRight),
    rate: round(view.yAxes?.rate),
  };
}

/**
 * That each value axis of `fitted()` shows `shares` of its domain, within
 * a pixel's worth: y of [0, 100], yRight of [0, 40], the rate of [0, 0.04].
 */
function expectShares(view: ReturnType<typeof valueViews>, shares: readonly [number, number]) {
  for (const [axis, top] of [
    ["y", 100],
    ["yRight", 40],
    ["rate", 0.04],
  ] as const)
    for (const k of [0, 1])
      expect(view[axis]![k]! / top, `${axis} ${k}`).toBeCloseTo(shares[k]!, 2);
}

describe("reading Novi's chart", () => {
  contractTest(
    "interaction.tooltip.chart.named-y.engine",
    async () => {
      const chart = await mount(novi());
      pointer(chart, "pointermove", ...within(chart, "", 0.12, 0.5));
      chart.render();
      expect(tooltipRows(chart)).toEqual(["Jan", "revenue$48,200", "orders38", "rate2.1%"]);
    },
    "writes each value in its own axis' format, hovered",
  );

  contractTest(
    "interaction.keyboard.chart.named-y.engine",
    async () => {
      const chart = await mount(novi());
      chart.root.focus();
      key(chart, "ArrowRight");
      await frame();
      const read = [said(chart)];
      for (const name of ["ArrowDown", "ArrowDown", "ArrowUp", "ArrowUp", "ArrowUp"]) {
        key(chart, name);
        await frame();
        read.push(said(chart));
      }
      const text = read.join("\n");
      for (const value of ["$48,200", ": 38 at Jan", ": 2.1% at Jan"])
        expect(text).toContain(value);
    },
    "writes each value in its own axis' format, read with the keyboard",
  );

  it("keeps each omitted axis' format for the pointer and keyboard, and names it in the caption and description", async () => {
    const chart = await mount(
      novi({
        width: 100,
        height: 400,
        omissionCaption: true,
        yRight: { tooltipFormat: { number: ".1f", suffix: " pcs" } },
        yAxes: [novi().yAxes![1]!],
        marks: [
          novi().marks[0]!,
          line(months, { x: "month", y: "orders", axis: "right" }),
          novi().marks[2]!,
        ],
      }),
    );
    expect(chart.getOmissions()?.omittedAxes).toEqual(["rate", "right", "left"]);
    const message = 'Value axes "rate", "right" and "left" omitted for width.';
    expect(
      document.getElementById(chart.root.getAttribute("aria-describedby")!)?.textContent,
    ).toContain(message);
    const caption = [...chart.root.querySelectorAll("svg text")]
      .map((t) => t.textContent)
      .join(" ");
    expect(caption).toContain(message);
    pointer(chart, "pointermove", ...within(chart, "", 0.12, 0.5));
    chart.render();
    expect(tooltipRows(chart)).toEqual(["Jan", "revenue$48,200", "orders38.0 pcs", "rate2.1%"]);
    chart.root.focus();
    const read = [];
    for (const name of ["ArrowRight", "ArrowDown", "ArrowDown", "ArrowUp", "ArrowUp", "ArrowUp"]) {
      key(chart, name);
      await frame();
      read.push(said(chart));
    }
    for (const value of ["$48,200", "38.0 pcs", "2.1%"]) expect(read.join("\n")).toContain(value);
  });

  it("names the rate's axis of a tick label clicked there", async () => {
    const chart = await mount(novi());
    const clicks = heard(chart, "click");
    const label = [...chart.root.querySelectorAll("svg text")].find(
      (text) => text.textContent === "3%",
    )!;
    const box = label.getBoundingClientRect();
    const root = chart.root.getBoundingClientRect();
    const at = [box.left - root.left + box.width / 2, box.top - root.top + box.height / 2] as const;
    pointer(chart, "pointerdown", ...at);
    pointer(chart, "pointerup", ...at);
    for (let loading = chart.loading; loading; loading = chart.loading) await loading;
    pointer(chart, "pointerdown", ...at);
    pointer(chart, "pointerup", ...at);
    expect(clicks.at(-1)?.target).toMatchObject({ kind: "axisLabel", scale: "rate", text: "3%" });
  });
});

describe("crosshair labels on a chart of three value axes", () => {
  const boxes = (chart: Chart) =>
    [...chart.root.querySelectorAll<HTMLElement>("div[aria-hidden='true'] > div")].filter(
      (box) => box.style.display !== "none" && box.style.transform,
    );

  it("label the pointer's place on every value axis, each beside its own", async () => {
    const chart = await mount(fitted({ tooltip: { axisLabels: true } }));
    pointer(chart, "pointermove", ...within(chart, "", 0.5, 0.25));
    await frame();
    const shown = boxes(chart);
    // x's, then y's, the right one's, and the rate's: a quarter down each domain.
    expect(shown.map((box) => box.textContent)).toHaveLength(4);
    const [, y, right, rate] = shown.map((box) => Number(box.textContent));
    expect(y! / 100).toBeCloseTo(0.75, 2);
    expect(right! / 40).toBeCloseTo(0.75, 2);
    expect(rate! / 0.04).toBeCloseTo(0.75, 2);
    // The rate's box is beside its axis, outward of the right one's.
    const lefts = shown.map((box) => box.getBoundingClientRect().left);
    expect(lefts[3]).toBeGreaterThan(lefts[2]!);
  });

  it("label a reading along y on the value axis it was read on", async () => {
    // y's series hidden, a reading along y compares the rate's.
    const chart = await mount(
      fitted({
        tooltip: { axisLabels: true },
        inspection: { mode: "nearest-y" },
        visibility: { hidden: ['[0,"a"]'] },
        marks: [line(thirds, { x: "t", y: "a" }), line(thirds, { x: "t", y: "c", axis: "rate" })],
      }),
    );
    const read = heard(chart, "hover");
    pointer(chart, "pointermove", ...within(chart, "", 0.5, 0.5));
    await frame();
    expect(read.at(-1)!.inspection).toMatchObject({ axis: "y", scale: "rate" });
    expect(read.at(-1)!.inspection!.points.map(({ mark }) => mark)).toEqual([1]);
    // From the left, y's, x's, and the rate's: the rate's reading on the rate, y's place on y.
    const [y, , rate] = boxes(chart)
      .sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left)
      .map((box) => Number(box.textContent));
    expect(y! / 100).toBeCloseTo(0.5, 1);
    expect(rate! / 0.04).toBeCloseTo(0.5, 1);
  });

  it("label a reading on the rate there though its points are y's cells", async () => {
    // The rate's line is out of reach, so the reading along the rate holds
    // only the heatmap's cell, which is on y.
    const cells = table({ x1: [0], x2: [4], y1: [0], y2: [100], v: [1] });
    const trend = table({ t: [0, 4], rate: [0.004, 0.036] });
    const chart = await mount(
      fitted({
        tooltip: { axisLabels: true },
        inspection: { mode: "nearest-y", within: 0.001 },
        yAxes: [
          {
            name: "rate",
            place: { side: "right" },
            ...fixed,
            domain: [0, 0.04],
            tooltipFormat: { number: ".0%" },
          },
        ],
        marks: [
          heatmap(cells, { x1: "x1", x2: "x2", y1: "y1", y2: "y2", color: "v" }),
          line(trend, { x: "t", y: "rate", axis: "rate" }),
        ],
      }),
    );
    const read = heard(chart, "hover");
    pointer(chart, "pointermove", ...within(chart, "", 0.5, 0.5));
    await frame();
    const inspection = read.at(-1)!.inspection!;
    expect(inspection).toMatchObject({ axis: "y", scale: "rate" });
    expect(inspection.points.map(({ mark }) => mark)).toEqual([0]);
    // From the left, y's first and the rate's last: its 2% beside the rate, not y.
    const texts = boxes(chart)
      .sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left)
      .map((box) => box.textContent);
    expect(texts[0]).not.toContain("%");
    expect(texts.at(-1)).toBe("2%");
  });

  it("label a cursor shown along y with no point under it in the format of the panel's first value axis", async () => {
    // Panel b's horizontal bars are read along y, so the chart's cursor is
    // along y; panel a draws only the rate, whose line is hidden.
    const chart = await mount(
      {
        animation: false,
        tooltip: { axisLabels: true },
        y: { tooltipFormat: { number: ",.0f", prefix: "$" } },
        yAxes: [{ name: "rate", place: { side: "right" }, tooltipFormat: { number: ".1%" } }],
        visibility: { hidden: ['[0,"rate"]'] },
        panels: panels([{ id: "a" }, { id: "b" }]),
        marks: [
          line(months, { x: "month", y: "rate", axis: "rate", panel: "a" }),
          bar(table({ name: ["p", "q"], n: [1, 2] }), { x: "n", y: "name", panel: "b" }),
        ],
      },
      host(640, 480),
    );
    chart.showCursor({ y: 0.025 });
    for (let loading = chart.loading; loading; loading = chart.loading) await loading;
    await frame();
    expect(boxes(chart).map((box) => box.textContent)).toEqual(["2.5%"]);
  });

  it("label a cursor shown along y with no point under it in yRight's format where y draws nothing", async () => {
    const chart = await mount(
      {
        animation: false,
        tooltip: { axisLabels: true },
        y: { tooltipFormat: { number: ",.0f", prefix: "$" } },
        yRight: { tooltipFormat: { number: ".1%" } },
        visibility: { hidden: ['[0,"rate"]'] },
        panels: panels([{ id: "a" }, { id: "b" }]),
        marks: [
          line(months, { x: "month", y: "rate", axis: "right", panel: "a" }),
          bar(table({ name: ["p", "q"], n: [1, 2] }), { x: "n", y: "name", panel: "b" }),
        ],
      },
      host(640, 480),
    );
    chart.showCursor({ y: 0.025 });
    for (let loading = chart.loading; loading; loading = chart.loading) await loading;
    await frame();
    expect(boxes(chart).map((box) => box.textContent)).toEqual(["2.5%"]);
  });
});

describe("zooming a chart of three value axes", () => {
  contractTest(
    "interaction.zoom-xy.chart.named-y.engine",
    async () => {
      const chart = await mount(fitted({ interaction: { zoom: "xy" } }));
      const views = heard(chart, "viewport");
      wheel(chart, ...within(chart, "", 0.5, 0.5));
      await frame();
      const view = valueViews(chart);
      // Each zooms about the same pixel, keeping the same share of its domain.
      expect(view.y![1]! - view.y![0]!).toBeLessThan(90);
      expectShares(view, [view.y![0]! / 100, view.y![1]! / 100]);
      // Reported as one change, the rate's instance after the built-in ones.
      expect(views.at(-1)!.scales.map(({ scale }) => scale)).toEqual(["x", "y", "yRight", "rate"]);
      expect(views.at(-1)!.views[0]!.types).toEqual({
        x: "linear",
        y: "linear",
        yRight: "linear",
        yAxes: { rate: "linear" },
      });
    },
    "moves every value axis with the wheel, each keeping its own scale",
  );

  it("shows the upper half of each value axis, brushed there", async () => {
    const chart = await mount(fitted({ interaction: { brush: "y", zoom: "y" } }));
    drag(chart, [
      within(chart, "", 0.5, 0),
      within(chart, "", 0.5, 0.25),
      within(chart, "", 0.5, 0.5),
    ]);
    await frame();
    expectShares(valueViews(chart), [0.5, 1]);
    // A reset fits every one of them.
    chart.setViewport(null);
    expect(chart.getViewport()).toEqual({ x: null, y: null, yRight: null, yAxes: { rate: null } });
  });

  it("shows the upper half of a log value axis in its own space", async () => {
    const chart = await mount(
      fitted({
        interaction: { brush: "y", zoom: "y" },
        yAxes: [
          {
            name: "rate",
            place: { side: "right" },
            type: "log",
            domain: [0.001, 0.1],
            nice: false,
            padding: 0,
          },
        ],
      }),
    );
    drag(chart, [within(chart, "", 0.5, 0), within(chart, "", 0.5, 0.5)]);
    await frame();
    const view = valueViews(chart);
    expect(view.y![0]! / 100).toBeCloseTo(0.5, 2);
    expect(view.yRight![0]! / 40).toBeCloseTo(0.5, 2);
    // Halfway up two decades is one decade up: 0.01.
    expect(view.rate![0]).toBeCloseTo(0.01, 3);
    expect(view.rate![1]).toBeCloseTo(0.1, 3);
  });

  contractTest(
    "interaction.zoom-xy.subplots.named-y.engine",
    async () => {
      const chart = await mount(
        fitted({
          interaction: { zoom: "xy" },
          panels: panels([{ id: "a" }, { id: "b" }]),
          yAxes: [
            { name: "rate", place: { side: "right" }, ...fixed, domain: [0, 0.04], scope: "chart" },
          ],
          marks: [
            point(thirds, { x: "t", y: "a", panel: "a" }),
            point(thirds, { x: "t", y: "c", axis: "rate", panel: "a" }),
            point(thirds, { x: "t", y: "c", axis: "rate", panel: "b" }),
          ],
        }),
        host(640, 480),
      );
      /** The span of `axis` panel a's plot shows. */
      const span = (axis: string) => {
        const [top, bottom] = [0, 1].map((fy) => within(chart, "a", 0.5, fy)[1]);
        return (
          chart.fromPixel(top!, { panel: "a", axis })! -
          chart.fromPixel(bottom!, { panel: "a", axis })!
        );
      };
      const views = heard(chart, "viewport");
      wheel(chart, ...within(chart, "a", 0.5, 0.5));
      await frame();
      const view = chart.getViewport({ panel: "a" });
      const zoomed = (view.y![1]! - view.y![0]!) / 100;
      expect(zoomed).toBeLessThan(0.95);
      // x zooms with them, by the same factor.
      expect((view.x![1]! - view.x![0]!) / 4).toBeCloseTo(zoomed, 3);
      // The rate by the factor y zoomed by: once, not once for each panel drawing it.
      expect(span("rate") / 0.04).toBeCloseTo(span("y") / 100, 3);
      expect(chart.getViewport({ panel: "b" }).yAxes!.rate).toEqual(view.yAxes!.rate);
      expect(views.at(-1)!.scales.filter(({ scale }) => scale === "rate")).toHaveLength(1);
    },
    "zooms x and a rate two panels share once, reporting its instance once",
  );

  contractTest(
    "interaction.pan-xy.chart.named-y.engine",
    async () => {
      const chart = await mount(fitted({ interaction: { zoom: "xy" } }));
      chart.root.focus();
      key(chart, "+");
      await frame();
      const zoomed = valueViews(chart);
      const zoomedX = chart.getViewport().x!;
      expect(zoomed.rate![1]! - zoomed.rate![0]!).toBeLessThan(0.04);
      expectShares(zoomed, [zoomed.y![0]! / 100, zoomed.y![1]! / 100]);
      const [x, y] = within(chart, "", 0.5, 0.5);
      pointer(chart, "pointerdown", x, y);
      pointer(chart, "pointermove", x + 10, y + 40, { buttons: 1 });
      await frame();
      // Dragged right and down, it shows lower x and higher values, each value axis by the same share.
      const panned = valueViews(chart);
      expect(chart.getViewport().x![0]).toBeLessThan(zoomedX[0]);
      expect(panned.y![0]).toBeGreaterThan(zoomed.y![0]!);
      expectShares(panned, [panned.y![0]! / 100, panned.y![1]! / 100]);
      key(chart, "Escape");
      await frame();
      expect(valueViews(chart)).toEqual(zoomed);
      pointer(chart, "pointerup", x + 10, y + 40);
    },
    "zooms and pans every value axis with keys, and Escape takes a drag back",
  );
});

describe("setViewport with the value axes of yAxes", () => {
  it("shows a range of one by name, the others as they were", async () => {
    const chart = await mount(novi());
    const views = heard(chart, "viewport");
    chart.setViewport({ yAxes: { rate: [0.02, 0.03] } });
    expect(chart.getViewport()).toEqual({
      x: null,
      y: null,
      yRight: null,
      yAxes: { orders: null, rate: [0.02, 0.03] },
    });
    expect(views.at(-1)!.scales.map(({ scale, view }) => [scale, view])).toEqual([
      ["rate", [0.02, 0.03]],
    ]);
    // Patches keep what they leave out; null fits one again.
    chart.setViewport({ y: [40_000, 70_000] });
    expect(chart.getViewport().yAxes).toEqual({ orders: null, rate: [0.02, 0.03] });
    chart.setViewport({ yAxes: { rate: null } });
    expect(chart.getViewport()).toMatchObject({ y: [40_000, 70_000], yAxes: { rate: null } });
  });

  it("refuses a name the chart does not declare, changing nothing", async () => {
    const chart = await mount(novi());
    expect(() => chart.setViewport({ y: [0, 1], yAxes: { conversion: [0, 1] } } as never)).toThrow(
      /yAxes: the chart has no value axis "conversion"; name one of its yAxes/,
    );
    expect(chart.getViewport().y).toBeNull();
    expect(() => chart.toPixel(0.02, { axis: "conversion" })).toThrow(/conversion/);
    expect(chart.toPixel(0.02, { axis: "rate" })).toBeGreaterThan(0);
  });

  it("refuses a name as the viewport option of a chart without yAxes, changing nothing", async () => {
    const chart = await mount({ marks: [line(months, { x: "month", y: "orders" })] });
    expect(() =>
      chart.update({ viewport: { y: [0, 100], yAxes: { typo: [0, 1] } } } as never),
    ).toThrow(/no value axis "typo"/);
    expect(chart.getViewport().y).toBeNull();
  });

  it("takes a range asked for before the first frame", async () => {
    const chart = mountNow(novi());
    chart.setViewport({ yAxes: { rate: [0.01, 0.05] } });
    expect(chart.getViewport().yAxes?.rate).toEqual([0.01, 0.05]);
    for (let loading = chart.loading; loading; loading = chart.loading) await loading;
    chart.render();
    expect(chart.getViewport().yAxes).toEqual({ orders: null, rate: [0.01, 0.05] });
  });

  it("keeps the rate within its limits", async () => {
    const chart = await mount(
      novi({ interaction: { zoom: "xy", limits: { yAxes: { rate: { extent: [0, 0.04] } } } } }),
    );
    chart.setViewport({ yAxes: { rate: [-1, 1] } });
    expect(chart.getViewport().yAxes?.rate).toEqual([0, 0.04]);
  });

  it("names value axes of a chart updated to have them", async () => {
    const chart = await mount({ marks: [bar(months, { x: "month", y: "revenue" })] });
    expect(chart.getViewport().yAxes).toBeUndefined();
    chart.update(novi());
    chart.render();
    chart.setViewport({ yAxes: { orders: [0, 100] } });
    expect(chart.getViewport().yAxes).toEqual({ orders: [0, 100], rate: null });
  });
});

describe("brushing a chart of three value axes", () => {
  /** The rows of `source` a condition holds. */
  const holds = (condition: Expression | undefined, source: typeof thirds) => {
    const { at } = compileExpression(condition ?? false, source);
    return [0, 1, 2, 3, 4].filter((row) => at(row) === true);
  };

  contractTest(
    "interaction.brush-y.chart.named-y.engine",
    async () => {
      const parts = [thirdsOf(), thirdsOf(), thirdsOf()];
      const stores = parts.map((source) => selectionStore(source));
      const chart = await mount(
        fitted({
          interaction: { brush: "y" },
          marks: [
            point(parts[0]!, { x: "t", y: "a" }),
            point(parts[1]!, { x: "t", y: "b", axis: "right" }),
            point(parts[2]!, { x: "t", y: "c", axis: "rate" }),
          ],
          rowSelection: rowSelection(...stores.map((store) => ({ store, channel: "focus" }))),
        }),
      );
      const selections = heard(chart, "select");
      drag(chart, [within(chart, "", 0.5, 0.25), within(chart, "", 0.5, 0.75)]);
      await frame();
      const brush = brushOf(selections.at(-1)!.selection)!;
      // Pixels are whole: within a pixel of the plot's quarters.
      expect(brush.y![0]).toBeCloseTo(25, 0);
      expect(brush.y![1]).toBeCloseTo(75, 0);
      expect(brush.yScale).toBeUndefined();
      // 30, 50, 70 of a; 12, 20, 28 of b; 0.012, 0.02, 0.028 of c.
      for (const [k, store] of stores.entries())
        expect(holds(store.condition(["focus"]), parts[k]!), `mark ${k}`).toEqual([1, 2, 3]);
    },
    "selects the middle half of each value axis' rows, on the primary scale",
  );

  contractTest(
    "interaction.brush-xy.subplots.named-y.engine",
    async () => {
      const chart = await mount(
        novi({
          panels: panels([{ id: "a" }, { id: "b" }]),
          interaction: { brush: "xy" },
          marks: [
            bar(months, { x: "month", y: "revenue", panel: "a" }),
            line(months, { x: "month", y: "rate", axis: "rate", panel: "b" }),
          ],
        }),
        host(640, 480),
      );
      pointer(chart, "pointermove", ...within(chart, "b", 0.1, 0.5));
      chart.render();
      expect(tooltipRows(chart)).toEqual(["Jan", "rate2.1%"]);
      const selections = heard(chart, "select");
      drag(chart, [within(chart, "b", 0.1, 0.2), within(chart, "b", 0.6, 0.7)]);
      await frame();
      const event = selections.at(-1)!;
      const brush = brushOf(event.selection)!;
      expect(brush.x).toHaveLength(2);
      expect(brush.yScale).toBe("rate");
      expect(Math.max(...brush.y!)).toBeLessThan(0.04);
      expect(event.owner.scales.map(({ scale }) => scale)).toEqual(["x", "rate"]);
      // Set again as it was reported, it selects the same; on a panel not drawing the rate, it is refused.
      chart.select(null);
      chart.select(brush);
      expect(brushOf(chart.selection)).toEqual(brush);
      expect(() => chart.select({ ...brush, panel: "a" })).toThrow(/yAxes "rate"/);
    },
    "brushes a subplot of the rate alone in its units, naming it",
  );

  it("selects on the rate where only the rate is drawn, though no panel is named", async () => {
    const chart = await mount(
      novi({ marks: [line(months, { x: "month", y: "rate", axis: "rate" })] }),
    );
    chart.select({ kind: "brush", x: null, y: [0.02, 0.025], lasso: null });
    expect(brushOf(chart.selection)).toMatchObject({ y: [0.02, 0.025], yScale: "rate" });
    expect(chart.selectionOwner!.scales.map(({ scale }) => scale)).toEqual(["rate"]);
    const lasso = [
      [0, 0.02],
      [2, 0.02],
      [1, 0.03],
    ] as const;
    chart.select({ kind: "brush", x: null, y: null, lasso });
    expect(brushOf(chart.selection)).toMatchObject({ lasso, yScale: "rate" });
    expect(chart.selectionOwner!.scales.map(({ scale }) => scale)).toEqual(["x", "rate"]);
  });

  it("ends a brush whose panel's value axes change place or instance under it, not one drawn again", async () => {
    const parts = panels([{ id: "a" }, { id: "b" }]);
    const axes = (names: readonly string[], scope: "chart" | "panel" = "panel") =>
      names.map((name) => ({ name, place: { side: "right" as const }, scope }));
    const chart = await mount(
      novi({
        panels: parts,
        interaction: { brush: "x" },
        yAxes: axes(["orders", "rate"]),
        marks: ["a", "b"].flatMap((panel) => [
          line(months, { x: "month", y: "orders", axis: "orders", panel }),
          line(months, { x: "month", y: "rate", axis: "rate", panel }),
        ]),
      }),
      host(640, 480),
    );
    const brushed = (change?: Partial<ChartOptions>) => {
      chart.select(null);
      pointer(chart, "pointerdown", ...within(chart, "a", 0.2, 0.5));
      pointer(chart, "pointermove", ...within(chart, "a", 0.5, 0.5));
      if (change) chart.update(change);
      chart.render();
      pointer(chart, "pointermove", ...within(chart, "a", 0.8, 0.5));
      pointer(chart, "pointerup", ...within(chart, "a", 0.8, 0.5));
      return chart.selection !== null;
    };
    expect(brushed()).toBe(true);
    expect(brushed({ title: "Drawn again" })).toBe(true);
    expect(brushed({ yAxes: axes(["rate", "orders"]) })).toBe(false);
    expect(brushed({ yAxes: axes(["rate", "orders"], "chart") })).toBe(false);
  });

  it("announces a brush on the rate where only the rate is drawn in the rate's format", async () => {
    const chart = await mount(
      novi({
        interaction: { brush: "y" },
        marks: [line(months, { x: "month", y: "rate", axis: "rate" })],
      }),
    );
    drag(chart, [within(chart, "", 0.5, 0.25), within(chart, "", 0.5, 0.75)]);
    await frame();
    expect(brushOf(chart.selection)).toMatchObject({ yScale: "rate" });
    expect(said(chart)).toMatch(/^Selected y from \d\.\d% to \d\.\d%\./);
  });

  it("announces a brush on the rate moved in the rate's format where orders is the first value axis", async () => {
    const chart = await mount(
      novi({
        interaction: { brush: { shape: "y", edit: true } },
        marks: [
          line(months, { x: "month", y: "orders", axis: "orders" }),
          line(months, { x: "month", y: "rate", axis: "rate" }),
        ],
      }),
    );
    chart.select({ kind: "brush", x: null, y: [0.02, 0.025], yScale: "rate", lasso: null });
    await frame();
    const [x] = within(chart, "", 0.5, 0.5);
    const y = chart.toPixel(0.0225, { axis: "rate" })!;
    drag(chart, [
      [x, y],
      [x, y + 5],
      [x, y + 10],
    ]);
    await frame();
    const brush = brushOf(chart.selection)!;
    expect(brush.yScale).toBe("rate");
    expect(brush.y![1]).toBeLessThan(0.025);
    expect(said(chart)).toMatch(/^Selected y from \d\.\d% to \d\.\d%\./);
  });

  contractTest(
    "interaction.lasso.chart.named-y.engine",
    async () => {
      const parts = [thirdsOf(), thirdsOf(), thirdsOf()];
      const stores = parts.map((source) => selectionStore(source));
      const chart = await mount(
        fitted({
          interaction: { brush: "lasso" },
          marks: [
            point(parts[0]!, { x: "t", y: "a" }),
            point(parts[1]!, { x: "t", y: "b", axis: "right" }),
            point(parts[2]!, { x: "t", y: "c", axis: "rate" }),
          ],
          rowSelection: rowSelection(...stores.map((store) => ({ store, channel: "focus" }))),
        }),
      );
      const selections = heard(chart, "select");
      const [x0, y0] = within(chart, "", 0.15, 0.2);
      const [x1, y1] = within(chart, "", 0.85, 0.8);
      drag(chart, [
        [x0, y0],
        [x1, y0],
        [x1, y1],
        [x0, y1],
        [x0, y0 + 1],
      ]);
      await frame();
      const ys = brushOf(selections.at(-1)!.selection)!.lasso!.map(([, y]) => y);
      expect(Math.max(...ys)).toBeCloseTo(80, 0);
      expect(Math.min(...ys)).toBeCloseTo(20, 0);
      // The middle three points of each mark: drawn at the same places on their own axes.
      for (const [k, store] of stores.entries()) {
        const held = store.get("focus");
        expect(held?.kind === "rows" && [...held.rows.positions()], `mark ${k}`).toEqual([1, 2, 3]);
      }
    },
    "lassos each value axis' rows where they are drawn, its outline in y's units",
  );
});

describe("anchors on a value axis of yAxes", () => {
  it("hold a place in the rate's units on its log scale, through a change of its view", async () => {
    const chart = await mount(
      fitted({
        yAxes: [
          {
            name: "rate",
            place: { side: "right" },
            type: "log",
            domain: [0.001, 0.1],
            nice: false,
            padding: 0,
          },
        ],
      }),
    );
    const tag = document.createElement("div");
    tag.style.cssText = "margin:0;padding:0;width:10px;height:10px";
    anchor(chart, tag, { at: { x: 2, y: { data: 0.01, scale: "rate" } }, side: "center" });
    const middle = () => {
      const root = chart.root.getBoundingClientRect();
      const box = tag.getBoundingClientRect();
      return box.top - root.top + box.height / 2;
    };
    for (let loading = chart.loading; loading; loading = chart.loading) await loading;
    await frame();
    await frame();
    // 0.01 is halfway between 0.001 and 0.1 on a log scale.
    const at = chart.toPixel(0.01, { axis: "rate" })!;
    expect(Math.abs(at - within(chart, "", 0.5, 0.5)[1])).toBeLessThanOrEqual(1);
    expect(chart.fromPixel(at, { axis: "rate" })).toBeCloseTo(0.01, 6);
    expect(Math.abs(middle() - at)).toBeLessThanOrEqual(1);
    chart.setViewport({ yAxes: { rate: [0.01, 0.1] } });
    await frame();
    await frame();
    const moved = chart.toPixel(0.01, { axis: "rate" })!;
    expect(Math.abs(moved - within(chart, "", 0.5, 1)[1])).toBeLessThanOrEqual(1);
    expect(Math.abs(middle() - moved)).toBeLessThanOrEqual(1);
  });
});

describe("the state of a chart of three value axes", () => {
  it("takes views of yAxes as an option of the whole view: one left out fits", async () => {
    const chart = await mount(novi({ viewport: { yAxes: { rate: [0.02, 0.03] } } }));
    expect(chart.getViewport().yAxes).toEqual({ orders: null, rate: [0.02, 0.03] });
    chart.update({ viewport: { y: [40_000, 70_000] } });
    expect(chart.getViewport()).toMatchObject({
      y: [40_000, 70_000],
      yAxes: { orders: null, rate: null },
    });
  });

  it("reports them in its state, which it takes back without a loop", async () => {
    const chart = await mount(novi());
    const views = heard(chart, "viewport");
    chart.on("viewport", (event) => chart.update({ viewport: event.state }));
    chart.setViewport({ yAxes: { orders: [0, 100] } });
    expect(views).toHaveLength(1);
    expect(views[0]!.state).toEqual({
      x: null,
      y: null,
      yRight: null,
      yAxes: { orders: [0, 100], rate: null },
    });
    expect(chart.getViewport().yAxes).toEqual({ orders: [0, 100], rate: null });
  });

  it("refuses a conditional write of one once the view changed since its basis", async () => {
    const chart = await mount(novi());
    const basis = chart.basis;
    chart.setViewport({ yAxes: { rate: [0.01, 0.02] } });
    chart.setViewport({ yAxes: { rate: [0, 0.05] } }, { expected: basis });
    expect(chart.getViewport().yAxes?.rate).toEqual([0.01, 0.02]);
    chart.setViewport({ yAxes: { rate: [0, 0.05] } }, { expected: chart.basis });
    expect(chart.getViewport().yAxes?.rate).toEqual([0, 0.05]);
  });

  it("names a time axis of yAxes another panel draws in the view Python reads", async () => {
    const due = table({ month: ["Jan", "Feb"], due: [1.7e12, 1.8e12] });
    const chart = await mount(
      novi({
        panels: panels([{ id: "a" }, { id: "b" }]),
        yAxes: [{ name: "due", type: "time", place: { side: "right" } }],
        marks: [
          bar(months, { x: "month", y: "revenue", panel: "a" }),
          point(due, { x: "month", y: "due", axis: "due", panel: "b" }),
        ],
      }),
      host(640, 480),
    );
    chart.setViewport({ yAxes: { due: [1.75e12, 1.8e12] } });
    const state = viewportStatePayload(chart);
    expect(state.view).toMatchObject({ yAxes: { due: [1.75e12, 1.8e12] }, time: ["due"] });
    expect(viewportPayload(chart, chart.getViewport()).time).toEqual(["due"]);
  });

  it("tells Python a reading along a time axis of yAxes is of times", async () => {
    const due = table({ t: [0, 1, 2], due: [1.7e12, 1.75e12, 1.8e12] });
    const chart = await mount({
      animation: false,
      inspection: { mode: "nearest-y" },
      yAxes: [{ name: "due", type: "time", place: { side: "right" } }],
      marks: [line(due, { x: "t", y: "due", axis: "due" })],
    });
    const read = heard(chart, "hover");
    pointer(chart, "pointermove", ...within(chart, "", 0.5, 0.5));
    await frame();
    const inspection = read.at(-1)!.inspection!;
    expect(inspection).toMatchObject({ axis: "y", scale: "due" });
    expect(inspectionPayload(chart, inspection)).toMatchObject({
      axis: "y",
      time: true,
      scale: "due",
    });
  });

  it("refuses a name in one panel's view of the viewport option, changing no panel", async () => {
    const chart = await mount(
      novi({
        panels: panels([{ id: "a" }, { id: "b" }]),
        marks: ["a", "b"].map((panel) =>
          line(months, { x: "month", y: "rate", axis: "rate", panel }),
        ),
      }),
      host(640, 480),
    );
    const viewport = {
      panels: { a: { yAxes: { rate: [0.01, 0.02] } }, b: { yAxes: { typo: [0, 1] } } },
    };
    expect(() => chart.update({ viewport } as never)).toThrow(/no value axis "typo"/);
    expect(chart.getViewport({ panel: "a" }).yAxes).toEqual({ rate: null });
  });

  it("refuses a range of one a panel does not draw in the viewport option, changing no panel", async () => {
    const chart = await mount(
      novi({
        panels: panels([{ id: "a" }, { id: "b" }]),
        marks: [
          line(months, { x: "month", y: "rate", axis: "rate", panel: "a" }),
          bar(months, { x: "month", y: "revenue", panel: "b" }),
        ],
      }),
      host(640, 480),
    );
    const rate = { yAxes: { rate: [0.01, 0.02] } };
    expect(() => chart.update({ viewport: { panels: { a: rate, b: rate } } } as never)).toThrow(
      /panel "b" has no "rate" axis/,
    );
    expect(chart.getViewport({ panel: "a" }).yAxes).toEqual({ rate: null });
  });

  it("takes only the names a view's yAxes holds of its own", async () => {
    const chart = await mount(novi());
    const yAxes = Object.assign(Object.create({ ghost: [0, 1] }), { rate: [0.01, 0.02] });
    chart.update({ viewport: { yAxes } });
    expect(chart.getViewport().yAxes).toEqual({ orders: null, rate: [0.01, 0.02] });
  });

  it("keeps names that objects hold of their own, __proto__ and constructor too", async () => {
    const odd = table({ t: [0, 1, 2], a: [1, 2, 3], b: [0.1, 0.2, 0.3] });
    const chart = await mount({
      animation: false,
      yAxes: [
        { name: "__proto__", place: { side: "right" } },
        { name: "constructor", place: { side: "right" } },
      ],
      marks: [
        line(odd, { x: "t", y: "a", axis: "__proto__" }),
        line(odd, { x: "t", y: "b", axis: "constructor" }),
      ],
    });
    const read = heard(chart, "hover");
    pointer(chart, "pointermove", ...within(chart, "", 0.5, 0.5));
    await frame();
    const named = read.at(-1)!.pointer!.values.yAxes!;
    expect(Object.keys(named)).toEqual(["__proto__", "constructor"]);
    chart.setViewport({ yAxes: { constructor: [0.1, 0.2] as const } });
    expect(Object.entries(chart.getViewport().yAxes!)).toEqual([
      ["__proto__", null],
      ["constructor", [0.1, 0.2]],
    ]);
    expect(Object.keys(viewportStatePayload(chart).view!.yAxes!)).toEqual([
      "__proto__",
      "constructor",
    ]);
  });

  it.each(["__proto__", "constructor"])(
    "names a time axis called %s that a panel of its own draws in the view Python reads",
    async (name) => {
      const due = table({ t: [0, 1, 2], due: [1.7e12, 1.75e12, 1.8e12], v: [1, 2, 3] });
      const chart = await mount(
        {
          animation: false,
          panels: panels([{ id: "a" }, { id: "b" }]),
          yAxes: [{ name, type: "time", scope: "panel", place: { side: "right" } }],
          marks: [
            line(due, { x: "t", y: "due", axis: name, panel: "a" }),
            line(due, { x: "t", y: "v", panel: "b" }),
          ],
        },
        host(640, 480),
      );
      expect(viewportPayload(chart, chart.getViewport()).time).toContain(name);
    },
  );

  it("draws one in a static export as a domain would", () => {
    const options = { ...novi(), width: 400, height: 200 };
    const [orders, rate] = options.yAxes!;
    expect(
      renderToSVG({ ...options, viewport: { yAxes: { rate: [0, 0.1] } } }, { idPrefix: "c" }),
    ).toBe(
      renderToSVG(
        { ...options, yAxes: [orders!, { ...rate!, domain: [0, 0.1] }] },
        { idPrefix: "c" },
      ),
    );
  });
});
