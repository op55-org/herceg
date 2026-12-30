# Accessibility

What every chart gives keyboard and screen-reader users, the options that
shape it, and how it is tested.

- [What every chart has](#what-every-chart-has)
- [Keyboard](#keyboard)
- [A mark's own words](#a-marks-own-words)
- [Color and motion](#color-and-motion)
- [Static output](#static-output)
- [Testing and limits](#testing-and-limits)

## What every chart has

A chart is a focusable figure named by its `title` and described by a
summary of what it shows, with your `description` first. The summary is
read once, as the figure's description, and refreshes at most once a
second. Focus reached with the keyboard draws the browser's focus ring;
focus a click or drag gives the chart draws none until a key other than
a modifier is pressed there. The chart marks that focus with
`data-herceg-focus="pointer"` (`"keyboard"` once a key is pressed), which
a page's own focus styles can test. Herceg's rules for it weigh as an
attribute and `:focus` do, (0,2,0): they win over resets such as
`:focus { outline: none }`, and a more specific selector of the page's,
or `!important`, wins over them:

```css
/* The chart in #latency draws this outline whenever it has the focus, presses too. */
#latency > [role="figure"]:focus { outline: 2px solid royalblue; }
```

Controls of the page's inside a chart keep their own rings. A chart
loads its interaction code after it first draws; in Chrome and Firefox, a
key pressed after a press that came before that code loaded draws no
ring, and the next key does.

```ts
createChart(element, {
  title: "Request latency",
  description: "p99 latency per service over the last day.",
  marks: [line(latency, { x: "time", y: ["api", "web"] })],
});
```

```python
hg.line(latency, x="time", y=["api", "web"], title="Request latency",
        description="p99 latency per service over the last day.")
```

- **The summary** gives the series count and, per series, its point count,
  range, and last value, of the points drawn. Heatmaps, histograms, layout
  marks, and others write their own; color scales and size and shape keys
  are described because their legends are drawn. It ends with what the
  marks left out ("Not drawn: 1 row missing region; 2 rows replaced by
  later data."), as `getOmissions()` counts it (see [What charts leave
  out](data.md#what-charts-leave-out)); `omissionCaption: true` shows the
  same under the plot, which is not read again. Python's statistical
  charts say here what they computed. A mark can [say it in your
  words](#a-marks-own-words), or nothing.
- **Values** reached with the keyboard are announced through a polite live
  region: the cursor's series and its value, and on request every series
  the tooltip lists. The tooltip and the drawing itself are hidden from
  assistive technology, so nothing is read twice.
- **In another language**, `messages` gives the words the chart writes
  itself: the names of its buttons, what it announces, and the start of
  its summary ([A chart's own words](messages.md)).
- **Legend entries** are buttons in a toolbar named "Legend" (a group,
  where there is one), each named by what pressing it does, which says its
  state: "Hide auth" while it shows, then "Show auth". In a legend that
  selects, "Select auth"; "Deselect auth" once it is selected, or "Select
  only auth" beside others. They are one tab stop, with arrow keys between
  them ([Keyboard](#keyboard)).
- **A toolbar** of named buttons (zoom, pan, turn, drill out) appears in
  maps, networks, 3D charts, and trees that drill, while the pointer or
  focus is in the chart. Its buttons are 24 px wide and high, and 44 px
  where the primary pointer is a finger. `interaction.toolbar: false`
  leaves it out; the keys that do what its buttons do stay (Backspace and
  0 in a drilled tree, plus, minus, 0, and Shift with the arrows in maps,
  networks, and 3D charts), and a drilled tree's middle still goes up.
- **A range navigator's** window and edges are sliders; the summary
  describes the overview and the range in view.
- **Trees** drilled into show their path as a navigation landmark of
  buttons.
- **For a finger**, where it is the page's primary pointer, a tree's path
  and a navigator's window and edges are 44 px too, and a legend's entries
  28 px: rows of 44 would take half of a phone's chart from a legend of a
  few rows. A legend with no entry to press keeps its text's height. A touch takes a brush's edge from 22 px away.
- **Grids** are ARIA grids, where a totals cell under a column without a
  total takes the column's own name (`noTotalName`); see
  [Grids](grids.md#accessibility).

## Keyboard

| Keys | Do |
| --- | --- |
| Left, Right | Step through a series; through a layout mark's items (slices, nodes, stages) |
| Home, End, Page Up, Page Down | Jump within the series |
| Up, Down | The series drawn next above or below at the cursor's place (left or right for series along y); past the last, the next panel |
| `i` | Read every series at the cursor's place, as the tooltip lists them, then the [words](#a-marks-own-words) of rules, regions, and text at one place |
| Shift + arrows | Select a range along the axis the keys step along |
| Enter | Zoom to the selected range where zoom is on; drill into a tree node; otherwise a `click` on the cursor's point (cause `"keyboard"`), which selects it where [`select`](interaction.md#selections) is on and reaches a `click` listener as the pointer's click on it does |
| Escape | Clear the selection; end a drag |
| Backspace | Drill out of a tree |
| `+`, `-`, `0` | Zoom in, out, and reset |
| Shift + arrows (3D, maps, networks) | Turn the chart, pan the plane, move the focused node |
| Space | Select the row at the cursor, with a bound [row selection](interaction.md#selected-rows) |
| Tab, Shift+Tab | From the chart to its legend and other controls, and back; back on the chart, its name is announced, unless something else is first |
| Arrows, Home, End (in the legend) | Go to the entry before or after, the first, or the last; Space or Enter presses it |

- **Every series shown is a stop**, whatever the inspection reads; series
  of marks with `inspect: false` are not.
- **Up and Down go in screen order** at the cursor's place along x: from
  the top series down, each where its drawn line or area crosses that
  place (nearest the cursor where it crosses more than once, as a folded
  path does), at its point nearest there. Series along y (profiles,
  horizontal bars) go left to right, Up to the left, and series along the
  other axis follow those along the cursor's. The order is taken at the
  first press and kept while Up and Down follow, so each series is reached
  once however the lines cross; any other key starts afresh.
- **Announcements** name the cursor's series where it changes, with its
  place in the order ("api, 2 of 12: 304 ms at 10:00"), then its value and
  where. Where Up or Down can go no further, the cursor names its series
  and place again ("auth, 1 of 12"), so the key is heard. `i` reads every
  series the tooltip lists ("12 series at 10:00: ..."), again when pressed
  again. What Enter selects is announced as a click's selection is
  ([Selections](#selections)). Where a `click` listener is on and
  [`interaction.clickable`](interaction.md#what-a-click-does) declares the
  cursor's item, and Enter neither zooms nor drills there, its
  announcement ends "Press Enter to activate."; the chart gives the item
  no button role, as it stays a point of the chart.
- **What names a point** is its mark's tooltip. A mark's
  `tooltip.content` line is read in place of its series' name and value,
  and where the cursor reads one point, its mark's `tooltip.heading` is
  read first ("C-12. rates: 21.4 – 22.8 at 21.4"). Give marks content
  where the name and value alone do not say what a point is
  ([Content](interaction.md#content)).
- **What the cursor is on is marked**: a ring around its point on a
  series, an outline around its item (a slice, sector, node, or stage).
  The keyboard's outline is always the theme's text color at 2 pixels,
  whatever `inspectionOutline` says, as its ring is: the role restyles or
  leaves out the pointer's and the pinned tooltip's outline
  ([Role styles](styling.md#role-styles)), not the keyboard's. The mark
  shows as well as the theme's text does against the chart and the item
  under it, and only while its point or item is in view. It is drawn
  wherever the cursor is, also where the inspection there reads nothing
  (beyond `within`), and with `tooltip: false` alone, with no crosshair or
  tooltip.
- **The tooltip** stands at the cursor's point, which a ring marks, and
  shows the cursor's series in bold among those it lists. Where that point
  is out of view, it stands at the plot's middle, as in charts that follow
  the cursor through [sync](interaction.md#sync); where the pointer would
  read nothing there (beyond `within`), it shows none.
- **Data changes.** As each frame is drawn, the cursor, its ring, and
  its tooltip follow what the cursor is on where it can be found at once:
  a row that stays in its series (as a stream drops rows before it or
  appends after it, or its view is sorted again), a heatmap's cell at the
  same place, a bin or box at the same place, a layout mark's item (a
  pie's slice) of the same name. The cursor goes, rather than moves, when
  its row is dropped, filtered out of a view, or moved to another series,
  or a mark that orders rows its own way (a rug, oriented bands, a union
  stack) moves it; when its cell, bin, box, or item is no longer there;
  and when the legend hides its series or item. Then there is no
  cursor (`hover` listeners hear that nothing is hovered, and Space
  selects nothing) until the next key hands it to the series next to
  where it last stood: Down, Enter, and `i` to the one below, Up to the
  one above, and Left and Right step on from the one below. A series
  alone in its panel keeps it, at its point nearest there; a panel now
  holding a layout mark (a pie), or a layout mark's item gone, hands it
  to that mark's items, naming the panel (Up, Down, Enter, and `i` at the
  first, the other keys stepping in from the ends); a hidden series alone
  hands it on to the next panel. The key hands it on even where its
  series, row, cell, or item came back before it. Enter there announces
  where it went and clicks nothing. With nothing to hand it to, there is still none: Enter
  and `i` do nothing, and an arrow key starts afresh, as on first focus.
- With `inspection: false`, the keyboard still reads and announces points.
- **Cell marks** (heatmaps, 2D histograms, hexbins) stop at every drawn
  cell: Left and Right stay in its row; Up and Down prefer its column
  (the nearest hexagon in the next row for hexbins), then leave the mark
  past its edge. Home and End go to the first and last cell in reading
  order, top-left first, row by row; Page Up and Page Down jump within
  the row. Empty and hidden cells are skipped; points and cells outside
  a zoomed view are reached too.
- Arriving in a facet panel or subplot, the cursor names it and reads the
  annotations that panel alone draws, and what its other marks say in
  their [`description`](#a-marks-own-words).
- The chart's description says to use the arrow keys, and `i` where it
  has series; this table is where Up and Down are explained.
  [Bindings](interaction.md#bindings) can add keys of your own.

- **In the legend**, Tab comes back to the entry last focused. The focus
  stays on its entry as the legend is drawn again; where the entry goes,
  it moves to the entry beside it, also in a legend made anew, else to the
  chart. A listener that moves it elsewhere has the last word.

## Selections

What changes the selection is announced once, through the same polite
live region, in the same words whether the pointer or the keyboard made
it.

| Gesture | Said |
| --- | --- |
| A click or Enter selecting an item | The item as its mark's tooltip writes it: its `heading` and `content` where the mark has them ("C-12. rates: 21.4 – 22.8 selected."), else its series and place ("api at 10:42 selected."); a slice, node, or other layout item by its name |
| A click or Enter selecting a series, or a press on a legend's entry that selects it | Its name ("auth selected.") |
| A press on a legend's entry that hides or shows its series | "auth hidden." or "auth shown." |
| Shift with a click adding one | The count follows where several are selected ("… selected. 3 items selected.", "2 series selected.") |
| Shift with a click taking one out | The count left, one included ("C-12 rates: 21.4 – 22.8 deselected. 1 item selected.") |
| A click, Enter, Escape, or a clear binding emptying the selection | "Selection cleared." |
| A click or Escape removing a brush while bound rows are still selected (a listener kept or wrote them) | "Brush cleared." |
| A brush, or Shift with the arrow keys | Its range ("Selected x from 10:00 to 11:00.", "Selected 10:00 to 11:00."), with "Press Enter to zoom to it." where Enter zooms |
| A lasso, on any chart, map, or network | "Selected a freehand region." |
| A brush or lasso writing a set of rows to one [bound channel](interaction.md#selected-rows) | Its count follows ("Selected a freehand region. 214 rows selected.") |
| A click or Space selecting bound rows | How many the channel holds, as grids say it ("2 rows selected", "No rows selected") |

- **Once, when the gesture is done.** What is said is decided after the
  gesture's own work and every listener it fires (`select`,
  `rowSelection`, `pin`, and `click`) have returned, from what the
  gesture asked for and wrote and what holds then. Where a listener put
  the selection back as it was, nothing is said. What a listener's writes
  cause later (a store letting the brush go once it holds something
  else, a synced chart) is the application's to announce, as with
  `chart.select`.
- **Names are the target's own.** They are taken as the click or key
  finds the item, before listeners run, so a listener that drops the row
  does not change the name; items of marks with `inspect: false` are
  named too. The count is read after listeners have run.
- **Brushes along axes** write a condition, whose rows are not counted:
  counting them would read every row as the brush is released. Lassos and
  brushes over stacks write rows, which are.
- **Nothing is said** for a drag's previews, a drag that changed nothing
  or was cancelled, a wheel step resizing a brush, `chart.select` and
  `chart.setVisibility`, and what another chart, a grid, or the
  application writes (causes `"api"` and `"sync"`).
- An announcement repeating the last one ends in a no-break space, so it
  is read again.

## A mark's own words

Every mark takes `description`, which the chart's description says in
place of what it would write of the mark:

```ts
createChart(element, {
  marks: [
    // A halo under the line, which nothing reads, picks, or lists.
    line(rates, {
      x: "day", y: "rate", stroke: "white", strokeWidth: 8,
      pick: false, inspect: false, legend: false, description: false,
    }),
    line(rates, { x: "day", y: "rate" }),
    // The axis would write the goal as 0.15.
    rule({ y: 0.15, label: "Goal", description: "Goal for conversion: 15%." }),
  ],
});
```

```python
hg.Chart(rates).line(x="day", y="rate").rule(y=0.15, label="Goal", description="Goal for conversion: 15%.")
```

- **A sentence** stands for the mark whole, all its series and rows; where
  facets split the mark, it is said once. It stays while the legend hides
  the mark, and as the data changes.
- **`false`** leaves out the mark's type, its count of series, and their
  sentences. The mark's legend, what it left out of its data, its keyboard
  stops, native titles, and report items stay; each has an option of its
  own ([Options marks share](marks.md#options-marks-share)). A 3D chart
  whose every mark says `false` does not say its axes and camera either.
- **Rules, regions, and text at one place** are read in those words by `i`
  too, after the series. Where a field or thresholds place several, only
  the description says them.

## Color and motion

- **Themes.** `"high-contrast"` and `"high-contrast-dark"` are built in, and
  `"auto"`, the default, follows the page, and with it the reader's color
  scheme ([Themes](styling.md#themes)).
- **Direction without color.** Candlesticks that rise are hollow and those
  that fall are filled; lines can take dashes and markers, and points
  shapes ([Marks](marks.md)).
- **Motion.** Animation is off unless asked for, and pages preferring
  reduced motion show changes at once
  ([Animation](interaction.md#animation)).

## Static output

- **SVG** (`toSVG`, `renderToSVG`, Python `to_svg`) has `role="img"`, a
  `<title>`, and a `<desc>` with the generated summary after your
  description.
- **PDF** (`renderToPDF`, Python `to_pdf`) is tagged with one Figure for the
  chart, facets and subplots included, whose alternative text is the title
  and summary. Backgrounds and grid lines are artifacts; labels stay in the
  Figure. The document's language is the summary's: English, or the
  `locale`'s where [`messages`](messages.md) give `chartSummary`. Labels
  are marked with the `locale`.

## Testing and limits

Browser tests in Chrome, Firefox, and WebKit run axe-core audits (WCAG 2.1
A and AA, and best practices) over every chart family, both renderers,
facets, subplots, the four built-in themes, a shown tooltip with the
keyboard cursor on a point, static SVG, and grids. The same tests read the
accessibility tree each engine gives screen readers: the figure's name and
description, legend buttons, what the live region says as the
keyboard moves, and grids' headers, rows, levels, and selection.

- Keyboard reading was tried with VoiceOver on macOS, in Safari and
  Chrome, on a chart of twelve lines: each announcement was what the live
  region says. The legend's names, keys, and announcements, and the name
  said on moving back to a chart, have been checked in the accessibility
  tree and the live region, not by ear. NVDA, JAWS, and mobile screen
  readers have not been tried.
- PDFs make no PDF/UA conformance claim.
- Firefox drops the levels of grouped grid rows: it ignores `aria-level` in
  grids that number their rows.
