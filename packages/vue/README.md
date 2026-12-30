# @herceg/vue

Vue 3 components for [Herceg](https://github.com/op55-org/herceg) charts:
a `<Chart>` whose props are the chart's options and whose slot holds mark
components. Data updates bypass Vue, and no component is made per data
point.

> Not yet published to npm. Build it from a checkout
> ([Install](https://github.com/op55-org/herceg/blob/main/docs/guide/getting-started.md#install)). Needs Vue 3.5.

```vue
<script setup lang="ts">
import { Chart, Line } from "@herceg/vue";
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

<template>
  <Chart
    title="Revenue by region"
    :fields="{
      revenue: {
        label: 'Revenue',
        format: { style: 'currency', currency: 'USD', maximumFractionDigits: 0 },
      },
    }"
  >
    <Line :data="sales" x="date" y="revenue" series="region" />
  </Chart>
</template>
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
| `@herceg/vue` | `Chart` and a component per mark (`Line`, `Area`, `Bar`, `Point`, `Heatmap`, `Pie`, `Graph`, `GeoShape`, `Surface`, `Rule`, `Custom`, ...) |
| `@herceg/vue/layout` | `Columns`, `Rows`, `GridLayout`, `Cell`, `Panel`, `Inset` for subplots |
| `@herceg/vue/guides` | `Legend`, a panel's own legend |
| `@herceg/vue/grid` | `Grid`, the data grid over a `herceg/grid` model, with Vue cells |
| `@herceg/vue/grid/remote` | `RemoteGrid`, over a remote grid model, with Vue cells |
| `@herceg/vue/grid/pivot` | `PivotGrid`, over a pivot grid model |

## In brief

- **Props are options**, in camelCase or kebab-case, with bare boolean
  attributes (`<Area stack />`). Removing a prop restores its default.
- **Other attributes are its element's**: `class`, `style`, `id`, `role`,
  `tabindex`, `aria-*`, `data-*`, and listeners (`@dblclick`);
  `:host-attrs` sets any other. One that is neither is refused, named as
  written (`line stroke-widht: no such option; did you mean
  "stroke-width"?`).
- **Marks read `data`**, so vue-tsc checks field names against the
  table's columns. Marks may sit in `v-if` and `v-for`, not in components
  of your own; pass reusable groups as `marks`.
- **Live data.** Keep the table in a plain `const`, `shallowRef`, or
  `markRaw` (deep proxies cannot reach its private fields) and change it
  directly: `data.appendRow(...)` draws on the next frame.
- **Custom marks**: `<Custom :draw="draw">` keeps one mark while its other
  props are the same and calls the latest `draw`, so values moving keep
  moving. Make the draw where it reads reactive state
  (`computed(() => drawFlights(highlighted.value))`): reads inside `draw`
  are not tracked.
- **Events** are Vue events (`@select`, `@viewport`, ...); input events
  (`@hover`, `@click`, `@context-menu`) are listener props, which the chart
  listens for only while given. A template ref's `chart` is herceg's chart
  handle. What `@hover` changes in a table or through the handle draws in
  the pointer's frame.
- **State** binds with `v-model:selection`, `v-model:viewport`,
  `v-model:visibility`, and `v-model:drill-root`.
- **Tooltips** of your own render in the `renderTooltip` slot; a tree
  node's point carries its path (`point.names`), and a mark's
  `tooltip.content` and `tooltip.heading` its row and heading as written
  (`point.content`, `point.heading`). The chart's `:tooltip="{ heading:
  false }"` leaves the built-in box's heading out.
- **Anchors**: `<Anchor :at="{ x, y }" side="top">` in the chart's slot
  holds its slot's content at a place in the data, moving with every
  frame, kept inside the chart (`:fit`; its wrapper's `data-side` and
  `--hg-anchor-slide-x` and `-y` tell your CSS the side used and how far
  it slid), and hidden out of view, teleported with your app's provides.
- **Fatal errors** show in the chart's place, or with `error-mode="throw"` are
  thrown for `onErrorCaptured` or the app's `errorHandler`.
  If the chart draws on, such as when map tiles fail, `@error` receives
  the error with `fatal: false` in either mode.
- **Omissions before mounting**: `omissions(options)` from `herceg` reports
  what a chart's marks leave out from the same options built with
  herceg's mark functions (`bar(table, { ... })`), before `<Chart>`
  mounts; the handle's `getOmissions` reads what it drew.
- **Server rendering**: `:initial="hydration(snapshot)"` adopts markup
  from `renderToSnapshot` without drawing again.
- **Grids** take a model the application owns (a plain `const` or
  `shallowRef`); data and scrolling bypass Vue. A scoped slot
  (`<template #cell-status="{ cell }">`) or a render function in `cells`
  draws a column's cells with Vue components, through teleports that keep
  `provide` and `inject`: each cell's state is its row's, a cell that
  throws draws its text, and cells commit before the grid paints, at
  about 15 KB a mounted cell. `h()` takes the generic `Grid` cast as
  `Component`; templates and TSX infer its model's schema. `@select` hears
  every change of the selection with its cause (a click, keys, the
  model's methods, or another writer), before `@row-click`.
  With `sortMode: "manual"` on the model, `sortRequest` (`@sort-request`) reports a
  frozen header sort proposal. Accept with local `model.setSort(event.sort)`
  after supplying rows in that order; a remote grouped model accepts both
  sorts with `setQuery`. Acknowledgement updates the mounted grid without
  emitting another request. See [manual sorting](https://github.com/op55-org/herceg/blob/main/docs/guide/grids.md#sorting-and-selecting).

Legends beside the whole chart accept `:legend="{ maxShare: 1 / 3 }"` on `Chart`, or `:maxShare="1 / 3"`
on the `Legend` guide. A legend exceeding that share of the chart's remaining
height or width is omitted with its track and restored when it fits on resize.
Series visibility stays intact. See [legend options](https://github.com/op55-org/herceg/blob/main/docs/guide/axes-and-legends.md#legends)
for the measured share and refusals with `room`, panel scope, panels' and
insets' own legends, and inside placements.

To leave one key out and keep the rest, name it as `include` does:
`:legend="{ exclude: [{ mark: 'cities', channel: 'size' }] }"` on `Chart`, or `:exclude="[...]"` on the `Legend` guide.

## Documentation

- [React, Vue, and Svelte](https://github.com/op55-org/herceg/blob/main/docs/guide/frameworks.md): the full guide
  to the adapters
- [Getting started](https://github.com/op55-org/herceg/blob/main/docs/guide/getting-started.md) and the
  [documentation index](https://github.com/op55-org/herceg/blob/main/docs/README.md)
- [Grids](https://github.com/op55-org/herceg/blob/main/docs/guide/grids.md#in-react-vue-and-svelte)

## License

MIT
