// What a chart with many points shows before the GPU painter has loaded:
// from 200,000 points it starts without them, whatever their looks; and
// points on screen, asked for by `render`, printed, or whose painter takes
// too long are drawn. Its own file, in which the painter comes only when a
// test says so.

import { afterEach, beforeAll, beforeEach, expect, it, onTestFinished, vi } from "vitest";
import { col } from "../../src/data/expr.ts";
import { rowView } from "../../src/data/row-view.ts";
import { selectionStore, selectWhere } from "../../src/data/selection.ts";
import { table } from "../../src/data/table.ts";
import { anchor } from "../../src/dom/anchors.ts";
import { type Chart, createChart } from "../../src/dom/chart.ts";
import { geopoint } from "../../src/marks/geopoint.ts";
import { point } from "../../src/marks/point.ts";
import { surface } from "../../src/marks/surface.ts";
import { rowSelection } from "../../src/model/row-selection.ts";
import type { CloudPainter } from "../../src/scene/scene.ts";
import { field, hills } from "../helpers/fields.ts";
import { frames, until } from "./frames.ts";
import { collectUntilGone, whatHolds } from "./helpers.ts";

/** Ends the last chart's wait for a painter, with one or none. */
let give: ((painter?: CloudPainter) => void) | undefined;
const painterFor = vi.fn(
  () =>
    new Promise<CloudPainter | undefined>((resolve) => {
      give = resolve;
    }),
);
/** A painter that says it draws what it is given. */
const painter = () => ({
  usable: true,
  bytes: 0,
  paint: vi.fn(() => true),
  paintNetwork: () => false,
  endFrame: vi.fn(),
  release: vi.fn(),
});
vi.mock("../../src/render/webgl.ts", () => ({
  loadedPainter: () => undefined,
  painterFor: () => painterFor(),
}));

// Served before the first chart asks for it: the runner fails where a file
// ends, as these tests soon do, with a mocked module on its way.
beforeAll(() => import("../../src/render/webgl.ts"));

let host: HTMLDivElement;
let chart: Chart;

/** Has the last chart wait no longer: its three seconds pass when a test says so, however slow the machine. */
let hurry: (() => void) | undefined;
const { setTimeout, clearTimeout } = globalThis;

beforeEach(() => {
  give = hurry = undefined;
  vi.stubGlobal(
    "setTimeout",
    (run: (...args: unknown[]) => void, ms?: number, ...args: unknown[]) => {
      if (ms !== 3000) return setTimeout(run, ms, ...args);
      hurry = () => run(...args);
      return -1;
    },
  );
  vi.stubGlobal("clearTimeout", (id?: number) => {
    if (id === -1) hurry = undefined;
    else clearTimeout(id);
  });
  host = document.createElement("div");
  host.style.cssText = "width:400px;height:300px";
  document.body.append(host);
});

afterEach(() => {
  chart.destroy();
  vi.unstubAllGlobals();
  host.remove();
});

const LIMIT = 200_000;
/** `n` points over the same square, however many. */
const spread = (n: number) => ({
  x: Float64Array.from({ length: n }, (_, i) => ((i * 397) % 400) / 10),
  y: Float64Array.from({ length: n }, (_, i) => ((i * 7919) % 250) / 10),
});
const data = table({
  ...spread(LIMIT),
  row: Float64Array.from({ length: LIMIT }, (_, i) => i),
  size: Float64Array.from({ length: LIMIT }, (_, i) => 1 + (i % 5)),
  kind: Array.from({ length: LIMIT }, (_, i) => `k${i % 8}`),
});
const at = { x: "x", y: "y" } as const;
type Options = Parameters<typeof createChart>[1];

function mount(marks: Options["marks"], options: Partial<Options> = {}, inside = host) {
  chart = createChart(inside, {
    marks,
    renderer: "canvas",
    theme: { tokens: { background: "transparent" } },
    x: { grid: false },
    y: { grid: false },
    ...options,
  });
}

/** How many of the canvas' pixels are painted, or are as `is` says. */
function canvasInk(is = (_r: number, _g: number, _b: number, alpha: number) => alpha > 0): number {
  const canvas = chart.root.querySelector("canvas");
  if (!canvas?.width) return 0;
  const { width, height } = canvas;
  const { data: pixels } = canvas.getContext("2d")!.getImageData(0, 0, width, height);
  let count = 0;
  for (let i = 0; i < pixels.length; i += 4)
    if (is(pixels[i]!, pixels[i + 1]!, pixels[i + 2]!, pixels[i + 3]!)) count++;
  return count;
}
const magenta = () => canvasInk((r, g, b) => r > 200 && g < 80 && b > 200);

