import "./interactive.ts";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { col } from "../../src/data/expr.ts";
import { fromMatrix } from "../../src/data/matrix.ts";
import { rowView } from "../../src/data/row-view.ts";
import { selectionStore, selectWhere } from "../../src/data/selection.ts";
import { table } from "../../src/data/table.ts";
import { createChart } from "../../src/dom/chart.ts";
import type { ItemTarget } from "../../src/dom/events.ts";
import { placeCloud, pointDrawing } from "../../src/draw/point.ts";
import { estimateText } from "../../src/layout/text.ts";
import { area } from "../../src/marks/area.ts";
import { bar } from "../../src/marks/bar.ts";
import { boxplot } from "../../src/marks/boxplot.ts";
import { contour } from "../../src/marks/contour.ts";
import { custom } from "../../src/marks/custom.ts";
import { geopoint } from "../../src/marks/geopoint.ts";
import { graph } from "../../src/marks/graph.ts";
import { heatmap } from "../../src/marks/heatmap.ts";
import { histogram } from "../../src/marks/histogram.ts";
import { line } from "../../src/marks/line.ts";
import { point } from "../../src/marks/point.ts";
import { rule } from "../../src/marks/rule.ts";
import { sankey } from "../../src/marks/sankey.ts";
import { violin } from "../../src/marks/violin.ts";
import { type ChartConfig, ChartModel } from "../../src/model/model.ts";
import { rowSelection } from "../../src/model/row-selection.ts";
import { staticCompilers } from "../../src/render/compilers.ts";
import { renderToSVG } from "../../src/render/static.ts";
import { cloudPainter } from "../../src/render/webgl.ts";
import type {
  CloudLooks,
  PointGeometry,
  RasterGeometry,
  RectGeometry,
} from "../../src/scene/scene.ts";
import { LIGHT } from "../../src/theme.ts";
import { positionOf, stopsOf } from "../helpers/keyboard.ts";
import { xScale, yScale } from "../helpers/scales.ts";
import { click } from "./contracts/pointer.ts";
import { labelsOf, MOUSE, modelOf, panelGroups } from "./helpers.ts";
import { hasWebGL2 } from "./webgl.ts";

/** Without a background, the canvas holds what marks paint alone. */
const CLEAR = { tokens: { background: "transparent" } } as const;

let host: HTMLDivElement;

beforeEach(() => {
  host = document.createElement("div");
  host.style.cssText = "width:600px;height:300px";
  document.body.append(host);
});

afterEach(() => host.remove());

const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

function hover(target: Element, x: number, y: number) {
  const rect = target.getBoundingClientRect();
  target.dispatchEvent(
    new PointerEvent("pointermove", {
      bubbles: true,
      clientX: rect.left + x,
      clientY: rect.top + y,
    }),
  );
}

const tooltipOf = (root: Element) =>
  [...root.children].find(
    (el) => el.tagName === "DIV" && (el as HTMLElement).style.pointerEvents === "none",
  ) as HTMLElement;

