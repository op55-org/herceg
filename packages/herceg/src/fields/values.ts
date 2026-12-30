// Which values of fields are missing, on every surface. A module of its own:
// charts bring it with their first code and hand it to the display code they
// may load later (model/guides.ts, `GUIDE_KIT`), and grids import it.

import type { DisplayedKind } from "../spec/fields.ts";

/**
 * Whether `value` of a field of `kind` is missing: null (a missing
 * category), NaN, or for times one beyond what dates hold (an infinity among them).
 */
export function missingValue(kind: DisplayedKind, value: number | string | null): boolean {
  return (
    value === null ||
    (typeof value === "number" &&
      (kind === "time" ? !(Math.abs(value) <= 8.64e15) : Number.isNaN(value)))
  );
}
