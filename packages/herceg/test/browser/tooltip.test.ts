// The built-in tooltip's content: fields of the row it is at, and content
// of the application's own (`renderTooltip`) in its box.
import "./interactive.ts";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { time } from "../../src/data/column.ts";
import { table } from "../../src/data/table.ts";
import { type Chart, type ChartOptions, createChart } from "../../src/dom/chart.ts";
import { line } from "../../src/marks/line.ts";
import { dateTimes } from "./helpers.ts";
import { boxOf, hover, press, rowsOf } from "./tooltips.ts";

let host: HTMLDivElement;
const charts: Chart[] = [];

beforeEach(() => {
  host = document.createElement("div");
  host.style.cssText = "width:600px;height:300px";
  document.body.append(host);
});

afterEach(() => {
  for (const chart of charts.splice(0)) chart.destroy();
  host.remove();
});

/** A chart that has loaded what reads tooltip fields and draws content of its own. */
async function mount(options: ChartOptions): Promise<Chart> {
  const chart = createChart(host, { locale: "en-US", ...options });
  charts.push(chart);
  await chart.loading;
  return chart;
}

const requests = () =>
  table({ t: [0, 1, 2], p99: [210, 304, 250], requests: [9_800, 12_480, 11_020] });

describe("the tooltip", () => {
  it("shows the fields of the row under its point's value, as the keyboard reads them", async () => {
    const chart = await mount({
      marks: [
        line(requests(), {
          x: "t",
          y: "p99",
          tooltip: { fields: [{ field: "requests", label: "Requests" }] },
        }),
      ],
      y: { tooltipFormat: { style: "unit", unit: "millisecond" } },
    });
    hover(chart, 1);
    expect(rowsOf(chart)).toEqual(["1", "p99304 ms", "Requests12,480"]);
    // A field's row has no swatch of its own: it is part of the point above.
    const [, point, field] = boxOf(chart)!.children as unknown as HTMLElement[];
    const swatch = (row: HTMLElement) => (row.firstChild as HTMLElement).style.background;
    expect(swatch(point!)).not.toBe("none");
    expect(swatch(field!)).toBe("none");
    press(chart, "ArrowRight");
    expect(chart.root.querySelector("[aria-live]")!.textContent).toBe(
      "p99: 210 ms at 0, Requests: 9,800",
    );
  });

  it("writes values as Herceg does, not as the axes shorten their ticks", async () => {
    const start = Date.UTC(2026, 0, 19);
    const hour = 3_600_000;
    const chart = await mount({
      timeZone: "UTC",
      marks: [
        line(
          table({ t: time([start, start + hour, start + 2 * hour]), v: [210, 48_210.4567, 12] }),
          {
            x: "t",
            y: "v",
          },
        ),
      ],
      x: { format: { time: "%b" } },
      y: { format: { notation: "compact" } },
    });
    hover(chart, start + hour);
    expect(rowsOf(chart).map(dateTimes)).toEqual(["Jan 19, 2026, 01:00:00", "v48,210.46"]);
    expect(chart.formatValue(48_210.4567, { axis: "y" })).toBe("48,210.46");
    press(chart, "ArrowRight");
    press(chart, "ArrowRight");
    expect(dateTimes(chart.root.querySelector("[aria-live]")!.textContent!)).toBe(
      "48,210.46 at Jan 19, 2026, 01:00:00",
    );
  });

  it("shows a field's display color beside its value, its label still the field's", async () => {
    const chart = await mount({
      fields: { requests: { thresholds: { steps: [{ value: 12_000, color: "#c62828" }] } } },
      marks: [line(requests(), { x: "t", y: "p99", tooltip: { fields: ["requests"] } })],
    });
    hover(chart, 1);
    const [header, , field] = boxOf(chart)!.children as unknown as HTMLElement[];
    const [swatch, label] = [...field!.children] as HTMLElement[];
    expect(swatch!.style.background).toBe("rgb(198, 40, 40)");
    // Muted, as the header: the swatch is the value's, not a series'.
    expect(label!.style.color).toBe(header!.style.color);
    hover(chart, 0);
    // A value without a display color has no swatch.
    expect(
      ((boxOf(chart)!.children[2] as HTMLElement).firstChild as HTMLElement).style.background,
    ).toBe("none");
  });

  it("starts its rows' text at their start in a page that centers text", async () => {
    // As app templates do (Vite's React and Vue templates center their root).
    host.style.textAlign = "center";
    const chart = await mount({
      marks: [line(requests(), { x: "t", y: ["p99", "requests"] })],
    });
    hover(chart, 1);
    const [, point] = boxOf(chart)!.children as unknown as HTMLElement[];
    const label = point!.children[1] as HTMLElement;
    const range = document.createRange();
    range.selectNodeContents(label);
    expect(range.getBoundingClientRect().left).toBeCloseTo(label.getBoundingClientRect().left, 0);
  });

  it("shows content of the application's own in its box, as text or a node", async () => {
    const chart = await mount({
      marks: [line(requests(), { x: "t", y: "p99" })],
      renderTooltip: (inspection) => `<b>${inspection.points[0]!.text}</b>`,
    });
    hover(chart, 1);
    // Text is never parsed as markup.
    expect(boxOf(chart)!.textContent).toBe("<b>304</b>");
    expect(boxOf(chart)!.querySelector("b")).toBeNull();
    hover(chart, 2);
    expect(boxOf(chart)!.textContent).toBe("<b>250</b>");
    // The crosshair stays, and the keyboard reads its point.
    expect(chart.root.querySelector("svg line")!.getAttribute("visibility")).toBe("visible");
    press(chart, "ArrowRight");
    expect(chart.root.querySelector("[aria-live]")!.textContent).toBe("p99: 210 at 0");

    const node = document.createElement("strong");
    node.textContent = "own";
    chart.update({ renderTooltip: (inspection) => (inspection.value === 2 ? node : null) });
    hover(chart, 2);
    expect(boxOf(chart)!.firstElementChild).toBe(node);
    // Null shows the built-in content.
    hover(chart, 0);
    expect(rowsOf(chart)).toEqual(["0", "p99210"]);
    chart.update({ renderTooltip: undefined });
    hover(chart, 2);
    expect(rowsOf(chart)).toEqual(["2", "p99250"]);
  });

  it("empties its hidden box once the options or data its content was made for are replaced", async () => {
    const chart = await mount({
      marks: [line(requests(), { x: "t", y: "p99" })],
      renderTooltip: () => document.createElement("button"),
    });
    const leave = () => {
      chart.root.dispatchEvent(new PointerEvent("pointerleave"));
      chart.render();
    };
    const button = () => chart.root.querySelector("[aria-hidden] > button");
    hover(chart, 1);
    const shown = button();
    expect(shown).not.toBeNull();
    leave();
    expect(boxOf(chart)).toBeUndefined();
    // Back where it was, nothing replaced since: the same content, not asked for again.
    hover(chart, 1);
    expect(button()).toBe(shown);
    leave();
    // Hidden before the update.
    chart.update({ marks: [line(requests(), { x: "t", y: "p99" })] });
    chart.render();
    expect(button()).toBeNull();
    hover(chart, 1);
    expect(button()).not.toBeNull();
    // Hidden by the update, which also takes the renderer away.
    chart.update({ tooltip: false, renderTooltip: undefined });
    chart.render();
    expect(button()).toBeNull();
  });

  it("asks for content again when the data it was inspected on changes, the inspection alike", async () => {
    const data = table({ t: [0, 1, 2], p99: [210, 304, 250], host: ["a", "b", "c"] });
    const chart = await mount({
      marks: [line(data, { x: "t", y: "p99" })],
      renderTooltip: (inspection) => `on ${data.value("host", inspection.points[0]!.row!)}`,
    });
    hover(chart, 1);
    expect(boxOf(chart)!.textContent).toBe("on b");
    // The same times and values, of other hosts: the inspection reads as before.
    data.reset({ t: [0, 1, 2], p99: [210, 304, 250], host: ["x", "y", "z"] });
    chart.render();
    expect(boxOf(chart)!.textContent).toBe("on y");
  });

  it("never asks for content of an inspection whose data a hover listener changed", async () => {
    const data = table({ t: [0, 1, 2], p99: [210, 304, 250], host: ["a", "b", "c"] });
    const chart = await mount({
      marks: [line(data, { x: "t", y: "p99" })],
      renderTooltip: (inspection) => `on ${data.value("host", inspection.points[0]!.row!)}`,
    });
    // Row 2 is gone before the tooltip would show it, and the chart drew that.
    const stop = chart.on("hover", () => {
      stop();
      data.reset({ t: [0], p99: [210], host: ["a"] });
      chart.render();
    });
    hover(chart, 2);
    chart.render();
    expect(boxOf(chart)!.textContent).toBe("on a");
  });

  it("places content of its own as the built-in content, inside the chart", async () => {
    const chart = await mount({
      marks: [line(requests(), { x: "t", y: "p99" })],
      renderTooltip: () => "a long piece of content of the application's own",
    });
    hover(chart, 2);
    const tip = boxOf(chart)!.getBoundingClientRect();
    const root = chart.root.getBoundingClientRect();
    expect(tip.width).toBeGreaterThan(100);
    expect(tip.right).toBeLessThanOrEqual(root.right);
    expect(tip.left).toBeGreaterThanOrEqual(root.left);
  });
});
