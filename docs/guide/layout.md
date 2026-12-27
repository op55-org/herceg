# Layout

One chart can hold many panels: small multiples split by a field
(**facets**), different marks side by side (**subplots** placed by a
**layout**), and panels drawn over others (**insets**). This guide covers
all three, how panels share scales, and how to address one panel.

- [Small multiples](#small-multiples)
- [Subplots](#subplots)
- [What lines up](#what-lines-up)
- [Alignment groups](#alignment-groups)
- [Sharing scales](#sharing-scales)
- [Insets](#insets)
- [Panels' legends](#panels-legends)
- [Layout marks in panels](#layout-marks-in-panels)
- [Working with panels](#working-with-panels)

## Small multiples

`facet` draws the chart once per value of a category field, wrapped into
rows, or once per pair of values of two fields, in a grid.

```ts
import { facet } from "herceg";

createChart(element, {
  marks: [
    line(sales, { x: "week", y: "units" }), // each panel: that region's rows
    line(targets, { x: "week", y: "target", facet: "repeat" }), // whole, in every panel
    rule({ y: 100, label: "goal" }), // constants repeat
    rule(launches, { x: "week", label: { field: "product" } }), // each launch in its region's panel
  ],
  facet: facet("region", { columns: 3 }), // spec: { field: "region", columns: 3 }
});

createChart(element, {
  marks: [line(sales, { x: "week", y: "units" })],
  facet: facet({ row: "region", column: "product" }), // a grid; either may be left out
  y: { scope: "row" }, // a y scale per row of panels
});

createChart(element, {
  marks: [line(load, { x: "time", y: "cpu" })],
  facet: facet("site", { columns: 1, header: false, gap: 1 }), // strips a pixel apart
  y: { show: false },
});
```

```python
hg.Chart(sales, facet="region", facet_columns=3).line(x="week", y="units")
hg.Chart(sales, facet_row="region", facet_column="product").line(x="week", y="units")
hg.Chart(sales, facet="region").pie("product", "revenue")  # a pie per region
hg.Chart(load, facet="site", facet_columns=1, facet_header=False, facet_gap=1, y=hg.AxisOptions(show=False))
```

- **Order.** Panels follow the order values first appear. Rows without a
  value are left out. A grid has a panel for every pair, rows by columns,
  empty ones included; column values go above the top row, row values
  beside the last column.
- **Splitting.** Marks over a table split its rows by the facet fields
  unless `facet: "repeat"`; marks without a table repeat. Annotations over a
  table draw each row in its own row's panel.
- **Per panel.** Stacks stack, histograms count, and box plots summarize
  each panel's rows apart. Heatmap colors follow one scale across panels.
  Series keep their dodge slots in every panel; each subplot's marks share
  its bands apart from other subplots'.
- **Spacing.** `header: false` (Python `facet_header=False`) draws no
  headers and keeps no room for them. `gap` (Python `facet_gap`) is the
  whitespace between neighboring panels beyond what their labels and
  headers take: pixels, or `{ row, column }` (Python `(row, column)`);
  panels are spaced to their labels by default.
- **Keys.** Panels are keyed by their value, or in a grid by both as a JSON
  array (`["North","A"]`), which inspections report as `panel`. A single
  missing value uses `[null]`; string values starting with `[` are escaped
  as a one-string JSON array, so every category has its own key.
- **Interaction.** Pointer, brush, and zoom act on the scales of the panel
  they start in; panels sharing them follow. Up and Down move the keyboard
  between series and on to the next panel.
- **Limits.** A chart too small for its panels throws, naming the grid:
  each panel keeps the least plot its labels need (see
  [least plots](#subplots)). Points over a row view, and custom marks
  without series, repeat rather than split. 3D marks refuse facets.

## Subplots

`panels` draws different marks in different panels, placed by a layout
from `herceg/layout`.

```ts
import { columns, panel, panels, rows } from "herceg/layout";

createChart(element, {
  height: 600,
  panels: panels(
    columns([2, 1], [
      rows([2, 1], [
        panel({ id: "latency", title: "p99", y: { title: "ms" } }),
        panel({ id: "errors", title: "Errors" }),
      ]),
      panel({ id: "share", title: "By region" }),
    ]),
  ),
  marks: [
    line(data, { panel: "latency", x: "time", y: "p99", color: "region" }),
    bar(data, { panel: "errors", x: "time", y: "errors", color: "region" }),
    pie(data, { panel: "share", category: "region", value: "requests" }),
    rule({ x: deployedAt, label: "deploy", panel: "latency" }),
  ],
});
```

```python
chart = hg.Chart(df, height=600)
left, right = chart.columns([2, 1])
latency = left.panel("latency", weight=2, title="p99")
latency.line(x="time", y="p99", color="region")
left.panel("errors", title="Errors").bar(x="time", y="errors", color="region")
right.panel("share", title="By region").pie("region", "requests")
```

| Helper (`herceg/layout`) | Python | Places |
| --- | --- | --- |
| `columns(widths, children)`, `rows(heights, children)` | `chart.columns(widths)`, `chart.rows(heights)`, then `cell.panel(...)` | One row or column of cells; `widths` is a count of equal tracks or a size per track. |
| `grid({ rows, columns, gap, id }, cells)` with `cell({ row, column, rowSpan, columnSpan }, content)` | `chart.grid(rows=, columns=)`, `grid.cell(row=, column=, row_span=)` | Cells spanning tracks; without cells, panels fill row by row. |
| `mosaic([["a", "c"], ["b", "c"]], { rows })` | `chart.mosaic([["a", "c"], ["b", "c"]], rows=)` | A grid drawn as rows of ids; a repeated id spans, `null` (`None`) is empty. |
| `panel(settings, insets?)` | `cell.panel(id, weight=, title=, x=, y=, y_right=, y_axes=, style=)` | A panel with its settings: `id`, `title`, `x`, `y`, `yRight`, `yAxes`, `style`, `camera`, `interaction`. |
| `inset(settings, options)` | `panel.inset(...)` | A panel over another's plot ([below](#insets)). |

- **Tracks** are weights (`2`), weights with a least size
  (`{ weight: 1, min: 200 }`, Python `hg.Weight(1, min=200)`), or pixels
  (`{ px: 220 }`, `hg.Pixels(220)`). Tracks size the panels' plots, as
  matplotlib's ratios do: titles, axes, and legends take room beside them.
  Plots line up across a track. `gap` is 12 px by default.
- **Room left over.** Where a grid's tracks are all pixels and the chart
  is larger than they need, they start at the top left of the panels'
  room, after the chart's title and legends there, and what is left stays
  empty below and to the right. Give a track a weight to take it.
- **Rooms.** An axis' `room` fixes the depth its ticks and labels take
  beside the plots ([Axes](axes-and-legends.md#axes)): charts in a row
  with `x: { room: 28 }` end their plots at one line, and a panel's own
  `x: { room }` or `y: { room }` holds its axis, panels without one taking
  the chart's (plots across a track still line up, at the deepest). A
  legend's `room` holds its depth the same way, a panel's legend beside
  its subplot too ([Legends](axes-and-legends.md#legends)).
- **Labels beside the plots.** Series and rule labels outside the plot
  (`place: { outside: true }`) stand `place.offset` pixels, after a 6 px
  gap, past what stands beside each panel's plot ([Labels that follow
  series](marks.md#labels-that-follow-series)). In a gutter between
  subplots, from the plot: y labels, y title, the marks' labels, then
  legends.
- **Marks** name their panel with `panel`, or `"*"` for all. A histogram,
  heatmap, or contour of every panel is binned or placed once, so an axis it
  is along is log in all of them or in none. In a chart
  with panels, a mark without one is an error.
- **Ids** may be left out (`"panel-1"`, `"panel-2"`, ...); give ids where
  something names the panel.
- **A layout that does not fit** is refused with the room it needs
  ("layout: needs at least 280 px of width for its panels' plots, titles,
  and axes, and has 200 px; ...").
- **Least plots.** A panel's plot keeps what its own tick labels need,
  in subplots and facets alike: down, two y labels and their gap (18 px
  at the default text size); across, 48 px for two short x labels and
  their gap. Labels count wherever an axis writes them: above the plot,
  on the right, or inside, at their own sizes, and not where an axis the
  guides list has `labels: false`. Along an axis the panel does not label
  (hidden, or labelled by the panel beside it), a pixel. A smaller pixel
  track is refused
  rather than drawn cramped: a `{ px: 12 }` row of a panel with y labels
  gives "layout: panel "b" needs a plot of 18 px down, and its row gives
  it 12 px; make the row larger".
- **Per-panel settings.** A panel's `x`, `y`, `yRight` replace the chart's
  for its own axes (one panel can be logarithmic), and its `yAxes` the
  settings of the chart's [declared value axes](axes-and-legends.md#more-value-axes)
  by name (`{ rate: { title: "Rate in EU" } }`); its `interaction`
  replaces the chart's there, setting by setting.
- **In a spec**, the layout is the chart's `layout`:

```json
{
  "panels": [{ "id": "latency" }, { "id": "errors" }],
  "layout": {
    "type": "grid",
    "rows": [2, 1],
    "cells": [
      { "row": 0, "column": 0, "content": { "type": "panel", "panel": "latency" } },
      { "row": 1, "column": 0, "content": { "type": "panel", "panel": "errors" } }
    ]
  },
  "x": { "scope": "chart" }
}
```

React, Vue, and Svelte write layouts as elements (`<Columns>`, `<Rows>`,
`<GridLayout>`, `<Cell>`, `<Panel>`, `<Inset>`; see
[Frameworks](frameworks.md#layouts)).

## What lines up

Subplots of one chart line up exactly: the layout's tracks size their
plots, and what stands beside each plot takes room around it
([Subplots](#subplots)).

Separate charts of one width line up on a side where that side holds the
same parts with the same rooms, offsets, and padding: y axes' `room`
([Axes](axes-and-legends.md#axes)), legends' `room`
([Legends](axes-and-legends.md#legends)), and the `room` of marks' labels
outside the plot ([Labels that follow
series](marks.md#labels-that-follow-series)). A room is that part's own
width in place of what it measures, so the plots stay in line as
labels, names, and legends change.

```ts
// Two stacked charts that name their lines: one room for the y labels, one for the names.
const names = { at: "visible-end", place: { outside: true, offset: 8, room: 64 } } as const;
createChart(upper, {
  y: { room: 36 },
  marks: [line(metrics, { x: "time", y: ["auth", "payments"], labels: names })],
});
createChart(lower, {
  y: { room: 36 },
  marks: [line(errors, { x: "time", y: "errors", labels: names })],
});
```

```python
names = hg.SeriesLabels(at="visible-end", place=hg.LabelPlace(outside=True, offset=8, room=64))
upper = hg.Chart(metrics, y=hg.AxisOptions(room=36)).line(x="time", y=["auth", "payments"], labels=names)
lower = hg.Chart(errors, y=hg.AxisOptions(room=36)).line(x="time", y="errors", labels=names)
```

- **x axes' end labels.** Rooms do not bound an x axis' first and last
  tick labels: where one would reach past what stands on its side, that
  side's margin widens for it, by up to a quarter of the chart's width.
  So charts line up where their x labels end inside their sides' rooms:
  time axes' labels of a few characters do, and a long last label may
  not.
- **A chart without outside labels** beside one with them does not line
  up with it, and no sum of `padding` stands in for the labels' track:
  the track stands inside the chart's 8 px edge inset, before the 12 px
  automatic spacing, and explicit padding moves the bound end tick labels
  widen margins against, so a padding that lines up at one view can stop
  lining up as the x axis' last label nears the edge. Charts that must
  line up whatever stands beside them name an [alignment
  group](#alignment-groups), or are subplots of one chart.

## Alignment groups

Separate charts line up their plots when they name one alignment group:
each takes, on each side the group lines up, the largest margin any of
them needs there, so their plots line up whatever room tick labels,
titles, legends, and marks' outside labels take. A group lines up its
charts' left and right plot edges by default, as for a column of a
dashboard; `sides` names others, such as top and bottom for a row.

```ts
import { alignGroup } from "herceg/layout";

const ops = alignGroup("ops");
const names = { at: "visible-end", place: { outside: true, offset: 8, room: 64 } } as const;
createChart(upper, {
  align: ops,
  marks: [line(metrics, { x: "time", y: ["auth", "payments"], labels: names })],
});
createChart(lower, { align: ops, marks: [line(errors, { x: "time", y: "errors" })] });
// A row of charts lining up their tops and bottoms.
createChart(kpi, { align: alignGroup("kpis", { sides: ["top", "bottom"] }), marks });
```

```python
upper = hg.Chart(metrics, align="ops").line(x="time", y=["auth", "payments"], labels=names)
lower = hg.Chart(errors, align="ops").line(x="time", y="errors")
kpi = hg.Chart(sales, align=hg.Align("kpis", sides=("top", "bottom"))).bar(x="region", y="sales")
```

A spec writes `"align": "ops"`, or `{ "group": "kpis", "sides": ["top",
"bottom"] }`; React, Vue, and Svelte take the option as a prop
(`<Chart align={ops}>`, `:align="ops"`). Charts line up where their boxes
start at the same place and have the same width (for top and bottom, the
same height), as in a column of a page.

- **A margin** is the distance from the chart's box to its plot, or with
  facets and subplots, to the outer edges of their plots: their gaps stay
  the layout's.
- **Margins follow the charts' needs.** A pan that widens an end tick
  label widens that side of every chart of the group, in the frame after
  the pan's, as a chart's own margins widen. Margins only grow while the
  group's charts and their sizes, fonts, themes, and options stay; a chart
  joining or leaving the group, or one laid out anew, lets them shrink to
  what the charts need then. Charts keep their own needs, never the
  group's, so a chart leaving a group draws with its own margins.
- **Narrow charts** give up a [value axis](axes-and-legends.md#more-value-axes)
  only when doing so widens the narrowest plot. An axis can stay in a
  margin another chart needs. In subplots, removing repeated labels can
  also free space between columns. When the group's left or right margin
  changes, the chart checks which axes fit again, even with an omission
  caption.
- **Rooms still help.** Charts with the same rooms everywhere need the
  same margins and nothing moves; a group adds what rooms do not fix: end
  labels, legends without rooms, and a chart without outside labels beside
  one with them.
- **Where it applies.** Charts on one page line up, mounted, hydrated, and
  in widgets, Streamlit, and `herceg/web` pages, whichever copy of the
  engine drew them; charts in other frames do not. One `renderToPDF`,
  `specToPDF`, or `hg.to_pdf` call lines up the charts of a group among
  its pages; an export of one chart is a group of one. A chart scrolled
  out of view keeps its last margins and lines up again once shown.
- **Margins that do not fit.** Where a group's margins would leave a
  chart's plot under 10 pixels, or a layout's fixed tracks, least sizes,
  or insets cannot take them (fixed tracks keep the room they leave over
  as their own), that chart keeps its own margins on every side until the
  group changes, and reports it once to `onError` (`"layout-failed"`):
  widen the chart, or take it out of the group.

## Sharing scales

A scale's `scope` says which panels share one instance of it.

| `scope` | Shared by |
| --- | --- |
| `"chart"` | Every panel (insets keep their own). Facets' default. |
| `"panel"` | No other panel. Subplots' default (x is the chart's with a navigator). |
| `"row"`, `"column"` | The panels of a row or column of the grid holding them. |
| `{ layout: id, by: "row" }` | A named grid's tracks. |
| `{ panels: [...] }` | A list of panels (the way an inset shares a parent's scale). |

- A shared scale's labels go at the outer edge of the panels along it;
  `x: { repeat: "all" }` labels every panel.
- Panels sharing a scale must agree on its type, domain, `zero`, and
  `nice`, and take its first panel's settings.
- A scale of a panel's own fits what that panel draws and zooms, pans, and
  resets by itself. Double-clicking outside the panels resets every scale.
- A category axis panels do not share holds only the categories of that
  panel's rows, so a category's band index can differ between panels.
- A scale's zoom is kept while its panels stay the same; when facets wrap
  anew (a new value), it fits its data again.
- The right y axis is shared as y is unless `yRight.scope` says otherwise
  (see [A second y axis](axes-and-legends.md#a-second-y-axis)), and each
  value axis of `yAxes` unless its own `scope` does
  ([More value axes](axes-and-legends.md#more-value-axes)). A panel draws
  the value axes its marks are on.

## Insets

An inset is a panel drawn over another panel's plot, as a zoomed view or
an overview: at the parent's top right, 8 px in, 35% of its plot by
default, with scales of its own.

```ts
import { inset, panel, panels } from "herceg/layout";

createChart(element, {
  panels: panels(
    panel({ id: "latency", title: "p99" }, [
      inset(
        { id: "detail", x: { domain: [start, end] } },
        { width: { fraction: 0.38 }, height: { fraction: 0.42 }, indicator: true },
      ),
    ]),
  ),
  marks: [
    line(data, { panel: "latency", x: "time", y: "p99", color: "region" }),
    line(data, { panel: "detail", x: "time", y: "p99", color: "region" }),
  ],
});
```

```python
detail = latency.inset("detail", place=hg.Place(inside="top-right"),
                       width=hg.Fraction(0.38), height=hg.Fraction(0.42),
                       x=hg.AxisOptions(domain=(start, end)), indicator=True)
detail.line(x="time", y="p99", color="region")
```

| Option | Means |
| --- | --- |
| `place` | `{ inside: "top-left" }` (a corner or edge middle, `inset` px in), or `{ at: { x, y }, anchor }` with fractions or pixels. |
| `width`, `height` | `{ fraction }` of the parent's plot or `{ px }`. |
| `indicator` | `true` or `{ connectors, style }`: boxes the inset's ranges on the parent with connecting lines. Needs number or time x and y of the same kind in both. |

- The box must stay inside the parent's plot; insets side by side may not
  overlap. A box too small for its axes and titles is refused with the room
  it needs.
- The inset draws over the parent's data, grid, and annotations; legends
  inside the plot go over it. It takes no room from the layout.
- Insets can hold insets. The pointer acts in the topmost panel; the
  keyboard reads a panel, then its insets. Screen readers hear "Detail,
  inset of p99".

## Panels' legends

`legend({ panel })` lists what one panel draws, and its entries hide and
show them in that panel only.

```ts
import { legend } from "herceg";

createChart(element, { panels, marks, guides: [legend({ panel: "latency", place: { inside: "top-left" } })] });
```

```python
latency.legend(place=hg.Place(inside="top-left"))
```

- Placed above the panel by default, or `{ inside }` in its plot,
  `{ side, scope: "panel" }` beside it, `{ side, scope: "chart" }` with the
  chart's legends.
- The chart's automatic legend lists what panels' legends leave out
  (`legend: true` keeps every entry there too). Marks drawn in every panel
  (`panel: "*"`) follow the chart's legend only.
- An entry hidden in some panels and shown in others is drawn half faded;
  its button shows it everywhere.

## Layout marks in panels

Pies, treemaps, sunbursts, trees, gauges, funnels, radars, Sankey diagrams, maps,
and networks draw in panels too.

- **In facets**, a layout mark is the chart's only mark besides those
  placed by its items or in pixels
  ([marks beside layout marks](hierarchy-and-flow.md#marks-beside-layout-marks)),
  and draws each panel's rows. A pie sums its panel's rows; radars keep
  every spoke and series, each scaled to its panel unless `domain` is given.
- **In subplots**, it has the panel it names (not `"*"`) to itself and such
  marks, beside panels with axes, which keep zooming and brushing.
- **Maps.** In facets each layer splits its rows unless `facet: "repeat"`
  (a base map), and every panel is fitted to all rows, so a place is at the
  same pixels in each panel.
- **Networks.** Facet panels share one layout; each draws its rows' links.
- **3D marks** share a subplot with other 3D layers, with their own camera
  (see [3D subplots](three-dimensional.md#3d-subplots)); 3D facets are
  refused.
- **State.** Facet panels share one drill root, one map or network view, and
  one set of moved nodes, with one event naming no panel. Each subplot has
  its own, set and read with `{ panel }` and reported with `panels: [id]`.

```ts
createChart(element, {
  marks: [
    geoshape(countries, { facet: "repeat" }),
    geopoint(stores, { longitude: "lon", latitude: "lat", size: "sales" }),
  ],
  facet: facet("year"),
  interaction: { zoom: true, brush: "lasso" }, // zooming one panel zooms them all
});
```

```python
(
    hg.Chart(stores, facet="year", zoom=True)
    .geoshape(data=countries, facet="repeat")
    .geopoint("lon", "lat", size="sales")
)
```

Items keep their keys in every panel, so a category has one color and one
legend entry. Values animate only in a chart of one layout mark.

## Working with panels

Methods that read or change one panel's state take `{ panel }`:

| Method | With `{ panel }` |
| --- | --- |
| `setViewport`, `getViewport` | The panel whose scales show the ranges. Without it, only scales every panel shares. |
| `select` | The panel the selection is made in. |
| `setVisibility`, `getHiddenKeys` | One panel's hidden series (with its own legend). |
| `getCamera`, `setCamera` | A 3D subplot's camera. |
| `getDrillRoot`, `setDrillRoot` | A subplot's tree. |
| `getItemPositions`, `setItemPosition` | A subplot's network. |

- Events name what they touched: `viewport` lists the scale instances and
  panels a change moved, `select` its `owner`, and subplot events carry
  `panels: [id]`.
- `getPanels()` describes every panel of the last frame, with its key, plot,
  axes, and an inset's `parent` (see
  [Panels and pixels](interaction.md#panels-and-pixels)).
- A selection whose panels go (their facet values leave the data) is
  cleared.
