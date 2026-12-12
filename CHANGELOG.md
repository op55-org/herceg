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

- Charts take value axes beyond y and yRight: the chart option and spec
  property `yAxes` (Python `y_axes=[hg.NamedYAxis("rate", side="right")]`)
  declares y scales by name, which marks name in their `axis`, each with
  the options `y` takes and its axis stacked outward on its side. Subplots
  set their own in `yAxes` by name. A chart too narrow for every axis
  leaves declared axes out, the last first, and its description,
  `omissionCaption`, `getOmissions()`, and exports' reports name them
  (`omittedAxes`). Updates, and Python's live updates, refuse declarations
  that leave a mark on an axis they do not declare.

- Value axes of `yAxes` under input: tooltips, keyboard readings, SVG
  titles, descriptions, and crosshair labels read each value in its own
  axis' format; y zooms, pans, and brush zooms move every continuous value
  axis of the panel over the same pixels. `setViewport({ yAxes: { rate:
  [0.02, 0.03] } })` (Python `set_viewport(y_axes=...)`,
  `hg.Viewport(y_axes=...)`), `interaction.limits.yAxes` (Python
  `limits={"y_axes": {...}}`), `getViewport()`, `getPanels()`, viewport
  and pointer events, the `viewport` state option, and static exports'
  state take them by name. A brush on a panel whose first value axis is
  declared names it in `yScale` (Python `y_scale`, in `select` events and
  the `selection` option); brushes and lassos select the rows of every
  axis' marks. Synced y cursors, views, and brushes carry the axis' name
  and are ignored by a chart whose first value axis differs. Rules with
  `axis` set to a declared axis drag along it, and `itemMove`'s `axis`
  names it (Python `ItemMove.axis`, `"right"` too). An inspection along y
  on another value axis than y names it in `scale` (`"yRight"` too; Python
  `Inspection.scale`, `"y_right"`). Widgets, the Streamlit component, and
  the React, Vue, and Svelte state props carry all of these.

- A cursor along y with no point under it (`showCursor`, a synced cursor)
  labels its place in the format of the panel's first value axis, yRight's
  in a panel drawing nothing on y, and a brush's announcement writes y in
  it too.

- Without `yAxes`, an axis asking for grid lines wins over one drawing
  them by default: `yRight.grid: true` draws the right axis' lines where
  `y.grid` is left out or `false`. y's win where both ask, and a panel
  draws one axis' lines.

- A remote grid's `refresh()` keeps the view in grouped grids too: the
  list stays as long as it was, each expanded group (and each expanded in
  it) keeps its place and length until a window of the new snapshot
  places it, and the row at the top stays there, by its record's key
  where the source's `locate` or a window read for the view finds it,
  else the row now at its place, until the user moves the view or the
  focus. A group the new snapshot lacks shows no rows.

- A remote grid's group's list (its rows, or its groups below) is sized as
  the query's list is: a window of it answering `total: null` with an
  `estimate` makes its length the estimate, never shorter than the rows
  read nor longer than the group's `childCounts`, until a window gives the
  total (or its rows are read up to `childCounts`). `childCounts` stays
  required and true, and is the list's length until then; the group's
  row still counts its rows. While a group's list is estimated,
  `aria-rowcount` and its rows' `aria-setsize` are -1, the description
  says the grid's rows ("About 101,025 rows"), and
  `model.estimatedRowCount` holds them (also while the query's list is
  estimated); a refresh keeps its length until its own windows answer. A
  source that reads on, refusing windows too far past what it read, keeps
  a large group's rows within reach.

- Grid models list the groups expanded: `model.expandedKeys()`, local and
  remote, in the order they were expanded (after a local `expandAll()`,
  every group in the list's order but those collapsed since, then those
  expanded again since), reading no rows.

- A remote grid's `status.refused` is of refused windows among the rows it
  renders, and null once none is, so the notice goes as the view moves
  back among rows read.

- Remote grids read a loaded row's exact digits beside its values:
  `model.rowDigits(row)(field)`, `cellAt(...).digits`, and
  `cell.readDigits(field)` in custom cells (React, Vue, and Svelte cells
  too). Groups windows may give digits of the number fields they group by
  (not bins): headers write them, keys stay doubles, and sibling groups
  whose digits share a double are refused naming the field. Pivots' cell
  digits are read as `digits` too, and their rows or keys across keyed
  alike are refused naming their fields.

