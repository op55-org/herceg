// The notebook widget's front end against a stand-in for anywidget's model:
// what Python sends is applied to the chart, and interaction reaches Python.

import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { MountedChart } from "../../../packages/herceg/src/dom/chart.ts";
import { contractTest } from "../../../packages/herceg/test/helpers/contracts.ts";
import { brushOf } from "../../../packages/herceg/test/helpers/selections.ts";
import { MOUSE } from "../../../scripts/browser/mouse.ts";
import type { SelectionPayload, ViewportEventPayload } from "../events.ts";
import widgetModule, { type Snapshot, type ViewsPayload } from "../widget.ts";
import { controlTime, pointPath } from "./animation.ts";
import { itemChart, key } from "./items.ts";
import { focusMap, mapSpec } from "./maps.ts";
import { threeSpec } from "./three.ts";
import { MockModel, number, oneView, snapshot, views } from "./widget-model.ts";

/** A report of the views to Python. */
type ViewsReport = { views: ViewsPayload; event?: ViewportEventPayload; origin: string };

/** Rows as Python sends them: columns indexing the message's buffers. */
function rows(t: number[], v: number[], host: string[]) {
  return {
    columns: {
      t: number(0),
      v: number(1),
      host: { type: "category" as const, codes: 2, dictionary: [...new Set(host)] },
    },
    buffers: [
      new Float64Array(t),
      new Float64Array(v),
      Int32Array.from(host, (label) => [...new Set(host)].indexOf(label)),
    ],
  };
}

let hosts: HTMLElement[] = [];
let cleanups: (() => void)[] = [];

function mount(model: MockModel, count = 1) {
  const widget = widgetModule();
  cleanups.push(widget.initialize({ model }));
  return Array.from({ length: count }, () => {
    const host = document.createElement("div");
    host.style.width = "400px";
    document.body.append(host);
    hosts.push(host);
    cleanups.push(widget.render({ model, el: host }));
    return host;
  });
}

beforeEach(() => {
  hosts = [];
  cleanups = [];
});

