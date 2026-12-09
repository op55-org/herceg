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

### Added

- **Value fields split by a series field.** Lines, areas, and bars of
  several value fields and a `series` field draw a series for each pair of
  value field and series value, named "Revenue, North" and ordered field
  by field: four bars a month for revenue and cost by region. Each pair
  has its own color and legend entry; `color` naming the series field, or
  `encode: { color: { seriesPart: "field" | "series" } }` (Python
  `hg.Channel(series_part=...)`), shares them by part. `stack: true` puts
  every pair in one signed stack; `stack: { groupBy: "field" | "series" }`
  (Python `hg.Stack(group_by=...)`) stacks each value field's or each series
  value's pairs apart, bars in slots of their own, with a tooltip total
  per stack. A pair's series is referred to as
  `{ mark, series: { field, value } }` (Python `hg.SeriesPair`), in
  selections and `referenceOf`.
  ([Value fields split by a series field](docs/guide/marks.md#value-fields-split-by-a-series-field))
- **Application-owned grid sorting.** Models take `sortMode: "manual"`:
  header gestures report frozen `sortRequest` proposals, and local
  `setSort` acknowledges arrows without reordering supplied rows. Remote
  applications accept through the query; React, Vue, and Svelte forward
  the event. ([Grids](docs/guide/grids.md#sorting-and-selecting))
- **`dodge` groups.** `dodge: { group }` (Python `dodge={"group": name}`)
  on bars, box plots, boxen plots, violins, points, lines, areas, and error
  bars stands the marks naming one group in one slot of each category's
  band, their series aligned by value: target and actual in one slot
  beside a forecast, an error bar on one of two bar marks, a box plot over
  a violin. Box plots, boxen plots, and violins take `dodge` (`false`
  overlays the whole band), and lines and areas of several value fields
  take `dodge: true` without `series`, each field on a bar of the same
  fields. ([Marks sharing a band](docs/guide/marks.md#marks-sharing-a-band))
- **The themes' palettes.** `themePalettes` (Python `hg.THEME_PALETTES`)
  holds the categorical palette of each built-in theme, read-only, for
  drawing beside a chart in its colors. ([Themes](docs/guide/styling.md#themes))
- **Markers on areas.** `markers` and `style.marker` draw a point at each
  observation on an area's value edge, as on lines, an area of one
  observation included. ([Areas and stacks](docs/guide/marks.md#areas-and-stacks))
- **Funnel colors.** `color`, the funnel's `category` field again, colors
  each stage through the chart's color scale, field display colors, or the
  palette, with a legend entry per stage (Python `color=`).
  ([Funnels](docs/guide/hierarchy-and-flow.md#funnels))
- **Grid descriptions.** Grids and their React, Vue, and Svelte components
  take `ariaDescription`, visually hidden text the grid points to with
  `aria-describedby`. ([Grids](docs/guide/grids.md#accessibility))
- **The totals row's label.** Grid models take `totalsLabel` to choose the
  label's column and text, or to leave it out, in the grid and its exports.
  Synchronous model updates replace the label setting, and a list of column
  ids keeps it in the first eligible displayed column as the layout changes.
  Its text also names pivot total columns and their grouped headings.
  ([Grids](docs/guide/grids.md))

- **What charts leave out.** Each mark counts the rows and observations
  it could not draw, by a stable reason (`missing-category`,
  `missing-value`, `non-positive-log`, `time-break`, `negative`,
  `replaced`, `cycle`, `overflow`, `limit`). `chart.getOmissions()`
  returns them as an `OmissionReport`; exports take `report: true` and
  return `{ output, reports }` (Python `report=True`, `.output` and
  `.reports`); snapshots carry the report; and `omissionCaption: true`
  (Python `omission_caption=True`) writes it under the plot.
  ([What charts leave out](docs/guide/data.md#what-charts-leave-out))
- **Missing categories.** A field display's `includeMissingCategory: true`
  (Python `include_missing_category=True`) gives rows missing a category
  a category of their own: a band after the others, a series and legend
  entry, a pie slice, a funnel stage, and a facet panel, written as
  `missing` says. Its key is null, never its text, so a real category of
  the same text stays apart and selections survive a text change. `null`
  (Python `None`) in a category axis' or ordinal scale's `domain` places
  it, and `SeriesReference` takes `{ mark, series: null }`.
  ([Missing categories](docs/guide/fields.md#missing-categories))
- **Radar `reduce`.** A series' rows on one spoke combine by `"last"` (the
  default), `"mean"`, `"sum"`, `"min"`, or `"max"`, as a heatmap's cells
  do (Python `reduce=`). ([Radars](docs/guide/hierarchy-and-flow.md#radars))
- **Aggregates of text, and the value rows share.** Groups, totals, and
  pivots take `first`, `last`, `min`, and `max` of number, time, and
  category fields, keeping the field's kind (categories by their labels'
  text), and `only`, the value every row holding one shares (in specs
  `{ "op": "only" }`, Python `("owner", "only")`). Derived tables'
  `first`, `last`, `min`, and `max` take categories too.
  ([Row groups](docs/guide/data.md#row-groups))
- **Result states.** `result()` on row groups, totals, and pivots' crosstabs
  reads an aggregate with what it holds: none, one value, several (for
  `only`), or for a pivot's combination no row has, absent; with -1 for a
  pivot's row, column, and grand totals. `value()` and `columnTotal()` are
  typed by the aggregate's kind. ([Row pivots](docs/guide/data.md#row-pivots))
- **Several values in grids.** Field displays take `several` (Python
  `hg.FieldDisplay(several=...)`), "Several values" by default, which
  pivot, grouped, and totals cells write for an `only` whose rows
  disagree, as do copy and text exports; `cellAt` says `"several"`. A
  pivot's aggregate is written through the display of its name, taking
  what its rules leave out from the field it reads, and its columns sort
  values first, then several, missing, and absent. ([Pivots](docs/guide/grids.md#pivots))

### Changed

- **Several value fields with a `series` field draw.** A line, area, or
  bar given both was refused (`series-with-values`); it now draws a series
  per pair, and that error code is no longer raised. Bars' `stack` takes
  an object, `{ offset, groupBy }`, as areas' does.
  ([Value fields split by a series field](docs/guide/marks.md#value-fields-split-by-a-series-field))
- **Marks share a category axis' bands.** Bars, box plots, boxen plots,
  and violins of several marks on one category axis stand side by side,
  each mark in a share of the band, as the series of one mark do, whichever
  value axis each measures against; dodged points, lines, areas, and error
  bars stand on the one mark splitting rows by their series field. Before,
  each mark took the whole band, so one hid another. To overlay a mark
  across the whole band as before, give it `dodge: false`; to keep a box
  plot over a violin, name one `dodge` group on both.
  ([Marks sharing a band](docs/guide/marks.md#marks-sharing-a-band))
- **Category lists may hold null**, the missing category: a scale's and
  an axis' `categories`, pointer events' and selections' categories, a
  category axis' viewport ends, and layout items' `names` in inspections.
  TypeScript types say `(string | null)[]`; code that reads them as text
  handles null where a field display includes the missing category.
  ([Missing categories](docs/guide/fields.md#missing-categories))
- **Small heatmaps in SVG and PDF.** Heatmaps, calendars, and 2D histograms
  of at most 4,096 cells are drawn as one rectangle per cell, in its color,
  in static SVG, PDF, and the live SVG renderer; larger ones stay images.
  ([Export](docs/guide/export.md#exporting-a-chart))
- **A color scale no mark reads is refused.** A chart declaring
  `scales.color` whose marks color nothing by it (a heatmap or a gauge
  alone) throws a `ChartError` at `scales.color`; before, the scale was
  dropped in silence. Drop the scale from such charts.
  ([Styling](docs/guide/styling.md#colors-follow-what-series-stand-for))

- **Descriptions say what was drawn.** A chart's description counts,
  ranges, and ends with the values its marks drew, then says what they
  left out ("Not drawn: 1 row missing region."). Sankey diagrams' cycles
  and overflows moved from their summary into that sentence.
  ([Accessibility](docs/guide/accessibility.md#what-every-chart-has))

- **Static SVG without style elements or attributes.** Static SVG says how
  it looks in presentation attributes (`direction`, `font-variant`,
  `image-rendering`), and `strokeScaling: "fixed"` writes
  `vector-effect="non-scaling-stroke"` on each element that strokes instead
  of a style element and an `id` on the root. It draws as before, also
  inlined into a page whose content security policy refuses inline styles.
  A chart with supplied fonts still turns kerning off in a style attribute.
  ([SVG size and scaling](docs/guide/export.md#svg-size-and-scaling))

### Fixed

- **Two bar marks on one category axis** no longer draw over each other:
  a bar on the left axis and one on the right stand side by side in each
  band. ([Marks sharing a band](docs/guide/marks.md#marks-sharing-a-band))
- **A radar without `series`** reads `scales.color` by its `label`, else
  its value field's name (`"Value"` for `fields`), as a bar of one series
  does, and takes a constant `color`. Before, the scale and `color` were
  refused. ([Radars](docs/guide/hierarchy-and-flow.md#radars))
- **Grids under a strict style policy.** Grids, their cells' kinds, pivot
  notices, and remote grids' status bars style themselves with constructed
  stylesheets, adopted by the document or shadow root they are in, instead
  of style elements that a Content Security Policy of styles by nonce
  refused, which left a grid one column of text. No other part of a
  mounted chart or grid parses a style attribute, so a page needs only
  `style-src 'self'` (and its own nonce) with `style-src-attr 'none'`.
  ([Content security policies](docs/guide/getting-started.md#content-security-policies))
- **Hydration under a strict style policy.** `hydrateChart` and the
  adapters' `initial` take over server markup whose style attributes the
  page's policy refused (Firefox refused the markup as not the
  snapshot's), and lay the chart out as without the policy.

- **Python `hg.OrdinalScale(map={None: ...})` is refused.** Before, the
  key was written as the category "None"; the missing category is placed
  by `None` in `domain` or colored by its column's `missing` color.
- **Stacked areas of both signs** stack as bars do: at each position,
  positive values up from zero and negative values down, for `series` and
  for several `y` fields alike. Before, every layer stood on the one
  before it, whatever its sign. ([Areas and stacks](docs/guide/marks.md#areas-and-stacks))
- **Bars on a number or time axis** share at least 2 px per position,
  divided among the position's side-by-side bars, and fitted axes keep room
  for the outermost bars at that width. Before, two rows a second apart
  among daily ones made every bar zero pixels wide.
  ([Bars](docs/guide/marks.md#bars))
- **Strokes at a plot's edge** draw whole: the plot's cut reaches past the
  ends of fitted axes by half the widest stroke drawn, so a line at its
  highest value or a bar's outline on the baseline is no longer halved,
  and picking reaches as far; a navigator's overview does the same. Ends a
  domain or a zoom sets still cut at the plot. ([Options marks share](docs/guide/marks.md#options-marks-share))
- **Field displays' text everywhere.** A mapped category is written as its
  text by axes whose `labels` set `overlap` or `rotation`, by facet
  headers and panels' names, in the descriptions of text, rules, and
  regions placed on a category axis, and by 3D points' and lines' items.
  Before, these wrote the raw key.
  ([Field displays](docs/guide/fields.md#charts))
- **Sankey diagrams follow `scales.color`**: each node takes the scale's
  color for its name. Before, nodes kept the palette whatever the scale
  said. ([Sankey diagrams](docs/guide/hierarchy-and-flow.md#sankey-diagrams))
- **Sums over no values are missing.** A sum with no finite values to add
  (no rows, or only missing ones) is missing in groups, totals, pivots,
  derived and rolling data, selections, and remote grids, as a mean is.
  Before, it was 0, which a recorded zero also is. Counts are unchanged.
  ([Data](docs/guide/data.md))

- **Descriptions of rows that were not drawn.** A bar chart's
  description no longer counts a row without a category, nor takes its
  value for the largest or the last. Every mark's description reads the
  values it drew.
  ([What charts leave out](docs/guide/data.md#what-charts-leave-out))
- **A heatmap's automatic color domain** spans the cells' reduced values:
  `9, 1` in one cell with `reduce: "last"` keys `1`, not `9`, in live,
  patched, and faceted heatmaps alike, and leaves out cells time breaks
  hide. ([Heatmaps](docs/guide/marks.md#heatmaps))
- **Rugs, candlesticks, and points encoding a field describe what they
  drew**: values a log axis cannot place, and times in its breaks, are out
  of their counts and ranges.
- **A radar's mean of the largest numbers has a value**, and a vertex of a
  sum or mean of several rows no longer stands for the last of them.
- **Radars keep an earlier value over a later missing one** at the same
  spoke, instead of leaving the vertex out.
  ([Radars](docs/guide/hierarchy-and-flow.md#radars))
- **Facet descriptions name fields by their display label.**
  ([Field displays](docs/guide/fields.md#charts))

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
  and `herceg` for Python. [Getting started](docs/guide/getting-started.md)
- **Charts.** [Lines, areas, bars, points, heatmaps, annotations, and
  custom marks](docs/guide/marks.md);
  [statistical charts](docs/guide/statistical-charts.md); [pies, treemaps,
  Sankey diagrams, and networks](docs/guide/hierarchy-and-flow.md);
  [maps](docs/guide/maps.md); [3D charts](docs/guide/three-dimensional.md);
  [candlesticks](docs/guide/financial-charts.md).
- **Data.** Columnar tables over typed arrays, streaming appends, rolling
  windows, derived tables, row views, row selections that charts and grids
  share, row groups, totals, and pivots. [Data](docs/guide/data.md)
- **Layout and look.** [Small multiples, subplots, and insets](docs/guide/layout.md);
  [axes and legends](docs/guide/axes-and-legends.md); [field
  displays](docs/guide/fields.md); [themes](docs/guide/styling.md).
- **Interaction.** Zoom, pan, brushes, lassos, selections, synced cursors,
  tooltips, events, and animation. [Interaction](docs/guide/interaction.md)
- **Accessibility.** Keyboard reading, a described figure, high-contrast
  themes, reduced motion, described SVG, and tagged PDF.
  [Accessibility](docs/guide/accessibility.md)
- **Large data.** Level of detail, Canvas for dense marks, and WebGL for
  large point clouds, networks, and 3D. [Large data](docs/guide/large-data.md)
- **Export.** SVG, PNG, JPEG, WebP, and PDF; server rendering with
  hydration; specs with their JSON Schema, binary payloads, and page
  fragments. [Export](docs/guide/export.md)
- **Grids.** Virtualized grids with grouped rows, totals, pivots, remote
  data, and CSV export, sharing selections with charts. [Grids](docs/guide/grids.md)
- **Python.** `hg.Chart` over pandas, Polars, PyArrow, and NumPy; notebook
  widgets and Streamlit; `herceg.express`; HTML, SVG, PNG, and PDF files;
  Flask, Django, and FastAPI pages. [Python](docs/guide/python/README.md)

### Experimental

These may change in a minor release without a deprecation period: custom
marks, the lineage names, remote grids, `herceg/web` with its page
fragments and DOM events, and Python's `herceg.express`, `herceg.web`, and
`herceg.flask`. The [Stability table](docs/compatibility.md#stability)
lists every one.

### Known limits

Not every mark takes part in every shared behavior: [What each mark
supports](docs/guide/support.md) marks what is partial or refused with an
error. Grids and pivots are not in Python. The guides to [large
data](docs/guide/large-data.md#limits), [grids](docs/guide/grids.md#limits),
[accessibility](docs/guide/accessibility.md#testing-and-limits), and
[Python](docs/guide/python/README.md#limits) list their limits; the
[roadmap](docs/roadmap.md), what is planned.

### Compatibility

From this release on, a spec that its version's JSON Schema takes and that
loads, and a payload carrying one, load in every later release and mean
the same chart. [Compatibility](docs/compatibility.md)
