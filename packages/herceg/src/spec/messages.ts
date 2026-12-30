// The words a chart writes itself, for an application to give in its own
// language (`messages`). The English ones stay where they are written
// (see `Say` in model/messages.ts).

/**
 * A message counting something in the forms its language counts in, chosen
 * for `{count}` by the rules of the chart's `locale` (`Intl.PluralRules`):
 * `{ one: "{count} Zeile", other: "{count} Zeilen" }`. A form left out
 * reads as `other`.
 */
export interface PluralMessage {
  zero?: string;
  one?: string;
  two?: string;
  few?: string;
  many?: string;
  other: string;
}

/** A message with a `{count}`: one text for every count, or one for each form (see `PluralMessage`). */
export type CountMessage = string | PluralMessage;

/**
 * The words a chart writes itself: its legend's and toolbars' names, what
 * it reads aloud, its captions. Each is optional, its English otherwise.
 * `{name}` and the like stand for the parts of a message, each of which a
 * message holds, in any order; numbers and dates in them are written in
 * the chart's `locale`.
 */
export interface ChartMessages {
  // The chart

  /** "Chart": the accessible name of a chart without a title. */
  chart?: string;
  /** "Chart could not be rendered": the heading of an error shown in the chart's place. */
  renderFailed?: string;
  /** "Chart update failed; showing previous data.": the heading of an error shown over the chart. */
  updateFailed?: string;
  /** "{first} and {second}": what joins the kinds of marks, the axes of a selection, and a grid's fields. */
  and?: string;
  /** "No data": over the plot of a chart whose marks hold no value, and in its description; "" for nothing there. */
  empty?: string;

  // Its description

  /** "{kinds} with {count} series." */
  chartSummary?: CountMessage;
  /** "Line chart", and so on: a chart's kinds of marks along axes, also in what the marks leave out. */
  line?: string;
  area?: string;
  bar?: string;
  point?: string;
  rug?: string;
  segment?: string;
  errorbar?: string;
  candlestick?: string;
  waterfall?: string;
  boxplot?: string;
  boxen?: string;
  violin?: string;
  histogram?: string;
  hexbin?: string;
  heatmap?: string;
  contour?: string;
  custom?: string;
  /** "The time axis leaves out breaks in time." */
  timeBreaks?: string;
  /** "Panels: {list}." */
  panels?: string;
  /** "Panels by {fields}: {list}." */
  panelsBy?: string;
  /** "{field} in rows", "{field} in columns": a grid's fields, in `panelsBy`. */
  inRows?: string;
  inColumns?: string;
  /** "{name}, inset of {panel}": the name of an inset. */
  insetOf?: string;
  /** "{count} more panels": what ends a list of them cut short. */
  morePanels?: CountMessage;
  /** "left axis", "right axis", "axis {name}": which value axis a series is on. */
  leftAxis?: string;
  rightAxis?: string;
  namedAxis?: string;
  /** "{name}: {count} points, from {min} to {max}, last {last}" */
  seriesSummary?: CountMessage;
  /** "{name}: no data" */
  seriesEmpty?: string;
  /** "{count} more series." */
  moreSeries?: CountMessage;
  /** "Focus the chart and use the arrow keys to read values." */
  readKeys?: string;
  /** "Press i to read every series." */
  readAllKeys?: string;

  // What marks leave out, in the description and the omission caption

  /** "Not drawn: {list}." */
  notDrawn?: string;
  /** "Not drawn ({name}): {list}.": of one mark, where several left something out. */
  notDrawnOf?: string;
  /** "Drawn over others at one place: {list}." */
  overlapping?: string;
  /** "Drawn over others at one place ({name}): {list}.": of one mark, where several drew some so. */
  overlappingOf?: string;
  /** "{things} {reason}": what one reason left out, "3 rows missing price". */
  omitted?: string;
  /** "{things} in {panel}": what one panel left out. */
  inPanel?: string;
  /** "{count} rows", and so on. */
  rows?: CountMessage;
  observations?: CountMessage;
  flows?: CountMessage;
  slices?: CountMessage;
  spokes?: CountMessage;
  /** "missing {field}" */
  missingValue?: string;
  /** "with {field} at or below zero on a log scale" */
  notPositive?: string;
  /** "with {field}, or its bin's start, at or below zero on a log scale" */
  binsNotPositive?: string;
  /** "with {field} below zero" */
  negative?: string;
  /** "in axis breaks" */
  inBreaks?: string;
  /** "replaced by later data" */
  replaced?: string;
  /** "closing a cycle" */
  cycle?: string;
  /** "adding up to a total too large to represent" */
  overflow?: string;
  /** "beyond what the mark draws" */
  beyondLimit?: string;
  /** "with {field} beyond the map" */
  beyondMap?: string;
  /** "a value": the {field} of a reason where no field is known. */
  aValue?: string;
  /** "Value axes omitted for width: {list}." */
  axesOmitted?: string;
  /** "Legend omitted for lack of room." */
  legendOmitted?: string;
  /** "Base map omitted.", "Base map did not load." */
  basemapOmitted?: string;
  basemapFailed?: string;

  // The legend

  /** "Legend": its accessible name. */
  legend?: string;
  /** "Hide {name}", "Show {name}": its buttons. */
  hide?: string;
  show?: string;
  /** "Select {name}", "Select only {name}", "Deselect {name}": those of a legend that selects. */
  select?: string;
  selectOnly?: string;
  deselect?: string;
  /** "{name} hidden.", "{name} shown.": what a press did. */
  hidden?: string;
  shown?: string;

