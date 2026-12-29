// Point series the GPU draws together and copies once (render/canvas.ts,
// render/webgl.ts): over and under everything else as when each is copied alone.
import { afterEach, describe, expect, it, vi } from "vitest";
import { col } from "../../src/data/expr.ts";
import { selectionStore, selectWhere } from "../../src/data/selection.ts";
import { table } from "../../src/data/table.ts";
import { type Chart, type ChartOptions, createChart } from "../../src/dom/chart.ts";
import { estimateText } from "../../src/layout/text.ts";
import { line } from "../../src/marks/line.ts";
import { point } from "../../src/marks/point.ts";
import { facet } from "../../src/model/facet.ts";
import { rowSelection } from "../../src/model/row-selection.ts";
import { paintCanvas } from "../../src/render/canvas.ts";
import { cloudPainter } from "../../src/render/webgl.ts";
import type { CloudPainter, PointGeometry, Scene } from "../../src/scene/scene.ts";
import { modelOf } from "./helpers.ts";
import { hasWebGL2 } from "./webgl.ts";

let chart: Chart | undefined;
afterEach(() => {
  // Left on the page, later charts would be out of view, where nothing is drawn again.
  const host = chart?.root.parentElement;
  chart?.destroy();
  host?.remove();
  chart = undefined;
  vi.restoreAllMocks();
});

/** `series` series of `each` points, some at one place, the third of values no float32 holds. */
function scatter(series: number, each = 1000, overflowing = false) {
  const n = series * each;
  const at = (i: number, by: number) => (((i % 9 ? i : i % 90) * by) % 1) * 10;
  return table({
    x: Float64Array.from({ length: n }, (_, i) => at(i, 0.6180339887)),
    y: Float64Array.from({ length: n }, (_, i) =>
      overflowing && i % series === 2 && i < 40
        ? i < 20
          ? 1.7e308
          : -1.7e308
        : at(i, 0.7548776662),
    ),
    s: Array.from({ length: n }, (_, i) => `s${i % series}`),
    half: Array.from({ length: n }, (_, i) => (i % 2 ? "a" : "b")),
    row: Float64Array.from({ length: n }, (_, i) => i),
  });
}

const encoding = { x: "x", y: "y", series: "s", radius: 5 } as const;
// Clear of the plot's edges, whose part of a pixel would cut each series alone or all at once.
const axes = {
  x: { domain: [-1, 11] },
  y: { domain: [-1, 11] },
  legend: false,
  theme: { tokens: { background: "#ffffff" } },
} as const;

function mount(options: Omit<ChartOptions, "marks"> & { marks: unknown[] }): Chart {
  const host = document.createElement("div");
  host.style.cssText = "width:500px;height:300px";
  document.body.append(host);
  chart = createChart(host, { ...axes, ...options } as ChartOptions);
  return chart;
}

/** A scene's canvas and how many times it copied the painter's: clouds together, or each `apart`. */
function painted(scene: Scene, apart: boolean): { data: Uint8ClampedArray; copies: number } {
  const shared = cloudPainter()!;
  const painter = Object.create(shared, {
    usable: { value: true },
    paint: {
      value: (...args: Parameters<CloudPainter["paint"]>) =>
        apart ? shared.paint(args[0], args[1], args[2], args[3], args[4]) : shared.paint(...args),
    },
  }) as CloudPainter;
  const canvas = document.createElement("canvas");
  const copy = vi.spyOn(CanvasRenderingContext2D.prototype, "drawImage");
  paintCanvas(canvas, scene, { painter, owner: canvas });
  shared.release(canvas);
  const copies = copy.mock.calls.length;
  copy.mockRestore();
  const { data } = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height);
  return { data, copies };
}

const many = scatter(12);
const store = selectionStore(many);
store.set("pick", selectWhere(col("row").lt(5000)));
const over = line(table({ x: [0, 10], y: [5, 5] }), { x: "x", y: "y", strokeWidth: 9 });

