// A chart whose canvas the browser gives no 2D context (too many canvases on
// the page, a lost context) says so: a "render-failed" error where hosts
// hear of frames that fail, once until a frame paints, and in its place.
// Exports, which do not draw on the chart's canvas, go on.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fromMatrix } from "../../src/data/matrix.ts";
import { table } from "../../src/data/table.ts";
import { type ChartOptions, createChart } from "../../src/dom/chart.ts";
import type { Chart } from "../../src/dom/handle.ts";
import { renderToImage } from "../../src/image.ts";
import { geopoint } from "../../src/marks/geopoint.ts";
import { heatmap } from "../../src/marks/heatmap.ts";
import { line } from "../../src/marks/line.ts";
import type { ChartMark } from "../../src/marks/mark.ts";
import { point } from "../../src/marks/point.ts";
import { point3d } from "../../src/marks/point3d.ts";
import { panels } from "../../src/model/panels.ts";
import { ChartError } from "../../src/spec/errors.ts";
import { onPage, refuseContexts } from "../helpers/contexts.ts";

let host: HTMLDivElement;
let give: (() => void) | undefined;
const charts: Chart[] = [];

beforeEach(() => {
  host = document.createElement("div");
  host.style.cssText = "width:600px;height:300px";
  document.body.append(host);
});

afterEach(() => {
  give?.();
  give = undefined;
  for (const chart of charts.splice(0)) chart.destroy();
  host.remove();
  vi.restoreAllMocks();
});

const refuse = (...which: Parameters<typeof refuseContexts>) => {
  give = refuseContexts(...which);
};
const mount = (options: ChartOptions) => {
  const chart = createChart(host, { animation: false, ...options });
  charts.push(chart);
  return chart;
};
const alert = () => host.querySelector<HTMLElement>('[role="alert"]');
const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
const canvasOf = (chart: Chart) => chart.root.querySelector("canvas")!;
const pixelsOf = (chart: Chart) => {
  const canvas = canvasOf(chart);
  return canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height).data;
};
/** What marks are drawn in here, like nothing else of a chart. */
const INK = "#ff00c8";
/** Whether the chart's canvas shows marks drawn in `INK`. */
const inked = (chart: Chart) => {
  const data = pixelsOf(chart);
  for (let i = 0; i < data.length; i += 4)
    if (data[i]! > 230 && data[i + 1]! < 25 && Math.abs(data[i + 2]! - 200) < 25) return true;
  return false;
};
/** The share of the chart's canvas painted in another color than its white background. */
const painted = (chart: Chart) => {
  const data = pixelsOf(chart);
  let count = 0;
  for (let i = 0; i < data.length; i += 4)
    if (data[i]! + data[i + 1]! + data[i + 2]! < 3 * 255) count++;
  return count / (data.length / 4);
};
const axisTexts = (chart: Chart) =>
  [...chart.root.querySelectorAll("svg text")].map((node) => node.textContent);

const rows = (n: number) =>
  table({
    x: Float64Array.from({ length: n }, (_, i) => i),
    y: Float64Array.from({ length: n }, (_, i) => Math.sin(i / 40)),
  });
type Rows = ReturnType<typeof rows>;
const XY = { x: "x", y: "y" } as const;
const LOST = {
  name: "ChartError",
  code: "render-failed",
  phase: "render",
  path: "renderer",
  message: 'renderer: no 2D canvas context; use "svg"',
};
const IMAGE_LOST = { ...LOST, message: `${LOST.message} with at most 4,096 cells in view` };

/** A chart of a line of `values` in \`INK\` on a canvas. */
const lineChart = (values: Rows, options: Partial<ChartOptions> = {}) =>
  mount({
    renderer: "canvas",
    marks: [line(values, { x: "x", y: "y", stroke: INK })],
    ...options,
  });

