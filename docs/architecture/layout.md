# Layout architecture

How a chart lays out its panels, scales, and guides, how themes and styles
resolve, and how facets, subplots, insets, time breaks, and the range
navigator fit in. For using them, see the [layout](../guide/layout.md) and
[axes](../guide/axes-and-legends.md) guides.

- [Scale instances](#scale-instances)
- [Positions and padding](#positions-and-padding)
- [Chart layout](#chart-layout)
- [Alignment groups](#alignment-groups)
- [Guides as scene items](#guides-as-scene-items)
- [The guide compiler](#the-guide-compiler)
- [Field displays](#field-displays)
- [Legends and visibility](#legends-and-visibility)
- [Panel layouts](#panel-layouts)
- [Small multiples](#small-multiples)
- [Layouts of panels](#layouts-of-panels)
- [Categories per panel](#categories-per-panel)
- [Layout marks in panels](#layout-marks-in-panels)
- [Two y axes](#two-y-axes)
- [More value axes](#more-value-axes)
- [Clipping](#clipping)
- [Text](#text)
- [Themes and styles](#themes-and-styles)
- [What every chart's bundle carries](#what-every-charts-bundle-carries)
- [Time axis breaks](#time-axis-breaks)
- [Range navigator](#range-navigator)

## Scale instances

The chart's `x`, `y`, and `yRight` are named scales with their axes. A
scale's `scope` says which panels share one **instance** of it
(`model/scales.ts`, `scopesOf`). A shared instance owns its domain,
categories, transform, and viewport; each panel owns its projection onto
its plot's pixels. Panel membership comes first, then each instance's type
(band, time, or linear) is inferred from the marks its panels draw
(`instanceType`), so one subplot can have a category axis and another a
number axis; one instance holding both is refused with the panels named
(`mixedPanels`). An instance with no marks takes band when other instances
of its scale are bands, so empty subplots draw no stray grid lines.

## Positions and padding

`Coordinate` (`spec/place.ts`) is a place along one axis: `data`, `field`,
`fraction` (0 at the left or bottom), or `px` (from the left or top), each
with a pixel `offset`, in the plot's or the chart's frame. Only `data` and
`field` count toward domains. `layout/position.ts` resolves them
(`coordinateAt`, `positionAt`) against a context the caller provides, so
the resolver knows no scale types. Categories are placed by value, never
by code.

Marks of rows take the same forms per row (`bindRows`,
`marks/row-bindings.ts`). The feature compiler draws each such mark in a
frame of its own (`boundFrame`, `marks/features/positions.ts`), running
over the plot's pixels, so tracing, culling, indexing, and inspection read
moved rows as any frame's. Directions placed off their axis count toward
no domain. Position scales of the chart's own (`guides/positions.ts`) have
a domain per instance from what marks draw on them, cached by mark, table
version, and shown series; nothing zooms them.

**Padding** is room between data and the plot's edges: `"auto"` leaves room
for what marks draw past their values (glyphs, `Mark.inset`; bar labels,
`Mark.headroom`), solved once for the plot's size (`clearDomain`,
`model/clearance.ts`); a share widens the domain in transformed space;
`{ px }` keeps pixels. What reads a drawn range back as a view (gestures,
the navigator, `edge` events) takes the padding off through
`model/view-padding.ts`. **y fits the x data window**: the rows whose x
values are in x's view or domain, before padding and offsets, so y depends
on no layout and every scene lays out once.

## Chart layout

What stands outside the plots asks for room along a side: a `TrackRequest`
(`layout/tracks.ts`) names who asks, the side, its thickness, and the gap
after it, and `stackTracks` stacks each side's requests inward from the
edge. `model.#furniture` makes the title's and legends' requests
(`Furniture`): first those above and below the plots, then, for the height
between them, those beside.

- Without `padding`, edges are the automatic spacing; with it, edges are
  that whitespace. Tick lengths and label gaps stay in both.
- A legend's place is a side (`SidePlace`) or inside a plot
  (`InsidePlace`). Legends above or below wrap in rows
  (`model/legend.ts`, `measureLegends`); inside legends take no room.
  `LegendFlow` tells a legend's parts the width rows wrap at, or for a
  column the widest an item may be (`room`): beside the plots half the
  width of the chart, or of the cell of the panel it is beside
  (`PanelPlacement.flow`). A color ramp lays out its lines by it, and lets
  the legend it is in be measured again, `shortened` a step at a time,
  where that is taller than its room (`MeasuredLegend.again`, set by
  `LegendOut.fit`; `marks/ramp-legend.ts`): than the height between the
  tracks above and below the plots, or than the plot it is inside or
  beside, once that is placed. A shortened one is at most as wide as leaves
  the plots 64 pixels (`widest`), or beside a subplot as wide as the values
  need, as its column takes room from others. Subplots' rows are at least
  as tall as the legends beside them on one line, and those above and below
  a subplot go on one where the rows have no room for more
  (`model/cells.ts`). Legends without ramps are measured once. A legend's
  `room` option is the guide compiler's: it hands the model the measured
  legend as deep as its room holds it, drawn at its side's edge of its
  track (`inRoom`), so tracks and panels' legends need no rule of their
  own.
- Panels short of room are refused, unless a legend of the whole chart has a
  ramp, which can take less (`LentRoom`, `model/panel-layout.ts`). They are
  then placed as if they had the pixels they lack, once their axes gave way,
  and the scene is laid out again with the legends beside them that much
  narrower in all, each in stack order giving what it can in a form that
  fits its height (`LegendFlow.lend`), or those above and below as short as
  they go. Where three layouts do not do, one legend that `maxShare` limits
  goes, and the rest are asked anew. The model says when any legend went
  (`omittedLegend`), in its description and reports but not in the omission
  caption, whose own room could be what the legend lacks. A chart keeps what its legends gave
  while its size and configuration stay, as it keeps margins.
- Axis room, tick planning, and widening margins for labels at the plot's
  ends are monotonic passes bounded by a quarter of the chart's width.
  Margins grow freely, so streaming data does not move the plot back and
  forth. They shrink on resizes and option changes, and for axes the guides
  list, in the cases **Kept margins** names under
  [The guide compiler](#the-guide-compiler).
- An x end label crossing the chart's edge (`model.ts`'s margin rule)
  widens its side; the guide compiler reports listed axes' end labels as
  painted (`ends`, `painted`: turned, with outline and halo). The rule's
  bound at the layout's sides is the chart's edge less padding and side
  legends (`Furniture.outerInset`): labels outside the plot may stand
  under marks' labels' tracks, as under a right y axis' labels, since
  those labels stay within the plots' height. Labels inside the plot
  (`labels.inside`) may too: marks' labels stand their offset from the
  plot, not at the track, so keeping inside labels out of the track would
  narrow the plot without keeping them apart. Layers whose labels' `ends` are
  `"hide"` report none: once the panels are placed, the compiler blanks
  their labels crossing the same bounds (`placedLayers`). Along x those
  are the margin rule's at the layout's sides (`AxesState.head`) and the
  plot's sides between facets and subplots (`edgesOf`, `cells.edge`), in
  insets the inset plot's; along y the chart's (or the inset's) box the
  labels are otherwise moved into. Blanking comes after rooms, overlap
  thinning, and priorities have placed every label, so it changes none of
  them, and rows and lanes keep the depths their labels gave them
  (`Placed.sized`). A blanked label's tick mark goes with it: `drawn`
  tells it by its label in `sized`, so labels blank for other reasons
  keep their marks, and another layer's mark at the same place stays.
  Value transitions' frames place their labels the same way.
- Marks labelling outside their plots ask for room (`Mark.room`), the
  widest per side a track of its own, innermost, and between columns room
  in the gap. Their labels stand a gap (`GAP`, 6 px) and their offset past
  what stands beside each plot as drawn (`Frame.outside`): its y labels
  and listed axes (each panel's own, `CompiledAxes.beside`), its y title
  (by the chart's edge, so after a margin widened, past the title), and
  what the layout puts there (`PanelPlacement.aside`: a grid's row
  headers, legends beside a subplot at the layout's sides). In subplots'
  gutters the order is plot, y labels, title, marks' labels, legends.
  Marks that measure as they place (`Mark.roomPlaced`) report after
  drawing; if a panel needs more than kept, the scene is laid out once
  more. A new layout (a resize, an update) starts from the rooms last
  drawn, so an update that leaves labels as they were lays out once; where
  they take other rooms, it is laid out once more from theirs.
- Text measurement is injected: the browser measures with a canvas context;
  static rendering uses built-in Helvetica metrics (0.6 em per glyph for
  monospace fonts) padded by 10%, or supplied fonts (see
  [Fonts](export.md#fonts)).

## Alignment groups

Separate charts naming one group (`align`, `alignGroup` in
`layout/align.ts`) line up their plot envelopes on the sides named. A
chart's **need** on a side is the margin its own layout takes there; the
group's **floor** is the largest need of the members naming the side, and
each member draws with the larger of the two.

- **In the model.** The chart sets `alignFloors` (left, right, top,
  bottom) before a scene; with floors, margins are whole pixels. Left and
  right floors join the margin rule as least margins (the single panel's,
  the uniform grid's, `HorizontalPlacing.floors`); end labels still
  measure against the chart's edge, so they may stand in what a floor
  adds. Under a floor, the need is the chart's own room or where its end
  labels reach at the width drawn, capped as the rule caps it; past one,
  the margin drawn. While a change of view plays, the needs are the
  margins kept, not the passing labels'. Layouts of cells take floors as
  least room outside their first and last plots (`solveAxis`'s `outer`),
  at their own coordinates; their own room is where they place their
  plots without floors, fixed tracks' room left over included, which the
  floors cannot take. Other placements take top and bottom floors by
  placing the panels again with their top moved down and their bottom up,
  a navigator's strip kept as it was. Floors leaving a plot under 10
  pixels after fitting, or which a placement cannot hold (fixed tracks,
  least sizes, insets), are refused. The model restores the chart's margins,
  the axes it omitted, the needs kept by each subplot and the widths its
  subplots' legends wrapped at before laying the scene out again without
  floors on any side. Floors that move start those legends' wrap anew, as
  they do the chart's horizontal margins. The scene records in `aligned`
  the needs, caps (needs as far as end labels could widen them, a quarter
  of the width), the margins drawn, whether the layout was laid out anew
  (a new layout key in any pass of the scene), and floors refused. Margin
  history keeps needs, never floors.
- **Value axes under floors.** The model measures the full stacks before
  deciding whether the group's margins push a plot below 10 px. If they
  do, or the panels cannot be placed across, the model checks what fits
  with the chart's own margins. If the chart alone had to give up a shared
  axis, it retries the group once with shared axes allowed to yield.
  After fitting, the model puts back any axis that costs the narrowest
  plot no width, trying y, yRight and then the declared axes in order.
  This accounts for gaps between columns as well as the two outer margins.
  When either horizontal floor changes, every trial measures horizontal
  margins anew, including the space for x end labels. This also releases
  the caption's hold on omitted axes without starting a new group epoch.
- **The coordinator** is plain data on
  `globalThis[Symbol.for("herceg.align/1")]`, groups by name, which every
  engine copy's code reads alike; the `AlignGroup` value carries the code
  (`join`, a `Membership`), so charts naming no group load none. A member
  reports after each scene. A fresh report, a join, or a leave starts an
  **epoch**: floors are taken again from current needs and may shrink.
  Otherwise a need past a floor raises it and asks the other members of
  that side to draw through their own frame loops (`invalidate`), each of
  which draws only if the floors move its plots. Asks wait for the end of
  the task, so raises in one task ask once. A raise is one pass further
  than the raise that asked its member to draw (members whose needs are
  the floors start none); past three, the sides it raises go to the
  largest of the members' caps, which ends the chain. Floors that leave a plot under 10 pixels are refused for the
  epoch and reported once (`"layout-failed"`).
- **Static exports.** `renderToPDF` lays its static options out first and
  lines up each group among them (`AlignGroup.lineUp`): every member at no
  floors, then at the floors until none rises, at most three times, then
  at the caps.

## Guides as scene items

Guides are positioned scene items (`scene/scene.ts`): `AxisGuide`,
`TitleGuide`, `HeaderGuide` (panel titles, facet headers), `LegendGuide`,
`RampGuide`, `KeyGuide`, `ColorbarGuide`, `CaptionGuide`, each with `items`
of five kinds: text, segments, shapes, rectangles, and ramps. Every
renderer draws the items as they are (`render/svg.ts` `itemsMarkup`, PDF
`paintItems`, the live SVG layer); none computes a position or placement.

- An axis guide keeps its placement (`AxisPlacement`) and ticks, and
  `axisItems` (`model/axis-guide.ts`) turns them into items, so value
  transitions can plan ticks between two scenes: a guide holds data, never
  a closure.
- Text in a box is placed by its box: the box's edge goes where the text's
  own would, and the text moves in by its padding.
- Tick labels stand the placement's `gap` from the axis line, one rule on x
  and y: `tickLabelGap` (`scene/scene.ts`, 8 px, 0.65 em above 12 px) of
  the tick label paint resolved for the panel, past outward tick marks by
  what reaches beyond `TICK` (5 px, the default x marks; a cross mark
  reaches half its length). The model's default axes and the guide
  compiler's (`firstRow` in `guides/axes.ts`) place labels and keep room
  for them by that one gap, so a y axis' room is its widest label and the
  gap. A layer's `labels.gap` counts from the end of the marks on the
  labels' side, ending at the line labels hang from below an axis, their
  last line's box above it, their near end beside it; without one, labels
  inside stand `INSIDE_GAP` (4 px) past the inward marks. Colorbars keep their own spacing (`LABEL_GAP`
  past the ticks standing).
- The HTML legend reads the legend guide's entries and draws buttons; the
  guide's items, which only static output draws, are built when first read.
- Paint order: backgrounds, grid lines, each panel's data cut to its plot,
  then data not cut and guide drawings, then axes, plot borders, and the
  chart's guides.

## The guide compiler

`scales` merges into the short forms before anything reads a
configuration. What only some charts need is the **guide compiler**
(`guides/`), which loads with them: `needsGuides` (`model/guides.ts`, in
every bundle) says whether a configuration asks for it (the options the
[axes guide lists](../guide/axes-and-legends.md#the-guide-compiler)), and
the model's `lacks` adds state only the compiler's legends read
(visibility per panel, marks hidden whole or by their rows' values).

- A live chart imports it before drawing such a configuration: the first
  frame waits, exports refuse with "await chart.loading", updates keep the
  last frame. `renderToSVG`, PDF, the spec loader, and the Python bundle
  import it statically and pass it to the model. No global registry decides
  what is loaded.
- It imports only types from the chart's modules; what it uses is handed in
  as `GUIDE_KIT`. A module imported by both would split into a chunk of its
  own, which compresses worse; `test/architecture.test.ts` enforces this.
- `compile(config)` gives the model the configuration as it reads it (a
  listed axis on its default side folded into its short form, and a short
  form's `place` or `room` made the listed axis it stands for), axis
  contexts with `plan` and `formatValue`, `axes` (room across and beside the
  plots, label ends, `fits`, each panel's axes), and `legends`.
- **Ticks** (`guides/ticks.ts`) are counts, steps (numbers from an anchor;
  calendar steps at the same places whatever the view; elapsed
  milliseconds), values, or functions. How fine automatic ticks go
  (`finest`) is checked there and carried on the axis context to the
  scales (`createScale`): `LinearScale` steps by round multiples of its
  step, `TimeScale` and `BrokenTimeScale` choose intervals on its unit's
  boundaries (`chooseInterval`), and rounded domains end on the same
  steps, so every plan, retry, and layer keeps to it. A fitted time axis
  of one instant plans its automatic ticks within that instant
  (`loneInstant`), its domain the hour either side. Steps closer than two pixels give way
  to coarser ones on the same boundaries, generated directly, so work
  follows ticks drawn. Formats are Intl options, patterns of numbers
  (a d3-format subset, `format/plain.ts`) and times (a strftime subset,
  `format/patterns.ts`), compiled once, or functions. A tick is its value, never its text (`writtenTicks` in
  `model/axis.ts`): where a format writes neighbors alike, a coarser step
  it tells apart takes their place, and a label still repeating the one
  before is left blank, its tick and grid line kept.
- **Log ticks** (`LogScale.labelledTicks` in `scale/scale.ts`) are d3's:
  every digit of each decade where the domain spans fewer decades than the
  count, else powers of ten at a round step of decades, else linear ticks;
  with them, which are labelled (leading digit at most
  max(1, 10 × count ÷ ticks)). `autoTicks` hands both to every writer, so
  default labels, Intl options, patterns, units, and functions write the
  labelled values alone and blank the rest; repeats are judged against the
  labelled tick before. Given values are all labelled.
- **Listed axes** (`guides/axes.ts`) have layers ("major" first), each with
  tick marks, labels (rows, rotation, overlap, priority, duplicates), and
  styles. Rotation tries candidates until neighbors' boxes do not overlap;
  "hide" keeps every n-th label (blank ones not counted) for the least n
  that clears. Labels may go
  inside the plot (`inside`), giving back the room outside. Axes whose tick
  labels align by style are drawn as listed axes, and so are the plain
  axes of a scale once the tick planner writes its labels in lines (a
  format's `"\n"`): the compiled axes keep a plain axis on each scale's
  default side, which takes over from the model's automatic one for the
  rest of the configuration, and the model lays that scene out again. A
  y axis' breadth takes the place of the room the model keeps for that
  scale's labels (`AxesState.rooms`) in the margins, beside each panel, and
  `between` a facet's columns, where only axes facing another panel count.
  A `room` is per panel (a panel's own, or the chart's): a y axis shortens
  labels to it; an x axis keeps rows from the plot outward while their
  depth, with the gap the axis draws, fits, tries only rotations that fit,
  and cuts wrapped lines, so the plot's edge is exact.
- **Category names along x** (`model/category-names.ts`) are flat, in lines,
  or turned: `namesFit` says whether a way fits bands of a width, from the
  widest name (measured once per band list), the names' words, and a line's
  height. A scene starts with the first way that would fit plots as wide as
  the chart could make them. Once the plots are placed with it, and before
  anything is drawn, a way that does not fit them gives way to the next, and
  the scene is laid out again; so each way is judged with its own margins,
  and the last, which leaves names out, fits any. While a layout and its
  names stay, a scene starts with the last one's way, as margins stay; after
  a resize, a way before the last one's needs a tenth more room. Names stay
  flat where they would leave the plots under 48 px of height, or panels no
  place. `planNames` writes them (`AxisPlan.angle`), for the model's own axis
  and for axes the guides list whose labels say nothing of it
  (`CompiledAxes.names`).
- **Category names along y** are written from the bands' texts, shortened
  to a share of the chart's width (`AxisPlan.most`) or to a wider room. They
  thin from the interval a line each needs (`AxisPlan.every`), one band more
  at a time, until no two neighbors' blocks meet: centered on their bands
  (`planBandAxis`), or for a listed axis, in its own font where it draws
  them. On an axis moved to the other side, in smaller print than the
  model's, the share is smaller too, so that names are no longer than the
  model would write them.
- **What gives way across.** The panels are placed with every axis and all
  the room its labels may take. Between a facet's columns, the whitespace
  labels keep off the plots beside them (`space`) goes first, where that
  leaves every plot 48 px (`uniformPlacement`). While a plot is narrower, or
  the panels have no space, `beside` has one thing more give way at a time
  (`gives`): names grown to a room's most keep to their share, or the
  room's least where that is more (`ListedAxis.crowded` 1); in subplots, and
  facets with a least room beside another panel, names are written as the
  model writes them, cut whole to their share alone (2), and the room
  between a facet's columns shrinks to what its labels need; then value
  axes. An axis writes its names alike in every panel, so the outer ones
  shorten too. Subplots then need no more than the model's own axes would.
  What the guides ask past that refuses no facets: where nothing gives way any
  more, nor a legend of the chart (`LentRoom`), `uniformPlacement` sets
  columns as close as the model's labels let them, and rows too short for
  labels of several lines are as tall as a line each needs (`linesGiving`);
  labels then reach over the panel beside.
- **Kept margins.** Margins across and column gaps only grow from scene to
  scene, so plots hold still while data streams, whatever names pass. They
  start anew, at what the scene needs, in three cases: where keeping them
  would shorten a name or drop a value axis; where names grown past their
  share are gone, and the room they took leaves a plot under 48 px; and
  where a table's rows are replaced as a whole (`Table.replacedVersion`) and
  names take less than they did, past their share, given way, or neither
  (`level`). Room that names shortened to their share leave behind is held,
  however narrow the plot. What gives way is a new chart's choice for the
  same rows. An omission caption is the exception: while it is
  drawn, the axes it says are left out stay out until the chart is laid out
  anew (at another size, or in another theme), whatever rows it is given, as
  the room its going gives back must not bring them and it back in turn.
- **Colorbars** (`guides/colorbars.ts`) draw a mark's ramp or a contour's
  bands, with ticks planned as an axis' along the bar.
- **Field displays** (`fields`, [Field displays](../guide/fields.md)) reach
  axes through the contexts it returns: `guides/fields.ts` finds the fields
  marks place on each position scale, and where their displays agree, the
  axis context takes their format below the axis' own (number axes' ticks
  and values, time axes' values), band axes write categories through their
  mappings (`CompiledGuides.categories`, which the model's band list
  reads), and axis titles of parts become text. Agreement is per scale
  name over the chart, not per panel.

## Field displays

The code that writes displays is a chunk of its own (`fields/compile.ts`,
the chart's `DisplayCode` in `model/features.ts`): `fields/` (rules,
checks, displays compiled for the chart), what axes read
(`guides/fields.ts`), series' names and value writers
(`marks/features/names.ts`), and labels' content
(`marks/features/label-displays.ts`). A configuration needs it where its
`fields` give more than labels and Intl formats, where they go with
something a compiler draws, or where a mark names series by parts; a live
chart loads it with the guide and feature compilers before its first
frame, and holds it in `LOADED` (`model/guides.ts`), which the compilers
read through their kit (`GUIDE_KIT.loaded`), so neither imports it and
charts without displays load none of it. Static output loads it with the
compilers (`render/compilers.ts`).

- **Labels, Intl formats, and number patterns** are read by the chart's first code
  (`plainFields`, `fields/plain.ts`): undefined unless it reads every
  display given and nothing drawn asks more of them. It never refuses:
  whatever it does not know (a misspelled option too, which
  `resolvedOptions` does not give back) loads the display code, whose
  checks name it. What both write is written once, in the core, and handed
  to the display code in the kit: values' writers (`fieldWriters`), the
  format fields on an axis agree on (`fieldAxes`, `fields/axes.ts`), and
  series' names (`seriesNames`, `marks/series-names.ts`).
  `test/fields/plain.test.ts` holds the two paths to the same scene.
- **Compiled once** per displays object, locale, and zone
  (`chartFieldsOf`): both compilers and charts sharing displays read one
  `ChartFields`, whose `of(table, field)` caches each field's display.
- **Names** are set where the feature compiler, or `plainFeatures` in its
  place, attaches each series' features: a series is named by its mark's `label` parts, else its value
  field's label or its series value's text, and given its value writer
  (`Series.write`), which inspection, the text alternative, and point
  labels read. Legend entries several series share through a color field
  are named by the color value's text. Identities and keys stay raw, and
  parts join identities by their raw form.
- **Eager readers** take what the compilers handed them: inspection and
  the text alternative a series' writer, tooltip fields the compiled
  displays (`CompiledFeatures.fields`), gauges, heatmaps, and points their
  fields' displays through `useFormats`, and band axes the categories'
  text.
- **Layout marks** ask the compiled displays for their items' text
  (`ChartFields.items(table)`, an `ItemText`: values, amounts, fields'
  labels, and a tree's names per level) only where the chart has
  displays, and write as they do without them otherwise, so the code
  that writes through displays stays in the chunk. Keys, hiding, drills,
  and selections read the raw values. Their legends are named by the
  display code (`itemLegends`, `marks/features/item-legends.ts`), which
  the feature compiler calls each scene (`listDomains`) and which writes
  the entries and parts the model keeps, legend shown or not: an entry layout items stand for takes its value's text where every
  mark sharing it writes it alike (`ChartFields.entry`; entries a series'
  own label parts name keep their names), and ramps and size keys are
  written through the marks' `legends(..., fields)`, keeping their keys,
  by which subplots' legends own them; a part several marks share is
  written only where they all write it alike.

## Legends and visibility

**Legends** (`guides/legends.ts`) show what their `include` names, less
what their `exclude` names: a scale of categories, a mark's scale (`{ mark,
channel }`), or a mark whole. Every entry and key part has owners, each a
mark's share of it with the channel it comes through (series and layout
items by the marks drawing them, a map's by its layers; parts by
`partOwners`). A legend's exclusions remove shares, not keys, so a key
another mark draws stays; then it lists what its includes name of the
shares left, and deduplicates by key. Listed legends claim what they show
after exclusions, colorbars their ramps, and the automatic legend shows the
rest; a panel's legend judges shares of the marks drawn in its panel. What
a mark owns comes of its options, not its rows (`Mark.legendScales`), so a
reference to a scale a mark does not declare is an error naming those it
has. The legends the guide compiler plans describe the parts they show,
each once; without it the model describes every part. A scale of categories with a
declared `domain` lists it whole and in order, whatever the marks draw now
(`CompiledFeatures.listDomains`), so filtering rows keeps the key; its
entries own the domain's values' identity keys (`domainKeys`), so an entry
of a value nothing draws yet hides its rows once they come. Entries are identities: the series
of every mark and panel standing for one value are one entry; labels alone
never merge entries. `swatches: "mark"` draws each entry from its marks'
settings (`SeriesFeatures.swatch`, else `sampleOf`). Custom entries target
marks, field values, or scale values (`LegendTarget`); entries that target
nothing are captions.

**Hidden keys overlap**: a series is hidden where any key naming it is (its
own, its identity's, its mark's whole key, a predicate over its rows).
Within a panel, its legend's settings win by how much a key names, then
the chart's (`HiddenKeys.hiddenIn`). Entries report what they name as
drawn (`guides/visibility.ts`): hidden, mixed, or
shown, and showing an entry lets go of everything still hiding any of it
(`LegendItem.shows`). Rows hidden by value are counted in one pass per
field for every value a legend names. A layout mark hidden whole keeps its
view and state and draws nothing (`hiddenWhole`).

## Panel layouts

A `PanelLayout` (`model/panel-layout.ts`) is what the model reads: a facet
or a `Panels`, each loaded only with charts that use it. Where panels go is
its `placement`: a facet's uniform grid (`model/uniform-grid.ts`) or
subplots' cells (`model/cells.ts`); a chart of one panel places itself.

- Each panel gets a frame whose scales are the shared plans moved to its
  row and column, with buffer pools of its own, so geometry code is the
  same as for one panel; each has its own inspector, and the chart routes
  the pointer to the panel under it.
- **Scale groups.** `PanelLayout.groups` groups panels per scale by scope;
  each group is planned as the single shared scale is (extent, view, nice,
  headroom, ticks, formatter), over the common plot width. A y extent reads
  each panel's series within that panel's x domain (`PanelLayout.across`),
  so a shared y follows every panel's own x view.
- **Views per instance.** An instance whose panels change (a new facet value
  wraps the panels anew) is a new one and fits its data; gestures act on
  the instances of the panel they start in. A chart keeps one selection,
  owned by the instances its brush ran along, cleared once they are not
  drawn.
- **Keyboard.** Left and Right step through a stop's points along its axis
  (`stepPoint`, `model/keyboard.ts`); Up and Down go through a panel's
  series in screen order at the cursor's place (`orderAt`), then on into
  the next panel at the cursor's value where the panels share the scale,
  or at its place across the plot.
- **Python** live widgets take the same view changes
  (`viewportEventPayload`) and restore them per panel
  (`restoreViewportState`).

## Small multiples

A facet draws a panel per value (or pair of values) in order of first
appearance; headers are scene text (`Scene.headers`), so every renderer
draws them.

- **Row-aligned marks** (lines, points, bands, unstacked bars, error bars,
  candlesticks) split after series resolve: the same columns read through a
  list of each panel's rows (4 bytes per row, computed in two passes, kept
  until the table changes). Series keep their keys, so colors, legend
  entries, and hidden state are shared.
- **Stacked bars and areas** resolve unstacked, then stack per panel
  (`stackPanels`) into shared table-sized arrays the panels' disjoint rows
  fill. Waterfalls carry their running total per panel the same way, each
  panel a waterfall of its own.
- **Summaries** (histograms, box plots, boxen, violins, contours) split
  before they combine: the splitter hands each panel its rows
  (`Mark.summarizePanels`, one partition per table version) with the x
  group of each panel, so a histogram bins per x group and counts each
  panel in one pass. Every panel lists every series, absent ones empty, so
  slots and keyboard stops agree.
- **Annotations over a table** get each panel's rows from the same
  partition (`RowParts`), and groups sharing a scale read their panels'
  parts without copying.
- **Subplots** take the same path, routing whole marks: every panel's list
  holds every mark in chart order, with series only where the mark's
  `panel` names it, so identities stay the chart's.

Fifty panels of two lines over 100,000 rows take about 1.6 ms a scene;
a rule, region, and label per row of 100,000 rows in 50 panels about 55 ms,
as one panel of the same rows does (Node).

## Layouts of panels

A chart's `layout` is a tree of grids of row and column tracks whose cells
hold panels or grids, and panels holding insets.

- `layout/compile.ts` checks it (overlapping cells, panels placed twice or
  nowhere, indexes past the tracks, each a `ChartError` at its path) and
  flattens it into reading and drawing order, each panel with its chain of
  footprints. Scopes are groups over that order (`scopeGroups`).
- `layout/grid.ts` sizes one axis at a time: tracks size **plots**, so each
  track's room before and after its plots is the most any cell on it needs;
  spanning cells span gaps; fixed tracks keep pixels; flexible ones share
  the rest by weight, none under its least size. A layout that does not fit
  returns the length it needs, reported as a `layout` error.
- `model/cells.ts` asks the model's measured needs per panel, places the
  plots, and places insets in their parents' plots (`layout/insets.ts`).
- **Insets** are panels with a `cover` that must stay inside the parent's
  plot. A parent with insets has `visible` rectangles and grid spans that
  keep clear of the boxes. Renderers draw the scene's `layers`: cells, then
  each inset over the chart's background. A parent's data, brushes, and
  hover marks are clipped to its visible rectangles; what it draws beyond
  them to the chart less the boxes (`keepPath`, even-odd). The pointer finds
  the topmost panel (`ChartModel.coveredAt`).
- **Panels' legends** list what their panel draws (`PanelLegends`,
  `model/panel-legends.ts`); a legend above a panel wraps at the width the
  last scene of the same layout used, and the scene is laid out again (at
  most twice) when it is wider than its plot.

All of this loads with `panels`; a chart without subplots carries hooks
only.

## Categories per panel

With a `scope` other than `"chart"` on a category axis, each group of
panels holds only the chart's bands that its rows hold, in the chart's
order. Series keep chart band indices; `PanelBands` finds each panel's
bands (a pass per row list, cached), unions them per group, and gives each
group **places**: where each chart band is among the group's. A group
holding the chart's first bands needs none; one spanning at most 4,096
chart bands (or eight times its own) uses an `Int32Array`; others search
their sorted bands, so places take at most 16 KiB or 32 bytes per band
held, never a table-sized array per panel. Panels' series are shallow
copies carrying places (`Series.places`); readers go through `placeAt` and
`valueAt`. A group's key changes with its bands, so selections on it clear
when they change. Synced charts and brushes along y of such categories are
refused.

## Layout marks in panels

`checkLayouts` owns the rules: with a facet, a layout mark is the chart's
only mark besides its decorations and splits its rows (a map's layers each
split or repeat); with subplots, it names one panel, which takes no axis
settings and no other marks but its decorations
([Items as drawn, and decorations](marks.md#items-as-drawn-and-decorations)).
Decorations in facet panels split their rows by facet as other marks do,
and draw within the panel and half the gap beside it. 3D marks refuse facets. `ItemViews.interactions` checks
`interaction` against what the layout marks take.

- The splitter marks such panels (`PanelSplit.items`); they get no axes,
  grid, or inspector, nor any part in scales. `model.allPanels()` lists
  every panel for `getPanels`, the keyboard, and the pointer.
- Each layout mark caches its work per table version and row list
  (`RowsCache`), so 50 panels keep 50 sets of sums. Trees keep each panel's
  part as a tree of its own (`pruneHierarchy`). Items keep their keys in
  every panel, so palettes and hidden keys apply everywhere.
- **Drilling** draws the subtree as a tree of its own (`subtreeOf`) whose
  nodes keep their whole-tree keys (`TreeView.prefix`) and colors. The path
  is two text geometries; the controls lay native buttons over each step's
  box. A treemap of 10,000 leaves drills in about 1.5 ms a frame.
- **Maps in panels** project at a scale level even when fitted, so panels of
  one size share one cached projection. **Networks** in facet panels share
  one layout, placed once per room size and moved to each room.
- **State** (`ItemViews`): a tree's drill root, a plane's view, and moved
  nodes, keyed `""` for facets or a chart of one layout mark, and by id for
  subplots. Methods resolve `{ panel }` to a state; without one, the chart's
  one state, or an error naming the panels. `ItemViews` loads only through
  layout marks.
- Fifty pies over 100,000 rows take about 1.4 ms for the first scene and
  0.2 ms to redraw; 50 treemaps of 2,000 leaves each keep about 11 MB of
  typed arrays, each panel's part rather than the whole tree 50 times.

## Two y axes

A mark's spec names its y axis (`axis: "right"`). The model computes each
side's domain from its own marks, plans ticks and margins per side, and
gives every mark a frame whose `y` is its side's scale, so geometry,
picking, and custom marks do not know their side. Tooltips format values
with each mark's axis; `"nearest-y"` compares values within one axis.
Marks inspected along y stay on the left; the model refuses them on the
right. An axis is shown when one of its marks places values along y,
whatever the data or hidden series, so the layout stays put. In panels,
the right side is planned by the same planner (`PanelLayout.groups`
filters by side); a y zoom moves both axes of the panel through the same
pixels.

## More value axes

A chart's `yAxes` declares further y scales by name; a mark's `axis`
names one, and the model partitions marks by scale name
(`scaleOfAxis`) rather than by side, so the left and right axes are the
scales `y` and `yRight` and each declared axis is the scale of its name.
Each panel keeps the axes it draws along by their scale's name
(`DrawnAxes`), declared ones after x, y, and yRight, and marks get frames
whose `y` is their scale.

- **Loading.** Declared axes are the guide compiler's
  (`guides/compile.ts`, `guides/axes.ts`), which loads only for charts
  with `yAxes`; a chart without them does no added work.
- **Stacking.** The compiler stacks each side's axes outward in the order
  y, yRight, then `yAxes` as declared, 6 px apart, and gives the model the
  room beyond what it counts for y and yRight, per panel (`beside`).
  The panels are placed with every axis, then declared axes give way one
  at a time from the last declared while that placement, x's end labels
  kept, leaves a plot narrower than 48 px or the panels' cells cannot hold
  them (`beside(state)`). Placing again in one scene starts from what
  earlier scenes kept, and a change of view playing keeps the axes it
  started with. The model reports them (`omittedForRoom()`) in its
  description, caption, and exports' reports.
- **Identity.** In a chart with `yAxes`, the compiler finds the series
  each value scale draws (`identify`): an axis of one series takes its
  name as the default title and its color as the lowest-precedence ink of
  its labels and title (`styles.ink`).
- **Grid lines.** One value axis of a panel draws grid lines: y's, unless
  a declared axis asks for them. With `yAxes`, two value axes of a panel
  asking for them are refused with the configuration (`checkGrids`).
- **Validation.** `guides/named-axes.ts` holds the naming rules the
  compiler and the spec's validator share.
- **Interaction.** A drawn panel holds its axes by name, each with its
  plan, the instance of its scale, and how tooltips write its values
  (`DrawnPanel.axes`), and beside them the scale of its first value axis
  (y's, else yRight's, else the first declared it draws; `primary`) as `y`.
  Inspection reads each series in its mark's frame; a y gesture inverts
  one pair of plot pixels through every continuous value scale of the
  panel and commits them as one view change. Views, limits, and state
  keep declared axes by name in a nested `yAxes` map, apart from the
  built-in keys; their view scopes are `JSON.stringify([name, instance])`
  (`viewKey`). A brush's y is in its first value axis' units, naming it
  in `yScale` where that is declared; selected rows map it through pixels
  into each mark's frame. Sync carries that axis' name in y messages, and
  a receiver whose first value axis differs drops them. Value transitions
  key motions by scale name (`Motions`).

## Clipping

A mark's `clip` (`"plot"`, `"chart"`, `false`) is copied onto each of its
geometries (`Geometry.clip`, read through `clipOf`). Every renderer draws
data cut to the plot first, then the rest above it: SVG with clip paths
(the chart's made only when used), canvas outside its plot clip, PDF per
box. Turning the clip off does not grow the chart.

## Text

`layout/text.ts` measures and lays out guide text. Measurers
(`MeasureText`: the canvas's, Helvetica estimates, the PDF standard fonts',
or [supplied fonts'](export.md#fonts)) measure multi-line text by its
widest line.

- **The page's canvas.** Charts without supplied fonts measure on a
  canvas of their document (`dom/measurers.ts`), one measurer per
  document (an iframe has its own), its widths cached by font and
  string. It keeps two generations of up to 25,000: those used since the
  last filled, and that one, whose widths move up as they are used and
  otherwise go when the next fills. So a frame of up to 25,000 labels
  finds the last one's, and a page that measured a million strings holds
  50,000. Where a generation fills again within a second, as in frames of
  more labels, it grows to hold up to 200,000 (two such take 12 MB, or 21
  MB with strings nothing else holds). While they are grown, widths a frame
  no longer measures go after 10 to 20 seconds. Chrome's 2D context keeps what it shaped of every distinct
  string it measures for as long as it lives (1 to 1.6 KB each, near 30
  MB before it levels off). Counting labels, streaming values, and
  moving axes write new strings every frame, so the measurer measures on
  a new canvas every 1,000 strings it measures (`canvasMeasurer`'s
  `renew`) and the old one goes, with what Chrome kept of it. Text a
  canvas draws is kept only for its largest frames, so a chart's own
  canvas is not replaced (see [Layers in the
  browser](rendering.md#layers-in-the-browser)). Widths are the same on
  any canvas of a document, so the cache keeps them across a
  replacement. Firefox keeps its shaping per font, bounded and aged out,
  and WebKit keeps none that grows; replacing costs a canvas (5 to 50
  µs) per 1,000 strings there. Faces loading in the document
  (`facesLoaded`) drop the whole measurer, and its charts lay out again:
  supplied fonts' as each has loaded, the page's own a batch at a time.
  Each measurer waits for the batch loading as it is made, or for the
  next (`document.fonts`), so a page whose charts are gone watches for
  one more at most.

- **Lines.** `"\n"` breaks a label into lines, kept whole until drawn: SVG
  writes `tspan`s at absolute positions and PDF a run per line, so a line
  break never reaches a font's shaper. `textLines`, `textBox`, and
  `textItem` measure lines and make a guide's text item with its halo and
  box.
- **When.** Text is measured only for a box or a break, never on pointer
  movement. Titles, legends, headers, axis titles, and category labels
  reserve room for their lines; automatic number and time labels are one
  line; layout marks shorten names to one line (`oneLineText`).
- **Wrapping.** `wrapText` breaks text at its `"\n"` and at spaces into
  lines of a width, shortening a word wider than a line and the last line
  past a count with an ellipsis (`fitText`, between code points; "..."
  where supplied fonts have no "…": measurers that measure what the fonts
  refuse in other faces, a live chart's and a snapshot's, are noted with
  the fonts' own by `fallingBack`, so exports take what they laid out). The
  chart's title wraps to the chart's width inside its edges and its box,
  in at most `maxLines` lines, before the tracks are stacked, so its room
  is its lines': a title that fits is measured once a scene, a wrapped one
  once a word (the page's measurer keeps their widths). `TitleGuide.text`,
  the accessible name,
  and PDF metadata keep the whole title. The omission caption wraps the
  same way. Panel titles and facet headers are shortened a line at a time
  to their plots instead: their row is sized before the plots are.
- **Direction.** SVG layers, static SVG, snapshots, the canvas, and the
  legend are `direction: ltr`, since an SVG or canvas otherwise takes the
  page's direction and swaps `text-anchor` start and end. A line whose
  first letter is of a right-to-left script (`directionOf`) reads from
  the right within its place: `unicode-bidi: plaintext` in SVG and HTML,
  which leaves anchors be, the canvas' `direction` with its text aligned
  left or right, and isolating characters for resvg, which knows no other
  way.
- **Blocks.** Text placed at a point is a block (`anchorBlock` in
  `layout/block.ts`): aligned by `align` along its lines and
  `verticalAlign` across them, then turned about the point. Text marks,
  rule and region labels with `verticalAlign`, aligned tick labels, and
  series labels are placed so. A mark's label with `"baseline"` is drawn
  as alphabetic text at its point, its block's top half a line and half
  the x-height above it, by `layout/baseline.ts`: the feature compiler
  hands it to text marks, rules, and regions whose label asks for it
  (`MarkFeatures.baseline`; such a mark is `featured`, so its chart loads
  the compiler before drawing) and places series labels with it. It
  reads the x-height from the measuring context's "x" once for each
  label's paint, 0.52 em without one, and places blocks as `anchorBlock`
  places them by their tops; labels of parts give their first row's
  baseline (`PartText.baseline`). Text marks place such labels by their
  middles, as their other labels, and draw them from their baselines.
  Text items placed so carry how far their first line's box reaches above
  them (`TextItem.above`), which picking and anchors read.

**Labels following series.** Lines' and areas' `labels`, and text marks
with `from: { mark, at, edge }`, put a label per drawn series at an
observation (`marks/features/attach.ts`): its first or last drawn, or with
`visible-start` and `visible-end`, its first or last drawn whose position
is in the view along the series' axis, of the source rows before level of
detail. A label whose observation is outside the plot (its value past the
view across the series' axis) is not drawn, and a series with no
observation in view has none, even where its line crosses the view. The
search is the trace's (`TracedEdge`: the series and frame as traced, so
`where`, `continuity`, breaks, and a dodged series' shift count as they
draw, and the rows it traced: those in the view and the next past each
end); layers drawn through a stack's shared edges are read as the stack
draws them, at the positions its trace runs through, found by binary
search (a layer's n-th row at a position is the stack's n-th entry there,
past breaks continuity writes between entries). In view, the walk starts
at the end of those rows and goes a run of those `where` and `continuity`
keep at a time (the runs continuity finds once per data version), jumping
a break, or rows at one position outside the plot, at once, so it costs
the rows kept but not placed between (and O(log n) for layers), each
frame; `first` and `last` of a series with `continuity` start from its
drawn rows, found once per data version. Labels move to another observation as one enters
or leaves the view, and with their observation's point in between.
With `view-start` and `view-end`, the label stands where the path the
frame drew (its `Polyline`, a band's edge the label follows) crosses the
view's edge along the series' axis, in pixels: runs are walked from the
path's end (its start, for `view-start`), so a path not in x order is
labelled at the crossing nearest that end, a gap at the edge at the last
drawn point before it, and a path ending in view at its end; a crossing
between two points is solved on the cubic a curve draws there or on the
segment, a step's vertical segment on the edge giving the point after it.
The label's observation is the one at the nearer of the two points (a
step's corner stands for the observation whose level it carries): of an
edge that drew one point for each position it traced (with steps, a step's
points), in one run, with no `where` or `continuity`, the point's own by its
index, so a path back at a point it passed reads the visit it crosses
beside; else the one the same walk finds drawn at that point's pixels, then
at its position, comparing 32-bit pixels within their rounding. Failing
that, the farther point's, then the one beside them inside their run (where
`where` cuts the line, neither is one: before a cut ending the run, after
one starting it), else the last drawn in view.
Traces are not recorded point by point for this: writing positions through
the reducers' sinks slowed every line drawn after a labelled one. Its value
is the crossing's pixel read back through the value scale. A run only on
the view's start edge (a point, a vertical line) is labelled there. Each
frame this costs the points walked from the path's end to the crossing, a
bounded walk for the observation, and a `measureText("x")` per moved
label.
Content is a list of parts (`writeContent`, `marks/features/content.ts`):
text, `{ field }` (the observation's), `{ series: true }`, `{ value: true }`
(the value drawn there), each with a format; bar value labels and
annotation labels take the same parts.

**Placement** (`placeAttached` in `layout/attached.ts`). Inside the plot,
labels sit beside their point and slide along their row to stay within
the plot, shortened with an ellipsis (`fitText`) when wider than it, or
left out when only the ellipsis fits. Outside, they go in side tracks
(`Frame.outside`), reserving room unless `reserve` is false: what they
measure, or held within their `place.room`'s bounds, those wider than its
most shortened as inside labels are (`fitLabel`, which rules' labels
outside the plot share). Each chart keeps its plain labels as fitted, by
text, font, and width (`FittedLabels`, held by its compiled features), so
that a label shortened to its room is fitted once rather than every
frame. They are forgotten when the chart measures with another measurer
(faces loaded, or the chart's fonts changed) or on another canvas (the
document's measurer takes a new one every 1,000 strings), when its theme
changes, and after 512. Labels of parts are fitted each time, as their
parts fit by their own looks. A mark whose labels have a fixed room is not
placed as drawn (`Mark.roomPlaced`): its compiled features keep the room
from its options, so the chart reads it before anything is drawn. Extents
include halos and box outlines. Every series label of a panel (all its
marks', and text following series) is placed in one call, by its
`overlap`:

- "show" keeps each label at its point.
- "move" keeps labels whose x extents meet apart along y, and off the
  labels kept where they are that they meet, with least total squared
  displacement, in the order of their points (series order for ties),
  inside the plot. Labels kept where they are (walls) are those that
  "show", and those that "hide" whose priority is above every moving
  label's. Movers are grouped by meeting extents, and each goes between
  the walls it meets as their points are: below those whose points are
  before its own, above the others. A group that is a column (every
  label meets every other and every wall the group meets, as outside
  labels and labels at one point do) is solved exactly by
  pool-adjacent-violators after sorting, O(n log n): each label between
  the walls its point is between; where a stretch is too short, the
  weakest (lowest `priority`, then last in series order) are left out at
  once until the rest fit. Other groups of up to 48 labels are solved
  exactly by `layout/separate.ts`, an active-set method after Dwyer,
  Marriott, and Stuckey's VPSC, the walls each label meets bounding it:
  labels held by binding constraints move as blocks, blocks merge where
  a constraint is broken and split where a binding constraint's
  multiplier is negative, and it stops where the Karush–Kuhn–Tucker
  conditions hold. Each step is O(n + m) for m meeting pairs; about 2n
  steps settle it in tests, and a cap of n² steps (O(n²(n + m)), never
  reached in tests) falls back to a feasible placement. Labels with no
  room between their walls are left out first; where the rest cannot
  all fit, the weakest of those that cannot is left out and the rest
  looked at again, O(n·(w + m)) each for w walls. Larger groups that are
  not columns are kept apart as one, every label below the earlier ones
  and every wall met: apart, but moved further than they need. Finding
  each group's walls is one sweep along x after sorting the W walls,
  O(W log W), and each group sorts the w walls it meets, O(w log w):
  O(G·W log W) at worst, for G groups every wall meets.
  Labels move only as far as neighbours force them, so they follow their
  points continuously as data streams.
- "hide" keeps labels in priority order, then series order, leaving out
  those covering one kept: those outranking every moving label before
  the movers are placed, the others after.

Labels whose text, as painted, is more than `LEADER_MOVE` (6) pixels along
y from where it would be painted at their point draw a leader from it when
asked (`LabelOwner.leader`). Painters draw a middle-aligned line with its
baseline half an x-height below its middle; `paintedMiddle` takes the same
font metrics from the measurer's `context` (the canvas' 2D context, or
PDF's description of Helvetica; Arial's without one) to find the middle of
the font's box, so the rule and the painter agree. Boxes, labels of parts,
and labels placed by their baseline (whose lines' x-heights are centered on
their lines) are judged by their blocks. Leaders are segments geometries under the
owner's labels: one per color, each leader in its series' color unless
the leader's look gives a stroke. Annotation leaders (`leadersGeometry`,
`marks/annotation.ts`) take their rule's stroke or their text's color the
same way.

**The panel placer** (`layout/placer.ts`). After a panel's marks draw,
`placePanel` places their labels together, once per panel: series labels
first (`CompiledFeatures.labels`, the feature compiler's), then every
text, rule, and region label (`LabelledMark.labelRequests`) and bar value
label (recorded as drawn, below), which keep off them as fixed boxes. The model calls it with a mark's
placer when any mark of the panel brings one (`Mark.placer`: rules,
regions, and text), else with the feature compiler's (`CompiledFeatures.placer`)
where a group of the panel is placed (bars' labels that hide, which
load the compiler), else series labels alone; charts with none of these
never load it. A text, rule, or region mark gives a
`LabelRequest` per label (its block at its first place, the places its
kind holds, how it moves, the box it stays inside, its `overlap`,
`overlapGroup`, and `priority`) and draws its labels back at the
placements it is handed, `null` leaving one out. Requests are grouped by
`overlapGroup`, and those naming none as the panel's group. Before the
panel draws, the model reads each mark's `labelLayout` (its group,
`overlap`, and priority) for `Frame.placedGroups`, the groups where some
label hides or moves: only their labels are asked for. A chart where no
label gives way looks for none, and in a panel where every label shows
nothing is made: labels draw as their marks draw them. A
placed group's plain rule labels stay on their rules and plain text
labels join the requests, both pinned ("show"). Bars draw their value
labels as ever (fitted at their bars, crowded columns left out) and, in
a placed group, record for each geometry drawing them each label's
painted box, its turn (its series' place, then its row), and how to draw
that geometry again with some alone (`layout/drawn-labels.ts`, which is
all a bar imports of placement). The placer finds them in the panel's
drawing as the chart keeps it (copies a highlight dims, parts a lineage
draws apart, by `madeIn`), asks for them in their turns, and takes those
left out by drawing each geometry again with the rest, in its place and
look, its names and values for value transitions with them. A navigator's
strip places its marks' labels as a panel does, in groups of its own,
a bar mark's from every facet it draws there in one order. A
group is placed by priority, then
request order: "show" labels first as fixed boxes, then each "hide" label
where it covers none placed, and each "move" label at its first free held
place (a rule's: where it is, then its mirror image across the rule,
`mirrorPlaces`), then at its kind's nearer moves (a rule's label slides
along the rule, both ways at each step; text tries rings around its
point; a region's label slides along its side). Farther moves are tried
only after every label of the group has tried its near ones. A label
that asks for a leader and lands more than 6 pixels from its first place
takes that place only with a leader back to its point clear of the
group's labels, leaders, and points. Rules and regions keep what they
computed for their geometry until the placer asks for their labels in
the same frame, so their rows are read once. Bounds are the plot, the
chart for labels in the margin, or the region's box. Boxes are filed in
a grid (`layout/label-boxes.ts`), so each check reads its neighbours: n
labels among m placed boxes cost O(n·m) at worst and about O(n) when
spread out. Plain rule labels without boxes, groups, or overlap rules are
placed as they are drawn (`draw/rule.ts`), following moving rules. Text
labels of points in the chart, without a `clip`, are kept inside the
chart before they are drawn or asked for (`marks/text.ts`): along each
axis, their painted block goes to its mirror image across their point
where that reaches less far past the chart's edge, then moves in
(`shiftWithin`, the one axis of `shiftInside`). That is "show" labels'
place and the first place of those that hide or move. A value
transition's frames keep them inside too: a label written again by the
bounds of what it writes (`LabelItems.write`, its numbers by their
shapes), others by their scene's (`LabelItems.stayInside`); labels in
items stand by their blocks' middles, so lines changing between the ends
grow about it.

## Themes and styles

A theme (`theme.ts`) is **tokens** (`background`, `text`, `muted`, `grid`,
`axis`, `palette`, `sequential`, `diverging`, `rise`, `fall`) and **role
styles**. It is resolved once per configuration into `Theme`: tokens,
`roles` (every role merged with the chart's changes), and `style` (paints).
A role without its own color takes the base text's.

- **Cascade** (`style/style.ts`, `cascade`): theme role, then the chart's
  guide options, then a subplot's `style`, then the subplot's axis `style`,
  property by property; `false` turns a feature off, arrays replace.
  Resolving gives plain paints (`TextPaint`, `StrokePaint`) that renderers
  read. `model/styles.ts` resolves each axis', panel's, title's, and
  legend's paints once per configuration and theme, merging levels before
  reading colors, so an overridden `var()` needs no fallback.
- **Readings.** Every color and font that is not the theme's is read by one
  reader per chart (`Readings`): style paints, mark paints, palettes, ramp
  stops, legend samples, custom shapes, and the feature compiler's outputs.
  A scene is built while the reader is lent the page (`Readings.in`;
  `NO_PAGE` for static output, where variables take their fallbacks).
  Readings are kept by value, and hex, `transparent`, and `none` pass
  unread. When the page switches themes, kept values are read again
  (`Readings.again`) and the chart redraws only if one changed. Static
  output reads named colors as hex (`render/fallbacks.ts`), so Canvas, the
  GPU painter, and PDF parse the same values as SVG.
- **Following the page.** `"auto"` and CSS-variable tokens resolve through
  an environment the DOM chart passes: the nearest background color (else
  the page's color scheme) and computed values on a hidden probe, converted
  to sRGB hex. The chart watches the color scheme and attribute changes on
  the root and body.
- **Halos** (`haloOf`, `draw/label-halo.ts` `labelHalo`) resolve when marks
  build geometry, so geometry holds the resolved halo. The surface is the
  plot's fill (`Frame.surface`) or the chart's background; under a
  transparent background, `surface(theme)`.
- **Isolated dots.** The line tracer emits a 0.02-pixel segment for a
  one-vertex run (`dotAt`), since browsers paint zero-length strokes
  inconsistently; round caps then paint a dot of the stroke's diameter in
  SVG, Canvas, and PDF.

## What every chart's bundle carries

Role styles and their cascade, guides as positioned items and their shared
writer, title and legend tracks and places, text boxes and halos,
multi-line titles, clip modes, fluid SVG, page colors in guide styles, and
scale instances are in every chart's bundle. Each is an option a chart sets
as a plain value, in TypeScript as in specs and Python, and draws
synchronously; making them prepared objects that bring their code (as
`timeBreaks` does) would make TypeScript differ from specs and Python.
Renderers draw one kind of guide for every chart rather than a second,
smaller path for unstyled ones.

What only some charts need loads with them: the guide compiler, the
feature compiler, the display code, the tooltip writers (marks'
`tooltip.fields` and `tooltip.content`, which the first frame does not
wait for), `herceg/fonts`, color ramps' SVG
with the marks whose legends have them, and the panel layout with
subplots.

## Time axis breaks

`breaks` rules (`scale/breaks.ts`) name weekdays, daily wall-clock spans,
dates, or spans of instants. They are portable JSON; `timeBreaks(rules)`
returns a `TimeBreaks` carrying the code that resolves them (as `facet()`
and `panels()` carry theirs), so the model and level of detail reach breaks
only through an interface (`Breaks` in `lod/m4.ts`) and charts without
breaks bundle a few hooks. It serializes as its rules (`toJSON`), which
adapters compare and specs store.

- **Resolution.** A `Calendar` per breaks and time zone resolves rules over a
  span into sorted, disjoint, merged intervals [from, to) in
  `Float64Array`s with the break time before each (24 bytes per interval;
  about 60 KB for ten years of nights and weekends). Wall-clock rules follow
  the zone by membership, so across an offset change a span can be two
  intervals, and a date is a day of 23 or 25 hours. Offsets come from
  sampling the zone every four days and a binary search of quarter hours
  where samples differ (ten years: about a thousand zone queries, 0.7 ms).
  The span grows when a value outside it is asked about, by at least 28
  days or half its length, exactly, and is refused past 250,000 intervals.
- **Positions.** A value's position is the value less the break time before
  it; values inside a break sit at its seam. Positions are measured from a
  fixed start, so growing the span never moves one, and whole-millisecond
  times are exact. The inverse at a seam is the end of the break.
- **Scale.** `BrokenTimeScale` keeps its domain in epoch milliseconds and maps
  linearly over positions (`mapping()` gives the coefficients plus the
  calendar, so inlined mappings apply `collapse`). Ticks are calendar ticks
  chosen from the time shown; a tick inside a break moves to its end,
  labeled by the coarsest field that changes across it (`tickContexts`).
  Long breaks are checked for ticks by flooring their end, not walked.
- **Data inside breaks** does not count: `hides` filters points, bars,
  candles, and error bars; extents and LOD work over the shown ranges of
  sorted rows (`shown`, a galloping search per break); inspection jumps
  hidden runs by binary search (`shownFrom`, `shownBefore`).
- **Level of detail** stays in data space: the min/max index is queried over
  shown ranges, and M4 over breaks (`lod/m4-breaks.ts`) keeps a pixel column
  open across shown ranges, so a column holding a break still emits at most
  four points. A million minute bars over ten years of New York sessions
  reduce in about 1.6 ms (0.8 ms with the index) in Node.
- **Domains.** Room at the ends (half a slot, glyph insets) is applied in
  positions, since padding in time would vanish inside a break. A view
  entirely inside a break widens to an hour either side.
- **Seams** (`Calendar.seams`, drawn by `draw/seams.ts`, imported only by
  the break code) map merged intervals' ends to pixel centers, kept greedily
  `minSpacing` apart: O(log B + visible breaks). The model prepends ordinary
  `SegmentGeometry` to each panel, so data draws over seams.

## Range navigator

`navigator` (`rangeNavigator(options)`, a `Navigator`; in specs `true` or
`{ height?, marks?, panel? }`) adds a strip under the panels with one
window over an x range (`model/navigator.ts`). It is a prepared object, as
breaks and facets are, so a chart without one bundles about 110 bytes of
hooks. The strip's drawing is the model's, so `renderToSVG`, `toSVG`, and
PDF stay synchronous; only the browser's sliders load on demand.

- **Layout.** The strip's room (its height plus 12 px) comes from the height
  the rows of plots share, after titles, legends, headers, x labels, and the
  x title. It is at most a third of that, shorter where plots would keep
  under 30 px or less than the grid's rows need (`PanelGrid.least`), and
  absent when even 16 px would not leave them that. The strip spans from the
  leftmost plot's left edge to the rightmost's right edge. Its panel is
  appended to the scene (key `"navigator"`, with `~` added until unique), so
  every renderer draws it, while inspection, the keyboard, viewports,
  `getPanels`, and sync never see it.
- **Checks.** It refuses layout marks, category x axes, and marks placed
  along y; without `panel`, with facets or subplots, it refuses an `x.scope`
  other than `"chart"`.
- **Overview.** The rail is the unzoomed x domain of every panel's marks,
  planned as the plots' x is (rounding, glyph room, breaks), widening to
  hold a view past the data. Each panel's series are drawn apart, each on
  its panel's y group scale (`DrawnAxis.group`); a mark
  repeated in panels of one group draws once. Lines, areas, and candlesticks
  draw through their own `geometry` at the strip's width (M4 through the
  same min/max indexes), with buffers of the strip's own by stage, panel,
  and series key, so the plots' buffers are never overwritten. Points are
  sampled one per CSS pixel and drawn as small squares by the strip's own
  drawing (the point drawing's symbols would add 5 KiB to line charts).
- **Bars** (`model/navigator-bars.ts`) keep exact geometry below two nonempty
  rectangles per CSS column; denser bars draw, per column and side of zero,
  the most extreme tip with that bar's color (ties by series, then row),
  and stacks the most extreme position's whole stack. Density and geometry
  share one source scan, so buffers follow the strip's width, not rows. This
  keeps extremes but hides shorter bars and their colors, and drops labels.
- **Caching.** The overview is redrawn only when the rail, strip, pixel
  ratio, panels, hidden series, options, theme, text measurement, or table
  versions change: moving the window reuses it, while each streamed change
  rebuilds it. The window, outline, and grips are drawn every scene from the
  plot's x domain, so animations move it too.
- **Sliders** (`dom/navigator.ts`, importing no code so nothing moves into a
  shared chunk): an HTML group of three sliders (left edge, window, right
  edge) with hit areas leaving at least 6 px of a narrow window to panning.
  They read the strip the model last drew, format values with
  `formatValue`, and change the view with `setViewport` then `render()`, so
  drags are reported and synced as any viewport change. A drag keeps the
  rail it started on, so streaming data does not move the window under the
  pointer. Drags are pixel shifts through the rail, so log axes keep ratios
  and broken axes the time shown. Keys move by a hundredth (Page keys a
  tenth) of the strip; a polite live region reports where the window ends.
- **Description.** `Navigator.describe` writes the text alternative's
  sentence from the last drawn window; the DOM description refreshes it at
  most once a second, outside the live regions.
- **Cost.** Dragging over a million-point line takes about 2.6–2.9 ms of
  JavaScript a move, as much as panning without a navigator (Chrome). The
  overview of a 100,000-point line holds about 35 KiB. With dense bars,
  dragging four 100,000-row subplots takes about 0.34 ms a move and a
  million bars 0.42 ms; retained overview buffers are 223 KiB and 110 KiB.
