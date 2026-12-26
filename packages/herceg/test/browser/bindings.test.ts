// Gesture bindings in the browser: the presets' page-friendly defaults,
// bindings of a chart's own, cancellation, pinches, keys, and fingers over
// maps and networks, one left to the page and two the chart's.

import "./interactive.ts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cdp, server } from "vitest/browser";
import { fromGeoJSON } from "../../src/data/geojson.ts";
import { table } from "../../src/data/table.ts";
import {
  type Chart,
  type ChartOptions,
  createChart,
  forgetInteraction,
  loadInteraction,
} from "../../src/dom/chart.ts";
import { geoshape } from "../../src/marks/geoshape.ts";
import { graph } from "../../src/marks/graph.ts";
import { line } from "../../src/marks/line.ts";
import { point3d } from "../../src/marks/point3d.ts";
import type { ItemInspection } from "../../src/model/model.ts";
import { panels } from "../../src/model/panels.ts";
import type { InteractionSpec, PanelInteractionSpec } from "../../src/spec/spec.ts";
import { MOUSE, modelOf, pageOrigin } from "./helpers.ts";

let host: HTMLDivElement;

beforeEach(() => {
  host = document.createElement("div");
  host.style.cssText = "width:600px;height:300px";
  document.body.append(host);
});

afterEach(() => {
  host.remove();
});

const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
const data = () =>
  table({
    t: Float64Array.from({ length: 101 }, (_, i) => i),
    v: Float64Array.from({ length: 101 }, (_, i) => Math.sin(i / 10)),
  });

/** The middle of the chart's plot, in pixels of the chart. */
function middle(chart: Chart): [number, number] {
  const { plot } = chart.getPanels()[0]!;
  return [plot.x + plot.width / 2, plot.y + plot.height / 2];
}

function wheel(chart: Chart, init: WheelEventInit) {
  const rect = chart.root.getBoundingClientRect();
  const [x, y] = middle(chart);
  const event = new WheelEvent("wheel", {
    bubbles: true,
    cancelable: true,
    clientX: rect.left + x,
    clientY: rect.top + y,
    ...init,
  });
  chart.root.dispatchEvent(event);
  return event;
}

/** A pointer event at a pixel of the chart, the mouse's unless `init` says, on `target`. */
function pointer(
  chart: Chart,
  type: string,
  x: number,
  y: number,
  init: PointerEventInit = {},
  target: Element = chart.root,
) {
  const rect = chart.root.getBoundingClientRect();
  const event = new PointerEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: rect.left + x,
    clientY: rect.top + y,
    pointerId: MOUSE,
    pointerType: "mouse",
    button: 0,
    ...init,
  });
  target.dispatchEvent(event);
  return event;
}

function key(chart: Chart, name: string, init: KeyboardEventInit = {}) {
  const event = new KeyboardEvent("keydown", {
    key: name,
    bubbles: true,
    cancelable: true,
    ...init,
  });
  chart.root.dispatchEvent(event);
  return event;
}

const span = (chart: Chart) => {
  const [lo, hi] = chart.getViewport().x ?? [0, 100];
  return hi - lo;
};

describe("presets", () => {
  it("pan without zooming: drags and the wheel sideways pan, the vertical wheel scrolls the page", () => {
    const chart = createChart(host, {
      interaction: { pan: "x" },
      x: { domain: [0, 100] },
      marks: [line(data(), { x: "t", y: "v" })],
    });
    const down = wheel(chart, { deltaY: 120 });
    expect(down.defaultPrevented).toBe(false);
    expect(wheel(chart, { deltaY: 120, ctrlKey: true }).defaultPrevented).toBe(false);
    expect(chart.getViewport().x).toBeNull();
    const sideways = wheel(chart, { deltaX: 60 });
    expect(sideways.defaultPrevented).toBe(true);
    const [lo, hi] = chart.getViewport().x!;
    expect(lo).toBeGreaterThan(0);
    expect(hi - lo).toBeCloseTo(100, 6);
    const [x, y] = middle(chart);
    pointer(chart, "pointerdown", x, y);
    pointer(chart, "pointermove", x + 50, y);
    pointer(chart, "pointerup", x + 50, y);
    expect(chart.getViewport().x![0]).toBeLessThan(lo);
    chart.destroy();
  });

  it("zoom with Ctrl or ⌘ and the wheel, plus and minus, and reset with 0", () => {
    const chart = createChart(host, {
      interaction: { zoom: "x" },
      marks: [line(data(), { x: "t", y: "v" })],
    });
    expect(wheel(chart, { deltaY: -100 }).defaultPrevented).toBe(false);
    expect(chart.getViewport().x).toBeNull();
    expect(wheel(chart, { deltaY: -100, metaKey: true }).defaultPrevented).toBe(true);
    const zoomed = span(chart);
    expect(zoomed).toBeLessThan(100);
    chart.root.focus();
    expect(key(chart, "+").defaultPrevented).toBe(true);
    expect(span(chart)).toBeCloseTo(zoomed / 1.25, 6);
    key(chart, "-");
    expect(span(chart)).toBeCloseTo(zoomed, 6);
    key(chart, "0");
    expect(chart.getViewport().x).toBeNull();
    chart.destroy();
  });

  it("leave the plain wheel over a map to the page", async () => {
    const regions = triangle();
    const chart = createChart(host, {
      interaction: { zoom: true },
      marks: [geoshape(regions, { labelField: "name" })],
    });
    await chart.loading;
    const event = wheel(chart, { deltaY: -100 });
    expect(event.defaultPrevented).toBe(false);
    expect(chart.getViewport().x).toBeNull();
    expect(wheel(chart, { deltaY: -100, ctrlKey: true }).defaultPrevented).toBe(true);
    expect(chart.getViewport().x).not.toBeNull();
    chart.destroy();
  });

  it("take a wheel step after options changed the scale, drawing first", () => {
    const chart = createChart(host, {
      interaction: { zoom: "x" },
      x: { domain: [-100, 100] },
      marks: [line(data(), { x: "t", y: "v" })],
    });
    chart.render();
    chart.update({ interaction: { zoom: "x" }, x: { domain: [1, 100], type: "log" } });
    wheel(chart, { deltaY: -100, ctrlKey: true });
    const [lo, hi] = chart.getViewport().x!;
    expect(lo).toBeGreaterThan(1);
    expect(hi).toBeLessThan(100);
    expect(() => chart.render()).not.toThrow();
    chart.destroy();
  });

  it("set the touch policy the chart's first scene calls for", async () => {
    const first = createChart(host, { marks: [line(data(), { x: "t", y: "v" })] });
    await first.loading;
    first.destroy();
    // Attached at once, before its scene, which waits for the guide compiler.
    const chart = createChart(host, {
      interaction: { zoom: "x" },
      x: { ticks: { every: 10 } },
      marks: [line(data(), { x: "t", y: "v" })],
    });
    await chart.loading;
    await frame();
    expect(chart.root.style.touchAction).toBe("pan-y");
    chart.destroy();
  });

  it("add wheel steps up between frames, drawing nothing until the frame", async () => {
    const charts = [0, 1].map(() =>
      createChart(host, {
        interaction: { zoom: "x" },
        x: { domain: [0, 100] },
        marks: [line(data(), { x: "t", y: "v" })],
      }),
    );
    const [stepped, once] = charts as [Chart, Chart];
    const renders: unknown[] = [];
    stepped.on("render", (event) => renders.push(event));
    // Ten steps in one task zoom as one step of all of them, about the same pixel.
    for (let i = 0; i < 10; i++) wheel(stepped, { deltaY: -20, ctrlKey: true });
    expect(renders).toEqual([]);
    wheel(once, { deltaY: -200, ctrlKey: true });
    const [a, b] = [stepped.getViewport().x!, once.getViewport().x!];
    expect(a[0]).toBeCloseTo(b[0], 6);
    expect(a[1]).toBeCloseTo(b[1], 6);
    for (const chart of charts) chart.destroy();
  });
});

/** A map of one triangle. */
function triangle() {
  return fromGeoJSON({
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        properties: { name: "A" },
        geometry: {
          type: "Polygon",
          coordinates: [
            [
              [0, 0],
              [10, 0],
              [10, 10],
              [0, 0],
            ],
          ],
        },
      },
    ],
  });
}

