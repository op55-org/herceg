// Compile-time tests: checked by `npm run typecheck`, never executed.

import { time } from "../../src/data/column.ts";
import { col } from "../../src/data/expr.ts";
import type { GeometryInput } from "../../src/data/geometry.ts";
import { table } from "../../src/data/table.ts";
import type {
  InspectedTotal,
  SeriesReference,
  SeriesTooltip,
  TooltipTotal,
  TreeTooltip,
} from "../../src/index.ts";
import { area } from "../../src/marks/area.ts";
import { bar } from "../../src/marks/bar.ts";
import { boxen } from "../../src/marks/boxen.ts";
import { boxplot } from "../../src/marks/boxplot.ts";
import { candlestick } from "../../src/marks/candlestick.ts";
import { custom } from "../../src/marks/custom.ts";
import { dendrogram } from "../../src/marks/dendrogram.ts";
import { errorbar } from "../../src/marks/errorbar.ts";
import { funnel } from "../../src/marks/funnel.ts";
import { gauge } from "../../src/marks/gauge.ts";
import { geopoint } from "../../src/marks/geopoint.ts";
import { graph } from "../../src/marks/graph.ts";
import { heatmap } from "../../src/marks/heatmap.ts";
import { histogram } from "../../src/marks/histogram.ts";
import { line } from "../../src/marks/line.ts";
import { pie } from "../../src/marks/pie.ts";
import { point } from "../../src/marks/point.ts";
import { region } from "../../src/marks/region.ts";
import { rug } from "../../src/marks/rug.ts";
import { rule } from "../../src/marks/rule.ts";
import { sankey } from "../../src/marks/sankey.ts";
import { segment } from "../../src/marks/segment.ts";
import { sunburst } from "../../src/marks/sunburst.ts";
import { text } from "../../src/marks/text.ts";
import { treemap } from "../../src/marks/treemap.ts";
import { violin } from "../../src/marks/violin.ts";
import type {
  AreaSpec,
  BoxPlotInput,
  BoxPlotSpec,
  ContourSpec,
  Dash,
  ErrorBarSpec,
  HeatmapSpec,
  HistogramSpec,
  LineSpec,
  Point3DSpec,
  PointSpec,
  RegionSpec,
  RugSpec,
  RuleSpec,
  SegmentSpec,
  TreemapSpec,
  ViolinSpec,
} from "../../src/spec/spec.ts";

const readings = table({ at: time([0]), cpu: [1], stage: ["a"] });

// Item keys infer number, time, or category fields, on every mark whose items are rows.
point(readings, { x: "at", y: "cpu", itemKey: "cpu" });
point(readings, { x: "at", y: "cpu", itemKey: "stage" });
point(readings, { x: "at", y: "cpu", itemKey: "at" });
line(readings, { x: "at", y: "cpu", itemKey: "stage" });
bar(readings, { x: "stage", y: "cpu", itemKey: "stage" });
rule(readings, { y: "cpu", itemKey: "at" });
// @ts-expect-error the key must be a field of the table
point(readings, { x: "at", y: "cpu", itemKey: "missing" });
// @ts-expect-error a histogram's items are its bins, named by their intervals
histogram(readings, { x: "cpu", itemKey: "stage" });

// A point's color is a field or a CSS color, as a line's is.
point(readings, { x: "at", y: "cpu", color: "#ff00ff" });
point(readings, { x: "at", y: "cpu", color: "tomato" });
point(readings, { x: "at", y: "cpu", color: "stage" });
// @ts-expect-error neither a field of the table nor a color
point(readings, { x: "at", y: "cpu", color: "stgae" });
// Map points' too.
geopoint(readings, { longitude: "cpu", latitude: "cpu", color: "tomato" });
geopoint(readings, { longitude: "cpu", latitude: "cpu", color: "stage" });
// @ts-expect-error neither a field of the table nor a color
geopoint(readings, { longitude: "cpu", latitude: "cpu", color: "stgae" });

// Lines and areas take `where` (rows left out as gaps); other marks do not:
// a field's display says its missing values are expected (`expectMissing`).
line(readings, { x: "at", y: "cpu", where: col("cpu").isMissing().not() });
area(readings, { x: "at", y: "cpu", where: col("cpu").isMissing().not() });
// @ts-expect-error bars take no `where`
bar(readings, { x: "stage", y: "cpu", where: col("cpu").isMissing().not() });
// @ts-expect-error heatmaps take no `where`
heatmap(readings, { x: "at", y: "stage", color: "cpu", where: col("cpu").isMissing().not() });

// Tooltip fields are fields of the mark's table, of any kind but shapes, and
// only marks whose points are rows take them.
line(readings, {
  x: "at",
  y: "cpu",
  tooltip: { fields: ["stage", { field: "cpu", label: "CPU", format: { style: "percent" } }] },
});
// @ts-expect-error a tooltip field must be a field of the table
line(readings, { x: "at", y: "cpu", tooltip: { fields: ["cpuu"] } });
// @ts-expect-error entries name their field
bar(readings, { x: "stage", y: "cpu", tooltip: { fields: [{ label: "CPU" }] } });
// @ts-expect-error histogram bins summarize rows, so they have no fields to show
histogram(readings, { x: "cpu", tooltip: { fields: ["stage"] } });

// A tooltip's heading: parts of the mark's fields; none is the chart's choice.
custom(readings, {
  x: "at",
  y: "cpu",
  tooltip: { heading: [{ field: "stage", style: { fontWeight: 600 } }, " ", { value: true }] },
  draw: () => {},
});
// @ts-expect-error a part's field must be a field of the table
line(readings, { x: "at", y: "cpu", tooltip: { heading: [{ field: "stg" }] } });
// @ts-expect-error no heading is the chart's choice, not a mark's
line(readings, { x: "at", y: "cpu", tooltip: { heading: false } });

// Marks that summarize rows write what an item says of itself: its measures are its mark's.
violin(readings, {
  x: "stage",
  y: "cpu",
  tooltip: { heading: [{ field: "stage" }], content: [{ measure: "median" }, { measure: "min" }] },
});
// @ts-expect-error a violin's ends are min and max
violin(readings, { x: "stage", y: "cpu", tooltip: { content: [{ measure: "low" }] } });
// @ts-expect-error a line's points are rows, with no measures
line(readings, { x: "at", y: "cpu", tooltip: { content: [{ measure: "count" }] } });

