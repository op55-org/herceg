# Changelog

All published packages share one version: `herceg`, `@herceg/react`,
`@herceg/vue`, `@herceg/svelte`, and the Python package `herceg` (`VERSION`
in TypeScript, `herceg.__version__` in Python). A patch fixes bugs only; a
fix of a refusal or an acceptance that contradicts the schema or the
documentation is listed here. Before 1.0, a minor may change stable APIs,
each change listed here with what to do about it, and experimental ones
without a deprecation period. A spec or payload any release wrote loads in
every later release. [Compatibility](docs/compatibility.md) says what each
release may change.

## Unreleased

- **Pictures of thousands of bars.** SVG and PDF exports, and the mounted
  SVG renderer, draw bars, histogram bins, and waterfall steps and
  connectors at their own places and thickness where bars are thinner than
  half a pixel, as a canvas does, where rounding moved them or left them
  with no height. Boxes and candle bodies as thin are kept too. Other
  charts' files are unchanged. See
  [export](docs/guide/export.md).
- **Canvases without a context.** A chart whose canvas the browser gives no
  2D context, or whose context is lost, reports a `"render-failed"` error to
  `onError`, `"error"` listeners, or the console, once until a frame paints
  again or fails for another reason, instead of drawing an empty plot;
  `ready` rejects when its first frame cannot paint. `chart.toPNG()` rejects
  with the same code, as a `ChartError` rather than a plain error, and
  `chart.toSVG()` throws it for a heatmap's image it cannot encode. See
  [When a chart cannot draw](docs/guide/getting-started.md#when-a-chart-cannot-draw).

## 0.1.0

Herceg's first release is a preview for analytics applications. TypeScript,
React, Vue, Svelte, and Python share one engine for charts whose data is
large or changes often. Compose marks on shared scales and save the chart
as a portable JSON spec. Custom drawing code stays in the application.

### What it includes

- **Packages.** [Get started](docs/guide/getting-started.md) with `herceg`
  and optional entries such as `herceg/pdf` and `herceg/grid`, or the Python
  package `herceg`. The [React, Vue, and Svelte adapters](docs/guide/frameworks.md)
  take chart options as props and `hostAttrs` for extra HTML attributes.
  In throw mode adapters throw only errors that prevent drawing
  (`ChartError.fatal`). Layer failures still reach error handlers.
  Unknown options are refused with a suggested spelling where possible.
  Charts and grids support [content security policies](docs/guide/getting-started.md#content-security-policies)
  that block inline styles.
- **Charts.** [Lines, areas, bars, waterfalls, points, heatmaps, annotations,
  and custom marks](docs/guide/marks.md), [statistical charts](docs/guide/statistical-charts.md)
  including hexbins, [candlesticks and OHLC](docs/guide/financial-charts.md),
  [pies, treemaps, sunbursts, Sankey diagrams, and networks](docs/guide/hierarchy-and-flow.md),
  [trees drawn as branches](docs/guide/hierarchy-and-flow.md#trees), from
  the rows a treemap takes,
  [maps](docs/guide/maps.md), and [3D charts](docs/guide/three-dimensional.md).
  [Calendar heatmaps](docs/guide/marks.md#heatmaps) run along either axis,
  with borders between months, quarters, or years, and any heatmap takes a
  `gap` between its cells.
  On a log axis, [histograms](docs/guide/statistical-charts.md#histograms)
  of one or two fields have a round number of bins to the decade, heatmap
  cells reach halfway to their neighbors as the axis places them, and
  [contours](docs/guide/statistical-charts.md#contours) are interpolated
  along it.
  [Street maps](docs/guide/maps.md#street-maps) draw credited XYZ tiles
  under Web Mercator layers, with dark and high-density variants. Each
  map fits above its credit. `basemap.fitMaxZoom` (Python `fit_max_zoom`)
  limits how close a data or box fit can open. New tile requests wait while
  the chart is offscreen or covered (`chart.setCovered(true)`) or its
  document is hidden.
- **Composition.** [Group marks side by side](docs/guide/marks.md#marks-sharing-a-band)
  with `dodge`, split [several value fields by a series field](docs/guide/marks.md#value-fields-split-by-a-series-field)
  and name each pair, or read a mark's [typed inputs](docs/guide/marks.md#reading-a-marks-inputs).
  Bar values and annotation labels share [overlap groups and priorities](docs/guide/marks.md#labels-that-would-overlap).
  [Segments](docs/guide/marks.md#segments) give each row its own caps,
  take widths as a share of their band, are drawn at least as long as
  `minLength` says, and stand side by side where they overlap (`pack`) or
  by series (`dodge`).
- **Data.** [Columnar tables](docs/guide/data.md) over typed arrays,
  streaming appends, rolling windows, derived tables, row views, and
  selections shared by charts and grids. Groups, totals, and pivots
  distinguish missing results from multiple values and preserve field
  kinds for `first`, `last`, `min`, `max`, and `only`. Expressions can
  [group times into calendar buckets](docs/guide/grids.md#remote-grids).
- **Layout.** [Small multiples, subplots, insets, and alignment groups](docs/guide/layout.md),
  wrapped titles, and [named value axes](docs/guide/axes-and-legends.md#more-value-axes)
  (`yAxes`, Python `y_axes`) on either side, with their own formats,
  subplot settings, view limits, and synchronized zoom and brushing.
  To keep 48 px for the plot where possible, declared axes give way in
  reverse order, then the right and left axes. In an alignment group an
  axis gives way only if the narrowest plot gains width. Reports name
  each omitted axis, and say when a legend had no room.
- **Axes and legends.** [Order bands](docs/guide/axes-and-legends.md#how-bands-are-ordered)
  by a list or by row, set the [finest automatic tick step](docs/guide/axes-and-legends.md#how-fine-automatic-ticks-go),
  or use [weeks and quarters](docs/guide/axes-and-legends.md#weeks-and-quarters)
  with a chart-wide first weekday. [Legends](docs/guide/axes-and-legends.md#legends)
  can exclude individual keys, give way in tight spaces (`maxShare`),
  or leave out all automatic keys (`legend: false`).
- **Appearance.** [Themes, palettes, and linear and log color ramps](docs/guide/styling.md),
  which can [fade in from transparent](docs/guide/styling.md#continuous-color).
  [Field displays](docs/guide/fields.md) can mark missing values as
  expected or give them their own category, including separate missing
  sources and targets in a Sankey diagram. [Inspected values](docs/guide/axes-and-legends.md#how-inspected-values-are-written)
  use `tooltipFormat` or the field's format independently of tick labels.
  Automatic share labels distinguish tiny shares from zero.
- **Interaction.** [Zoom, pan, brushes, lassos, selections, synced cursors,
  events, and animation](docs/guide/interaction.md). Toolbars collapse to a
  keyboard-accessible menu in narrow charts. Tooltips can show a
  row's name alone, or say what a [bin, box, or violin](docs/guide/interaction.md#items-that-summarize-rows)
  holds in your own words, and [links and nodes](docs/guide/hierarchy-and-flow.md#tooltips-of-links-and-nodes)
  have tooltips of their own. Declare [clickable items](docs/guide/interaction.md#what-a-click-does)
  to give pointer and keyboard users a cue when a click listener acts.
  Over a map, a network, or axes that zoom, [one finger can scroll the
  page](docs/guide/interaction.md#swipes-over-maps-and-networks) while two
  zoom and pan the chart.
- **Other languages.** [`messages`](docs/guide/messages.md) gives the words
  a chart writes itself (its legend's and toolbars' names, what it reads
  aloud, its captions) as texts with places and plural forms, the same in
  specs, every adapter, and Python.
- **Accessibility.** [Keyboard reading](docs/guide/accessibility.md)
  including cell navigation by row and column, a legend that is one tab
  stop and announces what it hides, high-contrast themes,
  reduced motion, described figures and grids, and tagged PDF. Any mark
  can be described [in your own words](docs/guide/accessibility.md#a-marks-own-words),
  or left out of the description.
  Check [what a chart leaves out](docs/guide/data.md#what-charts-leave-out)
  before drawing (`omissions`, Python `Chart.omissions()`), in a mounted
  chart, in a caption, or in an export report.
- **Large data.** [Level of detail](docs/guide/large-data.md), Canvas for
  dense marks, and WebGL for large point clouds, networks, and 3D.
  Crowded [bars](docs/guide/marks.md#bars) on number or time axes can
  show ranges by pixel column while remaining readable row by row.
- **Export.** [SVG, PNG, JPEG, WebP, PDF, server rendering with hydration,
  JSON Schema, binary payloads, and page fragments](docs/guide/export.md).
  SVG and HTML omit characters XML 1.0 forbids in chart text and attributes.
  SVG supports [native tooltip titles](docs/guide/export.md#native-titles)
  across chart families and [item reports](docs/guide/export.md#what-an-svg-export-drew)
  with the key, rows, and bounds of each item a click can name, contours,
  dendrograms, gauges, radars, and 3D marks included. Reports name `unlisted` marks and
  explain why their items could not be listed: `"crowded"` covers candles
  as well as bars, replacing `"crowded-bars"`, and a mark past the report's
  budgets is `"budget-exceeded"`, where the export used to throw.
- **Grids.** [Virtualized rows, grouping, totals, pivots, sorting,
  selection, and CSV export](docs/guide/grids.md). Read expanded groups,
  customize [messages](docs/guide/grids.md#messages), or hide group
  checkboxes while keeping accessible selection counts.
  [Remote grids](docs/guide/grids.md#remote-grids) support named
  aggregates, calendar buckets, numeric bins, source-defined text order
  and equality, exact decimal digits, estimated lengths, refused windows,
  and refresh that preserves expanded groups and scroll position.
  [Remote pivots](docs/guide/grids.md#remote-pivots) sort at the source,
  read hundreds of keys across in
  [blocks](docs/guide/grids.md#blocks-of-keys-across) as they are scrolled
  to, and export from one snapshot. Named aggregates can return category
  labels or mark several values in groups, totals and pivots. Local and
  remote pivots describe generated columns on the model and in click events
  and read hidden cells by column id. A pivot's cell says
  [how many records](docs/guide/grids.md#records-behind-a-result) it is
  of, and an aggregate can be [asked for without being
  shown](docs/guide/grids.md#aggregates-asked-for-and-not-shown). The
  `total` and `read` of `herceg/grid`'s `GridPivot` give a cell's `digits`
  and `records` beside its state, value and kind, where it has them. Remote
  grids take [exact digits](docs/guide/grids.md#exact-digits) value by
  value, `null` where the double stands. The `si`, `binary` and
  `duration` formats write the double; `cellAt().digits` and raw exports
  keep the string. Remote grids reject unknown properties in windows,
  totals and locate answers and suggest close spellings.
- **Python.** [Build charts](docs/guide/python/README.md) over pandas,
  Polars, PyArrow, and NumPy. Use notebook widgets and Streamlit, write
  HTML, SVG, PNG, and PDF, or serve Flask, Django, and FastAPI pages.
  [herceg.express](docs/guide/python/express.md) includes statistical,
  categorical, pair, joint, and cluster plots.

### Experimental

Custom marks, lineage APIs, remote grids and their source tools,
`herceg/web` with its fragments and DOM events, widget integration, and Python's
`herceg.express`, `herceg.web`, and `herceg.flask` may change in a minor
release without a deprecation period. See the full [Stability table](docs/compatibility.md#stability).

### Known limits

[Support varies by mark](docs/guide/support.md). Static exports omit
street tiles and report the omission, leaving the credit's strip empty.
Street maps show one world. With the default central meridian, places
across the antimeridian appear at opposite edges. A narrow chart may omit
value axes and report their names. SVG tooltip titles have a 5,000-target limit
and exclude 3D charts, custom marks, and merged candles. Grids and
pivots are unavailable in Python. See the limits for
[large data](docs/guide/large-data.md#limits), [grids](docs/guide/grids.md#limits),
[accessibility](docs/guide/accessibility.md#testing-and-limits), and
[Python](docs/guide/python/README.md#limits), and the [roadmap](docs/roadmap.md).

### Compatibility

Every later release reads a spec that passes its version's JSON Schema
and loads under the default rules, and any payload carrying it. It means
the same chart. See [Compatibility](docs/compatibility.md).
