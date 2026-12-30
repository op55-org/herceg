# Marks architecture

How marks resolve series, identities, and colors, how the feature compiler
adds encodings, and how each specialized mark is built. For using marks,
see the [marks guide](../guide/marks.md).

- [Series keys](#series-keys)
- [Identity and color](#identity-and-color)
- [Items](#items)
- [Drawn marks](#drawn-marks)
- [Encodings](#encodings)
- [Band axes](#band-axes)
- [Lines and areas along y](#lines-and-areas-along-y)
- [Bars](#bars)
- [Heatmap cells](#heatmap-cells)
- [Contours](#contours)
- [2D histograms](#2d-histograms)
- [Hexagonal bins](#hexagonal-bins)
- [Dendrograms](#dendrograms)
- [Annotations](#annotations)
- [Custom marks](#custom-marks)
- [Layout marks](#layout-marks)
- [Maps](#maps)
- [3D charts](#3d-charts)

## Series keys

Each series has a key built from its mark's `id` (or index) and its source
(a y field, a category, or a pair of both, `{"field","value"}` always in
that order) as JSON, so no combination of names can collide.
Series keys identify what is drawn: geometry buffers, caches, inspection,
and the keyboard, so two marks never write into each other's buffers.

Lines, areas, bars, and points split series by a category `color` field
when they have no `series` (`seriesOf`, `marks/mark.ts`); `series: false`,
a mark's own `stroke` or `fill`, or an identity scale keep that from
happening. Map and 3D points do too (`withSeries`, `marks/layout-mark.ts`),
and histograms, box plots, boxen, violins, error bars, and rugs read
`color` as their series field or their paint (`marks/colored.ts`). The
fixtures in `packages/herceg/test/fixtures` (`series-inference.json`,
`color-identity.json`, `chart-errors.json`) pin inference, identities, and
errors for the engine and Python alike.

## Identity and color

What a series stands for is its **identity** (`model/identity.ts`), a value
in a scope with a JSON key:

| Identity | Key |
| --- | --- |
| A category field's value | `{"field":"region","value":"eu"}` |
| A value field or band label in a table | `{"table":"data","value":"p99"}` |
| A value through a named scale | `{"scale":"regions","value":"eu"}` (with `"panel"` for a scale of each panel's own); a pair's `{"scale":"regions","value":["revenue","eu"]}` |
| A pair of a value field and a series field's value | `{"table":"data","field":"region","value":["revenue","eu"]}` |

- **One name, one meaning.** A category field is named by its name alone
  within a chart, so `site`'s values take one color and legend entry in
  every mark, table, panel, facet, and inset. Different names stay apart; a
  named scale read by both joins them.
- **Value fields stay within their table.** A table is named by its root
  (`rootOf`, `data/origin.ts`: derived tables, views, and spec tables with
  `origin` lead back to their source while fields pass through), by its
  `name` (two tables of one name are refused), or by the place of the first
  mark reading it (`{"mark":0}`), kept between configurations. So a server
  snapshot and the browser name tables alike, and a framework re-render
  that rebuilds a table in place keeps its colors. Charts name tables
  themselves in the common case (`simpleNames`); collisions load the
  feature compiler, which names them all (`tableNames`), keeping the first
  chunk small.
- **Value identities are tagged apart** from category values, so a measure
  named `eu` never meets a site called `eu`.
- **Pairs.** A line, area, or bar of several value fields split by a series
  field draws a series per pair (`SeriesSplitter.pairs`, field by field,
  the region's rows read once for every field). A pair's color and entry
  follow its own identity, its value field's (the table's), or its series
  value's (the field's), as `encode.color.seriesPart` or a `color` naming
  the series field says (`Pairing`); its slot in a band follows the pair,
  or a stack's part with `stack.groupBy`. A pair is keyed by its parts
  wherever it is looked up, never by the text its name writes: a scale of
  categories places and maps it as `{ field, value }` (`ordinalKey`,
  `encoding/category-scales.ts`), a domain's pair reserves the legend entry
  of its identity before it is drawn, and legend targets and hidden keys
  name that identity. Its name is display text alone (`pairNames`, else
  the mark's `label` parts, else both displays).
- **Layout marks** report their items' sources (`LayoutMark.identity`,
  `ItemSources`), so pie slices, tree branches, radar series, map regions,
  network groups, and 3D groups take their values' colors and entries.

**Palette slots.** One allocator per chart assigns slots to identity keys
the first time they appear and keeps them for the chart's lifetime, so a
value keeps its color while others appear, disappear, or hide. The first
time a value of a category field asks for a slot, every value of the
field's dictionaries takes one, in dictionary order and the order marks
read the tables, used or not: a value's slot is its place in the
dictionary whether its color splits series, colors rows, or colors items.
Values a stream adds take slots after; after a rolling window compacts a
dictionary (its `revision`), values without slots take them in order.
Explicit colors register the series but take no slot.

**Visibility.** A series counts as hidden when its key or its identity's
is, so code that reads visibility by series key sees an entry's state
without knowing identities. Hidden identity keys stay while a mark draws
their scope. Dodging marks place series by their partition, so error bars
stand on the bars of the same field's values even where one mark lacks some.

Colors by value come from scales of categories, not palette slots: a series
or row colored by a field takes its value's output in the `"color"` scale
(or the one `encode.color.scale` names).

## Items

An **item** is one thing a mark draws that input, selections, and
transitions address: a row's point, bar, or annotation, an aggregate (a
bin, a box, a cell), or a layout mark's slice or node. One resolver
(`model/items.ts`) builds item keys and finds items again, so every reader
names items alike.

- **Keys are JSON arrays** starting with the mark's key (its `id`, else
  its index), as series keys do, so `keyOwner` reads their mark. A row's
  item continues with the value field where one row draws several items
  (a wide mark's series, `Mark.wide`; not an error bar's or a range
  area's two fields), then its name: its `itemKey` value; for a bar
  without one, its series and its position's value (`Mark.itemPosition`);
  else, and where the value is missing, `"row"` with its table's token
  (one per table object, so a replaced table's rows are other items), the
  generation, and the identity. Aggregates' and layout items' keys are their parts and
  names (`groupKey`): a histogram's bin is its series value and interval.
  A missing category is null, except where fields share one space of
  names: a Sankey diagram names the node of each end's missing category
  by its field, `{"missing":"from"}` (`MissingCategory`), so the two are
  never one node, and a real name is never either.
- **Finding rows again.** `rowsOf(key, table)` gives the positions a key
  names now, of the rows its mark draws (a view's): one row by identity,
  every row sharing a name (rows sharing an `itemKey` value are one item;
  a number names no category's row, nor a category's name a number's),
  a bar's rows by series and position (none for a wide mark's value field
  it no longer draws), and an aggregate's through `Mark.groupsOf`.
  Hints (`ItemHint`) find rows faster but are never part of a key.
- **References.** Applications name items by the mark's `id` and the parts
  after it (`keyOfReference`), so keys stay opaque.

Input targets, item selections and their looks, row selections, pinned
tooltips, and [keyed transitions](rendering.md#animated-values) read items
through it.

**What an item stands for.** `Mark.groupsOf(key)` gives what an aggregate
or layout item groups by on its mark's table (`ProvenanceGroup`: a value
of a field, or an interval of one, closed for the last bin): histograms'
bins with their series and, weighted, the usable weights, as the series
asked of count them; 2D histograms' cells;
heatmaps' cells by `x` and `y`, of finite colors; boxes, violins, and
boxen by category and series, of finite values; pies' and funnels'
categories; treemaps' and
sunbursts' path fields; Sankey links' sources and targets. What rows need
to count is a group too: a finite value, a usable weight, a positive
value. Rows group by their `itemKey` value, bars without one by position
and series (`model/item-conditions.ts`). Groups with the view filter say
an item's rows exactly; where no groups can, a layout may give the
condition (`LayoutResult.conditionOf`: a Sankey node's drawn links).
`itemCondition` joins either with the panel's facet values and the mark's
view filter, or gives null; selections' conditions and clicks'
provenance share it.

## Drawn marks

Each scene keeps a **drawn-mark record** (`DrawnMark`, `marks/drawn.ts`)
per mark and panel: the mark's key, its panel, the frame it drew with, the
geometry as painted, its series, the chart's revision drawn, and
`current()`, true until a later scene reuses its buffers or the model is
disposed, and while the chart's options and every table and view the mark
read keep the versions it read (only then are its series' column views
valid). Marks along axes get theirs from the model, layout marks from
`ItemViews` with their `LayoutResult`, the mark that laid it out (a map's
layers are drawn by one mark the chart does not list), and no frame;
`ChartModel.drawnMarks()` lists them. Records reference the scene's
geometry and series and copy nothing, costing one object per mark and
panel each scene.

What a primitive draws is worked out on demand by `partOf`
(`marks/drawn-parts.ts`, loaded only by pickers), from the geometry the
mark made: `paintedAs` sets a mark's `clip` and `zIndex` on its own
geometry, and a highlight's dimmed, lit, and clipped copies say what they
copy (`copiedFrom`), so `madeIn` follows a painted primitive back.

| Geometry | Part |
| --- | --- |
| Bars, points (with each primitive's row recorded in the frame's pooled buffers, 4 bytes each; a highlight's dots of lone points record theirs beside their geometry, `drawingRows`) | The row, with its series and position |
| Point clouds | The series position `cloud.start + index` |
| Markers on lines and areas | The observation the series' features say |
| Marks with their own `Mark.partOf` | Histogram bins (groups by interval, each rectangle's bin recorded as drawn), rules', regions', and text's rows (annotations without a table: groups by index), dendrogram merges (three segments each) |
| Other lines and areas | A trace along the mark's tooltip axis: which rows are drawable (as drawn: zeros of stacks on log axes at the bottom), which pairs are in one run (rows a time break hides join their neighbors), and for unsorted lines each path point's position; a highlight's selected values read of the masked series they were traced from (`tracedBy`), whose path ends are kept apart from the whole's |

Heatmaps, 2D histograms, box plots, violins, candlesticks, error bars,
rugs, and contours pick their items through their existing lookups
(`Mark.pickItem` over `pick`, through `pickedHit`, among the series shown,
as tooltips look), within the query's
reach of the shape as painted: a violin's outline through the vertices
drawing gives it (the density's samples an axis places and the
statistics quartile lines draw) and its inner whisker, box, median dot,
or quartile lines (`shapeDistance`), the others' boxes and spans. Each
gives the item's drawn
bounds (`HitReading.bounds`): a cell's or bin's rectangle, a box's or
violin's slot across its span and what is painted past it (a pixel of
strokes, an outlier dot's radius, also across where slots are narrower
than the dots or a violin's inner box, and a violin's median dot; so a
group of one value has an area; on a log axis, only the pieces it
places), a candle as painted (its wick from
low to high, a hollow body's side strokes, a filled body at least a pixel
tall down from its top, an OHLC bar's ticks as wide as their strokes, and
at least as wide as the wick's stroke; a merged
candle's, where dense candles merge per pixel column, naming its candle
nearest the pointer's value; with a selection highlighted, the selected
rows' own merged candle, drawn over the column's, names and bounds
selected rows), what the clip keeps of an error bar's stem and caps or
a rug's tick, a contour band's outer ring with half its outline (opaque
bands are outlined half a pixel wide), or a contour line's box with half
its stroke. Strokes are measured from their
painted edges, as much of them as the clip keeps: error bars' and rugs'
as rectangles with square ends, violins' outlines and contour lines as
each segment's round-ended stroke (`distanceToStroke`, as strokes are
drawn round-joined; so a stroke whose middle is outside the plot is
found where it shows). Error bars, rugs, contour
lines, violins, heatmaps, and 2D histograms are looked for through
lookups of their own (`HitReading.lookup`), as far as the query reaches:
cells holding rows within reach of the pointer, edges included
(`CellIndex.forEachIn`, which passes over empty cells), measured to the
part of their rectangles inside what was drawn (the image of the cells
the plot shows and a highlight's cells, each cut to the mark's clip,
never the box around them; nothing where none show: `cellsCover`);
candles drawn one by one only where geometry
draws them (positions in view and beside it whose bodies reach the plot),
each candle, merged or not, measured to what it paints (of coincident
candles, falling ones painted over rising ones);
distributions by the part of their extent the clip keeps (violins by
what it keeps of their fill, outline, and inner marks instead), and of a
highlighted selection's shape drawn over them, which ranks over every
series' whole and widens the bounds; contour
lines by what the clip keeps of their strokes (none of no width; only
lines geometry draws in the view), bands by the region
holding the clip's point nearest the pointer, else by their edges the
clip keeps (`clipSegment`, with their outline) within reach, where some of the band shows
beside them (a hole's edge naming the region around it); error bars only where drawn (stems whose clip keeps only an edge
not at all) (positions geometry draws, not
in an axis break, caps only where they have length), each mark's shapes
cut to the plot, or to the chart with a `clip` of `"chart"` or `false`
(`clipBox`), and of
error bars or rugs as near, the one painted last (a highlight's selected
rows over the others, as tooltips rank them); violins measured as drawn,
each whose extent is within reach, before the nearest is chosen. A
heatmap's cell is an aggregate named by its x and y values: a band's value
(a category, number, or time; a calendar's `day:`, `weekday:`, or `month:`
key), else the cell's, never a label, which locales and rounding change.
Layout marks pick through
`itemAt` (`pickItem`, `marks/layout-mark.ts`): rows for marks whose items
are rows (`LayoutMark.rowItems`: map layers, 3D points and lines' samples, with the layer's
mark key; a map of one layer names it for items that say none), else
their item keys. A layout pick is a hit or none, as `itemAt` gives it: a
panel holds one layout mark, so no distance ranks it against another
mark's items, and its reach is the tooltip's; its decorations' records come
after it, picked above it. Pickers will test the remaining
geometry by kind and ask `partOf` what was hit; nothing in the library
reads records yet.

`LayerEdges` (`marks/series.ts`) fixes how a stack will mark positions
where it has no support (some shown layer lacks a row there): NaN edges
in every layer, which drawing, domains, and traces already read as gaps,
as tests pin. No stack writes them yet.

## Encodings

What marks draw beyond constant paint belongs to the **feature compiler**
(`marks/features/`): channels by field, scale, condition, or a list of
them; rank tests; scales of
categories; looks by series or row (`style.by`); markers; runs
(`continuity`, `where`); labels' formats other than Intl options and
number patterns. A live chart loads it before
drawing a configuration that uses any of it, as it loads the guide
compiler; static output brings both (`render/compilers.ts`). The hooks in
the core cost the line entry about 870 bytes gzip; the compiler chunk is
about 53 KB gzip.

**The contract** (`model/features.ts`):

- A mark asks for the compiler with `Mark.featured` (options only the
  compiler draws, or a `color` naming a field; a color the browser reads,
  `"tomato"` as `"#ff6347"`, the mark draws itself). `needsFeatures(config)`
  adds scales other than x, y, and yRight.
- `model.lacks()` says which compilers a configuration needs;
  `model.use(guides, features, page)` hands them over. `dom/chart.ts`
  imports what is lacking once per page and keeps the last frame (or none)
  until it has; a compiler that fails to load or refuses the configuration
  rejects `chart.loading`.
- `FeatureCompiler.compile(config, marks, previous)` runs when the model
  configures, keeping unchanged scales. Each frame,
  `CompiledFeatures.update(theme)` runs before series resolve, and
  `of(mark)` gives `MarkFeatures` (`palette`, `attach`, `format`).
- `SeriesFeatures` are hooks the core calls where present: `geometry`,
  `trace`, `band`, `extent`, `across`, `drawn`, `markerRows`, `pathEnds`,
  `curved`, `takeTrace`, `shown`, `rows`, `points`, `key`, `swatch`.
- The compiler imports code only from modules no line chart imports
  (`data/expression.ts`, the channel code it shares with grids in
  `encoding/`, symbols' names and shapes in `spec/symbols.ts` and
  `draw/symbol-shapes.ts`, `format/patterns.ts`); the chart's
  code reaches it through `FeatureKit`. A module imported by
  both would become a chunk of its own, which `test/architecture.test.ts`
  prevents.

### Channels

Every channel compiles through `compileChannel` (`encoding/channels.ts`,
which grids' looks compile through too) into one of: a constant; a
category field through an `OrdinalScale` (outputs per dictionary code, so a
row's value is an array lookup); a number or time field through a
`ChannelScale` (`encoding/channel-scales.ts`); an identity scale (values as
they are); the series' names through a scale; a condition, compiled once
and read per row; or a list of these. What only charts do with channels
(series tails, legends' display colors, outputs checked per channel)
stays in `marks/features/channels.ts`.

- Every output is checked against the channel drawing it (`outputProblem`
  in `spec/channels.ts`): constants, both branches of a condition, a named
  scale's `map` and `unknown` for each channel reading it, and identity
  values as rows give them.
- Identity scales infer no series and make no legend entries.
- **Lists** (`{ kind: "list", entries }`, one entry or more) give each
  item the first defined output of their entries (an entry's scale gives
  values it does not map none, so the next is read), and looks are
  numbered by the outputs interned. An entry after one that always gives an
  output (a constant, the series' names, a condition with `otherwise`) is
  refused. A list never makes series: scope reads its last entry where
  that names the series' colors (`seriesTail`), and that entry alone
  colors series, legend swatches, and the items the other entries leave.
  The other entries' fields read through the tail's scale add no values to
  its domain at compile (`unread`): they take places as rows ask, after the
  names of the series made in the frame, so those keep their palette
  places (series made later follow, as in any shared scale). Each scale read in a list shows an explanatory key
  (`RowStyles.keys`, `MarkFeatures.listKeys` for lines, areas, regions,
  and custom marks, the points' `#keys`).
- **Conditions** without `otherwise` give no output where they fail. A
  **rank test** (`ranks.ts`, `Rank`) keeps a heap of the n rows' identities
  over the mark's rows (`mark.rows()`), the nth first. `update()` brings it
  up to date each frame; appends offer only the new rows while the n
  survive the drops, and anything else reads every row again. Its
  revision changes when the nth value does.
- A scale's domain is its explicit `domain` (closed: others take
  `unknown`), or the fields' dictionaries in the order marks read them. A
  value keeps its place once it has one, and scales read whole tables, so
  colors resolve before facets split rows and streaming never recolors.
- The default scales (`"color"`, `"symbol"`, `"dash"`) are made when first
  read.
- **Channel scales** are the chart's scales with a `range` (`linear`,
  `log`, `sqrt`). Each field read through one registers its mark's rows;
  `update()` takes the union of their extents (cached per rows revision)
  as the domain each frame, before series resolve, and bumps the scale's
  `revision` when the domain or a ramp's colors change. Caches of looks
  key on the sum of their channels' scale and rank revisions
  (`channelRevision`), so they
  read again only then. Outputs are functions built once per read
  (`numberOutputs`, `colorOutputs`): numbers kept within the channel's
  limits, colors from a 256-step ramp of the stops, mixed as marks' ramps are
  (`rampBytes`, `scale/mix.ts`). A missing
  output draws the mark's own paint; points leave the row out.
- **Rows' looks** (`row-styles.ts`): bars, and regions over a table
  (`rowLooks`, `MarkFeatures.rowLooks`), number each row's look; regions
  draw a rectangle geometry per run of consecutive rows of one look, in
  row order. Their legend entries by label take the look of the first row
  holding each (`CompiledFeatures.labelLooks`, which the legend asks).
  Scaled channels number looks by output, so a ramp's rows take at most
  its 256 steps.

### Looks and style runs

- **Per series** (`series-styles.ts`): from channels that do not read rows.
  A `style.by` field must be constant within a series (`series-varies`
  otherwise), checked once per table version, then over appended rows.
- **Style runs** (`runs.ts`): channels that read rows give a series runs,
  each the row it ends at and its look, interned by content (no row arrays;
  16 bytes a run). A piece of line takes the look of the observation it
  arrives at; a step's hold takes the look of the value it holds.
- **Drawing runs** (`run-paths.ts`): each run is reduced apart
  (`reduceRuns`), so level of detail keeps every run; curves and steps are
  built over the whole path, so tangents are shared. Where runs meet on two
  straight segments (turning at most 120°, longer than the cut), each
  stroke goes half a stroke past the boundary and leaves out a square
  cutting the corner (`Drawing.holes`: SVG `clipPath`s, canvas and PDF
  even-odd clips), so the join is painted once and translucent looks do not
  darken seams. Elsewhere the later run paints over the earlier. Dashes
  carry across boundaries (`LineGeometry.dashOffset`).
- **Bars** (`row-styles.ts`): a look per row numbered in mixed radix (an
  `Int32Array`), one rectangle geometry per distinct look.
- **Points** (`points.ts`): `PointLooks` give each row's color index, area,
  opacity, and shape.

### Runs

`continuity.ts` keeps a flag per row (drawn or not); appends test only new
rows. Each series' runs are found once per table version: neighbors break
past `maxGap` or across a `breakBy` boundary. `tracePath` reduces each run
apart, so reduced lines never bridge a break and nearest-point indexes skip
rows not drawn. A `where` crossing is placed where its comparison changes
sign, interpolated on linear curves and at the end of the held interval on
steps, in drawn coordinates (logs on log scales, time shown across breaks),
so bands and lines meet. Runs keep a byte per row and 12 bytes a run.
Streaming 100 rows a tick into a 100,000-row window costs about 0.4–0.5 ms
with `where` or calendar breaks, 0.17 ms without (Node).

### Markers and provenance

Markers stand at the observations the reduced line keeps. The reducers name
the series position of each point they keep (`PointSink.push`), and where
markers, runs, or series labels need it, the compiler traces through a
recorder (`marks/features/provenance.ts`) that keeps those positions (4
bytes a point), so markers know their rows, series know which rows end
their paths, and labels know which observation owns each edge point.

## Band axes

A categorical field on a position channel puts the axis on a band scale of
category indices. The labels are the categories the axis' `domain` lists,
in that order, then the union of what the marks on that axis contribute, in
order of appearance (each mark's in its table's dictionary order, or with
`order: "rows"` in order of first appearance among its rows: a pass over
them per rows revision, ending once every category has appeared, which
reads each row's band from the mark's cached ordinal; `guides/band-order.ts`,
which the guide compiler brings to charts asking for it). Panels with scales of their own hold their groups'
bands in the chart's order, or in rows' order each group's own, ranked by
each band's first row in the mark's order of rows (`PanelBands`), so a
group's places need not ascend with the chart's bands; where they do not
(`BandPlaces.ascending`), traces, picking, highlights, and the heatmap
keyboard go by place. Bands are identified by raw value, so
values whose formatted labels coincide stay separate. Each row's band index
is computed once per table version (4 bytes per row). Labels thin to every
k-th band when neighbors would meet, those along x only where they meet turned too
([Category names along x](layout.md)); the widest label is found once
per band list. Of over 1,000 (25,000 once a chart has measured some, whose
widths its measurer keeps), those in Latin, Greek, or Cyrillic letters are
measured only where their characters' widths, each after the one before it,
add up to more than the widest found, and all others are (`widestLabel`).
A categorical axis cannot be shared with marks placing
numbers along it.

Waterfalls compute their balances before panel band placement, in chart
band order. Their position axis therefore refuses `order: "rows"` in
panels with scales of their own; `scope: "chart"` or no `order` is required.

- **Lines and areas on bands** draw rows in band order: rows already
  ascending keep their order, others are sorted into a 4-byte-per-row
  permutation kept while the bands and rows are the same. The series is
  then sorted along its positions, so binary search, level of detail, and
  min/max indexes serve it.
- **Band slots** (`marks/band-slots.ts`). Marks sharing a category axis
  plan their slots together: each mark taking one says how (`Mark.dodging`:
  the axis of its bands, owner or companion, its group, whether its series
  split its share). Owners (bars, box plots, boxen plots, violins) take a
  share of the band each in mark order, a named group one share, and
  companions (dodged points, lines, areas, error bars, segments) the share of the one
  owner splitting rows by their series field, else one of their field's.
  Within a share, series stand by their partition's values (the identity
  scope of their series field), in mark then series order. The plan is
  made once per `GroupSeries` (one per subplot and scene, which facet
  panels share) and band scale, from visibility alone, never rows, and
  looked up by mark and series key, so geometry, picking, inspection,
  selections, labels, and the navigator read one panel's slots. Bars,
  distributions, and error bars import the planner; lines, areas, points,
  and segments read it through the feature compiler (`CompiledFeatures.slot`),
  which charts with dodged ones load, so a line chart carries none of it.
  Bar marks on a number or time axis that ask with `dodge` join the same
  plan, which also names a share's peers and how many lanes a column of
  them holds; their placement merges the peers' distinct positions and
  plans one grid of columns over them (`bar-columns.ts`). Other bars on
  number and time axes, and histograms, split their own positions
  (`BandShares`).
- **Dodge and jitter.** Points, error bars, lines, and areas spread series
  across their share of each band; jitter uses a hash of the row's
  identity and a seed, so placement survives redraws and drops. A dodged
  line is traced on a frame whose position scale is shifted by its slot,
  in pixels. Picking and inspection read the same slots (`displace`,
  `maxDisplacement`).
- **Swarms** (`marks/swarm.ts`) lay points out per panel in pixels, low
  value to high, each at the free offset nearest the center: placed points
  within reach block spans of offsets, both ends sorted and swept. A point
  with no free place stands at the edge and does not join the window,
  which holds at most 512 points: O(n k log k) per band. Offsets are cached
  per panel with the inputs that made them. `herceg.express`'s `swarmplot`
  runs a Python port of the layout to warn when points do not fit,
  cross-checked against a fixture of this one's output.

## Lines and areas along y

A line or area with `orient: "y"` keeps the chart's x and y in its series
(`values` is x, positions y; `ySorted` says whether y ascends). The mark
traces it with the x-tracing code on a transposed view and frame, then
swaps coordinates back, so level of detail reduces by pixel rows, monotone
curves are monotone in y, and `"step-after"` holds a value up to the next
position (as an ECDF of y needs). An area along y closes at x = 0 through a
lower edge of its own. Tooltips default to `"nearest-y"`, which scans each
series (no index serves y yet). Such marks use the left axis only, as
horizontal bars do.

## Bars

Bars are horizontal when their `y` is a category, as in Plotly Express: the
mark keeps series in chart coordinates (lengths in `x`, band indices in
`y`, stack bases in `x0`), so extents, picking, and inspection need no
notion of orientation. An x axis measuring bar lengths takes the y axis'
defaults (includes zero, rounds its ends, draws grid lines). Category
labels longer than 30% of the chart's width are shortened.

On a number or time axis, one plan per scale, roster size, and pixel
ratio (`marks/bar-columns.ts`) places automatic unstacked bars. The
positions in view (a sorted column's read where they are, others copied
and sorted once per table version) are cut into runs wherever neighbors stand more than two columns apart. A run whose
groups fit, none past the midpoint to a neighbor and each bar at least a
CSS and a device pixel, stands apart; groups standing apart share one
width, 80% of the smallest gap beside any of them (2 to 64 px). Other runs
are drawn in a grid of columns, a lane per side-by-side slot, each lane
holding its rows' range per side of zero (nearest and farthest tips), so
drawing is bounded by the plot's pixels. On axes without breaks or
logarithms, series of 4,096 rows or more in the order of their positions
read a column's tips from their [min/max index](data.md#minmax-indexes);
columns holding bars on both sides of zero, or another row whose tip is at
the same pixel (lengths past what is drawn), are read row by row. Lanes start at the plot's first
whole device pixel and are at least a CSS and a device pixel wide, on
SVG's tenth of a pixel (whole device pixels at whole pixel ratios), so
lanes side by side share their edges in every renderer. The cut, checked
again against the columns' painted edges, keeps a column from reaching a
group standing apart, also where the grid's end column holds positions
past it. Column geometry is split by side of zero, so value animation
moves no lane across it.
`BarPlacement.start` and `thickness` give every consumer, from drawing to
picking (`partOf` resolves a lane to a row by the pointer), tooltips,
lasso anchors, and highlights, the same place. Stacks keep the smallest
gap's width, at least 2 px. Stacked series split by a category share one
pair of table-sized top and base arrays. `width: { px }` bars are that
thick through dodging; drawing, picking, the navigator, and exports read the
same rectangles. Outlines on chosen sides are a mask per rectangle
(`sideMask`, `draw/rect.ts`) that every renderer traces (`traceSides`);
regions use the same outlines.

Bars, histogram bins, and waterfall steps say which axis their positions
are on (`RectGeometry.along`), as candles' bodies do; boxes, which are thin
where their values are close too, name both axes. Where the thinnest of a
geometry is under half a pixel along such an axis, SVG and PDF paths have as
many decimals along it as err by less than 5% of its thickness, up to six
(`thinDecimals`, `draw/rect.ts`); elsewhere they keep their usual ones. A
waterfall's connectors take the decimals of the bodies they join.
The thickness is read from the rectangles written, so frames of moving bars
are right too. Bars are not merged by pixel as crowded ones on a number
axis are: a category axis draws every bar on a canvas, and each path stays
the one its item, title, and highlight are read from.

## Heatmap cells

A heatmap's number or time axis holds cells (`marks/heatmap-cells.ts`): one
per distinct finite value, ordered, found again when the table changes.

- **Edges.** Without a step, a boundary lies halfway between neighbors,
  computed once and shared, so no value falls between cells; the ends
  reach as far out as in. With a step, a cell reaches half a step, or
  halfway to a closer neighbor. A lone value spans the room `usableDomain`
  gives it (on a log axis, a decade each way), so a stream's first row
  draws. Edges depend on data and the kind of axis, never the view.
- **Lattices.** Values within a millionth of a cell of an even lattice are
  its slots, drawn per slot (see [Heatmap rasters](rendering.md#heatmap-rasters)).
- **Bounded cells** (`x1`/`x2`): a cell per distinct lower edge reaching to
  the upper edge its rows share; inconsistent edges or overlaps are refused.
- **Reduce.** Rows sharing a cell combine through the cell index: each
  cell's value is written at its last row with a value and the others read
  as missing, in a copy of the values (8 bytes a row) made only when some
  cell has several rows. Faceted sums share one ramp over every panel
  (`Mark.splitPanels`).
- **Extents.** The y extent of an x range reads each x cell's lowest and
  highest y cell (two Int32 per x cell), so automatic y follows x without
  scanning rows. Heatmaps are `tight`: automatic domains end at cell edges.
- **Updates** (`marks/heatmap-patch.ts`). When the scene is built after
  table changes, the cells are patched from what the changes add up to
  (the [change journal](data.md#tables)): each axis merges the
  values that came into its distinct values and renumbers the rows kept
  (one copy, and a subtraction when the values kept stay in one run, as
  when a window slides); the cell index keeps its order, leaves out rows
  that left, and inserts those that came by cell and position; shared
  cells reduce again from the rows of each cell touched. The result is
  the cells, index, and values a rebuild makes, and the cells touched go
  to the image ([Heatmap rasters](rendering.md#heatmap-rasters)). Cells
  are built again past an eighth of the rows, on a reset or an insertion,
  more than 16 changes behind, and when bands change order; heatmaps of
  facets' or views' rows, calendars, uneven axes, and bounded cells are
  always built again. Patching is a chunk of its own, loaded by the first
  change a heatmap or 2D histogram sees (`marks/heatmap-updates.ts`): a
  mark's first frame (mounting, a static export) and charts whose data
  never changes do not load it; a mark exported again after a change
  does. Until it has loaded, a change builds the cells and image again,
  as a chart drawn afresh would; the change after it loads builds the cells
  it then follows, and later changes patch them. Nothing waits for it.
- **Uneven axes** (`Places`). Around time breaks and on log axes, edges and
  lattices are found among the places the axis gives values: the time shown
  (`Breaks.collapse`), so cells meet at seams, or their logarithms
  (`LOG_PLACES`), so halfway is halfway on the axis. Values without a place
  (inside breaks, or at or below zero) have no cell, nor do their rows
  along the other axis. Cells between edges on
  a log axis also keep the edges given, which they draw and name.
- **Calendars** (`marks/heatmap-calendar.ts`) convert each distinct instant
  to its wall-clock day once, and places it along the calendar and across
  it; `orient` puts those two sides on x and y. By weeks, the cells along
  it run from each week's start to the next (a lattice only when every week
  is seven days, as in UTC) and seven weekday bands cross it; by months, a
  band per month and a band per day of the month. Weeks along y make the
  axis' automatic domain descend (`Mark.descends`). Calendar bands carry
  keys of their own (`weekday:mon`, `day:1`). Brushes select a calendar's
  rows by cell centers, as a row set.
- **Borders** (`calendarBorders`) are found from the units, not the cells:
  by weeks, in the week each month, quarter, or year in view starts and the
  one after; by months, between each two months drawn side by side. There a
  walk over the bands the panel shows, in their order, joins neighbors into
  one line, so bands a panel or axis leaves out or adds break it. They are
  segments over the image, which nothing picks.

## Contours

`marks/contour.ts` reads a rectilinear grid (from a table's distinct x and
y, refusing grids under a quarter full, or a matrix as it is).
`marks/contour-trace.ts` traces marching squares in grid units (an index
and a fraction), so uneven spacing interpolates by distance and projection
comes later.

- **Log axes.** The rows both axes place are found once, for the grid, the
  extent, and automatic thresholds (`onLogs`, with which heatmaps place
  cells too). Tracing is the same; what goes between grid units and values
  interpolates by logarithms (`along`, `gridUnit`).
- **Cells** with four finite corners are traced; others are holes. Saddles
  are resolved by the bilinear interpolant at the saddle (the asymptotic
  decider), decided from corner differences scaled to the largest, so
  shifting or scaling a field changes no topology; overflowing differences
  use halves.
- **Lines** are stitched through a node id per grid point and edge, so
  neighbors meet on the same crossing without comparing coordinates; higher
  values lie on the left.
- **Bands** are the rings at or above the lower threshold with those of the
  upper, filled even-odd: disjoint polygons with holes, without polygon
  clipping. Where both ring sets run along the grid's ends or holes, those
  rings are taken apart into chains and stretches, cancelled where both
  cover a line in opposite directions, and joined into the band's own rings
  (`bandRings`), so each piece is counted and anchored apart.
- **Skipping.** 16 × 16 blocks keep their value range, so a threshold
  outside a block skips it; tracing costs what the contours cross.
- **Storage.** Float32 points in grid units, 8 bytes a point and 29 per
  ring or line. Traces are kept per grid and thresholds until the table
  changes, and handed to a mark of other colors; zooming only projects,
  caching projected points per scale and leaving out rings whose boxes are
  out of view.
- **Picking.** Regions are anchored on a crossed cell edge; an index of
  16 × 16 blocks lists the rings and lines crossing each, for even-odd tests
  and nearest-line search. Opaque bands are outlined half a pixel in their
  own color to hide antialiasing seams. A click, a pin, or a selection of
  items or series names the band by its two thresholds or the line by its
  level.
- **Drawing.** Every renderer and export draws the traced geometry as it
  is, every vertex in view at every zoom: a noisy field keeps millions (a
  1000² noise field at 10 levels, 7.5 million). A band is one polygon shape
  of all its rings, one path on canvas: its rings left open when only
  filled, closed in joined paths of 25 when bordered (see
  [Rendering](rendering.md#renderers)).

## 2D histograms

`marks/histogram2d.ts` bins x and y with the one-dimensional bins
(`data/bins.ts`) and counts in one pass into a dense Float64 per cell (at
most 1,000 bins per axis). Cells holding something become the series, with
centers as positions and measures as values, painted through the heatmap's
raster code (`AxisCells`) and found through a `CellIndex`. The color scale
runs from 0 to the fullest cell of every panel, so facets compare.

**Bins on log axes.** Bins are counted before scales are made, so a chart
says which of a mark's axes are logarithmic (`BandContext.log`), as its
subplot sets them. A mark of every subplot is resolved once: where they
differ in an axis it reads so (`Mark.readsLog`), the chart is refused
(`Panels.check`). A log axis' bins are those between edges above zero
(`binsOn`), each centered at the middle of its edges on the axis: drawing,
picking, and naming then read edges and centers alone, whatever the axis.
Multiples of a width begin at the first above zero (`leastOf`). In two
dimensions, rows outside what is given along one axis, or without a place
on it, are out of both ranges before any bin is chosen, on linear axes too.
Counts are kept for each kind of axis charts draw the mark on. A click
reads what its bin groups by from the series drawn. A key alone (a
selection's item, an export's) says it only where all the different
binnings charts hold of the current rows read it alike (`Binnings`).

**Selection in cells.** Heatmaps and 2D histograms draw a store's selection
as the cells holding selected rows. Each cell's count of selected rows is
kept with the cells, with a copy of the bytes it counted (a byte a row),
and moved by the rows whose byte changed: a brush step compares the bytes
four at a time and finds the cells of only the rows that left or joined,
and the image is neither placed nor painted again. The counting loads with
patching, on the first selection change; until then each step counts every
row. It reads no membership history: pages reading lineage load that
eagerly, and the patching chunk importing it would split it out of their
first chunk. Other selections, weighted 2D histograms, cells that changed
with the table, and another membership count every row.

## Hexagonal bins

`marks/hexbin-grid.ts` is the grid: pointy-top hexagons whose centers lie
on two staggered lattices over an extent fixed in data coordinates, and
one function that classifies a point (nearest center by Δu² + 3Δv², ties
to the whole lattice, then the lower column and row) for both counting
and picking. At most 32,768 candidate cells are allowed, checked before
anything is allocated (`marks/hexbin-input.ts`, which validation reads
without the grid). The grid is the level of detail: counting is one pass
over the rows, and zooming, resizing, and hovering project or classify the
grid's cells without reading a row.

`marks/hexbin.ts` keeps per candidate cell a typed count (and for sums and
means a Float64 sum), and per input a packed next-row link with each
cell's first and last row: about 4 bytes a row (38 MiB for 10 million)
plus the cells, so that a click names exactly a hexagon's `k` rows in
O(k) (`Mark.members`, which `model/point-rows.ts` reads before scanning
with `summarized`). Appends to the table (from the change journal,
`data/changes.ts`) classify only the rows they add while the grid stays;
drops, edits of the fields it reads, a view's changes, and an inferred
extent the new rows widen count again. Hexagons draw as polygons
(`draw/polygons.ts`), one geometry per color, whose corners come from
tables of the lattice's half columns and sixth rows so neighbors share
them exactly, each stroked in its own color, where that is opaque, to
close antialiasing seams.
A hexagon's item key names its grid (extent and size) and its place on
it, so a pin finds no other hexagon once the grid is rebuilt otherwise;
its provenance condition is null, since no condition on `x` and `y` says
which rows a hexagon holds.

## Dendrograms

A dendrogram reads a SciPy-layout linkage. Its module validates the tree
and caches the band order (first child before second) until the table
changes; traversal and placement are iterative and linear in merges. It has
no series, legend, or inspection; `describe` reports leaf and merge counts
and the height range. Heights are the mark's extent on the height axis,
placed through its scale when linear, so views move them. With `side` top
or right, the mark asks for a descending automatic domain
(`Mark.descends`). Over a band or log axis, heights normalize in plot
pixels. Geometry is three packed segments per merge.

## Annotations

Rules, regions, and text share one model (`marks/annotation.ts`). Each
place is a value, a field, or a coordinate (`spec/place.ts`: `data`,
`field`, `fraction`, `px`, each with `offset`), resolved through
`coordinateAt` (`layout/position.ts`). With constants only, a mark draws
one item and reads no table; any field makes one item per row. The spec
loader binds a table only to annotations that read one.

- **Domains.** Only `contributeDomain: true` counts; otherwise extents
  count only where no other mark has one (`Mark.domainFallback`).
- **Room.** A rule label outside the plot asks for a track beside the y axes
  (`Mark.room`); `Frame.outside` says where labels go.
- **Drawing.** Regions are rectangles drawn with data, cut to the plot
  unless their `clip` says otherwise. Rules and text are guides: SVG above
  the data, not cut, and left out while their place in data is outside the
  view; at pixels or a share of a frame they draw wherever they are, and a
  `clip` cuts them instead of leaving them out. Plain rule labels are placed by every renderer from the same plot
  (`ruleLabel`, `RuleGeometry.labelIn`), so SVG, Canvas, PNG, and PDF agree.
  `colorChannels` (`scale/color.ts`) parses colors without DOM APIs;
  `cssColor`, for static output, their names too, which live charts leave
  out (`scale/color-names.ts`).
- **Placement.** `shiftInside` (`layout/placer.ts`) mirrors a rule's
  label across the rule, then moves any label in. Labels of an overlap
  group in which some label hides or moves (named, or the panel's labels
  naming none), bars' value labels too, are placed by the panel placer
  (`placePanel`, see [layout](layout.md)), by priority, then mark and row
  order; moved labels try their kind's near places, then farther ones,
  with a leader line when asked.
- **Styled parts.** A label whose `content` parts carry styles is written
  by the feature compiler (`marks/features/part-text.ts`, lazy) as a
  `PartText`: each part measured in its own font, lines as tall as their
  tallest part. Marks place it as a block (its box, padded or bare) and
  lower it to the text items painters already draw, one per part, with
  every part's halo first (a halo-only item, filled `transparent`) so no
  halo covers a neighbor. Painters are unchanged; PDF draws a halo even
  for text of no fill. Rules, text, regions, bars, and series labels take
  it; tick labels do not.
- **Description.** Annotations have no series. The text alternative lists
  them (up to ten items each) after the series summaries, per panel in
  charts with panels (up to twenty panels).
- On a category axis a constant is a band index (as in Plotly) and
  `{ data: "Feb" }` a band by value.

## Custom marks

`custom()` emits paths (SVG path syntax) and text, which become one
`shapes` geometry drawn as SVG elements or through `Path2D`, so custom
shapes follow renderer choice, clipping, and export. The mark builds series
as a line does (`SeriesSplitter`, `buildSeries`): over one x field and y
fields, a series per y field; over other fields (ranges), one series, or
one per value of the series field, each row an item. So legends, colors,
hiding, tooltips, events, the keyboard, facet splits, domains, and
summaries come from the chart's series code. `draw` receives read-only
series views made per draw.

**Items.** Shapes drawn inside `item(series, row, draw)` are that row's
item. A geometry's items (calls' starting shapes, series, and positions)
stay with it in a `WeakMap`; `custom-shapes.ts`'s `ShapeIndex` finds each
item's box when first asked (a `Float64Array`, 32 bytes an item) and,
over 256 items, files them in a grid of cells of at least 32 px over the
chart's box, so a query tests the few items near
it; their paths are traced again for the exact test
(nonzero fills, strokes with butt ends and round joins, curves and arcs
flattened to a quarter pixel near the query and to chords elsewhere, text
by its box) rather than kept. The picker reaches
them through `pickItem` (the nearest stroke within slop above the first
filled shape holding the point, which a shape reached from beside counts
as only where none holds it; a mark of points
that drew no items, its series' nearest point within 3 px; ranges, only
their items), and `partOf` names the item of a shape. Range marks are inspected as `"point"` tooltips with the
mark's `place` (the item's box, inside the plot) and `pick` (the item
exactly under the pointer, its tooltip at the pointer) hooks, so tooltips
and the keyboard read items by shape. `summarize` writes the text
alternative's sentence for ranges and points along category y (counts,
categories, and each value axis' extent over its fields), and `draw`'s
series views give a panel's own bands as its places (`placeAt`). A
highlighted selection's rows come
from `Frame.highlighted`; shapes of unselected items are dimmed by the
marks' `DIM`. `encode` compiles through the channels above
(`features/encoded.ts`), read per table version, theme, and scale
revision. `zero` puts zero in the domain through `Mark.zero`. Since shapes
between points are unknown, y extents take in the points just past the
view. Specs hold only the type, id, and series fields, so Python cannot
make custom marks. Custom marks
implement the internal `Mark` interface with a spec of only a type and an
id (`MarkIdentity`).

**Redrawing.** A custom mark keeps a drawing revision (`drawingRevision`),
which `redraw()` raises before telling its subscribers: the charts drawing
it, which subscribe to their custom marks as to their tables. A chart told
of it counts a revision and draws its next frame; a value transition
playing draws on (see rendering.md, "Animated values"). Drawn records are
current only at the revision they were drawn at (`ChartModel.whileCurrent`),
so input waits for the frame drawing the new `draw`; anchors, which read
the frame on screen while values move, take its geometry whichever `draw`
drew it. The adapters' `<Custom>` builds its mark with a `draw` and a
`pointText` that call those the adapter holds for it. React and Vue build
marks from elements each render; at commit, marks are matched by place as
built-in marks are, a `<Custom>`'s mark is kept while the element's other
props and whether it has a `pointText` (as `canonical` wrote them when it
was built) are the same. A Svelte mark component owns its mark: `<Custom>`
builds a new one only when those change, each with a `draw` and a
`pointText` of its own, and the chart reads the latest with the mark.
Once the chart takes an update, each kept `<Custom>` mark is given the
latest `draw` and `pointText`, with `redraw()` when they changed; options
the chart refuses (`update` returns false), and props a component refuses,
leave its marks calling what they called. Marks passed
as `marks` are the same only as themselves.

**Segments** (`marks/segment.ts`) are a built-in user of the same core:
`customCore(table, options, view, core)` makes the custom mark's class
with a `CustomCore` (the mark's spec, its draw channels, the fields value
transitions read, a color for every series, and the noun its text
alternative counts), and the segment module adds only its options, its
checks, and a `draw` that writes one filled outline per row (body, heads,
and dots wound alike). Where the core's users differ, code asks
`Mark.shapeLayout` ("points", "wide", "ranges", "none") rather than the
spec's type: the feature compiler, transitions, highlights, selected rows,
and tooltip writers. A segment's widths compile as draw channels named
`from` and `to` (or one `width`), reported as `width.from` and
`width.to`; caps given by row as `caps.from` and `caps.to`, whose outputs
the segment module checks itself (`DrawChannel.check`) and turns into
sizes once per draw; their fields are left out of what transitions match
rows by, so a cap changes at once while its row's ends move. Widths as shares of the band are read in the band of
the frame being drawn. `minLength` moves a row's ends apart in pixels as
its outline is written, so what reads shapes (picking, boxes, exports)
reads the length drawn, and packing and domains read the values. Packed and dodged segments are drawn moved within
their bands, and what reads their places reads the drawn shapes, so the
mark has no `displace`: a panel's rows are packed as its scene is drawn
(`marks/pack-lines.ts`), and the frames of a value transition keep the
new scene's lines. Unlike custom marks, segments have a spec, so specs and
Python make them.

## Layout marks

Layout marks (pies, treemaps, sunbursts, trees, gauges, funnels, radars, Sankey
diagrams, networks, maps, and 3D charts) place their own geometry in a
**room**. The model gives one a `LayoutFrame` (bounds, the rows to draw,
theme, text measurement, hidden keys, stable colors per item key) and draws
the `LayoutResult` it returns (geometry, an item lookup by pixel, items in
reading order, a summary). The room is the space below the chart's title
and legend, or a panel's plot in facets and subplots. A panel holds marks
along axes, or one layout mark and its decorations.

What a tooltip or keyboard cursor is on is an `Inspection`: an axis
inspection (a position and each series' point there) or an item inspection
(an item's key, value, label, and an SVG outline for the hover highlight).
Arrow keys step through items in reading order.

| Mark | Data | Layout and drawing |
| --- | --- | --- |
| Pie | Totals per category, cached per table version | Arc geometry, six floats per sector, drawn as SVG `A`, canvas `arc`, PDF cubics of at most a quarter turn. Gaps move each slice's sides inward, so they show what is behind. Labels spread per side (`layout/pie-labels.ts`). |
| Treemap, sunburst | Packed tree arrays over the rows (`data/hierarchy.ts`): parent, depth, children offsets, a parents-first order, each row's node | Squarified or slice-and-dice (`layout/treemap.ts`) or adjacency partition (`layout/partition.ts`), writing packed boxes or spans; rebuilt only when the table changes. Each item's paint (`marks/tree-paint.ts`): its color group (a level of the path, or the top level), a measured opacity in 8-bit steps, and its leaf or branch look; items are drawn in batches by depth, color, and look. Canvas painters (`draw/tiles.ts`, `draw/rings.ts`) round gaps to whole device pixels from the context's transform, a treemap's about the middle the layout wrote once for both neighbors, so they meet it alike; SVG and PDF draw the same geometry unrounded. Labels of parts and styles are written by `marks/features/tree-text.ts`, which the feature compiler hands to the marks that ask for it, so plain names cost nothing. Items are reported as `ItemInfo` (`LayoutResult.items`): boxes as drawn, sectors with their ring's radii before gaps. |
| Tree | The same tree arrays; per draw, each node's row, neighbors, and radius | A row per leaf and a level per depth in linear time (`layout/tree.ts`), placed along the direction it grows and across it, so all four share one path. Branches are one stroked path (two with a selection), nodes points with radii and colors of their own, the hollow ones apart. Names that fit their own rows are taken first, then, leaves together and branches level by level, those standing clear of the names taken, so rows closer than a line name every second or third and measure no more; names wider than their rows stay between two levels, and give way where they would touch one drawn. The levels take what the names before the first and after the last leave, down to a least distance apart. The pointer reads a level's nodes by a binary search over their rows, then the names drawn. What the three tree marks share (totals, paint, names, drilling, selections, summary) is `marks/hierarchy-mark.ts`. |
| Gauge | The last finite value, scanned back from the last row each scene (no state) | Arc geometry; the track is drawn only beyond the value, since antialiased edges under the value's arc would fringe it. |
| Funnel | Stage totals per table version | One rectangle geometry over a shapes path of connectors. |
| Radar | Packed arrays of the values rows give, by series and spoke, rebuilt on change | Existing geometry kinds (lines, shapes, points), so renderers need no radar code. The radius is the largest leaving room for spoke labels, each label's outward edge bounding it linearly (`layout/radar-labels.ts`). |
| Sankey | One pass: names to nodes once per dictionary code, rows of a pair adding to one link | `layout/sankey.ts` follows d3-sankey (cycle links dropped by depth-first search, longest-path columns, six relaxation passes). Link stacks re-sort once per column and keep offsets in both stacks, so a hub of thousands of links costs milliseconds, not quadratic time. Values are fractions of the largest link, so sums near the largest double stay finite. Links are bands of two cubics; picking solves the curve's x with Newton steps. |

### Items as drawn, and decorations

Pies, funnels, treemaps, sunbursts, and trees publish their items' geometry
(`LayoutMark.publishes`): `LayoutResult.items()` builds each drawn item's
`ItemInfo` on first ask, so frames nothing reads build none. The scene's
panel names its layout mark and that list (`Panel.items`); `getItems`
copies the list of the scene on screen with its revision, and custom marks
read copies through their frame (`Frame.items`).

Decorations (`model/decorations.ts`) are the text, rules, regions, and
custom marks beside a layout mark: marks whose places are all items,
fractions, or pixels (`Mark.follows`, the layout marks whose items they
name). `checkDecorations` refuses the others in a chart, facet panels, or a
subplot of a layout mark, and places on items of marks elsewhere or of
marks that publish none, naming the way in; a chart without layout marks
refuses item places as it draws them. They draw with a frame of their own
whose x and y scales throw (`noScale`) and whose `items` look items up by
their names, after the layout mark, painted by `zIndex`, and their records
follow the layout mark's, so the picker finds them above it. Item places
resolve in `layout/position.ts` through `PositionContext.box`; text `from`
an item becomes two item places, its label aligned to the anchor.

A pie's value transition (`dom/value-transition.ts`) redraws the panel
from interpolated slices (`PieSlices.draw`) and their items
(`PieSlices.placed`), and draws the decorations again over those items
(`PanelItems.decorate`), so they never lag a frame; a gauge's dial redraws
its pixel decorations alike.

### Networks

A network (`graph`) reads two tables, links and optional nodes. Layout
marks list extra tables in `otherTables`, and `tablesOf(mark)` gives all of
them to whatever follows changes (the DOM chart's subscriptions and
descriptions, and the adapters' comparison of rebuilt marks). The network
is built in one pass over each table.

**Force layout** (`layout/force.ts`) runs d3-force's simulation with its
defaults: springs of length 30 (strength the inverse of the smaller
degree), many-body repulsion of -30, alpha from 1 to 0.001 over 300 ticks,
velocity decay 0.4. Up to 150 nodes, repulsion is summed exactly. Above
that:

- **Repulsion is summed between cells of nodes** (`layout/repulsion.ts`,
  after Dehnen's force calculation), not node by node as Barnes and Hut do:
  two cells of a balanced binary tree far apart for their size push each
  other once, as wholes, and what pushes a cell is handed down to its nodes.
  Against exact sums, the pushes' error (root mean square, relative to the
  pushes') was 1 to 3% on settled trees and clusters of 151 to 5,000 nodes,
  4 to 11% on rings, and 8 to 31% on straight lines, where the pushes from
  both sides nearly cancel. Laid out with exact sums instead, paths, rings,
  combs, and grids of 151 to 1,000 nodes came out within 3 pixels of the same
  places on average, in a picture of 900.
- **The run stops after a third of its ticks**, when a fresh layout's alpha is
  0.1. On seven graphs of 1,000 and 10,000 nodes (trees, clusters, grids, and
  one of random links) the rest of the ticks moved nodes by 1 to 11 pixels on
  average in a picture of 900, and left stress within 2%.

Two departures from d3, both for the picture:

- Nodes start from **pivot MDS** (`layout/pivot-mds.ts`, after Brandes and
  Pich: distances from up to 50 pivots, double centered, the top two
  eigenvectors), so the start already follows network distances; from d3's
  spiral, rings and long chains settle folded.
- **Components are packed** in rows of their bounding boxes
  (`layout/components.ts`) before and after the simulation instead of a
  pull toward the center: components started inside one another never
  separate under 1/r repulsion, and the pull squeezes large ones.

The simulation is a generator of steps (pivot MDS in steps of about 2^18
operations; repulsion in chunks of 16,384 pairs of cells), so it stops at a deadline
and resumes, ending where an uninterrupted run would. It can also run from
given positions with some nodes held.

**Circular** (`layout/circular.ts`) puts nodes on one circle a link length
apart by group, then degree, input order, or name. **Layered**
(`layout/layered.ts`, after Sugiyama, Tagawa, and Toda) reads constraints
from each link's rows, turns back edges around for placing only, assigns
longest-path layers, adds bend points (at most 500,000), orders layers with
four barycenter sweeps keeping the order of fewest crossings (counted with a
Fenwick tree, as Barth, Jünger, and Mutzel do), and places vertices over
their neighbors' span, each layer fitted by weighted isotonic regression. It
yields every 16,384 vertices.

**Node positions** are per chart state (`marks/node-positions.ts`,
`NodePositions`; facet panels share one), in three sets: the layout's own,
the settled (the layout's own with nodes near moved ones settled around
them), and the shown (easing to the settled over 300 ms). The settled
positions are a function of the layout's own and the held nodes, not of the
order of moves (a settle simulates from the layout's own positions with
moved nodes held and nodes within two links or two link lengths moving, at
most 1,000, from alpha 0.3 over 40 ticks), so views of one widget and a chart
restored from saved moves draw the same. After a data change, positions
are seeded by name: remaining nodes start where they were, new ones beside
their placed neighbors (offset by a hash of their name), new components by
pivot MDS beside the rest, and nodes within two links of a change move.
Work is never thrown away by a data change, so streams cannot starve it.
`carryNodePositions(from, to)` hands a replaced chart's states over.

**Scheduling.** Layout work runs in `NodePositions.update` with a 12 ms
deadline per frame (`ItemViews`); model-only charts and page-less exports
run to the end. Frames that do not draw do layout work only
(`ItemViews.workLayouts`) and ask for a drawing frame every frame up to
20,000 nodes and links, four times a second above. A frame has one budget:
a scene drawn in the frame of a layout slice (a pan or hover while laying
out), or a slice after a scene, works on nothing and shows how far the
layout has come. The DOM runtime keeps that budget (`frameBudget` in
`dom/layout-frames.ts`, which `ItemViews` asks for every clock), telling
frames apart by the document timeline's time. The layout ends where an
uninterrupted run would however frames slice it. Positions shown again
keep their revision, so overlapping nodes are not set apart again for a
scene that draws them unchanged. This is chunking on the main thread
rather than a worker: a worker would need its own module URL in npm, a
bundled one in the Python widget and Streamlit, CSP allowances in
notebooks, and a synchronous path for Python's embedded V8 anyway.
`chart.loading` waits for a frame with no layout work left.

**Drawing and picking.** Nodes are a point geometry (largest first, ringed
in the surface color); links a segments geometry per width and color, so a
frame that moves a node writes typed arrays. Directed pairs bow as quadratic
curves with chevrons at the target's ring. Loops, links from a node to
itself, come after the others in every array by link, so the layout reads
the network without them (`Network.pairs`) and they move no node; each is a
circle crossing its node's ring square, sized in pixels, and stroked
together with its chevron. The way it points is worked out with the nodes'
places, not each frame. What is drawn whatever the view
(a `Sketch` in `marks/graph.ts`: the nodes and links drawn after hidden
groups, their degrees, links in parts of one width, color, and highlight,
nodes in runs in stacking order) is kept per chart state or facet panel
while the network, hidden groups, highlight, colors, and the room's
crowding stay the same; a pan, a zoom, a layout step, or a move projects
positions into it, writing fresh typed arrays. Ringed nodes are filled and
stroked one at a time, so a later node's fill covers an earlier ring, with
the ring's style set once a geometry. Networks of 50,000 work units or
more (a drawn node counting one, a drawn link a twentieth) are one network geometry
instead, which the GPU painter draws from the sketch and the positions,
and the Canvas path from its `placed()` points and segments
([rendering: GPU networks](rendering.md#gpu-networks)). Pointer candidates come from packed
32-pixel grids for nodes and links separately (`layout/hit-grid.ts`), in
the fitted layout's pixels before any zoom, so panning and zooming keep
them (a loop by the box around its node that holds it at any zoom); exact distances and drawing ranks decide. Names keep clear of
nodes found by the cell their middles are in, listed in typed arrays in
one pass a frame, so 2,000 names among 50,000 nodes cost a frame a few
milliseconds. Once a layout is done,
idle time builds them in steps of 4,096 items (`LayoutResult.prepare`,
called from `dom/layout-frames.ts`); a pick that comes first builds what it
needs at once.
Dragging a node in a network of 5,000 nodes and 20,000 links takes about
0.6 ms a scene (Node).

**Plane navigation.** Networks expose `LayoutResult.plane` as maps do
(`layout/graph-view.ts`): base pixels invert through the fit into layout
units, then project through the view; radii and widths stay in pixels.
The network controller composes plane navigation, node dragging, and one
toolbar; a pointer press owns its gesture until it ends. Python front ends
keep plane views apart from axis views and compare resolved projection
parameters before keeping a map's ranges and lassos.

## Maps

A map's layers (`geoshape`, `geopoint`) share a chart and its projection.
Layout marks offering `join` (only map layers) are drawn as one mark: the
model's `validate()` replaces them with the `GeoMap` the first one's `join`
returns (`marks/geo.ts`), which fits every layer into the room and lets each
draw with the same transform. Layers keep their own identity, legends, and
color scales, since fields of one name in two layers may measure different
things.

**Projections** (`geo/projection.ts`) are d3-geo's raw forward projections
(Equal Earth, Natural Earth I, Mercator, equirectangular, Albers' conic
equal-area). Only longitude rotation is supported, so there is no horizon
and no spherical clipping. Edges are straight in longitude and latitude, as
GeoJSON defines them, so cutting at the map's edges is plane clipping
(`geo/clip.ts`): each 360° window a ring reaches is cut out and moved back,
and latitudes are cut at Mercator's limit. Cuts follow the cutting line
between crossings paired in order, so a concave ring cut in several places
becomes several rings without zero-width connectors. Edges longer than a
degree are divided, then halved in pixels (at most 16 times) until the
projected midpoint is within a quarter pixel of the chord, as d3-geo
resamples.

**Fitting and caching** (`geo/project.ts`, `geo/shapes.ts`). The fit box
does not depend on values or hidden categories, so recoloring never moves
the map. Shapes are projected per geometry set, shared by every mark and
chart drawing it: a plane box per geometry and projection, and pixels per
projection and fit (the four most recent). Points within 0.35 px of the
last kept are dropped. Changes of values, colors, the legend, or the theme
reuse pixels and SVG path data.

**Drawing.** Regions are a `polygons` geometry (Float32 pixels and ring
offsets, even-odd fill, one SVG path per shape, so a color change only
changes fill attributes). A scene keeps the `Path2D` of each region it
draws on canvas, and the next one takes them from it, to move, scale, and
color (`draw/regions.ts`): about 1 KB for
a region of 80 points. Points are one point geometry drawn largest first.
The pointer finds a point through a grid of centers, else a region through
a 32-pixel grid of polygon boxes and an even-odd crossing test.

**Zoom.** A zoomed map projects shapes at a level (`zoomedTransform`: the
next power of 2^(1/4) above the scale shown, origin on a 2^18-pixel grid by
the view, keeping Float32 pixels precise) and draws them moved and scaled
down by at most a level (`PolygonGeometry.transform`; SVG uses a `matrix`
transform and divides border widths). A pan reuses every shape until it
leaves the grid cell; shapes are culled by their plane boxes before
projecting. Lassos select regions by a plane anchor per geometry
(`planeAnchor`), the same at any zoom.

**Street maps** (`basemap`, `geo/basemap.ts`). The option is checked by
one portable function, for specs in `spec/validate.ts` and for code options
where the map's layers join (`joinLayers`), so a mounted chart refuses a
wrong one before the full check of options loads; charts without maps
never load it. A map under one is drawn in Mercator, and each map panel
carries its frame in the scene (`Panel.basemap`, a `MapBase`: the settled
tile source and the transform its marks are drawn with, `{ k, x0, y0 }`,
and the central meridian). The map fits the plot left after measuring
its credit, leaving the same strip empty in exports. Its smallest scale
fits one Mercator world and its center stays within that world.
`planTiles` (`geo/tiles.ts`) is a pure function
of a frame, the rectangles to cover, and the pixel ratio: it picks the tile
level from the plane's scale (stepping down until the tiles fit a limit,
counted before any is listed) and places tiles on device-pixel edges
within one world, nearest the rectangles' middle first. A central meridian
that splits a column puts complementary parts of each image at the two
edges. Exports draw no tiles: the model lists the base among its omitted
layers (`omittedLayers()`), which the report, the description, and the
caption read, and no module a static export loads reaches the network
(an architecture test).

A mounted chart draws the tiles through an underlay (`scene/underlay.ts`):
the first scene with a `MapBase` calls its `underlay`, which imports the
tile layer (`dom/tile-layer.ts`) and hands
it the chart code it uses (`TileKit`), so that the layer's chunk imports
only types and splits nothing out of other charts' chunks. Each frame the
layer plans every map panel's tiles within the chart's budget, notes the
credits' rectangles in the scene (`Scene.reserved`, which tooltips and the
toolbar keep off), and paints what is loaded after each plot's background:
on the canvas, or as an SVG group the SVG layer places. `TileCache`
(`dom/tile-cache.ts`) owns loading: a queue of six, an LRU of images and
decoded bytes, and per source the rule that stops asking once a first
view failed whole. Loads start after a frame and as requests finish,
each time checking that the chart is in view, uncovered and current
and its document visible. A new frame resumes demand for the current
view. The layer tells the chart of failures and of
what the description says (`ChartModel.liveLayers`, which exports set
aside); the chart drops both when the base goes.

## 3D charts

`point3d`, `line3d`, and `surface` layers join (as map layers do) into a
`Plot3D` (`marks/plot3d.ts`) that plans the axes, fits the box, and draws
every layer together: as one `faces` geometry drawn back to front (so SVG,
Canvas, PDF, and export need no 3D code), or as batches for a GPU painter.

- **Axes** are planned with `planAxis` over -1 to 1 and scaled by
  `boxAspect`. The camera (`three/camera.ts`) is an eye direction from
  azimuth and elevation; projection is orthographic or perspective from five
  half-sides away. The box is fitted by bounds that hold at every angle, so
  it keeps its size as it turns. Tick labels go along the lowest edges on
  screen (z along the leftmost), thinned against each other.
- **Camera state** lives in `ItemViews` per owner (the chart, or each 3D
  subplot). An update with a different configured camera (compared after
  defaults) replaces it, so adapters re-rendering with the same props keep
  the user's view. `dom/orbit.ts` loads with the first 3D mark.
- **Items** come from the data, not from what was drawn (`Layer3D.items`),
  cached per planned axes, table version, and series shown, so turning the
  camera reads nothing again and summaries never project or sort.
- **Faces** (`three/faces.ts`, `draw/faces.ts`) are packed vertices with
  depths, corner indices, a style index, and a sort key. Two 16-bit counting
  passes per key sort them stably. Consecutive opaque faces of one style
  fill as one path of at most 64 faces (Chrome fills one path of thousands
  of arcs slower than many short ones). Opaque cells are outlined half a
  pixel in their own color to close antialiasing seams.
- **Order.** Points alone draw by depth. One surface with points is exact:
  a height field can hide only what lies farther along both grid axes, so
  cells are ranked row by row from the far side, and points take the rank
  of the cell they lie over (verified against a per-pixel nearest-triangle
  test from many angles). Several surfaces sort by mean depth, which can be
  wrong where they cross. Lines are cut at the walls (and at a single
  surface's columns and rows) and ranked by their middles: approximate.
  Discs are then placed among the faces they overlap on screen, so a point
  shows as a marker cut only by faces in front of it (10,000 points over a
  100 × 100 grid take 15–25 ms a scene in Node).
- **Surfaces.** The grid is built once per table version and refused
  before allocation past 1,048,576 points; the CPU draws at most 250,000.
  A matrix's ascending coordinates are used as they are, with no index from
  grid points to rows. A grid point's height in the box comes from the
  table. A chart drawn on the CPU keeps every one (8 bytes each) from frame
  to frame; one drawn on the GPU lets them go once its cells are uploaded,
  finds a few again for the pointer and the keyboard, and all of them again
  for a new WebGL context. A CPU frame of such a chart (an export, of at
  most 250,000 grid points) also finds them all again, and they stay, 2 MB
  at most, until the next upload or until the table or an axis changes.
  On repeated mounts a 1001 × 1001 surface over a complete matrix with
  ascending coordinates retains about 0.5 MB of heap beside its 8 MB of
  values. Rows in another order keep an index from grid points to rows
  (4 bytes a grid point), a grid with missing or left-out points a list of
  those it reads, and cells cut at the walls the places their outside
  corners are read at. Cells past the box are cut triangle by triangle
  (Sutherland–Hodgman). Shading is flat per cell in 16 steps.
- **Picking** (`FaceIndex`): a uniform grid of 6–24 px cells; items are keyed
  by row identity, so keys survive a stream's drops.
- **Subplots** are each a `Plot3D`, which keeps its latest result. Of panels
  the CPU draws, the faces drawing keeps one raster per panel and canvas, so
  unchanged panels composite without reprojecting. Panels the GPU draws are
  drawn again with each frame.

### 3D on the GPU

A chart is drawn by the GPU when every layer gives a batch
(`Layer3D.batch`: opaque points, opaque lines, opaque surfaces without
wireframes in grid order) and the CPU would draw at least 20,000 faces
(`GPU_FACES_3D`, two faces per cell). Below 10,000 cells, CPU rendering
keeps the surface vector and antialiased and took under about 7 ms per
frame in the threshold measurements. In the [3D benchmarks](../comparison.md#3d-charts),
turning a 50 × 50 surface takes 2.2 ms on the CPU. At 200 × 200 it takes
23 ms on the CPU against 0.3 ms to the frame on the GPU and 3.4 ms
through WebGL drawing. The GPU raises its clock as it works: turning a
1001 × 1001 surface takes 4.4 ms through WebGL drawing over the first 20
or so frames, then 1.0 ms, and the benchmark measures ten (3.9 ms).

- The painter (`render/webgl3d.ts`) loads only for a 3D chart's first
  batch, through the page's shared context (`render/webgl.ts`). Every batch
  draws into one depth buffer per chart or subplot, then copies into the
  chart's canvas in mark order. The shared canvas keeps its size, or grows,
  while a plot covers a quarter of it: a new size costs about 0.8 ms, once
  for each plot of a frame whose subplots differ in size.
- One homogeneous projection matches `View.project`; perspective depth is
  written as 1.5 w − 1.5 so interpolation across triangles is exact.
  Surfaces draw eight depth steps back (polygon offset), so points and lines
  on a surface show over it.
- **Points** are sprites from float32 columns mapped about their domains'
  centers, uploaded once per table version (again only if domains move far
  enough to cost a quarter pixel), with a color byte per row into a palette
  texture. Uploads are shared by charts drawing the same columns.
- **Surfaces** are indexed triangles taking flat color and normal from
  their provoking vertex; the shader picks the CPU's shading step and reads
  colors from a 256 × 16 texture filled with the CPU's arithmetic, so GPU
  and CPU colors match. A million cells upload 49 MB.
- **Lines** are instanced ribbons of constant screen width, cut at the box
  in float64 (Liang–Barsky), with depth per fragment (`gl_FragDepth`).
- Turning the camera uploads nothing (the view, light, and mappings are
  uniforms). A lost context drops uploads; the chart draws on the CPU
  meanwhile.
- **Picking** follows the data: a surface walks the pointer's ray through
  the cells it crosses (`three/hit.ts`, about a millisecond at a million
  cells, no index); points and segments are projected once per view into a
  screen grid. Depths are compared as the 24-bit buffer holds them.