// First on their page: no chart has loaded the code that hears input, nor the guide compiler.
it("a chart whose context is lost and given back as its input's code loads tells of it and draws again", async () => {
  const errors: ChartError[] = [];
  const chart = lineChart(rows(50), { onError: (error) => errors.push(error) });
  const canvas = canvasOf(chart);
  const context = canvas.getContext("2d")!;
  let lost = true;
  Object.assign(context, { isContextLost: () => lost });
  canvas.dispatchEvent(new Event("contextlost"));
  context.clearRect(0, 0, canvas.width, canvas.height);
  lost = false;
  canvas.dispatchEvent(new Event("contextrestored"));
  expect(errors).toEqual([expect.objectContaining(LOST)]);
  await frame();
  await frame();
  expect(inked(chart)).toBe(true);
  expect(alert()).toBeNull();
  await chart.loading;
  expect(errors).toHaveLength(1);
});

it("a chart exported before its first frame rejects ready where that frame has no context", async () => {
  refuse();
  const errors: ChartError[] = [];
  const chart = lineChart(rows(50), {
    x: { ticks: { every: 10 } },
    onError: (error) => errors.push(error),
  });
  expect(chart.drawnRevision).toBeUndefined();
  chart.setCovered(true);
  chart.update({ x: {} });
  expect(chart.toSVG()).toContain(INK);
  expect(errors).toEqual([expect.objectContaining({ ...LOST, fatal: true })]);
  await expect(chart.ready).rejects.toBe(errors[0]);
  await chart.loading;
  chart.setCovered(false);
  await frame();
  await frame();
  expect(errors).toHaveLength(1);
});