- A remote grid's failure is announced in the notice's sentence:
  `messages.someRowsFailed` and `totalsFailed` are functions of the
  source's message ("Some rows could not load: …"), an expired snapshot
  is announced as "The rows changed where they live.". `status.error` is
  the rows' failure while rows show failed. The notice's sentences are in
  a `.hg-status-text` element, and a pivot's note in `.hg-status-note`.

- `selection: { groupCheckboxes: false }` leaves out groups' checkboxes;
  a group's header then says in its accessible description how many of
  its rows are selected (`messages.groupSelection`).

- The conformance `labels` step checks a source's text order and equality
  from rows sorted by the field, its groups with their counts (paged as
  the whole), and each group's rows, without filters on group keys; a
  declared UTF-16 order is checked as such, and a read the source refuses
  fails the step, naming the read.

- Rows with empty value text read by their name alone in SVG tooltips and
  announcements, including map regions without color and values a formatter
  writes as empty text. Live tooltips leave out the empty value column.

- Maps take a street map: the chart option and spec property `basemap`
  (`{ tiles, attribution, darkTiles?, tileSize?, minZoom?, maxZoom?,
  subdomains?, referrerPolicy?, crossOrigin? }`) names raster XYZ tiles
  and their credit, checked before anything is drawn (addresses are
  `http(s)` with a non-empty host part without `@`, or paths starting with
  exactly one `/`, without spaces, control characters, backslashes, or
  fragments in tile addresses; messages leave addresses out). Hosts,
  ports, and dot segments are left to the browser, including `xn--` hosts.
  Maps under one are drawn in Web Mercator; any
  other projection, a chart without maps, and tile settings given to the
  projection are refused. Static exports draw no tiles and fetch nothing;
  their reports list `omittedLayers: ["basemap"]` once per chart (Python
  `OmissionReport.omitted_layers`), the description says "Base map
  omitted.", and so does the caption under `omissionCaption`.

- Mounted charts draw a map's street map in SVG and on Canvas, under the
  grid and marks, following zoom, pan, theme (`darkTiles`), screen density
  (`{r}`), and size, with the credit over each map's lower left corner
  (a keyboard-reachable link that tooltips and the toolbar keep clear of).
  Tiles load at most 6 at a time, 128 stay loaded (32 MiB), and 512 are
  placed at most, a level down where a view needs more. Every tile image
  carries the source's `referrerPolicy` and CORS mode (`crossOrigin: null`
  asks without CORS). Tiles that fail are reported once per source as
  `load-failed` at `basemap.tiles` or `basemap.darkTiles` (`onError`,
  `chart.on("error")`, `herceg:error`), the marks draw on the plot's own
  background, the credit's place and the description say "Base map did not
  load.", and a source none of whose first view loaded asks for no more.
  The tile code loads only for maps with a street map (about 5 KB
  compressed). Python takes `basemap=hg.Basemap(...)` (or a mapping),
  writing `crossOrigin: null` as `cross_origin=False`; the Vue chart takes a
  `basemap` prop. Python's HTML, notebook, widget, and Streamlit output draw
  the tiles; its static exports leave them out, as before.

- Time axes preserve years below 100 and historic zone offsets, including
  changes within a quarter hour, and keep calendar ticks finite near
  JavaScript's date limits. Calendar heatmaps and line continuity keep early
  years too.

- Remote grid queries group times by calendar buckets and numbers by bins:
  `group.by` takes `{ field, unit }` (`"year"` to `"minute"`) and
  `{ field, bin: { step, origin } }` beside field names, and queries take
  `timeZone` (`"UTC"` unless given) and `weekStart` (`"mon"`). A bucket
  holds the instants its zone's clock reads in it, keyed by its first; a
  bin's edges are worked in decimal digits. Headers and exports write
  labels ("Jan 2025", "[0, 25)") through the field's display; a bucket's
  selection condition names it with the new expression operator `bucket`
  (`col(f).bucket(unit, { timeZone, weekStart })`, Python
  `hg.col(f).bucket(unit, time_zone=..., week_start=...)`). `memorySource`
  and the conformance fixtures cover both.