// A tree node's levels are a part of trees' tooltips alone.
sunburst(readings, {
  path: ["stage"],
  value: "cpu",
  tooltip: { content: ["all/", { path: true, separator: "/" }], heading: [{ path: true }] },
});
treemap(readings, { path: ["stage"], value: "cpu", tooltip: { content: [{ path: true }] } });
// @ts-expect-error only trees' nodes have levels
line(readings, { x: "at", y: "cpu", tooltip: { content: [{ path: true }] } });
treemap(readings, {
  path: ["stage"],
  labels: { content: [{ field: "stage", level: 1 }, { value: true }] },
  tooltip: {
    content: [
      { field: "stage", level: 1 },
      { path: true, level: 2 },
    ],
  },
});
// @ts-expect-error only treemaps', sunbursts', and trees' nodes have levels
line(readings, { x: "at", y: "cpu", tooltip: { content: [{ field: "stage", level: 1 }] } });
// @ts-expect-error only trees' nodes have levels
pie(readings, { category: "stage", value: "cpu", tooltip: { heading: [{ path: true }] } });
sunburst(readings, {
  path: ["stage"],
  value: "cpu",
  // @ts-expect-error a separator is text
  tooltip: { content: [{ path: true, separator: 1 }] },
});
treemap(readings, {
  path: ["stage"],
  value: "cpu",
  // @ts-expect-error a path is written by its levels' displays, in no format
  tooltip: { content: [{ path: true, format: { number: ".1f" } }] },
});

// A reading's total: series marks of numbers, in a number format.
line(readings, { x: "at", y: "cpu", tooltip: { total: true } });
// The public entry names the tooltips and the totals inspections carry.
const lineTooltip: SeriesTooltip<{ cpu: "number" }> = { total: { label: "All" } };
const treeTooltip: TreeTooltip<{ size: "number" }> = { content: [{ path: true }] };
const asked: TooltipTotal = true;
const read = (total: InspectedTotal): number => total.value;
void [lineTooltip, treeTooltip, asked, read];
area(readings, { x: "at", y: "cpu", stack: true, tooltip: { total: { label: "All" } } });
bar(readings, { x: "stage", y: "cpu", tooltip: { total: { format: { number: ",.1f" } } } });
point(readings, { x: "at", y: "cpu", tooltip: { total: true } });
custom(readings, { x: "at", y: "cpu", tooltip: { total: true }, draw: () => {} });
// @ts-expect-error totals are numbers
line(readings, { x: "at", y: "cpu", tooltip: { total: { format: { time: "%H" } } } });
// @ts-expect-error a band's points are ranges, which have no total
area(readings, { x: "at", y1: "cpu", y2: "cpu", tooltip: { total: true } });
// @ts-expect-error a pie reads one slice at a time
pie(readings, { category: "stage", value: "cpu", tooltip: { total: true } });
// @ts-expect-error no total is false: leave it out
line(readings, { x: "at", y: "cpu", tooltip: { total: false } });
// @ts-expect-error a histogram does not total its bins
histogram(readings, { x: "cpu", tooltip: { total: true } });

// Gauges show, and funnels sum, numbers: not times or categories.
gauge(readings, { value: "cpu" });
// @ts-expect-error times are not numbers
gauge(readings, { value: "at" });
// @ts-expect-error categories are not numbers
gauge(readings, { value: "stage" });
funnel(readings, { category: "stage", value: "cpu" });
// @ts-expect-error times are not numbers
funnel(readings, { category: "stage", value: "at" });

// Networks: link ends are categories of the links table; node fields belong
// to the nodes table, and need it.
const talks = table({ from: ["a"], to: ["b"], messages: [1] });
const people = table({ name: ["a"], team: ["x"], followers: [1] });
graph(talks, { source: "from", target: "to", value: "messages" });
graph(talks, { source: "from", target: "to", nodes: people, node: "name", color: "team" });
graph(talks, { source: "from", target: "to", nodes: people, node: "name", size: "followers" });
// @ts-expect-error numbers are not node names
graph(talks, { source: "messages", target: "to" });
// @ts-expect-error "from" is a field of the links, not the nodes
graph(talks, { source: "from", target: "to", nodes: people, node: "from" });
// @ts-expect-error categories do not size nodes
graph(talks, { source: "from", target: "to", nodes: people, node: "name", size: "team" });
// @ts-expect-error groups are a field of a nodes table
graph(talks, { source: "from", target: "to", color: "from" });
// @ts-expect-error a nodes table needs the field naming its nodes
graph(talks, { source: "from", target: "to", nodes: people });
// `tooltip` reads the links, and `nodeTooltip` the nodes, whose sums are measures.
graph(talks, {
  source: "from",
  target: "to",
  tooltip: { fields: ["messages"], content: [{ field: "from" }] },
  nodes: people,
  node: "name",
  nodeTooltip: { fields: ["team"], content: [{ field: "team" }, { measure: "total" }] },
});
// @ts-expect-error "followers" is a field of the nodes, not the links
graph(talks, { source: "from", target: "to", tooltip: { fields: ["followers"] } });
// @ts-expect-error without a nodes table, nodes have no fields
graph(talks, { source: "from", target: "to", nodeTooltip: { content: [{ field: "from" }] } });
// @ts-expect-error nodes have no median
graph(talks, { source: "from", target: "to", nodeTooltip: { content: [{ measure: "median" }] } });
// @ts-expect-error a link has no measures
graph(talks, { source: "from", target: "to", tooltip: { content: [{ measure: "total" }] } });
// Layouts by name, or with their own options.
graph(talks, { source: "from", target: "to", layout: "circular" });
graph(talks, { source: "from", target: "to", layout: { type: "force", settle: false } });
graph(talks, { source: "from", target: "to", layout: { type: "circular", sort: "name" } });
graph(talks, { source: "from", target: "to", layout: { type: "layered", direction: "right" } });
// @ts-expect-error a circle does not settle
graph(talks, { source: "from", target: "to", layout: { type: "circular", settle: true } });
// @ts-expect-error layers go down, right, up, or left
graph(talks, { source: "from", target: "to", layout: { type: "layered", direction: "around" } });
// @ts-expect-error no such layout
graph(talks, { source: "from", target: "to", layout: "tree" });

