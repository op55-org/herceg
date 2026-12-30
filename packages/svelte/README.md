# @herceg/svelte

Svelte 5 components for [Herceg](https://github.com/op55-org/herceg)
charts: a `<Chart>` whose props are the chart's options and whose
children are mark components. Data updates bypass Svelte, and no element is
made per data point.

> Not yet published to npm. Build it from a checkout
> ([Install](https://github.com/op55-org/herceg/blob/main/docs/guide/getting-started.md#install)). Needs Svelte 5.29.

```svelte
<script lang="ts">
  import { Chart, Line } from "@herceg/svelte";
  import { fromRows } from "herceg";

  const rows = [
    { date: "2026-01-05", region: "North", revenue: 4200 },
    { date: "2026-01-05", region: "South", revenue: 3150 },
    { date: "2026-01-19", region: "North", revenue: 4650 },
    { date: "2026-01-19", region: "South", revenue: 3850 },
    { date: "2026-02-02", region: "North", revenue: 5250 },
    { date: "2026-02-02", region: "South", revenue: 4080 },
  ];
  const sales = fromRows(rows, { types: { date: "time" } }); // the dates are text: say so
</script>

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
```

Every option of a chart is a prop.
[Getting started](https://github.com/op55-org/herceg/blob/main/docs/guide/getting-started.md)
goes on from here, and the
[recipes](https://github.com/op55-org/herceg/blob/main/docs/guide/recipes.md)
are everyday tasks with their code.

Pass the chart handle to `renderToSVG(chart, { tooltip: "title" })` from
`herceg` for native SVG tooltip titles, including maps. See [Export](https://github.com/op55-org/herceg/blob/main/docs/guide/export.md)
for supported marks and the 5,000-target limit.

## Entry points

| Import | Gives |
| --- | --- |
| `@herceg/svelte` | `Chart` and a component per mark (`Line`, `Area`, `Bar`, `Point`, `Heatmap`, `Pie`, `Graph`, `GeoShape`, `Surface`, `Rule`, `Custom`, ...) |
| `@herceg/svelte/layout` | `Columns`, `Rows`, `GridLayout`, `Cell`, `Panel`, `Inset` for subplots |
| `@herceg/svelte/guides` | `Legend`, a panel's own legend |
| `@herceg/svelte/grid` | `Grid`, the data grid over a `herceg/grid` model, with Svelte cells |
| `@herceg/svelte/grid/remote` | `RemoteGrid`, over a remote grid model, with Svelte cells |
| `@herceg/svelte/grid/pivot` | `PivotGrid`, over a pivot grid model |

## In brief

- **Props are options.** Removing a prop restores its default; unchanged
  options and marks leave the chart alone.
- **Other props are its element's attributes**: `class`, `style`, `id`,
  `role`, `tabindex`, `aria-*`, `data-*`, and DOM listeners
  (`ondblclick`); `hostAttrs` sets any other. A prop that is neither is
  refused, with the option likely meant (`y2: no such chart option; did
  you mean "yRight"?`).
- **Marks read `data`**, so svelte-check checks field names against the
  table's columns. Marks may sit in `{#if}`, `{#each}`, and components of
  your own.
- **Live data.** Keep the table in a plain variable and change it
  directly: `data.appendRow(...)` draws on the next frame.
- **Custom marks**: `<Custom {draw}>` keeps one mark while its other props
  are the same and calls the latest `draw`, so values moving keep moving.
  Make the draw where it reads state
  (`const draw = $derived(drawFlights(highlighted))`): reads inside `draw`
  are not tracked.
- **Events** are callback props (`onselect`, `onviewport`, `onhover`,
  `onclick`, `oncontextmenu`, ...); `bind:chart` gives herceg's chart handle.
  What `onhover` changes in a table or through the handle draws in the
  pointer's frame.
- **State** binds with `bind:selection`, `bind:viewport`, `bind:visibility`,
  and `bind:drillRoot`.
- **Tooltips** of your own render in a `renderTooltip` snippet; a tree
  node's point carries its path (`point.names`), and a mark's
  `tooltip.content` and `tooltip.heading` its row and heading as written
  (`point.content`, `point.heading`). The chart's `tooltip={{ heading:
  false }}` leaves the built-in box's heading out.
- **Anchors**: `<Anchor at={{ x, y }} side="top">` among the chart's
  children holds its children at a place in the data, moving with every
  frame, kept inside the chart (`fit`; its wrapper's `data-side` and
  `--hg-anchor-slide-x` and `-y` tell your CSS the side used and how far
  it slid), and hidden out of view, with your component's contexts.
- **Fatal errors** show in the chart's place, or with `errorMode="throw"` are
  thrown to the nearest `<svelte:boundary>`.
  If the chart draws on, such as when map tiles fail, `onerror` receives
  the error with `fatal: false` in either mode.
- **Omissions before mounting**: `omissions(options)` from `herceg` reports
  what a chart's marks leave out from the same options built with
  herceg's mark functions (`bar(table, { ... })`), before `<Chart>`
  mounts; the handle's `getOmissions` reads what it drew.
- **Server rendering**: `initial={hydration(snapshot)}` adopts markup from
  `renderToSnapshot` without drawing again.
- **Grids** take a model the application owns; data and scrolling bypass
  Svelte. `cells={{ status }}`, a snippet of the cell, draws a column's
  cells with Svelte components, each mounted with your component's
  contexts: each cell's state is its row's, a cell that throws draws its
  text, and cells commit before the grid paints, at about 15 KB a mounted
  cell. Type a snippet's parameter with the model's schema
  (`cell: GridCellContext<Services>`). `onselect` hears every change of
  the selection with its cause (a click, keys, the model's methods, or
  another writer), before `onrowclick`.
  With `sortMode: "manual"` on the model, `onsortrequest` reports a
  frozen header sort proposal. Accept with local `model.setSort(event.sort)`
  after supplying rows in that order; a remote grouped model accepts both
  sorts with `setQuery`. Acknowledgement updates the mounted grid without
  emitting another request. See [manual sorting](https://github.com/op55-org/herceg/blob/main/docs/guide/grids.md#sorting-and-selecting).

Legends beside the whole chart accept `legend={{ maxShare: 1 / 3 }}` on `Chart`, or `maxShare={1 / 3}`
on the `Legend` guide. A legend exceeding that share of the chart's remaining
height or width is omitted with its track and restored when it fits on resize.
Series visibility stays intact. See [legend options](https://github.com/op55-org/herceg/blob/main/docs/guide/axes-and-legends.md#legends)
for the measured share and refusals with `room`, panel scope, panels' and
insets' own legends, and inside placements.

To leave one key out and keep the rest, name it as `include` does:
`legend={{ exclude: [{ mark: "cities", channel: "size" }] }}` on `Chart`, or `exclude={[...]}` on the `Legend` guide.

## Documentation

- [React, Vue, and Svelte](https://github.com/op55-org/herceg/blob/main/docs/guide/frameworks.md): the full guide
  to the adapters
- [Getting started](https://github.com/op55-org/herceg/blob/main/docs/guide/getting-started.md) and the
  [documentation index](https://github.com/op55-org/herceg/blob/main/docs/README.md)
- [Grids](https://github.com/op55-org/herceg/blob/main/docs/guide/grids.md#in-react-vue-and-svelte)

## License

MIT
