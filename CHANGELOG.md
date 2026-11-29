# Changelog

All published packages share one version: `herceg`, `@herceg/react`,
`@herceg/vue`, `@herceg/svelte`, and the Python package `herceg`. Before 1.0,
a minor version may change APIs; each such change is listed here with what
to do about it.

## Unreleased

The first release.

- **`herceg`**: the engine, with tables, marks, layouts, interaction,
  chart state (state options, conditional writes, selections of items and
  series, pinned tooltips), rendering, and export; optional parts as
  subpaths (`herceg/spec`, `herceg/fields`, `herceg/pdf`, `herceg/image`,
  `herceg/fonts`, `herceg/grid`, `herceg/web`, ...). See
  [Getting started](docs/guide/getting-started.md).
- **`@herceg/react`, `@herceg/vue`, `@herceg/svelte`**: components over the
  same engine. See [React, Vue, and Svelte](docs/guide/frameworks.md).
- **`herceg` for Python**: charts from pandas, Polars, PyArrow, and NumPy,
  with notebook widgets, Streamlit, `herceg.express`, and web pages. See
  [Herceg for Python](docs/guide/python/README.md).

What each mark supports is in [the support table](docs/guide/support.md)
and the [capability matrix](docs/capabilities.md), which the package also
publishes as `herceg/capabilities.json` beside the spec's JSON Schema,
`herceg/spec.schema.json` (`hg.spec_schema()` in Python), for chart
editors; what is planned, in the [roadmap](docs/roadmap.md).

Formats write numbers (Intl options, d3-like patterns with text around
them, durations, SI and binary prefixes) and times (Intl options, strftime
patterns, fiscal years) on every option that takes one. [Field
displays](docs/guide/fields.md) name fields and write their values once,
for every surface: charts' `fields` (TypeScript, the adapters, specs, and
`hg.Chart(fields=...)`) write axes, legends, series' names, tooltips,
labels, gauges, color ramps, the text alternative, and layout marks'
names and amounts (pies, funnels, trees, Sankey diagrams, networks, maps,
radars) through them, grids take them as charts do (headers, cells,
group rows, and pivots; `model.update({ fields })` changes them), a
`compileFields(rules)` result is one compilation charts and grids share,
and `herceg/fields` reads them for application code. Grid columns take
every format form, by their field's kind. Grid cells take looks: a
column's `encode`, a grid's `encode` of whole rows, and a column's
`aggregateEncode` of group rows color backgrounds and text through the
channels marks' colors take (display colors, the grid's `scales` with
gradients and scales of categories, conditions, rank tests, and lists),
with black or white text over fills by WCAG contrast, in pivots and remote
grids too; `model.update({ scales, encode })` changes them. Grid cells draw
more than text: linked fields' cells hold their links, columns take cell
kinds (`barCell`, `chipCell`, and `symbolCell`, whose shapes `encode.symbol`
gives), `createGrid`'s `cells` takes custom renderers by column id (text,
control, or composite cells, with signals and declared fields), and columns
without fields write their `text` (literal text and fields), which a
renderer draws more for, or draw `sparklineCell`: a line or area per row
of another table's rows matching the row's key by raw value, over an x
window the column shares, at most four points a device pixel with gaps
narrower than a pixel joined, its text a summary that screen readers and
`cellAt` (`sparkline`) read, kept current through appends. React's,
Vue's, and Svelte's `<Grid>` (`@herceg/react/grid`, `@herceg/vue/grid`,
`@herceg/svelte/grid`) and `<RemoteGrid>` (`/grid/remote`) take `cells`
by column id, typed by the model's fields: React render functions
through portals, Vue render functions or `#cell-<id>` slots through
teleports, and Svelte snippets mounted with the component's contexts,
each in the component's tree, its state kept per row, in an error
boundary drawing the cell's text (React's in a Suspense boundary too),
and committed before the grid paints; `<PivotGrid>` (`/grid/pivot`)
shows pivots.
`rowTotals(view, { ops })` keeps one row of aggregates over every row a view
shows, as row groups keep theirs (appends and rolling windows' drops
followed, sums compensated), for a grid's totals row (`totals`), a KPI, or
a chart; grids show it in a sticky footer row ("Total" in the first column
without an aggregate, looks by `aggregateEncode`, the focus kept on it as
rows stream), with groups as the grand total under their subtotals;
`pivotRows`' `totals` takes `{ columns, row }` for a pivot's totals row,
folded from its own combinations; remote grids ask their source
(`GridSource.totals`, which `memorySource` and the conformance fixtures
answer). Grid columns take `heading` (a title, `{ id, title }`, or a path of
them): runs of adjacent columns under the same path share a header, in as
many header rows as the longest path, and columns' names carry their
headings. `exportGrid(model, options)` writes what a grid shows as CSV or
TSV (a UTF-8 `Blob`; local, grouped, pivot, and remote grids): text or raw
values, the rows shown, the records, or the selection, titles with their
headings as the header, the totals row, and formulas escaped for
spreadsheets unless the text is wholly a number in the grid's locale; it
writes the state the rows were in when it started, in chunks that yield
to the page, failing with a `GridExportError` where they changed, and
reads a remote grid's rows from its snapshot, which it keeps until it
ends. Ctrl+C (Cmd+C) in a grid copies the selected rows, or the focused
cell, as TSV within limits (`createGrid`'s `copy`, the components' `copy` prop),
and announces what it copied. Grids report `select` (React `onSelect`, Vue
`@select`, Svelte `onselect`) after every change of their selection
store's channel, by any writer, with its cause (`"pointer"`, `"keyboard"`,
`"api"`, `"sync"`) and the model's revision: once per command, in the
order of the changes, before a click's `rowClick`, in local, pivot, and
remote grids. Selection stores freeze what they hold in place, so a
selection reported never changes (`RowSet.freeze()`, `rows.copy()`,
`ReadonlyRowSet`); remote stores hand their listeners each change. Series marks' `label`
and axes' `title` take parts (`{ series: true }`, `{ field }`,
`{ label }`, text). Displays also color values: a number field's
`thresholds`, and colors of mappings and missing values, color bars,
lines, areas, and regions colored by the field without a scale, points and
heatmaps without a ramp of their own, series of category fields, gauges'
bands, and tooltip fields' swatches, with a key in the legend; rules and
regions stand at a field's thresholds (`{ thresholds: "p99" }`,
`hg.AtThresholds` in Python). A display's `link` (`hg.Link` in Python)
makes a link of each value from the row's values, URL-encoded: pinned
tooltips draw tooltip fields' links and grid cells their fields' (http,
https, mailto, and relative URLs only), events carry them
(`InspectedField.link`), and `displayOf` gives them to application code.