- Remote pivots: `createRemotePivotModel` and `createRemotePivotGrid`
  (`herceg/grid/remote`) show a pivot a source computes (`GridSource.pivot`),
  asked with `pivot: { by, across, aggregate, totals, acrossOrder, maxKeys,
  sort }` in place of a query's `sort` and `group`. Keys across past
  `maxKeys` (64 by default) are left out with a notice, totals still
  covering them; a query whose keys times aggregates pass
  `limits.generatedColumns` (1,024) is refused. Header clicks sort through
  the source, a row selects its records as a condition, copy writes cells,
  and `exportGrid` writes the whole pivot from one snapshot. `memorySource`
  answers pivots and the conformance fixtures check them.
- Grid sources may compute aggregates by name, declared in their schema
  (`aggregates`, each with a display) and asked for as `{ aggregate:
  name }` in groups, totals, and pivots; `memorySource` takes them with a
  `reduce`.
- A grid source's schema may declare that it orders text its own way
  (`textOrder: "source"`), finds labels equal its own way (`textEquality:
  "source"`), or holds no infinities (`infinities: false`). The grid takes
  its order as given, and the conformance fixtures check the source for
  consistency instead of UTF-16 order and identity.
- Grid sources may send numbers' exact digits beside their doubles
  (`digits`, `ColumnDigits`: plain decimals, null where missing) in rows,
  groups' aggregates, totals, and every place of a pivot (`cellDigits`,
  `rowTotalsDigits`, `columnTotalsDigits`, `grandTotalDigits`). Cells,
  totals, copy, and exports write them through the column's format
  exactly (Intl options and number patterns; `si`, `binary`, and
  `duration` as given), and raw exports as given; the grid compares the
  doubles. An answer whose digits break the rules is refused, naming the
  column and row.
- A source may answer `total: null` with an `estimate`: the list is as
  long as the estimate until a window gives the total, `status.estimate`
  holds it, and the grid's accessible description says it ("About 300,000
  rows").
- A source may refuse one window on its own (`GridSourceError`
  `"window-refused"`): its rows read "Not loaded", the notice shows the
  source's sentence without "Try again", and the window is asked again
  once its rows come back into view after leaving it, for a new query, or
  on `refresh()`.
- Every grid model takes `messages` (`GridMessages`): the words grids write
  themselves (instructions, notices, buttons, announcements, placeholders,
  the column menu, accessible names), each optional, templates functions
  of their parts, English by default.
- A remote grid's group header that loads in place of its placeholder no
  longer keeps the placeholder's `aria-selected`; its checkbox alone says
  how much of the group is selected, as other headers' do.
- Filled stacks' automatic bar value labels and label value parts write
  percentages through the share formatter, including small nonzero shares
  and values close to 100%. Explicit label formats keep their precision.
- Automatic time tick labels write the year when it changes between ticks,
  including steps of several weeks or days that skip New Year's Day, and
  the date when finer ticks cross a day or month between boundaries.
- Marks refuse unknown `axis` values on every surface, naming the mark,
  the value, and the available axes (`"left"` and `"right"`), instead of
  silently drawing on the left.

- Automatic day ticks restart each month on days 1, 1 + step, and so on,
  keeping the same dates as a view pans, like explicit `every` day steps.
- Snapshots release the rows held by bound row-selection highlighting
  once taken, including when rendering fails.
- `weekStart` (Python `week_start`), beside `timeZone`, sets the day weeks
  start on (`"mon"` by default, to `"sun"`): week ticks (`every: "week"`,
  `"2 weeks"`, `finest: "week"`, automatic), `breakBy: "week"`, bins of
  weeks, and calendar heatmaps without a `weekStart` of their own. Tick
  and format functions are told it. Python's `hg.heatmap` takes
  `week_start` as its chart's, so its calendar and axis agree.
