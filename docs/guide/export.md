# Export

Static SVG, PNG, JPEG, WebP, and PDF; fonts for identical layout
everywhere; server rendering with hydration; charts as portable specs
and binary payloads; the spec's JSON Schema and the marks'
capabilities, for editors; and grids' rows as CSV and TSV.

- [Exporting a chart](#exporting-a-chart)
- [SVG size and scaling](#svg-size-and-scaling)
- [Images for documents](#images-for-documents)
- [PDF documents](#pdf-documents)
- [Fonts](#fonts)
- [Server rendering](#server-rendering)
- [Charts from specs](#charts-from-specs)
- [Schema and capabilities for editors](#schema-and-capabilities-for-editors)
- [Payloads and page fragments](#payloads-and-page-fragments)
- [Grids](#grids)

## Exporting a chart

A mounted chart exports what it shows now: its size, zoom, hidden series,
selected items, and highlighted rows. Static options export the same way without a DOM, on
servers, in workers, and in build scripts.

```ts
import { renderToSVG } from "herceg";
import { renderToImage } from "herceg/image";
import { renderToPDF } from "herceg/pdf";

const svg = chart.toSVG(); // standalone SVG document
const png = await chart.toPNG({ dpi: 192 }); // Blob, 2 pixels per CSS pixel
const pdf = renderToPDF(chart); // Uint8Array

const options = { width: 640, height: 320, marks: [line(metrics, { x: "time", y: "p99" })] };
const staticSvg = renderToSVG(options); // no DOM needed
const staticPdf = renderToPDF(options);
const jpeg = await renderToImage(options, { format: "jpeg", dpi: 150 }); // browser only
```

```python
chart.save("chart.svg")
chart.save("chart.png")  # 96 dpi at the chart's size
chart.save("chart.pdf")
chart.save("chart.html")  # self-contained page
svg = chart.to_svg()
png = chart.to_png(dpi=192)
pdf = chart.to_pdf()
```

| Function | Output | Where |
| --- | --- | --- |
| `chart.toSVG()` | SVG text | Browser |
| `chart.toPNG({ dpi })` | PNG `Blob`, drawn from the SVG | Browser |
| `renderToSVG(chartOrOptions, settings)` | SVG text | Anywhere |
| `renderToImage(chartOrOptions, settings)` (`herceg/image`) | PNG, JPEG, or WebP `Blob` | Browser |
| `renderToPDF(chartsOrOptions, settings)` (`herceg/pdf`) | PDF bytes | Anywhere |
| `specToSVG`, `specToPDF`, `specToSnapshot` (`herceg/spec`) | The same from a [spec](#charts-from-specs) | Anywhere |
| Python `to_svg`, `to_png`, `to_image`, `to_pdf`, `save`; `hg.to_pdf`, `hg.save` | The same, through an embedded V8 | Python, with the `export` extra |

SVG and server-rendered HTML omit characters XML 1.0 forbids in text and
attributes. These are U+0000–U+001F except tab, line feed, and carriage
return, plus U+FFFE, U+FFFF, and unpaired surrogates. For example,
`"A\u0000B"` appears as `"AB"` in labels, descriptions, and native
tooltips. Images drawn from SVG follow the same rule. Layout and
supplied fonts still use the original text, so labels can reserve extra
space and supplied fonts can refuse unsupported characters. The original
data and series keys stay intact.

- In PDF, marks, axes, and legends are vectors, and text is selectable.
- **Heatmaps** (and 2D histograms and calendars) of at most 4,096 cells
  with a value in the plot are drawn in SVG (`renderToSVG`, `specToSVG`,
  Python's `to_svg`, the live `"svg"` renderer) and PDF as one rectangle
  per cell, at its edges and in its color, so they stay sharp in print, a
  test can read each cell, and a reader can select one; missing cells are
  not drawn. Larger ones are an image (in PDF, a compressed one). The
  number is a choice of the renderers, not part of the
  [spec's promise](../compatibility.md#specs), and may change.
- SVG writes positions to a tenth of a pixel, and PDF to a hundredth. Bars,
  histogram bins, and waterfall steps and connectors are written with more
  decimals along the axis of their positions where bars are thinner than
  half a pixel, as thousands of categories give, so each keeps its place and
  thickness: 5,000 bars take about 160 KB of SVG, 50,000 about 1.7 MB.
  Boxes of box, boxen, and violin plots are written so along both axes, and
  candles' bodies along x; notched boxes and segments, which are outlines,
  are not, so segments packed thinner than a tenth of a pixel may not show.
  Lines and areas over sorted x are drawn from the points a canvas draws:
  [a few points](large-data.md#lines-and-areas-level-of-detail) per
  device-pixel column per continuous run, before steps are added.
- **Many points** export as compact dots from 2,000 opaque circles of a
  series on, to a tenth of a pixel in PDF too, those of one color and size
  in the same place once: 100,000 take about 0.9 MB of SVG or PDF.
  Translucent points overlap visibly, so each is written: 100,000 take 3.9
  MB of SVG and 1.5 MB of PDF. Python raises a `ChartError` for a chart too
  large for its export engine's memory, such as 10,000,000 segments; bin or
  sample the rows first, or write HTML, whose charts browsers draw.
- PNG and WebP stay transparent where the chart is unless given a
  `background`; JPEG is drawn on `background`, else the chart's
  background, else white. A mounted chart that
  [follows its page](styling.md#themes) is exported on the page's color, in
  every format; `background: "transparent"` leaves it out of an image.
- With `rowSelection`, static exports draw what its stores hold, as a
  mounted chart would.
- Static options draw the first view, hidden series, and drill root their
  [state options](interaction.md#chart-state) give. They refuse a
  `selection`, which they do not draw: export selected rows through
  `rowSelection`.
- Node has no raster backend: on a server, write SVG or PDF, or images
  from Python. See the [roadmap](../roadmap.md).
- Python's images are rasterized by resvg and encoded by Pillow (`pip
  install 'herceg[export]'`); see [Python output](python/output.md).

### What an export left out

With `report: true`, every export returns `{ output, reports }`: the
output, and what each chart's marks left out of it, an
[`OmissionReport`](data.md#what-charts-leave-out) per chart (per page in
PDF, in order), read of the scene the output draws. A mounted chart's
report is `getOmissions()` at the revision it exports. SVG and PDF stay
synchronous; images resolve to the same shape. Snapshots
(`renderToSnapshot`, `specToSnapshot`) always carry the report, as
`omissions`.

```ts
const { output, reports } = renderToSVG(options, { report: true });
const pdf = renderToPDF([first, second], { report: true }); // pdf.reports[1] is page 2's
const image = await renderToImage(chart, { report: true }); // image.output is a Blob
```

```python
svg = chart.to_svg(report=True)  # hg.ReportedOutput: .output (str), .reports
pdf = hg.to_pdf([first, second], report=True)  # .output (bytes), a report per page
```

Without `report`, each returns its output alone, typed as before. A
settings object typed as `SvgSettings`, `ImageSettings`, or
`PdfExportOptions`, whose `report` may be either, is typed to return
either; type it as `Omit<SvgSettings, "report">` for the output alone.
`report` other than true or false (or for SVG, "items") is refused.
`omissionCaption: true` draws the same counts into the output. A chart's
[street map](maps.md#street-maps) is never exported: reports list it in
`omittedLayers`, and nothing is fetched for it.
`omissions(options)` (Python's `chart.omissions()`) returns the report
without writing an export, equal to the SVG's at the same size. See [before
drawing](data.md#what-charts-leave-out).

### What an SVG export drew

With `report: "items"`, `renderToSVG` and `specToSVG` return `{ output,
reports, items, unlisted }`: beside the report, each item the SVG draws that
a click can name, with what the click would carry in a browser. It answers
"a click on this bar selects exactly these rows" without a browser. Each
`DrawnItem` has:

| Field | What it is |
| --- | --- |
| `mark`, `markId` | The mark's index in `marks`, and its `id` where it has one. |
| `panel` | The panel it is drawn in (`""` in a chart of one panel). |
| `kind` | What it is: see [kinds](#kinds-of-items). |
| `key` | Its item key, as a click's `target.item` carries it; null for marks with `pick: false`. |
| `seriesKey`, `series` | Its series' key, as `target.series` carries it, and that key's `SeriesReference` for marks with an `id`. Layout marks' items (sectors, stages, nodes, links) have no series. |
| `row` | The row it draws, where it draws one, or the one row a layout mark's item stands for, as `target.row` gives it. |
| `rows`, `rowTable` | The rows a click on it gives (`target.rows()`), ascending positions at export time in its mark's table (`"data"`) or a network's nodes table (`"nodes"`): its row; every row sharing its `itemKey` value, or its bar's position in its series; every row a cell, bin, hexagon, box, or violin counts, its outliers too; a sector's or tree node's rows; a Sankey node's flows in and out; the rows a radar's value combines, and the one a gauge's shows. A network's node only its links name stands for none, nor do contours' regions and lines and surfaces' grid points. |
| `box` | Where it is drawn in the SVG's viewBox units, as far as its clip and any inset over it show it: a box plot's group with its whiskers and outliers, a segment with its caps, a Sankey flow's band, a network link's stroke, a gauge's dial with its bands, the three lines of a dendrogram's merge; an observation's is its point, of no size (a stack's zero on a log axis, at the axis' low end, where it is drawn). Where stacked layers share an edge, a click on it names the layer painted over it. |

```ts
const { items } = renderToSVG(
  { marks: [bar(teams, { x: "team", y: "v", id: "teams" })], width: 300, height: 200 },
  { report: "items" },
);
// items[0]: { mark: 0, markId: "teams", panel: "", kind: "bar", key: '["teams","v","A"]',
//   seriesKey: '["teams","v"]', series: { mark: "teams", series: "v" }, row: 0,
//   rowTable: "data", rows: [0], box: { x: 58, y: 90, width: 92, height: 82 } }
referenceOf("series", items[0].seriesKey, marks); // { mark: "teams", series: "v" }
```

```python
written = chart.to_svg(report="items")  # hg.SvgItemOutput: .output, .reports, .items, .unlisted
first = written.items[0]  # hg.DrawnItem: .key, .series_key, .series, .rows (a tuple), .box
```

Items are listed by panel, then by mark. Bars, points, and a mark's other
shapes are then by series as drawn, and by position in it, which a sorted
view or a rug's values may order otherwise than the table; sectors, nodes,
cells, and lines' observations are in the order their mark reads them. A
facet's panels list their own items, each with its panel's rows. An item
drawn by several shapes is listed once: a candle's wick and body, what a
highlight paints twice, a line's markers. What the view clips, an inset
covers, or the legend hides is not listed. `renderToSVG(chart, { report:
"items" })` lists what a mounted chart draws now, the same items a click on
each reports. `referenceOf(kind, key, marks)`, exported from `herceg`, reads
a key as `chart.referenceOf` does, without a chart.

Boxes follow what is painted: a bar's holds its outline, and a bar, bin,
box, or violin filled with no opacity is listed by its strokes alone. Two
kinds are measured more simply, so an item whose box meets the view may be
listed though its ink does not:

- **Custom marks' shapes**, which can be any path, by their parts' boxes,
  each as far as the clip shows it. A part is a text, or a subpath with its
  curves' control points and its stroke. A stroke with joins is boxed as far
  as a miter may reach, four times half its width, so a stroked rectangle's
  box is a little larger than its ink: by 1.5 pixels a side for a stroke of
  1. A diagonal passing the view's corner may be listed, or a ring around
  the view.
- **Sectors, stages, nodes, links, values, and map features**, by the box
  around the whole of each: a donut's sector may be listed where insets leave only
  its hole to be seen.

**In a 3D box**, a point, a line's sample, or a surface's grid point is
listed where its place is in view and a click in the middle of its box names
it, so one that others cover there is not.

**A radar** lists every value it draws, also those sharing a place (several
of 0, at the center), where a click names the last.

A segment too thin to enclose anything in the SVG, which writes tenths of a
pixel, is listed where it would be.

#### Kinds of items

| `kind` | An item of |
| --- | --- |
| `"bar"` | Bars, and a waterfall's steps |
| `"point"` | Points, map points, and 3D points |
| `"observation"` | Lines, areas, and 3D lines, and the grid points of surfaces |
| `"segment"` | Segments, a row each, however many shapes draw it |
| `"interval"` | Error bars |
| `"candle"` | Candlesticks and OHLC bars |
| `"rug"` | Rugs, a tick each |
| `"bin"` | Histograms, and the cells of 2D histograms |
| `"hexagon"` | Hexagonal bins |
| `"cell"` | Heatmaps |
| `"contour"` | Contours, each region of a band or line of a level; those of one band or level share its key |
| `"merge"` | Dendrograms, a row each |
| `"box"` | Box plots and boxen plots, a group each |
| `"violin"` | Violins, a group each |
| `"sector"` | Pies and donuts |
| `"stage"` | Funnels |
| `"value"` | A gauge's value, and a radar's, one for each series on each spoke |
| `"node"`, `"link"` | Treemaps, sunbursts, and trees (nodes), Sankey diagrams, and networks |
| `"shape"` | Map regions, and custom marks: the rows their `item` calls draw, or without such calls, their series' points |

Annotations (rules, regions, text) draw no items, nor does a custom mark
without a table, whose shapes stand for no rows.

#### Marks left unlisted

`unlisted` is always present and is empty when the account is complete.
Each entry is an `UnlistedMark` with `panel`, `mark`, optional `markId`,
`type`, and `reason`. The SVG and the other marks' items are returned.
Entries are ordered by panel, then mark, with these reason codes:

| Reason | What cannot be listed |
| --- | --- |
| `"crowded"` | Bars or candles too crowded to stand apart, drawn in columns of pixels that each stand for several. A click distinguishes their rows by where it lands within the column. |
| `"pixel-sampled"` | Points with `sampling: "pixel"`, which share pixels. |
| `"gpu-points"` | A point cloud whose geometry remains on the GPU. |
| `"budget-exceeded"` | A mark whose items do not fit in [what the list holds](#how-much-is-listed). |
| `"unsupported-element"` | A histogram drawn as steps (`element: "step"`) or a frequency polygon (`element: "poly"`), rather than bars. |

A mark is listed whole in a panel or not at all: one partly crowded is
unlisted with its separated bars too, and may still be listed in another
panel where all of them stand apart. Hidden marks and marks that draw no
items have no entry. A later release may add kinds and reasons, and list
marks that are unlisted now, so code reading them needs a default. This
field describes item-list coverage; `reports` still describes data
omissions.

For example, 2,000 daily bars in a 400-pixel chart can return `items: []`
and `unlisted: [{ panel: "", mark: 0, type: "bar", reason: "crowded" }]`.
Python's `written.unlisted` is a tuple of `hg.UnlistedMark`, with `mark_id`
in place of `markId` (None when omitted). Adapters pass their engine handle
to `renderToSVG(handle, { report: "items" })` in the same way.

#### How much is listed

The list holds at most 5,000 items, standing for at most 50,000 row
references in all. Marks take their room by panel, then in their order. One
that does not fit in what is left is unlisted (`"budget-exceeded"`), takes
none, and leaves its room to those after it: beside a violin over 100,000
rows, a small mark is still listed, and the export succeeds. Items are SVG
export's; images and PDF refuse `report: "items"`.

## SVG size and scaling

An SVG is the chart's size by default. Settings are the second argument of
`renderToSVG` (third of `specToSVG`) and the argument of `chart.toSVG`.

| Setting (Python) | Does |
| --- | --- |
| `sizing: "fluid"` | Leaves out width and height, so CSS or the container sizes it and the viewBox scales the chart. |
| `preserveAspectRatio` (`preserve_aspect_ratio`) | `"none"` stretches to any box; or an alignment such as `"xMidYMid meet"`. |
| `strokeScaling: "fixed"` (`stroke_scaling`) | Keeps lines their width in pixels however it scales (`vector-effect` on each element that strokes). |
| `size`, `unit` | Lays it out at a size in `"px"`, `"in"`, `"cm"`, `"mm"`, or `"pt"`, and says so in its width and height. |
| `tooltip: "title"` | Gives each item the tooltip reads a `<title>` on its painted shape, with the text the keyboard's tooltip shows for that item alone ([Native titles](#native-titles)). |
| `measureText` | TypeScript: measures text with this in place of the Helvetica estimate, such as `measurer(document)` for the page's widths ([Fonts](#fonts)); not with `fonts`. |

```ts
const sparkline = renderToSVG(
  {
    width: 140, height: 48, padding: 0, legend: false,
    x: { show: false, nice: false }, y: { show: false, nice: false },
    marks: [line(metrics, { x: "time", y: "p99", clip: false })],
  },
  { sizing: "fluid", preserveAspectRatio: "none", strokeScaling: "fixed" },
);
const figure = renderToSVG(options, { size: [160, 100], unit: "mm", tooltip: "title" });
```

```python
svg = chart.to_svg(sizing="fluid", preserve_aspect_ratio="none", stroke_scaling="fixed")
svg = chart.to_svg(size=(160, 100), unit="mm", tooltip="title")
```

### Native titles

`tooltip: "title"` writes an invisible target over each item the tooltip
reads, with a `<title>` that viewers show under the pointer. Its text is
what the keyboard's tooltip shows for that item alone: the same heading,
value or content, fields, formats, locale, and time zone, and no rows of
other series at the same place; `tooltip: { heading: false }` leaves the
heading out, and marks with `inspect: false` get no titles. A target
takes the pointer exactly where its item paints, and what paints over an
item on screen takes the pointer over its target too, but for a
highlighted Sankey link (below).

| Marks | Each title goes on |
| --- | --- |
| Bars, points, heatmaps, pies and donuts, funnels | each bar, point, cell, sector, or stage |
| Lines and areas (stacked and ranged too) | a circle around each observation drawn |
| Waterfalls | each step's body (`+480 · total 480`); connectors carry none |
| Candlesticks and OHLC | each candle's strokes and body, or bar and ticks (a hollow candle's inside takes no pointer) |
| Error bars, rugs, segments | each interval's stem and caps, each tick, each segment with its caps |
| Histograms | each bar, each bin's strip of a step or polygon outline, or each 2D cell |
| Box, boxen, and violin plots | each group's box, whiskers, outliers, levels, or violin |
| Hexbins | each hexagon, with its hairline where it is opaque |
| Contours | each band's region, its holes left out (the bands inside it take the pointer there), or each level's line, titled without the default heading, which live names where the pointer is along it (a `tooltip.heading` of the mark's own stays) |
| Treemaps, sunbursts, trees | each filled tile, where it shows between the tiles over it; each sector, without the gaps; a drilled sunburst's middle, its root; each tree node's point |
| Sankey diagrams | each link's band, the later of two crossing bands over the earlier, then each node over their ends |
| Networks | each link's stroke, a directed link's arrowhead and bow with it, and each node's circle and ring over the links |
| Gauges | the value item on its dial: the track, the value's arc, and the bands |
| Radars | each value's dot, or without dots, a circle around each value |
| Map points and shapes | each point's visible fill and ring, or each region's visible fill and border, with holes and multipolygons as drawn; an unfilled item's target is its outline alone |

Map items that paint nothing get no title and spend no title budget.
Their item reports retain geometry intersecting the plot, as for Cartesian
points and bars. Map item bounds include visible outlines before clipping,
including an outline whose fill is entirely outside the plot.

Annotations (rules, regions, text) and dendrograms hold no items a tooltip
reads: they get no titles and export beside titled marks. A treemap's or
sunburst's nodes that paint nothing (above the level its colors name,
which are not filled, or filled with no opacity, `"none"`,
`"transparent"`, or a color of no alpha) take no pointer in SVG, though
the live chart reads them there. A gauge's target is what it paints of
its dial; the live chart reads its item anywhere on its disc, its
value's text and middle too. Live, links and nodes of Sankey diagrams
and networks, and radar values, answer a few pixels past what they
paint, which is easier to point at; a target takes the pointer only
where its item paints. A chart with a 3D mark or a custom mark
is refused, as is one whose candles merge into pixel columns (more
candles than the plot is wide) and one needing more than 5,000 targets;
export it without `tooltip`. A highlighted item's dimmed and selected
parts are one target unless another item paints between them, where
each part carries the same title; a highlighted Sankey link is one
target, its whole band, the bands in reading order as the live chart
reads them, even where highlighting paints them in another order.

Static SVG says how it looks in presentation attributes, without style
elements or attributes, so it draws alike inlined into a page whose content
security policy refuses inline styles; only a chart with supplied fonts
turns kerning off in a style attribute
([Content security policies](getting-started.md#content-security-policies)).

A file cannot lay itself out again, so no export keeps text at its pixel
size while the rest scales. Choose a fixed size, a fluid SVG that scales as
a picture (text too), or a [snapshot](#server-rendering) that a page
hydrates and the engine lays out at every size.

## Images for documents

A figure's size on the page and its resolution are separate settings:
`size` and `unit` lay the chart out, and `dpi` (96 by default) is pixels
per inch. 16 × 10 in at 150 dpi lays out at 1536 × 960 CSS pixels and
draws 2400 × 1500 pixels; another dpi changes pixels only, never wrapping,
ticks, or text size on the page. The file records its resolution (PNG
`pHYs`, JPEG JFIF density, WebP EXIF).

```ts
const figure = await renderToImage(options, {
  format: "jpeg", size: [16, 10], unit: "in", dpi: 150, quality: 90,
}); // 2400 × 1500 pixels
const shown = await renderToImage(chart, { format: "webp", dpi: 192 }); // a mounted chart as it is
```

```python
jpeg = chart.to_image(format="jpeg", size=(16, 10), unit="in", dpi=150, quality=90)
chart.save("figure.webp", size=(160, 100), unit="mm", dpi=300)  # format from the extension
```

- `quality` (0 to 100) compresses JPEG and WebP; PNG refuses it.
- A mounted chart is drawn at its own size; to export another size, export
  its options.
- Refused before anything is allocated: more than 16,384 pixels a side
  (16,383 for WebP), more than 16,777,216 pixels, or a dpi outside 1 to
  1,200. Browsers that do not write WebP (Safari) are refused with that
  reason.
- Python's `save` picks the format by extension (`.png`, `.jpg`, `.jpeg`,
  `.webp`, `.svg`, `.pdf`, `.html`) and refuses a contradicting `format` or
  another format's options.

## PDF documents

`renderToPDF` takes one chart (mounted or options) or a list, one chart
per page; `specToPDF` takes specs or `{ spec, buffers }` entries.

```ts
import { renderToPDF } from "herceg/pdf";
import { specToPDF } from "herceg/spec";

const report = renderToPDF([chart, options, anotherChart], {
  pageSize: "A4", orientation: "landscape", margin: 36,
  title: "Performance report", subject: "Service performance", language: "en-GB", fonts,
});
const fromSpecs = specToPDF([{ spec: spec1, buffers: buffers1 }, spec2], { pageSize: "Letter" });
```

```python
pdf_bytes = hg.to_pdf([latency, throughput, errors], page_size="A4", orientation="landscape",
                      margin=36, title="Performance report", language="en-GB")
hg.save([latency, throughput], "report.pdf", page_size="A4")
chart.save("page.pdf", page_size="Letter", margin=36, title="Report")
```

| Setting (Python) | Does |
| --- | --- |
| `pageSize` (`page_size`) | `"A4"` or `"Letter"`: portrait, 36 pt margin, each chart scaled uniformly to fit and centered. Without it, each page is its chart's size at 0.75 pt per CSS pixel. |
| `orientation` | `"landscape"` rotates a named paper size. |
| `margin` | Uniform, in points (72 per inch). |
| `title`, `subject` | Document metadata; for one chart, its title and description by default. |
| `language` | Document language; by default the summaries': `"en"`, or the charts' `locale` where their [`messages`](messages.md) give `chartSummary`. |
| `fonts`, `fallback`, `missingGlyph` (`missing_glyph`) | [Fonts](#fonts) for the document, subset once across pages. |

- For several views with captions on one page, use
  [subplots](layout.md#subplots) and panel titles.
- PDFs are tagged with one Figure per chart (see
  [Accessibility](accessibility.md#static-output)).
- Output is deterministic: no creation date or random file id.

## Fonts

Without `fonts`, a browser chart measures with its canvas in the page's
fonts, static SVG estimates widths from Helvetica, and PDF uses Helvetica,
Times, or Courier with Windows-1252 (other characters print as "?"). For
the same layout in every output, and Unicode in PDF, prepare static
OpenType fonts whose families match the theme's font and give them to the
chart and its exports.

Both measurers are exported from `herceg`, so text laid out beside a
chart (an outer title, notes around a saved picture) is measured as the
chart's own is. `measurer(document)` is what charts in that document
measure with; SVG from options in a browser breaks and fits text as the
page's charts do with `renderToSVG(options, { measureText:
measurer(document) })`. It keeps the widths it measured. Faces that load
on the page make it anew, and the page's charts lay out again: take it
when measuring. `estimateText` is the Helvetica estimate static SVG and snapshots use by default. Each
is a `MeasureText`, `(text, font) => width` in CSS pixels for a CSS
`font` such as `"600 15px system-ui"`. Python's exports measure in the
engine they run, so it has neither.

```ts
import { estimateText, measurer, renderToSVG } from "herceg";

const svg = renderToSVG(options, { measureText: measurer(document) });
const width = measurer(document)("Saved on 10 December", "12px system-ui");
const estimated = estimateText("Saved on 10 December", "12px system-ui");
```

```ts
import { prepareFonts } from "herceg/fonts";

const fonts = prepareFonts([
  { family: "Inter", data: regularBytes }, // Uint8Array or Node Buffer
  { family: "Inter", weight: "bold", data: boldBytes },
  { family: "Symbols", data: symbolBytes },
]);
const theme = { style: { text: { font: '"Inter", Symbols, sans-serif' } } };
const chart = createChart(element, { ...options, theme, fonts }); // measured and drawn with them
const pdf = renderToPDF(chart); // embeds subsets of the chart's fonts
const fromSpec = specToPDF({ spec, buffers }, { fonts, missingGlyph: "?" });
```

```python
from pathlib import Path

theme = hg.Theme(style=hg.Style(text=hg.TextStyle(font="Inter, Symbols")))
fonts = {
    "Inter": {"normal": Path("Inter-Regular.ttf"), "bold": Path("Inter-Bold.ttf")},
    "Symbols": Path("Symbols.ttf").read_bytes(),
}
chart.to_pdf(fonts=fonts, fallback=["Symbols"])
chart.to_png(fonts=fonts, dpi=192)
```

| Output | With fonts |
| --- | --- |
| Browser chart | Measures with them where they cover the text; registers the faces with the page once. `chart.loading` waits for them. |
| SVG | Names the families; viewers need the fonts installed. |
| PNG (`toPNG`) | Embeds the faces in the SVG it draws. Python loads them into resvg. |
| PDF | Embeds subsets of the faces used (TrueType outlines only). |

- **Faces.** Static TrueType (`glyf`) fonts work everywhere; CFF outlines
  (most `.otf`) work except in PDF, which refuses them. WOFF, collections,
  and variable fonts are refused. `weight` is `"normal"` or `"bold"`; a
  missing weight uses the other face, without synthetic bold. Fonts over
  32 MiB and more than 64 faces are refused.
- **Coverage.** Text is set in the family list's faces in order, a
  grapheme cluster per face, unkerned and without ligatures. Every export
  refuses text the fonts do not cover, naming the character; PDF can fall
  back to `fallback` families or replace it with `missingGlyph`. Text
  Herceg shortens (wrapped titles, fitted labels) ends with "…", or with
  "..." where the fonts have no ellipsis.
- **Scripts.** Embedded text admits Latin, Greek, Cyrillic, Armenian,
  Georgian, Han, kana, precomposed Hangul, and common punctuation and
  symbols ([exact allowlist](../architecture/export.md#text-admission)).
  Other scripts, emoji sequences, joiners, and text needing shaping are
  refused; export such labels without `fonts`.
- **Pages.** A page has one face per family and weight: charts giving one
  family different files are refused.
- Fonts are export options, never part of a spec, and are not loaded from
  CSS, installed fonts, or URLs. Their bytes are read, not copied, so they
  must not change afterward.
- Right-to-left scripts: titles, labels, legends, and tooltips read in the
  direction of their first letter, line by line, in SVG and images as on
  the page. Charts themselves are laid out left to right, on right-to-left
  pages too.
- PDF pages are white paper: dark themes need a background color. Colors
  must be hex, `rgb()`, `hsl()`, or CSS names. Readers that ignore
  replacement text (macOS Preview) read halos of labels twice.
- Canvas-drawn mark labels keep ligatures in Firefox and Safari (and
  kerning in Safari), so they can be slightly narrower than measured; SVG
  text, guides, and exports are drawn as measured.
- A mounted chart's PDF keeps the layout it shows, measured in the page's
  fonts, leaders included, and draws its text in PDF's: text without
  supplied fonts can stand a pixel or two from where a leader meets it.
  A PDF from options lays labels out in PDF's own fonts.

## Server rendering

`renderToSnapshot(options, env)` renders a chart without a DOM. The page
shows it before any script runs, and `hydrateChart` takes it over in the
browser without drawing again, so nothing flashes or reflows.

```ts
import { hydrateChart, renderToSnapshot } from "herceg";

// Server: the same options the browser's chart gets.
const initial = renderToSnapshot(options, { width: 640, height: 320, idPrefix: "latency" });
// Send initial.html in the page and initial (JSON) as page data.

// Browser, with initial.html inside host:
const chart = hydrateChart(host, options, initial);
```

```python
snapshot = chart.to_snapshot(id_prefix="latency")
```

| `env` option | Does |
| --- | --- |
| `width`, `height` | The layout size, kept until the host's size differs. |
| `idPrefix` | Starts every id in the markup (`[A-Za-z][\w-]*`), so server and browser agree. |
| `fonts` | Fonts to measure with (Helvetica estimates by default); the browser's chart must get the same. |
| `locale`, `timeZone` | Used where options set none: `"en-US"` and `"UTC"` by default. `"local"` is refused. Set them in the options instead, so that the browser's chart writes alike once it draws afresh ([Frameworks](frameworks.md#server-rendering)). |

- The snapshot is plain JSON: `html`, its size, ids, locale, time zone, how
  it measured text, `state`, and the herceg `release` that wrote it, the
  only one that hydrates it. Send it as other page data (frameworks
  serialize it safely); written into a `<script>` by hand, escape every `<`
  as `\u003c` (`JSON.stringify(snapshot).replaceAll("<", "\\u003c")`), or
  a category named `</script>` ends the script.
- The same options and environment give the same markup. Hydration keeps
  nodes that would be drawn the same and redraws only what differs.
  Markup the snapshot does not describe, fonts other than those it measured
  with, and a snapshot of another release are refused with a
  `ChartError` (`load-failed`, at `initial` or `fonts`): `hydrateChart`
  throws it and leaves the markup as it is. `hydration(snapshot)`, as the
  adapters take it, reports it as the chart's other errors (its
  `hydrate(host, options)`, called with no `onError`, to the console) and
  mounts the chart afresh in the markup's place.
- Canvas charts swap the server's SVG for their canvas in the same task;
  GPU charts keep the markup until they draw.
- A legend entry clicked before the chart's first frame is reported as a
  click on the entry the markup shows, once the chart's interaction code
  has loaded, even if a listener has taken the legend away since.
- Specs: `specToSnapshot(spec, buffers, env)` (`herceg/spec`), hydrated
  with `hydrateChart(host, loadSpec(spec, buffers).config, initial)`.
- Adapters take the snapshot as `initial={hydration(snapshot)}` (see
  [Frameworks](frameworks.md#server-rendering)).
- The markup lays the chart out with style attributes. Under a content
  security policy that refuses them, the chart shows unsized, its legend
  under it, until `hydrateChart` takes it over and lays it out as without
  the policy ([Content security policies](getting-started.md#content-security-policies)).

## Charts from specs

A spec is a chart as JSON plus binary buffers: what Python writes, and
what any language can. `herceg/spec` loads and exports them.

```ts
import { createChart } from "herceg";
import { chartFromSpec, loadSpec, specToSVG, validateSpec } from "herceg/spec";

chartFromSpec(element, spec, buffers); // buffers: ArrayBuffers for binary columns
const svg = specToSVG(spec, buffers);

const value: unknown = await response.json();
validateSpec(value); // narrows to ChartSpec, or throws naming the property
const { config, stores, unknown } = loadSpec(value);
createChart(element, config);
```

```python
spec, buffers = chart.to_spec()
```

- **Columns** are JSON arrays, `{ type: "time", values }`, binary columns
  (`{ type: "number" | "time", dtype: "float64" | "float32" | "int32" | ...,
  buffer: <index> }`), dictionary categories (`{ type: "category", codes,
  dictionary }`), or geometries (coordinates and offsets as buffers). A
  table with `"matrix": { "x": "lon", "y": "lat" }` holds a grid's
  coordinates once each.
- **Marks** are the same objects as a TypeScript mark's `spec`, with `data`
  naming their table. A mark's `spec` is frozen: to change a mark, build a
  new one and `update({ marks })`.
- **State options** (`selection`, `viewport`, `visibility`, `drillRoot`)
  give the chart's [first state](interaction.md#chart-state).
- **Row selections** are bindings with `data` naming the table:
  `{ "data": "trips", "channel": "focus", "events": ["brush", "click"] }`,
  optionally with a starting `selection` (a condition, or rows by
  position). `loadSpec` makes a store per bound table (returned in
  `stores`), or takes `{ tables, stores }` so several specs share rows and
  selections.
- **Checking.** Errors name the property, what was expected, and what was
  received (`marks[2].inner: expected "box", "quartiles", or "none";
  received "quart"`). Unknown properties are refused with the closest
  name; `{ unknown: "warn" }` or `"ignore"` loads the rest.
- **Version.** Specs carry `version: 1` (`SPEC_VERSION`), the default when
  left out. A later version is refused in every mode (`unsupported`, at
  `version`), naming the version the spec needs and the release reading it:
  `version: the spec is version 2, written by herceg 0.4.0 (python), and
  herceg 0.1.0 reads version 1; upgrade herceg to a release that reads
  version 2`. `generator` (`{ name, version, language }`, which Python
  writes) names the writer there, and `$schema` names an editor's schema;
  neither changes the chart. Specs stay readable by every later release:
  see [Compatibility](../compatibility.md#specs).
- `carryNodePositions(old, new)` keeps a network's node positions when a
  changed spec replaces a chart
  ([Networks](hierarchy-and-flow.md#networks)).

## Schema and capabilities for editors

Products that build charts from forms, or offer the marks that can do
something (be clicked, drill, take a selection), read two JSON files the
package publishes beside its code. No bundle includes them.

- `herceg/spec.schema.json` is a [JSON Schema](https://json-schema.org)
  (draft 2020-12) of the spec: `ChartSpec` and every option it reaches,
  generated from the spec's TypeScript types. Each option has a `title`
  made from its name, the `description` its documentation gives, its type
  and choices (`enum`, `const`; `examples` of an open string's usual
  values, a pattern, an interval, or a time), its `default` where the
  engine has one, and its bounds (`minimum`, `exclusiveMinimum`,
  `maximum`, `minItems`, `maxItems`; `integer` types; a `pattern` for
  dates and times of day). Objects take no other names, as `validateSpec` refuses them;
  marks are an `anyOf` of their forms, each with its `type`. Python
  returns the same schema from `hg.spec_schema()`, a dict, without a
  JSON Schema package.
- `herceg/capabilities.json` is the [capability matrix](../capabilities.md)
  of the marks: each row's state of every capability (works, unproved,
  refused with the error and what works instead, or not applicable with
  the reason), and what each row `emits`, the chart events its proved
  capabilities report (`click`, `select`, `rowSelection`, `pin`,
  `drill`, `itemMove`, `hover`, `viewport`), and `consumes`, the spec
  options through which it takes something in: another view's row
  selection (`rowSelection`), a synced cursor, view, or selection
  (`interaction.sync`), values that animate as they change
  (`animation.values`), and a renderer (`renderer`). Each capability has
  its `direction`, the `events` its tests observe, and the `options`
  that ask for it.

```ts
import Ajv2020 from "ajv/dist/2020.js"; // or any draft 2020-12 validator
import capabilities from "herceg/capabilities.json" with { type: "json" };
import schema from "herceg/spec.schema.json" with { type: "json" };
import { validateSpec } from "herceg/spec";

const check = new Ajv2020({ allErrors: true, strict: false }).compile(schema);
if (!check(draft)) showFieldErrors(check.errors); // as the user types
validateSpec(draft); // then the engine's checks, which say more (below)

const drills = Object.entries(capabilities.marks)
  .filter(([, row]) => row.emits.includes("drill"))
  .map(([name]) => name); // ["treemap", "sunburst"]
```

```python
schema = hg.spec_schema()  # validate with jsonschema, or any draft 2020-12 validator
```

`validateSpec` and `loadSpec` also check what a JSON Schema cannot say,
listed in the schema's own description too:

- Fields name columns of the table an option reads, of the kind it needs: numbers, times, categories, or geometry (dodged, jittered, and swarmed points, dodged lines, packed and dodged segments, and widths as shares of a band need a category position; a tree's color is a field of its path; tooltips of items that summarize rows read the fields those items group by), and the values a channel takes as they are (a scale of type identity) are what the channel takes.
- A string that may be a field or a constant (a color, a shape) names exactly one of them: a field of the table, or a color or shape that is no field.
- A mark's stack.groupBy, encode.color.seriesPart, seriesPart name parts, and pairNames read the pairs of several value fields and a series field, and need both (pairNames name pairs of the mark's own value fields); what is read once per series (a style map's field, a legend entry's field) does not change within one.
- Names refer to what the spec declares: a mark's data, a derived table's source, and a table's origin to a table of data (which a mark of a spec of several tables names); a panel to one of panels; a scale to x, y, yRight, or one of scales, of the kind the option needs; a mark to a mark's id, and a legend's include and exclude to a channel the mark draws a key or entries by; a colorbar to a color scale of the chart's marks; a view's or visibility's axis and panels to the chart's; a buffer to one delivered with the spec.
- Rules and regions at a field's thresholds need the chart's fields to give that field thresholds, in a table the chart's marks read.
- Tables hold what their columns' types say, and what counts their rows agrees with them: columns are of one length; times are epoch milliseconds or ISO 8601 times, a column's all instants or all without a zone; category codes lie within their dictionary; geometry is nested as GeoArrow nests it (offsets start at 0, ascend, and end at the count of what they divide), at longitudes within ±540 and latitudes within ±90 degrees; a selection's rows are positions among its table's; and a dendrogram labels one leaf more than it has merges.
- A layout's cells lie within its rows and columns and do not overlap, and every panel is placed once.
- A log color ramp's colorDomain, colorMidpoint, and a contour's thresholds are above zero, and its color field holds numbers.
- Ranges ascend (domains, colorDomain, radiusRange, a view's extent, a gauge's and a field display's min and max, a fit box's south and north, a time break's from and to, a value mapping's between), as do bin edges, thresholds, and a gauge's bands within its range.
- Options of a kind of chart need its marks: projection geographic marks; z, camera, and boxAspect 3D marks, whose box takes no zIndex or padding, and whose axes take a count of ticks, Intl formats, and categories in a listed order, not the rows'; drillRoot a tree; a chart's or a panel's drag a graph.
- Options that go together or exclude each other beyond the forms here: text at a place or following a mark, once; a radar's category and value, or its fields; a funnel's color only its category; dodging with neither bands nor stacks; a contour's lines or bands, and two thresholds a band; a band's labels along one of its edges; itemKey with data; a rule in the legend with a label; a dragged rule at a value; a graph's node fields, and the fields its nodeTooltip reads, with a nodes table, and what its nodes' links bring in and take out in a directed one; color options of a map with a number color field; a facet's field, or row and column; an operation's field; a range's two ends (an area's, an error bar's) placed alike; a segment's x or y a pair of fields, from one place to another; a label's leader only where labels move (overlap "move"); points' outline (stroke, strokeWidth) of one value; an option given once, not also through encode; series' names (series: true) only for channels that read them; a list of channels' entries only up to the first that always gives an output; a series label's attachment, side, and edge only where it does not follow its series; several value fields only along the mark's direction (several x fields with orient "y"); a label's content that writes its value or names its series only where the label has one; an axis' side along its axis (top or bottom for x, left or right for y), once among the guides and the short form's place; a stack's inside-out order only for shares or a stream; a rule's labels outside the plot only at its start or end, and their room only where the rule is horizontal; ticks' fiscal years only by months or years, and their anchor only by elapsed time; a clickable rule's table only with where, and only a network's, whose where needs one; a histogram's shrink and outline only for bars. A legend chooses either room or maxShare. A label's overlapGroup needs a nonempty name.
- Colors are CSS colors (hex, rgb(), hsl(), var(), or names), a colors option names a known scheme, and color ramps (a theme's sequential and diverging, a scale's range of colors) are hex or rgb() colors, or "transparent"; a surface's are opaque.
- Conditions (filter, where) give true or false, and each operator takes the number and kinds of operands it reads (["field", name], numbers for "+"). The bucket operator takes a calendar unit, such as "day".
- A scale of scales named other than x, y, or yRight gives its type. Its axis guide needs a place.
- A mark's axis names a value axis the chart has: "left", "right", or a name of its yAxes. Those names are their own (not x, y, yRight, y_right, left, or right, not declared twice, and no scale's of scales), subplots' yAxes name declared ones, one value axis of a panel draws its grid lines, and a chart of layout marks (pies, trees, networks) has no yAxes. A mark using a named value axis as its y scale also names it in axis.
- locale is a language tag, and timeZone a time zone, the JavaScript engine knows, and Intl's options (digits, currencies, units, calendars, numbering systems) are what its Intl takes.
- A message holds each place its English text has ({name}, {count}), and no other.
- Number patterns (",.2f") and time intervals ("6 hours") are written as herceg reads them; a break's dates ("YYYY-MM-DD") are days of the calendar, "24:00" ends its hours but starts none, and its weekdays and hours leave time to show (not every day, not a span of no time or of a whole day).
- Options of a kind of value need values of that kind, which the data decides: times (time formats and intervals, a finest calendar unit, breaks and seams, and a line's gaps and breaks of time) a time axis, and numbers (number formats, steps, a finest step, and tick values) a linear one, or a tree's labels, which write numbers.
- Charts are large enough for what they hold: a scale's padding in pixels leaves room in its plot, an axis' room holds its tick marks, a facet's panels and a layout's tracks fit its chart, and static exports (SVG, PNG, PDF) lay out at most 16384 pixels a side and draw no selection.
- A position scale's domain lists categories on an axis of categories alone, and gives two ends on the others: herceg refuses categories on an axis of numbers or times (marks placing numbers there, a heatmap banding numbers, a 3D chart's z, a scale of the chart's own, which gives its type), two ends on an axis of categories, and subplots listing the same categories in two orders; and the rows' order (order: "rows") is the band order as a listed domain is, so herceg refuses both on one axis, or one on x and the other on scales.x. A waterfall carries its balances in chart band order, so its position axis refuses rows order in panels with scales of their own.
- A hexbin's grid fits: its bins make at most 32,768 candidate cells ((x + 1)(y + 1) + x y), and its extent is one numbers can split into hexagons, reaching no number too large to hold, with corners numbers keep apart.
- A basemap's addresses (its tiles, darkTiles, and attribution url) are http:// or https:// addresses with a host, or paths starting with one /, without credentials, spaces, control characters, backslashes, or #; tile addresses hold {z}, {x}, and {y}, and subdomains are given exactly when a tile address starts its host with {s}. Tiles need a map layer in Web Mercator, nonblank credit text, a maxZoom at least as large as minZoom, and a fitMaxZoom between the two.

The schema is stricter than `validateSpec` in five places, where it
refuses what the engine takes:

- A 2D histogram's axis: its type has none, and validateSpec takes "left", where it draws anyway.
- Intl's options, which herceg hands to Intl as given: the schema takes the values their TypeScript types name, while herceg checks only their kind, and a format leaves out what it does not read (a date's options in a number's).
- A 3D mark's zIndex of 0, the default, which its type leaves out and validateSpec takes.
- An expression's operators, which herceg checks as it draws: where a mark does not read the option holding the expression (a region's encode.color beside its fill), it takes an operator the schema does not name. Static exports also leave the where expressions of clickable rules to the interactive chart.

Both files are generated in herceg's repository and tested: the schema
against `validateSpec`, on every spec of the tests, the specs these
guides give, Python's specs, and each option given every kind of value;
the capabilities by the tests the matrix names.

## Payloads and page fragments

`herceg/web` moves charts between a server and a page.

```ts
import { encodePayload, loadPayload, observe } from "herceg/web";

const bytes = encodePayload(spec, buffers); // on a server
const options = await loadPayload("/charts/latency.bin", { signal });
createChart(element, options); // or <Chart {...options} /> in an adapter
observe(); // mounts every [data-herceg] fragment, now and later
```

**Payload format.** A little-endian uint32 header length; the UTF-8 JSON
header `{ protocol: 1, kind: "chart", spec, buffers }` (each buffer's
`[offset, length]`); padding to 8 bytes; then the buffers, each 8-byte
aligned so typed arrays view them in place. `protocol` versions the payload
apart from the spec. `loadPayload` rejects anything else with a
`ChartError` (`load-failed`) before viewing it, naming the problem (a page
answering instead, a byte range past the end, an unknown protocol).

**Fragments** are elements with `data-herceg` holding a payload in a
`<template data-herceg-payload>` (base64 buffers) or naming one in
`data-herceg-src`. Python's `herceg.web.fragment` writes them
([Web pages](python/output.md#web-pages)).

| Function | Does |
| --- | --- |
| `observe(root?)` | Mounts every fragment in `root` and those inserted later (an HTMX swap), unmounts removed ones, keeps moved ones; returns a function that stops. |
| `mount(element, { src? })` | Mounts one; resolves with its chart after the first frame. |
| `unmount(element)` | Destroys its chart and aborts a fetch. |
| `getChart(element)` | Its chart. |

Importing `herceg/web` changes nothing until one of these is called.

**What a page downloads.** `herceg/web` carries the spec loader with the
series and annotation marks: line, area, bar, point, rule, region, text,
error bars, candlesticks, and rugs. The code of other marks loads as a spec
names them, by family: segments (with custom marks' code), distributions,
matrices (heatmaps, contours, dendrograms), layouts (pie to Sankey),
networks, maps, and 3D; so does the code of facets and subplots, navigators,
time breaks, tables made from other tables (`source`), row selections, and
the lineage reader for bindings of a table the marks' tables come from.
`mount` and `loadPayload` check the spec first, then import what it needs,
each family once per page, and resolve once it is in. Bundle the application
with code splitting, as Vite, Rollup, esbuild (`splitting: true`), and
webpack do for dynamic imports, and serve every chunk: a chunk that does not
load fails the charts needing it with a `load-failed` error (`payload: the
code of "contour" marks could not load (...); check that the page serves
every file of herceg's assets`), and the next chart tries again.
`herceg/spec`'s `chartFromSpec` and `loadSpec` carry every mark and stay
synchronous. [Bundling an application](getting-started.md#bundling-an-application)
says how the files of charts written in TypeScript load.

Fragments report through DOM events that bubble and cross shadow roots
(typed in `HercegEventMap`), with JSON details:

| Event | Detail |
| --- | --- |
| `herceg:ready` | `{ id }` |
| `herceg:error` | `{ id, error }`; `preventDefault()` keeps it out of the console |
| `herceg:click` | `{ id, panel?, pointer, target, inspection, cause, revision }`: an input event ([Events](interaction.md#events)), its axis values in `pointer.time` and an axis label's in `target.time` marked as times |
| `herceg:select` | `{ id, owner, selection, phase, cause, revision, basis }`, once a selection is committed (not while a brush moves): a brush's (`kind: "brush"`, ranges as below) or items or series by their keys |
| `herceg:viewport` | `{ id, viewRevision, revision, cause, panel?, scales, views }` |
| `herceg:edge` | `{ id, scale, instance, time, panels, side, domain, bound, cause }` |
| `herceg:rowselection` | `{ id, data, channel, selection, cause, revision }` |
| `herceg:visibility` | `{ id, hidden, cause, revision, panels? }` |

Ranges are numbers (epoch ms on time scales) or labels on category axes;
causes and revisions are as the chart's events give them
([Events](interaction.md#events)). `viewportStatePayload(chart)` and
`restoreViewportState(chart, state)` carry the views a chart shows to one
mounted in its place. Payloads carry
charts only; grids have no spec.

## Grids

A grid exports the rows it shows as CSV or TSV (`exportGrid(model)` from
`herceg/grid`, a UTF-8 `Blob`): their text or raw values, titles with
their headings as the header, the totals row, and formulas escaped for
spreadsheets, in chunks that yield to the page; Ctrl+C copies selected
rows or the focused cell as TSV. See [Export and
copy](grids.md#export-and-copy).
