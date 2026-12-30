# A chart's own words

A chart writes some words itself: its legend's and toolbars' names, what
it reads aloud as the keyboard moves and selections change, the caption of
what it leaves out, and the start of its description. They are English,
whatever the `locale`. `messages` gives them in the application's
language:

```ts
import { type ChartMessages, createChart } from "herceg";

const german: ChartMessages = {
  hide: "{name} ausblenden",
  show: "{name} einblenden",
  hidden: "{name} ausgeblendet.",
  shown: "{name} eingeblendet.",
  selected: { one: "{count} Zeile ausgewählt", other: "{count} Zeilen ausgewählt" },
};
createChart(element, { locale: "de-DE", messages: german, marks });
```

```python
hg.Chart(df, locale="de-DE", messages={"hide": "{name} ausblenden"}).line("day", "sales", "site")
```

The same object works as the `messages` of a spec, and of `<Chart>` in
React, Vue, and Svelte. Python takes it on every chart, helper, and
`herceg.express` function, with the names as they are here.

- **Texts hold places** in braces, which the chart fills in: `{name}` with
  a series' label, `{count}` with a number. A text holds each of its
  message's places, in any order, and no other braces.
- **Numbers and dates** in them are written in the chart's `locale`, field
  names and values as the chart's [field displays](fields.md) write them.
- **Plurals.** A message with a `{count}` also takes an object of the
  forms its language has (`zero`, `one`, `two`, `few`, `many`, `other`),
  chosen by the rules of the chart's `locale` (`Intl.PluralRules`).
  `other` is required, and serves the forms left out.