afterEach(() => {
  for (const cleanup of cleanups) cleanup();
  for (const host of hosts) host.remove();
  if (vi.isFakeTimers()) vi.runOnlyPendingTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
const figure = (host: HTMLElement) => host.querySelector('[role="figure"]')!;
/** Points of the drawn line: one path command per vertex. */
const vertices = (host: HTMLElement) =>
  host.querySelector("svg path:is([clip-path], [clip-path] *)")!.getAttribute("d")!.match(/[ML]/g)!
    .length;
const band = (host: HTMLElement) => host.querySelector('svg path[fill-opacity="0.18"]');

function press(host: HTMLElement, type: string, fraction: number) {
  const rect = figure(host).getBoundingClientRect();
  figure(host).dispatchEvent(
    new PointerEvent(type, {
      bubbles: true,
      clientX: rect.left + rect.width * fraction,
      clientY: rect.top + rect.height / 2,
      pointerId: MOUSE,
    }),
  );
}

describe("notebook widget", () => {
  it.each(["append", "replace", "snapshot"] as const)(
    "clears incompatible map ranges and lasso after a Python %s, across displays",
    async (type) => {
      const listener = vi.spyOn(MountedChart.prototype, "on");
      const initial: Snapshot = {
        ...snapshot(),
        spec: mapSpec(),
        buffers: [new Float64Array([-100, -90]), new Float64Array([30, 40])],
      };
      const model = new MockModel({ _chart: initial, _listening: [] });
      mount(model, 2);
      const first = listener.mock.instances[0] as MountedChart;
      const kept = focusMap(first);
      await new Promise((resolve) => setTimeout(resolve, 120));
      const buffers = [new Float64Array([-100, -90, 0]), new Float64Array([30, 40, 70])];
      if (type === "snapshot")
        model.set("_chart", {
          ...initial,
          revision: 1,
          buffers,
          viewport: {
            axes: { viewRevision: 1, scales: [], views: [], view: { ...kept.viewport, time: [] } },
            planes: {},
          },
          selection: kept.selection,
        });
      else
        model.receive(
          { type, revision: 1, table: "data", columns: { lon: number(0), lat: number(1) } },
          type === "append" ? [new Float64Array([0]), new Float64Array([70])] : buffers,
        );
      const charts =
        type === "snapshot"
          ? listener.mock.instances.slice(-2)
          : listener.mock.instances.slice(0, 2);
      for (const chart of charts as MountedChart[]) {
        chart.render();
        expect(chart.getViewport()).toEqual({ x: null, y: null, yRight: null });
        expect(chart.selection).toBeNull();
      }
      await new Promise((resolve) => setTimeout(resolve, 120));
      expect(model.messages("viewport").at(-1)).toMatchObject({
        views: { axes: { view: { x: null, y: null } } },
        revision: 1,
      });
      expect(model.messages("select").at(-1)).toMatchObject({ selection: null, revision: 1 });
    },
  );

  it("fits facet panels' map key to the rows the panels draw, as they do", async () => {
    const listener = vi.spyOn(MountedChart.prototype, "on");
    const { rowSelection: _rows, ...spec } = mapSpec();
    const year = { type: "category" as const, codes: 2, dictionary: ["2023", "2024"] };
    const faceted: Snapshot = {
      ...snapshot(),
      spec: {
        ...spec,
        facet: { field: "year" },
        data: { data: { columns: { lon: number(0), lat: number(1), year } } },
      } as Snapshot["spec"],
      // The last row has no year: it is in no panel, and no panel's map fits it.
      buffers: [
        new Float64Array([-100, -90, 0]),
        new Float64Array([30, 40, 70]),
        new Int32Array([0, 1, -1]),
      ],
    };
    const model = new MockModel({ _chart: faceted, _listening: [] });
    mount(model);
    const chart = listener.mock.instances[0] as MountedChart;
    chart.setViewport({ x: [0, 0.1], y: [0, 0.1] });
    await new Promise((resolve) => setTimeout(resolve, 120));
    model.receive(
      {
        type: "replace",
        revision: 1,
        table: "data",
        columns: { lon: number(0), lat: number(1), year: { ...year, codes: 2 } },
      },
      [new Float64Array([-100, -90]), new Float64Array([30, 40]), new Int32Array([0, 1])],
    );
    chart.render();
    expect(chart.getViewport().x).toEqual([0, 0.1]);
  });

  it.each(["inferred", "explicit"] as const)(
    "keeps map ranges and lasso when %s parameters stay equal",
    (kind) => {
      const listener = vi.spyOn(MountedChart.prototype, "on");
      const initial: Snapshot = {
        ...snapshot(),
        spec: mapSpec(
          kind === "inferred"
            ? "conic-equal-area"
            : { type: "conic-equal-area", centralMeridian: -95, parallels: [30, 40] },
        ),
        buffers: [new Float64Array([-100, -90]), new Float64Array([30, 40])],
      };
      const model = new MockModel({ _chart: initial, _listening: [] });
      mount(model, 2);
      const kept = focusMap(listener.mock.instances[0] as MountedChart);
      model.receive(
        { type: "append", revision: 1, table: "data", columns: { lon: number(0), lat: number(1) } },
        kind === "inferred"
          ? [new Float64Array([-95]), new Float64Array([35])]
          : [new Float64Array([0]), new Float64Array([70])],
      );
      for (const chart of listener.mock.instances.slice(0, 2) as MountedChart[]) {
        chart.render();
        expect(chart.getViewport()).toEqual(kept.viewport);
        expect(chart.selection).toEqual(kept.selection);
      }
    },
  );

  it("renders the snapshot and asks Python whether it is current", () => {
    const model = new MockModel({ _chart: snapshot(), _listening: [] });
    const [host] = mount(model);
    expect(figure(host!).getAttribute("aria-label")).toBe("Live");
    expect(vertices(host!)).toBe(3);
    // Python hears what the chart shows, of no change.
    expect(model.sent).toEqual([
      { type: "ready", revision: 0 },
      { type: "viewport", views: expect.any(Object), origin: expect.any(String), revision: 0 },
    ]);
    const [report] = model.messages("viewport") as ViewsReport[];
    expect({ ...report!.views.axes, viewRevision: 1 }).toEqual(oneView(null).axes);
  });

  it("animates keyed points when Python replaces and reorders the rows", async () => {
    const state = snapshot({
      animation: { values: true, duration: 300 },
      x: { domain: [0, 4] },
      y: { domain: [0, 100] },
    });
    state.spec.marks = [{ type: "point", x: "t", y: "v", data: "data", itemKey: "host" }];
    const initial = rows([1, 2, 3], [10, 20, 30], ["a", "b", "c"]);
    state.spec.data = { data: { columns: initial.columns } };
    state.buffers = initial.buffers.map((buffer) => new DataView(buffer.buffer));
    const next = rows([1, 2, 3], [70, 60, 50], ["c", "a", "d"]);
    const reference = new MockModel({
      _chart: {
        ...state,
        spec: { ...state.spec, animation: false, data: { data: { columns: next.columns } } },
        buffers: next.buffers.map((buffer) => new DataView(buffer.buffer)),
      } satisfies Snapshot,
      _listening: [],
    });
    const model = new MockModel({ _chart: state, _listening: [] });
    // Frames take no time from the first: values change at once after a
    // slow frame, and a loaded machine's first frame can be.
    vi.useFakeTimers({ toFake: ["performance"] });
    const [host] = mount(model);
    const [staticHost] = mount(reference);
    host!.style.cssText = "position:fixed;left:0;top:0;width:400px";
    // Each circle starts with M(x - radius) y, followed by its arc radii.
    const circles = (element: HTMLElement) =>
      pointPath(element)
        .split("M")
        .slice(1)
        .map((command) => {
          const [left, y, r] = command.match(/-?\d+(?:\.\d+)?/g)!.map(Number);
          return { x: left! + r!, y: y!, r: r! };
        });
    await controlTime(host!);
    const before = circles(host!);
    const target = circles(staticHost!);
    // Flush the replacement's first frame while keeping elapsed time at zero.
    const now = vi.spyOn(performance, "now").mockReturnValue(performance.now());
    model.receive(
      { type: "replace", revision: 1, table: "data", columns: next.columns },
      next.buffers,
    );
    vi.advanceTimersByTime(16);
    now.mockRestore();
    const start = circles(host!);
    expect(start).toHaveLength(4);
    expect(start[0]).toEqual(before[2]); // c
    expect(start[1]).toEqual(before[0]); // a
    expect(start[2]!.r).toBe(0); // d
    expect(start[2]!.x).toBeCloseTo(target[2]!.x, 2);
    expect(start[2]!.y).toBe(target[2]!.y);
    expect(start[3]).toEqual(before[1]); // b
    vi.advanceTimersByTime(80);
    const middle = circles(host!);
    expect(middle).toHaveLength(4);
    expect(middle[0]).not.toEqual(start[0]);
    expect(middle[0]).not.toEqual(target[0]);
    expect(middle[1]).not.toEqual(start[1]);
    expect(middle[1]).not.toEqual(target[1]);
    expect(middle[2]!.r).toBeGreaterThan(0);
    expect(middle[2]!.r).toBeLessThan(target[2]!.r);
    expect(middle[3]!.x).toBeCloseTo(before[1]!.x, 2);
    expect(middle[3]!.y).toBe(before[1]!.y);
    expect(middle[3]!.r).toBeGreaterThan(0);
    expect(middle[3]!.r).toBeLessThan(before[1]!.r);
    vi.advanceTimersByTime(400);
    expect(circles(host!)).toHaveLength(3);
    expect(pointPath(host!)).toBe(pointPath(staticHost!));
  });

  it("appends rows, keeps a rolling window, and replaces data", async () => {
    const model = new MockModel({ _chart: snapshot(), _listening: [] });
    const [host] = mount(model);
    const more = rows([3, 4], [5, 4], ["a", "b"]);
    model.receive(
      { type: "append", revision: 1, table: "data", columns: more.columns },
      more.buffers,
    );
    await frame();
    expect(vertices(host!)).toBe(5);
    const window = rows([5], [1], ["c"]);
    model.receive(
      { type: "append", revision: 2, table: "data", columns: window.columns, maxRows: 3 },
      window.buffers,
    );
    await frame();
    expect(vertices(host!)).toBe(3);
    const fresh = rows([0, 1], [2, 2], ["d", "d"]);
    model.receive(
      { type: "replace", revision: 3, table: "data", columns: fresh.columns },
      fresh.buffers,
    );
    await frame();
    expect(vertices(host!)).toBe(2);
  });

  it("replaces several tables and options at once, as express charts computed again send them", async () => {
    const model = new MockModel({ _chart: snapshot(), _listening: [] });
    const [host] = mount(model);
    const fresh = rows([0, 1, 2, 3], [4, 3, 2, 1], ["a", "a", "b", "b"]);
    model.receive(
      {
        type: "tables",
        revision: 1,
        tables: { data: fresh.columns },
        options: { title: "Again" },
      },
      fresh.buffers,
    );
    await frame();
    expect(vertices(host!)).toBe(4);
    expect(figure(host!).getAttribute("aria-label")).toBe("Again");
    // A table that cannot be read changes none of them.
    const broken = rows([9], [9], ["z"]);
    vi.spyOn(console, "error").mockImplementation(() => {});
    model.receive(
      {
        type: "tables",
        revision: 2,
        tables: { data: fresh.columns, missing: broken.columns },
        options: {},
      },
      fresh.buffers,
    );
    await frame();
    expect(vertices(host!)).toBe(4);
  });

  it("keeps the values its legend hid and the focus when the chart is drawn again from other marks", async () => {
    // An express chart whose marks changed: a mark more, of the same series column.
    const grouped = (revision: number, bands: number): Snapshot => ({
      ...snapshot(),
      revision,
      spec: {
        ...snapshot().spec,
        legend: true,
        marks: [
          { type: "line", x: "t", y: "v", series: "host", data: "data" },
          ...Array.from({ length: bands }, () => ({
            type: "point" as const,
            x: "t",
            y: "v",
            data: "data",
            series: "host",
          })),
        ],
      },
      buffers: [
        new DataView(new Float64Array([0, 1, 2, 3]).buffer),
        new DataView(new Float64Array([1, 3, 2, 4]).buffer),
        new DataView(new Int32Array([0, 0, 1, 1]).buffer),
      ],
    });
    const twoHosts = (shot: Snapshot): Snapshot => {
      const data = shot.spec.data as Record<string, { columns: Record<string, unknown> }>;
      data.data!.columns.host = { type: "category", codes: 2, dictionary: ["a", "b"] };
      return shot;
    };
    const model = new MockModel({ _chart: twoHosts(grouped(0, 0)), _listening: [] });
    const [host] = mount(model);
    const button = (label: string) =>
      [...host!.querySelectorAll("button")].find((b) => b.textContent === label)!;
    button("a").click();
    await frame();
    expect(button("a").getAttribute("aria-pressed")).toBe("false");
    host!.querySelector<HTMLElement>("[tabindex]")!.focus();
    const next = twoHosts(grouped(1, 1));
    model.receive(
      { type: "chart", revision: 1, spec: next.spec, rows: {} },
      next.buffers as DataView[],
    );
    await frame();
    expect(button("a").getAttribute("aria-pressed")).toBe("false");
    expect(button("b").getAttribute("aria-pressed")).toBe("true");
    expect(document.activeElement).toBe(host!.querySelector("[tabindex]"));
  });

  it("keeps what a panel set of a mark, what its series stand for, its rows, and its series when the chart is drawn again", async () => {
    const listener = vi.spyOn(MountedChart.prototype, "on");
    const base = snapshot();
    const shot: Snapshot = {
      ...base,
      spec: {
        ...base.spec,
        panels: [{ id: "a" }, { id: "b" }],
        layout: { type: "grid", columns: [1, 1] },
        data: {
          data: {
            columns: {
              t: number(0),
              v: number(1),
              host: { type: "category", codes: 2, dictionary: ["a", "b"] },
            },
          },
        },
        marks: [
          { type: "point", data: "data", id: "p", x: "t", y: "v", series: "host", panel: "a" },
        ],
      } as Snapshot["spec"],
      buffers: [...base.buffers.slice(0, 2), new DataView(new Int32Array([0, 0, 1]).buffer)],
    };
    const model = new MockModel({ _chart: shot, _listening: [] });
    mount(model);
    const chart = listener.mock.instances[0] as MountedChart;
    await chart.loading;
    // Each setting narrower than the one before, which setting that again would undo.
    const whole = '{"mark":"p"}';
    chart.setVisibility(whole, false);
    chart.setVisibility(whole, true, { panel: "a" });
    chart.setVisibility('{"field":"host","value":"b"}', false, { panel: "a" });
    chart.setVisibility('{"mark":"p","field":"t","equals":"1"}', false, { panel: "a" });
    chart.setVisibility('["p","b"]', true, { panel: "a" });
    const hidden = [...chart.getHiddenKeys({ panel: "a" })].sort();
    model.receive(
      { type: "chart", revision: 1, spec: shot.spec, rows: {} },
      shot.buffers as DataView[],
    );
    const again = listener.mock.instances.at(-1) as MountedChart;
    expect(again).not.toBe(chart);
    await again.loading;
    expect(again.getHiddenKeys()).toEqual([whole]);
    expect([...again.getHiddenKeys({ panel: "a" })].sort()).toEqual(hidden);
  });

  contractTest(
    "visibility.remount.orphans-pruned.widget",
    async () => {
      const listener = vi.spyOn(MountedChart.prototype, "on");
      const base = snapshot();
      const marks = {
        p: { type: "point", data: "data", id: "p", x: "t", y: "v", series: "host", panel: "a" },
        q: { type: "point", data: "data", id: "q", x: "t", y: "v", panel: "b" },
      };
      const shot = (revision: number, drawn: (keyof typeof marks)[]): Snapshot => ({
        ...base,
        revision,
        spec: {
          ...base.spec,
          panels: [{ id: "a" }, { id: "b" }],
          layout: { type: "grid", columns: [1, 1] },
          data: {
            data: {
              columns: {
                t: number(0),
                v: number(1),
                host: { type: "category", codes: 2, dictionary: ["a", "b"] },
              },
            },
          },
          marks: drawn.map((id) => marks[id]),
        } as Snapshot["spec"],
        buffers: [...base.buffers.slice(0, 2), new DataView(new Int32Array([0, 0, 1]).buffer)],
      });
      const model = new MockModel({ _chart: shot(0, ["p", "q"]), _listening: [] });
      mount(model);
      const chart = () => listener.mock.instances.at(-1) as MountedChart;
      const first = chart();
      await first.loading;
      const b = JSON.stringify({ field: "host", value: "b" });
      first.setHiddenKeys([b], { panels: { a: { hidden: [b], shown: [] } } });
      // The redraw that takes away the only mark whose series stand for hosts lets go of b.
      model.set("_chart", shot(1, ["q"]));
      await vi.waitFor(() => expect(chart()).not.toBe(first));
      const without = chart();
      await vi.waitFor(async () => {
        await without.loading;
        expect(without.getHiddenKeys()).toEqual([]);
      });
      expect(without.getHiddenKeys({ panel: "a" })).toEqual([]);
      // Back again, b is shown: what hid it went with its scope.
      model.set("_chart", shot(2, ["p", "q"]));
      await vi.waitFor(() => expect(chart()).not.toBe(without));
      await chart().loading;
      expect(chart().getHiddenKeys()).toEqual([]);
      expect(chart().getHiddenKeys({ panel: "a" })).toEqual([]);
    },
    "lets go of what the legends hid of a scope a redraw takes away, which does not return with it",
  );

  it("draws a chart sent again with other marks, keeping zoom not yet reported to Python", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    const model = new MockModel({
      _chart: snapshot({ interaction: { zoom: true } }),
      _listening: [],
    });
    const [host] = mount(model);
    const wheel = () => {
      const rect = figure(host!).getBoundingClientRect();
      figure(host!).dispatchEvent(
        new WheelEvent("wheel", {
          ctrlKey: true,
          bubbles: true,
          cancelable: true,
          deltaY: -100,
          clientX: rect.left + rect.width / 2,
          clientY: rect.top + rect.height / 2,
        }),
      );
    };
    wheel();
    await frame();
    wheel();
    // What the chart first showed went at once; the zooms wait for the throttle.
    expect(model.messages("viewport")).toHaveLength(1);
    const { spec, buffers } = snapshot({ interaction: { zoom: true }, title: "Again" });
    model.receive(
      {
        type: "chart",
        revision: 1,
        spec: { ...spec, marks: [...spec.marks, { type: "point", x: "t", y: "v", data: "data" }] },
        rows: {},
      },
      buffers as DataView[],
    );
    expect(figure(host!).getAttribute("aria-label")).toBe("Again");
    vi.advanceTimersByTime(200);
    const reports = model.messages("viewport") as ViewsReport[];
    expect(reports).toHaveLength(2);
    const [start, end] = reports[1]!.views.axes.view!.x as [number, number];
    const shown = host!.querySelector("svg path:is([clip-path], [clip-path] *)");
    expect(shown).not.toBeNull();
    expect(end - start).toBeLessThan(2);
  });

  it.each([0, 2])(
    "tells Python once of a chart sent again that the engine refuses, with %i displays",
    (displays) => {
      const model = new MockModel({ _chart: snapshot(), _listening: [] });
      const shown = mount(model, displays);
      const { spec, buffers } = snapshot();
      const [line] = spec.marks;
      model.receive(
        {
          type: "chart",
          revision: 1,
          spec: { ...spec, marks: [{ ...line!, panel: "nowhere" }] },
          rows: {},
        },
        buffers as DataView[],
      );
      expect(model.messages("error")).toMatchObject([
        { error: { code: "invalid-option", path: "marks[0].panel" } },
      ]);
      // Each display shows it in the chart's place.
      for (const host of shown)
        expect(host.querySelector('[role="alert"]')?.textContent).toContain("marks[0].panel");
    },
  );

  it("changes options in place and removes those set to null", () => {
    const model = new MockModel({ _chart: snapshot(), _listening: [] });
    const [host] = mount(model);
    model.receive({ type: "options", revision: 1, options: { title: "Renamed", height: 150 } });
    expect(figure(host!).getAttribute("aria-label")).toBe("Renamed");
    expect((host!.firstElementChild as HTMLElement).style.height).toBe("150px");
    model.receive({ type: "options", revision: 2, options: { title: null } });
    expect(figure(host!).getAttribute("aria-label")).toBe("Chart");
  });

  it("updates options of maps with a projection and networks that drag", () => {
    const maps = new MockModel({
      _chart: {
        ...snapshot(),
        spec: mapSpec(),
        buffers: [new Float64Array([-100, -90]), new Float64Array([30, 40])],
      },
      _listening: [],
    });
    const [map] = mount(maps);
    maps.receive({ type: "options", revision: 1, options: { title: "Renamed" } });
    expect(map!.querySelector('[role="alert"]')).toBeNull();
    expect(figure(map!).getAttribute("aria-label")).toBe("Renamed");
    const networks = new MockModel({
      _chart: { ...snapshot(), ...itemChart("graph") },
      _listening: [],
    });
    const [network] = mount(networks);
    networks.receive({ type: "options", revision: 1, options: { title: "Renamed" } });
    expect(network!.querySelector('[role="alert"]')).toBeNull();
    expect(figure(network!).getAttribute("aria-label")).toBe("Renamed");
  });

  it("lets go of a map's view and lasso when an option changes its projection", async () => {
    const listener = vi.spyOn(MountedChart.prototype, "on");
    const model = new MockModel({
      _chart: {
        ...snapshot(),
        spec: mapSpec(),
        buffers: [new Float64Array([-100, -90]), new Float64Array([30, 40])],
      },
      _listening: [],
    });
    mount(model);
    const chart = listener.mock.instances[0] as MountedChart;
    focusMap(chart);
    await new Promise((resolve) => setTimeout(resolve, 120));
    model.receive({ type: "options", revision: 1, options: { projection: "equal-earth" } });
    chart.render();
    expect(chart.getViewport()).toEqual({ x: null, y: null, yRight: null });
    expect(chart.selection).toBeNull();
    await new Promise((resolve) => setTimeout(resolve, 120));
    expect(model.messages("viewport").at(-1)).toMatchObject({
      views: { axes: { view: { x: null, y: null } } },
      revision: 1,
    });
    expect(model.messages("select").at(-1)).toMatchObject({ selection: null, revision: 1 });
  });

  contractTest(
    "basemap.widget",
    async () => {
      const listener = vi.spyOn(MountedChart.prototype, "on");
      const { projection: _projection, ...spec } = mapSpec();
      const model = new MockModel({
        _chart: {
          ...snapshot(),
          spec,
          buffers: [new Float64Array([-100, -90]), new Float64Array([30, 40])],
        },
        _listening: [],
      });
      mount(model);
      const chart = listener.mock.instances[0] as MountedChart;
      const view = () => chart.getViewport();
      // Nothing answers on port 1: tiles fail, and the map draws on without them.
      const basemap = {
        tiles: "http://127.0.0.1:1/{z}/{x}/{y}.png",
        attribution: { text: "Tiles" },
      };
      focusMap(chart);
      expect(view().x).not.toBeNull();
      // Equal Earth, the default, gives way to the tiles' Web Mercator.
      model.receive({ type: "options", revision: 1, options: { basemap } });
      chart.render();
      expect(view()).toEqual({ x: null, y: null, yRight: null });
      focusMap(chart);
      expect(view().x).not.toBeNull();
      model.receive({ type: "options", revision: 2, options: { basemap: null } });
      chart.render();
      expect(view()).toEqual({ x: null, y: null, yRight: null });
    },
    "lets go of a map's view when a street map added or removed changes its projection",
  );

  it("draws a navigator, and adds and removes one with options", async () => {
    const model = new MockModel({
      _chart: snapshot({ navigator: true }),
      _listening: [],
    });
    const [host] = mount(model);
    const sliders = () => host!.querySelectorAll('[aria-label="Range navigator"] [role="slider"]');
    await vi.dynamicImportSettled();
    expect(sliders()).toHaveLength(3);
    model.receive({ type: "options", revision: 1, options: { navigator: null } });
    expect(sliders()).toHaveLength(0);
    model.receive({ type: "options", revision: 2, options: { navigator: { height: 30 } } });
    await vi.dynamicImportSettled();
    await frame();
    expect(sliders()).toHaveLength(3);
  });

  it("changes options of charts that scope their scales", () => {
    const scoped = snapshot({ y: { scope: "chart" }, x: { scope: "chart" } });
    const model = new MockModel({ _chart: scoped, _listening: [] });
    const [host] = mount(model);
    model.receive({ type: "options", revision: 1, options: { title: "After" } });
    expect(figure(host!).getAttribute("aria-label")).toBe("After");
  });

  it("keeps the view of a network subplot too large to draw", () => {
    const names = Array.from({ length: 50_001 }, (_, i) => `n${i}`);
    const graph = (panel: string, nodes?: string) => ({
      type: "graph" as const,
      data: "links",
      source: "from",
      target: "to",
      ...(nodes && { nodes, node: "id" }),
      panel,
    });
    const view = { x: [0, 1] as [number, number], y: [0, 1] as [number, number] };
    const model = new MockModel({
      _chart: {
        ...snapshot(),
        spec: {
          width: 400,
          height: 200,
          renderer: "svg",
          interaction: { zoom: true },
          panels: [{ id: "a" }, { id: "b" }],
          data: {
            links: {
              columns: {
                from: { type: "category", codes: 0, dictionary: ["n0"] },
                to: { type: "category", codes: 1, dictionary: ["n1"] },
              },
            },
            nodes: { columns: { id: { type: "category", codes: 2, dictionary: names } } },
          },
          marks: [graph("a", "nodes"), graph("b")],
        },
        buffers: [new Int32Array([0]), new Int32Array([0]), Int32Array.from(names, (_, i) => i)],
        viewport: views([], { a: view, b: view }),
      } as Snapshot,
      _listening: [],
    });
    const [host] = mount(model);
    expect(host!.querySelector('[role="alert"]')).toBeNull();
    expect(host!.textContent).toContain("too many to lay out");
  });

  it("loads a network grown past its limit, and draws it once updates bring it back", async () => {
    // A snapshot after Python streamed nodes in: 50,001 of them, one link.
    const names = Array.from({ length: 50_001 }, (_, i) => `n${i}`);
    const model = new MockModel({
      _chart: {
        revision: 4,
        spec: {
          width: 400,
          height: 200,
          renderer: "svg",
          data: {
            links: {
              columns: {
                from: { type: "category", codes: 0, dictionary: ["n0"] },
                to: { type: "category", codes: 1, dictionary: ["n1"] },
              },
            },
            nodes: { columns: { id: { type: "category", codes: 2, dictionary: names } } },
          },
          marks: [
            {
              type: "graph",
              data: "links",
              source: "from",
              target: "to",
              nodes: "nodes",
              node: "id",
            },
          ],
        },
        buffers: [
          new DataView(new Int32Array([0]).buffer),
          new DataView(new Int32Array([0]).buffer),
          new DataView(Int32Array.from(names, (_, i) => i).buffer),
        ],
        selection: null,
        viewport: null,
        drill_root: null,
        item_positions: {},
      } satisfies Snapshot,
      _listening: [],
    });
    const [host] = mount(model);
    expect(host!.querySelector('[role="alert"]')).toBeNull();
    expect(host!.textContent).toContain("too many to lay out");
    model.receive(
      {
        type: "replace",
        revision: 5,
        table: "nodes",
        columns: { id: { type: "category", codes: 0, dictionary: ["n0", "n1", "n2"] } },
      },
      [new Int32Array([0, 1, 2])],
    );
    await frame();
    // A link and three nodes, named beside them.
    expect(host!.querySelectorAll("svg path:is([clip-path], [clip-path] *)")).toHaveLength(4);
    const labels = [...host!.querySelectorAll("svg text")].map((text) => text.textContent);
    expect(labels).toEqual(expect.arrayContaining(["n0", "n1", "n2"]));
  });

  it("replaces a table of shapes, reading its geometry column", async () => {
    const square = (x: number) => [x, 0, x + 1, 0, x + 1, 1, x, 1];
    const shapes = () => ({
      type: "geometry" as const,
      coordinates: 0,
      ringOffsets: 1,
      polygonOffsets: 2,
      geometryOffsets: 2,
    });
    const buffers = (count: number) => [
      new DataView(
        Float64Array.from(Array.from({ length: count }, (_, i) => square(i * 2)).flat()).buffer,
      ),
      new DataView(Int32Array.from({ length: count + 1 }, (_, i) => i * 4).buffer),
      new DataView(Int32Array.from({ length: count + 1 }, (_, i) => i).buffer),
    ];
    const model = new MockModel({
      _chart: {
        revision: 1,
        spec: {
          width: 400,
          height: 200,
          renderer: "svg",
          projection: "equirectangular",
          data: { data: { columns: { shape: shapes() } } },
          marks: [{ type: "geoshape", data: "data", geometry: "shape" }],
        },
        buffers: buffers(1),
        selection: null,
        viewport: null,
        drill_root: null,
        item_positions: {},
      } satisfies Snapshot,
      _listening: [],
    });
    const [host] = mount(model);
    const regions = () => host!.querySelectorAll('svg path[fill-rule="evenodd"]');
    expect(regions()).toHaveLength(1);
    model.receive(
      { type: "replace", revision: 2, table: "data", columns: { shape: shapes() } },
      buffers(3).map((view) => new Uint8Array(view.buffer)),
    );
    await frame();
    expect(regions()).toHaveLength(3);
  });

  it("shows a chart that cannot draw in its place, as charts do", async () => {
    const varies = snapshot();
    // Two hosts in one line: a style map gives each series one look.
    varies.buffers[2] = new DataView(new Int32Array([0, 1, 0]).buffer);
    const columns = (varies.spec.data as Record<string, { columns: Record<string, unknown> }>).data!
      .columns;
    columns.host = { type: "category", codes: 2, dictionary: ["a", "b"] };
    varies.spec.marks = [
      {
        type: "line",
        x: "t",
        y: "v",
        data: "data",
        series: false,
        style: { by: { field: "host", map: {} } },
      },
    ];
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const model = new MockModel({ _chart: varies, _listening: [] });
    const [host] = mount(model);
    await expect
      .poll(() => host!.querySelector('[role="alert"]')?.textContent)
      .toMatch(/^Chart could not be rendered\n.*field "host" changes within the line/);
    error.mockRestore();
  });

  it("shows invalid options as an error and keeps the chart", () => {
    const model = new MockModel({ _chart: snapshot(), _listening: [] });
    const [host] = mount(model);
    model.receive({ type: "options", revision: 1, options: { renderer: "paper" } });
    expect(host!.querySelector('[role="alert"]')!.textContent).toMatch(
      /^Chart update failed; showing previous data\.\n.*renderer/,
    );
    expect(figure(host!)).not.toBeNull();
    // The next update that applies takes the banner away.
    model.receive({ type: "options", revision: 2, options: { renderer: "svg" } });
    expect(host!.querySelector('[role="alert"]')).toBeNull();
  });

  it("asks for the whole chart after missing an update, and redraws from it", async () => {
    const model = new MockModel({ _chart: snapshot(), _listening: [] });
    const [host] = mount(model);
    const more = rows([3], [5], ["a"]);
    model.receive(
      { type: "append", revision: 2, table: "data", columns: more.columns },
      more.buffers,
    );
    model.receive(
      { type: "append", revision: 3, table: "data", columns: more.columns },
      more.buffers,
    );
    // One request, however many updates arrive before the answer.
    expect(model.messages("resync")).toEqual([{ type: "resync" }]);
    model.set("_chart", { ...snapshot({ title: "Resent" }), revision: 3 });
    expect(figure(host!).getAttribute("aria-label")).toBe("Resent");
    model.receive(
      { type: "append", revision: 4, table: "data", columns: more.columns },
      more.buffers,
    );
    await frame();
    expect(vertices(host!)).toBe(4);
  });

  it("ignores duplicate updates and snapshots older than what it drew", async () => {
    const model = new MockModel({ _chart: snapshot(), _listening: [] });
    const [host] = mount(model);
    const more = rows([3], [5], ["a"]);
    const append = { type: "append" as const, revision: 1, table: "data", columns: more.columns };
    model.receive(append, more.buffers);
    model.receive(append, more.buffers);
    model.set("_chart", { ...snapshot({ title: "Old" }), revision: 1 });
    await frame();
    expect(vertices(host!)).toBe(4);
    expect(figure(host!).getAttribute("aria-label")).toBe("Live");
    expect(model.messages("resync")).toEqual([]);
    // Updates keep applying.
    model.receive({ ...append, revision: 2 }, more.buffers);
    await frame();
    expect(vertices(host!)).toBe(5);
  });

  it("appends and replaces columns named like object properties", async () => {
    // Parsed from JSON, as Python's messages are: "__proto__" is an ordinary key.
    const columns = JSON.parse(
      '{"t": {"type": "number", "dtype": "float64", "buffer": 0},' +
        ' "__proto__": {"type": "number", "dtype": "float64", "buffer": 1}}',
    );
    const { buffers } = snapshot();
    const model = new MockModel({
      _chart: {
        ...snapshot(),
        spec: {
          renderer: "svg",
          data: { data: { columns } },
          marks: [{ type: "line", x: "t", y: "__proto__", data: "data" }],
        },
        buffers,
      },
      _listening: [],
    });
    const [host] = mount(model);
    const update = [new Float64Array([3, 4]), new Float64Array([5, 4])];
    model.receive({ type: "append", revision: 1, table: "data", columns }, update);
    await frame();
    expect(vertices(host!)).toBe(5);
    model.receive({ type: "replace", revision: 2, table: "data", columns }, update);
    await frame();
    expect(vertices(host!)).toBe(2);
    expect(host!.querySelector('[role="alert"]')).toBeNull();
  });

  it("reports brushing to Python and shows it in every view", async () => {
    const model = new MockModel({
      _chart: snapshot({ interaction: { brush: "x" } }),
      _listening: [],
    });
    const [first, second] = mount(model, 2);
    // The brush loads on demand.
    await vi.dynamicImportSettled();
    press(first!, "pointerdown", 0.3);
    press(first!, "pointermove", 0.5);
    press(first!, "pointermove", 0.7);
    press(first!, "pointerup", 0.7);
    await frame();
    const [selected] = model.messages("select") as { selection: SelectionPayload }[];
    const [lo, hi] = selected!.selection.x as number[];
    expect(selected!.selection).toMatchObject({ y: null, lasso: null, time: [] });
    expect(0 < lo! && lo! < hi! && hi! < 2).toBe(true);
    expect(band(second!)!.getAttribute("visibility")).toBe("visible");
    // A selection from Python is drawn without being echoed back.
    model.receive({
      type: "select",
      revision: 1,
      selection: { kind: "brush", x: [0.5, 1], y: null, lasso: null },
    });
    await frame();
    expect(model.messages("select")).toHaveLength(1);
    model.receive({ type: "select", revision: 2, selection: null });
    await frame();
    await expect.poll(() => band(first!)?.getAttribute("visibility")).toBe("hidden");
  });

  it("reports row selections numbered as Python numbers rows, and shows Python's", async () => {
    const base = snapshot({ interaction: { brush: "x" } });
    const model = new MockModel({
      _chart: {
        ...base,
        spec: { ...base.spec, rowSelection: { channel: "focus" } },
        // Five rows dropped and two replaces before this snapshot.
        rows: { data: [5, 2] },
        rowSelections: [{ table: "data", channel: "focus", selection: null }],
      } satisfies Snapshot,
      _listening: [],
    });
    const [first, second] = mount(model, 2);
    await vi.dynamicImportSettled();
    press(first!, "pointerdown", 0.3);
    press(first!, "pointermove", 0.5);
    press(first!, "pointermove", 0.7);
    press(first!, "pointerup", 0.7);
    await frame();
    const [brushed] = model.messages("rowSelection") as {
      selection: { kind: string; expression: unknown };
    }[];
    expect(brushed).toMatchObject({ table: "data", channel: "focus" });
    expect(brushed!.selection.kind).toBe("predicate");
    // Both views draw the same store: the other dims rows outside it too.
    await frame();
    expect(second!.querySelector('svg [opacity="0.25"]')).not.toBeNull();
    // Space under the keyboard cursor selects its row: identity 5 + 0, generation 2.
    const root = figure(first!) as HTMLElement;
    root.focus();
    root.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    root.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 150));
    const clicked = model.messages("rowSelection").at(-1) as {
      selection: { kind: string; generation: number };
      buffers: ArrayBuffer[];
    };
    expect(clicked.selection).toEqual({ kind: "rows", generation: 2 });
    expect(Array.from(new Float64Array(clicked.buffers[0]!))).toEqual([5]);
    // Rows Python selects show without going back to Python.
    const reports = model.messages("rowSelection").length;
    model.receive(
      { type: "rows", revision: 1, table: "data", channel: "focus", selection: { kind: "rows" } },
      [new Uint32Array([1, 2])],
    );
    await frame();
    expect(model.messages("rowSelection")).toHaveLength(reports);
    model.receive({
      type: "rows",
      revision: 2,
      table: "data",
      channel: "focus",
      selection: null,
    });
    await frame();
    expect(second!.querySelector('svg [opacity="0.25"]')).toBeNull();
    // Options change without touching the binding.
    model.receive({ type: "options", revision: 3, options: { title: "Retitled" } });
    expect(figure(first!).getAttribute("aria-label")).toBe("Retitled");
    // A brush in one view is shown in the other without writing its rows again.
    const before = model.messages("rowSelection").length;
    press(second!, "pointerdown", 0.3);
    press(second!, "pointermove", 0.5);
    press(second!, "pointermove", 0.7);
    press(second!, "pointerup", 0.7);
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(model.messages("rowSelection")).toHaveLength(before + 1);
    expect(band(first!)!.getAttribute("visibility")).toBe("visible");
    expect(band(second!)!.getAttribute("visibility")).toBe("visible");
  });

  it("reports rows of an ordered table by the identities Python gave them", async () => {
    const base = snapshot();
    const model = new MockModel({
      _chart: {
        ...base,
        spec: {
          ...base.spec,
          data: { data: { ...base.spec.data!.data!, orderBy: "t" } } as never,
          rowSelection: { channel: "focus" },
        },
        // Python's identities of the rows sent (in order), in buffer 3; the next is 7.
        buffers: [...base.buffers, new DataView(new Float64Array([4, 6, 2]).buffer)],
        rows: { data: [0, 0, 3, 7] },
        rowSelections: [{ table: "data", channel: "focus", selection: null }],
      } satisfies Snapshot,
      _listening: [],
    });
    const [view] = mount(model, 1);
    await frame();
    await vi.dynamicImportSettled();
    // A late row: Python numbers it 7, and both put it at position 2.
    model.receive(
      {
        type: "append",
        revision: 1,
        table: "data",
        columns: {
          t: number(0),
          v: number(1),
          host: { type: "category", codes: 2, dictionary: ["a"] },
        },
      },
      [new Float64Array([1.5]), new Float64Array([9]), new Int32Array([0])],
    );
    await frame();
    const root = figure(view!) as HTMLElement;
    root.focus();
    const key = (name: string) =>
      root.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true }));
    const reported = async () => {
      await new Promise((resolve) => setTimeout(resolve, 150));
      const last = model.messages("rowSelection").at(-1) as { buffers: ArrayBuffer[] };
      return Array.from(new Float64Array(last.buffers[0]!));
    };
    for (const name of ["ArrowRight", "ArrowRight", "ArrowRight", " "]) key(name);
    expect(await reported()).toEqual([7]);
    for (const name of ["ArrowLeft", " "]) key(name);
    expect(await reported()).toEqual([6]);
  });

  it("keeps the brush a view drew last over another view's, with its rows", async () => {
    const base = snapshot({ interaction: { brush: "x" } });
    const model = new MockModel({
      _chart: {
        ...base,
        spec: { ...base.spec, rowSelection: { channel: "focus" } },
        rows: { data: [0, 0] },
        rowSelections: [{ table: "data", channel: "focus", selection: null }],
      } satisfies Snapshot,
      _listening: [],
    });
    const [first, second] = mount(model, 2);
    await vi.dynamicImportSettled();
    const drag = (host: HTMLElement, from: number, to: number) => {
      press(host, "pointerdown", from);
      press(host, "pointermove", (from + to) / 2);
      press(host, "pointermove", to);
      press(host, "pointerup", to);
    };
    drag(first!, 0.2, 0.4);
    await frame();
    // The second view's brush replaces the first's rows: the first shows it, and lets its own go.
    drag(second!, 0.6, 0.8);
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(band(first!)!.getAttribute("visibility")).toBe("visible");
    expect(band(second!)!.getAttribute("visibility")).toBe("visible");
    const last = model.messages("rowSelection").at(-1) as { selection: { kind: string } | null };
    expect(last.selection?.kind).toBe("predicate");
    const selected = model.messages("select").at(-1) as { selection: SelectionPayload | null };
    expect(selected.selection?.x).not.toBeNull();
  });

  it("starts from the views agreed on, reports zooming, and follows another browser's", async () => {
    const listener = vi.spyOn(MountedChart.prototype, "on");
    const model = new MockModel({
      _chart: { ...snapshot({ interaction: { zoom: true } }), viewport: oneView([0.5, 1.5]) },
      _listening: [],
    });
    const [host] = mount(model);
    const chart = listener.mock.instances[0] as MountedChart;
    const labels = () => figure(host!).querySelector("svg")!.textContent;
    await vi.waitFor(() => expect(chart.getViewport().x).toEqual([0.5, 1.5]));
    await frame();
    const zoomed = labels();
    // What it shows is what Python has: nothing to report.
    expect(model.messages("viewport")).toHaveLength(0);
    // Double-clicking resets the zoom, a change of the x instance.
    figure(host!).dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    await frame();
    const [reset] = model.messages("viewport") as ViewsReport[];
    expect(reset!.views.axes.view).toEqual({ x: null, y: null, yRight: null, time: [] });
    expect(reset!.event!.scales.map(({ scale, view }) => [scale, view])).toContainEqual([
      "x",
      null,
    ]);
    expect(labels()).not.toBe(zoomed);
    // Python's broadcast of this browser's own views changes nothing here.
    model.receive({
      type: "viewport",
      revision: 1,
      views: oneView([0.5, 1.5]),
      origin: reset!.origin,
    });
    await frame();
    expect(labels()).not.toBe(zoomed);
    // Another browser's are drawn without being echoed back.
    model.receive({ type: "viewport", revision: 2, views: oneView([0.5, 1.5]) });
    await vi.waitFor(() => expect(labels()).toBe(zoomed));
    expect(model.messages("viewport")).toHaveLength(1);
  });

  it("reports both y axes with the axes holding times, and makes Python's change of every axis", async () => {
    const base = snapshot({ interaction: { zoom: "xy" } });
    const spec = {
      ...base.spec,
      data: {
        data: {
          columns: {
            t: { type: "time" as const, dtype: "float64" as const, buffer: 0 },
            v: number(1),
          },
        },
      },
      marks: [
        { type: "line" as const, x: "t", y: "v", data: "data" },
        { type: "line" as const, x: "t", y: "v", data: "data", axis: "right" as const },
      ],
    };
    const model = new MockModel({ _chart: { ...base, spec }, _listening: [] });
    const [host] = mount(model);
    const rect = figure(host!).getBoundingClientRect();
    figure(host!).dispatchEvent(
      new WheelEvent("wheel", {
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
        deltaY: -100,
        clientX: rect.left + rect.width / 2,
        clientY: rect.top + rect.height / 2,
      }),
    );
    await vi.waitFor(() => expect(model.messages("viewport")).toHaveLength(2));
    const [, zoomed] = model.messages("viewport") as ViewsReport[];
    const { x, y, yRight, time } = zoomed!.views.axes.view!;
    expect(time).toEqual(["x"]);
    expect([x, y, yRight].every((ends) => ends !== null && Number(ends[0]) < Number(ends[1]))).toBe(
      true,
    );
    // Python's change sets every axis: the right one no longer zoomed.
    const ticks = () =>
      [...figure(host!).querySelectorAll("svg text")].map((t) => t.textContent).join(" ");
    model.receive({
      type: "setViewport",
      revision: 1,
      request: 1,
      viewport: { x: [0, 2], y: [0, 10], yRight: null },
    });
    await frame();
    expect(ticks()).toContain("10");
    expect(model.messages("applied")).toMatchObject([{ request: 1 }]);
    await vi.waitFor(() => expect(model.messages("viewport")).toHaveLength(3));
    const made = model.messages("viewport").at(-1) as ViewsReport;
    expect(made.views.axes.view).toMatchObject({ y: [0, 10], yRight: null });
    expect(made.event!.cause).toBe("api");
  });

  it("reports y and lasso selections, and lets a lasso go when its categories move", async () => {
    const bars = (dictionary: string[], brush: string): Snapshot => ({
      ...snapshot(),
      spec: {
        width: 400,
        height: 200,
        renderer: "svg",
        interaction: { brush: brush as "y" },
        data: {
          data: { columns: { c: { type: "category", codes: 0, dictionary }, v: number(1) } },
        },
        marks: [{ type: "bar", x: "v", y: "c", data: "data" }],
      },
      buffers: [
        new DataView(new Int32Array([0, 1]).buffer),
        new DataView(new Float64Array([1, 2]).buffer),
      ],
    });
    const model = new MockModel({ _chart: bars(["a", "b"], "y"), _listening: [] });
    const [host] = mount(model);
    model.receive({
      type: "select",
      revision: 1,
      selection: { kind: "brush", x: null, y: ["b", "b"], lasso: null },
    });
    // The selection shows once the brush code has loaded.
    await expect.poll(() => band(host!)?.getAttribute("visibility")).toBe("visible");
    expect(model.messages("select")).toEqual([]);
    // A lasso's outline is band positions, kept while the categories stay.
    const outline: [number, number][] = [
      [0, 0],
      [2, 0],
      [2, 1],
    ];
    // As a browser reports it: with the categories its outline is over.
    const lasso = {
      kind: "brush" as const,
      x: [0, 2] as [number, number],
      y: ["a", "b"] as [string, string],
      lasso: outline,
      categories: [null, ["a", "b"]] as [null, string[]],
    };
    model.receive({ type: "select", revision: 2, selection: lasso });
    const replace = (revision: number, dictionary: string[]) =>
      model.receive(
        {
          type: "replace",
          revision,
          table: "data",
          columns: { c: { type: "category", codes: 0, dictionary }, v: number(1) },
        },
        [new Int32Array([0, 1]), new Float64Array([1, 2])],
      );
    replace(3, ["a", "b"]);
    await frame();
    expect(model.messages("select")).toEqual([]);
    replace(4, ["b", "a"]);
    await frame();
    expect(model.messages("select").map(({ selection }) => selection)).toEqual([null]);
    // Drawn by the pointer, a lasso reports the categories it is over.
    model.receive({ type: "select", revision: 5, selection: null });
    const rect = figure(host!).getBoundingClientRect();
    const at = (type: string, x: number, y: number) =>
      figure(host!).dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          clientX: rect.left + rect.width * x,
          clientY: rect.top + rect.height * y,
          pointerId: MOUSE,
        }),
      );
    model.receive({
      type: "options",
      revision: 6,
      options: { interaction: { brush: "lasso" } },
    });
    at("pointerdown", 0.3, 0.3);
    for (const [x, y] of [
      [0.6, 0.3],
      [0.6, 0.8],
      [0.3, 0.8],
    ] as const)
      at("pointermove", x, y);
    at("pointerup", 0.3, 0.8);
    await new Promise((resolve) => setTimeout(resolve, 250));
    const drawn = model.messages("select").at(-1)!.selection as SelectionPayload;
    expect(drawn.categories).toEqual([null, ["b", "a"]]);
    expect(drawn.lasso!.length).toBeGreaterThanOrEqual(4);
  });

  it("lets a lasso go that a remounted output finds over moved categories", async () => {
    // Python's lasso names no categories: the first chart to show it learns
    // them and tells Python, so later outputs and browsers check them too.
    for (const categories of [[["a", "b"], null] as [string[], null], undefined]) {
      for (const cleanup of cleanups.splice(0)) cleanup();
      const model = new MockModel({ _chart: lassoed(categories), _listening: [] });
      const widget = widgetModule();
      cleanups.push(widget.initialize({ model }));
      const host = document.createElement("div");
      host.style.width = "400px";
      document.body.append(host);
      hosts.push(host);
      const unmount = widget.render({ model, el: host });
      // The brush that draws the restored lasso loads on demand.
      await vi.dynamicImportSettled();
      await frame();
      await expect.poll(() => band(host)?.getAttribute("visibility")).toBe("visible");
      const learned = model.messages("select").map(({ selection }) => selection);
      expect(learned).toEqual(
        categories ? [] : [expect.objectContaining({ categories: [["a", "b"], null] })],
      );
      unmount();
      // The categories reorder while no output shows the chart.
      model.receive(
        {
          type: "replace",
          revision: 1,
          table: "data",
          columns: { c: { type: "category", codes: 0, dictionary: ["b", "a"] }, v: number(1) },
        },
        [new Int32Array([0, 1]), new Float64Array([1, 2])],
      );
      cleanups.push(widget.render({ model, el: host }));
      await new Promise((resolve) => setTimeout(resolve, 250));
      expect(band(host)?.getAttribute("visibility") ?? "hidden").toBe("hidden");
      expect(model.messages("select").at(-1)!.selection).toBeNull();
    }
  });

  function lassoed(categories: [string[], null] | undefined): Snapshot {
    return {
      ...snapshot(),
      spec: {
        width: 400,
        height: 200,
        renderer: "svg",
        interaction: { brush: "lasso" },
        data: {
          data: {
            columns: { c: { type: "category", codes: 0, dictionary: ["a", "b"] }, v: number(1) },
          },
        },
        marks: [{ type: "bar", x: "c", y: "v", data: "data" }],
      },
      buffers: [
        new DataView(new Int32Array([0, 1]).buffer),
        new DataView(new Float64Array([1, 2]).buffer),
      ],
      selection: {
        kind: "brush",
        x: ["a", "b"],
        y: [0, 1],
        lasso: [
          [0, 0],
          [1, 0],
          [1, 1],
        ],
        ...(categories && { categories }),
      },
    };
  }

  it("reports what Python's change of view made over zooming not yet reported", async () => {
    // The throttle's timer runs only when the test says so; frames still run.
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    const model = new MockModel({
      _chart: snapshot({ interaction: { zoom: true } }),
      _listening: [],
    });
    const [host] = mount(model);
    const wheel = (deltaY: number) => {
      const rect = figure(host!).getBoundingClientRect();
      figure(host!).dispatchEvent(
        new WheelEvent("wheel", {
          ctrlKey: true,
          bubbles: true,
          cancelable: true,
          deltaY,
          clientX: rect.left + rect.width / 2,
          clientY: rect.top + rect.height / 2,
        }),
      );
    };
    wheel(-100);
    await frame();
    wheel(-100);
    // What the chart first showed went at once; the zooms wait for the throttle.
    expect(model.messages("viewport")).toHaveLength(1);
    model.receive({ type: "setViewport", revision: 1, request: 1, viewport: { x: [0.25, 0.75] } });
    vi.advanceTimersByTime(200);
    // One report, of every change held back, as Python's change left the views.
    const reports = model.messages("viewport") as ViewsReport[];
    expect(reports).toHaveLength(2);
    expect(reports[1]).toMatchObject({
      views: { axes: { view: { x: [0.25, 0.75] } } },
      event: { cause: "api" },
      revision: 1,
    });
  });

  it("keeps Python's change of view for the next display when the one taking it goes first", async () => {
    const listener = vi.spyOn(MountedChart.prototype, "on");
    // A display takes the views agreed on first, then Python's change.
    const model = new MockModel({
      _chart: {
        ...snapshot({ interaction: { zoom: true } }),
        viewport: views([{ scale: "x", panels: [""], view: [0.5, 1.5] }]),
      },
      _listening: [],
    });
    const widget = widgetModule();
    cleanups.push(widget.initialize({ model }));
    const host = document.createElement("div");
    host.style.width = "400px";
    document.body.append(host);
    hosts.push(host);
    const remove = widget.render({ model, el: host });
    model.receive({ type: "setViewport", revision: 1, request: 1, viewport: { x: [0.25, 0.75] } });
    // Gone before it has: the change is still Python's to have made.
    remove();
    await frame();
    expect(model.messages("applied")).toEqual([]);
    cleanups.push(widget.render({ model, el: host }));
    const next = listener.mock.instances.at(-1) as MountedChart;
    await vi.waitFor(() => expect(next.getViewport().x).toEqual([0.25, 0.75]));
    expect(model.messages("applied")).toMatchObject([{ request: 1 }]);
  });

  it("makes Python's change of a value axis of yAxes by name, keeping the others", async () => {
    const listener = vi.spyOn(MountedChart.prototype, "on");
    const base = snapshot({
      interaction: { zoom: true },
      yAxes: [{ name: "rate", place: { side: "right" } }],
    });
    const spec = {
      ...base.spec,
      marks: [...base.spec.marks, { type: "line", x: "t", y: "v", data: "data", axis: "rate" }],
    };
    const model = new MockModel({ _chart: { ...base, spec }, _listening: [] });
    mount(model);
    const chart = listener.mock.instances[0] as MountedChart;
    await chart.loading;
    model.receive({ type: "setViewport", revision: 1, request: 1, viewport: { y: [0, 9] } });
    model.receive({
      type: "setViewport",
      revision: 2,
      request: 2,
      viewport: { yAxes: { rate: [1, 2] } },
    });
    await vi.waitFor(() =>
      expect(chart.getViewport()).toMatchObject({ y: [0, 9], yAxes: { rate: [1, 2] } }),
    );
    expect(model.messages("applied")).toMatchObject([{ request: 1 }, { request: 2 }]);
  });

  it("makes Python's change of a value axis of yAxes holding times, and reports it as times", async () => {
    const listener = vi.spyOn(MountedChart.prototype, "on");
    const base = snapshot({
      interaction: { zoom: true },
      yAxes: [{ name: "due", place: { side: "right" } }],
    });
    const hour = 3_600_000;
    const start = 1_700_000_000_000;
    const spec = {
      ...base.spec,
      data: {
        data: {
          columns: {
            t: number(0),
            v: number(1),
            host: { type: "category" as const, codes: 2, dictionary: ["a"] },
            due: { type: "time" as const, dtype: "float64" as const, buffer: 3 },
          },
        },
      },
      marks: [...base.spec.marks, { type: "line", x: "t", y: "due", data: "data", axis: "due" }],
    };
    const buffers = [
      ...base.buffers,
      new DataView(new Float64Array([start, start + hour, start + 2 * hour]).buffer),
    ];
    const model = new MockModel({ _chart: { ...base, spec, buffers }, _listening: [] });
    mount(model);
    const chart = listener.mock.instances[0] as MountedChart;
    for (let loading = chart.loading; loading; loading = chart.loading) await loading;
    // As Python sends datetimes: in epoch milliseconds.
    const due: [number, number] = [start + hour / 2, start + (3 * hour) / 2];
    model.receive({ type: "setViewport", revision: 1, request: 1, viewport: { yAxes: { due } } });
    await vi.waitFor(() => expect(chart.getViewport().yAxes).toEqual({ due }));
    expect(model.messages("applied")).toMatchObject([{ request: 1 }]);
    // Reported back by name, marked as times for Python to read as datetimes.
    const dueScale = { instance: "", panels: [""], identity: '["due","time",""]' };
    await vi.waitFor(() =>
      expect(
        (model.messages("viewport").at(-1) as ViewsReport | undefined)?.views.axes,
      ).toMatchObject({
        scales: expect.arrayContaining([{ ...dueScale, scale: "due", time: true, view: due }]),
        view: { yAxes: { due }, time: ["due"] },
      }),
    );
  });

  it("drops Python's change of view a display had not made yet when the options change", async () => {
    const listener = vi.spyOn(MountedChart.prototype, "on");
    const model = new MockModel({
      _chart: {
        ...snapshot({ interaction: { zoom: true } }),
        viewport: views([{ scale: "x", panels: [""], view: [0.5, 1.5] }]),
      },
      _listening: [],
    });
    mount(model);
    const chart = listener.mock.instances[0] as MountedChart;
    model.receive({ type: "setViewport", revision: 1, request: 1, viewport: { x: [0.25, 0.75] } });
    // As Python drops it: the options may change the scales.
    model.receive({ type: "options", revision: 2, options: { title: "Other" } });
    await vi.waitFor(() => expect(chart.getViewport().x).toEqual([0.5, 1.5]));
    await frame();
    expect(chart.getViewport().x).toEqual([0.5, 1.5]);
    expect(model.messages("applied")).toEqual([]);
  });

  it("hides what a snapshot Python sends says over what a display hid before it", async () => {
    const listener = vi.spyOn(MountedChart.prototype, "on");
    const base = snapshot();
    const spec = { ...base.spec, marks: [{ ...base.spec.marks[0]!, color: "host" }] };
    const model = new MockModel({ _chart: { ...base, spec }, _listening: [] });
    mount(model);
    const chart = listener.mock.instances[0] as MountedChart;
    await chart.loading;
    const key = JSON.stringify({ field: "host", value: "a" });
    chart.setHiddenKeys([key]);
    // A browser that missed an update gets the whole chart, Python's state with it.
    const shown = { hidden: [] };
    model.set("_chart", {
      ...base,
      spec,
      revision: 3,
      visibility: { state: shown, carried: false },
    });
    const again = listener.mock.instances.at(-1) as MountedChart;
    expect(again).not.toBe(chart);
    await again.loading;
    await vi.waitFor(() => expect(again.getHiddenKeys()).toEqual([]));
  });

  it("reads a panel's view of categories off the data Python replaced just before", () => {
    const listener = vi.spyOn(MountedChart.prototype, "on");
    const bar = (panel: string) => ({ type: "bar", x: "c", y: "v", data: "data", panel });
    const model = new MockModel({
      _chart: {
        ...snapshot(),
        spec: {
          width: 400,
          height: 200,
          renderer: "svg",
          interaction: { zoom: "x" },
          panels: [{ id: "a" }, { id: "b" }],
          layout: { type: "grid", columns: [1, 1] },
          data: {
            data: {
              columns: {
                c: { type: "category", codes: 0, dictionary: ["a", "b", "z"] },
                v: number(1),
              },
            },
          },
          marks: [bar("a"), bar("b")],
        },
        buffers: [
          new DataView(new Int32Array([0, 1, 2]).buffer),
          new DataView(new Float64Array([1, 2, 3]).buffer),
        ],
      } as Snapshot,
      _listening: [],
    });
    mount(model);
    const chart = listener.mock.instances[0] as MountedChart;
    model.receive(
      {
        type: "replace",
        revision: 1,
        table: "data",
        columns: { c: { type: "category", codes: 0, dictionary: ["c", "d", "e"] }, v: number(1) },
      },
      [new Int32Array([0, 1, 2]), new Float64Array([1, 2, 3])],
    );
    // No frame between: the panel's axis is of the categories just sent,
    // which do not zoom; Python hears the range refused, as the engine says it.
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    model.receive({
      type: "setViewport",
      revision: 2,
      request: 1,
      viewport: { x: ["d", "e"] },
      panel: "a",
    });
    expect(chart.getViewport({ panel: "a" }).x).toBeNull();
    expect(model.messages("error")).toMatchObject([
      { request: 1, error: { code: "unsupported", panel: "a" } },
    ]);
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });

  it("keeps a category selection on its labels when the data changes", async () => {
    const bars = (dictionary: string[]): Snapshot => ({
      ...snapshot(),
      spec: {
        width: 400,
        height: 200,
        renderer: "svg",
        interaction: { brush: "x" },
        data: {
          data: {
            columns: {
              c: { type: "category", codes: 0, dictionary },
              v: number(1),
            },
          },
        },
        marks: [{ type: "bar", x: "c", y: "v", data: "data" }],
      },
      buffers: [
        new DataView(new Int32Array([0, 1]).buffer),
        new DataView(new Float64Array([1, 2]).buffer),
      ],
    });
    const model = new MockModel({ _chart: bars(["a", "b"]), _listening: [] });
    const [host] = mount(model);
    const replace = (revision: number, dictionary: string[]) =>
      model.receive(
        {
          type: "replace",
          revision,
          table: "data",
          columns: { c: { type: "category", codes: 0, dictionary }, v: number(1) },
        },
        [new Int32Array([0, 1]), new Float64Array([1, 2])],
      );
    // The outline's first point: its left edge.
    const left = () =>
      Number(
        band(host!)!
          .getAttribute("d")!
          .match(/-?[\d.]+/)![0],
      );
    model.receive({
      type: "select",
      revision: 1,
      selection: { kind: "brush", x: ["a", "a"], y: null, lasso: null },
    });
    // The brush that draws the selection loads on demand.
    await vi.dynamicImportSettled();
    await frame();
    const before = left();
    // "a" moves to the second band: the brush follows it.
    replace(2, ["b", "a"]);
    await frame();
    expect(left()).toBeGreaterThan(before);
    expect(model.messages("select")).toEqual([]);
    // Data without the selected labels clears the selection, and Python hears
    // so; labels of data not drawn yet are found in it.
    replace(3, ["c", "d"]);
    model.receive({
      type: "select",
      revision: 4,
      selection: { kind: "brush", x: ["d", "d"], y: null, lasso: null },
    });
    await frame();
    await expect.poll(() => band(host!)?.getAttribute("visibility")).toBe("visible");
    expect(left()).toBeGreaterThan(before);
    replace(5, ["e", "f"]);
    await frame();
    await expect.poll(() => band(host!)?.getAttribute("visibility")).toBe("hidden");
    // The second report waits out the throttle.
    await new Promise((resolve) => setTimeout(resolve, 250));
    // Python drops the first report: it was made before Python selected "d".
    const reports = model
      .messages("select")
      .map(({ selection, revision }) => [selection, revision]);
    expect(reports).toEqual([
      [null, 3],
      [null, 5],
    ]);
  });

  it("sends hover and click only when Python listens", async () => {
    const model = new MockModel({ _chart: snapshot(), _listening: [] });
    const [host] = mount(model);
    press(host!, "pointermove", 0.2);
    await frame();
    press(host!, "pointerdown", 0.2);
    press(host!, "pointerup", 0.2);
    expect(model.messages("hover")).toEqual([]);
    expect(model.messages("click")).toEqual([]);
    model.set("_listening", ["hover", "click"]);
    press(host!, "pointermove", 0.5);
    await frame();
    press(host!, "pointerdown", 0.5);
    press(host!, "pointerup", 0.5);
    const inspection = {
      axis: "x",
      value: 1,
      time: false,
      label: "1",
      points: [{ mark: 0, markId: null, key: '[0,"v"]', label: "v", row: 1, value: 3, text: "3" }],
    };
    // Each the input event as JSON: where the pointer is, what it is on, what it reads.
    const event = { cause: "pointer", target: { kind: "plot", panel: "" }, inspection };
    expect(model.messages("hover")).toMatchObject([{ type: "hover", event }]);
    expect(model.messages("click")).toMatchObject([{ type: "click", event }]);
    const { pointer } = (model.messages("click")[0] as { event: { pointer: unknown } }).event;
    expect(pointer).toMatchObject({ panel: "", inPlot: true, time: [] });
  });

  it("sends Python the earlier observation midway between two (A7's ties)", async () => {
    // 500 times about 100 ms apart, each moved by a whole number of milliseconds.
    const T0 = Date.UTC(2026, 9, 1, 11, 30);
    const times = Array.from({ length: 500 }, (_, i) => T0 + i * 100 + ((i * 37) % 71) - 35);
    const chart = snapshot({ inspection: { mode: "nearest-x", snap: "each" }, width: 1000 });
    chart.spec.data = {
      data: { columns: { t: { type: "time", dtype: "float64", buffer: 0 }, v: number(1) } },
    };
    chart.buffers = [
      new DataView(new Float64Array(times).buffer),
      new DataView(new Float64Array(times.map((_, k) => k)).buffer),
    ];
    const listener = vi.spyOn(MountedChart.prototype, "on");
    const model = new MockModel({ _chart: chart, _listening: ["hover"] });
    const [host] = mount(model);
    const mounted = listener.mock.instances[0] as MountedChart;
    for (let loading = mounted.loading; loading; loading = mounted.loading) await loading;
    mounted.render();
    const rect = figure(host!).getBoundingClientRect();
    const { plot } = mounted.getPanels()[0]!;
    // Python hears the latest hover once the throttle lets it through.
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const later: number[] = [];
    let ties = 0;
    for (let k = 0; k + 1 < times.length; k++) {
      if ((times[k]! + times[k + 1]!) % 2) continue;
      ties++;
      const px = mounted.toPixel((times[k]! + times[k + 1]!) / 2, { axis: "x" })!;
      figure(host!).dispatchEvent(
        new PointerEvent("pointermove", {
          bubbles: true,
          clientX: rect.left + px,
          clientY: rect.top + plot.y + plot.height / 2,
          pointerId: MOUSE,
        }),
      );
      mounted.render();
      vi.runOnlyPendingTimers();
      const sent = model.messages("hover").at(-1) as
        | { event: { inspection?: { points: { row: number }[] } } }
        | undefined;
      if (sent?.event.inspection?.points[0]?.row !== k) later.push(k);
    }
    expect(ties).toBeGreaterThan(200);
    expect(later).toEqual([]);
  });

  it("sends Python the nearer observation of a near-tie (A7's chiller)", async () => {
    // Observations 130 ms apart about 11:32; the pointer 0.48 ms past their
    // midpoint, where the later is nearer, at A7's 30-minute view.
    const T = Date.UTC(2026, 9, 1, 11, 32);
    const times = [T - 60_000, T - 65, T + 65, T + 60_000];
    const chart = snapshot({
      inspection: { mode: "nearest-x", snap: "each", within: { milliseconds: 30_000 } },
      x: { domain: [Date.UTC(2026, 9, 1, 11, 30), Date.UTC(2026, 9, 1, 12)], nice: false },
      width: 1100,
    });
    chart.spec.data = {
      data: { columns: { t: { type: "time", dtype: "float64", buffer: 0 }, v: number(1) } },
    };
    chart.buffers = [
      new DataView(new Float64Array(times).buffer),
      new DataView(new Float64Array([5, 5, 5, 5]).buffer),
    ];
    const listener = vi.spyOn(MountedChart.prototype, "on");
    const model = new MockModel({ _chart: chart, _listening: ["hover"] });
    const [host] = mount(model);
    const mounted = listener.mock.instances[0] as MountedChart;
    for (let loading = mounted.loading; loading; loading = mounted.loading) await loading;
    mounted.render();
    const rect = figure(host!).getBoundingClientRect();
    const { plot } = mounted.getPanels()[0]!;
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const read: (number | undefined)[] = [];
    for (const ms of [0.48, 0, -0.48]) {
      const px = mounted.toPixel(T + ms, { axis: "x" })!;
      figure(host!).dispatchEvent(
        new PointerEvent("pointermove", {
          bubbles: true,
          clientX: rect.left + px,
          clientY: rect.top + plot.y + plot.height / 2,
          pointerId: MOUSE,
        }),
      );
      mounted.render();
      vi.runOnlyPendingTimers();
      const sent = model.messages("hover").at(-1) as
        | { event: { inspection?: { points: { row: number }[] } } }
        | undefined;
      read.push(sent?.event.inspection?.points[0]?.row);
    }
    // The later past the midpoint, the earlier at it and before it.
    expect(read).toEqual([2, 1, 1]);
  });

  it("sends a 3D chart's camera and its points' values when Python listens", async () => {
    const chart = snapshot();
    chart.spec.marks = [{ type: "point3d", x: "t", y: "v", z: "v", data: "data" }];
    const listener = vi.spyOn(MountedChart.prototype, "on");
    const model = new MockModel({ _chart: chart, _listening: ["camera", "click"] });
    const [host] = mount(model);
    // The 3D module and the controller load first, however slow the machine.
    const mounted = listener.mock.instances[0] as MountedChart;
    for (let loading = mounted.loading; loading; loading = mounted.loading) await loading;
    const rect = host!.getBoundingClientRect();
    const drag = (type: string, x: number) =>
      host!.querySelector<HTMLElement>("[role=figure]")!.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          button: 0,
          pointerId: MOUSE,
          clientX: rect.left + x,
          clientY: rect.top + 100,
        }),
      );
    drag("pointerdown", 200);
    drag("pointermove", 220);
    drag("pointerup", 220);
    await frame();
    await new Promise((resolve) => setTimeout(resolve, 120));
    const message = model.messages("camera").at(-1) as { camera: { azimuth: number } };
    expect(message!.camera.azimuth).toBeCloseTo(-60 - 20 * 0.4);
  });
});

