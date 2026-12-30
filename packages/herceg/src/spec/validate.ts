// Runtime checks of chart specs written outside TypeScript (the Python
// package, stored JSON), where the type checker cannot help: structure,
// enumerations, booleans, finite numbers, and field references. Errors are
// ChartErrors with the offending property's path, saying what was
// expected, as in
// `marks[2].inner: expected "box", "quartiles", or "none"; received "quart"`.
// Properties the format does not have are refused by default, naming the
// property meant where one is close, so misspellings do not go unnoticed.

import { checkBins } from "../data/bins.ts";
import { ordinalKey } from "../encoding/category-scales.ts";
import {
  checkKinds,
  KINDS,
  keyPath,
  rangeProblem,
  regexProblem,
  urlProblem,
} from "../fields/check.ts";
import {
  intlWrites,
  NUMBER_OPTIONS,
  settingProblem,
  TIME_OPTIONS,
} from "../format/intl-options.ts";
import { formatWriter, formOf } from "../format/patterns.ts";
import { basemapProblem, MERCATOR_ONLY, NOT_PROJECTION } from "../geo/basemap.ts";
import {
  axisNameProblem,
  CHART_KEYS,
  chartKeyProblem,
  undeclaredProblem,
} from "../guides/named-axes.ts";
import { calendarInterval, checkFinest, FISCAL_QUARTERS, finestConflict } from "../guides/ticks.ts";
import { areaFormError } from "../marks/area.ts";
import { boxPlotFormError } from "../marks/boxplot-input.ts";
import { contourFormError } from "../marks/contour-input.ts";
import { checkLeaves, checkLinkage } from "../marks/dendrogram-data.ts";
import { errorBarForm } from "../marks/errorbar.ts";
import { heatmapFormError } from "../marks/heatmap-input.ts";
import { hexbinFormError } from "../marks/hexbin-input.ts";
import { histogramFormError, perAxisBins } from "../marks/histogram-input.ts";
import { SANKEY_NODES } from "../marks/links.ts";
import { pointSizeForm } from "../marks/point.ts";
import { REGION_ROOM, regionFormError } from "../marks/region.ts";
import { isDraggable, ruleFormError, VERTICAL_ROOM } from "../marks/rule.ts";
import {
  BIN_MEASURES,
  BOX_MEASURES,
  summaryInput,
  VIOLIN_MEASURES,
} from "../marks/summary-tooltip.ts";
import { treeFormError } from "../marks/tree-input.ts";
import { otherAxis } from "../marks/value-axis.ts";
import type { AxisType } from "../model/axis.ts";
import { Bindings } from "../model/bindings.ts";
import { tableProblem } from "../model/clickable.ts";
import { GUIDE_KIT } from "../model/guides.ts";
import type { InteractionConfig } from "../model/model.ts";
import { panelInteraction } from "../model/panel-interaction.ts";
import { axisTypeProblem } from "../options/axis-type.ts";
import { closest, likely } from "../options/closest.ts";
import { writtenHere } from "../options/elsewhere.ts";
import { formatHere } from "../options/format-here.ts";
import { markAxisProblem } from "../options/mark-axis.ts";
import { MESSAGE_PLACES, messageProblem } from "../options/messages.ts";
import { checkBreaks } from "../scale/break-rules.ts";
import { VERSION } from "../version.ts";
import { MARK_CHANNELS } from "./channels.ts";
import type {
  AreaLabelsSpec,
  BarLabelPlaceSpec,
  BarLabelsSpec,
  BarStackSpec,
  ChannelScaleSpec,
  ContinuitySpec,
  EncodingsSpec,
  IdentityScaleSpec,
  LabelPart,
  LabelPlaceSpec,
  LabelSpec,
  MarkAnchorSpec,
  MarkerStyle,
  MarkStyleSpec,
  NamePart,
  OrdinalScaleSpec,
  OrdinalValue,
  PartStyle,
  SeriesStyle,
  StackSpec,
  StyleMapSpec,
  TitlePart,
  TrackLabelPlaceSpec,
} from "./encoding.ts";
import { ChartError, type ChartErrorCode } from "./errors.ts";
import type {
  DisplayedKind,
  FieldDisplay,
  FieldLink,
  FieldRuleSpec,
  MissingDisplay,
  ThresholdStep,
  Thresholds,
  ValueMapping,
} from "./fields.ts";
import { ITEM_PART, isItemPart } from "./item-part.ts";
import type { ItemAnchor, ItemCoordinate, ItemRef } from "./place.ts";
import {
  type AlignSpec,
  type AnimationSpec,
  type AxisGuideSpec,
  type AxisLabelsSpec,
  type AxisLayerSpec,
  type AxisSpec,
  type BandShare,
  type BinaryColumnSpec,
  type BrushOptions,
  type CalendarBorders,
  type CameraSpec,
  type CategoryColumnSpec,
  type ChartAxisSpec,
  type ChartMessages,
  type ChartSpec,
  type ClickableRule,
  type ColorbarSpec,
  type ColumnsSpec,
  type CursorShowSpec,
  type DerivedSpec,
  type GeneratorSpec,
  type GeometryColumnSpec,
  type GraphLabelsSpec,
  type GridFacetSpec,
  type GridLayoutSpec,
  type GridLinesSpec,
  type GroupOpSpec,
  type GroupsSpec,
  type InsetIndicatorSpec,
  type InsetSpec,
  type InsidePlace,
  type InspectionSpec,
  type InteractionSpec,
  type LabelStyle,
  type LayoutCellSpec,
  type LegendEntrySpec,
  type LegendGuideSpec,
  type LegendInclude,
  type LegendSpec,
  type LegendTarget,
  type MarkSpec,
  type NamedYAxisSpec,
  type NavigatorSpec,
  type PaintStyle,
  type PairName,
  type PanelAxisSpec,
  type PanelInteractionSpec,
  type PanelLayoutSpec,
  type PanelSpec,
  type PanelTitleSpec,
  type PlotStyle,
  type ProjectionSpec,
  type RowSelectionSpec,
  type ScaleLimitsSpec,
  type ScaleSpec,
  type SeriesTooltipSpec,
  type SidePlace,
  SPEC_VERSION,
  type StrokeStyle,
  type StyleRoles,
  type SyncSpec,
  type TextBox,
  type TextLabelSpec,
  type ThemeSpec,
  type ThemeTokens,
  type ThresholdPlace,
  type TickMarkSpec,
  type TimeColumnSpec,
  type TitleSpec,
  type TooltipSpec,
  type TotalsSpec,
  type TreeLook,
  type ViewLimitsSpec,
  type ViewSelectionSpec,
  type ViewSpec,
  type ViolinBandwidth,
  type WaterfallLabelsSpec,
  type WrappedFacetSpec,
  type XAxisSpec,
} from "./spec.ts";
import type { Look, MissingCategory, SeriesPair } from "./state.ts";

type Check = (value: unknown, path: string) => void;

/** Every property of any form of `T`. */
type AllKeys<T> = T extends unknown ? keyof T : never;
/**
 * A check for each property of `T`, so that adding a property to a spec
 * without checking it here fails to compile.
 */
type ChecksOf<T> = Record<AllKeys<T>, Check>;

/**
 * A property no check knows, with the properties its object may have:
 * its path, and its key, which with the path says where the object holding
 * it is where keys hold dots (a scale's name).
 */
export interface UnknownProperty {
  path: string;
  known: readonly string[];
  key: string;
}

/** The properties no check knows, collected while `checkSpec` runs. */
let unknownPaths: UnknownProperty[] | undefined;

/** The names of the chart's `yAxes` while its spec is checked, which marks and panels may name. */
let declaredAxes: readonly string[] = [];

/**
 * The error refusing what is at `path` (as checks walk the spec:
 * `marks[2].inner`, or `spec.data` for the chart's own options), saying
 * `problem`: at its path in the spec (`data`), in the message too, as the
 * chart's options are refused wherever they are; the spec itself at "spec".
 */
function refusal(
  path: string,
  problem: string,
  code: ChartErrorCode = "invalid-option",
): ChartError {
  const at = inSpec(path);
  return new ChartError({ code, path: at, message: `${at ?? "spec"}: ${problem}` });
}

/** A path as checks walk the spec (`spec.title`), as the spec names it (`title`); undefined for the spec itself. */
function inSpec(path: string): string | undefined {
  return path.replace(/^spec(\.|$)/, "") || undefined;
}

/**
 * What `check` gives, which checks what is at `path` for other callers
 * too: its error, whose message names its place itself, given the path as
 * checks walk the spec (see `refusal`).
 */
function delegating<T>(path: string, check: () => T): T {
  try {
    return check();
  } catch (error) {
    const refused = refusal(path, "");
    refused.message = (error as Error).message.replace(/^spec\./, "");
    throw refused;
  }
}

function fail(path: string, expected: string, value: unknown): never {
  throw refusal(path, `expected ${expected}; received ${describe(value)}`);
}

/** Choices in prose: "a", "a or b", or "a, b, or c". */
export function either(choices: readonly string[]): string {
  if (choices.length < 3) return choices.join(" or ");
  return `${choices.slice(0, -1).join(", ")}, or ${choices.at(-1)}`;
}

