// Chart state over scopes that come and go: facets' and subplots' views,
// trees' roots, networks' moves, and cameras keep a record only while the
// chart draws them, and one that comes back is born again, so bases from
// its earlier lifetime, or from its absence, are refused with its state now.
import "./interactive.ts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { table } from "../../src/data/table.ts";
import { type Chart, type ChartOptions, createChart } from "../../src/dom/chart.ts";
import type { ChartEvents } from "../../src/dom/events.ts";
import { graph } from "../../src/marks/graph.ts";
import { line } from "../../src/marks/line.ts";
import { point3d } from "../../src/marks/point3d.ts";
import { rule } from "../../src/marks/rule.ts";
import { sunburst } from "../../src/marks/sunburst.ts";
import { facet } from "../../src/model/facet.ts";
import { panels } from "../../src/model/panels.ts";
import { type Life, STATE_SCOPES } from "../../src/model/state-scopes.ts";
import { MOUSE, modelOf } from "./helpers.ts";

let host: HTMLDivElement;
const charts: Chart[] = [];

beforeEach(() => {
  host = document.createElement("div");
  host.style.cssText = "width:600px;height:300px";
  document.body.append(host);
});

afterEach(() => {
  for (const chart of charts.splice(0)) chart.destroy();
  host.remove();
});

function create(options: Partial<ChartOptions>): Chart {
  const chart = createChart(host, { errorMode: "throw", marks: [], ...options });
  charts.push(chart);
  chart.render();
  return chart;
}

/** A chart, and its state's records, caught as its first scene says which scopes it has. */
function mount(options: Partial<ChartOptions>): [Chart, ReadonlyMap<string, Life>] {
  const reconcile = vi.spyOn(STATE_SCOPES, "reconcile");
  try {
    return [create(options), reconcile.mock.calls.at(-1)![1]];
  } finally {
    reconcile.mockRestore();
  }
}

function heard<K extends keyof ChartEvents>(chart: Chart, type: K): ChartEvents[K][] {
  const events: ChartEvents[K][] = [];
  chart.on(type, (event) => events.push(event));
  return events;
}

/**
 * The scopes the chart has now: the selection, what is hidden, the pin, the
 * chart's own axes' views, and what its last scene drew.
 */
function live(chart: Chart): number {
  const model = modelOf(chart);
  const fixed = ["selection", "hidden", "pin", "x ", "y ", "yRight "];
  return new Set([...fixed, ...model.instances.keys(), ...(model.items?.owners() ?? [])]).size;
}