describe("widget item interaction", () => {
  function items(type: "treemap" | "sunburst" | "graph", states: Partial<Snapshot> = {}) {
    const fixture = itemChart(type);
    return { ...snapshot(), ...fixture, ...states } satisfies Snapshot;
  }

  it.each(["treemap", "sunburst"] as const)(
    "restores %s keys, synchronizes outputs, and reports resets without listeners",
    async (type) => {
      const root = { path: ['[0,"East"]'] };
      const model = new MockModel({ _chart: items(type, { drill_root: root }), _listening: [] });
      const [first, second] = mount(model, 2);
      await vi.dynamicImportSettled();
      await frame();
      expect(first!.querySelector("nav")!.textContent).toContain("East");
      expect(model.messages("drill")).toHaveLength(0);
      key(first!, "0");
      await frame();
      expect(model.messages("drill")).toHaveLength(1);
      expect(model.messages("drill")[0]!.drill_root).toBeNull();
      expect(second!.querySelector("nav")!.textContent).not.toContain("East");
      model.receive({ type: "drill", drill_root: root, revision: 1 });
      await frame();
      expect(second!.querySelector("nav")!.textContent).toContain("East");
      expect(model.messages("drill")).toHaveLength(1);
      // Resync remounts and restores the root from the snapshot.
      model.set("_chart", items(type, { revision: 2, drill_root: root }));
      // The remounted chart restores its root once it has drawn.
      await expect.poll(() => first!.querySelector("nav")?.textContent).toContain("East");
      expect(model.messages("drill")).toHaveLength(1);
      model.set(
        "_chart",
        items(type, { revision: 3, drill_root: { path: ['[0,"East"]', '[0,"East","Gone"]'] } }),
      );
      await frame();
      await new Promise((resolve) => setTimeout(resolve, 120));
      expect(model.messages("drill").at(-1)!.drill_root).toEqual(root);
    },
  );

  it("keeps each subplot tree's root, from Python and from the browser", async () => {
    const fixture = itemChart("treemap");
    const [mark] = fixture.spec.marks;
    const spec = {
      ...fixture.spec,
      width: 400,
      panels: [{ id: "a" }, { id: "b" }],
      layout: { type: "grid", columns: [1, 1] },
      marks: [
        { ...mark!, panel: "a" },
        { ...mark!, panel: "b", id: "second" },
      ],
    } as Snapshot["spec"];
    const model = new MockModel({
      _chart: {
        ...snapshot(),
        ...fixture,
        spec,
        panel_states: { drill: { b: { path: ['["second","West"]'] } } },
      },
      _listening: [],
    });
    const [host] = mount(model);
    await vi.dynamicImportSettled();
    await frame();
    const navs = [...host!.querySelectorAll("nav nav")].map((nav) => nav.textContent);
    expect(navs[1]).toContain("West");
    expect(navs[0]).not.toContain("West");
    model.receive({ type: "drill", drill_root: { path: ['[0,"East"]'] }, panel: "a", revision: 1 });
    await frame();
    expect(host!.querySelectorAll("nav nav")[0]!.textContent).toContain("East");
    // The browser goes back up in panel b, and Python hears of panel b's root.
    host!
      .querySelectorAll<HTMLButtonElement>('[role="toolbar"]')[1]!
      .querySelector("button")!
      .click();
    await new Promise((resolve) => setTimeout(resolve, 120));
    expect(model.messages("drill").at(-1)).toMatchObject({ drill_root: null, panel: "b" });
  });

  it("keeps each panel's own views, along y too, and the selection of the panel brushed", async () => {
    const listener = vi.spyOn(MountedChart.prototype, "on");
    const base = snapshot({ interaction: { zoom: "xy", brush: "y" } });
    const [marked] = base.spec.marks;
    const subplots: Snapshot = {
      ...base,
      spec: {
        ...base.spec,
        panels: [{ id: "latency" }, { id: "errors" }],
        layout: { type: "grid", columns: [2, 1] },
        marks: [
          { ...marked!, panel: "latency" },
          { ...marked!, panel: "errors" },
        ],
      } as Snapshot["spec"],
      // Python's views: each panel's own x, as subplots' x scales are.
      viewport: views([
        { scale: "x", panels: ["latency"], view: null, own: true },
        { scale: "x", panels: ["errors"], view: [1, 2], own: true },
      ]),
    };
    const model = new MockModel({ _chart: subplots, _listening: [] });
    mount(model);
    const chart = listener.mock.instances[0] as MountedChart;
    await vi.waitFor(() => expect(chart.getViewport({ panel: "errors" }).x).toEqual([1, 2]));
    expect(document.querySelector('[role="alert"]')).toBeNull();
    expect(chart.getViewport({ panel: "latency" }).x).toBeNull();
    // Zooming a panel reports the views, the change made in it.
    chart.setViewport({ x: [0, 1] }, { panel: "latency" });
    await new Promise((resolve) => setTimeout(resolve, 120));
    const report = () => model.messages("viewport").at(-1) as ViewsReport;
    const shown = (panel: string) => report().views.axes.views.find((v) => v.panel === panel);
    expect(shown("latency")).toMatchObject({ x: [0, 1] });
    expect(report().event).toMatchObject({ panel: "latency" });
    // Python's change of one panel's x and y: the other keeps its own.
    model.receive({
      type: "setViewport",
      revision: 1,
      request: 1,
      viewport: { x: [0.25, 0.75], y: [1, 2] },
      panel: "latency",
    });
    expect(chart.getViewport({ panel: "latency" })).toMatchObject({ x: [0.25, 0.75], y: [1, 2] });
    expect(chart.getViewport({ panel: "errors" })).toMatchObject({ x: [1, 2], y: null });
    // A brush is the selection of the panel brushed, and Python's goes in the panel it names.
    chart.select({ kind: "brush", x: null, y: [1.5, 2.5], lasso: null }, { panel: "errors" });
    await new Promise((resolve) => setTimeout(resolve, 120));
    expect(model.messages("select").at(-1)!.selection).toMatchObject({
      panels: ["errors"],
      y: [1.5, 2.5],
    });
    model.receive({
      type: "select",
      revision: 2,
      selection: { kind: "brush", x: null, y: [1, 1.5], lasso: null, panels: ["latency"] },
    });
    expect(chart.selectionOwner?.panels ?? null).toEqual(["latency"]);
    expect(brushOf(chart.selection)?.y).toEqual([1, 1.5]);
  });

  it("sends back a change of view the chart refuses, in the engine's words", async () => {
    const listener = vi.spyOn(MountedChart.prototype, "on");
    const base = snapshot({ interaction: { zoom: "x" } });
    const [marked] = base.spec.marks;
    const model = new MockModel({
      _chart: {
        ...base,
        spec: {
          ...base.spec,
          panels: [{ id: "a" }, { id: "b" }],
          layout: { type: "grid", columns: [1, 1] },
          marks: [
            { ...marked!, panel: "a" },
            { ...marked!, panel: "b" },
          ],
        } as Snapshot["spec"],
      } as Snapshot,
      _listening: [],
    });
    mount(model);
    const chart = listener.mock.instances[0] as MountedChart;
    await vi.waitFor(() => expect(chart.getPanels()).toHaveLength(2));
    // The panels have x scales of their own: a range without a panel is no one's.
    model.receive({ type: "setViewport", revision: 1, request: 1, viewport: { x: [0, 1] } });
    model.receive({
      type: "setViewport",
      revision: 2,
      request: 2,
      viewport: { yRight: [0, 1] },
      panel: "a",
    });
    model.receive({
      type: "setViewport",
      revision: 3,
      request: 3,
      viewport: { x: [0, 1] },
      panel: "z",
    });
    const errors = model.messages("error") as {
      request: number;
      error: { code: string; path: string };
    }[];
    expect(errors.map(({ request, error }) => [request, error.code, error.path])).toEqual([
      [1, "invalid-option", "x"],
      [2, "unknown-reference", "yRight"],
      [3, "unknown-reference", "panel"],
    ]);
    expect(model.messages("applied")).toEqual([]);
    expect(chart.getViewport({ panel: "a" }).x).toBeNull();
  });

  it("reads the chart's view on the panels sharing x, past an inset of its own", () => {
    const listener = vi.spyOn(MountedChart.prototype, "on");
    const model = new MockModel({
      _chart: {
        ...snapshot(),
        spec: {
          width: 600,
          height: 300,
          renderer: "svg",
          interaction: { zoom: "x" },
          x: { scope: "chart" },
          panels: [{ id: "share" }, { id: "detail" }, { id: "bars" }],
          layout: {
            type: "grid",
            columns: [1, 1],
            cells: [
              {
                row: 0,
                column: 0,
                content: { type: "panel", panel: "share", insets: [{ panel: "detail" }] },
              },
              { row: 0, column: 1, content: { type: "panel", panel: "bars" } },
            ],
          },
          data: {
            data: {
              columns: {
                c: { type: "category", codes: 0, dictionary: ["a", "b", "z"] },
                v: number(1),
              },
            },
          },
          marks: [
            { type: "pie", category: "c", value: "v", data: "data", panel: "share" },
            { type: "line", x: "v", y: "v", data: "data", panel: "detail" },
            { type: "bar", x: "c", y: "v", data: "data", panel: "bars" },
          ],
        },
        buffers: [
          new DataView(new Int32Array([0, 1, 2]).buffer),
          new DataView(new Float64Array([1, 2, 3]).buffer),
        ],
      } as Snapshot,
      _listening: [],
    });
    mount(model);
    const chart = listener.mock.instances[0] as MountedChart;
    expect(chart.getPanels().filter(({ x }) => x)[0]!.key).toBe("detail");
    // The chart's x shows categories, which do not zoom: a range of them is refused.
    model.receive({ type: "setViewport", revision: 1, request: 1, viewport: { x: ["a", "b"] } });
    expect(model.messages("error")).toMatchObject([{ request: 1, error: { code: "unsupported" } }]);
    expect(chart.getViewport().x).toBeNull();
  });

  it("lets a panel's view go once its x is the chart's, in outputs shown later", async () => {
    const listener = vi.spyOn(MountedChart.prototype, "on");
    const base = snapshot({ interaction: { zoom: "x" } });
    const [marked] = base.spec.marks;
    const model = new MockModel({
      _chart: {
        ...base,
        spec: {
          ...base.spec,
          panels: [{ id: "a" }, { id: "b" }],
          layout: { type: "grid", columns: [1, 1] },
          marks: [
            { ...marked!, panel: "a" },
            { ...marked!, panel: "b" },
          ],
        } as Snapshot["spec"],
        viewport: views([
          { scale: "x", panels: ["a"], view: [1, 2], own: true },
          { scale: "x", panels: ["b"], view: null, own: true },
        ]),
      } as Snapshot,
      _listening: [],
    });
    const widget = widgetModule();
    cleanups.push(widget.initialize({ model }));
    const show = () => {
      const host = document.createElement("div");
      host.style.width = "400px";
      document.body.append(host);
      hosts.push(host);
      cleanups.push(widget.render({ model, el: host }));
      return listener.mock.instances.at(-1) as MountedChart;
    };
    show();
    // x becomes the chart's; another browser's views of it reach this one,
    // and an output shown later takes them.
    model.receive({ type: "options", revision: 1, options: { x: { scope: "chart" } } });
    model.receive({
      type: "viewport",
      revision: 2,
      views: views([{ scale: "x", panels: ["a", "b"], view: [0.25, 1.25] }]),
    });
    const later = show();
    await vi.waitFor(() => expect(later.getViewport().x).toEqual([0.25, 1.25]));
  });

  it("keeps each map subplot's view, letting go of one whose projection new data changes", async () => {
    const listener = vi.spyOn(MountedChart.prototype, "on");
    const { rowSelection: _rows, ...spec } = mapSpec();
    const [place] = spec.marks;
    const subplots: Snapshot = {
      ...snapshot(),
      spec: {
        ...spec,
        panels: [{ id: "a" }, { id: "b" }],
        layout: { type: "grid", columns: [1, 1] },
        data: {
          ...spec.data,
          other: { columns: { lon: number(2), lat: number(3) } },
        },
        marks: [
          { ...place!, panel: "a" },
          { ...place!, data: "other", panel: "b" },
        ],
      } as Snapshot["spec"],
      buffers: [-100, -90, -100, -90].map((lon, i) =>
        i % 2 ? new Float64Array([30, 40]) : new Float64Array([lon, lon + 10]),
      ),
      viewport: views([], { b: { x: [0, 0.1], y: [0, 0.1] } }),
    };
    const model = new MockModel({ _chart: subplots, _listening: [] });
    const [host] = mount(model);
    const chart = listener.mock.instances[0] as MountedChart;
    // No axes: only the subplots' planes have views to restore.
    expect(host!.querySelector('[role="alert"]')).toBeNull();
    expect(chart.getViewport({ panel: "b" })).toEqual({ x: [0, 0.1], y: [0, 0.1], yRight: null });
    chart.setViewport({ x: [0, 0.2], y: [0, 0.2] }, { panel: "a" });
    const lasso: [number, number][] = [
      [0, 0],
      [1, 0],
      [1, 1],
    ];
    chart.select({ kind: "brush", x: null, y: null, lasso }, { panel: "b" });
    await new Promise((resolve) => setTimeout(resolve, 120));
    expect(model.messages("select").at(-1)!.selection).toMatchObject({ panels: ["b"], lasso });
    // Points far north change panel a's inferred projection, and only its view goes.
    model.receive(
      { type: "replace", revision: 1, table: "data", columns: { lon: number(0), lat: number(1) } },
      [new Float64Array([0, 10]), new Float64Array([60, 70])],
    );
    chart.render();
    expect(chart.getViewport({ panel: "a" }).x).toBeNull();
    expect(chart.getViewport({ panel: "b" }).x).toEqual([0, 0.1]);
    expect(chart.selectionOwner?.panels ?? null).toEqual(["b"]);
    await new Promise((resolve) => setTimeout(resolve, 120));
    expect(model.messages("viewport").at(-1)).toMatchObject({
      views: { planes: { a: { x: null, y: null }, b: { x: [0, 0.1] } } },
      revision: 1,
    });
    expect(model.messages("select").at(-1)!.selection).not.toBeNull();
  });

  it("reads a map subplot's selection in its plane's numbers beside a category axis", async () => {
    const listener = vi.spyOn(MountedChart.prototype, "on");
    const { rowSelection: _rows, interaction: _interaction, ...spec } = mapSpec();
    const region = { type: "category" as const, codes: 2, dictionary: ["A", "B"] };
    const beside: Snapshot = {
      ...snapshot(),
      spec: {
        ...spec,
        panels: [{ id: "bars" }, { id: "map" }],
        layout: { type: "grid", columns: [1, 1] },
        data: { data: { columns: { lon: number(0), lat: number(1), region } } },
        marks: [
          { type: "bar", data: "data", x: "region", y: "lat", panel: "bars" },
          { ...spec.marks[0]!, panel: "map" },
        ],
      } as Snapshot["spec"],
      buffers: [new Float64Array([-100, -90]), new Float64Array([30, 40]), new Int32Array([0, 1])],
    };
    const model = new MockModel({ _chart: beside, _listening: [] });
    mount(model);
    const chart = listener.mock.instances[0] as MountedChart;
    chart.select({ kind: "brush", x: [0.01, 0.15], y: [0.2, 0.3], lasso: null }, { panel: "map" });
    await new Promise((resolve) => setTimeout(resolve, 120));
    expect(model.messages("select").at(-1)!.selection).toEqual({
      kind: "brush",
      panels: ["map"],
      x: [0.01, 0.15],
      y: [0.2, 0.3],
      lasso: null,
      time: [],
    });
    model.receive({
      type: "select",
      revision: 1,
      selection: { kind: "brush", panels: ["map"], x: [0.4, 0.5], y: null, lasso: null, time: [] },
    });
    expect(chart.selection).toEqual({
      kind: "brush",
      x: [0.4, 0.5],
      y: null,
      lasso: null,
      panel: "map",
    });
    expect(chart.selectionOwner?.panels ?? null).toEqual(["map"]);
  });

  it("keeps each network subplot's moves through the other's moves and data", async () => {
    const listener = vi.spyOn(MountedChart.prototype, "on");
    const fixture = itemChart("graph");
    const [network] = fixture.spec.marks;
    const names = ["East", "West", "A", "B", "C"];
    const spec = {
      ...fixture.spec,
      width: 400,
      panels: [{ id: "a" }, { id: "b" }],
      layout: { type: "grid", columns: [1, 1] },
      data: {
        ...fixture.spec.data,
        other: fixture.spec.data!.data!,
        nodes: { columns: { name: { type: "category", codes: 3, dictionary: names } } },
      },
      marks: [
        { ...network!, panel: "a" },
        { ...network!, data: "other", nodes: "nodes", node: "name", panel: "b" },
      ],
    } as Snapshot["spec"];
    const buffers = [...fixture.buffers, new Int32Array([0, 1, 2, 3, 4])];
    const model = new MockModel({
      _chart: { ...snapshot(), spec, buffers },
      _listening: [],
    });
    mount(model);
    await vi.dynamicImportSettled();
    const chart = listener.mock.instances[0] as MountedChart;
    chart.setItemPosition('[1,"East"]', { x: 1, y: 2 }, { panel: "b" });
    // Python's moves of panel a, before panel b's are reported, leave them be.
    model.receive({ type: "itemMove", revision: 1, item_positions: {}, panel: "a" });
    await frame();
    await new Promise((resolve) => setTimeout(resolve, 120));
    expect(model.messages("itemMove").at(-1)).toMatchObject({
      item_positions: { '[1,"East"]': [1, 2] },
      panel: "b",
    });
    // New data for panel a's network lays it out again; panel b's keeps its moves.
    const sent = model.messages("itemMove").length;
    model.receive(
      {
        type: "replace",
        revision: 2,
        table: "data",
        columns: {
          region: { type: "category", codes: 0, dictionary: ["East", "West"] },
          city: { type: "category", codes: 1, dictionary: ["A", "B", "C"] },
          value: number(2),
        },
      },
      fixture.buffers,
    );
    await frame();
    await new Promise((resolve) => setTimeout(resolve, 120));
    expect(chart.getItemPositions({ panel: "b" })).toEqual({ '[1,"East"]': { x: 1, y: 2 } });
    expect(model.messages("itemMove")).toHaveLength(sent);
    // Its next move reports both.
    chart.setItemPosition('[1,"West"]', { x: 3, y: 4 }, { panel: "b" });
    await frame();
    expect(model.messages("itemMove").at(-1)).toMatchObject({
      item_positions: { '[1,"East"]': [1, 2], '[1,"West"]': [3, 4] },
      panel: "b",
    });
    // New nodes keep the moves of panel b's nodes that remain; Python lets go of the others.
    model.receive(
      {
        type: "replace",
        revision: 3,
        table: "nodes",
        columns: { name: { type: "category", codes: 0, dictionary: names } },
      },
      [new Int32Array([0, 1, 2, 3, 4])],
    );
    await frame();
    expect(chart.getItemPositions({ panel: "b" })).toEqual({
      '[1,"East"]': { x: 1, y: 2 },
      '[1,"West"]': { x: 3, y: 4 },
    });
    await new Promise((resolve) => setTimeout(resolve, 120));
    chart.setItemPosition('[1,"A"]', { x: 5, y: 6 }, { panel: "b" });
    await frame();
    expect(model.messages("itemMove").at(-1)).toMatchObject({
      item_positions: { '[1,"East"]': [1, 2], '[1,"West"]': [3, 4], '[1,"A"]': [5, 6] },
      panel: "b",
    });
  });

  it("reports a browser drill and rejects an invalid explicit key visibly", async () => {
    const model = new MockModel({ _chart: items("treemap"), _listening: [] });
    const [host] = mount(model);
    await vi.dynamicImportSettled();
    key(host!, "ArrowRight");
    key(host!, "Enter");
    expect(model.messages("drill")[0]!.drill_root).toEqual({ path: ['[0,"East"]'] });
    model.receive({ type: "drill", revision: 1, drill_root: { path: ["unknown"] } });
    expect(host!.querySelector('[role="alert"]')!.textContent).toContain("widget.drill_root");
    await new Promise((resolve) => setTimeout(resolve, 120));
    expect(model.messages("drill").at(-1)!.drill_root).toEqual({ path: ['[0,"East"]'] });
  });

  it("restores, replaces, resets, and synchronizes whole position maps without echoes", async () => {
    const model = new MockModel({
      _chart: items("graph", { item_positions: { '[0,"East"]': [3, 4] } }),
      _listening: [],
    });
    const [first, second] = mount(model, 2);
    await vi.dynamicImportSettled();
    await frame();
    const geometry = (host: ParentNode) =>
      host.querySelector('[data-kind="point"]')!.getAttribute("d");
    const [automatic] = mount(new MockModel({ _chart: items("graph"), _listening: [] }));
    expect(geometry(first!)).not.toBe(geometry(automatic!));
    expect(geometry(first!)).toBe(geometry(second!));
    expect(model.messages("itemMove")).toHaveLength(0);
    model.receive({ type: "itemMove", revision: 1, item_positions: { '[0,"A"]': [20, 30] } });
    await frame();
    expect(geometry(first!)).toBe(geometry(second!));
    expect(model.messages("itemMove")).toHaveLength(0);
    key(first!, "ArrowRight");
    key(first!, "ArrowRight", true);
    await frame();
    const report = model.messages("itemMove")[0]!;
    const moved = report.item_positions as Record<string, [number, number]>;
    expect(Object.keys(moved)).toHaveLength(2);
    expect(moved['[0,"A"]']).toEqual([20, 30]);
    await frame();
    expect(geometry(first!)).toBe(geometry(second!));
    model.receive({
      type: "itemMove",
      revision: 2,
      item_positions: moved,
      origin: report.origin as string,
    });
    expect(model.messages("itemMove")).toHaveLength(1);
    // Let go, the nodes ease back where the layout puts them, in both views.
    model.receive({ type: "itemMove", revision: 3, item_positions: {} });
    await new Promise((resolve) => setTimeout(resolve, 500));
    await frame();
    expect(geometry(first!)).toBe(geometry(automatic!));
    expect(geometry(second!)).toBe(geometry(automatic!));
    expect(model.messages("itemMove")).toHaveLength(1);
    model.set("_chart", items("graph", { revision: 4, item_positions: moved }));
    await vi.dynamicImportSettled();
    key(first!, "0");
    await frame();
    await new Promise((resolve) => setTimeout(resolve, 120));
    expect(model.messages("itemMove").at(-1)!.item_positions).toEqual({});
  });

  it("drops queued moves when a chart of new data is sent", async () => {
    const model = new MockModel({ _chart: items("graph"), _listening: [] });
    const [host] = mount(model);
    await vi.dynamicImportSettled();
    key(host!, "ArrowRight");
    key(host!, "ArrowRight", true);
    await frame();
    expect(model.messages("itemMove")).toHaveLength(1);
    // A move queued for the next frame, then a chart of other data.
    key(host!, "ArrowRight", true);
    const { spec, buffers } = itemChart("graph", "Again");
    model.receive({ type: "chart", revision: 1, spec, rows: {} }, buffers);
    await frame();
    await new Promise((resolve) => setTimeout(resolve, 120));
    expect(model.messages("itemMove")).toHaveLength(1);
    expect(figure(host!).getAttribute("aria-label")).toBe("Again");
  });

  it("cancels pending moves when Python resets positions, not when data keeps their nodes", async () => {
    const model = new MockModel({ _chart: items("graph"), _listening: [] });
    const [host] = mount(model);
    await vi.dynamicImportSettled();
    key(host!, "ArrowRight");
    key(host!, "ArrowRight", true);
    await frame();
    key(host!, "ArrowRight", true);
    await frame();
    expect(model.messages("itemMove")).toHaveLength(1);
    model.receive({ type: "itemMove", revision: 1, item_positions: {} });
    await new Promise((resolve) => setTimeout(resolve, 120));
    expect(model.messages("itemMove")).toHaveLength(1);
    key(host!, "ArrowRight", true);
    await frame();
    key(host!, "ArrowRight", true);
    await frame();
    expect(model.messages("itemMove")).toHaveLength(2);
    model.receive(
      {
        type: "replace",
        revision: 2,
        table: "data",
        columns: {
          region: { type: "category", codes: 0, dictionary: ["East", "West"] },
          city: { type: "category", codes: 1, dictionary: ["A", "B", "C"] },
          value: number(2),
        },
      },
      itemChart("graph").buffers,
    );
    await frame();
    await new Promise((resolve) => setTimeout(resolve, 120));
    // The data keeps the node: the move held back is sent, at its revision.
    expect(model.messages("itemMove")).toHaveLength(3);
    expect(model.messages("itemMove").at(-1)).toMatchObject({ revision: 2 });
  });

  it("reports a move not reported yet that data arriving keeps, at the data's revision", async () => {
    const model = new MockModel({ _chart: items("graph"), _listening: [] });
    const [first, second] = mount(model, 2);
    await vi.dynamicImportSettled();
    await frame();
    const geometry = (host: ParentNode) =>
      host.querySelector('[data-kind="point"]')!.getAttribute("d");
    key(first!, "ArrowRight");
    key(first!, "ArrowRight", true);
    // The same rows again, before the move is reported.
    model.receive(
      {
        type: "replace",
        revision: 1,
        table: "data",
        columns: {
          region: { type: "category", codes: 0, dictionary: ["East", "West"] },
          city: { type: "category", codes: 1, dictionary: ["A", "B", "C"] },
          value: number(2),
        },
      },
      itemChart("graph").buffers,
    );
    await frame();
    await new Promise((resolve) => setTimeout(resolve, 120));
    const reports = model.messages("itemMove");
    expect(reports).toHaveLength(1);
    expect(reports[0]).toMatchObject({ revision: 1 });
    expect(Object.keys(reports[0]!.item_positions as object)).toHaveLength(1);
    await frame();
    expect(geometry(second!)).toBe(geometry(first!));
  });

  it("sends a move the throttle held back when data arrives, at the data's revision", async () => {
    const model = new MockModel({ _chart: items("graph"), _listening: [] });
    const [first] = mount(model, 2);
    await vi.dynamicImportSettled();
    await frame();
    key(first!, "ArrowRight");
    key(first!, "ArrowRight", true);
    await frame();
    // The second move waits out the throttle when the data comes.
    key(first!, "ArrowRight", true);
    await frame();
    expect(model.messages("itemMove")).toHaveLength(1);
    model.receive(
      {
        type: "replace",
        revision: 1,
        table: "data",
        columns: {
          region: { type: "category", codes: 0, dictionary: ["East", "West"] },
          city: { type: "category", codes: 1, dictionary: ["A", "B", "C"] },
          value: number(2),
        },
      },
      itemChart("graph").buffers,
    );
    await new Promise((resolve) => setTimeout(resolve, 120));
    const [sent, held] = model.messages("itemMove");
    expect(held).toMatchObject({ revision: 1 });
    expect(held!.item_positions).not.toEqual(sent!.item_positions);
  });

  it("follows a network over a derived table through rows appended that take its nodes", async () => {
    const fixture = itemChart("graph");
    // Links summed by pair: a negative row appended takes West and C's link, and them.
    const spec = {
      ...fixture.spec,
      data: {
        ...fixture.spec.data,
        totals: {
          source: "data",
          transform: [
            { aggregate: [{ op: "sum", field: "value", as: "total" }], by: ["region", "city"] },
          ],
        },
      },
      marks: [{ ...fixture.spec.marks[0]!, data: "totals", value: "total" }],
    } as Snapshot["spec"];
    const model = new MockModel({
      _chart: {
        ...snapshot(),
        spec,
        buffers: fixture.buffers,
        item_positions: { '[0,"West"]': [1, 2], '[0,"A"]': [3, 4] },
      } as Snapshot,
      _listening: [],
    });
    mount(model);
    await vi.dynamicImportSettled();
    await frame();
    const sent = model.messages("itemMove").length;
    model.receive(
      {
        type: "append",
        revision: 1,
        table: "data",
        columns: {
          region: { type: "category", codes: 0, dictionary: ["East", "West"] },
          city: { type: "category", codes: 1, dictionary: ["A", "B", "C"] },
          value: number(2),
        },
      },
      [new Int32Array([1]), new Int32Array([2]), new Float64Array([-10])],
    );
    await new Promise((resolve) => setTimeout(resolve, 120));
    expect(model.messages("itemMove").slice(sent).at(-1)).toMatchObject({
      item_positions: { '[0,"A"]': [3, 4] },
      revision: 1,
    });
  });

  it("lets go of the moves of nodes data takes while no output shows the chart", async () => {
    const fixture = itemChart("graph");
    const model = new MockModel({
      _chart: {
        ...snapshot(),
        ...fixture,
        item_positions: { '[0,"West"]': [1, 2], '[0,"A"]': [3, 4] },
      },
      _listening: [],
    });
    const widget = widgetModule();
    cleanups.push(widget.initialize({ model }));
    const output = () => {
      const host = document.createElement("div");
      host.style.width = "400px";
      document.body.append(host);
      hosts.push(host);
      return widget.render({ model, el: host });
    };
    const unmount = output();
    await vi.dynamicImportSettled();
    await frame();
    unmount();
    const columns = {
      region: { type: "category", codes: 0, dictionary: ["East", "West"] },
      city: { type: "category", codes: 1, dictionary: ["A", "B", "C"] },
      value: number(2),
    } as const;
    const buffers = (region: number[], city: number[]) => [
      new Int32Array(region),
      new Int32Array(city),
      new Float64Array(region.map(() => 1)),
    ];
    // West goes, then comes back, unmoved, while no output is open.
    model.receive(
      { type: "replace", revision: 1, table: "data", columns },
      buffers([0, 0], [0, 1]),
    );
    model.receive({ type: "append", revision: 2, table: "data", columns }, buffers([1], [2]));
    cleanups.push(output());
    await frame();
    await new Promise((resolve) => setTimeout(resolve, 120));
    expect(model.messages("itemMove").at(-1)!.item_positions).toEqual({ '[0,"A"]': [3, 4] });
  });

  it("keeps a move whose output closed before reporting it when data keeps its node", async () => {
    const fixture = itemChart("graph");
    const model = new MockModel({
      _chart: { ...snapshot(), ...fixture, item_positions: { '[0,"West"]': [1, 2] } },
      _listening: [],
    });
    const widget = widgetModule();
    cleanups.push(widget.initialize({ model }));
    const output = () => {
      const host = document.createElement("div");
      host.style.width = "400px";
      document.body.append(host);
      hosts.push(host);
      return [host, widget.render({ model, el: host })] as const;
    };
    const [host, unmount] = output();
    await vi.dynamicImportSettled();
    await frame();
    key(host, "ArrowRight");
    key(host, "ArrowRight", true);
    // Closed before the move's frame, then the same rows again.
    unmount();
    model.receive(
      {
        type: "replace",
        revision: 1,
        table: "data",
        columns: {
          region: { type: "category", codes: 0, dictionary: ["East", "West"] },
          city: { type: "category", codes: 1, dictionary: ["A", "B", "C"] },
          value: number(2),
        },
      },
      itemChart("graph").buffers,
    );
    cleanups.push(output()[1]);
    await frame();
    await new Promise((resolve) => setTimeout(resolve, 120));
    const moved = model.messages("itemMove").at(-1)!.item_positions as Record<string, unknown>;
    expect(Object.keys(moved)).toHaveLength(2);
    expect(moved['[0,"West"]']).toEqual([1, 2]);
  });

  it("says which moves of a network over a derived table its data took", async () => {
    const fixture = itemChart("graph");
    // The network reads every row of a derived table, of its links.
    const spec = {
      ...fixture.spec,
      data: { ...fixture.spec.data, kept: { source: "data", transform: [{ filter: true }] } },
      marks: [{ ...fixture.spec.marks[0]!, data: "kept" }],
    } as Snapshot["spec"];
    const model = new MockModel({
      _chart: {
        ...snapshot(),
        spec,
        buffers: fixture.buffers,
        item_positions: { '[0,"East"]': [1, 2], '[0,"C"]': [3, 4] },
      } as Snapshot,
      _listening: [],
    });
    mount(model);
    await vi.dynamicImportSettled();
    await frame();
    const sent = model.messages("itemMove").length;
    // Rows without C: its move goes, and Python hears so, at this revision.
    model.receive(
      {
        type: "replace",
        revision: 1,
        table: "data",
        columns: {
          region: { type: "category", codes: 0, dictionary: ["East", "West"] },
          city: { type: "category", codes: 1, dictionary: ["A", "B"] },
          value: number(2),
        },
      },
      [new Int32Array([0, 1]), new Int32Array([0, 1]), new Float64Array([5, 2])],
    );
    await new Promise((resolve) => setTimeout(resolve, 120));
    const reports = model.messages("itemMove").slice(sent);
    expect(reports.at(-1)).toMatchObject({
      item_positions: { '[0,"East"]': [1, 2] },
      revision: 1,
    });
  });

  it("reconciles positions whose nodes are absent from a restored snapshot", () => {
    const model = new MockModel({
      _chart: items("graph", { item_positions: { missing: [1, 2] } }),
      _listening: [],
    });
    mount(model);
    expect(model.messages("itemMove")[0]!.item_positions).toEqual({});
  });

  it("retains only successfully applied positions after an invalid key", async () => {
    const model = new MockModel({ _chart: items("graph"), _listening: [] });
    const [host] = mount(model);
    model.receive({
      type: "itemMove",
      revision: 1,
      item_positions: { '[0,"East"]': [1, 2], unknown: [3, 4] },
    });
    expect(host!.querySelector('[role="alert"]')!.textContent).toContain("widget.item_positions");
    expect(model.messages("itemMove").at(-1)!.item_positions).toEqual({ '[0,"East"]': [1, 2] });
    await frame();
  });

  /** The item chart's network with a nodes table: East, A, and B North, West and C South. */
  const groupedNetwork = (): Snapshot => {
    const fixture = itemChart("graph");
    return {
      ...snapshot(),
      ...fixture,
      spec: {
        ...fixture.spec,
        data: {
          ...fixture.spec.data,
          nodes: {
            columns: {
              name: { type: "category", codes: 3, dictionary: ["East", "West", "A", "B", "C"] },
              group: { type: "category", codes: 4, dictionary: ["North", "South"] },
            },
          },
        },
        marks: [
          {
            type: "graph",
            data: "data",
            source: "region",
            target: "city",
            nodes: "nodes",
            node: "name",
            color: "group",
          },
        ],
      },
      buffers: [
        ...fixture.buffers,
        new Int32Array([0, 1, 2, 3, 4]),
        new Int32Array([0, 1, 0, 0, 1]),
      ],
    };
  };

  it("hides in every output what one's legend hid, and applies Python's moves of hidden nodes", async () => {
    const model = new MockModel({ _chart: groupedNetwork(), _listening: [] });
    const [first, second] = mount(model, 2);
    await vi.dynamicImportSettled();
    const toggle = (host: HTMLElement, label: string) =>
      host.querySelector<HTMLButtonElement>(`[aria-label="Legend"] button[title="${label}"]`)!;
    toggle(second!, "Hide North").click();
    await frame();
    // One widget, one legend: every output hides North, and Python hears so once.
    expect(toggle(first!, "Show North")).not.toBeNull();
    await vi.waitFor(() => expect(model.messages("visibility")).toHaveLength(1));
    expect(
      (model.messages("visibility")[0]!.visibility as { hidden: string[] }).hidden,
    ).toHaveLength(1);
    // Python moves a hidden node; shown again, it is where Python put it in both.
    model.receive({ type: "itemMove", revision: 1, item_positions: { '[0,"East"]': [10, 20] } });
    toggle(first!, "Show North").click();
    await frame();
    const geometry = (host: ParentNode) =>
      host.querySelector('[data-kind="point"]')!.getAttribute("d");
    expect(geometry(first!)).toBe(geometry(second!));
    expect(second!.querySelector('[role="alert"]')).toBeNull();
    expect(model.messages("itemMove")).toHaveLength(0);
  });

  it("restores what the legends hid from Python's snapshot, and hides Python's keys", async () => {
    const listener = vi.spyOn(MountedChart.prototype, "on");
    const base = snapshot();
    const [marked] = base.spec.marks;
    const spec = { ...base.spec, marks: [{ ...marked!, color: "host", id: "lines" }] };
    // Series are hidden by what they stand for.
    const key = JSON.stringify({ field: "host", value: "a" });
    const hidden = { hidden: [key] };
    const model = new MockModel({
      _chart: { ...base, spec, visibility: { state: hidden, carried: false } },
      _listening: [],
    });
    mount(model);
    const chart = listener.mock.instances[0] as MountedChart;
    expect(chart.getHiddenKeys()).toEqual([key]);
    model.receive({ type: "visibility", revision: 1, visibility: { hidden: [] } });
    expect(chart.getHiddenKeys()).toEqual([]);
    // Keys of a subplot the chart lacks are refused, and Python hears why.
    model.receive({
      type: "visibility",
      revision: 2,
      visibility: { hidden: [], panels: { nowhere: { hidden: [key], shown: [] } } },
    });
    expect(model.messages("error")).toMatchObject([{ error: { path: "panels" } }]);
  });

  it("lets go of a move a display hides once the data loses its node, as one that drew it says", async () => {
    const model = new MockModel({ _chart: groupedNetwork(), _listening: [] });
    const [first] = mount(model, 2);
    await vi.dynamicImportSettled();
    first!
      .querySelector<HTMLButtonElement>('[aria-label="Legend"] button[title="Hide North"]')!
      .click();
    await frame();
    model.receive({
      type: "itemMove",
      revision: 1,
      item_positions: { '[0,"East"]': [10, 20], '[0,"A"]': [1, 2] },
    });
    // East goes from the links, then from the nodes.
    model.receive(
      {
        type: "replace",
        revision: 2,
        table: "data",
        columns: {
          region: { type: "category", codes: 0, dictionary: ["East", "West"] },
          city: { type: "category", codes: 1, dictionary: ["A", "B", "C"] },
          value: number(2),
        },
      },
      [new Int32Array([1, 1]), new Int32Array([0, 1]), new Float64Array([5, 2])],
    );
    model.receive(
      {
        type: "replace",
        revision: 3,
        table: "nodes",
        columns: {
          name: { type: "category", codes: 0, dictionary: ["East", "West", "A", "B", "C"] },
          group: { type: "category", codes: 1, dictionary: ["North", "South"] },
        },
      },
      [new Int32Array([1, 2, 3, 4]), new Int32Array([1, 0, 0, 1])],
    );
    await new Promise((resolve) => setTimeout(resolve, 120));
    expect(model.messages("itemMove").at(-1)).toMatchObject({
      item_positions: { '[0,"A"]': [1, 2] },
      revision: 3,
    });
  });

  it("coalesces a many-node reset and applies only changed positions to peers", async () => {
    const count = 50;
    const names = Array.from({ length: count }, (_, i) => `n${i}`);
    const fixture = itemChart("graph");
    const chart: Snapshot = {
      ...snapshot(),
      ...fixture,
      spec: {
        ...fixture.spec,
        data: {
          data: {
            columns: {
              region: { type: "category", codes: 0, dictionary: names },
              city: { type: "category", codes: 1, dictionary: names },
            },
          },
        },
      },
      buffers: [
        Int32Array.from(names, (_, i) => i),
        Int32Array.from(names, (_, i) => (i + 1) % count),
      ],
      item_positions: Object.fromEntries(
        names.map((name, i) => [JSON.stringify([0, name]), [i, i]]),
      ),
    };
    const setter = vi.spyOn(MountedChart.prototype, "setItemPosition");
    onTestFinished(() => setter.mockRestore());
    const model = new MockModel({ _chart: chart, _listening: [] });
    const [first] = mount(model, 2);
    await vi.dynamicImportSettled();
    setter.mockClear();
    key(first!, "0");
    await frame();
    expect(setter.mock.calls.length).toBeLessThanOrEqual(count);
    expect(model.messages("itemMove")).toHaveLength(1);
    expect(model.messages("itemMove")[0]!.item_positions).toEqual({});
  });

  it.each(["map", "graph"] as const)(
    "keeps both %s ranges through Python assignments and redisplay",
    async (kind) => {
      const base = snapshot();
      let map: Snapshot = {
        ...base,
        spec: {
          ...base.spec,
          projection: "equirectangular",
          interaction: { zoom: true },
          data: { data: { columns: { lon: number(0), lat: number(1) } } },
          marks: [{ type: "geopoint", data: "data", longitude: "lon", latitude: "lat" }],
        },
        viewport: views([], {}),
      };
      const plane = (x: [number, number], y: [number, number]) => ({
        axes: { viewRevision: 1, scales: [], views: [], view: { x, y, yRight: null, time: [] } },
        planes: {},
      });
      map.viewport = plane([-0.1, 0.1], [0.02, 0.08]);
      const center = kind === "map" ? 0.05 : 50;
      if (kind === "graph") {
        const fixture = itemChart("graph");
        map = {
          ...base,
          ...fixture,
          spec: { ...fixture.spec, interaction: { zoom: true, drag: true } },
          viewport: plane([-80, 80], [20, 80]),
        };
      }
      const model = new MockModel({ _chart: map, _listening: [] });
      const [host] = mount(model);
      await vi.dynamicImportSettled();
      key(host!, "+");
      await new Promise((resolve) => setTimeout(resolve, 120));
      const view = () => (model.messages("viewport").at(-1) as ViewsReport).views.axes.view!;
      const zoomed = view();
      expect((Number(zoomed.y![0]) + Number(zoomed.y![1])) / 2).toBeCloseTo(center);
      model.set("_chart", { ...map, revision: 1 });
      await vi.dynamicImportSettled();
      await new Promise((resolve) => setTimeout(resolve, 120));
      key(host!, "+");
      await new Promise((resolve) => setTimeout(resolve, 120));
      const restored = view();
      expect(restored.y).toEqual(zoomed.y);
      model.receive({
        type: "setViewport",
        revision: 2,
        request: 1,
        viewport:
          kind === "map" ? { x: [-0.1, 0.1], y: [0.2, 0.4] } : { x: [-80, 80], y: [100, 200] },
      });
      await new Promise((resolve) => setTimeout(resolve, 120));
      key(host!, "+");
      await new Promise((resolve) => setTimeout(resolve, 120));
      const assigned = view();
      expect((Number(assigned.y![0]) + Number(assigned.y![1])) / 2).toBeCloseTo(
        kind === "map" ? 0.3 : 150,
      );
    },
  );
});

