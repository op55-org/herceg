// Novi's dashboard cards and wide maps. Use the local tile service even
// for the examples with a real provider's credit.
import { afterEach, describe, expect, it } from "vitest";
import { selectionStore } from "../../src/data/selection.ts";
import { table } from "../../src/data/table.ts";
import { type Chart, type ChartOptions, createChart } from "../../src/dom/chart.ts";
import { measurer } from "../../src/dom/measurers.ts";
import { panel as cell, grid, inset } from "../../src/layout.ts";
import { geopoint } from "../../src/marks/geopoint.ts";
import { line } from "../../src/marks/line.ts";
import { panels } from "../../src/model/panels.ts";
import { rowSelection } from "../../src/model/row-selection.ts";
import { renderToSVG } from "../../src/render/static.ts";
import type { ChartError } from "../../src/spec/errors.ts";
import type { ProjectionSpec } from "../../src/spec/spec.ts";
import { MOUSE, modelOf } from "./helpers.ts";

const basemap = {
  tiles: "/tiles/light/{z}/{x}/{y}{r}.png",
  attribution: { text: "© OpenStreetMap contributors", url: "/copyright" },
};
const towns = table({
  lon: [18.54, 19.26, 18.64],
  lat: [42.44, 42.9, 42.455],
  name: ["Herceg Novi", "Nikšić", "Zelenika"],
});
const cities = table({
  lon: [-74, 2.35, 139.7],
  lat: [40.7, 48.85, 35.7],
  name: ["New York", "Paris", "Tokyo"],
});
const point = { longitude: "lon", latitude: "lat", labelField: "name", radius: 4 } as const;
const marks = [geopoint(towns, point)];
const world = { type: "mercator", fit: "world" } as const;
const hosts: HTMLElement[] = [];
const charts: Chart[] = [];
const mount = (width: number, height: number, options: ChartOptions) => {
  const host = document.createElement("div");
  host.style.cssText = `width:${width}px;height:${height}px`;
  document.body.append(host);
  hosts.push(host);
  const chart = createChart(host, { renderer: "svg", animation: false, basemap, ...options });
  charts.push(chart);
  return chart;
};
afterEach(() => {
  for (const chart of charts.splice(0)) chart.destroy();
  for (const host of hosts.splice(0)) host.remove();
});
const panel = (chart: Chart) => modelOf(chart).items!.panels[0]!;
const plane = (chart: Chart) => panel(chart).result.plane!;
const images = (chart: Chart) => [...chart.root.querySelectorAll("svg image")];
const credit = (chart: Chart) => chart.root.querySelector("a")?.parentElement;
const positions = (root: ParentNode) =>
  [...root.querySelectorAll("circle")].map((circle) => ({
    x: Number(circle.getAttribute("cx")),
    y: Number(circle.getAttribute("cy")),
  }));
const hasTiles = (chart: Chart) =>
  expect.poll(() => images(chart).length, { timeout: 5000 }).toBeGreaterThan(0);

