// The check of `messages`: which there are and the places each holds, for
// charts given some, which load it then, exports (check-all.ts), the spec
// validator, and Python, which reads the list as JSON. It imports nothing
// the chart loads at once.

import type { ChartMessages, PluralMessage } from "../spec/messages.ts";
import type { ChartCheck } from "./refuse.ts";

/** Each message's places, space separated; one with a `count` may be given in plural forms. */
export const MESSAGE_PLACES = {
  chart: "",
  renderFailed: "",
  updateFailed: "",
  and: "first second",
  empty: "",
  chartSummary: "kinds count",
  line: "",
  area: "",
  bar: "",
  point: "",
  rug: "",
  segment: "",
  errorbar: "",
  candlestick: "",
  waterfall: "",
  boxplot: "",
  boxen: "",
  violin: "",
  histogram: "",
  hexbin: "",
  heatmap: "",
  contour: "",
  custom: "",
  timeBreaks: "",
  panels: "list",
  panelsBy: "fields list",
  inRows: "field",
  inColumns: "field",
  insetOf: "name panel",
  morePanels: "count",
  leftAxis: "",
  rightAxis: "",
  namedAxis: "name",
  seriesSummary: "name count min max last",
  seriesEmpty: "name",
  moreSeries: "count",
  readKeys: "",
  readAllKeys: "",
  notDrawn: "list",
  notDrawnOf: "name list",
  overlapping: "list",
  overlappingOf: "name list",
  omitted: "things reason",
  inPanel: "things panel",
  rows: "count",
  observations: "count",
  flows: "count",
  slices: "count",
  spokes: "count",
  missingValue: "field",
  notPositive: "field",
  binsNotPositive: "field",
  negative: "field",
  inBreaks: "",
  replaced: "",
  cycle: "",
  overflow: "",
  beyondLimit: "",
  beyondMap: "field",
  aValue: "",
  axesOmitted: "list",
  legendOmitted: "",
  basemapOmitted: "",
  basemapFailed: "",
  legend: "",
  hide: "name",
  show: "name",
  select: "name",
  selectOnly: "name",
  deselect: "name",
  hidden: "name",
  shown: "name",
  total: "",
  noData: "",
  pinnedTooltip: "",
  at: "reading place",
  rank: "index count",
  allSeriesAt: "count place list",
  activateKeys: "",
  itemSelected: "name",
  itemDeselected: "name",
  seriesSelected: "count",
  itemsSelected: "count",
  selected: "count",
  selectedOf: "count total",
  selectedIn: "count total name",
  noneSelected: "",
  rangeSelected: "range",
  range: "start end",
  axisRange: "axis start end",
  lassoSelected: "",
  zoomSelectionKeys: "",
  selectionCleared: "",
  brushCleared: "",
  navigator: "",
  rangeStart: "",
  rangeShown: "",
  rangeEnd: "",
  showing: "range",
  navigatorSummary: "range",
  navigatorPanels: "count total",
  navigatorTarget: "list",
  controls: "name",
  map: "",
  network: "",
  tree: "",
  view: "",
  lasso: "",
  zoomIn: "",
  zoomOut: "",
  panLeft: "",
  panRight: "",
  panUp: "",
  panDown: "",
  showMap: "",
  showNetwork: "",
  showTree: "",
  wholeMap: "",
  wholeNetwork: "",
  wholeTree: "",
  zoomed: "factor",
  movedLeft: "",
  movedRight: "",
  movedUp: "",
  movedDown: "",
  nodeMoved: "name",
  resetNodes: "",
  nodesReset: "",
  nodeReset: "name",
  arranging: "nodes links",
  levelUp: "",
  path: "",
  all: "",
  everyPanel: "",
  markHidden: "",
  turnLeft: "",
  turnRight: "",
  tiltUp: "",
  tiltDown: "",
  resetView: "",
  camera: "azimuth elevation zoom",
  panKeys: "",
  zoomKeys: "",
  mapKeys: "",
  networkKeys: "",
  nodeKeys: "",
  nodePanKeys: "",
  treeKeys: "",
  viewKeys: "",
} as const satisfies {
  [K in keyof ChartMessages]-?: PluralMessage extends ChartMessages[K]
    ? `${string}count${string}`
    : string;
};

/** The plural forms a message may have, "other" always (`Intl.PluralRules`). */
const FORMS = ["zero", "one", "two", "few", "many", "other"];

/**
 * What is wrong with `message`, given for a message of `places`: where in
 * it (a plural form, or undefined for the whole), and what; undefined for
 * nothing.
 */
export function messageProblem(
  places: string,
  message: unknown,
): readonly [form: string | undefined, problem: string] | undefined {
  const names = places.split(" ").filter(Boolean);
  const counted = names.includes("count");
  const plural = counted && typeof message === "object" && message !== null;
  const texts: [form: string | undefined, text: unknown][] = plural
    ? Object.entries(message)
    : [[undefined, message]];
  for (const [form, text] of texts) {
    if (form !== undefined && !FORMS.includes(form))
      return [form, `no such plural form; use ${FORMS.join(", ")}`];
    if (typeof text !== "string")
      return [form, `expected text${counted && !plural ? " or its plural forms" : ""}`];
    const given = Array.from(text.matchAll(/\{([^{}]*)\}/g), ([, name]) => name!);
    const missing = names.find((name) => !given.includes(name));
    if (missing) return [form, `the text lacks {${missing}}; put it where it goes`];
    const extra = given.find((name) => !names.includes(name));
    const use = names.length ? `use ${names.map((name) => `{${name}}`).join(", ")}` : "remove it";
    if (extra !== undefined)
      return [form, `the text has {${extra}}, which it is not given; ${use}`];
    if (/[{}]/.test(text.replace(/\{[^{}]*\}/g, "")))
      return [form, "the text has a brace around no place; remove it"];
  }
  return plural && !Object.hasOwn(message, "other")
    ? [undefined, 'no form "other", which counts of no other form take; add it']
    : undefined;
}

/** Refuses `options`' messages there are not, and ones that are no text or whose places are not theirs. */
export const checkMessages: ChartCheck = (where, options, refusal) => {
  const { messages } = options as { messages?: unknown };
  if (messages === undefined) return;
  const refuse = (path: readonly string[], problem: string) => {
    const names = path.map((part) => refusal.pathName(part));
    const at = names.map((name) => (name[0] === "[" ? name : `.${name}`)).join("");
    return refusal.invalid(where, `messages${at}`, problem);
  };
  if (typeof messages !== "object" || messages === null || Array.isArray(messages))
    throw refuse([], "expected an object of texts by name");
  for (const [key, message] of Object.entries(messages)) {
    if (!Object.hasOwn(MESSAGE_PLACES, key))
      throw refuse([key], refusal.noSuch(key, Object.keys(MESSAGE_PLACES), undefined, "remove it"));
    // Left out, as other settings given as undefined are.
    if (message === undefined) continue;
    const [form, problem] =
      messageProblem(MESSAGE_PLACES[key as keyof typeof MESSAGE_PLACES], message) ?? [];
    if (problem) throw refuse(form === undefined ? [key] : [key, form], problem);
  }
};