describe("new marks in the browser", () => {
  it("shows the nearest scatter point under the pointer", async () => {
    const n = 5000;
    const pts = table({
      x: Float64Array.from({ length: n }, (_, i) => i % 100),
      y: Float64Array.from({ length: n }, (_, i) => Math.floor(i / 100)),
    });
    const chart = createChart(host, { marks: [point(pts, { x: "x", y: "y" })] });
    const x = xScale(modelOf(chart))!;
    const y = yScale(modelOf(chart))!;
    hover(chart.root, x.map(42) + 1, y.map(7) + 1);
    await frame();
    const tooltip = tooltipOf(chart.root);
    expect(tooltip.style.display).toBe("block");
    expect(tooltip.textContent).toContain("42");
    expect(tooltip.textContent).toContain("7");
    chart.destroy();
  });

  it("draws large heatmaps on canvas with a color legend and cell tooltips", async () => {
    const side = 100;
    const c = new Float64Array(side * side);
    const r = new Float64Array(side * side);
    const v = new Float64Array(side * side);
    for (let i = 0; i < side * side; i++) {
      c[i] = i % side;
      r[i] = Math.floor(i / side);
      v[i] = i;
    }
    const grid = table({ c, r, v });
    const chart = createChart(host, {
      marks: [heatmap(grid, { x: "c", y: "r", color: "v", label: "Index" })],
    });
    expect(chart.root.querySelector("canvas")).not.toBeNull();
    expect(chart.root.querySelector("linearGradient")).not.toBeNull();
    expect(chart.root.textContent).toContain("Index");
    const xs = xScale(modelOf(chart))!;
    const ys = yScale(modelOf(chart))!;
    hover(chart.root, xs.map(3), ys.map(2));
    await frame();
    expect(tooltipOf(chart.root).textContent).toContain("203");
    chart.destroy();
  });

  it("reduces heatmaps wider than the plot and reports the cell under the pointer", async () => {
    // 3,000 columns on a plot a few hundred pixels wide; column 1500 has no values.
    const [columns, rows] = [3000, 40];
    const c = Float64Array.from({ length: columns * rows }, (_, i) => i % columns);
    const r = Float64Array.from({ length: columns * rows }, (_, i) => Math.floor(i / columns));
    const v = Float64Array.from(c, (column) => (column === 1500 ? Number.NaN : column));
    const chart = createChart(host, {
      marks: [heatmap(table({ c, r, v }), { x: "c", y: "r", color: "v" })],
    });
    const canvas = chart.root.querySelector("canvas")!;
    const ratio = canvas.width / canvas.clientWidth;
    const xs = xScale(modelOf(chart))!;
    const ys = yScale(modelOf(chart))!;
    hover(chart.root, xs.map(1234), ys.map(7));
    await frame();
    const tooltip = tooltipOf(chart.root);
    expect(tooltip.style.display).toBe("block");
    expect(tooltip.textContent).toContain("1,234");
    // The pixel showing column 1500 is painted from its neighbors, but the
    // cell under the pointer has no value: no tooltip.
    const painted = canvas
      .getContext("2d")!
      .getImageData(Math.floor(xs.map(1500) * ratio), Math.floor(ys.map(7) * ratio), 1, 1);
    expect(painted.data[3]).toBe(255);
    hover(chart.root, xs.map(1500), ys.map(7));
    await frame();
    expect(tooltip.style.display).toBe("none");
    // One raster pixel per device pixel across, one per cell down.
    const raster = modelOf(chart).scene(estimateText).panels[0]!.marks[0] as RasterGeometry;
    expect(raster.columns).toBe(Math.floor(raster.width * ratio));
    expect(raster.columns).toBeLessThan(columns);
    expect(raster.rows).toBe(rows);
    chart.destroy();
  });

  it("draws every pixel of a reduced heatmap at fractional pixel ratios", async () => {
    const columns = 3000;
    const c = Float64Array.from({ length: columns }, (_, i) => i);
    const devicePixelRatio = Object.getOwnPropertyDescriptor(window, "devicePixelRatio")!;
    // A plot 541 CSS pixels wide spans a fractional number of device pixels.
    host.style.width = "561px";
    for (const ratio of [1, 1.25, 1.5, 1.75]) {
      Object.defineProperty(window, "devicePixelRatio", { value: ratio, configurable: true });
      const data = table({ c, r: new Float64Array(columns), v: new Float64Array(columns) });
      const chart = createChart(host, {
        renderer: "canvas",
        legend: false,
        x: { show: false },
        y: { show: false },
        marks: [
          heatmap(data, {
            x: "c",
            y: "r",
            color: "v",
            sampling: { reduce: "max" },
            colors: ["#000000", "#ff0000"],
            colorDomain: [0, 1],
          }),
        ],
      });
      // Every other pixel gets a hot cell; a pixel lost in drawing would
      // drop a red run or merge two.
      const across = (modelOf(chart).scene(estimateText).panels[0]!.marks[0] as RasterGeometry)
        .columns;
      expect(across).toBeLessThan(columns);
      // The first cell of pixel j is the first whose left edge is in it.
      const hot = new Set<number>();
      for (let j = 0; j < across; j += 2) hot.add(Math.ceil((j * columns) / across));
      data.setColumn(
        "v",
        Float64Array.from(c, (i) => (hot.has(i) ? 1 : 0)),
      );
      await frame();
      const canvas = chart.root.querySelector("canvas")!;
      const y = Math.floor(chart.toPixel(0, { axis: "y" })! * ratio);
      const line = canvas.getContext("2d")!.getImageData(0, y, canvas.width, 1).data;
      let runs = 0;
      for (let i = 0; i < canvas.width; i++) {
        const red = line[i * 4]! > 128 && line[i * 4 + 1]! < 64;
        const before = i > 0 && line[i * 4 - 4]! > 128 && line[i * 4 - 3]! < 64;
        if (red && !before) runs++;
      }
      expect(runs).toBe(Math.ceil(across / 2));
      chart.destroy();
    }
    Object.defineProperty(window, "devicePixelRatio", devicePixelRatio);
  });

  it("draws encoded points on canvas, with symbol swatches and a size key", async () => {
    const pts = table({
      x: [1, 2, 3, 4],
      y: [1, 2, 3, 4],
      pop: [10, 20, 40, 80],
      kind: ["a", "b", "a", "b"],
    });
    const chart = createChart(host, {
      renderer: "canvas",
      marks: [point(pts, { x: "x", y: "y", size: "pop", series: "kind", symbol: "kind" })],
    });
    // A symbol field's shapes come through the feature compiler.
    await chart.loading;
    const swatches = [...chart.root.querySelectorAll("button svg path")];
    expect(swatches).toHaveLength(2);
    // A circle is arcs; the second series' square is straight lines.
    expect(swatches[0]!.getAttribute("d")).toContain("a");
    expect(swatches[1]!.getAttribute("d")).toMatch(/^M[^a]*Z$/);
    expect(chart.root.textContent).toContain("pop");
    // Each point is painted in its own size: the canvas is not blank around the largest.
    const canvas = chart.root.querySelector("canvas")!;
    const context = canvas.getContext("2d")!;
    const ratio = canvas.width / canvas.clientWidth;
    const [px, py] = [chart.toPixel(4, { axis: "x" })!, chart.toPixel(4, { axis: "y" })!];
    const pixel = context.getImageData(Math.round((px + 8) * ratio), Math.round(py * ratio), 1, 1);
    expect(pixel.data[3]).toBeGreaterThan(0);
    chart.destroy();
  });

  it("fills where shapes of one color overlap, on canvas and in SVG", async () => {
    const kinds = ["k0", "k1", "k2", "k3", "k4", "k5", "k6", "k7"];
    // A circle (k0) on a square (k1), then on a triangle-down (k7): shapes
    // wound against each other would leave a hole where they overlap.
    for (const other of [1, 7]) {
      const at = (i: number) => (i === 0 || i === other ? 0 : 10);
      const pts = table({
        x: kinds.map((_, i) => at(i)),
        y: kinds.map((_, i) => at(i)),
        kind: kinds,
      });
      const mark = point(pts, { x: "x", y: "y", radius: 20, symbol: "kind", fill: "#000000" });
      const chart = createChart(host, { renderer: "canvas", marks: [mark] });
      await chart.loading;
      // Inside both shapes, above the grid line at y = 0.
      const x = chart.toPixel(0, { axis: "x" })!;
      const y = chart.toPixel(0, { axis: "y" })! - 8;
      const alpha = (c: HTMLCanvasElement, scale: number) =>
        c.getContext("2d")!.getImageData(Math.round(x * scale), Math.round(y * scale), 1, 1)
          .data[3];
      const canvas = chart.root.querySelector("canvas")!;
      expect(alpha(canvas, canvas.width / canvas.clientWidth)).toBe(255);
      // The same chart as static SVG, rasterized.
      const svg = renderToSVG({ width: 600, height: 300, marks: [mark] });
      const image = new Image();
      image.src = `data:image/svg+xml,${encodeURIComponent(svg)}`;
      await image.decode();
      const raster = document.createElement("canvas");
      raster.width = 600;
      raster.height = 300;
      raster.getContext("2d")!.drawImage(image, 0, 0);
      expect(alpha(raster, 1)).toBe(255);
      chart.destroy();
    }
  });

  it("draws areas stacked by a series field on SVG and canvas, with their rows in tooltips", async () => {
    const requests = () =>
      table(
        {
          minute: [0, 1, 2, 0, 2, 3, 1],
          count: [1, 2, 3, 10, 20, 30, 5],
          status: ["200", "200", "200", "500", "500", "500", "404"],
        },
        { maxRows: 9 },
      );
    const mark = (data: ReturnType<typeof requests>) =>
      area(data, { x: "minute", y: "count", series: "status", stack: true });
    const data = requests();
    const chart = createChart(host, { theme: CLEAR, marks: [mark(data)] });
    const paths = () => chart.root.querySelectorAll('svg [data-kind="area"]');
    expect(paths()).toHaveLength(3);
    // The retained SVG draws what the chart exports.
    const svg = chart.toSVG();
    const drawn = [...paths()].map((path) => path.getAttribute("d"));
    for (const d of drawn) expect(svg).toContain(`d="${d}"`);
    // At minute 1 the 500s have no row: the tooltip names the series that do.
    const x = xScale(modelOf(chart))!;
    const y = yScale(modelOf(chart))!;
    hover(chart.root, x.map(1), y.map(4));
    await frame();
    expect(tooltipOf(chart.root).textContent).toBe("120024045");
    // Streamed rows restack the minutes they are at.
    data.append({ minute: [4, 4], count: [1, 2], status: ["200", "500"] });
    chart.render();
    expect([...paths()].map((path) => path.getAttribute("d"))).not.toEqual(drawn);
    chart.destroy();
    const canvas = createChart(host, {
      theme: CLEAR,
      renderer: "canvas",
      marks: [mark(requests())],
    });
    const pixel = canvas.toPixel(1, { axis: "x" })!;
    const context = canvas.root.querySelector("canvas")!.getContext("2d")!;
    const scale = context.canvas.width / context.canvas.clientWidth;
    const at = (value: number) =>
      context.getImageData(
        Math.round(pixel * scale),
        Math.round(canvas.toPixel(value, { axis: "y" })! * scale),
        1,
        1,
      ).data[3];
    // Filled up to the 404s' top at minute 1 (7), and not above it.
    expect(at(6)).toBeGreaterThan(200);
    expect(at(12)).toBe(0);
    canvas.destroy();
  });

  it("follows the pointer along y over horizontal bars", async () => {
    const sales = table({ region: ["North", "South"], a: [1, 2], b: [3, 4] });
    const chart = createChart(host, {
      marks: [bar(sales, { x: ["a", "b"], y: "region" })],
    });
    const y = yScale(modelOf(chart))!;
    const [left, right] = xScale(modelOf(chart))!.range;
    hover(chart.root, right - 4, y.map(1) + 3);
    await frame();
    const tooltip = tooltipOf(chart.root);
    expect(tooltip.style.display).toBe("block");
    expect(tooltip.textContent).toBe("Southa2b4");
    // The crosshair runs across the plot through the band's center.
    const crosshair = chart.root.querySelector("svg line[visibility=visible]")!;
    expect(Number(crosshair.getAttribute("y1"))).toBeCloseTo(Math.round(y.map(1)) + 0.5, 3);
    expect(crosshair.getAttribute("y1")).toBe(crosshair.getAttribute("y2"));
    expect(Number(crosshair.getAttribute("x1"))).toBe(left);
    expect(Number(crosshair.getAttribute("x2"))).toBe(right);
    chart.destroy();
  });

  it("reads a line over the bars' months at each band, and steps through them by key", async () => {
    const sales = table({ month: ["Jan", "Feb", "Mar"], units: [3, 5, 4], goal: [4, 4, 4.5] });
    const chart = createChart(host, {
      marks: [bar(sales, { x: "month", y: "units" }), line(sales, { x: "month", y: "goal" })],
    });
    const x = xScale(modelOf(chart))!;
    hover(chart.root, x.map(1) + 5, 100);
    await frame();
    expect(tooltipOf(chart.root).textContent).toBe("Febunits5goal4");
    chart.root.focus();
    chart.root.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    chart.root.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    await frame();
    expect(chart.root.querySelector("[aria-live]")!.textContent).toContain("Feb");
    chart.destroy();
  });

  it("draws contour bands on a canvas and in SVG, follows the pointer, and reads them by key", async () => {
    const n = 41;
    const xs = Float64Array.from({ length: n }, (_, i) => (i / (n - 1)) * 2 - 1);
    const z = Float64Array.from({ length: n * n }, (_, k) => {
      const [u, v] = [xs[k % n]!, xs[Math.floor(k / n)]!];
      return 10 * (1 - Math.min(1, Math.hypot(u, v)));
    });
    const field = fromMatrix({ x: xs, y: xs, z }, { x: "x", y: "y" });
    for (const renderer of ["canvas", "svg"] as const) {
      const chart = createChart(host, {
        renderer,
        marks: [
          contour(field, { x: "x", y: "y", color: "z", thresholds: [2, 5, 8], variant: "bands" }),
        ],
      });
      await frame();
      if (renderer === "svg")
        expect(chart.root.querySelectorAll('path[fill-rule="evenodd"]')).toHaveLength(2);
      else expect(chart.root.querySelector("canvas")).not.toBeNull();
      const model = modelOf(chart);
      const [x, y] = [xScale(model)!, yScale(model)!];
      hover(chart.root, x.map(0.2), y.map(0.3));
      await frame();
      expect(tooltipOf(chart.root).textContent).toContain("z5 – 8");
      chart.root.focus();
      chart.root.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
      await frame();
      expect(chart.root.querySelector("[aria-live]")!.textContent).toContain("z: 2 – 5");
      // The next band, drawn below at the cursor's place.
      chart.root.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
      await frame();
      expect(chart.root.querySelector("[aria-live]")!.textContent).toMatch(/^z, 2 of 2: 5 – 8 /);
      chart.destroy();
    }
  });

  it("reports the band or line a click is on by its thresholds, either side of a boundary", async () => {
    const n = 41;
    const xs = Float64Array.from({ length: n }, (_, i) => (i / (n - 1)) * 2 - 1);
    // A cone falling from 10 at the middle: the level 5 runs at radius 0.5.
    const z = Float64Array.from({ length: n * n }, (_, k) => {
      const [u, v] = [xs[k % n]!, xs[Math.floor(k / n)]!];
      return 10 * (1 - Math.min(1, Math.hypot(u, v)));
    });
    const field = fromMatrix({ x: xs, y: xs, z }, { x: "x", y: "y" });
    for (const variant of ["bands", "lines"] as const) {
      const chart = createChart(host, {
        renderer: "canvas",
        interaction: { select: "series" },
        marks: [contour(field, { x: "x", y: "y", color: "z", thresholds: [2, 5, 8], variant })],
      });
      await frame();
      const targets: ItemTarget[] = [];
      chart.on("click", ({ target }) => {
        if (target?.kind === "item") targets.push(target);
      });
      const [x, y] = [xScale(modelOf(chart))!, yScale(modelOf(chart))!];
      const middle = y.map(0);
      // Two pixels inside and outside the circle where z is 5.
      for (const px of [x.map(0.5) - 2, x.map(0.5) + 2]) {
        click(chart, [px, middle]);
        const series = targets.at(-1)!.series!;
        expect(chart.selection).toEqual({ kind: "series", series: [series] });
        click(chart, [px, middle]);
      }
      const named = targets.map((t) => JSON.parse(t.series!).at(-1));
      // Bands by their lower and upper thresholds; lines by their level.
      expect(named).toEqual(
        variant === "bands" ? ["5|8", "5|8", "2|5", "2|5"] : ["5", "5", "5", "5"],
      );
      chart.destroy();
    }
  });

  it("lays a swarm out again when the chart resizes", async () => {
    const values = table({
      g: Array.from({ length: 80 }, () => "a"),
      v: Float64Array.from({ length: 80 }, (_, i) => Math.floor(i / 4)),
    });
    const chart = createChart(host, { marks: [point(values, { x: "g", y: "v", swarm: true })] });
    // The points a click finds stand where the swarm placed them.
    const spread = () => {
      const model = modelOf(chart);
      const xs = model
        .series()
        .flatMap((s) =>
          Array.from({ length: s.length }, (_, k) => positionOf(model, s.key, k)!.points[0]!.px),
        );
      return Math.max(...xs) - Math.min(...xs);
    };
    const tall = spread();
    host.style.height = "120px";
    await frame();
    await frame();
    expect(modelOf(chart).height).toBe(120);
    expect(spread()).toBeGreaterThan(tall);
    chart.destroy();
  });

  it("keeps horizontal bar charts out of shared x cursors", async () => {
    const other = document.createElement("div");
    other.style.cssText = "width:600px;height:300px";
    document.body.append(other);
    const sales = table({ region: ["North", "South"], a: [1, 2] });
    const series = table({ t: [0, 1, 2], v: [1, 2, 3] });
    const interaction = { sync: "hbar" };
    // An explicit nearest-point mode keeps the bars' cursor along y.
    const bars = createChart(host, {
      marks: [bar(sales, { x: "a", y: "region" })],
      interaction,
      inspection: { mode: "nearest" },
    });
    const lines = createChart(other, { marks: [line(series, { x: "t", y: "v" })], interaction });
    const visibleCrosshair = (root: Element) => root.querySelector("svg line[visibility=visible]");
    hover(bars.root, bars.toPixel(1, { axis: "x" })!, bars.toPixel(0, { axis: "y" })!);
    await frame();
    expect(visibleCrosshair(bars.root)).not.toBeNull();
    expect(visibleCrosshair(lines.root)).toBeNull();
    hover(lines.root, lines.toPixel(1, { axis: "x" })!, 100);
    await frame();
    expect(visibleCrosshair(lines.root)).not.toBeNull();
    bars.root.dispatchEvent(new PointerEvent("pointerleave"));
    await frame();
    expect(visibleCrosshair(bars.root)).toBeNull();
    bars.destroy();
    lines.destroy();
    other.remove();
  });

  it("paints custom shapes on a canvas and in SVG", () => {
    const series = table({ x: [0, 10], y: [0, 10] });
    const square = custom({
      draw({ x, y, rect }) {
        rect(x(4), y(6), x(6) - x(4), y(4) - y(6), { fill: "#ff0000" });
      },
    });
    const marks = [line(series, { x: "x", y: "y" }), square];
    const canvasChart = createChart(host, { marks, renderer: "canvas" });
    const canvas = host.querySelector("canvas")!;
    const ratio = canvas.width / canvasChart.root.clientWidth;
    const px = canvasChart.toPixel(5, { axis: "x" })! * ratio;
    const py = canvasChart.toPixel(5, { axis: "y" })! * ratio;
    const pixel = canvas.getContext("2d")!.getImageData(Math.round(px), Math.round(py), 1, 1).data;
    expect(Array.from(pixel)).toEqual([255, 0, 0, 255]);
    canvasChart.destroy();
    const svgChart = createChart(host, { marks, renderer: "svg" });
    expect(host.querySelector('svg [data-kind="shapes"][clip-path] path')).not.toBeNull();
    svgChart.destroy();
  });

  it("paints Sankey nodes, links, and labels on a canvas", () => {
    const flows = table({ from: ["a", "a"], to: ["b", "c"], v: [3, 1] });
    const chart = createChart(host, {
      marks: [sankey(flows, { source: "from", target: "to", value: "v" })],
      renderer: "canvas",
      theme: { tokens: { ...CLEAR.tokens, palette: ["#ff0000"] } },
    });
    const canvas = host.querySelector("canvas")!;
    const ratio = canvas.width / chart.root.clientWidth;
    const pixel = (key: unknown[]) => {
      const { px, py } = modelOf(chart).inspectItem(JSON.stringify(key))!.points[0]!;
      const at = [Math.round(px * ratio), Math.round(py * ratio)] as const;
      return Array.from(canvas.getContext("2d")!.getImageData(...at, 1, 1).data);
    };
    // Nodes are opaque; links are their source's color, translucent.
    expect(pixel([0, "a"])).toEqual([255, 0, 0, 255]);
    const [r, g, b, alpha] = pixel([0, "a", "b"]);
    expect([r, g, b]).toEqual([255, 0, 0]);
    expect(alpha! / 255).toBeCloseTo(0.35, 1);
    // Its labels paint on the canvas too, above the nodes and links.
    expect(host.querySelector("svg g[text-anchor='start']")).toBeNull();
    expect(labelsOf(chart)).toContain("a 4");
    chart.destroy();
  });

  it("paints network nodes, links, and names on a canvas", () => {
    // Equal values: both links are the widest, 6 px.
    const links = table({ from: ["a", "b"], to: ["b", "c"], v: [1, 1] });
    const chart = createChart(host, {
      marks: [graph(links, { source: "from", target: "to", value: "v" })],
      renderer: "canvas",
      theme: { tokens: { ...CLEAR.tokens, palette: ["#ff0000"], muted: "#0000ff" } },
    });
    const canvas = host.querySelector("canvas")!;
    const ratio = canvas.width / chart.root.clientWidth;
    const pixel = (key: unknown[]) => {
      const { px, py } = modelOf(chart).inspectItem(JSON.stringify(key))!.points[0]!;
      const at = [Math.round(px * ratio), Math.round(py * ratio)] as const;
      return Array.from(canvas.getContext("2d")!.getImageData(...at, 1, 1).data);
    };
    // Nodes are opaque; links are muted, translucent.
    expect(pixel([0, "b"])).toEqual([255, 0, 0, 255]);
    const [r, g, b, alpha] = pixel([0, "a", "b"]);
    expect([r, g, b]).toEqual([0, 0, 255]);
    expect(alpha! / 255).toBeCloseTo(0.45, 1);
    expect(labelsOf(chart)).toEqual(expect.arrayContaining(["a", "b", "c"]));
    chart.destroy();
  });

  it("paints custom strokes with butt caps and opacity per paint, as SVG does", () => {
    const series = table({ x: [0, 10], y: [0, 10] });
    const shapes = custom({
      draw({ x, y, line: segment, rect }) {
        segment(x(2), y(7.3), x(4), y(7.3), { stroke: "#0000ff", strokeWidth: 10 });
        rect(x(6), y(4), x(8) - x(6), y(2) - y(4), {
          fill: "#ff0000",
          stroke: "#ff0000",
          strokeWidth: 6,
          opacity: 0.5,
        });
      },
    });
    const chart = createChart(host, {
      theme: CLEAR,
      marks: [line(series, { x: "x", y: "y" }), shapes],
      renderer: "canvas",
    });
    const canvas = host.querySelector("canvas")!;
    const ratio = canvas.width / chart.root.clientWidth;
    const alpha = (x: number, y: number) =>
      canvas.getContext("2d")!.getImageData(Math.round(x * ratio), Math.round(y * ratio), 1, 1)
        .data[3];
    const sx = xScale(modelOf(chart))!;
    const sy = yScale(modelOf(chart))!;
    // No round cap reaches past the line's end (y = 7.3 is between grid lines).
    expect(alpha(sx.map(4) - 2, sy.map(7.3))).toBe(255);
    expect(alpha(sx.map(4) + 3, sy.map(7.3))).toBe(0);
    // Where stroke covers fill, each paints at half opacity: 1 - 0.5 * 0.5.
    expect(alpha(sx.map(6), sy.map(3))).toBeCloseTo(191, -1);
    chart.destroy();
  });

  it("gives custom marks with series tooltips, keyboard stops, events, and legend toggles", async () => {
    const load = table({
      t: [0, 0, 1, 1, 2, 2],
      cpu: [1, 4, 2, 5, 3, 6],
      host: ["a", "b", "a", "b", "a", "b"],
    });
    const drawn: string[][] = [];
    const lollipops = custom(load, {
      x: "t",
      y: "cpu",
      series: "host",
      pointText: (row, format, s) => `${format.y(s.y[row]!)}%`,
      draw({ series, x, y, line: stem, circle }) {
        drawn.push(series.map((s) => s.label));
        for (const s of series) {
          for (let k = 0; k < s.length; k++) {
            const row = s.rows ? s.rows[k]! : k;
            stem(x(s.x[row]!), y(0), x(s.x[row]!), y(s.y[row]!), { stroke: s.color });
            circle(x(s.x[row]!), y(s.y[row]!), 4, { fill: s.color });
          }
        }
      },
    });
    const chart = createChart(host, { renderer: "svg", marks: [lollipops] });
    const hovers: (string | undefined)[] = [];
    chart.on("hover", ({ inspection }) => hovers.push(inspection?.points[1]?.text));
    hover(chart.root, chart.toPixel(1, { axis: "x" })! + 2, chart.toPixel(3, { axis: "y" })!);
    await frame();
    expect(tooltipOf(chart.root).textContent).toBe("1a2%b5%");
    expect(hovers).toEqual(["5%"]);
    // The keyboard steps through the first series; `i` reads each series at its x.
    chart.root.focus();
    const key = (k: string) =>
      chart.root.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true }));
    key("ArrowRight");
    key("ArrowRight");
    const live = chart.root.querySelector("[aria-live]")!;
    expect(live.textContent).toBe("2% at 1");
    key("i");
    expect(live.textContent).toBe("2 series at 1: a 2%; b 5%");
    // Hiding b from the legend leaves it out of what draw receives.
    const buttons = chart.root.querySelectorAll("button");
    expect([...buttons].map((b) => b.textContent)).toEqual(["a", "b"]);
    buttons[1]!.click();
    chart.render();
    expect(drawn.at(-1)).toEqual(["a"]);
    expect(chart.root.querySelectorAll("svg [data-kind='shapes'][clip-path] path")).toHaveLength(6);
    chart.destroy();
  });

  it("replaces SVG nodes when a series changes from a line to points", () => {
    const data = table({ x: [0, 1, 2], v: [1, 3, 2] });
    const chart = createChart(host, {
      renderer: "svg",
      marks: [line(data, { x: "x", y: "v", id: "s", stroke: "#ff0000", strokeWidth: 8 })],
    });
    const plot = () => panelGroups(chart.root)[0]!;
    expect(plot().querySelector("[stroke='#ff0000']")).not.toBeNull();
    chart.update({
      renderer: "svg",
      marks: [point(data, { x: "x", y: "v", id: "s", fill: "#0000ff" })],
    });
    chart.render();
    // Of the marks' nodes, not the grid lines'.
    expect(plot().querySelector(":not([data-kind='grid'])[stroke]")).toBeNull();
    expect(plot().querySelector(":not([data-kind='grid'])[stroke-width]")).toBeNull();
    expect(plot().querySelector("[fill='#0000ff']")).not.toBeNull();
    chart.destroy();
  });

  it.each([
    ["fillOpacity", { fill: "#000000", fillOpacity: 0.5 }],
    ["a translucent color", { fill: "rgba(0, 0, 0, 0.5)" }],
  ])("darkens overlapping translucent points on canvas (%s)", (_, style) => {
    // Two points at (1, 1), one at (2, 2).
    const pts = table({ x: [1, 1, 2], y: [1, 1, 2] });
    const chart = createChart(host, {
      theme: CLEAR,
      renderer: "canvas",
      // No grid lines under the sampled pixels.
      x: { domain: [0, 3], grid: false },
      y: { domain: [0, 3], grid: false },
      marks: [point(pts, { x: "x", y: "y", radius: 6, ...style })],
    });
    const canvas = chart.root.querySelector("canvas")!;
    const ratio = canvas.width / canvas.clientWidth;
    const alphaAt = (x: number, y: number) =>
      canvas
        .getContext("2d")!
        .getImageData(
          Math.round(chart.toPixel(x, { axis: "x" })! * ratio),
          Math.round(chart.toPixel(y, { axis: "y" })! * ratio),
          1,
          1,
        ).data[3]!;
    // One point at 50% is about 128; two coincident ones composite to about 191.
    expect(alphaAt(2, 2)).toBeCloseTo(128, -1);
    expect(alphaAt(1, 1)).toBeCloseTo(191, -1);
    chart.destroy();
  });
});

