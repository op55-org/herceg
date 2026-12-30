# Data architecture

How tables store data, follow changes, and feed derived structures. For
using them, see the [data guide](../guide/data.md).

- [Tables](#tables)
- [Ordered tables](#ordered-tables)
- [Memory amplification](#memory-amplification)
- [Series rows and stacks](#series-rows-and-stacks)
- [Derived tables](#derived-tables)
- [Row views, row sets, and selection stores](#row-views-row-sets-and-selection-stores)
- [Row groups](#row-groups)
- [Row totals](#row-totals)
- [Row pivots](#row-pivots)
- [Level of detail](#level-of-detail)

## Tables

Tables are columnar (`data/table.ts`). A number or time column is one typed
array; a category column is `Int32Array` codes (-1 for missing) and a string
dictionary. Nothing in the pipeline creates an object per row.

| Decision | Why |
| --- | --- |
| **Zero-copy input, copy-on-write.** Typed arrays given to `table()` are used in place; the first mutation copies them into buffers the table owns. | Large inputs cost nothing to wrap, and the caller's arrays are never written. |
| **Kinds from values or tags**, never names or magnitudes (`time()`, `category()`). | Guessing from "1.77e12" or a field called `year` is wrong often enough to surprise. |
| **One table an array of rows.** Where a mark or a grid takes a table, `tableOf` reads an array of objects as `fromRows` does and keeps its table in a `WeakMap` by the array, while the array's length stays the table's. Some rows at a time, it finds their properties, comparing each row with the names met so far (no list is made for it), then reads each field in a loop of its own. | Marks, charts, and grids given the same array share one table, and a framework's re-render finds it again. |
| **A field no rows tell of is absent, not missing** (`absent`, `data/origin.ts`): of a table that learns its fields from rows, while it has none and does not declare it. Reading it gives no values. A mark along axes that reads one is a `BlankMark`, which places nothing and has no kinds; a mark that lays out its rows, whose fields take one kind each, reads it as that kind; a grid column of one is a header. Groups, totals, pivots, and derivations read one as numbers, and what they make of it without rows is absent in turn. Every other field is judged as on any table. | A query that answers nothing makes an empty chart rather than an error, and leaves the axes to the marks beside it: no kind is guessed. |
| **Writes check before they write.** `append` and `replace` validate every value first (of an oversized batch, only rows kept), allocating nothing. | A failed write leaves the table as it was; one-row streaming pays nothing extra. |
| **Contiguous storage.** Live rows are one slice of each buffer. Appends write after it; drops move its start. At the end of the buffer, rows move to the front if that frees a third, otherwise buffers grow to 1.5x the live rows (at least 64). An explicit drop that leaves a buffer under a quarter full shrinks it. | Every reader gets plain contiguous typed arrays. A ring buffer would avoid the headroom but make every consumer handle two segments. |
| **Rolling windows** (`maxRows`) drop rows before compaction. | Dropped rows are never copied. |
| **Change events.** Each write, or each transaction, bumps `version` and reports what changed (dropped, appended, inserted, an updated range and its fields, or a reset). `identity(position)` is a row's stable identity, which `positionOf(identity, generation)` finds again; `generation` counts resets; `modifiedVersion` is the last change to values already present. `TableChange` (`data/table.ts`) states the invariants every cache relies on. | Caches key on versions; incremental structures follow the details. Identities go through the table, so tables that keep rows in order and insert before their end can store them. |
| **One change per transaction.** `replace(start, values)` writes several fields as one change; `transaction(change)` reports the writes made in it as one change when it returns: drops, then the span of rows updated, then appends. It does not roll back: writes are checked before they write instead. A transaction made in a listener is reported when it returns, as any write made there is, so later listeners hear it before the change being reported. | Readers never see some fields written and others not, and a merge, append, and drop reach every cache once. Undoing writes would mean copying what they overwrite. |
| **The change journal** (`data/changes.ts`). `changesSince(table, version)` adds up the changes since a reader's version as a transaction does (rows dropped, appended, inserted, the span updated and its fields), with each change's own span, so writes far apart stay apart. A table keeps its last 16 changes from the first time a reader asks; a reset, a reader further behind, and a write a listener made while the table was being told of another send the reader to build again. | Readers that read the table when they draw, not in a listener (heatmaps' cells and images), patch what changed however many changes came between two frames; tables nothing asks keep no journal. |
| **Cached derived state.** Sortedness and extents per field, updated cheaply on append. | Scales and lookups need them every frame. |
| **Changing categories.** As rows drop or labels are written over, a dictionary holding more than twice the live rows (plus 64) drops unused entries and renumbers codes, bumping `categories(field).revision`. Labels written over never take the entries the column was made with (`given`), which then count as rows do. | Long streams over changing categories, and rows whose text keeps changing, stay bounded. Consumers key categories by label, not code. |

**Geometry columns** (`data/geometry.ts`) store shapes as categories store
labels: an `Int32Array` code per row into a shared set of polygons packed
as GeoArrow packs multipolygons (float64 longitude, latitude pairs; int32
offsets of rings, polygons, and geometries). The set is checked once
(monotone offsets, coordinates within ±540° longitude and ±90° latitude,
which catches projected data) and never written. Tables move, filter, and
sort 4 bytes per row; derived tables share the set; appended rows name
existing shapes by code; new shapes need `reset`. `byteLength` counts the
codes, not the set. Tables do not import the geometry module, so line charts
do not bundle it.

**Matrix tables** (`data/matrix.ts`) keep `nx` × `ny` values over two
coordinate arrays. The coordinate fields are deferred columns
(`Column.deferred`), made on first read, until then counted as the arrays
they come from. Contours and surfaces read the matrix itself
(`matrixOf`), so a million-point surface holds its values and two arrays
of a thousand. The matrix lives in a `WeakMap` by table and is forgotten
on any append, drop, reset, or coordinate change.

## Ordered tables

`orderedTable` (`data/ordered.ts`) keeps rows in ascending order of a number
or time field, so a feed's late rows land where they belong. It is its own
module: tables that do not order carry none of it.

| Decision | Why |
| --- | --- |
| **A merge per batch.** `append` writes the batch at the end as any table does, finds where its first late row goes by binary search, and merges the rows from there in one pass per field (ties: rows already there first, then the batch's order). Rows at or after the last append with no merge. | A late row costs moving the rows after it once, however many rows the batch holds; in-order feeds pay one comparison per row. |
| **Identities are arrival ordinals** (`Float64Array`, 8 bytes a row) that move with their rows. `identity(position)` reads them; `positionOf(identity)` searches them. | Row sets, selections, and highlights hold identities, so they stay on their observations as rows move. |
| **Changes say where rows were inserted.** A merge is one change with `inserted: { start, count }`: rows before `start` are the rows that were there, and rows from `start` on may be others. In a transaction, rows an earlier write took in count as there, since they may have been read before a later write moved them. `changedFrom(version)` gives the first position that moved or changed since a version, from a log of the last 16 changes. | Consumers redo what follows `start`, or follow a cache's own version through several changes, instead of starting over. |
| **Sorted as made by merging runs.** `orderedTable` and `reset` find the ascending runs the rows are given in and merge them in pairs (ties in the order given). | Feeds' histories often come a series at a time, each in order: ten series take four passes, not a comparison sort's callback per comparison. |
| **Drops by order.** `maxRows` and `dropBefore` drop from the first row up. Batch rows the window would drop at once never enter, though each takes its ordinal. | A window keeps the newest observations, not the newest arrivals; a change counts only rows that were there or stay, and Python, which numbers every arrival, agrees. |
| **Merges outside the table.** The base table exposes a module-private hook (`moved`) that tells it rows from a position were rewritten in place: min/max indexes update from there, sortedness of other fields is found again, and `modifiedVersion` moves when rows listeners knew moved. | `data/table.ts`, eager in every chart, carries no merge code. |

How each consumer follows an insertion:

| Consumer | Follows it by |
| --- | --- |
| Min/max indexes | updating blocks from `start` |
| Extents | extending, as for appends: a merge adds values and removes none |
| Series rows (`SplitRows`) | cutting each group at the first row from `start` and filing the rows after it again |
| Areas stacked by a series field | restacking from the x before the first changed position |
| Stacks of fields | restacking |
| Row views | treating `[start, length)` as updated rows, merged back |
| Row sets | nothing: they hold identities |
| Highlights, row groups, derived tables | recomputing (a derived table recomputed is reset) |

## Memory amplification

Over the source data, Herceg adds:

| Structure | Cost |
| --- | --- |
| Reserved capacity in growing tables | About 0.5x the live rows after growth; at most 0.5x `maxRows` for rolling windows; up to about 6x live rows after drops until an explicit drop shrinks the buffer. |
| Long-format grouping (`SplitRows`) | 4–6 bytes per row (each group's positions, with room for half again, at least 16). |
| Min/max indexes for lines and areas | About 0.16 bytes per row per indexed field (up to twice that while growing, about four times after rows shrink). |
| Stacks of fields | Two `Float64Array`s per layer (top and base), with up to 0.5x room. |
| Bars stacked by a series field | 28 bytes per row, 29 per position plus its `Map` entry. |
| Areas stacked by a series field | 16 bytes per row and per layer and x position, plus 8 per x. |
| Geometry buffers | Bounded by the plot width (see [Level of detail](#level-of-detail)). |
| A mark's rows of a row view | 4 bytes per row the view shows (see [Marks' rows](#marks-rows)); heatmap cells and calendars over a view, 8 bytes per table row for each value field. |
| Rows of drawn bars and points | 4 bytes per drawn bar or point, in each frame's pooled buffers (see [Drawn marks](marks.md#drawn-marks)). |
| Ordered tables' identities | 8 bytes per row, with the table's room: a 20-byte row (time, value, category) holds 28 bytes. |
| Row sets over ordered tables | 12 bytes per 32-row word holding a member: a member in every 32 rows costs three times a dense set, one in every 100 about the same. |
| Box plots, boxen, and violins of a streaming table | 4 bytes per row, with room for up to an eighth and 64 rows more, and 8 per group: their rows by group and value (see [Marks' rows](#marks-rows)). Let go once it has room for over twice the rows left. |
| Summaries following a selection | Histograms and layout marks, 4 bytes per row (each row's item) and 64 per item; box plots and boxen, about 8.25 (each row's rank, the rows in order of value, and per membership a bit a rank with a tree over its words, a quarter of a byte a row more for each further membership); violins as box plots, plus 12 per point of each group's grid (at most 512). Kept within the binding's budget; past it summaries count by a pass ([Selected rows](interaction.md#selected-rows)). |

## Marks' rows

A mark drawing series of a table (lines, areas, bars, points, histograms,
2D histograms, box plots, violins, boxen, error bars, candlesticks,
heatmaps, rugs, custom marks) reads it through one provider, `rowsOf`
(`marks/rows.ts`). It gives `MarkRows`: the table, the positions drawn
(undefined for every row in table order, with no copy), and a `revision`
that changes whenever the rows may (the table's version, and a view's
revision).

- **One reading.** Series splitting, category and value bands, bins and
  their extents, facet panels (found from the rows marks read) and
  summaries (a facet panel's too: its rows that the mark draws), slots,
  heatmap cells, calendars, size, color, and opacity
  domains, and points' identity values (checked, keyed, and padded for)
  read the mark's rows and nothing around them, so a mark over a row view
  draws as it draws a table of the view's rows.
- **Caches by revision.** `rowsOf` returns the last answer while the rows
  are unchanged, so caches keyed by the rows object or its revision
  (`MarkRowsCache`) last until a change, and a mark's helpers compare one
  key instead of a table version and a view revision each.
- **A copy for views.** A view rewrites its positions as it catches up, so
  the mark keeps its own copy (4 bytes a row) for the frame's readers. An
  answer says the view it is of (`MarkRows.view`), so a table's or another
  view's answer is never taken for its own, however alike their revisions.
  The view gives it (`RowView.markRows`), so charts of tables alone carry
  no view code. Extents of a view's rows are kept with the answer, since
  some readers ask per point (a lasso, each point's size).
- **Looks too.** Lines' and areas' style maps and channels read by rows
  (`SeriesStyles`, `StyleRuns`) read on from the table only while the mark
  draws every row; rows a view or provider gives, in whatever order, they
  read whole, by position, whenever their revision or their order (which
  another mark's bands can change) changes; a band keeps the order of the
  rows a provider gives. Bars' looks
  and color keys (`RowStyles`) read and check only the rows drawn, again
  whenever their revision changes.
- **Kept in order as they stream.** Box plots, boxen marks, and violins
  drawing every row of a table of 4,096 rows or more keep its rows by group
  and value (`marks/value-order.ts`), from the first change that only
  appends rows or drops them from the front. What is worked out again is
  the groups that gained or lost rows: a box plot's statistics are read by
  rank, in O(log n) and its outliers; a violin's density reads all the
  group's values. Keeping the order is linear in the table: an appended row
  is found its place by bisection, but moves every row after it, those of
  later groups too (one `copyWithin`; the least value of the first group
  moves them all), and a drop scans every row. So is the band of each row
  on the category axis. Rows of no group are counted again when one comes,
  and after a drop. All rows are read again after any other change, when a
  group comes or goes, when over an eighth of the rows are new, and once
  the order has room for over twice the rows. Rows of a view and of facet
  panels are read again each time.
- **Not yet through it.** Contours read matrix grids, dendrograms their
  own clustering, and selected rows' view filters still read tables or
  views directly. Custom marks take views, and hand `draw` series of the
  view's rows; what `draw` reads of their table beyond them is its own.

## Series rows and stacks

**Series rows.** Rows of a whole table split by a series field are grouped
once and kept current (`SplitRows`, `marks/split.ts`). Appended rows are
filed into their groups; rows a rolling window drops leave the front of
each group by binary search, the rest moving down. Rows given out are never
rewritten, since scenes and other charts may still read them; appends only
write past their end. Groups are keyed by name (a window can renumber
codes). Each group counts the rows it lost, which lets GPU uploads follow it
incrementally, and keeps min/max indexes of the fields lines and areas read.
Rows an ordered table merges in cut each group at its first row from the
merge's start, so groups keep what came before and file the rest again.
The module loads the first time a chart groups a whole table; until then,
or if it fails to load, rows are grouped again on each change with the same
result. A row view's rows are grouped from scratch.

**Stack offsets** (`marks/stack-offset.ts`) are imported by the area and bar
stacking modules only, never by the line entry. Bars take fill alone, so
they carry no stream-baseline code.

| Offset | Rule |
| --- | --- |
| `true` (zero) | Signed stacking: positive up, negative down. |
| `"fill"` | Shares of each position's total, from source values divided by a kept total per row (not differences of rounded boundaries). Zero totals have zero thickness. |
| `"center"` | Symmetric about zero. |
| `"wiggle"` | Byron–Wattenberg weighted-slope recurrence in position order, starting at zero. |
| `order: "inside-out"` | Layers balanced by peak position, keeping series identity and legend order; ties in order of occurrence. |

Fill, center, and wiggle need nonnegative finite contributions; NaN and
infinities are per-layer gaps that count as zero for other layers. Every
cumulative boundary must stay finite; overflow asks the caller to rescale.
Center and wiggle refuse log scales. Wiggle and inside-out recompute after
a window change; input-order zero, fill, and center restack only what
changed. Every renderer and export reads the same boundaries.

**Stacks of fields** sharing rows (`marks/stack.ts`) stack appended rows on
their own and drop rows from the front by row identity and
`modifiedVersion`; a replace, reset, or visibility change restacks
everything. From 262,144 rows they keep min/max indexes over tops and
bases, so extents and tracing read a few blocks per pixel column. Bars of
several fields stack incrementally only when positions strictly increase.
Bars of several fields split by a series field stack from scratch on each
change, into a stack per part with `stack.groupBy`.

**Bars stacked by a series field** (`marks/position-stack.ts`) link each row
to the next at its position (positions numbered through a `Map` and a free
list), so a rolling window's dropped rows lead their positions' lists.
Appends and drops mark their positions, and only those restack; values
replaced in place, a reset, or a series shown, hidden, added, or removed
restack all. When fewer than a quarter of numbered positions are live, they
are renumbered so arrays shrink. Ten series over 10,000 positions take
about 0.09 ms per appended position (`npm run bench:core`).

**Areas stacked by a series field** (`marks/union-stack.ts`) stack on the
union of their x positions (several value fields split by a series field
too: a layer is a pair, reading its own field, and `stack.groupBy:
"field"` keeps a union per field; `"series"` stacks each series value's
fields row by row, as stacks of fields do): each shown layer has a top and base at every x
any layer has, and each row also keeps its layer's top and base, so
tooltips and the keyboard read real rows while geometry and extents read
the edges (`Series.edges`). A layer with no row at an x counts as zero there
or, with `gaps: "interpolate"`, the line between its neighbors. Several
rows of a layer at one x add up: each that has a value is at the layer's
edges there and reads as the sum (`UnionLayers.sums`, 8 bytes a row, made
once some repeat). Layers
whose x does not ascend merge through a private order, which pickers read
too (`LayerEdges.positionOrder`), and restack from scratch. Otherwise an
append restacks from the first x it changes (from the layer's x before
when gaps are interpolated, support is an intersection, or continuity
applies, since those read a neighbor), drops restack up to the new first
x, and an ordered table's merge restacks from the x before its first
changed position.

**Support.** Where the stack has no support, every layer's top and base
are `NaN`, the form every reader of edges already takes as a gap, so
drawing, inspection, labels, domains, and level of detail agree without a
structure of their own. A position lacks support where a layer's run
breaks (its `continuity` leaves the row out, or does not join it to its
neighbor) and, with `support: "intersection"`, before a layer's first row
and after its last. Where a layer's run ends between two supported
positions, an extra entry with `NaN` edges at the earlier position stops
the band there. Continuity reaches the stack as `Connections` (`drawn(row)`,
`joins(a, xa, b, xb)`), which the compiled features give union stacks
instead of tracing each layer. Unions of 262,144 positions or more
keep min/max indexes of their edges. Cost is O(kU) for k layers over U
positions: the table's size when series share x, up to k times it when
they share none.

Facet panels stack their own rows from scratch into table-sized arrays the
panels share, cached by table version, panel rows, visibility, and category
positions.

## Derived tables

A data entry with `source` and `transform` derives rows from another table
(`data/derive.ts`).

- **Expressions** are JSON trees with the operator first
  (`[">", ["field", "temp"], 30]`), so specs stay data and Python builds
  them with operators. They compile per evaluation into closures, comparing
  a category with a string literal by dictionary code.
- **Steps run over columns.** Filters and sorts gather rows into new typed
  arrays, calculations add columns, bins replace values with their bin's
  start, aggregates group by values (codes for categories) in order of
  appearance, medians and quartiles placing only the values they need rather
  than sorting each group. Columns still read from the source are copied at the end, so
  a derived table never shares a buffer the source may overwrite.
- **Rolling windows** keep a two-stack sliding window of partial aggregates
  (count, mean, squared deviations, min, max) combined with Chan's pairwise
  update: O(1) amortized per row, without the cancellation of running sums.
- **Following the source.** When every step works row by row (filters,
  calculations, bins of a step or edges), appended rows run through the
  steps alone and each derived row remembers its source row's identity, so
  drops remove exactly the rows they produced; a source change's drops and
  appends reach the derived table's listeners as one change. An aggregate
  over such steps keeps, from the second append running, each group's number
  by its key and the arrays its operations add to (`Kept`: compensated sums,
  counts, extremes, and Welford's means, about 100 bytes a group, and only
  with four rows a group or more). Appended rows go through the steps before
  it and are added in the order a computation of every row would add them,
  so results agree to the last digit; the steps after it run on every group,
  and the table resets. Drops let go of what is kept: a sum less the values
  dropped is not the sum of those left to the last digit, and a minimum
  needs its rows. Otherwise the table recomputes with `reset`. A write made in another listener reaches
  the derived table before the change that listener heard, so it keeps
  the source version it holds: a change it holds already is skipped, and
  one heard out of turn is computed again from the source.
- **Waiting to be read.** Where every change resets the table (not every step
  works row by row, nor are they rolling windows without `by` over steps that
  keep rows), a derived table nothing listens to is left to its next read
  (`wait` in `data/table.ts`), so those a page made and let go of cost their
  source's writes nothing until collected. One rule says what it holds: the
  last change its source has told. The source marks such tables behind
  before it tells any listener, so a listener reads them with the change in
  them, and one that subscribes then hears of the changes after. As a
  transaction begins, the source brings those behind up to date, since its
  writes overwrite what they would be computed from; a page that writes in
  transactions so pays for them as for tables listened to. They keep no
  changes: the source's versions and row slots say whether rows were only
  appended, which are then one change, or every row is computed, as it is
  after a step that threw. Whatever subscribed listens, a view, groups, or a
  derived table of it too, kept or not. Steps that follow a change by its
  rows follow every one, as their rows keep their identities and labels the
  order they came in.
- **Lifetime.** A `WeakMap` from derived to source (`data/origin.ts`) keeps
  chains alive; the source's subscription holds the derived table through a
  `WeakRef`, removed by a `FinalizationRegistry`. The same map records which
  fields pass through unchanged, which [identities](marks.md#identity-and-color)
  follow back to the source.
- **Lineage.** Each derived table registers its source, steps, and a
  `back` function in `data/lineage.ts`, a registry that imports no code, so
  the picking chunk reads it without loading the transforms. `sourceOf`
  walks a chain to its first table, rewriting a condition through each
  step, from the last: a filter is joined to it; a calculated field is
  replaced by its expression (truth values as 1 and 0, an `if`'s null
  branch kept missing); a comparison of a bin start with a number becomes
  the binned field between the values where it holds, found by halving
  over doubles with the placement `bin` itself uses (`binsOf`, through the
  edges the last run used), so missing values, values outside the bins,
  bin numbers past what a double holds, and edges that run together fall
  where `bin` puts them; a read of the bin's `end` gives null; aggregates keep `by` fields and give null for outputs;
  sorts change nothing; rolling windows give null. A rewrite the rules do
  not cover gives null, never an approximate condition. Tables a spec's
  `origin` names were computed elsewhere, so a walk ends at them. Which
  rows each derived row stands for is recorded apart
  ([Contributors](#contributors)).
- **Aggregations** (`data/aggregations.ts`) live apart from the derivation
  code, so pivots and summaries that use them do not load lineage or
  `derive`.
- The spec loader loads tables in dependency order and rejects unknown
  sources and cycles.

## Row views, row sets, and selection stores

A row view (`data/row-view.ts`) holds a `Uint32Array` of positions into its
table and no column. It is lazy but invalidated eagerly: a table change
bumps its revision and notifies listeners at once; `read()` catches up.

Catching up works from row identities, so several changes merge:

| Change | Cost |
| --- | --- |
| Rows left a rolling window | Dropped, the rest rebased: O(kept). |
| Rows appended | Filtered, sorted on their own, and each one's place searched for: O(a log kept), and a copy of the positions. |
| Values updated in a field the query reads | Changed rows leave and re-merge: O(kept + c log kept), with a byte per row over the updated span. |
| Updates over an eighth of the rows, a reset, a new query | Rebuild: O(rows) plus the sort. |

Filters compile when they run, since arrays move and codes change as rows
drop. The comparator (`data/order.ts`, shared with derived tables' sort)
puts missing values last in either direction, orders infinities, compares
categories' labels, and breaks ties by position, so orders are stable and
settle the same way after updates.

From 512 rows, `rowSorter` sorts to the same order without comparing them:
a stable radix sort, 11 bits at a time, of each key's words (a double's bits
turned so that they order as numbers, or a label's place among the labels),
the last key first. It takes time in proportion to the rows and keys and 12
bytes a row while it runs, none after. Rows found in order already are left
as they are. Labels are ranked by the same sort on their first characters
after the start they all share, then on the next for those alike in them,
with at least 20 bytes a label while it runs; labels nearly all alike in a
round are compared instead. Where the rows show few of a long dictionary's
labels, those rows are compared. Rugs and the summaries of box plots, boxen
marks, and violins sort rows by one number field with the same digits
(`sortByValue`).

A row's identity across resets is its table, `generation`, and
`identity(position)` (in tables that only append, the position plus
`rowOffset`, the rows dropped before it). `RowSet`s (`data/row-set.ts`) are bitsets over identities from
the first row they could hold, bound to a generation; dropped rows' bits are
trimmed as the set is read. Over an ordered table, the span from the lowest
identity kept to the highest grows without end once an early-arriving row
stays while rows numbered after it drop, so its sets hold sparse words
instead: sorted word numbers and their bits, only where a member is.
Dropped rows' bits leave as the set is counted or listed, or once a quarter
of the table's rows have dropped since. `SelectionStore` (`data/selection.ts`) keeps
selections by channel as portable conditions or local row sets; readers
choose which channels they read and whether to filter or highlight, so a
chart's brush need not filter the chart that drew it. The store freezes
what it holds in place (the selection, its set's membership by a flag
mutators check, a condition's arrays), keeping identity, which bindings
compare with what they wrote; writers change a copy (`RowSet.copy`, of the
words: dense bits, or a sparse set's words and index), never a published
set. Delivery is synchronous: a change a listener makes while another is
delivered reaches later listeners first, so readers that report in order
(grids) skip a change older than one they heard.

**Views following channels.** A view given `selection` keeps its own
query (`query`, what it was given) apart from what it applies (`filter`,
its own filter joined with the followed channels' conditions, and
`restricted`, its own row set or the channels' intersected). It holds the
store weakly through its listener. A store change composes the chosen
channels again at once, comparing the selections they hold with those it
composed last (a channel it does not follow, or one set to what it held,
changes nothing); where they differ, the view joins their conditions,
counts a new query, and rebuilds its positions on the next read. Reads
(`revision`, `queryRevision`, `filter`, `read`) compose first too, so a
view read before its listener runs is current. Its listeners hear a
store's change only where `queryRevision` moved since they were last
told, so a panel's groups do not recompute for its own channel.
Gestures' conditions on a chart of a view (bindings' writes, the `select`
event's conditions, `model/item-conditions.ts`) read the view's own
filter and restriction, so one channel never absorbs another's
condition; groups, totals, provenance, and coverage read what it
applies.

Series marks over a view keep the view's table as their table and the view
as `mark.view`, and read the view's rows as every mark reads its rows
([Marks' rows](#marks-rows)): series, extents, bins, stacks, category
bands, and size, color, and opacity domains come from the rows shown, and
facets split them by panel. Stacks over a view restack when its query
changes (`queryRevision`) and otherwise follow its table's changes. Specs
name a view as a data entry with `source` and `view` (`filter`, `sort`,
`selection`); there, annotation and layout marks, derived tables, and row
selections refuse a view, naming its table instead.

**Loading specs.** `loadSpec` loads entries in the order they need each
other, whatever order the spec lists them in: tables, the stores bindings
and views name (one per table, made with the bindings that name it so
their channels exist before a view composes, or given in `stores`),
views, groups, and totals (each loading its source first; a cycle is
refused), then marks, then bindings. Groups entries of one source, `by`,
and `ops` share one `RowGroups`, each entry naming a level's table
(`level`, the last by default), and groups and totals of a table read one
whole-table view of it. The WebGL painter uploads whole columns,
so view points stay on the CPU.

## Row groups

Row groups (`data/groups.ts`; level state in `data/group-levels.ts`; member
lists in `data/group-members.ts`) group a view's rows level by level: level
`d` groups by the first `d + 1` fields.

**Tables per level.** Group `g` of a level is row `g` of that level's table.
One table per level gives each level its own schema (its grouping fields,
then aggregates), which charts read as any table and TypeScript types by
`by`. A single table with a depth column would leave deeper fields missing
on parents' rows (indistinguishable from missing values) and make charts
filter it.

**Finding groups.** Each grouping field gives values ids in order of first
appearance (category codes through an `Int32Array` per dictionary; numbers
through a `Map` where NaN is one key and -0 joins 0). Below the first level,
a map per level takes `parent × 2^26 + id` to the group. Each table row's
last-level group is kept in an `Int32Array` window that slides as the table
drops rows.

**Aggregates.** Running `Float64Array`s per level and aggregate. A full
computation visits rows in table order and adds them to last-level groups,
whose aggregates add up into each level above, so a parent's mean is its
rows' sum over their count. Sums are compensated (Neumaier, with Knuth's
two-sum for the remainder). Once a batch is in, a group whose accumulated
loss passes an ulp of its sum (values cancelling) is recomputed exactly
from its rows (Shewchuk's partials, as Python's `math.fsum`). So a group's
sum stays within about an ulp of its rows' exact sum whatever came and
went; fuzzing over values spanning 40 orders of magnitude in a rolling
window held every level within an ulp. An overflowing sum is infinite until
a row leaves it.

**Following changes.** Appended, dropped, and edited rows are added to or
taken from their group at every level: O((appended + dropped + edited) ×
levels × aggregates), and comparing the rows of the range written. Taking a
row away needs its values after the table dropped or changed them, so
groups over tables that drop rows, or edited some since their last reset,
keep each aggregated field's values per table row. The first edit
recomputes, which keeps them; an edit of more than a sixteenth of the rows
does too, as moving them costs more. A group whose min or max left is
recomputed from its rows, as is one changed with an edit whose sum
overflowed or whose zero may change its sign, which only its rows in order
tell. Pivots
keep no places (below) and recompute when a grouping field is edited, so
that new combinations stand where a fresh pivot puts them. Dictionary compaction
renumbers codes, so groups forget code ids when rows drop and find them by
label. Anything else recomputes everything from the same ids, so surviving
groups keep their numbers; empty groups are dropped and the rest
renumbered.

**Writing tables.** Each level's table gets a `replace` per run of changed
groups (runs closer than 64 merge) and an `append` of new groups; a level
that lost a group resets. The tables are a `Table` subclass whose
listeners hear all of a change at once, after every level is written, so a
grid reading the first level from a listener sees every level's final
aggregates. (A general multi-field `Table` write would do the same, but
every chart would bundle it.)

**Member lists.** A last-level group's rows, in view order, are listed only
when a reader asks (an expanded grid group, a selection, a stale minimum):
one packed `Uint32Array` of runs, each with a quarter more room, as
identities less a base so front drops move nothing. Appends write into
their run's room (sorted views merge from the back); a full run moves to
the end with half again of room. A new query, a reset, a recomputation, or
a row edited into another group drops the lists. Members' identities are positions plus
`rowOffset`, which holds for tables that only append and drop; tables
whose rows move will need the lists to follow `Table.identity`.

**Keys.** A group's key is its path of values (labels, numbers, or null);
its id is the key as JSON with infinities as text. Readers name groups by
key, never by number or code, which change on renumbering and compaction.

**Places.** Each level gives a key a rank when its group first appears
(`GroupLevel.ranks`, 8 bytes a group), and remembers it in a map by key
(below the first level, by the parent's rank), so a group that leaves and
returns takes its rank again. A return below the level's last rank marks
the level out of order; once the batch is in, `#compact` sorts its
surviving groups by rank, renumbers them (member lists are dropped, the
table resets), and children follow their parents. A return after the
last rank appends without a reset. Remembered keys are swept once a
level remembers more than twice the table's rows plus 64: those no row
holds are forgotten, as dictionaries forget labels, so a rolling window
of unique keys stays bounded. Groups bounded by a limit (pivots') keep
no places.

Memory: 4 bytes per table row (each row's group); for tables that drop
rows, or from the first edit of a field the groups read to the next reset,
8 bytes per row per aggregated field; about 6 bytes per shown row once
listed; and per group and level, 8 bytes per running value and 24 more per
sum or mean. `byteLength` counts the typed arrays, not keys and maps. A
million rows into a thousand groups take 4 MiB and about 20 ms to group, and
1,000 appended rows about 0.1 ms (Node, Apple M6). Finding groups through
the maps dominates; nearly unique keys (groups vanishing with every batch)
are the slow case.

## Row totals

Row totals (`data/totals.ts`, `rowTotals`) are a view's aggregates over
every row it shows, in a one-row table that grids show as their totals row
and charts read as any table. They are a group level of one group
(`data/group-levels.ts`), so sums are compensated and checked as groups'
are, without groups' ids, maps, or member lists.

**Following changes.** Appended rows the view shows are added, rows a
rolling window drops taken away, and rows edited in place both, as groups
follow them, reading no other row: O((appended + dropped + edited) ×
aggregates). A minimum or maximum that leaves is found again from the rows
shown. Anything else (an edit of a field the view's filter reads or of more
than a sixteenth of the rows, a new query or restriction, rows inserted, a
reset) computes them again: O(rows). The table is written once per change,
after the totals are current, and its listeners hear it then. The source
holds the totals weakly; `dispose()` stops them.

**Membership.** Taking a row away needs its values and whether the view
showed it after the table dropped or changed them. Totals over tables that
drop rows, or edited some since the last reset, keep 8 bytes per row per aggregated field, and over views that leave
rows out (a filter or a row set) 1 byte per row more, saying whether the
view showed it. Totals over tables that only append keep nothing per row.
1,000 appended rows take about 0.04 ms on 100,000 rows and 0.07 ms on a
million (Node, Apple M6); a value changed in place about 0.02 ms, the first
one, recomputing, about 10 ms per million rows.

## Row pivots

A row pivot (`data/pivot.ts`, `herceg/pivot`) is row groups by its rows
field and pivot field, made with bounds, plus an index. It has no
aggregation of its own: the first level's groups are the pivot's rows
(`rowTable`, holding totals), and the second level's groups are the observed
combinations, whose long table charts read. A wide table with a field per
value would change schema with every new value and cost rows × values ×
aggregates; the long table costs only the combinations that exist.

**The crosstab index** (`data/pivot-index.ts`) gives values slots in order
of first appearance and orders slots for columns (categories by dictionary
place, numbers and times ascending, missing last). It maps a row and slot
to the combination's position:

- dense, an `Int32Array` of rows × slots with room for half again, while
  that is at most 2^20 entries (twice that for an index already dense, so
  it does not flip back and forth) or no larger than sparse;
- sparse otherwise: compressed rows of ascending slots, built by two
  counting sorts and searched by bisection.

Appends extend the snapshot (a dense index in place when it has room); a
renumbering rebuilds it. What the next read would rebuild is released as
soon as the groups follow the change, so a pivot never holds a stale index.
Aggregates are read from the long table on demand.

**Generated column ids** are JSON arrays of a tag, the pivot field, the
value's kind and value (numbers as text, so infinities stay apart from
labels) or a missing or total tag, and the aggregate's name, operation, and
field. They hold no place, code, or display label, so layouts can key on
them.

**Bounds.** Before groups change they are asked what the change would make
them (`GroupBounds`): table rows tracked, and per level groups and values.
Groups being built ask as they grow, so a refusal comes as the limit is
passed. Groups following a view count first without changing anything, so
a refused change leaves them exactly as last published: they stop
following and answer from their own record of each row's group. Following
edits counts more than recomputing (values kept, and groups their last rows
leave), so what is refused is asked once more as recomputed. Owned bytes
count the groups' typed arrays now, what growth would take under their
policies, the most readers can still make them take (every group's rows
listed, a sorted view's order, children lists), the index, the tables, and
fixed allowances per map entry, key, and generated column. A randomized test
of appends, drops, resets, filters, updates, and listings holds the typed
arrays within the limit at every step. The bound is an estimate, not a heap
cap: long labels and object overhead can exceed the allowances, and peaks
during reallocation are not counted.

A million rows by 100 row keys and 10 or 100 values builds in about 40 ms,
about as long as grouping by the two fields; the index takes at most about
5 ms. 100,000 row keys of two values each (about 200,000 combinations) take
0.16–0.28 s and 73 MiB, 39 MiB of it typed arrays (Node, Apple M6).

**Totals row.** A pivot made with `totals: { row: true }` has a row of
each pivot value's aggregates over every row with that value, and of every
row (`columnTotal`), folded from its own groups (`data/pivot-totals.ts`):
its combinations by their pivot values, and its rows into one. Running
sums, counts of finite values, and extremes fold into the aggregates of
the rows themselves (a mean is never a mean of means), so the row is of the
same state as the crosstab and holds nothing per row; a sum that folding
left beyond its accuracy is summed again exactly from its rows. It is
folded again when read after the groups changed (their revision, which
moves with every change of their running aggregates, published or not):
O(combinations): about 0.5 ms for an append of 1,000 rows to a pivot of
4,000 combinations and a read of its totals row. A pivot folds it as it is
disposed, while its groups still hold their rows; one stopped at a limit
before its totals row was read folds its groups as they were, keeping the
compensated sums, since the table's values are no longer theirs. The
folds are counted in the pivot's bounds and `byteLength`.

## Contributors

A derived row's **contributors** are the rows of its source it stands for:
a group's rows, the rows an aggregate's finite values came from, a
filter's one row. Coverage ([Selected rows](interaction.md#selected-rows))
counts what a selection holds of them. Every producer registers, for the
table it writes, a **record** in `data/contributor-records.ts` (a registry
that imports no code): its source, two revisions, and what it keeps
anyway. Queries of the records are the **lineage reader**'s:
`data/contributors.ts` and the modules it loads (`derived-links.ts`,
`totals-links.ts`, `removal-log.ts`), with coverage and membership
histories in `model/`. A pivot grid, a plain `groupRows`, or a derivation
that no chart reads through lineage carries none of the reader.

- **`revision`** moves whenever a target's contributors may have changed
  other than by the source's appends and front drops: keys or a filter's
  fields edited, rows inserted, a reset, a view's new query, a groups'
  table frozen or disposed. An edit of an aggregated value alone does not
  move it; the value's finiteness is the reader's to follow.
- **`layout`** moves whenever targets are renumbered (groups emptied at the
  front compacted, a derived table computed again).

A **link** is one step from targets to the rows of its input side:
`contributors(target, visit, field?)` visits each input row behind a
target once, `targetsOf(row, visit, field?)` each target a row feeds,
`targetAt` the one target of a partition, `count`, and `incidences` every
pair in one pass. `field` names a target field whose contributors differ
from the target's rows: an aggregate of a field reads that field's finite
values, so its contributors are the rows where it is finite. `classOf`
names the rows a field reads, so fields reading the same rows (counts of
rows, keys) share counts. A link is a **partition** when each input row
feeds at most one target, and **single** when each target has one row.

| Producer | What it records | Link, made by | Partition |
| --- | --- | --- | --- |
| Row groups, each level; pivots' cells and rows (their groups' levels) | Its own links, which read member runs and slots only it holds | Member runs and `groupOf`, a level above the last through parents (groups) | Yes |
| Row totals | Its view and aggregates | Every row the view shows, of the one target (`totals-links.ts`) | Yes |
| Derived tables whose steps work row by row | The derived rows' source slots, kept anyway to follow appends | A gather by slot, searched by halving (`derived-links.ts`) | Single |
| Other derived tables | Its steps, each step's row count, and the trace a reader asked for | A trace of each step, below (`derived-links.ts`) | Aggregates are; rolling windows are not |

**Derived traces.** A derivation that aggregates, ranks, or rolls is
traced the first time a reader asks for its links: its steps call hooks of
a tracer the reader gives (`Trace` in `derive.ts`), and running them again
records stretches (row-by-row steps between, as gathers) and layers
(aggregates as each output row's input rows, compressed into one array
and offsets; rolling windows as each output row's window in its group's
order). The trace is recorded again with each computation while a reader
holds it, and let go once none does. An aggregate's layer keeps 8 bytes
a row of its input (each row's output row, and the lists), and a byte a
row for each field with missing values; a rolling window's more, with its
order; `lineageCost` estimates a trace before it is made.

**Chains.** `relationTo(target, ancestor)` (`data/contributors.ts`)
composes the records between, top first, into a **relation**, shared by
every reader of the pair. Links compose lazily: a traversal walks each
link in turn and nothing is flattened, so a bar of 1,000 groups over a
million rows holds no list of a million pairs. Composition is done again
only when a record replaces its links (a derivation computed again). A
traversal that can reach a row twice (an aggregate of rolling windows)
marks rows by a stamp per row, 4 bytes a row made on first need. A chain's
revision adds the layouts of the records below its top, whose
renumbering changes the positions the top reads. Each read catches the
records up from the ancestor toward the target first, so a read from a
source listener that runs before the producers' own answers for the rows
the source holds. A reader **holds** a relation (`hold()`, released by the
returned function) for as long as it reads it; what the relation built for
readers (traces, logs of dropped rows) goes with the last hold.

**Measures.** A relation states a **measure** (`measureOf`, a `Measure`
of `op` count, sum, mean, median, min, max, q1, q3, stdev, variance,
distinct, first, or last) only where the field is one such aggregate step
over a field of the ancestor, reached through steps that keep rows one
for one. Nested aggregates, rolling
windows, calculations after an aggregate, and fields of tables between
have coverage and no measure. Producers stopped at a limit or disposed
state none: their values no longer follow the rows.

**Rows dropped.** A row the source dropped is gone from the table and
from its producers' links, so a reader that counted it would have nothing
to take it from. Groups and totals over tables that drop rows therefore
remember the rows they drop in a log while a reader holds it (`hold`,
counted per producer, so every level of row groups shares one log): each
row's slot, target, and values of the fields they read, in a ring of a
sixteenth of the rows and at least 4,096 (`data/removal-log.ts`), 4
bytes plus 8 a field a row; a reader asking for a row the ring has
forgotten counts again. Derivations do not; relations through them count
again after a drop.

**Budgets.** `lineageCost` (`model/coverage.ts`) counts, before anything
is made, what highlighting a relation's fields through a store's channel
keeps: the membership with its transitions, the links (a trace, rows
remembered), and each class of fields' counts per target (8 bytes, 28 more
with a sum). What exists counts as it is, or as it will be once it grows
at the next read (counts and bytes past their room), whichever is larger,
and what is shared counts once.
A binding's default budget is 16 bytes a row of the bound table or 64 KiB
(`BUDGET_FLOOR`), whichever is more; a budget given is used as it is.
`budgetRefusal` names what was asked and what to do past it. Producers'
own arrays (groups' slots) are reported beside the budget, not in it.

## Level of detail

Lines and areas over sorted x use **M4 aggregation**: within each
device-pixel column only the first, minimum, maximum, and last points of an
unbroken run are kept, at their real positions and in order. A line through
those points covers each pixel column over the same vertical extent as the
full line, unlike LTTB or averaging, which can drop peaks. Dropping
intermediate points shortens the path, so dash patterns can shift.

- **Bounded output.** At most four points per device-pixel column per run
  (step curves add a corner per point). Traced polylines
  (`lod/polyline.ts`, 8 bytes a point, reused between frames) grow by
  doubling but no further than the rows in view or four points per pixel
  column, then by an eighth at a time, so a series that keeps one more
  point each frame does not reallocate every frame.
- **Gaps** split a line into runs reduced separately, so data alternating
  between values and gaps reduces less. Inside time-axis breaks, points are
  left out without ending a run; columns are columns of time shown.
- **Cost.** The reduction scans the visible index range (found by binary
  search) every frame: O(visible points), about 0.8 ms per million
  (`npm run bench:core`). For whole columns on linear scales, looking two
  rows ahead can rule out a third point in a pixel column. One or two
  points are always kept, so they need no search for extremes. In denser
  runs the scan compares x with a threshold just left of each column's
  right edge. Points at or past it get the exact test. Since the mapping
  never decreases, the result equals mapping every point. Long-format
  series scan through their rows with a loop of their own
  (`lod/m4-rows.ts`, loaded with the grouping); log scales and other row
  subsets use a per-point loop. Unsorted x is drawn point by point.
- **Kept traces.** A polyline names what its points were read from
  (`Polyline.source`: the arrays, their table's last write, the rows in
  view, both scales' mappings, and the pixel ratio), and a line or an
  unstacked area drawn again from the same is not reduced again: a title, a
  dragged rule, or a legend toggle costs nothing per row. Whatever else
  writes a polyline resets it, and its source with it. Lines along y,
  positions in bands, and series whose features record their trace
  (markers, `where`, styles along a line) are reduced every frame.
- **Y domains** come from the same visible range, so whole columns reduce to
  a min/max scan.

**Monotone curves** (Steffen's method, as d3's `curveMonotoneX`) bend lines
between the points LOD keeps, in pixels. Segments under 2 pixels wide stay
straight. A curved segment is one cubic Bézier whose control points the
polyline keeps (`Polyline.curveTo`), drawn as SVG `C`, canvas
`bezierCurveTo`, or PDF `c`, so curves add no vertices. Tracing reaches two
distinct x values past each edge of the view, so zooming does not change a
curve through unreduced data; where LOD reduces data, curves follow the
reduced points. Automatic y domains include the points just outside the
view, which bounds what a monotone segment draws. Bands and stacks are
reduced jointly (each column keeps its first and last rows and every
boundary's extremes) and curve each boundary once, shared by the layers on
either side; a segment where two boundaries could cross is straight for all,
so layers never overlap. Bands and stacks on log y are drawn straight.

### Min/max indexes

Lines, and areas filled to zero, over whole columns of at least 4,096 points
use a **min/max index** of their y field. It stores the positions of the
lowest and highest finite values of every 64-value block, and of every 512,
4,096, ... values above, plus whether a block holds a gap: about 1.4 MB for
ten million points, built in about 1.3 ms per million. With it, M4 finds each
column's end by binary search and its extremes by index query, and the y
domain is a query too. Columns containing gaps are scanned, and data where
most blocks hold gaps skips the index; the output is identical either way.
Bars crowded into columns read theirs from the same index
([Bars](marks.md#bars)).

- The **table owns column indexes** and keeps them current: appends
  recompute trailing blocks, drops leave the index valid (it covers the
  whole buffer), small in-place updates recompute their blocks, and moving
  rows (compaction or growth) rebuilds it, O(1) amortized per appended row.
  A reset or a replace of at least a quarter of the rows drops it. Charts
  sharing a table share its indexes.
- A mark asks for an index only when nothing replaced the data wholesale
  since that chart's previous draw: zooming, panning, and streaming build
  one; data replaced before every draw never does.
- **Long-format series** of at least 4,096 rows use an index per group and
  y field (`RowsIndex`, `lod/rows-index.ts`), owned by the grouping and
  shared by every chart drawing the mark. It reads values through the rows
  (`y[rows[k]]`), copying none. Blocks are numbered from the group's first
  row ever, so a window's drops discard the blocks they empty and summarize
  the one they cut instead of moving every block. It costs about 0.16 bytes
  a row (up to twice that while growing, about four times after rows
  shrink) beside the rows' 4 to 6 bytes; without it, extents read every row
  in view at about 2.5 ns each. A change in place or a reset regroups the
  rows, and the indexes go with the old groups.
- Bands are not indexed; long stacks have their own (see
  [Series rows and stacks](#series-rows-and-stacks)).

In Chrome, a [zoom step](../comparison.md#interaction) over ten million
points takes about 1.3 ms. In Node on an Apple M6, streaming 10,000 points
per tick into a million-point window takes a median of about 1.5 ms (whole
columns) or 2.1 ms (five long-format series). Ticks that move the window's
storage rebuild the index and take up to about 5 ms.

### Summaries that bound their own output

- **Histograms** keep bins, not values: on every table change one pass finds
  the extremes and another counts each series' values (by division for
  even edges, binary search for calendar ones; weights where given). At
  most a thousand bars are drawn. Measures follow from counts (frequencies,
  shares, fill per bin). Step and polygon elements are built from the bins'
  pixels, not through LOD. Faceted histograms count each panel's rows in one
  pass by series code.
- **Candlesticks** (and OHLC bars) merge rather than sample: with more
  candles in view than pixel columns, each column draws one candle with the
  first open, the last close, the highest high, and the lowest low, so no
  price extreme is lost.
- **Heatmaps and 2D histograms** draw one image of at most the plot's device
  pixels (see [Heatmap rasters](rendering.md#heatmap-rasters)).
- **Points** draw every point; `sampling: "pixel"` draws opaque points
  sharing a device pixel once, and large clouds go to the GPU (see
  [Points](rendering.md#points)).
