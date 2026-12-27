// The order of a pivot's keys: of an answer's keys across, as the grid
// checks them (pivot-source.ts), and of memorySource's, which computes them
// and loads none of the checks.

/**
 * Keys in the order of `order`: numbers (times, infinities) by value,
 * labels by UTF-16 code units, missing last either way.
 */
export function compareKeys(
  a: string | number | null,
  b: string | number | null,
  order: "ascending" | "descending" = "ascending",
): number {
  if (a === null || b === null) return a === b ? 0 : a === null ? 1 : -1;
  const sign = order === "descending" ? -1 : 1;
  return a < b ? -sign : a > b ? sign : 0;
}