/** 12,000 points in steps so small, or so far from zero, that float32 tells few of them apart; every tenth far off. */
function near(x: number, dx: number, y: number, dy: number, map = false) {
  const n = 12_000;
  const at = (from: number, step: number) =>
    Float64Array.from({ length: n }, (_, i) =>
      !map && dx < 1e-3 && i % 10 === 0 ? from * 2 : from + i * step,
    );
  const data = table({ x: at(x, dx), y: at(y, dy) });
  return map ? geopoint(data, { longitude: "x", latitude: "y" }) : point(data, { x: "x", y: "y" });
}

describe.skipIf(!hasWebGL2())("point clouds on the GPU", () => {
  const cloudTable = (n: number, scale = 1) => {
    // Most points at (1, 1); two at (8, 8) for overlap; one alone at (5, 5).
    const x = new Float64Array(n).fill(scale);
    const y = new Float64Array(n).fill(1);
    x[0] = 5 * scale;
    y[0] = 5;
    x[1] = x[2] = 8 * scale;
    y[1] = y[2] = 8;
    return table({ x, y });
  };
  const pixel = (chart: ReturnType<typeof createChart>, x: number, y: number) => {
    const canvas = chart.root.querySelector("canvas")!;
    const ratio = canvas.width / canvas.clientWidth;
    return canvas
      .getContext("2d")!
      .getImageData(
        Math.round(chart.toPixel(x, { axis: "x" })! * ratio),
        Math.round(chart.toPixel(y, { axis: "y" })! * ratio),
        1,
        1,
      ).data;
  };
  let painter: NonNullable<ReturnType<typeof cloudPainter>>;
  let paints: boolean[] = [];
  let paint: typeof painter.paint;
  beforeAll(() => {
    painter = cloudPainter()!;
    paint = painter.paint.bind(painter);
  });
  beforeEach(() => {
    paints = [];
    painter.paint = (...args) => {
      const drawn = paint(...args);
      paints.push(drawn);
      return drawn;
    };
  });
  afterEach(() => {
    painter.paint = paint;
  });

  it("draws large point series with WebGL once the painter has loaded", async () => {
    const chart = createChart(host, {
      theme: CLEAR,
      x: { domain: [0, 10], grid: false },
      y: { domain: [0, 10], grid: false },
      marks: [
        point(cloudTable(200_000), {
          x: "x",
          y: "y",
          radius: 6,
          fill: "#000000",
          fillOpacity: 0.5,
        }),
      ],
    });
    // The painter loads on demand; until then the cloud is not drawn.
    expect(chart.loading).toBeDefined();
    expect(pixel(chart, 5, 5)[3]).toBe(0);
    await chart.loading;
    expect(paints).toEqual([true]);
    // One point at (5, 5); two coincident ones at (8, 8) blend to ~75%.
    expect(pixel(chart, 5, 5)[3]).toBeCloseTo(128, -1);
    expect(pixel(chart, 8, 8)[3]).toBeCloseTo(191, -1);
    expect(pixel(chart, 3, 3)[3]).toBe(0);
    chart.destroy();
  });

  it("releases uploads when the chart is destroyed", async () => {
    const before = painter.bytes;
    const chart = createChart(host, { marks: [point(cloudTable(150_000), { x: "x", y: "y" })] });
    await chart.loading;
    chart.render();
    expect(painter.bytes).toBe(before + 150_000 * 16);
    chart.destroy();
    expect(painter.bytes).toBe(before);
  });

  it("follows streaming rows by uploading only the new ones", async () => {
    const data = cloudTable(150_000);
    const rolling = table({ x: data.numbers("x"), y: data.numbers("y") }, { maxRows: 150_000 });
    // Small points: each of the many draws below fills every point's pixels,
    // which software WebGL (CI's) takes long for.
    const chart = createChart(host, {
      theme: CLEAR,
      x: { domain: [0, 10], grid: false },
      y: { domain: [0, 10], grid: false },
      marks: [point(rolling, { x: "x", y: "y", radius: 1, fill: "#000000", fillOpacity: 0.5 })],
    });
    await chart.loading;
    const proto = WebGL2RenderingContext.prototype;
    const whole = vi.spyOn(proto, "bufferData");
    const part = vi.spyOn(proto, "bufferSubData");
    const append = (x: number, y: number) => {
      rolling.append({ x: new Float64Array(1000).fill(x), y: new Float64Array(1000).fill(y) });
      chart.render();
    };
    // The first change uploads again, with room to grow; later ones only add rows.
    append(3, 3);
    const uploads = whole.mock.calls.length;
    expect(uploads).toBeGreaterThan(0);
    for (let tick = 0; tick < 20; tick++) append(1, 1);
    // Within the range uploaded (the data's, from 1 to 3, and half as much again each way).
    append(2.5, 2.5);
    expect(whole.mock.calls.length).toBe(uploads);
    expect(part.mock.calls.length).toBeGreaterThanOrEqual(21);
    // New points are drawn; the window has dropped the lone point at (5, 5).
    expect(pixel(chart, 3, 3)[3]).toBeGreaterThan(0);
    expect(pixel(chart, 2.5, 2.5)[3]).toBeGreaterThan(0);
    expect(pixel(chart, 5, 5)[3]).toBe(0);
    // Points past the range uploaded so far, and values replaced in place, upload again.
    append(1e6, 1);
    expect(whole.mock.calls.length).toBeGreaterThan(uploads);
    const after = whole.mock.calls.length;
    rolling.replace(0, { y: [2] });
    chart.render();
    expect(whole.mock.calls.length).toBeGreaterThan(after);
    whole.mockRestore();
    part.mockRestore();
    chart.destroy();
  });

  // Above the GPU threshold on purpose; CI runners render it with software WebGL, slowly.
  it("follows streaming rows split by a series field by uploading only each series' new ones", async () => {
    const n = 300_000;
    const data = cloudTable(n);
    const half = (count: number) => Array.from({ length: count }, (_, i) => (i % 2 ? "b" : "a"));
    const rolling = table(
      { x: data.numbers("x"), y: data.numbers("y"), kind: half(n) },
      { maxRows: n },
    );
    const chart = createChart(host, {
      theme: CLEAR,
      x: { domain: [0, 10], grid: false },
      y: { domain: [0, 10], grid: false },
      // Small points, as above.
      marks: [point(rolling, { x: "x", y: "y", series: "kind", radius: 1, fillOpacity: 0.5 })],
    });
    await chart.loading;
    // What keeps grouped rows current as the table streams loads after the first scene.
    chart.render();
    await vi.dynamicImportSettled();
    const proto = WebGL2RenderingContext.prototype;
    const whole = vi.spyOn(proto, "bufferData");
    const part = vi.spyOn(proto, "bufferSubData");
    const append = (x: number, y: number) => {
      // The series take unequal shares of each batch, and of each drop.
      rolling.append({
        x: new Float64Array(1000).fill(x),
        y: new Float64Array(1000).fill(y),
        kind: Array.from({ length: 1000 }, (_, i) => (i % 10 < 7 ? "a" : "b")),
      });
      chart.render();
    };
    // The first change groups the rows to follow and uploads them, the next
    // with room to grow; later ones only add each series' rows.
    append(3, 3);
    append(3, 3);
    const uploads = whole.mock.calls.length;
    expect(uploads).toBeGreaterThan(0);
    for (let tick = 0; tick < 3; tick++) append(1, 1);
    append(2.5, 2.5);
    expect(whole.mock.calls.length).toBe(uploads);
    // Two series, high and low halves each, every tick.
    expect(part.mock.calls.length).toBeGreaterThanOrEqual(4 * 2 * 2);
    expect(pixel(chart, 3, 3)[3]).toBeGreaterThan(0);
    expect(pixel(chart, 2.5, 2.5)[3]).toBeGreaterThan(0);
    // The window dropped the lone point at (5, 5).
    expect(pixel(chart, 5, 5)[3]).toBe(0);
    // Values replaced in place upload again.
    rolling.replace(0, { y: [2] });
    chart.render();
    expect(whole.mock.calls.length).toBeGreaterThan(uploads);
    whole.mockRestore();
    part.mockRestore();
    chart.destroy();
  }, 60_000);

  it("draws sizes, colors, opacities, and rings as the canvas does", () => {
    const n = 300;
    const [width, height] = [200, 150];
    const at = (k: number, size: number) =>
      Float64Array.from({ length: n }, (_, i) => ((i * k) % 97) * ((size + 20) / 97) - 10);
    const palette = ["#1f77b4", "#ff7f0e80", "#2ca02c"];
    const looks: [string, Partial<PointGeometry>, Omit<CloudLooks, "key">?][] = [
      ["a wide ring", { fillOpacity: 0.6, ring: { color: "#ff0000", width: 5, opacity: 0.5 } }],
      ["discs under a pixel", { radius: 0.4, fill: "#000000" }],
      [
        "bubbles, some past any sprite",
        { radius: 90, fillOpacity: 0.7, ring: { color: "#ffffff", width: 1 } },
        { radius: (i) => (i < 3 ? 90 : 1 + (i % 9)), color: (i) => i % 3, palette },
      ],
      ["opacities", { radius: 7 }, { opacity: (i) => (i % 5) / 4 }],
      [
        "opaque colors, painted in their order",
        { radius: 9, opaque: true },
        { color: (i) => (i * 7) % 3, palette: ["#1f77b4", "#ff7f0e", "#2ca02c"] },
      ],
    ];
    for (const ratio of [1, 3])
      for (const [name, style, own] of looks) {
        const plot = { x: 5.5, y: 5, width: width - 10, height: height - 10 };
        const map = { origin: 0, offset: 0, factor: 1, log: false };
        const [x, y] = [at(31, width), at(57, height)];
        const mark: PointGeometry = {
          kind: "point",
          draw: pointDrawing,
          key: name,
          fill: "#d62728",
          fillOpacity: 1,
          opaque: false,
          radius: 4,
          symbol: "circle",
          coords: new Float32Array(0),
          count: n,
          ...style,
          cloud: {
            ...{ x, y, rows: undefined, start: 0, end: n, version: 0, xMap: map, yMap: map },
            looks: own && { key: name, ...own },
          },
        };
        const [gpu, cpu] = [painter, undefined].map((painter) => {
          const canvas = document.createElement("canvas");
          canvas.width = width * ratio;
          canvas.height = height * ratio;
          const context = canvas.getContext("2d")!;
          context.fillStyle = "#dddddd";
          context.fillRect(0, 0, canvas.width, canvas.height);
          context.scale(ratio, ratio);
          context.beginPath();
          context.rect(plot.x, plot.y, plot.width, plot.height);
          context.clip();
          const clouds = { painter, owner: mark };
          const options = {
            plot,
            pixelRatio: ratio,
            clouds,
            theme: LIGHT,
            scene: { width, height },
          };
          if (pointDrawing.canvas) pointDrawing.canvas(context, mark, options);
          return context.getImageData(0, 0, canvas.width, canvas.height).data;
        });
        painter.release(mark);
        let differ = 0;
        for (let i = 0; i < gpu!.length; i++) differ += Math.abs(gpu![i]! - cpu![i]!);
        // Browsers' edges differ from each other's by about as much.
        expect(differ / gpu!.length, `${name} at ${ratio}`).toBeLessThan(6);
      }
    expect(paints).toEqual(Array(10).fill(true));
  });

  it.each<[string, ChartConfig["marks"][number], Partial<ChartConfig>?]>([
    ["a map fitted to a cluster", near(13, 1e-9, 50, 1e-9, true)],
    ["milliseconds of today", near(1.7e12, 1e-3, 1e9, 1e-5)],
    [
      "a deep zoom",
      near(0.5, 1e-13, 3, 1e-12),
      { x: { domain: [0.5, 0.5 + 1.2e-9] }, y: { domain: [3, 3 + 1.2e-8] } },
    ],
    [
      "a deep zoom of log axes",
      near(1e6, 1e-4, 1e-6, 1e-16),
      {
        x: { type: "log", domain: [1e6, 1e6 + 1.2] },
        y: { type: "log", domain: [1e-6, 1e-6 + 1.2e-12] },
      },
    ],
  ])("places points as the canvas does: %s", (_, mark, config) => {
    const model = new ChartModel({ ...config, marks: [mark] }, undefined, staticCompilers());
    model.setSize(600, 300, 1);
    const { plot, marks } = model.scene(estimateText, true).panels[0]!;
    const cloud = marks[0] as PointGeometry;
    const placed = placeCloud(cloud, plot);
    const canvas = document.createElement("canvas");
    [canvas.width, canvas.height] = [600, 300];
    const context = canvas.getContext("2d", { willReadFrequently: true })!;
    const rows = Array.from(placed.rows!.subarray(0, placed.count));
    expect(rows.length).toBeGreaterThan(5000);
    // Points alone, by where their ink is on average.
    for (let k = 500; k < rows.length - 500; k += 900) {
      const row = rows[k]!;
      const i = cloud.cloud!.rows ? cloud.cloud!.rows.indexOf(row) : row;
      context.clearRect(0, 0, 600, 300);
      const one = {
        ...{ ...cloud, radius: 4, ring: undefined, fillOpacity: 1, count: 1 },
        cloud: { ...cloud.cloud!, start: i, end: i + 1 },
      };
      const clouds = { painter, owner: model };
      if (pointDrawing.canvas)
        pointDrawing.canvas(context, one, {
          ...{ plot, pixelRatio: 1, clouds, theme: LIGHT, scene: { width: 600, height: 300 } },
        });
      const { data } = context.getImageData(0, 0, 600, 300);
      let [ink, x, y] = [0, 0, 0];
      for (let p = 0; p < 600 * 300; p++) {
        const alpha = data[p * 4 + 3]!;
        ink += alpha;
        x += alpha * ((p % 600) + 0.5);
        y += alpha * (Math.floor(p / 600) + 0.5);
      }
      expect(Math.abs(x / ink - placed.coords[k * 2]!), `x of row ${row}`).toBeLessThan(0.1);
      expect(Math.abs(y / ink - placed.coords[k * 2 + 1]!), `y of row ${row}`).toBeLessThan(0.1);
    }
    painter.release(model);
    expect(paints).not.toContain(false);
  });

  it("follows streaming rows' sizes, uploading them anew where the scale changed", async () => {
    const n = 12_000;
    const x = Float64Array.from({ length: n }, (_, i) => i % 10);
    const data = table({ x, y: x.slice().reverse(), size: x.map((v) => v + 1) }, { maxRows: n });
    const chart = createChart(host, {
      theme: CLEAR,
      x: { domain: [0, 10] },
      y: { domain: [0, 10] },
      marks: [point(data, { x: "x", y: "y", size: "size", fillOpacity: 0.5 })],
    });
    await chart.loading;
    const append = (size: number) => {
      data.append({ x: [5], y: [0.5], size: [size] });
      chart.render();
    };
    append(2);
    const whole = vi.spyOn(WebGL2RenderingContext.prototype, "bufferData");
    append(10);
    expect(whole).not.toHaveBeenCalled();
    // The last point's size is its own: 12 pixels in radius.
    const canvas = chart.root.querySelector("canvas")!;
    const ratio = canvas.width / canvas.clientWidth;
    const [px, py] = [chart.toPixel(5, { axis: "x" })!, chart.toPixel(0.5, { axis: "y" })!];
    const alpha = (dx: number) =>
      canvas.getContext("2d")!.getImageData((px + dx) * ratio, py * ratio, 1, 1).data[3];
    expect(alpha(10)).toBeGreaterThan(100);
    expect(alpha(14)).toBe(0);
    append(1000);
    expect(whole).toHaveBeenCalled();
    whole.mockRestore();
    chart.destroy();
  });

  it("uploads a view's rows once they change, not as the axes move", async () => {
    const n = 40_000;
    const data = table({
      x: Float64Array.from({ length: n }, (_, i) => (i % 2 ? 2 : 8)),
      y: new Float64Array(n).fill(5),
      kind: Array.from({ length: n }, (_, i) => (i % 2 ? "a" : "b")),
    });
    const view = rowView(data, { filter: col("kind").eq("a") });
    const marks = [point(view, { x: "x", y: "y", radius: 1 })];
    const options = (domain: [number, number]) => ({
      theme: CLEAR,
      x: { domain, grid: false },
      y: { domain: [0, 10] as const, grid: false },
      marks,
    });
    const chart = createChart(host, options([0, 10]));
    await chart.loading;
    expect(pixel(chart, 2, 5)[3]).toBeGreaterThan(0);
    const whole = vi.spyOn(WebGL2RenderingContext.prototype, "bufferData");
    chart.update(options([1, 9]));
    chart.render();
    expect(whole).not.toHaveBeenCalled();
    view.setQuery({ filter: col("kind").eq("b") });
    chart.render();
    expect(pixel(chart, 2, 5)[3]).toBe(0);
    expect(pixel(chart, 8, 5)[3]).toBeGreaterThan(0);
    data.append({ x: [5], y: [5], kind: ["b"] });
    chart.render();
    expect(pixel(chart, 5, 5)[3]).toBeGreaterThan(0);
    expect(paints).not.toContain(false);
    whole.mockRestore();
    chart.destroy();
  });

  it("draws opaque points at one place as one, and none past the plot for a larger selected look", async () => {
    // Row 0 stands 11 px above the plot, row 1 alone at 2, the others together at 8.
    const n = 12_000;
    const data = table({
      x: Float64Array.from({ length: n }, (_, i) => (i === 0 ? 5 : i === 1 ? 2 : 8)),
      y: Float64Array.from({ length: n }, (_, i) => (i === 0 ? 10.4 : 5)),
    });
    const store = selectionStore(data);
    const chart = createChart(host, {
      theme: CLEAR,
      x: { domain: [0, 10], grid: false },
      y: { domain: [0, 10], grid: false },
      marks: [point(data, { x: "x", y: "y", radius: 3, selected: { radius: 40 } })],
      rowSelection: rowSelection({ store, channel: "pick" }),
    });
    await chart.loading;
    const canvas = chart.root.querySelector("canvas")!;
    const ratio = canvas.width / canvas.clientWidth;
    // A disc's alphas along a line through its center.
    const disc = (x: number) => {
      const [px, py] = [chart.toPixel(x, { axis: "x" })!, chart.toPixel(5, { axis: "y" })!];
      const from = Math.round((px - 5) * ratio);
      const row = canvas.getContext("2d")!.getImageData(from, py * ratio, 10 * ratio, 1).data;
      return row.filter((_, i) => i % 4 === 3).reduce((sum, alpha) => sum + alpha, 0);
    };
    // As wide as one: the places' own offsets in a pixel change the edges by less than half of one.
    expect(Math.abs(disc(8) - disc(2))).toBeLessThan(128);
    store.set("pick", selectWhere(col("y").gt(10)));
    chart.render();
    expect(paints).not.toContain(false);
    expect(pixel(chart, 5, 9.9)[3]).toBe(0);
    chart.destroy();
  });

  it("keeps a selection's points on the GPU, dimmed and not, on axes and maps", async () => {
    const n = 12_000;
    // All but one row at one place.
    const data = table({
      lon: Float64Array.from({ length: n }, (_, i) => (i ? 10 : 0)),
      lat: new Float64Array(n),
      size: new Float64Array(n).fill(3),
    });
    const place = { size: "size", fill: "#000000", fillOpacity: 1, strokeWidth: 0 } as const;
    for (const config of [
      { marks: [point(data, { x: "lon", y: "lat", ...place })] },
      { marks: [geopoint(data, { longitude: "lon", latitude: "lat", ...place })] },
    ]) {
      const store = selectionStore(data);
      const chart = createChart(host, {
        ...config,
        theme: CLEAR,
        rowSelection: rowSelection({ store, channel: "brush" }),
      });
      await chart.loading;
      paints = [];
      store.set("brush", selectWhere(col("lon").gt(5)));
      chart.render();
      expect(paints).toEqual([true, true]);
      const canvas = chart.root.querySelector("canvas")!;
      const { data: pixels } = canvas
        .getContext("2d")!
        .getImageData(0, 0, canvas.width, canvas.height);
      // The row left out alone, at a quarter, and the others over each other.
      const alphas = new Set(pixels.filter((_, i) => i % 4 === 3));
      expect(alphas).toContain(64);
      expect(alphas).toContain(255);
      chart.destroy();
    }
  });

  it("keeps precision for extreme values and resolves any CSS color", async () => {
    const chart = createChart(host, {
      x: { domain: [0, 10e100], grid: false },
      y: { domain: [0, 10], grid: false },
      marks: [
        point(cloudTable(150_000, 1e100), { x: "x", y: "y", radius: 4, fill: "color(srgb 1 0 0)" }),
      ],
    });
    await chart.loading;
    expect(paints).toEqual([true]);
    expect(Array.from(pixel(chart, 5e100, 5))).toEqual([255, 0, 0, 255]);
    chart.destroy();
  });

  it("places points on the CPU when the GPU would lose precision or overflow", async () => {
    // One far-away point makes the data's span huge; zoomed near zero, the
    // GPU representation is too coarse, so the CPU draws the points.
    const far = cloudTable(150_000);
    far.set("x", 3, -1e16);
    const zoomed = createChart(host, {
      theme: CLEAR,
      x: { domain: [4, 6], grid: false },
      y: { domain: [0, 10], grid: false },
      marks: [point(far, { x: "x", y: "y", radius: 4, fill: "#000000" })],
    });
    await zoomed.loading;
    expect(paints).toEqual([false]);
    expect(pixel(zoomed, 5, 5)[3]).toBe(255);
    zoomed.destroy();
    paints = [];
    const huge = cloudTable(150_000);
    huge.set("x", 3, -1e308);
    huge.set("x", 4, 1e308);
    const overflow = createChart(host, {
      theme: CLEAR,
      x: { domain: [0, 10], grid: false },
      y: { domain: [0, 10], grid: false },
      marks: [point(huge, { x: "x", y: "y", radius: 4, fill: "#000000" })],
    });
    await overflow.loading;
    expect(paints).toEqual([false]);
    expect(pixel(overflow, 5, 5)[3]).toBe(255);
    overflow.destroy();
  });

  it("finds points under the pointer and exports them as SVG", async () => {
    const chart = createChart(host, {
      x: { domain: [0, 10] },
      y: { domain: [0, 10] },
      marks: [point(cloudTable(150_000), { x: "x", y: "y" })],
    });
    await chart.loading;
    const inspection = chart.inspect(
      chart.toPixel(5, { axis: "x" })!,
      chart.toPixel(5, { axis: "y" })!,
    );
    expect(inspection?.value).toBe(5);
    expect(chart.toSVG()).toContain("<path");
    chart.destroy();
  });
});

