// The full check of options, at every depth: what mounted charts load once
// they mount, and static exports import. It imports nothing of the chart's
// own code, but is given what it uses of it (refuse.ts `REFUSAL`), so that
// bundlers make it a chunk of its own rather than move what charts load at
// once into a chunk the two share.

import type { Table } from "../data/table.ts";
import type { ChartMark, Mark } from "../marks/mark.ts";
import type { ChartErrorInfo } from "../spec/errors.ts";
import { axisTypeProblem } from "./axis-type.ts";
import { valueHere, writtenHere } from "./elsewhere.ts";
import { CHART_KEYS, MARK_KEYS } from "./keys.ts";
import { markAxisProblem } from "./mark-axis.ts";
import { type Keys, misfit } from "./misfit.ts";
import type { Refusal } from "./refuse.ts";

export { PDF_KEYS, SNAPSHOT_KEYS } from "./keys.ts";

/**
 * Refuses what a chart's options do not take, by name and at every depth,
 * and what the options of its marks not checked yet do not take (see
 * refuse.ts `origins`), naming the function that made each; and marks'
 * axes naming no value axis of `whole`, the chart's options as they would
 * be whole (an update's `options` merged into the chart's), whichever of
 * marks and `yAxes` the options hold; and axes' types there are not.
 * Messages have a check of their own (messages.ts), which charts given some
 * load beside this one.
 */
export function checkChart(
  where: string,
  options: object,
  refusal: Refusal,
  whole: object = options,
): void {
  refusal.refuseMarks(where, (whole as { marks?: unknown }).marks);
  checkOptions(where, options, CHART_KEYS, refusal);
  checkAxes(whole, refusal);
  checkTypes(where, options, refusal);
  const { marks } = options as { marks?: unknown };
  if (!Array.isArray(marks)) return;
  for (const mark of marks) {
    const origin = refusal.origins.get(mark);
    if (!origin) continue;
    checkOptions(origin[0], origin[1], MARK_KEYS[origin[0]]!, refusal, origin[2]);
    refusal.origins.delete(mark);
  }
}

/** Refuses a mark's axis naming no value axis the chart has: y's, yRight's, or one of its `yAxes`. */
function checkAxes(options: object, refusal: Refusal): void {
  const { marks, yAxes } = options as { marks?: unknown; yAxes?: unknown };
  if (!Array.isArray(marks)) return;
  const declared = Array.isArray(yAxes) ? yAxes.map((axis) => String(axis?.name)) : [];
  for (const mark of marks) {
    const spec = mark?.spec as { type: string; axis?: unknown } | undefined;
    const problem = spec && markAxisProblem(spec.axis, declared);
    if (problem) throw refusal.invalid(spec.type, "axis", problem[1], problem[0]);
  }
}

type Axis = { type?: unknown; name?: unknown } | undefined;
interface Axes {
  x?: Axis;
  y?: Axis;
  yRight?: Axis;
}
/** What of a chart's options holds axes, besides its own `x`, `y`, and `yRight`. */
interface Given extends Axes {
  z?: Axis;
  yAxes?: readonly Axis[];
  scales?: Axes;
  panels?: { declared?: readonly (Axes & { yAxes?: Record<string, Axis> })[] };
}

/** Refuses a type axes do not have: on the chart's axes, its position scales, and its subplots' axes. */
function checkTypes(where: string, options: Given, refusal: Refusal): void {
  const check = (at: string, axis: Axis) => {
    const problem = axisTypeProblem(axis?.type, "category(values)");
    if (problem) throw refusal.invalid(where, `${at}.type`, problem);
  };
  // Of `scales`, those three alone place marks along axes: the others are of any type.
  const each = (at: string, axes: Axes | undefined) => {
    for (const name of ["x", "y", "yRight"] as const) check(at + name, axes?.[name]);
  };
  const { scales, yAxes, panels, z } = options;
  each("", options);
  each("scales.", scales);
  check("z", z);
  yAxes?.forEach((axis, i) => {
    check(`yAxes[${i}]`, axis);
  });
  panels?.declared?.forEach((panel, i) => {
    each(`panels[${i}].`, panel);
    for (const name in panel.yAxes)
      check(`panels[${i}].yAxes[${JSON.stringify(name)}]`, panel.yAxes[name]);
  });
}

/**
 * Refuses an option `keys` do not have, or one no form takes beside the
 * others given, at any depth: a ChartError ("invalid-option") at its path,
 * whose message starts with `where` and corrects it, naming the first
 * option of the path as `written` has it.
 */
export function checkOptions(
  where: string,
  options: object,
  keys: Keys,
  refusal: Refusal,
  written?: ReadonlyMap<string, string>,
): void {
  const found = misfit(options, keys, refusal.takes);
  if (!found) return;
  const { path } = found;
  const names = found.keys ? [...(found.keys.options?.keys() ?? [])] : [];
  // The option: of an item of a list, the list's.
  const name = String(path.findLast((part) => typeof part === "string"));
  // Tiles go under maps from the chart's own option, not its projection.
  const tiled =
    keys === CHART_KEYS && path.length === 2 && path[0] === "projection" && TILED.has(name);
  let problem: string;
  if (found.kinds !== undefined) {
    const value = path.reduce<unknown>((held, part) => (held as never)[part], options);
    const write = valueHere(path, name, value, found.kinds);
    problem = `${refusal.wrongKind(found.kinds, value)}${write ? `; write ${write}` : ""}`;
  } else if (tiled)
    // As geo/basemap.ts `IN_BASEMAP` says it (this module imports none of the chart's).
    problem = "no such option; a street map goes in the chart's basemap: { tiles, attribution }";
  else if (found.with !== undefined) problem = `not taken with ${found.with}; drop one of them`;
  else {
    // One of the chart's `yAxes`, by the name guides know its scale by.
    const axis = path[0] === "yAxes" && (options as Given).yAxes?.[path[1] as number];
    const write = writtenHere(name, axis ? ["yAxes", String(axis.name), name] : path, names);
    problem = write
      ? `no such option; ${write}`
      : refusal.noSuch(
          name,
          names,
          keys === CHART_KEYS && path.length === 1 ? "chart" : undefined,
          "remove it",
        );
  }
  path[0] = written?.get(String(path[0])) ?? path[0]!;
  throw refusal.invalid(where, pathText(path, refusal), problem);
}

