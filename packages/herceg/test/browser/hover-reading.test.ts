// The hover event and the tooltip: one reading of what the pointer or the
// keyboard is on, which the event reports before the frame draws it in the
// tooltip, once for each change, for every kind of chart and placement.
import "./interactive.ts";
import { describe, expect, it } from "vitest";
import { table } from "../../src/data/table.ts";
import type { Chart, ChartOptions } from "../../src/dom/chart.ts";
import type { InputEvent } from "../../src/dom/events.ts";
import { headingOf, runsText } from "../../src/dom/tooltip.ts";
import { bar } from "../../src/marks/bar.ts";
import { line } from "../../src/marks/line.ts";
import { pie } from "../../src/marks/pie.ts";
import { point } from "../../src/marks/point.ts";
import { rule } from "../../src/marks/rule.ts";
import type { Inspection } from "../../src/model/model.ts";
import { frame, key, mount, placements, pointer, within } from "./interaction/helpers.ts";

/** The chart's own tooltip box while shown (pinned or not): its rows' text, heading first. */
function shown(chart: Chart): string[] | undefined {
  const box = [...chart.root.children].find(
    (element): element is HTMLDivElement =>
      element instanceof HTMLDivElement && element.style.padding === "8px 10px",
  );
  if (box?.style.display !== "block") return undefined;
  return [...box.children]
    .filter((row) => !(row as HTMLElement).hidden)
    .map((row) => row.textContent!);
}

/** The rows the built-in tooltip writes for `inspection`. */
function rowsOf(inspection: Inspection): string[] {
  const heading = runsText(headingOf(inspection, true));
  return [...(heading ? [heading] : []), ...inspection.points.map((p) => `${p.label}${p.text}`)];
}

/** Hovers as they come, each with what the tooltip showed when it came. */
function hovers(chart: Chart) {
  const heard: { event: InputEvent; before: string[] | undefined }[] = [];
  chart.on("hover", (event) => heard.push({ event, before: shown(chart) }));
  return heard;
}

/**
 * Moves the pointer to `at`, then to `next`, then to `next` again, each in
 * a frame of its own: each move reports one hover before the frame draws
 * its reading in the tooltip, the tooltip then shows the same reading as
 * the chart's `inspect` there, and the move that goes nowhere reports none.
 */
async function expectAgreement(chart: Chart, at: [number, number], next: [number, number]) {
  const heard = hovers(chart);
  pointer(chart, "pointermove", ...at);
  await frame();
  expect(heard).toHaveLength(1);
  const first = heard[0]!.event;
  expect(first.cause).toBe("pointer");
  expect(first.inspection).toEqual(chart.inspect(...at));
  expect(first.inspection?.points.length).toBeGreaterThan(0);
  // Reported before the frame drew the tooltip, which then shows that reading.
  expect(heard[0]!.before).toBeUndefined();
  expect(shown(chart)).toEqual(rowsOf(first.inspection!));
  pointer(chart, "pointermove", ...next);
  await frame();
  expect(heard).toHaveLength(2);
  const second = heard[1]!.event;
  expect(second.inspection).toEqual(chart.inspect(...next));
  expect(second.inspection).not.toEqual(first.inspection);
  expect(heard[1]!.before).toEqual(rowsOf(first.inspection!));
  expect(shown(chart)).toEqual(rowsOf(second.inspection!));
  pointer(chart, "pointermove", ...next);
  await frame();
  expect(heard).toHaveLength(2);
  return heard.map(({ event }) => event);
}

const series = () =>
  table({
    t: [0, 1, 2, 3, 4, 5],
    a: [1, 3, 2, 5, 4, 6],
    b: [2, 1, 4, 3, 5, 2],
  });

/** The pixel of data (x, y) on the chart's scales. */
const at = (chart: Chart, x: number, y: number): [number, number] => [
  chart.toPixel(x, { axis: "x" })!,
  chart.toPixel(y, { axis: "y" })!,
];

