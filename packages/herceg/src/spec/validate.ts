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
import { intlWrites, NUMBER_OPTIONS, TIME_OPTIONS } from "../format/intl-options.ts";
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
import { pointSizeForm } from "../marks/point.ts";
import { REGION_ROOM, regionFormError } from "../marks/region.ts";
import { ruleFormError, VERTICAL_ROOM } from "../marks/rule.ts";
import { treeFormError } from "../marks/tree-input.ts";
import { otherAxis } from "../marks/value-axis.ts";
import type { AxisType } from "../model/axis.ts";
import { Bindings } from "../model/bindings.ts";
import { tableProblem } from "../model/clickable.ts";
import { GUIDE_KIT } from "../model/guides.ts";
import type { InteractionConfig } from "../model/model.ts";
import { panelInteraction } from "../model/panel-interaction.ts";
import { closest } from "../options/closest.ts";
import { markAxisProblem } from "../options/mark-axis.ts";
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
  type BinaryColumnSpec,
  type BrushOptions,
  type CameraSpec,
  type CategoryColumnSpec,
  type ChartAxisSpec,
  type ChartSpec,
  type ClickableRule,
  type ColorbarSpec,
  type ColumnsSpec,
  type CursorShowSpec,
  type DerivedSpec,
  type GeneratorSpec,
  type GeometryColumnSpec,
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
  type ProjectionName,
  type ProjectionSpec,
  type RowSelectionSpec,
  type ScaleLimitsSpec,
  type ScaleSpec,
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
 * An error a check at `path` delegated to, whose message names its place
 * itself, given the path as checks walk the spec (see `refusal`).
 */
function delegated(path: string, error: unknown): ChartError {
  const refused = refusal(path, "");
  refused.message = (error as Error).message.replace(/^spec\./, "");
  return refused;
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

const string: Check = (v, path) => {
  if (typeof v !== "string") fail(path, "a string", v);
};
const field: Check = (v, path) => {
  if (typeof v !== "string") fail(path, "a field name", v);
};
const integer: Check = (v, path) => {
  if (!Number.isInteger(v)) fail(path, "a whole number", v);
};
/** A series field, or false for none: lines, areas, and bars infer one from a `color` field. */
const seriesField: Check = (v, path) => {
  if (typeof v !== "string" && v !== false) fail(path, "a field name, or false", v);
};
const fields: Check = (v, path) => {
  if (Array.isArray(v)) {
    if (v.length === 0) fail(path, "at least one field name", v);
    for (const [i, item] of v.entries()) field(item, `${path}[${i}]`);
  } else {
    field(v, path);
  }
};
const boolean: Check = (v, path) => {
  if (typeof v !== "boolean") fail(path, "true or false", v);
};
/** Where a mark stands in the bands beside other marks: true, false, or `{ group }` (see `Dodge`). */
const dodge: Check = (v, path) => {
  if (typeof v === "boolean") return;
  if (!isRecord(v)) fail(path, "true, false, or { group }", v);
  checkProperties(v, path, ["group"], {
    group: (g, at) => {
      if (typeof g !== "string" || g === "") fail(at, 'a name, such as "sales"', g);
    },
  });
};
/** An overlap group's name, which labels naming it share in their panel. */
const groupName: Check = (v, path) => {
  if (typeof v !== "string" || v === "") fail(path, "a group's name", v);
};
const finite: Check = (v, path) => {
  if (typeof v !== "number" || !Number.isFinite(v)) fail(path, "a finite number", v);
};
const positive: Check = (v, path) => {
  if (typeof v !== "number" || !(v > 0) || !Number.isFinite(v)) fail(path, "a positive number", v);
};
/** A violin's bandwidth: a positive number, or `{ method, adjust }` (see `ViolinBandwidth`). */
const violinBandwidth: Check = (v, path) => {
  if (typeof v === "number") return positive(v, path);
  if (!isRecord(v)) fail(path, "a positive number or { method, adjust }", v);
  properties(v, path, {
    method: (m, at) => {
      if (typeof m === "number") positive(m, at);
      else oneOf("nrd0", "scott", "silverman")(m, at);
    },
    adjust: positive,
  } satisfies ChecksOf<ViolinBandwidth>);
};
/** Grid lines: true or false, or { zIndex }, where they are painted among the marks. */
const grid: Check = (v, path) => {
  if (typeof v === "boolean") return;
  if (!isRecord(v)) fail(path, "true, false, or { zIndex }", v);
  properties(v, path, { zIndex: finite } satisfies ChecksOf<GridLinesSpec>);
};
const count: Check = (v, path) => {
  if (typeof v !== "number" || !Number.isInteger(v) || v < 1)
    fail(path, "a whole number of at least 1", v);
};
/** Colors as a list, or a scheme's name (resolved when the spec is loaded). */
const ramp: Check = (v, path) => {
  if (typeof v === "string") return;
  strings(v, path);
};
/** Two finite numbers, the first below the second. */
const range: Check = (v, path) => {
  if (
    !Array.isArray(v) ||
    v.length !== 2 ||
    !v.every((x) => typeof x === "number" && Number.isFinite(x)) ||
    !(v[0] < v[1])
  )
    fail(path, "two finite numbers, ascending", v);
};
/** A constant position or a field name. */
const position: Check = (v, path) => {
  if (typeof v !== "string" && (typeof v !== "number" || !Number.isFinite(v)))
    fail(path, "a finite number or a field name", v);
};
const width: Check = (v, path) => {
  if (typeof v !== "number" || !(v >= 0) || !Number.isFinite(v))
    fail(path, "a number of at least 0", v);
};
/** Pixels as a length: `{ px }`, 0 or more. */
const pixels: Check = (v, path) => {
  if (!isRecord(v)) fail(path, "{ px }, a length in pixels", v);
  checkProperties(v, path, ["px"], { px: width });
};
/** Room a scale keeps around its data: "auto", a share of its domain, or `{ px }`. */
const padding: Check = (v, path) => {
  if (v === "auto") return;
  if (typeof v === "number") {
    if (!(v >= 0 && v < 0.5)) fail(path, "a share of the domain from 0 up to 0.5, not 0.5", v);
    return;
  }
  if (!isRecord(v)) fail(path, '"auto", a share of the domain from 0 up to 0.5, or { px }', v);
  pixels(v, path);
};
const fraction: Check = (v, path) => {
  if (typeof v !== "number" || !(v >= 0 && v <= 1)) fail(path, "a number from 0 to 1", v);
};
/** A number strictly between 0 and 1. */
const share: Check = (v, path) => {
  if (typeof v !== "number" || !(v > 0 && v < 1)) fail(path, "a number between 0 and 1", v);
};
const strings: Check = (v, path) => {
  if (!Array.isArray(v)) fail(path, "an array of strings", v);
  for (const [i, item] of v.entries()) string(item, `${path}[${i}]`);
};
/** A theme's color ramp, which needs two stops to run between. */
const tokenRamp: Check = (value, at) => {
  strings(value, at);
  if ((value as string[]).length < 2) throw refusal(at, "expected at least two colors");
};
/** Values naming categories, null their missing one (a legend target's). */
const stringsOrNull: Check = (v, path) => {
  if (!Array.isArray(v)) fail(path, "an array of strings and null", v);
  for (const [i, item] of v.entries())
    if (item !== null && typeof item !== "string") fail(`${path}[${i}]`, "a string or null", item);
};
const numbers: Check = (v, path) => {
  if (!Array.isArray(v)) fail(path, "an array of numbers", v);
  for (const [i, item] of v.entries()) finite(item, `${path}[${i}]`);
};
const dash: Check = (v, path) => {
  if (typeof v === "string") oneOf("-", "--", ":", "-.")(v, path);
  else numbers(v, path);
};
/** Rows by position: a buffer index, or a list of whole numbers from 0. */
const positions: Check = (v, path) => {
  if (typeof v === "number") {
    if (!Number.isInteger(v) || v < 0) fail(path, "a buffer index or a list of row positions", v);
    return;
  }
  if (!Array.isArray(v)) fail(path, "a buffer index or a list of row positions", v);
  for (const [i, item] of v.entries())
    if (!Number.isInteger(item) || item < 0)
      fail(`${path}[${i}]`, "a row position, 0 or more", item);
};
const object: Check = (v, path) => {
  if (!isRecord(v)) fail(path, "an object", v);
};

/** Days of the week as specs name them. */
const WEEKDAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;

function oneOf(...values: readonly string[]): Check {
  return (v, path) => {
    if (!values.includes(v as string)) fail(path, either(values.map((x) => JSON.stringify(x))), v);
  };
}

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
const axesPreset: Check = (v, path) => {
  if (typeof v !== "boolean" && v !== "x" && v !== "y" && v !== "xy")
    fail(path, 'true, false, "x", "y", or "xy"', v);
};
const modifiers: Check = (v, path) => {
  if (!Array.isArray(v)) fail(path, "a list of keys held", v);
  for (const [i, key] of v.entries()) oneOf("shift", "ctrl", "alt", "meta")(key, `${path}[${i}]`);
};

/** The actions each gesture can perform (see `BindingSpec`). */
const ACTIONS: Record<string, readonly string[]> = {
  wheel: ["pan", "zoom", "pageScroll", "editBrush"],
  drag: ["pan", "brush", "pageScroll", "cursor", "orbit", "moveItem", "editBrush"],
  pinch: ["zoom", "pageScroll"],
  key: ["pan", "zoom", "reset", "clearBrush"],
  doubleClick: ["zoom", "reset", "clearBrush"],
};

const binding: Check = (v, path) => {
  object(v, path);
  const b = v as Record<string, unknown>;
  required(b, path, ["gesture", "action"], ["gesture", "action"]);
  properties(b, path, { gesture: object, action: object });
  const gesture = b.gesture as Record<string, unknown>;
  const type = gesture.type as string;
  const takes = ACTIONS[type];
  if (!takes) fail(`${path}.gesture.type`, either(Object.keys(ACTIONS).map((t) => `"${t}"`)), type);
  const checks: Record<string, Record<string, Check>> = {
    wheel: { axis: oneOf("x", "y"), modifiers, focused: boolean },
    drag: { button: oneOfNumbers(0, 1, 2), pointer: oneOf("mouse", "touch", "pen"), modifiers },
    pinch: {},
    key: { key: string, modifiers },
    doubleClick: { modifiers },
  };
  checkProperties(gesture, `${path}.gesture`, type === "key" ? ["key"] : [], {
    type: string,
    ...checks[type],
  });
  const action = b.action as Record<string, unknown>;
  const kind = action.type as string;
  if (!takes.includes(kind))
    fail(
      `${path}.action.type`,
      `an action a ${type} gesture performs: ${either(takes.map((t) => `"${t}"`))}`,
      kind,
    );
  const step: Check = (s, at) => {
    if (!Array.isArray(s) || s.length !== 2 || !s.every((x) => Number.isFinite(x)))
      fail(at, "two fractions of the view, across and up", s);
  };
  const actionChecks: Record<string, Record<string, Check>> = {
    pan: { axes: oneOf("x", "y", "xy"), step },
    zoom: { axes: oneOf("x", "y", "xy"), factor: positive },
    brush: { shape: oneOf("x", "y", "xy", "lasso"), zoom: boolean },
  };
  properties(action, `${path}.action`, { type: string, ...actionChecks[kind] });
};

function oneOfNumbers(...values: readonly number[]): Check {
  return (v, path) => {
    if (!values.includes(v as number)) fail(path, either(values.map(String)), v);
  };
}

const scaleLimits: Check = (v, path) => {
  object(v, path);
  properties(v as Record<string, unknown>, path, {
    extent: (e, at) => {
      const end = (x: unknown) => x === null || (typeof x === "number" && Number.isFinite(x));
      if (
        !Array.isArray(e) ||
        e.length !== 2 ||
        !e.every(end) ||
        (e[0] !== null && e[1] !== null && !(e[0] < e[1]))
      )
        fail(at, "two finite numbers, ascending, either of them null for no end", e);
    },
    edge: (e, at) => {
      if (typeof e === "boolean") return;
      object(e, at);
      properties(e as Record<string, unknown>, at, { threshold: width, hysteresis: width });
    },
  } satisfies ChecksOf<ScaleLimitsSpec>);
};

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

function syncChannel(cursor: boolean, ...scales: readonly string[]): Check {
  return (v, path) => {
    if (typeof v === "string") return;
    object(v, path);
    checkProperties(v as Record<string, unknown>, path, ["group"], {
      group: string,
      scale: oneOf(...scales),
      panel: string,
      ...(cursor && cursorShow),
    });
  };
}

const brushShape = oneOf("x", "y", "xy", "lasso");

/** A range of a selection or a view: two finite numbers, or null for none. */
const ends: Check = (v, path) => {
  if (v === null) return;
  if (!Array.isArray(v) || v.length !== 2 || !v.every((x) => Number.isFinite(x)))
    fail(path, "two finite numbers, or null", v);
};

/** A pair of a value field and a series field's value, by its parts (`SeriesPair`). */
const seriesPair: Check = (v, path) => {
  object(v, path);
  checkProperties(v as Record<string, unknown>, path, ["field", "value"], {
    field: string,
    value: (value: unknown, at: string) => {
      if (value !== null && typeof value !== "string") fail(at, "a string, or null", value);
    },
  } satisfies ChecksOf<SeriesPair>);
};

/**
 * A part of an item's name after its mark's (`ItemPart`): a field's
 * missing category is `{ missing }` alone.
 */
const itemPart: Check = (v, path) => {
  if (isRecord(v))
    checkProperties(v, path, ["missing"], {
      missing: string,
    } satisfies ChecksOf<MissingCategory>);
  else if (!isItemPart(v)) fail(path, ITEM_PART, v);
};

/** A series reference's name (`SeriesReference.series`): null for the series of rows missing its category; a pair, its two parts. */
const seriesReferenced: Check = (name, path) => {
  if (isRecord(name)) seriesPair(name, path);
  else if (name !== null && typeof name !== "string")
    fail(path, "a string, null, or a pair { field, value }", name);
};

/** An item reference's name (`ItemReference.item`): the parts of its key after its mark's. */
const itemReferenced: Check = (parts, path) => {
  if (!Array.isArray(parts)) fail(path, "the parts of the item's name after its mark's", parts);
  for (const [k, part] of parts.entries()) itemPart(part, `${path}[${k}]`);
};

/** A list of keys, or of references to a mark's items or series (`ItemReference`, `SeriesReference`). */
function keysOr(reference: "item" | "series"): Check {
  return (v, path) => {
    if (!Array.isArray(v)) fail(path, `a list of keys, or of { mark, ${reference} }`, v);
    for (const [i, entry] of v.entries()) {
      const at = `${path}[${i}]`;
      if (typeof entry === "string") continue;
      object(entry, at);
      checkProperties(entry as Record<string, unknown>, at, ["mark", reference], {
        mark: string,
        [reference]: reference === "series" ? seriesReferenced : itemReferenced,
      });
    }
  };
}

/**
 * `interaction.clickable`: true, false, or rules, each by its shape; the
 * marks they name are checked with the marks (see `checkChart`).
 */
const clickable: Check = (v, path) => {
  if (typeof v === "boolean") return;
  if (!Array.isArray(v))
    fail(path, "true, false, or a list of rules { mark, item, series, where }", v);
  for (const [i, rule] of v.entries()) {
    const at = `${path}[${i}]`;
    object(rule, at);
    checkProperties(rule as Record<string, unknown>, at, ["mark"], {
      mark: string,
      item: itemReferenced,
      series: seriesReferenced,
      where: expression,
      table: oneOf("nodes", "links"),
    } satisfies ChecksOf<ClickableRule>);
  }
};

/** The chart's selection (`ChartSelection`), or null for none. */
const selection: Check = (v, path) => {
  if (v === null) return;
  object(v, path);
  const kind = (v as { kind?: unknown }).kind;
  if (kind !== "brush" && kind !== "items" && kind !== "series")
    fail(`${path}.kind`, '"brush", "items", or "series"', kind);
  const checks: Record<string, Record<string, Check>> = {
    brush: {
      x: ends,
      y: ends,
      lasso: (l, at) => {
        if (l === null) return;
        if (!Array.isArray(l)) fail(at, "a list of [x, y] pairs, or null", l);
        for (const [i, point] of l.entries()) ends(point, `${at}[${i}]`);
      },
      panel: string,
      yScale: string,
    },
    items: { items: keysOr("item") },
    series: { series: keysOr("series") },
  };
  checkProperties(
    v as Record<string, unknown>,
    path,
    kind === "brush" ? ["kind"] : ["kind", kind],
    {
      kind: string,
      ...checks[kind],
    },
  );
};

/** A state of the chart's, or one per panel (`{ panels }`), each as `each` checks it. */
function scoped(each: Check): Check {
  return (v, path) => {
    if (isRecord(v) && "panels" in v) {
      checkProperties(v, path, ["panels"], {
        panels: (p, at) => {
          object(p, at);
          for (const [key, state] of Object.entries(p as Record<string, unknown>))
            each(state, `${at}.${key}`);
        },
      });
    } else each(v, path);
  };
}

/** A view (`ViewState`): a range per axis, or null where not zoomed. */
const view: Check = (v, path) => {
  object(v, path);
  properties(v as Record<string, unknown>, path, {
    x: ends,
    y: ends,
    yRight: ends,
    yAxes: (axes, at) => {
      object(axes, at);
      for (const [name, range] of Object.entries(axes as object))
        ends(range, `${at}[${JSON.stringify(name)}]`);
    },
  });
};

/** What is hidden (`VisibilityState`). */
const visibility: Check = (v, path) => {
  object(v, path);
  checkProperties(v as Record<string, unknown>, path, ["hidden"], {
    hidden: strings,
    panels: (p, at) => {
      object(p, at);
      for (const [key, own] of Object.entries(p as Record<string, unknown>)) {
        object(own, `${at}.${key}`);
        checkProperties(own as Record<string, unknown>, `${at}.${key}`, ["hidden", "shown"], {
          hidden: strings,
          shown: strings,
        });
      }
    },
  });
};

/** A drill root: an item key, names from the top (null a missing value's), or null. */
const drillRoot: Check = (v, path) => {
  if (v !== null && typeof v !== "string") stringsOrNull(v, path);
};

/** A brush: its shape, or its shape with its settings (`BrushOptions`). */
const brush: Check = (v, path) => {
  if (typeof v === "string") return brushShape(v, path);
  object(v, path);
  checkProperties(v as Record<string, unknown>, path, ["shape"], {
    shape: brushShape,
    edit: boolean,
    clear: (c, at) => {
      if (c !== false) oneOf("click", "double-click")(c, at);
    },
  } satisfies ChecksOf<BrushOptions>);
  const { shape, edit } = v as BrushOptions;
  if (shape === "lasso" && edit)
    throw refusal(`${path}.edit`, "lassos are not moved or resized; drop edit");
};

/** What a chart's `interaction` and a panel's own check alike: all but `sync` and `select`, the chart's. */
const interactionChecks = {
  pan: axesPreset,
  zoom: axesPreset,
  brush,
  bindings: (v, at) => {
    if (!Array.isArray(v)) fail(at, "a list of bindings", v);
    for (const [k, item] of v.entries()) binding(item, `${at}[${k}]`);
  },
  limits: (v, at) => {
    object(v, at);
    properties(v as Record<string, unknown>, at, {
      x: scaleLimits,
      y: scaleLimits,
      yRight: scaleLimits,
      // Those of the chart's `yAxes`, by name.
      yAxes: (named, path) => {
        object(named, path);
        for (const [name, limits] of Object.entries(named as Record<string, unknown>)) {
          const to = `${path}[${JSON.stringify(name)}]`;
          if (!declaredAxes.includes(name))
            throw refusal(to, undeclaredProblem(name, declaredAxes), "unknown-reference");
          scaleLimits(limits, to);
        }
      },
    } satisfies ChecksOf<ViewLimitsSpec>);
  },
  rotate: boolean,
  drag: boolean,
} satisfies ChecksOf<PanelInteractionSpec>;

const curve = oneOf("linear", "step", "step-before", "step-after", "monotone");

/** A portable expression: a literal, or an array of an operator and its operands. */
const expression: Check = (v, path) => {
  if (v === null || typeof v === "number" || typeof v === "string" || typeof v === "boolean")
    return;
  if (!Array.isArray(v) || typeof v[0] !== "string")
    fail(path, 'an expression: a literal or ["operator", ...operands]', v);
  for (let i = 1; i < v.length; i++) expression(v[i], `${path}[${i}]`);
};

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
  return (v, path) => {
    if (!Array.isArray(v)) fail(path, "a list of operations", v);
    for (const [i, item] of v.entries()) {
      const at = `${path}[${i}]`;
      object(item, at);
      const operation = item as Record<string, unknown>;
      // A table holds several values as missing: `only` tells them apart where groups keep it.
      if (operation.op === "only")
        throw refusal(
          `${at}.op`,
          '"only" is not one derived tables compute; give the rows to groups or totals, which tell several values from none',
        );
      checkProperties(operation, at, needsField ? ["op", "field", "as"] : ["op", "as"], {
        op: oneOf(...ops),
        field,
        as: field,
      });
    }
  };
}

