# Architecture

How Herceg is built and why: the vocabulary code and docs share, the
pipeline from a chart's options to pixels, and an index of the subsystem
pages. For using Herceg, see the [guides](README.md).

- [Vocabulary](#vocabulary)
- [Pipeline](#pipeline)
- [Spec and API](#spec-and-api)
- [Subsystems](#subsystems)

## Vocabulary

One name per concept, used the same way in code and docs.

| Term | Meaning |
| --- | --- |
| **Table** | Columnar data: named columns of equal length (`Table`). |
| **Field** | The name of a column in a table. Encodings refer to fields. |
| **Column** | The typed storage behind a field: numbers, times (epoch ms), dictionary-encoded categories, or geometries (codes into a shared set of shapes). |
| **Field display** | How a field is named, its values written, its values colored, and each value linked (`FieldDisplay`): label, description, format, bounds, missing text, whether rows missing a category take one of their own (keyed by null, never by its text), value mappings, thresholds, and a link, given by field name or as rules matching fields (`fields`, `herceg/fields`). Read by every surface that writes the field: axes where the fields on them agree, legends, series' names, tooltips (pinned ones draw links), labels, gauges, layout marks' items, the text alternative, and grids (headers, cells, group rows, pivots); not its column (storage) or a grid column, which shows it. |
| **Value mapping** | A field display's text, color, or both for some of its values (`mappings`): one value, numbers or times in a range (`between`), or categories matching a regular expression, written in place of the formatted value. Mapped text never keys anything: legend entries, identities, and events stay raw. |
| **Display color** | The color a field's display gives a value: its missing color, else its first matching mapping's, else its threshold step's. Marks coloring by the field without a scale take display colors and list a key of them; declared color scales win. |
| **Matrix table** | A table of values at every x crossed with every y (`fromMatrix`): its coordinates are kept as given, one value per column of the matrix and one per row, and a column of each row's x or y is made only for a reader that asks for one. |
| **Bins** | How histograms and the `bin` transform cut a number or time axis into intervals (`BinSpec`): about a count of round bins (of equal ratios for a histogram on a log axis), a step from a start, or the edges themselves. |
| **Threshold** | A value that cuts a number field's values into steps. A contour draws lines and bands at its thresholds; a field display's thresholds give each step a color (`thresholds`), from its value up to the next step's, and rules and regions can stand at them (`{ thresholds: "p99" }`). |
| **Encoding** | How a visual property follows the data. A **channel** (`encode.color`, `.fill`, `.stroke`, `.dash`, `.strokeWidth`, `.opacity`) is a field's value through a scale (`{ field, scale }`), a constant (`{ value }`), a condition on each row (`{ condition: { when, then, otherwise? } }`, where `when` is an expression or a rank test, `{ top: n, field }` or `{ bottom: n, field }`), or a list of these tried in order (each item takes the first output; a list splits no series); `color`, a mark's primary paint (a line's stroke, a bar's, area's, or point's fill), is short for `encode.color` with a field or a color. Points also take `size` (area, within `radiusRange`), a number or time `color` on a continuous scale, `fillOpacity`, and `symbol` as fields. Constant counterparts name what they set: `radius` in pixels, `fill` and `stroke` for paint. |
| **Run** | Neighboring observations a line or area connects: `continuity` (`defined`, `maxGap`, `breakBy`) and `where` end runs, before the line is reduced. |
| **Text roles** | `label` is constant text (a series' or mark's name) or, on series marks, parts naming each series (`{ series: true }`, `{ field }`, `{ label }`, text), or for annotations a label object (`text` or `field`, `format`, `style`, `place`, and how it keeps apart from others: `overlap`, `overlapGroup`, `leader`, `priority`); `labelField` names a field with each record's text (maps, pies); `title` heads a chart, a panel, or an axis; `labels` turns drawn labels on or off, or is bars' label object, whose value labels keep apart from annotations' by the same `overlap`, `overlapGroup`, and `priority`. Tooltips' `content` and `heading` take the same parts, and on treemaps and sunbursts a **path** part (`{ path: true, separator }`): a node's names from the top of the whole tree. Python spells every option in snake_case (`label_field`), and `herceg.express` takes the marks' names (`series`, `whiskers`, `normalize`). |
| **Label style** | The style of text marks', rules', regions', and series' labels, and of text following series (`LabelStyle`): a text style (`TextStyle`) whose `verticalAlign` also takes `"baseline"`, the first line's alphabetic baseline at the label's point. Style roles, titles, legends, tick labels, and bars' labels take `TextStyle`, so none inherits it. |
| **Counting label** | A bar's or text mark's label that, through a value transition, writes each of its numbers between its two scenes' values, exact in its format every frame and laid out by its **shape** (its digits written as one digit, zeros here; automatic ticks judge each run's widest), so frames measure no new text. Which labels count is in the interaction guide's [Counting labels](guide/interaction.md#counting-labels). |
| **Mark** | One visual layer of a chart (`line`, `area`, `bar`, `point`, `heatmap`, `contour`, `rug`, `dendrogram`, `errorbar`, `segment`, `candlestick`, `waterfall`, `histogram`, `hexbin`, `boxplot`, `boxen`, `violin`, the annotations `rule`, `region`, `text`, and JavaScript-only `custom` marks). A mark pairs a spec with the table it reads; a network (`graph`) also reads a table of nodes. Layout marks (`pie`, `treemap`, `sunburst`, `gauge`, `funnel`, `radar`, `sankey`, `graph`, the map layers `geoshape` and `geopoint`, and the 3D layers `point3d` and `surface`) place their own geometry instead of using x and y scales. |
| **Segment** | A mark drawing each row from one place to another (`segment`): `x` and `y` each a field for both ends or a pair `[from, to]`, a width tapering between the ends, and a dot or an arrowhead at either (`caps`), as one filled outline per row. The custom mark's core draws it (`customCore`, `Mark.shapeLayout`), so it is read, picked, and selected as custom marks of ranges are. Not the `segments` geometry (straight strokes such as a rug's ticks). |
| **Item** | One thing a mark draws: a row's point, bar, or annotation; an aggregate such as a histogram's bin or a heatmap's cell; or a layout mark's pie slice, tree node, gauge dial, funnel stage, radar value on one spoke, Sankey or network node or link, map region or point, or 3D point or surface grid point. Its **item key** names it (`model/items.ts`); a row's item is named by the row's identity or by an `itemKey` field. Pies, funnels, treemaps, and sunbursts give each item's geometry as drawn (`ItemInfo`: its names from the top, box, and a slice's sector), which `getItems`, custom marks' `items`, and decorations read. |
| **Omission** | An observation a mark could not draw, counted by its mark by a stable reason (`OmissionReason`: a missing category or value, zero on a log axis or color ramp, a time break, a negative size, a row a later one replaced, a cycle, an overflow, a limit: a radar's spokes, a map projection's latitudes) in a unit (rows, observations, flows, slices, spokes), at the first test it fails (`model/omissions.ts`). Filters, legend toggles, zoom, clipping, and sampling are choices, not omissions. `getOmissions()`, exports' `report: true`, the text alternative, and the omission caption read the same counts, kept until a mark's rows change; `omissions(options)` reads them of a static export's scene without writing it, before a chart mounts. The model also reports value axes omitted for width (`omittedAxes`), keeping their scales and formats, and whether a legend had no room (`omittedLegend`). Exports' reports list apart what they draw none of (`omittedLayers`: a chart's street map, `basemap`), which the description and the caption say after the marks' omissions. |
| **Decoration** | A text, rule, region, or custom mark beside a layout mark in its panel, placed only by its items (`{ item: { mark, item } }`, text `from` an item) or in pixels. It has no scales and draws after the layout mark in the same frame (`model/decorations.ts`). |
| **Inspection** | What the pointer or keyboard cursor reads of the data: the points the tooltip lists and hover and click events carry, found as the chart's `inspection` says (`mode`, `snap`, `within`). |
| **Tie** | Two distances inspection or picking counts as equal. Along an axis (measured on screen from the pointer's pixel, a line's rows picked included), they tie where they differ by at most the **tie ratio** (`TIE_RATIO`, a ten-thousandth) of the nearer, and the earliest is read; 2D `"nearest"` and picking points and strokes tie within a thousandth of a pixel (`TIE`), and the one painted last wins. |
| **Tooltip total** | A series mark's sum of the points a reading along an axis lists of it (`tooltip.total`), drawn as a row after them, one per stack of pairs stacked apart (`stack.groupBy`); inspections carry each mark's (`inspection.totals`, `InspectedTotal`). Not row totals or a grid's totals row. |
| **Target** | What input is on (`InputEvent.target`): a mark's item, an axis label, a legend entry, or a plot, picked from what the frame on screen drew (`model/pick.ts`): the nearest stroke or point within reach, measured to its edge (inside several strokes, the one whose centre line is nearest), down to the first fill under the pointer. |
| **Projection** | Maps longitudes and latitudes to the plane a map is drawn in (`projection`, a chart option): Equal Earth, Natural Earth, Mercator, equirectangular, or conic equal-area. |
| **Camera** | Where a 3D chart is seen from: an azimuth about the vertical axis, an elevation above the floor, a zoom, and orthographic or perspective projection (`camera`, a chart option for the first view; then chart state the pointer and keyboard change). |
| **Series** | One drawn line, area, bar set, or point set within a mark: one y field, one category of a `series` field (or of a category `color` field, which lines, areas, and bars split series by without one), or for lines, areas, and bars of several value fields and a series field, one **pair** of value field and series value, in field order and then the series field's. Tooltip rows are series. Its name is its mark's `label`, else its value field's label (one series, or wide data), its series value as the series field's display writes it, or a pair's both ("Revenue, North"); a pair's own name (`pairNames`) wins over all. |
| **Identity** | What a series or a layout mark's item stands for: a value of a table's category field (following derived tables back to their source), a value field's or band's label in a table, a pair of a value field and a series field's value, or a value through a named scale (`model/identity.ts`). A pair's color follows the pair, its value field, or its series value (`encode.color.seriesPart`, or `color` naming the series field). Colors, legend entries, and visibility follow identities; each mark's series keys stay its own. |
| **Orient** | The axis a line or area runs along (`orient`, "x" or "y"): the axis of its positions, which it is traced, reduced, and read along; its values are on the other. Bars lie along y when their positions are a category y, histograms when they bin `y`. |
| **Scale** | Maps data values to pixels: linear, log, time, or band. A band scale maps category indices to evenly spaced bands. A scale of categories (one with a `map`, or `type: "ordinal"`, in `scales`) maps a field's values to outputs: colors, shapes, dashes, or numbers. |
| **Domain** | What a scale maps from (`domain`): two ends on a number or time axis; on a category axis, a **category domain**, the categories in their bands' order, each keeping its band with or without rows, and categories it leaves out after them. The band order is a category domain or the **rows' order** (`order: "rows"`), never both. |
| **Break** | A span of time a time axis leaves out (nights, weekends, holidays): the axis measures the time it shows, and data inside a break is not drawn. |
| **Axis** | The visual guide of a position scale. Its tick labels outside the plot stand one **tick label gap** from the axis line, on x and y alike: by default 8 px (0.65 em above 12 px), and farther by how far outward tick marks reach past 5 px; `labels.gap` counts from the marks' end. In specs, a scale's short form (`x`, `y`, `yRight`, and each of `yAxes`, a value axis of its own name) holds its scale and axis options in one object; `scales` holds scale options alone. |
| **Guide** | What explains a scale beside the data: an axis, a legend, or a colorbar. The automatic guides follow the short forms; `guides` lists more, each naming the scale it explains. |
| **Tick layer** | One set of an axis' ticks: "major" (its ticks) and those its `layers` add, such as day boundaries under hourly ticks, each with its tick marks, label row, and styles. |
| **Automatic ticks** | An axis' ticks planned from a count (no `ticks`, a count, or `{ count }`), none finer than its `finest` step or calendar unit where it has one, at the finest interval among the counts tried at which neighbouring labels do not meet, judged by their shapes, so a streamed axis keeps its interval; labels kept apart their own way (`overlap` `"hide"`, `"stagger"`, `"wrap"`, rotation candidates) keep the count's interval ([Automatic ticks and their labels](guide/axes-and-legends.md#automatic-ticks-and-their-labels)). **Chosen ticks** (`every`, `values`, a function) are drawn as given. |
| **Colorbar** | A guide drawing a continuous color scale's colors along its values, with ticks, beside or below the plots. |
| **Room** | The pixels a guide or a column of labels takes beside the plots on its side (`Room`: an axis' or legend's `room`, and a label place's, `place.room`, for labels outside the plot): a fixed depth, so that plots of charts and panels line up, or `{ min, max }` bounds on what it measures. What an axis' room cannot hold, it leaves out; a legend deeper than its room is drawn whole, reaching toward the plots; labels wider than theirs are shortened with an ellipsis. Spacing (a legend's gap, labels' `offset`) comes on top. Not a scale's padding, which is room between the data and the plot's edges. |
| **Viewport** | What a chart shows when zoomed: `{ x, y, yRight }`, the visible x range (one per x scale when panels have x scales of their own) and the left and right y axes' ranges; null for an axis that is not zoomed, which shows its configured domain or its data. A map's are ranges of its projection's plane; a network's are ranges of its layout, with y increasing downwards. |
| **Drill root** | The node a treemap, sunburst, or tree is drilled into, whose subtree it lays out (`getDrillRoot`, chart state that clicks, keys, and `setDrillRoot` change, shared by facet panels and each subplot's own); null for the whole tree. |
| **Selection** | What a chart's user selected, one at a time (`ChartSelection`): a brush's ranges and a lasso's outline in data values (`kind: "brush"`), or items or series by their keys (`"items"`, `"series"`). Not a row selection, which is rows a selection store's channel holds; a brush or click can write one. |
| **Reference** | An item or series named by its mark's `id` (`ItemReference`, `SeriesReference`) rather than by its opaque key: what selections may be set by, what legend entries list (`references`), and what `chart.referenceOf` reads a key as. A pair's series is named by both parts (`series: { field, value }`, Python `hg.SeriesPair`). An item's parts (`ItemPart`) are names, numbers, null, a bin's interval, or, where several fields share one space of names (a Sankey diagram's `source` and `target`), a field's missing category, `{ missing: field }` (`MissingCategory`, Python `hg.MissingCategory`). |
| **Chart state** | What a chart's user changes: the selection, the viewport, what is hidden (visibility), drill roots, and the pinned tooltip; events report it, state options give it, and conditional writes set it. |
| **Pin** | Where the tooltip is held (`PinTarget`, `chart.pinned`): at an item, which it follows, or at a value on an axis in a panel, read again as data changes; a click (`tooltip.pin`), Enter, or `chart.pin` sets it. |
| **Anchor** | Two senses. An application's element a chart holds at a place in its data (`anchor`, the adapters' `<Anchor>`): a point, or an item at its box as each frame draws it; placed after every frame, kept inside the chart's box (`fit`), hidden while its place is out of view; JavaScript only. And in specs and Python, the point something drawn is attached by: the place on another mark that text follows (`text`'s `from`: `MarkAnchorSpec` on a series, `ItemAnchor` at a corner, edge, or the center of a layout item's box; Python's `hg.MarkAnchor` and `hg.ItemAnchor`), and the point of an inset's box placed at its position (an inset's `anchor`, `InsetAnchor`). |
| **Slide** | How far fitting moved an anchored element along or across its side to keep it inside the chart, from where its side, `align`, and `offset` put it, in CSS pixels right and down: its wrapper's `--hg-anchor-slide-x` and `--hg-anchor-slide-y`, beside `data-side`, the side it took. A flip to the other side is not a slide. |
| **Basis** | An opaque name of a chart's state as a report saw it (`basis`), which a conditional write gives as `expected` so that it applies only if that state has not changed since. |
| **State scope** | A part of chart state that conditional writes check on its own (`model/state-scopes.ts`): the selection, what is hidden, the pin, each scale instance's view, each tree's drill root, each network's moved nodes, and each camera. Scopes of facets, subplots, and layout marks live while the scene draws them, and one that appears after the first frame counts as changed then. Not a scale's `scope`, which names the panels sharing it. |
| **Controls** | What a chart of a 3D, map, tree, or network mark loads to turn, pan and zoom, drill, or move nodes by pointer, keyboard, and toolbar (`dom/controls.ts`). The same buttons become menu items when the row is wider than the chart or its subplot. |
| **Spec** | The portable, JSON-serializable description of a chart (`ChartSpec`). |
| **Mark family** | Marks and spec features that `herceg/web` loads together as a spec names them (`web/families.ts`): segments, distributions, matrices, layouts, networks, maps, 3D, and the code of tables made from tables, selections, lineage, panels, navigators, time breaks, and alignment groups. `herceg/spec` and static exports carry every family. |
| **Scene** | The render plan for one frame: panels, title, and legend in CSS pixels, with no data references. |
| **Panel** | A plotting area of a scene: its plot rectangle, grid, axes, and geometry. Data is clipped to the plot; guides (rules, text) are not. A chart has one, or one per facet value or subplot, and with a navigator, the strip under them is a panel of the scene too, though not one the chart inspects or zooms. |
| **Alignment group** | Separate charts lining up their plots on the sides named (`align`, `alignGroup` of `herceg/layout`): each draws with the largest margin any member needs on a side, through a coordinator per page that engine copies share (`layout/align.ts`). A value axis gives way only if the [narrowest plot gains width](architecture/layout.md#alignment-groups). A layout places the panels within one chart. |
| **Layout** | Where a chart's subplots go (`layout` in specs, `LayoutSpec`; the helpers of `herceg/layout`): a tree of grids of **tracks** (rows and columns sized by weight, by weight with a least size, or in pixels) whose **cells** hold panels or grids and may span tracks. A layout grid (`GridLayout` in the adapters and Python) is not a Grid (the data grid), and a layout mark (a pie) lays out its own items, not panels. |
| **Inset** | A panel drawn over another panel's plot (its parent), with scales of its own unless a scope names it, and optionally an **indicator** of its ranges on the parent. |
| **Navigator** | A strip under the plot (under every panel, with facets or subplots) drawing a chart's marks over its whole x axis, with a window over the x range in view (the viewport) that the pointer and keyboard move and resize (`navigator`, a chart option made by `rangeNavigator`). |
| **Geometry** | A mark's part of the scene: packed polylines (lines, areas, contour lines), rectangles (bars, regions), straight segments (`segments`: rugs, error bars, candle wicks, dendrogram links, network links and arrowheads), points (network nodes too), a raster (heatmaps, 2D histograms), arcs (pie slices, gauge dials), polygons (a map's regions, contour bands), rules, text, shapes (custom marks and segment marks, a gauge's value, funnel connectors, a directed network's bowed links), faces (a 3D chart's surface cells and points, in drawing order), or a network (a large network's nodes and links, which the GPU draws). Geometry columns of tables are shapes in longitude and latitude, not scene geometry. |
| **Work units** | What drawing a network costs, as its drawn nodes plus a twentieth of its drawn links: from 50,000 (`GPU_WORK` in `marks/graph.ts`: 40,000 nodes with 200,000 links), the GPU draws it in the browser. |
| **Renderer** | Turns a scene into pixels or markup: SVG markup, retained SVG DOM, Canvas 2D, PDF. |
| **Pointer overlay** | The live chart's `<svg>` over its marks and axes where pointer and keyboard feedback draws (crosshairs, the points read, the item outline, the keyboard's ring, brushes, controls' outlines), so a hover repaints it alone: made the first time something draws there, `aria-hidden`, and passing the pointer through. Exports and server snapshots have none. |
| **Chart** | A mounted, interactive chart in the browser (`createChart`), and the handle applications hold to it (`Chart`). |
| **Snapshot** | A chart rendered without a DOM (`renderToSnapshot`, `specToSnapshot`, Python's `to_snapshot`): its markup, and as JSON what hydration checks the markup against. |
| **Hydration** | A browser chart taking a snapshot's markup over without drawing it again (`hydrateChart`, or `hydration(snapshot)` as the adapters' `initial`). A snapshot of another release (its `release`), or markup or fonts it does not match, is refused with a `ChartError` (`load-failed`). |
| **Revision** | The count of a chart's changes of options, data, and state (`chart.revision`), which state events carry with their **cause** (`ChangeCause`) and frames with what they drew. A view's `viewRevision` counts changes of view alone. |
| **Ordered table** | A table kept in ascending order of a number or time field (`orderedTable`): rows that arrive late merge into place, keeping their identity. |
| **Change journal** | A table's last 16 changes, kept from the first time a reader asks (`changesSince`, `data/changes.ts`): a reader that reads the table as it draws (a heatmap) adds them up from the version it last read, to patch what changed; a reader further behind, or a reset, builds again. |
| **Row view** | A table's rows filtered, restricted to a row set, and sorted, as positions into the table (`RowView`); no column is copied. A view **following channels** (`selection: { store, channels }`, or `excluding`) shows only the rows a selection store's channels hold too, filtering again as they change. Series marks draw a view's rows as they would a table of them. |
| **Row groups** | A row view's rows grouped by the values of some fields, level by level (`RowGroups`, made by `groupRows`): each group's key path (its value of each field down to its level), its parent and children, the positions of its rows, and per level a table with one row of aggregates per group. |
| **Row pivot** | A row view's rows as a crosstab (`RowPivot`, made by `pivotRows`): a row per value of one field and a column per value of another and aggregate, over row groups by the two fields, with an index from each row and value to their combination's aggregates. A combination none of the rows holds is absent. |
| **Result state** | What an aggregate of groups, totals, or a pivot holds (`AggregateResult`, read with `result()`): `none` (no row holds a value), `one` (one result, a sum of ten rows included), or `several` (rows of `only` hold different values); a pivot's combination no row has is `absent`. Tables hold none and several alike, as missing values. |
| **Row totals** | A row view's aggregates over every row it shows, in a one-row table (`RowTotals`, made by `rowTotals`), kept current as the view's rows change, as row groups keep theirs. A row pivot's totals row (`totals: { row: true }`) is each pivot value's aggregates and every row's, folded from its own groups. |
| **Selection store** | A table's row selections by **channel** (`SelectionStore`, made by `selectionStore`): each channel holds a condition (`selectWhere`), which rows appended later meet or not, or a row set (`selectRows`), set and cleared by its owner. Bindings (`rowSelection`) write and highlight a channel, and views follow channels. A store's channel is not an encoding's channel (`encode.color`). |
| **Lineage** | How a table made from others (a derivation, row groups, totals, a pivot) traces its rows to theirs: each producer records its source and what it keeps of its rows (`data/contributor-records.ts`), with none of the code that reads the records. The resolver (`model/lineage-binding.ts`, in every chart with a binding) finds the binding each table drawn reaches through the records' sources. A binding of a store of an ancestor takes the code that reads the records, the **lineage reader** (`lineage`, a binding's option: `model/lineage-kit.ts` and the relation, coverage, and membership-history modules it loads), which routes the table to the bound one, counts coverage, writes gestures as the ancestor's rows, and draws it. Charts that bind only the tables they draw carry none of it. |
| **Contributors** | The rows of a table another table was computed from that one of its rows stands for: a group's rows, the rows an aggregate's finite values came from, a filter's one row ([Contributors](architecture/data.md#contributors)). A **contributor relation** gives them from a target table to an ancestor through every derivation, groups, or totals between (`relationTo`). |
| **Membership** | Which rows of a selection store's table its channel holds, a byte per row, with its selected count (`membershipOf`): shared by the readers of one store and channel. Its **membership history** gives a reader what changed since its cursor (`historyOf`): the rows that left and joined, or that it must count again. |
| **Coverage** | What a channel holds of each target's contributors through a contributor relation (`coverageOf`): the selected and all of them, a state (`"none"`, `"partial"`, `"all"`), and where a target's field is one aggregate step over a field of the ancestor, its **measure**: the selected rows' own count, sum, mean, quantile, or other statistic, beside the target's value. A bar of a count, or of a sum without negative contributions, draws its selected part from its base, other statistics the selected rows' own over the dimmed whole, and the rest the partial look. |
| **Partial look** | How a mark draws a target some of whose contributors a channel holds where no selected part or statistic can be drawn (`partial`; Python's `partial=`): by default its unselected look with an edge or ring in its color, 1.5 px. |
| **Budget** | The bytes a row-selection binding may keep beside the tables to follow its channel (`budget`): routes through lineage, and summaries following the channel's changes; by default 16 a row of the bound table or 64 KiB, whichever is more. Past it, when the chart is made or as tables grow, a binding through lineage stops highlighting and says so once; summaries count by a pass and report it once. A resource limit ([Compatibility](compatibility.md#resource-limits)). |
| **Grid** | A mounted grid in the browser (`createGrid`) showing a row view's rows, or its row groups as header rows each followed by its groups below (or its rows) when expanded, or a row pivot's rows (`createPivotGrid`), or a grid source's rows (`createRemoteGrid`) or pivot (`createRemotePivotGrid`), drawn from a grid model (`GridModel`, `RemoteGridModel`, `RemotePivotModel`), which holds its columns, scroll position, expansion, focus, and selection without a DOM. |
| **Grid query** | What a remote grid asks of a grid source, as portable JSON (`GridQuery`): a filter expression, and sort keys and optionally groups with aggregates, or a pivot (keys down, a key across, aggregates, totals); aggregates are operations of a field or ones the source names; never layout or interaction. |
| **Grid source** | Rows that live elsewhere (a server, a worker) behind `GridSource`: it answers a grid query in windows of typed columns, from a snapshot the query's first answer starts. |
| **Look** | What a row's channels give it to draw beyond the mark's own paint: in charts, the style a row or series takes (`style.by`, encodings), drawn in runs of rows alike; in grids, a cell's background (`fill`) and text color (`color`) from `encode` of a column or the grid's rows and `aggregateEncode` of group rows. |
| **Grid column** | A column a grid shows, with its id, title, width, alignment, and format: a field (`GridColumn`), a column without a field, named by its id, whose cells write its `text` or draw a sparkline (and a custom renderer may draw more), or a column a local or remote pivot generates, described by its `pivot` property (a field down, an aggregate under a key across, or a total) with an opaque id. Not a table's column (its storage). |
| **Heading** | A title over a run of adjacent grid columns (a grid column's `heading`: a title, `{ id, title }`, or a path of them from the top), shown as one header spanning them in a header row above the columns' own. Not a column's title, which heads the column alone. |
| **Totals row** | A grid's row under its rows, sticky at the bottom, showing aggregates of every row: row totals, a grid's groups' grand total, a row pivot's totals row, or a grid source's answer (`totals`); "Total" goes in the first shown column without one. |
| **Grid export** | A grid's rows as CSV or TSV (`exportGrid`): the rows, columns, formats, and totals as they were when it started, read in chunks and checked between them against what they depend on; a remote grid's read from the snapshot its rows come from. Copy (Ctrl+C) writes selected rows or a cell as TSV the same way, at once, within limits. |
| **Cell kind** | What a grid column's cells draw besides their text (`barCell`, `chipCell`, `symbolCell`), or instead of it in a column without a field (`sparklineCell`): a descriptor whose `spec` is its portable form, carrying a model part that checks and binds it (a bar's domain, a sparkline's index of its data by key) and a DOM part that draws it in a cell element. Not a custom renderer, which draws a column's cells in application code (`createGrid`'s `cells`). |
| **Sparkline** | A grid cell's line or area of another table's rows matching its row by key, over an x window the column shares (`sparklineCell`); its text is a summary of what it draws. |

## Pipeline

```
TypeScript API: line(table, {...}), bar(...), point(...), heatmap(...), ...
React, Vue, Svelte components        Python builders  ->  spec + buffers
        |  marks = portable spec + bound table            |  loadSpec
        v                                                 v
ChartModel (DOM-free)
  axes       categorical channels give band axes, time fields time axes
  series     resolve fields, split long-format rows, map categories to
             band indices, assign colors by identity
  domains    x from data or viewport; y from data visible in x, per y axis
  layout     panels, ticks, labels, margins, legends
  geometry   per mark, level-of-detail reduction into reused buffers
        |
        v
Scene  ->  renderSvg()      standalone SVG (server, export, snapshots, tests)
       ->  renderPdf()      PDF pages (herceg/pdf)
       ->  SvgLayer         retained SVG DOM
       ->  paintCanvas()    Canvas 2D for dense marks
       ->  WebGL2           large point clouds, networks, and 3D
        |
        v
Chart (browser runtime): scheduler, pointer and keyboard, tooltip,
legend, zoom, sync, row selections, layout controls
```

The model never touches the DOM, so the same code produces server-rendered
SVG and browser charts. Text measurement is injected: the browser measures
with a canvas, static rendering with Helvetica metrics (an even 0.6 em per
glyph for monospace fonts) padded by 10%, or with supplied fonts.

Static SVG titles reuse the keyboard's single-item inspection for every
mark whose items they cover (`render/titles.ts`); their invisible targets
and 5,000-target budget belong to static export. Bars, points, and line
and area observations keep targets of their own; cells (heatmaps', 2D
bins', hexagons', contour bands' regions and levels' lines) are traced as
drawn (`render/cell-targets.ts`); layout items take their outlines where
those are what they paint, and a network's what its layout says each
node and link paints (`LayoutResult.paints`, `render/layout-targets.ts`);
map layers give each point's symbol and each region's full projected path
with its geometry, preserving drawing order, holes, and multipolygons;
statistical marks drawing an item in several shapes (waterfalls, candles,
error bars, rugs, segments, histograms, box, boxen, and violin plots) are
read from picking's drawn records (`render/item-targets.ts`), each
primitive's item named by `partOf`, its pieces joined into one target per
item unless paint between them overlaps. 3D marks and custom marks are
refused. An SVG's `report: "items"` reads picking's drawn records to list
the key, rows, and box of each item a click can name, and names panel/marks
it cannot list, or that pass its item and row-reference budgets, in
`unlisted`, with a reason.

## Spec and API

`ChartSpec` (`src/spec/spec.ts`) is plain JSON: field names, constants,
formats, field displays, and expression trees; no functions or typed arrays.

- **Marks carry their implementation.** `line(table, options)` returns a
  `ChartMark` whose `spec` is a frozen copy of what built it, since the
  mark's caches depend on it; charts change by taking new marks. An
  update's mark that equals the one in its place (by `id`, else by order)
  gives way to it, and one that differs only in looks (`LOOKS` in
  `marks/data-options.ts`: colors, widths, opacities, tooltips) takes over
  the bins, boxes, contours, orders, and links it worked out
  (`Mark.inherit`), so recoloring reads no data again. A mark some chart
  already draws takes over nothing: that chart reads what it worked out.
  What is kept hangs on the marks and goes with them. Mark implementations are attached to mark objects rather than looked up in a
  registry, so unused mark types are tree shaken away.
- **Typed fields.** Field options are typed from the table's schema:
  numeric encodings accept number or time fields, positions also take
  categories, and `series` only categories. Options whose forms exclude
  each other (an area's `y` or `y1` and `y2`) are unions kept apart in mark
  options and specs alike, and marks refuse mixed forms from untyped
  callers. Tables built with `new Table` rather than `table()` have no
  inferred schema, so marks check fields at runtime.
- **Unknown options and values of the wrong kind are refused**, against
  lists written from the public functions' parameter types by
  `scripts/generate-option-keys.mjs`, in two steps. Each name is listed with
  the kinds of values its type takes (`domain:lsnz`: a list of text,
  numbers, or null; `src/options/kinds.ts`); which text or which numbers, the
  code that reads the option checks. Each function taking options (marks,
  guides, `createChart`, `update`, static exports, grids and their models)
  checks their names and kinds on entry, synchronously, against one
  space-separated string per function (`src/options/names.ts`,
  `grid-names.ts`, checked by `src/options/refuse.ts`, which also words every
  refusal). Names other libraries use are answered with Herceg's
  (`closest.ts`; an axis' settings and plain values, in the full check's
  `elsewhere.ts`).
  What options hold is checked by the full check (`src/options/check.ts`,
  with `keys.ts`, `misfit.ts`, and for `messages`, `messages.ts`): at any depth, by form (a calendar
  heatmap takes no `x`; a guide of `type: "axis"` takes an axis' options),
  with records by any name (`scales`) checked by what each holds, and
  settings given as `undefined` inside options left alone (adapters
  compare settings without them, and could not take them back). What is
  not a plain object (tables, built marks, compiled fields, functions) is
  taken as given. Mark functions keep a copy of their options (`origins`)
  for the chart they are given to, which checks them with its own. Static
  exports import the full check; a mounted chart loads it after its first
  frame, as the interaction controller, and checks then what it took
  before, reporting a refusal as it reports options refused when it was
  made (`onError`, in its place, `ready`); options the model failed on
  without a refusal of its own are checked too, which says why. From then on
  `update` checks at every depth at once, keeping the chart on a refusal. The full check
  imports nothing of the chart's code (it is handed `REFUSAL`), so that it
  stays a chunk of its own. The adapters' `<Chart>` split their props into
  chart options and the element's attributes (`src/options/host.ts`) the
  same way in React, Vue, and Svelte.
- **Loading specs** (`herceg/spec`, a separate entry so TypeScript
  applications do not bundle it). The validator checks structure,
  enumerations, finite numbers, field references, and column payloads,
  with errors shaped `location: problem; correction`; its checks are typed
  against the spec's types, so a property without a check fails to
  compile. Binary columns become typed-array views of the delivered bytes,
  copied only when misaligned. A table may name its `origin`, the table it
  was computed from, so its values keep that table's colors.
- **One spelling of each value.** `dash` is a pixel array or one of
  `"-"`, `"--"`, `":"`, `"-."`, resolved with matplotlib's default patterns
  and the final stroke width, so SVG, Canvas, and PDF agree.
- **JSON Schema.** `spec.schema.json` is generated from the spec's types
  by `scripts/generate-spec-schema.mjs`, through TypeScript's checker:
  doc comments give descriptions, tags (`@default`, `@minimum`,
  `@integer`, ...) defaults and bounds, and unions of object forms become
  `anyOf` of closed objects. Agreement tests hold it to the validator;
  what a JSON Schema cannot say (field kinds, references, cross-option
  rules) stays the validator's and is listed in the schema's description
  ([Export](guide/export.md#schema-and-capabilities-for-editors)).
- **Version.** Specs carry `version: 1` (`SPEC_VERSION`), what a spec
  without one means; the validator checks it first, so every way in
  (`validateSpec`, `loadSpec`, static exports, `herceg/web` before it picks
  code) refuses a later version whatever `unknown` says, with code
  `unsupported` and a message naming the version the spec needs and this
  release (`VERSION`). A spec may name its writer (`generator`, which
  Python's `to_spec()` writes) for that message, and its editor's schema
  (`$schema`); the loader drops both, and options given in code have
  neither. Snapshots carry the exact release (`release`), and
  `capabilities.json` its structure's `formatVersion`. What each format
  promises across releases is in [Compatibility](compatibility.md).
- **Contracts** keep the spec, the mark functions, the adapters, and
  Python in step ([Contributing](contributing.md#contracts)).

Legends beside the whole chart may take at most `maxShare`, the chart's own
above or below the plots two thirds unless it says otherwise: the existing
full measurement, gap, and offset are compared with the chart's remaining height
(top/bottom) or width (left/right) before adding the legend's track. Overflow
drops drawing and track together without changing series visibility, external
legend controls, or claims on the automatic legend's entries; equality fits.
This policy adds no text measurement pass and excludes explicit `room`, panel
scope, panels' and insets' own legends, and inside placement.

## Subsystems

| Page | Covers |
| --- | --- |
| [Data](architecture/data.md) | Tables and columns, the change journal, memory amplification, series rows and stacks, derived tables, row views and selections, row groups, row totals, pivots, contributors, level of detail |
| [Marks](architecture/marks.md) | Series keys, identity and color, encodings and channels, band axes, bars, heatmaps, contours, annotations, custom marks, layout marks, networks, maps, 3D |
| [Rendering](architecture/rendering.md) | Drawings, renderers and how one is chosen, browser layers, paint order and picking, points and GPU clouds, rasters, scheduling, animation |
| [Layout](architecture/layout.md) | Scale instances, positions, chart layout, guides, legends, facets and subplots, insets, two y axes, text, themes and styles, time breaks, the range navigator |
| [Interaction](architecture/interaction.md) | Inspection, picking, the lazy interaction controller, bindings, views and limits, brushes, sync, tooltips, pins, rule drags, and what a click does, anchors, layout controls, selected rows, accessibility, the chart handle, errors |
| [Export](architecture/export.md) | The export plan, static SVG, images, PDF, fonts and text admission, server snapshots, web payloads and fragments |
| [Grids](architecture/grids.md) | Grid models, columns, grouped rows, pivots, headings and the totals row, selection, the virtualized DOM grid and its events, remote grids, export and copy |
| [Packages](architecture/packages.md) | Package layout, the React, Vue, and Svelte adapters, the Python package's live charts and Streamlit, the DOM-free core |