// Forms of a mark that exclude each other cannot be mixed.
const band = table({ x: [0], low: [1], high: [2] });
area(band, { x: "x", y: "low" });
area(band, { x: "x", y1: "low", y2: "high" });
// @ts-expect-error an area is filled to y or between y1 and y2, not both
area(band, { x: "x", y: "low", y1: "low", y2: "high" });
// @ts-expect-error bands do not stack
area(band, { x: "x", y1: "low", y2: "high", stack: true });
// Areas of a series field stack too, zero or interpolated where a series has no row.
bar(readings, { x: "stage", y: "cpu", stack: "fill" });
area(readings, { x: "at", y: "cpu", stack: { offset: "wiggle", order: "inside-out" } });
area(readings, { x: "cpu", y: "at", orient: "y", stack: "center" });
// @ts-expect-error stream offsets belong to areas
bar(readings, { x: "stage", y: "cpu", stack: "center" });
// Bars' labels stand `offset` pixels from the edge they are attached at; centered ones take none.
bar(readings, { x: "stage", y: "cpu", labels: { place: { outside: false, offset: 6 } } });
bar(readings, { x: "stage", y: "cpu", labels: { place: { attachment: "start", offset: 0 } } });
bar(readings, {
  x: "stage",
  y: "cpu",
  labels: { place: { attachment: "center", outside: false } },
});
// @ts-expect-error a centered label stands at its bar's middle: no offset
bar(readings, { x: "stage", y: "cpu", labels: { place: { attachment: "center", offset: 6 } } });
// @ts-expect-error an offset is pixels
bar(readings, { x: "stage", y: "cpu", labels: { place: { offset: "6px" } } });
// @ts-expect-error bands do not have a stack order
area(band, { x: "x", y1: "low", y2: "high", stackOrder: "inside-out" });
const money = table({ month: ["Jan"], revenue: [1], cost: [2], region: ["North"] });
// Value fields split by a series field: a series per pair, stacked apart by a part.
bar(money, { x: "month", y: ["revenue", "cost"], series: "region", stack: { groupBy: "field" } });
bar(money, { x: "month", y: ["revenue", "cost"], series: "region", stack: { offset: "fill" } });
area(money, { x: "month", y: ["revenue", "cost"], series: "region", stack: { groupBy: "series" } });
line(money, {
  x: "month",
  y: ["revenue", "cost"],
  series: "region",
  encode: { color: { seriesPart: "field" } },
});
// @ts-expect-error a stack is of a value field or a series value
bar(money, { x: "month", y: ["revenue", "cost"], series: "region", stack: { groupBy: "region" } });
// @ts-expect-error bars stack at their positions: no order
bar(money, { x: "month", y: "revenue", stack: { order: "inside-out" } });
// @ts-expect-error a part of pairs colors only
line(money, { x: "month", y: "revenue", encode: { dash: { seriesPart: "field" } } });
({ mark: "money", series: { field: "cost", value: "North" } }) satisfies SeriesReference;
// @ts-expect-error a pair names its value field and series value
({ mark: "money", series: { field: "cost" } }) satisfies SeriesReference;
const usage = table({ t: [0], cpu: [1], host: ["a"] });
area(usage, { x: "t", y: "cpu", series: "host", stack: true });
area(usage, { x: "t", y: "cpu", series: "host", stack: { gaps: "interpolate" } });
// @ts-expect-error gaps are zero or interpolated
area(usage, { x: "t", y: "cpu", series: "host", stack: { gaps: "linear" } });
// @ts-expect-error bands have no gaps to fill
area(band, { x: "x", y1: "low", y2: "high", stackGaps: "zero" });
errorbar(band, { x: "x", y1: "low", y2: "high" });
// @ts-expect-error vertical error bars have no x range
errorbar(band, { x: "x", y1: "low", y2: "high", x1: "low" });
// @ts-expect-error an error bar's ends are two fields or a center and an error
errorbar(band, { x: "x", y: "low", yError: "high", y1: "low" });
rule({ x: 1 });
rule({ y: 1 });
// Rules and regions at a field's thresholds, its table by name or itself.
rule({ y: { thresholds: "cpu" }, dash: "--", contributeDomain: true });
rule({ x: { thresholds: "cpu", table: readings } });
region({ y: { thresholds: "cpu", table: "readings" }, fillOpacity: 0.12 });
region({ x: { thresholds: "cpu" }, y1: 0, y2: 1 });
// @ts-expect-error a range along the other axis has both ends
region({ y: { thresholds: "cpu" }, x1: 0 });
// @ts-expect-error a range along the other axis has both ends
region({ x: { thresholds: "cpu" }, y2: 1 });
// @ts-expect-error bands at thresholds along y take no y range
region({ y: { thresholds: "cpu" }, y1: 0, y2: 1 });
// @ts-expect-error bands at thresholds go along x or along y
region({ x: { thresholds: "cpu" }, y: { thresholds: "cpu" } });
// @ts-expect-error rules at thresholds stand for steps, not a table's rows
rule(readings, { y: { thresholds: "cpu" } });
// @ts-expect-error a place at thresholds names a field
rule({ y: { thresholds: 3 } });
// @ts-expect-error a rule needs a position
rule({});
// @ts-expect-error a rule is vertical or horizontal
rule({ x: 1, y: 1 });
region({ x1: 0, x2: 1 });
region({ y1: 0, y2: 1 });
region({ x1: 0, x2: 1, y1: 0, y2: 1 });
// @ts-expect-error a region needs both ends of a range
region({ x1: 0 });
// @ts-expect-error a region needs a range
region({});

// Shapes are for maps: they place nothing along an axis.
declare const shapes: GeometryInput;
const regions = table({ shape: shapes, name: ["a"], sales: [1] });
bar(regions, { x: "name", y: "sales" });
// @ts-expect-error geometry cannot name items
point(regions, { x: "sales", y: "sales", itemKey: "shape" });
// @ts-expect-error geometry is not a bar position
bar(regions, { x: "shape", y: "sales" });
// @ts-expect-error geometry is not a heatmap column
heatmap(regions, { x: "shape", y: "name", color: "sales" });
// @ts-expect-error geometry is not a candle position
candlestick(regions, { x: "shape", open: "sales", high: "sales", low: "sales", close: "sales" });
// @ts-expect-error geometry is not an error bar position
errorbar(regions, { x: "shape", y1: "sales", y2: "sales" });
// Nor is a field that may hold geometry.
declare const shapesOrNumbers: GeometryInput | number[];
const either = table({ at: shapesOrNumbers, sales: [1] });
// @ts-expect-error the field may hold geometry
bar(either, { x: "at", y: "sales" });