/** Bins along one axis: a count, `{ step, start }`, or edges. */
const binSpec: Check = (v, path) => {
  if (typeof v === "number" || Array.isArray(v)) {
    checkBins(v, path);
    return;
  }
  if (!isRecord(v)) fail(path, "a bin count, { step, start }, or a list of edges", v);
  checkProperties(v, path, ["step"], { step: positive, start: finite });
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
const groupOps =
  (kind: "groups" | "totals"): Check =>
  (v, path) => {
    object(v, path);
    for (const [name, item] of Object.entries(v as Record<string, unknown>)) {
      const at = `${path}.${name}`;
      object(item, at);
      const { op } = item as Record<string, unknown>;
      if (
        typeof op === "string" &&
        (AGGREGATE_OPS as readonly string[]).includes(op) &&
        !GROUP_OPS.includes(op)
      )
        throw refusal(
          `${at}.op`,
          `"${op}" is not one ${kind} keep; use ${either(GROUP_OPS)}, or a derived table's aggregate`,
        );
      checkProperties(
        item as Record<string, unknown>,
        at,
        op === "count" ? ["op"] : ["op", "field"],
        {
          op: oneOf(...GROUP_OPS),
          field,
        } satisfies ChecksOf<GroupOpSpec>,
      );
    }
  };

/** A view's channels: listed, or all but those excluded. */
const viewSelection: Check = (v, path) => {
  object(v, path);
  const selection = v as Record<string, unknown>;
  if (selection.channels !== undefined && selection.excluding !== undefined)
    throw refusal(path, "give channels or excluding, not both");
  properties(selection, path, {
    channels: strings,
    excluding: (e, at) => (typeof e === "string" ? undefined : strings(e, at)),
  } satisfies ChecksOf<ViewSelectionSpec>);
};

/** The steps of a derived table. */
const transforms: Check = (v, path) => {
  if (!Array.isArray(v)) fail(path, "a list of transforms", v);
  for (const [i, item] of v.entries()) {
    const at = `${path}[${i}]`;
    object(item, at);
    const step = item as Record<string, unknown>;
    const kind = Object.keys(TRANSFORMS).find((name) => step[name] !== undefined);
    if (!kind) fail(at, `a transform (${Object.keys(TRANSFORMS).join(", ")})`, item);
    const { required: keys, checks } = TRANSFORMS[kind]!;
    required(step, at, keys, Object.keys(checks));
    // A step naming two transforms is ambiguous; other keys are unknown.
    const other = Object.keys(step).find((key) => key !== kind && Object.hasOwn(TRANSFORMS, key));
    if (other) throw refusal(`${at}.${other}`, `a step is one transform, here ${kind}`);
    properties(step, at, checks);
  }
};

/** Options only number or only date formatting reads, to tell which a format is for. */
const NUMBER_FORMAT =
  /^(m(ax|in)imum|notation|style|currency|unit|compactDisplay|signDisplay|useGrouping|roundingMode)/;
const TIME_FORMAT =
  /^(year|month|day|hour|minute|second|weekday|era|timeZoneName|hour12|hourCycle|dateStyle|timeStyle|fractionalSecondDigits|dayPeriod)$/;

/** Checks an axis' Intl format options by constructing the formatter they are for. */
function format(type: unknown): Check {
  return (v, path) => {
    object(v, path);
    if ("fiscal" in (v as object))
      throw refusal(
        `${path}.fiscal`,
        'Intl options write no fiscal year; give { time: "%Y Q%q" } with fiscal, or drop fiscal',
      );
    const keys = Object.keys(v as object);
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
    for (const key of keys)
      if (!known.includes(key)) unknownPaths?.push({ path: inSpec(`${path}.${key}`)!, known, key });
  };
}

/**
 * A position scale's `domain`: its two ends, or on a scale of no `type`
 * (an axis of categories), its categories in their bands' order, each once.
 */
function positionDomain(type: unknown): Check {
  return (d, p) => {
    if (type === undefined && Array.isArray(d) && d.length > 0 && typeof d[0] !== "number") {
      categories(d, p);
      if (new Set(d).size !== d.length) fail(p, "each category once", d);
      return;
    }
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

/** The checks of an axis' options. */
function axisChecks(spec: Record<string, unknown>): ChecksOf<AxisSpec> {
  return {
    type: oneOf("linear", "log", "time"),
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

/** Pixels a guide takes beside the plots (`Room`): a fixed room, or `{ min, max }` with min no more than max. */
const room: Check = (v, path) => {
  if (typeof v === "number") return width(v, path);
  object(v, path);
  properties(v as Record<string, unknown>, path, { min: width, max: width });
  const { min = 0, max = Number.POSITIVE_INFINITY } = v as { min?: number; max?: number };
  if (min > max)
    throw refusal(
      path,
      `expected finite pixels of at least 0, or { min, max } with min no more than max; received { min: ${min}, max: ${max} }`,
    );
};

/**
 * Where an axis of x, y, or yRight goes, a short form's or a guide's
 * (`place`): `{ side }`, one of `sides`, as `rule` says.
 */
function axisPlace(sides: readonly string[], rule: string): Check {
  return (v, path) => {
    object(v, path);
    checkProperties(v as Record<string, unknown>, path, ["side"], {
      side: (side, at) => {
        if (!sides.includes(side as string))
          throw refusal(at, `${rule}; received ${describe(side)}`);
      },
    });
  };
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
        finest: (finest, at) => {
          try {
            checkFinest(finest, type as AxisType | undefined, at);
          } catch (error) {
            throw delegated(at, error);
          }
        },
      });
    }
    if ("count" in v) return checkProperties(v, path, ["count"], { count: positive });
    if ("values" in v)
      return checkProperties(v, path, ["values"], {
        values: (list, at) => {
          if (!Array.isArray(list)) fail(at, "a list of values", list);
          list.forEach((value, i) => {
            if (
              !(typeof value === "string" || (typeof value === "number" && Number.isFinite(value)))
            )
              fail(`${at}[${i}]`, "a finite number, epoch milliseconds, or a category", value);
          });
        },
      });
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
        try {
          calendarInterval(e as string, at);
        } catch (error) {
          throw delegated(at, error);
        }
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
const fiscal: Check = (v, path) => {
  object(v, path);
  checkProperties(v as Record<string, unknown>, path, ["start"], {
    start: (s, at) => {
      if (!(Number.isInteger(s) && (s as number) >= 1 && (s as number) <= 12))
        fail(at, "a month from 1 to 12", s);
    },
    name: oneOf("end", "start"),
  });
};

/** The writer of a format checks the values of its settings (format/patterns.ts, format/units.ts). */
const written: Check = () => {};

/** Each format form's settings. */
const FORMATS: Record<string, Record<string, Check>> = {
  number: { number: written, prefix: written, suffix: written },
  time: { time: written, fiscal },
  duration: { duration: written, maxUnits: written, decimals: written },
  si: { si: written, decimals: written },
  binary: { binary: written, decimals: written },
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
    if (!isRecord(v)) return intl(v, path);
    let form: string;
    try {
      form = formOf(v, path);
    } catch (error) {
      throw delegated(path, error);
    }
    if (form === "intl") return intl(v, path);
    properties(v, path, FORMATS[form]!);
    if (form === "time" && (type === "linear" || type === "log"))
      fail(`${path}.time`, '{ number: "..." } or Intl number options on a number axis', v.time);
    if (form !== "time" && type === "time")
      fail(`${path}.${form}`, '{ time: "..." } or Intl date options on a time axis', v[form]);
    // The writer reads the form's own settings; others are noted as unknown.
    const own = Object.fromEntries(Object.keys(FORMATS[form]!).map((key) => [key, v[key]]));
    try {
      formatWriter(GUIDE_KIT, own, form === "time", "UTC", undefined, path);
    } catch (error) {
      throw delegated(path, error);
    }
  };
}

/** A setting a field display may reset with `false`, else checked by `check`. */
function orFalse(check: Check): Check {
  return (v, path) => {
    if (v !== false) check(v, path);
  };
}

/** A part of a link: text, `{ field }`, or `{ value: true }`. */
const linkPart: Check = (v, path) => {
  if (typeof v === "string") return;
  object(v, path);
  const part = v as Record<string, unknown>;
  if ((part.field === undefined) === (part.value === undefined))
    throw refusal(path, "a part is text, { field }, or { value: true }; give one");
  properties(part, path, {
    field,
    value: (x, at) => {
      if (x !== true) fail(at, "true", x);
    },
  });
};
const linkParts: Check = (v, path) => {
  if (!Array.isArray(v)) fail(path, "a list of parts", v);
  for (const [i, part] of v.entries()) linkPart(part, `${path}[${i}]`);
};

/** A color fields give values: text, which surfaces read as CSS. */
const displayColor: Check = (v, path) => {
  if (typeof v !== "string" || v === "") fail(path, "a color", v);
};

/** Mappings of values to text and colors: each by value, by a range, or by a regular expression. */
const valueMappings: Check = (v, path) => {
  if (!Array.isArray(v)) fail(path, "a list of mappings", v);
  for (const [i, item] of v.entries()) {
    const at = `${path}[${i}]`;
    object(item, at);
    const mapping = item as Record<string, unknown>;
    if (["value", "between", "regex"].filter((key) => mapping[key] !== undefined).length !== 1)
      throw refusal(at, "a mapping matches by value, between, or regex; give one");
    if (mapping.text === undefined && mapping.color === undefined)
      throw refusal(at, "give text, color, or both");
    checkProperties(mapping, at, [], {
      value: (x, p) => {
        if (typeof x !== "string" && !Number.isFinite(x)) fail(p, "text or a finite number", x);
      },
      between: (x, p) => {
        const problem = rangeProblem(x);
        if (problem) throw refusal(p, problem);
      },
      regex: (x, p) => {
        string(x, p);
        const problem = regexProblem(x as string);
        if (problem) throw refusal(p, problem);
      },
      text: string,
      color: displayColor,
    } satisfies ChecksOf<ValueMapping>);
  }
};

/** Thresholds: steps ascending by value, each with a color; a mode and a base color. */
const thresholds: Check = (v, path) => {
  object(v, path);
  checkProperties(v as Record<string, unknown>, path, ["steps"], {
    mode: oneOf("absolute", "percent"),
    base: displayColor,
    steps: (list, at) => {
      if (!Array.isArray(list) || list.length === 0)
        fail(at, "a list of steps, { value, color } each", list);
      for (const [i, item] of list.entries()) {
        const where = `${at}[${i}]`;
        object(item, where);
        const step = item as Record<string, unknown>;
        checkProperties(step, where, ["value", "color"], {
          value: finite,
          color: displayColor,
        } satisfies ChecksOf<ThresholdStep>);
        const previous = i > 0 ? (list[i - 1] as { value: number }).value : undefined;
        if (previous !== undefined && !((step.value as number) > previous))
          throw refusal(
            `${where}.value`,
            `steps ascend; ${step.value} follows ${previous}; order the steps by value`,
          );
      }
    },
  } satisfies ChecksOf<Thresholds>);
};

/** How missing values show: text, or text and a color. */
const missingDisplay: Check = (v, path) => {
  if (typeof v === "string") return;
  object(v, path);
  const shown = v as Record<string, unknown>;
  if (shown.text === undefined && shown.color === undefined)
    throw refusal(path, "give text, color, or both");
  properties(shown, path, { text: string, color: displayColor } satisfies ChecksOf<MissingDisplay>);
};

/** A field display's settings. */
const DISPLAY: ChecksOf<FieldDisplay> = {
  label: orFalse(string),
  description: orFalse(string),
  missing: orFalse(missingDisplay),
  several: orFalse(string),
  format: orFalse(axisFormat(undefined)),
  min: orFalse(finite),
  max: orFalse(finite),
  mappings: orFalse(valueMappings),
  thresholds: orFalse(thresholds),
  includeMissingCategory: boolean,
  expectMissing: boolean,
  link: orFalse((v, path) => {
    object(v, path);
    checkProperties(v as Record<string, unknown>, path, ["url"], {
      url: (url, at) => {
        if (typeof url !== "string") linkParts(url, at);
        const problem = urlProblem(url as string | readonly unknown[]);
        if (problem) throw refusal(at, problem);
      },
      text: linkParts,
    } satisfies ChecksOf<FieldLink>);
  }),
};

/** Refuses a display giving bounds out of order. */
function bounded({ min, max }: FieldDisplay, path: string): void {
  if (typeof min === "number" && typeof max === "number" && !(min < max))
    throw refusal(`${path}.min`, `${min} is not below max ${max}; give min below max`);
}

/** Which fields a rule applies to: a name, or names, a regular expression, kinds, and a table's name. */
const fieldMatch: Check = (v, path) => {
  if (typeof v === "string") return;
  object(v, path);
  if (Object.keys(v as object).length === 0)
    throw refusal(path, "{} matches every field; drop match for that");
  properties(v as Record<string, unknown>, path, {
    field: fields,
    regex: (x, at) => {
      string(x, at);
      const problem = regexProblem(x as string);
      if (problem) throw refusal(at, problem);
    },
    kind: (x, at) => {
      const kind = oneOf(...KINDS);
      if (!Array.isArray(x)) return kind(x, at);
      if (x.length === 0) fail(at, "at least one kind", x);
      for (const [i, one] of x.entries()) kind(one, `${at}[${i}]`);
    },
    table: string,
  });
};

/**
 * Field displays: by field name, or rules in order. A rule matching kinds
 * and naming no field refuses settings none of its kinds takes; what
 * needs the data (a named field's kind) is checked where charts read it.
 */
const fieldDisplays: Check = (v, path) => {
  if (!Array.isArray(v)) {
    object(v, path);
    for (const [name, display] of Object.entries(v as object)) {
      const at = `${path}${keyPath(name)}`;
      object(display, at);
      properties(display as Record<string, unknown>, at, DISPLAY);
      bounded(display as FieldDisplay, at);
    }
    return;
  }
  for (const [i, item] of v.entries()) {
    const at = `${path}[${i}]`;
    object(item, at);
    const rule = item as Record<string, unknown>;
    properties(rule, at, { match: fieldMatch, ...DISPLAY } satisfies ChecksOf<FieldRuleSpec>);
    bounded(rule as FieldDisplay, at);
    const match = rule.match as
      | { field?: unknown; kind?: DisplayedKind | DisplayedKind[] }
      | undefined;
    if (typeof match === "object" && match.kind !== undefined && match.field === undefined)
      try {
        checkKinds(rule, typeof match.kind === "string" ? [match.kind] : match.kind, at);
      } catch (error) {
        throw delegated(at, error);
      }
  }
};

/** Tick marks: their direction and length. */
const tickMark: Check = (v, path) => {
  if (v === false) return;
  object(v, path);
  properties(v as Record<string, unknown>, path, {
    direction: oneOf("out", "in", "cross"),
    length: width,
  } satisfies ChecksOf<TickMarkSpec>);
};

/** A turn of labels: degrees from -90 (reading up) to 90 (reading down). */
const angle: Check = (v, path) => {
  if (typeof v !== "number" || !(v >= -90 && v <= 90)) fail(path, "degrees from -90 to 90", v);
};

/**
 * Tick labels: rotation, overlap policy, row, priority, repeats, context, and ends
 * (a colorbar's are refused as its guide is compiled, with inside and gap).
 */
const tickLabels: Check = (v, path) => {
  if (v === false) return;
  object(v, path);
  properties(v as Record<string, unknown>, path, {
    ends: oneOf("room", "hide"),
    rotation: (r, at) => {
      if (typeof r === "number") return angle(r, at);
      object(r, at);
      checkProperties(r as Record<string, unknown>, at, ["candidates"], {
        candidates: (c, where) => {
          if (!Array.isArray(c) || c.length === 0) fail(where, "a list of angles", c);
          for (const [i, turn] of c.entries()) angle(turn, `${where}[${i}]`);
        },
      });
    },
    overlap: oneOf("show", "hide", "stagger", "wrap"),
    row: (r, at) => {
      if (!Number.isInteger(r) || (r as number) < 0) fail(at, "a row: 0, 1, 2, ...", r);
    },
    priority: finite,
    duplicates: oneOf("hide", "show"),
    context: boolean,
    inside: boolean,
    gap: width,
  } satisfies ChecksOf<AxisLabelsSpec>);
};

/**
 * Which panels share a scale: a name, the rows or columns of a layout
 * grid, or panels by id (checked against the layout as panels load).
 */
const scope: Check = (v, path) => {
  if (typeof v === "string") return oneOf("chart", "panel", "row", "column")(v, path);
  if (!isRecord(v))
    fail(path, '"chart", "panel", "row", "column", { layout, by }, or { panels }', v);
  if ("panels" in v) return checkProperties(v, path, ["panels"], { panels: strings });
  checkProperties(v, path, ["layout", "by"], { layout: string, by: oneOf("row", "column") });
};
/** Where panels sharing a scale label it. */
const labelRepeat = oneOf("outer", "all");

/**
 * A y axis (`chart`, the chart's y or yRight, whose scale panels may share),
 * or a panel's or a 3D chart's axis.
 */
function anyAxis(v: unknown, path: string, chart: boolean): void {
  object(v, path);
  const spec = v as Record<string, unknown>;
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
  const { place, ...rest } = v as Record<string, unknown>;
  if (place !== undefined) AXIS_PLACES.y!(place, `${path}.place`);
  anyAxis(rest, path, true);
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
  for (const [k, item] of v.entries()) {
    const at = `${path}[${k}]`;
    object(item, at);
    const spec = item as Record<string, unknown>;
    // Bands are y's and yRight's: a named axis measures numbers or times.
    const { order: _, ...checks } = axisChecks(spec);
    checkProperties(spec, at, ["name", "place"], {
      ...checks,
      domain: positionDomain(spec.type ?? "linear"),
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
  for (const [name, own] of Object.entries(v as Record<string, unknown>)) {
    const at = `${path}[${JSON.stringify(name)}]`;
    const k = declaredAxes.indexOf(name);
    if (k < 0) throw refusal(at, undeclaredProblem(name, declaredAxes), "unknown-reference");
    for (const key of CHART_KEYS)
      if (isRecord(own) && own[key] !== undefined)
        throw refusal(`${at}.${key}`, chartKeyProblem(key, k));
    axis(own, at);
  }
};

const xAxis: Check = (v, path) => {
  object(v, path);
  const spec = v as Record<string, unknown>;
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
      if (typeof v !== "boolean") {
        object(v, at);
        properties(v as Record<string, unknown>, at, { minSpacing: positive });
      }
      if (v !== false && spec.breaks === undefined)
        fail(at, "time-axis breaks when seams are enabled", v);
    },
  } satisfies ChecksOf<XAxisSpec>);
};

const THEMES = ["light", "dark", "high-contrast", "high-contrast-dark", "auto"];

/** Space around a box: one number of pixels, or one per side. */
const insets: Check = (v, path) => {
  if (typeof v === "number") return width(v, path);
  object(v, path);
  properties(v as Record<string, unknown>, path, {
    top: width,
    right: width,
    bottom: width,
    left: width,
  });
};

const halo: Check = (v, path) => {
  if (v === false || v === "auto") return;
  if (!isRecord(v)) fail(path, '"auto", false, or an object with a color', v);
  checkProperties(v, path, ["color"], { color: string, width, opacity: fraction });
};

const textBox: Check = (v, path) => {
  if (v === false) return;
  if (!isRecord(v)) fail(path, "false or an object with fill", v);
  checkProperties(v, path, ["fill"], {
    fill: string,
    stroke: string,
    strokeWidth: width,
    radius: width,
  } satisfies ChecksOf<TextBox>);
};

/** A font weight: a whole number from 1 to 1000. */
const weight: Check = (w, at) => {
  if (typeof w !== "number" || !Number.isInteger(w) || w < 1 || w > 1000)
    fail(at, "a whole number from 1 to 1000, such as 400 or 600", w);
};

/** A text style, its `verticalAlign` checked by `verticalAlign`. */
function textStyleOf(verticalAlign: Check): Check {
  return (v, path) => {
    object(v, path);
    properties(v as Record<string, unknown>, path, {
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
    } satisfies ChecksOf<LabelStyle>);
  };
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

const strokeStyle: Check = (v, path) => {
  object(v, path);
  properties(v as Record<string, unknown>, path, strokeChecks);
};

/** A fill and an outline: the brush's paint. */
const paintStyle: Check = (v, path) => {
  object(v, path);
  properties(v as Record<string, unknown>, path, {
    ...strokeChecks,
    fill: string,
    fillOpacity: fraction,
    strokeOpacity: fraction,
  } satisfies ChecksOf<PaintStyle>);
};

/** The checks of each style role. */
const ROLES = {
  text: roleStyle,
  title: roleStyle,
  panelTitle: roleStyle,
  axisTitle: roleStyle,
  tickLabel: roleText('tick labels align "top", "middle", or "bottom" at their ticks'),
  legendLabel: roleStyle,
  legendTitle: roleStyle,
  plot: (v, path) => {
    object(v, path);
    properties(v as Record<string, unknown>, path, {
      fill: string,
      stroke: string,
      strokeWidth: width,
    } satisfies ChecksOf<PlotStyle>);
  },
  grid: strokeStyle,
  axisLine: strokeStyle,
  tick: strokeStyle,
  crosshair: strokeStyle,
  inspectionOutline: strokeStyle,
  brush: paintStyle,
  line: (v, path) => {
    object(v, path);
    properties(v as Record<string, unknown>, path, { strokeWidth: positive });
  },
  bar: (v, path) => {
    object(v, path);
    properties(v as Record<string, unknown>, path, { radius: width });
  },
  tooltip: (v, path) => {
    object(v, path);
    properties(v as Record<string, unknown>, path, { fill: string, stroke: string });
  },
} satisfies ChecksOf<StyleRoles>;

/** Styles of `roles` only: a guide's or a panel's, which style what it draws. */
function rolesOf<K extends keyof StyleRoles>(roles: readonly K[]): Check {
  const checks = Object.fromEntries(roles.map((role) => [role, ROLES[role]])) as Record<K, Check>;
  return (v, path) => {
    object(v, path);
    properties(v as Record<string, unknown>, path, checks);
  };
}

const AXIS_ROLES = ["axisLine", "tick", "tickLabel", "axisTitle", "grid"] as const;
const axisStyle = rolesOf(AXIS_ROLES);

const theme: Check = (v, path) => {
  if (typeof v === "string") return oneOf(...THEMES)(v, path);
  object(v, path);
  properties(v as Record<string, unknown>, path, {
    extends: oneOf(...THEMES),
    tokens: (t, at) => {
      object(t, at);
      properties(t as Record<string, unknown>, at, {
        background: string,
        text: string,
        muted: string,
        grid: string,
        axis: string,
        palette: (value, at) => {
          strings(value, at);
          if (!(value as string[]).length) throw refusal(at, "expected at least one color");
        },
        sequential: tokenRamp,
        diverging: tokenRamp,
        rise: string,
        fall: string,
      } satisfies ChecksOf<ThemeTokens>);
    },
    style: (r, at) => {
      object(r, at);
      properties(r as Record<string, unknown>, at, ROLES);
    },
  } satisfies ChecksOf<ThemeSpec>);
};

const sides = oneOf("top", "right", "bottom", "left");
/** Sides of a rectangle, each once, such as those of its outline that are drawn. */
const sideList: Check = (v, path) => {
  if (!Array.isArray(v)) fail(path, 'a list of sides, such as ["top", "bottom"]', v);
  for (const [i, side] of v.entries()) sides(side, `${path}[${i}]`);
  if (new Set(v).size !== v.length) fail(path, "each side once", v);
};

/** Where a guide goes: on a side outside the plots, or inside a plot. */
const place: Check = (v, path) => {
  object(v, path);
  const spec = v as Record<string, unknown>;
  const where = { scope: oneOf("chart", "panel"), panel: string };
  if (spec.inside !== undefined) {
    if (spec.side !== undefined) fail(path, "side or inside, not both", v);
    properties(spec, path, {
      inside: oneOf(
        "top-left",
        "top",
        "top-right",
        "right",
        "bottom-right",
        "bottom",
        "bottom-left",
        "left",
      ),
      inset: width,
      ...where,
    } satisfies ChecksOf<InsidePlace>);
    return;
  }
  checkProperties(spec, path, ["side"], {
    side: sides,
    align: oneOf("start", "center", "end"),
    offset: width,
    ...where,
  } satisfies ChecksOf<SidePlace>);
};

/** A chart's title: its text, or its text with its place and style. */
const title: Check = (v, path) => {
  if (typeof v === "string") return;
  if (!isRecord(v)) fail(path, "a string or an object with text", v);
  checkProperties(v, path, ["text"], {
    text: string,
    maxLines: count,
    place: (p, at) => {
      object(p, at);
      checkProperties(p as Record<string, unknown>, at, ["side"], {
        side: oneOf("top", "bottom"),
      });
    },
    style: textStyle,
  } satisfies ChecksOf<TitleSpec>);
};

const panelTitle: Check = (v, path) => {
  if (typeof v === "string") return;
  if (!isRecord(v)) fail(path, "a string or an object with text", v);
  checkProperties(v, path, ["text"], {
    text: string,
    style: textStyle,
  } satisfies ChecksOf<PanelTitleSpec>);
};

const legend: Check = (v, path) => {
  if (typeof v === "boolean") return;
  if (!isRecord(v)) fail(path, "true, false, or an object", v);
  properties(v, path, legendOptions(v, path) satisfies ChecksOf<LegendSpec>);
};

/** A legend's title: its text, or its text and style. */
const legendTitle: Check = (v, path) => {
  if (typeof v === "string") return;
  if (!isRecord(v)) fail(path, "a string or an object with text", v);
  checkProperties(v, path, ["text"], { text: string, style: textStyle });
};

/**
 * A scale a guide shows (a mark's, by its id and the channel, or one of
 * the chart's `scales` by name) or, where `whole`, a mark whole by its id.
 */
function reference(whole: boolean): Check {
  return (v, path) => {
    object(v, path);
    const ref = v as Record<string, unknown>;
    const named = "scale" in ref;
    if (named && ("mark" in ref || "channel" in ref))
      fail(path, "a mark's scale, { mark, channel }, or a scale's name, { scale }; not both", v);
    const required = named
      ? ["scale"]
      : whole && !("channel" in ref)
        ? ["mark"]
        : ["mark", "channel"];
    checkProperties(ref, path, required, {
      mark: string,
      channel: oneOf("series", "color", "size", "symbol"),
      scale: string,
    } satisfies ChecksOf<LegendInclude>);
  };
}
const scaleRef = reference(false);

/** A legend entry's swatch: a line, a box, a symbol, or several. */
const swatch: Check = (v, path) => {
  object(v, path);
  const spec = v as Record<string, unknown>;
  const opacity = { opacity: fraction };
  switch (spec.type) {
    case "line":
      return checkProperties(spec, path, ["stroke"], {
        type: string,
        stroke: string,
        strokeWidth: width,
        dash,
        ...opacity,
      });
    case "rect":
      return checkProperties(spec, path, ["fill"], {
        type: string,
        fill: string,
        stroke: string,
        ...opacity,
      });
    case "symbol":
      return checkProperties(spec, path, ["fill"], {
        type: string,
        symbol: symbolName,
        fill: string,
        stroke: string,
        size: positive,
        ...opacity,
      });
    case "composite":
      return checkProperties(spec, path, ["parts"], {
        type: string,
        parts: (parts, at) => {
          if (!Array.isArray(parts) || parts.length === 0) fail(at, "a list of swatches", parts);
          for (const [i, part] of parts.entries()) swatch(part, `${at}[${i}]`);
        },
      });
    default:
      fail(`${path}.type`, '"line", "rect", "symbol", or "composite"', spec.type);
  }
};

/** A legend entry of your own. */
const legendEntry: Check = (v, path) => {
  object(v, path);
  const spec = v as Record<string, unknown>;
  checkProperties(spec, path, ["key", "label"], {
    key: string,
    label: string,
    swatch,
    sample: (s, at) => {
      object(s, at);
      checkProperties(s as Record<string, unknown>, at, ["mark"], { mark: string });
      if (spec.swatch !== undefined) fail(at, "a swatch or a sample, not both", s);
    },
    targets: (t, at) => {
      if (!Array.isArray(t)) fail(at, "a list of targets, such as { mark }", t);
      for (const [i, target] of t.entries()) {
        const where = `${at}[${i}]`;
        object(target, where);
        const spec = target as Record<string, unknown>;
        if ("scale" in spec && ("mark" in spec || "field" in spec))
          fail(
            where,
            "a mark's rows, { mark, field, values }, or a scale's, { scale, values }; not both",
            target,
          );
        checkProperties(
          spec,
          where,
          "scale" in spec
            ? ["scale", "values"]
            : "field" in spec || "values" in spec
              ? ["mark", "field", "values"]
              : ["mark"],
          {
            mark: string,
            field,
            values:
              "scale" in spec
                ? (list, at) => {
                    // A scale's values name pairs by their parts, too.
                    if (!Array.isArray(list)) fail(at, "an array of values", list);
                    for (const [k, value] of list.entries())
                      if (isRecord(value)) seriesPair(value, `${at}[${k}]`);
                      else if (value !== null && typeof value !== "string")
                        fail(`${at}[${k}]`, "a string, null, or a pair { field, value }", value);
                  }
                : stringsOrNull,
            scale: string,
          } satisfies ChecksOf<LegendTarget>,
        );
      }
    },
  } satisfies ChecksOf<LegendEntrySpec>);
};

/** The checks of a legend's layout options, as the short form and legend guides take them. */
function legendOptions(spec: Record<string, unknown>, path: string) {
  if (spec.columns !== undefined && spec.rows !== undefined)
    fail(`${path}.rows`, "columns or rows, not both", spec.rows);
  return {
    place,
    columns: count,
    rows: count,
    order: oneOf("row", "column"),
    title: legendTitle,
    include: references,
    exclude: references,
    entries: (v: unknown, at: string) => {
      if (!Array.isArray(v)) fail(at, "a list of entries", v);
      const keys = new Set<unknown>();
      for (const [i, entry] of v.entries()) {
        legendEntry(entry, `${at}[${i}]`);
        const key = (entry as LegendEntrySpec).key;
        if (keys.has(key)) fail(`${at}[${i}].key`, "a key no other entry has", key);
        keys.add(key);
      }
    },
    swatches: oneOf("mark"),
    room: (v: unknown, at: string) => {
      if (isRecord(spec.place) && "inside" in spec.place)
        throw refusal(at, "a legend inside a plot takes no room; place it on a side");
      room(v, at);
    },
    maxShare: (v: unknown, at: string) => {
      if (typeof v !== "number" || !Number.isFinite(v) || v <= 0 || v > 1)
        throw refusal(
          at,
          "expected a finite number greater than 0 and at most 1; give a share such as 1 / 3",
        );
      if (spec.room !== undefined)
        throw refusal(at, "cannot be combined with room; drop room or maxShare");
      if (
        spec.panel !== undefined ||
        (isRecord(spec.place) && ("inside" in spec.place || spec.place.scope === "panel"))
      )
        throw refusal(
          at,
          "a limit applies to a legend beside the whole chart; drop maxShare, or place the legend beside the chart",
        );
    },
    style: rolesOf(["legendLabel", "legendTitle", "tickLabel"]),
    action: (v: unknown, at: string) => {
      if (v !== false) oneOf("hide", "select")(v, at);
    },
  };
}

/**
 * The chart's guides: axes, legends, and colorbars, each with an id no
 * other has; axes of x go above or below the plots, of y beside them.
 * `typeOf` gives the type the chart declares for a scale, and with it
 * whether the scale is a value axis of `yAxes`.
 */
function guideList(typeOf: (scale: string) => [type: unknown, named?: boolean]): Check {
  return (v, path) => {
    if (!Array.isArray(v)) fail(path, "a list of guides", v);
    const ids = new Set<unknown>();
    for (const [i, item] of v.entries()) {
      const at = `${path}[${i}]`;
      object(item, at);
      const guide = item as Record<string, unknown>;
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
        properties(guide, at, {
          type: string,
          id: string,
          scale: scaleRef,
          place,
          title: legendTitle,
          ticks: ticks("linear"),
          format: axisFormat("linear"),
          tick: tickMark,
          labels: tickLabels,
          layers: tickLayers("linear"),
          length: positive,
          thickness: positive,
          show: boolean,
          style: rolesOf(["tick", "tickLabel", "legendTitle"]),
        } satisfies ChecksOf<ColorbarSpec>);
      } else fail(`${at}.type`, '"axis", "legend", or "colorbar"', guide.type);
    }
  };
}

const include = reference(true);

/** What a legend includes or excludes: scales and marks. */
const references = (v: unknown, at: string) => {
  if (!Array.isArray(v)) fail(at, "a list of scales or marks, such as { mark, channel }", v);
  for (const [i, ref] of v.entries()) include(ref, `${at}[${i}]`);
};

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
  if (own && typeof scale === "string" && ["linear", "log", "time"].includes(type as string))
    required(guide, path, ["place"], Object.keys(guide));
  checkProperties(guide, path, ["scale"], {
    type: string,
    id: string,
    scale: (v, at) => {
      // A name, before the scale it names is looked up.
      if (typeof v !== "string" || (own && !["linear", "log", "time"].includes(type as string)))
        fail(
          at,
          '"x", "y", "yRight", a value axis of yAxes, or a position scale of the chart\'s scales',
          v,
        );
    },
    place: (p, at) => {
      if (!own) return AXIS_PLACES[named ? "y" : (scale as string)]!(p, at);
      object(p, at);
      checkProperties(p as Record<string, unknown>, at, ["side"], { side: sides });
    },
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
const track: Check = (v, path) => {
  if (typeof v === "number") return positive(v, path);
  if (!isRecord(v)) fail(path, "a weight, { weight, min }, or { px }", v);
  if ("px" in v) return checkProperties(v, path, ["px"], { px: positive });
  checkProperties(v, path, ["weight"], { weight: positive, min: width });
};
const tracks: Check = (v, path) => {
  if (!Array.isArray(v) || v.length === 0) fail(path, "a list of tracks", v);
  for (const [i, item] of v.entries()) track(item, `${path}[${i}]`);
};
const wholeFromZero: Check = (v, path) => {
  if (!Number.isInteger(v) || (v as number) < 0) fail(path, "a whole number from 0", v);
};
const insetSize: Check = (v, path) => {
  if (!isRecord(v)) fail(path, "{ fraction } or { px }", v);
  if ("px" in v) return checkProperties(v, path, ["px"], { px: positive });
  checkProperties(v, path, ["fraction"], {
    fraction: (f, at) => {
      if (typeof f !== "number" || !(f > 0 && f <= 1)) fail(at, "a fraction above 0, at most 1", f);
    },
  });
};
/** Where an inset goes: inside its parent's plot, or with an anchor at a position of fractions or pixels. */
const insetPlace: Check = (v, path) => {
  object(v, path);
  const spec = v as Record<string, unknown>;
  if (spec.inside !== undefined)
    return checkProperties(spec, path, ["inside"], {
      inside: oneOf(
        "top-left",
        "top",
        "top-right",
        "right",
        "bottom-right",
        "bottom",
        "bottom-left",
        "left",
      ),
      inset: width,
    });
  const coordinate: Check = (c, at) => {
    if (!isRecord(c) || !("fraction" in c || "px" in c))
      fail(at, "{ fraction } or { px }, of the plot or the chart", c);
    const frame = oneOf("plot", "chart");
    if ("px" in c) return checkProperties(c, at, ["px"], { px: finite, frame, offset: finite });
    checkProperties(c, at, ["fraction"], { fraction: finite, frame, offset: finite });
  };
  checkProperties(spec, path, ["at"], {
    at: (p, at) => {
      object(p, at);
      checkProperties(p as Record<string, unknown>, at, ["x", "y"], {
        x: coordinate,
        y: coordinate,
      });
    },
    anchor: oneOf("top-left", "top-right", "bottom-left", "bottom-right", "center"),
  });
};
const insetList: Check = (v, path) => {
  if (!Array.isArray(v)) fail(path, "a list of insets", v);
  for (const [i, item] of v.entries()) {
    const at = `${path}[${i}]`;
    object(item, at);
    checkProperties(item as Record<string, unknown>, at, ["panel"], {
      panel: string,
      place: insetPlace,
      width: insetSize,
      height: insetSize,
      indicator: (d, where) => {
        if (typeof d === "boolean") return;
        object(d, where);
        properties(d as Record<string, unknown>, where, {
          connectors: boolean,
          style: strokeStyle,
        } satisfies ChecksOf<InsetIndicatorSpec>);
      },
      insets: insetList,
    } satisfies ChecksOf<InsetSpec>);
  }
};
/** A layout: a grid of cells, or one panel with its insets. */
const layoutNode: Check = (v, path) => {
  object(v, path);
  const node = v as Record<string, unknown>;
  if (node.type === "panel")
    return checkProperties(node, path, ["panel"], {
      type: string,
      panel: string,
      insets: insetList,
    } satisfies ChecksOf<PanelLayoutSpec>);
  if (node.type !== "grid") fail(`${path}.type`, '"grid" or "panel"', node.type);
  properties(node, path, {
    type: string,
    id: string,
    rows: tracks,
    columns: tracks,
    cells: (c, at) => {
      if (!Array.isArray(c)) fail(at, "a list of cells", c);
      for (const [i, cell] of c.entries()) {
        object(cell, `${at}[${i}]`);
        checkProperties(
          cell as Record<string, unknown>,
          `${at}[${i}]`,
          ["row", "column", "content"],
          {
            row: wholeFromZero,
            column: wholeFromZero,
            rowSpan: count,
            columnSpan: count,
            content: layoutNode,
          } satisfies ChecksOf<LayoutCellSpec>,
        );
      }
    },
    gap: layoutGap,
  } satisfies ChecksOf<GridLayoutSpec>);
};

/** Pixels between rows and between columns: one for both, or each its own. */
const layoutGap: Check = (g, at) => {
  if (typeof g === "number") return width(g, at);
  object(g, at);
  properties(g as Record<string, unknown>, at, { row: width, column: width });
};

/** An axis' or colorbar's tick layers on a scale of `type`, each with an id of its own. */
function tickLayers(type: unknown): Check {
  return (v, at) => {
    if (!Array.isArray(v)) fail(at, "a list of tick layers", v);
    const ids = new Set<unknown>(["major"]);
    for (const [i, layer] of v.entries()) {
      const where = `${at}[${i}]`;
      object(layer, where);
      checkProperties(layer as Record<string, unknown>, where, ["id"], {
        id: string,
        ticks: ticks(type),
        format: axisFormat(type),
        tick: tickMark,
        labels: tickLabels,
        style: rolesOf(["tick", "tickLabel"]),
      } satisfies ChecksOf<AxisLayerSpec>);
      const id = (layer as { id: unknown }).id;
      if (ids.has(id))
        fail(
          `${where}.id`,
          id === "major" ? 'a name other than "major", the own ticks' : "a name no other layer has",
          id,
        );
      ids.add(id);
    }
  };
}

/** A position scale's settings in `scales`. */
const scaleSettings: Check = (v, path) => {
  object(v, path);
  const spec = v as Record<string, unknown>;
  properties(spec, path, {
    type: oneOf("linear", "log", "time"),
    domain: positionDomain(spec.type),
    order: bandOrder(spec),
    nice: boolean,
    zero: boolean,
    scope,
    padding,
    tooltipFormat: axisFormat(spec.type),
  } satisfies ChecksOf<ScaleSpec>);
};

/**
 * A channel scale in `scales`: a continuous map of numbers onto widths,
 * opacities, sizes, or colors (`range`), as the feature compiler checks
 * it (`channelScaleProblem`), which also checks each reader's outputs.
 */
const channelScale: Check = (v, path) => {
  oneOf("linear", "log", "sqrt")((v as { type?: unknown }).type, `${path}.type`);
  properties(v as Record<string, unknown>, path, {
    type: oneOf("linear", "log", "sqrt"),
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
  } satisfies ChecksOf<ChannelScaleSpec>);
};

/**
 * A scale of the chart's own: of categories ("ordinal"), of values that
 * are their own outputs ("identity"), of positions, its `type` given, or
 * for a channel other than position (with a `range`).
 */
const namedScale: Check = (v, path) => {
  object(v, path);
  if ("range" in (v as object)) return channelScale(v, path);
  const { type } = v as { type?: unknown };
  if (type === "sqrt")
    throw refusal(
      `${path}.range`,
      'required, as a "sqrt" scale maps numbers onto a channel; give range, its outputs at the domain\'s ends',
    );
  if (type === "identity")
    return checkProperties(v as Record<string, unknown>, path, ["type"], {
      type: string,
    } satisfies ChecksOf<IdentityScaleSpec>);
  if (type === "linear" || type === "log" || type === "time") return scaleSettings(v, path);
  ordinalScale(v, path);
};

/** Categories in order: text, and null for the missing category's place (see `includeMissingCategory`). */
const categories: Check = (v, path) => {
  if (!Array.isArray(v)) fail(path, "an array of categories", v);
  for (const [i, item] of (v as unknown[]).entries())
    if (typeof item !== "string" && item !== null) fail(`${path}[${i}]`, "text, or null", item);
};

/** A scale of categories in `scales`: its domain, fixed outputs, and output for others. */
const ordinalScale: Check = (v, path) => {
  object(v, path);
  const output: Check = (o, at) => {
    if (typeof o !== "string" && typeof o !== "number" && !Array.isArray(o))
      fail(at, "a color, a shape, a dash, or a number", o);
    if (Array.isArray(o)) numbers(o, at);
  };
  const type = (t: unknown, at: string) => {
    if (t !== "ordinal")
      fail(
        at,
        '"ordinal", "identity", a position scale\'s "linear", "log", or "time", or with a range a channel scale\'s "linear", "log", or "sqrt"',
        t,
      );
  };
  type((v as { type?: unknown }).type, `${path}.type`);
  properties(v as Record<string, unknown>, path, {
    type,
    scope: oneOf("chart", "panel"),
    domain: (d, at) => {
      if (!Array.isArray(d)) fail(at, "an array of categories", d);
      for (const [i, item] of d.entries())
        if (isRecord(item)) seriesPair(item, `${at}[${i}]`);
        else if (typeof item !== "string" && item !== null)
          fail(`${at}[${i}]`, "text, null, or a pair { field, value }", item);
    },
    map: (m, at) => {
      if (!Array.isArray(m)) {
        object(m, at);
        for (const [key, value] of Object.entries(m as Record<string, unknown>))
          output(value, `${at}.${JSON.stringify(key)}`);
        return;
      }
      // Entries name pairs by their parts, which a record's keys cannot.
      const seen = new Map<string, number>();
      for (const [i, entry] of m.entries()) {
        const where = `${at}[${i}]`;
        if (!Array.isArray(entry) || entry.length !== 2)
          fail(where, 'a [value, output] entry, such as ["North", "#4269ad"]', entry);
        const [value, given] = entry as [unknown, unknown];
        if (value === null)
          throw refusal(
            `${where}[0]`,
            "null names no category; place the missing category with null in domain, or give its field's display a missing color",
          );
        if (isRecord(value)) seriesPair(value, `${where}[0]`);
        else if (typeof value !== "string")
          fail(`${where}[0]`, "a category, or a pair { field, value }", value);
        output(given, `${where}[1]`);
        const key = ordinalKey(value as OrdinalValue);
        const first = seen.get(key);
        if (first !== undefined)
          throw refusal(
            `${where}[0]`,
            `this value already has an output at map[${first}]; give it one output`,
          );
        seen.set(key, i);
      }
    },
    unknown: output,
  } satisfies ChecksOf<OrdinalScaleSpec>);
};

/** A tree's fields: a path of category fields, or node and parent fields. */
/** What treemaps and sunbursts both take: the tree, its paint, its levels, and its breadcrumbs. */
function hierarchyChecks(): Record<
  | "path"
  | "node"
  | "parent"
  | "value"
  | "panel"
  | "tooltip"
  | "color"
  | "leaf"
  | "branch"
  | "fillOpacity"
  | "sort"
  | "levels"
  | "breadcrumbs",
  Check
> {
  const look: Check = (v, path) => {
    object(v, path);
    properties(v as Record<string, unknown>, path, {
      fill: string,
      fillOpacity: fraction,
      opacity: fraction,
    } satisfies ChecksOf<TreeLook>);
  };
  return {
    panel: string,
    tooltip: tooltipOf(true, false),
    path: (v, path) => {
      if (!Array.isArray(v) || v.length === 0) fail(path, "a list of at least one field", v);
      for (const [i, item] of (v as unknown[]).entries()) field(item, `${path}[${i}]`);
    },
    node: field,
    parent: field,
    value: field,
    color: field,
    leaf: look,
    branch: look,
    fillOpacity: (v, path) => {
      if (typeof v === "number") return fraction(v, path);
      if (!isRecord(v)) fail(path, "a number from 0 to 1, or { measure, range }", v);
      for (const key of ["measure", "range"])
        if (v[key] === undefined) throw missing(path, key, undefined);
      properties(v, path, {
        measure: oneOf("share", "value", "depth"),
        range: (r, at) => {
          if (!Array.isArray(r) || r.length !== 2)
            fail(at, "[from, to], two numbers from 0 to 1", r);
          for (const [i, x] of (r as unknown[]).entries()) fraction(x, `${at}[${i}]`);
        },
      });
    },
    sort: oneOf("value", "input"),
    levels: count,
    breadcrumbs: boolean,
  };
}

/** A tree's labels: true, false, or what they say and how, with the placement its kind takes. */
function treeLabels(placement: Record<string, Check>): Check {
  return (v, path) => {
    if (typeof v === "boolean") return;
    object(v, path);
    const l = v as Record<string, unknown>;
    if (l.overlap !== undefined)
      throw refusal(`${path}.overlap`, "names show where they fit; drop overlap");
    properties(l, path, { ...placement, content: labelContent, style: textStyle });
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
  };
}

/** Properties `mark` checks for every mark. */
type CommonKey = "type" | "data" | "id";

/** Placement properties of the marks whose specs have them. */
// A mark's value axis is checked with the chart's yAxes before the rest (see `mark`).
const markAxis: Check = () => {};
const repeat = oneOf("repeat");
/** What a mark's drawing is cut to. */
const clip: Check = (v, path) => {
  if (v !== "plot" && v !== "chart" && v !== false) fail(path, '"plot", "chart", or false', v);
};
/**
 * Where a mark draws. Heatmaps, contours, and 2D histograms take `axis`
 * here though their specs leave it out, so that their marks refuse the
 * right axis with why.
 */
/** A mark's look where a selection holds it, or does not (`selected`, `unselected`). */
const look: Check = (v, path) => {
  object(v, path);
  properties(v as Record<string, unknown>, path, {
    ...strokeChecks,
    fill: string,
    fillOpacity: fraction,
    strokeOpacity: fraction,
    radius: positive,
  } satisfies ChecksOf<Look>);
};
const placement = {
  axis: markAxis,
  facet: repeat,
  panel: string,
  clip,
  zIndex: finite,
  pick: boolean,
  inspect: boolean,
};
/** Looks of marks drawing rows, items, and series a selection holds (annotations draw none). */
const looks = { selected: look, unselected: look, partial: look };
/**
 * A 3D mark's `zIndex`, which its spec leaves out: read, so that its mark
 * refuses any but 0 with why (checkDepthOrder).
 */
const depthOrder = { zIndex: finite };
/** A mark's `legend`: only `false`, which leaves it out of the legends. */
const legended: Check = (v, path) => {
  if (v !== false) fail(path, "false, which leaves the mark out of the legends", v);
};

/** A total's format: a number format. */
const totalFormat: Check = (f, at) => {
  axisFormat(undefined)(f, at);
  const form = formOf(f as object, at);
  if (form === "time" || (form === "intl" && !intlWrites(f as object, "number")))
    throw refusal(at, "totals are numbers; give a number format");
};

/**
 * What a mark's tooltips show of its rows: fields, by name or with a label
 * and format, a row of parts in place of each point's name and value, and
 * parts heading a tooltip of one of its points; trees' parts take
 * `{ path: true }` too (`tree`), and series marks' tooltips a reading's
 * `total` (`totals`).
 */
const tooltipOf =
  (tree: boolean, totals: boolean): Check =>
  (v, path) => {
    object(v, path);
    const parts: Check = (list, at) => {
      if (!Array.isArray(list) || list.length === 0) return labelContent(list, at);
      for (const [i, part] of list.entries()) {
        const one = `${at}[${i}]`;
        if (!isRecord(part) || !("path" in part)) labelPart(part, one);
        else if (!tree)
          throw refusal(
            `${one}.path`,
            "only treemaps' and sunbursts' nodes have levels; give { series: true } or { field }",
          );
        else properties(part, one, { path: yes, separator: string, style: partStyle });
      }
    };
    properties(v as Record<string, unknown>, path, {
      content: parts,
      heading: (h, at) => {
        if (h === false)
          throw refusal(
            at,
            "no heading is the chart's choice; give heading: false to the chart's tooltip",
          );
        parts(h, at);
      },
      total: (t, at) => {
        if (!totals)
          throw refusal(
            at,
            "only lines, filled areas, bars, and points total their points; drop total",
          );
        if (t === true) return;
        if (!isRecord(t)) fail(at, "true, or { label, format }", t);
        properties(t, at, { label: string, format: totalFormat });
      },
      fields: (list, at) => {
        if (!Array.isArray(list)) fail(at, "an array of fields", list);
        list.forEach((entry, i) => {
          if (typeof entry === "string") return;
          if (!isRecord(entry)) fail(`${at}[${i}]`, "a field name or an object", entry);
          checkProperties(entry, `${at}[${i}]`, ["field"], {
            field,
            label: string,
            format: axisFormat(undefined),
          });
        });
      },
    });
  };
const tooltip = tooltipOf(false, false);
const seriesTooltip = tooltipOf(false, true);

/** A coordinate's share of a frame, or its pixels: a number, or a number field's `{ field }`. */
const amount: Check = (v, path) => {
  if (!isRecord(v)) return finite(v, path);
  checkProperties(v, path, ["field"], { field });
};

/**
 * A coordinate: a value on a scale, a field, a fraction of a frame, or
 * pixels (each a constant or a field's), with an offset.
 */
const coordinate: Check = (v, path) => {
  object(v, path);
  const c = v as Record<string, unknown>;
  const kind = ["data", "field", "fraction", "px"].filter((key) => key in c);
  if (kind.length !== 1)
    fail(path, "one of { data }, { field }, { fraction }, or { px }, with an offset", v);
  const frame = oneOf("plot", "chart");
  properties(c, path, {
    data: (d, at) => {
      if (typeof d !== "string" && !(typeof d === "number" && Number.isFinite(d)))
        fail(at, "a number or a category's value", d);
    },
    field,
    fraction: amount,
    px: amount,
    scale: string,
    frame,
    offset: finite,
  });
  if ((kind[0] === "data" || kind[0] === "field") && "frame" in c)
    fail(`${path}.frame`, "absent for values on a scale", c.frame);
  if ((kind[0] === "fraction" || kind[0] === "px") && "scale" in c)
    fail(`${path}.scale`, "absent for fractions and pixels", c.scale);
};

/** A layout item's names from the top: category values, or a category field's `{ field }`. */
const itemNames: Check = (v, path) => {
  if (!Array.isArray(v) || v.length === 0)
    fail(path, 'a list of names from the top, such as ["Europe", { field: "country" }]', v);
  for (const [i, name] of v.entries()) {
    if (typeof name === "string") continue;
    if (!isRecord(name)) fail(`${path}[${i}]`, "a name, or { field }", name);
    checkProperties(name, `${path}[${i}]`, ["field"], { field });
  }
};

/** An item of a layout mark: the mark's id and the item's names. */
const itemRef: Check = (v, path) => {
  object(v, path);
  checkProperties(v as Record<string, unknown>, path, ["mark", "item"], {
    mark: string,
    item: itemNames,
  } satisfies ChecksOf<ItemRef>);
};

/** A place on a layout item's box along an axis: its start, middle, or end, with an offset. */
const itemCoordinate: Check = (v, path) => {
  checkProperties(v as Record<string, unknown>, path, ["item"], {
    item: itemRef,
    at: oneOf("start", "center", "end"),
    offset: finite,
  } satisfies ChecksOf<ItemCoordinate>);
};

/** A coordinate, or a place on a layout item's box. */
const annotationCoordinate: Check = (v, path) =>
  isRecord(v) && "item" in v ? itemCoordinate(v, path) : coordinate(v, path);

/** An annotation's place along an axis: a value, a field's name, a coordinate, or a place on an item. */
const annotationPlace: Check = (v, path) =>
  isRecord(v) ? annotationCoordinate(v, path) : position(v, path);

/** A place at each step of a field's thresholds: the field, and the table whose field it is. */
const thresholdPlace: Check = (v, path) => {
  object(v, path);
  checkProperties(v as Record<string, unknown>, path, ["thresholds"], {
    thresholds: field,
    table: string,
  } satisfies ChecksOf<ThresholdPlace>);
};

/** A rule's place: an annotation's, or at a field's thresholds. */
const rulePlace: Check = (v, path) =>
  isRecord(v) && "thresholds" in v ? thresholdPlace(v, path) : annotationPlace(v, path);

/** Text following a layout item: the mark, the item's names, an anchor of its box, and an offset. */
const itemAnchor: Check = (v, path) => {
  checkProperties(v as Record<string, unknown>, path, ["mark", "item", "at"], {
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
    offset: (o, at) => {
      object(o, at);
      properties(o as Record<string, unknown>, at, { x: finite, y: finite });
    },
  } satisfies ChecksOf<ItemAnchor>);
};

/** What a label's place holds: along what it labels, outside the plot or not, its offset. */
const PLACE = {
  attachment: oneOf("start", "center", "end"),
  side: oneOf("top", "right", "bottom", "left"),
  outside: boolean,
  reserve: boolean,
  offset: finite,
} satisfies ChecksOf<LabelPlaceSpec>;

/** Where a label goes beside what it labels. */
const labelPlace: Check = (p, at) => {
  object(p, at);
  properties(p as Record<string, unknown>, at, PLACE);
};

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
  trackRoom(p as Record<string, unknown>, at);
  properties(p as Record<string, unknown>, at, {
    ...PLACE,
    room,
  } satisfies ChecksOf<TrackLabelPlaceSpec>);
};

/** A part's look over its label's: the block's halo, box, and alignment are refused. */
const partStyle: Check = (v, path) => {
  object(v, path);
  const style = v as Record<string, unknown>;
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

/** A part of a label's text: literal text, a field's value, the series' name, the value, or a field's label. */
/** `true`, as flags of parts are. */
const yes: Check = (t, at) => {
  if (t !== true) fail(at, "true", t);
};

const labelPart: Check = (v, path) => {
  if (typeof v === "string") return;
  object(v, path);
  const part = v as Record<string, unknown>;
  if (["field", "series", "value", "label"].filter((key) => key in part).length !== 1)
    fail(path, "text, { field }, { series: true }, { value: true }, or { label }", v);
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
};

/**
 * A series mark's name: text, or parts: literal text, `{ series: true }`,
 * a field's value (`{ field }`), or a field's label (`{ label }`). Which
 * fields a name reads is checked where charts draw it.
 */
const seriesName: Check = (v, path) => {
  if (typeof v === "string") return;
  if (!Array.isArray(v) || v.length === 0)
    fail(path, 'text, or a list of parts, such as [{ series: true }, " p99"]', v);
  for (const [i, part] of v.entries()) {
    const at = `${path}[${i}]`;
    if (typeof part === "string") continue;
    object(part, at);
    const keys = Object.keys(part as object);
    if ("value" in (part as object))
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
    properties(part as Record<string, unknown>, at, {
      series: (t, p) => {
        if (t !== true) fail(p, "true", t);
      },
      field,
      label: field,
      seriesPart: oneOf("field", "series"),
    } satisfies ChecksOf<Exclude<NamePart, string>>);
  }
};

/**
 * Pairs' names of their own: each pair by its parts, once. Which value
 * fields a mark has is checked where charts draw it.
 */
const pairNames: Check = (v, path) => {
  if (!Array.isArray(v))
    fail(
      path,
      'a list of names, such as [{ field: "cost", value: "South", name: "Southern costs" }]',
      v,
    );
  const seen = new Map<string, number>();
  for (const [i, entry] of v.entries()) {
    const at = `${path}[${i}]`;
    object(entry, at);
    const named = entry as Record<string, unknown>;
    checkProperties(named, at, ["field", "value", "name"], {
      field,
      value: (value: unknown, where: string) => {
        if (value !== null && typeof value !== "string") fail(where, "a string, or null", value);
      },
      name: string,
    } satisfies ChecksOf<PairName>);
    const key = ordinalKey(named as unknown as SeriesPair);
    const first = seen.get(key);
    if (first !== undefined)
      throw refusal(at, `this pair already has a name at pairNames[${first}]; give it one name`);
    seen.set(key, i);
  }
};

/** An axis' title: text, or text and fields' labels (`{ label }`). */
const axisTitle: Check = (v, path) => {
  if (typeof v === "string") return;
  if (!Array.isArray(v) || v.length === 0)
    fail(path, 'text, or a list of parts, such as [{ label: "p99" }, " (ms)"]', v);
  for (const [i, part] of v.entries()) {
    if (typeof part === "string") continue;
    object(part, `${path}[${i}]`);
    checkProperties(part as Record<string, unknown>, `${path}[${i}]`, ["label"], {
      label: field,
    } satisfies ChecksOf<Exclude<TitlePart, string>>);
  }
};

/** A label's text made of parts, at least one. */
const labelContent: Check = (v, path) => {
  if (!Array.isArray(v) || v.length === 0)
    fail(path, 'a list of parts, such as ["Peak: ", { value: true }]', v);
  for (const [i, part] of v.entries()) labelPart(part, `${path}[${i}]`);
};

/** Text written with `content` has a format for each part, and none of its own. */
function contentAlone(l: Record<string, unknown>, path: string): void {
  if ("content" in l && "format" in l)
    fail(`${path}.format`, "no format beside content: give each part its own", l.format);
}

/** Where text following a series puts its label: outside the plot or not, and its offset. */
const textLabelPlace: Check = (p, at) => {
  object(p, at);
  const place = p as Record<string, unknown>;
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
const labelLeader: Check = (v, path) => {
  if (typeof v !== "boolean") strokeStyle(v, path);
};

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
  return (v, path) => {
    if (typeof v === "string") return;
    object(v, path);
    const l = v as Record<string, unknown>;
    if (["text", "field", "content"].filter((key) => key in l).length !== 1)
      fail(path, "a label with one of text, field, and content", v);
    contentAlone(l, path);
    properties(l, path, {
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
    } satisfies ChecksOf<LabelSpec>);
    movesWithLeader(l, path, overlap);
  };
}

const label = labelOf(labelPlace);
/** A rule's label: its place a track's. */
const ruleLabel = labelOf(trackLabelPlace);

/** Text following a series: placed with series labels, which move by default and meet across marks. */
const followingLabel: Check = (v, path) => {
  if (typeof v === "object" && v !== null && "overlapGroup" in v)
    throw refusal(
      `${path}.overlapGroup`,
      "series labels already keep apart across marks; drop overlapGroup",
    );
  labelOf(textLabelPlace, "move")(v, path);
};

/** A region's label: leaders and rooms are refused, as its labels slide along their side. */
const regionLabel: Check = (v, path) => {
  if (typeof v === "object" && v !== null && "leader" in v)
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
  return (v, path) => {
    object(v, path);
    const spec = v as Record<string, unknown>;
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
const markAnchor: Check = (v, path) => {
  object(v, path);
  checkProperties(v as Record<string, unknown>, path, ["mark", "at"], {
    mark: string,
    at: labelAt,
    edge: bandEdge,
  } satisfies ChecksOf<MarkAnchorSpec>);
};

/**
 * A coordinate a mark of rows places each row by: a field's, or a number
 * field's share or pixels. One place for every row is a rule's or text's.
 */
const rowCoordinate: Check = (v, path) => {
  coordinate(v, path);
  const c = v as Record<string, unknown>;
  for (const key of ["data", "fraction", "px"])
    if (key in c && !isRecord(c[key]))
      fail(
        key === "data" ? path : `${path}.${key}`,
        key === "data"
          ? "{ field }, { fraction: { field } }, or { px: { field } }: each row is placed by its own value"
          : "{ field }: each row is placed by its own value",
        key === "data" ? v : c[key],
      );
};

/** A mark's place for each row along an axis: a field's name, or a coordinate a field gives. */
const rowPosition: Check = (v, path) => (isRecord(v) ? rowCoordinate(v, path) : field(v, path));
/** As `rowPosition`, or several fields drawn side by side. */
const rowPositions: Check = (v, path) => (isRecord(v) ? rowCoordinate(v, path) : fields(v, path));

/** The shapes points and markers take. */
const SYMBOL_NAMES = [
  "circle",
  "square",
  "triangle",
  "diamond",
  "cross",
  "star",
  "wye",
  "triangle-down",
  "x",
];
const symbolName = oneOf(...SYMBOL_NAMES);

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

/**
 * A rank test: `{ top: n, field }` or `{ bottom: n, field }`, n a whole
 * number from 1.
 */
const rankTest: Check = (v, path) => {
  const r = v as Record<string, unknown>;
  if ("top" in r && "bottom" in r)
    throw refusal(path, "a rank test takes top or bottom, not both; drop one");
  if (!("top" in r || "bottom" in r))
    fail(path, "an expression, or a rank test ({ top, field } or { bottom, field })", v);
  const side = "top" in r ? "top" : "bottom";
  const n = (count: unknown, at: string) => {
    if (!(typeof count === "number" && Number.isInteger(count) && count >= 1))
      throw refusal(at, `expected a whole number of rows from 1; received ${describe(count)}`);
  };
  checkProperties(r, path, [side, "field"], { [side]: n, field });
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
    if (v.length === 0) fail(path, "a channel, or channels tried in order", v);
    for (const [i, c] of v.entries()) {
      if (Array.isArray(c))
        throw refusal(
          `${path}[${i}]`,
          "expected a channel; a list's entries are channels, so give them in one list",
        );
      one(c, `${path}[${i}]`);
      const before = v[i - 1] as Record<string, unknown> | undefined;
      if (
        before &&
        ("value" in before ||
          "series" in before ||
          (before.condition as { otherwise?: unknown } | undefined)?.otherwise !== undefined)
      )
        throw refusal(
          `${path}[${i}]`,
          "the channel before it always gives an output (a constant, the series' names, or a condition with otherwise); move it first, or drop it",
        );
    }
  };
}

/** One channel of a list, or a channel alone (see `channel`). */
function entry(value: Check): Check {
  return (v, path) => {
    object(v, path);
    const c = v as Record<string, unknown>;
    if ("field" in c)
      checkProperties(c, path, ["field"], {
        field,
        scale: (s, at) => {
          if (typeof s === "string") return;
          if (!isRecord(s)) fail(at, 'a scale\'s name, or { type: "identity" }', s);
          checkProperties(s, at, ["type"], { type: oneOf("identity") });
        },
      });
    else if ("series" in c) {
      checkProperties(c, path, ["series"], {
        series: (s, at) => {
          if (s !== true) fail(at, "true, the series' names through a scale", s);
        },
        scale: string,
      });
      // As the feature compiler refuses it (encoding/channels.ts).
      if (c.scale === undefined)
        throw refusal(
          `${path}.scale`,
          "required, as the channel names series through a scale; give scale, the name of one of the chart's scales",
        );
    } else if ("value" in c) checkProperties(c, path, ["value"], { value });
    else if ("condition" in c)
      checkProperties(c, path, ["condition"], {
        condition: (w, at) => {
          object(w, at);
          checkProperties(w as Record<string, unknown>, at, ["when", "then"], {
            // An expression over the row, or a rank test.
            when: (test, here) => (isRecord(test) ? rankTest : expression)(test, here),
            // A condition's branch, not a promise's: specs hold no functions.
            // biome-ignore lint/suspicious/noThenProperty: the spec's name for the branch.
            then: value,
            otherwise: value,
          });
        },
      });
    else {
      // `{ fiel: "kind" }` is a field misspelled, which the error names.
      const typo = misspelling(c, "field", ["scale"]);
      if (typo !== undefined) throw missing(path, "field", typo);
      fail(
        path,
        "{ field }, { series: true }, { value }, { condition: { when, then, otherwise? } }, or a list of them",
        v,
      );
    }
  };
}

/** A color by a part of the series' pairs (`SeriesPartSpec`), or a channel as `check` takes it. */
function seriesPartOr(check: Check): Check {
  return (v, path) =>
    isRecord(v) && "seriesPart" in v
      ? checkProperties(v, path, ["seriesPart"], { seriesPart: oneOf("field", "series") })
      : check(v, path);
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
      for (const [name, given] of Object.entries(v as Record<string, unknown>))
        byRow(
          given,
          `${path}.${name}`,
          "regions have no series whose names it could read; give a field, a value, or a condition",
        );
    properties(v as Record<string, unknown>, path, checks);
  };
}

/** A segment's place along an axis: a field, or a pair of fields `[from, to]`. */
const segmentEnds: Check = (v, path) => {
  if (typeof v !== "string" && !(Array.isArray(v) && v.length === 2))
    fail(path, "a field name, or a pair of field names [from, to]", v);
  fields(v, path);
};

/** A segment's width: pixels or a row's channel, for the whole segment or `{ from, to }`. */
const segmentWidth: Check = (v, path) => {
  const one: Check = (w, at) => {
    if (typeof w === "number") return width(w, at);
    byRow(w, at, "each row has a width of its own; give a field, a value, or a condition");
    channel(width)(w, at);
  };
  if (isRecord(v) && ("from" in v || "to" in v))
    return checkProperties(v, path, ["from", "to"], { from: one, to: one });
  one(v, path);
};

const segmentEncodings = encodings(MARK_CHANNELS.segment!.encode);

/** What a segment draws at one end. */
const segmentCap: Check = (v, path) => {
  // A name, or an object of one of them.
  const [form, ...others] = isRecord(v) ? Object.keys(v) : [v];
  if (others.length > 0 || (form !== "dot" && form !== "arrow"))
    fail(path, '"dot", "arrow", { dot }, or { arrow }', v);
  if (!isRecord(v)) return;
  const at = `${path}.${form}`;
  object(v[form], at);
  properties(
    v[form] as Record<string, unknown>,
    at,
    form === "dot" ? { radius: width } : { length: width, width },
  );
};

const markerStyle: Check = (v, path) => {
  object(v, path);
  properties(v as Record<string, unknown>, path, {
    symbol: symbolName,
    radius: positive,
    fill: string,
    stroke: string,
    strokeWidth: width,
    opacity: fraction,
  } satisfies ChecksOf<MarkerStyle>);
};

const seriesStyle: Check = (v, path) => {
  object(v, path);
  properties(v as Record<string, unknown>, path, {
    ...strokeChecks,
    fill: string,
    fillOpacity: fraction,
    strokeOpacity: fraction,
    marker: markerStyle,
  } satisfies ChecksOf<SeriesStyle>);
};

/**
 * A mark's `style`, of the parts `parts` it has, and with `by` looks by
 * value; marks of one look (text) refuse those.
 */
function markStyle(by: boolean, ...parts: readonly Exclude<keyof MarkStyleSpec, "by">[]): Check {
  const checks: Record<string, Check> = {
    by: (v, path) => {
      if (!by)
        throw refusal(path, "this mark draws one look, not looks by value; drop by", "unsupported");
      object(v, path);
      checkProperties(v as Record<string, unknown>, path, ["map"], {
        field,
        map: (m, at) => {
          object(m, at);
          for (const [key, style] of Object.entries(m as Record<string, unknown>))
            seriesStyle(style, `${at}.${JSON.stringify(key)}`);
        },
      } satisfies ChecksOf<StyleMapSpec>);
    },
  };
  for (const part of parts) checks[part] = part === "marker" ? markerStyle : strokeStyle;
  return (v, path) => {
    object(v, path);
    properties(v as Record<string, unknown>, path, checks);
  };
}

const continuity: Check = (v, path) => {
  object(v, path);
  properties(v as Record<string, unknown>, path, {
    defined: expression,
    maxGap: (g, at) => {
      if (typeof g === "number") return width(g, at);
      object(g, at);
      checkProperties(g as Record<string, unknown>, at, ["milliseconds"], { milliseconds: width });
    },
    breakBy: (b, at) => {
      if (typeof b === "string")
        return oneOf("minute", "hour", "day", "week", "month", "quarter", "year")(b, at);
      object(b, at);
      checkProperties(b as Record<string, unknown>, at, ["field"], { field });
    },
  } satisfies ChecksOf<ContinuitySpec>);
};

const markers: Check = (v, path) => {
  if (typeof v !== "boolean") symbolName(v, path);
};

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
      ...placement,
      ...looks,
      legend: legended,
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
      style: markStyle(true, "marker"),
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
      ...placement,
      ...looks,
      legend: legended,
      x: rowPositions,
      y: rowPositions,
      y1: rowPosition,
      y2: rowPosition,
      x1: rowPosition,
      x2: rowPosition,
      orient: oneOf("x", "y"),
      series: seriesField,
      dodge,
      stack: (v, path) => {
        if (isRecord(v)) {
          properties(v, path, {
            offset: oneOf("zero", "fill", "center", "wiggle"),
            order: oneOf("input", "inside-out"),
            gaps: oneOf("zero", "interpolate"),
            support: oneOf("union", "intersection"),
            groupBy: oneOf("field", "series"),
          } satisfies ChecksOf<StackSpec>);
          return;
        }
        if (typeof v !== "boolean" && v !== "fill" && v !== "center" && v !== "wiggle")
          throw refusal(
            path,
            'expected true, false, "fill", "center", "wiggle", or { offset, order, gaps, support, groupBy }; choose a supported stack',
          );
      },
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
      style: markStyle(true, "marker"),
      markers,
      continuity,
      where: expression,
    },
  },
  dendrogram: {
    required: ["first", "second", "height", "leaves"],
    checks: {
      facet: repeat,
      panel: string,
      clip,
      zIndex: finite,
      pick: boolean,
      inspect: boolean,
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
      at: (v, path) => {
        object(v, path);
        checkProperties(v as Record<string, unknown>, path, ["x", "y"], {
          x: annotationCoordinate,
          y: annotationCoordinate,
        });
      },
      // A series' place, or with `item`, a layout item's.
      from: (v, path) => (isRecord(v) && "item" in v ? itemAnchor(v, path) : markAnchor(v, path)),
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
      ...placement,
      ...looks,
      legend: legended,
      x: rowPositions,
      y: rowPositions,
      orient: oneOf("x", "y"),
      series: seriesField,
      stack: (v, path) => {
        if (isRecord(v)) {
          for (const part of ["order", "gaps", "support"])
            if (part in v)
              throw refusal(`${path}.${part}`, `bars stack at their positions; drop ${part}`);
          properties(v, path, {
            offset: oneOf("zero", "fill"),
            groupBy: oneOf("field", "series"),
          } satisfies ChecksOf<BarStackSpec>);
          return;
        }
        if (typeof v !== "boolean" && v !== "fill")
          throw refusal(
            path,
            'expected true, false, "fill", or { offset, groupBy }; use an area for "center" or "wiggle"',
          );
      },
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
      style: markStyle(true),
      label: seriesName,
      pairNames,
      labels: (v, path) => {
        if (typeof v === "boolean") return;
        object(v, path);
        const l = v as Record<string, unknown>;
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
        properties(l, path, {
          overlap: oneOf("show", "hide"),
          overlapGroup: groupName,
          priority: finite,
          field,
          content: labelContent,
          format: axisFormat(undefined),
          style: textStyle,
          minLength: width,
          place: (p, at) => {
            object(p, at);
            properties(p as Record<string, unknown>, at, {
              attachment: oneOf("start", "center", "end"),
              outside: boolean,
              offset: width,
            } satisfies ChecksOf<BarLabelPlaceSpec>);
          },
        } satisfies ChecksOf<BarLabelsSpec>);
      },
    },
  },
  point: {
    required: ["x", "y"],
    checks: {
      tooltip: seriesTooltip,
      ...placement,
      ...looks,
      legend: legended,
      x: rowPosition,
      y: rowPosition,
      series: seriesField,
      itemKey: field,
      radius: positive,
      size: (v, path) =>
        typeof v === "object" && v !== null ? channel(width)(v, path) : field(v, path),
      radiusRange: range,
      fill: string,
      fillOpacity: (v, path) =>
        typeof v === "string"
          ? field(v, path)
          : typeof v === "object" && v !== null
            ? channel(fraction)(v, path)
            : fraction(v, path),
      stroke: string,
      strokeWidth: width,
      color: (v, path) =>
        typeof v === "object" && v !== null ? channel(string)(v, path) : field(v, path),
      colors: ramp,
      colorDomain: range,
      colorMidpoint: finite,
      colorType: oneOf("linear", "log"),
      symbol: (v, path) => {
        if (typeof v === "string") return;
        if (Array.isArray(v)) return channel(symbolName)(v, path);
        if (!isRecord(v)) fail(path, 'a shape\'s name or { field: "..." }', v);
        // An object of none of a channel's forms is a symbol field's, `{ field }`.
        if (!["field", "series", "value", "condition"].some((key) => key in v))
          throw missing(path, "field", misspelling(v, "field", ["scale"]));
        channel(symbolName)(v, path);
      },
      encode: encodings(MARK_CHANNELS.point!.encode),
      sampling: oneOf("none", "pixel"),
      label: seriesName,
      dodge,
      jitter: (v, path) => {
        object(v, path);
        checkProperties(v as Record<string, unknown>, path, ["width"], {
          width: fraction,
          seed: integer,
        });
      },
      swarm: boolean,
    },
  },
  histogram: {
    required: [],
    checks: {
      color: string,
      ...placement,
      ...looks,
      legend: legended,
      x: field,
      y: field,
      bins: (v, path) => {
        if (!perAxisBins(v)) return binSpec(v, path);
        properties(v as Record<string, unknown>, path, { x: binSpec, y: binSpec });
      },
      series: field,
      weight: field,
      normalize: oneOf("count", "frequency", "probability", "percent", "density"),
      stack: (v, path) => {
        if (typeof v !== "boolean" && v !== "fill") fail(path, 'true, false, or "fill"', v);
      },
      commonNorm: boolean,
      cumulative: boolean,
      dodge: boolean,
      element: oneOf("bars", "step", "poly"),
      fill: string,
      fillOpacity: fraction,
      shrink: (v, path) => {
        if (typeof v !== "number" || !(v > 0 && v <= 1))
          fail(path, "a share of the bin above 0, up to 1", v);
      },
      outline: boolean,
      colors: ramp,
      colorDomain: range,
      colorMidpoint: finite,
      colorType: oneOf("linear", "log"),
      threshold: (v, path) => {
        if (v !== false && (typeof v !== "number" || !(v >= 0) || !Number.isFinite(v)))
          fail(path, "a number of at least 0, or false", v);
      },
      label: seriesName,
    },
  },
  hexbin: {
    required: ["x", "y"],
    checks: {
      facet: placement.facet,
      panel: string,
      clip: placement.clip,
      zIndex: finite,
      pick: boolean,
      inspect: boolean,
      ...looks,
      legend: legended,
      x: field,
      y: field,
      bins: (v, path) => {
        if (typeof v === "number") return count(v, path);
        object(v, path);
        properties(v as Record<string, unknown>, path, { x: count, y: count });
      },
      extent: (v, path) => {
        object(v, path);
        properties(v as Record<string, unknown>, path, { x: range, y: range });
      },
      aggregate: (v, path) => {
        object(v, path);
        properties(v as Record<string, unknown>, path, { op: string, field });
      },
      minCount: count,
      colors: ramp,
      colorDomain: range,
      colorMidpoint: finite,
      colorType: oneOf("linear", "log"),
      label: string,
    },
  },
  treemap: {
    required: [],
    checks: {
      ...hierarchyChecks(),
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
      ...hierarchyChecks(),
      labels: treeLabels({
        rotation: oneOf("horizontal", "radial"),
        minAngle: (v, at) => {
          if (typeof v !== "number" || !(v >= 0 && v <= 360)) fail(at, "degrees from 0 to 360", v);
        },
      }),
      innerRadius: (v, path) => {
        if (typeof v !== "number" || !(v >= 0 && v < 1)) fail(path, "at least 0 and below 1", v);
      },
      center: boolean,
      gap: (v, path) => {
        if (typeof v === "number") return width(v, path);
        if (!isRecord(v)) fail(path, "pixels, or { angular, radial }", v);
        properties(v, path, { angular: width, radial: width });
      },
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
      labels: boolean,
      layout: (v, path) => {
        const types = oneOf("force", "circular", "layered");
        if (typeof v === "string") return types(v, path);
        object(v, path);
        const layout = v as Record<string, unknown>;
        types(layout.type, `${path}.type`);
        checkProperties(layout, path, ["type"], {
          type: string,
          ...(layout.type === "force" && { settle: boolean }),
          ...(layout.type === "circular" && { sort: oneOf("degree", "input", "name") }),
          ...(layout.type === "layered" && { direction: oneOf("down", "right", "up", "left") }),
        });
      },
      panel: string,
    },
  },
  pie: {
    required: ["category"],
    checks: {
      panel: string,
      category: field,
      value: field,
      innerRadius: (v, path) => {
        if (typeof v !== "number" || !(v >= 0 && v < 1))
          fail(path, "a fraction at least 0 and below 1", v);
      },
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
        if (!Array.isArray(v)) fail(path, "a list of bands", v);
        // Bands must also lie within the dial, which the mark checks.
        let previous = Number.NEGATIVE_INFINITY;
        for (const [i, item] of v.entries()) {
          const at = `${path}[${i}]`;
          object(item, at);
          const band = item as Record<string, unknown>;
          checkProperties(band, at, ["to"], { to: finite, color: string });
          const to = band.to as number;
          if (!(to > previous))
            fail(`${at}.to`, `an end above the previous band's (${previous})`, to);
          previous = to;
        }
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
      fields: (v, path) => {
        if (!Array.isArray(v)) fail(path, "a list of field names", v);
        for (const [i, item] of v.entries()) field(item, `${path}[${i}]`);
      },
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
      color: string,
      ...placement,
      ...looks,
      legend: legended,
      x: field,
      y: field,
      low: field,
      q1: field,
      median: field,
      q3: field,
      high: field,
      count: field,
      whiskers: (v, path) => {
        if (v === "tukey" || v === "range") return;
        if (typeof v !== "number" || !Number.isFinite(v) || v < 0)
          fail(path, '"tukey", "range", or a finite nonnegative IQR multiple', v);
      },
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
      color: string,
      ...placement,
      ...looks,
      legend: legended,
      x: field,
      y: field,
      series: field,
      dodge,
      depth: (v, path) => {
        if (["tukey", "proportion", "trustworthy", "full"].includes(v as string)) return;
        if (typeof v !== "number" || !Number.isInteger(v) || v < 1)
          fail(path, '"tukey", "proportion", "trustworthy", "full", or a whole number from 1', v);
      },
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
      color: string,
      ...placement,
      ...looks,
      legend: legended,
      x: field,
      y: field,
      series: field,
      dodge,
      split: boolean,
      inner: oneOf("box", "quartiles", "none"),
      bandwidth: violinBandwidth,
      cut: width,
      gridSize: (v, path) => {
        if (!Number.isInteger(v) || (v as number) < 2 || (v as number) > 512)
          fail(path, "a whole number from 2 to 512", v);
      },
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
      ...placement,
      ...looks,
      legend: legended,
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
      ...placement,
      ...looks,
      legend: legended,
      x: field,
      y: field,
      orient: oneOf("x", "y"),
      measure: field,
      rise: string,
      fall: string,
      totalColor: string,
      connectors: boolean,
      labels: (v, path) => {
        if (typeof v === "boolean") return;
        object(v, path);
        properties(v as Record<string, unknown>, path, {
          value: oneOf("step", "total", "both"),
        } satisfies ChecksOf<WaterfallLabelsSpec>);
      },
      label: string,
    },
  },
  rug: {
    required: [],
    checks: {
      itemKey: field,
      color: string,
      tooltip,
      ...placement,
      ...looks,
      legend: legended,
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
      caps: (v, path) => {
        object(v, path);
        properties(v as Record<string, unknown>, path, { from: segmentCap, to: segmentCap });
      },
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
      ...placement,
      ...looks,
      legend: legended,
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
      colors: ramp,
      colorDomain: range,
      colorMidpoint: finite,
      colorType: oneOf("linear", "log"),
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
      colors: ramp,
      colorDomain: range,
      colorMidpoint: finite,
      colorType: oneOf("linear", "log"),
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
      ...placement,
      ...looks,
      legend: legended,
      x: field,
      y: field,
      x1: field,
      x2: field,
      y1: field,
      y2: field,
      date: field,
      calendar: oneOf("weeks", "months"),
      weekStart: oneOf(...WEEKDAYS),
      color: field,
      xStep: positive,
      yStep: positive,
      xBanded: boolean,
      yBanded: boolean,
      colors: ramp,
      colorDomain: range,
      colorMidpoint: finite,
      colorType: oneOf("linear", "log"),
      reduce: oneOf("last", "mean", "sum", "min", "max"),
      sampling: (v, path) => {
        object(v, path);
        properties(v as Record<string, unknown>, path, { reduce: oneOf("mean", "max", "min") });
      },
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
      colors: ramp,
      colorDomain: range,
      colorMidpoint: finite,
      colorType: oneOf("linear", "log"),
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
      colors: ramp,
      colorDomain: range,
      colorMidpoint: finite,
      colorType: oneOf("linear", "log"),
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
      colors: ramp,
      colorDomain: range,
      colorMidpoint: finite,
      colorType: oneOf("linear", "log"),
      fillOpacity: fraction,
      shading: boolean,
      wireframe: boolean,
      label: string,
      tooltip,
    },
  },
};

const camera: Check = (v, path) => {
  object(v, path);
  properties(v as Record<string, unknown>, path, {
    azimuth: finite,
    elevation: (e, at) => {
      if (typeof e !== "number" || !(e >= -90 && e <= 90)) fail(at, "degrees from -90 to 90", e);
    },
    zoom: (z, at) => {
      if (typeof z !== "number" || !(z >= 0.5 && z <= 10)) fail(at, "a number from 0.5 to 10", z);
    },
    perspective: boolean,
  } satisfies ChecksOf<CameraSpec>);
};

/** Three positive numbers: the relative lengths of a 3D box's sides. */
const boxAspect: Check = (v, path) => {
  if (
    !Array.isArray(v) ||
    v.length !== 3 ||
    !v.every((x) => typeof x === "number" && x > 0 && Number.isFinite(x))
  )
    fail(path, "three positive numbers", v);
};

const PROJECTIONS = [
  "equal-earth",
  "natural-earth",
  "mercator",
  "equirectangular",
  "conic-equal-area",
] as const;
/** A longitude, latitude pair: within ±540 and ±90 degrees, as geometry is. */
const lonLat: Check = (v, path) => {
  if (
    !Array.isArray(v) ||
    v.length !== 2 ||
    !v.every((x) => typeof x === "number" && Number.isFinite(x)) ||
    !(Math.abs(v[0]) <= 540 && Math.abs(v[1]) <= 90)
  )
    fail(path, "[longitude, latitude] in degrees", v);
};
const projection: Check = (v, path) => {
  if (typeof v === "string") return oneOf(...PROJECTIONS)(v, path);
  object(v, path);
  const spec = v as Record<string, unknown>;
  checkProperties(spec, path, ["type"], {
    type: oneOf(...PROJECTIONS),
    centralMeridian: finite,
    parallels: (p, at) => {
      range(p, at);
      if (!(p as number[]).every((x) => Math.abs(x) <= 90))
        fail(at, "two latitudes from -90 to 90", p);
    },
    fit: (f, at) => {
      if (f === "data" || f === "world") return;
      if (!Array.isArray(f) || f.length !== 2)
        fail(at, '"data", "world", or [[west, south], [east, north]]', f);
      lonLat(f[0], `${at}[0]`);
      lonLat(f[1], `${at}[1]`);
      const [[west, south], [east, north]] = f as [number[], number[]];
      if (!(south! < north!)) fail(`${at}[1][1]`, "a north above the south", north);
      if (west === east) fail(`${at}[1][0]`, "an east apart from the west", east);
    },
  } satisfies ChecksOf<ProjectionSpec>);
};

/** A buffer index into the buffers delivered with the spec. */
const bufferIndex: Check = (v, path) => {
  if (typeof v !== "number" || !Number.isInteger(v) || v < 0) fail(path, "a buffer index", v);
};
/** A buffer index, or the values as a JSON array. */
const bufferOrArray: Check = (v, path) => {
  if (!Array.isArray(v)) bufferIndex(v, path);
};
const array: Check = (v, path) => {
  if (!Array.isArray(v)) fail(path, "an array", v);
};

/** The forms of column objects: their required properties and checks. */
const COLUMNS = {
  values: {
    required: ["values"],
    checks: { type: oneOf("time"), values: array } satisfies ChecksOf<TimeColumnSpec>,
  },
  binary: {
    required: ["dtype", "buffer"],
    checks: {
      type: oneOf("number", "time"),
      dtype: oneOf("float64", "float32", "int32", "uint32", "int16", "uint16", "int8", "uint8"),
      buffer: bufferIndex,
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
  const spec = v as Record<string, unknown>;
  const form =
    spec.type === "category" || spec.type === "geometry"
      ? COLUMNS[spec.type]
      : spec.type === "time" && spec.values !== undefined
        ? COLUMNS.values
        : spec.type === "number" || spec.type === "time"
          ? COLUMNS.binary
          : undefined;
  if (!form) {
    const typo = spec.type === undefined ? misspelling(spec, "type", COLUMN_KEYS) : undefined;
    if (typo !== undefined) throw missing(path, "type", typo);
    fail(`${path}.type`, '"number", "time", "category", or "geometry"', spec.type);
  }
  checkProperties(spec, path, form.required, form.checks);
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
};

/** What the items of marks summarizing rows stand for, which tooltips cannot read fields of. */
const SUMMARIES: Record<string, string> = {
  histogram: "a histogram's bins count rows",
  hexbin: "a hexbin's hexagons count rows",
  boxplot: "a boxplot's boxes summarize rows",
  boxen: "a boxen's boxes summarize rows",
  violin: "a violin's shapes summarize rows",
  contour: "a contour's bands summarize its grid",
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

const mark: Check = (v, path) => {
  object(v, path);
  const spec = v as Record<string, unknown>;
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
  if (spec.type === "rule" && spec.drag && typeof (spec.x ?? spec.y) !== "number")
    throw refusal(
      `${path}.drag`,
      `a dragged rule stands at a number along its axis; give ${spec.x === undefined ? "y" : "x"} one`,
    );
  // A summary's items stand for many rows, which have no one value of a
  // field, and its tooltips write the summary.
  const summary = SUMMARIES[spec.type as string];
  const asked = spec.tooltip as Record<string, unknown> | null | undefined;
  // Parts written from a row, and totals of rows: a summary's tooltip writes the summary.
  const parts = ["content", "heading", "total"].find((list) => asked?.[list] !== undefined);
  if (summary && asked !== undefined)
    throw parts && asked?.fields === undefined
      ? refusal(
          `${path}.tooltip.${parts}`,
          `${summary}, and its tooltips write each summary as it is; drop ${parts}`,
          "unsupported",
        )
      : refusal(
          `${path}.tooltip${asked?.fields !== undefined ? ".fields" : ""}`,
          `${summary}, so a field has no one value to read; brush them to select their rows, and read the rows' fields in a chart that draws them`,
          "unsupported",
        );
  if (spec.colorType === "log") logRamp(spec, path);
  const problem = FORMS[spec.type as MarkSpec["type"]]?.(spec);
  if (problem) throw refusal(path, problem);
  // A hexbin's forms name the option they refuse.
  const hexbin = spec.type === "hexbin" ? hexbinFormError(spec) : undefined;
  if (hexbin) throw refusal(`${path}.${hexbin[0]}`, hexbin[1]);
  if (spec.type === "area" && (spec.y1 ?? spec.x1) !== undefined && asked?.total !== undefined)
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
  const meant = closest(name, known);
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
  const meant = closest(name, first!.known);
  const fix =
    // Tiles go under maps from the chart's own option, not its projection.
    tiledProjection(first!.path)
      ? "a street map goes in the chart's basemap: { tiles, attribution }"
      : meant !== undefined
        ? `did you mean "${meant}"?`
        : // Marks without color choose theirs: by series, by category, or one of their own.
          name === "color" && first!.known.includes("type")
          ? first!.known.includes("series")
            ? "the mark colors by series; give series, the field naming them"
            : "the mark chooses its colors itself; remove it (fill or stroke, where it takes them, set one)"
          : 'remove it, or load with { unknown: "warn" } or "ignore"';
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

function checkChart(spec: unknown): asserts spec is ChartSpec {
  object(spec, "spec");
  const chart = spec as Record<string, unknown>;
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
  if (!Array.isArray(chart.marks)) fail("marks", "an array of marks", chart.marks);
  declaredAxes = Array.isArray(chart.yAxes)
    ? chart.yAxes.flatMap((axis) =>
        isRecord(axis) && typeof axis.name === "string" ? [axis.name] : [],
      )
    : [];
  for (const [i, item] of chart.marks.entries()) mark(item, `marks[${i}]`);
  properties(
    chart,
    "spec",
    {
      // Editors' and writers' notes, which change nothing drawn.
      $schema: string,
      generator: (v, path) => {
        object(v, path);
        checkProperties(v as Record<string, unknown>, path, ["name"], {
          name: string,
          version: string,
          language: string,
        } satisfies ChecksOf<GeneratorSpec>);
      },
      title,
      description: string,
      omissionCaption: boolean,
      width: positive,
      height: positive,
      data: (data, path) => {
        object(data, path);
        for (const [name, table] of Object.entries(data as Record<string, unknown>)) {
          const at = `${path}.${name}`;
          object(table, at);
          const entry = table as Record<string, unknown>;
          if (entry.source !== undefined && entry.view !== undefined) {
            checkProperties(entry, at, ["view"], {
              source: string,
              view: (v, where) => {
                object(v, where);
                properties(v as Record<string, unknown>, where, {
                  filter: expression,
                  sort: (keys, path) => {
                    if (!Array.isArray(keys)) fail(path, "a list of sort keys", keys);
                    for (const [i, key] of keys.entries()) {
                      object(key, `${path}[${i}]`);
                      checkProperties(key as Record<string, unknown>, `${path}[${i}]`, ["field"], {
                        field,
                        order: oneOf("ascending", "descending"),
                      });
                    }
                  },
                  selection: viewSelection,
                } satisfies ChecksOf<ViewSpec["view"]>);
              },
            } satisfies ChecksOf<ViewSpec>);
          } else if (entry.source !== undefined && entry.groups !== undefined) {
            checkProperties(entry, at, ["groups"], {
              source: string,
              groups: (g, where) => {
                object(g, where);
                const groups = g as Record<string, unknown>;
                checkProperties(groups, where, ["by"], {
                  // A list, as groupRows takes: one field is ["region"].
                  by: (by, path) => {
                    if (!Array.isArray(by)) fail(path, "a list of field names", by);
                    fields(by, path);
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
            } satisfies ChecksOf<GroupsSpec>);
          } else if (entry.source !== undefined && entry.totals !== undefined) {
            checkProperties(entry, at, ["totals"], {
              source: string,
              totals: (t, where) => {
                object(t, where);
                checkProperties(t as Record<string, unknown>, where, ["ops"], {
                  ops: (ops, path) => {
                    groupOps("totals")(ops, path);
                    if (Object.keys(ops as object).length === 0)
                      fail(path, 'at least one aggregate, such as { n: { op: "count" } }', ops);
                  },
                } satisfies ChecksOf<TotalsSpec["totals"]>);
              },
            } satisfies ChecksOf<TotalsSpec>);
          } else if (entry.source !== undefined) {
            checkProperties(entry, at, ["transform"], {
              source: string,
              transform: transforms,
            } satisfies ChecksOf<DerivedSpec>);
          } else {
            required(entry, at, ["columns"], ["columns", "matrix", "origin", "orderBy", "maxRows"]);
            object(entry.columns, `${at}.columns`);
            const fields = Object.keys(entry.columns as object);
            properties(entry, at, {
              columns: () => {},
              orderBy: (v, where) => {
                field(v, where);
                if (!fields.includes(v as string))
                  fail(
                    where,
                    `a column of the table (${fields.map((f) => `"${f}"`).join(", ")})`,
                    v,
                  );
              },
              maxRows: count,
              origin: (v, where) => {
                if (typeof v !== "string" || !Object.hasOwn(data as object, v) || v === name)
                  fail(where, "the name of another table in data", v);
              },
              matrix: (m, where) => {
                object(m, where);
                const coordinate: Check = (v, path) => {
                  field(v, path);
                  if (!fields.includes(v as string))
                    fail(
                      path,
                      `a column of the table (${fields.map((f) => `"${f}"`).join(", ")})`,
                      v,
                    );
                };
                checkProperties(m as Record<string, unknown>, where, ["x", "y"], {
                  x: coordinate,
                  y: coordinate,
                });
              },
            } satisfies ChecksOf<ColumnsSpec>);
            for (const [name, values] of Object.entries(entry.columns as object))
              column(values, `${at}.columns.${name}`);
          }
        }
      },
      x: xAxis,
      y: yAxis,
      yRight: chartAxis,
      yAxes: (v, path) => namedYAxes(v, path, chart.scales),
      panels: (p, path) => {
        if (!Array.isArray(p)) fail(path, "a list of panels", p);
        const ids = new Set<string>();
        for (const [i, item] of p.entries()) {
          const at = `${path}[${i}]`;
          object(item, at);
          const panel = item as Record<string, unknown>;
          checkProperties(panel, at, ["id"], {
            id: string,
            title: panelTitle,
            style: rolesOf(["plot", "panelTitle", ...AXIS_ROLES]),
            camera,
            x: axis,
            y: axis,
            yRight: axis,
            yAxes: panelYAxes,
            interaction: (v, at) => {
              object(v, at);
              properties(v as Record<string, unknown>, at, interactionChecks);
            },
          } satisfies ChecksOf<PanelSpec>);
          const id = panel.id as string;
          if (id === "" || id === "*") fail(`${at}.id`, 'a name other than "" and "*"', id);
          if (ids.has(id)) fail(`${at}.id`, "a name no other panel has", id);
          ids.add(id);
        }
      },
      layout: layoutNode,
      facet: (f, path) => {
        object(f, path);
        const spec = f as Record<string, unknown>;
        const spacing = { header: boolean, gap: layoutGap };
        if ("field" in spec) {
          properties(spec, path, {
            field,
            columns: count,
            ...spacing,
          } satisfies ChecksOf<WrappedFacetSpec>);
          if ("row" in spec || "column" in spec)
            fail(path, "a field to wrap, or row and column fields, not both", f);
          return;
        }
        properties(spec, path, {
          row: field,
          column: field,
          ...spacing,
        } satisfies ChecksOf<GridFacetSpec>);
        if (spec.row === undefined && spec.column === undefined)
          fail(path, "a field, or a row or column field", f);
        // A grid's columns are its column field's values.
        if ("columns" in spec)
          fail(`${path}.columns`, "absent in a grid of row and column fields", spec.columns);
      },
      legend,
      scales: (v, path) => {
        object(v, path);
        for (const [name, scale] of Object.entries(v as Record<string, unknown>)) {
          if (scale === undefined) continue;
          // A name that is not an identifier stays whole: `scales["p.99"]`.
          const at = /^[A-Za-z_$][\w$]*$/.test(name)
            ? `${path}.${name}`
            : `${path}[${JSON.stringify(name)}]`;
          // The default scales map categories: what series and category fields read unnamed.
          if (
            ["color", "symbol", "dash"].includes(name) &&
            typeof scale === "object" &&
            scale !== null &&
            "range" in scale
          )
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
          const short = chart[name as "x"] as Record<string, unknown> | undefined;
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
      },
      guides: guideList((scale) => {
        const name = scale as "x" | "y" | "yRight";
        const scales = chart.scales as Record<string, { type?: unknown } | undefined> | undefined;
        const declared = Array.isArray(chart.yAxes)
          ? (chart.yAxes as { name?: unknown; type?: unknown }[]).find(
              (axis) => axis?.name === scale,
            )
          : undefined;
        if (declared) return [declared.type, true];
        const short = ["x", "y", "yRight"].includes(name) ? chart[name] : undefined;
        return [scales?.[name]?.type ?? (short as { type?: unknown } | undefined)?.type];
      }),
      padding: insets,
      inspection,
      tooltip: (t, path) => {
        if (typeof t === "boolean") return;
        object(t, path);
        const { mode } = t as { mode?: unknown };
        if (mode !== undefined)
          throw refusal(
            `${path}.mode`,
            `the mode is the inspection's; use inspection: { mode: ${typeof mode === "string" ? JSON.stringify(mode) : '"nearest-x"'} }`,
          );
        properties(t as Record<string, unknown>, path, {
          axisLabels: boolean,
          pin: (v, at) => {
            if (v !== false) oneOf("click")(v, at);
          },
          heading: (v, at) => {
            if (v !== false)
              throw refusal(
                at,
                "the chart's tooltip takes false (no heading); give parts to a mark's tooltip",
              );
          },
        } satisfies ChecksOf<TooltipSpec>);
        if ((t as TooltipSpec).pin && chart.inspection === false)
          throw refusal(`${path}.pin`, "pins what the pointer inspects; drop inspection: false");
      },
      interaction: (i, path) => {
        object(i, path);
        properties(i as Record<string, unknown>, path, {
          ...interactionChecks,
          toolbar: boolean,
          clickable,
          select: (v, at) => {
            if (v !== false) oneOf("items", "series")(v, at);
          },
          sync: (v, at) => {
            if (typeof v === "string") return;
            object(v, at);
            properties(v as Record<string, unknown>, at, {
              cursor: syncChannel(true, "x", "y"),
              viewport: syncChannel(false, "x", "y"),
              selection: syncChannel(false, "x", "y", "xy"),
              panels: (p, path) => {
                if (typeof p === "boolean") return;
                object(p, path);
                properties(p as Record<string, unknown>, path, cursorShow);
              },
            } satisfies ChecksOf<SyncSpec>);
          },
        } satisfies ChecksOf<InteractionSpec>);
      },
      navigator: (v, path) => {
        if (typeof v === "boolean") return;
        object(v, path);
        properties(v as Record<string, unknown>, path, {
          height: (h, at) => {
            if (typeof h !== "number" || !(h >= 16) || !Number.isFinite(h))
              fail(at, "a height of at least 16 pixels", h);
          },
          marks: (m, at) => {
            strings(m, at);
            const ids = m as string[];
            ids.forEach((id, i) => {
              if (ids.indexOf(id) !== i) fail(`${at}[${i}]`, "a mark id not listed before", id);
            });
          },
          halo,
          panel: string,
        } satisfies ChecksOf<NavigatorSpec>);
      },
      align: (a, path) => {
        const group = (g: unknown, at: string) => {
          if (typeof g !== "string" || g === "")
            throw refusal(
              at,
              `expected a name; received ${describe(g)}; name the group the charts share, such as "ops"`,
            );
        };
        if (typeof a === "string") return group(a, `${path}.group`);
        object(a, path);
        checkProperties(a as Record<string, unknown>, path, ["group"], {
          group,
          sides: (v, at) => {
            if (!Array.isArray(v) || v.length === 0)
              fail(at, 'a list of "left", "right", "top", or "bottom"', v);
            v.forEach((side, i) => {
              if (!["left", "right", "top", "bottom"].includes(side))
                throw refusal(
                  `${at}[${i}]`,
                  `expected "left", "right", "top", or "bottom"; received ${describe(side)}; name the plot's edges, not its axes`,
                );
              if (v.indexOf(side) !== i)
                throw refusal(at, `names "${side}" twice; list each side once`);
            });
          },
        } satisfies ChecksOf<AlignSpec>);
      },
      animation: (a, path) => {
        if (typeof a === "boolean") return;
        object(a, path);
        properties(a as Record<string, unknown>, path, {
          duration: (v, at) => {
            if (typeof v !== "number" || !(v >= 0) || !Number.isFinite(v))
              fail(at, "milliseconds, at least 0", v);
          },
          values: boolean,
          easing: oneOf("cubic-out", "linear", "cubic-in-out"),
        } satisfies ChecksOf<AnimationSpec>);
      },
      rowSelection: (v, path) => {
        const bindings = Array.isArray(v) ? v : [v];
        if (bindings.length === 0) fail(path, "a binding or a list of them", v);
        bindings.forEach((binding, i) => {
          const at = Array.isArray(v) ? `${path}[${i}]` : path;
          object(binding, at);
          const b = binding as Record<string, unknown>;
          checkProperties(b, at, ["channel"], {
            data: string,
            channel: (c, where) => {
              if (typeof c !== "string" || c === "") fail(where, "a channel's name", c);
            },
            events: (e, where) => {
              strings(e, where);
              const gesture = oneOf("brush", "lasso", "click");
              for (const [k, event] of (e as string[]).entries()) gesture(event, `${where}[${k}]`);
            },
            effect: oneOf("highlight", "none"),
            live: boolean,
            budget: positive,
            selection: (selection, where) => {
              object(selection, where);
              const kind = (selection as { kind?: unknown }).kind;
              const checks: Record<string, Check> | undefined =
                kind === "rows"
                  ? { kind: string, rows: positions }
                  : kind === "predicate"
                    ? { kind: string, expression }
                    : undefined;
              if (!checks) fail(`${where}.kind`, '"predicate" or "rows"', kind);
              checkProperties(
                selection as Record<string, unknown>,
                where,
                kind === "rows" ? ["rows"] : ["expression"],
                checks,
              );
            },
          } satisfies ChecksOf<RowSelectionSpec>);
        });
      },
      renderer: oneOf("auto", "svg", "canvas"),
      theme,
      locale: string,
      timeZone: string,
      weekStart: oneOf(...WEEKDAYS),
      projection,
      basemap: (v, path) => {
        const problem = basemapProblem(v, path, (at, key, known) =>
          unknownPaths?.push({ path: inSpec(at)!, known: [...known], key }),
        );
        if (problem) throw refusal(problem.path, problem.problem);
      },
      z: (v, path) => {
        if (isRecord(v) && v.style !== undefined)
          fail(`${path}.style`, "no style on a 3D chart's axes, which take the theme's", v.style);
        for (const option of ["place", "room"])
          if (isRecord(v) && v[option] !== undefined)
            throw refusal(
              `${path}.${option}`,
              `a 3D chart's axes are drawn along its box; drop ${option}`,
            );
        axis(v, path);
      },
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
  for (const [i, item] of (chart.marks as Record<string, unknown>[]).entries()) {
    if (item.type === "violin" && item.split === true && item.series === undefined)
      fail(`marks[${i}].split`, "a series field for split violins", item.split);
    // Centered labels, stacked bars' by default, take no offset.
    const place = item.type === "bar" && (item.labels as BarLabelsSpec | undefined)?.place;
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
      for (const axis of ["x", "y"])
        if (item[`${axis}Step`] !== undefined && item[`${axis}Banded`] === true)
          fail(`marks[${i}].${axis}Step`, `no ${axis}Step with ${axis}Banded`, item[`${axis}Step`]);
  }
  // A short form's side is one guide's: the guides may not list another there.
  for (const scale of ["x", "y"] as const) {
    const side = (chart[scale] as { place?: { side?: string } } | undefined)?.place?.side;
    const home = scale === "x" ? "bottom" : "left";
    if (
      side !== undefined &&
      (
        (chart.guides ?? []) as { type?: unknown; scale?: unknown; place?: { side?: unknown } }[]
      ).some(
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
  const interaction = chart.interaction as { drag?: unknown } | undefined;
  if (
    interaction?.drag === true &&
    !(chart.marks as Record<string, unknown>[]).some(({ type }) => type === "graph")
  )
    fail("interaction.drag", "a spec with a graph mark, whose nodes dragging moves", true);
  for (const [i, panel] of ((chart.panels ?? []) as PanelSpec[]).entries())
    if (
      panel.interaction?.drag === true &&
      !(chart.marks as Record<string, unknown>[]).some(
        (mark) => mark.type === "graph" && (mark.panel === panel.id || mark.panel === "*"),
      )
    )
      fail(
        `panels[${i}].interaction.drag`,
        "a panel with a graph mark, whose nodes dragging moves",
        true,
      );
  // Clickable rules name marks by id; a network's `where` says which of its
  // tables it reads, and other marks have one.
  const rules = (chart.interaction as InteractionSpec | undefined)?.clickable;
  for (const [i, rule] of (Array.isArray(rules) ? rules : []).entries()) {
    const path = `interaction.clickable[${i}]`;
    const mark = (chart.marks as Record<string, unknown>[]).find(({ id }) => id === rule.mark);
    if (!mark)
      throw refusal(
        `${path}.mark`,
        `no mark has id ${JSON.stringify(rule.mark)}; give the id of one of the marks`,
        "unknown-reference",
      );
    const problem = tableProblem(rule, mark.type === "graph", mark.nodes !== undefined);
    if (problem) throw refusal(`${path}.table`, problem);
  }
  // Gestures bound twice, keys the keyboard cursor takes, and brushes that
  // zoom where they select rows, as charts refuse them.
  const rows = [chart.rowSelection ?? []].flat() as RowSelectionSpec[];
  const brushesRows = rows.some(({ events }) => !events || events.includes("brush"));
  const bind = (settings: InteractionConfig | undefined, path: string) => {
    try {
      if (settings) new Bindings(settings, brushesRows, path);
    } catch (error) {
      throw delegated(path, error);
    }
  };
  bind(chart.interaction as InteractionSpec | undefined, "interaction");
  // A subplot's own settings, over the chart's, as charts compile them.
  for (const [i, panel] of ((chart.panels ?? []) as PanelSpec[]).entries())
    bind(
      panel.interaction &&
        panelInteraction(chart.interaction as InteractionSpec, panel.interaction),
      `panels[${i}].interaction`,
    );
  // A projection places maps' marks, and a street map goes under them; a
  // chart of other marks has nothing to project.
  const mapped = (chart.marks as Record<string, unknown>[]).some(
    ({ type }) => type === "geoshape" || type === "geopoint",
  );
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
    const projected = chart.projection as ProjectionName | ProjectionSpec | undefined;
    const type = typeof projected === "string" ? projected : projected?.type;
    if (type !== undefined && type !== "mercator")
      throw refusal("projection", MERCATOR_ONLY, "unsupported");
  }
  // A 3D chart's options mean nothing to other charts, which an older
  // reader might draw without them.
  const threeD = (chart.marks as Record<string, unknown>[]).some(
    ({ type }) => type === "point3d" || type === "line3d" || type === "surface",
  );
  for (const name of ["z", "camera", "boxAspect"])
    if (chart[name] !== undefined && !threeD)
      fail(name, "a spec with point3d, line3d, or surface marks", chart[name]);
  const solid = (chart.marks as Record<string, unknown>[]).find(
    ({ type }) => type === "point3d" || type === "line3d" || type === "surface",
  );
  if (chart.facet !== undefined && solid)
    throw refusal(
      "facet",
      `${solid.type} cannot split into facets; draw each group's marks in a panel of their own`,
      "unsupported",
    );
  // Marks name panels the chart has; with panels, every mark names one.
  const panels = chart.panels as { id: string }[] | undefined;
  const unpanelled = "the chart has no panels; drop it";
  if (chart.layout !== undefined && !panels) throw refusal("layout", unpanelled);
  if (chart.facet !== undefined && panels)
    throw refusal(
      "facet",
      "a chart with panels cannot also split into facets; put each group's marks in a panel of the layout, or facet a chart of its own",
      "unsupported",
    );
  const ids = new Set(panels?.map(({ id }) => id));
  for (const [i, item] of (chart.marks as Record<string, unknown>[]).entries()) {
    const panel = item.panel;
    if (!panels && panel !== undefined) throw refusal(`marks[${i}].panel`, unpanelled);
    if (panels && panel !== "*" && !ids.has(panel as string))
      fail(`marks[${i}].panel`, `"*" or the id of one of the panels`, panel);
  }
}
