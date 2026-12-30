# Marks

A **mark** is one visual layer of a chart: lines, areas, bars, points,
heatmaps, annotations, and more. Marks in one chart share its scales, axes,
legend, tooltips, and interaction. This guide covers the marks along x and
y axes, the options they share, encodings, annotations, and custom marks.

- [Choosing a mark](#choosing-a-mark)
- [Options marks share](#options-marks-share)
- [Lines](#lines)
- [Areas and stacks](#areas-and-stacks)
- [Line breaks and conditional bands](#line-breaks-and-conditional-bands)
- [Bars](#bars)
- [Waterfalls](#waterfalls)
- [Points](#points)
- [Heatmaps](#heatmaps)
- [Segments](#segments)
- [Encodings](#encodings)
- [Placing rows by pixels or fractions](#placing-rows-by-pixels-or-fractions)
- [Annotations](#annotations)
- [Custom marks](#custom-marks)

## Choosing a mark

| To show | TypeScript | Python | Guide |
| --- | --- | --- | --- |
| Values over time or a sequence | `line`, `area` | `hg.line`, `hg.area` | this page |
| Values by category | `bar` | `hg.bar` | this page |
| Steps of a running total: a budget, a bridge from one figure to another | `waterfall` | `hg.waterfall` | [Waterfalls](#waterfalls) |
| Two numbers per row | `point` | `hg.scatter` | this page |
| A move or change from one place to another: arrows, dumbbells, comets | `segment` | `hg.segment`, `Chart.segment` | [Segments](#segments) |
| A value over two axes | `heatmap`, `contour`, `histogram` (x and y) | `hg.heatmap`, `hg.contour`, `hg.histogram` | this page, [Statistical charts](statistical-charts.md) |
| Distributions | `histogram`, `hexbin`, `boxplot`, `boxen`, `violin`, `rug`, `errorbar` | same names; `herceg.express` | [Statistical charts](statistical-charts.md) |
| Clustering trees | `dendrogram` | `Chart.dendrogram` | [Statistical charts](statistical-charts.md#dendrograms) |
| Prices | `candlestick` | `hg.candlestick` | [Financial charts](financial-charts.md) |
| Parts of a whole, trees, flows, networks | `pie`, `treemap`, `sunburst`, `tree`, `gauge`, `funnel`, `radar`, `sankey`, `graph` | same names | [Hierarchy and flow](hierarchy-and-flow.md) |
| Places on a map | `geoshape`, `geopoint` | `hg.choropleth`, `hg.scatter_geo` | [Maps](maps.md) |
| Three dimensions | `point3d`, `line3d`, `surface` | `hg.scatter_3d`, `hg.line_3d`, `hg.surface` | [3D charts](three-dimensional.md) |
| Thresholds, spans, notes | `rule`, `region`, `text` | `Chart.rule`, `.region`, `.text` | [Annotations](#annotations) |
| Anything else | `custom` | (JavaScript only) | [Custom marks](#custom-marks) |

What each mark supports (facets, zoom, brushing, legend toggles, animation,
...) is in [one table](support.md).

In TypeScript a mark is a function of a table, or an array of [row
objects](data.md#rows), and options: `line(table, { x, y })`. In Python, a
helper makes a chart of one mark
(`hg.line(df, x=, y=)`), and `hg.Chart(df)` composes marks with methods
(`.line(x=, y=)`), each returning the chart. Python spells options in
snake_case; the meaning is the same.

## Options marks share

Most marks take these; where only some do, the row says which, and
[What each mark supports](support.md) lists the rest.

| Option | Means |
| --- | --- |
| `x`, `y` | Fields placed along the axes. Several value fields (`y: ["p50", "p99"]`) draw a series each; with a `series` field, a series per value field and series value ([below](#value-fields-split-by-a-series-field)). |
| `series` | A category field: a series per value (long format). `false` for none. |
| `color` | A category field through the chart's color scale, which splits series as `series` does unless `series` is given, or a CSS color (see [Styling](styling.md#colors)). |
| `stroke`, `fill`, `strokeWidth`, `dash`, `opacity`, `fillOpacity`, `strokeOpacity` | Constant paint; `stroke` and `fill` win over `color`. `opacity` is the whole mark's. |
| `dodge` | Where a mark stands in each band of a category axis beside the other marks there ([Marks sharing a band](#marks-sharing-a-band)): `true`, its series side by side in a slot of its own (bars and box plots by default; points, lines, areas, error bars, and segments with `true` stand on the bars whose series they describe); `false`, over the whole band, taking no slot; `{ group }` (Python `{"group": name}`), in one slot with the marks naming that group. Bars on a number or time axis share its positions the same way where they ask, with `true` or a group. |
| `stack` | Series piled up at each position: bars, areas, and histograms. |
| `id` | A name other marks and events refer to. |
| `itemKey` | A category, number, or time field naming each row's item, on marks whose items are rows (lines, areas, bars, points, rugs, error bars, candlesticks, rules, regions, and text over tables, map layers, 3D points and lines, custom marks) ([Item keys](#item-keys)). Python: `item_key`. |
| `label` | The series' name in the legend and tooltips: text for a single series, or parts naming each series: text, `{ series: true }`, `{ field }` (the series field, or a line's or area's color field), and `{ label }` (a field's label) ([Names](fields.md#names)). Without it, series are named through the chart's [field displays](fields.md). |
| `legend: false` | Left out of the chart's legends while still drawn. |
| `axis: "right"` | Draw on the second y axis ([Axes](axes-and-legends.md#a-second-y-axis)): marks with a y value axis; horizontal marks and lines along y stay on the left. `axis` takes `"left"` (the default) or `"right"`; unknown values are refused with the mark's name and the available axes. |
| `panel`, `facet` | Which subplot it draws in; `facet: "repeat"` draws all rows in every facet panel ([Layout](layout.md)). |
| `clip` | What the drawing is cut to: `"plot"` (data's and regions' default), `"chart"`, or `false` for nothing, so markers at the plot's edge show whole. Rules and text have their own default ([Annotations](#annotations)). The plot's cut reaches past the ends of fitted axes by half the widest stroke the panel's marks draw (lines and their looks along them, outlined areas, bars' outlines, rules cut to the plot, segments' widths and end caps; while values move, the wider of the two scenes'), so a line at its highest value or an outline on the baseline draws whole, and is picked where it shows; a navigator's overview does the same. Ends a `domain` or a zoom sets cut at the plot (as do a position scale of the chart's own with a `domain` that the panel's marks or annotations stand on), as does y while x is zoomed. Markers keep room inside fitted domains instead (an axis' automatic `padding`). |
| `zIndex` | Paint order ([Styling](styling.md#paint-order)). |
| `pick: false`, `inspect: false` | Not an event target (clicks pass through to what is under it), and not read by inspection: tooltips, the crosshair, hover events ([Interaction](interaction.md#inspection)). |
| `description` | What the chart's description says of the mark, in place of its own sentences: a sentence, or `false` for nothing ([A mark's own words](accessibility.md#a-marks-own-words)). |
| `tooltip: { fields, content }` | More of the row in tooltips, and each point's row written as one line of parts ([Interaction](interaction.md#tooltips)); marks that summarize rows (histograms, hexagonal bins, box plots, boxen, violins, contours) take `content` and `heading` alone ([Items that summarize rows](interaction.md#items-that-summarize-rows)), and networks refuse it. |

A decoration drawn with a line, a rule, or another mark along axes (a halo,
borders by hand) takes `pick: false, inspect: false, description: false`, and
`legend: false` where it would have an entry. Each does one thing, so a
target line can let clicks through and still be described. A base map under
a map's data, whose marks take no `pick`, takes
`inspect: false, description: false`.

### Item keys

An *item* is one thing a mark draws: a point, a bar, a line's
observation, an annotation's row, or a layout mark's slice or node.
Without `itemKey`, a row's item is that row, the same through appends and
drops but not through `reset`; a bar is named by its series and position.
With it, the field's value names the item, across resets and replaced
tables. Clicks, selections of items, a tooltip pinned to an item, and
value transitions name items by it ([Selections](interaction.md#selections),
[Animation](interaction.md#animation)); the [roadmap](../roadmap.md) lists
the marks whose values do not transition yet:

```ts
bar(ranked, { id: "brands", itemKey: "brand", x: "value", y: "rank" });
point(data, { x: "x", y: "y", itemKey: "id" }); // points move to their new place when values animate
```

```python
chart.bar(x="value", y="rank", item_key="brand", id="brands")
```

Rows sharing a value are one item, and a missing value names the row by
its identity. `itemKey` neither splits series nor colors; give the mark an
`id` when its items must be followed while other marks come and go. Marks
whose items aggregate rows (histograms' bins, box plots' boxes, pies'
slices, trees' nodes) name their items by what they group, and refuse it,
as does an annotation placed by constants alone: it reads no rows to name.

**Dash** takes a pixel array or a matplotlib string: `"-"` (solid), `"--"`,
`":"`, `"-."`. String patterns are `[3.7, 1.6]`, `[1, 1.65]`, and
`[6.4, 1.6, 1, 1.6]` times the stroke width; arrays stay in CSS pixels.
`line(t, { x, y, strokeWidth: 2, dash: "--" })` draws `[7.4, 3.2]`.

### Reading a mark's inputs

A mark keeps what it was given. `mark.table` is the table it reads (a
row view's source; undefined for an annotation of constants alone),
`mark.view` the [row view](data.md#row-views) it shows when it was given
one, and a network's `mark.nodes` its nodes table. Each is the object
given, read live; read them, never write through them. A mark function
given a table types `table` by its fields (`TableMark`), so reads check
their field names; a mark typed only as `ChartMark`, or as a mark
function's return type (`ReturnType<typeof bar>`, which takes every bar),
reads any field, checked when read:

```ts
const teams = table({ team: ["A", "B"], v: [1, 2] });
const mark = bar(teams, { x: "team", y: "v" });
mark.table === teams; // true
mark.spec.y; // "v": its channels, as declared
mark.table.value("v", 1); // 2
mark.table.value("w", 0); // a type error: no field "w"
```

Channels are read from `mark.spec`, in the forms they were declared in:
a field's name, a list of value fields (`y: ["p50", "p99"]`), a constant
or a coordinate, or a condition (`encode`). A stack's computed base and
top are geometry, not fields; a derived table's computed columns are its
own fields. Before reading a channel as a field, narrow it:
`typeof field === "string" && mark.table.has(field)`. With a view,
`mark.view.read().indices` holds the positions in `table` it shows, in its
order (undefined: every row, in table order). Marks of a loaded spec
(`loadSpec(spec).config.marks`) read alike, their tables named by the
spec. Python's spec (`chart.to_spec()`) names the same tables and
channels.

### Value fields split by a series field

A line, area, or bar of several value fields and a `series` field draws a
series for each pair of value field and series value: revenue and cost by
region are four series, named "Revenue, North" to "Cost, South", in field
order and then in the series field's order. Rows are split once, not
reshaped into a long table.

```ts
bar(sales, { x: "month", y: ["revenue", "cost"], series: "region" }); // four bars a month
line(sales, { x: "month", y: ["revenue", "cost"], series: "region" }); // four lines
bar(sales, { x: "month", y: ["revenue", "cost"], series: "region", stack: { groupBy: "field" } });
line(sales, {
  x: "month",
  y: ["revenue", "cost"],
  series: "region",
  encode: { color: { seriesPart: "field" } },
}); // revenue in one color, cost in another
```

```python
hg.bar(sales, x="month", y=["revenue", "cost"], series="region")
hg.bar(sales, x="month", y=["revenue", "cost"], series="region", stack=hg.Stack(group_by="field"))
hg.line(sales, x="month", y=["revenue", "cost"], series="region",
        encode=hg.Encodings(color=hg.Channel(series_part="field")))
```

- **Colors and legend.** Each pair has a color and a legend entry of its
  own. `color: "region"` gives the pairs of a region one color and one
  entry, which hides them together; `encode: { color: { seriesPart:
  "field" } }` (Python `hg.Channel(series_part="field")`) does the same by
  value field, and `seriesPart: "series"` by series value, as `color:
  "region"` does. Parts are the series': a table's field named `"field"`
  is no part. Other marks and channels refuse `seriesPart`, as do these
  marks without both several value fields and a series field.
- **Keys.** A pair is keyed by its parts, never by the text its name
  writes: the field "a" of the value "b, c" and the field "a, b" of the
  value "c" both write "a, b, c", and stay two colors, two entries, and two
  hidden keys. A scale of categories names a pair by its parts in its
  `domain` and `map` (`{ field, value }`, Python `hg.SeriesPair(column,
  value)`; see [Scales of categories](styling.md#scales-of-categories)), as
  legend entries' targets do; the text "a, b, c" there is a category, which
  colors no pair.
- **Grouping and stacks.** Bars stand side by side, every pair in a slot;
  on bands of their own series values (`x: "region", series: "region"`),
  each band's pairs stand apart by value field.
  `stack: true` puts every pair in one signed stack at each position;
  `stack: { groupBy: "field" }` (Python `hg.Stack(group_by="field")`)
  stacks each value field's series values in a slot of their own, revenue's
  regions beside cost's, and `groupBy: "series"` each series value's
  fields. `offset: "fill"` takes shares of each stack's total. Areas stack
  alike, their stacks over each other; with `groupBy: "series"` they take
  the offsets `"zero"` and `"fill"`, and no `order`. Lines trace each pair.
- **Names.** A pair's name is its value field's label and its series
  value's display, joined by ", " ([Names](fields.md#names)). `label`
  parts order and join them: `{ seriesPart: "field" }` writes the value
  field's label, `{ seriesPart: "series" }` the series value (as `{ field }`
  naming the series field does), and `pairNames` gives pairs names of
  their own, each by both parts, over every other name:

  ```ts
  bar(sales, {
    x: "month",
    y: ["revenue", "cost"],
    series: "region",
    label: [{ seriesPart: "series" }, ": ", { seriesPart: "field" }], // "North: Revenue"
    pairNames: [{ field: "cost", value: "South", name: "Southern costs" }],
  });
  ```

  ```python
  hg.bar(sales, x="month", y=["revenue", "cost"], series="region",
         label=[hg.LabelPart(series_part="series"), ": ", hg.LabelPart(series_part="field")],
         pair_names={hg.SeriesPair("cost", "South"): "Southern costs"})
  ```

  The name reaches the legend, tooltips, the keyboard, the text
  alternative, and inspection; an entry the pairs of a part share (`color:
  "region"`) keeps that part's name. A pair named of a value field the
  mark does not have is refused, and of a series value no row holds yet,
  named for when it comes; `null` names the missing category's pair.
- **References.** A pair's series is named by both parts:
  `{ mark: "money", series: { field: "cost", value: "South" } }`, Python
  `hg.SeriesReference("money", hg.SeriesPair("cost", "South"))`, in
  selections and in what `chart.referenceOf("series", key)` gives for an
  event's key ([Selections](interaction.md#selections)). The keys of its
  items name both parts before the item's name.
- **Readings.** Tooltips and the keyboard read each pair's own field in
  its series value's rows; with `tooltip: { total: true }`, each stack has
  its own total, named by it ("Total, Revenue"). A brush reads each pair's
  own field, and the rows of hidden pairs only through the pairs shown. A
  missing value is left out of its own field's series; a row left out
  whole (by `where`, or with no position) counts once in a chart's
  [omissions](data.md#what-charts-leave-out).

## Lines

```ts
line(metrics, { x: "time", y: ["p50", "p99"] }); // a line per field
line(requests, { x: "time", y: "latency", series: "service" }); // a line per service
line(requests, { x: "time", y: "latency", color: "service" }); // the same
line(metrics, { x: "time", y: "p50", curve: "monotone", markers: true });
line(casts, { x: "temperature", y: "depth", orient: "y" }); // along y: a depth profile
```

```python
hg.line(df, x="time", y="latency", series="service")
hg.Chart(df).line(x="time", y="p50", curve="monotone", markers=True)
hg.line(casts, x="temperature", y="depth", orient="y")
```

| Option | Values |
| --- | --- |
| `curve` | `"linear"` (default), `"step"`, `"step-before"`, `"step-after"`, `"monotone"`: smooth through every point, never past a point's value between two points; points under 2 pixels apart are joined straight. |
| `markers` | `true` or a symbol name: a point at each observation the line keeps after level of detail. Styled by `style.marker` (`symbol`, `radius` 3 by default, `fill`, `stroke`, `strokeWidth`, `opacity`). |
| `orient` | `"x"` or `"y"`: the axis of positions. A category `y` with values on `x` lays a line along y. |
| `labels` | Series labels at `"first"`, `"last"`, `"visible-start"`, `"visible-end"`, `"view-start"`, or `"view-end"` ([below](#labels-that-follow-series)). |

- **Category positions.** On a category axis each row sits at its band's
  center and a series runs through the bands in order, whatever the row
  order, so a line follows a bar chart's months. With `dodge: true` and a
  `series` (or several `y` fields), each series runs through its share of
  the bands, on grouped bars split alike ([Marks sharing a band](#marks-sharing-a-band)).
- **Lines along y** are traced and reduced along y, use the left axis only,
  and default to `"nearest-y"` tooltips. Zooming y does not rescale x.
- **Isolated rows.** A finite row with no finite neighbor is a dot as wide
  as the stroke, on every curve and renderer.
- **Gaps.** A missing value breaks the line.

## Areas and stacks

```ts
area(usage, { x: "time", y: "user" }); // filled to zero
area(usage, { x: "time", y: ["user", "system"], stack: true });
area(responses, { x: "minute", y: "count", series: "status", stack: true }); // long format
area(metrics, { x: "time", y1: "p50", y2: "p99" }); // a band between two fields
area(casts, { y: "depth", x1: "low", x2: "high" }); // a band along y
area(usage, { x: "time", y: ["user", "system"], stack: { offset: "wiggle", order: "inside-out" } });
area(pumps, {
  x: "time",
  y: "flow",
  series: "pump",
  continuity: { maxGap: { milliseconds: 300_000 } },
  stack: { gaps: "interpolate", support: "intersection" },
}); // stops where any pump has no data
area(observations, { x: "time", y: "value", series: "series", stack: true, where: col("series").isIn("pump-a", "pump-b") });
bar(sales, { x: "region", y: ["q1", "q2"], stack: "fill", labels: { format: { style: "percent" } } });
```

```python
hg.area(df, x="time", y=["user", "system"], stack=True)
hg.area(df, x="time", y1="p25", y2="p75")
hg.area(cpu, x="time", y="load", series="host", stack=hg.Stack(gaps="interpolate"))
hg.area(pumps, x="time", y="flow", series="pump", continuity=hg.Continuity(max_gap=hg.Duration(minutes=5)),
        stack=hg.Stack(gaps="interpolate", support="intersection"))
hg.area(usage, x="time", y=["user", "system"], stack=hg.Stack(offset="wiggle", order="inside-out"))
hg.area(observations, x="time", y="value", series="series", stack=True,
        where=hg.col("series").is_in("pump-a", "pump-b"))
```

A single area is outlined along its top in its own color; stacks and bands
are not, unless `line: true`. `stroke` or `strokeWidth` styles the outline
and turns it on; `line: false` or a width of 0 turns it off.

`markers` draws a point at each observation on an area's value edge, as on
lines: a single area's top, a stack's layer at its top (below zero, at its
bottom), a band's `y2` edge (`x2` along y). An area of one observation draws its marker
too. `style.marker` styles them as lines' (`hg.MarkerStyle` in Python), each
marker takes the look of its row where an area's color changes along it, and
fitted domains keep room for them. Markers stand at every observation
drawn, but rows a time axis' breaks hide: for areas of many thousands of
points, lines' level of detail keeps fewer.

| `stack` | Areas | Bars | Means |
| --- | --- | --- | --- |
| `false` | ✓ | ✓ | Overlaid (bars: side by side). |
| `true` | ✓ | ✓ | Signed stacking: at each position, positive values up from zero and negative values down from zero. |
| `"fill"` | ✓ | ✓ | Shares of each position's visible total, on a 0–1 axis. Shares read as percents by default ("25%", "33.3%"); an explicit `tooltipFormat` overrides this. Set the axis' `format: { style: "percent" }` for percent ticks too. |
| `"center"` | ✓ | | Symmetric about zero (silhouette). |
| `"wiggle"` | ✓ | | The Byron–Wattenberg stream baseline, as d3's wiggle offset. |
| `{ offset, order, gaps, support }` | ✓ | | `offset` is `"zero"` or one of the above; `order: "inside-out"` balances layers by their peaks (fill, center, wiggle); `gaps` and `support` below. |
| `{ offset, groupBy }` | ✓ | ✓ | For several value fields split by a series field, a stack per value field (`"field"`) or per series value (`"series"`) ([above](#value-fields-split-by-a-series-field)). Bars take the offsets `"zero"` and `"fill"`. |

- **Order.** The first layer is nearest zero: fields in the order given,
  series in legend order. `"inside-out"` keeps legend order and colors.
- **Signs.** With `stack: true`, areas stack as bars do, for `series` and
  for several `y` fields alike: at each position, each positive value
  stands on the positive values before it and each negative value hangs
  from the negative values before it, so a stack's top is the sum of its
  positive values and its bottom the sum of its negative ones. A series
  whose sign changes between neighboring positions moves between the two
  stacks, and between those positions its area crosses the others'.
  Monotone stacks are straight there.
- **Nonnegative values.** Fill, center, and wiggle refuse negative values;
  use `stack: true` for signed data. NaN and infinities draw no segment and
  count as zero. An all-zero position has zero thickness.
- **Series fields.** Areas split by `series` stack on every x any shown
  series has. Where a series has no row it counts as zero
  (`gaps: "zero"`, right for counts a query leaves out) or, with
  `gaps: "interpolate"`, the line between its neighbors (right for series
  sampled at different times). Interpolation does not bridge explicit
  missing values. Several rows of a series at one x add up, as in stacked
  bars; tooltips, labels, and the keyboard read their sum. (Areas of
  several fields are drawn through every row, as lines are.)
- **Support.** `support: "union"` (the default) stacks at every x any shown
  series has. `support: "intersection"` draws the stack only where every
  shown series has support: before a series' first row or after its last,
  the whole stack stops, so a total never counts a series that has not
  started. With either, the whole stack breaks where a shown series'
  `continuity` breaks its line (a `maxGap`, a `breakBy`, a `defined`
  condition). Tooltips, labels, and the value axis' domain skip the
  positions a stack leaves out. Stacks of several fields share their rows
  and break as one area does.
- **`where`.** A condition on the series field alone picks the layers
  (`col("series").isIn(...)`): one table can feed lines of all its series
  and a stack of some, which stacks as a table of those series would,
  on any curve. Other conditions test rows (and refuse monotone curves):
  rows left out between a series' kept rows along x break the whole stack
  there, under either `support`, as a `continuity` break does; rows left
  out before its first kept row or after its last shorten the series; a
  series with no row kept is no layer. Offsets
  (fill, center, wiggle) of a stack of fields take only the rows kept, so
  rows left out may hold negative values; while it leaves rows out, such
  a stack is offset anew at each change, as one over a [row view](data.md#row-views)'s
  rows is. A stack keeps a top and a base for every row of its table,
  rows left out included: where memory matters, a table of the stacked
  series' own takes less.
- **Readings.** Tooltips and the keyboard read each series' own rows; fill
  shows the share and the raw value. Automatic bar value labels show
  shares for fill; an area's label value is the share at its labeled edge
  (the cumulative share on a stack). Value parts in label `content` follow
  the same rule; `{ field }` still reads the source field.
  Automatic shares use at most one decimal, adding only enough to distinguish
  zero and the whole, up to three percent decimals. Tiny nonzero shares read
  `<0.001%` (negative ones `>-0.001%`); shares just short of the whole read
  `>99.999%`, and tiny excesses read `100%`. Bounds use the locale's number
  formatting; explicit formats keep their requested precision.
- **Visibility.** Hiding a legend layer restacks the visible ones. Zoom
  changes the view, not the totals or baselines. Facets and subplots stack
  on their own.
- **Log axes.** Stacks stand on the axis' low end. Center and wiggle refuse
  log axes. Bands and stacks on log y are drawn straight.
- **Limits.** Bars take only `true`, `"fill"`, and `{ offset, groupBy }`,
  and no `order`, `gaps`, or `support`, since they stack at their
  positions. `gaps` and `support` need a `series` field, and `groupBy`
  several value fields too.

Histograms take `stack: "fill"` with the same meaning (see
[Statistical charts](statistical-charts.md#histograms)).

## Line breaks and conditional bands

`continuity` decides which neighboring observations a line or area
connects, before it is reduced, so neither level of detail nor the nearest
point search bridges a break. `where` leaves rows out and ends each run
where its condition changes, so a conditional band meets the line it is
drawn against.

```ts
line(sensors, {
  x: "time",
  y: "value",
  continuity: { defined: col("quality").ge(0.8), maxGap: { milliseconds: 3_600_000 }, breakBy: "day" },
});
area(plant, {
  x: "time",
  y1: "efficiency",
  y2: "limit",
  curve: "step-after",
  where: col("efficiency").lt(col("limit")),
});
```

```python
hg.line(df, x="time", y="value", continuity=hg.Continuity(
    defined=hg.col("quality") >= 0.8, max_gap=hg.Duration(hours=1), break_by="day"))
hg.Chart(df).area(x="time", y1="efficiency", y2="limit", curve="step-after",
                  where=hg.col("efficiency") < hg.col("limit"))
```

| TypeScript | Python | Means |
| --- | --- | --- |
| `continuity.defined` | `hg.Continuity(defined=)` | Rows where the expression fails are gaps. |
| `continuity.maxGap` | `max_gap=` | Neighbors farther apart are not connected: a number in the positions' units, or `{ milliseconds }` (Python: `hg.Duration`, `timedelta`). |
| `continuity.breakBy` | `break_by=` | A calendar unit (`"minute"` to `"year"`, `"quarter"` among them, in the chart's time zone; weeks start on the chart's [`weekStart`](axes-and-legends.md#weeks-and-quarters)) or a field (`{ field }`; Python `hg.col(name)`) whose change breaks the line. |
| `where` | `where=` | Rows where it fails are gaps; runs end where it changes, interpolated on linear curves and exact on steps. |

A run of one observation draws a dot. Tooltips, the keyboard, and the text
alternative skip left-out rows. The values' domain leaves them out; the
positions' domain spans every row, so a streaming axis does not jump.
Monotone curves refuse `where`.

## Bars

```ts
bar(sales, { x: "region", y: ["q1", "q2"] }); // grouped
bar(sales, { x: "month", y: "units", series: "region", dodge: false }); // overlapping
bar(sales, { x: "q1", y: "region" }); // a category y gives horizontal bars
bar(brands, { x: "value", y: "rank", orient: "y" }); // bars along y on a number y: ranks
bar(requests, { x: "time", y: "latency" }); // bars centered on time values
bar(sales, { x: "month", y: "units", color: "region" }); // one bar a month, in its region's color
bar(sales, {
  x: "month",
  y: "units",
  stroke: "#1b3a6b",
  labels: { format: { number: ",.0f" }, minLength: 24, place: { outside: false, offset: 6 } },
});
```

```python
hg.bar(sales, x="region", y=["q1", "q2"])
hg.bar(sales, x="q1", y="region")
hg.bar(brands, x="value", y="rank", orient="y")
hg.bar(sales, x="region", y="q1", labels=hg.BarLabels(format={"style": "percent"}, min_length=24))
hg.bar(sales, x="month", y="units", labels=hg.BarLabels(place=hg.LabelPlace(outside=False, offset=6)))
```

- **Grouping.** `series` stands bars side by side unless `dodge: false` or
  `stack`. When `series` is the band field itself, each bar takes the whole
  band and categories keep their colors and legend entries. Bars of several
  marks on one category axis stand side by side, as the series of one mark
  do ([below](#marks-sharing-a-band)).
- **Orientation.** A category `y` makes horizontal bars, which default to
  `"nearest-y"` tooltips. Categories on a y axis run top to bottom; numbers
  that name bands (years, ids) are [made categories in the
  table](data.md#numbers-as-categories).
  `orient: "y"` stands bars on any y (a number or time field, such as
  ranks, which a domain such as `[9.5, -0.5]` runs top to bottom), and
  `orient: "x"` on any x; the other axis' fields are the lengths, in
  numbers.
- **Number and time positions.** Positions whose groups stand apart
  share one width: 80% of the smallest gap beside any of them, at most
  64 px and at least 2 CSS px. Side-by-side bars divide that width
  equally, each centered in its slot with a 10% gap; a single bar or stack
  fills it.
- **Crowded positions.** Where a group would reach past the midpoint to a
  neighbor, or a bar in it would be thinner than a CSS pixel, the run of
  crowded positions is drawn in columns a few pixels wide, as dense lines
  draw each pixel column's extremes. In a column, each side-by-side bar has
  a lane at least a CSS pixel and a device pixel wide (whole device pixels
  at whole pixel ratios), which shows, on each side of zero, the column's bars from zero to the nearest end, then, lighter, on
  to the farthest. Bars never cover their neighbors, and a crowded run
  leaves the others their width: a reading a second after another among
  daily ones shares a column, and the daily bars stay as wide as the days
  allow. A chart draws a few rectangles per pixel column however many
  rows it has, every row is still counted (columns leave nothing out),
  and zooming in to ordinary spacing draws the bars apart again. Lanes
  are square and unoutlined, with no value labels; bars drawn only by
  their outlines fill their lanes in the outline's paint, and value
  animation moves a column's lanes only where both scenes draw the same
  columns.
- **Stacks and widths of their own.** Stacked bars are not drawn in
  columns: they keep each position's 2 px, and positions closer than that
  may overlap; a stack sharing positions with other marks keeps its lanes
  in a crowded run, where its positions may overlap one another. `width: { px: 8 }` makes every bar that many pixels thick,
  in either orientation, whatever the gaps, overlapping where they are
  closer. For bars a width in data units wide (a day, say), draw a
  [region](#annotations) over the table from each row's start to its end.
- **Outlines.** `stroke`, `strokeWidth`, `strokeOpacity`, and `dash` outline
  each bar; `strokeSides: ["top"]` outlines only the named sides as they
  stand on screen (such bars keep square ends). `outline: true` outlines
  each bar in its own color unless `stroke` gives one; with
  `fillOpacity: 0`, bars are outlines only.
- **Picking.** The pointer reads the bar it is in (a stack's segment), and
  off the bars, the bar whose end is nearest. On a column's lane, it reads,
  of the lane's rows whose bars reach the pointer, a highlighted one first,
  as it paints on top, then the one whose position is nearest the pointer;
  tooltips, clicks, keyboard reading, and selections name single rows
  wherever bars are drawn. An anchor on an item whose row stands in a
  column finds it only where the row's end is the lane's nearest or
  farthest.

| `labels` (Python `hg.BarLabels`) | Means |
| --- | --- |
| `true` | Each bar's value at its end (inside each segment of a stack). |
| `field` | Another field's value instead. |
| `content` | Text and parts (`{ value: true }`, `{ field }`, `{ series: true }`), each with a `format` and a [`style`](#parts-with-a-look-of-their-own). |
| `format` | Intl options, or `{ number: ",.0f" }` / `{ time }` patterns. |
| `style` | A text style. Inside bars, white or black by contrast (white wherever it reaches 3:1) unless `style.color` is set. `align` lines up the lines of a label of several lines (`"\n"` in `content`) at their start, center, or end; the block stays where `place` puts it. |
| `minLength` | Bars shorter than this many pixels get no label. |
| `place` | `{ outside: false, attachment }` puts labels inside at `"start"`, `"center"`, or `"end"` (default). By default they go past the bar's end, just inside where that would leave the plot. `offset` is the pixels between a label and the bar's edge it stands at, 4 by default: past the end, from the end outward; inside, from the end or the root inward (ECharts' `label.distance`). Centered labels, stacked bars' by default, take none; attach them at `"start"` or `"end"` to give one. |
| `overlap` | `"show"` (default) or `"hide"`: a label that would cover one placed before it is left out. Labels stay at their bars; none moves. |
| `overlapGroup`, `priority` | Which labels they keep apart from, and which stay where some must give way: the panel's labels naming no group by default, text's and rules' too (Python `overlap_group`); see [labels that would overlap](#labels-that-would-overlap). |

Labels that do not fit are left out: inside, a label fits where its text
and its offset do; past the ends, the axis keeps room for both. Neighbors'
labels keep 4 px apart whatever their offset. With `animation: { values:
true }`, labels writing the value, alone or as a `{ value: true }` part,
count through the values between ([counting
labels](interaction.md#counting-labels)).

### Several rows for one bar

A bar is drawn per row. Where several rows of a series stand at one place,
their bars are drawn over each other and only the longest shows whole, so
the chart says so: once in the console (or to `onError` and `"error"`
listeners, as a `ChartError` of code `"overlapping-rows"` that is not
`fatal`), naming the mark, how many rows, and one of the places, and in its
[description](accessibility.md#what-every-chart-has) and
[report](data.md#what-charts-leave-out), as `overlapping`. Say what one bar
should show of them:

```ts
const origins = groupRows(rowView(cars), { by: ["origin"], ops: { mpg: mean("mpg") } });
bar(origins.table, { x: "origin", y: "mpg" }); // their mean
bar(sales, { x: "month", y: "units", stack: true }); // a segment per row; tooltips read their sum
bar(sales, { x: "month", y: "units", series: "region" }); // side by side by a field
```

```python
hg.Chart(hg.derive(cars).aggregate(by="origin", mpg=("mpg", "mean"))).bar(x="origin", y="mpg")
hg.bar(sales, x="month", y="units", stack=True)
hg.bar(sales, x="month", y="units", series="region")
```

Rows count at exactly one position, on one side of zero, after filters and
what the legend hides. Stacks do not count, nor do series laid over each
other with `dodge: false` (several rows of one of them do), nor bars that
only share a pixel.

### Marks sharing a band

On a category axis, each mark that takes a slot stands in a share of every
band beside the others: bars, box plots, boxen plots, and violins by
default, and points, lines, areas, error bars, and segments with `dodge`. A mark's
series split its share by their values; a stack, a split violin, or a mark
of one series fills it.

```ts
// Revenue on the left axis, orders on the right: two bars a month, side by side.
bar(sales, { x: "month", y: "revenue" });
bar(sales, { x: "month", y: "orders", axis: "right" });
// Target and actual in one slot, the forecast beside them.
bar(plan, { x: "month", y: "target", dodge: { group: "sales" }, fillOpacity: 0.4 });
bar(plan, { x: "month", y: "actual", dodge: { group: "sales" }, width: { px: 8 } });
bar(plan, { x: "month", y: "forecast" });
// A total behind the grouped bars, over the whole band.
bar(sales, { x: "month", y: "total", dodge: false, fillOpacity: 0.2 });
// Along a time axis, where both ask: two bars a month, side by side.
bar(monthly, { x: "date", y: "revenue", dodge: true });
bar(monthly, { x: "date", y: "orders", axis: "right", dodge: true });
```

```python
chart = hg.Chart(sales).bar("month", "revenue").bar("month", "orders", axis="right")
chart.bar("month", "target", data=plan, dodge={"group": "sales"})
dated = hg.Chart(monthly).bar("date", "revenue", dodge=True)
dated.bar("date", "orders", axis="right", dodge=True)
```

- **Shares.** Each mark takes a share of the band, in mark order; marks
  naming one group (`dodge: { group }`) take one share together, their
  series aligned by value, so target and actual of a region stand in one
  slot. Two marks with the same `series` field still take a share each. A
  mark of several value fields splits its share by field, in field order,
  so a line of `["actual", "target"]` stands on a bar of those fields.
- **Companions.** Points, lines, areas, error bars, and segments with
  `dodge: true` stand on the one mark splitting rows by their series field, slot for
  slot, even with only some of its values. With no such mark (a
  pointplot's points, intervals, and lines), they share one share; with
  several, each takes its own, and naming a group says which.
- **`dodge: false`** overlays the whole band and takes no share; its series
  overlap.
- **Visibility.** A share whose series are all hidden gives its room to the
  others; a series with no row at a category leaves its slot empty there.
- **Panels.** Each subplot shares its own bands, and facet panels share the
  chart's, so a series keeps its slot in every panel. Marks sharing a band
  are those on one category axis (or position scale of the chart's own),
  whichever value axis they measure against.
- **Number and time positions.** Bar marks on a number or time axis
  share its positions where they ask, with `dodge: true` or a group, and
  are placed alike: by the axis or a scale of the chart's own, unmoved, at
  their automatic width (`width`, frame pixels, or an offset with `dodge`
  is an error). At every position any of them has, their shares split the
  width one mark's bars would have, as one mark of several fields splits
  it, and a mark with no row there leaves its slot empty. Crowded runs
  stand in columns whose lanes they split the same way. Without `dodge`,
  a mark's bars keep their own groups, over other marks'; histograms' bins
  keep theirs.

## Waterfalls

A waterfall carries a running total across positions: each row is a step
from the total before it, drawn as a body from where the total was to
where it goes.

```ts
waterfall(accounts, { x: "stage", y: "amount", measure: "role" });
waterfall(accounts, { x: "stage", y: "amount", measure: "role", labels: { value: "both" } });
waterfall(accounts, { x: "amount", y: "stage", measure: "role" }); // a category y lays it along y
waterfall(cash, { x: "month", y: "change", connectors: false }); // every step relative, on a time x
```

```python
hg.waterfall(accounts, x="stage", y="amount", measure="role")
hg.waterfall(accounts, x="stage", y="amount", measure="role", labels={"value": "both"})
hg.Chart(accounts).waterfall("amount", "stage", measure="role")
```

| `measure` value | Body | Total after it |
| --- | --- | --- |
| `"relative"` (or no `measure`) | From the total before it to that plus its amount | The total plus its amount |
| `"absolute"` | From zero to its amount | Its amount |
| `"total"` | From zero to the total so far; its amount is ignored | Unchanged |

- **The running total.** It starts at zero and walks the positions in
  order: a category axis' bands as the axis orders them, numbers and times
  ascending. A `"total"` in the middle is a subtotal, one at the end the
  closing total; only `"absolute"` resets it. Each position takes one row:
  two rows at one position are refused, naming both, so total them first.
  The total is carried before anything is cut to the view, so zooming onto
  the last steps keeps the balance the earlier ones carried. Each facet
  panel is a waterfall of its own.
- **Colors and the key.** Steps that rise or stay level are drawn in `rise`,
  falling ones in `fall` (the theme's, as candlesticks'), totals and resets
  in `totalColor` (the theme's muted color). The legend shows a key of the
  colors drawn, "Increase or unchanged", "Decrease", and "Total or reset",
  which explains them and hides nothing: hiding a direction would misstate
  the total. `legend: false` leaves it out. A step that changes nothing is
  drawn a pixel thick.
- **Connectors** carry the total from each body's edge to the next body's,
  at the level carried, into and out of subtotals. They break before a
  reset and across a step left out. `connectors: false` drops them.
- **Labels.** `labels: true` writes each step's amount past its end (`+5`,
  `-30`); `{ value: "total" }` writes the total after it, and `"both"`
  writes both (`+5 · 75`). Totals and resets write their total once.
  A label with no room past its step's end (a fall ending near zero)
  goes past its start instead; labels that would run into their
  neighbors' or leave the plot are left out.
- **Orientation.** A category `y` lays the steps along y, their amounts
  along x; `orient: "y"` does so on a number or time y, as bars do.
- **Reading.** The pointer reads the body it is in, else the nearest:
  its step and the total after it (`-30 · total 70`), a total or reset by
  its role (`total 70`, `absolute 100`); the point's value is the total.
  The keyboard reads the steps in order, and the chart's description gives
  the number of steps and where the total opens and closes. A click
  selects the step's row; brushes along the positions select the steps
  there, and along the totals the steps whose total after them is inside.
- **Left out.** A row without a position, a `measure`, or (for relative and
  absolute steps) an amount is left out and counted in
  [what the chart leaves out](data.md#what-charts-leave-out), its total carried
  past it. A `measure` that is none of the three is refused.
- **Refused.** `series`, `stack`, and `dodge` (a waterfall carries one
  total; facet the chart for one per group, or use bars to stack), and log
  axes and time breaks, which cannot place a total that starts at zero and
  crosses it.

## Points

```ts
point(cars, { x: "weight", y: "mpg", series: "origin", radius: 3 });
point(countries, { x: "gdp", y: "life", size: "population", series: "continent" }); // bubbles
point(stations, { x: "lon", y: "lat", color: "temperature", colors: viridis });
point(cars, { x: "weight", y: "mpg", symbol: "origin" }); // a shape per origin
point(tips, { x: "day", y: "tip", series: "sex", dodge: true, jitter: { width: 0.5 } }); // strips
point(tips, { x: "day", y: "tip", swarm: true }); // a beeswarm
```

```python
hg.scatter(cars, x="weight", y="mpg", series="origin", radius=3)
hg.scatter(countries, x="gdp", y="life", size="population", series="continent")
hg.scatter(stations, x="lon", y="lat", color="anomaly", colors="rdbu", color_midpoint=0)
hg.scatter(tips, x="day", y="tip", swarm=True)
```

| Option | Means |
| --- | --- |
| `radius` | Every point's radius in pixels (2.5 by default). |
| `size` | A number field sizing points by area, from zero (or the least value) at `radiusRange[0]` to the largest at `radiusRange[1]` (default `[2, 12]`), with a size key. Takes the place of `radius`. |
| `color` | A number or time field on a continuous scale with a color legend, a category field through the color scale, or a CSS color for every point. |
| `fillOpacity` | A constant, or a field mapped from 0.15 to opaque. |
| `symbol` | A shape (`"circle"`, `"square"`, `"triangle"`, `"diamond"`, `"cross"`, `"star"`, `"wye"`, `"triangle-down"`, `"x"`) or a category field through the `"symbol"` scale (the first eight by default). Every shape has the area of the circle of the same radius. A name that is both a shape and a field is refused; write `{ field }`. |
| `stroke`, `strokeWidth` | Outlines: `stroke` alone is 1 pixel; `strokeWidth` alone uses the chart's background, keeping overlapping points apart. |
| `dodge`, `jitter`, `swarm` | On a category axis: series side by side, on the bars or box plots of their series field ([Marks sharing a band](#marks-sharing-a-band)); spread across the band (or the series' share of it) by `width` (0 to 1) using a hash of each row's identity and `seed`, so points stay put as the chart redraws and streams; or packed without overlap. |
| `sampling: "pixel"` | Draw opaque points sharing a device pixel once (above 4,096 per series). |

- **Category axes.** Points sit at their bands' centers. Rows without a
  category are left out. Along a category y, a point's reported value is
  its band index.
- **Swarms** place points low to high, each at the free place nearest the
  band's center; points that find no room stand at the band's edge, as
  Seaborn's do. Each point tests at most 512 neighbors. The layout depends
  on pixels and is redone on resize and zoom; 10,000 points in one band
  take about 2 ms. `swarm` refuses `jitter` and `sampling: "pixel"`.
- **Rendering.** Points missing an encoded value are not drawn. Series of
  more than 10,000 circles use WebGL ([Large data](large-data.md#points-canvas-and-webgl)).
- **Item keys.** `itemKey: "id"` names each point by a field, so that
  points match across replaced data ([Animation](interaction.md#animation)).
  Every mark whose items are rows takes it ([Item keys](#item-keys)).

## Heatmaps

```ts
heatmap(load, { x: "hour", y: "host", color: "cpu" }); // cells along a time axis
heatmap(load, { x: "hour", y: "host", color: "cpu", xStep: 3_600_000 }); // an hour wide; gaps where missing
heatmap(load, { x: "hour", y: "host", color: "cpu", xBanded: true }); // a column per distinct hour
heatmap(load, { x: "weekday", y: "host", color: "cpu", gap: 2 }); // 2 px between cells
heatmap(spectrum, { x: "time", y: "frequency", color: "power", sampling: { reduce: "max" } });
heatmap(events, { date: "day", color: "count", reduce: "sum" }); // a calendar, a day's rows summed
heatmap(commits, { date: "day", color: "count", calendar: "months" });
heatmap(commits, { date: "day", color: "count", orient: "y", borders: "month" }); // weeks run down
heatmap(cells, { x1: "x0", x2: "x1", y1: "y0", y2: "y1", color: "n" }); // cells between edges
```

```python
hg.heatmap(load, x="hour", y="host", color="cpu", colors="viridis")
hg.heatmap(commits, date="day", color="count", calendar="months")
hg.heatmap(commits, date="day", color="count", orient="y", borders="month")  # weeks run down
hg.heatmap(color=grid, x=xs, y=ys)  # a 2D array: row i, column j at y[i], x[j]
```

| Placement | Cells |
| --- | --- |
| Category fields | One band per category; banded axes do not zoom. |
| Number or time fields | Each distinct value is a cell reaching halfway to its neighbors (the ends as far past as toward their neighbor). Edges come from the data, so zooming never moves them. The axes zoom, pan, and brush. |
| `xStep`, `yStep` | Each cell that wide around its value (milliseconds for times), never past halfway to a closer neighbor, so missing values leave gaps. |
| `xBanded`, `yBanded` | One column or row per distinct value, in ascending order. |
| `x1`/`x2`, `y1`/`y2` | Cells between two edge fields, as `bin(..., { end })` gives them. Rows of one first edge must share a second; cells must not overlap. |
| `date` | A calendar in the chart's time zone: `calendar: "weeks"` (a column per week along a time axis, a row per weekday from the heatmap's `weekStart`, else the chart's, `"mon"` by default; the axis' week ticks follow the chart's) or `"months"` (a row per month, a column per day). |

- **Calendars.** `orient` is the axis a calendar runs along. Weeks run
  along `"x"` by default; `orient: "y"` gives a row per week, the first at
  the top, on a time axis that zooms, with weekdays across. Months run down
  `"y"`; `orient: "x"` gives a column per month, with days down. `borders`
  draws lines between neighboring days of different months (`"month"`),
  quarters, or years, for days from the calendar's first to its last. They
  take the color the chart is drawn on and are 2 px wider than the `gap`
  between cells, or 1 between cells smaller than 6 px; `borders: { every: "month", stroke, strokeWidth,
  dash, opacity }` (Python: `hg.CalendarBorders`) sets their look. They are
  left out where a unit is less than about 4 px long.
- **Gaps.** `gap: 2` leaves 2 px between neighboring cells, and half of
  that around the grid. Gaps are drawn where cells are large and few enough
  for them; zooming in brings them back. The pointer reads whole cells, gap
  included.
- **Shared cells.** Rows in one cell combine by `reduce`: `"last"` (default)
  with a value, or `"mean"`, `"sum"`, `"min"`, `"max"`. Clicks and brushes
  select every row of a cell.
- **Large grids.** A grid with more cells than device pixels draws each
  pixel as the mean of its block (`sampling: { reduce: "max" }` or `"min"`
  keeps hot cells). Memory follows the rows and pixels, so there is no cell
  limit. Tooltips still report the single cell under the pointer.
- **SVG and PDF.** Up to 4,096 cells with a value are drawn as one
  rectangle each, in its color; more as an image
  ([export](export.md#exporting-a-chart)).
- **Updates.** Appends, drops, and edits patch the cells and paint only
  the pixels of the cells they touched; on canvas, only those pixels are
  put to the screen, so a column streaming into a rolling window costs
  about that column. Set `colorDomain` when values stream: with an
  automatic domain, a value past either end recolors every cell. Brushing
  a heatmap counts only the rows that entered or left the brush and leaves
  the image as it is. The code that patches loads with a heatmap's first
  change; changes before it arrives draw the heatmap again in full. See
  [Heatmap cells](../architecture/marks.md#heatmap-cells).
- **Colors.** `colors`, `colorDomain`, `colorMidpoint`, and `colorType`
  (`"log"` for values spanning decades) set the color scale
  ([Styling](styling.md#continuous-color)). Heatmaps show a color
  legend or a colorbar instead of series entries.
- **Log axes.** Give the axis `type: "log"`: cells at values reach halfway
  to their neighbors as the axis places them, so cells at 1, 10, and 100
  are as wide as each other, and cells between edges stand between their
  edges. Rows at or below zero make no cell, along either axis, and are
  [reported](data.md#what-charts-leave-out). `xStep` is refused
  on a log x axis, and `yStep` on a log y axis: a width in the field's units
  has no one width there. The other axis' step stays as it is.
- **Time breaks.** Rows inside breaks are not drawn; cells either side meet
  at the seam.
- **Limits.** Calendars take no `x`, `y`, steps,
  bands, or time breaks. Edge cells take no steps, bands, or time breaks.

## Segments

A segment draws each row from one place to another: `x` and `y` are each a
field, the same at both ends, or a pair of fields `[from, to]`, and at
least one is a pair. Its width tapers between the ends, and each end draws
a dot, an arrowhead, or nothing.

```ts
segment(moves, { x: ["before", "after"], y: "country", caps: { to: "arrow" } }); // arrows
segment(gaps, { x: ["women", "men"], y: "job", caps: { from: "dot", to: "dot" } }); // dumbbells
segment(winds, { x: ["lon", "lon2"], y: ["lat", "lat2"], width: 1.5, caps: { to: "arrow" } });
segment(forecasts, {
  x: ["start", "end"],
  y: "id", // a category field: a band per forecast
  color: "category",
  itemKey: "id",
  width: { from: { field: "confidence", scale: "widths" }, to: 1 }, // tapering to 1 px
  caps: { from: "dot", to: { arrow: { length: 10, width: 8 } } },
  encode: { opacity: { field: "age", scale: "fade" } },
  tooltip: { fields: ["confidence", "age"] },
});
```

```python
hg.segment(moves, x=("before", "after"), y="country", caps=hg.Caps(end="arrow"))
hg.Chart(forecasts, scales={"widths": hg.ChannelScale(domain=(0, 1), range=(2, 7))}).segment(
    x=("start", "end"),
    y="id",
    color="category",
    width=hg.SegmentWidth(start=hg.Channel(field="confidence", scale="widths"), end=1),
    caps=hg.Caps(start="dot", end=hg.Arrow(length=10, width=8)),
)
```

Python names the ends `start` and `end` (`from` is a keyword); the spec
writes them `from` and `to`. In `hg.segment`, `width` is the segment's;
size the chart with `hg.Chart(width=...)`.

| Option | Means |
| --- | --- |
| `x`, `y` | A field (number, time, or category) for both ends, or `[from, to]`, a pair of number or time fields. Both ends count toward the axes' domains; a category places rows in its bands (lanes named by numbers: [numbers as categories](data.md#numbers-as-categories)). |
| `series`, `color` | A category field making a series per value (`color` colors them too, and must name the same field as `series` where both are given), or a CSS color for every segment. |
| `width` | Pixels across, or a channel giving each row's: a field through a scale, a value, a condition, or a list of them. `{ from, to }` tapers linearly between the body's ends; one width draws it straight. `{ band: 0.7, max: 28 }` is a share of the band the segment is in, up to `max` pixels, which follows the chart's size (Python: `hg.BandShare(0.7, max=28)`); it needs a category `x` or `y`. By default, a line's width. A row a channel gives no width is not drawn. |
| `minLength` | The least length drawn, in pixels (Python `min_length`): a shorter segment is drawn this long around its middle, so that a moment, a row of no length, shows and can be pointed at ([short segments](#how-segments-draw-and-read)). 0 by default. |
| `caps` | `{ from, to }`, each `"dot"` (radius 3), `"arrow"` (10 px long, 8 px across its base), `{ dot: { radius } }`, or `{ arrow: { length, width } }`; nothing by default. An arrow's `width` may be a share of the band too. A channel gives each row its own cap, and none where it gives no output ([caps by row](#caps-by-row)). A head's tip is at its end, and the body runs to the head's base. |
| `pack`, `dodge` | Rows that overlap in a band, or the series, stand side by side ([segments side by side](#segments-side-by-side)). |
| `encode` | `color` (over the series' color) and `opacity` (0 to 1), read by row through the chart's scales. |
| `tooltip`, `label`, `legend`, `itemKey`, `clip`, `pick`, `inspect` | As other marks take them. |

### Caps by row

An end of `caps` takes a channel as widths do, giving each row its cap: a
condition, a list tried in order, or a category field through a scale
whose outputs are `"dot"` and `"arrow"` (with `{ type: "identity" }`, a
field of those names). A row without an output has no cap there, so a
condition needs no `otherwise` for "none".

```ts
segment(runs, {
  x: ["start", "end"],
  y: "lane",
  width: { band: 0.7, max: 28 },
  // Runs still open end in a head as wide as their bar.
  caps: {
    to: {
      condition: {
        when: col("open").eq(1),
        then: { arrow: { length: 12, width: { band: 0.7, max: 28 } } },
      },
    },
  },
});
```

```python
width = hg.BandShare(0.7, max=28)
hg.segment(
    runs, x=("start", "end"), y="lane", width=width,
    caps=hg.Caps(end=hg.when(hg.col("open") == 1, hg.Arrow(length=12, width=width))),
)
```

Caps change at once in a [value animation](interaction.md#animation), as
conditions do. A field alone gives no cap: name its scale.

### Segments side by side

Rows of one band that overlap cover each other. `pack: true` stands them
side by side: a person's overlapping shifts, or a machine's jobs.

```ts
segment(shifts, { x: ["start", "end"], y: "person", pack: true, width: { band: 0.8, max: 24 } });
segment(plan, { x: ["start", "end"], y: "task", series: "kind", dodge: true, width: { band: 0.8 } });
```

```python
hg.segment(shifts, x=("start", "end"), y="person", pack=True, width=hg.BandShare(0.8, max=24))
```

- **`pack: true`** gives each row, in order of its start, the first line of
  its band that is free there; one starting as another ends follows it in
  its line. Every band of a panel divides into as many lines as its busiest
  band needs, so all segments are equally thick; a band that needs fewer
  stands its own in its middle. All rows count, not those
  in view, so zooming moves none to another line; hidden series give up
  theirs.
- **`dodge`** stands the series side by side, as companions of the bars that
  split the same field ([Marks sharing a band](#marks-sharing-a-band)).
  Rows of one series still cover each other where they overlap; with
  `pack` too, each series packs within its own part.
- A width's share of the band is of the row's line, or its series' part.
  Both need a category `x` or `y`. Where new data moves a row to another
  line, it is there at once in a value animation.

### How segments draw and read

- **Outline.** Each row is one filled outline: the body, its heads, and its
  dots paint once where they overlap, so a translucent segment has no
  darker joins. Segments are drawn series by series, each series' rows in
  order, so a later series' segments paint over an earlier one's.
- **Short segments.** A segment shorter than its arrowhead draws the head
  alone, its base at the other end; two heads longer than the segment each
  take half of it. A segment of no length draws its dots and no arrowhead.
  `minLength: 3` draws every segment at least 3 pixels long, one of no
  length along its pair's axis (x where both are pairs). The pointer,
  outlines, labels, and exports follow what is drawn, while values,
  tooltips, and the axes' domains stay the data's. At the plot's edge it is
  cut as all drawing is, so a moment there shows its inner half; `clip:
  false` shows it whole. `pack` goes by the values, so in one line a moment
  may be drawn over the very end or start beside it.
- **Reading.** Rows are items: the pointer picks the segment under it by
  its shape, and the tooltip writes its ends as ranges ("12 – 40" along one
  axis, "(1, 2) – (3, 4)" along both). The keyboard steps a series'
  segments in row order. The text alternative counts each series'
  segments and the categories they are in ("energy: 2 segments in 2
  categories, x from -12 to 70"). Tooltips take no `total`.
- **Selection and animation.** A click selects the segment under the
  pointer, by its shape. A brush selects the rows whose span from one end
  to the other meets it along each axis it covers, so a rectangle beside a
  diagonal segment, inside both its spans, selects it; a lasso selects the
  rows whose drawn box's middle is inside it. A selection dims the others.
  With `itemKey`, replaced data moves each segment from its old ends and
  widths to its new ones ([Animation](interaction.md#animation)).
- **Output.** SVG, canvas, static SVG, PNG, and PDF draw the same outline.
- **Limits.** `color` is a category field or a color, so segments show
  no colorbar. They are drawn on the CPU, meant for shapes in the
  thousands.

## Encodings

`color` and the flat paint options are short forms. Channels beyond them
go in `encode`: a field through a named scale, a constant, a condition on
each row, or a list of these tried in order.

```ts
bar(sites, {
  x: "site",
  y: "gain",
  encode: {
    color: { field: "site", scale: "sites" },
    opacity: { condition: { when: col("provisional").eq(1), then: 0.45, otherwise: 1 } }, // a 0/1 field
  },
});
line(sales, {
  x: "month",
  y: "units",
  encode: { dash: { condition: { when: col("forecast").eq(1), then: "--", otherwise: "-" } } },
});
```

```python
hg.Chart(sales).line(x="month", y="units", encode=hg.Encodings(
    dash=hg.when(hg.col("forecast") == 1, "--", "-")))  # booleans become 0 and 1
```

| Channel form | Python | Means |
| --- | --- | --- |
| `{ field, scale? }` | `hg.Channel(field=, scale=)` | A category field through a named scale (`"color"`, `"dash"`, `"symbol"` by default), or a number or time field through a [channel scale](#channel-scales). |
| `{ field, scale: { type: "identity" } }` | `scale=hg.IdentityScale()` | Values as they are: colors, dashes, shapes from category fields; widths, sizes, opacities from numbers. Splits no series, makes no legend entries. |
| `{ series: true, scale }` | `hg.Channel(series=True, scale=)` | The series' names through a scale, for series that are not a field's values. |
| `{ value }` | `hg.Channel(value=)` | A constant. |
| `{ condition: { when, then, otherwise } }` | `hg.when(cond, then, otherwise)` | `then` where the expression holds, `otherwise` elsewhere. |
| `{ condition: { when, then } }` | `hg.when(cond, then)` | `then` where it holds, and no output elsewhere. |
| `{ condition: { when: { top: n, field }, then } }` | `hg.when(hg.top(n, field), then)` | A [rank test](#lists-and-rank-tests): `then` for the rows among the `n` largest of a number or time field (`bottom`: smallest). |
| `[channel, ...]` | `[...]` | [Channels tried in order](#lists-and-rank-tests): each item takes the first output. |

| Mark | Channels |
| --- | --- |
| Lines | `color`, `stroke`, `dash`, `strokeWidth`, `opacity` |
| Bars | `color`, `fill`, `stroke`, `strokeWidth`, `opacity` |
| Areas | `color`, `fill`, `stroke`, `opacity` |
| Points | `color`, `fill`, `size` (square pixels), `opacity`, `symbol` |
| Regions over a table | `color`, `fill`, `stroke`, `opacity` |
| Custom marks | `color`, `strokeWidth`, `opacity`, which `draw` reads ([Custom marks](#custom-marks)) |

Every output is checked against the channel that draws it: a scale mapping
shapes read as colors is refused. Heatmaps take no `encode`: their cells
reduce several rows, which channels do not read.

### Lists and rank tests

A list of channels gives each drawn item (a row; in a mark of several y
fields, a row of one series) the first output an entry has for it. A
missing value, a value the entry's scale does not map, and a condition
without `otherwise` that fails give no output, so the next entry is read;
an item no entry colors takes the mark's own paint. `"transparent"`, `0`,
and a dash are outputs. A rank test holds for the rows whose value is among
the `n` largest (`top`) or smallest (`bottom`) of the rows the mark draws,
before facets and the legend's hiding: values tied with the nth are in, and
missing and infinite values never are.

```ts
bar(services, {
  x: "service",
  y: "p99",
  encode: {
    color: [
      { condition: { when: { top: 3, field: "p99" }, then: "#c62828" } }, // the three slowest
      { condition: { when: col("errors").gt(0.05), then: "#ff9800" } },
      { field: "tier", scale: "tiers" },
    ],
  },
});
line(latency, {
  x: "time",
  y: "p99",
  series: "service",
  // Over the SLO in red; elsewhere each series' own color.
  encode: { color: [{ condition: { when: col("p99").gt(250), then: "#c62828" } }, { series: true, scale: "color" }] },
});
```

```python
hg.Chart(services).bar(x="service", y="p99", encode=hg.Encodings(color=[
    hg.when(hg.top(3, "p99"), "#c62828"),
    hg.when(hg.col("errors") > 0.05, "#ff9800"),
    hg.Channel(field="tier", scale="tiers"),
]))
```

- **Order.** An entry after one that always gives an output (a constant,
  the series' names, a condition with `otherwise`) is refused, naming it:
  move it first or drop it.
- **Series.** A list splits no series; series are those `series` or
  several y fields make. A list ending in the series' colors (`{ series:
  true, scale }`, or the series field) colors the series and the items the
  entries before it leave, and the legend's entries and toggles are those
  of that channel alone. Entries reading the scale the series' colors come
  through share its places, a value keeping one color: values take places
  as they are first drawn, so the series drawn first keep the places they
  have alone, and series arriving later follow values drawn before them. A line or area reads its list per observation, as
  [looks along a line](#channel-scales) do.
- **Keys.** Each scale a list reads (a field through a scale of
  categories, or a field display's thresholds) shows its key in the
  legend: entries that explain colors, without toggles. A list of one entry
  is a list too: it splits no series, and rows it gives no output take the
  mark's own paint.
- **Streaming.** A rank test keeps the n rows' identities: appended rows
  are read alone, while dropping one of the n, a view's rows, replaced
  values, or a reset read every row again.
- **Custom marks.** `encoded(channel, row, series?)` gives a row's output;
  with the series, a list ending in the series' colors gives that series'
  color where its other entries give none. Without it, the row reads the
  whole list: the series' names give no output, the series field its
  value's color.

### Channel scales

A scale of the chart's with a `range` maps a number (or time) field onto a
channel: widths, opacities, sizes, or colors.

```ts
createChart(host, {
  scales: {
    widths: { type: "linear", domain: [0, 1], range: [2, 7] },
    fade: { type: "linear", domain: [0, 30], range: [1, 0.35], clamp: true },
    heat: { type: "linear", range: ["#f7fbff", "#08306b"] },
  },
  marks: [
    point(forecasts, {
      x: "start",
      y: "end",
      encode: {
        size: { field: "confidence", scale: "widths" },
        opacity: { field: "age", scale: "fade" },
        color: { field: "error", scale: "heat" },
      },
    }),
  ],
});
```

```python
hg.Chart(forecasts, scales={
    "fade": hg.ChannelScale(domain=(0, 30), range=(1, 0.35), clamp=True),
    "heat": hg.ChannelScale(range=("#f7fbff", "#08306b")),
}).point(x="start", y="end", encode=hg.Encodings(
    opacity=hg.Channel(field="age", scale="fade"),
    color=hg.Channel(field="error", scale="heat")))
```

| Setting | Means |
| --- | --- |
| `type` | `"linear"`, `"log"` (positive values), or `"sqrt"` (values from 0). |
| `range` | The outputs at the domain's ends: two numbers, or two or more colors (hex, `rgb()`, `"transparent"`, or `var()`) spread evenly. |
| `domain` | Optional: by default the extent of every field read through the scale, in every mark, over each mark's rows (hiding series in the legend does not move it). |
| `clamp` | Inputs past the domain take its ends' outputs; otherwise numbers extend the range (opacities stay from 0 to 1, widths and sizes from 0) and colors stay at the ends. |

Missing values, and values a log or square root scale cannot take, have no
output: the mark draws the row in its own paint, and points leave the row
out. Scales with a range are refused as positions and axes (`x`, `y`,
`yRight`) and under the names marks read categories through by default
(`color`, `symbol`, `dash`), and channels reading category fields or
series' names cannot name them.

**Looks along a line.** Bars and points read each row's look. A line or
area stays one series while its look changes: where a channel reads rows, a
piece of line takes the look of the observation it arrives at, so a
forecast flagged on its own rows is dashed from the last observation on.
Tangents and dashes carry across, joins are painted once, and the legend
lists the series once, in its first look. Lines whose positions do not
ascend, and stack layers, refuse looks that change.

**Looks by series.** `style.by` gives series looks by value:

```ts
line(sites, {
  x: "time",
  y: "gain",
  series: "site",
  style: { by: { map: { Average: { stroke: "#222222", strokeWidth: 3, dash: "--" } } } },
});
line(metrics, { x: "time", y: ["mean", "p95"], style: { by: { map: { p95: { dash: ":" } } } } });
```

| `style` (Python `hg.MarkStyle`) | Means |
| --- | --- |
| `by: { field?, map }` (`hg.StyleMap`) | Looks by value (`stroke`, `strokeWidth`, `dash`, `opacity`, `fill`, `fillOpacity`, `strokeOpacity`, and for lines and areas `marker`). Without `field`, series are named by their series value or value field. Bars read each row. |
| `marker` (`hg.MarkerStyle`) | Lines' and areas' markers' `symbol`, `radius`, `fill`, `stroke`, `strokeWidth`, `opacity`. |

Legends with `swatches: "mark"` draw each series' look: dash, width, marker,
fill.

Charts using channels beyond constants and scales of categories, looks by
value, markers, continuity, `where`, labels written by time patterns,
durations, or units with prefixes, labels placed by their baseline, or
coordinates load a feature compiler, once per page, and draw their first
frame when it has loaded (`chart.loading` settles then). Other
charts never load it.

## Placing rows by pixels or fractions

Marks of rows (lines, areas, bars, points, error bars) take coordinates for
each row's place as well as field names:

```ts
point(events, { x: "time", y: { fraction: { field: "lane" } } }); // lanes by share of the plot
line(latency, { x: { field: "time", offset: 4 }, y: "p99" }); // moved 4 pixels right
line(depths, { x: "time", y: { field: "depth", scale: "depth" } }); // a scale of its own
```

| Coordinate | Means |
| --- | --- |
| `{ field, offset }` | Each row moved `offset` pixels along the axis (right, down). |
| `{ fraction: { field }, frame? }` | A share of the plot (or `frame: "chart"`): 0 at the left or bottom, 1 at the right or top. |
| `{ px: { field }, frame? }` | Pixels from the plot's left or top. |
| `{ field, scale }` | A position scale of the chart's own (`scales: { depth: { type: "linear" } }`, with an axis from `guides`). |

Rows in a frame or on a scale of their own count toward no axis' domain.
Offsets move what is drawn, not what scales fit. A scale of the chart's own
(`"linear"`, `"log"`, `"time"`) fits what marks place on it, does not zoom,
and draws no grid lines.

## Annotations

Rules, regions, and text mark thresholds, spans, and notes. Each takes
places along the axes: a value (a number, or a `Date` on a time axis), a
field (one item per row of the table given), or a coordinate. To hold an
element of your own there (a button, a popover), anchor it
([Anchors](interaction.md#anchors)).

```ts
rule({ y: 250, label: { text: "Threshold", place: { attachment: "start", outside: true } } });
rule({ y: 300, span: [{ fraction: 0.5 }, { fraction: 1 }], strokeOpacity: 0.5 });
rule(deploys, { x: "time", label: { field: "version" } }); // a vertical rule per deploy
region({ x1: start, x2: end, label: { text: "Maintenance", place: { side: "bottom" } } });
region({ y1: 200, y2: 300 }); // a y range; with x1 and x2 too, a rectangle
rule({ y: { thresholds: "p99" } }); // a rule at each step of the thresholds `fields` give p99
region({ y: { thresholds: "p99" }, fillOpacity: 0.12 }); // a band from each step to the next
text({ at: { x: { fraction: 0.03 }, y: { data: 1.7 } }, label: "Note" });
text(peaks, {
  x: "time",
  y: { field: "value", offset: -10 },
  label: { field: "value", format: { number: ".1f" }, overlap: "move" },
});
```

```python
(
    hg.Chart(df, fields={"ms": hg.FieldDisplay(thresholds=hg.Thresholds(steps=[(250, "#c62828")]))})
    .line(x="time", y="ms")
    .rule(y=250, label=hg.Label(text="Threshold", place=hg.LabelPlace(attachment="start", outside=True)))
    .region(x1=start, x2=end, label=hg.Label(text="Incident", place={"side": "bottom"}))
    .rule(y=hg.AtThresholds("ms"), dash="--")
    .text(at=hg.Position(x=hg.Fraction(0.03), y=1.7), label="Peak")
    .text(data=peaks, x="time", y=hg.DataPosition(field="ms", offset=-8), label=hg.Label(field="name"))
)
```

| Place | Python | Means |
| --- | --- | --- |
| A value or field | the same | On the axis' scale; one item per row for a field. A category field puts each row in its band. |
| `{ data, scale?, offset? }` | `hg.DataPosition(value or field=, offset=)` | A value on the axis' scale; a string is a category. |
| `{ field, offset? }` | `hg.DataPosition(field=, offset=)` | Each row's value. |
| `{ fraction, frame?, offset? }` | `hg.Fraction(f, frame=, offset=)` | A share of the plot or chart. |
| `{ px, frame?, offset? }` | `hg.Pixels(px, frame=, offset=)` | Pixels from the left or top. |
| `{ item: { mark, item }, at?, offset? }` | `hg.ItemCoordinate(mark, item, at=, offset=)` | The start, center, or end of a layout mark's item's box, beside it ([marks beside layout marks](hierarchy-and-flow.md#marks-beside-layout-marks)). |
| `{ thresholds, table? }` | `hg.AtThresholds(field, table=)` | Rules' `x` or `y`, and regions' `x` or `y` in place of a pair: each step of the thresholds the chart's `fields` give the field, an item per step ([threshold places](fields.md#colors)). |

A rule takes a place on one axis and a `span` along the other (the plot by
default); a region one or two pairs of places; text `at: { x, y }`, `x`
and `y`, or `from` a point of a layout mark's item (`{ mark, item, at:
"top-left", offset }`, Python `hg.ItemAnchor`). On a category axis a number is a band index (0 is the first band's
center), and a category (`{ data: "pear" }`, or a category field's rows) is
its band's center. Annotations add no bands: a category no other mark
draws has no place.

| `label` (Python `hg.Label`) | Means |
| --- | --- |
| `"text"`, `text`, `field`, `content` | Constant text, each row's value, or parts (`{ value: true }`, `{ field }`, `{ series: true }`, each with a `format` and a [`style`](#parts-with-a-look-of-their-own)). |
| `format` | Intl options, or `{ number }` / `{ time }` patterns. |
| `style` | `fontSize`, `fontWeight`, `color`, `halo`, `background` (`fill`, `stroke`, `radius`), `padding`, `align`, `verticalAlign`: `"top"`, `"middle"`, `"bottom"`, or `"baseline"`, the first line's baseline at the label's place ([placing text by its baseline](styling.md#placing-text-by-its-baseline)). |
| `place.attachment` | Where along a rule or region side: `"start"`, `"center"`, `"end"` (default). |
| `place.side` | The region edge the label follows (top by default). |
| `place.outside` | A rule's label beside the axis, in room the chart keeps unless `reserve: false`. |
| `place.offset` | Pixels away from its place; outside the plot, pixels past what stands beside the plot on that side, such as its y axis and title, after a 6 px gap; a negative offset moves them back toward it (see [labels that follow series](#labels-that-follow-series)). |
| `place.room` | Outside the plot, the pixels a horizontal rule's labels take beside it in place of what they measure (`room: 64`, kept from the first frame), or `{ min, max }` bounds on what they measure (Python `(least, most)`), as [series labels'](#labels-that-follow-series) rooms: box padding and halo inside it, `offset` on top; wider labels are shortened with an ellipsis. Refused on vertical rules' labels (above or below the plot) and regions' (in them), where no track is kept, with `reserve: false`, and inside the plot. |
| `overlap`, `overlapGroup`, `leader`, `priority` | How it keeps apart from other labels (Python `overlap_group`); see [labels that would overlap](#labels-that-would-overlap). |

- **Domains.** Annotations count toward the axes' domains only with
  `contributeDomain: true`, so thresholds do not stretch the data's axes.
  An annotation alone in a chart gives the axes its values.
- **Outside the plot.** Without `clip`, rules and text are drawn whole and
  left out while a place in data (a value, field, or category, before its
  offset) is out of the plot's view, so panning hides them; at pixels or a
  share of a frame (`{ px: 10, frame: "chart" }` above the plot) they are
  drawn wherever they are. With `clip`, nothing is left out before it
  cuts: `false` draws everything, `"chart"` and `"plot"` cut to the chart
  or plot. Regions are cut to the plot unless `clip` is `"chart"` or
  `false`.
- **Staying inside.** Labels stay inside the chart in every output:
  - **Rule and region labels** in the plot stay inside it: a label at the
    edge flips to the rule's other side or moves in. Outside the plot,
    they stay inside the chart.
  - **Text labels** stay inside the chart. A label whose painted block
    (its box, halo, and outline) would reach past the chart's edge goes to
    the other side of its point along that axis (14 px above becomes
    14 px below; a start-aligned label at the right edge goes to its
    point's left), and where that reaches past too, moves in as little as
    stays inside; a label larger than the chart starts at its left or top
    edge. Labels in the margins are inside the chart and stay where they
    are put, so an annotation at the plot's top needs no padding. Labels
    that hide or move start from the place they are kept at; those that
    move stay in the plot (in the chart for a point outside the plot).
    Through a [value transition](interaction.md#animation) they stay
    inside on every frame, a counting label by its numbers' shapes (a
    pixel or so off the painted numbers).
  - **Exactly where told:** text with `clip` (`"plot"`, `"chart"`, or
    `false`), and a label of a point outside the chart.
- **Counting.** Through a value transition, a text label counts the
  numbers it writes: a label of a number field, and each part of one in a
  label of parts, each in its format; its other parts show the new text
  at once ([counting labels](interaction.md#counting-labels)).
- **Overlap.** Labels that would cover another are drawn anyway by
  default; see [labels that would overlap](#labels-that-would-overlap).
  Text is meant for a few hundred labels.
- **At thresholds.** A rule at `{ thresholds: "p99" }` stands at each step
  of the field's thresholds, and a region there shades a band from each
  step to the next (the last to the plot's end, and from the plot's start
  to the first step where the thresholds give a base color), each in its
  step's color unless `stroke` or `fill` is given. They stand for steps,
  not rows: their places along the other axis and labels read no fields,
  and `{ value: true }` writes the step's value through the field's display.
  Events name each by its step (`item: '["slo","500"]'`), and they are not
  dragged. See [field displays](fields.md#colors).
- **Legend.** `legend: true` lists an annotation by its label (a rule as a
  line, a region as a box) and its entry hides it.
- **Dragging.** A rule at a number or a time with `drag: true` can be
  dragged along its axis, the application keeping or refusing where it is
  dropped ([Dragging rules](interaction.md#dragging-rules)).
- **Fills.** A region's fill is drawn at `fillOpacity` 0.15 unless it
  gives one, multiplied by the color's own alpha: a fill of
  `"rgba(214, 39, 40, 0.12)"` shades at 0.018. To shade at a color's
  alpha, give `fillOpacity: 1` (Python `fill_opacity=1`).
- **Outlines.** Regions take `stroke`, `strokeWidth`, and `strokeSides`.
- **Paint per row.** Regions over a table take `encode`: `color`, `fill`,
  `stroke`, and `opacity` from each row's fields through the chart's
  scales, as a Marimekko's cells (one region mark, one row a cell). They
  are drawn and picked in row order; `opacity` scales the fill's and the
  outline's. Regions have no series, so their channels read fields,
  values, conditions, or lists of them, not series' names. With `legend: true` and a
  label field, each entry is in the paint of the first row holding its
  label. A constant region takes no `encode`.

  ```ts
  region(cells, {
    x1: "start", x2: "end", y1: "bottom", y2: "top",
    encode: { fill: { field: "segment", scale: "segments" }, opacity: { field: "share", scale: { type: "identity" } } },
  });
  ```
- **Paint order.** Annotations paint in mark order: list a region first to
  shade under the data.
- **Facets.** Annotations over a table draw each row in its own panel.
- **Measurement.** Placement measures text with the browser's fonts on
  screen and with estimates in static SVG and PDF, so the two can place
  labels differently (supply [fonts](export.md#fonts) to make them agree).
  Where text is painted, which leaders are judged by, comes from the
  browser's font metrics on screen, Helvetica's in PDF, and Arial's in
  static SVG, with supplied fonts, and with a measurer of one's own.

### Labels that follow series

Lines and areas label each series with `labels`, in the series' color, at
an observation: its `"first"` or `"last"` drawn, or its first or last
drawn in view (`"visible-start"`, `"visible-end"`); or where its line, as
drawn, meets the view's edge (`"view-start"`, `"view-end"`). Labels stay inside the
plot (shortened with an ellipsis when too wide), or go beside the axis
with `place: { outside: true }`. A band names the edge they follow
(`edge: "y2"`). Text follows another mark's series with `from`:

```ts
line(services, {
  id: "latency",
  x: "time",
  y: "ms",
  color: "service",
  labels: { at: "last", content: [{ series: true }, " ", { value: true }] },
});
text({ from: { mark: "latency", at: "visible-end" }, label: "now" });
```

```python
hg.Chart(df, legend=False).line(
    x="time", y="ms", color="service", id="latency",
    labels=hg.SeriesLabels(at="last", content=[hg.LabelPart(series=True), " ", hg.LabelPart(value=True)]),
).text(label="now", from_=hg.MarkAnchor(mark="latency", at="visible-end"))
```

- **In view.** `"visible-end"` is the last observation, in the series'
  order, whose position is in the view along its axis, of the source rows
  before level of detail. As the view zooms, pans, or follows streaming
  data, a label moves to another observation when one enters or leaves the
  view, and with its observation in between; a series with no observation
  in view has none, even where its line crosses the view.
- **At the view's edge.** `"view-end"` is where the line, as drawn (curves,
  steps, and gaps as they draw), crosses the view's end along its axis, so
  labels there keep the order the lines cross in, and a line crossing the
  view between two observations is labelled too. Where the line ends
  inside the view, it is its last drawn point; where a gap is at the edge,
  the last drawn point before it; a line that turns back (not in x order),
  the crossing nearest its end. A step whose rise stands on the edge is
  labelled with the value after it. `"view-start"` is the same at the
  view's start, aligned as `"visible-start"` is.
- **In the plot.** A label whose point is outside the plot is not drawn:
  its observation's, past the view across the series' axis as on a
  zoomed y axis, or at the view's edge, the crossing's.
- **Outside the plot.** Labels with `place: { outside: true }` stand
  `place.offset` pixels, after a 6 px gap, past what stands beside the
  plot on their side as drawn: the plot's edge, the y axis' labels there
  (listed axes' too), its title, a grid's row headers, and a legend beside
  a subplot at the layout's side (between subplots, the legend stands
  past the names). So the names keep their place at every zoom. A negative
  offset moves them back toward the plot by that many pixels: `offset: -4`
  stands them 2 px past what stands beside it, and below −6 they reach over
  it. The chart keeps room for them (unless `reserve: false`); the x
  axis' first or last tick label may stand under that room rather than
  narrow the plot (see [labels at the chart's
  edge](axes-and-legends.md#labels-at-the-charts-edge)). Rules' labels
  outside the plot stand in the same column.
- **A room of their own.** `place.room` gives the labels' width in their
  track beside the plot, in place of what they measure: their box's
  padding and their halo inside it, `place.offset` on top, as a legend's
  room (Python `hg.LabelPlace(outside=True, offset=8, room=64)`). A fixed
  room is kept from the first frame, whatever is drawn: with no data,
  every series hidden, no point in view, or no label left, so the plot
  holds still as names stream in, change, or leave. `{ min, max }` bounds
  what they measure instead (Python `room=(60, None)`, `None` for no
  bound), which grows as they do within a layout. Labels wider than a
  fixed room or its `max` are shortened with an ellipsis, as a y axis'
  labels are: plain labels line by line, labels of parts from their end,
  each part keeping its look; a label where only the ellipsis would be
  left is left out. Leaders still go to a label's start, and the legend,
  tooltip, and text alternative name the series whole. `{ min }` alone
  never shortens. The side's track is the most any mark's labels keep
  there, so a rule's label wider than the names widens it for both.
  Charts whose sides hold the same rooms line up ([What lines
  up](layout.md#what-lines-up)). Refused with `reserve: false` and inside
  the plot.
- **By their baseline.** `style: { verticalAlign: "baseline" }` puts each
  label's first baseline on its point's height (beside it inside the
  plot, in its track outside), drawn exactly there in every output
  ([placing text by its baseline](styling.md#placing-text-by-its-baseline)).
- **What it writes.** `{ field }` parts read the observation's row, and
  `{ value: true }` the value drawn there (a stack's top). At a crossing,
  `{ value: true }` writes the value where the line crosses, and `{ field }`
  reads the observation drawn nearer it (the earlier of two as near; on a
  step, the one whose level is drawn there, so at a rise on the edge the
  one after it; where the crossing is beside a cut `where` makes, the
  observation next to the cut).

```ts
// The names keep 64 px beside the plot, 8 px out, whatever they measure.
line(metrics, {
  x: "time",
  y: ["auth", "payments", "recommendations-engine"],
  labels: { at: "visible-end", place: { outside: true, offset: 8, room: 64 }, leader: true },
});
```

```python
chart.line(
    x="time", y=["auth", "payments", "recommendations-engine"],
    labels=hg.SeriesLabels(
        at="visible-end", place=hg.LabelPlace(outside=True, offset=8, room=64), leader=True
    ),
)
```

A panel's series labels, and text following series, keep apart as the
next section describes.

### Parts with a look of their own

A part of a label's `content` takes a `style` of its own: `fontSize`,
`fontWeight`, `fontStyle`, `color`, and `opacity` over the label's style.
`"\n"` breaks lines; each line is as tall as its tallest part, and its
parts share one baseline. The block's font, line height, alignment, halo,
and box stay the label's, so a part's style refuses them. Every label kind
that takes `content` takes styled parts: bars', series', and annotations'.

```ts
bar(sales, {
  x: "revenue",
  y: "region",
  labels: {
    content: [
      { field: "region", style: { fontWeight: 700 } },
      "\n",
      { value: true, format: { number: ",.0f" }, style: { opacity: 0.7 } },
    ],
    place: { outside: false },
  },
});
```

```python
hg.Chart(sales).bar(
    x="revenue", y="region",
    labels=hg.BarLabels(
        content=[
            hg.LabelPart(field="region", style=hg.TextStyle(font_weight=700)),
            "\n",
            hg.LabelPart(value=True, format=hg.Format(number=",.0f"), style=hg.TextStyle(opacity=0.7)),
        ],
        place=hg.LabelPlace(outside=False),
    ),
)
```

Each part is drawn as a text of its own over its halo. Where a label
writes several parts, all their halos are drawn before any part's text, so
one part's halo never covers its neighbor. A line aligned to its end is drawn from its end, and a centered
line of one part from its middle, so the part at the edge meets it
whatever widths the renderer gives the text; a part's spaces at its ends
keep their room in every output. A series label inside the plot that is
too wide shortens the part that runs past the plot with an ellipsis and
leaves out the parts after it. Tick labels take no parts.

### Labels that would overlap

Every label kind says what it does where it would cover another label with
the same fields:

| Field | Means |
| --- | --- |
| `overlap` | `"show"`: drawn at its place anyway. `"hide"`: left out. `"move"`: moved to the nearest free place its kind allows, and left out where there is none. |
| `overlapGroup` (Python `overlap_group`) | A name: the labels of every mark in a panel naming it keep apart. Labels naming none keep apart as the panel's group, bars' value labels too. |
| `leader` | `true`, or a stroke style (`stroke`, `strokeWidth`, `dash`, `opacity`): a line from each moved label back to what it labels, in the color of what it labels (a series', a rule's stroke, a text mark's color) unless it gives a `stroke`. Labels that did not move draw none. |
| `priority` | A number: higher-priority labels are placed first and stay where they would meet lower ones. 0 by default. |

```ts
for (const event of events)
  marks.push(
    rule({
      x: event.at,
      dash: "--",
      label: { text: event.name, overlap: "move", overlapGroup: "events", leader: true },
    }),
  );
```

```python
for event in events:
    chart = chart.rule(
        x=event.at,
        dash="--",
        label=hg.Label(text=event.name, overlap="move", overlap_group="events", leader=True),
    )
```

A label that hides or moves keeps off the labels of its group in its
panel, whatever mark draws them; labels that show stay where they are.
Bars' value labels take part like any other: here the line's values,
written as text, keep off the bars' labels. A goal's rule with
`label: { text: "Goal", overlap: "move" }` keeps off them with no group
named, as both are the panel's.

```ts
marks: [
  bar(sales, { x: "month", y: "revenue", labels: { overlapGroup: "values" } }),
  line(sales, { x: "month", y: "orders", axis: "right" }),
  text(sales, {
    x: "month",
    y: "orders",
    axis: "right",
    label: { field: "orders", overlap: "move", overlapGroup: "values" },
  }),
];
```

```python
chart = (
    hg.Chart(sales)
    .bar(x="month", y="revenue", labels=hg.BarLabels(overlap_group="values"))
    .line(x="month", y="orders", axis="right")
    .text(
        x="month",
        y="orders",
        axis="right",
        label=hg.Label(field="orders", overlap="move", overlap_group="values"),
    )
)
```

Each kind takes only the fields it can honour and refuses the others:

| Label kind | `overlap` | `overlapGroup` | `leader` | `priority` | Default |
| --- | --- | --- | --- | --- | --- |
| Series labels (`labels` of lines and areas, text with `from`) | show, hide, move | no: a panel's series labels always meet | yes | yes | `"move"` |
| Text, rule, and region labels (`label`) | show, hide, move | yes | yes (not regions) | yes | `"show"` |
| Bar labels (`labels`) | show, hide | yes | no | yes | `"show"` |
| Tick labels ([axes](axes-and-legends.md)) | show, hide, stagger, wrap | no | no | yes | `"show"`; every n-th on category axes |

- **Series labels** that "move" stay in the order of their points (series
  order for ties) and move as little as their neighbors force them,
  inside the plot, keeping off labels that "show" and labels that "hide"
  of higher priority than any that move. Where the plot is too short for
  all of them, "move" leaves out the lowest priority, then the last
  series, until the rest fit. A label whose text, as painted, is more than
  6 pixels along y from where it would be painted at its point draws a
  leader when asked, in its series' color; a wide label gains none for its
  width, and a boxed label (or one with styled parts) is judged by its
  block. They are placed first in a panel; annotation labels keep off
  them. Labels that "show" (or "hide") stay at their points: outside the
  plot, one within half its height of the plot's top or bottom reaches
  into the x axis' row, where it can cover an end tick label that
  overhangs the plot. "move" keeps them within the plot's height, where an
  x tick label inside the plot (`labels.inside`) at the plot's end stands
  in its bottom or top row: a name there meets it where the tick label
  overhangs the plot by more than the names stand from it (6 px and
  `place.offset` past the y axis' labels, or past a y title on that side,
  which stands by the chart's edge).
- **Text, rule, region, and bar labels** that hide or move are placed by
  priority, then mark order, then row order (bars': series, then row),
  among the labels that show. A rule's label that moves tries the mirror
  place across its rule, then slides along the rule; text tries places
  around its point; a region's label slides along its side. Places near
  the label are tried for every label before farther ones. A bar's label
  stays at its bar, as fitted there: one that hides is left out where it
  would cover a label placed before it, since a value moved away could
  read as its neighbor's.
- **As painted.** Labels keep apart, and "hide" leaves out, by the blocks
  they paint: their lines at their line height, with box padding,
  outlines, and halos, on series, annotation, and bar labels alike. A
  label that writes nothing (empty, or only line breaks) takes no place
  and hides no other.
- **Cost.** Series labels take O(n log n) for n labels at one column, and
  for up to 48 labels whose columns differ, about O(n·m) for m pairs that
  meet (O(n²(n + m)) at worst); labels that "show" add the sorting of
  those each group meets. Text, rule, region, and bar labels take O(n·m)
  for n labels among m placed boxes, kept small by a spatial index. A
  group in which every label shows is not placed: its marks draw their
  labels as they draw themselves, so labelled bars cost nothing more.

## Custom marks

When no mark fits, `custom` draws shapes with the chart's scales on every
frame, in SVG or on a canvas, clipped to the plot, and in static SVG and
PDF. With a table, its `x` and `y` fields count toward the axes' domains
and make series: with one `x` field, the `y` fields, as for `line`;
otherwise (ranges, such as `x: ["start", "end"]`) one series named by the
ranged fields, or one per value of `series`. Series get legend entries and
colors, tooltips, events, keyboard stops, and sentences in the text
alternative (or the mark's `description` in their place), and split by
facet panel. One category field on an axis
places rows in its bands.

```ts
custom(requests, {
  x: "time",
  y: "latency",
  series: "service",
  description: "Request latency per service.",
  pointText: (row, format, s) => `${format.y(s.y[row]!)} ms`, // tooltip text
  zero: "y", // stems stand on zero, so the y axis includes it
  draw({ series, x, y, line, circle }) {
    for (const s of series) {
      for (let k = 0; k < s.length; k++) {
        const row = s.rowAt(k);
        const [px, py] = [x(s.x[row]!), y(s.y[row]!)];
        line(px, y(0), px, py, { stroke: s.color });
        circle(px, py, 4, { fill: s.color });
      }
    }
  },
});
```

| `draw` receives | |
| --- | --- |
| `x`, `y` | Data value to pixel (band index on category axes). |
| `domain`, `bandwidth`, `plot`, `theme` | The scales' domains, band width, plot rectangle, theme. |
| `path`, `rect`, `circle`, `line`, `text` | Shapes, each with an optional style (`fill`, `stroke`, `strokeWidth`, `opacity`, `dash`); they paint the same in SVG and on a canvas. Of many shapes, `rect`, `circle`, and `line` cost little far out of view, where a canvas leaves them out; a `path` costs the same everywhere. |
| `table`, `series` | With a table: its rows to read (a `ReadonlyTable`: `numbers`, `categories`, `value`, `extent`, and the other reading methods), and the series to draw (hidden ones left out), each with `label`, `color`, `x` and `y` columns, `length`, `rows`, and `rowAt(k)`. |
| `item(series, row, draw)` | The shapes `draw` makes are that row's item: picked by their shapes (inside a fill, on a stroke), read by tooltips and the keyboard, dimmed while a selection leaves the row out, and named in events by `itemKey`. |
| `encoded(channel, row, series?)` | The row's output of an `encode` channel (`color`, `strokeWidth`, `opacity`) through the chart's scales; undefined where the row has none. A `color` of the series' names colors series (`series.color`), given as `series`, also as a list's last entry; widths and opacities read fields, values, conditions, or lists of them. |
| `selection(series, row)` | `"selected"`, `"unselected"`, or undefined while no selection is highlighted, for looks of the selected's own. |
| `items(mark)` | Copies of the items a pie, funnel, treemap, sunburst, or tree drew in the panel, as `getItems` gives them; a custom mark beside it without `x` and `y` draws in pixels by them ([marks beside layout marks](hierarchy-and-flow.md#marks-beside-layout-marks)). |

Range glyphs, such as comets, take part as items. Per-row shapes
from one place to another (arrows, dumbbells, tapering comets) are
[segments](#segments), which draw this one with no `draw` and work in a
spec and in Python:

```ts
custom(forecasts, {
  x: ["start", "end"],
  y: "id", // a category field: a band per forecast
  series: "category",
  itemKey: "id",
  tooltip: { fields: ["confidence", "age"] },
  encode: {
    color: { field: "category", scale: "categories" },
    strokeWidth: { field: "confidence", scale: "widths" },
    opacity: { field: "age", scale: "fade" },
  },
  draw({ table, series, x, y, item, path, circle, encoded }) {
    const end = table.numbers("end");
    for (const s of series)
      for (let k = 0; k < s.length; k++) {
        const row = s.rowAt(k);
        const style = { fill: s.color, opacity: encoded("opacity", row) };
        item(s, row, () => {
          path(comet(x(s.x[row]!), y(s.y[row]!), x(end[row]!), encoded("strokeWidth", row)), style);
          circle(x(s.x[row]!), y(s.y[row]!), 3, style);
        });
      }
  },
});
```

- The y axis fits the series' values in view and the points just past its
  edges. `zero: "y"` (or `"x"`) includes zero, as bars do.
- Marks of ranges are read by shape: the tooltip is the item under the
  pointer, its values written "12 – 40" along one axis and "(1, 2) –
  (3, 4)" along both. Marks of one `x` field are read along x, as lines
  are. Such marks that draw no items are picked by their series' points;
  ranges are read and picked by their items only.
- The text alternative counts a series' ranges (or its points along
  category y), the categories they are in, and each value axis' extent
  over all its fields: "energy: 2 ranges in 2 categories, x from -12 to 70".
- `series: false` shows no series: the fields only count toward the
  domains, and such marks need `facet: "repeat"` in facets.
- Custom marks take `tooltip: { fields }` with series.
- **Limits.** JavaScript only (a spec cannot hold a function); meant for
  shapes in the thousands, not millions (2,000 comets of three shapes each
  draw in about 3 ms and are picked in about 30 µs). The built-in marks'
  internals (series resolution, layout) are not a public extension API.

### Typing a draw

`custom(table, { draw })` infers `draw`'s context, a
`DataDrawContext<S>` of the table's schema `S`. A draw written apart, at
module scope or shared by marks, is typed with that schema: `SchemaOf`
of the columns `table()` was given, or the schema a table's type holds.

```ts
import { custom, type DataDrawContext, type SchemaOf, type Table, table } from "herceg";

const columns = { id: ["C-12", "C-13"], start: [12, 30], end: [40, 52] };
const forecasts = table(columns);
type Forecast = SchemaOf<typeof columns>; // or: typeof forecasts extends Table<infer S> ? S : never

function drawComets({ table, series, x, y, path }: DataDrawContext<Forecast>) {
  const end = table.numbers("end"); // field names checked against the schema
  // ...
}
custom(forecasts, { x: ["start", "end"], y: "id", draw: drawComets });
```

A table's schema is invariant: a draw typed with the broad
`DataDrawContext<Schema>` is refused for a specific table, as it could
read fields the table does not have. A mark without a table takes a
`DrawContext`.

### When draw reads your state

`custom` returns a `CustomMark`. Where `draw` reads state of the
application's own (a highlighted id, a mode), call `redraw()` when that
state changes: the charts drawing the mark draw it again on their next
frame, at a new `chart.revision`.

```ts
let highlighted = "C-12";
const comets = custom(forecasts, {
  x: ["start", "end"],
  y: "id",
  itemKey: "id",
  draw({ table, series, x, y, item, path }) {
    const end = table.numbers("end");
    for (const s of series)
      for (let k = 0; k < s.length; k++) {
        const row = s.rowAt(k);
        const wide = table.value("id", row) === highlighted;
        item(s, row, () =>
          path(`M${x(s.x[row]!)} ${y(s.y[row]!)}H${x(end[row]!)}`, {
            stroke: s.color,
            strokeWidth: wide ? 3 : 1,
          }),
        );
      }
  },
});

function highlight(id: string) {
  highlighted = id;
  comets.redraw();
}
```

- **At rest**, the next frame draws the mark again. Input reads what it
  draws then: a click or a key before that frame waits for it.
- **While values move** ([below](#animating-custom-marks)), each frame
  calls `draw` as it is then: values keep moving as declared, and what
  changed in the drawing shows at once, not animated. The change ends on
  what `draw` paints at its end, and input, which settles a change
  playing, picks that. A mark that drew nothing at the change's end
  draws in its frames from then on. **While the view moves**, its next
  frame draws the mark again.
- `chart.update()` with the same marks still ends changes playing;
  `redraw()` does not. A mark is told to the charts drawing it, and a
  chart that stops drawing it, or is destroyed, lets go of it.
- In React, Vue, and Svelte, `<Custom>` calls `redraw()` itself when its
  `draw` or `pointText` changes ([Custom
  marks](frameworks.md#custom-marks)).

### Animating custom marks

With `animation: { values: true }`, a custom mark moves to changed values
by its data, not its shapes: each frame calls `draw` again, the same code,
with `table` holding the frame's values and `series`' `x` and `y`
following them.

```ts
createChart(element, {
  animation: { values: true, duration: 300, easing: "cubic-in-out" },
  marks: [custom(forecasts, { itemKey: "id", x: ["start", "end"], y: "id", draw })],
});
forecasts.replace(0, { end: nextEnds }); // the comets' heads move; the start dots stay
```

- **What moves.** The fields the mark declares: its `x` and `y` fields
  and the fields its `encode` channels read, where both ends are finite
  numbers or times (along a log axis, positive ones, moving evenly in log
  space). A field `draw` reads without declaring it shows its new values
  at once: declare it in `encode` to move it. The key and series fields
  never move.
- **Encodings.** `encoded` gives a frame's widths, opacities, and ramp
  colors from its values, through the chart's scales; conditions, lists,
  categories, and display colors give the new values' outputs at once.
- **Matching.** Items match by `itemKey`, else by row (so not across
  `reset`). Items that come or go, whose key repeats, whose series or a
  category field the mark declares (in `x`, `y`, or `encode`) changed,
  that a panel or view did not draw before, or with a declared value
  missing at either end show their new values at once, as points whose
  category color changes do.
- **What is kept.** The chart keeps the declared fields as last drawn, by
  row of the table (a row view's source), once per table however many
  marks, views, and panels read it: 8 bytes a row and field, while the
  table has at most 2,000 rows; a transition adds its frames' values of
  each mark until it ends. A mark over a larger table, or past the chart's
  budget (2,000 bars, slices, rules, and custom marks' rows together),
  shows its changes at once. A mark without a table draws again on the
  frame's scales, so shapes placed with `x` and `y` follow moving axes.
- **Loading.** What moves custom marks loads only for charts that have
  them, a request after the rest of value transitions; changes before it
  arrives show at once, and `chart.loading` waits for it.
- **Read-only.** `table` is typed `ReadonlyTable`, with or without
  animation; a frame's table is valid during that call only, and its
  arrays are rewritten for the next frame.
- **Input.** As for every mark, a change made while the pointer or the
  keyboard reads the chart shows at once, a pointer move or press
  settles a change playing, and picks and tooltips read the new values.
  Static exports draw them too.