- `"quarter"` is a calendar unit where it is named: `every: "quarter"`
  and `"2 quarters"`, `finest: "quarter"` (quarter starts, then years),
  and `breakBy: "quarter"`, on January, April, July, and October 1. Ticks
  of quarters read "Q1 2025 · Q2 · Q3"; a format pattern writes them
  otherwise (`%q` the quarter). Automatic ticks still step by months.
  Quarters refuse `fiscal`; fiscal quarters step by `"3 months"` with it.
- Cell marks follow screen rows and columns with the keyboard, including
  staggered hexbin rows; Home and End span the mark in reading order, and
  Page Up and Page Down jump within the row.
- `omissions(options)` (`herceg`) and Python's `Chart.omissions()` return
  what a chart's marks leave out from its options alone, before it mounts
  or exports: the report `renderToSVG(options, { report: true })` returns
  at any size, with revision 0. It lays the chart out as an export does,
  and writes nothing.
- Clamp the value axis of bars, error bars, candles, waterfalls and
  histograms, plus regions and rules, to 1,024 CSS pixels beyond the plot,
  preserving their bases, picking, inspection and item bounds at any
  value magnitude.
- Automatic shares in pies, donuts, treemaps, sunbursts, funnels, filled
  stacks, and contour grid diagnostics use at most one decimal, adding only
  enough to distinguish zero and the whole, up to three percent decimals.
  Tiny nonzero shares read `<0.001%` (negative ones `>-0.001%`); shares just
  short of the whole read `>99.999%`, and tiny excesses read `100%`. Bounds
  use the locale's number formatting; explicit user formats keep their precision.
- Every leaf a treemap or sunburst admits is drawn, however small: gaps
  and padding give way to it, within its parent and off its siblings, so
  it is pickable and listed in item reports. Thin sectors and rings keep
  their area in SVG, and a drilled center keeps its size in transitions.
- Every TypeScript function that takes options (marks, `axis`, `legend`,
  `colorbar`, `createChart`, `update`, `renderToSVG` and the other static
  exports, with their settings) refuses options it does not take, when
  given as `undefined` too, with the name likely meant, instead of
  ignoring them:
  `line strokeWidht: no such option; did you mean "strokeWidth"?`. Names
  are refused at once; what options hold, at any depth (but settings
  given as `undefined`), by the chart they are given to: static exports
  at once, a mounted chart once its full
  check of options loads after its first frame, reported as its other
  errors (`onError`, in its place, `ready`), and at once from then on. A
  refused `update` keeps the chart as it was. The lists are written from
  the functions' types (`npm run option-keys`). What to do: fix or remove
  the options named; a mark given `where` that draws the rows of its data
  says to pass a filtered row view instead.
- Destroying a chart rejects `ready` with an `AbortError` (`DOMException`)
  if it is still waiting for code to load or a first frame to draw,
  without an "error" event or `onError`.
- The React, Vue, and Svelte `<Chart>` refuse props that are neither
  chart options nor attributes of the chart's element (`class`, `style`,
  `id`, `role`, `tabindex`, `aria-*`, `data-*`, listeners); the new
  `hostAttrs` prop sets any other attribute. Vue's `<Chart>` no longer
  passes other attributes through to its element.
- `compileFields` returns an instance rather than a plain object.
- Python's refusal of an unknown keyword reads as TypeScript's:
  `line tittle: no such option; did you mean 'title'?` (was
  `line: no option 'tittle'; ...`).

