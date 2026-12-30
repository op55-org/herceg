// Refuses options a function does not take, by name, at once, so that a
// misspelled or misplaced option (`where` on a bar, a chart's `y2`) is an
// error rather than dropped without a word: the first check of every
// public function's options (marks, guides, charts, static exports),
// against the names scripts/generate-option-keys.mjs writes from their
// parameters' types (names.ts). What options hold, at every depth, is
// checked by the full check (check.ts), which mounted charts load after
// they mount and static exports import: a mark's options wait for it in
// `origins`. This module says what either refuses, and why.

import { ChartError } from "../spec/errors.ts";
import { likely } from "./closest.ts";
import { received, takes, wrongKind } from "./kinds.ts";

/**
 * The names of a function's options, each with the kinds of values it
 * takes after a colon (see kinds.ts), space separated, with a space before the first
 * and after the last; and whose options they are: a chart's, or a mark's
 * reading rows of a table or its views ("rows") or of a table alone
 * ("table").
 */
export type Names = readonly [names: string, of?: "chart" | "rows" | "table"];

/** The names alone. */
export const listed = ([names]: Names): string[] => names.match(/\w+(?=:)/g) ?? [];

/**
 * A mark's making, until its options are checked at every depth: the
 * function that made it, its options as given, and where an adapter gave
 * them under other names (Vue's attributes, camelized), the names written.
 */
export type Origin = readonly [
  where: string,
  options: object,
  written: ReadonlyMap<string, string> | undefined,
];

/** Of marks whose options are not checked at every depth yet, their making. */
const origins = /* @__PURE__ */ new WeakMap<object, Origin>();

/** The names options were written with, while an adapter makes a mark of them (see `spelledAs`). */
let writtenNames: ReadonlyMap<string, string> | undefined;

/**
 * Refuses an option `names` does not have, or whose value is of a kind it
 * does not take: a ChartError ("invalid-option") at its name, whose message
 * starts with `where` (a function's name, empty for a chart's options) and
 * corrects it, `otherwise` where no name is close. Options given as
 * undefined are options given. Those held `at` a path are named within it.
 */
export function refuseUnknown(
  where: string,
  options: object,
  names: Names,
  otherwise = "remove it",
  at = "",
): void {
  for (const name in options) {
    if (!Object.hasOwn(options, name)) continue;
    const kinds = names[0].split(` ${name}:`)[1]?.split(" ")[0];
    const value = (options as Record<string, unknown>)[name];
    if (kinds !== undefined && takes(kinds, value)) continue;
    const written = writtenNames?.get(name) ?? name;
    throw invalid(
      where,
      at + pathName(written),
      kinds === undefined
        ? noSuch(written, listed(names), names[1], otherwise)
        : wrongKind(kinds, value) +
            (name === "color"
              ? '; categories take theirs in the chart\'s scales: { color: { map: { EU: "blue" } } }'
              : ""),
    );
  }
}

/** Refuses a chart's `marks` where none are given, or one of them is no mark. */
export function refuseMarks(where: string, marks: unknown): void {
  if (marks === undefined)
    throw invalid(where, "marks", `${wrongKind("l", marks)}; give [line(data, { x, y })]`);
  if (!Array.isArray(marks)) return;
  const i = marks.findIndex((mark) => !mark?.spec);
  if (i >= 0)
    throw invalid(
      where,
      `marks[${i}]`,
      `expected a mark; ${received(marks[i])}; ${marks[i] ? "make one, as line(data, { x, y }) does" : "leave it out, as [...].filter(Boolean) does"}`,
    );
}

/** `mark`, made by `where` of `options`: its making waits for the full check (see `origins`). */
export function made<T extends object>(mark: T, where: string, options: object): T {
  // As given now, as the mark copied them: what the caller changes after is not the mark's.
  origins.set(mark, [where, copied(options), writtenNames]);
  return mark;
}

/**
 * The settings of `object` as they are now, as the full check reads them:
 * its own, and arrays and objects of settings (plain objects) in them,
 * copied all the way down; other values (a table, a function) as they
 * are. Defining properties keeps a key "__proto__" as an own property.
 */