// Trees are named by a path or by node and parent fields, not both.
const org = table({ team: ["a"], lead: ["b"], group: ["g"], heads: [1], since: time([0]) });
treemap(org, { path: ["group", "team"] });
treemap(org, { node: "team", parent: "lead", value: "heads" });
// @ts-expect-error a tree is named one way
treemap(org, { path: ["group"], node: "team", parent: "lead" });
// @ts-expect-error a tree is named one way
sunburst(org, { path: ["group"], node: "team", parent: "lead" });
// Sizes and shares are numbers, never times.
// @ts-expect-error times do not size nodes
treemap(org, { path: ["group"], value: "since" });
// @ts-expect-error times do not size slices
pie(org, { category: "team", value: "since" });
// @ts-expect-error times do not size flows
sankey(org, { source: "team", target: "lead", value: "since" });
sankey(org, { source: "team", target: "lead", nodeTooltip: { content: [{ measure: "in" }] } });
// @ts-expect-error a Sankey diagram's nodes sum what flows in and out alone
sankey(org, { source: "team", target: "lead", nodeTooltip: { content: [{ measure: "links" }] } });

// Only vertical shapes go on the right axis.
boxplot(readings, { x: "stage", y: "cpu", axis: "right" });
boxplot(readings, { x: "cpu", y: "stage", axis: "left" });
// @ts-expect-error horizontal box plots have their categories on the left axis
boxplot(readings, { x: "cpu", y: "stage", axis: "right" });

// Reusable option values can be readonly.
const dashed = [2, 3] as const;
line(readings, { x: "at", y: "cpu", dash: dashed });
rule({ y: 1, dash: dashed });

for (const dash of ["-", "--", ":", "-."] as const) {
  line(readings, { x: "at", y: "cpu", dash });
  rule({ y: 1, dash });
  custom({
    draw({ path }) {
      path("M0 0L1 1", { dash });
    },
  });
  const lineStyle: LineSpec = { type: "line", x: "at", y: "cpu", dash };
  const ruleStyle: RuleSpec = { type: "rule", y: 1, dash };
  void [lineStyle, ruleStyle];
}
// @ts-expect-error a dash string must be one of the four styles
const unsupportedDash: Dash = "dashed";
void unsupportedDash;

// Portable specs keep the same forms apart.
const ruleSpec: RuleSpec = { type: "rule", y: 1 };
// @ts-expect-error a rule spec needs a position
const ruleWithout: RuleSpec = { type: "rule" };
// @ts-expect-error a region spec needs both ends of a range
const regionHalf: RegionSpec = { type: "region", x1: 0 };
// @ts-expect-error an area spec is filled to y or between y1 and y2
const areaBoth: AreaSpec = { type: "area", x: "x", y: "a", y1: "a", y2: "b" };
// @ts-expect-error an error bar spec has one orientation
const errorBoth: ErrorBarSpec = { type: "errorbar", x: "x", y1: "a", y2: "b", x1: "a" };
// @ts-expect-error a tree spec is named one way
const treeBoth: TreemapSpec = { type: "treemap", path: ["a"], node: "b", parent: "c" };
const cellsBetween: HeatmapSpec = { type: "heatmap", x1: "a", x2: "b", y: "c", color: "v" };
// @ts-expect-error a heatmap spec places cells along each axis
const cellsNowhere: HeatmapSpec = { type: "heatmap", color: "v" };
// @ts-expect-error cells between edges need both of them
const cellsHalf: HeatmapSpec = { type: "heatmap", x1: "a", y: "c", color: "v" };
// @ts-expect-error cells sit at values or between edges along an axis, not both
const cellsBoth: HeatmapSpec = { type: "heatmap", x: "a", x1: "a", x2: "b", y: "c", color: "v" };
// @ts-expect-error heatmaps draw on the left y axis only
const cellsRight: HeatmapSpec = { type: "heatmap", x: "a", y: "c", color: "v", axis: "right" };
// @ts-expect-error contours draw on the left y axis only
const contourRight: ContourSpec = { type: "contour", x: "a", y: "c", color: "v", axis: "right" };
// @ts-expect-error a 3D box draws its marks by depth
const pointsOrdered: Point3DSpec = { type: "point3d", x: "a", y: "b", z: "c", zIndex: 1 };

export {
  areaBoth,
  cellsBetween,
  cellsBoth,
  cellsHalf,
  cellsNowhere,
  cellsRight,
  contourRight,
  errorBoth,
  pointsOrdered,
  regionHalf,
  ruleSpec,
  ruleWithout,
  treeBoth,
};

// A mark's spec is readonly all the way down: give the chart new marks instead.
const drawn = line(readings, { x: "at", y: "cpu", dash: [2, 3] });
// @ts-expect-error specs cannot be edited
drawn.spec.y = "stage";
// @ts-expect-error nor can their arrays
drawn.spec.dash?.push(4);

