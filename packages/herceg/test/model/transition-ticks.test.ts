// Tick values observed at cf2d3ab8, frame by frame: glyph clearance is
// part of a playing domain, while explicit padding keeps its inner range.
import { describe, expect, it } from "vitest";
import { time } from "../../src/data/column.ts";
import { table } from "../../src/data/table.ts";
import { domainsAt, type Transition } from "../../src/dom/transition.ts";
import { estimateText } from "../../src/layout/text.ts";
import { grid } from "../../src/layout.ts";
import { point } from "../../src/marks/point.ts";
import { ChartModel, type ViewDomains } from "../../src/model/model.ts";
import { type DrawnStrip, NAVIGATOR_PANEL, rangeNavigator } from "../../src/model/navigator.ts";
import { panels } from "../../src/model/panels.ts";
import { staticCompilers } from "../../src/render/compilers.ts";
import type { TextGeometry } from "../../src/scene/scene.ts";
import { gridAt } from "../helpers/grid.ts";
import { setViewport } from "../helpers/views.ts";

const HOUR = 3_600_000;
const AT = Date.UTC(2025);
const frames = [0, 30, 50, 100, 150, 156, 200];
const values = (temporal: boolean, ticks: readonly number[]) =>
  temporal ? ticks.map((t) => AT + t * HOUR) : ticks;

/** As the view animation records a panel, including the range its ticks used. */
function snapshot(model: ChartModel): ViewDomains {
  const { x, y } = model.panels()[0]!.plans;
  return {
    x: x.scale.domain as [number, number],
    y: y.scale.domain as [number, number],
    yRight: null,
    ticks: { x: x.within!, y: y.within!, yRight: null },
  };
}

function moving(model: ChartModel, temporal: boolean, y = true): [Transition, ViewDomains] {
  const from = snapshot(model);
  const view = values(temporal, [0, 6]) as [number, number];
  setViewport(model, { x: view, ...(y && { y: view }) });
  model.scene(estimateText);
  return [
    {
      axes: { domains: from, log: { x: false, y: false, yRight: false } },
      planes: undefined,
      batch: { frame: 0, costs: new Map() },
      to: undefined,
      start: 0,
      duration: 200,
      ease: (t) => t,
    },
    snapshot(model),
  ];
}

describe.each([false, true])("ordinary ticks, time axis: %s", (temporal) => {
  it.each([false, true])("match cf2d3ab8 on every frame, padding: %s", (padded) => {
    const ends = values(temporal, [0, 10]);
    const column = temporal ? time(ends) : ends;
    const axis = { nice: true, ticks: 3, ...(padded && { padding: { px: 20 } }) };
    const model = new ChartModel(
      {
        locale: "en-US",
        timeZone: "UTC",
        legend: false,
        x: axis,
        y: axis,
        marks: [point(table({ x: column, y: column }), { x: "x", y: "y", radius: 6 })],
      },
      undefined,
      staticCompilers(),
    );
    model.setSize(600, 300, 1);
    model.scene(estimateText);
    const [transition, to] = moving(model, temporal);
    const expected = temporal
      ? [
          [0, 3, 6, 9, 12],
          [0, 3, 6, 9],
          [0, 3, 6, 9],
          [0, 3, 6, 9],
          [0, 3, 6],
          padded ? [0, 2, 4, 6] : [0, 3, 6],
          [0, 2, 4, 6],
        ]
      : [
          [0, 5, 10],
          padded ? [0, 2, 4, 6, 8] : [0, 5],
          [0, 2, 4, 6, 8],
          [0, 2, 4, 6, 8],
          [0, 2, 4, 6],
          [0, 2, 4, 6],
          [0, 2, 4, 6],
        ];
    frames.forEach((elapsed, i) => {
      model.setTransitionDomains(domainsAt(transition, to, elapsed));
      const scene = model.scene(estimateText);
      for (const side of ["bottom", "left"]) {
        const ticks = scene.panels[0]!.axes.find((axis) => axis.side === side)!.ticks;
        expect(
          ticks.map((t) => t.value + 0),
          `${side} at ${elapsed} ms`,
        ).toEqual(values(temporal, expected[i]!));
      }
    });
  });

  it.each([false, true])("keeps the navigator's re-planned ticks, padding: %s", async (padded) => {
    const ends = values(temporal, [0, 10]);
    const navigator = rangeNavigator();
    const model = new ChartModel(
      {
        locale: "en-US",
        timeZone: "UTC",
        legend: false,
        x: { nice: true, ticks: 5, ...(padded && { padding: { px: 20 } }) },
        marks: [
          point(table({ x: temporal ? time(ends) : ends, y: [0, 10] }), {
            x: "x",
            y: "y",
            radius: 24,
            panel: "*",
          }),
        ],
        panels: panels([{ id: "a" }, { id: "b" }], grid({ columns: [1, 3] })),
        navigator,
      },
      undefined,
      staticCompilers(),
    );
    model.setSize(600, 300, 1);
    model.scene(estimateText);
    // The rail keeps the full fitted domain, planned for the narrowest
    // plot, then re-plans its ticks over the wider strip as a drawn range.
    let drawn: () => DrawnStrip | undefined = () => undefined;
    const controls = navigator.mount(
      undefined,
      async () => ({
        controls: (_chart, read) => {
          drawn = read;
          return { dispose() {} };
        },
      }),
      model,
      model,
    );
    await controls.loading;
    const [transition, to] = moving(model, temporal, false);
    const expected = temporal
      ? padded
        ? [0, 4, 8]
        : [-3, 3, 9]
      : padded
        ? [0, 2, 4, 6, 8, 10]
        : [0, 5, 10];
    for (const elapsed of frames) {
      model.setTransitionDomains(domainsAt(transition, to, elapsed));
      const scene = model.scene(estimateText);
      const strip = scene.panels.find((panel) => panel.key === NAVIGATOR_PANEL)!;
      expect(strip.plot.width).toBeGreaterThan(model.panels()[0]!.plot.width);
      const ticks = gridAt(strip, "x").map((px) => drawn()!.rail.invert(px));
      expect(ticks, `${elapsed} ms`).toEqual(
        values(temporal, expected).map((v) => expect.closeTo(v, 5)),
      );
    }
    controls.dispose();
  });
});

it("keeps a fitted lone instant when the navigator re-plans for a wider strip", () => {
  const model = new ChartModel(
    {
      locale: "en-US",
      timeZone: "UTC",
      marks: [point(table({ x: time([AT]), y: [1] }), { x: "x", y: "y", panel: "*" })],
      panels: panels([{ id: "a" }, { id: "b" }], grid({ columns: [1, 3] })),
      navigator: rangeNavigator(),
    },
    undefined,
    staticCompilers(),
  );
  model.setSize(600, 300, 1);
  const scene = model.scene(estimateText);
  const strip = scene.panels.find((panel) => panel.key === NAVIGATOR_PANEL)!;
  expect(strip.plot.width).toBeGreaterThan(model.panels()[0]!.plot.width);
  expect(gridAt(strip, "x")).toHaveLength(1);
  expect(strip.marks.find((g): g is TextGeometry => g.kind === "text")?.labels).toEqual([
    "Jan 2025",
  ]);
});