describe("the hover event and the tooltip", () => {
  it("read the same along x on lines", async () => {
    const chart = await mount({ marks: [line(series(), { x: "t", y: ["a", "b"] })] });
    const [first, second] = await expectAgreement(chart, at(chart, 1, 3), at(chart, 4, 4));
    expect(first!.inspection?.points.map(({ label }) => label)).toEqual(["a", "b"]);
    // The line under the pointer, one of those the tooltip reads.
    const keys = second!.inspection?.points.map(({ key }) => key);
    expect(second!.target?.kind).toBe("item");
    expect(keys).toContain((second!.target as { series?: string }).series);
  });

  it("read the same in the nearest-point mode", async () => {
    const chart = await mount({
      marks: [line(series(), { x: "t", y: ["a", "b"] })],
      inspection: { mode: "nearest" },
    });
    const [first] = await expectAgreement(chart, at(chart, 2, 4), at(chart, 3, 5));
    expect(first!.inspection?.points.map(({ label }) => label)).toEqual(["b"]);
  });

  it("read the same on points", async () => {
    const dots = table({ x: [1, 2, 3, 4], y: [4, 1, 3, 2] });
    const chart = await mount({
      marks: [point(dots, { x: "x", y: "y", radius: 6 })],
      x: { domain: [0, 5] },
      y: { domain: [0, 5] },
    });
    const [first, second] = await expectAgreement(chart, at(chart, 1, 4), at(chart, 3, 3));
    expect(first!.target).toMatchObject({ kind: "item", row: 0 });
    expect(second!.target).toMatchObject({ kind: "item", row: 2 });
  });

  it("read the same on bars", async () => {
    const sales = table({ region: ["north", "south", "east"], total: [4, 7, 5] });
    const chart = await mount({ marks: [bar(sales, { x: "region", y: "total" })] });
    const { plot } = chart.getPanels()[0]!;
    const y = plot.y + plot.height - 10;
    const [first] = await expectAgreement(
      chart,
      [plot.x + plot.width / 6, y],
      [plot.x + (plot.width * 5) / 6, y],
    );
    expect(first!.target).toMatchObject({ kind: "item", row: 0 });
  });

  it("read the same on a layout mark's items", async () => {
    const shares = table({ part: ["a", "b"], share: [1, 1] });
    const chart = await mount({ marks: [pie(shares, { category: "part", value: "share" })] });
    const [x, y] = within(chart, "");
    const [first, second] = await expectAgreement(chart, [x + 40, y], [x - 40, y]);
    expect(first!.inspection?.axis).toBe("item");
    expect(first!.target?.kind).toBe("item");
    expect(second!.inspection?.points[0]?.label).not.toBe(first!.inspection?.points[0]?.label);
  });

  for (const placement of placements().filter(({ name }) => name !== "chart" && name !== "insets"))
    it(`read the same in ${placement.name}' panels`, async () => {
      const chart = await mount(placement.options());
      const key = placement.target;
      const [first] = await expectAgreement(
        chart,
        within(chart, key, 0.25),
        within(chart, key, 0.75),
      );
      expect(first!.pointer?.panel).toBe(key);
    });

  it("leave a hidden series out alike", async () => {
    const chart = await mount({ marks: [line(series(), { x: "t", y: ["a", "b"] })] });
    const b = chart.inspect(...at(chart, 1, 3))!.points.find(({ label }) => label === "b")!;
    chart.setHiddenKeys([b.key]);
    await frame();
    const [first] = await expectAgreement(chart, at(chart, 1, 3), at(chart, 4, 4));
    expect(first!.inspection?.points.map(({ label }) => label)).toEqual(["a"]);
  });

  it("read the same where the keyboard's cursor moves", async () => {
    const chart = await mount({ marks: [line(series(), { x: "t", y: ["a", "b"] })] });
    const heard = hovers(chart);
    chart.root.focus();
    key(chart, "ArrowRight");
    await frame();
    key(chart, "ArrowRight");
    await frame();
    expect(heard.map(({ event }) => event.cause)).toEqual(["keyboard", "keyboard"]);
    const [first, second] = heard.map(({ event }) => event.inspection!);
    expect(second).not.toEqual(first);
    // Reported as the frame draws, before the tooltip shows it.
    expect(heard[1]!.before).toEqual(rowsOf(first!));
    expect(shown(chart)).toEqual(rowsOf(second!));
  });

  it("go apart only where a tooltip is pinned: the hover reads where the pointer is", async () => {
    const chart = await mount({
      marks: [line(series(), { x: "t", y: ["a", "b"] })],
      tooltip: { pin: "click" },
    });
    const pinned = at(chart, 1, 3);
    pointer(chart, "pointermove", ...pinned);
    pointer(chart, "pointerdown", ...pinned);
    pointer(chart, "pointerup", ...pinned);
    const rect = chart.root.getBoundingClientRect();
    chart.root.dispatchEvent(
      new MouseEvent("click", {
        bubbles: true,
        clientX: rect.left + pinned[0],
        clientY: rect.top + pinned[1],
      }),
    );
    await frame();
    await frame();
    const reading = chart.inspect(...pinned)!;
    expect(shown(chart)).toEqual(rowsOf(reading));
    const heard = hovers(chart);
    const elsewhere = at(chart, 4, 4);
    pointer(chart, "pointermove", ...elsewhere);
    await frame();
    expect(heard.map(({ event }) => event.inspection)).toEqual([chart.inspect(...elsewhere)]);
    expect(shown(chart)).toEqual(rowsOf(reading));
  });
});

