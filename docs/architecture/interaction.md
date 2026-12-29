# Interaction architecture

How charts answer input, keep views, share them, select rows, and expose
themselves to applications and assistive technology. For what users can
do, see the [Interaction guide](../guide/interaction.md).

- [Inspection](#inspection)
- [Picking](#picking)
- [The interaction controller](#the-interaction-controller)
- [Bindings](#bindings)
- [Views](#views)
- [Brushes](#brushes)
- [Selections and chart state](#selections-and-chart-state)
- [Sync channels](#sync-channels)
- [Tooltips and crosshair labels](#tooltips-and-crosshair-labels)
- [Pins, drags, and what a click does](#pins-drags-and-what-a-click-does)
- [Anchors](#anchors)
- [Layout controls](#layout-controls)
- [Selected rows](#selected-rows)
- [Accessibility](#accessibility)
- [Revisions and causes](#revisions-and-causes)
- [The chart handle](#the-chart-handle)
- [Chart errors](#chart-errors)

## Inspection

Tooltips, hover and click events, the keyboard, and `inspect()` all read
the model's `inspect()`.

| Mode | Search |
| --- | --- |
| `nearest-x` | Binary search for the nearest x in each sorted series (O(log n) per series), reporting every visible series there; series in no order, bars over categories among them, are scanned (`visitNear`). Only points inside the visible x range count. |
| `nearest-y` | The same along y, for horizontal bars. |
| `nearest` | The closest point on screen: outward from the nearest x until points are farther away horizontally than the best match. Points, heatmaps, 2D histograms, and contours answer with their own index. |

- Marks only choose the default mode: `nearest-x` when every mark is drawn
  along x, `nearest-y` when every mark is drawn along y, else `nearest`.
- **Policy** (`Inspector` in `model/inspect.ts`, from the chart's
  `inspection`). Along an axis, `snap` says which point each series reads:
  `shared` finds the value nearest the pointer that any series has and
  reads every series there (`inspectAt`); `each`, `previous`, and `next`
  read each series' own nearest point, last at or before, or first at or
  after, by the same binary search, and the crosshair stands at the
  pointer, the latest, or the earliest read. `within` narrows each search
  to the pointer's value plus or minus it (pixels for `nearest`). Along an
  axis, distances are compared on screen from the pointer's own pixel (a
  value's, where a reading starts from one), and two tie where they
  differ by at most `TIE_RATIO` (a ten-thousandth) of the nearer
  (`model/nearest.ts`): mapping a value to a pixel rounds in proportion
  to the numbers it works with (a linear map's range ends, a log map's
  logarithm times the pixels a decade takes), not to the pixel it lands
  on, so a share of the distance covers it wherever two points stand more
  than about 1e-8 px apart on a 2,000 px axis, and depends on the screen
  alone, not the data's magnitude or the zoom. Of ties the earliest is
  read (`earliest`, the least value along the axis, then the first row).
  A sorted series is searched by value (monotone on every axis, whatever
  a log axis does with values it cannot place), from its drawn points
  either side of the pointer's value (`Inspector.around`; at the value,
  the first drawn of a run whose first points are not drawn, however
  far), and walked outward both ways while points may tie
  (`Inspector.walk`). `earliest` starts from the nearer of those two
  points' distances (the least of any, as pixels follow values), so
  neither walk goes past the band of ties. A walk jumps what a break
  hides, stops at the first position ahead of the pointer by more than
  the band (none past it is nearer), after `GAP_WALK` (1,024) in a row
  not drawn, or after `TIE_WALK` (1,024) drawn, and is replayed, not
  stored, for `earliest`'s second pass. Of points at the value read, the
  first drawn is found by its own search (`#firstAt`), which `inspectAt`
  shares, so `"each"` and `"shared"` read one row; it and the fallback at
  the pointer's value are uncapped, linear in the run of equal values.
  `"shared"` is one `earliest` over every series' candidates, sorted
  walks and unsorted scans, each in its owner's frame (offset included)
  and within reach, starting from the least of the sorted series' nearer
  points, and whose second pass knows the least distance over all. The
  keyboard's Up and Down walk with the same methods (then, of points at
  one value, land on the one nearest the cursor across, in
  `model/keyboard.ts`), and picking's rows of paths walk their run alike
  (within the band of the nearer of the two around the query, checked
  before each row, jumping what a break hides, with the same caps);
  the `nearest` mode gives its ties, within `TIE` (a thousandth of a
  pixel), to the target painted on top, since 2D targets are float32
  geometry rounded at the pixel's size. A walk costs one or two positions
  a side on ordinary data; its worst, 1,024 tied points each after 1,023
  not drawn, about a million rows a side (about 20 ms in `bench:core`). A sorted series reads nothing
  between two drawn points its path ends between
  (`SeriesFeatures.pathEnds`: continuity gaps, `where`); unsorted series
  are scanned, and left out by `previous` and `next`. A scan
  (`visitNear`) passes rows by on their value alone, about 5 ns each,
  outside a reach of the pointer that starts at 8 pixels and grows until it
  holds what is nearest, so it keeps no index. Marks with
  `inspect: false` show no series to read.
- `inspection: false` is the controller's: the pointer reads nothing, while
  the model's inspector stays, so the keyboard reads as before.
- Heatmaps and 2D histograms always report the cell under the pointer, and
  contours the band or line there; overlapping cells report the mark
  drawn last.
- An inspected point carries its identity: the mark's index in the chart,
  its `id`, the series key, and the row (`rowOf(series, position)`). Marks
  whose series index summaries (`summarizes`: histograms, box plots, boxen,
  violins) give no row; layout items give one where an item is one row.
  This costs three fields and one map lookup per point. A pie's, funnel's,
  treemap's, sunburst's, or tree's item also carries `names`, a copy of its
  `ItemInfo.names` (its category, or a node's path below the whole tree's
  root, drilled or not).
- Keyboard navigation keeps a position within a series, so repeated x
  values are each reachable, and reads what the pointer would read at its
  point (`inspectPosition`, `model/keyboard.ts`). Along the series' axis
  with `snap: "shared"`, other series are read at the first point each
  draws at the cursor's value (those sharing its positions at its row),
  except where a mark pairs rows of its series (`Mark.alongside`, as
  stacked areas do); otherwise as the pointer reads at its pixel, the
  cursor's own point standing for its series.

## Picking

What input is on (an event's `target`, `clickedRows`, the keyboard
cursor's target) is found by one picker, `model/pick.ts`, which tests what
the frame on screen drew (the `DrawnMark` records of `marks/drawn.ts`),
never geometry made again from current data.

- **The rule.** The nearest stroke or point within reach, down to the
  first fill the point is inside. The walk visits panels from the topmost
  (insets over their parent), then marks by `zIndex` then as listed, each
  geometry as painted, the last painted first, and sorts what each
  reports (`PickResult` in `marks/drawn.ts`) three ways: a `candidate`, a
  stroke or point within reach (a point's edge, a stroke's half width, an
  outlined area's upper edge or a bar's outline, a rule's line, each plus
  the query's `slop`: 4 px, 8 px for touch; a press resolved later reaches
  as its own pointer did); a `fill` holding the point (rectangles, areas,
  and text: an area's fill as drawn, its closed outline by nonzero winding
  across the axis it runs along, curves on the curve, the outline itself
  inside), which ends the walk and is picked unless a candidate was found
  above it (a fill naming no item ends it with nothing); and a fill reached from `beside` it within reach (a cell, a
  custom shape), which counts only where no fill holds the point.
  Candidates compare by their distance to the edge; where the point is
  inside both of two strokes (both at 0), by their distance to the centre
  line (`PickedItem.centre`, which lines, step lines, rules, segments,
  rectangles' and areas' outlines, and custom strokes report); within a
  thousandth of a pixel (`TIE`) each, the topmost (`before`). Once one is
  found, marks below are asked only within its distance; under a stroke
  the point is inside, with no reach, for a stroke whose centre line is
  nearer, and a glyph the point is inside ends the walk as a fill does.
  Strokes that marks' own lookups find (error bars, rugs, contour lines,
  violins' strokes) report no centre: they rank by paint order where the
  point is inside them, and one holding the point ends the walk. Within a
  geometry, primitives are compared the last painted first by the same
  rule; a custom stroke's centre is that of the segments painting the
  point (not one whose butt end it is past). Strokes are measured as
  drawn, piece by piece: square ends paint nothing past them, so a point
  there is not inside (rules, segments, an outline's sides where the
  sides beside them are not drawn, and an area outline's runs without
  isolated points); a stroke of no length is not reached; lines' ends and
  joins are round; an area outline's and a custom path's joins are round,
  painting only outside the turn (custom paths are drawn mitered, so
  picking leaves out the tip of a sharp corner); a rectangle's outline is
  mitered at its corners and follows its arcs where a bar's end is
  rounded. A rule's label covers its own stroke.
  Lookup marks' items report fills through `HitReading.fills` (cells,
  bins, contour bands); a violin holding the point is a fill, the
  strokes and glyphs painted over its fills (outline, whisker, median dot;
  not those its inner box or a selection's violin covers) candidates over
  it, measured in one pass (`shapeDistance`). Marks
  whose items are shapes of several kinds painted over each other
  (candlesticks, box plots, boxen: `Mark.pickDrawn`) are walked shape by
  shape as marks without lookups are, a body over its wick and a median
  over its box, and their lookup only names the item a hit shape stands
  for (`Picker.#named`): a whisker is a stroke, and a hollow candle's
  body is reached at its outline. Draggable rules are
  asked first, alone (`#ruleAt`), so a rule among lines is still grabbed.
  Points are found through their mark's index; of
  points as near, the highlighted, then the later. Nothing outside a
  geometry's or lookup mark's clip is picked, and a stroke is measured to
  what the clip shows of it (its segments cut to the clip widened by half
  its width); strokes of no width are not reached, though a rule's label
  is (`ruleDrawing.labelBox`). A query may name a
  series (a keyboard cursor's), and then reaches only that series' items.
  Marks with `pick: false` are passed over.
- **Paths to rows.** A line's or area's hit segment is resolved in its
  logical series (`drawn-parts.ts` builds the trace part): for sorted
  series, the eligible observation nearest the query along the axis on
  screen, from the query's own pixel, among those inside the segment's
  span and the two bracketing it, in the run the segment draws (on a
  panel's own categories, by their places), then back through its run
  while points tie as inspections tie them (at most `TIE_WALK` eligible,
  on through those at its value to their first); for unsorted lines and areas, the path
  point's own position, which `drawn-parts.ts` finds by walking the series
  as it was traced (rows the trace cannot draw end a run, rows a break
  hides are left out, steps add their corners) when first asked.
- **Lookups.** Marks whose geometry says too little (candlesticks,
  distributions, heatmaps, 2D histograms, contours, error bars, rugs) pick
  or name their own items (`Mark.pickItem`), through the lookups the picker hands
  them in the query (`marks/lookups.ts`), so their picking code loads with
  the picker rather than with every chart. Layout marks pick through
  `LayoutResult.itemAt`. Custom marks pick the items their `item` calls
  drew by their shapes (`Mark.pickItem`, through a grid of the items'
  boxes: groups last painted first, a shape's stroke before its own fill,
  a filled shape holding the point ending the search), or, drawing none,
  their series' nearest point within 3 px plus the slop; ranges drawing
  none are not picked.
- **Loading.** The picker is a chunk of its own, loaded by the controller
  once a `hover`, `click`, or `contextMenu` listener is added or a row
  selection taking clicks needs it; until it loads, input that needs it
  waits, and is resolved, in order, once it is here (each Enter on what
  the keyboard cursor was on when it was pressed: a row by its identity
  in the table its mark reads, an aggregate or cell by its place,
  categories by name; nothing for one gone since). Once one chart on a page has
  loaded it, later charts take it at once. What it reads series with
  comes from the chart in a kit (`PickKit`), so the chunk shares no
  module with a chart's first chunk.
- **Input resolution.** A record is current while the tables and views it
  read keep their versions and the chart's options and marks are
  unchanged. Clicks and context menus arriving while it is not wait; the
  chart resolves them in `#finishFrame` right after the next frame draws
  (`Interaction.resolve`), capturing the payload before any listener runs,
  and the controller emits them after drawing. A target's `row` resolves
  the row picked when read. Each input event keeps the panels drawn as it
  was captured, so writing it as JSON later (`web/events.ts`) reads the
  axes it acted on.
- **Provenance.** A click's, context menu's, or Enter's item target gets
  `provenance` and `rows()` when the input is captured, before listeners
  run (`model/provenance.ts`, in the picker's chunk; hover never builds
  them): groups through `Mark.groupsOf` and the facet's values, the
  condition through `itemCondition` ([marks](marks.md#items)), and the
  source condition through `sourceOf` ([lineage](data.md#derived-tables)).
  `rows()` takes the item's positions then (a layout item's through
  `ItemViews.rowsAt`, a sector a drill leaves too; an aggregate's or a
  cell's from the point picked, through `model/point-rows.ts`, which
  clicks' row selections use too; others by key) and keeps their
  identities with the table's generation; reading it finds them again (a table kept in
  order in one pass, others by `positionOf`), so rows appended since are
  not among them and rows dropped are left out. Selections' `conditions`
  use the same item conditions and lineage, in a chunk the state module
  and the picker share.

## The interaction controller

What answers input is one module, `dom/interaction.ts`, loaded with a
dynamic `import()` right after a chart's first frame (an animation frame
and a task later; at once in a hidden page) or at its first input. It holds
the pointer's inspection and hover events, the tooltip's DOM, crosshairs
and outlines, the keyboard cursor and announcements, the wheel, drags,
pinches, keys, edge reports, and synced cursors. Its chunk also holds the
bindings (`model/bindings.ts`) and keyboard stepping (`model/keyboard.ts`).

What a chart *is* stays synchronous in `dom/chart.ts`: options and state,
`inspect`, pixel mapping, formatting, viewport, visibility, and selection
methods and their events, the description, the legend, and selection
highlighting. The controller changes the chart through a host
(`InteractionHost`) and receives the chart's few shared helpers as a kit,
so it imports nothing in a chart's initial chunks and bundlers split no
shared chunk out of them.

**Input before the controller.** A gate on the chart's root (`#gate`)
keeps input until the controller attaches: the latest of consecutive
pointer moves (all of them while a press is held, up to 256), and keys,
presses, releases, wheels, double clicks, and blurs in order. It decides in
the original event what must be decided there: drag bindings match the
press, accepted drags capture the pointer and prevent text selection, and
wheels and keys a binding takes have their defaults prevented. The
controller replays what was kept through its own handlers, so an early
drag goes on and an early hover shows its tooltip.

**Input before drawing.** The pointer's `hover` is read before the frame
draws ([Scheduling](rendering.md#scheduling)): `read` takes the target,
inspection, and the report's key (an item's `row` getter reads live, and
another chart's listener may move it), and notes what it read
(`#heard`: the scene, and the pointer and keyboard cursor objects each
move replaces), as `resolve` notes the hover it captures after a draw.
The controller's next `draw` takes the note: it skips a hover read in
the scene it draws, and keeps nothing after, so what else a hover reads
(a gesture's end, say) is read again at each draw. A report
whose chart a listener drew at once in the meantime is dropped: that
draw reported the newer read. Keys report from their handlers, which
draw the cursor at once; cursors other charts share, `showCursor`, and
the pointer leaving report from `draw`, once drawn.

**Failure.** If the import fails or the controller refuses the options
(bindings it cannot compile), the chart reports a [chart
error](#chart-errors), releases captured presses, drops kept input, and
takes no input, while drawing and answering its methods as before.
`chart.loading` includes the import.

**Python** single-file bundles inline the controller, so they fetch
nothing; its web assets split it into a chunk as npm builds do.

The controller's chunk size is in the [size
results](../comparison.md#bundle-size); what deferring it costs a first
hover is measured by `npm run bench:first-hover`
([methodology](../../benchmarks/README.md#first-hover)), and what each
move costs (a hover listener's change, a pan with series labels, a live
cross-filter, a crosshair across ten synced charts) by `npm run
bench:interaction` against another tree
([methodology](../../benchmarks/README.md#pointer-interactions)).

## Bindings

Input means what the chart's bindings say (`model/bindings.ts`): a list of
gestures (wheel, drag, pinch, key, double click, with modifiers matched
exactly) and actions (pan, zoom, brush, reset, cursor, orbit, moveItem,
pageScroll).

- **Presets are short forms.** `pan`, `zoom`, `brush`, `rotate`, and `drag`
  compile to bindings once per configuration (`new Bindings(interaction)`),
  after `interaction.bindings`. The form is portable: specs and Python
  write the same bindings.
- **Matching** takes the first binding whose gesture fits and whose action
  applies where the input happens (`match(type, event, applies)`): pans
  and brushes over a plot, orbits over a 3D panel, moves on a node.
  `pageScroll` matches and does nothing, so the page keeps the input.
- **One list everywhere.** The axis controller, the layout controls, and
  the input gate match the same list, so `zoom` means the same in every
  chart. Subplots with settings of their own (`panels[i].interaction`) get
  lists of their own.
- **Refusals** (a gesture bound twice, the keyboard cursor's keys without
  Ctrl, Alt, or Meta, a zooming brush where brushes select rows) are made
  by the compiler, which the spec validator also runs, so specs and code
  refuse the same.
- **Touch policy.** `touch-action` on the root follows the bindings: the
  axis a touch drag moves along is the chart's, the other the page's, and
  pinches the page's unless a binding zooms with them. iOS Safari scrolls
  the page with two fingers wherever `touch-action` lets one, so in charts
  that pinch and leave a finger's drags to the page, a `touchmove` listener
  cancels the moves of a pinch. Pages wait for such listeners before they
  scroll, so other charts have none.
- **Pinches** are the controller's in every chart. It follows two fingers,
  until either leaves, and zooms the panel that was between them: along its
  axes, or a map's or network's plane through its controls
  (`Controls.pinch`). Each move is read against the view and the distance
  the pinch began with, so zoom a limit held back does not count once the
  fingers return. Where a move finds another view or plot than the last one
  left (a linked chart, `setViewport`, a resize), the pinch starts again
  from what is shown and where its fingers last were. Drags in any panel end as it begins, and none begin
  beside it (`ItemViews.endDrags`, `pinching`).
- **Pixels, not values.** Pans and zooms work in pixel space through the
  scales, so they behave the same on log and broken time axes. Wheel
  steps, pinch moves, and keys between frames add up without drawing, each
  acting on the view the one before asked for (`#shown`).
- A press becomes its drag's action after 3 px; one that does not move is
  a click. Escape ends a drag, putting a pan back if nothing else moved the
  view meanwhile.

## Views

Views live in one store keyed by scale instance (`viewKey(scale,
instance)` in `ChartModel`). Each position scale (x, y, right y, and each
value axis of `yAxes` by name) has an instance per group of panels sharing it (`ScaleInstance`): `""` for the
one every panel shares, else one named by its panels' keys. A gesture acts
on the instances of the panel it starts in; every panel drawing them
follows. Only what has no meaning is refused: ranges on category axes, and
axes a panel lacks.

**Transactions.** Every change of view (`setViewport`, a wheel step, a pan
move, a brush zoomed to, a reset, a synced range) runs in one
`#changeView`: snapshot, change, then one `viewport` event carrying the
`viewRevision`, the cause, the panel, each instance changed, and every
panel drawing one with its whole view. A listener's own change is the next
transaction, delivered once this one reached every listener. A map's or
network's plane is an x and a y instance joining the same transactions.
Instances a new scene no longer draws are reported fitted. `setViewport`
checks the whole change before changing anything; its refusals are
`ChartError`s with the scale or `"panel"` as `path`.

**Limits** (`ChartModel.#limit`, in `setView` and for views kept by
`update`) keep each instance inside its extent, so every way of asking for
a view is limited the same. Log axes compare ratios. A fitted view is not
limited: that would need the fitted domain, which only planning the scene
finds. Panels sharing an instance must agree on its limits.

**Edges** are reported by the controller after each frame
(`#reportEdges`): a latch per instance and side, set within `threshold` of
an end and cleared at `threshold + hysteresis`, keeping the bound it was
set at, so a view held near an end reports once, and again when the end
moves. Fitted instances report no edge: otherwise a page loading history
on edges would load, widen the extent, refit, and hear of the new end
without end. Ends of the data bound only an x every panel shares.

**Restoring state.** A chart mounted in place of another (a Streamlit
rerun, a widget drawn again) takes its state back:
`viewportStatePayload` lists every instance's view with an opaque
identity; `restoreViewportState` (`herceg/web`) gives a new chart the
views of instances it draws again and fits the others, as one transaction
of cause `"options"`. `visibilityState` and `restoreVisibility`
(`dom/restore-visibility.ts`, which Python's bundles import) do the same
for hidden series.

## Brushes

A brush selects a range, a rectangle, or a lasso (thinned past 400
points); rectangles and lassos need 3 px each way. Selections are kept in
data values, so they stay on their data as the chart zooms or resizes, and
drawn in the pointer overlay, clipped to each plot.

- The chart keeps the selection and its rules (`dom/brushed.ts`); the drag
  and its drawing (`dom/brush.ts`) load when a chart can brush or first has
  a selection to show. The brush receives the rules from the chart rather
  than importing them, so no shared chunk splits out. A drag before that
  code is there is kept (a lasso's path, else its last corner): the brush
  draws it once loaded, and one already released selects then, unless Escape, another press, another
  selection, or options without the brush gave it up.
- When zoom covers every axis a selection has a range on, releasing the
  brush (or Enter) sets the viewport instead; lassos never zoom, and
  brushes that write rows never zoom.
- With `tooltip.axisLabels`, crosshair labels come from
  `dom/axis-labels.ts` ([below](#tooltips-and-crosshair-labels)).
- **Phases.** A drag, move, or resize hands each frame's selection to the
  chart as a preview (`InteractionHost.preview`), which reports it as a
  `select` event of phase `"preview"` without changing `chart.selection`
  or writing rows (but to `live` bindings). The first move between two
  frames previews at once (`frameCount`), so the charts a live binding
  reaches draw it on the coming frame rather than the one after; later
  moves preview after their frame draws. Release commits through the
  ordinary `select` path; Escape, a lost pointer, a release where the
  brush began, or an option changing the selection meanwhile reports a
  `cancel` of the selection there is. A binding hearing another chart's
  write reports that writer's phase (`writingPhase`), and ignores the
  Escape that cancelled a gesture whichever hears the key first. Editing (`brush.edit`) is the `editBrush` binding: the brush
  finds the handle under the pointer (`Brush.handleAt`: inside moves,
  within 5 px of an edge or corner resizes), and the wheel over it
  resizes about the pointer. `clear` is a `clearBrush` binding on a
  double click, or the click that clears by default.

## Selections and chart state

A chart has one selection (`ChartSelection`, `spec/state.ts`): a brush's
ranges, or items or series by their keys. The chart (`dom/chart.ts`)
keeps it, draws brushes, and reports changes. What applications need to
set and read state from outside is the chart's state (`ChartState`,
`dom/chart-state.ts`), which every chart makes as it is made. It keeps
the bookkeeping; the chart keeps the state itself and its mutations:

- **Setters** write through `ChartState.write`, which answers `expected`
  at once (a refused write changes nothing), runs the chart's own setter
  with its cause (`"api"` for methods, `"options"` for state options), and
  records the change. References to items and series (`{ mark, item }`,
  `{ mark, series }`) become keys sorted into one order (`named`,
  `keyOf`), so selections equal by value are equal as written.
- **`update`** of state options alone applies them as options do, without
  the chart comparing or rebuilding its marks and settings.
- **Reports** go through the emitter's hook (`Emitter`, `dom/events.ts`,
  made with `ChartState.report`): every state event is recorded before
  any listener hears it, then extended once with its `basis`, the state's
  whole value as its option takes it (`state`), and for `select`,
  `conditions`, made at once. Views are reported and recorded whether or
  not anyone listens, for write-back equality and refused writes; other
  events are extended only when heard.
- **State options** apply through the chart's own setters with cause
  `"options"` (`StateHost.set`, `#setState`), which also end a gesture
  changing that state with a `cancel`; maps' and networks' lassos and
  pans end through their controls, `Controls.end`. A value equal to the one last given, or to what
  the chart last reported (a select event's previews included, so writing
  a preview back does not end the gesture), changes nothing: write-back
  from adapters' and applications' state never loops. Drill roots wait
  for the first frame's trees.
- **Bases** are the chart's token and a revision. The state keeps one
  record per live state scope (`#lives`), holding the revision its scope
  appeared at (`born`), that of its newest change (`mutated`), and the
  last report of one. The selection, what is hidden, the pin, and the
  chart's own axes' views (a chart of one panel's, and the instances
  every panel shares) are the chart's for its life. The scopes that come
  and go are kept by what makes them: facets' and subplots' own scale
  instances, and layout marks' planes (whose axes' scopes are named apart
  from the axes' instances, which may share their names: an instance is a
  plane's if the item views made it, `ItemViews.planeScope`), trees' roots,
  networks' moves, and cameras, through `StateScopes` (`model/state-scopes.ts`), which the
  chart's facet or subplots (`PanelLayout.stateScopes`) or its item views
  lend it, so a chart of one panel carries none of it. Once a scene is
  built, before any listener can write against it, `ChartState.own` has
  it reconcile the records with the model (`ChartModel.instances`,
  `ItemViews.owners`): a scope the scene no longer has goes with its
  record; one it has for the first time is born at the revision the scene
  draws, so creation counts as a change: a basis older than that revision
  (of the scope's absence, or of an earlier lifetime under the same name)
  is refused, and one read once the changes the scene draws were made is
  not. The first scene's scopes are the chart's
  from its start, so a basis read before a hydrated or waiting chart's
  first frame writes them.
  A setter records its change as it makes it, in the lifetimes of the
  scopes found before it writes (so a reset's are those it resets, and a
  scope a listener ends and draws again meanwhile is not the next one's);
  every report is recorded as it is emitted, before any listener hears
  it (and may change the state again), a newer one never replaced by an
  older, and only in the lifetime it is of: a report of a scope gone, or
  one of an earlier lifetime that waited (`revision < born`), changes no
  record. Views' reports, which the chart makes only for listeners,
  always have one. A dragged rule's `itemMove` reports a value the
  application keeps, which no write replays: no scope a rule's report
  names is a network's, so it changes no record. A state a call waiting
  for the first frame writes refuses every conditional write until that
  frame (`#waiting`). Cameras a gesture turned and not reported yet are
  read from the item views (`pendingCamera`). A write naming no panel is
  checked in the scope its setter resolves (`ItemViews.scopeOf`), against
  the panels its setter would draw first: pending changes of them draw
  before the check (`StateHost.prepare`), and the setter then changes
  those panels as drawn, drawing nothing more first, so changes listeners
  of that drawing make draw after the write. A scope the check names and
  the records lack is one no scene drew yet: before the first scene, the
  chart's from its start; after it (a camera a change waiting for code
  makes), born at the chart's revision then, a record the scene drawing
  it keeps. A conditional
  write is refused if its scopes
  changed after its basis, and reports the state again with cause
  `"api"` through the emitter's `deliver`, unrecorded, once the check is
  done (its listeners draw pending changes as they would): that report is
  no change. It is the last report's; a change not reported yet reports
  itself; a scope born since and not changed reports itself as it is now
  (`StateScopes.current`): views as a change of view reports them
  (`viewReport`, `model/view-report.ts`, planes' through
  `ItemViews.planesNow`) at the view revision reported last, and a tree's
  root, a camera, or the written node's place from the item views
  (`ItemViews.now`). A basis of another chart is refused outright.
- **Looks** of items and series load on first use, a chunk of their own
  (`selectionLooks` in `model/highlight.ts`, through `LOOKS_KIT`): the
  highlighter replaces marks' geometry with what a selection holds of
  each (`chosenIn`, cached per selection, mark, and table version), drawn
  in the marks' `selected` and `unselected` looks (`paintOf`, named
  dashes through `dashPattern`), the same paint row-selection
  highlighting uses. Custom marks read their own series' membership
  through `Frame.highlighted(table, mark, series)`, so an item is only its
  own mark's and series'. Layout marks take the rows of their selected
  items from the layouts that drew them, in every panel
  (`ItemViews.rowsOfItem`, over `LayoutResult.rowsOf`): this frame's
  where drawn, else the last frame's where it is of the same options and
  data; a frame that found one of neither draws again. Each panel draws
  its items' shares of its own rows. A look's stroke gives points and
  rectangles an outline they did not have. Annotations take no looks.
- **Conditions** (`model/conditions.ts`) translate a selection into an
  expression per table: a brush's ranges on the fields its marks place
  along the brushed axes, within each panel's facet values where the
  facet splits the mark (`within`), items through their keys' names and
  what an aggregate groups by (`Mark.groupsOf`), series through their
  field; each within its mark's view filter (`viewed`). A table gets none
  rather than an approximation; rows written then come from the marks'
  views.

**Static exports** apply the state options in `drawInState`
(`render/static-state.ts`): hidden keys apply before the first draw;
views and drill roots need a drawn scene's scales, planes, and trees, so
a first draw is followed by a second. Maps' and networks' views go to
their planes. A selection is refused: exports draw no brush overlay, and
a selection's looks are a live chart's. So are tables a transaction is
writing (`untold`), as a chart's own export refuses them: what follows
their writes, such as groups, hears of them once it returns.

**Adapters** pass state props as options; when only state props change,
they pass just those to `update`, which applies them alone, without
rebuilding the chart's options. Vue's `v-model` and Svelte's `bind:`
follow commits. Python's widget starts from the chart's
first selection and hidden keys, and answers its own conditional writes:
it compares `expected` with the latest select report's basis, and its own
writes invalidate every earlier basis. Streamlit carries selections across
the reruns that remount a chart, but items named only by their rows,
whose keys name the tables of the chart before.

## Sync channels

`interaction.sync` names a group per channel (`dom/sync.ts`): the cursor,
the view, and the selection, each on one of the chart's scales.

- **Endpoints.** A channel's endpoint is a scale instance (`#endpoint`):
  the named panel's, else the one every panel shares. A chart without one
  shares and receives no views or selections on that channel. Along y it
  is the panel's first value axis (`DrawnPanel.primary`: y, else yRight,
  else the first of `yAxes` the panel draws). A message on y or yRight carries the
  value alone, and a member applies it where its first value axis is y or
  yRight; one on one of `yAxes` names it (`yAxis`) with its scale type,
  and a member applies it only where its own first value axis has that
  name and type. A cursor is
  a value along an axis, not a view, so without `panel` it goes from the
  hovered panel and shows in every panel.
- **Delivery** is synchronous within a page: a member hears a broadcast
  before `setViewport` returns. Members apply what they receive
  (`SyncMember.receive`) without sharing it again; a broadcast that a
  receiver's listener supersedes stops, so no member ends on the older
  value.
- **Before the first frame**, while a chart loads code that frame needs,
  views and selections set on it apply at once, and their reports and
  shares wait for the frame (`#early` and `#reports` in `dom/chart.ts`).
  On charts of facets, subplots, maps, or networks, whose panels and
  planes that frame draws, calls and what synced charts share wait too,
  and the frame makes them in order; selections received wait on every
  chart, since their categories are named. The reports come after them,
  sharing each channel's state then, so a newer value a synced chart
  sent is not overwritten by an older local one: one received is selected
  again without sharing it back (its sender's rows stay its own), a local
  change is shared with the selection it replaced (a clear included), and
  planes' views are read again (`ItemViews.current`) as the axes' are.
- **Values as data.** Numbers and times as they are, categories by name
  (`#encode`, `#decode` in `dom/chart.ts`), so charts with other
  categories show the same one. A chart shares and shows cursors along the
  axis its data is placed on (`cursorAxis`).
- **What the pointer shares** is the value its crosshair is drawn at (a
  line's nearest point, a cell), so peers show what its readout shows.
  The inspection is read once per scene and place (`Interaction.#read`).
- **Snapping** of shown cursors: a received cursor is read by the
  inspector's policy (see [Inspection](#inspection)) with the channel's
  `snap`, by default the chart's own. Once drawn, it is reported as a
  `hover` with cause `"sync"` (or `"api"` for `showCursor`).
- **Across panels** (`sync.panels`, `#across`), the cursor shows at the
  hovered x in panels sharing the x scale, and with `panels` on, in panels
  with their own.
- **Across copies.** The registry (groups' members and broadcast
  revisions) lives on the global object under
  `Symbol.for("herceg.sync/1")`, so charts made by separate copies of the
  engine (notebook widgets each importing their own) join the same groups.
  Members meet only through `receive` and plain values.
- **Across frames.** Charts in a frame of opaque origin (sandboxed static
  notebook outputs) load a relay (`dom/relay.ts`) that greets every frame of
  the page's tree, posts what its charts share to frames that answer
  (tagged `herceg.sync/1`), checks what it hears (numbers, names up to
  1,000 characters, selections up to 100,000 names or lasso points), and
  broadcasts it in its frame as their member. Tested in Chrome, Firefox,
  and WebKit with sibling and nested frames; not yet tried inside JupyterLab,
  Notebook 7, VS Code, or Colab.

## Tooltips and crosshair labels

- The built-in tooltip keeps its rows from one move to the next, writing
  only text and colors that changed.
- Values are written with the axis' `tooltipFormat`, else the format the
  fields on the axis agree on (`guides/fields.ts`), else Herceg's default:
  the same formatter `formatValue`, the keyboard, the text alternative, and
  static SVG's titles use. The axis' `format` writes tick labels alone.
- **Fields, content, and headings.** Marks check the fields
  `tooltip.fields`, `tooltip.content`, and `tooltip.heading` read against
  their tables when made
  (`marks/tooltip-fields.ts`). What writes them
  (`marks/tooltip-writers.ts`) is a fourth lazy compiler beside the guide
  and feature compilers and the display code: a chart whose marks have a
  `tooltip` loads it (`ChartModel.lacks`), others never do. It changes no
  frame, so the first frame draws without it. The controller attaches only
  once it is here, so no tooltip or announcement is written without it,
  and `ready` settles with the frame drawn with it, from which inspections
  read it. An update that first needs it once a controller is attached
  draws at once too, and its tooltips gain fields and content as it
  arrives. One that cannot load is reported as a compiler is, and `ready`
  rejects. The model hands each inspector a writer in the chart's locale
  and time zone, and inspections carry the fields and each point's content
  and heading (its parts' text and styles), written when inspected for
  every point of such a mark, shown or not; layout items write them at
  their row, or for several, fields at the one row and a part's field at
  any row whose value of it they all share (`LayoutResult.soleRow`:
  `SoleRows` finds every item's in one pass over the table, for each field
  when first read, so moves read a number). A part's field is asked
  of the item first, for items that are no one row (`Mark.itemReader`,
  `LayoutItem.itemReader`: a value, or a range's ends), then of a layout
  item's names, then of the row; a `{ measure }`, a number worked out
  for the item, of the item alone. A layout item another tooltip writes
  than its mark's (a network's or Sankey diagram's node, `nodeTooltip`)
  says whose, and of which table (`LayoutItem.written`). A part's problem drawn on (a format
  on `{ series: true }`) is told once through the model's `report`,
  which the chart sets to its error path. Drawing content's styled runs
  in the box (`dom/tooltip-content.ts`) loads with the controller.
- **Paths and totals** are the writers' too. A `{ path: true }` part
  writes a tree item's names from the top of the whole tree, each level
  through its field's display, the same text as the default tooltip's
  name. They leave out a tree's part of one `level` for items of another,
  which its count of `names` says. For a tooltip total, the inspector asks the writers per scene for
  each totalling mark's text writer (`TooltipWriter.total`, made with that
  panel's axis writer, so it follows zooms) and per reading for the sums
  (`TooltipWriter.totals`, which sets or deletes `inspection.totals` in
  place, `Inspector.totaled`): readings along an axis get them, from
  `inspect()` and the keyboard's recombined readings, and `inspectAt` and
  items none. The writers refuse category, time, and range values, and
  formats that write no numbers, as each scene's inspector is made with
  them, so a chart refuses them on the first frame drawn with that code;
  the eager marks carry no check. The content chunk draws a mark's total
  after its last point, and the keyboard's reading says it there.
- **The heading** is decided once per shown tooltip by the controller
  (`headingOf` in `dom/tooltip.ts`): none with the chart's
  `tooltip.heading: false`, else the one point's mark heading where the
  tooltip shows one point, else the place (`inspection.label`). Both draws
  of the box, the plain one and the content chunk's, take that decision
  as given, so a box keeps its heading as the content chunk arrives and
  every panel's box applies the same rule. Other panels' boxes
  (`sync.panels.tooltip`) are drawn by the content chunk too, once it is
  here: fields, styled content, and headings, never `renderTooltip`'s
  content, which is the chart's own box's. That box is the pointer's or
  keyboard's reading's (or a pin's); where that reading shows nothing it
  hides, and other panels' readings take the boxes after it. Static SVG titles
  (`render/titles.ts`) repeat the one-line rule rather than import it,
  which would make a chunk shared by exports and the controller.
  Announcements read `inspection.label`, the place, and before a point
  read alone the heading its mark wrote (`headingSaid`).
- **`renderTooltip`** content is asked for when what the tooltip is at
  changes (compared as JSON, with the theme and renderer) or the chart's
  revision does (data or options), and never of an inspection the data
  changed since: the controller drops one a hover or edge listener's
  change made stale, and the adapters render content only while the marks
  and their tables' versions are those it was made on. A resize
  observer places the box again as its content changes size, so the
  adapters render into it after the call: React through a portal, Vue
  through a teleport, Svelte into an element of its markup.
- **Crosshair labels** (`dom/axis-labels.ts`) are HTML boxes placed by CSS
  transforms (`clamp()` and `calc()` over the box's own size), so moving
  the cursor measures no text and lays nothing out in script. The module
  imports no code, so loading it moves nothing out of a chart's bundle.
- Hover listeners receive inspections even with the built-in tooltip off,
  which is how an application draws its own.

## Pins, drags, and what a click does

Pinned tooltips, rule drags, and the order of a click's actions live in
the controller, so a chart that uses none of them loads no more than its
chunk and does no more work in a hover frame: each frame reads the pin
only where one is held, and a rule is looked for under the pointer only
where a mark has `drag`.

- **Pins.** A pin is the place the tooltip is held at (`PinTarget`): an
  item's key, kept with the keyboard cursor it stood for, or a value on an
  axis in a panel. Each frame finds it again (`#pinned`, `#pinFound`): an
  item by its key in each frame drawn after a change of options or data
  (`seen` is the drawn revision), among every series the inspection reads
  (`#inspected`, not only the keyboard's stops); a value through
  `#cursorAt` and the chart's `snap`, along the axis the inspection
  follows (`#pinAxis`). A value pin is made only where the inspection at
  its value reads the picked item's series. A pin whose item is gone, or
  at a value where no series has data, lets go and reports it; one out of
  view hides the box, and no hover tooltip shows meanwhile. A new pin is
  resolved before it is reported. Pinned, the tooltip box takes pointer
  events, the `group` role, and focus (kept as its content is drawn
  again); a pointerdown outside it (`#watchOutside` listens on the
  chart's root node, each shadow root around it, and the document),
  Escape, or a second click lets it go. A click's pin toggle is decided
  as the click acts (`#clickPin` returns a function), so clicks queued
  while picking loads toggle in turn. The chart's `pin()` checks
  `expected` and names references through its state before calling the
  controller through `model.pins`, and `pinned` reads it; a pin asked for
  before the controller loads waits on the model (`model.pinning`), and
  one before the first frame or before picking loads waits in the
  controller (`#pinLater`), applied in the next frame drawn.
- **Rule drags.** A press within 4 px of a rule with `drag` starts a
  `move` press instead of a binding's drag: the rule mark's `moved` map,
  keyed by the chart's model so charts sharing a mark move it apart,
  holds the value (data, from the scale's `invert` of the clamped
  pointer) that draws it at the pointer, reported once a frame as a
  preview (`#previewRule`); release commits and clears it, so the next
  frame draws the options' value; Escape, a lost pointer, options without
  the rule, and destroying the chart clear it, release the pointer's
  capture, and report a cancel at that value; so does a drop whose rule
  or panel went meanwhile. A move with no button held, or a leave while
  the chart holds no capture of the pointer, is a release the chart
  missed: a commit where the rule was. The drag is its pointer's
  (`#besideRule`): other pointers neither move nor end it. A press while
  picking loads, in a chart with draggable rules, waits for picking with
  the pointer input after it (`#waiting`, played by `#playWaiting`;
  Escape gives it up). Options that make the rule again along the same
  axis, scale, and panel hand the drag to the new mark (`#handOver`).
  Draggable rules' axes join the touch policy, so touches on them are not
  the page's. `itemMove` carries
  `markId`, `phase` (node moves' is `"commit"`), `axis: "right"` for
  rules on the right axis, and the panel in subplots.
- **One activation.** `#clicked` computes the picked target once, then
  decides: a click inside a pinned tooltip is the content's; a legend
  entry does its legend's `action`; a tree's item where `zoom` drills
  drills and nothing else (through `model.drills`, the drill support's
  hook, so the drill is done before `click` is reported); otherwise the
  selection (`interaction.select`) and the pin (`tooltip.pin`) each act
  on that one target, then `click` is emitted. Enter on the keyboard
  cursor goes through the same order and reports a keyboard `click`.
  A listener that destroys the chart stops the rest.
- **Legend actions.** The guide compiler (`guides/legends.ts`, lazy)
  gives entries of a `"select"` or `false` legend no `targets`, so the
  core legend toggles nothing, and a select legend's entries the series
  they name (`selects`); the controller turns a press into a `series`
  selection through `host.select` and names entries by what a press does. The
  chart's legend notes the entry each click is on before it acts
  (`Legend.clicked`), so a click held while the controller loads is
  reported as that entry even when a listener took the legend away.
- **The pointer cursor.** Where the chart's own click acts
  (`#clicksAct`: `select`, a pin by click, a row selection taking clicks,
  or a tree that drills), the pointer reads what it is on as an inspecting
  chart does (`#reads`, so `busy` pauses value animation under it), and
  `#aim`, after the hover read in each frame, decides whether a click there
  acts in `#clicked`'s order: off the panels, only on an axis label, as
  presses there click, and in a panel, nowhere a plain mouse drag moves
  the crosshair cursor (whose presses click nothing); a row selection's click (`RowLink.clicks`, which
  asks a layout whether an item holds rows, `LayoutResult.holdsRows`,
  rather than reading them); a drill or the middle's drill out; `select`'s
  item or series; the pin `#pinOf` would make; an item a `click`
  listener's `interaction.clickable` declares (`#declared`, which only
  adds: the compiled rules or function of `model/clickable.ts`, which
  reads `where` on the item's row, or a layout item's sole row,
  `LayoutResult.soleRow`; the expression compiler `where` needs loads
  only for such rules, `#loadCompiler`, and what model/clickable.ts reads
  of the chart's own code comes in the kit, as a lazy module importing it
  would split it out of the chart's chunk). It decides once per move,
  scene, and drill frame: `#on` keeps the scene, `transitionItems`, the
  pointer, and the target the hover read picked, so one pick serves both,
  and is dropped when clicks stop acting, and its decision when the
  options or the click listeners change (`listened`). The root's cursor is written
  only when the chart's choice changes; a draggable rule's resize cursor
  wins, touches and drags show none, and a frame after a drag shows it
  again. Picking loads at the first move of such a chart; charts whose
  clicks act on nothing pick nothing for it.

## Anchors

An anchor (`anchor(chart, element, options)`, `dom/anchors.ts`) is a
module of its own, which applications load by importing it; a chart keeps
only hooks for it, so charts of applications that never anchor carry a
field and a few calls (`MountedChart.anchors`, which makes a chart's
`Anchors` with what it lends its controller, picking's kit, and the frame
on screen's drawing).

- **Placing.** As each frame finishes (`#finishFrame`), before its reports
  (drills, viewports, selections, then the controller's overlay and hover)
  can run listeners that change what it drew, and so before `render` is
  emitted, `Anchors.place` places every anchor of the frame on screen:
  every place is read first, then anchors are shown and hidden, so what
  that runs (focus leaving a hidden anchor, refusals' listeners) changes
  nothing read; a placing begun meanwhile ends this one. A point maps
  through its panel's scales as drawn: the value transition's moving
  panels and category places while values move (`ValueAnimation.drawing`),
  else the model's. Each wrapper is positioned by two translations, the
  place in pixels and the wrapper's own percentages for its side and
  alignment, so an element changing size keeps its side of the place
  without a frame. Its `transform`, `data-side`, and a fitted one's slide
  are written only when they change, its `display` only when it shows or
  hides. `anchor()` and
  `set()` ask for a frame, which draws nothing new when nothing else
  changed: it places, and reports no `render`.
- **Fitting** (`fit`, "flip" by default) keeps a wrapper inside the
  chart's box (the root's size, the scene's). One `ResizeObserver` per
  chart observes the fitted wrappers that show, made with the first and
  disconnected with the last. A fitted anchor keeps one size, the last
  measured, on the side it was on, and the step it takes among its places:
  its side, the box's other side, and the other side of the box's edge
  (`stepOf`). So frames place it with arithmetic alone, as the callback
  does: the step it takes while it fits across its side at that size (CSS
  `position-try-fallbacks` keeps the last option that fitted the same
  way), else the first step that fits, else the one crossing least, which
  at one size is the one with the most room; then a pixel slide added to
  the first translation, and written with it, per axis where it changed,
  as `--hg-anchor-slide-x` and `-y` for the element's CSS (custom
  properties inherit through the adapters' portals; removed with `fit:
  "none"`). It starts on its side when it shows and when its
  `side` or `fit` changes. A wrapper showing is laid out at `opacity: 0`
  on its side until the observer's first size, which is delivered before
  paint; where that size takes another side, the wrapper slides on its
  side and waits for the next frame to write the other and observe it
  afresh (writing `data-side` in the callback could resize an observed
  element at the depth just delivered, which the browser reports a frame
  late as a `ResizeObserver loop` error). The callback places by the
  options of the frame that placed the wrapper. At a fixed place a wrapper
  changes side at most once after a measurement. Going back would need the
  first side's room to hold the size measured on the second, and the
  second's room not to, though it held the larger size the first could
  not; and a size that fits nowhere keeps the place with the most room.
  CSS that sizes the element by `data-side` is measured only once the side
  is taken, so it can settle where another side would have fitted at its
  size there.
- **Items** (`dom/anchor-items.ts`) are read with picking's code, which the
  first item anchor loads (`model/pick.ts`, passed in once loaded, so no
  chunk is made for anchors). A layout mark's item stands at its box among
  the panel's items (a sector at its middle; marks that publish none, such
  as networks, keep it hidden); another mark's at what draws
  it in each drawn-mark record of the frame (`boxesOf`): bars' and points'
  primitives by the rows they record (searched for where those ascend; a
  point as its symbol's own box at its radius), a line's or area's
  observation and a cloud's point at its row's place, a custom mark's shapes
  (`Mark.itemBox`), others by each primitive's part; each piece cut to its
  geometry's clip and a decoration's panel box, then joined. During value
  transitions the frame's geometry stands in for the scene's
  (`FrameDrawing.geometry`), so a bar moves with its interpolated root and
  tip. Lines' and areas' observations stay at their destination while
  their trace moves.
- **Rows.** The rows an anchored item names are found once per change of
  its table or of its mark's view's question (`AnchorRows`): in full through the item resolver after most
  changes, and after rows are appended and dropped from the front, in the
  rows appended alone (by the field's codes or values the key names, as
  `rowsNamed` reads keys), those kept moving forward. Keys no anchor
  names, and tables of none, are forgotten, and their subscriptions end.
- **Wrappers.** A layer of the chart's, before the legend in the root
  (so after the root in the tab order, over the plots and the legend,
  under the tooltip), holds one wrapper per anchor, `display: none` until
  placed. The controller and the chart's held input before it loads leave
  events inside the layer to the application (`InteractionHost.anchors`):
  no hover, press, wheel, double click, menu, or key of the chart's; focus
  moving into it ends the keyboard cursor. The controller keeps the
  fingers it took the press of until they leave the chart; another finger
  (pressed in the layer, even while the controller loaded) moves, ends, or
  cancels none of the chart's presses and pinches, wherever it moves.
  Hiding an anchor whose wrapper holds focus focuses the root first.
- **Refusals.** Options are checked once per `set` and refused through
  the chart's report path (`invalid-option` or `unknown-reference`, phase
  `validate`, path `anchor.*`), as the frame that places them meets them;
  the anchor stays hidden. Only an element anchored already (a `WeakMap`
  of elements to their anchors, across charts of one engine copy) and a
  destroyed chart throw.
- **Ownership.** The chart owns wrappers and its `Anchors`; the
  application owns the element, which `remove()` detaches. Destroying the
  chart removes every anchor and ends its tables' subscriptions; a handle
  the application keeps holds its chart until it lets go of it.

## Layout controls

Layout marks are navigated by controls of their family, each its own lazy
chunk:

| Family | Module | Does |
| --- | --- | --- |
| 3D charts | `dom/orbit.ts` | Turn the camera |
| Maps (and network planes) | `dom/map-controls.ts` | Pan, zoom, lasso |
| Treemaps, sunbursts, trees | `dom/drill.ts` | Drill in and out, with breadcrumbs |
| Networks | `dom/node-drag.ts` | Move nodes |

- A mark names the controls its options turn on
  (`LayoutMark.controls(config)`, with the sentence the description adds
  about its keys) and the parts of `interaction` it takes
  (`LayoutMark.interactions`); `ItemViews.interactions` refuses the rest.
- The chart loads `dom/layout-controls.ts` with one `import()` when its
  marks ask for controls, which loads each family once and mounts it with a
  host (`dom/controls.ts`). The optional `ItemViews` runtime owns active
  controls, their pending import, and their latest scene, with no browser
  imports. Promise identity rejects obsolete imports.
- Controls match the chart's bindings (`ControlsHost.bindings()`), listen
  on the root with their keys in the capture phase, and change the chart
  through its public methods or the item state behind `setDrillRoot` and
  `setItemPosition`.
- Each command starts from the pending state, so presses faster than
  frames add up. Node moves name the layout they were made in, so a move on
  a network whose data changed and is not drawn again is dropped rather
  than misplaced.
- They share a toolbar (`dom/toolbar.ts`) of named buttons, focusable while
  hidden, which `interaction.toolbar: false` keeps from showing (`toolbars`,
  read each time a family shows it); keys and gestures stay. Ordinary line charts carry only the public setters and small
  bridges for loading, drawing, and events.
- A toolbar stays in its panel's plot, clear of the strips kept for credits
  (`scene.reserved`) and of the insets painted over the panel; without room
  for one button there, it is left out. Its open menu may lie over other
  panels and insets, but not over a credit: the button is clear of them, so
  a menu over the button always has somewhere to go.
- Presses and the wheel on a toolbar are never a plot's, whichever family's
  it is: the interaction controller and every family's gestures ask one
  predicate (`onToolbar`). Its buttons show unasked, over points the pointer
  may have come for, so a pointer over them still reads the plot; over its
  menu it reads nothing. A press on a plot that moves onto a toolbar, or is
  released there, clicks nothing. Events of a captured press target what
  captured it, so until the press drags, the controller asks the page what
  is under the pointer.
- Controls a finger presses are 44 px wide and high, by one rule
  (`dom/control-size.ts`): the media query of a coarse primary pointer, and
  the size. The toolbar reads the query each time a scene places it, with
  the arithmetic of whether its row fits, and listens for no change: a
  pointer that changes counts from the next scene. The grids' stylesheets
  put the same two constants in a media rule (the column menu's entries,
  the button of a remote grid's notice). The chart gives its model the size
  before each scene (`ChartModel.touch`, 0 for a mouse and in static
  output): a tree's path is as tall, and the navigator's sliders as wide.
  Legend entries that are pressed take rows of `TOUCH_ENTRY`, and once the
  controller is here, reach over the gaps between them: 28 px, where rows of 44 would
  leave a phone's chart of a dozen long names no plot. An export of a live
  chart keeps the layout on screen. A brush's edges go by the press itself
  (`Brush.handleAt`): 22 px for a touch, leaving the middle third of a
  narrow brush to move it by.

## Selected rows

A chart's `rowSelection` binds it to channels of selection stores, one per
table its marks read (`model/row-selection.ts`). The binding is an object
made by `rowSelection()`, so its code comes only with charts that import
it; charts without one carry the hooks that call it and the sentence of
how many rows are selected.

**Binding.** The model calls the binding's `check` as it validates
(refusing gauges, radars, 3D marks, stores of tables no selectable mark
reads, and brushes over summaries' statistics), and the mounted chart
calls `mount`, which returns a `RowLink`: store subscriptions, what the
chart's gestures wrote, and the model's `highlight` hook. The chart calls
the link where gestures end. Selections from synced charts and
`select(…, { rows: false })` write nothing. The link handles Space and
Escape after the chart's own keys. The model directory stays free of the
DOM: the link reads the chart through a structural interface. Stores
freeze what they hold, so the link tells its own writes and what it saw
by the selection's identity alone.

**What a gesture selects** (`model/selected-rows.ts`) comes from what the
last scene drew, so rows not drawn (outside bands, in breaks, unplaceable)
are never selected by lassos, clicks, or keys.

| Gesture | Writes |
| --- | --- |
| Range brush | Per table, the disjunction over marks in its panels of each mark's condition: its places along the brushed axes in range (category ranges as label lists), joined with a series field's shown series, a row view's filter, and the facet panels covered. Stacks brushed along values select their drawn tops as rows. |
| Lasso | Each row's anchor tested against the outline in pixels, after its bounding box (bars through `BarMark.placement`). |
| Click | The picker's topmost item under the pointer among marks of bound tables ([Picking](#picking)): its row, or a summarized point's rows through `Mark.summaries` or `Mark.summarized`. |
| Layout items | The mark's own `rowsOf` (a slice's counted rows, a subtree's rows, a link's rows) and `lassoed`. An item standing for no bound row changes nothing. Whether a click would select rows, which the pointer's cursor shows as it moves, `holdsRows` says without reading them. |

Results are computed for every table before any channel changes.

**Membership** (`model/memberships.ts`, `membershipOf`) is a byte per
table row, kept per store and channel while someone holds it, so charts
showing one channel share it however often the channel is set.

- **Bytes.** They grow in place past their end as rows arrive (room for a
  quarter more, then twice the rows at each capacity crossing), so an
  append tests only the new rows and readers holding the bytes see them
  unchanged. A change of rows already there (a new selection, an edit of a
  field the condition reads) writes a new array, testing again only the
  updated span when the selection is the same; a change heard out of turn
  (made inside an earlier listener of the same table) tests every row
  again. Brush conditions are tested a column at a time, each comparison a
  branch-free loop of its own; other conditions row by row through the
  compiled condition.
- **Changes.** A reader asks the membership's history
  (`model/membership-changes.ts`, `historyOf`, part of the lineage reader)
  for a `cursor()` and later for `changes(cursor)`: `unchanged`, a
  **delta**, or `rebuild`. A delta spans
  table versions between which the table only appended, dropped from the
  front, and changed values in place: `dropped` rows went from the front,
  `left` lists positions in the earlier layout (dropped selected rows
  among them), `joined` positions in the later one, and `updated` the span
  whose `fields` changed in place, which a selection may hold whether or
  not it changed. Insertions, resets, and sorts give `rebuild`.
- **History.** A membership tells its history each transition once one
  exists, and a first frame alone makes none. Histories load apart
  (`model/membership-history.ts`, `historiesLoaded`), the first time a
  summary or coverage follows changes; until then readers count anew. The history finds what
  changed by comparing the old and new bytes four rows at a time as the
  membership writes them, counting the rows that differ without a branch
  a word before listing any, so a change past its bound costs a pass over
  the words rather than a list; a lagging reader gets the deltas it missed merged
  (a row that left and joined again changed nothing). History holds at
  most an eighth of the rows' positions (at least 16) and 64 transitions;
  past that, the oldest go, and their readers rebuild. Readers hold the
  history (`hold()`); once the last lets go, it stops listening and
  readers of older cursors rebuild.
- **Counts.** The membership keeps its selected count, so descriptions
  read it each frame: across a rewrite its history listed, the count moves
  by the rows that joined less those that left (`hear` says how many);
  after any other rewrite it is counted again when next read.

**Coverage** (`model/coverage.ts`, `coverageOf`) is what a channel holds of
each target's [contributors](data.md#contributors) through a relation:
`selected` and `total` distinct source rows, a `state` (`"none"`,
`"partial"`, `"all"`; no contributors is `"none"`), and for a field with a
measure, the selected rows' count, sum, or statistic beside the target's
value (rows all selected read the target's value itself); `of(target, field)` gives
them together, with a measure only of the field named. Each read catches
the relation up first, so a target's value and its counts agree; readers
of every target (a line's selected runs, a bar per group) read
`counts()`, caught up once, since a catch-up walks the relation's records,
their producers, and their views. It is
kept per relation, store, channel, and class of fields, so fields reading
the same rows share it, two stores of one table under one channel name do
not, and two aggregates of one group reading different finite values do
not. Readers hold a coverage (`hold()`): while held it keeps its
relation's links and the membership's history, and with the last release
lets them go at once, its counts too (a later read counts again). A read
without a hold keeps them until the coverage is collected.

- **Following changes.** Counts are kept per target as two `Uint32Array`s;
  sums as compensated high, low, and error parts with a count of negative
  contributions, 28 bytes a target more. A delta changes the counts of the
  targets its rows feed and reads nothing else: rows that left and joined
  through `targetAt` (partitions) or `targetsOf`, rows appended into the
  totals, rows dropped through what their producer remembered. An edit in
  place of a field the class or the sum reads counts the updated rows'
  targets again from their contributors, and a sum that lost its accuracy
  is summed again. Work is counted in incidences (row, target pairs) read:
  for partitions, rows changed.
- **Counting again.** A new relation revision or target layout, a
  membership's `rebuild`, a drop through a relation that is no partition
  or past what its producer remembered, all count every incidence once.
  Coverage of an older layout is never remapped.
- **Statistics.** A measure is one aggregate step over a field of the
  bound table (`Measure.op`: count, sum, mean, median, min, max, q1, q3,
  stdev, variance, distinct, first, last). Means divide the compensated
  sum by the count. Each other statistic keeps a value per target (13
  bytes with its bookkeeping): minimums and maximums follow joins and
  leaves with a count of the extreme's copies, read the target's selected
  contributors again only when the last copy leaves; the others are marked
  stale by any change to the target and worked out again from its selected
  contributors, in the producer's order, when read (once a frame), as the
  aggregate works them out (sample deviations, quantiles by the
  documented rule, distinct finite values, first and last in order).
  Quantiles sort a touched group's selected values again, so a brush
  step that touches every group reads every contributor (about 14 ms a
  step for 1,000 groups of a million rows in Node). Where that is too
  slow, an index per partition relation would make it O(log) a changed
  row: each group's contributors sorted by value once (shared by channels
  and by the median and quartiles of one field), with a bit a rank and a
  Fenwick tree over 32-rank words per channel, as box plots keep
  (`marks/rank-trees.ts`). A changed row's rank is found either by an
  inverse (4 bytes a source row more, about 8.25 a row in all) or by a
  binary search of its group for its value and position (about 4.25 a
  row). Either is built on repeated reads of a stable order, invalidated
  by appends, drops, edits of the field, new groups, and relation
  revisions, loaded lazily, and counted against the binding's budget;
  relations that are not partitions would keep sorting. With
  none selected a sum or distinct count is 0, any other statistic NaN.
- **Targets of one row each** (a filter's output) read the membership
  directly and keep nothing.

A brush over a million rows with a bar of 1,000 groups following takes
about 1 ms of coverage after the membership's 2 ms; 1,000 rows
appended, about 0.25 ms, making about 1 KB (Node, Apple M6).

**Highlighting** replaces a mark's geometry through the model's hook while
its table's channel holds a selection.

- Glyph-per-row marks draw twice through their own geometry: unselected
  rows dimmed (`fillOpacity` × 0.25) and selected rows, under keys of their
  own (`\u0001off`, `\u0001on`) so they draw into buffers of their own.
- Lines and areas draw whole and dimmed outside the pixel spans of runs of
  selected rows and as drawn inside them (an SVG `clipPath` or a canvas
  clip), so the highlighted part is the very curve, level of detail, and
  stack the mark drew, and each pixel is painted once. Where no span tells
  rows apart, selected values are drawn over the dimmed line at an opacity
  that composites to the original color.
- Large GPU point series draw as two clouds that stream as their cloud does
  (`PointCloud.stream`), so the selection stays on the GPU.
- Summaries draw their own selection (`Mark.selectedGeometry`) through what
  the highlighter lends (`SelectionDrawing`): histograms bin the selected
  rows' weight, distribution marks summarize the selected values
  (`Summary.whole`, `partWidth`, `partDensity`), heatmaps and 2D histograms
  draw squares (`marks/cell-selection.ts`) or a second image when cells are
  tiny or many.
- **Summaries following changes** (`marks/selection-changes.ts`). From
  the second frame a chart draws with other bytes than its frame before
  (`Following`, `marks/summary-following.ts`, by the frame's `owner`; a
  mount or a static export counts once and keeps nothing, however often
  its marks were drawn by other charts), a summary keeps, per membership, what
  it counted and moves the rows a delta says left and joined
  (`changesOf`, `counted`). What does so is one lazy chunk, the selection
  followers (`marks/selection-followers.ts`): that frame starts loading
  it, and until it arrives summaries count by a pass, which draws the
  same. It takes what first chunks hold (compensated sums, the budget's
  message) as a kit rather than importing it, and marks hand it their
  internals as callbacks (a histogram's bins by series, `CountedParts`; a
  distribution's summarizing of the groups a change touched,
  `selectedSummary`):
  - Histograms and layout marks (`marks/selected-counts.ts`) keep a slot
    map of each row's item (4 bytes a row), and per item a selected count
    and a compensated weight, counted again where cancellation lost
    accuracy; an item all of whose rows are selected reads the whole's.
  - Box plots, boxen, and violins (`marks/rank-trees.ts`) keep each row's
    rank in its group's sorted order (4 bytes a row, shared by every
    membership of the summary) and per membership a bit a rank with a
    Fenwick tree over the counts of each word of 32 ranks (a quarter of a
    byte a row): quartiles and letter values are k-th selected values by
    binary lifting and a search within the word, fences' outliers counts
    below and above.
    Violins also keep each group's linearly binned weights on the whole's
    grid (at most 512 points), with a count of rows feeding each point so
    an emptied point is exactly 0, and estimate a changed group's density
    once a frame (one convolution).
  - A change of more than an eighth of the rows, a dropped or reset table,
    a new summary (as rows are appended into a box plot's groups), or histories not loaded yet count from the bytes, for less
    than a pass costs: a histogram's rows by item without a branch a row,
    rank trees' bits in rank order, a violin's weights in the same pass.
    These counts read a chunk of rows a call (`CHUNK`), since they run
    once in many frames and an engine optimizes a function called often
    sooner than a long loop called rarely. Facet panels' summaries count anew each frame, keeping
    nothing a panel. `followWork` counts rows
    moved and counts made again, for tests and benchmarks.
- Layout marks highlight through their frame (`LayoutFrame.selected`): maps
  and networks dim what is not selected; pies, funnels, trees, and Sankey
  links draw each item's selected share (`sectorShareRadius` in
  `draw/arc.ts` for slices).
- Exports read the highlight from geometry (`Drawing.opacity`,
  `Drawing.clip`), which SVG, canvas, and the PDF painter apply.

**Bindings through lineage.** A binding's store may be of a table the
marks' tables come from ([Contributors](data.md#contributors)): a bar of
`byRegion.table` bound to a store of `sales`.

- **The resolver** (`model/lineage-binding.ts`, eager) is where every
  comparison of a mark's table with a bound table goes: for each table the
  marks read it walks the contributor records' sources (at most 64 steps)
  to the bindings of the table and its ancestors, nearest first, and gives
  a `Resolution` (table to route: the binding, and for an ancestor's, the
  lineage reader's route). Gestures (`reaching`), highlighting,
  descriptions, and the refusals of brushes read it, kept per
  configuration. A route through lineage without the reader is refused,
  naming the import, and so is a binding no table reaches; the reader
  refuses a table reaching two bindings.
- **The lineage reader** (`model/lineage-kit.ts`, with the relations,
  coverage, and membership histories it loads) is the `lineage` export: the
  binding's `lineage` option holds it, and the resolver reaches it through
  that, so a chart without it loads none of it. The spec loader brings it
  (`herceg/web` imports it when a spec's binding can reach through lineage),
  so specs need no opt-in. A route holds the relation (`relationTo`) and a
  coverage per class of the fields its marks draw (their value axis's
  fields, a layout mark's `value`). Marks that draw a selection's shapes of
  their own (`summarizes`, `selectedGeometry`: their positions are bins and
  merges) draw a gather's targets (`single`, every field of class null: a
  filter's, sort's, or calculation's rows, each one row of the bound table)
  from their byte view as rows; over other tables they are refused. It
  refuses layout marks of a table whose rows share contributors
  (`ContributorRelation.partition` false), whose items' counts would count
  rows twice.
- **Drawing.** The highlighter (`model/highlight.ts`) asks the lineage
  reader how a mark of a routed table draws (`Covered`), with the mark's
  paints, frame, and its geometry of parts. Glyphs draw parts keyed `\u0001off`,
  `\u0001on`, and `\u0001partial`; bars of a count, or a sum without
  negative contributions (`Coverage.negatives`), split a partly selected
  bar at its share in data values, from its base (`y0`, a stack's), into
  `\u0001lower` (lit, unrounded) and `\u0001upper` (dimmed), with labels
  from the whole. Bars and points of another measure draw a partly
  selected target's whole dimmed (`\u0001under`) and its selected
  statistic lit (`\u0001statistic`): a point there, or a bar from the
  base to where the statistic is of the whole in the bar's own stack and
  normalization (`endOf`), 0.6 as wide about its center (`narrowed`). The
  partial look is the mark's `partial`, else its dimmed geometry with an
  edge or ring in its color, for targets with no statistic to draw. Lines
  of any measure, and areas of counts and of sums without negative
  contributions, draw each series whole
  and dimmed (`\u0001off`) and a series of its targets' selected values
  lit (`\u0001on`: statistics with NaN where none is selected; areas'
  parts from their bases), traced for picking (`tracing`); where a series
  has no such values they take a byte view per series of the targets
  with any contributor of its field selected (`Covered` returns a
  `Chosen`), as rows are drawn. Layout marks read a `RowsCoverage` through their frame
  (`LayoutFrame.covered`): each row's counts and its value's selected part
  (`holdRow`), and whether parts measure every row (`measured`).
- **Gestures** write the source's rows: a click's (and Space's) target rows
  in the frame drawn, captured at the click, through the hit series' field
  (a layout item's, its mark's `value`; a band's none, `valueFieldOf`:
  bands and error bars stand for every row behind them); brushes and lassos their rows'
  contributors per field (`brushedRows` fills `byField` with each mark's
  rows under its shown series' fields; plane lassos name none, and take
  every drawn field); items and series by the mark their keys name
  (`Reader.key`) and the field of it they name. A brush's condition is
  rewritten through each derivation's `back` when every step writes it.
  Walks hold the relation's traces until the route is released. A brush
  along an axis placed by statistics (its position, range ends, or
  errors: a measure, a field whose contributors are its finite values, or
  an aggregate's, rolling aggregate's, or calculated or binned from one,
  traced through the derivations' steps) is refused with the brushes
  summaries refuse. Several tables reaching one binding
  join their selections (the conditions' disjunction, else rows).
- **Inspection** asks the model's `coverage` hook per point of a routed
  mark: the target's `InspectedCoverage` and the text it adds ("; 2 of 3
  rows selected, revenue 30 of 60" for counts and sums, "; selected mean
  15, 2 of 3 rows" for other statistics); layout items copy their
  coverage from `RowsCoverage` (`heldCoverage`);
  `web/events.ts` copies it to payloads and Python decodes `hg.Coverage`.
- **Budgets.** A binding's routes share one budget (`lineageCost`, the
  membership counted once, `model/budgets.ts`), which nothing refuses a
  chart for: `Budget.check()` is the one place that stops them. A chart's
  configuration is checked when first used, before its routes build their
  coverage or relations' indexes (`RowSelection.highlight` for mounts and
  static exports, `RowLink`'s resolution as configurations change); the
  channel's membership, which the count includes and the store's other
  readers share, is read as it is. A stop is told once a chart and binding
  (`tellerOf`, through `onError`, or the console for a static export),
  however often the chart configures again or the binding is given again.
  Each chart finds routes of its own for the configuration it draws
  (`RowSelection.resolution`, by its model), though charts share options
  or a `RowSelection`: one chart's destroy lets go of its routes alone,
  and each chart checks and tells of its own. A stop is a flag, not the error (which keeps the
  stack it was made on).
  Summaries of the bound table never refuse it either: what
  they would keep to follow the channel (`Mark.selectionIndexes`, a
  histogram's bins as it bins them, a violin's grids as it summarizes) is
  checked by the followers before they keep anything, and again as the
  table's version or what they would keep changes (a view showing more
  rows), for the configuration drawn (`follows`), beside the routes' bytes or the
  membership and its history; past the budget they count by a pass and
  report it once (phase `"render"`, naming the mark keeping most), and
  within it again they follow. The routes are
  checked again per draw and per gesture (`RowLink.#checked`, for
  bindings that draw nothing) as tables' versions or the coverages' sums
  change; past it the routes stop, let go of what they hold, report a
  `"render"`-phase error once, and the description says so. A grid's
  route checks when made and as its bound table changes, and reports
  through `reportError`. Gestures of a stopped route hold what they walk
  only while walking.
- **Release.** Routes hold their coverages. Highlighting lets go of a
  resolution when the configuration changes and when it stops (the chart
  destroyed, the binding replaced), and a grid's route when the model is
  disposed: the relation's links and the membership's history go at once.

**Python numbering.** A widget's rows are numbered as Python numbers them:
the browser reports row-set identities with the drops and replaces Python
has seen, so Python maps them to its current positions and ignores reports
of an earlier generation. Streamlit remounts a chart when its payload
changes, so its positions are qualified by a digest of the data: a run that
only restyles keeps the clicked and lassoed rows. Conditions Python sets
must test columns the chart sends (a binding's `fields` adds others).

## Accessibility

- The chart root is a focusable `figure` named by the title and described
  by a generated summary, refreshed at most once a second, in a hidden
  element so it is read once. A range navigator adds its overview and
  range to the summary; its sliders announce through their own polite live
  region.
- Keyboard moves are announced through a polite, atomic live region: the
  cursor's series where it changes, with its place in the order Up and
  Down follow, then its point, and its series and place again where Up or
  Down goes nowhere; `i` announces every point the inspection reads. Text
  equal to the last announcement ends in a no-break space, so it is read
  again. The tooltip and drawings are hidden from assistive technology.
- Selections are announced where a gesture commits them, never where the
  chart sets one (`api`, `sync`, previews, cancels). A click and Enter
  take their target's name as they capture the target (`#called`: the
  item's own point through `keyedPoint` with `drawn`, so marks with
  `inspect: false` are named; a layout item through `inspectItem`; a
  series' label), one lookup per click and none per move. A click, Enter,
  Escape, and clear bindings decide what to say in one place, `#decide`,
  after their own work and every listener they fire (select,
  rowSelection, pin, click) have returned: from the selection before the
  gesture, what it asked for, the name, and what it wrote to bound rows
  (`ClickedRows`, whose `said()` the row link answers from the channels
  it wrote and what they hold then), against what holds now, comparing
  items and series as sets. "Brush cleared." follows one rule whichever
  way a click goes: a brush went while a bound channel still holds rows
  (`RowLink.holding()`, read without writing). What listeners' later
  writes cause (a reconcile of a store a listener wrote, a synced chart)
  is not said. Space reaches the row link through the controller's keys
  (`RowLink.key`), after the chart's bindings, so one of them takes each
  press; the row link says its own `said()`. Brush and lasso releases (the
  controller's, and maps' and networks' controls) keep their range
  wording and add `RowLink.countBrushed()` (the controller reaches the
  link through its host, the layout controls through `ChartModel.rowLink`,
  which `RowSelection.mount` sets): the count of a set of rows it wrote
  to one channel that still holds it, never a count of a condition.
- Keyboard stops are every series a panel's inspector shows
  (`keyboardStops`), so marks with `inspect: false` have none. Up and
  Down follow a run: `orderAt` orders the panel's series at the cursor's
  place by where the last frame drew them across it (line paths and area
  edges as drawn, steps and curves included; a path crossing more than
  once at the crossing nearest the cursor), else by their drawn point
  nearest the place. The controller keeps the order while Up and Down
  follow, so lines that cross neither skip nor repeat a series. The
  cursor keeps what it is on as the picker's input does (`keyedItem`: a
  row by its identity, with its order value in an ordered table; an
  aggregate or cell by its place) and finds it again as each scene is
  drawn, before the ring and tooltip are placed (`itemAt`, from the
  controller's `draw`). It follows only what direct lookups find, and no
  lookup reads every row: a row where it was in its series, by its
  identity there; else by halves its position in its table, whose rows
  ascend by identity (an ordered table's by order value, then by identity
  among rows of one value, which keep the order they arrived in), then by
  halves of the series' rows, which are in the order of the mark's view
  (`RowView.indexOf`) or its table; a layout mark's item by its key in
  what its layout drew; a heatmap's cell through the mark's index of cells
  (`AxisCells.find` along numbers, its category's band along categories,
  then `CellIndex.find`), kept only where the cell found is at its place;
  an aggregate among its series' few. A miss is a target gone: there is
  no cursor and nothing looks for it (`#gone`) until the next key hands
  it to its neighbour in screen order from where it last stood
  (`#handOff`), even where its target came back meanwhile, in a
  series alone in its panel to its point nearest there, or to a layout
  mark that took its panel, or whose item it was on; finding nothing, it
  leaves no cursor. Enter and clicks act on a row in the series the
  inspection reads where the cursor or the pick found it drawn
  (`#drawnAt`), else where `itemAt` finds it (a rug's series read leaves
  out ticks off a log axis).
  `orderAt` searches sorted paths by halves and scans unsorted ones.
  Heatmaps step through `Mark.stepCell`.
- The keyboard's tooltip stands at the cursor's own point (`keyedPoint`),
  which a ring marks, its row in bold; at the plot's middle where that
  point is out of view, as for cursors other charts share.
- Every word the chart says is written where it is said, in English, by the
  model's `say` (`model/messages.ts`), which takes the chart's own
  (`messages`) in its place. Toolbars, the legend, and the navigator read
  their names again with each frame, so an update changes them in place.
  Nothing compares what is said: a cleared row selection is `null`.
- Legend entries are buttons in a group named "Legend", named by what a
  press does and without `aria-pressed`, which VoiceOver reads as
  "selected", the chart's own word for its selection. The controller makes
  several a toolbar of one tab stop (`#rove`); until it loads each is a tab
  stop. The chart itself moves between them (`#legendKey`), before the
  controller too: an arrow held for it would leave the Enter after it to
  the entry before. Drawing the legend notes the entry that had the focus
  (`Legend.focused`), which the controller gives back or hands on where the
  focus fell to the chart or the page (`#handFocus`).
- What a press on an entry did is said after the click's listeners
  (`#sayToggled`, `#decide`), and of presses held while the controller
  loads, once for each entry. Shift+Tab from a control inside the chart to
  the chart says its name (`#sayBack`): VoiceOver says nothing of focus that
  goes to an ancestor. A press, a key, or anything else said first, or the
  focus leaving, takes its place.
- Static SVG has `role="img"`, `<title>`, and `<desc>`; PDF alternative
  text is the same summary.
- `test/browser/accessibility.test.ts` runs axe-core and reads each
  engine's accessibility tree ([Browser tests](../contributing.md#browser-tests)).

## Revisions and causes

`chart.revision` (`MountedChart.#revision`) counts changes of options,
data, and state: views, the selection, hidden keys, drill roots, cameras,
and moved nodes. Every change follows one order:

1. It applies, and the revision increments once for it: a write to a
   table once, however many of the chart's views of it show it (their own
   changes counted by `RowView.queryRevision`, a write made by a listener
   during another included), and a view's own change (a new query or
   restriction) once. Options the chart refuses count nothing.
2. Its event reports it with its `cause` (`ChangeCause`: `"pointer"`,
   `"wheel"`, `"keyboard"`, `"api"`, `"sync"`, `"data"`, `"options"`) and
   the revision it made (`StateChange`); views report as transactions
   ([Views](#views)), and cameras once per frame, each with the revision
   counted when it was set, whatever changes follow before its report (a
   camera options replace before then is reported as theirs). Controls of
   layout marks select with their gesture's cause (`ControlsHost.select`:
   a map's lasso `"pointer"`, Escape `"keyboard"`). What a listener changes in turn (drilling elsewhere
   when the data took its root away, say) is a change of its own:
   `"api"`, with its own revision.
3. The next frame draws it: the scene records the revision it was built
   at (`ChartModel.revision`, set as the scene is planned), which its
   drawn-mark records and the `render` event carry. A selection is drawn
   over the last scene without building one: once no scene and no brush
   code waits, that frame renders with the chart's latest revision,
   unless the chart's content is failing to draw (what is on screen stays
   the revision before it, until a frame draws).

So a change at revision *r* is on screen once a `render` of *r* or later
arrives; `chart.drawnRevision` reads the revision on screen (undefined
until a frame draws). The adapters tell their `render` handlers of the
first frame, drawn as the chart is created before they listen, with that
revision, and of a first frame still waiting for code when it draws.
`hover`, `click`, and `contextMenu` carry an `InputEvent`: the pointer
(its panel, whether in the plot, and its values and categories on the
panel's axes), the target picked, the inspection, the input's cause
(`"pointer"`, `"keyboard"`, `"sync"`, or `"api"` for `showCursor`), and
the revision of the frame the input acted on, which may be older than
`chart.revision` while a change waits for its frame; a hover the next frame reads again (the pointer resting while the
data changes) carries that frame's. Gestures of layout controls pass their cause: a button of a legend, a
toolbar, or breadcrumbs pressed from the keyboard clicks with no count and
is `"keyboard"`, and a hover cleared with nothing to read (Escape, the
pointer leaving) keeps the cause of what read last. A drill root the data or
options took away is `"data"` or `"options"`, counted with that change (the
frame's revision, taken before listeners run, as a camera options replaced). The `viewRevision` of views is a
count of its own; failure reports and tooltip staleness keep counting
options and data alone (`#content`). Python's widget reports state without
the cause and revision; the browser's `herceg/web` events carry both.

## The chart handle

`createChart` returns `Chart`, an interface (`dom/handle.ts`) rather than
the class behind it (`MountedChart` in `dom/chart.ts`), so what
applications call is a deliberate list. The adapters hand out the same
interface. The model, the chart's frame-loop entry, and its sync membership
are private.

- **Snapshots.** `getPanels()` gives copies of the last scene's panels, not
  the engine's scales, so scales and their tick and break machinery stay
  free to change. Pixel mapping, formatting, legend entries, and
  inspection read the last scene too and never draw, so pointer handlers
  cost no frame. The model caches its panel list per scene, so mapping
  many values allocates nothing.
- **Export** goes through one method keyed by a symbol
  (`render/export-scene.ts`), which draws what is pending and hands a scene
  of the current state to a writer: `toSVG`, `toPNG` (through
  `image/raster.ts`, loaded on first use), and `renderToPDF` in
  `herceg/pdf`. The chart carries no PDF code and the handle no PDF method.
- **Hiding series** has one path: legend buttons, `setVisibility`,
  `setHiddenKeys`, and updates removing marks all change the model's hidden
  set and report one `visibility` event. Hidden keys outlive their series
  but not what owns them.
- **Batching.** Changes of view mark the chart dirty without marking its
  panels changed, so several `setViewport` and `select` calls draw once.
  Changes that may change the panels, their scale sharing, or category
  axes (`#shapeChanged`) draw before a call naming a panel.
- **Marks are opaque.** Mark functions return `ChartMark`, whose `spec` is
  public; a type-only brand keeps charts to marks those functions made.
  What marks implement (`Mark`, `LayoutMark`, `Frame`, series, geometry) is
  internal: publishing it would commit to buffer reuse, scene counters,
  GPU decisions, and the layout of series. `custom()` is the extension API
  ([Marks](marks.md#custom-marks)); a lower-level one would follow
  demonstrated needs.

## Chart errors

What keeps a chart from drawing has one shape everywhere
(`spec/errors.ts`): `ChartErrorInfo`, JSON-safe.

| Field | Is |
| --- | --- |
| `code` | What programs react to (`invalid-option`, `unsupported`, `layout-failed`, `load-failed`, ...) |
| `phase` | `validate`, `compile`, `load`, `layout`, or `render` |
| `message` | "location: problem; correction", starting at the path |
| `path`, `mark`, `panel` | Where, when known (`marks[1].color`; the mark's `id` or index) |

- The engine throws `ChartError`, an `Error` with that info. Mark functions
  give paths within their options and the spec loader and chart place them
  (`within`). Python raises `herceg.ChartError`, a `ValueError` with the
  same fields in Python's spelling (`Chart facet: ...`, `line
  stroke_width: ...`), and checks what it can before the engine.
- A mounted chart reports through one path (`MountedChart.#fail`), once per
  change of options or data: `ready` rejects if nothing was drawn (or
  the tooltip writers it waits for did not load),
  `onError` and `"error"` listeners hear it, else the console.
- The compilers and the controller, without which a chart is blank or takes
  no input, are asked for again (`#askAgain` in `dom/chart.ts`) after a wait
  that doubles from 1 s to 30 s, or on the window's `online` event. An update
  asks at once. The parts a chart does without (brush, looks, animation, the
  GPU painter) are not.
- With `errorMode: "inline"` (default), the chart shows a box of its size
  in its place, or a banner over the last frame for a refused update
  (`dom/errors.ts`; styling in `dom/failure-style.ts`, loaded with the first
  failure). A refused update changes nothing: the model configures
  transactionally. With `"throw"`, creation and `update` throw.
- Adapters with `errorMode="throw"` throw in the framework's render, so
  error boundaries catch it. Python's HTML, widgets, Streamlit, and web
  fragments show the same box.