describe("notched box plots", () => {
  it.each([false, true])(
    "fills the notch waist on Canvas and exports the retained SVG path (horizontal %s)",
    (horizontal) => {
      const data = table({
        group: ["a"],
        low: [0],
        q1: [25],
        median: [50],
        q3: [75],
        high: [100],
        count: [100],
      });
      const fields = {
        low: "low",
        q1: "q1",
        median: "median",
        q3: "q3",
        high: "high",
        count: "count",
        notch: true,
        fillOpacity: 1,
        fill: "#f00",
      } as const;
      const mark = boxplot(
        data,
        horizontal ? { y: "group", ...fields } : { x: "group", ...fields },
      );
      const svg = createChart(host, { theme: CLEAR, renderer: "svg", marks: [mark] });
      const path = svg.root.querySelector('svg [data-kind="area"]')!;
      expect(path.getAttribute("d")).toMatch(/^M.*Z$/);
      expect(svg.toSVG()).toContain(`d="${path.getAttribute("d")}"`);
      svg.destroy();
      const chart = createChart(host, { theme: CLEAR, renderer: "canvas", marks: [mark] });
      const model = modelOf(chart);
      const panel = model.panels()[0]!;
      const along = horizontal ? panel.y : panel.x;
      const across = horizontal ? panel.x : panel.y;
      const center = along.map(0);
      const half = (along.bandwidth! * 0.7) / 2;
      const context = chart.root.querySelector("canvas")!.getContext("2d")!;
      const ratio = context.canvas.width / context.canvas.clientWidth;
      const alpha = (offset: number, value: number) => {
        const [x, y] = horizontal
          ? [across.map(value), center + offset]
          : [center + offset, across.map(value)];
        return context.getImageData(Math.round(x * ratio), Math.round(y * ratio), 1, 1).data[3]!;
      };
      // The median waist is half as wide as the box. Just above q1 the full side fills.
      expect(alpha(half * 0.3, 50)).toBe(255);
      expect(alpha(half * 0.8, 50)).toBe(0);
      expect(alpha(half * 0.8, 30)).toBe(255);
      expect(alpha(half * 1.1, 30)).toBe(0);
      chart.destroy();
    },
  );
});

