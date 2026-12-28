// What a chart with many points draws before the GPU painter has loaded: a
// canvas draws them, but for at least 100,000 points alike along axes, which
// wait whole, a selection's part of them too. Its own file, in which the
// painter never arrives.

import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { col } from "../../src/data/expr.ts";
import { rowView } from "../../src/data/row-view.ts";
import { selectionStore, selectWhere } from "../../src/data/selection.ts";
import { table } from "../../src/data/table.ts";
import { createChart } from "../../src/dom/chart.ts";
import { geopoint } from "../../src/marks/geopoint.ts";
import { point } from "../../src/marks/point.ts";
import { rowSelection } from "../../src/model/row-selection.ts";

vi.mock("../../src/render/webgl.ts", () => ({
  loadedPainter: () => undefined,
  painterFor: () => new Promise(() => {}),
}));

// Served before the first chart asks for it: the runner fails where a file
// ends, as these tests soon do, with a mocked module on its way.
beforeAll(() => import("../../src/render/webgl.ts"));

let host: HTMLDivElement;

beforeEach(() => {
  host = document.createElement("div");
  host.style.cssText = "width:400px;height:300px";
  document.body.append(host);
});

afterEach(() => host.remove());

const n = 100_001;
const data = table({
  row: Float64Array.from({ length: n }, (_, i) => i),
  x: Float64Array.from({ length: n }, (_, i) => (i % 400) / 10),
  y: Float64Array.from({ length: n }, (_, i) => Math.floor(i / 400) / 10),
  size: Float64Array.from({ length: n }, (_, i) => 1 + (i % 5)),
});
const at = { x: "x", y: "y" } as const;
const places = geopoint(data, { longitude: "x", latitude: "y" });

/** The share of the canvas the first frame painted, with one row selected or none. */
function painted(mark: Parameters<typeof createChart>[1]["marks"][number], selected?: boolean) {
  const store = selectionStore(data);
  if (selected) store.set("pick", selectWhere(col("row").eq(n >> 1)));
  const chart = createChart(host, {
    marks: [mark],
    renderer: "canvas",
    theme: { tokens: { background: "transparent" } },
    x: { grid: false },
    y: { grid: false },
    ...(selected && { rowSelection: rowSelection({ store, channel: "pick" }) }),
  });
  expect(chart.loading).toBeDefined();
  const canvas = chart.root.querySelector("canvas")!;
  const { data: pixels } = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height);
  let count = 0;
  for (let i = 3; i < pixels.length; i += 4) if (pixels[i]! > 0) count++;
  chart.destroy();
  return count / (pixels.length / 4);
}

it.each([
  ["points of several sizes", point(data, { ...at, size: "size" })],
  ["ringed points", point(data, { ...at, strokeWidth: 1 })],
  ["a view's rows", point(rowView(data, {}), at)],
  ["a map's points", places],
])("draws %s at once, all of them where one is selected", (_, mark) => {
  expect(painted(mark)).toBeGreaterThan(0.2);
  expect(painted(mark, true)).toBeGreaterThan(0.2);
});

it("leaves 100,000 points alike out, whole", () => {
  const plain = point(data, at);
  expect(painted(plain)).toBe(0);
  expect(painted(plain, true)).toBe(0);
});
