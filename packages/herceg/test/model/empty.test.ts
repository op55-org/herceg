import { expect, it } from "vitest";
import { category } from "../../src/data/column.ts";
import { col } from "../../src/data/expr.ts";
import { table } from "../../src/data/table.ts";
import { area } from "../../src/marks/area.ts";
import { bar } from "../../src/marks/bar.ts";
import { boxplot } from "../../src/marks/boxplot.ts";
import { contour } from "../../src/marks/contour.ts";
import { gauge } from "../../src/marks/gauge.ts";
import { heatmap } from "../../src/marks/heatmap.ts";
import { histogram } from "../../src/marks/histogram.ts";
import { line } from "../../src/marks/line.ts";
import { pie } from "../../src/marks/pie.ts";
import { point } from "../../src/marks/point.ts";
import { rule } from "../../src/marks/rule.ts";
import { treemap } from "../../src/marks/treemap.ts";
import { facet } from "../../src/model/facet.ts";
import { renderToSVG, type StaticOptions } from "../../src/render/static.ts";

/** Rows of a position, a category, and a value. */
const rows = (...v: number[]) =>
  table({ x: v.map((_, i) => i), k: category(v.map((_, i) => "abc"[i % 3]!)), v });
const [none, blank, some] = [rows(), rows(Number.NaN, Number.NaN), rows(0, 2, 3)];
const chart = (options: Partial<StaticOptions>) =>
  renderToSVG({ width: 300, height: 200, marks: [], ...options });
const said = (options: Partial<StaticOptions>) => chart(options).includes(">No data</text>");

it("says there is no data where no mark of data holds a value, and only there", () => {
  const marks = {
    line: (t: typeof some) => line(t, { x: "x", y: "v" }),
    "line by color": (t: typeof some) => line(t, { x: "x", y: "v", color: "k" }),
    "stacked area": (t: typeof some) => area(t, { x: "x", y: "v", color: "k", stack: true }),
    bar: (t: typeof some) => bar(t, { x: "k", y: "v" }),
    boxplot: (t: typeof some) => boxplot(t, { x: "k", y: "v" }),
    histogram: (t: typeof some) => histogram(t, { x: "v" }),
    heatmap: (t: typeof some) => heatmap(t, { x: "x", y: "k", color: "v" }),
    pie: (t: typeof some) => pie(t, { category: "k", value: "v" }),
    treemap: (t: typeof some) => treemap(t, { path: ["k"], value: "v" }),
  };
  for (const [name, mark] of Object.entries(marks))
    expect([name, ...[none, blank, some].map((t) => said({ marks: [mark(t)] }))]).toEqual([
      name,
      true,
      true,
      false,
    ]);
  const empty = line(none, { x: "x", y: "v" });
  expect(said({ marks: [empty, point(some, { x: "x", y: "v" })] })).toBe(false);
  // A line that says how high the limit is does not say there are values.
  expect(said({ marks: [empty, rule({ y: 3 })] })).toBe(true);
  expect(said({ marks: [rule({ y: 3 })] })).toBe(false);
  // Facets of no rows have no panels to say it in the middle of.
  expect(said({ marks: [empty], facet: facet("k") })).toBe(true);
  // Marks may draw nothing of rows that do hold values, or something of none.
  expect(said({ marks: [contour(some, { x: "x", y: "v", color: "v" })] })).toBe(false);
  expect(said({ marks: [gauge(none, { value: "v" })] })).toBe(false);
  const shown = line(some, { x: "x", y: "v", id: "s" });
  expect(said({ marks: [shown], x: { domain: [50, 60] } })).toBe(false);
  expect(said({ marks: [shown], visibility: { hidden: ["v"] } })).toBe(false);
  const late = rows(...new Array(2000).fill(Number.NaN), 1);
  expect(said({ marks: [line(late, { x: "x", y: "v" })] })).toBe(false);
  // A value its axis cannot show is one, wherever it is.
  for (const v of [[-1], [...new Array(2000).fill(Number.NaN), -1]])
    expect(said({ marks: [line(rows(...v), { x: "x", y: "v" })], y: { type: "log" } })).toBe(false);
  // A condition no row meets, and a band whose rows lack one of its ends, leave nothing.
  expect(said({ marks: [line(some, { x: "x", y: "v", where: col("v").gt(10) })] })).toBe(true);
  const ends = table({ x: [0, 1], low: [Number.NaN, Number.NaN], high: [2, 3] });
  expect(said({ marks: [area(ends, { x: "x", y1: "low", y2: "high" })] })).toBe(true);
  expect(said({ marks: [area(ends, { y: "low", x1: "x", x2: "high" })] })).toBe(true);
});

it("says it in the application's words, in the description too, or not at all", () => {
  const marks = [line(none, { x: "x", y: "v" })];
  const svg = chart({ marks, messages: { empty: "Keine Daten" } });
  expect(svg).toContain(">Keine Daten</text>");
  expect(svg).toContain("Line chart with 1 series. Keine Daten.");
  expect(chart({ marks, messages: { empty: "" } })).toContain("v: no data.");
  const slices = [pie(none, { category: "k", value: "v" })];
  expect(chart({ marks: slices, messages: { empty: "Keine Daten" } })).toContain(
    "with nothing to show. Keine Daten.",
  );
  // Words that do not fit are left to the description.
  expect(said({ marks, width: 60 })).toBe(false);
});