it.each(["svg", "canvas"] as const)(
  "renders horizontal and dodged histograms in %s with bin inspection",
  async (renderer) => {
    const data = table({ v: [1, 1, 3, 3], g: ["a", "b", "a", "b"] });
    for (const horizontal of [false, true]) {
      const mark = histogram(data, {
        ...(horizontal ? { y: "v" } : { x: "v" }),
        bins: [0, 2, 4],
        series: "g",
        dodge: true,
        fill: "#ff0000",
      });
      const chart = createChart(host, { renderer, marks: [mark] });
      const model = modelOf(chart);
      const scene = model.scene(estimateText);
      const rectangles = scene.panels[0]!.marks.filter((m): m is RectGeometry => m.kind === "rect");
      expect(rectangles).toHaveLength(2);
      expect(rectangles.every((r) => r.count === 2 && r.fillOpacity === 1)).toBe(true);
      expect(chart.toSVG()).toMatch(/fill="#ff0000"/);
      if (renderer === "svg")
        expect(chart.root.querySelectorAll('[data-kind="rect"]')).toHaveLength(2);
      else {
        const ctx = chart.root.querySelector("canvas")!.getContext("2d")!;
        const ratio = ctx.canvas.width / ctx.canvas.clientWidth;
        for (const rect of rectangles) {
          const [x, y, w, h] = rect.rects;
          const pixel = ctx.getImageData(
            Math.round((x! + w! / 2) * ratio),
            Math.round((y! + h! / 2) * ratio),
            1,
            1,
          ).data;
          expect([...pixel]).toEqual([255, 0, 0, 255]);
        }
      }
      hover(
        chart.root,
        xScale(model)!.map(horizontal ? 0.5 : 1),
        yScale(model)!.map(horizontal ? 1 : 0.5),
      );
      await frame();
      expect(tooltipOf(chart.root).textContent).toContain("a, v 0 – 2");
      // Each series is a stop; a bin's stop reads both series' bins there.
      expect(stopsOf(model, "")).toHaveLength(2);
      expect(positionOf(model, model.series()[0]!.key, 0)!.points).toHaveLength(2);
      chart.destroy();
    }
  },
);
describe("split violins", () => {
  it.each([false, true])(
    "paints each half in its color, whatever its interior (horizontal %s)",
    (horizontal) => {
      const data = table({
        g: Array(10).fill("a") as string[],
        s: [
          "first",
          "first",
          "first",
          "first",
          "first",
          "second",
          "second",
          "second",
          "second",
          "second",
        ],
        v: [1, 2, 3, 4, 5, 1, 2, 3, 4, 5],
      });
      for (const inner of horizontal ? (["box"] as const) : (["quartiles"] as const)) {
        const mark = violin(data, {
          ...(horizontal ? ({ x: "v", y: "g" } as const) : ({ x: "g", y: "v" } as const)),
          series: "s",
          split: true,
          inner,
          fillOpacity: 1,
        });
        const options = { marks: [mark], theme: { tokens: { palette: ["#ff0000", "#0000ff"] } } };
        const svg = createChart(host, { ...options, renderer: "svg" });
        const paths = [...svg.root.querySelectorAll('svg [data-kind="area"]')];
        expect(paths).toHaveLength(2);
        for (const path of paths) expect(svg.toSVG()).toContain(`d="${path.getAttribute("d")}"`);
        expect(svg.root.querySelectorAll('svg [stroke-dasharray="4 3"]').length).toBe(
          inner === "quartiles" ? 2 : 0,
        );
        svg.destroy();
        const dashes = vi.spyOn(CanvasRenderingContext2D.prototype, "setLineDash");
        const chart = createChart(host, { ...options, renderer: "canvas" });
        const model = modelOf(chart);
        const panel = model.panels()[0]!;
        const along = horizontal ? panel.y : panel.x;
        const across = horizontal ? panel.x : panel.y;
        const center = along.map(0);
        const context = chart.root.querySelector("canvas")!.getContext("2d")!;
        const ratio = context.canvas.width / context.canvas.clientWidth;
        const pixel = (side: number) => {
          const offset = side * along.bandwidth! * 0.1;
          const [x, y] = horizontal
            ? [across.map(3), center + offset]
            : [center + offset, across.map(3)];
          return Array.from(
            context.getImageData(Math.round(x * ratio), Math.round(y * ratio), 1, 1).data,
          );
        };
        expect(pixel(horizontal ? 1 : -1)).toEqual([255, 0, 0, 255]);
        expect(pixel(horizontal ? -1 : 1)).toEqual([0, 0, 255, 255]);
        if (inner === "quartiles") expect(dashes).toHaveBeenCalledWith([4, 3]);
        expect(chart.toSVG().includes('stroke-dasharray="4 3"')).toBe(inner === "quartiles");
        chart.destroy();
        dashes.mockRestore();
      }
    },
  );
});