const boxes = table({
  group: ["a"],
  low: [0],
  q1: [1],
  median: [2],
  q3: [3],
  high: [4],
  count: [20],
});
const boxFields = { low: "low", q1: "q1", median: "median", q3: "q3", high: "high" } as const;
boxplot(boxes, { x: "group", ...boxFields });
boxplot(boxes, { y: "group", ...boxFields, count: "count", notch: true });
boxplot(boxes, { x: "group", y: "median", whiskers: "range", notch: true });
boxplot(boxes, { x: "group", y: "median", whiskers: 2 });
// @ts-expect-error even a partial summary excludes a raw value axis
boxplot(boxes, { x: "group", y: "median", median: "median" });
// @ts-expect-error median alone is not a complete precomputed box
boxplot(boxes, { x: "group", median: "median" });
// @ts-expect-error raw values and statistic fields exclude each other
boxplot(boxes, { x: "group", y: "median", ...boxFields });
// @ts-expect-error precomputed whisker ends forbid a whisker rule
boxplot(boxes, { x: "group", ...boxFields, whiskers: "tukey" });
// @ts-expect-error precomputed notches need count
boxplot(boxes, { x: "group", ...boxFields, notch: true });
// @ts-expect-error statistic fields must be numeric
boxplot(boxes, { x: "group", ...boxFields, low: "group" });
// @ts-expect-error all five statistics are required
boxplot(boxes, { x: "group", low: "low" });
// @ts-expect-error the category field must be categorical
boxplot(boxes, { x: "median", ...boxFields });
// @ts-expect-error horizontal boxes cannot use the right axis
boxplot(boxes, { y: "group", ...boxFields, axis: "right" });
const precomputedBoxSpec: BoxPlotSpec = {
  type: "boxplot",
  x: "group",
  ...boxFields,
  count: "count",
  notch: true,
};
const rawBoxInput: BoxPlotInput = { x: "group", y: "median", notch: true };
const rawBoxSpec: BoxPlotSpec = { type: "boxplot", ...rawBoxInput };
// @ts-expect-error a complete summary cannot also name raw y values
const mixedBoxInput: BoxPlotInput = { x: "group", y: "median", ...boxFields };
// @ts-expect-error median alone is also a statistic: it excludes raw y values
const partialMixedBoxInput: BoxPlotInput = { x: "group", y: "median", median: "median" };
// @ts-expect-error a precomputed box requires all five statistics
const partialBoxInput: BoxPlotInput = { x: "group", median: "median" };
// @ts-expect-error precomputed notches require the observation count field
const noCountBoxInput: BoxPlotInput = { x: "group", ...boxFields, notch: true };
// @ts-expect-error the portable spec also excludes mixed forms
const mixedBoxSpec: BoxPlotSpec = { ...precomputedBoxSpec, y: "median" };
// @ts-expect-error the portable spec requires notch count
const noCountBoxSpec: BoxPlotSpec = { type: "boxplot", x: "group", ...boxFields, notch: true };
void [
  precomputedBoxSpec,
  rawBoxInput,
  rawBoxSpec,
  mixedBoxInput,
  partialMixedBoxInput,
  partialBoxInput,
  noCountBoxInput,
  mixedBoxSpec,
  noCountBoxSpec,
];

const latencies = table({ region: ["eu"], tier: ["free"], ms: [12] });
boxen(latencies, { x: "region", y: "ms", series: "tier", depth: "trustworthy", trustAlpha: 0.1 });
boxen(latencies, { x: "ms", y: "region", depth: 4, widthMethod: "area", outliers: false });
// @ts-expect-error widthMethod takes the supported rules
boxen(latencies, { x: "region", y: "ms", widthMethod: "square" });
// @ts-expect-error depth is a rule or a number of levels
boxen(latencies, { x: "region", y: "ms", depth: "quartiles" });
// @ts-expect-error boxen takes no whiskers
boxen(latencies, { x: "region", y: "ms", whiskers: "tukey" });
// @ts-expect-error series is a category field
boxen(latencies, { x: "region", y: "ms", series: "ms" });

const tips = table({ day: ["thu"], sex: ["f"], tip: [1], low: [0], high: [2] });
bar(tips, { x: "day", y: "tip", series: "sex" });
errorbar(tips, { x: "day", y1: "low", y2: "high", series: "sex", dodge: true });
// A color field splits bars, lines, and areas into series; false splits by neither.
bar(tips, { x: "day", y: "tip", color: "sex" });
bar(tips, { x: "day", y: "tip", color: "sex", series: false });
line(tips, { x: "day", y: "tip", color: "sex", series: false });
area(tips, { x: "day", y1: "low", y2: "high", series: "sex" });
// @ts-expect-error series is a category field or false
bar(tips, { x: "day", y: "tip", series: true });
// @ts-expect-error series is a category field
line(tips, { x: "day", y: "tip", series: "tip" });
// Series named through a scale join marks of other tables.
line(tips, { x: "day", y: "tip", encode: { color: { series: true, scale: "fit" } } });
// @ts-expect-error the series' names go through a named scale
line(tips, { x: "day", y: "tip", encode: { color: { series: true } } });
point(tips, { x: "day", y: "tip", series: "sex", dodge: true, jitter: { width: 0.4, seed: 2 } });
point(tips, { x: "day", y: "tip", jitter: { width: 0.4 } });
// @ts-expect-error jitter takes a width
point(tips, { x: "day", y: "tip", jitter: { seed: 2 } });
// @ts-expect-error jitter is an object, not a width
point(tips, { x: "day", y: "tip", jitter: 0.4 });
// Swarms pack points in their bands, in place of jitter.
point(tips, { x: "day", y: "tip", series: "sex", dodge: true, swarm: true });
// @ts-expect-error a swarm is on or off
point(tips, { x: "day", y: "tip", swarm: 0.5 });

// Lines and areas over categories (dodged like bars) and along y.
line(tips, { x: "day", y: "tip", series: "sex", dodge: true });
line(tips, { x: "tip", y: "day" });
line(tips, { x: ["low", "high"], y: "tip", orient: "y" });
area(tips, { x: "tip", y: "low", orient: "y" });
area(tips, { y: "tip", x1: "low", x2: "high" });
area(tips, { x: "day", y: "tip", series: "sex", stack: true });
// @ts-expect-error several value fields along x need a line along y
line(tips, { x: ["low", "high"], y: "tip" });
// @ts-expect-error along x, y holds numbers
line(tips, { x: "tip", y: "day", orient: "x" });
// @ts-expect-error along y, x holds numbers
line(tips, { x: "day", y: "tip", orient: "y" });
// @ts-expect-error a band along y has no y values
area(tips, { y: "tip", x1: "low", x2: "high", x: "low" });
// @ts-expect-error lines along y use the left axis
line(tips, { x: "tip", y: "low", orient: "y", axis: "right" });

