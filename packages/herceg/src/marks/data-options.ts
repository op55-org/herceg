import { tablesOf } from "./layout-mark.ts";
import type { ChartMark } from "./mark.ts";

/**
 * Options that say how marks look or what they answer to, never what is
 * worked out of their data. An option left out here only costs the work
 * again; one listed wrongly would draw data of other options.
 */
const LOOKS = new Set(
  "clip colorDomain colorMidpoint colors description fill fillOpacity halo inspect labels legend opacity pick selected stroke strokeOpacity strokeWidth tooltip unselected zIndex".split(
    " ",
  ),
);

/**
 * The options a mark's data is read by: all but those of its looks, of
 * which `color` is one where it names a color, not a field. For marks that
 * take over what one of other looks worked out (`Mark.inherit`).
 */
export function dataOptions(mark: ChartMark): object {
  const { color } = mark.spec as { color?: unknown };
  const field =
    typeof color === "object" || tablesOf(mark).some((table) => table.has(color as string));
  return Object.fromEntries(
    Object.entries(mark.spec).filter(([key]) => (key === "color" ? field : !LOOKS.has(key))),
  );
}
