# herceg

Framework-independent charts for analytics applications: columnar data,
streaming updates, level-of-detail rendering, SVG, Canvas, and WebGL
output, and SVG, image, and PDF export. React, Vue, and Svelte components
and a Python package sit on the same engine.

> Early development; not yet published to npm. Build it from a checkout
> ([Install](https://github.com/op55-org/herceg/blob/main/docs/guide/getting-started.md#install)). The API may change
> before the first release.

## Quick start

```ts
import { createChart, line, rule, table, time } from "herceg";

const metrics = table({
  time: time(timestamps), // Float64Array of epoch ms, Date[], or ISO 8601 strings
  p50: p50Latency, // Float64Array or number[]
  p99: p99Latency,
});

const chart = createChart(document.querySelector("#latency")!, {
  title: "Request latency",
  marks: [line(metrics, { x: "time", y: ["p50", "p99"] }), rule({ y: 250, label: "SLO" })],
  y: { title: "ms" },
  interaction: { zoom: "x" },
});

metrics.appendRow({ time: Date.now(), p50: 120, p99: 300 }); // drawn on the next frame
```

Field names are checked against the table at compile time: `y` accepts
number and time fields, `series` category fields.

## More examples

```ts
import {
  bar, col, createChart, groupRows, heatmap, line, lineage, mean, point,
  rowSelection, rowView, selectionStore,
} from "herceg";

bar(sales, { x: "region", y: ["q1", "q2"] }); // grouped bars
point(cars, { x: "weight", y: "mpg", color: "origin", size: "power" });
heatmap(load, { x: "hour", y: "host", color: "cpu" });

// Colors tried in order: the three slowest red, then those erring amber, else their tier's.
bar(services, { x: "service", y: "p99", encode: { color: [
  { condition: { when: { top: 3, field: "p99" }, then: "#c62828" } },
  { condition: { when: col("errors").gt(0.05), then: "#ff9800" } },
  { field: "tier" },
] } });

// Fields named, their values written, and their steps colored once, for every surface.
createChart(c, {
  fields: { p99: { label: "99th percentile", format: { duration: "millisecond" },
    thresholds: { steps: [{ value: 500, color: "#c62828" }] } } },
  marks: [line(metrics, { x: "time", y: "p99" }), rule({ y: { thresholds: "p99" } })],
});

// Each series named at its last row in view as rows stream in, its leader in its line's color,
// and the brush in the product's colors, the theme's brush role.
createChart(d, {
  marks: [line(metrics, { x: "time", y: ["p50", "p99"],
    labels: { at: "visible-end", place: { outside: true }, leader: true } })],
  interaction: { brush: "x" },
  theme: { style: { brush: { fill: "#4c78a8", fillOpacity: 0.2 } } },
});

// Brushing one chart highlights the same rows in another, here one bar per origin.
const focus = selectionStore(cars);
createChart(a, { marks: [point(cars, { x: "weight", y: "mpg" })], interaction: { brush: "xy" },
  rowSelection: rowSelection({ store: focus, channel: "focus" }) });
const origins = groupRows(rowView(cars), { by: ["origin"], ops: { mpg: mean("mpg") } });
createChart(b, { marks: [bar(origins.table, { x: "origin", y: "mpg" })],
  rowSelection: rowSelection({ store: focus, channel: "focus", lineage }) });
```

```ts
import { renderToSVG } from "herceg";
import { renderToPDF } from "herceg/pdf";

const svg = renderToSVG({ width: 640, height: 320, marks }); // no DOM needed
const pdf = renderToPDF(chart); // a mounted chart as it is shown
```

Pass `{ tooltip: "title" }` to `renderToSVG` for native tooltips on each
item of every mark but 3D and custom marks (statistical marks,
hexbins, contours, trees, Sankey diagrams, networks, gauges, and radars
too), on the shape it paints, with the keyboard tooltip's text, up to
5,000 targets. `{ report: "items" }` returns the
SVG, omission reports, each item a click can name with its key, rows, and
box, and `unlisted`: marks it cannot list in each panel, with a reason such
as `"crowded"` or `"budget-exceeded"`. An empty `unlisted` means the account
is complete.
`omissions(options)` returns what the marks leave out before a chart
mounts or exports, the report SVG export gives at the same size, without
writing the SVG. Its `omittedAxes` names value axes left out for width,
including `"right"` and `"left"`, and `omittedLegend` says that a legend had
no room.

## Entry points

| Import | Gives |
| --- | --- |
| `herceg` | Tables, marks, `createChart`, `renderToSVG`, `omissions`, server snapshots and hydration, and the text measurers charts use (`measurer`, `estimateText`) |
| `herceg/layout` | Subplot layouts: columns, rows, grids, panels, insets; alignment groups of separate charts |
| `herceg/fields` | Field displays for application code: `displayOf`, `compileFields` (one compilation charts and grids share), `fieldsOf`; charts and grids take `fields` without it |
| `herceg/spec` | Charts from portable JSON specs: `loadSpec`, `validateSpec`, `chartFromSpec`, `specToSVG`, `specToPDF` |
| `herceg/pdf` | `renderToPDF` |
| `herceg/image` | `renderToImage`: PNG, JPEG, and WebP for documents |
| `herceg/fonts` | `prepareFonts`: supplied fonts for identical layout everywhere |
| `herceg/grid`, `herceg/grid/model`, `herceg/grid/pivot`, `herceg/grid/remote`, `herceg/grid/memory`, `herceg/grid/conformance` | Grids |
| `herceg/pivot` | Row pivots |
| `herceg/web` | Binary payloads and page fragments |
| `herceg/spec.schema.json`, `herceg/capabilities.json` | JSON for chart editors: the spec's JSON Schema, and what each mark emits, consumes, and supports |

Optional pieces are subpaths and the package has no side effects, so a
line chart bundles none of PDF, grids, or specs, and code for interaction,
WebGL, and other features loads when a chart needs it.

`herceg/internal` is what the React, Vue, and Svelte adapters share with
the engine. It is not public API: any release may change it.

For small cards, `legend: { maxShare: 1 / 3 }` (or
`guides: [legend({ maxShare: 1 / 3 })]`) omits a legend beside the whole chart
and its track when full depth, gap, and offset exceed that share of the chart's
remaining height or width. Refused with `room`, panel scope, panels' and insets'
own legends, and inside placements. Resizing restores it when it fits,
preserving series visibility and external controls. See [legend options](https://github.com/op55-org/herceg/blob/main/docs/guide/axes-and-legends.md#legends).
To leave one key out and keep the rest, name it as `include` does:
`legend: { exclude: [{ mark: "cities", channel: "size" }] }` drops a map's
size key.

On street maps, `basemap.fitMaxZoom` can limit the opening fit to a tile
level without limiting later zooms.

## Documentation

| Guide | Covers |
| --- | --- |
| [Getting started](https://github.com/op55-org/herceg/blob/main/docs/guide/getting-started.md) | Options, the chart handle, updates, errors |
| [Data](https://github.com/op55-org/herceg/blob/main/docs/guide/data.md) | Tables, streaming, late rows, what charts leave out, derived tables, row views, selections, groups, totals, pivots |
| [Marks](https://github.com/op55-org/herceg/blob/main/docs/guide/marks.md), [Statistical charts](https://github.com/op55-org/herceg/blob/main/docs/guide/statistical-charts.md), [Hierarchy and flow](https://github.com/op55-org/herceg/blob/main/docs/guide/hierarchy-and-flow.md), [Maps](https://github.com/op55-org/herceg/blob/main/docs/guide/maps.md), [3D](https://github.com/op55-org/herceg/blob/main/docs/guide/three-dimensional.md), [Financial](https://github.com/op55-org/herceg/blob/main/docs/guide/financial-charts.md) | Every mark |
| [Layout](https://github.com/op55-org/herceg/blob/main/docs/guide/layout.md), [Axes and legends](https://github.com/op55-org/herceg/blob/main/docs/guide/axes-and-legends.md), [Styling](https://github.com/op55-org/herceg/blob/main/docs/guide/styling.md) | Panels, guides, themes |
| [Interaction](https://github.com/op55-org/herceg/blob/main/docs/guide/interaction.md), [Accessibility](https://github.com/op55-org/herceg/blob/main/docs/guide/accessibility.md) | Zoom, brush, sync, inspection and tooltips, events, what they pick, and what clicked items stand for, selections, keyboard, anchors |
| [Export](https://github.com/op55-org/herceg/blob/main/docs/guide/export.md), [Large data](https://github.com/op55-org/herceg/blob/main/docs/guide/large-data.md), [Grids](https://github.com/op55-org/herceg/blob/main/docs/guide/grids.md) | Output, performance, grids |

The [documentation index](https://github.com/op55-org/herceg/blob/main/docs/README.md) lists everything, including
the [comparison](https://github.com/op55-org/herceg/blob/main/docs/comparison.md) with other libraries and the
[roadmap](https://github.com/op55-org/herceg/blob/main/docs/roadmap.md).

## License

MIT
