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
| Initial render | Measured after warmup. A [fresh page](#page-startup) also pays for download, script evaluation and first use. 0.76 ms for 4 × 200 line points (uPlot 0.68), 1.9 ms for 10 × 5,000 (uPlot 2.5), 3.5 ms for 1M (uPlot 5.7), 18 ms for 10M (uPlot 40). Scatter takes 2.3 ms at 10k points and 12 ms at 1M with WebGL. Heatmaps take 1.4 ms at 100 × 100 and 11 ms at 500 × 500. | Measured. Canvas; fast for small charts, ~156 ms for a 1M-point line with `minmax` sampling. Scatter and heatmap series render progressively: a 500x500 heatmap shows its first frame after ~61 ms and completes after ~8.2 s. | Measured. Fast small SVG charts; cost grows with rows because every row becomes a scene node (~0.83 s for 1M points on Canvas); its Canvas host draws nothing, axes included, for 200,000 or more scatter points and 500 × 500 heatmap cells, and reports no error, so the suite's screenshot check records those incorrect. | Measured. Fast for small and medium charts; min-max decimation makes 1M points cheap once the `{x, y}` objects exist. | Measured. Slowest small charts; SVG scatter is expensive at 10k points, WebGL traces handle large data. |
| Incremental update | Measured. Tables append, drop, replace ranges, and reset in place; the chart redraws once on the next frame. Replacing 10 × 5,000 line points takes 1.1 ms (uPlot 0.9), 1M points 2.9 ms (uPlot 4.9), 10k scatter points 1.5 ms, 100 × 100 heatmap cells 0.7 ms. | Measured. `setOption` re-processes the series; no rolling-window append. | Measured. Updates rebuild the definition and scene. | Measured. Mutate arrays and `update('none')`; cheap. | Measured. `extendTraces` with `maxPoints` gives a documented rolling window, but each tick costs ~18–28 ms here (~269 ms in a million-point window). |
| Streaming | Measured. 0.88 ms a tick for 15 series × 3,000 points (uPlot 0.78) and 1.0 ms per 10,000-point tick into a million-point window (uPlot 5.2), as min/max indexes follow the rows. No dropped frames in any paced scenario in Chrome. Rolling windows through `maxRows`; ordered tables merge late rows into place (about 4 ms a tick in Node for ten series at 10 Hz in a 180,000-row window, one row in 150 late, lines and a stack redrawn with their gaps). | Measured. ~8.3 ms per tick for 15 series × 3,000 points. Reaches ~99 Hz of 100 on that chart, ~69 Hz in a 100,000-point window. Drops ~126 frames in five seconds on a 10-chart dashboard at 10 Hz. | Measured. ~32 ms per tick; at 60–100 Hz ingestion only ~30 updates per second get through. | Measured. ~3.1 ms per tick. Reaches the target rates but drops two frames in five seconds on the 10-chart dashboard. | Measured. ~18 ms per tick, ~55 updates per second at 100 Hz, ~6 Hz for the 10-chart dashboard. |
| Memory | Measured (Chrome). Retained heap 0.31 MB for 1M points (uPlot 0.18) and 6.1 MB for the ten-chart dashboard (uPlot 3.4, whose paths live outside the heap). Counted in full, the renderer grows 7.8, 23, and 35 MB for 1M points, the dashboard, and 100 small charts (uPlot 5.8, 30, 38). | Measured (Chrome). ~243 MB retained heap for 1M points (internal storage plus per-point structures); the renderer grows ~256 MB on a first mount. Dashboard ~115 MB heap, renderer ~135 MB. | Measured (Chrome). ~605 MB retained heap for 1M points (row objects, Dates, scene nodes); the renderer grows ~664 MB on a first mount. Dashboard ~276 MB heap, renderer ~315 MB. | Measured (Chrome). ~49 MB retained heap for 1M points (one `{x, y}` object per point); the renderer grows ~61 MB on a first mount. Dashboard ~57 MB heap, renderer ~82 MB; 100 small charts ~72 MB of GPU canvas memory. | Measured (Chrome). ~111 MB retained heap for 1M points with WebGL; a first mount grows the renderer ~131 MB, with ~137 MB of GPU memory. A 1001 × 1001 surface keeps ~1.4 MB on repeated mounts but 343 MB of heap on the first. |
| Bundle size (line chart, gzip) | Measured. 88.8 KiB for a line chart with tooltip, events, selections, and brushing, plus 37.7 KiB loaded after the first frame: a 29.8 KiB interaction controller and the check of nested options. Each mark brings its own drawing code; WebGL, animation, crosshair labels, PDF, grids, and specs load or bundle only when used. | Measured. ~167 KiB tree-shaken, ~371 KiB full. | Measured. ~44 KiB including `d3-scale` for time. | Measured. ~64 KiB with time scale and date adapter. | Measured. ~391 KiB basic bundle, ~1.4 MiB full. |
| Line | Line, step, and monotone curves; several y fields or a series field; gaps by missing values, distance, or calendar; log and time axes; lines along y; level of detail for large series; labels following series. Areas stacked, banded, or as streamgraphs. | Documented. Time axes, sampling, area fill, step lines. | Documented. `lineY`/`lineX`, gaps, curves. | Documented. Line, stepped, filled; decimation plugin. | Documented. `scatter`/`scattergl` lines, rich hover. |
| Stacked areas and bars | Fields or a series field stacked by row, positive up and negative down; `fill`, `center`, and `wiggle` offsets with inside-out order; a series missing a row counts as zero or is interpolated; `support: "intersection"` stops the stack where any series has no data, and a series' `continuity` breaks break the stack. `where` on a stack picks its series from a table of more (a condition on the series field) or leaves rows out, which break the whole stack. Streaming restacks only what appended, dropped, and late rows touch. | Documented. `stack` groups series, with `stackStrategy` and `stackOrder`; series match by category, or by data index on time and value axes (so they must share x in order); a missing value is skipped rather than filled. | Documented. `areaY` stacks implicitly at repeated x by series (`z`), with `stack()` layouts for order, offset (diverging, normalize, center, wiggle), and reversal; a missing position and series pair counts as zero for the layout without a point of its own, so each area is drawn through its own rows. | Documented. `stacked: true` on the value scale stacks datasets matched by their index-scale value; filled lines (`fill: "stack"` or `"-1"`) run through each dataset's own points, so a dataset missing an x adds nothing there and its fill joins its neighbors (from its source, 4.5). | Documented. `stackgroup` on scatter traces with `stackgaps` "infer zero" (the default) or "interpolate" (constant beyond a trace's ends), `groupnorm` for fraction or percent stacks, and orientation; bars with `barmode: "stack"` or "relative". |
| Scatter | Measured. Every point drawn; WebGL past 10,000 points: 1M points mount in 12 ms and zoom in 2.4 ms to the frame (Plotly 7.0). Size, color, opacity, and shape by field; jitter and beeswarms on category axes; hover through a spatial index. | Documented. `large` mode for big scatter. | Documented. `dot` mark; one scene node per point. | Documented. Scatter/bubble. | Documented. SVG and WebGL scatter. |
| Heatmap | Measured. One image for large grids: 1.4 ms for 100 × 100, 11 ms for 500 × 500 (Plotly 24); in SVG and PDF, a rectangle per cell up to 4,096 cells. Cells on zoomable number and time axes, in bands, or between bin edges; calendars by week or month, along either axis, with month borders; rows sharing a cell reduced; colorbars. Appends, drops, and edits repaint only the cells they touch, and a canvas is sent only those pixels. | Documented. Heatmap series on a Cartesian grid of two category axes (its development build refuses others), on a matrix, on maps, or on a calendar coordinate system. | Documented. `cell` mark with a D3 color scale. | No built-in heatmap (third-party `chartjs-chart-matrix`). | Documented. Heatmap traces rendered as an image, at cell coordinates (`x` and `y`, or `x0` and `dx`) on zoomable number, date, or category axes, with `xgap` / `ygap`. |
| Candlestick | Measured. Hollow rising and filled falling candles, or OHLC bars: 0.9 ms for 200 candles, 6.0 ms for 100,000, merged per pixel column without losing extremes. Volume is a subplot sharing x. | Measured. Built-in `candlestick` series: ~2.0 ms for 200 candles; its `large` mode draws high-low lines without bodies, ~49 ms for 100,000. | No built-in candlestick. | No built-in candlestick (third-party `chartjs-chart-financial`, not measured). | Measured. Built-in `candlestick` and `ohlc` traces, drawing every candle: ~3.6 ms for 200, ~646 ms for 100,000. |
| Financial charts | Time axes that leave out nights, weekends, and holidays in any time zone; crosshair labels on the axes; a range navigator over the whole x axis with keyboard sliders; price and volume subplots sharing x. No drawing tools. | Documented. Axis breaks (6.0) as explicit start and end spans, listed one by one (its candlestick examples use a category axis of trading days instead); `axisPointer` labels on the axes; OHLC through a custom series; a `dataZoom` slider with a series shadow, no documented keyboard operation. | No candlesticks, axis breaks, axis pointer labels, or range navigator documented. | Documented. The `timeseries` scale spreads data points equidistant, which closes gaps between them (not breaks of time); candlesticks and OHLC bars only through the third-party `chartjs-chart-financial`; no axis labels at the crosshair; no range navigator (`chartjs-plugin-zoom` zooms and pans without an overview). | Documented. `rangebreaks` by weekday or hour pattern, or by values; `candlestick` and `ohlc` traces; spike lines without axis labels; a `rangeslider` drawing the traces again, shown by default under candlesticks; no documented keyboard operation. |
| Waterfall | Not measured. A `waterfall` mark: relative, absolute, and total steps (`measure`); one running total per facet panel, carried before a zoom cuts it; rising, falling, and total colors with a key; connectors; labels of the step, the total, or both; either orientation; tooltips and the keyboard read each step and the total after it. Refused on log axes, across time breaks, and with panel-specific rows order (balances follow chart band order); one row per position. | Documented. No waterfall series; the documented example stacks a transparent placeholder bar series under the visible steps, its totals computed by hand. | No built-in waterfall. | Documented. No waterfall chart; floating bars (`[start, end]` values) draw one from totals computed by hand. | Documented. A `waterfall` trace: `measure` relative, absolute, or total, connectors, increasing, decreasing, and totals colors, either orientation. |
| Histogram | Measured. Round, calendar, or fixed bins, and on a log axis round shares of a decade; overlaid, stacked, filled, or dodged series; counts, percent, probability, or density; cumulative; per-panel counts in facets. 0.8 ms for 10,000 values and 9.0 ms for 1M (Plotly 3.0 and 65). | No built-in histogram (bin with a dataset transform or by hand). | No built-in histogram. | No built-in histogram. | Measured. `histogram` trace with automatic or fixed bins and many normalizations: ~3.0 ms for 10,000 values, ~65 ms for 1,000,000. |
| Contours and 2D histograms | Measured alone: tracing in Node, [zooming](#interaction) in browsers. Contour lines, or disjoint bands with holes, over grids and matrices, on linear and log axes: ten thresholds of a smooth 1,000 × 1,000 grid in ~14 ms, kept so recoloring and zooming only project. 2D histograms count rows in bins. No contour labels or smoothing. | Not built in: no contour series (ECharts-GL's surface draws wireframes, not contour lines), and 2D histograms are heatmaps of counts binned by hand (ecStat's histogram transform is one-dimensional). | Not implemented. | Not implemented (no built-in heatmap; contours need a plugin or a custom chart). | Documented. `contour` (filled, lines, labels, smoothing), `histogram2d` with several aggregates and normalizations, and `histogram2dcontour`; Plotly Express `density_heatmap` and `density_contour`. Not measured here. |
| Pie and donut | Slices summing a value or counting rows, largest first, labels with leader lines beside the pie, legend toggling, keyboard reading, and selected shares; in facets and subplots. No labels inside slices or rose layouts. Not benchmarked. | Documented. `pie` series with `radius` for donuts, `roseType`, label lines, selected offsets, start angle, and many label layouts. | Documented. `pie` in `@tanstack/charts/polar`, with radial arcs and bars. | Documented. `pie` and `doughnut` chart types; labels inside or outside need a plugin. | Documented. `pie` trace with `hole`, `textposition` inside or outside, pulled slices, and subplot domains for several pies. |
| Box plot | Raw values or precomputed boxes, either orientation, grouped by series; Tukey, range, or IQR-multiple whiskers; notches; outliers shown or hidden; letter-value (boxen) plots. Not benchmarked. | Documented. `boxplot` series over precomputed summaries, or the `boxplot` dataset transform; outliers as a separate scatter series. | Documented. `boxX`, `boxY`, and `boxRows` with a summary transform (quartiles, Tukey whiskers, outliers). | No built-in box plot (`@sgratzl/chartjs-chart-boxplot` plugin). | Documented. `box` trace computing statistics from raw values, with notches, means, standard deviations, and points; `violin` traces. |
| Violin | Gaussian kernel densities per group (Silverman's rule, or one bandwidth), side by side or split into halves; inner box, quartiles, or none; facets. Not benchmarked. | No built-in violin series; drawn with a custom series. | Documented. `violinX` and `violinY` draw mirrored profiles from prepared, normalized widths; densities and statistics are computed by the application. | No built-in violin (`@sgratzl/chartjs-chart-boxplot` plugin). | Documented. `violin` trace computing a kernel density from raw values (Silverman's rule by default), with soft, hard, or manual spans, width or count scaling, split sides, an inner box, a mean line, and points. |
| Treemap, sunburst, and tree | Trees from path or parent fields: squarified or slice-and-dice rectangles, rings by depth with a set number of levels, inner radius, and gaps, or nodes and branches growing right, left, down, or up, nodes sized by their totals; colors by any level of the path, opacity by share, value, or depth, and leaf and branch looks; corner and radial labels of parts, a sunburst's by a least angle (`minAngle`) as d3's zoomable sunburst names them; gaps on whole device pixels on canvas; drilling by click, keys, and breadcrumbs (a treemap's ~1.5 ms a frame into 10,000 leaves); row selection by node; facets and subplots. No icicle layout, no radial tree, and no branches that collapse one by one (a tree drills instead). | Documented. `treemap` series (drill-down, breadcrumb, level styles) and `sunburst` series (root navigation, level styles), with visual mapping of values; a `tree` series draws nodes and branches (horizontal, vertical, or radial, branches that collapse). | Documented. `hierarchy/treemap`, `hierarchy/sunburst`, and `hierarchy/tree` marks. | No built-in treemap or sunburst (`chartjs-chart-treemap` plugin). | Documented. `treemap` (with a path bar), `sunburst`, and `icicle` traces from ids and parents, with branch values and click-to-zoom. |
| Gauge | The last value of a field on a 240° dial with colored bands, or bands from its field display's thresholds; appending rows moves it. No needle, ticks, or threshold marker. Not benchmarked. | Documented. `gauge` series: progress bar, pointer, axis line colored by ranges, ticks and labels, several pointers per dial, start and end angles, and a formatted `detail` value. | Documented as a composition, not a mark: `pie` over a partial angle range with `radialArc` and `radialText` (`@tanstack/charts/polar`); needles from further marks. | No built-in gauge; a `doughnut` with `circumference` and `rotation` draws a partial ring (plugins such as `chartjs-gauge` add needles). | Documented. `indicator` trace in `gauge` mode: angular or bullet shape, a value bar, colored `steps`, a `threshold` line, and number and delta displays. |
| Funnel | A centered bar per stage, with its share of the first and previous stages. One color, or with `color` a color and legend entry per stage; no trapezoid layout. Not benchmarked. | Documented. `funnel` series of trapezoids, sorted ascending, descending, or as given, with gaps, label positions, and size and alignment options. | Documented as a composition, not a mark: one `areaX` trapezoid per stage from derived endpoints. | No built-in funnel (`chartjs-chart-funnel` plugin). | Documented. `funnel` trace (bars with connectors; text with percent of the initial, previous, or total) and `funnelarea` trace (stacked trapezoids). |
| Radar | 3 to 100 spokes from long or wide data, a polygon per series on one linear scale, a series' rows on one spoke combined by `reduce`, legend toggling, keyboard reading. A polygon without series reads ordinal colors by `label ?? value ?? "Value"`; `color` sets a constant polygon paint. No per-spoke scales or circular grids. Not benchmarked. | Documented. `radar` component with an `indicator` per spoke, each with its own `max` (and `min`), polygon or circle shapes, split areas, and `radar` series with area styles and symbols. | Documented. Composed in `@tanstack/charts/polar` from `radialGrid` (polygon rings), `angleGrid`, and `radialArea` and `radialLine` with a closed curve; values normalized by the application. | Documented. Built-in `radar` chart type on a `radialLinear` scale, with point labels, backdrop tick labels, filled datasets, and circular or polygon grids. | Documented. `scatterpolar` traces with `fill: "toself"` on polar axes (category angular axis), with line, marker, and per-trace hover options; any polar axis styling. |
| Sankey | Flows from one table, in columns by longest path with d3-sankey's relaxation; links closing cycles left out and counted; tooltips, clicks, keyboard reading, selected shares. No hand-placed nodes. Not benchmarked. | Documented. `sankey` series from `nodes` and `links`: `nodeAlign` (justify, left, right), horizontal or vertical `orient`, `nodeWidth`, `nodeGap`, `layoutIterations`, draggable nodes, per-depth `levels` styles, links colored by source, target, or a gradient, edge labels, and adjacency or trajectory emphasis. Cyclic data is an error. | Documented. `sankeyDiagram` in `@tanstack/charts/network/sankey` (bundling d3-sankey) lays out separate `nodes` and `links` and composes ordinary marks (`link`, `rect`, `text`) over the positioned node and link rows; alignment, node and link sorting, responsive `nodeWidth`, `nodePadding`, and `inset`, and iterations are options. Cycles, negative values, and duplicate node keys are errors. | No built-in Sankey (the `chartjs-chart-sankey` plugin). | Documented. `sankey` trace (full bundle, not `plotly-basic`) from node and link arrays: `arrangement` (snap, perpendicular, freeform, fixed), nodes placed by `x` and `y`, draggable nodes, node and link hover, and circular links for cyclic data. |
| Network graph | Force (d3-force from pivot MDS), circular, and layered layouts; zoom, pan, lasso, node dragging, directed and labeled links; up to 50,000 nodes and 200,000 links, drawn with WebGL2 from 50,000 work units (40,000 nodes with 200,000 links). One-off: force layout ~0.37 s at 5,000 nodes, ~2.4 s at 50,000 ([Networks](#networks)). | Documented. `graph` series with `none`, `circular`, or `force` layouts; categories with a legend, draggable nodes, roam, arrows, labels, curved parallel edges, and adjacency emphasis on hover. No layered layout; the force layout sums every pair of nodes each step. `npm run bench:networks` runs it beside Herceg's; no results recorded here. | Documented. `forceLayout` runs a stopped d3-force simulation synchronously and returns rows drawn with ordinary marks; no live simulation, and dragging is the application's. | No built-in network (the `chartjs-chart-graph` plugin adds graph and force-directed graph charts). | Documented. No network trace and no layout: the documentation draws networks as a `scatter` trace of nodes and one of line segments for links, with positions computed elsewhere (networkx in Python), so dragging nodes, layouts, and persistence across updates are the application's. |
| Geographic maps | Regions and points on Equal Earth, Natural Earth, Mercator, equirectangular, or conic equal-area projections, from GeoJSON, GeoPandas, or Shapely as packed geometry; zoom, pan, and lasso; a pan frame of 200 detailed regions ~0.6 ms (one-off). Live XYZ base maps on Web Mercator, with an optional limit on the opening fit. Static exports omit tiles. No globes. | Documented. `map` series and the `geo` component over GeoJSON or SVG registered with `registerMap`, colored through `visualMap`; `scatter`, `effectScatter`, `lines`, and `heatmap` series on geo coordinates; `roam` zoom and pan, region labels and emphasis, and a `projection` of `project`/`unproject` functions (or a d3-geo projection stream). No bundled base maps. | Documented. `geoShape` in the opt-in `@tanstack/charts/geo` entry draws GeoJSON (polygons, lines, and points sized by a value) through any d3-geo projection factory fitted to the plot, including globes, with sphere and graticule layers; boundaries are the application's own GeoJSON. | No built-in maps (the `chartjs-chart-geo` plugin adds choropleth and bubble map charts). | Documented. `choropleth` and `scattergeo` traces with built-in base maps (countries, US states) and `locationmode`, or GeoJSON with `locations` and `featureidkey`; many projections (including orthographic and Albers USA), `fitbounds`, zoom and pan; tile-based maps (`choroplethmap`, `scattermap`) as well. |
| 3D charts | Measured. Points, lines, and height-field surfaces with orthographic or perspective cameras; WebGL from 20,000 points or 10,000 cells, CPU and vector export below. Turning a million-cell surface takes ~0.3 ms to the frame (Plotly ~63 ms). Turning it every frame reaches 60 fps (Plotly 15 fps). No meshes. | Documented. ECharts-GL, a separate package: 3D scatter, bars, lines, surfaces (also parametric), polygons, maps, and globes in WebGL with realistic shading, in several `grid3D` viewports; no vector export of 3D. Not measured. | Not implemented. | Not implemented (no 3D chart types). | Documented. WebGL scenes with a camera per subplot: `scatter3d`, `surface`, `mesh3d`, `cone`, `streamtube`, `isosurface`, `volume`; static export rasterizes them. Measured: as fast as Herceg's GPU path at 100,000 cells turned every frame, slower at a million. |
| Data preparation | Derived tables in specs, TypeScript, and Python: filter, calculate, bin, aggregate, rolling windows, and sort, computed in the browser and kept current as sources stream (~15 ms to filter 1M rows, ~10 µs to follow a 100-row append). Row views (which every series mark draws, from TypeScript, specs, and Python), groups, and pivots. No joins. | Documented. `dataset.transform` with filter, sort, and registered external transforms (ecStat for regression and clustering). | Data is prepared by the application. | Data is prepared by the application. | Documented. Plotly.js `transforms` (filter, groupby, aggregate, sort) are deprecated; Plotly Express prepares data in pandas. |
| Data grid | Measured. A virtualized grid over typed columns: 100k × 20 from typed columns mounts in ~17 ms (TanStack ~77, AG Grid ~71, building row objects), sorts by a number in ~18–19 ms (~76–79), keeps ~2.7 MB of heap (~55, ~28). Grouped rows, pivots, headings over columns, a totals row that follows appends and rolling windows (100k rows: a 10 Hz append's tick to its frame ~10 ms, AG Grid's ~24 with totals kept by adapter code), pinned columns, remote data, selection events with their cause (pointer, keyboard, API, or another writer of the channel) apart from row and cell click events naming rows by identity; every format form and field displays in the grid; conditional formatting through the encodings charts use (thresholds, gradients, labels' colors, conditions, rank tests; cells, rows, group rows, pivot cells); links, bars, chips, and symbols in cells, sparklines of another table's rows by key (a 1,000-row grid over a million series rows mounts in ~20–22 ms, TanStack Table's ~9–14; ten appends a second show in ~21 ms, its ~17–18; the index 4 bytes a series row), and custom renderers with control and composite keyboard modes; React, Vue, and Svelte components as cells (`@herceg/react/grid`, `@herceg/vue/grid`, `@herceg/svelte/grid`), mounting 2–29 times faster than TanStack Table's React cells, with vertical scroll steps ~1.3–2.0 ms slower at 100k rows (6.4–7.1 ms against 5.2) and at 1M faster in React, level in Vue, and slower in Svelte (5.9, 6.6, and 7.1 against 6.5), diagonal ones as fast within the spreads; CSV and TSV export of what the grid shows (a million rows of 20 columns in ~3.7 s, in tasks of at most ~9 ms; AG Grid Community's CSV export ~5.2 s in one task) and copy of selected rows. ~72 KiB gzip. | Documented. No data grid; the toolbox's `dataView` shows (and lets users edit) the chart's data as text. | No data grid; TanStack Table and TanStack Virtual are separate libraries, compared in [Grids](#grids). | No data grid. | Documented. `table` trace with cell values, formats, fills, and column order; no sorting or selection documented. |
| Interaction | Measured (Chrome). Hover takes 1.5–2.1 ms with moves 70 ms apart (uPlot 1.2–1.8 on lines), 1.7 ms in a sweep of moves every 8 ms (uPlot 1.4). Zoom steps take 0.7 ms over 1M line points, 1.3 ms over 10M and 2.4 ms over 1M WebGL points. Pan, zoom, brushes (moved, resized, and cleared, previewed while dragged) and lassos, click selection of items or series with selected and unselected looks, legends that select or hide, tooltips pinned by a click with links and buttons inside, tooltip rows written from styled parts of each point's row (`tooltip.content`, in specs and Python too), a range item's tooltip headed by its own parts (`tooltip.heading`) or rows without a heading, a reading's total of each series mark's points (`tooltip.total`), a tree node's levels as one part (`{ path: true }`), the pointer cursor wherever the chart's click acts or over the items a click listener declares (`interaction.clickable`), rules dragged to a new value (previewed, then kept or refused by the application), gesture bindings, view limits, keyboard navigation and range selection; selection, view, visibility, and drill root as state options with conditional writes. Hover, click, and context-menu events carry the pointer's axis values and the item (a tree's node with its path), axis label, legend entry, or plot under it, picked as drawn; `hover` reports every move, read before the frame draws, so what its listeners change draws with the move (the nearest stroke or point within reach, inside overlapping strokes the one whose centre line is nearest, down to the first fill under the pointer); a clicked item also says what it stands for: what it groups by (a bin, a cell, a slice, a bar's position and series), its rows' condition, that condition on the table its data was derived from, and its rows by identity. Inspection reads each series by a policy (`snap`, `within`). Hover latency with picking not yet measured against the others. | Measured: hover ~5.2–12 ms, zoom ~5.9 ms over 1M line points, ~51 ms over 10M. Documented: `dataZoom`, a brush component (rectangles, polygons, ranges) linking series of one chart, and an event API. | Measured: hover ~10–89 ms; zoom ~65 ms over 1M line points; the tab crashes at 10M. Documented: controls bound to application state (`keyedSelection`, `brushX`, `zoomX`, cursors); linking charts is the application's. | Measured: hover ~2.7–7.4 ms, zoom steps ~1.5 ms over a 1M-point line, ~5.1 ms over 10M points. Documented. `onClick`/`onHover` callbacks; zoom, pan, and drag-to-zoom through `chartjs-plugin-zoom`; no selection of data. | Measured: hover ~11–12 ms, ~434 ms over 1M points. Zoom takes ~0.7 and ~0.9 ms to the frame over 1M and 10M points, with WebGL drawing done ~3.0 and ~13 ms after each step. Documented: box and lasso selection and events; linking is the application's. |
| Embedding in scrolling pages | The vertical wheel scrolls the page; Ctrl/⌘ with the wheel and pinches zoom. Gesture bindings change any of it, alike in every chart family, with `touch-action` following. View limits and `edge` events load history as the reader pans. On one chart, a hover requested as soon as it mounts shows in ~20 ms cold or ~21 ms with cached chunks. | Documented. `dataZoom` of type inside zooms on the wheel by default (`zoomOnMouseWheel`: `true`, `false`, `"shift"`, `"ctrl"`, or `"alt"`), with `moveOnMouseWheel`, `moveOnMouseMove`, and `preventDefaultMouseMove`; spans limited by `minSpan`/`maxSpan` and `minValueSpan`/`maxValueSpan`; `datazoom` events, no edge event. | Documented. `zoomX` takes the wheel only once the plot has the focus by default; `wheelActivation: "modifier"` takes Ctrl or ⌘ with the wheel at once, `"always"` every wheel; an `extent` clamps the domain, and changes are proposals the application applies. | Documented. Through `chartjs-plugin-zoom`: wheel zoom optionally behind a modifier key (`wheel.modifierKey`), pan behind one, and `limits` per scale (`min`, `max`, `minRange`); `onZoom`/`onPan` callbacks, no edge event. | Documented. `scrollZoom` is off for 2D axes by default (on for 3D, geo, and maps); `fixedrange` freezes an axis, `minallowed`/`maxallowed` bound ranges; `plotly_relayout` events, no edge event. |
| Synced charts | `sync` shares cursor, view, and selection by group and channel; values travel as data (categories by name); snapping for charts at other frequencies; `showCursor` from application code; across separate copies of the engine and sandboxed notebook frames. | Documented. `echarts.connect(group)` links charts' tooltips and axis pointers, data zoom, and legend selections, matched by series and data index. | Documented. A shared `createChartCursor` controller syncs focus cursors by value (`match: "x"` or `"y"`); views and selections are linked through application state. | Documented. None built in; plugins or application code. | Documented. None built in: applications forward `plotly_hover` and `plotly_relayout` events (`Fx.hover`, `relayout`); Dash callbacks in Python. |
| Animation | Opt-in: axes move to views asked for; with `values`, bars (changing places by key or category, entering past the axis' end), labels (counting), slices, sunbursts (drills too), points (by row or key), lines, areas, lists, cells, and custom marks (their `draw` again over their declared fields' values between) move with their axes, and a change arriving meanwhile moves on from the frame drawn. Three easings, d3's cubic-out (default), linear, and cubic-in-out; no springs or per-mark timing. Streams, large scenes, slow frames, and reduced motion show changes at once. ~0.6–2.8 ms of JavaScript a frame (100 to 2,000 bars). | Documented. On by default: entrances, update transitions (500 ms), and `universalTransition` morphing; series over 2,000 items do not animate. Checked: when values grow the y axis, new ticks show at once while shared labels slide. | Not verified here. | Documented. On by default (1,000 ms): updates animate per property, with modes for show, hide, and resize. Checked: when values grow the y axis, it takes its new ticks at once while bars move over the second, so a bar part way does not read on the axis. | Documented. Off by default: `Plotly.animate` with frames and a `transition` (duration, easing) for data and layout, and `layout.transition` for `Plotly.react` updates. |
| Composition | Every mark along axes shares scales, axes, tooltips, and legends: lines through bars' categories, bars, box plots, and violins of several marks side by side in a category's band (named `dodge` groups share a slot, as Plotly's `offsetgroup`), annotations from constants or rows, custom marks (whose `item` calls make rows' items, picked by their shapes, read by tooltips and the keyboard, dimmed by selections); segments from one place to another (arrows, dumbbells, comets tapering from a dot to an arrowhead), drawn by the custom marks' core and written in specs and Python; small multiples, nested subplots, insets, a second y axis, and value axes of their own beyond it (`yAxes`); layout marks in panels beside axis charts, with text, rules, regions, and custom marks placed by a pie's, funnel's, treemap's, or sunburst's items as drawn (`getItems` reads them); elements of the application (a button, a popover) held at a point or an item by `anchor` and `<Anchor>`, moving with every frame, kept inside the chart (flipped to the other side of their place, then slid, telling their CSS the side and the slide), and hidden out of view; separate charts lining up their plots by an [alignment group](guide/layout.md#alignment-groups) (`align`), keeping value axes that fit the shared margins. None of the others coordinates margins between charts: their per-chart `grid`, `layout.padding`, and `margin` are fixed numbers. | Documented. Many series types in one grid, `markLine`/`markArea`, `custom` series. | Documented. Grammar of marks; strongest composition model of the group. | Documented. Mixed chart types; annotations via plugin. | Documented. Traces, layout shapes and annotations, subplots. |
| Encodings and styles | `color` by field or value; `encode` channels by field, named scale, constant, or condition (an expression, or a rank: the top or bottom n rows), and lists of them tried in order, first output winning, in the spec and Python alike; numbers onto widths, opacities, sizes, and colors through channel scales (linear, log, square root; clamped or not); regions painted per row; a value keeps one color and legend entry across marks and panels; looks by value (`style.by`); gaps by distance or calendar (`continuity`) and conditions (`where`). | Documented. Styles per series (`itemStyle`, `lineStyle`) and per data item; `visualMap` maps values or categories to colors (piecewise or continuous), also over line segments; no named category scale shared across charts. `connectNulls` and `null` gaps; no gap by distance or calendar. | Documented. Style callbacks per series and per datum (`getSeriesStyle`, `getDatumStyle`), JavaScript only; no category scales with fixed maps, no annotations. | Documented. Styles per dataset, scriptable options (functions per point) and `segment` styles for conditional line colors, `spanGaps` with a maximum gap, `fill` with `above` and `below` colors; functions are JavaScript only. | Documented. `marker.color` arrays, `color_discrete_map` and `category_orders` in Plotly Express for fixed category colors, `legendgroup`; `connectgaps`; no conditional fill without splitting traces. |
| Axes, legends, and colorbars | Ticks by count, calendar step, values, or function, automatic ones at the finest interval their labels fit (each digit judged as its widest, so a streamed axis keeps its interval) and none finer than a step or calendar unit asked for (`finest`: whole numbers, weeks, months, quarters), weeks starting on any weekday (`weekStart`); category axes in a listed order (`domain`) or the rows' (`order: "rows"`, ranking bars over a view sorted by value); Intl, d3-like, and strftime formats, durations ("1m 6s"), SI and binary prefixes, and text around numbers; calendar labels on time axes whose first label says its year and day ("Feb 2024 · Mar · Apr", as Plotly's date axes do, and quarters, where asked for, as "Q1 2025 · Q2"); tick layers, label rows, rotation, and overlap rules; end labels at the chart's edge widen the margin or are left out (`ends: "hide"`); log axes tick and label as d3's (every digit of short spans, labels on the leading digits that fit the count); axes on any side; legends in columns or rows with custom entries, listing or leaving out any key by its mark and channel (`include`, `exclude`: a map's size key alone), with `maxShare` (two thirds of the height by default) to omit a legend beside the whole chart and its track when it exceeds a share of the remaining chart span (series visibility and external controls are retained); colorbars, of linear and log color ramps (`colorType: "log"`). Field displays (`fields`) name fields and write their values once for axes, legends, series' names, tooltips, labels, gauges, layout marks' names and amounts, grid columns and pivots, and the text alternative, and color values by thresholds and mapping colors (marks colored by the field without a scale, gauges' bands, tooltip swatches, a legend key of the steps, rules and bands at the steps), much as ECharts' piecewise `visualMap` and Plotly's gauge `steps` do for one chart, and link each value to a URL made of its row's values, drawn in pinned tooltips and grid cells; grid cells draw the colors through their looks (`encode: { fill: { field } }`), and bar cells take a field's bounds. Chart titles wrap to the chart's width in at most `maxLines` lines. Value axes beyond y and yRight (`yAxes`) stack outward on either side, each its own scale, titled and colored by its one series; a narrow chart drops the last declared axis first, then the other declared axes, then right and left, and says so in its description, caption, and reports; tooltips, the keyboard, zoom, pan, brushes, sync, value transitions, and dragged rules read and move each in its own units, and the React, Vue, Svelte, and Python surfaces carry their views and brushes by name. Horizontal bars have one value axis, and x one axis per side. | Documented. Several axes per side with `offset`; ticks, minor ticks, `minInterval` (1 for whole numbers, milliseconds on time axes), label formatters and rotation, `hideOverlap`; times in local time or UTC only. Several legends, scrolling legends, custom icons; continuous `visualMap` (with filtering handles) and piecewise color guides. | Documented. A registry of named scales; several axes per side stack outward. `axis.ticks` (count, spacing, values, a format function), tick label rotation and collision thinning. One `colorLegend` per chart from the color scale: swatches, a sampled ramp, or bins; hidden from the accessibility tree; `interactiveColorLegend` toggles series. | Documented. Scales by id with `position`; `ticks.stepSize`, `ticks.precision` (0 for whole numbers), `maxTicksLimit`, `callback` labels, `autoSkip`, rotation limits, time `unit`, `minUnit`, and `displayFormats` through a date adapter, major ticks. One legend plugin per chart (`generateLabels`, `filter`, `position`); no colorbar without a plugin. | Documented. `dtick`, `tickvals`, d3 `tickformat` with format stops by zoom, minor ticks, angles; overlaying and free-floating axes. Several legends; a colorbar per trace or a shared `coloraxis` across subplots. |
| Themes | Light, dark, and high-contrast themes on surfaces of their own, and `auto`; 10 color tokens and role styles for 14 roles, which axes, legends, and subplots restyle; CSS variables with static fallbacks. | Documented. 36 bundled themes (`echarts/theme`), registered JSON themes, and an online theme builder; `setTheme` switches at runtime. Colors are canvas color strings, so the app reads CSS variables itself. | Documented. Styled through `--ts-chart-*` CSS custom properties, resolved for canvas painting; follows `prefers-color-scheme` and forced colors and re-renders when the theme changes. | Documented. Global and per-chart defaults (`Chart.defaults.color`, `borderColor`, `font`); no built-in dark or high-contrast theme; the app reads CSS variables and updates charts. | Documented. Python ships named templates (`plotly_white`, `plotly_dark`, `ggplot2`, `seaborn`, `simple_white`, ...); plotly.js takes a template object in `layout.template`. No CSS variables. |
| TypeScript | Field options are typed from the table schema: a category field passed as a numeric encoding is a compile error. Compile-time tests guard this. | Documented. Large option types; tree-shaken `ComposeOption` types. | Documented. Fields and callbacks inferred from row types. | Documented. Typed configuration generics. | Community `@types/plotly.js`, not first-party. |
| React | Measured. First-party `@herceg/react`: marks typed against the table; no element per data point. State props (selection, viewport, visibility, drill root) that reports written back cannot loop. Single charts mount up to ~0.5 ms later. Mounting ten charts takes ~16 ms either way. Streaming and hover bypass React. The adapter adds ~3.0 KiB gzip to a line chart. | Community wrappers (for example `echarts-for-react`). | First-party adapters for React and other frameworks. | Community `react-chartjs-2`. | `react-plotly.js`. |
| Vue and Svelte | First-party `@herceg/vue` and `@herceg/svelte`, typed in templates by vue-tsc and svelte-check; no component per data point; data updates bypass the framework; state through `v-model:*` and `bind:*`. ~3.4 and ~3.8 KiB gzip over a line chart; charts' runtime cost not measured (grids' is, in [Grids](#grids)). | Community `vue-echarts`; Svelte wrappers not verified here. | First-party Vue and Svelte adapters (`@tanstack/charts/vue`, `@tanstack/charts/svelte`). | Community `vue-chartjs`; Svelte wrappers not verified here. | No first-party Vue or Svelte component. |
| Python | First-party: one-call helpers and a chainable `hg.Chart` for pandas, Polars, PyArrow, and NumPy; columns travel as binary buffers. Notebooks, HTML, SVG, PNG, JPEG, WebP, PDF, live widgets, Streamlit (returning selections, clicks, and rows), and web pages. | Community `pyecharts`; community `streamlit-echarts` for Streamlit. | None. | None. | First-class Plotly Python and Plotly Express; Streamlit's built-in `st.plotly_chart` returns point, box, and lasso selections. |
| Statistical charts | `herceg.express`: Seaborn-named functions computing statistics in NumPy (bootstrap intervals matching Seaborn's for a seed; polynomial, logistic, robust, and lowess fits; densities; letter values; clustering) and drawing interactive charts; `hx.recompute` reuses unchanged groups' work. | Documented. The `ecStat` extension (regression, histogram, clustering) and dataset transforms; no Seaborn-like API. | None. | None (community plugins for box plots and others). | Documented. Plotly Express: `histogram` with marginals, `ecdf`, `box`, `violin`, `strip`, `density_heatmap` and `density_contour`, OLS and lowess `trendline`s (statsmodels), and `scatter_matrix`; figure factory dendrograms. No bootstrap intervals or clustermap. |
| Notebooks | Static output works offline in an isolated frame. Live widgets (anywidget) take appends, replacements, and option changes as binary messages and report brushes, views, hovers, clicks, row selections, drills, and node moves to Python callbacks. | Community `pyecharts` renders notebook HTML; no first-party widget. | None. | None. | Documented. `fig.show()` in notebooks and `go.FigureWidget` (anywidget-based since Plotly.py 6), which updates traces from Python and calls Python on click, hover, and selection. |
| Web pages | `herceg.web`: pages load the engine once (222 KiB gzip in three files with the series and annotation marks, other marks by family as charts need them; cached immutably) and each chart is a fragment, or a route returning a binary payload; strict CSP; DOM events to the page; a Flask helper. Ten 200-point fragments are 49 KB of HTML (`to_html`: 6 MB). | Documented. A JavaScript library: a page loads it once and calls `echarts.init(element).setOption(options)` per chart in its own script; `renderToSVGString` renders on a server. Community `pyecharts` writes chart HTML, also for Flask and Django templates, loading ECharts from a CDN; no binary data path or DOM events beyond its JavaScript API. | A JavaScript library for an application's own pages; no server-side format or Python helper. | A JavaScript library: a page loads it once and creates each chart in script; no server-side format or Python helper. | Documented. `to_html(include_plotlyjs="cdn", full_html=False)` writes a `<div>` and an inline script per chart, data inline (a strict CSP needs a nonce added by hand); events in page scripts. Dash is a framework of its own with Python callbacks. |
| Accessibility | Focusable figure with a generated summary of what was drawn, ending with the rows left out and why (also an optional visible caption and `getOmissions()`), arrow-key navigation through every series in screen order announced in a live region (`i` reads every series at the cursor), selections and hidden series announced alike for clicks and keys, a legend of buttons in one tab stop, keyboard range selection, SVG `desc`, tagged PDF. axe-core audits and accessibility trees checked in Chrome, Firefox, and WebKit; not yet tried with screen readers. | Documented. `aria` option generates descriptions; decal patterns. | Documented. Required accessible name, keyboard focus navigation. | Canvas only; the application supplies fallback content. | Limited; no keyboard navigation of data. |
| Export | A mounted chart as shown, or options without a DOM: SVG and PDF anywhere; PNG, JPEG, and WebP at a size and dpi in browsers and Python; supplied fonts for identical layout and Unicode PDF; multi-page PDF reports; each export can return what its charts left out. SVG titles carry live tooltip text for bars, points, line and area observations, heatmap cells, pie sectors, funnel stages, statistical and layout marks, and map points and regions, up to 5,000 targets. Map items are listed with click keys, rows, and projected boxes cut to the plot. No raster images in Node. | Documented. PNG/SVG from the browser, server-side SVG strings; no built-in PDF. | Documented. Static SVG, SSR, browser raster export. | PNG via `toBase64Image`; no built-in PDF. | Documented. PNG/SVG/JPEG/WebP; Kaleido for Python, which also writes PDF. |
| Server rendering | `renderToSnapshot` writes a chart's SVG without a DOM, deterministically; `hydrateChart` and the adapters adopt it without drawing again; Python `to_snapshot`. Tested with React, Vue, and Svelte hydration, without mismatch warnings. Not benchmarked. | Documented. `ssr: true` with `renderToSVGString()` writes SVG on a server; in the browser a 1.3 KiB gzip client (`echarts/ssr/client`) reports `click`, `mouseover`, and `mouseout` on it with series and data indexes; tooltips and zoom need the chart created again in the browser, which draws anew. | Documented. Its framework adapters render the accessible SVG on the server at `initialWidth` and adopt and reconcile it on mount, with ids kept stable through hydration (`useId`); Canvas marks emit shells that paint after mount. | None: Canvas in the browser only. | None: plotly.js needs a DOM; servers write static images (Kaleido) or HTML that renders in the browser. |
| Ease of use | Shortest or tied in 11 of 12 [common tasks](#common-tasks); field names checked at compile time; misspelled options refused at run time too, with the name meant; errors name the field and the fix, in one `ChartError` shape on every surface; a chart that cannot draw says so in its place. | Every task through options; `connect` syncs charts in one call; misspelled fields and theme names fail silently. | Typed as strictly as Herceg; zoom windows, visible rows, rolling windows, and annotation extents are application code; no drawn titles. | Simple for standard charts; annotations and zoom need plugins, large data five settings; canvas only. | Custom tooltips in one string (`hovertemplate`), longer only than Herceg's; the notebook chart as short as Herceg's (Plotly Express); synced charts need event plumbing. |

## Environment

<!-- results:environment -->
- Date: 2026-12-27, commit cf3f1b85b
- Machine: Apple M6, 12 cores, 32 GB, Darwin 27.0.0
- Browser: Chrome 159.0.8154.113 through Playwright 1.63.0 (installed Google Chrome), GPU ANGLE (Apple, ANGLE Metal Renderer: Apple M6, Unspecified Version), headed, idle frames every 18.4 ms
- Viewport 1280x1400, device pixel ratio 2
- Libraries: herceg 0.1.0 (cf3f1b85b), echarts 6.1.0, chartjs 4.5.1, plotly 4.1.2, tanstack 1.0.0, uplot 1.6.32
- Renderers (normal / large config): herceg: auto (svg below 4,000 drawn points, canvas above; 3D charts on WebGL from 20,000 points or 10,000 surface cells) / auto; echarts: canvas / canvas (sampling: minmax, large: true); chartjs: canvas / canvas (parsing: false, min-max decimation); plotly: svg / webgl (scattergl); tanstack: svg / canvas (mountCanvasChart); uplot: canvas / canvas
<!-- /results:environment -->

Every suite's committed results, here and in the sections below unless a
section gives its own date, are one whole run, all in one session on
2026-12-27 on an otherwise idle machine (load average 1.5 to 2.5). All but
`size.json`, `express.json`, and `3d-panels.json`, which shuffle nothing,
record their seed and planned order in `order` (see
[Run order](../benchmarks/README.md#run-order)).

An idle CPU runs short work at low clocks. Operations of a few
milliseconds that start after a pause (hover, small mounts, appends at
10 Hz, a grid's filters and selections) can read two to five times what
they take on a machine kept busy, in every library whose work is light,
while work of tens of milliseconds hardly changes. So compare libraries
within one table, not figures across runs (see
[The CPU's idle state](../benchmarks/README.md#pointer-interactions)).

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
  (Python's build serves it in three files, 222 KiB gzip), and `herceg-web-heatmap`,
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
- **What loads after the first frame.** The interaction controller
  (tooltips, pinned ones too, the pointer, the wheel, keys, selecting,
  and dragged rules) is 29.8 KiB. The check of options, 7.9 KiB, is
  mostly the list of the options each function takes.
- **First hover.** For a trusted move requested as soon as `createChart`
  returns, one chart shows its tooltip a median of 19.7 ms after the
  move arrives with a cold cache, 21.0 ms with cached chunks (samples
  from 18.5 to 21.8 ms), and 109 ms with 100 ms of network latency.
  With ten charts the medians are 5.8, 3.5 and 111 ms. Without added
  latency, a move requested 10 ms after mounting reaches the page
  ~19–25 ms after mounting, including dispatch. Moves requested 10 to
  100 ms after mounting show the tooltip ~2.6–3.1 ms after arrival
  (`npm run bench:first-hover`, `benchmarks/results/first-hover.json`).

<!-- results:size -->
| Entry | Version | Minified KiB | Gzip KiB | Brotli KiB | Required CSS, gzip KiB | After the first frame, gzip KiB | Optional chunks, gzip KiB |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| chartjs-auto | 4.5.1 | 246.8 | 79.9 | 69.3 | - | - | - |
| chartjs-line | 4.5.1 | 196.4 | 63.7 | 56.0 | - | - | - |
| echarts-full | 6.1.0 | 1107.9 | 370.5 | 302.3 | - | - | - |
| echarts-line | 6.1.0 | 490.7 | 166.8 | 142.7 | - | - | - |
| herceg-area | 0.1.0 (cf3f1b85b) | 258.9 | 101.7 | 90.0 | - | 37.7 | 208.5 |
| herceg-bar | 0.1.0 (cf3f1b85b) | 268.2 | 107.0 | 94.5 | - | 37.7 | 206.8 |
| herceg-contour | 0.1.0 (cf3f1b85b) | 249.9 | 99.8 | 88.7 | - | 37.7 | 203.8 |
| herceg-fields | 0.1.0 (cf3f1b85b) | 24.9 | 9.7 | 8.9 | - | - | - |
| herceg-geo-tiles | 0.1.0 (cf3f1b85b) | 281.4 | 112.0 | 98.8 | - | 37.7 | 209.0 |
| herceg-geo | 0.1.0 (cf3f1b85b) | 281.2 | 112.0 | 99.0 | - | 37.7 | 209.0 |
| herceg-graph | 0.1.0 (cf3f1b85b) | 312.4 | 123.4 | 109.0 | - | 37.7 | 203.6 |
| herceg-grid-export | 0.1.0 (cf3f1b85b) | 201.4 | 74.8 | 66.6 | - | - | - |
| herceg-grid-fields | 0.1.0 (cf3f1b85b) | 194.1 | 72.0 | 64.3 | - | - | - |
| herceg-grid-memory | 0.1.0 (cf3f1b85b) | 303.0 | 110.7 | 99.0 | - | - | 7.5 |
| herceg-grid-pivot | 0.1.0 (cf3f1b85b) | 253.1 | 91.8 | 81.5 | - | - | - |
| herceg-grid-presentation | 0.1.0 (cf3f1b85b) | 197.3 | 73.1 | 65.2 | - | - | - |
| herceg-grid-remote-pivot | 0.1.0 (cf3f1b85b) | 186.7 | 67.6 | 60.7 | - | - | 6.2 |
| herceg-grid-remote | 0.1.0 (cf3f1b85b) | 215.9 | 77.3 | 69.1 | - | - | 7.5 |
| herceg-grid-sparklines | 0.1.0 (cf3f1b85b) | 210.1 | 77.9 | 69.3 | - | - | - |
| herceg-grid | 0.1.0 (cf3f1b85b) | 194.0 | 72.0 | 64.1 | - | - | - |
| herceg-heatmap | 0.1.0 (cf3f1b85b) | 261.0 | 104.2 | 92.3 | - | 37.7 | 209.7 |
| herceg-histogram | 0.1.0 (cf3f1b85b) | 279.8 | 110.6 | 97.9 | - | 37.7 | 218.1 |
| herceg-image | 0.1.0 (cf3f1b85b) | 496.3 | 198.3 | 177.2 | - | - | 3.2 |
| herceg-line-fields | 0.1.0 (cf3f1b85b) | 223.8 | 88.8 | 79.0 | - | 37.7 | 208.5 |
| herceg-line | 0.1.0 (cf3f1b85b) | 223.7 | 88.8 | 79.0 | - | 37.7 | 208.5 |
| herceg-lineage | 0.1.0 (cf3f1b85b) | 422.1 | 163.3 | 143.5 | - | 37.7 | 194.8 |
| herceg-pdf-document | 0.1.0 (cf3f1b85b) | 515.0 | 204.8 | 182.7 | - | - | 3.2 |
| herceg-pdf-fonts | 0.1.0 (cf3f1b85b) | 538.2 | 214.0 | 190.6 | - | - | 3.2 |
| herceg-pdf | 0.1.0 (cf3f1b85b) | 514.9 | 204.8 | 182.6 | - | - | 3.2 |
| herceg-pivot | 0.1.0 (cf3f1b85b) | 81.0 | 28.1 | 25.5 | - | - | - |
| herceg-react-grid-pivot | 0.1.0 (cf3f1b85b) | 254.8 | 92.4 | 82.2 | - | - | - |
| herceg-react-grid-remote | 0.1.0 (cf3f1b85b) | 220.7 | 79.1 | 70.7 | - | - | 7.5 |
| herceg-react-grid | 0.1.0 (cf3f1b85b) | 198.8 | 73.7 | 65.8 | - | - | - |
| herceg-react-line-hydrated | 0.1.0 (cf3f1b85b) | 236.3 | 94.2 | 83.5 | - | 37.7 | 208.5 |
| herceg-react-line | 0.1.0 (cf3f1b85b) | 231.1 | 91.8 | 81.6 | - | 37.7 | 208.5 |
| herceg-scatter | 0.1.0 (cf3f1b85b) | 252.5 | 101.1 | 89.6 | - | 37.7 | 206.5 |
| herceg-segment | 0.1.0 (cf3f1b85b) | 242.5 | 96.9 | 86.0 | - | 37.7 | 208.1 |
| herceg-spec-pdf | 0.1.0 (cf3f1b85b) | 1589.0 | 612.8 | 516.0 | - | - | 18.7 |
| herceg-svelte-grid-pivot | 0.1.0 (cf3f1b85b) | 255.3 | 92.6 | 82.2 | - | - | - |
| herceg-svelte-grid-remote | 0.1.0 (cf3f1b85b) | 221.9 | 79.4 | 70.9 | - | - | 7.5 |
| herceg-svelte-grid | 0.1.0 (cf3f1b85b) | 200.0 | 74.1 | 65.9 | - | - | - |
| herceg-svelte-line | 0.1.0 (cf3f1b85b) | 233.2 | 92.6 | 82.1 | - | 37.7 | 208.5 |
| herceg-vue-grid-pivot | 0.1.0 (cf3f1b85b) | 255.1 | 92.4 | 82.2 | - | - | - |
| herceg-vue-grid-remote | 0.1.0 (cf3f1b85b) | 222.1 | 79.6 | 71.1 | - | - | 7.5 |
| herceg-vue-grid | 0.1.0 (cf3f1b85b) | 200.2 | 74.2 | 66.2 | - | - | - |
| herceg-vue-line | 0.1.0 (cf3f1b85b) | 232.2 | 92.2 | 82.0 | - | 37.7 | 208.5 |
| herceg-web-dashboard | 0.1.0 (cf3f1b85b) | 892.8 | 361.6 | 323.5 | - | 34.8 | 396.9 |
| herceg-web-heatmap | 0.1.0 (cf3f1b85b) | 693.0 | 280.4 | 251.0 | - | 34.8 | 477.0 |
| herceg-web-segment | 0.1.0 (cf3f1b85b) | 646.9 | 262.4 | 234.9 | - | 34.8 | 495.1 |
| herceg-web | 0.1.0 (cf3f1b85b) | 616.9 | 249.2 | 222.8 | - | 34.8 | 508.1 |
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
more than uPlot, TanStack Charts and Chart.js. It finishes behind those
three on Slow 4G in all three engines and on cold local visits in Firefox
and WebKit. On cold local visits in Chrome it finishes behind uPlot and
TanStack Charts and level with Chart.js (~37 vs ~38 ms, with overlapping
spreads). In Chrome and Firefox, Herceg's first chart creation takes
longer than later ones (cold "create to frame" against the warm
[initial render](#initial-render)). In WebKit both take about one frame.
In Firefox's table the small bar chart's cold visits are slow for every
library, Herceg's most (~140 ms, the slowest there). The same pages in
`benchmarks/results/startup-firefox.json`, measured three hours earlier,
take ~82 ms in Herceg against ~73–75 ms in TanStack Charts and Chart.js.
On the line chart's page Herceg first uses `Intl` during chart creation, to
write tick labels in the browser's default locale. uPlot makes its number
formatter and looks up the local time zone while its script is evaluated.
Both costs count toward navigation to the first frame. The TanStack example
uses d3's UTC time labels and TanStack's own numeric labels, and neither
uses `Intl`.
Local visits also pay for the first layout and draw, even with cached assets.
A frame can precede interaction readiness. See the [first hover measurements](../benchmarks/README.md#first-hover)
for input while code loads and the [page load method](../benchmarks/README.md#page-loads)
for cache checks and what each bundle includes.

<!-- results:startup -->
### Chrome 159.0.8154.113 (2026-12-27, cf3f1b85b)

One chart kind per page, gzip. KiB counts response bodies, including dynamic imports completed by the frame.

| Scenario · library | Cold | Cached assets | Slow 4G | To evaluation (cold) | Create to frame (cold) | Cold KiB |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| line-small-init · herceg | 37.4 ± 0.75 | 25.9 ± 1.21 | 819 ± 1.46 | 15.1 ± 0.57 | 22.4 ± 1.70 | 101.9 |
| line-small-init · echarts | 57.6 ± 2.52 | 44.3 ± 1.51 | 1240 ± 0.42 | 22.2 ± 1.02 | 35.4 ± 0.87 | 172.5 |
| line-small-init · chartjs | 37.9 ± 1.41 | 24.4 ± 1.52 | 693 ± 0.22 | 13.7 ± 0.14 | 22.6 ± 1.34 | 69.3 |
| line-small-init · plotly | 95.6 ± 2.47 | 32.3 ± 1.59 | 2442 ± 2.29 | 74.0 ± 0.74 | 21.0 ± 0.30 | 397.5 |
| line-small-init · tanstack | 25.5 ± 0.36 | 14.5 ± 0.34 | 585 ± 0.26 | 12.2 ± 0.88 | 12.5 ± 0.40 | 50.0 |
| line-small-init · uplot | 27.1 ± 0.58 | 13.3 ± 0.24 | 475 ± 1.44 | 17.0 ± 0.88 | 9.43 ± 0.56 | 28.3 |
| line-medium-init · herceg | 44.4 ± 3.68 | 32.7 ± 2.51 | 824 ± 0.48 | 14.7 ± 0.60 | 26.9 ± 0.60 | 101.9 |
| line-medium-init · echarts | 69.9 ± 3.19 | 65.1 ± 1.36 | 1257 ± 2.51 | 20.8 ± 0.99 | 46.6 ± 1.66 | 172.5 |
| line-medium-init · chartjs | 45.3 ± 2.38 | 34.9 ± 1.03 | 702 ± 0.82 | 13.8 ± 0.79 | 28.6 ± 1.47 | 69.3 |
| line-medium-init · plotly | 115 ± 4.39 | 57.0 ± 0.97 | 2464 ± 2.41 | 69.8 ± 3.61 | 43.0 ± 0.63 | 397.5 |
| line-medium-init · tanstack | 80.6 ± 0.60 | 75.6 ± 1.72 | 636 ± 0.83 | 12.1 ± 0.22 | 66.2 ± 1.01 | 50.0 |
| line-medium-init · uplot | 34.8 ± 1.33 | 18.8 ± 0.64 | 481 ± 0.28 | 17.1 ± 0.42 | 14.6 ± 0.74 | 28.3 |
| bar-small-init · herceg | 38.7 ± 1.13 | 25.1 ± 0.84 | 911 ± 1.13 | 15.9 ± 0.84 | 21.6 ± 0.42 | 120.1 |
| bar-small-init · echarts | 46.3 ± 1.29 | 33.7 ± 0.23 | 1221 ± 0.78 | 20.8 ± 0.40 | 25.2 ± 1.72 | 170.2 |
| bar-small-init · chartjs | 30.0 ± 0.58 | 19.7 ± 0.40 | 624 ± 1.16 | 13.0 ± 0.62 | 17.5 ± 0.92 | 56.9 |
| bar-small-init · plotly | 90.5 ± 0.68 | 30.7 ± 1.49 | 2439 ± 3.98 | 70.2 ± 0.69 | 20.2 ± 0.08 | 397.4 |
| bar-small-init · tanstack | 21.5 ± 0.38 | 12.1 ± 0.23 | 556 ± 0.84 | 11.5 ± 0.26 | 9.66 ± 0.05 | 45.2 |
| bar-small-init · uplot | n/a | n/a | n/a | n/a | n/a | n/a |
| scatter-medium-init · herceg | 44.2 ± 2.82 | 28.0 ± 1.17 | 886 ± 1.68 | 16.8 ± 0.51 | 22.4 ± 0.38 | 114.3 |
| scatter-medium-init · echarts | 125 ± 3.60 | 119 ± 3.71 | 1280 ± 2.69 | 20.3 ± 1.00 | 102 ± 2.56 | 166.1 |
| scatter-medium-init · chartjs | 40.3 ± 0.73 | 28.6 ± 0.50 | 618 ± 0.12 | 13.1 ± 0.69 | 25.6 ± 1.02 | 54.5 |
| scatter-medium-init · plotly | 166 ± 0.28 | 124 ± 4.25 | 2531 ± 15.7 | 72.7 ± 2.23 | 93.8 ± 0.84 | 397.5 |
| scatter-medium-init · tanstack | 65.4 ± 4.00 | 56.5 ± 1.84 | 571 ± 2.38 | 11.1 ± 0.22 | 52.6 ± 2.17 | 40.3 |
| scatter-medium-init · uplot | n/a | n/a | n/a | n/a | n/a | n/a |
| heatmap-medium-init · herceg | 44.2 ± 4.72 | 30.0 ± 0.44 | 902 ± 1.03 | 17.9 ± 2.09 | 24.7 ± 0.63 | 109.3 |
| heatmap-medium-init · echarts | 95.8 ± 5.34 | 77.7 ± 1.40 | 1293 ± 0.59 | 22.2 ± 1.37 | 68.3 ± 3.84 | 175.8 |
| heatmap-medium-init · chartjs | n/a | n/a | n/a | n/a | n/a | n/a |
| heatmap-medium-init · plotly | 172 ± 7.19 | 42.2 ± 1.07 | 3018 ± 6.63 | 146 ± 5.03 | 25.2 ± 2.12 | 494.2 |
| heatmap-medium-init · tanstack | 79.8 ± 2.63 | 77.1 ± 3.56 | 619 ± 2.37 | 12.2 ± 0.07 | 66.3 ± 1.03 | 46.9 |
| heatmap-medium-init · uplot | n/a | n/a | n/a | n/a | n/a | n/a |

### Firefox 155.0 (2026-12-27, cf3f1b85b)

One chart kind per page, gzip. KiB counts response bodies, including dynamic imports completed by the frame.

| Scenario · library | Cold | Cached assets | Slow 4G | To evaluation (cold) | Create to frame (cold) | Cold KiB |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| line-small-init · herceg | 81.1 ± 0.94 | 30.0 ± 1.20 | 866 ± 2.24 | 70.9 ± 1.12 | 9.62 ± 0.02 | 94.0 |
| line-small-init · echarts | 92.5 ± 0.56 | 44.9 ± 0.64 | 1289 ± 1.72 | 78.2 ± 0.54 | 13.1 ± 0.06 | 172.5 |
| line-small-init · chartjs | 79.1 ± 0.86 | 27.4 ± 1.44 | 739 ± 0.68 | 66.5 ± 0.58 | 10.7 ± 0.20 | 69.3 |
| line-small-init · plotly | 117 ± 0.10 | 86.3 ± 1.24 | 2477 ± 1.76 | 101 ± 0.16 | 14.5 ± 0.06 | 397.5 |
| line-small-init · tanstack | 76.3 ± 0.28 | 22.6 ± 0.20 | 637 ± 0.98 | 64.2 ± 0.18 | 10.4 ± 0.34 | 50.0 |
| line-small-init · uplot | 73.1 ± 0.94 | 15.3 ± 1.42 | 520 ± 1.62 | 67.4 ± 0.82 | 5.22 ± 0.14 | 28.3 |
| line-medium-init · herceg | 86.2 ± 0.92 | 34.3 ± 0.56 | 873 ± 1.52 | 71.6 ± 1.00 | 12.4 ± 0.12 | 94.0 |
| line-medium-init · echarts | 107 ± 0.44 | 63.3 ± 0.74 | 1303 ± 0.32 | 78.7 ± 0.82 | 26.0 ± 0.16 | 172.5 |
| line-medium-init · chartjs | 87.2 ± 0.58 | 36.4 ± 1.88 | 748 ± 1.22 | 67.3 ± 0.34 | 16.6 ± 0.06 | 69.3 |
| line-medium-init · plotly | 151 ± 0.20 | 133 ± 1.88 | 2509 ± 1.78 | 102 ± 0.64 | 46.6 ± 0.20 | 397.5 |
| line-medium-init · tanstack | 148 ± 1.20 | 132 ± 5.80 | 706 ± 0.16 | 63.8 ± 0.56 | 80.3 ± 0.76 | 50.0 |
| line-medium-init · uplot | 76.7 ± 0.68 | 20.8 ± 0.20 | 525 ± 2.16 | 65.4 ± 0.90 | 8.56 ± 0.20 | 28.3 |
| bar-small-init · herceg | 140 ± 7.64 | 44.3 ± 1.56 | 990 ± 4.46 | 122 ± 6.90 | 14.5 ± 0.24 | 112.2 |
| bar-small-init · echarts | 100 ± 1.14 | 46.1 ± 1.58 | 1282 ± 3.24 | 87.1 ± 1.86 | 11.5 ± 0.10 | 170.2 |
| bar-small-init · chartjs | 83.2 ± 6.08 | 24.5 ± 0.34 | 680 ± 2.18 | 72.7 ± 5.70 | 9.68 ± 0.68 | 56.9 |
| bar-small-init · plotly | 124 ± 4.76 | 78.9 ± 4.42 | 2477 ± 2.16 | 109 ± 4.66 | 14.3 ± 0.16 | 397.4 |
| bar-small-init · tanstack | 99.5 ± 1.76 | 26.3 ± 1.00 | 631 ± 6.04 | 84.9 ± 0.50 | 12.1 ± 0.54 | 45.2 |
| bar-small-init · uplot | n/a | n/a | n/a | n/a | n/a | n/a |
| scatter-medium-init · herceg | 94.4 ± 2.54 | 38.3 ± 0.94 | 932 ± 0.54 | 82.8 ± 4.02 | 11.7 ± 1.52 | 106.4 |
| scatter-medium-init · echarts | 235 ± 3.84 | 213 ± 1.82 | 1385 ± 4.56 | 78.8 ± 0.04 | 154 ± 3.60 | 166.1 |
| scatter-medium-init · chartjs | 81.1 ± 0.32 | 30.4 ± 0.82 | 678 ± 8.02 | 64.8 ± 0.14 | 14.1 ± 0.12 | 54.5 |
| scatter-medium-init · plotly | 266 ± 2.88 | 323 ± 2.38 | 2630 ± 10.1 | 102 ± 0.90 | 160 ± 1.00 | 397.5 |
| scatter-medium-init · tanstack | 125 ± 0.44 | 96.0 ± 1.54 | 639 ± 1.96 | 62.5 ± 0.16 | 60.1 ± 0.08 | 40.3 |
| scatter-medium-init · uplot | n/a | n/a | n/a | n/a | n/a | n/a |
| heatmap-medium-init · herceg | 85.4 ± 0.92 | 33.9 ± 0.76 | 951 ± 1.30 | 73.9 ± 0.82 | 10.9 ± 0.06 | 109.3 |
| heatmap-medium-init · echarts | 156 ± 3.90 | 132 ± 18.2 | 1373 ± 1.92 | 82.6 ± 3.12 | 71.5 ± 1.62 | 175.8 |
| heatmap-medium-init · chartjs | n/a | n/a | n/a | n/a | n/a | n/a |
| heatmap-medium-init · plotly | 128 ± 0.06 | 90.3 ± 2.48 | 2990 ± 1.14 | 114 ± 0.12 | 13.4 ± 0.18 | 494.2 |
| heatmap-medium-init · tanstack | 142 ± 0.50 | 122 ± 3.28 | 687 ± 0.80 | 62.3 ± 0.34 | 77.7 ± 0.62 | 46.9 |
| heatmap-medium-init · uplot | n/a | n/a | n/a | n/a | n/a | n/a |

### WebKit 26.6 (2026-12-27, cf3f1b85b)

One chart kind per page, gzip. KiB counts response bodies, including dynamic imports completed by the frame.

| Scenario · library | Cold | Cached assets | Slow 4G | To evaluation (cold) | Create to frame (cold) | Cold KiB |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| line-small-init · herceg | 118 ± 0.12 | 22.1 ± 0.24 | 959 ± 0.74 | 101 ± 0.32 | 16.2 ± 0.06 | 101.9 |
| line-small-init · echarts | 129 ± 0.38 | 32.1 ± 0.08 | 1391 ± 2.18 | 104 ± 0.22 | 24.2 ± 0.08 | 172.5 |
| line-small-init · chartjs | 111 ± 0.42 | 16.4 ± 0.04 | 827 ± 0.60 | 99.0 ± 0.72 | 11.3 ± 0.26 | 69.3 |
| line-small-init · plotly | 141 ± 1.72 | 36.2 ± 0.16 | 2558 ± 5.76 | 120 ± 1.62 | 21.1 ± 0.06 | 397.5 |
| line-small-init · tanstack | 106 ± 0.84 | 12.3 ± 0.52 | 714 ± 5.16 | 97.1 ± 0.48 | 8.02 ± 0.40 | 50.0 |
| line-small-init · uplot | 105 ± 1.26 | 11.2 ± 1.56 | 563 ± 0.82 | 97.8 ± 0.30 | 6.04 ± 0.34 | 28.3 |
| line-medium-init · herceg | 123 ± 0.64 | 27.0 ± 0.16 | 966 ± 0.64 | 101 ± 0.44 | 18.6 ± 0.06 | 101.9 |
| line-medium-init · echarts | 143 ± 0.28 | 45.3 ± 0.14 | 1400 ± 6.22 | 104 ± 0.28 | 35.7 ± 0.18 | 172.5 |
| line-medium-init · chartjs | 118 ± 0.76 | 24.3 ± 0.26 | 839 ± 1.56 | 98.3 ± 0.38 | 17.4 ± 0.08 | 69.3 |
| line-medium-init · plotly | 172 ± 0.16 | 69.9 ± 0.46 | 2599 ± 0.70 | 117 ± 0.02 | 52.6 ± 0.14 | 397.5 |
| line-medium-init · tanstack | 154 ± 0.70 | 59.0 ± 1.18 | 781 ± 1.62 | 96.8 ± 0.24 | 53.7 ± 0.26 | 50.0 |
| line-medium-init · uplot | 111 ± 0.66 | 21.2 ± 0.50 | 613 ± 1.40 | 97.9 ± 0.96 | 9.52 ± 0.04 | 28.3 |
| bar-small-init · herceg | 119 ± 0.50 | 22.1 ± 0.02 | 1058 ± 4.76 | 102 ± 0.18 | 15.0 ± 0.28 | 120.1 |
| bar-small-init · echarts | 122 ± 0.70 | 25.4 ± 0.04 | 1369 ± 1.64 | 105 ± 0.52 | 17.3 ± 0.14 | 170.2 |
| bar-small-init · chartjs | 108 ± 0.40 | 13.8 ± 0.08 | 758 ± 0.54 | 97.8 ± 0.60 | 9.38 ± 0.12 | 56.9 |
| bar-small-init · plotly | 139 ± 0.44 | 35.4 ± 0.10 | 2565 ± 2.04 | 119 ± 0.28 | 19.8 ± 0.10 | 397.4 |
| bar-small-init · tanstack | 109 ± 3.68 | 16.3 ± 0.76 | 687 ± 0.30 | 96.2 ± 0.14 | 12.2 ± 3.66 | 45.2 |
| bar-small-init · uplot | n/a | n/a | n/a | n/a | n/a | n/a |
| scatter-medium-init · herceg | 122 ± 0.28 | 25.0 ± 0.04 | 1015 ± 4.86 | 102 ± 0.32 | 17.4 ± 0.10 | 114.3 |
| scatter-medium-init · echarts | 497 ± 1.24 | 407 ± 0.40 | 1728 ± 16.5 | 104 ± 0.54 | 390 ± 1.74 | 166.1 |
| scatter-medium-init · chartjs | 114 ± 0.52 | 19.5 ± 0.18 | 753 ± 2.70 | 98.0 ± 0.40 | 14.2 ± 0.08 | 54.5 |
| scatter-medium-init · plotly | 214 ± 0.76 | 116 ± 0.66 | 2632 ± 0.38 | 117 ± 0.82 | 96.0 ± 0.12 | 397.5 |
| scatter-medium-init · tanstack | 144 ± 0.38 | 55.9 ± 0.56 | 720 ± 1.92 | 95.9 ± 0.50 | 46.8 ± 0.26 | 40.3 |
| scatter-medium-init · uplot | n/a | n/a | n/a | n/a | n/a | n/a |
| heatmap-medium-init · herceg | 121 ± 0.72 | 24.3 ± 0.06 | 1040 ± 3.88 | 102 ± 0.86 | 17.1 ± 0.12 | 117.2 |
| heatmap-medium-init · echarts | 397 ± 36.4 | 315 ± 12.8 | 1696 ± 30.4 | 105 ± 0.14 | 292 ± 36.6 | 175.8 |
| heatmap-medium-init · chartjs | n/a | n/a | n/a | n/a | n/a | n/a |
| heatmap-medium-init · plotly | 152 ± 0.16 | 46.9 ± 0.12 | 3084 ± 0.50 | 124 ± 0.58 | 28.3 ± 0.06 | 494.2 |
| heatmap-medium-init · tanstack | 175 ± 0.24 | 87.4 ± 0.08 | 784 ± 3.00 | 96.3 ± 0.22 | 78.2 ± 0.14 | 46.9 |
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
| line-small-init (4 series x 200 points) | 0.76 ± 0.22 | 1.09 ± 0.18 | 1.55 ± 0.15 | 2.94 ± 0.31 | 1.24 ± 0.14 | 0.68 ± 0.17 |
| line-medium-init (10 series x 5,000 points) | 1.87 ± 0.11 | 11.7 ± 1.05 | 6.18 ± 0.58 | 19.7 ± 1.06 | 38.4 ± 0.74 | 2.46 ± 0.16 |
| line-large-init (1 series x 1,000,000 points) | 3.50 ± 0.09 | 156 ± 2.13 | 25.8 ± 2.64 | 308 ± 6.47 | 833 ± 45.2 | 5.69 ± 0.23 |
| area-medium-init (3 filled series x 5,000 points) | 1.29 ± 0.22 | 4.87 ± 0.25 | 2.64 ± 0.18 | 8.57 ± 0.59 | 14.9 ± 0.80 | 0.97 ± 0.13 |
| bar-small-init (12 categories x 3 series) | 0.92 ± 0.17 | 1.23 ± 0.26 | 0.86 ± 0.13 | 2.69 ± 0.28 | 0.49 ± 0.08 | n/a |
| bar-medium-init (100 categories x 4 series) | 1.61 ± 0.23 | 2.18 ± 0.15 | 1.68 ± 0.22 | 6.97 ± 0.21 | 2.39 ± 0.26 | n/a |
| scatter-medium-init (10,000 points) | 2.33 ± 0.34 | 52.4 ± 1.17 (first frame 4.96) | 3.91 ± 0.40 | 78.8 ± 1.98 | 27.0 ± 1.90 | n/a |
| scatter-large-init (200,000 points) | 3.27 ± 0.16 | 50.0 ± 2.15 (first frame 36.3) | 67.7 ± 9.06 | 44.5 ± 7.20 | incorrect | n/a |
| heatmap-medium-init (100 x 100 cells) | 1.39 ± 0.18 | 26.2 ± 2.07 (first frame 4.93) | n/a | 2.80 ± 0.36 | 37.5 ± 2.89 | n/a |
| heatmap-large-init (500 x 500 cells) | 11.4 ± 0.47 | 8224 ± 51.2 (first frame 60.8) | n/a | 23.6 ± 1.37 | incorrect | n/a |
| candlestick-small-init (200 candles, each drawn by every library) | 0.94 ± 0.20 | 2.02 ± 0.36 | n/a | 3.60 ± 0.30 | n/a | n/a |
| candlestick-large-init (100,000 candles; each library's large-data strategy) | 5.97 ± 0.52 | 48.5 ± 3.41 | n/a | 646 ± 4.48 | n/a | n/a |
| bubble-medium-init (10,000 points sized and colored by two fields) | 2.76 ± 0.22 | 59.9 ± 1.30 (first frame 5.47) | 56.2 ± 0.28 | 100 ± 2.67 | n/a | n/a |
| histogram-medium-init (10,000 values in bins 5 wide from 25, x from 25 to 175) | 0.83 ± 0.13 | n/a | n/a | 2.97 ± 0.31 | n/a | n/a |
| histogram-large-init (1,000,000 values in bins 5 wide from 25, x from 25 to 175) | 8.95 ± 1.98 | n/a | n/a | 65.2 ± 5.41 | n/a | n/a |
| line-massive-init (1 series x 10,000,000 points) | 18.4 ± 0.31 | 1696 ± 11.1 | 178 ± 23.1 | 2640 ± 20.2 | error | 40.2 ± 0.62 |
| scatter-massive-init (1,000,000 points) | 11.6 ± 0.28 | 297 ± 5.28 (first frame 171) | 417 ± 11.6 | 158 ± 1.63 | incorrect | n/a |
<!-- /results:init -->

## Full data replacement

<!-- results:update -->
| Scenario (ms, median ± MAD) | herceg | echarts | chartjs | plotly | tanstack | uplot |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| line-medium-update (replace 10 x 5,000 points) | 1.08 ± 0.09 | 10.2 ± 0.28 | 3.41 ± 0.24 | 18.0 ± 0.22 | 36.6 ± 0.68 | 0.91 ± 0.09 |
| line-large-update (replace 1,000,000 points) | 2.91 ± 0.07 | 183 ± 3.35 | 21.3 ± 6.21 | 261 ± 2.57 | 748 ± 67.8 | 4.85 ± 0.08 |
| bar-medium-update (replace 100 x 4 bars) | 0.58 ± 0.14 | 1.58 ± 0.09 | 1.26 ± 0.13 | 4.75 ± 0.20 | 2.35 ± 0.17 | n/a |
| scatter-medium-update (replace 10,000 points) | 1.52 ± 0.13 | 53.8 ± 1.42 (first frame 5.21) | 3.36 ± 0.16 | 61.9 ± 0.86 | 38.2 ± 0.55 | n/a |
| heatmap-medium-update (replace 100 x 100 cells) | 0.75 ± 0.13 | 22.7 ± 1.06 (first frame 4.41) | n/a | 2.81 ± 0.20 | 42.8 ± 1.77 | n/a |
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
| stream-dashboard-chart (15 series, 3,000-point window, +1 point per tick) | 0.88 ± 0.07 | 8.27 ± 0.12 | 3.13 ± 0.10 | 18.1 ± 0.40 | 32.0 ± 0.67 | 0.78 ± 0.03 |
| stream-large (1 series, 100,000-point window, +100 points per tick) | 0.48 ± 0.03 | 13.6 ± 1.00 | 2.48 ± 0.09 | 28.3 ± 0.27; WebGL done 32.4 ± 0.36 | 62.0 ± 1.08 | 0.76 ± 0.04 |
| stream-massive (1 series, 1,000,000-point window, +10,000 points per tick) | 1.02 ± 0.09 | 144 ± 3.31 | 18.0 ± 0.11 | 269 ± 4.27; WebGL done 284 ± 4.03 | 702 ± 23.3 | 5.22 ± 0.09 |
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
| ingest-chart-10hz (15 series, 3,000-point window, +1 point at 10 Hz) | 16.7 / 18.0 / 18.5 ms, 0 dropped, 10 Hz | 16.7 / 18.1 / 18.5 ms, 0 dropped, 10 Hz | 16.7 / 17.7 / 18.6 ms, 0 dropped, 10 Hz | 16.7 / 17.7 / 18.5 ms, 1 dropped, 10 Hz | 16.7 / 18.2 / 18.6 ms, 2 dropped, 10 Hz | 16.7 / 18.1 / 18.6 ms, 0 dropped, 10 Hz |
| ingest-chart-60hz (15 series, 3,000-point window, +1 point at 60 Hz) | 16.7 / 18.1 / 18.6 ms, 0 dropped, 62 Hz | 16.7 / 17.9 / 18.5 ms, 0 dropped, 62 Hz | 16.7 / 18.2 / 18.5 ms, 0 dropped, 62 Hz | 16.7 / 33.3 / 33.3 ms, 27.5 dropped, 54 Hz | 33.3 / 35.3 / 50.0 ms, 146 dropped, 30 Hz | 16.7 / 18.2 / 18.5 ms, 0 dropped, 62 Hz |
| ingest-chart-100hz (15 series, 3,000-point window, +1 point at 100 Hz) | 16.7 / 18.1 / 18.5 ms, 0 dropped, 100 Hz | 16.7 / 17.7 / 18.6 ms, 0 dropped, 99 Hz | 16.7 / 18.2 / 18.5 ms, 0 dropped, 100 Hz | 16.7 / 33.3 / 33.3 ms, 24.5 dropped, 55 Hz | 33.3 / 49.7 / 50.0 ms, 147 dropped, 30 Hz | 16.7 / 18.2 / 18.6 ms, 0 dropped, 100 Hz |
| ingest-large-100hz (1 series, 100,000-point window, +10 points at 100 Hz) | 16.7 / 18.3 / 18.6 ms, 0 dropped, 100 Hz | 16.7 / 17.1 / 18.3 ms, 0 dropped, 69 Hz | 16.7 / 18.2 / 18.6 ms, 0 dropped, 100 Hz | 33.3 / 34.2 / 35.1 ms, 122.5 dropped, 35 Hz | 66.7 / 83.3 / 83.3 ms, 223 dropped, 15 Hz | 16.7 / 18.1 / 18.5 ms, 0 dropped, 100 Hz |
| ingest-dashboard-10hz (10 charts x 15 series x 3,000 points, +1 point per series at 10 Hz) | 16.7 / 18.2 / 18.5 ms, 0 dropped, 10 Hz | 16.7 / 66.7 / 76.1 ms, 125.5 dropped, 10 Hz | 16.7 / 17.6 / 18.6 ms, 2 dropped, 10 Hz | 167 / 167 / 184 ms, 265.5 dropped, 6 Hz | 342 / 399 / 426 ms, 286.5 dropped, 3 Hz | 16.7 / 18.0 / 18.4 ms, 0 dropped, 10 Hz |
| ingest-chart-60hz-60s (15 series, 3,000-point window, +1 point at 60 Hz for 60 s) | 16.7 / 18.1 / 18.6 ms, 0 dropped, 62 Hz | 16.7 / 18.1 / 18.5 ms, 0 dropped, 62 Hz | 16.7 / 18.1 / 18.6 ms, 0 dropped, 62 Hz | 16.7 / 33.3 / 33.3 ms, 352 dropped, 54 Hz | 33.3 / 50.0 / 50.0 ms, 1775 dropped, 30 Hz | 16.7 / 18.1 / 18.5 ms, 0 dropped, 62 Hz |
<!-- /results:ingest -->

## Interaction

Real pointer moves (Chrome DevTools Protocol input) aimed at data points, to
the end of the next frame, with tooltips enabled. Moves are spaced 70 ms apart
so throttled hover handlers run for each event, which lets an idle CPU
lower its clocks between them (see [Environment](#environment)), and are
timed in rounds of every library
([Run order](../benchmarks/README.md#run-order)).
Zoom scenarios change the x
range through each library's documented zoom path (see
`benchmarks/README.md`); Plotly keeps its full-data y range while zooming,
the others rescale y to the visible points. "error" means the library's tab
crashed (out of memory) or the scenario timed out.

Frame timings end with the frame's main-thread work; GPU drawing,
rasterization, and compositing come after, for every library. Where a page
draws with WebGL, a second run in a fresh page times the same steps until
the GPU has finished its WebGL drawing too ("WebGL done"). For Plotly's
10M-point line, a zoom step takes ~0.9 ms to the frame and ~13 ms until
the GPU has drawn it. A sequence of such steps can leave the display
behind even when frame timings stay low. Herceg and the other libraries
draw lines on 2D canvases, whose GPU rasterization no timing here includes
(see `benchmarks/README.md`, "WebGL drawing finished").

A sweep of moves every 8 ms for 60 s over the 10 x 5,000-point chart, with
the display's refresh on (`hover-trace-line-medium-60s`, in
`benchmarks/results/browser.json`), keeps the CPU awake. The median time
to show a move is 1.4 ms for uPlot, 1.7 ms for Herceg, 2.5 ms for
Chart.js, 3.5 ms for ECharts and TanStack Charts, and 10.9 ms for Plotly.
The p95 is 2.4 ms for Herceg, 2.6 ms for uPlot, 3.1 ms for Chart.js,
7.0 ms for TanStack Charts, 8.4 ms for ECharts, and 12.5 ms for Plotly.
ECharts' frames show the latest move 89% of the time and Plotly's 3%, the
others' every time.

Only Herceg's adapter draws contours. The `zoom-contour-*` rows measure
a 2000 x 2000 field's lines or bands zoomed in eight halvings and back
out (`benchmarks/README.md`, "Contours zoomed"). The `-uneven` rows, in
every browser, were measured before commit bc14e00ab, which takes 12–20%
off them: side by side, the step back to the whole field takes 210 ms for
bands and 67 ms for lines, against 256 and 77 ms in these results.

<!-- results:interaction -->
| Scenario (ms, median ± MAD) | herceg | echarts | chartjs | plotly | tanstack | uplot |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| hover-line-medium (pointer moves over 10 x 5,000 points) | 2.14 ± 0.38 | 12.0 ± 0.80 | 3.59 ± 0.30 | 11.0 ± 0.71 | 15.5 ± 3.47 | 1.81 ± 0.22 |
| hover-line-large (pointer moves over 1,000,000 points) | 1.92 ± 0.25 | 5.17 ± 0.41 | 2.67 ± 0.14 | 434 ± 180; WebGL done 435 ± 181 | 88.6 ± 1.65 | 1.16 ± 0.11 |
| hover-scatter-medium (pointer moves over 10,000 points) | 1.50 ± 0.13 | 7.48 ± 0.74 | 7.39 ± 0.51 | 11.9 ± 2.87 | 9.66 ± 5.22 | n/a |

| Scenario (ms, median ± MAD) | herceg | echarts | chartjs | plotly | tanstack | uplot |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| zoom-line-large (x ranges of 50%, 10%, and 1% of 1,000,000 points, panning) | 0.73 ± 0.24 | 5.91 ± 0.34 | 1.48 ± 0.31 | 0.69 ± 0.13; WebGL done 3.00 ± 0.64 | 65.4 ± 57.8 | 0.82 ± 0.54 |
| zoom-line-massive (x ranges of 50%, 10%, and 1% of 10,000,000 points, panning) | 1.29 ± 0.44 | 51.4 ± 2.13 | 5.10 ± 3.48 | 0.91 ± 0.16; WebGL done 12.8 ± 1.91 | error | 4.62 ± 3.80 |
| zoom-scatter-massive (x ranges of 50%, 10%, and 1% of 1,000,000 points, panning) | 2.38 ± 0.31; WebGL done 4.88 ± 1.01 | 25.3 ± 17.2 | 196 ± 24.5 | 6.98 ± 0.16; WebGL done 10.0 ± 1.75 | 168 ± 144 | n/a |
| zoom-contour-lines (contour lines of a noisy field on a 2,000 x 2,000 grid at 12 levels, 8 zoom steps in and out) | 4.98 ± 3.31 | n/a | n/a | n/a | n/a | n/a |
| zoom-contour-lines-uneven (contour lines of a noisy field on unevenly spaced positions at 12 levels, 8 zoom steps in and out) | 6.19 ± 4.13 | n/a | n/a | n/a | n/a | n/a |
| zoom-contour-bands (contour bands of a noisy field on a 2,000 x 2,000 grid at 12 levels, 8 zoom steps in and out) | 13.2 ± 9.25 | n/a | n/a | n/a | n/a | n/a |
| zoom-contour-bands-uneven (contour bands of a noisy field on unevenly spaced positions at 12 levels, 8 zoom steps in and out) | 16.7 ± 12.2 | n/a | n/a | n/a | n/a | n/a |

| Scenario (ms, median ± MAD) | herceg | echarts | chartjs | plotly | tanstack | uplot |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| resize-line-medium (resize 800x400 <-> 600x300) | 1.22 ± 0.23 | 3.06 ± 0.23 | 6.23 ± 3.01 | 8.75 ± 0.57 | 34.6 ± 0.76 | 1.22 ± 0.33 |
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
| dashboard (10 charts x 15 series x 3,000 points) | 15.4 ± 0.90 | 72.1 ± 1.36 | 45.5 ± 3.07 | 170 ± 3.29 | 342 ± 6.78 | 13.5 ± 0.41 |

| Refresh all charts (ms, median ± MAD) | herceg | echarts | chartjs | plotly | tanstack | uplot |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| dashboard (10 charts x 15 series x 3,000 points) | 9.49 ± 0.41 | 84.2 ± 1.03 | 32.1 ± 0.91 | 168 ± 0.89 | 337 ± 2.80 | 8.99 ± 0.31 |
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
| memory-line-large (1 chart, 1,000,000 points; source 16 MB) | 0.3 MB heap, 5.1 MB canvas, 30 nodes | 243 MB heap, 5.1 MB canvas, 4 nodes | 49 MB heap, 5.1 MB canvas, 3 nodes | 111 MB heap, 15 MB canvas, 135 nodes | 605 MB heap, 26 MB canvas, 8 nodes | 0.2 MB heap, 5.1 MB canvas, 24 nodes |
| memory-dashboard (10 charts x 15 series x 3,000 points; source 3.9 MB) | 6.1 MB heap, 24 MB canvas, 708 nodes | 115 MB heap, 24 MB canvas, 40 nodes | 57 MB heap, 24 MB canvas, 30 nodes | 49 MB heap, 0.0 MB canvas, 2257 nodes | 276 MB heap, 0.0 MB canvas, 814 nodes | 3.4 MB heap, 24 MB canvas, 1080 nodes |
| memory-small-100 (100 charts x 2 series x 100 points; source 0.3 MB) | 10.0 MB heap, 0.0 MB canvas, 3037 nodes | 24 MB heap, 72 MB canvas, 400 nodes | 31 MB heap, 72 MB canvas, 300 nodes | 31 MB heap, 0.0 MB canvas, 13061 nodes | 22 MB heap, 0.0 MB canvas, 2274 nodes | 12 MB heap, 72 MB canvas, 3000 nodes |

| First mount in a fresh page (heap; renderer footprint, median ± MAD; GPU memory attributed to the page; GPU process footprint, median ± MAD) | herceg | echarts | chartjs | plotly | tanstack | uplot |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| memory-line-large (1 chart, 1,000,000 points; source 16 MB) | 1.2 MB heap, 7.8 ± 0.1 MB renderer, 14 MB GPU (canvas 5.1, tiles 9.0); GPU process 14 ± 2.8 MB | 244 MB heap, 256 ± 0.3 MB renderer, 5.1 MB GPU (canvas 5.1); GPU process -4.2 ± 2.4 MB | 49 MB heap, 61 ± 1.7 MB renderer, 5.1 MB GPU (canvas 5.1); GPU process -0.1 ± 3.8 MB | 108 MB heap, 131 ± 0.7 MB renderer, 137 MB GPU (WebGL 122, tiles 14); GPU process 166 ± 0.4 MB | 605 MB heap, 664 ± 0.3 MB renderer, 26 MB GPU (canvas 26); GPU process 147 ± 5.7 MB | 0.4 MB heap, 5.8 ± 0.0 MB renderer, 12 MB GPU (canvas 5.1, tiles 7.2); GPU process 3.8 ± 0.5 MB |
| memory-dashboard (10 charts x 15 series x 3,000 points; source 3.9 MB) | 8.5 MB heap, 23 ± 0.0 MB renderer, 49 MB GPU (canvas 24, tiles 25); GPU process 45 ± 4.5 MB | 117 MB heap, 135 ± 0.3 MB renderer, 24 MB GPU (canvas 24); GPU process 4.5 ± 8.4 MB | 58 MB heap, 82 ± 0.1 MB renderer, 24 MB GPU (canvas 24); GPU process 23 ± 0.4 MB | 51 MB heap, 70 ± 0.0 MB renderer, 58 MB GPU (tiles 58); GPU process 54 ± 0.7 MB | 277 MB heap, 315 ± 0.4 MB renderer, 58 MB GPU (tiles 58); GPU process 54 ± 1.4 MB | 3.6 MB heap, 30 ± 0.0 MB renderer, 82 MB GPU (canvas 24, tiles 58); GPU process 79 ± 0.4 MB |
| memory-small-100 (100 charts x 2 series x 100 points; source 0.3 MB) | 12 MB heap, 35 ± 0.5 MB renderer, 87 MB GPU (tiles 87); GPU process 87 ± 1.1 MB | 27 MB heap, 50 ± 0.3 MB renderer, 72 MB GPU (canvas 72); GPU process 74 ± 2.8 MB | 32 MB heap, 61 ± 0.2 MB renderer, 72 MB GPU (canvas 72); GPU process 74 ± 1.4 MB | 34 MB heap, 62 ± 0.5 MB renderer, 79 MB GPU (tiles 79); GPU process 75 ± 0.9 MB | 23 MB heap, 44 ± 0.2 MB renderer, 87 MB GPU (tiles 87); GPU process 88 ± 1.4 MB | 12 MB heap, 38 ± 0.2 MB renderer, 137 MB GPU (canvas 72, tiles 65); GPU process 139 ± 1.8 MB |
<!-- /results:memory -->

Herceg's renderer grows least on the dashboard and the 100 small charts.
For the million-point line, uPlot's renderer grows ~2.0 MB less than
Herceg's. ECharts and Chart.js draw everything into their canvases and use
the least GPU memory in all three scenarios.

- For one million points the renderer grows ~7.8 MB for Herceg and ~5.8 MB
  for uPlot, against ~61 MB for Chart.js, ~131 MB for Plotly (plus ~137 MB
  of GPU memory, ~122 MB of it WebGL buffers), ~256 MB for ECharts, and
  ~664 MB for TanStack Charts. On the GPU, Herceg takes ~14 MB (the
  canvas's 5.1 and ~9 MB of compositor tiles for its SVG axes) and uPlot
  ~12 MB, against ~5.1 MB of canvas for ECharts and Chart.js. Herceg's
  first mount keeps ~1.2 MB of heap, more than the 0.31 MB of later mounts.
- The ten-chart dashboard: uPlot's retained heap is a little over half
  Herceg's (~3.4 against ~6.1 MB), but its renderer grows more (~30
  against ~23 MB), as its `Path2D` paths are native memory, and Chrome
  attributes ~82 MB of GPU memory to its page against ~49 MB for Herceg's.
  Herceg's ~49 MB is the same 24 MB of canvases as ECharts' and Chart.js's
  (their whole GPU memory) plus ~25 MB of compositor tiles: each chart's
  SVG layer, drawn over its canvas, is composited as a layer of the
  chart's size and takes one 1216 x 512 px tile, however little of it the
  axes and legend cover. Plotly and TanStack Charts, drawing SVG, take
  ~58 MB of tiles each, and their renderers grow ~70 and ~315 MB.
- For 100 small charts, Herceg's SVG charts take ~87 MB of compositor
  tiles on the GPU, as TanStack Charts' do (Plotly's ~79 MB), against
  ~72 MB of canvas resources for ECharts and Chart.js and ~137 MB of canvas
  and tiles for uPlot. Renderers grow ~35 MB (Herceg) to ~62 MB (Plotly).

## 3D charts

3D layers also compose into subplots beside other chart families. Each
subplot has its own camera, orbit toolbar, keyboard turning, and scoped
camera event; 3D facets are refused. A subplot is drawn on the GPU from the
same sizes as a chart, through the page's one WebGL context; the CPU keeps
one latest geometry and Canvas raster per panel it draws. Plotly provides [3D subplots via scenes](https://plotly.com/javascript/3d-subplots/),
and ECharts GL provides [multiple grid3D viewports](https://github.com/ecomfe/echarts-gl/blob/master/test/grid3D-viewport.html);
TanStack Charts and Chart.js have no built-in 3D families. Competitor
subplot timings have not been measured.

A dedicated [two-panel workload](../benchmarks/results/3d-panels.json)
(Chrome 159.0.8154.113, Apple M6, production build, DPR 1,
1000 × 500 px, two separate 50,000-point tables, five samples of 120 turns
after 30 warmup turns) measures turning one panel that the CPU draws on Canvas. The setter
and synchronous paint take a mean of 4.56 ms over the five samples' means
(standard deviation 0.03 ms). Per-turn p50/p95/p99 are 4.54/4.73/5.04 ms.
Paced frame intervals are 16.7 ms at all three percentiles. A separate
instrumented turn sorts one panel, projects 50,000 points plus 83 box
guides, and traces 50,000 discs. The other panel only composites cached
pixels. Source columns are 2.4 MB.
CDP backing storage rises by 10.72 MB over the empty page, stays unchanged
through 600 further turns, and returns within 7.1 kB of baseline after
destruction and two idle frames. JavaScript heap rises about 3.87 MB.
Canvas pixel storage is separate (about 1.80 MB of panel rasters plus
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
20,000 points or 10,000 surface cells (200 x 200 and up among the grids
tested), and below that on a canvas (SVG for small surfaces).
`herceg-cpu` is the baseline with WebGL2 unavailable. It refuses surfaces
over 250,000 grid points, including the 1001 x 1001 grid below.
`rotate` timings end with the next frame's script. "WebGL done" times the
same turns, in a second run, until the GPU has
finished drawing them. Herceg's WebGL turns take ~0.2–0.4 ms to the frame
and ~3.4–4.3 ms until drawn. The million-cell surface's 4.3 ms is the
GPU's own clock: a turn takes ~4.4 ms until drawn over the first 20 or so
frames, then ~1.0 ms from there on, and the scenario measures ten frames.
Plotly's times are close together
for most charts (~63 ms both ways at a million cells). Its million-point
scatter takes ~34 ms to the frame, varying widely, and ~68 ms until drawn.
`orbit` turns the camera
a step every frame with the display's refresh on (60 Hz) and reports the
intervals between frames, which include the GPU's work. Memory is the
retained heap after mounting, the median of mounts repeated in one page,
then a first mount in a fresh page counted in full. Plotly's million-cell
surface keeps ~1.4 MB of heap on later mounts but 343 MB on the first,
with ~392 MB of renderer growth and ~348 MB of GPU memory (~300 MB WebGL).
After the first chart was destroyed, about 340 MB remained in the page's
typed-array pool. Mounting the same chart again added no measurable backing
storage. Herceg's keeps ~0.5 MB on later mounts and ~1.9 MB on the first,
with ~27 MB of renderer growth and ~73 MB of GPU memory (~63 MB WebGL).
Herceg's benchmark adapter gives surfaces a matrix table (`fromMatrix`), x
and y once each and z as the grid's heights, as Plotly takes them, so a
surface keeps no row per grid point. ECharts (through ECharts-GL) is not
included.

<!-- results:three -->
- Date: 2026-12-27, commit cf3f1b85b
- Machine: Apple M6, 12 cores, 32 GB, Darwin 27.0.0
- Browser: Chrome 159.0.8154.113 through Playwright 1.63.0 (installed Google Chrome), GPU ANGLE (Apple, ANGLE Metal Renderer: Apple M6, Unspecified Version), headed, idle frames every 18.5 ms
- Viewport 1280x1400, device pixel ratio 2
- Libraries: herceg 0.1.0 (cf3f1b85b), herceg-cpu 0.1.0 (cf3f1b85b), plotly 4.1.2
- Renderers (normal / large config): herceg: auto (svg below 4,000 drawn points, canvas above; 3D charts on WebGL from 20,000 points or 10,000 surface cells) / auto; herceg-cpu: auto without WebGL2 (svg below 4,000 drawn points, canvas above) / auto without WebGL2; plotly: svg / webgl (scattergl)

| Scenario (ms, median ± MAD) | herceg | herceg-cpu | plotly |
| --- | ---: | ---: | ---: |
| scatter3d-10k-init (10,000 points in 3D) | 2.54 ± 0.41 | 2.36 ± 0.18 | 27.9 ± 0.66 |
| surface-100-init (100 x 100 grid surface) | 9.60 ± 1.11 | 10.2 ± 0.72 | 33.5 ± 0.67 |
| surface-317-init (317 x 317 grid surface (99,856 cells)) | 10.1 ± 0.75 | 90.8 ± 2.68 | 57.1 ± 0.58 |
| surface-1001-init (1001 x 1001 grid surface (1,000,000 cells)) | 79.3 ± 0.36 | error | 335 ± 6.77 |

| Scenario (ms, median ± MAD) | herceg | herceg-cpu | plotly |
| --- | ---: | ---: | ---: |
| rotate-scatter3d-10k (10,000 points in 3D) | 1.23 ± 0.11 | 1.26 ± 0.12 | 3.60 ± 0.14; WebGL done 3.64 ± 0.15 |
| rotate-scatter3d-100k (100,000 points in 3D) | 0.28 ± 0.10; WebGL done 3.84 ± 0.07 | 11.1 ± 1.28 | 9.71 ± 0.16; WebGL done 9.84 ± 0.24 |
| rotate-scatter3d-1m (1,000,000 points in 3D) | 0.37 ± 0.08; WebGL done 4.15 ± 0.56 | 183 ± 1.12 | 34.4 ± 33.1; WebGL done 67.8 ± 1.21 |
| rotate-surface-50 (50 x 50 grid surface) | 2.26 ± 0.25 | 2.22 ± 0.21 | 3.04 ± 0.19; WebGL done 3.18 ± 0.17 |
| rotate-surface-200 (200 x 200 grid surface) | 0.22 ± 0.07; WebGL done 3.38 ± 0.06 | 23.0 ± 0.70 | 5.47 ± 0.33; WebGL done 5.55 ± 0.26 |
| rotate-surface-317 (317 x 317 grid surface (99,856 cells)) | 0.21 ± 0.06; WebGL done 3.44 ± 0.07 | 85.1 ± 0.59 | 9.37 ± 0.31; WebGL done 9.39 ± 0.32 |
| rotate-surface-1001 (1001 x 1001 grid surface (1,000,000 cells)) | 0.34 ± 0.08; WebGL done 4.32 ± 0.08 | error | 63.2 ± 1.18; WebGL done 63.1 ± 1.43 |

| Frame interval (ms, median) | herceg | herceg-cpu | plotly |
| --- | ---: | ---: | ---: |
| orbit-surface-317 (317 x 317 grid surface (99,856 cells), turned every frame) | 16.7 (p95 16.8), 0 of 60 late | 66.7 (p95 83.4), 60 of 60 late | 16.7 (p95 17.8), 0 of 60 late |
| orbit-surface-1001 (1001 x 1001 grid surface (1,000,000 cells), turned every frame) | 16.7 (p95 16.7), 0 of 60 late | error | 66.7 (p95 67.0), 60 of 60 late |

| Scenario | herceg | herceg-cpu | plotly |
| --- | ---: | ---: | ---: |
| memory-surface-1001 (1001 x 1001 grid surface (1,000,000 cells); source 8.0 MB) | 0.5 MB heap, 5.1 MB canvas, 51 nodes | error | 1.4 MB heap, 4.6 MB canvas, 78 nodes |

| First mount in a fresh page (heap; renderer footprint, median ± MAD; GPU memory attributed to the page; GPU process footprint, median ± MAD) | herceg | herceg-cpu | plotly |
| --- | ---: | ---: | ---: |
| memory-surface-1001 (1001 x 1001 grid surface (1,000,000 cells); source 8.0 MB) | 1.9 MB heap, 27 ± 0.4 MB renderer, 73 MB GPU (WebGL 63, canvas 9.6, tiles 0.2); GPU process 116 ± 1.6 MB | error | 343 MB heap, 392 ± 0.1 MB renderer, 348 MB GPU (WebGL 300, canvas 34, tiles 15); GPU process 376 ± 4.3 MB |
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
| 5,000 / 20,000 | force | 0.37 s | 17 / 45 / 45 ms | 2.5 MB (2.7 MB) | 2.5 / 4.5 ms | 1.8 ms | 2.0 ms | 0.0 / 0.2 ms |
| 5,000 / 20,000 | force, SVG | 0.44 s | 17 / 72 / 74 ms | 2.9 MB (2.7 MB) | 13.2 / 19.4 ms | 14.3 ms | 12.5 ms | 0.0 / 0.3 ms |
| 5,000 / 20,000 | circular | 0.03 s | 24 ms (one frame) | 2.2 MB (2.7 MB) | 2.1 / 6.3 ms | 1.9 ms | 2.4 ms | 0.1 / 0.5 ms |
| 5,000 / 20,000 | layered | 0.13 s | 16.7 / 24.3 / 24.3 ms | 7.3 MB (2.7 MB) | 13.5 / 27.6 ms | 14.0 ms | 11.8 ms | 0.0 / 36 ms |
| 50,000 / 200,000 | force | 2.4 s | 16 / 65 / 84 ms | 18.3 MB (6.2 MB) | 42.1 / 55.4 ms | 21.2 ms | 41.5 ms | 0.0 / 66 ms |
| 50,000 / 200,000 | circular | 0.11 s | 105 ms (one frame) | 17.8 MB (6.2 MB) | 19.8 / 51.9 ms | 18.7 ms | 22.9 ms | 0.5 / 3.3 ms |
| 50,000 / 200,000 | layered | 1.02 s | 16.7 / 24.7 / 84.4 ms | 22.0 MB (6.1 MB) | 47.1 / 86.6 ms | 24.6 ms | 46.7 ms | 0.0 / 94 ms |

- The force rows' times to lay out and frame gaps are of 2026-12-28
  (medians of three runs, of two at 50,000 nodes, on a machine shared with
  other work; gaps recorded in whole milliseconds). Their sizes are nodes
  and input rows: some rows repeat a pair, so 20,000 rows make 18,637 links
  and 200,000 make 185,849. A force layout of 5,000 nodes takes about 20
  frames, so its 95th percentile is about the longest.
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
  several times what it takes on a busy machine, and work of tens of
  milliseconds much less so (see [Environment](#environment)).
- `benchmarks/results/grid.json` holds columns for `@herceg/vue/grid` and
  `@herceg/svelte/grid` too, which the tables leave out. Over the suite's
  90 timings the median ratio to React's is 1.01 for both, and four in
  five lie between ~0.85 and ~1.2.

<!-- results:grid -->
- Date: 2026-12-27, commit cf3f1b85b
- Machine: Apple M6, 12 cores, 32 GB, Darwin 27.0.0
- Browser: Chrome 159.0.8154.113, GPU ANGLE (Apple, ANGLE Metal Renderer: Apple M6, Unspecified Version), headed, viewport 1280x720, device pixel ratio 1
- Libraries: herceg 0.1.0 (cf3f1b85b); herceg-react 0.1.0 (cf3f1b85b) (react 19.3.0, react-dom 19.3.0); tanstack-table 9.2.8 (@tanstack/react-virtual 3.14.13, react 19.3.0, react-dom 19.3.0); ag-grid 36.2.0; glide 6.0.4-alpha24 (react 19.3.0, react-dom 19.3.0)
- herceg: DOM rows and cells written through field displays (10 rows and 2 columns of overscan); sort native (row view); filter native (row view, expression)
- herceg-react: DOM rows and cells written through field displays, mounted through @herceg/react/grid (React 19); framework cells scenarios: React cells through portals; sort native (row view); filter native (row view, expression)
- tanstack-table: DOM table, React 19 (TanStack Virtual rows with 10 overscan, columns with 3); cells scenarios: React cells; sort native (sorted row model); filter native (filtered row model)
- ag-grid: DOM rows and cells (rowBuffer 10, column virtualization), Quartz theme; cells scenarios: cellRenderer components; sort native (comparator keeping missing values last, delta sort); filter native number filter; external filter for category membership
- glide: Canvas 2D, React 19 (pixel scrolling, no row markers); cells scenarios: bubble and URI cells, custom cells; sort external: adapter code (typed-array index sort, merge on append); filter external: adapter code (typed-array scan)

| Mount (ms, median ± MAD) | herceg | herceg-react | tanstack-table | ag-grid | glide |
| --- | ---: | ---: | ---: | ---: | ---: |
| 10k x 20: from native input | 11.2 ± 2.71 | 18.4 ± 0.90 | 11.6 ± 0.75 | 13.2 ± 0.17 | 8.73 ± 0.37 (3 frames) |
| 10k x 20: from the columns, conversion included | 13.2 ± 4.55 | 18.4 ± 0.98 | 17.7 ± 1.17 | 17.0 ± 0.19 | 9.01 ± 0.63 |
| 10k x 20: conversion alone | 0.12 ± 0.05 | 0.17 ± 0.02 | 6.36 ± 0.47 | 3.74 ± 0.06 | 0.01 ± 0.00 |
| 10k x 20: destroy | 0.91 ± 0.16 | 1.20 ± 0.08 | 0.78 ± 0.07 | 1.15 ± 0.03 | 0.46 ± 0.03 |
| 100k x 20: from native input | 16.4 ± 1.69 | 17.3 ± 1.09 | 39.8 ± 1.15 | 34.6 ± 0.48 | 8.26 ± 3.64 (3 frames) |
| 100k x 20: from the columns, conversion included | 16.8 ± 1.99 | 17.4 ± 1.42 | 77.4 ± 1.26 | 71.1 ± 0.38 | 8.22 ± 1.27 |
| 100k x 20: conversion alone | 0.37 ± 0.09 | 0.39 ± 0.04 | 37.9 ± 0.44 | 36.7 ± 0.25 | 0.01 ± 0.00 |
| 100k x 20: destroy | 1.10 ± 0.08 | 1.10 ± 0.09 | 0.45 ± 0.01 | 1.20 ± 0.02 | 0.41 ± 0.11 |
| 1M x 20: from native input | 10.7 ± 1.73 | 10.8 ± 0.64 | 404 ± 49.9 | 299 ± 0.08 | 7.58 ± 1.31 (3 frames) |
| 1M x 20: from the columns, conversion included | 14.0 ± 2.75 | 13.4 ± 1.05 | 1125 ± 46.8 | 677 ± 2.33 | 9.52 ± 5.58 |
| 1M x 20: conversion alone | 1.82 ± 0.40 | 1.59 ± 0.22 | 670 ± 2.66 | 379 ± 1.63 | 0.00 ± 0.00 |
| 1M x 20: destroy | 0.81 ± 0.14 | 0.81 ± 0.02 | 0.91 ± 0.00 | 1.71 ± 0.06 | 0.40 ± 0.08 |
| 1M x 100: from native input | 7.12 ± 0.09 | 8.97 ± 0.00 | error [1] | error [2] | 7.95 ± 0.53 (3 frames) |
| 1M x 100: from the columns, conversion included | 11.2 ± 0.15 | 14.7 ± 0.22 | error [1] | error [2] | 9.20 ± 4.38 |
| 1M x 100: conversion alone | 4.06 ± 0.00 | 5.72 ± 0.00 | error [1] | error [2] | 0.03 ± 0.00 |
| 1M x 100: destroy | 0.59 ± 0.02 | 0.73 ± 0.00 | error [1] | error [2] | 0.39 ± 0.09 |

| Scroll a step to its correct frame (ms) | herceg | herceg-react | tanstack-table | ag-grid | glide |
| --- | ---: | ---: | ---: | ---: | ---: |
| 10k x 20: a screen down | 3.28 ± 0.20 | 3.62 ± 0.16 | 3.70 ± 0.23 | 3.96 ± 0.24 | 0.68 ± 0.07 (2 frames) |
| 10k x 20: three columns across | 2.58 ± 0.76 | 3.07 ± 0.77 | 2.31 ± 0.26 | 2.34 ± 0.23 | 0.41 ± 0.03 (2 frames) |
| 10k x 20: both | 4.38 ± 0.34 | 4.81 ± 0.39 | 5.33 ± 0.62 | 5.45 ± 0.48 | 0.71 ± 0.09 (2 frames) |
| 10k x 20: to the last row and back | 2.37 ± 0.12 | 2.75 ± 0.12 | 3.70 ± 0.21 | 4.80 ± 0.24 | 0.62 ± 0.10 (2 frames) |
| 100k x 20: a screen down | 3.84 ± 0.14 | 3.34 ± 0.14 | 4.29 ± 0.15 | 3.68 ± 0.27 | 0.62 ± 0.07 (2 frames) |
| 100k x 20: three columns across | 2.52 ± 0.72 | 2.61 ± 0.84 | 2.47 ± 0.36 | 2.22 ± 0.27 | 0.41 ± 0.07 (2 frames) |
| 100k x 20: both | 4.82 ± 0.27 | 4.17 ± 0.25 | 5.80 ± 0.67 | 5.25 ± 0.25 | 0.64 ± 0.06 (2 frames) |
| 100k x 20: to the last row and back | 2.66 ± 0.09 | 2.33 ± 0.13 | 3.51 ± 0.31 | 4.88 ± 0.24 | 0.55 ± 0.07 (2 frames) |
| 1M x 20: a screen down | 3.40 ± 0.05 | 2.92 ± 0.05 | 4.34 ± 0.17 | 4.85 ± 0.14 | 0.81 ± 0.04 (2 frames) |
| 1M x 20: to the last row and back | 2.55 ± 0.07 | 2.22 ± 0.10 | 5.14 ± 0.18 | 7.17 ± 0.09 | 0.74 ± 0.11 (2 frames) |
| 1M x 100: a screen down | 3.50 ± 0.23 | 2.97 ± 0.05 | error [3] | 6.82 ± 0.12 | 0.78 ± 0.13 (2 frames) |
| 1M x 100: to the last row and back | 2.54 ± 0.05 | 2.22 ± 0.09 | error [4] | 8.68 ± 0.12 | 0.73 ± 0.10 (2 frames) |

| Continuous scrolling for 3 s with vsync (frame interval p50 / p95 / p99 ms; dropped frames; incomplete frames) | herceg | herceg-react | tanstack-table | ag-grid | glide |
| --- | ---: | ---: | ---: | ---: | ---: |
| 10k x 20: down, offset set every frame | 16.7 / 17.4 / 18.5; 0 dropped; 0 of 180.5 incomplete | 16.7 / 17.6 / 18.4; 0 dropped; 0 of 180 incomplete | 16.7 / 17.7 / 18.2; 0 dropped; 0 of 180.5 incomplete | 16.7 / 17.5 / 18.5; 0 dropped; 0 of 180.5 incomplete | 16.7 / 17.5 / 18.4; 0 dropped; 179 of 180 incomplete |
| 10k x 20: down and across, offset set every frame | 16.7 / 17.9 / 18.4; 0 dropped; 0 of 180 incomplete | 16.7 / 17.5 / 18.4; 0 dropped; 0 of 180.5 incomplete | 16.7 / 17.8 / 18.6; 0.5 dropped; 0 of 179.5 incomplete | 16.7 / 18.0 / 18.5; 0 dropped; 0 of 181 incomplete | 16.7 / 17.8 / 18.4; 0 dropped; 179.5 of 180.5 incomplete |
| 10k x 20: down, browser wheel events | 16.7 / 18.1 / 18.6; 0 dropped; 0 of 180.5 incomplete; 167.5 wheel events, 8.5k px | 16.7 / 18.2 / 18.5; 0 dropped; 0 of 181 incomplete; 170 wheel events, 8.6k px | 16.7 / 18.2 / 18.6; 0.5 dropped; 0 of 180 incomplete; 170 wheel events, 8.6k px | 16.7 / 18.3 / 33.3; 5.5 dropped; 0 of 174.5 incomplete; 155 wheel events, 8.3k px | 16.7 / 17.9 / 18.5; 0 dropped; 118.5 of 181 incomplete; 173.5 wheel events, 8.7k px |
| 100k x 20: down, offset set every frame | 16.7 / 18.2 / 18.6; 0 dropped; 0 of 180.5 incomplete | 16.7 / 17.7 / 18.6; 0 dropped; 0 of 180 incomplete | 16.7 / 17.9 / 18.4; 0 dropped; 0 of 180 incomplete | 16.7 / 18.1 / 18.3; 0 dropped; 0 of 180.5 incomplete | 16.7 / 17.8 / 18.3; 0 dropped; 180 of 181 incomplete |
| 100k x 20: down and across, offset set every frame | 16.7 / 17.9 / 18.6; 0 dropped; 0 of 180 incomplete | 16.7 / 18.0 / 18.5; 0 dropped; 0 of 180.5 incomplete | 16.7 / 18.1 / 18.5; 0 dropped; 0 of 180.5 incomplete | 16.7 / 17.9 / 18.5; 0 dropped; 0 of 180 incomplete | 16.7 / 17.8 / 18.5; 0 dropped; 179.5 of 180.5 incomplete |
| 100k x 20: down, browser wheel events | 16.7 / 17.9 / 18.6; 0 dropped; 0 of 180.5 incomplete; 169 wheel events, 8.5k px | 16.7 / 18.1 / 18.6; 0.5 dropped; 0 of 180.5 incomplete; 167.5 wheel events, 8.5k px | 16.7 / 18.2 / 18.6; 0 dropped; 0 of 181 incomplete; 169.5 wheel events, 8.6k px | 16.7 / 18.3 / 33.3; 6 dropped; 0 of 174.5 incomplete; 153 wheel events, 8.4k px | 16.7 / 17.6 / 18.5; 0 dropped; 117 of 180.5 incomplete; 171.5 wheel events, 8.6k px |

| Sort and filter to the correct frame (ms; time inside the call) | herceg | herceg-react | tanstack-table | ag-grid | glide |
| --- | ---: | ---: | ---: | ---: | ---: |
| 10k x 20: sort a number ascending | 8.65 ± 2.76; 0.06 in call | 7.48 ± 1.89; 0.06 in call | 11.8 ± 1.14; 8.31 in call | 11.0 ± 0.95; 8.00 in call | 7.74 ± 2.87; 6.94 in call |
| 10k x 20: sort a number descending | 8.41 ± 2.28; 0.06 in call | 9.02 ± 2.58; 0.07 in call | 11.1 ± 0.76; 7.87 in call | 11.1 ± 0.61; 8.10 in call | 7.01 ± 3.78; 6.18 in call |
| 10k x 20: sort by category, then number | 9.88 ± 1.67; 0.05 in call | 9.65 ± 2.22; 0.06 in call | 13.1 ± 0.91; 10.0 in call | 13.1 ± 0.77; 9.97 in call | 9.79 ± 4.19; 9.02 in call |
| 10k x 20: number range, ~1% kept | 8.89 ± 1.95; 0.09 in call | 5.29 ± 2.00; 0.07 in call | 7.48 ± 0.59; 2.93 in call | 8.40 ± 1.52; 4.22 in call | 4.91 ± 0.19; 3.29 in call |
| 10k x 20: number range, ~50% kept | 7.63 ± 2.79; 0.10 in call | 8.43 ± 1.98; 0.11 in call | 5.78 ± 2.14; 2.92 in call | 7.12 ± 2.24; 4.17 in call | 5.30 ± 0.76; 3.22 in call |
| 10k x 20: number range, ~99% kept | 4.67 ± 0.53; 0.09 in call | 4.76 ± 0.38; 0.09 in call | 3.62 ± 1.34; 2.42 in call | 9.39 ± 1.88; 6.12 in call | 4.80 ± 0.25; 3.23 in call |
| 10k x 20: category membership, ~1% kept | 7.01 ± 1.82; 0.11 in call | 4.49 ± 1.69; 0.10 in call | 6.61 ± 1.43; 2.72 in call | 7.37 ± 1.06; 3.98 in call | 4.82 ± 0.71; 3.20 in call |
| 10k x 20: category membership, ~50% kept | 8.78 ± 2.55; 0.24 in call | 8.55 ± 2.22; 0.21 in call | 8.91 ± 3.37; 3.57 in call | 7.16 ± 1.91; 3.80 in call | 10.6 ± 1.13; 9.10 in call |
| 10k x 20: category membership, ~99% kept | 5.04 ± 0.60; 0.54 in call | 3.91 ± 1.95; 0.35 in call | 5.19 ± 2.23; 2.94 in call | 7.02 ± 2.40; 4.36 in call | 16.8 ± 2.77; 15.9 in call |
| 100k x 20: sort a number ascending | 19.3 ± 1.59; 0.04 in call | 19.2 ± 1.19; 0.04 in call | 75.5 ± 0.59; 72.6 in call | 78.5 ± 1.11; 75.6 in call | 19.5 ± 1.64; 19.3 in call |
| 100k x 20: sort a number descending | 18.2 ± 0.71; 0.05 in call | 17.8 ± 0.52; 0.05 in call | 75.6 ± 0.81; 72.8 in call | 79.0 ± 0.89; 76.1 in call | 19.2 ± 1.86; 19.0 in call |
| 100k x 20: sort by category, then number | 27.2 ± 1.59; 0.05 in call | 27.7 ± 1.74; 0.05 in call | 87.4 ± 0.56; 84.8 in call | 78.0 ± 0.76; 75.2 in call | 24.3 ± 0.17; 24.1 in call |
| 100k x 20: number range, ~1% kept | 7.17 ± 2.22; 0.07 in call | 7.33 ± 2.16; 0.08 in call | 9.08 ± 0.43; 6.34 in call | 11.9 ± 0.35; 9.05 in call | 4.06 ± 1.20; 2.88 in call |
| 100k x 20: number range, ~50% kept | 10.3 ± 1.50; 0.11 in call | 9.48 ± 2.28; 0.11 in call | 11.1 ± 0.46; 9.20 in call | 12.7 ± 0.25; 10.9 in call | 6.42 ± 0.78; 4.94 in call |
| 100k x 20: number range, ~99% kept | 4.66 ± 2.46; 0.08 in call | 4.58 ± 2.77; 0.07 in call | 8.79 ± 0.48; 8.10 in call | 10.2 ± 0.29; 9.38 in call | 5.87 ± 0.26; 4.30 in call |
| 100k x 20: category membership, ~1% kept | 7.27 ± 2.34; 0.09 in call | 6.60 ± 2.31; 0.10 in call | 10.5 ± 0.45; 7.57 in call | 10.7 ± 0.65; 8.14 in call | 5.35 ± 0.43; 3.85 in call |
| 100k x 20: category membership, ~50% kept | 8.81 ± 3.37; 0.16 in call | 9.87 ± 3.01; 0.19 in call | 11.5 ± 0.44; 9.90 in call | 10.6 ± 0.86; 9.00 in call | 7.63 ± 3.75; 6.52 in call |
| 100k x 20: category membership, ~99% kept | 4.07 ± 2.02; 0.19 in call | 7.61 ± 1.61; 0.53 in call | 9.86 ± 0.45; 9.18 in call | 8.49 ± 1.59; 7.66 in call | 5.74 ± 1.47; 5.40 in call |
| 1M x 20: sort a number descending | 160 ± 1.15; 0.07 in call | 160 ± 0.25; 0.07 in call | 1464 ± 1.03; 1458 in call | 1493 ± 4.97; 1487 in call | 163 ± 4.12; 163 in call |
| 1M x 20: number range, ~50% kept | 7.45 ± 2.28; 0.08 in call | 6.88 ± 1.99; 0.10 in call | 97.1 ± 2.36; 95.3 in call | 82.7 ± 0.20; 80.9 in call | 8.97 ± 0.51; 8.61 in call |
| 1M x 100: sort a number descending | 164 ± 1.17; 0.07 in call | 163 ± 0.13; 0.06 in call | error [5] | 1961 ± 7.45; 1955 in call | 165 ± 0.38; 164 in call |
| 1M x 100: number range, ~50% kept | 9.34 ± 2.27; 0.09 in call | 9.31 ± 3.01; 0.10 in call | error [6] | 297 ± 5.61; 293 in call | 10.4 ± 0.14; 9.97 in call |

| Select rows, sorted (ms to the correct frame) | herceg | herceg-react | tanstack-table | ag-grid | glide |
| --- | ---: | ---: | ---: | ---: | ---: |
| 10k x 20: one row | 3.90 ± 0.43 | 4.03 ± 0.36 | 4.42 ± 2.05 | 3.84 ± 2.14 | 1.26 ± 0.26 |
| 10k x 20: half the rows in display order | 8.42 ± 0.93 | 4.64 ± 0.51 | 4.04 ± 1.85 | 7.80 ± 0.84 | 3.92 ± 0.46 |
| 10k x 20: read the selection back | 0.76 ± 0.15 | 0.44 ± 0.02 | 0.95 ± 0.39 | 0.18 ± 0.00 | 0.62 ± 0.06 |
| 100k x 20: one row | 2.79 ± 0.79 | 4.00 ± 0.35 | 1.38 ± 0.05 | 1.56 ± 0.19 | 4.05 ± 0.27 |
| 100k x 20: half the rows in display order | 6.63 ± 2.38 | 5.40 ± 2.83 | 7.84 ± 0.30 | 19.8 ± 0.75 | 3.93 ± 0.59 |
| 100k x 20: read the selection back | 3.19 ± 1.26 | 2.96 ± 1.03 | 4.39 ± 0.13 | 1.59 ± 0.03 | 4.54 ± 0.89 |

| Streaming: ticks offered at 10 Hz for 5 s with vsync (tick to correct frame p50 / p95 ms, first tick; time in call; dropped frames; ticks delivered of those offered) | herceg | herceg-react | tanstack-table | ag-grid | glide |
| --- | ---: | ---: | ---: | ---: | ---: |
| 10k x 20: append 1,000 rows | 10.9 / 18.5 (first 14.5); 0.57 in call; 0 dropped; 50/50 delivered | 9.54 / 17.2 (first 20.0); 0.57 in call; 0 dropped; 50/50 delivered | 28.0 / 37.7 (first 7.00); 27.3 in call; 2.5 dropped; 50/50 delivered | 13.1 / 19.2 (first 8.56); 8.90 in call; 0 dropped; 50/50 delivered | 6.37 / 16.3 (first 16.4); 2.41 in call; 0 dropped; 50/50 delivered |
| 10k x 20: append 1,000 rows, sorted | 12.2 / 22.5 (first 11.7); 2.52 in call; 0 dropped; 50/50 delivered | 12.2 / 20.9 (first 18.7); 2.53 in call; 0 dropped; 50/50 delivered | 40.2 / 68.2 (first 12.4); 39.3 in call; 36 dropped; 50/50 delivered | 27.3 / 39.5 (first 16.3); 25.4 in call; 4 dropped; 50/50 delivered | 7.30 / 15.1 (first 15.5); 4.96 in call; 0 dropped; 50/50 delivered |
| 10k x 20: append 1,000, evict 1,000 | 21.3 / 36.0 (first 20.1); 0.61 in call; 1 dropped; 50/50 delivered | 22.2 / 41.7 (first 25.1); 0.63 in call; 1.5 dropped; 50/50 delivered | 20.9 / 35.0 (first 16.1); 17.9 in call; 0 dropped; 50/50 delivered | 20.9 / 35.8 (first 17.1); 17.4 in call; 0 dropped; 50/50 delivered | 6.79 / 13.4 (first 16.3); 2.90 in call; 0 dropped; 50/50 delivered |
| 10k x 20: append 1,000, evict 1,000, sorted | 16.9 / 29.7 (first 13.2); 1.71 in call; 0 dropped; 50/50 delivered | 15.9 / 26.4 (first 20.6); 1.52 in call; 0 dropped; 50/50 delivered | 28.3 / 35.0 (first 17.5); 27.1 in call; 0.5 dropped; 50/50 delivered | 19.7 / 31.7 (first 8.19); 17.0 in call; 0 dropped; 50/50 delivered | 8.10 / 15.9 (first 17.8); 4.56 in call; 0 dropped; 50/50 delivered |
| 10k x 20: change 100 rows, display field | 11.5 / 20.7 (first 17.6); 0.27 in call; 0 dropped; 50/50 delivered | 10.8 / 19.4 (first 21.7); 0.27 in call; 0 dropped; 50/50 delivered | 15.5 / 18.9 (first 12.9); 12.8 in call; 0 dropped; 50/50 delivered | 13.5 / 20.8 (first 10.9); 4.58 in call; 0 dropped; 50/50 delivered | 5.80 / 15.2 (first 14.2); 0.31 in call; 0 dropped; 50/50 delivered |
| 10k x 20: change 100 rows, sort key | 21.6 / 36.9 (first 18.1); 0.82 in call; 0 dropped; 50/50 delivered | 21.4 / 34.0 (first 25.0); 0.81 in call; 0 dropped; 50/50 delivered | 26.6 / 35.7 (first 17.0); 24.9 in call; 1 dropped; 50/50 delivered | 19.5 / 32.7 (first 10.1); 16.7 in call; 0 dropped; 50/50 delivered | 6.82 / 14.4 (first 16.9); 5.44 in call; 0 dropped; 50/50 delivered |
| 10k x 20: change 100 rows, filtered field | 16.9 / 33.9 (first 20.8); 0.44 in call; 0 dropped; 50/50 delivered | 17.3 / 33.1 (first 23.9); 0.51 in call; 0 dropped; 50/50 delivered | 22.8 / 27.5 (first 9.83); 19.6 in call; 0 dropped; 50/50 delivered | 18.3 / 29.4 (first 19.1); 13.7 in call; 0.5 dropped; 50/50 delivered | 7.16 / 17.2 (first 17.4); 4.24 in call; 0 dropped; 50/50 delivered |
| 100k x 20: append 1,000 rows | 9.49 / 19.5 (first 17.2); 0.61 in call; 0 dropped; 50/50 delivered | 9.82 / 18.5 (first 20.1); 0.61 in call; 0 dropped; 50/50 delivered | 37.9 / 44.2 (first 35.4); 37.4 in call; 19 dropped; 50/50 delivered | 21.8 / 25.4 (first 15.1); 19.4 in call; 0.5 dropped; 50/50 delivered | 6.99 / 15.8 (first 16.5); 2.39 in call; 0 dropped; 50/50 delivered |
| 100k x 20: append 1,000 rows, sorted | 12.4 / 19.8 (first 6.57); 5.18 in call; 0 dropped; 50/50 delivered | 9.90 / 20.1 (first 17.7); 5.44 in call; 0 dropped; 50/50 delivered | 162 / 197 (first 155); 161 in call; 193 dropped; 24.5/50 delivered; 51.2 ms to drain | 41.4 / 49.6 (first 33.7); 40.4 in call; 23.5 dropped; 50/50 delivered | 11.1 / 15.0 (first 17.8); 9.49 in call; 0 dropped; 50/50 delivered |
| 100k x 20: append 1,000, evict 1,000 | 18.2 / 36.6 (first 21.5); 0.63 in call; 1 dropped; 50/50 delivered | 21.3 / 36.4 (first 27.0); 0.65 in call; 0 dropped; 50/50 delivered | 34.7 / 39.0 (first 39.4); 32.7 in call; 6.5 dropped; 50/50 delivered | 22.7 / 36.9 (first 13.8); 20.4 in call; 0 dropped; 50/50 delivered | 6.23 / 15.8 (first 14.4); 2.83 in call; 0 dropped; 50/50 delivered |
| 100k x 20: append 1,000, evict 1,000, sorted | 12.0 / 20.9 (first 5.22); 4.95 in call; 0 dropped; 50/50 delivered | 11.0 / 25.5 (first 8.80); 4.98 in call; 0 dropped; 50/50 delivered | 144 / 153 (first 154); 144 in call; 166.5 dropped; 25/50 delivered | 34.2 / 37.2 (first 34.2); 33.0 in call; 4.5 dropped; 50/50 delivered | 15.8 / 18.3 (first 10.4); 15.0 in call; 0 dropped; 50/50 delivered |
| 100k x 20: change 100 rows, display field | 9.99 / 20.9 (first 20.1); 0.27 in call; 0 dropped; 50/50 delivered | 11.2 / 19.5 (first 20.3); 0.28 in call; 0.5 dropped; 50/50 delivered | 31.6 / 34.4 (first 35.1); 30.9 in call; 2.5 dropped; 50/50 delivered | 20.6 / 23.3 (first 15.3); 17.9 in call; 0.5 dropped; 50/50 delivered | 6.60 / 16.9 (first 14.5); 0.30 in call; 0 dropped; 50/50 delivered |
| 100k x 20: change 100 rows, sort key | 19.7 / 36.5 (first 13.1); 4.20 in call; 0 dropped; 50/50 delivered | 18.7 / 32.7 (first 20.2); 3.91 in call; 0 dropped; 50/50 delivered | 144 / 154 (first 148); 141 in call; 156 dropped; 25/50 delivered | 36.6 / 39.6 (first 36.4); 35.3 in call; 8.5 dropped; 50/50 delivered | 21.4 / 24.1 (first 16.7); 20.8 in call; 0 dropped; 50/50 delivered |
| 100k x 20: change 100 rows, filtered field | 20.5 / 33.9 (first 11.4); 1.02 in call; 0 dropped; 50/50 delivered | 17.8 / 34.4 (first 25.0); 1.09 in call; 0 dropped; 50/50 delivered | 39.3 / 45.2 (first 46.5); 37.5 in call; 24.5 dropped; 50/50 delivered | 24.4 / 39.5 (first 15.7); 23.0 in call; 2 dropped; 50/50 delivered | 15.0 / 17.6 (first 17.5); 14.1 in call; 0 dropped; 50/50 delivered |
| 1M x 20: append 1,000 rows, sorted | 28.0 / 31.4 (first 14.7); 27.1 in call; 1 dropped; 50/50 delivered | 27.6 / 31.9 (first 14.1); 26.8 in call; 0 dropped; 50/50 delivered | 2449 / 2449 (first 2522); 2448 in call; 295 dropped; 2/50 delivered; 64.5 ms to drain | 469 / 481 (first 479); 468 in call; 264 dropped; 10/50 delivered | 30.6 / 35.4 (first 16.2); 30.1 in call; 1 dropped; 50/50 delivered |
| 1M x 100: append 1,000 rows, sorted | 29.3 / 33.1 (first 39.9); 28.4 in call; 0 dropped; 50/50 delivered | 29.3 / 33.7 (first 40.8); 28.4 in call; 0 dropped; 50/50 delivered | error [7] | error [8] | 31.0 / 36.2 (first 41.5); 30.6 in call; 3 dropped; 50/50 delivered |

| Memory with the grid mounted (retained heap, and growth of the reserved heap while mounting; native input; DOM nodes; canvas) | herceg | herceg-react | tanstack-table | ag-grid | glide |
| --- | ---: | ---: | ---: | ---: | ---: |
| 10k x 20: mounted | 2.7 MB (reserved +6.2); input 0.0 MB; 474 nodes | 2.8 MB (reserved +6.2); input 0.0 MB; 475 nodes | 8.5 MB (reserved +17); input 6.2 MB; 500 nodes | 7.8 MB (reserved +15); input 6.2 MB; 744 nodes | 1.5 MB (reserved +3.1); input 0.0 MB; 12 nodes; canvas 3.0 MB |
| 100k x 20: mounted | 2.7 MB (reserved +6.2); input 0.0 MB; 474 nodes | 2.8 MB (reserved +6.5); input 0.0 MB; 475 nodes | 55 MB (reserved +103); input 62 MB; 500 nodes | 28 MB (reserved +55); input 62 MB; 744 nodes | 1.5 MB (reserved +3.1); input 0.0 MB; 12 nodes; canvas 3.0 MB |
| 1M x 20: mounted | 2.7 MB (reserved +6.7); input 0.0 MB; 474 nodes | 2.8 MB (reserved +6.7); input 0.0 MB; 475 nodes | 516 MB (reserved +789); input 621 MB; 500 nodes | 225 MB (reserved +320); input 621 MB; 744 nodes | 1.5 MB (reserved +3.3); input 0.0 MB; 17 nodes; canvas 3.0 MB |
| 1M x 100: mounted | 2.8 MB (reserved +7.2); input 0.1 MB; 474 nodes | 2.9 MB (reserved +8.3); input 0.1 MB; 475 nodes | error [9] | error [10] | 1.5 MB (reserved +3.3); input 0.0 MB; 17 nodes; canvas 3.0 MB |

| Process memory from mounting the grid (renderer footprint, median ± MAD; GPU memory Chrome attributes to the page; GPU process footprint, median ± MAD) | herceg | herceg-react | tanstack-table | ag-grid | glide |
| --- | ---: | ---: | ---: | ---: | ---: |
| 10k x 20: mounted | 11 ± 0.1 MB renderer, 13 MB GPU; GPU process 8.0 ± 3.4 MB | 12 ± 0.1 MB renderer, 13 MB GPU; GPU process 12 ± 0.4 MB | 18 ± 0.3 MB renderer, 13 MB GPU; GPU process 9.6 ± 0.4 MB | 17 ± 0.3 MB renderer, 13 MB GPU; GPU process 15 ± 0.7 MB | 5.3 ± 0.0 MB renderer, 3.0 MB GPU; GPU process 0.0 ± 1.3 MB |
| 100k x 20: mounted | 11 ± 0.2 MB renderer, 13 MB GPU; GPU process 15 ± 0.8 MB | 11 ± 0.1 MB renderer, 13 MB GPU; GPU process 6.9 ± 0.8 MB | 66 ± 0.3 MB renderer, 13 MB GPU; GPU process 15 ± 2.0 MB | 39 ± 0.6 MB renderer, 13 MB GPU; GPU process 13 ± 1.1 MB | 5.5 ± 0.0 MB renderer, 3.0 MB GPU; GPU process -1.1 ± 0.1 MB |
| 1M x 20: mounted | 11 ± 0.0 MB renderer, 13 MB GPU; GPU process 19 ± 0.0 MB | 11 ± 0.0 MB renderer, 13 MB GPU; GPU process 23 ± 0.0 MB | 637 ± 0.0 MB renderer, 13 MB GPU; GPU process 51 ± 0.0 MB | 256 ± 0.0 MB renderer, 13 MB GPU; GPU process 54 ± 0.0 MB | 4.8 ± 0.0 MB renderer, 3.0 MB GPU; GPU process 6.8 ± 0.0 MB |
| 1M x 100: mounted | 9.1 ± 0.0 MB renderer, 13 MB GPU; GPU process 54 ± 0.0 MB | 10 ± 0.0 MB renderer, 13 MB GPU; GPU process 50 ± 0.0 MB | error [9] | error [10] | 4.6 ± 0.0 MB renderer, 3.0 MB GPU; GPU process 38 ± 0.0 MB |

| Heap kept 1 s after destroying the grid (after one mount / after five more); growth per mount over five more, the engine's warm-up included; kept after releasing the data too | herceg | herceg-react | tanstack-table | ag-grid | glide |
| --- | ---: | ---: | ---: | ---: | ---: |
| 10k x 20: destroy and remount | 1.1 / 1.2 MB; 0.0 MB per mount; 1.5 MB after release | 1.2 / 1.5 MB; 0.1 MB per mount; 2.0 MB after release | 1.4 / 6.8 MB; 0.0 MB per mount; 13 MB after release | 2.5 / 2.8 MB; 0.1 MB per mount; 3.4 MB after release | 2.0 / 2.3 MB; 0.0 MB per mount; 4.1 MB after release |
| 100k x 20: destroy and remount | 1.1 / 1.2 MB; 0.1 MB per mount; 1.5 MB after release | 1.2 / 1.5 MB; 0.1 MB per mount; 2.0 MB after release | 1.4 / 51 MB; 0.0 MB per mount; 113 MB after release | 2.6 / 2.8 MB; 0.1 MB per mount; 3.4 MB after release | 2.4 / 2.3 MB; 0.0 MB per mount; 18 MB after release |
| 1M x 20: destroy and remount | 1.1 / 1.2 MB; 0.1 MB per mount; 1.5 MB after release | 1.2 / 1.5 MB; 0.1 MB per mount; 2.0 MB after release | 1.2 / 494 MB; 0.0 MB per mount; 1116 MB after release | 2.4 / 2.7 MB; 0.1 MB per mount; 3.5 MB after release | 6.0 / 2.3 MB; 0.0 MB per mount; 155 MB after release |
| 1M x 100: destroy and remount | 0.9 / 1.0 MB; 0.0 MB per mount; 1.6 MB after release | 1.0 / 1.4 MB; 0.1 MB per mount; 2.0 MB after release | error [9] | error [10] | 5.8 / 2.2 MB; 0.0 MB per mount; 763 MB after release |

1. tanstack-table, grid-1m-wide-mount: page.evaluate: Target crashed 
2. ag-grid, grid-1m-wide-mount: page.evaluate: Target crashed 
3. tanstack-table, grid-1m-wide-scroll-vertical: page.evaluate: Target crashed 
4. tanstack-table, grid-1m-wide-scroll-end: page.evaluate: Target crashed 
5. tanstack-table, grid-1m-wide-sort-number-desc: page.evaluate: Target crashed 
6. tanstack-table, grid-1m-wide-filter-range-50: page.evaluate: Target crashed 
7. tanstack-table, grid-1m-wide-append-sorted: page.evaluate: Target crashed 
8. ag-grid, grid-1m-wide-append-sorted: page.evaluate: Target crashed 
9. tanstack-table, grid-1m-wide-memory: page.evaluate: Target crashed 
10. ag-grid, grid-1m-wide-memory: page.evaluate: Target crashed 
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
level of column groups). Median ± MAD in ms, from
`benchmarks/results/grid.json`:

| Headings and totals | Herceg | TanStack Table | AG Grid |
| --- | ---: | ---: | ---: |
| Mount 100k (native input) | 19.4 ± 0.8 | 43.4 ± 1.1 | 36.3 ± 0.4 |
| Mount 1M (native input) | 23.4 ± 0.5 | 453 ± 44 | 333 ± 0.9 |
| Vertical scroll step, 100k / 1M | 3.2 ± 0.1 / 2.9 ± 0.1 | 3.8 ± 0.1 / 3.1 ± 0.1 | 3.7 ± 0.2 / 4.7 ± 0.2 |
| Diagonal scroll step, 100k / 1M | 4.0 ± 0.3 / 3.9 ± 0.3 | 5.7 ± 0.8 / 7.0 ± 0.8 | 5.1 ± 0.4 / 6.6 ± 0.4 |
| Append at 10 Hz, tick to frame, 100k | 9.7 ± 3.1 | 38.2 ± 3.1; 17.5 frames dropped | 24.5 ± 1.1 |
| Rolling window at 10 Hz, 100k | 16.5 ± 6.2 | 34.0 ± 1.3; 8 frames dropped | 21.5 ± 5.2 |
| Append at 10 Hz, 1M | 8.4 ± 3.1 | 367 ± 63; 12 of 50 ticks shown | 32.2 ± 1.4 |
| Rolling window at 10 Hz, 1M | 19.5 ± 5.7 | 338 ± 33; 12 of 50 ticks shown | 30.4 ± 1.7 |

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
for the values that need them, which cells, group headers, totals, copy,
and exports write through the column's format and the page reads beside a
row's values; answer an
estimate of the length while it has no count, for a group's rows too; and refuse one window with
a sentence the grid shows while its rows are rendered. `refresh()` reads
a new snapshot without moving the view: expanded groups keep their places
and lengths until the new snapshot's windows place them. Its remote pivot
sends a pivot in the same query language and reads windows of rows by
blocks of the keys across the source kept (the first `maxKeys`, 64 by
default, with a notice of how many were left out), whose columns are all
there from the first answer, and totals the source computed over all of
them. Exports read the whole pivot from one snapshot. Named
aggregates can return labels and distinguish several values from missing
ones. Local and remote pivots describe the key and aggregate of each
generated column on the model and in click events, say how many records a
cell is of, and can ask for an aggregate without showing it. AG Grid's
server-side row model pivots on the server too, in Enterprise; no remote
pivot is benchmarked here. With `sortMode: "manual"`, local, pivot, and remote
models let the application decide a header's frozen `sortRequest` before
committing it. Local acknowledgements update headers while preserving the
supplied row order; a remote acceptance commits one query with leaf and
group sorts together. [Manual sorting](guide/grids.md#sorting-and-selecting)
is available through each framework adapter; its request/acceptance
latency has not been benchmarked separately.
The words a chart writes itself (its legend's and toolbars' names,
announcements, the start of its description) are its `messages`, texts
with places and plural forms; it brings no translations, and what each
family says about itself stays English ([A chart's own
words](guide/messages.md)). ECharts and Plotly.js provide locales to
register, chosen by one `locale` option, for their toolbars' words and
dates; ECharts' include its generated ARIA description. Highcharts takes
its words as `lang` options.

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
| Jump to every row in view loaded, ms | 70 | 88 | 163 | 68 | 90 | 170 |
| The same with `settleDelay` 0, ms | 10.9 | 32.7 | 123.6 | 6.4 | 42.1 | 127.7 |
| Requests per jump | 2 | 2 | 2 | 1 | 1 | 1 |
| Requests per second, 100 rows/s | 0.5 | 0.5 | 0.5 | 0.5 | 0.5 | 0.5 |
| Requests per second, 1,000 rows/s | 7.5 | 7.5 | 7.5 | 7.5 | 7.5 | 8.0 |
| Frames with rows not loaded, 1,000 rows/s | 0% | 0% | 0% | 29% | 42% | 95% |
| The same with `settleDelay` 0 | 0% | 0% | 0% | 0% | 4% | 69% |

- Measured in headed Chrome 159.0.8154.113 at 1280x720 with herceg 0.1.0
  and ag-grid-community 36.2.0 on the machine above. Raw results are in
  `benchmarks/results/grid-remote.json`.
- After mounting and jumping to 50 places, Herceg retains 1.1 MiB of heap
  (46 KiB in cached blocks) and 193 DOM nodes, AG Grid 3.4 MiB and 300
  nodes. Across rounds of destroying and remounting, neither grid's heap
  growth stands out from its variation (medians of −97 KiB a round for
  Herceg and 151 KiB for AG Grid, with deviations of ~350–400 KiB).

Both grids wait 50 ms for scrolling to settle. Their median jump times
are within 2 ms at 0 and 20 ms of latency, and at 100 ms Herceg takes
~8 ms less. With `settleDelay` 0, AG Grid is faster without latency (6.4
against 10.9 ms) and Herceg at 20 ms (33 against 42 ms) and 100 ms (124
against 128 ms).

The grids make similar numbers of requests per second while scrolling.
Herceg asks for the block ahead before it comes into view. At 1,000 rows
a second, no frame showed rows still loading even at 100 ms of latency.
AG Grid requests the blocks for the rows it renders and showed placeholders
in 95% of frames at that latency (69% without its debounce). On a jump,
fetching ahead costs Herceg a second request where AG Grid makes one.
Grouped queries, focus restoration and selections are not compared
(AG Grid's server-side model, which has them, is Enterprise).

### Looks

The `looks` scenarios (`benchmarks/README.md`, "Looks") color six columns
of the first screen: two threshold fills, a gradient over the extent of
the rows shown, a fill for the 100 largest values, a text color by label,
and a row condition, with black or white text by contrast. Herceg keeps
the domain and the rank itself (`encode`); the other grids show the same
looks through their styling hooks, with the domain and the rank kept by
adapter code that reads every row again only when a row leaving held an
end or one of the 100. Every frame's check compares each cell's colors.
Median ± MAD in ms, from `benchmarks/results/grid.json` (TanStack Table's
1M mount crashed its tab):

| Looks | herceg | herceg-react | tanstack-table | ag-grid | glide |
| --- | ---: | ---: | ---: | ---: | ---: |
| 100k x 20: mount from native input | 13.6 ± 2.36 | 17.4 ± 1.28 | 43.7 ± 0.46 | 35.6 ± 0.32 | 12.2 ± 0.48 |
| 100k x 20: first mount in the page | 18.6 | 19.6 | 72.3 | 79.3 | 16.0 |
| 100k x 20: vertical scroll step | 4.08 ± 0.23 | 4.07 ± 0.30 | 4.11 ± 0.13 | 3.93 ± 0.17 | 0.75 ± 0.07 |
| 100k x 20: diagonal scroll step | 4.55 ± 0.26 | 4.71 ± 0.39 | 6.02 ± 0.73 | 5.64 ± 0.36 | 0.75 ± 0.09 |
| 100k x 20: rolling append at 10 Hz, tick to frame | 24.8 ± 6.08 | 23.8 ± 7.04 | 35.5 ± 1.55 | 20.0 ± 4.99 | 8.28 ± 1.38 |
| 100k x 20: rolling append, in the call | 0.67 ± 0.09 | 0.61 ± 0.11 | 33.7 ± 0.67 | 17.6 ± 4.94 | 6.00 ± 1.11 |
| 1M x 20: mount from native input | 12.1 ± 2.10 | 12.5 ± 2.21 | error | 326 ± 7.10 | 11.1 ± 0.29 |
| 1M x 20: vertical scroll step | 3.61 ± 0.11 | 3.73 ± 0.08 | 4.18 ± 0.06 | 5.13 ± 0.15 | 0.93 ± 0.10 |
| 1M x 20: diagonal scroll step | 4.39 ± 0.23 | 4.51 ± 0.14 | 8.12 ± 0.98 | 7.31 ± 0.26 | 0.95 ± 0.09 |
| 1M x 20: rolling append at 10 Hz, tick to frame | 23.1 ± 6.08 | 28.4 ± 7.58 | 345 ± 33.0 | 30.2 ± 1.52 | 7.93 ± 3.06 |
| 100k x 20: 3 s of scrolling down, offset set every frame: dropped; incomplete | 0; 0 of 180 | 0; 0 of 180.5 | 0; 0 of 180.5 | 0; 0 of 180 | 0; 179.5 of 180.5 |
| 100k x 20: down and across: dropped; incomplete | 0; 0 of 180.5 | 0; 0 of 180.5 | 0; 0 of 180.5 | 0; 0 of 180.5 | 0; 180 of 181 |
| 1M x 20: down: dropped; incomplete | 0; 1 of 180 | 0; 1 of 181 | 0; 0 of 180 | 0; 0 of 181 | 0; 179 of 180 |
| 1M x 20: down and across: dropped; incomplete | 0; 1 of 180 | 0; 1 of 180 | 0; 0 of 180 | 0; 0 of 180 | 0; 179 of 180 |

- **Glide is fastest** on scroll steps and appends with looks, as without:
  it redraws a canvas (and, scrolling, a frame behind the scroll position),
  where the DOM grids restyle cells. It mounts about as fast as Herceg,
  within Herceg's spread (~12 against ~14 ms at 100k rows, ~11 against
  ~12 ms at 1M).
- **Against the other DOM grids**, Herceg mounts ~2–27x faster. The others
  start from row objects already made (converting to them is timed apart),
  so what costs them is building their own row model. At 1M rows Herceg
  scrolls faster, vertically (3.6–3.7 against 4.2 and 5.1 ms) and diagonally
  (4.4–4.5 against 7.3 and 8.1 ms), and shows a rolling append far sooner
  than TanStack Table (~23–28 against ~345 ms) and about with AG Grid (~30
  ms, within Herceg's spreads). At 100k rows its diagonal steps are faster
  (4.6–4.7 against 5.6 and 6.0 ms), vertical steps take the three about the
  same (3.9 to 4.1 ms), and AG Grid shows a rolling append sooner (~20 ms
  against Herceg's ~24–25), within both spreads.
- **Scroll traces.** Dropped frames: none. Incomplete frames (content for
  an earlier offset): Glide's 179 to 180 of 180 at both sizes, as without
  looks; Herceg's 1 of 180 at 1M rows, the first frame of the scroll (see
  "What the grid results show", Scrolling), and none at 100k; none for AG
  Grid and TanStack Table.
- **What looks cost Herceg**, by medians: a vertical scroll step takes
  ~0.2 ms more at both sizes, and ~0.7–0.8 ms more through React; a
  diagonal one at 100k rows differs by less than the spreads. A
  rolling append at 100k rows, whose cells are restyled as the domain
  moves, shows within the spreads of the grid without looks (24.8 and
  23.8 against 18.2 and 21.3 ms, plain and through React). Mounts with
  looks (which find the gradient's extent and the rank over every row)
  take ~1.5 ms more at 1M rows and no more at 100k, within the spreads. A
  scale of categories without a domain keeps a place for every value it has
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
a chip's fill, a link's URL, a symbol's shape). Median ± MAD in ms, from
`benchmarks/results/grid.json`:

| Cells | herceg | herceg-react | tanstack-table | ag-grid | glide |
| --- | ---: | ---: | ---: | ---: | ---: |
| 100k x 20: mount from native input | 17.7 ± 1.26 | 17.3 ± 1.65 | 39.5 ± 0.97 | 36.8 ± 0.32 | 9.52 ± 0.40 |
| 100k x 20: vertical scroll step | 4.51 ± 0.41 | 4.39 ± 0.26 | 4.52 ± 0.20 | 4.70 ± 0.23 | 0.72 ± 0.08 |
| 100k x 20: diagonal scroll step | 4.87 ± 0.39 | 4.94 ± 0.46 | 6.26 ± 0.69 | 6.04 ± 0.43 | 0.68 ± 0.07 |
| 1M x 20: mount from native input | 12.9 ± 1.09 | 14.3 ± 1.75 | 457 ± 37.2 | 308 ± 4.78 | 8.55 ± 3.31 |
| 1M x 20: vertical scroll step | 4.02 ± 0.13 | 4.02 ± 0.13 | 4.10 ± 0.11 | 6.04 ± 0.21 | 1.05 ± 0.10 |
| 1M x 20: diagonal scroll step | 4.59 ± 0.19 | 4.68 ± 0.21 | 9.01 ± 1.04 | 7.62 ± 0.42 | 0.97 ± 0.13 |
| 100k x 20: 3 s of scrolling down, offset set every frame: dropped; incomplete | 0; 0 of 180.5 | 0; 0 of 180 | 0; 0 of 180 | 0; 0 of 180 | 0; 180 of 181 |
| 100k x 20: down and across: dropped; incomplete | 0; 0 of 181 | 0; 0 of 180 | 0.5; 0 of 180.5 | 0; 0 of 180.5 | 0; 179.5 of 180.5 |
| 1M x 20: down: dropped; incomplete | 0; 1 of 180 | 0; 1 of 180 | 0; 0 of 180 | 0; 0 of 180 | 0; 179 of 180 |
| 1M x 20: down and across: dropped; incomplete | 0; 1 of 181 | 0; 1 of 180 | 0; 0 of 180 | 0; 0 of 180 | 0; 179 of 180 |
| 100k x 20: retained heap with the grid mounted (MiB) | 3.38 | 3.43 | 53.23 | 27.55 | 1.49 |
| 1M x 20: retained heap with the grid mounted (MiB) | 3.38 | 3.43 | 492.56 | 215.39 | 1.50 |
| DOM nodes with the grid mounted | 660 | 661 | 948 | 1,178 | 12 |

- **Glide is fastest** on mounts and scroll steps: it
  draws a canvas (and, scrolling, a frame behind the scroll position, its
  179 to 180 incomplete frames of 180).
- **Against the other DOM grids**, Herceg mounts 2 to 35 times faster
  (with row objects given, as for looks) and scrolls diagonally faster at
  both sizes. A vertical step takes the three about the same at 100k rows
  (4.4–4.7 ms); at 1M, Herceg (4.0 ms) is level with TanStack Table
  (4.1 ms) and ahead of AG Grid (6.0 ms). TanStack Table dropped one frame
  in one of its two diagonal traces at 100k rows, and no other grid
  dropped any; Herceg's one incomplete frame at 1M rows is a scroll's
  first (see "What the grid results show", Scrolling).
- **What cells cost** each grid, against its own scenarios without them:
  Herceg ~0.6–0.7 ms a vertical step (~1.1 ms through React) and ~1.3 ms
  of mount at 100k rows, within the mounts' spread; TanStack Table at most
  ~0.2 ms a vertical step, with mounts within their spread; AG Grid ~2.2 ms
  of mount at 100k rows and ~1.0–1.2 ms a vertical step. In memory,
  ~0.8–1.0 MiB more heap for every DOM grid (Herceg 3.38 against 2.60 MiB
  at 100k rows), and ~190 more DOM nodes for Herceg against ~430 to ~450
  for the others.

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
than components, and is not comparable. Median ± MAD in ms, from a run of
these scenarios alone (`benchmarks/results/grid-framework-cells.json`):

| Framework cells | herceg (React) | herceg (Vue) | herceg (Svelte) | tanstack-table |
| --- | ---: | ---: | ---: | ---: |
| 100k x 20: mount from native input | 19.1 ± 1.17 | 18.6 ± 1.41 | 20.6 ± 0.78 | 41.6 ± 1.29 |
| 100k x 20: vertical scroll step | 6.44 ± 0.55 | 6.64 ± 0.83 | 7.11 ± 0.67 | 5.16 ± 0.23 |
| 100k x 20: diagonal scroll step | 7.04 ± 1.32 | 7.07 ± 1.31 | 7.25 ± 1.27 | 6.45 ± 0.66 |
| 1M x 20: mount from native input | 16.3 ± 1.21 | 16.3 ± 1.08 | 15.8 ± 0.35 | 452 ± 38.7 |
| 1M x 20: vertical scroll step | 5.92 ± 0.28 | 6.60 ± 0.28 | 7.07 ± 0.25 | 6.45 ± 0.13 |
| 1M x 20: diagonal scroll step | 7.06 ± 0.58 | 7.29 ± 1.02 | 7.09 ± 1.07 | 8.36 ± 1.33 |
| 100k x 20: 3 s of scrolling down, offset set every frame: dropped; incomplete | 0; 0 of 180.5 | 0; 0 of 180.5 | 0; 0 of 181 | 0; 0 of 180.5 |
| 100k x 20: down and across: dropped; incomplete | 0; 0 of 180.5 | 0; 0 of 180.5 | 0; 0 of 180.5 | 0.5; 0 of 180 |
| 1M x 20: down: dropped; incomplete | 0; 1 of 181 | 0; 1 of 180 | 0; 1 of 180 | 0; 0 of 180 |
| 1M x 20: down and across: dropped; incomplete | 0; 1 of 180 | 0; 1 of 181 | 0; 1 of 180 | 0; 0 of 180 |
| 100k x 20: retained heap with the grid mounted (MiB) | 8.35 | 5.76 | 5.71 | 53.49 |
| 1M x 20: retained heap with the grid mounted (MiB) | 8.35 | 5.76 | 5.71 | 492.82 |
| DOM nodes with the grid mounted | 1,219 | 1,219 | 1,219 | 1,108 |

- **Mounting** takes Herceg ~2.0 to ~2.2 times less than TanStack Table
  at 100k rows and 28 to 29 times less at 1M (with row objects given, as
  for looks).
- **Scrolling** vertically at 100k rows, TanStack Table is fastest (5.2 ms
  a step), then Herceg's React, Vue, and Svelte cells (6.4, 6.6, and
  7.1 ms). At 1M rows React's cells have the lowest median (5.9 ms), then
  TanStack Table's (6.5 ms), Vue's (6.6 ms), and Svelte's (7.1 ms).
  TanStack Table's figure there depends on the run: the grid suite, which
  runs the same scenarios, has it at 9.5 ms and Herceg's at 6.0 to 7.4.
  Diagonally the medians are within the spreads: 6.5 ms for TanStack Table
  against 7.0 to 7.3 at 100k rows, and 8.4 against 7.1 to 7.3 at 1M.
  Each of the three mounts a cell's components anew for each row it
  shows; in a profile, Svelte's extra time goes to inserting and removing
  each cell's nodes, and Vue's and Svelte's to more garbage collection
  than React's. Against Herceg's own cells drawn without a framework
  (bars, chips, links, and symbols as cell kinds), framework cells cost
  ~1.7 to ~2.5 ms a vertical step at 100k rows in the grid suite (React
  least, Svelte most). TanStack Table dropped one frame in one of
  its two diagonal traces at 100k rows, and Herceg none; Herceg's one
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
  grows the heap no more than with Herceg's own cells (~0.05 to
  ~0.07 MiB a mount).

### Sparklines

The sparkline benchmark (`benchmarks/README.md`, "Sparklines") draws a
sparkline per row of a 1,000-row grid from a million series rows (1,000
keys of 1,000 points), without gaps and with every other value missing.
Herceg draws with `sparklineCell`; TanStack Table and Glide through custom
cells drawing the same paths from adapter code (an index kept as rows
arrive, and the same M4 and gap rule). AG Grid's sparklines are
Enterprise, so it is not compared. Median ± MAD in ms, from
`benchmarks/results/grid-sparklines.json`:

| Sparklines | herceg | tanstack-table | glide |
| --- | ---: | ---: | ---: |
| no gaps: mount to the first correct frame | 19.9 ± 3.43 | 14.3 ± 4.47 | 10.8 ± 1.39 |
| no gaps: scroll step of a screen | 13.5 ± 3.68 | 13.3 ± 0.328 | 5.77 ± 0.215 |
| no gaps: 3 s of scrolling at 100 rows a second, twice: dropped frames; incomplete | 0; 0% incomplete | 2; 0% incomplete | 0; 99% incomplete |
| no gaps: a point for every key at 10 Hz: tick to frame (ms); dropped frames in 10 s | 20.8 (p95 23.0); 6 dropped | 18.1 (p95 20.1); 11 dropped | 14.6 (p95 16.3); 0 dropped |
| no gaps: retained heap with the grid mounted (MiB) | 5.34 (4.30 the sparklines') | 8.69 | 8.51 |
| no gaps: heap left a second after destroying (MiB) | 0.94 | 1.41 | 8.62 |
| no gaps: DOM nodes | 211 | 200 | 11 |
| every other value missing: mount to the first correct frame | 22.1 ± 4.59 | 8.98 ± 1.36 | 11.7 ± 5.84 |
| every other value missing: scroll step of a screen | 12.8 ± 3.86 | 12.7 ± 0.305 | 5.32 ± 0.335 |
| every other value missing: 3 s of scrolling at 100 rows a second, twice: dropped frames; incomplete | 0; 0% incomplete | 2; 0% incomplete | 1; 99% incomplete |
| every other value missing: a point for every key at 10 Hz: tick to frame (ms); dropped frames in 10 s | 20.7 (p95 22.4); 3 dropped | 17.3 (p95 18.9); 10 dropped | 15.3 (p95 16.7); 0 dropped |
| every other value missing: retained heap with the grid mounted (MiB) | 5.34 (4.30 the sparklines') | 8.41 | 9.23 |

- **Mounting and scrolling.** Herceg mounts in ~20–22 ms against
  ~9–14 ms for TanStack Table and ~11–12 ms for Glide, most of it indexing
  the million rows by key as the grid first draws (~9–12 ms; a minimal
  counting sort of them takes ~8 ms); the competitors' adapters index them
  as the page makes its grid too. A scroll step takes ~13 ms for Herceg
  and TanStack Table alike, and ~5.3–5.8 ms for Glide, whose canvas shows
  content a frame behind the scroll position (99% incomplete frames).
  Gaps cost no grid anything: the gap rule keeps paths at four points a
  pixel whatever the series holds.
- **Streaming.** Ten appends a second of a point for every key show in
  ~21 ms for Herceg (p95 ~22–23), ~17–18 ms for TanStack Table, and
  ~15 ms for Glide; of ~600 frames in ten seconds (two trials' totals)
  Herceg drops 3–6, TanStack Table 10–11, and Glide none. Herceg takes the
  appended rows into its index as the table reports them (about 0.02 ms
  a tick, each key's rows having room to grow), and makes the visible
  cells' paths in a microtask after the appending task, so the frame
  mostly writes them; the competitors' adapters draw in the tick's own
  task.
- **Memory.** Herceg's index is 4 bytes a series row as first built
  (up to ~5.6 once appended to): ~4.3 MiB of its ~5.3 MiB with the grid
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
CSV export. Medians (± MAD where timed, the range where peaks spread more
than 10%), from `benchmarks/results/grid-export.json`:

| CSV export | herceg | ag-grid |
| --- | ---: | ---: |
| 100k × 20, text: time to the `Blob` (ms) | 378 ± 1.2 | 516 ± 0.4 |
| 100k × 20, text: longest task (ms) | 8.8 | 518 |
| 100k × 20, text: renderer's peak memory over before (MiB) | 76.0 | 327.1 |
| 100k × 20, raw: time (ms) | 172 ± 0.2 | 279 ± 0.7 |
| 100k × 20, raw: longest task (ms) | 8.4 | 280 |
| 100k × 20, raw: peak memory (MiB) | 97.9 | 393.5 |
| 1M × 20, text: time (ms) | 3,723 ± 4.0 | 5,215 ± 6.5 |
| 1M × 20, text: longest task (ms) | 9.3 | 5,236 |
| 1M × 20, text: peak memory (MiB) | 427.3 | 2,669 |
| 1M × 20, raw: time (ms) | 1,692 ± 4.4 | 3,127 ± 10.5 |
| 1M × 20, raw: longest task (ms) | 8.9 | 3,136 |
| 1M × 20, raw: peak memory (MiB) | 222.3 (213.9–297.6) | 3,331 |

- **Time and tasks.** Herceg is ~1.4–1.8 times faster to the `Blob` and
  never holds the page for more than ~9 ms: it writes in chunks of ~8 ms
  that yield, so input and frames go on during a million-row export (its
  total work is its time). AG Grid writes in one task, so the page is
  frozen for the whole export (5.2 s at a million rows).
- **Memory.** Herceg turns each chunk's text into a part of the `Blob` as
  it goes, so the renderer peaks at a fraction of what AG Grid's single
  string takes (~6 times less as text, ~11 to ~16 times as raw values at a
  million rows, as garbage collection falls); the output itself is held
  by the browser process, where `Blob`s live, for both (~175–290 MiB at a
  million rows).
- **Copy.** Ctrl+C over 5,000 selected rows of 20 columns (100,000 cells,
  Herceg's default limit) takes ~18 ms; 100,000 rows take ~350 ms with
  the limits raised, as copy runs in the key's event. With the default
  limits, 100,000 rows are refused in ~0.1 ms. AG Grid's clipboard is
  Enterprise, so it is not compared.

### What the grid results show

- **Data held twice.** TanStack Table and AG Grid need one object per row:
  at 100k x 20 converting the columns takes ~37 ms and ~62 MB, and at 1M x
  20 ~0.4–0.7 s and ~620 MB. With the grid mounted they keep ~55 MB
  (TanStack) and ~28 MB (AG Grid) more heap at 100k rows, ~0.5 GB and ~0.2
  GB at 1M; counted as the renderer's growth while mounting, ~66 and ~39 MB
  at 100k and ~637 and ~256 MB at 1M. At 1M x 100 TanStack Table's tab
  crashes in every scenario, and AG Grid's in the mount, memory, and sorted
  append ones. Herceg (its table adopts the typed columns) and Glide
  (reading them through a callback) mount every size from their native input
  in ~7–16 ms and ~8–9 ms, of which their calls take ~1.6–3.5 ms and
  ~1.4–1.8 ms and the rest is the wait for the first frame that shows the
  grid (TanStack Table and AG Grid show theirs ~3–7 ms after their calls).
  They keep ~2.7 MB and ~1.5 MB of heap, with renderer growth of ~9–11 MB
  and ~4.6–5.5 MB; from the shared columns Herceg takes ~11–14 ms at 1M
  rows, where building its table checks every category code. At 10k rows the
  plain grid, TanStack Table, and AG Grid mount from native input within ~2
  ms of each other (~11–13 ms), Glide sooner (~9 ms), and Herceg through
  React later (~18 ms). On the GPU the DOM grids have ~13 MB of compositor
  tiles and Glide ~3 MB of canvas.
- **Sorting and filtering.** Herceg sorts 100k rows by a number in ~18–19 ms
  to the correct frame and 1M in ~0.16 s, against ~76–79 ms and ~1.5 s for
  TanStack Table and AG Grid, whose comparators read row objects. Glide over
  a plain typed-array sort is as fast by a number and faster by a category
  then a number (~24 against ~27 ms at 100k). Over a plain typed-array scan
  its medians filtering 100k rows are ~4–8 ms against ~4–10 ms for Herceg's
  filter expressions, all but one within the spreads (a range keeping half
  the rows, ~6 against ~10 ms). At 1M rows a range filter takes ~7 ms in
  Herceg and ~9 ms over Glide's scan, as Herceg compares a number field with
  a constant by reading its array directly (and tests category membership by
  codes). TanStack and AG Grid filter 100k rows in ~8.5–13 ms and 1M in
  ~83–97 ms. At 10k rows filters take every grid ~4–17 ms, with spreads of
  1–4 ms.
- **Streaming.** Under a sort, Herceg merges appended rows into its view: a
  1,000-row append at 10 Hz shows in ~10–12 ms at 100k rows (~5 ms in
  the call, the rest the wait for the next frame), as with Glide's adapter
  (~11 ms), with every tick
  delivered at every size. AG Grid's delta sort takes ~41 ms per tick at
  100k and gets 10 of 50 ticks through at 1M; TanStack Table re-sorts every
  row on each change, ~162 ms per tick at 100k, and receives half
  the ticks (24.5 of 50; 2 of 50 at 1M). At 1M rows a sorted append takes
  ~28 ms per tick for Herceg and ~31 ms for Glide's adapter. When 100 rows
  change their sort key at 100k, Herceg's view moves only those rows: ~4 ms
  in the call and ~19–20 ms to the correct frame, against ~21 ms for
  Glide's adapter (nearly all of it in the call), ~37 ms for AG Grid, and ~144 ms
  for TanStack Table; at 10k rows Glide's adapter is far ahead (~7 against
  ~21 ms). 100 changed filtered values at 100k take ~1 ms in the call
  (Glide's adapter ~14 ms), and Herceg shows them ~18–20 ms after the tick,
  Glide after ~15 ms. A rolling window at 100k (1,000 rows in and out per
  tick) costs Herceg ~0.6 ms in the call, but its correct frame comes
  ~18–21 ms after the tick, about a frame after Glide's adapter's (~6 ms)
  and about with AG Grid's (~23 ms); sorted, Herceg shows it in ~11–12 ms
  (~5 ms in the call) and Glide's adapter in ~16 ms.
- **Scrolling.** Every DOM grid shows a timed scroll step in its first frame:
  ~2.2–4.8 ms for Herceg, ~2.2–8.7 ms for TanStack Table and AG Grid (AG
  Grid slowest scrolling to the end at 1M rows). On horizontal steps
  Herceg's medians are the highest, by up to ~0.8 ms (2.5–3.1 ms against
  2.2–2.5 ms), within its spread of ~0.7–0.8 ms (TanStack Table's and AG
  Grid's are ~0.2–0.4).
  Glide redraws its
  canvas in under 1 ms but in a React update after the frame
  the scroll happened in, so its content trails the scroll position by a
  frame: in three seconds of wheel scrolling about two frames in three
  showed content for an earlier offset, against none for the DOM grids.
  With the offset set every frame TanStack Table dropped one frame in one
  of two diagonal traces at 10k rows, and no other grid any; with wheel
  events AG Grid dropped 5.5 to 6 in three seconds (medians of runs),
  TanStack Table 0.5 at 10k rows, Herceg through React 0.5 at 100k, and
  the plain grid and Glide none.
  Herceg scrolls scaled past 8 million pixels of rows (about 286,000 rows
  of 28 px), where its spacer stops: at 1M rows the scroller moves 1 px
  for every 3.5 px of rows, so rows the browser scrolls natively land in
  the wrong place until the grid draws them again. Scrolled from script
  every frame (as synced and animated scrolling are), the grid takes the
  offset in the frame it is set, from the scroll's second frame on: 1 of
  180 frames in each 1M trace showed rows a frame behind. AG Grid and
  TanStack Table, whose rows stay within the browser's 33.5 million
  pixels, showed every frame complete. The suite has no wheel trace at 1M
  rows; in a one-off run on 2026-11-06, every frame of Herceg's was
  complete.
- **Selection.** Selecting half of 100k sorted rows shows in ~5.4–6.6 ms
  in Herceg (~2.4–2.9 ms in the call; a row set, or one range) and
  ~3.9 ms in Glide, ~8 ms in TanStack Table (an object of ids), and
  ~20 ms in AG Grid. One row shows in ~1.4–1.6 ms in TanStack Table and AG
  Grid, and ~2.8–4.0 ms in Herceg and Glide.
- **Frameworks.** Herceg through `@herceg/react/grid`, `@herceg/vue/grid`,
  or `@herceg/svelte/grid` measures close to the plain grid (data, sorting,
  and scrolling bypass the framework), with slower mounts at 10k rows (~18
  against ~11 ms) and 1M x 100 (~9–10 against ~7 ms); framework cells cost
  what their components do ([Framework cells](#framework-cells)).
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
Measured 2026-12-27 at commit cf3f1b85b with react 19.3.0, react-dom 19.3.0, same environment as above.

| Scenario (median) | herceg | herceg via @herceg/react |
| --- | ---: | ---: |
| line-small-init (4 series x 200 points) | 0.70 ± 0.09 ms | 0.90 ± 0.23 ms |
| line-medium-init (10 series x 5,000 points) | 1.87 ± 0.22 ms | 2.36 ± 0.19 ms |
| line-large-init (1 series x 1,000,000 points) | 3.48 ± 0.12 ms | 3.64 ± 0.22 ms |
| area-medium-init (3 filled series x 5,000 points) | 1.29 ± 0.24 ms | 1.42 ± 0.24 ms |
| line-massive-init (1 series x 10,000,000 points) | 19.6 ± 0.58 ms | 19.8 ± 2.04 ms |
| line-medium-update (replace 10 x 5,000 points) | 1.04 ± 0.05 ms | 1.16 ± 0.09 ms |
| line-large-update (replace 1,000,000 points) | 2.90 ± 0.01 ms | 2.95 ± 0.13 ms |
| stream-dashboard-chart (15 series, 3,000-point window, +1 point per tick) | 0.82 ± 0.06 ms | 1.02 ± 0.11 ms |
| stream-large (1 series, 100,000-point window, +100 points per tick) | 0.51 ± 0.05 ms | 0.50 ± 0.05 ms |
| stream-massive (1 series, 1,000,000-point window, +10,000 points per tick) | 1.00 ± 0.07 ms | 1.13 ± 0.09 ms |
| ingest-chart-10hz (15 series, 3,000-point window, +1 point at 10 Hz) | 0 dropped, 10 Hz | 0 dropped, 10 Hz |
| ingest-chart-60hz (15 series, 3,000-point window, +1 point at 60 Hz) | 0 dropped, 62 Hz | 0 dropped, 62 Hz |
| ingest-chart-100hz (15 series, 3,000-point window, +1 point at 100 Hz) | 0 dropped, 100 Hz | 0 dropped, 100 Hz |
| ingest-large-100hz (1 series, 100,000-point window, +10 points at 100 Hz) | 0 dropped, 100 Hz | 0 dropped, 100 Hz |
| ingest-dashboard-10hz (10 charts x 15 series x 3,000 points, +1 point per series at 10 Hz) | 0 dropped, 10 Hz | 0 dropped, 10 Hz |
| hover-line-medium (pointer moves over 10 x 5,000 points) | 2.30 ± 0.18 ms | 2.41 ± 0.14 ms |
| hover-line-large (pointer moves over 1,000,000 points) | 2.03 ± 0.07 ms | 2.09 ± 0.13 ms |
| zoom-line-large (x ranges of 50%, 10%, and 1% of 1,000,000 points, panning) | 0.67 ± 0.22 ms | 0.67 ± 0.29 ms |
| zoom-line-massive (x ranges of 50%, 10%, and 1% of 10,000,000 points, panning) | 1.23 ± 0.52 ms | 1.18 ± 0.49 ms |
| resize-line-medium (resize 800x400 <-> 600x300) | 1.11 ± 0.13 ms | 1.31 ± 0.17 ms |
| dashboard (10 charts x 15 series x 3,000 points) | mount 16.0 ms, refresh 9.04 ms | mount 15.7 ms, refresh 9.26 ms |
| memory-line-large (1 chart, 1,000,000 points) | 0.3 MB heap, 30 nodes; first mount 1.2 MB heap, 7.8 ± 0.1 MB renderer, 14 MB GPU (canvas 5.1, tiles 9.0); GPU process 12 ± 2.6 MB | 0.4 MB heap, 31 nodes; first mount 1.3 MB heap, 8.1 ± 0.0 MB renderer, 14 MB GPU (canvas 5.1, tiles 9.0); GPU process 13 ± 0.0 MB |
| memory-dashboard (10 charts x 15 series x 3,000 points) | 6.0 MB heap, 708 nodes; first mount 8.5 MB heap, 22 ± 0.2 MB renderer, 49 MB GPU (canvas 24, tiles 25); GPU process 47 ± 1.8 MB | 6.3 MB heap, 718 nodes; first mount 9.3 MB heap, 23 ± 0.0 MB renderer, 49 MB GPU (canvas 24, tiles 25); GPU process 41 ± 2.2 MB |
| memory-small-100 (100 charts x 2 series x 100 points) | 10.0 MB heap, 3037 nodes; first mount 12 MB heap, 36 ± 0.1 MB renderer, 87 MB GPU (tiles 87); GPU process 87 ± 5.0 MB | 13 MB heap, 3137 nodes; first mount 16 MB heap, 39 ± 0.8 MB renderer, 87 MB GPU (tiles 87); GPU process 87 ± 2.4 MB |
| ingest-chart-60hz-60s (15 series, 3,000-point window, +1 point at 60 Hz for 60 s) | 0 dropped, 62 Hz | 0 dropped, 62 Hz |
| hover-trace-line-medium-60s (pointer moves every 8 ms over 10 x 5,000 points for 60 s) | 1.72 ms a move (p95 2.37) | 1.73 ms a move (p95 3.03) |
<!-- /results:react -->

## Statistical charts

`herceg.express` against Seaborn 0.13, function by function. Statistics were
checked against Seaborn, SciPy, and statsmodels (python/tests); charts are
herceg charts, so they are interactive, export to SVG, PNG, and PDF, and
work in notebooks and Streamlit, where Seaborn draws Matplotlib figures.

| Seaborn | herceg.express | Lacks |
| --- | --- | --- |
| `barplot`, `pointplot` | Mean, median, sum, min, max, or any function per category and series, with `("ci", level)` bootstrap intervals (Seaborn's resamples for a seed, and with `units` its structured bootstrap of repeated measures), `"pi"`, `"se"`, `"sd"`, or an interval function; weighted means (`weight`); series dodged (barplot's `dodge` with Seaborn's "auto"), outlined bars (`filled=False`); facets (`facet_row`, `facet_column`) with estimates per panel; `pointplot` joins its estimates with lines over the category axis (broken where a series has none), with `linestyles` or `linestyle="none"`; shapes by series (`markers`). | Pandas aggregation names beyond the five, `"se"` about other estimators than the mean; Seaborn's small dodge in `pointplot` (herceg dodges as grouped bars do). |
| `lineplot` | Estimate per distinct x (or y, `orient="y"`) with bands or error bars, weighted means, or rows as they are (`estimator=None`), with `units` a line per unit; time positions; a line per level of `size` (widths, by Seaborn's mapping of numbers or categories) and `style` (Seaborn's dashes, scaled by each line's width), with a legend of each; `markers` by `style`, or by `series`. | Size and style legends are legends of Express's own, not keys the engine draws. |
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
| `pairplot` | Scatter plots of every pair, or of `x_vars` with `y_vars`, with histograms or densities where a variable meets itself, `corner`; `kind` `"reg"` (fits and bands per series), `"kde"` (density contours), `"hist"` (2D histograms); shapes by series (`markers`). | Shared y axes per row through the diagonal; series with the kde and hist kinds. |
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
1.18, Seaborn 0.13.2, statsmodels 0.15. Times are medians of 3 to 10 runs
after a warmup, with the peak Python memory of one more run. "Compute"
times the numerical routine alone, "chart" the express function and
`to_spec()`, "recompute" `hx.recompute` of a chart and
`to_spec()`, and "SVG" static export of a chart already built.

| Workload | herceg.express | Reference |
| --- | --- | --- |
| Bootstrap, 1,000 means of 100,000 values (compute) | ~192 ms, 3.1 MiB | Seaborn's `bootstrap`: ~269 ms, 2.3 MiB |
| Bootstrap, 1,000 medians of 100,000 values (compute) | ~757 ms, 4.6 MiB | Seaborn's `bootstrap`: ~835 ms, 2.3 MiB |
| Bootstrap, 1,000 means of 1,000 values in 20 units (compute) | ~11 ms | Seaborn's structured `bootstrap`: ~32 ms |
| `barplot`, 100,000 rows, 4 groups, 95% CI (chart) | ~217 ms | — |
| `lineplot`, 1,000 x values of 10 rows, 95% CI (chart; recompute after one more x value) | ~53 ms; ~4 ms | — |
| Logistic fit and 95% band, 1,000 rows, 1,000 resamples (compute) | ~158 ms | Seaborn with statsmodels' GLM: ~643 ms |
| Robust fit and 95% band, 1,000 rows, 1,000 resamples (compute) | ~302 ms | Seaborn with statsmodels' RLM: ~1.2 s |
| `pairplot`, 10,000 rows x 5 columns, series (chart; SVG) | ~28 ms; SVG ~54 ms more | — |
| `clustermap`, 500 x 50 (chart, SciPy's linkage) | ~3.5 ms | — |
| Average linkage, 500 x 50, the NumPy fallback (compute) | ~67 ms, 9.6 MiB | SciPy's `linkage` is included in the ~3.5 ms chart time above |
| Lowess, 10,000 rows, `delta=0` (compute; Seaborn's default) | ~0.8 s | statsmodels: ~1.2 s |
| Lowess, 10,000 rows, `delta` 1% of the x range (compute) | ~10 ms | statsmodels: ~13 ms |

Herceg processes resamples in chunks, faster here than Seaborn's
one-resample loop. For 1,000 resamples of 100,000 values, peak Python
memory is 3.1 MiB for means and 4.6 MiB for medians, against Seaborn's
2.3 MiB for either. Logistic and robust fits iterate every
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
- The charts are meant to show a tooltip at the nearest x. It is Herceg's
  default; the others ask for it, for example with `tooltip: { trigger:
  "axis" }` (ECharts), `interaction: { mode: "index", intersect: false }`
  (Chart.js), `hovermode: "x"` (Plotly), and `focus: "group-x"` with the
  `tooltip` extension (TanStack). Plotly's default reads the closest point
  instead; either way it reads only points within 20 px by default
  (`hoverdistance`), so sparse or zoomed-in data leaves gaps without one. In
  [task 5](#5-two-synchronized-charts), TanStack's zoom surface takes the
  pointer's moves, so its tooltip does not follow them. Task 10 is about
  exporting: hover is outside it, for every library.
- TanStack Charts draws no title (the page's heading and the required
  `ariaLabel` name a chart).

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
| Plotly | 13 | traces (`type`, `mode`), layout, axis `type: "date"`, `hovermode`, `newPlot` (a promise) | It takes arrays, so the mistake is a property read that TypeScript catches. Leaving out `xaxis.type: "date"` shows epoch milliseconds as "1.77T" without a warning. |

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
| Plotly | 20 | a trace per group, grouped by hand | Works. |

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
| TanStack Charts | 51 | `ruleY`, `rect` with explicit y extents (rects span values, not the plot), `text` marks for labels, `decorative` around the band and labels, so that the tooltip reads the line alone | `TypeError: A temporal scale factory requires Date channel values`. |
| Chart.js | 40, without its plugin | a plugin of your own with canvas drawing and `scale.getPixelForValue` (chartjs-plugin-annotation, not installed, takes options instead) | `getPixelForValue` takes parsed numbers: the band is not drawn, without a warning. |
| Plotly | 38 | `layout.shapes`, `xref`/`yref` (`"paper"` spans the plot), shape `label`s | Works: Plotly takes date strings. |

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
| Plotly | 22 | no custom marks: a `layout.shapes` line per row beside a marker trace, `rangemode: "tozero"` | Shapes count toward autorange, so they stay in view. |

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

Herceg's SVG `report: "items"` returns each item a click can name (a
waterfall's steps as bars, a violin's or box plot's groups, a contour's
regions, a 3D box's points in sight, a custom mark's
rows) with the keys, rows, and boxes a browser click carries. Crowded bars
and candles and marks past
its limits of 5,000 items and 50,000 row references are named per
panel/mark in `unlisted`, with a reason, while the other marks remain
listed. Equivalent item-account reports from the comparison libraries have
not been measured here.

### 11. A Python notebook chart

Task 2's chart from a pandas DataFrame in a notebook cell.
[11-notebook](../benchmarks/src/ease/11-notebook)

| Library | Lines | Concepts | Mistake: a misspelled column |
| --- | --- | --- | --- |
| Herceg | 10 | `hg.line(df, x=, y=, series=, title=, y_axis=hg.AxisOptions(title=))`; the chart displays itself | `hg.ChartError` (a `ValueError`): `line y: no column 'latncy'; the data has 'time', 'service', 'latency'` when the chart is built. |
| Plotly Express | 10 | `px.line(df, x=, y=, color=, title=, labels=)`; the figure's layout, `fig.update_layout(hovermode="x")`, for every series at the nearest x; the figure displays itself | `ValueError: Value of 'y' is not the name of a column in 'data_frame'. Expected one of ['time', 'service', 'latency'] but received: latncy`. |

The two are alike, at 10 lines each: a call over a DataFrame, named columns,
and an error that lists the columns. Plotly Express takes a second call, to
the figure's layout, for a tooltip of every series. It names series `color`
and relabels axes through `labels`; Herceg names them `series`, as its
TypeScript does, and takes axes as `x_axis`/`y_axis` in one-call helpers,
since `x` and `y` name columns. ECharts, TanStack Charts, and Chart.js have
no first-party Python bindings; ECharts has the community `pyecharts`.

### 12. Bars and a line over categories

Monthly revenue bars with a target line over the same months.
[12-bar-line](../benchmarks/src/ease/12-bar-line)

| Library | Lines | Concepts | Mistake: the line's values in another month order than the bars' |
| --- | --- | --- | --- |
| Herceg | 9 | `bar` and `line` over one category axis | Categories match by value. |
| ECharts | 17 | a category axis, series of two types | With `xAxis.data` and value arrays, values pair by position: misaligned without a warning. |
| TanStack Charts | 21 | `barY` and `lineY` over one band scale; `z` names each mark's series, without which the grouped tooltip shows one of them | Categories match by value. |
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
- Plotly writes a custom tooltip in the fewest lines after Herceg (17
  against 12), and through Plotly Express its notebook chart takes as many
  lines as Herceg's (10). It needs event plumbing for synced charts,
  `hovermode: "x"` for tooltips at the nearest x, and `type: "date"` for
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
disable the frame rate limit. Times to WebGL drawing finished come from
a separate run and also depend on frame alignment. For Plotly's 10M-point
zoom, the medians are ~18 ms both to the frame and through WebGL
completion, within the same frame interval. Memory, heap or process, is
not measured (both need Chrome's DevTools protocol), nor are long frames.

<!-- results:webkit -->
- Date: 2026-12-27, commit cf3f1b85b
- Machine: Apple M6, 12 cores, 32 GB, Darwin 27.0.0
- Browser: WebKit 26.6 through Playwright 1.63.0 (webkit revision 2359), GPU Apple GPU, headless, idle frames every 16.7 ms
- Viewport 1280x1400, device pixel ratio 2
- Libraries: herceg 0.1.0 (cf3f1b85b), echarts 6.1.0, chartjs 4.5.1, plotly 4.1.2, tanstack 1.0.0, uplot 1.6.32
- Renderers (normal / large config): herceg: auto (svg below 4,000 drawn points, canvas above; 3D charts on WebGL from 20,000 points or 10,000 surface cells) / auto; echarts: canvas / canvas (sampling: minmax, large: true); chartjs: canvas / canvas (parsing: false, min-max decimation); plotly: svg / webgl (scattergl); tanstack: svg / canvas (mountCanvasChart); uplot: canvas / canvas

| Scenario (ms, median ± MAD) | herceg | echarts | chartjs | plotly | tanstack | uplot |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| line-small-init (4 series x 200 points) | 17.8 ± 0.20 | 15.5 ± 1.10 | 14.6 ± 0.24 | 16.9 ± 0.36 | 17.3 ± 0.25 | 17.0 ± 0.66 |
| line-medium-init (10 series x 5,000 points) | 16.8 ± 0.40 | 15.6 ± 0.08 | 16.7 ± 0.60 | 30.9 ± 0.19 | 36.2 ± 0.73 | 16.8 ± 0.05 |
| line-large-init (1 series x 1,000,000 points) | 16.3 ± 1.86 | 75.3 ± 3.00 | 12.1 ± 0.36 | 322 ± 5.92 | 626 ± 37.8 | 16.4 ± 0.30 |
| area-medium-init (3 filled series x 5,000 points) | 16.9 ± 0.46 | 15.5 ± 0.20 | 15.5 ± 0.23 | 17.4 ± 0.03 | 17.1 ± 0.27 | 16.6 ± 0.51 |
| bar-small-init (12 categories x 3 series) | 17.4 ± 0.16 | 16.7 ± 0.06 | 14.8 ± 0.66 | 16.6 ± 0.23 | 16.8 ± 0.12 | n/a |
| bar-medium-init (100 categories x 4 series) | 17.3 ± 0.51 | 16.7 ± 0.04 | 15.9 ± 0.06 | 16.9 ± 0.03 | 17.1 ± 0.19 | n/a |
| scatter-medium-init (10,000 points) | 16.8 ± 0.17 | 392 ± 0.82 (first frame 18.2) | 15.7 ± 0.19 | 72.7 ± 4.39 | 33.6 ± 0.48 | n/a |
| scatter-large-init (200,000 points) | 17.3 ± 0.14 | 85.5 ± 0.96 (first frame 20.5) | 53.3 ± 0.78 | 43.8 ± 2.78 | 215 ± 9.60 | n/a |
| heatmap-medium-init (100 x 100 cells) | 16.8 ± 0.12 | 368 ± 24.8 (first frame 15.3) | n/a | 16.7 ± 0.05 | 40.3 ± 0.79 | n/a |
| heatmap-large-init (500 x 500 cells) | 16.7 ± 0.16 | 11051 ± 155 (first frame 45.9) | n/a | 112 ± 5.80 | incorrect | n/a |
| candlestick-small-init (200 candles, each drawn by every library) | 16.9 ± 0.38 | 14.9 ± 0.33 | n/a | 17.4 ± 0.17 | n/a | n/a |
| candlestick-large-init (100,000 candles; each library's large-data strategy) | 17.0 ± 0.38 | 202 ± 35.6 (first frame 44.0) | n/a | 855 ± 8.84 | n/a | n/a |
| bubble-medium-init (10,000 points sized and colored by two fields) | 16.8 ± 0.05 | 409 ± 0.54 (first frame 17.2) | 46.3 ± 0.29 | 85.3 ± 1.84 | n/a | n/a |
| histogram-medium-init (10,000 values in bins 5 wide from 25, x from 25 to 175) | 17.0 ± 0.22 | n/a | n/a | 16.8 ± 0.15 | n/a | n/a |
| histogram-large-init (1,000,000 values in bins 5 wide from 25, x from 25 to 175) | 16.4 ± 0.58 | n/a | n/a | 65.2 ± 1.88 | n/a | n/a |
| line-massive-init (1 series x 10,000,000 points) | 16.7 ± 0.36 | 744 ± 14.4 | 106 ± 9.92 | 3161 ± 211 | 11109 ± 1829 | 60.9 ± 2.12 |
| scatter-massive-init (1,000,000 points) | 17.3 ± 0.06 | 487 ± 1.82 (first frame 78.8) | 339 ± 12.1 | 160 ± 2.60 | incorrect | n/a |

| Scenario (ms, median ± MAD) | herceg | echarts | chartjs | plotly | tanstack | uplot |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| line-medium-update (replace 10 x 5,000 points) | 16.7 ± 0.76 | 16.7 ± 0.04 | 16.7 ± 0.18 | 30.9 ± 1.12 | 33.9 ± 3.94 | 16.6 ± 0.11 |
| line-large-update (replace 1,000,000 points) | 16.6 ± 0.02 | 89.6 ± 4.46 | 16.6 ± 0.20 | 332 ± 7.18 | 632 ± 26.7 | 16.5 ± 0.20 |
| bar-medium-update (replace 100 x 4 bars) | 16.6 ± 0.47 | 16.7 ± 0.41 | 16.7 ± 0.22 | 16.6 ± 0.03 | 16.7 ± 0.14 | n/a |
| scatter-medium-update (replace 10,000 points) | 16.4 ± 0.57 | 385 ± 9.52 (first frame 7.93) | 16.7 ± 0.16 | 59.4 ± 0.23 | 49.1 ± 0.91 | n/a |
| heatmap-medium-update (replace 100 x 100 cells) | 16.8 ± 0.53 | 384 ± 15.8 (first frame 15.3) | n/a | 16.3 ± 0.52 | 57.7 ± 2.89 | n/a |

| Scenario (ms, median ± MAD) | herceg | echarts | chartjs | plotly | tanstack | uplot |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| stream-dashboard-chart (15 series, 3,000-point window, +1 point per tick) | 16.7 ± 0.60 | 16.7 ± 0.25 | 16.6 ± 0.15 | 29.9 ± 0.68 | 30.7 ± 2.87 | 16.6 ± 0.15 |
| stream-large (1 series, 100,000-point window, +100 points per tick) | 16.6 ± 0.28 | 16.6 ± 0.33 | 16.7 ± 0.19 | 34.7 ± 0.64; WebGL done 39.9 ± 0.67 | 51.1 ± 1.09 | 16.6 ± 0.30 |
| stream-massive (1 series, 1,000,000-point window, +10,000 points per tick) | 16.7 ± 0.75 | 112 ± 3.43 | 16.7 ± 0.09 | 337 ± 10.6; WebGL done 346 ± 10.8 | 649 ± 27.0 | 16.7 ± 0.06 |

| Scenario (frame interval p50 / p95 / p99, dropped frames, achieved ingest rate) | herceg | echarts | chartjs | plotly | tanstack | uplot |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| ingest-chart-10hz (15 series, 3,000-point window, +1 point at 10 Hz) | 16.7 / 18.2 / 18.6 ms, 0 dropped, 9 Hz | 16.7 / 39.3 / 44.8 ms, 57 dropped, 9 Hz | 16.7 / 28.9 / 35.9 ms, 26.5 dropped, 9 Hz | 16.7 / 42.6 / 47.0 ms, 66.5 dropped, 9 Hz | 16.7 / 38.8 / 43.5 ms, 59.5 dropped, 9 Hz | 16.7 / 23.2 / 28.0 ms, 11 dropped, 9 Hz |
| ingest-chart-60hz (15 series, 3,000-point window, +1 point at 60 Hz) | 16.7 / 18.1 / 18.7 ms, 0 dropped, 50 Hz | 16.7 / 21.1 / 22.2 ms, 0.5 dropped, 50 Hz | 16.7 / 20.6 / 21.8 ms, 1.5 dropped, 50 Hz | 26.2 / 30.7 / 50.4 ms, 165.5 dropped, 37 Hz | 29.5 / 56.6 / 59.8 ms, 179.5 dropped, 35 Hz | 16.7 / 20.3 / 21.2 ms, 2.5 dropped, 50 Hz |
| ingest-chart-100hz (15 series, 3,000-point window, +1 point at 100 Hz) | 16.7 / 18.4 / 19.0 ms, 0 dropped, 71 Hz | 15.9 / 22.7 / 24.1 ms, 0.5 dropped, 83 Hz | 16.6 / 21.5 / 22.5 ms, 1 dropped, 82 Hz | 26.2 / 51.8 / 53.9 ms, 175.5 dropped, 39 Hz | 29.3 / 54.4 / 60.8 ms, 180.5 dropped, 36 Hz | 16.6 / 21.4 / 22.3 ms, 2 dropped, 78 Hz |
| ingest-large-100hz (1 series, 100,000-point window, +10 points at 100 Hz) | 16.7 / 18.5 / 19.2 ms, 0 dropped, 73 Hz | 12.1 / 29.8 / 37.2 ms, 24 dropped, 82 Hz | 16.5 / 21.1 / 22.1 ms, 0 dropped, 77 Hz | 34.5 / 67.2 / 73.5 ms, 180.5 dropped, 30 Hz | 99.1 / 108 / 120 ms, 251.5 dropped, 20 Hz | 16.7 / 21.1 / 23.3 ms, 0 dropped, 77 Hz |
| ingest-dashboard-10hz (10 charts x 15 series x 3,000 points, +1 point per series at 10 Hz) | 16.7 / 36.5 / 39.1 ms, 49.5 dropped, 9 Hz | 16.6 / 63.3 / 67.8 ms, 121.5 dropped, 9 Hz | 16.7 / 44.0 / 47.9 ms, 74 dropped, 9 Hz | 232 / 241 / 241 ms, 273 dropped, 4 Hz | 316 / 376 / 538 ms, 288.5 dropped, 3 Hz | 16.7 / 44.0 / 49.0 ms, 70 dropped, 9 Hz |
| ingest-chart-60hz-60s (15 series, 3,000-point window, +1 point at 60 Hz for 60 s) | 16.7 / 18.0 / 18.6 ms, 0 dropped, 50 Hz | 16.7 / 20.9 / 21.9 ms, 4 dropped, 50 Hz | 16.7 / 20.6 / 21.6 ms, 1 dropped, 50 Hz | 26.7 / 31.3 / 33.3 ms, 2116 dropped, 37 Hz | 29.2 / 54.1 / 56.2 ms, 2160 dropped, 36 Hz | 16.7 / 20.3 / 21.2 ms, 0 dropped, 50 Hz |

| Scenario (ms, median ± MAD) | herceg | echarts | chartjs | plotly | tanstack | uplot |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| hover-line-medium (pointer moves over 10 x 5,000 points) | 4.23 ± 0.75 | 13.2 ± 3.18 | 6.77 ± 1.11 | 4.41 ± 0.97 | 14.2 ± 4.44 | 3.82 ± 0.36 |
| hover-line-large (pointer moves over 1,000,000 points) | 3.08 ± 0.16 | 7.67 ± 0.25 | 3.36 ± 0.20 | 456 ± 190; WebGL done 455 ± 189 | 84.4 ± 1.09 | 2.12 ± 0.13 |
| hover-scatter-medium (pointer moves over 10,000 points) | 2.74 ± 0.16 | 20.5 ± 6.07 | 8.56 ± 1.28 | 8.68 ± 0.58 | 15.2 ± 1.11 | n/a |

| Scenario (ms, median ± MAD) | herceg | echarts | chartjs | plotly | tanstack | uplot |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| zoom-line-large (x ranges of 50%, 10%, and 1% of 1,000,000 points, panning) | 16.6 ± 1.02 | 16.7 ± 0.34 | 16.7 ± 0.09 | 16.6 ± 0.25; WebGL done 15.7 ± 1.38 | 58.3 ± 41.0 | 16.6 ± 0.19 |
| zoom-line-massive (x ranges of 50%, 10%, and 1% of 10,000,000 points, panning) | 16.2 ± 0.20 | 16.6 ± 0.40 | 16.7 ± 2.84 | 18.3 ± 1.60; WebGL done 17.7 ± 4.06 | 656 ± 591 | 11.7 ± 4.90 |
| zoom-scatter-massive (x ranges of 50%, 10%, and 1% of 1,000,000 points, panning) | 16.9 ± 0.38; WebGL done 16.3 ± 2.24 | 65.0 ± 47.4 | 129 ± 9.82 | 16.7 ± 0.14; WebGL done 14.8 ± 3.76 | 178 ± 58.0 | n/a |
| zoom-contour-lines (contour lines of a noisy field on a 2,000 x 2,000 grid at 12 levels, 8 zoom steps in and out) | 21.6 ± 9.83 | n/a | n/a | n/a | n/a | n/a |
| zoom-contour-lines-uneven (contour lines of a noisy field on unevenly spaced positions at 12 levels, 8 zoom steps in and out) | 21.9 ± 10.9 | n/a | n/a | n/a | n/a | n/a |
| zoom-contour-bands (contour bands of a noisy field on a 2,000 x 2,000 grid at 12 levels, 8 zoom steps in and out) | 87.6 ± 68.2 | n/a | n/a | n/a | n/a | n/a |
| zoom-contour-bands-uneven (contour bands of a noisy field on unevenly spaced positions at 12 levels, 8 zoom steps in and out) | 87.4 ± 66.9 | n/a | n/a | n/a | n/a | n/a |

| Scenario (ms, median ± MAD) | herceg | echarts | chartjs | plotly | tanstack | uplot |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| resize-line-medium (resize 800x400 <-> 600x300) | 16.7 ± 0.41 | 16.7 ± 0.71 | 25.0 ± 13.1 | 19.1 ± 1.13 | 33.2 ± 3.22 | 16.7 ± 0.18 |

| Mount all charts (ms, median ± MAD) | herceg | echarts | chartjs | plotly | tanstack | uplot |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| dashboard (10 charts x 15 series x 3,000 points) | 32.1 ± 0.32 | 58.6 ± 4.02 | 37.4 ± 3.10 | 238 ± 5.10 | 329 ± 31.7 | 26.9 ± 0.86 |

| Refresh all charts (ms, median ± MAD) | herceg | echarts | chartjs | plotly | tanstack | uplot |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| dashboard (10 charts x 15 series x 3,000 points) | 26.4 ± 0.78 | 62.8 ± 5.72 | 37.3 ± 1.02 | 259 ± 20.1 | 337 ± 16.9 | 20.6 ± 0.28 |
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
- Date: 2026-12-27, commit cf3f1b85b
- Machine: Apple M6, 12 cores, 32 GB, Darwin 27.0.0
- Browser: Firefox 155.0 through Playwright 1.63.0 (firefox revision 1543), GPU Apple M1, or similar, headed, idle frames every 0.02 ms
- Viewport 1280x1400, device pixel ratio 2
- Libraries: herceg 0.1.0 (cf3f1b85b), echarts 6.1.0, chartjs 4.5.1, plotly 4.1.2, tanstack 1.0.0, uplot 1.6.32
- Renderers (normal / large config): herceg: auto (svg below 4,000 drawn points, canvas above; 3D charts on WebGL from 20,000 points or 10,000 surface cells) / auto; echarts: canvas / canvas (sampling: minmax, large: true); chartjs: canvas / canvas (parsing: false, min-max decimation); plotly: svg / webgl (scattergl); tanstack: svg / canvas (mountCanvasChart); uplot: canvas / canvas

| Scenario (ms, median ± MAD) | herceg | echarts | chartjs | plotly | tanstack | uplot |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| line-small-init (4 series x 200 points) | 2.28 ± 0.19 | 2.95 ± 0.34 | 2.98 ± 0.30 | 7.21 ± 0.42 | 2.21 ± 0.17 | 1.32 ± 0.11 |
| line-medium-init (10 series x 5,000 points) | 4.22 ± 0.37 | 16.7 ± 1.31 | 11.2 ± 0.87 | 37.4 ± 5.11 | 62.7 ± 6.36 | 3.35 ± 0.74 |
| line-large-init (1 series x 1,000,000 points) | 9.10 ± 0.58 | 122 ± 9.36 | 18.4 ± 2.22 | 371 ± 4.78 | 1185 ± 117 | 7.64 ± 0.24 |
| area-medium-init (3 filled series x 5,000 points) | 2.99 ± 0.28 | 10.6 ± 0.90 | 6.16 ± 0.55 | 21.8 ± 0.84 | 28.5 ± 2.94 | 1.55 ± 0.10 |
| bar-small-init (12 categories x 3 series) | 2.22 ± 0.30 | 2.69 ± 0.29 | 1.38 ± 0.12 | 6.72 ± 0.69 | 2.48 ± 0.30 | n/a |
| bar-medium-init (100 categories x 4 series) | 3.55 ± 0.20 | 5.33 ± 0.34 | 2.63 ± 0.27 | 15.8 ± 0.45 | 5.77 ± 0.29 | n/a |
| scatter-medium-init (10,000 points) | 2.90 ± 0.28 | 136 ± 17.5 (first frame 10.0) | 16.5 ± 0.78 | 147 ± 1.75 | 50.1 ± 4.35 | n/a |
| scatter-large-init (200,000 points) | 9.92 ± 0.44 | 124 ± 7.84 (first frame 35.3) | 189 ± 0.58 | 76.2 ± 11.5 | 290 ± 18.7 | n/a |
| heatmap-medium-init (100 x 100 cells) | 2.80 ± 0.16 | 41.3 ± 3.93 (first frame 8.27) | n/a | 7.26 ± 1.00 | 59.2 ± 0.76 | n/a |
| heatmap-large-init (500 x 500 cells) | 18.5 ± 0.52 | 15294 ± 402 (first frame 49.5) | n/a | 37.1 ± 1.56 | incorrect | n/a |
| candlestick-small-init (200 candles, each drawn by every library) | 2.31 ± 0.30 | 5.40 ± 0.74 | n/a | 10.0 ± 0.67 | n/a | n/a |
| candlestick-large-init (100,000 candles; each library's large-data strategy) | 11.4 ± 0.08 | 85.9 ± 21.4 (first frame 61.6) | n/a | 1386 ± 6.36 | n/a | n/a |
| bubble-medium-init (10,000 points sized and colored by two fields) | 45.0 ± 1.91 | 173 ± 15.3 (first frame 16.4) | 63.7 ± 3.66 | 295 ± 22.6 | n/a | n/a |
| histogram-medium-init (10,000 values in bins 5 wide from 25, x from 25 to 175) | 1.74 ± 0.27 | n/a | n/a | 8.09 ± 0.52 | n/a | n/a |
| histogram-large-init (1,000,000 values in bins 5 wide from 25, x from 25 to 175) | 10.7 ± 0.16 | n/a | n/a | 76.0 ± 2.64 | n/a | n/a |
| line-massive-init (1 series x 10,000,000 points) | 43.3 ± 1.14 | 1426 ± 3.44 | 186 ± 87.7 | 4059 ± 185 | error | 48.1 ± 1.30 |
| scatter-massive-init (1,000,000 points) | 20.8 ± 0.88 | 699 ± 7.08 (first frame 130) | 1006 ± 44.3 | 205 ± 3.38 | 1577 ± 29.3 | n/a |

| Scenario (ms, median ± MAD) | herceg | echarts | chartjs | plotly | tanstack | uplot |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| line-medium-update (replace 10 x 5,000 points) | 3.76 ± 0.24 | 15.4 ± 1.61 | 5.98 ± 0.28 | 30.7 ± 1.37 | 55.0 ± 1.52 | 2.90 ± 0.26 |
| line-large-update (replace 1,000,000 points) | 7.60 ± 0.24 | 150 ± 0.88 | 13.8 ± 0.66 | 343 ± 2.14 | 1072 ± 4.04 | 6.96 ± 0.12 |
| bar-medium-update (replace 100 x 4 bars) | 1.50 ± 0.28 | 3.89 ± 0.31 | 1.52 ± 0.11 | 13.0 ± 0.74 | 6.19 ± 0.27 | n/a |
| scatter-medium-update (replace 10,000 points) | 1.99 ± 0.20 | 78.2 ± 2.82 (first frame 8.67) | 15.3 ± 0.77 | 130 ± 0.70 | 58.5 ± 0.70 | n/a |
| heatmap-medium-update (replace 100 x 100 cells) | 1.32 ± 0.13 | 36.6 ± 1.35 (first frame 8.32) | n/a | 6.33 ± 0.43 | 71.4 ± 1.54 | n/a |

| Scenario (ms, median ± MAD) | herceg | echarts | chartjs | plotly | tanstack | uplot |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| stream-dashboard-chart (15 series, 3,000-point window, +1 point per tick) | 4.65 ± 0.52 | 8.74 ± 0.46 | 4.83 ± 0.85 | 30.5 ± 1.12 | 50.4 ± 5.41 | 4.13 ± 0.20 |
| stream-large (1 series, 100,000-point window, +100 points per tick) | 2.09 ± 0.42 | 14.2 ± 0.45 | 1.86 ± 0.13 | 37.0 ± 0.80; WebGL done 42.0 ± 0.57 | 84.8 ± 2.36 | 1.16 ± 0.06 |
| stream-massive (1 series, 1,000,000-point window, +10,000 points per tick) | 2.31 ± 0.39 | 141 ± 3.19 | 4.89 ± 0.17 | 345 ± 2.74; WebGL done 359 ± 2.98 | 1091 ± 34.9 | 5.46 ± 0.04 |

| Scenario (frame interval p50 / p95 / p99, dropped frames, achieved ingest rate) | herceg | echarts | chartjs | plotly | tanstack | uplot |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| ingest-chart-10hz (15 series, 3,000-point window, +1 point at 10 Hz) | 16.7 / 17.9 / 18.5 ms, 1 dropped, 9 Hz | 16.7 / 33.3 / 35.1 ms, 28 dropped, 9 Hz | 16.7 / 18.2 / 18.6 ms, 1 dropped, 9 Hz | 16.7 / 33.3 / 34.0 ms, 38 dropped, 9 Hz | 16.7 / 66.7 / 70.0 ms, 110 dropped, 9 Hz | 16.7 / 18.1 / 18.5 ms, 1.5 dropped, 9 Hz |
| ingest-chart-60hz (15 series, 3,000-point window, +1 point at 60 Hz) | 16.7 / 18.1 / 18.5 ms, 0 dropped, 47 Hz | 16.7 / 18.0 / 18.5 ms, 0.5 dropped, 52 Hz | 16.7 / 18.1 / 18.6 ms, 0.5 dropped, 49 Hz | 83.3 / 100 / 100 ms, 237.5 dropped, 35 Hz | 83.3 / 100 / 100 ms, 241.5 dropped, 23 Hz | 16.7 / 18.0 / 18.5 ms, 0 dropped, 47 Hz |
| ingest-chart-100hz (15 series, 3,000-point window, +1 point at 100 Hz) | 16.7 / 17.8 / 18.6 ms, 0 dropped, 71 Hz | 16.7 / 18.3 / 33.3 ms, 6.5 dropped, 87 Hz | 16.7 / 17.4 / 18.4 ms, 1.5 dropped, 80 Hz | 83.3 / 100 / 100 ms, 240.5 dropped, 34 Hz | 117 / 133 / 136 ms, 254.5 dropped, 16 Hz | 16.7 / 18.1 / 18.6 ms, 0 dropped, 80 Hz |
| ingest-large-100hz (1 series, 100,000-point window, +10 points at 100 Hz) | 16.7 / 18.4 / 33.3 ms, 5.5 dropped, 73 Hz | 67.2 / 83.6 / 93.9 ms, 229.5 dropped, 67 Hz | 16.7 / 18.3 / 18.6 ms, 0 dropped, 80 Hz | 66.7 / 83.3 / 84.7 ms, 231 dropped, 27 Hz | 83.3 / 100 / 100 ms, 244 dropped, 11 Hz | 16.7 / 18.3 / 18.5 ms, 0 dropped, 80 Hz |
| ingest-dashboard-10hz (10 charts x 15 series x 3,000 points, +1 point per series at 10 Hz) | 16.7 / 17.6 / 18.5 ms, 1.5 dropped, 9 Hz | 16.7 / 100.0 / 163 ms, 191 dropped, 9 Hz | 16.7 / 50.0 / 66.7 ms, 73.5 dropped, 9 Hz | 275 / 333 / 342 ms, 282 dropped, 3 Hz | 483 / 565 / 622 ms, 305.5 dropped, 2 Hz | 16.7 / 18.5 / 33.3 ms, 12 dropped, 9 Hz |
| ingest-chart-60hz-60s (15 series, 3,000-point window, +1 point at 60 Hz for 60 s) | 16.7 / 18.2 / 18.6 ms, 9 dropped, 47 Hz | 16.7 / 18.1 / 18.6 ms, 2 dropped, 52 Hz | 16.7 / 17.8 / 18.6 ms, 11 dropped, 52 Hz | 83.3 / 100 / 102 ms, 2913 dropped, 34 Hz | 84.6 / 116 / 133 ms, 2950 dropped, 22 Hz | 16.7 / 18.2 / 18.6 ms, 0 dropped, 47 Hz |

| Scenario (ms, median ± MAD) | herceg | echarts | chartjs | plotly | tanstack | uplot |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| hover-line-medium (pointer moves over 10 x 5,000 points) | 3.25 ± 0.44 | 11.8 ± 4.35 | 4.89 ± 0.93 | 22.4 ± 4.24 | 19.9 ± 1.37 | 2.83 ± 0.58 |
| hover-line-large (pointer moves over 1,000,000 points) | 2.70 ± 0.37 | 7.03 ± 0.32 | 3.06 ± 0.20 | 567 ± 236; WebGL done 567 ± 237 | 124 ± 2.75 | 1.37 ± 0.48 |
| hover-scatter-medium (pointer moves over 10,000 points) | 2.01 ± 0.37 | 14.8 ± 2.25 | 11.4 ± 2.99 | 31.9 ± 0.63 | 23.0 ± 2.83 | n/a |

| Scenario (ms, median ± MAD) | herceg | echarts | chartjs | plotly | tanstack | uplot |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| zoom-line-large (x ranges of 50%, 10%, and 1% of 1,000,000 points, panning) | 2.42 ± 0.34 | 3.07 ± 0.75 | 2.69 ± 0.54 | 1.56 ± 0.22; WebGL done 4.60 ± 0.86 | 110 ± 20.6 | 2.94 ± 0.79 |
| zoom-line-massive (x ranges of 50%, 10%, and 1% of 10,000,000 points, panning) | 2.80 ± 0.84 | 36.6 ± 19.1 | 7.62 ± 5.20 | 3.70 ± 0.52; WebGL done 17.6 ± 2.42 | error | 4.96 ± 4.04 |
| zoom-scatter-massive (x ranges of 50%, 10%, and 1% of 1,000,000 points, panning) | 9.34 ± 0.66; WebGL done 9.30 ± 0.66 | 92.9 ± 70.1 | 245 ± 43.0 | 10.7 ± 0.36; WebGL done 14.0 ± 1.66 | 838 ± 283 | n/a |
| zoom-contour-lines (contour lines of a noisy field on a 2,000 x 2,000 grid at 12 levels, 8 zoom steps in and out) | 85.9 ± 74.2 | n/a | n/a | n/a | n/a | n/a |
| zoom-contour-lines-uneven (contour lines of a noisy field on unevenly spaced positions at 12 levels, 8 zoom steps in and out) | 97.8 ± 86.9 | n/a | n/a | n/a | n/a | n/a |
| zoom-contour-bands (contour bands of a noisy field on a 2,000 x 2,000 grid at 12 levels, 8 zoom steps in and out) | 59.2 ± 42.4 | n/a | n/a | n/a | n/a | n/a |
| zoom-contour-bands-uneven (contour bands of a noisy field on unevenly spaced positions at 12 levels, 8 zoom steps in and out) | 61.2 ± 43.3 | n/a | n/a | n/a | n/a | n/a |

| Scenario (ms, median ± MAD) | herceg | echarts | chartjs | plotly | tanstack | uplot |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| resize-line-medium (resize 800x400 <-> 600x300) | 3.10 ± 0.55 | 6.20 ± 0.49 | 6.05 ± 0.26 | 20.1 ± 3.04 | 57.5 ± 2.68 | 3.25 ± 0.49 |

| Mount all charts (ms, median ± MAD) | herceg | echarts | chartjs | plotly | tanstack | uplot |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| dashboard (10 charts x 15 series x 3,000 points) | 40.7 ± 1.18 | 76.6 ± 3.30 | 57.7 ± 7.22 | 289 ± 8.34 | 515 ± 37.4 | 31.2 ± 6.16 |

| Refresh all charts (ms, median ± MAD) | herceg | echarts | chartjs | plotly | tanstack | uplot |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| dashboard (10 charts x 15 series x 3,000 points) | 19.8 ± 3.48 | 87.9 ± 1.70 | 36.9 ± 2.80 | 280 ± 5.92 | 620 ± 61.7 | 26.8 ± 2.72 |
<!-- /results:firefox -->

In Firefox, Herceg has the lowest mount median in 11 of the 17 chart
scenarios, including 1M-point scatters (~21 ms, Plotly ~205 ms), 500 x
500 heatmaps (~18.5 ms, Plotly ~37 ms), and 100,000 candles (~11 ms,
ECharts ~86 ms). Bubbles take ~45 ms (Chart.js ~64 ms). uPlot leads
on the line mounts up to 1M points (~7.6 ms there against Herceg's
~9.1 ms) and on areas; at 10M Herceg leads (~43 against ~48 ms). For 4 x
200 points, Herceg takes ~2.3 ms (uPlot ~1.3 ms, TanStack Charts
~2.2 ms). Chart.js leads on both bar charts (12 x 3 bars in ~1.4 ms,
Herceg ~2.2 ms; 100 x 4 in ~2.6 ms, Herceg ~3.6 ms).

On the 15-series, 3,000-point chart a streamed tick takes ~4.7 ms in
Herceg (uPlot ~4.1 ms, Chart.js ~4.8 ms, ECharts ~8.7 ms). Replacing
10 x 5,000 points takes ~3.8 ms (uPlot ~2.9 ms). uPlot mounts the
ten-chart dashboard in ~31 ms against Herceg's ~41 ms (Chart.js ~58 ms).
Refreshing all ten charts at once takes ~20 ms in Herceg and ~27 ms in
uPlot, just beyond the spreads (Chart.js ~37 ms). In a 100,000-point window
Herceg takes ~2.1 ms a tick, behind uPlot (~1.2 ms) and Chart.js
(~1.9 ms). At a million points Herceg is fastest (~2.3 ms).

Paced ingestion into the 15-series chart at 60 and 100 Hz gets ~47 and
~71 appends a second through for Herceg, ~47 and ~80 for uPlot, ~49 and
~80 for Chart.js, ~52 and ~87 for ECharts, and ~35 and ~34 for Plotly.
Herceg and uPlot drop no frames at either rate, Chart.js a median of 0.5
and 1.5, and ECharts 0.5 and 6.5. Over 60 seconds at 60 Hz, uPlot drops
none, ECharts two, Herceg nine, and Chart.js eleven.
On the ten-chart dashboard at 10 Hz, Herceg drops 1.5 frames in five
seconds, uPlot 12, Chart.js 73.5 and ECharts 191. Ingesting 10 points at
100 Hz into a 100,000-point window, uPlot and Chart.js drop none, Herceg
5.5 and ECharts 229.5.

For moves 70 ms apart, uPlot leads on line hover: ~1.4 ms over 1M points
(Herceg ~2.7 ms, Chart.js ~3.1 ms, Plotly over half a second), and
~2.8 ms over 10 x 5,000 points (Herceg ~3.3 ms, within the spreads,
Chart.js ~4.9 ms, ECharts ~12 ms, TanStack Charts ~20 ms, Plotly ~22 ms).
A second run of the 10 x 5,000 moves, which waits for WebGL drawing no
library does there (`pointerToWebglDone`), keeps that order, with uPlot at
~1.5 ms and Herceg at ~3.6 ms.

In the 60-second sweep with moves every 8 ms, Herceg leads at ~1.2 ms per
move, followed by uPlot (~2.7 ms), Chart.js (~3.7 ms), ECharts (~8.7 ms),
Plotly (~14 ms, showing the latest move in 34% of frames) and TanStack
Charts (~19 ms, dropping 458 frames; Herceg drops three). Plotly's
line zooms at 1M and 10M points take ~1.6 and ~3.7 ms to the frame
(Herceg ~2.4 and ~2.8 ms, uPlot ~2.9 and ~5.0 ms), with WebGL drawing
finished after ~4.6 and ~18 ms.

Herceg leads on scatter hover (~2.0 ms) and zooms 1M scatter points in
~9.3 ms (Plotly ~11 ms, ~14 ms until its WebGL drawing finishes).
Chart.js takes ~0.19 s to mount 200,000 scatter points and ~1 s for a
million. ECharts shows progressive first frames early but completes a
500 x 500 heatmap after ~15 s. TanStack Charts is slowest on all three
streaming rows and both dashboard operations and fails on 10M-point
lines. As in Chrome, its 500 x 500 heatmap is recorded incorrect.

</details>

## Findings

- In Chrome, Herceg and uPlot drop no frames in any paced ingestion
  scenario. On the 15-series chart uPlot's streaming tick is the shorter
  (~0.78 against ~0.88 ms). In a million-point window, a tick takes
  ~1.0 ms in Herceg and ~5.2 ms in uPlot. uPlot has the lower median on the
  small line chart (~0.7 ms vs ~0.8 ms for 4 x 200 points) and the area
  chart of 3 x 5,000 points (~1.0 ms vs ~1.3 ms), both within the spreads,
  and replaces 10 x 5,000 points sooner (~0.9 ms vs ~1.1 ms). Herceg mounts
  the larger line charts faster, taking ~1.9 ms vs ~2.5 ms for 10 x 5,000,
  ~3.5 ms vs ~5.7 ms for 1M and ~18 ms vs ~40 ms for 10M. Replacing
  1M points takes ~2.9 ms vs ~4.9 ms. At 10M, Herceg's lower zoom
  median (~1.3 ms vs ~4.6 ms) is within uPlot's spread of ± 3.8 ms.
  uPlot has lower hover medians (~1.8 ms vs ~2.1 ms over 10 x 5,000
  points, within the spreads, and ~1.2 ms vs ~1.9 ms over 1M). Both retain
  little heap for 1M points (~0.18 MB for uPlot, ~0.31 MB for Herceg), with
  renderer growth of ~5.8 and ~7.8 MB on a first mount.
- uPlot mounts the ten-chart dashboard faster (~13.5 ms vs ~15.4 ms) and
  has the lower refresh median (~9.0 ms vs ~9.5 ms), with overlapping
  spreads. uPlot retains less heap (~3.4 MB vs ~6.1 MB),
  but its `Path2D` objects live outside the heap. On a first mount its
  renderer grows ~30 MB against Herceg's ~23 MB, with ~82 MB of GPU
  memory against ~49 MB.
- At 10,000 scatter points, Herceg (~2.3 ms on Canvas) and Chart.js
  (~3.9 ms) mount faster than TanStack Charts (~27 ms), ECharts (~52 ms)
  and Plotly (~79 ms). Herceg's WebGL path mounts 200,000 points in
  ~3.3 ms and 1M in ~12 ms, uploading the data each time. At 1M, Plotly's
  WebGL `scattergl` takes ~158 ms, ECharts ~297 ms and Chart.js ~417 ms.
  TanStack Charts' Canvas host draws nothing, axes included, from 200,000
  points on, so its mounts there are recorded incorrect. Zooming 1M
  points takes ~2.4 ms to the frame in Herceg and ~7.0 ms in Plotly.
  Both keep the data on the GPU (~4.9 and ~10 ms until WebGL drawing
  finishes). ECharts takes ~25 ms to the frame and Chart.js ~196 ms.
  TanStack Charts' zoom steps are timed (~168 ms) though its canvas
  shows no points.
- Heatmaps drawn as one image scale with cell count at a few bytes per cell.
  For 500 x 500 cells Herceg takes ~11 ms and Plotly ~24 ms, against
  ~8.2 s for ECharts to complete its progressive render. TanStack Charts
  draws a scene node per cell (~38 ms for 100 x 100 in SVG). Its Canvas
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
  million-row brush followed by a histogram and a box plot takes ~8 ms a
  step in Node.
- Massive data separates the libraries that keep data in typed arrays.
  Mounting a 10M-point line takes ~18 ms in Herceg and ~40 ms in uPlot,
  ~178 ms in Chart.js (its samples run from ~155 to ~344 ms), ~1.7 s in
  ECharts and ~2.6 s in Plotly. TanStack Charts' tab crashes. Zooming
  into 10M points takes ~1.3 ms to the frame in Herceg, whose min/max
  index answers each pixel column without rescanning, and ~0.9 ms in
  Plotly, whose WebGL traces keep data on the GPU and do not rescale y.
  Plotly's GPU finishes drawing each step ~13 ms after it starts
  (Herceg's 2D canvas rasterization is also excluded from its timing).
  uPlot, Chart.js and ECharts take ~4.6, ~5.1 and ~51 ms to the frame.
- Bars at these sizes (up to 400 bars) mount in 0.5–7.0 ms across the
  libraries that draw them. TanStack Charts is fastest at 12 x 3 bars
  (~0.5 ms, Chart.js and Herceg ~0.9 ms), and Herceg and Chart.js are level
  at 100 x 4 (~1.6–1.7 ms).
- In WebKit, where timings include the wait for the next frame, Herceg
  mounts each single chart in about one frame (16–18 ms), including
  10M-point lines and 1M-point scatters. At 1M scatter points Plotly
  takes ~160 ms, Chart.js ~339 ms and ECharts ~487 ms. TanStack Charts
  fails the screenshot check. The ten-chart dashboard takes ~32 ms to
  mount and ~26 ms to refresh in Herceg (uPlot ~27 and ~21 ms). Hover
  with moves 70 ms apart takes ~2.7–4.2 ms in Herceg, ~2.1–3.8 ms on lines
  in uPlot and ~3–9 ms in Chart.js. Ingesting into ten charts at 10 Hz
  drops frames in every library (49.5 for Herceg, 70 for uPlot, 74 for
  Chart.js, 121.5 for ECharts, 273 for Plotly and 288.5 for TanStack
  Charts in five seconds). Into the 15-series chart at 100 Hz, Herceg drops
  no frames, but its timer gets only ~71 appends a second through,
  against ~78 for uPlot and ~82–83 for Chart.js and ECharts.
- In Firefox, Herceg mounts most single charts fastest. uPlot mounts
  the ten-chart dashboard faster (~31 ms against ~41 ms), and Herceg
  refreshes it faster (~20 ms against ~27 ms, just beyond the spreads).
  Its 15-series chart takes ~4.7 ms per
  streamed tick (uPlot ~4.1 ms, Chart.js ~4.8 ms). Paced ingestion into
  it drops one frame in five seconds at 10 Hz, none at 60 or 100 Hz and
  nine in 60 s at 60 Hz (uPlot none). uPlot leads on line mounts up to 1M
  points (4 x 200 points in ~1.3 ms against Herceg's ~2.3 ms, 1M in
  ~7.6 ms against ~9.1 ms), streaming a 100,000-point window (~1.2 ms vs
  ~2.1 ms) and line hover with moves 70 ms apart (~1.4 ms vs ~2.7 ms over
  1M points and ~2.8 ms vs ~3.3 ms over 10 x 5,000). See
  [Firefox](#other-browsers).
- Going through `@herceg/react`, single charts mount up to ~0.5 ms later
  than in plain Herceg (10 x 5,000 points). Mounting ten charts
  takes ~16 ms either way. Streaming, data replacement and hover bypass
  React. On the 15-series chart a tick takes ~1.0 ms through the
  adapter and ~0.8 ms directly. Neither drops frames in paced ingestion.
  For 100 small charts, each its own root, React retains ~13.0 MB of
  heap against ~10.0 MB directly. The renderer grows ~39 MB against
  ~36 MB on a first mount.
- Herceg's 100 small SVG charts use ~10 MB of heap and no canvas
  memory, while the Canvas libraries need ~72 MB of canvas pixels for
  the same charts. On the GPU, Chrome attributes ~87 MB of compositor
  tiles to Herceg's page and to TanStack Charts', and ~79 MB to Plotly's,
  against ~72 MB of canvas resources for ECharts and Chart.js and
  ~137 MB of canvas and tiles for uPlot.
- The median of repeated mounts can hide a first mount's cost. Plotly's
  million-cell surface keeps ~1.4 MB of heap on later mounts in a page
  but 343 MB on the first, with ~392 MB of renderer growth and ~348 MB
  of GPU memory. After the first chart was destroyed, about 340 MB remained
  in the page's typed-array pool. Mounting the same chart again added no
  measurable backing storage. Herceg keeps ~0.5 MB on later mounts and
  ~1.9 MB on the first, with ~27 MB of renderer growth and ~73 MB of GPU
  memory.
- At 1M points, the retained heap for libraries that need one object per
  point is ~3 times the source data size for Chart.js (`{x, y}`), ~15
  times for ECharts (pairs) and ~38 times for TanStack Charts (rows).
- For many small charts, pixels dominate. At DPR 2 the ~72 MB of canvas
  pixels for 100 charts of 300x150 exceed every library's JavaScript heap.
  The SVG libraries create thousands of DOM nodes and Chrome rasterizes
  their charts into ~79–87 MB of compositor tiles.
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
  callback) mount any size in ~7–18 ms and keep ~1.5–2.8 MB, where TanStack
  Table and AG Grid first build ~620 MB of row objects for 1M rows and crash
  in the 1M x 100 mount; at 10k rows Herceg's mount (~11 ms, most of it the
  wait after its call for the first frame; ~18 ms through React) is level
  with TanStack Table's (~12 ms) and AG Grid's (~13 ms). Herceg's row views
  sort 100k rows by a number in ~18–19 ms against ~76–79 ms for their
  comparators over row objects, and keep sorted grids current under 10 Hz
  appends at 1M rows, as fast as plain typed-array code (Glide's external
  adapter) there; that code sorts 100k rows by two fields faster (~24
  against ~27 ms), filters them as fast or faster, and shows an unsorted
  rolling window a frame sooner, and Glide's canvas is fastest per scroll
  step but shows content a frame behind the scroll position. See
  [Grids](#grids).
