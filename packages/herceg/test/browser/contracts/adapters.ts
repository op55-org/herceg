// What charts show as an adapter renders them again with other props, over
// tables that change, or without the charts beside them: written once for
// the three adapters (packages/react, vue, and svelte, test/contracts.test.*),
// each of which gives how it renders charts from their props.

import { expect, onTestFinished, vi } from "vitest";
import { table } from "../../../src/data/table.ts";
import type { ChartListener } from "../../../src/dom/events.ts";
import type { Chart } from "../../../src/dom/handle.ts";
import { alignGroup } from "../../../src/layout/align.ts";
import { panels } from "../../../src/model/panels.ts";
import { passSecond } from "../helpers.ts";
import { press } from "./pointer.ts";

/** A <Chart>: its key among those beside it, its options as props, and its marks. */
export interface ChartView {
  key: string;
  options?: Record<string, unknown>;
  /** Listeners of its clicks and its camera, which the adapter names as it does. */
  onClick?: () => void;
  onCamera?: ChartListener<"camera">;
  /** Its mark elements, each by its name with its props. */
  marks: readonly (readonly [element: string, props: Record<string, unknown>])[];
}

/** Renders charts beside each other, in place of those rendered before, and gives them in order. */
export type RenderCharts = (views: readonly ChartView[]) => Promise<readonly Chart[]>;

const metrics = () => table({ t: [0, 1, 2, 3], a: [1, 2, 3, 4], b: [4, 3, 2, 1] });
const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
const plotOf = (chart: Chart) => chart.getPanels()[0]!.plot;
/** The text a chart draws, without what it says to assistive technology. */
const textOf = (chart: Chart) =>
  [...chart.root.querySelectorAll("svg text")].map((text) => text.textContent);
/** The outlines of the areas a chart draws. */
const areasOf = (chart: Chart) =>
  [...chart.root.querySelectorAll('[data-kind="area"]')].map((path) => path.getAttribute("d"));