it.each([false, true])(
  "reconciles camera defaults with no notebook display (previously displayed: %s)",
  async (displayed) => {
    const listener = vi.spyOn(MountedChart.prototype, "on");
    const spec = threeSpec();
    spec.panels![1]!.camera = { azimuth: 90, elevation: 25 };
    const initial: Snapshot = {
      ...snapshot(),
      spec,
      buffers: [],
      panel_states: {
        camera: {
          a: { azimuth: 40, elevation: 25, zoom: 1, perspective: false },
          b: { azimuth: 70, elevation: 25, zoom: 2, perspective: false },
        },
      },
    };
    const model = new MockModel({ _chart: initial, _listening: [] });
    const widget = widgetModule();
    cleanups.push(widget.initialize({ model }));
    const host = document.createElement("div");
    document.body.append(host);
    hosts.push(host);
    if (displayed) {
      const close = widget.render({ model, el: host });
      await vi.dynamicImportSettled();
      close();
    }
    model.receive({ type: "options", revision: 1, options: { camera: { elevation: 55 } } });
    cleanups.push(widget.render({ model, el: host }));
    await vi.dynamicImportSettled();
    const chart = listener.mock.instances.at(-1)! as MountedChart;
    expect(chart.getCamera({ panel: "a" })).toMatchObject({ azimuth: 20, elevation: 55 });
    expect(chart.getCamera({ panel: "b" })).toMatchObject({ azimuth: 70, elevation: 25, zoom: 2 });
  },
);

