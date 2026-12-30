// Scale identity. A chart's position scales are named: the short forms `x`,
// `y`, and `yRight` define the scales "x", "y", and "yRight" and their axes.
// A scale's `scope` says which panels share one instance of it, with one
// domain (each panel keeps its own pixel range). An instance's type comes
// from the marks its own panels draw on it, found after marks are assigned
// to panels, so one subplot can put categories on its y axis while another
// puts numbers on its own.

import { type Table, textOf } from "../data/table.ts";
import { constantTime, type TimeZone } from "../format/zone.ts";
import type { ChartAxisOptions } from "../guides/options.ts";
import { type Mark, placedBy, typesOf } from "../marks/mark.ts";
import { takes, wrongKind } from "../options/kinds.ts";
import type { AxisSpec, ScaleScope } from "../spec/spec.ts";
import type { AxisType } from "./axis.ts";

/** The position scales the short forms define: x, the left y, and the right y. */
export type ScaleName = "x" | "y" | "yRight";

/** Whether a scale is one of those, rather than one of the chart's `yAxes` by its name. */
export function isScaleName(scale: string): scale is ScaleName {
  return scale === "x" || scale === "y" || scale === "yRight";
}

/** Each position scale's scope. */
export type Scopes = Readonly<Record<ScaleName, ScaleScope>>;

/** The scales' settings a chart's scopes are read from. */
export interface ScaledConfig {
  readonly x?: ChartAxisOptions | undefined;
  readonly y?: ChartAxisOptions | undefined;
  readonly yRight?: ChartAxisOptions | undefined;
  /** A range navigator, which moves an x range every panel shares. */
  readonly navigator?: object | undefined;
}

/**
 * The scope of each position scale: its own, or by default `own` for x and
 * y (each panel of subplots, the whole chart in facets), and y's for yRight;
 * a navigator's chart shares x.
 */
export function scopesOf(config: ScaledConfig, own: ScaleScope): Scopes {
  const y = config.y?.scope ?? own;
  const x = config.x?.scope ?? (config.navigator ? "chart" : own);
  return { x, y, yRight: config.yRight?.scope ?? y };
}

/**
 * Which scale an instance is of ("x", or a value axis' scale: "y",
 * "yRight", or one of `yAxes`), where its settings are for messages
 * ("chart yAxes[0]"; "chart" and the scale's name by default), and in
 * subplots, how numbers placed with another's categories are refused.
 */
export interface InstanceOf {
  scale: string;
  path?: string | undefined;
  /** The error for `numbers` on an instance where `categories` places categories (see `mixedPanels`). */
  mixed?: ((numbers: Mark, categories: Mark) => Error) | undefined;
}

/** The categories a position `domain` lists, in their bands' order; undefined for ends (a number is one), or none. */
export function listedCategories(
  domain: AxisSpec["domain"],
): readonly (string | null)[] | undefined {
  return domain?.length && typeof domain[0] !== "number" && typeof domain[1] !== "number"
    ? (domain as readonly (string | null)[])
    : undefined;
}

/**
 * A position `domain`'s two ends; undefined for none, or for a list of
 * anything else. On a time axis, in `zone`, each may be ISO 8601 text
 * (`constantTime`).
 */
export function domainEnds(
  domain: AxisSpec["domain"],
  zone?: TimeZone,
): readonly [number, number] | undefined {
  if (domain?.length !== 2) return undefined;
  // By index, so that a hole in the list is an end missing.
  const ends = Array.from(domain as readonly unknown[], (end) =>
    zone && typeof end === "string" ? constantTime(end, zone) : end,
  );
  return ends.every(Number.isFinite) ? (ends as [number, number]) : undefined;
}

/**
 * The error for the position domain at `path` ("chart x") not of its axis'
 * form: categories (`listed`) along an axis of numbers or times, or of
 * bands of them (`banded`), or two ends along one of categories.
 */
export function unsuitedDomain(path: string, listed: boolean, banded = false): Error {
  const [shows, give] = !listed
    ? ["categories", "list them in order, or "]
    : banded
      ? ["bands of numbers or times", ""]
      : ["numbers or times", "give its two ends, or "];
  return new Error(`${path}.domain: the axis shows ${shows}; ${give}drop domain`);
}

/** Where messages say an instance's settings are: "chart yAxes[0]", or "chart" and its scale's name. */
function settingsAt({ scale, path }: InstanceOf): string {
  return path ?? `chart ${scale}`;
}

/**
 * The type of one instance of a scale, from the marks its panels draw on it
 * and its `declared` type: a band scale when they place categories along it
 * (then every mark placing a field there must), otherwise the declared
 * type, else time when one places times, else linear. A declared domain
 * must suit it: categories for a band scale, two ends for the others.
 */
export function instanceType(
  marks: readonly Mark[],
  declared: (Pick<AxisSpec, "type" | "domain"> & { format?: unknown }) | undefined,
  where: InstanceOf,
): AxisType {
  const { scale } = where;
  // Intl would pass it over in the first frame; the full check of options says what to write.
  if (!takes("of", declared?.format))
    throw new Error(`${settingsAt(where)}.format: ${wrongKind("of", declared!.format)}`);
  const channel = scale === "x" ? "x" : "y";
  const kinds = marks.map((mark) => mark.channelKind(channel));
  const banding = kinds.indexOf("category");
  if (banding >= 0) {
    // Categories are on x and y alone: the other value axes measure.
    if (scale !== "x" && scale !== "y")
      throw new Error(
        `axis: ${JSON.stringify(scale === "yRight" ? "right" : scale)} takes no category y values`,
      );
    // Every mark with a field on this channel must band it.
    const index = kinds.findIndex((kind) => kind !== undefined && kind !== "category");
    if (index >= 0) {
      const numbers = marks[index]!;
      throw (
        where.mixed?.(numbers, marks[banding]!) ??
        new Error(`${numbers.spec.type} ${channel}: numbers cannot share a category axis`)
      );
    }
    if (declared?.type) {
      const mark = marks[banding]!;
      const field = declared.type === "time" && placedBy(mark, channel);
      const times =
        field && textOf(mark.table as Table, field)
          ? `read them as times, fromRows(rows, ${typesOf(field, '"time"')}), or `
          : "";
      throw new Error(
        `${settingsAt(where)}.type: the axis shows categories; ${times}drop "${declared.type}"`,
      );
    }
    if (declared?.domain?.length && !listedCategories(declared.domain))
      throw unsuitedDomain(settingsAt(where), false);
    return "band";
  }
  const type = declared?.type ?? (kinds.includes("time") ? "time" : "linear");
  const domain = declared?.domain;
  if (domain && !domainEnds(domain, type === "time" ? "UTC" : undefined))
    throw unsuitedDomain(settingsAt(where), true);
  return type;
}

/**
 * In subplots, the error for numbers placed on a scale instance another
 * mark places categories on: when the two draw in different panels
 * (`panelOf` says which; undefined for every panel), scales of their own
 * would part them.
 */
export function mixedPanels(
  numbers: Mark,
  categories: Mark,
  scale: string,
  panelOf: (mark: Mark) => string | undefined,
): Error {
  const channel = scale === "x" ? "x" : "y";
  const [here, there] = [panelOf(numbers), panelOf(categories)];
  return new Error(
    here === undefined || there === undefined || here === there
      ? `${numbers.spec.type} ${channel}: numbers cannot share a category axis`
      : `${numbers.spec.type} ${channel}: numbers in panel "${here}" cannot share scale "${scale}" with the categories of the ${categories.spec.type} in panel "${there}"; give ${scale} scope "panel"`,
  );
}