describe("bindings", () => {
  it("bind keys and buttons on maps, and double clicks on 3D charts", async () => {
    const map = createChart(host, {
      interaction: {
        pan: true,
        bindings: [
          { gesture: { type: "key", key: "z" }, action: { type: "zoom", factor: 2 } },
          { gesture: { type: "drag", button: 2 }, action: { type: "pan" } },
        ],
      },
      marks: [geoshape(triangle(), { labelField: "name" })],
    });
    await map.loading;
    map.root.focus();
    expect(key(map, "z").defaultPrevented).toBe(true);
    const zoomed = map.getViewport();
    expect(zoomed.x).not.toBeNull();
    const [x, y] = [300, 150];
    pointer(map, "pointerdown", x, y, { button: 2 });
    pointer(map, "pointermove", x + 40, y, { button: 2 });
    pointer(map, "pointerup", x + 40, y, { button: 2 });
    expect(map.getViewport().x).not.toEqual(zoomed.x);
    map.destroy();
    const cube = createChart(host, {
      interaction: {
        bindings: [{ gesture: { type: "doubleClick" }, action: { type: "zoom", factor: 2 } }],
      },
      marks: [
        point3d(table({ x: [0, 1, 2], y: [0, 1, 2], z: [0, 1, 2] }), { x: "x", y: "y", z: "z" }),
      ],
    });
    await cube.loading;
    const before = cube.getCamera()!.zoom;
    const rect = cube.root.getBoundingClientRect();
    cube.root.dispatchEvent(
      new MouseEvent("dblclick", {
        bubbles: true,
        clientX: rect.left + 300,
        clientY: rect.top + 150,
      }),
    );
    expect(cube.getCamera()!.zoom).toBeCloseTo(before * 2, 6);
    // Ctrl and minus is the page's zoom, not the camera's.
    cube.root.focus();
    expect(key(cube, "-", { ctrlKey: true }).defaultPrevented).toBe(false);
    expect(cube.getCamera()!.zoom).toBeCloseTo(before * 2, 6);
    cube.destroy();
  });

  it("pan a map along the axes a key binding names", async () => {
    const map = createChart(host, {
      interaction: {
        pan: true,
        bindings: [
          {
            gesture: { type: "key", key: "j" },
            action: { type: "pan", axes: "y", step: [0.2, 0.1] },
          },
        ],
      },
      marks: [geoshape(triangle(), { labelField: "name" })],
    });
    await map.loading;
    map.root.focus();
    // From a view of its own, as shown (a box the plane fits whole), so
    // that both ranges are there to compare.
    map.setViewport({ x: [0, 0.2], y: [0, 0.2] });
    key(map, "j");
    const before = map.getViewport();
    key(map, "j");
    const after = map.getViewport();
    expect(after.x).toEqual(before.x);
    expect(after.y).not.toEqual(before.y);
    // Arrows with Ctrl or ⌘ do not pan: the map's own take Shift alone.
    key(map, "ArrowRight", { shiftKey: true, ctrlKey: true });
    expect(map.getViewport()).toEqual(after);
    map.destroy();
  });

  it("zoom with the plain wheel while the chart has the focus, when bound so", () => {
    const chart = createChart(host, {
      interaction: {
        bindings: [{ gesture: { type: "wheel", focused: true }, action: { type: "zoom" } }],
      },
      marks: [line(data(), { x: "t", y: "v" })],
    });
    expect(wheel(chart, { deltaY: -100 }).defaultPrevented).toBe(false);
    chart.root.focus();
    expect(wheel(chart, { deltaY: -100 }).defaultPrevented).toBe(true);
    expect(span(chart)).toBeLessThan(100);
    chart.destroy();
  });

  it("take a gesture back from the presets with pageScroll", () => {
    const chart = createChart(host, {
      interaction: {
        pan: "x",
        bindings: [{ gesture: { type: "wheel", axis: "x" }, action: { type: "pageScroll" } }],
      },
      marks: [line(data(), { x: "t", y: "v" })],
    });
    expect(wheel(chart, { deltaX: 60 }).defaultPrevented).toBe(false);
    expect(chart.getViewport().x).toBeNull();
    chart.destroy();
  });

  it("pan by a step with a bound key", () => {
    const chart = createChart(host, {
      x: { domain: [0, 100] },
      interaction: {
        bindings: [
          {
            gesture: { type: "key", key: "ArrowRight", modifiers: ["alt"] },
            action: { type: "pan", step: [0.25, 0] },
          },
        ],
      },
      marks: [line(data(), { x: "t", y: "v" })],
    });
    chart.root.focus();
    expect(key(chart, "ArrowRight", { altKey: true }).defaultPrevented).toBe(true);
    const [lo, hi] = chart.getViewport().x!;
    expect(lo).toBeCloseTo(25, 6);
    expect(hi).toBeCloseTo(125, 6);
    chart.destroy();
  });

  it("refuse a gesture bound twice, leaving the chart as it was", () => {
    const chart = createChart(host, {
      interaction: { zoom: "x" },
      x: { domain: [0, 100] },
      marks: [line(data(), { x: "t", y: "v" })],
    });
    const twice = { gesture: { type: "pinch" }, action: { type: "zoom" } } as const;
    expect(() =>
      chart.update({ interaction: { bindings: [twice, twice] }, errorMode: "throw" }),
    ).toThrow("interaction.bindings[1]: duplicates binding 0; remove one or change its gesture");
    // Its zoom is as it was.
    expect(wheel(chart, { deltaY: -100, ctrlKey: true }).defaultPrevented).toBe(true);
    expect(chart.getViewport().x).not.toBeNull();
    chart.destroy();
  });

  it("leave pinches to the page when a binding says so, in a chart that drags both ways", async () => {
    const chart = createChart(host, {
      interaction: {
        pan: "xy",
        bindings: [{ gesture: { type: "pinch" }, action: { type: "pageScroll" } }],
      },
      marks: [line(data(), { x: "t", y: "v" })],
    });
    await chart.loading;
    expect(chart.root.style.touchAction).toBe("pinch-zoom");
    chart.update({ interaction: { pan: "xy" } });
    expect(chart.root.style.touchAction).toBe("none");
    chart.destroy();
  });
});

describe("gestures", () => {
  it("go back to where a pan started with Escape", () => {
    const chart = createChart(host, {
      interaction: { pan: "x" },
      x: { domain: [0, 100] },
      marks: [line(data(), { x: "t", y: "v" })],
    });
    chart.setViewport([10, 60]);
    const [x, y] = middle(chart);
    chart.root.focus();
    pointer(chart, "pointerdown", x, y);
    pointer(chart, "pointermove", x - 80, y);
    expect(chart.getViewport().x![0]).toBeGreaterThan(10);
    expect(key(chart, "Escape").defaultPrevented).toBe(true);
    expect(chart.getViewport().x).toEqual([10, 60]);
    // The release that follows moves nothing more.
    pointer(chart, "pointermove", x - 120, y);
    pointer(chart, "pointerup", x - 120, y);
    expect(chart.getViewport().x).toEqual([10, 60]);
    chart.destroy();
  });

  it("zoom with a pinch about its middle, and leave pinches to the page without zoom", () => {
    const chart = createChart(host, {
      interaction: { zoom: "x" },
      marks: [line(data(), { x: "t", y: "v" })],
    });
    expect(chart.root.style.touchAction).toBe("pan-y");
    const [x, y] = middle(chart);
    const touch = (type: string, id: number, px: number) =>
      pointer(chart, type, px, y, { pointerId: id, pointerType: "touch" });
    touch("pointerdown", 11, x - 20);
    touch("pointerdown", 12, x + 20);
    touch("pointermove", 12, x + 60);
    touch("pointermove", 11, x - 60);
    touch("pointerup", 11, x - 60);
    touch("pointerup", 12, x + 60);
    // Fingers three times as far apart show a third of the range, about the middle.
    expect(span(chart)).toBeCloseTo(100 / 3, 1);
    const [lo, hi] = chart.getViewport().x!;
    expect((lo + hi) / 2).toBeCloseTo(chart.fromPixel(x, { axis: "x" })!, 0);
    chart.update({ interaction: { pan: "x" } });
    expect(chart.root.style.touchAction).toBe("pan-y pinch-zoom");
    chart.destroy();
  });

  it("keep what was under a pinch's fingers under them, as they move one at a time", () => {
    const chart = createChart(host, {
      interaction: { zoom: "x" },
      x: { domain: [0, 100] },
      marks: [line(data(), { x: "t", y: "v" })],
    });
    chart.render();
    const { plot } = chart.getPanels()[0]!;
    const [x, y] = middle(chart);
    const d = plot.width / 12;
    const touch = (type: string, id: number, px: number) =>
      pointer(chart, type, px, y, { pointerId: id, pointerType: "touch" });
    // Each finger moves out on its own: the middle moves, and moves back.
    touch("pointerdown", 31, x - d);
    touch("pointerdown", 32, x + d);
    touch("pointermove", 31, x - 3 * d);
    touch("pointermove", 32, x + 3 * d);
    const [lo, hi] = chart.getViewport().x!;
    expect(lo).toBeCloseTo(100 / 3, 6);
    expect(hi).toBeCloseTo(200 / 3, 6);
    // Both move right together: the view pans, its span kept.
    touch("pointermove", 31, x - 2 * d);
    touch("pointermove", 32, x + 4 * d);
    const [a, b] = chart.getViewport().x!;
    expect(b - a).toBeCloseTo(100 / 3, 6);
    expect(a).toBeLessThan(lo);
    touch("pointerup", 31, x - 2 * d);
    touch("pointerup", 32, x + 4 * d);
    chart.destroy();
  });

  it("scrub the cursor with a touch drag bound to it, panning nothing", async () => {
    const chart = createChart(host, {
      interaction: {
        zoom: "x",
        bindings: [{ gesture: { type: "drag", pointer: "touch" }, action: { type: "cursor" } }],
      },
      marks: [line(data(), { x: "t", y: "v" })],
    });
    const hovers: (number | undefined)[] = [];
    chart.on("hover", ({ inspection }) => hovers.push(inspection?.points[0]?.row));
    const [x, y] = middle(chart);
    const touch = (type: string, px: number) =>
      pointer(chart, type, px, y, { pointerId: 21, pointerType: "touch" });
    touch("pointerdown", x);
    touch("pointermove", x + 100);
    await frame();
    touch("pointerup", x + 100);
    expect(chart.getViewport().x).toBeNull();
    expect(hovers.at(-1)).toBeGreaterThan(50);
    chart.destroy();
  });
});

