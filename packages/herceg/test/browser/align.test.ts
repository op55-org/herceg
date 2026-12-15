// Alignment groups between mounted charts: charts naming a group line up
// their plots in their frames, across pans, members joining and leaving,
// engine copies, and charts off screen. The model's side: test/layout/align.test.ts.

import { afterEach, describe, expect, it } from "vitest";
import { commands } from "vitest/browser";
import "./helpers.ts";
import { table } from "../../src/data/table.ts";
import { measurer } from "../../src/dom/measurers.ts";
import type { Chart, ChartOptions } from "../../src/index.ts";
import { createChart, line } from "../../src/index.ts";
import { type AlignGroup, alignGroup } from "../../src/layout.ts";
import { renderToSVG } from "../../src/render/static.ts";

const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
const added: Element[] = [];
const charts: Chart[] = [];

afterEach(() => {
  for (const chart of charts.splice(0)) chart.destroy();
  for (const element of added.splice(0)) element.remove();
});

function host(width = 600, height = 200): HTMLDivElement {
  const element = document.createElement("div");
  element.style.cssText = `width:${width}px;height:${height}px`;
  document.body.append(element);
  added.push(element);
  return element;
}

let named = 0;
const fresh = () => alignGroup(`browser-${++named}`);

// Rows far to the left, which pans show: each end label written in full is wider.
const rows = [-1e19, -1e17, -1e15, -1e13, -1e11, -1e9, ...Array.from({ length: 50 }, (_, i) => i)];
const columns = {
  t: rows,
  gate: rows.map((i) => 40 + 30 * Math.sin(i / 5)),
  hall: rows.map((i) => 400 + 300 * Math.cos(i / 7)),
};
const metrics = table(columns);
const full = { format: { number: ",.0f" } } as const;
/** A1's charts: the upper names its series outside the plot, the lower does not. */
const upper = (align: AlignGroup): ChartOptions => ({
  align,
  x: full,
  viewport: { x: [0, 49] },
  marks: [
    line(metrics, {
      x: "t",
      y: ["gate", "hall"],
      labels: { at: "last", place: { outside: true, room: 64 } },
    }),
  ],
});
const lower = (align: AlignGroup): ChartOptions => ({
  align,
  x: full,
  viewport: { x: [0, 49] },
  marks: [line(metrics, { x: "t", y: "gate" })],
});

function mount(options: ChartOptions, width?: number, height?: number): Chart {
  const chart = createChart(host(width, height), options);
  charts.push(chart);
  return chart;
}
const plotOf = (chart: Chart) => chart.getPanels()[0]!.plot;
/** Left and right margins of a chart's plot, as drawn: none while a change waits for its frame. */
const edges = (chart: Chart) => {
  const plot = chart.getPanels()[0]?.plot;
  return plot ? [plot.x, 600 - plot.x - plot.width] : [Number.NaN, Number.NaN];
};
/** Renders each chart draws until `done`, at most `limit` frames: how many frames passed. */
async function framesUntil(done: () => boolean, limit = 6): Promise<number> {
  for (let frames = 0; frames <= limit; frames++) {
    if (done()) return frames;
    await frame();
  }
  return Number.POSITIVE_INFINITY;
}
const linedUp = (column: readonly Chart[]) =>
  column.every((chart) => Number.isFinite(edges(chart)[0])) &&
  new Set(column.map((chart) => edges(chart).join())).size === 1;