function describe(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "an array";
  if (typeof value === "string")
    return JSON.stringify(value.length > 40 ? `${value.slice(0, 40)}…` : value);
  if (typeof value === "object") return "an object";
  return String(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Refuses what is not an object. */
function object(v: unknown, path: string): asserts v is Record<string, unknown> {
  if (!isRecord(v)) fail(path, "an object", v);
}

/** Checks values `test` allows, refusing others as not `expected`. */
function matching(expected: string, test: (value: unknown) => boolean): Check {
  return (v, path) => {
    if (!test(v)) fail(path, expected, v);
  };
}

/** Checks numbers `test` allows. */
function numberThat(expected: string, test: (value: number) => boolean): Check {
  return matching(expected, (v) => typeof v === "number" && test(v));
}

/** Checks one of `values`. */
function oneOf(...values: readonly (string | number)[]): Check {
  return matching(either(values.map((x) => JSON.stringify(x))), (v) =>
    values.includes(v as string),
  );
}

/** Checks lists of at least `least` entries, each entry by `each`. */
function listOf(expected: string, each: Check, least = 0): Check {
  return (v, path) => {
    if (!Array.isArray(v) || v.length < least) fail(path, expected, v);
    for (const [i, item] of v.entries()) each(item, `${path}[${i}]`);
  };
}

/** Checks objects of the properties of `T`, those of `keys` required. */
function objectOf<T = Record<string, unknown>>(
  checks: NoInfer<ChecksOf<T>>,
  keys: readonly NoInfer<AllKeys<T>>[] = [],
  expected = "an object",
): Check {
  return (v, path) => {
    if (!isRecord(v)) fail(path, expected, v);
    checkProperties(v, path, keys as readonly string[], checks);
  };
}

/** The path of what `name` names in the object at `path`, whose names may be any text. */
const quoted = (path: string, name: string) => `${path}[${JSON.stringify(name)}]`;

/** Checks objects of any names, what each names by `each`, at its path as `at` writes it. */
function recordOf(
  each: Check,
  at: (path: string, name: string) => string = (path, name) => `${path}.${name}`,
): Check {
  return (v, path) => {
    object(v, path);
    for (const [name, item] of Object.entries(v)) each(item, at(path, name));
  };
}

/** Checks objects of several forms, `key` saying which, by that form's check. */
function formBy(key: "kind" | "type", forms: Readonly<Record<string, Check>>): Check {
  const known = oneOf(...Object.keys(forms));
  return (v, path) => {
    object(v, path);
    known(v[key], `${path}.${key}`);
    forms[v[key] as string]!(v, path);
  };
}

/** Allows `values` as they are, and checks others by `check`. */
function allowing(check: Check, ...values: readonly unknown[]): Check {
  return (v, path) => {
    if (!values.includes(v)) check(v, path);
  };
}

/** Leaves a value to checks elsewhere. */
const unchecked: Check = () => {};

/** Checks text by `text` (any, by default), and other values by `other`. */
function textOr(other: Check, text = unchecked): Check {
  return (v, path) => (typeof v === "string" ? text : other)(v, path);
}

/** Checks numbers by `number`, and other values by `other`. */
function numberOr(number: Check, other: Check): Check {
  return (v, path) => (typeof v === "number" ? number : other)(v, path);
}

/** Checks objects by `record`, and other values by `other`. */
function recordOr(record: Check, other: Check): Check {
  return (v, path) => (isRecord(v) ? record : other)(v, path);
}

/** Refuses what `problemOf` finds wrong, saying it. */
function without(problemOf: (value: unknown) => string | undefined): Check {
  return (v, path) => {
    const problem = problemOf(v);
    if (problem) throw refusal(path, problem);
  };
}

const isText = (v: unknown): v is string => typeof v === "string";
/** Whether `v` names a category, null the missing one. */
const isCategory = (v: unknown): v is string | null => v === null || isText(v);
const isPair = (v: unknown): v is [number, number] =>
  Array.isArray(v) && v.length === 2 && v.every((x) => Number.isFinite(x));

const string = matching("a string", isText);
const field = matching("a field name", isText);
const integer = matching("a whole number", Number.isInteger);
const boolean = matching("true or false", (v) => typeof v === "boolean");
/** `true`, as flags of parts are. */
const yes = matching("true", (v) => v === true);
const array = matching("an array", Array.isArray);
/** Text of at least a character. */
const written = (expected: string) => matching(expected, (v) => isText(v) && v !== "");
const finite = matching("a finite number", Number.isFinite);
const positive = numberThat("a positive number", (v) => v > 0 && Number.isFinite(v));
const width = numberThat("a number of at least 0", (v) => v >= 0 && Number.isFinite(v));
const count = numberThat("a whole number of at least 1", (v) => Number.isInteger(v) && v >= 1);
const fromZero = (v: number) => Number.isInteger(v) && v >= 0;
const wholeFromZero = numberThat("a whole number from 0", fromZero);
const fraction = numberThat("a number from 0 to 1", (v) => v >= 0 && v <= 1);
/** A number strictly between 0 and 1. */
const share = numberThat("a number between 0 and 1", (v) => v > 0 && v < 1);
/** A turn: degrees from -90 (reading up) to 90 (reading down). */
const angle = numberThat("degrees from -90 to 90", (v) => v >= -90 && v <= 90);
/** Two finite numbers, the first below the second. */
const range = matching("two finite numbers, ascending", (v) => isPair(v) && v[0] < v[1]);
/** A constant position or a field name. */
const position = matching(
  "a finite number or a field name",
  (v) => isText(v) || Number.isFinite(v),
);

/** A series field, or false for none: lines, areas, and bars infer one from a `color` field. */
const seriesField = matching("a field name, or false", (v) => isText(v) || v === false);
const fields: Check = (v, path) => {
  if (Array.isArray(v)) listOf("at least one field name", field, 1)(v, path);
  else field(v, path);
};
/** Where a mark stands in the bands beside other marks: true, false, or `{ group }` (see `Dodge`). */
const dodge = allowing(
  objectOf({ group: written('a name, such as "sales"') }, ["group"], "true, false, or { group }"),
  true,
  false,
);
/** An overlap group's name, which labels naming it share in their panel. */
const groupName = written("a group's name");
/** A violin's bandwidth: a positive number, or `{ method, adjust }` (see `ViolinBandwidth`). */
const violinBandwidth = numberOr(
  positive,
  objectOf<ViolinBandwidth>(
    { method: numberOr(positive, oneOf("nrd0", "scott", "silverman")), adjust: positive },
    [],
    "a positive number or { method, adjust }",
  ),
);
/** Grid lines: true or false, or { zIndex }, where they are painted among the marks. */
const grid = allowing(
  objectOf<GridLinesSpec>({ zIndex: finite }, [], "true, false, or { zIndex }"),
  true,
  false,
);
const strings = listOf("an array of strings", string);
/** Colors as a list, or a scheme's name (resolved when the spec is loaded). */
const ramp = textOr(strings);
/** Pixels as a length: `{ px }`, 0 or more. */
const pixels = objectOf({ px: width }, ["px"], "{ px }, a length in pixels");
/** Room a scale keeps around its data: "auto", a share of its domain, or `{ px }`. */
const padding = allowing(
  numberOr(
    numberThat("a share of the domain from 0 up to 0.5, not 0.5", (v) => v >= 0 && v < 0.5),
    objectOf({ px: width }, ["px"], '"auto", a share of the domain from 0 up to 0.5, or { px }'),
  ),
  "auto",
);
/** A theme's colors: at least `least` of them, `many` in words. */
function colorList(least: number, many: string): Check {
  return (v, path) => {
    strings(v, path);
    if ((v as string[]).length < least) throw refusal(path, `expected at least ${many}`);
  };
}
/** A theme's color ramp, which needs two stops to run between. */
const tokenRamp = colorList(2, "two colors");
/** Values naming categories, null their missing one (a legend target's). */
const stringsOrNull = listOf(
  "an array of strings and null",
  matching("a string or null", isCategory),
);
const numbers = listOf("an array of numbers", finite);
const dash = textOr(listOf("an array of lengths in pixels", width), oneOf("-", "--", ":", "-."));
/** Rows by position: a buffer index, or a list of whole numbers from 0. */
const positions = numberOr(
  numberThat("a buffer index or a list of row positions", fromZero),
  listOf(
    "a buffer index or a list of row positions",
    numberThat("a row position, 0 or more", fromZero),
  ),
);

/** Days of the week as specs name them. */
const WEEKDAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;

/**
 * Checks the listed properties of `value` that are present, and notes any
 * property neither listed nor among `others`, which are checked elsewhere.
 */
function properties(
  value: Record<string, unknown>,
  path: string,
  checks: Record<string, Check>,
  others: readonly string[] = [],
) {
  for (const key of Object.keys(value)) {
    if (!Object.hasOwn(checks, key) && !others.includes(key))
      unknownPaths?.push({
        path: inSpec(`${path}.${key}`)!,
        known: [...Object.keys(checks), ...others],
        key,
      });
  }
  for (const [key, check] of Object.entries(checks)) {
    if (value[key] !== undefined) check(value[key], `${path}.${key}`);
  }
}

/** A property of `value` outside `known` that looks like a misspelling of `key`. */
function misspelling(
  value: Record<string, unknown>,
  key: string,
  known: readonly string[],
): string | undefined {
  return Object.keys(value).find((name) => !known.includes(name) && closest(name, [key]) === key);
}

/** The error for a missing `key`, naming its misspelling when there is one. */
function missing(path: string, key: string, typo: string | undefined): ChartError {
  return refusal(
    `${path}.${key}`,
    typo === undefined
      ? "required"
      : `required; rename "${typo}", which is not a property, to "${key}"`,
  );
}

/**
 * Refuses a value missing any of `keys`. With the properties it may have
 * (`known`), a missing key's misspelling among the others is named.
 */
function required(
  value: Record<string, unknown>,
  path: string,
  keys: readonly string[],
  known?: readonly string[],
) {
  for (const key of keys) {
    if (value[key] === undefined) throw missing(path, key, known && misspelling(value, key, known));
  }
}

/** Refuses an object missing any of `keys`, then checks its properties. */
function checkProperties(
  value: Record<string, unknown>,
  path: string,
  keys: readonly string[],
  checks: Record<string, Check>,
) {
  required(value, path, keys, Object.keys(checks));
  properties(value, path, checks);
}

/** `pan` and `zoom`: on, off, or the axes they act on. */
const axesPreset = matching('true, false, "x", "y", or "xy"', (v) =>
  [true, false, "x", "y", "xy"].includes(v as string),
);
const modifiers = listOf("a list of keys held", oneOf("shift", "ctrl", "alt", "meta"));

/** What each gesture takes, and the actions it can perform (see `BindingSpec`). */
const GESTURES: Record<
  string,
  { checks: Record<string, Check>; required?: readonly string[]; actions: readonly string[] }
> = {
  wheel: {
    checks: { axis: oneOf("x", "y"), modifiers, focused: boolean },
    actions: ["pan", "zoom", "pageScroll", "editBrush"],
  },
  drag: {
    checks: { button: oneOf(0, 1, 2), pointer: oneOf("mouse", "touch", "pen"), modifiers },
    actions: ["pan", "brush", "pageScroll", "cursor", "orbit", "moveItem", "editBrush"],
  },
  pinch: { checks: {}, actions: ["zoom", "pageScroll"] },
  key: {
    checks: { key: string, modifiers },
    required: ["key"],
    actions: ["pan", "zoom", "reset", "clearBrush"],
  },
  doubleClick: { checks: { modifiers }, actions: ["zoom", "reset", "clearBrush"] },
};

const brushShape = oneOf("x", "y", "xy", "lasso");

/** What the actions with settings take. */
const ACTIONS: Record<string, Record<string, Check>> = {
  pan: {
    axes: oneOf("x", "y", "xy"),
    step: matching("two fractions of the view, across and up", isPair),
  },
  zoom: { axes: oneOf("x", "y", "xy"), factor: positive },
  brush: { shape: brushShape, zoom: boolean },
};

const binding: Check = (v, path) => {
  object(v, path);
  checkProperties(v, path, ["gesture", "action"], { gesture: object, action: object });
  const gesture = v.gesture as Record<string, unknown>;
  const type = gesture.type as string;
  const takes = GESTURES[type];
  if (!takes)
    fail(`${path}.gesture.type`, either(Object.keys(GESTURES).map((t) => `"${t}"`)), type);
  checkProperties(gesture, `${path}.gesture`, takes.required ?? [], {
    type: string,
    ...takes.checks,
  });
  const action = v.action as Record<string, unknown>;
  const kind = action.type as string;
  if (!takes.actions.includes(kind))
    fail(
      `${path}.action.type`,
      `an action a ${type} gesture performs: ${either(takes.actions.map((t) => `"${t}"`))}`,
      kind,
    );
  properties(action, `${path}.action`, { type: string, ...ACTIONS[kind] });
};

const scaleLimits = objectOf<ScaleLimitsSpec>({
  extent: matching(
    "two finite numbers, ascending, either of them null for no end",
    (e) =>
      Array.isArray(e) &&
      e.length === 2 &&
      e.every((x) => x === null || Number.isFinite(x)) &&
      (e[0] === null || e[1] === null || e[0] < e[1]),
  ),
  edge: allowing(objectOf({ threshold: width, hysteresis: width }), true, false),
});

/** How each series is read along an axis (see `Snap`). */
const SNAPS = ["shared", "each", "previous", "next"] as const;

/**
 * How the chart inspects (`InspectionSpec`), or `false`: "nearest" reads one
 * point within pixels; modes along an axis read each series by `snap`,
 * within a distance in the axis' units.
 */
const inspection: Check = (v, path) => {
  if (v === false) return;
  if (!isRecord(v)) fail(path, "an object, or false", v);
  const { mode, snap } = v;
  properties(v, path, {
    mode: oneOf("nearest-x", "nearest-y", "nearest"),
    snap: oneOf(...SNAPS),
    within: (w, at) => {
      if (mode === undefined)
        throw refusal(
          at,
          'its units are the mode\'s; give mode: "nearest-x", "nearest-y", or "nearest"',
        );
      if (mode === "nearest") {
        if (!isRecord(w) || w.px === undefined)
          throw refusal(at, '"nearest" measures on screen; give { px }');
        checkProperties(w, at, ["px"], { px: width });
      } else if (typeof w !== "number") {
        if (isRecord(w) && w.px !== undefined)
          throw refusal(
            at,
            `${JSON.stringify(mode)} measures along its axis; give a number, or { milliseconds } on a time axis`,
          );
        if (!isRecord(w)) fail(at, "a number, or { milliseconds } on a time axis", w);
        checkProperties(w, at, ["milliseconds"], { milliseconds: width });
      } else width(w, at);
    },
  } satisfies ChecksOf<InspectionSpec>);
  if (mode === "nearest" && snap !== undefined)
    throw refusal(
      `${path}.snap`,
      '"nearest" reads one point; drop snap, or use "nearest-x" or "nearest-y"',
    );
};

const cursorShow = {
  snap: oneOf(...SNAPS),
  tooltip: boolean,
} satisfies ChecksOf<CursorShowSpec>;

/** A channel charts share a state through: its group's name, or the group with what it shares. */
function syncChannel(scales: readonly string[], shows?: Record<string, Check>): Check {
  return textOr(
    objectOf({ group: string, scale: oneOf(...scales), panel: string, ...shows }, ["group"]),
  );
}

/** A range of a selection or a view: two finite numbers, or null for none. */
const ends = matching("two finite numbers, or null", (v) => v === null || isPair(v));

/** A category's name, or null for the missing one. */
const categoryName = matching("a string, or null", isCategory);

/** A pair of a value field and a series field's value, by its parts (`SeriesPair`). */
const seriesPair = objectOf<SeriesPair>({ field: string, value: categoryName }, ["field", "value"]);

/**
 * A part of an item's name after its mark's (`ItemPart`): a field's
 * missing category is `{ missing }` alone.
 */
const itemPart = recordOr(
  objectOf<MissingCategory>({ missing: string }, ["missing"]),
  matching(ITEM_PART, isItemPart),
);

/** A series reference's name (`SeriesReference.series`): null for the series of rows missing its category; a pair, its two parts. */
const seriesReferenced = recordOr(
  seriesPair,
  matching("a string, null, or a pair { field, value }", isCategory),
);

/** An item reference's name (`ItemReference.item`): the parts of its key after its mark's. */
const itemReferenced = listOf("the parts of the item's name after its mark's", itemPart);

/** A list of keys, or of references to a mark's items or series (`ItemReference`, `SeriesReference`). */
function keysOr(reference: "item" | "series", name: Check): Check {
  return listOf(
    `a list of keys, or of { mark, ${reference} }`,
    textOr(objectOf({ mark: string, [reference]: name }, ["mark", reference])),
  );
}

/**
 * `interaction.clickable`: true, false, or rules, each by its shape; the
 * marks they name are checked with the marks (see `checkChart`).
 */
const clickable = allowing(
  listOf(
    "true, false, or a list of rules { mark, item, series, where }",
    objectOf<ClickableRule>(
      {
        mark: string,
        item: itemReferenced,
        series: seriesReferenced,
        where: expression,
        table: oneOf("nodes", "links"),
      },
      ["mark"],
    ),
  ),
  true,
  false,
);

/** The chart's selection (`ChartSelection`), or null for none. */
const selection = allowing(
  formBy("kind", {
    brush: objectOf({
      kind: string,
      x: ends,
      y: ends,
      lasso: allowing(listOf("a list of [x, y] pairs, or null", ends), null),
      panel: string,
      yScale: string,
    }),
    items: objectOf({ kind: string, items: keysOr("item", itemReferenced) }, ["items"]),
    series: objectOf({ kind: string, series: keysOr("series", seriesReferenced) }, ["series"]),
  }),
  null,
);

/** A state of the chart's, or one per panel (`{ panels }`), each as `each` checks it. */
function scoped(each: Check): Check {
  const panels = objectOf({ panels: recordOf(each) }, ["panels"]);
  return (v, path) => (isRecord(v) && "panels" in v ? panels : each)(v, path);
}

/** A view (`ViewState`): a range per axis, or null where not zoomed. */
const view = objectOf({ x: ends, y: ends, yRight: ends, yAxes: recordOf(ends, quoted) });

/** What is hidden (`VisibilityState`). */
const visibility = objectOf(
  {
    hidden: strings,
    panels: recordOf(objectOf({ hidden: strings, shown: strings }, ["hidden", "shown"])),
  },
  ["hidden"],
);

/** A drill root: an item key, names from the top (null a missing value's), or null. */
const drillRoot = allowing(textOr(stringsOrNull), null);

const brushOptions = objectOf<BrushOptions>(
  { shape: brushShape, edit: boolean, clear: allowing(oneOf("click", "double-click"), false) },
  ["shape"],
);
/** A brush: its shape, or its shape with its settings (`BrushOptions`). */
const brush = textOr((v, path) => {
  brushOptions(v, path);
  const { shape, edit } = v as BrushOptions;
  if (shape === "lasso" && edit)
    throw refusal(`${path}.edit`, "lassos are not moved or resized; drop edit");
}, brushShape);

/** What a chart's `interaction` and a panel's own check alike: all but `sync` and `select`, the chart's. */
const interactionChecks = {
  pan: axesPreset,
  zoom: axesPreset,
  brush,
  bindings: listOf("a list of bindings", binding),
  limits: objectOf<ViewLimitsSpec>({
    x: scaleLimits,
    y: scaleLimits,
    yRight: scaleLimits,
    // Those of the chart's `yAxes`, by name.
    yAxes: (named, path) => {
      object(named, path);
      for (const [name, limits] of Object.entries(named)) {
        const to = quoted(path, name);
        if (!declaredAxes.includes(name))
          throw refusal(to, undeclaredProblem(name, declaredAxes), "unknown-reference");
        scaleLimits(limits, to);
      }
    },
  }),
  rotate: boolean,
  drag: boolean,
} satisfies ChecksOf<PanelInteractionSpec>;

const curve = oneOf("linear", "step", "step-before", "step-after", "monotone");

/** A portable expression: a literal, or an array of an operator and its operands. */
function expression(v: unknown, path: string): void {
  if (v === null || typeof v === "number" || typeof v === "string" || typeof v === "boolean")
    return;
  if (!Array.isArray(v) || typeof v[0] !== "string")
    fail(path, 'an expression: a literal or ["operator", ...operands]', v);
  for (let i = 1; i < v.length; i++) expression(v[i], `${path}[${i}]`);
}

const AGGREGATE_OPS = [
  "count",
  "sum",
  "mean",
  "median",
  "min",
  "max",
  "q1",
  "q3",
  "stdev",
  "variance",
  "distinct",
  "first",
  "last",
] as const;
const ROLLING_OPS = ["count", "sum", "mean", "min", "max", "stdev"] as const;

/** A list of operations, each `{ op, field?, as }`. */
function operations(ops: readonly string[], needsField: boolean): Check {
  const operation = objectOf(
    { op: oneOf(...ops), field, as: field },
    needsField ? ["op", "field", "as"] : ["op", "as"],
  );
  return listOf("a list of operations", (v, path) => {
    // A table holds several values as missing: `only` tells them apart where groups keep it.
    if (isRecord(v) && v.op === "only")
      throw refusal(
        `${path}.op`,
        '"only" is not one derived tables compute; give the rows to groups or totals, which tell several values from none',
      );
    operation(v, path);
  });
}

const binSteps = objectOf(
  { step: positive, start: finite },
  ["step"],
  "a bin count, { step, start }, or a list of edges",
);
/** Bins along one axis: a count, `{ step, start }`, or edges. */
const binSpec: Check = (v, path) => {
  if (typeof v === "number" || Array.isArray(v)) checkBins(v, path);
  else binSteps(v, path);
};

/** The keys a transform of each kind takes. */
const TRANSFORMS: Record<string, { required: string[]; checks: Record<string, Check> }> = {
  filter: { required: [], checks: { filter: expression } },
  calculate: { required: ["as"], checks: { calculate: expression, as: field } },
  bin: {
    required: [],
    checks: { bin: field, bins: binSpec, as: field, end: field },
  },
  aggregate: {
    required: [],
    checks: { aggregate: operations(AGGREGATE_OPS, false), by: fields },
  },
  rolling: {
    required: ["size"],
    checks: { rolling: operations(ROLLING_OPS, true), size: count, by: fields },
  },
  sort: { required: [], checks: { sort: field, order: oneOf("ascending", "descending") } },
};

/** The aggregates groups and totals keep. */
const GROUP_OPS = ["count", "sum", "mean", "min", "max", "first", "last", "only"];

/** Groups' or totals' aggregates (`kind`), by the names of the fields they make. */
function groupOps(kind: "groups" | "totals"): Check {
  const checks = { op: oneOf(...GROUP_OPS), field } satisfies ChecksOf<GroupOpSpec>;
  return recordOf((item, at) => {
    object(item, at);
    const { op } = item;
    if (isText(op) && (AGGREGATE_OPS as readonly string[]).includes(op) && !GROUP_OPS.includes(op))
      throw refusal(
        `${at}.op`,
        `"${op}" is not one ${kind} keep; use ${either(GROUP_OPS)}, or a derived table's aggregate`,
      );
    checkProperties(item, at, op === "count" ? ["op"] : ["op", "field"], checks);
  });
}

const viewChannels = objectOf<ViewSelectionSpec>({ channels: strings, excluding: textOr(strings) });
/** A view's channels: listed, or all but those excluded. */
const viewSelection: Check = (v, path) => {
  if (isRecord(v) && v.channels !== undefined && v.excluding !== undefined)
    throw refusal(path, "give channels or excluding, not both");
  viewChannels(v, path);
};

/** The steps of a derived table. */
const transforms = listOf("a list of transforms", (step, at) => {
  object(step, at);
  const kind = Object.keys(TRANSFORMS).find((name) => step[name] !== undefined);
  if (!kind) fail(at, `a transform (${Object.keys(TRANSFORMS).join(", ")})`, step);
  const { required: keys, checks } = TRANSFORMS[kind]!;
  required(step, at, keys, Object.keys(checks));
  // A step naming two transforms is ambiguous; other keys are unknown.
  const other = Object.keys(step).find((key) => key !== kind && Object.hasOwn(TRANSFORMS, key));
  if (other) throw refusal(`${at}.${other}`, `a step is one transform, here ${kind}`);
  properties(step, at, checks);
});

/** Options only number or only date formatting reads, to tell which a format is for. */
const NUMBER_FORMAT =
  /^(m(ax|in)imum|notation|style|currency|unit|compactDisplay|signDisplay|useGrouping|roundingMode)/;
const TIME_FORMAT =
  /^(year|month|day|hour|minute|second|weekday|era|timeZoneName|hour12|hourCycle|dateStyle|timeStyle|fractionalSecondDigits|dayPeriod)$/;

/** Checks an axis' Intl format options by constructing the formatter they are for. */
function format(type: unknown): Check {
  return (v, path) => {
    object(v, path);
    if ("fiscal" in v)
      throw refusal(
        `${path}.fiscal`,
        'Intl options write no fiscal year; give { time: "%Y Q%q" } with fiscal, or drop fiscal',
      );
    const keys = Object.keys(v);
    const time =
      type === "time" || (type === undefined && keys.some((key) => TIME_FORMAT.test(key)));
    const number =
      type !== "time" && (type !== undefined || keys.some((key) => NUMBER_FORMAT.test(key)));
    try {
      if (time) new Intl.DateTimeFormat(undefined, v as Intl.DateTimeFormatOptions);
      if (number) new Intl.NumberFormat(undefined, v as Intl.NumberFormatOptions);
    } catch (error) {
      throw refusal(path, (error as Error).message);
    }
    // Intl ignores options it does not know, so misspelled ones are noted here.
    // Without an axis type, either kind of option may be meant.
    const known = [
      ...(type !== "linear" && type !== "log" ? TIME_OPTIONS : []),
      ...(type !== "time" ? NUMBER_OPTIONS : []),
    ];
    properties(
      v,
      path,
      Object.fromEntries(known.map((key) => [key, without((value) => settingProblem(key, value))])),
    );
  };
}

/**
 * A position scale's `domain`: its two ends, or on a scale of no `type`
 * (an axis of categories, or of the data's own type), its categories in
 * their bands' order, each once, where it may be one (`free`).
 */
function positionDomain(type: unknown, free = type === undefined): Check {
  return (d, p) => {
    const times = type === undefined || type === "time";
    const ends = Array.isArray(d) && GUIDE_KIT.domainEnds(d, times ? "UTC" : undefined);
    // A number among them makes them ends.
    if (ends && (!free || d.some((end) => typeof end === "number"))) return;
    if (free && Array.isArray(d) && d.length > 0 && typeof d[0] !== "number") {
      categories(d, p);
      if (new Set(d).size !== d.length) fail(p, "each category once", d);
      return;
    }
    if (times && !free) fail(p, "two ends, each a finite number or an ISO 8601 time", d);
    numbers(d, p);
    if ((d as unknown[]).length !== 2) fail(p, "two numbers, or categories in their order", d);
  };
}

/**
 * An axis' or position scale's `order`: "rows", which orders bands of
 * categories, and so takes neither a `domain` (the band order too) nor a
 * continuous `type`.
 */
function bandOrder(spec: Record<string, unknown>): Check {
  return (v, path) => {
    oneOf("rows")(v, path);
    if (spec.domain !== undefined)
      throw refusal(path, '"rows" orders bands by the rows, and domain lists them; give one');
    if (spec.type !== undefined)
      throw refusal(
        path,
        `orders bands of categories, and a ${JSON.stringify(spec.type)} axis has none; drop order`,
      );
  };
}

/** The type of an axis, or of a position scale. */
const axisType: Check = (type, path) => {
  const problem = axisTypeProblem(type, "strings");
  if (problem) throw refusal(path, problem);
};

/** The checks of an axis' options. */
function axisChecks(spec: Record<string, unknown>): ChecksOf<AxisSpec> {
  return {
    type: axisType,
    domain: positionDomain(spec.type),
    order: bandOrder(spec),
    nice: boolean,
    zero: boolean,
    title: axisTitle,
    grid,
    padding,
    ticks: ticks(spec.type),
    format: axisFormat(spec.type),
    tooltipFormat: axisFormat(spec.type),
    show: boolean,
    room,
    style: axisStyle,
  };
}

const roomBounds = objectOf({ min: width, max: width });
/** Pixels a guide takes beside the plots (`Room`): a fixed room, or `{ min, max }` with min no more than max. */
const room = numberOr(width, (v, path) => {
  roomBounds(v, path);
  const { min = 0, max = Number.POSITIVE_INFINITY } = v as { min?: number; max?: number };
  if (min > max)
    throw refusal(
      path,
      `expected finite pixels of at least 0, or { min, max } with min no more than max; received { min: ${min}, max: ${max} }`,
    );
});

/**
 * Where an axis of x, y, or yRight goes, a short form's or a guide's
 * (`place`): `{ side }`, one of `sides`, as `rule` says.
 */
function axisPlace(sides: readonly string[], rule: string): Check {
  return objectOf(
    {
      side: without((side) =>
        sides.includes(side as string) ? undefined : `${rule}; received ${describe(side)}`,
      ),
    },
    ["side"],
  );
}
const RIGHT_AXIS = "the right y axis is on the right";
const AXIS_PLACES: Record<string, Check> = {
  x: axisPlace(["top", "bottom"], "an x axis goes on the top or the bottom"),
  y: axisPlace(["left", "right"], "a y axis goes on the left or the right"),
  yRight: axisPlace(["right"], RIGHT_AXIS),
};

/** A function where a spec holds data: JavaScript only, never serializable. */
function noFunction(v: unknown, path: string, instead: string): void {
  if (typeof v === "function") throw refusal(path, `a function cannot be in a spec; ${instead}`);
}

/** A list of the values an axis draws ticks at. */
const tickValues = listOf(
  "a list of values",
  matching(
    "a finite number, epoch milliseconds, or a category",
    (v) => isText(v) || Number.isFinite(v),
  ),
);

/**
 * Which ticks an axis of `type` draws: a count, `{ count, finest }`,
 * `{ every, anchor }`, or `{ values }`.
 */
function ticks(type: unknown): Check {
  return (v, path) => {
    noFunction(v, path, "give a count, { every }, or { values }");
    if (typeof v === "number") return positive(v, path);
    if (!isRecord(v)) fail(path, "a count, or an object with count, finest, every, or values", v);
    if ("fiscal" in v && !("every" in v))
      throw refusal(
        `${path}.fiscal`,
        `fiscal years step ticks through months and years; ${"finest" in v ? `drop fiscal, or replace ${"count" in v ? "both count and finest" : "finest"} with every` : "give every, or drop fiscal"}`,
      );
    if ("finest" in v) {
      const conflict = finestConflict(v, path);
      if (conflict) throw refusal(...conflict);
      return properties(v, path, {
        count: positive,
        finest: (finest, at) =>
          delegating(at, () => checkFinest(finest, type as AxisType | undefined, at)),
      });
    }
    if ("count" in v) return checkProperties(v, path, ["count"], { count: positive });
    if ("values" in v) return checkProperties(v, path, ["values"], { values: tickValues });
    if (!("every" in v)) fail(path, "an object with count, finest, every, or values", v);
    const every = v.every;
    const calendar = typeof every === "string" || (isRecord(every) && "unit" in every);
    checkProperties(v, path, ["every"], {
      every: (e, at) => {
        if (typeof e === "number") {
          positive(e, at);
          if (type === "time")
            fail(
              at,
              'a time interval on a time axis, such as "6 hours" or { milliseconds: 3600000 }',
              e,
            );
          if (type === "log")
            fail(at, "a count or values on a log axis, which has no even steps", e);
          return;
        }
        if (type === "linear" || type === "log") fail(at, `a number on a ${type} axis`, e);
        if (isRecord(e) && "milliseconds" in e)
          return checkProperties(e, at, ["milliseconds"], { milliseconds: positive });
        if (isRecord(e)) checkProperties(e, at, ["unit"], { unit: string, step: count });
        else if (typeof e !== "string")
          fail(at, 'a number, a time interval such as "6 hours", or { milliseconds }', e);
        delegating(at, () => calendarInterval(e as string, at));
      },
      anchor: (a, at) => {
        finite(a, at);
        if (calendar)
          fail(at, "no anchor with a calendar interval, which starts at calendar boundaries", a);
      },
      fiscal: (f, at) => {
        fiscal(f, at);
        if (type === "linear" || type === "log" || typeof every === "number")
          throw refusal(
            at,
            `fiscal years step through time; a ${String(type ?? "number")} axis steps by numbers; drop fiscal`,
          );
        const unit = calendar && calendarInterval(every as string, at).unit;
        if (unit === "quarter") throw refusal(at, FISCAL_QUARTERS);
        if (!unit || !/month|year/.test(unit))
          throw refusal(
            at,
            "fiscal years start months and years; step by months or years, or drop fiscal",
          );
      },
    });
  };
}

/** A fiscal year: the month it starts in, and the year it is named by. */
const fiscal = objectOf(
  {
    start: numberThat("a month from 1 to 12", (s) => Number.isInteger(s) && s >= 1 && s <= 12),
    name: oneOf("end", "start"),
  },
  ["start"],
);

/** Each format form's settings, whose values its writer checks (format/patterns.ts, format/units.ts). */
const FORMATS: Record<string, Record<string, Check>> = {
  number: { number: unchecked, prefix: unchecked, suffix: unchecked },
  time: { time: unchecked, fiscal },
  duration: { duration: unchecked, maxUnits: unchecked, decimals: unchecked },
  si: { si: unchecked, decimals: unchecked },
  binary: { binary: unchecked, decimals: unchecked },
};

/**
 * How an axis of `type` writes values: Intl options, or one form alone, a
 * pattern (`{ number }`, d3-format, or `{ time }`, strftime), a duration,
 * or a unit with SI or binary prefixes; number forms on number axes, time
 * forms on time axes (either where `type` is undefined).
 */
function axisFormat(type: unknown): Check {
  const intl = format(type);
  return (v, path) => {
    noFunction(v, path, 'give Intl options, { number: ",.2f" }, or { time: "%H:%M" }');
    if (typeof v === "string")
      throw refusal(
        path,
        `expected an object; received ${JSON.stringify(v)}; write ${formatHere(v)}`,
      );
    if (!isRecord(v)) return intl(v, path);
    const form = delegating(path, () => formOf(v, path));
    if (form === "intl") return intl(v, path);
    properties(v, path, FORMATS[form]!);
    if (form === "time" && (type === "linear" || type === "log"))
      fail(`${path}.time`, '{ number: "..." } or Intl number options on a number axis', v.time);
    if (form !== "time" && type === "time")
      fail(`${path}.${form}`, '{ time: "..." } or Intl date options on a time axis', v[form]);
    // The writer reads the form's own settings; others are noted as unknown.
    const own = Object.fromEntries(Object.keys(FORMATS[form]!).map((key) => [key, v[key]]));
    delegating(path, () => formatWriter(GUIDE_KIT, own, form === "time", "UTC", undefined, path));
  };
}

const linkFields = objectOf({ field, value: yes });
/** A link's parts: text, `{ field }`, or `{ value: true }` each. */
const linkParts = listOf(
  "a list of parts",
  textOr((part, path) => {
    object(part, path);
    if ((part.field === undefined) === (part.value === undefined))
      throw refusal(path, "a part is text, { field }, or { value: true }; give one");
    linkFields(part, path);
  }),
);

/** A color fields give values: text, which surfaces read as CSS. */
const displayColor = written("a color");
/** A regular expression's text. */
const regex: Check = (v, path) => {
  string(v, path);
  without(regexProblem as (value: unknown) => string | undefined)(v, path);
};

const mapping = objectOf<ValueMapping>({
  value: matching("text or a finite number", (v) => isText(v) || Number.isFinite(v)),
  between: without(rangeProblem),
  regex,
  text: string,
  color: displayColor,
});
/** Mappings of values to text and colors: each by value, by a range, or by a regular expression. */
const valueMappings = listOf("a list of mappings", (v, at) => {
  object(v, at);
  if (["value", "between", "regex"].filter((key) => v[key] !== undefined).length !== 1)
    throw refusal(at, "a mapping matches by value, between, or regex; give one");
  if (v.text === undefined && v.color === undefined) throw refusal(at, "give text, color, or both");
  mapping(v, at);
});

const thresholdStep = objectOf<ThresholdStep>({ value: finite, color: displayColor }, [
  "value",
  "color",
]);
/** Thresholds: steps ascending by value, each with a color; a mode and a base color. */
const thresholds = objectOf<Thresholds>(
  {
    mode: oneOf("absolute", "percent"),
    base: displayColor,
    steps: (list, at) => {
      if (!Array.isArray(list) || list.length === 0)
        fail(at, "a list of steps, { value, color } each", list);
      for (const [i, step] of list.entries()) {
        thresholdStep(step, `${at}[${i}]`);
        const previous = list[i - 1]?.value;
        if (previous !== undefined && !(step.value > previous))
          throw refusal(
            `${at}[${i}].value`,
            `steps ascend; ${step.value} follows ${previous}; order the steps by value`,
          );
      }
    },
  },
  ["steps"],
);

const missingLook = objectOf<MissingDisplay>({ text: string, color: displayColor });
/** How missing values show: text, or text and a color. */
const missingDisplay = textOr((v, path) => {
  object(v, path);
  if (v.text === undefined && v.color === undefined)
    throw refusal(path, "give text, color, or both");
  missingLook(v, path);
});

/** A field display's settings, which `false` resets. */
const DISPLAY: ChecksOf<FieldDisplay> = {
  label: allowing(string, false),
  description: allowing(string, false),
  missing: allowing(missingDisplay, false),
  several: allowing(string, false),
  format: allowing(axisFormat(undefined), false),
  min: allowing(finite, false),
  max: allowing(finite, false),
  mappings: allowing(valueMappings, false),
  thresholds: allowing(thresholds, false),
  includeMissingCategory: boolean,
  expectMissing: boolean,
  link: allowing(
    objectOf<FieldLink>(
      {
        url: (url, at) => {
          if (typeof url !== "string") linkParts(url, at);
          const problem = urlProblem(url as string | readonly unknown[]);
          if (problem) throw refusal(at, problem);
        },
        text: linkParts,
      },
      ["url"],
    ),
    false,
  ),
};

/** Refuses a display giving bounds out of order. */
function bounded({ min, max }: FieldDisplay, path: string): void {
  if (typeof min === "number" && typeof max === "number" && !(min < max))
    throw refusal(`${path}.min`, `${min} is not below max ${max}; give min below max`);
}

const fieldKind = oneOf(...KINDS);
const fieldKinds = listOf("at least one kind", fieldKind, 1);
const matchedBy = objectOf({
  field: fields,
  regex,
  kind: (v, path) => (Array.isArray(v) ? fieldKinds : fieldKind)(v, path),
  table: string,
});
/** Which fields a rule applies to: a name, or names, a regular expression, kinds, and a table's name. */
const fieldMatch = textOr((v, path) => {
  object(v, path);
  if (Object.keys(v).length === 0)
    throw refusal(path, "{} matches every field; drop match for that");
  matchedBy(v, path);
});

const displaysByName = recordOf(
  (display, at) => {
    object(display, at);
    properties(display, at, DISPLAY);
    bounded(display as FieldDisplay, at);
  },
  (path, name) => `${path}${keyPath(name)}`,
);
const fieldRule = objectOf<FieldRuleSpec>({ match: fieldMatch, ...DISPLAY });
const fieldRules = listOf("a list of rules", (rule, at) => {
  object(rule, at);
  fieldRule(rule, at);
  bounded(rule as FieldDisplay, at);
  const { match } = rule as { match?: FieldRuleSpec["match"] };
  if (typeof match === "object" && match.kind !== undefined && match.field === undefined)
    delegating(at, () => checkKinds(rule, [match.kind!].flat() as DisplayedKind[], at));
});
/**
 * Field displays: by field name, or rules in order. A rule matching kinds
 * and naming no field refuses settings none of its kinds takes; what
 * needs the data (a named field's kind) is checked where charts read it.
 */
const fieldDisplays: Check = (v, path) => (Array.isArray(v) ? fieldRules : displaysByName)(v, path);

/** Tick marks: their direction and length. */
const tickMark = allowing(
  objectOf<TickMarkSpec>({ direction: oneOf("out", "in", "cross"), length: width }),
  false,
);

/**
 * Tick labels: rotation, overlap policy, row, priority, repeats, context, and ends
 * (a colorbar's are refused as its guide is compiled, with inside and gap).
 */
const tickLabels = allowing(
  objectOf<AxisLabelsSpec>({
    ends: oneOf("room", "hide"),
    rotation: numberOr(
      angle,
      objectOf({ candidates: listOf("a list of angles", angle, 1) }, ["candidates"]),
    ),
    overlap: oneOf("show", "hide", "stagger", "wrap"),
    row: numberThat("a row: 0, 1, 2, ...", fromZero),
    priority: finite,
    duplicates: oneOf("hide", "show"),
    context: boolean,
    inside: boolean,
    gap: width,
  }),
  false,
);

/**
 * Which panels share a scale: a name, the rows or columns of a layout
 * grid, or panels by id (checked against the layout as panels load).
 */
const scope = textOr(
  (v, path) => {
    if (!isRecord(v))
      fail(path, '"chart", "panel", "row", "column", { layout, by }, or { panels }', v);
    if ("panels" in v) return checkProperties(v, path, ["panels"], { panels: strings });
    checkProperties(v, path, ["layout", "by"], { layout: string, by: oneOf("row", "column") });
  },
  oneOf("chart", "panel", "row", "column"),
);
/** Where panels sharing a scale label it. */
const labelRepeat = oneOf("outer", "all");
/**
 * A y axis (`chart`, the chart's y or yRight, whose scale panels may share),
 * or a panel's or a 3D chart's axis.
 */
function anyAxis(spec: unknown, path: string, chart: boolean): void {
  object(spec, path);
  // Only the x axis has breaks: refuse them elsewhere rather than ignore them.
  if (spec.breaks !== undefined)
    fail(`${path}.breaks`, "breaks on the chart's x axis only", spec.breaks);
  if (spec.seams !== undefined)
    fail(`${path}.seams`, "seams on the chart's x axis only", spec.seams);
  // The chart's y takes its side (see `yAxis`); a subplot's axes are on the chart's sides.
  if (spec.place !== undefined)
    throw refusal(
      `${path}.place`,
      chart
        ? `${RIGHT_AXIS}; drop place`
        : `a panel's axes are on the chart's sides; give place on the chart's ${path.split(".").at(-1)}`,
    );
  if (chart)
    properties(spec, path, {
      ...axisChecks(spec),
      scope,
      repeat: labelRepeat,
    } satisfies ChecksOf<ChartAxisSpec>);
  else {
    if (spec.scope !== undefined)
      fail(`${path}.scope`, "scope on the chart's x, y, or yRight only", spec.scope);
    if (spec.repeat !== undefined)
      fail(`${path}.repeat`, "repeat on the chart's x, y, or yRight only", spec.repeat);
    // Titles of parts are the chart's axes' and guides'.
    if (Array.isArray(spec.title))
      throw refusal(
        `${path}.title`,
        "a panel's own axis title and a 3D chart's z title are text; give text, or the title of parts on the chart's axis",
      );
    properties(spec, path, {
      ...axisChecks(spec),
      title: string,
    } satisfies ChecksOf<PanelAxisSpec>);
  }
}

const axis: Check = (v, path) => anyAxis(v, path, false);
const chartAxis: Check = (v, path) => anyAxis(v, path, true);
/** The chart's y: a y axis, on the left or with `place` on the right. */
const yAxis: Check = (v, path) => {
  object(v, path);
  const { place, ...rest } = v;
  if (place !== undefined) AXIS_PLACES.y!(place, `${path}.place`);
  chartAxis(rest, path);
};

/**
 * The chart's value axes beyond y and yRight (`yAxes`): each a named
 * scale of numbers or times with its axis on a side, the name its own
 * (see guides/named-axes.ts).
 */
function namedYAxes(v: unknown, path: string, scales: unknown): void {
  if (!Array.isArray(v))
    fail(path, 'a list of value axes, such as [{ name: "rate", place: { side: "right" } }]', v);
  const before = new Map<string, [number, string]>();
  for (const [k, spec] of (v as unknown[]).entries()) {
    const at = `${path}[${k}]`;
    object(spec, at);
    // Bands are y's and yRight's: a named axis measures numbers or times.
    const { order: _, ...checks } = axisChecks(spec);
    checkProperties(spec, at, ["name", "place"], {
      ...checks,
      domain: positionDomain(spec.type, false),
      name: (name, at) => {
        if (typeof name !== "string" || name === "")
          fail(at, 'a name of text, such as "rate"', name);
        const problem = axisNameProblem(name, before, isRecord(scales) ? scales : undefined);
        if (problem) throw refusal(at, problem);
      },
      place: axisPlace(["left", "right"], "a value axis goes on the left or the right"),
      scope,
      repeat: labelRepeat,
    } satisfies ChecksOf<NamedYAxisSpec>);
    before.set(spec.name as string, [k, (spec.place as { side: string }).side]);
  }
}

/** A panel's own settings of the chart's `yAxes`, by name: a panel axis' each, but where it goes and whether panels share it. */
const panelYAxes: Check = (v, path) => {
  object(v, path);
  for (const [name, own] of Object.entries(v)) {
    const at = quoted(path, name);
    const k = declaredAxes.indexOf(name);
    if (k < 0) throw refusal(at, undeclaredProblem(name, declaredAxes), "unknown-reference");
    for (const key of CHART_KEYS)
      if (isRecord(own) && own[key] !== undefined)
        throw refusal(`${at}.${key}`, chartKeyProblem(key, k));
    axis(own, at);
  }
};

const seamSettings = allowing(objectOf({ minSpacing: positive }), true, false);
const xAxis: Check = (spec, path) => {
  object(spec, path);
  properties(spec, path, {
    ...axisChecks(spec),
    place: AXIS_PLACES.x!,
    scope,
    repeat: labelRepeat,
    // Whether any x scale is a time scale shows only once panels are planned.
    breaks: (v, at) => {
      checkBreaks(v, at);
      // Each break is of one kind, whose keys are the only ones it takes.
      for (const [i, rule] of (v as Record<string, unknown>[]).entries()) {
        const kind = ["weekdays", "hours", "dates"].find((key) => rule[key] !== undefined);
        properties(rule, `${at}[${i}]`, {}, kind ? [kind] : ["from", "to"]);
      }
    },
    seams: (v, at) => {
      seamSettings(v, at);
      if (v !== false && spec.breaks === undefined)
        fail(at, "time-axis breaks when seams are enabled", v);
    },
  } satisfies ChecksOf<XAxisSpec>);
};

const THEMES = ["light", "dark", "high-contrast", "high-contrast-dark", "auto"];

/** Space around a box: one number of pixels, or one per side. */
const insets = numberOr(width, objectOf({ top: width, right: width, bottom: width, left: width }));

const halo = allowing(
  objectOf(
    { color: string, width, opacity: fraction },
    ["color"],
    '"auto", false, or an object with a color',
  ),
  "auto",
  false,
);

const textBox = allowing(
  objectOf<TextBox>(
    { fill: string, stroke: string, strokeWidth: width, radius: width },
    ["fill"],
    "false or an object with fill",
  ),
  false,
);

const weight = numberThat(
  "a whole number from 1 to 1000, such as 400 or 600",
  (w) => Number.isInteger(w) && w >= 1 && w <= 1000,
);

/** A text style, its `verticalAlign` checked by `verticalAlign`. */
function textStyleOf(verticalAlign: Check): Check {
  return objectOf<LabelStyle>({
    font: string,
    fontSize: positive,
    fontWeight: weight,
    fontStyle: oneOf("normal", "italic"),
    color: string,
    opacity: fraction,
    lineHeight: positive,
    align: oneOf("start", "center", "end"),
    verticalAlign,
    halo,
    background: textBox,
    padding: insets,
  });
}

const ALIGNS = ["top", "middle", "bottom"];
const textStyle = textStyleOf(oneOf(...ALIGNS));
/** A mark's label's style, which places it by its baseline too. */
const labelStyle = textStyleOf(oneOf(...ALIGNS, "baseline"));

/** A style role's text, which every text inherits from: "baseline" is refused, with where it goes. */
function roleText(correction: string): Check {
  return textStyleOf((v, path) => {
    if (v === "baseline")
      throw refusal(path, `"baseline" places a mark's label by a point; ${correction}`);
    oneOf(...ALIGNS)(v, path);
  });
}
const roleStyle = roleText("give it in the label's style");

const strokeChecks = {
  stroke: string,
  strokeWidth: width,
  dash,
  opacity: fraction,
} satisfies ChecksOf<StrokeStyle>;
const strokeStyle = objectOf<StrokeStyle>(strokeChecks);
const calendarBorders = objectOf<CalendarBorders>(
  { every: oneOf("month", "quarter", "year"), ...strokeChecks },
  ["every"],
);

/** A fill and an outline. */
const paintChecks = {
  ...strokeChecks,
  fill: string,
  fillOpacity: fraction,
  strokeOpacity: fraction,
} satisfies ChecksOf<PaintStyle>;

/** The checks of each style role. */
const ROLES = {
  text: roleStyle,
  title: roleStyle,
  panelTitle: roleStyle,
  axisTitle: roleStyle,
  tickLabel: roleText('tick labels align "top", "middle", or "bottom" at their ticks'),
  legendLabel: roleStyle,
  legendTitle: roleStyle,
  plot: objectOf<PlotStyle>({ fill: string, stroke: string, strokeWidth: width }),
  grid: strokeStyle,
  axisLine: strokeStyle,
  tick: strokeStyle,
  crosshair: strokeStyle,
  inspectionOutline: strokeStyle,
  brush: objectOf<PaintStyle>(paintChecks),
  line: objectOf({ strokeWidth: positive }),
  bar: objectOf({ radius: width }),
  tooltip: objectOf({ fill: string, stroke: string }),
} satisfies ChecksOf<StyleRoles>;

/** Styles of `roles` only: a guide's or a panel's, which style what it draws. */
function rolesOf(...roles: readonly (keyof StyleRoles)[]): Check {
  return objectOf(Object.fromEntries(roles.map((role) => [role, ROLES[role]])));
}

const AXIS_ROLES = ["axisLine", "tick", "tickLabel", "axisTitle", "grid"] as const;
const axisStyle = rolesOf(...AXIS_ROLES);

const theme = textOr(
  objectOf<ThemeSpec>({
    extends: oneOf(...THEMES),
    tokens: objectOf<ThemeTokens>({
      background: string,
      text: string,
      muted: string,
      grid: string,
      axis: string,
      palette: colorList(1, "one color"),
      sequential: tokenRamp,
      diverging: tokenRamp,
      rise: string,
      fall: string,
    }),
    style: objectOf<StyleRoles>(ROLES),
  }),
  oneOf(...THEMES),
);

const sides = oneOf("top", "right", "bottom", "left");
const sidesListed = listOf('a list of sides, such as ["top", "bottom"]', sides);
/** Sides of a rectangle, each once, such as those of its outline that are drawn. */
const sideList: Check = (v, path) => {
  sidesListed(v, path);
  if (new Set(v as string[]).size !== (v as string[]).length) fail(path, "each side once", v);
};

/** Where something stands inside a plot: at a corner, or the middle of a side. */
const insideAt = oneOf(
  "top-left",
  "top",
  "top-right",
  "right",
  "bottom-right",
  "bottom",
  "bottom-left",
  "left",
);
const placeScope = { scope: oneOf("chart", "panel"), panel: string };
const insidePlace = objectOf<InsidePlace>({ inside: insideAt, inset: width, ...placeScope });
const sidePlace = objectOf<SidePlace>(
  { side: sides, align: oneOf("start", "center", "end"), offset: width, ...placeScope },
  ["side"],
);
/** Where a guide goes: on a side outside the plots, or inside a plot. */
const place: Check = (v, path) => {
  object(v, path);
  if (v.inside === undefined) return sidePlace(v, path);
  if (v.side !== undefined) fail(path, "side or inside, not both", v);
  insidePlace(v, path);
};

/** A chart's title: its text, or its text with its place and style. */
const title = textOr(
  objectOf<TitleSpec>(
    {
      text: string,
      maxLines: count,
      place: objectOf({ side: oneOf("top", "bottom") }, ["side"]),
      style: textStyle,
    },
    ["text"],
    "a string or an object with text",
  ),
);

/** A panel's or a legend's title: its text, or its text and style. */
const styledText = textOr(
  objectOf<PanelTitleSpec>(
    { text: string, style: textStyle },
    ["text"],
    "a string or an object with text",
  ),
);

const legend = allowing(
  (v, path) => {
    if (!isRecord(v)) fail(path, "true, false, or an object", v);
    properties(v, path, legendOptions(v, path) satisfies ChecksOf<LegendSpec>);
  },
  true,
  false,
);

/**
 * A scale a guide shows (a mark's, by its id and the channel, or one of
 * the chart's `scales` by name) or, where `whole`, a mark whole by its id.
 */
function reference(whole: boolean): Check {
  const checks = {
    mark: string,
    channel: oneOf("series", "color", "size", "symbol"),
    scale: string,
  } satisfies ChecksOf<LegendInclude>;
  return (v, path) => {
    object(v, path);
    const named = "scale" in v;
    if (named && ("mark" in v || "channel" in v))
      fail(path, "a mark's scale, { mark, channel }, or a scale's name, { scale }; not both", v);
    const required = named
      ? ["scale"]
      : whole && !("channel" in v)
        ? ["mark"]
        : ["mark", "channel"];
    checkProperties(v, path, required, checks);
  };
}
const scaleRef = reference(false);

/** The shapes points and markers take. */
const symbolName = oneOf(
  "circle",
  "square",
  "triangle",
  "diamond",
  "cross",
  "star",
  "wye",
  "triangle-down",
  "x",
);

/** A legend entry's swatch: a line, a box, a symbol, or several. */
const swatch: Check = formBy("type", {
  line: objectOf({ type: string, stroke: string, strokeWidth: width, dash, opacity: fraction }, [
    "stroke",
  ]),
  rect: objectOf({ type: string, fill: string, stroke: string, opacity: fraction }, ["fill"]),
  symbol: objectOf(
    {
      type: string,
      symbol: symbolName,
      fill: string,
      stroke: string,
      size: positive,
      opacity: fraction,
    },
    ["fill"],
  ),
  composite: objectOf(
    { type: string, parts: listOf("a list of swatches", (part, at) => swatch(part, at), 1) },
    ["parts"],
  ),
});

const markSample = objectOf({ mark: string }, ["mark"]);
/** The values a scale's target names, pairs by their parts. */
const scaleValues = listOf(
  "an array of values",
  recordOr(seriesPair, matching("a string, null, or a pair { field, value }", isCategory)),
);
/** What an entry stands for: a mark, or its rows of some values, or a scale's values. */
const legendTarget: Check = (v, path) => {
  object(v, path);
  const scaled = "scale" in v;
  if (scaled && ("mark" in v || "field" in v))
    fail(
      path,
      "a mark's rows, { mark, field, values }, or a scale's, { scale, values }; not both",
      v,
    );
  const keys = scaled
    ? ["scale", "values"]
    : "field" in v || "values" in v
      ? ["mark", "field", "values"]
      : ["mark"];
  checkProperties(v, path, keys, {
    mark: string,
    field,
    values: scaled ? scaleValues : stringsOrNull,
    scale: string,
  } satisfies ChecksOf<LegendTarget>);
};

/** A legend entry of your own. */
const legendEntry: Check = (v, path) => {
  object(v, path);
  checkProperties(v, path, ["key", "label"], {
    key: string,
    label: string,
    swatch,
    sample: (s, at) => {
      markSample(s, at);
      if (v.swatch !== undefined) fail(at, "a swatch or a sample, not both", s);
    },
    targets: listOf("a list of targets, such as { mark }", legendTarget),
  } satisfies ChecksOf<LegendEntrySpec>);
};

/** What a legend includes or excludes: scales and marks. */
const references = listOf("a list of scales or marks, such as { mark, channel }", reference(true));

/** The checks of a legend's layout options, as the short form and legend guides take them. */
function legendOptions(spec: Record<string, unknown>, path: string) {
  if (spec.columns !== undefined && spec.rows !== undefined)
    fail(`${path}.rows`, "columns or rows, not both", spec.rows);
  const inside = isRecord(spec.place) && "inside" in spec.place;
  return {
    place,
    columns: count,
    rows: count,
    order: oneOf("row", "column"),
    title: styledText,
    include: references,
    exclude: references,
    entries: (v: unknown, at: string) => {
      const keys = new Set<unknown>();
      listOf("a list of entries", (entry, where) => {
        legendEntry(entry, where);
        const { key } = entry as LegendEntrySpec;
        if (keys.has(key)) fail(`${where}.key`, "a key no other entry has", key);
        keys.add(key);
      })(v, at);
    },
    swatches: oneOf("mark"),
    room: (v: unknown, at: string) => {
      if (inside) throw refusal(at, "a legend inside a plot takes no room; place it on a side");
      room(v, at);
    },
    maxShare: (v: unknown, at: string) => {
      if (typeof v !== "number" || !(v > 0 && v <= 1))
        throw refusal(
          at,
          "expected a finite number greater than 0 and at most 1; give a share such as 1 / 3",
        );
      if (spec.room !== undefined)
        throw refusal(at, "cannot be combined with room; drop room or maxShare");
      if (
        spec.panel !== undefined ||
        inside ||
        (isRecord(spec.place) && spec.place.scope === "panel")
      )
        throw refusal(
          at,
          "a limit applies to a legend beside the whole chart; drop maxShare, or place the legend beside the chart",
        );
    },
    style: rolesOf("legendLabel", "legendTitle", "tickLabel"),
    action: allowing(oneOf("hide", "select"), false),
  };
}

const colorbar = objectOf<ColorbarSpec>({
  type: string,
  id: string,
  scale: scaleRef,
  place,
  title: styledText,
  ticks: ticks("linear"),
  format: axisFormat("linear"),
  tick: tickMark,
  labels: tickLabels,
  layers: tickLayers("linear"),
  length: positive,
  thickness: positive,
  show: boolean,
  style: rolesOf("tick", "tickLabel", "legendTitle"),
});

/**
 * The chart's guides: axes, legends, and colorbars, each with an id no
 * other has; axes of x go above or below the plots, of y beside them.
 * `typeOf` gives the type the chart declares for a scale, and with it
 * whether the scale is a value axis of `yAxes`.
 */
function guideList(typeOf: (scale: string) => [type: unknown, named?: boolean]): Check {
  return (v, path) => {
    const ids = new Set<unknown>();
    listOf("a list of guides", (guide, at) => {
      object(guide, at);
      if (guide.id !== undefined) {
        if (ids.has(guide.id)) fail(`${at}.id`, "an id no other guide has", guide.id);
        ids.add(guide.id);
      }
      // A scale is looked up by its name only (`axisGuide` refuses others).
      if (guide.type === "axis")
        axisGuide(guide, at, ...(typeof guide.scale === "string" ? typeOf(guide.scale) : []));
      else if (guide.type === "legend")
        properties(guide, at, {
          ...legendOptions(guide, at),
          type: string,
          id: string,
          panel: string,
          show: boolean,
        } satisfies ChecksOf<LegendGuideSpec>);
      else if (guide.type === "colorbar") {
        if ("room" in guide)
          throw refusal(`${at}.room`, "colorbars take their own room; drop room");
        colorbar(guide, at);
      } else fail(`${at}.type`, '"axis", "legend", or "colorbar"', guide.type);
    })(v, path);
  };
}

/** The types of position scales. */
const POSITION_TYPES: readonly unknown[] = ["linear", "log", "time"];
const onSide = objectOf({ side: sides }, ["side"]);

/** An axis guide: its scale, side, ticks and their layers, and look. */
function axisGuide(
  guide: Record<string, unknown>,
  path: string,
  type?: unknown,
  named?: boolean,
): void {
  required(guide, path, ["scale"], Object.keys(guide));
  const scale = guide.scale;
  // A position scale of the chart's own, which has no side of its own; a
  // value axis of `yAxes` has its declared one.
  const own = !named && !["x", "y", "yRight"].includes(scale as string);
  if (own && typeof scale === "string" && POSITION_TYPES.includes(type))
    required(guide, path, ["place"], Object.keys(guide));
  checkProperties(guide, path, ["scale"], {
    type: string,
    id: string,
    scale: matching(
      '"x", "y", "yRight", a value axis of yAxes, or a position scale of the chart\'s scales',
      // A name, before the scale it names is looked up.
      (v) => isText(v) && !(own && !POSITION_TYPES.includes(type)),
    ),
    place: own ? onSide : AXIS_PLACES[named ? "y" : (scale as string)]!,
    title: axisTitle,
    ticks: ticks(type),
    format: axisFormat(type),
    tick: tickMark,
    labels: tickLabels,
    line: boolean,
    grid,
    layers: tickLayers(type),
    show: boolean,
    repeat: labelRepeat,
    room,
    style: axisStyle,
  } satisfies ChecksOf<AxisGuideSpec>);
}

/** A row or column of a layout grid: a weight, a weight with a least size, or pixels. */
const track = numberOr(positive, (v, path) => {
  if (!isRecord(v)) fail(path, "a weight, { weight, min }, or { px }", v);
  if ("px" in v) return checkProperties(v, path, ["px"], { px: positive });
  checkProperties(v, path, ["weight"], { weight: positive, min: width });
});
const tracks = listOf("a list of tracks", track, 1);
const insetSize: Check = (v, path) => {
  if (!isRecord(v)) fail(path, "{ fraction } or { px }", v);
  if ("px" in v) return checkProperties(v, path, ["px"], { px: positive });
  checkProperties(v, path, ["fraction"], {
    fraction: numberThat("a fraction above 0, at most 1", (f) => f > 0 && f <= 1),
  });
};
/** A place across a plot or the chart: a fraction of it, or pixels. */
const insetCoordinate: Check = (v, path) => {
  if (!isRecord(v) || !("fraction" in v || "px" in v))
    fail(path, "{ fraction } or { px }, of the plot or the chart", v);
  const unit = "px" in v ? "px" : "fraction";
  checkProperties(v, path, [unit], {
    [unit]: finite,
    frame: oneOf("plot", "chart"),
    offset: finite,
  });
};
const insetInside = objectOf({ inside: insideAt, inset: width }, ["inside"]);
const insetAnchored = objectOf(
  {
    at: objectOf({ x: insetCoordinate, y: insetCoordinate }, ["x", "y"]),
    anchor: oneOf("top-left", "top-right", "bottom-left", "bottom-right", "center"),
  },
  ["at"],
);
/** Where an inset goes: inside its parent's plot, or with an anchor at a position of fractions or pixels. */
const insetPlace: Check = (v, path) =>
  (isRecord(v) && v.inside !== undefined ? insetInside : insetAnchored)(v, path);
const insetList: Check = listOf(
  "a list of insets",
  objectOf<InsetSpec>(
    {
      panel: string,
      place: insetPlace,
      width: insetSize,
      height: insetSize,
      indicator: allowing(
        objectOf<InsetIndicatorSpec>({ connectors: boolean, style: strokeStyle }),
        true,
        false,
      ),
      insets: (v, path) => insetList(v, path),
    },
    ["panel"],
  ),
);

/** Pixels between rows and between columns: one for both, or each its own. */
const layoutGap = numberOr(width, objectOf({ row: width, column: width }));
/** A layout: a grid of cells, or one panel with its insets. */
const layoutNode: Check = formBy("type", {
  grid: objectOf<GridLayoutSpec>({
    type: string,
    id: string,
    rows: tracks,
    columns: tracks,
    cells: listOf(
      "a list of cells",
      objectOf<LayoutCellSpec>(
        {
          row: wholeFromZero,
          column: wholeFromZero,
          rowSpan: count,
          columnSpan: count,
          content: (v, path) => layoutNode(v, path),
        },
        ["row", "column", "content"],
      ),
    ),
    gap: layoutGap,
  }),
  panel: objectOf<PanelLayoutSpec>({ type: string, panel: string, insets: insetList }, ["panel"]),
});

/** An axis' or colorbar's tick layers on a scale of `type`, each with an id of its own. */
function tickLayers(type: unknown): Check {
  const layer = objectOf<AxisLayerSpec>(
    {
      id: string,
      ticks: ticks(type),
      format: axisFormat(type),
      tick: tickMark,
      labels: tickLabels,
      style: rolesOf("tick", "tickLabel"),
    },
    ["id"],
  );
  return (v, path) => {
    const ids = new Set<unknown>(["major"]);
    listOf("a list of tick layers", (item, at) => {
      layer(item, at);
      const { id } = item as { id: unknown };
      if (ids.has(id))
        fail(
          `${at}.id`,
          id === "major" ? 'a name other than "major", the own ticks' : "a name no other layer has",
          id,
        );
      ids.add(id);
    })(v, path);
  };
}

/** A position scale's settings in `scales`. */
const scaleSettings: Check = (spec, path) => {
  object(spec, path);
  properties(spec, path, {
    type: axisType,
    domain: positionDomain(spec.type),
    order: bandOrder(spec),
    nice: boolean,
    zero: boolean,
    scope,
    padding,
    tooltipFormat: axisFormat(spec.type),
  } satisfies ChecksOf<ScaleSpec>);
};

const channelSettings = objectOf<ChannelScaleSpec>({
  type: string,
  domain: (d, p) => {
    numbers(d, p);
    if ((d as unknown[]).length !== 2 || (d as number[])[0] === (d as number[])[1])
      fail(p, "two different numbers", d);
  },
  range: (r, p) => {
    if (!Array.isArray(r)) fail(p, "two numbers, or two or more colors", r);
    if (typeof r[0] === "number") {
      numbers(r, p);
      if (r.length !== 2) fail(p, "two numbers", r);
    } else {
      strings(r, p);
      if (r.length < 2) fail(p, "two or more colors", r);
    }
  },
  clamp: boolean,
});
/**
 * A channel scale in `scales`: a continuous map of numbers onto widths,
 * opacities, sizes, or colors (`range`), as the feature compiler checks
 * it (`channelScaleProblem`), which also checks each reader's outputs.
 */
const channelScale: Check = (v, path) => {
  oneOf("linear", "log", "sqrt")((v as { type?: unknown }).type, `${path}.type`);
  channelSettings(v, path);
};

/** Categories in order: text, and null for the missing category's place (see `includeMissingCategory`). */
const categories = listOf("an array of categories", matching("text, or null", isCategory));

/** What a scale of categories gives one: a color, a shape, a dash, or a number. */
const ordinalOutput: Check = (v, path) => {
  if (Array.isArray(v)) numbers(v, path);
  else if (typeof v !== "string" && typeof v !== "number")
    fail(path, "a color, a shape, a dash, or a number", v);
};
const outputsByName = recordOf(ordinalOutput, (path, name) => `${path}.${JSON.stringify(name)}`);
/** Outputs as entries, which name pairs by their parts, as a record's keys cannot. */
const outputEntries: Check = (v, path) => {
  const seen = new Map<string, number>();
  for (const [i, entry] of (v as unknown[]).entries()) {
    const at = `${path}[${i}]`;
    if (!Array.isArray(entry) || entry.length !== 2)
      fail(at, 'a [value, output] entry, such as ["North", "#4269ad"]', entry);
    const [value, given] = entry as [unknown, unknown];
    if (value === null)
      throw refusal(
        `${at}[0]`,
        "null names no category; place the missing category with null in domain, or give its field's display a missing color",
      );
    recordOr(seriesPair, matching("a category, or a pair { field, value }", isText))(
      value,
      `${at}[0]`,
    );
    ordinalOutput(given, `${at}[1]`);
    const key = ordinalKey(value as OrdinalValue);
    const first = seen.get(key);
    if (first !== undefined)
      throw refusal(
        `${at}[0]`,
        `this value already has an output at map[${first}]; give it one output`,
      );
    seen.set(key, i);
  }
};
const ordinalSettings = objectOf<OrdinalScaleSpec>({
  type: string,
  scope: oneOf("chart", "panel"),
  domain: listOf(
    "an array of categories",
    recordOr(seriesPair, matching("text, null, or a pair { field, value }", isCategory)),
  ),
  map: (m, at) => (Array.isArray(m) ? outputEntries : outputsByName)(m, at),
  unknown: ordinalOutput,
});

/**
 * A scale of the chart's own: of categories ("ordinal"), of values that
 * are their own outputs ("identity"), of positions, its `type` given, or
 * for a channel other than position (with a `range`).
 */
const namedScale: Check = (v, path) => {
  object(v, path);
  if ("range" in v) return channelScale(v, path);
  const { type } = v;
  if (type === "sqrt")
    throw refusal(
      `${path}.range`,
      'required, as a "sqrt" scale maps numbers onto a channel; give range, its outputs at the domain\'s ends',
    );
  if (type === "identity")
    return properties(v, path, { type: string } satisfies ChecksOf<IdentityScaleSpec>);
  if (type === "linear" || type === "log" || type === "time") return scaleSettings(v, path);
  if (type !== "ordinal" && (type !== undefined || !("map" in v)))
    fail(
      `${path}.type`,
      '"ordinal" (or a map), "identity", a position scale\'s "linear", "log", or "time", or with a range a channel scale\'s "linear", "log", or "sqrt"',
      type,
    );
  ordinalSettings(v, path);
};

/** A part of a tree's labels or tooltips, as `part` checks it, which may give the `level` of its nodes. */
const atLevel =
  (part: Check): Check =>
  (v, path) => {
    if (!isRecord(v) || !("level" in v)) return part(v, path);
    const { level, ...rest } = v;
    if (level !== undefined) wholeFromZero(level, `${path}.level`);
    part(rest, path);
  };

/** A tree's labels: true, false, or what they say and how, with the placement its kind takes. */
function treeLabels(placement: Record<string, Check>): Check {
  return allowing(
    (l, path) => {
      object(l, path);
      if (l.overlap !== undefined)
        throw refusal(`${path}.overlap`, "names show where they fit; drop overlap");
      properties(l, path, { ...placement, content: treeContent, style: textStyle });
      for (const [i, part] of (Array.isArray(l.content) ? l.content : []).entries()) {
        if (isRecord(part) && "series" in part)
          throw refusal(
            `${path}.content[${i}]`,
            "names a series, and tree items are none; give text, a field, or the value",
          );
        if (isRecord(part) && "label" in part)
          throw refusal(
            `${path}.content[${i}]`,
            "tree items' names are their fields' values; give text, a field, or the value",
          );
      }
    },
    true,
    false,
  );
}

/** Properties `mark` checks for every mark. */
type CommonKey = "type" | "data" | "id" | "description";

/** Placement properties of the marks whose specs have them. */
const repeat = oneOf("repeat");
/** What a mark's drawing is cut to. */
const clip = matching('"plot", "chart", or false', (v) =>
  ["plot", "chart", false].includes(v as string),
);
/** A mark's look where a selection holds it, or does not (`selected`, `unselected`). */
const look = objectOf<Look>({ ...paintChecks, radius: positive });
/** Where any mark placed in panels draws. */
const drawnIn = {
  facet: repeat,
  panel: string,
  clip,
  zIndex: finite,
  pick: boolean,
  inspect: boolean,
};
/**
 * Where a mark on axes draws. Heatmaps, contours, and 2D histograms take
 * `axis` here though their specs leave it out, so that their marks refuse
 * the right axis with why. It is checked with the chart's `yAxes` before
 * the rest (see `mark`).
 */
const placement = { axis: unchecked, ...drawnIn };
/** Looks of marks drawing rows, items, and series a selection holds (annotations draw none). */
const looks = { selected: look, unselected: look, partial: look };
/**
 * A 3D mark's `zIndex`, which its spec leaves out: read, so that its mark
 * refuses any but 0 with why (checkDepthOrder).
 */
const depthOrder = { zIndex: finite };
/** A mark's `legend`: only `false`, which leaves it out of the legends. */
const legended = matching("false, which leaves the mark out of the legends", (v) => v === false);

/** A total's format: a number format. */
const totalFormat: Check = (f, at) => {
  axisFormat(undefined)(f, at);
  const form = formOf(f as object, at);
  if (form === "time" || (form === "intl" && !intlWrites(f as object, "number")))
    throw refusal(at, "totals are numbers; give a number format");
};

/** The fields a tooltip shows, by name or with a label and format. */
const tooltipFields = listOf(
  "an array of fields",
  textOr(
    objectOf(
      { field, label: string, format: axisFormat(undefined) },
      ["field"],
      "a field name or an object",
    ),
  ),
);

/** Refuses a mark's `heading: false` at `path`. */
function noHeading(path: string): never {
  throw refusal(
    path,
    "no heading is the chart's choice; give heading: false to the chart's tooltip",
  );
}

/**
 * What a mark's tooltips show of its rows: fields, by name or with a label
 * and format, a row of parts in place of each point's name and value, and
 * parts heading a tooltip of one of its points; trees' parts take
 * `{ path: true }` and a `level` too (`tree`), and series marks' tooltips a reading's
 * `total` (`totals`).
 */
function tooltipOf(tree: boolean, totals: boolean): Check {
  const pathPart = objectOf({ path: yes, separator: string, style: partStyle });
  const part: Check = (part, at) => {
    if (!isRecord(part) || !("path" in part)) return labelPart(part, at);
    if (!tree)
      throw refusal(
        `${at}.path`,
        "only treemaps', sunbursts', and trees' nodes have levels; give { series: true } or { field }",
      );
    pathPart(part, at);
  };
  const parts = listOf(LABEL_PARTS, tree ? atLevel(part) : part, 1);
  const total = allowing(
    objectOf({ label: string, format: totalFormat }, [], "true, or { label, format }"),
    true,
  );
  return objectOf({
    content: parts,
    heading: (h, at) => {
      if (h === false) noHeading(at);
      parts(h, at);
    },
    total: (t, at) => {
      if (!totals)
        throw refusal(
          at,
          "only lines, filled areas, bars, and points total their points; drop total",
        );
      total(t, at);
    },
    fields: tooltipFields,
  });
}

/** A coordinate's share of a frame, or its pixels: a number, or a number field's `{ field }`. */
const amount = recordOr(objectOf({ field }, ["field"]), finite);

const coordinateSettings = objectOf({
  data: matching("a number or a category's value", (d) => isText(d) || Number.isFinite(d)),
  field,
  fraction: amount,
  px: amount,
  scale: string,
  frame: oneOf("plot", "chart"),
  offset: finite,
});
/**
 * A coordinate: a value on a scale, a field, a fraction of a frame, or
 * pixels (each a constant or a field's), with an offset.
 */
const coordinate: Check = (v, path) => {
  object(v, path);
  const kind = ["data", "field", "fraction", "px"].filter((key) => key in v);
  if (kind.length !== 1)
    fail(path, "one of { data }, { field }, { fraction }, or { px }, with an offset", v);
  coordinateSettings(v, path);
  const scaled = kind[0] === "data" || kind[0] === "field";
  if (scaled && "frame" in v) fail(`${path}.frame`, "absent for values on a scale", v.frame);
  if (!scaled && "scale" in v) fail(`${path}.scale`, "absent for fractions and pixels", v.scale);
};

/** A layout item's names from the top (none for a tree's "All"): category values, or a category field's `{ field }`. */
const itemNames = listOf(
  'a list of names from the top, such as ["Europe", { field: "country" }]',
  textOr(objectOf({ field }, ["field"], "a name, or { field }")),
);

/** A place on a layout item's box along an axis: its start, middle, or end, with an offset. */
const itemCoordinate = objectOf<ItemCoordinate>(
  {
    // The mark's id and the item's names.
    item: objectOf<ItemRef>({ mark: string, item: itemNames }, ["mark", "item"]),
    at: oneOf("start", "center", "end"),
    offset: finite,
  },
  ["item"],
);

/** A coordinate, or a place on a layout item's box. */
const annotationCoordinate: Check = (v, path) =>
  (isRecord(v) && "item" in v ? itemCoordinate : coordinate)(v, path);

/** An annotation's place along an axis: a value, a field's name, a coordinate, or a place on an item. */
const annotationPlace = recordOr(annotationCoordinate, position);

/** A place at each step of a field's thresholds: the field, and the table whose field it is. */
const thresholdPlace = objectOf<ThresholdPlace>({ thresholds: field, table: string }, [
  "thresholds",
]);

/** A rule's place: an annotation's, or at a field's thresholds. */
const rulePlace: Check = (v, path) =>
  (isRecord(v) && "thresholds" in v ? thresholdPlace : annotationPlace)(v, path);

/** Text following a layout item: the mark, the item's names, an anchor of its box, and an offset. */
const itemAnchor = objectOf<ItemAnchor>(
  {
    mark: string,
    item: itemNames,
    at: oneOf(
      "top-left",
      "top",
      "top-right",
      "left",
      "center",
      "right",
      "bottom-left",
      "bottom",
      "bottom-right",
    ),
    offset: objectOf({ x: finite, y: finite }),
  },
  ["mark", "item", "at"],
);

/** What a label's place holds: along what it labels, outside the plot or not, its offset. */
const PLACE = {
  attachment: oneOf("start", "center", "end"),
  side: oneOf("top", "right", "bottom", "left"),
  outside: boolean,
  reserve: boolean,
  offset: finite,
} satisfies ChecksOf<LabelPlaceSpec>;

/** Where a label goes beside what it labels. */
const labelPlace = objectOf<LabelPlaceSpec>(PLACE);

/** Refuses a `room` of labels that keep none: outside the plot with `reserve: false`, or inside it. */
function trackRoom(place: Record<string, unknown>, at: string): void {
  if (place.room === undefined) return;
  if (place.reserve === false)
    throw refusal(`${at}.room`, "labels that keep no room take none; drop room, or reserve");
  if (place.outside !== true)
    throw refusal(`${at}.room`, "labels inside the plot take no room; place them outside");
}

/** Where a label of a side track goes (series labels, rules'): as `labelPlace`, with a room outside the plot. */
const trackLabelPlace: Check = (p, at) => {
  object(p, at);
  trackRoom(p, at);
  properties(p, at, { ...PLACE, room } satisfies ChecksOf<TrackLabelPlaceSpec>);
};

/** What a label's block has once, which its parts' styles leave to it. */
const PART_BLOCK = [
  "halo",
  "background",
  "padding",
  "align",
  "verticalAlign",
  "lineHeight",
  "font",
];

/** A part's look over its label's: the block's halo, box, and alignment are refused. */
const partStyle: Check = (style, path) => {
  object(style, path);
  for (const key of PART_BLOCK)
    if (key in style)
      throw refusal(
        path,
        `${key} is the label's; give it in ${path.replace(/\.content\[\d+\]\.style$/, "")}.style`,
      );
  properties(style, path, {
    fontSize: positive,
    fontWeight: weight,
    fontStyle: oneOf("normal", "italic"),
    color: string,
    opacity: fraction,
  } satisfies ChecksOf<PartStyle>);
};

/** A part of a label's text: literal text, a field's value, the series' name, the value, or a field's label. */
const labelPart = textOr((part, path) => {
  object(part, path);
  if (["field", "series", "value", "label"].filter((key) => key in part).length !== 1)
    fail(path, "text, { field }, { series: true }, { value: true }, or { label }", part);
  properties(part, path, {
    field,
    series: yes,
    value: yes,
    label: field,
    format: axisFormat(undefined),
    style: partStyle,
  } satisfies ChecksOf<Exclude<LabelPart, string>>);
  if (("series" in part || "label" in part) && "format" in part)
    fail(
      `${path}.format`,
      `no format: ${"series" in part ? "a series' name" : "a field's label"} is written as it is`,
      part.format,
    );
});

/** What a label's text made of parts is. */
const LABEL_PARTS = 'a list of parts, such as ["Peak: ", { value: true }]';
/** A label's text made of parts, at least one. */
const labelContent = listOf(LABEL_PARTS, labelPart, 1);
/** A tree's labels' text, whose parts may be of one level. */
const treeContent = listOf(LABEL_PARTS, atLevel(labelPart), 1);
const tooltip = tooltipOf(false, false);
const seriesTooltip = tooltipOf(false, true);

/**
 * The tooltip of a mark's nodes: parts, numbers worked out for the node
 * (`measures`) among them, and where it has a table of nodes, its `fields`.
 */
function nodeTooltip(measures: readonly string[], fields?: Check): Check {
  const measurePart = objectOf({
    measure: oneOf(...measures),
    format: axisFormat(undefined),
    style: partStyle,
  });
  const parts = listOf(
    LABEL_PARTS,
    (part, at) => {
      if (isRecord(part) && "measure" in part) return measurePart(part, at);
      labelPart(part, at);
      if (!fields && isRecord(part) && ("field" in part || "label" in part))
        throw refusal(`${at}.${"field" in part ? "field" : "label"}`, SANKEY_NODES);
    },
    1,
  );
  return objectOf({ content: parts, heading: parts, ...(fields && { fields }) });
}

/**
 * The tooltip of marks of `type`, whose items summarize rows and have
 * `measures`: parts, measures among them. Which fields parts read is
 * checked where the mark is made, which knows what its items group by.
 */
function summaryTooltip(type: MarkSpec["type"], measures: readonly string[]): Check {
  const measurePart = objectOf({
    measure: string,
    format: axisFormat(undefined),
    style: partStyle,
  });
  const parts = listOf(LABEL_PARTS, (part, at) =>
    (isRecord(part) && "measure" in part ? measurePart : labelPart)(part, at),
  );
  const shape = objectOf({ content: parts, heading: parts });
  return (v, path) => {
    object(v, path);
    if (v.heading === false) noHeading(`${path}.heading`);
    summaryInput({ type, tooltip: v }, measures, undefined, false, inSpec(path));
    shape(v, path);
  };
}

const namePart = objectOf<Exclude<NamePart, string>>({
  series: yes,
  field,
  label: field,
  seriesPart: oneOf("field", "series"),
});
/**
 * A series mark's name: text, or parts: literal text, `{ series: true }`,
 * a field's value (`{ field }`), or a field's label (`{ label }`). Which
 * fields a name reads is checked where charts draw it.
 */
const seriesName = textOr(
  listOf(
    'text, or a list of parts, such as [{ series: true }, " p99"]',
    textOr((part, at) => {
      object(part, at);
      const keys = Object.keys(part);
      if ("value" in part)
        throw refusal(
          at,
          "a series' name has no value; use { series: true }, { field }, or { label }",
        );
      for (const look of ["style", "format"])
        if (keys.includes(look))
          throw refusal(
            `${at}.${look}`,
            `a name is written in the legend's and tooltip's look; drop ${look}`,
          );
      if (keys.length !== 1 || !["series", "field", "label", "seriesPart"].includes(keys[0]!))
        fail(at, "text, { series: true }, { field }, { label }, or { seriesPart }", part);
      namePart(part, at);
    }),
    1,
  ),
);

const pairName = objectOf<PairName>({ field, value: categoryName, name: string }, [
  "field",
  "value",
  "name",
]);
/**
 * Pairs' names of their own: each pair by its parts, once. Which value
 * fields a mark has is checked where charts draw it.
 */
const pairNames: Check = (v, path) => {
  const seen = new Map<string, string>();
  listOf(
    'a list of names, such as [{ field: "cost", value: "South", name: "Southern costs" }]',
    (named, at) => {
      pairName(named, at);
      const key = ordinalKey(named as SeriesPair);
      const first = seen.get(key);
      if (first !== undefined)
        throw refusal(at, `this pair already has a name at pairNames${first}; give it one name`);
      seen.set(key, at.slice(path.length));
    },
  )(v, path);
};

/** An axis' title: text, or text and fields' labels (`{ label }`). */
const axisTitle = textOr(
  listOf(
    'text, or a list of parts, such as [{ label: "p99" }, " (ms)"]',
    textOr(objectOf<Exclude<TitlePart, string>>({ label: field }, ["label"])),
    1,
  ),
);

/** Text written with `content` has a format for each part, and none of its own. */
function contentAlone(l: Record<string, unknown>, path: string): void {
  if ("content" in l && "format" in l)
    fail(`${path}.format`, "no format beside content: give each part its own", l.format);
}

/** Where text following a series puts its label: outside the plot or not, and its offset. */
const textLabelPlace: Check = (place, at) => {
  object(place, at);
  for (const option of ["attachment", "side"])
    if (place[option] !== undefined)
      throw refusal(
        `${at}.${option}`,
        `text is drawn at its place, or at from.at on its series; drop ${option}`,
      );
  trackRoom(place, at);
  properties(place, at, {
    outside: boolean,
    reserve: boolean,
    offset: finite,
    room,
  } satisfies ChecksOf<NonNullable<TextLabelSpec["place"]>>);
};

/** What a label does where it would cover another: "show", "hide", or "move". */
const labelOverlap: Check = (v, path) => {
  if (v === "stagger" || v === "wrap")
    throw refusal(path, `"${v}" is for tick labels; use "show", "hide", or "move"`);
  oneOf("show", "hide", "move")(v, path);
};

/** A leader from a moved label to what it labels: true, false, or its look. */
const labelLeader = allowing(strokeStyle, true, false);

/** Leaders join labels that move to what they label: refused for others ("show" by default). */
function movesWithLeader(l: Record<string, unknown>, path: string, fallback: string): void {
  const overlap = (l.overlap as string | undefined) ?? fallback;
  if (l.leader !== undefined && l.leader !== false && overlap !== "move")
    throw refusal(
      `${path}.leader`,
      `labels that ${overlap} are drawn at their place and draw none; use overlap "move"`,
    );
}

/**
 * A label: its text, or a label object (text, field, or content; format,
 * style, place; how it keeps apart, "show" or `overlap` by default).
 */
function labelOf(place: Check, overlap = "show"): Check {
  const settings = objectOf<LabelSpec>({
    text: string,
    field,
    content: labelContent,
    format: axisFormat(undefined),
    style: labelStyle,
    place,
    overlap: labelOverlap,
    overlapGroup: groupName,
    leader: labelLeader,
    priority: finite,
  });
  return textOr((l, path) => {
    object(l, path);
    if (["text", "field", "content"].filter((key) => key in l).length !== 1)
      fail(path, "a label with one of text, field, and content", l);
    contentAlone(l, path);
    settings(l, path);
    movesWithLeader(l, path, overlap);
  });
}

const label = labelOf(labelPlace);
/** A rule's label: its place a track's. */
const ruleLabel = labelOf(trackLabelPlace);

const movingLabel = labelOf(textLabelPlace, "move");
/** Text following a series: placed with series labels, which move by default and meet across marks. */
const followingLabel: Check = (v, path) => {
  if (isRecord(v) && "overlapGroup" in v)
    throw refusal(
      `${path}.overlapGroup`,
      "series labels already keep apart across marks; drop overlapGroup",
    );
  movingLabel(v, path);
};

/** A region's label: leaders and rooms are refused, as its labels slide along their side. */
const regionLabel: Check = (v, path) => {
  if (isRecord(v) && "leader" in v)
    throw refusal(
      `${path}.leader`,
      "region labels slide along their side and draw none; drop leader",
    );
  if (isRecord(v) && isRecord(v.place) && v.place.room !== undefined)
    throw refusal(`${path}.place.room`, REGION_ROOM);
  label(v, path);
};

/** Which point of a series a label follows. */
const labelAt = oneOf("first", "last", "visible-start", "visible-end", "view-start", "view-end");
/** The edge of a band (`y1` and `y2`, or `x1` and `x2`) labels follow. */
const bandEdge = oneOf("y1", "y2", "x1", "x2");

/** Labels following each series of a line, or with `edge`, of an area's band. */
function seriesLabels(band: boolean): Check {
  return (spec, path) => {
    object(spec, path);
    if (!band && "edge" in spec)
      fail(`${path}.edge`, "no edge: a line's labels follow the line", spec.edge);
    if (spec.overlapGroup !== undefined)
      throw refusal(
        `${path}.overlapGroup`,
        "series labels already keep apart across marks; drop overlapGroup",
      );
    checkProperties(spec, path, ["at"], {
      at: labelAt,
      content: labelContent,
      edge: bandEdge,
      place: trackLabelPlace,
      style: labelStyle,
      overlap: labelOverlap,
      leader: labelLeader,
      priority: finite,
    } satisfies ChecksOf<AreaLabelsSpec>);
    movesWithLeader(spec, path, "move");
  };
}

/** A place on another mark's series: its id, where along each series, and a band's edge. */
const markAnchor = objectOf<MarkAnchorSpec>({ mark: string, at: labelAt, edge: bandEdge }, [
  "mark",
  "at",
]);

/**
 * A coordinate a mark of rows places each row by: a field's, or a number
 * field's share or pixels. One place for every row is a rule's or text's.
 */
const rowCoordinate: Check = (c, path) => {
  object(c, path);
  coordinate(c, path);
  if ("data" in c)
    fail(
      path,
      "{ field }, { fraction: { field } }, or { px: { field } }: each row is placed by its own value",
      c,
    );
  for (const key of ["fraction", "px"])
    if (key in c && !isRecord(c[key]))
      fail(`${path}.${key}`, "{ field }: each row is placed by its own value", c[key]);
};

/** A mark's place for each row along an axis: a field's name, or a coordinate a field gives. */
const rowPosition = recordOr(rowCoordinate, field);
/** As `rowPosition`, or several fields drawn side by side. */
const rowPositions = recordOr(rowCoordinate, fields);

/** Why heatmaps take no channels, as the mark refuses them too. */
const HEATMAP_ENCODE =
  "a heatmap takes color as a field; its cells reduce several rows, which conditions and lists do not read; drop encode";

/** What each channel's values are. */
const CHANNEL_VALUES = {
  color: string,
  fill: string,
  stroke: string,
  dash,
  symbol: symbolName,
  strokeWidth: width,
  size: width,
  opacity: fraction,
} satisfies ChecksOf<EncodingsSpec>;

const rowRank = numberThat("a whole number of rows from 1", (n) => Number.isInteger(n) && n >= 1);
/**
 * A rank test: `{ top: n, field }` or `{ bottom: n, field }`, n a whole
 * number from 1.
 */
const rankTest: Check = (r, path) => {
  object(r, path);
  if ("top" in r && "bottom" in r)
    throw refusal(path, "a rank test takes top or bottom, not both; drop one");
  if (!("top" in r || "bottom" in r))
    fail(path, "an expression, or a rank test ({ top, field } or { bottom, field })", r);
  const side = "top" in r ? "top" : "bottom";
  checkProperties(r, path, [side, "field"], { [side]: rowRank, field });
};

/**
 * A channel of values `value` checks: a field through a scale, the
 * series' names through one, a constant, a condition (on an expression or
 * a rank test, `otherwise` optional), or a list of them tried in order,
 * none after one always giving an output.
 */
function channel(value: Check): Check {
  const one = entry(value);
  return (v, path) => {
    if (!Array.isArray(v)) return one(v, path);
    /** Whether the channel before always gives an output, so that none after it is read. */
    let settled = false;
    listOf(
      "a channel, or channels tried in order",
      (c, at) => {
        if (Array.isArray(c))
          throw refusal(
            at,
            "expected a channel; a list's entries are channels, so give them in one list",
          );
        one(c, at);
        if (settled)
          throw refusal(
            at,
            "the channel before it always gives an output (a constant, the series' names, or a condition with otherwise); move it first, or drop it",
          );
        const given = c as { condition?: { otherwise?: unknown } };
        settled = "value" in given || "series" in given || given.condition?.otherwise !== undefined;
      },
      1,
    )(v, path);
  };
}

const fieldChannel = objectOf(
  {
    field,
    scale: textOr(
      objectOf({ type: oneOf("identity") }, ["type"], 'a scale\'s name, or { type: "identity" }'),
    ),
  },
  ["field"],
);
const seriesChannel = objectOf(
  { series: matching("true, the series' names through a scale", (s) => s === true), scale: string },
  ["series"],
);

/** One channel of a list, or a channel alone (see `channel`). */
function entry(value: Check): Check {
  const constant = objectOf({ value }, ["value"]);
  const conditional = objectOf(
    {
      condition: objectOf(
        {
          // An expression over the row, or a rank test.
          when: recordOr(rankTest, expression),
          // A condition's branch, not a promise's: specs hold no functions.
          // biome-ignore lint/suspicious/noThenProperty: the spec's name for the branch.
          then: value,
          otherwise: value,
        },
        ["when", "then"],
      ),
    },
    ["condition"],
  );
  return (c, path) => {
    object(c, path);
    if ("field" in c) return fieldChannel(c, path);
    if ("series" in c) {
      seriesChannel(c, path);
      // As the feature compiler refuses it (encoding/channels.ts).
      if (c.scale === undefined)
        throw refusal(
          `${path}.scale`,
          "required, as the channel names series through a scale; give scale, the name of one of the chart's scales",
        );
      return;
    }
    if ("value" in c) return constant(c, path);
    if ("condition" in c) return conditional(c, path);
    // `{ fiel: "kind" }` is a field misspelled, which the error names.
    const typo = misspelling(c, "field", ["scale"]);
    if (typo !== undefined) throw missing(path, "field", typo);
    fail(
      path,
      "{ field }, { series: true }, { value }, { condition: { when, then, otherwise? } }, or a list of them",
      c,
    );
  };
}

const seriesPart = objectOf({ seriesPart: oneOf("field", "series") }, ["seriesPart"]);
/** A color by a part of the series' pairs (`SeriesPartSpec`), or a channel as `check` takes it. */
function seriesPartOr(check: Check): Check {
  return (v, path) => (isRecord(v) && "seriesPart" in v ? seriesPart : check)(v, path);
}

/** Refuses a channel (or a list's entry) reading series' names, where each row reads its own: `why`. */
function byRow(given: unknown, path: string, why: string): void {
  for (const [i, c] of (Array.isArray(given) ? given : [given]).entries())
    if (isRecord(c) && "series" in c)
      throw refusal(`${path}${Array.isArray(given) ? `[${i}]` : ""}.series`, why);
}

/**
 * A mark's `encode`, of the channels `names` it takes; with `parts`, a
 * color may be a part of the series' pairs (`{ seriesPart }`, lines',
 * areas', and bars').
 */
function encodings(
  names: readonly (keyof EncodingsSpec)[],
  seriesless = false,
  parts = false,
): Check {
  const checks = Object.fromEntries(
    names.map((name) => {
      const check = channel(CHANNEL_VALUES[name]);
      return [name, name === "color" && parts ? seriesPartOr(check) : check];
    }),
  );
  return (v, path) => {
    object(v, path);
    // Marks without series (regions) read no series' names.
    if (seriesless)
      for (const [name, given] of Object.entries(v))
        byRow(
          given,
          `${path}.${name}`,
          "regions have no series whose names it could read; give a field, a value, or a condition",
        );
    properties(v, path, checks);
  };
}

/** A segment's place along an axis: a field, or a pair of fields `[from, to]`. */
const segmentEnds: Check = (v, path) => {
  if (typeof v !== "string" && !(Array.isArray(v) && v.length === 2))
    fail(path, "a field name, or a pair of field names [from, to]", v);
  fields(v, path);
};

const bandShare = objectOf<BandShare>({ band: fraction, max: width }, ["band"]);
/** Checks shares of a band, and other values by `other`. */
const shareOr =
  (other: Check): Check =>
  (v, path) =>
    (isRecord(v) && "band" in v ? bandShare : other)(v, path);
/** A segment's width: pixels, a share of its band, or a row's channel, for the whole segment or `{ from, to }`. */
const segmentWidth: Check = (v, path) => {
  const ends = isRecord(v) && ("from" in v || "to" in v);
  (ends ? segmentWidths : oneWidth)(v, path);
};
const widthChannel = channel(width);
const oneWidth = numberOr(
  width,
  shareOr((w, at) => {
    byRow(w, at, "each row has a width of its own; give a field, a value, or a condition");
    widthChannel(w, at);
  }),
);
const segmentWidths = objectOf({ from: oneWidth, to: oneWidth }, ["from", "to"]);

const segmentEncodings = encodings(MARK_CHANNELS.segment!.encode);

const CAPS: Record<string, Check> = {
  dot: objectOf({ radius: width }),
  arrow: objectOf({ length: width, width: shareOr(width) }),
};
/** What a segment draws at one end: a cap, or a channel giving each row's. */
const segmentCapOption: Check = (v, path) => {
  const listed = Array.isArray(v);
  if (!listed && !(isRecord(v) && CHANNEL_FORMS.some((form) => form in v)))
    return segmentCap(v, path);
  byRow(v, path, "each row has a cap of its own; give a field, a value, or a condition");
  capChannel(v, path);
  for (const [i, c] of (listed ? v : [v]).entries())
    if ("field" in c && c.scale === undefined)
      throw refusal(
        `${path}${listed ? `[${i}]` : ""}.scale`,
        'a field gives caps through a scale of "dot" and "arrow"; name one, or give { type: "identity" }',
      );
};
const CHANNEL_FORMS = ["condition", "value", "field", "series"];
const segmentCap: Check = (v, path) => {
  // A name, or an object of one of them.
  const [form, ...others] = isRecord(v) ? Object.keys(v) : [v];
  if (others.length > 0 || (form !== "dot" && form !== "arrow"))
    fail(path, '"dot", "arrow", { dot }, or { arrow }', v);
  if (isRecord(v)) CAPS[form]!(v[form], `${path}.${form}`);
};
const capChannel = channel(segmentCap);

const markerStyle = objectOf<MarkerStyle>({
  symbol: symbolName,
  radius: positive,
  fill: string,
  stroke: string,
  strokeWidth: width,
  opacity: fraction,
});

const stylesByValue = objectOf<StyleMapSpec>(
  {
    field,
    map: recordOf(
      objectOf<SeriesStyle>({ ...paintChecks, marker: markerStyle }),
      (path, name) => `${path}.${JSON.stringify(name)}`,
    ),
  },
  ["map"],
);

/** Bars' `style`: looks by value; and lines' and areas', with their markers'. */
const barStyle = objectOf({ by: stylesByValue });
const lineStyle = objectOf<MarkStyleSpec>({ by: stylesByValue, marker: markerStyle });

const continuity = objectOf<ContinuitySpec>({
  defined: expression,
  maxGap: numberOr(width, objectOf({ milliseconds: width }, ["milliseconds"])),
  breakBy: textOr(
    objectOf({ field }, ["field"]),
    oneOf("minute", "hour", "day", "week", "month", "quarter", "year"),
  ),
});

const markers = allowing(symbolName, true, false);

const treeLook = objectOf<TreeLook>({ fill: string, fillOpacity: fraction, opacity: fraction });
/** What treemaps, sunbursts, and trees all take: the tree, its paint, its levels, and its breadcrumbs. */
const hierarchy = {
  panel: string,
  tooltip: tooltipOf(true, false),
  path: listOf("a list of at least one field", field, 1),
  node: field,
  parent: field,
  value: field,
  color: field,
  leaf: treeLook,
  branch: treeLook,
  fillOpacity: numberOr(fraction, (v, path) => {
    if (!isRecord(v)) fail(path, "a number from 0 to 1, or { measure, range }", v);
    required(v, path, ["measure", "range"]);
    properties(v, path, {
      measure: oneOf("share", "value", "depth"),
      range: (r, at) => {
        if (!Array.isArray(r) || r.length !== 2) fail(at, "[from, to], two numbers from 0 to 1", r);
        for (const [i, x] of (r as unknown[]).entries()) fraction(x, `${at}[${i}]`);
      },
    });
  }),
  sort: oneOf("value", "input"),
  levels: count,
  breadcrumbs: boolean,
};

/** What marks placed along axes take, whatever they draw. */
const plotted = { ...placement, ...looks, legend: legended };

/** How marks color a number field. */
const ramped = {
  colors: ramp,
  colorDomain: range,
  colorMidpoint: finite,
  colorType: oneOf("linear", "log"),
};

/** Checks a channel of values `value` checks, and other values by `other`. */
function valuesOr(value: Check, other: Check): Check {
  const values = channel(value);
  return (v, path) => (typeof v === "object" && v !== null ? values : other)(v, path);
}

const symbolChannel = channel(symbolName);
const barStack = objectOf<BarStackSpec>({
  offset: oneOf("zero", "fill"),
  groupBy: oneOf("field", "series"),
});
const barLabels = objectOf<BarLabelsSpec>({
  overlap: oneOf("show", "hide"),
  overlapGroup: groupName,
  priority: finite,
  field,
  content: labelContent,
  format: axisFormat(undefined),
  style: textStyle,
  minLength: width,
  place: objectOf<BarLabelPlaceSpec>({
    attachment: oneOf("start", "center", "end"),
    outside: boolean,
    offset: width,
  }),
});
const axisBins = objectOf({ x: binSpec, y: binSpec });
const gaugeBand = objectOf({ to: finite, color: string }, ["to"]);

/**
 * The properties each mark takes, typed against its spec so that adding a
 * property to a spec without checking it here fails to compile.
 */
type MarkChecks = {
  [K in MarkSpec["type"]]: {
    required: AllKeys<Extract<MarkSpec, { type: K }>>[];
    checks: Record<Exclude<AllKeys<Extract<MarkSpec, { type: K }>>, CommonKey>, Check>;
  };
};

const MARKS: MarkChecks = {
  line: {
    required: ["x", "y"],
    checks: {
      itemKey: field,
      tooltip: seriesTooltip,
      ...plotted,
      x: rowPositions,
      y: rowPositions,
      orient: oneOf("x", "y"),
      series: seriesField,
      dodge,
      stroke: string,
      strokeWidth: width,
      dash,
      opacity: fraction,
      strokeOpacity: fraction,
      curve,
      label: seriesName,
      pairNames,
      labels: seriesLabels(false),
      color: string,
      encode: encodings(MARK_CHANNELS.line!.encode, false, true),
      style: lineStyle,
      markers,
      continuity,
      where: expression,
    },
  },
  area: {
    required: [],
    checks: {
      itemKey: field,
      tooltip: seriesTooltip,
      ...plotted,
      x: rowPositions,
      y: rowPositions,
      y1: rowPosition,
      y2: rowPosition,
      x1: rowPosition,
      x2: rowPosition,
      orient: oneOf("x", "y"),
      series: seriesField,
      dodge,
      stack: recordOr(
        objectOf<StackSpec>({
          offset: oneOf("zero", "fill", "center", "wiggle"),
          order: oneOf("input", "inside-out"),
          gaps: oneOf("zero", "interpolate"),
          support: oneOf("union", "intersection"),
          groupBy: oneOf("field", "series"),
        }),
        (v, path) => {
          if (![true, false, "fill", "center", "wiggle"].includes(v as string))
            throw refusal(
              path,
              'expected true, false, "fill", "center", "wiggle", or { offset, order, gaps, support, groupBy }; choose a supported stack',
            );
        },
      ),
      fill: string,
      fillOpacity: fraction,
      line: boolean,
      stroke: string,
      strokeWidth: width,
      strokeOpacity: fraction,
      opacity: fraction,
      curve,
      label: seriesName,
      pairNames,
      labels: seriesLabels(true),
      color: string,
      encode: encodings(MARK_CHANNELS.area!.encode, false, true),
      style: lineStyle,
      markers,
      continuity,
      where: expression,
    },
  },
  dendrogram: {
    required: ["first", "second", "height", "leaves"],
    checks: {
      ...drawnIn,
      first: field,
      second: field,
      height: field,
      leaves: (v, path) => {
        try {
          checkLeaves(v as string[]);
        } catch (error) {
          // The message names the leaves itself.
          throw refusal(path.slice(0, path.lastIndexOf(".")), (error as Error).message);
        }
      },
      side: oneOf("bottom", "top", "left", "right"),
      stroke: string,
      strokeWidth: width,
      label: string,
    },
  },
  rule: {
    required: [],
    checks: {
      itemKey: field,
      ...placement,
      x: rulePlace,
      y: rulePlace,
      drag: boolean,
      stroke: string,
      strokeWidth: width,
      dash,
      strokeOpacity: fraction,
      span: (v, path) => {
        if (!Array.isArray(v) || v.length !== 2) fail(path, "two coordinates", v);
        for (const [i, c] of v.entries()) annotationCoordinate(c, `${path}[${i}]`);
      },
      label: ruleLabel,
      contributeDomain: boolean,
      legend: boolean,
    },
  },
  region: {
    required: [],
    checks: {
      itemKey: field,
      halo,
      ...placement,
      x: thresholdPlace,
      y: thresholdPlace,
      x1: annotationPlace,
      x2: annotationPlace,
      y1: annotationPlace,
      y2: annotationPlace,
      fill: string,
      fillOpacity: fraction,
      stroke: string,
      strokeWidth: width,
      strokeSides: sideList,
      encode: encodings(MARK_CHANNELS.region!.encode, true),
      label: regionLabel,
      contributeDomain: boolean,
      legend: boolean,
    },
  },
  text: {
    required: ["label"],
    checks: {
      itemKey: field,
      halo,
      ...placement,
      x: annotationPlace,
      y: annotationPlace,
      at: objectOf({ x: annotationCoordinate, y: annotationCoordinate }, ["x", "y"]),
      // A series' place, or with `item`, a layout item's.
      from: (v, path) => (isRecord(v) && "item" in v ? itemAnchor : markAnchor)(v, path),
      label: labelOf(textLabelPlace),
      contributeDomain: boolean,
      legend: boolean,
    },
  },
  bar: {
    required: ["x", "y"],
    checks: {
      itemKey: field,
      halo,
      tooltip: seriesTooltip,
      ...plotted,
      x: rowPositions,
      y: rowPositions,
      orient: oneOf("x", "y"),
      series: seriesField,
      stack: recordOr(
        (v, path) => {
          for (const part of ["order", "gaps", "support"])
            if (part in (v as object))
              throw refusal(`${path}.${part}`, `bars stack at their positions; drop ${part}`);
          barStack(v, path);
        },
        (v, path) => {
          if (![true, false, "fill"].includes(v as string))
            throw refusal(
              path,
              'expected true, false, "fill", or { offset, groupBy }; use an area for "center" or "wiggle"',
            );
        },
      ),
      dodge,
      fill: string,
      fillOpacity: fraction,
      stroke: string,
      strokeWidth: width,
      strokeOpacity: fraction,
      strokeSides: sideList,
      outline: boolean,
      width: pixels,
      dash,
      opacity: fraction,
      color: string,
      encode: encodings(MARK_CHANNELS.bar!.encode, false, true),
      style: barStyle,
      label: seriesName,
      pairNames,
      labels: allowing(
        (l, path) => {
          object(l, path);
          if ("content" in l && "field" in l)
            fail(`${path}.field`, "no field beside content: give it as a part, { field }", l.field);
          contentAlone(l, path);
          if (l.leader !== undefined)
            throw refusal(
              `${path}.leader`,
              "bar labels stay at their bars and draw none; drop leader",
            );
          if (l.overlap === "move")
            throw refusal(
              `${path}.overlap`,
              'bar labels fit at their bar or are left out; use "show" or "hide"',
            );
          barLabels(l, path);
        },
        true,
        false,
      ),
    },
  },
  point: {
    required: ["x", "y"],
    checks: {
      tooltip: seriesTooltip,
      ...plotted,
      x: rowPosition,
      y: rowPosition,
      series: seriesField,
      itemKey: field,
      radius: positive,
      size: valuesOr(width, field),
      radiusRange: range,
      fill: string,
      fillOpacity: textOr(valuesOr(fraction, fraction), field),
      stroke: string,
      strokeWidth: width,
      color: valuesOr(string, field),
      ...ramped,
      symbol: textOr((v, path) => {
        if (!Array.isArray(v)) {
          if (!isRecord(v)) fail(path, 'a shape\'s name or { field: "..." }', v);
          // An object of none of a channel's forms is a symbol field's, `{ field }`.
          if (!["field", "series", "value", "condition"].some((key) => key in v))
            throw missing(path, "field", misspelling(v, "field", ["scale"]));
        }
        symbolChannel(v, path);
      }),
      encode: encodings(MARK_CHANNELS.point!.encode),
      sampling: oneOf("none", "pixel"),
      label: seriesName,
      dodge,
      jitter: objectOf({ width: fraction, seed: integer }, ["width"]),
      swarm: boolean,
    },
  },
  histogram: {
    required: [],
    checks: {
      tooltip: summaryTooltip("histogram", BIN_MEASURES),
      color: string,
      ...plotted,
      x: field,
      y: field,
      bins: (v, path) => (perAxisBins(v) ? axisBins : binSpec)(v, path),
      series: field,
      weight: field,
      normalize: oneOf("count", "frequency", "probability", "percent", "density"),
      stack: matching('true, false, or "fill"', (v) => [true, false, "fill"].includes(v as string)),
      commonNorm: boolean,
      cumulative: boolean,
      dodge: boolean,
      element: oneOf("bars", "step", "poly"),
      fill: string,
      fillOpacity: fraction,
      shrink: numberThat("a share of the bin above 0, up to 1", (v) => v > 0 && v <= 1),
      outline: boolean,
      ...ramped,
      threshold: matching(
        "a number of at least 0, or false",
        (v) => v === false || (Number.isFinite(v) && (v as number) >= 0),
      ),
      label: seriesName,
    },
  },
  hexbin: {
    required: ["x", "y"],
    checks: {
      tooltip: summaryTooltip("hexbin", BIN_MEASURES),
      ...drawnIn,
      ...looks,
      legend: legended,
      x: field,
      y: field,
      bins: numberOr(count, objectOf({ x: count, y: count })),
      extent: objectOf({ x: range, y: range }),
      aggregate: objectOf({ op: string, field }),
      minCount: count,
      ...ramped,
      label: string,
    },
  },
  treemap: {
    required: [],
    checks: {
      ...hierarchy,
      labels: treeLabels({
        at: oneOf("top-left", "center"),
        parents: boolean,
        minAngle: (_, at) => {
          throw refusal(at, "treemap names show where they fit; drop minAngle");
        },
      }),
      tile: oneOf("squarify", "slice-dice"),
      gap: width,
    },
  },
  sunburst: {
    required: [],
    checks: {
      ...hierarchy,
      labels: treeLabels({
        rotation: oneOf("horizontal", "radial"),
        minAngle: numberThat("degrees from 0 to 360", (v) => v >= 0 && v <= 360),
      }),
      innerRadius: numberThat("at least 0 and below 1", (v) => v >= 0 && v < 1),
      center: boolean,
      gap: numberOr(
        width,
        objectOf({ angular: width, radial: width }, [], "pixels, or { angular, radial }"),
      ),
    },
  },
  tree: {
    required: [],
    checks: {
      ...hierarchy,
      labels: treeLabels({}),
      direction: oneOf("right", "left", "down", "up"),
      root: boolean,
    },
  },
  sankey: {
    required: ["source", "target"],
    checks: {
      halo,
      panel: string,
      source: field,
      target: field,
      value: field,
      labels: boolean,
      nodeWidth: positive,
      sort: oneOf("input", "value"),
      tooltip,
      nodeTooltip: nodeTooltip(["in", "out"]),
    },
  },
  graph: {
    required: ["source", "target"],
    checks: {
      halo,
      source: field,
      target: field,
      value: field,
      directed: boolean,
      linkLabelField: field,
      nodes: string,
      node: field,
      color: field,
      size: field,
      labels: allowing(
        objectOf<GraphLabelsSpec>(
          {
            max: numberThat(
              "a whole number from 1 to 2000",
              (v) => Number.isInteger(v) && v >= 1 && v <= 2000,
            ),
          },
          [],
          "true, false, or { max }",
        ),
        true,
        false,
      ),
      tooltip,
      nodeTooltip: nodeTooltip(["links", "in", "out", "total"], tooltipFields),
      layout: textOr(
        formBy("type", {
          force: objectOf({ type: string, settle: boolean }),
          circular: objectOf({ type: string, sort: oneOf("degree", "input", "name") }),
          layered: objectOf({ type: string, direction: oneOf("down", "right", "up", "left") }),
        }),
        oneOf("force", "circular", "layered"),
      ),
      panel: string,
    },
  },
  pie: {
    required: ["category"],
    checks: {
      panel: string,
      category: field,
      value: field,
      innerRadius: numberThat("a fraction at least 0 and below 1", (v) => v >= 0 && v < 1),
      sort: oneOf("value", "input"),
      labels: boolean,
      tooltip,
    },
  },
  gauge: {
    required: ["value"],
    checks: {
      panel: string,
      value: field,
      min: finite,
      max: finite,
      bands: (v, path) => {
        // Bands must also lie within the dial, which the mark checks.
        let previous = Number.NEGATIVE_INFINITY;
        listOf("a list of bands", (band, at) => {
          gaugeBand(band, at);
          const { to } = band as { to: number };
          if (!(to > previous))
            fail(`${at}.to`, `an end above the previous band's (${previous})`, to);
          previous = to;
        })(v, path);
      },
      label: string,
      format: axisFormat("linear"),
      tooltip,
    },
  },
  funnel: {
    required: ["category"],
    checks: {
      halo,
      panel: string,
      category: field,
      color: field,
      value: field,
      sort: oneOf("input", "value"),
      labels: boolean,
      tooltip,
    },
  },
  radar: {
    required: [],
    checks: {
      color: string,
      halo,
      panel: string,
      category: field,
      value: field,
      fields: listOf("a list of field names", field),
      series: field,
      reduce: oneOf("last", "mean", "sum", "min", "max"),
      domain: range,
      fillOpacity: fraction,
      points: boolean,
      label: string,
      tooltip,
    },
  },
  boxplot: {
    required: [],
    checks: {
      tooltip: summaryTooltip("boxplot", BOX_MEASURES),
      color: string,
      ...plotted,
      x: field,
      y: field,
      low: field,
      q1: field,
      median: field,
      q3: field,
      high: field,
      count: field,
      whiskers: matching(
        '"tukey", "range", or a finite nonnegative IQR multiple',
        (v) => v === "tukey" || v === "range" || (Number.isFinite(v) && (v as number) >= 0),
      ),
      notch: boolean,
      outliers: boolean,
      series: field,
      dodge,
      fill: string,
      fillOpacity: fraction,
      label: seriesName,
    },
  },
  boxen: {
    required: ["x", "y"],
    checks: {
      tooltip: summaryTooltip("boxen", BOX_MEASURES),
      color: string,
      ...plotted,
      x: field,
      y: field,
      series: field,
      dodge,
      depth: allowing(
        numberThat(
          '"tukey", "proportion", "trustworthy", "full", or a whole number from 1 to 52',
          (v) => Number.isInteger(v) && v >= 1 && v <= 52,
        ),
        "tukey",
        "proportion",
        "trustworthy",
        "full",
      ),
      outlierProportion: share,
      trustAlpha: share,
      widthMethod: oneOf("exponential", "linear", "area"),
      outliers: boolean,
      fill: string,
      fillOpacity: fraction,
      label: seriesName,
    },
  },
  violin: {
    required: ["x", "y"],
    checks: {
      tooltip: summaryTooltip("violin", VIOLIN_MEASURES),
      color: string,
      ...plotted,
      x: field,
      y: field,
      series: field,
      dodge,
      split: boolean,
      inner: oneOf("box", "quartiles", "none"),
      bandwidth: violinBandwidth,
      cut: width,
      gridSize: numberThat(
        "a whole number from 2 to 512",
        (v) => Number.isInteger(v) && v >= 2 && v <= 512,
      ),
      densityNorm: oneOf("width", "area", "count"),
      commonNorm: boolean,
      fill: string,
      fillOpacity: fraction,
      label: seriesName,
    },
  },
  candlestick: {
    required: ["x", "open", "high", "low", "close"],
    checks: {
      itemKey: field,
      tooltip,
      ...plotted,
      x: field,
      open: field,
      high: field,
      low: field,
      close: field,
      variant: oneOf("candlestick", "ohlc"),
      rise: string,
      fall: string,
      label: string,
    },
  },
  waterfall: {
    required: ["x", "y"],
    checks: {
      itemKey: field,
      tooltip,
      ...plotted,
      x: field,
      y: field,
      orient: oneOf("x", "y"),
      measure: field,
      rise: string,
      fall: string,
      totalColor: string,
      connectors: boolean,
      labels: allowing(
        objectOf<WaterfallLabelsSpec>({ value: oneOf("step", "total", "both") }),
        true,
        false,
      ),
      label: string,
    },
  },
  rug: {
    required: [],
    checks: {
      itemKey: field,
      color: string,
      tooltip,
      ...plotted,
      x: field,
      y: field,
      series: field,
      length: positive,
      side: oneOf("bottom", "top", "left", "right"),
      stroke: string,
      strokeWidth: width,
      label: seriesName,
    },
  },
  segment: {
    required: ["x", "y"],
    checks: {
      itemKey: field,
      color: string,
      tooltip,
      ...placement,
      legend: legended,
      x: segmentEnds,
      y: segmentEnds,
      series: field,
      label: seriesName,
      width: segmentWidth,
      minLength: width,
      pack: boolean,
      dodge,
      caps: objectOf({ from: segmentCapOption, to: segmentCapOption }),
      // Opacity is each row's, as its width is; colors may name the series'.
      encode: (v, path) => {
        if (isRecord(v))
          byRow(
            v.opacity,
            `${path}.opacity`,
            "each row has an opacity of its own; give a field, a value, or a condition",
          );
        segmentEncodings(v, path);
      },
    },
  },
  errorbar: {
    required: [],
    checks: {
      itemKey: field,
      color: string,
      tooltip,
      ...plotted,
      x: rowPosition,
      y: rowPosition,
      x1: rowPosition,
      x2: rowPosition,
      y1: rowPosition,
      y2: rowPosition,
      xError: field,
      yError: field,
      series: field,
      stroke: string,
      strokeWidth: width,
      cap: width,
      label: seriesName,
      dodge,
    },
  },
  geoshape: {
    required: [],
    checks: {
      inspect: boolean,
      itemKey: field,
      tooltip,
      geometry: field,
      labelField: field,
      color: field,
      ...ramped,
      fill: string,
      fillOpacity: fraction,
      stroke: string,
      strokeWidth: width,
      label: string,
      facet: repeat,
      panel: string,
    },
  },
  geopoint: {
    required: ["longitude", "latitude"],
    checks: {
      inspect: boolean,
      itemKey: field,
      tooltip,
      longitude: field,
      latitude: field,
      labelField: field,
      series: seriesField,
      radius: positive,
      size: field,
      radiusRange: range,
      color: field,
      ...ramped,
      fill: string,
      fillOpacity: fraction,
      stroke: string,
      strokeWidth: width,
      label: string,
      facet: repeat,
      panel: string,
    },
  },
  heatmap: {
    required: ["color"],
    checks: {
      tooltip,
      ...plotted,
      x: field,
      y: field,
      x1: field,
      x2: field,
      y1: field,
      y2: field,
      date: field,
      calendar: oneOf("weeks", "months"),
      weekStart: oneOf(...WEEKDAYS),
      orient: oneOf("x", "y"),
      borders: (v, path) =>
        (isRecord(v) ? calendarBorders : oneOf("month", "quarter", "year"))(v, path),
      color: field,
      xStep: positive,
      yStep: positive,
      xBanded: boolean,
      yBanded: boolean,
      ...ramped,
      reduce: oneOf("last", "mean", "sum", "min", "max"),
      sampling: objectOf({ reduce: oneOf("mean", "max", "min") }),
      gap: width,
      label: string,
      // Channels read rows; a cell reduces several.
      encode: (_v, path) => {
        throw refusal(path, HEATMAP_ENCODE);
      },
    },
  },
  contour: {
    required: ["x", "y", "color"],
    checks: {
      tooltip: summaryTooltip("contour", []),
      ...placement,
      legend: legended,
      x: field,
      y: field,
      color: field,
      thresholds: (v, path) => {
        if (typeof v === "number") return count(v, path);
        numbers(v, path);
        const list = v as number[];
        for (let i = 1; i < list.length; i++)
          if (!(list[i]! > list[i - 1]!))
            fail(`${path}[${i}]`, `a value above ${list[i - 1]}, the one before`, list[i]);
      },
      variant: oneOf("lines", "bands"),
      ...ramped,
      stroke: string,
      strokeWidth: width,
      fillOpacity: fraction,
      label: string,
    },
  },
  point3d: {
    required: ["x", "y", "z"],
    checks: {
      itemKey: field,
      panel: string,
      ...depthOrder,
      tooltip,
      x: field,
      y: field,
      z: field,
      series: seriesField,
      labelField: field,
      radius: positive,
      color: field,
      ...ramped,
      fill: string,
      fillOpacity: fraction,
      label: string,
    },
  },
  line3d: {
    required: ["x", "y", "z"],
    checks: {
      itemKey: field,
      panel: string,
      ...depthOrder,
      tooltip,
      x: field,
      y: field,
      z: field,
      series: field,
      stroke: string,
      strokeWidth: positive,
      label: string,
    },
  },
  surface: {
    required: ["x", "y", "z"],
    checks: {
      panel: string,
      ...depthOrder,
      x: field,
      y: field,
      z: field,
      color: field,
      ...ramped,
      fillOpacity: fraction,
      shading: boolean,
      wireframe: boolean,
      label: string,
      tooltip,
    },
  },
};

const camera = objectOf<CameraSpec>({
  azimuth: finite,
  elevation: angle,
  zoom: numberThat("a number from 0.5 to 10", (z) => z >= 0.5 && z <= 10),
  perspective: boolean,
});

/** Three positive numbers: the relative lengths of a 3D box's sides. */
const boxAspect = matching(
  "three positive numbers",
  (v) => Array.isArray(v) && v.length === 3 && v.every((x) => Number.isFinite(x) && x > 0),
);

const projectionType = oneOf(
  "equal-earth",
  "natural-earth",
  "mercator",
  "equirectangular",
  "conic-equal-area",
);
/** A longitude, latitude pair: within ±540 and ±90 degrees, as geometry is. */
const lonLat = matching(
  "[longitude, latitude] in degrees",
  (v) => isPair(v) && Math.abs(v[0]) <= 540 && Math.abs(v[1]) <= 90,
);
const projection = textOr(
  objectOf<ProjectionSpec>(
    {
      type: projectionType,
      centralMeridian: finite,
      parallels: (p, at) => {
        range(p, at);
        if (!(p as number[]).every((x) => Math.abs(x) <= 90))
          fail(at, "two latitudes from -90 to 90", p);
      },
      fit: allowing(
        (f, at) => {
          if (!Array.isArray(f) || f.length !== 2)
            fail(at, '"data", "world", or [[west, south], [east, north]]', f);
          lonLat(f[0], `${at}[0]`);
          lonLat(f[1], `${at}[1]`);
          const [[west, south], [east, north]] = f as [number[], number[]];
          if (!(south! < north!)) fail(`${at}[1][1]`, "a north above the south", north);
          if (west === east) fail(`${at}[1][0]`, "an east apart from the west", east);
        },
        "data",
        "world",
      ),
    },
    ["type"],
  ),
  projectionType,
);

/** A buffer index into the buffers delivered with the spec. */
const bufferIndex = numberThat("a buffer index", fromZero);
/** A buffer index, or the values as a JSON array. */
const bufferOrArray: Check = (v, path) => {
  if (!Array.isArray(v)) bufferIndex(v, path);
};

/** The forms of column objects: their required properties and checks. */
const COLUMNS = {
  values: {
    required: ["values"],
    checks: {
      type: oneOf("time"),
      values: array,
      naive: boolean,
    } satisfies ChecksOf<TimeColumnSpec>,
  },
  binary: {
    required: ["dtype", "buffer"],
    checks: {
      type: oneOf("number", "time"),
      dtype: oneOf("float64", "float32", "int32", "uint32", "int16", "uint16", "int8", "uint8"),
      buffer: bufferIndex,
      naive: boolean,
    } satisfies ChecksOf<BinaryColumnSpec>,
  },
  category: {
    required: ["codes", "dictionary"],
    checks: {
      type: oneOf("category"),
      codes: bufferOrArray,
      dictionary: strings,
    } satisfies ChecksOf<CategoryColumnSpec>,
  },
  geometry: {
    required: ["coordinates", "ringOffsets", "polygonOffsets", "geometryOffsets"],
    checks: {
      type: oneOf("geometry"),
      coordinates: bufferOrArray,
      ringOffsets: bufferOrArray,
      polygonOffsets: bufferOrArray,
      geometryOffsets: bufferOrArray,
      codes: bufferOrArray,
    } satisfies ChecksOf<GeometryColumnSpec>,
  },
};
const COLUMN_KEYS = [
  ...new Set(Object.values(COLUMNS).flatMap((form) => Object.keys(form.checks))),
];

/**
 * A column's form and the types of its properties. Inline values are
 * checked row by row when the table is built.
 */
const column: Check = (v, path) => {
  if (Array.isArray(v)) return;
  object(v, path);
  const { type } = v;
  const form =
    type === "category" || type === "geometry"
      ? COLUMNS[type]
      : type === "time" && v.values !== undefined
        ? COLUMNS.values
        : type === "number" || type === "time"
          ? COLUMNS.binary
          : undefined;
  if (!form) {
    const typo = type === undefined ? misspelling(v, "type", COLUMN_KEYS) : undefined;
    if (typo !== undefined) throw missing(path, "type", typo);
    fail(`${path}.type`, '"number", "time", "category", or "geometry"', type);
  }
  checkProperties(v, path, form.required, form.checks);
};

/** Why a point's size is in no single form: a constant radius and a size field both. */
function sizeFormError(spec: Record<string, unknown>, type: string): string | undefined {
  return spec.radius !== undefined && spec.size !== undefined
    ? `${type} radius: a constant radius or a size field, not both; drop one`
    : undefined;
}

/** Marks whose properties come in forms that exclude each other: why a spec has no single one. */
const FORMS: Partial<
  Record<MarkSpec["type"], (spec: Record<string, unknown>) => string | undefined>
> = {
  area: areaFormError,
  heatmap: heatmapFormError,
  boxplot: boxPlotFormError,
  contour: contourFormError,
  histogram: histogramFormError,
  rule: ruleFormError,
  region: regionFormError,
  rug: (spec) => {
    if ((spec.x !== undefined) === (spec.y !== undefined))
      return "rug: needs exactly one of x and y";
    const sides = spec.x !== undefined ? ["bottom", "top"] : ["left", "right"];
    if (spec.side !== undefined && !sides.includes(spec.side as string))
      return `rug side: expected "${sides.join('" or "')}"; received ${JSON.stringify(spec.side)}`;
    if (spec.y !== undefined && typeof spec.axis === "string" && spec.axis !== "left")
      return `rug axis: a y rug has no ${otherAxis(spec.axis)}`;
    return undefined;
  },
  segment: (spec) =>
    typeof spec.x === "string" && typeof spec.y === "string"
      ? "segment x, y: a segment goes from one place to another; give x or y a pair of field names [from, to]"
      : undefined,
  errorbar: (spec) => {
    const form = errorBarForm(spec);
    if (typeof form === "string") return form;
    // A symmetric interval's center is a field, as its error is.
    const across = form.horizontal ? "x" : "y";
    return form.symmetric && typeof spec[across] !== "string"
      ? `errorbar ${across}: a center with ${across}Error is a field; give a field's name`
      : undefined;
  },
  point: (spec) => pointSizeForm(spec)?.message,
  text: (spec) =>
    spec.from !== undefined &&
    (spec.at !== undefined || spec.x !== undefined || spec.y !== undefined)
      ? "text from: a place on another mark, or at, or x and y; one of them"
      : undefined,
  geopoint: (spec) => sizeFormError(spec, "geopoint"),
  treemap: (spec) => treeFormError(spec, "treemap"),
  sunburst: (spec) => treeFormError(spec, "sunburst"),
  tree: (spec) => treeFormError(spec, "tree"),
};

/** Options of bars a waterfall refuses, with what to do instead (as marks/waterfall.ts refuses them). */
const WATERFALL_REFUSALS: Record<string, string> = {
  series:
    "a waterfall carries one balance across positions; remove series, or facet the chart to draw one waterfall per group",
  stack: "a waterfall carries one balance across positions; remove stack, or use a bar mark",
  dodge: "a waterfall stands alone in its slot of each band; remove dodge",
};

/**
 * Refuses what a log ramp cannot place: a domain, midpoint, or contour
 * threshold at or below zero.
 */
function logRamp(spec: Record<string, unknown>, path: string): void {
  const linear = 'or colorType: "linear"';
  const domain = spec.colorDomain as readonly number[] | undefined;
  if (domain && !(domain[0]! > 0))
    throw refusal(
      `${path}.colorDomain`,
      `a log ramp colors values above zero; received ${JSON.stringify(domain)}; give a domain above zero, ${linear}`,
    );
  const midpoint = spec.colorMidpoint as number | undefined;
  if (midpoint !== undefined && !(midpoint > 0))
    throw refusal(
      `${path}.colorMidpoint`,
      `a log ramp's midpoint is above zero; received ${midpoint}; give one above zero, ${linear}`,
    );
  const thresholds = spec.thresholds;
  if (Array.isArray(thresholds)) {
    const at = thresholds.findIndex((value) => !(value > 0));
    if (at >= 0)
      throw refusal(
        `${path}.thresholds[${at}]`,
        `a log ramp colors levels above zero; received ${thresholds[at]}; give levels above zero, ${linear}`,
      );
  }
}

const mark: Check = (spec, path) => {
  object(spec, path);
  const kind: { required: readonly string[]; checks: Record<string, Check> } | undefined =
    Object.hasOwn(MARKS, spec.type as string) ? MARKS[spec.type as MarkSpec["type"]] : undefined;
  if (!kind)
    fail(
      `${path}.type`,
      Object.keys(MARKS)
        .map((k) => JSON.stringify(k))
        .join(" or "),
      spec.type,
    );
  // Text following a series labels it; text by a layout item is at a place.
  const from = spec.type === "text" ? (spec.from as object | null | undefined) : undefined;
  const series = typeof from === "object" && from !== null && !("item" in from);
  const checks = {
    ...kind.checks,
    data: field,
    id: string,
    description: allowing(string, false),
    ...(series && { label: followingLabel }),
  };
  required(spec, path, kind.required, [...Object.keys(checks), "type"]);
  if (kind.checks.axis) {
    const problem = markAxisProblem(spec.axis, declaredAxes);
    if (problem)
      throw new ChartError({
        code: problem[0],
        path: inSpec(`${path}.axis`),
        message: `${spec.type} axis: ${problem[1]}`,
      });
  }
  // A vertical rule's labels stand where no track is kept, whatever else their place says.
  if (
    spec.type === "rule" &&
    spec.x !== undefined &&
    isRecord(spec.label) &&
    isRecord(spec.label.place) &&
    spec.label.place.room !== undefined
  )
    throw refusal(`${path}.label.place.room`, VERTICAL_ROOM);
  if (spec.type === "waterfall")
    for (const [name, problem] of Object.entries(WATERFALL_REFUSALS))
      if (spec[name] !== undefined) throw refusal(`${path}.${name}`, problem, "unsupported");
  properties(spec, path, checks, ["type"]);
  if (spec.type === "dendrogram" && spec.axis !== undefined)
    throw refusal(
      `${path}.axis`,
      "a dendrogram's heights are plot-relative, on no y axis; drop axis",
    );
  if (spec.type === "rule" && spec.drag && spec.data !== undefined)
    throw refusal(
      `${path}.drag`,
      "rules over a table move with their rows; drag a rule of a value",
    );
  if (spec.type === "rule" && spec.drag && !isDraggable(spec.x ?? spec.y))
    throw refusal(
      `${path}.drag`,
      `a dragged rule stands at a number or a time along its axis; give ${spec.x === undefined ? "y" : "x"} one`,
    );
  if (spec.colorType === "log") logRamp(spec, path);
  const problem = FORMS[spec.type as MarkSpec["type"]]?.(spec);
  if (problem) throw refusal(path, problem);
  // A hexbin's forms name the option they refuse.
  const hexbin = spec.type === "hexbin" ? hexbinFormError(spec) : undefined;
  if (hexbin) throw refusal(`${path}.${hexbin[0]}`, hexbin[1]);
  if (
    spec.type === "area" &&
    (spec.y1 ?? spec.x1) !== undefined &&
    (spec.tooltip as SeriesTooltipSpec | undefined)?.total !== undefined
  )
    throw refusal(
      `${path}.tooltip.total`,
      "a band's points are ranges, which have no total; drop total",
    );
  if (spec.type === "text" && !series && (spec.label as TextLabelSpec).place)
    throw refusal(
      `${path}.label.place`,
      "text at a place is drawn there; drop place, or follow a series with from",
    );
};

/**
 * Throws a ChartError naming the first property of `spec` that is not valid,
 * or that the spec format does not have (`checkSpec` returns those instead).
 */
export function validateSpec(spec: unknown): asserts spec is ChartSpec {
  const unknown = findUnknown(spec);
  if (unknown.length > 0) throw unknownRefusal(unknown);
}

/**
 * Checks `spec` like `validateSpec`, but returns the paths of the
 * properties it does not know, such as `marks[0].strokeWidht`, rather than
 * refusing them.
 */
export function checkSpec(spec: unknown): string[] {
  return findUnknown(spec).map(({ path }) => path);
}

/** Checks `spec`, throwing for what is not valid, and returns the properties it does not know. */
export function findUnknown(spec: unknown): UnknownProperty[] {
  const found: UnknownProperty[] = [];
  const outer = unknownPaths;
  const declared = declaredAxes;
  unknownPaths = found;
  try {
    checkChart(spec);
    checkWaterfallOrders(spec);
    checkDendrogramData(spec);
  } finally {
    unknownPaths = outer;
    declaredAxes = declared;
  }
  return found;
}

/** An unknown property's path and, when a known one is close, the name it likely meant. */
export function describeUnknown({ path, known }: UnknownProperty): string {
  if (tiledProjection(path)) return `${path} (a street map goes in basemap)`;
  const name = path.slice(path.lastIndexOf(".") + 1);
  const meant = likely(name, known);
  return meant === undefined ? path : `${path} (did you mean "${meant}"?)`;
}

/** Whether `path` is a street map's setting given to the projection, which takes none. */
function tiledProjection(path: string): boolean {
  const [holder, key] = path.split(".");
  return holder === "projection" && key !== undefined && NOT_PROJECTION.includes(key);
}

/** The error refusing a spec's unknown properties, at the first one's path. */
export function unknownRefusal(unknown: readonly UnknownProperty[]): ChartError {
  return new ChartError({
    code: "invalid-option",
    path: unknown[0]!.path,
    message: unknownError(unknown),
  });
}

/** Why a spec with unknown properties is refused, and what to do instead. */
export function unknownError(unknown: readonly UnknownProperty[]): string {
  const [first, ...rest] = unknown;
  const name = first!.path.slice(first!.path.lastIndexOf(".") + 1);
  const meant = likely(name, first!.known);
  const written = writtenHere(
    name,
    first!.path.split(/[.[]/),
    first!.known,
    (settings) => `{ type: "axis", ${settings} }`,
  );
  const fix =
    // Tiles go under maps from the chart's own option, not its projection.
    tiledProjection(first!.path)
      ? "a street map goes in the chart's basemap: { tiles, attribution }"
      : (written ??
        (meant !== undefined
          ? `did you mean "${meant}"?`
          : // Marks without color choose theirs: by series, by category, or one of their own.
            name === "color" && first!.known.includes("type")
            ? first!.known.includes("series")
              ? "the mark colors by series; give series, the field naming them"
              : "the mark chooses its colors itself; remove it (fill or stroke, where it takes them, set one)"
            : 'remove it, or load with { unknown: "warn" } or "ignore"'));
  const more = rest.length > 0 ? ` (also unknown: ${rest.map(describeUnknown).join(", ")})` : "";
  return `${first!.path}: not a property of herceg's spec format; ${fix}${more}`;
}

/** Refuse panel rows' order where a waterfall's position axis is known. */
function checkWaterfallOrders(spec: ChartSpec): void {
  if (!spec.facet && !spec.panels) return;
  for (const mark of spec.marks) {
    if (mark.type !== "waterfall") continue;
    let axis = mark.orient;
    if (axis === undefined) {
      const names = Object.keys(spec.data ?? {});
      let name = mark.data ?? (names.length === 1 ? names[0] : undefined);
      const seen = new Set<string>();
      let data = name === undefined ? undefined : spec.data?.[name];
      while (data && "source" in data && "view" in data && !seen.has(data.source)) {
        seen.add(data.source);
        name = data.source;
        data = spec.data?.[name];
      }
      // A loader resolves derived columns and their kinds; do not guess them here.
      if (!data || !("columns" in data)) continue;
      const y = data.columns[mark.y];
      if (y === undefined) continue;
      const categorical = Array.isArray(y)
        ? y.some((value) => typeof value === "string")
        : (y as { type?: string }).type === "category";
      axis = categorical ? "y" : "x";
    }
    const scale = spec.scales?.[axis] as ChartAxisSpec | undefined;
    const chart = { ...spec[axis], ...scale };
    const scope =
      chart.scope ?? (axis === "x" && spec.navigator ? "chart" : spec.panels ? "panel" : "chart");
    if (scope === "chart") continue;
    const path = scale?.order !== undefined ? `scales.${axis}` : axis;
    const check = (order: unknown, at: string) => {
      if (order === "rows")
        throw refusal(
          `${at}.order`,
          `a waterfall's balances run in the chart's band order; use scope: "chart" or no order`,
          "unsupported",
        );
    };
    if (!spec.panels) check(chart.order, path);
    else
      spec.panels.forEach((panel, i) => {
        if (mark.panel !== panel.id && mark.panel !== "*") return;
        const own = panel[axis];
        if (own?.order !== undefined || own?.domain !== undefined)
          check(own.order, `panels[${i}].${axis}`);
        else check(chart.order, path);
      });
  }
}

/** Check inline linkage rows here; the loader checks binary and derived data. */
function checkDendrogramData(spec: ChartSpec): void {
  spec.marks.forEach((mark, i) => {
    if (mark.type !== "dendrogram") return;
    const path = `marks[${i}]`;
    if (spec.facet && mark.facet !== "repeat")
      throw refusal(
        `${path}.facet`,
        'missing; a dendrogram is drawn whole in every facet panel, so give it facet: "repeat"',
      );
    const names = Object.keys(spec.data ?? {});
    const name = mark.data ?? (names.length === 1 ? names[0] : undefined);
    const data =
      name !== undefined && Object.hasOwn(spec.data ?? {}, name) ? spec.data![name] : undefined;
    if (!data) throw refusal(`${path}.data`, "no table for the dendrogram; name one of spec.data");
    if ("source" in data) return;
    const fields = [mark.first, mark.second, mark.height] as const;
    const columns = fields.map((field, channel) => {
      const column = Object.hasOwn(data.columns, field) ? data.columns[field] : undefined;
      if (column === undefined)
        throw refusal(
          `${path}.${["first", "second", "height"][channel]}`,
          `no field "${field}" in the dendrogram's table`,
          "unknown-field",
        );
      if (Array.isArray(column)) {
        const bad = column.findIndex((value) => value !== null && typeof value !== "number");
        if (bad >= 0)
          throw refusal(
            path,
            `dendrogram row ${bad}, field "${field}": expected a number; received ${describe(column[bad])}`,
          );
        return column as readonly (number | null)[];
      }
      if ((column as { type: string }).type !== "number")
        throw refusal(path, `dendrogram field "${field}": expected a number column`);
      return undefined;
    });
    const rows = columns.find((column) => column !== undefined)?.length;
    if (rows === undefined) return;
    for (const [channel, column] of columns.entries())
      if (column && column.length !== rows)
        throw refusal(
          path,
          `dendrogram row ${Math.min(rows, column.length)}, field "${fields[channel]}": the fields have different row counts; give each one row per merge`,
        );
    try {
      checkLinkage(rows, mark.leaves, fields, (channel, row) => {
        const column = columns[channel];
        return column ? (column[row] ?? NaN) : undefined;
      });
    } catch (error) {
      throw refusal(path, (error as Error).message);
    }
  });
}

/** The writer a spec names (`generator`) as messages name it: "herceg 0.4.0 (python)". */
function writer(generator: unknown): string | undefined {
  if (!isRecord(generator) || typeof generator.name !== "string") return undefined;
  const { name, version, language } = generator;
  return `${name}${typeof version === "string" ? ` ${version}` : ""}${typeof language === "string" ? ` (${language})` : ""}`;
}

/** Tables made of another's rows (`source`), by what makes them. */
const MADE: Record<"view" | "groups" | "totals" | "transform", Check> = {
  view: objectOf<ViewSpec>(
    {
      source: string,
      view: objectOf<ViewSpec["view"]>({
        filter: expression,
        sort: listOf(
          "a list of sort keys",
          objectOf({ field, order: oneOf("ascending", "descending") }, ["field"]),
        ),
        selection: viewSelection,
      }),
    },
    ["view"],
  ),
  groups: objectOf<GroupsSpec>(
    {
      source: string,
      groups: (groups, where) => {
        object(groups, where);
        checkProperties(groups, where, ["by"], {
          // A list, as groupRows takes: one field is ["region"].
          by: (v, path) => {
            if (!Array.isArray(v)) fail(path, "a list of field names", v);
            fields(v, path);
          },
          ops: groupOps("groups"),
          level: (level, path) => {
            field(level, path);
            const by = [groups.by].flat() as string[];
            if (!by.includes(level as string))
              throw refusal(
                path,
                `"${level}" is not one of by (${by.map((f) => `"${f}"`).join(", ")}); name one of them`,
              );
          },
        } satisfies ChecksOf<GroupsSpec["groups"]>);
      },
    },
    ["groups"],
  ),
  totals: objectOf<TotalsSpec>(
    {
      source: string,
      totals: objectOf<TotalsSpec["totals"]>(
        {
          ops: (ops, path) => {
            groupOps("totals")(ops, path);
            if (Object.keys(ops as object).length === 0)
              fail(path, 'at least one aggregate, such as { n: { op: "count" } }', ops);
          },
        },
        ["ops"],
      ),
    },
    ["totals"],
  ),
  transform: objectOf<DerivedSpec>({ source: string, transform: transforms }, ["transform"]),
};

/** The chart's tables, by name: their columns, or how they are made of another's rows. */
const data: Check = (tables, path) => {
  object(tables, path);
  for (const [name, table] of Object.entries(tables)) {
    const at = `${path}.${name}`;
    object(table, at);
    if (table.source !== undefined) {
      const made = (["view", "groups", "totals"] as const).find((key) => table[key] !== undefined);
      MADE[made ?? "transform"](table, at);
      continue;
    }
    required(table, at, ["columns"], ["columns", "matrix", "origin", "orderBy", "maxRows"]);
    object(table.columns, `${at}.columns`);
    const names = Object.keys(table.columns);
    const columnName: Check = (v, where) => {
      field(v, where);
      if (!names.includes(v as string))
        fail(where, `a column of the table (${names.map((f) => `"${f}"`).join(", ")})`, v);
    };
    properties(table, at, {
      columns: unchecked,
      orderBy: columnName,
      maxRows: count,
      origin: matching(
        "the name of another table in data",
        (v) => isText(v) && Object.hasOwn(tables, v) && v !== name,
      ),
      matrix: objectOf({ x: columnName, y: columnName }, ["x", "y"]),
    } satisfies ChecksOf<ColumnsSpec>);
    recordOf(column)(table.columns, `${at}.columns`);
  }
};

const panel = objectOf<PanelSpec>(
  {
    id: string,
    title: styledText,
    style: rolesOf("plot", "panelTitle", ...AXIS_ROLES),
    camera,
    x: axis,
    y: axis,
    yRight: axis,
    yAxes: panelYAxes,
    interaction: objectOf<PanelInteractionSpec>(interactionChecks),
  },
  ["id"],
);
const panels: Check = (v, path) => {
  const ids = new Set<string>();
  listOf("a list of panels", (item, at) => {
    panel(item, at);
    const { id } = item as PanelSpec;
    if (id === "" || id === "*") fail(`${at}.id`, 'a name other than "" and "*"', id);
    if (ids.has(id)) fail(`${at}.id`, "a name no other panel has", id);
    ids.add(id);
  })(v, path);
};

const facet: Check = (spec, path) => {
  object(spec, path);
  const spacing = { header: boolean, gap: layoutGap };
  if ("field" in spec) {
    properties(spec, path, {
      field,
      columns: count,
      ...spacing,
    } satisfies ChecksOf<WrappedFacetSpec>);
    if ("row" in spec || "column" in spec)
      fail(path, "a field to wrap, or row and column fields, not both", spec);
    return;
  }
  properties(spec, path, {
    row: field,
    column: field,
    ...spacing,
  } satisfies ChecksOf<GridFacetSpec>);
  if (spec.row === undefined && spec.column === undefined)
    fail(path, "a field, or a row or column field", spec);
  // A grid's columns are its column field's values.
  if ("columns" in spec)
    fail(`${path}.columns`, "absent in a grid of row and column fields", spec.columns);
};

const tooltipSettings = objectOf<TooltipSpec>({
  axisLabels: boolean,
  pin: allowing(oneOf("click"), false),
  heading: (v, at) => {
    if (v !== false)
      throw refusal(
        at,
        "the chart's tooltip takes false (no heading); give parts to a mark's tooltip",
      );
  },
});

const interaction = objectOf<InteractionSpec>({
  ...interactionChecks,
  toolbar: boolean,
  clickable,
  select: allowing(oneOf("items", "series"), false),
  sync: textOr(
    objectOf<SyncSpec>({
      cursor: syncChannel(["x", "y"], cursorShow),
      viewport: syncChannel(["x", "y"]),
      selection: syncChannel(["x", "y", "xy"]),
      panels: allowing(objectOf<CursorShowSpec>(cursorShow), true, false),
    }),
  ),
});

const navigator = allowing(
  objectOf<NavigatorSpec>({
    height: numberThat(
      "a height of at least 16 pixels",
      (h) => h >= 16 && h < Number.POSITIVE_INFINITY,
    ),
    marks: (m, at) => {
      strings(m, at);
      (m as string[]).forEach((id, i, ids) => {
        if (ids.indexOf(id) !== i) fail(`${at}[${i}]`, "a mark id not listed before", id);
      });
    },
    halo,
    panel: string,
  }),
  true,
  false,
);

const alignGroup: Check = (g, at) => {
  if (typeof g !== "string" || g === "")
    throw refusal(
      at,
      `expected a name; received ${describe(g)}; name the group the charts share, such as "ops"`,
    );
};
const alignment = objectOf<AlignSpec>(
  {
    group: alignGroup,
    sides: (v, at) => {
      if (!Array.isArray(v) || v.length === 0)
        fail(at, 'a list of "left", "right", "top", or "bottom"', v);
      v.forEach((side, i) => {
        if (!["left", "right", "top", "bottom"].includes(side))
          throw refusal(
            `${at}[${i}]`,
            `expected "left", "right", "top", or "bottom"; received ${describe(side)}; name the plot's edges, not its axes`,
          );
        if (v.indexOf(side) !== i) throw refusal(at, `names "${side}" twice; list each side once`);
      });
    },
  },
  ["group"],
);

const animation = allowing(
  objectOf<AnimationSpec>({
    duration: numberThat("milliseconds, at least 0", (v) => v >= 0 && Number.isFinite(v)),
    values: boolean,
    easing: oneOf("cubic-out", "linear", "cubic-in-out"),
  }),
  true,
  false,
);

const rowBinding = objectOf<RowSelectionSpec>(
  {
    data: string,
    channel: written("a channel's name"),
    events: (e, at) => {
      strings(e, at);
      for (const [i, gesture] of (e as string[]).entries())
        oneOf("brush", "lasso", "click")(gesture, `${at}[${i}]`);
    },
    effect: oneOf("highlight", "none"),
    live: boolean,
    budget: positive,
    selection: formBy("kind", {
      predicate: objectOf({ kind: string, expression }, ["expression"]),
      rows: objectOf({ kind: string, rows: positions }, ["rows"]),
    }),
  },
  ["channel"],
);
const rowBindings = listOf("a binding or a list of them", rowBinding, 1);

/** The default scales of categories: what series and category fields read unnamed. */
const CATEGORY_SCALES = ["color", "symbol", "dash"];
/** The chart's `scales`, by name: those of x, y, and yRight, which `chart`'s short forms set too, and its own. */
function scales(v: unknown, path: string, chart: Record<string, unknown>): void {
  object(v, path);
  for (const [name, scale] of Object.entries(v)) {
    if (scale === undefined) continue;
    // A name that is not an identifier stays whole: `scales["p.99"]`.
    const at = /^[A-Za-z_$][\w$]*$/.test(name) ? `${path}.${name}` : quoted(path, name);
    if (CATEGORY_SCALES.includes(name) && isRecord(scale) && "range" in scale)
      throw refusal(
        at,
        `"${name}" is the scale marks read categories through by default, which a scale with a range does not map; give the channel scale another name, and name it in encode`,
      );
    if (!["x", "y", "yRight"].includes(name)) {
      namedScale(scale, at);
      continue;
    }
    scaleSettings(scale, at);
    // The band order is one setting, which the short form and the scale cannot both give.
    const short = chart[name] as Record<string, unknown> | undefined;
    const { order, domain } = scale as Record<string, unknown>;
    if (order !== undefined && short?.domain !== undefined)
      throw refusal(
        `${at}.order`,
        `"rows" orders bands by the rows, and ${name}.domain lists them; give one`,
      );
    if (domain !== undefined && short?.order !== undefined)
      throw refusal(
        `${name}.order`,
        `"rows" orders bands by the rows, and ${at}.domain lists them; give one`,
      );
  }
}

/** The words the chart writes itself, each holding its places (see options/messages.ts). */
const messages = objectOf<ChartMessages>(
  Object.fromEntries(
    Object.entries(MESSAGE_PLACES).map(([key, places]) => [
      key,
      (v: unknown, path: string) => {
        const [form, problem] = messageProblem(places, v) ?? [];
        if (problem)
          throw refusal(
            form === undefined ? path : form ? `${path}.${form}` : quoted(path, form),
            problem,
          );
      },
    ]),
  ) as ChecksOf<ChartMessages>,
);

/** A 3D chart's z axis, along its box and in the theme's look. */
const zAxis: Check = (v, path) => {
  if (isRecord(v) && v.style !== undefined)
    fail(`${path}.style`, "no style on a 3D chart's axes, which take the theme's", v.style);
  for (const option of ["place", "room"])
    if (isRecord(v) && v[option] !== undefined)
      throw refusal(
        `${path}.${option}`,
        `a 3D chart's axes are drawn along its box; drop ${option}`,
      );
  axis(v, path);
};

function checkChart(chart: unknown): asserts chart is ChartSpec {
  object(chart, "spec");
  // Later versions may mean what this herceg cannot draw, so they are
  // refused, whatever the handling of unknown properties.
  const version = chart.version;
  if (typeof version === "number" && Number.isInteger(version) && version > SPEC_VERSION) {
    const by = writer(chart.generator);
    throw refusal(
      "version",
      `the spec is version ${version}${by ? `, written by ${by},` : ""} and herceg ${VERSION} reads version ${SPEC_VERSION}; upgrade herceg to a release that reads version ${version}`,
      "unsupported",
    );
  }
  if (version !== undefined && version !== SPEC_VERSION)
    fail("version", `${SPEC_VERSION}, the version this herceg reads`, version);
  declaredAxes = Array.isArray(chart.yAxes)
    ? chart.yAxes.flatMap((axis) =>
        isRecord(axis) && typeof axis.name === "string" ? [axis.name] : [],
      )
    : [];
  listOf("an array of marks", mark)(chart.marks, "marks");
  properties(
    chart,
    "spec",
    {
      // Editors' and writers' notes, which change nothing drawn.
      $schema: string,
      generator: objectOf<GeneratorSpec>({ name: string, version: string, language: string }, [
        "name",
      ]),
      title,
      description: string,
      omissionCaption: boolean,
      width: positive,
      height: positive,
      data,
      x: xAxis,
      y: yAxis,
      yRight: chartAxis,
      yAxes: (v, path) => namedYAxes(v, path, chart.scales),
      panels,
      layout: layoutNode,
      facet,
      legend,
      scales: (v, path) => scales(v, path, chart),
      guides: guideList((scale) => {
        const declared = Array.isArray(chart.yAxes)
          ? (chart.yAxes as { name?: unknown; type?: unknown }[]).find(
              (axis) => axis?.name === scale,
            )
          : undefined;
        if (declared) return [declared.type, true];
        const own = chart.scales as Record<string, { type?: unknown } | undefined> | undefined;
        const short = ["x", "y", "yRight"].includes(scale) ? chart[scale] : undefined;
        return [own?.[scale]?.type ?? (short as { type?: unknown } | undefined)?.type];
      }),
      padding: insets,
      inspection,
      tooltip: allowing(
        (t, path) => {
          object(t, path);
          const { mode } = t;
          if (mode !== undefined)
            throw refusal(
              `${path}.mode`,
              `the mode is the inspection's; use inspection: { mode: ${typeof mode === "string" ? JSON.stringify(mode) : '"nearest-x"'} }`,
            );
          tooltipSettings(t, path);
          if (t.pin && chart.inspection === false)
            throw refusal(`${path}.pin`, "pins what the pointer inspects; drop inspection: false");
        },
        true,
        false,
      ),
      interaction,
      navigator,
      align: textOr(alignment, (a, path) => alignGroup(a, `${path}.group`)),
      animation,
      rowSelection: (v, path) => (Array.isArray(v) ? rowBindings : rowBinding)(v, path),
      renderer: oneOf("auto", "svg", "canvas"),
      theme,
      locale: string,
      messages,
      timeZone: string,
      weekStart: oneOf(...WEEKDAYS),
      projection,
      basemap: (v, path) => {
        const problem = basemapProblem(v, path, (at, key, known) =>
          unknownPaths?.push({ path: inSpec(at)!, known: [...known], key }),
        );
        if (problem) throw refusal(problem.path, problem.problem);
      },
      z: zAxis,
      camera,
      boxAspect,
      selection,
      viewport: scoped(view),
      visibility,
      drillRoot: scoped(drillRoot),
      fields: fieldDisplays,
    } satisfies ChecksOf<Omit<ChartSpec, "marks" | "version">>,
    ["marks", "version"],
  );
  checkTogether(chart as unknown as ChartSpec);
}

/** Refuses what no option is wrong in alone: what a chart's marks, panels, and other options say between them. */
function checkTogether(chart: ChartSpec): void {
  const { marks, panels = [], guides = [], interaction } = chart;
  for (const [i, item] of marks.entries()) {
    if (item.type === "violin" && item.split === true && item.series === undefined)
      fail(`marks[${i}].split`, "a series field for split violins", item.split);
    // Centered labels, stacked bars' by default, take no offset.
    const place = item.type === "bar" && isRecord(item.labels) && item.labels.place;
    if (
      place &&
      place.offset !== undefined &&
      (place.attachment ?? (item.stack ? "center" : "end")) === "center"
    )
      throw refusal(
        `marks[${i}].labels.place.offset`,
        'centered labels, stacked bars\' by default, take no offset; attach them at "start" or "end"',
      );
    if (item.type === "heatmap")
      for (const axis of ["x", "y"] as const)
        if (item[`${axis}Step`] !== undefined && item[`${axis}Banded`] === true)
          fail(`marks[${i}].${axis}Step`, `no ${axis}Step with ${axis}Banded`, item[`${axis}Step`]);
  }
  // A short form's side is one guide's: the guides may not list another there.
  for (const scale of ["x", "y"] as const) {
    const side = chart[scale]?.place?.side;
    const home = scale === "x" ? "bottom" : "left";
    if (
      side !== undefined &&
      guides.some(
        (guide) =>
          guide.type === "axis" && guide.scale === scale && (guide.place?.side ?? home) === side,
      )
    )
      throw refusal(
        `${scale}.place`,
        `guides list ${scale === "x" ? "an x" : "a y"} axis on the ${side} too; give its options in one of them`,
      );
  }
  // Dragging moves a network's nodes; a chart of other marks has none.
  if (interaction?.drag === true && !marks.some(({ type }) => type === "graph"))
    fail("interaction.drag", "a spec with a graph mark, whose nodes dragging moves", true);
  for (const [i, { id, interaction }] of panels.entries())
    if (
      interaction?.drag === true &&
      !marks.some((mark) => mark.type === "graph" && (mark.panel === id || mark.panel === "*"))
    )
      fail(
        `panels[${i}].interaction.drag`,
        "a panel with a graph mark, whose nodes dragging moves",
        true,
      );
  // Clickable rules name marks by id; a network's `where` says which of its
  // tables it reads, and other marks have one.
  const rules = interaction?.clickable;
  for (const [i, rule] of (Array.isArray(rules) ? (rules as ClickableRule[]) : []).entries()) {
    const path = `interaction.clickable[${i}]`;
    const mark = marks.find(({ id }) => id === rule.mark);
    if (!mark)
      throw refusal(
        `${path}.mark`,
        `no mark has id ${JSON.stringify(rule.mark)}; give the id of one of the marks`,
        "unknown-reference",
      );
    const problem = tableProblem(
      rule,
      mark.type === "graph",
      "nodes" in mark && mark.nodes !== undefined,
    );
    if (problem) throw refusal(`${path}.table`, problem);
  }
  // Gestures bound twice, keys the keyboard cursor takes, and brushes that
  // zoom where they select rows, as charts refuse them.
  const rows = [chart.rowSelection ?? []].flat() as RowSelectionSpec[];
  const brushesRows = rows.some(({ events }) => !events || events.includes("brush"));
  const bind = (settings: InteractionConfig | undefined, path: string) =>
    delegating(path, () => settings && new Bindings(settings, brushesRows, path));
  bind(interaction, "interaction");
  // A subplot's own settings, over the chart's, as charts compile them.
  for (const [i, panel] of panels.entries())
    bind(
      panel.interaction && panelInteraction(interaction, panel.interaction),
      `panels[${i}].interaction`,
    );
  // A projection places maps' marks, and a street map goes under them; a
  // chart of other marks has nothing to project.
  const mapped = marks.some(({ type }) => type === "geoshape" || type === "geopoint");
  if (chart.projection !== undefined && !mapped)
    fail(
      "projection",
      "a spec with geoshape or geopoint marks: a projection needs geoshape or geopoint marks",
      chart.projection,
    );
  if (chart.basemap !== undefined) {
    if (!mapped)
      throw refusal(
        "basemap",
        "a street map goes under maps, and the spec has none; add geoshape or geopoint marks, or remove basemap",
      );
    // Tiles are Web Mercator's: a map under them is drawn in it.
    const { projection } = chart;
    const type = typeof projection === "string" ? projection : projection?.type;
    if (type !== undefined && type !== "mercator")
      throw refusal("projection", MERCATOR_ONLY, "unsupported");
  }
  // A 3D chart's options mean nothing to other charts, which an older
  // reader might draw without them.
  const solid = marks.find(
    ({ type }) => type === "point3d" || type === "line3d" || type === "surface",
  );
  for (const name of ["z", "camera", "boxAspect"] as const)
    if (chart[name] !== undefined && !solid)
      fail(name, "a spec with point3d, line3d, or surface marks", chart[name]);
  if (chart.facet !== undefined && solid)
    throw refusal(
      "facet",
      `${solid.type} cannot split into facets; draw each group's marks in a panel of their own`,
      "unsupported",
    );
  // Marks name panels the chart has; with panels, every mark names one.
  const unpanelled = "the chart has no panels; drop it";
  if (chart.layout !== undefined && !chart.panels) throw refusal("layout", unpanelled);
  if (chart.facet !== undefined && chart.panels)
    throw refusal(
      "facet",
      "a chart with panels cannot also split into facets; put each group's marks in a panel of the layout, or facet a chart of its own",
      "unsupported",
    );
  const ids = new Set<unknown>(panels.map(({ id }) => id));
  for (const [i, { panel }] of marks.entries()) {
    if (!chart.panels && panel !== undefined) throw refusal(`marks[${i}].panel`, unpanelled);
    if (chart.panels && panel !== "*" && !ids.has(panel))
      fail(`marks[${i}].panel`, `"*" or the id of one of the panels`, panel);
  }
}
