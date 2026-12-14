import {
  type ChartError,
  type ChartEvents,
  type ChartSelection,
  custom,
  type DrawContext,
  facet,
  fromMatrix,
  geometry,
  geopoint,
  type Chart as HercegChart,
  line,
  panels,
  RowSet,
  rangeNavigator,
  rowSelection,
  selectionStore,
  selectRows,
  table,
  time,
  timeBreaks,
  type ViewportState,
} from "herceg";
import { type Component, flushSync, mount, unmount } from "svelte";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { EXPORT_SCENE, type ExportsScene } from "../../herceg/src/render/export-scene.ts";
import { clickItem, missingEnds } from "../../herceg/test/browser/helpers.ts";
import { contractTest } from "../../herceg/test/helpers/contracts.ts";
import { Chart } from "../src/index.ts";
import Annotations from "./Annotations.svelte";
import Bands from "./Bands.svelte";
import Bound from "./Bound.svelte";
import Channels from "./Channels.svelte";
import Dendrograms from "./Dendrograms.svelte";
import Displays from "./Displays.svelte";
import Encodings from "./Encodings.svelte";
import Faulty from "./Faulty.svelte";
import Fields from "./Fields.svelte";
import Flows from "./Flows.svelte";
import Formats from "./Formats.svelte";
import Gauges from "./Gauges.svelte";
import Hosted from "./Hosted.svelte";
import Lines from "./Lines.svelte";
import Lollipops from "./Lollipops.svelte";
import Maps from "./Maps.svelte";
import MarkTips from "./MarkTips.svelte";
import Measures from "./Measures.svelte";
import Nodes from "./Nodes.svelte";
import Parent from "./Parent.svelte";
import Pies from "./Pies.svelte";
import Pins from "./Pins.svelte";
import Prices from "./Prices.svelte";
import Radars from "./Radars.svelte";
import RowTips from "./RowTips.svelte";
import Segments from "./Segments.svelte";
import Shared from "./Shared.svelte";
import Solids from "./Solids.svelte";
import Stacks from "./Stacks.svelte";
import Stray from "./Stray.svelte";
import Thrown from "./Thrown.svelte";
import Tips from "./Tips.svelte";

// Read the chart's applied configuration through the export seam, without
// depending on Browser Mode intercepting the herceg module to record options.
const optionsOf = (chart: HercegChart) =>
  (chart as HercegChart & ExportsScene)[EXPORT_SCENE]((_, model) => model.config);

let host: HTMLDivElement;
let mounted: Record<string, unknown> | undefined;

beforeEach(() => {
  host = document.createElement("div");
  host.style.width = "600px";
  document.body.append(host);
});

afterEach(() => {
  if (mounted) unmount(mounted);
  mounted = undefined;
  flushSync();
  host.remove();
});

const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
/** A brush's x range as text; empty for other selections. */
const brushed = (selection: ChartSelection | null) =>
  selection?.kind === "brush" ? (selection.x?.join("-") ?? "") : "";
const metrics = table({ t: [0, 1, 2, 3], a: [1, 2, 3, 4], b: [4, 3, 2, 1] });
const paths = () => host.querySelectorAll("svg path:is([clip-path], [clip-path] *)");

/** Mounts a component and runs its effects; changing `props` later updates it. */
function render<P extends Record<string, unknown>>(component: Component<P>, props: P): void {
  mounted = mount(component, { target: host, props });
  flushSync();
}

type LinesProps = Parameters<typeof Lines>[1];

/** Props for <Lines>, as state the tests change; `chart` is bound. */
function lines(initial: Partial<LinesProps> = {}): LinesProps & { chart: HercegChart } {
  const props = $state({ data: metrics, chart: null, ...initial });
  render(Lines, props);
  return props as LinesProps & { chart: HercegChart };
}

/** Counts `chart.update` calls and records the marks each passed. */
function spyUpdates(chart: HercegChart): (readonly unknown[])[] {
  const seen: (readonly unknown[])[] = [];
  const update = chart.update.bind(chart);
  chart.update = (options) => {
    seen.push(options.marks ?? []);
    return update(options);
  };
  return seen;
}

const order = (chart: HercegChart) =>
  optionsOf(chart).marks.map((mark) => {
    const spec = mark.spec as { type: string; y?: unknown };
    return spec.type === "line" ? `line:${spec.y}` : spec.type;
  });