it.each([false, true])(
  "reconciles camera defaults on whole-chart replacement (displayed: %s)",
  async (displayed) => {
    const listener = vi.spyOn(MountedChart.prototype, "on");
    const initial: Snapshot = {
      ...snapshot(),
      spec: threeSpec(),
      buffers: [],
      panel_states: {
        camera: {
          a: { azimuth: 40, elevation: 25, zoom: 1, perspective: false },
          b: { azimuth: 70, elevation: 25, zoom: 2, perspective: false },
        },
      },
    };
    const model = new MockModel({ _chart: initial, _listening: [] });
    const widget = widgetModule();
    cleanups.push(widget.initialize({ model }));
    const host = document.createElement("div");
    document.body.append(host);
    hosts.push(host);
    if (displayed) cleanups.push(widget.render({ model, el: host }));
    const spec = threeSpec();
    spec.panels![0]!.camera = { azimuth: 25, elevation: 55 };
    model.receive({ type: "chart", revision: 1, spec, rows: {} });
    if (!displayed) cleanups.push(widget.render({ model, el: host }));
    await vi.dynamicImportSettled();
    const chart = listener.mock.instances.at(-1)! as MountedChart;
    expect(chart.getCamera({ panel: "a" })).toMatchObject({ azimuth: 25, elevation: 55 });
    expect(chart.getCamera({ panel: "b" })).toMatchObject({ azimuth: 70, zoom: 2 });
  },
);