- **What is left out stays English**, message by message.
- **Every chart is given its own.** Keep the messages in one module and
  pass the same object to each chart. A word grids write too has the same
  name in [their `messages`](grids.md#messages) (`total`, `selected`),
  whose words with parts are functions.
- **An update replaces them whole**: `chart.update({ messages: french })`
  changes what is on screen and keeps the focus and the selection;
  `undefined` restores English.
- **Mistakes are refused**: a message there is not
  (`messages.hdie: no such option; did you mean "hide"?`), a text without
  one of its places, or with one that is not its.
- **The language of a page or PDF** (Python's HTML pages, and PDFs without
  a `language`) is the chart's `locale` where `messages` give
  `chartSummary`, the first sentence of its summary, and else `en`, as the
  summary then is. A summary translated in part is said to be in the
  `locale`.
- **Servers.** Give `renderToSnapshot` and the browser's chart the same
  messages, as the same data.

## What stays English

- What a family of charts says about itself: the summaries of histograms,
  box plots, heatmaps, pies, trees, networks, maps, and 3D charts, and of
  annotations and color scales. The keyboard's readings say them too where
  a chart is read whole. A mark's `description` goes in place of what the
  chart says about it; the chart's own comes before the summary.
- The type of a mark without an `id` that lays out its items (`pie`,
  `sankey`), where the caption of what is left out names it. Its `id`
  goes there in its place.
- The notes `herceg.express` writes about what it computed.
- Error messages, past their heading.

Everything else is the application's already: titles, field labels, and
the names in the data.

## Every message

A complete German set is in
[german-messages.ts](../../packages/herceg/test/fixtures/german-messages.ts).

### The chart

| Message | English |
| --- | --- |
| `chart` | Chart |
| `renderFailed` | Chart could not be rendered |
| `updateFailed` | Chart update failed; showing previous data. |
| `and` | {first} and {second} |
| `empty` | No data |

### The description

| Message | English |
| --- | --- |
| `chartSummary` | {kinds} with {count} series. |
| `line` | Line chart |
| `area` | Area chart |
| `bar` | Bar chart |
| `point` | Point chart |
| `rug` | Rug chart |
| `segment` | Segment chart |
| `errorbar` | Errorbar chart |
| `candlestick` | Candlestick chart |
| `waterfall` | Waterfall chart |
| `boxplot` | Boxplot chart |
| `boxen` | Boxen chart |
| `violin` | Violin chart |
| `histogram` | Histogram chart |
| `hexbin` | Hexbin chart |
| `heatmap` | Heatmap chart |
| `contour` | Contour chart |
| `custom` | Custom chart |
| `timeBreaks` | The time axis leaves out breaks in time. |
| `panels` | Panels: {list}. |
| `panelsBy` | Panels by {fields}: {list}. |
| `inRows` | {field} in rows |
| `inColumns` | {field} in columns |
| `insetOf` | {name}, inset of {panel} |
| `morePanels` | {count} more panel<br>{count} more panels |
| `leftAxis` | left axis |
| `rightAxis` | right axis |
| `namedAxis` | axis {name} |
| `seriesSummary` | {name}: {count} point, from {min} to {max}, last {last}<br>{name}: {count} points, from {min} to {max}, last {last} |
| `seriesEmpty` | {name}: no data |
| `moreSeries` | {count} more series. |
| `readKeys` | Focus the chart and use the arrow keys to read values. |
| `readAllKeys` | Press i to read every series. |

### What marks leave out

In the description and the omission caption.

| Message | English |
| --- | --- |
| `notDrawn` | Not drawn: {list}. |
| `notDrawnOf` | Not drawn ({name}): {list}. |
| `overlapping` | Drawn over others at one place: {list}. |
| `overlappingOf` | Drawn over others at one place ({name}): {list}. |
| `omitted` | {things} {reason} |
| `inPanel` | {things} in {panel} |
| `rows` | {count} row<br>{count} rows |
| `observations` | {count} observation<br>{count} observations |
| `flows` | {count} flow<br>{count} flows |
| `slices` | {count} slice<br>{count} slices |
| `spokes` | {count} spoke<br>{count} spokes |
| `missingValue` | missing {field} |
| `notPositive` | with {field} at or below zero on a log scale |
| `binsNotPositive` | with {field}, or its bin's start, at or below zero on a log scale |
| `negative` | with {field} below zero |
| `inBreaks` | in axis breaks |
| `replaced` | replaced by later data |
| `cycle` | closing a cycle |
| `overflow` | adding up to a total too large to represent |
| `beyondLimit` | beyond what the mark draws |
| `beyondMap` | with {field} beyond the map |
| `aValue` | a value |
| `axesOmitted` | Value axes omitted for width: {list}. |
| `legendOmitted` | Legend omitted for lack of room. |
| `basemapOmitted` | Base map omitted. |
| `basemapFailed` | Base map did not load. |

### The legend

| Message | English |
| --- | --- |
| `legend` | Legend |
| `hide` | Hide {name} |
| `show` | Show {name} |
| `select` | Select {name} |
| `selectOnly` | Select only {name} |
| `deselect` | Deselect {name} |
| `hidden` | {name} hidden. |
| `shown` | {name} shown. |

### Tooltips and readings

| Message | English |
| --- | --- |
| `total` | Total |
| `noData` | no data |
| `pinnedTooltip` | Pinned tooltip |
| `at` | {reading} at {place} |
| `rank` | {index} of {count} |
| `allSeriesAt` | {count} series at {place}: {list} |
| `activateKeys` | Press Enter to activate. |

### Selections

| Message | English |
| --- | --- |
| `itemSelected` | {name} selected. |
| `itemDeselected` | {name} deselected. |
| `seriesSelected` | {count} series selected. |
| `itemsSelected` | {count} item selected.<br>{count} items selected. |
| `selected` | {count} row selected<br>{count} rows selected |
| `selectedOf` | {count} of {total} rows selected. |
| `selectedIn` | {count} of {total} rows of {name} selected. |
| `noneSelected` | No rows selected |
| `rangeSelected` | Selected {range}. |
| `range` | {start} to {end} |
| `axisRange` | {axis} from {start} to {end} |
| `lassoSelected` | Selected a freehand region. |
| `zoomSelectionKeys` | Press Enter to zoom to it. |
| `selectionCleared` | Selection cleared. |
| `brushCleared` | Brush cleared. |

### The range navigator

| Message | English |
| --- | --- |
| `navigator` | Range navigator |
| `rangeStart` | Start of the shown range |
| `rangeShown` | Shown range |
| `rangeEnd` | End of the shown range |
| `showing` | Showing {range}. |
| `navigatorSummary` | A range navigator shows the whole x range, with {range} in view. |
| `navigatorPanels` | It moves the x range of {count} of {total} panels. |
| `navigatorTarget` | It moves the x range of {list}. |

### Toolbars and what they announce

| Message | English |
| --- | --- |
| `controls` | {name} controls |
| `map` | Map |
| `network` | Network |
| `tree` | Tree |
| `view` | View |
| `lasso` | Lasso |
| `zoomIn` | Zoom in |
| `zoomOut` | Zoom out |
| `panLeft` | Pan left |
| `panRight` | Pan right |
| `panUp` | Pan up |
| `panDown` | Pan down |
| `showMap` | Show the whole map |
| `showNetwork` | Show the whole network |
| `showTree` | Show the whole tree |
| `wholeMap` | Showing the whole map. |
| `wholeNetwork` | Showing the whole network. |
| `wholeTree` | The whole tree. |
| `zoomed` | Zoom {factor} times the whole view. |
| `movedLeft` | Moved left. |
| `movedRight` | Moved right. |
| `movedUp` | Moved up. |
| `movedDown` | Moved down. |
| `nodeMoved` | Moved {name}. |
| `resetNodes` | Put moved nodes back |
| `nodesReset` | Put the moved nodes back. |
| `nodeReset` | Put {name} back. |
| `arranging` | Arranging the network. Nodes: {nodes}. Links: {links}. |
| `levelUp` | Up one level |
| `path` | Path |
| `all` | All |
| `everyPanel` | In every panel. |
| `markHidden` | Hidden. |
| `turnLeft` | Turn left |
| `turnRight` | Turn right |
| `tiltUp` | Tilt up |
| `tiltDown` | Tilt down |
| `resetView` | Reset view |
| `camera` | Seen from azimuth {azimuth}°, elevation {elevation}°, zoom {zoom}. |

### Keys of maps, networks, trees, and 3D charts

The last sentences of the description.

| Message | English |
| --- | --- |
| `panKeys` | Shift with the arrow keys pans it. |
| `zoomKeys` | Plus and minus zoom. |
| `mapKeys` | 0 shows the whole map. |
| `networkKeys` | 0 shows the whole network. |
| `nodeKeys` | Shift with the arrow keys moves the node read, and 0 puts moved nodes back. |
| `nodePanKeys` | Alt with Shift and the arrow keys moves the node read. |
| `treeKeys` | Enter opens the node read, Backspace goes up a level, and 0 shows the whole tree. |
| `viewKeys` | Shift with the arrow keys turns it, and plus and minus zoom. |