describe("<Chart>", () => {
  for (const stack of ["fill", "center", "wiggle"] as const) {
    it(`passes ${stack} and inside-out area options through Svelte`, () => {
      const props = $state({ data: metrics, stack, chart: null as HercegChart | null });
      render(Stacks, props);
      expect(props.chart!.toSVG()).toContain('fill-opacity="0.85"');
      expect(optionsOf(props.chart!).marks[0]!.spec).toMatchObject({
        stack: { offset: stack, order: "inside-out" },
      });
      const before = props.chart!.toSVG();
      props.chart!.setVisibility(props.chart!.getLegend()[0]!.key, false);
      props.chart!.render();
      expect(props.chart!.toSVG()).not.toBe(before);
    });
  }
  it("shows the pointer over clickable items while onclick listens, as handlers and options change", async () => {
    const props = lines({ options: { interaction: { clickable: true } } });
    const chart = () => props.chart;
    /** The cursor over the line's observation at t = 2, the pointer resting there. */
    const cursor = async () => {
      flushSync();
      const rect = chart().root.getBoundingClientRect();
      chart().root.dispatchEvent(
        new PointerEvent("pointermove", {
          bubbles: true,
          clientX: rect.left + chart().toPixel(2, { axis: "x" })!,
          clientY: rect.top + chart().toPixel(3, { axis: "y" })!,
        }),
      );
      for (let loading = chart().loading; loading; loading = chart().loading) await loading;
      await frame();
      await frame();
      return chart().root.style.cursor;
    };
    expect(await cursor()).toBe("");
    props.options = { interaction: { clickable: true }, onclick: () => {} };
    expect(await cursor()).toBe("pointer");
    // Another handler: still listened to.
    props.options = { interaction: { clickable: true }, onclick: () => {} };
    expect(await cursor()).toBe("pointer");
    props.options = { interaction: { clickable: true } };
    expect(await cursor()).toBe("");
    props.options = { interaction: { clickable: () => false }, onclick: () => {} };
    expect(await cursor()).toBe("");
    props.options = { interaction: { clickable: true }, onclick: () => {} };
    expect(await cursor()).toBe("pointer");
  });

  it("draws what onhover changes in the chart's data in the frame of the move", async () => {
    const data = table({ t: [0, 1, 2, 3], a: [1, 3, 2, 4], b: [4, 3, 2, 1] });
    let changed: number | undefined;
    const props = lines({
      data,
      options: {
        onhover: () => {
          if (changed !== undefined) return;
          data.setColumn("a", Float64Array.of(2, 4, 3, 5));
          changed = props.chart.revision;
        },
      },
    });
    const { chart } = props;
    for (let loading = chart.loading; loading; loading = chart.loading) await loading;
    const rect = chart.root.getBoundingClientRect();
    const { plot } = chart.getPanels()[0]!;
    chart.root.dispatchEvent(
      new PointerEvent("pointermove", {
        bubbles: true,
        clientX: rect.left + plot.x + plot.width / 2,
        clientY: rect.top + plot.y + plot.height / 2,
      }),
    );
    await frame();
    expect(changed).toBeDefined();
    expect(chart.drawnRevision).toBe(changed);
  });

  it("passes encodings, markers, conditions, and label objects through Svelte", async () => {
    const props = $state({ chart: null as HercegChart | null });
    render(Encodings, props);
    await props.chart!.loading;
    const svg = props.chart!.toSVG();
    expect(svg).toContain('stroke="#00ab41"');
    expect(svg).toContain(">Goal<");
  });

  it("passes channels to custom marks and regions, read through the chart's scales", async () => {
    let widths: (number | undefined)[] = [];
    const props = $state({
      chart: null as HercegChart | null,
      widths: (read: (number | undefined)[]) => {
        widths = read;
      },
    });
    render(Channels, props);
    // Channels are read by code the chart loads first.
    await props.chart!.loading;
    expect(widths).toEqual([1, 5]);
    const fills = [...host.querySelectorAll('[data-kind="rect"]')].map((shape) =>
      shape.getAttribute("fill"),
    );
    expect(fills).toEqual(["#ff0000", "#0000ff"]);
  });

  it("draws dendrogram components and updates reactive leaf labels", async () => {
    const props = $state({ leaves: ["a", "b"] });
    render(Dendrograms, props);
    expect(host.querySelectorAll('path[stroke="#ff0000"]')).toHaveLength(1);
    expect(host.textContent).toContain("Clustering: 2 leaves, 1 merge. Merge heights 2 to 2.");
    props.leaves[0] = "renamed";
    flushSync();
    await frame();
    expect(host.textContent).toContain("renamed");
    expect(host.querySelectorAll('path[stroke="#ff0000"]')).toHaveLength(1);
  });

  it("draws segment components as one outline per row, read as ranges", async () => {
    const props = $state({ end: 40 });
    render(Segments, props);
    expect(host.querySelectorAll('[data-kind="shapes"] path[fill="#ff0000"]')).toHaveLength(2);
    expect(host.textContent).toContain("start – end: 2 segments in 2 categories, x from 10 to 80");
    // The table written in place: the chart draws it again, its text alternative after.
    props.end = 90;
    flushSync();
    await expect.poll(() => host.textContent, { timeout: 5000 }).toContain("x from 10 to 90");
  });

  it("orders a category axis' bands by its domain, and by a new one", () => {
    const props = $state({
      data: table({ region: ["North", "South", "East"], v: [1, 2, 3] }),
      order: ["East", "Central"],
      chart: null as HercegChart | null,
    });
    render(Bands, props);
    const categories = () => props.chart!.getPanels()[0]!.x!.categories;
    expect(categories()).toEqual(["East", "Central", "North", "South"]);
    props.order = ["South", "North", "East"];
    flushSync();
    props.chart!.render();
    expect(categories()).toEqual(["South", "North", "East"]);
  });

  it("stands bar marks on number positions side by side where they ask", () => {
    const props = $state({
      data: table({ t: [0, 1, 2], a: [1, 2, 3], b: [3, 2, 1] }),
      chart: null as HercegChart | null,
    });
    render(Shared, props);
    expect(optionsOf(props.chart!).marks.map((m) => m.spec)).toMatchObject([
      { dodge: true },
      { dodge: { group: "b" } },
    ]);
    const svg = props.chart!.toSVG();
    const left = (fill: string) =>
      Number(svg.match(new RegExp(`<path d="M([\\d.]+) [^"]*"[^>]*fill="${fill}"`))?.[1]);
    expect(left("#ec6a2c")).toBeGreaterThan(left("#3266d6"));
  });

  it("draws OHLC bars, and keeps equal breaks without updating", () => {
    const day = 86_400_000;
    const data = table({
      t: time([0, 1, 4].map((d) => Date.UTC(2025, 9, 9) + d * day)),
      o: [10, 12, 9],
      h: [13, 12.5, 9.5],
      l: [9, 8, 8.5],
      c: [12, 9, 9],
    });
    const props = $state({
      data,
      breaks: timeBreaks([{ weekdays: ["sat", "sun"] }]),
      chart: null as HercegChart | null,
    });
    render(Prices, props);
    const chart = props.chart!;
    expect(host.querySelector("svg rect:is([clip-path], [clip-path] *)")).toBeNull();
    const [thu, fri, mon] = [0, 1, 4].map(
      (d) => chart.toPixel(Date.UTC(2025, 9, 9) + d * day, { axis: "x" })!,
    );
    expect(mon! - fri!).toBeCloseTo(fri! - thu!, 6);
    const updates = spyUpdates(chart);
    // New breaks with the same rules are the same option; other rules are not.
    props.breaks = timeBreaks([{ weekdays: ["sat", "sun"] }]);
    flushSync();
    expect(updates).toHaveLength(0);
    props.breaks = timeBreaks([{ weekdays: ["sun"] }]);
    flushSync();
    expect(updates).toHaveLength(1);
  });

  it("draws a navigator, keeps an equal one without updating, and removes it", async () => {
    const props = lines({ options: { navigator: rangeNavigator() } });
    await props.chart.loading;
    expect(host.querySelectorAll('[aria-label="Range navigator"] [role="slider"]')).toHaveLength(3);
    const updates = spyUpdates(props.chart);
    props.options = { navigator: rangeNavigator() };
    flushSync();
    expect(updates).toHaveLength(0);
    props.options = {};
    flushSync();
    expect(updates).toHaveLength(1);
    expect(host.querySelector('[aria-label="Range navigator"]')).toBeNull();
  });

  it("renders marks from its children, one path per series", () => {
    lines({ fields: ["a", "b"], limit: 2, options: { title: "Load" } });
    expect(paths()).toHaveLength(2);
    expect(host.querySelector('[role="figure"]')!.getAttribute("aria-label")).toBe("Load");
    expect(host.textContent).toContain("limit");
  });

  it("renders a pie from its component, a path of arcs per slice", () => {
    render(Pies, { data: table({ k: ["a", "b", "c"], v: [3, 2, 1] }) });
    const slices = [...paths()].filter((path) => /A/.test(path.getAttribute("d") ?? ""));
    expect(slices).toHaveLength(3);
  });

  it("draws a map's regions and points from their components, with its projection", () => {
    const square = (x: number) => [x, 0, x + 10, 0, x + 10, 10, x, 10];
    const regions = table({
      name: ["Ada", "Bel"],
      gdp: [1, 2],
      shape: geometry({
        coordinates: Float64Array.from([...square(0), ...square(10)]),
        ringOffsets: Int32Array.from([0, 4, 8]),
        polygonOffsets: Int32Array.from([0, 1, 2]),
        geometryOffsets: Int32Array.from([0, 1, 2]),
      }),
    });
    render(Maps, { regions, places: table({ lon: [5], lat: [5] }) });
    const filled = [...paths()].filter((path) => path.getAttribute("fill-rule") === "evenodd");
    expect(filled).toHaveLength(2);
    // The point, ringed in the background color.
    expect(host.querySelectorAll('svg g[clip-path] g[stroke-width="1"] circle')).toHaveLength(1);
  });

  for (const errorMode of ["inline", "throw"] as const)
    it(`keeps the point when the credit cannot fit in ${errorMode} mode`, async () => {
      const places = table({ lon: [2], lat: [49] });
      const basemap = {
        tiles: "/tiles/{z}/{x}/{y}.png",
        attribution: { text: "Local map credit" },
      };
      const errors: ChartError[] = [];
      const hear = (error: ChartError) => errors.push(error);
      render(Chart, {
        width: 120,
        height: 30,
        renderer: "svg" as const,
        errorMode,
        basemap,
        onerror: hear,
        marks: [geopoint(places, { longitude: "lon", latitude: "lat" })],
      });
      await expect.poll(() => errors.length).toBe(1);
      await frame();
      expect(errors[0]).toMatchObject({
        code: "layout-failed",
        path: "basemap.attribution",
        fatal: false,
      });
      expect(host.querySelectorAll("circle")).toHaveLength(1);
      expect(host.querySelector('[role="alert"]')).toBeNull();
    });

  contractTest(
    "basemap.svelte",
    async () => {
      const errors: string[] = [];
      const onerror = (error: ChartError) => errors.push(error.path!);
      // Nothing answers on port 1, so the base's place says so.
      const basemap = {
        tiles: "http://127.0.0.1:1/{z}/{x}/{y}.png",
        attribution: { text: "Test tiles" },
      };
      const props = $state({
        regions: table({
          name: ["Ada"],
          gdp: [1],
          shape: geometry({
            coordinates: Float64Array.from([0, 0, 10, 0, 10, 10, 0, 10]),
            ringOffsets: Int32Array.from([0, 4]),
            polygonOffsets: Int32Array.from([0, 1]),
            geometryOffsets: Int32Array.from([0, 1]),
          }),
        }),
        places: table({ lon: [5], lat: [5] }),
        options: { basemap, onerror, errorMode: "throw" } as Record<string, unknown>,
      });
      render(Maps, props);
      const notice = () =>
        [...host.querySelectorAll("div")].some(
          (div) => div.textContent === "Base map did not load.",
        );
      await expect.poll(notice).toBe(true);
      expect(errors).toEqual(["basemap.tiles"]);
      props.options = { onerror };
      flushSync();
      await frame();
      expect(notice()).toBe(false);
      expect(errors).toEqual(["basemap.tiles"]);
    },
    "adds a street map under a map, and removes it",
  );

  it("draws contours of a matrix and 2D histograms from their components", () => {
    const field = fromMatrix(
      { x: [0, 1, 2], y: [0, 1, 2], z: [0, 1, 0, 1, 3, 1, 0, 1, 0] },
      { x: "x", y: "y" },
    );
    render(Fields, { field, pairs: table({ a: [0, 1, 1, 2], b: [0, 1, 1, 2] }) });
    expect(host.textContent).toContain("z 0.5 – 2: 1 region");
    expect(host.textContent).toContain("Count: 4 values in 2 cells");
  });

  it("draws 3D marks from their components, with camera props and events", async () => {
    const cameras: number[] = [];
    const props = $state({
      grid: table({ x: [0, 1, 0, 1], y: [0, 0, 1, 1], z: [1, 2, 3, 4] }),
      points: table({ x: [0.5], y: [0.5], z: [3] }),
      azimuth: 10,
      chart: null as HercegChart | null,
      oncamera: ({ camera }: { camera: { azimuth: number } }) => cameras.push(camera.azimuth),
    });
    render(Solids, props);
    expect(host.textContent).toContain("Surface of z over x and y");
    expect(host.textContent).toContain("3D line through x, y, z: 4 points in 1 run.");
    props.chart!.setCamera({ elevation: 50 });
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    expect(cameras).toEqual([10]);
    props.azimuth = 40;
    flushSync();
    expect(props.chart!.getCamera()).toMatchObject({ azimuth: 40, elevation: 25 });
  });

  it("reports the camera panel from compositional 3D marks", async () => {
    const events: (readonly string[] | undefined)[] = [];
    const data = table({ x: [0, 1, 0, 1], y: [0, 0, 1, 1], z: [0, 1, 2, 3] });
    const props = $state({
      grid: data,
      points: data,
      azimuth: 10,
      layout: panels([{ id: "a" }, { id: "b" }]),
      chart: null as HercegChart | null,
      oncamera: (event: { camera: { azimuth: number }; panels?: readonly string[] }) =>
        events.push(event.panels),
    });
    render(Solids, props);
    props.chart!.setCamera({ azimuth: 40 }, { panel: "b" });
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    expect(events).toEqual([["b"]]);
    expect(props.chart!.getCamera({ panel: "a" })!.azimuth).toBe(10);
  });

  it("calls ondrill", () => {
    const drills: (string | null)[] = [];
    const tree = $state({
      sales: table({ region: ["N", "N", "S"], country: ["a", "b", "c"], v: [1, 2, 3] }),
      chart: null as HercegChart | null,
      ondrill: ({ key }: { key: string | null }) => drills.push(key),
    });
    render(Nodes, tree);
    tree.chart!.setDrillRoot(["N"]);
    expect(drills).toEqual(['[0,"N"]']);
  });

  it("calls onpin", async () => {
    const pins: unknown[] = [];
    const props = $state({
      data: table({ t: [0, 1, 2], a: [1, 3, 2] }),
      chart: null as HercegChart | null,
      onpin: ({ at }: { at: unknown }) => pins.push(at),
    });
    render(Pins, props);
    const chart = props.chart!;
    for (let loading = chart.loading; loading; loading = chart.loading) await loading;
    chart.pin({ value: 1, axis: "x" });
    chart.render();
    expect(pins).toMatchObject([{ value: 1, axis: "x" }]);
  });

  it("calls onitemmove", () => {
    const moves: unknown[] = [];
    const network = $state({
      talks: table({ from: ["a", "b"], to: ["b", "c"] }),
      chart: null as HercegChart | null,
      onitemmove: ({ position }: { position: unknown }) => moves.push(position),
    });
    render(Nodes, network);
    network.chart!.setItemPosition('[0,"a"]', { x: 1, y: 2 });
    expect(moves).toEqual([{ x: 1, y: 2 }]);
  });

  it("passes a radar's constant paint to its polygon and swatch", () => {
    render(Radars, {});
    const fills = [...paths()].filter((path) => path.getAttribute("fill-opacity") === "0.15");
    expect(fills.map((path) => path.getAttribute("fill"))).toEqual(["#111111"]);
    expect(host.querySelector<HTMLElement>("button span")?.style.backgroundColor).toBe(
      "rgb(17, 17, 17)",
    );
  });

  it("renders gauges and funnels from their components", () => {
    render(Gauges, {
      readings: table({ cpu: [12, 73] }),
      stages: table({ stage: ["Visit", "Buy"], users: [2000, 300] }),
    });
    expect(host.textContent).toContain("73");
    expect(host.textContent).toContain("80");
    expect(host.textContent).toContain("2,000 · 100%");
  });

  it("builds annotations from constants or from their own data", () => {
    const events = table({ at: [1, 2], name: ["deploy", "rollback"] });
    render(Annotations, { data: metrics, events });
    // The region and the line; rules and text are drawn as guides.
    expect(paths()).toHaveLength(2);
    expect(host.textContent).toContain("deploy");
    expect(host.textContent).toContain("rollback");
    expect(host.textContent).toContain("peak");
  });

  it("keeps marks from blocks and components of its own in template order", () => {
    const props = lines({ fields: ["a", "b"], limit: 3 });
    expect(order(props.chart)).toEqual(["line:a", "line:b", "rule"]);
    props.band = true;
    props.pair = true;
    props.fields = ["b", "a"];
    flushSync();
    expect(order(props.chart)).toEqual(["region", "line:b", "line:a", "point", "rule", "rule"]);
  });

  it("reorders marks when a keyed block moves them", async () => {
    const props = lines({ fields: ["a", "b"] });
    const seen = spyUpdates(props.chart);
    props.fields = ["b", "a"];
    flushSync();
    // Moved anchors are seen once the mutation observer has reported them.
    await Promise.resolve();
    flushSync();
    expect(order(props.chart)).toEqual(["line:b", "line:a"]);
    expect(seen).toHaveLength(1);
  });

  it("follows in-place changes of state it reads", async () => {
    const axis = { title: "Before" };
    const props = lines({ fields: ["a"], options: { x: axis } });
    props.fields!.push("b");
    flushSync();
    await frame();
    expect(order(props.chart)).toEqual(["line:a", "line:b"]);
    expect(host.textContent).toContain("Before");
    (props.options!.x as typeof axis).title = "After";
    flushSync();
    await frame();
    expect(host.textContent).toContain("After");
  });

  it("calls the latest draw of a custom mark, which sees new values", async () => {
    const labels = () =>
      [...host.querySelectorAll('[data-kind="shapes"] text')].map((t) => t.textContent);
    const writing =
      (label: string) =>
      ({ text, x, y }: DrawContext) =>
        text(x(1), y(2), label);
    const props = lines({ draw: writing("first") });
    expect(labels()).toEqual(["first"]);
    props.draw = writing("second");
    flushSync();
    await frame();
    expect(labels()).toEqual(["second"]);
  });

  it("passes series options to custom marks, which then have legend entries and tooltips", () => {
    const drawn: string[][] = [];
    const props = $state({
      data: metrics,
      drawn: (labels: string[]) => drawn.push(labels),
      chart: null as HercegChart | null,
    });
    render(Lollipops, props);
    const buttons = host.querySelectorAll("button");
    expect([...buttons].map((button) => button.textContent)).toEqual(["a", "b"]);
    const chart = props.chart!;
    const inspection = chart.inspect(
      chart.toPixel(1, { axis: "x" })!,
      chart.toPixel(2, { axis: "y" })!,
    )!;
    expect(inspection.points.map((p) => p.text)).toEqual(["2 req", "3 req"]);
    buttons[0]!.click();
    props.chart!.render();
    expect(drawn.at(-1)).toEqual(["b"]);
  });

  it("keeps custom marks given as marks only while they are the same object", async () => {
    // A custom mark's spec does not describe what it draws.
    const badge = (label: string) => custom({ draw: ({ text, x, y }) => text(x(1), y(2), label) });
    const labels = () =>
      [...host.querySelectorAll('[data-kind="shapes"] text')].map((t) => t.textContent);
    const props = lines({ fields: [], marks: [line(metrics, { x: "t", y: "a" }), badge("first")] });
    props.marks = [line(metrics, { x: "t", y: "a" }), badge("second")];
    flushSync();
    await frame();
    expect(labels()).toEqual(["second"]);
  });

  it("calls the current handler without resubscribing", () => {
    const seen: string[] = [];
    const props = lines({ onselect: ({ selection }) => seen.push(`one:${brushed(selection)}`) });
    const on = props.chart.on.bind(props.chart);
    let subscriptions = 0;
    props.chart.on = (type, listener) => {
      subscriptions++;
      return on(type, listener);
    };
    props.onselect = ({ selection }) => seen.push(`two:${brushed(selection)}`);
    flushSync();
    props.chart.select([1, 2]);
    expect(seen).toEqual(["two:1-2"]);
    expect(subscriptions).toBe(0);
  });

  it("tells onrender of the first frame once the chart's handlers listen", () => {
    let renders = 0;
    const hidden: (readonly string[])[] = [];
    const props: LinesProps & { chart: HercegChart | null } = $state({
      data: metrics,
      chart: null,
      options: {},
    });
    props.options = {
      onrender: () => {
        renders++;
        props.chart!.setHiddenKeys([props.chart!.getLegend()[0]!.key]);
      },
      onvisibility: ({ hidden: keys }: { hidden: readonly string[] }) => hidden.push(keys),
    };
    render(Lines, props);
    expect(renders).toBe(1);
    expect(hidden).toHaveLength(1);
  });

  it("tells onrender of no first frame when none drew", () => {
    let renders = 0;
    lines({
      options: { animation: { duration: -1 }, onrender: () => renders++, onerror: () => {} },
    });
    expect(renders).toBe(0);
  });

  it("passes the whole view to onviewport", () => {
    const seen: unknown[] = [];
    const props = lines({ options: { onviewport: (view: unknown) => seen.push(view) } });
    props.chart.setViewport({ x: [1, 2], y: [0, 5] });
    expect(seen).toMatchObject([
      {
        cause: "api",
        scales: [
          { scale: "x", view: [1, 2] },
          { scale: "y", view: [0, 5] },
        ],
      },
    ]);
  });

  it("listens only while a handler is given", () => {
    const seen: unknown[] = [];
    const props = lines();
    props.chart.select([0, 1]);
    props.onselect = (event) => seen.push(event);
    flushSync();
    props.chart.select([1, 2]);
    props.onselect = undefined;
    flushSync();
    props.chart.select([2, 3]);
    expect(seen).toMatchObject([{ selection: { kind: "brush", x: [1, 2], y: null, lasso: null } }]);
    expect(seen).toHaveLength(1);
  });

  it("applies prop changes to the same chart", () => {
    const props = lines({ options: { title: "One" } });
    const figure = host.querySelector('[role="figure"]')!;
    props.options = { title: "Two" };
    flushSync();
    expect(host.querySelector('[role="figure"]')).toBe(figure);
    expect(figure.getAttribute("aria-label")).toBe("Two");
  });

  it("does not update the chart when a change leaves its props equal", () => {
    const props = lines({ options: { y: { title: "ms" } } });
    const updates = spyUpdates(props.chart);
    props.options = { y: { title: "ms" } };
    flushSync();
    expect(updates).toHaveLength(0);
  });

  it("binds a row selection, kept while its store and channel are", () => {
    const store = selectionStore(metrics);
    const seen: unknown[] = [];
    const onrowselection = ({ selection }: { selection: unknown }) => seen.push(selection);
    const props = lines({
      options: { rowSelection: rowSelection({ store, channel: "focus" }), onrowselection },
    });
    const updates = spyUpdates(props.chart);
    props.options = { rowSelection: rowSelection({ store, channel: "focus" }), onrowselection };
    flushSync();
    expect(updates).toHaveLength(0);
    const rows = selectRows(new RowSet(metrics).add(2));
    store.set("focus", rows);
    expect(seen).toEqual([rows]);
  });

  it("draws a panel per facet value and keeps equal facets without updating", () => {
    const sales = table({ t: [0, 1, 0, 1], v: [1, 2, 3, 4], region: ["N", "N", "S", "S"] });
    const props = lines({
      fields: [],
      marks: [line(sales, { x: "t", y: "v" })],
      options: { facet: facet("region") },
    });
    expect(props.chart.getPanels().map((p) => p.key)).toEqual(["N", "S"]);
    const updates = spyUpdates(props.chart);
    props.options = { facet: facet("region") };
    flushSync();
    expect(updates).toHaveLength(0);
  });

  it("keeps unchanged marks when a sibling mark changes", () => {
    const props = lines({ limit: 2 });
    const seen = spyUpdates(props.chart);
    props.limit = 3;
    flushSync();
    props.limit = 4;
    flushSync();
    expect(seen).toHaveLength(2);
    // The line mark is the same object in both updates; only the rule changed.
    expect(seen[1]![0]).toBe(seen[0]![0]);
    expect(seen[1]![1]).not.toBe(seen[0]![1]);
  });

  it("sizes its container from width and height, with class and style", () => {
    lines({ options: { width: 300, height: 150, class: "wide", style: "margin: 4px" } });
    const element = host.firstElementChild as HTMLElement;
    const box = element.getBoundingClientRect();
    expect([box.width, box.height]).toEqual([300, 150]);
    expect(element.className).toBe("wide");
    expect(element.style.margin).toBe("4px");
  });

  it("resets options that are no longer passed", () => {
    const props = lines({ options: { title: "Old", width: 300, theme: "dark" } });
    props.options = {};
    flushSync();
    const svg = props.chart.toSVG();
    expect(svg).not.toContain("Old");
    expect(svg).toMatch(/width="600"/);
    expect((host.firstElementChild as HTMLElement).getBoundingClientRect().width).toBe(600);
  });

  it("applies new props before the parent's effects run", () => {
    const seen: string[] = [];
    const props = $state({
      data: metrics,
      title: "First",
      record: (shown: string) => seen.push(shown),
    });
    render(Parent, props);
    props.title = "Second";
    flushSync();
    expect(seen).toEqual(["First", "Second"]);
  });

  it("treats options written in another key order as unchanged", () => {
    const props = lines({ options: { x: { title: "X", grid: true } } });
    const updates = spyUpdates(props.chart);
    props.options = { x: { grid: true, title: "X" } };
    flushSync();
    expect(updates).toHaveLength(0);
  });

  it("streams table changes without Svelte", async () => {
    const live = table({ t: [0, 1], a: [1, 2], b: [2, 1] }, { maxRows: 100 });
    const props = lines({ data: live });
    const updates = spyUpdates(props.chart);
    const before = paths()[0]!.getAttribute("d");
    for (let i = 2; i < 50; i++) live.appendRow({ t: i, a: i % 7, b: 1 });
    flushSync();
    await frame();
    expect(paths()[0]!.getAttribute("d")).not.toBe(before);
    expect(updates).toHaveLength(0);
  });

  it("binds the chart and destroys it on unmount", () => {
    const props = lines({ options: { title: "First" } });
    const chart = props.chart;
    // The chart is a class instance, kept raw even in the bound $state.
    // svelte-ignore state_snapshot_uncloneable
    expect($state.snapshot(chart)).toBe(chart);
    expect(chart.toSVG()).toContain("<svg");
    props.options = { title: "Second" };
    flushSync();
    expect(props.chart).toBe(chart);
    expect(chart.root.getAttribute("aria-label")).toBe("Second");
    unmount(mounted!);
    mounted = undefined;
    flushSync();
    expect(host.querySelector('[role="figure"]')).toBeNull();
    expect(chart.root.isConnected).toBe(false);
    expect(props.chart).toBeNull();
  });

  it("throws invalid marks to the nearest boundary", () => {
    const errors: unknown[] = [];
    const props = $state({
      data: metrics,
      field: "a",
      bounded: true,
      onerror: (error: unknown) => errors.push(error),
    });
    render(Faulty, props);
    props.field = "missing";
    flushSync();
    expect(String(errors[0])).toMatch(/no field "missing"/);
  });

  it("refuses props that are no chart options, undefined ones too, naming the option meant", () => {
    const errors: string[] = [];
    const props = $state({
      data: metrics,
      extra: { y2: undefined } as Record<string, unknown>,
      heard: (error: Error) => errors.push(error.message),
    });
    render(Hosted, props);
    expect(errors).toEqual(['y2: no such chart option; did you mean "yRight"?']);
    props.extra = { lang: "fr" };
    flushSync();
    expect(errors.at(-1)).toBe(
      "lang: no such chart option; remove it, or set attributes of the chart's element with hostAttrs",
    );
    props.extra = {};
    flushSync();
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(paths()).toHaveLength(1);
  });

  it("reports what options hold that the chart does not take", async () => {
    const errors: string[] = [];
    const props = $state({
      data: metrics,
      extra: { padding: { lft: 10 } } as Record<string, unknown>,
      heard: (error: Error) => errors.push(error.message),
    });
    render(Hosted, props);
    await expect.poll(() => errors).toEqual(['padding.lft: no such option; did you mean "left"?']);
    props.extra = { padding: { left: 10 } };
    flushSync();
    await expect.poll(() => host.querySelector('[role="alert"]')).toBeNull();
    expect(paths()).toHaveLength(1);
  });

  it("gives host attributes and hostAttrs to the chart's element", () => {
    const clicks: string[] = [];
    render(Hosted, {
      data: metrics,
      extra: {
        class: "sales",
        style: "border: 1px solid",
        id: "sales-chart",
        tabindex: 0,
        "aria-label": "Sales by day",
        "data-kind": "line",
        title: "Sales",
        ondblclick: () => clicks.push("double"),
        hostAttrs: { lang: "fr" },
      },
    });
    const element = host.firstElementChild as HTMLElement;
    expect(element.className).toBe("sales");
    expect(element.style.border).toBe("1px solid");
    expect(element.style.height).toBe("320px");
    expect(element.id).toBe("sales-chart");
    expect(element.tabIndex).toBe(0);
    expect(element.getAttribute("aria-label")).toBe("Sales by day");
    expect(element.dataset.kind).toBe("line");
    expect(element.lang).toBe("fr");
    // `title` is the chart's title, not the element's.
    expect(element.hasAttribute("title")).toBe(false);
    element.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    expect(clicks).toEqual(["double"]);
  });

  it("shows invalid marks over the chart, and recovers once they are fixed", async () => {
    const codes: string[] = [];
    const props = $state({
      data: metrics,
      field: "a",
      heard: (error: { code: string }) => codes.push(error.code),
    });
    render(Faulty, props);
    const before = paths()[0]!.getAttribute("d");
    props.field = "missing";
    flushSync();
    expect(host.querySelector('[role="alert"]')!.textContent).toMatch(
      /^Chart update failed; showing previous data\.\n.*no field "missing"/,
    );
    expect(codes).toEqual(["unknown-field"]);
    expect(paths()[0]!.getAttribute("d")).toBe(before);
    props.field = "b";
    flushSync();
    await frame();
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(paths()).toHaveLength(1);
    expect(paths()[0]!.getAttribute("d")).not.toBe(before);
  });

  it("throws, made to, what fails later to the nearest boundary", async () => {
    const rows = table({ t: [0, 1], v: [1, 2], kind: ["a", "a"], g: ["p", "p"] });
    const errors: unknown[] = [];
    render(Thrown, { data: rows, onerror: (error: unknown) => errors.push(error) });
    rows.append({ t: [2], v: [3], kind: ["b"], g: ["p"] });
    await expect
      .poll(() => errors.map(String))
      .toEqual([expect.stringMatching(/changes within series "p"/)]);
    flushSync();
    expect(host.querySelector("p")!.textContent).toMatch(/changes within series/);
  });

  it("shows marks invalid from the start in its place, and draws once they are fixed", () => {
    const props = $state({ data: metrics, field: "missing" });
    render(Faulty, props);
    flushSync();
    expect(host.querySelector('[role="alert"]')!.textContent).toMatch(
      /^Chart could not be rendered\n.*no field "missing"/,
    );
    props.field = "a";
    flushSync();
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(paths()).toHaveLength(1);
  });

  it("rejects mark components outside a chart", () => {
    expect(() => render(Stray, {})).toThrow(/inside a <Chart>/);
  });
});