describe("heatmaps on number axes in the browser", () => {
  const cells = () =>
    table({
      x: Float64Array.from({ length: 100 }, (_, i) => i % 10),
      y: Float64Array.from({ length: 100 }, (_, i) => Math.floor(i / 10)),
      v: Float64Array.from({ length: 100 }, (_, i) => i),
    });
  const at = (target: Element, type: string, px: number, py: number) => {
    const rect = target.getBoundingClientRect();
    const init = {
      bubbles: true,
      cancelable: true,
      clientX: rect.left + px,
      clientY: rect.top + py,
    };
    target.dispatchEvent(
      type === "wheel"
        ? new WheelEvent("wheel", {
            ctrlKey: true,
            ...init,
            deltaY: -200,
          })
        : new PointerEvent(type, { ...init, button: 0, pointerId: MOUSE }),
    );
  };

  it("zoom with the wheel, zoom to a brushed rectangle, and show the cell under the pointer", async () => {
    const chart = createChart(host, {
      renderer: "canvas",
      interaction: { zoom: "xy", brush: "xy" },
      marks: [heatmap(cells(), { x: "x", y: "y", color: "v" })],
    });
    await chart.loading;
    const { plot } = modelOf(chart).panels()[0]!;
    at(chart.root, "wheel", plot.x + plot.width / 2, plot.y + plot.height / 2);
    const zoomed = chart.getViewport();
    expect(zoomed.x![1] - zoomed.x![0]).toBeLessThan(10);
    expect(zoomed.y![1] - zoomed.y![0]).toBeLessThan(10);
    chart.root.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    chart.render();
    // A rectangle from cell (2, 2) to (6, 5) zooms to the values it covers.
    const { x, y } = modelOf(chart).panels()[0]!;
    at(chart.root, "pointerdown", x.map(2), y.map(2));
    at(chart.root, "pointermove", x.map(4), y.map(4));
    at(chart.root, "pointerup", x.map(6), y.map(5));
    const view = chart.getViewport();
    expect(view.x![0]).toBeCloseTo(2, 1);
    expect(view.x![1]).toBeCloseTo(6, 1);
    expect(view.y![0]).toBeCloseTo(2, 1);
    expect(view.y![1]).toBeCloseTo(5, 1);
    chart.render();
    const panel = modelOf(chart).panels()[0]!;
    hover(chart.root, panel.x.map(3), panel.y.map(4));
    await frame();
    expect(tooltipOf(chart.root).style.display).toBe("block");
    expect(tooltipOf(chart.root).textContent).toContain("43");
    chart.destroy();
  });
});