describe("chart state", () => {
  it("keeps a record per facet drawn, and refuses a facet's bases from before it came back", () => {
    // One facet stays; the other is a new one each time.
    const hosts = (other: string) => ({
      t: [0, 1, 2, 0, 1, 2],
      v: [1, 3, 2, 2, 1, 3],
      host: ["keep", "keep", "keep", other, other, other],
    });
    const source = table(hosts("f0"));
    const [chart, records] = mount({
      x: { scope: "panel" },
      facet: facet("host"),
      interaction: { zoom: "x" },
      marks: [line(source, { x: "t", y: "v" })],
    });
    const untouched = chart.basis;
    chart.setViewport({ x: [0, 1] }, { panel: "f0" });
    const before = chart.basis;
    let absent = chart.basis;
    for (let i = 1; i <= 1000; i++) {
      source.reset(hosts(`f${i}`));
      chart.render();
      expect(records.size).toBe(live(chart));
      if (i === 1) absent = chart.basis;
      // Retired zoomed, and every other one after a reset (no view to retire then).
      chart.setViewport({ x: [0, 1] }, { panel: `f${i}` });
      if (i % 2 === 0) chart.setViewport({ x: null }, { panel: `f${i}` });
    }
    expect(records.size).toBe(live(chart));
    source.reset(hosts("f0"));
    const views = heard(chart, "viewport");
    const ofFirst = () => views.filter(({ scales }) => scales.some((s) => s.panels.includes("f0")));
    // Before any frame draws the facet again: the write draws it first.
    for (const [k, basis] of [before, absent].entries()) {
      chart.setViewport({ x: [1, 2] }, { panel: "f0", expected: basis });
      expect(chart.getViewport({ panel: "f0" }).x).toBeNull();
      expect(ofFirst()).toHaveLength(k + 1);
      expect(ofFirst()[k]).toMatchObject({
        cause: "api",
        revision: chart.revision,
        viewRevision: chart.viewRevision,
        scales: [{ scale: "x", view: null, panels: ["f0"] }],
      });
    }
    chart.setViewport({ x: [1, 2] }, { panel: "f0", expected: ofFirst()[1]!.basis });
    expect(chart.getViewport({ panel: "f0" }).x).toEqual([1, 2]);
    // The facet that stayed was never changed: any basis since the chart was made writes it.
    chart.setViewport({ x: [0, 1] }, { panel: "keep", expected: untouched });
    expect(chart.getViewport({ panel: "keep" }).x).toEqual([0, 1]);
  });

  it("checks a write against the panels pending changes make", () => {
    const source = table({ t: [0, 1, 0, 1], v: [1, 2, 2, 1], host: ["a", "a", "b", "b"] });
    const chart = create({
      x: { scope: "panel" },
      facet: facet("host"),
      marks: [line(source, { x: "t", y: "v" })],
    });
    const basis = chart.basis;
    chart.setViewport({ x: [0, 0.5] }, { panel: "b" });
    // "b" goes, and comes back before a frame draws it: its view went with it.
    source.reset({ t: [0, 1], v: [1, 2], host: ["a", "a"] });
    chart.render();
    source.reset({ t: [0, 1, 0, 1], v: [1, 2, 2, 1], host: ["a", "a", "b", "b"] });
    chart.setViewport({ x: [0, 1] }, { panel: "b", expected: basis });
    expect(chart.getViewport({ panel: "b" }).x).toBeNull();
  });

  it("checks a write against the panels it changes, not those listeners of their drawing make", () => {
    const source = table({ t: [0, 1], v: [1, 2], host: ["a", "a"] });
    const chart = create({
      x: { scope: "panel" },
      facet: facet("host"),
      marks: [line(source, { x: "t", y: "v" })],
    });
    const basis = chart.basis;
    const off = chart.on("render", () => {
      off();
      source.reset({ t: [0, 1, 0, 1], v: [1, 2, 2, 1], host: ["a", "a", "b", "b"] });
    });
    chart.update({ title: "Hosts" });
    // The write draws the title first; "b", which a listener of that frame
    // makes, is not drawn yet, and the write throws, as without a basis.
    expect(() => chart.setViewport({ x: [0, 0.5] }, { panel: "b", expected: basis })).toThrow();
    chart.render();
    expect(chart.getViewport({ panel: "b" }).x).toBeNull();
  });

  it("reports a refusal once its check is done, where listeners draw what is pending", () => {
    const source = table({ t: [0, 1], v: [1, 2], host: ["a", "a"] });
    const chart = create({
      x: { scope: "panel" },
      facet: facet("host"),
      marks: [line(source, { x: "t", y: "v" })],
    });
    const basis = chart.basis;
    chart.setViewport({ x: [0, 1] }, { panel: "a" });
    const off = chart.on("render", () => {
      off();
      source.reset({ t: [0, 1, 0, 1], v: [1, 2, 2, 1], host: ["a", "a", "b", "b"] });
    });
    chart.update({ title: "Hosts" });
    const seen: unknown[] = [];
    chart.on("viewport", () => {
      try {
        seen.push(chart.getViewport({ panel: "b" }).x);
      } catch (error) {
        seen.push(error);
      }
    });
    chart.setViewport({ x: [0, 0.5] }, { panel: "a", expected: basis });
    expect(chart.getViewport({ panel: "a" }).x).toEqual([0, 1]);
    expect(seen).toEqual([null]);
  });

  it("refuses a camera a change makes before its scene draws, on a basis from before", () => {
    const chart = create({ marks: [line(table({ t: [0, 1], v: [1, 2] }), { x: "t", y: "v" })] });
    const basis = chart.basis;
    // Ticks every so often wait for the guide compiler: no scene draws the camera yet.
    chart.update({
      x: { ticks: { every: 0.5 } },
      marks: [point3d(table({ x: [0, 1], y: [0, 1], z: [0, 1] }), { x: "x", y: "y", z: "z" })],
    });
    const cameras = heard(chart, "camera");
    chart.setCamera({ azimuth: 90 }, { expected: basis });
    expect(chart.drawnRevision).toBe(Number(basis.split(":")[1]));
    expect(chart.getCamera()?.azimuth).not.toBe(90);
    expect(cameras).toMatchObject([{ cause: "api", revision: chart.revision }]);
    chart.setCamera({ azimuth: 90 }, { expected: cameras[0]!.basis });
    expect(chart.getCamera()?.azimuth).toBe(90);
    // Its life, once begun, lasts: another state's change leaves its bases standing.
    const turned = chart.basis;
    chart.setHiddenKeys(["other"]);
    expect(chart.revision).toBeGreaterThan(Number(turned.split(":")[1]));
    chart.setCamera({ azimuth: 45 }, { expected: turned });
    expect(chart.getCamera()?.azimuth).toBe(45);
    expect(chart.drawnRevision).toBe(Number(basis.split(":")[1]));
    // Which the guide compiler refuses for a 3D chart, once it loads: no more.
    chart.update({ x: {}, marks: [line(table({ t: [0, 1], v: [1, 2] }), { x: "t", y: "v" })] });
  });

  it("refuses a network's plane's bases from before it came back, its axes' names the chart's own", () => {
    const network = () =>
      graph(table({ from: ["Ana", "Bo"], to: ["Bo", "Cy"] }), { source: "from", target: "to" });
    const chart = create({ interaction: { zoom: true }, marks: [network()] });
    const basis = chart.basis;
    chart.update({ marks: [line(table({ t: [0, 1], v: [1, 2] }), { x: "t", y: "v" })] });
    chart.render();
    chart.update({ marks: [network()] });
    chart.render();
    const views = heard(chart, "viewport");
    chart.setViewport({ x: [0, 1] }, { expected: basis });
    expect(chart.getViewport().x).toBeNull();
    expect(views).toMatchObject([
      { cause: "api", scales: [{ scale: "x", instance: "", view: null }] },
    ]);
    chart.setViewport({ x: [0, 1] }, { expected: views[0]!.basis });
    expect(chart.getViewport().x).toEqual([0, 1]);
  });

  it("keeps a retired axis' reports from a plane whose name its instance has", () => {
    const network = (panel: string) =>
      graph(table({ from: ["Ana", "Bo"], to: ["Bo", "Cy"] }), {
        source: "from",
        target: "to",
        panel,
      });
    const data = table({ t: [0, 1], v: [1, 2] });
    // The line's own x is instance '["a"]', which names the network's plane too.
    const options = (a: ChartOptions["marks"][number]): Partial<ChartOptions> => ({
      x: { scope: "panel" },
      interaction: { zoom: true },
      panels: panels([{ id: "keep" }, { id: "a" }, { id: '["a"]' }]),
      marks: [line(data, { x: "t", y: "v", panel: "keep" }), a, network('["a"]')],
    });
    const chart = create(options(line(data, { x: "t", y: "v", panel: "a" })));
    expect(modelOf(chart).instances.has('x ["a"]')).toBe(true);
    chart.setViewport({ x: [0, 1] }, { panel: "a" });
    const basis = chart.basis;
    // "a" draws a network instead: its line's x, zoomed, is retired.
    chart.update(options(network("a")));
    chart.render();
    chart.setViewport({ x: [0, 0.5] }, { panel: '["a"]', expected: basis });
    expect(chart.getViewport({ panel: '["a"]' }).x).toEqual([0, 0.5]);
  });

  it("keeps a record per subplot drawn, its trees', networks', and cameras' too", () => {
    const people = table({ name: ["Ana", "Bo", "Cy"] });
    const talks = table({ from: ["Ana", "Bo"], to: ["Bo", "Cy"] });
    const tree = table({ a: ["x", "x", "y"], b: ["p", "q", "r"], v: [1, 2, 3] });
    const points = table({ x: [0, 1, 2], y: [0, 1, 2], z: [0, 1, 2] });
    const data = table({ t: [0, 1, 2], v: [1, 3, 2] });
    /** The chart's subplots: one that stays, and a line, a tree, a network, and a 3D box, each named `n`. */
    const options = (n: number | undefined): Partial<ChartOptions> => ({
      x: { scope: "panel" },
      interaction: { zoom: true },
      panels: panels([
        { id: "keep" },
        ...(n === undefined
          ? []
          : [{ id: `line${n}` }, { id: `tree${n}` }, { id: `net${n}` }, { id: `cube${n}` }]),
      ]),
      marks: [
        line(data, { x: "t", y: "v", panel: "keep" }),
        ...(n === undefined
          ? []
          : [
              line(data, { x: "t", y: "v", panel: `line${n}` }),
              sunburst(tree, { path: ["a", "b"], value: "v", panel: `tree${n}` }),
              graph(talks, {
                id: "talks",
                source: "from",
                target: "to",
                nodes: people,
                node: "name",
                panel: `net${n}`,
              }),
              point3d(points, { x: "x", y: "y", z: "z", panel: `cube${n}` }),
            ]),
      ],
    });
    /** Changes every state subplots `n` have. */
    const change = (n: number) => {
      chart.setViewport({ x: [0, 1] }, { panel: `line${n}` });
      chart.setDrillRoot(["x"], { panel: `tree${n}` });
      chart.setItemPosition('["talks","Ana"]', { x: 1, y: 1 }, { panel: `net${n}` });
      chart.setViewport({ x: [0, 1] }, { panel: `net${n}` });
      chart.setCamera({ azimuth: 30 }, { panel: `cube${n}` });
    };
    const [chart, records] = mount(options(0));
    const untouched = chart.basis;
    change(0);
    chart.render();
    const before = chart.basis;
    for (let n = 1; n <= 50; n++) {
      chart.update(options(n));
      chart.render();
      expect(records.size).toBe(live(chart));
      change(n);
    }
    chart.update(options(undefined));
    chart.render();
    expect(records.size).toBe(live(chart));
    const absent = chart.basis;
    for (const basis of [before, absent]) {
      // Subplots 0 again, as they were made, before a frame draws them: each
      // write of an earlier basis is refused, and reports the state as it is.
      chart.update(options(undefined));
      chart.render();
      chart.update(options(0));
      const reports: [string, ChartEvents["drill" | "camera" | "itemMove" | "viewport"]][] = [];
      for (const type of ["viewport", "drill", "itemMove", "camera"] as const)
        chart.on(type, (event) => reports.push([type, event]));
      chart.setViewport({ x: [1, 2] }, { panel: "line0", expected: basis });
      chart.setDrillRoot(["x"], { panel: "tree0", expected: basis });
      chart.setItemPosition('["talks","Ana"]', { x: 2, y: 2 }, { panel: "net0", expected: basis });
      chart.setViewport({ x: [1, 2] }, { panel: "net0", expected: basis });
      chart.setCamera({ azimuth: 90 }, { panel: "cube0", expected: basis });
      expect(chart.getViewport({ panel: "line0" }).x).toBeNull();
      expect(chart.getDrillRoot({ panel: "tree0" })?.key).toBeNull();
      expect(chart.getItemPositions({ panel: "net0" })).toEqual({});
      expect(chart.getViewport({ panel: "net0" }).x).toBeNull();
      expect(chart.getCamera({ panel: "cube0" })?.azimuth).not.toBe(90);
      const camera = chart.getCamera({ panel: "cube0" })!;
      expect(reports.map(([type, event]) => [type, event.cause])).toEqual([
        ["viewport", "api"],
        ["drill", "api"],
        ["itemMove", "api"],
        ["viewport", "api"],
        ["camera", "api"],
      ]);
      expect(reports.map(([, event]) => event)).toMatchObject([
        { scales: [{ view: null, panels: ["line0"] }] },
        { key: null, path: [], panels: ["tree0"] },
        { key: '["talks","Ana"]', position: null, phase: "commit", panels: ["net0"] },
        { scales: [{ scale: "x", instance: "net0", view: null }] },
        { camera, panels: ["cube0"] },
      ]);
      // Written again on what each reported, they apply.
      const [line0, tree0, net0, plane0, cube0] = reports.map(([, { basis }]) => basis);
      chart.setViewport({ x: [1, 2] }, { panel: "line0", expected: line0 });
      chart.setDrillRoot(["x"], { panel: "tree0", expected: tree0 });
      chart.setItemPosition('["talks","Ana"]', { x: 2, y: 2 }, { panel: "net0", expected: net0 });
      chart.setViewport({ x: [1, 2] }, { panel: "net0", expected: plane0 });
      chart.setCamera({ azimuth: 90 }, { panel: "cube0", expected: cube0 });
      expect(chart.getViewport({ panel: "line0" }).x).toEqual([1, 2]);
      expect(chart.getDrillRoot({ panel: "tree0" })?.key).not.toBeNull();
      expect(chart.getItemPositions({ panel: "net0" })).toEqual({
        '["talks","Ana"]': { x: 2, y: 2 },
      });
      expect(chart.getViewport({ panel: "net0" }).x).toEqual([1, 2]);
      expect(chart.getCamera({ panel: "cube0" })?.azimuth).toBe(90);
    }
    chart.setViewport({ x: [0, 1] }, { panel: "keep", expected: untouched });
    expect(chart.getViewport({ panel: "keep" }).x).toEqual([0, 1]);
  });

  it("leaves a dragged rule's moves out of networks' moves", async () => {
    const chart = create({
      marks: [
        line(table({ t: [0, 1, 2], v: [10, 30, 50] }), { x: "t", y: "v" }),
        rule({ id: "limit", y: 30, drag: true }),
      ],
    });
    await chart.loading;
    // A basis older than the drawn revision the drag reports.
    const basis = chart.basis;
    chart.update({ title: "Limits" });
    chart.render();
    const moves = heard(chart, "itemMove");
    const rect = chart.root.getBoundingClientRect();
    const send = (type: string, value: number) =>
      chart.root.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          cancelable: true,
          clientX: rect.left + chart.toPixel(1, { axis: "x" })!,
          clientY: rect.top + chart.toPixel(value, { axis: "y" })!,
          pointerId: MOUSE,
          button: 0,
          buttons: type === "pointerup" ? 0 : 1,
        }),
      );
    send("pointerdown", 30);
    send("pointermove", 40);
    send("pointerup", 40);
    await expect.poll(() => moves.at(-1)?.phase).toBe("commit");
    const heardBefore = moves.length;
    // The chart has no network: the write throws, as without a basis.
    expect(() => chart.setItemPosition("a", { x: 0, y: 0 }, { expected: basis })).toThrow(
      "chart: no items to drill or move",
    );
    expect(moves).toHaveLength(heardBefore);
  });
});
