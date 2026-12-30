// What mounted charts leave out: `getOmissions()` reads the revision drawn,
// drawing pending changes first; counts after appends, replacements, and
// rolling windows equal a fresh chart's of the same rows; the caption is
// drawn under the plot by both renderers and read once; exports of a
// mounted chart report what it draws.
import "./interactive.ts";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { category, time } from "../../src/data/column.ts";
import { table } from "../../src/data/table.ts";
import { type ChartOptions, createChart } from "../../src/dom/chart.ts";
import type { Chart } from "../../src/dom/handle.ts";
import { renderToImage } from "../../src/image.ts";
import { bar } from "../../src/marks/bar.ts";
import { heatmap } from "../../src/marks/heatmap.ts";
import { heatmapUpdates } from "../../src/marks/heatmap-updates.ts";
import { line } from "../../src/marks/line.ts";
import { facet } from "../../src/model/facet.ts";
import { renderToSVG } from "../../src/render/static.ts";
import type { ChartError } from "../../src/spec/errors.ts";
import { checkOmissionParity } from "../helpers/omission-parity.ts";
import { accessibilityTree, passSecond } from "./helpers.ts";

checkOmissionParity();

const charts: Chart[] = [];
const mount = (options: ChartOptions) => {
  const element = document.createElement("div");
  element.style.cssText = "width:480px;height:300px";
  document.body.append(element);
  const chart = createChart(element, { animation: false, locale: "en-US", ...options });
  charts.push(chart);
  return chart;
};
afterEach(() => {
  for (const chart of charts.splice(0)) {
    const element = chart.root.parentElement;
    chart.destroy();
    element?.remove();
  }
});

const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
const described = (chart: Chart) =>
  document.getElementById(chart.root.getAttribute("aria-describedby")!)?.textContent ?? "";
/** The text the chart's SVG layer draws: the caption is guide text. */
const drawnTexts = (chart: Chart) =>
  [...chart.root.querySelectorAll("svg text")].map((text) => text.textContent);

// Patching loads on a heatmap's first change; loaded first, charts patch from theirs.
beforeAll(async () => {
  heatmapUpdates(true);
  while (!heatmapUpdates()) await frame();
});

it("says once that bars are drawn over each other, and draws on", async () => {
  const data = table({ g: category(["A", "B", "B"]), v: [1, 2, 3] });
  const errors: ChartError[] = [];
  const chart = mount({
    marks: [bar(data, { x: "g", y: "v" })],
    onError: (error) => errors.push(error),
  });
  await expect.poll(() => errors.length).toBe(1);
  expect(errors[0]).toMatchObject({ code: "overlapping-rows", path: "marks[0]", fatal: false });
  expect(errors[0]!.message).toMatch(/^marks\[0\]: bar x: 1 bar.*"B".*by: \["g"\].*mean\("v"\)/);
  expect(described(chart)).toContain("Drawn over others at one place: 1 row.");
  await chart.ready;
  // A chart of its own later says it by the time this one, whose rows grew, would again.
  data.append({ g: ["B"], v: [4] });
  await expect.poll(() => described(chart), { timeout: 3000 }).toContain("2 rows");
  const told: ChartError[] = [];
  mount({ marks: [bar(data, { x: "g", y: "v" })], onError: (error) => told.push(error) });
  // The rows it tells of may be gone before the code that says so has loaded.
  data.dropFirst(4);
  await expect.poll(() => told.length).toBe(1);
  expect(errors).toHaveLength(1);
});

it("says once that times with and without a zone share its clock", async () => {
  const data = table({ at: time([0, 1000]), day: time(["2026-01-01", "2026-01-02"]), v: [1, 2] });
  const errors: ChartError[] = [];
  const marks = [line(data, { x: "at", y: "v" }), line(data, { x: "day", y: "v" })];
  const chart = mount({ marks, onError: (error) => errors.push(error) });
  await expect.poll(() => errors.length).toBe(1);
  expect(errors[0]).toMatchObject({ code: "invalid-option", path: "timeZone", fatal: false });
  chart.update({ title: "Both" });
  await frame();
  await passSecond();
  expect(errors).toHaveLength(1);
});

