# Getting started

From rows of data to a chart on the page: a first example, what most
applications do next, and then the options and methods of every chart.

- [Install](#install)
- [A first chart](#a-first-chart)
- [In React, Vue, and Svelte](#in-react-vue-and-svelte)
- [In Python](#in-python)
- [What comes next](#what-comes-next): [new data](#new-data),
  [loading and no data](#loading-and-no-data),
  [a record on click](#a-record-on-click), [size](#size)
- [Chart options](#chart-options)
- [The chart handle](#the-chart-handle)
- [Updating a chart](#updating-a-chart)
- [Views and selections](#views-and-selections)
- [More examples](#more-examples)

## Install

Herceg is not yet published to npm or PyPI. Build it from a checkout
(Node.js 22.12 or newer; [uv](https://docs.astral.sh/uv/) for Python):

```sh
git clone https://github.com/op55-org/herceg && cd herceg
npm ci
npm run build                # packages/*/dist: herceg and the adapters
npm run build:python && pip install './python[pandas]'
```

To use the packages in an application of your own, pack them into its folder
(here `../my-app`) and install the files, with `@herceg/vue` or
`@herceg/svelte` in place of `@herceg/react`:

```sh
npm pack --workspace herceg --workspace @herceg/react --pack-destination ../my-app
cd ../my-app && npm install ./herceg-*.tgz
```

Once released, the packages install as:

```sh
npm install herceg
npm install @herceg/react     # or @herceg/vue, @herceg/svelte
pip install 'herceg[pandas]'  # other extras: polars, pyarrow, export, notebook, streamlit, flask, stats
```

The Python package needs Python 3.11 or newer; its `notebook` extra is for
live charts in notebooks, and `export` for SVG, images, and PDF. Server
rendering and static export in Node need Node.js 20 or newer.

## A first chart

Herceg is made for projects with a bundler, such as Vite. Give the page an
element for the chart:

```html
<div id="chart"></div>
```

and draw the rows in it:

```ts
import { createChart, fromRows, line } from "herceg";

const rows = [
  { id: 101, date: "2026-01-05", region: "North", revenue: 4200 },
  { id: 102, date: "2026-01-05", region: "South", revenue: 3150 },
  { id: 103, date: "2026-01-19", region: "North", revenue: 4650 },
  { id: 104, date: "2026-01-19", region: "South", revenue: 3850 },
  { id: 105, date: "2026-02-02", region: "North", revenue: 4320 },
  { id: 106, date: "2026-02-02", region: "South", revenue: 4080 },
  { id: 107, date: "2026-02-16", region: "North", revenue: 5250 },
  { id: 108, date: "2026-02-16", region: "South", revenue: 3900 },
];
let sales = fromRows(rows, { types: { date: "time" } });

const chart = createChart(document.getElementById("chart")!, {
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

This draws a line for each region over a time axis, with a legend and a
tooltip. (The `!` is TypeScript; leave it out in JavaScript.)

- **`fromRows`** reads the rows into a **table**. Herceg does not guess that
  text holds dates, so `types` says it. Rows whose dates are `Date`s, or
  that have none, need no `fromRows`: give them to the mark as they are,
  `line(rows, { ... })`.
- **`marks`** is what the chart draws: lines, bars, points, a target line,
  one over the other. TypeScript checks the names of their fields against
  the rows.
- **`fields`** says what a value is, once. The axis, the tooltip, and the
  labels all write it so. `format` takes the options of
  [`Intl.NumberFormat`](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Intl/NumberFormat).

The chart is as wide as its element, and light or dark as the page is.

## In React, Vue, and Svelte

The options are props of `<Chart>`, and each mark is a component inside it.
In React, with the same `rows`:

```tsx
import { Chart, Line } from "@herceg/react";
import { fromRows } from "herceg";

const sales = fromRows(rows, { types: { date: "time" } });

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

[Vue](../../packages/vue/README.md) and
[Svelte](../../packages/svelte/README.md) are alike. [React, Vue, and
Svelte](frameworks.md) has the details of all three.

## In Python

```python
import herceg as hg
import pandas as pd

sales = pd.DataFrame(
    {
        "date": pd.to_datetime(["2026-01-05", "2026-01-19", "2026-02-02", "2026-02-16"] * 2),
        "region": ["North"] * 4 + ["South"] * 4,
        "revenue": [4200, 4650, 4320, 5250, 3150, 3850, 4080, 3900],
    }
)
usd = {"style": "currency", "currency": "USD", "maximumFractionDigits": 0}

chart = hg.line(
    sales,
    x="date",
    y="revenue",
    series="region",
    title="Revenue by region",
    fields={"revenue": hg.FieldDisplay(label="Revenue", format=usd)},
)
chart.save("revenue.html")  # in a notebook, `chart` alone shows it
```

`hg.line`, `hg.bar`, and the others make a chart of one kind.
`hg.Chart(sales).line(...).rule(...)` draws several marks in one chart. See
[Herceg for Python](python/README.md).

## What comes next

These go on from the first example.

### New data

Read the new rows, and give the chart its marks again. `sales` is then the
rows on show, for what reads them later, as the click below does.

<!-- no chart -->
<!-- with: const loadSales = async () => rows.slice(2); -->
```ts
sales = fromRows(await loadSales(), { types: { date: "time" } });
chart.update({ marks: [line(sales, { x: "date", y: "revenue", series: "region" })] });
```

In React, rows that come as a prop or from state are read when they change
(the `fields` are as above, and left out here):

```tsx
import { Chart, Line } from "@herceg/react";
import { fromRows } from "herceg";
import { useMemo } from "react";

interface Sale {
  id: number;
  date: string;
  region: string;
  revenue: number;
}

export function RevenueChart({ rows }: { rows: Sale[] }) {
  const sales = useMemo(() => fromRows(rows, { types: { date: "time" } }), [rows]);
  return (
    <Chart title="Revenue by region">
      <Line data={sales} x="date" y="revenue" series="region" />
    </Chart>
  );
}
```

For rows added one by one, as in a live chart, keep the table and append
to it: [Add rows as they arrive](recipes.md#add-rows-as-they-arrive).

### Loading and no data

While the rows load, show a placeholder of your own and make the chart when
they are here; Herceg has none. When the answer is no rows, make the chart
all the same: it says "No data" in its middle. To say it in your words:

<!-- no chart -->
```ts
chart.update({ messages: { empty: "No sales in this period" } });
```

### A record on click

<!-- no chart -->
<!-- with: const openSale = (id: number | null) => console.log(id); -->
```ts
chart.on("click", ({ target }) => {
  if (target?.kind === "item" && target.row !== undefined) openSale(sales.value("id", target.row));
});
chart.update({ interaction: { clickable: true } }); // the pointer cursor over what can be clicked
```

A click on a line reads its nearest point. `target.row` is that row's place
in the table, and `sales.value` reads a field there. In React, pass
`onClick` and `interaction` to `<Chart>` ([both ways,
whole](recipes.md#open-a-record-on-click)).

### Size

A chart fills the height its element has, all of it, and follows when the
element changes; so a heading or another chart belongs beside the element,
not in it. In an element without a height of its own, the chart is 320
pixels tall.

```html
<div class="card">
  <h2>Sales</h2>
  <div id="chart" style="height: 240px"></div>
</div>
```

The `height` option (a prop in React) does the same: `height: 240`.

More tasks, from monthly totals to a second axis, are in the
[Recipes](recipes.md).

## Chart options

An option has one name everywhere: camelCase in TypeScript and in specs, a
prop in the adapters, snake_case in Python.

| Option | What it sets | Guide |
| --- | --- | --- |
| `marks` | Marks to draw, in paint order | [Marks](marks.md) |
| `title`, `description` | Accessible name and description; the title is drawn | [Axes and legends](axes-and-legends.md#titles-and-padding), [Accessibility](accessibility.md) |
| `width`, `height`, `padding` | Fixed size (omitted dimensions follow the container, 320 px tall when it has no height; in Firefox give it a block container, as a chart in a `<span>` keeps its first width); whitespace around the chart | [Axes and legends](axes-and-legends.md#titles-and-padding) |
| `x`, `y`, `yRight`, `yAxes`, `scales`, `guides`, `legend` | Position scales and their axes, value axes past the second, other scales, guides, the legend | [Axes and legends](axes-and-legends.md) |
| `fields` | What fields are called and how their values are written, colored, and linked, everywhere they show | [Field displays](fields.md) |
| `facet`, `panels`, `align`, `navigator` | Small multiples, subplots, plots of separate charts lined up, a range navigator | [Layout](layout.md), [Interaction](interaction.md#range-navigator) |
| `tooltip`, `inspection`, `renderTooltip` | What the tooltip shows, which points it reads, content of your own | [Interaction](interaction.md#tooltips) |
| `interaction` | Pan, zoom, brush, bindings, view limits, sync | [Interaction](interaction.md) |
| `rowSelection` | Selection stores that brushes and clicks write and the chart highlights | [Interaction](interaction.md#selected-rows) |
| `selection`, `viewport`, `visibility`, `drillRoot` | The chart's state, held by the application | [Interaction](interaction.md#chart-state) |
| `omissionCaption` | A line under the plot saying which rows could not be drawn | [Data](data.md#what-charts-leave-out) |
| `animation` | Gradual changes of view and of values | [Interaction](interaction.md#animation) |
| `theme`, `fonts`, `locale`, `timeZone`, `weekStart` | Look, fonts for measuring and drawing, formatting, the day weeks start on | [Styling](styling.md), [Export](export.md#fonts), [Weeks and quarters](axes-and-legends.md#weeks-and-quarters) |
| `messages` | The words the chart writes itself, in another language | [A chart's own words](messages.md) |
| `renderer` | `"auto"`, `"svg"`, or `"canvas"` | [Large data](large-data.md#renderers) |
| `projection`, `basemap` | Map projection, street map tiles | [Maps](maps.md) |
| `z`, `camera`, `boxAspect` | 3D axes, view, and box | [3D charts](three-dimensional.md) |
| `errorMode`, `onError` | What the chart does when it cannot draw | [Charts in production](production.md#when-a-chart-cannot-draw) |

`renderTooltip`, `fonts`, `errorMode`, and `onError` are JavaScript only, as
a spec carries no functions or loaded font files. `panels` is what
TypeScript builds with `herceg/layout`; a spec writes it as `layout` and
`panels`, and Python with methods of the chart ([Layout](layout.md#subplots)).

## The chart handle

`createChart` returns a `Chart`. React gives it through a `ref`, Vue
through a template ref, Svelte through `bind:chart`; Python widgets have
methods of their own (see [Notebooks](python/notebooks-and-streamlit.md)).

| Member | Does |
| --- | --- |
| `root` | The chart's element. |
| `update(options)` | Changes options ([below](#updating-a-chart)), returning whether the chart took them. |
| `render()` | Draws now instead of on the next frame. |
| `destroy()` | Removes the chart and frees its resources. |
| `ready` | A promise of the first frame (and, where marks' tooltips show `fields` or `content`, of the code that writes them), rejected with what kept it from drawing or that code from loading. Destroying the chart rejects it with an `AbortError` (`DOMException`) if still pending, without an "error" event or `onError`. |
| `loading` | A promise while code loads (compilers a configuration needs before it draws; beside the first frame, what writes tooltip fields and content; after it, interaction, the GPU painter, animation, controls, fonts); `undefined` otherwise. |
| `on(event, listener)` | Listens to events; returns a function that stops listening ([Events](interaction.md#events)). |
| `setViewport`, `getViewport` | The view of the axes ([below](#views-and-selections)). |
| `select`, `selection`, `selectionOwner` | The selection: brushed, lassoed, or of items or series ([Interaction](interaction.md#selections)). |
| `pin`, `pinned` | Pin the tooltip, and where it is pinned ([Pinned tooltips](interaction.md#pinned-tooltips)). |
| `getOmissions()` | What the marks could not draw, by reason ([Data](data.md#what-charts-leave-out)). |
| `basis` | The state now, for writes that apply only if it has not changed ([Chart state](interaction.md#chart-state)). |
| `getLegend`, `getHiddenKeys`, `setHiddenKeys`, `setVisibility` | Series shown and hidden ([Interaction](interaction.md#hiding-series)). |
| `referenceOf` | A series' or an item's names from the key an event gives ([Interaction](interaction.md#selections)). |
| `getPanels`, `toPixel`, `fromPixel`, `formatValue`, `inspect` | Panels and pixel mapping ([Interaction](interaction.md#panels-and-pixels)). |
| `showCursor`, `hideCursor` | Move the cursor from outside ([Sync](interaction.md#sync)). |
| `getCamera`, `setCamera` | 3D charts' view. |
| `getDrillRoot`, `setDrillRoot` | Treemaps', sunbursts', and trees' drilled node. |
| `getItemPositions`, `setItemPosition` | Networks' moved nodes. |
| `getItems({ mark })` | A pie's, funnel's, treemap's, sunburst's, or tree's items as drawn ([Hierarchy](hierarchy-and-flow.md#marks-beside-layout-marks)). |
| `setCovered(covered)` | Pauses drawing while a dialog covers the chart ([Large data](large-data.md#many-charts-on-a-page)). |
| `revision`, `drawnRevision`, `viewRevision` | Counts of the chart's changes, of those on screen, and of changes of view ([Events](interaction.md#events)). |
| `toSVG(sizing?)`, `toPNG({ dpi }?)` | Exports of what the chart shows ([Export](export.md)). |

Methods that address one panel take `{ panel }` (see
[Layout](layout.md#working-with-panels)).

Input that arrives before the interaction code has loaded is kept and
handled once it loads. Tests that check what input does right after
creating a chart should `await chart.loading` first.

## Updating a chart

`update` takes a `ChartUpdate`. Each option given replaces the chart's
whole (an axis, `interaction`, `tooltip`), so pass every setting to keep;
an option given as `undefined` returns to its default; options left out are
unchanged. It returns whether the chart took them: options it refuses
leave it as it was ([When a chart cannot draw](production.md#when-a-chart-cannot-draw)).

<!-- no chart -->
```ts
chart.update({ y: { title: "Revenue", domain: [0, 6000] } });
chart.update({ legend: undefined }); // back to the default
```

Adapter props are the whole configuration: a prop left out or `undefined`
takes its default. New rows come as new marks ([above](#new-data)); rows
added or changed go through the table the chart draws, without `update`
([Changing data](data.md#changing-data-and-streaming)).

## Views and selections

A `Viewport` is `{ x, y, yRight }`: the visible ranges in data values
(epoch ms on time axes), each `null` for an axis that is not zoomed.

<!-- no chart -->
```ts
chart.setViewport({ y: [3000, 5000] }); // zoom y alone; keep x
chart.setViewport([Date.UTC(2026, 1, 1), Date.UTC(2026, 1, 28)]); // a pair is an x range
chart.setViewport(null); // reset every axis
const saved = chart.getViewport();
chart.setViewport(saved);
```

One `setViewport` call is one change of view: one animation and one
`viewport` event. In charts whose panels have scales of their own, pass
`{ panel }`. A range on a category axis is refused.

`chart.selection` is null or a selection of one `kind`. A brush's
(`kind: "brush"`) holds, in data values, the brushed ranges `x` and `y`
(null along an axis the brush leaves alone) and a lasso's outline as
`[x, y]` pairs; `selectionOwner` says which scale instances and panels it
belongs to. Items and series a click selected (`kind: "items"`,
`"series"`) are held by their keys. `chart.select(selection | [from, to] | null)`
sets it ([Selections](interaction.md#selections)).

A chart's state, its selection, views, hidden series, and drill root, can
also be given as options and written back from its events
([Chart state](interaction.md#chart-state)).

## More examples

The [recipes](recipes.md) are everyday tasks with their code. The [gallery](../gallery/README.md) shows a selection of charts, light and
dark, each beside the code that made it.

Twelve common tasks (a basic line, several series, a custom tooltip,
annotations, synced charts, streaming, 100,000 points, a custom mark, a
theme, export, a Python notebook chart, bars with a target line) are in
[benchmarks/src/ease](../../benchmarks/src/ease), one directory per task,
beside the same task in ECharts, TanStack Charts, Chart.js, and Plotly. A
browser test keeps every sample drawing; [the comparison](../comparison.md#common-tasks)
sets them side by side.
