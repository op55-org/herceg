# Rendering architecture

How scenes become pixels or markup, how frames are scheduled, and how
changes animate. For choosing a renderer as a user, see
[Large data](../guide/large-data.md).

- [Drawings](#drawings)
- [Renderers](#renderers)
- [Choosing a renderer](#choosing-a-renderer)
- [Layers in the browser](#layers-in-the-browser)
- [Paint order and picking](#paint-order-and-picking)
- [Points](#points)
- [Heatmap rasters](#heatmap-rasters)
- [Continuous and categorical color](#continuous-and-categorical-color)
- [Scheduling](#scheduling)
- [Animated views](#animated-views)
- [Animated values](#animated-values)

## Drawings

Geometry carries its drawing (`Drawing` in `scene/scene.ts`,
implementations in `src/draw/`): its SVG markup, optionally the same output
as a few SVG elements with attributes, its size (for choosing a renderer),
and its canvas painter. The mark that emits the geometry attaches the
drawing, so:

- the SVG and Canvas renderers know no geometry kinds;
- a bundle contains drawing code only for the marks it imports (a line
  chart carries no bar, point, raster, or text drawing);
- each geometry type is checked against its drawing's type at compile time
  (the `Geometry` base type renderers hold erases the pairing).

Guide drawings (rules, text, labels) are not cut to the plot unless their
mark says so (`defaultClip: false`). A drawing without a canvas painter
keeps its chart's scene in SVG, where everything paints in order. PDF is
the exception that switches on geometry kinds (see
[PDF](export.md#pdf)).

## Renderers

| Renderer | Output | Notes |
| --- | --- | --- |
| `renderSvg` | A standalone SVG document | Server, export, tests. |
| `SvgLayer` | Retained SVG DOM | Keeps each geometry's nodes by key. Drawings that describe themselves as elements (lines, areas, bars, opaque points, rasters) update attribute by attribute, several times cheaper than reparsing; others (translucent points, rules, text) are a group rewritten when its markup hash changes. The grid and guides stay in place while their markup is unchanged. When a moving axis changes only text x positions and tick paths, the layer can update those attributes in place too. Bars and points are one `path` per series. |
| `paintCanvas` | Canvas 2D at the device pixel ratio | Point drawings hand clouds, and 3D faces their batches, to the WebGL painter when loaded. |
| `renderPdf` | A PDF page or document | See [PDF](export.md#pdf). |

Browser-specific choices in the SVG layer and canvas:

- Panels' grid lines and geometry take no pointer events; the chart finds
  what the pointer is over itself.
- A plot of one rectangle is cut by a `path()` shape in the view box, not a
  clip path. Firefox otherwise tests the pointer against stroked outlines on
  every move and recomputes clipped stroke bounds on every DOM change (a few
  milliseconds for a line of 3,000 points). Plots with insets over them use
  clip paths, as static SVG does.
- Firefox stops accelerating a canvas whose frames are mostly paths it has
  not drawn before and rasterizes it on the main thread, which makes a
  streamed tick of 15 lines of 3,000 points about four times slower. Since
  Firefox counts a solid fill as an ordinary draw, each frame there ends
  with two transparent 1-pixel fills per path painted.
- Chrome closes a canvas subpath in time that grows with the whole path:
  one path of 40,000 closed rings takes 5 s to build, of open ones 4 ms.
  Fills close subpaths themselves, so what is only filled is traced
  open: polygons without a border, opaque point symbols, line markers
  without a ring, rounded bars whose path no outline strokes, areas
  (violins too), and the sectors of pies, donuts, and sunbursts (10,000
  of a color in 2 ms, where closed subpaths take 0.2 s). Bordered
  polygon shapes and ringed line markers (circles aside, which are arcs
  and never closed) are traced in closed paths of 25 rings joined by
  `addPath`, which fill and stroke as one path would
  (`draw/polygons.ts`). Both paint the pixels of one path of closed
  subpaths in Chrome, Firefox, and WebKit
  (`test/browser/polygon-paths.test.ts`). The bands of a 1000² noise
  field at 10 levels (1.6 million rings) paint in 0.4 s in Chrome
  bordered and 0.16 s filled only, and 40,000 ringed triangle markers in
  7 ms, where one closed path takes 1.6 s. Firefox and WebKit close
  subpaths at no such cost, and there bordered shapes' joined paths cost
  more than one path: 2.8 s against 2.6 in Firefox, 2.5 against 1.9 in
  WebKit. Rounded bars with an outline close each bar's subpath in one
  path, so 40,000 of them take 3.5 s in Chrome (10,000: 0.23 s). SVG
  path data and PDF content streams have no such cost.
- Chrome paints nothing of a path of over 16 MiB, on a canvas or in SVG,
  and reports no error: about 180,000 circles, 450,000 rectangles, 930,000
  segments, or a line of 1.86 million points. Firefox paints a path of more
  than about 4,000 points in time that grows with the square of its runs: a
  line in 3,000 took 120 ms a frame. `render/large.ts`, loaded with the
  first mark that may be so long (`isLong` in `render/canvas.ts`), keeps the
  path such a mark's drawing traces in pieces. Until it has loaded, the
  mark is painted as one path, and then again:
  - Opaque strokes are drawn piece by piece, cut between runs, or inside a
    solid run where a join hides it. Translucent ones, whose overlaps would
    show, are drawn opaque on a canvas of their own that is copied over at
    their opacity (in Firefox, as one path).
  - A fill would show its cuts, so one Chrome cannot paint is drawn whole on
    a canvas in the page's own memory (`willReadFrequently`), which has no
    longest path, and copied over. Strokes there take minutes. In Firefox
    areas are cut every 100 runs or more, where no pixel holds part of both
    sides, or not at all.
  - Opaque dots and line markers too many for a path are drawn in as few as
    hold them (`draw/point.ts`, `marks/features/markers.ts`): on a canvas in
    memory they take ten times longer.
- A million error bars are three million segments, over some thousands of
  columns of pixels. Past 200,000 segments of a mark in Chrome, and 15,000 in
  other browsers, a canvas strokes only those that show, and those that meet
  as one; and past 2,000 rules in a panel, only those no later one hides
  (`render/covered.ts`, loaded with `render/large.ts`; until then, or where
  it does not load, all are painted). Places within half a device pixel count as one, so edges differ
  by less than that. Joining may take a fourth of the canvas' own memory
  while it runs (as much as the canvas at one device pixel to a CSS pixel),
  and is left on canvases where that is over 32 MB. Only opaque rules of the
  same color, at least as wide and long, hide others, solid or dashed alike. The geometry stays whole for picking, SVG, PDF, and images.
- Without a GPU, Chrome and Firefox stroke a line in time that grows with
  the square of its edges crossing a row of pixels: a million noisy points,
  some 6,000 after level of detail, took Chrome 49 ms a frame. So an opaque,
  solid line of over 1,000 points is stroked anew after every 16,384 pixels
  up and down (`traceLine` in `draw/line.ts`), which takes 13. It must go on
  in x, by more than its width a piece: the soft edges of strokes one over
  the other add up and make a line drawn back over itself thicker. Round ends
  cover the cuts, but for the partly covered pixels at a line's edge, where
  both pieces add up: by a quarter of the color or so in a few pixels of a
  steep line. Smooth lines go less far and stay one path. The pieces of
  `render/large.ts` are another matter: it loads for paths browsers fail
  to draw, however flat, and draws through `Path2D` objects. With a GPU
  the cuts cost nothing measurable, and no browser says cheaply whether it
  has one, so they are made everywhere.
- PDFium, which Chrome shows PDFs with, draws a path until it has crossed
  some 4 million pixels and leaves out the rest: at the size of a window,
  error bars past the 45,000th. PDFs hold opaque strokes in paths of 1,000
  subpaths and, for solid lines, 20,000 points. `renderToSVG` and PNG
  exports cut opaque strokes' paths longer than Chrome's limit
  (`render/long-strokes.ts`). Fills and translucent strokes stay one path in
  both.
- Canvases take seconds to fill a path of bars that lie over one another by
  the thousand (a fixed `width`, or many rows a category), and Chrome leaves
  holes where 256 overlap. From 5,000 bars of a series, a canvas fills only
  the longest at each place, to 1/8 of a device pixel and 1/16 of a bar's
  thickness, on each side of zero (`draw/rect.ts`): the others are behind it.
  Pointers, selections, tables, and SVG have them all. Wide bars that overlap
  from 256 places still get holes. Outlines show every bar, so outlined bars
  are all drawn, and stay slow by the hundred thousand.
- Each shape of a custom mark or a segment is a path of its own, which takes
  as long to write and paint off screen as on it. One wholly past the
  chart's box, further than a pointer reaches, is left out of a canvas and of
  the pointer's grid, and its path data is written when something reads it,
  as SVG, PDF, anchors, and lassos do (`PathShape.unseen`). The plot's clip
  does not decide it: strokes of marks drawn later may widen that. Paths a
  custom mark writes itself (`path`) are always painted: only they say where
  they go.
- resvg, which draws Python's images, fills a path in time that grows with
  the square of its shapes: 10,000 categories' bars took it 11 s at 384 dpi.
  Python's images draw opaque fills of 200 bars or more in paths of 100 or
  more (`python/js/cut-fills.ts`). Edges of two paths in one pixel would
  show, so a path ends only between two bars where a pixel of the image
  ends, which draws the same picture. Bars that overlap (stacks over crowded
  times), translucent ones, and outlined ones stay one path, and so do all
  fills in SVG and PDF: browsers draw dense bars less exactly in short paths.

## Choosing a renderer

`renderer: "auto"` (the default) uses SVG until a scene has more than 4,000
drawn points (line vertices, bars, points, or heatmap cells, after level of
detail, and labels, texts, and rules, one each) and returns to SVG below 2,000; the gap prevents flapping while data
streams. SVG keeps small charts crisp, accessible, and free of canvas
backing stores, which dominate memory for many small charts. The count
depends on width, device pixel ratio, data shape, and series count: a dense
line at 800 px is under the threshold at DPR 1 and over it at DPR 2. The
thresholds have not been tuned with benchmarks. A label or a rule is an SVG
element or two of its own, which a canvas redraws faster from a few hundred
up; it still counts as one, because the browser finds, selects, and copies
only text in SVG. A heatmap's cell is an SVG element too, and its markup is
written again with its color: 2,500 cells taking new values cost Chrome
7.7 ms of CPU a frame in SVG and 1.1 ms on a canvas. So a cell counts as four points
where the marks hold no text (`weightOf` in `dom/chart.ts`).

The GPU is not a `renderer` value: point clouds and large 3D charts go to a
WebGL2 painter by size, inside Canvas or automatic rendering (see
[Points](#points) and [3D on the GPU](marks.md#3d-on-the-gpu)).

## Layers in the browser

Bottom to top: an optional canvas for marks; the SVG layer (grid and marks
when not on canvas, guides, axes, title); the pointer overlay, an `<svg>`
of its own; the HTML legend; anchors (`z-index: 1`); the tooltip; visually
hidden text for assistive technology. Both SVGs are `aria-hidden`, of the
chart's size and coordinates, and the overlay takes no pointer input, so
the pointer reaches the chart's element through it and anchors and
controls over it.

- **What a hover repaints.** Pointer and keyboard feedback (crosshairs, the
  points read, the item outline, the keyboard's ring, the brush, controls'
  outlines) draws in the overlay, and the tooltip in its box; a hover
  writes no node of the data's SVG. A browser repaints the SVG whose
  content changed, so the overlay is apart from the marks: in Chrome, a
  hover over 4,000 SVG paths paints 0.08 ms a move (0.2 ms with the CPU
  idle), where an overlay inside the data's SVG would paint every path
  again, 0.3-0.4 ms (2 ms idle).
- **What a hover rasterizes.** In one layer, the browser would still
  rasterize the marks around whatever moved: without a GPU, 4 ms a move
  over four SVG lines of 990 points. So while a mouse or pen is over a
  chart whose marks are SVG, the group of what the pointer draws is a
  compositing layer of its own (`will-change: opacity`), and the same move
  takes under 1 ms. Only that group, not the overlay: the overlay's box
  covers the legend, whose text would lose its subpixel edges in a layer
  over it. Only the chart under the pointer, as a layer holds pixels: with
  one for every chart sharing a cursor, Chrome's GPU process held 18 MB
  more for 10 charts, and 285 MB more for 100. In a rotated parent, Chrome
  draws the tooltip's text a little softer meanwhile.
- The overlay is made the first time something draws there (a cursor, a
  selection, a lasso), right after the data's SVG, and kept until the chart
  goes: a chart nothing draws over has none, which saves about 3.4 KB of
  heap a chart. Selections paint under the pointer's feedback. Server
  snapshots, written before any input, have none either. The clip paths
  the overlay draws through (around insets, and the brush's to its plots)
  are its own, so nothing in it refers into the data's SVG.
- Scheduled frames read no layout (which would force layout of the previous
  frame's DOM writes). The container is measured when a `ResizeObserver`
  reports a change, for the first frame (not at all when `width` and
  `height` are both given), and on explicit `render()` and `toSVG()`. A
  report of a container without a box (in a hidden tab) redraws nothing:
  the chart keeps its drawing, and what changed meanwhile, its size too, is
  drawn once it shows again.
- Legend entries are rewritten only when what they show changes, and the
  assistive data summary only when data or options change, not on zoom.
- **Text on the canvas.** A chart on a canvas draws its labels and text
  marks there with `fillText` (axes and titles stay SVG). No engine keeps
  more of that text than of the same text in SVG, and what each keeps is
  bounded however long labels keep changing. So the chart keeps one canvas
  for its whole life (unlike the [measuring canvas](layout.md#text)):
  - Chrome's 2D context keeps about 1.7 KB of shaping for each string of
    its largest frames until the canvas goes. A frame of 5,000 strings
    keeps 8 MB, where SVG keeps 18 MB for 5,000 `text` elements. Neither
    `reset()`, a new size, nor clearing frees it sooner. Strings that
    change from frame to frame do not add up: 300 frames of 500 new labels
    each keep 1.7 MB. A canvas bar chart race writing 12 new labels a
    frame (88,000 in 2 minutes), and a streaming line labelling its last
    value, keep the same Blink heap (under 2.5 MB), JS heap, and process
    memory as their SVG versions.
  - Firefox keeps shaped words per font for canvas and SVG text alike.
    The cache is bounded, and Gecko ages entries out of it.
  - WebKit keeps nothing that grows.

## Paint order and picking

Every renderer paints a panel in one order (`scene/paint.ts`): its grid
batches (`GridBatch`, one per axis, at `grid: { zIndex }`, -1 by default)
and its geometry (at its mark's `zIndex`, 0 by default), lower first, ties
as listed, grid before geometry. The order is local to the panel, like a CSS
stacking context, and separate from clipping and from the logical order
the keyboard, descriptions, and tooltips keep.

- A mark's own labels (bar labels, line and area series labels, and their
  leaders: geometry marked `attached`) paint at the higher of their mark's
  `zIndex` and the panel's highest grid `zIndex`. The plan
  (`guides/paint.ts`) raises their geometry's `zIndex` as it orders the
  panel, so picking, which reads the same `zIndex`, finds them where they
  paint. Text marks keep their own.
- A panel has a paint plan (`Panel.paint`) only where `zIndex` values
  reorder it. Charts that give a `zIndex` load the plan with the guide
  compiler, so a line chart's first chunk carries only the shared walk
  (`eachPainted`).
- Panels paint one after another, each with its background and then its
  plan, so insets paint over their parents. The chart background is under
  every panel; plot borders, axes, and the pointer overlay are over all.
- Rules, text, and labels have canvas painters, so a canvas paints the plan
  on one plane without a second backing store for annotations.

**Picking takes the nearest target above the first fill under the
pointer.** The picker ([Interaction](interaction.md#picking)) visits the
frame's records in paint order, the last painted first, and the inspection's `"nearest"`
mode visits marks in paint order and series in theirs; of equally near
points, the one painted last wins (opaque points paint color by color; `Mark.paintsOver` says which
paints over the other). Targets within a thousandth of a pixel of the
nearest count as equally near (`model/nearest.ts`), since points and
strokes are placed in 32-bit floats; observations read along an axis tie
in proportion to their distance instead ([Interaction](interaction.md)).
Where the pointer is inside several
strokes, the one whose centre line is nearest is picked before paint order
decides. With a selection highlighted, its
rows paint over the rest and win ties: a line mark's selected parts over
every series' dimmed ones, as marks of a glyph per row draw theirs
(`litOverSeries`); an area's over its own layer, a stack keeping its
order. A line drawn whole and dimmed with copies of its selected values
over it (x not ascending) moves with them, since a translucent copy
shows its color only straight over its own dimmed line. Overlapping bars are clicked as they
paint: by series, look by look, then by row.

## Points

Points are drawn per series into a packed coordinate buffer.

- **Opaque points** (a hex, `rgb()`, `hsl()`, or named fill at
  `fillOpacity` 1) fill as one path per series, or on canvases as few as Chrome can
  paint; translucent ones fill one by one so overlaps darken.
- **Exports of 2,000 or more opaque points** (`renderSvg` and `renderPdf`;
  the live SVG layer and snapshots keep one path per color) are written in
  paths of 50 points. WebKit, and macOS showing PDFs, fill a path in time
  that grows with the square of its subpaths: 10,000 circles in one took
  Safari's engine 3 to 5 s. Circles are lines with round caps, a dot each,
  in a fifth of the bytes of arcs, those of one color and radius in one
  place (to a tenth of a pixel) once (`dotRuns`, `draw/point.ts`). Such a
  line has no length in SVG and is 0.01 px long in PDF, where PDFium draws
  lines of no length a pixel too wide. Dots keep to one path where a
  drawing fades them together, as paths over each other would show. resvg,
  which draws Python's images, has no such trouble and a cost per path, so
  for it (`SvgContext.longPaths`) points stay one path per color, dots from
  50,000 on.
- **`sampling: "pixel"`**, above 4,096 points per series, draws opaque
  points whose centers share a device pixel once, through a reusable
  occupancy buffer.
- **Picking** uses a uniform grid index over the points drawn in the
  plot (two `Uint32Array`s), built on the first pointer query after a
  frame, per chart. Under a resting pointer, a streaming cloud's next
  frames go on using it (`marks/point-index.ts`): moved axes only shift
  and stretch where its points were, so the pointer is looked up where
  it was among them, a hundredth of a pixel past the limit for their
  rounding, and what is found is measured as the frame draws it, in
  32-bit floats. Rows come since are read one by one. Once those come
  and gone pass 4,096 or a 32nd of the rows, or an axis stretches places
  more than twice, a new index is built; so it is once the scales of sizes,
  colors, or opacities change, for points of several shapes or in bands,
  and for views that moved to points the grid left out. It goes with the
  first frame no pointer asked.
- **Domains** leave room for the radius: after rounding to nice values, the
  domain widens by the radius in pixels, and ticks are chosen in the
  rounded domain (choosing in the widened one could take a coarser step).
- **Points on category axes** sit at their bands' centers, moved from there
  by `dodge` and `jitter`.
- **Encoded points** fill per-point arrays beside their coordinates: radii
  (`Float32Array`), color lookup indexes and symbol codes (bytes), and
  opacities. Opaque encoded points draw one path per color after a counting
  sort by color index. Symbols are polygons with the area of the circle of
  the same radius. Points without encodings keep the single-style fast
  paths.

### GPU point clouds

Point series of more than 10,000 visible points, a mark's series that have
them together, with 200 each or more on average (fewer are not worth a draw
of their own), and maps' layers of more than 10,000 points, are drawn by the
GPU in the browser (`CLOUD_POINTS`: more than value transitions move). The
mark emits a **point cloud** instead of
pixel coordinates: references to its source columns, the axis mappings (a
map's points are columns of its projected plane), the table version, and its
points' looks.

- **Looks** (`CloudLooks`) are what points have of their own: functions of a
  row giving its radius, its shape, its color in a palette, and its opacity,
  under a key naming their scales. A canvas fallback (`placeCloud`) reads
  them as the painter does. An outline is the geometry's, one for all, drawn
  with its point.
- **Places** (`PointCloud.places`) are where rows in bands are: a function of
  a row giving its band's index, and how far jitter puts it from there, in
  steps between bands. That is the same at every size, and dodging moves the
  axis mapping, so resizing uploads nothing. A key names the axis' bands and
  the jitter: with other bands, or a series hidden beside jittered ones,
  points are uploaded again.
- **Paint order** is a canvas': points in the order of the cloud's rows (a
  map's, largest first), but opaque points of several colors color by color.
  A selection draws two clouds, its rows over the others dimmed.
- A WebGL2 painter loads with a dynamic `import()` the first time a scene
  holds a cloud. One WebGL context serves every chart on the page (browsers
  allow few); clouds are drawn into a canvas as large as what they are cut
  to (the plot, or the chart for scatters with a `clip` of false or
  "chart") and copied into the chart's 2D canvas at their place in paint
  order. The copy takes as long as
  thousands of points, so clouds painted one after another, cut alike, are
  drawn over each other and copied once.
- **Opaque series** cover a pixel by as much as the point covering most of it
  does, as in one path on a canvas, however many meet there: the first in the
  painter's canvas by a blend that keeps the greater, and those over other
  colors by finding the greatest coverage in the depth buffer first and then
  drawing the points that have it.
- A new chart uses the painter in its first frame if the current context
  already has all the parts its scene needs. The chart checks for 3D and
  network support on that painter, so losing the context also loses those
  parts. While a part loads, a canvas draws networks and points. Only 3D
  clouds, and every point of a chart whose clouds hold 200,000 or more
  together (`WAITING_POINTS` in `dom/chart.ts`), are left out: from about
  there a canvas holds up a fast laptop for 100 ms and more with maps,
  bubbles of several sizes, and colored points. A chart waiting for them keeps
  any server markup on screen, and `chart.loading` settles once they are
  drawn, by a canvas where no painter can be had or none has come after three
  seconds; one that comes later takes over.
- Points on screen are never left out again: a chart whose last frame has
  some draws all of them on the canvas until the painter is here, as after
  `render()`. So does every chart as the page prints, covered ones too; the
  canvas is then copied onto itself, as Chrome would else print it as shapes,
  over 100 MB of them for 200,000 points.
- Points are instances of a square, whose fragments are covered by their
  distance from the center: as WebKit's canvas covers them within a few
  levels, discs under a pixel included. Chrome's and Firefox's canvases round
  edges their own ways.
- **Shapes** other than circles (`PointCloud.shapes`) are covered by their
  distance from the shape's outline, which a second program reads from a small
  texture made for the first of them. A series whose own field gives its shape
  has one for all its points, and uploads no more than circles do. Shapes of a
  radius past 16 device pixels are drawn on a canvas (`CLOUD_SHAPE`): the GPU
  paints the whole square around each. So are those with a ring reaching past
  the texture: about 1.8 times the smallest radius wide on stars, which reach
  farthest, and 3.4 on squares.
- Each coordinate is normalized to [0, 1] over its axis' data range and
  split into a float32 and its float32 remainder (about 48 bits), so zooming
  and panning change only shader uniforms. These are worked out in doubles
  from the value nearest the view's center, so a map fitted to a few meters, whose
  plane starts far off, places its points as a canvas does. Uploads take 16 bytes a point,
  and 8 more with looks, belong to the charts that draw them, and are
  released when no longer drawn.
- **Streaming.** Clouds of whole columns are keyed by table, field pair, and
  looks (charts drawing the same columns alike share an upload) and carry
  `rowOffset` and `modifiedVersion`; clouds of a series' rows follow their
  group. The first change uploads with room for half again and a normalized
  range reaching half the span past each end; later appends and drops write
  only new points (`bufferSubData`) and draw from a later first point, until
  the buffers fill, a point falls outside the range, or the window shrinks
  under a quarter. A changed scale of looks uploads again, and so does any
  change to opaque points of several colors, which are uploaded in their
  paint order. Streaming 10,000 points per tick into a million-point window
  costs about 0.1 ms of JavaScript a frame (Chrome; GPU time not included).
- **CPU fallback.** The CPU places points when the GPU cannot represent them
  faithfully (a range that overflows, position error above a quarter pixel
  at the current zoom), without WebGL2, where the browser says it would run
  on the CPU too (`failIfMajorPerformanceCaveat`), after a lost context, with
  `renderer: "svg"`, for large shapes other than circles, for swarms, for
  points on broken time axes, and in `toSVG()` and `renderToSVG`. Picking
  always uses the CPU grid index.

### GPU networks

Networks on a canvas of 50,000 work units or more (their drawn nodes plus
a twentieth of their drawn links, `GPU_WORK` in `marks/graph.ts`: 40,000
nodes with 200,000 links) are drawn by the GPU in the browser. Canvas spends
about 0.2 µs painting a node and 0.01 µs a link in Chrome. The threshold is
the first size at which the GPU path measured as fast as Canvas or faster
in every row of `npm run bench:networks` in Chrome (settled pans and zooms,
floods of moves, pans and hovers while laying out). Below it, on an
otherwise idle machine, the GPU path's lighter frames lost zooms' slowest
frames (the wheel turn that builds the picking index; at 30,000 nodes and
45,000 links, p95 work 44 ms against 21) and floods' redraw rates (the GPU
path redraws 75 to 110 times a second at every size, Canvas 170 at 10,000
nodes and 60,000 links). The GPU painter's main-thread work grows with the
links and nodes too, but slowly: about 0.6 ms a frame at 50,000 nodes and
200,000 links in Chrome (settled pans profiled, with another process
keeping a core busy), most of it the strokes' boxes and the positions'
upload, where Canvas takes about 14 ms. Smaller networks draw as points
and segments geometries on Canvas or SVG.

The mark emits a **network geometry** instead of points and segments: the
nodes' CSS-pixel positions (the array the Canvas path reads), a revision
that changes when they move (a layout step, pan, zoom, or moved node), what
its sketch draws whatever the view (the straight links' ends and where each
stops before its target, nodes in stacking order with radii and color
indexes, runs of one palette and opacity), the links' strokes (one per
part: width, color, opacity, arrowheads, and segments and curves placed
each frame), and `placed()`, the Canvas path's geometry, built only when
that path draws.

- The painter (`render/webgl-network.ts`) loads with a dynamic `import()`
  beside the WebGL painter the first time a chart draws a large network,
  as the 3D painter does for 3D charts (`painterFor` in `render/webgl.ts`),
  so charts of large point series never download it. It draws through the
  page's shared context, into the shared canvas over the network's device
  pixels, copied unscaled into the chart's canvas.
- **Links.** Each stroke is one composite, as a Canvas stroke is: its links
  write coverage into an 8-bit mask, each covering what the others leave
  there (as if independent, close to Canvas's union of them; the largest
  alone draws dense bundles lighter), and the mask is composited once in
  the stroke's color and opacity; the first stroke, with nothing under it,
  writes its color directly, its coverage in alpha. Each stroke is
  scissored to its links' box. Straight links come from the positions as
  instanced pairs of node numbers, with arrowheads in the vertex shader;
  routes' chords and bowed links' arrowheads come as segments; bowed links
  are quadratic curves drawn in 32 pieces between the curve's normals,
  spaced by both t and turning, with butt ends at the curve's own ends.
  Coverage is a box filter of the distance to the link (to the piece, for
  curves).
- **Nodes** are instanced in stacking order, the ring over the fill in each
  fragment, and blended in instance order, so a later node covers an
  earlier ring as on Canvas. Labels, focus and hover rings, and highlight
  overlays stay on the canvas and in SVG.
- **Uploads.** Positions are a texture of float32 pairs, uploaded whole
  when the revision changes; the sketch's data is uploaded once a sketch.
  Uploads belong to the charts drawing them and are released when no
  longer drawn (`painter.bytes` counts them and the mask).
- **Parity.** Against the Canvas path, in Chrome, Firefox, and WebKit
  (`test/browser/network-gpu.test.ts`), zoomed in, in facet panels, and over
  whole networks: pixels flat in both drawings within 4 levels a channel (3
  measured); each channel's mean over 4 × 4 device pixels within 32 levels
  (29 measured, in bundles of links and stacks of nodes); each color
  channel's ink over 16 × 16 device pixels (its pixels' distance from the
  background) within 15% of the larger's plus 0.3% of the block's full ink
  (11% measured); and the distance between the ink's centers in the two, in
  such blocks where both drew at least 2% of the block's full ink, within
  0.12 device pixels on average, weighted by the lesser ink (0.06
  measured). Leaving out the thinnest links, a link one device pixel wide,
  arrowheads, bows, routes, dimmed links, dimmed nodes, or rings, moving
  nodes by a device pixel (all one way, or every other one half a pixel
  each way), or changing their colors or stacking order exceeds one of
  those bounds. Chrome's Canvas is drawn with its software rasterizer,
  which every machine has: Chrome otherwise picks a canvas's rasterizer
  itself, the GPU's (covering paths with four samples) where it has a GPU
  and the page has not used up its canvases' share, and the two differ by
  up to 92 levels a block over a whole network. There, where dozens of
  nodes composite in each pixel along its circle and bundles of links
  cross, nodes a pixel or two across are covered three ways (the GPU
  exactly; Chrome's software Canvas darker; its GPU Canvas, with four
  samples, hardly at all): its links alone within 32 levels, 25% of ink,
  and 0.12 pixels (29, 15%, and 0.07 measured), everything within 88
  levels, 90%, and 1.25 pixels (78, 82%, and 1.12 measured, in Chrome).
  Only gross faults exceed those (nodes stacked the other way, 162 levels;
  rings or links left out, over 220); finer ones are told apart zoomed in.
  The GPU draws the same in all three engines on one machine. Edges
  otherwise differ as antialiasing does, nearly coincident links as the
  limits below say, and a curve trimmed to end at its control point is
  stroked by Skia as two lines.
- **CPU fallback.** The Canvas path draws the network without WebGL2, after
  a lost context until the painter is loaded again, while the painter
  loads (a network is drawn on the CPU rather than left out), with
  `renderer: "svg"`, in exports (`toSVG()`, `renderToSVG`, PNG, PDF),
  where a position is more than 2^21 device pixels from the network's
  pixels (float32 holds those to an eighth of a pixel), and while two links
  of one stroke run along each other: from nodes at exactly one place
  (moved there, say), or straight on exactly one line and overlapping (a
  link passing over a node on its line, linked along it, as on a grid).
  The painter checks that before uploading anything, in the positions of
  the view zoomed out (which a view projects apart where they are apart),
  once a layout step or move: nodes by their places' bits, straight links
  binned by slope and crossing and swept along their axis (about 6 ms at
  50,000 nodes and 200,000 links). Picking always uses the CPU grids.
- **Limits.**
  - Links of a stroke that nearly coincide (from nodes all but at one
    place, a route's chords at a bend, an arrowhead over its link's end)
    cover more than Canvas's union of them: two of coverage c as much as
    1 - (1 - c)^2, where Canvas covers c. Only links at exactly one place
    or on exactly one line fall back to Canvas. The principled fix is a
    union at sample resolution: a coverage mask of several samples a
    pixel, as Chrome's Canvas has.
  - At 50,000 nodes and 200,000 links the GPU spends about 17 ms a frame
    at a pixel ratio of 2 (`--gpu-wait`), so such frames are bound by the
    GPU, not the main thread.
  - The first GPU frames on a new context compile the painter's shaders.
    Each new network needs a full upload. At the threshold, the first frame with nodes
    comes within a few milliseconds of Canvas's (medians of 340 and 346 ms
    after mounting against 345 and 340, in two runs of the benchmark), and
    while a force layout runs, its first GPU frame takes 42 to 76 ms of
    main-thread work, once, where Canvas's slowest takes 30 to 53.
    Compiling with `KHR_parallel_shader_compile` would take the compile
    off the frame.
  - Performance has been measured in Chrome only.

## Heatmap rasters

Heatmaps and 2D histograms rasterize into an RGBA image (colors from a
lookup table) that renderers stretch over the cells in view: Canvas with
`drawImage`, SVG as an embedded PNG (the browser's canvas encodes it;
`renderToSVG` uses a small bundled encoder only server bundles include).
SVG and PDF draw a raster of at most `SHAPED_CELLS` (4,096) cells with a
value in the plot as rectangles instead (`RasterGeometry.cells`,
`cellShapes` in `marks/heatmap-raster.ts`): each cell between its exact
edges, in the color the image gives it (its last row's value, through the
same `write`), found when a renderer first asks and kept with the image.
Selection looks recolor them as they recolor the pixels, dimming fades
them as it fades the image, and value transitions blend their colors
where both scenes draw the same rectangles (else their frames draw the
image). SVG writes them in a `shape-rendering="crispEdges"` group, each
edge rounded once so neighbors meet; PDF fills the cells of one color as
one path.

A heatmap with a `gap` draws those rectangles on Canvas too, each inset by
half the gap, since a stretched image cannot show pixel gaps. One decision
is made for a frame's whole grid, where its image is placed
(`RasterGeometry.gap`): none of it has gaps when more cells are in view
than are drawn as rectangles, or when one in view would keep less than 2 px
across or down. Selection squares, item boxes, borders, and value
transitions read it; the pointer reads whole cells. The image is still
painted and patched, and drawn when zooming takes the gaps away.

Placement is decided per frame along each axis
(`marks/heatmap-raster.ts`), in buffers kept between frames, one value per
band or cell, never per table row.

| Axes | Image |
| --- | --- |
| **Lattices** on both axes (bands, or cells one width apart) | A pixel per slot while slots fit the plot's device pixels (`rasterRatio`: the device ratio on screen, 2 for static SVG and PDF). With more slots, as many pixels as fit (each at least a device pixel, so nearest-neighbor drawing never skips a block's only hot cell): slot `s` of `n` lands in pixel `floor(s * pixels / n)`, and one pass accumulates each pixel's sum and count (or max or min with `sampling.reduce`). |
| **Spans** (uneven values, or a lattice reaching more than two plot lengths past the plot in a deep zoom) | The plot at device resolution; each cell is its projected edges, snapped within a millionth of a pixel. Painting goes cell by cell, adding each cell to the pixels it covers weighted by area, so a pixel within one cell shows that cell and a pixel across several their area-weighted mean. The image, sums, and last values take 20 bytes per device pixel. |

Sums are Float64; a block whose sum overflows is summed again scaled by
2^-64. The image and its placement are reused until the table, the band
order, the panel's rows, the scales, the plot, the raster ratio, the theme,
or the mark changes, so a legend toggle or brush neither places nor paints a
cell. Each zoom or pan paints again in one pass.

**Patched images.** After a table change the cells followed (see [Heatmap
cells](marks.md#heatmap-cells)), a heatmap paints its image again only
where it changed: the pixels of each cell the change touched and of cells
that came, went, or moved along an axis, and, when a window slid along a
lattice x axis by whole pixels, the image moved by that many columns and
the columns it uncovered. The rectangles are gathered by 64 × 64 tile and
joined where they line up. Past 16 rectangles or half the image, when the
colors changed (an automatic domain that moved), when the plot or a zoom
changed the axes' pixels, or when the cells were built again, the whole
image is painted. A rectangle is painted from every row of the cells the
axes put in it, in the order a whole paint reads them, so a patched image
equals one painted afresh bit for bit; a test compares the two across
random edits, drops, and appends, for every reducer, on lattices, blocks,
and spans. The patching loads with the cells' (`marks/heatmap-patch.ts`);
until it has, each change paints the whole image.

**Raster sources.** A heatmap's or 2D histogram's image is a
`RasterSource` (`scene/scene.ts`): its pixels, a revision, and its last
four patches (a shift and the rectangles painted, or the whole image).
Canvas drawing (`draw/raster.ts`) keeps an offscreen canvas per source and
the revision it holds. A frame at the same revision (a hover, a brush)
puts nothing. A canvas behind by kept patches moves its pixels once by
their shifts (drawn onto itself with `copy` compositing) and puts the
rectangles they painted, earlier ones moved by later shifts. A canvas
further behind, a whole repaint, more than 16 rectangles, and a new canvas
or one whose context was lost put the whole image. Images without a source
of their own (a look's colored copy, a transition's frame) are put whole
at each draw; SVG and exports encode the whole image.

**Cell index.** Tooltips report the cell under the pointer even where its
pixel shows a block: the scale maps the pointer to a band, or the inverse
finds the cell whose span holds the value (binary search over edges), and a
cell index (`lod/cell-index.ts`) finds the row. The index is the series'
positions sorted by cell row and column with two counting sorts (taken as
they are when already in order), at most 4 bytes per row; a lookup is a
binary search. The keyboard steps through it the same way.

## Continuous and categorical color

Continuous color (heatmaps, points with a number `color`) maps values
through a 255-entry lookup table interpolated from the ramp's stops: odd, so
a diverging midpoint has an exact middle entry, and under 256, so a point's
color is one byte. With a midpoint, each side maps onto its half. Named
schemes are separate exports; only the spec loader holds the table of
names, so TypeScript charts bundle only the schemes they import. Ramps are
hex or `rgb()` colors, or `transparent`, a mark's checked when it is made
and a theme's when a mark reads it. `scale/mix.ts` mixes them, for marks'
ramps (`scale/ramp.ts`) and channel scales; it imports nothing, so charts
without ramps carry none of it.

Translucent stops are mixed premultiplied, and the table's alpha reaches
every renderer: cells' pixels carry it, and other marks' colors are
`rgba()`. What assumes opaque paint asks the color first: points fill
one by one rather than color by color, bands and hexagons lose the
hairline that closes seams, and 3D points leave the GPU. A legend's
gradient mixes colors through gray, so a translucent ramp gives it eight
stops from the table between each two of its own; PDF's carries no alpha,
so there the ramp is an image one pixel high. A cell of no alpha keeps
color bytes above zero, which tells it from no cell where a look fills it.

Category fields encoding a point's `symbol`, or its `color` through a
declared "color" scale, take places in a cycle in order of first appearance
(`encoding/category-scales.ts`). Without that scale a value takes the
chart's color of what it stands for (`marks/features/identity-colors.ts`),
the color its series have. Either way a value keeps its output as data
streams, though compaction renumbers codes, so a streaming chart's points
do not change shape or color.

## Scheduling

All charts share one `requestAnimationFrame` loop (`dom/scheduler.ts`).
Table changes, resizes, option updates, and pointer moves mark a chart
dirty; the next frame renders each dirty chart once, however many changes
arrived. Charts outside the viewport (IntersectionObserver) or covered
by the page (`chart.setCovered(true)`) stay dirty until both in view and
uncovered, except that the browser's `beforeprint` draws them all, their
transitions ended and with the points they leave out for the GPU painter
([GPU point clouds](#gpu-point-clouds)). A chart's first frame
renders synchronously when it is created. Street maps wait for the first
intersection report before requesting tiles.

Each frame has three steps, so that what an application changes in answer
to the pointer draws in the pointer's frame:

1. **Read.** Every chart due whose pointer moved reads it against the
   frame on screen (`Scheduled.read`, the controller's `read`): target and
   inspection. Every read is taken before any listener runs. A chart with
   a change waiting to draw, or whose drawn records are no longer current
   (data written since), reads after its draw instead, as input on stale
   records always does ([Interaction](interaction.md#the-interaction-controller)).
2. **Report.** The `hover`s go out, each in its chart's report queue, so a
   frame a listener draws at once reports after it. Charts listeners change
   join the frame: until the draw step, `schedule` asks for no other.
3. **Draw.** Every chart due draws once, those listeners changed included.
   A chart whose pointer rests on a scene that changed reports `hover`
   again after its draw; what those listeners change, and anything
   scheduled from here on, draws in the next frame. The steps never loop.

The frame's time (`lastFrameTime`, which transitions read to skip frames
on slow pages) counts reading and reporting with drawing, less charts'
first frames and the one-off work of transitions starting (see the frame
budget below). Each copy of the
engine on a page has its own loop: a listener's change to a chart of
another copy draws in that copy's next frame.

Charts that share an `interaction.sync` name share the cursor and viewport
through the same loop (see [Sync](interaction.md#sync-channels)).

What a frame costs for each pointer move, from the input to the frame
after its effect, is measured by `npm run bench:interaction` against
another source tree in one browser session
([methodology](../../benchmarks/README.md#pointer-interactions)). On a
machine whose CPU lowers its clocks when idle, the same build can measure
several times slower in one session than in another, so builds are
compared within one session.

## Animated views

With `animation`, a view asked for (`setViewport`, zooming to a brush,
double-click reset, a map's or network's plane) is shown gradually by
`dom/transition.ts`, which loads the first time options ask for animation.

- The model takes the new view at once and the `viewport` event reports it
  once. The transition plans its end by building, but never painting, the
  scene of the new view, so it includes nice rounding and glyph room.
- Each frame sets the model's transition domains, eased by the chart's
  `easing` (d3's cubic-out, linear, and cubic-in-out curves, which value
  transitions and drills move by too), in log space on log axes. Every
  frame is an ordinary scene, so tooltips and brushes read what is on
  screen. Intermediate frames keep the new view's margins, so passing tick
  labels never move the plot.
- The types, the spec's validator, and Python refuse other easings. Given
  one from JavaScript, `ViewAnimation.easing` moves by cubic-out and tells
  of it once per `animation` option, as it loads and as options change:
  a `ChartError` (code `invalid-option`, path `animation.easing`, phase
  `validate`) to `onError`, "error" listeners, or the console, which
  neither keeps the chart from drawing nor fails `ready`.
- Anything that must show at once ends the transition: table changes,
  resizes, option updates, legend toggles, wheel zoom and panning, presses,
  `render()`, and export. Charts with several panels, linked charts, and
  pages preferring reduced motion skip it.
- **Frame budget.** Costs are estimated from earlier frames' JavaScript
  time (a chart's first frame counts as none, since it measures text and
  compiles once). Transitions starting in one scheduler frame form a batch,
  which jumps when twice its charts' last frame times exceed 10 ms; a
  playing transition ends once its chart's frame, or the scheduler's whole
  frame, takes over 10 ms. The scheduler forgets the page's time after a
  gap of more than 34 ms since its last frame ended. During a frame every
  chart uses the gap measured at its start. The plan, built once on the
  transition's first frame, is left out of the scheduler's
  frame time (`leaveOut`; the chart's own frame time starts after it).
  The scheduler leaves such work out of a frame only when the frame before
  left none out, so a page planning or building every frame is judged by
  that work. Work is never left out twice: work that began before the
  last work left out ended (a build within which a custom mark's `draw`
  drew another chart at once) counts whole, with what that chart drew
  (`ViewAnimation.spare`, which value transitions call too). What runs
  within a build is part of it: another chart drawn at once there,
  without a transition of its own, is left out with the build. Value
  transitions follow the same rule (below).

## Animated values

With `animation: { values: true }`, `dom/value-transition.ts` (with
`value-motion.ts` for scales, `value-bars.ts`, `value-labels.ts`,
`value-sectors.ts`, `value-pies.ts`, `value-points.ts`,
`value-traces.ts`, and `value-items.ts`) also moves marks to changed values, and their axes. It
loads separately. What moves custom marks (`value-custom.ts`) loads apart
again, only for charts with custom marks: value transitions load it as
they load, or once custom marks come, so it arrives a request after them.
`chart.loading` waits for both. Until they load, and until view
transitions (`dom/transition.ts`), whose easing values move by, have
loaded, changes show at once. The data is current at once; what moves is
a picture of the change.

**Identity.** Scenes of such charts (`frame.keyed`) carry what names each
item: bars (`BarItems`: each bar's name, its pixel root and tip, and for
bars keyed by `itemKey` where the position axis ends), points
(`PointItems`: the table generation and row identity, or an `itemKey`
field's values), labels (`LabelItems`: each label's name, the bar series
it belongs to, and the numbers it writes, one or a text label's one per
part of a number field, with how to write others), a
sunburst's sectors (`SunburstSectors`: the nodes drawn, with the mark's
own arrays of angles, depths, and paint, each node's label as drawn, and
where the sunburst is drawn), pie slices (`PieSlices`), gauge dials
(`GaugeDial`), and custom marks' shapes (`CustomRedraw`: the mark, its
fields, table, and the table's version drawn, the rows its series hold
and how many, and how it draws the panel again over other values on
other scales). Marks record only what drawing knows (names, the numbers
labels show, where their text starts, labels' places); the lazy module
makes sectors of a sunburst's nodes and draws, lists, and picks its
frames. A name is the `itemKey` value, else a bar's position value (a
category's name, not its band) or a text row's identity; a missing one
is NAMELESS and the row's identity, which matches only within one table
generation (`marks/item-names.ts`). Traced polylines say whether they are
`whole` (every row traced). Panels keep their axis plans (`DrawnAxes`).
Custom marks' shapes are their `draw`'s and do not interpolate, so the
chart keeps their data instead: after each scene it shows that is not a
frame between, `keepCustom` copies the fields each custom mark declares
(number and time `x`, `y`, and `encode` fields; the key and the series
and category fields as codes and names), by row, once per source table,
for tables of at most 2,000 rows drawn at their current version, and none
past the frame budget. A copy is reused while its table keeps its version,
its rows where they were, and no replaced value waiting in a transaction
(whose writes leave the version as it was until it ends); a table grown
past 2,000 rows since shows its change at once. Value transitions reach custom marks' motion at
four points, importing only its types: keeping (`keepCustom`), planning
(`ShownCustom.plan`), frames (`CustomFrames.at`), and moving on from a
frame (`CustomMotion.shown`). Frames call `draw` as it is then, so a
custom mark's `redraw()` during a transition shows from its next frame;
the transition, flagged `redrawn`, ends on a scene built anew instead of
the one it planned to. A custom mark that drew nothing keeps its empty
geometry in scenes whose values may move, which costs no budget: frames
leave it as it is until a custom mark's `redraw()`, and then call it as
they call the others, at its new values, judged by the frames' time
(while its motion has not loaded, or categories change order, it waits
for the transition's end). The lazy module imports no engine code; the
chart hands it `planAxis`, `Polyline`, and `monotonePolyline`, and a
sunburst's record the arc and label code its frames need (`SunburstKit`),
since esbuild would otherwise split shared modules into chunks that
compress worse.

**Snapshot and match.** When a table reports values changed in place or a
reset, the chart copies, in pixels, what is on screen that can move, with
each panel's scales, because the model reuses geometry buffers and the
table has already changed. The next frame builds the new scene once and
matches:

| Item | Matched by |
| --- | --- |
| Bars | Name within their series' geometry; a bar whose series changes leaves one and enters the other |
| Labels | Name, within a text mark's labels or a bar series' value labels across their groups |
| Points | Row identity within one generation, or equal explicit keys (numbers without coercion, labels as strings, times numerically), within their series |
| Sunburst sectors | Item key (the path from the top) |
| Lines, areas | Series key, when both scenes trace the same position pixels in the same runs |
| Lists | Geometry key, when both draw as many items at the same places along one axis |
| Rasters | The same grid in the same place; colors move in RGB |
| Rules, slices | Key (slices in one order merging both pies') |
| Custom marks' rows | `itemKey`, else row identity within one generation, among the rows the mark drew; drawn in the same panel, of the same series and categories (the category fields of `x`, `y`, and `encode`), with every declared value finite at both ends |

A name shared by items at either end matches nothing: those items show at
once, placed on the frame's scales, and the rest of their series moves. So
do points whose key is missing (their ids hold key values only).

**Moving scales.** A scale both scenes draw with the same type and range
(and unchanged bands and breaks) moves its domain evenly in mapped terms.
Something at `p0` before and `p1` after is drawn at
`r0 + a(p0 - r0) + b(p1 - r0)`, with `a = (1 - t) S0 / S(t)` and
`b = t S1 / S(t)` (`S` the domains' spans, `r0` the range's start): the
value between, placed by the scale between, without reading data. Axes
are planned anew each frame with `planAxis`, so ticks are those the chart
would choose for that domain. A band scale whose categories are the same
set in another order stays still: bars on it move in pixels, and its
ticks move from their categories' old places (a category the axis did
not label before, as it thins its labels, from its band). Bars move their
places along the position axis, roots, and tips (a bar changing sign
shrinks to the baseline and grows past it); slices move widths, so they
always make a whole turn; points move centers, radii, opacities, and ramp
positions; monotone curves are curved again each frame (stacks jointly).
A custom mark's frames call its `draw` again (`CustomRedraw.draw`) over a
`MovingTable`, a `ReadonlyTable` whose declared fields read their values
between from buffers of the mark's own (evenly in log space for fields on
log axes in every panel drawing the mark), on the frame's scales; channels
through scales read those values (their readers kept apart for each frame
table, so they go when the transition ends), others the new ones. Its rows
that cannot move take their new values; frames record their shapes' items
but not the shapes input reads, which stay the new scene's.
A mark's areas, or a series' pieces, move together or not at all.

**Coming and going.** Bars named by position grow from their root and
shrink to it; bars keyed by `itemKey` slide in from past the end of their
position axis and out past it (the end where its domain's last value is
drawn, so reversed ranges are respected), clipped by the plot. Points grow
from and shrink to nothing. A bar's value label comes and goes with its
bar, keeping its place on it (between root and tip, or past the tip), cut
to the plot as scenes leave out labels outside it; one moving inside or
outside its bar keeps where its text starts (`LabelItems.starts`); a
text mark's label without a match shows or goes at once (labels are not
attached to other marks' items by equal names). Labels writing finite
numbers at both ends write the values between through their own formats
each frame, the numbers laid out by their shapes (`dom/value-labels.ts`
`shapeOf`), and a text label's parts of number fields matched by their
place among its numbers and their field; other parts are written as the
new scene writes them. A sunburst's sectors move their angles
and depths; radii follow depths through each frame's shape (the center
disc is depth 0 to 1): its center, outer radius, middle, and ring width,
between the two scenes' (breadcrumbs coming or going move it). Through a
drill, the new root's old sector (drilling in) or the old root's new
sector (drilling out) maps every sector of either scene into the other's
partition, so siblings squeeze to the edges; otherwise a sector coming starts at the outer edge of its
nearest ancestor drawn in both, and one going ends there. Angles and
depths stay unclamped in frames and are clamped as drawn, in one order,
which picking follows. Labels drawn at one end only fade, a sector shown
nowhere (past the turn's end) shows none, and a label turns between along
the radius and level as its sector takes or leaves the middle.

**Retargeting.** Frames keep the records scenes do (names, roots and tips,
point keys, label numbers, sectors) in buffers of their own, and each
category's place along axes whose categories change order; custom marks'
frames keep their values, with the new scene's keys, categories, and
rows drawn, copied as the transition starts. A change
arriving while values move copies the frame on screen once, with its
scales as it drew them (`panelsAt`), and the next scene moves from that
copy: positions stay continuous, speeds do not. At most one transition and
one copy exist. There is no timing threshold, since timing cannot tell a
stream of values from keyframes.

**Drills.** A sunburst's drill root changing calls `model.drilled` before
the state changes, which copies what is drawn; `dom/drill.ts` announces
the drill once the first frame draws. While a drill plays the pointer and
clicks do not stop it: `ItemViews.transitionItems` holds each frame's
`PanelItems.pick`, which picking and inspection read, giving the sector
drawn under the pointer as its own scene describes it, pointed at and
outlined where the frame draws it, and decorations as the frame draws
them. Sectors leaving are items while drawn, standing for the rows (and
tooltip fields) the layout before the drill gave them, and a click on one
drills into it as the whole tree has it. `getItems` and decorations
placed by items (`PanelItems.decorate`) read a pie's or sunburst's frame.

**Input.** In charts along axes, input that picks or inspects draws the
new values first, then reads the frame on screen; no map from destination
geometry to frame geometry is kept. A pointer over a chart with
`inspection: false` and no hover listener reads nothing and lets values
move. Static SVG, PNG, and PDF draw the destination.

**When a change shows at once.** Different panels or theme; series coming
or going other than bars'; a scale that cannot move while geometry in its
panel cannot follow; a band scale gaining or losing categories; lines,
areas, lists, rasters, and custom marks over categories that change order;
appended or dropped rows; a row view's own changes (a view telling of its
table's write is left to the table's own report, which says what changed);
changes until the data has been still for a change's duration after those
(so streaming never animates forever); charts that are read by the pointer
or keyboard, off screen, linked, with a navigator, or slow; frames over
2,000 bars, slices, sectors, rules, and custom marks' rows, 10,000 points
(both counting items going), or 10,000 points of lines and areas, or
holding a point cloud. Marks keep no records for a series over those; a
sunburst's record holds only arrays the mark keeps anyway, and no sectors
are made of one over them.

**Slow frames.** A change starts if the chart's last frame and the
scheduler's last frame (while recent, as for views above) took at most
10 ms. Copying what was shown counts toward the first frame. A change
ends as soon as the chart or the page takes over 10 ms per frame.
The first frame builds the new scene and plans the change once. The
next step subtracts that work from the first frame's cost
(`ValueAnimation.frame`), and the scheduler leaves
the work out of its frame time (`leaveOut`; nothing outside its frames,
such as a synchronous draw, nothing of a chart's first frame, which counts
as none already, and nothing in a frame after one that left work out). A
change arriving right after such a frame judges it whole as
it starts, so a chart rebuilding every frame is judged by its builds and
shows its changes at once when they are slow.

Marks that cannot move to changed values (box plots, boxen, violins, rugs,
contours, dendrograms, layout marks other than pies, sunbursts, and
gauges) refuse `animation.values` as they draw
(`marks/still.ts`, a `ChartError` with code `unsupported`, path
`animation.values`): a check in the model would put code in every chart's
first chunk.

**Cost.** Preparing a change (copying and matching) takes about 0.04 ms
for 100 bars, 0.2 ms for 2,000, 0.07 ms for 100 bars changing order on a
category axis, 0.03 ms for a 40-bar race with 40 labels, 0.06 ms for 1,000
keyed points, 0.7 ms for 10,000, 0.17 ms for a 240-leaf sunburst, and
0.12 ms for its drill, which make both scenes' sectors (Node). In headless Chrome (Apple M6, DPR 1, an
800×500 chart) each later frame takes about 0.6 ms of JavaScript for 100
bars, 2.8 ms for 2,000, 1.1 ms for 100 bars changing order, 0.7 ms for
the race, 0.7 ms for 1,000 points and 2.5 ms for 10,000 on a canvas, and
1.9 ms for the sunburst; the first frame, which builds the new scene too,
takes about 1 to 3 ms more than drawing the change at once. The limits
come from these measurements. Copies hold about 25 bytes a bar and 16 a
point; a transition's buffers and frame records about 67 a bar, 32 a
point, and with value labels about 150 a bar, released when the change
ends (a retarget holds one copy and one transition).

Custom marks (the marks guide's comets, Node) cost more a frame, since
each frame runs their `draw`: keeping their fields after a scene takes
about 0.008 ms for 300 comets and 0.01 ms for 2,000 on two numeric axes;
preparing a change 0.15 and 0.3 ms; a frame 0.25 and 1.8 ms, a little less
than an application's own frame takes that writes the values between and
builds a scene (0.44 and 1.9 ms). Copies hold 8 bytes a row for each
declared number field and 4 for the key and each category field (40 bytes
a row for those comets, 56 on two numeric axes); a transition adds 8 a row
for each moving field and 4 for the row matched, the key, and each
category field (44 and 60), released when it ends.