describe("a chart whose canvas gets no 2D context", () => {
  // As many points as the automatic renderer paints on a canvas, and a line told to.
  const cases = [
    ["scatter", () => rows(6000), "auto", (values) => point(values, { ...XY, fill: INK })],
    ["line", () => rows(50), "canvas", (values) => line(values, { ...XY, stroke: INK })],
  ] satisfies [string, () => Rows, "auto" | "canvas", (values: Rows) => ChartMark][];
  for (const [name, data, renderer, mark] of cases)
    it(`tells of a ${name} once until a frame paints, and rejects ready`, async () => {
      refuse();
      const values = data();
      const errors: ChartError[] = [];
      const heard: ChartError[] = [];
      const chart = mount({
        renderer,
        marks: [mark(values)],
        onError: (error) => errors.push(error),
      });
      chart.on("error", ({ error }) => heard.push(error));
      expect(errors).toEqual([expect.objectContaining({ ...LOST, fatal: true })]);
      await expect(chart.ready).rejects.toBe(errors[0]);
      const box = alert()!;
      expect(box.textContent).toBe(`Chart could not be rendered\n${errors[0]!.message}`);
      expect(getComputedStyle(chart.root).visibility).toBe("hidden");

      // Later frames try again, and say nothing new.
      host.style.width = "500px";
      chart.render();
      values.append({ x: [6001], y: [2] });
      chart.render();
      chart.update({ title: "Waves" });
      await frame();
      await frame();
      expect(errors).toHaveLength(1);
      expect(heard).toEqual([]);
      expect(alert()).toBe(box);

      give!();
      chart.render();
      expect(inked(chart)).toBe(true);
      expect(alert()).toBeNull();
      expect(getComputedStyle(chart.root).visibility).toBe("visible");

      // Lost again, with the same data and options: told again, to both.
      refuse();
      host.style.width = "550px";
      chart.render();
      chart.render();
      expect(errors).toHaveLength(2);
      expect(errors[1]).toMatchObject({ ...LOST, fatal: true });
      expect(heard).toEqual([errors[1]]);
      expect(alert()!.textContent).toContain(errors[1]!.message);

      give!();
      values.append({ x: [6002], y: [2] });
      await frame();
      await frame();
      expect(inked(chart)).toBe(true);
      expect(alert()).toBeNull();
      expect(errors).toHaveLength(2);
    });

  it("is heard by an error listener alone, and by the console with nobody listening", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const values = rows(50);
    const options: ChartOptions = {
      renderer: "canvas",
      marks: [line(values, { x: "x", y: "y" })],
    };
    const chart = mount(options);
    await chart.ready;
    const heard: ChartError[] = [];
    const stop = chart.on("error", ({ error }) => heard.push(error));
    refuse();
    values.append({ x: [50], y: [0] });
    chart.render();
    chart.render();
    expect(heard).toEqual([expect.objectContaining(LOST)]);
    expect(logged).not.toHaveBeenCalled();
    give!();
    chart.render();
    stop();
    refuse();
    chart.render();
    values.append({ x: [51], y: [0] });
    chart.render();
    expect(heard).toHaveLength(1);
    expect(logged.mock.calls).toEqual([[expect.objectContaining(LOST)]]);
    // The first frame's too.
    logged.mockClear();
    mount(options);
    expect(logged.mock.calls).toEqual([[expect.objectContaining(LOST)]]);
  });

  it("tells of a context as it is lost, and draws again once the browser gives it back", async () => {
    const errors: ChartError[] = [];
    const chart = lineChart(rows(50), { onError: (error) => errors.push(error) });
    await chart.ready;
    await chart.loading;
    await frame();
    const canvas = canvasOf(chart);
    let lost = true;
    Object.assign(canvas.getContext("2d")!, { isContextLost: () => lost });
    // Nothing else draws the chart.
    canvas.dispatchEvent(new Event("contextlost"));
    await frame();
    await frame();
    expect(errors).toEqual([expect.objectContaining(LOST)]);
    expect(alert()).not.toBeNull();
    lost = false;
    canvas.getContext("2d")!.clearRect(0, 0, canvas.width, canvas.height);
    canvas.dispatchEvent(new Event("contextrestored"));
    await frame();
    await frame();
    expect(inked(chart)).toBe(true);
    expect(alert()).toBeNull();
    expect(errors).toHaveLength(1);
  });

  it("no longer hears of a canvas it let go of, nor of any once destroyed", async () => {
    const listeners: [string, unknown, unknown][] = [];
    const { addEventListener, removeEventListener } = EventTarget.prototype;
    vi.spyOn(EventTarget.prototype, "addEventListener").mockImplementation(function (
      this: EventTarget,
      ...args
    ) {
      if (args[0].startsWith("context") && args[0] !== "contextmenu")
        listeners.push([args[0], this, args[1]]);
      addEventListener.apply(this, args);
    });
    vi.spyOn(EventTarget.prototype, "removeEventListener").mockImplementation(function (
      this: EventTarget,
      ...args
    ) {
      const at = listeners.findIndex(
        ([type, target, listener]) => type === args[0] && target === this && listener === args[1],
      );
      if (at >= 0) listeners.splice(at, 1);
      removeEventListener.apply(this, args);
    });
    const chart = lineChart(rows(50));
    await chart.ready;
    await chart.loading;
    await frame();
    const canvas = canvasOf(chart);
    expect(listeners.map(([type]) => type).sort()).toEqual(["contextlost", "contextrestored"]);
    chart.update({ renderer: "svg" });
    chart.render();
    const drawn: number[] = [];
    chart.on("render", ({ revision }) => drawn.push(revision));
    canvas.dispatchEvent(new Event("contextlost"));
    canvas.dispatchEvent(new Event("contextrestored"));
    await frame();
    await frame();
    expect(drawn).toEqual([]);
    chart.destroy();
    expect(listeners).toEqual([]);
  });

  it("throws with errorMode throw, and once drawn, draws on without its plot", async () => {
    refuse();
    const values = rows(50);
    const errors: ChartError[] = [];
    const options: ChartOptions = {
      renderer: "canvas",
      errorMode: "throw",
      marks: [line(values, { x: "x", y: "y", stroke: INK })],
      onError: (error) => errors.push(error),
    };
    expect(() => mount(options)).toThrow(expect.objectContaining(LOST));
    expect(host.childElementCount).toBe(0);
    expect(errors).toEqual([]);

    give!();
    const chart = mount(options);
    await chart.ready;
    const rendered: number[] = [];
    chart.on("render", ({ revision }) => rendered.push(revision));
    refuse();
    values.append({ x: [900], y: [0] });
    chart.render();
    chart.render();
    // Its axes, legend, and input follow the data: nothing keeps the chart itself from drawing.
    expect(errors).toEqual([expect.objectContaining({ ...LOST, fatal: false })]);
    expect(axisTexts(chart)).toContain("800");
    expect(rendered).toHaveLength(2);
    expect(alert()).toBeNull();
    expect(getComputedStyle(chart.root).visibility).toBe("visible");
    give!();
    chart.render();
    expect(inked(chart)).toBe(true);
    refuse();
    chart.render();
    expect(errors).toHaveLength(2);
    // Back in SVG, a frame needs no canvas.
    chart.update({ renderer: "svg" });
    chart.render();
    expect(chart.root.querySelector("canvas")).toBeNull();
    chart.update({ renderer: "canvas" });
    chart.render();
    expect(errors).toHaveLength(3);
  });

  it("tells of the next loss after a frame a listener drew whole", async () => {
    const heard: string[] = [];
    const chart = lineChart(rows(50), {
      errorMode: "throw",
      onError: (error) => heard.push(error.code),
    });
    await chart.ready;
    await chart.loading;
    await frame();
    refuse();
    let once = true;
    chart.on("render", () => {
      heard.push("render");
      if (!once) return;
      once = false;
      chart.update({ renderer: "svg" });
      chart.render();
    });
    chart.render();
    // The frame that lacked its context, told of it, then the one the listener drew.
    expect(heard).toEqual(["render", "render-failed", "render"]);
    chart.update({ renderer: "canvas" });
    chart.render();
    expect(heard.slice(3)).toEqual(["render", "render-failed"]);
  });

  it("does not take the place of what a drawing throws, which fails the frame", async () => {
    const chart = lineChart(rows(50), { errorMode: "throw" });
    await chart.ready;
    const errors: ChartError[] = [];
    chart.on("error", ({ error }) => errors.push(error));
    const context = canvasOf(chart).getContext("2d")!;
    const own = new ChartError({ code: "render-failed", path: "renderer", message: "own" });
    for (const thrown of [
      0,
      undefined,
      Object.assign(new Error("no"), { path: "renderer" }),
      own,
    ]) {
      const stroke = vi.spyOn(context, "stroke").mockImplementation(() => {
        throw thrown;
      });
      chart.update({ title: `Thrown ${errors.length}` });
      chart.render();
      stroke.mockRestore();
    }
    expect(errors.map(({ code, fatal }) => [code, fatal])).toEqual(
      Array(4).fill(["render-failed", true]),
    );
    expect(errors[0]!.message).toBe("0");
    expect(errors[3]).toBe(own);
  });

  it("takes the view a synced chart shares with a chart whose next frame lacks its context", async () => {
    const synced = { interaction: { zoom: "x", sync: { viewport: "lost" } } } as const;
    const other = document.createElement("div");
    other.style.cssText = host.style.cssText;
    document.body.append(other);
    const errors: ChartError[] = [];
    try {
      const [chart, sender] = [host, other].map((element) =>
        createChart(element, {
          renderer: element === host ? "canvas" : "svg",
          marks: [line(rows(50), { x: "x", y: "y", stroke: INK })],
          onError: (error) => errors.push(error),
          ...synced,
        }),
      ) as [Chart, Chart];
      charts.push(chart, sender);
      await Promise.all([chart.ready, sender.ready]);
      refuse((canvas) => host.contains(canvas as Node));
      chart.update({ title: "Waves" });
      sender.setViewport([10, 20]);
      expect(errors).toEqual([expect.objectContaining(LOST)]);
      expect(chart.getViewport()).toEqual(sender.getViewport());
    } finally {
      other.remove();
    }
  });

  it("shows another failure in its place, then itself again", async () => {
    const values = table({ x: [0, 1], y: [1, 2], kind: ["a", "a"], g: ["p", "p"] });
    const codes: string[] = [];
    const chart = mount({
      renderer: "canvas",
      marks: [
        line(values, { x: "x", y: "y", series: "g", style: { by: { field: "kind", map: {} } } }),
      ],
      onError: (error) => codes.push(error.code),
    });
    await chart.ready;
    // What loads after the first frame draws no other later.
    await chart.loading;
    await frame();
    refuse();
    chart.render();
    values.append({ x: [2], y: [3], kind: ["b"], g: ["p"] });
    chart.render();
    expect(codes).toEqual(["render-failed", "series-varies"]);
    expect(alert()!.textContent).toContain('changes within series "p"');
    values.reset({ x: [0, 1], y: [1, 2], kind: ["a", "a"], g: ["p", "p"] });
    chart.render();
    chart.render();
    expect(codes).toEqual(["render-failed", "series-varies", "render-failed"]);
    expect(alert()!.textContent).toContain(LOST.message);

    // An update refused meanwhile is told, and a hover, which draws no frame, tells nothing after it.
    expect(chart.update({ animation: { duration: -1 } })).toBe(false);
    expect(codes.slice(3)).toEqual(["invalid-option"]);
    const { left, top } = chart.root.getBoundingClientRect();
    chart.root.dispatchEvent(
      new PointerEvent("pointermove", { bubbles: true, clientX: left + 300, clientY: top + 150 }),
    );
    await frame();
    await frame();
    expect(codes).toHaveLength(4);
  });

  it("tells of a layout that does not fit and of its canvas in turn, at the same data and options", async () => {
    const codes: string[] = [];
    const chart = mount({
      renderer: "canvas",
      panels: panels([{ id: "a" }, { id: "b" }]),
      marks: ["a", "b"].map((panel) => line(rows(50), { x: "x", y: "y", panel })),
      onError: (error) => codes.push(error.code),
    });
    await chart.ready;
    refuse();
    const shown: boolean[] = [];
    for (const width of [50, 600, 50, 600, 500]) {
      host.style.width = `${width}px`;
      chart.render();
      shown.push(alert()!.textContent!.includes(LOST.message));
    }
    expect(shown).toEqual([false, true, false, true, true]);
    expect(codes).toEqual(["layout-failed", "render-failed", "layout-failed", "render-failed"]);
  });

  it("tells of a street map's canvas lost before its tiles came, and paints them once given back", async () => {
    const errors: ChartError[] = [];
    const chart = mount({
      renderer: "canvas",
      basemap: { tiles: "/tiles/light/{z}/{x}/{y}{r}.png", attribution: { text: "Test tiles" } },
      marks: [
        geopoint(table({ lon: [15.9665, 16.4378], lat: [45.8131, 43.5076] }), {
          longitude: "lon",
          latitude: "lat",
          fill: INK,
          fillOpacity: 1,
        }),
      ],
      onError: (error) => errors.push(error),
    });
    refuse();
    await expect.poll(() => errors.length).toBe(1);
    expect(errors[0]).toMatchObject(LOST);
    give!();
    chart.render();
    expect(alert()).toBeNull();
    expect(inked(chart)).toBe(true);
    expect(errors).toHaveLength(1);
  });
});

