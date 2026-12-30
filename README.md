# Herceg

Herceg is an open source charting library for analytics applications: one
engine for TypeScript, React, Vue, Svelte, and Python, built for charts
whose data is large or changes often.

<!-- gallery:start -->
<p>
<a href="docs/gallery/README.md#lines-with-an-annotation"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/gallery/images/lines-dark.svg"><img alt="Line chart of p50 and p99 request latency over 90 days; p99 crosses a dashed SLO rule at 300 ms during a shaded incident window." src="docs/gallery/images/lines-light.svg" width="300" height="150"></picture></a>
<a href="docs/gallery/README.md#split-violins"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/gallery/images/violins-dark.svg"><img alt="Split violin plots of response times for releases v1 and v2 in four regions." src="docs/gallery/images/violins-light.svg" width="300" height="150"></picture></a>
<a href="docs/gallery/README.md#sunburst"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/gallery/images/sunburst-dark.svg"><img alt="Sunburst of storage by team, project, and kind of data." src="docs/gallery/images/sunburst-light.svg" width="225" height="150"></picture></a>
<a href="docs/gallery/README.md#network"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/gallery/images/network-dark.svg"><img alt="Network of 60 people in four colored teams, linked by messages, clustered by team." src="docs/gallery/images/network-light.svg" width="300" height="150"></picture></a>
<a href="docs/gallery/README.md#map"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/gallery/images/map-dark.svg"><img alt="World map with the 30 largest cities as circles sized by population and colored by continent." src="docs/gallery/images/map-light.svg" width="270" height="150"></picture></a>
<a href="docs/gallery/README.md#dashboard"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/gallery/images/dashboard-dark.svg"><img alt="Dashboard of hourly requests by region as lines, daily errors as grouped bars, a donut of requests by region, and an availability gauge." src="docs/gallery/images/dashboard-light.svg" width="267" height="150"></picture></a>
</p>
<!-- gallery:end -->