/** Whether the points, which cover much of the plot, are on the canvas. */
function drawn(): boolean {
  const canvas = chart.root.querySelector("canvas");
  return !!canvas && canvasInk() > (canvas.width * canvas.height) / 10;
}

// First, before other charts ask.
it("asks for no painter for few points", async () => {
  mount([point(table(spread(1000)), at)]);
  await frames();
  expect(painterFor).not.toHaveBeenCalled();
});

it.each([
  ["alike", point(data, at)],
  ["of several sizes", point(data, { ...at, size: "size" })],
  ["ringed", point(data, { ...at, strokeWidth: 1 })],
  ["of a view's rows", point(rowView(data, {}), at)],
  ["of eight series", point(data, { ...at, series: "kind" })],
  ["in bands, of another shape", point(data, { x: "kind", y: "y", symbol: "diamond" })],
  ["of a map", geopoint(data, { longitude: "x", latitude: "y", size: "size" })],
])("starts without 200,000 points %s, one selected or none", (_, mark) => {
  mount([mark]);
  expect(chart.loading).toBeDefined();
  expect(drawn()).toBe(false);
  chart.destroy();
  const store = selectionStore(data);
  store.set("pick", selectWhere(col("row").eq(7)));
  mount([mark], { rowSelection: rowSelection({ store, channel: "pick" }) });
  expect(drawn()).toBe(false);
});

it("draws fewer points at once, counting all marks' together", () => {
  const some = point(table(spread(LIMIT * 0.6)), at);
  mount([some]);
  expect(drawn()).toBe(true);
  chart.destroy();
  mount([some, some]);
  expect(drawn()).toBe(false);
});

it("never takes points off the screen to wait", async () => {
  const live = table(spread(LIMIT * 0.6));
  mount([point(live, at)]);
  live.append(spread(LIMIT));
  await frames();
  expect(drawn()).toBe(true);
  // With none on screen, it may.
  live.dropFirst(live.length);
  await frames();
  live.append(spread(LIMIT));
  await frames();
  expect(drawn()).toBe(false);
  // Asked for now, they are drawn, and stay.
  chart.render();
  expect(drawn()).toBe(true);
  chart.update({ title: "Later" });
  await frames();
  expect(drawn()).toBe(true);
});

it("keeps points on screen that grow into one of the series left to the painter", async () => {
  const live = table(spread(5000));
  mount([point(live, at), point(data, at)]);
  await chart.ready;
  // None of a chart's points come before the others.
  expect(drawn()).toBe(false);
  chart.update({ marks: [point(live, at)] });
  await frames();
  expect(drawn()).toBe(true);
  live.append(spread(10_000));
  chart.update({ marks: [point(live, at), point(data, at)] });
  await frames();
  expect(drawn()).toBe(true);
});

it("leaves points out as tiles of a street map come in", async () => {
  const marks = [
    geopoint(data, { longitude: "x", latitude: "y", fill: "#ff00ff", fillOpacity: 1, radius: 6 }),
  ];
  const basemap = { tiles: "/tiles/light/{z}/{x}/{y}{r}.png", attribution: { text: "Tests" } };
  mount(marks, { basemap, projection: "mercator" });
  await until(drawn);
  expect(magenta()).toBe(0);
  chart.render();
  expect(magenta()).toBeGreaterThan(1000);
});

const print = (window = globalThis.window) => window.dispatchEvent(new Event("beforeprint"));

it("prints every point, those of a change not drawn yet too, and in a frame of the page", async () => {
  mount([point(data, at)]);
  // As on a canvas with tiles of another origin, which cannot be read.
  const context = CanvasRenderingContext2D.prototype;
  const read = vi.spyOn(context, "getImageData").mockImplementation(() => {
    throw new DOMException("tainted", "SecurityError");
  });
  const copy = vi.spyOn(context, "drawImage");
  print();
  read.mockRestore();
  // Copied onto itself, it prints as an image rather than as shapes.
  const canvas = chart.root.querySelector("canvas")!;
  expect(copy.mock.calls.some(([image]) => image === canvas)).toBe(true);
  copy.mockRestore();
  expect(drawn()).toBe(true);
  chart.destroy();
  mount([point(table(spread(0)), at)]);
  await frames();
  chart.update({ marks: [point(data, at)] });
  print();
  expect(drawn()).toBe(true);
  // Of the page around a frame that prints, nothing is drawn.
  chart.destroy();
  mount([point(data, at)]);
  const around = chart;
  onTestFinished(() => around.destroy());
  around.setCovered(true);
  const frame = document.createElement("iframe");
  document.body.append(frame);
  onTestFinished(() => frame.remove());
  const inner = frame.contentDocument!.createElement("div");
  inner.style.cssText = host.style.cssText;
  frame.contentDocument!.body.append(inner);
  mount([point(data, at)], {}, inner);
  print(frame.contentWindow! as typeof window);
  expect(drawn()).toBe(true);
  chart.destroy();
  chart = around;
  expect(drawn()).toBe(false);
});

