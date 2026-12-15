# What each mark supports

Which shared behaviors each mark takes part in. Marks along x and y axes
take part in everything; layout marks in less. ✓ supported, ◐ partly (see
the notes), — not yet (refused with an error; for omissions, reported as
`unreported`), · not applicable.

For every option by surface (TypeScript, spec, Python, adapters, notebook
widget, Streamlit, web pages), with the tests that prove each cell, see
the generated [capability matrix](../capabilities.md).

| Marks | Facets | Subplots | Insets | Panel scales | Right axis | Zoom and pan | Brushes | Synced selection | Selected rows | Highlight | Legend toggle | Series from color | Colors by identity | Tooltip and keyboard | Tooltip fields | Value animation | Omissions counted |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| line, area, bar (including normalized stacks and area stream offsets) | ✓ | ✓ | ✓ | ✓ | ◐ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ◐ | ✓ |
| point | ◐ | ✓ | ✓ | ✓ | ◐ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| histogram | ✓ | ✓ | ✓ | ✓ | ◐ | ✓ | ✓ | ✓ | ◐ | ✓ | ✓ | ✓ | ✓ | ◐ | · | ✓ | ✓ |
| boxplot, boxen, violin | ✓ | ✓ | ✓ | ✓ | ◐ | ✓ | ✓ | ✓ | ◐ | ✓ | ✓ | ✓ | ✓ | ◐ | · | — | ✓ |
| rug | ✓ | ✓ | ✓ | ✓ | — | ✓ | ✓ | ✓ | ◐ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | — | ✓ |
| errorbar, candlestick | ✓ | ✓ | ✓ | ✓ | ◐ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ◐ | ◐ | ✓ | ✓ | ✓ | ✓ |
| waterfall | ✓ | ✓ | ✓ | ✓ | ◐ | ✓ | ✓ | ✓ | ✓ | ✓ | · | · | · | ✓ | ✓ | ✓ | ✓ |
| segment | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | — |
| dendrogram | ◐ | ✓ | ✓ | ✓ | · | ✓ | ✓ | ✓ | — | · | · | · | · | · | · | — | — |
| heatmap | ✓ | ✓ | ✓ | ✓ | · | ✓ | ✓ | ✓ | ◐ | ✓ | · | · | · | ✓ | ✓ | ✓ | ✓ |
| 2D histogram | ✓ | ✓ | ✓ | ✓ | · | ✓ | ✓ | ✓ | ◐ | ✓ | · | · | · | ✓ | · | ✓ | ✓ |
| hexbin | ✓ | ✓ | ✓ | ✓ | · | ✓ | ✓ | ✓ | ◐ | ✓ | · | · | · | ✓ | · | — | ✓ |
| contour | ✓ | ✓ | ✓ | ✓ | · | ✓ | ✓ | ✓ | ◐ | · | · | · | · | ✓ | · | — | — |
| rule, region, text | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | — | · | · | · | · | ◐ | · | ✓ | — |
| custom | ◐ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | — | ◐ | · | ✓ | ◐ | ◐ | ◐ | — |
| pie | ✓ | ✓ | ✓ | · | · | — | — | — | ✓ | ✓ | ✓ | · | ✓ | ✓ | ◐ | ✓ | ✓ |
| treemap, sunburst | ✓ | ✓ | ✓ | · | · | drilling | — | — | ✓ | ✓ | ✓ | · | ✓ | ✓ | ◐ | ◐ | ✓ |
| radar | ✓ | ✓ | ✓ | · | · | — | — | — | — | — | ✓ | · | ✓ | ✓ | ✓ | — | ✓ |
| funnel | ✓ | ✓ | ✓ | · | · | — | — | — | ✓ | ✓ | ✓ | · | ✓ | ✓ | ◐ | — | ✓ |
| sankey | ✓ | ✓ | ✓ | · | · | — | — | — | ✓ | ✓ | · | · | ◐ | ✓ | ◐ | — | ✓ |
| gauge | ✓ | ✓ | ✓ | · | · | — | — | — | — | — | · | · | · | ✓ | ✓ | ✓ | — |
| graph (force, circular, layered) | ✓ | ✓ | ✓ | · | · | ✓ | ◐ | — | ✓ | ✓ | ◐ | · | ✓ | ✓ | — | — | — |
| geoshape, geopoint | ✓ | ✓ | ✓ | · | · | ✓ | ◐ | — | ✓ | ✓ | ✓ | ◐ | ✓ | ✓ | ✓ | — | ✓ |
| point3d, line3d | — | ✓ | ✓ | · | · | turning | — | — | — | — | ✓ | ◐ | ✓ | ✓ | ✓ | — | — |
| surface | — | ✓ | ✓ | · | · | turning | — | — | — | — | · | · | · | ✓ | ✓ | — | — |


## Notes