Early development; not yet published to npm or PyPI. Build it from a
checkout ([Install](docs/guide/getting-started.md#install)).

## A first chart

In an element of the page:

```html
<div id="chart"></div>
```

draw rows of data:

```ts
import { createChart, fromRows, line } from "herceg";

const rows = [
  { date: "2026-01-05", region: "North", revenue: 4200 },
  { date: "2026-01-05", region: "South", revenue: 3150 },
  { date: "2026-01-19", region: "North", revenue: 4650 },
  { date: "2026-01-19", region: "South", revenue: 3850 },
  { date: "2026-02-02", region: "North", revenue: 5250 },
  { date: "2026-02-02", region: "South", revenue: 4080 },
];
const sales = fromRows(rows, { types: { date: "time" } }); // the dates are text: say so

createChart(document.getElementById("chart")!, {
  title: "Revenue by region",
  fields: {
    revenue: {
      label: "Revenue",
      format: { style: "currency", currency: "USD", maximumFractionDigits: 0 },
    },
  },
  marks: [line(sales, { x: "date", y: "revenue", series: "region" })],
});
```

In React, with the same `sales`:

```tsx
import { Chart, Line } from "@herceg/react";

export function RevenueChart() {
  return (
    <Chart
      title="Revenue by region"
      fields={{
        revenue: {
          label: "Revenue",
          format: { style: "currency", currency: "USD", maximumFractionDigits: 0 },
        },
      }}
    >
      <Line data={sales} x="date" y="revenue" series="region" />
    </Chart>
  );
}
```

[Vue](packages/vue/README.md) and [Svelte](packages/svelte/README.md)
components work the same way. In Python:

```python
import herceg as hg
import pandas as pd

sales = pd.DataFrame(
    {
        "date": pd.to_datetime(["2026-01-05", "2026-01-19", "2026-02-02"] * 2),
        "region": ["North"] * 3 + ["South"] * 3,
        "revenue": [4200, 4650, 5250, 3150, 3850, 4080],
    }
)
usd = {"style": "currency", "currency": "USD", "maximumFractionDigits": 0}
fields = {"revenue": hg.FieldDisplay(label="Revenue", format=usd)}

chart = hg.line(
    sales,
    x="date",
    y="revenue",
    series="region",
    title="Revenue by region",
    fields=fields,
)
chart.save("revenue.html")  # in a notebook, `chart` alone shows it
```

[Getting started](docs/guide/getting-started.md) goes on from here, and the
[recipes](docs/guide/recipes.md) are everyday tasks with their code: totals
by month, a second axis, a record that opens on a click.

## What it does

- **Charts.** Line, area, bar, scatter, heatmap, contour, histogram,
  hexagonal bins, box plot, violin, error bar, segment, candlestick,
  waterfall, pie, treemap, sunburst, tree, gauge, funnel, radar, Sankey, network,
  map, and 3D charts, with annotations and custom marks, composed on shared
  scales.
- **Layout.** Small multiples, subplots of nested rows and columns, insets,
  a second y axis and value axes of their own beyond it, time axes that
  leave out nights and weekends, a range
  navigator, and separate charts lining up their plots.
- **Data.** Columnar, typed-array tables with streaming appends and rolling
  windows, derived tables, row views, linked row selections (which charts
  of groups and derived tables follow through their rows), row groups,
  totals, and pivots, whose aggregates include the minimum, maximum,
  first, last, or only value of any field, text included, and tell none,
  one, and several values apart. Charts count the rows they could not draw
  (a missing category, a value on a log axis at zero) and say so in their
  description, in an optional caption, and in exports' reports; a field
  display can give rows missing a category a band, series, and legend
  entry of their own, or say a field's missing values are expected, so
  that they are not counted. Narrow charts report value axes omitted
  to leave room for the plot.
- **Large data.** Level-of-detail reduction for lines and areas, Canvas for
  dense marks, and WebGL for large point clouds, networks, and 3D, chosen
  per chart.
- **Interaction.** Zoom, pan, brushes and lassos, items and series selected
  by click and drawn in looks of their own, chart state that React, Vue,
  Svelte, and Python bind and write back, gesture bindings, synced cursors
  and views across charts, tooltips that read each series as the chart's
  inspection says, write each row from styled parts, and pin on a click
  with links inside, rules dragged to a
  new value, legends that select, the pointer cursor where a click acts,
  events naming the item, axis label, or legend entry under the pointer
  (and a tree node's path), keyboard navigation, and animated changes.
- **Output.** SVG, PNG, JPEG, WebP, and PDF, server rendering with
  hydration, a portable JSON spec with binary columns, and page fragments
  for server-rendered sites. SVG can carry native tooltip titles on the
  items of every mark but 3D and custom marks.
- **Grids.** A virtualized analytical grid with grouped rows, a totals
  row, column headings, pivots, and remote data (rows, groups, and pivots
  a server computes, with numbers' exact digits), cells colored through the
  same encodings as charts and drawing links, bars, chips, symbols,
  sparklines, or custom renderers' content (React, Vue, and Svelte
  components among them), sharing tables and selections with charts, reporting selections with their cause and clicks by row identity, exporting CSV and TSV,
  and copying rows as spreadsheets paste them, every word a grid writes
  given by the application in its own language (`messages`).
- **Python.** A Pythonic API over pandas, Polars, PyArrow, and NumPy, with
  notebook widgets, Streamlit, Seaborn-style statistics
  (`herceg.express`), and Flask, Django, and FastAPI pages.

Behavior is tested in Chrome, Firefox, and WebKit, and measured against
Apache ECharts, TanStack Charts, Chart.js, Plotly, and uPlot in a
reproducible benchmark suite.

## At a glance

Bundle size of a line chart, minified and gzipped, from
[the size benchmark](docs/comparison.md#bundle-size):

| Library | Line chart, gzip KiB |
| --- | ---: |
| Herceg | 104.0, plus 41.0 loaded after the first frame |
| Herceg with React, Vue, or Svelte | 107.1 to 107.8, plus 41.0 |
| Chart.js | 63.7 |
| TanStack Charts | 44.4 |
| uPlot | 22.5 |
| ECharts | 166.8 |
| Plotly (basic) | 391.4 |

Rendering, updates, streaming, interaction, dashboards, memory, and ease
of use are compared, wins and losses alike, in
[the comparison](docs/comparison.md).

## Documentation

- [Documentation index](docs/README.md): every guide and reference page
- [Getting started](docs/guide/getting-started.md) and
  [recipes](docs/guide/recipes.md)
- [Gallery](docs/gallery/README.md): a selection of charts, each with its code
- [Herceg for Python](docs/guide/python/README.md)
- [What each mark supports](docs/guide/support.md) and the generated
  [capability matrix](docs/capabilities.md)
- [Comparison](docs/comparison.md) and [benchmarks](benchmarks/README.md)
- [Compatibility](docs/compatibility.md): what each version promises
- [Roadmap](docs/roadmap.md)
- [Architecture](docs/architecture.md) and
  [contributing](docs/contributing.md)
- [Changelog](CHANGELOG.md)

## Packages

| Package | Is |
| --- | --- |
| [`herceg`](packages/herceg/README.md) | The engine, renderers, and browser runtime; optional parts are subpaths (`herceg/pdf`, `herceg/grid`, `herceg/web`, ...) |
| [`@herceg/react`](packages/react/README.md), [`@herceg/vue`](packages/vue/README.md), [`@herceg/svelte`](packages/svelte/README.md) | Framework adapters |
| [`herceg` (Python)](python/README.md) | The Python package |

## Development

Node.js 22.12 or newer, Google Chrome and Playwright's Firefox and WebKit
for browser tests, and [uv](https://docs.astral.sh/uv/) for Python:

```sh
npm ci
npm run build
npm test
npm run test:browser
npm run test:python
```

See [contributing](docs/contributing.md) and [AGENTS.md](AGENTS.md) for
every command and the engineering rules.

## License

MIT