describe("the strip below a street map", () => {
  const fits: ProjectionSpec["fit"][] = [
    undefined,
    "world",
    [
      [18.54, 42.44],
      [19.26, 42.9],
    ],
  ];
  it.each(fits.map((fit) => ({ fit })))(
    "keeps the whole opening view above the credit, fit $fit",
    async ({ fit }) => {
      const options = {
        marks,
        basemap,
        ...(fit && { projection: { type: "mercator", fit } as const }),
      };
      const chart = mount(360, 240, { ...options, interaction: { zoom: true, toolbar: false } });
      await chart.ready;
      await hasTiles(chart);
      const box = credit(chart)!.getBoundingClientRect();
      const origin = chart.root.getBoundingClientRect();
      const { plot } = panel(chart);
      expect(box.top - origin.top).toBeCloseTo(plot.y + plot.height, 1);
      const points = positions(chart.root);
      expect(points).toHaveLength(3);
      for (const { x, y } of points) {
        expect(y + point.radius).toBeLessThan(box.top - origin.top);
        expect(
          document.elementFromPoint(origin.left + x, origin.top + y)?.closest("a"),
        ).toBeFalsy();
        expect(chart.inspect(x, y)).toBeDefined();
      }
      const svg = renderToSVG(
        { ...options, width: 360, height: 240 },
        { measureText: measurer(document) },
      );
      expect(svg).not.toMatch(/<image|OpenStreetMap/);
      expect(positions(new DOMParser().parseFromString(svg, "image/svg+xml"))).toEqual(points);
    },
  );

  it("wraps a small card's full credit down to the last usable pixel, then reports the lack of room", async () => {
    const errors: ChartError[] = [];
    const chart = mount(120, 110, {
      marks: [geopoint(table({ lon: [18.54], lat: [42.44], name: ["Herceg Novi"] }), point)],
      onError: (error) => errors.push(error),
    });
    await chart.ready;
    await hasTiles(chart);
    const box = credit(chart)!;
    expect(box.textContent).toBe(basemap.attribution.text);
    expect(box.offsetHeight).toBeGreaterThan(parseFloat(getComputedStyle(box).lineHeight));
    expect(box.scrollWidth).toBeLessThanOrEqual(box.clientWidth);
    const host = chart.root.parentElement!;
    // Derive the threshold from the platform's own line widths and the
    // mark's radius, its 1 px stroke and the 1 px minimum fitted span.
    const last = 110 - panel(chart).plot.height + 2 * point.radius + 2;
    host.style.height = `${last}px`;
    chart.render();
    await hasTiles(chart);
    expect(errors).toEqual([]);
    expect(positions(chart.root)[0]!.y + point.radius).toBeLessThan(box.offsetTop);
    host.style.height = `${last - 1}px`;
    chart.render();
    await expect
      .poll(() => errors.map(({ code, path }) => [code, path]))
      .toEqual([["layout-failed", "basemap.attribution"]]);
    expect(images(chart)).toEqual([]);
    expect(getComputedStyle(box).visibility).toBe("hidden");
    expect(positions(chart.root)).toHaveLength(1);
  });

  it("keeps wide Unicode spaces in the measured and displayed credit", async () => {
    const text = Array(10).fill("AA").join("\u2003");
    const chart = mount(57, 285, {
      marks,
      basemap: { ...basemap, attribution: { ...basemap.attribution, text } },
    });
    await chart.ready;
    await hasTiles(chart);
    const box = credit(chart)!;
    expect(box.textContent).toBe(text);
    expect(box.offsetHeight).toBeLessThanOrEqual(panel(chart).result.basemap!.credit!.strip.height);
    expect(box.offsetTop).toBeGreaterThanOrEqual(panel(chart).plot.y + panel(chart).plot.height);
  });

  it.each(["\u00a0", "\u202f"])("measures a nonbreaking space in a word, %j", async (space) => {
    const text = `A${space}A`;
    // One monospace glyph per line, plus chart and credit padding.
    const width = Math.ceil(measurer(document)("A", "10px monospace"));
    const chart = mount(width + 24, 100, {
      marks,
      theme: { style: { text: { font: "monospace", fontSize: 10 } } },
      basemap: { ...basemap, attribution: { ...basemap.attribution, text } },
    });
    await chart.ready;
    await hasTiles(chart);
    const box = credit(chart)!;
    expect(box.textContent).toBe(text);
    expect(box.offsetHeight).toBeLessThanOrEqual(panel(chart).result.basemap!.credit!.strip.height);
  });

  it("keeps the point and reports an 80 by 80 card whose credit cannot fit", async () => {
    const errors: ChartError[] = [];
    const chart = mount(80, 80, {
      marks: [geopoint(table({ lon: [18.54], lat: [42.44], name: ["Herceg Novi"] }), point)],
      onError: (error) => errors.push(error),
    });
    await chart.ready;
    await expect.poll(() => errors[0]?.path).toBe("basemap.attribution");
    expect(errors[0]?.code).toBe("layout-failed");
    expect(positions(chart.root)).toHaveLength(1);
    expect(images(chart)).toHaveLength(0);
  });

  it("places a bottom inset within the plot above the parent's strip", async () => {
    const chart = mount(150, 320, {
      marks: [
        geopoint(towns, { ...point, panel: "main" }),
        geopoint(cities, { ...point, panel: "detail" }),
      ],
      panels: panels(
        cell("main", [
          inset("detail", {
            place: { inside: "bottom-left", inset: 0 },
            width: { fraction: 0.5 },
            height: { px: 130 },
          }),
        ]),
      ),
    });
    await chart.ready;
    await hasTiles(chart);
    const [main, detail] = modelOf(chart).items!.panels;
    const credit = detail!.result.basemap!.credit!.strip;
    expect(credit.y + credit.height).toBeCloseTo(main!.plot.y + main!.plot.height);
    expect(chart.root.querySelectorAll("a")).toHaveLength(2);
    // A wider chart wraps onto fewer lines and just fits an inset
    // that would no longer fit against the old strip.
    const host = chart.root.parentElement!;
    host.style.width = "390px";
    host.style.height = `${320 - main!.plot.height + 129}px`;
    chart.render();
    const [wider, insetPanel] = modelOf(chart).items!.panels;
    expect(wider!.plot.height).toBeGreaterThan(130);
    const strip = insetPanel!.result.basemap!.credit!.strip;
    expect(strip.y + strip.height).toBeCloseTo(wider!.plot.y + wider!.plot.height);
  });

  it("refits a nested inset when its parent can no longer fit a credit", async () => {
    const errors: ChartError[] = [];
    const corner = { place: { inside: "bottom-left", inset: 0 } } as const;
    const chart = mount(800, 40, {
      legend: false,
      padding: 0,
      marks: ["main", "middle", "detail"].map((panel) => geopoint(towns, { ...point, panel })),
      panels: panels(
        cell("main", [
          inset("middle", {
            ...corner,
            width: { fraction: 0.6 },
            height: { fraction: 0.75 },
            insets: [inset("detail", { ...corner, width: { px: 200 }, height: { px: 10 } })],
          }),
        ]),
      ),
      onError: (error) => errors.push(error),
    });
    await chart.ready;
    const [main, middle, detail] = modelOf(chart).items!.panels;
    expect(main!.result.basemap!.credit).toBeDefined();
    expect(middle!.result.basemap!.credit).toBeUndefined();
    expect(middle!.plot.height).toBeCloseTo(main!.plot.height * 0.75);
    expect(detail!.plot.height).toBeCloseTo(10);
    await hasTiles(chart);
    expect(errors.map((error) => error.path)).toEqual(["basemap.attribution"]);
  });

  it("gives each map its own strip, leaving its neighbor's plot alone", async () => {
    const chart = mount(750, 270, {
      marks: [
        geopoint(towns, { ...point, panel: "a" }),
        geopoint(cities, { ...point, panel: "b" }),
        line(table({ x: [1, 2], y: [3, 4] }), { x: "x", y: "y", panel: "c" }),
      ],
      panels: panels([{ id: "a" }, { id: "b" }, { id: "c" }], grid({ columns: 3 })),
    });
    await chart.ready;
    await hasTiles(chart);
    const links = [...chart.root.querySelectorAll("a")];
    expect(links).toHaveLength(2);
    const plots = () => modelOf(chart).items!.panels.map(({ plot }) => plot);
    const maps = plots();
    for (const [i, plot] of maps.entries()) {
      const box = links[i]!.parentElement!;
      expect(box.offsetLeft).toBeCloseTo(plot.x, 0);
      expect(box.offsetTop).toBeCloseTo(plot.y + plot.height, 0);
    }
    const other = modelOf(chart).panels()[0]!.plot;
    chart.update({ basemap: undefined });
    chart.render();
    expect(modelOf(chart).panels()[0]!.plot).toEqual(other);
    expect(plots().every((plot, i) => plot.height > maps[i]!.height)).toBe(true);
  });
});