describe("<Chart> options that hold tables", () => {
  it("compare the tables field displays' rules match by identity", async () => {
    // Two unnamed tables write the same JSON: only the one the line draws matches.
    const drawn = table({ t: [0, 1], v: [1, 2] });
    const other = table({ t: [0, 1], v: [1, 2] });
    const props = $state({ data: drawn, matched: drawn, chart: null as HercegChart | null });
    render(Displays, props);
    await props.chart!.loading;
    expect(props.chart!.toSVG()).toContain("Volume: 2 points");
    props.matched = other;
    flushSync();
    await frame();
    expect(props.chart!.toSVG()).not.toContain("Volume");
  });
});

describe("<Chart> options that are functions", () => {
  it("take a new tick format function as a change, and the same one as none", async () => {
    const stars = (value: number) => `${value}*`;
    const props = $state({ data: metrics, format: stars, chart: null as HercegChart | null });
    render(Formats, props);
    await props.chart!.loading;
    expect(host.textContent).toContain("4*");
    const updates = spyUpdates(props.chart!);
    props.format = stars;
    flushSync();
    expect(updates).toHaveLength(0);
    props.format = (value: number) => `${value}!`;
    flushSync();
    await frame();
    expect(updates).toHaveLength(1);
    expect(host.textContent).toContain("4!");
  });
});