/** Each by what the charts do; run with how the adapter renders charts. */
export const UPDATES: Record<string, (render: RenderCharts) => Promise<void>> = {
  async "give a chart its plot's width back when the chart it is lined up with goes"(render) {
    const data = table({ t: [0, 1, 2], gate: [40, 55, 48], hall: [400, 620, 510] });
    // Names outside its plot leave the first chart's plot the narrower.
    const labels = { at: "last", place: { outside: true, room: 64 } };
    const options = () => ({ align: alignGroup("adapters"), height: 200 });
    const lower = (): ChartView => ({
      key: "lower",
      options: options(),
      marks: [["Line", { data, x: "t", y: "gate" }]],
    });
    const [first, second] = await render([
      {
        key: "upper",
        options: options(),
        marks: [["Line", { data, x: "t", y: ["gate", "hall"], labels }]],
      },
      lower(),
    ]);
    await first!.ready;
    const { x, width } = plotOf(first!);
    await expect.poll(() => plotOf(second!)).toMatchObject({ x, width });
    const [left] = await render([lower()]);
    expect(left).toBe(second);
    await expect.poll(() => plotOf(second!).width).toBeGreaterThan(width + 20);
  },

  async "change one panel's settings alone"(render) {
    const data = table({ x: [0, 1], y: [1, 0], z: [0, 1] });
    const turned: unknown[] = [];
    const view = (azimuth: number): ChartView => ({
      key: "chart",
      onCamera: ({ panels }) => turned.push(panels),
      options: {
        panels: panels([
          { id: "a", camera: { azimuth: 10 } },
          { id: "b", camera: { azimuth } },
        ]),
      },
      marks: [
        ["Point3D", { data, x: "x", y: "y", z: "z", panel: "a" }],
        ["Line3D", { data, x: "x", y: "y", z: "z", panel: "b" }],
      ],
    });
    const [chart] = await render([view(20)]);
    // The reader turns the first: the second's new camera leaves it there.
    chart!.setCamera({ azimuth: 15 }, { panel: "a" });
    await frame();
    expect(turned).toEqual([["a"]]);
    expect((await render([view(40)]))[0]).toBe(chart);
    const seen = (panel: string) => chart!.getCamera({ panel })!.azimuth;
    expect([seen("a"), seen("b")]).toEqual([15, 40]);
    // The application's own change is not told back to it.
    await frame();
    expect(turned).toEqual([["a"]]);
  },

  async "draw annotations of constants, without a table"(render) {
    const data = metrics();
    const view = (x2: number, label: string): ChartView => ({
      key: "chart",
      options: { renderer: "svg" },
      marks: [
        ["Region", { x1: 0.5, x2, fill: "#ff0000" }],
        ["Line", { data, x: "t", y: "a" }],
        ["Text", { x: 2, y: 3, label }],
      ],
    });
    const [chart] = await render([view(1.5, "peak")]);
    await chart!.loading;
    const region = () => chart!.root.querySelector('[fill="#ff0000"]')!.getBoundingClientRect();
    const { width } = region();
    expect(width).toBeGreaterThan(0);
    expect(textOf(chart!)).toContain("peak");
    expect((await render([view(2.5, "summit")]))[0]).toBe(chart);
    chart!.render();
    expect(region().width).toBeCloseTo(2 * width, 0);
    expect(textOf(chart!)).toContain("summit");
    expect(textOf(chart!)).not.toContain("peak");
  },

  async "restack areas as the stack's order and offset change"(render) {
    // Peaking one after another, the areas stand in another order from the inside out.
    const data = table({ t: [0, 1, 2], a: [9, 1, 1], b: [1, 9, 1], c: [1, 1, 9] });
    const view = (stack: object): ChartView => ({
      key: "chart",
      options: { renderer: "svg" },
      marks: [["Area", { data, x: "t", y: ["a", "b", "c"], stack }]],
    });
    const [chart] = await render([view({ offset: "center", order: "input" })]);
    await chart!.loading;
    const input = areasOf(chart!);
    expect(input).toHaveLength(3);
    await render([view({ offset: "center", order: "inside-out" })]);
    chart!.render();
    expect(areasOf(chart!)).toHaveLength(3);
    expect(areasOf(chart!)).not.toEqual(input);
    const [low, high] = chart!.getPanels()[0]!.y!.domain as [number, number];
    expect(low).toBeLessThan(0);
    expect(high).toBeGreaterThan(0);
    const [filled] = await render([view({ offset: "fill", order: "inside-out" })]);
    expect(filled).toBe(chart);
    chart!.render();
    expect(chart!.getPanels()[0]!.y!.domain).toEqual([0, 1]);
  },

  async "say what a segment reaches once its table does"(render) {
    const data = table({ id: ["F-1", "F-2"], start: [10, 80], end: [40, 30] });
    const [chart] = await render([
      { key: "chart", marks: [["Segment", { data, x: ["start", "end"], y: "id" }]] },
    ]);
    expect(chart!.root.textContent).toContain("2 segments in 2 categories, x from 10 to 80");
    passSecond();
    data.set("end", 0, 90);
    await expect
      .poll(() => chart!.root.textContent, { timeout: 5000 })
      .toContain("x from 10 to 90");
  },

  async "ask for no frame once unmounted, a pointer at rest over what clicks act on"(render) {
    const [chart] = await render([
      {
        key: "chart",
        options: { interaction: { clickable: true } },
        onClick: () => {},
        marks: [["Line", { data: metrics(), x: "t", y: "a" }]],
      },
    ]);
    const { root } = chart!;
    press(chart!, "pointermove", [
      chart!.toPixel(2, { axis: "x" })!,
      chart!.toPixel(3, { axis: "y" })!,
    ]);
    await expect.poll(() => root.style.cursor).toBe("pointer");
    await frame();
    await frame();
    // Whether the chart was alive at each frame asked for (destroyed, it has
    // left its container): stopping the listener asks for one, to decide the
    // cursor again.
    const alive: boolean[] = [];
    const asked = vi.spyOn(window, "requestAnimationFrame").mockImplementation(() => {
      alive.push(root.parentElement !== null);
      return 0;
    });
    onTestFinished(() => asked.mockRestore());
    await render([]);
    asked.mockRestore();
    expect(root.isConnected).toBe(false);
    expect(new Set(alive)).toEqual(new Set([true]));
  },
};
