# Interaction

What dragging, the wheel, touch, and keys do; how charts share cursors,
views, and selections; tooltips; events; linked row selections; the range
navigator; animation; reading panels and pixels; and holding elements of
your own at places in the data.

- [Pan, zoom, and brush](#pan-zoom-and-brush)
- [Bindings](#bindings)
- [View limits](#view-limits)
- [Sync](#sync)
- [Tooltips](#tooltips)
- [Events](#events)
- [Selections](#selections)
- [Chart state](#chart-state)
- [Selected rows](#selected-rows)
- [Range navigator](#range-navigator)
- [Animation](#animation)
- [Hiding series](#hiding-series)
- [Panels and pixels](#panels-and-pixels)
- [Anchors](#anchors)

## Pan, zoom, and brush

`interaction` (Python: `pan=`, `zoom=`, `brush=` and the others as chart
options) says what input does. Its presets cover the common cases:

| Option | Values | Does |
| --- | --- | --- |
| `pan` | `true` (x), `"x"`, `"y"`, `"xy"`, `false` | Dragging pans; the horizontal wheel (or Shift with the wheel) pans x; double-click resets. Category axes do not pan. |
| `zoom` | `true` (x), `"x"`, `"y"`, `"xy"` | The wheel with Ctrl or ⌘, a pinch, and `+`/`-` zoom; `0` and double-click reset; dragging pans unless `pan: false`. Maps and networks zoom both ways, 3D charts magnify (with the wheel and keys), treemaps, sunbursts, and trees drill into nodes. |
| `brush` | `"x"`, `"y"`, `"xy"`, `"lasso"`, or `{ shape, edit?, clear? }` | Dragging selects a range, rectangle, or freehand region (`select` events); a click clears. Where `zoom` covers its axes, it zooms instead (a lasso still selects), and Shift-drag pans. Its settings ([Selections](#selections)) let it be moved and resized. |
| `select` | `"items"`, `"series"`, `false` | A click or Enter selects the item, or its series ([Selections](#selections)). |
| `bindings` | `[{ gesture, action }]` | Gestures of your own ([below](#bindings)). |
| `limits` | `{ x?, y?, yRight?, yAxes? }` | How far views may go ([below](#view-limits)); `yAxes` by the name of a [value axis](axes-and-legends.md#more-value-axes). |
| `sync` | a group's name, or channels | What the chart shares ([below](#sync)). |
| `rotate` | `true` (default), `false` | Dragging turns 3D charts. |
| `drag` | `true` | Dragging a network's node moves it. |
| `toolbar` | `true` (default), `false` | The buttons of trees, maps, networks, and 3D charts ([Controls' buttons](#what-a-click-does)); their keys and gestures stay. |

```ts
createChart(element, { marks, interaction: { zoom: "x" } }); // drag pans, Ctrl/⌘+wheel or pinch zooms
createChart(element, { marks, interaction: { pan: "x" } }); // pan only
createChart(element, { marks, interaction: { pan: "x", brush: "x" } }); // drag selects, Shift-drag pans
createChart(element, { marks, interaction: { zoom: "x", brush: "x" } }); // drag zooms to a range
```

```python
hg.Chart(df, zoom="x")
hg.Chart(df, pan="x", brush="x")
```

**Pages scroll past charts.** Without a modifier, the vertical wheel
scrolls the page wherever the pointer is; a chart takes the wheel only with
Ctrl or ⌘ held (which trackpads send for a pinch) or sideways. Touch swipes
along an axis the chart does not pan or brush scroll the page; pinches zoom the page
unless the chart zooms, and then two fingers moved together pan it along
the axes it zooms. Maps and networks whose drags pan, lasso, or move
nodes take every touch, unless [a binding leaves one finger to the
page](#swipes-over-maps-and-networks).

- Escape during a drag ends it: a brush goes back to the selection before
  it, a pan returns, a moved node goes back.
- Brushes and lassos are painted in the theme's `brush` role
  ([Styling](styling.md#role-styles)).
- Interaction code loads right after the first frame; input arriving
  earlier is kept and handled in order once it loads.
- Drags prevent page text selection; chart text drawn in SVG stays selectable.
- Zoom, pan, and brushes work on number and time axes, in every panel and
  inset, on the scales of the panel they start in. Charts without axes
  refuse `limits` and `pan`, except on maps' and networks' planes.
- Along y, a zoom or pan moves every value axis of the panel (y, yRight,
  and those of [`yAxes`](axes-and-legends.md#more-value-axes)) over the
  same pixels. A brush reports y in the panel's first value axis' values,
  and names it in `yScale` (Python `y_scale`) where that is one of
  `yAxes`.

## Bindings

A binding is a gesture and the action it performs. `bindings` are tried in
order before the presets'.

```ts
createChart(element, {
  marks,
  interaction: {
    zoom: "x",
    bindings: [
      // The plain wheel zooms while the chart has the keyboard focus.
      { gesture: { type: "wheel", axis: "y", focused: true }, action: { type: "zoom", axes: "x" } },
      // Touch scrubs the cursor instead of panning.
      { gesture: { type: "drag", pointer: "touch" }, action: { type: "cursor" } },
      // The right button pans y.
      { gesture: { type: "drag", button: 2 }, action: { type: "pan", axes: "y" } },
      // Alt+Page Down pans a page right.
      { gesture: { type: "key", key: "PageDown", modifiers: ["alt"] }, action: { type: "pan", step: [1, 0] } },
    ],
  },
});
```

```python
hg.Chart(df, zoom="x", bindings=[
    hg.Binding(hg.WheelGesture(axis="y", focused=True), hg.ZoomAction(axes="x")),
    hg.Binding(hg.DragGesture(pointer="touch"), hg.CursorAction()),
])
```

| Gesture (Python) | Options | Actions |
| --- | --- | --- |
| `wheel` (`hg.WheelGesture`) | `axis` (`"x"`, `"y"`), `focused` | `pan`, `zoom`, `pageScroll`, `editBrush` |
| `drag` (`hg.DragGesture`) | `button` (0, 1, 2), `pointer` (`"mouse"`, `"touch"`, `"pen"`) | `pan`, `brush`, `cursor`, `orbit`, `moveItem`, `pageScroll`, `editBrush` |
| `pinch` (`hg.PinchGesture`) | | `zoom`, `pageScroll` |
| `key` (`hg.KeyGesture`) | `key` as `KeyboardEvent.key` names it | `pan`, `zoom`, `reset`, `clearBrush` |
| `doubleClick` (`hg.DoubleClickGesture`) | | `zoom`, `reset`, `clearBrush` |

Every gesture but a pinch takes `modifiers`, matched exactly (`["shift"]`,
`["ctrl"]`, `["alt"]`, `["meta"]`). A gesture may be bound once. Keys the
keyboard cursor uses (arrows, Home, End, Page Up and Down, Escape, Enter, `i`)
can be bound only with Ctrl, Alt, or Meta.

| Action (Python) | Options | Does |
| --- | --- | --- |
| `pan` (`hg.PanAction`) | `axes` (`"x"` default; a plane both ways), `step` for keys (`[0.1, 0]`) | Moves the view |
| `zoom` (`hg.ZoomAction`) | `axes`, `factor` (2 for double clicks, 1.25 for keys) | Zooms about the pointer, or keys about the plot's middle |
| `brush` (`hg.BrushAction`) | `shape` (`"x"`, `"y"`, `"xy"`, `"lasso"`), `zoom: true` | Selects, or zooms to the range on release |
| `reset` (`hg.ResetAction`) | | The configured view |
| `editBrush` (`hg.EditBrushAction`) | | Moves the brush (a drag inside it) or resizes it (a drag on its edges or corners, the wheel over it); elsewhere later bindings are tried |
| `clearBrush` (`hg.ClearBrushAction`) | | Clears the brush; without one, later bindings are tried |
| `cursor` (`hg.CursorAction`) | | Moves the cursor and tooltip with the drag |
| `orbit`, `moveItem` | | Turns a 3D chart; moves a network node |
| `pageScroll` (`hg.PageScrollAction`) | | Leaves the gesture to the page |

The presets stand for these bindings, tried after the chart's own:

| Preset | Gesture | Action |
| --- | --- | --- |
| `brush` | drag; also Shift-drag in a chart that does not pan | brush, zooming where `zoom` covers it |
| `drag` | drag on a network's node | move the node |
| `pan`, `zoom` | drag (with no brush, or a lasso), Shift-drag | pan |
| `rotate` | drag | turn a 3D chart |
| `pan`, `zoom` along x | horizontal wheel, Shift+wheel | pan x |
| `zoom` | Ctrl/⌘+wheel, pinch; `+`/`=` and `-`; `0` | zoom about the pointer; zoom by 1.25; reset |
| `pan`, `zoom` | double-click | reset |

A brush that zooms cannot write rows, so such a binding is refused in a
chart whose brushes select rows.

### Swipes over maps and networks

A map or a network with `zoom: true` pans when dragged, so on a phone a
finger that lands on it moves the view and not the page. A binding leaves
drags by touch to the page. One finger then scrolls the page, and two zoom
and pan the chart:

```ts
createChart(element, {
  marks: [graph(links, { source: "from", target: "to" })],
  interaction: {
    zoom: true,
    bindings: [{ gesture: { type: "drag", pointer: "touch" }, action: { type: "pageScroll" } }],
  },
});
```

```python
hg.Chart(links, zoom=True, bindings=[
    hg.Binding(hg.DragGesture(pointer="touch"), hg.PageScrollAction()),
]).graph("from", "to")
```

- Swipes over the plot, its nodes and regions included, scroll the page in
  any direction.
- A pinch zooms the chart about the point between the fingers, and two
  fingers moved together pan it. To leave pinches to the page too, add
  `{ gesture: { type: "pinch" }, action: { type: "pageScroll" } }` (Python
  `hg.Binding(hg.PinchGesture(), hg.PageScrollAction())`).
- Before the interaction controller attaches (it loads right after the
  first frame), swipes only scroll up and down, and a pinch does nothing.
- A tap on the chart shows the buttons, which zoom, pan, and show the
  whole view.
- A mouse still pans the view. Where the chart has them, it still draws a
  lasso (`brush: "lasso"`) and moves nodes (`drag: true`).
- `pan: false` (Python `pan=False`) in place of the binding works too, and
  a mouse no longer pans either; two fingers still do. In a chart with a
  lasso or `drag: true`, use the binding: their drags take swipes whatever
  `pan` says.
- A chart of subplots leaves touches to the page, or takes them, as a
  whole. It leaves them only where every subplot does, and the chart's own
  `interaction`, which counts even where every subplot has settings in its
  place. A pinch it takes zooms the subplot between the fingers.
- The binding does the same in a chart with axes: one finger scrolls the
  page, and two zoom and pan the axes `zoom` names.

## View limits

`limits` sets, per scale, how far its view may go and when nearing its ends
is reported.

| Option (Python `hg.ViewLimits`) | Does |
| --- | --- |
| `extent` | `[from, to]`, either `null` for no end (epoch ms on time axes). Every view asked for stays inside, however it is asked for. A pan keeps its span and stops at the end; a view wider than the extent shows the extent. |
| `edge` | `true` or `{ threshold?, hysteresis? }` (Python `hg.Edge`): an `edge` event when the view comes within `threshold` (0.1 of its span) of an end of the extent (or of the data, on a shared x without an end), and again only after moving `hysteresis` (0.05) away or the end moving. |

Only a view set (zoomed, panned, synced, or by `setViewport`) comes near an
end; a scale fitted to its data reports none. A chart of recent prices that
loads older ones as the reader pans back:

```ts
const prices = table({ at: time(recent.at), close: recent.close });
let oldest = recent.at[0];
const interaction = () => ({ pan: "x" as const, limits: { x: { extent: [oldest, null] as const, edge: true } } });
const chart = createChart(element, { marks: [line(prices, { x: "at", y: "close" })], interaction: interaction() });
chart.on("edge", async ({ side }) => {
  if (side !== "start") return;
  const older = await fetchBefore(oldest); // the application's loader
  oldest = older.at[0];
  prices.reset({
    at: time(Float64Array.from([...older.at, ...prices.numbers("at")])),
    close: Float64Array.from([...older.close, ...prices.numbers("close")]),
  });
  chart.update({ interaction: interaction() }); // the view stays where it is
});
```

```python
live = hg.Chart(recent, pan="x", limits={"x": hg.ViewLimits(extent=(first, None), edge=True)})
```

## Sync

`sync` shares the cursor, the view, and the selection with other charts on
the page. A group's name shares all three along x; the object form sets
each channel on its own.

```ts
createChart(a, { marks: cpu, interaction: { zoom: "x", sync: "hosts" } }); // cursor, x range, selection
createChart(b, { marks: memory, interaction: { zoom: "x", sync: "hosts" } });
createChart(c, { marks: errors, interaction: { zoom: "x", sync: { cursor: "hosts" } } }); // cursor only
createChart(d, { marks: byHour, interaction: { sync: { cursor: { group: "hosts", scale: "y" } } } }); // horizontal bars
```

```python
hg.Chart(df, zoom="x", sync="hosts")
hg.Chart(df, sync=hg.Sync(cursor="hosts"))
hg.Chart(df, sync=hg.Sync(cursor=hg.SyncChannel("hosts", scale="y")))
```

| Channel | Values | Shares |
| --- | --- | --- |
| `cursor` | a group, or `{ group, scale?, panel?, snap?, tooltip? }` | The pointer's or keyboard's position along `scale` (x by default), shown elsewhere as a crosshair and the points there. |
| `viewport` | a group, or `{ group, scale?, panel? }` | The range in view. |
| `selection` | a group, or `{ group, scale?: "x" \| "y" \| "xy", panel? }` | Brushed ranges; `"xy"` (default) shares rectangles and lassos too. |
| `panels` | `true`, `false`, or `{ snap?, tooltip? }` | The cursor across the chart's own panels: on by default for panels sharing x; `true` also for panels with x scales of their own. |

How a chart shows a cursor that is not its pointer's:

| Option | Does |
| --- | --- |
| `snap` | Which point of each series it reads, as [`inspection.snap`](#inspection) says; by default the chart's own. `"previous"` suits charts at other frequencies: a 10:37 cursor shows an hourly chart's 10:00 reading. |
| `tooltip` | `true` shows the chart's tooltip at the crosshair. |

```ts
const cursor = { group: "ops", snap: "previous", tooltip: true } as const;
createChart(recent, { marks: [line(minutes, { x: "at", y: "load" })], interaction: { zoom: "x", sync: { cursor } } });
createChart(month, { marks: [line(hours, { x: "at", y: "load" })], interaction: { zoom: "x", sync: { cursor } } });
```

- **Values travel as data**: numbers, epoch ms, and categories by name, so
  charts with other categories show the one the other chart is on. A
  selection of categories arrives as the range between the first and last
  the receiving chart has, which can take in categories between them.
- **Panels.** In a chart of several panels, a channel shares the scale
  every panel shares, or `panel`'s. A chart whose panels have scales of
  their own shares no views or selections unless it names a panel.
- **Value axes.** Along y, a channel shares the panel's first value axis:
  y, else yRight, else the first of
  [`yAxes`](axes-and-legends.md#more-value-axes) it draws. A view, cursor,
  or brush on y or yRight reaches charts whose first value axis is y or
  yRight. One on one of `yAxes` carries its name and type, and reaches
  only charts whose first value axis has that name and type.
- **Showing a cursor from outside.** `chart.showCursor({ x: order.time })`
  shows the cursor where an application says, and `hideCursor()` hides
  it; both reach the chart's cursor channel unless `{ broadcast: false }`.
- **Before the first frame.** A view or selection set right after mounting,
  while the chart still loads code its first frame needs, applies at once
  (`getViewport` and `selection` read it); its `viewport` or `select` event
  and what synced charts receive follow with that frame, naming the panels
  it draws. On a chart of facets, subplots, maps, or networks, whose panels
  and planes that frame draws, views and selections apply with it, in the
  order they were set; until then a panel's view (`getViewport({ panel })`)
  reads as the calls waiting ask for it, by the panel they name (another
  panel sharing its scale instance reads the view once the frame draws it).
  What synced charts share before then takes its place in the same order
  (selections, whose categories that frame draws, always wait for it), and
  is not shared back. The frame reports and shares each state as it is then:
  a selection cleared before it is shared as cleared, and a map's or
  network's view is reported as it is, like the axes' views.
- **Groups.** Each channel's groups are its own: `{ cursor: "all",
  viewport: "pair" }` shares the cursor with every chart of "all" and the
  view with those of "pair".
- **Across copies and frames.** Groups are the page's: charts sync
  whichever copy of herceg made them. Static notebook outputs, each in a
  sandboxed frame, sync through a relay that posts what sync carries to the
  other frames.
- **Limits.** Charts inspected along y measure values on x and neither
  share nor follow an x cursor; linking them by category needs
  `scale: "y"`. Charts with panels of their own categories refuse synced
  selections and cursors along y.
- **Hover events.** A chart showing a cursor another chart shares, or one
  `showCursor` shows, reports a `hover` with cause `"sync"` or `"api"`
  once it has drawn it.

## Inspection

`inspection` says what the pointer reads: the points the tooltip lists,
the crosshair, and the `inspection` of hover and click events.

```ts
createChart(element, {
  marks: [
    line(metrics, { x: "time", y: ["auth", "api"] }),
    point(annotations, { x: "time", y: "value", inspect: false, pick: false }), // decoration
  ],
  inspection: { mode: "nearest-x", snap: "each", within: { milliseconds: 30_000 } },
});
```

```python
chart = hg.Chart(metrics, inspection=hg.InspectionOptions(
    mode="nearest-x", snap="each", within=timedelta(seconds=30)))
chart.point(x="time", y="value", data=annotations, pick=False, inspect=False)
```

| Option | Does |
| --- | --- |
| `mode` | `"nearest-x"` reads each series along x, `"nearest-y"` along y (bars along y), `"nearest"` the one point nearest the pointer on screen. Left out, the marks choose: `"nearest-y"` for marks along y, `"nearest"` for points, else `"nearest-x"`. Charts of items alone (pies, trees, maps, networks, 3D) refuse the axis modes. |
| `snap` | Along an axis, which point of each series is read (table below). |
| `within` | How far from the pointer a point read may be, in the mode's units: a number in the axis' units, `{ milliseconds }` on a time axis (Python: a `timedelta`), or for `"nearest"`, `{ px }` (Python: `hg.Pixels(n)`). No limit by default. |

| `snap` | Each series reads | The crosshair |
| --- | --- | --- |
| `"shared"` (default) | its point at the value nearest the pointer that any series has | at that value |
| `"each"` | its own point nearest the pointer, ties to the earlier | at the pointer |
| `"previous"` | its last point at or before the pointer | at the latest point read |
| `"next"` | its first point at or after the pointer | at the earliest point read |

- **`within`** is measured from the pointer's value: points farther from
  it are not read, and of those within it the nearest is (with
  `"shared"`, the shared value must be within it).
- **Ties.** Points are as near as they look: their distances are
  compared on screen, from the pointer's own pixel (a cursor shown or
  synced at a value, and the keyboard's, from that value's pixel); on log
  axes 10 is midway between 1 and 100, breaks leave their time out, and
  bands go by their middles. Two distances tie where they differ by at
  most a ten-thousandth of the nearer. Of ties, the earliest is read, the
  least value along the axis, and of points at one value the first row.
  So a pointer within 1/20,000 of the distance from a midpoint reads the
  earlier (0.05 px where the points stand 2,000 px apart), and past that
  the nearer: at a 30-minute view, 0.48 ms past the midpoint of two
  observations 130 ms apart reads the later. `"shared"` snaps to the
  earliest value tied over every series' points, whichever series has
  it. The keyboard's Up and Down land on a series' point the same way,
  and of its points at one value on the one nearer the cursor; picking a
  line names the row it reads alike. 2D `"nearest"` and picking points
  and strokes tie within a thousandth of a pixel instead, as points are
  drawn in 32-bit floats.
- **Limits of ties.** A series sorted along the axis is searched by
  value, then walked outward from its drawn points either side while
  points may tie with the nearer of those two: at most 1,024 drawn points
  each way, those two among them, and past at most 1,024 in a row not
  drawn (missing values, rows a log axis cannot place, rows `where` or
  `continuity` leaves out; rows a break hides are jumped). So where more
  than 1,024 points of a series tie (a million within 0.1 px), the
  earliest of the 1,024 nearest the pointer on each side is read; a drawn
  point past more than 1,024 rows in a row not drawn is not read, even
  where it is nearer than the one read; and points nearer each other than
  about 1e-8 px (on a linear axis 2,000 px long, more on log axes zoomed
  far in) compare as their distances round, so either may be read. Points
  at one value are not capped: of those at the value read, the first
  drawn is read, and at the pointer's own value, the first drawn of a run
  whose first points are not, each found in time proportional to the
  run. Measured by `bench:core` in Node, a reading takes a few
  microseconds where a few points are near the pointer, about 50 µs over
  1,024 tied points, and about 20 ms in the walk's worst case, 1,024 tied
  points each after 1,023 rows not drawn.
- **Gaps.** A series reads nothing at a value inside a gap its
  `continuity` leaves, under every `snap`.
- **Unsorted series** are read by a scan; `"previous"` and `"next"` leave
  them out. Heatmap cells and layout items are read under the pointer
  whatever `snap` says.
- **The keyboard** reads what the pointer would read at the cursor's
  point, under the same `mode`, `snap`, and `within`, and nothing where
  the pointer would read nothing (the point is still announced): along x
  with `"shared"`, every series at its value, those sharing its positions
  at its row, so repeated values are each reached; with `"nearest"`, its
  point alone. Every series is a stop, Up and Down go in screen order at
  the cursor's place, and `i` reads every series listed
  ([Keyboard](accessibility.md#keyboard)).
- **`inspection: false`** has the pointer read nothing: no tooltip, no
  crosshair, and hover and click events without an `inspection` (their
  `pointer` and `target` remain). The keyboard still reads and announces
  points, so hiding inspection never removes keyboard access.
- **Marks that stay out.** `inspect: false` keeps a mark's points out of
  what inspection reads; `pick: false` keeps its items from being event
  targets (and from `clickedRows`), so a click passes through decoration
  to what is under it.
- **Errors.** `within` needs a `mode`, whose units it is in. `"nearest"`
  takes `{ px }` and no `snap`; the axis modes take a number or
  `{ milliseconds }`, which needs a time axis (reported once the chart
  draws: `inspection.within: the x axis is not a time axis; give a
  number`).

## Tooltips

An item or tooltip field whose value text is empty shows its name alone,
including map regions without a color value and values a formatter writes
as `""`. Announcements and SVG titles follow the same rule: `Croatia`,
instead of `Croatia: `. Nonempty values keep their formatting.

The tooltip shows what is at the pointer or keyboard cursor: a heading,
the position (the x value, or y, or what an item's values measure) unless
the chart or a mark says otherwise ([Headings](#headings)), then a row per
series or item,
each value written as its field is ([How inspected values are
written](axes-and-legends.md#how-inspected-values-are-written)): never in
the axis' `format`, which writes tick labels alone. It stands beside the pointer, or beside
the keyboard cursor's point, ringed, with the cursor's series in bold;
where that point is out of view, and in charts following a cursor through
[sync](#sync), at the plot's middle.

| Option | Does |
| --- | --- |
| `tooltip` | `true` (default), `false`, or `{ axisLabels, pin, heading }`. What it lists is what [`inspection`](#inspection) reads; `false` hides the box and the pointer's crosshair, the application's to draw, while the keyboard's cursor still rings its point or outlines its item; inspection goes on for hover and click events. |
| `tooltip.axisLabels` | Labels the crosshair on the axes. |
| `tooltip.pin` | `"click"`: a click or Enter pins the tooltip ([Pinned tooltips](#pinned-tooltips)). |
| `tooltip.heading` | `false`: no heading row in any of the chart's tooltips ([Headings](#headings)). |
| axis `tooltipFormat` | How tooltips, the keyboard, and crosshair labels write values, over the value field's format; ticks keep the axis' `format`. |
| mark `tooltip: { fields }` | More of the row: field names, or `{ field, label?, format? }`. |
| mark `tooltip: { content }` | Each point's row as one line of parts, in place of its name and value ([Content](#content)). |
| mark `tooltip: { heading }` | Parts heading a tooltip that shows one of the mark's points alone ([Headings](#headings)). |
| mark `tooltip: { total }` | A row after the mark's points in a reading along an axis: their sum ([Tooltip totals](#tooltip-totals)). |
| `renderTooltip` | JavaScript only: content of your own, text or a node. |

```ts
createChart(element, {
  locale: "en-US",
  marks: [line(latency, { x: "time", y: "p99", tooltip: { fields: [{ field: "requests", label: "Requests" }] } })],
  x: { tooltipFormat: { weekday: "short", month: "short", day: "numeric" } }, // "Wed, Jan 21"
  y: { title: "ms", tooltipFormat: { style: "unit", unit: "millisecond" } }, // "304 ms"
});
createChart(other, {
  marks: [line(latency, { x: "time", y: "p99" })],
  renderTooltip: ({ points }) => `${points[0]?.text ?? ""} ms`,
});
```

```python
hg.line(daily, x="time", y="p99",
        tooltip=hg.Tooltip(fields=[hg.TooltipField("requests", label="Requests")]),
        y_axis=hg.AxisOptions(tooltip_format={"style": "unit", "unit": "millisecond"}))
hg.Chart(daily).line(x="time", y="p99", tooltip=hg.Tooltip(fields=["requests"]))
```

- **Fields** are checked against the mark's table. Each is labeled and
  written as its [field display](fields.md#tooltips-labels-and-gauges)
  says, under the entry's own `label` and `format`; without one, numbers
  are written as the chart's other numbers, times as the x axis writes
  them, missing values as "–". A format of the wrong kind for its field
  (a number format for a time field) is refused. Marks whose points are
  rows take fields and `content`: lines, areas, bars, points, rugs,
  segments, error bars, candlesticks, waterfalls, heatmaps (calendar
  heatmaps too), map regions and points, 3D points, lines, and surfaces,
  radars, gauges, and custom marks with series. Pies and donuts, funnels,
  treemaps, sunbursts, trees, and links of networks and Sankey diagrams show
  fields for items of one row; networks' and Sankey diagrams' nodes have a
  tooltip of their own
  ([Tooltips of links and nodes](hierarchy-and-flow.md#tooltips-of-links-and-nodes)).
  Histograms, hexbins, box plots, boxen, violins, and contours take
  `content` and `heading` alone
  ([Items that summarize rows](#items-that-summarize-rows)). A Python
  helper's `tooltip` is its chart's,
  with fields for its one mark.
- **`renderTooltip`** text is shown as text, never parsed as markup. It is
  called when what the tooltip is at changes, or the chart's data or
  options do, not on every move; the box keeps its placement, the
  crosshair, and the keyboard's announcements. An inspection's rows are
  rows of the tables as they were when it was made: once the data or
  marks change, the chart inspects them again before calling it.
  React, Vue, and Svelte render their own components there
  ([Frameworks](frameworks.md#tooltips)).

### Content

A mark's `tooltip.content` writes each of its points as one line of parts,
the parts [labels take](marks.md#parts-with-a-look-of-their-own): text,
`{ series: true }` (what the tooltip names the point by: its series, or a
slice's or node's name), `{ value: true }` (its value as the tooltip
writes it, or in its own `format`: a time pattern or Intl date options
write it as a time, other formats as a number), `{ field }` of the
point's row (in its own `format`, else as the field's
[display](fields.md) writes it), and `{ label }` (a field's label), each
in its own `style` (size, weight, slant, color, opacity). The swatch
stays, and `fields` follow under the line. The keyboard's announcements
and `i` read the line in place of the name and value, and inspections
carry it (`point.content`: each part's text and style), as hover events,
`herceg/web` pages, notebook widgets, and Streamlit do.

```ts
const row = [
  { series: true, style: { fontWeight: 600 } }, " ",
  { value: true, format: { number: ".1f" } }, " ",
  { field: "time", format: { time: "%H:%M:%S.%L" } },
] as const;
line(observations, { x: "time", y: "value", series: "series", tooltip: { content: row } });
// pump-a 105.3 11:42:12.318
```

```python
row = [hg.LabelPart(series=True, style=hg.TextStyle(font_weight=600)), " ",
       hg.LabelPart(value=True, format=hg.Format(number=".1f")), " ",
       hg.LabelPart(field="time", format=hg.Format(time="%H:%M:%S.%L"))]
chart.line(x="time", y="value", series="series", tooltip=hg.Tooltip(content=row))
```

- **Where.** The marks that take `fields` take `content`. A point that is
  several rows (a pie slice, a tree node, a link) writes a field's value
  where all of its rows share it, and "–" where they differ, so a column
  repeating a group's manager, or its exact total, in each of its rows
  shows it on the group. The fields naming it (a slice's category, a
  node's path) write its names, and "–" below its own. Bins, boxes, and contours have parts of their own
  ([Items that summarize rows](#items-that-summarize-rows)).
- **Checks.** Parts are typed by the mark's table: a field it lacks is a
  compile error, and in JavaScript `line tooltip.content[0].field: no
  field "temperature"; the table has "time", "series", "value"`. A
  format on `{ series: true }` is reported once, as the chart reports
  errors it draws on through (`onError`, "error" listeners, or the
  console), and the name is written as it is.
- **Loading.** What writes `fields`, `content`, headings, and totals
  loads with the charts whose marks have them, as their first frame draws,
  which does not wait for it. `ready` settles once it has loaded, so
  `chart.inspect()` after `ready` carries them; before that, inspections
  have none. Tooltips and announcements wait for it: the pointer and keys
  that arrive first are played once it is here, as they are while the
  interaction controller loads. Once a chart takes input, an update that
  first gives its marks a `tooltip` on a page where no chart had one draws
  at once, and a tooltip shown before the code arrives shows names and
  values until it does. Charts without them never load it.

#### Items that summarize rows

A bin, box, violin, or contour stands for many rows, so its parts read the
item instead of a row: `{ field }` writes the item's own value of a field
it groups by, and `{ measure }` a number worked out for it.

```ts
histogram(orders, {
  x: "total", y: "discount",
  tooltip: {
    heading: [{ label: "total" }, ": ", { field: "total" }], // Total: $20 – $40
    content: [{ label: "discount" }, ": ", { field: "discount" }, "\n", { measure: "count" }, " orders"],
  },
});
violin(orders, {
  x: "region", y: "total",
  tooltip: { content: [{ field: "region" }, "\nMedian ", { measure: "median" }, "\n", { measure: "count" }, " orders"] },
});
```

```python
chart.histogram("total", y="discount", tooltip=hg.Tooltip(
    heading=[hg.LabelPart(label="total"), ": ", hg.LabelPart(field="total")],
    content=[hg.LabelPart(label="discount"), ": ", hg.LabelPart(field="discount"), "\n",
             hg.LabelPart(measure="count"), " orders"]))
hg.violin(orders, x="region", y="total", tooltip=hg.Tooltip(
    content=["Median ", hg.LabelPart(measure="median")]))
```

| Mark | `{ field }` reads | and writes | `{ measure }` |
| --- | --- | --- | --- |
| Histogram of one field | The binned field; `series` | The bin's edges, "$20 – $40" (a cumulative bar's, from the first edge); the series' value | `count`, `value` |
| Histogram of x and y | Both binned fields | The cell's edges along each | `count`, `value` |
| Hexbin | `x` and `y` | The hexagon's middle | `count`, `value` |
| Box plot, boxen | The category; `series` | Its value | `low`, `q1`, `median`, `q3`, `high`, `count` |
| Violin | The category; `series` | Its value | `min`, `q1`, `median`, `q3`, `max`, `count` |
| Contour | The color field | The band's thresholds, or the line's level | None |

- **`count`** is the rows in the item, whatever its bars or colors measure
  (a weighted sum, a share, a mean). A
  [precomputed box](statistical-charts.md#box-plots) has the count its row
  gives, or writes "–". The other measures are written as the
  summarized field is.
- **`value`** is what a bar or color shows: a count, a weighted sum, a
  share, a density, or a mean, up to its bin where bars are cumulative. It
  is written as the default tooltip writes it (by the axis' `tooltipFormat`
  for bars; a colorbar's own `format` is for its ticks alone), or in the part's `format`: `[{ measure: "value", format: {
  number: ",.0f" } }, " kg in ", { measure: "count" }, " orders"]`.
- **`{ value: true }`** is the item's whole text as the default tooltip
  writes it, and `{ label }` any field's label.
- **Refused:** `fields`, a field the item does not group by (`violin
  tooltip.content[0].field: expected "region"; received "discount"`),
  a measure the mark does not have, and a field on both axes of a cell,
  which has two ranges there (`{ series: true }` writes both).

#### A tree node's levels

Treemaps', sunbursts', and trees' `content` and `heading` take one more part,
`{ path: true, separator? }`: the node's names from the top of the whole
tree down to it, each as its level's field's [display](fields.md) writes
it, joined by `separator` (" / " by default, as the default tooltip names
the node). A node of the first level writes its own name; the middle of a
drilled view writes the levels it stands for, and a tree's "All" its
name. The default tooltip's name is the path joined by " / ", so a part is
for another separator, a prefix of the app's own, or a line of its own:

```ts
createChart(element, {
  tooltip: { heading: false },
  marks: [
    sunburst(classes, {
      path: ["level1", "level2", "level3"],
      value: "size",
      // flare/vis/data
      // 12,345
      tooltip: { content: ["flare/", { path: true, separator: "/" }, "\n", { value: true, format: { number: ",d" } }] },
    }),
  ],
});
```

```python
chart.sunburst(path=["level1", "level2", "level3"], value="size", tooltip=hg.Tooltip(
    content=["flare/", hg.LabelPart(path=True, separator="/"), "\n",
             hg.LabelPart(value=True, format=hg.Format(number=",d"))]))
```

Every other mark refuses it (pies and funnels too: `{ series: true }`
names their items): in TypeScript as a property the part does not have,
in specs `marks[0].tooltip.content[0].path: only treemaps',
sunbursts', and trees' nodes have levels; give { series: true } or { field }`, in Python `line
tooltip content[0] path: ...`. Labels' parts do not take it.

#### Parts of one level

In treemaps', sunbursts', and trees' `content`, `heading`, and labels, every
part but text takes a `level`: it is written for the nodes of that level and
left out for the others. Level 1 is the top level (a path's first field), 2
the nodes under it, and 0 a tree's "All". Levels count in the whole tree,
whatever is drilled into.

A column its group's rows share writes the group's own figure, but the rows
of every node inside the group share it too. A level per column gives each
node its own:

```ts
tree(costs, {
  path: ["team", "service"],
  value: "cost",
  tooltip: {
    // All: $9,120.55, Search: $4,310.20, Search / Index: $1,204.98
    content: [
      { path: true }, ": ",
      { field: "total", level: 0 }, { field: "teamTotal", level: 1 }, { field: "serviceTotal", level: 2 },
    ],
  },
});
```

```python
hg.tree(costs, ["team", "service"], "cost", tooltip=hg.Tooltip(content=[
    hg.LabelPart(path=True), ": ",
    hg.LabelPart(field="total", level=0), hg.LabelPart(field="team_total", level=1),
    hg.LabelPart(field="service_total", level=2)]))
```

Text is written at every level. A node whose parts are all left out has an
empty line beside its swatch (or for its heading), as parts that write empty
text do, so give each level drawn a part. A level deeper than the tree is never written,
and other marks refuse `level`.

### Tooltip totals

A series mark's `tooltip.total` adds a row after the mark's points in a
reading along an axis: **the sum of the values the reading lists of the
mark**. `true` names it "Total"; `{ label, format }` names it and writes it
in a number format.

```ts
line(revenue, { x: "time", y: "revenue", series: "region", tooltip: { total: true } });
line(revenue, { x: "time", y: "revenue", series: "region", tooltip: { total: { label: "All regions", format: { number: ",.0f" } } } });
```

```python
chart.line(x="time", y="revenue", series="region", tooltip=hg.Tooltip(total=True))
chart.line(x="time", y="revenue", series="region", tooltip=hg.Tooltip(
    total=hg.TooltipTotal(label="All regions", format=hg.Format(number=",.0f"))))
```

- **Which marks.** Lines, filled areas, bars, points, and custom marks
  whose values are numbers: one value field, or several, each a series.
  Category values (points of a category `y`, which inspections read as
  band places), times, and ranges (bands of `y1` and `y2`, error bars,
  candlesticks, segments, custom marks spanning two fields) have no total
  and are refused, as `point tooltip.total: y "region" is a category
  field, whose points have no sum; drop total`. Python refuses them as it
  builds the chart, and specs refuse bands as they are read; JavaScript
  refuses them on the first frame drawn with the tooltip code, which loads
  for any mark with a `tooltip` (see Loading under [Content](#content);
  `ready` and `chart.loading` wait for it), not as the mark is made. Other
  marks' tooltips do not take it. The
  chart's tooltip has no total: marks on two y axes, or a band and its
  line, would sum unlike values.
- **What it sums.** The points the tooltip lists, in their source units,
  one point too. Series the legend hides, and series reading nothing at
  the place (none there, a missing value, a gap), are left out; `count`
  says how many were summed. A stack's points carry their own values, so
  its total is its height (a signed stack's, its net sum); a normalized
  stack's carry their raw values beside their shares, so its total is the
  raw sum. Under `snap: "each"` the points may stand at different places,
  and the total sums them all. Mode `"nearest"` and items read one point,
  which has no total.
- **How it is written.** As the mark's points' values are: the axis' own
  `tooltipFormat`, else the value field's display's format, else as the
  axis writes values (a normalized stack's, as its raw values are, over the
  chart's numbers). Where the mark's value fields' displays differ
  (`y: ["revenue", "units"]`), as the axis writes values. A display's mappings name
  single values and do not write a sum. `format` replaces all of it; a time
  format is refused (`totals are numbers; give a number format`). A
  sum of zeros writes 0, and a sum too large for a number shows no row.
- **Where it shows.** The built-in box draws it after the mark's points
  and their fields, label left and value right, in bold, without a swatch.
  The keyboard's `i` reads it after them ("…; west 70; Total 250").
- **Inspections carry it** as `inspection.totals` (each mark's `{ mark,
  markId, label, value, text, count }`, in the marks' order; absent where
  no mark has one): `chart.inspect()`, hover, click, and context-menu
  events, `renderTooltip`, `herceg/web` pages, notebook widgets,
  Streamlit, and Python (`hg.Inspection.totals`, `hg.InspectedTotal`).
  A link of a reading's own, as a dashboard's "Orders on this day", stays
  `renderTooltip`'s, which reads the total there.

### Headings

A tooltip's first row is its heading: the place it reads, the x value or
what an item's values measure. The chart and its marks change it:

- **The chart's `tooltip: { heading: false }`** leaves the heading out of
  every tooltip of the chart: shared readings, items, pinned tooltips, the
  keyboard's, and those of other panels and of charts following its
  cursor. The rows follow at once: a dashboard's rows without a time, or
  rows whose content already says when.
- **A mark's `tooltip.heading`** heads a tooltip that shows one of its
  points alone, in place of the place: with `inspection: { mode:
  "nearest" }`, an item (a slice, a node), a pinned item, or a reading of
  one series. It takes the parts `content` takes, written from that
  point's row: a range item's id, its category, or its ends
  (`[{ field: "start" }, " – ", { field: "end" }]`).

Whose heading shows: the chart's `false`, else the heading of the one
point a tooltip shows, else the place. A tooltip of several points keeps
the place, though their marks have headings: one taken from the first
would change as the legend hides series.

```ts
// A range item headed by its own id where it is read alone.
custom(forecasts, {
  itemKey: "id", x: ["start", "end"], y: "id",
  tooltip: { heading: [{ field: "id", style: { fontWeight: 600 } }], content: [{ series: true }, ": ", { value: true }] },
  draw,
});
// Rows without a heading.
createChart(element, { tooltip: { heading: false }, marks: [line(observations, { x: "time", y: "value", series: "series", tooltip: { content: row } })] });
```

```python
hg.Chart(observations, tooltip=hg.Tooltip(heading=False)).line(
    x="time", y="value", series="series", tooltip=hg.Tooltip(content=row))
chart.point(x="start", y="end", tooltip=hg.Tooltip(heading=[hg.LabelPart(field="id")]))
hg.scatter(df, x="start", y="end", tooltip=hg.Tooltip(heading=False, content=row))
```

- **Announcements keep the place.** The keyboard still says where the
  reading is, and `inspection.label` stays the place; where it reads one
  point whose mark has a heading, it says that heading first ("C-12.
  rates: 21.4 – 22.8 at 21.4"), so what names the point in the box is
  heard too. Inspected points carry their mark's heading whether or not
  the box shows it (`point.heading`: each part's text and style, as
  `point.content`), in hover, click, and context-menu events,
  `renderTooltip`, `chart.inspect()`, `herceg/web` pages, notebook widgets,
  Streamlit, and Python (`hg.InspectedPoint.heading`). Titles in static
  SVG, which read one point each, are headed the same way.
- **Checks.** Parts are typed and checked by the mark's table, as
  `content`'s are (`custom tooltip.heading[0].field: no field "name"; the
  table has "id", "start", "end"`). One place says there is no heading,
  the chart: a mark's `heading: false` is a compile error, in specs
  `marks[0].tooltip.heading: no heading is the chart's choice; give
  heading: false to the chart's tooltip`, in Python `line tooltip
  heading: False is the chart's; give it to the chart's tooltip`; parts
  on the chart's tooltip are refused the other way round.
- **Python's one `hg.Tooltip`** serves both: a one-call helper gives
  `heading=False` to its chart and heading parts to its mark, beside
  `content`; `herceg.express` takes `tooltip=hg.Tooltip(heading=False)` as
  a chart option (its marks write their statistics).
- **Loading.** Headings are written by the code that writes `content`,
  loaded the same way.

## Pinned tooltips

With `tooltip: { pin: "click" }`, a click on what the tooltip shows pins
it there, and Enter pins it at the keyboard cursor. A pinned tooltip
stays as the pointer moves on, takes the pointer and the focus, so links
and buttons in `renderTooltip` content work, and is a group named
"Pinned tooltip". Tooltip fields whose [field display](fields.md#links)
gives a link are links there, opening in a new tab or window. Content
drawn again as the data changes keeps the focus: on the control it was
on where the new content has that control, else on the link in its
place, else on the tooltip. Escape, a click outside it (off the data, or outside
the chart), or a second click where it is pinned lets it go, and the
focus goes back to the chart.

```ts
const chart = createChart(element, {
  marks: [line(sales, { id: "sales", x: "day", y: ["east", "west"] })],
  tooltip: { pin: "click" },
  renderTooltip: (inspection) => {
    const link = document.createElement("a");
    link.href = `/days/${inspection.value}`;
    link.textContent = "Open the day";
    return link;
  },
});
chart.on("pin", ({ at, cause }) => cause !== "api" && saveView({ pinned: at }));
chart.pin({ value: Date.UTC(2025, 3, 1), axis: "x" }); // restores a pin the page saved
```

```python
chart = hg.line(sales, x="day", y=["east", "west"], tooltip=hg.Tooltip(pin="click"))
widget = chart.widget()
widget.on_pin(lambda pinned: print(pinned))
widget.pin(value=datetime(2025, 4, 1), axis="x")
```

- **What it is pinned to.** With the inspection's mode `"nearest"`, or
  on a layout item (a slice, a node), the item itself: it follows the item
  by its key as data changes and goes when the item does. With
  `"nearest-x"` or `"nearest-y"`, the value on that axis the tooltip read
  where it was clicked (`{ value, axis, panel }`; Enter's, at the keyboard
  cursor), even where the line clicked is nearer another of its points:
  every series is read there again as data changes. Either hides while out of view, zoomed or panned away, and
  shows again with it; meanwhile no other tooltip shows. A change of the
  inspection's mode lets it go.
- **What pins.** An item the inspection reads: a series' point, a layout
  item, a custom mark's item. Annotations and marks with `inspect: false`
  pin nothing, nor do a map's regions and points and 3D points and lines,
  which the tooltip reads; a click there, or off the data, lets a pin go. Along an
  axis, an item the inspection at its value does not read (a heatmap's
  cell, a point placed in the plot's own units, a right-axis point under
  `"nearest-y"` beside left-axis series) pins nothing.
- **From the application.** `chart.pin({ item } | { value, axis?, panel? }
  | null)` pins or lets go as a click would, reported as a `pin` event
  with cause `"api"`; `chart.pinned` reads where it is. `item` takes a key
  from an event or a reference (`{ mark: "sales", item: [...] }`);
  `value`, a number, epoch ms on time axes, or a category's name; `axis`
  is the inspection's by default; `panel`, needed in charts of several, a
  panel's key. Pins asked for before the first frame wait for it, and
  `pinned` reads them at once; one that then finds nothing to read is
  reported let go. A pin at a value nothing reads lets any pin go.
- **Options.** `tooltip.pin` with `inspection: false` is refused: nothing
  is inspected to pin.

## Dragging rules

A rule at a value with `drag: true` can be dragged along its axis. While
it moves, it is drawn at the pointer and the chart reports `itemMove`
with `phase: "preview"` once a frame; on release, `"commit"`; on Escape
or a lost pointer, `"cancel"`, and the rule goes back. Its `position` is
the value in data (`{ y }` for a horizontal rule, `{ x }` for a vertical
one; epoch ms on time axes), `markId` the rule's `id`; a rule on
another value axis than y adds its `axis` (`"right"`, or a name of
[`yAxes`](axes-and-legends.md#more-value-axes); Python `ItemMove.axis`),
and one in a subplot or facet `panels: [id]` (every report of the drag,
its cancel too, names the panel it began in). A
press on a dragged rule neither pans nor brushes nor clicks, and touches
on it move it rather than scroll the page. The drag is its pointer's:
another finger neither moves nor ends it. A rule that the options take
away, or whose subplot or facet goes, goes back with a cancel.

The value stays the application's: a rule has no state of its own. After
a commit the next frame draws the rule where its options say: where the
listener set it (accepted), back where it was (rejected), or nowhere (the
rule removed).

Give the value back on commit, not on every preview. While the rule
moves, the chart draws it at the pointer itself; an application that
updates the chart with each preview's value (framework state set from
every `itemMove`) has the chart build and draw each move a second time,
about twice the work of the move. To show the value while it moves (a
readout beside the chart), read the preview's `position`
([React, Vue, and Svelte](frameworks.md#a-rule-the-user-drags)).

```ts
let threshold = 250;
const marks = () => [line(latency, { x: "time", y: "p99" }), rule({ id: "threshold", y: threshold, drag: true })];
const chart = createChart(element, { marks: marks() });
chart.on("itemMove", ({ markId, phase, position }) => {
  if (markId !== "threshold" || phase !== "commit" || position?.y === undefined) return;
  threshold = Math.round(position.y); // accepted, rounded
  chart.update({ marks: marks() });
});
```

```python
chart = hg.Chart(latency).line(x="time", y="p99").rule(y=250, id="threshold", drag=True)
widget = chart.widget()
widget.on_item_move(lambda move: move.phase == "commit" and widget.update_rule("threshold", y=move.position.y))
```

Rules over a table move with their rows and refuse `drag`
(`rule drag: rules over a table move with their rows; drag a rule of a
value`); so do rules placed by a share of the plot or by pixels. The
pointer over a dragged rule shows the resize cursor along its axis.

## What a click does

A click or Enter on a chart does at most one of the chart's own actions,
in this order, so one click is never two that conflict:

1. inside a pinned tooltip: its content's own (a link, a button), nothing
   of the chart's;
2. on a legend entry: the legend's `action`;
3. on a tree's item where `zoom` drills: drilling;
4. otherwise, about the item picked: the selection (`interaction.select`)
   and the pin (`tooltip.pin`), each as it would alone, so a chart with
   both selects and pins the same point with one click. A click that
   picks no item clears the selection and lets the pin go.

A leaf of a tree, which drills nowhere, is selected and pinned as other
items are. The `click` event follows in every case.

**The pointer cursor** shows where one of these acts: over a node that
drills, a drilled tree's middle (which goes up), an item
`interaction.select` selects (an item of a series, with `"series"`), an
item a click pins, an item whose rows a row selection's clicks select,
and a legend entry; not where a press clicks nothing (outside the plot,
except on an axis label, or where a mouse drag is bound to the crosshair
`cursor`). Elsewhere the chart sets none, so a cursor the
application sets on an element around the chart shows (from `hover`'s
target, say); a rule with `drag` keeps its resize cursor. A chart whose
clicks act reads what the pointer is on as an inspecting chart does, once
a frame while it moves and again when the scene changes: a move shows
values playing at their end first, and a resting pointer keeps changed
values from moving ([Animation](#animation)), so the cursor reads what is
drawn. Touches and drags show none.

**Items a click listener acts on.** A `click` listener's own action (an
order that opens, a row that links somewhere) is the application's, so
the chart cannot tell where it applies. `interaction.clickable` says
where: while a `click` listener is on, the pointer cursor shows over the
items it declares as well. It changes nothing else: every click is
reported as before, and a declaration never hides the cursor where one
of the chart's own actions applies.

- `true` declares every item picking finds.
- A list of rules, `{ mark, item?, series?, where? }`, declares the
  items of `mark` (its `id`) that the rule's other keys all match: the
  item `item` names and the items of the series `series` names, as
  [selection references](#selections) name them (`item: ["Coca-Cola"]`,
  `series: "Europe"`), and the items whose row passes `where`.
  An item matches when one rule matches. `where` reads the item's own
  row, or the one row it stands for (a pie's slice, a treemap's leaf);
  items of no single row (a histogram's bin, a stack's total) match no
  `where`. A network's rules say which table `where` reads, its nodes
  or its links (`table: "nodes"` or `"links"`), and declare only those
  items, where one table holds both too.
- In JavaScript, a function of the picked item (the `target` a `click`
  reports) returns whether it is declared. It is called on pointer moves
  and must not throw; a function that throws declares nothing, and its
  error goes where the chart's scheduler reports errors. The target's
  `provenance` and `rows` are worked out only when the function reads
  them; `rows` can take a pass over the table at each move, so decide
  from `provenance` where it says enough. A function is not portable:
  specs and Python take `true` and rules.

```ts
const chart = createChart(element, {
  marks: [point(orders, { id: "orders", x: "day", y: "total" })],
  interaction: { clickable: [{ mark: "orders", where: col("status").eq("open") }] },
});
chart.on("click", ({ target }) => {
  if (target?.kind === "item" && target.markId === "orders" && target.row !== undefined)
    openOrder(orders.value("id", target.row));
});
// A function reads the application's own state; update with a new one when that changes.
chart.update({ interaction: { clickable: (target) => target.markId === "orders" && canOpen() } });
```

```python
chart = hg.Chart(orders, clickable=[hg.Clickable("orders", where=hg.col("status") == "open")])
chart = chart.point(x="day", y="total", id="orders")
widget = chart.widget()
widget.on_click(lambda click: click.target and click.target.mark_id == "orders" and open_order(click.target.row))
```

The declaration is read again when a listener comes or goes, when the
options change, and when the data or the drawing changes, so the cursor
over a resting pointer follows them. A chart refuses a rule whose `mark`
no mark has, an item key part or series of the wrong shape, and a
network's `where` without its `table` (`interaction.clickable[0].table: a
network's where reads its nodes or its links; give table "nodes" or
"links"`). Rules with `where` load the expression compiler when a chart
on the page first has one, and match nothing until it has loaded; a
`where` naming no column or giving no condition is then reported as the
chart's errors are (`onError`, `"error"`) and declares nothing, and from
then on the chart's options refuse it at once. Python sends the columns
rules read, and refuses a `where` naming no column or giving no condition
when the chart is made; a widget's `update(clickable=...)` refuses one
too, and one reading a column the chart did not send (through a derived
table's source too).

The keyboard matches the pointer: where the focused item is declared and
Enter does none of the chart's own actions (zooming to a brush, drilling),
its announcement ends "Press Enter to activate.", and Enter reports the
same `click`, with `cause: "keyboard"`. A tap reports one click, and shows
no cursor.

**Controls' buttons.** Trees that drill, maps, networks, and 3D charts show
a toolbar of buttons (drill out, zoom, pan, turn, reset) while the pointer
or focus is in the chart. If the row is wider than the chart, or than its
subplot, one button opens a menu inside the chart: above the button, or,
where not every action fits there and the chart is wide enough, beside it
with the chart's whole height, scrolling where it is taller than its room.
Enter, Space or Down opens it. Up and Down move between actions, Escape
returns to the button and Tab leaves the menu. Buttons and menu keep clear of
a street map's credit, and a map's buttons keep off its insets, which have
their own. A pointer over a button still reads the data under it. If even the
one button cannot fit beside them in the chart, or in its subplot, as in a
very small map whose credit wraps, the toolbar stays hidden.
`interaction: { toolbar: false }` also hides it. In
both cases the keys and gestures stay (a drilled tree still goes up on its
middle, Backspace, and 0). The option is the chart's: panels take no
`toolbar` of their own.

The buttons are 24 px wide and high. Where the page's primary pointer is a
finger (`(pointer: coarse)`), they and the menu's entries are 44 px; a
laptop with a trackpad and a touch screen keeps 24 px. The chart's other
controls follow the same rule ([Accessibility](accessibility.md#what-every-chart-has)).
A chart takes the size as it is drawn. A touch that finds the buttons hidden shows them, and
the next one presses.

## Events

`on(event, listener)` returns a function that stops listening. Events
report changes only.

```ts
const stop = chart.on("select", ({ selection, phase }) => {
  if (phase === "commit" && selection?.kind === "brush" && selection.x) detail.setViewport(selection.x);
});
chart.on("viewport", ({ views, cause }) => cause !== "sync" && save(views));
chart.on("click", ({ target }) => {
  if (target?.kind === "item" && target.markId === "orders" && target.row !== undefined)
    openOrder(orders.value("id", target.row));
  // y labels are axis labels too: check the scale as well as the layer.
  if (target?.kind === "axisLabel" && target.scale === "x" && target.layer === "major") zoomToDay(target.value);
});
chart.on("contextMenu", ({ pointer }) => pointer.inPlot && addAnnotation(pointer.values));
```

| Event | Reports |
| --- | --- |
| `viewport` | One whole change of view: `viewRevision`, `cause`, `revision`, `panel`, the scale instances changed (`scales`), each panel's whole view (`views`), and the chart's whole view as the option takes it (`state`). A map's or network's view is its plane's ranges. |
| `select` | The `selection` ([Selections](#selections)), its `phase` (`"preview"`, `"commit"`, `"cancel"`), a brush's `owner` (scale instances and panels), `cause`, `revision`, the selection committed (`state`), `conditions` (each table's condition, and its `source` through [derived tables](data.md#derived-tables)), and with `rowSelection`, `rows` per table. |
| `hover` | The pointer moved over the chart, or what it or the keyboard cursor is on, or what inspection reads there, changed: an input event (below), [once a frame](#when-hover-is-reported). A cursor another chart shares (cause `"sync"`) or `showCursor` shows (`"api"`) reports once drawn. |
| `click` | A press released without moving on a plot, an item, an axis label, or a legend entry, or Enter on the keyboard cursor (cause `"keyboard"`): an input event; with `rowSelection`, `rows`. |
| `contextMenu` | A secondary press (a right click, a long press): an input event with its `pointer`. While a listener listens, the browser's own menu stays off the plots and items (not off axes or legends). |
| `edge` | A view near an end of its extent: `scale`, `instance`, `panels`, `side`, `domain`, `bound`, `cause`. |
| `rowSelection` | A bound channel changed, by any writer: `table`, `channel`, `selection`, `phase` (the writing gesture's, another chart's live brush's too), `cause` (this chart's gesture, click, or key, or `"sync"` for another writer), and `revision`. |
| `visibility` | Series hidden or shown: `hidden`, `cause`, `revision`, `panels` for panels' own legends, and the whole state (`state`). |
| `camera`, `drill`, `itemMove` | A 3D chart turned; a tree drilled (with its whole `state`); a network node moved, or a [rule dragged](#dragging-rules) (`markId`, `phase`), each with `cause` and `revision`. Subplots' carry `panels: [id]`. They also follow `setCamera`, `setDrillRoot`, `setItemPosition`. |
| `pin` | The tooltip was [pinned](#pinned-tooltips) or let go: `at` (null when let go), its `inspection`, `cause`, `revision`. |
| `render` | A frame of the data, or a selection over it, was drawn, for the application's own overlays that follow the panels: the `revision` on screen. |
| `error` | A `ChartError`, once per failed change. |

**Causes and revisions.** A `cause` says what made a change:
`"pointer"` (a drag, pinch, or click), `"wheel"`, `"keyboard"`, `"api"`
(a call such as `setViewport` or `showCursor`), `"sync"` (another chart in
the group, or another writer of a bound row selection), `"data"`, or
`"options"`. A brush whose written rows another change replaces goes with
that change's cause: a click's, a key's, or `"sync"`. `chart.revision` counts changes of options, data, and state
(views, selection, bound row selections, visibility, drill roots,
cameras, moved nodes); each state event carries the revision its change
made, `render` the revision a frame drew, and `hover` and `click` the
revision of the frame the pointer or key acted on. Each state event also
carries the `basis` a [conditional write](#chart-state) gives as
`expected`. A change is on screen
once a `render` of its revision or a later one arrives
(`chart.drawnRevision` reads the last, undefined until a frame draws; a
change that fails to draw never renders):

```ts
chart.on("select", ({ revision }) => {
  const stop = chart.on("render", (frame) => {
    if (frame.revision < revision) return;
    stop();
    saveSnapshot(chart); // the selection is drawn
  });
});
```

**Input events** carry `pointer`, `target`, `inspection`, `cause`, and
`revision`:

- `pointer`: `x` and `y` in the chart's pixels, the `panel` it is over,
  `inPlot`, its `values` on the panel's axes (epoch ms on time axes,
  through breaks; a fractional band index on category axes), and its
  `categories`: on category axes, the nearest band by name
  (`pointer.categories.x`, `"Mon"`): the band it is in, the nearer of two
  it is between, and the first or last beside them, in the room a band
  axis keeps past its outer bands. It names one wherever the pointer is
  within the plot's span along that axis, and none beyond it; in a chart
  of one panel, under the plot too (over the x axis' labels). Off the
  plots of facets or subplots the pointer is over no panel and reads no
  axis; over a tick label there, the `target` names its category.
  Undefined for the keyboard and for cursors other charts share.
- `target`: what input addresses there, picked as described below, by
  `kind`:

  | `kind` | Fields |
  | --- | --- |
  | `"item"` | `mark` (its index), `markId`, `item` (a key that stays the item's from frame to frame), `series`, `row`, `panel`, `box` |
  | `"axisLabel"` | `panel`, `scale`, `layer` (`"major"` or a tick layer's id), `value`, `category`, `text`, `box` |
  | `"legendEntry"` | `key`, `label`, `panel` (a subplot's legend), `references` (the series and layout items it stands for) |
  | `"plot"` | `panel`: a plot where no item is |

  `row` is the position of the item's row in its mark's table. A layout
  mark's item (a slice, a stage, a tree's node, a link, a radar's or a
  gauge's value) has one where it stands for one row; one of several, and a
  bin or a cell, has none: `rows()` gives them.

- `inspection`: what [`inspection`](#inspection) reads there; undefined
  where it reads nothing, and for the pointer with `inspection: false`.
  A reading along y on another value axis than y names it in `scale`
  (`"yRight"`, or a value axis of `yAxes`), whose units `value` and
  `label` are in.
  A point of a pie slice, a funnel stage, or a tree's node carries
  `names`, its raw names from the top (a node's path below the whole
  tree's root, drilled or not), as `renderTooltip` and `chart.inspect`
  give them too.
- `revision`: the frame the input acted on, what the user saw.

**What a clicked item stands for.** On `click`, `contextMenu`, and Enter
(never on `hover`), an item target also carries `provenance` and `rows()`,
taken as the input found them:

```ts
const days = table({ day: dayStarts, region, revenue }, { name: "days" });
const monthly = derive(days)
  .bin("day", { bins: monthStarts, as: "month" })
  .aggregate({ by: ["month", "region"], ops: { revenue: sum("revenue") } })
  .table();
const chart = createChart(element, { marks: [bar(monthly, { x: "month", y: "revenue", series: "region" })] });
chart.on("click", ({ target }) => {
  if (target?.kind !== "item" || !target.provenance) return;
  const { groups, condition, source } = target.provenance;
  // groups: [{ field: "month", value: <Feb 1> }, { field: "region", value: "North" }]
  // source: { table: "days", condition: ["and", ["and", [">=", ["field", "day"], <Feb 1>],
  //   ["<", ["field", "day"], <Mar 1>]], ["==", ["field", "region"], "North"]] }
  if (source?.condition) drillToDays(source.condition); // a product's query
  else if (condition) detail.setQuery({ filter: condition }); // a row view of the same table
  const { table, positions } = target.rows!();
});
```

- `groups`: what the item groups by on its mark's table, `{ field, value }`
  or an interval `{ field, from, to, closed? }` (`from` included, `to`
  excluded, and included too where `closed`: the last bin of a binning),
  with `time: true` where the field holds times (epoch ms):

  | Item | Groups |
  | --- | --- |
  | A bar without `itemKey` | its position's value, then its series field's value |
  | A row of a mark with `itemKey` | its `itemKey` value |
  | Any other row | none (its condition is null) |
  | A histogram's bin | its interval (a cumulative bin's from the first edge), its series' value, and with `weight`, the usable weights (0 up to the largest number) |
  | A 2D histogram's cell | its bin along `x` and along `y`, and with `weight`, the usable weights |
  | A hexbin's hexagon | none (its condition is null: no condition on `x` and `y` says which rows a hexagon holds); `rows()` gives exactly its rows |
  | A heatmap's cell | its `x` and `y` values, and finite `color` values (the largest negative number up to the largest); cells between `x1` and `x2` and calendars' days have none |
  | A box, violin, or boxen shape | its category, its series' value, and finite values of the field the statistics count (a precomputed box's five statistics; none where other boxes share its category) |
  | A pie's slice | its category, and with `value`, positive values (the least positive number up to the largest) |
  | A funnel's stage | its category |
  | A radar's value | its spoke's category, its series' value, and finite values of the field it combines (a spoke per field has no category) |
  | A gauge's value | none (its condition is null); `rows()` gives the row whose value it shows |
  | A treemap's, sunburst's, or tree's node | each level's field at its name, from the top (trees of `node` and `parent` fields have none) |
  | A Sankey link | its `source` and `target` names, and with `value`, positive values; a node has none |

  In a facet's panel the facet's values follow, where the facet splits the
  mark. With the view's filter, groups say the item's rows exactly; where
  none do, `groups` is empty (a row without `itemKey`, a Sankey node).
- `condition`: exactly the item's rows of its mark's table, as a portable
  expression: its groups and its mark's view's filter, and for a Sankey
  node, the links drawn into and out of it. Null where no condition says
  which rows: a row without `itemKey`, a view restricted to a row set, a
  calendar's day. A condition is never approximated.
- `source`: where the mark's table is [derived](data.md#derived-tables), the
  condition written on the table it was derived from first of all, by
  that table's `name`, through each step; null there where no condition
  says the rows (a rolling window's). Undefined for a table not derived.
- `rows()`: the item's rows of its table now, `{ table, positions }`: its
  row; every row sharing its `itemKey` value, or its bar's position in its
  series; an aggregate's, a cell's, or a layout item's rows as a click
  selects them (a network node's of its nodes table); each within its
  panel and view, with or without a condition. They are kept by identity: rows appended since are not among
  them, rows dropped since are left out, and after a reset there are none.

Provenance is worked out once per click, by code that loaded with
picking; hover never computes it. The `select` event's `conditions` say
items, series, and brushes the same way, each with its `source` where its
table is derived. `herceg/web` pages and Python receive the same
expressions (`event.target.provenance`); `rows()` stays in the browser.

Items are picked as the frame on screen drew them, by one rule: the
nearest stroke or point within reach wins, measured to its edge; where
the pointer is inside several strokes, the one whose centre line is
nearest. The search goes down to the first fill the pointer is inside.
Marks are searched from the top of the paint order (`zIndex`, then as
listed, the last painted first). Lines, rules, outlines, error bars, and
points within reach are candidates: within a point's radius plus 4 px
(8 px for touch), within half a line's stroke plus 4 px of a segment
drawn, within 4 px of a rule. The first fill holding the pointer (a bar,
bin, box, cell, filled candle body, region, area, slice, or text; a
hollow candle body is reached at its outline) ends the search and is
picked unless a candidate above it was found; a fill's edge near the
pointer counts as a candidate only where no fill holds it. A point's
glyph the pointer is inside covers what is under it as a fill does, and
of candidates as near, the topmost wins. So a click where crossing lines
overlap takes the line whose centre is nearest, whichever is drawn over
the other; a rule inside a thick line is taken on its own stroke and the
line around it; a line over a band is reached from inside the band; and
an area's outline is reached over its own fill. Error bars, rugs, contour
lines, and violins' outlines are found by their marks' own lookups, and
where the pointer is inside one of them, paint order decides. A draggable rule within reach is taken before anything else. Nothing outside a mark's clip is
picked, and strokes are reached only where the clip shows them; lines
and rules of no width draw nothing and are not reached, though a rule's
label is. A line's item is the observation it draws nearest the pointer
along its axis, also where it is drawn reduced or stepped. Input that
arrives after the data changed and before the next frame waits for that
frame, and names what it drew; a target's `row` follows the row picked.
Marks with `pick: false` are passed over. Picking loads with the first
listener of `hover`, `click`, or `contextMenu`, or a row selection taking
clicks.

**Inspection points.** Each point of an inspection (`InspectedPoint`) has:

- `mark` (the mark's index), `markId`, and `key` (an opaque series or
  item key);
- `label`, what the tooltip names it by, and `color`, its swatch's;
- `value`, and `text`, the value as the tooltip writes it;
- `px` and `py`, where it is drawn, in the chart's pixels;
- `row`: the position of its row in the mark's table, which
  `table.value(field, row)` reads and a `RowSet` adds. Points that are no
  one row (bins, box groups, slices, stages, tree nodes, network and
  Sankey nodes and links) have none. Positions shift as a stream drops
  rows, so read a row in the listener that receives it;
- `fields`, the row's fields its mark's `tooltip.fields` shows;
- `content` and `heading`, where its mark's tooltip writes them
  ([Content](#content), [Headings](#headings)): each part's text and
  style;
- `names`, for an item of a pie, funnel, treemap, sunburst, or tree: its raw
  names from the top.

Beside its points, a reading along an axis carries `totals` where a
mark's tooltip asks for one ([Tooltip totals](#tooltip-totals)).

**Keyboard selections.** Shift with the arrow keys selects a range along
the axis the keys step along; Enter zooms to it where zoom is on; Escape
clears. Selections are announced, the keyboard's and the pointer's alike
([Accessibility](accessibility.md#selections)). Without a selection to zoom to, Enter
is a `click` on the keyboard cursor's point (cause `"keyboard"`, no
`pointer`).

### When hover is reported

- **Moving.** While the pointer moves over the chart, margins and axes
  included, `hover` reports once a frame with its latest place and
  values: moves between two frames are one report.
- **At rest.** Again whenever what it is on or reads changes (data
  streamed under it, a view moved under it).
- **Leaving.** Once, with no pointer.
- **`inspection: false`.** The same reports, without an inspection.
- **Keys.** The keyboard cursor reports as each key moves it.

Each frame reads every chart's pointer against the frame on screen, then
reports, then draws. What a listener changes synchronously (data,
options, or state, of this chart or another) is drawn in the frame of
the move:

```ts
const DAY = 86_400_000;
let day: number | undefined;
chart.on("hover", ({ pointer }) => {
  const x = pointer?.values.x;
  const at = x === undefined ? undefined : Math.round(x / DAY) * DAY;
  if (at === undefined || at === day) return;
  day = at;
  rebaseAt(at); // writes the lines' columns: drawn in this frame
});
```

- **After the draw.** A pointer whose scene changed reports again where
  what it reads changed, and what listeners change then draws in the next
  frame. So a listener that changes what it reads every time runs once a
  frame, never in a loop. Write only what changed: writing a column with
  the values it holds is still a change, drawn and reported again.
- **Streaming data.** Where the data changed since the frame on screen,
  the pointer is read once that frame draws the change, and a listener's
  change shows a frame later.
- **Read before reporting.** Every chart's read is taken before any
  listener runs. A listener that draws a chart at once (`render()`) gets
  that chart's newer hover instead of the one read before.
- **Shared cursors and leaving** report once drawn, after the frame.
- **Another copy of herceg** on the page (each bundle that includes its
  own, as notebook widgets do) runs frames of its own: what a listener
  changes in its charts draws in their next frame.
- **React, Vue, and Svelte.** State a handler sets renders when the
  framework commits it, usually after the frame; changes that must draw
  with the move go to the chart: its tables, or the handle.
- **Python** hears the latest hover at most every 100 ms, and what a
  callback changes draws once it reaches the browser.

## Selections

A chart has one selection at a time (`ChartSelection`), of one of three
kinds; each replaces the others.

| `kind` | Made by | Holds |
| --- | --- | --- |
| `"brush"` | Dragging with `interaction.brush`, Shift with the arrow keys, `select` | `x` and `y` ranges in data values (epoch ms on time axes, band indices on category axes), a lasso's outline (`lasso`), and the `panel` it was drawn in where panels have scales of their own |
| `"items"` | A click or Enter with `interaction.select: "items"` | `items`: the keys of bars, points, a line's observations, bins, cells, and layout items |
| `"series"` | A click or Enter on an item with `interaction.select: "series"` | `series`: series keys |

```ts
import { createChart, point } from "herceg";

const chart = createChart(element, {
  marks: [
    point(cars, {
      id: "cars",
      x: "weight",
      y: "mpg",
      series: "origin",
      selected: { stroke: "#111", strokeWidth: 2 },
      unselected: { opacity: 0.1 },
    }),
  ],
  interaction: { select: "series", brush: { shape: "xy", edit: true, clear: "double-click" } },
});
chart.on("select", ({ selection, phase }) => {
  if (phase !== "commit" || selection?.kind !== "series") return;
  // Keys, typed with the references `select` takes too: narrow before reading one.
  const origins = selection.series.map((key) =>
    typeof key === "string" ? chart.referenceOf("series", key)?.series : key.series,
  );
  showOrigins(origins); // ["Europe"]
});
chart.select({ kind: "series", series: [{ mark: "cars", series: "Europe" }] });
```

```python
chart = hg.Chart(cars, select="series", brush=hg.Brush("xy", edit=True, clear="double-click"))
chart.point(x="weight", y="mpg", series="origin", id="cars",
            selected=hg.Look(stroke="#111", stroke_width=2), unselected=hg.Look(opacity=0.1))
```

- **Clicks.** With `select`, a click selects the item under the pointer,
  or its series, alone; Shift with a click adds or removes it. A click on
  the only one selected, or off the data, clears (a brush is cleared as
  its own `clear` says). Enter on the keyboard cursor's point does what a
  click does, and both are announced alike, by the item's tooltip line
  with a count where several are selected
  ([Accessibility](accessibility.md#selections)). An item is only its
  mark's: another mark's point of the same row is not selected.
- **Legends.** With `legend: { action: "select" }` (or a guide legend's
  `action`), a legend entry selects the series it names instead of hiding
  them: alone, or with Shift added or removed; a press on the one selected
  clears. Entries dim while others are selected, and their buttons are
  named by what a press does: "Select", "Select only", or "Deselect". `action: false` makes entries do nothing of the chart's own,
  `click` still reporting them.
- **Setting it.** `chart.select` takes a selection of any kind; a brush's
  x range alone may be a pair (`chart.select([from, to])`). Items and
  series are named by the keys events give (`target.item`,
  `target.series`), or by references to a mark's `id`:
  `{ mark: "bars", item: ["Coca-Cola"] }` (a bar keyed by its category),
  `{ mark: "delays", item: [[0, 10]] }` (a histogram's bin from 0 to 10),
  `{ mark: "flows", item: [{ missing: "from" }, "South"] }` (a Sankey
  diagram's link from its node of rows missing a source,
  [Fields sharing nodes](fields.md#fields-sharing-nodes)),
  `{ mark: "cars", series: "Europe" }`, and for a mark of several value
  fields split by a series field, a pair:
  `{ mark: "money", series: { field: "cost", value: "South" } }`
  ([Marks](marks.md#value-fields-split-by-a-series-field)). The chart
  keeps and reports keys, in one order; an empty list is no selection.
  `chart.referenceOf("series", key)` and `chart.referenceOf("item", key)`
  read a key from an event as such a reference: undefined for a mark
  without an `id` and for groups of networks, maps, and 3D points. Legend
  entries list theirs (`references` on `getLegend()`'s entries and on
  `legendEntry` targets): a series name an area and a line draw is two.
- **Reading what was selected.** Reported selections hold keys, but
  their `series` and `items` are typed as `chart.select` takes them, keys
  or references: narrow each to a key (`typeof key === "string"`) before
  `referenceOf` reads it, as the example above does.
- **Looks.** A mark's `selected` and `unselected` looks (`fill`, `stroke`,
  `strokeWidth`, `dash`, `opacity`, `fillOpacity`, `strokeOpacity`, and a
  point's `radius`) are laid over its paint where a selection holds its
  items or series, and where a [row selection](#selected-rows) highlights
  its rows. What is not selected is drawn at a quarter of its opacity by
  default; marks the selection names nothing of are drawn as they are. A
  look's paint replaces the mark's own (a line's `opacity` too), and its
  `stroke` outlines points and bars that have no outline of their own (a
  pixel wide unless it gives `strokeWidth`). A mark bound through lineage
  also takes a `partial` look, for a group some of whose rows are selected
  ([the partial look](data.md#groups-highlighting-their-rows)). A brush
  draws its outline and changes no mark's look unless it writes rows. Lines,
  areas, bars, points, rugs, error bars, candlesticks, histograms, heatmaps,
  box plots, boxen, and violins take looks; annotations, contours, and
  dendrograms take none, layout marks (pies, trees, maps, networks) draw a
  selected item's share and dim the rest, and custom marks read
  `ctx.selection(series, row)`. Heatmaps and 2D histograms draw their
  selected cells in the `selected` look over the others. What is selected
  paints over what is not, as clicks find it: a line's selected parts over
  every series' dimmed lines, points' selected glyphs over every series'
  others; areas keep their stack's order, each layer's selected part over
  its own.

**Phases.** A gesture reports the changes it makes as it goes: a brush
being drawn, moved, or resized reports `select` with `phase: "preview"`
once a frame (the first move after a frame at once, so the charts it
reaches draw it on the next), then `"commit"` on release, or `"cancel"`
on Escape, a lost pointer, or a release where it began, which goes back
to the selection before it. Every other change is a `"commit"`. `chart.selection` stays the committed selection
while a gesture previews another. Listeners that query a server or write
rows wait for the commit; row selections hear only commits unless bound
`live`:

```ts
chart.on("select", ({ selection, phase }) => {
  if (phase === "preview") drawCount(selection); // cheap, once a frame
  else if (phase === "commit") runQuery(selection);
});
```

**Editing a brush.** `brush: { shape, edit, clear }` gives a brush its
settings. With `edit: true`, a drag inside the brush moves it, one on its
edges or corners resizes it, and the wheel over it resizes it about the
pointer; elsewhere drags and the wheel do what they did. Lassos are not
edited. `clear` says what clears it: a click off it (`"click"`, the
default), a double click (`"double-click"`), or neither (`false`); Escape
always does. Both are [bindings](#bindings) (`editBrush`, `clearBrush`),
which `bindings` can give other gestures.

## Chart state

A chart's state is what its user changes: the selection, the view, what
is hidden, a tree's drill root, and the pinned tooltip. Charts report it
in events, take it as options, and take writes that apply only if the
user has not changed it meanwhile:

```ts
import { createChart } from "herceg";

createChart(element, {
  marks,
  viewport: { x: saved.range },
  visibility: { hidden: saved.hidden },
});
```

**State options.** `selection`, `viewport`, `visibility`, and `drillRoot`
set the chart's first state. They are not values the chart holds to: the
user's input changes the state. An option given again applies only when
its value is not the one last given (compared by value, key lists as
sets), as the matching method would (`select`, `setViewport`,
`setHiddenKeys`, `setDrillRoot`) with cause `"options"`; a gesture
changing that state ends with a `cancel`. A value equal to what the chart
last reported changes nothing, so writing what events report back into
the options never loops. Given as `undefined`, an option is forgotten.

| Option | Takes | Reported by |
| --- | --- | --- |
| `selection` | A `ChartSelection`, or null | `select`: `selection`, with previews; `state`, the selection committed |
| `viewport` | `{ x?, y?, yRight?, yAxes? }` (ranges; null for not zoomed; `yAxes` by name, one left out not zoomed), or `{ panels: { [key]: view } }` | `viewport`'s `state` |
| `visibility` | `{ hidden, panels? }`: keys hidden, and per subplot what its legend hid and showed | `visibility`'s `state` |
| `drillRoot` | An item key or a path of names, null for the whole tree, or `{ panels }` | `drill`'s `state` |

State events carry the whole state as its option takes it (`state`).
Drill roots apply once the first frame has drawn the trees. The pinned
tooltip has no option: `chart.pin` sets it, with `expected` too, and
`chart.pinned` reads it.

**Conditional writes.** Each state event carries a `basis`, and
`chart.basis` names the chart's state now. Given as `expected`, a setter
applies only if the state it writes, where it writes it (the views it sets,
the selection, what is hidden), has not changed since, whether that change
has been reported yet or not (before the first frame, inside a listener);
otherwise it changes nothing and the chart reports that state again, with
cause `"api"` (or the change's own report, still to come, does). A panel's
state counts as changed when it appears: a facet or subplot, or a tree,
network, or 3D camera, that a change of data or options adds, or adds back,
after the chart's first frame, is newer than every basis from before that
change (or a later one the frame drawing it also shows), so a write on a
basis from before it appeared, or from an earlier time the chart drew it, is
refused and reports its state as it is now. What the first frame draws is
the chart's from its start. An answer that took time, a server's or a Python
kernel's, never undoes what the user did in the meantime:

```ts
chart.on("select", async ({ selection, phase, basis }) => {
  if (phase !== "commit" || selection?.kind !== "brush") return;
  const snapped = await server.snap(selection);
  chart.select(snapped, { expected: basis }); // dropped if the user brushed again
});
```

A basis of another chart, or of one since destroyed, is refused.

**Conditions.** A `select` event's `conditions` say what the selection
holds on each table its marks read, as a condition on that table's fields:
a brush's ranges on the fields its marks place along the brushed axes
(and in a facet's panel, its facet's values), items by what names them (their `itemKey`, a bar's category and
series, what an aggregate groups by), series by their field's value;
of a mark over a row view, within the view's filter. A
table whose rows no condition says exactly (a lasso's, a stack's tops, a
view restricted to a row set) gets none. A
[row view](data.md#row-views) or a query takes one:

```ts
// A chart of one table: its condition filters a row view of the table.
chart.on("select", ({ conditions, phase }) => {
  if (phase === "commit") list.setQuery({ filter: conditions[0]?.condition ?? true });
});
```

A table is left out where no condition says exactly which rows the
selection holds: lassos, stacks' tops, summaries' statistics, and items
named only by their row.

## Selected rows

A chart bound to a channel of a [selection store](data.md#row-sets-and-selection-stores)
writes the rows its brushes, lassos, and clicks select there, and
highlights the rows the channel holds, whoever selected them. Brushing one
chart highlights the same records in other charts and grids sharing the
channel, and keeps highlighting them while rows stream in.

```ts
import { createChart, line, point, rowSelection, rowView, selectionStore } from "herceg";
import { createGrid, createGridModel } from "herceg/grid";

const focus = selectionStore(trips);
createChart(scatter, {
  marks: [point(trips, { x: "distance", y: "fare" })],
  interaction: { brush: "xy" },
  rowSelection: rowSelection({ store: focus, channel: "focus" }),
});
createChart(timeline, {
  marks: [line(trips, { x: "pickup", y: "fare" })],
  rowSelection: rowSelection({ store: focus, channel: "focus", events: [] }), // highlights only
});
createGrid(list, {
  model: createGridModel({ data: rowView(trips), columns, selectionStore: focus, channel: "focus" }),
  ariaLabel: "Trips",
});
```

In Python, `row_selection=hg.SelectionBinding("focus")` binds a live
notebook chart or Streamlit chart (see
[Notebooks](python/notebooks-and-streamlit.md#selected-rows)).

| Binding option | Means |
| --- | --- |
| `store`, `channel` | The store and channel to write and highlight. One binding per table the marks read. |
| `events` | Gestures that write: `"brush"`, `"lasso"`, `"click"` (all by default); `[]` highlights only. |
| `effect` | `"none"` writes without dimming. |
| `live` | The channel hears a brush's previews while it moves, and its cancel, which gives back what the channel held before the gesture; commits only by default. |
| `selection` | (specs) The channel's starting selection. |
| `lineage` | For a store of a table the marks' tables come from (`import { lineage } from "herceg"`): see [Selected rows through lineage](#selected-rows-through-lineage). |
| `budget` | Bytes highlighting through lineage, and summaries following the channel's changes, may keep: by default 16 a row of the store's table or 64 KiB, whichever is more. Past it, when the chart is made or as tables grow, a binding through lineage stops highlighting and says so once ([Budgets](data.md#groups-highlighting-their-rows)), and summaries count by a pass ([Budget](#how-marks-highlight)). A resource limit ([Compatibility](../compatibility.md#resource-limits)). |

A brush that writes rows selects rather than zooms (Ctrl/⌘+wheel, pinches,
and Shift-drags still zoom and pan). Marks over tables without a binding
neither write nor dim. To start with a selection, set the store's channel
before drawing: `store.set("focus", selectWhere(col("fare").gt(20)))`.

Binding highlights rows in place. To have a selection filter the other
panels instead, so that they show only the selected rows and sum only
them, see [Cross-filtering](data.md#cross-filtering).

### What gestures select

- **Brushes** write a condition on the marks' fields, so rows appended
  later that meet it are selected too. On category axes it lists labels.
  Where a mark's several y fields are its series (lines, areas, bars,
  points, custom marks over one x field), a row is in when any shown one
  is. Each table gets its own condition; nothing joins tables.
- **Stacks** are brushed at their drawn tops: a brush selects the rows drawn
  inside it, as a row set.
- **Ranges** ([segments](marks.md#segments), and custom marks over ranges)
  are brushed by their spans: a row is in where the span between its ends
  meets the brush along each axis the brush covers, so a rectangle beside a
  diagonal segment, inside both its spans, selects it.
- **Lassos** select rows whose drawn point is inside (a point's center, a
  line's vertex, a bar end's middle, a candle's close, a cell's center, a
  range's drawn box's middle).
- **Clicks** select the row under the pointer; a histogram bin's rows; a box
  or violin group; a heatmap cell's rows. Shift adds, Ctrl or Cmd toggles,
  a click off the data clears. With the keyboard cursor on a point, Space
  acts as a click. Both announce the count ("2 rows selected"), and Escape
  clears what they selected.
- **Items and series** ([Selections](#selections)) write the rows they
  stand for: an item's rows (a layout item's, such as a slice's or a
  node's subtree's, in every panel it is drawn in), a series' condition on
  its field, or for a series of a mark's several value fields, every row
  the mark draws (its row view's).

Lassos and clicks write `RowSet`s, which keep their rows while others are
appended and dropped. What a chart writes, the store freezes; a click with
Shift or Ctrl writes a copy of the channel's rows with its own added or
removed. A grid bound to the channel reports each of the chart's writes as a
`select` with cause `"sync"` ([Grids](grids.md#events)): a live brush's
previews, its commit or cancel, and its clear. `chart.select(selection, { rows: false })` shows a
selection without writing rows, as when mirroring another view's brush.

### How marks highlight

Rows the channel does not hold are dimmed to a quarter of their opacity,
or drawn in the mark's `unselected` look and the rows it holds in its
`selected` look ([Selections](#selections)); an empty selection dims every
row.

| Mark | Highlight |
| --- | --- |
| Points, bars, error bars, candlesticks, rugs | Each row drawn once, dimmed or not, in its place. Large WebGL point series stay on the GPU. |
| Lines, areas | The same curve, solid within the x spans of runs of selected rows, dimmed outside. Lines whose x does not ascend draw selected values over the dimmed line. |
| Histograms | Each bin's selected part from its base, with the whole bar's normalization. |
| Box plots, boxen | The selected values' own shape over the dimmed whole, 0.6 as wide. |
| Violins | The selected values' density inside the whole violin. |
| Heatmaps, 2D histograms | A square in each cell, in its color, covering the selected share (cells under 4 px, or more than 20,000 selected cells, show whole). |
| Hexagonal bins | A hexagon in each hexagon holding selected rows, in its color, covering the selected share. |
| Contours | Unchanged: they draw a field, not rows. |
| Pies, funnels, treemaps, sunbursts, trees, Sankey links | Each item's selected share; the rest dimmed. A tree's hollow node shows whole where any of it is selected. |
| Maps, networks | Items without selected rows dimmed. |
| Segments, custom marks | Each item's shapes dimmed while the selection leaves its row out. |

Tooltips and the keyboard say how much is selected ("10 – 20: 42; 12 of 42
rows selected"), and the text alternative says "42 of 120 rows selected."
Exports draw the selection the stores hold when called.

**Following changes.** Charts showing one selection share a byte per row.
Summaries follow its changes rather than counting it again: histograms,
pies, funnels, treemaps, sunbursts, trees, and Sankey diagrams move the rows that
left and joined between their items' counts and weights; box plots and
boxen keep each group's selected values in a tree over the values' ranks,
from which quartiles, whiskers, letter values, and outliers are read;
violins move the rows' weights on their grid and estimate each changed
group's density again once a frame. A change of more than an eighth of
the rows, a mount, or rows appended to a box plot's groups count anew,
for less than a pass over the selected rows costs. What follows the
changes loads the first time a summary's selection changes (a few KB);
until it has, and in static exports and server rendering, summaries count
the selected rows by a pass, which draws the same. Brushing a scatter of a
million rows with a histogram and a box plot following takes about 8 ms a
step, under 1 ms of it the summaries' (Node, Apple M6).

**Budget.** What summaries keep to follow the changes counts against the
binding's `budget`: 4 bytes a row for a histogram or layout mark and 64 an
item, about 8 a row for a box plot or boxen plot, and for a violin 12 more
a point of each group's grid, beside the selection's own bytes (about 1.75
a row). Within it they follow; past it they count the selected rows by a
pass each change, drawing what they would draw following them, and say so
once through `onError` (`"unsupported"`, phase `"render"`, naming the mark
that keeps the most and the bytes it would need). Give a larger `budget`
to follow the changes, or accept the pass; a table that shrinks under the
budget is followed again. The chart is never refused for its budget.

### Limits

- Histograms are brushed along their bins, box plots and violins along their
  categories; lassos select none of their rows.
- Contours take brushes only; bind with `events: ["brush"], effect: "none"`.
- Annotations of a table and dendrograms select no rows; a binding of a
  table only they read is refused.
- Gauges, radars, and 3D charts refuse a binding; select their rows in a
  chart of the same table along x and y.
- Facet panels' summaries count their selected rows anew each frame,
  keeping nothing, and summaries bound through lineage count them by a
  pass at each change.
- A chart of a derived table's aggregates, groups, or totals binds either
  their own store, whose rows are its groups, or with `lineage` the
  source's (below).

### Selected rows through lineage

A chart of groups, totals, or a derived table's aggregates bound to a
store of the table they come from, with `lineage`
([Groups highlighting their rows](data.md#groups-highlighting-their-rows)),
writes the source's rows there and highlights what each group holds of
them:

| Gesture on a mark of a groups' table | Writes to the source's channel |
| --- | --- |
| A click on an item (a bar, a point, a slice), or Space on it | The rows behind its value (a bar's `revenue`, a slice's `value`; a band's or error bar's, every row behind it), as rows of the source; Shift adds, Ctrl or Cmd toggles. |
| A lasso | The rows behind the items inside it, each behind its own series' field (a bar of `y: ["revenue", "margin"]` writes the rows behind each segment's value). |
| A brush along the groups' axis | A condition on the source's fields where every step between writes one (groups' keys, a derived table's group fields, bins, fields passed through), as a brush of the source would, joined with the own filter of the view the groups or totals read (not the channels it follows); otherwise (a view restricted to a row set, groups stopped or frozen at their limit, a mark of several value fields) the rows behind the groups inside it, of the series shown. |
| A brush along the values axis (counts, sums, means, a range of minimums and maximums, rolling sums) | Refused when the chart is made: its values are aggregates, which no brush selects rows by. |
| Items and series (`interaction.select`) | As a brush along the groups' axis writes: a condition where one is written back (a group's key, as `region == "West"`, which rows appended later meet; the items of a category), otherwise the rows behind them, of the value field their series is of. |
| A grid's row, range, or select-all | The rows behind the rows selected. |

Charts of the source following the channel then highlight those rows, and
the groups' chart highlights its groups ([what each mark
draws](data.md#groups-highlighting-their-rows)). A bar of 1,000 groups'
means following a brush over a million rows draws in about 3 ms a step, most
of it the brush's membership, which charts of the source share; a bar of
their medians takes about 14 ms, working out each changed group's median
again (Node, Apple M6).

## Range navigator

`navigator: rangeNavigator()` adds a strip under the plot that draws the
chart's marks small over the whole x axis, with a window over the range in
view.

```ts
import { createChart, line, rangeNavigator } from "herceg";

createChart(element, {
  marks: [line(prices, { x: "time", y: "close", id: "close" })],
  navigator: rangeNavigator({ height: 40, marks: ["close"] }),
});
```

```python
hg.line(prices, x="time", y="close", id="close", navigator=hg.Navigator(marks=["close"]))
hg.line(sales, x="week", y="units", facet="region", navigator=True)
```

| Option | Means |
| --- | --- |
| `height` | 40 px by default; at least 16, at most a third of the height the plots and strip share. A chart too short for 16 px has none. |
| `marks` | Mark ids to draw; by default every line, area, point, vertical bar, and candlestick (never annotations). |
| `panel` | The facet panel or subplot whose x it moves (with the panels sharing it). |
| `halo` | The strip labels' [halo](styling.md#text-halos). |

- **Gestures.** Dragging the window pans, dragging an edge zooms, dragging
  elsewhere shows the range dragged over, a double click shows all of x.
  The window follows every other change of view and its changes are
  ordinary views: `viewport` events, synced, shown at once.
- **Streaming.** A range set with the navigator stays put while the strip
  grows with the data; unzoomed, the window spans everything.
- **Drawing.** Lines and areas reduced per pixel column, bars and candles as
  the plot draws them (dense bars as each pixel column's extremes, dropping
  labels), points sampled one per pixel, over the data's whole y range.
  It follows the axis' breaks but draws no seams.
- **Panels.** With facets or subplots, one strip goes under all the panels
  and moves the x they share; each panel's marks are drawn apart, on its
  own y scale.
- **Keyboard and screen readers.** The window's left edge, the window, and
  its right edge are sliders after the legend in tab order: arrows move by a
  hundredth, Page keys by a tenth, Home and End to the ends; Shift+arrows
  widen or narrow the window; Escape cancels or shows all. The text
  alternative describes the overview and the range in view.
- **Exports** show the strip and window without the sliders. The sliders'
  announcements are in English.
- **Limits.** Not with layout marks, category x axes, or marks placed along
  y (horizontal bars). Without `panel`, panels must share x
  (`x.scope: "chart"`).

## Animation

`animation: true`, or `{ duration }` (250 ms by default), moves the axes
gradually to a view asked for: `setViewport`, zooming to a brush,
double-click reset, a map's or network's plane. With `values: true`, marks
also move to new values when a table changes in place or is reset (`set`,
`replace`, `setColumn`, `reset`), and axes whose automatic domains change
move with them, those the guides list too (on other sides, with tick
layers or labels of their own), laid out for the domains between.

```ts
const chart = createChart(element, {
  marks: [bar(sales, { x: "region", y: "revenue" }), rule({ y: 50 })],
  animation: { values: true },
});
sales.setColumn("revenue", next); // the bars, the y axis, and the rule move
```

```python
chart = hg.scatter(data, "x", "y", item_key="id", animation=hg.Animation(values=True))
widget = chart.widget()
widget.replace(next_data)  # points with matching ids move, even reordered
```

A bar race is bars keyed by `itemKey` on a rank axis, reset each keyframe,
moving at an even pace from one to the next:

```ts
const race = createChart(element, {
  marks: [bar(brands, { itemKey: "brand", orient: "y", x: "value", y: "rank", labels: true })],
  y: { domain: [11.5, -0.5] }, // ranks 0 to 11 shown, the first at the top
  x: { place: { side: "top" } },
  animation: { values: true, duration: 250, easing: "linear" },
});
brands.reset(nextKeyframe); // bars change places, come and go past the last rank, labels count
```

`easing` says how views, values, and drills move over the duration, as
d3's curves of these names (not CSS's timing functions, which are other
curves):

| `easing` | Moves | For |
| --- | --- | --- |
| `"cubic-out"` (default) | fast, then settling: `1 - (1 - t)^3` | most changes |
| `"linear"` | at an even pace | races and streams of keyframes |
| `"cubic-in-out"` | speeding up, then settling | d3's default for transitions |

A spec writes it as a string (`"animation": { "easing": "linear" }`), and
Python as `hg.Animation(easing="linear")`; React, Vue, and Svelte take it
in `animation` too. One easing serves the whole chart. The types and the
spec refuse other names (`animation.easing: expected "cubic-out",
"linear", or "cubic-in-out"; received "bounce"`). Plain JavaScript given
one moves by `"cubic-out"` and tells of it once per `animation` option, as
`onError`, "error" listeners, or the console hear of other options
refused (the error's `path` is `animation.easing`), without keeping the
chart from drawing or failing `chart.ready`.

| Mark | Moves |
| --- | --- |
| Bars (stacked, labeled, histograms') | Matched within their series by `itemKey`, else by position (a category's name, a number, a time). Bars move between places on a category axis whose categories change order (its labels move with them) and along a continuous position axis. Bars keyed by `itemKey` come in and go out past the end of the position axis (below the last rank above); others grow from and shrink to their base. A bar changing sign passes through the baseline. |
| Value labels, text | A bar's label moves with its bar. Text is matched by `itemKey`, else by row. Labels count through the numbers between, each in its format, as [counting labels](#counting-labels) says. |
| Pie slices, gauges | Slices turn to new sizes, always making a whole pie; a gauge turns its dial. |
| Sunbursts | Sectors matched by path move their angles and rings, new ones growing out of their parent; drilling moves the rings to the new root ([drilling](hierarchy-and-flow.md#drilling-into-trees)). Labels fade in and out where they are drawn at one end only. |
| Points | Matched by row, or with `itemKey: "id"` by a number, time, or category field (across `reset` and reordered data). |
| Lines, areas along x | When both scenes draw every row through the same positions (no level of detail, missing values, or breaks). |
| Error bars, candlesticks, regions | When both scenes draw as many at the same places along one axis. |
| Heatmap and 2D histogram cells | Fade to new colors over the same grid. |
| Custom marks | `draw` runs again each frame over a table of the fields the mark declares (`x`, `y`, and those `encode` reads) between their values, on the frame's scales ([custom marks](marks.md#animating-custom-marks)). Items match by `itemKey`, else by row. |

A bar or text label whose key is missing matches its row while the table
keeps its rows (not across `reset`); a point whose key is missing, and
items sharing a key, show at once while the rest of their series moves.

A change arriving while values move moves on from what is on screen:
bars, points, labels, and sectors keep moving from where they are, so a
reset every 250 ms with a 750 ms duration plays as one motion. The picture
then trails the data until changes stop.

**Refused.** Box plots, boxen, violins, rugs, contours, dendrograms,
treemaps, trees, funnels, radars, Sankey diagrams, networks, maps, and 3D marks
refuse `values` with a `ChartError` (`unsupported`, path
`animation.values`).

**Shown at once instead:** appended and dropped rows, and changes until
data has been still for a change's duration after them (so streams never
animate forever); changes of options or hidden series; category axes
gaining or losing categories, and lines and areas over categories that
change order, and custom marks over categories that change order; pies
whose kept slices change order; scenes over 2,000 bars, slices, sectors,
rules, and custom marks' rows or 10,000 points (of points or lines),
counting items going; point clouds, sampled points; a row view's own
changes (`setQuery`, `restrict`; its table's values changing in place move
as a table's do); changes before the code that moves them has loaded (it
loads with the chart's first frames: `await chart.loading`; charts with
custom marks load theirs a request later); charts with a navigator or
`sync`, off screen, read by the pointer or keyboard, or slow (over 10 ms a
frame); pages preferring reduced motion. A pointer reads a chart unless it
has `inspection: false`, no hover listener, and no click of its own to
show with the cursor (`select`, `tooltip.pin`, a drill, a row selection's
clicks); drills play on under it.
While charts on the page are drawing, a frame taking over 10 ms across
them also shows a change at once. A frame more than about 34 ms old no
longer counts, so a change made in code after the page has rested
animates; under a slow stream updating less often than about 23 times a
second, such a change can start and end at the stream's next frame. A
transition ends early when its own frames take over 10 ms or the page's
frames do. Moving and painting count from the first frame. Building the
destination once in that frame counts only if the previous frame also
left out such work, so a page building every frame is judged by its
builds.
Charts of several panels or with `sync` do not animate their views. Only
the drawing moves: data, tooltips, and events have the new values at once
(during a drill, the pointer reads the sectors as drawn).

### Counting labels

A label counts the numbers it writes, where both ends have them:

- **Bars:** their value labels, and their labels of parts with a
  `{ value: true }` part, styled or not. Bars' labels of a `field`, and
  their `{ field }` parts, show each new value at once.
- **Text:** a label of one number field, and each part of a number field
  in a label of parts, styled or not, each in its own format, through the
  chart's [field displays](fields.md) too. A part of a time field (which
  specs and Python can give) counts through its timestamps.
- **What shows at once:** literal text, `{ label }` parts, categories, and
  a number missing at either end (a time beyond what dates hold among
  them), as the new scene writes them; the label's other numbers count
  on.

Between the two scenes:

- **The number is exact** in every frame, in its format: signs, digits,
  units, prefixes, and mapped text as a still chart writes them.
- **Frames measure nothing new.** Between the ends, a counting number is
  laid out by its shape, its digits written as zeros of their own digits
  ("59,268" as "00,000"; Arabic-Indic digits as "٠"); text without digits,
  such as a mapping's words, is measured as it is. A format writes few
  shapes, so a race measures its keyframes' text and a few shapes, however
  long it runs.
- **The number meets the edge its line aligns to**, as labels of parts
  are drawn mid-transition and at rest ([parts with a look of their
  own](marks.md#parts-with-a-look-of-their-own)), so a race's value stays
  under its brand's right edge whatever the renderer's text widths.
- **Off by the shape until the transition ends:** with proportional
  digits, a run after the number on a line aligned to its start (a unit),
  the runs of a centered line of several, a box behind the number
  (`style.background`), the block's width where the number's line is its
  widest, and how far a text label moves to stay inside the chart are off
  by the number's width less its shape's, about a pixel per narrow digit
  ("1" against "0" in system fonts). With tabular digits, nothing is.
- **The ends are laid out exactly,** as a chart without animation lays
  them out, and so is the far end of a change that interrupts another.
  Where a label fits (inside its bar or not) is decided at the ends.

## Hiding series

Legend entries hide and show what they name; the chart's methods do too.

```ts
const [first] = chart.getLegend(); // { key, label, color, references } per entry
chart.setVisibility(first!.key, false); // or a list of keys
chart.setVisibility(first!.key, true, { panel: "latency" }); // shown there only
const hidden = chart.getHiddenKeys();
chart.setHiddenKeys([]); // show everything, in every panel
```

- Keys are opaque. A legend key names what a series stands for, so hiding
  it hides it in every mark and panel.
- Hidden series are not drawn, inspected, or visited, and fitted value axes
  leave them out. Each change reports one `visibility` event.
- Keys of series not drawn now (a stream moved past them) stay hidden for
  when they return. A mark's own keys go with the mark (its `id`, else its
  index), so give marks ids when their order changes.

## Panels and pixels

`getPanels()` describes the panels of the last frame drawn, in reading
order: `key`, `label`, `plot`, an inset's `parent`, and its `x`, `y`, and
`yRight` axes, and those of `yAxes` it draws by name (`type`, `domain`,
`range`, `categories`, `bandwidth`, `group`, `canSetViewport`). A layout
mark's panel has no axes. `toPixel` and `fromPixel` take a declared axis'
name as `axis`.

```ts
const box = chart.root.getBoundingClientRect();
const [x, y] = [event.clientX - box.left, event.clientY - box.top]; // the chart's CSS pixels
const at = { panel: "North", axis: "x" } as const; // panel only with several panels
const px = chart.toPixel(Date.UTC(2026, 0, 5), at); // where a time is, or undefined
const value = chart.fromPixel(x, at); // the value at a pixel
const label = value === undefined ? "" : chart.formatValue(value, at); // as tooltips write it
const found = chart.inspect(x, y); // what the tooltip would show there
```

- Pixels are CSS pixels from the top left of `chart.root`.
- Values are numbers, epoch ms on time axes, fractional band indices on
  category axes. `toPixel` gives undefined for what the axis cannot show
  (non-finite values, nonpositive values on log axes, times inside breaks).
- These describe the last frame drawn: after changing a table, call
  `render()` before inspecting. `inspect` moves no cursor and emits no
  event.

## Anchors

An anchor holds an element of the application (a button, a popover, a
form) at a place in the chart's data. The chart moves it with every frame
it draws (zoom, pan, resize, streamed rows, transitions), keeps it inside
the chart, and hides it while the place is out of view. The element keeps
its own styles, input, and focus; only where it stands is the chart's.

```ts
import { type Anchor, anchor } from "herceg";

const button = document.createElement("button");
button.textContent = "Investigate";
anchor(chart, button, { at: { x: peak.time, y: peak.value }, side: "top", offset: 8 });

// A popover over the band a click was on, at its visible part's start.
let opened: Anchor | undefined;
chart.on("click", ({ target }) => {
  if (target?.kind !== "item" || target.markId !== "downtime") {
    opened?.remove(); // the element is detached, and its place forgotten
    opened = undefined;
    return;
  }
  const options = { at: { item: target.item }, side: "top", align: "start" } as const;
  if (opened) opened.set(options);
  else opened = anchor(chart, popover, options);
});
```

```tsx
// React: the children render through a portal, with the application's context
<Chart interaction={{ zoom: "x" }}>
  <Line data={metrics} x="time" y="latency" />
  <Anchor at={{ x: peak.time, y: peak.value }} side="top" offset={8}>
    <button onClick={investigate}>Investigate</button>
  </Anchor>
</Chart>
```

In Vue, `<Anchor>`'s slot is teleported; in Svelte, its children render
into the element the chart holds ([React, Vue, and
Svelte](frameworks.md#anchors)). Changing an `<Anchor>`'s props moves it;
unmounting it removes it.

| Option | Means |
| --- | --- |
| `at` | A point, `{ x, y }`, each a value on the panel's axis (a number, epoch ms or a `Date` on time axes, a category's name), `{ data, scale?, offset? }` on a scale the chart names ("x", "y", "yRight", or one of its `scales`), or `{ fraction }` or `{ px }` of the plot (with `frame: "chart"`, of the chart), as [annotations' places](marks.md#annotations) are. Or an item, `{ item }`: a key from an event, or a reference (`{ mark: "bars", item: ["S"] }`). |
| `side` | Where the element sits: above the place (`"top"`, the default), `"right"`, `"bottom"`, `"left"`, or centred on it (`"center"`). For an item, its box's edge on that side. |
| `align` | Where along that side: the element's start, centre (the default), or end at the place's (an item box's start or end edge). Start is the left in left-to-right text, the right in right-to-left text, and the top beside the place. |
| `offset` | Pixels between the place and the element. |
| `panel` | The panel: a facet value or subplot id. Needed in charts of several panels, and for an item drawn in several. |
| `fit` | What the element does where it would cross the chart's edge: `"flip"` (the default) goes to the other side of its place, then slides along to stay inside; `"shift"` keeps its side and slides; `"none"` places it as told, cut by the edge ([Fitting inside the chart](#fitting-inside-the-chart)). |

- **Where.** A point is placed through its panel's scales as drawn; a
  `{ fraction }` or `{ px }` is never out of view. An item stands at its
  box as the frame drew it, cut to what its geometry shows: a band half in
  view, at its visible half. A line's or area's observation and a point
  cloud's point stand where their row is placed; a custom mark's item,
  around the shapes it paints; a layout mark's item (a treemap's node, a
  funnel's stage), at its box; a pie's or sunburst's slice, at its
  middle (halfway along its ring, between its angles).
- **Heatmap cells** are anchored as points at their coordinates:
  `at: { x: "Mon", y: "10:00" }` lands at the cell's centre, as categories
  place at their band's centre; numeric bins by their values.
- **Not anchored by item:** contours, box plots, violins, and boxen. Their
  items (a contour's level, a box's whiskers and outliers, a violin's
  shape) have no one box to stand at; anchor them as points. Of layout
  marks, only pies', funnels', treemaps', sunbursts', and trees' items are
  anchored, as `getItems` gives them: networks, Sankey diagrams, gauges,
  radars, maps, and 3D plots keep an item anchor hidden.
- **When.** As every frame the chart draws finishes, in the same task,
  before its listeners (`hover`, `viewport`, `select`, ...) run and before
  `render` tells of it, so element and chart paint together. `anchor` and
  `set` ask for a frame that only places anchors; such a frame draws
  nothing and tells no `render` listener, so `set` in a `render` listener
  does not loop. An element changing size needs no frame: the chart places
  it by its own percentages, so it keeps its side of the place, and a
  fitted one slides as its new size is measured.
- **During transitions**, a point follows the frame's scales, and an item
  the frame's own geometry: a bar turning from +10 to −10 passes through
  no height. One exception: a line's or area's observation stands at its
  destination while its trace moves.
- **Hidden.** While the point is outside its panel's plot, the item is not
  drawn (out of view, hidden by the legend, gone), or the panel is not
  drawn (a facet value without rows), the element is not displayed, the
  anchor's `shown` is false, and its `side` undefined; read in a `render`
  listener, `shown` says what that frame showed. Focus inside an element being hidden moves to the chart's
  root; focus elsewhere is never moved.
- **Input and focus.** Pointer input and keys inside an anchor are the
  element's: the chart neither picks, pans, nor reads keys there. A finger
  pressed in an anchor stays the element's until it leaves the chart, so
  it neither moves nor ends another finger's pan. The element follows the
  chart's root in the tab order; focus moving into it
  ends the keyboard cursor, as leaving the chart does. Anchors are over
  the plots and the legend, under the tooltip.
- **Exports** (`toSVG`, `toPNG`, PDF) leave anchors out.
- **One anchor per element**, in this chart or another: `set` moves it.
- **Refusals.** `anchor` throws for an element anchored already and for a
  destroyed chart. Options the chart cannot place keep the element hidden
  and are told of once per `set`, as other refusals are (`onError`,
  `"error"` listeners, or the console): `anchor at.y: expected a value on
  the y axis, a category, or { fraction } or { px }; received undefined`,
  `anchor at.item: no mark "downtime" in the chart; marks with ids are
  "lines"`, `anchor panel: no panel "West"; name one of "North",
  "South"`, `anchor at.item: the item is drawn in panels "eu", "us"; name
  one with panel`, `anchor at.x: "Tuesday" is a category, and the x axis
  holds numbers; give a number`, `anchor fit: expected "flip", "shift", or
  "none"; received "auto"`. TypeScript refuses most of these first.
- **Limits.** One anchor per element holds within one copy of the engine
  on a page. The chart's root clips what it holds; for an element larger
  than the chart, see [Floating over the page](#floating-over-the-page).
- **Cost.** `anchor` is a module of its own: an application that imports
  it loads about 6.4 KB (gzip) more with the engine, and charts of
  applications that never anchor carry only the frame's call to it. The
  first item anchor loads the picking code hover also loads. Each frame
  maps a point through two scales and reads an item's drawn pieces (bars
  and points by the rows they record); an item's rows are found once per
  change of its data or its view's question, and after an append in the
  rows appended. Fitting adds a few comparisons per anchor per frame and
  one observer callback per change of an element's size. A wrapper's
  `transform`, `data-side`, and slide are written only when they change;
  a change of the slide restyles the element and what it holds, which a
  change of the transform alone does not.
- **No spec or Python.** An anchor holds the application's DOM, which
  neither a spec nor Python has. Python's notebooks place text, rules, and
  pinned tooltips, which are portable.

### Fitting inside the chart

The chart's root clips what it holds, so an anchored element stays inside
the chart's box: the root, which facet panels and subplots do not narrow.
`fit` says how:

- **`"flip"`** (the default). On its `side` where it fits there. Else on
  the opposite side of the item's box (of the point, for a point). Else,
  for an item too tall or wide for both, just inside the item's edge: a
  popover over a band as tall as the plot goes below the band's top edge.
  Where none of these fits, the one with the most room across its side
  (the first of these on equal room). Then it slides along its side to
  stay inside, and across it, over its place, where it still crosses the
  edge. A place it fits on is kept while it fits, as CSS's
  `position-try-fallbacks` keeps the last that fitted: a popover that went
  below its place stays below as the place moves, even where room opens
  above it, until it fits there no longer, is told another `side` or
  `fit`, or hides and shows again.
- **`"shift"`**. On its side, slid along it, and across it where it would
  leave the chart (it may then cover its place).
- **`"none"`**. Where it is told, cut by the chart's edge.
- **`side: "center"`** never flips: it slides both ways.
- **An element larger than the chart** starts at the chart's start edge
  (the left, or the right in right-to-left text; the top) and is cut at
  the far one.

```ts
// A menu at the day clicked, to its right; near the plot's right edge it opens to the left.
const menu = anchor(chart, element, { at: { x: day, y: revenue }, side: "right", offset: 6 });
```

The side it went to is the anchor's `side` (`"center"` for a centred
one), and the `data-side` attribute of the wrapper the chart places, for
the element's CSS, such as an arrow that points at the place whichever
side the popover went to:

```css
.popover::before { bottom: -6px } /* above the place, pointing down */
[data-side="bottom"] .popover::before { top: -6px; bottom: auto; transform: rotate(180deg) }
```

How far it slid is on the wrapper too, in two custom properties the
element's CSS inherits: `--hg-anchor-slide-x` and `--hg-anchor-slide-y`,
the distance fitting moved it from where its side, `align`, and `offset`
put it on the side it took, in CSS pixels right and down (negative: left
and up), in right-to-left text too. They read `0px` where it did not
slide. A flip is not a slide: it shows in `data-side`. `fit: "none"`
anchors carry neither, so CSS's fallback reads 0. They are written with
the wrapper's transform, in the same frame, so what reads them paints with
the move: an arrow on the popover's top or bottom edge, kept over the
place by `--hg-anchor-slide-x` (one on its left or right edge reads
`--hg-anchor-slide-y`, with `top`):

```css
.popover { position: relative; min-width: 160px; border-radius: 6px }
/* Centred less the slide: over the place, kept 8 px off the rounded corners. */
.popover::before {
  content: "";
  position: absolute;
  width: 10px;
  height: 10px;
  bottom: -6px;
  left: clamp(8px, calc(50% - var(--hg-anchor-slide-x, 0px) - 5px), calc(100% - 18px));
  transform: rotate(45deg);
}
[data-side="bottom"] .popover::before { top: -6px; bottom: auto }
```

- **The arrow's place** is where `align` puts the element at its place:
  `50%` for `"center"`. On the top or bottom side, `left` takes `0%` for
  `"start"` and `100%` for `"end"`, the other way round in right-to-left
  text. Beside the place (`"left"` or `"right"`), `top` takes `0%` for
  `"start"` and `100%` for `"end"` in either direction, since start is
  then the top. The properties are physical; pair them with `left` and
  `top`, not `inset-inline-start`.
- **Near the chart's corner**, a place nearer the chart's edge than the
  `clamp` lets the arrow go keeps the arrow at its limit, beside the place.
- **For what does not size the element:** an absolutely positioned arrow,
  a shadow. CSS that sizes the element by them changes the size the chart
  measures, which slides it again, a frame late
  (a `ResizeObserver loop` error in the console).

**Without a stylesheet.** The slide's properties inherit, so a component
that places its arrow by a property of its own (a component library's
popover) takes the slide in an inline style, on itself or on an element
around it:

```ts
popover.style.setProperty("--popover-slide-x", "var(--hg-anchor-slide-x, 0px)");
```

The side is read by its attribute, a selector in the component's CSS
(`[data-side="bottom"] .popover`). React, Vue, and Svelte write the inline
style as [React, Vue, and Svelte](frameworks.md#anchors) shows. A component
that takes its side as a prop rather than from CSS can follow the
attribute: read it once, then watch it with a `MutationObserver`. The
wrapper is the anchored element's parent (with `<Anchor>`, its content's
grandparent). The side changes as the element is measured as well as in
frames the chart draws, so a `render` listener does not hear every change.

**An element that must stay on its point**, whole, at the plot's edge (a
button whose bottom centre is its point) needs room past the plot:
[`padding`](axes-and-legends.md#titles-and-padding) of half its width on
that side (`padding: { right: 24 }` for a 48 px button), so that fitting
never slides it off its point. Or `fit: "none"`, where being cut by the
chart's edge is acceptable. The chart does not make that room itself: it
measures the element only once it shows, and room appearing with an
anchor would move every mark.

- **Measuring.** A fitted element's size comes from a `ResizeObserver`,
  one per chart, so frames place it without reading the page's layout,
  and a change of the element's size slides it along its side without a
  frame (where it no longer fits there, the next frame takes another
  place). Every place is judged by the size last measured, on the side
  the element is on.
- **Showing.** As the element shows, it is laid out unseen (`opacity: 0`;
  it can take focus) on its side and measured there, before the browser
  paints that frame. Where it fits there, or no other place has more room
  at that size, it shows in that frame. Where its size takes another
  side, the next frame writes that side, measures it there, and shows it
  before that frame's paint: one frame later, never more while its place
  and the chart's size hold. `side` is undefined until it shows.
- **CSS that sizes it by its side** is measured only on the side the
  element is on, and the other places are judged by that size: a card
  200 px tall above its place and 40 px below, with 152 px of room above
  and 132 px below, stays above, slid inside over its place, since at
  200 px neither side fits and above has more room. It never flips back
  and forth while its place holds.
- **What fits** is the wrapper, which holds the element with its margins.
  Style the element, not the wrapper, whose margin, padding, and border
  the chart sets to none.

### Floating over the page

An element meant to float over the page rather than the chart (a menu
taller than a small chart, a panel larger than it) is the job of the
application's popover system: the Popover API, Floating UI, or a
framework's portal. Anchor an empty element with `fit: "none"`, which the
chart moves with every frame and hides while its place is out of view,
and let the popover system place the floating content against it:

```ts
import { autoUpdate, computePosition, flip, shift } from "@floating-ui/dom";

const reference = document.createElement("span");
const held = anchor(chart, reference, { at: { x: day, y: revenue }, side: "center", fit: "none" });
// `menu` lives outside the chart, so the chart's edge does not clip it.
autoUpdate(
  reference,
  menu,
  async () => {
    menu.hidden = !held.shown;
    const { x, y } = await computePosition(reference, menu, { middleware: [flip(), shift()] });
    Object.assign(menu.style, { left: `${x}px`, top: `${y}px` });
  },
  { animationFrame: true },
);
```