describe("<Chart renderTooltip>", () => {
  it("renders the snippet in the chart's tooltip box", async () => {
    const props = $state({ data: metrics, own: true, chart: null as HercegChart | null });
    render(Tips, props);
    const chart = props.chart!;
    await chart.loading;
    const hover = (x: number) => {
      const rect = chart.root.getBoundingClientRect();
      const { plot } = chart.getPanels()[0]!;
      chart.root.dispatchEvent(
        new PointerEvent("pointermove", {
          bubbles: true,
          clientX: rect.left + chart.toPixel(x, { axis: "x" })!,
          clientY: rect.top + plot.y + plot.height / 2,
        }),
      );
      chart.render();
      flushSync();
    };
    const box = () =>
      [...host.querySelectorAll<HTMLElement>('div[aria-hidden="true"]')].find(
        (div) => div.style.display === "block",
      );
    hover(1);
    expect(box()!.textContent!.trim()).toBe("2 ms");
    expect(box()!.querySelector("b")).not.toBeNull();
    hover(2);
    expect(box()!.textContent!.trim()).toBe("3 ms");
    // Without the snippet, the built-in content shows the fields.
    props.own = false;
    flushSync();
    hover(3);
    expect([...box()!.children].map((row) => row.textContent)).toEqual(["3", "a4", "b1"]);
    // Given again, it shows nothing outside the tooltip, then what the tooltip is at.
    hover(2);
    chart.root.dispatchEvent(new PointerEvent("pointerleave", { bubbles: true }));
    chart.render();
    props.own = false;
    flushSync();
    props.own = true;
    flushSync();
    expect(host.querySelector("b")).toBeNull();
    hover(2);
    expect(box()!.textContent!.trim()).toBe("3 ms");
  });

  it("never renders the renderTooltip snippet of an inspection of data that changed since", async () => {
    const rows = (n: number, k: number) =>
      table({
        t: Array.from({ length: n }, (_, i) => i),
        v: Array.from({ length: n }, (_, i) => i % k),
      });
    const short = rows(20, 5);
    const props = $state({ data: rows(100, 7), tick: 0, chart: null as HercegChart | null });
    render(RowTips, props);
    const chart = props.chart!;
    await chart.loading;
    const rect = chart.root.getBoundingClientRect();
    const { plot } = chart.getPanels()[0]!;
    chart.root.dispatchEvent(
      new PointerEvent("pointermove", {
        bubbles: true,
        clientX: rect.left + chart.toPixel(90, { axis: "x" })!,
        clientY: rect.top + plot.y + plot.height / 2,
      }),
    );
    chart.render();
    flushSync();
    const box = () =>
      [...host.querySelectorAll<HTMLElement>('div[aria-hidden="true"]')].find(
        (div) => div.style.display === "block",
      );
    expect(box()!.textContent!.trim()).toBe("row 90");
    // A filter replaces the table with a shorter one: row 90 is no row of it.
    props.data = short;
    flushSync();
    chart.render();
    flushSync();
    expect(box()!.textContent!.trim()).toMatch(/^row 1\d$/);
    // Rows dropped in place, then the snippet renders again before the chart's next frame.
    short.dropFirst(Number(box()!.textContent!.trim().slice(4)));
    props.tick++;
    flushSync();
    chart.render();
    flushSync();
    expect(box()!.textContent!.trim()).toMatch(/^row \d+$/);
  });

  it("never renders the renderTooltip snippet of an inspection of marks replaced since", async () => {
    const named: (string | undefined)[] = [];
    const props = $state({
      data: table({ t: [0, 1, 2, 3], v: [1, 3, 2, 4] }),
      id: "a",
      record: (markId: string | undefined) => named.push(markId),
      chart: null as HercegChart | null,
    });
    render(MarkTips, props);
    const chart = props.chart!;
    await chart.loading;
    const rect = chart.root.getBoundingClientRect();
    const { plot } = chart.getPanels()[0]!;
    chart.root.dispatchEvent(
      new PointerEvent("pointermove", {
        bubbles: true,
        clientX: rect.left + chart.toPixel(2, { axis: "x" })!,
        clientY: rect.top + plot.y + plot.height / 2,
      }),
    );
    chart.render();
    flushSync();
    const box = () =>
      [...host.querySelectorAll<HTMLElement>('div[aria-hidden="true"]')].find(
        (div) => div.style.display === "block",
      );
    expect(box()!.textContent!.trim()).toBe("a");
    // Another mark over the same table: the inspection names mark a, which is gone.
    named.length = 0;
    props.id = "b";
    flushSync();
    chart.render();
    flushSync();
    expect(named).not.toContain("a");
    expect(box()!.textContent!.trim()).toBe("b");
  });
});

