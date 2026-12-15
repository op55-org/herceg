# Comparison with other chart libraries

Herceg compared with Apache ECharts, TanStack Charts, Chart.js, and Plotly,
with uPlot measured as a reference for fast time-series rendering, and
TanStack Table, AG Grid, and Glide Data Grid for grids. Strengths and
weaknesses are both recorded; where another library wins, the tables say
so.

Each entry is one of:

- **Measured**: produced by the benchmark suite in `benchmarks/`, with raw
  data in `benchmarks/results/*.json` and methodology in
  [benchmarks/README.md](../benchmarks/README.md).
- **Documented**: taken from the library's official documentation, not
  measured here.
- **Not implemented** or **not measured**: stated as such.

Measurements come from one machine, mostly in Chrome, with the browser
suite repeated in [WebKit and Firefox](#other-browsers). They describe
relative behavior under the stated configuration, not universal speedups.
Result tables between `results:` markers are written by `npm run
bench:report`.

- [Summary](#summary)
- [Environment](#environment)
- [Bundle size](#bundle-size)
- [Page startup](#page-startup), [Initial render](#initial-render), [Full data replacement](#full-data-replacement), [Streaming](#streaming)
- [Interaction](#interaction), [Linked selections](#linked-selections), [Dashboard](#dashboard), [Memory](#memory)
- [3D charts](#3d-charts), [Networks](#networks), [Grids](#grids)
- [React integration](#react-integration), [Statistical charts](#statistical-charts)
- [Common tasks](#common-tasks)
- [Other browsers](#other-browsers)
- [Findings](#findings)

## Summary

Herceg draws every chart family in its [guides](README.md); uPlot has no
bar, scatter, or heatmap comparable to the scenarios and Chart.js no
built-in heatmap, so those cells read n/a; a result that failed the suite's
check of what the frame shows reads incorrect. Rug, dendrogram, box plot,
violin, and layout-mark performance has not been compared.

| Area | Herceg | ECharts | TanStack Charts | Chart.js | Plotly |
| --- | --- | --- | --- | --- | --- |
| Initial render | Measured after warmup. A [fresh page](#page-startup) also pays for download, script evaluation and first use. 0.89 ms for 4 × 200 line points (uPlot 0.41), 2.4 ms for 10 × 5,000 (uPlot 2.1), 4.2 ms for 1M (uPlot 5.6), 27 ms for 10M (uPlot 42). Scatter 2.1 ms at 10k points, 14 ms at 1M with WebGL; heatmaps 1.5 ms at 100 × 100, 11 ms at 500 × 500. | Measured. Canvas; fast for small charts, ~130 ms for a 1M-point line with `minmax` sampling. Scatter and heatmap series render progressively: a 500x500 heatmap shows its first frame after ~63 ms and completes after ~9 s. | Measured. Fast small SVG charts; cost grows with rows because every row becomes a scene node (~0.76 s for 1M points on Canvas); its Canvas host draws nothing, axes included, for 200,000 or more scatter points and 500 × 500 heatmap cells, and reports no error, so the suite's screenshot check records those incorrect. | Measured. Fast for small and medium charts; min-max decimation makes 1M points cheap once the `{x, y}` objects exist. | Measured. Slowest small charts; SVG scatter is expensive at 10k points, WebGL traces handle large data. |
| Incremental update | Measured. Tables append, drop, replace ranges, and reset in place; the chart redraws once on the next frame. Replacing 10 × 5,000 line points takes 1.1 ms (uPlot 1.0), 1M points 3.3 ms (uPlot 4.8), 10k scatter points 1.6 ms, 100 × 100 heatmap cells 0.7 ms. | Measured. `setOption` re-processes the series; no rolling-window append. | Measured. Updates rebuild the definition and scene. | Measured. Mutate arrays and `update('none')`; cheap. | Measured. `extendTraces` with `maxPoints` gives a documented rolling window, but each tick costs ~18–28 ms here (~260 ms in a million-point window). |
| Streaming | Measured. 1.1 ms a tick for 15 series × 3,000 points (uPlot 0.8); 1.3 ms per 10,000-point tick into a million-point window (uPlot 5.3), as min/max indexes follow the rows. Keeps the display's rate in every paced scenario. Rolling windows through `maxRows`; ordered tables merge late rows into place (about 4 ms a tick in Node for ten series at 10 Hz in a 180,000-row window, one row in 150 late, lines and a stack redrawn with their gaps). | Measured. ~10 ms per tick for 15 series x 3,000 points; nearly keeps up with 100 Hz ingestion for one chart (~96 updates a second) but drops frames for a 10-chart dashboard at 10 Hz. | Measured. ~30 ms per tick; at 60–100 Hz ingestion only ~32–33 updates per second get through. | Measured. ~3.0 ms per tick; keeps up in every paced scenario. | Measured. ~18 ms per tick; ~54 updates per second at 100 Hz, ~6 Hz for the 10-chart dashboard. |
| Memory | Measured (Chrome). Retained heap 0.32 MB for 1M points (uPlot 0.18) and 6.2 MB for the ten-chart dashboard (uPlot 3.3, whose paths live outside the heap). Counted in full, the renderer grows 7.2, 21, and 35 MB for 1M points, the dashboard, and 100 small charts (uPlot 6.0, 31, 39). | Measured (Chrome). ~240 MB retained heap for 1M points (internal storage plus per-point structures); the renderer grows ~255 MB on a first mount. Dashboard ~115 MB heap, renderer ~135 MB. | Measured (Chrome). ~600 MB retained heap for 1M points (row objects, Dates, scene nodes); the renderer grows ~660 MB on a first mount. Dashboard ~275 MB heap, renderer ~320 MB. | Measured (Chrome). ~49 MB retained heap for 1M points (one `{x, y}` object per point); the renderer grows ~61 MB on a first mount. Dashboard ~58 MB heap, renderer ~82 MB; 100 small charts ~72 MB of GPU canvas memory. | Measured (Chrome). ~110 MB retained heap for 1M points with WebGL; a first mount grows the renderer ~130 MB, with ~137 MB of GPU memory. A 1001 × 1001 surface keeps ~1.4 MB on repeated mounts but 343 MB of heap on the first. |
| Bundle size (line chart, gzip) | Measured. 87.2 KiB for a line chart with tooltip, events, selections, and brushing, plus 35.8 KiB loaded after the first frame: a 28.5 KiB interaction controller and the check of nested options. Each mark brings its own drawing code; WebGL, animation, crosshair labels, PDF, grids, and specs load or bundle only when used. | Measured. ~167 KiB tree-shaken, ~371 KiB full. | Measured. ~44 KiB including `d3-scale` for time. | Measured. ~64 KiB with time scale and date adapter. | Measured. ~391 KiB basic bundle, ~1.4 MiB full. |
| Line | Line, step, and monotone curves; several y fields or a series field; gaps by missing values, distance, or calendar; log and time axes; lines along y; level of detail for large series; labels following series. Areas stacked, banded, or as streamgraphs. | Documented. Time axes, sampling, area fill, step lines. | Documented. `lineY`/`lineX`, gaps, curves. | Documented. Line, stepped, filled; decimation plugin. | Documented. `scatter`/`scattergl` lines, rich hover. |
| Stacked areas and bars | Fields or a series field stacked by row, positive up and negative down; `fill`, `center`, and `wiggle` offsets with inside-out order; a series missing a row counts as zero or is interpolated; `support: "intersection"` stops the stack where any series has no data, and a series' `continuity` breaks break the stack. `where` on a stack picks its series from a table of more (a condition on the series field) or leaves rows out, which break the whole stack. Streaming restacks only what appended, dropped, and late rows touch. | Documented. `stack` groups series, with `stackStrategy` and `stackOrder`; series match by category, or by data index on time and value axes (so they must share x in order); a missing value is skipped rather than filled. | Documented. `areaY` stacks implicitly at repeated x by series (`z`), with `stack()` layouts for order, offset (diverging, normalize, center, wiggle), and reversal; a missing position and series pair counts as zero for the layout without a point of its own, so each area is drawn through its own rows. | Documented. `stacked: true` on the value scale stacks datasets matched by their index-scale value; filled lines (`fill: "stack"` or `"-1"`) run through each dataset's own points, so a dataset missing an x adds nothing there and its fill joins its neighbors (from its source, 4.5). | Documented. `stackgroup` on scatter traces with `stackgaps` "infer zero" (the default) or "interpolate" (constant beyond a trace's ends), `groupnorm` for fraction or percent stacks, and orientation; bars with `barmode: "stack"` or "relative". |
| Scatter | Measured. Every point drawn; WebGL from 100,000 points: 1M points mount in 14 ms and zoom in 3.4 ms to the frame (Plotly 7.5). Size, color, opacity, and shape by field; jitter and beeswarms on category axes; hover through a spatial index. | Documented. `large` mode for big scatter. | Documented. `dot` mark; one scene node per point. | Documented. Scatter/bubble. | Documented. SVG and WebGL scatter. |
| Heatmap | Measured. One image for large grids: 1.5 ms for 100 × 100, 11 ms for 500 × 500 (Plotly 29); in SVG and PDF, a rectangle per cell up to 4,096 cells. Cells on zoomable number and time axes, in bands, or between bin edges; calendars by week or month; rows sharing a cell reduced; colorbars. Appends, drops, and edits repaint only the cells they touch, and a canvas is sent only those pixels. | Documented. Heatmap series on a Cartesian grid of two category axes (its development build refuses others), on a matrix, on maps, or on a calendar coordinate system. | Documented. `cell` mark with a D3 color scale. | No built-in heatmap (third-party `chartjs-chart-matrix`). | Documented. Heatmap traces rendered as an image, at cell coordinates (`x` and `y`, or `x0` and `dx`) on zoomable number, date, or category axes, with `xgap` / `ygap`. |
| Candlestick | Measured. Hollow rising and filled falling candles, or OHLC bars: 0.9 ms for 200 candles, 5.7 ms for 100,000, merged per pixel column without losing extremes. Volume is a subplot sharing x. | Measured. Built-in `candlestick` series: ~1.9 ms for 200 candles; its `large` mode draws high-low lines without bodies, ~49 ms for 100,000. | No built-in candlestick. | No built-in candlestick (third-party `chartjs-chart-financial`, not measured). | Measured. Built-in `candlestick` and `ohlc` traces, drawing every candle: ~3.4 ms for 200, ~650 ms for 100,000. |
| Financial charts | Time axes that leave out nights, weekends, and holidays in any time zone; crosshair labels on the axes; a range navigator over the whole x axis with keyboard sliders; price and volume subplots sharing x. No drawing tools. | Documented. Axis breaks (6.0) as explicit start and end spans, listed one by one (its candlestick examples use a category axis of trading days instead); `axisPointer` labels on the axes; OHLC through a custom series; a `dataZoom` slider with a series shadow, no documented keyboard operation. | No candlesticks, axis breaks, axis pointer labels, or range navigator documented. | Documented. The `timeseries` scale spreads data points equidistant, which closes gaps between them (not breaks of time); candlesticks and OHLC bars only through the third-party `chartjs-chart-financial`; no axis labels at the crosshair; no range navigator (`chartjs-plugin-zoom` zooms and pans without an overview). | Documented. `rangebreaks` by weekday or hour pattern, or by values; `candlestick` and `ohlc` traces; spike lines without axis labels; a `rangeslider` drawing the traces again, shown by default under candlesticks; no documented keyboard operation. |
| Waterfall | Not measured. A `waterfall` mark: relative, absolute, and total steps (`measure`); one running total per facet panel, carried before a zoom cuts it; rising, falling, and total colors with a key; connectors; labels of the step, the total, or both; either orientation; tooltips and the keyboard read each step and the total after it. Refused on log axes, across time breaks, and with panel-specific rows order (balances follow chart band order); one row per position. | Documented. No waterfall series; the documented example stacks a transparent placeholder bar series under the visible steps, its totals computed by hand. | No built-in waterfall. | Documented. No waterfall chart; floating bars (`[start, end]` values) draw one from totals computed by hand. | Documented. A `waterfall` trace: `measure` relative, absolute, or total, connectors, increasing, decreasing, and totals colors, either orientation. |
| Histogram | Measured. Round, calendar, or fixed bins; overlaid, stacked, filled, or dodged series; counts, percent, probability, or density; cumulative; per-panel counts in facets. 0.74 ms for 10,000 values and 9.2 ms for 1M (Plotly 3.4 and 66). | No built-in histogram (bin with a dataset transform or by hand). | No built-in histogram. | No built-in histogram. | Measured. `histogram` trace with automatic or fixed bins and many normalizations: ~3.4 ms for 10,000 values, ~66 ms for 1,000,000. |
| Contours and 2D histograms | Measured in Node only. Contour lines, or disjoint bands with holes, over grids and matrices: ten thresholds of a smooth 1,000 × 1,000 grid in ~14 ms, kept so recoloring and zooming only project. 2D histograms count rows in bins. No contour labels or smoothing. | Not built in: no contour series (ECharts-GL's surface draws wireframes, not contour lines), and 2D histograms are heatmaps of counts binned by hand (ecStat's histogram transform is one-dimensional). | Not implemented. | Not implemented (no built-in heatmap; contours need a plugin or a custom chart). | Documented. `contour` (filled, lines, labels, smoothing), `histogram2d` with several aggregates and normalizations, and `histogram2dcontour`; Plotly Express `density_heatmap` and `density_contour`. Not measured here. |
| Pie and donut | Slices summing a value or counting rows, largest first, labels with leader lines beside the pie, legend toggling, keyboard reading, and selected shares; in facets and subplots. No labels inside slices or rose layouts. Not benchmarked. | Documented. `pie` series with `radius` for donuts, `roseType`, label lines, selected offsets, start angle, and many label layouts. | Documented. `pie` in `@tanstack/charts/polar`, with radial arcs and bars. | Documented. `pie` and `doughnut` chart types; labels inside or outside need a plugin. | Documented. `pie` trace with `hole`, `textposition` inside or outside, pulled slices, and subplot domains for several pies. |
| Box plot | Raw values or precomputed boxes, either orientation, grouped by series; Tukey, range, or IQR-multiple whiskers; notches; outliers shown or hidden; letter-value (boxen) plots. Not benchmarked. | Documented. `boxplot` series over precomputed summaries, or the `boxplot` dataset transform; outliers as a separate scatter series. | Documented. `boxX`, `boxY`, and `boxRows` with a summary transform (quartiles, Tukey whiskers, outliers). | No built-in box plot (`@sgratzl/chartjs-chart-boxplot` plugin). | Documented. `box` trace computing statistics from raw values, with notches, means, standard deviations, and points; `violin` traces. |
| Violin | Gaussian kernel densities per group (Silverman's rule, or one bandwidth), side by side or split into halves; inner box, quartiles, or none; facets. Not benchmarked. | No built-in violin series; drawn with a custom series. | Documented. `violinX` and `violinY` draw mirrored profiles from prepared, normalized widths; densities and statistics are computed by the application. | No built-in violin (`@sgratzl/chartjs-chart-boxplot` plugin). | Documented. `violin` trace computing a kernel density from raw values (Silverman's rule by default), with soft, hard, or manual spans, width or count scaling, split sides, an inner box, a mean line, and points. |
| Treemap and sunburst | Trees from path or parent fields: squarified or slice-and-dice rectangles, or rings by depth with a set number of levels, inner radius, and gaps; colors by any level of the path, opacity by share, value, or depth, and leaf and branch looks; corner and radial labels of parts, a sunburst's by a least angle (`minAngle`) as d3's zoomable sunburst names them; gaps on whole device pixels on canvas; drilling by click, keys, and breadcrumbs (~1.5 ms a frame into 10,000 leaves); row selection by node; facets and subplots. No icicle layout. | Documented. `treemap` series (drill-down, breadcrumb, level styles) and `sunburst` series (root navigation, level styles), with visual mapping of values. | Documented. `hierarchy/treemap`, `hierarchy/sunburst`, and `hierarchy/tree` marks. | No built-in treemap or sunburst (`chartjs-chart-treemap` plugin). | Documented. `treemap` (with a path bar), `sunburst`, and `icicle` traces from ids and parents, with branch values and click-to-zoom. |
| Gauge | The last value of a field on a 240° dial with colored bands, or bands from its field display's thresholds; appending rows moves it. No needle, ticks, or threshold marker. Not benchmarked. | Documented. `gauge` series: progress bar, pointer, axis line colored by ranges, ticks and labels, several pointers per dial, start and end angles, and a formatted `detail` value. | Documented as a composition, not a mark: `pie` over a partial angle range with `radialArc` and `radialText` (`@tanstack/charts/polar`); needles from further marks. | No built-in gauge; a `doughnut` with `circumference` and `rotation` draws a partial ring (plugins such as `chartjs-gauge` add needles). | Documented. `indicator` trace in `gauge` mode: angular or bullet shape, a value bar, colored `steps`, a `threshold` line, and number and delta displays. |
| Funnel | A centered bar per stage, with its share of the first and previous stages. One color, or with `color` a color and legend entry per stage; no trapezoid layout. Not benchmarked. | Documented. `funnel` series of trapezoids, sorted ascending, descending, or as given, with gaps, label positions, and size and alignment options. | Documented as a composition, not a mark: one `areaX` trapezoid per stage from derived endpoints. | No built-in funnel (`chartjs-chart-funnel` plugin). | Documented. `funnel` trace (bars with connectors; text with percent of the initial, previous, or total) and `funnelarea` trace (stacked trapezoids). |
| Radar | 3 to 100 spokes from long or wide data, a polygon per series on one linear scale, a series' rows on one spoke combined by `reduce`, legend toggling, keyboard reading. A polygon without series reads ordinal colors by `label ?? value ?? "Value"`; `color` sets a constant polygon paint. No per-spoke scales or circular grids. Not benchmarked. | Documented. `radar` component with an `indicator` per spoke, each with its own `max` (and `min`), polygon or circle shapes, split areas, and `radar` series with area styles and symbols. | Documented. Composed in `@tanstack/charts/polar` from `radialGrid` (polygon rings), `angleGrid`, and `radialArea` and `radialLine` with a closed curve; values normalized by the application. | Documented. Built-in `radar` chart type on a `radialLinear` scale, with point labels, backdrop tick labels, filled datasets, and circular or polygon grids. | Documented. `scatterpolar` traces with `fill: "toself"` on polar axes (category angular axis), with line, marker, and per-trace hover options; any polar axis styling. |
| Sankey | Flows from one table, in columns by longest path with d3-sankey's relaxation; links closing cycles left out and counted; tooltips, clicks, keyboard reading, selected shares. No hand-placed nodes. Not benchmarked. | Documented. `sankey` series from `nodes` and `links`: `nodeAlign` (justify, left, right), horizontal or vertical `orient`, `nodeWidth`, `nodeGap`, `layoutIterations`, draggable nodes, per-depth `levels` styles, links colored by source, target, or a gradient, edge labels, and adjacency or trajectory emphasis. Cyclic data is an error. | Documented. `sankeyDiagram` in `@tanstack/charts/network/sankey` (bundling d3-sankey) lays out separate `nodes` and `links` and composes ordinary marks (`link`, `rect`, `text`) over the positioned node and link rows; alignment, node and link sorting, responsive `nodeWidth`, `nodePadding`, and `inset`, and iterations are options. Cycles, negative values, and duplicate node keys are errors. | No built-in Sankey (the `chartjs-chart-sankey` plugin). | Documented. `sankey` trace (full bundle, not `plotly-basic`) from node and link arrays: `arrangement` (snap, perpendicular, freeform, fixed), nodes placed by `x` and `y`, draggable nodes, node and link hover, and circular links for cyclic data. |
| Network graph | Force (d3-force from pivot MDS), circular, and layered layouts; zoom, pan, lasso, node dragging, directed and labeled links; up to 50,000 nodes and 200,000 links, drawn with WebGL2 from 50,000 work units (40,000 nodes with 200,000 links). Canvas draws networks while the painter loads. Later charts reuse it from their first frame. One-off: force layout ~1.25 s at 5,000 nodes, ~12 s at 50,000 ([Networks](#networks)). | Documented. `graph` series with `none`, `circular`, or `force` layouts; categories with a legend, draggable nodes, roam, arrows, labels, curved parallel edges, and adjacency emphasis on hover. No layered layout; the force layout sums every pair of nodes each step. `npm run bench:networks` runs it beside Herceg's; no results recorded here. | Documented. `forceLayout` runs a stopped d3-force simulation synchronously and returns rows drawn with ordinary marks; no live simulation, and dragging is the application's. | No built-in network (the `chartjs-chart-graph` plugin adds graph and force-directed graph charts). | Documented. No network trace and no layout: the documentation draws networks as a `scatter` trace of nodes and one of line segments for links, with positions computed elsewhere (networkx in Python), so dragging nodes, layouts, and persistence across updates are the application's. |
| Geographic maps | Regions and points on Equal Earth, Natural Earth, Mercator, equirectangular, or conic equal-area projections, from GeoJSON, GeoPandas, or Shapely as packed geometry; zoom, pan, and lasso; a pan frame of 200 detailed regions ~0.6 ms (one-off). Live XYZ base maps on Web Mercator, with an optional limit on the opening fit. Static exports omit tiles. No globes. | Documented. `map` series and the `geo` component over GeoJSON or SVG registered with `registerMap`, colored through `visualMap`; `scatter`, `effectScatter`, `lines`, and `heatmap` series on geo coordinates; `roam` zoom and pan, region labels and emphasis, and a `projection` of `project`/`unproject` functions (or a d3-geo projection stream). No bundled base maps. | Documented. `geoShape` in the opt-in `@tanstack/charts/geo` entry draws GeoJSON (polygons, lines, and points sized by a value) through any d3-geo projection factory fitted to the plot, including globes, with sphere and graticule layers; boundaries are the application's own GeoJSON. | No built-in maps (the `chartjs-chart-geo` plugin adds choropleth and bubble map charts). | Documented. `choropleth` and `scattergeo` traces with built-in base maps (countries, US states) and `locationmode`, or GeoJSON with `locations` and `featureidkey`; many projections (including orthographic and Albers USA), `fitbounds`, zoom and pan; tile-based maps (`choroplethmap`, `scattermap`) as well. |
| 3D charts | Measured. Points, lines, and height-field surfaces with orthographic or perspective cameras; WebGL from 20,000 points or 10,000 cells, CPU and vector export below. Turning a million-cell surface takes ~0.4 ms of JavaScript at 60 fps (Plotly ~61 ms, 15 fps). No meshes. | Documented. ECharts-GL, a separate package: 3D scatter, bars, lines, surfaces (also parametric), polygons, maps, and globes in WebGL with realistic shading, in several `grid3D` viewports; no vector export of 3D. Not measured. | Not implemented. | Not implemented (no 3D chart types). | Documented. WebGL scenes with a camera per subplot: `scatter3d`, `surface`, `mesh3d`, `cone`, `streamtube`, `isosurface`, `volume`; static export rasterizes them. Measured: as fast as Herceg's GPU path at 100,000 cells turned every frame, slower at a million. |
| Data preparation | Derived tables in specs, TypeScript, and Python: filter, calculate, bin, aggregate, rolling windows, and sort, computed in the browser and kept current as sources stream (~15 ms to filter 1M rows, ~10 µs to follow a 100-row append). Row views (which every series mark draws, from TypeScript, specs, and Python), groups, and pivots. No joins. | Documented. `dataset.transform` with filter, sort, and registered external transforms (ecStat for regression and clustering). | Data is prepared by the application. | Data is prepared by the application. | Documented. Plotly.js `transforms` (filter, groupby, aggregate, sort) are deprecated; Plotly Express prepares data in pandas. |
| Data grid | Measured. A virtualized grid over typed columns: 100k × 20 mounts in ~9 ms (TanStack ~86, AG Grid ~75 with row objects), sorts in ~18 ms (~80–89), keeps ~2.7 MB of heap (~55, ~28). Grouped rows, pivots, headings over columns, a totals row that follows appends and rolling windows (100k rows: a 10 Hz append's tick to its frame ~11 ms, AG Grid's ~25 with totals kept by adapter code), pinned columns, remote data, selection events with their cause (pointer, keyboard, API, or another writer of the channel) apart from row and cell click events naming rows by identity; every format form and field displays in the grid; conditional formatting through the encodings charts use (thresholds, gradients, labels' colors, conditions, rank tests; cells, rows, group rows, pivot cells); links, bars, chips, and symbols in cells, sparklines of another table's rows by key (a 1,000-row grid over a million series rows mounts in ~18–19 ms, TanStack Table's ~7.5–8.4; ten appends a second show in ~20–21 ms, its ~17–18; the index 4 bytes a series row), and custom renderers with control and composite keyboard modes; React, Vue, and Svelte components as cells (`@herceg/react/grid`, `@herceg/vue/grid`, `@herceg/svelte/grid`), mounting 3.1–54 times faster than TanStack Table's React cells, vertical scroll steps as fast at 100k rows (6.3–7.9 ms against 7.4, within the spreads) and ~1.8–3.3 ms slower at 1M, diagonal ones as fast; CSV and TSV export of what the grid shows (a million rows of 20 columns in ~3.7 s, in tasks of at most ~9 ms; AG Grid Community's CSV export ~5.4 s in one task) and copy of selected rows. ~71 KiB gzip. | Documented. No data grid; the toolbox's `dataView` shows (and lets users edit) the chart's data as text. | No data grid; TanStack Table and TanStack Virtual are separate libraries, compared in [Grids](#grids). | No data grid. | Documented. `table` trace with cell values, formats, fills, and column order; no sorting or selection documented. |
| Interaction | Measured (Chrome). Hover 1.8–2.7 ms with moves 70 ms apart on a partly busy machine (uPlot 1.5–2.2), 2.5 ms in a sweep of moves every 8 ms (uPlot 1.8); zoom steps 0.8 ms over 1M line points and 1.5 ms over 10M; 3.4 ms over 1M WebGL points. Pan, zoom, brushes (moved, resized, and cleared, previewed while dragged) and lassos, click selection of items or series with selected and unselected looks, legends that select or hide, tooltips pinned by a click with links and buttons inside, tooltip rows written from styled parts of each point's row (`tooltip.content`, in specs and Python too), a range item's tooltip headed by its own parts (`tooltip.heading`) or rows without a heading, a reading's total of each series mark's points (`tooltip.total`), a tree node's levels as one part (`{ path: true }`), the pointer cursor wherever the chart's click acts or over the items a click listener declares (`interaction.clickable`), rules dragged to a new value (previewed, then kept or refused by the application), gesture bindings, view limits, keyboard navigation and range selection; selection, view, visibility, and drill root as state options with conditional writes. Hover, click, and context-menu events carry the pointer's axis values and the item (a tree's node with its path), axis label, legend entry, or plot under it, picked as drawn; `hover` reports every move, read before the frame draws, so what its listeners change draws with the move (the nearest stroke or point within reach, inside overlapping strokes the one whose centre line is nearest, down to the first fill under the pointer); a clicked item also says what it stands for: what it groups by (a bin, a cell, a slice, a bar's position and series), its rows' condition, that condition on the table its data was derived from, and its rows by identity. Inspection reads each series by a policy (`snap`, `within`). Hover latency with picking not yet measured against the others. | Measured: hover ~2.0–5.0 ms; zoom ~6.0 ms over 1M line points, ~51 ms over 10M. Documented: `dataZoom`, a brush component (rectangles, polygons, ranges) linking series of one chart, and an event API. | Measured: hover ~3.2–88 ms (over 10 x 5,000 points its readout fails the check); zoom ~59 ms over 1M line points; the tab crashes at 10M. Documented: controls bound to application state (`keyedSelection`, `brushX`, `zoomX`, cursors); linking charts is the application's. | Measured: hover ~0.7–6.8 ms; zoom steps ~1.5 ms over a 1M-point line, ~5.3 ms over 10M points. Documented. `onClick`/`onHover` callbacks; zoom, pan, and drag-to-zoom through `chartjs-plugin-zoom`; no selection of data. | Measured: hover ~5–9 ms, ~435 ms over 1M points; zoom ~0.8–0.9 ms to the frame over 1M and 10M points, its WebGL drawing done ~3.2 and ~14 ms after each step. Documented: box and lasso selection and events; linking is the application's. |
| Embedding in scrolling pages | The vertical wheel scrolls the page; Ctrl/⌘ with the wheel and pinches zoom. Gesture bindings change any of it, alike in every chart family, with `touch-action` following. View limits and `edge` events load history as the reader pans. A hover while the controller loads shows in ~20 ms. | Documented. `dataZoom` of type inside zooms on the wheel by default (`zoomOnMouseWheel`: `true`, `false`, `"shift"`, `"ctrl"`, or `"alt"`), with `moveOnMouseWheel`, `moveOnMouseMove`, and `preventDefaultMouseMove`; spans limited by `minSpan`/`maxSpan` and `minValueSpan`/`maxValueSpan`; `datazoom` events, no edge event. | Documented. `zoomX` takes the wheel only once the plot has the focus by default; `wheelActivation: "modifier"` takes Ctrl or ⌘ with the wheel at once, `"always"` every wheel; an `extent` clamps the domain, and changes are proposals the application applies. | Documented. Through `chartjs-plugin-zoom`: wheel zoom optionally behind a modifier key (`wheel.modifierKey`), pan behind one, and `limits` per scale (`min`, `max`, `minRange`); `onZoom`/`onPan` callbacks, no edge event. | Documented. `scrollZoom` is off for 2D axes by default (on for 3D, geo, and maps); `fixedrange` freezes an axis, `minallowed`/`maxallowed` bound ranges; `plotly_relayout` events, no edge event. |
| Synced charts | `sync` shares cursor, view, and selection by group and channel; values travel as data (categories by name); snapping for charts at other frequencies; `showCursor` from application code; across separate copies of the engine and sandboxed notebook frames. | Documented. `echarts.connect(group)` links charts' tooltips and axis pointers, data zoom, and legend selections, matched by series and data index. | Documented. A shared `createChartCursor` controller syncs focus cursors by value (`match: "x"` or `"y"`); views and selections are linked through application state. | Documented. None built in; plugins or application code. | Documented. None built in: applications forward `plotly_hover` and `plotly_relayout` events (`Fx.hover`, `relayout`); Dash callbacks in Python. |
| Animation | Opt-in: axes move to views asked for; with `values`, bars (changing places by key or category, entering past the axis' end), labels (counting), slices, sunbursts (drills too), points (by row or key), lines, areas, lists, cells, and custom marks (their `draw` again over their declared fields' values between) move with their axes, and a change arriving meanwhile moves on from the frame drawn. Three easings, d3's cubic-out (default), linear, and cubic-in-out; no springs or per-mark timing. Streams, large scenes, slow frames, and reduced motion show changes at once. A slow frame across charts only counts while the page keeps drawing. ~0.6–2.8 ms of JavaScript a frame (100 to 2,000 bars). | Documented. On by default: entrances, update transitions (500 ms), and `universalTransition` morphing; series over 2,000 items do not animate. Checked: when values grow the y axis, new ticks show at once while shared labels slide. | Not verified here. | Documented. On by default (1,000 ms): updates animate per property, with modes for show, hide, and resize. Checked: when values grow the y axis, it takes its new ticks at once while bars move over the second, so a bar part way does not read on the axis. | Documented. Off by default: `Plotly.animate` with frames and a `transition` (duration, easing) for data and layout, and `layout.transition` for `Plotly.react` updates. |
| Composition | Every mark along axes shares scales, axes, tooltips, and legends: lines through bars' categories, bars, box plots, and violins of several marks side by side in a category's band (named `dodge` groups share a slot, as Plotly's `offsetgroup`), annotations from constants or rows, custom marks (whose `item` calls make rows' items, picked by their shapes, read by tooltips and the keyboard, dimmed by selections); segments from one place to another (arrows, dumbbells, comets tapering from a dot to an arrowhead), drawn by the custom marks' core and written in specs and Python; small multiples, nested subplots, insets, a second y axis, and value axes of their own beyond it (`yAxes`); layout marks in panels beside axis charts, with text, rules, regions, and custom marks placed by a pie's, funnel's, treemap's, or sunburst's items as drawn (`getItems` reads them); elements of the application (a button, a popover) held at a point or an item by `anchor` and `<Anchor>`, moving with every frame, kept inside the chart (flipped to the other side of their place, then slid, telling their CSS the side and the slide), and hidden out of view; separate charts lining up their plots by an [alignment group](guide/layout.md#alignment-groups) (`align`), keeping value axes that fit the shared margins. None of the others coordinates margins between charts: their per-chart `grid`, `layout.padding`, and `margin` are fixed numbers. | Documented. Many series types in one grid, `markLine`/`markArea`, `custom` series. | Documented. Grammar of marks; strongest composition model of the group. | Documented. Mixed chart types; annotations via plugin. | Documented. Traces, layout shapes and annotations, subplots. |
| Encodings and styles | `color` by field or value; `encode` channels by field, named scale, constant, or condition (an expression, or a rank: the top or bottom n rows), and lists of them tried in order, first output winning, in the spec and Python alike; numbers onto widths, opacities, sizes, and colors through channel scales (linear, log, square root; clamped or not); regions painted per row; a value keeps one color and legend entry across marks and panels; looks by value (`style.by`); gaps by distance or calendar (`continuity`) and conditions (`where`). | Documented. Styles per series (`itemStyle`, `lineStyle`) and per data item; `visualMap` maps values or categories to colors (piecewise or continuous), also over line segments; no named category scale shared across charts. `connectNulls` and `null` gaps; no gap by distance or calendar. | Documented. Style callbacks per series and per datum (`getSeriesStyle`, `getDatumStyle`), JavaScript only; no category scales with fixed maps, no annotations. | Documented. Styles per dataset, scriptable options (functions per point) and `segment` styles for conditional line colors, `spanGaps` with a maximum gap, `fill` with `above` and `below` colors; functions are JavaScript only. | Documented. `marker.color` arrays, `color_discrete_map` and `category_orders` in Plotly Express for fixed category colors, `legendgroup`; `connectgaps`; no conditional fill without splitting traces. |
| Axes, legends, and colorbars | Ticks by count, calendar step, values, or function, automatic ones at the finest interval their labels fit (each digit judged as its widest, so a streamed axis keeps its interval) and none finer than a step or calendar unit asked for (`finest`: whole numbers, weeks, months, quarters), weeks starting on any weekday (`weekStart`); category axes in a listed order (`domain`) or the rows' (`order: "rows"`, ranking bars over a view sorted by value); Intl, d3-like, and strftime formats, durations ("1m 6s"), SI and binary prefixes, and text around numbers; calendar labels on time axes whose first label says its year and day ("Feb 2024 · Mar · Apr", as Plotly's date axes do, and quarters, where asked for, as "Q1 2025 · Q2"); tick layers, label rows, rotation, and overlap rules; end labels at the chart's edge widen the margin or are left out (`ends: "hide"`); log axes tick and label as d3's (every digit of short spans, labels on the leading digits that fit the count); axes on any side; legends in columns or rows with custom entries, listing or leaving out any key by its mark and channel (`include`, `exclude`: a map's size key alone), with opt-in `maxShare` to omit a legend beside the whole chart and its track when it exceeds a share of the remaining chart span (series visibility and external controls are retained); colorbars, of linear and log color ramps (`colorType: "log"`). Field displays (`fields`) name fields and write their values once for axes, legends, series' names, tooltips, labels, gauges, layout marks' names and amounts, grid columns and pivots, and the text alternative, and color values by thresholds and mapping colors (marks colored by the field without a scale, gauges' bands, tooltip swatches, a legend key of the steps, rules and bands at the steps), much as ECharts' piecewise `visualMap` and Plotly's gauge `steps` do for one chart, and link each value to a URL made of its row's values, drawn in pinned tooltips and grid cells; grid cells draw the colors through their looks (`encode: { fill: { field } }`), and bar cells take a field's bounds. Chart titles wrap to the chart's width in at most `maxLines` lines. Value axes beyond y and yRight (`yAxes`) stack outward on either side, each its own scale, titled and colored by its one series; a narrow chart drops the last declared axis first, then the other declared axes, then right and left, and says so in its description, caption, and reports; tooltips, the keyboard, zoom, pan, brushes, sync, value transitions, and dragged rules read and move each in its own units, and the React, Vue, Svelte, and Python surfaces carry their views and brushes by name. Horizontal bars have one value axis, and x one axis per side. | Documented. Several axes per side with `offset`; ticks, minor ticks, `minInterval` (1 for whole numbers, milliseconds on time axes), label formatters and rotation, `hideOverlap`; times in local time or UTC only. Several legends, scrolling legends, custom icons; continuous `visualMap` (with filtering handles) and piecewise color guides. | Documented. A registry of named scales; several axes per side stack outward. `axis.ticks` (count, spacing, values, a format function), tick label rotation and collision thinning. One `colorLegend` per chart from the color scale: swatches, a sampled ramp, or bins; hidden from the accessibility tree; `interactiveColorLegend` toggles series. | Documented. Scales by id with `position`; `ticks.stepSize`, `ticks.precision` (0 for whole numbers), `maxTicksLimit`, `callback` labels, `autoSkip`, rotation limits, time `unit`, `minUnit`, and `displayFormats` through a date adapter, major ticks. One legend plugin per chart (`generateLabels`, `filter`, `position`); no colorbar without a plugin. | Documented. `dtick`, `tickvals`, d3 `tickformat` with format stops by zoom, minor ticks, angles; overlaying and free-floating axes. Several legends; a colorbar per trace or a shared `coloraxis` across subplots. |
| Themes | Light, dark, and high-contrast themes on surfaces of their own, and `auto`; 10 color tokens and role styles for 14 roles, which axes, legends, and subplots restyle; CSS variables with static fallbacks. | Documented. 36 bundled themes (`echarts/theme`), registered JSON themes, and an online theme builder; `setTheme` switches at runtime. Colors are canvas color strings, so the app reads CSS variables itself. | Documented. Styled through `--ts-chart-*` CSS custom properties, resolved for canvas painting; follows `prefers-color-scheme` and forced colors and re-renders when the theme changes. | Documented. Global and per-chart defaults (`Chart.defaults.color`, `borderColor`, `font`); no built-in dark or high-contrast theme; the app reads CSS variables and updates charts. | Documented. Python ships named templates (`plotly_white`, `plotly_dark`, `ggplot2`, `seaborn`, `simple_white`, ...); plotly.js takes a template object in `layout.template`. No CSS variables. |
| TypeScript | Field options are typed from the table schema: a category field passed as a numeric encoding is a compile error. Compile-time tests guard this. | Documented. Large option types; tree-shaken `ComposeOption` types. | Documented. Fields and callbacks inferred from row types. | Documented. Typed configuration generics. | Community `@types/plotly.js`, not first-party. |
| React | Measured. First-party `@herceg/react`: marks typed against the table; no element per data point; data updates bypass React. State props (selection, viewport, visibility, drill root) that reports written back cannot loop. Mounting and streaming are within noise (mount medians up to ~0.5 ms apart through 1M points, ~2.5 ms at 10M); hover, which never renders React, differs either way with the CPU's idle state; ~2.9 KiB gzip over a line chart. | Community wrappers (for example `echarts-for-react`). | First-party adapters for React and other frameworks. | Community `react-chartjs-2`. | `react-plotly.js`. |
| Vue and Svelte | First-party `@herceg/vue` and `@herceg/svelte`, typed in templates by vue-tsc and svelte-check; no component per data point; data updates bypass the framework; state through `v-model:*` and `bind:*`. ~3.4 and ~3.6 KiB gzip over a line chart; runtime cost not measured. | Community `vue-echarts`; Svelte wrappers not verified here. | First-party Vue and Svelte adapters (`@tanstack/charts/vue`, `@tanstack/charts/svelte`). | Community `vue-chartjs`; Svelte wrappers not verified here. | No first-party Vue or Svelte component. |
| Python | First-party: one-call helpers and a chainable `hg.Chart` for pandas, Polars, PyArrow, and NumPy; columns travel as binary buffers. Notebooks, HTML, SVG, PNG, JPEG, WebP, PDF, live widgets, Streamlit (returning selections, clicks, and rows), and web pages. | Community `pyecharts`; community `streamlit-echarts` for Streamlit. | None. | None. | First-class Plotly Python and Plotly Express; Streamlit's built-in `st.plotly_chart` returns point, box, and lasso selections. |
| Statistical charts | `herceg.express`: Seaborn-named functions computing statistics in NumPy (bootstrap intervals matching Seaborn's for a seed; polynomial, logistic, robust, and lowess fits; densities; letter values; clustering) and drawing interactive charts; `hx.recompute` reuses unchanged groups' work. | Documented. The `ecStat` extension (regression, histogram, clustering) and dataset transforms; no Seaborn-like API. | None. | None (community plugins for box plots and others). | Documented. Plotly Express: `histogram` with marginals, `ecdf`, `box`, `violin`, `strip`, `density_heatmap` and `density_contour`, OLS and lowess `trendline`s (statsmodels), and `scatter_matrix`; figure factory dendrograms. No bootstrap intervals or clustermap. |
| Notebooks | Static output works offline in an isolated frame. Live widgets (anywidget) take appends, replacements, and option changes as binary messages and report brushes, views, hovers, clicks, row selections, drills, and node moves to Python callbacks. | Community `pyecharts` renders notebook HTML; no first-party widget. | None. | None. | Documented. `fig.show()` in notebooks and `go.FigureWidget` (anywidget-based since Plotly.py 6), which updates traces from Python and calls Python on click, hover, and selection. |
| Web pages | `herceg.web`: pages load the engine once (216 KiB gzip in two files with the series and annotation marks, other marks by family as charts need them; cached immutably) and each chart is a fragment, or a route returning a binary payload; strict CSP; DOM events to the page; a Flask helper. Ten 200-point fragments are 49 KB of HTML (`to_html`: 17 MB). | Documented. A JavaScript library: a page loads it once and calls `echarts.init(element).setOption(options)` per chart in its own script; `renderToSVGString` renders on a server. Community `pyecharts` writes chart HTML, also for Flask and Django templates, loading ECharts from a CDN; no binary data path or DOM events beyond its JavaScript API. | A JavaScript library for an application's own pages; no server-side format or Python helper. | A JavaScript library: a page loads it once and creates each chart in script; no server-side format or Python helper. | Documented. `to_html(include_plotlyjs="cdn", full_html=False)` writes a `<div>` and an inline script per chart, data inline (a strict CSP needs a nonce added by hand); events in page scripts. Dash is a framework of its own with Python callbacks. |
| Accessibility | Focusable figure with a generated summary of what was drawn, ending with the rows left out and why (also an optional visible caption and `getOmissions()`), arrow-key navigation through every series in screen order announced in a live region (`i` reads every series at the cursor), selections announced alike for clicks and keys, legend buttons, keyboard range selection, SVG `desc`, tagged PDF. axe-core audits and accessibility trees checked in Chrome, Firefox, and WebKit; not yet tried with screen readers. | Documented. `aria` option generates descriptions; decal patterns. | Documented. Required accessible name, keyboard focus navigation. | Canvas only; the application supplies fallback content. | Limited; no keyboard navigation of data. |
| Export | A mounted chart as shown, or options without a DOM: SVG and PDF anywhere; PNG, JPEG, and WebP at a size and dpi in browsers and Python; supplied fonts for identical layout and Unicode PDF; multi-page PDF reports; each export can return what its charts left out. SVG titles carry live tooltip text for bars, points, line and area observations, heatmap cells, pie sectors, funnel stages, statistical and layout marks, and map points and regions, up to 5,000 targets. Map items are listed with click keys, rows, and projected boxes cut to the plot. No raster images in Node. | Documented. PNG/SVG from the browser, server-side SVG strings; no built-in PDF. | Documented. Static SVG, SSR, browser raster export. | PNG via `toBase64Image`; no built-in PDF. | Documented. PNG/SVG/JPEG/WebP; Kaleido for Python, which also writes PDF. |
| Server rendering | `renderToSnapshot` writes a chart's SVG without a DOM, deterministically; `hydrateChart` and the adapters adopt it without drawing again; Python `to_snapshot`. Tested with React, Vue, and Svelte hydration, without mismatch warnings. Not benchmarked. | Documented. `ssr: true` with `renderToSVGString()` writes SVG on a server; in the browser a 1.3 KiB gzip client (`echarts/ssr/client`) reports `click`, `mouseover`, and `mouseout` on it with series and data indexes; tooltips and zoom need the chart created again in the browser, which draws anew. | Documented. Its framework adapters render the accessible SVG on the server at `initialWidth` and adopt and reconcile it on mount, with ids kept stable through hydration (`useId`); Canvas marks emit shells that paint after mount. | None: Canvas in the browser only. | None: plotly.js needs a DOM; servers write static images (Kaleido) or HTML that renders in the browser. |
| Ease of use | Shortest or tied in 11 of 12 [common tasks](#common-tasks); field names checked at compile time; misspelled options refused at run time too, with the name meant; errors name the field and the fix, in one `ChartError` shape on every surface; a chart that cannot draw says so in its place. | Every task through options; `connect` syncs charts in one call; misspelled fields and theme names fail silently. | Typed as strictly as Herceg; zoom windows, visible rows, rolling windows, and annotation extents are application code; no drawn titles. | Simple for standard charts; annotations and zoom need plugins, large data five settings; canvas only. | Shortest tooltips (`hovertemplate`) and Python (Plotly Express); synced charts need event plumbing. |

## Environment

<!-- results:environment -->
- Date: 2026-12-12, commit 3616e131
- Machine: Apple M6, 12 cores, 32 GB, Darwin 27.0.0
- Browser: Chrome 158.0.8127.108 through Playwright 1.63.0 (installed Google Chrome), GPU ANGLE (Apple, ANGLE Metal Renderer: Apple M6, Unspecified Version), headed, idle frames every 17.7 ms
- Viewport 1280x1400, device pixel ratio 2
- Libraries: herceg 0.1.0 (3616e131), echarts 6.1.0, chartjs 4.5.1, plotly 4.1.2, tanstack 1.0.0, uplot 1.6.32
- Renderers (normal / large config): herceg: auto (svg below 4,000 drawn points, canvas above; 3D charts on WebGL from 20,000 points or 10,000 surface cells) / auto; echarts: canvas / canvas (sampling: minmax, large: true); chartjs: canvas / canvas (parsing: false, min-max decimation); plotly: svg / webgl (scattergl); tanstack: svg / canvas (mountCanvasChart); uplot: canvas / canvas
<!-- /results:environment -->

The suites ran on a shared machine whose other processes were often busy.
A scenario whose rows overlapped that work (200% CPU or more in a 5- or
15-second sample, or 100% on average) ran again, and each scenario keeps
its least-loaded attempt; some kept attempts still overlapped it. Each
results file records what its kept attempts saw (`gating`, and
`order.chunks[].outsideCpu`: the most and the mean). Outside work can
lower short timings such as hover, which then run with the CPU's clocks
up, and raise longer ones, so compare libraries within one table.

## Bundle size

Entries mount charts or grids, bundled for production with tree shaking
(`benchmarks/src/size/entries/`). The line entries render the same
time-series chart with a tooltip; `herceg-react-line`, `herceg-vue-line`,
and `herceg-svelte-line` render it through the adapters and leave the
framework's runtime out, as an application already ships it.

- **Columns.** Sizes are what a page loads before the chart renders: the
  entry chunk and every chunk it imports statically, each compressed on
  its own. "After the first frame" is Herceg's interaction controller
  (tooltips, the pointer, the wheel, keys) and the full check of options
  (what they hold, at every depth), which every chart loads right after
  drawing. "Optional chunks" are every chunk an entry could load for
  some chart (WebGL points, animation, crosshair labels, map and tree
  controls), not what this chart downloads.
- **Herceg-only entries.** `herceg-bar`, `herceg-area`, `herceg-scatter`,
  `herceg-heatmap`, `herceg-contour`, and `herceg-segment` track what each
  mark adds, and `herceg-react-line-hydrated` what hydrating a server
  snapshot adds to the React line chart.
  `herceg-lineage` is a bar of row groups following a selection of their
  source's rows. `herceg-geo` puts points on a map, and
  `herceg-geo-tiles` puts them over a street map, whose tile code is an
  optional chunk, loaded when a map has tiles. The map fits one world
  above the credit and pauses requests outside the viewport, under a
  dialog marked with `setCovered`, and in a hidden document. `herceg-grid`,
  `herceg-grid-pivot`, and
  `herceg-grid-remote` mount grids, also through each adapter
  (`herceg-react-grid` and the others), `herceg-grid-remote-pivot` a
  remote pivot, and `herceg-grid-memory` a remote grid over
  `memorySource`; `herceg-grid-presentation` adds
  looks, a bar cell, and links, `herceg-grid-sparklines` a sparkline
  column, and `herceg-grid-export` a CSV download; `herceg-fields` is a
  field display alone, and `herceg-line-fields` and `herceg-grid-fields`
  a line chart and a grid given one. `herceg-pivot` pivots without a DOM;
  `herceg-pdf`, `herceg-pdf-fonts`,
  `herceg-pdf-document` (a two-chart A4 report), `herceg-spec-pdf` (one
  buffered spec), and `herceg-image` export; `herceg-web` is the page
  script `herceg.web` serves, split into chunks as the other entries are
  (Python's build serves it in two files, 216 KiB gzip), and `herceg-web-heatmap`,
  `herceg-web-segment`, and `herceg-web-dashboard` add the mark families
  those pages load. None has a counterpart among the other
  libraries' entries.
- **What a line chart carries.** Styles, positioned guides, and layout
  options are plain values, so every chart carries their code (about
  7 KiB), and the model keeps band-axis, legend-layout, right-axis, and
  panel logic a line chart may not use. Every chart takes state options,
  conditional writes, item and series selections, and pins without an
  import (about 4.5 KiB), fits its automatic ticks to their labels (about
  1.2 KiB), keeps items' identities and revisions (about 1 KiB), and
  counts what its marks leave out for its description and
  `getOmissions()`. Each mark brings its own drawing code, and facets,
  breaks, row selections, and hydration come only with the functions that
  make them.
- **What loads after the first frame.** Of the interaction controller's
  28.5 KiB, pinned tooltips and dragged rules take about 4.5 KiB,
  keyboard stops and announcements in screen order about 3.3 KiB, picking
  and inspection about 2.8 KiB, selecting by pointer and keys about
  1.3 KiB, and clickable items about 1.1 KiB; the rest is tooltips, the
  pointer, the wheel, and keys. The check of options, 7.3 KiB, is mostly
  the list of the options each function takes (about 6.2 KiB).
- **A first hover while the controller loads**, a trusted move as
  `createChart` returns, shows its tooltip ~20 ms after the move (~3 ms
  with the chunks cached), and ~106 ms with 100 ms of network latency,
  one round trip for the controller's chunk. Without that latency, a move
  asked for 10 ms after mounting reaches the page ~19–24 ms after it (the
  runner's dispatch included), when the controller has loaded, and moves
  asked for 10 to 100 ms after show their tooltips in ~2.6–3.1 ms (`npm
  run bench:first-hover`, `benchmarks/results/first-hover.json`).

<!-- results:size -->
| Entry | Version | Minified KiB | Gzip KiB | Brotli KiB | Required CSS, gzip KiB | After the first frame, gzip KiB | Optional chunks, gzip KiB |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| chartjs-auto | 4.5.1 | 246.8 | 79.9 | 69.3 | - | - | - |
| chartjs-line | 4.5.1 | 196.4 | 63.7 | 56.0 | - | - | - |
| echarts-full | 6.1.0 | 1107.9 | 370.5 | 302.3 | - | - | - |
| echarts-line | 6.1.0 | 490.7 | 166.8 | 142.7 | - | - | - |
| herceg-area | 0.1.0 (b78bcd57) | 256.5 | 100.1 | 88.4 | - | 35.8 | 208.4 |
| herceg-bar | 0.1.0 (b78bcd57) | 265.2 | 105.2 | 92.8 | - | 35.8 | 206.6 |
| herceg-contour | 0.1.0 (b78bcd57) | 240.3 | 95.0 | 84.3 | - | 35.8 | 204.5 |
| herceg-fields | 0.1.0 (b78bcd57) | 25.0 | 9.6 | 8.8 | - | - | - |
| herceg-geo-tiles | 0.1.0 (b78bcd57) | 291.6 | 115.3 | 102.0 | - | 35.8 | 203.0 |
| herceg-geo | 0.1.0 (b78bcd57) | 291.5 | 115.3 | 101.8 | - | 35.8 | 203.0 |
| herceg-grid-export | 0.1.0 (b78bcd57) | 203.1 | 74.5 | 66.2 | - | - | - |
| herceg-grid-fields | 0.1.0 (b78bcd57) | 195.6 | 71.5 | 63.8 | - | - | - |
| herceg-grid-memory | 0.1.0 (b78bcd57) | 308.0 | 110.1 | 98.5 | - | - | 3.7 |
| herceg-grid-pivot | 0.1.0 (b78bcd57) | 254.5 | 91.2 | 80.8 | - | - | - |
| herceg-grid-presentation | unknown | 198.9 | 72.7 | 64.8 | - | - | - |
| herceg-grid-remote-pivot | 0.1.0 (b78bcd57) | 181.1 | 64.4 | 57.7 | - | - | 3.8 |
| herceg-grid-remote | 0.1.0 (b78bcd57) | 213.6 | 74.9 | 66.9 | - | - | 6.3 |
| herceg-grid-sparklines | 0.1.0 (b78bcd57) | 211.8 | 77.5 | 68.9 | - | - | - |
| herceg-grid | 0.1.0 (b78bcd57) | 195.5 | 71.5 | 63.7 | - | - | - |
| herceg-heatmap | 0.1.0 (b78bcd57) | 251.1 | 98.7 | 87.5 | - | 35.8 | 210.4 |
| herceg-image | 0.1.0 (b78bcd57) | 493.0 | 195.6 | 174.8 | - | - | 3.2 |
| herceg-line-fields | 0.1.0 (b78bcd57) | 221.2 | 87.2 | 77.4 | - | 35.8 | 208.4 |
| herceg-line | 0.1.0 (b78bcd57) | 221.1 | 87.2 | 77.5 | - | 35.8 | 208.4 |
| herceg-lineage | 0.1.0 (b78bcd57) | 421.8 | 162.3 | 142.4 | - | 35.8 | 194.6 |
| herceg-pdf-document | 0.1.0 (b78bcd57) | 510.1 | 201.5 | 179.8 | - | - | 3.2 |
| herceg-pdf-fonts | 0.1.0 (b78bcd57) | 533.2 | 210.6 | 187.5 | - | - | 3.2 |
| herceg-pdf | 0.1.0 (b78bcd57) | 510.0 | 201.5 | 179.7 | - | - | 3.2 |
| herceg-pivot | 0.1.0 (b78bcd57) | 81.6 | 28.1 | 25.4 | - | - | - |
| herceg-react-grid-pivot | 0.1.0 (b78bcd57) | 256.1 | 91.7 | 81.4 | - | - | - |
| herceg-react-grid-remote | 0.1.0 (b78bcd57) | 218.3 | 76.8 | 68.5 | - | - | 6.3 |
| herceg-react-grid | 0.1.0 (b78bcd57) | 200.2 | 73.2 | 65.3 | - | - | - |
| herceg-react-line-hydrated | 0.1.0 (b78bcd57) | 233.7 | 92.4 | 81.8 | - | 35.8 | 208.4 |
| herceg-react-line | 0.1.0 (b78bcd57) | 228.5 | 90.1 | 79.9 | - | 35.8 | 208.4 |
| herceg-scatter | 0.1.0 (b78bcd57) | 247.0 | 97.9 | 86.7 | - | 35.8 | 206.8 |
| herceg-segment | 0.1.0 (b78bcd57) | 251.9 | 100.3 | 89.0 | - | 35.8 | 201.6 |
| herceg-spec-pdf | 0.1.0 (b78bcd57) | 1602.4 | 606.3 | 509.1 | - | - | 18.9 |
| herceg-svelte-grid-pivot | 0.1.0 (b78bcd57) | 256.6 | 91.9 | 81.5 | - | - | - |
| herceg-svelte-grid-remote | 0.1.0 (b78bcd57) | 219.5 | 77.1 | 68.7 | - | - | 6.3 |
| herceg-svelte-grid | 0.1.0 (b78bcd57) | 201.5 | 73.6 | 65.5 | - | - | - |
| herceg-svelte-line | 0.1.0 (b78bcd57) | 230.6 | 90.8 | 80.5 | - | 35.8 | 208.4 |
| herceg-vue-grid-pivot | 0.1.0 (b78bcd57) | 256.4 | 91.8 | 81.5 | - | - | - |
| herceg-vue-grid-remote | 0.1.0 (b78bcd57) | 219.8 | 77.3 | 68.9 | - | - | 6.3 |
| herceg-vue-grid | 0.1.0 (b78bcd57) | 201.7 | 73.7 | 65.7 | - | - | - |
| herceg-vue-line | 0.1.0 (b78bcd57) | 229.7 | 90.5 | 80.2 | - | 35.8 | 208.4 |
| herceg-web-dashboard | 0.1.0 (b78bcd57) | 884.4 | 349.8 | 312.7 | - | 33.1 | 397.7 |
| herceg-web-heatmap | 0.1.0 (b78bcd57) | 688.3 | 273.0 | 244.3 | - | 33.0 | 473.5 |
| herceg-web-segment | 0.1.0 (b78bcd57) | 660.3 | 263.0 | 235.4 | - | 33.0 | 483.6 |
| herceg-web | 0.1.0 (b78bcd57) | 616.6 | 244.1 | 218.2 | - | 33.0 | 502.3 |
| plotly-basic | 4.1.2 | 1184.3 | 391.4 | 325.2 | - | - | - |
| plotly-full | 4.1.2 | 4699.6 | 1432.7 | 1084.5 | - | - | - |
| tanstack-line | 1.0.0 | 125.5 | 44.4 | 39.4 | - | - | - |
| uplot | 1.6.32 | 50.9 | 22.5 | 20.4 | 0.7 | - | - |
<!-- /results:size -->

## Page startup

How long does a visitor wait for a chart? The first three columns measure
navigation to the first verified frame, with an empty cache, with scripts
and styles cached, and with an empty cache on simulated Slow 4G. Times are
in ms, median ± median absolute deviation. The cold breakdown gives time
from navigation through script evaluation (including download and
compilation), then chart creation through the frame. Making the data and
container falls between them. The medians need not add up.

On the small line chart Herceg transfers less than ECharts and Plotly and
more than uPlot, TanStack Charts and Chart.js. That matters most on Slow
4G, where Herceg comes fourth of six in every engine. Cold local visits
put Herceg behind uPlot, TanStack Charts and Chart.js in Chrome and
Firefox, and close to them in WebKit. Its first chart creation takes
longer than later ones (cold "create to frame" against the warm
[initial render](#initial-render)), as the code runs for the first time.
Local visits also pay for the first layout and draw, even with cached assets.
A frame can precede interaction readiness. See the [first hover measurements](../benchmarks/README.md#first-hover)
for input while code loads and the [page load method](../benchmarks/README.md#page-loads)
for cache checks and what each bundle includes.

<!-- results:startup -->
### Chrome 158.0.8127.108 (2026-12-14, 14a79c05)

One chart kind per page, gzip. KiB counts response bodies, including dynamic imports completed by the frame.

| Scenario · library | Cold | Cached assets | Slow 4G | To evaluation (cold) | Create to frame (cold) | Cold KiB |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| line-small-init · herceg | 44.0 ± 2.38 | 35.8 ± 0.38 | 806 ± 0.41 | 15.5 ± 0.77 | 27.6 ± 1.67 | 99.1 |
| line-small-init · echarts | 59.6 ± 1.17 | 46.9 ± 1.54 | 1230 ± 0.15 | 22.9 ± 0.31 | 36.1 ± 1.09 | 172.5 |
| line-small-init · chartjs | 36.6 ± 1.67 | 28.1 ± 1.03 | 687 ± 1.12 | 15.0 ± 0.73 | 21.3 ± 0.70 | 69.3 |
| line-small-init · plotly | 98.2 ± 2.27 | 32.4 ± 3.48 | 2422 ± 0.75 | 75.7 ± 2.04 | 22.0 ± 0.30 | 397.5 |
| line-small-init · tanstack | 28.4 ± 1.79 | 18.1 ± 0.73 | 580 ± 0.30 | 13.0 ± 1.08 | 13.4 ± 0.91 | 50.1 |
| line-small-init · uplot | 30.4 ± 1.52 | 13.8 ± 0.52 | 472 ± 0.46 | 18.9 ± 1.33 | 10.8 ± 0.20 | 28.3 |
| line-medium-init · herceg | 49.4 ± 1.39 | 39.1 ± 1.02 | 813 ± 1.13 | 15.3 ± 0.45 | 30.6 ± 1.74 | 99.1 |
| line-medium-init · echarts | 77.1 ± 4.03 | 76.2 ± 4.22 | 1253 ± 0.08 | 23.0 ± 0.20 | 51.4 ± 3.38 | 172.5 |
| line-medium-init · chartjs | 47.9 ± 0.92 | 38.6 ± 2.05 | 697 ± 0.59 | 15.1 ± 0.05 | 30.4 ± 0.16 | 69.3 |
| line-medium-init · plotly | 122 ± 2.74 | 62.4 ± 1.53 | 2444 ± 1.48 | 75.5 ± 1.55 | 44.3 ± 0.77 | 397.5 |
| line-medium-init · tanstack | 77.7 ± 2.23 | 69.1 ± 1.07 | 629 ± 0.24 | 13.2 ± 0.23 | 61.2 ± 1.50 | 50.1 |
| line-medium-init · uplot | 35.7 ± 0.29 | 19.5 ± 2.02 | 477 ± 0.77 | 18.8 ± 0.47 | 13.9 ± 0.35 | 28.3 |
| bar-small-init · herceg | 44.0 ± 1.06 | 31.8 ± 1.84 | 897 ± 0.19 | 16.5 ± 0.20 | 27.1 ± 0.66 | 117.0 |
| bar-small-init · echarts | 46.3 ± 0.49 | 34.3 ± 0.70 | 1210 ± 1.78 | 22.7 ± 0.92 | 22.2 ± 0.89 | 170.2 |
| bar-small-init · chartjs | 32.1 ± 0.80 | 22.7 ± 0.80 | 620 ± 0.85 | 13.6 ± 0.26 | 17.9 ± 1.02 | 56.9 |
| bar-small-init · plotly | 98.1 ± 0.83 | 27.6 ± 0.06 | 2420 ± 3.42 | 76.5 ± 0.44 | 22.4 ± 0.53 | 397.4 |
| bar-small-init · tanstack | 24.3 ± 0.98 | 13.7 ± 0.12 | 553 ± 0.41 | 12.5 ± 0.52 | 11.0 ± 0.18 | 45.2 |
| bar-small-init · uplot | n/a | n/a | n/a | n/a | n/a | n/a |
| scatter-medium-init · herceg | 46.5 ± 1.93 | 39.0 ± 0.85 | 866 ± 1.63 | 16.3 ± 0.34 | 29.5 ± 1.98 | 109.9 |
| scatter-medium-init · echarts | 137 ± 3.29 | 140 ± 6.09 | 1272 ± 6.41 | 21.6 ± 1.39 | 111 ± 5.56 | 166.1 |
| scatter-medium-init · chartjs | 40.7 ± 0.51 | 29.5 ± 1.60 | 615 ± 1.36 | 14.7 ± 0.68 | 24.5 ± 1.10 | 54.5 |
| scatter-medium-init · plotly | 169 ± 2.37 | 131 ± 8.54 | 2495 ± 1.30 | 72.8 ± 2.03 | 95.4 ± 1.34 | 397.5 |
| scatter-medium-init · tanstack | 70.7 ± 1.49 | 57.1 ± 0.80 | 570 ± 1.09 | 11.8 ± 0.76 | 54.9 ± 3.90 | 40.3 |
| scatter-medium-init · uplot | n/a | n/a | n/a | n/a | n/a | n/a |
| heatmap-medium-init · herceg | 44.8 ± 1.25 | 35.4 ± 2.31 | 869 ± 1.47 | 16.4 ± 0.52 | 28.0 ± 1.24 | 110.6 |
| heatmap-medium-init · echarts | 93.4 ± 1.25 | 82.8 ± 1.11 | 1289 ± 4.16 | 22.7 ± 0.70 | 70.7 ± 1.12 | 175.8 |
| heatmap-medium-init · chartjs | n/a | n/a | n/a | n/a | n/a | n/a |
| heatmap-medium-init · plotly | 178 ± 2.97 | 51.7 ± 1.58 | 2989 ± 2.16 | 153 ± 2.68 | 24.5 ± 0.15 | 494.2 |
| heatmap-medium-init · tanstack | 83.9 ± 2.34 | 75.3 ± 0.27 | 620 ± 2.21 | 12.8 ± 0.53 | 71.6 ± 2.09 | 47.0 |
| heatmap-medium-init · uplot | n/a | n/a | n/a | n/a | n/a | n/a |

### Firefox 155.0 (2026-12-14, 14a79c05)

One chart kind per page, gzip. KiB counts response bodies, including dynamic imports completed by the frame.

| Scenario · library | Cold | Cached assets | Slow 4G | To evaluation (cold) | Create to frame (cold) | Cold KiB |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| line-small-init · herceg | 134 ± 2.08 | 42.2 ± 0.42 | 858 ± 2.98 | 116 ± 2.14 | 16.0 ± 0.60 | 91.7 |
| line-small-init · echarts | 154 ± 5.40 | 62.6 ± 1.88 | 1289 ± 5.00 | 129 ± 4.34 | 23.9 ± 2.02 | 172.5 |
| line-small-init · chartjs | 127 ± 2.56 | 40.8 ± 1.00 | 741 ± 0.78 | 106 ± 2.28 | 19.3 ± 0.56 | 69.3 |
| line-small-init · plotly | 180 ± 4.60 | 91.7 ± 2.18 | 2461 ± 3.56 | 162 ± 2.38 | 17.9 ± 1.80 | 397.5 |
| line-small-init · tanstack | 121 ± 2.68 | 37.1 ± 0.90 | 638 ± 1.14 | 103 ± 1.76 | 18.3 ± 0.66 | 50.1 |
| line-small-init · uplot | 117 ± 1.30 | 22.6 ± 0.74 | 521 ± 3.18 | 108 ± 1.32 | 8.54 ± 0.18 | 28.3 |
| line-medium-init · herceg | 139 ± 1.36 | 48.3 ± 1.12 | 863 ± 1.52 | 115 ± 1.52 | 20.2 ± 0.42 | 91.7 |
| line-medium-init · echarts | 170 ± 4.82 | 80.9 ± 0.20 | 1297 ± 5.02 | 130 ± 1.10 | 39.9 ± 1.94 | 172.5 |
| line-medium-init · chartjs | 145 ± 1.90 | 54.5 ± 1.30 | 750 ± 3.20 | 112 ± 0.74 | 30.6 ± 1.10 | 69.3 |
| line-medium-init · plotly | 221 ± 4.00 | 134 ± 2.08 | 2488 ± 2.34 | 167 ± 2.14 | 49.1 ± 1.26 | 397.5 |
| line-medium-init · tanstack | 199 ± 0.26 | 125 ± 1.56 | 693 ± 3.10 | 104 ± 1.26 | 92.3 ± 0.78 | 50.1 |
| line-medium-init · uplot | 128 ± 2.90 | 31.7 ± 1.46 | 549 ± 4.60 | 111 ± 2.50 | 13.4 ± 0.32 | 28.3 |
| bar-small-init · herceg | 140 ± 7.46 | 45.5 ± 2.32 | 948 ± 1.40 | 124 ± 7.14 | 14.5 ± 0.70 | 109.7 |
| bar-small-init · echarts | 152 ± 3.64 | 60.9 ± 3.04 | 1276 ± 3.52 | 130 ± 3.38 | 21.3 ± 0.50 | 170.2 |
| bar-small-init · chartjs | 123 ± 0.42 | 34.2 ± 1.54 | 676 ± 4.76 | 107 ± 1.62 | 14.8 ± 0.76 | 56.9 |
| bar-small-init · plotly | 179 ± 8.10 | 89.6 ± 2.12 | 2460 ± 1.90 | 164 ± 8.72 | 14.4 ± 0.82 | 397.4 |
| bar-small-init · tanstack | 118 ± 1.68 | 31.3 ± 0.84 | 613 ± 0.14 | 103 ± 1.68 | 14.2 ± 0.22 | 45.2 |
| bar-small-init · uplot | n/a | n/a | n/a | n/a | n/a | n/a |
| scatter-medium-init · herceg | 136 ± 1.00 | 46.2 ± 1.26 | 914 ± 1.40 | 119 ± 0.44 | 15.5 ± 0.12 | 102.5 |
| scatter-medium-init · echarts | 345 ± 6.70 | 256 ± 14.9 | 1375 ± 12.7 | 118 ± 6.20 | 209 ± 13.1 | 166.1 |
| scatter-medium-init · chartjs | 132 ± 0.22 | 44.5 ± 1.08 | 669 ± 2.58 | 106 ± 0.64 | 23.3 ± 0.68 | 54.5 |
| scatter-medium-init · plotly | 308 ± 2.96 | 300 ± 3.70 | 2605 ± 23.0 | 162 ± 4.44 | 144 ± 2.30 | 397.5 |
| scatter-medium-init · tanstack | 189 ± 5.42 | 108 ± 1.44 | 640 ± 3.56 | 102 ± 2.40 | 85.7 ± 2.00 | 40.3 |
| scatter-medium-init · uplot | n/a | n/a | n/a | n/a | n/a | n/a |
| heatmap-medium-init · herceg | 137 ± 3.58 | 46.9 ± 0.26 | 918 ± 1.76 | 117 ± 2.00 | 18.2 ± 0.40 | 103.2 |
| heatmap-medium-init · echarts | 237 ± 7.24 | 168 ± 1.96 | 1362 ± 4.10 | 129 ± 1.28 | 109 ± 1.52 | 175.8 |
| heatmap-medium-init · chartjs | n/a | n/a | n/a | n/a | n/a | n/a |
| heatmap-medium-init · plotly | 191 ± 3.06 | 107 ± 1.24 | 2959 ± 1.52 | 177 ± 2.54 | 13.8 ± 0.16 | 494.2 |
| heatmap-medium-init · tanstack | 215 ± 2.96 | 135 ± 1.98 | 697 ± 3.04 | 106 ± 4.18 | 111 ± 1.14 | 47.0 |
| heatmap-medium-init · uplot | n/a | n/a | n/a | n/a | n/a | n/a |

### WebKit 26.6 (2026-12-14, 14a79c05)

One chart kind per page, gzip. KiB counts response bodies, including dynamic imports completed by the frame.

| Scenario · library | Cold | Cached assets | Slow 4G | To evaluation (cold) | Create to frame (cold) | Cold KiB |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| line-small-init · herceg | 122 ± 0.30 | 22.6 ± 0.10 | 892 ± 0.28 | 105 ± 0.20 | 16.2 ± 0.16 | 99.1 |
| line-small-init · echarts | 135 ± 0.36 | 33.3 ± 0.22 | 1322 ± 0.50 | 109 ± 0.14 | 25.0 ± 0.30 | 172.5 |
| line-small-init · chartjs | 119 ± 0.86 | 17.1 ± 0.04 | 774 ± 0.68 | 106 ± 0.82 | 11.8 ± 0.04 | 69.3 |
| line-small-init · plotly | 150 ± 1.62 | 39.0 ± 0.86 | 2495 ± 2.94 | 127 ± 1.36 | 22.2 ± 0.34 | 397.5 |
| line-small-init · tanstack | 115 ± 4.28 | 20.0 ± 0.80 | 678 ± 0.14 | 104 ± 1.76 | 8.34 ± 0.58 | 50.1 |
| line-small-init · uplot | 123 ± 2.32 | 12.4 ± 1.22 | 563 ± 3.34 | 110 ± 1.58 | 7.34 ± 0.94 | 28.3 |
| line-medium-init · herceg | 135 ± 1.92 | 30.1 ± 0.28 | 903 ± 2.32 | 111 ± 1.62 | 20.8 ± 0.14 | 99.1 |
| line-medium-init · echarts | 159 ± 2.02 | 49.8 ± 1.56 | 1346 ± 3.06 | 117 ± 1.78 | 39.1 ± 0.16 | 172.5 |
| line-medium-init · chartjs | 123 ± 0.30 | 25.2 ± 0.02 | 783 ± 1.36 | 103 ± 0.28 | 17.9 ± 0.04 | 69.3 |
| line-medium-init · plotly | 180 ± 1.00 | 74.1 ± 0.84 | 2522 ± 2.78 | 124 ± 0.98 | 53.8 ± 0.16 | 397.5 |
| line-medium-init · tanstack | 166 ± 0.44 | 59.3 ± 0.88 | 722 ± 3.86 | 108 ± 2.00 | 54.6 ± 1.10 | 50.1 |
| line-medium-init · uplot | 115 ± 0.64 | 15.9 ± 0.02 | 562 ± 0.28 | 102 ± 0.02 | 10.3 ± 0.58 | 28.3 |
| bar-small-init · herceg | 125 ± 0.50 | 22.4 ± 0.26 | 985 ± 0.10 | 109 ± 0.22 | 15.7 ± 0.14 | 117.0 |
| bar-small-init · echarts | 130 ± 1.18 | 26.2 ± 0.18 | 1304 ± 1.38 | 112 ± 0.78 | 18.3 ± 0.64 | 170.2 |
| bar-small-init · chartjs | 112 ± 0.26 | 20.7 ± 0.48 | 710 ± 0.88 | 102 ± 0.32 | 9.52 ± 0.04 | 56.9 |
| bar-small-init · plotly | 152 ± 2.12 | 36.1 ± 0.24 | 2487 ± 3.88 | 129 ± 4.20 | 20.1 ± 0.22 | 397.4 |
| bar-small-init · tanstack | 111 ± 1.28 | 10.5 ± 0.02 | 643 ± 0.50 | 103 ± 0.14 | 7.22 ± 0.72 | 45.2 |
| bar-small-init · uplot | n/a | n/a | n/a | n/a | n/a | n/a |
| scatter-medium-init · herceg | 138 ± 1.10 | 27.8 ± 0.20 | 968 ± 1.48 | 116 ± 0.46 | 19.8 ± 0.24 | 109.9 |
| scatter-medium-init · echarts | 525 ± 3.76 | 417 ± 2.26 | 1694 ± 0.94 | 120 ± 0.12 | 403 ± 3.90 | 166.1 |
| scatter-medium-init · chartjs | 138 ± 2.44 | 22.8 ± 0.80 | 704 ± 1.06 | 120 ± 2.14 | 15.9 ± 0.22 | 54.5 |
| scatter-medium-init · plotly | 220 ± 0.72 | 113 ± 0.48 | 2560 ± 0.52 | 122 ± 0.34 | 96.3 ± 0.40 | 397.5 |
| scatter-medium-init · tanstack | 172 ± 7.10 | 57.1 ± 0.88 | 669 ± 0.94 | 118 ± 6.48 | 50.8 ± 1.34 | 40.3 |
| scatter-medium-init · uplot | n/a | n/a | n/a | n/a | n/a | n/a |
| heatmap-medium-init · herceg | 125 ± 1.54 | 24.3 ± 0.08 | 953 ± 0.48 | 107 ± 1.16 | 17.1 ± 0.12 | 110.6 |
| heatmap-medium-init · echarts | 375 ± 10.1 | 267 ± 12.9 | 1563 ± 10.8 | 112 ± 2.00 | 265 ± 7.22 | 175.8 |
| heatmap-medium-init · chartjs | n/a | n/a | n/a | n/a | n/a | n/a |
| heatmap-medium-init · plotly | 166 ± 0.58 | 49.1 ± 0.84 | 2995 ± 2.16 | 136 ± 0.34 | 30.0 ± 0.16 | 494.2 |
| heatmap-medium-init · tanstack | 167 ± 0.18 | 69.8 ± 0.50 | 708 ± 2.06 | 101 ± 1.28 | 64.3 ± 0.36 | 47.0 |
| heatmap-medium-init · uplot | n/a | n/a | n/a | n/a | n/a | n/a |
<!-- /results:startup -->

## Initial render

After page load and warmup, time from calling the library until rendering is complete and the next frame
has been produced. Libraries that need a different input format convert the
shared typed-array dataset inside the timed operation, as an application with
columnar data would. Scenarios marked large use each library's documented
large-data configuration (see the renderer line under Environment). Libraries
that render progressively (ECharts scatter and heatmap series) show part of
the chart early; the first-frame time is given in parentheses when it is
much lower than the time to complete rendering.

<!-- results:init -->
| Scenario (ms, median ± MAD) | herceg | echarts | chartjs | plotly | tanstack | uplot |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| line-small-init (4 series x 200 points) | 0.89 ± 0.18 | 1.44 ± 0.26 | 1.33 ± 0.09 | 2.67 ± 0.29 | 1.26 ± 0.09 | 0.41 ± 0.08 |
| line-medium-init (10 series x 5,000 points) | 2.39 ± 0.13 | 12.7 ± 0.98 | 5.11 ± 0.34 | 19.7 ± 0.88 | 34.2 ± 1.17 | 2.14 ± 0.10 |
| line-large-init (1 series x 1,000,000 points) | 4.23 ± 0.16 | 130 ± 4.60 | 15.5 ± 1.55 | 298 ± 5.49 | 764 ± 45.9 | 5.58 ± 0.18 |
| area-medium-init (3 filled series x 5,000 points) | 1.15 ± 0.21 | 4.68 ± 0.46 | 2.96 ± 0.27 | 8.64 ± 0.40 | 13.6 ± 0.51 | 0.98 ± 0.12 |
| bar-small-init (12 categories x 3 series) | 0.59 ± 0.14 | 1.03 ± 0.21 | 0.71 ± 0.16 | 2.32 ± 0.14 | 0.48 ± 0.05 | n/a |
| bar-medium-init (100 categories x 4 series) | 1.17 ± 0.16 | 2.40 ± 0.37 | 1.69 ± 0.16 | 6.28 ± 0.31 | 2.59 ± 0.20 | n/a |
| scatter-medium-init (10,000 points) | 2.13 ± 0.26 | 55.1 ± 1.63 (first frame 5.00) | 3.95 ± 0.50 | 72.4 ± 2.46 | 28.2 ± 3.68 | n/a |
| scatter-large-init (200,000 points) | 3.93 ± 0.26 | 51.5 ± 2.85 (first frame 34.8) | 63.9 ± 4.29 | 43.6 ± 4.24 | incorrect | n/a |
| heatmap-medium-init (100 x 100 cells) | 1.45 ± 0.21 | 24.7 ± 1.79 (first frame 5.18) | n/a | 2.93 ± 0.33 | 36.5 ± 2.47 | n/a |
| heatmap-large-init (500 x 500 cells) | 11.1 ± 0.28 | 8710 ± 222 (first frame 63.5) | n/a | 28.7 ± 1.88 | incorrect | n/a |
| candlestick-small-init (200 candles, each drawn by every library) | 0.91 ± 0.16 | 1.87 ± 0.20 | n/a | 3.35 ± 0.16 | n/a | n/a |
| candlestick-large-init (100,000 candles; each library's large-data strategy) | 5.72 ± 0.31 | 49.0 ± 4.33 (first frame 36.1) | n/a | 645 ± 15.3 | n/a | n/a |
| bubble-medium-init (10,000 points sized and colored by two fields) | 3.10 ± 0.17 | 61.5 ± 0.95 (first frame 6.14) | 58.4 ± 0.51 | 99.4 ± 2.80 | n/a | n/a |
| histogram-medium-init (10,000 values in bins 5 wide from 25, x from 25 to 175) | 0.74 ± 0.10 | n/a | n/a | 3.38 ± 0.32 | n/a | n/a |
| histogram-large-init (1,000,000 values in bins 5 wide from 25, x from 25 to 175) | 9.15 ± 0.42 | n/a | n/a | 66.4 ± 3.21 | n/a | n/a |
| line-massive-init (1 series x 10,000,000 points) | 26.6 ± 1.62 | 2003 ± 140 | 236 ± 11.0 | 2647 ± 34.8 | error | 42.1 ± 1.49 |
| scatter-massive-init (1,000,000 points) | 13.6 ± 0.82 | 260 ± 10.4 (first frame 136) | 389 ± 3.11 | 164 ± 5.06 | incorrect | n/a |
<!-- /results:init -->

## Full data replacement

<!-- results:update -->
| Scenario (ms, median ± MAD) | herceg | echarts | chartjs | plotly | tanstack | uplot |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| line-medium-update (replace 10 x 5,000 points) | 1.14 ± 0.13 | 11.8 ± 1.26 | 3.64 ± 0.25 | 18.0 ± 0.24 | 33.3 ± 0.81 | 0.99 ± 0.15 |
| line-large-update (replace 1,000,000 points) | 3.26 ± 0.08 | 161 ± 5.80 | 12.9 ± 0.90 | 263 ± 3.39 | 686 ± 11.1 | 4.84 ± 0.07 |
| bar-medium-update (replace 100 x 4 bars) | 0.63 ± 0.09 | 1.66 ± 0.12 | 1.28 ± 0.09 | 4.84 ± 0.26 | 2.36 ± 0.13 | n/a |
| scatter-medium-update (replace 10,000 points) | 1.60 ± 0.17 | 58.4 ± 2.42 (first frame 6.53) | 3.45 ± 0.16 | 60.5 ± 0.91 | 41.1 ± 2.19 | n/a |
| heatmap-medium-update (replace 100 x 100 cells) | 0.74 ± 0.11 | 23.9 ± 1.23 (first frame 4.41) | n/a | 2.99 ± 0.26 | 43.3 ± 1.56 | n/a |
<!-- /results:update -->

## Streaming

One tick appends points to every series, drops the oldest points to keep the
window size, and waits for the next frame. Each library uses its documented
live-data path: `setOption` (ECharts), array mutation plus `update('none')`
(Chart.js), `extendTraces` with `maxPoints` (Plotly), a new definition
(TanStack Charts), and `setData` (uPlot).

<!-- results:stream -->
| Scenario (ms, median ± MAD) | herceg | echarts | chartjs | plotly | tanstack | uplot |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| stream-dashboard-chart (15 series, 3,000-point window, +1 point per tick) | 1.12 ± 0.07 | 9.84 ± 0.31 | 3.04 ± 0.16 | 18.1 ± 0.32 | 28.8 ± 0.33 | 0.77 ± 0.03 |
| stream-large (1 series, 100,000-point window, +100 points per tick) | 0.74 ± 0.09 | 16.6 ± 1.53 | 2.50 ± 0.10 | 28.4 ± 0.59; WebGL done 32.5 ± 0.33 | 53.3 ± 0.96 | 0.86 ± 0.04 |
| stream-massive (1 series, 1,000,000-point window, +10,000 points per tick) | 1.28 ± 0.09 | 152 ± 1.66 | 17.4 ± 0.10 | 263 ± 2.36; WebGL done 279 ± 2.66 | 641 ± 31.1 | 5.28 ± 0.08 |
<!-- /results:stream -->

### Paced ingestion

A timer appends data at a fixed rate for five seconds while the display runs
at its normal refresh rate; each library decides when to render. A frame
interval spanning k refresh periods counts as k - 1 dropped frames. When a
library blocks the main thread, the timer fires less often and the achieved
ingestion rate drops below the target.

<!-- results:ingest -->
| Scenario (frame interval p50 / p95 / p99, dropped frames, achieved ingest rate) | herceg | echarts | chartjs | plotly | tanstack | uplot |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| ingest-chart-10hz (15 series, 3,000-point window, +1 point at 10 Hz) | 16.7 / 17.1 / 17.5 ms, 0 dropped, 10 Hz | 16.7 / 17.1 / 17.6 ms, 0.5 dropped, 10 Hz | 16.7 / 17.0 / 17.5 ms, 0 dropped, 10 Hz | 16.7 / 16.7 / 17.6 ms, 1 dropped, 10 Hz | 16.7 / 16.7 / 17.5 ms, 2 dropped, 10 Hz | 16.7 / 17.2 / 17.6 ms, 0 dropped, 10 Hz |
| ingest-chart-60hz (15 series, 3,000-point window, +1 point at 60 Hz) | 16.7 / 17.4 / 17.6 ms, 0 dropped, 62 Hz | 16.7 / 17.1 / 17.6 ms, 0 dropped, 62 Hz | 16.7 / 17.1 / 17.6 ms, 0 dropped, 62 Hz | 16.7 / 33.3 / 33.3 ms, 30.5 dropped, 53 Hz | 33.3 / 33.4 / 44.1 ms, 132 dropped, 33 Hz | 16.7 / 17.3 / 17.6 ms, 0 dropped, 62 Hz |
| ingest-chart-100hz (15 series, 3,000-point window, +1 point at 100 Hz) | 16.7 / 17.3 / 17.6 ms, 0 dropped, 100 Hz | 16.7 / 16.7 / 17.5 ms, 0 dropped, 96 Hz | 16.7 / 17.1 / 17.4 ms, 0 dropped, 100 Hz | 16.7 / 33.3 / 33.4 ms, 27.5 dropped, 54 Hz | 33.3 / 33.3 / 44.3 ms, 132 dropped, 33 Hz | 16.7 / 17.3 / 17.6 ms, 0 dropped, 100 Hz |
| ingest-large-100hz (1 series, 100,000-point window, +10 points at 100 Hz) | 16.7 / 17.2 / 17.5 ms, 0 dropped, 100 Hz | 16.7 / 16.7 / 17.5 ms, 0 dropped, 61 Hz | 16.7 / 16.9 / 17.4 ms, 0 dropped, 100 Hz | 33.3 / 33.3 / 34.1 ms, 127.5 dropped, 34 Hz | 50.0 / 66.7 / 83.3 ms, 210 dropped, 18 Hz | 16.7 / 17.3 / 17.6 ms, 0 dropped, 100 Hz |
| ingest-dashboard-10hz (10 charts x 15 series x 3,000 points, +1 point per series at 10 Hz) | 16.7 / 17.2 / 17.5 ms, 0.5 dropped, 10 Hz | 16.7 / 100.0 / 100 ms, 181 dropped, 10 Hz | 16.7 / 17.4 / 17.7 ms, 1.5 dropped, 10 Hz | 167 / 183 / 183 ms, 269 dropped, 6 Hz | 300 / 350 / 400 ms, 285 dropped, 3 Hz | 16.7 / 17.2 / 17.5 ms, 0 dropped, 10 Hz |
| ingest-chart-60hz-60s (15 series, 3,000-point window, +1 point at 60 Hz for 60 s) | 16.7 / 17.3 / 17.6 ms, 0 dropped, 62 Hz | 16.7 / 16.8 / 17.5 ms, 0 dropped, 62 Hz | 16.7 / 17.0 / 17.5 ms, 0 dropped, 62 Hz | 16.7 / 33.3 / 33.3 ms, 382 dropped, 54 Hz | 33.3 / 33.6 / 50.0 ms, 1632 dropped, 33 Hz | 16.7 / 17.1 / 17.6 ms, 0 dropped, 62 Hz |
<!-- /results:ingest -->

## Interaction

Real pointer moves (Chrome DevTools Protocol input) aimed at data points, to
the end of the next frame, with tooltips enabled. Moves are spaced 70 ms apart
so throttled hover handlers run for each event, which lets an otherwise idle
CPU lower its clocks between them: the same build's hover rows measure
several times higher on an idle machine than on a busy one (Herceg's
1.8–2.6 ms on an idle machine against 0.2–0.3 ms with a busy loop beside
the browser in a Chrome 157 session; Apple M6), so compare them within one
run (`benchmarks/README.md`, "Timing"). The rows below ran on a shared
machine whose other processes were often busy, which can lower hover rows
by amounts that differ from row to row (see [Environment](#environment)).
Zoom scenarios change the x
range through each library's documented zoom path (see
`benchmarks/README.md`); Plotly keeps its full-data y range while zooming,
the others rescale y to the visible points. "error" means the library's tab
crashed (out of memory) or the scenario timed out.

Frame timings end with the frame's main-thread work; GPU drawing,
rasterization, and compositing come after, for every library. Where a page
draws with WebGL, a second run in a fresh page times the same steps until
the GPU has finished its WebGL drawing too ("WebGL done"). Plotly's line
zooms show the difference: ~0.9 ms to the frame at 10M points, ~13 ms
until its GPU has drawn the step, so in a sequence of steps its display
falls behind with no sign of it in the frame timings. Herceg and the other
libraries draw lines on 2D canvases, whose GPU rasterization no timing here
includes (see `benchmarks/README.md`, "WebGL drawing finished").

A sweep of moves every 8 ms for 60 s over the 10 x 5,000-point chart, with
the display's refresh on (`hover-trace-line-medium-60s`, in
`benchmarks/results/browser.json`), keeps the CPU awake: a move shows its
item in a median 2.5 ms for Herceg, 1.8 ms for uPlot, 2.8 ms for Chart.js,
3.5 ms for ECharts, and 11 ms for Plotly, with p95s of 3.1 ms (Herceg),
3.1 (uPlot), and 3.4 (Chart.js).
Herceg's, uPlot's, and Chart.js's frames show the latest move every time,
ECharts' 89% of the time and Plotly's 1%; TanStack's readout fails the check as below. The
contour rows of the zoom table (`zoom-contour-*`) are Herceg's alone, as no
other library's adapter draws contours: a 2000 x 2000 field's lines or
bands zoomed in eight halvings and back out (`benchmarks/README.md`,
"Contours zoomed").

<!-- results:interaction -->
| Scenario (ms, median ± MAD) | herceg | echarts | chartjs | plotly | tanstack | uplot |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| hover-line-medium (pointer moves over 10 x 5,000 points) | 2.69 ± 0.13 | 11.7 ± 0.50 | 3.55 ± 0.32 | 10.9 ± 0.40 | incorrect | 2.22 ± 0.12 |
| hover-line-large (pointer moves over 1,000,000 points) | 1.84 ± 0.18 | 4.67 ± 0.35 | 1.89 ± 0.25 | 439 ± 182; WebGL done 436 ± 181 | 87.6 ± 1.37 | 1.45 ± 0.13 |
| hover-scatter-medium (pointer moves over 10,000 points) | 1.80 ± 0.07 | 6.94 ± 0.83 | 7.48 ± 0.31 | 18.1 ± 1.18 | 15.2 ± 1.25 | n/a |

| Scenario (ms, median ± MAD) | herceg | echarts | chartjs | plotly | tanstack | uplot |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| zoom-line-large (x ranges of 50%, 10%, and 1% of 1,000,000 points, panning) | 0.77 ± 0.31 | 5.80 ± 0.47 | 1.46 ± 0.33 | 0.86 ± 0.13; WebGL done 3.01 ± 0.58 | 55.5 ± 49.3 | 0.83 ± 0.57 |
| zoom-line-massive (x ranges of 50%, 10%, and 1% of 10,000,000 points, panning) | 1.48 ± 0.55 | 49.4 ± 2.38 | 4.92 ± 3.17 | 0.90 ± 0.16; WebGL done 12.8 ± 1.82 | error | 4.71 ± 3.83 |
| zoom-scatter-massive (x ranges of 50%, 10%, and 1% of 1,000,000 points, panning) | 3.40 ± 0.15; WebGL done 6.24 ± 1.07 | 25.3 ± 16.6 | 178 ± 21.8 | 7.51 ± 0.23; WebGL done 9.45 ± 1.30 | 180 ± 151 | n/a |
| zoom-contour-lines (contour lines of a noisy field on a 2,000 x 2,000 grid at 12 levels, 8 zoom steps in and out) | 4.81 ± 3.22 | n/a | n/a | n/a | n/a | n/a |
| zoom-contour-lines-uneven (contour lines of a noisy field on unevenly spaced positions at 12 levels, 8 zoom steps in and out) | 5.30 ± 3.37 | n/a | n/a | n/a | n/a | n/a |
| zoom-contour-bands (contour bands of a noisy field on a 2,000 x 2,000 grid at 12 levels, 8 zoom steps in and out) | 13.4 ± 9.48 | n/a | n/a | n/a | n/a | n/a |
| zoom-contour-bands-uneven (contour bands of a noisy field on unevenly spaced positions at 12 levels, 8 zoom steps in and out) | 13.5 ± 9.68 | n/a | n/a | n/a | n/a | n/a |

| Scenario (ms, median ± MAD) | herceg | echarts | chartjs | plotly | tanstack | uplot |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| resize-line-medium (resize 800x400 <-> 600x300) | 1.30 ± 0.13 | 3.25 ± 0.30 | 6.37 ± 3.14 | 8.80 ± 0.44 | 32.2 ± 1.36 | 1.18 ± 0.23 |
<!-- /results:interaction -->

## Linked selections

Herceg's charts bound to one selection store (`rowSelection`) show the same
rows wherever they are drawn, summaries included: brushing a scatter dims
the rows it leaves out in another scatter, draws the brushed part of each
histogram bar and the brushed values' own box over each box plot's, and a
grid of the same table shows them selected. Measured in Node only (`npm run
bench:core`, Apple M6): brushing a scatter of 1,000,000 points with a
histogram and a box plot following takes ~8 ms a step, ~2 ms of it the
brush's membership (its condition tested over the rows, column by column),
under 1 ms the summaries', and the rest the scatter's scene; none of the
other libraries has an equivalent to measure against, so this is not a
comparison.

- **ECharts.** The brush component (rectangles, polygons, x and y ranges,
  started from the toolbox or the API) styles items in and out of it
  (`inBrush`, `outOfBrush`) and links series of one chart whose data indices
  correspond (`brushLink`). It does not map raw rows into summaries drawn
  from them: a histogram or box plot built from the data shows no selected
  part unless the application filters, aggregates again, and draws another
  series. An instance's image export captures the rendered state, brush
  included; a chart made again from its options needs the brush restored
  by the application.
- **Plotly.** Box and lasso selections set `selectedpoints` on scatter, bar,
  and histogram traces, styled through `selected` and `unselected` (a
  histogram's bars by the bins selected); box traces style their sample
  points only, without quartiles of the selection, and selections link
  charts only through callbacks (Dash in Python). Static export draws what
  the figure carries, so a Python figure needs the browser's selection sent
  back first. Its crossfilter examples filter and redraw rather than show a
  selected part of each summary.
- **TanStack Charts.** `keyedSelection` selects one point by a key (click,
  Enter, or Space) through a controlled signal the application owns, and
  `whenSelected` paints a second, decorative copy of a mark filtered to
  the selected key; `brushX` is a controlled horizontal range with
  keyboard handles, kept in static SVG. Linking charts means sharing that
  state, and what a brushed range selects in another chart, summaries
  included, is the application's to compute and draw.
- **Chart.js** has no selection of data to link (it zooms and pans through
  a plugin).
- **Vega-Lite**, not in the benchmark, draws a crossfilter as two layers: the
  whole data's bars behind bars aggregated after filtering by the
  selection, which is the same picture for histograms; its selection
  parameters take an initial value in the spec, as Herceg's bindings take
  a `selection`.

Bars of groups, totals, or a derived table's aggregates bound to the
source's store with `lineage` follow the same selection: counts, and sums
without negative values, draw their selected part from their bases, and
means, medians, extremes,
deviations, and the other statistics of one aggregate the selected rows'
own over the dimmed whole (a narrower bar, a second point or line); the
rest draw a group partly selected in an outlined "partial" look; their
clicks select the groups' rows of the source. A bar of 1,000 groups'
means following a brush over 1,000,000 rows takes ~3 ms a step in Node,
most of it the brush's membership, which the source's charts share; a
bar of their medians ~14 ms. Vega-Lite's crossfilter aggregates again
after filtering; the others leave it to the application.

Summaries follow a brush's moves: histograms, box plots, boxen, violins,
and layout marks move the rows that left and joined since their last
frame, so a brush step over a million rows with a box plot following
takes ~2.3 ms in Node, ~2 ms of it the brush's membership; a jump
changing more than an eighth of the rows counts anew in ~2.6 ms.

Herceg's own limits: lassos select none of a summary's rows, contours (a
field sampled on a grid) do not show selections, selected statistics
past an axis fitted to the whole are cut at the plot's edge, facet
panels' summaries count their selected rows anew each frame, and
summaries bound through lineage count them by a pass at each change.

## Dashboard

Ten 600x250 line charts, each with 15 series of 3,000 points (450,000 points).
"Refresh" replaces the data of all ten charts in one task.

<!-- results:dashboard -->
| Mount all charts (ms, median ± MAD) | herceg | echarts | chartjs | plotly | tanstack | uplot |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| dashboard (10 charts x 15 series x 3,000 points) | 18.8 ± 1.34 | 80.7 ± 2.85 | 43.3 ± 1.55 | 170 ± 1.50 | 308 ± 3.31 | 14.9 ± 1.17 |

| Refresh all charts (ms, median ± MAD) | herceg | echarts | chartjs | plotly | tanstack | uplot |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| dashboard (10 charts x 15 series x 3,000 points) | 11.2 ± 0.20 | 94.1 ± 0.91 | 33.2 ± 2.74 | 168 ± 0.68 | 309 ± 7.86 | 8.84 ± 0.34 |
<!-- /results:dashboard -->

## Memory

Retained heap is the increase in V8 heap, Blink heap, and ArrayBuffer backing
stores after mounting, measured after forced garbage collection, as the
median of mounts repeated in one page. Canvas bytes are estimated from canvas
dimensions (width x height x 4) and are not part of the heap number. Source
data is created before the baseline and is not included.

The second table counts what the heap leaves out, from one first mount per
fresh page (three pages): the retained heap of that first mount; the growth
of the renderer process's physical footprint (macOS `phys_footprint`, native
allocations, `Path2D` objects, software canvases, and code included); the
GPU memory Chrome attributes to the page (WebGL buffers and drawing buffers,
GPU canvas resources, compositor tiles); and the growth of the GPU process's
footprint, which depends on what ran before and moves by several megabytes
either way, so it is shown but not compared. `benchmarks/README.md`
("Memory") says what each includes and excludes.

<!-- results:memory -->
| Scenario | herceg | echarts | chartjs | plotly | tanstack | uplot |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| memory-line-large (1 chart, 1,000,000 points; source 16 MB) | 0.3 MB heap, 5.1 MB canvas, 30 nodes | 243 MB heap, 5.1 MB canvas, 4 nodes | 49 MB heap, 5.1 MB canvas, 3 nodes | 111 MB heap, 15 MB canvas, 135 nodes | 600 MB heap, 26 MB canvas, 8 nodes | 0.2 MB heap, 5.1 MB canvas, 24 nodes |
| memory-dashboard (10 charts x 15 series x 3,000 points; source 3.9 MB) | 6.2 MB heap, 24 MB canvas, 708 nodes | 115 MB heap, 24 MB canvas, 40 nodes | 58 MB heap, 24 MB canvas, 30 nodes | 49 MB heap, 0.0 MB canvas, 2257 nodes | 274 MB heap, 0.0 MB canvas, 814 nodes | 3.3 MB heap, 24 MB canvas, 1080 nodes |
| memory-small-100 (100 charts x 2 series x 100 points; source 0.3 MB) | 10 MB heap, 0.0 MB canvas, 3037 nodes | 24 MB heap, 72 MB canvas, 400 nodes | 31 MB heap, 72 MB canvas, 300 nodes | 32 MB heap, 0.0 MB canvas, 13061 nodes | 23 MB heap, 0.0 MB canvas, 2274 nodes | 11 MB heap, 72 MB canvas, 3000 nodes |

| First mount in a fresh page (heap; renderer footprint, median ± MAD; GPU memory attributed to the page; GPU process footprint, median ± MAD) | herceg | echarts | chartjs | plotly | tanstack | uplot |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| memory-line-large (1 chart, 1,000,000 points; source 16 MB) | 1.4 MB heap, 7.2 ± 0.0 MB renderer, 14 MB GPU (canvas 5.1, tiles 9.0); GPU process 10 ± 1.3 MB | 244 MB heap, 255 ± 0.7 MB renderer, 5.1 MB GPU (canvas 5.1); GPU process 0.7 ± 0.8 MB | 49 MB heap, 61 ± 0.1 MB renderer, 5.1 MB GPU (canvas 5.1); GPU process 0.6 ± 1.1 MB | 108 MB heap, 132 ± 0.0 MB renderer, 137 MB GPU (WebGL 122, tiles 14); GPU process 176 ± 0.6 MB | 600 MB heap, 657 ± 0.8 MB renderer, 26 MB GPU (canvas 26); GPU process 32 ± 0.9 MB | 0.4 MB heap, 6.0 ± 0.0 MB renderer, 12 MB GPU (canvas 5.1, tiles 7.2); GPU process 12 ± 0.8 MB |
| memory-dashboard (10 charts x 15 series x 3,000 points; source 3.9 MB) | 8.5 MB heap, 21 ± 0.3 MB renderer, 49 MB GPU (canvas 24, tiles 25); GPU process 48 ± 0.0 MB | 117 MB heap, 135 ± 1.5 MB renderer, 24 MB GPU (canvas 24); GPU process 12 ± 4.9 MB | 58 MB heap, 82 ± 0.0 MB renderer, 24 MB GPU (canvas 24); GPU process 19 ± 1.3 MB | 51 MB heap, 69 ± 1.0 MB renderer, 58 MB GPU (tiles 58); GPU process 55 ± 2.3 MB | 274 MB heap, 319 ± 0.8 MB renderer, 58 MB GPU (tiles 58); GPU process 55 ± 0.2 MB | 3.6 MB heap, 31 ± 0.2 MB renderer, 89 MB GPU (canvas 24, tiles 65); GPU process 81 ± 1.6 MB |
| memory-small-100 (100 charts x 2 series x 100 points; source 0.3 MB) | 12 MB heap, 35 ± 0.1 MB renderer, 87 MB GPU (tiles 87); GPU process 84 ± 7.2 MB | 26 MB heap, 48 ± 0.2 MB renderer, 72 MB GPU (canvas 72); GPU process 63 ± 7.1 MB | 32 MB heap, 59 ± 1.0 MB renderer, 72 MB GPU (canvas 72); GPU process 70 ± 3.2 MB | 35 MB heap, 62 ± 0.0 MB renderer, 94 MB GPU (tiles 94); GPU process 90 ± 4.6 MB | 23 MB heap, 43 ± 0.3 MB renderer, 87 MB GPU (tiles 87); GPU process 89 ± 0.4 MB | 12 MB heap, 39 ± 0.3 MB renderer, 144 MB GPU (canvas 72, tiles 72); GPU process 153 ± 1.0 MB |
<!-- /results:memory -->

Counted in full, Herceg's renderer grows least in every scenario but the
million-point line, where uPlot's grows ~1.2 MB less; on the GPU, ECharts and
Chart.js, which draw everything into their canvases, take the least
everywhere:

- One million points: the renderer grows ~7.2 MB for Herceg and ~6.0 MB for
  uPlot, against ~61 MB for Chart.js, ~132 MB for
  Plotly (plus ~137 MB of GPU memory, ~122 MB of it WebGL buffers), ~255 MB
  for ECharts, and ~660 MB for TanStack Charts. On the GPU, Herceg takes
  ~14 MB (the canvas's 5.1 and ~9 MB of compositor tiles for its SVG axes)
  and uPlot ~12 MB, against ~5.1 MB of canvas for ECharts and Chart.js.
  Herceg's first mount keeps ~1.4 MB of heap, more than the 0.32 MB of
  later mounts.
- The ten-chart dashboard: uPlot's retained heap is about half Herceg's
  (~3.3 against ~6.2 MB), but its renderer grows more (~31 against ~21 MB),
  as its `Path2D` paths are native memory, and Chrome attributes ~89 MB of
  GPU memory to its page against ~49 MB for Herceg's. Herceg's ~49 MB is the
  same 24 MB of canvases as ECharts' and Chart.js's (their whole GPU
  memory) plus ~25 MB of compositor tiles: each chart's SVG layer, drawn
  over its canvas, is composited as a layer of the chart's size and takes
  one 1216 x 512 px tile, however little of it the axes and legend cover.
  Plotly and TanStack Charts, drawing SVG, take ~58 MB of tiles each,
  and their renderers grow ~69 and ~319 MB.
- 100 small charts: Herceg's SVG charts take ~87 MB of compositor tiles on
  the GPU (TanStack Charts' ~87 MB, Plotly's ~94 MB), against ~72 MB of
  canvas resources for ECharts and Chart.js and ~144 MB of canvas and tiles
  for uPlot; renderers grow ~35 MB (Herceg) to ~62 MB (Plotly).

## 3D charts

3D layers also compose into subplots beside other chart families. Each
subplot has its own camera, orbit toolbar, keyboard turning, and scoped
camera event; 3D facets are refused. Subplots use CPU rendering and retain
one latest geometry and Canvas raster per panel. Standalone charts retain
the WebGL paths measured below. Plotly provides [3D subplots via scenes](https://plotly.com/javascript/3d-subplots/),
and ECharts GL provides [multiple grid3D viewports](https://github.com/ecomfe/echarts-gl/blob/master/test/grid3D-viewport.html);
TanStack Charts and Chart.js have no built-in 3D families. Competitor
subplot timings have not been measured.

A dedicated [two-panel workload](../benchmarks/results/3d-panels.json)
(Chrome 158.0.8127.108, Apple M6, production build, DPR 1,
1000 × 500 px, two separate 50,000-point tables, five samples of 120 turns
after 30 warmup turns) measures turning one panel on Canvas. The setter
and synchronous paint take a mean of 4.98 ms over the five samples' means
(standard deviation 0.03 ms);
per-turn p50/p95/p99 are 4.97/5.19/5.34 ms. Paced frame intervals are
16.7 ms at all three percentiles. A separate instrumented turn sorts one
panel, projects 50,000 points plus 83 box guides, and traces 50,000 discs;
the other panel only composites cached pixels. Source columns are 2.4 MB;
CDP backing storage rises by 10.72 MB over the empty page, stays unchanged
through 600 further turns, and returns within 6.9 kB of baseline after
destruction and two idle frames. JavaScript heap rises about 3.51 MB;
canvas pixel storage is separate (about 1.80 MB of panel rasters plus
2.00 MB of main canvas). No camera-history cache is retained. These are
Herceg workload measurements, with no relative performance claim.
Reproduce with `node --experimental-strip-types benchmarks/src/three-panels/run.ts --out PATH`.

3D state and controls stay out of charts that do not use them: the line,
grid, and pivot entries carry none of them.

Mounting a 3D chart, and turning its camera through a sequence of angles
(steps of 7 degrees around, tilting between 10 and 50 degrees above the
floor), each to the end of the next frame, in a run of these scenarios alone
(`npm run bench -- --lib herceg,herceg-cpu,plotly --scenario ... --out results/three.json`).
Both libraries project orthographically with a cube box, points 7 px across
of one color, and surfaces colored by height and shaded (their defaults).
Plotly draws every 3D chart with WebGL (gl3d) and turns it through
`relayout` of `scene.camera.eye`. Herceg draws on the GPU (WebGL) from
20,000 points or 10,000 surface cells (a 200 x 200 surface and up), and
below that on a canvas (SVG for small surfaces); `herceg-cpu` is Herceg with
WebGL2 unavailable, so every chart is drawn on the CPU, the baseline its GPU
path is measured against (it refuses surfaces over 250,000 grid points,
so its 1001 x 1001 rows below are refusals). `rotate` timings end with the next frame's script;
"WebGL done" times the same turns, in a second run, until the GPU has
finished drawing them. Herceg's WebGL turns take ~0.2–0.4 ms to the frame
and ~1.9–4.2 ms until drawn; Plotly's take about as long either way (its frames
already wait for its drawing), ~61 ms at a million cells, except its
million-point scatter, ~35 ms to the frame and ~72 ms until drawn. `orbit` turns the camera a step every frame with the
display's refresh on (60 Hz) and reports the intervals between frames,
which include the GPU's work. Memory is the retained heap after mounting,
the median of mounts repeated in one page, then a first mount in a fresh
page counted in full. The median hides Plotly's first-mount cost: its
million-cell surface keeps ~1.4 MB on later mounts but 343 MB of heap on
the first, with ~393 MB of renderer growth and ~358 MB of GPU memory
(~309 MB WebGL); Herceg's keeps ~9.7 MB, with ~33 MB of renderer growth and
~73 MB of GPU memory (~63 MB WebGL).
Herceg's benchmark adapter gives surfaces a matrix table (`fromMatrix`), x
and y once each and z as the grid's heights, as Plotly takes them, so a
surface keeps no row per grid point. ECharts (through ECharts-GL) is not
included.

<!-- results:three -->
- Date: 2026-12-11, commit 7ecbea3c
- Machine: Apple M6, 12 cores, 32 GB, Darwin 27.0.0
- Browser: Chrome 158.0.8127.108 through Playwright 1.63.0 (installed Google Chrome), GPU ANGLE (Apple, ANGLE Metal Renderer: Apple M6, Unspecified Version), headed, idle frames every 17.7 ms
- Viewport 1280x1400, device pixel ratio 2
- Libraries: herceg 0.1.0 (7ecbea3c), herceg-cpu 0.1.0 (7ecbea3c), plotly 4.1.2
- Renderers (normal / large config): herceg: auto (svg below 4,000 drawn points, canvas above; 3D charts on WebGL from 20,000 points or 10,000 surface cells) / auto; herceg-cpu: auto without WebGL2 (svg below 4,000 drawn points, canvas above) / auto without WebGL2; plotly: svg / webgl (scattergl)

| Scenario (ms, median ± MAD) | herceg | herceg-cpu | plotly |
| --- | ---: | ---: | ---: |
| scatter3d-10k-init (10,000 points in 3D) | 2.60 ± 0.49 | 2.67 ± 0.47 | 32.4 ± 0.76 |
| surface-100-init (100 x 100 grid surface) | 9.94 ± 0.75 | 10.4 ± 1.21 | 33.6 ± 2.68 |
| surface-317-init (317 x 317 grid surface (99,856 cells)) | 16.0 ± 0.91 | 94.7 ± 2.97 | 67.5 ± 3.48 |
| surface-1001-init (1001 x 1001 grid surface (1,000,000 cells)) | 135 ± 4.83 | error | 395 ± 17.5 |

| Scenario (ms, median ± MAD) | herceg | herceg-cpu | plotly |
| --- | ---: | ---: | ---: |
| rotate-scatter3d-10k (10,000 points in 3D) | 1.25 ± 0.13 | 1.24 ± 0.10 | 3.41 ± 0.11; WebGL done 3.56 ± 0.15 |
| rotate-scatter3d-100k (100,000 points in 3D) | 0.28 ± 0.11; WebGL done 3.55 ± 0.22 | 10.4 ± 0.58 | 9.96 ± 0.32; WebGL done 11.0 ± 0.61 |
| rotate-scatter3d-1m (1,000,000 points in 3D) | 0.40 ± 0.04; WebGL done 4.24 ± 0.39 | 192 ± 3.20 | 34.6 ± 33.1; WebGL done 71.8 ± 4.36 |
| rotate-surface-50 (50 x 50 grid surface) | 2.26 ± 0.30 | 2.08 ± 0.14 | 3.22 ± 0.25; WebGL done 3.24 ± 0.26 |
| rotate-surface-200 (200 x 200 grid surface) | 0.24 ± 0.09; WebGL done 3.22 ± 0.32 | 22.1 ± 0.43 | 6.20 ± 0.69; WebGL done 6.72 ± 0.73 |
| rotate-surface-317 (317 x 317 grid surface (99,856 cells)) | 0.28 ± 0.09; WebGL done 3.11 ± 0.10 | 86.0 ± 1.75 | 9.88 ± 0.65; WebGL done 11.6 ± 0.45 |
| rotate-surface-1001 (1001 x 1001 grid surface (1,000,000 cells)) | 0.40 ± 0.07; WebGL done 1.89 ± 0.10 | error | 60.8 ± 1.81; WebGL done 62.1 ± 0.93 |

| Frame interval (ms, median) | herceg | herceg-cpu | plotly |
| --- | ---: | ---: | ---: |
| orbit-surface-317 (317 x 317 grid surface (99,856 cells), turned every frame) | 16.7 (p95 16.7), 0 of 60 late | 66.7 (p95 83.3), 60 of 60 late | 16.7 (p95 17.5), 0 of 60 late |
| orbit-surface-1001 (1001 x 1001 grid surface (1,000,000 cells), turned every frame) | 16.7 (p95 17.2), 0 of 60 late | error | 66.7 (p95 66.7), 60 of 60 late |

| Scenario | herceg | herceg-cpu | plotly |
| --- | ---: | ---: | ---: |
| memory-surface-1001 (1001 x 1001 grid surface (1,000,000 cells); source 8.0 MB) | 8.6 MB heap, 5.1 MB canvas, 51 nodes | error | 1.4 MB heap, 4.6 MB canvas, 78 nodes |

| First mount in a fresh page (heap; renderer footprint, median ± MAD; GPU memory attributed to the page; GPU process footprint, median ± MAD) | herceg | herceg-cpu | plotly |
| --- | ---: | ---: | ---: |
| memory-surface-1001 (1001 x 1001 grid surface (1,000,000 cells); source 8.0 MB) | 9.7 MB heap, 33 ± 0.1 MB renderer, 73 MB GPU (WebGL 63, canvas 9.6, tiles 0.2); GPU process 112 ± 5.5 MB | error | 343 MB heap, 393 ± 0.0 MB renderer, 357 MB GPU (WebGL 309, canvas 34, tiles 15); GPU process 392 ± 6.9 MB |
<!-- /results:three -->

## Networks

Herceg's network layouts, measured alone (no other library's network
layout is measured here). One-off runs: Chrome 155 through Playwright,
macOS 27, Apple M6, a 1200 × 800 chart at device pixel ratio 1, Canvas
unless noted, the built package. Networks are communities of 50 nodes on a
spanning tree (force, circular) and directed acyclic networks of
short-span links (layered). "Laid out" is from `createChart` to
`chart.loading`; frame gaps are animation-frame intervals meanwhile;
retained heap is after garbage collection, beside the links table's own;
pan, zoom, and whole are `setViewport` plus a synchronous `render()`;
hovers are `chart.inspect` at spread points (the first builds the index).

| Network | Layout | Laid out | Frame gaps (median / p95 / max) | Retained heap (table) | Pan (median / p95) | Zoom | Whole | Hover (median / max) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 5,000 / 20,000 | force | 1.25 s | 16.7 / 22.1 / 30.8 ms | 2.5 MB (2.7 MB) | 2.5 / 4.5 ms | 1.8 ms | 2.0 ms | 0.0 / 0.2 ms |
| 5,000 / 20,000 | force, SVG | 1.39 s | 16.7 / 33.3 / 46.8 ms | 2.9 MB (2.7 MB) | 13.2 / 19.4 ms | 14.3 ms | 12.5 ms | 0.0 / 0.3 ms |
| 5,000 / 20,000 | circular | 0.03 s | 24 ms (one frame) | 2.2 MB (2.7 MB) | 2.1 / 6.3 ms | 1.9 ms | 2.4 ms | 0.1 / 0.5 ms |
| 5,000 / 20,000 | layered | 0.13 s | 16.7 / 24.3 / 24.3 ms | 7.3 MB (2.7 MB) | 13.5 / 27.6 ms | 14.0 ms | 11.8 ms | 0.0 / 36 ms |
| 50,000 / 200,000 | force | 12.0 s | 17.0 / 56.0 / 76.4 ms | 18.3 MB (6.2 MB) | 42.1 / 55.4 ms | 21.2 ms | 41.5 ms | 0.0 / 66 ms |
| 50,000 / 200,000 | circular | 0.11 s | 105 ms (one frame) | 17.8 MB (6.2 MB) | 19.8 / 51.9 ms | 18.7 ms | 22.9 ms | 0.5 / 3.3 ms |
| 50,000 / 200,000 | layered | 1.02 s | 16.7 / 24.7 / 84.4 ms | 22.0 MB (6.1 MB) | 47.1 / 86.6 ms | 24.6 ms | 46.7 ms | 0.0 / 94 ms |

- Layout work runs on the main thread in steps of a few milliseconds, in
  frames that do not draw; a large force layout draws its progress four
  times a second, which is the 50,000 / 200,000 row's p95 frame gap.
- The table's runs drew on Canvas. Networks of 50,000 work units or more
  (a node counting one, a link a twentieth: 40,000 nodes with 200,000
  links) draw with WebGL2, links and nodes alike. In `npm run
  bench:networks` (Chrome headless, DPR 2, a 1200 × 900 chart; results
  kept outside the repository), a settled pan of 50,000 nodes and 200,000
  links took 11.7 ms of main-thread work at the median on the GPU against
  Canvas's 16.6 (12.9 against 20.4 at p95) on an otherwise idle machine
  (2026-11-30, commit dddceb70), and 1.9 ms against 15.5 while another
  process kept a core busy (see the benchmark README's "Light frames on
  an idle machine"), while the GPU works about 17 ms a frame; panning
  while those nodes lay out showed in 39 ms at p95 against Canvas's 46.
  The Canvas figures are the same runs at the last commit that drew these
  networks on Canvas (574cfd60). On 2026-12-11 (commit 7ecbea3c, a
  machine shared with other work), the settled pan took 2.4 ms at the
  median and 6.6 at p95, and panning while laying out showed in 42 ms at
  p95. Smaller networks draw on Canvas.
- Picking uses a spatial index of nodes and links, built on the first
  lookup (about 35 ms at 5,000 / 20,000, 230 ms at 50,000 / 200,000) and
  kept while the view moves: about 0.02–0.03 ms a query at 5,000 / 20,000
  and under 0.3 ms at 50,000 / 200,000 (Node, batches of 512 queries). The
  index takes about 4 MB and 43 MB at those sizes.

## Grids

Herceg's grid (`herceg/grid`, and the same grid through
`@herceg/react/grid`) against TanStack Table 9 with TanStack Virtual, AG Grid
Community 36, and Glide Data Grid 6, from `npm run bench:grid` (methodology:
`benchmarks/README.md`, "Grids"). Every grid shows the same seeded table (16
number, 2 time, and 2 category fields per 20, with missing values, ties, and
duplicated rows) in 1200 x 600 pixels with 28 px rows, a 32 px header,
120 px columns, and the same cell text. A timing ends at the first frame
whose rows, cells, selection, and row count match an independent reference,
read just before the frame paints; a grid that never shows the right result
is reported incorrect, not timed. Latency scenarios start from an idle page
with the frame rate limit off; scroll traces and streaming run with vsync.

Read these with the configurations in mind:

- TanStack Table and AG Grid take row objects, so "from the columns" includes
  converting the shared typed columns into them; "from native input" starts
  from objects already made. Herceg reads the columns in place and Glide
  through `getCellContent`.
- Glide has no row model. Its sort and filter rows measure Glide drawing the
  result of adapter code (a typed-array index sort and scan), labeled
  external; they are not Glide's own processing. Glide draws on a canvas, and
  what it shows is read from what it reports drawing, not from pixels. The
  suite uses its 6.0.4 prerelease, the first to support React 19.
- AG Grid Community has no set filter, so category membership goes through
  its external filter; sorting uses a comparator that keeps missing values
  last, with delta sorting for transactions.
- Grouping, pivots, a grid linked to a chart, keyboard and screen reader
  behavior, and bundle sizes are not compared here.
- Memory is the retained heap, as for charts, and, from a mount in a fresh
  page, the growth of the renderer process's footprint, the GPU memory
  Chrome attributes to the page, and the GPU process's footprint (noisy and
  dependent on what ran before; not compared).
- Short operations started from an idle page run while the CPU's clocks
  are low, so a few-millisecond mount, filter, or selection can read
  several times what it takes on a busy machine, as hover does, and work
  of tens of milliseconds much less so (see [Interaction](#interaction)
  and the benchmark README's "The CPU's idle state"); compare grids within
  one run.
- The suite ran on a machine shared with other work, in chunks of four
  scenarios, each started in a quiet stretch; a scenario whose runs
  overlapped other processes' bursts ran again, and each keeps its
  least-loaded attempt (`gating` and `order.chunks` in
  `benchmarks/results/grid.json`). Busy cores keep the clocks up, so
  mounts, filters, selections, and work between idle 10 Hz ticks read
  lower than on an idle machine: a sorted 1,000-row append into 1M rows
  took ~6–9 ms a tick in a busy stretch and ~26–30 ms in a quiet one, for
  Herceg and Glide's adapter alike.

<!-- results:grid -->
- Date: 2026-12-11, commit 7ecbea3c
- Machine: Apple M6, 12 cores, 32 GB, Darwin 27.0.0
- Browser: Chrome 158.0.8127.108, GPU ANGLE (Apple, ANGLE Metal Renderer: Apple M6, Unspecified Version), headed, viewport 1280x720, device pixel ratio 1
- Libraries: herceg 0.1.0 (7ecbea3c); herceg-react 0.1.0 (7ecbea3c) (react 19.3.0, react-dom 19.3.0); tanstack-table 9.2.8 (@tanstack/react-virtual 3.14.13, react 19.3.0, react-dom 19.3.0); ag-grid 36.2.0; glide 6.0.4-alpha24 (react 19.3.0, react-dom 19.3.0)
- herceg: DOM rows and cells written through field displays (10 rows and 2 columns of overscan); sort native (row view); filter native (row view, expression)
- herceg-react: DOM rows and cells written through field displays, mounted through @herceg/react/grid (React 19); framework cells scenarios: React cells through portals; sort native (row view); filter native (row view, expression)
- tanstack-table: DOM table, React 19 (TanStack Virtual rows with 10 overscan, columns with 3); cells scenarios: React cells; sort native (sorted row model); filter native (filtered row model)
- ag-grid: DOM rows and cells (rowBuffer 10, column virtualization), Quartz theme; cells scenarios: cellRenderer components; sort native (comparator keeping missing values last, delta sort); filter native number filter; external filter for category membership
- glide: Canvas 2D, React 19 (pixel scrolling, no row markers); cells scenarios: bubble and URI cells, custom cells; sort external: adapter code (typed-array index sort, merge on append); filter external: adapter code (typed-array scan)

| Mount (ms, median ± MAD) | herceg | herceg-react | tanstack-table | ag-grid | glide |
| --- | ---: | ---: | ---: | ---: | ---: |
| 10k x 20: from native input | 7.50 ± 0.18 | 8.10 ± 0.21 | 8.48 ± 0.41 | 13.6 ± 0.31 | 2.17 ± 0.14 (3 frames) |
| 10k x 20: from the columns, conversion included | 7.56 ± 0.20 | 8.14 ± 0.16 | 11.8 ± 0.61 | 16.6 ± 0.28 | 2.13 ± 0.15 |
| 10k x 20: conversion alone | 0.07 ± 0.01 | 0.07 ± 0.01 | 3.29 ± 0.02 | 3.21 ± 0.03 | 0.01 ± 0.00 |
| 10k x 20: destroy | 0.69 ± 0.02 | 0.80 ± 0.03 | 0.75 ± 0.07 | 1.34 ± 0.05 | 0.17 ± 0.02 |
| 100k x 20: from native input | 8.22 ± 0.96 | 8.81 ± 1.26 | 46.0 ± 1.11 | 37.2 ± 0.51 | 4.02 ± 1.79 (3 frames) |
| 100k x 20: from the columns, conversion included | 9.29 ± 1.75 | 9.04 ± 1.18 | 85.8 ± 1.22 | 75.4 ± 0.83 | 3.17 ± 1.44 |
| 100k x 20: conversion alone | 0.18 ± 0.03 | 0.17 ± 0.03 | 40.7 ± 0.30 | 38.9 ± 0.50 | 0.01 ± 0.01 |
| 100k x 20: destroy | 0.67 ± 0.06 | 0.76 ± 0.10 | 0.38 ± 0.01 | 1.22 ± 0.05 | 0.24 ± 0.09 |
| 1M x 20: from native input | 7.67 ± 0.07 | 8.15 ± 0.08 | 509 ± 74.0 | 352 ± 10.5 | 2.88 ± 0.32 (3 frames) |
| 1M x 20: from the columns, conversion included | 8.88 ± 0.24 | 9.01 ± 0.10 | 1477 ± 47.4 | 866 ± 5.18 | 2.53 ± 0.55 |
| 1M x 20: conversion alone | 0.86 ± 0.00 | 0.98 ± 0.01 | 972 ± 11.1 | 511 ± 3.14 | 0.01 ± 0.00 |
| 1M x 20: destroy | 0.68 ± 0.00 | 0.85 ± 0.01 | 0.94 ± 0.08 | 2.03 ± 0.07 | 0.16 ± 0.01 |
| 1M x 100: from native input | 7.64 ± 0.03 | 8.10 ± 0.07 | error [1] | error [2] | 2.43 ± 0.39 (3 frames) |
| 1M x 100: from the columns, conversion included | 12.1 ± 0.63 | 12.0 ± 0.24 | error [1] | error [2] | 2.30 ± 0.18 |
| 1M x 100: conversion alone | 4.13 ± 0.05 | 3.96 ± 0.03 | error [1] | error [2] | 0.01 ± 0.01 |
| 1M x 100: destroy | 0.66 ± 0.02 | 0.75 ± 0.04 | error [1] | error [2] | 0.16 ± 0.00 |

| Scroll a step to its correct frame (ms) | herceg | herceg-react | tanstack-table | ag-grid | glide |
| --- | ---: | ---: | ---: | ---: | ---: |
| 10k x 20: a screen down | 3.82 ± 0.47 | 4.41 ± 0.41 | 5.24 ± 0.62 | 5.09 ± 0.66 | 0.72 ± 0.11 (2 frames) |
| 10k x 20: three columns across | 3.35 ± 1.05 | 3.98 ± 1.09 | 2.51 ± 0.28 | 3.71 ± 0.52 | 0.67 ± 0.18 (2 frames) |
| 10k x 20: both | 5.34 ± 0.57 | 5.34 ± 0.99 | 6.72 ± 1.00 | 6.50 ± 1.29 | 0.81 ± 0.13 (2 frames) |
| 10k x 20: to the last row and back | 3.21 ± 0.31 | 2.81 ± 0.16 | 4.76 ± 0.54 | 6.43 ± 0.69 | 0.82 ± 0.18 (2 frames) |
| 100k x 20: a screen down | 4.56 ± 0.53 | 4.05 ± 0.41 | 4.07 ± 0.27 | 4.26 ± 0.27 | 0.84 ± 0.12 (2 frames) |
| 100k x 20: three columns across | 3.38 ± 0.86 | 3.43 ± 0.87 | 2.42 ± 0.33 | 2.57 ± 0.34 | 0.60 ± 0.20 (2 frames) |
| 100k x 20: both | 5.33 ± 0.71 | 5.13 ± 0.65 | 5.75 ± 0.66 | 5.99 ± 0.37 | 0.77 ± 0.11 (2 frames) |
| 100k x 20: to the last row and back | 2.43 ± 0.19 | 2.75 ± 0.20 | 3.82 ± 0.16 | 4.87 ± 0.40 | 0.74 ± 0.12 (2 frames) |
| 1M x 20: a screen down | 3.49 ± 0.04 | 3.54 ± 0.08 | 4.80 ± 0.07 | 5.94 ± 0.17 | 1.19 ± 0.21 (2 frames) |
| 1M x 20: to the last row and back | 2.73 ± 0.06 | 2.32 ± 0.10 | 3.65 ± 0.19 | 6.82 ± 0.10 | 0.93 ± 0.18 (2 frames) |
| 1M x 100: a screen down | 3.54 ± 0.15 | 3.22 ± 0.13 | error [3] | error [4] | 0.80 ± 0.15 (2 frames) |
| 1M x 100: to the last row and back | 2.55 ± 0.08 | 2.25 ± 0.09 | error [5] | error [6] | 0.73 ± 0.15 (2 frames) |

| Continuous scrolling for 3 s with vsync (frame interval p50 / p95 / p99 ms; dropped frames; incomplete frames) | herceg | herceg-react | tanstack-table | ag-grid | glide |
| --- | ---: | ---: | ---: | ---: | ---: |
| 10k x 20: down, offset set every frame | 16.7 / 17.3 / 17.5; 0 dropped; 0 of 181 incomplete | 16.7 / 17.2 / 17.6; 0 dropped; 0 of 180.5 incomplete | 16.7 / 17.2 / 17.5; 0 dropped; 0 of 181 incomplete | 16.7 / 17.4 / 17.6; 0 dropped; 0 of 180.5 incomplete | 16.7 / 17.4 / 17.6; 0 dropped; 179 of 180 incomplete |
| 10k x 20: down and across, offset set every frame | 16.7 / 17.6 / 17.7; 0 dropped; 0 of 180.5 incomplete | 16.7 / 17.6 / 17.7; 0 dropped; 0 of 180 incomplete | 16.7 / 17.6 / 17.6; 0 dropped; 0 of 180 incomplete | 16.7 / 17.4 / 17.6; 0 dropped; 0 of 181 incomplete | 16.7 / 17.6 / 17.7; 0 dropped; 179.5 of 180.5 incomplete |
| 10k x 20: down, browser wheel events | 16.7 / 17.3 / 17.6; 0 dropped; 0 of 180.5 incomplete; 174.5 wheel events, 8.9k px | 16.7 / 17.4 / 17.6; 0 dropped; 0 of 180.5 incomplete; 171.5 wheel events, 8.8k px | 16.7 / 17.4 / 17.6; 0.5 dropped; 0 of 180 incomplete; 175.5 wheel events, 8.8k px | 16.7 / 17.4 / 17.7; 1.5 dropped; 0 of 179.5 incomplete; 168.5 wheel events, 8.7k px | 16.7 / 17.4 / 17.6; 0 dropped; 116 of 180 incomplete; 175 wheel events, 8.8k px |
| 100k x 20: down, offset set every frame | 16.7 / 17.4 / 17.6; 0 dropped; 0 of 180.5 incomplete | 16.7 / 17.4 / 17.6; 0 dropped; 0 of 180.5 incomplete | 16.7 / 17.6 / 17.6; 0 dropped; 0 of 180.5 incomplete | 16.7 / 17.4 / 17.6; 0 dropped; 0 of 180 incomplete | 16.7 / 17.4 / 17.6; 0 dropped; 180 of 181 incomplete |
| 100k x 20: down and across, offset set every frame | 16.7 / 17.4 / 17.5; 0 dropped; 0 of 180.5 incomplete | 16.7 / 17.2 / 17.6; 0 dropped; 0 of 180.5 incomplete | 16.7 / 17.4 / 17.6; 0 dropped; 0 of 180.5 incomplete | 16.7 / 17.3 / 17.6; 0 dropped; 0 of 180.5 incomplete | 16.7 / 17.3 / 17.6; 0 dropped; 179.5 of 180.5 incomplete |
| 100k x 20: down, browser wheel events | 16.7 / 17.5 / 17.6; 0 dropped; 0 of 180.5 incomplete; 174 wheel events, 8.9k px | 16.7 / 17.5 / 17.6; 0 dropped; 0 of 181 incomplete; 176 wheel events, 8.9k px | 16.7 / 17.5 / 17.6; 0 dropped; 0 of 180.5 incomplete; 173 wheel events, 8.7k px | 16.7 / 17.5 / 17.6; 0.5 dropped; 0 of 179.5 incomplete; 157 wheel events, 8.6k px | 16.7 / 17.4 / 17.6; 0 dropped; 114.5 of 180 incomplete; 175 wheel events, 8.8k px |

| Sort and filter to the correct frame (ms; time inside the call) | herceg | herceg-react | tanstack-table | ag-grid | glide |
| --- | ---: | ---: | ---: | ---: | ---: |
| 10k x 20: sort a number ascending | 4.67 ± 0.14; 0.05 in call | 4.60 ± 0.14; 0.05 in call | 9.57 ± 0.40; 6.57 in call | 11.4 ± 0.48; 8.14 in call | 2.68 ± 0.07; 2.36 in call |
| 10k x 20: sort a number descending | 4.84 ± 0.55; 0.05 in call | 4.55 ± 0.24; 0.06 in call | 9.94 ± 0.55; 7.06 in call | 10.4 ± 0.45; 7.38 in call | 5.98 ± 2.76; 5.38 in call |
| 10k x 20: sort by category, then number | 5.79 ± 0.27; 0.03 in call | 5.73 ± 0.28; 0.04 in call | 12.7 ± 0.37; 9.81 in call | 12.5 ± 0.40; 9.25 in call | 3.29 ± 0.16; 2.98 in call |
| 10k x 20: number range, ~1% kept | 3.31 ± 0.19; 0.06 in call | 3.47 ± 0.18; 0.06 in call | 5.24 ± 0.38; 2.15 in call | 7.26 ± 0.61; 4.12 in call | 1.22 ± 0.09; 0.82 in call |
| 10k x 20: number range, ~50% kept | 3.02 ± 0.18; 0.06 in call | 3.01 ± 0.12; 0.06 in call | 4.34 ± 0.44; 2.07 in call | 5.32 ± 0.34; 3.20 in call | 1.24 ± 0.07; 0.82 in call |
| 10k x 20: number range, ~99% kept | 1.41 ± 0.40; 0.07 in call | 1.02 ± 0.08; 0.05 in call | 2.88 ± 0.68; 2.14 in call | 2.45 ± 0.33; 1.49 in call | 1.24 ± 0.24; 0.84 in call |
| 10k x 20: category membership, ~1% kept | 3.35 ± 0.23; 0.08 in call | 3.82 ± 0.50; 0.09 in call | 6.56 ± 1.32; 2.60 in call | 6.74 ± 0.77; 3.62 in call | 1.05 ± 0.06; 0.72 in call |
| 10k x 20: category membership, ~50% kept | 4.00 ± 0.81; 0.14 in call | 5.02 ± 1.65; 0.15 in call | 5.41 ± 1.55; 2.57 in call | 6.71 ± 1.74; 3.27 in call | 9.14 ± 2.07; 7.35 in call |
| 10k x 20: category membership, ~99% kept | 1.60 ± 0.25; 0.20 in call | 3.45 ± 1.90; 0.30 in call | 2.51 ± 0.30; 1.68 in call | 1.88 ± 0.14; 1.13 in call | 10.1 ± 4.27; 9.32 in call |
| 100k x 20: sort a number ascending | 17.7 ± 1.31; 0.05 in call | 18.1 ± 1.91; 0.05 in call | 80.4 ± 1.61; 77.4 in call | 81.0 ± 1.16; 78.1 in call | 18.4 ± 1.69; 18.2 in call |
| 100k x 20: sort a number descending | 18.3 ± 1.61; 0.05 in call | 17.4 ± 0.72; 0.04 in call | 88.2 ± 6.89; 85.4 in call | 88.8 ± 4.94; 84.6 in call | 15.3 ± 0.45; 15.0 in call |
| 100k x 20: sort by category, then number | 27.6 ± 1.67; 0.05 in call | 27.7 ± 1.88; 0.05 in call | 91.1 ± 0.82; 88.2 in call | 79.5 ± 0.84; 76.5 in call | 23.8 ± 0.31; 23.6 in call |
| 100k x 20: number range, ~1% kept | 4.28 ± 0.56; 0.06 in call | 4.40 ± 0.65; 0.07 in call | 9.64 ± 0.50; 6.75 in call | 12.8 ± 0.98; 9.38 in call | 1.17 ± 0.06; 0.81 in call |
| 100k x 20: number range, ~50% kept | 3.99 ± 0.36; 0.06 in call | 3.72 ± 0.28; 0.06 in call | 10.3 ± 0.31; 8.41 in call | 12.3 ± 0.35; 10.5 in call | 1.48 ± 0.04; 1.11 in call |
| 100k x 20: number range, ~99% kept | 1.83 ± 0.21; 0.06 in call | 1.82 ± 0.24; 0.06 in call | 8.76 ± 0.40; 7.92 in call | 9.66 ± 0.51; 8.49 in call | 1.31 ± 0.10; 0.94 in call |
| 100k x 20: category membership, ~1% kept | 5.02 ± 1.10; 0.09 in call | 4.86 ± 0.74; 0.10 in call | 10.0 ± 0.45; 7.21 in call | 8.43 ± 0.42; 5.80 in call | 1.31 ± 0.23; 0.95 in call |
| 100k x 20: category membership, ~50% kept | 5.60 ± 1.08; 0.14 in call | 4.43 ± 0.69; 0.13 in call | 11.6 ± 0.47; 9.85 in call | 9.33 ± 1.03; 7.26 in call | 2.36 ± 0.12; 1.97 in call |
| 100k x 20: category membership, ~99% kept | 3.11 ± 1.45; 0.18 in call | 1.76 ± 0.10; 0.13 in call | 9.97 ± 0.48; 9.29 in call | 9.98 ± 0.63; 8.99 in call | 4.48 ± 0.39; 4.13 in call |
| 1M x 20: sort a number descending | 171 ± 0.97; 0.08 in call | 171 ± 1.82; 0.07 in call | 1602 ± 26.7; 1596 in call | 1623 ± 11.8; 1616 in call | 175 ± 2.61; 174 in call |
| 1M x 20: number range, ~50% kept | 7.45 ± 0.08; 0.08 in call | 7.40 ± 0.02; 0.07 in call | 119 ± 1.00; 116 in call | 89.6 ± 1.72; 87.6 in call | 6.18 ± 0.56; 5.82 in call |
| 1M x 100: sort a number descending | 172 ± 0.33; 0.07 in call | 170 ± 1.39; 0.07 in call | error [7] | error [8] | 169 ± 0.04; 169 in call |
| 1M x 100: number range, ~50% kept | 7.30 ± 0.14; 0.09 in call | 7.15 ± 0.18; 0.07 in call | error [9] | error [10] | 7.95 ± 0.02; 7.59 in call |

| Select rows, sorted (ms to the correct frame) | herceg | herceg-react | tanstack-table | ag-grid | glide |
| --- | ---: | ---: | ---: | ---: | ---: |
| 10k x 20: one row | 0.99 ± 0.05 | 0.99 ± 0.05 | 1.83 ± 0.43 | 0.89 ± 0.07 | 2.83 ± 1.33 |
| 10k x 20: half the rows in display order | 1.74 ± 0.11 | 1.89 ± 0.15 | 4.23 ± 1.38 | 6.92 ± 0.27 | 1.16 ± 0.32 |
| 10k x 20: read the selection back | 0.17 ± 0.00 | 0.21 ± 0.03 | 0.89 ± 0.23 | 0.21 ± 0.01 | 0.17 ± 0.07 |
| 100k x 20: one row | 1.01 ± 0.07 | 1.04 ± 0.04 | 1.42 ± 0.05 | 1.35 ± 0.05 | 1.28 ± 0.63 |
| 100k x 20: half the rows in display order | 4.58 ± 2.19 | 2.64 ± 0.43 | 8.19 ± 0.21 | 21.0 ± 0.92 | 2.80 ± 1.23 |
| 100k x 20: read the selection back | 2.38 ± 0.93 | 1.62 ± 0.47 | 4.38 ± 0.11 | 1.82 ± 0.05 | 2.97 ± 1.36 |

| Streaming: ticks offered at 10 Hz for 5 s with vsync (tick to correct frame p50 / p95 ms, first tick; time in call; dropped frames; ticks delivered of those offered) | herceg | herceg-react | tanstack-table | ag-grid | glide |
| --- | ---: | ---: | ---: | ---: | ---: |
| 10k x 20: append 1,000 rows | 10.0 / 16.9 (first 18.5); 0.63 in call; 0 dropped; 50/50 delivered | 9.14 / 17.5 (first 18.0); 0.59 in call; 0 dropped; 50/50 delivered | 14.6 / 21.6 (first 14.9); 12.8 in call; 0.5 dropped; 50/50 delivered | 13.3 / 18.7 (first 12.7); 9.33 in call; 0 dropped; 50/50 delivered | 6.92 / 14.9 (first 15.6); 0.72 in call; 0 dropped; 50/50 delivered |
| 10k x 20: append 1,000 rows, sorted | 11.6 / 20.8 (first 14.6); 2.80 in call; 0 dropped; 50/50 delivered | 11.8 / 20.2 (first 16.8); 2.63 in call; 0 dropped; 50/50 delivered | 41.1 / 76.3 (first 15.0); 40.2 in call; 42 dropped; 50/50 delivered | 21.3 / 35.7 (first 12.8); 19.9 in call; 0.5 dropped; 50/50 delivered | 8.23 / 14.3 (first 15.8); 5.59 in call; 0 dropped; 50/50 delivered |
| 10k x 20: append 1,000, evict 1,000 | 21.7 / 36.0 (first 23.8); 0.56 in call; 1 dropped; 50/50 delivered | 21.3 / 37.3 (first 20.8); 0.58 in call; 0 dropped; 50/50 delivered | 15.7 / 25.5 (first 16.1); 10.1 in call; 0 dropped; 50/50 delivered | 17.2 / 28.4 (first 10.3); 13.9 in call; 0 dropped; 50/50 delivered | 6.89 / 15.5 (first 16.0); 3.08 in call; 0 dropped; 50/50 delivered |
| 10k x 20: append 1,000, evict 1,000, sorted | 15.6 / 32.9 (first 16.1); 1.28 in call; 0 dropped; 50/50 delivered | 10.2 / 24.9 (first 16.8); 0.39 in call; 0 dropped; 50/50 delivered | 17.8 / 29.8 (first 15.8); 16.8 in call; 0 dropped; 50/50 delivered | 18.6 / 32.2 (first 15.0); 16.0 in call; 0 dropped; 50/50 delivered | 6.74 / 14.9 (first 14.9); 1.30 in call; 0 dropped; 50/50 delivered |
| 10k x 20: change 100 rows, display field | 7.66 / 15.5 (first 17.2); 0.08 in call; 0 dropped; 50/50 delivered | 7.50 / 15.5 (first 17.4); 0.08 in call; 0 dropped; 50/50 delivered | 7.29 / 15.1 (first 18.5); 3.19 in call; 0 dropped; 50/50 delivered | 7.84 / 16.3 (first 15.2); 1.13 in call; 0 dropped; 50/50 delivered | 6.64 / 13.4 (first 15.9); 0.14 in call; 0 dropped; 50/50 delivered |
| 10k x 20: change 100 rows, sort key | 10.6 / 17.0 (first 19.0); 0.18 in call; 0 dropped; 50/50 delivered | 10.4 / 17.1 (first 18.4); 0.18 in call; 0 dropped; 50/50 delivered | 13.0 / 17.0 (first 13.9); 11.0 in call; 0 dropped; 50/50 delivered | 11.3 / 18.1 (first 18.3); 6.17 in call; 0 dropped; 50/50 delivered | 7.43 / 14.5 (first 16.9); 1.10 in call; 0 dropped; 50/50 delivered |
| 10k x 20: change 100 rows, filtered field | 10.2 / 16.7 (first 18.0); 0.11 in call; 0 dropped; 50/50 delivered | 9.86 / 16.2 (first 18.1); 0.13 in call; 0 dropped; 50/50 delivered | 7.41 / 15.0 (first 16.4); 3.88 in call; 0 dropped; 50/50 delivered | 9.23 / 16.0 (first 13.5); 3.18 in call; 0 dropped; 50/50 delivered | 7.03 / 15.3 (first 16.9); 4.78 in call; 0 dropped; 50/50 delivered |
| 100k x 20: append 1,000 rows | 9.29 / 16.3 (first 17.1); 0.50 in call; 0 dropped; 50/50 delivered | 9.89 / 18.0 (first 11.0); 0.61 in call; 0 dropped; 50/50 delivered | 45.8 / 53.8 (first 37.3); 45.2 in call; 37.5 dropped; 50/50 delivered | 10.6 / 25.2 (first 15.0); 3.21 in call; 0.5 dropped; 50/50 delivered | 6.81 / 14.7 (first 16.2); 0.76 in call; 0 dropped; 50/50 delivered |
| 100k x 20: append 1,000 rows, sorted | 11.0 / 18.3 (first 9.96); 4.16 in call; 0 dropped; 50/50 delivered | 9.88 / 16.5 (first 9.87); 1.28 in call; 0 dropped; 50/50 delivered | 178 / 216 (first 162); 178 in call; 207.5 dropped; 23/50 delivered | 43.0 / 53.5 (first 33.8); 42.0 in call; 35 dropped; 50/50 delivered | 6.86 / 14.6 (first 16.8); 1.41 in call; 0 dropped; 50/50 delivered |
| 100k x 20: append 1,000, evict 1,000 | 16.2 / 35.3 (first 19.6); 0.44 in call; 0.5 dropped; 50/50 delivered | 14.7 / 30.7 (first 22.3); 0.24 in call; 0 dropped; 50/50 delivered | 39.9 / 42.9 (first 40.1); 37.2 in call; 16.5 dropped; 50/50 delivered | 12.7 / 33.2 (first 13.4); 8.82 in call; 0 dropped; 50/50 delivered | 6.95 / 14.8 (first 17.0); 1.16 in call; 0 dropped; 50/50 delivered |
| 100k x 20: append 1,000, evict 1,000, sorted | 7.94 / 19.1 (first 16.8); 0.96 in call; 0 dropped; 50/50 delivered | 7.89 / 17.5 (first 17.6); 1.26 in call; 0 dropped; 50/50 delivered | 156 / 190 (first 187); 155 in call; 191.5 dropped; 25/50 delivered | 38.9 / 49.9 (first 38.0); 37.6 in call; 22.5 dropped; 50/50 delivered | 11.1 / 17.1 (first 16.7); 4.82 in call; 0 dropped; 50/50 delivered |
| 100k x 20: change 100 rows, display field | 11.9 / 20.1 (first 19.2); 0.34 in call; 0 dropped; 50/50 delivered | 9.48 / 19.0 (first 18.2); 0.07 in call; 0 dropped; 50/50 delivered | 34.3 / 37.5 (first 37.3); 33.6 in call; 7.5 dropped; 50/50 delivered | 9.86 / 17.8 (first 5.48); 3.29 in call; 0 dropped; 50/50 delivered | 6.03 / 14.6 (first 16.3); 0.42 in call; 0 dropped; 50/50 delivered |
| 100k x 20: change 100 rows, sort key | 14.7 / 26.6 (first 15.7); 1.94 in call; 0 dropped; 50/50 delivered | 13.4 / 27.4 (first 19.4); 2.38 in call; 0 dropped; 50/50 delivered | 148 / 171 (first 158); 146 in call; 171.5 dropped; 25/50 delivered | 44.7 / 56.8 (first 42.3); 42.5 in call; 34 dropped; 50/50 delivered | 8.34 / 22.6 (first 16.7); 4.40 in call; 0 dropped; 50/50 delivered |
| 100k x 20: change 100 rows, filtered field | 16.8 / 36.0 (first 14.8); 1.05 in call; 0 dropped; 50/50 delivered | 9.91 / 17.7 (first 20.6); 0.28 in call; 0 dropped; 50/50 delivered | 42.9 / 48.7 (first 48.7); 41.5 in call; 32.5 dropped; 50/50 delivered | 21.0 / 36.1 (first 14.0); 19.7 in call; 1 dropped; 50/50 delivered | 6.67 / 14.9 (first 15.5); 3.04 in call; 0 dropped; 50/50 delivered |
| 1M x 20: append 1,000 rows, sorted | 27.0 / 34.5 (first 15.0); 26.4 in call; 1 dropped; 50/50 delivered | 10.8 / 29.7 (first 15.0); 8.90 in call; 0 dropped; 50/50 delivered | 2695 / 2695 (first 2671); 2695 in call; 319 dropped; 2/50 delivered; 410 ms to drain | 500 / 553 (first 485); 499 in call; 284 dropped; 10/50 delivered; 337 ms to drain | 12.5 / 31.4 (first 16.8); 10.4 in call; 0 dropped; 50/50 delivered |
| 1M x 100: append 1,000 rows, sorted | 26.4 / 30.3 (first 53.4); 26.0 in call; 2 dropped; 50/50 delivered | 22.3 / 31.9 (first 55.2); 21.8 in call; 2 dropped; 50/50 delivered | error [11] | error [12] | 19.2 / 33.7 (first 57.4); 18.9 in call; 1 dropped; 50/50 delivered |

| Memory with the grid mounted (retained heap, and growth of the reserved heap while mounting; native input; DOM nodes; canvas) | herceg | herceg-react | tanstack-table | ag-grid | glide |
| --- | ---: | ---: | ---: | ---: | ---: |
| 10k x 20: mounted | 2.7 MB (reserved +6.4); input 0.0 MB; 474 nodes | 2.8 MB (reserved +6.2); input 0.0 MB; 475 nodes | 8.5 MB (reserved +18); input 6.2 MB; 500 nodes | 7.8 MB (reserved +16); input 6.2 MB; 744 nodes | 1.5 MB (reserved +3.1); input 0.0 MB; 12 nodes; canvas 3.0 MB |
| 100k x 20: mounted | 2.7 MB (reserved +6.2); input 0.0 MB; 474 nodes | 2.8 MB (reserved +6.2); input 0.0 MB; 475 nodes | 55 MB (reserved +83); input 62 MB; 500 nodes | 28 MB (reserved +60); input 62 MB; 744 nodes | 1.5 MB (reserved +3.3); input 0.0 MB; 12 nodes; canvas 3.0 MB |
| 1M x 20: mounted | 2.7 MB (reserved +6.9); input 0.0 MB; 474 nodes | 2.8 MB (reserved +6.9); input 0.0 MB; 475 nodes | 516 MB (reserved +788); input 621 MB; 500 nodes | 225 MB (reserved +308); input 621 MB; 744 nodes | 1.5 MB (reserved +3.1); input 0.0 MB; 17 nodes; canvas 3.0 MB |
| 1M x 100: mounted | 2.8 MB (reserved +7.5); input 0.1 MB; 474 nodes | 2.9 MB (reserved +7.7); input 0.1 MB; 475 nodes | error [13] | error [14] | 1.5 MB (reserved +3.1); input 0.0 MB; 17 nodes; canvas 3.0 MB |

| Process memory from mounting the grid (renderer footprint, median ± MAD; GPU memory Chrome attributes to the page; GPU process footprint, median ± MAD) | herceg | herceg-react | tanstack-table | ag-grid | glide |
| --- | ---: | ---: | ---: | ---: | ---: |
| 10k x 20: mounted | 11 ± 0.6 MB renderer, 13 MB GPU; GPU process 15 ± 0.7 MB | 11 ± 0.1 MB renderer, 13 MB GPU; GPU process 14 ± 0.8 MB | 17 ± 0.5 MB renderer, 13 MB GPU; GPU process 13 ± 3.3 MB | 16 ± 0.0 MB renderer, 13 MB GPU; GPU process 13 ± 0.2 MB | 5.3 ± 0.1 MB renderer, 3.0 MB GPU; GPU process 1.7 ± 1.9 MB |
| 100k x 20: mounted | 11 ± 0.7 MB renderer, 13 MB GPU; GPU process 11 ± 1.6 MB | 11 ± 0.4 MB renderer, 13 MB GPU; GPU process 13 ± 1.0 MB | 68 ± 0.3 MB renderer, 13 MB GPU; GPU process 15 ± 5.0 MB | 38 ± 0.2 MB renderer, 13 MB GPU; GPU process 10 ± 2.5 MB | 4.6 ± 0.6 MB renderer, 3.0 MB GPU; GPU process 1.0 ± 0.5 MB |
| 1M x 20: mounted | 9.3 ± 0.0 MB renderer, 13 MB GPU; GPU process 63 ± 0.0 MB | 10 ± 0.0 MB renderer, 13 MB GPU; GPU process 27 ± 0.0 MB | 651 ± 0.0 MB renderer, 13 MB GPU; GPU process 23 ± 0.0 MB | 255 ± 0.0 MB renderer, 13 MB GPU; GPU process 81 ± 0.0 MB | 5.5 ± 0.0 MB renderer, 3.0 MB GPU; GPU process 6.0 ± 0.0 MB |
| 1M x 100: mounted | 9.9 ± 0.0 MB renderer, 13 MB GPU; GPU process 73 ± 0.0 MB | 11 ± 0.0 MB renderer, 13 MB GPU; GPU process 68 ± 0.0 MB | error [13] | error [14] | 3.7 ± 0.0 MB renderer, 3.0 MB GPU; GPU process 58 ± 0.0 MB |

| Heap kept 1 s after destroying the grid (after one mount / after five more); growth per mount over five more, the engine's warm-up included; kept after releasing the data too | herceg | herceg-react | tanstack-table | ag-grid | glide |
| --- | ---: | ---: | ---: | ---: | ---: |
| 10k x 20: destroy and remount | 1.1 / 1.2 MB; 0.1 MB per mount; 1.5 MB after release | 1.2 / 1.5 MB; 0.1 MB per mount; 1.9 MB after release | 1.4 / 6.8 MB; 0.0 MB per mount; 13 MB after release | 2.5 / 2.9 MB; 0.1 MB per mount; 3.4 MB after release | 2.0 / 2.3 MB; 0.0 MB per mount; 3.7 MB after release |
| 100k x 20: destroy and remount | 1.1 / 1.2 MB; 0.1 MB per mount; 1.5 MB after release | 1.2 / 1.5 MB; 0.1 MB per mount; 2.0 MB after release | 1.4 / 51 MB; 0.0 MB per mount; 113 MB after release | 2.6 / 2.9 MB; 0.1 MB per mount; 3.5 MB after release | 2.4 / 2.3 MB; 0.0 MB per mount; 18 MB after release |
| 1M x 20: destroy and remount | 1.1 / 1.2 MB; 0.1 MB per mount; 1.5 MB after release | 1.1 / 1.5 MB; 0.1 MB per mount; 1.5 MB after release | 1.2 / 493 MB; 0.0 MB per mount; 1115 MB after release | 2.3 / 2.7 MB; 0.1 MB per mount; 3.5 MB after release | 6.0 / 2.3 MB; 0.0 MB per mount; 155 MB after release |
| 1M x 100: destroy and remount | 0.9 / 1.0 MB; 0.0 MB per mount; 1.5 MB after release | 1.0 / 1.3 MB; 0.1 MB per mount; 2.0 MB after release | error [13] | error [14] | 5.8 / 2.2 MB; 0.0 MB per mount; 763 MB after release |

1. tanstack-table, grid-1m-wide-mount: page.evaluate: Target crashed 
2. ag-grid, grid-1m-wide-mount: page.evaluate: Target crashed 
3. tanstack-table, grid-1m-wide-scroll-vertical: page.evaluate: Target crashed 
4. ag-grid, grid-1m-wide-scroll-vertical: page.evaluate: Target crashed 
5. tanstack-table, grid-1m-wide-scroll-end: page.evaluate: Target crashed 
6. ag-grid, grid-1m-wide-scroll-end: page.evaluate: Target crashed 
7. tanstack-table, grid-1m-wide-sort-number-desc: page.evaluate: Target crashed 
8. ag-grid, grid-1m-wide-sort-number-desc: page.evaluate: Target crashed 
9. tanstack-table, grid-1m-wide-filter-range-50: page.evaluate: Target crashed 
10. ag-grid, grid-1m-wide-filter-range-50: page.evaluate: Target crashed 
11. tanstack-table, grid-1m-wide-append-sorted: page.evaluate: Target crashed 
12. ag-grid, grid-1m-wide-append-sorted: page.evaluate: Target crashed 
13. tanstack-table, grid-1m-wide-memory: page.evaluate: Target crashed 
14. ag-grid, grid-1m-wide-memory: page.evaluate: Target crashed 
<!-- /results:grid -->

### Pivots

Of the grids compared, only AG Grid pivots, and only in its Enterprise
edition (the `PivotModule`; AG Grid Community, measured here, has none);
it can stop generating columns past `pivotMaxGeneratedColumns`, with no
limit by default. TanStack Table groups and aggregates rows but has no
pivot, and Glide Data Grid has no row model. Of the chart libraries, none
has a grid that pivots (Plotly's `table` trace shows given cells). So no
pivot is benchmarked against another library; Herceg's measurements are
its own, in Node, of pivots computed in the page (remote pivots, which a
server computes, are under [Remote grids](#remote-grids)):

| Pivot of 1M rows, 3 aggregates | Row keys × values | Combinations | Build | Kept |
| --- | ---: | ---: | ---: | ---: |
| Dense, 100 row keys | 100 × 10 | 1,000 | ~40 ms | ~4 MiB |
| Dense, 100 row keys | 100 × 100 | 10,000 | ~43 ms | ~6 MiB |
| Sparse, two values per row key | 100,000 × 100 | ~200,000 | ~0.16–0.28 s | ~73 MiB |

Grouping the same rows by the same two fields takes as long within the
variance; the index is at most ~5 ms of it. The source holds ~23 MiB. A
1,000-row append, with the view and groups following it, takes ~0.7–1.3 ms
into existing combinations of 100,000 rows, ~2–3 ms when it adds
combinations to a sparse index of 70,000–80,000 (built again), and up to
~6.6 ms in a rolling window whose groups vanish with every batch; a pivot
grid's frame of model work after one is ~0.1–0.4 ms over 100 rows and
~1.9 ms over 10,000 rows sorted by a generated column (one-off Node
measurements, Apple M6, other work on the machine). With 1,000 values of
three aggregates a pivot passes the default limit of 1,024 generated
columns, and is refused.

Aggregates keep their field's kind: a pivot's cells hold the minimum,
maximum, first, or last value of a number, time, or text field, or with
`only` the one value its rows share, and say whether a cell holds none,
one, or several values (written as the field's `several` text), apart from
combinations no row has. Their running state is no larger than a sum's: at
100,000 rows by 4,000 combinations, a pivot of `only` over a text field
owns ~0.70 MB against ~0.80 MB for a sum of a number field. A rolling
window that drops each group's first row on every append finds it again
from the group's rows (~3.6 ms per 1,000-row batch over 100,000 rows in 20
groups, Node).

### Totals rows and headings

AG Grid Community groups column headers to any depth (`ColGroupDef`
children) and pins rows at the bottom (`pinnedBottomRowData`) whose values
the application computes; aggregation, group footers, and a grand total
row (`grandTotalRow`) come with Enterprise row grouping. TanStack Table
nests column definitions into header groups and renders each column's
`footer`, which the application computes from its row model; it
aggregates only grouped rows. Glide Data Grid groups columns one level
deep (`group`) and can freeze trailing rows (`freezeTrailingRows`) whose
cells the application gives. Plotly's `table` trace has one header row and
no totals. Herceg's `totalsLabel` model option chooses the label's column
id and text, or suppresses its cell, for local, pivot, and remote totals
and their exports, and a column's `noTotalName` names its totals cell for
screen readers where it shows no total. Its columns take headings as paths, and its totals row
comes from `rowTotals` (or the grid's groups' grand total, a pivot's
totals row, or a remote source's answer), which follows appends and
rolling windows' drops without reading other rows; the same totals are a
one-row table charts read.

`npm run bench:grid`'s `summary` scenarios (methodology:
`benchmarks/README.md`, "Headings and totals") show two levels of headings
and a totals row of six aggregates, checked in every frame. AG Grid's and
TanStack Table's totals are kept by adapter code that follows batches as
Herceg's do, so they measure the grid showing them; Glide is not run (one
level of column groups). Measured 2026-12-11 at commit 7ecbea3c, Chrome
158, Apple M6, device pixel ratio 1, on the shared machine described in
[Grids](#grids); median ± MAD in ms:

| Headings and totals | Herceg | TanStack Table | AG Grid |
| --- | ---: | ---: | ---: |
| Mount 100k (native input) | 13.6 ± 2.3 | 44.2 ± 0.8 | 38.5 ± 0.3 |
| Mount 1M (native input) | 22.8 ± 0.5 | 655 ± 91 | 350 ± 7.5 |
| Vertical scroll step, 100k / 1M | 4.2 ± 0.5 / 2.9 ± 0.1 | 3.5 ± 0.1 / 3.5 ± 0.1 | 4.1 ± 0.2 / 5.1 ± 0.2 |
| Diagonal scroll step, 100k / 1M | 5.0 ± 0.8 / 4.0 ± 0.2 | 6.0 ± 0.5 / 7.1 ± 1.0 | 5.7 ± 0.5 / 6.8 ± 0.5 |
| Append at 10 Hz, tick to frame, 100k | 10.6 ± 3.3 | 44.7 ± 4.0; 37 frames dropped | 24.6 ± 1.6; 0.5 frames dropped |
| Rolling window at 10 Hz, 100k | 18.7 ± 4.4 | 39.8 ± 1.5; 18.5 frames dropped | 16.5 ± 4.2 |
| Append at 10 Hz, 1M | 6.2 ± 3.9 | 395 ± 43; 12 of 50 ticks shown | 23.8 ± 2.8 |
| Rolling window at 10 Hz, 1M | 14.6 ± 4.9 | 446 ± 47; 11 of 50 ticks shown | 29.0 ± 1.4 |

Scroll traces held 16.7 ms frames for all three, with one frame dropped
in TanStack Table's at 1M rows and none in the others.
Herceg's totals are the grid's own (`rowTotals`, about 0.04–0.07 ms per
1,000-row append in Node); AG Grid's pinned row is set again after each
transaction, and TanStack Table renders its footer with the rows.

### Remote grids

Over data that lives elsewhere, AG Grid has two row models: the infinite
row model (Community: blocks of rows loaded by a datasource as they scroll
into view, `cacheBlockSize`, `maxBlocksInCache`, `blockLoadDebounceMillis`,
`maxConcurrentDatasourceRequests`, and an unknown row count until the last
block) and the server-side row model (Enterprise: grouping, aggregation,
pivoting, sorting, and filtering passed to the server in `getRows`
requests, child blocks loaded under each expanded group, transactions and
refreshes, and selection of all rows matching kept on the server's terms).
TanStack Table leaves remote data to the application: `manualPagination`,
`manualSorting`, and `manualFiltering` with a `pageCount` hand the state to
code that fetches pages, and infinite scrolling is built from TanStack
Virtual and a fetching library. Glide Data Grid draws whatever
`getCellContent` returns, including loading cells, and its examples page
data in on demand (an async data source hook kept by the application),
with no cache or query of its own. Herceg's remote grid
(`herceg/grid/remote`) sends a portable query (filter, sort, groups with
aggregates, which may be ones the source names) and asks for blocks of
typed columns from one snapshot, with grouped results as windows of
siblings under a key path; focus and selection follow keys or conditions;
conformance fixtures say what a server must answer. A source may send
numbers' exact digits beside their doubles (64-bit keys, wide decimals),
which cells, group headers, totals, copy, and exports write through the
column's format and the page reads beside a row's values; answer an
estimate of the length while it has no count, for a group's rows too; and refuse one window with
a sentence the grid shows while its rows are rendered. `refresh()` reads
a new snapshot without moving the view: expanded groups keep their places
and lengths until the new snapshot's windows place them. Its remote pivot
sends a pivot in the same query language and reads windows of rows with
the keys across the source kept (the first `maxKeys`, 64 by default, with
a notice of how many were left out) and totals the source computed over
all of them; exports read the whole pivot from one snapshot. AG Grid's
server-side row model pivots on the server too, in Enterprise; no remote
pivot is benchmarked here. With `sortMode: "manual"`, local, pivot, and remote
models let the application decide a header's frozen `sortRequest` before
committing it. Local acknowledgements update headers while preserving the
supplied row order; a remote acceptance commits one query with leaf and
group sorts together. [Manual sorting](guide/grids.md#sorting-and-selecting)
is available through each framework adapter; its request/acceptance
latency has not been benchmarked separately.
The words a grid writes itself (notices, announcements, the column menu,
accessible names) are an option of every Herceg grid model, `messages`,
each a text or a function of its parts. AG Grid translates its own through
`localeText` (keys to text, with locales it provides) or a
`getLocaleText` callback, set when the grid is made; TanStack Table writes
none of its own.

`npm run bench:grid-remote` (methodology: `benchmarks/README.md`, "Remote
grids") compares Herceg with AG Grid's infinite row model, set to the same
block size, requests, and cache, over a synthetic source of ten million
rows computed in the page (so the page's memory is the grid's), each answer
after 0, 20, or 100 ms:

| Median over 40 jumps or 3 traces | Herceg 0 ms | 20 ms | 100 ms | AG Grid 0 ms | 20 ms | 100 ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Jump to every row in view loaded, ms | 68 | 93 | 174 | 69 | 88 | 168 |
| The same with `settleDelay` 0, ms | 12.8 | 32.0 | 120.7 | 10.4 | 40.5 | 125.9 |
| Requests per jump | 2 | 2 | 2 | 1 | 1 | 1 |
| Requests per second, 100 rows/s | 0.5 | 0.5 | 0.5 | 0.5 | 0.5 | 0.5 |
| Requests per second, 1,000 rows/s | 7.5 | 7.5 | 7.5 | 7.5 | 7.5 | 8.0 |
| Frames with rows not loaded, 1,000 rows/s | 0% | 0% | 0% | 30% | 42% | 95% |
| The same with `settleDelay` 0 | 0% | 0% | 0% | 0% | 4% | 69% |

- 2026-12-12, commit 3616e131; Apple M6, 12 cores, 32 GB, Darwin 27.0.0; Chrome 158.0.8127.108, headed, viewport 1280x720; herceg 0.1.0 (3616e131), ag-grid-community 36.2.0; raw results in `benchmarks/results/grid-remote.json`. The machine was otherwise quiet (other processes used about 6% of a core on average), which lengthens short timings against a busy machine (see [Environment](#environment)); a run under about two cores of other work had both grids' 0 ms jumps at ~57 ms.
- Memory, after mounting and jumping to 50 places: Herceg retains 1.5 MiB of heap (46 KiB of it the blocks cached, 193 DOM nodes), AG Grid 3.4 MiB (300 DOM nodes); destroyed and mounted again, each round leaves a median of 66 KiB (Herceg) and 189 KiB (AG Grid), within the run-to-run swing of a few hundred KiB.

Herceg and AG Grid take about the same time to show rows after a jump at
0 ms of latency, and Herceg ~5–6 ms longer at 20 and 100 ms: the latency
and the 50 ms both wait for scrolling to settle (with `settleDelay` 0,
~13 ms against ~10 ms at 0 ms latency, and the latency plus one or two
frames otherwise). They make the same
requests a second while scrolling. Scrolling
fast, Herceg asks for the block ahead before it comes into view, so no
frame showed rows still loading at 1,000 rows a second even at 100 ms,
where AG Grid, which asks for the blocks of the rows it renders, showed
placeholders in 95% of frames (69% without its debounce, which delays every
block it loads); on a jump that block costs Herceg a second request, where
AG Grid makes one. Ten million rows cost either grid about what one screen
of them does: Herceg holds 46 KiB of rows in its cache and ~1.5 MiB of
heap in all, AG Grid ~3.4 MiB. Grouped queries, focus restoration, and selections
are not compared (AG Grid's server-side model, which has them, is
Enterprise).

### Looks

The `looks` scenarios (`benchmarks/README.md`, "Looks") color six columns
of the first screen: two threshold fills, a gradient over the extent of
the rows shown, a fill for the 100 largest values, a text color by label,
and a row condition, with black or white text by contrast. Herceg keeps
the domain and the rank itself (`encode`); the other grids show the same
looks through their styling hooks, with the domain and the rank kept by
adapter code that reads every row again only when a row leaving held an
end or one of the 100. Every frame's check compares each cell's colors.
Measured 2026-12-11 at commit 7ecbea3c, Chrome 158, the machine above
(`benchmarks/results/grid.json`, as are the other grid tables below);
median ± MAD in ms (TanStack Table's 1M mount crashed its tab):

| Looks | herceg | herceg-react | tanstack-table | ag-grid | glide |
| --- | ---: | ---: | ---: | ---: | ---: |
| 100k x 20: mount from native input | 14.2 ± 2.80 | 13.5 ± 2.49 | 45.0 ± 0.69 | 37.7 ± 0.32 | 13.3 ± 0.47 |
| 100k x 20: first mount in the page | 26.7 | 31.1 | 89.9 | 96.9 | 15.4 |
| 100k x 20: vertical scroll step | 4.67 ± 0.55 | 4.17 ± 0.35 | 4.20 ± 0.21 | 4.09 ± 0.15 | 0.77 ± 0.08 |
| 100k x 20: diagonal scroll step | 5.65 ± 0.86 | 5.25 ± 0.67 | 6.38 ± 0.67 | 6.10 ± 0.51 | 1.01 ± 0.20 |
| 100k x 20: rolling append at 10 Hz, tick to frame | 19.9 ± 4.60 | 11.4 ± 3.45 | 39.5 ± 1.42 | 14.4 ± 4.63 | 8.94 ± 1.83 |
| 100k x 20: rolling append, in the call | 0.50 ± 0.13 | 0.17 ± 0.02 | 37.3 ± 0.82 | 8.45 ± 1.36 | 4.83 ± 2.15 |
| 1M x 20: mount from native input | 10.7 ± 0.61 | 11.1 ± 0.67 | error | 341 ± 0.70 | 6.67 ± 0.16 |
| 1M x 20: vertical scroll step | 4.05 ± 0.21 | 3.77 ± 0.14 | 4.81 ± 0.05 | 5.42 ± 0.20 | 1.10 ± 0.15 |
| 1M x 20: diagonal scroll step | 4.65 ± 0.17 | 4.95 ± 0.26 | 8.71 ± 1.87 | 7.77 ± 0.38 | 1.02 ± 0.13 |
| 1M x 20: rolling append at 10 Hz, tick to frame | 12.7 ± 4.93 | 19.2 ± 7.10 | 443 ± 46.7 | 29.1 ± 1.38 | 7.10 ± 3.28 |
| 100k x 20: 3 s of scrolling down, offset set every frame: dropped; incomplete | 0; 0 of 180.5 | 0; 0 of 180.5 | 0; 0 of 180.5 | 0; 0 of 181 | 0; 180 of 181 |
| 100k x 20: down and across: dropped; incomplete | 0; 0 of 181 | 0; 0 of 180 | 0; 0 of 180 | 0; 0 of 180.5 | 0; 179.5 of 180.5 |
| 1M x 20: down: dropped; incomplete | 0; 1 of 180 | 0; 1 of 180 | 0; 0 of 181 | 0; 0 of 181 | 0; 179 of 180 |
| 1M x 20: down and across: dropped; incomplete | 0; 1 of 180 | 0; 1 of 180 | 0; 0 of 181 | 0; 0 of 180 | 0; 180 of 181 |

- **Glide is fastest** on scroll steps and appends with looks, as without:
  it redraws a canvas (and, scrolling, a frame behind the scroll position),
  where the DOM grids restyle cells. It mounts about as fast at 100k rows
  (~13 against ~14 ms, within Herceg's spread) and faster at 1M (~6.7
  against ~11 ms).
- **Against the other DOM grids**, Herceg mounts ~3–32x faster (the others
  build row objects). At 1M rows it scrolls faster, vertically (4.1
  against 4.8 and 5.4 ms) and diagonally (4.7 against 7.8 and 8.7 ms), and
  shows a rolling append far sooner than TanStack Table (~13 against
  ~443 ms) and sooner than AG Grid (~13–19 against ~29 ms); at 100k rows its diagonal steps have lower medians within the
  spreads (5.3–5.7 against 6.1 and 6.4 ms), and AG Grid shows a rolling
  append in ~14 ms against Herceg's ~11–20 ms, within both spreads. On
  vertical scroll steps at 100k rows TanStack Table and AG Grid have lower
  medians than the plain grid (4.2 and 4.1 against 4.7 ms; 4.2 through
  React), within the steps' spread of up to ~0.6 ms.
- **Scroll traces.** Dropped frames: none. Incomplete frames (content for
  an earlier offset): Glide's 179 to 180 of 180 at both sizes, as without
  looks; Herceg's 1 of 180 at 1M rows, the first frame of the scroll (see
  "What the grid results show", Scrolling), and none at 100k; none for AG
  Grid and TanStack Table.
- **What looks cost Herceg**, by medians: up to ~0.3 ms a scroll step at
  100k rows, and ~0.6 ms a vertical step at 1M, beyond the spreads. A
  rolling append at 100k rows, whose cells are restyled as the domain
  moves, shows within the spreads of the grid without looks (19.9 and
  11.4 against 16.2 and 14.7 ms, plain and through React). Mounts with looks
  take ~3 ms more at 1M rows and ~6 ms more at 100k (the gradient's extent
  and the rank over every row), but ran in other chunks than the plain
  grid's, at other loads. A scale
  of categories without a domain keeps a place for every value it has
  seen: ~6.3 MB after 100,000 distinct categories, ~46 KiB with a domain
  of 10 (Node).

### Cells

The `cells` scenarios (`benchmarks/README.md`, "Cells") draw more than
text in five columns of the first screen: bars on two columns (one within
a fixed domain, one within the extent of every row), chips filled by
label with black or white text, links to a URL made of the value, and a
symbol before the text. Herceg draws them with its cell kinds and a field
display's link; AG Grid with `cellRenderer` components, TanStack Table
with React cells, and Glide with bubble, URI, and custom cells (on its
canvas). Every frame's check compares what each cell draws (a bar's ends,
a chip's fill, a link's URL, a symbol's shape). Median ± MAD in ms:

| Cells | herceg | herceg-react | tanstack-table | ag-grid | glide |
| --- | ---: | ---: | ---: | ---: | ---: |
| 100k x 20: mount from native input | 9.16 ± 0.27 | 11.5 ± 1.87 | 47.2 ± 1.40 | 39.0 ± 0.59 | 2.25 ± 0.19 |
| 100k x 20: vertical scroll step | 5.56 ± 0.98 | 4.80 ± 0.49 | 4.95 ± 0.28 | 5.00 ± 0.27 | 0.92 ± 0.13 |
| 100k x 20: diagonal scroll step | 5.97 ± 0.90 | 6.32 ± 0.86 | 9.44 ± 1.26 | 7.59 ± 0.60 | 1.05 ± 0.14 |
| 1M x 20: mount from native input | 12.4 ± 0.15 | 13.0 ± 3.55 | 654 ± 49.0 | 322 ± 2.31 | 9.25 ± 3.49 |
| 1M x 20: vertical scroll step | 4.32 ± 0.14 | 4.33 ± 0.14 | 7.02 ± 0.13 | 6.23 ± 0.25 | 0.85 ± 0.10 |
| 1M x 20: diagonal scroll step | 4.82 ± 0.25 | 4.94 ± 0.26 | 12.3 ± 1.95 | 8.01 ± 0.40 | 0.89 ± 0.08 |
| 100k x 20: 3 s of scrolling down, offset set every frame: dropped; incomplete | 0; 0 of 181 | 0; 0 of 180.5 | 0; 0 of 180.5 | 0; 0 of 180 | 0; 179.5 of 180.5 |
| 100k x 20: down and across: dropped; incomplete | 0; 0 of 180.5 | 0; 0 of 180.5 | 0; 0 of 180 | 0; 0 of 180 | 0; 179.5 of 180.5 |
| 1M x 20: down: dropped; incomplete | 0; 1 of 180 | 0; 1 of 180 | 0; 0 of 180 | 0; 0 of 180 | 0; 179 of 180 |
| 1M x 20: down and across: dropped; incomplete | 0; 1 of 180 | 0; 1 of 181 | 0; 0 of 181 | 0; 0 of 181 | 0; 179 of 180 |
| 100k x 20: retained heap with the grid mounted (MiB) | 3.38 | 3.46 | 53.28 | 27.61 | 1.49 |
| 1M x 20: retained heap with the grid mounted (MiB) | 3.38 | 3.46 | 492.60 | 215.55 | 1.50 |
| DOM nodes with the grid mounted | 660 | 661 | 948 | 1,178 | 12 |

- **Glide is fastest** on mounts and scroll steps, as without cells: it
  draws a canvas (and, scrolling, a frame behind the scroll position, its
  179 to 180 incomplete frames of 180).
- **Against the other DOM grids**, Herceg mounts 4 to 53 times faster
  (the others build row objects first), scrolls diagonally faster at both
  sizes and vertically faster at 1M rows; at 100k rows the three take
  about the same vertical step (4.8–5.6 ms, within a spread of up to
  ~1 ms). No grid dropped a frame; Herceg's one incomplete frame at 1M
  rows is a scroll's first (see "What the grid results show", Scrolling).
- **What cells cost** each grid, against its own scenarios without them:
  Herceg ~1.0 ms a vertical step at 100k rows and ~0.8 at 1M, and ~0.9 ms
  of mount at 100k rows; TanStack Table ~1.2 ms of mount at 100k rows,
  ~0.9 and ~2.2 ms a vertical step; AG Grid ~1.8 ms of mount, ~0.7 and
  ~0.3 ms a vertical step. In memory, ~0.8–1.0 MiB more heap for every DOM
  grid (Herceg 3.38 against 2.61 MiB at 100k rows), and ~190 more DOM
  nodes for Herceg against ~430 to ~450 for the others.

### Framework cells

The `framework-cells` scenarios (`benchmarks/README.md`, "Framework
cells") draw the cells scenarios' five columns with one component of the
grid's framework holding state of its own, so a grid mounts, recycles, and
unmounts components as it scrolls. Herceg draws them through the `cells`
of `@herceg/react/grid` (a portal into each cell's element),
`@herceg/vue/grid` (a teleport), and `@herceg/svelte/grid` (a component
mounted into the element), TanStack Table through its columns' `cell`.
AG Grid's React cell renderers need `ag-grid-react`, which the suite does
not install, so they are not measured (its `cellRenderer` components are
in [Cells](#cells)); Glide draws cells on a canvas, with callbacks rather
than components, and is not comparable. Measured 2026-12-11 at commit
7ecbea3c, Chrome 158, the machine above, shared with other work (raw
results in
`benchmarks/results/grid-framework-cells.json`); median ± MAD in ms:

| Framework cells | herceg (React) | herceg (Vue) | herceg (Svelte) | tanstack-table |
| --- | ---: | ---: | ---: | ---: |
| 100k x 20: mount from native input | 15.3 ± 0.98 | 12.2 ± 0.24 | 15.4 ± 1.29 | 47.3 ± 0.62 |
| 100k x 20: vertical scroll step | 6.33 ± 0.80 | 7.28 ± 1.34 | 7.88 ± 0.63 | 7.35 ± 0.26 |
| 100k x 20: diagonal scroll step | 7.86 ± 1.36 | 7.68 ± 1.21 | 8.13 ± 1.50 | 8.06 ± 1.02 |
| 1M x 20: mount from native input | 14.8 ± 0.96 | 12.3 ± 0.37 | 13.6 ± 0.77 | 668 ± 64.3 |
| 1M x 20: vertical scroll step | 6.34 ± 0.22 | 7.51 ± 0.55 | 7.86 ± 0.49 | 4.57 ± 0.07 |
| 1M x 20: diagonal scroll step | 7.40 ± 0.55 | 7.36 ± 0.62 | 7.55 ± 1.24 | 8.31 ± 1.58 |
| 100k x 20: 3 s of scrolling down, offset set every frame: dropped; incomplete | 0; 0 of 180.5 | 0; 0 of 181 | 0; 0 of 180.5 | 0; 0 of 181 |
| 100k x 20: down and across: dropped; incomplete | 0; 0 of 180 | 0; 0 of 180 | 0; 0 of 180.5 | 0; 0 of 180.5 |
| 1M x 20: down: dropped; incomplete | 0; 1 of 181 | 0; 1 of 180 | 0; 1 of 181 | 0; 0 of 180 |
| 1M x 20: down and across: dropped; incomplete | 0; 1 of 180 | 0; 1 of 180 | 0; 1 of 180 | 0; 0 of 180 |
| 100k x 20: retained heap with the grid mounted (MiB) | 8.38 | 5.77 | 5.72 | 53.54 |
| 1M x 20: retained heap with the grid mounted (MiB) | 8.38 | 5.77 | 5.72 | 492.87 |
| DOM nodes with the grid mounted | 1,219 | 1,219 | 1,219 | 1,108 |

- **Mounting** takes Herceg ~3.1 to ~3.9 times less than TanStack Table
  at 100k rows and 45 to 54 times less at 1M, whose rows become objects
  first. The 155 framework cells of the first screen add ~4 to ~7 ms to
  Herceg's mount at both sizes (~8 ms without them, in the grid suite).
- **Scrolling** vertically at 100k rows, Herceg's React cells have the
  lowest median (6.3 ms a step), then Vue's and TanStack Table's (7.3 and
  7.4 ms) and Svelte's (7.9 ms); React's spread and Svelte's do not
  overlap; at 1M
  rows TanStack Table's steps are fastest (4.6 ms), then React's, Vue's,
  and Svelte's (6.3, 7.5, and 7.9 ms). Diagonally the four take about the
  same step at 100k rows (7.7 to 8.1 ms), and at 1M Herceg's medians are
  ~0.8–1 ms lower with any of the three, within TanStack Table's spread.
  Each of the three mounts a cell's components anew for each row it
  shows; in a profile, Svelte's extra time goes to inserting and removing
  each cell's nodes, and Vue's and Svelte's to more garbage collection
  than React's. Against Herceg's own cells drawn without a framework
  (bars, chips, links, and symbols as cell kinds, 5.6 ms a vertical step),
  framework cells cost ~0.8 to ~2.3 ms a vertical step at 100k rows (React
  ~0.8, Vue ~1.7, Svelte ~2.3). No grid dropped a frame; Herceg's one
  incomplete frame at 1M rows is a scroll's first, as without framework
  cells.
- **Memory.** Against the same grid with Herceg's own cells, React cells
  keep ~5.0 MiB more heap (~34 KB a mounted cell, most of it the event
  listeners React adds to each portal's element), Vue and Svelte cells
  ~2.3 to ~2.4 MiB (~15 KB a cell). TanStack Table's cells, rendered in
  its one React root, add ~1.2 MiB, but its row objects keep 53.5 MiB in
  all. A second after destroying, no element of Herceg's grid or its
  cells is left; ~0.3 to ~0.4 MiB more heap remains than with Herceg's
  own cells, with each of the three, and mounting and destroying again
  grows the heap no more than with Herceg's own cells (~0.06 to
  ~0.07 MiB over the cycles).

### Sparklines

The sparkline benchmark (`benchmarks/README.md`, "Sparklines") draws a
sparkline per row of a 1,000-row grid from a million series rows (1,000
keys of 1,000 points), without gaps and with every other value missing.
Herceg draws with `sparklineCell`; TanStack Table and Glide through custom
cells drawing the same paths from adapter code (an index kept as rows
arrive, and the same M4 and gap rule). AG Grid's sparklines are
Enterprise, so it is not compared. Measured 2026-12-11 at commit
7ecbea3c, Chrome 158, the machine above, with other processes using some
of it (`benchmarks/results/grid-sparklines.json`); median ± MAD in ms:

| Sparklines | herceg | tanstack-table | glide |
| --- | ---: | ---: | ---: |
| no gaps: mount to the first correct frame | 17.8 ± 0.978 | 8.43 ± 0.440 | 11.3 ± 2.28 |
| no gaps: scroll step of a screen | 13.4 ± 3.78 | 11.8 ± 1.98 | 6.28 ± 1.78 |
| no gaps: 3 s of scrolling at 100 rows a second, twice: dropped frames; incomplete | 0; 0% incomplete | 2; 0% incomplete | 0; 99% incomplete |
| no gaps: a point for every key at 10 Hz: tick to frame (ms); dropped frames in 10 s | 20.6 (p95 22.3); 5 dropped | 18.0 (p95 19.1); 3 dropped | 16.2 (p95 17.0); 1 dropped |
| no gaps: retained heap with the grid mounted (MiB) | 5.36 (4.31 the sparklines') | 8.54 | 8.52 |
| no gaps: heap left a second after destroying (MiB) | 0.94 | 1.41 | 8.62 |
| no gaps: DOM nodes | 211 | 200 | 11 |
| every other value missing: mount to the first correct frame | 19.4 ± 1.83 | 7.49 ± 0.335 | 12.5 ± 4.68 |
| every other value missing: scroll step of a screen | 10.6 ± 5.43 | 7.29 ± 4.65 | 6.46 ± 0.668 |
| every other value missing: 3 s of scrolling at 100 rows a second, twice: dropped frames; incomplete | 0; 0% incomplete | 0; 0% incomplete | 2; 99% incomplete |
| every other value missing: a point for every key at 10 Hz: tick to frame (ms); dropped frames in 10 s | 20.0 (p95 21.8); 1 dropped | 17.0 (p95 18.4); 4 dropped | 15.6 (p95 16.5); 0 dropped |
| every other value missing: retained heap with the grid mounted (MiB) | 5.36 (4.31 the sparklines') | 8.44 | 9.24 |

- **Mounting and scrolling.** Herceg mounts in ~18–19 ms against
  ~7.5–8.4 ms for TanStack Table and ~11–13 ms for Glide, timings short
  enough to move with the CPU's state on a shared machine (see
  [Environment](#environment)), most of Herceg's indexing the million rows by
  key as the grid first draws (~9–12 ms; a minimal counting sort of them
  takes ~8 ms); the competitors' adapters index them as the page makes
  its grid too. A scroll step takes ~11–13 ms for Herceg, ~7–12 ms for
  TanStack Table, and ~6.3–6.5 ms for Glide, whose canvas shows content a
  frame behind the scroll position (99% incomplete frames).
  Gaps cost no grid anything: the gap rule keeps paths at four points a
  pixel whatever the series holds.
- **Streaming.** Ten appends a second of a point for every key show in
  ~20–21 ms for Herceg (p95 ~22), ~17–18 ms for TanStack Table, and
  ~16 ms for Glide; of ~600 frames in ten seconds (two trials' totals)
  Herceg drops 1–5, TanStack Table 3–4, and Glide 0–1. Herceg takes the
  appended rows into its index as the table reports them (about 0.02 ms
  a tick, each key's rows having room to grow), and makes the visible
  cells' paths in a microtask after the appending task, so the frame
  mostly writes them; the competitors' adapters draw in the tick's own
  task. Building the index again on every append took ~39 ms a tick, and
  tracing in the frame (~28–29 ms a tick) dropped ~80 frames.
- **Memory.** Herceg's index is 4 bytes a series row as first built
  (up to ~5.6 once appended to): ~4.3 MiB of its ~5.4 MiB with the grid
  mounted, against ~8.4–9.2 MiB for the competitors (their adapters'
  arrays of rows by key, and each grid). A second after destroying,
  Herceg keeps ~0.9 MiB (code loaded once), TanStack Table ~1.4 MiB, and
  Glide what it last drew from (~8.6 MiB).

### Export and copy

The export benchmark (`benchmarks/README.md`, "Grid export") exports
every row of a grid of the grid suite's fixture (20 columns: numbers,
times, and categories with missing values, formatted as in the grid
suite) as CSV, as the cells' text and as raw values. Herceg uses
`exportGrid` with its defaults; AG Grid Community `getDataAsCsv` turned
into a `Blob`, as its `exportDataAsCsv` does (raw: a `processCellCallback`
writing times as ISO 8601, as Herceg's raw values are). At 100,000 rows
both write the same cells; AG Grid quotes every value and escapes no
formulas, so its files are ~15% larger. TanStack Table and Glide have no
CSV export. Measured 2026-12-11 at commit 7ecbea3c, Chrome 158, the
machine above (`benchmarks/results/grid-export.json`); medians (± MAD
where timed, the range where peaks spread more than 10%):

| CSV export | herceg | ag-grid |
| --- | ---: | ---: |
| 100k × 20, text: time to the `Blob` (ms) | 382 ± 0.5 | 537 ± 1.7 |
| 100k × 20, text: longest task (ms) | 8.8 | 531 |
| 100k × 20, text: renderer's peak memory over before (MiB) | 75.4 | 323.3 |
| 100k × 20, raw: time (ms) | 177 ± 0.5 | 331 ± 3.6 |
| 100k × 20, raw: longest task (ms) | 8.8 | 330 |
| 100k × 20, raw: peak memory (MiB) | 84.1 (81.4–96.4) | 387.4 |
| 1M × 20, text: time (ms) | 3,749 ± 7.1 | 5,419 ± 68.1 |
| 1M × 20, text: longest task (ms) | 9.0 | 5,343 |
| 1M × 20, text: peak memory (MiB) | 426.5 | 2,672 |
| 1M × 20, raw: time (ms) | 1,725 ± 6.3 | 3,143 ± 10.7 |
| 1M × 20, raw: longest task (ms) | 9.2 | 3,236 |
| 1M × 20, raw: peak memory (MiB) | 296.5 | 3,359 |

- **Time and tasks.** Herceg is ~1.4–1.9 times faster to the `Blob` and
  never holds the page for more than ~9 ms: it writes in chunks of ~8 ms
  that yield, so input and frames go on during a million-row export (its
  total work is its time). AG Grid writes in one task, so the page is
  frozen for the whole export (5.4 s at a million rows).
- **Memory.** Herceg turns each chunk's text into a part of the `Blob` as
  it goes, so the renderer peaks at a fraction of what AG Grid's single
  string takes (~6 times less as text, ~11 times as raw values at a
  million rows, as garbage collection falls); the output itself is held
  by the browser process, where `Blob`s live, for both (~175–290 MiB at a
  million rows).
- **Copy.** Ctrl+C over 5,000 selected rows of 20 columns (100,000 cells,
  Herceg's default limit) takes ~17 ms; 100,000 rows take ~350 ms with
  the limits raised, as copy runs in the key's event. With the default
  limits, 100,000 rows are refused in ~0.1 ms. AG Grid's clipboard is
  Enterprise, so it is not compared.

### What the grid results show

- **Data held twice.** TanStack Table and AG Grid need one object per row: at
  100k x 20 converting the columns takes ~40 ms and ~62 MB, and at 1M x 20
  ~0.5–1.0 s and ~620 MB. With the grid mounted they keep ~55 MB (TanStack)
  and ~28 MB (AG Grid) more heap at 100k rows, ~0.5 GB and ~0.2 GB at 1M;
  counted as the renderer's growth while mounting, ~68 and ~38 MB at 100k
  and ~650 and ~255 MB at 1M. At 1M x 100 their tabs crash. Herceg (its
  table adopts the typed columns) and Glide (reading them through a
  callback) mount every size from their native input in ~7.5–8.2 ms and
  ~2.2–4 ms, of which their calls take ~1.2–1.7 ms and ~0.5–0.7 ms and the
  rest is the wait for the first frame that shows the grid (TanStack Table
  and AG Grid show theirs ~3 ms after their calls). They keep ~2.7 MB and
  ~1.5 MB of heap, with renderer growth of ~9–11 MB and ~4.5–5.5 MB; from
  the shared columns Herceg takes ~9–12 ms at 1M rows, where building its
  table checks every category code. On the GPU the DOM grids have ~13 MB
  of compositor tiles and Glide ~3 MB of canvas.
- **Sorting and filtering.** Herceg sorts 100k rows by a number in ~18 ms to
  the correct frame and 1M in ~0.17 s, against ~80–89 ms and ~1.6 s
  for TanStack Table and AG Grid, whose comparators read row objects. Glide over
  a plain typed-array sort is as fast as Herceg; over a plain typed-array
  scan it filters 100k rows faster by a range (~1.2–1.5 ms against
  ~1.8–4.4 ms for Herceg's filter expressions) and by category unless
  nearly every row passes (~1.3–2.4 ms against ~4.4–5.6 ms; 4.5 against
  1.8–3.1 ms when ~99% pass). At 1M rows a range filter takes ~6–8 ms in
  both, as Herceg compares a number field with a constant by reading its
  array directly (and tests category membership by codes). TanStack and
  AG Grid filter 100k rows in ~8.5–13 ms.
- **Streaming.** Under a sort, Herceg merges appended rows into its view: a
  1,000-row append at 10 Hz shows in ~10–11 ms at 100k rows (~1.3–4 ms in
  the call, the rest the wait for the next frame), with every tick
  delivered at every size. AG Grid's delta sort takes ~42 ms per tick at
  100k and gets 10 of 50 ticks through at 1M; TanStack Table re-sorts every
  row on each change, ~178 ms per tick at 100k, and receives under half
  the ticks (23 of 50; 2 of 50 at 1M). At 1M rows a sorted append takes
  ~6–30 ms per tick for Herceg and Glide's adapter alike, with the CPU's
  clocks (see the start of this section). When 100 rows change their sort
  key at 100k, Herceg's view moves only those rows, as Glide's adapter
  does: ~2 ms in the call and ~13–15 ms to the correct frame, against
  ~8 ms for Glide's adapter, ~45 ms for AG Grid, and ~148 ms for TanStack
  Table; 100 changed filtered values take ~0.3–1 ms in the call (Glide's
  adapter ~3 ms), and Herceg shows them ~10–17 ms after the tick, Glide
  ~7 ms. A rolling window at 100k (1,000 rows in and out per tick) costs
  Herceg ~0.2–0.4 ms in the call, but its correct frame comes ~15–16 ms
  after the tick, a frame after Glide's adapter's (~7 ms) and about with
  AG Grid's (~13 ms); sorted, Herceg shows it in ~8 ms (~1 ms in the call)
  and Glide's adapter in ~11 ms.
- **Scrolling.** Every DOM grid shows a scroll step in its first frame:
  ~2.3–5.3 ms for Herceg, ~2.4–6.8 ms for TanStack Table and AG Grid (AG
  Grid slowest scrolling to the end at 1M rows). On horizontal steps
  Herceg's medians are higher than TanStack Table's (3.4 against 2.4 ms at
  100k rows, 3.3 and 4.0 through React against 2.5 at 10k) and than AG
  Grid's at 100k rows (2.6 ms); at 10k AG Grid's (3.7 ms) falls between
  the plain grid's and React's. Herceg's horizontal steps vary by ~1 ms
  (MAD), TanStack Table's and AG Grid's by ~0.3–0.5.
  Glide redraws its
  canvas in under 1.2 ms but in a React update after the frame
  the scroll happened in, so its content trails the scroll position by a
  frame: in three seconds of wheel scrolling about two frames in three
  showed content for an earlier offset, against none for the DOM grids.
  With the offset set every frame no grid dropped a frame; with wheel
  events AG Grid dropped 0.5 to 1.5 in three seconds (medians of runs),
  TanStack Table 0.5 at 10k rows, and Herceg and Glide none.
  Herceg scrolls scaled past 8 million pixels of rows (about 286,000 rows
  of 28 px), where its spacer stops: at 1M rows the scroller moves 1 px
  for every 3.5 px of rows, so rows the browser scrolls natively land in
  the wrong place until the grid draws them again. Scrolled from script
  every frame (as synced and animated scrolling are), the grid takes the
  offset in the frame it is set, from the scroll's second frame on: 1 of
  180 frames at 1M rows showed rows a frame behind, with and without
  looks; with wheel events every frame was complete. AG Grid and TanStack
  Table, whose rows stay within the browser's 33.5 million pixels, showed
  every frame complete. (1M traces without looks are outside the suite's
  committed results; measured on 2026-11-06 with them enabled.)
- **Selection.** Selecting half of 100k sorted rows shows in ~2.6–4.6 ms
  in Herceg (~1.3–2.4 ms in the call; a row set, or one range) and
  ~2.8 ms in Glide, ~8 ms in TanStack Table (an object of ids), and
  ~21 ms in AG Grid.
- **Frameworks.** Herceg through `@herceg/react/grid`, `@herceg/vue/grid`,
  or `@herceg/svelte/grid` measures like the plain grid (data, sorting,
  and scrolling bypass the framework); framework cells cost what their
  components do ([Framework cells](#framework-cells)).
- **After destroying.** A second after being destroyed, Herceg and AG Grid
  have released their grids. TanStack Table keeps its last table, with its
  row objects, reachable until another is created (~51 MB at 100k), and
  Glide the last data it drew from.

## React integration

Herceg through `@herceg/react` next to plain herceg, from `npm run bench:react`.
Mounting and resizing go through React props; data replacement and streaming
change the table and bypass React. Each chart is its own React root, so
per-root setup is counted for every chart. The React wrappers of the other
libraries are not measured.

<!-- results:react -->
Measured 2026-12-11 at commit 7ecbea3c with react 19.3.0, react-dom 19.3.0, same environment as above.

| Scenario (median) | herceg | herceg via @herceg/react |
| --- | ---: | ---: |
| line-small-init (4 series x 200 points) | 0.70 ± 0.17 ms | 0.95 ± 0.24 ms |
| line-medium-init (10 series x 5,000 points) | 1.86 ± 0.24 ms | 2.01 ± 0.15 ms |
| line-large-init (1 series x 1,000,000 points) | 5.84 ± 0.31 ms | 5.33 ± 0.30 ms |
| area-medium-init (3 filled series x 5,000 points) | 1.27 ± 0.26 ms | 1.67 ± 0.21 ms |
| line-massive-init (1 series x 10,000,000 points) | 27.6 ± 0.75 ms | 30.0 ± 2.11 ms |
| line-medium-update (replace 10 x 5,000 points) | 1.14 ± 0.13 ms | 1.16 ± 0.14 ms |
| line-large-update (replace 1,000,000 points) | 3.76 ± 0.13 ms | 3.57 ± 0.11 ms |
| stream-dashboard-chart (15 series, 3,000-point window, +1 point per tick) | 1.04 ± 0.09 ms | 1.11 ± 0.07 ms |
| stream-large (1 series, 100,000-point window, +100 points per tick) | 0.71 ± 0.09 ms | 0.72 ± 0.10 ms |
| stream-massive (1 series, 1,000,000-point window, +10,000 points per tick) | 1.25 ± 0.11 ms | 1.27 ± 0.13 ms |
| ingest-chart-10hz (15 series, 3,000-point window, +1 point at 10 Hz) | 0 dropped, 10 Hz | 0 dropped, 10 Hz |
| ingest-chart-60hz (15 series, 3,000-point window, +1 point at 60 Hz) | 0 dropped, 62 Hz | 0 dropped, 62 Hz |
| ingest-chart-100hz (15 series, 3,000-point window, +1 point at 100 Hz) | 0 dropped, 100 Hz | 0 dropped, 100 Hz |
| ingest-large-100hz (1 series, 100,000-point window, +10 points at 100 Hz) | 0 dropped, 100 Hz | 0 dropped, 100 Hz |
| ingest-dashboard-10hz (10 charts x 15 series x 3,000 points, +1 point per series at 10 Hz) | 0 dropped, 10 Hz | 0.5 dropped, 10 Hz |
| hover-line-medium (pointer moves over 10 x 5,000 points) | 2.54 ± 0.41 ms | 0.84 ± 0.31 ms |
| hover-line-large (pointer moves over 1,000,000 points) | 0.55 ± 0.14 ms | 1.80 ± 0.14 ms |
| zoom-line-large (x ranges of 50%, 10%, and 1% of 1,000,000 points, panning) | 0.71 ± 0.33 ms | 0.81 ± 0.26 ms |
| zoom-line-massive (x ranges of 50%, 10%, and 1% of 10,000,000 points, panning) | 1.53 ± 0.47 ms | 1.60 ± 0.48 ms |
| resize-line-medium (resize 800x400 <-> 600x300) | 1.29 ± 0.13 ms | 1.32 ± 0.09 ms |
| dashboard (10 charts x 15 series x 3,000 points) | mount 17.6 ms, refresh 9.65 ms | mount 18.2 ms, refresh 10.1 ms |
| memory-line-large (1 chart, 1,000,000 points) | 0.3 MB heap, 30 nodes; first mount 1.0 MB heap, 6.4 ± 0.0 MB renderer, 14 MB GPU (canvas 5.1, tiles 9.0); GPU process 9.6 ± 4.4 MB | 0.4 MB heap, 31 nodes; first mount 1.4 MB heap, 7.3 ± 0.0 MB renderer, 14 MB GPU (canvas 5.1, tiles 9.0); GPU process 9.9 ± 0.0 MB |
| memory-dashboard (10 charts x 15 series x 3,000 points) | 6.1 MB heap, 708 nodes; first mount 8.3 MB heap, 21 ± 0.1 MB renderer, 49 MB GPU (canvas 24, tiles 25); GPU process 45 ± 0.9 MB | 6.5 MB heap, 718 nodes; first mount 9.1 MB heap, 22 ± 0.0 MB renderer, 49 MB GPU (canvas 24, tiles 25); GPU process 45 ± 1.6 MB |
| memory-small-100 (100 charts x 2 series x 100 points) | 9.8 MB heap, 3037 nodes; first mount 12 MB heap, 35 ± 0.0 MB renderer, 94 MB GPU (tiles 94); GPU process 99 ± 3.8 MB | 14 MB heap, 3137 nodes; first mount 16 MB heap, 40 ± 0.1 MB renderer, 94 MB GPU (tiles 94); GPU process 94 ± 0.0 MB |
| ingest-chart-60hz-60s (15 series, 3,000-point window, +1 point at 60 Hz for 60 s) | 0 dropped, 62 Hz | 0 dropped, 62 Hz |
| hover-trace-line-medium-60s (pointer moves every 8 ms over 10 x 5,000 points for 60 s) | 1.50 ms a move (p95 7.11) | 0.69 ms a move (p95 7.14) |
<!-- /results:react -->

## Statistical charts

`herceg.express` against Seaborn 0.13, function by function. Statistics were
checked against Seaborn, SciPy, and statsmodels (python/tests); charts are
herceg charts, so they are interactive, export to SVG, PNG, and PDF, and
work in notebooks and Streamlit, where Seaborn draws Matplotlib figures.

| Seaborn | herceg.express | Lacks |
| --- | --- | --- |
| `barplot`, `pointplot` | Mean, median, sum, min, max, or any function per category and series, with `("ci", level)` bootstrap intervals (Seaborn's resamples for a seed, and with `units` its structured bootstrap of repeated measures), `"pi"`, `"se"`, `"sd"`, or an interval function; weighted means (`weight`); series dodged (barplot's `dodge` with Seaborn's "auto"), outlined bars (`filled=False`); facets (`facet_row`, `facet_column`) with estimates per panel; `pointplot` joins its estimates with lines over the category axis (broken where a series has none), with `linestyles` or `linestyle="none"`. | Pandas aggregation names beyond the five, `"se"` about other estimators than the mean; `pointplot`'s `markers` and Seaborn's small dodge (herceg dodges as grouped bars do). |
| `lineplot` | Estimate per distinct x (or y, `orient="y"`) with bands or error bars, weighted means, or rows as they are (`estimator=None`), with `units` a line per unit; time positions; a line per level of `size` (widths, by Seaborn's mapping of numbers or categories) and `style` (Seaborn's dashes, scaled by each line's width), with a legend of each. | `markers`; size and style legends are legends of Express's own, not keys the engine draws. |
| `regplot`, `lmplot` | Polynomial least squares (`order`, weighted by `weight`), `logistic` and `robust` fits (statsmodels' GLM and RLM in NumPy, without statsmodels), `logx`, lowess (statsmodels' algorithm in NumPy), bootstrap bands (by rows, or `units`); `x_estimator` and `x_bins` estimates with `x_ci`; `x_partial`, `y_partial`, `fit_reg`, `truncate`; series and facets. | `x_jitter`, `y_jitter` (refused: they would move points off their values); `truncate=False` reaches the data's range, not the axes' limits. |
| `residplot` | Residuals of a polynomial or `robust` fit, with an optional lowess line; partials; one `color`. | — |
| `histplot` | Seaborn's bins (`bins`, `binwidth`, `binrange`, `discrete`), `normalize` as the histogram mark's (count, frequency, probability, percent, or density), `weight` (Seaborn's `weights`, with its warning for "auto" bins), `cumulative`, `common_norm` (off by default, as in the mark), layered, stacked, filled (`multiple="fill"`), or dodged series, bars, steps, or polygons (`element`), `shrink`, outlines (`filled=False`), x or y, KDE overlays on layered bars (along y over horizontal ones); bivariate histograms of x and y (Seaborn's bins per axis, counts checked against NumPy's `histogram2d`) as the 2D histogram mark, with Seaborn's `thresh`, `pthresh`, and `pmax`. | KDE over stacked, filled, or dodged series, `common_bins=False`; bivariate `cbar` and series. |
| `kdeplot` | 1D lines or `filled` areas, along x or (for `y` alone) along y, read by y in tooltips and the keyboard, with Scott's, Silverman's, or a given factor, `bw_adjust`, `cut`, `clip`, `common_norm` (off by default), `cumulative`, `weight`; 2D as contour lines or `filled` bands at Seaborn's `levels` and `thresh` (iso-proportions of the density's mass, resolved in NumPy and checked against Seaborn's), facets with levels shared by every panel; `multiple` layered, stacked, or as shares, `common_grid`, and `warn_singular`. | Bivariate series, per-facet levels, contour labels; stacks in series order from the baseline (Seaborn's puts the last lowest). |
| `ecdfplot` | `normalize` probability (Seaborn's proportion), percent, or count, complementary, `weight`, along x or y; a series of one distinct value shows as a point. | Seaborn's riser from 0 (or 1) before the first value: every point drawn is an observation's step, as tooltips and the keyboard read them. Along y, a lone value's point is read as points are, x (its share) first. |
| `rugplot` | Ticks of a length in pixels at the plot's edge, with tooltips and keyboard reading; `expand_margins` keeps that length clear on the other axis. | Height as a share of the axes. |
| `stripplot` | Jitter as the point mark's (a fraction of the band, or an `hg.Jitter`), by a hash of each row and a seed (points keep their places as data streams), dodge. | — |
| `swarmplot` | The point mark's `swarm`: each category's points packed without overlap in order of value, laid out again in the browser as the chart resizes and zooms (bounded: about 2 ms for 10,000 points in a band, 21 ms for 100,000), dodged by `series`; Seaborn's warning when more than `warn_thresh` of a category's points cannot be placed, from the same layout run in Python at the chart's size. | Exact Seaborn placement (its candidates stand 5% farther out); the warning estimates the plot's size, which a chart filling its container may not have. |
| `boxplot` | herceg's box plot mark, its outliers shown or hidden (`outliers`); `whiskers` ("tukey", "range", or an IQR multiple), notches; `dodge` (Seaborn's "auto"), outlines (`filled=False`). | Percentile whiskers. |
| `boxenplot` | herceg's boxen mark (TypeScript and every adapter too): Seaborn's letter values and depth rules (`depth` "tukey", "proportion", "trustworthy", "full", or a number), `outlier_proportion`, `trust_alpha`, `width_method` ("exponential", "linear", "area"), `outliers`; series side by side (`dodge`, Seaborn's "auto"), facets, outlines (`filled=False`). | Seaborn's lightened palette per level (herceg lightens by fill opacity); `gap`, `linecolor`. |
| `violinplot` | herceg's violin mark with Seaborn's densities (`bw_method`, `bw_adjust`, `cut`, `grid_size`, checked against Seaborn's drawing) and widths (`density_norm`, `common_norm`), series side by side (`dodge`) or `split` into halves (a series of at most two levels), `inner` box, quartiles, or none, outlines (`filled=False`). | The browser draws the densities by linear binning (within a percent of the peak), at most 512 points; `inner="stick"` and `"point"`. |
| `pairplot` | Scatter plots of every pair, or of `x_vars` with `y_vars`, with histograms or densities where a variable meets itself, `corner`; `kind` `"reg"` (fits and bands per series), `"kde"` (density contours), `"hist"` (2D histograms). | Shared y axes per row through the diagonal; series with the kde and hist kinds; `markers`. |
| `jointplot` | Scatter (or `kind="reg"`) with marginal histograms sharing its scales; `kind="kde"` (density contours, `filled`, with marginal densities), `kind="hist"` (a 2D histogram with marginal histograms), and `kind="hex"` (hexagons counting rows, with marginal histograms; hexagons across x are the floored mean of the strips' bin counts from `bins`); Seaborn's `ratio` and `space`, `marginal_ticks`. | Series with the kde, hist, and hex kinds, marginal densities with series; Seaborn's hex color map from `color` (Herceg uses its default ramp), and its grid-size rule (Herceg uses the strips' `bins="auto"` by default, rather than Freedman–Diaconis capped at 50 per axis). |
| `clustermap` | Average (or single, complete, weighted, ward) linkage of rows and columns, or SciPy linkages given (`row_linkage`, `col_linkage`), z-scores or min-max scaling, dendrograms in side panels, strips of row and column colors (`row_colors`, `col_colors`, `colors_ratio`), masked cells. | Matplotlib's color names outside CSS's (`"C0"`, `"r"`). |
| `countplot`, `catplot`, `displot`, `relplot` | — | Not in express (`hg.bar`, `hg.histogram`, and facets cover some). |

Seaborn draws a figure of what it computed; to show new data, the plot is
drawn again. An express chart remembers its call: `hx.recompute(chart,
data)` makes it again from new data with the same arguments and seed,
reusing the bootstrap results of groups whose values did not change (a
lineplot of 1,000 timepoints given one more resamples one group), and a
notebook widget of one recomputes on `append` and `replace`, sending only
the tables that changed when its marks are the same and keeping the
displays' zoom, brush, and legend. Plotly Express charts are figures of
data too; their trendlines and marginals are computed again by calling
the function again.

Timings from `npm run bench:express` (raw samples, versions, and inputs in
`benchmarks/results/express.json`): Apple M6, Python 3.13, NumPy 2.5, SciPy
1.18, Seaborn 0.13.2, statsmodels 0.15; medians of 3 to 10 runs after a
warmup, with the peak Python memory of one more run, on an otherwise idle
machine. "Compute" times the numerical routine alone, "chart" the express
function and `to_spec()`, "recompute" `hx.recompute` of a chart and
`to_spec()`, and "SVG" static export of a chart already built.

| Workload | herceg.express | Reference |
| --- | --- | --- |
| Bootstrap, 1,000 means of 100,000 values (compute) | ~190 ms, 3.1 MiB | Seaborn's `bootstrap`: ~280 ms, 2.3 MiB |
| Bootstrap, 1,000 medians of 100,000 values (compute) | ~755 ms, 4.6 MiB | Seaborn's `bootstrap`: ~855 ms, 2.3 MiB |
| Bootstrap, 1,000 means of 1,000 values in 20 units (compute) | ~10 ms | Seaborn's structured `bootstrap`: ~32 ms |
| `barplot`, 100,000 rows, 4 groups, 95% CI (chart) | ~215 ms | — |
| `lineplot`, 1,000 x values of 10 rows, 95% CI (chart; recompute after one more x value) | ~53 ms; ~4 ms | — |
| Logistic fit and 95% band, 1,000 rows, 1,000 resamples (compute) | ~155 ms | Seaborn with statsmodels' GLM: ~650 ms |
| Robust fit and 95% band, 1,000 rows, 1,000 resamples (compute) | ~300 ms | Seaborn with statsmodels' RLM: ~1.2 s |
| `pairplot`, 10,000 rows x 5 columns, series (chart; SVG) | ~28 ms; SVG ~52 ms more | — |
| `clustermap`, 500 x 50 (chart, SciPy's linkage) | ~3.7 ms | — |
| Average linkage, 500 x 50, the NumPy fallback (compute) | ~70 ms, 10 MiB | SciPy's `linkage`: well under ~3.7 ms (inside the chart time above) |
| Lowess, 10,000 rows, `delta=0` (compute; Seaborn's default) | ~0.8 s | statsmodels: ~1.2 s |
| Lowess, 10,000 rows, `delta` 1% of the x range (compute) | ~10 ms | statsmodels: ~13 ms |

Resampling a chunk of resamples at a time makes the bootstraps faster than
Seaborn's one-resample loop; chunks take about 8 MiB of arrays (or one
resample, when that is larger), so 1,000 resamples of 100,000 values peak
at 3.1 MiB, near Seaborn's 2.3 MiB. Logistic and robust fits iterate every
resample of a chunk together, where Seaborn fits one statsmodels model per
resample. Lowess, in NumPy, computes each chunk of local fits with BLAS
dot products and is faster than statsmodels' compiled loop. A recompute reuses
the intervals of groups whose values did not change (one new x value
resamples one group of 1,001). Seaborn's own pair plots draw 20 Matplotlib
scatter plots of 10,000 points on the CPU, while herceg sends the columns
once and draws them in the browser, so the two totals are not compared.

## Common tasks

The same twelve tasks written with each library, as an experienced user of
it would write them from its documentation, over identical data
([benchmarks/src/ease](../benchmarks/src/ease), one directory per task and a
file per library, with React and Python versions where they are natural).
`benchmarks/src/ease/samples.test.tsx` mounts every TypeScript sample in Chrome
and checks what it draws (series, axes, annotations, the tooltip under the
pointer, the synced chart, the rolling window, the exported files), and
`python/tests/test_ease_samples.py` runs the Python ones, so the samples keep
working as the libraries change. The same test checks the mistakes the tables
report that happen at runtime (compile errors are checked by type-checking
the samples).

Versions: ECharts 6.1.0, TanStack Charts 1.0.0 (with d3-scale 4.0.2 for time
scales), Chart.js 4.5.1 (with chartjs-adapter-date-fns 3.0.0), Plotly.js 4.1.2
(`plotly.js-dist-min`), React 19.3.0, and Herceg at this commit. Not installed,
so not used: chartjs-plugin-annotation and chartjs-plugin-zoom, the community
React wrappers (echarts-for-react, react-chartjs-2, react-plotly.js),
pyecharts, and jsPDF. The Chart.js samples of tasks 4 and 5 therefore draw
annotations and zoom with code of their own, which an experienced user would
leave to those plugins: their line counts and concepts do not represent
Chart.js with its plugins. Plotly Python and Kaleido are not in the test environment either: the
Plotly Express samples follow Plotly's documentation and are skipped by
pytest, and the message quoted for task 11 is Plotly Express's, not run here.

How to read the tables:

- **Lines** are lines that are not blank, not comments, and not the import of
  the shared data, after formatting (biome, ruff); `node
  --experimental-strip-types benchmarks/src/ease/lines.ts` counts them.
  Imports count. The samples import whole bundles (`echarts`,
  `chart.js/auto`, `plotly.js-dist-min`); their tree-shaken setups add about
  ten lines of registration (`echarts.use([...])`, `Chart.register(...)`).
  Herceg's and TanStack's imports are tree-shaken already.
- **Concepts** are what a newcomer has to learn for the task, beyond the
  previous tasks.
- **Mistake** is one plausible error and what the library does with it, as
  observed in these samples: a type error, a runtime message, or a silently
  wrong chart.
- Every chart shows a tooltip at the nearest x, which is Herceg's default;
  the others need `tooltip: { trigger: "axis" }` (ECharts), `interaction: {
  mode: "index", intersect: false }` (Chart.js), `hovermode: "x"` with
  several series (Plotly), and `focus: "group-x"` with the `tooltip`
  extension (TanStack). TanStack Charts draws no title (the page's heading
  and the required `ariaLabel` name a chart).

Line counts favor libraries whose idioms are short to write, not those that
are easiest to get right; the concepts and mistakes columns matter more.

### 1. A basic line chart

Daily latency over 60 days with a title, a time x axis, and a y axis title.
[01-line](../benchmarks/src/ease/01-line)

| Library | Lines | Concepts | Mistake: a misspelled field (`"latncy"`) |
| --- | --- | --- | --- |
| Herceg | 9; React 10 | `table` of columns, `time()`, a mark function (`line`), `createChart` options (`title`, `y: { title }`) | Compile error; in JavaScript, `line y: no field "latncy"; the table has "time", "p50"`. |
| ECharts | 13 | `init` and `setOption`, the option object, `dataset` and `encode`, axis `type: "time"`, the tooltip component | `encode: { y: "latncy" }`: no error or warning; the series falls back to the dataset's first value column, so a typo for another column draws the wrong one. |
| TanStack Charts | 19; React 18 | `defineChart`, marks (`lineY`), scale factories (d3's `scaleUtc`, with `Date` values), `mountChart` and its required `ariaLabel`, focus strategies, the `tooltip` extension | Compile error (fields are inferred from the rows); in JavaScript, no error and no line. |
| Chart.js | 15 | a `<canvas>`, `type` with `data.labels` and `datasets`, the time scale and its date adapter, `interaction` | The sample's arrays have no field names. With object rows and `parsing: { yAxisKey: "latncy" }`, as in task 2's sample, nothing is parsed or drawn, without a warning. |
| Plotly | 12 | traces (`type`, `mode`), layout, axis `type: "date"`, `newPlot` (a promise) | It takes arrays, so the mistake is a property read that TypeScript catches. Leaving out `xaxis.type: "date"` shows epoch milliseconds as "1.77T" without a warning. |

Herceg and TanStack Charts check field names against the data's type;
ECharts and Chart.js take field names as plain strings, which a typo leaves
silently wrong. Epoch milliseconds
need saying in every library: `time()` in Herceg (a number column is a
number axis, whatever the field is named; `time()` also takes Dates and
ISO 8601 strings), `type: "time"` in ECharts and Chart.js, `type: "date"` in
Plotly, and `Date` objects in TanStack.

### 2. A multi-series chart

Three services' latency from a long table (a row per service and day), one
line per service with a legend. [02-multi-series](../benchmarks/src/ease/02-multi-series)

| Library | Lines | Concepts | Mistake: the series field holds numbers (HTTP status codes) |
| --- | --- | --- | --- |
| Herceg | 9; React 10 | `series` field | Compile error; in JavaScript, `line series: field "status" holds number values; expected category; give its values as strings, or numbers wrapped in category()`. |
| ECharts | 20 | the `legend` component; a series per group, grouped by hand (or with `dataset` filter transforms) | Works: groups are built in application code. |
| TanStack Charts | 20 | the `color` channel groups lines; `colorLegend` | Works: two lines and a legend. |
| Chart.js | 22 | a dataset per group, grouped by hand; `parsing` keys | Works. |
| Plotly | 20 | a trace per group, grouped by hand; `hovermode` | Works. |

Splitting long data is one option in Herceg and TanStack Charts; the others
make the application group the rows. Herceg is the strict one about kinds:
categories come from strings, so numeric codes need `category(codes)`.
Herceg's samples take columns; from the rows, `fromRows(serviceRows, {
types: { time: "time" } })` reads them, the epoch milliseconds as times (a
concept more).

### 3. A custom tooltip

The tooltip shows the date as "Wed, Jan 21", the value with "ms", and the
day's request count, a field that is not plotted. [03-tooltip](../benchmarks/src/ease/03-tooltip)

| Library | Lines | Concepts | Mistake |
| --- | --- | --- | --- |
| Herceg | 12; React 16 | a mark's `tooltip: { fields }` for the request count, axes' `tooltipFormat` (Intl options) for the date and the unit, the chart's `locale` and `timeZone` | A misspelled field: compile error; in JavaScript, `line tooltip.fields[0]: no field "reqeusts"; the table has "time", "p99", "requests"`. |
| ECharts | 27 | `tooltip.formatter`, its params (an array with `trigger: "axis"`), `EChartsOption` typing and casts of `params.data` | Formatters return HTML: text from data containing `<` is parsed as markup. |
| TanStack Charts | 29; React 40 | `tooltip: { use, format }` with typed rows; in React, `renderTooltipBody` from `@tanstack/charts/react/tooltip` | Passing `renderTooltipBody` to the `Chart` of `@tanstack/charts/react`: compile error (that component lacks the prop). |
| Chart.js | 33 | `plugins.tooltip.callbacks` (`title`, `label`), tooltip items (`parsed`, `dataIndex`) | Without `intersect: false`, the tooltip shows only with the pointer on a point. |
| Plotly | 17 | `hovertemplate` syntax (`%{x\|%a, %b %-d}`, d3-format), `customdata`, `<extra></extra>` | Leaving out `<extra></extra>`: a second box with the trace's name appears beside the tooltip. |

Herceg and Plotly describe the content as data, which their Python
packages and specs share: Herceg names more fields of the row
(`tooltip=hg.Tooltip(fields=["requests"])` in Python, where Plotly Express
takes `hover_data`) and formats values per axis, Plotly writes a template.
Herceg's tooltip keeps a row per series, so its layout is the built-in one
("Wed, Jan 21", then "p99 304 ms" and "requests 12,480") rather than the
sentence the other samples write; the keyboard's announcements read the
same fields. For content of its own, `renderTooltip` (JavaScript only;
React content in `@herceg/react`) draws in the built-in box, keeping its
placement and crosshair, as the other formatters do. ECharts' formatters
return HTML, TanStack's typed rows, and Chart.js's callbacks lines of text.

### 4. An annotation

A threshold rule labeled "SLO" and a labeled band over an incident window.
[04-annotation](../benchmarks/src/ease/04-annotation)

| Library | Lines | Concepts | Mistake: the band's dates as ISO strings (`"2026-01-21"`) |
| --- | --- | --- | --- |
| Herceg | 13; React 12 | `rule` and `region` marks with constant positions; mark order (regions first to shade underneath) | Compile error; in JavaScript, `region x1: "2026-01-21" names a field, and fields need a table; pass the table first, or give a number or Date`. |
| ECharts | 23 | `markLine` and `markArea` on a series, their data formats (`[{ yAxis }]`, `[[start, end]]`) | Works: ECharts parses date strings on time axes. |
| TanStack Charts | 44 | `ruleY`, `rect` with explicit y extents (rects span values, not the plot), `text` marks for labels | `TypeError: A temporal scale factory requires Date channel values`. |
| Chart.js | 40, without its plugin | a plugin of your own with canvas drawing and `scale.getPixelForValue` (chartjs-plugin-annotation, not installed, takes options instead) | `getPixelForValue` takes parsed numbers: the band is not drawn, without a warning. |
| Plotly | 37 | `layout.shapes`, `xref`/`yref` (`"paper"` spans the plot), shape `label`s | Works: Plotly takes date strings. |

Annotations are marks in Herceg, sharing the chart's scales; they leave
the axis domains to the data unless given `contributeDomain: true`
([Annotations](guide/marks.md#annotations)). TanStack composes them from general marks, ECharts
attaches them to a series, Plotly lays them out in paper or data coordinates,
and Chart.js has an annotation plugin. With it (documented, not run here),
the plugin of the sample becomes options, about half the lines:

```ts
import annotationPlugin from "chartjs-plugin-annotation";
Chart.register(annotationPlugin);
// options.plugins:
annotation: {
  annotations: {
    incident: { type: "box", xMin: incident.start, xMax: incident.end, label: { display: true, content: "Incident" } },
    slo: { type: "line", yMin: SLO, yMax: SLO, label: { display: true, content: "SLO" } },
  },
},
```

### 5. Two synchronized charts

Latency and request charts whose cursors and zoomed x ranges follow each
other. [05-sync](../benchmarks/src/ease/05-sync)

| Library | Lines | Concepts | Mistake: zoom turned on in only one chart |
| --- | --- | --- | --- |
| Herceg | 17; React 16 | `interaction: { zoom: "x", sync: "name" }` | The other chart still follows the zoom; it just does not zoom by its own wheel. |
| ECharts | 19 | `echarts.connect`, `dataZoom` (`type: "inside"`) | The chart without `dataZoom` does not follow, without a warning. |
| TanStack Charts | 46, partly | `createChartCursor` and `cursorHost` (`match: "x"`), `zoomX` with a `controlledSignal`, an application-owned window that rebuilds both definitions, visible rows and `clip` | Not applicable: the application applies the window to both charts. |
| Chart.js | 42, without its plugin | `onHover`, `setActiveElements` on the other chart and its tooltip, scale `min`/`max`, wheel handling by hand (chartjs-plugin-zoom is not installed) | Not applicable: all of it is application code. |
| Plotly | 40 | `plotly_relayout` and `plotly_hover` events, `Plotly.relayout` with only the x axis' keys, `Plotly.Fx.hover` (missing from @types/plotly.js), a guard against echoes | Not applicable: as for Chart.js. |

One option in Herceg, one call in ECharts, and event plumbing elsewhere
(chartjs-plugin-zoom would replace the Chart.js sample's wheel code, not its
cursor code). The TanStack sample does half the task: in TanStack Charts
1.0.0, `zoomX`'s surface takes the pointer, so over a zoomable plot the
tooltip and the shared cursor do not follow it (the samples' test checks only
the shared zoom there). Plotly charts that can share one figure are simpler
as subplots with matching x axes.

### 6. Streaming with a rolling window

A reading every 100 ms, keeping the newest 300.
[06-streaming](../benchmarks/src/ease/06-streaming)

| Library | Lines | Concepts | Mistake: changing the data without telling the chart |
| --- | --- | --- | --- |
| Herceg | 11; React 16 | a table's `maxRows`, `appendRow` (tables redraw their charts once a frame) | Tables are changed through their methods, which redraw. Writing into a typed array the table borrowed shows nothing until something else redraws. |
| ECharts | 20 | trimming by hand, `setOption` with the new data | Pushing to the array without `setOption`: the chart stays as it was. |
| TanStack Charts | 24; React 29 | trimming by hand, a new definition per change (`host.update`, or state and `useMemo` in React) | Mutating the rows without a new definition: the chart stays as it was. |
| Chart.js | 25 | trimming by hand, `chart.update()`, `animation: false` | Without `update()`: the chart stays as it was. |
| Plotly | 14 | `extendTraces` with its `maxPoints` argument | Mutating the trace's arrays: the plot stays as it was until a redraw. |

Herceg's tables and Plotly's `extendTraces` own the window; elsewhere the
application trims and resubmits data. In React, Herceg's chart never
re-renders for data, while TanStack's re-renders through React state on each
reading.

### 7. A line of 100,000 points

[07-large](../benchmarks/src/ease/07-large)

| Library | Lines | Concepts | Mistake: leaving out the large-data settings |
| --- | --- | --- | --- |
| Herceg | 8 | none new: typed arrays are used as they are, and level of detail is automatic | Nothing to leave out. |
| ECharts | 15 | `sampling: "lttb"`, `showSymbol: false` | Without them, every point is drawn, symbols too where they fit, which is slower to render and hover. |
| TanStack Charts | 20 | `mountCanvasChart`, a row object per point | The SVG host draws it too, as one path; the documented route for dense signals is an envelope the application computes. |
| Chart.js | 22 | `parsing: false` with points as `{ x, y }`, `normalized`, the `decimation` plugin, `animation: false`, `pointRadius: 0` | With defaults, every point is parsed, animated, and drawn as a dot; decimation silently does nothing while `parsing` is on, as its documentation says. |
| Plotly | 9 | `scattergl` | Plain `scatter` draws it too, since Plotly simplifies SVG line paths; `scattergl` is the documented choice for large data. |

[Initial render](#initial-render) and [Interaction](#interaction) measure
these libraries' large lines with the same settings (ECharts there samples
with `minmax`).

### 8. A custom mark

A lollipop per day: a stem from zero and a dot at the value.
[08-custom-mark](../benchmarks/src/ease/08-custom-mark)

| Library | Lines | Concepts | Mistake: forgetting that the stems start at zero |
| --- | --- | --- | --- |
| Herceg | 24 | `custom` with fields and `draw` (the scales, shape functions, `series` and `rowAt`), the mark's `zero: "y"` | Leaving out `zero: "y"`: the y axis fits the values only; stems are cut at the plot's bottom, without a warning. |
| ECharts | 31 | a `custom` series, `renderItem` with `api.coord`, `api.value`, and `api.visual`, graphic elements | Value axes include zero by default. |
| TanStack Charts | 72 | `createMark`: channels (which set the domains), `render` returning keyed scene nodes and the `ChartPoint`s the pointer, keyboard, and tooltip find, the theme's palette | Without `includeZero`, stems run out of the plot, over the axis and the page below. |
| Chart.js | 35 | dots as a scatter dataset, a plugin drawing stems from the dataset's elements, `interaction` | Without `beginAtZero`, stems run over the x axis. |
| Plotly | 22 | no custom marks: a `layout.shapes` line per row beside a marker trace, `rangemode: "tozero"`, `hovermode` | Shapes count toward autorange, so they stay in view. |

Herceg's custom mark gets tooltips, keyboard reading, the legend, and the
text alternative from its fields; ECharts' custom series takes part in the
axis tooltip through `encode`; TanStack's answers the pointer only through
the points its `render` returns, which is most of its sample's length;
Chart.js and Plotly draw beside a built-in dataset or trace, which carries
the tooltips.

### 9. A theme

The multi-series chart, dark, with a brand palette, on a light page.
[09-theme](../benchmarks/src/ease/09-theme)

| Library | Lines | Concepts | Mistake: a misspelled theme name (`"drak"`) |
| --- | --- | --- | --- |
| Herceg | 10; React 11 | `theme: { extends, tokens: { palette } }`; named themes paint their own background, `"auto"` the page's | Compile error; in JavaScript, the chart shows `theme: no theme "drak"; use "light", "dark", "high-contrast", "high-contrast-dark", "auto"` in its place and logs it (or reports it to `onError`); in Python, the spec's check refuses it when the chart is displayed or exported. |
| ECharts | 21 | a built-in theme named at `init`, `color` in the option | Draws in the default theme, without a warning. |
| TanStack Charts | 27 | `theme` tokens in the definition (or CSS variables and `color`) | No named themes. |
| Chart.js | 35 | no themes: colors per dataset, scale, and title, and a CSS background for the canvas | No named themes. |
| Plotly | 25 | `paper_bgcolor`, `plot_bgcolor`, `font`, `gridcolor`, `colorway` | `template: "plotly_dark"` (Plotly Python's) is ignored in plotly.js, without a warning; plotly.js bundles no named templates. |

Herceg's and ECharts' dark themes paint their own surfaces, so they read the
same on a light page; Herceg's `"auto"` (or `background: "transparent"`)
shows the page instead, for charts on tinted cards. Chart.js, Plotly.js,
and TanStack Charts take the colors from the application.

### 10. Export

SVG, PNG, and PDF of the basic line chart, in the browser (Python below).
[10-export](../benchmarks/src/ease/10-export)

| Library | Lines | SVG / PNG / PDF | Mistake: exporting right after creating the chart |
| --- | --- | --- | --- |
| Herceg | 16 | `chart.toSVG()` / `chart.toPNG({ dpi })` (a promise of a `Blob`) / `renderToPDF(chart)` from `herceg/pdf` | No animation by default; exports render the chart's state at once. |
| ECharts | 24 | a second, SVG-renderer instance (`ssr: true`, `renderToSVGString`) / `getDataURL` / none | With animation on (the default), the PNG caught the line half drawn (a data URL of 17.7k characters instead of 29.4k). |
| TanStack Charts | 20 | `serializeChartSvg` / `renderChartImage` / none | No animation by default. |
| Chart.js | 16 | none / `toBase64Image` / none | With animation on (the default), the PNG was nearly empty (7.1k characters instead of 55.1k). |
| Plotly | 17 | `Plotly.toImage` as a data URL, decoded / `Plotly.toImage` / none in the browser | Both calls are promises; forgetting `await` gives a promise, not an image. |

Herceg is the only one with a PDF in the browser. Its three exports show the
mounted chart as it is (zoomed, with series hidden); `renderToSVG` and
`renderToPDF(options)` draw options without a DOM. Chart.js exports at its
canvas' resolution (`devicePixelRatio`); the others were asked for twice the
chart's size. In Python, a live widget has no PNG of what it shows: a cell
cannot wait for the browser's reply, so `chart.save` draws the chart as
Python built it. Python saves all three by file
extension (`chart.save("latency.png", dpi=192)`, 5 lines), as Plotly Python does
through Kaleido (`fig.write_image`, 5 lines).

Herceg's SVG `report: "items"` returns listed items (a waterfall's steps
as bars) with the keys, rows, and boxes a browser click carries. Crowded
bars and other unsupported representations are named per panel/mark in
`unlisted`, with a reason, while the other marks remain listed. The 5,000-item and 50,000-row-reference
limits still refuse the export. Equivalent item-account reports from the
comparison libraries have not been measured here.

### 11. A Python notebook chart

Task 2's chart from a pandas DataFrame in a notebook cell.
[11-notebook](../benchmarks/src/ease/11-notebook)

| Library | Lines | Concepts | Mistake: a misspelled column |
| --- | --- | --- | --- |
| Herceg | 10 | `hg.line(df, x=, y=, series=, title=, y_axis=hg.AxisOptions(title=))`; the chart displays itself | `hg.ChartError` (a `ValueError`): `line y: no column 'latncy'; the data has 'time', 'service', 'latency'` when the chart is built. |
| Plotly Express | 10 | `px.line(df, x=, y=, color=, title=, labels=)`; the figure displays itself | `ValueError: Value of 'y' is not the name of a column in 'data_frame'. Expected one of ['time', 'service', 'latency'] but received: latncy`. |

The two are alike: one call over a DataFrame, named columns, and an error
that lists the columns. Plotly Express names series `color` and relabels
axes through `labels`; Herceg names them `series`, as its TypeScript does,
and takes axes as `x_axis`/`y_axis` in one-call helpers, since `x` and `y`
name columns. ECharts (through the community pyecharts), TanStack Charts,
and Chart.js have no Python packages.

### 12. Bars and a line over categories

Monthly revenue bars with a target line over the same months.
[12-bar-line](../benchmarks/src/ease/12-bar-line)

| Library | Lines | Concepts | Mistake: the line's values in another month order than the bars' |
| --- | --- | --- | --- |
| Herceg | 9 | `bar` and `line` over one category axis | Categories match by value. |
| ECharts | 17 | a category axis, series of two types | With `xAxis.data` and value arrays, values pair by position: misaligned without a warning. |
| TanStack Charts | 21 | `barY` and `lineY` over one band scale | Categories match by value. |
| Chart.js | 20 | a mixed chart (a dataset's own `type`) | `labels` and data pair by position: misaligned without a warning. |
| Plotly | 11 | a bar trace and a scatter trace on one category axis | Categories match by value. |

### What the tasks show

- Herceg's samples are the shortest, or tied, in 11 of the 12 tasks: several
  series from long data, tooltip content, annotations, synced charts,
  streaming, 100,000 points, themes, export, and bars with a line over
  their categories each take one option, mark, or call, and field names are checked at compile time in TypeScript and
  React, with runtime messages that name the field and the fix.
- Its custom marks need a stated baseline (`zero`), as other libraries'
  axes do, and its tooltip lays fields out in rows rather than in a
  template of the application's own.
- TanStack Charts is typed as strictly, but leaves zoom windows, visible
  rows, rolling windows, and annotation extents to the application, and in
  1.0.0 its zoom control and pointer tooltips exclude each other.
- ECharts covers every task with options, but misspelled fields and theme
  names fail silently, and `setOption` checks nothing unless the option is
  annotated as `EChartsOption`.
- Chart.js leaves annotations and zoom to plugins (not measured here), and
  needs the most settings for large data; animated charts export their first
  frame.
- Plotly is the most concise for tooltips and, through Plotly Express, in
  Python, and needs event plumbing for synced charts and `type: "date"` for
  epoch milliseconds.

## Other browsers

The browser suite repeated in WebKit and Firefox. Compare libraries within
each engine's tables, not with Chrome's.

<details>
<summary>WebKit</summary>

The same suite in WebKit, the engine of Safari, through Playwright's WebKit
build (`npm run bench -- --browser webkit --headless`; not Safari itself, and
headless, since headed windows behind others get throttled frames). WebKit cannot
produce frames faster than the display, so every timing below is the latency
from the operation to the next frame, including the wait for it: operations
start wherever in a frame they are issued (pointer moves from the event), and
differences smaller than a frame (the idle cadence below) are noise. Compare
libraries within these tables, not with the Chrome tables above, which
disable the frame rate limit. Times to WebGL drawing finished are taken as
in Chrome, and wait for a frame too, so they move with frame alignment
(Plotly's 10M-point zoom: ~15 ms to the frame, ~20 ms to its drawing
finished). Memory, heap or process, is not measured (both need Chrome's
DevTools protocol; see `benchmarks/README.md`), nor are long frames.

<!-- results:webkit -->
- Date: 2026-12-12, commit 3616e131
- Machine: Apple M6, 12 cores, 32 GB, Darwin 27.0.0
- Browser: WebKit 26.6 through Playwright 1.63.0 (webkit revision 2359), GPU Apple GPU, headless, idle frames every 16.7 ms
- Viewport 1280x1400, device pixel ratio 2
- Libraries: herceg 0.1.0 (3616e131), echarts 6.1.0, chartjs 4.5.1, plotly 4.1.2, tanstack 1.0.0, uplot 1.6.32
- Renderers (normal / large config): herceg: auto (svg below 4,000 drawn points, canvas above; 3D charts on WebGL from 20,000 points or 10,000 surface cells) / auto; echarts: canvas / canvas (sampling: minmax, large: true); chartjs: canvas / canvas (parsing: false, min-max decimation); plotly: svg / webgl (scattergl); tanstack: svg / canvas (mountCanvasChart); uplot: canvas / canvas

| Scenario (ms, median ± MAD) | herceg | echarts | chartjs | plotly | tanstack | uplot |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| line-small-init (4 series x 200 points) | 17.4 ± 0.47 | 15.3 ± 1.14 | 15.6 ± 0.36 | 16.9 ± 0.16 | 17.2 ± 0.31 | 16.9 ± 0.15 |
| line-medium-init (10 series x 5,000 points) | 16.9 ± 0.06 | 14.8 ± 0.65 | 15.3 ± 0.09 | 30.3 ± 0.21 | 33.8 ± 1.03 | 16.8 ± 0.03 |
| line-large-init (1 series x 1,000,000 points) | 16.8 ± 0.08 | 73.8 ± 2.50 | 12.3 ± 0.06 | 306 ± 10.7 | 606 ± 45.3 | 16.7 ± 0.02 |
| area-medium-init (3 filled series x 5,000 points) | 16.9 ± 0.09 | 15.5 ± 0.15 | 15.3 ± 0.13 | 17.4 ± 0.04 | 17.2 ± 0.19 | 16.7 ± 0.18 |
| bar-small-init (12 categories x 3 series) | 17.4 ± 0.13 | 13.5 ± 0.71 | 14.8 ± 0.49 | 16.8 ± 0.06 | 17.0 ± 0.17 | n/a |
| bar-medium-init (100 categories x 4 series) | 17.0 ± 0.21 | 16.7 ± 0.04 | 15.8 ± 0.17 | 16.9 ± 0.01 | 17.1 ± 0.07 | n/a |
| scatter-medium-init (10,000 points) | 16.8 ± 0.07 | 409 ± 0.26 (first frame 17.2) | 15.6 ± 0.15 | 67.1 ± 1.30 | 32.6 ± 0.36 | n/a |
| scatter-large-init (200,000 points) | 17.3 ± 0.20 | 105 ± 16.9 (first frame 23.7) | 53.0 ± 1.32 | 45.5 ± 4.14 | 204 ± 11.1 | n/a |
| heatmap-medium-init (100 x 100 cells) | 16.8 ± 0.30 | 389 ± 8.93 (first frame 16.4) | n/a | 16.7 ± 0.03 | 44.2 ± 2.69 | n/a |
| heatmap-large-init (500 x 500 cells) | 16.8 ± 0.20 | 11046 ± 329 (first frame 42.1) | n/a | 110 ± 3.70 | incorrect | n/a |
| candlestick-small-init (200 candles, each drawn by every library) | 17.0 ± 0.47 | 16.7 ± 0.07 | n/a | 17.3 ± 0.06 | n/a | n/a |
| candlestick-large-init (100,000 candles; each library's large-data strategy) | 17.1 ± 0.02 | 249 ± 46.5 (first frame 52.4) | n/a | 837 ± 19.9 | n/a | n/a |
| bubble-medium-init (10,000 points sized and colored by two fields) | 16.8 ± 0.02 | 393 ± 0.64 (first frame 18.4) | 46.4 ± 0.43 | 83.4 ± 1.60 | n/a | n/a |
| histogram-medium-init (10,000 values in bins 5 wide from 25, x from 25 to 175) | 17.2 ± 0.23 | n/a | n/a | 16.8 ± 0.02 | n/a | n/a |
| histogram-large-init (1,000,000 values in bins 5 wide from 25, x from 25 to 175) | 17.3 ± 0.16 | n/a | n/a | 62.6 ± 1.12 | n/a | n/a |
| line-massive-init (1 series x 10,000,000 points) | 18.3 ± 0.20 | 743 ± 35.3 | 106 ± 6.30 | 3119 ± 245 | 10231 ± 1127 | 59.9 ± 1.22 |
| scatter-massive-init (1,000,000 points) | 17.2 ± 0.06 | 386 ± 34.8 (first frame 78.2) | 323 ± 4.64 | 157 ± 4.06 | incorrect | n/a |

| Scenario (ms, median ± MAD) | herceg | echarts | chartjs | plotly | tanstack | uplot |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| line-medium-update (replace 10 x 5,000 points) | 16.8 ± 0.17 | 16.7 ± 0.02 | 16.7 ± 0.02 | 31.0 ± 0.31 | 33.7 ± 3.28 | 16.6 ± 0.09 |
| line-large-update (replace 1,000,000 points) | 16.6 ± 0.18 | 91.4 ± 4.32 | 16.5 ± 0.18 | 343 ± 4.42 | 606 ± 45.6 | 16.5 ± 0.34 |
| bar-medium-update (replace 100 x 4 bars) | 16.7 ± 0.38 | 16.6 ± 0.05 | 16.7 ± 0.06 | 16.6 ± 0.08 | 16.7 ± 0.08 | n/a |
| scatter-medium-update (replace 10,000 points) | 16.6 ± 0.16 | 400 ± 0.28 (first frame 7.98) | 16.6 ± 0.08 | 59.5 ± 0.16 | 48.5 ± 1.28 | n/a |
| heatmap-medium-update (replace 100 x 100 cells) | 16.7 ± 0.15 | 384 ± 1.48 (first frame 14.1) | n/a | 16.6 ± 0.05 | 55.4 ± 0.88 | n/a |

| Scenario (ms, median ± MAD) | herceg | echarts | chartjs | plotly | tanstack | uplot |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| stream-dashboard-chart (15 series, 3,000-point window, +1 point per tick) | 16.7 ± 0.38 | 16.7 ± 0.09 | 16.6 ± 0.13 | 28.9 ± 2.03 | 29.0 ± 2.89 | 16.7 ± 0.08 |
| stream-large (1 series, 100,000-point window, +100 points per tick) | 16.6 ± 0.22 | 16.6 ± 0.12 | 16.7 ± 0.19 | 34.2 ± 0.56; WebGL done 36.2 ± 0.47 | 49.6 ± 1.61 | 16.7 ± 0.13 |
| stream-massive (1 series, 1,000,000-point window, +10,000 points per tick) | 16.6 ± 0.59 | 111 ± 3.01 | 16.7 ± 0.10 | 333 ± 8.51; WebGL done 348 ± 3.04 | 619 ± 25.2 | 16.7 ± 0.04 |

| Scenario (frame interval p50 / p95 / p99, dropped frames, achieved ingest rate) | herceg | echarts | chartjs | plotly | tanstack | uplot |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| ingest-chart-10hz (15 series, 3,000-point window, +1 point at 10 Hz) | 16.7 / 17.3 / 18.6 ms, 0 dropped, 9 Hz | 16.7 / 39.0 / 44.7 ms, 56 dropped, 9 Hz | 16.7 / 28.8 / 32.7 ms, 24 dropped, 9 Hz | 16.7 / 40.8 / 45.6 ms, 60 dropped, 9 Hz | 16.7 / 38.1 / 43.4 ms, 55.5 dropped, 9 Hz | 16.7 / 23.3 / 28.1 ms, 10.5 dropped, 9 Hz |
| ingest-chart-60hz (15 series, 3,000-point window, +1 point at 60 Hz) | 16.7 / 17.1 / 17.6 ms, 0 dropped, 50 Hz | 16.7 / 20.1 / 20.9 ms, 1.5 dropped, 50 Hz | 16.7 / 20.6 / 21.2 ms, 1 dropped, 50 Hz | 25.4 / 29.7 / 30.3 ms, 138 dropped, 39 Hz | 27.1 / 31.0 / 32.4 ms, 179 dropped, 36 Hz | 16.7 / 20.2 / 20.8 ms, 3 dropped, 50 Hz |
| ingest-chart-100hz (15 series, 3,000-point window, +1 point at 100 Hz) | 16.7 / 17.7 / 17.7 ms, 0 dropped, 73 Hz | 16.1 / 22.3 / 23.1 ms, 0.5 dropped, 83 Hz | 16.7 / 21.2 / 22.0 ms, 0.5 dropped, 83 Hz | 25.5 / 29.8 / 31.1 ms, 139 dropped, 39 Hz | 27.3 / 31.0 / 32.6 ms, 178.5 dropped, 36 Hz | 16.7 / 20.7 / 21.6 ms, 2 dropped, 83 Hz |
| ingest-large-100hz (1 series, 100,000-point window, +10 points at 100 Hz) | 16.7 / 17.5 / 17.6 ms, 0 dropped, 75 Hz | 12.1 / 36.0 / 37.0 ms, 24.5 dropped, 82 Hz | 16.7 / 20.9 / 21.9 ms, 0 dropped, 83 Hz | 33.1 / 35.3 / 37.2 ms, 152 dropped, 30 Hz | 92.8 / 100 / 102 ms, 250.5 dropped, 21 Hz | 16.7 / 20.5 / 21.7 ms, 0 dropped, 83 Hz |
| ingest-dashboard-10hz (10 charts x 15 series x 3,000 points, +1 point per series at 10 Hz) | 16.7 / 37.6 / 39.9 ms, 50 dropped, 9 Hz | 16.7 / 66.8 / 69.9 ms, 132 dropped, 9 Hz | 16.7 / 44.0 / 48.8 ms, 69.5 dropped, 9 Hz | 228 / 237 / 238 ms, 285.5 dropped, 4 Hz | 294 / 417 / 494 ms, 288.5 dropped, 3 Hz | 16.7 / 44.0 / 48.4 ms, 68.5 dropped, 9 Hz |
| ingest-chart-60hz-60s (15 series, 3,000-point window, +1 point at 60 Hz for 60 s) | 16.7 / 17.3 / 17.6 ms, 0 dropped, 50 Hz | 16.7 / 20.2 / 21.0 ms, 2 dropped, 50 Hz | 16.7 / 20.3 / 21.2 ms, 1 dropped, 50 Hz | 26.6 / 31.2 / 32.4 ms, 2066 dropped, 37 Hz | 27.1 / 31.4 / 32.8 ms, 2170 dropped, 36 Hz | 16.7 / 20.2 / 20.9 ms, 0 dropped, 50 Hz |

| Scenario (ms, median ± MAD) | herceg | echarts | chartjs | plotly | tanstack | uplot |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| hover-line-medium (pointer moves over 10 x 5,000 points) | 4.47 ± 0.23 | 14.6 ± 2.42 | 7.02 ± 0.38 | 14.5 ± 0.49 | incorrect | 3.64 ± 0.18 |
| hover-line-large (pointer moves over 1,000,000 points) | 2.91 ± 0.27 | 8.33 ± 0.47 | 3.30 ± 0.27 | 456 ± 189; WebGL done 456 ± 190 | 86.4 ± 3.55 | 2.07 ± 0.13 |
| hover-scatter-medium (pointer moves over 10,000 points) | 2.59 ± 0.16 | 24.7 ± 1.26 | 9.10 ± 0.22 | 8.63 ± 0.68 | 15.5 ± 0.44 | n/a |

| Scenario (ms, median ± MAD) | herceg | echarts | chartjs | plotly | tanstack | uplot |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| zoom-line-large (x ranges of 50%, 10%, and 1% of 1,000,000 points, panning) | 16.4 ± 0.56 | 16.6 ± 0.12 | 16.7 ± 0.10 | 16.6 ± 0.17; WebGL done 16.3 ± 1.58 | 54.7 ± 47.4 | 16.7 ± 0.24 |
| zoom-line-massive (x ranges of 50%, 10%, and 1% of 10,000,000 points, panning) | 16.1 ± 0.36 | 16.6 ± 0.20 | 16.6 ± 3.42 | 15.0 ± 1.48; WebGL done 20.2 ± 6.84 | 634 ± 569 | 12.2 ± 5.36 |
| zoom-scatter-massive (x ranges of 50%, 10%, and 1% of 1,000,000 points, panning) | 16.7 ± 0.50; WebGL done 15.9 ± 3.06 | 63.3 ± 45.0 | 135 ± 15.0 | 16.6 ± 0.10; WebGL done 14.6 ± 3.68 | 177 ± 74.2 | n/a |
| zoom-contour-lines (contour lines of a noisy field on a 2,000 x 2,000 grid at 12 levels, 8 zoom steps in and out) | 21.9 ± 10.3 | n/a | n/a | n/a | n/a | n/a |
| zoom-contour-lines-uneven (contour lines of a noisy field on unevenly spaced positions at 12 levels, 8 zoom steps in and out) | 21.4 ± 10.1 | n/a | n/a | n/a | n/a | n/a |
| zoom-contour-bands (contour bands of a noisy field on a 2,000 x 2,000 grid at 12 levels, 8 zoom steps in and out) | 86.0 ± 64.1 | n/a | n/a | n/a | n/a | n/a |
| zoom-contour-bands-uneven (contour bands of a noisy field on unevenly spaced positions at 12 levels, 8 zoom steps in and out) | 94.1 ± 69.9 | n/a | n/a | n/a | n/a | n/a |

| Scenario (ms, median ± MAD) | herceg | echarts | chartjs | plotly | tanstack | uplot |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| resize-line-medium (resize 800x400 <-> 600x300) | 16.5 ± 0.49 | 16.7 ± 0.56 | 24.9 ± 12.8 | 17.7 ± 1.58 | 33.4 ± 3.16 | 16.6 ± 0.06 |

| Mount all charts (ms, median ± MAD) | herceg | echarts | chartjs | plotly | tanstack | uplot |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| dashboard (10 charts x 15 series x 3,000 points) | 29.5 ± 1.30 | 59.5 ± 3.44 | 37.3 ± 2.68 | 240 ± 7.42 | 303 ± 4.70 | 27.7 ± 0.40 |

| Refresh all charts (ms, median ± MAD) | herceg | echarts | chartjs | plotly | tanstack | uplot |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| dashboard (10 charts x 15 series x 3,000 points) | 25.1 ± 1.60 | 62.9 ± 5.80 | 37.2 ± 1.04 | 239 ± 16.0 | 322 ± 20.0 | 20.5 ± 0.48 |
<!-- /results:webkit -->

</details>

<details>
<summary>Firefox</summary>

The same suite in Firefox, through Playwright's Firefox build
(`npm run bench -- --browser firefox`, headed; not the released Firefox
itself). Latency scenarios run with `layout.frame_rate` 0, so frames are not
held to the display, and paced ingestion runs in a second Firefox at the
default frame rate. Firefox has neither `performance.memory` nor Chrome's heap
and process measurements, so memory scenarios are omitted (the JSON's
`method.memory` and `method.processMemory` say why), and it reports no long
animation frames, so ingestion results omit `longFrames`. Compare libraries
within these tables rather than with Chrome's.

<!-- results:firefox -->
- Date: 2026-12-12, commit 3616e131
- Machine: Apple M6, 12 cores, 32 GB, Darwin 27.0.0
- Browser: Firefox 155.0 through Playwright 1.63.0 (firefox revision 1543), GPU Apple M1, or similar, headed, idle frames every 0.00 ms
- Viewport 1280x1400, device pixel ratio 2
- Libraries: herceg 0.1.0 (3616e131), echarts 6.1.0, chartjs 4.5.1, plotly 4.1.2, tanstack 1.0.0, uplot 1.6.32
- Renderers (normal / large config): herceg: auto (svg below 4,000 drawn points, canvas above; 3D charts on WebGL from 20,000 points or 10,000 surface cells) / auto; echarts: canvas / canvas (sampling: minmax, large: true); chartjs: canvas / canvas (parsing: false, min-max decimation); plotly: svg / webgl (scattergl); tanstack: svg / canvas (mountCanvasChart); uplot: canvas / canvas

| Scenario (ms, median ± MAD) | herceg | echarts | chartjs | plotly | tanstack | uplot |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| line-small-init (4 series x 200 points) | 2.61 ± 0.29 | 3.65 ± 1.00 | 3.23 ± 0.39 | 7.13 ± 0.52 | 2.45 ± 0.37 | 1.39 ± 0.13 |
| line-medium-init (10 series x 5,000 points) | 5.43 ± 0.32 | 16.9 ± 1.10 | 11.4 ± 1.15 | 33.8 ± 4.54 | 50.0 ± 2.62 | 4.03 ± 0.37 |
| line-large-init (1 series x 1,000,000 points) | 10.7 ± 0.50 | 121 ± 8.54 | 18.6 ± 2.38 | 374 ± 2.28 | 1107 ± 33.6 | 7.84 ± 0.52 |
| area-medium-init (3 filled series x 5,000 points) | 3.04 ± 0.30 | 10.8 ± 1.27 | 6.38 ± 0.62 | 21.1 ± 1.12 | 17.8 ± 1.69 | 1.90 ± 0.18 |
| bar-small-init (12 categories x 3 series) | 2.22 ± 0.53 | 3.27 ± 0.63 | 2.06 ± 0.21 | 6.06 ± 0.51 | 1.62 ± 0.14 | n/a |
| bar-medium-init (100 categories x 4 series) | 3.70 ± 0.36 | 3.60 ± 0.57 | 3.40 ± 0.26 | 14.7 ± 0.47 | 5.77 ± 0.45 | n/a |
| scatter-medium-init (10,000 points) | 3.13 ± 0.43 | 82.4 ± 1.78 (first frame 8.03) | 15.7 ± 0.18 | 121 ± 0.45 | 41.7 ± 0.93 | n/a |
| scatter-large-init (200,000 points) | 10.6 ± 0.58 | 127 ± 6.06 (first frame 32.9) | 185 ± 1.40 | 69.7 ± 7.38 | 306 ± 21.6 | n/a |
| heatmap-medium-init (100 x 100 cells) | 3.37 ± 0.61 | 37.0 ± 3.16 (first frame 8.40) | n/a | 7.37 ± 0.59 | 55.1 ± 0.89 | n/a |
| heatmap-large-init (500 x 500 cells) | 18.5 ± 0.50 | 14790 ± 385 (first frame 48.5) | n/a | 38.3 ± 1.54 | incorrect | n/a |
| candlestick-small-init (200 candles, each drawn by every library) | 1.93 ± 0.24 | 5.11 ± 0.58 | n/a | 9.74 ± 0.38 | n/a | n/a |
| candlestick-large-init (100,000 candles; each library's large-data strategy) | 13.0 ± 0.28 | 72.7 ± 16.8 (first frame 55.7) | n/a | 1141 ± 9.30 | n/a | n/a |
| bubble-medium-init (10,000 points sized and colored by two fields) | 40.9 ± 5.74 | 94.2 ± 1.62 (first frame 8.16) | 53.0 ± 0.43 | 149 ± 1.88 | n/a | n/a |
| histogram-medium-init (10,000 values in bins 5 wide from 25, x from 25 to 175) | 1.72 ± 0.12 | n/a | n/a | 8.46 ± 0.43 | n/a | n/a |
| histogram-large-init (1,000,000 values in bins 5 wide from 25, x from 25 to 175) | 11.0 ± 0.60 | n/a | n/a | 79.0 ± 6.90 | n/a | n/a |
| line-massive-init (1 series x 10,000,000 points) | 39.3 ± 1.34 | 1364 ± 4.94 | 187 ± 85.5 | 3480 ± 6.02 | error | 40.9 ± 0.36 |
| scatter-massive-init (1,000,000 points) | 26.3 ± 1.16 | 703 ± 3.22 (first frame 132) | 1008 ± 32.6 | 205 ± 3.38 | 1586 ± 46.1 | n/a |

| Scenario (ms, median ± MAD) | herceg | echarts | chartjs | plotly | tanstack | uplot |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| line-medium-update (replace 10 x 5,000 points) | 4.05 ± 0.55 | 15.3 ± 3.02 | 4.03 ± 0.18 | 29.1 ± 1.45 | 50.8 ± 2.39 | 3.44 ± 0.13 |
| line-large-update (replace 1,000,000 points) | 7.92 ± 0.26 | 149 ± 0.26 | 20.0 ± 6.34 | 342 ± 1.26 | 1057 ± 9.60 | 6.84 ± 0.14 |
| bar-medium-update (replace 100 x 4 bars) | 1.71 ± 0.35 | 4.34 ± 0.53 | 2.47 ± 0.21 | 12.7 ± 0.52 | 6.37 ± 0.42 | n/a |
| scatter-medium-update (replace 10,000 points) | 2.41 ± 0.21 | 77.6 ± 2.18 (first frame 8.65) | 15.4 ± 0.24 | 117 ± 0.35 | 56.0 ± 1.81 | n/a |
| heatmap-medium-update (replace 100 x 100 cells) | 1.19 ± 0.14 | 34.7 ± 2.42 (first frame 6.97) | n/a | 6.72 ± 0.68 | 69.7 ± 1.05 | n/a |

| Scenario (ms, median ± MAD) | herceg | echarts | chartjs | plotly | tanstack | uplot |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| stream-dashboard-chart (15 series, 3,000-point window, +1 point per tick) | 4.44 ± 0.56 | 8.05 ± 0.25 | 4.37 ± 0.37 | 29.3 ± 1.28 | 42.6 ± 1.74 | 4.14 ± 0.34 |
| stream-large (1 series, 100,000-point window, +100 points per tick) | 2.36 ± 0.42 | 13.8 ± 0.52 | 2.22 ± 0.25 | 36.5 ± 0.83; WebGL done 42.6 ± 1.10 | 77.4 ± 2.33 | 1.26 ± 0.09 |
| stream-massive (1 series, 1,000,000-point window, +10,000 points per tick) | 2.34 ± 0.44 | 139 ± 2.79 | 4.86 ± 0.24 | 341 ± 1.76; WebGL done 356 ± 3.40 | 1004 ± 28.7 | 5.40 ± 0.04 |

| Scenario (frame interval p50 / p95 / p99, dropped frames, achieved ingest rate) | herceg | echarts | chartjs | plotly | tanstack | uplot |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| ingest-chart-10hz (15 series, 3,000-point window, +1 point at 10 Hz) | 16.7 / 17.2 / 17.6 ms, 1 dropped, 9 Hz | 16.7 / 33.3 / 47.3 ms, 45 dropped, 9 Hz | 16.7 / 17.4 / 33.3 ms, 9 dropped, 9 Hz | 16.7 / 33.3 / 33.3 ms, 40 dropped, 9 Hz | 16.7 / 50.0 / 50.0 ms, 63 dropped, 9 Hz | 16.7 / 17.3 / 17.6 ms, 1 dropped, 9 Hz |
| ingest-chart-60hz (15 series, 3,000-point window, +1 point at 60 Hz) | 16.7 / 17.0 / 17.6 ms, 0 dropped, 51 Hz | 16.7 / 17.1 / 17.5 ms, 1 dropped, 56 Hz | 16.7 / 17.0 / 17.5 ms, 0 dropped, 54 Hz | 83.3 / 84.0 / 100 ms, 235.5 dropped, 36 Hz | 83.3 / 83.3 / 84.1 ms, 236 dropped, 25 Hz | 16.7 / 17.1 / 17.6 ms, 0 dropped, 53 Hz |
| ingest-chart-100hz (15 series, 3,000-point window, +1 point at 100 Hz) | 16.7 / 16.7 / 17.3 ms, 0 dropped, 82 Hz | 16.7 / 17.1 / 17.6 ms, 0.5 dropped, 93 Hz | 16.7 / 17.3 / 17.5 ms, 0 dropped, 89 Hz | 83.3 / 83.3 / 100 ms, 237 dropped, 36 Hz | 83.3 / 83.3 / 83.4 ms, 235.5 dropped, 25 Hz | 16.7 / 17.3 / 17.6 ms, 0 dropped, 85 Hz |
| ingest-large-100hz (1 series, 100,000-point window, +10 points at 100 Hz) | 16.7 / 17.2 / 17.6 ms, 0 dropped, 81 Hz | 66.7 / 83.4 / 83.9 ms, 226.5 dropped, 72 Hz | 16.7 / 17.3 / 17.5 ms, 0 dropped, 88 Hz | 66.7 / 83.3 / 83.4 ms, 231 dropped, 27 Hz | 83.3 / 100.0 / 100 ms, 239.5 dropped, 12 Hz | 16.7 / 17.4 / 17.6 ms, 0 dropped, 86 Hz |
| ingest-dashboard-10hz (10 charts x 15 series x 3,000 points, +1 point per series at 10 Hz) | 16.7 / 16.7 / 17.5 ms, 1.5 dropped, 9 Hz | 16.7 / 83.3 / 108 ms, 176.5 dropped, 9 Hz | 16.7 / 33.3 / 50.0 ms, 57.5 dropped, 9 Hz | 250 / 267 / 275 ms, 280.5 dropped, 4 Hz | 433 / 471 / 483 ms, 289 dropped, 2 Hz | 16.7 / 33.3 / 33.3 ms, 18 dropped, 9 Hz |
| ingest-chart-60hz-60s (15 series, 3,000-point window, +1 point at 60 Hz for 60 s) | 16.7 / 16.9 / 17.6 ms, 0 dropped, 52 Hz | 16.7 / 17.0 / 17.5 ms, 2 dropped, 56 Hz | 16.7 / 17.0 / 17.6 ms, 0 dropped, 54 Hz | 83.3 / 100 / 100 ms, 2886 dropped, 35 Hz | 83.3 / 83.3 / 100 ms, 2848 dropped, 25 Hz | 16.7 / 17.1 / 17.5 ms, 0 dropped, 53 Hz |

| Scenario (ms, median ± MAD) | herceg | echarts | chartjs | plotly | tanstack | uplot |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| hover-line-medium (pointer moves over 10 x 5,000 points) | 3.56 ± 0.27 | 14.3 ± 0.57 | 4.89 ± 0.23 | 21.1 ± 0.47 | incorrect | 2.27 ± 0.11 |
| hover-line-large (pointer moves over 1,000,000 points) | 2.28 ± 0.44 | 5.54 ± 0.35 | 2.35 ± 0.23 | 552 ± 230; WebGL done 556 ± 230 | 126 ± 1.36 | 1.52 ± 0.08 |
| hover-scatter-medium (pointer moves over 10,000 points) | 2.26 ± 0.14 | 16.8 ± 1.04 | 14.0 ± 0.30 | 28.1 ± 0.61 | 25.6 ± 1.49 | n/a |

| Scenario (ms, median ± MAD) | herceg | echarts | chartjs | plotly | tanstack | uplot |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| zoom-line-large (x ranges of 50%, 10%, and 1% of 1,000,000 points, panning) | 2.42 ± 0.38 | 2.92 ± 0.70 | 2.91 ± 0.71 | 1.49 ± 0.23; WebGL done 4.42 ± 0.91 | 120 ± 38.9 | 2.83 ± 1.60 |
| zoom-line-massive (x ranges of 50%, 10%, and 1% of 10,000,000 points, panning) | 2.16 ± 0.36 | 42.7 ± 28.2 | 5.14 ± 3.48 | 1.72 ± 0.24; WebGL done 13.9 ± 1.54 | error | 4.54 ± 3.78 |
| zoom-scatter-massive (x ranges of 50%, 10%, and 1% of 1,000,000 points, panning) | 10.0 ± 0.74; WebGL done 10.4 ± 0.52 | 102 ± 90.5 | 243 ± 41.7 | 10.4 ± 0.34; WebGL done 13.3 ± 1.36 | 838 ± 266 | n/a |
| zoom-contour-lines (contour lines of a noisy field on a 2,000 x 2,000 grid at 12 levels, 8 zoom steps in and out) | 84.9 ± 73.3 | n/a | n/a | n/a | n/a | n/a |
| zoom-contour-lines-uneven (contour lines of a noisy field on unevenly spaced positions at 12 levels, 8 zoom steps in and out) | 89.4 ± 79.0 | n/a | n/a | n/a | n/a | n/a |
| zoom-contour-bands (contour bands of a noisy field on a 2,000 x 2,000 grid at 12 levels, 8 zoom steps in and out) | 59.4 ± 42.4 | n/a | n/a | n/a | n/a | n/a |
| zoom-contour-bands-uneven (contour bands of a noisy field on unevenly spaced positions at 12 levels, 8 zoom steps in and out) | 59.9 ± 42.3 | n/a | n/a | n/a | n/a | n/a |

| Scenario (ms, median ± MAD) | herceg | echarts | chartjs | plotly | tanstack | uplot |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| resize-line-medium (resize 800x400 <-> 600x300) | 3.79 ± 0.81 | 5.47 ± 0.42 | 6.28 ± 0.22 | 16.9 ± 1.36 | 48.5 ± 1.64 | 3.12 ± 0.55 |

| Mount all charts (ms, median ± MAD) | herceg | echarts | chartjs | plotly | tanstack | uplot |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| dashboard (10 charts x 15 series x 3,000 points) | 37.9 ± 0.86 | 79.8 ± 5.30 | 55.1 ± 6.48 | 269 ± 12.4 | 459 ± 27.3 | 31.6 ± 1.38 |

| Refresh all charts (ms, median ± MAD) | herceg | echarts | chartjs | plotly | tanstack | uplot |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| dashboard (10 charts x 15 series x 3,000 points) | 19.9 ± 2.42 | 85.9 ± 2.32 | 36.1 ± 2.72 | 254 ± 2.04 | 471 ± 35.6 | 23.1 ± 0.72 |
<!-- /results:firefox -->

In Firefox, Herceg mounts most charts fastest: 1M-point scatters in ~26 ms
(Plotly ~205 ms), 500 x 500 heatmaps in ~18.5 ms (Plotly ~38 ms), and
100,000 candles in ~13 ms (ECharts ~73 ms); 10M-point lines take ~39 ms
(uPlot ~41 ms). uPlot mounts line charts faster (1M points in ~7.8 ms
against ~10.7 ms), and Herceg's bubbles take ~41 ms, against ~3 ms in
Chrome (Chart.js ~53 ms). Small charts cost Herceg more there than in
Chrome: 4 x 200 points take ~2.6 ms (uPlot ~1.4 ms, TanStack Charts
~2.5 ms) and 12 x 3 bars ~2.2 ms (TanStack Charts ~1.6 ms, Chart.js
~2.1 ms). On the 15-series, 3,000-point chart a streamed tick takes
~4.4 ms (uPlot ~4.1 ms, Chart.js ~4.4 ms, ECharts ~8 ms) and replacing
10 x 5,000 points ~4.1 ms (uPlot ~3.4 ms). Paced ingestion into it drops
no frames at 60 and 100 Hz, with ~51 and ~82 appends a second getting
through (uPlot ~53 and ~85, Chart.js ~54 and ~89, ECharts ~56 and ~93),
and the ten-chart dashboard at 10 Hz drops 1 to 2 frames in five seconds
at ~9.4 updates a second (uPlot ~18, Chart.js ~58, ECharts ~177).
Refreshing all ten charts' data at once is fastest in Herceg and uPlot
(~20 and ~23 ms, at the edge of the spreads; Chart.js ~36 ms), and
one-series windows stream well (~2.4 ms a tick at 100,000 points, uPlot
~1.3 ms; ~2.3 ms at a million, the fastest). Hover over a 1M-point line
takes ~2.3 ms (uPlot ~1.5 ms, Chart.js ~2.4 ms), and over 10 x 5,000
points ~3.6 ms (uPlot ~2.3 ms). Scatter hover (~2.3 ms) is fastest, and
zooming 1M scatter points takes ~10 ms (Plotly ~10 ms, ~13 ms until its
WebGL drawing finishes). Over 60 seconds, ingestion at 60 Hz drops no
frames for Herceg, uPlot, and Chart.js and 2 for ECharts; with the pointer
moving every 8 ms each move is shown ~2.8 ms later (uPlot ~1.9 ms,
Chart.js ~4.4 ms, ECharts ~9.0 ms; Plotly ~14 ms, showing the latest
move in 32% of frames).
uPlot leads on line hover and drops at most a frame in every paced
scenario but the dashboard (~18 dropped), with ~53 and ~85 appends a
second getting through into the 15-series chart at 60 and 100 Hz. Chart.js
streams that chart in ~4.4 ms and drops no frames at 60 and 100 Hz (~54 and ~89
appends a second), but takes ~0.19 s for 200,000 scatter points and ~1 s
for a million. ECharts streams that chart in ~8 ms and shows progressive
first frames early, but completes a 500 x 500 heatmap after ~15 s and
drops ~227 frames ingesting 10 points at 100 Hz into a 100,000-point
window. Plotly's line zoom frames come in ~1.5–1.7 ms (Herceg
~2.2–2.4 ms, uPlot ~2.8–4.5 ms), but its WebGL drawing finishes ~4.4 and
~14 ms after each step at 1M and 10M points; it takes over half a second
per hover over 1M points and gets ~36 updates a second through at 60 and
100 Hz. TanStack Charts is the slowest in most scenarios and fails on
10M-point lines; its 500 x 500 heatmap and its readout over 10 x 5,000
points are recorded incorrect, as in Chrome.

</details>

## Findings

- uPlot sets the bar for time-series speed and memory: it renders typed arrays
  in place, so retained memory for 1M points is a fraction of a megabyte, and
  it keeps up with every paced ingestion scenario. Herceg nearly matches its
  memory for large series (~0.32 MB vs ~0.18 MB of retained heap at 1M
  points; renderer growth ~7.2 MB vs ~6.0 MB on a first mount) and matches
  its pacing under streaming, mounts large line charts a little faster (1M
  points: ~4.2 ms vs ~5.6 ms; 10M: ~27 ms vs ~42 ms), replaces them faster
  (~3.3 ms vs ~4.8 ms), streams a million-point window faster (~1.3 ms vs
  ~5.3 ms a tick), and has the lower median zooming into 10M points
  (~1.5 ms vs ~4.7 ms, within uPlot's spread of ± 3.8 ms). uPlot is faster
  on small and medium line charts (~0.4 ms vs ~0.9 ms for 4 x 200 points,
  ~2.1 ms vs ~2.4 ms for 10 x 5,000), on mounting and refreshing the
  ten-chart dashboard (~15 ms vs ~19 ms and ~8.8 ms vs ~11 ms), and on
  streaming the 15-series chart (~0.8 ms vs ~1.1 ms a tick), has lower
  hover medians (~2.2 ms vs ~2.7 ms over 10 x 5,000 points, ~1.5 ms vs
  ~1.8 ms over 1M), and retains less heap for the dashboard (~3.3 MB vs
  ~6.2 MB for ten charts). Counted in full it is behind there: its paths are
  browser `Path2D` objects outside the heap, and on a first mount its
  renderer grows ~31 MB against Herceg's ~21 MB, with ~89 MB of GPU memory
  against ~49 MB.
- Scatter from typed columns: at 10,000 points the libraries that render in
  one pass (Herceg ~2.1 ms on Canvas, Chart.js ~4.0 ms) are far ahead of
  ECharts and Plotly (~55–72 ms). Large point series are where GPU rendering
  pays: Herceg's WebGL path mounts 200,000 points in ~3.9 ms and 1M in
  ~14 ms (uploading the data each time; the GPU finishes a few milliseconds
  after the measured frame), against ~165 ms for Plotly's WebGL `scattergl`,
  ~260 ms for ECharts, and ~390 ms for Chart.js at 1M; TanStack Charts'
  Canvas host draws nothing, axes included, from 200,000 points on, so its
  mounts there are recorded incorrect. Zooming 1M points takes ~3.4 ms to
  the frame in Herceg and ~7.5 ms in Plotly, whose data both stay on the
  GPU (~6.2 and ~9.5 ms until their WebGL drawing finishes), against
  ~25 ms for ECharts and ~178–180 ms for Chart.js and TanStack Charts
  (whose zoom steps are timed though its canvas shows no points).
- Heatmaps drawn as one image scale with cell count at a few bytes per cell:
  500 x 500 cells take ~11 ms in Herceg and ~29 ms in Plotly, against
  ~9 s for ECharts to complete its progressive render. TanStack Charts
  draws a scene node per cell (~37 ms for 100 x 100 in SVG); its Canvas
  host draws nothing at 500 x 500, axes included, so it is recorded
  incorrect there.
- Of the comparison libraries, only Plotly draws contours and 2D histograms
  (ECharts, TanStack Charts, and Chart.js have neither). Plotly's contours
  are further along in presentation: labels along lines, smoothing, and
  contours of 2D histograms. Herceg's trace saddles by the bilinear field
  rather than a fixed rule, fill disjoint bands with holes, read matrices
  without a coordinate per grid point, and keep what they traced, so a
  recolor or zoom only projects it; the two have not been timed against
  each other, and Herceg's exports hold every traced point.
- Linked selections reach summaries only in Herceg among these libraries: a
  brush over one chart draws its rows' part of every histogram bar, box
  plot, violin, heatmap cell, pie slice, and Sankey link bound to the same
  store, in exports too. ECharts styles items in and out of a brush and
  links series whose indices correspond, and Plotly styles selected points,
  bars, and histogram bins of the trace selected, leaving linking and
  summaries of a selection to the application. Not timed against them: a
  million-row brush followed by a histogram and a box plot takes ~10 ms a
  step in Node.
- Massive data separates the libraries that keep data in typed arrays.
  Mounting a 10M-point line takes ~27 ms in Herceg and ~42 ms in uPlot,
  ~236 ms in Chart.js (its samples run from ~219 to ~327 ms), ~2.0 s in
  ECharts, and ~2.6 s in Plotly; TanStack Charts
  runs out of memory (its tab crashes). Zooming into 10M points takes
  ~1.5 ms to the frame in Herceg, whose min/max index answers each pixel
  column without rescanning, and ~0.9 ms in Plotly, whose WebGL traces keep
  data on the GPU and do not rescale y, but Plotly's GPU finishes drawing
  each step ~13 ms after it starts (Herceg's 2D canvas rasterization is not
  in its timing either); ~4.7–4.9 ms in uPlot and Chart.js, and ~49 ms in
  ECharts.
- Bars at these sizes (up to 400 bars) take 0.5–6.3 ms in every library;
  differences are not noticeable to users.
- In WebKit, where every timing includes waiting for the display's next
  frame, the picture holds: Herceg shows every scenario but contour zooms
  in about one frame (16–18 ms, 10M-point line mounts included; the
  ten-chart dashboard in ~30 ms to mount and ~25 ms to refresh, uPlot ~28
  and ~21 ms), including 1M-point scatters, where ECharts, Plotly, and
  TanStack Charts take hundreds of milliseconds to seconds. Hover is within
  a few milliseconds for Herceg, uPlot, and Chart.js. Ingesting into ten
  charts at 10 Hz drops frames in every library (~50 for Herceg, ~69 for
  uPlot and Chart.js, ~132 for ECharts, over 280 for Plotly and TanStack
  Charts). Into one chart at 100 Hz, Herceg drops no frames, but its timer
  gets only ~73 appends a second through, against ~83 for uPlot,
  Chart.js, and ECharts.
- In Firefox, Herceg mounts most charts fastest and refreshes the ten-chart
  dashboard about as fast as uPlot (~20 ms against ~23 ms, at the edge of
  the spreads). Its 15-series chart takes ~4.4 ms per streamed tick (uPlot
  ~4.1 ms, Chart.js ~4.4 ms), and paced ingestion into it drops at most
  two frames in five seconds (none at 60 and 100 Hz) and none in 60 s at
  60 Hz. Its widest gaps there are line charts (4 x 200 points in ~2.6 ms,
  uPlot ~1.4 ms; 1M points in ~10.7 ms, uPlot ~7.8 ms), streaming a
  100,000-point window (~2.4 ms; uPlot ~1.3 ms), and line hover (~2.3 ms
  over 1M points and ~3.6 ms over 10 x 5,000; uPlot ~1.5 and ~2.3 ms); see
  [Firefox](#other-browsers).
- Going through `@herceg/react` costs little because React only describes
  the chart: mounting medians differ by up to ~0.5 ms through 1M points
  and ~2.5 ms at 10M, within the spreads, and streaming, data replacement, and hover never render
  React. The measurable cost is memory for React roots: 100 small charts,
  each its own root, retain ~13.8 MB of heap instead of ~9.8 MB, and the
  renderer grows ~40 MB instead of ~35 MB on a first mount.
- Small charts rendered as SVG avoid canvas backing stores entirely: Herceg's
  100 small charts use ~10 MB of heap and no canvas memory, while the Canvas
  libraries need ~72 MB of canvas pixels for the same charts. On the GPU,
  Chrome attributes ~87 MB of compositor tiles to Herceg's page (as to
  TanStack Charts'; ~94 MB to Plotly's), against ~72 MB of canvas resources for
  ECharts and Chart.js and ~144 MB of canvas and tiles for uPlot.
- The median of repeated mounts can hide a first mount's cost: Plotly's
  million-cell surface keeps ~1.4 MB of heap on later mounts in a page but
  343 MB on the first, with ~393 MB of renderer growth and ~358 MB of GPU
  memory (Herceg's: ~9.7 MB, ~33 MB, and ~73 MB).
- Libraries that need one object per point (TanStack Charts rows, Chart.js
  `{x, y}`, ECharts pairs) retain 3–40x the source data size at 1M points.
- For many small charts, pixels dominate: 100 300x150 charts at DPR 2 need
  ~72 MB of canvas pixels, more than the JavaScript heap of any library. The
  SVG libraries have no backing stores, but Chrome rasterizes their charts
  into ~87–94 MB of compositor tiles, and they create thousands of DOM nodes.
- Rebuilding on every update limits streaming: TanStack Charts (new
  definition per update) and Plotly (`extendTraces`) cannot sustain 60 Hz
  ingestion on a 15-series chart, and fall to a few frames per second on a
  ten-chart dashboard at 10 Hz.
- Progressive rendering keeps ECharts responsive for large scatter and heatmap
  series, but the complete picture can take seconds.
- Plotly's WebGL hover over 1M points takes hundreds of milliseconds per move;
  its SVG scatter is slower to mount at 10k points than its WebGL scatter is at
  200k.
- Grids over shared typed columns (Herceg, and Glide reading them through a
  callback) mount any size in ~2–9 ms on a busy machine (more on an idle
  one; see [Grids](#grids)) and keep ~1.5–2.8 MB, where TanStack Table and
  AG Grid first build ~620 MB of row objects for 1M rows and crash at
  1M x 100; at 10k rows Herceg's mount (~7.5 ms, most of it the wait after
  its call for the first frame) is ahead of TanStack Table's (~8.5 ms)
  and AG Grid's (~14 ms). Herceg's row views sort 100k rows in
  ~18 ms against ~80–89 ms for their comparators over row objects, and
  keep sorted grids current under 10 Hz appends at 1M rows, as fast as
  plain typed-array code (Glide's external adapter) there; that code
  filters 100k rows by a range faster than Herceg's views (~1.2–1.5
  against ~1.8–4.4 ms; ~6.2 against ~7.4 ms at 1M), and shows an unsorted
  rolling window a frame sooner, and Glide's canvas is fastest per scroll
  step but shows content a frame behind the scroll position.
  See [Grids](#grids).