describe("getOmissions", () => {
  it("reports the revision drawn, drawing what is pending first", async () => {
    const data = table({ g: category(["A", "B"]), v: [1, 2] });
    const chart = mount({ marks: [bar(data, { x: "g", y: "v" })] });
    await frame();
    const first = chart.getOmissions()!;
    expect(first.marks).toEqual([{ mark: 0, omissions: [] }]);
    data.append({ g: [null], v: [9] });
    // No frame has drawn the row: reading the report draws it.
    const after = chart.getOmissions()!;
    expect(after.revision).toBeGreaterThan(first.revision);
    expect(after.marks).toEqual([
      { mark: 0, omissions: [{ reason: "missing-category", unit: "row", count: 1, field: "g" }] },
    ]);
    await frame();
    expect(chart.getOmissions()).toEqual(after);
  });
});

describe("counts after changes equal a fresh chart's", () => {
  type Row = [x: number, y: number, v: number];
  const cellsOf = (rows: readonly Row[], maxRows?: number) =>
    table(
      {
        x: Float64Array.from(rows, (row) => row[0]),
        y: Float64Array.from(rows, (row) => row[1]),
        v: Float64Array.from(rows, (row) => row[2]),
      },
      maxRows ? { maxRows } : {},
    );

  // A mounted chart's report and description; that patched cells count as
  // fresh ones do, over many changes, is the patching oracle's to prove
  // (test/helpers/heatmap-oracle.ts).
  it("heatmaps after appends, replacements, and a rolling window", async () => {
    const rows: Row[] = [
      [0, 0, 1],
      [0, 1, 2],
      [1, 0, 3],
      [1, 1, 4],
    ];
    const data = cellsOf(rows, 6);
    const options = { x: "x", y: "y", color: "v" } as const;
    const chart = mount({ marks: [heatmap(data, options)], legend: false });
    await frame();
    const steps: (() => void)[] = [
      // A later row replaces a cell's value.
      () => data.append({ x: [0], y: [0], v: [9] }),
      // A cell whose only row has no value.
      () => data.append({ x: [2], y: [0], v: [Number.NaN] }),
      // The window drops the first rows.
      () => data.append({ x: [2, 2], y: [1, 1], v: [7, 8] }),
      // The cell's winner loses its value; the row before it is gone.
      () => data.replace(data.length - 1, { v: [Number.NaN] }),
      () => data.replace(0, { v: [100] }),
    ];
    const mirror: Row[][] = [
      [...rows, [0, 0, 9]],
      [...rows, [0, 0, 9], [2, 0, Number.NaN]],
      ([...rows, [0, 0, 9], [2, 0, Number.NaN], [2, 1, 7], [2, 1, 8]] as Row[]).slice(-6),
    ];
    mirror.push(mirror[2]!.map((row, i): Row => (i === 5 ? [row[0], row[1], Number.NaN] : row)));
    mirror.push(mirror[3]!.map((row, i): Row => (i === 0 ? [row[0], row[1], 100] : row)));
    for (const [i, step] of steps.entries()) {
      passSecond();
      step();
      await frame();
      const fresh = mount({ marks: [heatmap(cellsOf(mirror[i]!), options)], legend: false });
      await frame();
      expect(chart.getOmissions()!.marks, `step ${i}`).toEqual(fresh.getOmissions()!.marks);
      await expect.poll(() => described(chart), { timeout: 3000 }).toBe(described(fresh));
    }
  });

  it("heatmaps split into panels, with a shared color extent", async () => {
    const make = (rows: [string | null, number, number, number][]) =>
      table({
        region: category(rows.map((row) => row[0])),
        x: rows.map((row) => row[1]),
        y: rows.map((row) => row[2]),
        v: rows.map((row) => row[3]),
      });
    const rows: [string | null, number, number, number][] = [
      ["north", 0, 0, 1],
      ["north", 0, 0, 2],
      ["south", 0, 0, 3],
    ];
    const data = make(rows);
    const options = { x: "x", y: "y", color: "v" } as const;
    const chart = mount({ marks: [heatmap(data, options)], facet: facet("region") });
    await frame();
    const added: [string | null, number, number, number][] = [
      ["south", 1, 0, 50],
      [null, 0, 0, 7],
      ["north", 0, 0, Number.NaN],
    ];
    passSecond();
    data.append({
      region: added.map((row) => row[0]),
      x: added.map((row) => row[1]),
      y: added.map((row) => row[2]),
      v: added.map((row) => row[3]),
    });
    await frame();
    const fresh = mount({
      marks: [heatmap(make([...rows, ...added]), options)],
      facet: facet("region"),
    });
    await frame();
    // A panel's rows are counted once, whichever panel draws them.
    expect(chart.getOmissions()!.marks).toEqual(fresh.getOmissions()!.marks);
    await expect.poll(() => described(chart), { timeout: 3000 }).toBe(described(fresh));
  });
});

