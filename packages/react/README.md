# @herceg/react

React components for [Herceg](https://github.com/op55-org/herceg) charts:
a `<Chart>` whose props are the chart's options and whose children are
mark elements. Data updates bypass React, and no element is made per data
point.

> Not yet published to npm. Build it from a checkout
> ([Install](https://github.com/op55-org/herceg/blob/main/docs/guide/getting-started.md#install)). Needs React 19.

```tsx
import { Chart, Line } from "@herceg/react";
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
| `@herceg/react` | `Chart` and a component per mark (`Line`, `Area`, `Bar`, `Point`, `Heatmap`, `Pie`, `Graph`, `GeoShape`, `Surface`, `Rule`, `Custom`, ...) |
| `@herceg/react/layout` | `Columns`, `Rows`, `GridLayout`, `Cell`, `Panel`, `Inset` for subplots |
| `@herceg/react/guides` | `Legend`, a panel's own legend |
| `@herceg/react/grid` | `Grid`, the data grid over a `herceg/grid` model, with React cells |
| `@herceg/react/grid/remote` | `RemoteGrid`, over a remote grid model, with React cells |
| `@herceg/react/grid/pivot` | `PivotGrid`, over a pivot grid model |

## In brief

- **Props are options.** `<Chart>` takes every chart option as a prop;
  removing a prop restores its default. Unchanged options and marks leave
  the chart alone, so inline objects are fine.
- **Other props are its element's attributes**: `className`, `style`,
  `id`, `role`, `tabIndex`, `aria-*`, `data-*`, and DOM listeners
  (`onDoubleClick`); `hostAttrs` sets any other. A prop that is neither
  is refused, with the option likely meant (`y2: no such chart option;
  did you mean "yRight"?`).
- **Marks read `data`.** Each mark element takes its table as `data`, so
  TypeScript checks field names against its columns.
- **Live data.** Keep the table outside render (`useMemo`, a ref, module
  scope) and change it directly: `data.appendRow(...)` draws on the next
  frame without rendering React.
- **Custom marks**: `<Custom draw={...}>` keeps one mark while its other
  props are the same and calls the `draw` of the last render committed,
  so an inline `draw` keeps values moving; a `draw` that paints
  differently shows from the next frame.
- **Events** are props (`onSelect`, `onViewport`, `onHover`, `onClick`,
  `onContextMenu`, ...); a `ref` gives herceg's chart handle for `setViewport`, `toSVG`,
  `getOmissions`, and the rest. What `onHover` changes in a table or through the handle
  draws in the pointer's frame; React state it sets renders when React
  commits.
- **State props** (`selection`, `viewport`, `visibility`, `drillRoot`) set
  the chart's state when their value changes; what events report can be
  written back without a loop.
- **Tooltips** of your own: `renderTooltip` returns React content,
  rendered with your app's context in the chart's tooltip box; a tree
  node's point carries its path (`point.names`), and a mark's
  `tooltip.content` and `tooltip.heading` its row and heading as written
  (`point.content`, `point.heading`). The chart's `tooltip={{ heading:
  false }}` leaves the built-in box's heading out.
- **Anchors**: `<Anchor at={{ x, y }} side="top">` among the chart's
  children holds its React content at a place in the data, moving with
  every frame, kept inside the chart (`fit`; its wrapper's `data-side`
  and `--hg-anchor-slide-x` and `-y` tell your CSS the side used and how
  far it slid), and hidden out of view, rendered through a portal with
  your app's context.
- **Fatal errors** show in the chart's place, or with `errorMode="throw"` are
  thrown in render for an error boundary.
  If the chart draws on, such as when map tiles fail, `onError` receives
  the error with `fatal: false` in either mode.
- **Omissions before mounting**: `omissions(options)` from `herceg` reports
  what a chart's marks leave out from the same options built with
  herceg's mark functions (`bar(table, { ... })`), before `<Chart>`
  mounts; the handle's `getOmissions` reads what it drew.
- **Server rendering**: `initial={hydration(snapshot)}` adopts markup from
  `renderToSnapshot` without drawing again.
- Mark elements cannot sit inside components of your own; pass reusable
  groups as `marks` or return them from a function.
- **Grids** take a model the application owns; data and scrolling bypass
  React. `cells={{ status: (cell) => <Badge value={cell.value} /> }}`
  draws columns' cells with React components, keeping your app's
  context: each cell's state is its row's, a cell that throws or suspends
  draws its text, and cells commit before the grid paints. Each mounted
  React cell is a portal, which costs about 34 KB, most of it React's
  event listeners, growing with the cells on screen, not with the rows.
  `copy={{ maxCells }}` sets what Ctrl+C copies (`copy={false}` leaves the
  key to the page); `exportGrid(model)` from `herceg/grid` writes CSV.
  `onSelect` hears every change of the selection with its cause (a click,
  keys, the model's methods, or another writer), before `onRowClick`.
  With `sortMode: "manual"` on the model, `onSortRequest` reports a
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
