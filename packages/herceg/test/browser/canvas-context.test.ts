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
  // On white, which `painted` counts from.
  const chart = createChart(host, { theme: "light", animation: false, ...options });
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
  const draws = () => {
    chart.render();
    expect(inked(chart)).toBe(true);
  };
  draws();
  // The canvases that keep the subplots.
  const canvases = copied.mock.calls.map(([canvas]) => canvas as HTMLCanvasElement);
  expect(canvases).toHaveLength(2);
  for (const canvas of canvases) {
    Object.assign(canvas.getContext("2d")!, { isContextLost: () => true });
    canvas.getContext("2d")!.clearRect(0, 0, canvas.width, canvas.height);
  }
  draws();
  for (const canvas of canvases) {
    Object.assign(canvas.getContext("2d")!, { isContextLost: () => false });
    canvas.dispatchEvent(new Event("contextrestored"));
  }
  draws();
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