it.each([
  ["-", ""],
  ["--", "7.4 3.2"],
  [":", "2 3.3"],
  ["-.", "12.8 3.2 2 3.2"],
] as const)("passes dash %s through Svelte marks", (dash, expected) => {
  lines({
    dash,
    strokeWidth: 2,
    limit: 2,
    options: { renderer: "svg" },
    draw: ({ path }) => path("M0 0L10 10", { stroke: "red", strokeWidth: 2, dash }),
  });
  const strokes = host.querySelectorAll('[stroke-dasharray]:not([stroke-dasharray=""])');
  expect(strokes).toHaveLength(expected ? 3 : 0);
  for (const stroke of strokes) expect(stroke.getAttribute("stroke-dasharray")).toBe(expected);
});

describe("<Chart> with value axes of yAxes", () => {
  const months = table({
    month: ["Jan", "Feb", "Mar", "Apr"],
    revenue: [48_200, 51_900, 47_300, 60_100],
    orders: [38, 41, 36, 52],
    rate: [0.021, 0.024, 0.019, 0.031],
  });
  const orders = {
    name: "orders",
    place: { side: "right" },
    title: "Orders",
    tooltipFormat: { number: ",.0f" },
  } as const;
  const rate = {
    name: "rate",
    place: { side: "right" },
    title: "Conversion rate",
    format: { number: ".0%" },
    tooltipFormat: { number: ".1%" },
  } as const;
  /** Where the axis title `text` starts, from the chart's left. */
  const titleAt = (text: string) =>
    [...host.querySelectorAll("svg text")]
      .find((node) => node.textContent === text)!
      .getBoundingClientRect().left;

  it("draws Novi's chart of three measures, its axes reordered, and one taken away with its mark", async () => {
    const props = $state({
      data: months,
      axes: [orders, rate] as readonly (typeof orders | typeof rate)[],
      orders: true,
      chart: null as HercegChart | null,
    });
    render(Measures, props);
    const made = props.chart!;
    // Charts with yAxes draw their axes with the guide compiler, loaded first.
    for (let loading = made.loading; loading; loading = made.loading) await loading;
    const calls: [string[] | undefined, number | undefined][] = [];
    const update = made.update.bind(made);
    made.update = (options) => {
      calls.push([options.yAxes?.map(({ name }) => name), options.marks?.length]);
      return update(options);
    };
    // Both on the right, outward in the order declared; the rate's domain its own.
    expect(titleAt("Orders")).toBeLessThan(titleAt("Conversion rate"));
    expect(Object.keys(made.getPanels()[0]!.yAxes!)).toEqual(["orders", "rate"]);
    const [low, high] = made.getPanels()[0]!.yAxes!.rate!.domain;
    expect(low).toBeLessThanOrEqual(0.019);
    expect(high).toBeGreaterThanOrEqual(0.031);
    expect(high).toBeLessThan(0.05);
    // Declared the other way round, the rate stands next to the plot.
    props.axes = [rate, orders];
    flushSync();
    made.render();
    expect(props.chart).toBe(made);
    expect(titleAt("Conversion rate")).toBeLessThan(titleAt("Orders"));
    expect(calls).toHaveLength(1);
    expect(calls[0]![0]).toEqual(["rate", "orders"]);
    // The orders axis and its line go in one update, which the chart takes.
    props.axes = [rate];
    props.orders = false;
    flushSync();
    made.render();
    expect(calls).toHaveLength(2);
    expect(calls[1]).toEqual([["rate"], 2]);
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(Object.keys(made.getPanels()[0]!.yAxes!)).toEqual(["rate"]);
    expect(made.getPanels()[0]!.yAxes!.rate!.domain).toEqual([low, high]);
    const titles = [...host.querySelectorAll("svg text")].map((text) => text.textContent);
    expect(titles).toContain("Conversion rate");
    expect(titles).not.toContain("Orders");
  });

  it("takes views equal to the last as no change, whatever their value axes are named", () => {
    // A value axis' name is any text, even one a row view has as a method.
    const props = $state({
      data: months,
      axes: [{ name: "markRows", place: { side: "right" } }] as const,
      revenue: false,
      orders: false,
      rateAxis: "markRows",
      chart: null as HercegChart | null,
      viewport: { yAxes: { markRows: [0.02, 0.03] } } as ViewportState | undefined,
    });
    render(Measures, props);
    expect(props.chart!.getViewport().yAxes).toEqual({ markRows: [0.02, 0.03] });
    const updates = spyUpdates(props.chart!);
    props.viewport = { yAxes: { markRows: [0.02, 0.03] } };
    flushSync();
    expect(updates).toHaveLength(0);
  });

  it("follows views of value axes of yAxes and brushes on one, and sets them, with no loop", async () => {
    const props = $state({
      data: months,
      axes: [orders, rate],
      revenue: false,
      chart: null as HercegChart | null,
      viewport: { yAxes: { rate: [0.02, 0.03] } } as ViewportState | undefined,
      selection: {
        kind: "brush",
        x: null,
        y: [40, 50],
        lasso: null,
        yScale: "orders",
      } as ChartSelection | null,
    });
    render(Measures, props);
    const chart = props.chart!;
    for (let loading = chart.loading; loading; loading = chart.loading) await loading;
    // The bound view and brush, each on its value axis by name.
    expect(chart.getViewport().yAxes).toEqual({ orders: null, rate: [0.02, 0.03] });
    expect(chart.selection).toMatchObject({ y: [40, 50], yScale: "orders" });
    const views: ChartEvents["viewport"][] = [];
    const selections: ChartEvents["select"][] = [];
    chart.on("viewport", (event) => views.push(event));
    chart.on("select", (event) => selections.push(event));
    chart.setViewport({ yAxes: { orders: [30, 45] } });
    chart.select({ kind: "brush", x: null, y: [36, 41], lasso: null });
    flushSync();
    expect(props.viewport).toEqual({
      x: null,
      y: null,
      yRight: null,
      yAxes: { orders: [30, 45], rate: [0.02, 0.03] },
    });
    expect(props.selection).toMatchObject({ y: [36, 41], yScale: "orders" });
    flushSync();
    expect(views).toHaveLength(1);
    expect(selections.map(({ cause }) => cause)).toEqual(["api"]);
    // The application's own, as options.
    props.viewport = { yAxes: { rate: [0.025, 0.03] } };
    props.selection = { kind: "brush", x: null, y: [38, 52], lasso: null, yScale: "orders" };
    flushSync();
    expect(chart.getViewport().yAxes).toEqual({ orders: null, rate: [0.025, 0.03] });
    expect(chart.selection).toMatchObject({ y: [38, 52], yScale: "orders" });
    expect(views.at(-1)).toMatchObject({ cause: "options" });
    expect(selections.at(-1)).toMatchObject({ cause: "options" });
  });
});

