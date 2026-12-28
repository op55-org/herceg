# Hierarchy, flow, and part-to-whole charts

Pies, treemaps, sunbursts, trees, gauges, funnels, radars, Sankey
diagrams, and networks. These **layout marks** place their own geometry in a panel
instead of using x and y scales, so each has its chart, each facet panel,
or a subplot to itself, with text, rules, regions, and custom marks placed
by its items or in pixels beside it (see
[marks beside layout marks](#marks-beside-layout-marks) and
[Layout](layout.md#layout-marks-in-panels)).

- [Pies and donuts](#pies-and-donuts)
- [Treemaps and sunbursts](#treemaps-and-sunbursts)
- [Trees](#trees)
- [Gauges](#gauges)
- [Funnels](#funnels)
- [Radars](#radars)
- [Sankey diagrams](#sankey-diagrams)
- [Networks](#networks)
- [Marks beside layout marks](#marks-beside-layout-marks)
- [What layout marks share](#what-layout-marks-share)

## Pies and donuts

```ts
pie(sales, { category: "region", value: "revenue" });
pie(sales, { category: "region", value: "revenue", innerRadius: 0.6 }); // a donut
pie(visits, { category: "browser" }); // counts rows
```

```python
hg.pie(sales, "region", "revenue", inner_radius=0.6)
```

- A slice per category, sized by the sum of `value` (or the row count);
  negative and missing values count as nothing.
- Slices go largest first, clockwise from the top (`sort: "input"` keeps
  the categories' order), 2 px apart.
- Labels sit beside the pie with leader lines where there is room; those
  that do not fit, smallest first, are left out (`labels: false` turns
  them off).
- The legend toggles slices; the rest fill the circle. Tooltips report a
  slice's value and share of the slices shown.
- Automatic shares use at most one decimal, adding only enough to distinguish
  zero and the whole, up to three percent decimals (0.03% and 99.996%).
  Tiny nonzero shares read `<0.001%`; shares just short of the whole read
  `>99.999%`. Bounds use the locale's number formatting.
- Pies animate value changes (`animation: { values: true }`), as do
  sunbursts (see [drilling](#drilling-into-trees)).

## Treemaps and sunbursts

```ts
treemap(sales, { path: ["region", "country"], value: "revenue" });
sunburst(sales, { path: ["region", "country", "city"], value: "revenue" });
treemap(org, { node: "team", parent: "parentTeam", value: "cost" });
```

```python
hg.treemap(sales, ["region", "country"], "revenue")
hg.sunburst(org, node="team", parent="parent_team", value="cost")
```

| Tree from | Means |
| --- | --- |
| `path` | Category fields from the outermost group in. A row ends at its first missing one; its value belongs to the node there. A row missing the first one belongs to the whole tree: to "All" where a [tree](#trees) draws it, and to no node of a treemap or a sunburst, which leave it out. Where a field display includes the missing category, a row missing a level's value goes on through a node of its own there instead ([Missing categories](fields.md#missing-categories)). |
| `node`, `parent` | Each row's node and parent. Rows without a parent are top-level; duplicate nodes, unknown parents, and cycles are errors. |

- A node's value is the sum of `value` over its rows and descendants (or
  their count). Rows missing a value (or of an infinite one), or of a
  negative one, add nothing, and the chart counts them among what it
  leaves out, as it does rows outside the tree; a total too large for a
  double is an error.
- **Treemaps** fill the room with nested rectangles (squarified, largest
  first), groups named in a strip along their top. **Sunbursts** draw a
  ring per depth around an empty middle, each node's angle its share of
  its parent's.
- Every leaf of a value above zero is drawn, however small, within the
  requested `levels`. A treemap leaf too small for its gap keeps the
  proportional box within its parent's content, without the gap and
  without overlapping siblings. Parent padding
  and label strips give way when they would leave children no room.
  Sunburst radial gaps give way to thin rings too; angular gaps shrink
  beside narrow sectors. These items remain available to picking,
  inspection, and export reports even when their labels do not fit.
- Nodes take their top-level group's color (deeper sunburst rings lighter),
  and the legend toggles top-level groups.
- Names go inside shapes with room for at least three characters. Tooltips
  report a node's path, value, and share; the arrow keys visit nodes depth
  first. Items keep their keys (a node's path or name) as the tree changes.
- Automatic shares use at most one decimal, adding only enough to distinguish
  zero and the whole, up to three percent decimals. Tiny nonzero shares read
  `<0.001%`; shares just short of the whole read `>99.999%`, with the bounds
  formatted in the chart's locale.

### Shapes, paint, and names

```ts
// A Marimekko: markets side by side, each split by segment, colored by segment.
treemap(sales, {
  path: ["market", "segment"], value: "value",
  tile: "slice-dice", sort: "input", gap: 1,
  color: "segment", fillOpacity: { measure: "share", range: [0.5, 1] },
  labels: { parents: false, content: [{ field: "segment" }, "\n", { value: true, style: { opacity: 0.7 } }] },
});
// Two rings at a time around a third of the radius, leaves lighter, names along the radius.
sunburst(flare, {
  path: ["ring1", "ring2", "ring3"], value: "size",
  levels: 2, innerRadius: 1 / 3, center: false, gap: 1,
  branch: { fillOpacity: 0.6 }, leaf: { fillOpacity: 0.4 },
  labels: { rotation: "radial" },
});
```

```python
hg.treemap(sales, ["market", "segment"], "value", tile="slice-dice", sort="input", gap=1,
           color="segment", fill_opacity=hg.Measure("share", range=(0.5, 1)),
           labels=hg.TreemapLabels(parents=False, content=[
               hg.LabelPart(field="segment"), "\n", hg.LabelPart(value=True)]))
hg.sunburst(flare, ["ring1", "ring2", "ring3"], "size", levels=2, inner_radius=1 / 3,
            center=False, gap=1, branch=hg.Look(fill_opacity=0.6), leaf=hg.Look(fill_opacity=0.4),
            labels=hg.SunburstLabels(rotation="radial"))
```

| Option | Marks | Means |
| --- | --- | --- |
| `tile` | treemap | `"squarify"` (the default): rows kept close to square. `"slice-dice"`: the top level side by side along x, the next along y, and so on. |
| `sort` | both | `"value"` (the default): largest first. `"input"`: the data's order. The legend follows it. |
| `gap` | both | Pixels between siblings, 2 by default; a sunburst's may be `{ angular, radial }`. |
| `levels` | both | Levels drawn below the root, all by default. A sunburst's rings keep their width as it is drilled. |
| `innerRadius` | sunburst | The empty middle, a fraction of the radius (0.18 by default). |
| `center` | sunburst | `false` leaves a drilled node out of the middle; a click there still goes up. |
| `color` | both | A field of the path whose values color the items, at any level; items above it are not filled. A tree of `node` and `parent` fields is colored by its top-level nodes. |
| `fillOpacity` | both | A number, or a measure read through a range: `{ measure, range }`, where the measure is an item's `"share"` of its parent, its `"value"`, or its `"depth"`. |
| `leaf`, `branch` | both | Looks (`fill`, `fillOpacity`, and an `opacity` the fill opacity is multiplied by) for items without and with children, over the paint above. |
| `breadcrumbs` | both | The strip above a drilled tree: shown while the chart drills or the tree is drilled (the default), never (`false`), or always (`true`). |
| `labels` | both | `true`, `false`, or `{ content, style }` (parts as in [labels of parts](marks.md#parts-with-a-look-of-their-own)) with, on treemaps, `at` (`"top-left"`, the default, or `"center"`) and `parents` (`false` names only rectangles without others inside and keeps no strip at the top of the others), and on sunbursts `rotation` (`"horizontal"` or `"radial"`, upright along each sector's radius) and `minAngle`. A path field names the item, or its ancestor at that level; another field writes the value all of the item's rows share, and nothing where they differ; `{ value: true }` writes its value. A part of one [`level`](interaction.md#parts-of-one-level) is written for that level's items alone, and an item none of whose parts write anything has no label. Fields are written on one line (only text parts break lines), names are black or white by what they are seen over, and those that do not fit are left out; `overlap` and time formats are refused. |
| `labels.minAngle` | sunburst | Degrees, from 0 to 360: every sector at least this wide (before gaps) is named with its whole label, whether it fits or not (it may run past its sector, as d3's zoomable sunburst names do), and no narrower one is. `1.72` is d3's rule of 0.03 radians. Without it, names show where they fit. A drilled sunburst's middle keeps its name where it fits. Each layout drawn applies it; while a drill or value change moves, labels move and fade between the two layouts' own. |

- With `color`, the legend lists the colors in `sort` order and toggles
  them; a hidden color's items leave the layout, and their ancestors'
  totals shrink with them.
- On a canvas, rectangles' shared edges and the gaps between them fall on
  device pixels where there is room, each gap at least one: a 1 px gap is
  2 device pixels at a pixel ratio of 1.5, never a blurred 1.5. Sunburst gaps are whole device
  pixels wide too, but beside sectors less than three gaps wide, which
  keep a narrower gap so that they still show (in SVG and PDF too). SVG
  and PDF, and PNG (drawn from the SVG), keep the layout's own numbers.

### Drilling into trees

```ts
const chart = createChart(element, {
  marks: [treemap(sales, { path: ["region", "country", "city"], value: "revenue" })],
  interaction: { zoom: true }, // click or Enter opens a node
});
chart.on("drill", ({ key, path }) => console.log(key, path.map((step) => step.label)));
chart.setDrillRoot(["Europe", "France"]); // by names from the top, or by item key
chart.getDrillRoot(); // { key: '[0,"Europe","France"]', path: [{ key, label: "Europe" }, ...] }
chart.setDrillRoot(null); // the whole tree
```

```python
hg.Chart(sales, zoom=True).treemap(path=["region", "country"], value="revenue")
```

- With `interaction.zoom: true`, a click on a node with children lays out
  its subtree in the room. Nodes keep their keys and colors; tooltips give
  shares of the node drilled into ("12% in Europe").
- A breadcrumb strip ("All / Europe / France") is part of the chart, so
  exports show it, with a native button over each step (`breadcrumbs`
  above). A sunburst also puts the drilled node in its middle (unless
  `center: false`), where a click goes up.
- Keys: Enter opens, Backspace goes up, 0 shows the whole tree; a toolbar
  has Up and whole-tree buttons (`interaction.toolbar: false` leaves it
  out; the keys, the breadcrumbs, and the middle still go up). Each change
  is announced.
- The pointer cursor shows where a click drills: over a node with children,
  and over a drilled sunburst's middle or a drilled tree's root; not over
  leaves.
- When a row selection takes clicks, a click selects the node's rows and
  Enter still drills.
- Steps are named by their raw values in `setDrillRoot`, `getDrillRoot`,
  and `drill` events; the breadcrumbs and announcements write them through
  the chart's [field displays](fields.md#layout-marks).
- `setDrillRoot` works with or without `interaction.zoom` and is followed by
  a `drill` event, which also reports when the data (or options replacing
  the table) lose the drilled node and the tree shows its nearest remaining
  ancestor.
- Facet panels share one drill root; each subplot's tree has its own.
- With `animation: { values: true }`, a sunburst drills gradually: the
  drilled node moves to the middle, its children fill the circle, and its
  siblings squeeze out to the edges (and back in, going up). The pointer
  does not stop it; meanwhile hovering, clicks, `getItems`, and text
  placed on items read the sectors as drawn. Treemaps show the new layout
  at once.
- Inspected items carry their path: an inspection's point of a tree's node
  has `names`, its raw names from the top below the whole tree's root,
  drilled or not (a pie slice's and a funnel stage's: their category), in
  `renderTooltip`, `hover`, `click`, and `contextMenu` events,
  `chart.inspect`, the adapters' callbacks, and Python's events
  (`event.inspection.points[0].names`, a tuple).

```ts
createChart(element, {
  marks: [sunburst(classes, { path: ["level1", "level2"], value: "size", levels: 2,
    labels: { rotation: "radial", minAngle: 1.72 } })],
  interaction: { zoom: true, toolbar: false },
  renderTooltip: ({ points: [point] }) => point && ["flare", ...(point.names ?? [])].join("/"),
});
```

```python
hg.Chart(classes, zoom=True, toolbar=False).sunburst(
    path=["level1", "level2"], value="size", levels=2,
    labels=hg.SunburstLabels(rotation="radial", min_angle=1.72))
```

## Trees

```ts
tree(orders, { path: ["category", "product"], value: "amount" });
tree(people, { node: "name", parent: "manager", direction: "down" }); // an organisation chart
```

```python
hg.tree(orders, ["category", "product"], "amount")
hg.tree(people, node="name", parent="manager", direction="down")
```

The hierarchy a treemap or sunburst draws as areas, drawn as nodes joined
by branches. It takes [their](#treemaps-and-sunbursts) `path`, or `node`
and `parent`, and their `value`, `color`, `fillOpacity`, `leaf`, `branch`,
`sort`, `levels`, `breadcrumbs`, and `tooltip`; its nodes have the same
keys, totals, legend, tooltips, selections, and
[drilling](#drilling-into-trees), so one of the three can take another's
place by its name.

| Option | Means |
| --- | --- |
| `direction` | Which way it grows: `"right"` (the default), `"left"`, `"down"`, or `"up"`. |
| `root` | Whether the node every top-level node is under is drawn: the whole tree, named "All" (unless `labels.content` has a part of `level: 0`, which then writes its label), or the node drilled into. By default "All" is drawn where one top-level node does not hold every row of the table, whatever the legend hides or a facet panel shows, and the node drilled into always; `false` leaves out both. |
| `labels` | `true` (the default), `false`, or `{ content, style }` (Python `hg.TreeLabels`), as treemaps' take them. |

- Growing right or left, a tree has a column per level and a row per leaf;
  growing down or up, a row per level and a column per leaf. A parent is
  midway between its first and last child. Leaves may end at any level.
- A node is a point whose area shows its total, over the least a node is
  drawn with, a radius of 1.5 px. A total of zero is drawn at that
  least, named, and read as the others are, where a treemap or a
  sunburst, whose areas are the totals, has nothing to draw; filter its
  rows to leave it out. A node none of whose rows has a value of zero or
  more is not drawn. Where every total is zero, tooltips and the
  description give no shares. Nodes above the level `color` names are
  hollow, "All" too, unless a `branch` or `leaf` look gives them a
  `fill`.
- Names go after leaves and before branches. Growing down or up, leaves'
  names are turned where one is wider than its column. Names are shortened
  to their room. Where rows are closer than a line of text, as many leaves
  are named as fit without touching, every second or every third, and so
  are the branches of a level; tooltips, the keyboard, and export reports
  still have every node. The pointer finds a node by its name too.
- "All" is read, focused, clicked, and selected as the other nodes are,
  and is the first the keyboard reads: its tooltip says the total, its rows
  are all the tree's, and it is under no level, so its key is the mark's
  alone, its `names` are empty, and a reference names it `{ mark, item: [] }`,
  which anchors and text placed on items take too.
- Rows missing their `path`'s first value are "All"'s own: its total,
  tooltip, and selections hold them, so it can be more than the top-level
  nodes together, whose shares are of it. No other node holds them: a tree
  that does not draw "All" (`root: false`, or drilled into a node) counts
  them among [what it leaves out](data.md#what-charts-leave-out).
  A click on it drills nothing. A sunburst's middle is an item where it is
  painted, over the node drilled into: empty, it stands for nothing.
- In a drilled tree, a click on the node drilled into goes up a level, as
  in a sunburst's middle, where clicks drill.
- A tree colored by a field of many values has a legend as long:
  `legend: false` leaves the room to the tree.
- New values show at once: `animation.values` is refused, as treemaps
  refuse it.

A [dendrogram](statistical-charts.md#dendrograms) draws a clustering, each
merge at its height on an axis, and a [network](#networks) in layers draws
links that make no tree, such as a node with several parents.

## Gauges

```ts
gauge(metrics, { value: "cpu", label: "CPU", format: { style: "unit", unit: "percent" } });
gauge(sensors, { value: "temp", max: 120, bands: [{ to: 60 }, { to: 90 }, { to: 120, color: "#e0464f" }] });
```

```python
hg.gauge(metrics, "cpu", bands=[70, 90, (100, "#e0464f")])
```

A gauge shows the **last finite value** of a number field, so appending
rows moves it. Its dial is a 240° arc from `min` to `max` (0 to 100 by
default, as in ECharts).

| Option | Means |
| --- | --- |
| `label` | The text under the value (the field's name by default). |
| `format` | Intl.NumberFormat options for the value and the ends. |
| `bands` | Ascending band ends, each from the previous end; a thin ring outside the track, colored by `color` or the palette. The value's arc takes its band's color. |

Values beyond the dial fill it to that end and are written as they are;
without a value, the track is empty and reads "–". Gauges animate value
changes. A click on one names the row whose value it shows (`target.row`
and `target.rows()`), as [Python's events](interaction.md#events) do
(`click.target.row`); it takes no `rowSelection`. A gauge shows one value,
with no needle, ticks, or threshold marker.

## Funnels

```ts
funnel(signups, { category: "stage", value: "users" });
funnel(signups, { category: "stage", value: "users", color: "stage" }); // a color per stage
```

```python
hg.funnel(signups, "stage", "users")
hg.funnel(signups, "stage", "users", color="stage")
```

- A centered bar per category, top to bottom in the field's order
  (`sort: "value"` puts the largest first), as wide as its value is to the
  largest stage's. Connectors between bars only lead the eye.
- Names go left of the bars (at most 35% of the width); each stage's value
  and share of the first stage go on or beside its bar (`labels: false`
  leaves them out).
- Tooltips report a stage's value and its share of the first and previous
  stages.
- Automatic shares use at most one decimal, adding only enough to distinguish
  zero and the whole, up to three percent decimals (30 of 100,000 reads as
  0.03%). Tiny nonzero shares read `<0.001%`; shares just short of the whole
  read `>99.999%`. A share just past the whole that still rounds to 100% at
  three decimals reads `100%`. Bounds use the locale's number formatting.
- **Colors.** Without `color`, every stage takes the palette's first color
  and there is no legend. `color`, the `category` field again, colors each
  stage as pie slices are colored: through the chart's `scales.color`, the
  field's display colors, or the palette, with a legend entry per stage
  that hides it (the stages left are drawn against the widest of them).
  Another field is refused: a funnel's stages are its categories.
- There is no trapezoid (area-proportional) layout.

## Radars

```ts
radar(scores, { category: "skill", value: "score", series: "player", reduce: "mean" });
radar(players, { fields: ["speed", "power", "range", "stamina"], series: "name" });
```

```python
hg.radar(scores, "skill", "score", series="player", reduce="mean")
hg.radar(players, fields=["speed", "power", "range"], series="name")
```

| Spokes from | Means |
| --- | --- |
| `category` and `value` | A spoke per category (in dictionary order), a row per series and spoke. |
| `fields` | A spoke per number field, each row a polygon named by `series`. |

- A polygon per series, filled at `fillOpacity` (0.15 by default), with a
  dot at each value (`points: false` leaves them out). 3 to 100 spokes.
  Where a field display includes the missing category, rows missing the
  `category` take a spoke of their own, last (beside up to 100 named
  ones), and rows missing `series` a polygon
  ([Missing categories](fields.md#missing-categories)).
- A series' rows on one spoke combine by `reduce`: `"last"` (the default)
  keeps the last with a value, and `"mean"`, `"sum"`, `"min"`, and `"max"`
  combine those with one, as a heatmap's cells do. The combined value is
  what the polygon, the scale, the key, tooltips, keyboard readings, and descriptions
  show; the rows `"last"` replaces are counted as `replaced`, and those of a
  sum too large to represent as `overflow` ([What charts
  leave out](data.md#what-charts-leave-out)). A vertex stands for the row
  whose value it shows (the last, the least, or the greatest), as tooltips'
  fields read it, and for none where it sums or averages several. A click on
  it gives every row it combines (`target.rows()`), its `row` where that is
  one, and its category and series as its `provenance` ([What a clicked item
  stands for](interaction.md#events)). Without `series`, all rows are one
  polygon named `label ?? value ?? "Value"`: the raw value field's name for
  long data, or `"Value"` with `fields`, unless `label` names it.
- The ordinal `scales.color` lookup key is that polygon name without
  `series`, or each raw series value with it. A field display changes the
  readable title, keeping the raw key. `color` (Python `color=`) sets one
  constant paint for the fill, outline, points, and legend swatch, with the
  existing fill opacity. The polygon still participates in a declared
  scale and its legend and visibility.
- Every spoke shares one linear scale from the center (0, or the least
  value, to a round number above the largest shown), or `domain`. Values
  beyond it sit at the rim or center, and tooltips say so.
- A spoke with no value in any of a series' rows leaves its vertex out; the
  outline breaks and the polygon goes unfilled.
- Spoke names go outside the rim; the radar shrinks to 60% to fit them,
  then shortens or drops names.
- In facet panels every radar has the table's spokes and series, each
  scaled to its own panel unless `domain` is given.

## Sankey diagrams

```ts
sankey(energy, { source: "from", target: "to", value: "twh" });
sankey(sessions, { source: "page", target: "next" }); // counts rows
```

```python
hg.sankey(energy, "source", "target", "twh")
```

- Nodes are the names in `source` and `target`. A link is as thick as the
  sum of `value` (or the row count).
- Rows with missing names or nonpositive or infinite values, self-links,
  and links that would close a cycle are left out; the chart's description
  says how many. Where the source's or the target's field display
  includes the missing category, rows missing that name flow from or to a
  node of that field's own: missing a source is not missing a target, and
  the node is keyed by its field, `["flows",{"missing":"from"}]`
  ([Fields sharing nodes](fields.md#fields-sharing-nodes)).
- Nodes stand in columns by their longest path from a node nothing flows
  into, as d3-sankey's "justify" alignment does, and settle near the nodes
  they connect to (`sort: "input"` or `"value"` instead). `nodeWidth` sets
  the bars' width (12 px).
- Nodes take the palette's colors in reading order, or with `scales.color`
  the scale's color for their name (its `map`, then its palette by each
  name's place, sources' names first). Links are translucent bands in
  their source's color. Labels show a node's
  name and value inside the diagram, dropping values, then shortening
  names, then hiding labels that overlap a larger node's.
- Tooltips report a node's inflow and outflow or a link's value, or what
  `nodeTooltip` and `tooltip` write ([Tooltips of links and
  nodes](#tooltips-of-links-and-nodes)). There is no legend. The layout is recomputed whenever the table changes.
- Links spanning several columns pass behind the nodes between. Nodes
  cannot be placed by hand, and hovering a node does not highlight its
  links.

## Networks

```ts
graph(friendships, { source: "a", target: "b" });
graph(messages, {
  source: "from",
  target: "to",
  value: "count", // link widths
  nodes: people, // a table with a row per node
  node: "name",
  color: "team", // colors and the legend
  size: "followers", // node areas, and which nodes are named first
});
graph(reports, { source: "manager", target: "report", layout: "layered" }); // in layers
graph(friendships, { source: "a", target: "b", layout: { type: "circular", sort: "name" } });
```

```python
hg.graph(talks, "from", "to", nodes=people, node="name", color="team")
hg.graph(reports, "manager", "employee", layout={"type": "layered", "direction": "right"})
```

**Nodes and links**

- Nodes are the names in `source` and `target`, and with `nodes`, the
  `node` field's names, so nodes without links draw too. A later nodes row
  for the same node replaces its color and size.
- Links are undirected unless `directed: true`, which draws arrowheads and
  bows a pair's two links apart. Link width follows the sum of `value` (1
  to 6 px).
- A link from a node to itself is drawn as a loop, which points away from
  the node's other links: out of a circle, across a layered layout's
  direction. It is one link, which a directed network's nodes count both
  in and out. Filter such rows out to draw none.
- Rows without a source, a target, or a positive, finite value are left
  out. The description counts them, but for rows of a zero, which are
  links of nothing, as [`getOmissions()`](data.md#what-charts-leave-out)
  does by reason.
- `linkLabelField` writes a category at the middle of the heaviest links
  where it covers nothing.
- Nodes are circles of 5 px, or sized by area with `size` (3 to 14 px),
  ringed in the background color. With `color`, nodes and the links within
  a category take its color, and the legend toggles categories; nodes
  whose row misses it are muted, or a group of their own where its display
  includes the missing category ([Missing categories](fields.md#missing-categories)).
- Names stand beside the most connected nodes in view, or with `size`, the
  largest: at most 50 of them, and fewer where more are in view (46 of 60,
  35 of 100, 11 of 1,000), so zooming in names more. `labels: { max: 60 }`
  (Python `labels=hg.GraphLabels(max=60)`) names up to that many, at most
  2,000. It is a limit, not a promise: a name that would cover a node or
  another name is left out; a larger chart, or zooming in, makes room.
  The tooltip names every node. `labels: false` turns the names off.

### Tooltips of links and nodes

```ts
graph(messages, {
  source: "from",
  target: "to",
  value: "count",
  directed: true,
  nodes: people,
  node: "name",
  tooltip: { fields: ["sentAt"], content: [{ field: "from" }, " wrote to ", { field: "to" }] }, // links
  nodeTooltip: { fields: ["team"], content: [{ series: true }, ": ", { measure: "in" }, " received"] }, // nodes
});
```

```python
hg.graph(messages, "from", "to", "count", directed=True, nodes=people, node="name",
         tooltip=hg.Tooltip(fields=["sentAt"]),
         node_tooltip=hg.Tooltip(content=[hg.LabelPart(series=True), ": ", hg.LabelPart(measure="in")]))
```

- A network's `tooltip` writes its links, from their table, and
  `nodeTooltip` its nodes, from the `nodes` table; a Sankey diagram's write
  its flows and its nodes, which have no table. Both take `content`,
  `heading`, and `fields` as [other marks do](interaction.md#content);
  without a nodes table, `nodeTooltip` takes no fields.
- `{ field }` of the `source` or `target` writes a link's end, however
  many rows the link sums. Other fields write the value all of a link's,
  or a node's, rows share, and "–" where they differ; `fields` show where
  it is one row.
- `{ measure }` writes a number worked out for a node, in its own `format`
  or as the mark writes it:

  | Measure | Of a node |
  | --- | --- |
  | `"in"`, `"out"` | What its links bring in, and take out: the sums of `value`, or without one, how many: a Sankey diagram counts rows, as its bands are thick, and a network the distinct links drawn. In a network, with `directed: true`. |
  | `"links"` | Networks: how many links are drawn at it. |
  | `"total"` | Networks: its value in events and inspections: the sum of `value` over its links, both ways together, or how many links. |

  Links into hidden groups do not count, and in a facet panel, only the
  panel's links do.
- Unless told otherwise, a node of a directed network with a `value` reads
  what comes in and goes out ("2 links, Amount 5 in, 5 out"), and of an
  undirected one, the total. A link without `value` reads its name, its
  `linkLabelField`, and how many rows it is, where more than one
  ("A → B: replies, 3 rows").

**Layouts**

| `layout` | Places nodes |
| --- | --- |
| `"force"` (default) | A force simulation after d3-force, starting from pivot MDS positions so rings come out round and trees unfold; separate pieces pack in rows. `{ type: "force", settle: false }` keeps other nodes still when one is moved. |
| `"circular"` | One circle, by group then `sort`: `"degree"` (default), `"input"`, or `"name"`. Links are chords. |
| `"layered"` | Layers from source to target (Sugiyama), for trees and directed acyclic networks, `direction` `"down"` (default), `"right"`, `"up"`, `"left"`. Links closing a cycle are turned around for placing only. |

- Every layout is deterministic, and a force layout comes out the same in
  every browser, Node, and Python. Static exports lay a network out to the
  end at once; in the browser a layout spreads over animation frames (about
  12 ms each), so the page stays responsive, and `chart.loading` settles
  once it is drawn.
- Nodes keep their places as data changes: remaining nodes start where they
  were, new ones beside their neighbors, and a short simulation moves only
  nodes within two links of the change.
- A force layout of 5,000 nodes from 20,000 link rows takes about 0.4 s; one
  of 50,000 nodes from 200,000 rows about 2.4 s (Chrome, Apple M6).
  Circular layouts take milliseconds.

**Navigating and moving nodes**

```ts
const chart = createChart(element, {
  marks: [graph(messages, { source: "from", target: "to", directed: true, linkLabelField: "kind" })],
  interaction: { drag: true, zoom: true },
});
chart.on("itemMove", ({ key, position }) => save(key, position));
chart.setItemPosition('[0,"Ana"]', { x: 40, y: -12 }); // layout units
chart.setItemPosition('[0,"Ana"]', null); // back where the layout puts it
chart.getItemPositions(); // the nodes moved
```

```python
hg.Chart(talks, zoom=True, drag=True).graph("from", "to", directed=True, link_label_field="kind")
```

| Option | Does |
| --- | --- |
| `interaction.pan: true` | Pans by dragging. |
| `interaction.zoom: true` (or `"xy"`) | Map gestures: wheel with Ctrl or ⌘ (trackpad pinch) at the pointer, pinch between the fingers, drag to pan, double-click or 0 to reset, Shift+arrows, plus and minus, and a toolbar. The viewport is in layout units, y down; node sizes stay in pixels. |
| `interaction.drag: true` | Dragging moves a node; in a force layout, nearby nodes settle around it once dropped (about 0.3 s). Escape puts it back. Shift+arrows moves the node read (Alt+Shift+arrows with zoom on); 0 or the toolbar puts every node back. |
| `interaction.brush: "lasso"` | Selects nodes at their centers through a `rowSelection` bound to the nodes table. With zoom, Shift-drag pans. |

- With any of these, a finger dragged over the network does what a mouse
  does, and the page stays where it is. To scroll the page with one
  finger, and zoom and pan the network with two, see
  [Swipes over maps and networks](interaction.md#swipes-over-maps-and-networks).
- Moves are kept in layout units, so they follow resizes and zoom, and last
  while their node remains. `getItemPositions` and `itemMove` report only
  nodes moved, never those that settled.
- Where nodes settle depends only on which nodes were moved where, so a
  chart given saved moves draws the same picture.
- Facet panels share one layout and its moves; each subplot has its own.
- An application that rebuilds a chart from a changed spec (as Streamlit
  does on each run) keeps node places with `carryNodePositions`:

```ts
import { carryNodePositions, chartFromSpec } from "herceg/spec";

const next = chartFromSpec(element, changedSpec, buffers);
carryNodePositions(previous, next); // before the old chart is destroyed
previous.destroy();
```

**Limits.** At most 50,000 nodes and 200,000 links: `graph()` refuses
more, and a network that grows past them draws nothing until it shrinks
(its description says why). Layered layouts needing more than 500,000 bend
points draw nothing. Filter or aggregate larger networks first. Networks of 50,000 work units or more (a
node counts one, a link a twentieth) draw with WebGL2: a settled pan of
50,000 nodes and 200,000 links takes about 12 ms of main-thread work on an
otherwise idle machine (17 on Canvas, which draws them without WebGL2) and
about 2–2.5 ms while other work keeps cores busy ([Networks](../comparison.md#networks)). Hovering a node does not highlight its neighbors, links of a
pair named differently have no label, and settling after a move reaches at
most 1,000 nodes.

## Marks beside layout marks

Text, rules, regions, and custom marks draw beside a layout mark in its
panel when they are placed by its items or in pixels. Pies, funnels,
treemaps, sunbursts, and trees give their items' geometry: a place
`{ item: { mark, item }, at, offset }` is on the start (left or top, the
default), `"center"`, or `"end"` of an item's box along one axis, and text
`from` an item stands at a point of its box. An item is named by its names
from the top (a slice's or a stage's category, a tree node's path), each a
name or `{ field }`, each row's value of a category field of the mark's
table. A Marimekko's market names above its columns and rules at their
edges:

```ts
createChart(element, {
  padding: { top: 28 },
  marks: [
    treemap(sales, { id: "cells", path: ["market", "segment"], value: "value" }),
    text(markets, {
      from: { mark: "cells", item: [{ field: "market" }], at: "top-left", offset: { x: 3, y: -16 } },
      label: { field: "market" },
    }),
    rule(markets, { x: { item: { mark: "cells", item: [{ field: "market" }] }, at: "start" } }),
  ],
});
chart.getItems({ mark: "cells" }); // { revision, items: [{ key, names, label, value, box, depth, parent }, ...] }
```

```python
(
    hg.Chart(padding={"top": 28})
    .treemap(data=sales, path=["market", "segment"], value="value", id="cells")
    .text(
        data=markets,
        from_=hg.ItemAnchor("cells", [hg.col("market")], at="top-left", offset=(3, -16)),
        label=hg.Label(field="market"),
    )
    .rule(data=markets, x=hg.ItemCoordinate("cells", [hg.col("market")], at="start"))
)
```

- **Same frame.** They are drawn after the layout mark in each frame, from
  its items as that frame drew them, so they never lag a frame, during a
  pie's value transition too. A row whose item is not drawn (hidden, drilled
  out of view, too small to draw) is left out.
- **Anchors.** Text `from.at` is a corner (`"top-left"`), an edge's middle
  (`"top"`), or `"center"`, and the label's block is aligned to it unless
  its style sets `align` or `verticalAlign`; `offset` moves it right and
  down.
- **Paint and picking.** They paint over the layout mark unless `zIndex`
  says otherwise (its own is 0) and are picked above it, taking their own
  clicks over a tree that drills; `pick: false` lets the pointer through to
  the items. Annotations with `legend: true` list their labels after the
  layout mark's items, in a subplot's legend too. They are not cut by default
  (`clip: "plot"` or `"chart"` cuts them), so names above a treemap show
  in the chart's padding; a facet panel's stay within it and half the gap
  beside it, a subplot's within its plot.
- **In pixels.** Beside gauges, radars, Sankey diagrams, networks, maps, and
  3D plots, which give no item geometry, marks are placed in pixels or
  fractions only.
- **Refused.** Marks along x and y (a line, bars, text at data values) are
  refused beside a layout mark, the error naming these ways in, as are
  places on the items of a mark drawn in another panel or of a mark that
  gives no item geometry.
- **Reading items.** `chart.getItems({ mark, panel? })` gives copies of the
  items the frame on screen drew, in reading order (as the keyboard visits
  them), with that frame's `revision` (as `render` reports it; interpolated
  during transitions), or `undefined` before the first frame and in charts
  without layout marks. Each has its
  `key`, `names` from the top, `label`, `value`, `box`, a slice's `sector`
  (center, radii, and angles clockwise from 12 o'clock in radians), and a
  tree node's `depth` and `parent`. A custom mark reads them while it draws
  with `context.items(mark)`, in exports too.

## What layout marks share

- **One per panel.** A layout mark shares its panel only with marks placed
  by its items or in pixels ([above](#marks-beside-layout-marks)); it does
  not zoom along axes, brush ranges, or sync. Maps and networks pan and
  zoom their own plane; trees drill.
- **Colors** follow what items stand for: pie slices, funnel stages with
  `color`, top-level branches, radar series, and network groups share
  colors and legend entries with other marks of the same field; Sankey
  nodes take `scales.color`'s colors by name, without legend entries
  ([Styling](styling.md#colors-follow-what-series-stand-for)).
- **Selection.** Pies, funnels, treemaps, sunbursts, trees, Sankey diagrams,
  and networks take a `rowSelection`: clicks select an item's rows, and items
  draw their selected share ([Selected rows](interaction.md#selected-rows)).
  Gauges and radars refuse one; a click on them still names its rows
  (`target.row` and `target.rows()`).
- **Tooltips** read the item under the pointer; charts of items alone refuse
  the [inspection](interaction.md#inspection) modes `"nearest-x"` and
  `"nearest-y"`. `tooltip.fields` show more of an
  item's row where the item is one row (slices, stages, nodes, links of one
  row); items summing several rows show none.
- **Field displays.** With the chart's `fields`, items' names, their sums
  and values, and the fields they name are written through the displays,
  in legends, labels, tooltips, breadcrumbs, and the text alternative
  ([Layout marks](fields.md#layout-marks)); keys, hiding, selections, and
  drills keep the raw values. Gauges take their value field's display as
  [before](fields.md#tooltips-labels-and-gauges).
- **Animation.** Pies and gauges animate changed values; the others show
  them at once.
- **Facets and subplots.** See [Layout](layout.md#layout-marks-in-panels).