it("recovers camera state from an authoritative snapshot after defaults changed", async () => {
  const listener = vi.spyOn(MountedChart.prototype, "on");
  const initial: Snapshot = { ...snapshot(), spec: threeSpec(), buffers: [] };
  const model = new MockModel({ _chart: initial, _listening: [] });
  mount(model);
  await vi.dynamicImportSettled();
  const spec = threeSpec();
  spec.camera = { elevation: 55 };
  // A missed options update was reconciled by Python before building this snapshot.
  model.set("_chart", {
    ...initial,
    revision: 2,
    spec,
    panel_states: {
      camera: {
        a: { azimuth: 20, elevation: 55, zoom: 1, perspective: false },
        b: { azimuth: 70, elevation: 55, zoom: 2, perspective: false },
      },
    },
  } satisfies Snapshot);
  await vi.dynamicImportSettled();
  const chart = listener.mock.instances.at(-1)! as MountedChart;
  expect(chart.getCamera({ panel: "a" })).toMatchObject({ azimuth: 20, elevation: 55 });
  expect(chart.getCamera({ panel: "b" })).toMatchObject({ azimuth: 70, elevation: 55, zoom: 2 });
});

it("restores and synchronizes cameras per subplot across notebook displays", async () => {
  const listener = vi.spyOn(MountedChart.prototype, "on");
  const initial: Snapshot = {
    ...snapshot(),
    spec: threeSpec(),
    buffers: [],
    panel_states: { camera: { b: { azimuth: 70, elevation: 25, zoom: 1, perspective: false } } },
  };
  const model = new MockModel({ _chart: initial, _listening: ["camera"] });
  mount(model, 2);
  await vi.dynamicImportSettled();
  const charts = [...new Set(listener.mock.instances)] as MountedChart[];
  expect(charts).toHaveLength(2);
  for (const chart of charts) expect(chart.getCamera({ panel: "b" })!.azimuth).toBe(70);
  charts[0]!.setCamera({ azimuth: 40 }, { panel: "a" });
  await frame();
  expect(charts[1]!.getCamera({ panel: "a" })!.azimuth).toBe(40);
  expect(charts[1]!.getCamera({ panel: "b" })!.azimuth).toBe(70);
  await new Promise((resolve) => setTimeout(resolve, 150));
  expect(
    model
      .messages("camera")
      .some(
        (message) =>
          message.panel === "a" && (message.camera as { azimuth: number }).azimuth === 40,
      ),
  ).toBe(true);
  model.receive({ type: "camera", camera: null, panel: "b", revision: 1 });
  for (const chart of charts) expect(chart.getCamera({ panel: "b" })!.azimuth).toBe(90);
  model.receive({ type: "options", options: { camera: { elevation: 55 } }, revision: 2 });
  for (const chart of charts) {
    expect(chart.getCamera({ panel: "a" })).toMatchObject({ azimuth: 20, elevation: 55 });
    expect(chart.getCamera({ panel: "b" })).toMatchObject({ azimuth: 90, elevation: 55 });
  }
  await new Promise((resolve) => setTimeout(resolve, 150));
  expect(model.messages("camera").filter((message) => message.revision === 2)).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        panel: "a",
        camera: expect.objectContaining({ azimuth: 20, elevation: 55 }),
      }),
      expect.objectContaining({
        panel: "b",
        camera: expect.objectContaining({ azimuth: 90, elevation: 55 }),
      }),
    ]),
  );
});