describe("bound state", () => {
  it("follows the selection and the view as they commit, and sets them, with no loop", () => {
    const props = $state({
      data: metrics,
      chart: null as HercegChart | null,
      selection: null as ChartSelection | null,
      viewport: undefined as ViewportState | undefined,
    });
    render(Bound, props);
    const chart = props.chart!;
    const events: ChartEvents["select"][] = [];
    chart.on("select", (event) => events.push(event));
    chart.select([1, 2]);
    chart.setViewport([0, 3]);
    flushSync();
    expect(props.selection).toEqual({ kind: "brush", x: [1, 2], y: null, lasso: null });
    expect(props.viewport).toEqual({ x: [0, 3], y: null, yRight: null });
    flushSync();
    expect(events.map(({ cause }) => cause)).toEqual(["api"]);
    // The application's value applies, as an option.
    props.selection = { kind: "brush", x: [0, 1], y: null, lasso: null };
    flushSync();
    expect(chart.selection).toEqual({ kind: "brush", x: [0, 1], y: null, lasso: null });
    expect(events.map(({ cause }) => cause)).toEqual(["api", "options"]);
  });

  contractTest(
    "sankey.missing-category.reference.svelte",
    async () => {
      const props = $state({
        ...missingEnds(),
        chart: null as HercegChart | null,
        selection: null as ChartSelection | null,
      });
      render(Flows, props);
      const chart = props.chart!;
      for (let loading = chart.loading; loading; loading = chart.loading) await loading;
      const key = '["flows",{"missing":"from"}]';
      clickItem(chart, key);
      flushSync();
      expect(props.selection).toEqual({ kind: "items", items: [key] });
      expect(chart.referenceOf("item", key)).toEqual({
        mark: "flows",
        item: [{ missing: "from" }],
      });
      // The target's missing node, given back by its reference.
      props.selection = { kind: "items", items: [{ mark: "flows", item: [{ missing: "to" }] }] };
      flushSync();
      expect(chart.selection).toEqual({ kind: "items", items: ['["flows",{"missing":"to"}]'] });
    },
    "a click on a Sankey's missing node, and its reference given back",
  );
});