- **Every mark** draws in SVG, Canvas, static SVG, PDF, and server
  snapshots, in insets, and in web page fragments; large point series,
  large networks, and 3D charts also draw with WebGL. Every mark has a React, Vue, and Svelte
  component, and every mark but `custom` (JavaScript only) a Python
  builder. SVG and server snapshots omit [characters XML 1.0
  forbids](export.md#exporting-a-chart) from displayed text for every mark.
- **Items of an SVG export** (`report: "items"`) list lines, areas, bars,
  points, histograms, 2D histograms, hexbins, box plots, heatmaps, pies,
  funnels, treemaps, sunbursts, Sankey diagrams, and networks; other marks,
  bars crowded into columns, pixel-sampled points, and GPU point clouds
  are named in `unlisted` with a reason while the other marks stay listed.
  Annotations list none and have no `unlisted` entry. [Export](export.md#what-an-svg-export-drew)
- **Facets.** Custom marks without series repeat in every panel instead
  of splitting; dendrograms repeat
  (`facet: "repeat"`); 3D facets are refused (use subplots).
  [Layout](layout.md)
- **Beside layout marks.** Rules, regions, text, and custom marks share a
  layout mark's chart, facet panels, or subplot when placed by its items
  (pies, funnels, treemaps, sunbursts) or in pixels; other marks are
  refused there. [Hierarchy](hierarchy-and-flow.md#marks-beside-layout-marks)
- **Right axis.** Marks placed along y (horizontal bars, box plots, boxen,
  violins, histograms, error bars, points on a category y, lines and areas
  along y, rugs along y, waterfalls along y) stay on the left.
  [Axes](axes-and-legends.md#a-second-y-axis)
- **Zoom and pan** work on number and time axes in every panel and inset.
  Banded axes do not zoom. Maps and networks pan and zoom their plane;
  trees drill; 3D charts turn. [Interaction](interaction.md#pan-zoom-and-brush)
- **Brushes** on maps and networks are lassos. Summaries are brushed along
  their bins or categories, and lassos select none of their rows.
- **Selected rows and highlight.** Histograms, box plots, boxen, violins,
  heatmaps, 2D histograms, and hexagonal bins highlight the selected
  share; contours
  select by brush only and draw as they are; annotations of a table and
  dendrograms select no rows; gauges, radars, and 3D charts refuse a
  binding. A chart of groups, totals, or a derived table bound to its
  source's store through `lineage` highlights the rows behind its items on
  bars, points, lines, areas, rugs, error bars, and layout marks. The
  summaries above and candlesticks highlight through it only a derived
  table each of whose rows is one of the source's (a filter's, a sort's, a
  calculation's), contours take such a binding and draw as they are, and
  all of them refuse one over groups and aggregates.
  [Selected rows](interaction.md#selected-rows),
  [Groups highlighting their rows](data.md#groups-highlighting-their-rows)
- **Series from color.** A category `color` names series on lines, areas,
  bars, points, histograms, box plots, boxen, violins, error bars, rugs,
  segments, map points, and 3D points; candlesticks color by rise and fall,
  waterfalls by direction (their key explains the colors and hides
  nothing), and `line3d` takes `series` only. [Styling](styling.md#colors)
- **Colors by identity.** A field's value has one color and legend entry
  in every mark and panel, layout marks' items included, and a funnel's
  stages with `color` (without it, a funnel is one color and lists no
  legend). Sankey nodes take a declared `scales.color` by name but list no
  legend entries; candlesticks color by rise and fall.
  [Styling](styling.md#colors-follow-what-series-stand-for)
- **Color ramps.** Heatmaps (calendars too), 2D histograms, hexagonal
  bins, contours, points, map regions and points, 3D points, and surfaces
  colored by a number take `colors`, `colorDomain`, `colorMidpoint`, and
  `colorType: "log"`; a log ramp draws what is above zero, and heatmaps,
  hexagonal bins, and points count the rest as omissions.
  [Styling](styling.md#continuous-color)
- **Tooltip and keyboard.** Summaries on log axes have no stop for groups
  whose median is not positive; annotations are read in the chart's
  summary; custom marks through their series. Charts of items alone refuse
  the axis inspection modes. [Accessibility](accessibility.md#keyboard)
- **Tooltip fields** show more of the row a point or item is; items
  summing several rows (pie slices of several rows, inner tree nodes) show
  none, and networks take none. Tooltip `content`, the row written as one
  line of parts, and `heading`, parts heading a tooltip of one point, are
  taken wherever fields are. [Tooltips](interaction.md#tooltips)
- **Omissions counted.** Marks with ✓ count the rows and observations they
  could not draw, which `getOmissions()`, exports' reports,
  `omissions(options)`, the description, and the omission caption say; the others report
  `unreported: true` instead, an empty list that promises nothing; rules,
  regions, and text of constants leave nothing out. Histograms do not count
  values outside bins given, nor maps what lies out of view. Bars drawn in columns
  where positions crowd leave nothing out either: each row's bar is in its
  lane's range, and read there. [What charts leave out](data.md#what-charts-leave-out),
  [crowded bars](marks.md#bars)
- **Missing categories.** Every mark that places or groups rows by a
  category field gives rows missing its value a place of their own where
  a field display includes the missing category: a band, a series, a
  slice, a stage, a spoke, a Sankey node, a tree node, a network's node
  group, or a map point's series, keyed by null. Ids, a network's link ends, and a tree's parents
  are structure, not categories, and take none.
  [Missing categories](fields.md#missing-categories)
- **Dragging.** Rules at a number or a time drag (`drag: true`); rules of
  a table's rows, rules placed by shares or pixels, regions, and text do
  not. Network nodes drag with `interaction.drag`.
  [Dragging rules](interaction.md#dragging-rules)
- **Value animation.** Lines and areas move when no labels follow them and
  their rows stay; areas along y show changes at once. Sunbursts move
  their sectors and drills; treemaps refuse value animation. Custom marks
  move the fields they declare (`x`, `y`, and those `encode` reads); what
  else `draw` reads shows at once. Segments move their ends, widths,
  colors, and opacities. Bars in columns move their lanes' ranges where
  both scenes draw the same columns, and show at once otherwise.
  [Animation](interaction.md#animation)
- **Everywhere.** Marks on the chart's scales take `clip`, `zIndex`
  ([Paint order](styling.md#paint-order)), and `legend: false`; lines,
  rules, and custom shapes take the four dash strings; lines, areas, bars,
  points, and error bars take coordinates for their places
  ([Marks](marks.md)).