describe("a hover under a resting pointer", () => {
  /**
   * A line of fixed domains with a rule below it, the pointer at rest over
   * t = 1 above the line: on the plot alone, whatever its value there.
   */
  async function resting(extra: Partial<ChartOptions> = {}) {
    const data = series();
    const options = (stroke: string): ChartOptions => ({
      marks: [line(data, { x: "t", y: "a" }), rule({ y: 0.5, stroke })],
      x: { domain: [0, 5] },
      y: { domain: [0, 7] },
      ...extra,
    });
    const chart = await mount(options("gray"));
    const heard = hovers(chart);
    pointer(chart, "pointermove", ...at(chart, 1, 6.5));
    await frame();
    return { chart, data, heard, options };
  }

  it("is reported again where the data it reads changes, not where data elsewhere does", async () => {
    const { chart, data, heard } = await resting();
    expect(heard).toHaveLength(1);
    // A value far from the pointer: what it reads there is the same.
    data.set("a", 5, 5);
    await frame();
    await frame();
    expect(heard).toHaveLength(1);
    data.set("a", 1, 4);
    await frame();
    await frame();
    expect(heard).toHaveLength(2);
    // The same place and target, another reading.
    expect(heard.map(({ event }) => event.target?.kind)).toEqual(["plot", "plot"]);
    expect(heard[1]!.event.pointer).toEqual(heard[0]!.event.pointer);
    expect(heard[1]!.event.inspection?.points[0]?.value).toBe(4);
    expect(shown(chart)).toEqual(rowsOf(heard[1]!.event.inspection!));
  });

  it("is not reported again for options that change nothing it reads", async () => {
    const { chart, heard, options } = await resting();
    chart.update(options("red"));
    await frame();
    await frame();
    expect(heard).toHaveLength(1);
  });
});

describe("charts with hover listeners", () => {
  it("each name their own items, picked in turn", async () => {
    const dots = (y: number[]) => table({ x: [1, 2, 3], y });
    const options = (y: number[], id: string): ChartOptions => ({
      marks: [point(dots(y), { x: "x", y: "y", radius: 6, id })],
      x: { domain: [0, 4] },
      y: { domain: [0, 4] },
    });
    const [one, two] = [
      await mount(options([1, 2, 3], "one")),
      await mount(options([3, 2, 1], "two")),
    ];
    const [heardOne, heardTwo] = [hovers(one), hovers(two)];
    for (const [chart, x, y] of [
      [one, 1, 1],
      [two, 1, 3],
      [one, 3, 3],
      [two, 3, 1],
    ] as const) {
      pointer(chart, "pointermove", ...at(chart, x, y));
      await frame();
    }
    const targets = (heard: ReturnType<typeof hovers>) =>
      heard.map(
        ({ event }) =>
          event.target && "row" in event.target && [event.target.markId, event.target.row],
      );
    expect(targets(heardOne)).toEqual([
      ["one", 0],
      ["one", 2],
    ]);
    expect(targets(heardTwo)).toEqual([
      ["two", 0],
      ["two", 2],
    ]);
  });
});