it.each([
  ["-", []],
  ["--", [7.4, 3.2]],
  [":", [2, 3.3]],
  ["-.", [12.8, 3.2, 2, 3.2]],
] as const)("renders dash %s in live SVG and Canvas", (dash, expected) => {
  const data = table({ x: [0, 1], y: [1, 2] });
  const marks = [
    line(data, { x: "x", y: "y", dash, strokeWidth: 2 }),
    rule({ y: 1, dash, strokeWidth: 2 }),
    custom({
      draw({ path }) {
        path("M0 0L10 10", { stroke: "red", strokeWidth: 2, dash });
      },
    }),
  ];
  const svg = createChart(host, { marks, renderer: "svg" });
  expect(svg.root.querySelectorAll('[stroke-dasharray]:not([stroke-dasharray=""])').length).toBe(
    expected.length ? 3 : 0,
  );
  for (const path of svg.root.querySelectorAll('[stroke-dasharray]:not([stroke-dasharray=""])'))
    expect(path.getAttribute("stroke-dasharray")).toBe(expected.join(" "));
  svg.destroy();
  const dashes = vi.spyOn(CanvasRenderingContext2D.prototype, "setLineDash");
  const canvas = createChart(host, { marks, renderer: "canvas" });
  expect(dashes).toHaveBeenCalledWith([...expected]);
  canvas.destroy();
  dashes.mockRestore();
});