function copied(object: object, seen = new WeakMap<object, object>()): object {
  const previous = seen.get(object);
  if (previous) return previous;
  const result = Array.isArray(object) ? new Array(object.length) : {};
  seen.set(object, result);
  for (const key of Object.keys(object)) {
    // Like object spread, a throwing getter fails the builder.
    const value = (object as Record<string, unknown>)[key];
    Object.defineProperty(result, key, {
      value: Array.isArray(value) || isSettings(value) ? copied(value, seen) : value,
      enumerable: true,
    });
  }
  return result;
}

/** Whether `value` is an object of settings: an object literal, not an instance of a class. */
function isSettings(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null) return false;
  const prototype = Object.getPrototypeOf(value);
  // Of any realm (a frame's): its prototype is the last.
  return prototype === null || Object.getPrototypeOf(prototype) === null;
}

/**
 * What `make` makes of options an adapter gave under other names than
 * its caller wrote them (Vue's attributes, camelized), `written` by
 * name: refusals of them, at once or once a chart checks a mark made at
 * every depth, name each as written, and what it likely meant in that
 * spelling (`stroke-widht`: did you mean "stroke-width"?).
 */
export function spelledAs<T>(written: ReadonlyMap<string, string>, make: () => T): T {
  writtenNames = written.size ? written : undefined;
  try {
    return make();
  } finally {
    writtenNames = undefined;
  }
}

/**
 * What the full check (check.ts) takes of this module, which it imports
 * nothing of: bundlers then make it a chunk of its own, rather than move
 * what charts load at once into a chunk the two share.
 */
export const REFUSAL = {
  origins,
  invalid,
  noSuch,
  pathName,
  refuseMarks,
  takes,
  wrongKind,
};
export type Refusal = typeof REFUSAL;

/**
 * The full check of a chart's options and its marks' (check.ts
 * `checkChart`), references between them read in `whole`, the options as
 * they would be whole (`options` by default).
 */
export type ChartCheck = (where: string, options: object, refusal: Refusal, whole?: object) => void;

/**
 * The refusal of the option at `path` (as check.ts `pathText` writes it),
 * saying `message`: an invalid option, or a name `code` says refers to nothing.
 */
export function invalid(
  where: string,
  path: string,
  message: string,
  code: "invalid-option" | "unknown-reference" = "invalid-option",
) {
  return new ChartError({
    code,
    path,
    message: `${where ? `${where} ` : ""}${path}: ${message}`,
  });
}

/** A name as a path writes it: `stroke-width`, or `["p 99"]`. */
export function pathName(name: string): string {
  return /^[A-Za-z_$][\w$-]*$/.test(name) ? name : `[${JSON.stringify(name)}]`;
}

/**
 * Why an option `name` is refused, of options `known` (of `of`'s, at the
 * top), and what to do: what another library's name is here, the name
 * likely meant, else `otherwise`.
 */
export function noSuch(
  name: string,
  known: readonly string[],
  of: Names[1],
  otherwise: string,
): string {
  const what = of === "chart" ? "no such chart option" : "no such option";
  // Marks draw the rows of the data they are given, in their order.
  if (of === "rows" && name === "sort")
    return `${what}; pass rowView(t, { sort }) as the data, with order: "rows" on the axis`;
  if (name === "where" && (of === "rows" || of === "table"))
    return `${what}; pass ${of === "rows" ? "rowView(t, { filter })" : "derive(t).filter(condition).table()"} as the data`;
  if (of === "chart" && name === "onClick") return `${what}; use chart.on("click", listener)`;
  if (of === "chart" && name === "options")
    return `${what}; give its settings on the chart itself, beside marks`;
  const meant = likely(name, known);
  // An attribute written in kebab case is answered in it.
  const spelled = name.includes("-")
    ? meant?.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)
    : meant;
  // The name itself, as written (Vue's `on-error`), is no better spelled.
  return `${what}; ${spelled === undefined || spelled === name ? otherwise : `did you mean "${spelled}"?`}`;
}
