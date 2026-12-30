# Styling

How charts choose colors, and how to change their look: themes, role
styles, text halos, where text sits in its line, and paint order.

- [Colors](#colors)
- [Colors follow what series stand for](#colors-follow-what-series-stand-for)
- [Scales of categories](#scales-of-categories)
- [Continuous color](#continuous-color)
- [Themes](#themes)
- [Role styles](#role-styles)
- [CSS variables](#css-variables)
- [Text halos](#text-halos)
- [Where text sits in its line](#where-text-sits-in-its-line)
- [Paint order](#paint-order)

## Colors

`color` is a mark's primary paint: a line's stroke, a bar's, area's, or
point's fill. It names a category field, whose values color the marks
through the chart's `"color"` scale, or gives a CSS color. `stroke` and
`fill` set those paints themselves and win over `color`, whose field still
names the series: `color: "service", stroke: "#999"` draws a gray line per
service, and the legend lists each, to hide or show it.

On every mark that draws series, a category `color` field names the series
too: `color: "service"` draws a line per service, as `series: "service"`
does, unless the mark gives `series` (another field, or `false`). This holds for lines, areas, bars, points (on axes, maps,
and in 3D), histograms, box plots, boxen, violins, error bars, and rugs.

- A line or area has one color per series: a color field that changes
  within a series is refused with a `ChartError` naming the series.
- Bars and points with `series: false` take each row's color (bars keep
  their whole band). Map and 3D points color by series alone.
- Marks without `color` choose their colors themselves (radars by series,
  pies by category, networks by their nodes' `color` field, Sankey diagrams
  by node, candlesticks by rise and fall) and refuse it, naming what to
  give instead. A funnel takes `color` as its `category` field again, to
  color each stage ([Funnels](hierarchy-and-flow.md#funnels)).

## Colors follow what series stand for

A series stands for a value, and a value has **one color and one legend
entry** in every mark and panel of the chart, keeping it while data
streams and while series are hidden.

- **Order.** Colors follow the field's dictionary order (a `category()`
  column's, a pandas Categorical's, an Arrow dictionary's; first appearance
  for strings), used values or not: a Categorical of `["A", "B", "C"]`
  holding only `"C"` gives it the palette's third color.
- **Shared across marks.** Lines, areas, bars, and points colored by the
  same table's `"site"` agree, and so do layout marks' items: pie slices,
  treemap, sunburst, and tree items (by top-level branch, or by a level of the
  path with `color`), radar series, map regions and
  points, network node groups, and 3D points and lines.
- **Shared across derived data.** Derived tables, row views, and spec tables
  naming the table as their `origin` count as the same table. An unrelated
  table's `"site"` has colors of its own, unless both marks read colors
  through one named scale.
- **Value fields** (`y: ["p50", "p99"]`) stand for their labels, so a line
  of p50 and a band labelled `"p50"` share an entry.
- **Shared visibility.** A bar and its error bars, a line and its band, or
  points and their fit hide and show together, and the legend swatch shows
  every mark the entry stands for.

## Scales of categories

Fix colors (or shapes, dashes, numbers) by value with a scale of
categories. Two charts given the same scale color each value alike.

```ts
const scales = {
  color: { map: { "Site A": "#00ab41", Average: "#222222" } },
} as const;
createChart(element, {
  scales,
  facet: facet("region", { columns: 3 }),
  marks: [line(gains, { x: "time", y: "gain", series: "site", color: "site" })],
});
createChart(other, { scales, marks: [bar(totals, { x: "site", y: "gain", color: "site" })] });
```

```python
sites = hg.OrdinalScale(map={"Site A": "#00ab41", "Average": "#222222"})
hg.Chart(df, scales={"color": sites}, facet="region", facet_columns=3).line(
    x="time", y="gain", series="site", color="site")
hg.Chart(totals, scales={"color": sites}).bar(x="site", y="gain", color="site")
```

A `map` makes a scale one of categories; without one, `type: "ordinal"` does.

| Setting (Python `hg.OrdinalScale`) | Means |
| --- | --- |
| `map` | Outputs by value: colors, shapes, dashes, or numbers. Values left out take the theme's palette by their place in the domain. A record by category, or `[value, output]` entries, which name pairs too (Python: a dict, its keys categories or `hg.SeriesPair`). |
| `domain` | The values in order, and only those; others take `unknown`. Legends list it whole, drawn or not. Default: the fields' values, dictionary order first, then first seen. `null` (Python `None`) places the [missing category](fields.md#missing-categories); the key `"null"` in `map` is the category of that name. |
| `unknown` | Output for values outside `domain`; the theme's muted color by default. |

The series of several value fields split by a series field stand for
pairs of the two, which a scale names by their parts, `{ field, value }`
(Python `hg.SeriesPair(column, value)`), never by their names' text: the
category "Revenue, North" is no pair's ([Value fields split by a series
field](marks.md#value-fields-split-by-a-series-field)).

```ts
const scales = {
  color: {
    domain: [{ field: "cost", value: "South" }, { field: "revenue", value: "North" }],
    map: [[{ field: "cost", value: "South" }, "#e0464f"]],
  },
} as const;
```

```python
south_cost = hg.SeriesPair("cost", "South")
scales = {"color": hg.OrdinalScale(domain=[south_cost, hg.SeriesPair("revenue", "North")],
                                   map={south_cost: "#e0464f"})}
```

A value keeps its place once it has one, so streaming never recolors.
Under `scales.color`, every mark's colors go through the scale: series,
layout marks' items (pie slices, funnel stages with `color`, branches,
network groups), and Sankey diagrams' nodes, by name (sources' names
read first, then targets'; nodes list no legend entries). A chart whose
marks color nothing by it (a heatmap or a gauge alone) refuses
`scales.color` with a `ChartError` at `scales.color`, as a projection
without maps is refused. A named
scale (`"sites"`) is read by channels (`encode.color: { field, scale:
"sites" }`, see [Encodings](marks.md#encodings)): every mark reading it gives
a value one color and one legend entry, whatever table it reads. Scales
with a `range` map numbers onto widths, opacities, sizes, and colors
instead ([Channel scales](marks.md#channel-scales)).

## Continuous color

Heatmaps, 2D histograms, contours, points, map regions and points, 3D
points, and surfaces with a number (or for heatmaps and points, time)
`color` map values through a continuous scale.

```ts
import { rdbu, viridis } from "herceg";

heatmap(load, { x: "hour", y: "host", color: "cpu", colors: viridis });
point(stations, { x: "lon", y: "lat", color: "anomaly", colors: rdbu, colorMidpoint: 0 });
```

```python
hg.scatter(stations, x="lon", y="lat", color="anomaly", colors="rdbu", color_midpoint=0)
```

| Option | Means |
| --- | --- |
| `colors` | A ramp of colors, low to high, or a named scheme. A color is hex, `rgb()` as CSS writes it (`"rgb(8 48 107 / 50%)"`, `"rgba(8, 48, 107, 0.5)"`; no signs or `none`), or `"transparent"`; or a [CSS variable](#css-variables), its fallback such a color and its value in the page any one. Default: the theme's `sequential` (or `diverging` with a midpoint). |
| `colorDomain` | The values at the ramp's ends; others are clamped. |
| `colorMidpoint` | The value at the ramp's middle color, each side on its own half. A midpoint outside the data widens the scale; with `colorDomain`, it must lie inside. |
| `colorType` | `"linear"` (default), or `"log"`: values placed by their logarithm, for values spanning decades. |

A ramp that starts at `"transparent"` fades its color in over whatever is
under the mark: grid lines, a map's land or streets, an image, a page's
gradient.

```ts
heatmap(load, { x: "hour", y: "host", color: "cpu", colors: ["transparent", "#08306b"] });
```

```python
hg.heatmap(load, x="hour", y="host", color="cpu", colors=["transparent", "#08306b"])
```

- Colors mix by their alpha, so the fade is blue all the way, never gray.
- The legend's ramp and the colorbar are drawn over the chart's background,
  and look as the mark does there.
- A transparent cell is still a cell: the pointer, clicks, the keyboard,
  and item reports find it, and a `selected` look's `fill` replaces the
  color of the selected share of it, as of any cell.
- Themes' `sequential` and `diverging` and [channel scales](marks.md#channel-scales)
  take the same colors. 3D surfaces take opaque ones only; their
  `fillOpacity` sees through the whole surface.

On a plain page, a ramp whose faint end is the page's own color looks the
same, and follows it, light or dark, through a variable:

```ts
contour(field, { x: "x", y: "y", color: "density", colors: ["var(--card, #ffffff)", "#08306b"] });
```

```python
hg.contour(field, x="x", y="y", color="density", colors=["var(--card, #ffffff)", "#08306b"])
```

Exports of a chart on a page (`toSVG()`, `toPNG()`) keep the page's color.
Output rendered from options, without a page, takes the fallback.

A log ramp colors values above zero only. On `[1, 100]`, 10 takes the
ramp's middle color, in every renderer and export, and a colorbar ticks
and labels it as a log axis does.

```ts
heatmap(requests, { x: "hour", y: "route", color: "count", colorType: "log" });
```

```python
hg.Chart(requests).heatmap(x="hour", y="route", color="count", color_type="log")
```

- **What it spans.** By default, the values above zero; with
  `reduce: "sum"` or `"mean"`, the cells' values above zero. A 2D
  histogram's or a hexbin's ramp of counts runs from its emptiest cell to
  its fullest.
- **Zero and below.** Cells, points, and regions at or below zero get no
  paint and no tooltip. Heatmaps, hexbins, and points count them in [what
  the chart leaves out](data.md#what-charts-leave-out) as
  `non-positive-log`. A heatmap tests each cell's value after `reduce`,
  and a hexbin each hexagon's sum or mean: rows summing to -3 are left
  out; rows summing to 3 are colored. With no value above zero and
  no `colorDomain`, the mark draws nothing and shows no ramp; a given
  domain keeps its ramp.
- **Refusals.** `colorDomain`, `colorMidpoint`, and a contour's
  `thresholds` at or below zero are refused, as is a log ramp of a time
  field. A contour's automatic thresholds are round values evenly apart
  in their logarithms.

| Schemes | |
| --- | --- |
| Sequential | `viridis`, `magma`, `inferno`, `plasma`, `cividis`, `turbo`, `blues`, `greens`, `greys`, `oranges`, `purples`, `reds`, `ylgnbu`, `ylorrd` |
| Diverging | `rdbu`, `rdylbu`, `brbg`, `piyg`, `prgn`, `puor`, `spectral` |
| Categorical (for a theme's `palette`) | `tableau10`, `category10`, `set2`, `dark2` |

TypeScript imports schemes one by one, so a bundle carries only those it
uses; specs and Python name them as strings (`"viridis"`). A color scale is
explained by a color legend or a [colorbar](axes-and-legends.md#colorbars).

## Display colors

A field's display can color its values: a number field's `thresholds`
color them by step, and mappings and missing values take colors of their
own ([field displays](fields.md#colors)). Marks that color by the field
without a scale take those colors, and show a key of them in the legend:

```ts
createChart(el, {
  fields: {
    p99: {
      format: { duration: "millisecond" },
      thresholds: { base: "#2e7d32", steps: [{ value: 200, color: "#f9a825" }, { value: 500, color: "#c62828" }] },
    },
  },
  marks: [
    bar(latency, { x: "service", y: "p99", encode: { color: { field: "p99" } } }),
    rule({ y: { thresholds: "p99" }, dash: "--" }),
  ],
});
```

```python
fields = {"p99": hg.FieldDisplay(format=hg.Format(duration="millisecond"),
    thresholds=hg.Thresholds(base="#2e7d32", steps=[(200, "#f9a825"), (500, "#c62828")]))}
hg.Chart(latency, fields=fields).bar(x="service", y="p99", encode=hg.Encodings(color=hg.Channel(field="p99")))
```

- Bars, lines, areas, and regions take them through `encode.color` (or
  `fill`, `stroke`) of a number field with no `scale`; such a field without
  display colors is refused.
- Points and heatmaps colored by a number field take them in place of
  their ramp unless they give `colors`, `colorDomain`, `colorMidpoint`, or
  `colorType`.
- Series and bars colored by a category field take mapping colors where no
  [declared scale](#scales-of-categories) colors it; a declared scale's
  colors win whole.
- Gauges without `bands` take a band per step, and tooltip fields a swatch
  of the value's color.
- Grid cells take them through `encode.fill` or `encode.color` of a field
  with no `scale` ([looks](grids.md#looks)); group rows' means, minimums,
  and maximums take their field's colors.

## Themes

| Theme | Surface |
| --- | --- |
| `"auto"` (default) | Transparent; light or dark to match the page behind the chart |
| `"light"` | white |
| `"dark"` | `#12151c` |
| `"high-contrast"` | white |
| `"high-contrast-dark"` | black |

- `"auto"`, which charts and grids take without a `theme`, reads the
  background color around the chart (through translucent layers and shadow
  roots) or, without one, the user's `prefers-color-scheme` where the
  page's `color-scheme` allows dark. Over a picture or a gradient, the
  page's text color there tells: light text is on something dark. A chart
  in a frame judges the frame's page.
- It switches with the page: when the reader's color scheme changes, when a
  class, style, or data attribute of an element around the chart does, and
  when a background there ends a transition. Call `update({})` (a grid's
  too) after other changes, such as a stylesheet swapped or the chart moved
  to another element.
- The other themes paint a surface of their own, so a chart reads the same
  on any page and in every export.
- Static output has no page: a chart without a `theme` is drawn as
  `"light"`, on white, and `"auto"` light on nothing. An
  [export of a mounted chart](export.md) is drawn as it is on the page, on
  the page's color.
- Pages print without their backgrounds, so a dark page's `"auto"` charts
  print light, unless the page sets `print-color-adjust: exact`.
- `tokens: { background: "transparent" }` shows the page under any theme.
- The categorical palettes keep adjacent series apart for the common forms
  of color blindness, and every color reaches 3:1 against its theme's
  surface (4.5:1 for the high-contrast palettes).
- `themePalettes` (Python `hg.THEME_PALETTES`) holds each built-in theme's
  palette, read-only, so that what an application draws beside a chart
  (a legend of its own, a table's bars, a tile) takes the chart's colors:

  ```ts
  import { themePalettes } from "herceg";

  const colors = themePalettes[dark ? "dark" : "light"]; // "auto" takes one of these, as the page is
  ```

  ```python
  colors = hg.THEME_PALETTES["dark"]  # a tuple of "#rrggbb" colors
  ```

  The palettes are the look of a release: like other defaults, they may
  change in a minor release ([compatibility](../compatibility.md#specs)).

A theme object starts from `extends` and changes tokens and role styles.
Without `extends` it follows the page as `"auto"` does, or is light or dark
as its own `background` token is:

```ts
createChart(element, {
  theme: {
    tokens: { text: "var(--ink, #1c2333)", palette: ["var(--brand)", "#ec6a2c"] },
    style: { text: { font: "Inter, sans-serif" }, title: { align: "center" }, grid: { dash: [2, 3] }, bar: { radius: 0 } },
  },
  marks: [bar(sales, { x: "region", y: "total" })],
});
```

```python
hg.Chart(data, theme=hg.Theme(
    extends="dark",
    tokens=hg.Tokens(palette=["#5b8def", "#dc6f3a"]),
    style=hg.Style(title=hg.TextStyle(align="center"), bar=hg.BarStyle(radius=0)),
))
```

| Token | Colors |
| --- | --- |
| `background`, `text`, `muted`, `grid`, `axis` | Chart surface; titles and legend text; tick labels; grid lines; axis lines and ticks. Roles without a color of their own take these. |
| `palette` | Series colors, in order. |
| `sequential`, `diverging` | Hex ramps for color scales. |
| `rise`, `fall` | Candlestick colors. |

## Role styles

Each kind of text and line is a **role** with a style. The theme gives every
role's style; an axis' `style`, the legend's, the title's, and a subplot's
change their own, property by property, so the most specific wins: theme,
then the chart's axis, title, or legend, then the subplot, then the
subplot's axis.

| Role (Python) | Kind | Styles |
| --- | --- | --- |
| `text` | text | The base of every text role. |
| `title`, `panelTitle` (`panel_title`) | text | The chart's title; subplot titles and facet headers. |
| `axisTitle`, `tickLabel` (`axis_title`, `tick_label`) | text | Axis titles; tick labels and color legends' values. |
| `legendLabel`, `legendTitle` | text | Legend entries; titles of color and size legends. |
| `grid`, `axisLine`, `tick` | line | Grid lines, axis lines, tick marks. |
| `crosshair` | line | The line the pointer's, the keyboard's, and other charts' cursors draw across a plot. |
| `inspectionOutline` (`inspection_outline`) | line | The outline of the slice, sector, node, or stage the pointer or the pinned tooltip is on: the text color at 2 pixels by default; `stroke: "none"`, a zero width, or a zero opacity draws none. The keyboard's cursor always draws the default ([Keyboard](accessibility.md#keyboard)). |
| `brush` | paint | Brushes and lassos, of charts, maps, and networks, while drawn and after, and a brush that zooms while drawn: the muted color at `fillOpacity` 0.18 by default, with no outline; a lasso is outlined in its fill's color at `strokeOpacity` 0.6 unless `stroke` gives one (`"none"` for none). High-contrast themes outline brushes in their muted color. |
| `plot` | plot | `fill` behind the plot, `stroke` and `strokeWidth` around it. |
| `line`, `bar`, `tooltip` | marks | Lines' default `strokeWidth`, bars' corner `radius`, the tooltip's `fill` and `stroke`. |

| Style | Properties |
| --- | --- |
| Text (`hg.TextStyle`) | `font`, `fontSize`, `fontWeight` (100–900), `fontStyle`, `color`, `opacity`, `lineHeight` (a multiple of the size), `align` (`"start"`, `"center"`, `"end"`), `halo`, `background` (`{ fill, stroke?, strokeWidth?, radius? }`) with `padding` |
| Line (`hg.StrokeStyle`) | `stroke`, `strokeWidth`, `dash`, `opacity` |
| Paint (`hg.PaintStyle`) | `fill`, `fillOpacity`, and a line's (`stroke`, `strokeWidth`, `dash`), with `strokeOpacity`; `opacity` scales both |

Text is colored by `color`, never `fill`. Marks keep their own `stroke`,
`fill`, and `strokeWidth`, which win over the theme's `line` and `bar`
defaults.

```ts
createChart(element, {
  title: { text: "Latency by service", style: { align: "center", fontWeight: 600 } },
  y: { title: "ms", style: { tickLabel: { color: "#3266d6" } } }, // match the series it measures
  theme: { style: { plot: { fill: "#f6f8fb" }, grid: { stroke: "#ffffff", strokeWidth: 2 } } },
  marks: [/* ... */],
});
```

A brush is drawn in the product's colors through the theme, as the
crosshair is, so every chart of a theme brushes alike:

```ts
createChart(element, {
  marks: [histogram(flights, { x: "delay" })],
  interaction: { brush: { shape: "x", edit: true } },
  theme: { style: { brush: { fill: "#4c78a8", fillOpacity: 0.2, stroke: "#4c78a8" } } },
});
```

```python
brush = hg.PaintStyle(fill="#4c78a8", fill_opacity=0.2, stroke="#4c78a8")
hg.Chart(flights, brush="x", theme=hg.Theme(style=hg.Style(brush=brush))).histogram(x="delay")
```

A reference that outlines nothing it hovers is matched by the outline's
role; the keyboard's cursor still outlines what it is on, in the text
color at 2 pixels, so its focus shows:

```ts
createChart(element, {
  marks: [sunburst(flare, { path: ["level1", "level2"], value: "size" })],
  theme: { style: { inspectionOutline: { stroke: "none" } } },
});
```

```python
outline = hg.StrokeStyle(stroke="none")
hg.Chart(flare, theme=hg.Theme(style=hg.Style(inspection_outline=outline))).sunburst(
    path=["level1", "level2"], value="size"
)
```

How labels break into lines is in
[Axes and legends](axes-and-legends.md#titles-and-padding).

## CSS variables

Colors and fonts may be CSS variables, such as
`"var(--brand, #3266d6)"`, in themes, styles, and every color option of
marks, scales, channels, looks by value, markers, legends, and custom
marks.

- Charts in a page read them, and colors in any CSS syntax, from the page,
  so canvas, GPU, tooltips, and hover dots match SVG. They read again when
  the page's theme does ([Themes](#themes)); call `update({})` after other
  changes.
- Static output (SVG, PNG, PDF) has no page: each variable takes its
  fallback, and one without a fallback is refused, naming the option.
  Exported SVG holds no `var()`.
- Python notebook outputs are isolated frames that do not see the
  notebook's variables, so they use the fallback too.
- PDF reads hex, `rgb()`, `hsl()`, and named colors. PDF pages are white: a
  transparent theme with light text gets the dark surface it was meant for.
- Text keeps no spacing or case from the page: charts and grids set
  `letter-spacing`, `word-spacing`, and `text-transform` back to normal on
  their root, since they measure their text without them. Elements of your
  own placed in a chart (anchors, `renderTooltip`'s content) start from
  normal too; give them their own.

## Text halos

Text drawn over data has a halo, an outline in the color of what it is
drawn on, so it stays readable over lines.

| `halo` | Draws |
| --- | --- |
| `"auto"` (default) | The surface's color (the plot's `fill` or the chart's background), whatever the text's color. Under a transparent background, the page's, or without a page, black behind light text and white behind dark. |
| `false` | None. |
| `{ color, width?, opacity? }` (Python `hg.Halo`) | One of your own, 3 pixels wide by default. |

`text`, `region`, `bar`, `funnel`, `radar`, `sankey`, `graph` (node and link
labels), and the range navigator take `halo`. Guide text (tick labels,
titles, legends) takes a style's `halo`, off by default. Halos are the same
in static SVG and PDF.

## Where text sits in its line

Each line of text takes a box `lineHeight` × the font size tall, rounded
to whole pixels (15 px for 12 px text at the default 1.25), the text
centered in it: the leading, the box's height less the font size, is
split above and below. In that box:

- **The middle** is the box's middle. Text placed by a point at its
  middle (y tick labels, labels above an x axis, titles) has it there.
- **The baseline**, where letters sit, is about half the font's x-height
  below the middle, about 0.26 em in sans-serif fonts: 10 px text in 12 px
  lines has its baseline about 8.6 px below the line's top and 3.4 px
  above its bottom. PDF puts it 0.35 em below the middle with its standard
  fonts, half the cap height below with an embedded font.
- **The hanging line**, where capitals and figures begin, is about 0.7 em
  above the baseline. Text hanging from a point (labels below an x axis)
  has it at the point, its box starting half a leading above: in SVG the
  browser's hanging baseline, on canvases 0.8 of the font's ascent above
  the baseline, in PDF 0.72 em with its standard fonts and the cap height
  with an embedded font.

These are the line's nominal box and lines: where its glyphs reach within
the box (their ascent and descent) depends on the font and the renderer. A
box (`background`) takes the place of its text's lines, and its `padding`
moves the text in. Tick labels' `gap` ends at these lines ([Tick
labels](axes-and-legends.md#tick-labels)).

### Placing text by its baseline

A mark's label with `verticalAlign: "baseline"` (Python
`hg.TextStyle(vertical_align="baseline")`) has its first line's alphabetic
baseline at its point, whatever the font: text marks, labels of rules,
regions, and series, and text following series. It is drawn there exactly
in SVG, on canvases, in PDF, and in static output, and later lines follow
a line height below it. So a design's baselines are em offsets from where
the label is placed, with nothing measured: names 1.1 em below a cell's
top, totals 0.5 em above a column, a line apart.

```ts
const TEXT = { fontSize: 10, lineHeight: 1.2, verticalAlign: "baseline" } as const;
// Each cell's name 1.1 em below its top, its value on the next line.
text(sales, {
  from: { mark: "cells", item: [{ field: "market" }, { field: "segment" }], at: "top-left", offset: { x: 3, y: 1.1 * 10 } },
  label: { content: [{ field: "segment" }, "\n", { field: "value" }], style: TEXT },
});
// Each column's total 0.5 em above it, its name a line (1.2 em) above that.
text(markets, {
  from: { mark: "cells", item: [{ field: "market" }], at: "top-left", offset: { x: 3, y: -1.7 * 10 } },
  label: { content: [{ field: "market" }, "\n", { field: "total" }], style: TEXT },
});
```

```python
style = hg.TextStyle(font_size=10, line_height=1.2, vertical_align="baseline")
chart.text(
    data=sales,
    from_=hg.ItemAnchor("cells", [hg.col("market"), hg.col("segment")], at="top-left", offset=(3, 11)),
    label=hg.Label(content=[hg.LabelPart(field="segment"), "\n", hg.LabelPart(field="value")], style=style),
)
```

- **Its block.** The label's box (its `background`), halo, and where it
  stays inside the chart are its lines' boxes, the first line's top half a
  line and half the font's x-height above the baseline: about 8.6 px for
  10 px text in 12 px lines, 10.6 px for the default 12 px text in 15 px
  lines, at an x-height of 0.52 em. The x-height is measured from the
  fonts the chart draws with; static output measuring with built-in
  estimates takes 0.52 em. A box's `padding` stands above that, so the
  baseline stays at the point with any padding.
- **Keeping apart.** Labels keep apart from other labels as they do with
  the other alignments: by their lines' boxes (a label of parts, by its
  rows'), except a text mark's labels with neither a background nor parts
  in styles of their own, which keep apart by their text, 0.6 em above
  their first line's middle and below their last's, and their room. Text
  in tall lines can therefore stand closer than its line boxes.
- **Moved and kept inside.** A label that moves apart from others, or
  moves to stay inside the plot or chart, moves its block, the baseline
  with it.
- **Several lines.** The first line's baseline is at the point. A block
  whose last line belongs at a point offsets by the lines above it:
  `(lines − 1) × lineHeight × fontSize` for lines of one size (a whole
  pixel per line, as line boxes round).
- **Parts of other sizes.** A label of parts sets each row as tall as its
  tallest part, its baseline half the row's height and 0.27 of its largest
  size below the row's top; "baseline" puts the first row's baseline at
  the point, and each next row's baseline is the rows' heights between
  them, and the difference of those two offsets, below.
- **Where it is placed.** "baseline" takes the point the label's natural
  edge would stand at: above a horizontal rule (4 px and `offset` up),
  4 px inside a region's edge (outside it, 4 px out), a series label's
  point (along x, 4 px and `offset` past it), and outside the plot, the
  height of the rule or point.
- **Only these labels.** Style roles every text inherits from (`text`,
  `tickLabel`, `legendLabel`, ...), titles, legends, tick labels, and
  bars' labels keep `"top"`, `"middle"`, and `"bottom"`, and refuse
  `"baseline"` in
  TypeScript's types, in specs, and in Python: tick labels align at their
  ticks (`guides[1].style.tickLabel.verticalAlign:
  "baseline" places a mark's label by a point; tick labels align "top",
  "middle", or "bottom" at their ticks`), and a theme's text would place
  every text (`theme.style.text.verticalAlign: "baseline" places a mark's
  label by a point; give it in the label's style`). Its type is
  `LabelStyle`, the style of text marks', rules', regions', and series'
  labels and of text following series.
- **Loaded when asked for.** The code that places labels by their
  baseline comes with the feature compiler: a chart with such a label
  draws its first frame once that has loaded (`chart.loading` settles
  then), as with label patterns; static output brings it.

## Paint order

A panel paints its grid lines and marks in one order in every renderer
(SVG, Canvas, PDF, PNG): each at its `zIndex` (marks 0, grid lines -1),
lower first, ties in the order listed, grid lines before marks.

```ts
createChart(element, {
  marks: [region({ y1: 200, y2: 300 }), line(metrics, { x: "time", y: "p99" }), rule({ y: 250, zIndex: 1 })],
  y: { grid: { zIndex: 1 } }, // grid lines over the data
});
```

- `zIndex: 1` lifts a mark over those declared after it.
- A mark's own labels (bars' value labels, lines' and areas' series labels
  and their leaders) paint at the higher of their mark's `zIndex` and the
  panel's highest grid `zIndex`, so raised grid lines never cover them.
  Raising a grid can so lift a label over a mark painted between the two.
  Text marks, including text following a series, keep their own `zIndex`,
  and hovering and clicking find labels where they paint.
- The order is the panel's own (insets paint over their parents), and
  separate from the order the keyboard, descriptions, and tooltips read.
- Hovering and clicking take the nearest stroke or point within reach,
  down to the first fill under the pointer; where the pointer is inside
  several strokes, the one whose centre line is nearest; of equally near
  ones, the mark painted last ([Interaction](interaction.md#events)).
- 3D marks refuse `zIndex`; a 3D box draws by depth.