Channels in `encode` (and points' flat `color`, `size`, `fillOpacity`, and
`symbol`) also take a list of channels tried in order, each drawn item
taking the first output, and conditions without `otherwise` (no output
where they fail) or with a rank test as their condition (`{ top: n, field }`,
`{ bottom: n, field }`: the n largest or smallest values of the mark's
rows, ties in, followed as rows stream). In Python, a list of channels,
`hg.when(condition, then)`, and `hg.top(n, field)` / `hg.bottom(n, field)`.
Lists split no series; one ending in the series' colors keeps their
legend entries and toggles, and scales read in a list show their key.
Custom marks read lists through `encoded(channel, row, series)`. Heatmaps
take no `encode`.

Picking takes the nearest stroke or point within reach, measured to its
edge, down to the first fill the pointer is inside, in every chart family;
where the pointer is inside several strokes, the one whose centre line is
nearest, so a click where crossing lines overlap takes the line aimed at,
not the one drawn over it; pieces of lines and areas out of reach are not
measured, so picking among many lines takes about a third of the time it
did. A click among lines a
pixel apart takes the one under it, a line over a band is reached inside
the band, an area's outline over its own fill, a box plot's whisker as a
stroke, and draggable rules are grabbed first. A hollow candle's body is
reached at its outline; its inside picks what is under it. Selected parts
paint over the rest, a line's over every series' dimmed lines.
`chart.referenceOf("series" | "item", key)` (Python `reference_of` on
charts and widgets) reads a key from an event as a reference to a mark's
`id`, and legend entries carry
the series and items they stand for as `references` (`getLegend()`,
`legendEntry` targets, `hg.LegendEntryTarget`).

x axes take `room` as y axes do, the depth beside the plot before the
title, so plots of charts in a row and of panels end at one line: rows of
labels that do not fit are left out whole, the farthest from the plot
first, rotations deeper than the room are not tried, and wrapped labels
keep the lines that fit, the last ending with an ellipsis. The chart's `x`
and `y` take `place` (`x: { place: { side: "top" } }`) and every axis short
form takes `room`, as the axis guide they stand for, value animation
moving it too; Python's `hg.AxisOptions` takes both (`place=hg.Place(side="top")`,
`room=28` or `(least, most)`), and `herceg.express` through `x_axis` and
`y_axis`. Fixed: in subplots, a fixed y room did not line plots up, since
each panel's own labels' width was added to one shared extra; each panel
now takes exactly its room. x axes keep room for their labels' outlines
and halos, which were drawn past it, and an x axis listed in `guides` no
longer keeps the room of category labels' extra lines twice.

Listed axes' labels take `ends` (and their layers' labels): `"room"`, the
default, widens the margin for a first or last label crossing the chart's
edge; `"hide"` leaves that label out, judged as painted (turned,
outlined, haloed), and keeps the margin, so the plots of races, streams,
and zoomed dashboards keep their width. Between facets and subplots a
label crossing its plot's side counts as crossing. The label's tick mark
goes with it, so no mark stands half cut at the chart's edge; its grid
line stays, as does another layer's mark at the same place, and labels
blank for other reasons (overlap thinning, duplicates, a row a room
leaves out) keep their marks, in every output and frame. Python takes
`hg.TickLabels(ends="hide")`, and `herceg.express` through `guides`;
colorbars refuse it. The margins that x end labels widen make room for
their outlines and halos too.