// Histogram position and layout forms exclude each other.
histogram(readings, {
  y: "at",
  bins: [0, 1, 2] as const,
  normalize: "probability",
  commonNorm: true,
  cumulative: true,
  dodge: true,
});
// With x and y both, a 2D histogram's cells, binned along each axis.
histogram(readings, { x: "at", y: "cpu", bins: { x: 20, y: [0, 50, 100] }, normalize: "density" });
// @ts-expect-error 2D histograms count one distribution: no series, stacks, or dodges
histogram(readings, { x: "at", y: "cpu", stack: true });
// @ts-expect-error per-axis bins are for 2D histograms
histogram(readings, { x: "at", bins: { x: 10 } });
// @ts-expect-error color ramps color 2D histograms' cells; bars take fill
histogram(readings, { x: "at", colors: ["#000000", "#ffffff"] });
// @ts-expect-error the binned axis is required
histogram(readings, { bins: 10 });
// @ts-expect-error binned fields must be numeric or time
histogram(readings, { y: "stage" });
// @ts-expect-error horizontal histograms cannot use the right axis
histogram(readings, { y: "cpu", axis: "right" });
// @ts-expect-error dodge and stack exclude each other
histogram(readings, { x: "at", stack: true, dodge: true });
// Weights, filled stacks, steps, and frequencies.
histogram(usage, {
  x: "cpu",
  series: "host",
  weight: "cpu",
  stack: "fill",
  element: "step",
  normalize: "frequency",
});
// @ts-expect-error weights are number fields
histogram(usage, { x: "cpu", weight: "host" });
// @ts-expect-error a filled stack is not dodged
histogram(usage, { x: "cpu", series: "host", stack: "fill", dodge: true });
// @ts-expect-error bins are drawn as bars, steps, or polygons
histogram(usage, { x: "cpu", element: "line" });

export const horizontalHistogramSpec: HistogramSpec = { type: "histogram", y: "v", dodge: true };
export const cellHistogramSpec: HistogramSpec = { type: "histogram", x: "v", y: "w", bins: 30 };
export const invalidHistogramSpec: HistogramSpec = {
  type: "histogram",
  x: "v",
  y: "v",
  // @ts-expect-error the spec's 2D form takes no series
  series: "s",
};
// @ts-expect-error the spec excludes stack with dodge
export const stackedDodgeSpec: HistogramSpec = {
  type: "histogram",
  x: "v",
  stack: true,
  dodge: true,
};
// @ts-expect-error the spec excludes right horizontal axes
export const rightHistogramSpec: HistogramSpec = { type: "histogram", y: "v", axis: "right" };
// Linkage child ids and heights are number fields, never categories or times.

const linkage = table({ first: [0], second: [1], height: [2], label: ["a"], timestamp: time([0]) });
dendrogram(linkage, {
  first: "first",
  second: "second",
  height: "height",
  leaves: ["a", "b"],
  side: "right",
});
// @ts-expect-error child ids must be number fields
dendrogram(linkage, { first: "label", second: "second", height: "height", leaves: ["a", "b"] });
// @ts-expect-error merge heights cannot be time fields
dendrogram(linkage, { first: "first", second: "second", height: "timestamp", leaves: ["a", "b"] });
// @ts-expect-error fields must exist
dendrogram(linkage, { first: "first", second: "missing", height: "height", leaves: ["a", "b"] });
// @ts-expect-error leaves are string category labels
dendrogram(linkage, { first: "first", second: "second", height: "height", leaves: [1, 2] });
dendrogram(linkage, {
  first: "first",
  second: "second",
  height: "height",
  leaves: ["a", "b"],
  // @ts-expect-error height is plot-relative, with no axis option
  axis: "right",
});
rug(readings, { x: "at", side: "top" });
rug(readings, { y: "cpu", side: "right" });
// @ts-expect-error exactly one observed axis
rug(readings, { x: "at", y: "cpu" });
// @ts-expect-error an observed axis is required
rug(readings, {});
// @ts-expect-error numeric or time observations only
rug(readings, { x: "stage" });
// @ts-expect-error category series only
rug(readings, { x: "at", series: "cpu" });
// @ts-expect-error x ticks stand at bottom or top
rug(readings, { x: "at", side: "right" });
// @ts-expect-error y rugs cannot use the right value axis
rug(readings, { y: "cpu", axis: "right" });
// Segments: a field or a pair of number or time fields on each axis, widths in pixels or
// channels, caps of their own.
const forecasts = table({ id: ["F-1"], start: [1], end: [4], at: time([0]), c: [0.5] });
segment(forecasts, {
  x: ["start", "end"],
  y: "id",
  color: "id",
  itemKey: "id",
  width: { from: { field: "c", scale: "widths" }, to: 1 },
  caps: { from: { dot: { radius: 3 } }, to: { arrow: { length: 10, width: 8 } } },
  encode: { opacity: { field: "c", scale: "fade" }, color: { value: "#ff0000" } },
  tooltip: { heading: [{ field: "id" }], fields: ["c"] },
});
segment(forecasts, { x: ["at", "at"], y: ["start", "end"], width: 2, caps: { to: "arrow" } });
segment(forecasts, { x: "start", y: ["start", "end"], color: "tomato" });
// Shares of the band, and caps of each row's own.
segment(forecasts, {
  x: ["start", "end"],
  y: "id",
  width: { band: 0.7, max: 28 },
  caps: {
    from: { field: "id", scale: { type: "identity" } },
    // biome-ignore lint/suspicious/noThenProperty: a condition's branch, as specs name it.
    to: [{ condition: { when: col("c").gt(0), then: { arrow: { width: { band: 1 } } } } }],
  },
});
// @ts-expect-error a field gives a cap through a scale
segment(forecasts, { x: ["start", "end"], y: "id", caps: { to: { field: "id" } } });
// @ts-expect-error numbers give no caps
segment(forecasts, { x: ["start", "end"], y: "id", caps: { to: { field: "c", scale: "widths" } } });
// @ts-expect-error Type '"triangle"' is not assignable to type 'SegmentCap | undefined'.
segment(forecasts, { x: ["start", "end"], y: "id", caps: { to: "triangle" } });
// @ts-expect-error a pair's fields are numbers or times; a category stands alone
segment(forecasts, { x: ["start", "id"], y: "id" });
// @ts-expect-error a pair is two fields
segment(forecasts, { x: ["start", "end", "c"], y: "id" });
// @ts-expect-error a segment's points are ranges, which have no total
segment(forecasts, { x: ["start", "end"], y: "id", tooltip: { total: true } });
// @ts-expect-error widths are each row's: not the series' names
segment(forecasts, { x: ["start", "end"], y: "id", width: { series: true, scale: "widths" } });
// @ts-expect-error a width is pixels or a channel, not a field's name
segment(forecasts, { x: ["start", "end"], y: "id", width: "c" });
// @ts-expect-error both ends of a taper
segment(forecasts, { x: ["start", "end"], y: "id", width: { from: 2 } });
// @ts-expect-error a portable segment spec places it on both axes
const segmentMissing: SegmentSpec = { type: "segment", x: ["a", "b"] };