describe("a heatmap's image without a 2D context", () => {
  const side = 200;
  const field = fromMatrix(
    {
      x: Array.from({ length: side }, (_, i) => i),
      y: Array.from({ length: side }, (_, i) => i),
      z: Float64Array.from({ length: side * side }, (_, i) => i % 97),
    },
    { x: "x", y: "y" },
  );
  // The same cells over twice the range.
  const doubled = fromMatrix(
    {
      x: Array.from({ length: side }, (_, i) => 2 * i),
      y: Array.from({ length: side }, (_, i) => 2 * i),
      z: Float64Array.from({ length: side * side }, (_, i) => i % 97),
    },
    { x: "x", y: "y" },
  );

  it("tells of the image a canvas chart lacks, and paints it once given back", async () => {
    // The chart's canvas has its context; the one holding the heatmap's pixels none.
    refuse((canvas) => canvas instanceof OffscreenCanvas);
    const errors: ChartError[] = [];
    const chart = mount({
      renderer: "canvas",
      marks: [heatmap(field, { x: "x", y: "y", color: "z" })],
      onError: (error) => errors.push(error),
    });
    await expect(chart.ready).rejects.toBe(errors[0]);
    chart.render();
    expect(errors).toEqual([expect.objectContaining({ ...IMAGE_LOST, fatal: true })]);
    expect(alert()).not.toBeNull();
    give!();
    chart.render();
    expect(alert()).toBeNull();
    expect(painted(chart)).toBeGreaterThan(0.5);
    expect(errors).toHaveLength(1);
  });

  it("leaves out only the image, drawing the rest of the frame", async () => {
    for (const renderer of ["canvas", "svg"] as const) {
      const errors: ChartError[] = [];
      const revisions: number[] = [];
      const marks = (values = field) => [
        heatmap(values, { x: "x", y: "y", color: "z" }),
        line(rows(50), { x: "x", y: "x", stroke: INK }),
      ];
      const chart = mount({
        renderer,
        errorMode: "throw",
        title: "Before",
        legend: true,
        marks: marks(),
        onError: (error) => errors.push(error),
      });
      await chart.ready;
      chart.on("render", ({ revision }) => revisions.push(revision));
      const images = () => chart.root.querySelectorAll("image").length;
      expect(images()).toBe(renderer === "svg" ? 1 : 0);
      refuse((canvas) => !onPage(canvas));
      chart.update({ title: "After", marks: marks(doubled) });
      chart.render();
      expect(errors).toEqual([expect.objectContaining({ ...IMAGE_LOST, fatal: false })]);
      expect(images()).toBe(0);
      if (renderer === "canvas") {
        expect(painted(chart)).toBeLessThan(0.1);
        expect(inked(chart)).toBe(true);
      } else expect(chart.root.innerHTML).toContain(`stroke="${INK}"`);
      expect(axisTexts(chart)).toEqual(expect.arrayContaining(["After", "300"]));
      expect(axisTexts(chart)).not.toContain("Before");
      expect(revisions).toEqual([chart.revision]);
      chart.setViewport([0, 40]);
      chart.render();
      expect(axisTexts(chart)).toContain("40");
      expect(errors).toHaveLength(1);
      give!();
      chart.setViewport(null);
      chart.render();
      if (renderer === "svg") expect(images()).toBe(1);
      else expect(painted(chart)).toBeGreaterThan(0.5);
      expect(errors).toHaveLength(1);
      chart.destroy();
    }
  });

  it("is encoded in the chart's own document", async () => {
    const page = document.createElement("iframe");
    page.style.cssText = "width:640px;height:340px";
    host.append(page);
    const inside = page.contentDocument!.createElement("div");
    inside.style.cssText = "width:600px;height:300px";
    page.contentDocument!.body.append(inside);
    // This page's canvases have no context; the frame's do.
    refuse(() => true);
    const chart = createChart(inside, {
      renderer: "svg",
      marks: [heatmap(field, { x: "x", y: "y", color: "z" })],
    });
    charts.push(chart);
    await chart.ready;
    expect(chart.root.querySelector("image")!.getAttribute("href")).toMatch(/^data:image\/png/);
    expect(chart.toSVG()).toContain("data:image/png");
  });

  it("fails exports of an SVG chart, PNG as a promise", async () => {
    const chart = mount({
      renderer: "svg",
      marks: [heatmap(field, { x: "x", y: "y", color: "z" })],
    });
    await chart.ready;
    refuse(() => true);
    expect(() => chart.toSVG()).toThrow(expect.objectContaining(IMAGE_LOST));
    const png = chart.toPNG();
    await expect(png).rejects.toBeInstanceOf(ChartError);
    await expect(png).rejects.toMatchObject(IMAGE_LOST);
    await expect(renderToImage(chart)).rejects.toMatchObject(IMAGE_LOST);
    // The chart, drawn before, needed no canvas.
    expect(alert()).toBeNull();
    give!();
    expect(chart.toSVG()).toContain("data:image/png");
  });
});

