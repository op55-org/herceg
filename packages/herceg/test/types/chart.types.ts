// Compile-time tests: checked by `npm run typecheck`, never executed.
import { col } from "../../src/data/expr.ts";
import type { Expression } from "../../src/data/expression.ts";
import { table } from "../../src/data/table.ts";
import { anchor } from "../../src/dom/anchors.ts";
import { createChart } from "../../src/dom/chart.ts";
import { axis, colorbar, legend } from "../../src/guides/options.ts";
import type {
  BasemapSpec,
  ClickablePredicate,
  ClickableRuleConfig,
  InteractionConfig,
  NamedYAxisOptions,
  OmittedLayer,
  ViewportEvent,
} from "../../src/index.ts";
import { inset } from "../../src/layout.ts";
import { custom } from "../../src/marks/custom.ts";
import { geopoint } from "../../src/marks/geopoint.ts";
import { line } from "../../src/marks/line.ts";
import { omissions } from "../../src/render/omissions.ts";
import type { PlotRect } from "../../src/scene/scene.ts";
import type { Side } from "../../src/spec/place.ts";
import type { ChartSpec, LineSpec } from "../../src/spec/spec.ts";

declare const element: HTMLElement;
declare const maybeTitle: string | undefined;
const data = table({ x: [0, 1], y: [1, 2] });
const chart = createChart(element, { marks: [line(data, { x: "x", y: "y" })] });

// The chart's tooltip takes no heading (false); parts head a mark's own points.
createChart(element, { tooltip: { heading: false }, marks: [] });
// @ts-expect-error parts belong to a mark's tooltip
createChart(element, { tooltip: { heading: [{ field: "x" }] }, marks: [] });
chart.update({ tooltip: { heading: false } });
chart.inspect(0, 0)?.points[0]?.heading?.map((run) => run.text);
chart.on("hover", ({ inspection }) => inspection?.points[0]?.heading?.[0]?.style?.fontWeight);

// Undefined resets an option to its default; values replace it.
chart.update({ title: undefined, theme: "dark" });
chart.update({ title: maybeTitle, y: { title: "ms" } });
chart.update({ x: { seams: true }, theme: { tokens: { grid: "#123456" } } });
chart.update({ x: { seams: { minSpacing: 40 } } });
// @ts-expect-error seam spacing is a number of CSS pixels
chart.update({ x: { seams: { minSpacing: "40" } } });
// @ts-expect-error only x axes have time-break seams
chart.update({ y: { seams: true } });
// Marks can be replaced, never unset.
chart.update({ marks: [line(data, { x: "x", y: "y" })] });
// @ts-expect-error a chart always has marks
chart.update({ marks: undefined });
// @ts-expect-error options are checked as ever
chart.update({ theme: "sepia" });
// The inspected item's outline is a line: none for a reference that draws none.
chart.update({ theme: { style: { inspectionOutline: { stroke: "none" } } } });
chart.update({ theme: { style: { inspectionOutline: { strokeWidth: 3, dash: "--" } } } });
// @ts-expect-error 'fill' does not exist in type 'StrokeStyle'
chart.update({ theme: { style: { inspectionOutline: { fill: "red" } } } });

// The handle carries no engine state; marks show their spec, not how they draw.
// @ts-expect-error the model is internal
chart.model;
// @ts-expect-error frames are drawn by the scheduler or `render()`
chart.flush();
// @ts-expect-error synced charts reach each other through their sync group
chart.syncCursor(1);
const drawn = line(data, { x: "x", y: "y" });
drawn.spec.x satisfies LineSpec["x"];
// @ts-expect-error drawing is internal
drawn.geometry;
// @ts-expect-error only the mark functions make marks
createChart(element, { marks: [{ spec: { type: "line" } }] });

// Panels and axes are read-only snapshots, mapped by panel and axis.
const [panel] = chart.getPanels();
// Null is the band of rows missing a category.
panel?.x?.categories satisfies readonly (string | null)[] | undefined;
// @ts-expect-error snapshots are read-only
panel!.plot.x = 0;
chart.toPixel(1, { axis: "yRight", panel: "a" }) satisfies number | undefined;
// A value axis of the chart's yAxes, by name (refused at run time where the chart declares none).
chart.toPixel(1, { axis: "rate" }) satisfies number | undefined;
chart.inspect(10, 10, { mode: "nearest" });
chart.setVisibility(["a", "b"], false);
chart.on("visibility", ({ hidden }) => hidden satisfies readonly string[]);

// A custom mark's plot is the public, read-only rectangle.
custom({
  draw({ plot }) {
    plot satisfies PlotRect;
    // @ts-expect-error the chart draws with it
    plot.width = 0;
  },
});

// Insets are placed by fractions or pixels of the plot or the chart, not data.
inset("zoom", { place: { at: { x: { fraction: 0.5 }, y: { px: 10, frame: "chart" } } } });
// @ts-expect-error data values place marks, not insets
inset("zoom", { place: { at: { x: { data: 3 }, y: { px: 10 } } } });

