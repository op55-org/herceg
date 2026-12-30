# Axes, legends, and titles

Scales map data to pixels; guides explain them: axes, legends, and
colorbars. This guide covers scale options, ticks and formats, axes and
their labels, a second y axis and more value axes, time axes with breaks,
legends, colorbars, titles, and padding.

- [Short forms and general forms](#short-forms-and-general-forms)
- [Scale options](#scale-options)
- [Ticks](#ticks)
- [Formats](#formats)
- [Axes](#axes)
- [Tick labels](#tick-labels)
- [A second y axis](#a-second-y-axis)
- [More value axes](#more-value-axes)
- [Time axis breaks](#time-axis-breaks)
- [Legends](#legends)
- [Colorbars](#colorbars)
- [Titles and padding](#titles-and-padding)

## Short forms and general forms

A chart's position scales and their guides have a general form, `scales`
and `guides`, of which `x`, `y`, `yRight`, and `legend` are short forms.
`x: { domain, title, ticks }` is a scale with its axis; `legend:
{ columns: 3 }` is the automatic legend laid out in three columns.

- `scales` sets a scale's settings over its short form's.
- An axis in `guides` replaces its scale's automatic axis on the same side,
  or adds one on another side.
- `place` and `room` on `x` and `y` are such an axis: `x: { place: { side:
  "top" }, room: 30 }` draws the same axis as `guides: [axis({ scale: "x",
  place: { side: "top" }, room: 30 })]`. A guide listing the same scale on
  that side too is refused; give its options in one of them.
- A legend or colorbar in `guides` shows the scales it names; the automatic
  legend shows the rest.

```ts
import { axis, createChart } from "herceg";

createChart(element, {
  timeZone: "UTC",
  x: { ticks: { every: "6 hours" }, format: { time: "%H:%M" } },
  guides: [
    axis({
      scale: "x",
      tick: { direction: "in" },
      layers: [{ id: "day", ticks: { every: "day" }, format: { time: "%a %b %-d" }, labels: { row: 1 } }],
    }),
    axis({ scale: "y", place: { side: "right" } }),
  ],
  marks: [line(metrics, { x: "time", y: "load" })],
});
```

```python
hg.Chart(df, time_zone="UTC",
    x=hg.AxisOptions(ticks=hg.Ticks(every="6 hours"), format=hg.Format(time="%H:%M")),
    guides=[
        hg.axis("x", tick=hg.Tick(direction="in"), layers=[hg.TickLayer(
            id="day", ticks=hg.Ticks(every="day"), format=hg.Format(time="%a %b %-d"),
            labels=hg.TickLabels(row=1))]),
        hg.axis("y", place=hg.Place(side="right")),
    ],
).line(x="time", y="load")
```

### The guide compiler

The automatic axes and legend, tick counts, axis titles, and Intl formats
and number patterns (`{ number: ",.0f" }`), an axis' own or its
[fields'](fields.md#charts), are in every chart's bundle. A chart asking for
more loads a guide compiler, once per page, and draws its first frame when
it has loaded (`chart.loading` settles then); static output brings it along.
A chart asks for more with:

- `guides`, `fields` that give more than labels and those formats
  ([Charts](fields.md#charts)), or a scale in `scales` other than a scale of
  categories (`"ordinal"`) or an `"identity"` scale;
- on `x`, `y`, `yRight`, or a subplot's own: `padding` other than `"auto"`,
  `place`, `room`, or `order`; `ticks` other than a count (`6` or
  `{ count: 6 }`; in a subplot's own, only the number); a `grid` object; a
  `format` or `tooltipFormat` other than Intl options and number patterns
  (a time pattern, a duration, a unit with prefixes, a fiscal year, a
  function), or a number pattern whose `prefix` or `suffix` breaks its line;
- tick labels aligned by style (`align` or `verticalAlign` in a
  `tickLabel` or `text` style, in the theme or an axis' `style`);
- a mark's nonzero `zIndex`, a mark on a position scale of the chart's own
  (`{ field, scale }`), or an annotation listed in the legend (`legend:
  true`);
- `legend` settings other than `place` and `style` (`columns`, `entries`,
  `room`, ...);
- visibility set in one panel (`setVisibility(key, shown, { panel })`), a
  mark hidden whole, or a mark's rows hidden by a field's value.

It is about 40 KB of gzipped JavaScript, and about 5 KB more of format
patterns and markers it shares with the feature compiler, field displays,
and tooltip fields, where none of those loaded them first. Its code takes
0.2 to 0.6 MB of heap once a page, more where charts run more of it. A
chart drawn with it then keeps only what its guides draw: nothing more for
`padding` alone, about 15 KB for a listed axis of one layer, and about
76 KB for an axis of four layers, 41 KB of it its labels' SVG elements
(Chrome). Where that matters and the data's ends are known, give the axis
a fixed `domain` rather than `padding: 0`: a set domain is drawn as given,
without padding, and needs no compiler.

Bars, error bars, candles, waterfalls and histograms extending past a set
domain end bound their value axis to 1,024 CSS pixels beyond the plot edge,
as do regions and rules on either axis, keeping their bases and in-domain
positions unchanged while the plot clips the excess.

## Scale options

`x`, `y`, and `yRight` (Python `hg.AxisOptions`, or a dict) take:

| Option | Means |
| --- | --- |
| `type` | `"linear"`, `"log"`, `"time"`. A continuous axis is a time axis when a mark places times on it. Categories have no type: an axis shows them where the column holds them, so give numbers that name things as `category(values)` in the table (Python: `astype("category")`), which `domain` orders ([Numbers as categories](data.md#numbers-as-categories)). |
| `domain` | Fixed ends; on a category axis, the categories in their bands' order ([How bands are ordered](#how-bands-are-ordered)). |
| `order` | `"rows"`: on a category axis, bands in the order the marks' rows give them, so bars over a view sorted by value are ranked ([In the rows' order](#in-the-rows-order)). |
| `nice`, `zero` | Round the ends to ticks; include zero (bars' value axes do by default). A time domain of a millisecond or less (one instant, such as a lone bar's) is kept as it is, so one bar has one tick along x and y alike. |
| `padding` | Room past the data: automatic for markers (lines' and areas'), rug ticks, and bar labels, a share, or pixels (Python `hg.Pixels`). A set `domain` takes none unless given. Category axes refuse it: their bands keep room of their own, a fifth of a band's step at each end as between bands (none where a heatmap's cells are on the axis), in which the pointer names the outer band ([`pointer.categories`](interaction.md#events)). |
| `scope` | Which panels share the scale ([Layout](layout.md#sharing-scales)). |
| `repeat` | `"outer"` (default) or `"all"`: which panels sharing the scale label it. |
| `title`, `show`, `grid` | The axis title; hide the axis; grid lines (`{ zIndex }` to draw them over data). |
| `ticks`, `format` | [Ticks](#ticks), and how [tick labels](#formats) are written: `format` writes nothing else. |
| `tooltipFormat` | How tooltips, the keyboard, crosshair labels, and SVG titles write values, over the value field's format ([How inspected values are written](#how-inspected-values-are-written)). |
| `style` | The axis' roles: `tickLabel`, `axisTitle`, `axisLine`, `tick`, `grid` ([Styling](styling.md#role-styles)). |
| `breaks`, `seams` | Time x axes: [breaks](#time-axis-breaks). |
| `place` | The chart's `x` on `"top"` or `"bottom"`, its `y` on `"left"` or `"right"` (`{ side }`, Python `hg.Place(side=...)`), as an [axis](#axes) on that side. |
| `room` | The pixels the axis takes beside the plots, as an [axis'](#axes) `room`. A subplot's own holds that subplot's axis, and subplots without one take the chart's; plots across a layout's track still line up. |

`scales` also holds scales of categories (`{ map }`, or `{ type: "ordinal", ... }`) that
channels read by name, and position scales of a mark's own (see
[Styling](styling.md#scales-of-categories) and
[Marks](marks.md#placing-rows-by-pixels-or-fractions)).

Values that only rounding tells apart count as one: averages of equal
numbers, which differ in their last digits, are drawn as a level line and
in one color. This holds where a value axis (y, yRight, `yAxes`, a scale of
`scales` along y, x over categories or under horizontal bars, a 3D chart's
z), a color ramp, a sparkline, or bins without a `step` fit their ends to
values less than a ten-billionth of them apart. Whole numbers below 2^53
always stay apart; larger ones count as one too, exact or not. Set `domain`
or `colorDomain` on a linear scale to see such differences.

### How bands are ordered

A category axis has a band for each category its marks place on it. By
default the bands follow the first table's category dictionary, where
categories come in the order they first appear, and other marks'
categories come after them. Views do not reorder bands: bars over a view
sorted by value stand in dictionary order unless the axis takes the
[rows' order](#in-the-rows-order), and a filter leaves the
remaining bars where they were. A table whose rows are written anew can
change the order: a [groups' table](data.md#row-groups) drops a group a
filter empties, and adds it back after the others when the filter clears.

`domain` lists the categories in the order their bands take:

```ts
createChart(element, {
  x: { domain: ["North", "South", "East", "West"] },
  marks: [bar(byRegion.table, { x: "region", y: "revenue" })],
});
```

```python
hg.Chart(totals, x=hg.AxisOptions(domain=["North", "South", "East", "West"])).bar(
    x="region", y="revenue"
)
```

- **Every listed category keeps its band**, with rows or without, so bars
  hold their places as filters come and go.
- **Categories the list leaves out** follow it, in the order they take
  without it. None is dropped.
- **Everything on the axis follows the list**: every mark (bars, points,
  lines, heatmap cells), what the pointer, tooltips, the keyboard, and
  clicks read, and static exports. Colors and legend entries keep the
  dictionary order ([Styling](styling.md#colors-follow-what-series-stand-for)).
- **Panels.** Facet panels share the chart's order. Panels with scales of
  their own (`scope`) show the bands their rows hold and every listed one,
  in the listed order. Subplots' own lists join the chart's in one order
  that keeps every list's, which each subplot's bands take (a category
  another subplot lists can fall between two of its own); lists ordering
  two categories both ways are refused.
- **The missing category.** `null` (Python `None`) places the band of rows
  missing a category, and keeps it with rows or without:
  `["South", null, "North"]`. Every mark drawn on the axis puts its rows
  missing the category there. Without null in the list, that band comes
  last, where a field display gives it ([Missing categories](fields.md#missing-categories)).
- **3D charts'** category axes take a list too.
- **Refused:** a list on an axis of numbers or times (and on one where a
  heatmap bands numbers), and two ends on an axis of categories. Specs
  (`validateSpec`, Python) also refuse a category listed twice and a list
  mixing names and numbers; TypeScript's types refuse the mix in code.

#### In the rows' order

`order: "rows"` places the bands in the order the marks' rows give them:
each category where its first row is, so bars over a view sorted by value
are ranked, and ranked again as the values change:

```ts
const byValue = rowView(brands, { sort: [{ field: "value", order: "descending" }] });
createChart(element, { x: { order: "rows" }, marks: [bar(byValue, { x: "brand", y: "value" })] });
```

```python
ranked = brands.sort_values("value", ascending=False)
hg.Chart(ranked, x=hg.AxisOptions(order="rows")).bar(x="brand", y="value")
```

- **Each mark's categories** come in its rows' order, after those of the
  marks before it. Streamed rows bring new categories in at their place.
- **Found again** whenever the rows change: a value edited, rows appended
  or dropped, the view filtered or sorted again. Bars are named by their
  category, so with value transitions
  ([Animation](interaction.md#animation)) each moves to its new band.
- **Colors and legend entries** keep the dictionary's order, as with a list.
- **The missing category's band**, where a field display gives one, comes
  last.
- **Panels.** Facet panels sharing the scale share one order, of all their
  rows; panels with scales of their own (`scope`) are each in their own
  rows' order. A subplot's `order` or `domain` replaces both of the chart's:
  they are one setting, the band order. Known limit: stacked areas whose
  stack reads neighboring bands (`gaps: "interpolate"`, `support` other
  than `"union"`, the `"wiggle"` offset, `order: "inside-out"`) stack in
  the chart's band order, not in such a panel's own.
- **Refused:** `order` with a `domain` (on one axis, or one on `x` and the
  other on `scales.x`), on an axis of numbers or times, on bands of numbers
  or times (a heatmap's `xBanded`), on bands a mark orders itself (a
  dendrogram's leaves), and on 3D axes, which take a list. A waterfall's
  balances run in the chart's band order, so its position axis refuses
  rows' order in panels with scales of their own: use `scope: "chart"`
  or drop `order`.

## Ticks

| `ticks` (Python `hg.Ticks`) | Ticks |
| --- | --- |
| `6`, `{ count: 6 }` | About six round values, fewer where their labels would meet under `overlap: "show"` ([below](#automatic-ticks-and-their-labels)) (default: a count from the axis' length). |
| `{ finest: 1 }`, `{ count: 6, finest: "month" }` | Automatic ticks, none finer than a step or a calendar unit ([below](#how-fine-automatic-ticks-go)). |
| `{ every: 10, anchor?: 5 }` | One every 10 on a number axis, from `anchor` (0). |
| `{ every: "6 hours" }`, `{ every: { unit, step? } }` | Calendar steps in the chart's `timeZone` (`"day"`, `"2 weeks"`, `"month"`, `"quarter"`; millisecond to year), at the same places whatever the view: weeks from the chart's [`weekStart`](#weeks-and-quarters), months and quarters within the year. |
| `{ every: { milliseconds: 21600000 }, anchor? }` | Elapsed time, the same length across daylight saving changes (Python: a `timedelta`). |
| `{ every: "3 months", fiscal: { start: 7 } }` | Steps of months and years counted from a fiscal year's first month (Python `hg.Fiscal(start=7)`), at local midnight on the first. |
| `{ values: [15, 95] }` | Exactly these, those inside the domain. |
| `(context) => values` | JavaScript only: from `{ scale, type, domain, pixels, count, timeZone, weekStart, locale }`. |

- Log axes take a count or values ([below](#log-axes)); category axes label
  the categories that fit and take neither. Neither takes `finest`.
- Zoomed far out, steps closer than two pixels give way to coarser ones on
  the same boundaries.
- Ticks inside time-axis breaks are left out.

### Automatic ticks and their labels

Automatic ticks (no `ticks`, a count, `{ count }`, or `finest`) take an interval at
which their labels do not meet, judged as `overlap: "hide"` judges them:

- **x labels** stand at least 4 px apart, by their widths with their
  boxes' padding. Each digit counts as the widest of its script's ten in
  the label's font, or a label as drawn where that is wider, so a
  streamed or panned axis keeps its interval while its digits change; it
  changes where a label of another shape comes into view (a date at
  midnight), or the view's span crosses a threshold, as round steps do.
- **y labels** do not overlap: each label's lines (of the style's
  `lineHeight`, which keeps their text apart) with its box. Turned x
  labels are judged as turned: 4 px apart along their text, their lines
  not overlapping across it.
- **Which interval.** The axis plans its count; where neighbouring labels
  meet, each of the eight whole counts below it in turn, keeping the first
  whose labels fit (on an axis with [breaks](#time-axis-breaks), which
  thins ticks by the count, the fitting one of the eight with the finest
  interval, then the most ticks); past those, half the count, and half
  again, to one tick's count, where labels still meeting the one before
  them are left blank, their ticks and grid lines kept. So the interval is
  the finest among the counts tried, not of every interval there is.
- **Counts** given are whole (2.5 is planned as 3) and at most one for
  every two pixels of the axis, so a count of `1e20` plans as the axis'
  length allows.
- **Chosen ticks** (`every`, `values`, a function) are drawn as given,
  whatever their labels do. Axes the guides list fit their layers' labels
  as each layer draws them (aligned, turned a fixed angle, inside the
  plot, moved inside the chart or an inset where they would cross it), in
  every panel drawing them. Labels `ends: "hide"` leaves out still count,
  so an interval can be coarser than the labels drawn need. Layers kept
  apart their own way (`"hide"`, `"stagger"`, `"wrap"`, rotation
  `candidates`) keep the count's interval. One limit: an axis' own x
  labels in a row past the first (`labels: { row: 1 }`) are judged at
  their ticks, so where the chart's side moves the end ones in they can
  still meet; a layer of its own in that row fits as drawn.
- **Static exports** measure text with built-in metrics unless given
  `measureText`, so an axis just at a threshold may take a coarser
  interval than the page does; with `measureText: measurer(document)`
  (`measurer` from `herceg`) they agree.

A view of 1.2 seconds on a plot 864 px wide asks for nine ticks: every
100 ms, 72 px apart, where "05:38:59.400" is about 72 px wide at 12 px. It
steps every 200 ms instead, 144 px apart.

### How fine automatic ticks go

`finest` keeps automatic ticks off values that mean nothing for the data:
a count of orders between whole numbers, a monthly total between month
starts. Automatic ticks still thin where their labels would meet, but only
to coarser ticks of the same kind.

| `finest` | Ticks | Coarser ticks |
| --- | --- | --- |
| A step: `1`, `0.25`, `5` | Multiples of it from 0 | 1, 2, 5, 10, 20, ... times it |
| A unit: `"day"`, `"month"`, ... | Its starts in the chart's `timeZone` | Steps of it, and of larger units: days, weeks, months (1, 3, or 6), years |
| `"week"` | The chart's [`weekStart`](#weeks-and-quarters) at midnight, Monday by default | The same day 2, 5, 10, ... weeks apart, never month starts |
| `"quarter"` | Quarter starts, written as [quarters](#weeks-and-quarters) | Every other quarter, then years |

```ts
x: { ticks: { finest: 1 } }                  // whole numbers: 1 · 2 · 3 · 4 · 5
x: { ticks: { count: 6, finest: "month" } }  // steps of 1, 3, or 6 months, then years
// Python: hg.AxisOptions(ticks=hg.Ticks(finest=1)),
//         hg.Ticks(count=6, finest="month")
// Spec:   { "x": { "ticks": { "finest": 1 } } }
```

- **Units** are `"millisecond"`, `"second"`, `"minute"`, `"hour"`, `"day"`,
  `"week"`, `"month"`, `"quarter"`, and `"year"`, on time axes; steps are
  numbers above 0, on number axes.
- **Rounded domains** (`nice`) end on the same ticks: quantities from 0.3
  to 4.3 round to 0–5 by whole numbers, and four month starts to their
  first and last.
- **Day steps** restart each month on days 1, 1 + step, 1 + 2 × step,
  and so on, as `every: "N days"` does. The last step to the next month's
  first can be shorter, keeping ticks on the same dates as a view pans.
- **Few or no ticks.** A domain or view between two multiples or two
  boundaries has no ticks, and one narrower than the step has one at
  most, never a fraction.
- **Labels** are written at the interval chosen: months as "Feb 2025 ·
  Mar · Apr", whatever a finer interval would write.
- **Everywhere automatic ticks are:** short forms, listed axes, tick layers,
  and colorbars. A layer's own `ticks` say how fine its ticks go; a layer
  without `ticks` keeps its axis'.
- **Breaks.** A tick moved out of a break to the session it opens stands
  for the day (or month, or year) that begins in the break, so it is kept;
  a tick moved within a day (an hour moved past a lunch break) is left out
  where it is not on its unit's boundary.
- **Refused** with `every`, `values`, or a function, which choose the ticks
  themselves, and with `anchor` and `fiscal`, which go with `every`; on log
  axes, whose ticks are powers of ten and their digits, and on category
  axes. A step on a time axis and a unit on a number axis are refused too.
- **Defaults** stay as they are: whole numbers and calendar units are
  never read from the data. Python's `herceg.express` gives the count axes
  of `histplot` and `ecdfplot(normalize="count")` `finest=1` where they
  count rows unweighted.

### Weeks and quarters

Weeks start on the chart's `weekStart`: `"mon"` (the default), `"tue"`,
`"wed"`, `"thu"`, `"fri"`, `"sat"`, or `"sun"` (Python `week_start`). It
sets, in the chart's `timeZone`:

- week ticks: `every: "week"` and `"2 weeks"`, `finest: "week"`, and
  automatic ticks stepping by weeks. Steps of several weeks count from a
  fixed week, so they stay on the same days as the view pans;
- where `breakBy: "week"` breaks lines and areas ([Marks](marks.md#line-breaks-and-conditional-bands));
- bins of weeks in histograms;
- the weeks of calendar heatmaps (`calendar: "weeks"`). A heatmap's own
  `weekStart` sets its calendar alone; the axis' week ticks keep the
  chart's.

Tick and format functions are told it (`context.weekStart`).

Quarters start on the first of January, April, July, and October, and
are ticked where asked for: `every: "quarter"` and `"2 quarters"`, and
`finest: "quarter"` (quarter starts where their labels fit, then years).
`breakBy: "quarter"` breaks lines and areas at them. Automatic ticks step
by months ("Jan 2025 · Apr · Jul"), whose names Intl writes in every
locale. Ticks of quarters read "Q1 2025 · Q2 · Q3", each year's first
quarter and the first label with its year; the "Q" is the same in every
locale, and the numbers are the locale's. A format pattern writes them
otherwise, `%q` the quarter's number: `format: { time: "%Y Q%q" }`.
Quarters do not take `fiscal`; fiscal quarters step by `"3 months"` with
it ([Formats](#formats)).

```ts
createChart(element, {
  timeZone: "UTC",
  weekStart: "sun",
  x: { ticks: { every: "week" } },
  marks: [bar(weekly, { x: "week", y: "orders" })],
});
// Python: hg.Chart(weekly, time_zone="UTC", week_start="sun",
//                  x=hg.AxisOptions(ticks=hg.Ticks(every="week"))).bar(x="week", y="orders")
// Spec:   { "timeZone": "UTC", "weekStart": "sun", "x": { "ticks": { "every": "week" } }, ... }
```

### Time labels

Without a format, each tick of a time axis is written to the finest
calendar field it is not aligned to, in the chart's `timeZone` and
`locale`: "09:00", midnight as its date ("Mar 11"), the first of a month
as the month ("Apr"), and the first of January as the year ("2025"). A
boundary in view says the larger unit there.

The first label is written whole, with its year and a time of day's date,
so the axis says which year and which day it shows where no boundary in
view does:

| Ticks step by | Labels |
| --- | --- |
| Years | 2010 · 2015 · 2020 |
| Quarters (asked for) | Q3 2024 · Q4 · Q1 2025 · Q2 |
| Months | Feb 2024 · Mar · Apr · May |
| Weeks, days | Mar 3, 2024 · Mar 5 · Mar 7 |
| Hours, minutes | Mar 10, 2024, 09:00 · 10:00 · 11:00 |
| Seconds | Mar 10, 2024, 09:00:05 · 09:00:10 · 09:00:15 |
| Milliseconds | Mar 10, 2024, 09:00:00.200 · 09:00:00.400 |

- **A boundary first** is written to the step, not as the larger unit it
  starts: "Jan 2024 · Apr · Jul" by months, "Mar 10, 2024, 00:00 · 06:00"
  by hours. Within a day a tick keeps its own label's precision: 09:00 on
  a 200 ms axis is "Mar 10, 2024, 09:00".
- **A lone tick** has no step to go by, so it is written as finely as its
  value needs, from its month down: one bar of January 2026 reads "Jan
  2026" (not "2026", which reads as the whole year), and others "Mar 10,
  2026" or "Mar 10, 2026, 09:30". A lone tick of a yearly axis is its
  year. An empty axis writes nothing.
- **A lone instant.** A fitted time axis whose marks place one instant
  shows the hour either side of it, and ticks that instant alone (with a
  `finest` unit, where it is one of the unit's boundaries). A domain or
  view set, and `every`, `values`, or a function, plan their own ticks.
- **Panning and streaming.** The first label in view carries it, so it
  moves to the next tick as ticks scroll out; the others stay as written.
- **Neighbours.** Automatic ticks fit their labels as written plain.
  Labels the first meets only for being whole are left blank, their ticks
  and grid lines kept, rather than the axis taking a coarser step; chosen
  ticks (`every`, `values`, a function) leave them blank too.
- **No room for it whole.** Where a room would shorten it (y) or cannot
  hold its turned row (x), or under `ends: "hide"` where it would cross
  the chart's edge, the first label is written as the others are. Under
  `ends: "room"` the margin widens for it as for any end label.
- **Breaks.** A tick moved to the session it opens is written whole as
  that day ("Mar 10, 2025") or month.
- **Formats and layers.** Labels a `format` writes are as it writes them.
  Each layer of default labels writes its own first label whole.
  `labels: { context: false }` writes an axis' or a layer's first label
  as the others are ([Tick labels](#tick-labels)); short forms take no
  `labels`, so list the axis.
- **Single values.** Tooltips, crosshair labels, and the keyboard write
  each time whole, as precisely as the scale resolves them, in the same
  form ("Mar 10, 2024, 09:00"); a 3D chart's description writes its time
  axes' ends so too.

```ts
axis({ scale: "x", labels: { context: false } })
// Python: hg.axis("x", labels=hg.TickLabels(context=False))
// Spec:   { "type": "axis", "scale": "x", "labels": { "context": false } }
```

### Log axes

Log axes tick and label as d3's log scales do, for the axis' count (its
`ticks`, else one per 45 px along y and 80 px across x):

- **Ticks.** Where the domain spans fewer decades than the count, every
  digit of each decade inside it (1 to 9 × 10ⁿ); otherwise powers of ten,
  every 1, 2, 5, 10, ... decades. A span holding fewer than half the count
  of digits takes linear ticks.
- **Labels.** A tick is labelled when its leading digit is at most
  max(1, 10 × count ÷ ticks), so about `count` labels stand however many
  ticks the decades take; the other ticks keep their tick marks and grid
  lines. Where no digit is that low (3 to 9 on a short axis), the first and
  the last tick are labelled. Powers of ten and linear ticks are all
  labelled.
- `format` writes the labelled values only: a function is called for them,
  told each one's `index` among all the ticks and their `values`. Without
  a format, each value has the decimals it needs ("0.2", "1", "1,000"),
  and from a million they are compact ("1M").
- `{ values }` are all labelled, as on other axes.
- d3's count is 10: `ticks: 10` labels as a d3 chart of any size does.

```ts
// 0.2× to 0.7×, 1× to 6×; 0.8 and 0.9 ticked, unlabelled. Tooltips: "2.35×".
y: { type: "log", domain: [1 / 6.5, 6.5], nice: false, ticks: 10, format: (v) => `${v}×`,
     tooltipFormat: { number: ".3~g", suffix: "×" } }
```

```python
hg.AxisOptions(type="log", domain=(1 / 6.5, 6.5), nice=False, ticks=10,
               format=hg.Format(number="~g", suffix="×"),
               tooltip_format=hg.Format(number=".3~g", suffix="×"))
```

## Formats

An axis' `format` writes its tick labels, and nothing else. Put what a
value *is* (a percent, an amount of money, a duration, a unit) on its
[field](fields.md), which ticks, tooltips, labels, legends, and the
keyboard all read; put how the axis shortens it (`{ notation: "compact" }`,
fewer decimals) on the axis.

```ts
createChart(element, {
  fields: { revenue: { format: { style: "currency", currency: "USD" } } }, // tooltips: "$48,210.46"
  y: { format: { style: "currency", currency: "USD", notation: "compact" } }, // ticks: "$40K"
  marks: [bar(sales, { x: "region", y: "revenue" })],
});
```

```python
usd = {"style": "currency", "currency": "USD"}
hg.Chart(sales, fields={"revenue": hg.FieldDisplay(format=usd)},
         y=hg.AxisOptions(format={**usd, "notation": "compact"})).bar(x="region", y="revenue")
```

| `format` (Python `hg.Format`) | Writes |
| --- | --- |
| Intl options | `Intl.NumberFormat` options on number axes, `Intl.DateTimeFormat` on time axes (Python: a dict of the camelCase names). |
| `{ number: ",.2f" }` | A d3-format pattern `[sign][,][.precision][~][type]`: sign `-`, `+`, `(`, or space; `,` groups thousands; `~` trims zeros; type `d`, `f`, `e`, `g`, `s` (SI, `"1.5k"`), `%`, or none; precision 1 to 21 significant digits (`g`, `s`, none) or 0 to 20 decimals (`f`, `e`, `%`). Digits and separators are the locale's. |
| `{ time: "%b %d %H:%M" }` | A strftime pattern in the chart's time zone: `%Y %y %q %m %d %e %H %I %M %S %L %p %a %A %b %B %z %%`, `%q` the quarter (1 to 4); `%-d` drops padding. Other text is written as it is, so a pattern of text alone (`"★"`) writes the same label at every tick. |
| `{ time: "FY%y Q%q", fiscal: { start: 7, name? } }` | Years and quarters of a fiscal year starting on the first of month `start`, named by the year it ends in (`name: "end"`, the default) or starts in (`"start"`). Months and days stay the calendar's. |
| `{ number: ",.0f", prefix: "$", suffix: " req/s" }` | A number pattern with text around the number, inside its sign: "-$1,234", "($1,234)". |
| `{ duration: "millisecond", maxUnits?, decimals? }` | Lengths of time in the given unit (`"nanosecond"`, `"microsecond"`, `"millisecond"`, `"second"`, `"minute"`, `"hour"`, `"day"`), in their largest units: 66,000 ms is "1m 6s". At most `maxUnits` units (1 to 7, 2 by default), the last with `decimals` (0 to 20, 0 by default). |
| `{ si: "B", decimals? }` | Numbers in the given unit with SI prefixes, n to E by 1,000: 1,500,000 is "1.5 MB". |
| `{ binary: "B", decimals? }` | Numbers in the given unit with binary prefixes, Ki to Ei by 1,024: 1,572,864 is "1.5 MiB". |
| `(value, context) => string` | JavaScript only. `""` leaves a tick unlabeled. |

- A tick is its value, never its text: "Apr" of 2024 and "Apr" of 2025 are
  two ticks with their own grid lines. Where `format` writes neighboring
  automatic ticks alike, the axis takes a coarser interval that tells them
  apart, so a date-only format uses day ticks. A label still repeating the
  one before is left blank and its tick kept, on automatic and chosen ticks
  alike (`labels: { duplicates: "show" }` writes it).
- A label of text alone repeats at every tick, so only the first is
  written unless `duplicates` is `"show"`. To mark chosen days with an
  icon in place of their numbers, give a layer the days and the icon:

  ```ts
  axis({
    scale: "x",
    layers: [
      {
        id: "releases",
        ticks: { values: releaseDays },
        format: { time: "★" },
        labels: { priority: 1, duplicates: "show" },
      },
    ],
  });
  // Python: hg.TickLayer(id="releases", ticks=hg.Ticks(values=release_days), format=hg.Format(time="★"),
  //                      labels=hg.TickLabels(priority=1, duplicates="show"))
  ```

  The layer's labels share the axis' row, and `priority` keeps them where
  they collide with the day numbers.
- Specs and Python carry every form but functions, which stay in
  JavaScript; `validateSpec` refuses them with their path.
- Durations round the last unit, and rounding carries into larger units
  (59,999.6 ms is "1m"); units that round to zero after the first are left
  out ("1h", not "1h 0m"), and zero is "0" in the given unit ("0ms").
- Prefixes are chosen after rounding (999,960 B is "1 MB", not "1,000 kB").
  SI writes none from 1 to under 1,000, binary none under 1,024, and values
  past the largest prefix keep it. Given `decimals` are exact, zeros kept;
  without them, up to one decimal, zeros dropped.
- Units are text: values must already be in the unit the format names.
  Unit symbols are fixed (d, h, m, s, ms, µs, ns, and the prefixes);
  digits, separators, and the minus sign are the locale's. NaN and
  infinities are written as Intl writes them, without a unit.
- On axes, durations and prefixed numbers without `decimals` take the
  decimals that tell neighboring ticks apart ("1.0 MB", "1.5 MB"), and
  durations go down to the unit of the step between ticks, past
  `maxUnits` ("1m 20s").
- Every option that takes a format takes every form: axes' `format` and
  `tooltipFormat`, tick layers, colorbars, label parts, bar, rule, region,
  text, and annotation labels, tooltip fields (their field's kind's
  forms), and gauges (number forms). Time axes refuse number forms, and
  number axes `{ time }` patterns. Grid columns and 3D charts' axes take
  Intl options.

  ```ts
  createChart(host, {
    fields: { latency: { format: { duration: "millisecond" } } },
    y: { tooltipFormat: { duration: "millisecond", maxUnits: 3 } },
    marks: [line(requests, { x: "time", y: "latency", tooltip: { fields: [{ field: "bytes", format: { binary: "B" } }] } })],
  });
  ```

  ```python
  hg.Chart(requests, fields={"latency": hg.FieldDisplay(format=hg.Format(duration="millisecond"))},
           y=hg.AxisOptions(tooltip_format=hg.Format(duration="millisecond", max_units=3))).line(
      x="time", y="latency",
      tooltip=hg.Tooltip(fields=[hg.TooltipField("bytes", format=hg.Format(binary="B"))]))
  hg.Format(si="b/s", decimals=2)            # "12.35 Mb/s"
  hg.Format(number=".3~s", suffix=" req/s")  # "1.23k req/s"
  ```
- Only steps of months or years and `{ time }` patterns take `fiscal`; counts,
  values, quarters, number patterns, and Intl options are refused with it.
  Fiscal quarters are steps of `"3 months"` with `fiscal`, as below.
- A fiscal row under monthly ticks gives one object to both, so ticks and
  labels agree:

  ```ts
  const fiscal = { start: 7 };
  axis({
    scale: "x",
    layers: [{ id: "quarter", ticks: { every: "3 months", fiscal }, format: { time: "FY%y Q%q", fiscal }, labels: { row: 1 } }],
  });
  ```

  ```python
  fiscal = hg.Fiscal(start=7)
  hg.axis("x", layers=[hg.TickLayer(id="quarter", ticks=hg.Ticks(every="3 months", fiscal=fiscal),
                                    format=hg.Format(time="FY%y Q%q", fiscal=fiscal), labels=hg.TickLabels(row=1))])
  ```

### How inspected values are written

Tooltips, the keyboard's announcements, crosshair labels,
`chart.formatValue`, the text alternative, and static SVG's `<title>`s
write a value alike, on 2D and 3D charts, by the first of these that
applies:

1. Its field's missing text, or a mapping of its field that matches it.
2. The axis' `tooltipFormat`; on a position scale of the chart's own, the
   scale's (`scales.name.tooltipFormat`, Python
   `hg.Scale(tooltip_format=...)`).
3. Its field's format (`fields`).
4. Herceg's default: numbers with the decimals their size needs
   ("48,210.46", "0.123"); times as dates with times of day, as precise as
   the axis resolves them, in the chart's time zone.

The axis' `format` is never one of them:

```ts
const sales = table({ region: ["A", "B"], revenue: [48_210.4567, 1_234.5] });
const compact = { notation: "compact", maximumFractionDigits: 1 } as const;
y: { format: compact }                     // ticks "40K"; tooltips "48,210.46"
y: { format: compact, tooltipFormat: {} }  // tooltips "48,210.457": {} is Intl's defaults
y: { format: compact, tooltipFormat: compact } // both "48.2K"
```

```python
compact = {"notation": "compact", "maximumFractionDigits": 1}
hg.AxisOptions(format=compact)                     # ticks "40K"; tooltips "48,210.46"
hg.AxisOptions(format=compact, tooltip_format={})  # tooltips "48,210.457"
```

- **Several fields on one axis.** Each series' value is written by its own
  field. The axis' own values (crosshair labels, `chart.formatValue`)
  take the format the fields agree on, else the default.
- **Normalized shares** (`stack: "fill"`) read as percents by default
  ("25%", "33.3%"), with the same significant-digit rule as other default
  numbers. An explicit `tooltipFormat` overrides this; `tooltipFormat: {}`
  writes Intl's default decimals. Give the axis `format: { style: "percent" }`
  for percent ticks too. The raw value beside a share in a tooltip keeps its
  field's format, else the default number writing. The chart's text alternative
  describes raw values in that same writing. This percent fallback belongs to
  the normalized mark alone: other marks, crosshair labels and
  `chart.formatValue` keep the axis' usual value writing. Set `tooltipFormat`
  on the axis too to write its values as percents.
- **Times** keep their precision and zone on an axis whose `format` writes
  only months ("%b"); `tooltipFormat` writes them otherwise
  (`{ time: "%H:%M" }`).
- **Parts.** A tooltip field's or a label part's own `format` writes that
  part, whatever the axis and field say.
- **Drawn labels** (bars' value labels, `{ value: true }` parts of rule,
  text, and series labels) write values in their own `format`, else their
  field's, else the default: neither of the axis' formats.

## Axes

`axis({ scale, ...options })` (Python `hg.axis(scale, ...)`; in specs
`{ type: "axis", scale }`):

| Option | Means |
| --- | --- |
| `scale` | `"x"`, `"y"`, `"yRight"` (Python `"y_right"`). |
| `place` | `{ side }`: x `"bottom"` (default) or `"top"`; y `"left"` or `"right"`; yRight `"right"`. One axis per side. |
| `id` | A name of its own. |
| `title`, `ticks`, `format`, `grid`, `show`, `style` | As the short form's. Grid lines follow the axis on the default side. |
| `tick` | `{ direction: "out" \| "in" \| "cross", length }` or `false`. x axes draw 5 px ticks out by default, y axes none. |
| `labels` | [Tick labels](#tick-labels), or `false`. |
| `line` | Draw the axis line (x axes do, y axes do not, by default). |
| `layers` | More tick layers `[{ id, ticks, format, tick, labels, style }]`: minor ticks (`labels: false`), day boundaries in a second row. |
| `repeat` | `"all"` draws the axis by every panel sharing the scale. |
| `room` | The pixels the axis' ticks and labels take beside the plot, its title aside, so plots of charts and panels line up (`room: 28`), or bounds on what they need (`{ min, max }`, either left out for no bound; Python `(least, most)`, `None` for no bound: `(40, None)`). Unset, it is the short form's. Tick marks are not shortened, so a room shorter than the outward ticks is refused. Refused on colorbars. [Legends](#legends) take a room of the same type. |

What does not fit a room is left out, never drawn past it:

- **y axes** shorten labels wider than the room with an ellipsis. Category
  names may take all of a room, in place of the 30% of the chart's width
  they are [shortened to otherwise](#tick-labels). `room: 240` is a demand:
  the axis takes 240 px at any width. `room: { max: 240 }` is a ceiling:
  long names get up to 240 px and short ones what they need, and where that
  would leave the plots less than 48 px wide, counting both sides, titles,
  and every column of panels, names go back to the 30%, or the room's `min`
  where that is more. So names shortened in a narrow chart are whole in a
  wide one. `room: { min: 180 }` alone is a floor: the axis takes 180 px or
  more, and names get the wider of the 30% and what those 180 px hold.
  Between a facet's columns, a room that would leave the plots less than
  48 px gives way: labels there take what they need, names up to the 30%,
  written alike in every panel. Names of several lines may lose their last
  ones there, and in subplots as narrow.
- **x axes** keep their rows of labels (`labels.row`) from the plot
  outward and leave out whole the first row that does not fit and those
  beyond it, with every layer and lane in it; their tick marks stay.
  Labels inside the plot take no room. Rotations deeper than the room are
  not tried (the labels thin instead), and wrapped labels keep the lines
  that fit, the last ending with an ellipsis. Hours over days in a room
  for one row lose the days, so give such axes a room their rows fit.
- **A row's depth** on an x axis is its deepest label: its lines of the
  labels' `lineHeight` (1.25 × the font size by default, rounded), a
  turned label's turned block, or for staggered labels
  (`overlap: "stagger"`) two lanes 2 px apart. Before the first row comes
  how far labels stand from the axis line, as on y axes:
  - by default 8 px (0.65 × the font size above 12 px), and the length of
    outward tick marks past 5 px;
  - with `labels.gap`, the outward tick marks and the gap
    ([Tick labels](#tick-labels) says where it ends).

  Rows after the first add 2 px between them; labels in boxes add their
  padding and outline, haloed labels their halo. At the default 12 px a
  row needs 23 px, staggered 40 px. A 16 px room holds a row of 10 px
  labels (13 px lines) where the outward tick marks and `labels.gap` add
  up to 3 px or less; the default 8 px gap leaves it out.

An x axis on top needs panels without headers; a y axis on the right
beside each row's last panel needs rows that share y.

## Tick labels

| `labels` (Python `hg.TickLabels`) | Means |
| --- | --- |
| `rotation` | Degrees clockwise from -90 to 90 (`-45` reads upward to its tick), or `{ candidates: [0, -45, -90] }`: the first at which neighbors do not overlap. x axes; category names turn by themselves ([below](#category-names)). |
| `overlap` | `"show"` (default: every label at its tick, automatic ticks at an interval their labels [fit](#automatic-ticks-and-their-labels)), `"hide"` (every n-th label kept, blank ones not counted), and on x axes `"stagger"` (alternate rows) and `"wrap"` (at spaces, three lines at most). The last three keep the count's interval. [Category names](#category-names) go their own way by default. |
| `row` | 0 by the axis line, 1 beyond it: rows for layers. x axes. |
| `priority` | Which labels of a row stay where they collide: the higher. |
| `duplicates` | `"hide"` (default) or `"show"` a label repeating the one before. |
| `context` | On time axes, the first label written whole, with its year and day (`true`, default), or as the others are (`false`) ([Time labels](#time-labels)). |
| `inside` | Labels inside the plot beside their ticks, taking no room outside. Not on colorbars. |
| `gap` | Pixels from the end of the tick marks on the labels' side (outward for labels outside the plot, inward for those inside it; half a `"cross"` mark's length; the axis line where no mark reaches that side) to the labels: below an axis, to the line they hang from, about where their capitals and figures begin; above it, to the bottom of their last line's box; beside it, to their near end. A label's box (`background`) takes the place of its lines, its text moved in by the padding; labels their style aligns end it at their block's edge. By default labels outside the plot stand `max(8, round(0.65 × size))` px from the line, `size` being the tick label paint's font size in the panel, and farther by how far outward marks reach past 5 px, on x and y alike: at 12 px, 8 px from the line beside the default 5 px marks and 9 beside 6 px marks (3 px past them); at 16 px, 10 and 11. Inside the plot, labels stand 4 px past the inward marks. Where these lines sit in the text: [where text sits in its line](styling.md#where-text-sits-in-its-line). Not on colorbars. |
| `ends` | What the first and last labels do where they would cross the chart's edge: `"room"` (default) widens the margin for them, `"hide"` leaves them out with their tick marks ([Labels at the chart's edge](#labels-at-the-charts-edge)). Axes and their layers; not on colorbars. |

Flat labels stand at their ticks as `style.tickLabel` aligns them (`align`
on x, `verticalAlign` on y). A format's `"\n"` writes a label in lines, laid
out as one block in every `overlap` mode ([lines](#titles-and-padding)).

### Category names

Names on an x axis are written the first of these ways at which every name
fits, whatever the chart's width:

1. flat, on a line each;
2. broken at spaces, into three lines at most;
3. turned by 45 degrees (`rotation: -45`);
4. turned by 90 degrees (`rotation: -90`).

Turned names longer than 30% of the chart's height (48 px at least) are
shortened with an ellipsis. Names are left out only where bands are narrower
than a line of text: then as many as fit are written, turned, or flat where
no fewer fit so. Two kinds of names are left out rather than turned:

- numbers a step apart, such as days or years;
- names of a chart too low to leave its plots 48 px beside turned ones, whose
  long ones are shortened to 30% of the width.

Names are shortened at their ends, or where that would hide what sets one
apart from the name most like it, before that ("Distri…East W…",
"Distri…West W…"), beside a y axis too.
Tooltips and the keyboard read every name whole.

Panels sharing the axis write its names alike, and a live chart goes back to
an earlier way only once names fit it with some room to spare. An axis whose
`labels` give `rotation`, `overlap`, or `inside` does as they say instead:

```ts
axis({ scale: "x", labels: { overlap: "hide" } }) // flat, those that would meet left out
axis({ scale: "x", labels: { rotation: -90 } })   // always turned
// Python: hg.axis("x", labels=hg.TickLabels(rotation=-90))
// Spec:   { "type": "axis", "scale": "x", "labels": { "rotation": -90 } }
```

A [`room`](#axes) limits how deep names go; one that leaves them less than
48 px keeps them from turning. Bands of numbers or times thin as other ticks do.

Category names beside a y axis wider than 30% of the chart's width (48 px at
least) are shortened with an ellipsis, in every `overlap` mode; tooltips and
the keyboard still read them whole. Smaller print on an axis moved to the
right writes no longer names than the default size would. Give the axis a
[`room`](#axes) to choose the width yourself. Each band is named where it is
as tall as the text of its name (about 14 px for text of 12 px). Where names,
with all their lines, would meet the next ones, only every second is written,
or every third, and so on; `overlap: "show"` writes them all, meeting or not:

```ts
axis({ scale: "y", room: { max: 160 }, labels: { overlap: "show" } })
// Python: hg.axis("y", room=(None, 160), labels=hg.TickLabels(overlap="show"))
// Spec:   { "type": "axis", "scale": "y", "room": { "max": 160 }, "labels": { "overlap": "show" } }
```

Names inside the plot (`inside`) take no room: `overlap` writes them whole,
and without it they are shortened as those beside it are.

### Labels at the chart's edge

An x axis' first or last label that would cross the chart's left or right
edge widens that side's margin, by up to a quarter of the chart's width,
and the plots narrow for it. A label may stand under the room the chart
keeps for marks' labels outside the plots (series names, rules' labels):
only padding and side legends count as the edge there, so names beside the
plot stay where they are (labels inside the plot can meet them; see
[labels that would overlap](marks.md#labels-that-would-overlap)). y
labels at the plots' top and bottom are moved inside the chart instead.
Margins grow as labels need and shrink only when the chart is resized or
its options change, so streamed data, zooming, and value transitions do
not move the plots back and forth: a margin a label once needed stays.

`labels: { ends: "hide" }` leaves out an end label that would cross the
chart's edge, and does not widen the margin for it:

- The label is judged as painted: turned, with its box's outline or its
  text's halo past the box's padding on each side.
- A label that fits in the room the chart has anyway (the y labels'
  margin, `padding`, the room marks' labels outside the plots take) stays.
- Its tick mark goes with it, so nothing is left half cut at the edge. Its
  grid line stays, as does another layer's tick mark at the same place,
  and its row of labels keeps its depth. Labels blank for other reasons
  (thinned out by `overlap`, `duplicates`, a row a room leaves out) keep
  their tick marks.
- Between facets and subplots, a label crossing its plot's side into the
  gap beside it counts as crossing.
- y labels that would cross the chart's top or bottom (an inset's box,
  in an inset) are left out rather than moved inside, as are those too
  tall to fit, which `"room"` refuses.
- A row of labels a [room](#axes) leaves out stays out.

A label that fits only because the margin grew for it is left out too: a
static time axis whose last label sits at the right edge loses that label.
Use `"hide"` for axes whose domain moves (races, streams, zoomed
dashboards), so the plots keep their width; keep the default where every
label should show.

```ts
axis({ scale: "x", labels: { ends: "hide" } })
// Python: hg.axis("x", labels=hg.TickLabels(ends="hide"))
// Spec:   { "type": "axis", "scale": "x", "labels": { "ends": "hide" } }
```

Short forms (`x: { ... }`) take no `labels`; list the axis in `guides`.

## A second y axis

Marks with `axis: "right"` use a second y scale, drawn on the right and set
by `yRight` (the same options as `y`).

```ts
createChart(element, {
  marks: [
    line(traffic, { x: "time", y: "latency" }),
    line(traffic, { x: "time", y: "requests", axis: "right" }),
    rule({ y: 5000, label: "capacity", axis: "right" }),
  ],
  y: { title: "ms" },
  yRight: { title: "requests/s" },
});
```

```python
hg.Chart(traffic, y=hg.AxisOptions(title="ms"), y_right=hg.AxisOptions(title="requests/s")).line(
    x="time", y="latency").line(x="time", y="requests", axis="right")
```

- Each axis fits its own marks; tooltips write values by their axis'
  `tooltipFormat` or their fields, as on the left.
- One axis of a panel draws horizontal grid lines. An axis whose `grid`
  asks for them (`true` or an object) draws them, y's where both ask;
  otherwise y's do (the right one's where every mark is on the right)
  unless its `grid` is `false`. So `yRight: { grid: true }` draws the
  right axis' lines where `y.grid` is left out or `false`.
- Marks placed along y (horizontal bars, error bars and box plots along y,
  points on a category y, lines and areas along y, y rugs) stay on the left
  and refuse `axis: "right"`.
- In facets and subplots, every panel drawing marks on the right has a
  right axis, shared as y is unless `yRight.scope` says otherwise. A subplot
  whose marks are all on the right has no left axis.
- Zooming along y moves both axes over the same pixels;
  `setViewport({ yRight }, { panel })` names the panel. Brushes report y in
  the left axis' values.
- Two scales in one plot invite comparing heights that mean different
  things; for unrelated measures, two charts sharing x through
  [sync](interaction.md#sync) are often easier to read.

## More value axes

A third measure in other units takes a value axis of its own: `yAxes`
declares it by name and side, and marks name it as their `axis`. Revenue
in thousands, orders in tens, and a conversion rate under one, each on
its own axis, zoomed and brushed together, with the rate's view set by
name:

```ts
const chart = createChart(element, {
  marks: [
    bar(months, { x: "month", y: "revenue" }),
    line(months, { x: "month", y: "orders", axis: "right" }),
    line(months, { x: "month", y: "rate", axis: "rate" }),
  ],
  y: { title: "Revenue", format: { number: "~s", prefix: "$" } },
  yRight: { title: "Orders" },
  yAxes: [
    { name: "rate", place: { side: "right" }, title: "Conversion", format: { number: ".0%" } },
  ],
  tooltip: { axisLabels: true },
  interaction: { zoom: "xy", brush: "xy", limits: { yAxes: { rate: { extent: [0, 0.05] } } } },
});
chart.on("viewport", ({ views }) => console.log(views[0]?.yAxes?.rate));
chart.setViewport({ yAxes: { rate: [0.015, 0.035] } });
// Spec: "yAxes": [{ "name": "rate", "place": { "side": "right" }, ... }], and the mark's "axis": "rate"
```

```python
chart = hg.Chart(
    months,
    y=hg.AxisOptions(title="Revenue", format=hg.Format(number="~s", prefix="$")),
    y_right=hg.AxisOptions(title="Orders"),
    y_axes=[
        hg.NamedYAxis("rate", side="right", title="Conversion", format=hg.Format(number=".0%"))
    ],
    tooltip=hg.Tooltip(axis_labels=True),
    zoom="xy",
    brush="xy",
    limits={"y_axes": {"rate": hg.ViewLimits(extent=(0, 0.05))}},
)
chart.bar(x="month", y="revenue")
chart.line(x="month", y="orders", axis="right")
chart.line(x="month", y="rate", axis="rate")
widget = chart.widget()
widget.on_viewport(lambda event: print(event.views[""].y_axes["rate"]))
widget.set_viewport(y_axes={"rate": (0.015, 0.035)})
```

The React, Vue, and Svelte `<Chart>` take `yAxes` as a prop, their marks
`axis`; their `viewport` and `selection` state carries `yAxes` and
`yScale` as the engine's does ([Frameworks](frameworks.md)). Express
functions take `y_axes` with the other chart options, and marks added to
the chart they return may name its axes; a plot drawn in a panel of
another chart (`panel=`) is on that chart's axes.

- Each declared axis is a y scale named for it, with the options `y` takes
  (`domain`, `type`, `format`, `title`, `grid`, `room`, `scope`, ...) but
  `order`. Its name may not be `x`, `y`, `yRight`, `y_right`, `left`,
  `right`, or a name of `scales`.
- Axes stack outward on their side, 6 px apart, in the order y, yRight,
  then `yAxes` as listed; y's axis moved to the right stands inside
  yRight's. In a chart with `yAxes`, an axis whose marks draw one series is
  titled by it and takes its color; give `title` to name it otherwise, or
  `""` for none.
- An axis guide of a declared axis (`axis({ scale: "rate", ticks: 3 })`,
  Python `hg.axis("rate", ticks=3)`) refines it on its declared side. A
  coordinate naming the axis its mark is on (`y: { field: "rate", scale:
  "rate" }` with `axis: "rate"`) is on that axis.
- One value axis of a panel draws grid lines, as with
  [a second y axis](#a-second-y-axis): the one whose `grid` asks for them,
  else y's (or the panel's first value axis where it draws nothing on y)
  unless its `grid` is `false`. With `yAxes`, the chart refuses two value
  axes of a panel asking.
- A subplot sets its own settings of a declared axis in its `yAxes`, by
  name (Python `hg.Panel(y_axes={"rate": hg.AxisOptions(...)})`).
- Declared axes measure along y. Marks placed along y (horizontal bars and
  the others above) keep x as their one value axis and refuse a declared
  axis as they refuse `axis: "right"`.
- To keep at least 48 px of plot width in each panel, the chart drops
  declared value axes in reverse order, then `"right"`, then `"left"`. In an
  [alignment group](layout.md#alignment-groups), an axis gives way only
  if that widens the narrowest plot. A chart can keep both axes beside
  a 32 px plot when the group already reserves both margins.
  The description, `omissionCaption`, `getOmissions()` and export reports name
  each omitted axis as a mark's `axis` does (`omittedAxes`, Python
  `omitted_axes`). The scales and readings stay. Widen the chart and its
  axes return. If the space left after x labels, margins and other guides
  is under 48 px even without value axes, the plot uses what fits.
  This rule applies to vertical value axes.
- Tooltips, keyboard readings, SVG titles, and the description write each
  value in its own axis' `tooltipFormat`; with `tooltip.axisLabels`, the
  crosshair labels its place on every value axis drawn. A y zoom, pan, or
  brush-to-zoom moves every continuous value axis of the panel over the
  same pixels (a category y stays). `setViewport({ yAxes: { rate: [0.02,
  0.03] } }, { panel })` sets one by name (null fits it), the others as
  they were; `getViewport()` and `viewport` events report them in `yAxes`,
  and `interaction.limits.yAxes` bounds them by name (Python
  `set_viewport(y_axes={"rate": (0.02, 0.03)})`, `hg.Viewport(y_axes=...)`,
  `limits={"y_axes": {"rate": hg.ViewLimits(...)}}`). Value transitions,
  rules dragged on a declared axis, and anchors (`{ data, scale: "rate" }`)
  use its scale.
- A reading along y off y names the scale its value is on: the
  inspection's `scale` is `"yRight"` or the declared axis' name (Python
  `Inspection.scale`, `"y_right"` or the name). A rule dragged on another
  value axis than y says which in its `itemMove` event's `axis` (`"right"`
  or the name; Python `ItemMove.axis`).
- A brush or lasso reports y in the values of the panel's first value axis
  (y's, else yRight's, else the first declared it draws); where that is a
  declared axis, the brush names it (`yScale`, Python `y_scale`), and a
  brush set by `select` must name one the panel draws. It selects the rows
  of every axis' marks where they are drawn. A synced y cursor, view, or
  brush carries that axis' name, and a chart whose first value axis differs
  ignores it.

## Time axis breaks

A time x axis can leave out time, so trading sessions sit side by side.

```ts
import { candlestick, createChart, timeBreaks } from "herceg";

createChart(element, {
  marks: [candlestick(prices, { x: "time", open: "o", high: "h", low: "l", close: "c" })],
  timeZone: "America/New_York",
  x: {
    seams: true,
    breaks: timeBreaks([
      { weekdays: ["sat", "sun"] }, // whole days
      { hours: ["16:00", "09:30"] }, // every day, wrapping past midnight
      { dates: ["2025-12-25", "2026-01-01"] }, // holidays
      { from: Date.UTC(2025, 10, 28, 18), to: Date.UTC(2025, 11, 1, 14, 30) }, // instants
    ]),
  },
});
```

```python
sessions = hg.AxisOptions(seams=True, breaks=[
    hg.Break(weekdays=("sat", "sun")),
    hg.Break(hours=("16:00", "09:30")),
    hg.Break(dates=[datetime.date(2025, 12, 25)]),
])
hg.Chart(prices, x=sessions, time_zone="America/New_York").candlestick("time", "open", "high", "low", "close")
```

- **Wall-clock time.** Breaks follow the chart's `timeZone`: on the day
  clocks change, a night lasts an hour more or less. Starts are included,
  ends are not (a candle at 16:00 is inside a break from 16:00).
- **Drawing.** The axis measures the time it shows. Lines and areas join the
  points either side; points, bars, candles, and error bars inside a break
  are not drawn, counted, or shown in tooltips. Bars and candles are as wide
  as the gap between neighbors in time shown. Rules, regions, and text
  inside a break are drawn at its seam.
- **Ticks** fall on the calendar of the time shown: a tick in a break moves
  to the session that opens after it and reads as the day or month that
  begins there.
- **Interaction.** Zoom, pan, brushes, synced cursors, and transitions work
  in time shown. A view entirely inside a break widens to the hour shown on
  either side; a fixed `domain` like that is refused.
- **Seams.** `seams: true` marks boundaries with dashed lines (the theme's
  grid color, `[3, 3]`) behind the data, at least `minSpacing` CSS pixels
  apart (`{ minSpacing: 40 }`, the default). Seams need breaks.
- **Bundling.** `timeBreaks` brings the code that resolves breaks; in a
  spec, `breaks` is the same list of rules.
- **Limits.** Breaks need a time x axis. Heatmap calendars and edge cells,
  2D histograms, and contours refuse breaks.

## Legends

A legend is shown by default for two or more series; `true` or an object
shows it for one. Chart `legend: false` (Python `legend=False`) hides every
automatic legend: series and layout-item entries, color ramps, categorical
and field-display color keys, size and symbol keys, and annotation entries.
These automatic keys take no room, create no hit targets, and add no
explanation to the text alternative. Explicit guides of type `legend` or
`colorbar`, including panel guides, still draw. External controls through `getLegend()`,
colors, and visibility state remain available. Entries toggle what they
stand for, or with `action`, select it.

To leave out one key and keep the rest, name it in `exclude`, as `include`
names it: a mark's key by its channel, a mark whole, or a scale. The
legend then draws, measures, and describes what it would have without it,
and keys and entries added later still appear. A legend given only
`exclude` shows as the default one does, a single series' entry included
only where that one would show it.

```ts
createChart(element, {
  legend: { exclude: [{ mark: "cities", channel: "size" }] },
  marks: [geopoint(cities, { id: "cities", longitude: "lon", latitude: "lat", size: "customers" })],
});
```

```python
hg.Chart(df, legend=hg.LegendOptions(exclude=[hg.ScaleRef(mark="cities", channel="size")]))
```

```ts
createChart(element, {
  legend: { place: { side: "bottom", align: "center" }, columns: 3, swatches: "mark" },
  marks: [/* ... */],
});
```

```python
hg.Chart(df, legend=hg.LegendOptions(place=hg.Place(side="bottom", align="center"), columns=3))
```

| `legend` (Python `hg.LegendOptions`; `hg.legend` in `guides`) | Means |
| --- | --- |
| `place` | A side `{ side, align?, offset?, scope?, panel? }`, or inside a plot `{ inside, inset?, scope?, panel? }`: a corner or edge middle (`"top-left"`, `"top"`, ...), `inset` px in (8). On a side, `offset` adds pixels between the legend and the plots: a chart's legend keeps its place at the chart's side and the panels' room shrinks by it ([pixel tracks](layout.md#subplots) keep their size), and a panel's legend (`scope: "panel"`) stands that much further from its plot. Inside takes no room from the plots. |
| `columns`, `rows` | Entries in a grid of that many columns or rows. |
| `order` | `"row"` (default with `columns`) or `"column"` (default with `rows`). |
| `title` | Text, or `{ text, style }`. |
| `include` | What it lists: `{ mark, channel }` (`"series"`, `"color"`, `"size"`, `"symbol"`), `{ scale }` (a scale of categories), `{ mark }` (a mark whole: its entries and every key it draws); `[]` for `entries` alone. Every scale by default. |
| `exclude` | What it leaves out of that, named as `include` names it (Python `hg.ScaleRef` and `hg.MarkRef`). A key or entry two marks share stays while a mark not left out draws it; a scale left out leaves every mark's share. Not its own `entries`. |
| `entries` | Entries of your own: `{ key, label, swatch? \| sample?: { mark }, targets? }`. A `swatch` is a `line`, `rect`, `symbol`, or `composite`; `targets` (`{ mark }`, `{ mark, field, values }`, `{ scale, values }`, a scale's pairs as `{ field, value }`) are what it hides, `null` among values the rows missing one ([Missing categories](fields.md#missing-categories)); entries without targets explain. |
| `swatches` | `"mark"`: swatches that look like the marks (dash, width, markers, fill, symbol). |
| `room` | The pixels it takes on its side in place of what its entries measure (above or below the plots its height, beside them its width), so plots line up whether a legend wraps or not (`room: 30`), or bounds on what they measure (`{ min: 40 }`; Python `room=(40, None)`), as an [axis'](#axes) `room`. The gap and `place.offset` come on top. Refused inside a plot. |
| `maxShare` (Python `max_share`) | The largest share of the chart's remaining height for top/bottom, or width for left/right, that a legend beside the whole chart may take. A finite number greater than 0 and at most 1; `1 / 3` allows a third. By default the chart's own legend takes up to two thirds above or below the plots, so a chart of a hundred series is still a chart, and other legends whatever their entries need. If the legend's full measured depth **plus its gap and `place.offset`** exceeds that share, both its drawing and track are omitted; one with a color ramp above or below the plots goes on fewer lines first. Equality fits. Refused with explicit `room`, inside placement, panel scope, or a panel's or inset's own legend. |
| `style` | `legendLabel`, `legendTitle`, `tickLabel`. |
| `action` | What clicking an entry does: `"hide"` (default) hides and shows it; `"select"` [selects its series](interaction.md#selections) (Shift adds); `false`, nothing of the chart's own (`click` reports it). Under a finger, entries that can be pressed take rows of [28 px](accessibility.md); a legend with none, of `entries` that only explain, keeps its text's height. |
| `panel` | A [panel's own legend](layout.md#panels-legends). |
| `id`, `show` | (`legend()` only) A name; `false` draws none. |

- An entry stands for a value, across every mark and panel
  ([Styling](styling.md#colors-follow-what-series-stand-for)); entries never
  merge by label alone.
- A scale of categories lists its domain, in the automatic legend and in
  one naming it with `{ scale }`: a declared `domain` whole and in its
  order, whatever the marks draw now, so filtering rows never changes the
  key (values drawn outside it, in its `unknown` color, follow); without
  one, the values the marks draw. An entry of a value nothing draws yet
  hides that value's rows once they come. Marks left out of legends
  (`legend: false`) list it only in a legend naming them; a panel's own
  legend lists the domains of the scales its marks draw with, and a scale
  of each subplot (`scope: "panel"`) its own. Keys of the colors or shapes
  rows take list a declared domain the same way.
- A mark's `legend: false` leaves it out of legends and colorbars that name
  no mark; those naming it show it.
- Every key a mark draws is named by its channel: a point's `size` and
  `symbol` (of a number field or an encoded one), a map point's `size`, a
  ramp's or a color key's `color` (a heatmap's, a map's, a field display's
  colors), and a mark's entries by `series` (or `color`, where its color
  splits them). A reference names a channel the mark's options give it,
  whatever its rows hold now: one with no rows shows nothing until it has
  some, and a channel the mark does not draw is refused, as is an id no
  mark has.
- A listed legend claims from the automatic one only what it shows, after
  its exclusions; the automatic legend shows the rest. A panel's legend
  judges a key by the marks drawn in its panel, and what it leaves out the
  chart's legend shows, unless that leaves it out too. Colorbars draw
  whatever legends leave out.
- Rules, regions, and text with `legend: true` are listed by their labels
  and hidden by their entries.
- Color scales show a ramp, sizes a key of round values, and category
  colors or symbols a key, below the series entries.
- **A ramp fits the width it has.**
  - Above and below the plots, its title, low value, ramp, and high value
    stand on one line, the ramp 120 px wide, or down to 60 in a narrower
    chart. Where that has no room, the title goes over the rest, then the
    values under the ramp's ends. Panels too short for those lines, or a
    `maxShare` they exceed, keep it on one: the ramp down to 40 px, then the
    title shortened. Where the values have no room beside that ramp, only the
    title is left out. If that is still too tall, `maxShare` leaves the legend
    out; without it, the legend goes on one line past its width.
  - Beside the plots it is stacked so at every width, on at most half the
    width of the chart, or of the panel it is beside. Where the plots are too
    short for the legend, the title goes over the values with a shorter ramp
    between them, then all of it on one line. Where the values have no room
    beside a ramp, the title is left out and they stay under it. The legend
    passes half the width only as far as its values need, the title shortened
    to what they leave. A chart too short for that cuts the legend off at its
    bottom, or with `maxShare` leaves it out: place it above or below the
    plots there. A row of panels grows for a legend on one line, not for
    more.
  - Beside subplots or a facet whose panels lack width, the chart's legend is
    narrower by that much, down to 40 px, while its values fit the height;
    several share it, the outermost narrowed first. Where that is not enough,
    those with `maxShare` are left out one at a time; without it the chart is
    refused as too small.
  - Inside a plot it goes on fewer lines the same way where the legend is
    taller than the plot, on at most the plot's width. In a plot too small
    for that, the legend keeps its corner on one line and runs past the plot.
  - A title wider than its room is shortened with an ellipsis; the
    description keeps it whole, also where the legend leaves it out.
  - Values are never shortened. One wider than its room breaks into lines:
    after a word, before its unit or exponent, after a separator of its
    digits ("100,000," over "000"), whichever fits last, and where the room
    ends when it has none. A sign stays with the first digits, and a fraction
    of one or two with the last, when they fit.
- Legends on one side stack in `guides` order, the first nearest the plots.
- **Spacing.** A legend on a side stands 8 px from the plots, or what
  stands beside them (16 px beside a left or right side with explicit
  `padding`), plus `place.offset`; a panel's legend 4 px from its panel's
  axes, plus `offset`. Above the plots the first track starts at the top
  spacing: explicit `padding.top`, else `ceil(fontSize / 2) + 2` (8 px in
  the default theme; 6 px above a title, which keeps 8 px before what
  follows). So under a legend of `room: 30` and `offset: 6` with
  `padding: { top: 0 }`, the plots start 44 px down: 30 + 8 + 6.
- **A legend and its room.** A legend stands at its side's edge of its room,
  as it would without one: wrapped and aligned alike, its entries none the
  fewer. One shallower than its room leaves the rest between it and the
  plots; one deeper is drawn whole, reaching past its room toward the plots
  and over them where it reaches (a misfit shows at once). Give legends
  whose entries vary `{ min }` rather than a fixed room.

For a legend beside the whole chart in a small card, allow it less with
`legend: { place: { side: "top" }, maxShare: 1 / 3 }`, or `guides: [legend({ maxShare: 1 / 3 })]`. Python uses
`legend=hg.LegendOptions(max_share=1/3)` or `guides=[hg.legend(max_share=1/3)]`.
React, Vue, and Svelte take the chart's `legend` object or `maxShare` on their
`Legend` guide. Each legend is tested separately in track order against the
span left before allocating its track. Titles, axes, and separate colorbars
keep their own room. The limit is refused on panel-scoped legends, panels' and
insets' own legends, and inside placements. An omitted legend still holds its entries: the automatic legend doesn't take its place.
Resizing can omit or restore the whole legend, including its live buttons and
SVG output. While one is omitted, the description says so ("Legend omitted
for lack of room."), as `getOmissions()` and export reports do
(`omittedLegend`, Python `omitted_legend`); `omissionCaption` does not, whose
own room could be what the legend lacks. Hidden series stay hidden, and `getLegend()` and external
visibility controls remain available. A disappearing button returns keyboard
focus to the chart; buttons in legends that stay visible keep their identity
and focus.

## Colorbars

`colorbar()` draws a color scale's colors along its values, with ticks as
an axis plans them, in place of its ramp in the legend.

```ts
createChart(element, {
  marks: [heatmap(cells, { x: "hour", y: "zone", color: "gain", colorMidpoint: 0 })],
  guides: [colorbar({ title: "Gain (%)", ticks: 6, format: { number: "+.0f" } })],
});
```

```python
hg.Chart(cells, guides=[hg.colorbar(title="Gain (%)", ticks=6, format=hg.Format(number="+.0f"))]
).heatmap(x="hour", y="zone", color="gain", color_midpoint=0)
```

| Option | Means |
| --- | --- |
| `scale` | `{ mark, channel: "color" }`; the chart's only color scale by default. |
| `place` | A side (`right` by default). Beside the plots it stands, low at the bottom; above or below it lies, low at the left. Panel scope as for legends. |
| `title`, `ticks`, `format`, `tick`, `labels`, `layers` | As an axis' along the bar. Ticks are rounded inside the domain, never the raw ends unless given as `values`. |
| `length`, `thickness` | Pixels along (most of the height, up to 240) and across (12). |
| `style`, `id`, `show` | As for legends. |

A diverging scale's middle color sits at its midpoint; a contour's bands
are boxes between their levels, ticked at them. A log ramp
(`colorType: "log"`) is ticked and labelled as a log axis is.

## Titles and padding

- **Title.** `title` is a string or `{ text, place: { side: "bottom" }, style,
  maxLines }` (Python `hg.Title`, `max_lines`): at the top by default,
  aligned by its style's `align`. `description` is read by assistive
  technology, not drawn.
- **Wrapping.** A title wraps to the chart's width (inside its edges, and
  its box's padding) at spaces and at its `"\n"` breaks, in at most
  `maxLines` lines: 2 by default, or as many as its breaks make. Text past
  them is cut, the last line ending with an ellipsis; `maxLines: 1` keeps
  it on one line. A word wider than the chart is shortened with an
  ellipsis, so a run without spaces (a CJK title, a long identifier) is
  shortened rather than broken. The plots give up the room the lines
  take, and the whole title still names the chart (its accessible name,
  static SVG's `<title>`, PDF metadata). Panel titles and facet headers
  are shortened to their plots' width a line at a time; legend titles are
  not wrapped.
- **Lines.** `"\n"` breaks any label into lines, laid out as a block, in
  every output. Names that layout marks fit to one line (pie slices,
  nodes, funnel stages, radar spokes) are shortened rather than broken.
  Tick labels a format writes in lines (`format: { time: "%b %-d\n%Y" }`)
  are blocks on every axis, the short form's or listed, in every
  `overlap` mode: rows are as deep as their deepest block, turned labels
  turn as blocks, labels kept apart are kept apart as blocks, y labels
  are as wide as their widest line, and a room leaves out a row of blocks
  that does not fit whole.
- **Padding.** Without `padding`, spacing is automatic. With it (pixels, or
  `{ top, right, bottom, left }`; `0` included), it is the whitespace around
  everything the chart draws on its sides; sides `{ ... }` leaves out keep
  the automatic spacing (`{ right: 120 }` keeps room for labels on the
  right alone).
- **Sparklines** set `padding: 0`, hide their axes (`show: false`), and give
  exact domains (`nice: false`).

```ts
createChart(element, {
  title: { text: "Latency\nby service", style: { align: "center" }, maxLines: 3 },
  legend: { place: { inside: "top-right" } },
  padding: { top: 4, right: 12 },
  marks: [/* ... */],
});
```

```python
hg.Chart(df, title=hg.Title("Latency\nby service", style=hg.TextStyle(align="center"),
                            max_lines=3),
         legend=hg.LegendOptions(place=hg.Place(inside="top-right")),
         padding={"top": 4, "right": 12}).line(x="time", y="latency", series="service")
```