/** Settings of a street map, which a projection takes none of (geo/basemap.ts `NOT_PROJECTION`). */
const TILED: ReadonlySet<string | number> = /* @__PURE__ */ new Set([
  "tiles",
  "darkTiles",
  "attribution",
  "subdomains",
  "basemap",
]);

/**
 * A path as messages and errors give it: `tooltip.fields[1].label`,
 * `scales["p 99"].type`, an attribute `stroke-width`.
 */
function pathText(path: readonly (string | number)[], { pathName }: Refusal): string {
  let text = "";
  for (const part of path) {
    const name = typeof part === "number" ? `[${part}]` : pathName(part);
    text += text && name[0] !== "[" ? `.${name}` : name;
  }
  return text;
}

/**
 * What a chart giving no `timeZone` says once of drawing times on two
 * clocks (`ChartModel.mixedClocks`): times without a zone, on UTC's, and
 * instants. It draws both in UTC.
 */
export function clockInfo(
  clocks: readonly (readonly [clock: string, field: string])[],
): Omit<ChartErrorInfo, "phase"> & { phase: "compile" } {
  const told = clocks
    .slice(0, 2)
    .map(
      ([clock, field]) =>
        `${JSON.stringify(field)} has ${clock === "UTC" ? "times without a zone" : "instants"}`,
    );
  return {
    code: "invalid-option",
    phase: "compile",
    path: "timeZone",
    message: `chart timeZone: ${told.join(" and ")}; both are drawn in UTC. Give timeZone: "UTC" to keep that, "local", or an IANA zone`,
  };
}

/**
 * What a chart says once of bars of several rows drawn over each other at
 * one place: how many of `mark`, `marks[index]`, and such a place, `value`.
 */
export function overlapInfo(
  { mark, count }: { readonly mark: Mark; readonly count: number },
  index: number,
  value: number | string | null | undefined,
): Omit<ChartErrorInfo, "phase"> & { phase: "render" } {
  const { field, values } = mark.identity!;
  const position = mark.itemPosition!;
  const at = mark.table!.kind(position as never) === "time" ? new Date(value as number) : value;
  const by = [...new Set([position, field ?? position])];
  const ops = values
    .filter((name) => !by.includes(name))
    .map((name) => `${JSON.stringify(name)}: mean(${JSON.stringify(name)})`);
  const axis = mark.along ?? "x";
  return {
    code: "overlapping-rows",
    phase: "render",
    path: `marks[${index}]`,
    mark: mark.spec.id ?? index,
    message: `marks[${index}]: bar ${axis}: ${count} bar${count === 1 ? " is" : "s are"} drawn over others at one place, such as ${JSON.stringify(position)} ${JSON.stringify(at)}; give one row a bar, groupRows(rowView(table), { by: ${JSON.stringify(by)}, ops: { ${ops.join(", ")} } }).table (or sum), stack them with stack: true, or put them side by side by a category field as series or color`,
  };
}

/** A date, with or without a time of day, as ISO 8601 writes it. */
const ISO_DATE = /^\d{4}-\d\d-\d\d([T ]\d\d:\d\d.*)?$/;

/**
 * What a chart says once of the first of its `marks` placing dates given
 * as text, side by side as names: category fields of dates alone, whose
 * values alone made them that (`textOf`, data/table.ts).
 */
export function datesInfo(
  marks: readonly (ChartMark & Partial<Pick<Mark, "channelKind">>)[],
  textOf: (table: Table, field: string) => readonly string[] | undefined,
): ChartErrorInfo | undefined {
  for (const [index, mark] of marks.entries())
    for (const axis of ["x", "y"] as const) {
      if (!mark.table || mark.channelKind?.(axis) !== "category") continue;
      const { type, id, [axis]: given } = mark.spec as Placed;
      const field = typeof given === "object" ? given.field : given;
      const labels = typeof field === "string" ? textOf(mark.table as Table, field) : undefined;
      if (!labels?.length || !labels.every(isDate)) continue;
      const name = /^[A-Za-z_$][\w$]*$/.test(field!) ? field : JSON.stringify(field);
      const types = (kind: string) => `types: { ${name}: "${kind}" }`;
      return {
        code: "field-type",
        phase: "render",
        path: `marks[${index}].${axis}`,
        mark: id ?? index,
        message: `${type} ${axis}: "${field}" holds dates as text, drawn as names side by side; read them as times with fromRows(rows, { ${types("time")} }), or table({ ${name}: time(values) }), or keep them names with ${types("category")}`,
      };
    }
  return undefined;
}

const isDate = (text: string) => ISO_DATE.test(text) && !Number.isNaN(Date.parse(text));

/** A mark's spec, as far as where it places its rows. */
interface Placed {
  readonly type: string;
  readonly id?: string | undefined;
  readonly x?: string | { readonly field?: string } | undefined;
  readonly y?: string | { readonly field?: string } | undefined;
}