// The exported view event is what `viewport` listeners receive, revision included.
chart.on("viewport", (event: ViewportEvent) => event.revision satisfies number);

// The fiscal row of docs/guide/axes-and-legends.md: one fiscal object for ticks and format.
const fiscal = { start: 7 };
axis({
  scale: "x",
  layers: [
    {
      id: "quarter",
      ticks: { every: "3 months", fiscal },
      format: { time: "FY%y Q%q", fiscal },
      labels: { row: 1 },
    },
  ],
});
// @ts-expect-error axes take one options object, naming their scale
axis("x", { layers: [] });

// Numbers have no fiscal year: only time patterns take one.
axis({ scale: "x", format: { time: "FY%y", fiscal } });
// @ts-expect-error a number format takes no fiscal year
axis({ scale: "x", format: { number: ".0f", fiscal } });
// @ts-expect-error nor do Intl options
axis({ scale: "x", format: { maximumFractionDigits: 0, fiscal } });
// @ts-expect-error nor ticks by count
axis({ scale: "x", ticks: { count: 4, fiscal } });
// @ts-expect-error nor ticks by values
axis({ scale: "x", ticks: { values: [0, 1], fiscal } });

// How fine automatic ticks go: a step or a calendar unit, alone or with a count.
axis({ scale: "x", ticks: { finest: 1 } });
axis({ scale: "x", ticks: { count: 6, finest: "month" } });
colorbar({ ticks: { finest: 0.5 } });
// @ts-expect-error a unit is singular
axis({ scale: "x", ticks: { finest: "months" } });
// @ts-expect-error every chooses the ticks itself
axis({ scale: "x", ticks: { every: 2, finest: 1 } });
// @ts-expect-error and so do values
axis({ scale: "x", ticks: { values: [0, 1], finest: 1 } });
// @ts-expect-error anchor starts every's steps
axis({ scale: "x", ticks: { finest: 1, anchor: 0.5 } });

// End labels: an axis' labels and its layers' take `ends`; a colorbar's do not.
axis({ scale: "x", labels: { ends: "hide" }, layers: [{ id: "days", labels: { ends: "room" } }] });
// @ts-expect-error an end policy the axis does not know
axis({ scale: "x", labels: { ends: "drop" } });
// @ts-expect-error a colorbar's labels stand beside its ramp
colorbar({ labels: { ends: "hide" } });
// @ts-expect-error and its layers' too
colorbar({ layers: [{ id: "minor", labels: { ends: "hide" } }] });
({
  marks: [],
  guides: [{ type: "axis", scale: "x", labels: { ends: "hide" } }],
}) satisfies ChartSpec;

// Clicks say what their items stand for: groups, conditions here and at the
// source, and rows read when asked; every part typed, none cast.
chart.on("click", ({ target }) => {
  if (target?.kind !== "item" || !target.provenance) return;
  const { groups, condition, source } = target.provenance;
  for (const group of groups) {
    const bounds: [number, number] | undefined =
      "value" in group ? undefined : [group.from, group.to];
    void bounds;
  }
  const forwarded: Expression | null | undefined = source?.condition ?? condition;
  const named: string | undefined = source?.table;
  const positions: Uint32Array | undefined = target.rows?.().positions;
  void [forwarded, named, positions];
});
chart.on("select", ({ conditions }) => {
  const source: Expression | null | undefined = conditions[0]?.source?.condition;
  void source;
});

// Anchors fit one of three ways; the side they were placed on is the chart's to say.
const held = anchor(chart, element, { at: { x: 1, y: 2 }, side: "right", fit: "shift" });
held.side satisfies Side | "center" | undefined;
// @ts-expect-error a fit the chart does not know
anchor(chart, element, { at: { x: 1, y: 2 }, fit: "auto" });
// @ts-expect-error the side used is read-only
held.side = "top";

// Legends take a room on their side, as axes do: pixels, or bounds.
createChart(element, { legend: { place: { side: "top" }, room: 30 }, marks: [] });
createChart(element, { legend: { room: { min: 40 } }, x: { room: { max: 30 } }, marks: [] });
createChart(element, {
  guides: [legend({ place: { side: "left" }, room: { min: 0, max: 80 } })],
  marks: [],
});
// @ts-expect-error a room is pixels, or { min, max }
createChart(element, { legend: { room: "auto" }, marks: [] });