Log axes tick and label as d3's log scales do: every digit of each decade
(1 to 9 × 10ⁿ) where the domain spans fewer decades than the axis' count,
else powers of ten every 1, 2, 5, ... decades, where they ticked 1, 2, and
5 and labelled every tick. Labels go on the ticks whose leading digit fits
the count, the others keep their tick marks and grid lines, and `format`
writes the labelled values only; `ticks: 10` labels as d3 does. Short log
spans gain grid lines, and default labels write each value with its own
decimals ("0.2", "1", "1,000", not "1.0" and "1,000.000"). Axes' `overlap:
"hide"` keeps every n-th label among the labelled ticks, `"wrap"` measures
room to the labels either side, past blank ticks, and the navigator's strip
ticks the labelled ones.

Points, map points, and 3D points take a CSS color in `color` as lines
do (`color="tomato"` in Python); a column name there still colors by its
values. Value animation moves every axis `guides` lists with its scale,
its layers and titles laid out between. A press that focuses a chart (a
click, a drag, a brush) draws no focus ring until a key is pressed;
keyboard focus draws one, also under a page's `:focus` reset. A clicked
tooltip pins the value its inspection read, and bar labels of several
lines align each line as `style.align` says.

Series labels at `"visible-start"` and `"visible-end"` stand at the first
and last observation in view (of the source rows, before level of
detail), through zoom, pan, and streaming, and write that observation's
fields, a series field's stack's too; a series with no observation in
view has none, and a label whose observation is outside the plot is not
drawn. Leaders take the color of what their label labels: a series', a
rule's stroke, a text mark's color, unless `leader.stroke` gives one, so
one line mark of many series draws each leader in its line's color. The
theme's `brush` role (`theme.style.brush`, a paint: `hg.Style(brush=hg.PaintStyle(...))`
in Python) paints brushes and lassos of charts, maps, and networks, and
high-contrast themes outline them. Fixed: a dodged line or area whose
category axis' positions have an `offset` drew from the second of two
rows at a category the dodge brings into the plot, leaving out the
first.

`animation.easing` takes `"cubic-out"` (the default, as before),
`"linear"`, or `"cubic-in-out"`, d3's curves of those names, for changes
of view, of values, and drills alike (`hg.Animation(easing="linear")` in
Python; specs, React, Vue, and Svelte through `animation`). An easing that
is none, given from JavaScript, moves by `"cubic-out"` and is reported
through `onError` and "error" listeners.

Custom marks move to changed values: with `animation: { values: true }`
their `draw` runs again each frame over a table of the fields they
declare (`x`, `y`, and those `encode` reads) between their two values,
matched by `itemKey` or row, its `encoded` widths, opacities, and ramp
colors between too; `draw`'s `table` is a `ReadonlyTable` with or without
animation. What moves custom marks loads only for charts that have them.

Custom marks have `redraw()` (`custom` returns a `CustomMark`), for a
`draw` that reads state of the application's own: the charts drawing the
mark draw it again on their next frame, at a new revision, and input picks
what that frame draws. A change of values playing plays on, each frame
drawn by `draw` as it is then, a mark that drew nothing among them, and
ends on what `draw` paints at its end. `<Custom>` in React, Vue, and
Svelte keeps one mark while its props other than `draw` and `pointText`
are the same (a `pointText` given where there was none, or dropped, makes
a new one), calling the latest ones, once the chart takes the update, and
drawing again when they change: an inline `draw` no longer ends a
transition or rebuilds the mark each render, and a render React discards
or props the chart refuses install nothing. In Vue and Svelte, make the
draw where it reads reactive state (a `computed`, `$derived`); `{#key}` is
no longer needed. See [Custom marks](docs/guide/frameworks.md#custom-marks).

`chart.update()` returns whether the chart took the options: options it
refuses leave it as it was, and are reported as before.

Fixed: no value transition moved a mark over a row view (bars, points,
lines, areas, error bars, candlesticks, heatmaps): the view's report of
its table's write showed every change at once. They move as marks over
tables do; a view's own query or restriction changing still shows at
once.

Transitions are judged by their own frames. A change of values or of view
still ends early when its frames take over 10 ms, or the page's frames do,
but building its destination, done once in its first frame (a value
transition's new scene and its plan, a view transition's plan of the view
asked for), no longer counts; that frame's moving and painting do. A large
chart that takes 12 ms to build its new scene and 2 ms a frame to move
plays its transition, where it ended after one frame. A page's frame after
one that left such work out counts it in full, so a page rebuilding every
frame is still judged by its builds.

The keyboard does what the pointer does. Every series shown is a stop,
whatever the inspection reads (marks with `inspect: false` have none), so
twelve lines of one table no longer need `inspection: { mode: "nearest" }`
to reach each one. Up and Down go in screen order at the cursor's place,
by where each series is drawn there (steps, curves, and folded paths as
drawn), left to right for series along y, and keep that order while they
follow, so crossing lines are each reached once; past the last series,
they go on to the next panel. The cursor reads what the pointer would at
its point, under the chart's `mode`, `snap`, and `within`. Each move
announces the cursor's series where it changes, with its place in the
order ("api, 2 of 12: 304 ms at 10:00"), and names it again where Up or
Down can go no further ("auth, 1 of 12"); `i` reads every series the
tooltip lists.
The cursor, its ring, and its tooltip follow the row, cell, or layout
item it is on where data changes move it within its series; when that
goes (dropped, filtered out, moved to another series) or the legend
hides its series or item, there is none (`hover` listeners hear that
nothing is hovered) until the next key hands it to its neighbour (in a
series alone, its nearest point; for a layout item, its panel's items).
The chart's description names `i` where it has series.
Fixed: the keyboard's tooltip stood at the plot's middle, away from the
point it read (a custom range item's among them); it stands at the
cursor's point in every family, which a ring marks, with the cursor's
series in bold, and at the middle only where that point is out of view
and for cursors other charts share.

`hover` reports every move of the pointer over the chart, margins and axes
included, once a frame with its latest place and values, and what a hover
listener changes synchronously (a table it writes, an option it sets, of
its own chart or another) is drawn in the frame of the move: each frame
reads every chart's pointer against the frame on screen first, then reports,
then draws. A pointer at rest still reports again when what it reads
changes, after the draw, and what listeners change then draws in the next
frame, so a listener that changes what it reads every time runs once a
frame. Where data changed since the frame on screen, the pointer is read
after its draw, as before. React's `onHover`, Vue's `@hover`, and Svelte's
`onhover` are the same listeners: what they change in a table or through
the chart's handle draws with the move. A chart listening to `hover` keeps
about 0.2 KB for it, not 1.1 KB: a page's charts share what picks the
pointer's target.

`anchor(chart, element, { at, side, align, offset, panel, fit })` holds
an element of the application (a button, a popover) at a place in the
chart's data: a point (values, categories, dates, `{ data, scale }`,
`{ fraction }`, `{ px }`) or an item by key or reference, at its box as
each frame draws it, cut to what is in view. It moves with every frame
the chart draws (zoom, pan, resize, streaming, value transitions) and is
hidden while its place is out of view, its item not drawn, or its panel
not drawn; its input, keys, and focus stay its own, and exports leave it
out. It stays inside the chart's box (`fit`, `"flip"` by default): on
the other side of its place where its side has no room, just inside an
item's edge where neither side has (a popover over a band as tall as the
plot), then slid along to stay inside, a place it fits on kept while it
fits; `"shift"` keeps its side and slides, `"none"` places it as told. The side used is `anchor.side` and
its wrapper's `data-side`, for CSS, and how far it slid its wrapper's
`--hg-anchor-slide-x` and `--hg-anchor-slide-y`, in pixels, so that a
popover's arrow can stay over its place; a `ResizeObserver` measures fitted
elements, so frames read no layout. An empty anchor with `fit: "none"`
is the reference for the application's own popovers. React's, Vue's, and Svelte's `<Anchor>` render their content into it
through a portal, a teleport, and the component's children. It is a
module of its own: applications that never anchor load none of it. See
[Anchors](docs/guide/interaction.md#anchors).

The pointer cursor shows where the chart's own click acts: over a tree's
node that drills and a drilled tree's middle, an item `interaction.select`
selects, an item a click pins, an item whose rows a row selection's clicks
select, and a legend entry; elsewhere the chart sets none, and a rule with
`drag` keeps its resize cursor. Such a chart reads what the pointer is on
as an inspecting chart does, so a move shows values playing at their end
and a resting pointer keeps changed values from moving.
`interaction.toolbar: false` (`hg.Chart(toolbar=False)`) leaves out the
buttons of trees, maps, networks, and 3D charts, keeping their keys and
gestures. Sunburst labels take `minAngle` (`hg.SunburstLabels(min_angle=...)`):
every sector at least that many degrees wide is named whole, fitting or
not, and no narrower one. An inspection's point of a pie slice, a funnel
stage, or a tree's node carries `names`, its raw names from the top (a
node's path below the whole tree's root), in tooltips, events,
`chart.inspect`, the adapters, and Python's events.

A mark's `tooltip.content` (`hg.Tooltip(content=...)`) writes each of its
points as one line of label parts, in place of its name and value: text,
`{ series: true }`, `{ value: true }`, `{ field }` of its row, and
`{ label }`, each with its own `style`, values and fields with a `format`
(a value's says whether it is a time).
The tooltip draws each part in its style beside the swatch, with `fields`
under it; the keyboard's announcements and `i`, SVG titles, and
inspections read it (`point.content`, each part's text and style, in
events, `chart.inspect`, the adapters, `herceg/web` pages, notebook
widgets, Streamlit, and Python's `hg.InspectedPoint.content`). What writes
`fields` and `content` loads as the first frame of a chart whose marks
have them draws, which does not wait for it; tooltips, announcements, and
`ready` do, so `chart.inspect()` after `ready` carries both, and no other
chart loads it. See [Content](docs/guide/interaction.md#content).

A tooltip's heading row, the place it reads, can change. The chart's
`tooltip: { heading: false }` (`hg.Chart(tooltip=hg.Tooltip(heading=False))`)
leaves it out of every tooltip: shared readings, items, pinned tooltips,
the keyboard's, and other panels'. A mark's `tooltip.heading` takes label
parts, as `content` does, and heads a tooltip showing one of its points
alone (inspection "nearest", an item, one series read) in place of the
place: a range item headed by its id or its ends. Tooltips of several
points keep the place; the keyboard announces the place, and a point's
heading where it reads one point alone. Other panels' tooltips
(`sync.panels.tooltip`) draw fields, styled content, and headings as the
chart's own does. Inspected
points carry the heading their mark wrote (`point.heading`) in events,
`renderTooltip`, `chart.inspect`, `herceg/web` pages, notebook widgets,
Streamlit, and Python's `hg.InspectedPoint.heading`; static SVG titles
are headed alike. Python's one-call helpers give `heading=False` to their
chart and heading parts to their mark, and `herceg.express` takes
`heading=False` as a chart option. Python sends the columns tooltip
content and headings read along with the data. See
[Headings](docs/guide/interaction.md#headings).

Selections are announced once per gesture, in the same words for the
pointer and the keyboard. A click or Enter that selects says the item as
its mark's tooltip writes it (its heading and content line, else its
series and place) or the series' name, with a count where several are
selected ("C-12 rates: 21.4 – 22.8 selected. 3 items selected.", "C-12 …
deselected. 2 items selected."), or "Selection cleared." The name is the
target's own, taken before `select` listeners run, and items of marks
with `inspect: false` are named too. Escape and clear bindings say
"Selection cleared." ("Brush cleared." where a brush went and bound rows
are still selected); brushes and lassos keep their range wording and add
the rows they wrote where those are a set of rows ("… 214 rows."); clicks
selecting bound rows say how many as Space does. What is said is decided
once the gesture and every listener it fires have returned; what
listeners' later writes cause is the application's to say. Legend entries
keep their pressed state; `chart.select`, synced charts, grids, previews,
and cancelled drags say nothing. See
[Selections](docs/guide/accessibility.md#selections).

Stacked areas take `where`. A condition on the series field alone picks
the layers, so one table can feed lines of all its series and a stack of
some (`where: col("series").isIn(...)`), stacked as a table of those
series would be. Other conditions test rows: a row left out between a
series' kept rows along x breaks the whole stack there, rows left out at
a series' ends shorten it, and a series with none kept is no layer.
Streaming stacks still restack only what appends, drops, and late rows
touch; stacks of fields offset (fill, center, wiggle) only the rows kept.
See [Areas and stacks](docs/guide/marks.md#areas-and-stacks).

Series labels take `at: "view-start"` and `"view-end"`: where each line,
as drawn (curves, steps, gaps), crosses the view's edge, so labels at a
zoomed or panned edge keep the order the lines cross in. `{ value: true }`
writes the value at the crossing and `{ field }` reads the observation
drawn nearer it. Text following a series (`from: { mark, at }`), specs,
Python's `hg.SeriesLabels(at="view-end")`, and the adapters take them.
Leaders of moved series labels are judged by where the text is painted,
not by how far its block moved: a label draws one where its painted
middle is more than 6 pixels from its point, by the font's metrics
(Helvetica's in PDF, Arial's in static SVG and with supplied fonts). Bar
value labels and lines' and areas' series labels and leaders paint above
grid lines raised over their mark (`grid: { zIndex }`), and are picked
there; text marks keep their own `zIndex`. See [Labels that follow
series](docs/guide/marks.md#labels-that-follow-series) and [Paint
order](docs/guide/styling.md#paint-order).

Fixed: pages kept the memory of every distinct string their charts
measured. Chrome's 2D context keeps what it shaped of each (1 to 1.6 KB,
about 30 MB before it levels off) for as long as it lives, and each
document's measuring canvas lived as long as the document, so a bar chart
race with counting labels of parts held 12 MB more than with a text mark,
most of it after its charts were gone. The measuring canvas is replaced
every 1,000 strings it measures; widths stay exact (they are the same on
any canvas of the page), and charts lay out frame for frame as before.

The theme's `inspectionOutline` role (`theme.style.inspectionOutline`, a
line: `hg.Style(inspection_outline=hg.StrokeStyle(...))` in Python, and
`theme=` in `herceg.express`; specs, React, Vue, and Svelte through
`theme`) styles the outline of the slice, sector, node, or stage the
pointer or the pinned tooltip is on: the text color at 2 pixels by
default, and nothing with `stroke: "none"`, a zero width, or a zero
opacity. The keyboard's cursor always draws the default outline, as its
ring on series points, whatever the role says. It marks its point or
item wherever it is: also where the inspection there reads nothing
(beyond `within`, or `snap: "previous"` before a series' first point),
and with `tooltip: false`, where it draws its outline or ring and
nothing else. See [Role
styles](docs/guide/styling.md#role-styles) and
[Keyboard](docs/guide/accessibility.md#keyboard).

- **Counting labels measure nothing new mid-transition.** Through a value
  transition, a label counting its numbers writes them exactly every
  frame, each in its format, and lays them out by their shapes (their
  digits as zeros), so a bar chart race's frames measure a few shapes
  rather than every number they write, and Chrome's text cache stays
  level. What counts:
  - bars' value labels, and their labels of parts with a `{ value: true }`
    part, styled or not;
  - a text mark's label of one number field, and each part of a number
    field in a text mark's label of parts, in its part's format;
  - labels written through the chart's field displays as well.

  Text labels of parts, and value labels written through field displays,
  showed each new value at once. Literal text, `{ label }` parts,
  categories, and a part whose value is missing at either end show the
  new scene's text at once while the label's other numbers count. A
  unit after a number, or a box behind it, can be a pixel off until the
  transition ends. See [Counting
  labels](docs/guide/interaction.md#counting-labels).
- **Labels of parts are drawn from the edge their lines align to**, at
  rest and mid-transition: a line aligned to its end from its end, a
  centered line of one part from its middle, so the part at the edge
  meets it whatever the renderer's text widths (WebKit's SVG text is about
  a pixel wider than its canvas measures), and nothing moves as a
  transition ends. Static SVG writes those parts with `text-anchor` `end`
  or `middle`. Fixed: SVG left out the spaces at the ends of a label's
  part, so a part after a space (`[{ value: true }, " kg"]`) touched the
  one before it, and a part before one drawn from its end lost its room.
  Parts are drawn without their edge spaces, which keep their room, in
  every output. See [Parts with a look of their
  own](docs/guide/marks.md#parts-with-a-look-of-their-own).
- **Text labels stay inside the chart**, as rule and region labels do: a
  label that would reach past the chart's edge goes to the other side of
  its point (an annotation's label 14 px above a marker at the plot's top
  is drawn 14 px below it), else moves in, in every output and on every
  frame of a value transition. `clip` (`"plot"`, `"chart"`, or `false`)
  draws text exactly where told, as does a label of a point outside the
  chart. See [Annotations](docs/guide/marks.md#annotations).
- **Bars' labels take `place.offset`**, the pixels between a label and the
  bar's edge it stands at (4 by default): past the end, inside at the end
  or root, and just inside where past would leave the plot. A label fits
  inside where its text and offset do, the axis keeps room past the bars'
  ends for both, and neighbors' labels keep 4 px apart. An offset on
  centered labels (stacked bars' by default) is refused, as are negative
  offsets, in TypeScript's types for an explicit `"center"`, at run time,
  in specs, and in Python (`hg.BarLabels(place=hg.LabelPlace(outside=False,
  offset=6))`; the chart's bar builder refuses an offset on a stack's
  centered default). See [Bars](docs/guide/marks.md#bars).
- **Tick labels a format writes in lines** (`format: { time: "%b
  %-d\n%Y" }`) are blocks on every axis, the short form's or listed, in
  every overlap mode and every output: rows of x labels are as deep as
  their blocks, turned labels turn as blocks, labels kept apart are kept
  apart as blocks, y labels take their widest line's width and stay
  inside the chart, and a room leaves out a row of blocks that does not
  fit. A plain axis whose labels are written in lines is laid out by the
  guide compiler, as listed axes are. Fixed: the line break was written as
  a space unless a listed axis' labels were `overlap: "show"`, against
  "`\n` breaks any label into lines". See [Titles and
  padding](docs/guide/axes-and-legends.md#titles-and-padding).
- **Automatic ticks fit their labels.** An axis' automatic ticks (no
  `ticks`, a count, or `{ count }`) take the finest interval, among their
  count and the eight whole counts below it (then half, and half again),
  at which neighbouring labels do not meet as `overlap: "hide"` judges
  them: x labels 4 px apart by their widths, each digit counted as its
  script's widest so a streamed or panned axis keeps its interval as its
  digits change; y labels by their lines. On an axis with breaks, the
  fitting count of the eight with the finest interval. A view of 1.2
  seconds 864 px wide steps every 200 ms, where its labels would run
  together every 100 ms. Chosen ticks (`every`, `values`, a function) are
  drawn as given, listed axes fit each layer's labels as it draws them,
  and `"hide"`, `"stagger"`, `"wrap"`, and rotation candidates keep the
  count's interval. Given counts are whole and at most one for every two
  pixels. No option, on any surface. Fixed: a y axis given a count of
  1e308 over a fitted domain of [1e12, 1e12 + 1] drew no ticks; a
  1.2-second window in London's repeated hour (01:30 GMT on 2026-10-25)
  drew none; and sub-day ticks, which walked every unit, stopped short of
  a long view's end (500 ms ticks over 120 seconds ended at 99.5 s). They
  step by their interval where it divides its parent unit and the time
  zone's offset holds, and walk units elsewhere. See [Automatic ticks and their
  labels](docs/guide/axes-and-legends.md#automatic-ticks-and-their-labels).
- **One tick label gap on x and y.** Tick labels outside the plot stand
  8 px from the axis line (0.65 × the font size above 12 px), and farther
  by how far outward tick marks reach past 5 px, on x and y alike, the
  font size read from each panel's tick label paint; the default y axes
  keep that room for their labels. `labels.gap` counts from the end of the
  marks on the labels' side, and ends below an axis at the line the labels
  hang from, above it at their last line's box, beside it at their near
  end ([Where text sits in its
  line](docs/guide/styling.md#where-text-sits-in-its-line)). No option, on
  any surface. Changed: y labels stood 8 px past outward tick marks (14 px
  from the line beside 6 px marks, where x labels stood 9) and stand as x
  labels do; at fonts above 12 px they stand farther out with the font
  (14 px text by 1 px, 16 px by 2, 20 px by 5), and the crosshair's y
  boxes with them. Labels inside the plot and colorbars' labels keep their
  places. See [Tick labels](docs/guide/axes-and-legends.md#tick-labels).
- **Category axes take their bands' order from `domain`**: a list of the
  categories (`x: { domain: ["North", "South", "East", "West"] }`, in
  specs, `scales`, subplots' axes, and 3D charts' axes; Python
  `hg.AxisOptions(domain=[...])`). Every listed category keeps its band
  with rows or without, so bars of row groups stay in place as a filter
  empties groups and brings them back, and categories it leaves out
  follow. Refused: a list on an axis of numbers or times, subplots
  ordering two categories both ways, and in specs and Python a category
  listed twice. Changed: two ends on an axis of categories, which were
  ignored, are refused. See
  [How bands are ordered](docs/guide/axes-and-legends.md#how-bands-are-ordered)
  and [Cross-filtering](docs/guide/data.md#cross-filtering).
- **Legends take `room`**, of the type axes' rooms have (`Room`): a fixed
  depth on their side, or `{ min, max }` bounds on what their entries
  measure, so plots line up whether a legend wraps or not; the gap and
  `place.offset` come on top. A legend deeper than its room is drawn
  whole at its side's edge, reaching toward the plots; a legend inside a
  plot refuses it. Python's rooms, of axes and legends alike, take `None`
  for an open end (`room=(40, None)`), and axes' and legends' rooms are
  refused in the same words. See
  [Legends](docs/guide/axes-and-legends.md#legends).
- **Labels outside the plot** (series labels, text following series, and
  rules' labels with `place: { outside: true }`):
  - **stand at their offset from it**: `offset` pixels, after a 6 px gap,
    past what stands beside the plot as drawn (its y labels, listed axes,
    its y title, a grid's row headers, a legend beside a subplot), in
    every panel and output; a negative offset moves them back toward it.
    An x end tick label may stand under the room the chart keeps for them:
    the margin widens only for one reaching past it, to the chart's edge
    less padding and side legends, and `labels.ends: "hide"` keeps an end
    label that fits under it. In subplots' gutters a y title stands beside
    its axis' labels, before marks' labels.
  - **take a `room`**, of the type axes' and legends' rooms have (`Room`),
    on series labels, text following series, and horizontal rules' labels:
    `place: { outside: true, offset: 8, room: 64 }` keeps 64 px for their
    width in their side's track, box padding and halo inside it and
    `offset` on top, from the first frame whatever is drawn (no data,
    every series hidden, no point in view, no label left), so a plot holds
    still as names stream in, change, or leave; `{ min, max }` bounds what
    they measure instead. The track is the most any mark on its side
    keeps. Labels wider than a fixed room or its `max` are shortened with
    an ellipsis as drawn (plain labels line by line, labels of parts from
    their end, the parts' looks kept; left out where only the ellipsis
    would remain), their leaders still at their start, and named whole in
    the legend, the tooltip, and the text alternative; `{ min }` alone
    never shortens. Refused on vertical rules' and regions' labels, with
    `reserve: false`, and inside the plot, in TypeScript's types, at run
    time, in specs, and in Python (`hg.LabelPlace(outside=True, offset=8,
    room=64)`, `room=(60, None)`). Charts whose sides hold the same rooms
    line up where their x axes' end labels stay inside them ([What lines
    up](docs/guide/layout.md#what-lines-up)).
  - Fixed: they stood `offset` past that room, which an x end tick label
    overhanging the plot pushed out (names asked to stand 28 px from their
    lines stood 69 px out in a 1.2-second view, and the plot narrowed); and
    a subplot whose own listed y axis' labels were narrower than another's
    kept the subplots' most room beside it rather than its own.
  - Changed: a horizontal rule along no length (both `span` ends at one
    place) placed its label as a vertical rule's; it is placed as a
    horizontal rule's. A label inside the plot whose line is a literal "…"
    wider than the plot is left out, as lines shortened to the ellipsis
    are.

  See [Labels that follow series](docs/guide/marks.md#labels-that-follow-series).
- **Marks' labels placed by their baseline**: `verticalAlign: "baseline"`
  (Python `vertical_align="baseline"`) on text marks', rules', regions',
  and series' labels, text following series included, puts the first
  line's alphabetic baseline at the label's point, later lines a line
  height below, drawn exactly there in SVG, on canvases, in PDF, and in
  static output; a label of parts puts its first row's there. Its box,
  halo, staying inside the chart, and leaders are its block's, the first
  line's box half a line and half the font's x-height above the baseline
  (as the page's fonts measure "x"; 0.52 em in static output without
  them), so a design's baselines are em offsets from its points, with
  nothing measured. It keeps apart from other labels as the other
  alignments do, and its chart loads the feature compiler before its
  first frame. Its type is `LabelStyle`, the style of those labels: style
  roles (`text`, `tickLabel`, ...), titles, legends, tick labels, and
  bars' labels keep `TextStyle`'s three alignments, so nothing inherits
  it, and refuse it in TypeScript's types, in specs, and in Python
  (`theme.style.text.verticalAlign: "baseline" places a mark's label by a
  point; give it in the label's style`). See [Placing text by its
  baseline](docs/guide/styling.md#placing-text-by-its-baseline).
- **The pointer names the nearest band on category axes.**
  `pointer.categories` (Python `hg.Pointer.categories`) names the first or
  last band in the room a band axis keeps beside them, and the nearer band
  between two, wherever the pointer is within the plot's span along that
  axis (in a chart of one panel, over the x axis' labels too); beyond it,
  none. `values` keeps the fractional band index. See
  [Events](docs/guide/interaction.md#events).
- **Inspection ties in proportion to the distance.** Along an axis,
  distances are compared on screen from the pointer's own pixel (a
  value's, for cursors shown or synced at one and the keyboard), two tie
  where they differ by at most a ten-thousandth of the nearer, and the
  earliest of ties is read, by the pointer, hover events,
  `chart.inspect`, cursors shown or synced at a value, the keyboard (its
  tooltip, announcements, and Up and Down), picking a line's row, and the
  Python widget and Streamlit, on every axis: `"shared"` snaps to the
  earliest value tied over every series' points, offset series by their
  offset, and `"each"` reads the first drawn row of points at one value
  on either side of it. Sorted series are searched by value and walked
  outward while points may tie, at most 1,024 drawn points each way and
  past at most 1,024 in a row not drawn. 2D `"nearest"` and picking
  points and strokes tie within a thousandth of a pixel. No option, on
  any surface. Fixed: two distances tied within a thousandth of a pixel,
  1.7 ms at a 30-minute view, so 0.48 ms past the midpoint of two
  observations 130 ms apart the earlier was read though the later is
  nearer by 0.96 ms; distances were measured from the pointer's value
  mapped back to a pixel (0.02 px off at a millisecond per 100 px); a
  pointer whose value rounded onto a point never compared the point
  before it; ties past the drawn points either side were missed;
  `"shared"` compared each series' own nearest, so a point a series
  passed over could tie with another's and be earlier; and rounding on
  screen sent exact midpoints to the later observation. See
  [Inspection](docs/guide/interaction.md#inspection).
- **Tooltips write a tree node's levels.** Treemaps' and sunbursts'
  tooltip `content` and `heading` take `{ path: true, separator? }`
  (`hg.LabelPart(path=True, separator="/")`): a node's names from the top
  of the whole tree, each as its level's field's display writes it,
  joined by the separator (" / " by default); a drilled view's middle
  writes the levels it stands for. Other marks refuse it. See [A tree
  node's levels](docs/guide/interaction.md#a-tree-nodes-levels).
- **Tooltips total a reading.** A series mark's `tooltip.total`
  (`hg.Tooltip(total=True)`, or `hg.TooltipTotal(label=..., format=...)`)
  adds a row after its points in a reading along an axis: the sum of the
  values it lists of the mark (one point too; hidden series and missing
  values left out, a normalized stack's raw values, every point under
  `snap: "each"`), written as the points' values are or in its number
  format. Lines, filled areas, bars, points, and custom marks of number
  values take it. The built-in box draws it in bold after the mark's
  points, the keyboard's `i` reads it, and inspections carry it
  (`inspection.totals`, `InspectedTotal`) in events, `chart.inspect`,
  `renderTooltip`, `herceg/web` pages, notebook widgets, Streamlit, and
  Python (`hg.Inspection.totals`, `hg.InspectedTotal`). Category, time,
  and range values are refused: by Python as the chart is built, by specs
  for a band as they are read, and otherwise on the first frame drawn with
  the tooltip code (`ready` and `chart.loading` wait for it), not as the
  mark is made. See [Tooltip
  totals](docs/guide/interaction.md#tooltip-totals).
- **Segments** (`segment`, `{ type: "segment" }`, `Chart.segment` and
  `hg.segment` in Python, `<Segment>` in React, Vue, and Svelte) draw each
  row from one place to another: `x` and `y` are each a field, the same
  at both ends, or a pair `[from, to]` of number or time fields
  (`x=("start", "end")` in Python, which names the ends `start` and
  `end`). Their `width` is pixels or a channel by row, one for the whole
  segment or `{ from, to }` tapering between the ends
  (`hg.SegmentWidth`); `caps` puts a dot or an arrowhead at either end
  (`"dot"`, `"arrow"`, or sized: `hg.Caps(start=hg.Dot(radius=3),
  end=hg.Arrow(length=10, width=8))`); `encode` takes each row's `color`
  and `opacity`. Each row is one filled outline, its dots and heads
  painting once where they overlap; a segment shorter than its arrowhead
  draws the head alone. Segments are drawn by the custom mark's core, so
  they take part as custom marks of ranges do: series and legends,
  picking by shape, tooltips writing ranges, the keyboard, selection and
  dimming (a brush selects the rows whose span between their ends meets
  it along each axis it covers), value transitions with `itemKey`, the
  text alternative ("2 segments in 2 categories"), and SVG, canvas, PNG,
  and PDF output. See [Segments](docs/guide/marks.md#segments).
- **A hover repaints only the pointer overlay.** The crosshair, the points
  read, the item outline, the keyboard's ring, the brush, and controls'
  outlines draw in the pointer overlay, an `<svg>` of its own over the
  chart's marks and axes, so a pointer move leaves the marks' SVG as it
  was painted: in Chrome, a hover over 4,000 SVG paths paints 0.08 ms a
  move, where painting the marks again took 0.3-0.4 ms. The chart makes
  the overlay, `aria-hidden` and passing the pointer through, right after
  the data's `<svg>` the first time something draws there, so a chart
  nothing draws over keeps no more nodes. See [Layers in the
  browser](docs/architecture/rendering.md#layers-in-the-browser).
- **Groups highlight their rows.** A chart of groups, totals, or a derived
  table's aggregates binds a selection store of the table they come from
  (`rowSelection({ store, channel, lineage })` with `import { lineage }
  from "herceg"`; specs, the widget, Streamlit, and `herceg/web` need no
  import; `hg.SelectionBinding(channel, data=df)` on a chart of
  `hg.derive(df)` in Python): it highlights what each group holds of the
  channel's rows, bars and areas of counts and sums from their bases,
  other statistics of one aggregate (means, medians, quartiles, extremes,
  deviations, distinct counts, first and last values) as the selected
  rows' own over the dimmed whole (a bar 0.6 as wide, a second point, a
  second line with gaps), and the rest in the marks' new `partial` look
  (`partial=` in Python), and its clicks,
  lassos, items, and brushes along its groups write the source's rows, or
  a brush's condition on the source's fields. Tooltips, the keyboard, and
  the text alternative say how many of the rows are selected ("60; 2 of 3
  rows selected, revenue 30 of 60"; "20; selected mean 15, 2 of 3 rows";
  "4 of 6 rows of sales selected."), and inspected points and layout items
  carry `coverage` (`hg.Coverage` in Python). Grids of a
  groups' table take the source's store with `lineage`, their model typed
  by it (`GridModel<S, R>`). A binding's
  `budget` caps the indexes this keeps (16 bytes a row by default); past
  it a chart is refused, or stops highlighting and says so. Marks that
  draw a selection's shapes of their own (histograms, box plots,
  candlesticks, heatmaps) highlight a filter's or sort's rows through
  lineage, and are refused a store through groups and aggregates yet. See
  [Groups highlighting their rows](docs/guide/data.md#groups-highlighting-their-rows).
- **Summaries follow a selection's changes.** Histograms, box plots,
  boxen, violins, and layout marks highlighting a store's selection move
  the rows that left and joined since their last frame instead of
  counting the selection again: bins' and items' counts and weights, rank
  trees for quartiles, whiskers, letter values, and outliers, and violins'
  weights on their grid, estimated again once a frame per changed group.
  A brush step over a million rows with a box plot following takes
  2.5 ms where it took 3.5 ms, and one row toggled 1.6 ms where it took
  4.6 ms (Node); a brush that jumps, changing more than an eighth of the
  rows, counts them anew in 2.7 ms, under the pass's 3.5. The code that follows them loads the first time a
  summary's selection changes; a mount, a static export, and server
  rendering count by a pass, which draws the same. What they keep counts
  against the binding's `budget`: past it they count the selected rows
  by a pass each change, as before, and report it once through `onError`;
  the chart is not refused. See
  [How marks highlight](docs/guide/interaction.md#how-marks-highlight).
- **Cross-filtering is declared.** Row views follow a selection store's
  channels: `rowView(sales, { selection: { store, excluding: "regions" }
  })` shows the rows every other channel holds (conditions joined, row
  sets intersected; `channels` lists them instead), filters again as they
  change, and filters only new rows as rows arrive; `view.filter` and
  `view.restricted` say what it applies. A brush along groups' axis and a
  selected bar of groups write the condition of the groups' keys on the
  source (`region == "West"`), so a dashboard's panels filter each other
  with no listeners. Specs gain `view.selection`, `groups` entries (`{
  "source", "groups": { "by", "ops", "level" } }`, entries of one grouping
  sharing it) and `totals` entries; `loadSpec` makes one store per table
  for bindings and views, takes others in `stores`, and passes bindings'
  `live`. Python gains `hg.view(..., selection=hg.Channels(excluding=...))`,
  `hg.group_rows(view, by=..., **operations)` (`hg.RowGroups`, with
  `.level(column)`), and `hg.row_totals(view, **operations)`. See
  [Cross-filtering](docs/guide/data.md#cross-filtering).
- **Groups that come back take their place.** A group a filter or a
  window empties returns where it first appeared while its key is
  remembered, rather than after the others, so bars and lines of groups
  keep their order without a `domain` or a sorted view. Changed: groups'
  tables and the bands of category axes over them, which listed returning
  groups last. See [Row groups](docs/guide/data.md#row-groups).
- **Pages load the marks they draw.** A `herceg/web` page (and Python's
  `herceg.web` fragments) loads the spec loader with the series and
  annotation marks, 181 KiB gzipped in two files where it loaded 445 KiB
  in seventeen, and imports other marks by family as a spec names them,
  each once per page: segments, distributions, matrices, layouts,
  networks, maps, and 3D, and the code of facets and subplots, navigators,
  time breaks, tables made from other tables, and row selections. A page
  of a line chart draws its first frame in 33 ms rather than 48 (Chrome, a
  local server, cold cache), a heatmap's in 34 rather than 47. A family
  that does not load fails the charts needing it with a `load-failed`
  error naming their mark, and the next chart tries again. `herceg/spec`,
  static exports, and Python's notebook and HTML output still carry every
  mark and load specs synchronously. See [Payloads and page
  fragments](docs/guide/export.md#payloads-and-page-fragments).
- **Grids show what arrives above their first row.** Scrolled to the
  first row, a grid keeps no row at its top, so sorted rows streaming in
  and groups a cleared filter brings back show there; scrolled down, it
  keeps the row at its top in place as before. A header's sort mark
  numbers its key (▲2) only while two or more keys' fields have shown
  columns, so a key on a hidden column no longer puts a lone "1" beside
  the other; `aria-sort` is unchanged. See [A
  grid](docs/guide/grids.md#a-grid).
- **Heatmaps patch what a change touched.** Appends, drops, and edits
  patch a heatmap's cells (its axes' cells, the cell index, and shared
  cells' values) from what the table's changes since the last frame add up
  to, and paint again only the pixels of the cells they touched; a window
  sliding along x moves the image and paints the columns it uncovers.
  Patched cells and images equal rebuilt ones bit for bit. On canvas, each
  image's offscreen copy is sent only the pixels that changed since it was
  last drawn, and a frame that changes none (a hover, a brush) sends none.
  One cell of a 1024² heatmap changed: 0.2 ms rather than 30 (Node); a
  512 × 256 heatmap streaming a column at 10 Hz sends 1 KB to its canvas
  per tick rather than 512 KB (Chrome). Brushing a heatmap or an
  unweighted 2D histogram counts only the rows that entered or left the
  brush. The patching loads on a heatmap's first change, in a chunk of its
  own, so charts whose data never changes and one-off static exports do
  not load it. See [Heatmap cells](docs/architecture/marks.md#heatmap-cells)
  and [Heatmap rasters](docs/architecture/rendering.md#heatmap-rasters).
- **A hydrated chart's legend answers clicks before its first frame.** An
  entry clicked while the chart waits for code its first frame needs is
  reported as a click on the entry the server drew, and a legend that
  selects selects its series, even once a listener has taken the legend
  away: snapshots carry what a click on each entry reads (its key, label,
  what it hides or selects, and its legend's panel and action). See
  [Server rendering](docs/guide/export.md#server-rendering).
- **Rugs draw their end ticks whole.** On a fitted domain, automatic
  padding leaves half a tick's width past the least and greatest values,
  as it leaves room for markers, so the clip no longer cuts half of each
  end tick away (`hx.rugplot`, and rugs over histograms). See
  [Rugs](docs/guide/statistical-charts.md#rugs).
- **A spec naming panels without panels says how to correct it**, as the
  chart does: `marks[0].panel: the chart has no panels; drop it`, and so
  for `layout`.
- **A chart's state keeps only what the chart draws.** Facets, subplots,
  and layout marks' trees, networks, and cameras that come and go
  (streaming categories, a dashboard swapping panels) no longer grow a
  long-lived chart's state: what conditional writes are checked against
  goes with its panel. A panel's state counts as changed when it
  appears after the chart's first frame, so a write on a basis from
  before a facet or subplot was added, or added back, is refused and
  reports its state as it is now (for a view, at the view revision
  reported last). A conditional write
  naming a panel that pending data or options add is checked once those
  are drawn, and a dragged rule's `itemMove` no longer counts as a
  network's move. See [Chart state](docs/guide/interaction.md#chart-state).
- **Canvas paints shapes of many rings in Chrome without stalling.**
  Chrome closes a canvas subpath in time that grows with the whole path,
  so a contour band of a noisy field (a 1000² noise field at 10 levels has
  1.6 million rings) took minutes to paint. What is only filled is now
  traced open, as fills close subpaths themselves, and a bordered shape is
  traced in closed paths of 25 rings joined into one: the same pixels in
  Chrome, Firefox, and WebKit. Those bands paint in 0.4 s in Chrome; maps'
  regions of many islands, opaque point symbols, line markers (40,000
  ringed ones in 7 ms rather than 1.6 s), rounded bars without an
  outline, and the sectors of pies and sunbursts take the same paths. See
  [Renderers](docs/architecture/rendering.md#renderers).
- **Networks pan, zoom, and lay out with less work a frame.** What a
  network draws whatever the view (its nodes and links after hidden
  groups, in parts and stacking order) is kept while only the view, a
  layout step, or a move changes, and each frame projects positions into
  it; ringed nodes set their ring's style once; a frame laying out does
  one layout slice however many scenes it draws, and sets overlapping
  nodes apart once for positions drawn again; hit grids are built in idle
  time once laid out, so the first pointer move or zoom off the nodes
  finds them. The same pixels. In Chrome at 50,000 nodes and 200,000
  links, a settled pan shows in 35 ms at p95 (58 ms before) and a zoom
  in 55 ms (154 ms); panning while 10,000 nodes lay out, in 51 ms
  (73 ms); a chart laid out keeps 36 MB rather than 54 MB with its
  grids. See [Networks](docs/architecture/marks.md#networks).
- **One name for each concept, on every surface.** The layout grid is
  `GridLayout`, apart from the data grid's `Grid`: `<GridLayout>` and
  `GridLayoutProps` in the adapters' `/layout`, `GridLayoutSettings` in
  `herceg/layout`, `hg.GridLayout` and `hg.GridLayoutCells` in Python
  (the spec's `type: "grid"`, `grid()`, and `chart.grid()` as they were).
  Hidden keys are `hidden`, with one `VisibilityState`: the `visibility`
  event's and `herceg:visibility`'s, as the spec's state and the option
  have it, and Python's `hg.VisibilityState(hidden, panels)`; the handle's
  `getHiddenKeys` and the widget's `hidden_keys` name what they return.
  Python's data builders are `hg.row_view` and `hg.RowView`,
  `hg.ordered_table` and `hg.OrderedTable`, and `hg.Derivation`, as the
  vocabulary names them. Python's option classes take their fields by
  keyword after the first ones the guides pass by position
  (`hg.Panel("trend", title=...)`, `hg.Pixels(220)`), and `input_event` is
  among `herceg.web`'s exports. The extras are `pandas`, `polars`,
  `pyarrow`, `export`, `notebook`, `streamlit`, `flask`, and `stats`; the
  contributors' tools are a dependency group, not an extra; Python 3.11 or
  newer, tested on 3.11 with NumPy 1.24 and on 3.15.
- **What the adapters share with the engine is `herceg/internal`**, outside
  the public API and tied to the exact release: `tablesOf`, `viewOf`,
  `normalizeLayout`, and `chartError` are in no public entry. Nor are
  `herceg/web`'s event serializers (`selectionPayload`,
  `selectEventPayload`, `inputEventPayload`, `inspectionPayload`,
  `viewportPayload`, `viewportEventPayload`, `edgePayload`,
  `rowSelectionPayload`), `herceg/spec`'s `visibilityState`,
  `restoreVisibility`, and `VisibilityState`, the root's `geometryBytes`,
  `eachPanel`, and `STATE_OPTIONS`, or `herceg.widget`'s re-exports of
  `hg`'s event types (it exports `ChartWidget`).
- **Hydration reports what it refuses as chart errors.** Another release's
  snapshot, or markup or fonts it does not match, is a `ChartError`
  (`load-failed`, at `initial` or `fonts`), thrown before the host
  changes. React's, Vue's, and Svelte's `<Chart initial>` report it as the
  chart's other errors and mount afresh in its place, or throw it with
  `errorMode: "throw"`. A `PivotLimitError` says where and what to do:
  `pivotRows limits.generatedColumns: the pivot generates 1,500 columns,
  past its limit of 1,024; ...`.
- **Large networks are drawn by the GPU.** A network drawing 50,000
  nodes or more on a canvas (each link counting a twentieth of a node:
  40,000 nodes with 200,000 links) has its links (widths, colors,
  opacities, arrowheads, routes, and bows) and nodes (fills, sizes, rings,
  dimming, and stacking order) drawn through the page's shared WebGL2
  context, in paint order, by a part of the WebGL painter that loads only
  for such networks; labels, focus and hover rings, and highlight overlays
  stay on the canvas. Positions are uploaded once a layout step, pan, zoom,
  or move, and released with the chart. Without WebGL2, after a lost
  context, with `renderer: "svg"`, in exports, where positions lie beyond
  float32's precision, and while two links of one stroke run along each
  other (from nodes at one place, or on one line), the Canvas path draws as
  before; smaller networks draw the same pixels as before,
  and picking, inspection, and layout are unchanged. The threshold is the
  first size at which the GPU measured as fast as Canvas or faster in every
  row of the network benchmark. In Chrome at 50,000 nodes and 200,000
  links, a settled pan's main-thread work is 10.7 ms rather than 16.6 at
  the median (11.7 rather than 20.0 at p95) on an otherwise idle machine,
  and 2 ms rather than 15 while another process keeps a core busy (a lower
  CPU clock for light frames would explain the difference; not confirmed);
  the GPU works about 17 ms a frame. The chart redraws 89 to 95 times a
  second under a flood of moves rather than 28 to 29; its heap is 34 MB
  rather than 37 once laid out, with 3.4 MB uploaded to the GPU besides the
  page's shared drawing surface (33.5 MB at a pixel ratio of 2); and a
  force layout settles about a second sooner. At the threshold, a page's
  first such chart shows its nodes within a few milliseconds of Canvas, and
  its first GPU frames while laying out take 42 to 76 ms of main-thread work
  once. See
  [GPU networks](docs/architecture/rendering.md#gpu-networks).