// @ts-expect-error a portable rug spec needs one axis
const rugMissing: RugSpec = { type: "rug" };
// @ts-expect-error a portable rug spec cannot have two axes
const rugBoth: RugSpec = { type: "rug", x: "at", y: "cpu" };

export { rugBoth, rugMissing, segmentMissing };

violin(readings, { x: "stage", y: "cpu", series: "stage", split: true, inner: "quartiles" });
violin(readings, { x: "cpu", y: "stage", inner: "none" });
// @ts-expect-error split is boolean
violin(readings, { x: "stage", y: "cpu", split: "true" });
// @ts-expect-error inner takes only the supported interiors
violin(readings, { x: "stage", y: "cpu", inner: "points" });
// @ts-expect-error a series field is categorical
violin(readings, { x: "stage", y: "cpu", series: "cpu", split: true });
const splitViolinSpec: ViolinSpec = {
  type: "violin",
  x: "g",
  y: "v",
  series: "s",
  split: true,
  inner: "quartiles",
};
void splitViolinSpec;

// Heatmaps: cells at x and y, placed along number and time axes, a step
// wide, or banded; or the days of a time field as a calendar.
const days = table({ day: time([0, 86_400_000]), hour: [0, 1], host: ["a", "b"], n: [1, 2] });
heatmap(days, { x: "hour", y: "host", color: "n", xStep: 1 });
heatmap(days, { x: "hour", y: "day", color: "n", xBanded: true, yStep: 3_600_000 });
heatmap(days, { date: "day", color: "n", calendar: "months" });
heatmap(days, { date: "day", color: "n", weekStart: "sun" });
// @ts-expect-error a step is for cells along an axis, not bands
heatmap(days, { x: "hour", y: "host", color: "n", xStep: 1, xBanded: true });
// @ts-expect-error a calendar places its date itself
heatmap(days, { date: "day", x: "hour", color: "n" });
// @ts-expect-error a calendar's date is a time field
heatmap(days, { date: "hour", color: "n" });
// @ts-expect-error calendars are by weeks or months
heatmap(days, { date: "day", color: "n", calendar: "years" });
// @ts-expect-error a heatmap needs x and y, or a date
heatmap(days, { x: "hour", color: "n" });

// Points' channels: a number field through the channel's own mapping, or
// read as outputs through an identity scale; categories through a scale.
const dots = table({ at: [0, 1], cpu: [1, 2], stage: ["a", "b"], paint: ["red", "blue"] });
point(dots, { x: "at", y: "cpu", color: { field: "cpu" } });
point(dots, { x: "at", y: "cpu", size: { field: "cpu" }, fillOpacity: { field: "cpu" } });
point(dots, { x: "at", y: "cpu", color: { field: "paint", scale: { type: "identity" } } });
point(dots, { x: "at", y: "cpu", color: { field: "stage", scale: "stages" } });
point(dots, { x: "at", y: "cpu", encode: { color: { field: "cpu" }, size: { field: "cpu" } } });
// A number field's values as widths through an identity scale of the chart's.
line(dots, { x: "at", y: "cpu", encode: { strokeWidth: { field: "cpu", scale: "raw" } } });
// A number field without a scale takes the colors the chart's field displays give it.
line(dots, { x: "at", y: "cpu", encode: { color: { field: "cpu" } } });
// @ts-expect-error widths read a number field through a channel scale; display colors are colors
line(dots, { x: "at", y: "cpu", encode: { strokeWidth: { field: "cpu" } } });
// @ts-expect-error sizes map number fields
point(dots, { x: "at", y: "cpu", size: { field: "stage", scale: { type: "identity" } } });

// Labels following series: parts of one kind each; an edge only on areas' bands.
line(dots, {
  x: "at",
  y: "cpu",
  labels: { at: "last", content: [{ series: true }, ": ", { value: true }] },
});
// @ts-expect-error a part reads a field or the value, not both
line(dots, { x: "at", y: "cpu", labels: { at: "last", content: [{ field: "cpu", value: true }] } });
// @ts-expect-error a line's labels follow the line
line(dots, { x: "at", y: "cpu", labels: { at: "last", edge: "y1" } });
// The portable spec alike: an edge is a band's.
({
  type: "line",
  x: "at",
  y: "cpu",
  // @ts-expect-error a line's labels follow the line
  labels: { at: "last", edge: "y1" },
}) satisfies LineSpec;
({
  type: "area",
  x: "at",
  y1: "cpu",
  y2: "cpu",
  labels: { at: "last", edge: "y2" },
}) satisfies AreaSpec;

// Text following a mark's series reads that mark's fields, and has no table of its own.
text({
  from: { mark: "m", at: "last" },
  label: { content: [{ field: "cpu" }, " ", { value: true }] },
});
text({ from: { mark: "m", at: "last" }, label: "peak" });
// @ts-expect-error text at a constant place has no fields to read
text({ x: 1, y: 2, label: { field: "cpu" } });
// @ts-expect-error following text takes no table of its own
text(dots, { from: { mark: "m", at: "last" }, label: "peak" });
// @ts-expect-error a label is one of text, field, and content
text({ from: { mark: "m", at: "last" }, label: {} });
// @ts-expect-error a label is one of text, field, and content
text({ from: { mark: "m", at: "last" }, label: { text: "a", field: "b" } });
// @ts-expect-error following text keeps apart across marks with series labels, in no group
text({ from: { mark: "m", at: "last" }, label: { text: "a", overlapGroup: "events" } });
text({ from: { mark: "m", at: "last" }, label: { text: "a", leader: true, priority: 1 } });

// Values as coordinates read number or time fields, as fields do.
line(dots, { x: "at", y: { field: "cpu", offset: 2 } });
// @ts-expect-error a line's values are numbers or times
line(dots, { x: "at", orient: "x", y: { field: "stage" } });
// @ts-expect-error a band's edges alike
area(dots, { x: "at", y1: { field: "stage" }, y2: "cpu" });
// @ts-expect-error error bars' ends alike
errorbar(dots, { x: "at", y1: { field: "stage" }, y2: "cpu" });