- Chart `legend: false` (Python `legend=False`) leaves out every automatic
  key (a map's size key too), its room, hit targets, and key description;
  explicit legend and colorbar guides still draw.
- Legends take `exclude`, named as `include` names keys: `legend: {
  exclude: [{ mark: "cities", channel: "size" }] }` leaves out a map's
  size key and keeps the rest (Python
  `hg.LegendOptions(exclude=[hg.ScaleRef(mark="cities", channel="size")])`,
  `hg.legend(exclude=...)`; React, Vue, and Svelte `Legend` props). A key
  two marks share stays while one not left out draws it; a scale left out
  leaves every mark's share; a listed legend claims from the automatic one
  only what it shows. Every key a mark draws is now named by its channel:
  map points' `size`, `series`, and `color` (and map layers whole), as
  points' `size` and `symbol` were. A mark named whole (`{ mark }`) in
  `include` now lists its keys too, not its entries alone, and the chart's
  description describes only the keys its legends show. Map layers with
  the same key draw it once.
- Automatic ticks take a floor, `ticks: { finest }`: a step on number axes
  (`1` for whole numbers) or a calendar unit on time axes (`"month"`),
  thinned on it where labels would meet, on axes, tick layers, and
  colorbars (Python `hg.Ticks(finest=1)`). `herceg.express` gives
  unweighted count axes of `histplot` and `ecdfplot` `finest=1`.
- A fitted time axis whose marks place one instant ticks that instant
  alone ("Jan 2025"), not the hour either side.
- Legends beside the whole chart accept opt-in `maxShare` (Python
  `max_share`): omit their drawing and track when full depth, gap, and offset
  exceed that share of the chart's remaining height or width before their
  track is allocated. Refused with `room`, panel scope, panels' and insets'
  own legends, and inside placements. Resizing restores legends that fit,
  preserving hidden series and external controls. An omitted legend still
  holds its entries: the automatic legend doesn't take its place.
  Surviving buttons retain focus, and
  omitted focused buttons return focus to the chart. Available on chart options
  and legend guides in TypeScript, the spec, Python, React, Vue, and Svelte.
- SVG `report: "items"` returns other marks' items when a mark cannot be
  listed, naming it per panel in `unlisted` with a reason. Crowded bars,
  pixel-sampled points, GPU clouds, and unsupported mark representations
  no longer refuse the items report. Maps list each drawn point or region,
  with its key, rows, and projected box cut to the plot. Python exposes
  `hg.UnlistedMark`.
- Bars' value labels join overlap groups: `labels: { overlapGroup,
  priority, overlap: "hide" }`, Python `hg.BarLabels(overlap_group=...,
  priority=...)`. Labels naming no group keep apart as their panel's group
  rather than their mark's: a text, rule, or region label that hides or
  moves keeps off every label of its panel naming none, bars' value labels
  included. A bar's label that hides is left out where it would cover a
  label placed before it, rather than moved inside its bar, in a
  navigator's strip as in its panel. Every label still shows by default,
  and a panel where every label shows places nothing.
- An axis' `format` writes its tick labels alone: a compact axis no longer
  shortens tooltips. Tooltips, the keyboard, crosshair labels,
  `chart.formatValue`, the text alternative, and SVG titles write a value
  in the axis' `tooltipFormat` (a named scale's `scales.name.tooltipFormat`),
  else its field's format, else Herceg's default; 3D charts' readings
  alike, which now read their fields' displays too. The text
  alternative's series ranges follow the same rule.
  Where an axis' `format` said what its values are (a percent, a currency,
  a unit), give that format to the field (`fields`), or to the axis'
  `tooltipFormat` where values have no field (Python
  `hg.AxisOptions(tooltip_format=...)`, `hg.Scale(tooltip_format=...)`).
  A normalized stack's shares read as percents unless the axis gives a
  `tooltipFormat`; the text alternative describes their raw values.
- A Sankey diagram whose `source` and `target` displays include the
  missing category gives each field's missing category a node of its own:
  rows missing a source no longer flow into the node of rows missing a
  target, and a row missing both is a flow between the two, not a cycle.
  Their keys name the field, `["flows",{"missing":"from"}]` and
  `["flows","Search",{"missing":"to"}]`, where they held null; each node
  reads its own field's `missing` text and color. Item references take the
  part as `{ missing: field }` (`MissingCategory`, Python
  `hg.MissingCategory(field=...)`); specs' selections, anchors, and
  Python's references refuse an item part that is not a name, a number,
  null, an interval, or that part. Where `source` and `target` are one
  field, it has one missing node, as before.
- `interaction.clickable` (Python `clickable=`, `hg.Clickable`) declares
  the items a `click` listener acts on, and the pointer cursor shows over
  them while one listens: `true` for every item, or rules
  `{ mark, item?, series?, where? }` (a network's with `table: "nodes"` or
  `"links"`); in JavaScript also a function of the picked item. Clicks are
  reported as before. Where the keyboard cursor's item is declared and
  Enter neither zooms nor drills, its announcement ends "Press Enter to
  activate.".
- SVG `tooltip: "title"` (Python `to_svg(tooltip="title")`) titles the
  items of waterfalls, candlesticks and OHLC bars, error bars, rugs,
  segments, histograms (bars, steps, polygons, and 2D cells), box, boxen,
  and violin plots, hexbins, contour bands and levels, treemaps,
  sunbursts (a drilled one's middle too), Sankey diagrams' and networks'
  nodes and links (a directed link's arrowhead with it), gauges,
  radars, and map points and regions, each on the shape it paints, with
  the text the tooltip shows
  for that item alone (a contour's without the heading that follows the
  pointer). Dendrograms export beside titled marks without
  titles of their own. Map layers take `inspect: false` (Python `inspect=False`)
  to leave them out of inspection and titles. 3D marks and custom marks
  are refused, with
  a refusal listing the marks titles go on, and so are candles merged
  into pixel columns.

## 0.1.0

The first release, a preview. Herceg is a charting library for analytics
applications: one engine for TypeScript, React, Vue, Svelte, and Python,
built for charts whose data is large or changes often. Charts are marks
composed on shared scales, and a portable JSON spec that both languages
write and read holds every chart but those with custom marks.

### What it includes

- **Packages.** `herceg`, the engine, with optional parts as subpaths
  (`herceg/pdf`, `herceg/grid`, `herceg/web`, ...); `@herceg/react`,
  `@herceg/vue`, and `@herceg/svelte` ([frameworks](docs/guide/frameworks.md));
  and `herceg` for Python. Mounted charts and grids write no style
  elements or style attributes as markup, styling through the CSSOM, so
  they run under a Content Security Policy that refuses inline styles;
  server-rendered markup lays out once its script runs ([content security
  policies](docs/guide/getting-started.md#content-security-policies)).
  [Getting started](docs/guide/getting-started.md)
- **Charts.** [Lines, areas, bars, points, heatmaps, annotations, and
  custom marks](docs/guide/marks.md);
  [statistical charts](docs/guide/statistical-charts.md), hexagonal bins
  among them; [pies, treemaps,
  Sankey diagrams, and networks](docs/guide/hierarchy-and-flow.md);
  [maps](docs/guide/maps.md); [3D charts](docs/guide/three-dimensional.md);
  [candlesticks](docs/guide/financial-charts.md);
  [waterfalls](docs/guide/marks.md#waterfalls). Bars, box plots, and
  violins of several marks stand side by side in a category's band, marks
  of one `dodge` group in one slot, and bar marks asking with `dodge` at
  each number or time position ([marks sharing a
  band](docs/guide/marks.md#marks-sharing-a-band)); several value fields
  split by a series field draw a series per pair ([value fields by
  series](docs/guide/marks.md#value-fields-split-by-a-series-field)),
  keyed by its parts in scales and legends, and named by `pairNames` or
  `label` parts that order and join them. A mark's `table`, `view`, and a
  network's `nodes` read what it was given, typed by the table's fields
  ([a mark's inputs](docs/guide/marks.md#reading-a-marks-inputs)).
- **Data.** Columnar tables over typed arrays, streaming appends, rolling
  windows, derived tables, row views, row selections that charts and grids
  share, row groups, totals, and pivots. Their `first`, `last`, `min`,
  `max`, and `only` take numbers, times, and categories, keeping the
  field's kind, and `result()` says whether each gives one value, none, or
  several; a sum over no values is missing, as a mean is. Charts count
  the rows their marks could not draw, by reason, for `getOmissions()`,
  exports' reports, and a caption, map points and regions, trees,
  histograms, and box plots, violins, and boxen included ([what charts
  leave out](docs/guide/data.md#what-charts-leave-out)); trees leave out
  rows of a missing or negative value as pies do. [Data](docs/guide/data.md)
- **Layout and look.** [Small multiples, subplots, and insets](docs/guide/layout.md);
  [alignment groups](docs/guide/layout.md#alignment-groups), which line up
  separate charts' plots;
  [axes and legends](docs/guide/axes-and-legends.md), whose category bands
  take a listed order or the rows' (`order: "rows"`, so bars over a view
  sorted by value are ranked) and whose time axes write their first label
  whole so they say which year and day they show ([time
  labels](docs/guide/axes-and-legends.md#time-labels)); chart titles that
  wrap to the chart's width in at most `maxLines` lines ([titles and
  padding](docs/guide/axes-and-legends.md#titles-and-padding)); [field
  displays](docs/guide/fields.md), which may give a missing category a
  place of its own in every mark (a band, a series, a slice, a spoke, a
  Sankey node, a tree node, a network's group, a map point's series) and
  in legends' targets, or say a field's missing values are expected, so
  that charts do not count them as left out (`expectMissing`);
  [themes](docs/guide/styling.md) and their palettes; linear and log color
  ramps (`colorType: "log"`) on every mark coloring by a number
  ([continuous color](docs/guide/styling.md#continuous-color)).
- **Interaction.** Zoom, pan, brushes, lassos, selections, synced cursors,
  tooltips, events, and animation. [Interaction](docs/guide/interaction.md)
- **Accessibility.** Keyboard reading, a described figure that says what
  the chart left out, high-contrast themes, reduced motion, described SVG
  and grids, and tagged PDF.
  [Accessibility](docs/guide/accessibility.md)
- **Large data.** Level of detail, Canvas for dense marks, and WebGL for
  large point clouds, networks, and 3D. Unstacked bars on a number or time
  axis too crowded to stand apart are drawn as pixel columns of their
  ranges, never over their neighbors, and still read row by row ([crowded
  positions](docs/guide/marks.md#bars)). [Large data](docs/guide/large-data.md)
- **Export.** SVG, PNG, JPEG, WebP, and PDF; native SVG tooltip titles
  for bars, points, line and area observations, heatmap cells, pie and
  donut sectors, and funnel stages; the items an SVG export drew, each
  with the key, series, rows, and box a click on it carries (`report:
  "items"`, for the common marks; [what an SVG export
  drew](docs/guide/export.md#what-an-svg-export-drew)); server
  rendering with hydration; specs with their JSON Schema, binary payloads,
  and page fragments; the page's text measurer and the built-in estimate,
  `measurer` and `estimateText` ([fonts](docs/guide/export.md#fonts)).
  [Export](docs/guide/export.md)
- **Grids.** Virtualized grids with grouped rows, totals (whose cells
  without a total columns may name for screen readers), pivots, remote
  data, sorting the application may own, and CSV export, sharing
  selections with charts. [Grids](docs/guide/grids.md)
- **Python.** `hg.Chart` over pandas, Polars, PyArrow, and NumPy; notebook
  widgets and Streamlit; `herceg.express`, with lineplot's `size` and
  `style`, pairplot's `kind`s, jointplot's hexagonal row counts with marginal
  histograms (`kind="hex"`), clustermap's masks, linkages, and color
  strips, Seaborn's categorical `dodge` and `fill`, violins' densities and
  widths, and histograms' and densities' layouts ([differences from
  Seaborn](docs/guide/python/express.md#differences-from-seaborn)); HTML,
  SVG, PNG, and PDF files; Flask, Django, and FastAPI pages.
  [Python](docs/guide/python/README.md)

### Experimental

These may change in a minor release without a deprecation period: custom
marks, the lineage names, remote grids, `herceg/web` with its page
fragments and DOM events, and Python's `herceg.express`, `herceg.web`, and
`herceg.flask`. The [Stability table](docs/compatibility.md#stability)
lists every one.

### Known limits

Not every mark takes part in every shared behavior: [What each mark
supports](docs/guide/support.md) marks what is partial or refused with an
error, and which marks count what they leave out. Grids and pivots are not
in Python. The guides to [large data](docs/guide/large-data.md#limits),
[grids](docs/guide/grids.md#limits),
[accessibility](docs/guide/accessibility.md#testing-and-limits), and
[Python](docs/guide/python/README.md#limits) list their limits; the
[roadmap](docs/roadmap.md), what is planned.

### Compatibility

From this release on, a spec that its version's JSON Schema takes and that
loads, and a payload carrying one, load in every later release and mean
the same chart. [Compatibility](docs/compatibility.md)