it("subplots of 3D points draw without the canvas that keeps them, and keep them again", async () => {
  const cloud = table({ x: [0, 1, 2, 3], y: [3, 2, 1, 0], z: [0, 1, 2, 3] });
  const errors: ChartError[] = [];
  const chart = mount({
    renderer: "canvas",
    panels: panels([{ id: "a" }, { id: "b" }]),
    marks: ["a", "b"].map((panel) => point3d(cloud, { x: "x", y: "y", z: "z", fill: INK, panel })),
    onError: (error) => errors.push(error),
  });
  await chart.loading;
  const copied = vi.spyOn(canvasOf(chart).getContext("2d")!, "drawImage");
  const kept = () => {
    copied.mockClear();
    chart.render();
    expect(inked(chart)).toBe(true);
    return copied.mock.calls.map(([canvas]) => canvas as HTMLCanvasElement);
  };
  const canvases = kept();
  expect(canvases).toHaveLength(2);
  for (const canvas of canvases) {
    Object.assign(canvas.getContext("2d")!, { isContextLost: () => true });
    canvas.getContext("2d")!.clearRect(0, 0, canvas.width, canvas.height);
  }
  expect(kept()).toEqual([]);
  for (const canvas of canvases) {
    Object.assign(canvas.getContext("2d")!, { isContextLost: () => false });
    canvas.dispatchEvent(new Event("contextrestored"));
  }
  expect(kept()).toEqual(canvases);
  expect(errors).toEqual([]);
});