// Legends leave out what include names: a mark's key by its channel, a mark whole, a scale.
createChart(element, {
  legend: { exclude: [{ mark: "cities", channel: "size" }, { mark: "floor" }, { scale: "sites" }] },
  guides: [legend({ exclude: [{ mark: "cities", channel: "symbol" }] })],
  marks: [],
});
// @ts-expect-error the shape channel is "symbol"
createChart(element, { legend: { exclude: [{ mark: "cities", channel: "shape" }] }, marks: [] });
// @ts-expect-error a mark's scale or a scale's name, not both
createChart(element, { legend: { exclude: [{ mark: "cities", scale: "sites" }] }, marks: [] });
// @ts-expect-error a list of references
createChart(element, { legend: { exclude: { mark: "cities" } }, marks: [] });

// An axis' domain is its two ends, or the categories in their bands' order.
createChart(element, { x: { domain: [0, 10] }, y: { domain: ["low", "mid", "high"] }, marks: [] });
// Along times, either end may be text.
createChart(element, { x: { domain: ["2026-01-02", Date.now()] }, marks: [] });
// @ts-expect-error a domain is ends or names, not a mix
createChart(element, { x: { domain: ["low", "mid", 10] }, marks: [] });
// Or the rows give the bands' order.
createChart(element, { x: { order: "rows" }, scales: { y: { order: "rows" } }, marks: [] });
// @ts-expect-error rows' order is the one order of its own
createChart(element, { x: { order: "value" }, marks: [] });
// Tick labels align at their ticks, and style roles every text inherits from take no "baseline".
// @ts-expect-error tick labels align top, middle, or bottom
axis({ scale: "y", style: { tickLabel: { verticalAlign: "baseline" } } });
// @ts-expect-error a theme's text is every text's, not a mark's label's
createChart(element, { marks: [], theme: { style: { text: { verticalAlign: "baseline" } } } });
createChart(element, {
  marks: [],
  // @ts-expect-error titles fill rows of their own
  title: { text: "Latency", style: { verticalAlign: "baseline" } },
});

// The items a click listener acts on: true, rules, or in live options a function of the item.
createChart(element, {
  marks: [],
  interaction: { clickable: [{ mark: "m", where: col("x").eq(1) }] },
});
chart.update({ interaction: { clickable: (target) => target.markId === "m" && target.row !== 0 } });
// @ts-expect-error a rule names its mark
chart.update({ interaction: { clickable: [{ series: "a" }] } });
// The entry names the live forms, for configuration kept apart from the chart.
const openOrders: ClickableRuleConfig = { mark: "orders", where: col("status").eq("open") };
const canOpen: ClickablePredicate = (target) => target.markId === "orders";
const live: InteractionConfig = { select: "items", clickable: [openOrders] };
chart.update({ interaction: { ...live, clickable: canOpen } });
declare const portable: ChartSpec;
// @ts-expect-error specs take true or rules, not functions
const _clickableSpec: ChartSpec = { ...portable, interaction: { clickable: () => true } };

// A street map under the chart's maps: its tiles' address and their credit, required;
// tile sizes are 256 or 512; crossOrigin is a CORS mode, or null for none.
const shops = table({ lon: [15.97], lat: [45.81] });
const streets: BasemapSpec = {
  tiles: "https://tiles.example/{z}/{x}/{y}{r}.png",
  attribution: { text: "© Example", url: "https://tiles.example/licence" },
  tileSize: 512,
  crossOrigin: null,
  referrerPolicy: "no-referrer",
};
createChart(element, {
  marks: [geopoint(shops, { longitude: "lon", latitude: "lat" })],
  basemap: streets,
});
chart.update({ marks: [], basemap: undefined });
// @ts-expect-error the credit the tiles' licence asks for is required
createChart(element, { marks: [], basemap: { tiles: "https://tiles.example/{z}/{x}/{y}.png" } });
// @ts-expect-error tiles are 256 or 512 pixels wide
const _wide: BasemapSpec = { ...streets, tileSize: 300 };
// @ts-expect-error crossOrigin is "anonymous", "use-credentials", or null
const _noCors: BasemapSpec = { ...streets, crossOrigin: "none" };
// @ts-expect-error a referrer policy the browser knows
const _policy: BasemapSpec = { ...streets, referrerPolicy: "never" };
// @ts-expect-error a street map is the chart's, not its projection's
createChart(element, { marks: [], projection: { type: "mercator", tiles: streets.tiles } });
const _specMap: ChartSpec = { ...portable, basemap: streets };
// Exports' reports list what they leave out whole.
const _layers: readonly OmittedLayer[] | undefined = omissions({ marks: [] }).omittedLayers;
// @ts-expect-error the base map is the one layer left out
const _other: OmittedLayer = "labels";

// A value axis of yAxes, from the package's entry, with a format function.
const rate: NamedYAxisOptions = {
  name: "rate",
  place: { side: "right" },
  format: (value) => `${value * 100}%`,
};
createChart(element, { yAxes: [rate], marks: [line(data, { x: "x", y: "y", axis: "rate" })] });
// @ts-expect-error a value axis goes on the left or the right
createChart(element, { yAxes: [{ name: "rate", place: { side: "top" } }], marks: [] });