// Bars' centers as coordinates: a category y's field makes them horizontal.
bar(dots, { x: "cpu", y: { field: "stage", offset: 2 } });
bar(dots, { x: { fraction: { field: "cpu" } }, y: "cpu" });
// @ts-expect-error horizontal bars' centers are categories
bar(dots, { x: "cpu", y: { fraction: 0.5 } });
// @ts-expect-error a constant radius, or a size channel's areas
point(dots, { x: "at", y: "cpu", radius: 4, encode: { size: { field: "cpu" } } });
// One size channel, as size or encode.size, whose scale gives the areas.
point(dots, { x: "at", y: "cpu", encode: { size: { field: "cpu" } } });
// @ts-expect-error a size channel's scale gives its areas, not radiusRange
point(dots, { x: "at", y: "cpu", radiusRange: [2, 8], encode: { size: { field: "cpu" } } });
// @ts-expect-error one size channel
point(dots, { x: "at", y: "cpu", size: "cpu", encode: { size: { field: "cpu" } } });
const radiusAndChannel = { radius: 4, encode: { size: { field: "cpu" } } };
// @ts-expect-error the spec alike: a constant radius, or a size channel's areas
({ type: "point", x: "at", y: "cpu", ...radiusAndChannel }) satisfies PointSpec;
({ type: "point", x: "at", y: "cpu", encode: { size: { field: "cpu" } } }) satisfies PointSpec;

// Bars stand on any y with orient "y" (ranks), their lengths numbers along x.
bar(dots, { x: "cpu", y: "at", orient: "y" });
bar(dots, { x: ["cpu", "at"], y: "at", orient: "y", stack: true });
// @ts-expect-error bars along y measure numbers
bar(dots, { x: "stage", y: "at", orient: "y" });
// @ts-expect-error bars along x stand on x whatever y is, and measure numbers along y
bar(dots, { x: "at", y: "stage", orient: "x" });

// Marks placed by a layout mark's items: names, or category fields of their table.
text(dots, {
  from: { mark: "cells", item: [{ field: "stage" }], at: "top-left", offset: { x: 3, y: -16 } },
  label: { field: "stage" },
});
rule(dots, { x: { item: { mark: "cells", item: [{ field: "stage" }] }, at: "start" } });
rule({ x: { item: { mark: "cells", item: ["a"] }, at: "end", offset: -2 } });
region(dots, {
  x1: { item: { mark: "cells", item: ["a", { field: "stage" }] } },
  x2: { item: { mark: "cells", item: ["a", { field: "stage" }] }, at: "end" },
});
// @ts-expect-error items' names are category fields
rule(dots, { x: { item: { mark: "cells", item: [{ field: "cpu" }] } } });
rule(dots, {
  y: { px: 4 },
  span: [{ item: { mark: "cells", item: [{ field: "stage" }] } }, { px: 100 }],
});
rule(dots, {
  y: { px: 4 },
  // @ts-expect-error in spans too
  span: [{ item: { mark: "cells", item: [{ field: "cpu" }] } }, { px: 100 }],
});
rule({
  y: { px: 4 },
  // @ts-expect-error a rule without a table reads no fields
  span: [{ item: { mark: "cells", item: [{ field: "stage" }] } }, { px: 100 }],
});
// @ts-expect-error text follows a box's corners, edges' middles, or center
text(dots, { from: { mark: "cells", item: ["a"], at: "top-start" }, label: "x" });
// @ts-expect-error places along an item's box are its start, center, or end
rule({ x: { item: { mark: "cells", item: ["a"] }, at: "middle" } });
// Custom marks read items as drawn.
custom({
  draw(context) {
    for (const { box, names } of context.items("cells"))
      if (names.length === 1) context.rect(box.x, box.y, box.width, 2);
  },
});
// Labels outside the plot that keep room in their track take a room: fixed, or bounds.
const metrics = table({ t: [0], p50: [1], p99: [2] });
line(metrics, {
  x: "t",
  y: ["p50", "p99"],
  labels: { at: "visible-end", place: { outside: true, offset: 8, room: 64 }, leader: true },
});
line(metrics, {
  x: "t",
  y: "p50",
  labels: { at: "last", place: { outside: true, room: { min: 60 } } },
});
area(metrics, {
  x: "t",
  y: "p50",
  labels: { at: "last", place: { outside: true, reserve: true, room: 40 } },
});
line(metrics, { id: "m", x: "t", y: "p50" });
text({
  from: { mark: "m", at: "last" },
  label: { text: "now", place: { outside: true, room: 40 } },
});
rule({ y: 1, label: { text: "SLO", place: { outside: true, attachment: "start", room: 50 } } });
line(metrics, {
  x: "t",
  y: "p50",
  // @ts-expect-error labels that keep no room take none
  labels: { at: "last", place: { outside: true, reserve: false, room: 72 } },
});
// @ts-expect-error labels inside the plot take no room
line(metrics, { x: "t", y: "p50", labels: { at: "last", place: { room: 72 } } });
// @ts-expect-error labels inside the plot take no room
line(metrics, { x: "t", y: "p50", labels: { at: "last", place: { outside: false, room: 72 } } });
text({
  from: { mark: "m", at: "last" },
  // @ts-expect-error labels that keep no room take none
  label: { text: "now", place: { outside: true, reserve: false, room: 4 } },
});
// @ts-expect-error a region's labels stand in it, where no track is kept
region({ y1: 0, y2: 1, label: { text: "Budget", place: { outside: true, room: 64 } } });
// @ts-expect-error a room is pixels, or bounds
line(metrics, { x: "t", y: "p50", labels: { at: "last", place: { outside: true, room: "64px" } } });
// A mark's label takes "baseline": text, rules', regions', and series' labels.
text({
  x: 0,
  y: 1,
  label: { text: "Peak", style: { verticalAlign: "baseline", lineHeight: 1.2 } },
});
rule({ y: 1, label: { text: "SLO", style: { verticalAlign: "baseline" } } });
region({ y1: 0, y2: 1, label: { text: "Budget", style: { verticalAlign: "baseline" } } });
line(metrics, { x: "t", y: "p50", labels: { at: "last", style: { verticalAlign: "baseline" } } });
area(metrics, { x: "t", y: "p50", labels: { at: "last", style: { verticalAlign: "baseline" } } });
text({
  from: { mark: "m", at: "last" },
  label: { text: "now", style: { verticalAlign: "baseline" } },
});
// @ts-expect-error "alphabetic" is no alignment: top, middle, bottom, or baseline
text({ x: 0, y: 1, label: { text: "Peak", style: { verticalAlign: "alphabetic" } } });
// @ts-expect-error bars' labels fit their bars, placed by no point
bar(metrics, { x: "t", y: "p50", labels: { style: { verticalAlign: "baseline" } } });