describe("exports without a 2D context", () => {
  it("write SVG of a chart that cannot paint, with what is pending, and tell of it", async () => {
    refuse();
    const values = rows(50);
    const errors: ChartError[] = [];
    const chart = lineChart(values, { onError: (error) => errors.push(error) });
    expect(errors).toHaveLength(1);
    values.append({ x: [900], y: [0] });
    expect(chart.toSVG()).toContain(">800<");
    await frame();
    await frame();
    expect(errors).toHaveLength(1);
    expect(alert()).not.toBeNull();

    // A canvas lost as an export draws is told of once the export is made,
    // even one given back before the next frame.
    give!();
    chart.render();
    refuse();
    values.append({ x: [1900], y: [0] });
    expect(chart.toSVG()).toContain(">1,800<");
    expect(errors).toHaveLength(2);
    expect(errors[1]).toMatchObject({ ...LOST, fatal: true });
    expect(alert()).not.toBeNull();
    give!();
    chart.render();
    expect(alert()).toBeNull();
    expect(errors).toHaveLength(2);
  });

  it("show the view of a panel set before any frame painted", async () => {
    refuse();
    const chart = mount({
      renderer: "canvas",
      panels: panels([{ id: "a" }, { id: "b" }]),
      marks: ["a", "b"].map((panel) => line(rows(50), { x: "x", y: "y", panel })),
      onError: () => {},
    });
    expect(chart.toSVG()).not.toContain(">0.2<");
    chart.setViewport([0, 1], { panel: "a" });
    expect(chart.getViewport({ panel: "a" }).x).toEqual([0, 1]);
    expect(chart.toSVG()).toContain(">0.2<");
  });

  it("reject PNG with a render failure", async () => {
    const chart = mount({ marks: [line(rows(50), { x: "x", y: "y" })] });
    await chart.ready;
    refuse(() => true);
    const png = await chart.toPNG().then(
      () => undefined,
      (error: unknown) => error,
    );
    expect(png).toBeInstanceOf(ChartError);
    expect(png).toMatchObject({
      code: "render-failed",
      phase: "render",
      message:
        "toPNG: the browser gave no canvas of 600 by 300 pixels to draw the chart on; lower the dpi or the size",
    });
    await expect(renderToImage(chart)).rejects.toMatchObject({
      code: "render-failed",
      phase: "render",
    });
  });
});