function drag(chart: Chart, points: number[][], shiftKey = false) {
  // A 1366 px map extends beyond the width of the test frame.
  chart.root.setPointerCapture = () => {};
  const { left, top } = chart.root.getBoundingClientRect();
  const send = (type: string, [x, y]: number[]) =>
    chart.root.dispatchEvent(
      new PointerEvent(type, {
        bubbles: true,
        pointerId: MOUSE,
        pointerType: "mouse",
        isPrimary: true,
        shiftKey,
        button: 0,
        buttons: type === "pointerup" ? 0 : 1,
        clientX: left + x!,
        clientY: top + y!,
      }),
    );
  send("pointerdown", points[0]!);
  for (const p of points.slice(1)) send("pointermove", p);
  send("pointerup", points.at(-1)!);
  chart.render();
}

const press = (chart: Chart, key: string) =>
  chart.root.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));

describe("one world", () => {
  it("centers it once, holds four world-width drags and reads and lassos each city once", async () => {
    const store = selectionStore(cities);
    const chart = mount(1366, 300, {
      projection: world,
      marks: [geopoint(cities, point)],
      interaction: { zoom: true, brush: "lasso", toolbar: false },
      rowSelection: rowSelection({ store, channel: "picked" }),
    });
    await chart.ready;
    await hasTiles(chart);
    const points = positions(chart.root);
    expect(points).toHaveLength(3);
    const tiles = images(chart);
    expect(tiles).toHaveLength(1);
    const x = Number(tiles[0]!.getAttribute("x"));
    const side = Number(tiles[0]!.getAttribute("width"));
    expect(x + side / 2).toBeCloseTo(683, 0);
    for (let i = 0; i < 4; i++) {
      drag(
        chart,
        [
          [200, 150],
          [473, 150],
        ],
        true,
      );
      expect(positions(chart.root)).toEqual(points);
      expect(images(chart)).toHaveLength(1);
    }
    chart.root.focus();
    press(chart, "Home");
    for (const [i, name] of ["New York", "Paris", "Tokyo"].entries()) {
      if (i) press(chart, "ArrowRight");
      await expect.poll(() => chart.root.querySelector("[aria-live]")?.textContent).toContain(name);
      expect(chart.inspect(points[i]!.x, points[i]!.y)).toMatchObject({
        key: JSON.stringify([0, i]),
      });
    }
    drag(chart, [
      [x, 70],
      [x + side, 70],
      [x + side, 180],
      [x, 180],
      [x, 70],
    ]);
    const selection = store.get("picked");
    expect(selection?.kind === "rows" && [...selection.rows.positions()]).toEqual([0, 1, 2]);
  });

  it("limits pans at every scale and zooms out from a fitted box only as far as the world", async () => {
    const chart = mount(540, 300, {
      projection: {
        type: "mercator",
        fit: [
          [17, 40],
          [20, 44],
        ],
      },
      marks,
      interaction: { zoom: true },
    });
    await chart.ready;
    await hasTiles(chart);
    // A box within bounds stays exactly as requested, even though the
    // projection adds room on the longer side to preserve aspect ratio.
    const box = { x: [-1, 1], y: [-1, 1] } as const;
    chart.setViewport(box);
    expect(chart.getViewport()).toMatchObject(box);
    chart.setViewport(null);
    chart.root.focus();
    for (let i = 0; i < 30; i++) press(chart, "-");
    chart.render();
    const { plot } = panel(chart);
    const whole = panel(chart).result.basemap!;
    expect(2 * Math.PI * whole.k).toBeCloseTo(plot.height - 11, 5);
    press(chart, "-");
    chart.render();
    expect(panel(chart).result.basemap!.k).toBeCloseTo(whole.k, 7);
    for (const factor of [1, 1.25, 3, 20, 256]) {
      for (const direction of [-1, 1]) {
        const low = 100 * direction;
        chart.setViewport({
          x: [low, low + plot.width / whole.k / factor],
          y: [low, low + plot.height / whole.k / factor],
        });
        chart.render();
        const base = panel(chart).result.basemap!;
        expect(base.k).toBeCloseTo(whole.k * factor, 4);
        for (const axis of [plane(chart).x, plane(chart).y]) {
          const [from, to] = axis.domain;
          expect(from).toBeLessThan(Math.PI);
          expect(to).toBeGreaterThan(-Math.PI);
        }
        expect(chart.getViewport().x![0]).toBeCloseTo(plane(chart).x.domain[0], 7);
      }
    }
  });
});