describe("the caption", () => {
  it("says under the plot what was left out, read once, and goes when nothing is", async () => {
    const data = table({ g: category(["A", "B", null]), v: [1, 2, 9] });
    const chart = mount({
      marks: [bar(data, { x: "g", y: "v" })],
      omissionCaption: true,
    });
    // The caption is laid out by the guide code, which loads after the first frame.
    await chart.loading;
    await expect
      .poll(() => drawnTexts(chart), { timeout: 3000 })
      .toContain("Not drawn: 1 row missing g.");
    const tree = await accessibilityTree("figure", []);
    expect(tree.filter((line) => line.includes("Not drawn"))).toHaveLength(1);

    passSecond();
    data.replace(2, { g: ["C"] });
    // The report reads the rows now; the caption as the description does, within a second.
    expect(chart.getOmissions()!.marks).toEqual([{ mark: 0, omissions: [] }]);
    await expect
      .poll(() => drawnTexts(chart).some((text) => text?.startsWith("Not drawn")), {
        timeout: 3000,
      })
      .toBe(false);
  });
});

describe("exports of a mounted chart", () => {
  it("report what the chart draws, at its revision", async () => {
    const data = table({ g: category(["A", "B", null]), v: [1, 2, 9] });
    const chart = mount({ marks: [bar(data, { x: "g", y: "v" })] });
    await frame();
    data.append({ g: [null], v: [4] });
    const drawn = chart.getOmissions()!;
    expect(drawn.marks[0]!.omissions[0]!.count).toBe(2);
    const svg = renderToSVG(chart, { report: true });
    expect(svg.reports).toEqual([drawn]);
    expect(svg.output).toContain("Not drawn: 2 rows missing g.");
    const image = await renderToImage(chart, { report: true });
    expect(image.output).toBeInstanceOf(Blob);
    expect(image.reports).toEqual([drawn]);
  });

  it("leave the chart's own caption to catch up with its rows", async () => {
    const data = table({ g: category(["A", null, null]), v: [1, 2, 9] });
    const chart = mount({ marks: [bar(data, { x: "g", y: "v" })], omissionCaption: true });
    await chart.loading;
    await expect
      .poll(() => drawnTexts(chart), { timeout: 3000 })
      .toContain("Not drawn: 2 rows missing g.");
    passSecond();
    data.replace(2, { g: ["C"] });
    // An export reads the rows now; the chart's caption still follows.
    expect(renderToSVG(chart)).toContain("Not drawn: 1 row missing g.");
    await expect
      .poll(() => drawnTexts(chart), { timeout: 3000 })
      .toContain("Not drawn: 1 row missing g.");
  });
});