describe("a finger on a map or a network", () => {
  type Pixel = readonly [x: number, y: number];

  const BOUND = {
    zoom: true,
    bindings: [{ gesture: { type: "drag", pointer: "touch" }, action: { type: "pageScroll" } }],
  } as const satisfies InteractionSpec;
  /** The two ways of leaving its drags to the page while the buttons zoom. */
  const PAST = {
    "a touch drag bound to pageScroll": BOUND,
    "pan: false": { zoom: true, pan: false },
  } as const satisfies Record<string, InteractionSpec>;
  const map = (place: { panel?: string } = {}) =>
    geoshape(triangle(), { labelField: "name", ...place });
  const network = (place: { panel?: string } = {}) =>
    graph(table({ from: ["Ana", "Bo", "Cy"], to: ["Bo", "Cy", "Dee"] }), {
      source: "from",
      target: "to",
      ...place,
    });
  /** Each with an item that stays well inside the chart as it zooms in. */
  const PLANES = {
    map: { mark: map, item: "[0,0]" },
    network: { mark: network, item: '[0,"Bo"]' },
  };
  type Plane = keyof typeof PLANES;
  const planes = Object.keys(PLANES) as Plane[];
  const cases = planes.flatMap((plane) =>
    (Object.keys(PAST) as (keyof typeof PAST)[]).map((way) => [plane, way] as const),
  );

  const FITTED = { x: null, y: null, yRight: null };
  /** Under neither plane's items, fitted or zoomed in. */
  const BACKGROUND: Pixel = [10, 290];
  const UP: readonly Pixel[] = [20, 40, 60, 80, 100, 120].map((up) => [0, -up]);
  /** Up, `x` across, and down again: a path with room inside, as a lasso needs. */
  const loop = (x: number): Pixel[] => [
    [0, -30],
    [0, -60],
    [x / 2, -60],
    [x, -60],
    [x, -30],
    [x, 0],
  ];

  let below: HTMLDivElement;
  let chart: Chart;

  beforeEach(() => {
    // A page to scroll, the chart within the test frame's 414 pixels: real
    // input beyond them lands nowhere.
    host.style.cssText = "width:400px;height:300px;margin-top:200px";
    below = document.createElement("div");
    below.style.height = "3000px";
    host.after(below);
  });

  afterEach(async () => {
    chart.destroy();
    below.remove();
    // For the tests of charts that take input as soon as they are mounted.
    forgetInteraction();
    await loadInteraction();
  });

  /** Until the chart has loaded its controls. */
  async function loaded(): Promise<void> {
    for (let loading = chart.loading; loading; loading = chart.loading) await loading;
  }

  async function mount(plane: Plane, interaction: InteractionSpec): Promise<void> {
    chart = createChart(host, { interaction, marks: [PLANES[plane].mark()] });
    await loaded();
  }

  /** The map above the network, each a subplot with settings of its own, over the chart's. */
  async function mountBoth(
    onMap: PanelInteractionSpec,
    onNetwork: PanelInteractionSpec,
    interaction: InteractionSpec = {},
  ): Promise<void> {
    chart?.destroy();
    chart = createChart(host, {
      interaction,
      panels: panels([
        { id: "map", interaction: onMap },
        { id: "network", interaction: onNetwork },
      ]),
      marks: [map({ panel: "map" }), network({ panel: "network" })],
    });
    await loaded();
  }

  /** The middle of an item where the chart draws it now, which picks it. */
  function pixelOf(item: string, panel?: string): Pixel {
    // The frame of the last change, a zoom's say, which is drawn after its event.
    chart.render();
    const { px, py } = modelOf(chart).inspectItem(item, panel)!.points[0]!;
    expect((chart.inspect(px, py) as ItemInspection | undefined)?.key).toBe(item);
    return [px, py];
  }

  interface Drawn {
    zoom: number;
    x: { domain: readonly number[]; range: readonly number[] };
    y: { domain: readonly number[]; range: readonly number[] };
  }

  /** The view of a map or a network as the chart draws it now, after a frame of what changed it. */
  function drawn(panel?: string): Drawn {
    chart.render();
    const { x, y, zoom } = modelOf(chart).items!.result(panel)!.plane!;
    const copy = ({ domain, range }: Drawn["x"]) => ({ domain: [...domain], range: [...range] });
    return { zoom, x: copy(x), y: copy(y) };
  }

  /** Checks that the view drawn has moved by (dx, dy) pixels since `before`, its spans kept. */
  function expectPanned(before: Drawn, [dx, dy]: Pixel, panel?: string): void {
    const now = drawn(panel);
    for (const [axis, by] of [
      ["x", dx],
      ["y", dy],
    ] as const) {
      const [a, b] = before[axis].domain;
      const [c, d] = now[axis].domain;
      const [from, to] = now[axis].range;
      expect(d! - c!, `the span along ${axis}`).toBeCloseTo(b! - a!, 6);
      const shift = (a! + b!) / 2 - (c! + d!) / 2;
      const pixels = (shift * (to! - from!)) / (d! - c!);
      expect(pixels, `pixels panned along ${axis}`).toBeCloseTo(by, 0);
    }
  }

  /**
   * Checks that the view drawn is `by` times closer than `before`, what was
   * at pixel `from` of the chart now at `to`.
   */
  function expectPinched(before: Drawn, by: number, from: Pixel, to = from, panel?: string): void {
    const now = drawn(panel);
    expect(now.zoom / before.zoom).toBeCloseTo(by, 3);
    for (const [i, axis] of (["x", "y"] as const).entries()) {
      const at = ({ domain, range }: Drawn["x"], pixel: number) =>
        domain[0]! + ((pixel - range[0]!) * (domain[1]! - domain[0]!)) / (range[1]! - range[0]!);
      const [a, b] = now[axis].domain;
      const [start, end] = now[axis].range;
      const off = at(now[axis], to[i]!) - at(before[axis], from[i]!);
      expect((off * (end! - start!)) / (b! - a!), `pixels off along ${axis}`).toBeCloseTo(0, 1);
    }
  }

  /** The points of the lasso selected; none while nothing is, or something else. */
  const lasso = () => (chart.selection?.kind === "brush" && chart.selection.lasso) || [];

  /** What a finger at a pixel of the chart lands on: something of the chart's. */
  function hit([x, y]: Pixel): Element {
    const rect = chart.root.getBoundingClientRect();
    const element = document.elementFromPoint(rect.left + x, rect.top + y);
    const found = element?.outerHTML.slice(0, 80) ?? "nothing";
    expect(chart.root.contains(element), `the chart is at (${x}, ${y}), not ${found}`).toBe(true);
    return element!;
  }

  const button = (label: string) =>
    [...chart.root.querySelectorAll("button")].find(({ title }) => title === label)!;

  /**
   * Checks a finger on an item and on the background before the chart's
   * interaction controller attaches, once it has, and after a press of its
   * button zoomed in; the view stays as it was each time.
   */
  async function throughout(
    plane: Plane,
    interaction: InteractionSpec,
    check: (at: Pixel, where: string, attached: boolean) => void | Promise<void>,
    press: (button: HTMLElement) => void | Promise<void> = (pressed) => pressed.click(),
  ): Promise<void> {
    const module = await import("../../src/dom/interaction.ts");
    let attach = () => {};
    // Made before the chart asks for it: without input, it may ask only later.
    const arrival = new Promise<typeof module>((resolve) => (attach = () => resolve(module)));
    forgetInteraction(() => arrival);
    const { mark, item } = PLANES[plane];
    chart = createChart(host, { interaction, marks: [mark()] });
    const views: unknown[] = [];
    chart.on("viewport", (event) => views.push(event));
    await expect.poll(() => modelOf(chart).inspectItem(item)).not.toBeUndefined();
    const checkPlaces = async (when: string, attached = true) => {
      const at = pixelOf(item);
      expect(chart.inspect(...BACKGROUND)).toBeUndefined();
      await check(at, `an item, ${when}`, attached);
      await check(BACKGROUND, `the background, ${when}`, attached);
    };
    await checkPlaces("before the interaction controller attaches", false);

    attach();
    await loaded();
    await checkPlaces("once it has attached");
    expect(chart.getViewport()).toEqual(FITTED);
    expect(views).toEqual([]);

    await press(button("Zoom in"));
    await expect.poll(() => views).toHaveLength(1);
    expect(drawn().zoom).toBeCloseTo(1.25, 6);
    const zoomed = chart.getViewport();
    await checkPlaces("zoomed in");
    expect(chart.getViewport()).toEqual(zoomed);

    await press(button(`Show the whole ${plane}`));
    await expect.poll(() => chart.getViewport()).toEqual(FITTED);
  }

  // Playwright makes only taps in Firefox and WebKit, so these scroll no
  // page. They check the two things that decide what a finger does, each on
  // its own: whether `touch-action` lets the page have it, and what the
  // chart does with its events. The first alone keeps a page from
  // scrolling; cancelling pointer events does not.
  describe("by touch-action and made-up events", () => {
    const ALL = ["pan-x", "pan-y", "pinch-zoom"];
    const SCROLLS = ["pan-x", "pan-y"];

    /** The page's gestures that the `touch-action` of every one of `elements` allows. */
    const allowed = (elements: readonly Element[]) =>
      ALL.filter((gesture) =>
        elements.every((element) => {
          const actions = getComputedStyle(element).touchAction.split(" ");
          return ["auto", "manipulation", gesture].some((one) => actions.includes(one));
        }),
      );

    /**
     * What the chart leaves the page of fingers that land on one of its
     * pixels, by the `touch-action` of what they land on up to its root.
     * What is around the chart, which counts too, must allow everything.
     */
    function left(at: Pixel): string[] {
      const inside: Element[] = [];
      const outside: Element[] = [];
      for (let element: Element | null = hit(at); element; element = element.parentElement)
        (chart.root.contains(element) ? inside : outside).push(element);
      expect(allowed(outside), "around the chart").toEqual(ALL);
      return allowed(inside);
    }

    type FingerEvent = readonly [type: string, finger: number, at: Pixel];

    /** What the chart did with fingers' events: which it cancelled, and whose pointers it captured. */
    function answered(events: readonly FingerEvent[]) {
      // Made-up fingers cannot be captured, which throws.
      const capture = vi.spyOn(chart.root, "setPointerCapture").mockImplementation(() => {});
      const targets = new Map<number, Element>();
      const made = events.map(([type, pointerId, at]) => {
        // A finger's events go where it landed.
        if (type === "pointerdown") targets.set(pointerId, hit(at));
        const init = { pointerId, pointerType: "touch" };
        return pointer(chart, type, ...at, init, targets.get(pointerId));
      });
      const captured = capture.mock.calls.map(([finger]) => finger);
      capture.mockRestore();
      const cancelled = made.filter((event) => event.defaultPrevented).map(({ type }) => type);
      return { cancelled, captured };
    }
    const UNTOUCHED = { cancelled: [], captured: [] };
    const TAKEN = { cancelled: ["pointerdown"], captured: [11] };

    /** A drag from a pixel along `path`, by a finger the page leaves to the chart to its end. */
    function drag([x, y]: Pixel, path = UP) {
      const along = path.map(([dx, dy]): Pixel => [x + dx, y + dy]);
      return answered([
        ["pointerdown", 11, [x, y]],
        ...along.map((at): FingerEvent => ["pointermove", 11, at]),
        ["pointerup", 11, along.at(-1)!],
      ]);
    }

    /** Two fingers about a pixel, spread four times as far apart as their middle moves by (dx, dy). */
    function pinch([x, y]: Pixel, [dx, dy]: Pixel = [0, 0], spread = 4) {
      const pair = (type: string, step: number): FingerEvent[] => {
        const by = 20 * (1 + (step / 3) * (spread - 1));
        const at = [x + (dx * step) / 3, y + (dy * step) / 3] as const;
        return [
          [type, 11, [at[0] - by, at[1]]],
          [type, 12, [at[0] + by, at[1]]],
        ];
      };
      return answered([
        ...pair("pointerdown", 0),
        ...[1, 2, 3].flatMap((step) => pair("pointermove", step)),
        ...pair("pointerup", 3),
      ]);
    }

    function mouse([x, y]: Pixel, path: readonly Pixel[]): void {
      pointer(chart, "pointerdown", x, y);
      for (const [dx, dy] of path) pointer(chart, "pointermove", x + dx, y + dy);
      const [dx, dy] = path.at(-1)!;
      pointer(chart, "pointerup", x + dx, y + dy);
    }

    it.each(cases)("lets the page pan, not zoom, over a %s with %s", (plane, way) =>
      throughout(plane, PAST[way], (at, where, attached) => {
        expect(left(at), where).toEqual(attached ? SCROLLS : ["pan-y"]);
      }),
    );

    it.each(planes)("leaves pinches over a %s to the page with a binding", async (plane) => {
      const { zoom, bindings } = BOUND;
      const pinches = { gesture: { type: "pinch" }, action: { type: "pageScroll" } } as const;
      await mount(plane, { zoom, bindings: [...bindings, pinches] });
      expect(left([200, 150])).toEqual(ALL);
      expect(pinch([200, 150])).toEqual(UNTOUCHED);
      expect(chart.getViewport()).toEqual(FITTED);
      // Or with nothing that zooms.
      chart.update({ interaction: { pan: true, bindings } });
      await loaded();
      expect(left([200, 150])).toEqual(ALL);
      expect(pinch([200, 150])).toEqual(UNTOUCHED);
      expect(chart.getViewport()).toEqual(FITTED);
    });

    it.each(cases)("zooms and pans a %s with two fingers, with %s", async (plane, way) => {
      await mount(plane, PAST[way]);
      const causes: string[] = [];
      chart.on("viewport", ({ cause }) => causes.push(cause));
      const fitted = drawn();
      expect(pinch([140, 120])).toEqual(UNTOUCHED);
      expectPinched(fitted, 4, [140, 120]);
      expect(new Set(causes)).toEqual(new Set(["pointer"]));
      // Together, they pan.
      const zoomed = drawn();
      expect(pinch([200, 150], [-60, 30], 1)).toEqual(UNTOUCHED);
      expectPanned(zoomed, [-60, 30]);
      // Both at once: what was between them follows them.
      const panned = drawn();
      expect(pinch([200, 150], [40, -20], 0.5)).toEqual(UNTOUCHED);
      expectPinched(panned, 0.5, [200, 150], [240, 130]);
      // Back to the whole, and no farther.
      pinch([200, 150], [0, 0], 0.1);
      expect(drawn().zoom).toBeCloseTo(1, 6);
      // In to the most it zooms.
      for (let i = 0; i < 6; i++) pinch([200, 150]);
      expect(drawn().zoom).toBeCloseTo(256, 3);
    });

    it.each(cases)("does nothing with a finger's events over a %s with %s", async (plane, way) => {
      await throughout(plane, PAST[way], (at, where) => {
        expect(drag(at), where).toEqual(UNTOUCHED);
      });
      expect(chart.getViewport()).toEqual(FITTED);
      // A mouse still pans, unless nothing does.
      const before = drawn();
      mouse(BACKGROUND, [[50, -40]]);
      if (way === "pan: false") expect(chart.getViewport()).toEqual(FITTED);
      else expectPanned(before, [50, -40]);
    });

    it.each(planes)("keeps the page off a %s that only zooms, and pans it", async (plane) => {
      await mount(plane, { zoom: true });
      for (const at of [pixelOf(PLANES[plane].item), BACKGROUND]) {
        expect(left(at)).toEqual([]);
        chart.setViewport(null);
        const before = drawn();
        expect(drag(at)).toEqual(TAKEN);
        expectPanned(before, UP.at(-1)!);
      }
    });

    it.each(planes)("does nothing with a pinch of a %s begun before it listens", async (plane) => {
      const module = await import("../../src/dom/interaction.ts");
      let attach = () => {};
      const arrival = new Promise<typeof module>((resolve) => (attach = () => resolve(module)));
      forgetInteraction(() => arrival);
      chart = createChart(host, { interaction: BOUND, marks: [PLANES[plane].mark()] });
      await expect.poll(() => modelOf(chart).inspectItem(PLANES[plane].item)).not.toBeUndefined();
      const spread = (type: string, by: number): FingerEvent[] => [
        [type, 11, [200 - by, 150]],
        [type, 12, [200 + by, 150]],
      ];
      answered([...spread("pointerdown", 20), ...spread("pointermove", 40)]);
      attach();
      await loaded();
      answered([...spread("pointermove", 80), ...spread("pointerup", 80)]);
      expect(chart.getViewport()).toEqual(FITTED);
      const fitted = drawn();
      pinch([200, 150]);
      expectPinched(fitted, 4, [200, 150]);
    });

    // iOS Safari scrolls the page with two fingers where one may.
    it("keeps the page from scrolling with the fingers of a pinch, and no other", async () => {
      const cancelled = () => {
        const event = new Event("touchmove", { bubbles: true, cancelable: true });
        hit([200, 150]).dispatchEvent(event);
        return event.defaultPrevented;
      };
      const one: FingerEvent[] = [["pointerdown", 11, [180, 150]]];
      const two: FingerEvent[] = [["pointerdown", 12, [220, 150]]];
      const lift: FingerEvent[] = [
        ["pointerup", 11, [180, 150]],
        ["pointerup", 12, [220, 150]],
      ];
      const during = () => {
        const moves = [];
        for (const events of [one, two, lift]) {
          answered(events);
          moves.push(cancelled());
        }
        return moves;
      };
      await mount("map", BOUND);
      expect(during()).toEqual([false, true, false]);
      chart.update({ marks: [line(data(), { x: "t", y: "v" })], interaction: { zoom: "x" } });
      await loaded();
      expect(during()).toEqual([false, true, false]);
      chart.update({ interaction: { pan: "x" } });
      await loaded();
      expect(during()).toEqual([false, false, false]);
    });

    it("listens to touches' moves only while it shares them, and not once destroyed", async () => {
      const listening = new Map<EventTarget, Set<unknown>>();
      const at = (target: EventTarget) => {
        if (!listening.has(target)) listening.set(target, new Set());
        return listening.get(target)!;
      };
      const { addEventListener, removeEventListener } = EventTarget.prototype;
      const adds = vi.spyOn(EventTarget.prototype, "addEventListener").mockImplementation(function (
        this: EventTarget,
        ...args: Parameters<typeof addEventListener>
      ) {
        if (args[0] === "touchmove") at(this).add(args[1]);
        return addEventListener.apply(this, args);
      });
      const removes = vi
        .spyOn(EventTarget.prototype, "removeEventListener")
        .mockImplementation(function (
          this: EventTarget,
          ...args: Parameters<typeof removeEventListener>
        ) {
          if (args[0] === "touchmove") at(this).delete(args[1]);
          return removeEventListener.apply(this, args);
        });
      try {
        await mount("map", BOUND);
        const { root } = chart;
        expect(at(root).size).toBe(1);
        chart.update({ interaction: { zoom: true } });
        expect(at(root).size, "taking every touch").toBe(0);
        chart.update({ interaction: BOUND });
        expect(at(root).size).toBe(1);
        chart.update({ interaction: { pan: true, bindings: BOUND.bindings } });
        expect(at(root).size, "zooming nothing").toBe(0);
        chart.update({ interaction: BOUND });
        expect(at(root).size).toBe(1);
        chart.destroy();
        expect(at(root).size, "destroyed").toBe(0);
      } finally {
        adds.mockRestore();
        removes.mockRestore();
      }
    });

    /** Fingers 40 pixels apart that both move right by 20, one after the other. */
    const ORDERS = {
      "the left one first": [
        ["pointermove", 11, [200, 150]],
        ["pointermove", 12, [240, 150]],
      ],
      "the right one first": [
        ["pointermove", 12, [240, 150]],
        ["pointermove", 11, [200, 150]],
      ],
    } as const satisfies Record<string, readonly FingerEvent[]>;
    const DOWN: FingerEvent[] = [
      ["pointerdown", 11, [180, 150]],
      ["pointerdown", 12, [220, 150]],
    ];
    const orders = Object.keys(ORDERS) as (keyof typeof ORDERS)[];

    it.each(planes.flatMap((plane) => orders.map((order) => [plane, order] as const)))(
      "only pans a %s at either end of its zoom, %s",
      async (plane, order) => {
        await mount(plane, BOUND);
        const lift: FingerEvent[] = [
          ["pointerup", 11, [200, 150]],
          ["pointerup", 12, [240, 150]],
        ];
        const fitted = drawn();
        // Frames between its moves change nothing.
        const [one, other] = ORDERS[order];
        answered([...DOWN, one]);
        chart.render();
        answered([other, ...lift]);
        expect(drawn().zoom).toBeCloseTo(1, 6);
        expectPanned(fitted, [20, 0]);
        for (let i = 0; i < 6; i++) pinch([200, 150]);
        const closest = drawn();
        expect(closest.zoom).toBeCloseTo(256, 3);
        answered([...DOWN, ...ORDERS[order], ...lift]);
        expect(drawn().zoom).toBeCloseTo(256, 3);
        expectPanned(closest, [20, 0]);
      },
    );

    it.each(orders)("keeps an axis at its extent as fingers move together, %s", async (order) => {
      chart = createChart(host, {
        interaction: { zoom: "x", limits: { x: { extent: [0, 100] } } },
        x: { domain: [0, 100] },
        marks: [line(data(), { x: "t", y: "v" })],
      });
      await loaded();
      const [one, other] = ORDERS[order];
      answered([...DOWN, one]);
      chart.render();
      answered([other]);
      expect(span(chart)).toBeCloseTo(100, 6);
      // Squeezed past the extent and spread back, it shows what it did.
      answered([
        ["pointermove", 11, [215, 150]],
        ["pointermove", 11, [160, 150]],
      ]);
      expect(span(chart)).toBeCloseTo(50, 6);
      answered([
        ["pointerup", 11, [160, 150]],
        ["pointerup", 12, [240, 150]],
      ]);
    });

    it.each(
      planes.flatMap((plane) =>
        (["pointerup", "pointercancel"] as const).flatMap((end) => [
          [plane, end, "with the binding", BOUND] as const,
          [plane, end, "without it", { zoom: true }] as const,
        ]),
      ),
    )(
      "goes on with a pinch of a %s past a third finger's %s, %s",
      async (plane, end, _, interaction) => {
        await mount(plane, interaction);
        const clicks: unknown[] = [];
        chart.on("click", (event) => clicks.push(event));
        const fitted = drawn();
        answered([...DOWN, ["pointerdown", 13, [100, 80]], ["pointermove", 13, [130, 110]]]);
        expect(chart.getViewport()).toEqual(FITTED);
        answered([
          [end, 13, [130, 110]],
          ["pointermove", 11, [160, 150]],
          ["pointermove", 12, [240, 150]],
        ]);
        expectPinched(fitted, 2, [200, 150]);
        // Once one of the pair leaves, the next finger makes a pair with the other.
        const pinched = drawn();
        answered([
          ["pointerup", 11, [160, 150]],
          ["pointerdown", 14, [200, 150]],
          ["pointermove", 14, [160, 150]],
        ]);
        expectPinched(pinched, 2, [220, 150], [200, 150]);
        answered([
          ["pointerup", 14, [160, 150]],
          ["pointerup", 12, [240, 150]],
        ]);
        expect(clicks).toEqual([]);
      },
    );

    it.each(planes)(
      "ends a pinch of a %s once a binding leaves pinches to the page",
      async (plane) => {
        await mount(plane, BOUND);
        answered([...DOWN, ["pointermove", 12, [260, 150]]]);
        const pinched = chart.getViewport();
        expect(pinched).not.toEqual(FITTED);
        const pinches = { gesture: { type: "pinch" }, action: { type: "pageScroll" } } as const;
        chart.update({ interaction: { ...BOUND, bindings: [...BOUND.bindings, pinches] } });
        await loaded();
        answered([
          ["pointermove", 12, [300, 150]],
          ["pointermove", 11, [120, 150]],
          ["pointerup", 11, [120, 150]],
          ["pointerup", 12, [300, 150]],
        ]);
        expect(chart.getViewport()).toEqual(pinched);
      },
    );

    /** Both fingers `dx` pixels right of where they landed, 40 pixels apart, and lifted. */
    const along = (dx: number): FingerEvent[] =>
      (["pointermove", "pointerup"] as const).flatMap((type): FingerEvent[] => [
        [type, 11, [180 + dx, 150]],
        [type, 12, [220 + dx, 150]],
      ]);
    const axes = async (options: Partial<ChartOptions> = {}) => {
      chart = createChart(host, {
        interaction: { ...BOUND, zoom: "x" },
        marks: [line(data(), { x: "t", y: "v" })],
        ...options,
      });
      await loaded();
    };

    it("goes on from the range a linked chart set during a pinch", async () => {
      const interaction = { ...BOUND, zoom: "x", sync: { viewport: "pinched" } } as const;
      await axes({ interaction });
      const beside = document.createElement("div");
      beside.style.cssText = "width:400px;height:200px";
      host.after(beside);
      const linked = createChart(beside, {
        interaction,
        marks: [line(data(), { x: "t", y: "v" })],
      });
      try {
        answered([...DOWN, ["pointermove", 12, [260, 150]]]);
        expect(span(chart)).toBeCloseTo(span(linked), 6);
        linked.setViewport([1000, 1100]);
        chart.render();
        answered([
          ["pointermove", 11, [181, 150]],
          ["pointermove", 12, [261, 150]],
        ]);
        const { width } = chart.getPanels()[0]!.plot;
        for (const { x } of [chart.getViewport(), linked.getViewport()]) {
          expect(x![0]).toBeCloseTo(1000 - 100 / width, 1);
          expect(x![1]).toBeCloseTo(1100 - 100 / width, 1);
        }
      } finally {
        linked.destroy();
        beside.remove();
      }
    });

    it.each(
      planes.flatMap((plane) =>
        (["setViewport", "a viewport option"] as const).map((by) => [plane, by] as const),
      ),
    )("goes on from the view of a %s that %s set during a pinch", async (plane, by) => {
      await mount(plane, BOUND);
      const { x, y } = drawn();
      const quarter = ({ domain: [a, b] }: Drawn["x"]) => {
        const [lo, hi] = [Math.min(a!, b!), Math.max(a!, b!)];
        return [lo, lo + (hi - lo) / 4] as const;
      };
      answered([...DOWN, ["pointermove", 12, [260, 150]], ["pointermove", 12, [220, 150]]]);
      const viewport = { x: quarter(x), y: quarter(y) };
      if (by === "setViewport") chart.setViewport(viewport);
      else chart.update({ viewport });
      const given = drawn();
      expect(given.zoom).toBeGreaterThan(2);
      answered(along(12));
      expectPanned(given, [12, 0]);
    });

    it("follows the fingers at the scale of a plot resized during a pinch", async () => {
      await axes({ x: { domain: [0, 100] } });
      answered(DOWN);
      host.style.width = "300px";
      chart.render();
      answered(along(20));
      const { width } = chart.getPanels()[0]!.plot;
      expect(width).toBeLessThan(300);
      const [lo, hi] = chart.getViewport().x!;
      expect(lo).toBeCloseTo((-20 * 100) / width, 3);
      expect(hi - lo).toBeCloseTo(100, 6);
    });

    it.each(planes)("follows the fingers in a %s resized during a pinch", async (plane) => {
      await mount(plane, BOUND);
      answered([...DOWN, ["pointermove", 12, [300, 150]], ["pointermove", 12, [220, 150]]]);
      host.style.cssText += "width:300px;height:220px";
      const resized = drawn();
      answered(along(20));
      expectPanned(resized, [20, 0]);
    });

    it.each(["drawn", "not drawn yet"])(
      "pans the range data appended during a pinch widened, %s",
      async (when) => {
        const points = data();
        await axes({ marks: [line(points, { x: "t", y: "v" })] });
        answered(DOWN);
        points.append({ t: [400], v: [0] });
        if (when === "drawn") chart.render();
        answered(along(20));
        const [lo, hi] = chart.getViewport().x!;
        expect(hi - lo).toBeGreaterThan(399);
        expect(hi).toBeLessThan(400);
      },
    );

    it("keeps where it began while a network's layout goes on", async () => {
      const count = 3000;
      const from = Array.from({ length: count }, (_, i) => `n${i}`);
      const to = from.map((_, i) => `n${(i * 7 + 1) % count}`);
      chart = createChart(host, {
        interaction: BOUND,
        marks: [graph(table({ from, to }), { source: "from", target: "to" })],
      });
      await expect.poll(() => chart.root.querySelector("[role=toolbar]")).not.toBeNull();
      const { items } = modelOf(chart);
      answered([...DOWN, ["pointermove", 11, [200, 150]]]);
      const held = chart.getViewport().x!;
      const nodes = () => modelOf(chart).inspectItem('[0,"n0"]')!.points[0]!.px;
      const node = nodes();
      for (let i = 0; i < 3; i++) await frame();
      chart.render();
      expect(nodes(), "nodes moved").not.toBe(node);
      expect(items!.pending, "still laying out").toBe(true);
      answered([["pointermove", 12, [240, 150]]]);
      const [lo, hi] = chart.getViewport().x!;
      expect(hi - lo).toBeCloseTo(held[1] - held[0], 6);
    });

    it.each(["a binding", "a viewport option", "setViewport"])(
      "respects %s a listener of the brush it cancels gives",
      async (change) => {
        await axes({ interaction: { zoom: "x", brush: "y" }, x: { domain: [0, 100] } });
        const phases: (string | undefined)[] = [];
        chart.on("select", ({ phase }) => {
          phases.push(phase);
          if (phase !== "cancel") return;
          if (change === "setViewport") chart.setViewport([20, 40]);
          else if (change === "a viewport option") chart.update({ viewport: { x: [20, 40] } });
          else
            chart.update({
              interaction: {
                zoom: "x",
                brush: "y",
                bindings: [{ gesture: { type: "pinch" }, action: { type: "pageScroll" } }],
              },
            });
        });
        answered([
          ["pointerdown", 11, [180, 100]],
          ["pointermove", 11, [180, 130]],
          ["pointermove", 11, [180, 150]],
          ["pointerdown", 12, [220, 150]],
        ]);
        expect(phases.at(-1)).toBe("cancel");
        const heard = phases.length;
        expect(chart.getViewport().x).toEqual(change === "a binding" ? null : [20, 40]);
        answered(along(12));
        const { width } = chart.getPanels()[0]!.plot;
        if (change === "a binding") expect(chart.getViewport().x).toBeNull();
        else expect(chart.getViewport().x![0]).toBeCloseTo(20 - (12 * 20) / width, 3);
        // Nor does the second finger begin a brush of its own.
        expect(phases).toHaveLength(heard);
      },
    );

    describe("between a subplot of axes and", () => {
      const BESIDE = {
        "a map": { mark: () => map({ panel: "beside" }), item: "[0,0]" },
        "a network's node": { mark: () => network({ panel: "beside" }), item: '[0,"Bo"]' },
        "a 3D chart": {
          mark: () =>
            point3d(table({ x: [0, 1], y: [1, 0], z: [0, 1] }), {
              x: "x",
              y: "y",
              z: "z",
              panel: "beside",
            }),
          item: undefined,
        },
      };

      it.each(
        (Object.keys(BESIDE) as (keyof typeof BESIDE)[]).flatMap((name) =>
          (["first", "second"] as const).map((when) => [name, when] as const),
        ),
      )("%s, whose finger lands %s, zooms the axes alone", async (name, when) => {
        const { mark, item } = BESIDE[name];
        chart = createChart(host, {
          interaction: { zoom: true, drag: name === "a network's node" },
          panels: panels([{ id: "beside" }, { id: "axes" }]),
          marks: [mark(), line(data(), { x: "t", y: "v", panel: "axes" })],
        });
        await loaded();
        const moves: unknown[] = [];
        chart.on("itemMove", (event) => moves.push(event));
        const [beside, axes] = ["beside", "axes"].map(
          (id) => chart.getPanels().find(({ key }) => key === id)!.plot,
        );
        const inside: Pixel = item
          ? pixelOf(item, "beside")
          : [beside!.x + beside!.width / 2, beside!.y + beside!.height / 2];
        // Far enough into the axes that the middle is over them.
        const far = (at: Pixel): Pixel => [at[0], 2 * (axes!.y + 5) - at[1]];
        const shown = () =>
          JSON.stringify([
            name === "a 3D chart"
              ? chart.getCamera({ panel: "beside" })
              : chart.getViewport({ panel: "beside" }),
            name === "a network's node" && pixelOf(item!, "beside"),
          ]);
        const [finger, other] = [11, 12];
        const at: Pixel = [inside[0] + 12, inside[1]];
        if (when === "first")
          answered([
            ["pointerdown", finger, inside],
            ["pointermove", finger, at],
            ["pointerdown", other, far(at)],
          ]);
        else
          answered([
            ["pointerdown", other, far(at)],
            ["pointerdown", finger, at],
          ]);
        const landed = shown();
        const before = chart.getViewport({ panel: "axes" });
        answered([
          ["pointermove", finger, [at[0] + 30, at[1]]],
          ["pointermove", finger, [at[0] + 60, at[1]]],
          ["pointermove", other, [far(at)[0] - 60, far(at)[1]]],
        ]);
        expect(chart.getViewport({ panel: "axes" })).not.toEqual(before);
        expect(shown()).toBe(landed);
        answered([
          ["pointerup", finger, [at[0] + 60, at[1]]],
          ["pointerup", other, [far(at)[0] - 60, far(at)[1]]],
        ]);
        expect(shown()).toBe(landed);
        expect(moves).toEqual([]);
        // Dragging it works again.
        answered([
          ["pointerdown", finger, inside],
          ["pointermove", finger, at],
          ["pointerup", finger, at],
        ]);
        expect(shown()).not.toBe(landed);
      });
    });

    it.each(planes)("ends a finger's pan of a %s where a second one lands", async (plane) => {
      await mount(plane, { zoom: true });
      const fitted = drawn();
      answered([
        ["pointerdown", 11, [140, 150]],
        ["pointermove", 11, [180, 150]],
        ["pointerdown", 12, [220, 150]],
      ]);
      expectPanned(fitted, [40, 0]);
      const panned = drawn();
      answered([
        ["pointermove", 11, [160, 150]],
        ["pointermove", 12, [240, 150]],
        ["pointerup", 11, [160, 150]],
        // The finger left moves nothing.
        ["pointermove", 12, [300, 200]],
        ["pointerup", 12, [300, 200]],
      ]);
      expectPinched(panned, 2, [200, 150]);
      // The next finger pans again.
      const zoomed = drawn();
      expect(drag(BACKGROUND)).toEqual(TAKEN);
      expectPanned(zoomed, UP.at(-1)!);
    });

    it.each(planes)("shows no tooltip while a %s is pinched", async (plane) => {
      await mount(plane, BOUND);
      const read: (string | undefined)[] = [];
      chart.on("hover", ({ inspection }) =>
        read.push((inspection as ItemInspection | undefined)?.key),
      );
      const { item } = PLANES[plane];
      const [x, y] = pixelOf(item);
      answered([
        ["pointerdown", 11, [x, y]],
        ["pointermove", 11, [x + 1, y]],
      ]);
      await frame();
      expect(read.at(-1)).toBe(item);
      answered([
        ["pointerdown", 12, [x + 61, y]],
        ["pointermove", 11, [x, y]],
      ]);
      await frame();
      expect(read.at(-1)).toBeUndefined();
      expect(chart.getViewport().x).not.toBeNull();
    });

    it("puts a node back, and drops a lasso, where a second finger lands", async () => {
      await mount("network", { zoom: true, drag: true });
      const moves: unknown[] = [];
      chart.on("itemMove", (event) => moves.push(event));
      const [x, y] = pixelOf(PLANES.network.item);
      const fitted = drawn();
      const spread = (down: Pixel): FingerEvent[] => [
        ["pointerdown", 12, [down[0] + 40, down[1]]],
        ["pointermove", 12, [down[0] + 80, down[1]]],
        ["pointerup", 12, [down[0] + 80, down[1]]],
        ["pointerup", 11, down],
      ];
      answered([
        ["pointerdown", 11, [x, y]],
        ["pointermove", 11, [x + 20, y]],
        ...spread([x + 20, y]),
      ]);
      expect(drawn().zoom / fitted.zoom).toBeCloseTo(2, 3);
      expect(moves).toEqual([]);
      expect(chart.getItemPositions()).toEqual({});

      chart.destroy();
      await mount("map", { zoom: true, brush: "lasso" });
      const at: Pixel = [120, 200];
      const along = loop(60).map(([dx, dy]): Pixel => [at[0] + dx, at[1] + dy]);
      answered([
        ["pointerdown", 11, at],
        ...along.map((to): FingerEvent => ["pointermove", 11, to]),
        ...spread(along.at(-1)!),
      ]);
      expect(drawn().zoom).toBeCloseTo(2, 3);
      expect(chart.selection).toBeNull();
    });

    it("leaves nodes a mouse moves to the page with the binding, not with pan: false", async () => {
      await mount("network", { ...BOUND, drag: true });
      const moves: unknown[] = [];
      chart.on("itemMove", (event) => moves.push(event));
      const { item } = PLANES.network;
      expect(left(pixelOf(item))).toEqual(SCROLLS);
      expect(drag(pixelOf(item))).toEqual(UNTOUCHED);
      expect(moves).toEqual([]);
      mouse(pixelOf(item), [[20, 20]]);
      expect(moves).toHaveLength(1);

      chart.update({ interaction: { zoom: true, pan: false, drag: true } });
      await loaded();
      expect(left(pixelOf(item))).toEqual([]);
      expect(drag(pixelOf(item))).toEqual(TAKEN);
      expect(moves).toHaveLength(2);
    });

    it("leaves a map a mouse lassos to the page with the binding, not with pan: false", async () => {
      await mount("map", { zoom: true, pan: false, brush: "lasso" });
      const at = pixelOf(PLANES.map.item);
      expect(left(at)).toEqual([]);
      expect(drag(at, loop(-60))).toEqual(TAKEN);
      const lassoed = chart.selection;
      expect(lasso().length).toBeGreaterThan(3);

      chart.update({ interaction: { ...BOUND, brush: "lasso" } });
      await loaded();
      expect(left(pixelOf(PLANES.map.item))).toEqual(SCROLLS);
      expect(drag(at, loop(60))).toEqual(UNTOUCHED);
      expect(chart.selection).toEqual(lassoed);
      expect(chart.getViewport()).toEqual(FITTED);
      mouse(at, loop(60));
      expect(lasso().length).toBeGreaterThan(3);
      expect(chart.selection).not.toEqual(lassoed);
    });

    it("leaves subplots to the page only where each, and the chart's own settings, do", async () => {
      const onMap = () => pixelOf("[0,0]", "map");
      const onNetwork = () => pixelOf('[1,"Bo"]', "network");
      await mountBoth(BOUND, { zoom: true });
      expect(left(onMap())).toEqual([]);
      expect(drag(onMap())).toEqual(UNTOUCHED);
      const at = onNetwork();
      const before = drawn("network");
      expect(drag(at)).toEqual(TAKEN);
      expectPanned(before, UP.at(-1)!, "network");
      expect(chart.getViewport({ panel: "map" })).toEqual(FITTED);

      // The chart's own settings count, though both subplots replace them.
      await mountBoth(BOUND, BOUND, { zoom: true });
      expect(left(onMap())).toEqual([]);
      expect(drag(onMap())).toEqual(UNTOUCHED);

      await mountBoth(BOUND, BOUND);
      for (const at of [onMap(), onNetwork()]) {
        expect(left(at)).toEqual(SCROLLS);
        expect(drag(at)).toEqual(UNTOUCHED);
      }
      for (const panel of ["map", "network"]) expect(chart.getViewport({ panel })).toEqual(FITTED);

      // Two fingers zoom the subplot between them, by its own settings.
      const fitted = drawn("network");
      pinch(onNetwork());
      expect(drawn("network").zoom / fitted.zoom).toBeCloseTo(4, 3);
      expect(chart.getViewport({ panel: "map" })).toEqual(FITTED);
      const pinches = { gesture: { type: "pinch" }, action: { type: "pageScroll" } } as const;
      await mountBoth({ zoom: true, bindings: [...BOUND.bindings, pinches] }, BOUND);
      pinch(onMap());
      expect(chart.getViewport({ panel: "map" })).toEqual(FITTED);
    });

    it("leaves a finger to the page and pinches x, over axes with the binding", async () => {
      chart = createChart(host, {
        interaction: { ...BOUND, zoom: "x" },
        x: { domain: [0, 100] },
        marks: [line(data(), { x: "t", y: "v" })],
      });
      await loaded();
      const [x, y] = middle(chart);
      expect(left([x, y])).toEqual(SCROLLS);
      expect(drag([x, y], [[-60, 0]])).toEqual(UNTOUCHED);
      expect(chart.getViewport()).toEqual(FITTED);
      pinch([x, y]);
      expect(span(chart)).toBeCloseTo(25, 3);
      const [lo, hi] = chart.getViewport().x!;
      expect((lo + hi) / 2).toBeCloseTo(50, 3);
      pinch([x, y], [40, 0], 1);
      expect(span(chart)).toBeCloseTo(25, 3);
      const { plot } = chart.getPanels()[0]!;
      expect(chart.getViewport().x![0]).toBeCloseTo(lo - (40 * 25) / plot.width, 3);
    });
  });

  // Real fingers need Chrome's DevTools protocol.
  describe.skipIf(server.browser !== "chromium")("by real fingers", () => {
    const fingers = (type: "touchStart" | "touchMove" | "touchEnd", at: readonly Pixel[] = []) =>
      cdp().send("Input.dispatchTouchEvent", {
        type,
        touchPoints: at.map(([x, y], id) => ({ id, x, y })),
      });

    /**
     * Moves fingers from pixels of the chart along `steps` and lifts them;
     * who took them, as the chart hears: the page cancels the pointers it
     * takes, and lets the others lift.
     */
    async function gesture(steps: readonly (readonly Pixel[])[]): Promise<"page" | "chart"> {
      const { root } = chart;
      for (const at of steps[0]!) hit(at);
      const origin = pageOrigin(root);
      const onPage = (at: readonly Pixel[]) =>
        at.map(([x, y]): Pixel => [origin.x + x, origin.y + y]);
      // The last of these events of each finger's pointer.
      const heard = ["pointerdown", "pointercancel", "pointerup"] as const;
      const last = new Map<number, string>();
      const hear = ({ pointerId, pointerType, type }: PointerEvent) => {
        if (pointerType === "touch") last.set(pointerId, type);
      };
      for (const type of heard) root.addEventListener(type, hear, { capture: true });
      let down = false;
      try {
        await fingers("touchStart", onPage(steps[0]!));
        down = true;
        for (const at of steps.slice(1)) await fingers("touchMove", onPage(at));
        // Held still before it lifts, a finger throws the page no further.
        await new Promise((resolve) => setTimeout(resolve, 100));
        await fingers("touchEnd");
        down = false;
        const ended = () => [...last.values()].filter((type) => type !== "pointerdown");
        await expect.poll(() => ended().length, { timeout: 5000 }).toBe(steps[0]!.length);
        // The page takes all the fingers or none.
        const [end, ...others] = new Set(last.values());
        expect(others).toEqual([]);
        return end === "pointercancel" ? "page" : "chart";
      } finally {
        for (const type of heard) root.removeEventListener(type, hear, { capture: true });
        if (down) await fingers("touchEnd");
      }
    }

    /** A finger moved from a pixel along `path`; whether the page scrolled, or the chart had it. */
    async function drag([x, y]: Pixel, path = UP): Promise<"page" | "chart"> {
      const start = window.scrollY;
      const scrolled = () => window.scrollY - start;
      const took = await gesture([[0, 0] as Pixel, ...path].map(([dx, dy]) => [[x + dx, y + dy]]));
      // A page waits a few pixels before it scrolls: half the way is enough.
      if (took === "page") await expect.poll(scrolled).toBeGreaterThan(-path.at(-1)![1] / 2);
      else expect(scrolled()).toBe(0);
      window.scrollTo(0, start);
      // The next finger lands on what the compositor shows.
      await frame();
      await frame();
      return took;
    }

    /**
     * Two fingers about a pixel, spread five times as far apart as their
     * middle moves by (dx, dy); whether the page zoomed, or the chart had them.
     */
    async function pinch(
      [x, y]: Pixel,
      [dx, dy]: Pixel = [0, 0],
      spread = 5,
    ): Promise<"page" | "chart"> {
      const page = window.top!.visualViewport!;
      const start = window.scrollY;
      expect(page.scale).toBe(1);
      try {
        const took = await gesture(
          [0, 1, 2, 3, 4].map((step) => {
            const by = 20 * (1 + (step / 4) * (spread - 1));
            const at = [x + (dx * step) / 4, y + (dy * step) / 4] as const;
            return [
              [at[0] - by, at[1]],
              [at[0] + by, at[1]],
            ];
          }),
        );
        if (took === "page") await expect.poll(() => page.scale).toBeGreaterThan(1.2);
        else {
          expect(page.scale).toBe(1);
          expect(window.scrollY).toBe(start);
        }
        return took;
      } finally {
        await cdp().send("Emulation.setPageScaleFactor", { pageScaleFactor: 1 });
        await expect.poll(() => page.scale).toBe(1);
      }
    }

    async function tap([x, y]: Pixel): Promise<void> {
      await fingers("touchStart", [[x, y]]);
      await fingers("touchEnd");
    }

    it.each(cases)("scrolls the page past a %s with %s, while taps zoom it", (plane, way) =>
      throughout(
        plane,
        PAST[way],
        async (at, where) => {
          expect(await drag(at), where).toBe("page");
        },
        async (pressed) => {
          const { x, y } = pageOrigin(pressed);
          // A touch that finds the buttons hidden shows them, and focuses the chart.
          if (pressed.closest<HTMLElement>("[role=toolbar]")!.style.opacity === "0") {
            await tap([x + 12, y + 12]);
            await expect.poll(() => document.activeElement).toBe(chart.root);
          }
          await tap([x + 12, y + 12]);
        },
      ),
    );

    it.each(cases)("zooms and pans a %s with two fingers, with %s", async (plane, way) => {
      await mount(plane, PAST[way]);
      const fitted = drawn();
      expect(await pinch([140, 120])).toBe("chart");
      expectPinched(fitted, 5, [140, 120]);
      const zoomed = drawn();
      expect(await pinch([200, 180], [20, -100], 1)).toBe("chart");
      expectPanned(zoomed, [20, -100]);
      // One still scrolls the page.
      const panned = chart.getViewport();
      expect(await drag(BACKGROUND)).toBe("page");
      expect(chart.getViewport()).toEqual(panned);
    });

    it.each(planes)("zooms the page over a %s whose pinches are the page's", async (plane) => {
      const pinches = { gesture: { type: "pinch" }, action: { type: "pageScroll" } } as const;
      await mount(plane, { zoom: true, bindings: [...BOUND.bindings, pinches] });
      expect(await pinch([200, 150])).toBe("page");
      expect(chart.getViewport()).toEqual(FITTED);
    });

    it("zooms and pans an axis with two fingers, and scrolls the page with one", async () => {
      chart = createChart(host, {
        interaction: { ...BOUND, zoom: "x" },
        x: { domain: [0, 100] },
        marks: [line(data(), { x: "t", y: "v" })],
      });
      await loaded();
      const at = middle(chart);
      expect(await drag(at)).toBe("page");
      expect(chart.getViewport()).toEqual(FITTED);
      expect(await pinch(at)).toBe("chart");
      expect(span(chart)).toBeCloseTo(20, 1);
      const [lo] = chart.getViewport().x!;
      expect(await pinch(at, [40, 0], 1)).toBe("chart");
      expect(span(chart)).toBeCloseTo(20, 1);
      expect(chart.getViewport().x![0]).toBeLessThan(lo);
    });

    it.each(planes)("leaves the page where it is over a %s that only zooms", async (plane) => {
      await mount(plane, { zoom: true });
      const at = pixelOf(PLANES[plane].item);
      const before = drawn();
      expect(await drag(at)).toBe("chart");
      expectPanned(before, UP.at(-1)!);
      const panned = drawn();
      expect(await pinch([200, 150])).toBe("chart");
      expectPinched(panned, 5, [200, 150]);
    });

    it.each(planes)("pinches a %s a finger was panning, past the chart's edges", async (plane) => {
      await mount(plane, { zoom: true });
      const { root } = chart;
      const origin = pageOrigin(root);
      const at = (...pixels: Pixel[]) =>
        pixels.map(([x, y]): Pixel => [origin.x + x, origin.y + y]);
      const ended: string[] = [];
      for (const type of ["pointerup", "pointercancel"] as const)
        root.addEventListener(type, () => ended.push(type));
      const [x, y] = pixelOf(PLANES[plane].item);
      const fitted = drawn();
      await fingers("touchStart", at([x, y]));
      await fingers("touchMove", at([x + 20, y]));
      await fingers("touchMove", at([x + 40, y]));
      await expect.poll(() => chart.getViewport().x).not.toBeNull();
      await frame();
      expectPanned(fitted, [40, 0]);
      const panned = drawn();
      // The second lands 60 pixels below; the first goes on past the chart's top.
      const second: Pixel = [x + 40, y + 60];
      expect(hit(second).closest("button")).toBeNull();
      await fingers("touchStart", at([x + 40, y], second));
      for (const up of [60, 120, 180, 240])
        await fingers("touchMove", at([x + 40, y - up], second));
      expect(y - 240, "past the top").toBeLessThan(0);
      await fingers("touchEnd");
      await expect.poll(() => ended).toEqual(["pointerup", "pointerup"]);
      expectPinched(panned, 5, [x + 40, y + 30], [x + 40, y - 90]);
      // And one finger pans again.
      const zoomed = drawn();
      expect(await drag(BACKGROUND)).toBe("chart");
      expectPanned(zoomed, UP.at(-1)!);
    });

    it.each(cases)("shows the buttons of a %s with %s at a tap", async (plane, way) => {
      await mount(plane, PAST[way]);
      const toolbar = chart.root.querySelector<HTMLElement>("[role=toolbar]")!;
      expect(toolbar.style.opacity).toBe("0");
      const { x, y } = pageOrigin(chart.root);
      await tap([x + BACKGROUND[0], y + BACKGROUND[1]]);
      // They stay once the finger has left, as the tap gives the chart the focus.
      await expect.poll(() => document.activeElement).toBe(chart.root);
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(toolbar.style.opacity).toBe("1");
    });

    it("scrolls the page past nodes that drag with the binding, not with pan: false", async () => {
      await mount("network", { ...BOUND, drag: true });
      const moves: unknown[] = [];
      chart.on("itemMove", (event) => moves.push(event));
      const { item } = PLANES.network;
      expect(await drag(pixelOf(item))).toBe("page");
      expect(moves).toEqual([]);
      chart.update({ interaction: { zoom: true, pan: false, drag: true } });
      await loaded();
      expect(await drag(pixelOf(item))).toBe("chart");
      expect(moves).toHaveLength(1);
    });

    it("scrolls the page past a map that lassos with the binding, not with pan: false", async () => {
      await mount("map", { zoom: true, pan: false, brush: "lasso" });
      const { item } = PLANES.map;
      expect(await drag(pixelOf(item), loop(-60))).toBe("chart");
      const lassoed = chart.selection;
      expect(lasso().length).toBeGreaterThan(3);
      chart.update({ interaction: { ...BOUND, brush: "lasso" } });
      await loaded();
      expect(await drag(pixelOf(item))).toBe("page");
      expect(chart.selection).toEqual(lassoed);
      expect(chart.getViewport()).toEqual(FITTED);
    });

    it("scrolls the page past a subplot only where its neighbor leaves it touches too", async () => {
      await mountBoth(BOUND, { zoom: true });
      expect(await drag(pixelOf("[0,0]", "map"))).toBe("chart");
      expect(chart.getViewport({ panel: "map" })).toEqual(FITTED);
      await mountBoth(BOUND, BOUND);
      expect(await drag(pixelOf("[0,0]", "map"))).toBe("page");
      expect(await drag(pixelOf('[1,"Bo"]', "network"))).toBe("page");
    });
  });
});
