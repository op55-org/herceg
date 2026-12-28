// What a chart shows while the code that cuts long paths (render/large.ts)
// is on its way, late as over a slow network: its own file, so no other
// chart has loaded it before.
import { afterEach, expect, it, vi } from "vitest";
import { type Chart, createChart, line, table } from "../../src/index.ts";

const load = vi.hoisted(() => {
  let arrive = () => {};
  const arrived = new Promise<void>((resolve) => {
    arrive = resolve;
  });
  return { arrive, arrived, painted: 0, asked: 0 };
});
vi.mock("../../src/render/large.ts", async (importOriginal) => {
  await load.arrived;
  const module = await importOriginal<typeof import("../../src/render/large.ts")>();
  const paintLarge: typeof module.paintLarge = (...args) => {
    load.painted++;
    return module.paintLarge(...args);
  };
  return { paintLarge };
});

// The first two times, it cannot load.
vi.mock("../../src/render/canvas.ts", async (importOriginal) => {
  const module = await importOriginal<typeof import("../../src/render/canvas.ts")>();
  const loadLarge = () =>
    load.asked++ > 1 ? module.loadLarge() : Promise.reject(new TypeError("offline"));
  return { ...module, loadLarge };
});

const charts: Chart[] = [];
afterEach(() => {
  for (const chart of charts.splice(0)) {
    const host = chart.root.parentElement;
    chart.destroy();
    host?.remove();
  }
});

/**
 * A line in x order last to first, which no sampling reduces, through the
 * plot's middle: in Firefox, up and down over all of it in enough runs to be
 * cut; in Chrome, straight, of more points than may fit a path, though these
 * do. (Without a GPU, as on CI, Chrome takes a minute for as many turns.)
 */
function long(compiled: boolean): Chart {
  const host = document.createElement("div");
  host.style.cssText = "width:300px;height:200px";
  document.body.append(host);
  const chrome = navigator.userAgent.includes("Chrome/");
  const x = Float64Array.from({ length: chrome ? 650_000 : 9_000 }, (_, i) => -i);
  const y = x.map((_, i) => (chrome ? 0.5 : i % 30 === 15 ? Number.NaN : i % 2));
  const chart = createChart(host, {
    marks: [line(table({ x, y }), { x: "x", y: "y", stroke: "#ff0000", strokeWidth: 60 })],
    renderer: "canvas",
    y: { domain: [0, 1], ...(compiled && { format: { number: ".1f" } }) },
  });
  charts.push(chart);
  return chart;
}

function middle(chart: Chart): number[] {
  const canvas = chart.root.querySelector("canvas")!;
  const copy = document.createElement("canvas").getContext("2d")!;
  copy.drawImage(canvas, -canvas.width / 2, -canvas.height / 2);
  return [...copy.getImageData(0, 0, 1, 1).data];
}

const RED = [255, 0, 0, 255];
const cuts = !/AppleWebKit(?!.*Chrome)/.test(navigator.userAgent);

it.runIf(cuts)(
  "shows the mark where the load fails, says so, and asks again, as with an update",
  async () => {
    const chart = long(false);
    const codes: string[] = [];
    chart.on("error", ({ error }) => codes.push(error.phase));
    chart.render();
    await chart.loading;
    expect(middle(chart)).toEqual(RED);
    chart.render();
    expect([codes, load.asked]).toEqual([["load"], 1]);
    chart.update({ title: "Later" });
    chart.render();
    expect(load.asked).toBe(2);
    await expect.poll(() => load.asked, { timeout: 4000 }).toBe(3);
    expect(chart.loading).toBeDefined();
  },
);

it("shows the mark at once, and settles once it is painted with what loaded", async () => {
  const before = load.asked;
  const chart = long(false);
  chart.render();
  expect(middle(chart)).toEqual(RED);
  // A chart whose compiler loads first waits for both.
  const compiled = long(true);
  let settled = false;
  const loading = compiled.loading!.then(() => {
    settled = true;
  });
  if (cuts) {
    await expect.poll(() => load.asked - before).toBe(2);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(settled).toBe(false);
  }
  expect(load.painted).toBe(0);
  load.arrive();
  await Promise.all([chart.loading, loading]);
  expect(load.painted).toBe(cuts ? 2 : 0);
  expect([middle(chart), middle(compiled)]).toEqual([RED, RED]);
  expect(chart.loading ?? compiled.loading).toBeUndefined();
});
