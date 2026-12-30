# Recipes

Everyday tasks, each with code to paste. New to Herceg? Read
[Getting started](getting-started.md) first.

- **Totals and shares**: [Totals by month](#totals-by-month) ·
  [Horizontal bars, largest first](#horizontal-bars-largest-first) ·
  [Top ten and the rest](#top-ten-and-the-rest) ·
  [Percent of a total](#percent-of-a-total) ·
  [Stacked bars with totals](#stacked-bars-with-totals) ·
  [A moving average](#a-moving-average)
- **Axes and lines across the chart**: [Short numbers and other dates](#short-numbers-and-other-dates) ·
  [Start the axis at zero](#start-the-axis-at-zero) ·
  [A second axis on the right](#a-second-axis-on-the-right) ·
  [A target line and a marked period](#a-target-line-and-a-marked-period)
- **Look**: [Fixed colors for categories](#fixed-colors-for-categories) ·
  [Move or hide the legend](#move-or-hide-the-legend) ·
  [Dark mode](#dark-mode) ·
  [A chart for each region](#a-chart-for-each-region) ·
  [A sparkline](#a-sparkline)
- **Interaction**: [More in the tooltip](#more-in-the-tooltip) ·
  [Zoom and pan](#zoom-and-pan) ·
  [Open a record on click](#open-a-record-on-click) ·
  [Two charts with one cursor](#two-charts-with-one-cursor) ·
  [Filter what a chart shows](#filter-what-a-chart-shows)
- **Changing data and files**: [Add rows as they arrive](#add-rows-as-they-arrive) ·
  [Save a chart as an image](#save-a-chart-as-an-image)

## What the recipes start from

The recipes draw in an element of the page:

```html
<div id="chart"></div>
```

and start from these sales. Put this before any of them:

<!-- no chart -->
```ts
import {
  bar, col, createChart, derive, facet, fromRows, line, pie,
  region, rowView, rule, sum, text,
} from "herceg";

const rows = [
  { id: 101, date: "2026-01-05", region: "North", product: "Desk", units: 12, revenue: 4200 },
  { id: 102, date: "2026-01-05", region: "South", product: "Chair", units: 21, revenue: 3150 },
  { id: 103, date: "2026-01-19", region: "North", product: "Chair", units: 31, revenue: 4650 },
  { id: 104, date: "2026-01-19", region: "South", product: "Desk", units: 11, revenue: 3850 },
  { id: 105, date: "2026-02-02", region: "North", product: "Lamp", units: 72, revenue: 4320 },
  { id: 106, date: "2026-02-02", region: "South", product: "Shelf", units: 34, revenue: 4080 },
  { id: 107, date: "2026-02-16", region: "North", product: "Desk", units: 15, revenue: 5250 },
  { id: 108, date: "2026-02-16", region: "South", product: "Chair", units: 26, revenue: 3900 },
  { id: 109, date: "2026-03-02", region: "North", product: "Chair", units: 38, revenue: 5700 },
  { id: 110, date: "2026-03-02", region: "South", product: "Lamp", units: 78, revenue: 4680 },
  { id: 111, date: "2026-03-16", region: "North", product: "Desk", units: 18, revenue: 6300 },
  { id: 112, date: "2026-03-16", region: "South", product: "Desk", units: 14, revenue: 4900 },
];
const sales = fromRows(rows, { types: { date: "time" } });
const usd = { style: "currency", currency: "USD", maximumFractionDigits: 0 } as const;
const fields = { revenue: { label: "Revenue", format: usd } };
const chartElement = document.getElementById("chart")!;
```

**In React, Vue, and Svelte** an option is a prop of `<Chart>` and a mark is
a component inside it. `createChart(chartElement, { fields, marks:
[line(sales, { x: "date", y: "revenue" })] })` is:

<!-- fragment -->
```tsx
<Chart fields={fields}>
  <Line data={sales} x="date" y="revenue" />
</Chart>
```

**In Python** options are keywords in snake_case, and marks are methods of
the chart. Settings of an option are a dataclass, such as
`hg.AxisOptions`:

```python
import herceg as hg
import pandas as pd

sales = pd.DataFrame(
    [
        (101, "2026-01-05", "North", "Desk", 12, 4200),
        (102, "2026-01-05", "South", "Chair", 21, 3150),
        (103, "2026-01-19", "North", "Chair", 31, 4650),
        (104, "2026-01-19", "South", "Desk", 11, 3850),
        (105, "2026-02-02", "North", "Lamp", 72, 4320),
        (106, "2026-02-02", "South", "Shelf", 34, 4080),
        (107, "2026-02-16", "North", "Desk", 15, 5250),
        (108, "2026-02-16", "South", "Chair", 26, 3900),
        (109, "2026-03-02", "North", "Chair", 38, 5700),
        (110, "2026-03-02", "South", "Lamp", 78, 4680),
        (111, "2026-03-16", "North", "Desk", 18, 6300),
        (112, "2026-03-16", "South", "Desk", 14, 4900),
    ],
    columns=["id", "date", "region", "product", "units", "revenue"],
)
sales["date"] = pd.to_datetime(sales["date"])
usd = {"style": "currency", "currency": "USD", "maximumFractionDigits": 0}
fields = {"revenue": hg.FieldDisplay(label="Revenue", format=usd)}

hg.Chart(sales, fields=fields).line(x="date", y="revenue", series="region")
```

`hg.derive(sales)` adds up and calculates as `derive` does below; so does
your table library. The recipes show React or Python only where more than
the spelling differs.

## Totals and shares

### Totals by month

```ts
const monthly = derive(sales)
  .calculate("month", col("date").bucket("month"))
  .aggregate({ by: ["month"], ops: { revenue: sum("revenue") } })
  .table();
createChart(chartElement, {
  title: "Revenue by month",
  fields,
  marks: [bar(monthly, { x: "month", y: "revenue" })],
});
```

```python
monthly = sales.resample("MS", on="date")["revenue"].sum().reset_index()
hg.bar(monthly, x="date", y="revenue", title="Revenue by month", fields=fields)
```

`"day"`, `"week"`, `"quarter"`, and `"year"` work the same way. A bar is
drawn for each row, so add rows up first. See [derived
tables](data.md#derived-tables).

### Horizontal bars, largest first

```ts
const byProduct = derive(sales)
  .aggregate({ by: ["product"], ops: { revenue: sum("revenue") } })
  .sort("revenue", "descending")
  .table();
createChart(chartElement, {
  fields,
  marks: [bar(byProduct, { x: "revenue", y: "product", labels: true })],
});
```

Categories on `y` make horizontal bars, in the order of the rows.
`labels: true` writes each value at its bar. See
[bars](marks.md#bars).

### Top ten and the rest

```ts
const ranked = derive(sales)
  .aggregate({ by: ["product"], ops: { revenue: sum("revenue") } })
  .sort("revenue", "descending")
  .table();
const top = ranked.categories("product").dictionary.slice(0, 2); // 10 for a top ten
const named = rows.map((row) => ({
  ...row,
  name: top.includes(row.product) ? row.product : "The rest",
}));
const topAndRest = derive(named)
  .aggregate({ by: ["name"], ops: { revenue: sum("revenue") } })
  .table();
createChart(chartElement, {
  fields,
  y: { domain: [...top, "The rest"] },
  marks: [bar(topAndRest, { x: "revenue", y: "name", labels: true })],
});
```

`domain` puts the rest last, however large it is. See [how bands are
ordered](axes-and-legends.md#how-bands-are-ordered).

### Percent of a total

A pie or a donut shows shares by itself: its tooltip gives each slice's
percent.

```ts
createChart(chartElement, {
  fields,
  marks: [pie(sales, { category: "product", value: "revenue", innerRadius: 0.6 })],
});
```

To compare shares, bars are easier to read:

```ts
const total = rows.reduce((sum, row) => sum + row.revenue, 0);
const shares = derive(sales)
  .aggregate({ by: ["product"], ops: { revenue: sum("revenue") } })
  .calculate("share", col("revenue").div(total))
  .sort("share", "descending")
  .table();
createChart(chartElement, {
  fields: { share: { label: "Share of revenue", format: { style: "percent" } } },
  marks: [bar(shares, { x: "share", y: "product", labels: true })],
});
```

For the shares within each month, stack the months' bars with
`stack: "fill"`. See [stacks](marks.md#areas-and-stacks).

### Stacked bars with totals

```ts
const months = derive(sales).calculate("month", col("date").bucket("month"));
const byRegion = months
  .aggregate({ by: ["month", "region"], ops: { revenue: sum("revenue") } })
  .table();
const totals = months.aggregate({ by: ["month"], ops: { revenue: sum("revenue") } }).table();
createChart(chartElement, {
  fields,
  marks: [
    bar(byRegion, { x: "month", y: "revenue", series: "region", stack: true }),
    text(totals, { x: "month", y: { field: "revenue", offset: -10 }, label: { field: "revenue" } }),
  ],
});
```

The totals are a text mark, 10 pixels above each stack. Without `stack`,
the regions' bars stand side by side.

### A moving average

```ts
const smooth = derive(sales)
  .rolling({ size: 3, by: ["region"], ops: { average: { op: "mean", field: "revenue" } } })
  .table();
createChart(chartElement, {
  fields: { ...fields, average: { label: "Average of 3 sales", format: usd } },
  marks: [
    line(sales, { x: "date", y: "revenue", series: "region", opacity: 0.3 }),
    line(smooth, { x: "date", y: "average", series: "region" }),
  ],
});
```

`size` counts rows, not days, and the rows must be in order of time.

## Axes and lines across the chart

### Short numbers and other dates

```ts
createChart(chartElement, {
  fields,
  x: { format: { time: "%-d %b" } }, // 1 Feb
  y: { format: { ...usd, notation: "compact" } }, // $4K
  marks: [line(sales, { x: "date", y: "revenue", series: "region" })],
});
```

An axis' `format` changes its labels alone. The tooltip still writes the
whole amount, as `fields` says. See
[formats](axes-and-legends.md#formats).

### Start the axis at zero

```ts
createChart(chartElement, {
  fields,
  y: { zero: true },
  marks: [line(sales, { x: "date", y: "revenue", series: "region" })],
});
```

`y: { domain: [0, 8000] }` sets both ends. Bars and areas start at zero by
themselves. See [scale options](axes-and-legends.md#scale-options).

### A second axis on the right

```ts
const byMonth = derive(sales)
  .calculate("month", col("date").bucket("month"))
  .aggregate({ by: ["month"], ops: { revenue: sum("revenue"), units: sum("units") } })
  .table();
createChart(chartElement, {
  fields: { ...fields, units: { label: "Units" } },
  y: { title: "Revenue" },
  yRight: { title: "Units", zero: true },
  marks: [
    bar(byMonth, { x: "month", y: "revenue" }),
    line(byMonth, { x: "month", y: "units", axis: "right" }),
  ],
});
```

More axes than two: [more value axes](axes-and-legends.md#more-value-axes).

### A target line and a marked period

```ts
createChart(chartElement, {
  fields,
  marks: [
    region({ x1: { data: "2026-02-01" }, x2: { data: "2026-03-01" }, label: "Campaign" }),
    line(sales, { x: "date", y: "revenue", series: "region" }),
    rule({ y: 5000, label: "Target", dash: "--" }),
  ],
});
```

A plain text there would name a field, so a date is written as `{ data }`.
Marks are drawn in the order of the list. See
[annotations](marks.md#annotations).

## Look

### Fixed colors for categories

```ts
createChart(chartElement, {
  fields,
  scales: { color: { map: { North: "#2563eb", South: "#f97316" } } },
  marks: [line(sales, { x: "date", y: "revenue", series: "region" })],
});
```

Give several charts the same `scales`, and a region has one color in all of
them. See [scales of categories](styling.md#scales-of-categories).

### Move or hide the legend

```ts
createChart(chartElement, {
  fields,
  legend: { place: { side: "bottom" } }, // or legend: false
  marks: [line(sales, { x: "date", y: "revenue", series: "region" })],
});
```

A legend shows by itself when there are two series or more. See
[legends](axes-and-legends.md#legends).

### Dark mode

A chart is light or dark as the page behind it, and changes with the page.
There is nothing to set. To choose yourself, give a `theme`:

```ts
createChart(chartElement, {
  fields,
  theme: "dark", // or "light"
  marks: [line(sales, { x: "date", y: "revenue", series: "region" })],
});
```

A theme can also be your own colors and fonts. See
[themes](styling.md#themes).

### A chart for each region

```ts
createChart(chartElement, {
  fields,
  facet: facet("region", { columns: 2 }),
  marks: [line(sales, { x: "date", y: "revenue" })],
});
```

The charts share their axes, so they can be compared. See [small
multiples](layout.md#small-multiples).

### A sparkline

```ts
createChart(chartElement, {
  width: 120,
  height: 32,
  padding: 0,
  x: { show: false },
  y: { show: false },
  marks: [
    line(rowView(sales, { filter: col("region").eq("North") }), { x: "date", y: "revenue" }),
  ],
});
```

## Interaction

### More in the tooltip

```ts
createChart(chartElement, {
  fields,
  marks: [
    line(sales, {
      x: "date",
      y: "revenue",
      series: "region",
      tooltip: { fields: ["product", "units"] },
    }),
  ],
});
```

For a tooltip of your own, give the chart `renderTooltip`. See
[tooltips](interaction.md#tooltips).

### Zoom and pan

```ts
createChart(chartElement, {
  fields,
  interaction: { zoom: "x" },
  marks: [line(sales, { x: "date", y: "revenue", series: "region" })],
});
```

Dragging pans. The wheel with Ctrl or ⌘, or a pinch, zooms, and a
double-click goes back. The wheel alone scrolls the page. See [pan, zoom,
and brush](interaction.md#pan-zoom-and-brush).

### Open a record on click

<!-- with: const openSale = (id: number | null) => console.log(id); -->
```ts
const chart = createChart(chartElement, {
  fields,
  interaction: { clickable: true }, // the pointer cursor over what can be clicked
  marks: [bar(sales, { x: "date", y: "revenue", series: "region" })],
});
chart.on("click", ({ target }) => {
  if (target?.kind === "item" && target.row !== undefined) openSale(sales.value("id", target.row));
});
```

<!-- with: const openSale = (id: number | null) => console.log(id); -->
```tsx
import { Bar, Chart } from "@herceg/react";

export function Sales() {
  return (
    <Chart
      fields={fields}
      interaction={{ clickable: true }}
      onClick={({ target }) => {
        if (target?.kind === "item" && target.row !== undefined)
          openSale(sales.value("id", target.row));
      }}
    >
      <Bar data={sales} x="date" y="revenue" series="region" />
    </Chart>
  );
}
```

```python
def open_sale(event):
    if isinstance(event.target, hg.ItemTarget) and event.target.row is not None:
        print(sales.iloc[event.target.row])


live = hg.bar(sales, x="date", y="revenue", series="region", clickable=True).widget()
live.on_click(open_sale)
live  # in a notebook
```

Live charts in a notebook need the `notebook` extra: `pip install
'herceg[pandas,notebook]'`.

A click can also be on an axis label, a legend entry, or an empty place,
so the code asks for an item. An item that sums several rows, such as a
slice, has no `row`; its `rows` lists them. See
[events](interaction.md#events).

### Two charts with one cursor

With an element for the second chart:

```html
<div id="units"></div>
```

```ts
createChart(chartElement, {
  fields,
  interaction: { zoom: "x", sync: "sales" },
  marks: [line(sales, { x: "date", y: "revenue", series: "region" })],
});
createChart(document.getElementById("units")!, {
  interaction: { zoom: "x", sync: "sales" },
  marks: [line(sales, { x: "date", y: "units", series: "region" })],
});
```

Charts with the same `sync` name share their cursor and their zoom. See
[sync](interaction.md#sync).

### Filter what a chart shows

```ts
const shown = rowView(sales);
createChart(chartElement, {
  fields,
  marks: [line(shown, { x: "date", y: "revenue", series: "region" })],
});
shown.setQuery({ filter: col("region").eq("North") }); // from a menu, say
shown.setQuery({}); // every row again
```

The chart draws again by itself, and a region keeps its color. See [row
views](data.md#row-views).

## Changing data and files

### Add rows as they arrive

```ts
createChart(chartElement, {
  fields,
  marks: [line(sales, { x: "date", y: "revenue", series: "region" })],
});
sales.appendRow({
  id: 113, date: "2026-03-30", region: "North", product: "Lamp", units: 90, revenue: 5400,
});
```

Every chart of the table draws the new row on the next frame.
`fromRows(rows, { types, maxRows: 1000 })` keeps the last 1,000 rows. See
[changing data and streaming](data.md#changing-data-and-streaming).

In React, Vue, and Svelte, do the same: append to the table, and the chart
draws without a render.

### Save a chart as an image

```ts
const report = createChart(chartElement, {
  fields,
  marks: [line(sales, { x: "date", y: "revenue", series: "region" })],
});
const image = await report.toPNG({ dpi: 192 }); // a Blob; toSVG() gives text
const link = document.createElement("a");
link.href = URL.createObjectURL(image);
link.download = "sales.png";
link.click();
```

```python
chart = hg.line(sales, x="date", y="revenue", series="region", fields=fields)
chart.save("sales.png")  # or .svg, .pdf, .html
```

In Python, all but `.html` need the `export` extra: `pip install
'herceg[pandas,export]'`.

PDF, other image formats, and images made on a server: [Export](export.md).
