# Large data and streaming

Herceg shows all of the data by default. Lines, areas, heatmaps, and
candlesticks are reduced to what the plot's pixels can show, so what they
draw follows the plot's size rather than the row count (reducing still
reads the rows in view, unless an index answers); points are all drawn,
so their cost grows with the points in view, and large point series go to
the GPU. This guide covers how renderers are chosen, what
level of detail does, when the GPU draws, and how to keep streaming charts
fast.

- [Renderers](#renderers)
- [Lines and areas: level of detail](#lines-and-areas-level-of-detail)
- [Points: canvas and WebGL](#points-canvas-and-webgl)
- [Heatmaps, histograms, candlesticks, bars](#heatmaps-histograms-candlesticks-bars)
- [Streaming](#streaming)
- [Many charts on a page](#many-charts-on-a-page)
- [Limits](#limits)

## Renderers

| `renderer` | Draws marks in |
| --- | --- |
| `"auto"` (default) | SVG until a scene draws more than 4,000 points (line vertices, bars, points, or heatmap cells, after level of detail, and labels and rules, one each), Canvas from then on, back to SVG below 2,000. In a chart that draws no text among its marks, a heatmap's cell (columns x rows, as drawn) counts as four: a heatmap alone is on Canvas over 1,000 cells, back in SVG below 500. |
| `"svg"` | SVG always. |
| `"canvas"` | Canvas always; axes, labels, and the legend stay SVG and HTML. |

SVG keeps small charts crisp and cheap in memory (no canvas backing
store). The count depends on width and device pixel ratio: a dense line at
800 px stays in SVG at DPR 1 and moves to Canvas at DPR 2.

The browser's find, text selection, and copy reach marks' labels in SVG,
not on Canvas; the look, tooltips, clicks, and keyboard are the same in
both. A chart with labels that redraws often is faster on Canvas from a few
hundred labels or rules: `renderer: "canvas"`. Give `renderer: "svg"` where
readers search or copy more than 4,000.

Where the browser gives a chart's canvas no 2D context, as with too many
canvases on a page, the chart reports `"render-failed"`
([When a chart cannot draw](getting-started.md#when-a-chart-cannot-draw));
`renderer: "svg"` draws without a canvas, except heatmaps and 2D histograms
with more than 4,096 cells in view, whose image a canvas encodes: show fewer
cells there.

`renderer` does not choose the GPU. In the browser, point series and maps'
point layers of more than 10,000 points (with a series field, in all), networks of 50,000 work units or more (a node counting one
and a link a twentieth: 40,000 nodes with 200,000 links), and standalone 3D
charts of 20,000 points, 10,000 surface cells, or 20,000 line segments, are
drawn with WebGL2, loaded the first time a chart needs it. Meanwhile Canvas
draws networks and points, but not 3D charts of these sizes, nor the points
of a chart, on axes or maps, that leaves 200,000 or more to WebGL: they
appear once it has loaded, or on the canvas after three seconds, so that
drawing them does not hold up the page. The axes, legend, and title are there
from the start, and points, once shown, stay. `chart.render()` draws the
points now, for code that reads the canvas next, and so does printing;
exports always have them. Once the page has loaded it, later charts use it
from their first frame. Without WebGL2 or a GPU to run it, after a lost
context, with `renderer: "svg"`, and in exports, the CPU draws them. Canvas takes longer
than the GPU for 5,000 points already, but up to 10,000 may move as their
values change. The network threshold is the first size at which the GPU measured as
fast as Canvas or faster in every case of the network benchmark; networks
also draw on Canvas where the GPU would draw them otherwise than Canvas
does, such as links of one stroke running along each other
([GPU networks](../architecture/rendering.md#gpu-networks)).

```ts
const chart = createChart(element, { marks: [point(cloud, { x: "x", y: "y" })] });
await chart.loading; // settles once the WebGL painter has drawn the points
```

## Lines and areas: level of detail

Lines and areas over sorted x are reduced before drawing (M4): within each
device-pixel column, only the first, lowest, highest, and last points of an
unbroken run are kept. A million-point series draws as a few thousand
points and keeps every column's extremes, so peaks never disappear.

- Reduction runs every frame over the rows in view, so zooming in shows
  more detail without any setting.
- Whole columns and long-format series of 4,096 points or more keep a
  min/max index, so zooming into ten million points takes about 1.5 ms.
- Missing values split a line into runs reduced separately: data with very
  many gaps reduces less.
- Dash patterns can shift slightly, since intermediate points are removed.
- On a time axis with breaks, columns are columns of time shown.
- Unsorted x is drawn point by point, without reduction.

How the reduction and indexes work is in
[architecture: level of detail](../architecture/data.md#level-of-detail).

## Points: canvas and WebGL

| Points per series | Drawn |
| --- | --- |
| Under 4,000 drawn points in the chart | SVG (with `renderer: "auto"`) |
| Up to 10,000 | Canvas |
| More than 10,000, or fewer where a mark's series have that many together and 200 each on average | WebGL2 (one shared context per page), placed on the GPU so zooming and panning only change shader uniforms |

Shapes, sizes, colors, and opacities by field, translucent fills, outlines, and
selections draw on the GPU too, as do points on category axes, dodged and
jittered, and the points of maps, in facets and over street maps.

- `sampling: "pixel"` draws opaque points whose centers land on the same
  device pixel once (above 4,096 points per series): faster for dense
  scatter plots, but it can drop subpixel edge coverage.
- Tooltips find the nearest point through a spatial grid index, on every
  renderer.
- Swarms, points on a time axis with breaks, and shapes other than circles
  of a radius past 16 device pixels, or with an outline nearly twice as wide
  as the smallest one's radius, are drawn on the CPU.

## Heatmaps, histograms, candlesticks, bars

| Mark | Bounded by |
| --- | --- |
| Heatmaps, 2D histograms | One image of at most the plot's device pixels, whatever the number of cells. Cells smaller than a pixel are averaged (`sampling: { reduce: "max" }` or `"min"` keeps extremes). |
| Contours | Traced once per grid and projected again as the view moves; every traced vertex in view is drawn, so a noisy field draws millions at an overview. |
| Histograms | At most a thousand bars; bins are counted, values not kept. |
| Hexagonal bins | At most 32,768 hexagons, whatever the number of rows. Rows are classified once (appends classify only theirs), and hover and zoom read none; each hexagon's list of rows costs 4 bytes a row. |
| Candlesticks, OHLC | With more candles than pixel columns, one candle per column: first open, last close, highest high, lowest low. |
| Bars on a number or time axis | Unstacked bars too crowded to stand apart are drawn in columns, a lane per side-by-side bar at least a CSS and a device pixel wide: from zero to the column's nearest end, then lighter to its farthest, on each side of zero. A million sorted positions take about 3 ms an append where columns hold bars on one side of zero; other columns, stacks, and unsorted positions read every row ([crowded positions](marks.md#bars)). |

## Streaming

Tables change in place (see [Changing data](data.md#changing-data-and-streaming)),
and charts redraw once per animation frame however many changes arrived.

```ts
const live = table({ time: time([]), cpu: [] as number[] }, { maxRows: 3_000 });
const chart = createChart(element, { marks: [line(live, { x: "time", y: "cpu" })] });
setInterval(() => live.append({ time: [Date.now()], cpu: [readCpu()] }), 100);
```

What stays incremental as rows arrive and leave a rolling window:

- min/max indexes of whole columns and of long-format series;
- grouping of long-format rows by series;
- stacks of fields, bars stacked by series, and areas stacked by series
  (input-order zero, fill, and center offsets; `"wiggle"` and
  `order: "inside-out"` recompute the window);
- GPU point uploads, which write only new points;
- derived tables of filters, calculations, and fixed bins; row views; row
  groups; pivots;
- late rows of an [ordered table](data.md#rows-that-arrive-late): min/max
  indexes, series grouping, and areas stacked by series redo the rows from
  the first one a merge moved.

A million-point rolling window takes about 1.0 ms per 10,000-point tick in
Chrome, and a 15-series, 3,000-point line chart about 0.8 ms per tick (see
[Streaming results](../comparison.md#streaming)).

Areas stacked by a series field keep an edge for every layer at every x any
layer has: 16 bytes per layer and x, plus 16 per row. Series with few x
positions in common cost more than their rows.

## Many charts on a page

- All charts share one animation-frame loop, so a dashboard redraws once
  per frame.
- After the first frame, charts outside the viewport wait to draw
  scheduled changes until they scroll into view or the page prints. When a
  dialog covers a chart, call `chart.setCovered(true)` to apply the same
  rule. Call `chart.setCovered(false)` when the dialog closes. The chart
  draws the latest state once it is both uncovered and in view.
  [Street maps](maps.md#street-maps) also pause new tile requests while
  covered, offscreen or in a hidden document.
- Charts reading one table share its storage and indexes; nothing is
  copied per chart.
- Each chart loads its interaction code right after its first frame, so a
  page of charts shows before any of it arrives.
- A page with very many elements of its own slows every chart on it: when
  anything moves, a tooltip included, Chrome goes through all it paints in the same
  stacking context. Give a long table or list beside charts
  `isolation: isolate`: with 20,000 cells below a chart, a hover took
  5 ms of the main thread without it and 0.2 ms with it.

## Limits

- Lines whose x does not ascend are not reduced.
- The SVG and Canvas threshold has not been tuned with benchmarks (the GPU's
  are measured).
- Areas stacked by series with little x overlap use more memory than their
  rows (above).
- Geometry is stored as single-precision pixel coordinates: zoomed to a
  millionth of the data's range or less (neighboring points more than about
  10^7 pixels outside the plot), lines between them can be visibly
  displaced.
- Chrome shows nothing of an SVG path of over 16 MiB. A series of more than
  about 450,000 bars, 1.8 million area points, or as many points of an
  unbroken line is missing there from SVG and PNG exports and from charts
  drawn with `renderer: "svg"`; so are 900,000 translucent segments, or
  opaque ones in `chart.toSVG()`, which `renderToSVG` cuts into several
  paths. Canvases draw them all.
- On canvases in Chrome, filled series past that size take seconds to draw
  (500,000 regions: 1.4 s at 800 by 400, 3.3 s at 3840 by 2160). A dashed
  line of more than 1.8 million points without a gap is missing, and so are
  the edges of a network of over 900,000 where there is no WebGL.
- Chrome's PDF viewer leaves out the end of a path that crosses millions of
  pixels: some 70,000 bars or regions, 45,000 translucent error bars, or a
  dense area of thousands of gaps. Draw error bars opaque, or export PNG or
  SVG.
- Firefox strokes canvas lines wider than one device pixel slowly, so dense
  contour fields take seconds to draw first there: the lines of a 1000²
  noise field at 10 levels (7.5 million points in about 850,000 lines,
  2 px wide) take 5.6 s, 4.2 s of it stroking, against 0.74 s in Chrome
  and 1.2 s in WebKit. Lines 1 px wide or thinner stroke there in 0.3 s.
- Networks on the GPU are bound by the GPU at their largest: at 50,000
  nodes and 200,000 links it spends about 17 ms a frame at a pixel ratio of
  2, so the GPU finishes fewer than 60 frames a second there, though each
  frame's main-thread work is 2 to 12 ms.
- On an otherwise idle machine, a GPU-drawn network's light frames take
  several times the main-thread work they take while another process
  keeps a core busy (8 to 12 ms against 2 at 50,000 nodes). A lower CPU
  clock for light frames would explain it, but that is not confirmed
  ([benchmark methodology](../../benchmarks/README.md)).
- Network performance, Canvas and GPU, has been measured in Chrome only.
- In 2D charts the GPU draws only large sets of points and large networks
  (their links and nodes; labels stay on the canvas); lines, areas, bars,
  heatmaps, and contours use Canvas or SVG. Standalone 3D charts of 20,000 faces or
  more draw their points, lines, and surfaces on the GPU
  ([3D charts](three-dimensional.md#rendering-gpu-and-cpu)).
