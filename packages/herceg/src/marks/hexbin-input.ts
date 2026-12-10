// What a hexbin spec may combine, checked before a mark is made: by the
// mark, and by spec validation (spec/validate.ts) without it. The grid's
// size limits are here so that validation reads them without the grid.

/** At most this many candidate cells, over both lattices, before anything is allocated. */
export const MAX_HEX_CELLS = 32_768;

/** Columns of hexagons across the extent by default. */
export const DEFAULT_HEX_COLUMNS = 40;

/** Rows of a grid of `nx` columns by default, so cells are about regular on a square plot. */
export function defaultHexRows(nx: number): number {
  return Math.max(1, Math.round(nx / Math.sqrt(3)));
}

/** How many candidate cells a grid of `nx` by `ny` has: (nx + 1)(ny + 1) whole, nx ny offset. */
export function hexCellCount(nx: number, ny: number): number {
  return (nx + 1) * (ny + 1) + nx * ny;
}

/** The hexagons across and down that `bins` asks for, with defaults for what it leaves out. */
export function hexBins(bins: unknown): [nx: number, ny: number] {
  if (typeof bins === "number") return [bins, defaultHexRows(bins)];
  const given = (bins ?? {}) as { x?: number; y?: number };
  const nx = given.x ?? DEFAULT_HEX_COLUMNS;
  return [nx, given.y ?? defaultHexRows(nx)];
}

/**
 * Why `n` hexagons across `[lo, hi]` cannot be placed, undefined where they
 * can: the grid, which reaches less than a step past each end, holds
 * numbers too large to represent, or its corners (half a column across, a
 * sixth of a row down: `part` 2 or 6) are too close for numbers at its far
 * end, where they are coarsest, to keep apart.
 */
export function hexSpanProblem(
  lo: number,
  hi: number,
  n: number,
  part: number,
): string | undefined {
  const step = (hi - lo) / n;
  const far = Math.max(Math.abs(lo), Math.abs(hi)) + step;
  if (!Number.isFinite(hi - lo + step) || !Number.isFinite(far))
    return `${n} hexagons across ${lo} to ${hi} are wider than numbers hold`;
  // A few units in the last place apart, so rounding cannot join corners.
  if (step / part >= 4 * Math.max(Number.EPSILON * far, Number.MIN_VALUE)) return undefined;
  return `${n} hexagons across ${lo} to ${hi} are too narrow for numbers to tell their corners apart`;
}

const whole = (v: unknown) => typeof v === "number" && Number.isInteger(v) && v >= 1;

const ascending = (v: unknown) =>
  Array.isArray(v) &&
  v.length === 2 &&
  v.every((x) => typeof x === "number" && Number.isFinite(x)) &&
  v[0] < v[1];

/**
 * Why a hexbin spec (or the options of `hexbin()`) has no single meaning,
 * as `[path, problem]` from the mark: undefined when it has one.
 */
export function hexbinFormError(spec: Record<string, unknown>): [string, string] | undefined {
  const { bins, extent, aggregate, minCount } = spec;
  if (bins !== undefined) {
    if (typeof bins === "object" && bins !== null && !Array.isArray(bins)) {
      for (const axis of ["x", "y"] as const) {
        const n = (bins as Record<string, unknown>)[axis];
        if (n !== undefined && !whole(n))
          return [`bins.${axis}`, `expected a whole number of at least 1; received ${String(n)}`];
      }
    } else if (!whole(bins))
      return [
        "bins",
        `expected a whole number of at least 1, or { x, y }; received ${JSON.stringify(bins)}`,
      ];
    const [nx, ny] = hexBins(bins);
    const cells = hexCellCount(nx, ny);
    if (cells > MAX_HEX_CELLS)
      return [
        "bins",
        `${nx} by ${ny} hexagons make ${cells} candidate cells, more than ${MAX_HEX_CELLS}; ask for fewer bins`,
      ];
  }
  if (extent !== undefined) {
    if (typeof extent !== "object" || extent === null || Array.isArray(extent))
      return ["extent", "expected { x, y }, each two finite numbers, ascending"];
    const across = hexBins(bins);
    for (const [i, axis] of (["x", "y"] as const).entries()) {
      const range = (extent as Record<string, unknown>)[axis];
      if (range === undefined) continue;
      if (!ascending(range)) return [`extent.${axis}`, "expected two finite numbers, ascending"];
      const [lo, hi] = range as [number, number];
      const problem = hexSpanProblem(lo, hi, across[i]!, axis === "x" ? 2 : 6);
      if (problem)
        return [`extent.${axis}`, `${problem}; give a range numbers can split, or other bins`];
    }
  }
  if (aggregate !== undefined) {
    if (typeof aggregate !== "object" || aggregate === null)
      return ["aggregate", '{ op: "count" }, or { op: "sum" | "mean", field }'];
    const { op, field } = aggregate as { op?: unknown; field?: unknown };
    if (op !== "count" && op !== "sum" && op !== "mean")
      return ["aggregate.op", `expected "count", "sum", or "mean"; received ${JSON.stringify(op)}`];
    if (op === "count" && field !== undefined)
      return [
        "aggregate.field",
        "count counts rows and reads no field; drop field, or use sum or mean",
      ];
    if (op !== "count" && typeof field !== "string")
      return [
        "aggregate.field",
        `${op} needs a number field; name the field to ${op === "sum" ? "add up" : "average"}`,
      ];
  }
  if (minCount !== undefined && !whole(minCount))
    return ["minCount", `expected a whole number of at least 1; received ${String(minCount)}`];
  return undefined;
}