describe.skipIf(!hasWebGL2())("point series drawn together", () => {
  // Each with how many copies of the painter's canvas it takes.
  it.each<[string, () => Parameters<typeof mount>[0], number]>([
    ["opaque ones", () => ({ marks: [point(many, encoding)] }), 1],
    ["translucent ones", () => ({ marks: [point(many, { ...encoding, fillOpacity: 0.4 })] }), 1],
    [
      "ringed ones",
      () => ({ marks: [point(many, { ...encoding, stroke: "#222", strokeWidth: 2 })] }),
      1,
    ],
    ["a shape each", () => ({ marks: [point(many, { ...encoding, symbol: "s" })] }), 1],
    [
      "some selected",
      () => ({
        marks: [point(many, encoding)],
        rowSelection: rowSelection({ store, channel: "pick" }),
      }),
      1,
    ],
    [
      "a line between two marks of them",
      () => ({ marks: [point(many, encoding), over, point(many, { ...encoding, radius: 3 })] }),
      2,
    ],
    [
      "grid lines between two marks of them",
      () => ({
        marks: [point(many, encoding), point(many, { ...encoding, radius: 3, zIndex: 2 })],
        x: { domain: [-1, 11], grid: { zIndex: 1 } },
      }),
      2,
    ],
    [
      "one mark cut to the plot, one not",
      () => ({ marks: [point(many, encoding), point(many, { ...encoding, clip: false })] }),
      2,
    ],
    ["in two facets", () => ({ marks: [point(scatter(24), encoding)], facet: facet("half") }), 2],
    [
      "along two y axes",
      () => ({
        marks: [point(many, encoding), point(many, { ...encoding, axis: "right", radius: 3 })],
        yRight: { domain: [-2, 20] },
      }),
      1,
    ],
    [
      "more than the depth buffer tells apart",
      () => ({ marks: [point(scatter(515, 200), { ...encoding, radius: 2 })] }),
      1,
    ],
    ["one the painter declines", () => ({ marks: [point(scatter(12, 1000, true), encoding)] }), 2],
  ])("look as each drawn alone: %s", async (_, options, copies) => {
    const drawn = mount(options());
    await drawn.loading;
    const scene = modelOf(drawn).scene(estimateText, true);
    const together = painted(scene, false);
    const apart = painted(scene, true);
    expect(together.copies).toBe(copies);
    expect(apart.copies).toBeGreaterThan(10);
    // Each series rounds a little on either canvas, and nearly equal coverages may add up.
    let off = 0;
    let ink = 0;
    for (let i = 0; i < apart.data.length; i++) {
      if (Math.abs(apart.data[i]! - together.data[i]!) > 16) off++;
      if (apart.data[i]! < 200) ink++;
    }
    expect(ink).toBeGreaterThan(50_000);
    expect(off).toBeLessThan(ink / 5000);
  });

  it("cover a pixel once where points of one place are nearly as large", async () => {
    const n = 20_002;
    const data = table({
      x: Float64Array.from({ length: n }, (_, i) => (i % 2 ? 5 : 1)),
      y: Float64Array.from({ length: n }, (_, i) => (i % 2 ? 5 : 1)),
      s: Array.from({ length: n }, (_, i) => `s${i % 2}`),
    });
    const drawn = mount({ marks: [point(data, encoding)] });
    await drawn.loading;
    const scene = modelOf(drawn).scene(estimateText, true);
    const looks = { key: "near", radius: (row: number) => (row % 4 < 2 ? 2.9998 : 3) };
    const [panel] = scene.panels;
    const marks = panel!.marks.map((mark) => ({
      ...mark,
      cloud: { ...(mark as PointGeometry).cloud!, looks },
    }));
    const near = { ...scene, panels: [{ ...panel!, marks }] };
    const together = painted(near, false);
    const apart = painted(near, true);
    expect([together.copies, apart.copies]).toEqual([1, 2]);
    let most = 0;
    apart.data.forEach((v, i) => {
      most = Math.max(most, Math.abs(v - together.data[i]!));
    });
    expect(most).toBeLessThan(8);
  });

  it("leave nothing for the next chart where drawing them failed", async () => {
    const drawn = mount({ marks: [point(many, encoding)] });
    await drawn.loading;
    const scene = modelOf(drawn).scene(estimateText, true);
    const [first, second, third] = scene.panels[0]!.marks as PointGeometry[];
    const painter = cloudPainter()!;
    const paint = (mark: PointGeometry, more: boolean) => {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 300;
      const context = canvas.getContext("2d")!;
      painter.paint(context, mark, scene.panels[0]!.plot, 1, more ? painter : canvas, more);
      return context.getImageData(0, 0, 300, 300).data.join();
    };
    const alone = paint(third!, false);
    paint(first!, true);
    for (const name of ["drawArrays", "drawArraysInstanced"] as const)
      vi.spyOn(WebGL2RenderingContext.prototype, name).mockImplementation(() => {
        throw new Error("no draw");
      });
    expect(() => paint(second!, true)).toThrow("no draw");
    vi.restoreAllMocks();
    expect(paint(third!, false)).toBe(alone);
    // Nor where it fails between two of them.
    paint(first!, true);
    expect(paint(third!, false)).toBe(alone);
  });

  it("are drawn again where the context goes before they are copied", async () => {
    const drawn = mount({ marks: [point(many, encoding)] });
    await drawn.loading;
    drawn.setViewport({ x: [0, 5] });
    drawn.render();
    const canvas = drawn.root.querySelector("canvas")!;
    const read = () =>
      canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height).data.join();
    const before = read();
    drawn.setViewport(null);
    drawn.render();
    expect(read()).not.toBe(before);
    let draws = 0;
    for (const name of ["drawArrays", "drawArraysInstanced"] as const) {
      const draw = WebGL2RenderingContext.prototype[name] as (...args: number[]) => void;
      vi.spyOn(WebGL2RenderingContext.prototype, name).mockImplementation(function (
        this: WebGL2RenderingContext,
        ...args: number[]
      ) {
        draw.apply(this, args);
        if (++draws === 3) this.getExtension("WEBGL_lose_context")!.loseContext();
      });
    }
    drawn.setViewport({ x: [0, 5] });
    drawn.render();
    vi.restoreAllMocks();
    await expect.poll(read, { timeout: 5000 }).toBe(before);
  });
});