  // Tooltips and readings

  /** "Total": a tooltip's total, where its mark gives no label. */
  total?: string;
  /** "no data": a map's region without a value, where its field's display gives no missing text. */
  noData?: string;
  /** "Pinned tooltip": its accessible name. */
  pinnedTooltip?: string;
  /** "{reading} at {place}": a reading and where along the axis it is. */
  at?: string;
  /** "{index} of {count}": a series' place among those the arrow keys step through. */
  rank?: string;
  /** "{count} series at {place}: {list}": every series, read with i. */
  allSeriesAt?: CountMessage;
  /** "Press Enter to activate." */
  activateKeys?: string;

  // Selections

  /** "{name} selected.", "{name} deselected." */
  itemSelected?: string;
  itemDeselected?: string;
  /** "{count} series selected." */
  seriesSelected?: CountMessage;
  /** "{count} items selected." */
  itemsSelected?: CountMessage;
  /** "{count} rows selected": of the table a row selection binds. */
  selected?: CountMessage;
  /** "{count} of {total} rows selected.": what a bound selection holds, in the description. */
  selectedOf?: CountMessage;
  /** "{count} of {total} rows of {name} selected.", naming the table. */
  selectedIn?: CountMessage;
  /** "No rows selected" */
  noneSelected?: string;
  /** "Selected {range}." */
  rangeSelected?: string;
  /** "{start} to {end}": a range, of a selection along one axis or of the navigator. */
  range?: string;
  /** "{axis} from {start} to {end}": the range of one axis, of a selection drawn with the pointer. */
  axisRange?: string;
  /** "Selected a freehand region." */
  lassoSelected?: string;
  /** "Press Enter to zoom to it." */
  zoomSelectionKeys?: string;
  /** "Selection cleared.", "Brush cleared." (while rows stay selected) */
  selectionCleared?: string;
  brushCleared?: string;

  // The range navigator

  /** "Range navigator": its accessible name. */
  navigator?: string;
  /** "Start of the shown range", "Shown range", "End of the shown range": its sliders. */
  rangeStart?: string;
  rangeShown?: string;
  rangeEnd?: string;
  /** "Showing {range}.": the range moved to. */
  showing?: string;
  /** "A range navigator shows the whole x range, with {range} in view." */
  navigatorSummary?: string;
  /** "It moves the x range of {count} of {total} panels." */
  navigatorPanels?: CountMessage;
  /** "It moves the x range of {list}." */
  navigatorTarget?: string;

  // Toolbars

  /** "{name} controls": the menu a toolbar becomes in a narrow chart. */
  controls?: string;
  /** "Map", "Network", "Tree", "View": the names of toolbars. */
  map?: string;
  network?: string;
  tree?: string;
  view?: string;
  /** "Lasso", "Zoom in", "Zoom out", "Pan left", and so on: buttons of maps, networks, and 3D charts. */
  lasso?: string;
  zoomIn?: string;
  zoomOut?: string;
  panLeft?: string;
  panRight?: string;
  panUp?: string;
  panDown?: string;
  /** "Show the whole map", "Show the whole network", "Show the whole tree" */
  showMap?: string;
  showNetwork?: string;
  showTree?: string;
  /** "Showing the whole map.", "Showing the whole network.", "The whole tree." */
  wholeMap?: string;
  wholeNetwork?: string;
  wholeTree?: string;
  /** "Zoom {factor} times the whole view." */
  zoomed?: string;
  /** "Moved left.", and so on: a view panned, or after its name a node moved. */
  movedLeft?: string;
  movedRight?: string;
  movedUp?: string;
  movedDown?: string;
  /** "Moved {name}.": a node dragged. */
  nodeMoved?: string;
  /** "Put moved nodes back": a network's button. */
  resetNodes?: string;
  /** "Put the moved nodes back.", "Put {name} back." */
  nodesReset?: string;
  nodeReset?: string;
  /** "Arranging the network. Nodes: {nodes}. Links: {links}." */
  arranging?: string;
  /** "Up one level": a drilled tree's button. */
  levelUp?: string;
  /** "Path": the accessible name of a tree's breadcrumbs. */
  path?: string;
  /** "All": the first of them, the whole tree. */
  all?: string;
  /** "In every panel.": facets' trees drill together. */
  everyPanel?: string;
  /** "Hidden.": a mark hidden whole. */
  markHidden?: string;
  /** "Turn left", "Turn right", "Tilt up", "Tilt down", "Reset view": buttons of a 3D chart. */
  turnLeft?: string;
  turnRight?: string;
  tiltUp?: string;
  tiltDown?: string;
  resetView?: string;
  /** "Seen from azimuth {azimuth}°, elevation {elevation}°, zoom {zoom}." */
  camera?: string;

  // What their keys do, in the description

  /** "Shift with the arrow keys pans it.", "Plus and minus zoom." */
  panKeys?: string;
  zoomKeys?: string;
  /** "0 shows the whole map.", "0 shows the whole network." */
  mapKeys?: string;
  networkKeys?: string;
  /** "Shift with the arrow keys moves the node read, and 0 puts moved nodes back." */
  nodeKeys?: string;
  /** "Alt with Shift and the arrow keys moves the node read." */
  nodePanKeys?: string;
  /** "Enter opens the node read, Backspace goes up a level, and 0 shows the whole tree." */
  treeKeys?: string;
  /** "Shift with the arrow keys turns it, and plus and minus zoom." */
  viewKeys?: string;
}