it("prints points that came while the chart was covered", async () => {
  mount([point(data, at)]);
  await chart.ready;
  chart.setCovered(true);
  await vi.waitFor(() => expect(give).toBeDefined());
  give!();
  await chart.loading;
  expect(drawn()).toBe(false);
  print();
  expect(drawn()).toBe(true);
  // And waits again after.
  await frames(3);
  chart.update({ marks: [] });
  await frames(3);
  expect(drawn()).toBe(true);
});

it("draws points whose painter takes over three seconds, and has it draw them once it comes", async () => {
  mount([point(data, at)]);
  const { loading } = chart;
  expect(drawn()).toBe(false);
  hurry!();
  expect(drawn()).toBe(true);
  await loading;
  await until(() => give !== undefined);
  const late = painter();
  give!(late);
  await until(() => late.paint.mock.calls.length > 0);
});

it("draws points in time that replace a 3D chart whose painter is on its way, but not the reverse", async () => {
  const deep = surface(field(110, hills), { x: "x", y: "y", z: "z" });
  mount([deep]);
  await chart.ready;
  expect(hurry).toBeUndefined();
  chart.update({ marks: [point(data, at)] });
  await frames();
  expect(drawn()).toBe(false);
  const { loading } = chart;
  hurry!();
  expect(drawn()).toBe(true);
  await loading;
  chart.update({ marks: [deep] });
  await frames();
  const settled = vi.fn();
  void chart.loading!.then(settled);
  await frames();
  expect(settled).not.toHaveBeenCalled();
  chart.destroy();
  mount([point(data, at)]);
  expect(hurry).toBeDefined();
  chart.update({ marks: [deep] });
  await frames();
  expect(hurry).toBeUndefined();
});

it("waits for no painter once it has no points, or is destroyed", async () => {
  mount([point(data, at)]);
  await chart.ready;
  for (const marks of [[], [point(data, at)], []]) {
    const { loading } = chart;
    chart.update({ marks });
    await frames();
    if (!marks.length) {
      await loading;
      expect(chart.loading).toBeUndefined();
    } else expect(chart.loading).toBeDefined();
  }
  chart.update({ marks: [point(data, at)] });
  await frames();
  expect(chart.loading).toBeDefined();
  // `restoreVisibility` awaits it until there is none.
  chart.destroy();
  expect(chart.loading).toBeUndefined();
});

it("lets go of a chart destroyed before its painter came", async () => {
  const gone = await (async () => {
    mount([point(data, at)]);
    const { loading } = chart;
    chart.destroy();
    await loading;
    const ref = new WeakRef(chart as object);
    chart = { destroy() {} } as Chart;
    return ref;
  })();
  await collectUntilGone([gone]);
  expect(gone.deref() === undefined, await whatHolds([gone])).toBe(true);
});

it("leaves a large 3D chart out until its painter comes, `render` or not", async () => {
  mount([surface(field(110, hills), { x: "x", y: "y", z: "z" })]);
  const empty = canvasInk();
  chart.render();
  expect(canvasInk()).toBe(empty);
  await vi.waitFor(() => expect(give).toBeDefined());
  give!();
  await chart.loading;
  expect(canvasInk()).toBeGreaterThan(empty * 2);
});

it("draws on the canvas once no painter can come", async () => {
  mount([point(data, at)]);
  await vi.waitFor(() => expect(give).toBeDefined());
  give!();
  await chart.loading;
  expect(drawn()).toBe(true);
});

it("answers for points not on screen yet", async () => {
  mount([point(data, { ...at, id: "p", itemKey: "row" })]);
  await chart.ready;
  const clicked: unknown[] = [];
  chart.on("click", ({ target }) => clicked.push(target?.kind === "item" && target.row));
  const { plot } = chart.getPanels()[0]!;
  const [x, y] = [plot.x + plot.width / 2, plot.y + plot.height / 2];
  const { row } = chart.inspect(x, y)!.points[0]!;
  const held = anchor(chart, document.createElement("button"), {
    at: { item: { mark: "p", item: [row!] } },
  });
  chart.select([10, 20]);
  const { left, top } = chart.root.getBoundingClientRect();
  const init = { clientX: left + x, clientY: top + y, bubbles: true };
  for (const type of ["pointermove", "pointerdown", "pointerup"])
    chart.root.dispatchEvent(new PointerEvent(type, init));
  chart.root.dispatchEvent(new MouseEvent("click", { ...init, detail: 1 }));
  await until(() => held.shown && clicked.length > 0);
  expect(clicked[0]).toBeTypeOf("number");
  expect(drawn()).toBe(false);
});
