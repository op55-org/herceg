# Getting started

This guide shows a first chart on every surface, the chart options, the
handle a mounted chart returns, what happens when a chart cannot draw,
what a page's content security policy needs to allow, and how to bundle an
application.

- [Install](#install)
- [A first chart](#a-first-chart)
- [Chart options](#chart-options)
- [The chart handle](#the-chart-handle)
- [Updating a chart](#updating-a-chart)
- [Views and selections](#views-and-selections)
- [When a chart cannot draw](#when-a-chart-cannot-draw)
- [Content security policies](#content-security-policies)
- [Bundling an application](#bundling-an-application)
- [More examples](#more-examples)

## Install

Herceg is not yet published to npm or PyPI. Build it from a checkout
(Node.js 22.12 or newer; [uv](https://docs.astral.sh/uv/) for Python):

```sh
git clone https://github.com/op55-org/herceg && cd herceg
npm ci
npm run build                # packages/*/dist: herceg and the adapters
npm run build:python && pip install ./python
```

Once released, the packages install as:

```sh
npm install herceg
npm install @herceg/react     # or @herceg/vue, @herceg/svelte
pip install herceg            # extras: pandas, polars, pyarrow, export, notebook, streamlit, flask, stats
```

The Python package needs Python 3.11 or newer. Server rendering and static
export in Node need Node.js 20 or newer.

## A first chart

**TypeScript**

```ts
import { createChart, line, rule, table, time } from "herceg";

const metrics = table({
  time: time(timestamps), // Float64Array of epoch ms, Date[], or ISO 8601 strings
  p50: p50Latency, // Float64Array or number[]
  p99: p99Latency,
});

const chart = createChart(document.querySelector("#latency")!, {
  title: "Request latency",
  marks: [line(metrics, { x: "time", y: ["p50", "p99"] }), rule({ y: 250, label: "SLO" })],
  y: { title: "ms" },
});
```

A chart is a list of **marks** over **tables**. Field names are checked
against the table at compile time. The chart fills its container's width.

**React** (Vue and Svelte are alike; see [Frameworks](frameworks.md))

```tsx
import { Chart, Line, Rule } from "@herceg/react";
import { table, time } from "herceg";

const metrics = table({ time: time(timestamps), p50, p99 });

export function Latency() {
  return (
    <Chart title="Request latency" y={{ title: "ms" }} interaction={{ zoom: true }}>
      <Line data={metrics} x="time" y={["p50", "p99"]} />
      <Rule y={250} label="SLO" />
    </Chart>
  );
}
```

**Python**

```python
import herceg as hg

hg.line(df, x="time", y=["p50", "p99"], title="Request latency")  # pandas, Polars, PyArrow
hg.Chart(df, title="Request latency").line(x="time", y="p50").rule(y=250, label="SLO")
```

A one-call helper (`hg.line`, `hg.bar`, ...) makes a chart of one kind;
`hg.Chart(data)` composes marks. See the [Python guide](python/README.md).

## Chart options

Every surface takes the same options: TypeScript and the spec in
camelCase, adapter components as props, Python in snake_case.

| Option | What it sets | Guide |
| --- | --- | --- |
| `marks` | Marks to draw, in paint order | [Marks](marks.md) |
| `title`, `description` | Accessible name and description; the title is drawn | [Axes and legends](axes-and-legends.md#titles-and-padding), [Accessibility](accessibility.md) |
| `width`, `height`, `padding` | Fixed size (omitted dimensions follow the container, 320 px tall when it has no height; in Firefox give it a block container, as a chart in a `<span>` keeps its first width); whitespace around the chart | [Axes and legends](axes-and-legends.md#titles-and-padding) |
| `x`, `y`, `yRight`, `scales`, `guides`, `legend` | Position scales and their axes, other scales, guides, the legend | [Axes and legends](axes-and-legends.md) |
| `facet`, `panels`, `navigator` | Small multiples, subplots, a range navigator | [Layout](layout.md), [Interaction](interaction.md#range-navigator) |
| `tooltip`, `renderTooltip` | Tooltip mode and content | [Interaction](interaction.md#tooltips) |
| `interaction` | Pan, zoom, brush, bindings, view limits, sync | [Interaction](interaction.md) |
| `rowSelection` | Selection stores that brushes and clicks write and the chart highlights | [Interaction](interaction.md#selected-rows) |
| `animation` | Gradual changes of view and of values | [Interaction](interaction.md#animation) |
| `theme`, `fonts`, `locale`, `timeZone`, `weekStart` | Look, fonts for measuring and drawing, formatting, the day weeks start on | [Styling](styling.md), [Export](export.md#fonts), [Weeks and quarters](axes-and-legends.md#weeks-and-quarters) |
| `messages` | The words the chart writes itself, in another language | [A chart's own words](messages.md) |
| `renderer` | `"auto"`, `"svg"`, or `"canvas"` | [Large data](large-data.md#renderers) |
| `projection` | Map projection | [Maps](maps.md) |
| `z`, `camera`, `boxAspect` | 3D axes, view, and box | [3D charts](three-dimensional.md) |
| `errorMode`, `onError` | What the chart does when it cannot draw | [below](#when-a-chart-cannot-draw) |

`renderTooltip` and `fonts` are JavaScript only (functions and loaded font
files cannot travel in a spec).

## The chart handle

`createChart` returns a `Chart`. React gives it through a `ref`, Vue
through a template ref, Svelte through `bind:chart`; Python widgets have
methods of their own (see [Notebooks](python/notebooks-and-streamlit.md)).

| Member | Does |
| --- | --- |
| `root` | The chart's element. |
| `update(options)` | Changes options ([below](#updating-a-chart)), returning whether the chart took them. |
| `render()` | Draws now instead of on the next frame. |
| `destroy()` | Removes the chart and frees its resources. |
| `ready` | A promise of the first frame (and, where marks' tooltips show `fields` or `content`, of the code that writes them), rejected with what kept it from drawing or that code from loading. Destroying the chart rejects it with an `AbortError` (`DOMException`) if still pending, without an "error" event or `onError`. |
| `loading` | A promise while code loads (compilers a configuration needs before it draws; beside the first frame, what writes tooltip fields and content; after it, interaction, the GPU painter, animation, controls, fonts); `undefined` otherwise. |
| `on(event, listener)` | Listens to events; returns a function that stops listening ([Events](interaction.md#events)). |
| `setViewport`, `getViewport` | The view of the axes ([below](#views-and-selections)). |
| `select`, `selection`, `selectionOwner` | The selection: brushed, lassoed, or of items or series ([Interaction](interaction.md#selections)). |
| `basis` | The state now, for writes that apply only if it has not changed ([Chart state](interaction.md#chart-state)). |
| `getLegend`, `getHiddenKeys`, `setHiddenKeys`, `setVisibility` | Series shown and hidden ([Interaction](interaction.md#hiding-series)). |
| `getPanels`, `toPixel`, `fromPixel`, `formatValue`, `inspect` | Panels and pixel mapping ([Interaction](interaction.md#panels-and-pixels)). |
| `showCursor`, `hideCursor` | Move the cursor from outside ([Sync](interaction.md#sync)). |
| `getCamera`, `setCamera` | 3D charts' view. |
| `getDrillRoot`, `setDrillRoot` | Treemaps', sunbursts', and trees' drilled node. |
| `getItemPositions`, `setItemPosition` | Networks' moved nodes. |
| `getItems({ mark })` | A pie's, funnel's, treemap's, sunburst's, or tree's items as drawn ([Hierarchy](hierarchy-and-flow.md#marks-beside-layout-marks)). |
| `toSVG(sizing?)`, `toPNG({ dpi }?)` | Exports of what the chart shows ([Export](export.md)). |

Methods that address one panel take `{ panel }` (see
[Layout](layout.md#working-with-panels)).

Input that arrives before the interaction code has loaded is kept and
handled once it loads. Tests that check what input does right after
creating a chart should `await chart.loading` first.

## Updating a chart

`update` takes a `ChartUpdate`. Each option given replaces the chart's
whole (an axis, `interaction`, `tooltip`), so pass every setting to keep;
an option given as `undefined` returns to its default; options left out are
unchanged. It returns whether the chart took them: options it refuses
leave it as it was ([When a chart cannot draw](#when-a-chart-cannot-draw)).

```ts
chart.update({ y: { title: "ms", domain: [0, 500] } });
chart.update({ legend: undefined }); // back to the default
```

Adapter props are the whole configuration: a prop left out or `undefined`
takes its default. Data changes go through tables, not `update` (see
[Changing data](data.md#changing-data-and-streaming)).

## Views and selections

A `Viewport` is `{ x, y, yRight }`: the visible ranges in data values
(epoch ms on time axes), each `null` for an axis that is not zoomed.

```ts
chart.setViewport({ y: [0, 100] }); // zoom y alone; keep x
chart.setViewport([t0, t1]); // a pair is an x range
chart.setViewport(null); // reset every axis
const saved = chart.getViewport();
chart.setViewport(saved);
```

One `setViewport` call is one change of view: one animation and one
`viewport` event. In charts whose panels have scales of their own, pass
`{ panel }`. A range on a category axis is refused.

`chart.selection` is null or a selection of one `kind`. A brush's
(`kind: "brush"`) holds, in data values, the brushed ranges `x` and `y`
(null along an axis the brush leaves alone) and a lasso's outline as
`[x, y]` pairs; `selectionOwner` says which scale instances and panels it
belongs to. Items and series a click selected (`kind: "items"`,
`"series"`) are held by their keys. `chart.select(selection | [from, to] | null)`
sets it ([Selections](interaction.md#selections)).

A chart's state, its selection, views, hidden series, and drill root, can
also be given as options and written back from its events
([Chart state](interaction.md#chart-state)).

## When a chart cannot draw

Refused options, a field the data lacks, a line whose color changes within
a series, code that fails to load, and a frame that fails to draw are
`ChartError`s, with the same shape on every surface:

| Field | Holds |
| --- | --- |
| `code` | `"invalid-option"`, `"unknown-field"`, `"field-type"`, `"series-varies"`, `"overlapping-rows"` ([bars of several rows](marks.md#several-rows-for-one-bar), said once while the chart draws on), `"unknown-reference"`, `"unsupported"` (a valid option the chart does not draw, saying what to give instead), `"layout-failed"`, `"load-failed"`, `"render-failed"` |
| `phase` | `"validate"`, `"compile"`, `"load"`, `"layout"`, `"render"` |
| `path` | Where: `"marks[1].color"`, in the caller's spelling (snake_case in Python) |
| `mark`, `panel` | The mark's `id` (else its index) and the panel, where known |
| `message` | "location: problem; correction" |

Mark functions throw for their own options at once
(`line(table, { y: "p90" })` with no such field). Options a function does
not take are refused rather than ignored, when given as `undefined` too,
with the name likely meant:
`line strokeWidht: no such option; did you mean "strokeWidth"?`,
`axis tiks: no such option; did you mean "ticks"?`, and for the chart's
own, `y2: no such chart option; did you mean "yRight"?`. Names other
libraries use are answered with Herceg's (`line smooth: no such option; did
you mean "curve"?`). So are values of the wrong kind, `null` among them:
`line strokeWidth: expected a number; received "2"`. Marks that draw
the rows they are given take no `where`
(`bar where: no such option; pass rowView(t, { filter }) as the data`).
Each function refuses the names it does not take at once; `table` and the
other functions making tables name the options they take. What options
hold (`tooltip.fields[1].lable`; `y.format: expected an object or a
function; received "$,.0f"; write { number: ",.0f", prefix: "$" }`; settings
given as `undefined` inside them are left alone), and options of two
forms given together, the chart refuses: static exports
at once, and a mounted chart once its full check of options loads, right
after its first frame, reported as options refused when it was made
(`onError`, in its place, `ready` rejecting); from then on `update`
refuses them at once, keeping the chart as it was. `loadSpec` refuses a
spec's unknown properties unless given `unknown: "warn"` or `"ignore"`,
which leave them out.

| `errorMode` | Behavior |
| --- | --- |
| `"inline"` (default) | `createChart` and `update` do not throw. A chart that drew nothing shows a box of its size saying "Chart could not be rendered" and why; a refused update keeps the last frame under a banner (`update` returns false); a frame that fails on new data shows the box until data that draws arrives. Each is an alert read out as it appears. |
| `"throw"` | The chart shows no error box. `createChart` and `update` throw what they refuse. Later failures go to `onError` and `error` listeners. Adapters throw fatal errors in render for error boundaries. |

In JavaScript, `ChartError.fatal` says whether the error prevents the
requested chart or frame from drawing. If the chart draws on, for example
when a street map's tiles fail to load, `fatal` is false. Both modes report
these errors to `onError` and `"error"` listeners and keep the chart visible.
This flag belongs to the live error and is absent from `errorInfo(error)`.

Each failure is reported once: to `onError`, to `"error"` listeners, or,
with neither, to the console. Exports (`toSVG`, `toPNG`) throw what keeps a
frame from drawing.

Code that a chart cannot draw or take input without, and that did not load,
is asked for again by itself: after a second, then after twice as long each
time, up to 30 seconds, and at once as the page comes back online. The
failure is reported once; meanwhile `loading` rejects. Safari keeps the
failure of a file that a loaded file imports until the page reloads.

A chart whose canvas the browser gives no 2D context (too many canvases on
the page), or whose context is lost, reports `"render-failed"` in phase
`"render"`, once until a frame paints again or fails for another reason. A
chart on screen reports its canvas's context as it is lost, and draws again
as the browser gives it back. With `errorMode: "throw"`, a chart that has
drawn before draws on without what it cannot paint, its axes and legend up
to date, so it reports this with `fatal` false.

`renderer: "svg"` draws without a canvas, except heatmaps and 2D histograms
with more than 4,096 cells in view, whose image a canvas of its own encodes:
show fewer cells there. That canvas is not watched, so an image it lacks
comes back with the chart's next draw. `toSVG` needs no context for the
chart's canvas, but throws without one for such an image; `toPNG` draws on a
canvas, and rejects without one.

```ts
const chart = createChart(element, { marks, onError: (error) => report(error.code, error.path) });
await chart.ready; // the first frame is on screen, or the error that kept it off
const strict = createChart(other, { marks, errorMode: "throw" });
```

`errorInfo(error)` gives a JSON-safe `ChartErrorInfo`; `showFailure(element,
error)` draws the box for errors of your own.

In Python, refusals raise `hg.ChartError`, a `ValueError` with the same
fields and `info()`:

```python
try:
    chart.to_svg()
except hg.ChartError as error:
    print(error.code, error.path)  # series-varies marks[0].color
```

Python checks columns, kinds, and series as each mark is added, references
as the chart is output, and what only the engine knows (rows `hg.derive`
makes) as it draws. Values of the wrong type are refused at their place
among nested options (`theme.tokens.palette`, `x.ticks.count`). A keyword a
function does not take is a `TypeError` naming the likely one
(`line tittle: no such option; did you mean 'title'?`). See
[Python errors](python/output.md#errors).

## Content security policies

Charts and grids work in pages whose Content Security Policy refuses inline
styles: `style-src 'self'`, with a nonce for the page's own style elements
if it likes, and `style-src-attr 'none'`. Herceg needs nothing more for
its styles:

- A mounted chart or grid adds no `<style>` element and writes no style
  attribute as markup. Sizes, positions, and colors are set through the
  CSSOM (`element.style`), which a policy does not restrict.
- Rules that many elements share (grids, their cells, focus rings) are
  constructed stylesheets: one per document and set of rules, adopted by
  the document or shadow root the grid or chart is in, after the page's own
  adopted sheets, which stay. A frame's document gets sheets of its own.
- Its scripts load from where the page serves them: `script-src 'self'`,
  or a nonce on the page's script tag.

`img-src` needs `data:` for heatmaps drawn as images in SVG charts,
`blob:` for PNG, JPEG, and WebP exports, which draw the chart as an image
on a canvas, and a [street map](maps.md#street-maps)'s tile server. Supplied fonts are registered from their bytes, which
`font-src` does not restrict.

Three outputs written as markup still carry styles, which such a page
refuses (and reports):

- **Server markup** (`renderToSnapshot`, the adapters' `initial`): until
  its script runs, a chart is not sized and its legend sits under it.
  Hydration lays it out as without the policy. The adapters' container
  takes its size from a class (`className` in React, `class` in Vue and
  Svelte) whose rule in the page's stylesheet gives it the size its
  `width` and `height` would.
- **Static SVG of a chart with supplied fonts** turns kerning off with a
  style attribute; inlined into such a page, its text is kerned.
- **Python's `web.fragment`** reserves the chart's size with a style
  element that takes the page's nonce ([Web pages](python/output.md#web-pages)).

To check a page, serve it with the policy in a response header, listen for
`securitypolicyviolation` before anything mounts, and use the page (hover
the charts, scroll and focus the grids). A deliberately refused style
attribute on another page confirms the listener hears the policy:

```ts
const refused: string[] = [];
document.addEventListener("securitypolicyviolation", (event) =>
  refused.push(`${event.effectiveDirective} ${event.sourceFile}:${event.lineNumber}`),
);
```

## Bundling an application

With static imports, Vite puts all a chart's first frame needs in one file;
[the guide compiler](axes-and-legends.md#the-guide-compiler), input, and
other optional code load later, so serve every file the build writes.

Loading each kind of chart with its own `import()` spares a page the kinds
it does not show, but the kinds share code, which Vite splits into small
files: 49 for twelve kinds. That matters little over HTTP/2. Over HTTP/1.1,
at 150 ms latency, all twelve draw after 1.8 s; with this setting, 21 files
and 1.1 s. The first chart comes no sooner, and later on slow lines where a
page shows one kind, which loads code of others (17 KiB for a line, 27 for bars):

```ts
// vite.config.ts (Vite 8)
const shared = { minShareCount: 2, entriesAware: true, entriesAwareMergeThreshold: 50_000 };
const groups = [{ name: "charts", test: /[\\/]herceg[\\/]dist[\\/]/, ...shared }];
export default { build: { rolldownOptions: { output: { codeSplitting: { groups } } } } };
```

esbuild (`splitting: true`) splits small files off the first one even with
static imports. List them (the entry's `import-statement` imports in the
`metafile`) as `<link rel="modulepreload">` in the page: at 150 ms a line
draws after 0.63 s instead of 0.78.

## More examples

The [gallery](../gallery/README.md) shows a selection of charts, light and
dark, each beside the code that made it.

Twelve common tasks (a basic line, several series, a custom tooltip,
annotations, synced charts, streaming, 100,000 points, a custom mark, a
theme, export, a Python notebook chart, bars with a target line) are in
[benchmarks/src/ease](../../benchmarks/src/ease), one directory per task,
beside the same task in ECharts, TanStack Charts, Chart.js, and Plotly. A
browser test keeps every sample drawing; [the comparison](../comparison.md#common-tasks)
sets them side by side.
