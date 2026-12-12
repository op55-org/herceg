// The full check of options, at every depth: what mounted charts load once
// they mount, and static exports import. It imports nothing of the chart's
// own code, but is given what it uses of it (refuse.ts `REFUSAL`), so that
// bundlers make it a chunk of its own rather than move what charts load at
// once into a chunk the two share.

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
 * marks and `yAxes` the options hold.
 */
export function checkChart(
  where: string,
  options: object,
  refusal: Refusal,
  whole: object = options,
): void {
  refusal.refuseUnknown(where, options, refusal.chart);
  checkOptions(where, options, CHART_KEYS, refusal);
  checkAxes(whole, refusal);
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
  const found = misfit(options, keys);
  if (!found) return;
  const { path } = found;
  // Tiles go under maps from the chart's own option, not its projection.
  const tiled =
    keys === CHART_KEYS && path.length === 2 && path[0] === "projection" && TILED.has(path[1]!);
  path[0] = written?.get(String(path[0])) ?? path[0]!;
  throw refusal.invalid(
    where,
    pathText(path, refusal),
    tiled
      ? // As geo/basemap.ts `IN_BASEMAP` says it (this module imports none of the chart's).
        "no such option; a street map goes in the chart's basemap: { tiles, attribution }"
      : found.with === undefined
        ? refusal.noSuch(
            String(path.at(-1)),
            found.keys.options?.keys() ?? [],
            undefined,
            "remove it",
          )
        : `not taken with ${found.with}; drop one of them`,
  );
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