describe("alignment groups", () => {
  it("line up A1's pair on mount and after each pan that widens an end label", async () => {
    const ops = fresh();
    const pair = [mount(upper(ops)), mount(lower(ops))];
    // The upper waits for its labels' code; then it draws, and the lower again.
    await Promise.all(pair.map((chart) => chart.ready));
    expect(await framesUntil(() => linedUp(pair))).toBeLessThanOrEqual(2);
    const first = edges(pair[0]!)[0]!;
    let last = first;
    for (const end of [1e9, 1e11, 1e13, 1e15, 1e17, 1e19]) {
      pair[1]!.setViewport({ x: [-end, 0] });
      const widened = () => linedUp(pair) && edges(pair[1]!)[0]! > last;
      expect(await framesUntil(widened)).toBeLessThanOrEqual(2);
      last = edges(pair[1]!)[0]!;
    }
    // Six widening pans, each lined up.
    expect(edges(pair[0]!)[0]!).toBeGreaterThan(first + 30);
  });

  it("line up a column of ten after each of six widening pans, and draw nothing more while steady", async () => {
    const ops = fresh();
    // Short enough that all ten stay in view.
    const column = Array.from({ length: 10 }, (_, k) =>
      mount(k % 2 ? upper(ops) : lower(ops), 600, 70),
    );
    await Promise.all(column.map((chart) => chart.ready));
    expect(await framesUntil(() => linedUp(column))).toBeLessThanOrEqual(2);
    let last = edges(column[0]!)[0]!;
    for (const end of [1e9, 1e11, 1e13, 1e15, 1e17, 1e19]) {
      column[3]!.setViewport({ x: [-end, 0] });
      const widened = () => linedUp(column) && edges(column[0]!)[0]! > last;
      expect(await framesUntil(widened)).toBeLessThanOrEqual(2);
      last = edges(column[0]!)[0]!;
    }
    // A pan that widens nothing redraws no other member.
    await frame();
    let renders = 0;
    for (const chart of column.slice(1)) chart.on("render", () => renders++);
    column[0]!.setViewport({ x: [1, 48] });
    await frame();
    await frame();
    expect(renders).toBe(0);
  });

  it("let floors shrink when a member leaves", async () => {
    const ops = fresh();
    const [wide, plain] = [mount(upper(ops)), mount(lower(ops))];
    await framesUntil(() => linedUp([wide, plain]));
    const aligned = plotOf(plain).width;
    wide.destroy();
    expect(await framesUntil(() => plotOf(plain).width > aligned + 20)).toBeLessThanOrEqual(2);
  });

  it("restore a captioned chart's right axis when a wider left margin goes away", async () => {
    const align = alignGroup(`left-${++named}`, { sides: ["left"] });
    const data = table({ x: [1, 2, 3], a: [1, 2, 3], b: [10, 20, 30] });
    const options: ChartOptions = {
      align,
      renderer: "svg",
      legend: false,
      omissionCaption: true,
      y: { room: 34 },
      yRight: { room: 42 },
      marks: [line(data, { x: "x", y: "a" }), line(data, { x: "x", y: "b", axis: "right" })],
    };
    const wide = mount({ ...options, y: { room: 132 } });
    await wide.ready;
    const chart = mount(options, 220, 200);
    await chart.ready;
    const description = () =>
      document.getElementById(chart.root.getAttribute("aria-describedby")!)?.textContent;
    const caption = () =>
      [...chart.root.querySelectorAll("svg text")].map((t) => t.textContent).join(" ");
    const message = 'Value axis "right" omitted for width.';
    expect(chart.getOmissions()?.omittedAxes).toEqual(["right"]);
    expect(description()).toContain(message);
    expect(caption()).toContain(message);
    expect(renderToSVG(chart, { report: true }).reports[0]!.omittedAxes).toEqual(["right"]);

    wide.destroy();
    await expect.poll(() => chart.getOmissions()?.omittedAxes).toBeUndefined();
    await expect.poll(description, { timeout: 3000 }).not.toContain(message);
    expect(caption()).not.toContain(message);
    const alone = renderToSVG(
      { ...options, width: 220, height: 200 },
      { measureText: measurer(document) },
    );
    const svg = (text: string) => text.replace(/herceg-(svg-)?\d+-(export-)?/g, "");
    expect(svg(chart.toSVG())).toBe(svg(alone));
  });

  it("let a member join a group, and leave it, by its options", async () => {
    const ops = fresh();
    const wide = mount(upper(ops));
    const plain = mount(lower(fresh()));
    await frame();
    expect(linedUp([wide, plain])).toBe(false);
    plain.update(lower(ops));
    expect(await framesUntil(() => linedUp([wide, plain]))).toBeLessThanOrEqual(2);
    plain.update({ ...lower(ops), align: undefined });
    expect(await framesUntil(() => !linedUp([wide, plain]))).toBeLessThanOrEqual(2);
  });

  it("line up a member scrolled away once it is shown", async () => {
    const ops = fresh();
    const shown = mount(lower(ops));
    const away = mount(upper(ops));
    await Promise.all([shown.ready, away.ready]);
    await framesUntil(() => linedUp([shown, away]));
    const spacer = document.createElement("div");
    spacer.style.height = "4000px";
    added.at(-1)!.before(spacer);
    added.push(spacer);
    // Until the page's observer says it left the viewport.
    let renders = 0;
    away.on("render", () => renders++);
    await new Promise((resolve) => setTimeout(resolve, 200));
    await frame();
    shown.setViewport({ x: [-1e15, 0] });
    expect(await framesUntil(() => edges(shown)[0]! > edges(away)[0]!)).toBeLessThanOrEqual(2);
    await frame();
    await frame();
    // Out of view, it drew nothing, so it is not lined up yet.
    expect(renders).toBe(0);
    expect(linedUp([shown, away])).toBe(false);
    spacer.remove();
    expect(await framesUntil(() => linedUp([shown, away]), 10)).toBeLessThan(10);
  });

  it("report floors leaving a plot under 10 pixels once, keeping the chart's own margins", async () => {
    const ops = fresh();
    mount({
      ...upper(ops),
      marks: [
        line(metrics, {
          x: "t",
          y: "hall",
          labels: { at: "last", place: { outside: true, room: 220 } },
        }),
      ],
    });
    const errors: string[] = [];
    const narrow = mount(
      { ...lower(ops), onError: (error) => errors.push(`${error.code} ${error.message}`) },
      260,
    );
    await frame();
    await frame();
    narrow.setViewport({ x: [2, 40] });
    await frame();
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatch(
      /^layout-failed align: the group "browser-\d+" asks for \d+ px of margins, which leaves this chart's plot \d+ px wide; it keeps its own margins until the group changes; widen the chart, or take it out of the group$/,
    );
    expect(plotOf(narrow).width).toBeGreaterThan(150);
  });

  it("line up charts that two copies of the engine made", async () => {
    type Herceg = typeof import("../../src/index.ts");
    type Layout = typeof import("../../src/layout.ts");
    const load = async (entry: "index" | "layout") => {
      const code = await commands.bundleHerceg("esm", entry);
      return import(
        /* @vite-ignore */ URL.createObjectURL(new Blob([code], { type: "text/javascript" }))
      );
    };
    const [a, b] = (await Promise.all([load("index"), load("index")])) as [Herceg, Herceg];
    const [la, lb] = (await Promise.all([load("layout"), load("layout")])) as [Layout, Layout];
    expect(a.createChart).not.toBe(b.createChart);
    expect(la.alignGroup).not.toBe(lb.alignGroup);
    const name = `copies-${++named}`;
    const data = (h: Herceg) => h.table(columns);
    const first = a.createChart(host(), {
      ...upper(la.alignGroup(name) as unknown as AlignGroup),
      marks: [
        a.line(data(a), {
          x: "t",
          y: ["gate", "hall"],
          labels: { at: "last", place: { outside: true, room: 64 } },
        }),
      ],
    });
    const second = b.createChart(host(), {
      ...lower(lb.alignGroup(name) as unknown as AlignGroup),
      marks: [b.line(data(b), { x: "t", y: "gate" })],
    });
    charts.push(first as unknown as Chart, second as unknown as Chart);
    const pair = [first, second] as unknown as Chart[];
    expect(await framesUntil(() => linedUp(pair))).toBeLessThanOrEqual(2);
    second.setViewport({ x: [-1e15, 0] });
    expect(await framesUntil(() => linedUp(pair) && edges(pair[0]!)[0]! > 60)).toBeLessThanOrEqual(
      2,
    );
  });
});