describe("widget pins and rule drags", () => {
  /** The charts the widget draws, as their listeners register. */
  function chartsOf(listener: { mock: { instances: unknown[] } }) {
    return [...new Set(listener.mock.instances)] as MountedChart[];
  }

  it("pins as Python says in every display, and reports a pin made in one", async () => {
    const listener = vi.spyOn(MountedChart.prototype, "on");
    const initial = snapshot({ tooltip: { pin: "click" } });
    const model = new MockModel({ _chart: initial, _listening: [] });
    mount(model, 2);
    await vi.dynamicImportSettled();
    await frame();
    const [first, second] = chartsOf(listener);
    model.receive({ type: "pin", pinned: { value: 1, axis: "x" }, revision: 1 });
    await frame();
    await frame();
    for (const chart of [first!, second!])
      expect(chart.pinned).toMatchObject({ value: 1, axis: "x" });
    // Shown from Python: nothing goes back.
    expect(model.messages("pin")).toHaveLength(0);
    first!.pin({ value: 2, axis: "x" });
    await frame();
    await expect.poll(() => model.messages("pin").length).toBe(1);
    expect(model.messages("pin")[0]).toMatchObject({
      pinned: { value: 2, axis: "x", time: false },
    });
    expect(second!.pinned).toMatchObject({ value: 2, axis: "x" });
    // A display drawn later pins where the snapshot says.
    model.set("_chart", { ...initial, revision: 2, pinned: { value: 0, axis: "x" } });
    await frame();
    await frame();
    await expect.poll(() => chartsOf(listener).at(-1)!.pinned).toMatchObject({ value: 0 });
  });

  it("tells Python of a pin it asked for at a value no display reads", async () => {
    const listener = vi.spyOn(MountedChart.prototype, "on");
    const model = new MockModel({
      _chart: snapshot({ tooltip: { pin: "click" }, inspection: { mode: "nearest-x", within: 0 } }),
      _listening: [],
    });
    mount(model);
    await vi.dynamicImportSettled();
    await frame();
    const [chart] = chartsOf(listener);
    model.receive({ type: "pin", pinned: { value: 1.5, axis: "x" }, revision: 1 });
    await frame();
    await frame();
    expect(chart!.pinned).toBeNull();
    await expect.poll(() => model.messages("pin").at(-1)).toMatchObject({ pinned: null });
  });

  it("sends rule drags to Python as moves, not node positions, and draws rules where it moves them", async () => {
    const listener = vi.spyOn(MountedChart.prototype, "on");
    const initial = snapshot();
    const spec = {
      ...initial.spec,
      marks: [...initial.spec.marks, { type: "rule" as const, y: 2, id: "limit", drag: true }],
    };
    const model = new MockModel({ _chart: { ...initial, spec }, _listening: ["move"] });
    const [host] = mount(model);
    await vi.dynamicImportSettled();
    await frame();
    const chart = chartsOf(listener)[0]!;
    const rect = chart.root.getBoundingClientRect();
    const at = (type: string, y: number) =>
      chart.root.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          cancelable: true,
          pointerId: MOUSE,
          buttons: type === "pointermove" ? 1 : 0,
          clientX: rect.left + chart.toPixel(1, { axis: "x" })!,
          clientY: rect.top + chart.toPixel(y, { axis: "y" })!,
        }),
      );
    at("pointerdown", 2);
    at("pointermove", 2.5);
    chart.render();
    at("pointerup", 2.5);
    const moves = model.messages("move") as { event: { phase: string; markId: string } }[];
    expect(moves.at(-1)!.event).toMatchObject({
      phase: "commit",
      markId: "limit",
      key: '["limit",0]',
    });
    expect(moves.every(({ event }) => event.phase !== "cancel")).toBe(true);
    expect(model.messages("itemMove")).toHaveLength(0);
    // Not set: the rule goes back; Python moves it, and it stays.
    model.receive({ type: "rule", mark: 1, axis: "y", value: 2.5, revision: 1 });
    chart.render();
    const rule = () =>
      host!
        .querySelector<SVGLineElement>("svg line[stroke-dasharray], svg line")
        ?.getAttribute("y1");
    expect(Number(rule())).toBeCloseTo(chart.toPixel(2.5, { axis: "y" })!, 0);
  });
});
